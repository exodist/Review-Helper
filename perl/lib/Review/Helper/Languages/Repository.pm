package Review::Helper::Languages::Repository;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use File::Spec();
use File::Temp();
use Path::Tiny qw/path/;

use Review::Helper::Languages::Plugin();
use Review::Helper::Languages::Trust();

use Object::HashBase qw{
    <vcs
    <rev
    <identity
    <runnable
    +trust
};

# Where the reviewed repository keeps its plugins (standards/PLUGINS.md, 7.1).
our $DIR = '.review-helper/languages';

my $PLUGIN = 'Review::Helper::Languages::Plugin';

sub init($self) {
    croak "'$_' is a required attribute" for grep { !defined $self->{$_} } VCS(), REV();
    $self->{+IDENTITY} //= $self->{+VCS}->roots($self->{+REV});
    $self->{+RUNNABLE} //= 0;
}

# The trust record, read from its file when first needed: a set holding no
# plugin never reads it.
sub trust($self) { $self->{+TRUST} //= Review::Helper::Languages::Trust->read }

# The repository set a command reads (standards/PLUGINS.md, 7.3.1): from
# rev when it is given, else from where the review (a store) starts on its
# base. Undef when there is no trusted revision: no rev and no review, a
# review with no base, or one whose start is the empty revision. vcs is
# needed only for a rev without a review.
sub for_command($class, %args) {
    my ($store, $rev) = @args{qw/store rev/};
    my $vcs = $store ? $store->vcs : $args{vcs};
    my $trusted;
    if (defined $rev) {
        croak "No repository to read revision '$rev' from" unless $vcs;
        $trusted = $vcs->resolve($rev);
    }
    elsif ($store) {
        return undef unless defined $store->review->{base};
        my $start = $store->target->{start};
        return undef if $start eq $vcs->empty_revision;
        $trusted = $start;
    }
    else {
        return undef;
    }
    return $class->new(vcs => $vcs, rev => $trusted, runnable => $args{runnable} ? 1 : 0);
}

# Each plugin of the repository set at the trusted revision: its files
# read from the VCS and hashed, then written to a directory of this
# backend's own to be read (and, its runnable parts loaded, run) from
# there. A plugin holding a symbolic link or a submodule is not read: it
# has a load error.
sub plugins($self, $hljs) {
    my (%by_name, @names);
    for my $item (@{$self->{+VCS}->tree($self->{+REV}, $DIR)}) {
        my $rel = substr($item->{path}, length($DIR) + 1);
        my ($name, $in_dir) = $rel =~ m{\A([^/]+)(/?)};
        next if $name =~ m/\A\./ || (!$in_dir && !$self->_link($item));    # a file beside the plugins is none
        push @names             => $name unless $by_name{$name};
        push @{$by_name{$name}} => $item;
    }
    return map { $self->_plugin($_, $by_name{$_}, $hljs) } sort @names;
}

sub _link($self, $item) { $item->{mode} eq '120000' || $item->{mode} eq '160000' }

sub _plugin($self, $name, $items, $hljs) {
    my $dir = "$DIR/$name";
    my (@files, @errors);
    for my $item (@$items) {
        if ($item->{mode} eq '120000') {
            push @errors => "$item->{path} is a symbolic link; a repository plugin may hold none";
            next;
        }
        if ($item->{mode} eq '160000') {
            push @errors => "$item->{path} is a submodule; a repository plugin may hold none";
            next;
        }
        my $path = substr($item->{path}, length($dir) + 1);
        utf8::encode($path);
        push @files => {path => $path, executable => $item->{mode} eq '100755' ? 1 : 0, content => $self->{+VCS}->blob($item->{id})};
    }
    if (@errors) {
        my $plugin = $PLUGIN->new(name => $name, set => 'repository', dir => $dir);
        $plugin->add_error($_) for @errors;
        return $plugin;
    }

    my $hash     = $PLUGIN->hash_files(\@files);
    my $trusted  = $self->trust->trusts($self->{+IDENTITY}, $name, $hash) ? 1 : 0;
    my $runnable = $self->{+RUNNABLE} && $trusted                         ? 1 : 0;
    return $PLUGIN->read(
        name      => $name,
        set       => 'repository',
        dir       => $self->extract($name, $hash, \@files),
        hljs      => $hljs,
        hash      => $hash,
        trusted   => $trusted,
        runnable  => $runnable,
        data_only => !$runnable,
    );
}

# The cache directory this backend writes to: $XDG_CACHE_HOME, else
# ~/.cache.
sub cache_dir($class) {
    my $cache = $ENV{XDG_CACHE_HOME};
    return $cache if defined($cache) && $cache =~ m{\A/};
    my $home = $ENV{HOME};
    die "No cache directory: neither XDG_CACHE_HOME nor HOME is set\n" unless defined($home) && length($home);
    return File::Spec->catdir($home, '.cache');
}

# Write a plugin's files to a cache directory named by its name and content
# hash, once, and return the plugin's directory there. The copy is made
# beside it and renamed into place, so a run never sees another's
# half-written copy.
sub extract($self, $name, $hash, $files) {
    my $parent = path($self->cache_dir, 'review-helper-perl', 'repository');
    my $root   = $parent->child($name . '-' . ($hash =~ s/\Asha256://r));
    my $dir    = $root->child($name)->stringify;
    return $dir if -e $root->child('complete');

    $parent->mkpath;
    my $tmp = path(File::Temp::tempdir(".$name-XXXXXX", DIR => $parent->stringify, CLEANUP => 0));
    my $ok  = eval {
        $tmp->child($name)->mkpath;
        for my $file (@$files) {
            my $dest = $tmp->child($name, split m{/} => $file->{path});
            $dest->parent->mkpath;
            $dest->spew_raw($file->{content});
            chmod($file->{executable} ? 0755 : 0644, $dest->stringify) or die "Cannot set the mode of $dest: $!\n";
        }
        $tmp->child('complete')->spew_raw('');
        chmod(0755, $tmp->stringify) or die "Cannot set the mode of $tmp: $!\n";
        rename($tmp->stringify, $root->stringify) or -e $root->child('complete') or die "Cannot rename $tmp to $root: $!\n";
        1;
    };
    my $err = $@;
    $tmp->remove_tree({safe => 0}) if -e $tmp;    # left only when the rename did not happen
    die $err unless $ok;
    return $dir;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages::Repository - The reviewed repository's own language plugins, read from a trusted revision.

=head1 DESCRIPTION

The repository set (F<standards/PLUGINS.md>, section 7.3): plugins the
reviewed repository keeps in F<.review-helper/languages/>, read from a
trusted revision through the VCS, never from the working tree or the
reviewed head. Each plugin's files are hashed (its content hash, section
7.3.3), written to a cache directory named by its name and hash, and read
from there as any plugin is.

A plugin's data parts are always read. Its runnable parts (its render
command, page module, grammar module, drafter and breakdown guidance) are
read only when C<runnable> is true (C<--repo-languages>) and the trust
record trusts the plugin at its hash; otherwise the manifest fields naming
them are left out. A plugin holding a symbolic link or a submodule is not
read, and has a load error.

=head1 SYNOPSIS

    use Review::Helper::Languages::Repository;

    my $repository = Review::Helper::Languages::Repository->new(vcs => $vcs, rev => $start, runnable => 1);
    my @plugins    = $repository->plugins(\%hljs);

=head1 ATTRIBUTES

=over 4

=item $vcs = $repository->vcs()

The repository, a L<Review::Helper::VCS>. Required.

=item $rev = $repository->rev()

The trusted revision, a full revision id. Required.

=item $roots = $repository->identity()

The repository's identity: its root revisions reachable from C<rev>, in
code-point order. Default: read from the VCS.

=item $bool = $repository->runnable()

Whether the runnable parts of trusted plugins load (C<--repo-languages>).
Default: false.

=item $trust = $repository->trust()

The trust record, a L<Review::Helper::Languages::Trust>. Default: read
from its file when first needed, so a set holding no plugin never reads
it.

=back

=head1 PUBLIC METHODS

=over 4

=item $repository = Review::Helper::Languages::Repository->new(%attributes)

=item $repository = Review::Helper::Languages::Repository->for_command(store => $store, vcs => $vcs, rev => $rev, runnable => $bool)

The set a command reads: from C<rev> when given (resolved in the store's
repository, else in C<vcs>), else from where the review C<store> (a
L<Review::Helper::Store>) starts on its base. Undef when there is no
trusted revision: neither C<rev> nor C<store>, a review with no C<base>,
or one whose start is the empty revision.

=item @plugins = $repository->plugins(\%hljs)

Each plugin of the set, read, as L<Review::Helper::Languages::Plugin>
objects of the set C<repository>, by name. C<hljs> holds the highlight.js
language names the page ships, as keys.

=item $dir = Review::Helper::Languages::Repository->cache_dir()

F<$XDG_CACHE_HOME>, else F<$HOME/.cache>.

=item $dir = $repository->extract($name, $hash, \@files)

Write a plugin's files (C<< {path, executable, content} >>, bytes) to
F<review-helper-perl/repository/NAME-HASH/NAME> in the cache directory,
once, and return that directory.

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
