package Review::Helper::CLI::OpenComments;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;
use Encode qw/encode/;

use Review::Helper::Store;
use Review::Helper::VCS;

use Getopt::Yath;

my $USAGE = 'review-helper open-comments REVIEW';

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    die "Usage: $USAGE\n" unless @args == 1;

    my $store    = Review::Helper::Store->find(Review::Helper::VCS->detect(getcwd()), $args[0]);
    my $comments = $store->discussion;

    my %replies;
    push @{$replies{$_->{parent}}} => $_ for grep { defined $_->{parent} } @$comments;

    my $out = '';
    for my $root (grep { !defined($_->{parent}) && ($_->{status} // 'open') ne 'resolved' && !$_->{archived} } @$comments) {
        $out .= $class->_head($root) . $class->_anchor($store, $root->{anchor}) . $class->_body($root->{body});
        for my $reply ($class->_replies(\%replies, $root->{id})) {
            $out .= encode('UTF-8', "reply $reply->{id} $reply->{author}\n") . $class->_body($reply->{body});
        }
        $out .= "\n";
    }
    print $out;
    return;
}

sub _head($class, $c) {
    return encode('UTF-8', "$c->{id} $c->{author}" . (($c->{kind} // '') eq 'explain' ? ' explain' : '') . "\n");
}

# Where a thread is, and for lines of a file, those lines of its own blob,
# which are bytes as the file holds them.
sub _anchor($class, $store, $a) {
    return "on review\n" unless $a;
    return encode('UTF-8', "on note $a->{note}\n") if defined $a->{note};

    my $where = "on $a->{path}\@$a->{blob}";
    $where .= ' lines ' . join(',' => map { $_->[0] == $_->[1] ? $_->[0] : "$_->[0]-$_->[1]" } @{$a->{lines}}) if $a->{lines};
    $where .= " block $a->{block}" if defined $a->{block};
    my $out = encode('UTF-8', "$where\n");
    return $out unless $a->{lines};

    my $vcs   = $store->vcs;
    my @lines = $vcs->has_blob($a->{blob}) ? split(/\n/, $vcs->blob($a->{blob}), -1) : ();
    for my $range (@{$a->{lines}}) {
        for my $n ($range->[0] .. $range->[1]) {
            next if $n < 1;
            last if $n > @lines || ($n == @lines && $lines[-1] eq '');
            $out .= "  $n: $lines[$n - 1]\n";
        }
    }
    return $out;
}

sub _body($class, $body) {
    return encode('UTF-8', join('' => map { "> $_\n" } split(/\n/, $body // '', -1)));
}

# A thread's replies, and theirs, oldest first.
sub _replies($class, $replies, $id) {
    my @all  = @{$replies->{$id} // []};
    my @more = map { $class->_replies($replies, $_->{id}) } @all;
    return sort { ($a->{time} // 0) <=> ($b->{time} // 0) || $a->{id} cmp $b->{id} } @all, @more;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::OpenComments - The review-helper open-comments subcommand.

=head1 DESCRIPTION

    review-helper open-comments REVIEW

Prints the review's open threads, oldest first: each one's id and author,
what it is on, the lines it is on from the file content it was written on,
its body, and its replies. An agent runs it to find every comment it may
need to answer, whichever version of a file each is on. It cannot tell a
person from an agent, so the agent skips the threads it started or answered
last.

=head1 SYNOPSIS

    Review::Helper::CLI->run('open-comments' => @args);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::OpenComments->run($settings, $review)

Print the open threads.

=item $text = Review::Helper::CLI::OpenComments->usage()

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
