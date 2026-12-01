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
    option dummy  => (type => 'Bool', description => 'Do all --delete would, and delete nothing: print what it would delete.');
};

my $USAGE = 'review-helper unused-breakdowns [--delete [--force]] [--dummy]';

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

    my @unused = sort { $a cmp $b } grep { -f $_ && !$used{$_->basename('.json')} } $dir->children(qr/\A[0-9a-f]{4,64}\.json\z/);
    unless ($opts->delete || $opts->dummy) {
        print "breakdowns/" . $_->basename . "\n" for @unused;
        return;
    }
    return if $broken && !$opts->force;

    my $uncommitted = $class->uncommitted($reviews);
    my @lines;
    for my $file (@unused) {
        my $name = "breakdowns/" . $file->basename;
        if ($uncommitted->{$name}) {
            push @lines => "kept $name (not committed)";
            next;
        }
        unlink($file) or die "Cannot delete $file: $!\n" unless $opts->dummy;
        push @lines => ($opts->dummy ? 'would delete' : 'deleted') . " $name";
    }
    print map { "$_\n" } @lines;
    return;
}

# When reviews/ is a worktree of its own, the files in it not committed as
# they are, relative to it: deleting one could not be undone.
sub uncommitted($class, $reviews) {
    my $vcs = eval { Review::Helper::VCS->detect($reviews->stringify) } // return {};
    return {} unless path($vcs->root)->realpath eq $reviews->realpath;
    return {map { ($_ => 1) } @{$vcs->uncommitted('breakdowns')}};
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::UnusedBreakdowns - The review-helper unused-breakdowns subcommand.

=head1 DESCRIPTION

    review-helper unused-breakdowns [--delete [--force]] [--dummy]

Lists the breakdowns no review uses, one C<breakdowns/E<lt>blobE<gt>.json>
per line, and with C<--delete> deletes them, printing C<deleted> before
each. C<--dummy> does all C<--delete> would, printing C<would delete>
instead, and deletes nothing. When F<reviews/> is a worktree of its own, a
breakdown not committed there is kept (C<kept ... (not committed)>), so
whatever is deleted can be restored from its history. A review uses the contents it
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

List, and with C<--delete> delete (or with C<--dummy> say it would delete),
the breakdowns no review uses. Warns about each broken review.

=item $paths = Review::Helper::CLI::UnusedBreakdowns->uncommitted($reviews)

When C<$reviews> (a L<Path::Tiny>) is a worktree of its own, the files under
its F<breakdowns/> not committed as they are, as a hash of paths relative to
it. Otherwise an empty hash.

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
