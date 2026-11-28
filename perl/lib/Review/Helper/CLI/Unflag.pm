package Review::Helper::CLI::Unflag;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;

use Review::Helper::Store;
use Review::Helper::Util qw/default_reviewer/;
use Review::Helper::VCS;

use Getopt::Yath;

option_group {group => 'unflag', category => 'Unflag Options'} => sub {
    option reason => (type => 'Scalar', description => 'Why the flag is resolved: what fixed it, or how the reviewer settled it.');
    option author => (type => 'Scalar', description => "Who unflags it, as recorded on the threads it archives. Default: \$REVIEW_HELPER_REVIEWER, else git's user.name and user.email, else the login name.");
};

my $USAGE = 'review-helper unflag REVIEW NOTE --reason R [--author A]';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" unless @args == 2;
    my $opts   = $settings->unflag;
    my $reason = $opts->reason;
    die "--reason is required\n" unless defined($reason) && $reason =~ m/\S/;

    my $vcs      = Review::Helper::VCS->detect(getcwd());
    my $store    = Review::Helper::Store->find($vcs, $args[0]);
    my $archived = $store->unflag($args[1], $reason, $opts->author // default_reviewer($vcs));
    print "unflagged, $archived thread(s) archived\n";
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Unflag - The review-helper unflag subcommand.

=head1 DESCRIPTION

    review-helper unflag REVIEW NOTE --reason R [--author A]

Resolves flag NOTE: it becomes a journal entry recording C<--reason> and
when, and every comment thread on it is archived (see
L<Review::Helper::Store/unflag>).

=head1 SYNOPSIS

    Review::Helper::CLI->run(unflag => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Unflag->run($settings, $review, $note)

Unflag the note. Dies when it is not a flag or C<--reason> is missing.

=item $text = Review::Helper::CLI::Unflag->usage()

The usage line.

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
