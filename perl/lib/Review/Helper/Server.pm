package Review::Helper::Server;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Cpanel::JSON::XS();
use Encode qw/decode FB_DEFAULT/;
use File::Spec();
use Plack::Request();
use Router::Simple();
use Socket();
use Sys::Hostname();

use Review::Helper();
use Review::Helper::Diff qw/parse_diff/;
use Review::Helper::Kind();
use Review::Helper::Languages();
use Review::Helper::Util qw/json_encode json_decode default_reviewer/;

use Object::HashBase qw{
    <store
    <vcs
    <languages
    <share_dir
    <router
    <reviewer
    <allow_hosts
    <token
};

my %CONTENT_TYPES = (
    css  => 'text/css; charset=utf-8',
    gif  => 'image/gif',
    html => 'text/html; charset=utf-8',
    ico  => 'image/x-icon',
    jpeg => 'image/jpeg',
    jpg  => 'image/jpeg',
    js   => 'text/javascript; charset=utf-8',
    json => 'application/json; charset=utf-8',
    md   => 'text/plain; charset=utf-8',
    png  => 'image/png',
    svg  => 'image/svg+xml',
    txt  => 'text/plain; charset=utf-8',
    webp => 'image/webp',
);

my %IMAGE_TYPES = map { ($_ => $CONTENT_TYPES{$_}) } qw/gif ico jpeg jpg png svg webp/;

my @ROUTES = (
    [GET  => '/',                                           'page_index'],
    [GET  => '/static/*',                                   'page_static'],
    [GET  => '/api/review',                                 'api_review'],
    [GET  => '/api/tree',                                   'api_tree'],
    [GET  => '/api/file',                                   'api_file'],
    [GET  => '/api/content/{revision:[0-9A-Za-z]{4,64}}/*', 'api_content'],
    [GET  => '/api/languages',                              'api_languages'],
    [GET  => '/languages/{name:[a-z][a-z0-9-]*}/*',         'language_file'],
    [POST => '/api/comment',                                'api_comment_add'],
    [POST => '/api/comment/{id:[0-9A-Za-z._-]+}',           'api_comment_edit'],
    [POST => '/api/seen',                                   'api_seen'],
    [POST => '/api/archive',                                'api_archive'],
);

my @COMMENT_KINDS  = qw/comment explain/;
my @COMMENT_STATES = qw/open resolved/;

sub init($self) {
    croak "'store' is a required attribute" unless $self->{+STORE};

    $self->{+VCS}       //= $self->{+STORE}->vcs;
    $self->{+SHARE_DIR} //= Review::Helper::Util::share_dir();
    $self->{+LANGUAGES} //= Review::Helper::Languages->new;
    $self->{+REVIEWER} = default_reviewer($self->{+VCS}) unless defined($self->{+REVIEWER}) && $self->{+REVIEWER} =~ m/\S/;

    $self->{+ALLOW_HOSTS} //= [];
    $self->{_hosts} = {map { ($self->_host_key($_) => 1) } qw/127.0.0.1 localhost ::1/, @{$self->{+ALLOW_HOSTS}}};

    my $router = $self->{+ROUTER} = Router::Simple->new;
    $router->connect($_->[1], {action => $_->[2]}, {method => $_->[0]}) for @ROUTES;
}

sub to_app($self) {
    return sub ($env) { $self->handle($env) };
}

sub handle($self, $env) {
    my $req = Plack::Request->new($env);
    return $self->_error(403, 'Requests must address 127.0.0.1, localhost or an allowed host') unless $self->_host_ok($req);

    my $requester = $self->_requester($req) // return $self->_unauthorized;
    return $self->_token_login($req) if $requester->{via} eq 'url';

    my $match  = $self->{+ROUTER}->match($env) or return $self->_error(404, 'Not found');
    my $action = delete $match->{action};

    if ($req->method eq 'POST') {
        return $self->_error(415, 'POST bodies must be application/json') unless $self->_json_type_ok($req);
        return $self->_error(403, 'Cross-origin requests are refused')    unless $self->_origin_ok($req);
    }

    my $res;
    my $ok  = eval { $res = $self->$action($req, $match); 1 };
    my $err = $@;
    return $res                                           if $ok;
    return $self->_error($err->{status}, $err->{message}) if ref($err) eq 'HASH' && $err->{status};

    # The details can name paths and internals, so only loopback clients see
    # them; the server's own STDERR always gets them.
    warn $err;
    return $self->_error(500, "Internal error: $err") if $self->is_loopback($req->address);
    return $self->_error(500, 'Internal error; the details are in the server output');
}

# {{{ Pages and assets

sub page_index($self, $req, $match) {
    return $self->_send_file(File::Spec->catfile($self->{+SHARE_DIR}, 'ux', 'html', 'index.html'));
}

# Only the page's own assets: ux/ also holds its tests and agent notes.
sub page_static($self, $req, $match) {
    my $rel = $match->{splat}[0];
    $self->_fail(404, 'Not found') unless $self->_safe_path($rel) && $rel =~ m{\A(?:css|js|html)/};
    return $self->_send_file(File::Spec->catfile($self->{+SHARE_DIR}, 'ux', split m{/} => $rel));
}

# A loaded plugin's page module or grammar file, and nothing else of it.
sub language_file($self, $req, $match) {
    my $rel = $match->{splat}[0];
    $self->_fail(404, 'Not found') unless $self->_safe_path($rel);
    my ($file, $type) = $self->{+LANGUAGES}->static_file($match->{name}, $rel);
    $self->_fail(404, 'Not found') unless defined $file;
    open(my $fh, '<:raw', $file) or die "Cannot open '$file': $!";
    return [200, ['Content-Type' => $type], $fh];
}

# }}} Pages and assets

# {{{ Read routes

sub api_review($self, $req, $match) {
    my $store  = $self->{+STORE};
    my $vcs    = $self->{+VCS};
    my $review = $store->review;
    my $target = $store->target;

    return $self->_json({
        standard_version => Review::Helper->STANDARD_VERSION,
        identity         => $self->_identity,
        review           => {name => $store->name, map { ($_ => $review->{$_}) } qw/title base head/},
        target           => {
            start   => $target->{start},
            head    => $target->{head},
            commits => [map { +{%{$vcs->revision_info($_->{revision})}, parents => $_->{parents}} } @{$target->{commits}}],
        },
        notes      => $store->notes,
        discussion => $store->discussion,
        guide      => $self->_guide,
        seen       => $store->seen,
        seen_files => $store->seen_files,
    });
}

sub api_languages($self, $req, $match) {
    return $self->_json($self->{+LANGUAGES}->api);
}

# Every file at a revision, with its kind; with a base, each changed one
# carries its status, and files deleted since the base are listed too.
sub api_tree($self, $req, $match) {
    my $rev   = $self->_rev($req, 'rev') // $self->_fail(400, "'rev' is required");
    my $base  = $self->_rev($req, 'base');
    my @files = @{$self->{+VCS}->files($rev)};
    $self->_tree_kinds(\@files);

    if (defined $base) {
        my %change = map { ($_->{path} => $_) } @{$self->{+VCS}->range_changes($base, $rev)};
        for my $file (@files) {
            my $change = delete $change{$file->{path}} // next;
            $file->{status}   = $change->{status};
            $file->{old_path} = $change->{old_path} if defined $change->{old_path};
        }
        push @files => map { +{path => $_->{path}, status => 'D'} } grep { $_->{status} eq 'D' } values %change;
    }

    return $self->_json({rev => $rev, base => $base, files => [sort { $a->{path} cmp $b->{path} } @files]});
}

# Each file's kind. The #! lines of the files no name or extension settles
# are read in one batch.
sub _tree_kinds($self, $files) {
    my $languages = $self->{+LANGUAGES};
    my @unsettled = grep { !defined($_->{kind} = $languages->path_kind($_->{path})) } @$files;
    return unless @unsettled;

    my %blobs = map { ($_->{blob} => 1) } @unsettled;
    my $heads = $self->{+VCS}->blob_heads([sort keys %blobs], 8000);
    $_->{kind} = $languages->kind_for($_->{path}, $heads->{$_->{blob}}) for @unsettled;
    return;
}

# One file at a revision, and with a base, as it was there and the diff.
sub api_file($self, $req, $match) {
    my $rev  = $self->_rev($req, 'rev') // $self->_fail(400, "'rev' is required");
    my $base = $self->_rev($req, 'base');
    my $path = $req->query_parameters->get('path');
    $self->_fail(400, "'path' is required") unless $self->_safe_path($path);
    my $old_path = $req->query_parameters->get('old_path') // $path;
    $self->_fail(400, "'old_path' must be a safe path") unless $self->_safe_path($old_path);

    my $new = $self->_side($path, $self->_file_blob($rev, $path));
    my $old = defined($base) ? $self->_side($old_path, $self->_file_blob($base, $old_path)) : undef;
    $self->_fail(404, "No file '$path' at $rev") unless $new->{blob} || ($old && $old->{blob});

    my $vcs   = $self->{+VCS};
    my $hunks = [];
    if ($old && ($old->{blob} // '') ne ($new->{blob} // '') && !$new->{binary} && !$old->{binary}) {
        $hunks = parse_diff(decode('UTF-8', $vcs->range_diff($base, $rev, $path, $old_path eq $path ? undef : $old_path), FB_DEFAULT))->{hunks};
    }

    return $self->_json({path => $path, rev => $rev, base => $base, %$new, ($old ? (old => $old) : ()), hunks => $hunks});
}

sub api_content($self, $req, $match) {
    my $rel = $match->{splat}[0];
    $self->_fail(404, 'Not found') unless $self->_safe_path($rel);

    my $bytes = $self->{+VCS}->file($match->{revision}, decode('UTF-8', $rel, FB_DEFAULT));
    $self->_fail(404, 'No such file at that commit') unless defined $bytes;

    my ($ext) = $rel =~ m/\.([^.\/]+)\z/;
    my $type = $IMAGE_TYPES{lc($ext // '')};
    $type //= index(substr($bytes, 0, 8000), "\0") < 0 ? 'text/plain; charset=utf-8' : 'application/octet-stream';

    # Reviewed content is untrusted: never let a browser run it on this origin.
    return [
        200,
        [
            'Content-Type'            => $type,
            'X-Content-Type-Options'  => 'nosniff',
            'Content-Security-Policy' => 'sandbox',
        ],
        [$bytes],
    ];
}

# }}} Read routes

# {{{ Write routes

# A comment on a flag also marks the flag seen by its writer.
sub api_comment_add($self, $req, $match) {
    my $in     = $self->_body($req);
    my $store  = $self->{+STORE};
    my %fields = (body => $self->_text($in, 'body', 1), author => $self->{+REVIEWER});

    if (defined $in->{kind}) {
        $self->_fail(400, "'kind' must be one of: @COMMENT_KINDS") unless $self->_one_of($in->{kind}, @COMMENT_KINDS);
        $fields{kind} = $in->{kind};
    }
    if (defined $in->{parent}) {
        $self->_fail(400, "'parent' names no comment") unless !ref($in->{parent}) && $store->comment($in->{parent});
        $fields{parent} = $in->{parent};
    }
    $fields{anchor} = $self->_anchor($in->{anchor}) if defined $in->{anchor};

    my $id = $store->add_comment(%fields);
    $store->set_seen($self->{+REVIEWER}, $fields{anchor}{note}, 1) if $fields{anchor} && $fields{anchor}{note};
    return $self->_json({id => $id});
}

sub api_comment_edit($self, $req, $match) {
    my $in = $self->_body($req);
    my %fields;
    $fields{body} = $self->_text($in, 'body', 1) if exists $in->{body};
    if (exists $in->{status}) {
        $self->_fail(400, "'status' must be one of: @COMMENT_STATES") unless $self->_one_of($in->{status}, @COMMENT_STATES);
        $fields{status} = $in->{status};
    }
    $self->_fail(400, "Give 'body', 'status', or both") unless %fields;

    my $comment = $self->{+STORE}->comment($match->{id}) // $self->_fail(404, "No comment '$match->{id}'");
    $self->_fail(403, "Only $comment->{author} can edit this comment") unless ($comment->{author} // '') eq $self->{+REVIEWER};
    $self->{+STORE}->update_comment($comment->{id}, %fields);
    return $self->_json({});
}

# Set whether this server's reviewer has seen a note, or viewed a file's
# content (its blob). Returns who has.
sub api_seen($self, $req, $match) {
    my $in    = $self->_body($req);
    my $store = $self->{+STORE};
    return $self->_seen_file($in) if exists $in->{file};
    my $note = !ref($in->{note}) && $store->note($in->{note}) or $self->_fail(404, "No note '" . ($in->{note} // '') . "'");
    $self->_fail(400, "'seen' must be true or false") unless Cpanel::JSON::XS::is_bool($in->{seen});

    $store->set_seen($self->{+REVIEWER}, $note->{id}, $in->{seen} ? 1 : 0);
    return $self->_json({seen => $store->seen->{$note->{id}} // []});
}

sub _seen_file($self, $in) {
    my $store = $self->{+STORE};
    my $blob  = $in->{file};
    $self->_fail(400, "Give 'note' or 'file', not both") if exists $in->{note};
    $self->_fail(404, "No content '" . ($blob // '') . "'")
        unless defined($blob) && !ref($blob) && $blob =~ m/\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z/ && $self->{+VCS}->has_blob($blob);
    $self->_fail(400, "'seen' must be true or false") unless Cpanel::JSON::XS::is_bool($in->{seen});

    $store->set_seen_file($self->{+REVIEWER}, $blob, $in->{seen} ? 1 : 0);
    return $self->_json({seen => $store->seen_files->{$blob} // []});
}

# Archive a thread, or restore it.
sub api_archive($self, $req, $match) {
    my $in      = $self->_body($req);
    my $store   = $self->{+STORE};
    my $comment = !ref($in->{comment}) && $store->comment($in->{comment}) or $self->_fail(404, "No comment '" . ($in->{comment} // '') . "'");
    $self->_fail(400, "'archived' must be true or false") unless Cpanel::JSON::XS::is_bool($in->{archived});
    $self->_fail(400, 'Only a thread is archived: give the comment that starts it') if defined $comment->{parent};

    $store->set_archived($comment->{id}, $in->{archived} ? $self->{+REVIEWER} : undef);
    return $self->_json({});
}

# }}} Write routes

# One side of a file: its content's id and kind, its text unless it is
# binary or an image, and its breakdown with each block's POD rendered.
sub _side($self, $path, $blob) {
    return {blob => undef} unless defined $blob;

    my $bytes  = $self->{+VCS}->blob($blob);
    my $kind   = $self->{+LANGUAGES}->kind_for($path, $bytes);
    my $binary = $kind ne 'image' && Review::Helper::Kind->is_binary($bytes);
    my %side   = (blob => $blob, kind => $kind, binary => $binary ? Cpanel::JSON::XS::true() : Cpanel::JSON::XS::false());
    return \%side if $binary || $kind eq 'image';

    $side{content}   = decode('UTF-8', $bytes, FB_DEFAULT);
    $side{breakdown} = $self->_breakdown($blob);
    $side{docs}      = $self->_pod_docs($side{breakdown}, $side{content}) if $kind eq 'perl' && ref($side{breakdown}) eq 'ARRAY' && $self->_can_render_pod;
    return \%side;
}

# The blob of a file at a revision; undef when the path names no file there
# (nothing, a directory, a submodule).
sub _file_blob($self, $rev, $path) {
    my $vcs = $self->{+VCS};
    my $id  = $vcs->file_id($rev, $path) // return undef;
    return $vcs->has_blob($id) ? $id : undef;
}

# A broken review still loads: a guide or breakdown that does not parse is
# served as none, and the server says which file it skipped; check names
# the problem.
sub _guide($self) {
    my $steps;
    return $steps if eval { $steps = $self->{+STORE}->guide; 1 } && ref($steps) eq 'ARRAY';
    warn "Skipping guide.json, which is not a list of steps: " . ($@ || "not a list\n");
    return [];
}

sub _breakdown($self, $blob) {
    my $blocks;
    return $blocks if eval { $blocks = $self->{+STORE}->breakdown($blob); 1 } && (!defined($blocks) || ref($blocks) eq 'ARRAY');
    warn "Skipping the breakdown of $blob, which is not a list of blocks: " . ($@ || "not a list\n");
    return undef;
}

# A block's documentation as HTML, by block name, when it is POD (its first
# line starts with = and a letter).
sub _pod_docs($self, $blocks, $content) {
    my $lines = Review::Helper::Kind->lines($content);
    my %docs;
    for my $block (grep { ref($_) eq 'HASH' && ref($_->{doc_lines}) eq 'ARRAY' && defined($_->{name}) } @$blocks) {
        my @text = map {
            my ($from, $to) = @$_;
            grep { defined && !m/\A=cut\b/ } @{$lines}[$from - 1 .. $to - 1];
        } grep { ref($_) eq 'ARRAY' && $_->[0] && $_->[1] } @{$block->{doc_lines}};
        next unless @text && $text[0] =~ m/\A=[a-zA-Z]/;
        $docs{$block->{name}} = $self->_pod_html(join "\n" => @text);
    }
    return \%docs;
}

# Rendered docs are optional: without the renderer a file has none.
sub _can_render_pod($self) {
    return $self->{_can_render_pod} //= eval { require Pod::Simple::XHTML; 1 } ? 1 : 0;
}

# Reviewed POD is untrusted: no raw HTML targets, no ids that could clash
# with the page's, and links only as the page takes them (links in
# Review::Helper::Server::XHTML below).
sub _pod_html($self, $pod) {
    require Pod::Simple::XHTML;

    # A unit's documentation is an excerpt; an item needs a list around it.
    $pod = "=over 4\n\n$pod\n\n=back" if $pod =~ m/\A=item\b/;

    my $parser = Review::Helper::Server::XHTML->new;
    $parser->unaccept_targets(qw/html HTML/);
    $parser->accept_targets('highlighter');
    $parser->html_header('');
    $parser->html_footer('');
    $parser->no_errata_section(1);
    $parser->complain_stderr(0);
    $parser->output_string(\my $html);
    $parser->parse_string_document("=pod\n\n$pod\n\n=cut\n");

    $html =~ s/ id="[^"]*"//g;
    return $parser->links($html);
}

# A comment's anchor: a note, or a file's content, with lines or a block.
sub _anchor($self, $in) {
    $self->_fail(400, "'anchor' must be an object") unless ref($in) eq 'HASH';
    if (exists $in->{note}) {
        $self->_fail(400, "'anchor' names no note") unless !ref($in->{note}) && $self->{+STORE}->note($in->{note});
        return {note => $in->{note}};
    }

    $self->_fail(400, "'anchor' needs 'path' and 'blob', or 'note'") unless $self->_safe_path($in->{path}) && !ref($in->{blob});
    $self->_fail(400, "'anchor' names no content in the repository") unless $self->{+VCS}->has_blob($in->{blob});
    my %anchor = (path => $in->{path}, blob => $in->{blob});

    if (defined $in->{lines}) {
        my $ok = ref($in->{lines}) eq 'ARRAY' && @{$in->{lines}};
        $ok &&= !grep {
                   ref($_) ne 'ARRAY'
                || @$_ != 2
                || grep({ !defined || ref || !m/\A[1-9][0-9]*\z/ } @$_)
                || $_->[0] > $_->[1]
        } @{$in->{lines}};
        $self->_fail(400, "'lines' must be a list of [first, last] line ranges") unless $ok;
        $anchor{lines} = [map { [$_->[0] + 0, $_->[1] + 0] } @{$in->{lines}}];
    }
    if (defined $in->{block}) {
        $self->_fail(400, "'block' must be a string") if ref $in->{block};
        $anchor{block} = $in->{block};
    }
    return \%anchor;
}

# A revision named in the query, resolved; undef when not given.
sub _rev($self, $req, $name) {
    my $rev = $req->query_parameters->get($name);
    return undef unless defined($rev) && length($rev);
    $self->_fail(400, "'$name' must be a revision") if $rev =~ m/\A-/;
    my $sha;
    return $sha if eval { $sha = $self->{+VCS}->resolve($rev); 1 };
    my $err = $@;
    die $err unless $err =~ m/\AUnknown revision /;
    $self->_fail(404, "Unknown revision '$rev'");
}

sub _fail($self, $status, $message) { die {status => $status, message => $message} }

sub _json($self, $data, $status = 200) {
    return [$status, ['Content-Type' => 'application/json; charset=utf-8'], [json_encode($data)]];
}

sub _error($self, $status, $message) { $self->_json({error => $message}, $status) }

sub _one_of($self, $value, @allowed) {
    return 0 unless defined($value) && !ref($value);
    return !!grep { $_ eq $value } @allowed;
}

sub is_loopback($class, $addr) {
    return defined($addr) && $addr =~ m/\A(?:127\.[0-9.]+|::1|::ffff:127\.[0-9.]+)\z/i ? 1 : 0;
}

# Who is asking, as {via => ...}, or undef when no one we know. Without a
# token every client is let in (the server listens on loopback only). With
# one, a loopback client needs nothing; any other needs the token, in the URL
# (once) or in the cookie that URL sets. Tokens of their own, mapped to a
# reviewer, would be looked up here too.
sub _requester($self, $req) {
    my $token = $self->{+TOKEN};
    return {via => 'open'} unless defined $token;
    return {via => 'loopback'} if $self->is_loopback($req->address);

    my $given = $req->query_parameters->get('token');
    return {via => 'url'} if defined($given) && $self->_same_secret($given, $token);

    my $cookie = $req->cookies->{$self->_cookie_name($req)};
    return {via => 'cookie'} if defined($cookie) && $self->_same_secret($cookie, $token);
    return undef;
}

# Compares in time that depends only on the length, not on where they differ.
sub _same_secret($self, $given, $secret) {
    return 0 unless length($given) == length($secret);
    my $diff = 0;
    $diff |= ord(substr($given, $_, 1)) ^ ord(substr($secret, $_, 1)) for 0 .. length($secret) - 1;
    return $diff == 0 ? 1 : 0;
}

# Browsers share cookies across ports, so each server needs its own name or
# two open reviews log each other out.
sub _cookie_name($self, $req) { 'rh_token_' . ($req->env->{SERVER_PORT} // 0) }

# Trade the token in the URL for a cookie, and drop it from the address bar
# and history.
# The token URL goes to the page, whatever path and query came with it: the
# printed URL is the root, and nothing from the request reaches Location.
sub _token_login($self, $req) {
    my $jar = $self->_cookie_name($req) . "=$self->{+TOKEN}; Path=/; HttpOnly; SameSite=Lax";
    return [303, ['Location' => '/', 'Set-Cookie' => $jar, 'Cache-Control' => 'no-store', 'Content-Type' => 'text/plain; charset=utf-8'], ['']];
}

sub _unauthorized($self) {
    my $text = "This review server needs a token from another machine.\n" . "Open the URL review-helper printed when it started, the one ending in ?token=...;\n" . "it sets a cookie so this browser can use the page.\n";
    return [401, ['Content-Type' => 'text/plain; charset=utf-8', 'Cache-Control' => 'no-store'], [$text]];
}

sub _host_ok($self, $req) {
    my $host = $req->env->{HTTP_HOST} // return 0;
    $host =~ m/\A(?:\[([0-9A-Fa-f:.]+)\]|([^:\[\]]+))(?::[0-9]+)?\z/ or return 0;
    return $self->{_hosts}{$self->_host_key($1 // $2)} ? 1 : 0;
}

# One spelling per host: lower case, an IPv6 address without brackets and in
# its shortest form.
sub _host_key($self, $name) {
    $name = lc($name) =~ s/\A\[(.*)\]\z/$1/r;
    my $packed = $name =~ m/:/ ? Socket::inet_pton(Socket::AF_INET6(), $name) : undef;
    return $packed ? Socket::inet_ntop(Socket::AF_INET6(), $packed) : $name;
}

# A form on any other page could post here. A JSON body needs a CORS
# preflight this server never grants.
sub _json_type_ok($self, $req) {
    my $type = $req->content_type // return 0;
    return $type =~ m{\A\s*application/json\s*(?:;|\z)}i ? 1 : 0;
}

sub _origin_ok($self, $req) {
    my $origin = $req->env->{HTTP_ORIGIN} // return 1;
    my $host   = $req->env->{HTTP_HOST}   // return 0;
    return lc($origin) eq lc("http://$host") ? 1 : 0;
}

# A relative path with no empty, '.' or '..' segments and no NUL or backslash.
sub _safe_path($self, $rel) {
    return 0 unless defined($rel) && length($rel);
    return 0 if $rel =~ m{[\0\\]};
    return 0 if grep { $_ eq '' || $_ eq '.' || $_ eq '..' } split m{/} => $rel, -1;
    return 1;
}

sub _send_file($self, $file) {
    $self->_fail(404, 'Not found') unless -f $file;
    open(my $fh, '<:raw', $file) or die "Cannot open '$file': $!";
    my ($ext) = $file =~ m/\.([^.\/]+)\z/;
    return [200, ['Content-Type' => $CONTENT_TYPES{lc($ext // '')} // 'application/octet-stream'], $fh];
}

sub _body($self, $req) {
    my $raw = $req->content;
    my $data;
    my $ok = eval { $data = json_decode(length($raw) ? $raw : '{}'); 1 };
    $self->_fail(400, 'The request body must be a JSON object') unless $ok && ref($data) eq 'HASH';
    return $data;
}

sub _text($self, $in, $key, $required) {
    my $value = $in->{$key};
    return undef if !defined($value) && !$required;
    $self->_fail(400, "'$key' must be a non-empty string") unless defined($value) && !ref($value) && $value =~ m/\S/;
    return $value;
}

sub _login($self) { scalar(getpwuid($<)) // getlogin() }

# Whose review this is, so a reader who opened someone else's port can tell.
sub _identity($self) {
    return {
        user     => $self->_login,
        host     => Sys::Hostname::hostname(),
        repo     => $self->{+VCS}->root,
        reviewer => $self->{+REVIEWER},
    };
}

# Pod::Simple::XHTML configured through its link hooks: a link to POD
# resolves to a marker, which links() turns into data-pod and data-section
# for the page to follow; a man page resolves to nothing.
package Review::Helper::Server::XHTML {
    our @ISA = ('Pod::Simple::XHTML');

    sub resolve_pod_page_link ($self, $to, $section = undef) {
        return undef unless defined($to) || defined($section);
        my $link = 'rh-pod:' . $self->encode_url(defined($to) ? "$to" : '');
        $link .= '#' . $self->encode_url("$section") if defined $section;
        return $link;
    }

    sub resolve_man_page_link ($self, @) { return undef }

    # "=for highlighter language=X" names the language of the code examples
    # after it, until the next one: they come out as
    # <pre><code class="language-X">, the paragraph itself not at all.
    sub start_for ($self, $flags) {
        return $self->SUPER::start_for($flags) unless ($flags->{target} // '') eq 'highlighter';
        $self->{rh_highlighter} = '';
        return;
    }

    sub end_for ($self, @rest) {
        my $text = delete $self->{rh_highlighter};
        return $self->SUPER::end_for(@rest) unless defined $text;
        ($self->{rh_language}) = $text =~ m/(?:\A|\s)language=([A-Za-z0-9_+#.-]+)/;
        return;
    }

    sub handle_text ($self, $text) {
        return $self->{rh_highlighter} .= $text if defined $self->{rh_highlighter};
        return $self->SUPER::handle_text($text);
    }

    sub start_Verbatim ($self, @rest) {
        $self->SUPER::start_Verbatim(@rest);
        $self->{scratch} =~ s/<code>\z/<code class="language-$self->{rh_language}">/ if defined $self->{rh_language};
        return;
    }

    # Each <a> as the page takes it: a link to POD as data-pod and
    # data-section (the section's own text), a web link's href only when it
    # is http or https, anything else with no attributes.
    sub links ($self, $html) {
        $html =~ s{<a\b([^>]*)>}{$self->_link($1)}ge;
        return $html;
    }

    sub _link ($self, $attrs) {
        my ($href) = $attrs =~ m/\bhref="([^"]*)"/;
        my $url = defined($href) ? $self->decode_entities($href) : '';
        if (my ($to, $section) = $url =~ m/\Arh-pod:([^#]*)(?:#(.*))?\z/s) {
            my @data = grep { length $_->[1] } map { [$_->[0], _unescape($_->[1] // '')] } ([pod => $to], [section => $section]);
            return '<a' . join('' => map { " data-$_->[0]=\"" . $self->encode_entities($_->[1]) . '"' } @data) . '>';
        }
        return '<a href="' . $self->encode_entities($url) . '">' if $url =~ m{\Ahttps?://}i;
        return '<a>';
    }

    sub _unescape ($text) {
        $text =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;
        utf8::decode($text);
        return $text;
    }
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Server - The review web app.

=head1 DESCRIPTION

A PSGI application serving one review: the static page from the share
directory and a JSON API over the review's directory
(L<Review::Helper::Store>) and its repository. File contents and diffs are
read live from the repository (L<Review::Helper::VCS>).

Every request must carry a C<Host> header naming C<127.0.0.1>, C<localhost>,
C<[::1]>, or one of C<allow_hosts> (any port, any case, an IPv6 address in
any spelling); anything else gets 403. This keeps DNS-rebinding pages out:
they reach the server under the attacker's own name.

Without a C<token> (the server listens on loopback only) nothing more is
asked: any local user can open the page, which shows whose review it is.
With one, a client whose address is loopback still needs nothing; any other
needs the token. A request carrying C<?token=TOKEN> is answered with 303 to
C</>, whatever its path and the rest of its query, setting the C<rh_token_PORT>
cookie (C<HttpOnly>, C<SameSite=Lax>, C<Path=/>; PORT is the server's
port, so servers on different ports keep separate cookies); later requests
carry that cookie. Anything else gets 401 and a short text page saying to
open the printed URL. Tokens are compared in constant time. A reverse proxy
on this machine reaches the server from loopback, so everyone who can reach
the proxy gets in without the token and sees internal error details.

POST requests must have C<Content-Type: application/json> (415 otherwise),
and an C<Origin> header, when present, must be C<http://> plus the C<Host>
(403 otherwise). This keeps pages served from other local ports from
posting to the API.

=head2 Routes

    GET  /                       the page (ux/html/index.html in the share directory)
    GET  /static/PATH            a file under ux/css, ux/js or ux/html in the share directory
    GET  /api/review             the review, its commits, notes, discussion, guide and seen marks
    GET  /api/tree?rev&base      every file at rev, with its kind; with base, what changed since
    GET  /api/file?rev&base&path one file at rev, and at base with the diff
    GET  /api/content/REV/PATH   a file's raw content at a revision
    GET  /api/languages          the language plugins loaded, and the problems found loading them
    GET  /languages/NAME/FILE    a loaded plugin's page module or highlighter grammar file
    POST /api/comment            add a comment: {body, kind, parent, anchor}
    POST /api/comment/ID         edit a comment: {body, status}, either or both
    POST /api/seen               mark a note seen or not: {note, seen}; or a file's content viewed: {file, seen}
    POST /api/archive            archive a thread or restore it: {comment, archived}

The standard's API specification, F<standards/API.md> in the share
directory, gives every route's JSON. Bad input gets 400 and
C<< {"error": "..."} >>; unknown ids and revisions get 404, as does a path
that names no file at either revision (a directory or a submodule
included). A git failure other than an unknown revision is a 500.

A file's C<kind> comes from the language plugins loaded
(L<Review::Helper::Languages>). C<GET /api/tree> reads the C<#!> lines of
the files no name or extension settles in one run of the VCS.

A broken review still loads. Records that do not parse are left out, a
F<guide.json> that does not parse (or is not a list) is served as no guide,
and a breakdown that does not parse (or is not a list) as no breakdown; the
server warns on standard error which file it skipped, and
C<review-helper check> names the problem.

POD is rendered with L<Pod::Simple::XHTML>, which ships with perl; a file's
C<docs> are left out when it cannot be loaded. Its link hooks are configured
so links come out as the standard allows in C<docs>: a link to POD as
C<data-pod> and C<data-section>, for the page to follow, a web link's
C<href> only when it is C<http> or C<https>, and any other link with no
attributes.

New comments record the server's C<reviewer>, and only that reviewer may
edit them (403 otherwise). A comment on a note marks it seen by the
reviewer. C<POST /api/seen> with C<file>, a blob in the repository (404
otherwise), marks that file content viewed by the reviewer, or not.

=head1 SYNOPSIS

    use Review::Helper::Server;

    my $app = Review::Helper::Server->new(store => $store)->to_app;

=head1 ATTRIBUTES

=over 4

=item $store = $server->store()

The review served, a L<Review::Helper::Store>. Required.

=item $vcs = $server->vcs()

Its repository. Default: the store's.

=item $languages = $server->languages()

The language plugins, a L<Review::Helper::Languages>. Default: the
installed plugins, loaded when the server is made.

=item $dir = $server->share_dir()

Where the page's files are. Default: L<Review::Helper::Util/share_dir>.

=item $router = $server->router()

The L<Router::Simple> routing table.

=item $who = $server->reviewer()

Who is reviewing, recorded on comments and seen marks. Default:
L<Review::Helper::Util/default_reviewer>.

=item $hosts = $server->allow_hosts()

Host names and addresses accepted in the C<Host> header besides loopback.

=item $token = $server->token()

The access token for clients beyond loopback, or undef when the server
listens on loopback only.

=back

=head1 PUBLIC METHODS

=over 4

=item $app = $server->to_app()

The PSGI application.

=item $res = $server->handle($env)

Answer one request.

=item $bool = Review::Helper::Server->is_loopback($addr)

True for a loopback address, IPv4, IPv6 or IPv4-mapped.

=back

=head1 SOURCE

The source code repository for Review-Helper can be found at
L<https://github.com/exodist/Review-Helper>.

=head1 MAINTAINERS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 AUTHORS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 COPYRIGHT

Copyright Chad Granum E<lt>exodist7@gmail.comE<gt>.

This program is free software; you can redistribute it and/or
modify it under the same terms as Perl itself.

See L<https://dev.perl.org/licenses/>

=cut
