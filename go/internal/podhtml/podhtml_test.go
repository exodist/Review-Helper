package podhtml

import (
	"context"
	"strings"
	"testing"
)

// renderer is the system's, or the test is skipped.
func renderer(t *testing.T) *Renderer {
	t.Helper()
	r, err := Find(context.Background())
	if err != nil {
		t.Skipf("POD is not rendered here: %v", err)
	}
	return r
}

func TestRender(t *testing.T) {
	r := renderer(t)
	tests := []struct {
		name, pod string
		want      []string // the HTML has each of these
		not       []string // and none of these
	}{
		{
			name: "a code example's language, until the next highlighter",
			pod:  "  plain;\n\n=for highlighter language=sql\n\n  SELECT 1;\n\nText.\n\n  SELECT 2;\n\n=for highlighter language=perl\n\n  my $y;",
			want: []string{
				"<pre><code>  plain;</code></pre>",
				`<pre><code class="language-sql">  SELECT 1;</code></pre>`,
				`<pre><code class="language-sql">  SELECT 2;</code></pre>`,
				`<pre><code class="language-perl">  my $y;</code></pre>`,
			},
			not: []string{"highlighter", "language="},
		},
		{
			name: "a highlighter language that is not a name",
			pod:  "=for highlighter language=\"><script>\n\n  x",
			want: []string{"<pre><code>  x</code></pre>"},
			not:  []string{"script", "class="},
		},
		{
			name: "a heading and formatting codes",
			pod:  "=head2 name\n\nSays I<foo> and B<bar>.",
			want: []string{"<h2>name</h2>", "<p>Says <i>foo</i> and <b>bar</b>.</p>"},
		},
		{
			name: "an item gets its list",
			pod:  "=item one\n\nThe first.",
			want: []string{"<dl>", "<dt>one</dt>", "The first."},
		},
		{
			name: "a link to a module",
			pod:  "See L<Foo::Bar>.",
			want: []string{`<a data-pod="Foo::Bar">Foo::Bar</a>`},
			not:  []string{"href", "metacpan"},
		},
		{
			name: "a link to a module's section",
			pod:  "See L<the size|Foo::Bar/size>.",
			want: []string{`<a data-pod="Foo::Bar" data-section="size">the size</a>`},
			not:  []string{"href"},
		},
		{
			name: "a link to a section of the same document",
			pod:  "See L</Usage Notes>.",
			want: []string{`<a data-section="Usage Notes">`},
			not:  []string{"href", "data-pod"},
		},
		{
			name: "a section's own text, escaped",
			pod:  `See L<Foo/it's "q" & <b>>.`,
			want: []string{`<a data-pod="Foo" data-section="it&#39;s &quot;q&quot; &amp; &lt;b">`},
		},
		{
			// Encoded as an entity, named or numbered.
			name: "a section's text that is not ASCII",
			pod:  "See L</Åberg>.",
			want: []string{`<a data-section="&`, `berg">`},
		},
		{
			name: "web links keep their href",
			pod:  "L<the site|https://example.com/a?b=1&c=2> and L<http://example.org>",
			want: []string{`<a href="https://example.com/a?b=1&amp;c=2">the site</a>`, `<a href="http://example.org">`},
		},
		{
			name: "other links keep only their text",
			pod:  "L<javascript:alert(1)>, L<x|javascript:alert(1)>, L<mailto:a@b.c>, L<data:text/html,x>, L<crontab(5)>",
			want: []string{"<a>javascript:alert(1)</a>", "<a>x</a>", "<a>mailto:a@b.c</a>", "<a>crontab(5)</a>"},
			not:  []string{"href", "data-", "man7"},
		},
		{
			name: "no ids",
			pod:  "=head1 NAME\n\nFoo L</NAME>",
			want: []string{"<h1>NAME</h1>", `<a data-section="NAME">`},
			not:  []string{"id="},
		},
		{
			name: "no raw HTML",
			pod:  "=head1 X\n\n=begin html\n\n<script>alert(1)</script>\n\n=end html\n\n=for html <b>raw</b>",
			not:  []string{"<script>", "<b>raw</b>"},
		},
		{
			name: "text that is not ASCII",
			pod:  "=head1 Åberg\n\nCafé ✓",
			want: []string{"berg</h1>", "Caf"},
		},
		{
			name: "empty",
			pod:  "",
		},
	}

	pods := make([]string, len(tests))
	for i, tt := range tests {
		pods[i] = tt.pod
	}
	got, err := r.Render(context.Background(), pods)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(tests) {
		t.Fatalf("%d documents rendered, want %d", len(got), len(tests))
	}
	for i, tt := range tests {
		for _, w := range tt.want {
			if !strings.Contains(got[i], w) {
				t.Errorf("%s: %q does not have %q", tt.name, got[i], w)
			}
		}
		for _, n := range tt.not {
			if strings.Contains(got[i], n) {
				t.Errorf("%s: %q has %q", tt.name, got[i], n)
			}
		}
	}
}

func TestRenderNothing(t *testing.T) {
	r := renderer(t)
	got, err := r.Render(context.Background(), nil)
	if err != nil || got != nil {
		t.Errorf("Render(nil) = %q, %v; want nothing, and no perl run", got, err)
	}
}

func TestRenderCanceled(t *testing.T) {
	r := renderer(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := r.Render(ctx, []string{"=head1 X"}); err == nil {
		t.Error("a canceled render fails")
	}
}

func TestReadDocuments(t *testing.T) {
	tests := []struct {
		name, in string
		want     []string
		fail     bool
	}{
		{name: "none", in: "", want: nil},
		{name: "three", in: "3\nabc0\n2\n\n\n", want: []string{"abc", "", "\n\n"}},
		{name: "cut short", in: "5\nabc", fail: true},
		{name: "no length", in: "x\nabc", fail: true},
		{name: "no newline after the length", in: "3", fail: true},
	}
	for _, tt := range tests {
		got, err := readDocuments(strings.NewReader(tt.in))
		if (err != nil) != tt.fail {
			t.Errorf("%s: error %v, want failure %v", tt.name, err, tt.fail)
			continue
		}
		if strings.Join(got, "|") != strings.Join(tt.want, "|") || len(got) != len(tt.want) {
			t.Errorf("%s: got %q, want %q", tt.name, got, tt.want)
		}
	}
}
