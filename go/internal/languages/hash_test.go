package languages

import (
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestContentHash(t *testing.T) {
	// printf 'a.txt\0' '644\0' '3\0' 'abc' 'b/run\0' '755\0' '2\0' 'hi' | sha256sum
	const want = "sha256:2c23356e9a448c49c97e10936eb78e765176c050336509eb07e9edad328e864a"
	tests := []struct {
		name  string
		files []hashFile
		want  string
	}{
		{"in order", []hashFile{{"a.txt", false, []byte("abc")}, {"b/run", true, []byte("hi")}}, want},
		{"any order given", []hashFile{{"b/run", true, []byte("hi")}, {"a.txt", false, []byte("abc")}}, want},
		{"a mode counts", []hashFile{{"a.txt", false, []byte("abc")}, {"b/run", false, []byte("hi")}}, ""},
		{"a content counts", []hashFile{{"a.txt", false, []byte("abd")}, {"b/run", true, []byte("hi")}}, ""},
	}
	for _, tt := range tests {
		got := contentHash(tt.files)
		if tt.want != "" && got != tt.want {
			t.Errorf("%s: %s, want %s", tt.name, got, tt.want)
		}
		if tt.want == "" && got == want {
			t.Errorf("%s: the same hash", tt.name)
		}
	}
	// Code-point order of the whole path: "a.txt" (.) before "a/b" (/).
	order := contentHash([]hashFile{{"a/b", false, nil}, {"a.txt", false, nil}})
	if order != contentHash([]hashFile{{"a.txt", false, nil}, {"a/b", false, nil}}) {
		t.Error("the order given changes the hash")
	}
}

func TestInstalledContentHash(t *testing.T) {
	// A plugin on disk: its files' modes from the file system.
	dir := t.TempDir()
	write := func(name, content string, mode os.FileMode) {
		t.Helper()
		p := filepath.Join(dir, "x", name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), mode); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(p, mode); err != nil {
			t.Fatal(err)
		}
	}
	write("language.json", `{"format":1,"name":"x","title":"X"}`, 0o644)
	write("files.json", `{}`, 0o644)
	write("bin/run", "hi", 0o755)
	if err := os.Symlink("files.json", filepath.Join(dir, "x", "link.json")); err != nil {
		t.Fatal(err)
	}
	p := Load([]Source{DirSource(User, dir)}, hljs).Lookup("x")
	want := contentHash([]hashFile{
		{"language.json", false, []byte(`{"format":1,"name":"x","title":"X"}`)},
		{"files.json", false, []byte(`{}`)},
		{"bin/run", true, []byte("hi")},
		{"link.json", false, []byte(`{}`)}, // a link to a file counts as the file
	})
	if got := p.ContentHash(); got != want {
		t.Errorf("on disk: %s, want %s", got, want)
	}

	// A plugin whose files keep no modes: its source says which are
	// executable.
	fsys := fstest.MapFS{}
	plugin(fsys, "y", `{}`, manifest("y"))
	fsys["y/run"] = &fstest.MapFile{Data: []byte("hi")}
	src := source(Shipped, "s", fsys)
	src.Executable = func(name string) bool { return name == "y/run" }
	p = Load([]Source{src}, hljs).Lookup("y")
	want = contentHash([]hashFile{{"files.json", false, []byte(`{}`)}, {"language.json", false, []byte(manifest("y"))}, {"run", true, []byte("hi")}})
	if got := p.ContentHash(); got != want {
		t.Errorf("embedded: %s, want %s", got, want)
	}

	// The shipped Perl plugin's render command is executable.
	perl := LoadShipped().Lookup("perl")
	if h := perl.ContentHash(); len(h) != len("sha256:")+64 {
		t.Errorf("the shipped perl: %q", h)
	}
}
