package Review::Helper::CLI::Check;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;

use Review::Helper::Check;
use Review::Helper::Store;
use Review::Helper::VCS;

use Getopt::Yath;

my $USAGE = 'review-helper check REVIEW';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" unless @args == 1;

    my $store    = Review::Helper::Store->find(Review::Helper::VCS->detect(getcwd()), $args[0]);
    my $check    = Review::Helper::Check->new(store => $store);
    my $problems = $check->run;
    die join('' => map { "$_\n" } @$problems) . scalar(@$problems) . " problem(s) in " . $store->dir . "\n" if @$problems;

    print "ok\n";
    printf "%d of %d changed file contents have no breakdown\n", $check->unbroken, $check->contents if $check->unbroken;
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Check - The review-helper check subcommand.

=head1 DESCRIPTION

    review-helper check REVIEW

Checks a review's files (see L<Review::Helper::Check>). Prints C<ok>, and
how many of the file contents its commits change have no breakdown; or
fails listing every problem, one per line.

=head1 SYNOPSIS

    Review::Helper::CLI->run(check => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Check->run($settings, $review)

Check the review C<$review> (a name or a directory). Dies with the problems
when there are any.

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
