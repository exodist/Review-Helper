package Review::Helper::Check;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Encode qw/decode FB_DEFAULT/;
use Path::Tiny qw/path/;

use Review::Helper::Kind;

use Object::HashBase qw{
  <store
  <problems
  <contents
  <unbroken
};

my %COLORS   = map { ($_ => 1) } qw/yellow red/;
my %KINDS    = map { ($_ => 1) } qw/deviation assumption self-review test-revealed note other/;
my %C_KINDS  = map { ($_ => 1) } qw/comment explain/;
my %C_STATES = map { ($_ => 1) } qw/open resolved/;

# Read aloud, so no code: backticks, ->, ::, (), or a sigil before a word.
my $CODE_TOKEN = qr/`|->|::|\(\)|[\$\@%]\w/;

sub init($self) {
    croak "'store' is a required attribute" unless $self->{+STORE};
    $self->{+PROBLEMS} = [];
}

# Every problem in the review, as "file: what is wrong" lines.
sub run($self) {
    $self->{+PROBLEMS} = [];
    $self->{_lines} = {};

    my $target = $self->_check_review or return $self->{+PROBLEMS};
    my $notes =
        $self->_check_records('notes', sub { $self->_check_note(@_) });
    my %notes = map { ($_ => 1) } @$notes;
    $self->_check_records(
        'discussion',
        sub { $self->_check_comment(@_, \%notes) }
    );
    $self->_check_guide;
    $self->_check_seen;
    $self->_check_breakdowns($target);

    return $self->{+PROBLEMS};
}

sub _problem($self, $where, $what) {
    push @{$self->{+PROBLEMS}} => "$where: $what";
    return;
}

sub _check_review($self) {
    my $store = $self->{+STORE};
    my $review;
    return $self->_problem('review.json', $@ =~ s/ at .* line \d+\.?\n\z//sr)
        unless eval { $review = $store->review; 1 };
    return $self->_problem('review.json', 'must be an object')
        unless ref($review) eq 'HASH';
    return $self->_problem('review.json', "'head' must name a commit")
        unless $self->_string($review->{head});
    $self->_problem('review.json', "'base' must name a commit")
        if exists($review->{base}) && !$self->_string($review->{base});
    $self->_problem('review.json', "'title' must be a string")
        if exists($review->{title}) && ref($review->{title});

    my $target;
    return $target if eval { $target = $store->target; 1 };
    return $self->_problem('review.json', $@ =~ s/ at .* line \d+\.?\n\z//sr);
}

# Checks each record file of a kind; returns the ids that parsed.
sub _check_records($self, $kind, $check) {
    my $dir = path($self->{+STORE}->dir)->child($kind);
    return [] unless -d $dir;

    my @ids;
    for my $file (sort { $a cmp $b } $dir->children(qr/\.json\z/)) {
        my $where = "$kind/" . $file->basename;
        my $record;
        unless (eval { $record = $self->{+STORE}->read_json($file); 1 }) {
            $self->_problem($where, 'is not valid JSON');
            next;
        }
        unless (ref($record) eq 'HASH') {
            $self->_problem($where, 'must be an object');
            next;
        }
        push @ids => $file->basename('.json');
        $check->($where, $record);
    }
    return \@ids;
}

sub _check_note($self, $where, $note) {
    $self->_problem($where, "'color' must be yellow or red, or left out")
        if defined($note->{color}) && !$COLORS{$note->{color}};
    $self->_problem(
        $where,
        "'kind' must be one of: " . join(', ' => sort keys %KINDS)
    ) if defined($note->{kind}) && !$KINDS{$note->{kind}};
    $self->_problem($where, "'sentence' must be a non-empty string")
        unless $self->_string($note->{sentence});
    $self->_problem($where, "'detail' must be a string")
        if defined($note->{detail}) && ref($note->{detail});
    if (defined $note->{resolved}) {
        my $r = $note->{resolved};
        $self->_problem($where, "'resolved' must give a reason, a time and the color it had")
            unless ref($r) eq 'HASH' && $self->_string($r->{reason}) && defined($r->{time}) && $COLORS{$r->{color} // ''};
        $self->_problem($where, "a resolved note has no 'color'") if defined $note->{color};
    }

    my $anchors = $note->{anchors} // [];
    return $self->_problem($where, "'anchors' must be a list")
        unless ref($anchors) eq 'ARRAY';
    $self->_check_anchor("$where anchor " . ($_ + 1), $anchors->[$_])
        for 0 .. $#$anchors;
    return;
}

sub _check_comment($self, $where, $comment, $notes) {
    my $store = $self->{+STORE};
    $self->_problem($where, "'body' must be a non-empty string")
        unless $self->_string($comment->{body});
    $self->_problem($where, "'author' must be a non-empty string")
        unless $self->_string($comment->{author});
    $self->_problem($where, "'kind' must be comment or explain")
        if defined($comment->{kind}) && !$C_KINDS{$comment->{kind}};
    $self->_problem($where, "'status' must be open or resolved")
        if defined($comment->{status}) && !$C_STATES{$comment->{status}};
    $self->_problem($where, "'parent' names no comment")
        if defined($comment->{parent})
        && !$store->comment($comment->{parent});
    if (defined $comment->{archived}) {
        my $mark = $comment->{archived};
        $self->_problem($where, "'archived' must give a time and who archived it")
            unless ref($mark) eq 'HASH' && defined($mark->{time}) && $self->_string($mark->{by});
        $self->_problem($where, "a reply is not archived; its thread is") if defined $comment->{parent};
    }

    my $anchor = $comment->{anchor} // return;
    return $self->_problem($where, "'anchor' must be an object")
        unless ref($anchor) eq 'HASH';
    if (exists $anchor->{note}) {
        $self->_problem($where, "'anchor' names no note")
            unless defined($anchor->{note}) && $notes->{$anchor->{note}};
        return;
    }
    $self->_check_anchor("$where anchor", $anchor);
    return unless defined $anchor->{block};
    my $blocks;
    unless (eval { $blocks = $store->breakdown($anchor->{blob} // '') // []; 1 }) {
        return $self->_problem($where, "'anchor' names block '$anchor->{block}', but the breakdown of $anchor->{blob} does not parse");
    }
    $self->_problem(
        $where,
        "'anchor' names no block '$anchor->{block}' in the breakdown of $anchor->{blob}"
        )
        unless ref($blocks) eq 'ARRAY'
        && grep { ref($_) eq 'HASH' && ($_->{name} // '') eq $anchor->{block} } @$blocks;
    return;
}

# {path, blob, lines?}: the content must exist, and the lines be in it.
sub _check_anchor($self, $where, $anchor) {
    return $self->_problem($where, 'must be an object')
        unless ref($anchor) eq 'HASH';
    return $self->_problem($where, "'path' must be a non-empty string")
        unless $self->_string($anchor->{path});

    my $lines = $self->_blob_lines($anchor->{blob});
    return $self->_problem(
        $where,
        "'blob' names no content in the repository"
    ) unless $lines;
    return unless exists $anchor->{lines};
    $self->_check_ranges($where, 'lines', $anchor->{lines}, scalar @$lines);
    return;
}

sub _check_ranges($self, $where, $field, $ranges, $count) {
    unless (ref($ranges) eq 'ARRAY' && @$ranges) {
        $self->_problem(
            $where,
            "'$field' must be a list of [first, last] line ranges"
        );
        return 0;
    }
    for my $range (@$ranges) {
        my $ok = ref($range) eq 'ARRAY' && @$range == 2;
        $ok &&=
            !grep { !defined($_) || ref($_) || !m/\A[1-9][0-9]*\z/ } @$range;
        $ok &&= $range->[0] <= $range->[1];
        unless ($ok) {
            $self->_problem(
                $where,
                "'$field' must be a list of [first, last] line ranges"
            );
            return 0;
        }
        if ($range->[1] > $count) {
            $self->_problem(
                $where,
                "'$field' range $range->[0]-$range->[1] is past the end of the file ($count lines)"
            );
            return 0;
        }
    }
    return 1;
}

sub _check_guide($self) {
    my $file = path($self->{+STORE}->dir)->child('guide.json');
    return unless -f $file;

    my $steps;
    return $self->_problem('guide.json', 'is not valid JSON')
        unless eval { $steps = $self->{+STORE}->read_json($file); 1 };
    return $self->_problem('guide.json', 'must be a list of steps')
        unless ref($steps) eq 'ARRAY';
    for my $n (1 .. @$steps) {
        my $step  = $steps->[$n - 1];
        my $where = "guide.json step $n";
        unless (ref($step) eq 'HASH') {
            $self->_problem($where, 'must be an object');
            next;
        }

        my $text = $step->{commentary};
        unless ($self->_string($text)) {
            $self->_problem(
                $where,
                "'commentary' must be a non-empty string"
            );
            next;
        }
        $self->_problem($where, "'commentary' is over 400 characters")
            if length($text) > 400;
        $self->_problem(
            $where,
            "'commentary' is read aloud, so it holds no code (backticks, ->, ::, (), sigils)"
        ) if $text =~ $CODE_TOKEN;
        $self->_check_target($where, $step);
    }
    return;
}

# Each reviewer's marks: viewed file contents are blob => time.
sub _check_seen($self) {
    my $dir = path($self->{+STORE}->dir)->child('seen');
    return unless -d $dir;

    for my $file (sort { $a cmp $b } $dir->children(qr/\.json\z/)) {
        my $where = 'seen/' . $file->basename;
        my $marks;
        unless (eval { $marks = $self->{+STORE}->read_json($file); 1 }) {
            $self->_problem($where, 'is not valid JSON');
            next;
        }
        unless (ref($marks) eq 'HASH') {
            $self->_problem($where, 'must be an object');
            next;
        }
        next unless exists $marks->{files};
        my $files = $marks->{files};
        $self->_problem($where, "'files' must map content ids (blobs) to times")
            unless ref($files) eq 'HASH'
            && !grep { !m/\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z/ || !defined($files->{$_}) || ref($files->{$_}) || $files->{$_} !~ m/\A[0-9]+\z/ } keys %$files;
    }
    return;
}

# A step's target and highlight: the shapes the page reads.
sub _check_target($self, $where, $step) {
    my $target = $step->{target};
    return $self->_problem($where, "'target' must be an object")
        unless ref($target) eq 'HASH';
    for my $field (qw/path block commit/) {
        $self->_problem($where, "'$field' must be a non-empty string")
            if exists($target->{$field})
            && !$self->_string($target->{$field});
    }
    $self->_problem($where, "'view' must be file or diff")
        if defined($target->{view}) && $target->{view} !~ m/\A(?:file|diff)\z/;
    $self->_problem($where, "'mode' must be delta or asis")
        if defined($target->{mode}) && $target->{mode} !~ m/\A(?:delta|asis)\z/;
    $self->_problem($where, "'block' needs 'path'")
        if defined($target->{block}) && !defined($target->{path});
    $self->_check_ranges($where, 'highlight', $step->{highlight}, 1e9)
        if exists $step->{highlight};
    return;
}

# The breakdown of each content the review shows: every changed file at each
# commit, and before the first.
sub _check_breakdowns($self, $target) {
    my $vcs = $self->{+STORE}->vcs;
    my %blobs;
    for my $commit (@{$target->{commits}}) {
        my $from = $commit->{parents}[0] // $vcs->empty_revision;
        for my $change (@{$vcs->range_changes($from, $commit->{revision})}) {
            $blobs{$vcs->file_id($commit->{revision}, $change->{path}) // ''} = $change->{path};
            $blobs{
                $vcs->file_id(
                    $target->{start},
                    $change->{old_path} // $change->{path}
                ) // ''
            } //= $change->{path};
        }
    }
    delete $blobs{''};
    $self->{+CONTENTS} = 0;
    $self->{+UNBROKEN} = 0;

    for my $blob (sort keys %blobs) {
        my $text = $self->_is_text($blob, $blobs{$blob});
        $self->{+CONTENTS}++ if $text;
        my $where = "breakdowns/$blob.json ($blobs{$blob})";
        my $blocks;
        my $ok = eval { $blocks = $self->{+STORE}->breakdown($blob); 1 };
        unless ($ok) {
            $self->_problem($where, 'is not valid JSON');
            next;
        }
        unless (defined $blocks) {
            $self->{+UNBROKEN}++ if $text;
            next;
        }
        $self->_check_breakdown($where, $blocks, $self->_blob_lines($blob));
    }
    return;
}

sub _check_breakdown($self, $where, $blocks, $lines) {
    return $self->_problem($where, 'must be a list of blocks')
        unless ref($blocks) eq 'ARRAY';

    my (%names, @code_owner, @doc_owner);
    for my $n (1 .. @$blocks) {
        my $block = $blocks->[$n - 1];
        unless (ref($block) eq 'HASH') {
            $self->_problem("$where block $n", 'must be an object');
            next;
        }

        my $name = $block->{name};
        unless ($self->_string($name)) {
            $self->_problem(
                "$where block $n",
                "'name' must be a non-empty string"
            );
            next;
        }
        my $at = "$where block '$name'";
        $self->_problem($at, 'repeats a name') if $names{$name}++;

        $self->_problem($at, "'renamed_from' must be a non-empty string")
            if exists($block->{renamed_from})
            && !$self->_string($block->{renamed_from});

        # A block with documentation and no code is a free-standing docs section.
        my $free = !exists($block->{lines}) && exists($block->{doc_lines});
        my $code = !$free                   && $self->_check_ranges($at, 'lines', $block->{lines}, scalar @$lines);
        my $docs = !exists($block->{doc_lines})
            || $self->_check_ranges(
            $at, 'doc_lines', $block->{doc_lines},
            scalar @$lines
            );
        $self->_check_first_line($at, $block, $lines) if $code;

        # Blocks may share documentation (one paragraph documenting several
        # subs), never code, and one block's code is never another's docs.
        my @mine = (
            ($code ? (map { ['code', $_] } @{$block->{lines}})           : ()),
            ($docs ? (map { ['docs', $_] } @{$block->{doc_lines} // []}) : ()),
        );
        for my $part (@mine) {
            my ($kind, $range) = @$part;
            for my $line ($range->[0] .. $range->[1]) {
                my $other = $code_owner[$line] // ($kind eq 'code' ? $doc_owner[$line] : undef);
                if (defined($other) && $other ne $name) {
                    $self->_problem($at, "line $line is also in block '$other'");
                    last;
                }
                $kind eq 'code' ? ($code_owner[$line] = $name) : ($doc_owner[$line] //= $name);
            }
        }
    }
    return;
}

sub _check_first_line($self, $at, $block, $lines) {
    my $want = $block->{first_line};
    return $self->_problem(
        $at,
        "'first_line' must be the text of its first line"
    ) unless defined($want) && !ref($want);
    my $have = $lines->[$block->{lines}[0][0] - 1] // '';
    s/\A\s+|\s+\z//g for $want, $have;
    $self->_problem(
        $at,
        "'first_line' does not match line $block->{lines}[0][0]: '$have'"
    ) unless $want eq $have;
    return;
}

# Text file contents are counted; a binary file, an image, and what is no
# file content at all (a submodule's commit) are not.
sub _is_text($self, $blob, $path) {
    my $vcs = $self->{+STORE}->vcs;
    return 0 unless $vcs->has_blob($blob);
    my $bytes   = $vcs->blob($blob);
    my ($first) = split /\n/, $bytes, 2;
    return 0 if Review::Helper::Kind->kind_for($path, $first) eq 'image';
    return index(substr($bytes, 0, 8000), "\0") < 0 ? 1 : 0;
}

sub _blob_lines($self, $blob) {
    return undef unless defined($blob) && !ref($blob);
    return $self->{_lines}{$blob} if exists $self->{_lines}{$blob};
    my $vcs = $self->{+STORE}->vcs;
    return $self->{_lines}{$blob} =
        $vcs->has_blob($blob)
        ? Review::Helper::Kind->lines(decode('UTF-8', $vcs->blob($blob), FB_DEFAULT))
        : undef;
}

sub _string($self, $value) {
    defined($value) && !ref($value) && $value =~ m/\S/ ? 1 : 0;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Check - Find what is wrong in a review's files.

=head1 DESCRIPTION

Agents write a review's files themselves, to the shapes the format
specification gives. This checks them: each file parses, fields have their
shapes, ids and names refer to things that exist, anchored content is in the
repository with the lines given, guide commentary can be read aloud, and each
breakdown of a file the review changes has unique block names, lines inside
the file that no other block claims, and a C<first_line> matching its first
line (whitespace at the ends aside).

=head1 SYNOPSIS

    use Review::Helper::Check;

    my $problems = Review::Helper::Check->new(store => $store)->run;
    print "$_\n" for @$problems;

=head1 ATTRIBUTES

=over 4

=item $store = $check->store()

The review, a L<Review::Helper::Store>.

=item $problems = $check->problems()

The problems the last C<run> found.

=item $count = $check->contents()

=item $count = $check->unbroken()

How many text file contents the review's commits change (each changed text
file's content after every commit that changes it, and before the review's
first; a binary file or an image is not counted), and how many of them have
no breakdown, as the last C<run> found. A file needs one only when it has
parts a reader navigates by, so this is a count to read, not a problem.

=back

=head1 PUBLIC METHODS

=over 4

=item $problems = $check->run()

Check the review. Returns an arrayref of problems, each a line naming the file
(and record or block) and what is wrong; empty when there are none.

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
