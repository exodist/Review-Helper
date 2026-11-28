package store

// The shapes of a review's files (standards/FORMAT.md). Fields are declared
// in the order of their JSON names, so the files this backend writes have
// sorted keys, as the format asks.

import (
	"encoding/json"
	"fmt"
	"math"
)

// Review is review.json: what is reviewed.
type Review struct {
	Base  *string `json:"base,omitempty"`
	Head  string  `json:"head"`
	Title *string `json:"title,omitempty"`
}

// Note is a flag (it has a Color) or a journal entry.
type Note struct {
	ID       string      `json:"-"` // its file's name
	Anchors  []Anchor    `json:"anchors,omitempty"`
	Color    string      `json:"color,omitempty"`
	Detail   string      `json:"detail,omitempty"`
	Kind     string      `json:"kind,omitempty"`
	Reason   string      `json:"reason,omitempty"`
	Resolved *Resolution `json:"resolved,omitempty"`
	Sentence string      `json:"sentence"`
	Time     Time        `json:"time,omitempty"`
}

// Resolution is what a resolved flag keeps: why, when, and the color it
// had.
type Resolution struct {
	Color  string `json:"color"`
	Reason string `json:"reason"`
	Time   Time   `json:"time"`
}

// Comment is a comment or a reply in the review's discussion.
type Comment struct {
	ID       string    `json:"-"` // its file's name
	Anchor   *Anchor   `json:"anchor,omitempty"`
	Archived *Archived `json:"archived,omitempty"`
	Author   string    `json:"author"`
	Body     string    `json:"body"`
	Edited   Time      `json:"edited,omitempty"`
	Kind     string    `json:"kind,omitempty"`
	Parent   string    `json:"parent,omitempty"`
	Status   string    `json:"status,omitempty"`
	Time     Time      `json:"time,omitempty"`
}

// Archived marks a thread archived, on the comment that starts it.
type Archived struct {
	By   string `json:"by"`
	Time Time   `json:"time"`
}

// Anchor names what a record is about: a file's content and lines of it (a
// comment's may also name a block of its breakdown), or, for a comment, a
// note.
type Anchor struct {
	Blob  string  `json:"blob,omitempty"`
	Block string  `json:"block,omitempty"`
	Lines []Range `json:"lines,omitempty"`
	Note  string  `json:"note,omitempty"`
	Path  string  `json:"path,omitempty"`
}

// Step is one step of the guide.
type Step struct {
	Commentary string      `json:"commentary"`
	Highlight  []Range     `json:"highlight,omitempty"`
	Target     *StepTarget `json:"target,omitempty"`
}

// StepTarget is what a guide step shows.
type StepTarget struct {
	Block  string `json:"block,omitempty"`
	Commit string `json:"commit,omitempty"`
	Mode   string `json:"mode,omitempty"`
	Path   string `json:"path,omitempty"`
	View   string `json:"view,omitempty"`
}

// Block is one named part of a file content, in its breakdown.
type Block struct {
	DocLines    []Range `json:"doc_lines,omitempty"`
	FirstLine   string  `json:"first_line,omitempty"`
	Lines       []Range `json:"lines,omitempty"`
	Name        string  `json:"name"`
	RenamedFrom string  `json:"renamed_from,omitempty"`
}

// SeenMark is one reviewer's mark on a note or a file content.
type SeenMark struct {
	Reviewer string `json:"reviewer"`
	Time     Time   `json:"time"`
}

// seenFile is seen/<reviewer>.json: the notes a reviewer has seen, and
// when, by note id.
type seenFile struct {
	Notes    map[string]Time `json:"notes"`
	Reviewer string          `json:"reviewer"`
}

// viewedFile is the file contents seen/<reviewer>.json marks viewed, and
// when, by blob. Read apart from the notes, so a bad one loses no note
// marks.
type viewedFile struct {
	Files    map[string]Time `json:"files"`
	Reviewer string          `json:"reviewer"`
}

// Range is lines [first, last], inclusive.
type Range [2]int

// UnmarshalJSON takes exactly two whole numbers.
func (r *Range) UnmarshalJSON(b []byte) error {
	var pair []int
	if err := json.Unmarshal(b, &pair); err != nil {
		return err
	}
	if len(pair) != 2 {
		return fmt.Errorf("a line range is [first, last], not %d numbers", len(pair))
	}
	*r = Range{pair[0], pair[1]}
	return nil
}

// Time is a timestamp in Unix epoch seconds.
type Time int64

// UnmarshalJSON takes any number, a fraction cut to whole seconds. Agents
// write records by hand and check does not look at times, so a time that
// is no number reads as none rather than losing its record.
func (t *Time) UnmarshalJSON(b []byte) error {
	var f float64
	if err := json.Unmarshal(b, &f); err != nil || math.IsNaN(f) || math.Abs(f) > math.MaxInt64 {
		*t = 0
		return nil
	}
	*t = Time(f)
	return nil
}
