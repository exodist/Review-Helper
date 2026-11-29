package Review::Helper::Languages;
use v5.36;

our $VERSION = '0.003';

use Cpanel::JSON::XS();
use File::Spec();
use File::Temp();
use POSIX();
use Time::HiRes();

use Review::Helper::Kind();
use Review::Helper::Languages::Plugin();
use Review::Helper::Util qw/share_dir/;

use Object::HashBase qw{
    <shipped_dir
    <user_dirs
    <hljs
    <found
    <loaded
};

my $PLUGIN = 'Review::Helper::Languages::Plugin';

# The sets, in the order the listing shows them.
my %SET_RANK = (user => 0, repository => 1, shipped => 2);

sub init($self) {
    $self->{+SHIPPED_DIR} //= File::Spec->catdir(share_dir(), 'languages');
    $self->{+USER_DIRS}   //= [grep { defined } $self->user_dir];
    $self->{+HLJS}        //= $self->shipped_hljs;
    $self->_load;
}

# The user set's directory: $XDG_CONFIG_HOME/review-helper/languages, else
# ~/.config/review-helper/languages; undef with neither. A relative
# XDG_CONFIG_HOME counts as unset, as the XDG base directory rules say.
sub user_dir($class) {
    my $config = $ENV{XDG_CONFIG_HOME};
    unless (defined($config) && $config =~ m{\A/}) {
        my $home = $ENV{HOME};
        return undef unless defined($home) && length($home);
        $config = File::Spec->catdir($home, '.config');
    }
    return File::Spec->catdir($config, 'review-helper', 'languages');
}

# The highlight.js languages the page ships: its grammar modules.
sub shipped_hljs($class) {
    my $dir = File::Spec->catdir(share_dir(), 'ux', 'js', 'highlight');
    opendir(my $dh, $dir) or return {};
    return                          {map { m/\A(.+)\.min\.js\z/ && $1 ne 'core' ? ($1 => 1) : () } readdir $dh};
}

# {{{ Loading

sub _load($self) {
    my @found = (
        $self->_read_set(shipped => $self->{+SHIPPED_DIR}),
        map { $self->_read_set(user => $_) } @{$self->{+USER_DIRS}},
    );
    $self->{+FOUND} = [sort { $a->name cmp $b->name || $SET_RANK{$a->set} <=> $SET_RANK{$b->set} || $a->dir cmp $b->dir } @found];

    $self->_same_names;
    my $loaded = $self->_choose;
    $self->_claims($loaded);
    return;
}

# Every plugin directory in a set's directory, read. A missing directory is
# an empty set; directories starting with '.' (a .git, say) are no plugins.
sub _read_set($self, $set, $dir) {
    opendir(my $dh, $dir) or return;
    my @names = sort grep { !m/\A\./ && -d File::Spec->catdir($dir, $_) } readdir $dh;
    return map { $PLUGIN->read(name => $_, set => $set, dir => File::Spec->catdir($dir, $_), hljs => $self->{+HLJS}) } @names;
}

# A name twice in the user set loads neither (standards/PLUGINS.md, 7.2).
sub _same_names($self) {
    my %by_name;
    push @{$by_name{$_->name}} => $_ for grep { $_->set eq 'user' } @{$self->{+FOUND}};
    for my $same (grep { @$_ > 1 } values %by_name) {
        for my $plugin (@$same) {
            $plugin->add_also_in($_->dir) for grep { $_ != $plugin } @$same;
        }
    }
    return;
}

# The plugin used for each name: the user's over the shipped one, of those
# that can load. One whose dependency is not loaded is refused, and so in
# turn any that depends on it; a refused user plugin leaves the shipped one
# of its name in use.
sub _choose($self) {
    while (1) {
        my %loaded;
        for my $plugin (grep { $_->loadable && !@{$_->also_in} } @{$self->{+FOUND}}) {
            my $have = $loaded{$plugin->name};
            $loaded{$plugin->name} = $plugin if !$have || $SET_RANK{$plugin->set} < $SET_RANK{$have->set};
        }

        my $refused = 0;
        for my $plugin (values %loaded) {
            for my $depends (grep { !$loaded{$_} } @{$plugin->depends}) {
                $plugin->add_error("depends on '$depends', which is not loaded");
                $refused++;
            }
        }
        next if $refused;

        for my $plugin (grep { $_->set eq 'user' } values %loaded) {
            my ($shipped) = grep { $_->set eq 'shipped' && $_->name eq $plugin->name } @{$self->{+FOUND}};
            $plugin->set_replaces($shipped) if $shipped;
        }
        return $self->{+LOADED} = \%loaded;
    }
}

# The claims each loaded plugin keeps: one two plugins of a set share is
# dropped from both (4.2), and one a user plugin makes is taken from the
# shipped set (7.2). Then the index the kinds come from.
sub _claims($self, $loaded) {
    my @plugins = sort { $a->name cmp $b->name } values %$loaded;

    my %by_set;
    for my $plugin (@plugins) {
        push @{$by_set{$plugin->set}{$_->{key}}} => $plugin for @{$plugin->claims};
    }
    my %user = %{$by_set{user} // {}};

    my %index;
    for my $plugin (@plugins) {
        my $share = $by_set{$plugin->set};
        my @kept;
        for my $claim (@{$plugin->claims}) {
            my @others = grep { $_ != $plugin } @{$share->{$claim->{key}}};
            $plugin->add_conflict($claim, $_->name) for @others;
            next if @others || ($plugin->set ne 'user' && $user{$claim->{key}});
            push @kept => $claim;
            $index{$claim->{key}} = $plugin->name;
        }
        $plugin->set_kept(\@kept);
    }
    $self->{_index} = \%index;
    return;
}

# }}} Loading

# {{{ Kinds

# A file's kind (standards/PLUGINS.md, 4.1): image, else a plugin's by the
# file's name, its extension (the longest claimed), then its #! line, read
# only when nothing else settles it and the content is not binary; else
# text. $bytes is the content, or its start; undef reads no #! line.
sub kind_for($self, $path, $bytes = undef) {
    my $kind = $self->path_kind($path);
    return $kind  if defined $kind;
    return 'text' if !defined($bytes) || Review::Helper::Kind->is_binary($bytes);
    my ($first) = split /\n/, $bytes, 2;
    return $self->interpreter_kind($first) // 'text';
}

# The kind a file's path settles: image, or a plugin's name or extension;
# undef when it settles none.
sub path_kind($self, $path) {
    return 'image' if Review::Helper::Kind->is_image($path);

    my $index  = $self->{_index};
    my ($name) = $path =~ m{([^/]*)\z};
    $name =~ tr/A-Z/a-z/;
    return $index->{"names\0$name"} if exists $index->{"names\0$name"};

    # Each '.' starts an extension the name ends with; the first is the
    # longest.
    for (my $at = index($name, '.'); $at >= 0; $at = index($name, '.', $at + 1)) {
        my $kind = $index->{"extensions\0" . substr($name, $at)};
        return $kind if defined $kind;
    }
    return undef;
}

# The kind a #! line names: its program, or the program env runs (the first
# word after it not starting with '-' and holding no '='), less a trailing
# run of digits and '.' (perl5.36, python3.12).
sub interpreter_kind($self, $first_line) {
    return undef unless defined($first_line) && $first_line =~ m/\A#!\s*(\S+)(.*)/;
    my ($program, $rest) = ($1, $2);
    ($program) = grep { !m/\A-/ && !m/=/ } split ' ', $rest if $program =~ m{(?:\A|/)env\z};
    return undef unless defined $program;
    $program =~ s{.*/}{};
    $program =~ s/[\d.]+\z//;
    return $self->{_index}{"interpreters\0$program"};
}

# }}} Kinds

# {{{ Reports

# A loaded plugin by name.
sub plugin($self, $name) { $self->{+LOADED}{$name} }

# The file GET /languages/NAME/FILE sends: (path on disk, content type) of a
# loaded plugin's page module or grammar file; empty for anything else.
sub static_file($self, $name, $file) {
    my $plugin = $self->plugin($name)   // return;
    my $type   = $plugin->serves($file) // return;
    my $path   = File::Spec->catfile($plugin->dir, split m{/} => $file);
    return -f $path ? ($path, $type) : ();
}

# The listing `review-helper languages` prints (standards/CLI.md).
sub listing($self) {
    $self->check_renders;
    my $out = '';
    for my $plugin (@{$self->{+FOUND}}) {
        $out .= join(' ' => $plugin->name, $plugin->set, $plugin->title // ()) . "\n";
        $out .= "  claims: " . join(' ' => map { $PLUGIN->claim_text($_) } @{$plugin->kept}) . "\n" if @{$plugin->kept};
        $out .= "  replaces: " . $plugin->replaces->name . ' ' . $plugin->replaces->set . "\n"      if $plugin->replaces;
        $out .= "  conflict: " . $PLUGIN->claim_text($_->[0]) . " also claimed by $_->[1]\n" for @{$plugin->conflicts};
        $out .= "  conflict: also in $_\n"                                                   for @{$plugin->also_in};
        $out .= "  problem: $_\n"                                                            for @{$plugin->errors}, @{$plugin->problems};
    }
    return $out;
}

# Each load error, conflict and problem, for people: what GET
# /api/languages sends as problems and serve prints when it starts.
sub problems($self) {
    my @problems;
    for my $plugin (@{$self->{+FOUND}}) {
        my $who = $plugin->name . ' (' . $plugin->set . ')';
        push @problems => map { "$who: $_" } @{$plugin->errors};
        push @problems => map { "$who: claims " . $PLUGIN->claim_text($_->[0]) . ", which $_->[1] claims too" } grep { $plugin->name lt $_->[1] } @{$plugin->conflicts};
        push @problems => map { "$who: also in $_" } @{$plugin->also_in};
        push @problems => map { "$who: $_" } @{$plugin->problems};
    }
    return \@problems;
}

# GET /api/languages (standards/API.md).
sub api($self) {
    $self->check_renders;
    my @languages = map {
        +{
            name      => $_->name,
            set       => $_->set,
            files     => $_->kept_files,
            manifest  => $_->manifest,
            render    => $self->render_status($_),
            data_only => Cpanel::JSON::XS::false(),
        }
    } sort { $a->name cmp $b->name } values %{$self->{+LOADED}};
    return {format => 1, languages => \@languages, problems => $self->problems};
}

# }}} Reports

# {{{ Render availability

# Whether each loaded plugin's render command can run here
# (standards/PLUGINS.md, 6.3), checked once.
sub check_renders($self) {
    $self->render_status($_) for sort { $a->name cmp $b->name } values %{$self->{+LOADED}};
    return;
}

# 'available', 'unavailable' (the reason added to the plugin's problems), or
# undef for a plugin with no render command.
sub render_status($self, $plugin) {
    my $render = $plugin->render // return undef;
    return $self->{_render}{$plugin->dir} //= do {
        my $why = $self->_render_unavailable($plugin, $render);
        $plugin->add_problem("render unavailable: $why") if defined $why;
        defined($why) ? 'unavailable' : 'available';
    };
}

# Why a render command cannot run, or undef when it can: every program it
# requires on PATH, and the command run with `check`, its input closed,
# exiting 0 within its timeout.
sub _render_unavailable($self, $plugin, $render) {
    for my $program (@{$render->{requires} // []}) {
        return "'$program' is not on PATH" unless $self->_on_path($program);
    }
    my ($program, @args) = @{$render->{command}};
    my $file = $program =~ m{\A\./(.*)\z}s ? File::Spec->catfile($plugin->dir, split m{/} => $1) : $self->_on_path($program);
    return $program =~ m{\A\./} ? "'$program' is not an executable file in the plugin" : "'$program' is not on PATH" unless defined($file) && -f $file && -x _;

    my $timeout = $plugin->render_timeout;
    my $err     = File::Temp->new;
    my $pid     = fork // die "Could not fork: $!";
    unless ($pid) {
        $ENV{REVIEW_HELPER_PLUGIN}          = $plugin->dir;
        $ENV{REVIEW_HELPER_RENDER_PROTOCOL} = 1;
        my $null = POSIX::open(File::Spec->devnull, POSIX::O_RDWR());
        if (chdir($plugin->dir) && defined($null) && defined(POSIX::dup2($null, 0)) && defined(POSIX::dup2($null, 1)) && defined(POSIX::dup2(fileno($err), 2))) {
            no warnings 'exec';
            exec {$file} $program, @args, 'check';
        }
        POSIX::_exit(127);
    }

    my $deadline = Time::HiRes::time() + $timeout;
    while (waitpid($pid, POSIX::WNOHANG()) == 0) {
        if (Time::HiRes::time() >= $deadline) {
            kill 'KILL', $pid;
            waitpid($pid, 0);
            return "its check did not finish within $timeout seconds";
        }
        Time::HiRes::sleep(0.02);
    }
    return undef unless $?;

    seek($err, 0, 0);
    my ($said) = grep { m/\S/ } map { s/\A\s+|\s+\z//gr } <$err>;
    my $status = $? & 127 ? 'was killed by signal ' . ($? & 127) : 'exited with status ' . ($? >> 8);
    return "its check $status" . (defined($said) ? ": $said" : '');
}

# The file a program name runs, found on PATH (an empty entry is the
# current directory); undef when none.
sub _on_path($self, $program) {
    return undef unless length($program);
    return -f $program && -x _ ? $program : undef if $program =~ m{/};
    for my $dir (split /:/, $ENV{PATH} // '', -1) {
        my $file = File::Spec->catfile(length($dir) ? $dir : '.', $program);
        return $file if -f $file && -x _;
    }
    return undef;
}

# }}} Render availability

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages - The language plugins a command uses, and the kinds they give files.

=head1 DESCRIPTION

Loads the language plugins (F<standards/PLUGINS.md>) of the shipped set (the
distribution's F<languages/>) and the user set
(F<$XDG_CONFIG_HOME/review-helper/languages>), combines them as section 7.2
says, and picks each file's kind from what the loaded plugins claim
(section 4.1). It reports what it found for C<review-helper languages>,
C<GET /api/languages> and the server's standard error.

A user plugin replaces a shipped one of its name whole, and takes any claim
it shares with a shipped plugin of another name. A claim two plugins of one
set share is dropped from both. A name found twice in the user set loads
neither, the shipped one of that name being used. A plugin with a load error,
or whose dependency is not loaded, is not loaded; a user plugin not loaded
leaves the shipped one of its name in use.

Loading reads every plugin's two JSON files once, when the object is made.

=head1 SYNOPSIS

    use Review::Helper::Languages;

    my $languages = Review::Helper::Languages->new;
    my $kind      = $languages->kind_for('bin/tool', $bytes);
    print $languages->listing;

=head1 ATTRIBUTES

=over 4

=item $dir = $languages->shipped_dir()

The shipped set's directory. Default: F<languages> in the share directory.

=item $dirs = $languages->user_dirs()

The user set's directories. Default: C<user_dir>, when there is one.

=item $names = $languages->hljs()

The highlight.js language names the page ships, as keys. Default:
C<shipped_hljs>.

=item $plugins = $languages->found()

Every plugin found, loaded or not, in the listing's order: by name, then
the user set before the shipped one.

=item $loaded = $languages->loaded()

The loaded plugins, by name.

=back

=head1 PUBLIC METHODS

=over 4

=item $languages = Review::Helper::Languages->new(%attributes)

Load the plugins.

=item $dir = Review::Helper::Languages->user_dir()

The user set's directory: F<$XDG_CONFIG_HOME/review-helper/languages>, else
F<$HOME/.config/review-helper/languages>; undef with neither. A relative
C<XDG_CONFIG_HOME> counts as unset.

=item $names = Review::Helper::Languages->shipped_hljs()

The highlight.js languages the page ships, from its grammar modules, as
keys.

=item $kind = $languages->kind_for($path)

=item $kind = $languages->kind_for($path, $bytes)

A file's kind: C<image>, the name of the plugin claiming its name, else
its extension (the longest claimed), else the interpreter its C<#!> line
runs (read from C<$bytes>, the content or its start, only when not binary),
else C<text>.

=item $kind = $languages->path_kind($path)

The kind the path alone settles (C<image>, a name or an extension), or
undef.

=item $kind = $languages->interpreter_kind($first_line)

The kind of the plugin claiming the program a C<#!> line runs, or undef.
Through C<env>, the program is the first later word not starting with C<->
and holding no C<=>; a trailing run of digits and C<.> is left out.

=item $plugin = $languages->plugin($name)

The loaded L<Review::Helper::Languages::Plugin> of that name, or undef.

=item ($path, $type) = $languages->static_file($name, $file)

The file on disk and content type for C<GET /languages/NAME/FILE>: a loaded
plugin's page module or highlighter grammar file. Empty for anything else.

=item $text = $languages->listing()

What C<review-helper languages> prints: each plugin found, then its claims,
what it replaces, its conflicts and its problems.

=item $problems = $languages->problems()

Each load error, conflict and problem, for people, naming the plugin and
its set.

=item $data = $languages->api()

The body of C<GET /api/languages>.

=item $languages->check_renders()

Check, once, whether each loaded plugin's render command can run.

=item $status = $languages->render_status($plugin)

C<available> or C<unavailable> (the reason added to the plugin's problems),
checked once: every program in C<requires> on C<PATH>, and the command,
run with C<check> in the plugin's directory with its input closed, exiting
0 within its timeout. Undef for a plugin with no render command.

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
