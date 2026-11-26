package store

import (
	"encoding/json"
	"errors"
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
	a, err := s.AnchorAt("a.txt", f.c2)
	if err != nil || a.Blob != testrepo.Git(t, f.dir, "rev-parse", f.c2+":a.txt") {
		t.Errorf("a file at a commit: %+v, %v", a, err)
	}
	if _, err := s.AnchorAt("nope.txt", f.c2); err == nil || !strings.Contains(err.Error(), "no file 'nope.txt'") {
		t.Errorf("no such file: %v", err)
	}
	testrepo.Write(t, f.dir, "wip.txt", "new\n")
	a, err = s.AnchorWorkingTree("wip.txt")
	if err != nil {
		t.Fatal(err)
	}
	if got := testrepo.Git(t, f.dir, "cat-file", "blob", a.Blob); got != "new" {
		t.Errorf("the working tree's file, stored: %q", got)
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
