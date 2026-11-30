package languages

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/git"
)

// RepositoryDir is where the reviewed repository keeps its plugins
// (standards/PLUGINS.md, 7.1).
const RepositoryDir = ".review-helper/languages"

// RepositorySet is how a command reads the repository set
// (standards/PLUGINS.md, 7.3): from which repository and trusted revision,
// whether runnable parts may load, and the trust record.
type RepositorySet struct {
	Repo *git.Repo
	// Rev is the trusted revision, a full commit id.
	Rev string
	// Identity is the repository's: its root commits reachable from Rev,
	// in code-point order.
	Identity []string
	// Runnable is --repo-languages: load the runnable parts of trusted
	// plugins.
	Runnable bool
	// Record is the trust record; when nil, it is read from RecordPath
	// once the set is found to hold a plugin.
	Record *TrustRecord
}

// NewRepositorySet reads the repository's identity at the trusted
// revision rev.
func NewRepositorySet(repo *git.Repo, rev string, runnable bool) (*RepositorySet, error) {
	identity, err := repo.Roots(rev)
	if err != nil {
		return nil, err
	}
	return &RepositorySet{Repo: repo, Rev: rev, Identity: identity, Runnable: runnable}, nil
}

// read reads each plugin of the repository set at the trusted revision:
// its files from git, hashed, then written to a directory of the
// backend's own to be read (and, its runnable parts loaded, run) from
// there. A plugin holding a symbolic link or a submodule is not read: it
// has a load error.
func (r *RepositorySet) read(hljs map[string]bool) ([]*Plugin, error) {
	items, err := r.Repo.Tree(r.Rev, RepositoryDir)
	if err != nil {
		return nil, err
	}
	byName := map[string][]git.TreeItem{}
	var names []string
	for _, item := range items {
		rel := strings.TrimPrefix(item.Path, RepositoryDir+"/")
		name, _, inDir := strings.Cut(rel, "/")
		if strings.HasPrefix(name, ".") || (!inDir && !item.Symlink() && !item.Submodule()) {
			continue // a file beside the plugins is none
		}
		if _, ok := byName[name]; !ok {
			names = append(names, name)
		}
		byName[name] = append(byName[name], item)
	}
	slices.Sort(names)
	if len(names) > 0 && r.Record == nil {
		if r.Record, err = ReadRecord(RecordPath()); err != nil {
			return nil, err
		}
	}

	var plugins []*Plugin
	for _, name := range names {
		p, err := r.readPlugin(name, byName[name], hljs)
		if err != nil {
			return nil, err
		}
		plugins = append(plugins, p)
	}
	return plugins, nil
}

func (r *RepositorySet) readPlugin(name string, items []git.TreeItem, hljs map[string]bool) (*Plugin, error) {
	dir := path.Join(RepositoryDir, name)
	p := &Plugin{Name: name, Set: Repository, Dir: dir}
	var files []hashFile
	for _, item := range items {
		rel := strings.TrimPrefix(strings.TrimPrefix(item.Path, dir), "/")
		where := dir
		if rel != "" {
			where += "/" + rel
		}
		switch {
		case item.Symlink():
			p.addError("%s is a symbolic link; a repository plugin may hold none", where)
			continue
		case item.Submodule():
			p.addError("%s is a submodule; a repository plugin may hold none", where)
			continue
		}
		content, err := r.Repo.Blob(item.ID)
		if err != nil {
			return nil, err
		}
		files = append(files, hashFile{path: rel, executable: item.Executable(), content: content})
	}
	if !p.Loadable() {
		return p, nil
	}
	p.Hash = contentHash(files)
	p.Trusted = r.Record.Trusts(r.Identity, name, p.Hash)
	p.Runnable = r.Runnable && p.Trusted

	disk, err := extractPlugin(name, p.Hash, files)
	if err != nil {
		return nil, fmt.Errorf("repository plugin %s: %w", name, err)
	}
	p.fsys = os.DirFS(disk)
	p.disk = func() (string, error) { return disk, nil }
	return readPluginAs(p, !p.Runnable, hljs), nil
}

// extractPlugin writes a repository plugin's files to a cache directory
// named by its name and content hash, once, and returns the plugin's
// directory there. The copy is made beside it and renamed into place, so
// a run never sees another's half-written copy.
func extractPlugin(name, hash string, files []hashFile) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	parent := filepath.Join(cache, "review-helper-go", "repository")
	root := filepath.Join(parent, name+"-"+strings.TrimPrefix(hash, "sha256:"))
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
	if err := os.Mkdir(filepath.Join(tmp, name), 0o755); err != nil {
		return "", err
	}
	for _, f := range files {
		dest := filepath.Join(tmp, name, filepath.FromSlash(f.path))
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return "", err
		}
		mode := os.FileMode(0o644)
		if f.executable {
			mode = 0o755
		}
		if err := os.WriteFile(dest, f.content, mode); err != nil {
			return "", err
		}
		// WriteFile's mode passes through the umask.
		if err := os.Chmod(dest, mode); err != nil {
			return "", err
		}
	}
	if err := os.WriteFile(filepath.Join(tmp, "complete"), nil, 0o644); err != nil {
		return "", err
	}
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
