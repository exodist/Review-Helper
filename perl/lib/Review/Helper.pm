package Review::Helper;
use v5.36;

our $VERSION = '0.003';

use constant STANDARD_VERSION => 2;

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper - Web app for reviewing changes written by AI agents.

=head1 EARLY VERSION

This is a very early version. Some key features are still to come, and it is
not ready for daily use. Expect changes between releases, including to the
commands, the review page and the review file format; a review built with
one release may not open in the next.

=head1 DESCRIPTION

Review::Helper helps a human review code an AI agent wrote. The agent keeps a
B<review> while it works: a directory of plain JSON files under F<reviews/>
at the root of the repository's main worktree, naming a commit, a range or a
branch. Into it the agent records B<notes> about wrong assumptions,
deviations from a plan, and anything else the reviewer should see: B<flags>
beside the lines they concern, yellow when a reviewer may object, red when
something is probably still wrong, and B<journal> entries for the rest. It
also writes a guided tour, and B<breakdowns> of files into the subs and
headings a reader navigates by.

The human opens the review in a local web app, a browser of the repository at
the review's commits, and comments; the agent answers in the review's
discussion. Every record anchors to one exact file content (a git blob), so
it stays on its lines however history around it is rewritten.

The other primary use is B<project review>: reviewing a whole codebase, or
one area of it, as it finally lands, with a guided tour. This also serves for
learning a codebase.

One goal of this project is a standard format for AI-assisted code review: a
sharable review format plus the tools and agent skills around it. The format,
specified in F<standards/FORMAT.md> of the share directory (see
L<Review::Helper::Manual/"THE REVIEW FILE FORMAT">), is documented and
language-neutral, so other review tools, skills and processes can be built on
the same files and extend them, with this distribution as one starting point.

=head1 SYNOPSIS

Record a flag while working on the branch the review C<my-change> covers:

    review-helper note my-change --flag yellow --kind deviation \
        --path lib/Foo.pm --lines 12-20 --sentence 'Skips expiry when TTL is zero.'

Check the review's files, then serve it:

    review-helper check my-change
    review-helper serve my-change

Report the standard this implementation follows:

    review-helper version

=head1 PUBLIC METHODS

=over 4

=item $version = Review::Helper->STANDARD_VERSION

The version of the Review::Helper standard this distribution implements: the
review format, the commands the agent skills rely on, and the HTTP API
the review page uses. C<review-helper version> prints it, and the page's
review data carries it.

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
