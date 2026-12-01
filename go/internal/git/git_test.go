package git

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

func TestParseRaw(t *testing.T) {
	zero := strings.Repeat("0", 40)
	a, b := strings.Repeat("a", 40), strings.Repeat("b", 40)
	raw := strings.Join([]string{
		":100644 100644 " + a + " " + b + " M", "lib/Foo.pm",
		":000000 100644 " + zero + " " + b + " A", "new file.txt",
		":100644 000000 " + a + " " + zero + " D", "gone.txt",
		":100644 100644 " + a + " " + b + " R087", "old/name.pm", "new/name.pm",
		":100644 100644 " + a + " " + a + " C100", "src.txt", "copy.txt",
		":100644 120000 " + a + " " + b + " T", "link",
		"",
	}, "\x00")
	got, err := parseRaw([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	want := []Change{
		{Path: "lib/Foo.pm", Status: Modified, OldID: a, NewID: b},
		{Path: "new file.txt", Status: Added, NewID: b},
		{Path: "gone.txt", Status: Deleted, OldID: a},
		{Path: "new/name.pm", OldPath: "old/name.pm", Status: Renamed, OldID: a, NewID: b},
		{Path: "copy.txt", Status: Added, OldID: a, NewID: a},
		{Path: "link", Status: Modified, OldID: a, NewID: b},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("parseRaw:\n got %+v\nwant %+v", got, want)
	}

	for _, bad := range []string{"M\x00x\x00", ":100644 100644 a b X\x00x\x00", ":100644 100644 a b R100\x00old\x00"} {
		if _, err := parseRaw([]byte(bad)); err == nil {
			t.Errorf("parseRaw(%q) should fail", bad)
		}
	}
}

func TestBlobHeads(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\ntwo\n"), "b.bin": testrepo.Text("\x00\x01"), "empty": testrepo.Text("")})
	r, err := Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	ids, err := r.IDs("HEAD")
	if err != nil {
		t.Fatal(err)
	}
	heads, err := r.BlobHeads([]string{ids["a.txt"], ids["b.bin"], ids["empty"], strings.Repeat("0", 40), "nope"}, 5)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][]byte{ids["a.txt"]: []byte("one\nt"), ids["b.bin"]: []byte("\x00\x01"), ids["empty"]: {}}
	if !reflect.DeepEqual(heads, want) {
		t.Errorf("BlobHeads = %q, want %q", heads, want)
	}
	if heads, err := r.BlobHeads(nil, 5); err != nil || len(heads) != 0 {
		t.Errorf("none asked: %q %v", heads, err)
	}
}

func TestRootsAndTree(t *testing.T) {
	dir := testrepo.New(t)
	first := testrepo.Commit(t, dir, "One", map[string]*string{"d/a": testrepo.Text("a"), "d/sub/b": testrepo.Text("b"), "dx": testrepo.Text("x")})
	testrepo.Git(t, dir, "checkout", "-q", "--orphan", "other")
	second := testrepo.Commit(t, dir, "Two", map[string]*string{"e": testrepo.Text("e")})
	testrepo.Git(t, dir, "merge", "-q", "--allow-unrelated-histories", "-m", "Merge", "main")
	testrepo.Git(t, dir, "update-index", "--chmod=+x", "d/a")
	testrepo.Git(t, dir, "commit", "-q", "-m", "Exec")
	r, err := Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	roots, err := r.Roots("HEAD")
	want := []string{first, second}
	if second < first {
		want = []string{second, first}
	}
	if err != nil || !reflect.DeepEqual(roots, want) {
		t.Errorf("Roots = %v %v, want %v", roots, err, want)
	}
	if roots, _ := r.Roots("main"); !reflect.DeepEqual(roots, []string{first}) {
		t.Errorf("Roots(main) = %v", roots)
	}

	tests := []struct {
		dir  string
		want []string
	}{
		{"d", []string{"d/a 100755", "d/sub/b 100644"}},
		{"d/", []string{"d/a 100755", "d/sub/b 100644"}},
		{"none", nil},
		{"dx", nil}, // a file is no directory
	}
	for _, tt := range tests {
		items, err := r.Tree("HEAD", tt.dir)
		var got []string
		for _, i := range items {
			got = append(got, i.Path+" "+i.Mode)
		}
		if err != nil || !reflect.DeepEqual(got, tt.want) {
			t.Errorf("Tree(%s) = %v %v, want %v", tt.dir, got, err, tt.want)
		}
	}
}

func TestCommitsPaths(t *testing.T) {
	dir := testrepo.New(t)
	root := testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("a\n"), "old.txt": testrepo.Text("moves\n")})
	testrepo.Git(t, dir, "mv", "old.txt", "new.txt")
	second := testrepo.Commit(t, dir, "Second", map[string]*string{"b.txt": testrepo.Text("b\n")})
	third := testrepo.Commit(t, dir, "Third", map[string]*string{"a.txt": testrepo.Text("A\n")})
	r, err := Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	got, err := r.CommitsPaths([]Commit{{Revision: root}, {Revision: second, Parents: []string{root}}, {Revision: third, Parents: []string{second}}})
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"a.txt", "b.txt", "new.txt", "old.txt"}; !reflect.DeepEqual(got, want) {
		t.Errorf("CommitsPaths: got %v, want %v", got, want)
	}
	if got, err := r.CommitsPaths(nil); err != nil || len(got) != 0 {
		t.Errorf("CommitsPaths(nil): got %v, %v", got, err)
	}
}

func TestUncommitted(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{
		"d/same": testrepo.Text("same"), "d/changed": testrepo.Text("one"), "d/gone": testrepo.Text("gone"),
		"d/staged": testrepo.Text("one"), "other": testrepo.Text("one"), ".gitignore": testrepo.Text("*.ign\n"),
	})
	testrepo.Write(t, dir, "d/changed", "two")
	testrepo.Write(t, dir, "d/staged", "two")
	testrepo.Git(t, dir, "add", "d/staged")
	testrepo.Git(t, dir, "rm", "-q", "d/gone")
	testrepo.Write(t, dir, "d/new dir/new file", "new")
	testrepo.Write(t, dir, "d/skip.ign", "ignored")
	testrepo.Write(t, dir, "other", "two")
	testrepo.Write(t, dir, "d*", "a pathspec is literal")
	r, err := Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		dir  string
		want []string
	}{
		{"d", []string{"d/changed", "d/gone", "d/new dir/new file", "d/staged"}},
		{"d*", []string{"d*"}},
		{"none", nil},
	}
	for _, tt := range tests {
		got, err := r.Uncommitted(tt.dir)
		slices.Sort(got)
		if err != nil || !reflect.DeepEqual(got, tt.want) {
			t.Errorf("Uncommitted(%q) = %q %v, want %q", tt.dir, got, err, tt.want)
		}
	}
}
