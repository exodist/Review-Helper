package Review::Helper::Diff;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;

use Exporter 'import';
our @EXPORT_OK = qw/parse_diff/;

sub parse_diff($text) {
    croak "parse_diff() needs diff text" unless defined $text;

    # Only the newline ending the text: an empty last line is a context line
    # whose space diff.suppressBlankEmpty stripped.
    my @lines = split /\n/, $text, -1;
    pop @lines if @lines && $lines[-1] eq '';
    my $binary = 0;
    my @hunks;

    my $i = 0;
    while ($i < @lines) {
        my $line = $lines[$i++];

        if ($line =~ m/^\@\@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? \@\@/) {
            my $hunk = {
                old_start => $1 + 0,
                old_count => ($2 // 1) + 0,
                new_start => $3 + 0,
                new_count => ($4 // 1) + 0,
                lines     => [],
            };
            $i = _read_hunk_lines($hunk, \@lines, $i);
            push @hunks => $hunk;
            next;
        }

        $binary = 1 if $line =~ m/^Binary files .* differ$/ || $line eq 'GIT binary patch';
    }

    return {binary => $binary, hunks => \@hunks};
}

sub _read_hunk_lines($hunk, $lines, $i) {
    my ($old,      $new)      = ($hunk->{old_start}, $hunk->{new_start});
    my ($old_left, $new_left) = ($hunk->{old_count}, $hunk->{new_count});

    while ($i < @$lines && ($old_left > 0 || $new_left > 0)) {
        my $line = $lines->[$i++];
        my $type = substr($line, 0, 1);
        my $text = length($line) ? substr($line, 1) : '';

        next if $type eq '\\';    # "\ No newline at end of file"

        # A blank line inside a hunk is a context line whose leading space was stripped.
        $type = ' ' if $type eq '';

        if ($type eq ' ') {
            push @{$hunk->{lines}} => {type => ' ', text => $text, old => $old++, new => $new++};
            $old_left--;
            $new_left--;
        }
        elsif ($type eq '-') {
            push @{$hunk->{lines}} => {type => '-', text => $text, old => $old++, new => undef};
            $old_left--;
        }
        elsif ($type eq '+') {
            push @{$hunk->{lines}} => {type => '+', text => $text, old => undef, new => $new++};
            $new_left--;
        }
        else {
            croak "Malformed diff: unexpected line '$line' inside a hunk";
        }
    }

    $i++ while $i < @$lines && $lines->[$i] =~ m/^\\/;

    return $i;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Diff - Parse unified diffs.

=head1 DESCRIPTION

Pure functions over the text of a single-file unified diff as produced with
the fixed options Review::Helper always uses. Nothing here runs git.

A hunk line is a hashref C<< { type, text, old, new } >>: C<type> is C<' '>,
C<'-'> or C<'+'>; C<old> and C<new> are the line numbers on each side, C<undef>
on the side the line does not exist. Lines are 1-based.

=head1 SYNOPSIS

    use Review::Helper::Diff qw/parse_diff/;

    my $diff = parse_diff($text);

=head1 EXPORTS

Nothing is exported by default.

=over 4

=item $diff = parse_diff($text)

Returns C<< { binary => $bool, hunks => \@hunks } >>. Each hunk is
C<< { old_start, old_count, new_start, new_count, lines => \@lines } >>.
C<binary> is true when git reported a binary difference. An empty diff (a
pure rename or mode change) has no hunks. "No newline at end of file" markers
are dropped.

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
