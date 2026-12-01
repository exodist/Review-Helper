package Review::Helper::VCS;
use v5.36;

our $VERSION = '0.003';

use Role::Tiny;

requires qw{
    find root main_root user
    resolve empty_revision has_revision merge_base revisions parents revision_info
    range_changes commits_paths range_diff
    file file_id files has_blob blob blob_heads hash_file
    roots tree uncommitted
};

# Git is the only implementation; another would be tried here in turn.
sub detect($class, $path) {
    require Review::Helper::VCS::Git;
    return Review::Helper::VCS::Git->find($path);
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::VCS - The version control system a review reads its change from.

=head1 DESCRIPTION

A L<Role::Tiny> role: the one interface the rest of Review::Helper uses to
read a repository, so nothing outside an implementation names a VCS command,
ref or option. L<Review::Helper::VCS::Git> is the only implementation.
C<detect> picks the implementation for a path; it is where another one would
be added.

The terms used below (revision, empty revision, path spec, blob)
are defined in the format specification, F<standards/FORMAT.md> in the share
directory, "Repository conventions", with their git meaning.

A B<change> is a hashref for one file that differs between two revisions:
C<path>, C<old_path> (renames only, else undef), C<status> (C<A>, C<D>, C<M>
or C<R>), C<added>, C<removed>, C<binary> and C<submodule> (1 when either
side is another repository's entry, which has no content here). Binary files
count zero lines.

Paths and text returned are character strings; diffs and file contents are
bytes. Diffs are unified diffs in the fixed form the format specification's
"Diff convention" gives, so line anchors stay stable.

=head1 SYNOPSIS

    use Review::Helper::VCS;

    my $vcs = Review::Helper::VCS->detect($path);

    my $head    = $vcs->resolve('HEAD');
    my $revs    = $vcs->revisions($base, $head);
    my $changes = $vcs->range_changes($base, $head);

=head1 CLASS METHODS

=over 4

=item $vcs = Review::Helper::VCS->detect($path)

The repository holding C<$path>, a file or directory, as an object of the
implementation that manages it. Croaks when none does.

=back

=head1 REQUIRED METHODS

=head2 The repository

=over 4

=item $vcs = $class->find($path)

The repository holding C<$path>, a file or directory. A file need not exist,
but its directory must. Croaks when there is none.

=item $dir = $vcs->root()

Absolute path of the working tree's top directory.

=item $who = $vcs->user()

The user's identity in this repository, C<< Name <email> >>, either part
alone, or undef when none is set.

=item $dir = $vcs->main_root()

Absolute path of the main working tree, the one every other working tree
of the repository was added from. Reviews live in its F<reviews/>
directory, shared by every working tree.

=back

=head2 Revisions

=over 4

=item $rev = $vcs->resolve($name)

The full id of the revision C<$name> names. Croaks when it names none.

=item $rev = $vcs->empty_revision()

The empty revision's id.

=item $bool = $vcs->has_revision($rev)

True when the revision is in the repository.

=item $rev = $vcs->merge_base($a, $b)

The best common ancestor of two revisions, or undef when they have none.

=item $revs = $vcs->revisions($base, $head)

Arrayref of the revisions in C<$head> but not C<$base>, oldest first, each
after its parents, as C<< { revision => $id, parents => [@ids] } >>.

=item $parents = $vcs->parents($rev)

Arrayref of the revision's parents, first parent first.

=item $info = $vcs->revision_info($rev)

Hashref with C<revision> (the full id), C<parent> (first parent, undef for none),
C<subject>, C<message>, C<author> (C<< Name <email> >>) and C<authored>
(epoch seconds).


=back

=head2 Changes and diffs

=over 4

=item $changes = $vcs->range_changes($from, $to)

=item $changes = $vcs->range_changes($from, $to, \@path_specs)

Arrayref of the changes (see L</DESCRIPTION>) between C<$from> and C<$to>,
limited to the path specs when given.

=item $paths = $vcs->commits_paths(\@revs)

Arrayref of every path the revisions (as C<revisions> gives them) changed,
each against its first parent, sorted. A rename gives its old path and its
new.

=item $bytes = $vcs->range_diff($from, $to, $path)

=item $bytes = $vcs->range_diff($from, $to, $path, $old_path)

The unified diff of one file between two revisions, its path taken
literally. Pass C<$old_path> for a rename so both sides pair up.

=back

=head2 Files

=over 4

=item $bytes = $vcs->file($rev, $path)

The file's content in that revision, or undef when no file is there (nothing
at that path, a directory, or another repository's entry).

=item $id = $vcs->file_id($rev, $path)

An id of the content at that path in that revision, or undef when nothing is
there. Equal ids mean identical content.

=item $files = $vcs->files($rev)

Arrayref of every file in that revision, sorted by path, each
C<< {path, blob} >>: its path and the id of its content. Directories
and other repositories' entries are left out.

=item $bool = $vcs->has_blob($id)

True when the repository holds content with that id.

=item $bytes = $vcs->blob($id)

The content with that id. Croaks when there is none.

=item $heads = $vcs->blob_heads(\@ids, $length)

The first C<$length> bytes of each content, by id, read in one run of the
VCS; an id naming no content is left out.

=item $roots = $vcs->roots($rev)

The root revisions (with no parent) reachable from C<$rev>, as full ids in
code-point order: the repository's identity in the trust record
(F<standards/PLUGINS.md>, section 7.3.3).

=item $items = $vcs->tree($rev, $dir)

Every entry under directory C<$dir> at C<$rev>, recursively, as hashrefs
C<< {path, mode, id} >>: C<mode> is C<100644> or C<100755> for a file,
C<120000> for a symbolic link and C<160000> for a submodule. Empty when
nothing is there.

=item $paths = $vcs->uncommitted($dir)

The files under C<$dir> (relative to the root) that are not committed as
they are: untracked, added, or changed since the last commit. Paths are
relative to the root. Ignored files are not listed.

=item $id = $vcs->hash_file($path)

Stores the working tree's file at C<$path> (relative to C<root>) as
content in the repository and returns its id, so a note can anchor to code
not yet committed.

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
