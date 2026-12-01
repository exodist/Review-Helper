package Review::Helper::Store;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Cpanel::JSON::XS();
use File::Temp();
use Path::Tiny qw/path/;

use Review::Helper::Kind();
use Review::Helper::Util qw/gen_uuid now/;

use Object::HashBase qw{
    <vcs
    <dir
    <name
    <reviews_dir
};

# Pretty and sorted, so a reviews worktree diffs and merges line by line.
my $JSON = Cpanel::JSON::XS->new->utf8->canonical->pretty;

my $ID = qr/\A[0-9A-Za-z][0-9A-Za-z._-]*\z/;

sub init($self) {
    croak "'vcs' is a required attribute" unless $self->{+VCS};
    croak "'dir' is a required attribute" unless $self->{+DIR};

    my $dir = path($self->{+DIR});
    $self->{+DIR} = $dir->stringify;
    $self->{+NAME}        //= $dir->basename;
    $self->{+REVIEWS_DIR} //= $dir->parent->stringify;
}

sub reviews_dir_of($class, $vcs) { path($vcs->main_root)->child('reviews')->stringify }

# A review by name, under the main worktree's reviews/, or by the path of its
# directory.
sub find($class, $vcs, $which) {
    croak "No review given" unless defined($which) && length($which);

    my $dir = -f path($which)->child('review.json') ? path($which)->realpath : undef;
    unless ($dir) {
        croak "No review directory '$which' (it has no review.json)" if $which =~ m{/};
        croak "Bad review name '$which'" unless $which                         =~ $ID;
        $dir = path($class->reviews_dir_of($vcs))->child($which);
        croak "No review '$which': $dir has no review.json" unless -f $dir->child('review.json');
    }

    return $class->new(vcs => $vcs, dir => $dir->stringify);
}

sub review($self) { $self->read_json(path($self->{+DIR})->child('review.json')) }

sub guide($self) {
    my $file = path($self->{+DIR})->child('guide.json');
    return -f $file ? $self->read_json($file) : [];
}

sub notes($self)      { $self->records('notes') }
sub discussion($self) { $self->records('discussion') }

sub note($self, $id)    { $self->record('notes',      $id) }
sub comment($self, $id) { $self->record('discussion', $id) }

# The commits under review, oldest first, and the revision they start from.
# A target with a base reviews base..head, starting where head left base; one
# without reviews head alone.
sub target($self) {
    my $vcs    = $self->{+VCS};
    my $review = $self->review;
    croak "review.json has no 'head'" unless defined($review->{head}) && !ref($review->{head});

    my $head = $vcs->resolve($review->{head});
    my ($start, $commits);
    if (defined $review->{base}) {
        my $base = $vcs->resolve($review->{base});
        $start   = $vcs->merge_base($base, $head) // $vcs->empty_revision;
        $commits = $vcs->revisions($base, $head);
    }
    else {
        $start   = $vcs->parents($head)->[0] // $vcs->empty_revision;
        $commits = [{revision => $head, parents => $vcs->parents($head)}];
    }

    return {start => $start, head => $head, commits => $commits};
}

# Every file content the review shows: each file its commits change, as it is
# after each commit and at the start. Content id => path.
sub shown_contents($self, $target = $self->target) {
    my $vcs = $self->{+VCS};
    my %blobs;
    for my $commit (@{$target->{commits}}) {
        my $from = $commit->{parents}[0] // $vcs->empty_revision;
        for my $change (@{$vcs->range_changes($from, $commit->{revision})}) {
            $blobs{$vcs->file_id($commit->{revision}, $change->{path}) // ''} = $change->{path};
            $blobs{$vcs->file_id($target->{start}, $change->{old_path} // $change->{path}) // ''} //= $change->{path};
        }
    }
    delete $blobs{''};
    return \%blobs;
}

# Every content id the review uses: the contents it shows, the blobs its
# notes, comments and viewed files name, each file its notes and comments
# name at the head and at the start, and each guide step's file at the
# step's commit (else the head) and at the start. Returns the blobs and,
# for a broken review (its revisions unknown, no commits, or a file that
# does not parse), why, with the blobs its files that parse name.
sub used_blobs($self) {
    my $vcs = $self->{+VCS};
    my (%used, %paths, $broken);
    my $why  = sub($err) { $broken //= $err =~ s/ at \S+ line \d+\.?\n\z//sr =~ s/\n\z//r };
    my $read = sub($file) {
        my $data;
        return $data if eval { $data = $self->read_json($file); 1 };
        $why->(path($file)->relative($self->{+DIR}) . " does not parse");
        return undef;
    };
    my $add = sub($anchor) {
        return unless ref($anchor) eq 'HASH';
        $used{$anchor->{blob}}  = 1 if defined($anchor->{blob}) && !ref($anchor->{blob});
        $paths{$anchor->{path}} = 1 if defined($anchor->{path}) && !ref($anchor->{path}) && length($anchor->{path});
    };

    for my $file ($self->_json_files('notes')) {
        my $note = $read->($file);
        next unless ref($note) eq 'HASH' && ref($note->{anchors}) eq 'ARRAY';
        $add->($_) for @{$note->{anchors}};
    }
    for my $file ($self->_json_files('discussion')) {
        my $comment = $read->($file);
        $add->($comment->{anchor}) if ref($comment) eq 'HASH';
    }
    for my $file ($self->_json_files('seen')) {
        my $marks = $read->($file);
        next unless ref($marks) eq 'HASH' && ref($marks->{files}) eq 'HASH';
        $used{$_} = 1 for keys %{$marks->{files}};
    }

    my $target;
    $why->($@) unless eval { $target = $self->target; 1 };
    $why->('it covers no commits') if $target && !@{$target->{commits}};
    my $guide_file = path($self->{+DIR})->child('guide.json');
    my $guide      = -f $guide_file ? $read->($guide_file) : [];
    return {blobs => \%used, broken => $broken} unless $target && !$broken;

    $used{$_} = 1 for keys %{$self->shown_contents($target)};
    for my $path (sort keys %paths) {
        for my $at ($target->{head}, $target->{start}) {
            my $blob = $vcs->file_id($at, $path);
            $used{$blob} = 1 if defined $blob;
        }
    }
    for my $step (ref($guide) eq 'ARRAY' ? @$guide : ()) {
        my $to   = ref($step) eq 'HASH' ? $step->{target} : undef;
        my $path = ref($to) eq 'HASH'   ? $to->{path}     : undef;
        next unless defined($path) && !ref($path) && length($path);
        my $rev = $target->{head};
        if (defined($to->{commit}) && !ref($to->{commit})) {
            $rev = eval { $vcs->resolve($to->{commit}) } // next;
        }
        for my $at ($rev, $target->{start}) {
            my $blob = $vcs->file_id($at, $path);
            $used{$blob} = 1 if defined $blob;
        }
    }

    return {blobs => \%used, broken => undef};
}

# Every reviewer's seen marks: note id => [{reviewer, time}].
sub seen($self) {
    my %seen;
    for my $file (sort { $a cmp $b } $self->_json_files('seen')) {
        my $marks = eval { $self->read_json($file) } // next;
        next unless ref($marks) eq 'HASH' && ref($marks->{notes}) eq 'HASH';
        push @{$seen{$_}} => {reviewer => $marks->{reviewer}, time => $marks->{notes}{$_}} for sort keys %{$marks->{notes}};
    }
    return \%seen;
}

# Every reviewer's viewed file contents: blob => [{reviewer, time}].
sub seen_files($self) {
    my %seen;
    for my $file (sort { $a cmp $b } $self->_json_files('seen')) {
        my $marks = eval { $self->read_json($file) } // next;
        next unless ref($marks) eq 'HASH' && ref($marks->{files}) eq 'HASH';
        push @{$seen{$_}} => {reviewer => $marks->{reviewer}, time => $marks->{files}{$_}} for sort keys %{$marks->{files}};
    }
    return \%seen;
}

# Shared by every review: keyed by the content's id, so any commit with that
# content uses it.
sub breakdown($self, $blob) {
    return undef unless defined($blob) && $blob =~ m/\A[0-9a-f]{4,64}\z/;
    my $file = path($self->{+REVIEWS_DIR})->child('breakdowns', "$blob.json");
    return -f $file ? $self->read_json($file) : undef;
}

sub add_note($self, %fields)    { $self->_add('notes',      %fields) }
sub add_comment($self, %fields) { $self->_add('discussion', %fields) }

# An anchor for a file at a revision, or as it is in the working tree when no
# revision is given (its content stored, so code not yet committed can be
# anchored). Lines are given as "3-5,9".
sub make_anchor($self, $path, $rev = undef, $lines = undef) {
    my $vcs  = $self->{+VCS};
    my $blob = defined($rev) ? $vcs->file_id($vcs->resolve($rev), $path) : $vcs->hash_file($path);
    croak "No file '$path' at '$rev'" unless defined($blob) && $vcs->has_blob($blob);

    my %anchor = (path => $path, blob => $blob);
    return \%anchor unless defined $lines;

    $anchor{lines} = $self->parse_lines($lines);
    my $count = @{Review::Helper::Kind->lines($vcs->blob($blob))};
    for my $range (@{$anchor{lines}}) {
        croak "Lines $range->[0]-$range->[1] are past the end of '$path' ($count lines)" if $range->[1] > $count;
    }
    return \%anchor;
}

sub parse_lines($self, $text) {
    my @ranges;
    for my $part (split m/\s*,\s*/ => $text) {
        croak "Bad line range '$part' in '$text': give lines as 3-5,9" unless $part =~ m/\A([1-9][0-9]*)(?:-([1-9][0-9]*))?\z/ && ($2 // $1) >= $1;
        push @ranges => [$1 + 0, ($2 // $1) + 0];
    }
    croak "No lines in '$text'" unless @ranges;
    return \@ranges;
}

sub update_comment($self, $id, %fields) {
    my $comment = $self->comment($id) // croak "No comment '$id'";
    delete $comment->{id};
    $self->write_json($self->_record_file('discussion', $id), {%$comment, %fields, edited => now()});
    return;
}

# Archive a thread (its first comment carries the mark), or with no one,
# restore it.
sub set_archived($self, $id, $by) {
    my $comment = $self->comment($id) // croak "No comment '$id'";
    croak "Comment '$id' is a reply; archive the thread it is in" if defined $comment->{parent};
    delete $comment->{id};
    if (defined $by) { $comment->{archived} = {time => now(), by => $by} }
    else             { delete $comment->{archived} }
    $self->write_json($self->_record_file('discussion', $id), $comment);
    return;
}

# A resolved flag becomes a journal entry: its color goes, the reason and
# time are kept, and its threads are archived. Returns how many were.
sub unflag($self, $id, $reason, $by) {
    my $note = $self->note($id) // croak "No note '$id'";
    croak "Note '$id' is not a flag" unless defined $note->{color};
    delete $note->{id};
    $note->{resolved} = {reason => $reason, time => now(), color => delete $note->{color}};
    $self->write_json($self->_record_file('notes', $id), $note);

    my @threads = grep { !$_->{parent} && !$_->{archived} && ($_->{anchor}{note} // '') eq $id } @{$self->discussion};
    $self->set_archived($_->{id}, $by) for @threads;
    return scalar @threads;
}

sub set_seen($self, $reviewer, $note_id, $seen) { $self->_set_mark($reviewer, notes => $note_id, $seen) }

sub set_seen_file($self, $reviewer, $blob, $seen) { $self->_set_mark($reviewer, files => $blob, $seen) }

# A mark already there keeps its time; every other field is kept.
sub _set_mark($self, $reviewer, $field, $key, $seen) {
    my $file  = path($self->{+DIR})->child('seen', $self->_slug($reviewer) . '.json');
    my $marks = -f $file ? $self->read_json($file) : {};
    $marks->{reviewer} = $reviewer;
    if ($seen) { $marks->{$field}{$key} //= now() }
    else       { delete $marks->{$field}{$key} }
    $self->write_json($file, $marks);
    return;
}

# Every record of a kind, oldest first, each with its id (its file name). A
# file that does not parse is left out; Review::Helper::Check reports it.
sub records($self, $kind) {
    my @records;
    for my $file ($self->_json_files($kind)) {
        my $record = eval { $self->read_json($file) };
        next unless ref($record) eq 'HASH';
        push @records => {%$record, id => $file->basename('.json')};
    }
    return [sort { ($a->{time} // 0) <=> ($b->{time} // 0) || $a->{id} cmp $b->{id} } @records];
}

sub record($self, $kind, $id) {
    return undef unless defined($id) && $id =~ $ID;
    my $file = $self->_record_file($kind, $id);
    return undef unless -f $file;
    my $record = $self->read_json($file);
    return ref($record) eq 'HASH' ? {%$record, id => $id} : undef;
}

sub read_json($self, $file) {
    my $bytes = path($file)->slurp_raw;
    my $data;
    my $ok = eval { $data = $JSON->decode($bytes); 1 };
    croak "$file is not valid JSON: $@" unless $ok;
    return $data;
}

# Written beside the target and renamed over it, so a reader never sees half
# a file.
sub write_json($self, $file, $data) {
    $file = path($file);
    $file->parent->mkdir;
    my $tmp = File::Temp->new(DIR => $file->parent->stringify, TEMPLATE => '.tmp-XXXXXX', UNLINK => 0);
    print $tmp $JSON->encode($data);
    close($tmp) or die "Cannot write $tmp: $!";

    # Readable by all, as other files in a repository are (a temporary file
    # starts private).
    chmod(0644, $tmp->filename)              or die "Cannot set the mode of $tmp: $!";
    rename($tmp->filename, $file->stringify) or die "Cannot rename $tmp to $file: $!";
    return;
}

sub _add($self, $kind, %fields) {
    my $id = gen_uuid();
    $self->write_json($self->_record_file($kind, $id), {time => now(), %fields});
    return $id;
}

sub _record_file($self, $kind, $id) { path($self->{+DIR})->child($kind, "$id.json") }

sub _json_files($self, $kind) {
    my $dir = path($self->{+DIR})->child($kind);
    return () unless -d $dir;
    return sort { $a cmp $b } $dir->children(qr/\A[^.].*\.json\z/);
}

sub _slug($self, $text) {
    my $slug = $text =~ s/[^A-Za-z0-9._-]+/-/gr;
    $slug =~ s/\A[-.]+|-+\z//g;
    return length($slug) ? $slug : 'unknown';
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Store - Read and write a review's directory.

=head1 DESCRIPTION

A review is a directory of JSON files, by default
F<reviews/E<lt>nameE<gt>/> at the root of the repository's main worktree,
shared by every worktree. The format specification gives each file's shape;
this module reads them and writes the records the tools add. Breakdowns are
shared by every review, in F<reviews/breakdowns/E<lt>blobE<gt>.json>.

Records (notes and discussion) are one file each, named by their id, so
nothing two writers add can collide. Every write goes to a temporary file
that is renamed into place, readable by all (mode 0644) as other files in a
repository are. A rewrite keeps every field of a record, those it does not
know included. Records that do not parse are skipped when read;
L<Review::Helper::Check> reports them.

=head1 SYNOPSIS

    use Review::Helper::Store;

    my $store  = Review::Helper::Store->find($vcs, 'my-branch');
    my $target = $store->target;    # {start, head, commits}
    my $notes  = $store->notes;

    my $id = $store->add_comment(author => $who, body => $text);

=head1 ATTRIBUTES

=over 4

=item $vcs = $store->vcs()

The repository, a L<Review::Helper::VCS>.

=item $dir = $store->dir()

The review's directory.

=item $name = $store->name()

The review's name, its directory's name.

=item $dir = $store->reviews_dir()

The directory holding the review, and the shared breakdowns.

=back

=head1 PUBLIC METHODS

=over 4

=item $dir = Review::Helper::Store->reviews_dir_of($vcs)

The F<reviews/> directory at the root of the main worktree.

=item $store = Review::Helper::Store->find($vcs, $name_or_dir)

The review named C<$name_or_dir> in the main worktree's F<reviews/>, or the
one in the directory C<$name_or_dir> when that holds a F<review.json>.
Croaks when there is none.

=item $review = $store->review()

The parsed F<review.json>.

=item $steps = $store->guide()

The parsed F<guide.json>, or an empty list when there is none.

=item $notes = $store->notes()

=item $comments = $store->discussion()

Every note or comment, oldest first, each with its C<id>.

=item $note = $store->note($id)

=item $comment = $store->comment($id)

One record with its C<id>, or undef when there is none.

=item $target = $store->target()

The review's commits: C<< {start, head, commits} >>. C<head> is the
revision F<review.json>'s C<head> names. With a C<base>, C<commits> are
those in C<head> but not C<base>, oldest first, as
L<Review::Helper::VCS/revisions> gives them, and C<start> is where C<head>
left C<base>. Without one, C<commits> is C<head> alone and C<start> its
first parent. C<start> is the empty revision when there is nothing before.

=item $blobs = $store->shown_contents()

=item $blobs = $store->shown_contents($target)

Every file content the review shows, blob => path: each file its commits
change, as it is after each commit and at C<start>. Takes the C<target>
when the caller has it.

=item $uses = $store->used_blobs()

The blobs the review uses, as C<< {blobs => {blob => 1}, broken => $why} >>:
the contents it shows, the blobs its notes, comments and viewed files name,
each file its notes and comments name at C<head> and at C<start>, and each
guide step's file at the step's C<commit> (else C<head>) and at
C<start>. C<broken> is undef, or says why the review is broken: its
revisions unknown, no commits, or a file that does not parse. A broken
review's C<blobs> are only those its files that parse name.

=item $seen = $store->seen()

Every reviewer's seen marks, by note id: C<< { $id => [{reviewer, time}] } >>.

=item $viewed = $store->seen_files()

Every reviewer's viewed file contents, by blob:
C<< { $blob => [{reviewer, time}] } >>.

=item $blocks = $store->breakdown($blob)

The breakdown of the content with that id, or undef when there is none.

=item $id = $store->add_note(%fields)

=item $id = $store->add_comment(%fields)

Write a new record and return its id. C<time> defaults to now.

=item $anchor = $store->make_anchor($path)

=item $anchor = $store->make_anchor($path, $rev, $lines)

An anchor C<< {path, blob, lines} >> for the file at C<$path> (relative to
the repository root) in revision C<$rev>, or, without one, as it is in the
working tree, whose content is then stored in the repository. C<$lines>,
when given, is a list like C<3-5,9>. Croaks when there is no such file, or
a line is past its end.

=item $ranges = $store->parse_lines($text)

A line list like C<3-5,9> as ranges, C<[[3, 5], [9, 9]]>. Croaks on anything
else.

=item $store->update_comment($id, %fields)

Replace those fields of a comment and set its C<edited> time.

=item $store->set_archived($id, $by)

=item $store->set_archived($id, undef)

Archive the thread comment C<$id> starts, marking it C<archived> with the
time and who did it; with no one, restore it. Croaks for a reply.

=item $count = $store->unflag($id, $reason, $by)

Resolve flag C<$id>: it loses its color and becomes a journal entry with
C<resolved> (the reason, the time and the color it had), and every thread on
it is archived by C<$by>. A thread already archived keeps its mark and is not
counted. Returns how many threads were archived. Croaks when the note is not
a flag.

=item $store->set_seen($reviewer, $note_id, $bool)

Mark a note seen, or not, by a reviewer. Each reviewer has a file of their
own under F<seen/>.

=item $store->set_seen_file($reviewer, $blob, $bool)

Mark a file content (its blob) viewed, or not, by a reviewer, in the same
file as their seen notes. A mark already there keeps its time.

=item $records = $store->records($kind)

=item $record = $store->record($kind, $id)

Records of a kind (C<notes> or C<discussion>), as C<notes> and C<note> give
them.

=item $data = $store->read_json($file)

=item $store->write_json($file, $data)

Read or write one JSON file. Writes create the directory, and replace the
file in one rename; the file is mode 0644.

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
