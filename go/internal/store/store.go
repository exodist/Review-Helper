// Package store reads and writes a review: a directory of JSON files under
// the main worktree's reviews/ (standards/FORMAT.md). Agents write most of
// it; the store adds notes and comments for the commands, and comments,
// archive marks and seen marks for the server.
package store

import (
	"bytes"
	"cmp"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/exodist/Review-Helper/go/internal/git"
)

// ErrNotFound is wrapped by every error for a record that is not there.
var ErrNotFound = errors.New("not found")

// notFoundError names the record that is not there.
type notFoundError struct{ what, id string }

func (e *notFoundError) Error() string { return fmt.Sprintf("no %s '%s'", e.what, e.id) }
func (e *notFoundError) Unwrap() error { return ErrNotFound }

var (
	validID = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._-]*$`)
	blobID  = regexp.MustCompile(`^[0-9a-f]{4,64}$`)
)

// ValidID reports whether id can name a record (standards/FORMAT.md).
func ValidID(id string) bool { return validID.MatchString(id) }

// The record directories of a review.
const (
	notesDir      = "notes"
	discussionDir = "discussion"
	seenDir       = "seen"
)

// Store is one review's directory.
type Store struct {
	Dir  string // the review's directory
	Name string // the review's name: its directory's
	// Log, when set, says which of the review's files are left out of
	// what is read because they do not parse.
	Log *log.Logger

	repo       *git.Repo
	reviewsDir string // where the shared breakdowns are, beside the review

	// mu keeps the server's writes to one file from losing each other.
	mu sync.Mutex
}

// Find opens a review by its name, under the main worktree's reviews/, or
// by the path of its directory.
func Find(repo *git.Repo, which string) (*Store, error) {
	if which == "" {
		return nil, errors.New("no review given")
	}
	var dir string
	if isFile(filepath.Join(which, "review.json")) {
		abs, err := filepath.Abs(which)
		if err != nil {
			return nil, fmt.Errorf("review '%s': %w", which, err)
		}
		if dir, err = filepath.EvalSymlinks(abs); err != nil {
			return nil, fmt.Errorf("review '%s': %w", which, err)
		}
	} else {
		if strings.Contains(which, "/") {
			return nil, fmt.Errorf("no review directory '%s' (it has no review.json)", which)
		}
		if !ValidID(which) {
			return nil, fmt.Errorf("bad review name '%s'", which)
		}
		root, err := repo.MainRoot()
		if err != nil {
			return nil, err
		}
		dir = filepath.Join(root, "reviews", which)
		if !isFile(filepath.Join(dir, "review.json")) {
			return nil, fmt.Errorf("no review '%s': %s has no review.json", which, dir)
		}
	}
	return &Store{Dir: dir, Name: filepath.Base(dir), repo: repo, reviewsDir: filepath.Dir(dir)}, nil
}

// Repo is the repository the review is of.
func (s *Store) Repo() *git.Repo { return s.repo }

// ReviewFile is where review.json is.
func (s *Store) ReviewFile() string { return filepath.Join(s.Dir, "review.json") }

// GuideFile is where the guide is.
func (s *Store) GuideFile() string { return filepath.Join(s.Dir, "guide.json") }

// BreakdownFile is where the breakdown of a blob is, shared by every
// review; "" for anything but a blob id.
func (s *Store) BreakdownFile(blob string) string {
	if !blobID.MatchString(blob) {
		return ""
	}
	return filepath.Join(s.reviewsDir, "breakdowns", blob+".json")
}

// Review reads review.json.
func (s *Store) Review() (Review, error) {
	var r Review
	err := readObject(s.ReviewFile(), &r)
	return r, err
}

// Guide reads the guide's steps; steps that do not parse are left out.
func (s *Store) Guide() ([]Step, error) {
	data, err := os.ReadFile(s.GuideFile())
	if errors.Is(err, fs.ErrNotExist) {
		return []Step{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read guide: %w", err)
	}
	var raw []json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		s.skipped(fmt.Errorf("%s: %w", s.GuideFile(), err))
		return []Step{}, nil
	}
	steps := []Step{}
	for i, r := range raw {
		var step Step
		if err := decodeObject(r, &step); err != nil {
			s.skipped(fmt.Errorf("%s, step %d: %w", s.GuideFile(), i+1, err))
			continue
		}
		steps = append(steps, step)
	}
	return steps, nil
}

// Breakdown reads a blob's breakdown: nil when it has none, or none that
// parses.
func (s *Store) Breakdown(blob string) ([]Block, error) {
	file := s.BreakdownFile(blob)
	if file == "" {
		return nil, nil
	}
	data, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read breakdown: %w", err)
	}
	var blocks []Block
	if err := json.Unmarshal(data, &blocks); err != nil {
		s.skipped(fmt.Errorf("%s: %w", file, err))
		return nil, nil
	}
	return blocks, nil
}

// Notes reads every note, oldest first; notes that do not parse are left
// out.
func (s *Store) Notes() ([]Note, error) { return records[Note](s, notesDir) }

// Discussion reads every comment, oldest first; comments that do not parse
// are left out.
func (s *Store) Discussion() ([]Comment, error) { return records[Comment](s, discussionDir) }

// Note reads one note.
func (s *Store) Note(id string) (Note, error) { return record[Note](s, notesDir, "note", id) }

// Comment reads one comment.
func (s *Store) Comment(id string) (Comment, error) {
	return record[Comment](s, discussionDir, "comment", id)
}

// Seen is every reviewer's seen marks, by note id.
func (s *Store) Seen() (map[string][]SeenMark, error) {
	files, err := jsonFiles(filepath.Join(s.Dir, seenDir))
	if err != nil {
		return nil, err
	}
	seen := map[string][]SeenMark{}
	for _, file := range files {
		var marks seenFile
		if err := readObject(file, &marks); err != nil {
			s.skipped(err)
			continue
		}
		for _, id := range slices.Sorted(maps.Keys(marks.Notes)) {
			seen[id] = append(seen[id], SeenMark{Reviewer: marks.Reviewer, Time: marks.Notes[id]})
		}
	}
	return seen, nil
}

// SeenFiles is every reviewer's viewed file contents, by blob.
func (s *Store) SeenFiles() (map[string][]SeenMark, error) {
	files, err := jsonFiles(filepath.Join(s.Dir, seenDir))
	if err != nil {
		return nil, err
	}
	seen := map[string][]SeenMark{}
	for _, file := range files {
		var marks viewedFile
		if err := readObject(file, &marks); err != nil {
			s.skipped(err)
			continue
		}
		for _, blob := range slices.Sorted(maps.Keys(marks.Files)) {
			seen[blob] = append(seen[blob], SeenMark{Reviewer: marks.Reviewer, Time: marks.Files[blob]})
		}
	}
	return seen, nil
}

// AddNote writes a new note and returns its id.
func (s *Store) AddNote(n Note) (string, error) {
	n.ID = newID()
	if n.Time == 0 {
		n.Time = now()
	}
	return n.ID, writeJSON(s.recordFile(notesDir, n.ID), n)
}

// AddComment writes a new comment and returns its id.
func (s *Store) AddComment(c Comment) (string, error) {
	c.ID = newID()
	if c.Time == 0 {
		c.Time = now()
	}
	return c.ID, writeJSON(s.recordFile(discussionDir, c.ID), c)
}

// identified is a record that takes the id its file name gives it.
type identified[T any] interface {
	*T
	setID(id string)
	order() (Time, string)
}

func (n *Note) setID(id string)       { n.ID = id }
func (n *Note) order() (Time, string) { return n.Time, n.ID }

func (c *Comment) setID(id string)       { c.ID = id }
func (c *Comment) order() (Time, string) { return c.Time, c.ID }

// records reads every record of a kind, sorted by time, then id.
func records[T any, P identified[T]](s *Store, kind string) ([]T, error) {
	files, err := jsonFiles(filepath.Join(s.Dir, kind))
	if err != nil {
		return nil, err
	}
	list := []T{}
	for _, file := range files {
		var rec T
		if err := readObject(file, &rec); err != nil {
			s.skipped(err)
			continue
		}
		P(&rec).setID(strings.TrimSuffix(filepath.Base(file), ".json"))
		list = append(list, rec)
	}
	slices.SortFunc(list, func(a, b T) int {
		at, aid := P(&a).order()
		bt, bid := P(&b).order()
		return cmp.Or(cmp.Compare(at, bt), strings.Compare(aid, bid))
	})
	return list, nil
}

// record reads one record; a file that is not there, or holds no object,
// is ErrNotFound.
func record[T any, P identified[T]](s *Store, kind, what, id string) (T, error) {
	var rec T
	if !ValidID(id) {
		return rec, &notFoundError{what, id}
	}
	data, err := os.ReadFile(s.recordFile(kind, id))
	if errors.Is(err, fs.ErrNotExist) {
		return rec, &notFoundError{what, id}
	}
	if err != nil {
		return rec, fmt.Errorf("read %s '%s': %w", what, id, err)
	}
	if !isObject(data) {
		if json.Valid(data) {
			return rec, &notFoundError{what, id}
		}
		return rec, fmt.Errorf("%s is not valid JSON", s.recordFile(kind, id))
	}
	if err := json.Unmarshal(data, &rec); err != nil {
		return rec, fmt.Errorf("%s: %w", s.recordFile(kind, id), err)
	}
	P(&rec).setID(id)
	return rec, nil
}

// skipped logs a file, or part of one, left out because it does not
// parse; err names it.
func (s *Store) skipped(err error) {
	if s.Log != nil {
		s.Log.Printf("left out: %v", err)
	}
}

func (s *Store) recordFile(kind, id string) string { return filepath.Join(s.Dir, kind, id+".json") }

// jsonFiles lists the record files in dir, sorted: NAME.json, not hidden.
func jsonFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", dir, err)
	}
	var files []string
	for _, e := range entries {
		name := e.Name()
		if !strings.HasPrefix(name, ".") && strings.HasSuffix(name, ".json") && e.Type().IsRegular() {
			files = append(files, filepath.Join(dir, name))
		}
	}
	return files, nil
}

// readObject reads a JSON object from file into v.
func readObject(file string, v any) error {
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	if err := decodeObject(data, v); err != nil {
		return fmt.Errorf("%s: %w", file, err)
	}
	return nil
}

// decodeObject decodes data, which must be a JSON object, into v.
func decodeObject(data []byte, v any) error {
	if !isObject(data) {
		return errors.New("not a JSON object")
	}
	return json.Unmarshal(data, v)
}

func isObject(data []byte) bool {
	trimmed := bytes.TrimLeft(data, " \t\r\n")
	return len(trimmed) > 0 && trimmed[0] == '{'
}

// patch rewrites the object in file through change, keeping every field
// it does not touch: agents and other tools may write fields this one
// does not know.
func patch(file string, change func(fields map[string]json.RawMessage) error) error {
	var fields map[string]json.RawMessage
	if err := readObject(file, &fields); err != nil {
		return err
	}
	if err := change(fields); err != nil {
		return err
	}
	return writeJSON(file, fields)
}

// set puts v in fields under name.
func set(fields map[string]json.RawMessage, name string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Errorf("encode %s: %w", name, err)
	}
	fields[name] = b
	return nil
}

// writeJSON writes v to file, pretty-printed with sorted keys: to a
// temporary file beside it, renamed over it, so no reader sees half a
// file.
func writeJSON(file string, v any) error {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "   ")
	if err := enc.Encode(v); err != nil {
		return fmt.Errorf("encode %s: %w", file, err)
	}
	dir := filepath.Dir(file)
	if err := os.MkdirAll(dir, 0o777); err != nil {
		return fmt.Errorf("write %s: %w", file, err)
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("write %s: %w", file, err)
	}
	defer os.Remove(tmp.Name()) // a no-op once renamed
	if _, err := tmp.Write(buf.Bytes()); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", file, err)
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", file, err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("write %s: %w", file, err)
	}
	if err := os.Rename(tmp.Name(), file); err != nil {
		return fmt.Errorf("write %s: %w", file, err)
	}
	return nil
}

func isFile(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func now() Time { return Time(time.Now().Unix()) }

// newID is a version 7 UUID: time ordered, so a directory listing reads
// oldest first.
func newID() string {
	var b [16]byte
	rand.Read(b[:]) // never fails: crypto/rand panics rather than return an error
	ms := uint64(time.Now().UnixMilli())
	for i := range 6 {
		b[i] = byte(ms >> (40 - 8*i))
	}
	b[6] = 0x70 | b[6]&0x0f
	b[8] = 0x80 | b[8]&0x3f
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
