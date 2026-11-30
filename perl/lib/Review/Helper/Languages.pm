package Review::Helper::Languages;
use v5.36;

our $VERSION = '0.003';

use Cpanel::JSON::XS();
use File::Spec();

use Review::Helper::Kind();
use Review::Helper::Languages::Plugin();
use Review::Helper::Languages::Render();
use Review::Helper::Util qw/share_dir/;

use Object::HashBase qw{
    <shipped_dir
    <user_dirs
    <repository
    <hljs
    <found
    <loaded
};

my $PLUGIN = 'Review::Helper::Languages::Plugin';

# The sets, in the order the listing shows them.
my %SET_RANK = (user => 0, repository => 1, shipped => 2);

sub init($self) {
    $self->{+SHIPPED_DIR} //= File::Spec->catdir(share_dir(), 'languages');
    $self->{+USER_DIRS}   //= $self->default_user_dirs;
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

# The user set's directories: user_dir, then each directory
# REVIEW_HELPER_LANGUAGES lists (colon-separated, empty entries skipped),
# made absolute.
sub default_user_dirs($class) {
    my @extra = map { File::Spec->rel2abs($_) } grep { length } split m/:/ => $ENV{REVIEW_HELPER_LANGUAGES} // '';
    return [grep({ defined } $class->user_dir), @extra];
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
        (map { $self->_read_set(user => $_) } @{$self->{+USER_DIRS}}),
        ($self->{+REPOSITORY} ? $self->{+REPOSITORY}->plugins($self->{+HLJS}) : ()),
    );
    $self->{+FOUND} = [sort { $a->name cmp $b->name || $SET_RANK{$a->set} <=> $SET_RANK{$b->set} || $a->dir cmp $b->dir } @found];

    $self->_same_names;
    $self->_combine;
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

# The plugins used and the claims each keeps (standards/PLUGINS.md, 7.2 and
# 7.3.4). One whose dependency is not loaded is refused, and so in turn any
# that depends on it, so the sets are combined again until every
# dependency is loaded.
sub _combine($self) {
    while (1) {
        my $c       = $self->_combination;
        my $refused = 0;
        for my $plugin (sort { $a->name cmp $b->name } values %{$c->{loaded}}) {
            for my $depends (grep { !$c->{loaded}{$_} } @{$plugin->depends}) {
                $plugin->add_error("depends on '$depends', which is not loaded");
                $refused++;
            }
        }
        next if $refused;
        return $self->_apply($c);
    }
}

# The sets combined, as the plugins that can load are now: the plugins
# used, the claims each keeps, and the repository plugins' conflicts, by
# plugin (refaddr).
sub _combination($self) {
    my %c = map { ($_ => {}) } qw/loaded kept conflicts against choice replaces/;

    # The installed plugins: the user's over the shipped one of its name.
    my (%installed, @repository);
    for my $plugin (grep { $_->loadable && !@{$_->also_in} } @{$self->{+FOUND}}) {
        if ($plugin->set eq 'repository') {
            push @repository => $plugin;
            next;
        }
        my $have = $installed{$plugin->name};
        $installed{$plugin->name} = $plugin if !$have || $SET_RANK{$plugin->set} < $SET_RANK{$have->set};
    }
    for my $plugin (grep { $_->set eq 'user' } values %installed) {
        my ($shipped) = grep { $_->set eq 'shipped' && $_->name eq $plugin->name } @{$self->{+FOUND}};
        $c{replaces}{$plugin} = $shipped if $shipped;
    }

    # A claim two plugins of a set share is dropped from both (4.2); one a
    # user plugin makes is taken from the shipped set (7.2).
    my @installed = sort { $a->name cmp $b->name } values %installed;
    my %by_set;
    for my $plugin (@installed, @repository) {
        push @{$by_set{$plugin->set}{$_->{key}}} => $plugin for @{$plugin->claims};
    }
    for my $plugin (@installed, @repository) {
        my $share = $by_set{$plugin->set};
        for my $claim (@{$plugin->claims}) {
            my @others = grep { $_ != $plugin } @{$share->{$claim->{key}}};
            push @{$c{conflicts}{$plugin}} => map { [$claim, $_->name] } @others;
            next if @others || ($plugin->set eq 'shipped' && $by_set{user}{$claim->{key}});
            push @{$c{kept}{$plugin}} => $claim;
        }
    }

    # A repository plugin sharing a name or a claim with installed plugins
    # is used only when the human chose it (7.3.4).
    $c{loaded}{$_->name} = $_ for @installed;
    my %taken;
    for my $repo (@repository) {
        my @against;
        for my $plugin (@installed) {
            my %has    = map { ($_->{key} => 1) } @{$c{kept}{$plugin} // []};
            my $name   = $plugin->name eq $repo->name ? 1 : 0;
            my @shared = grep { $has{$_->{key}} } @{$c{kept}{$repo} // []};
            push @against => {plugin => $plugin, name => $name, shared => \@shared} if $name || @shared;
        }
        unless (@against) {
            $c{loaded}{$repo->name} = $repo;
            next;
        }
        $c{against}{$repo} = \@against;
        push @{$c{against}{$_->{plugin}}} => {%$_, plugin => $repo} for @against;

        my $choice = $self->_recorded_choice($repo, \@against) // 'pending';
        $c{choice}{$repo} = $choice;
        next unless $choice eq 'repository';
        $c{replaces}{$repo}     = $installed{$repo->name} if $installed{$repo->name};
        $c{loaded}{$repo->name} = $repo;
        $taken{$_->{key}}       = 1 for @{$c{kept}{$repo} // []};
    }
    for my $plugin (@installed, @repository) {
        if (($c{loaded}{$plugin->name} // 0) != $plugin) {
            delete $c{kept}{$plugin};
            next;
        }
        $c{kept}{$plugin} = [grep { !$taken{$_->{key}} } @{$c{kept}{$plugin} // []}] if $plugin->set ne 'repository';
    }
    return \%c;
}

# The human's answer recorded for a repository plugin against these
# installed plugins, or undef.
sub _recorded_choice($self, $repo, $against) {
    my $repository = $self->{+REPOSITORY} // return undef;
    return $repository->trust->choice($repository->identity, $repo->name, $repo->hash, $self->installed_refs($against));
}

# The installed plugins of a repository plugin's conflicts as a choice
# names them: {plugin, set, hash}, by name.
sub installed_refs($class, $against) {
    return [map { +{plugin => $_->{plugin}->name, set => $_->{plugin}->set, hash => $_->{plugin}->content_hash} } sort { $a->{plugin}->name cmp $b->{plugin}->name } @$against];
}

# Record a combination on the plugins, and index the claims kept.
sub _apply($self, $c) {
    my $loaded = $self->{+LOADED} = $c->{loaded};
    my %index;
    for my $plugin (@{$self->{+FOUND}}) {
        my $used = ($loaded->{$plugin->name} // 0) == $plugin;
        $plugin->set_kept($c->{kept}{$plugin}           // []);
        $plugin->set_conflicts($c->{conflicts}{$plugin} // []);
        $plugin->set_against($c->{against}{$plugin}     // []);
        $plugin->set_choice($c->{choice}{$plugin});
        $plugin->set_replaces($used                                                  ? $c->{replaces}{$plugin} : undef);
        $plugin->set_runs($plugin->set eq 'repository' && $plugin->runnable && $used ? 1                       : 0);
        $index{$_->{key}} = $plugin->name for @{$plugin->kept};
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
        if ($plugin->set eq 'repository' && defined $plugin->hash) {
            $out .= "  hash: " . $plugin->hash . "\n";
            $out .= "  trust: " . ($plugin->trusted ? 'trusted' : 'untrusted') . "\n  runs: " . ($plugin->runs ? 'yes' : 'no') . "\n" if $plugin->has_runnable;
        }
        $out .= "  conflict: " . $PLUGIN->claim_text($_->[0]) . " also claimed by $_->[1]\n"                                                         for @{$plugin->conflicts};
        $out .= "  conflict: also in $_\n"                                                                                                           for @{$plugin->also_in};
        $out .= "  against: " . join(' ' => $_->{plugin}->name, $_->{plugin}->set, $_->{plugin}->content_hash // '', $self->against_what($_)) . "\n" for @{$plugin->against};
        $out .= "  choice: " . $plugin->choice . "\n" if defined $plugin->choice;
        $out .= "  problem: $_\n" for @{$plugin->errors}, @{$plugin->problems};
    }
    return $out;
}

# What a plugin shares with one of the other side it conflicts with, for
# people: "name", or the claims.
sub against_what($class, $against) {
    return 'name' if $against->{name};
    return join ' ' => map { $PLUGIN->claim_text($_) } @{$against->{shared}};
}

# The repository plugins whose runnable parts load, by name: serve warns
# of them in shared mode (standards/PLUGINS.md, 7.3.6).
sub runnable_repository($self) {
    return [map { $_->name } grep { $_->runs } sort { $a->name cmp $b->name } values %{$self->{+LOADED}}];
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
        push @problems => "$who: conflicts with " . join(', ' => map { $_->{plugin}->name . ' (' . $_->{plugin}->set . ')' } @{$plugin->against}) . "; a choice is pending (review-helper languages choose), so it is not used"
            if ($plugin->choice // '') eq 'pending';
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
            data_only => $_->set eq 'repository' && $_->has_runnable && !$_->runnable ? Cpanel::JSON::XS::true() : Cpanel::JSON::XS::false(),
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
    my $runner = 'Review::Helper::Languages::Render';
    for my $program (@{$render->{requires} // []}) {
        return "'$program' is not on PATH" unless $runner->on_path($program);
    }
    my $result = $runner->run($plugin, 'check');
    return $result->{error}                                                          if $result->{error};
    return "its check did not finish within " . $plugin->render_timeout . " seconds" if $result->{timed_out};
    return undef unless $result->{status};

    my $said = $runner->said($result);
    return "its check " . $runner->ended($result) . (defined($said) ? ": $said" : '');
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
distribution's F<languages/>), the user set
(F<$XDG_CONFIG_HOME/review-helper/languages> and the directories
C<REVIEW_HELPER_LANGUAGES> lists) and, when given one, the repository set
(L<Review::Helper::Languages::Repository>); combines them as sections 7.2
and 7.3.4 say, and picks each file's kind from what the loaded plugins
claim (section 4.1). It reports what it found for
C<review-helper languages>, C<GET /api/languages> and the server's
standard error.

A user plugin replaces a shipped one of its name whole, and takes any claim
it shares with a shipped plugin of another name. A claim two plugins of one
set share is dropped from both. A name found twice in the user set loads
neither, the shipped one of that name being used. A plugin with a load error,
or whose dependency is not loaded, is not loaded; a user plugin not loaded
leaves the shipped one of its name in use.

A repository plugin with an installed plugin's name, or sharing a claim
with one, is a conflict: until the trust record holds the human's choice
for it (against those installed plugins, with their content hashes), it
is pending and not used; chosen, it replaces an installed plugin of its
name whole and takes the claims it shares; not chosen, it is not used. A
repository plugin in conflict with none is used.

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

The user set's directories. Default: C<default_user_dirs>.

=item $repository = $languages->repository()

The repository set to load, a L<Review::Helper::Languages::Repository>;
undef (the default) loads none.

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

=item $dirs = Review::Helper::Languages->default_user_dirs()

C<user_dir>, when there is one, then each directory C<REVIEW_HELPER_LANGUAGES>
lists (colon-separated, empty entries skipped), made absolute.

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
what it replaces, a repository plugin's hash, trust and whether it runs,
its conflicts, the plugins of the other side it conflicts with, its choice
and its problems.

=item $refs = Review::Helper::Languages->installed_refs($against)

The installed plugins of a repository plugin's conflicts (its C<against>)
as a choice in the trust record names them: C<< [{plugin, set, hash}] >>,
by name.

=item $text = Review::Helper::Languages->against_what($against)

What a plugin shares with one it conflicts with, for people: C<name>, or
the claims.

=item $names = $languages->runnable_repository()

The names of the repository plugins whose runnable parts load.

=item $problems = $languages->problems()

Each load error, conflict, pending choice and problem, for people, naming
the plugin and its set.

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
