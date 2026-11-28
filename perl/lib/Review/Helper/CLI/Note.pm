package Review::Helper::CLI::Note;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;

use Review::Helper::Store;
use Review::Helper::VCS;

use Getopt::Yath;

option_group {group => 'note', category => 'Note Options'} => sub {
    option flag     => (type => 'Scalar', description => 'Make it a flag: yellow, a reviewer may object; red, probably an unsolved problem. Without it the note is a journal entry.');
    option kind     => (type => 'Scalar', description => 'deviation, assumption, self-review, test-revealed, note or other (the default).');
    option path     => (type => 'Scalar', description => 'Repository-relative path of the file the note is about.');
    option rev      => (type => 'Scalar', description => 'The commit to anchor at. Default: the file as it is in the working tree.');
    option lines    => (type => 'Scalar', description => 'The lines the note is about, as 3-5,9. Default: the whole file.');
    option sentence => (type => 'Scalar', description => 'One sentence, shown on hover.');
    option detail   => (type => 'Scalar', description => 'The full story, shown when the flag is clicked.');
};

my $USAGE = 'review-helper note REVIEW [--flag yellow|red] [--kind K] [--path P [--rev R] [--lines 3-5,9]] --sentence S [--detail D]';

my %COLORS = map { ($_ => 1) } qw/yellow red/;
my %KINDS  = map { ($_ => 1) } qw/deviation assumption self-review test-revealed note other/;

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" unless @args == 1;
    my $note = $settings->note;

    my $sentence = $note->sentence;
    die "--sentence is required\n" unless defined($sentence) && $sentence =~ m/\S/;
    die "--flag must be yellow or red\n"                                  if defined($note->flag)  && !$COLORS{$note->flag};
    die "--kind must be one of: " . join(', ' => sort keys %KINDS) . "\n" if defined($note->kind)  && !$KINDS{$note->kind};
    die "--rev and --lines need --path\n"                                 if !defined($note->path) && (defined($note->rev) || defined($note->lines));

    my $store  = Review::Helper::Store->find(Review::Helper::VCS->detect(getcwd()), $args[0]);
    my %fields = (kind => $note->kind // 'other', sentence => $sentence);
    $fields{color}   = $note->flag                                                  if defined $note->flag;
    $fields{detail}  = $note->detail                                                if defined $note->detail;
    $fields{anchors} = [$store->make_anchor($note->path, $note->rev, $note->lines)] if defined $note->path;

    print $store->add_note(%fields), "\n";
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Note - The review-helper note subcommand.

=head1 DESCRIPTION

    review-helper note REVIEW [--flag yellow|red] [--kind K] \
        [--path P [--rev R] [--lines 3-5,9]] --sentence S [--detail D]

Adds a note to a review and prints its id. With C<--flag> (C<yellow> or
C<red>) the note is a flag; without it, a journal entry. C<--path> anchors it
to a file: at C<--rev>, or as the file is in the working tree, its content
stored so code not yet committed can be anchored; C<--lines> narrows it to
lines. Without C<--path> it is about the whole review. C<--kind> defaults to
C<other>.

=head1 SYNOPSIS

    Review::Helper::CLI->run(note => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Note->run($settings, $review)

Add the note described by the C<note> option group of C<$settings> to the
review C<$review> (a name or a directory). Dies on a bad value.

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
