package Review::Helper::CLI::Comment;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;

use Review::Helper::Store;
use Review::Helper::Util qw/default_reviewer/;
use Review::Helper::VCS;

use Getopt::Yath;

option_group {group => 'comment', category => 'Comment Options'} => sub {
    option body   => (type => 'Scalar', description => 'The comment.');
    option author => (type => 'Scalar', description => "Who wrote it. Default: \$REVIEW_HELPER_REVIEWER, else git's user.name and user.email, else the login name.");
    option parent => (type => 'Scalar', description => 'The id of the comment this replies to.');
    option note   => (type => 'Scalar', description => 'The id of the note (flag) the comment is on.');
    option path   => (type => 'Scalar', description => 'Repository-relative path of the file the comment is on.');
    option rev    => (type => 'Scalar', description => 'The commit to anchor at. Default: the file as it is in the working tree.');
    option lines  => (type => 'Scalar', description => 'The lines the comment is on, as 3-5,9.');
    option block  => (type => 'Scalar', description => "The name of the block in the file's breakdown the comment is on.");
    option kind   => (type => 'Scalar', description => 'comment (the default), or explain to ask for an explanation.');
};

my $USAGE = 'review-helper comment REVIEW --body B [--author A] [--parent ID] [--note ID | --path P [--rev R] [--lines 3-5,9] [--block NAME]] [--kind explain]';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" unless @args == 1;
    my $opts = $settings->comment;

    my $body = $opts->body;
    die "--body is required\n" unless defined($body) && $body =~ m/\S/;
    die "--kind must be comment or explain\n"      if defined($opts->kind)  && $opts->kind !~ m/\A(?:comment|explain)\z/;
    die "Give --note or --path, not both\n"        if defined($opts->note)  && defined($opts->path);
    die "--rev, --lines and --block need --path\n" if !defined($opts->path) && grep { defined } $opts->rev, $opts->lines, $opts->block;

    my $vcs   = Review::Helper::VCS->detect(getcwd());
    my $store = Review::Helper::Store->find($vcs, $args[0]);
    die "No comment '" . $opts->parent . "' to reply to\n" if defined($opts->parent) && !$store->comment($opts->parent);
    die "No note '" . $opts->note . "'\n"                  if defined($opts->note)   && !$store->note($opts->note);

    my %fields = (body => $body, author => $opts->author // default_reviewer($vcs));
    $fields{kind}   = $opts->kind           if defined $opts->kind;
    $fields{parent} = $opts->parent         if defined $opts->parent;
    $fields{anchor} = {note => $opts->note} if defined $opts->note;
    if (defined $opts->path) {
        $fields{anchor} = $store->make_anchor($opts->path, $opts->rev, $opts->lines);
        $fields{anchor}{block} = $opts->block if defined $opts->block;
    }

    print $store->add_comment(%fields), "\n";
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Comment - The review-helper comment subcommand.

=head1 DESCRIPTION

    review-helper comment REVIEW --body B [--author A] [--parent ID] \
        [--note ID | --path P [--rev R] [--lines 3-5,9] [--block NAME]] \
        [--kind explain]

Adds a comment to a review's discussion and prints its id: a reply with
C<--parent>, on a flag with C<--note>, on a file (its lines, or a block of
its breakdown) with C<--path>, else on the whole review. An agent replying
gives C<--author> its own name. C<--kind explain> asks for an explanation.

=head1 SYNOPSIS

    Review::Helper::CLI->run(comment => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Comment->run($settings, $review)

Add the comment described by the C<comment> option group of C<$settings> to
the review C<$review> (a name or a directory). Dies on a bad value.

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
