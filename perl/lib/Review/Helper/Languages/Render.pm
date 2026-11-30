package Review::Helper::Languages::Render;
use v5.36;

our $VERSION = '0.003';

use Encode qw/decode encode FB_DEFAULT/;
use File::Spec();
use File::Temp();
use POSIX();
use Time::HiRes();

# {{{ Running the command

# Run a plugin's render command once (standards/PLUGINS.md, 6.2) with $mode
# (render or check) as its last argument and $input on its standard input
# (closed when undef): no shell, the plugin's directory as its working
# directory, REVIEW_HELPER_PLUGIN and REVIEW_HELPER_RENDER_PROTOCOL set. It
# runs in a process group of its own, killed whole at its timeout. Returns
# {status => $?, out => ..., err => ...}, {timed_out => 1}, or {error => why}
# when it cannot be run at all.
sub run($class, $plugin, $mode, $input = undef) {
    my ($program, @args) = @{$plugin->render->{command}};
    my $file = $class->program_file($plugin, $program) // return {error => $program =~ m{\A\./} ? "'$program' is not an executable file in the plugin" : "'$program' is not on PATH"};

    my $in  = File::Temp->new;
    my $out = File::Temp->new;
    my $err = File::Temp->new;
    if (defined $input) {
        binmode $in;
        print $in $input;
        $in->flush;
        seek($in, 0, 0);
    }

    my $pid = fork // die "Could not fork: $!";
    unless ($pid) {
        POSIX::setpgid(0, 0);
        $ENV{REVIEW_HELPER_PLUGIN}          = $plugin->dir;
        $ENV{REVIEW_HELPER_RENDER_PROTOCOL} = 1;
        my $stdin = defined($input) ? fileno($in) : POSIX::open(File::Spec->devnull, POSIX::O_RDONLY());
        if (chdir($plugin->dir) && defined($stdin) && defined(POSIX::dup2($stdin, 0)) && defined(POSIX::dup2(fileno($out), 1)) && defined(POSIX::dup2(fileno($err), 2))) {
            no warnings 'exec';
            exec {$file} $program, @args, $mode;
        }
        POSIX::_exit(127);
    }

    my $deadline = Time::HiRes::time() + $plugin->render_timeout;
    while (waitpid($pid, POSIX::WNOHANG()) == 0) {
        if (Time::HiRes::time() >= $deadline) {
            kill 'KILL', -$pid;
            kill 'KILL', $pid;
            waitpid($pid, 0);
            return {timed_out => 1};
        }
        Time::HiRes::sleep(0.01);
    }
    return {status => $?, out => $class->slurp($out), err => $class->slurp($err)};
}

# The file a command's program runs: a file in the plugin for ./PATH, else
# the program found on PATH; undef when it is no executable file.
sub program_file($class, $plugin, $program) {
    if ($program =~ m{\A\./(.*)\z}s) {
        my $file = File::Spec->catfile($plugin->dir, split m{/} => $1);
        return -f $file && -x _ ? $file : undef;
    }
    return $class->on_path($program);
}

# The file a program name runs, found on PATH (an empty entry is the
# current directory); undef when none.
sub on_path($class, $program) {
    return undef unless length($program);
    return -f $program && -x _ ? $program : undef if $program =~ m{/};
    for my $dir (split /:/, $ENV{PATH} // '', -1) {
        my $file = File::Spec->catfile(length($dir) ? $dir : '.', $program);
        return $file if -f $file && -x _;
    }
    return undef;
}

sub slurp($class, $fh) {
    seek($fh, 0, 0);
    binmode $fh;
    local $/;
    return scalar(<$fh>) // '';
}

# How a run that did not succeed ended, for people.
sub ended($class, $result) {
    my $status = $result->{status};
    return $status & 127 ? 'was killed by signal ' . ($status & 127) : 'exited with status ' . ($status >> 8);
}

# The first line of standard error with more than white space, trimmed.
sub said($class, $result) {
    my ($said) = grep { m/\S/ } map { s/\A\s+|\s+\z//gr } split /\n/, decode('UTF-8', $result->{err} // '', FB_DEFAULT);
    return $said;
}

# }}} Running the command

# {{{ The render protocol

# Render one file side's documentation (standards/PLUGINS.md, 6.1 and 6.2):
# $blocks is [[name, text], ...] in breakdown order. Returns the records, one
# per block: {status => 'ok', html => ...}, {status => 'none'} or
# {status => 'error', message => ...}. A run that fails, times out or breaks
# the protocol gives (undef, why).
sub render($class, $plugin, $path, $revision, $blocks) {
    my $input  = join '' => map { $class->frame($_) } $path, $revision, map { @$_ } @$blocks;
    my $result = $class->run($plugin, 'render', $input);
    my $who    = "the " . $plugin->name . " plugin's render";

    return (undef, "$who did not finish within " . $plugin->render_timeout . " seconds") if $result->{timed_out};
    return (undef, "$who could not run: $result->{error}")                               if $result->{error};
    if ($result->{status}) {
        my $said = $class->said($result);
        return (undef, "$who " . $class->ended($result) . (defined($said) ? ": $said" : ''));
    }

    my $records = $class->parse($result->{out}, scalar @$blocks);
    return (undef, "$who broke the protocol: $records") unless ref $records;
    return $records;
}

# A frame: the byte length of its content in ASCII digits, LF, then its
# UTF-8 bytes.
sub frame($class, $text) {
    my $bytes = encode('UTF-8', $text);
    return length($bytes) . "\n" . $bytes;
}

# The records of $count blocks in a run's output, or a message saying how
# the output does not follow the protocol.
sub parse($class, $out, $count) {
    my ($at, @records) = (0);
    while ($at < length $out) {
        my $nl = index($out, "\n", $at);
        return "a record that does not end its line" if $nl < 0;
        my $status = substr($out, $at, $nl - $at);
        $at = $nl + 1;
        if ($status eq 'none') {
            push @records => {status => 'none'};
            next;
        }
        return "a record '" . substr($status, 0, 20) . "' that is not ok, none or error" unless $status eq 'ok' || $status eq 'error';

        $nl = index($out, "\n", $at);
        my $size = $nl < 0 ? undef : substr($out, $at, $nl - $at);
        return "a frame without a length" unless defined($size) && $size =~ m/\A[0-9]+\z/;
        $at = $nl + 1;
        return "a frame cut short" if $at + $size > length $out;
        my $text = decode('UTF-8', substr($out, $at, $size), FB_DEFAULT);
        $at += $size;
        push @records => $status eq 'ok' ? {status => 'ok', html => $text} : {status => 'error', message => $text};
    }
    return scalar(@records) . " records for $count blocks" unless @records == $count;
    return \@records;
}

# }}} The render protocol

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages::Render - Runs a language plugin's render command.

=head1 DESCRIPTION

The render protocol of F<standards/PLUGINS.md>, section 6.2, from the
backend's side. A plugin's render command runs with no shell, its
arguments then C<render> or C<check>, in the plugin's directory, with
C<REVIEW_HELPER_PLUGIN> set to that directory and
C<REVIEW_HELPER_RENDER_PROTOCOL> to C<1>. It runs in a process group of
its own; at its timeout (the manifest's, 10 seconds by default, 60 at most)
the whole group is killed.

C<render> sends one file side's documentation in one run: a frame of the
file's path, a frame of the revision, then for each block a frame of its
name and a frame of its documentation. Each frame is its byte length in
ASCII digits, LF, then that many bytes of UTF-8. The command answers one
record per block, C<ok> with a frame of HTML, C<none>, or C<error> with a
frame of a message. A non-zero exit, output that does not follow the
protocol, a record count other than the block count, or the timeout
discards the whole run.

=head1 SYNOPSIS

    use Review::Helper::Languages::Render;

    my ($records, $why) = Review::Helper::Languages::Render->render(
        $plugin, 'lib/Foo.pm', $revision, [['name', "=head1 NAME\n\nFoo"]],
    );
    warn "no docs: $why\n" unless $records;

=head1 PUBLIC METHODS

=over 4

=item $result = Review::Helper::Languages::Render->run($plugin, $mode)

=item $result = Review::Helper::Languages::Render->run($plugin, $mode, $input)

Run C<$plugin>'s render command once, C<$mode> its last argument and
C<$input> its standard input (closed when undef). Returns
C<< {status => $?, out => $bytes, err => $bytes} >>, C<< {timed_out => 1} >>,
or C<< {error => $why} >> when the program is no executable file.

=item $file = Review::Helper::Languages::Render->program_file($plugin, $program)

The file a command's first element runs: a file in the plugin for
C<./PATH>, else the program found on C<PATH>; undef when it is no
executable file.

=item $file = Review::Helper::Languages::Render->on_path($program)

The executable file a program name runs, found on C<PATH>, or undef.

=item $bytes = Review::Helper::Languages::Render->slurp($fh)

All of a file handle's content, from its start.

=item $text = Review::Helper::Languages::Render->ended($result)

How a run that did not succeed ended: C<exited with status N> or C<was
killed by signal N>.

=item $line = Review::Helper::Languages::Render->said($result)

The first line of the run's standard error with more than white space,
trimmed; undef when none.

=item ($records, $why) = Review::Helper::Languages::Render->render($plugin, $path, $revision, \@blocks)

Render one file side's documentation, C<@blocks> holding C<[$name, $text]>
in breakdown order. Returns one record per block, C<< {status => 'ok', html
=> $html} >>, C<< {status => 'none'} >> or C<< {status => 'error', message
=> $text} >>; or undef and why, for a run that times out, cannot run,
exits non-zero or breaks the protocol.

=item $bytes = Review::Helper::Languages::Render->frame($text)

A frame of the text: its UTF-8 byte length, LF, then its bytes.

=item $records = Review::Helper::Languages::Render->parse($out, $count)

The records of C<$count> blocks in a run's output; a message (not a
reference) when the output does not follow the protocol.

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
