// Package share holds the files every backend ships: the review page, the
// agent skills, the standards and the shipped language plugins, copied here
// by gen and embedded.
package share

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

//go:generate go run ./gen

//go:embed all:files
var files embed.FS

// FS is the shared files, laid out as in the repository: ux/html, ux/css,
// ux/js, skills, standards and languages.
var FS = func() fs.FS {
	sub, err := fs.Sub(files, "files")
	if err != nil {
		panic(err) // "files" is a valid path: fs.Sub cannot fail on it
	}
	return sub
}()

// executables is the set of shared files that are executable in the
// repository, by path: go:embed keeps no modes, so gen lists them.
var executables = sync.OnceValue(func() map[string]bool {
	set := map[string]bool{}
	list, _ := fs.ReadFile(FS, "executables") // gen always writes it
	for p := range strings.SplitSeq(string(list), "\n") {
		if p != "" {
			set[p] = true
		}
	}
	return set
})

// Executable reports whether the shared file at path (languages/perl/render)
// is executable in the repository.
func Executable(path string) bool { return executables()[path] }

// SkillsDir writes the embedded skills to disk, as Dir does: agents link
// skill directories from disk.
func SkillsDir() (string, error) { return Dir("skills") }

// Dir writes the embedded directory name (skills, languages), once, to a
// cache directory named by its content, and returns where it is. A file
// executable in the repository is written executable (0755), the rest
// 0644. The copy is made beside the cache directory and renamed into
// place, so a run never sees another's half-written copy.
func Dir(name string) (string, error) {
	sub, err := fs.Sub(FS, name)
	if err != nil {
		return "", fmt.Errorf("%s: %w", name, err)
	}
	dir, err := extract(name, sub)
	if err != nil {
		return "", fmt.Errorf("%s: %w", name, err)
	}
	return dir, nil
}

func extract(name string, sub fs.FS) (string, error) {
	var paths []string
	h := sha256.New()
	err := fs.WalkDir(sub, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(sub, p)
		if err != nil {
			return err
		}
		paths = append(paths, p)
		fmt.Fprintf(h, "%s\x00%o\x00%d\x00", p, mode(name, p), len(b))
		h.Write(b)
		return nil
	})
	if err != nil {
		return "", err
	}

	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	parent := filepath.Join(cache, "review-helper-go")
	root := filepath.Join(parent, hex.EncodeToString(h.Sum(nil))[:16])
	dir := filepath.Join(root, name)
	done := filepath.Join(root, "complete")
	if _, err := os.Stat(done); err == nil {
		return dir, nil
	}
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", err
	}
	tmp, err := os.MkdirTemp(parent, "."+name+"-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp) // a no-op once renamed
	for _, p := range paths {
		b, err := fs.ReadFile(sub, p)
		if err != nil {
			return "", err
		}
		dest := filepath.Join(tmp, name, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(dest, b, mode(name, p)); err != nil {
			return "", err
		}
		// WriteFile's mode passes through the umask.
		if err := os.Chmod(dest, mode(name, p)); err != nil {
			return "", err
		}
	}
	if err := os.WriteFile(filepath.Join(tmp, "complete"), nil, 0o644); err != nil {
		return "", err
	}
	// MkdirTemp makes the directory 0700; the copy is for agents to read.
	if err := os.Chmod(tmp, 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, root); err != nil {
		if _, statErr := os.Stat(done); statErr == nil {
			return dir, nil // another run put its copy in place first
		}
		return "", err
	}
	return dir, nil
}

// mode is the mode a file of the embedded directory name is written with.
func mode(name, p string) fs.FileMode {
	if Executable(name + "/" + p) {
		return 0o755
	}
	return 0o644
}
