package pod

import (
	"regexp"
	"strings"
	"testing"
)

// squeeze makes runs of white space one space and drops it between tags,
// so the cases say what is rendered, not how it is laid out.
func squeeze(s string) string {
	s = regexp.MustCompile(`\s+`).ReplaceAllString(s, " ")
	return strings.TrimSpace(strings.ReplaceAll(s, "> <", "><"))
}

func TestHTML(t *testing.T) {
	tests := []struct {
		name, pod, want string
	}{
		{
			name: "headings and codes",
			pod:  "=head1 NAME\n\nFoo - a I<module> with B<bold>, C<< $x->y >>, F<file>, E<lt>tagE<gt>X<idx>Z<>",
			want: "<h1>NAME</h1><p>Foo - a <i>module</i> with <b>bold</b>, <code>$x-&gt;y</code>, <i>file</i>, &lt;tag&gt;</p>",
		},
		{
			name: "links keep only their text",
			pod:  `L<Foo::Bar> L<text|http://x.com/> L<Foo/bar> L<Foo/"bar baz"> L</sec> L<http://e.com/?a=1&b> L<B<bold>|Foo>`,
			want: `<p><a>Foo::Bar</a><a>text</a><a>&#34;bar&#34; in Foo</a><a>&#34;bar baz&#34; in Foo</a><a>&#34;sec&#34;</a><a>http://e.com/?a=1&amp;b</a><a><b>bold</b></a></p>`,
		},
		{
			name: "codes in several brackets, and nested",
			pod:  "C<<< a >> b >>> and C<$a < $b> and I<B<nested>>",
			want: "<p><code>a &gt;&gt; b</code> and <code>$a &lt; $b</code> and <i><b>nested</b></i></p>",
		},
		{
			name: "entities",
			pod:  "E<verbar> E<sol> E<0x263a> E<233> E<eacute> E<bogus!>",
			want: "<p>| / \u263a \u00e9 &eacute; E&lt;bogus!&gt;</p>",
		},
		{
			name: "no raw HTML from the file",
			pod:  "Text <script>alert(1)</script> & more.\n\n=begin html\n\n<b>raw</b>\n\n=end html\n\n=for html <b>x</b>\n\nAfter.",
			want: "<p>Text &lt;script&gt;alert(1)&lt;/script&gt; &amp; more.</p><p>After.</p>",
		},
		{
			name: "bullets, with a list inside",
			pod:  "=over 4\n\n=item * one\n\n=over\n\n=item a\n\nnested\n\n=back\n\n=item * two\n\n=back",
			want: "<ul><li><p>one</p><dl><dt>a</dt><dd><p>nested</p></dd></dl></li><li><p>two</p></li></ul>",
		},
		{
			name: "numbers from 1",
			pod:  "=over\n\n=item 1.\n\nFirst\n\n=item 2.\n\nSecond\n\n=back",
			want: "<ol><li><p>First</p></li><li><p>Second</p></li></ol>",
		},
		{
			name: "an excerpt that is an item gets its list",
			pod:  "=item foo($x)\n\nDoes C<foo>.\n\n=item 2. bar",
			want: "<dl><dt>foo($x)</dt><dd><p>Does <code>foo</code>.</p></dd><dt>2. bar</dt><dd></dd></dl>",
		},
		{
			name: "commands that show nothing",
			pod:  "=pod\n\n=encoding utf8\n\n=head2 Kept\n\n=cut",
			want: "<h2>Kept</h2>",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := HTML(tt.pod)
			if squeeze(got) != tt.want {
				t.Errorf("HTML:\n got %s\nwant %s", squeeze(got), tt.want)
			}
			if strings.Contains(got, " id=") || strings.Contains(got, "href") {
				t.Errorf("no ids or links out: %s", got)
			}
		})
	}
}

func TestVerbatim(t *testing.T) {
	got := HTML("    one\n    <two>\n\n    three\n\nText.")
	want := "<pre><code>    one\n    &lt;two&gt;\n\n    three</code></pre>\n\n<p>Text.</p>\n\n"
	if got != want {
		t.Errorf("verbatim paragraphs join, as they are:\n got %q\nwant %q", got, want)
	}
}
