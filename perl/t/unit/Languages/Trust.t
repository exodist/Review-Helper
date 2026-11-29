# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestRepo qw/write_file/;

use Review::Helper::Languages::Trust;
use Review::Helper::Util qw/json_decode/;

my $CLASS = 'Review::Helper::Languages::Trust';

sub slurp($file) {
    open(my $fh, '<:raw', $file) or die "$file: $!";
    return join '' => <$fh>;
}

subtest default_file => sub {
    for my $case (
        ['/x',       '/h',  '/x/review-helper/trusted.json'],
        ['relative', '/h',  '/h/.config/review-helper/trusted.json'],
        [undef,      '/h',  '/h/.config/review-helper/trusted.json'],
        [undef,      undef, undef],
        )
    {
        my ($xdg, $home, $want) = @$case;
        local $ENV{XDG_CONFIG_HOME} = $xdg;
        local $ENV{HOME}            = $home;
        is($CLASS->default_file, $want, 'XDG_CONFIG_HOME=' . ($xdg // 'unset') . ' HOME=' . ($home // 'unset'));
    }
};

subtest read => sub {
    my $dir = tempdir(CLEANUP => 1);
    is($CLASS->read("$dir/missing.json")->data, {}, 'a missing file is an empty record');
    for my $case (['{ not', qr/does not parse/], ['[]', qr/does not parse/], ['{"trusted":{}}', qr/its trusted is not a list/], ['{"choices":1}', qr/its choices is not a list/]) {
        my ($content, $error) = @$case;
        write_file($dir, 'bad.json', $content);
        like(dies { $CLASS->read("$dir/bad.json") }, $error, "'$content' is an error");
    }
};

subtest matches => sub {
    my $dir = tempdir(CLEANUP => 1);
    write_file($dir, 'trusted.json', <<'JSON');
{"trusted":[{"repository":["r1","r2"],"plugin":"p","hash":"h","time":1},{"x":1},{"repository":"r1"}],
 "choices":[
   {"repository":["r1"],"plugin":"p","hash":"h","installed":[{"plugin":"a","set":"shipped","hash":"ha"},{"plugin":"b","set":"user","hash":"hb"}],"use":"repository","time":1},
   {"repository":["r1"],"plugin":"q","hash":"h","installed":[{"plugin":"a","set":"shipped","hash":"ha"}],"use":"maybe","time":1}]}
JSON
    my $trust = $CLASS->read("$dir/trusted.json");
    ok($trust->trusts(['r1', 'r2'],  'p', 'h'),  'an entry for the repository, plugin and hash');
    ok(!$trust->trusts(['r1'],       'p', 'h'),  'another repository');
    ok(!$trust->trusts(['r1', 'r2'], 'p', 'h2'), 'another hash');
    ok(!$trust->trusts(['r1', 'r2'], 'q', 'h'),  'another plugin');

    my %a = (plugin => 'a', set => 'shipped', hash => 'ha');
    my %b = (plugin => 'b', set => 'user',    hash => 'hb');
    is($trust->choice(['r1'], 'p', 'h', [\%a, \%b]),                                               'repository', 'the same installed plugins');
    is($trust->choice(['r1'], 'p', 'h', [\%b, \%a]),                                               'repository', 'in another order');
    is($trust->choice(['r1'], 'p', 'h', [\%a]),                                                    undef,        'one fewer');
    is($trust->choice(['r1'], 'p', 'h', [\%a, \%b, {plugin => 'c', set => 'user', hash => 'hc'}]), undef,        'another joining');
    is($trust->choice(['r1'], 'p', 'h', [\%a, {%b, hash => 'new'}]),                               undef,        'a changed hash');
    is($trust->choice(['r1'], 'p', 'h', [\%a, {%b, set => 'shipped'}]),                            undef,        'another set');
    is($trust->choice(['r1'], 'q', 'h', [\%a]),                                                    undef,        'an answer that is neither');
};

subtest writes => sub {
    my $dir  = tempdir(CLEANUP => 1);
    my $file = "$dir/sub/trusted.json";
    $CLASS->read($file)->add_trust(['r'], 'p', 'h');
    my $data = json_decode(slurp($file));
    is($data,                   {format => 1, trusted => [{repository => ['r'], plugin => 'p', hash => 'h', time => match qr/\A\d+\z/}]}, 'a new record');
    is((stat $file)[2] & 07777, 0644,                                                                                                     'readable by all');

    write_file($dir, 'sub/trusted.json', <<'JSON');
{"format":1,"x_mine":{"a":[1]},
 "trusted":[{"x_odd":true},{"repository":["r"],"plugin":"p","hash":"h","time":1}],
 "choices":[{"repository":["r"],"plugin":"p","hash":"h","installed":[],"use":"installed","time":1},
            {"repository":["r"],"plugin":"p","hash":"other","installed":[],"use":"installed","time":1}]}
JSON
    $CLASS->read($file)->add_trust(['r'], 'p', 'h');
    $CLASS->read($file)->add_choice(['r'], 'p', 'h', [{plugin => 'perl', set => 'shipped', hash => 'hp'}], 'repository');
    $data = json_decode(slurp($file));
    is($data->{x_mine},  {a => [1]},                                                                                     'a field it does not know is kept');
    is($data->{trusted}, [{x_odd => T()}, {repository => ['r'], plugin => 'p', hash => 'h', time => match qr/\A\d+\z/}], 'an entry it does not know is kept; the same plugin and hash replaced');
    isnt($data->{trusted}[1]{time}, 1, 'with the time now');
    is([map { $_->{hash} } @{$data->{choices}}], ['other', 'h'],                                       'a choice for the same plugin and hash replaced');
    is($data->{choices}[1]{installed},           [{plugin => 'perl', set => 'shipped', hash => 'hp'}], 'naming the installed plugins');
    opendir(my $dh, "$dir/sub") or die $!;
    is([sort grep { !m/\A\.\.?\z/ } readdir $dh], ['trusted.json'], 'no temporary file left');

    like(dies { $CLASS->read($file)->add_choice(['r'], 'p', 'h', [], 'mine') }, qr/'mine' is not repository or installed/, 'another answer');
    like(dies { $CLASS->new(file => undef)->add_trust(['r'], 'p', 'h') },       qr/No place for the trust record/,         'no file');
};

done_testing;
