package Review::Helper::Languages::Plugin;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Digest::SHA();
use File::Spec();
use Scalar::Util qw/looks_like_number/;

use Review::Helper::Kind();
use Review::Helper::Util qw/json_decode/;

use Object::HashBase qw{
    <name
    <set
    <dir
    <manifest
    <files
    <claims
    <errors
    <problems
    <kept
    <conflicts
    <also_in
    +replaces
    <data_only
    +hash
    <has_runnable
    <trusted
    <runnable
    +runs
    +against
    +choice
};

# The plugin format versions this backend loads (standards/PLUGINS.md, 8).
my %FORMATS = (1 => 1);

# The claim types of files.json, in the order they are listed.
my @CLAIM_TYPES = qw/extensions names interpreters/;

# The core kinds no plugin may be named.
my %CORE = map { ($_ => 1) } qw/image text/;

# The manifest fields that name a file in the plugin.
my @NAMED = qw/page drafter breakdowns/;

# The manifest fields naming runnable parts (standards/PLUGINS.md, 7.3.2),
# left out of a repository plugin read as data only; a highlighter whose
# grammar is a module is one too.
my @RUNNABLE = qw/render page drafter breakdowns/;

sub init($self) {
    croak "'$_' is a required attribute" for grep { !defined $self->{$_} } NAME(), SET(), DIR();

    $self->{+CLAIMS}    //= [];
    $self->{+ERRORS}    //= [];
    $self->{+PROBLEMS}  //= [];
    $self->{+KEPT}      //= [];
    $self->{+CONFLICTS} //= [];
    $self->{+ALSO_IN}   //= [];
    $self->{+AGAINST}   //= [];
}

# Read the plugin in $dir, named by the directory's name. Every load error
# found is in errors(); a plugin with none can load.
sub read($class, %args) {
    my $self  = $class->new(%args);
    my $hljs  = $args{hljs} // {};
    my $name  = $self->{+NAME};
    my $error = sub ($msg) { push @{$self->{+ERRORS}} => $msg };

    if    ($CORE{$name})                    { $error->("'$name' is a core kind") }
    elsif ($name !~ m/\A[a-z][a-z0-9-]*\z/) { $error->("'$name' is not a plugin name") }

    my $manifest = $self->{+MANIFEST} = $self->_json('language.json');
    if ($manifest && $self->{+SET} eq 'repository') {
        my $module = $self->_grammar_module($manifest);
        $self->{+HAS_RUNNABLE} = ($module || grep { defined $manifest->{$_} } @RUNNABLE) ? 1 : 0;
        delete @{$manifest}{@RUNNABLE, $module ? 'highlighter' : ()} if $self->{+DATA_ONLY};
    }
    my $files = $self->{+FILES} = $self->_json('files.json');
    $self->_check_manifest($manifest, $hljs) if $manifest;
    $self->_check_files($files)              if $files;

    return $self;
}

sub loadable($self) { @{$self->{+ERRORS}} ? 0 : 1 }

# Whether a manifest's highlighter grammar is a module (a .js file).
sub _grammar_module($self, $manifest) {
    my $highlighter = $manifest->{highlighter};
    return 0 unless ref($highlighter) eq 'HASH';
    my $grammar = $highlighter->{grammar};
    return defined($grammar) && !ref($grammar) && $grammar =~ m/\.js\z/ ? 1 : 0;
}

sub hash($self) { $self->{+HASH} }

sub runs($self) { $self->{+RUNS} }

sub set_runs($self, $runs) { $self->{+RUNS} = $runs }

sub against($self) { $self->{+AGAINST} }

sub set_against($self, $against) { $self->{+AGAINST} = $against }

sub choice($self) { $self->{+CHOICE} }

sub set_choice($self, $choice) { $self->{+CHOICE} = $choice }

# The content hash (standards/PLUGINS.md, 7.3.3): a repository plugin's at
# the trusted revision, given when it was made; an installed plugin's over
# its directory, computed once. Undef when it cannot be read.
sub content_hash($self) {
    return $self->{+HASH} if exists($self->{+HASH}) || $self->{+SET} eq 'repository';
    my @files;
    my $ok = eval { $self->_hash_files($self->{+DIR}, '', \@files); 1 };
    return $self->{+HASH} = $ok ? $self->hash_files(\@files) : undef;
}

# Every file under a directory, for its hash. A symbolic link to a file
# counts as that file; one to a directory is not followed.
sub _hash_files($self, $dir, $rel, $files) {
    opendir(my $dh, $dir) or die "Cannot read $dir: $!";
    for my $name (sort grep { $_ ne '.' && $_ ne '..' } readdir $dh) {
        my $path = File::Spec->catfile($dir, $name);
        my $file = length($rel) ? "$rel/$name" : $name;
        if (-d $path) {
            $self->_hash_files($path, $file, $files) unless -l $path;
            next;
        }
        next unless -f $path;
        open(my $fh, '<:raw', $path) or die "Cannot read $path: $!";
        my $content = do { local $/; <$fh> }
            // '';
        push @$files => {path => $file, executable => ((stat $path)[2] & 0111) ? 1 : 0, content => $content};
    }
    return;
}

# The hash of a plugin's files ({path, executable, content}, paths and
# contents as bytes): "sha256:" and the SHA-256, in lowercase hex, of each
# file in code-point order of its path: the path, NUL, 755 or 644, NUL,
# the content's length in bytes, NUL, then the content.
sub hash_files($class, $files) {
    my $sha = Digest::SHA->new(256);
    for my $file (sort { $a->{path} cmp $b->{path} } @$files) {
        $sha->add(join("\0" => $file->{path}, $file->{executable} ? '755' : '644', length($file->{content})) . "\0", $file->{content});
    }
    return 'sha256:' . $sha->hexdigest;
}

sub title($self) {
    my $title = $self->{+MANIFEST} ? $self->{+MANIFEST}{title} : undef;
    return defined($title) && !ref($title) && length($title) ? $title : undef;
}

sub depends($self) { $self->{+MANIFEST}{depends} // [] }

sub render($self) { $self->{+MANIFEST} ? $self->{+MANIFEST}{render} : undef }

# Whether the backend renders a documentation format of its files: a docs
# entry rendered_by backend (standards/PLUGINS.md, 5.6).
sub renders_docs($self) {
    my $docs = $self->{+MANIFEST} ? $self->{+MANIFEST}{docs} : undef;
    return 0 unless ref($docs) eq 'ARRAY';
    return (grep { ref($_) eq 'HASH' && ($_->{rendered_by} // '') eq 'backend' } @$docs) ? 1 : 0;
}

# The seconds one run of the render command may take.
sub render_timeout($self) {
    my $timeout = ($self->render // {})->{timeout} // 10;
    return $timeout > 60 ? 60 : $timeout + 0;
}

sub add_error($self, $msg) { push @{$self->{+ERRORS}} => $msg }

sub add_problem($self, $msg) { push @{$self->{+PROBLEMS}} => $msg }

sub add_conflict($self, $claim, $other) { push @{$self->{+CONFLICTS}} => [$claim, $other] }

sub set_conflicts($self, $conflicts) { $self->{+CONFLICTS} = $conflicts }

sub add_also_in($self, $dir) { push @{$self->{+ALSO_IN}} => $dir }

sub set_kept($self, $kept) { $self->{+KEPT} = $kept }

sub replaces($self) { $self->{+REPLACES} }

sub set_replaces($self, $plugin) { $self->{+REPLACES} = $plugin }

# The kept claims in the shape of files.json, with only the types it has.
sub kept_files($self) {
    my %files;
    push @{$files{$_->{type}}} => $_->{value} for @{$self->{+KEPT}};
    return \%files;
}

# The file a manifest field names, for GET /languages/NAME/FILE: the page
# module, or the highlighter's grammar file.
sub serves($self, $file) {
    my $manifest = $self->{+MANIFEST} // return undef;
    my $grammar  = ref($manifest->{highlighter}) eq 'HASH' ? $manifest->{highlighter}{grammar} : undef;
    return 'text/javascript; charset=utf-8' if defined($manifest->{page}) && $manifest->{page} eq $file;
    return undef unless defined($grammar) && $grammar eq $file;
    return $grammar =~ m/\.json\z/ ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8';
}

# How a claim is written for people: an interpreter as #!name.
sub claim_text($class, $claim) {
    return $claim->{type} eq 'interpreters' ? "#!$claim->{value}" : $claim->{value};
}

sub _json($self, $file) {
    my $path = File::Spec->catfile($self->{+DIR}, $file);
    unless (-f $path) {
        $self->add_error("$file is missing");
        return undef;
    }
    my $data;
    my $ok = open(my $fh, '<:raw', $path);
    $ok &&= eval { $data = json_decode(join '' => <$fh>); 1 };
    return $data if $ok && ref($data) eq 'HASH';
    $self->add_error("$file does not parse as a JSON object");
    return undef;
}

sub _check_manifest($self, $manifest, $hljs) {
    my $name   = $self->{+NAME};
    my $format = $manifest->{format};
    if (!defined $format) {
        $self->add_error("language.json has no format");
    }
    elsif (ref($format) || !looks_like_number($format) || !grep { $format == $_ } keys %FORMATS) {
        $self->add_error("language.json's format is not one this backend loads (" . join(', ' => sort keys %FORMATS) . ")");
    }
    $self->add_error("language.json's name is not the directory's name, '$name'") unless defined($manifest->{name}) && !ref($manifest->{name}) && $manifest->{name} eq $name;
    $self->add_error("language.json has no title")                                unless defined $self->title;

    # A field that is null is absent.
    $self->_check_highlighter($manifest->{highlighter}, $hljs) if defined $manifest->{highlighter};
    for my $field (@NAMED) {
        $self->_check_named($field, $manifest->{$field}) if defined $manifest->{$field};
    }
    $self->_check_render($manifest->{render}) if defined $manifest->{render};

    my $depends = $manifest->{depends};
    $self->add_error("depends must be a list of plugin names") if defined($depends) && !$self->_strings($depends);
    return;
}

sub _check_highlighter($self, $highlighter, $hljs) {
    my @given = ref($highlighter) eq 'HASH' ? grep { defined $highlighter->{$_} } qw/hljs grammar/ : ();
    return $self->add_error("highlighter must name one of hljs and grammar") unless @given == 1;

    my $value = $highlighter->{$given[0]};
    if ($given[0] eq 'hljs') {
        return $self->add_error("highlighter's hljs must be a language name")                                 unless defined($value) && !ref($value) && length($value);
        $self->add_problem("highlighter hljs '$value' is not a language the page ships; its files are plain") unless $hljs->{$value};
        return;
    }
    return $self->add_error("highlighter's grammar must name a .js or .json file") unless defined($value) && !ref($value) && $value =~ m/\.(?:js|json)\z/;
    return $self->_check_named('highlighter.grammar', $value);
}

# A file the manifest names: a relative path, with no '..' segment, to a
# file in the plugin.
sub _check_named($self, $field, $value) {
    return $self->add_error("$field must name a file in the plugin")                 unless defined($value) && !ref($value);
    return $self->add_error("$field: '$value' is not a relative path in the plugin") unless $self->_relative($value);
    return $self->add_error("$field: '$value' is missing")                           unless -f File::Spec->catfile($self->{+DIR}, split m{/} => $value);
    return;
}

sub _check_render($self, $render) {
    return $self->add_error("render must be an object") unless ref($render) eq 'HASH';

    my $command = $render->{command};
    if (!$self->_strings($command) || !@$command) {
        $self->add_error("render: command must be a list of strings");
    }
    elsif ($command->[0] =~ m{\A\./(.*)\z}s) {
        $self->_check_named('render', $1);
    }
    $self->add_error("render: requires must be a list of strings") if defined($render->{requires}) && !$self->_strings($render->{requires});

    my $timeout = $render->{timeout} // return;
    return $self->add_error("render: timeout must be a whole number of seconds from 1 to 60") unless !ref($timeout) && $timeout =~ m/\A[0-9]+\z/ && $timeout >= 1;
    $self->add_problem("render: timeout $timeout is above 60; 60 is used") if $timeout > 60;
    return;
}

sub _check_files($self, $files) {
    my %seen;
    for my $type (@CLAIM_TYPES) {
        next unless defined $files->{$type};
        my $list = $files->{$type};
        unless ($self->_strings($list) && !grep { !length } @$list) {
            $self->add_error("files.json's $type must be a list of non-empty strings");
            next;
        }
        for my $value (@$list) {
            if ($type eq 'extensions' && $value !~ m/\A\../s) {
                $self->add_error("files.json: extension '$value' does not start with '.'");
                next;
            }
            if ($type eq 'extensions' && Review::Helper::Kind->is_image_extension($value)) {
                $self->add_error("files.json claims $value, an image extension (images are core)");
                next;
            }
            my $key = $self->claim_key($type, $value);
            push @{$self->{+CLAIMS}} => {type => $type, value => $value, key => $key} unless $seen{$key}++;
        }
    }
    return;
}

# What two claims share when they are the same claim: a name or an
# extension compared without regard to ASCII case, an interpreter exactly.
sub claim_key($class, $type, $value) {
    return "$type\0" . ($type eq 'interpreters' ? $value : $value =~ tr/A-Z/a-z/r);
}

sub _strings($self, $list) {
    return ref($list) eq 'ARRAY' && !grep { !defined || ref } @$list;
}

sub _relative($self, $path) {
    return length($path) && !grep { $_ eq '' || $_ eq '.' || $_ eq '..' } split m{/} => $path, -1;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages::Plugin - One language plugin, as read from its directory.

=head1 DESCRIPTION

A language plugin (F<standards/PLUGINS.md>): a directory holding
F<language.json> (the manifest) and F<files.json> (the files it claims).
C<read> reads and checks both, recording each load error
(F<standards/PLUGINS.md> section 7.4) in C<errors> and each problem that is
not one (an unknown highlighter, a render timeout above 60) in
C<problems>. L<Review::Helper::Languages> combines plugins into the set a
command uses and records in each what it keeps.

=head1 SYNOPSIS

    use Review::Helper::Languages::Plugin;

    my $plugin = Review::Helper::Languages::Plugin->read(
        name => 'perl',
        set  => 'shipped',
        dir  => '/path/to/languages/perl',
        hljs => {perl => 1},
    );
    print "$_\n" for @{$plugin->errors};

=head1 ATTRIBUTES

=over 4

=item $name = $plugin->name()

The plugin's name: its directory's name.

=item $set = $plugin->set()

The set it came from: C<user>, C<repository> or C<shipped>.

=item $dir = $plugin->dir()

Its directory on disk: for a repository plugin, the copy written out of
the trusted revision (L<Review::Helper::Languages::Repository>), or, for
one not read (a symbolic link in it), its path in the repository.

=item $bool = $plugin->data_only()

Given true when reading a repository plugin without its runnable parts:
the manifest fields naming them (C<render>, C<page>, C<drafter>,
C<breakdowns>, and C<highlighter> when its grammar is a module) are left
out of C<manifest> and not checked.

=item $hash = $plugin->hash()

A repository plugin's content hash at the trusted revision; undef for one
not read. See C<content_hash> for any plugin's.

=item $bool = $plugin->has_runnable()

For a repository plugin, true when its manifest names runnable parts.

=item $bool = $plugin->trusted()

For a repository plugin, true when the trust record trusts it at its hash.

=item $bool = $plugin->runnable()

For a repository plugin, true when it was read with its runnable parts
(C<--repo-languages>, and trusted).

=item $manifest = $plugin->manifest()

F<language.json>, decoded; undef when it is missing or does not parse.

=item $files = $plugin->files()

F<files.json>, decoded; undef when it is missing or does not parse.

=item $claims = $plugin->claims()

Each claim of F<files.json>, once, in the order listed (extensions, names,
interpreters): C<< {type => 'extensions', value => '.pm', key => ...} >>.
C<key> is the same for two claims that are the same claim.

=item $errors = $plugin->errors()

Its load errors, for people.

=item $problems = $plugin->problems()

Problems that are not load errors, for people.

=item $kept = $plugin->kept()

The claims it keeps once the sets are combined.

=item $conflicts = $plugin->conflicts()

Each claim it lost to another plugin of its set: C<[$claim, $other_name]>.

=item $dirs = $plugin->also_in()

For a name found twice in the user set, the other directories holding it.

=item $against = $plugin->against()

The plugins of the other side it conflicts with (F<standards/PLUGINS.md>,
section 7.3.4): for a repository plugin the installed ones, for an
installed one the repository ones. Each a hashref C<< {plugin, name,
shared} >>: the other plugin, whether they have the same name, and the
claims they share.

=item $choice = $plugin->choice()

A repository plugin's state in a conflict: C<pending>, C<repository> or
C<installed>; undef when it conflicts with none.

=item $bool = $plugin->runs()

For a repository plugin, true when its runnable parts load: C<runnable>,
and it is used.

=back

=head1 PUBLIC METHODS

=over 4

=item $plugin = Review::Helper::Languages::Plugin->read(name => $name, set => $set, dir => $dir, hljs => \%names)

Read the plugin in C<$dir>. C<hljs> holds the highlight.js language names
the page ships, as keys.

=item $bool = $plugin->loadable()

True when it has no load error.

=item $title = $plugin->title()

The manifest's C<title>, or undef.

=item $names = $plugin->depends()

The names of the plugins it depends on.

=item $render = $plugin->render()

The manifest's C<render>, or undef.

=item $bool = $plugin->renders_docs()

True when the manifest's C<docs> has an entry C<rendered_by> C<backend>:
the plugin's render command renders a documentation format of its files.

=item $seconds = $plugin->render_timeout()

The seconds one run of its render command may take: C<timeout>, 10 when
absent, 60 at most.

=item $plugin->add_error($msg)

=item $plugin->add_problem($msg)

=item $plugin->add_conflict($claim, $other_name)

=item $plugin->add_also_in($dir)

=item $plugin->set_kept(\@claims)

=item $plugin->set_conflicts(\@conflicts)

=item $plugin->set_against(\@against)

=item $plugin->set_choice($choice)

=item $plugin->set_runs($bool)

=item $plugin->set_replaces($other)

Record what combining the sets found.

=item $other = $plugin->replaces()

The plugin it replaces whole, or undef.

=item $files = $plugin->kept_files()

The kept claims in the shape of F<files.json>, with only the types it has.

=item $type = $plugin->serves($file)

The content type C<GET /languages/NAME/FILE> sends C<$file> with, when it is
the plugin's page module or highlighter grammar file; else undef.

=item $hash = $plugin->content_hash()

Its content hash (F<standards/PLUGINS.md>, section 7.3.3): a repository
plugin's C<hash>; an installed plugin's over every file under its
directory (a symbolic link to a file counting as the file, one to a
directory not followed), each file executable or not by its mode,
computed once. Undef when it cannot be read.

=item $hash = Review::Helper::Languages::Plugin->hash_files(\@files)

The content hash of files given as C<< {path, executable, content} >>
(path relative to the plugin's directory with C</> separators, and
content, as bytes): C<sha256:> and the lowercase hex SHA-256 of each file,
in code-point order of its path: the path, a NUL, C<755> or C<644>, a
NUL, the content's length in bytes, a NUL, then the content.

=item $text = Review::Helper::Languages::Plugin->claim_text($claim)

A claim as written for people: an interpreter as C<#!name>.

=item $key = Review::Helper::Languages::Plugin->claim_key($type, $value)

What two claims share when they are the same claim: a name or an extension
compared without regard to ASCII case, an interpreter exactly.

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
