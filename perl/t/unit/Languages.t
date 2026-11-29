# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Spec();
use File::Temp qw/tempdir/;
use TestRepo qw/write_file/;

use Review::Helper::Languages;
use Review::Helper::Util qw/json_encode/;

my $CLASS = 'Review::Helper::Languages';
my %HLJS  = (perl => 1, bash => 1);

sub manifest($name) { qq/{"format":1,"name":"$name","title":"\U$name\E"}/ }

# A set directory holding plugins: name => [files.json, language.json, %other files].
sub set_dir(%plugins) {
    my $root = tempdir(CLEANUP => 1);
    for my $name (keys %plugins) {
        my ($files, $manifest, %other) = @{$plugins{$name}};
        write_file($root, "$name/files.json",    $files)    if defined $files;
        write_file($root, "$name/language.json", $manifest) if defined $manifest;
        write_file($root, "$name/$_",            $other{$_}) for keys %other;
    }
    return $root;
}

my $shipped = $CLASS->new(user_dirs => []);

subtest kind_for => sub {
    my %by_path = (
        'lib/Foo.pm'        => 'perl',
        't/unit/Foo.t'      => 'perl',
        'Makefile.PL'       => 'perl',
        'app.mjs'           => 'javascript',
        'ui/App.tsx'        => 'typescript',
        'bin/setup.sh'      => 'shell',
        '.zshrc'            => 'shell',
        '.bash_profile'     => 'shell',
        'conf.YAML'         => 'yaml',
        'setup.cfg'         => 'ini',
        'Cargo.toml'        => 'toml',
        'src/main.rs'       => 'rust',
        'src/a.h'           => 'c',
        'src/a.hpp'         => 'cpp',
        'pom.xml'           => 'xml',
        'index.htm'         => 'html',
        'rules.mk'          => 'makefile',
        'sub/Makefile'      => 'makefile',
        'GNUmakefile'       => 'makefile',
        'makefile'          => 'makefile',
        'docker/Dockerfile' => 'dockerfile',
        'fix.patch'         => 'diff',
        'README.md'         => 'markdown',
        'main.go'           => 'go',
        'img/logo.PNG'      => 'image',
        'a.svg'             => 'text',
        'README'            => 'text',
        'x.'                => 'text',
        'a.dir/README'      => 'text',
    );
    is($shipped->kind_for($_), $by_path{$_}, "$_ is $by_path{$_}") for sort keys %by_path;

    my %by_line = (
        "#!/usr/bin/env perl\n"       => 'perl',
        "#!/usr/bin/perl -w\n"        => 'perl',
        "#!/usr/bin/perl5.36\n"       => 'perl',
        "#!/bin/sh\n"                 => 'shell',
        "#! /bin/bash -e\n"           => 'shell',
        "#!/bin/dash"                 => 'shell',
        "#!/usr/bin/env node\n"       => 'javascript',
        "#!/usr/bin/python3.12\n"     => 'python',
        "#!/usr/bin/env -S ruby -w\n" => 'ruby',
        "#!/usr/bin/env FOO=1 perl\n" => 'perl',
        "#!/usr/bin/awk -f\n"         => 'text',
        "#!/usr/bin/env\n"            => 'text',
        "#!/usr/bin/Perl\n"           => 'text',
        "# not a shebang: /bin/sh\n"  => 'text',
        "#!/usr/bin/perl\n\0binary"   => 'text',
    );
    is($shipped->kind_for('bin/tool', $_),                $by_line{$_}, "'$_' gives $by_line{$_}") for sort keys %by_line;
    is($shipped->kind_for('bin/tool'),                    'text',       'no content reads no #! line');
    is($shipped->kind_for('bin/tool.cgi', "#!/bin/sh\n"), 'shell',      'an unknown extension still reads the #! line');
    is($shipped->kind_for('lib/a.js', "#!/bin/sh\n"),     'javascript', 'a known extension wins over the #! line');
    is($shipped->path_kind('bin/tool'),                   undef,        'a path that settles nothing');
};

subtest longest_extension => sub {
    my $dir = set_dir(
        ts  => ['{"extensions":[".ts"]}',                      manifest('ts')],
        dts => ['{"extensions":[".d.ts"],"names":["foo.ts"]}', manifest('dts')],
    );
    my $languages = $CLASS->new(shipped_dir => $dir, user_dirs => [], hljs => \%HLJS);
    my %want      = ('a.ts' => 'ts', 'a.d.ts' => 'dts', 'A.D.TS' => 'dts', 'x/foo.ts' => 'dts', '.d.ts' => 'dts', 'a.d.tsx' => 'text');
    is($languages->kind_for($_), $want{$_}, "$_ is $want{$_}") for sort keys %want;
};

subtest combining => sub {
    my $ship = set_dir(
        perl  => ['{"extensions":[".pm",".pl"],"interpreters":["perl"]}', manifest('perl')],
        shell => ['{"extensions":[".sh",".bash"],"interpreters":["sh"]}', manifest('shell')],
        one   => ['{"extensions":[".x"]}',                                manifest('one')],
        two   => ['{"extensions":[".X",".y"]}',                           manifest('two')],
        ts    => ['{"extensions":[".ts"]}',                               '{"format":1,"name":"ts","title":"TS","depends":["js"]}'],
        tsx   => ['{"extensions":[".tsx"]}',                              '{"format":1,"name":"tsx","title":"TSX","depends":["ts"]}'],
    );
    my $user = set_dir(
        perl       => ['{"extensions":[".pm"]}',        manifest('perl')],
        'sh-extra' => ['{"extensions":[".sh",".zsh"]}', manifest('sh-extra')],
        broken     => ['{"extensions":[".b"]}',         '{"format":2,"name":"broken","title":"B"}'],
    );
    write_file($user, '.git/HEAD', 'ref');
    write_file($user, 'README',    'not a plugin');

    my $languages = $CLASS->new(shipped_dir => $ship, user_dirs => [$user], hljs => \%HLJS);
    my %kinds     = (
        'a.pm' => 'perl', 'a.pl' => 'text', 'a.sh' => 'sh-extra', 'a.zsh' => 'sh-extra', 'a.bash' => 'shell',
        'a.x'  => 'text', 'a.y'  => 'two',  'a.ts' => 'text',     'a.tsx' => 'text',     'a.b'    => 'text',
    );
    is($languages->kind_for($_),                              $kinds{$_}, "$_ is $kinds{$_}") for sort keys %kinds;
    is($languages->kind_for('bin/tool', "#!/usr/bin/perl\n"), 'text',     'a user plugin replaces a shipped one whole, its interpreter too');
    my $perl = $languages->plugin('perl');
    is([$perl->set, $perl->replaces->set], ['user', 'shipped'], "the user's perl is loaded, replacing the shipped one");

    is($languages->listing, <<"EOT", 'the listing');
broken user B
  problem: language.json's format is not one this backend loads (1)
one shipped ONE
  conflict: .x also claimed by two
perl user PERL
  claims: .pm
  replaces: perl shipped
perl shipped PERL
sh-extra user SH-EXTRA
  claims: .sh .zsh
shell shipped SHELL
  claims: .bash #!sh
ts shipped TS
  problem: depends on 'js', which is not loaded
tsx shipped TSX
  problem: depends on 'ts', which is not loaded
two shipped TWO
  claims: .y
  conflict: .X also claimed by one
EOT
    is(
        $languages->problems,
        [
            "broken (user): language.json's format is not one this backend loads (1)",
            'one (shipped): claims .x, which two claims too',
            "ts (shipped): depends on 'js', which is not loaded",
            "tsx (shipped): depends on 'ts', which is not loaded",
        ],
        'the problems, each conflict once',
    );
};

subtest same_name_twice_in_the_user_set => sub {
    my $ship      = set_dir(perl => ['{"extensions":[".pm"]}', manifest('perl')]);
    my $one       = set_dir(perl => ['{"extensions":[".pm"]}', manifest('perl')]);
    my $two       = set_dir(perl => ['{"extensions":[".pl"]}', manifest('perl')]);
    my $languages = $CLASS->new(shipped_dir => $ship, user_dirs => [$one, $two], hljs => \%HLJS);
    is($languages->plugin('perl')->set, 'shipped', 'the shipped plugin is used');
    my ($first, $second) = sort { $a cmp $b } "$one/perl", "$two/perl";
    is($languages->listing, "perl user PERL\n  conflict: also in $second\nperl user PERL\n  conflict: also in $first\nperl shipped PERL\n  claims: .pm\n", 'both reported, neither loaded');
};

subtest render_status => sub {
    my $m   = sub ($name, $render) { qq/{"format":1,"name":"$name","title":"T","render":$render}/ };
    my $dir = set_dir(
        ok    => ['{}', $m->(ok => '{"command":["./r"]}'), r => qq{#!/bin/sh\n[ "\$1" = check ] && [ "\$REVIEW_HELPER_RENDER_PROTOCOL" = 1 ] && [ -f "\$REVIEW_HELPER_PLUGIN/files.json" ] && [ -f files.json ]\n}],
        fails => ['{}', $m->(fails => '{"command":["./r"]}'), r => "#!/bin/sh\necho 'no Pod::Simple::XHTML' >&2\nexit 3\n"],
        slow  => ['{}', $m->(slow => '{"command":["./r"],"timeout":1}'), r => "#!/bin/sh\nexec sleep 5\n"],
        notx  => ['{}', $m->(notx => '{"command":["./r"]}'), r => "#!/bin/sh\n"],
        needs => ['{}', $m->(needs => '{"command":["sh"],"requires":["no-such-program-here"]}')],
        none  => ['{}', $m->(none  => '{"command":["no-such-program-here"]}')],
        plain => ['{}', '{"format":1,"name":"plain","title":"P"}'],
    );
    chmod(0755, "$dir/$_/r") for qw/ok fails slow/;
    my $languages = $CLASS->new(shipped_dir => $dir, user_dirs => [], hljs => \%HLJS);

    my %want = (
        ok    => ['available'],
        fails => ['unavailable', 'render unavailable: its check exited with status 3: no Pod::Simple::XHTML'],
        slow  => ['unavailable', 'render unavailable: its check did not finish within 1 seconds'],
        notx  => ['unavailable', "render unavailable: './r' is not an executable file in the plugin"],
        needs => ['unavailable', "render unavailable: 'no-such-program-here' is not on PATH"],
        none  => ['unavailable', "render unavailable: 'no-such-program-here' is not on PATH"],
    );
    for my $name (sort keys %want) {
        my $plugin = $languages->plugin($name);
        my ($status, @problems) = @{$want{$name}};
        is($languages->render_status($plugin), $status, "$name: $status");
        $languages->render_status($plugin);
        is($plugin->problems, \@problems, "$name: checked once, its problems");
    }
    is($languages->render_status($languages->plugin('plain')), undef, 'no render command');
};

subtest api => sub {
    my $dir = set_dir(
        perl => ['{"extensions":[".pm"],"interpreters":["perl"]}', '{"format":1,"name":"perl","title":"Perl","highlighter":{"hljs":"perl"},"x_extra":{"n":2}}'],
        bad  => ['{}',                                             '{}'],
    );
    my $languages = $CLASS->new(shipped_dir => tempdir(CLEANUP => 1), user_dirs => [$dir], hljs => \%HLJS);
    is(
        json_encode($languages->api),
        '{"format":1,"languages":[{"data_only":false,"files":{"extensions":[".pm"],"interpreters":["perl"]},' . '"manifest":{"format":1,"highlighter":{"hljs":"perl"},"name":"perl","title":"Perl","x_extra":{"n":2}},' . '"name":"perl","render":null,"set":"user"}],' . q<"problems":["bad (user): language.json has no format","bad (user): language.json's name is not the directory's name, 'bad'","bad (user): language.json has no title"]}>,
        'GET /api/languages: the loaded plugins, their kept claims and manifests, and the problems',
    );
};

subtest static_file => sub {
    my $dir       = set_dir(a => ['{}', '{"format":1,"name":"a","title":"A","page":"js/page.js","highlighter":{"grammar":"g.json"},"drafter":"d.pl"}', 'js/page.js' => '', 'g.json' => '{}', 'd.pl' => '']);
    my $languages = $CLASS->new(shipped_dir => tempdir(CLEANUP => 1), user_dirs => [$dir], hljs => \%HLJS);
    is([$languages->static_file(a => 'js/page.js')],    ["$dir/a/js/page.js", 'text/javascript; charset=utf-8'], 'the page module');
    is([$languages->static_file(a => 'g.json')],        ["$dir/a/g.json", 'application/json; charset=utf-8'],    'the grammar');
    is([$languages->static_file(a => 'd.pl')],          [],                                                      'not the drafter');
    is([$languages->static_file(a => 'language.json')], [],                                                      'nor the manifest');
    is([$languages->static_file(b => 'js/page.js')],    [],                                                      'nor a plugin not loaded');
};

subtest user_dir => sub {
    my @cases = (['/x', '/h', '/x/review-helper/languages'], [undef, '/h', '/h/.config/review-helper/languages'], ['relative', '/h', '/h/.config/review-helper/languages'], [undef, undef, undef]);
    for my $case (@cases) {
        my ($xdg, $home, $want) = @$case;
        local $ENV{XDG_CONFIG_HOME} = $xdg;
        local $ENV{HOME}            = $home;
        is($CLASS->user_dir, $want, 'XDG_CONFIG_HOME ' . ($xdg // 'unset') . ', HOME ' . ($home // 'unset'));
    }
};

subtest shipped_set => sub {
    is($shipped->problems,               [],                         'the shipped set has no conflicts or problems');
    is(scalar(keys %{$shipped->loaded}), scalar(@{$shipped->found}), 'every shipped plugin loads');
    ok($CLASS->shipped_hljs->{perl} && !$CLASS->shipped_hljs->{core}, 'the highlight.js languages the page ships');
};

subtest default_user_dirs => sub {
    local $ENV{XDG_CONFIG_HOME}         = '/config';
    local $ENV{REVIEW_HELPER_LANGUAGES} = '/team::rel:';
    is(Review::Helper::Languages->default_user_dirs, ['/config/review-helper/languages', '/team', File::Spec->rel2abs('rel')], 'the user set\'s directories');
};

done_testing;
