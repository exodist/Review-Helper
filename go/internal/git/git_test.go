package git

import (
	"reflect"
	"strings"
	"testing"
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
