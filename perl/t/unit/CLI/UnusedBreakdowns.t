# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo run_git commit_file write_file make_review/;
use TestCLI qw/cli/;

my $dir = make_repo();
my $c1  = commit_file($dir, 'Start', 'a.txt' => "one\n", 'b.txt' => "bee\n", 'g.txt' => "guide\n");
my $c2  = commit_file($dir, 'Change', 'a.txt' => "two\n");

sub blob($rev, $path) { my $b = run_git($dir, 'rev-parse', "$rev:$path"); chomp($b); $b }

my %blob = (
    a1   => blob($c1, 'a.txt'),
    a2   => blob($c2, 'a.txt'),
    b    => blob($c1, 'b.txt'),
    g    => blob($c1, 'g.txt'),
    gone => 'deadbeef' x 5,
    note => 'feedface' x 5,
);
write_file($dir, "reviews/breakdowns/$_.json", "[]\n") for values %blob;
write_file($dir, 'reviews/breakdowns/notes.txt', "not a breakdown\n");

# Shows a.txt before and after c2, and names g.txt by its guide.
make_review($dir, 'r', base => $c1, head => $c2);
write_file($dir, 'reviews/r/guide.json', qq{[{"target": {"path": "g.txt"}, "commentary": "Look."}]});

my @all  = sort map { "breakdowns/$_.json" } values %blob;
my @gone = sort map { "breakdowns/$blob{$_}.json" } qw/b gone note/;

my ($exit, $out, $err) = cli($dir, 'unused-breakdowns');
is([$exit, $out, $err], [0, join('' => map { "$_\n" } @gone), ''], 'lists what no review uses');
ok(-f "$dir/reviews/$_", "$_ kept without --delete") for @all;

# A note anchored to a content the review does not show still uses it.
write_file($dir, 'reviews/r/notes/n1.json', qq{{"sentence": "Hmm.", "anchors": [{"path": "x", "blob": "$blob{note}"}]}});
@gone = sort map { "breakdowns/$blob{$_}.json" } qw/b gone/;
($exit, $out, $err) = cli($dir, 'unused-breakdowns');
is($out, join('' => map { "$_\n" } @gone), "a note's blob is used");

sub lines($prefix, @names) { join('' => map { "$prefix$_\n" } @names) }

# A broken review: one warning, nothing deleted, and nothing printed.
make_review($dir, 'old', base => 'main', head => 'no-such-branch');
write_file($dir, 'reviews/old/seen/ann.json', qq{{"reviewer": "Ann", "files": {"$blob{b}": 1}}});
@gone = ("breakdowns/$blob{gone}.json");
($exit, $out, $err) = cli($dir, 'unused-breakdowns');
is($out, lines('', @gone), "its viewed files are still used");
for my $mode (['--delete'], ['--dummy']) {
    ($exit, $out, $err) = cli($dir, 'unused-breakdowns', @$mode);
    is([$exit, $out], [0, ''], "@$mode: warnings do not fail, and nothing is deleted");
    like($err, qr/\Areview 'old' is broken \(Unknown revision 'no-such-branch'\), not pruning: fix it, or ask your agent to fix it\n\z/, "@$mode: one warning naming it");
}
ok(-f "$dir/reviews/$_", "$_ kept while a review is broken") for @gone;

# --force deletes anyway, keeping what the broken review names; --dummy only says so.
($exit, $out, $err) = cli($dir, qw/unused-breakdowns --dummy --force/);
is([$exit, $out], [0, lines('would delete ', @gone)], 'a forced dummy run');
ok(-f "$dir/reviews/$_", "$_ still there after --dummy") for @gone;
($exit, $out, $err) = cli($dir, qw/unused-breakdowns --delete --force/);
is([$exit, $out], [0, lines('deleted ', @gone)], 'forced');
ok(!-e "$dir/reviews/$_", "$_ deleted") for @gone;
ok(-f "$dir/reviews/breakdowns/$blob{b}.json", "the broken review's blob is kept");
ok(-f "$dir/reviews/breakdowns/notes.txt",     'other files are left alone');

# An empty range and a file that does not parse are broken too.
make_review($dir, 'old', base => $c2, head => $c2);
write_file($dir, 'reviews/r/notes/bad.json', '{');
($exit, $out, $err) = cli($dir, 'unused-breakdowns');
like($err, qr/^review 'old' is broken \(it covers no commits\)/m,           'an empty range');
like($err, qr/^review 'r' is broken \(notes\/bad\.json does not parse\)/m, 'a file that does not parse');

# A note's file counts at the head and the start, whatever blob it names.
unlink("$dir/reviews/r/notes/bad.json");
make_review($dir, 'old', base => $c1, head => $c2);
unlink("$dir/reviews/old/seen/ann.json");
write_file($dir, 'reviews/r/notes/n2.json', qq{{"sentence": "On b.", "anchors": [{"path": "b.txt", "blob": "$blob{note}"}]}});
($exit, $out, $err) = cli($dir, 'unused-breakdowns');
is([$exit, $out, $err], [0, '', ''], "a note's file is used");

# With nothing broken, --delete deletes.
unlink("$dir/reviews/r/notes/n2.json");
($exit, $out, $err) = cli($dir, qw/unused-breakdowns --dummy/);
is([$exit, $out, $err], [0, lines('would delete ', "breakdowns/$blob{b}.json"), ''], 'what it would delete');
ok(-f "$dir/reviews/breakdowns/$blob{b}.json", 'still there');
($exit, $out, $err) = cli($dir, qw/unused-breakdowns --delete/);
is([$exit, $out, $err], [0, lines('deleted ', "breakdowns/$blob{b}.json"), ''], 'deleted');
ok(!-e "$dir/reviews/breakdowns/$blob{b}.json", 'gone');

# When reviews/ is a worktree of its own, what is not committed there is kept.
{
    my $rdir = "$dir/reviews";
    run_git($rdir, qw/init -q -b reviews/);
    run_git($rdir, qw/config user.name Tester/);
    run_git($rdir, qw/config user.email tester@example.com/);
    my $committed = 'c0ffee00' x 5;
    my $changed   = 'c0ffee11' x 5;
    my $untracked = 'c0ffee22' x 5;
    write_file($rdir, "breakdowns/$_.json", "[]\n") for $committed, $changed;
    run_git($rdir, qw/add -A/);
    run_git($rdir, qw/commit -q -m Reviews/);
    write_file($rdir, "breakdowns/$changed.json",   "[1]\n");
    write_file($rdir, "breakdowns/$untracked.json", "[]\n");

    my @kept = map { "kept breakdowns/$_.json (not committed)\n" } $changed, $untracked;
    ($exit, $out, $err) = cli($dir, qw/unused-breakdowns --delete/);
    is([$exit, $out, $err], [0, join('' => "deleted breakdowns/$committed.json\n", @kept), ''], 'what is not committed is kept');
    ok(-f "$rdir/breakdowns/$_.json", "$_ kept") for $changed, $untracked;
    ok(!-e "$rdir/breakdowns/$committed.json", 'the committed one deleted');
}

($exit, $out, $err) = cli($dir, qw/unused-breakdowns extra/);
is($exit, 1, 'no arguments');
like($err, qr/Usage: review-helper unused-breakdowns/, 'gives the usage');

done_testing;
