# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use Cwd qw/abs_path/;
use File::Temp qw/tempdir/;
use POSIX();
use TestRepo qw/make_repo run_git commit_file/;
use Review::Helper::VCS;

# A commit's diff of one file, against its first parent or the empty revision.
sub commit_diff($repo, $revision, @paths) {
    return $repo->range_diff($repo->parents($revision)->[0] // $repo->empty_revision, $revision, @paths);
}

my $dir    = make_repo();
my $root   = commit_file($dir, "Root commit\n\nWith a body.", 'a.txt' => "one\ntwo\nthree\n", 'img.bin' => "\0\1\2");
my $second = commit_file(
    $dir, 'Second commit',
    'a.txt'     => "one\n2\nthree\nfour\n",
    'img.bin'   => undef,
    'lib/b.txt' => "bee\n",
);
run_git($dir, qw/mv a.txt c.txt/);
my $third = commit_file($dir, 'Rename');

subtest find => sub {
    my $repo = Review::Helper::VCS->detect($dir);
    isa_ok($repo, 'Review::Helper::VCS::Git');
    ok($repo->DOES('Review::Helper::VCS'), 'detect gives the git implementation of the VCS role');
    is($repo->root,       $dir,        'root from the top directory');
    is($repo->git_dir,    "$dir/.git", 'git dir');
    is($repo->common_dir, "$dir/.git", 'common dir');

    is(Review::Helper::VCS->detect("$dir/lib/b.txt")->root,      $dir, 'root from a file');
    is(Review::Helper::VCS->detect("$dir/lib/new.sqlite")->root, $dir, 'root from a file that does not exist yet');

    mkdir("$dir/.git/review-helper");
    my $inside = Review::Helper::VCS->detect("$dir/.git/review-helper/x.sqlite");
    is($inside->root,    $dir,        'root from inside the git directory');
    is($inside->git_dir, "$dir/.git", 'git dir from inside the git directory');

    my $wt = abs_path(tempdir(CLEANUP => 1)) . "/wt";
    run_git($dir, qw/worktree add -q/, $wt);
    my $linked = Review::Helper::VCS->detect($wt);
    is($linked->root,       $wt,                                         'linked worktree root');
    is($linked->git_dir,    "$dir/.git/worktrees/" . ($wt =~ s{.*/}{}r), 'linked worktree git dir');
    is($linked->common_dir, "$dir/.git",                                 'linked worktree shares the common dir');

    is($linked->main_root, $dir, 'a linked worktree knows the main one');
    is($repo->main_root,   $dir, 'the main worktree is its own');

    my $wt_git  = "$dir/.git/worktrees/" . ($wt =~ s{.*/}{}r);
    my $wt_file = "$wt_git/x.sqlite";
    is(Review::Helper::VCS->detect($wt_file)->root, $wt, 'root from inside a linked worktree git directory');
    run_git($dir, qw/worktree remove --force/, $wt);

    my $rel = abs_path(tempdir(CLEANUP => 1)) . "/wtrel";
    my ($major, $minor) = run_git($dir, '--version') =~ m/(\d+)\.(\d+)/;
    SKIP: {
        skip 'git worktree add --relative-paths needs git 2.48', 1 if $major < 2 || ($major == 2 && $minor < 48);
        run_git($dir, qw/worktree add -q --relative-paths/, $rel);
        my $rel_dir = Review::Helper::VCS->detect($rel)->git_dir;
        is(Review::Helper::VCS->detect("$rel_dir/x.sqlite")->root, $rel, 'root from inside the git directory of a worktree added with relative paths');
        run_git($dir, qw/worktree remove --force/, $rel);
    }

    like(dies { Review::Helper::VCS->detect('/') },           qr/Not inside a git worktree/, 'no repository');
    like(dies { Review::Helper::VCS->detect("$dir/nope/x") }, qr/No such directory/,         'missing directory');
};

subtest non_ascii_dir => sub {
    my $parent = tempdir(CLEANUP => 1);
    my $named  = "$parent/caf\xc3\xa9";    # UTF-8 bytes, as the file system returns them
    mkdir($named) or die "mkdir: $!";
    run_git($named, qw/init -q/);
    my $found = Review::Helper::VCS->detect($named);
    is($found->root, abs_path($named), 'a repository under a non-ASCII directory is found');
};

subtest find_submodule => sub {
    my $super = make_repo();
    commit_file($super, 'Super', 'README' => "super\n");
    run_git($super, qw/-c protocol.file.allow=always submodule add -q/, $dir, 'sm');
    run_git($super, qw/commit -q -m/, 'Add submodule');

    my $sm = Review::Helper::VCS->detect("$super/sm");
    is($sm->root, "$super/sm", 'submodule worktree');

    my $sm_dir = $sm->git_dir;
    like($sm_dir, qr{/\.git/modules/sm\z}, 'its git directory is inside the superproject');
    my $inside = Review::Helper::VCS->detect("$sm_dir/x.sqlite");
    is($inside->root,    "$super/sm",              'root from inside a submodule git directory');
    is($inside->git_dir, "$super/.git/modules/sm", 'its git dir');

    my $sup  = Review::Helper::VCS->detect($super);
    my $head = $sup->resolve('HEAD');
    is(
        $sup->range_changes($sup->parents($head)->[0] // $sup->empty_revision, $head),
        [
            {path => '.gitmodules', old_path => undef, status => 'A', added => 3, removed => 0, binary => 0, submodule => 0},
            {path => 'sm',          old_path => undef, status => 'A', added => 1, removed => 0, binary => 0, submodule => 1},
        ],
        'a submodule entry is marked',
    );
    is($sup->file($head, 'sm'), undef, 'a submodule has no blob');
};

my $repo = Review::Helper::VCS->detect($dir);

subtest git => sub {
    is($repo->_git(qw/rev-parse HEAD/), "$third\n", 'returns stdout');
    like(dies { $repo->_git(qw/not-a-command/) }, qr/git not-a-command failed: .*not a git command/s, 'dies with stderr');

    run_git($dir, qw/config diff.noprefix true/);
    like(commit_diff($repo, $second, 'a.txt'), qr{^--- a/a\.txt$}m, 'repository diff config cannot change prefixes');
    run_git($dir, qw/config --unset diff.noprefix/);
};

subtest revisions => sub {
    is($repo->resolve('HEAD'),   $third, 'rev_parse HEAD');
    is($repo->resolve('HEAD~2'), $root,  'rev_parse relative');
    like(dies { $repo->resolve('nope') }, qr/Unknown revision 'nope'/, 'unknown revision croaks');

    ok($repo->has_revision($second),   'has_commit true');
    ok(!$repo->has_revision('0' x 40), 'has_commit false');

    is($repo->revisions($root, $third), [{revision => $second, parents => [$root]}, {revision => $third, parents => [$second]}], 'revisions oldest first, with their parents');

    is($repo->merge_base($second, $third),                 $second, 'the merge base of a commit and its descendant');
    is($repo->merge_base($third,  $repo->resolve('HEAD')), $third,  'of a commit and itself');
};

subtest revision_info => sub {
    is(
        $repo->revision_info($root),
        {
            revision => $root,
            parent   => undef,
            subject  => 'Root commit',
            message  => "Root commit\n\nWith a body.\n",
            author   => 'Tester <tester@example.com>',
            authored => match qr/^\d+$/,
        },
        'root commit',
    );
    is($repo->revision_info($second)->{parent}, $root, 'first parent');
};

subtest changes => sub {
    is(
        $repo->range_changes($repo->parents($root)->[0] // $repo->empty_revision, $root),
        [
            {path => 'a.txt',   old_path => undef, status => 'A', added => 3, removed => 0, binary => 0, submodule => 0},
            {path => 'img.bin', old_path => undef, status => 'A', added => 0, removed => 0, binary => 1, submodule => 0},
        ],
        'root commit against the empty revision',
    );
    is(
        $repo->range_changes($repo->parents($second)->[0] // $repo->empty_revision, $second),
        [
            {path => 'a.txt',     old_path => undef, status => 'M', added => 2, removed => 1, binary => 0, submodule => 0},
            {path => 'img.bin',   old_path => undef, status => 'D', added => 0, removed => 0, binary => 1, submodule => 0},
            {path => 'lib/b.txt', old_path => undef, status => 'A', added => 1, removed => 0, binary => 0, submodule => 0},
        ],
        'modify, delete, add',
    );
    is(
        $repo->range_changes($repo->parents($third)->[0] // $repo->empty_revision, $third),
        [{path => 'c.txt', old_path => 'a.txt', status => 'R', added => 0, removed => 0, binary => 0, submodule => 0}],
        'rename',
    );
};

subtest commits_paths => sub {
    my $revs = [{revision => $root, parents => []}, @{$repo->revisions($root, $third)}];
    is($repo->commits_paths($revs), ['a.txt', 'c.txt', 'img.bin', 'lib/b.txt'], 'every path any commit changed, a rename by both names, the root commit too');
    is($repo->commits_paths([]),    [],                                         'no commits, no paths');
};

subtest ranges => sub {
    is($repo->empty_revision, run_git($dir, qw{hash-object -t tree /dev/null}) =~ s/\n//r, 'empty revision');
    is(
        $repo->range_changes($repo->empty_revision, $third),
        [
            {path => 'c.txt',     old_path => undef, status => 'A', added => 4, removed => 0, binary => 0, submodule => 0},
            {path => 'lib/b.txt', old_path => undef, status => 'A', added => 1, removed => 0, binary => 0, submodule => 0},
        ],
        'a whole tree',
    );
    is([map { $_->{path} } @{$repo->range_changes($root, $third,  ['lib'])}],   ['lib/b.txt'],          'limited by path spec');
    is([map { $_->{path} } @{$repo->range_changes($root, $second, ['*.txt'])}], ['a.txt', 'lib/b.txt'], 'one commit, limited by path spec');
};

subtest diff => sub {
    is(commit_diff($repo, $second, 'a.txt'), <<'EOT', 'fixed-option diff');
diff --git a/a.txt b/a.txt
index 4cb29ea..ea14db2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,4 @@
 one
-two
+2
 three
+four
EOT
    like(commit_diff($repo, $root, 'a.txt'), qr{^\+\+\+ b/a\.txt$}m, 'root commit diffs against the empty revision');
    like(commit_diff($repo, $third, 'c.txt', 'a.txt'), qr{^rename from a\.txt$}m, 'rename pairs both paths');

    my $gdir  = make_repo();
    my $gbase = commit_file($gdir, 'Base', 'app/[id]/page.js' => "one\n", 'app/i/page.js' => "other\n");
    my $gsha  = commit_file($gdir, 'Both', 'app/[id]/page.js' => "two\n", 'app/i/page.js' => "else\n");
    my $grepo = Review::Helper::VCS->detect($gdir);
    my $gdiff = commit_diff($grepo, $gsha, 'app/[id]/page.js');
    like($gdiff, qr{^\+two$}m, 'a path with glob characters diffs its own file');
    {
        local @ENV{qw/GIT_LITERAL_PATHSPECS GIT_ICASE_PATHSPECS/} = (1, 1);
        is(commit_diff($grepo, $gsha, 'app/[id]/page.js'), $gdiff, "the user's path spec mode does not reach git");
    }
    unlike($gdiff, qr{app/i/page\.js}, 'and not a sibling its glob would match');
};

subtest file => sub {
    is($repo->file($root,   'img.bin'), "\0\1\2", 'raw bytes');
    is($repo->file($second, 'img.bin'), undef,    'absent at that commit');
    is($repo->file($second, 'lib'),     undef,    'a directory is not a file');

    like($repo->file_id($root, 'a.txt'), qr/^[0-9a-f]{40,64}$/, 'the blob id');
    is($repo->file_id($third, 'c.txt'), $repo->file_id($second, 'a.txt'), 'same content, same id');
    isnt($repo->file_id($root, 'a.txt'), $repo->file_id($second, 'a.txt'), 'other content, other id');
    is($repo->file_id($second, 'img.bin'), undef, 'absent at that commit');

    is([map { $_->{path} } @{$repo->files($second)}], ['a.txt', 'lib/b.txt'],           'the files at a commit');
    is($repo->files($second)->[0]{blob},              $repo->file_id($second, 'a.txt'), 'each with its content id');
    my $blob = $repo->file_id($root, 'a.txt');
    ok($repo->has_blob($blob),     'a blob is there');
    ok(!$repo->has_blob('0' x 40), 'an unknown id is not');
    ok(!$repo->has_blob($root),    'a commit is not a blob');
    is($repo->blob($blob), "one\ntwo\nthree\n", 'the content of a blob');
    like(dies { $repo->blob('0' x 40) }, qr/No content with id/, 'no such blob');

    my $bin = $repo->file_id($root, 'img.bin');
    is($repo->blob_heads([$blob, $bin, '0' x 40, 'nope'], 5), {$blob => "one\nt", $bin => "\0\1\2"}, 'the start of each content, read in one run; unknown ids left out');
    is($repo->blob_heads([],                              5), {},                                    'none asked, none read');

    TestRepo::write_file($dir, 'wip.txt', "work in progress\n");
    my $wip = $repo->hash_file('wip.txt');
    ok($repo->has_blob($wip), 'an uncommitted file is stored');
    is($repo->blob($wip), "work in progress\n", 'with its content');
    unlink("$dir/wip.txt");
    like(dies { $repo->hash_file('wip.txt') }, qr/No such file/, 'a missing file');
};

subtest parents => sub {
    is($repo->parents($second), [$root], 'one parent');
    is($repo->parents($root),   [],      'a root commit has none');
};

subtest roots_and_tree => sub {
    my $rdir  = make_repo();
    my $first = commit_file($rdir, 'One', 'd/a' => 'a', 'd/sub/b' => 'b', 'dx' => 'x');
    run_git($rdir, qw/checkout -q --orphan other/);
    my $second = commit_file($rdir, 'Two', e => 'e');
    run_git($rdir, qw/merge -q --allow-unrelated-histories -m Merge main/);
    run_git($rdir, qw/update-index --chmod=+x d\/a/);
    run_git($rdir, qw/commit -q -m Exec/);
    my $r = Review::Helper::VCS->detect($rdir);

    is($r->roots('HEAD'), [sort $first, $second], 'the root revisions, in code-point order');
    is($r->roots('main'), [$first],               'those reachable from the revision');

    is([map { "$_->{path} $_->{mode}" } @{$r->tree('HEAD', 'd')}],  ['d/a 100755', 'd/sub/b 100644'], 'every entry under a directory, with its mode');
    is([map { "$_->{path} $_->{mode}" } @{$r->tree('HEAD', 'd/')}], ['d/a 100755', 'd/sub/b 100644'], 'a trailing slash');
    is($r->tree('HEAD', 'none'),                                    [],                               'nothing there');
    is($r->tree('HEAD', 'dx'),                                      [],                               'a file is no directory');
};

subtest running_git => sub {
    my $rdir     = make_repo();
    my $bytes    = "\xff\xfe\0caf\xc3\xa9\n";
    my $revision = commit_file($rdir, 'Bytes', 'raw.bin' => $bytes);
    my $rrepo    = Review::Helper::VCS->detect($rdir);

    binmode(STDOUT, ':encoding(UTF-8)');
    binmode(STDERR, ':encoding(UTF-8)');
    my $got = $rrepo->file($revision, 'raw.bin');
    binmode(STDOUT);
    binmode(STDERR);
    is($got, $bytes, 'output is raw bytes whatever layers STDOUT and STDERR carry');

    {
        local *STDERR;
        open(STDERR, '>', \my $mem) or die "open: $!";
        like(dies { $rrepo->_git(qw/cat-file -t nope/) },                        qr/failed: fatal: .*nope/,                                         "git's errors are captured when STDERR is not descriptor 2");
        like(dies { local $ENV{PATH} = '/nonexistent'; $rrepo->_git('status') }, qr/git status failed: exec git failed: No such file or directory/, 'a git that cannot run says so on descriptor 2');
        is($mem, undef, 'and not written to the in-memory STDERR');
    }

    {
        # The error file lands on descriptor 0 when the parent has it closed.
        my $save = POSIX::dup(0) // die "dup: $!";
        POSIX::close(0);
        my $err = dies { $rrepo->_git(qw/cat-file -t nope/) };
        POSIX::dup2($save, 0) // die "dup2: $!";
        POSIX::close($save);
        like($err, qr/failed: fatal: .*nope/, "git's errors are captured when descriptor 0 is closed");
    }

    {
        my $real = \&POSIX::dup2;
        my $mock = mock POSIX => (override => [dup2 => sub ($from, $to) { $to == 0 ? undef : $real->($from, $to) }]);
        like(dies { $rrepo->_git('status') }, qr/git status failed: cannot set up git's input/, 'a failure setting up descriptors is not reported as a failed exec');
    }

    {
        local *STDIN;
        open(STDIN, '<', \"") or die "open: $!";
        is($rrepo->resolve($revision), $revision, 'git runs when STDIN is not descriptor 0');
    }

    run_git($rdir, qw/config --unset user.name/);
    run_git($rdir, qw/config --unset user.email/);
    my $home = abs_path(tempdir(CLEANUP => 1));
    TestRepo::write_file($home, '.gitconfig', "[user]\n\tname = Global Person\n");
    local $ENV{HOME} = $home;
    delete local $ENV{GIT_CONFIG_GLOBAL};
    is($rrepo->user, 'Global Person', "user reads the user's own configuration");
    like(dies { $rrepo->_git(qw/config --get user.name/) }, qr/failed/, 'other git runs do not');
};

done_testing;
