# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestCLI qw/cli/;
use TestRepo qw/write_file/;

my $config = tempdir(CLEANUP => 1);
my $user   = "$config/review-helper/languages";
write_file($user, 'perl/files.json',    '{"extensions":[".pm"]}');
write_file($user, 'perl/language.json', '{"format":1,"name":"perl","title":"My Perl"}');
local $ENV{XDG_CONFIG_HOME} = $config;

my $dir = tempdir(CLEANUP => 1);

my ($exit, $out, $err) = cli($dir, 'languages');
is([$exit, $err], [0, ''], 'languages succeeds');
like($out, qr/^perl user My Perl\n  claims: \.pm\n  replaces: perl shipped\nperl shipped Perl\n/m, 'a user plugin replacing a shipped one');
like($out, qr/^css shipped CSS\n  claims: \.css\n/m,                                               'a shipped plugin');

($exit, $out, $err) = cli($dir, 'languages', 'path', 'perl');
is([$exit, $out, $err], [0, "$user/perl\n", ''], 'path prints a loaded plugin\'s directory');
($exit, $out, $err) = cli($dir, 'languages', 'path', 'css');
is($exit, 0, 'path of a shipped plugin');
chomp $out;
ok(-f "$out/language.json", 'its directory holds it');

($exit, $out, $err) = cli($dir, 'languages', 'path', 'nope');
is([$exit, $out, $err], [1, '', "review-helper languages: No language plugin 'nope' is loaded\n"], 'a name no loaded plugin has');

for my $args (['path'], ['review'], ['path', 'a', 'b']) {
    ($exit, $out, $err) = cli($dir, 'languages', @$args);
    is([$exit, $err], [1, "review-helper languages: Usage: review-helper languages | review-helper languages path NAME\n"], "'languages @$args' fails with usage");
}

done_testing;
