package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/git"
)

// ShownContents is every file content the review shows: each file its
// commits change, as it is after each commit and as it was at the start.
// Content id => the path it is shown for.
func (s *Store) ShownContents(target Target) (map[string]string, error) {
	repo := s.repo
	empty, err := repo.EmptyRevision()
	if err != nil {
		return nil, err
	}
	atStart, err := repo.IDs(target.Start)
	if err != nil {
		return nil, err
	}
	paths := map[string]string{}
	for _, commit := range target.Commits {
		from := empty
		if len(commit.Parents) > 0 {
			from = commit.Parents[0]
		}
		changes, err := repo.Changes(from, commit.Revision)
		if err != nil {
			return nil, err
		}
		for _, ch := range changes {
			if ch.NewID != "" {
				paths[ch.NewID] = ch.Path
			}
			old := ch.OldPath
			if old == "" {
				old = ch.Path
			}
			if id := atStart[old]; id != "" {
				if _, seen := paths[id]; !seen {
					paths[id] = ch.Path
				}
			}
		}
	}
	return paths, nil
}

// Uses is what a review uses: the blobs it needs kept, and, when it is
// broken, why.
type Uses struct {
	Blobs map[string]bool
	// Broken, when not "", is why the review is broken: its revisions
	// unknown, no commits, or a file that does not parse. Blobs then
	// holds only what its files that parse name.
	Broken string
}

// The parts of a review's files that name blobs. Each is read leniently:
// a field of another type is skipped, as a file that parses but does not
// fit its shape breaks nothing here (check reports it).
type (
	anchorRef struct {
		Blob string `json:"blob"`
		Path string `json:"path"`
	}
	notesBlobs struct {
		Anchors []json.RawMessage `json:"anchors"`
	}
	commentBlob struct {
		Anchor json.RawMessage `json:"anchor"`
	}
	seenBlobs struct {
		Files map[string]json.RawMessage `json:"files"`
	}
	stepFile struct {
		Target json.RawMessage `json:"target"`
	}
	stepPath struct {
		Commit *string `json:"commit"`
		Path   string  `json:"path"`
	}
)

// UsedBlobs is every blob the review uses: the contents it shows, the
// blobs its notes, comments and viewed files name, each file its notes and
// comments name at the head and at the start, and each guide step's file
// at the step's commit (else the head) and at the start.
func (s *Store) UsedBlobs() (Uses, error) {
	u := Uses{Blobs: map[string]bool{}}
	paths := map[string]bool{} // the files the anchors name
	broke := func(why string) {
		if u.Broken == "" {
			u.Broken = why
		}
	}
	// read reads file's JSON into v; false when the file does not parse.
	read := func(file string, v any) (bool, error) {
		data, err := os.ReadFile(file)
		if err != nil {
			return false, fmt.Errorf("read %s: %w", file, err)
		}
		if !json.Valid(data) {
			rel, err := filepath.Rel(s.Dir, file)
			if err != nil {
				rel = file
			}
			broke(filepath.ToSlash(rel) + " does not parse")
			return false, nil
		}
		var typeErr *json.UnmarshalTypeError
		if err := json.Unmarshal(data, v); err != nil && !errors.As(err, &typeErr) {
			return false, fmt.Errorf("decode %s: %w", file, err)
		}
		return true, nil
	}
	addRef := func(raw json.RawMessage) {
		var ref anchorRef
		_ = json.Unmarshal(raw, &ref) // lenient, as read is
		if ref.Blob != "" {
			u.Blobs[ref.Blob] = true
		}
		if ref.Path != "" {
			paths[ref.Path] = true
		}
	}
	each := func(kind string, use func(file string) error) error {
		files, err := jsonFiles(filepath.Join(s.Dir, kind))
		if err != nil {
			return err
		}
		for _, file := range files {
			if err := use(file); err != nil {
				return err
			}
		}
		return nil
	}

	err := each(notesDir, func(file string) error {
		var n notesBlobs
		_, err := read(file, &n)
		for _, a := range n.Anchors {
			addRef(a)
		}
		return err
	})
	if err == nil {
		err = each(discussionDir, func(file string) error {
			var c commentBlob
			_, err := read(file, &c)
			if c.Anchor != nil {
				addRef(c.Anchor)
			}
			return err
		})
	}
	if err == nil {
		err = each(seenDir, func(file string) error {
			var m seenBlobs
			_, err := read(file, &m)
			for blob := range m.Files {
				u.Blobs[blob] = true
			}
			return err
		})
	}
	if err != nil {
		return Uses{}, err
	}

	target, err := s.Target()
	if err != nil {
		broke(err.Error())
	} else if len(target.Commits) == 0 {
		broke("it covers no commits")
	}
	var steps []json.RawMessage
	if isFile(s.GuideFile()) {
		if _, err := read(s.GuideFile(), &steps); err != nil {
			return Uses{}, err
		}
	}
	if u.Broken != "" {
		return u, nil
	}

	shown, err := s.ShownContents(target)
	if err != nil {
		return Uses{}, err
	}
	for blob := range shown {
		u.Blobs[blob] = true
	}
	for _, path := range slices.Sorted(maps.Keys(paths)) {
		for _, at := range []string{target.Head, target.Start} {
			blob, err := s.repo.FileID(at, path)
			if err != nil {
				return Uses{}, err
			}
			if blob != "" {
				u.Blobs[blob] = true
			}
		}
	}
	for _, raw := range steps {
		// Lenient, as read is: raw parses, and what does not fit is
		// left zero.
		var step stepFile
		var to stepPath
		_ = json.Unmarshal(raw, &step)
		if step.Target != nil {
			_ = json.Unmarshal(step.Target, &to)
		}
		if to.Path == "" {
			continue
		}
		rev := target.Head
		if to.Commit != nil {
			// A commit that names none leaves the step showing nothing.
			if rev, err = s.repo.Resolve(*to.Commit); err != nil {
				continue
			}
		}
		for _, at := range []string{rev, target.Start} {
			blob, err := s.repo.FileID(at, to.Path)
			if err != nil {
				return Uses{}, err
			}
			if blob != "" {
				u.Blobs[blob] = true
			}
		}
	}
	return u, nil
}

// BrokenReview is a review that is broken, and why.
type BrokenReview struct {
	Name, Why string
}

// Unused is the breakdowns no review uses.
type Unused struct {
	Dir    string         // the breakdowns' directory
	Blobs  []string       // the unused breakdowns' blobs, sorted
	Broken []BrokenReview // the broken reviews, by name
}

// File is where the unused breakdown of blob is.
func (u Unused) File(blob string) string { return filepath.Join(u.Dir, blob+".json") }

// UnusedBreakdowns finds the breakdowns under the main worktree's
// reviews/ that no review there uses, open or closed. found is false when
// there is no breakdowns directory.
func UnusedBreakdowns(repo *git.Repo) (u Unused, found bool, err error) {
	root, err := repo.MainRoot()
	if err != nil {
		return Unused{}, false, err
	}
	reviews := filepath.Join(root, "reviews")
	u.Dir = filepath.Join(reviews, "breakdowns")
	if st, err := os.Stat(u.Dir); err != nil || !st.IsDir() {
		return Unused{}, false, nil
	}

	entries, err := os.ReadDir(reviews)
	if err != nil {
		return Unused{}, false, fmt.Errorf("list %s: %w", reviews, err)
	}
	used := map[string]bool{}
	for _, e := range entries {
		dir := filepath.Join(reviews, e.Name())
		if !isFile(filepath.Join(dir, "review.json")) {
			continue
		}
		s := &Store{Dir: dir, Name: e.Name(), repo: repo, reviewsDir: reviews}
		uses, err := s.UsedBlobs()
		if err != nil {
			return Unused{}, false, fmt.Errorf("review '%s': %w", s.Name, err)
		}
		maps.Copy(used, uses.Blobs)
		if uses.Broken != "" {
			u.Broken = append(u.Broken, BrokenReview{Name: s.Name, Why: uses.Broken})
		}
	}

	files, err := os.ReadDir(u.Dir)
	if err != nil {
		return Unused{}, false, fmt.Errorf("list %s: %w", u.Dir, err)
	}
	for _, f := range files {
		blob, ok := strings.CutSuffix(f.Name(), ".json")
		if !ok || !blobID.MatchString(blob) || used[blob] {
			continue
		}
		// Only a file counts, a symbolic link to one too.
		if st, err := os.Stat(u.File(blob)); err == nil && st.Mode().IsRegular() {
			u.Blobs = append(u.Blobs, blob)
		}
	}
	slices.Sort(u.Blobs)
	return u, true, nil
}

// Pruned is what pruning did with one unused breakdown.
type Pruned struct {
	Blob string
	// Kept is true for a breakdown kept as not committed: reviews/ is a
	// worktree of its own, and the breakdown is untracked there or changed
	// since its last commit.
	Kept bool
}

// Prune deletes the unused breakdowns, keeping those not committed when
// reviews/ is a worktree of its own, so whatever is deleted can be
// restored from its history. With dummy it deletes nothing, and returns
// the same. The result is in the order of u.Blobs.
func (u Unused) Prune(dummy bool) ([]Pruned, error) {
	uncommitted, err := u.uncommitted()
	if err != nil {
		return nil, err
	}
	pruned := make([]Pruned, 0, len(u.Blobs))
	for _, blob := range u.Blobs {
		p := Pruned{Blob: blob, Kept: uncommitted["breakdowns/"+blob+".json"]}
		if !p.Kept && !dummy {
			if err := os.Remove(u.File(blob)); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return nil, fmt.Errorf("delete %s: %w", u.File(blob), err)
			}
		}
		pruned = append(pruned, p)
	}
	return pruned, nil
}

// uncommitted is, when reviews/ is a worktree of its own (git's top
// directory there is reviews/ itself), the files under its breakdowns/ not
// committed as they are, by path relative to it. Otherwise none: reviews/
// in no repository, or part of another one's worktree (ignored in it, say).
func (u Unused) uncommitted() (map[string]bool, error) {
	reviews := filepath.Dir(u.Dir)
	repo, err := git.Find(reviews)
	if err != nil {
		// In no repository: nothing to guard.
		return nil, nil
	}
	top, err := filepath.EvalSymlinks(repo.Root)
	if err != nil {
		return nil, fmt.Errorf("resolve %s: %w", repo.Root, err)
	}
	own, err := filepath.EvalSymlinks(reviews)
	if err != nil {
		return nil, fmt.Errorf("resolve %s: %w", reviews, err)
	}
	if top != own {
		return nil, nil
	}
	paths, err := repo.Uncommitted("breakdowns")
	if err != nil {
		return nil, err
	}
	set := make(map[string]bool, len(paths))
	for _, p := range paths {
		set[p] = true
	}
	return set, nil
}
