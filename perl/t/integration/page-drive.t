# Test origin: AI
use v5.36;
use Test2::V0;

use Cwd qw/abs_path getcwd/;
use File::Spec;
use File::Temp qw/tempdir/;
use Time::HiRes qw/time/;

# The drive fails itself after this many seconds, so the TAP names the
# timeout; the alarm here is a safeguard a minute later.
my $limit = $ENV{REVIEW_HELPER_E2E_TIMEOUT} // 180;
$limit =~ m/\A[1-9][0-9]*\z/ or die "REVIEW_HELPER_E2E_TIMEOUT must be a whole number of seconds above 0, not '$limit'\n";

sub find_bin(@names) {
    for my $name (@names) {
        my ($bin) = grep { -x } map { File::Spec->catfile($_, $name) } File::Spec->path;
        return $bin if $bin;
    }
    return;
}

# The page drive is the repository's backend-neutral conformance check; a
# built distribution does not carry it.
my $conformance = File::Spec->rel2abs(File::Spec->catdir(File::Spec->updir, 'conformance'));
my $drive       = File::Spec->catfile($conformance, 'page-drive.mjs');
my $fixtures    = File::Spec->catfile($conformance, 'fixtures.mjs');
skip_all "the conformance page drive is not here (run from perl/ in a checkout)" unless -f $drive && -f $fixtures;

my $node   = find_bin('node')                            or skip_all "node is not installed";
my $chrome = find_bin(qw/google-chrome-stable chromium/) or skip_all "neither google-chrome-stable nor chromium is installed";
skip_all "the page drive needs node 22 or later (its WebSocket)"
    if system(qq{"$node" -e "process.exit(typeof WebSocket === 'function' ? 0 : 1)" >} . File::Spec->devnull . ' 2>&1');

my $reviewer = 'Tess Tester <tess@example.com>';
my $command  = abs_path('scripts/review-helper-perl');
my @inc      = map { abs_path($_) } grep { !ref && -d } @INC;

my ($pid, $server);

sub stop_server() {
    return unless $pid;
    local $?;
    kill TERM => $pid;
    close($server);
    undef $pid;
}

END { stop_server() }

# Build the fixture: a repository made with git and a review written as
# files, and a configuration directory holding its user plugin, whose
# rendered docs are hostile.
my $repo   = tempdir(CLEANUP => 1) . '/repo';
my $config = tempdir(CLEANUP => 1) . '/config';
my $review = qx{"$node" "$fixtures" "$repo" "$config"};
is($?, 0, 'the fixture builds') or bail_out("fixture build failed");
chomp($review);
ok(-f "$review/review.json", 'the fixture has its review');

# Serve it with this checkout's backend, from inside the repository.
{
    # A developer's own settings must not pick this server's port, address,
    # reviewer or language plugins: only the fixture's.
    delete local $ENV{REVIEW_HELPER_PORT_COMMAND};
    delete local $ENV{REVIEW_HELPER_LISTEN};
    local $ENV{REVIEW_HELPER_REVIEWER} = $reviewer;
    local $ENV{XDG_CONFIG_HOME}        = $config;
    my $back = getcwd();
    chdir($repo) or die "Cannot enter $repo: $!";
    $pid = open($server, '-|', $^X, (map { "-I$_" } @inc), $command, 'serve', 'fixture') // die "Cannot run the server: $!";
    chdir($back) or die "Cannot go back to $back: $!";
}
my $server_pid = $pid;

my $url = eval {
    local $SIG{ALRM} = sub { die "timed out\n" };
    alarm 30;
    my $line = <$server>;
    alarm 0;
    $line;
};
chomp($url) if defined $url;
like($url, qr{^http://127\.0\.0\.1:\d+/$}, 'the server serves the review') or bail_out("no server: " . ($@ || 'no URL printed'));

my $out = '';
{
    local $ENV{CHROME}                    = $chrome;
    local $ENV{REVIEW_HELPER_E2E_TIMEOUT} = $limit;
    my $start = time;
    my $run   = open(my $fh, '-|', $node, $drive, $url) // die "Cannot run node: $!";
    my $ok    = eval {
        local $SIG{ALRM} = sub { die "timed out\n" };
        alarm $limit + 60;
        # Progress notes as the drive goes, so a harness that kills a test
        # gone quiet sees it is still running; the drive prints a line at
        # least every ten seconds.
        my ($checks, $said) = (0, time);
        while (my $line = <$fh>) {
            $out .= $line unless $line eq "# alive\n";
            $checks++                if $line =~ m/^(?:not )?ok /;
            note "page-drive: $line" if $line =~ m/^not ok /;
            next                     if time - $said < 10;
            note "page-drive: $checks checks so far";
            $said = time;
        }
        alarm 0;
        1;
    };
    diag "page-drive: $@" unless $ok;
    kill TERM => $run unless $ok;
    close($fh);
    note sprintf('page-drive took %.1fs of its %ds', time - $start, $limit);
    is($?, 0, 'page-drive exits 0') or diag $out;
}
like($out, qr/^1\.\.\d+$/m, 'page-drive ran to the end');
unlike($out, qr/^not ok/m, 'every page check passes');

stop_server();
ok(!kill(0 => $server_pid), 'server stopped');

done_testing;
