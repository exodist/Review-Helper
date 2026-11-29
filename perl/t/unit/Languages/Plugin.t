# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestRepo qw/write_file/;

use Review::Helper::Languages::Plugin;

my $CLASS = 'Review::Helper::Languages::Plugin';
my %HLJS  = (perl => 1, bash => 1);

sub manifest($name) { qq/{"format":1,"name":"$name","title":"\U$name\E"}/ }

# A plugin directory with these files, read.
sub plugin($dir, %files) {
    my $root = tempdir(CLEANUP => 1);
    write_file($root, "$dir/$_", $files{$_}) for grep { defined $files{$_} } keys %files;
    return $CLASS->read(name => $dir, set => 'user', dir => "$root/$dir", hljs => \%HLJS);
}

subtest read => sub {
    my $plugin = plugin('perl', 'files.json' => '{"extensions":[".pm",".PM",".pl"],"names":["cpanfile"],"interpreters":["perl"]}', 'language.json' => manifest('perl'));
    ok($plugin->loadable, 'it loads');
    is([$plugin->name, $plugin->set, $plugin->title],       ['perl', 'user', 'PERL'],                       'its name, set and title');
    is([map { $CLASS->claim_text($_) } @{$plugin->claims}], ['.pm', '.pl', 'cpanfile', '#!perl'],           'its claims, each once, in order');
    is($plugin->manifest,                                   {format => 1, name => 'perl', title => 'PERL'}, 'its manifest as written');
    is($plugin->render_timeout,                             10,                                             'a render timeout of 10 seconds by default');

    is($CLASS->claim_key(extensions => '.PM'),      $CLASS->claim_key(extensions => '.pm'),      'extensions compare without regard to case');
    is($CLASS->claim_key(names      => 'Makefile'), $CLASS->claim_key(names      => 'makefile'), 'names too');
    isnt($CLASS->claim_key(interpreters => 'Perl'), $CLASS->claim_key(interpreters => 'perl'), 'interpreters exactly');
};

subtest load_errors => sub {
    my $m     = sub ($extra) { qq/{"format":1,"name":"a","title":"A",$extra}/ };
    my @cases = (
        ['missing files',            a    => undef,                     manifest('a'),                                              {},                                 ['files.json is missing']],
        ['missing manifest',         a    => '{}',                      undef,                                                      {},                                 ['language.json is missing']],
        ['not JSON',                 a    => '{',                       '[]',                                                       {},                                 ['language.json does not parse as a JSON object', 'files.json does not parse as a JSON object']],
        ['core kind',                text => '{}',                      manifest('text'),                                           {},                                 ["'text' is a core kind"]],
        ['bad name',                 Perl => '{}',                      manifest('Perl'),                                           {},                                 ["'Perl' is not a plugin name"]],
        ["name not the directory's", a    => '{}',                      manifest('b'),                                              {},                                 ["language.json's name is not the directory's name, 'a'"]],
        ['no format, no title',      a    => '{}',                      '{"name":"a"}',                                             {},                                 ['language.json has no format', 'language.json has no title']],
        ['another format',           a    => '{}',                      '{"format":2,"name":"a","title":"A"}',                      {},                                 ["language.json's format is not one this backend loads (1)"]],
        ['highlighter both',         a    => '{}',                      $m->('"highlighter":{"hljs":"perl","grammar":"g.js"}'),     {},                                 ['highlighter must name one of hljs and grammar']],
        ['grammar not js',           a    => '{}',                      $m->('"highlighter":{"grammar":"g.txt"}'),                  {},                                 ["highlighter's grammar must name a .js or .json file"]],
        ['grammar missing',          a    => '{}',                      $m->('"highlighter":{"grammar":"g.js"}'),                   {},                                 ["highlighter.grammar: 'g.js' is missing"]],
        ['page outside',             a    => '{}',                      $m->('"page":"../x.js"'),                                   {},                                 ["page: '../x.js' is not a relative path in the plugin"]],
        ['page absolute',            a    => '{}',                      $m->('"page":"/x.js"'),                                     {},                                 ["page: '/x.js' is not a relative path in the plugin"]],
        ['page not a string',        a    => '{}',                      $m->('"page":[]'),                                          {},                                 ['page must name a file in the plugin']],
        ['drafter missing',          a    => '{}',                      $m->('"drafter":"d.pl"'),                                   {},                                 ["drafter: 'd.pl' is missing"]],
        ['render no command',        a    => '{}',                      $m->('"render":{"command":[]}'),                            {},                                 ['render: command must be a list of strings']],
        ['render file missing',      a    => '{}',                      $m->('"render":{"command":["./r"]}'),                       {},                                 ["render: 'r' is missing"]],
        ['render bad timeout',       a    => '{}',                      $m->('"render":{"command":["x"],"timeout":0}'),             {},                                 ['render: timeout must be a whole number of seconds from 1 to 60']],
        ['depends not a list',       a    => '{}',                      $m->('"depends":"b"'),                                      {},                                 ['depends must be a list of plugin names']],
        ['claims not a list',        a    => '{"extensions":".a"}',     manifest('a'),                                              {},                                 ["files.json's extensions must be a list of non-empty strings"]],
        ['empty name',               a    => '{"names":[""]}',          manifest('a'),                                              {},                                 ["files.json's names must be a list of non-empty strings"]],
        ['extension without a dot',  a    => '{"extensions":["a"]}',    manifest('a'),                                              {},                                 ["files.json: extension 'a' does not start with '.'"]],
        ['image extension',          a    => '{"extensions":[".PNG"]}', manifest('a'),                                              {},                                 ['files.json claims .PNG, an image extension (images are core)']],
        ['files present',            a    => '{}',                      $m->('"page":"p.js","highlighter":{"grammar":"g/g.json"}'), {'p.js' => '', 'g/g.json' => '{}'}, []],
    );
    for my $case (@cases) {
        my ($what, $dir, $files, $manifest, $extra, $want) = @$case;
        my $plugin = plugin($dir, 'files.json' => $files, 'language.json' => $manifest, %$extra);
        is($plugin->errors,   $want,          $what);
        is($plugin->loadable, @$want ? 0 : 1, "$what: " . (@$want ? 'not loaded' : 'loaded'));
    }
};

subtest problems => sub {
    my $plugin = plugin('a', 'files.json' => '{}', 'language.json' => '{"format":1,"name":"a","title":"A","highlighter":{"hljs":"cobol"},"render":{"command":["true"],"timeout":90}}');
    ok($plugin->loadable, 'loads');
    is(
        $plugin->problems,
        ["highlighter hljs 'cobol' is not a language the page ships; its files are plain", 'render: timeout 90 is above 60; 60 is used'],
        'an unknown highlighter and a timeout above 60 are problems, not load errors',
    );
    is($plugin->render_timeout, 60, 'the timeout used');
};

subtest serves => sub {
    my $plugin = plugin(
        'a',
        'files.json'    => '{}',
        'language.json' => '{"format":1,"name":"a","title":"A","page":"js/page.js","highlighter":{"grammar":"g.json"},"drafter":"d.pl"}',
        'js/page.js'    => '', 'g.json' => '{}', 'd.pl' => '',
    );
    is($plugin->serves('js/page.js'),    'text/javascript; charset=utf-8',  'the page module');
    is($plugin->serves('g.json'),        'application/json; charset=utf-8', 'a JSON grammar');
    is($plugin->serves('d.pl'),          undef,                             'not the drafter');
    is($plugin->serves('language.json'), undef,                             'nor the manifest');
};

subtest kept => sub {
    my $plugin = plugin('a', 'files.json' => '{"extensions":[".a"],"interpreters":["a"]}', 'language.json' => manifest('a'));
    $plugin->set_kept([$plugin->claims->[1]]);
    is($plugin->kept_files, {interpreters => ['a']}, 'kept claims in the shape of files.json, with only the types it has');
};

subtest content_hash => sub {
    my $root = tempdir(CLEANUP => 1);
    write_file($root, 'x/language.json', '{"format":1,"name":"x","title":"X"}');
    write_file($root, 'x/files.json',    '{}');
    write_file($root, 'x/bin/run',       'hi');
    chmod(0755, "$root/x/bin/run")             or die $!;
    symlink('files.json', "$root/x/link.json") or die $!;
    mkdir("$root/elsewhere")                   or die $!;
    symlink('../elsewhere', "$root/x/dir")     or die $!;
    my $plugin = Review::Helper::Languages::Plugin->read(name => 'x', set => 'user', dir => "$root/x");
    my $want   = Review::Helper::Languages::Plugin->hash_files([
        {path => 'language.json', executable => 0, content => '{"format":1,"name":"x","title":"X"}'},
        {path => 'files.json',    executable => 0, content => '{}'},
        {path => 'bin/run',       executable => 1, content => 'hi'},
        {path => 'link.json',     executable => 0, content => '{}'},                                    # a link to a file counts as the file
    ]);
    is($plugin->content_hash, $want, 'every file under its directory, its mode from the file system; a link to a directory not followed');

    my $repo = Review::Helper::Languages::Plugin->new(name => 'r', set => 'repository', dir => "$root/x");
    is($repo->content_hash, undef, 'a repository plugin\'s is the one it was made with');
};

subtest data_only => sub {
    my $root = tempdir(CLEANUP => 1);
    write_file($root, 'r/language.json', '{"format":1,"name":"r","title":"R","page":"missing.js","render":{"command":["./nope"]},"drafter":"d","breakdowns":"b.md","highlighter":{"grammar":"g.js"}}');
    write_file($root, 'r/files.json',    '{}');
    my $data = Review::Helper::Languages::Plugin->read(name => 'r', set => 'repository', dir => "$root/r", data_only => 1);
    is($data->errors,                  [],                      'the runnable parts are not checked');
    is([sort keys %{$data->manifest}], [qw/format name title/], 'nor kept');
    ok($data->has_runnable, 'it has runnable parts');
    my $full = Review::Helper::Languages::Plugin->read(name => 'r', set => 'repository', dir => "$root/r");
    ok(scalar(@{$full->errors}) > 0, 'read with them, they are checked');

    write_file($root, 'j/language.json', '{"format":1,"name":"j","title":"J","highlighter":{"grammar":"g.json"}}');
    write_file($root, 'j/files.json',    '{}');
    write_file($root, 'j/g.json',        '{}');
    my $json = Review::Helper::Languages::Plugin->read(name => 'j', set => 'repository', dir => "$root/j", data_only => 1);
    is($json->manifest->{highlighter}, {grammar => 'g.json'}, 'a JSON grammar is a data part');
    ok(!$json->has_runnable, 'and no runnable part');
};

done_testing;
