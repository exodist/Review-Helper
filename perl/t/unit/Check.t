# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo commit_file make_review write_file/;
use Review::Helper::Check;
use Review::Helper::Store;
use Review::Helper::VCS;

my $FOO = join '' => map { "$_\n" } 'package Foo;',
    '', 'sub one {', '    1;', '}', '', '__END__', '', '=item one', '', '=cut';

my $dir  = make_repo();
my $c1   = commit_file($dir, 'Start', 'README' => "hi\n");
my $c2   = commit_file($dir, 'Foo',   'Foo.pm' => $FOO);
my $vcs  = Review::Helper::VCS->detect($dir);
my $blob = $vcs->file_id($c2, 'Foo.pm');

make_review($dir, 'r', base => $c1, head => $c2);
my $store = Review::Helper::Store->find($vcs, 'r');

sub problems() { Review::Helper::Check->new(store => $store)->run }

sub json_file($path, $json) { write_file($dir, "reviews/$path", $json) }

subtest clean => sub {
    is(problems(), [], 'a review with nothing in it is fine');

    json_file(
        "breakdowns/$blob.json",
        '[{"name":"one","lines":[[3,5]],"first_line":"sub one {","doc_lines":[[9,11]]}]'
    );
    $store->add_note(
        color    => 'red',
        kind     => 'note',
        sentence => 'Hmm.',
        anchors  => [{path => 'Foo.pm', blob => $blob, lines => [[3, 4]]}]
    );
    my $c = $store->add_comment(
        author => 'Ann',
        body   => 'Why?',
        anchor => {path => 'Foo.pm', blob => $blob, block => 'one'}
    );
    $store->add_comment(author => 'Agent', body => 'Because.', parent => $c);
    json_file(
        'r/guide.json',
        '[{"target":{"path":"Foo.pm"},"commentary":"The new module."}]'
    );
    is(problems(), [], 'notes, comments, a breakdown and a guide that fit');
};

subtest review_json => sub {
    make_review($dir, 'bad', head => 'nope');
    my $bad = Review::Helper::Check->new(store => Review::Helper::Store->find($vcs, 'bad'))->run;
    is(
        $bad,
        [match qr/^review\.json: Unknown revision 'nope'/],
        'a head that names no commit'
    );
};

subtest notes => sub {
    json_file(
        'r/notes/n1.json',
        '{"color":"blue","kind":"odd","sentence":"","anchors":[{"path":"Foo.pm","blob":"' . ('0' x 40) . '"},{"path":"Foo.pm","blob":"' . $blob . '","lines":[[10,12]]}]}'
    );
    json_file('r/notes/n2.json', '[1]');
    json_file('r/notes/n3.json', '{');
    is(
        problems(),
        bag {
            item "notes/n1.json: 'color' must be yellow or red, or left out";
            item match qr/^notes\/n1\.json: 'kind' must be one of: /;
            item "notes/n1.json: 'sentence' must be a non-empty string";
            item "notes/n1.json anchor 1: 'blob' names no content in the repository";
            item "notes/n1.json anchor 2: 'lines' range 10-12 is past the end of the file (11 lines)";
            item 'notes/n2.json: must be an object';
            item 'notes/n3.json: is not valid JSON';
            end;
        },
        'every problem, by file',
    );
    unlink("$dir/reviews/r/notes/$_.json") for qw/n1 n2 n3/;
};

subtest comments => sub {
    json_file(
        'r/discussion/d1.json',
        '{"author":"Ann","body":"x","parent":"gone","kind":"rant","status":"maybe"}'
    );
    json_file(
        'r/discussion/d2.json',
        '{"author":"Ann","body":"x","anchor":{"note":"gone"}}'
    );
    json_file(
        'r/discussion/d3.json',
        '{"author":"Ann","body":"x","anchor":{"path":"Foo.pm","blob":"' . $blob . '","block":"two"}}'
    );
    is(
        problems(),
        bag {
            item "discussion/d1.json: 'kind' must be comment or explain";
            item "discussion/d1.json: 'status' must be open or resolved";
            item "discussion/d1.json: 'parent' names no comment";
            item "discussion/d2.json: 'anchor' names no note";
            item "discussion/d3.json: 'anchor' names no block 'two' in the breakdown of $blob";
            end;
        },
        'comments that refer to nothing',
    );
    unlink("$dir/reviews/r/discussion/$_.json") for qw/d1 d2 d3/;
};

subtest guide => sub {
    json_file(
        'r/guide.json',
        '[{"target":{},"commentary":"Calls the new() method."},{"commentary":"' . ('a' x 401) . '"},{"target":{"block":"x","view":"side"},"highlight":[[3,1]],"commentary":"Fine."}]'
    );
    is(
        problems(),
        bag {
            item match qr/^guide\.json step 1: 'commentary' is read aloud/;
            item "guide.json step 2: 'commentary' is over 400 characters";
            item "guide.json step 2: 'target' must be an object";
            item "guide.json step 3: 'view' must be file or diff";
            item "guide.json step 3: 'block' needs 'path'";
            item match qr/^guide.json step 3: 'highlight' must be/;
            end;
        },
        'commentary must read aloud',
    );
    unlink("$dir/reviews/r/guide.json");
};

subtest seen => sub {
    json_file('r/seen/Ann.json', qq({"reviewer":"Ann","notes":{},"files":{"$blob":1764000000}}));
    is(problems(), [], 'viewed file contents map blobs to times');

    for my $case (['not an object', '"files":[1]'], ['a short id', '"files":{"abc":1}'], ['a time that is no number', qq("files":{"$blob":true})], ['a negative time', qq("files":{"$blob":-1})], ['a fraction', qq("files":{"$blob":1.5})], ['null', '"files":null']) {
        json_file('r/seen/Ann.json', qq({"reviewer":"Ann",$case->[1]}));
        is(problems(), ["seen/Ann.json: 'files' must map content ids (blobs) to times"], $case->[0]);
    }

    json_file('r/seen/Ann.json', '{"reviewer":');
    is(problems(), ['seen/Ann.json: is not valid JSON'], 'a seen file that does not parse');
    json_file('r/seen/Ann.json', '[]');
    is(problems(), ['seen/Ann.json: must be an object'], 'a seen file that is no object');
    unlink("$dir/reviews/r/seen/Ann.json");
};

subtest breakdowns => sub {
    json_file(
        "breakdowns/$blob.json",
        '[{"name":"one","lines":[[3,5]],"first_line":"sub two {"},{"name":"one","lines":[[5,6]],"first_line":"}"},{"name":"x","lines":[[1,20]],"first_line":"package Foo;"}]'
    );
    is(
        problems(),
        bag {
            item "breakdowns/$blob.json (Foo.pm) block 'one': 'first_line' does not match line 3: 'sub one {'";
            item "breakdowns/$blob.json (Foo.pm) block 'one': repeats a name";
            item "breakdowns/$blob.json (Foo.pm) block 'x': 'lines' range 1-20 is past the end of the file (11 lines)";
            end;
        },
        'a breakdown that does not fit its file',
    );

    json_file(
        "breakdowns/$blob.json",
        '[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"two","lines":[[5,6]],"first_line":"}"}]'
    );
    is(
        problems(),
        ["breakdowns/$blob.json (Foo.pm) block 'two': line 5 is also in block 'one'"],
        'blocks may not share lines'
    );

    json_file(
        "breakdowns/$blob.json",
        '[{"name":"one","lines":[[3,5]],"first_line":"sub one {","renamed_from":""}]'
    );
    is(
        problems(),
        ["breakdowns/$blob.json (Foo.pm) block 'one': 'renamed_from' must be a non-empty string"],
        'a rename names the old block'
    );

    json_file("breakdowns/$blob.json", '[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"About","doc_lines":[[7,8]]}]');
    is(problems(), [], 'a block of documentation alone needs no code');
    json_file("breakdowns/$blob.json", '[{"name":"one","lines":[[3,5]],"first_line":"sub one {","doc_lines":[[9,11]]},{"name":"two","lines":[[1,1]],"first_line":"package Foo;","doc_lines":[[9,11]]}]');
    is(problems(), [], 'blocks may share documentation');

    # The review's comment on block 'one' needs that blob's breakdown.
    json_file("breakdowns/$blob.json", '[{"name":');
    like(
        problems(),
        [qr/^discussion\/[^:]+: 'anchor' names block 'one', but the breakdown of \Q$blob\E does not parse$/],
        'a comment on a block whose breakdown does not parse is a problem, not a failure'
    );
    json_file("breakdowns/$blob.json", '[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"two","lines":[[1,1]],"first_line":"package Foo;","doc_lines":[[4,4]]}]');
    is(problems(), ["breakdowns/$blob.json (Foo.pm) block 'two': line 4 is also in block 'one'"], 'never one block\'s code');
    json_file("breakdowns/$blob.json", '[{"name":"none"}]');
    like(join("\n" => @{problems()}), qr/block 'none': 'lines' must be/, 'a block needs code or documentation');
    unlink("$dir/reviews/breakdowns/$blob.json");
};

subtest counts => sub {
    my $d  = make_repo();
    my $s  = commit_file($d, 'Start', 'gone.txt' => "bye\n", 'a.txt'   => "one\n");
    my $h1 = commit_file($d, 'One',   'a.txt'    => "two\n", 'pic.png' => "\x89PNG\r\n", 'data.bin' => "a\0b");
    my $h2 = commit_file($d, 'Two',   'a.txt'    => "three\n");
    my $h3 = commit_file($d, 'Three', 'b.txt'    => "bee\n", 'gone.txt' => undef);
    make_review($d, 'r', base => $s, head => $h3);
    my $v     = Review::Helper::VCS->detect($d);
    my $check = Review::Helper::Check->new(store => Review::Helper::Store->find($v, 'r'));
    is($check->run, [], 'no problems');

    # a.txt before, after One and after Two; gone.txt before; b.txt after.
    is([$check->contents, $check->unbroken], [5, 5], 'every text file content, before and after each commit; no image or binary file');

    write_file($d, 'reviews/breakdowns/' . $v->file_id($h2, 'a.txt') . '.json', '[{"name":"x","lines":[[1,1]],"first_line":"three"}]');
    $check->run;
    is([$check->contents, $check->unbroken], [5, 4], 'one has a breakdown now');
};

done_testing;
