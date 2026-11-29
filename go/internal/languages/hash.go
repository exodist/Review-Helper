package languages

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"slices"
)

// hashFile is one file of a plugin, for its content hash.
type hashFile struct {
	path       string // relative to the plugin's directory, '/' separated
	executable bool
	content    []byte
}

// contentHash is a plugin's content hash (standards/PLUGINS.md, 7.3.3):
// "sha256:" and the SHA-256, in lowercase hex, of each file in code-point
// order of its path: the path, NUL, 755 or 644, NUL, the content's length
// in bytes, NUL, then the content.
func contentHash(files []hashFile) string {
	files = slices.Clone(files)
	slices.SortFunc(files, func(a, b hashFile) int { return cmp.Compare(a.path, b.path) })
	h := sha256.New()
	for _, f := range files {
		mode := "644"
		if f.executable {
			mode = "755"
		}
		fmt.Fprintf(h, "%s\x00%s\x00%d\x00", f.path, mode, len(f.content))
		h.Write(f.content)
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil))
}

// ContentHash is the plugin's content hash: a repository plugin's at the
// trusted revision, an installed plugin's over its directory, computed
// once. "" when it cannot be read.
func (p *Plugin) ContentHash() string {
	if p.Set == Repository {
		return p.Hash
	}
	p.hashOnce.Do(func() { p.Hash = p.hashDir() })
	return p.Hash
}

// hashDir hashes every file under the plugin's directory. A symbolic link
// to a file counts as that file; one to a directory is not followed.
func (p *Plugin) hashDir() string {
	var files []hashFile
	err := fs.WalkDir(p.fsys, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		info, err := fs.Stat(p.fsys, name)
		if err != nil || !info.Mode().IsRegular() {
			return nil
		}
		content, err := fs.ReadFile(p.fsys, name)
		if err != nil {
			return err
		}
		exec := info.Mode().Perm()&0o111 != 0
		if p.executable != nil {
			exec = p.executable(name)
		}
		files = append(files, hashFile{path: name, executable: exec, content: content})
		return nil
	})
	if err != nil {
		return ""
	}
	return contentHash(files)
}
