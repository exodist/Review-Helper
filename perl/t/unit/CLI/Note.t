# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo commit_file make_review write_file/;
use TestCLI qw/cli/;
use Review::Helper::Store;
use Review::Helper::VCS;

my $dir   = make_repo();
my $c1    = commit_file($dir, 'Start', 'lib/Foo.pm' => "package Foo;\n1;\n");
my $vcs   = Review::Helper::VCS->detect($dir);
my $store = Review::Helper::Store->find($vcs, make_review($dir, 'r', head => $c1));

sub note_of($out) {
    chomp(my $id = $out);
    return $store->note($id);
}

subtest flag => sub {
    my ($exit, $out, $err) = cli($dir, qw{note r --flag red --kind deviation --path lib/Foo.pm --rev HEAD --lines 1-2 --sentence}, 'Looks wrong.', '--detail=More.');
    is([$exit, $err], [0, ''], 'succeeds');
    like($out, qr/^[0-9a-f-]{36}\n\z/, 'prints the id');
    is(
        note_of($out),
        {
            id       => D(),
            time     => D(),
            color    => 'red',
            kind     => 'deviation',
            sentence => 'Looks wrong.',
            detail   => 'More.',
            anchors  => [{path => 'lib/Foo.pm', blob => $vcs->file_id($c1, 'lib/Foo.pm'), lines => [[1, 2]]}],
        },
        'a flag anchored at a commit',
    );
};

subtest journal => sub {
    my ($exit, $out, $err) = cli($dir, qw{note r --sentence}, 'Worth knowing.');
    is([$exit, $err], [0, ''],                                                                 'succeeds');
    is(note_of($out), {id => D(), time => D(), kind => 'other', sentence => 'Worth knowing.'}, 'a journal entry on the whole review');

    write_file($dir, 'lib/Foo.pm', "package Foo;\n2;\n");
    ($exit, $out, $err) = cli($dir, qw{note r --path lib/Foo.pm --sentence}, 'Not committed yet.');
    is($vcs->blob(note_of($out)->{anchors}[0]{blob}), "package Foo;\n2;\n", 'without --rev, the file as it is now');
};

subtest non_ascii => sub {
    my ($exit, $out, $err) = cli($dir, qw{note r --sentence}, "Caf\xc3\xa9 \xe2\x9c\x93");
    is([$exit, $err],             [0, ''],              'succeeds');
    is(note_of($out)->{sentence}, "Caf\x{e9} \x{2713}", 'stored as the text given');
};

subtest errors => sub {
    my %bad = (
        'needs a review'            => [[qw{note --sentence x}],                                            qr/Usage: review-helper note REVIEW/],
        'needs a sentence'          => [[qw{note r}],                                                       qr/--sentence is required/],
        'a known color'             => [[qw{note r --flag blue --sentence x}],                              qr/--flag must be yellow or red/],
        'a known kind'              => [[qw{note r --kind odd --sentence x}],                               qr/--kind must be one of/],
        'lines need a path'         => [[qw{note r --lines 1 --sentence x}],                                qr/--rev and --lines need --path/],
        'a file at the rev'         => [[qw{note r --path nope --rev HEAD --sentence x}],                   qr/No file 'nope' at 'HEAD'/],
        'lines as a list'           => [[qw{note r --path lib/Foo.pm --lines x --sentence x}],              qr/Bad line range 'x'/],
        'an existing review'        => [[qw{note nope --sentence x}],                                       qr/No review 'nope'/],
        'lines in the file'         => [[qw{note r --path lib/Foo.pm --rev HEAD --lines 2-3 --sentence x}], qr/Lines 2-3 are past the end of 'lib\/Foo\.pm' \(2 lines\)\n\z/],
        'lines in the working tree' => [[qw{note r --path lib/Foo.pm --lines 3 --sentence x}],              qr/Lines 3-3 are past the end/],
    );
    my $before = $store->notes;
    for my $name (sort keys %bad) {
        my ($args, $want) = @{$bad{$name}};
        my ($exit, $out, $err) = cli($dir, @$args);
        is($exit, 1, "$name: fails");
        like($err, $want, "$name: says why");
    }
    is($store->notes, $before, 'nothing was written');
};

done_testing;
