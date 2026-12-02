package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// AnchorAt anchors to lines of the file at path in revision rev: all of
// it when lines is empty. Lines past its end are refused.
func (s *Store) AnchorAt(path, rev string, lines []Range) (Anchor, error) {
	sha, err := s.repo.Resolve(rev)
	if err != nil {
		return Anchor{}, err
	}
	blob, err := s.repo.BlobID(sha, path)
	if err != nil {
		return Anchor{}, err
	}
	if blob == "" {
		return Anchor{}, fmt.Errorf("no file '%s' at '%s'", path, rev)
	}
	if len(lines) > 0 {
		data, err := s.repo.Blob(blob)
		if err != nil {
			return Anchor{}, err
		}
		if err := linesIn(lines, data, fmt.Sprintf("'%s' at '%s'", path, rev)); err != nil {
			return Anchor{}, err
		}
	}
	return Anchor{Path: path, Blob: blob, Lines: lines}, nil
}

// AnchorWorkingTree anchors to lines of the file at path as it is in the
// working tree, all of it when lines is empty, storing its content in the
// repository so the blob exists before it is committed. Lines past its
// end are refused, and nothing is stored.
func (s *Store) AnchorWorkingTree(path string, lines []Range) (Anchor, error) {
	if len(lines) > 0 {
		data, err := os.ReadFile(filepath.Join(s.repo.Root, filepath.FromSlash(path)))
		if err != nil {
			return Anchor{}, fmt.Errorf("no such file: %s", path)
		}
		if err := linesIn(lines, data, fmt.Sprintf("'%s'", path)); err != nil {
			return Anchor{}, err
		}
	}
	blob, err := s.repo.HashFile(path)
	if err != nil {
		return Anchor{}, err
	}
	return Anchor{Path: path, Blob: blob, Lines: lines}, nil
}

// linesIn checks that every line of lines is in content, the file named
// by what; a final newline starts no line.
func linesIn(lines []Range, content []byte, what string) error {
	n := bytes.Count(content, []byte("\n"))
	if len(content) > 0 && content[len(content)-1] != '\n' {
		n++
	}
	for _, r := range lines {
		if r[1] > n {
			return fmt.Errorf("line %d is past the end of %s, which has %d line(s)", r[1], what, n)
		}
	}
	return nil
}

var lineRange = regexp.MustCompile(`^([1-9][0-9]*)(?:-([1-9][0-9]*))?$`)
var listComma = regexp.MustCompile(`\s*,\s*`)

// ParseLines reads a line list such as "3-5,9".
func ParseLines(text string) ([]Range, error) {
	parts := listComma.Split(text, -1)
	for len(parts) > 0 && parts[len(parts)-1] == "" {
		parts = parts[:len(parts)-1]
	}
	var ranges []Range
	for _, part := range parts {
		m := lineRange.FindStringSubmatch(part)
		var first, last int
		if m != nil {
			first, _ = strconv.Atoi(m[1])
			last = first
			if m[2] != "" {
				last, _ = strconv.Atoi(m[2])
			}
		}
		if m == nil || first == 0 || last < first {
			return nil, fmt.Errorf("bad line range '%s' in '%s': give lines as 3-5,9", part, text)
		}
		ranges = append(ranges, Range{first, last})
	}
	if len(ranges) == 0 {
		return nil, fmt.Errorf("no lines in '%s'", text)
	}
	return ranges, nil
}

// FormatLines writes a line list as ParseLines reads it, such as "3-5,9".
func FormatLines(ranges []Range) string {
	parts := make([]string, len(ranges))
	for i, r := range ranges {
		parts[i] = strconv.Itoa(r[0])
		if r[1] != r[0] {
			parts[i] += "-" + strconv.Itoa(r[1])
		}
	}
	return strings.Join(parts, ",")
}

// CommentEdit is what an edit of a comment changes; nil leaves a field as
// it is.
type CommentEdit struct {
	Body   *string
	Status *string
}

// EditComment changes a comment's body or status, and records when.
func (s *Store) EditComment(id string, edit CommentEdit) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.Comment(id); err != nil {
		return err
	}
	return patch(s.recordFile(discussionDir, id), func(f map[string]json.RawMessage) error {
		if edit.Body != nil {
			if err := set(f, "body", *edit.Body); err != nil {
				return err
			}
		}
		if edit.Status != nil {
			if err := set(f, "status", *edit.Status); err != nil {
				return err
			}
		}
		return set(f, "edited", now())
	})
}

// ErrReply is returned for archiving a reply: only a thread is archived.
var ErrReply = errors.New("a reply is not archived; archive the thread it is in")

// SetArchived archives the thread a comment starts, recording by whom, or
// restores it.
func (s *Store) SetArchived(id, by string, archived bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.setArchived(id, by, archived)
}

func (s *Store) setArchived(id, by string, archived bool) error {
	c, err := s.Comment(id)
	if err != nil {
		return err
	}
	if c.Parent != "" {
		return fmt.Errorf("comment '%s': %w", id, ErrReply)
	}
	return patch(s.recordFile(discussionDir, id), func(f map[string]json.RawMessage) error {
		if !archived {
			delete(f, "archived")
			return nil
		}
		return set(f, "archived", Archived{By: by, Time: now()})
	})
}

// Unflag resolves a flag: it loses its color and records the reason, the
// time and the color it had, and every open thread on it is archived by
// by. It returns how many threads it archived.
func (s *Store) Unflag(id, reason, by string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	note, err := s.Note(id)
	if err != nil {
		return 0, err
	}
	if note.Color == "" {
		return 0, fmt.Errorf("note '%s' is not a flag", id)
	}
	err = patch(s.recordFile(notesDir, id), func(f map[string]json.RawMessage) error {
		delete(f, "color")
		return set(f, "resolved", Resolution{Color: note.Color, Reason: reason, Time: now()})
	})
	if err != nil {
		return 0, err
	}

	comments, err := s.Discussion()
	if err != nil {
		return 0, err
	}
	archived := 0
	for _, c := range comments {
		if c.Parent != "" || c.Archived != nil || c.Anchor == nil || c.Anchor.Note != id {
			continue
		}
		if err := s.setArchived(c.ID, by, true); err != nil {
			return archived, err
		}
		archived++
	}
	return archived, nil
}

// SetSeen marks a note seen by reviewer, keeping the time of a mark
// already there, or clears the mark. The file keeps every field, and every
// mark, it does not touch.
func (s *Store) SetSeen(reviewer, noteID string, seen bool) error {
	return s.setMark(reviewer, "notes", noteID, seen)
}

// SetSeenFile marks a file content (its blob) viewed by reviewer, as
// SetSeen marks a note.
func (s *Store) SetSeenFile(reviewer, blob string, seen bool) error {
	return s.setMark(reviewer, "files", blob, seen)
}

// setMark sets or clears key in the field of the reviewer's seen file.
func (s *Store) setMark(reviewer, field, key string, seen bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	file := filepath.Join(s.Dir, seenDir, Slug(reviewer)+".json")
	fields := map[string]json.RawMessage{}
	if err := readObject(file, &fields); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	marks := map[string]json.RawMessage{}
	if raw, ok := fields[field]; ok && string(raw) != "null" {
		if err := json.Unmarshal(raw, &marks); err != nil {
			return fmt.Errorf("%s: '%s': %w", file, field, err)
		}
	}
	if !seen {
		delete(marks, key)
	} else if _, ok := marks[key]; !ok {
		if err := set(marks, key, now()); err != nil {
			return err
		}
	}
	if err := set(fields, field, marks); err != nil {
		return err
	}
	if err := set(fields, "reviewer", reviewer); err != nil {
		return err
	}
	return writeJSON(file, fields)
}

var nonName = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

// Slug is a reviewer's seen file name: each run of characters other than
// letters, digits, ".", "_" and "-" made "-", with none left at the ends
// (nor a "." at the start).
func Slug(reviewer string) string {
	slug := nonName.ReplaceAllString(reviewer, "-")
	slug = strings.TrimLeft(slug, "-.")
	slug = strings.TrimRight(slug, "-")
	if slug == "" {
		return "unknown"
	}
	return slug
}
