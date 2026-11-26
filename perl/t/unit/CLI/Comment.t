# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use TestRepo qw/make_repo commit_file make_review/;
use TestCLI qw/cli/;
use Review::Helper::Store;
use Review::Helper::VCS;

delete $ENV{REVIEW_HELPER_REVIEWER};

my $dir   = make_repo();
my $c1    = commit_file($dir, 'Start', 'a.txt' => "one\ntwo\n");
my $vcs   = Review::Helper::VCS->detect($dir);
my $store = Review::Helper::Store->find($vcs, make_review($dir, 'r', head => $c1));
my $note  = $store->add_note(color => 'yellow', sentence => 'Hmm.');

sub comment_of($out) {
    chomp(my $id = $out);
    return $store->comment($id);
}

subtest comments => sub {
    my ($exit, $out, $err) = cli($dir, qw{comment r --body}, 'Why this?');
    is([$exit, $err], [0, ''], 'succeeds');
    my $top = comment_of($out);
    is($top, {id => D(), time => D(), author => 'Tester <tester@example.com>', body => 'Why this?'}, 'on the review, by the repository user');

    ($exit, $out, $err) = cli($dir, qw{comment r --author Agent --parent}, $top->{id}, '--body', 'Because.');
    is(comment_of($out), {id => D(), time => D(), author => 'Agent', body => 'Because.', parent => $top->{id}}, 'a reply, by the author given');

    ($exit, $out, $err) = cli($dir, qw{comment r --note}, $note, '--body', 'Agreed.');
    is(comment_of($out)->{anchor}, {note => $note}, 'on a note');

    ($exit, $out, $err) = cli($dir, qw{comment r --kind explain --path a.txt --rev HEAD --lines 2 --block two --body}, 'Explain please.');
    is(comment_of($out), {id => D(), time => D(), author => D(), kind => 'explain', body => 'Explain please.', anchor => {path => 'a.txt', blob => $vcs->file_id($c1, 'a.txt'), lines => [[2, 2]], block => 'two'}}, 'asking for an explanation of lines');
};

subtest errors => sub {
    my %bad = (
        'needs a body'       => [[qw{comment r}],                                            qr/--body is required/],
        'a known kind'       => [[qw{comment r --kind rant --body x}],                       qr/--kind must be comment or explain/],
        'note or path'       => [[qw{comment r --note x --path a.txt --body x}],             qr/Give --note or --path, not both/],
        'block needs path'   => [[qw{comment r --block x --body x}],                         qr/--rev, --lines and --block need --path/],
        'an existing parent' => [[qw{comment r --parent nope --body x}],                     qr/No comment 'nope' to reply to/],
        'an existing note'   => [[qw{comment r --note nope --body x}],                       qr/No note 'nope'/],
        'lines in the file'  => [[qw{comment r --path a.txt --rev HEAD --lines 3 --body x}], qr/Lines 3-3 are past the end of 'a\.txt' \(2 lines\)\n\z/],
    );
    my $before = $store->discussion;
    for my $name (sort keys %bad) {
        my ($args, $want) = @{$bad{$name}};
        my ($exit, $out, $err) = cli($dir, @$args);
        is($exit, 1, "$name: fails");
        like($err, $want, "$name: says why");
    }
    is($store->discussion, $before, 'nothing was written');
};

done_testing;
