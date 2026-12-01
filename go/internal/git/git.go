// Package git reads and writes a review's repository: every git command and
// option the backend uses is here, and nothing else runs git. Runs isolate
// git from the user's and the system's configuration (except User) and from
// the pathspec-mode variables, and diffs follow the format's diff
// convention (standards/FORMAT.md, "Diff convention").
package git

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// diffOptions are the options of every diff that line anchors count from.
var diffOptions = []string{
	"--no-ext-diff", "--no-color", "--no-textconv", "--indent-heuristic",
	"--diff-algorithm=histogram", "--find-renames", "-U3",
	"--src-prefix=a/", "--dst-prefix=b/",
}

// Status is what a change did to a file.
type Status string

// The statuses a change can have. A type change counts as a modification
// and a copy as an addition.
const (
	Added    Status = "A"
	Deleted  Status = "D"
	Modified Status = "M"
	Renamed  Status = "R"
)

var statuses = map[byte]Status{'A': Added, 'D': Deleted, 'M': Modified, 'R': Renamed, 'T': Modified, 'C': Added}

// Repo is a worktree of a git repository.
type Repo struct {
	Root      string // the worktree's top directory
	GitDir    string
	CommonDir string

	emptyTree func() (string, error)
}

// Change is one file that differs between two revisions.
type Change struct {
	Path    string
	OldPath string // a rename's old path, else ""
	Status  Status
	// OldID and NewID are the object ids on each side, "" where the file
	// is absent: a blob, or a commit for a submodule.
	OldID, NewID string
}

// Commit is a commit with its parents, first parent first.
type Commit struct {
	Revision string
	Parents  []string
}

// Info describes a commit.
type Info struct {
	Revision string
	Parent   string // the first parent, "" for a root commit
	Subject  string
	Message  string
	Author   string // "Name <email>"
	Authored int64
}

// Entry is one file in a revision's tree.
type Entry struct {
	Path string
	ID   string // its blob's id
}

// UnknownRevisionError is returned for a name that names no commit.
type UnknownRevisionError struct{ Name string }

func (e *UnknownRevisionError) Error() string { return fmt.Sprintf("unknown revision '%s'", e.Name) }

var blobID = regexp.MustCompile(`^[0-9a-f]{4,64}$`)

// Find returns the repository holding dir.
func Find(dir string) (*Repo, error) {
	st, err := os.Stat(dir)
	if err != nil || !st.IsDir() {
		return nil, fmt.Errorf("no such directory: %s", dir)
	}
	if dir, err = filepath.EvalSymlinks(dir); err != nil {
		return nil, fmt.Errorf("find repository: %w", err)
	}
	if dir, err = filepath.Abs(dir); err != nil {
		return nil, fmt.Errorf("find repository: %w", err)
	}
	out, err := gitIn(dir, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--is-inside-git-dir")
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimRight(out, "\n"), "\n")
	if len(lines) < 3 {
		return nil, fmt.Errorf("not inside a git worktree: %s", dir)
	}
	gitDir, commonDir := lines[0], lines[1]
	var root string
	if lines[2] == "true" {
		if root, err = rootFromGitDir(gitDir, commonDir); err != nil {
			return nil, err
		}
	} else {
		top, err := gitIn(dir, "rev-parse", "--show-toplevel")
		if err != nil {
			return nil, err
		}
		root, _, _ = strings.Cut(top, "\n")
	}
	r := &Repo{Root: root, GitDir: gitDir, CommonDir: commonDir}
	r.emptyTree = sync.OnceValues(func() (string, error) {
		out, err := r.git("hash-object", "-t", "tree", os.DevNull)
		return strings.TrimRight(out, "\n"), err
	})
	return r, nil
}

// MainRoot is the top directory of the repository's main worktree: the
// first one git lists.
func (r *Repo) MainRoot() (string, error) {
	out, err := r.git("worktree", "list", "--porcelain")
	if err != nil {
		return "", err
	}
	first, _, _ := strings.Cut(out, "\n")
	root, ok := strings.CutPrefix(first, "worktree ")
	if !ok {
		return "", errors.New("a bare repository has no main worktree")
	}
	return root, nil
}

// Resolve returns the full id of the commit name names.
func (r *Repo) Resolve(name string) (string, error) {
	out, code, errText, err := r.run("rev-parse", "--verify", "--quiet", "--end-of-options", name+"^{commit}")
	switch {
	case err != nil:
		return "", err
	case code == 1:
		return "", &UnknownRevisionError{Name: name}
	case code != 0:
		return "", fmt.Errorf("git rev-parse failed: %s", errText)
	}
	return strings.TrimRight(string(out), "\n"), nil
}

// EmptyRevision is the id of the empty tree, the revision before any.
func (r *Repo) EmptyRevision() (string, error) { return r.emptyTree() }

// MergeBase is where one and two meet, "" when they share no history.
func (r *Repo) MergeBase(one, two string) (string, error) {
	out, code, errText, err := r.run("merge-base", "--end-of-options", one, two)
	switch {
	case err != nil:
		return "", err
	case code == 1:
		return "", nil
	case code != 0:
		return "", fmt.Errorf("git merge-base failed: %s", errText)
	}
	return strings.TrimRight(string(out), "\n"), nil
}

// Commits lists the commits in head but not base, oldest first, each after
// its parents.
func (r *Repo) Commits(base, head string) ([]Commit, error) {
	out, err := r.git("rev-list", "--reverse", "--topo-order", "--parents", "--end-of-options", base+".."+head)
	if err != nil {
		return nil, err
	}
	var commits []Commit
	for line := range strings.Lines(out) {
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		commits = append(commits, Commit{Revision: f[0], Parents: f[1:]})
	}
	return commits, nil
}

// Parents lists a commit's parents, first parent first.
func (r *Repo) Parents(sha string) ([]string, error) {
	out, err := r.git("rev-list", "--parents", "-n", "1", "--end-of-options", sha)
	if err != nil {
		return nil, err
	}
	f := strings.Fields(out)
	if len(f) == 0 {
		return []string{}, nil
	}
	return f[1:], nil
}

// Info describes a commit.
func (r *Repo) Info(sha string) (Info, error) {
	out, err := r.git("log", "-1", "--no-show-signature", "--format=%H%x00%P%x00%an%x20<%ae>%x00%at%x00%s%x00%B", "--end-of-options", sha)
	if err != nil {
		return Info{}, err
	}
	f := strings.SplitN(out, "\x00", 6)
	if len(f) < 6 {
		return Info{}, fmt.Errorf("unexpected git log output for %s", sha)
	}
	authored, err := strconv.ParseInt(f[3], 10, 64)
	if err != nil {
		return Info{}, fmt.Errorf("commit %s: author time: %w", sha, err)
	}
	parent, _, _ := strings.Cut(f[1], " ")
	return Info{
		Revision: f[0],
		Parent:   parent,
		Author:   f[2],
		Authored: authored,
		Subject:  f[4],
		Message:  strings.TrimRight(f[5], "\n") + "\n",
	}, nil
}

// Changes lists the files that differ between two revisions, renames
// found.
func (r *Repo) Changes(from, to string) ([]Change, error) {
	raw, err := r.gitBytes("diff-tree", "-r", "-z", "-M", "--raw", from, to, "--")
	if err != nil {
		return nil, err
	}
	return parseRaw(raw)
}

// CommitsPaths lists every path the commits changed, each against its
// first parent (a root commit against nothing), sorted, in one run. A
// rename counts as its old path and its new.
func (r *Repo) CommitsPaths(commits []Commit) ([]string, error) {
	if len(commits) == 0 {
		return []string{}, nil
	}
	var in bytes.Buffer
	for _, c := range commits {
		in.WriteString(c.Revision)
		if len(c.Parents) > 0 {
			in.WriteString(" " + c.Parents[0])
		}
		in.WriteString("\n")
	}
	out, code, errText, err := runInput(r.Root, &in, "diff-tree", "--stdin", "--root", "-r", "-z", "--no-renames", "--name-only", "--no-commit-id")
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("git diff-tree --stdin failed: %s", strings.TrimSpace(errText))
	}
	var paths []string
	for p := range strings.SplitSeq(string(out), "\x00") {
		if p != "" {
			paths = append(paths, p)
		}
	}
	slices.Sort(paths)
	return slices.Compact(paths), nil
}

// Diff is one file's diff between two revisions, by the format's diff
// convention; oldPath, when given, is its path at from.
func (r *Repo) Diff(from, to, path, oldPath string) ([]byte, error) {
	args := append([]string{"diff"}, diffOptions...)
	args = append(args, from, to, "--")
	if oldPath != "" {
		args = append(args, ":(literal)"+oldPath)
	}
	return r.gitBytes(append(args, ":(literal)"+path)...)
}

// Files lists the files at a revision, in git's order: blobs only, so a
// submodule's entry is left out and a symbolic link is a file.
func (r *Repo) Files(rev string) ([]Entry, error) {
	entries, err := r.lsTree(rev)
	if err != nil {
		return nil, err
	}
	var files []Entry
	for _, e := range entries {
		if e.blob {
			files = append(files, e.Entry)
		}
	}
	return files, nil
}

// IDs maps every path at a revision to what is there, as FileID gives it
// for a path that is not a directory.
func (r *Repo) IDs(rev string) (map[string]string, error) {
	entries, err := r.lsTree(rev)
	if err != nil {
		return nil, err
	}
	ids := make(map[string]string, len(entries))
	for _, e := range entries {
		ids[e.Path] = e.ID
	}
	return ids, nil
}

type treeEntry struct {
	Entry
	blob bool // a file, not a submodule's commit
}

func (r *Repo) lsTree(rev string) ([]treeEntry, error) {
	out, err := r.gitBytes("ls-tree", "-r", "-z", "--full-tree", "--end-of-options", rev)
	if err != nil {
		return nil, err
	}
	var entries []treeEntry
	for entry := range strings.SplitSeq(string(out), "\x00") {
		info, path, ok := strings.Cut(entry, "\t")
		if f := strings.Fields(info); ok && len(f) == 3 {
			entries = append(entries, treeEntry{Entry{Path: path, ID: f[2]}, f[1] == "blob"})
		}
	}
	return entries, nil
}

// FileID is the id of what is at path in a revision, "" when nothing is: a
// blob, or a tree or a submodule's commit.
func (r *Repo) FileID(rev, path string) (string, error) {
	out, code, errText, err := r.run("rev-parse", "--verify", "--quiet", "--end-of-options", rev+":"+path)
	switch {
	case err != nil:
		return "", err
	case code == 1:
		return "", nil
	case code != 0:
		return "", fmt.Errorf("git rev-parse failed: %s", errText)
	}
	return strings.TrimRight(string(out), "\n"), nil
}

// BlobID is the id of the file at path in a revision, "" when no file is
// there (nothing, a directory, or a submodule).
func (r *Repo) BlobID(rev, path string) (string, error) {
	id, err := r.FileID(rev, path)
	if err != nil || id == "" {
		return "", err
	}
	ok, err := r.HasBlob(id)
	if err != nil || !ok {
		return "", err
	}
	return id, nil
}

// HasBlob reports whether id names a file content in the repository.
func (r *Repo) HasBlob(id string) (bool, error) {
	if !blobID.MatchString(id) {
		return false, nil
	}
	out, code, _, err := r.run("cat-file", "-t", id)
	if err != nil {
		return false, err
	}
	return code == 0 && string(out) == "blob\n", nil
}

// Blob is a file content by its id.
func (r *Repo) Blob(id string) ([]byte, error) {
	ok, err := r.HasBlob(id)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, fmt.Errorf("no content with id '%s'", id)
	}
	return r.gitBytes("cat-file", "blob", id)
}

// BlobHeads is the first n bytes of each content in ids, by id, read in one
// run: git cat-file --batch takes the ids on its input and sends each
// whole. An id naming no content is left out.
func (r *Repo) BlobHeads(ids []string, n int) (map[string][]byte, error) {
	var in bytes.Buffer
	var asked []string
	for _, id := range ids {
		if blobID.MatchString(id) {
			in.WriteString(id + "\n")
			asked = append(asked, id)
		}
	}
	heads := map[string][]byte{}
	if len(asked) == 0 {
		return heads, nil
	}
	out, code, errText, err := runInput(r.Root, &in, "cat-file", "--batch")
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("git cat-file --batch failed: %s", strings.TrimSpace(errText))
	}
	for _, id := range asked {
		header, rest, ok := bytes.Cut(out, []byte("\n"))
		if !ok {
			return nil, errors.New("git cat-file --batch ended early")
		}
		out = rest
		fields := strings.Fields(string(header))
		if len(fields) != 3 || fields[1] != "blob" {
			continue // missing, or not a file content
		}
		size, err := strconv.Atoi(fields[2])
		if err != nil || size+1 > len(out) {
			return nil, fmt.Errorf("git cat-file --batch: bad header %q", header)
		}
		heads[id] = bytes.Clone(out[:min(size, n)])
		out = out[size+1:]
	}
	return heads, nil
}

// Roots are the root commits (commits with no parent) reachable from rev,
// as full ids in code-point order.
func (r *Repo) Roots(rev string) ([]string, error) {
	out, err := r.git("rev-list", "--max-parents=0", "--end-of-options", rev)
	if err != nil {
		return nil, err
	}
	roots := strings.Fields(out)
	slices.Sort(roots)
	return roots, nil
}

// TreeItem is one entry of a tree listed recursively: a file, a symbolic
// link or a submodule.
type TreeItem struct {
	Path string
	Mode string // 100644, 100755, 120000 (a symbolic link) or 160000 (a submodule)
	ID   string
}

// Executable reports whether the item is an executable file.
func (i TreeItem) Executable() bool { return i.Mode == "100755" }

// Symlink reports whether the item is a symbolic link.
func (i TreeItem) Symlink() bool { return i.Mode == "120000" }

// Submodule reports whether the item is a submodule's entry.
func (i TreeItem) Submodule() bool { return i.Mode == "160000" }

// Tree lists every entry under the directory dir at rev, recursively, in
// git's order; none when nothing is there.
func (r *Repo) Tree(rev, dir string) ([]TreeItem, error) {
	out, err := r.gitBytes("ls-tree", "-r", "-z", "--full-tree", "--end-of-options", rev, "--", dir)
	if err != nil {
		return nil, err
	}
	var items []TreeItem
	prefix := strings.TrimSuffix(dir, "/") + "/"
	for entry := range strings.SplitSeq(string(out), "\x00") {
		info, path, ok := strings.Cut(entry, "\t")
		if f := strings.Fields(info); ok && len(f) == 3 && strings.HasPrefix(path, prefix) {
			items = append(items, TreeItem{Path: path, Mode: f[0], ID: f[2]})
		}
	}
	return items, nil
}

// File is the content of the file at path in a revision, nil when no file
// is there.
func (r *Repo) File(rev, path string) ([]byte, error) {
	out, code, errText, err := r.run("cat-file", "blob", rev+":"+path)
	if err != nil {
		return nil, err
	}
	if code == 0 {
		if out == nil {
			out = []byte{}
		}
		return out, nil
	}
	id, err := r.BlobID(rev, path)
	if err != nil || id == "" {
		return nil, err
	}
	return nil, fmt.Errorf("git cat-file failed: %s", errText)
}

// HashFile stores the working tree's file at path, relative to the
// worktree's top, in the repository and returns its blob id.
func (r *Repo) HashFile(path string) (string, error) {
	file := filepath.Join(r.Root, filepath.FromSlash(path))
	if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() {
		return "", fmt.Errorf("no such file: %s", path)
	}
	out, err := r.git("hash-object", "-w", "--", file)
	return strings.TrimRight(out, "\n"), err
}

// Uncommitted is the files under dir (relative to the worktree's top) that
// are not committed as they are: untracked, added, or changed since the
// last commit. Paths are relative to the worktree's top. Ignored files are
// not listed.
func (r *Repo) Uncommitted(dir string) ([]string, error) {
	out, err := r.git("status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", ":(literal)"+dir)
	if err != nil {
		return nil, err
	}
	var paths []string
	for entry := range strings.SplitSeq(out, "\x00") {
		// "XY path": two status letters and a space.
		if len(entry) > 3 {
			paths = append(paths, entry[3:])
		}
	}
	return paths, nil
}

// User is the user's identity in this repository, "Name <email>", either
// part alone, or "". Unlike every other run it reads the user's own
// configuration, where their name and email live.
func (r *Repo) User() string {
	var parts []string
	for _, key := range []string{"name", "email"} {
		out, err := exec.Command("git", "-C", r.Root, "config", "--get", "user."+key).Output()
		if err != nil {
			continue
		}
		v := strings.TrimSpace(string(out))
		if v == "" {
			continue
		}
		if key == "email" {
			v = "<" + v + ">"
		}
		parts = append(parts, v)
	}
	return strings.Join(parts, " ")
}

func (r *Repo) git(args ...string) (string, error) {
	out, err := r.gitBytes(args...)
	return string(out), err
}

func (r *Repo) gitBytes(args ...string) ([]byte, error) {
	out, code, errText, err := r.run(args...)
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("git %s failed: %s", strings.Join(args, " "), strings.TrimSpace(errText))
	}
	return out, nil
}

func (r *Repo) run(args ...string) ([]byte, int, string, error) {
	return run(r.Root, args...)
}

func gitIn(dir string, args ...string) (string, error) {
	out, code, errText, err := run(dir, args...)
	if err != nil {
		return "", err
	}
	if code != 0 {
		return "", fmt.Errorf("not inside a git worktree: %s\n%s", dir, strings.TrimSpace(errText))
	}
	return string(out), nil
}

// rootFromGitDir is the worktree of a git directory, for a command run
// inside one.
func rootFromGitDir(gitDir, commonDir string) (string, error) {
	// A git directory that names its worktree (core.worktree, as a
	// submodule's does) answers this; a repository's own .git and a linked
	// worktree's git directory do not.
	out, code, _, err := run(gitDir, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", err
	}
	root := strings.TrimRight(string(out), "\n")
	if code != 0 || root == "" {
		if gitDir == commonDir {
			root = filepath.Dir(gitDir)
		} else {
			data, err := os.ReadFile(filepath.Join(gitDir, "gitdir"))
			if err != nil {
				return "", fmt.Errorf("cannot find the worktree of %s: %w", gitDir, err)
			}
			dotGit, _, _ := strings.Cut(string(data), "\n")
			// Relative when the worktree was added with --relative-paths.
			if !filepath.IsAbs(dotGit) {
				dotGit = filepath.Join(gitDir, dotGit)
			}
			root = filepath.Dir(filepath.Clean(dotGit))
			if real, err := filepath.EvalSymlinks(root); err == nil {
				root = real
			}
		}
	}
	check, code := "", 1
	if st, err := os.Stat(root); err == nil && st.IsDir() {
		out, c, _, err := run(root, "rev-parse", "--path-format=absolute", "--git-dir")
		if err != nil {
			return "", err
		}
		check, code = strings.TrimRight(string(out), "\n"), c
	}
	if code != 0 || check != gitDir {
		return "", fmt.Errorf("cannot find the worktree of %s", gitDir)
	}
	return root, nil
}

// parseRaw reads diff-tree --raw -z output.
func parseRaw(raw []byte) ([]Change, error) {
	tokens := strings.Split(string(raw), "\x00")
	if n := len(tokens); n > 0 && tokens[n-1] == "" {
		tokens = tokens[:n-1]
	}
	var changes []Change
	for i := 0; i < len(tokens); {
		head := tokens[i]
		i++
		f := strings.Fields(strings.TrimPrefix(head, ":"))
		if !strings.HasPrefix(head, ":") || len(f) < 5 || f[4] == "" {
			return nil, fmt.Errorf("unexpected diff line '%s'", head)
		}
		code := f[4][0]
		status, ok := statuses[code]
		if !ok {
			return nil, fmt.Errorf("unexpected diff status '%c'", code)
		}
		c := Change{Status: status, OldID: objectID(f[2]), NewID: objectID(f[3])}
		if code == 'R' || code == 'C' {
			if i >= len(tokens) {
				return nil, errors.New("truncated diff output")
			}
			if code == 'R' {
				c.OldPath = tokens[i]
			}
			i++
		}
		if i >= len(tokens) {
			return nil, errors.New("truncated diff output")
		}
		c.Path = tokens[i]
		i++
		changes = append(changes, c)
	}
	return changes, nil
}

// objectID is a raw diff's object id, "" for the all-zero id of a side
// that has no file.
func objectID(id string) string {
	if strings.Trim(id, "0") == "" {
		return ""
	}
	return id
}

// run runs git in dir, isolated from the user's and the system's
// configuration, and returns its output, exit status and error output.
func run(dir string, args ...string) ([]byte, int, string, error) {
	return runInput(dir, nil, args...)
}

// runInput is run with stdin as git's input (none when nil).
func runInput(dir string, stdin io.Reader, args ...string) ([]byte, int, string, error) {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Stdin = stdin
	env := make([]string, 0, len(os.Environ())+2)
	for _, e := range os.Environ() {
		switch k, _, _ := strings.Cut(e, "="); k {
		case "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL",
			// Pathspec modes would change what :(literal) means.
			"GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS":
			continue
		}
		env = append(env, e)
	}
	cmd.Env = append(env, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull)
	var out, errBuf bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errBuf
	err := cmd.Run()
	var exit *exec.ExitError
	switch {
	case err == nil:
		return out.Bytes(), 0, errBuf.String(), nil
	case errors.As(err, &exit):
		code := exit.ExitCode()
		if code < 0 {
			code = 255
		}
		return out.Bytes(), code, errBuf.String(), nil
	default:
		return nil, 0, "", fmt.Errorf("exec git: %w", err)
	}
}
