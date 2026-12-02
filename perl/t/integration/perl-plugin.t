# Test origin: AI
use v5.36;
use Test2::V0;

use File::Spec();

use Review::Helper::Languages::Plugin;
use Review::Helper::Languages::Render;
use Review::Helper::Util qw/share_dir/;

# The shipped Perl plugin's render command, through the render protocol:
# POD rendered by MetaCPAN::Pod::HTML, configured through its link hooks.
my $plugin = Review::Helper::Languages::Plugin->read(name => 'perl', set => 'shipped', dir => File::Spec->catdir(share_dir(), 'languages', 'perl'));
is($plugin->errors, [], 'the shipped Perl plugin loads');

my $check = Review::Helper::Languages::Render->run($plugin, 'check');
skip_all 'the Perl plugin cannot render here: ' . ($check->{error} // Review::Helper::Languages::Render->said($check) // 'its check failed') if $check->{error} || $check->{status};

# Each documentation text rendered as one block of one run: its HTML, or
# its record's status.
sub records(@texts) {
    my ($records, $why) = Review::Helper::Languages::Render->render($plugin, 'lib/Foo.pm', 'abc', [map { ["b$_", $texts[$_]] } 0 .. $#texts]);
    die "render failed: $why" unless $records;
    return map { $_->{status} eq 'ok' ? $_->{html} : $_->{status} } @$records;
}

# The same, POD that does not start with a command started with =pod.
sub html(@pods) {
    records(map { m/\A=/ ? $_ : "=pod\n\n$_" } @pods);
}

subtest links => sub {
    is([html('See L<Foo::Bar>.')],               [qq{<p>See <a data-ref="Foo::Bar">Foo::Bar</a>.</p>\n\n}],                     'a link to a module');
    is([html('See L<the size|Foo::Bar/size>.')], [qq{<p>See <a data-ref="Foo::Bar" data-section="size">the size</a>.</p>\n\n}], 'a link to a module\'s section');
    like((html('See L</Usage Notes>.'))[0],                      qr{<a data-section="Usage Notes">},                                      'a link to a section of the same document');
    like((html(q{See L<Foo/it's "q" & more>.}))[0],              qr{<a data-ref="Foo" data-section="it&#39;s &quot;q&quot; &amp; more">}, 'the section\'s own text, escaped');
    like((html("See L</\x{c5}berg>."))[0],                       qr{<a data-section="&[^"]+;berg">},                                      'and its text that is not ASCII');
    like((html('L<the site|https://example.com/a?b=1&c=2>'))[0], qr{<a href="https://example\.com/a\?b=1&amp;c=2">the site</a>},          'an https link keeps its href');
    like((html('L<http://example.org>'))[0],                     qr{<a href="http://example\.org">},                                      'as does an http link');

    my ($other) = html('L<javascript:alert(1)>, L<x|javascript:alert(1)>, L<mailto:a@b.c>, L<data:text/html,x>, L<crontab(5)>');
    is([$other =~ m/<a\b([^>]*)>/g], ['', '', '', '', ''], 'any other link has no attributes');
    unlike($other, qr/href|data-|man7/, 'and links nowhere');
};

subtest markup => sub {
    my ($ids) = html("=head1 NAME\n\nFoo L</NAME>");
    like($ids, qr{<h1>NAME</h1>}, 'headings keep their text');
    unlike($ids, qr/\bid=/, 'with no ids');

    my ($item) = html("=item greet\n\nSays I<hi>.\n\n=cut");
    like($item, qr{<dl>\s*<dt>greet</dt>\s*<dd>\s*<p>Says <i>hi</i>\.</p>}, 'an item gets its list, and =cut lines are left out');
    like(join('' => html("=head1 X\n\n=begin html\n\n<table><tr><td>1</td></tr></table>\n\n=end html\n\n=for html <b>raw</b>")), qr{<table><tr><td>1</td></tr></table>.*<b>raw</b>}s, 'raw HTML passes through, as on metacpan.org, for the page to sanitize');

    is([records("# code\n\n=head1 X")], ['none'], 'documentation that does not start with a POD command is not its to render');

    my ($examples) = html("=pod\n\n  plain;\n\n=for highlighter language=sql\n\n  SELECT 1;\n\nText.\n\n  SELECT 2;\n\n=for highlighter language=perl\n\n  my \$y;");
    is([$examples =~ m{<pre><code([^>]*)>}g], ['', ' class="language-sql"', ' class="language-sql"', ' class="language-perl"'], 'each example is in the language named before it, until the next');
    unlike($examples,                                                  qr/highlighter|language=/, 'the highlighter paragraph itself does not show');
    unlike((html(qq{=for highlighter language="><script>\n\n  x}))[0], qr/<script|class="[^"]*[^\w"-]/, 'a language that is not a name keeps only its letters');

    my @records = records('', "=head1 \x{e9}");
    is($records[0], 'none', 'an empty block is none');
    like($records[1], qr{\A<h1>(?:\x{e9}|&eacute;|&#(?:233|x[eE]9);)</h1>}, 'text that is not ASCII comes back as it went, or as a character reference');
};

subtest nowrap => sub {
    like((html('S<a b>'))[0], qr{\A<p><span style="white-space: nowrap;">a b</span></p>}, 'S<> keeps its text on one line: nothing filters its span');
};

done_testing;
