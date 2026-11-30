package share

import (
	"os"
	"path/filepath"
	"testing"
)

// A file executable in the repository is written executable: go:embed
// keeps no modes, so gen lists them.
func TestDirModes(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	if !Executable("languages/perl/render") || Executable("languages/perl/language.json") {
		t.Fatal("the perl plugin's render command is the executable one")
	}
	dir, err := Dir("languages")
	if err != nil {
		t.Fatal(err)
	}
	for file, want := range map[string]os.FileMode{"perl/render": 0o755, "perl/language.json": 0o644} {
		st, err := os.Stat(filepath.Join(dir, file))
		if err != nil {
			t.Fatal(err)
		}
		if got := st.Mode().Perm(); got != want {
			t.Errorf("%s: mode %o, want %o", file, got, want)
		}
	}
}
