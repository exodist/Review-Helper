#!/usr/bin/env perl
# An example breakdown drafter: a starting point to copy into a project's
# reviews/drafters/ and adapt, not a tool review-helper runs. It guesses;
# read what it writes, correct it, and run `review-helper check`.
#
#   perl draft-breakdowns.pl REVIEWS_DIR REV PATH...
#
# For each PATH at REV it writes REVIEWS_DIR/breakdowns/<blob>.json, unless
# that file exists already. It knows:
#   - Perl: `sub name` blocks (ending at the first `}` at the sub's own
#     indent), `subtest "name" => sub` in tests, qualified as `Pkg->name`
#     when the file has several packages, and POD: an `=item` or `=head2`
#     naming a sub is that sub's doc_lines; each `=head1` no sub claims is a
#     free-standing docs section;
#   - Markdown: the headings one level below a single `#` title.
use strict;
use warnings;
use JSON::PP;

my ($reviews, $rev, @paths) = @ARGV;
die "Usage: $0 REVIEWS_DIR REV PATH...\n" unless $reviews && $rev && @paths;
mkdir "$reviews/breakdowns";

for my $path (@paths) {
    chomp(my $blob = `git rev-parse '$rev:$path'`);
    my $out = "$reviews/breakdowns/$blob.json";
    next if -e $out;
    my @lines = split /\n/, `git show $blob`;
    my $blocks = $path =~ m/\.(?:md|markdown)\z/i ? markdown(\@lines) : perl(\@lines);
    next unless @$blocks;
    open(my $fh, '>', $out) or die "$out: $!";
    print $fh JSON::PP->new->pretty->canonical->encode($blocks);
    print "$path: ", scalar(@$blocks), " blocks\n";
}

sub markdown {
    my ($lines) = @_;
    my $titles = grep { m/^# / } @$lines;
    my $level  = $titles == 1 ? '##' : '#';
    my @starts = grep { $lines->[$_] =~ m/^\Q$level\E\s/ } 0 .. $#$lines;
    return [map {
        my $end = $starts[$_ + 1] // @$lines;
        +{name => $lines->[$starts[$_]] =~ s/^#+\s*//r, lines => [[$starts[$_] + 1, $end]], first_line => $lines->[$starts[$_]]};
    } 0 .. $#starts];
}

sub perl {
    my ($lines) = @_;
    my @packages = grep { m/^package\s+([\w:]+)/ } @$lines;
    my $qualify  = @packages > 1;
    my ($package, @blocks, %seen) = ('');

    for my $i (0 .. $#$lines) {
        $package = $1 if $lines->[$i] =~ m/^package\s+([\w:]+)/;
        my ($indent, $name);
        if ($lines->[$i] =~ m/^(\s*)sub\s+(\w+)/) { ($indent, $name) = ($1, $2) }
        elsif ($lines->[$i] =~ m/^(\s*)subtest\s+(['"]?)(.+?)\2\s*=>/) { ($indent, $name) = ($1, $3) }
        next unless defined $name;
        $name = "$package->$name" if $qualify && $lines->[$i] =~ m/^\s*sub\b/;
        next if $seen{$name}++;

        my $end = $i;
        unless ($lines->[$i] =~ m/\}\s*;?\s*$/) {
            $end++ while $end < $#$lines && $lines->[$end] !~ m/^\Q$indent\E\}/;
        }
        my $start = $i;
        $start-- while $start > 0 && $lines->[$start - 1] =~ m/^\s*#/;
        push @blocks => {name => $name, lines => [[$start + 1, $end + 1]], first_line => $lines->[$start]};
    }

    # POD: a heading or item naming a sub documents it, up to the next one.
    my @heads = grep { $lines->[$_] =~ m/^=(?:head\d|item)\b/ } 0 .. $#$lines;
    my %by_short = map { (($_->{name} =~ s/.*->//r) => $_) } @blocks;
    my (@free, $chapter);
    for my $h (0 .. $#heads) {
        my $i    = $heads[$h];
        my $last = ($heads[$h + 1] // scalar @$lines) - 1;
        $last-- while $last > $i && $lines->[$last] =~ m/^(?:=cut|=back|=over.*|\s*)$/;
        my ($word) = $lines->[$i] =~ m/(\w+)\s*(?:\(|$)/;
        if ($lines->[$i] !~ m/^=head1/ && $word && $by_short{$word}) {
            push @{$by_short{$word}{doc_lines}} => [$i + 1, $last + 1];
            next;
        }
        if ($lines->[$i] =~ m/^=head1\s+(.*)/) {
            push @free => $chapter = {name => ucfirst lc $1, doc_lines => [[$i + 1, $last + 1]]};
        }
        elsif ($chapter) {
            my $ranges = $chapter->{doc_lines};
            if ($ranges->[-1][1] >= $i) { $ranges->[-1][1] = $last + 1 }
            else                         { push @$ranges => [$i + 1, $last + 1] }
        }
    }
    # Every POD line belongs to a block: what no item or chapter claimed
    # (=pod, =over, =back, =cut, blank lines between items) goes to the
    # chapter it sits in, or the first one after it.
    my %claimed;
    for my $block (@blocks, @free) {
        for my $r (@{$block->{lines} // []}, @{$block->{doc_lines} // []}) { $claimed{$_}++ for $r->[0] .. $r->[1] }
    }
    my $in_pod = 0;
    for my $i (0 .. $#$lines) {
        my $n = $i + 1;
        $in_pod = 1 if !$in_pod && $lines->[$i] =~ m/^=[a-zA-Z]/;
        my $pod = $in_pod;
        $in_pod = 0 if $lines->[$i] =~ m/^=cut\b/;
        next if !$pod || $claimed{$n};
        my ($home) = (grep({ $_->{doc_lines}[0][0] <= $n } reverse @free), @free);
        push @free => $home = {name => 'Documentation', doc_lines => []} unless $home;
        push @{$home->{doc_lines}} => [$n, $n];
    }
    for my $block (@free) {
        my @merged;
        for my $r (sort { $a->[0] <=> $b->[0] } @{$block->{doc_lines}}) {
            if (@merged && $merged[-1][1] + 1 >= $r->[0]) { $merged[-1][1] = $r->[1] if $r->[1] > $merged[-1][1] }
            else                                         { push @merged => [@$r] }
        }
        $block->{doc_lines} = \@merged;
    }
    return [@blocks, @free];
}
