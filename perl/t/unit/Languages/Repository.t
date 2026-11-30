# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestRepo qw/make_repo run_git write_file commit_file make_review/;

use Review::Helper::Languages;
use Review::Helper::Languages::Plugin;
use Review::Helper::Languages::Repository;
use Review::Helper::Languages::Trust;
use Review::Helper::Store;
use Review::Helper::VCS;

my $CLASS = 'Review::Helper::Languages::Repository';
my $DIR   = '.review-helper/languages';

local $ENV{XDG_CACHE_HOME} = tempdir(CLEANUP => 1);

# A repository whose first commit carries these plugin files (path under
# .review-helper/languages => content); returns (vcs, revision).
sub repo_with(%files) {
    my $dir = make_repo();
    my $rev = commit_file($dir, 'plugins', map { ("$DIR/$_" => $files{$_}) } keys %files);
    return (Review::Helper::VCS->detect($dir), $rev);
}

sub languages($vcs, $rev, %args) {
    my $trust      = $args{trust} // Review::Helper::Languages::Trust->new(file => undef);
    my $repository = $CLASS->new(vcs => $vcs, rev => $rev, runnable => $args{runnable}, trust => $trust);
    return Review::Helper::Languages->new(repository => $repository, user_dirs => $args{user_dirs} // []);
}

sub found($languages, $name, $set = 'repository') {
    my ($plugin) = grep { $_->name eq $name && $_->set eq $set } @{$languages->found};
    return $plugin;
}

sub hash_of(%files) {
    return Review::Helper::Languages::Plugin->hash_files([map { +{path => $_, executable => 0, content => $files{$_}} } keys %files]);
}

subtest hash_files => sub {
    # printf 'a.txt\0' '644\0' '3\0' 'abc' 'b/run\0' '755\0' '2\0' 'hi' | sha256sum
    my $want  = 'sha256:2c23356e9a448c49c97e10936eb78e765176c050336509eb07e9edad328e864a';
    my @files = ({path => 'b/run', executable => 1, content => 'hi'}, {path => 'a.txt', executable => 0, content => 'abc'});
    is(Review::Helper::Languages::Plugin->hash_files(\@files), $want, 'in code-point order of the paths, whatever order given');
    $files[0]{executable} = 0;
    isnt(Review::Helper::Languages::Plugin->hash_files(\@files), $want, 'a mode counts');
};

subtest runnable_parts => sub {
    my %rx = (
        'rx/language.json' => '{"format":1,"name":"rx","title":"Rx","page":"page.js","highlighter":{"grammar":"grammar.js"},"breakdowns":"b.md"}',
        'rx/files.json'    => '{"extensions":[".rx"]}',
        'rx/page.js'       => "export const pageApi = 1;\n",
        'rx/grammar.js'    => "export default () => ({});\n",
        'rx/b.md'          => "guidance\n",
    );
    my ($vcs, $rev) = repo_with(
        %rx,
        'data/language.json' => '{"format":1,"name":"data","title":"Data","highlighter":{"grammar":"g.json"}}',
        'data/files.json'    => '{"extensions":[".data"]}',
        'data/g.json'        => '{}',
    );
    my $hash    = hash_of(map { (s{\Arx/}{}r => $rx{$_}) } keys %rx);
    my $roots   = $vcs->roots($rev);
    my $trusted = Review::Helper::Languages::Trust->new(file => undef, data => {trusted => [{repository => $roots, plugin => 'rx', hash => $hash, time => 1}]});
    my $nobody  = Review::Helper::Languages::Trust->new(file => undef);
    my @data    = qw/format name title/;
    my @all     = qw/breakdowns format highlighter name page title/;

    for my $case (
        ['untrusted, no opt-in', 0, $nobody,  0, 0, 1, \@data],
        ['untrusted, opted in',  1, $nobody,  0, 0, 1, \@data],
        ['trusted, no opt-in',   0, $trusted, 1, 0, 1, \@data],
        ['trusted and opted in', 1, $trusted, 1, 1, 0, \@all],
        )
    {
        my ($name, $runnable, $trust, $is_trusted, $runs, $data_only, $keys) = @$case;
        my $languages = languages($vcs, $rev, runnable => $runnable, trust => $trust);
        my $plugin    = $languages->plugin('rx');
        is($plugin->set,                                             'repository',            "$name: rx loaded");
        is($plugin->hash,                                            $hash,                   "$name: its hash");
        is([$plugin->has_runnable, $plugin->trusted, $plugin->runs], [1, $is_trusted, $runs], "$name: runnable, trusted, runs");
        is([sort keys %{$plugin->manifest}],                         $keys,                   "$name: its manifest");
        my ($api) = grep { $_->{name} eq 'rx' } @{$languages->api->{languages}};
        is($api->{data_only} ? 1 : 0, $data_only, "$name: data_only");
        is(scalar(() = $languages->static_file(rx => 'page.js')), $runs ? 2 : 0, "$name: its page module served when it runs");
        is($languages->kind_for('a.rx'), 'rx', "$name: its kind");
        ok(scalar(() = $languages->static_file(data => 'g.json')), "$name: a JSON grammar is served");
        ok(!found($languages, 'data')->has_runnable,               "$name: a plugin of data parts only");
        ok(-f $plugin->dir . '/b.md',                              "$name: written out");
    }
    like(languages($vcs, $rev, runnable => 1, trust => $trusted)->listing, qr/^rx repository Rx\n  claims: \.rx\n  hash: \Q$hash\E\n  trust: trusted\n  runs: yes\n/m, 'the listing');
};

subtest load_errors => sub {
    my $dir = make_repo();
    commit_file($dir, 'plugins', "$DIR/fine/language.json" => '{"format":1,"name":"fine","title":"Fine"}', "$DIR/fine/files.json" => '{}', "$DIR/README" => "beside\n", "$DIR/.hidden/x" => "no\n");
    symlink('../fine',    "$dir/$DIR/linked")      or die $!;
    symlink('files.json', "$dir/$DIR/fine/f.json") or die $!;
    run_git($dir, qw/add -A/);
    my $head = run_git($dir, qw/rev-parse HEAD/);
    chomp $head;
    run_git($dir, qw/update-index --add --cacheinfo/, "160000,$head,$DIR/sub/vendor");
    run_git($dir, qw/commit -q -m links/);
    my $vcs       = Review::Helper::VCS->detect($dir);
    my $languages = languages($vcs, $vcs->resolve('HEAD'));

    is([map { $_->name } grep { $_->set eq 'repository' } @{$languages->found}], [qw/fine linked sub/], 'each plugin directory, links too');
    for my $case (
        [fine   => "$DIR/fine/f.json is a symbolic link; a repository plugin may hold none"],
        [linked => "$DIR/linked is a symbolic link; a repository plugin may hold none"],
        [sub    => "$DIR/sub/vendor is a submodule; a repository plugin may hold none"],
        )
    {
        my ($name, $error) = @$case;
        my $plugin = found($languages, $name);
        is($plugin->errors, [$error], "$name: a load error");
        is($plugin->hash,   undef,    "$name: no hash");
        ok(!$languages->plugin($name), "$name: not loaded");
    }
};

subtest conflicts => sub {
    my ($vcs, $rev) = repo_with(
        'perl/language.json' => '{"format":1,"name":"perl","title":"Repo Perl"}',
        'perl/files.json'    => '{"extensions":[".pm"]}',
        'shx/language.json'  => '{"format":1,"name":"shx","title":"Shx"}',
        'shx/files.json'     => '{"extensions":[".sh",".shx"]}',
        'lone/language.json' => '{"format":1,"name":"lone","title":"Lone"}',
        'lone/files.json'    => '{"extensions":[".lone"]}',
    );
    my $roots   = $vcs->roots($rev);
    my $pending = languages($vcs, $rev);
    my %refs    = map { ($_ => $pending->installed_refs(found($pending, $_)->against)) } qw/shx perl/;
    my $choice  = sub ($plugin, $use, $installed = $refs{$plugin}) {
        +{repository => $roots, plugin => $plugin, hash => found($pending, $plugin)->hash, installed => $installed, use => $use, time => 1};
    };
    my $trust = sub (@choices) { Review::Helper::Languages::Trust->new(file => undef, data => {choices => \@choices}) };

    my $user = tempdir(CLEANUP => 1);
    write_file($user, 'mysh/language.json', '{"format":1,"name":"mysh","title":"My sh"}');
    write_file($user, 'mysh/files.json',    '{"extensions":[".sh"]}');

    for my $case (
        ['pending',                        $trust->(),                                                                                              [],      'pending',    'pending',    'shell', 'shell', 1, 0],
        ['chosen',                         $trust->($choice->(shx => 'repository'), $choice->(perl => 'repository')),                               [],      'repository', 'repository', 'shx',   'shell', 0, 1],
        ['installed chosen',               $trust->($choice->(shx => 'installed'), $choice->(perl => 'installed')),                                 [],      'installed',  'installed',  'shell', 'shell', 1, 0],
        ['another installed plugin joins', $trust->($choice->(shx => 'repository')),                                                                [$user], 'pending',    'pending',    'mysh',  'mysh',  0, 0],
        ['the installed plugin changed',   $trust->($choice->(shx => 'repository', [{plugin => 'shell', set => 'shipped', hash => 'sha256:old'}])), [],      'pending',    'pending',    'shell', 'shell', 1, 0],
        )
    {
        my ($name, $t, $user_dirs, $shx_choice, $perl_choice, $sh_kind, $against, $shell_keeps, $perl_repo) = @$case;
        my $languages = languages($vcs, $rev, trust => $t, user_dirs => $user_dirs);
        my ($shx, $perl) = map { found($languages, $_) } qw/shx perl/;
        is([$shx->choice, $perl->choice],                                                  [$shx_choice, $perl_choice],                  "$name: the choices");
        is($languages->kind_for('a.sh'),                                                   $sh_kind,                                     "$name: a.sh");
        is($languages->kind_for('a.shx'),                                                  $shx_choice eq 'repository' ? 'shx' : 'text', "$name: a.shx");
        is([map { [$_->{plugin}->name, $languages->against_what($_)] } @{$shx->against}],  [[$against, '.sh']],                          "$name: shx's conflict");
        is([map { [$_->{plugin}->name, $languages->against_what($_)] } @{$perl->against}], [['perl', 'name']],                           "$name: perl's");
        is($languages->plugin('perl')->set,                                                $perl_repo ? 'repository' : 'shipped', "$name: the perl used");
        is($perl->replaces ? $perl->replaces->set : undef, $perl_repo ? 'shipped' : undef, "$name: what it replaces");
        ok($languages->plugin('lone'), "$name: a repository plugin in conflict with none is used");
        is((grep { $_->{value} eq '.sh' } @{$languages->plugin('shell')->kept}) ? 1 : 0, $shell_keeps, "$name: whether shell keeps .sh") unless @$user_dirs;
        is((grep { m/^shx \(repository\): conflicts with/ } @{$languages->problems}) ? 1 : 0, $shx_choice eq 'pending' ? 1 : 0, "$name: the pending problem");
    }
    is([map { $_->{plugin}->name } @{$pending->plugin('shell')->against}], ['shx'], 'the installed plugin shows the other side');
};

subtest for_command => sub {
    my $dir  = make_repo();
    my $base = commit_file($dir, 'base', 'a' => "a\n");
    run_git($dir, qw/checkout -q -b topic/);
    commit_file($dir, 'topic', 'b' => "b\n");
    make_review($dir, 'based', title => 'B', base => 'main', head => 'topic');
    make_review($dir, 'nobase', title => 'N', head => 'topic');
    my $vcs   = Review::Helper::VCS->detect($dir);
    my $store = sub ($name) { Review::Helper::Store->find($vcs, $name) };
    local $ENV{XDG_CONFIG_HOME} = tempdir(CLEANUP => 1);

    is($CLASS->for_command(store => $store->('based'))->rev,                                     $base,                  'a review with a base: where it starts');
    is($CLASS->for_command(store => $store->('based'))->identity,                                [$base],                'the identity: its root revisions');
    is($CLASS->for_command(store => $store->('nobase')),                                         undef,                  'a review with no base: none');
    is($CLASS->for_command(),                                                                    undef,                  'no review and no revision: none');
    is($CLASS->for_command(vcs => $vcs, rev => 'topic')->rev,                                    $vcs->resolve('topic'), 'a revision named');
    is($CLASS->for_command(store => $store->('nobase'), rev => 'main', runnable => 1)->runnable, 1,                      'with runnable parts');
    like(dies { $CLASS->for_command(vcs => $vcs, rev => 'nope') }, qr/Unknown revision 'nope'/, 'an unknown revision');
};

done_testing;
