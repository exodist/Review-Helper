# Test origin: AI
use v5.36;
use Test2::V0;

use Review::Helper::Util qw/json_encode/;
use Review::Helper::Diff qw/parse_diff/;

my $DIFF = <<'EOT';
diff --git a/lib/Foo.pm b/lib/Foo.pm
index 1111111..2222222 100644
--- a/lib/Foo.pm
+++ b/lib/Foo.pm
@@ -1,5 +1,5 @@ package Foo;
 line1
-old2
-old3
+new2
 line4
+new5
 line5
@@ -10 +10,2 @@ sub bar {
-old10
+new11
+new12
\ No newline at end of file
EOT

subtest parse_diff => sub {
    my $diff = parse_diff($DIFF);

    is($diff->{binary}, 0, "text diff");
    is(
        $diff->{hunks},
        [
            {
                old_start => 1, old_count => 5, new_start => 1, new_count => 5,
                lines     => [
                    {type => ' ', text => 'line1', old => 1,     new => 1},
                    {type => '-', text => 'old2',  old => 2,     new => undef},
                    {type => '-', text => 'old3',  old => 3,     new => undef},
                    {type => '+', text => 'new2',  old => undef, new => 2},
                    {type => ' ', text => 'line4', old => 4,     new => 3},
                    {type => '+', text => 'new5',  old => undef, new => 4},
                    {type => ' ', text => 'line5', old => 5,     new => 5},
                ],
            },
            {
                old_start => 10, old_count => 1, new_start => 10, new_count => 2,
                lines     => [
                    {type => '-', text => 'old10', old => 10,    new => undef},
                    {type => '+', text => 'new11', old => undef, new => 10},
                    {type => '+', text => 'new12', old => undef, new => 11},
                ],
            },
        ],
        "hunks and line numbers",
    );

    is(parse_diff("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n"), {binary => 1, hunks => []}, "binary");
    is(parse_diff(''),                                                                      {binary => 0, hunks => []}, "empty diff");

    my $blank = parse_diff("@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n");
    is($blank->{hunks}->[0]->{lines}->[1], {type => ' ', text => '', old => 2, new => 2}, "stripped blank context line");

    my $dashes = parse_diff("@@ -1,2 +1,2 @@\n--- x\n+++ y\n");
    is([map { $_->{type} } @{$dashes->{hunks}->[0]->{lines}}], ['-', '+'], "lines that look like headers inside a hunk are content");

    like(dies { parse_diff("@@ -1 +1 @@\n?x\n") }, qr/Malformed diff/, "bad hunk line");
};

subtest trailing_blank_context => sub {
    # Under diff.suppressBlankEmpty git prints a blank context line as an
    # empty line, which at the end of the text must still be read.
    my $diff  = parse_diff("@@ -1,4 +1,4 @@\n a\n b\n-c\n+C\n\n");
    my $lines = $diff->{hunks}[0]{lines};
    is(scalar(@$lines), 5,                                             'every line of the hunk');
    is($lines->[-1],    {type => ' ', text => '', old => 4, new => 4}, 'the blank last line is context');
};

subtest json_numbers => sub {
    my $hunks = parse_diff($DIFF)->{hunks};
    unlike(json_encode($hunks), qr/"(?:old_start|old_count|new_start|new_count|old|new)":"/, 'hunk starts, counts and line numbers encode as JSON numbers');
};

done_testing;
