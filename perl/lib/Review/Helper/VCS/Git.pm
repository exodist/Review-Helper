package Review::Helper::VCS::Git;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Encode qw/decode/;
use File::Spec();
use File::Temp();
use Path::Tiny qw/path/;
use POSIX();

use Object::HashBase qw{
    <root
    <git_dir
    <common_dir
};

use Role::Tiny::With;
with 'Review::Helper::VCS';

my @DIFF_OPTIONS = qw{
    --no-ext-diff --no-color --no-textconv --indent-heuristic
    --diff-algorithm=histogram --find-renames -U3
    --src-prefix=a/ --dst-prefix=b/
};

my %STATUS_MAP = (A => 'A', D => 'D', M => 'M', R => 'R', T => 'M', C => 'A');

sub init($self) {
    croak "'root' is a required attribute" unless $self->{+ROOT};
}

sub find($class, $path) {
    croak "No path given" unless defined $path && length $path;
    my $dir = -d $path ? path($path) : path($path)->parent;
    croak "No such directory: $dir" unless -d $dir;
    $dir = $dir->realpath->stringify;

    my ($git_dir, $common_dir, $in_git_dir) = split /\n/ => $class->_git_in($dir, qw/rev-parse --path-format=absolute --git-dir --git-common-dir --is-inside-git-dir/);

    my $root;
    if ($in_git_dir eq 'true') {
        $root = $class->_root_from_git_dir($git_dir, $common_dir);
    }
    else {
        ($root) = split /\n/ => $class->_git_in($dir, qw/rev-parse --show-toplevel/);
    }

    return $class->new(root => $root, git_dir => $git_dir, common_dir => $common_dir);
}

# The first worktree git lists is the main one.
sub main_root($self) {
    my ($first) = split /\n/ => $self->_git(qw/worktree list --porcelain/);
    croak "A bare repository has no main worktree" unless $first =~ m/\Aworktree (.+)\z/;
    return decode('UTF-8', $1);
}

sub resolve($self, $rev) {
    my ($out, $exit, $err) = $self->_run($self->{+ROOT}, qw/rev-parse --verify --quiet --end-of-options/, "$rev^{commit}");
    croak "Unknown revision '$rev'"  if $exit == 1;
    die "git rev-parse failed: $err" if $exit;
    chomp($out);
    return $out;
}

sub empty_revision($self) {
    return $self->{_empty_tree} //= do {
        my $out = $self->_git(qw/hash-object -t tree/, '/dev/null');
        chomp($out);
        $out;
    };
}

sub merge_base($self, $one, $two) {
    my ($out, $exit, $err) = $self->_run($self->{+ROOT}, qw/merge-base --end-of-options/, $one, $two);
    return undef                      if $exit == 1;
    die "git merge-base failed: $err" if $exit;
    chomp($out);
    return $out;
}

sub has_revision($self, $sha) {
    return $self->_predicate(qw/rev-parse --verify --quiet --end-of-options/, "$sha^{commit}");
}

# Oldest first, each after its parents, with them.
sub revisions($self, $base, $head) {
    my $out = $self->_git(qw/rev-list --reverse --topo-order --parents --end-of-options/, "$base..$head");
    return [map { my ($sha, @parents) = split / /; +{revision => $sha, parents => \@parents} } split /\n/ => $out];
}

sub revision_info($self, $sha) {
    my $out = $self->_git(qw/log -1 --no-show-signature --format=%H%x00%P%x00%an%x20<%ae>%x00%at%x00%s%x00%B --end-of-options/, $sha);
    my ($full, $parents, $author, $authored, $subject, $message) = split /\0/ => decode('UTF-8', $out), 6;
    my ($parent) = split / / => $parents;
    $message =~ s/\n+\z/\n/;

    return {
        revision => $full,
        parent   => $parent,
        subject  => $subject,
        message  => $message,
        author   => $author,
        authored => $authored + 0,
    };
}

sub range_changes($self, $from, $to, $paths = undef) {
    my @range   = ($from, $to, '--', @{$paths // []});
    my $changes = $self->_parse_raw($self->_git(qw/diff-tree -r -z -M --raw/, @range));
    my $numstat = $self->_git(qw/diff-tree -r -z -M --numstat/, @range);

    my $counts = $self->_parse_numstat($numstat);
    for my $change (@$changes) {
        my $count = $counts->{$change->{path}} // die "No line counts for '$change->{path}'";
        %$change = (%$change, %$count);
    }

    return $changes;
}

# Every path the commits ({revision, parents}) changed, each against its
# first parent (a root commit against nothing), in one run. A rename counts
# as its old path and its new.
sub commits_paths($self, $commits) {
    return [] unless @$commits;
    my $in = File::Temp->new;
    print $in map { join(' ' => $_->{revision}, $_->{parents}[0] // ()) . "\n" } @$commits;
    close($in);
    my ($out, $exit, $err) = $self->_run_input($self->{+ROOT}, $in->filename, qw/diff-tree --stdin --root -r -z --no-renames --name-only --no-commit-id/);
    die "git diff-tree --stdin failed: $err" if $exit;
    my %paths = map { (decode('UTF-8', $_) => 1) } grep { length } split /\0/ => $out;
    return [sort keys %paths];
}

sub range_diff($self, $from, $to, $path, $old_path = undef) {
    return $self->_git('diff', @DIFF_OPTIONS, $from, $to, '--', $self->_file_pathspecs($path, $old_path));
}

sub parents($self, $sha) {
    my (undef, @parents) = split ' ' => $self->_git(qw/rev-list --parents -n 1 --end-of-options/, $sha);
    return \@parents;
}

# One run when the file is there; on a failure, a second finds out whether
# it is absent or git failed.
sub file($self, $sha, $path) {
    my ($out, $exit, $err) = $self->_run($self->{+ROOT}, qw/cat-file blob/, "$sha:$path");
    return $out  unless $exit;
    return undef unless defined $self->_blob($sha, $path);
    die "git cat-file failed: $err";
}

sub file_id($self, $sha, $path) {
    my ($out, $exit, $err) = $self->_run($self->{+ROOT}, qw/rev-parse --verify --quiet --end-of-options/, "$sha:$path");
    return undef                     if $exit == 1;
    die "git rev-parse failed: $err" if $exit;
    chomp($out);
    return $out;
}

# Files only: a submodule entry is a commit, a symlink is still a blob.
sub files($self, $sha) {
    my @files;
    for my $entry (split /\0/ => $self->_git(qw/ls-tree -r -z --full-tree --end-of-options/, $sha)) {
        my ($info, $path) = split /\t/ => $entry, 2;
        my (undef, $type, $blob) = split / / => $info;
        push @files => {path => decode('UTF-8', $path), blob => $blob} if $type eq 'blob';
    }
    return [sort { $a->{path} cmp $b->{path} } @files];
}

# The root commits reachable from a revision, in code-point order.
sub roots($self, $sha) {
    return [sort split ' ' => $self->_git(qw/rev-list --max-parents=0 --end-of-options/, $sha)];
}

# Every entry under a directory at a revision, recursively: files,
# symbolic links and submodules, with their modes; none when nothing is
# there.
sub tree($self, $sha, $dir) {
    my $prefix = ($dir =~ s{/\z}{}r) . '/';
    my @items;
    for my $entry (split /\0/ => $self->_git(qw/ls-tree -r -z --full-tree --end-of-options/, $sha, '--', $dir)) {
        my ($info, $path) = split /\t/ => $entry, 2;
        next unless defined $path;
        my ($mode, undef, $id) = split / / => $info;
        $path = decode('UTF-8', $path);
        push @items => {path => $path, mode => $mode, id => $id} if index($path, $prefix) == 0;
    }
    return \@items;
}

sub has_blob($self, $id) {
    return 0 unless defined($id) && $id =~ m/\A[0-9a-f]{4,64}\z/;
    my ($type, $exit) = $self->_run($self->{+ROOT}, qw/cat-file -t/, $id);
    return !$exit && $type eq "blob\n" ? 1 : 0;
}

sub blob($self, $id) {
    croak "No content with id '$id'" unless $self->has_blob($id);
    return $self->_git(qw/cat-file blob/, $id);
}

# The start of each content, read in one run: git cat-file --batch takes
# the ids on its input and sends each whole, of which the first $length
# bytes are kept.
sub blob_heads($self, $ids, $length) {
    my @ids = grep { m/\A[0-9a-f]{4,64}\z/ } @$ids;
    return {} unless @ids;

    my $in = File::Temp->new;
    print $in map { "$_\n" } @ids;
    close($in);
    my ($out, $exit, $err) = $self->_run_input($self->{+ROOT}, $in->filename, qw/cat-file --batch/);
    die "git cat-file --batch failed: $err" if $exit;

    my %heads;
    my $at = 0;
    for my $id (@ids) {
        my $nl = index($out, "\n", $at);
        die "git cat-file --batch ended early" if $nl < 0;
        my ($got, $type, $size) = split / / => substr($out, $at, $nl - $at);
        $at = $nl + 1;
        next unless defined($size) && $type eq 'blob';
        $heads{$id} = substr($out, $at, $size < $length ? $size : $length);
        $at += $size + 1;
    }
    return \%heads;
}

sub hash_file($self, $path) {
    my $file = path($self->{+ROOT})->child($path);
    croak "No such file: $path" unless -f $file;
    my $out = $self->_git(qw/hash-object -w --/, $file->stringify);
    chomp($out);
    return $out;
}

sub uncommitted($self, $dir) {
    my $out = $self->_git(qw/status --porcelain=v1 -z --untracked-files=all --no-renames --/, ":(literal)$dir");
    my @paths;
    for my $entry (split /\0/ => $out) {
        next unless length($entry) > 3;
        push @paths => decode('UTF-8', substr($entry, 3));
    }
    return \@paths;
}

# Unlike every other git run here, this one reads the user's configuration:
# that is where their name and email live.
sub user($self) {
    my %id;
    for my $key (qw/name email/) {
        open(my $fh, '-|', 'git', '-C', $self->{+ROOT}, 'config', '--get', "user.$key") or next;
        my $value = decode('UTF-8', join('' => <$fh>));
        close($fh);
        $value =~ s/\A\s+|\s+\z//g;
        $id{$key} = $value if !$? && length $value;
    }
    my @parts = (($id{name} // ()), (defined($id{email}) ? "<$id{email}>" : ()));
    return @parts ? join(' ' => @parts) : undef;
}

sub _git($self, @args) {
    my ($out, $exit, $err) = $self->_run($self->{+ROOT}, @args);
    die "git @args failed: $err" if $exit;
    return $out;
}

# One file's paths, taken literally: `app/[id]/page.js` must not match
# `app/i/page.js`.
sub _file_pathspecs($self, $path, $old_path = undef) {
    return map { ":(literal)$_" } defined($old_path) ? ($old_path, $path) : ($path);
}

# The blob id of a file at $path in commit $sha; undef when it is absent or
# not a file. A directory is a tree. A submodule entry names a commit of
# another repository, usually absent from this one, so cat-file fails for it.
sub _blob($self, $sha, $path) {
    my $id = $self->file_id($sha, $path) // return undef;
    my ($type, $exit) = $self->_run($self->{+ROOT}, qw/cat-file -t/, $id);
    return $exit || $type ne "blob\n" ? undef : $id;
}

sub _git_in($class, $dir, @args) {
    my ($out, $exit, $err) = $class->_run($dir, @args);
    croak "Not inside a git worktree: $dir\n$err" if $exit;
    return $out;
}

sub _root_from_git_dir($class, $git_dir, $common_dir) {
    # A git directory that names its worktree (core.worktree, as a submodule's
    # does) answers this; a repository's own .git and a linked worktree's
    # git directory do not.
    my ($root, $top_exit) = $class->_run($git_dir, qw/rev-parse --show-toplevel/);
    chomp($root);
    if ($top_exit || !length($root)) {
        if ($git_dir eq $common_dir) {
            $root = path($git_dir)->parent->stringify;
        }
        else {
            open(my $fh, '<', path($git_dir)->child('gitdir')) or croak "Cannot find the worktree of $git_dir: $!";
            my $dot_git = <$fh>;
            chomp($dot_git);

            # Relative when the worktree was added with --relative-paths.
            $root = path($dot_git)->absolute($git_dir)->parent;
            $root = (-d $root ? $root->realpath : $root)->stringify;
        }
    }

    my ($check, $exit) = -d $root ? $class->_run($root, qw/rev-parse --path-format=absolute --git-dir/) : (q{}, 1);
    chomp($check);
    croak "Cannot find the worktree of $git_dir" if $exit || $check ne $git_dir;

    return $root;
}

# Paths come back as characters.
sub _parse_raw($self, $raw) {
    my @changes;
    my @tokens = map { decode('UTF-8', $_) } split /\0/ => $raw;
    while (@tokens) {
        my ($old_mode, $new_mode, undef, undef, $code) = split / / => substr(shift(@tokens), 1);
        $code = substr($code, 0, 1);
        my %change = (status => $STATUS_MAP{$code} // die "Unexpected diff status '$code'");
        $change{submodule} = grep({ $_ eq '160000' } $old_mode, $new_mode) ? 1 : 0;
        $change{old_path}  = shift @tokens if $code eq 'R' || $code eq 'C';
        $change{path}      = shift @tokens;
        $change{old_path}  = undef unless $change{status} eq 'R';
        push @changes => \%change;
    }

    return \@changes;
}

sub _parse_numstat($self, $numstat) {
    my %counts;
    my @tokens = split /\0/ => $numstat;
    while (@tokens) {
        my ($added, $removed, $path) = split /\t/ => shift(@tokens), 3;
        unless (length $path) {
            shift @tokens;    # old path of a rename
            $path = shift @tokens;
        }

        my $binary = $added eq '-' ? 1 : 0;
        $counts{decode('UTF-8', $path)} = {
            added   => $binary ? 0 : $added + 0,
            removed => $binary ? 0 : $removed + 0,
            binary  => $binary,
        };
    }

    return \%counts;
}

sub _predicate($self, @args) {
    my (undef, $exit, $err) = $self->_run($self->{+ROOT}, @args);
    return 1 if $exit == 0;
    return 0 if $exit == 1;
    die "git @args failed: $err";
}

sub _run($class, $dir, @args) { $class->_run_input($dir, File::Spec->devnull, @args) }

# Fork and exec by hand, not Capture::Tiny: git needs its input and error
# file on descriptors 0 and 2 and its output as bytes (RULINGS.md). Its
# input is the file $input.
sub _run_input($class, $dir, $input, @args) {
    my @argv = ('git', '-C', $dir, @args);
    # Character strings become UTF-8; byte strings (paths from the file system) pass as they are.
    utf8::is_utf8($_) && utf8::encode($_) for @argv;

    my $err = File::Temp->new;
    my $pid = open(my $fh, '-|') // die "Could not fork: $!";
    unless ($pid) {
        $ENV{GIT_CONFIG_NOSYSTEM} = 1;
        $ENV{GIT_CONFIG_GLOBAL}   = '/dev/null';
        # Pathspec modes would change what :(literal) and --path globs mean.
        delete @ENV{qw/GIT_LITERAL_PATHSPECS GIT_GLOB_PATHSPECS GIT_NOGLOB_PATHSPECS GIT_ICASE_PATHSPECS/};
        # By descriptor: Perl's STDIN and STDERR may not be descriptors 0
        # and 2 (in-memory handles), and git inherits descriptors. The error
        # file goes to 2 first, since it is on 0 when the parent has 0 closed.
        my ($msg, $stdin);
        if    (!defined POSIX::dup2(fileno($err), 2))   { $msg = "cannot set up git's error output: $!" }
        elsif (!open($stdin, '<', $input))              { $msg = "cannot open git's input: $!" }
        elsif (!defined POSIX::dup2(fileno($stdin), 0)) { $msg = "cannot set up git's input: $!" }
        else {
            no warnings 'exec';    # reported below
            exec(@argv);
            $msg = "exec git failed: $!";
        }
        POSIX::write(2, $msg, length $msg);    # not Perl's STDERR, which may not be descriptor 2
        POSIX::_exit(127);
    }

    binmode($fh);
    my $out = join('' => <$fh>);
    close($fh);
    my $exit = $? >> 8;
    $exit ||= 255 if $?;

    seek($err, 0, 0);
    my $err_text = join('' => <$err>);

    return ($out, $exit, $err_text);
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::VCS::Git - Git as the version control system of a review.

=head1 DESCRIPTION

The git implementation of L<Review::Helper::VCS>, holding everything about
git the rest of Review::Helper does not know: commands, options, refs,
the git directory and pathspec magic.

Git always runs as a list-form process, never through a shell, with
C<GIT_CONFIG_NOSYSTEM=1> and C<GIT_CONFIG_GLOBAL=/dev/null>, and with the
C<GIT_*_PATHSPECS> variables unset, so user configuration cannot change its
output. A single file is named as C<< :(literal)<path> >>. Diffs use one
fixed set of options so line anchors stay stable.

Arguments are character strings and are passed to git as UTF-8. Paths and
commit text coming back from the higher-level methods are decoded from UTF-8;
the diffs and C<file> return raw bytes.

The format specification gives the git meaning of each of the role's terms.
C<user> (C<user.name> and C<user.email>) is the one git run that reads the
user's own configuration. C<hash_file> writes the file's content into the object store.

=head1 SYNOPSIS

    use Review::Helper::VCS::Git;

    my $git = Review::Helper::VCS::Git->find($path);

    my $head    = $git->resolve('HEAD');
    my $revs    = $git->revisions($base, $head);
    my $changes = $git->range_changes($base, $head);

=head1 ATTRIBUTES

=over 4

=item $dir = $git->root()

Absolute path of the worktree's top directory.

=item $dir = $git->git_dir()

Absolute path of the worktree's git directory.

=item $dir = $git->common_dir()

Absolute path of the git directory shared by all worktrees.

=back

=head1 PUBLIC METHODS

Every method the role requires, as L<Review::Helper::VCS> describes them.
C<find> here:

=over 4

=item $git = Review::Helper::VCS::Git->find($path)

Find the worktree holding C<$path>, a file or directory. A file need not
exist, but its directory must. Paths inside a git directory resolve to that git directory's worktree. Croaks when
there is no worktree, including for bare repositories.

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
