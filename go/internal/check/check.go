// Package check checks a review's files against the format
// (standards/FORMAT.md): their shapes, ids that refer to records, blobs in
// the repository and lines inside them, and the breakdowns of the file
// contents the review's commits change.
//
// It reads every field as it was written, json.RawMessage by field, since
// its work is telling a person what in a file does not fit.
package check

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/exodist/Review-Helper/go/internal/kind"
	"github.com/exodist/Review-Helper/go/internal/store"
)

// Result is what a check found.
type Result struct {
	// Problems, one line each: "where: what is wrong".
	Problems []string
	// Contents is how many text file contents the review's commits
	// change (before and after; binary files and images are not
	// counted), and Unbroken how many of them have no breakdown.
	Contents, Unbroken int
}

var (
	colors        = []string{"red", "yellow"}
	noteKinds     = []string{"assumption", "deviation", "note", "other", "self-review", "test-revealed"}
	commentKinds  = []string{"comment", "explain"}
	commentStates = []string{"open", "resolved"}
	views         = []string{"diff", "file"}
	modes         = []string{"asis", "delta"}

	// Commentary is read aloud, so it holds no code: backticks, ->, ::,
	// (), or a sigil before a word.
	codeToken = regexp.MustCompile("`|->|::|\\(\\)|[$@%][\\p{L}\\p{M}\\p{N}\\p{Pc}]")
)

// noRange is the line count for ranges with no file to fit (a guide step's
// highlight).
const noRange = 1_000_000_000

// Run checks every file of the review. An error is a failure to check
// (git failing, say), not a problem in the review.
func Run(s *store.Store) (Result, error) {
	c := &checker{store: s, lines: map[string][]string{}}
	target, ok, err := c.review()
	if err != nil || !ok {
		return c.result, err
	}
	notes, err := c.records("notes", c.note)
	if err != nil {
		return c.result, err
	}
	known := map[string]bool{}
	for _, id := range notes {
		known[id] = true
	}
	if _, err := c.records("discussion", func(where string, f fields) error { return c.comment(where, f, known) }); err != nil {
		return c.result, err
	}
	if err := c.guide(); err != nil {
		return c.result, err
	}
	if _, err := c.records("seen", c.seen); err != nil {
		return c.result, err
	}
	return c.result, c.breakdowns(target)
}

type checker struct {
	store  *store.Store
	result Result
	lines  map[string][]string // a blob's lines, nil when it is no blob
}

func (c *checker) problem(where, format string, args ...any) {
	c.result.Problems = append(c.result.Problems, where+": "+fmt.Sprintf(format, args...))
}

// fields is a JSON object, its values as written.
type fields map[string]json.RawMessage

// has reports whether the field is there, null included.
func (f fields) has(name string) bool { _, ok := f[name]; return ok }

// defined reports whether the field is there and not null.
func (f fields) defined(name string) bool { return defined(f[name]) }

func defined(v json.RawMessage) bool { return v != nil && string(v) != "null" }

// text is a string field's value; ok is false for anything else.
func text(v json.RawMessage) (string, bool) {
	var s string
	if !defined(v) || json.Unmarshal(v, &s) != nil {
		return "", false
	}
	return s, true
}

// nonEmpty reports whether v is a string with more than white space.
func nonEmpty(v json.RawMessage) bool {
	s, ok := text(v)
	return ok && strings.TrimSpace(s) != ""
}

// oneOf reports whether v is a string among allowed.
func oneOf(v json.RawMessage, allowed []string) bool {
	s, ok := text(v)
	return ok && slices.Contains(allowed, s)
}

// object decodes v as a JSON object; ok is false for anything else.
func object(v json.RawMessage) (fields, bool) {
	var f fields
	if !defined(v) || !strings.HasPrefix(strings.TrimSpace(string(v)), "{") || json.Unmarshal(v, &f) != nil {
		return nil, false
	}
	return f, true
}

// list decodes v as a JSON array; ok is false for anything else.
func list(v json.RawMessage) ([]json.RawMessage, bool) {
	var l []json.RawMessage
	if !defined(v) || !strings.HasPrefix(strings.TrimSpace(string(v)), "[") || json.Unmarshal(v, &l) != nil {
		return nil, false
	}
	return l, true
}

// review checks review.json and resolves the review's target; ok is false
// when nothing more can be checked.
func (c *checker) review() (store.Target, bool, error) {
	const where = "review.json"
	data, err := os.ReadFile(c.store.ReviewFile())
	if err != nil {
		c.problem(where, "%v", err)
		return store.Target{}, false, nil
	}
	if !json.Valid(data) {
		c.problem(where, "%s is not valid JSON", c.store.ReviewFile())
		return store.Target{}, false, nil
	}
	f, ok := object(data)
	if !ok {
		c.problem(where, "must be an object")
		return store.Target{}, false, nil
	}
	if !nonEmpty(f["head"]) {
		c.problem(where, "'head' must name a commit")
		return store.Target{}, false, nil
	}
	if f.has("base") && !nonEmpty(f["base"]) {
		c.problem(where, "'base' must name a commit")
	}
	if _, isText := text(f["title"]); f.defined("title") && !isText && !isNumber(f["title"]) {
		c.problem(where, "'title' must be a string")
	}
	target, err := c.store.Target()
	if err != nil {
		c.problem(where, "%v", err)
		return store.Target{}, false, nil
	}
	return target, true, nil
}

// records checks each record file of a kind with check, and returns the
// ids of those that are objects.
func (c *checker) records(kind string, check func(where string, f fields) error) ([]string, error) {
	dir := filepath.Join(c.store.Dir, kind)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", dir, err)
	}
	var ids []string
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		where := kind + "/" + name
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", where, err)
		}
		if !json.Valid(data) {
			c.problem(where, "is not valid JSON")
			continue
		}
		f, ok := object(data)
		if !ok {
			c.problem(where, "must be an object")
			continue
		}
		ids = append(ids, strings.TrimSuffix(name, ".json"))
		if err := check(where, f); err != nil {
			return nil, err
		}
	}
	return ids, nil
}

func (c *checker) note(where string, f fields) error {
	if f.defined("color") && !oneOf(f["color"], colors) {
		c.problem(where, "'color' must be yellow or red, or left out")
	}
	if f.defined("kind") && !oneOf(f["kind"], noteKinds) {
		c.problem(where, "'kind' must be one of: %s", strings.Join(noteKinds, ", "))
	}
	if !nonEmpty(f["sentence"]) {
		c.problem(where, "'sentence' must be a non-empty string")
	}
	if _, isText := text(f["detail"]); f.defined("detail") && !isText && !isNumber(f["detail"]) {
		c.problem(where, "'detail' must be a string")
	}
	if f.defined("resolved") {
		r, ok := object(f["resolved"])
		if !ok || !nonEmpty(r["reason"]) || !r.defined("time") || !oneOf(r["color"], colors) {
			c.problem(where, "'resolved' must give a reason, a time and the color it had")
		}
		if f.defined("color") {
			c.problem(where, "a resolved note has no 'color'")
		}
	}
	if !f.defined("anchors") {
		return nil
	}
	anchors, ok := list(f["anchors"])
	if !ok {
		c.problem(where, "'anchors' must be a list")
		return nil
	}
	for i, a := range anchors {
		if err := c.anchor(fmt.Sprintf("%s anchor %d", where, i+1), a); err != nil {
			return err
		}
	}
	return nil
}

func (c *checker) comment(where string, f fields, notes map[string]bool) error {
	if !nonEmpty(f["body"]) {
		c.problem(where, "'body' must be a non-empty string")
	}
	if !nonEmpty(f["author"]) {
		c.problem(where, "'author' must be a non-empty string")
	}
	if f.defined("kind") && !oneOf(f["kind"], commentKinds) {
		c.problem(where, "'kind' must be comment or explain")
	}
	if f.defined("status") && !oneOf(f["status"], commentStates) {
		c.problem(where, "'status' must be open or resolved")
	}
	if f.defined("parent") {
		parent, _ := text(f["parent"])
		if _, err := c.store.Comment(parent); err != nil {
			if !errors.Is(err, store.ErrNotFound) {
				return err
			}
			c.problem(where, "'parent' names no comment")
		}
	}
	if f.defined("archived") {
		mark, ok := object(f["archived"])
		if !ok || !mark.defined("time") || !nonEmpty(mark["by"]) {
			c.problem(where, "'archived' must give a time and who archived it")
		}
		if f.defined("parent") {
			c.problem(where, "a reply is not archived; its thread is")
		}
	}

	if !f.defined("anchor") {
		return nil
	}
	anchor, ok := object(f["anchor"])
	if !ok {
		c.problem(where, "'anchor' must be an object")
		return nil
	}
	if anchor.has("note") {
		if id, _ := text(anchor["note"]); !notes[id] {
			c.problem(where, "'anchor' names no note")
		}
		return nil
	}
	if err := c.anchor(where+" anchor", f["anchor"]); err != nil {
		return err
	}
	if !anchor.defined("block") {
		return nil
	}
	block, _ := text(anchor["block"])
	blob, _ := text(anchor["blob"])
	switch has, err := c.hasBlock(blob, block); {
	case errors.Is(err, errUnparsed):
		c.problem(where, "'anchor' names block '%s', but the breakdown of %s does not parse", block, blob)
	case err != nil:
		return err
	case !has:
		c.problem(where, "'anchor' names no block '%s' in the breakdown of %s", block, blob)
	}
	return nil
}

// errUnparsed is a breakdown file that is not JSON.
var errUnparsed = errors.New("breakdown does not parse")

// hasBlock reports whether the breakdown of blob has a block named name;
// errUnparsed when the breakdown is not JSON, so it cannot say.
func (c *checker) hasBlock(blob, name string) (bool, error) {
	file := c.store.BreakdownFile(blob)
	if file == "" {
		return false, nil
	}
	data, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read %s: %w", file, err)
	}
	if !json.Valid(data) {
		return false, errUnparsed
	}
	blocks, _ := list(data)
	for _, b := range blocks {
		if f, ok := object(b); ok {
			if n, _ := text(f["name"]); n == name {
				return true, nil
			}
		}
	}
	return false, nil
}

// anchor checks {path, blob, lines}: the content must exist, and the lines
// be in it.
func (c *checker) anchor(where string, v json.RawMessage) error {
	a, ok := object(v)
	if !ok {
		c.problem(where, "must be an object")
		return nil
	}
	if !nonEmpty(a["path"]) {
		c.problem(where, "'path' must be a non-empty string")
		return nil
	}
	blob, _ := text(a["blob"])
	lines, err := c.blobLines(blob)
	if err != nil {
		return err
	}
	if lines == nil {
		c.problem(where, "'blob' names no content in the repository")
		return nil
	}
	if a.has("lines") {
		c.ranges(where, "lines", a["lines"], len(lines))
	}
	return nil
}

// ranges checks a range list against a file of count lines, and reports
// whether it fits.
func (c *checker) ranges(where, field string, v json.RawMessage, count int) bool {
	ranges, ok := list(v)
	if !ok || len(ranges) == 0 {
		c.problem(where, "'%s' must be a list of [first, last] line ranges", field)
		return false
	}
	for _, r := range ranges {
		first, last, ok := lineRange(r)
		if !ok {
			c.problem(where, "'%s' must be a list of [first, last] line ranges", field)
			return false
		}
		if last > count {
			c.problem(where, "'%s' range %d-%d is past the end of the file (%d lines)", field, first, last, count)
			return false
		}
	}
	return true
}

// lineRange reads [first, last]: two whole numbers from 1, first not past
// last.
func lineRange(v json.RawMessage) (first, last int, ok bool) {
	pair, ok := list(v)
	if !ok || len(pair) != 2 {
		return 0, 0, false
	}
	first, ok1 := lineNumber(pair[0])
	last, ok2 := lineNumber(pair[1])
	return first, last, ok1 && ok2 && first <= last
}

func lineNumber(v json.RawMessage) (int, bool) {
	var n json.Number
	if json.Unmarshal(v, &n) != nil || strings.HasPrefix(strings.TrimSpace(string(v)), `"`) {
		return 0, false
	}
	f, err := strconv.ParseFloat(string(n), 64)
	if err != nil || f < 1 || f != math.Trunc(f) || f > math.MaxInt32 {
		return 0, false
	}
	return int(f), true
}

// fileID is a whole blob id: 40 hex digits, or 64.
var fileID = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

// seen checks a reviewer's marks: viewed file contents are blob => time.
func (c *checker) seen(where string, f fields) error {
	if !f.has("files") {
		return nil
	}
	files, ok := object(f["files"])
	if ok {
		for blob, t := range files {
			if !fileID.MatchString(blob) || !isTime(t) {
				ok = false
				break
			}
		}
	}
	if !ok {
		c.problem(where, "'files' must map content ids (blobs) to times")
	}
	return nil
}

// isTime reports whether v is a whole number of seconds, not negative.
func isTime(v json.RawMessage) bool {
	var n json.Number
	if json.Unmarshal(v, &n) != nil || strings.HasPrefix(strings.TrimSpace(string(v)), `"`) {
		return false
	}
	f, err := strconv.ParseFloat(string(n), 64)
	return err == nil && f >= 0 && f == math.Trunc(f)
}

// isNumber reports whether v is a number, which a reader may take as text.
func isNumber(v json.RawMessage) bool {
	s := strings.TrimSpace(string(v))
	return s != "" && (s[0] == '-' || (s[0] >= '0' && s[0] <= '9'))
}

func (c *checker) guide() error {
	const where = "guide.json"
	data, err := os.ReadFile(c.store.GuideFile())
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read %s: %w", where, err)
	}
	if !json.Valid(data) {
		c.problem(where, "is not valid JSON")
		return nil
	}
	steps, ok := list(data)
	if !ok {
		c.problem(where, "must be a list of steps")
		return nil
	}
	for i, v := range steps {
		at := fmt.Sprintf("%s step %d", where, i+1)
		step, ok := object(v)
		if !ok {
			c.problem(at, "must be an object")
			continue
		}
		commentary, _ := text(step["commentary"])
		if !nonEmpty(step["commentary"]) {
			c.problem(at, "'commentary' must be a non-empty string")
			continue
		}
		if utf8.RuneCountInString(commentary) > 400 {
			c.problem(at, "'commentary' is over 400 characters")
		}
		if codeToken.MatchString(commentary) {
			c.problem(at, "'commentary' is read aloud, so it holds no code (backticks, ->, ::, (), sigils)")
		}
		c.target(at, step)
	}
	return nil
}

// target checks a step's target and highlight: the shapes the page reads.
func (c *checker) target(where string, step fields) {
	t, ok := object(step["target"])
	if !ok {
		c.problem(where, "'target' must be an object")
		return
	}
	for _, field := range []string{"path", "block", "commit"} {
		if t.has(field) && !nonEmpty(t[field]) {
			c.problem(where, "'%s' must be a non-empty string", field)
		}
	}
	if t.defined("view") && !oneOf(t["view"], views) {
		c.problem(where, "'view' must be file or diff")
	}
	if t.defined("mode") && !oneOf(t["mode"], modes) {
		c.problem(where, "'mode' must be delta or asis")
	}
	if t.defined("block") && !t.defined("path") {
		c.problem(where, "'block' needs 'path'")
	}
	if step.has("highlight") {
		c.ranges(where, "highlight", step["highlight"], noRange)
	}
}

// breakdowns checks the breakdown of each content the review shows: every
// changed file at each commit, and as it was where the review starts.
func (c *checker) breakdowns(target store.Target) error {
	repo := c.store.Repo()
	empty, err := repo.EmptyRevision()
	if err != nil {
		return err
	}
	atStart, err := repo.IDs(target.Start)
	if err != nil {
		return err
	}
	paths := map[string]string{} // content id => the path it is shown for
	for _, commit := range target.Commits {
		from := empty
		if len(commit.Parents) > 0 {
			from = commit.Parents[0]
		}
		changes, err := repo.Changes(from, commit.Revision)
		if err != nil {
			return err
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
	for _, blob := range slices.Sorted(maps.Keys(paths)) {
		where := fmt.Sprintf("breakdowns/%s.json (%s)", blob, paths[blob])
		// Only text needs a breakdown: binary files and images are
		// not counted.
		content, err := repo.Blob(blob)
		if err != nil {
			return err
		}
		text := kind.IsText(paths[blob], content)
		if text {
			c.result.Contents++
		}
		data, err := os.ReadFile(c.store.BreakdownFile(blob))
		if errors.Is(err, fs.ErrNotExist) {
			if text {
				c.result.Unbroken++
			}
			continue
		}
		if err != nil {
			return fmt.Errorf("read %s: %w", where, err)
		}
		if !json.Valid(data) {
			c.problem(where, "is not valid JSON")
			continue
		}
		lines, err := c.blobLines(blob)
		if err != nil {
			return err
		}
		c.breakdown(where, data, lines)
	}
	return nil
}

func (c *checker) breakdown(where string, data json.RawMessage, lines []string) {
	blocks, ok := list(data)
	if !ok {
		c.problem(where, "must be a list of blocks")
		return
	}
	names := map[string]bool{}
	codeOwner := map[int]string{}
	docOwner := map[int]string{}
	for n, v := range blocks {
		block, ok := object(v)
		if !ok {
			c.problem(fmt.Sprintf("%s block %d", where, n+1), "must be an object")
			continue
		}
		name, _ := text(block["name"])
		if !nonEmpty(block["name"]) {
			c.problem(fmt.Sprintf("%s block %d", where, n+1), "'name' must be a non-empty string")
			continue
		}
		at := fmt.Sprintf("%s block '%s'", where, name)
		if names[name] {
			c.problem(at, "repeats a name")
		}
		names[name] = true
		if block.has("renamed_from") && !nonEmpty(block["renamed_from"]) {
			c.problem(at, "'renamed_from' must be a non-empty string")
		}

		// A block with documentation and no code is a free-standing docs
		// section.
		free := !block.has("lines") && block.has("doc_lines")
		code := !free && c.ranges(at, "lines", block["lines"], len(lines))
		docs := !block.has("doc_lines") || c.ranges(at, "doc_lines", block["doc_lines"], len(lines))
		if code {
			c.firstLine(at, block, lines)
		}

		// Blocks may share documentation (one paragraph documenting several
		// subs), never code, and one block's code is never another's docs.
		type part struct {
			code  bool
			first int
			last  int
		}
		var mine []part
		if code {
			for _, r := range ranges(block["lines"]) {
				mine = append(mine, part{true, r[0], r[1]})
			}
		}
		if docs {
			for _, r := range ranges(block["doc_lines"]) {
				mine = append(mine, part{false, r[0], r[1]})
			}
		}
		for _, p := range mine {
			for line := p.first; line <= p.last; line++ {
				other, taken := codeOwner[line]
				if !taken && p.code {
					other, taken = docOwner[line]
				}
				if taken && other != name {
					c.problem(at, "line %d is also in block '%s'", line, other)
					break
				}
				if p.code {
					codeOwner[line] = name
				} else if _, ok := docOwner[line]; !ok {
					docOwner[line] = name
				}
			}
		}
	}
}

// ranges reads a range list already checked.
func ranges(v json.RawMessage) [][2]int {
	var out [][2]int
	l, _ := list(v)
	for _, r := range l {
		if first, last, ok := lineRange(r); ok {
			out = append(out, [2]int{first, last})
		}
	}
	return out
}

func (c *checker) firstLine(at string, block fields, lines []string) {
	want, ok := text(block["first_line"])
	if !ok {
		c.problem(at, "'first_line' must be the text of its first line")
		return
	}
	first := ranges(block["lines"])[0][0]
	have := ""
	if first <= len(lines) {
		have = lines[first-1]
	}
	have = strings.TrimSpace(have)
	if strings.TrimSpace(want) != have {
		c.problem(at, "'first_line' does not match line %d: '%s'", first, have)
	}
}

// blobLines is a content's lines, nil when blob names no content.
func (c *checker) blobLines(blob string) ([]string, error) {
	if lines, ok := c.lines[blob]; ok {
		return lines, nil
	}
	repo := c.store.Repo()
	ok, err := repo.HasBlob(blob)
	if err != nil {
		return nil, err
	}
	var lines []string
	if ok {
		data, err := repo.Blob(blob)
		if err != nil {
			return nil, err
		}
		lines = splitLines(strings.ToValidUTF8(string(data), "\uFFFD"))
	}
	c.lines[blob] = lines
	return lines, nil
}

// splitLines is text's lines without their newlines; a final newline
// starts no line.
func splitLines(text string) []string {
	if text == "" {
		return []string{}
	}
	return strings.Split(strings.TrimSuffix(text, "\n"), "\n")
}
