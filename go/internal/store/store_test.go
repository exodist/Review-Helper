package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

// fixture is a repository of three commits with reviews "range" (base to
// head) and "single" (the second commit alone).
type fixture struct {
	dir        string
	repo       *git.Repo
	c1, c2, c3 string
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	dir := testrepo.New(t)
	f := fixture{dir: dir}
	f.c1 = testrepo.Commit(t, dir, "One", map[string]*string{"a.txt": testrepo.Text("one\n")})
	f.c2 = testrepo.Commit(t, dir, "Two", map[string]*string{"a.txt": testrepo.Text("one\ntwo\n")})
	f.c3 = testrepo.Commit(t, dir, "Three", map[string]*string{"b.txt": testrepo.Text("bee\n")})
	testrepo.Review(t, dir, "range", `{"title":"A range","base":"`+f.c1+`","head":"`+f.c3+`"}`)
	testrepo.Review(t, dir, "single", `{"head":"`+f.c2+`"}`)
	repo, err := git.Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	f.repo = repo
	return f
}

func (f fixture) open(t *testing.T, which string) *Store {
	t.Helper()
	s, err := Find(f.repo, which)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestFind(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	if s.Name != "range" || s.Dir != filepath.Join(f.dir, "reviews", "range") {
		t.Errorf("by name: %q in %q", s.Name, s.Dir)
	}
	if byDir := f.open(t, filepath.Join(f.dir, "reviews", "single")); byDir.Name != "single" {
		t.Errorf("by directory: %q", byDir.Name)
	}

	wt := filepath.Join(t.TempDir(), "wt")
	testrepo.Git(t, f.dir, "worktree", "add", "-q", wt)
	other, err := git.Find(wt)
	if err != nil {
		t.Fatal(err)
	}
	if s, err := Find(other, "range"); err != nil || s.Dir != filepath.Join(f.dir, "reviews", "range") {
		t.Errorf("a linked worktree finds the main worktree's reviews: %v, %v", s, err)
	}

	for which, want := range map[string]string{
		"nope":    "no review 'nope'",
		"../x":    "no review directory '../x'",
		".hidden": "bad review name '.hidden'",
	} {
		if _, err := Find(f.repo, which); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Find(%q): %v, want %q", which, err, want)
		}
	}
}

func TestTarget(t *testing.T) {
	f := newFixture(t)
	rng, err := f.open(t, "range").Target()
	if err != nil {
		t.Fatal(err)
	}
	if rng.Start != f.c1 || rng.Head != f.c3 || len(rng.Commits) != 2 || rng.Commits[0].Revision != f.c2 {
		t.Errorf("a range starts at its base: %+v", rng)
	}
	single, err := f.open(t, "single").Target()
	if err != nil {
		t.Fatal(err)
	}
	if single.Start != f.c1 || len(single.Commits) != 1 || single.Commits[0].Revision != f.c2 {
		t.Errorf("a single commit starts at its parent: %+v", single)
	}
}

func TestRecords(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	newer, err := s.AddNote(Note{Color: "red", Sentence: "Wrong.", Time: 5})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddNote(Note{Sentence: "Older.", Time: 1}); err != nil {
		t.Fatal(err)
	}
	testrepo.Write(t, f.dir, "reviews/range/notes/broken.json", "{")
	testrepo.Write(t, f.dir, "reviews/range/notes/list.json", "[1]")
	testrepo.Write(t, f.dir, "reviews/range/notes/typed.json", `{"sentence":5}`)
	testrepo.Write(t, f.dir, "reviews/range/notes/when.json", `{"sentence":"Late.","time":"yesterday"}`)

	notes, err := s.Notes()
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, n := range notes {
		got = append(got, n.Sentence)
	}
	if want := []string{"Late.", "Older.", "Wrong."}; !reflect.DeepEqual(got, want) {
		t.Errorf("notes oldest first, those that do not parse left out, a time that is no number none: %q, want %q", got, want)
	}
	if n, err := s.Note(newer); err != nil || n.ID != newer || n.Color != "red" {
		t.Errorf("one note by id: %+v, %v", n, err)
	}
	for _, id := range []string{"nope", "list", "../x"} {
		if _, err := s.Note(id); !errors.Is(err, ErrNotFound) {
			t.Errorf("Note(%q): %v, want ErrNotFound", id, err)
		}
	}
	if _, err := s.Note("broken"); err == nil || errors.Is(err, ErrNotFound) {
		t.Errorf("a note that is not JSON is an error: %v", err)
	}
}

func TestWrittenFiles(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	id, err := s.AddComment(Comment{Author: "Ann <ann@example.com>", Body: "Why?", Time: 7,
		Anchor: &Anchor{Path: "a.txt", Blob: "abcd", Lines: []Range{{1, 2}}}})
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(s.Dir, "discussion", id+".json"))
	if err != nil {
		t.Fatal(err)
	}
	want := `{
   "anchor": {
      "blob": "abcd",
      "lines": [
         [
            1,
            2
         ]
      ],
      "path": "a.txt"
   },
   "author": "Ann <ann@example.com>",
   "body": "Why?",
   "time": 7
}
`
	if string(data) != want {
		t.Errorf("pretty-printed with sorted keys, nothing escaped:\n%s\nwant\n%s", data, want)
	}
}

func TestUnflagKeepsWhatItDoesNotKnow(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "single")
	testrepo.Write(t, f.dir, "reviews/single/notes/flag.json", `{"color":"red","sentence":"Broken.","x_tool_score":3}`)
	top, _ := s.AddComment(Comment{Author: "Ann", Body: "Fix it.", Anchor: &Anchor{Note: "flag"}})
	reply, _ := s.AddComment(Comment{Author: "Bot", Body: "Done.", Parent: top})
	other, _ := s.AddComment(Comment{Author: "Ann", Body: "Unrelated."})

	n, err := s.Unflag("flag", "Fixed.", "Bot")
	if err != nil || n != 1 {
		t.Fatalf("Unflag: %d, %v; want one thread archived", n, err)
	}
	var fields map[string]any
	data, _ := os.ReadFile(filepath.Join(s.Dir, "notes", "flag.json"))
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatal(err)
	}
	resolved, _ := fields["resolved"].(map[string]any)
	if _, has := fields["color"]; has || resolved["color"] != "red" || resolved["reason"] != "Fixed." || fields["x_tool_score"] != 3.0 {
		t.Errorf("the color moves into resolved, other fields stay: %v", fields)
	}
	if c, _ := s.Comment(top); c.Archived == nil || c.Archived.By != "Bot" {
		t.Errorf("the thread is archived by Bot: %+v", c.Archived)
	}
	for _, id := range []string{reply, other} {
		if c, _ := s.Comment(id); c.Archived != nil {
			t.Errorf("comment %s is not archived: %+v", id, c)
		}
	}
	if _, err := s.Unflag("flag", "again", "Bot"); err == nil || !strings.Contains(err.Error(), "not a flag") {
		t.Errorf("a journal entry is not unflagged: %v", err)
	}
	if err := s.SetArchived(reply, "Ann", true); !errors.Is(err, ErrReply) {
		t.Errorf("a reply is not archived: %v", err)
	}
	if err := s.SetArchived(top, "", false); err != nil {
		t.Fatal(err)
	}
	if c, _ := s.Comment(top); c.Archived != nil {
		t.Errorf("restored: %+v", c.Archived)
	}
}

func TestEditComment(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	id, _ := s.AddComment(Comment{Author: "Ann", Body: "Hmm."})
	body := "Hmm!"
	if err := s.EditComment(id, CommentEdit{Body: &body}); err != nil {
		t.Fatal(err)
	}
	if c, _ := s.Comment(id); c.Body != "Hmm!" || c.Edited == 0 || c.Author != "Ann" {
		t.Errorf("edited, the rest kept: %+v", c)
	}
	if err := s.EditComment("nope", CommentEdit{Body: &body}); !errors.Is(err, ErrNotFound) {
		t.Errorf("no such comment: %v", err)
	}
}

func TestSeen(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	for _, m := range []struct{ who, note string }{{"Ann <ann@example.com>", "n1"}, {"Bob", "n1"}, {"Bob", "n2"}} {
		if err := s.SetSeen(m.who, m.note, true); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(filepath.Join(s.Dir, "seen", "Ann-ann-example.com.json")); err != nil {
		t.Errorf("a file per reviewer: %v", err)
	}
	first, _ := s.Seen()
	if err := s.SetSeen("Bob", "n1", true); err != nil {
		t.Fatal(err)
	}
	if err := s.SetSeen("Bob", "n2", false); err != nil {
		t.Fatal(err)
	}
	seen, err := s.Seen()
	if err != nil {
		t.Fatal(err)
	}
	if len(seen["n1"]) != 2 || seen["n1"][1] != first["n1"][1] || len(seen["n2"]) != 0 {
		t.Errorf("a mark keeps its time, and is cleared: %+v", seen)
	}
}

func TestSeenFiles(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	b1 := testrepo.Git(t, f.dir, "rev-parse", f.c1+":a.txt")
	b2 := testrepo.Git(t, f.dir, "rev-parse", f.c2+":a.txt")
	testrepo.Write(t, f.dir, "reviews/range/seen/Cat.json", `{"reviewer":"Cat","notes":{"n1":5}}`)

	tests := []struct {
		name   string
		who    string
		blob   string
		seen   bool
		viewed map[string][]string // blob => who has viewed it, after
	}{
		{"a content viewed", "Cat", b1, true, map[string][]string{b1: {"Cat"}}},
		{"by another reviewer", "Ann <ann@example.com>", b1, true, map[string][]string{b1: {"Ann <ann@example.com>", "Cat"}}},
		{"another content of the file", "Cat", b2, true, map[string][]string{b1: {"Ann <ann@example.com>", "Cat"}, b2: {"Cat"}}},
		{"not viewed again", "Cat", b1, false, map[string][]string{b1: {"Ann <ann@example.com>"}, b2: {"Cat"}}},
	}
	for _, tt := range tests {
		if err := s.SetSeenFile(tt.who, tt.blob, tt.seen); err != nil {
			t.Fatalf("%s: %v", tt.name, err)
		}
		seen, err := s.SeenFiles()
		if err != nil {
			t.Fatal(err)
		}
		got := map[string][]string{}
		for blob, marks := range seen {
			for _, m := range marks {
				got[blob] = append(got[blob], m.Reviewer)
			}
		}
		if !reflect.DeepEqual(got, tt.viewed) {
			t.Errorf("%s: %v, want %v", tt.name, got, tt.viewed)
		}
	}

	first, _ := s.SeenFiles()
	if err := s.SetSeenFile("Cat", b2, true); err != nil {
		t.Fatal(err)
	}
	if again, _ := s.SeenFiles(); again[b2][0] != first[b2][0] {
		t.Errorf("a mark already there keeps its time: %v, was %v", again[b2], first[b2])
	}
	if seen, _ := s.Seen(); len(seen["n1"]) != 1 || seen["n1"][0].Time != 5 {
		t.Errorf("the note marks beside them are kept: %v", seen)
	}
}

func TestBreakdown(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	blob := testrepo.Git(t, f.dir, "rev-parse", f.c2+":a.txt")
	if b, err := s.Breakdown(blob); err != nil || b != nil {
		t.Errorf("none yet: %v, %v", b, err)
	}
	testrepo.Write(t, f.dir, "reviews/breakdowns/"+blob+".json", `[{"name":"one","lines":[[1,1]],"first_line":"one"}]`)
	want := []Block{{Name: "one", Lines: []Range{{1, 1}}, FirstLine: "one"}}
	if b, err := s.Breakdown(blob); err != nil || !reflect.DeepEqual(b, want) {
		t.Errorf("shared by every review, by content: %+v, %v", b, err)
	}
	if b, _ := s.Breakdown("../x"); b != nil {
		t.Errorf("only a content id: %+v", b)
	}
}

func TestAnchors(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	testrepo.Write(t, f.dir, "wip.txt", "new\nlines\nno newline")
	tests := []struct {
		name    string
		path    string
		rev     string // "" for the working tree
		lines   []Range
		wantErr string
	}{
		{name: "a file at a commit", path: "a.txt", rev: f.c2},
		{name: "its last line", path: "a.txt", rev: f.c2, lines: []Range{{1, 1}, {2, 2}}},
		{name: "past its end", path: "a.txt", rev: f.c2, lines: []Range{{1, 1}, {2, 3}}, wantErr: "line 3 is past the end of 'a.txt' at '" + f.c2 + "', which has 2 line(s)"},
		{name: "no such file", path: "nope.txt", rev: f.c2, wantErr: "no file 'nope.txt'"},
		{name: "the working tree", path: "wip.txt"},
		{name: "a last line with no newline", path: "wip.txt", lines: []Range{{3, 3}}},
		{name: "past the working tree's end", path: "wip.txt", lines: []Range{{2, 4}}, wantErr: "line 4 is past the end of 'wip.txt', which has 3 line(s)"},
		{name: "not in the working tree", path: "gone.txt", lines: []Range{{1, 1}}, wantErr: "no such file: gone.txt"},
	}
	for _, tt := range tests {
		var a Anchor
		var err error
		if tt.rev != "" {
			a, err = s.AnchorAt(tt.path, tt.rev, tt.lines)
		} else {
			a, err = s.AnchorWorkingTree(tt.path, tt.lines)
		}
		if tt.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("%s: %v, want %q", tt.name, err, tt.wantErr)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", tt.name, err)
			continue
		}
		if a.Path != tt.path || !reflect.DeepEqual(a.Lines, tt.lines) || a.Blob == "" {
			t.Errorf("%s: %+v", tt.name, a)
		}
		if tt.rev != "" && a.Blob != testrepo.Git(t, f.dir, "rev-parse", tt.rev+":"+tt.path) {
			t.Errorf("%s: the blob at the commit: %+v", tt.name, a)
		}
		if tt.rev == "" && testrepo.Git(t, f.dir, "cat-file", "blob", a.Blob) != "new\nlines\nno newline" {
			t.Errorf("%s: the working tree's file, stored: %+v", tt.name, a)
		}
	}
}

// TestRewritesKeepUnknownFields rewrites records that hold fields this
// backend does not know, and checks every one is kept.
func TestRewritesKeepUnknownFields(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "single")
	write := func(rel, content string) { testrepo.Write(t, f.dir, "reviews/single/"+rel, content) }
	write("notes/flag.json", `{"color":"red","sentence":"Broken.","x_tool":{"score":3}}`)
	write("discussion/c1.json", `{"author":"Ann","body":"Fix it.","anchor":{"note":"flag","x_where":1},"x_tool":"a","time":1}`)
	write("discussion/c2.json", `{"author":"Ann","body":"Hmm.","x_tool":"b","time":2}`)
	write("discussion/c3.json", `{"author":"Ann","body":"Old.","x_tool":"c","time":3,"archived":{"by":"Bob","time":4,"x_why":"done"}}`)
	write("seen/Ann.json", `{"reviewer":"Ann","notes":{"old":5},"x_tool":"d"}`)
	body := "Hmm!"
	blob := testrepo.Git(t, f.dir, "rev-parse", f.c2+":a.txt")

	tests := []struct {
		name   string
		change func() error
		file   string
		keep   []string // fields, by name, that keep the JSON they had
	}{
		{"unflag: the flag", func() error { _, err := s.Unflag("flag", "Fixed.", "Bot"); return err }, "notes/flag.json", []string{"x_tool", "sentence"}},
		{"unflag: the thread it archives", nil, "discussion/c1.json", []string{"x_tool", "anchor", "body"}},
		{"a comment edit", func() error { return s.EditComment("c2", CommentEdit{Body: &body}) }, "discussion/c2.json", []string{"x_tool", "author", "time"}},
		{"archiving", func() error { return s.SetArchived("c3", "Ann", false) }, "discussion/c3.json", []string{"x_tool", "body"}},
		{"restoring", func() error { return s.SetArchived("c3", "Ann", true) }, "discussion/c3.json", []string{"x_tool", "body"}},
		{"a seen mark", func() error { return s.SetSeen("Ann", "flag", true) }, "seen/Ann.json", []string{"x_tool"}},
		{"a seen mark cleared", func() error { return s.SetSeen("Ann", "flag", false) }, "seen/Ann.json", []string{"x_tool", "reviewer"}},
		{"a file viewed", func() error { return s.SetSeenFile("Ann", blob, true) }, "seen/Ann.json", []string{"x_tool", "notes"}},
		{"a file not viewed", func() error { return s.SetSeenFile("Ann", blob, false) }, "seen/Ann.json", []string{"x_tool", "notes", "reviewer"}},
	}
	read := func(rel string) map[string]json.RawMessage {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(s.Dir, rel))
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(data, &fields); err != nil {
			t.Fatal(err)
		}
		return fields
	}
	compact := func(raw json.RawMessage) string {
		var v any
		_ = json.Unmarshal(raw, &v)
		b, _ := json.Marshal(v)
		return string(b)
	}
	for _, tt := range tests {
		before := read(tt.file)
		if tt.change != nil {
			if err := tt.change(); err != nil {
				t.Fatalf("%s: %v", tt.name, err)
			}
		}
		after := read(tt.file)
		for _, name := range tt.keep {
			if compact(after[name]) != compact(before[name]) {
				t.Errorf("%s: %s was %s, is %s", tt.name, name, before[name], after[name])
			}
		}
	}
	if seen := read("seen/Ann.json"); compact(seen["notes"]) != `{"old":5}` {
		t.Errorf("a seen file keeps the marks it does not touch: %s", seen["notes"])
	}
}

func TestUnflagLeavesArchivedThreads(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "single")
	testrepo.Write(t, f.dir, "reviews/single/notes/flag.json", `{"color":"yellow","sentence":"Hmm."}`)
	testrepo.Write(t, f.dir, "reviews/single/discussion/old.json", `{"author":"Ann","body":"Done?","anchor":{"note":"flag"},"archived":{"by":"Bob","time":4}}`)
	open, _ := s.AddComment(Comment{Author: "Ann", Body: "Why?", Anchor: &Anchor{Note: "flag"}})

	n, err := s.Unflag("flag", "Settled.", "Cat")
	if err != nil || n != 1 {
		t.Fatalf("Unflag: %d, %v; want the one open thread archived", n, err)
	}
	if c, _ := s.Comment("old"); c.Archived == nil || *c.Archived != (Archived{By: "Bob", Time: 4}) {
		t.Errorf("an archived thread keeps its archived time and by: %+v", c.Archived)
	}
	if c, _ := s.Comment(open); c.Archived == nil || c.Archived.By != "Cat" {
		t.Errorf("an open thread is archived by Cat: %+v", c.Archived)
	}
}

func TestLeftOutFilesAreLogged(t *testing.T) {
	f := newFixture(t)
	s := f.open(t, "range")
	var logged strings.Builder
	s.Log = log.New(&logged, "", 0)
	blob := testrepo.Git(t, f.dir, "rev-parse", f.c2+":a.txt")
	testrepo.Write(t, f.dir, "reviews/range/notes/broken.json", "{")
	testrepo.Write(t, f.dir, "reviews/range/discussion/typed.json", `{"author":"Ann","body":5}`)
	testrepo.Write(t, f.dir, "reviews/range/seen/Ann.json", `{"reviewer":"Ann","notes":[]}`)
	testrepo.Write(t, f.dir, "reviews/range/seen/Bob.json", `{"reviewer":"Bob","files":[]}`)
	testrepo.Write(t, f.dir, "reviews/breakdowns/"+blob+".json", `[{"name":5}]`)

	tests := []struct {
		name   string
		guide  string
		read   func() (int, error) // how many it reads
		logged string
	}{
		{name: "a note", read: func() (int, error) { n, err := s.Notes(); return len(n), err }, logged: "notes/broken.json"},
		{name: "a comment", read: func() (int, error) { c, err := s.Discussion(); return len(c), err }, logged: "discussion/typed.json"},
		{name: "a seen file", read: func() (int, error) { m, err := s.Seen(); return len(m), err }, logged: "seen/Ann.json"},
		{name: "a seen file's viewed files", read: func() (int, error) { m, err := s.SeenFiles(); return len(m), err }, logged: "seen/Bob.json"},
		{name: "a breakdown", read: func() (int, error) { b, err := s.Breakdown(blob); return len(b), err }, logged: blob + ".json"},
		{name: "a guide that is no list", guide: `{"commentary":"Hi."}`, read: func() (int, error) { g, err := s.Guide(); return len(g), err }, logged: "guide.json:"},
		{name: "a guide that is no JSON", guide: `[`, read: func() (int, error) { g, err := s.Guide(); return len(g), err }, logged: "guide.json:"},
		{name: "a guide step", guide: `[{"commentary":5},{"commentary":"Hi."}]`, read: func() (int, error) { g, err := s.Guide(); return len(g) - 1, err }, logged: "guide.json, step 1:"},
	}
	for _, tt := range tests {
		logged.Reset()
		if tt.guide != "" {
			testrepo.Write(t, f.dir, "reviews/range/guide.json", tt.guide)
		}
		n, err := tt.read()
		if err != nil || n != 0 {
			t.Errorf("%s: read %d, %v; want it left out, and no error", tt.name, n, err)
		}
		if !strings.Contains(logged.String(), "left out: ") || !strings.Contains(logged.String(), tt.logged) {
			t.Errorf("%s: the log names %q: %q", tt.name, tt.logged, logged.String())
		}
	}
}

func TestParseLines(t *testing.T) {
	tests := []struct {
		text    string
		want    []Range
		wantErr string
	}{
		{text: "3-5, 9", want: []Range{{3, 5}, {9, 9}}},
		{text: "7", want: []Range{{7, 7}}},
		{text: "1,", want: []Range{{1, 1}}},
		{text: "5-3", wantErr: "bad line range '5-3'"},
		{text: "x", wantErr: "bad line range 'x'"},
		{text: "0", wantErr: "bad line range '0'"},
		{text: ",1", wantErr: "bad line range ''"},
		{text: "", wantErr: "no lines in ''"},
	}
	for _, tt := range tests {
		got, err := ParseLines(tt.text)
		if tt.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("ParseLines(%q): %v, want %q", tt.text, err, tt.wantErr)
			}
			continue
		}
		if err != nil || !reflect.DeepEqual(got, tt.want) {
			t.Errorf("ParseLines(%q) = %v, %v; want %v", tt.text, got, err, tt.want)
		}
	}
}

func TestFormatLines(t *testing.T) {
	tests := []struct {
		ranges []Range
		want   string
	}{
		{ranges: []Range{{3, 5}, {9, 9}}, want: "3-5,9"},
		{ranges: []Range{{7, 7}}, want: "7"},
		{ranges: nil, want: ""},
	}
	for _, tt := range tests {
		if got := FormatLines(tt.ranges); got != tt.want {
			t.Errorf("FormatLines(%v) = %q, want %q", tt.ranges, got, tt.want)
		}
	}
}

func TestSlug(t *testing.T) {
	for in, want := range map[string]string{
		"Tess Tester <tess@example.com>": "Tess-Tester-tess-example.com",
		"bob":                            "bob",
		".hidden":                        "hidden",
		"<<>>":                           "unknown",
		"Åsa":                            "sa",
	} {
		if got := Slug(in); got != want {
			t.Errorf("Slug(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRangeAndTime(t *testing.T) {
	var r Range
	for _, bad := range []string{`[1]`, `[1,2,3]`, `[1.5,2]`, `"1-2"`} {
		if json.Unmarshal([]byte(bad), &r) == nil {
			t.Errorf("Range from %s should fail", bad)
		}
	}
	var tm Time
	for in, want := range map[string]Time{`17`: 17, `17.9`: 17, `"x"`: 0, `null`: 0} {
		tm = 99
		if err := json.Unmarshal([]byte(in), &tm); err != nil || tm != want {
			t.Errorf("Time from %s = %d, %v; want %d", in, tm, err, want)
		}
	}
}

func TestUsedBlobs(t *testing.T) {
	tests := []struct {
		name       string
		files      map[string]string // under the review "range"
		wantShown  bool              // the contents it shows are used
		wantNamed  []string          // the blobs its records name
		wantBroken string
	}{
		{name: "the contents it shows", wantShown: true},
		{name: "records name blobs", wantShown: true, wantNamed: []string{"beef", "cafe", "f00d"},
			files: map[string]string{
				"notes/n.json":      `{"sentence":"S.","anchors":[{"blob":"beef"},"x",{"blob":1}]}`,
				"discussion/c.json": `{"author":"A","body":"B","anchor":{"blob":"cafe"}}`,
				"seen/s.json":       `{"reviewer":"R","files":{"f00d":1}}`,
			}},
		{name: "shapes that do not fit break nothing", wantShown: true,
			files: map[string]string{
				"notes/n.json":      `[1]`,
				"notes/m.json":      `{"anchors":"x"}`,
				"discussion/c.json": `{"anchor":"x"}`,
				"seen/s.json":       `{"files":[1]}`,
				"guide.json":        `{"x":1}`,
			}},
		{name: "a broken review keeps what its records name", wantNamed: []string{"beef"},
			wantBroken: "unknown revision 'nope'",
			files: map[string]string{
				"review.json":  `{"head":"nope"}`,
				"notes/n.json": `{"sentence":"S.","anchors":[{"blob":"beef"}]}`,
			}},
		{name: "the first file that does not parse is why", wantBroken: "discussion/c.json does not parse",
			files: map[string]string{"discussion/c.json": `{`, "seen/s.json": `{`, "review.json": `{"head":"nope"}`}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newFixture(t)
			for path, content := range tt.files {
				testrepo.Write(t, f.dir, "reviews/range/"+path, content)
			}
			uses, err := f.open(t, "range").UsedBlobs()
			if err != nil {
				t.Fatal(err)
			}
			want := map[string]bool{}
			if tt.wantShown {
				for _, spec := range []string{f.c1 + ":a.txt", f.c2 + ":a.txt", f.c3 + ":b.txt"} {
					want[testrepo.Git(t, f.dir, "rev-parse", spec)] = true
				}
			}
			for _, blob := range tt.wantNamed {
				want[blob] = true
			}
			if !reflect.DeepEqual(uses.Blobs, want) || uses.Broken != tt.wantBroken {
				t.Errorf("got %v %q, want %v %q", uses.Blobs, uses.Broken, want, tt.wantBroken)
			}
		})
	}
}

// TestUsedBlobsAnchorPaths: each file a note or a comment names counts at
// the head and at the start, for a review that is not broken.
func TestUsedBlobsAnchorPaths(t *testing.T) {
	tests := []struct {
		name       string
		review     string // review.json, %s the start
		files      map[string]string
		wantKept   bool // k.txt's blob is used
		wantBroken string
	}{
		{name: "a note's path", review: `{"base":"%s","head":"main"}`, wantKept: true,
			files: map[string]string{"notes/n.json": `{"sentence":"S.","anchors":[{"path":"k.txt","blob":"beef"}]}`}},
		{name: "a comment's path", review: `{"base":"%s","head":"main"}`, wantKept: true,
			files: map[string]string{"discussion/c.json": `{"author":"A","body":"B","anchor":{"path":"k.txt"}}`}},
		{name: "paths naming nothing, or not strings", review: `{"base":"%s","head":"main"}`,
			files: map[string]string{"notes/n.json": `{"anchors":[{"path":"nope"},{"path":""},{"path":["k.txt"]}]}`}},
		{name: "a broken review's paths count for nothing", review: `{"base":"%s","head":"nope"}`,
			wantBroken: "unknown revision 'nope'",
			files:      map[string]string{"notes/n.json": `{"anchors":[{"path":"k.txt"}]}`}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := testrepo.New(t)
			start := testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\n"), "k.txt": testrepo.Text("kept\n")})
			testrepo.Commit(t, dir, "Change", map[string]*string{"a.txt": testrepo.Text("two\n")})
			testrepo.Review(t, dir, "r", fmt.Sprintf(tt.review, start))
			for path, content := range tt.files {
				testrepo.Write(t, dir, "reviews/r/"+path, content)
			}
			repo, err := git.Find(dir)
			if err != nil {
				t.Fatal(err)
			}
			s, err := Find(repo, "r")
			if err != nil {
				t.Fatal(err)
			}
			uses, err := s.UsedBlobs()
			if err != nil {
				t.Fatal(err)
			}
			k := testrepo.Git(t, dir, "rev-parse", "main:k.txt")
			if uses.Blobs[k] != tt.wantKept || uses.Broken != tt.wantBroken {
				t.Errorf("k.txt used %v, broken %q; want %v %q", uses.Blobs[k], uses.Broken, tt.wantKept, tt.wantBroken)
			}
		})
	}
}
