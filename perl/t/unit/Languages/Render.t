# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use TestRepo qw/write_file/;

use Review::Helper::Languages::Plugin;
use Review::Helper::Languages::Render;

my $CLASS = 'Review::Helper::Languages::Render';

# A plugin in a scratch user set whose render command is ./r, the script
# given, run by this perl.
sub plugin($name, $script, %render) {
    my $dir    = tempdir(CLEANUP => 1);
    my $render = join ',' => q{"command":["./r"]}, map { qq{"$_":$render{$_}} } sort keys %render;
    write_file($dir, "$name/files.json",    '{}');
    write_file($dir, "$name/language.json", qq({"format":1,"name":"$name","title":"T","render":{$render}}));
    write_file($dir, "$name/r",             "#!$^X\nuse strict;\nuse warnings;\nbinmode STDIN;\nbinmode STDOUT;\n$script");
    chmod(0755, "$dir/$name/r") or die "chmod: $!";
    my $plugin = Review::Helper::Languages::Plugin->read(name => $name, set => 'user', dir => "$dir/$name");
    die "@{$plugin->errors}" unless $plugin->loadable;
    return $plugin;
}

# A script reading every frame, its own way: the protocol is the contract.
my $READ = <<'PERL';
my @frames;
while (defined(my $size = <STDIN>)) {
    chomp $size;
    read(STDIN, my $bytes, $size) == $size or die "cut short\n";
    push @frames => $bytes;
}
PERL

subtest frames => sub {
    my $echo = plugin(echo => $READ . <<'PERL');
open(my $fh, '>:raw', 'input') or die $!;
print $fh join("\0", @frames, $ENV{REVIEW_HELPER_PLUGIN}, $ENV{REVIEW_HELPER_RENDER_PROTOCOL}, $ARGV[0]);
close $fh;
for (my $i = 2; $i < @frames; $i += 2) { print "ok\n", length($frames[$i]), "\n", $frames[$i] }
PERL
    my ($records, $why) = $CLASS->render($echo, "lib/\x{c5}.pm", 'abc123', [['one', "=head1 \x{e9}"], ['two', '']]);
    is($why,     undef,                                                              'no failure');
    is($records, [{status => 'ok', html => 'one'}, {status => 'ok', html => 'two'}], 'one record per block, in order');
    is(
        do { local (@ARGV, $/) = ($echo->dir . '/input'); <> }, join("\0", "lib/\xc3\x85.pm", 'abc123', 'one', "=head1 \xc3\xa9", 'two', '', $echo->dir, 1, 'render'),
        'it got the path, the revision, then each block\'s name and text, as UTF-8 frames, in its own directory, with the protocol\'s environment'
    );
};

subtest records => sub {
    my $mixed = plugin(mixed => $READ . <<'PERL');
my $html = "<p>caf\xc3\xa9</p>";
print "ok\n", length($html), "\n", $html, "none\n", "error\n5\nbroke";
print "ok\n2\n\xff!";
PERL
    my ($records, $why) = $CLASS->render($mixed, 'x', 'r', [map { [$_, 'text'] } 1 .. 4]);
    is($why, undef, 'no failure');
    is(
        $records,
        [{status => 'ok', html => "<p>caf\x{e9}</p>"}, {status => 'none'}, {status => 'error', message => 'broke'}, {status => 'ok', html => "\x{fffd}!"}],
        'ok with its HTML, none, error with its message; output that is not UTF-8 decoded with replacements',
    );
};

subtest failures => sub {
    my %cases = (
        exits  => ["print STDERR \"no luck\\n\";\nexit 4;\n", "the exits plugin's render exited with status 4: no luck"],
        few    => ["print \"none\\n\";\n",                    "the few plugin's render broke the protocol: 1 records for 2 blocks"],
        many   => ["print \"none\\n\" x 3;\n",                "the many plugin's render broke the protocol: 3 records for 2 blocks"],
        status => ["print \"fine\\n\";\n",                    "the status plugin's render broke the protocol: a record 'fine' that is not ok, none or error"],
        short  => ["print \"ok\\n10\\nabc\";\n",              "the short plugin's render broke the protocol: a frame cut short"],
        length => ["print \"ok\\nten\\nabc\";\n",             "the length plugin's render broke the protocol: a frame without a length"],
        line   => ["print \"none\\nnone\";\n",                "the line plugin's render broke the protocol: a record that does not end its line"],
        killed => ["kill 'KILL', \$\$;\n",                    "the killed plugin's render was killed by signal 9"],
        slow   => ["sleep 30;\n",                             "the slow plugin's render did not finish within 1 seconds", timeout => 1],
    );
    for my $name (sort keys %cases) {
        my ($script, $want, %render) = @{$cases{$name}};
        my $start = time;
        my ($records, $why) = $CLASS->render(plugin($name, $READ . $script, %render), 'x', 'r', [['a', 'A'], ['b', 'B']]);
        is([$records, $why], [undef, $want], "$name: no records, and why");
        ok(time - $start < 10, "$name: stopped in time") if $name eq 'slow';
    }

    my $gone = plugin(gone => '');
    unlink $gone->dir . '/r';
    is([$CLASS->render($gone, 'x', 'r', [])], [undef, "the gone plugin's render could not run: './r' is not an executable file in the plugin"], 'a command that is not there');
};

subtest timeout_kills_the_group => sub {
    my $dir  = tempdir(CLEANUP => 1);
    my $mark = "$dir/survived";
    my $slow = plugin(group => qq{if (fork) { sleep 30 } else { sleep 3; open(my \$fh, '>', '$mark'); exit }\n}, timeout => 1);
    is([$CLASS->render($slow, 'x', 'r', [])], [undef, "the group plugin's render did not finish within 1 seconds"], 'timed out');
    sleep 3;
    ok(!-e $mark, 'its children were stopped with it');
};

subtest check_and_run => sub {
    my $plugin = plugin(check => 'print STDOUT "out"; print STDERR "  \n  first line  \nsecond\n"; exit($ARGV[0] eq "check" ? 2 : 0);');
    my $result = $CLASS->run($plugin, 'check');
    is([@{$result}{qw/out err/}],                    ['out', "  \n  first line  \nsecond\n"], 'its standard output and error');
    is($CLASS->ended($result),                       'exited with status 2',                  'how it ended');
    is($CLASS->said($result),                        'first line',                            'the first line it said');
    is($CLASS->run($plugin, 'render', '')->{status}, 0,                                       'the mode is its last argument');
};

subtest parse_and_frame => sub {
    is($CLASS->frame("\x{e9}"),                 "2\n\xc3\xa9",                  'a frame counts bytes');
    is($CLASS->parse('', 0),                    [],                             'no blocks, no records');
    is($CLASS->parse("ok\n0\n", 1),             [{status => 'ok', html => ''}], 'an empty frame');
    is($CLASS->parse("ok\n-1\n", 1),            'a frame without a length',     'a length is digits');
    is($CLASS->on_path('no-such-program-here'), undef,                          'a program not on PATH');
    ok($CLASS->on_path('sh'), 'one that is');
};

done_testing;
