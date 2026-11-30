# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestCLI qw/cli/;
use TestRepo qw/make_repo run_git write_file commit_file make_review/;

use Review::Helper::CLI::Languages;
use Review::Helper::Util qw/json_decode/;

my $USAGE = Review::Helper::CLI::Languages->usage;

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

for my $args (['path'], ['a', 'b'], ['path', 'a', 'b', 'c']) {
    ($exit, $out, $err) = cli($dir, 'languages', @$args);
    is([$exit, $err], [1, "review-helper languages: Usage: $USAGE\n"], "'languages @$args' fails with usage");
}

for my $case (
    [['--hash', 'h'],                                      '--hash and --use are for languages trust and languages choose'],
    [['trust', 'x', '--use', 'repository', '--hash', 'h'], '--use is for languages choose'],
    [['trust', 'x'],                                       '--hash is required'],
    [['trust', 'x', '--hash', 'h', '--repo-languages'],    '--repo-languages is not for languages trust and languages choose'],
    [['choose', 'x', '--hash', 'h', '--use', 'mine'],      '--use must be repository or installed'],
    [['trust', 'x', '--hash', 'h'],                        "No trusted revision to read the repository's plugins from: give a REVIEW that has a base, or --repo-languages-rev R"],
    )
{
    my ($args, $msg) = @$case;
    ($exit, $out, $err) = cli($dir, 'languages', @$args);
    is([$exit, $out, $err], [1, '', "review-helper languages: $msg\n"], "'languages @$args' fails");
}
ok(!-e "$config/review-helper/trusted.json", 'errors write nothing');

subtest review_helper_languages => sub {
    my $team = tempdir(CLEANUP => 1);
    write_file($team, 'team/files.json',    '{"extensions":[".team"]}');
    write_file($team, 'team/language.json', '{"format":1,"name":"team","title":"Team"}');
    local $ENV{REVIEW_HELPER_LANGUAGES} = ":$team:";
    ($exit, $out, $err) = cli($dir, 'languages');
    like($out, qr/^team user Team\n  claims: \.team\n/m, 'a directory REVIEW_HELPER_LANGUAGES lists is in the user set');
};

subtest repository => sub {
    local $ENV{XDG_CONFIG_HOME} = tempdir(CLEANUP => 1);
    local $ENV{XDG_CACHE_HOME}  = tempdir(CLEANUP => 1);
    my $record = "$ENV{XDG_CONFIG_HOME}/review-helper/trusted.json";
    my $repo   = make_repo();
    commit_file(
        $repo, 'base',
        '.review-helper/languages/rx/language.json' => '{"format":1,"name":"rx","title":"Rx","page":"page.js"}',
        '.review-helper/languages/rx/files.json'    => '{"extensions":[".rx",".sh"]}',
        '.review-helper/languages/rx/page.js'       => "export const pageApi = 1;\n",
    );
    run_git($repo, qw/checkout -q -b topic/);
    commit_file($repo, 'topic', 'a.rx' => "x\n");
    make_review($repo, 'r', title => 'R', base => 'main', head => 'topic');

    ($exit, $out, $err) = cli($repo, 'languages', 'r');
    my ($block) = $out           =~ m/^rx repository Rx\n((?:  .*\n)*)/m;
    my ($hash)  = ($block // '') =~ m/hash: (\S+)/;
    like($block, qr/\A  hash: \Q$hash\E\n  trust: untrusted\n  runs: no\n  against: shell shipped sha256:[0-9a-f]{64} \.sh\n  choice: pending\n\z/, 'rx: untrusted, its choice pending');

    for my $case (
        [['trust', 'rx',   '--hash', 'sha256:0', 'r'], 1, '', qr/has content hash \Q$hash\E/],
        [['trust', 'nope', '--hash', $hash,      'r'], 1, '', qr/No repository plugin 'nope'/],
        [['path', 'rx', 'r', '--repo-languages'],                                                 1, '', qr/No language plugin 'rx' is loaded/],
        [['trust', 'rx', '--hash', $hash, 'r'],                                                   0, "trusted rx $hash\n"],
        [['choose', 'rx', '--use', 'repository', '--hash', $hash, 'r'],                           0, "chose repository for rx $hash\n"],
        [['choose', 'rx', '--use', 'installed', '--hash', $hash, '--repo-languages-rev', 'main'], 0, "chose installed for rx $hash\n"],
        )
    {
        my ($args, $want_exit, $want_out, $want_err) = @$case;
        ($exit, $out, $err) = cli($repo, 'languages', @$args);
        is([$exit, $out], [$want_exit, $want_out], "languages @$args");
        like($err, $want_err // qr/\A\z/, '... its errors');
    }

    ($exit, $out, $err) = cli($repo, 'languages', 'r', '--repo-languages');
    like($out, qr/^rx repository Rx\n  hash: \Q$hash\E\n  trust: trusted\n  runs: no\n.*\n  choice: installed\n/m, 'installed chosen: not run');
    cli($repo, 'languages', 'choose', 'rx', '--use', 'repository', '--hash', $hash, 'r');
    ($exit, $out, $err) = cli($repo, 'languages', 'r', '--repo-languages');
    like($out, qr/^rx repository Rx\n  claims: \.rx \.sh\n  hash: \Q$hash\E\n  trust: trusted\n  runs: yes\n/m, 'repository chosen and trusted: it runs');
    ($exit, $out, $err) = cli($repo, 'languages', 'path', 'rx', 'r', '--repo-languages');
    like($out, qr{/rx\n\z}, 'its directory');
    ok(-f "${\ substr($out, 0, -1)}/page.js", 'holding its files');

    open(my $fh, '<:raw', $record) or die $!;
    my $data = json_decode(join '' => <$fh>);
    is(scalar(@{$data->{choices}}), 1, 'one choice for the plugin and hash');
    is(scalar(@{$data->{trusted}}), 1, 'one trust entry');
};

done_testing;
