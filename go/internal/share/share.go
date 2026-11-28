// Package share holds the files every backend ships: the review page, the
// agent skills and the standards, copied here by gen and embedded.
package share

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

//go:generate go run ./gen

//go:embed all:files
var files embed.FS

// FS is the shared files, laid out as in the repository: ux/html, ux/css,
// ux/js, skills and standards.
var FS = func() fs.FS {
	sub, err := fs.Sub(files, "files")
	if err != nil {
		panic(err) // "files" is a valid path: fs.Sub cannot fail on it
	}
	return sub
}()

// SkillsDir writes the embedded skills, once, to a cache directory named
// by their content, and returns it: agents link skill directories from
// disk. The copy is made beside the cache directory and renamed into
// place, so a run never sees another's half-written copy.
func SkillsDir() (string, error) {
	skills, err := fs.Sub(FS, "skills")
	if err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	var paths []string
	h := sha256.New()
	err = fs.WalkDir(skills, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(skills, p)
		if err != nil {
			return err
		}
		paths = append(paths, p)
		fmt.Fprintf(h, "%s\x00%d\x00", p, len(b))
		h.Write(b)
		return nil
	})
	if err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}

	cache, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	parent := filepath.Join(cache, "review-helper-go")
	root := filepath.Join(parent, hex.EncodeToString(h.Sum(nil))[:16])
	dir := filepath.Join(root, "skills")
	done := filepath.Join(root, "complete")
	if _, err := os.Stat(done); err == nil {
		return dir, nil
	}
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	tmp, err := os.MkdirTemp(parent, ".skills-")
	if err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	defer os.RemoveAll(tmp) // a no-op once renamed
	for _, p := range paths {
		b, err := fs.ReadFile(skills, p)
		if err != nil {
			return "", fmt.Errorf("skills: %w", err)
		}
		dest := filepath.Join(tmp, "skills", filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return "", fmt.Errorf("skills: %w", err)
		}
		if err := os.WriteFile(dest, b, 0o644); err != nil {
			return "", fmt.Errorf("skills: %w", err)
		}
	}
	if err := os.WriteFile(filepath.Join(tmp, "complete"), nil, 0o644); err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	// MkdirTemp makes the directory 0700; the copy is for agents to read.
	if err := os.Chmod(tmp, 0o755); err != nil {
		return "", fmt.Errorf("skills: %w", err)
	}
	if err := os.Rename(tmp, root); err != nil {
		if _, statErr := os.Stat(done); statErr == nil {
			return dir, nil // another run put its copy in place first
		}
		return "", fmt.Errorf("skills: %w", err)
	}
	return dir, nil
}
