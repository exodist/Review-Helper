# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use Cwd qw/abs_path/;
use File::Temp qw/tempdir/;

use TestRepo qw/make_repo commit_file make_review run_git write_file/;
use Review::Helper::Store;
use Review::Helper::VCS;

my $dir = make_repo();
my $c1  = commit_file($dir, 'One',   'a.txt' => "one\n");
my $c2  = commit_file($dir, 'Two',   'a.txt' => "one\ntwo\n");
my $c3  = commit_file($dir, 'Three', 'b.txt' => "bee\n");
my $vcs = Review::Helper::VCS->detect($dir);

make_review($dir, 'range', title => 'A range', base => $c1, head => $c3);
make_review($dir, 'single', head => $c2);

subtest find => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    is($store->name,        'range',                                        'named by its directory');
    is($store->dir,         "$dir/reviews/range",                           'under the main worktree\'s reviews/');
    is($store->reviews_dir, "$dir/reviews",                                 'beside the other reviews');
    is($store->review,      {title => 'A range', base => $c1, head => $c3}, 'review.json');

    is(Review::Helper::Store->find($vcs, "$dir/reviews/single")->name, 'single', 'or by its directory');

    my $wt = abs_path(tempdir(CLEANUP => 1)) . '/wt';
    run_git($dir, qw/worktree add -q/, $wt);
    is(Review::Helper::Store->find(Review::Helper::VCS->detect($wt), 'range')->dir, "$dir/reviews/range", 'a linked worktree finds the main worktree\'s reviews');
    run_git($dir, qw/worktree remove --force/, $wt);

    like(dies { Review::Helper::Store->find($vcs, 'nope') },    qr/No review 'nope'/,           'no such review');
    like(dies { Review::Helper::Store->find($vcs, '../x') },    qr/No review directory/,        'a path that is no review');
    like(dies { Review::Helper::Store->find($vcs, '.hidden') }, qr/Bad review name '\.hidden'/, 'a bad name');
};

subtest target => sub {
    my $range = Review::Helper::Store->find($vcs, 'range')->target;
    is($range->{start},                               $c1,        'a range starts at its base');
    is($range->{head},                                $c3,        'and ends at its head');
    is([map { $_->{revision} } @{$range->{commits}}], [$c2, $c3], 'its commits, oldest first');

    my $single = Review::Helper::Store->find($vcs, 'single')->target;
    is([$single->{start}, $single->{head}],            [$c1, $c2], 'a single commit starts at its parent');
    is([map { $_->{revision} } @{$single->{commits}}], [$c2],      'and is its one commit');

    run_git($dir, qw/checkout -q -b topic/, $c2);
    my $t1 = commit_file($dir, 'Topic', 'c.txt' => "see\n");
    run_git($dir, qw/checkout -q main/);
    make_review($dir, 'branch', base => 'main', head => 'topic');
    my $branch = Review::Helper::Store->find($vcs, 'branch')->target;
    is([$branch->{start}, [map { $_->{revision} } @{$branch->{commits}}]], [$c2, [$t1]], 'a branch starts where it left its base');
};

subtest records => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    is($store->notes,      [], 'no notes yet');
    is($store->discussion, [], 'no discussion yet');
    is($store->guide,      [], 'no guide yet');

    my $id = $store->add_note(color => 'red', sentence => 'Wrong.', time => 5);
    like($id, qr/^[0-9a-f-]{36}$/, 'a note gets an id');
    ok(-f "$dir/reviews/range/notes/$id.json", 'one file per note');
    is((stat("$dir/reviews/range/notes/$id.json"))[2] & 07777, 0644, 'readable by all, as other files in a repository');
    my $older = $store->add_note(sentence => 'Older.', time => 1);
    is([map { $_->{sentence} } @{$store->notes}], ['Older.', 'Wrong.'],                                         'oldest first');
    is($store->note($id),                         {id => $id, color => 'red', sentence => 'Wrong.', time => 5}, 'one note by id');
    is($store->note('nope'),                      undef,                                                        'no such note');

    write_file($dir, 'reviews/range/notes/broken.json', '{');
    is(scalar @{$store->notes}, 2, 'a file that does not parse is left out');

    my $c = $store->add_comment(author => 'Ann', body => 'Hmm.');
    is($store->comment($c)->{body}, 'Hmm.', 'a comment');
    like($store->comment($c)->{time}, qr/^\d+$/, 'with the time');
    $store->update_comment($c, body => 'Hmm!');
    is($store->comment($c), {id => $c, author => 'Ann', body => 'Hmm!', time => D(), edited => D()}, 'edited');
    like(dies { $store->update_comment('nope', body => 'x') }, qr/No comment 'nope'/, 'no such comment');
};

subtest unflag_and_archive => sub {
    my $store = Review::Helper::Store->find($vcs, 'single');
    my $flag  = $store->add_note(color => 'red', sentence => 'Broken.');
    my $top   = $store->add_comment(author => 'Ann', body => 'Fix it.', anchor => {note => $flag});
    my $reply = $store->add_comment(author => 'Bot', body => 'Done.',   parent => $top);
    my $other = $store->add_comment(author => 'Ann', body => 'Unrelated.');

    is($store->unflag($flag, 'Fixed in the next commit.', 'Bot'), 1, 'one thread archived');
    my $note = $store->note($flag);
    is([$note->{color}, $note->{resolved}], [undef, {reason => 'Fixed in the next commit.', time => D(), color => 'red'}], 'the flag is a journal entry, its resolution kept');
    is($store->comment($top)->{archived},   {time => D(), by => 'Bot'},                                                    'its thread is archived');
    is($store->comment($reply)->{archived}, undef,                                                                         'on its first comment only');
    is($store->comment($other)->{archived}, undef,                                                                         'other threads stay');
    like(dies { $store->unflag($flag, 'again', 'Bot') }, qr/not a flag/, 'a journal entry cannot be unflagged');

    my $flag2 = $store->add_note(color => 'yellow', sentence => 'Again.', x_extra => {keep => 1});
    my $done  = $store->add_comment(author => 'Ann', body => 'Old.', anchor => {note => $flag2}, x_extra => 'kept');
    my $open  = $store->add_comment(author => 'Ann', body => 'New.', anchor => {note => $flag2});
    $store->set_archived($done, 'Ann');
    my $mark = $store->comment($done)->{archived};
    is($store->unflag($flag2, 'Settled.', 'Bot'), 1,                          'a thread already archived is not counted');
    is($store->comment($done)->{archived},        $mark,                      'and keeps its mark');
    is($store->comment($open)->{archived},        {time => D(), by => 'Bot'}, 'the other is archived');
    is($store->note($flag2)->{x_extra},           {keep => 1},                'a field the store does not know is kept by unflag');
    is($store->comment($done)->{x_extra},         'kept',                     'and by archiving');
    $store->update_comment($done, body => 'Older.');
    is($store->comment($done)->{x_extra}, 'kept', 'and by an edit');

    $store->set_archived($top, undef);
    is($store->comment($top)->{archived}, undef, 'restored');
    like(dies { $store->set_archived($reply, 'Ann') }, qr/is a reply/, 'only a thread is archived');
};

subtest seen => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    $store->set_seen('Ann <ann@example.com>', 'n1', 1);
    $store->set_seen('Bob',                   'n1', 1);
    $store->set_seen('Bob',                   'n2', 1);
    ok(-f "$dir/reviews/range/seen/Ann-ann-example.com.json", 'a file per reviewer');
    is($store->seen, {n1 => [{reviewer => 'Ann <ann@example.com>', time => D()}, {reviewer => 'Bob', time => D()}], n2 => [{reviewer => 'Bob', time => D()}]}, 'every reviewer\'s marks');
    $store->set_seen('Bob', 'n1', 0);
    is([map { $_->{reviewer} } @{$store->seen->{n1}}], ['Ann <ann@example.com>'], 'unseen');
};

subtest seen_files => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    my $file  = "$dir/reviews/range/seen/Cat.json";
    write_file($dir, 'reviews/range/seen/Cat.json', '{"reviewer":"Cat","notes":{"n1":5},"x_extra":"kept"}');
    my ($b1, $b2) = ($vcs->file_id($c1, 'a.txt'), $vcs->file_id($c2, 'a.txt'));
    is($store->seen_files, {}, 'nothing viewed yet');

    $store->set_seen_file('Cat',                   $b1, 1);
    $store->set_seen_file('Ann <ann@example.com>', $b1, 1);
    my $first = $store->seen_files->{$b1};
    is($first, [{reviewer => 'Ann <ann@example.com>', time => D()}, {reviewer => 'Cat', time => D()}], 'every reviewer\'s viewed contents, by blob');
    $store->set_seen_file('Cat', $b1, 1);
    is($store->seen_files->{$b1}, $first, 'a mark already there keeps its time');
    is($store->seen_files->{$b2}, undef,  'another content of the file is not viewed');

    my $marks = $store->read_json($file);
    is($marks, {reviewer => 'Cat', notes => {n1 => 5}, files => {$b1 => D()}, x_extra => 'kept'}, 'beside the note marks, keeping fields it does not know');

    $store->set_seen_file('Cat', $b1, 0);
    is([map { $_->{reviewer} } @{$store->seen_files->{$b1}}],    ['Ann <ann@example.com>'],        'not viewed again');
    is([grep { $_->{reviewer} eq 'Cat' } @{$store->seen->{n1}}], [{reviewer => 'Cat', time => 5}], 'note marks untouched');
};

subtest breakdown => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    my $blob  = $vcs->file_id($c2, 'a.txt');
    is($store->breakdown($blob), undef, 'none yet');
    write_file($dir, "reviews/breakdowns/$blob.json", '[{"name":"one","lines":[[1,1]],"first_line":"one"}]');
    is($store->breakdown($blob),  [{name => 'one', lines => [[1, 1]], first_line => 'one'}], 'shared by every review, by content');
    is($store->breakdown('../x'), undef,                                                     'only a content id');
};

subtest anchors => sub {
    my $store = Review::Helper::Store->find($vcs, 'range');
    is($store->make_anchor('a.txt', $c2, '1-2'), {path => 'a.txt', blob => $vcs->file_id($c2, 'a.txt'), lines => [[1, 2]]}, 'a file at a commit');
    is($store->parse_lines('3-5, 9'),            [[3, 5], [9, 9]],                                                          'line lists');
    like(dies { $store->parse_lines('5-3') },               qr/Bad line range '5-3'/,                               'backwards');
    like(dies { $store->parse_lines('x') },                 qr/Bad line range 'x'/,                                 'not lines');
    like(dies { $store->make_anchor('nope.txt', $c2) },     qr/No file 'nope.txt'/,                                 'no such file');
    like(dies { $store->make_anchor('a.txt', $c2, '2-3') }, qr/Lines 2-3 are past the end of 'a\.txt' \(2 lines\)/, 'lines past the end');

    write_file($dir, 'wip.txt', "new\n");
    my $anchor = $store->make_anchor('wip.txt');
    is($vcs->blob($anchor->{blob}), "new\n", 'without a commit, the working tree file, stored');
    like(dies { $store->make_anchor('wip.txt', undef, '2') }, qr/Lines 2-2 are past the end of 'wip\.txt' \(1 lines\)/, 'and its lines must be in it');
};

done_testing;
