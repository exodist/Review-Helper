// Package diff parses one file's unified diff, as git gives it with the
// format's diff options (standards/FORMAT.md, "Diff convention"), into the
// hunks GET /api/file sends (standards/API.md).
package diff

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Hunk is one hunk of a diff.
type Hunk struct {
	OldStart int    `json:"old_start"`
	OldCount int    `json:"old_count"`
	NewStart int    `json:"new_start"`
	NewCount int    `json:"new_count"`
	Lines    []Line `json:"lines"`
}

// Line is one line of a hunk: context (" "), removed ("-") or added ("+"),
// with its line numbers, nil on the side it is not on.
type Line struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Old  *int   `json:"old"`
	New  *int   `json:"new"`
}

var hunkHead = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@`)

// Parse reads the hunks of a diff's text. A diff with no hunks (a binary
// file, a rename alone) gives none; "\ No newline at end of file" markers
// are dropped.
func Parse(text string) ([]Hunk, error) {
	// Only the newline ending the text: an empty last line inside a hunk is
	// a context line whose space diff.suppressBlankEmpty stripped.
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	if text == "" {
		lines = nil
	}
	hunks := []Hunk{}
	for i := 0; i < len(lines); {
		m := hunkHead.FindStringSubmatch(lines[i])
		i++
		if m == nil {
			continue
		}
		h := Hunk{OldStart: number(m[1], 0), OldCount: number(m[2], 1), NewStart: number(m[3], 0), NewCount: number(m[4], 1)}
		var err error
		if i, err = h.read(lines, i); err != nil {
			return nil, err
		}
		hunks = append(hunks, h)
	}
	return hunks, nil
}

// read reads the hunk's lines from lines[i:] and returns where it ended.
func (h *Hunk) read(lines []string, i int) (int, error) {
	old, cur := h.OldStart, h.NewStart
	oldLeft, newLeft := h.OldCount, h.NewCount
	h.Lines = []Line{}
	for i < len(lines) && (oldLeft > 0 || newLeft > 0) {
		line := lines[i]
		i++
		kind, text := " ", ""
		if line != "" {
			kind, text = line[:1], line[1:]
		}
		switch kind {
		case `\`: // "\ No newline at end of file"
		case " ":
			h.Lines = append(h.Lines, Line{Type: " ", Text: text, Old: ptr(old), New: ptr(cur)})
			old, cur = old+1, cur+1
			oldLeft, newLeft = oldLeft-1, newLeft-1
		case "-":
			h.Lines = append(h.Lines, Line{Type: "-", Text: text, Old: ptr(old)})
			old++
			oldLeft--
		case "+":
			h.Lines = append(h.Lines, Line{Type: "+", Text: text, New: ptr(cur)})
			cur++
			newLeft--
		default:
			return i, fmt.Errorf("malformed diff: unexpected line '%s' inside a hunk", line)
		}
	}
	for i < len(lines) && strings.HasPrefix(lines[i], `\`) {
		i++
	}
	return i, nil
}

func number(s string, missing int) int {
	if s == "" {
		return missing
	}
	n, _ := strconv.Atoi(s) // digits only, by the pattern
	return n
}

func ptr(n int) *int { return &n }
