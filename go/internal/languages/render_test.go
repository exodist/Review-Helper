package languages

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// renderPlugin is a plugin of a scratch user set whose render command is
// ./r, the shell script given.
func renderPlugin(t *testing.T, name, script, render string) *Plugin {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"files.json":    `{}`,
		"language.json": `{"format":1,"name":"` + name + `","title":"T","render":{"command":["./r"]` + render + `}}`,
		"r":             "#!/bin/sh\n" + script,
	}
	if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
		t.Fatal(err)
	}
	for f, data := range files {
		if err := os.WriteFile(filepath.Join(dir, name, f), []byte(data), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	p := Load([]Source{DirSource(User, dir)}, hljs).Lookup(name)
	if p == nil {
		t.Fatalf("%s does not load", name)
	}
	return p
}

func TestRenderFrames(t *testing.T) {
	p := renderPlugin(t, "echo", `cat > input
printf '%s\0%s\0%s' "$REVIEW_HELPER_PLUGIN" "$REVIEW_HELPER_RENDER_PROTOCOL" "$1" > env
printf 'ok\n3\none'
printf 'ok\n3\ntwo'
`, "")
	records, err := p.Render(context.Background(), "lib/Å.pm", "abc123", []DocBlock{{"one", "=head1 é"}, {"two", ""}})
	if err != nil {
		t.Fatal(err)
	}
	if want := []Record{{RecordOK, "one"}, {RecordOK, "two"}}; !slices.Equal(records, want) {
		t.Errorf("records %q, want %q", records, want)
	}
	dir, _ := p.DiskDir()
	input, _ := os.ReadFile(filepath.Join(dir, "input"))
	if want := "9\nlib/Å.pm6\nabc1233\none9\n=head1 é3\ntwo0\n"; string(input) != want {
		t.Errorf("it got %q, want %q: the path, the revision, then each block's name and text, as UTF-8 frames", input, want)
	}
	env, _ := os.ReadFile(filepath.Join(dir, "env"))
	if want := dir + "\x001\x00render"; string(env) != want {
		t.Errorf("its environment and mode: %q, want %q", env, want)
	}
}

func TestRenderRecords(t *testing.T) {
	p := renderPlugin(t, "mixed", "cat > /dev/null\nprintf 'ok\\n9\\n<p>é</p>none\\nerror\\n5\\nbrokeok\\n2\\n\\377!'\n", "")
	records, err := p.Render(context.Background(), "x", "r", make([]DocBlock, 4))
	if err != nil {
		t.Fatal(err)
	}
	want := []Record{{RecordOK, "<p>é</p>"}, {RecordNone, ""}, {RecordError, "broke"}, {RecordOK, "\xff!"}}
	if !slices.Equal(records, want) {
		t.Errorf("records %q, want %q", records, want)
	}
}

func TestRenderFailures(t *testing.T) {
	tests := []struct {
		name, script, render, want string
	}{
		{"exits", "echo 'no luck' >&2\nexit 4\n", "", "the exits plugin's render exited with status 4: no luck"},
		{"few", "printf 'none\\n'\n", "", "the few plugin's render broke the protocol: 1 records for 2 blocks"},
		{"many", "printf 'none\\nnone\\nnone\\n'\n", "", "the many plugin's render broke the protocol: 3 records for 2 blocks"},
		{"status", "printf 'fine\\n'\n", "", "the status plugin's render broke the protocol: a record 'fine' that is not ok, none or error"},
		{"short", "printf 'ok\\n10\\nabc'\n", "", "the short plugin's render broke the protocol: a frame cut short"},
		{"length", "printf 'ok\\nten\\nabc'\n", "", "the length plugin's render broke the protocol: a frame without a length"},
		{"line", "printf 'none\\nnone'\n", "", "the line plugin's render broke the protocol: a record that does not end its line"},
		{"killed", "kill -9 $$\n", "", "the killed plugin's render was killed by signal 9"},
		{"slow", "sleep 30\n", `,"timeout":1`, "the slow plugin's render did not finish within 1 seconds"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := renderPlugin(t, tt.name, "cat > /dev/null\n"+tt.script, tt.render)
			start := time.Now()
			records, err := p.Render(context.Background(), "x", "r", []DocBlock{{"a", "A"}, {"b", "B"}})
			if records != nil || err == nil || err.Error() != tt.want {
				t.Errorf("got %q, %v; want no records and %q", records, err, tt.want)
			}
			if time.Since(start) > 10*time.Second {
				t.Errorf("took %v", time.Since(start))
			}
		})
	}
}

// A command that started others is stopped with them: the shell here
// waits on sleep, which would otherwise keep its output open.
func TestRenderTimeoutStopsTheGroup(t *testing.T) {
	p := renderPlugin(t, "group", "sleep 30 & wait\n", `,"timeout":1`)
	start := time.Now()
	if _, err := p.Render(context.Background(), "x", "r", nil); err == nil || !strings.Contains(err.Error(), "did not finish within 1 seconds") {
		t.Errorf("error %v, want a timeout", err)
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("took %v: the group was not stopped", took)
	}
}

func TestParseRecords(t *testing.T) {
	tests := []struct {
		out   string
		count int
		want  []Record
		err   string
	}{
		{"", 0, nil, ""},
		{"ok\n0\n", 1, []Record{{RecordOK, ""}}, ""},
		{"ok\n-1\n", 1, nil, "a frame without a length"},
		{"ok\n\n", 1, nil, "a frame without a length"},
		{"none\n", 0, nil, "1 records for 0 blocks"},
	}
	for _, tt := range tests {
		got, err := parseRecords([]byte(tt.out), tt.count)
		if msg := errText(err); msg != tt.err || !slices.Equal(got, tt.want) {
			t.Errorf("parseRecords(%q, %d) = %q, %q; want %q, %q", tt.out, tt.count, got, msg, tt.want, tt.err)
		}
	}
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// The shipped Perl plugin's render command, through the protocol, from the
// copy of the shipped set written out to disk (its command kept
// executable): POD rendered by MetaCPAN::Pod::HTML.
func TestShippedPerlRender(t *testing.T) {
	p := LoadShipped().Lookup("perl")
	if !p.RendersDocs() {
		t.Skipf("the perl plugin cannot render here: %q", p.Problems)
	}
	tests := []struct {
		name, pod string
		want      []string // the HTML has each of these
		not       []string // and none of these
	}{
		{
			name: "a code example's language, until the next highlighter",
			pod:  "=pod\n\n  plain;\n\n=for highlighter language=sql\n\n  SELECT 1;\n\nText.\n\n  SELECT 2;\n\n=for highlighter language=perl\n\n  my $y;",
			want: []string{
				"<pre><code>plain;</code></pre>",
				`<pre><code class="language-sql">SELECT 1;</code></pre>`,
				`<pre><code class="language-sql">SELECT 2;</code></pre>`,
				`<pre><code class="language-perl">my $y;</code></pre>`,
			},
			not: []string{"highlighter", "language="},
		},
		{
			name: "a highlighter language that is not a name keeps only its letters",
			pod:  "=for highlighter language=\"><script>\n\n  x",
			want: []string{`<pre><code class="language-script">x</code></pre>`},
			not:  []string{"<script", `"><`},
		},
		{
			name: "a heading and formatting codes, =cut left out",
			pod:  "=head2 name\n\nSays I<foo> and B<bar>.\n\n=cut",
			want: []string{"<h2>name</h2>", "<p>Says <i>foo</i> and <b>bar</b>.</p>"},
			not:  []string{"cut"},
		},
		{
			name: "an item gets its list",
			pod:  "=item one\n\nThe first.",
			want: []string{"<dl>", "<dt>one</dt>", "The first."},
		},
		{
			name: "a link to a module",
			pod:  "=pod\n\nSee L<Foo::Bar>.",
			want: []string{`<a data-ref="Foo::Bar">Foo::Bar</a>`},
			not:  []string{"href", "metacpan"},
		},
		{
			name: "a link to a module's section",
			pod:  "=pod\n\nSee L<the size|Foo::Bar/size>.",
			want: []string{`<a data-ref="Foo::Bar" data-section="size">the size</a>`},
			not:  []string{"href"},
		},
		{
			name: "a link to a section of the same document",
			pod:  "=pod\n\nSee L</Usage Notes>.",
			want: []string{`<a data-section="Usage Notes">`},
			not:  []string{"href", "data-ref"},
		},
		{
			name: "a section's own text, escaped",
			pod:  `=pod` + "\n\n" + `See L<Foo/it's "q" & <b>>.`,
			want: []string{`<a data-ref="Foo" data-section="it&#39;s &quot;q&quot; &amp; &lt;b">`},
		},
		{
			name: "web links keep their href",
			pod:  "=pod\n\nL<the site|https://example.com/a?b=1&c=2> and L<http://example.org>",
			want: []string{`<a href="https://example.com/a?b=1&amp;c=2">the site</a>`, `<a href="http://example.org">`},
		},
		{
			name: "other links keep only their text",
			pod:  "=pod\n\nL<javascript:alert(1)>, L<x|javascript:alert(1)>, L<mailto:a@b.c>, L<data:text/html,x>, L<crontab(5)>",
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
	}
	blocks := make([]DocBlock, len(tests))
	for i, tt := range tests {
		blocks[i] = DocBlock{tt.name, tt.pod}
	}
	blocks = append(blocks, DocBlock{"code", "# not POD\n\n=head1 X"}, DocBlock{"empty", ""})
	records, err := p.Render(context.Background(), "lib/Foo.pm", "abc", blocks)
	if err != nil {
		t.Fatal(err)
	}
	for i, tt := range tests {
		if records[i].Status != RecordOK {
			t.Errorf("%s: %+v", tt.name, records[i])
			continue
		}
		for _, w := range tt.want {
			if !strings.Contains(records[i].Text, w) {
				t.Errorf("%s: %q does not have %q", tt.name, records[i].Text, w)
			}
		}
		for _, n := range tt.not {
			if strings.Contains(records[i].Text, n) {
				t.Errorf("%s: %q has %q", tt.name, records[i].Text, n)
			}
		}
	}
	for _, r := range records[len(tests):] {
		if r.Status != RecordNone {
			t.Errorf("documentation that does not start with a POD command is none: %+v", r)
		}
	}
}
