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
			name: "links keep only their text",
			pod:  "=head1 SEE ALSO\n\nL<Foo::Bar> and L<the site|https://example.com/>.",
			want: []string{"<a>Foo::Bar</a>", "<a>the site</a>"},
			not:  []string{"href", "example.com"},
		},
		{
			name: "no ids",
			pod:  "=head1 NAME\n\nFoo",
			want: []string{"<h1>NAME</h1>"},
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
