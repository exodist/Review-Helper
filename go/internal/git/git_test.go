package git

import (
	"reflect"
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
