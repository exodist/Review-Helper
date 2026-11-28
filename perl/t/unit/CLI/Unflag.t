# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo commit_file make_review/;
use TestCLI qw/cli/;
use Review::Helper::Store;
use Review::Helper::VCS;

my $dir   = make_repo();
my $c1    = commit_file($dir, 'Start', 'a.txt' => "one\n");
my $store = Review::Helper::Store->find(Review::Helper::VCS->detect($dir), make_review($dir, 'r', head => $c1));
my $flag  = $store->add_note(color => 'yellow', sentence => 'Hmm.');
$store->add_comment(author => 'Ann', body => 'Why?', anchor => {note => $flag});

my ($exit, $out, $err) = cli($dir, qw/unflag r/, $flag, qw/--author Claude --reason/, 'Ann agreed.');
is([$exit, $out, $err],                     [0, "unflagged, 1 thread(s) archived\n", ''], 'unflagged');
is($store->note($flag)->{resolved}{reason}, 'Ann agreed.',                                'with its reason');

($exit, $out, $err) = cli($dir, qw/unflag r/, $flag, '--reason', 'x');
is($exit, 1, 'not twice');
like($err, qr/is not a flag/, 'says why');

($exit, $out, $err) = cli($dir, qw/unflag r/, $flag);
like($err, qr/--reason is required/, 'needs a reason');

my $flag2 = $store->add_note(color => 'red', sentence => 'Again.');
$store->add_comment(author => 'Ann', body => "On $_.", anchor => {note => $flag2}) for 1 .. 2;
($exit, $out, $err) = cli($dir, qw/unflag r/, $flag2, qw/--reason Done./);
is([$exit, $out, $err], [0, "unflagged, 2 thread(s) archived\n", ''], 'the count of threads archived');

done_testing;
