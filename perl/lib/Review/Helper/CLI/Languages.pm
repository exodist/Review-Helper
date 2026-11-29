package Review::Helper::CLI::Languages;
use v5.36;

our $VERSION = '0.003';

use Review::Helper::Languages;

use Getopt::Yath;

my $USAGE = 'review-helper languages | review-helper languages path NAME';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    if (!@args) {
        print Review::Helper::Languages->new->listing;
        return;
    }
    die "Usage: $USAGE\n" unless @args == 2 && $args[0] eq 'path';

    my $plugin = Review::Helper::Languages->new->plugin($args[1]) // die "No language plugin '$args[1]' is loaded\n";
    print $plugin->dir, "\n";
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Languages - The C<review-helper languages> subcommand.

=head1 DESCRIPTION

    review-helper languages
    review-helper languages path NAME

Without arguments, lists every language plugin found, loaded or not
(L<Review::Helper::Languages/listing>): for each, a line
C<< <name> <set> <title> >>, then lines starting with two spaces naming the
claims it keeps, the plugin it replaces, its conflicts and its problems.

C<path NAME> prints the directory of the loaded plugin C<NAME>; a name no
loaded plugin has is an error.

The repository set, and the options that read it, are not built yet. Takes
no options.

=head1 SYNOPSIS

    Review::Helper::CLI->run('languages');
    Review::Helper::CLI->run(languages => path => 'perl');

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Languages->run($settings)

Print the listing.

=item Review::Helper::CLI::Languages->run($settings, 'path', $name)

Print the directory of the loaded plugin C<$name>. Dies when none is loaded,
and on any other arguments.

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
