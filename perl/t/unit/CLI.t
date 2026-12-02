# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo/;
use TestCLI qw/cli/;
use Review::Helper::CLI;

my $dir = make_repo();

subtest usage => sub {
    my ($exit, $out, $err) = cli($dir);
    is($exit, 1, 'no arguments fails');
    like($err,                       qr/^Usage: review-helper <command>/,                                             'usage on stderr');
    like(Review::Helper::CLI->usage, qr/Commands: check, comment, languages, note, open-comments, serve, skills, unflag, unused-breakdowns, version$/m, 'lists every subcommand');
};

subtest help => sub {
    my ($exit, $out) = cli($dir, 'help');
    is($exit, 0, 'help succeeds');
    like($out, qr/^Commands: check, comment/m, 'and lists the commands');
    ($exit, $out) = cli($dir, qw/help note/);
    like($out, qr/\AUsage: review-helper note REVIEW/, 'help COMMAND gives its usage');
    like($out, qr/^  --sentence +One sentence/m,       'and its options');
    ($exit, $out) = cli($dir, qw/note --help/);
    like($out, qr/\AUsage: review-helper note REVIEW/, 'so does COMMAND --help');
};

subtest review_means_serve => sub {
    require Review::Helper::CLI::Serve;
    my @seen;
    my $mock = mock 'Review::Helper::CLI::Serve' => (override => [run => sub ($class, $settings, @args) { @seen = @args }]);
    my ($exit, $out, $err) = cli($dir, 'my-review');
    is([$exit, \@seen], [0, ['my-review']], 'a review argument means serve');
};

subtest run_command => sub {
    my ($exit, $out, $err) = cli($dir, 'check', '--bogus');
    is([$exit, $err], [1, "review-helper check: '--bogus' is not a valid option.\n"], 'invalid option reported with the subcommand');

    ($exit, $out, $err) = cli($dir, 'check', 'a', 'b');
    is([$exit, $err], [1, "review-helper check: Usage: review-helper check REVIEW\n"], 'subcommand errors reported');

    require Review::Helper::CLI::Check;
    my @seen;
    my $mock = mock 'Review::Helper::CLI::Check' => (override => [run => sub ($class, $settings, @args) { @seen = @args }]);
    ($exit, $out, $err) = cli($dir, 'check', 'a', '--', '--b');
    is([$exit, \@seen], [0, ['a', '--b']], 'positional arguments and those after -- passed in order');

    ($exit, $out, $err) = cli($dir, 'check', 'a', '-', 'b');
    is([$exit, \@seen], [0, ['a', '-', 'b']], "a lone '-' is an argument");
};

subtest errors_name_no_code_location => sub {
    my ($exit, $out, $err) = cli($dir, qw/serve nope/);
    is($exit, 1, 'an unknown review fails');
    like($err, qr/\Areview-helper serve: No review 'nope': \S+ has no review\.json\n\z/, 'the message, without where it was raised');

    require Review::Helper::CLI::Check;
    for my $case (
        ['Plain die',                                         "review-helper check: Plain die\n"],
        ["Two lines\nthe second",                             "review-helper check: Two lines\nthe second\n"],
        ["No file 'x' at 'HEAD' at /some/File.pm line 12.\n", "review-helper check: No file 'x' at 'HEAD'\n"],
        ["Read at /some/File.pm line 3, <\$fh> line 7.\n",    "review-helper check: Read\n"],
        )
    {
        my ($message, $want) = @$case;
        my $mock = mock 'Review::Helper::CLI::Check' => (override => [run => sub { die $message }]);
        ($exit, $out, $err) = cli($dir, qw/check r/);
        is([$exit, $err], [1, $want], "reported as '$want'");
    }

    my $mock = mock 'Review::Helper::CLI::Check' => (override => [run => sub { die "No newline" }]);
    ($exit, $out, $err) = cli($dir, qw/check r/);
    is([$exit, $err], [1, "review-helper check: No newline\n"], 'a die without a newline names no file or line');
};

subtest decoding => sub {
    require Review::Helper::CLI::Note;
    my ($settings, @seen);
    my $mock = mock 'Review::Helper::CLI::Note' => (override => [run => sub ($class, $s, @args) { ($settings, @seen) = ($s, @args) }]);

    my ($exit, $out, $err) = cli($dir, 'note', '--sentence', "caf\xc3\xa9", '--path', "\xe2\x9c\x93", "x\xc3\xa9");
    is($exit,                     0,             'runs') or diag $err;
    is($settings->note->sentence, "caf\x{e9}",   'option values decoded to characters');
    is($settings->note->path,     "\x{2713}",    'paths too');
    is(\@seen,                    ["x\xc3\xa9"], 'positional arguments stay bytes');

    ($exit, $out, $err) = cli($dir, 'note', '--sentence', "caf\xe9");
    is([$exit, $err], [1, "review-helper note: The value of --sentence is not valid UTF-8\n"], 'invalid UTF-8 refused');
};

done_testing;
