package server

// The write routes: comments, their edits, archived threads, seen marks
// and viewed file contents.
// Each records the server's reviewer.

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/store"
)

var (
	commentKinds  = []string{"comment", "explain"}
	commentStates = []string{"open", "resolved"}
)

type newComment struct {
	Body   *string   `json:"body"`
	Kind   *string   `json:"kind"`
	Parent *string   `json:"parent"`
	Anchor *anchorIn `json:"anchor"`
}

// anchorIn is a comment's anchor as the page sends it: a note, or a file's
// content with lines or a block.
type anchorIn struct {
	Note  *string         `json:"note"`
	Path  *string         `json:"path"`
	Blob  *string         `json:"blob"`
	Lines json.RawMessage `json:"lines"`
	Block *string         `json:"block"`
}

type commentEdit struct {
	Body   *string `json:"body"`
	Status *string `json:"status"`
}

// seenChange marks a note seen, or a file content viewed. Its ids are
// read raw, so a field given as null still counts as given.
type seenChange struct {
	Note json.RawMessage `json:"note"`
	File json.RawMessage `json:"file"`
	Seen *bool           `json:"seen"`
}

type archiveChange struct {
	Comment  *string `json:"comment"`
	Archived *bool   `json:"archived"`
}

// addComment adds a comment. One on a note also marks the note seen by
// the reviewer.
func (s *Server) addComment(w http.ResponseWriter, r *http.Request) error {
	var in newComment
	if err := decodeBody(r, &in); err != nil {
		return err
	}
	body, err := requiredText(in.Body, "body")
	if err != nil {
		return err
	}
	c := store.Comment{Body: body, Author: s.identity.Reviewer}
	if in.Kind != nil {
		if !slices.Contains(commentKinds, *in.Kind) {
			return badRequest("'kind' must be one of: %s", strings.Join(commentKinds, " "))
		}
		c.Kind = *in.Kind
	}
	if in.Parent != nil {
		if _, err := s.store.Comment(*in.Parent); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return badRequest("'parent' names no comment")
			}
			return err
		}
		c.Parent = *in.Parent
	}
	if in.Anchor != nil {
		if c.Anchor, err = s.anchor(*in.Anchor); err != nil {
			return err
		}
	}

	id, err := s.store.AddComment(c)
	if err != nil {
		return err
	}
	if c.Anchor != nil && c.Anchor.Note != "" {
		if err := s.store.SetSeen(s.identity.Reviewer, c.Anchor.Note, true); err != nil {
			return err
		}
	}
	return writeJSON(w, http.StatusOK, struct {
		ID string `json:"id"`
	}{id})
}

func (s *Server) anchor(in anchorIn) (*store.Anchor, error) {
	if in.Note != nil {
		if _, err := s.store.Note(*in.Note); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return nil, badRequest("'anchor' names no note")
			}
			return nil, err
		}
		return &store.Anchor{Note: *in.Note}, nil
	}
	if in.Path == nil || !safePath(*in.Path) {
		return nil, badRequest("'anchor' needs 'path' and 'blob', or 'note'")
	}
	blob := ""
	if in.Blob != nil {
		blob = *in.Blob
	}
	ok, err := s.store.Repo().HasBlob(blob)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, badRequest("'anchor' names no content in the repository")
	}
	a := &store.Anchor{Path: *in.Path, Blob: blob}
	if len(in.Lines) > 0 && string(in.Lines) != "null" {
		if a.Lines, err = lineRanges(in.Lines); err != nil {
			return nil, err
		}
	}
	if in.Block != nil {
		a.Block = *in.Block
	}
	return a, nil
}

// lineRanges reads a non-empty list of [first, last] ranges.
func lineRanges(raw json.RawMessage) ([]store.Range, error) {
	var ranges []store.Range
	if json.Unmarshal(raw, &ranges) != nil || len(ranges) == 0 ||
		slices.ContainsFunc(ranges, func(r store.Range) bool { return r[0] < 1 || r[0] > r[1] }) {
		return nil, badRequest("'lines' must be a list of [first, last] line ranges")
	}
	return ranges, nil
}

// editComment changes a comment's body or status: its author's only.
func (s *Server) editComment(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	if !commentID.MatchString(id) {
		return errNotFound
	}
	var in commentEdit
	if err := decodeBody(r, &in); err != nil {
		return err
	}
	if in.Body != nil {
		if _, err := requiredText(in.Body, "body"); err != nil {
			return err
		}
	}
	if in.Status != nil && !slices.Contains(commentStates, *in.Status) {
		return badRequest("'status' must be one of: %s", strings.Join(commentStates, " "))
	}
	if in.Body == nil && in.Status == nil {
		return badRequest("Give 'body', 'status', or both")
	}

	c, err := s.store.Comment(id)
	if errors.Is(err, store.ErrNotFound) {
		return notFound("No comment '%s'", id)
	}
	if err != nil {
		return err
	}
	if c.Author != s.identity.Reviewer {
		return &apiError{http.StatusForbidden, "Only " + c.Author + " can edit this comment"}
	}
	if err := s.store.EditComment(id, store.CommentEdit{Body: in.Body, Status: in.Status}); err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, struct{}{})
}

// setSeen marks a note seen by the reviewer, or a file content viewed, or
// not, and sends who has.
func (s *Server) setSeen(w http.ResponseWriter, r *http.Request) error {
	var in seenChange
	if err := decodeBody(r, &in); err != nil {
		return err
	}
	if in.File != nil {
		return s.setSeenFile(w, in)
	}
	id, err := givenText(in.Note, "note")
	if err != nil {
		return err
	}
	if _, err := s.store.Note(id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return notFound("No note '%s'", id)
		}
		return err
	}
	if in.Seen == nil {
		return badRequest("'seen' must be true or false")
	}
	if err := s.store.SetSeen(s.identity.Reviewer, id, *in.Seen); err != nil {
		return err
	}
	seen, err := s.store.Seen()
	if err != nil {
		return err
	}
	return sendMarks(w, seen[id])
}

// fileID is a whole blob id: 40 hex digits, or 64.
var fileID = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

// setSeenFile marks a file content (a blob in the repository) viewed by
// the reviewer, or not.
func (s *Server) setSeenFile(w http.ResponseWriter, in seenChange) error {
	if in.Note != nil {
		return badRequest("Give 'note' or 'file', not both")
	}
	blob, err := givenText(in.File, "file")
	if err != nil {
		return err
	}
	ok := false
	if fileID.MatchString(blob) {
		if ok, err = s.store.Repo().HasBlob(blob); err != nil {
			return err
		}
	}
	if !ok {
		return notFound("No content '%s'", blob)
	}
	if in.Seen == nil {
		return badRequest("'seen' must be true or false")
	}
	if err := s.store.SetSeenFile(s.identity.Reviewer, blob, *in.Seen); err != nil {
		return err
	}
	seen, err := s.store.SeenFiles()
	if err != nil {
		return err
	}
	return sendMarks(w, seen[blob])
}

// givenText reads a text field read raw: none or null is "".
func givenText(raw json.RawMessage, name string) (string, error) {
	var text string
	if raw == nil || string(raw) == "null" {
		return "", nil
	}
	if err := json.Unmarshal(raw, &text); err != nil {
		return "", badRequest("'%s' has the wrong type", name)
	}
	return text, nil
}

// sendMarks sends who has seen something: {"seen": [{reviewer, time}]}.
func sendMarks(w http.ResponseWriter, marks []store.SeenMark) error {
	if marks == nil {
		marks = []store.SeenMark{}
	}
	return writeJSON(w, http.StatusOK, struct {
		Seen []store.SeenMark `json:"seen"`
	}{marks})
}

// archive archives a thread, recording the reviewer, or restores it.
func (s *Server) archive(w http.ResponseWriter, r *http.Request) error {
	var in archiveChange
	if err := decodeBody(r, &in); err != nil {
		return err
	}
	id := ""
	if in.Comment != nil {
		id = *in.Comment
	}
	c, err := s.store.Comment(id)
	if errors.Is(err, store.ErrNotFound) {
		return notFound("No comment '%s'", id)
	}
	if err != nil {
		return err
	}
	if in.Archived == nil {
		return badRequest("'archived' must be true or false")
	}
	if c.Parent != "" {
		return badRequest("Only a thread is archived: give the comment that starts it")
	}
	if err := s.store.SetArchived(id, s.identity.Reviewer, *in.Archived); err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, struct{}{})
}

// requiredText is a field that must hold more than white space.
func requiredText(v *string, name string) (string, error) {
	if v == nil || strings.TrimSpace(*v) == "" {
		return "", badRequest("'%s' must be a non-empty string", name)
	}
	return *v, nil
}
