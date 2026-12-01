package Review::Helper::CLI::UnusedBreakdowns;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;
use Path::Tiny qw/path/;

use Review::Helper::Store;
use Review::Helper::VCS;

use Getopt::Yath;

option_group {group => 'unused_breakdowns', category => 'Unused Breakdowns Options'} => sub {
    option delete => (type => 'Bool', description => 'Delete the unused breakdowns.');
    option force  => (type => 'Bool', description => 'With --delete, delete even while a review is broken.');
};

my $USAGE = 'review-helper unused-breakdowns [--delete] [--force]';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" if @args;
    my $opts = $settings->unused_breakdowns;

    my $vcs     = Review::Helper::VCS->detect(getcwd());
    my $reviews = path(Review::Helper::Store->reviews_dir_of($vcs));
    my $dir     = $reviews->child('breakdowns');
    return unless -d $dir;

    # Every review counts, open or closed. Repairing a broken one may need
    # any breakdown, so none is deleted while one is broken.
    my (%used, $broken);
    for my $review (sort { $a cmp $b } grep { -f $_->child('review.json') } $reviews->children) {
        my $uses = Review::Helper::Store->new(vcs => $vcs, dir => $review->stringify)->used_blobs;
        $used{$_} = 1 for keys %{$uses->{blobs}};
        next unless defined $uses->{broken};
        $broken++;
        my $warning = "review '" . $review->basename . "' is broken ($uses->{broken}), not pruning: fix it, or ask your agent to fix it\n";
        utf8::encode($warning) if utf8::is_utf8($warning);
        print STDERR $warning;
    }

    my @unused = sort { $a cmp $b } grep { !$used{$_->basename('.json')} } $dir->children(qr/\A[0-9a-f]{4,64}\.json\z/);
    if ($opts->delete && (!$broken || $opts->force)) {
        unlink($_) or die "Cannot delete $_: $!\n" for @unused;
    }
    print "breakdowns/" . $_->basename . "\n" for @unused;
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::UnusedBreakdowns - The review-helper unused-breakdowns subcommand.

=head1 DESCRIPTION

    review-helper unused-breakdowns [--delete] [--force]

Lists the breakdowns no review uses, one C<breakdowns/E<lt>blobE<gt>.json>
per line, and with C<--delete> deletes them. A review uses the contents it
shows and every blob its records name (see
L<Review::Helper::Store/used_blobs>).

A broken review (its revisions unknown, no commits, or a file that does not
parse) gets one warning, and then nothing is deleted. C<--force> deletes
anyway, keeping the blobs the broken review's records name.

=head1 SYNOPSIS

    Review::Helper::CLI->run('unused-breakdowns' => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::UnusedBreakdowns->run($settings)

List, and with C<--delete> delete, the breakdowns no review uses. Warns
about each broken review.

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
