// Command gen copies the repository's shared files (the page, the skills, the
// standards and the shipped language plugins) into files/ beside this package, so share.go can embed them:
// go:embed reads no symlinks and nothing outside the module. The copies are
// gitignored and remade on every run (go generate, or make go).
//
// go:embed keeps no file modes, so gen also writes files/executables: the
// path of each copied file that is executable, one per line, for share to
// restore when it writes files out to disk (a plugin's render command).
package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// What the binary serves or ships, relative to the repository root.
var shared = []string{"ux/html", "ux/css", "ux/js", "skills", "standards", "languages"}

func main() {
	// It removes ./files, so it runs only beside share.go, as go generate
	// runs it.
	if _, err := os.Stat("share.go"); err != nil {
		log.Fatal("gen: run it in internal/share (go generate ./...): ", err)
	}
	root := filepath.Join("..", "..", "..")
	if err := os.RemoveAll("files"); err != nil {
		log.Fatal(err)
	}
	var executables []string
	for _, dir := range shared {
		if err := copyTree(filepath.Join(root, dir), filepath.Join("files", dir), dir, &executables); err != nil {
			log.Fatal(err)
		}
	}
	slices.Sort(executables)
	list := strings.Join(executables, "\n")
	if list != "" {
		list += "\n"
	}
	if err := os.WriteFile(filepath.Join("files", "executables"), []byte(list), 0o644); err != nil {
		log.Fatal(err)
	}
}

// copyTree copies the directory from to to, adding to executables the
// path (under name, with '/' separators) of each executable file.
func copyTree(from, to, name string, executables *[]string) error {
	return filepath.WalkDir(from, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, path)
		if err != nil {
			return err
		}
		dest := filepath.Join(to, rel)
		if d.IsDir() {
			return os.MkdirAll(dest, 0o755)
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if info.Mode().Perm()&0o111 != 0 {
			*executables = append(*executables, name+"/"+filepath.ToSlash(rel))
		}
		return copyFile(path, dest)
	})
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(to)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
