# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo commit_file make_review write_file/;
use TestCLI qw/cli/;

my $dir = make_repo();
my $c1  = commit_file($dir, 'Start', 'a.txt' => "one\n");
make_review($dir, 'r', head => $c1);

my ($exit, $out, $err) = cli($dir, qw/check r/);
is([$exit, $out, $err], [0, "ok\n1 changed text file contents, 1 of which has no breakdown (not needed, or not written yet)\n", ''], 'a clean review, and how much has no breakdown');

write_file($dir, 'reviews/r/notes/n1.json', '{"sentence":""}');
write_file($dir, 'reviews/r/notes/n2.json', '{');
($exit, $out, $err) = cli($dir, qw/check r/);
is($exit, 1, 'problems fail');
is(
    $err,
    "review-helper check: notes/n1.json: 'sentence' must be a non-empty string\nnotes/n2.json: is not valid JSON\n2 problem(s) in $dir/reviews/r\n",
    'every problem, one per line',
);

done_testing;
