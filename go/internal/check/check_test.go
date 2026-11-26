package check

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/store"
	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

const foo = "package Foo;\n\nsub one {\n    1;\n}\n\n__END__\n\n=item one\n\n=cut\n"

type fixture struct {
	t    *testing.T
	dir  string
	blob string // Foo.pm's content at the head
	s    *store.Store
}

func newFixture(t *testing.T) *fixture {
	dir := testrepo.New(t)
	c1 := testrepo.Commit(t, dir, "Start", map[string]*string{"README": testrepo.Text("hi\n")})
	c2 := testrepo.Commit(t, dir, "Foo", map[string]*string{"Foo.pm": testrepo.Text(foo)})
	testrepo.Review(t, dir, "r", `{"base":"`+c1+`","head":"`+c2+`"}`)
	repo, err := git.Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	s, err := store.Find(repo, "r")
	if err != nil {
		t.Fatal(err)
	}
	return &fixture{t: t, dir: dir, blob: testrepo.Git(t, dir, "rev-parse", c2+":Foo.pm"), s: s}
}

// write writes a file under reviews/, replacing what was there.
func (f *fixture) write(path, content string) {
	testrepo.Write(f.t, f.dir, "reviews/"+path, content)
	f.t.Cleanup(func() { os.Remove(filepath.Join(f.dir, "reviews", path)) })
}

func (f *fixture) problems() []string {
	f.t.Helper()
	res, err := Run(f.s)
	if err != nil {
		f.t.Fatal(err)
	}
	slices.Sort(res.Problems)
	return res.Problems
}

func (f *fixture) expect(name string, want ...string) {
	f.t.Helper()
	slices.Sort(want)
	if got := f.problems(); !slices.Equal(got, want) {
		f.t.Errorf("%s:\n got %q\nwant %q", name, got, want)
	}
}

func TestClean(t *testing.T) {
	f := newFixture(t)
	res, err := Run(f.s)
	if err != nil || len(res.Problems) != 0 || res.Contents != 1 || res.Unbroken != 1 {
		t.Errorf("a review with nothing in it: %+v, %v", res, err)
	}
	f.write("breakdowns/"+f.blob+".json", `[{"name":"one","lines":[[3,5]],"first_line":"sub one {","doc_lines":[[9,11]]}]`)
	f.write("r/notes/n.json", `{"color":"red","kind":"note","sentence":"Hmm.","anchors":[{"path":"Foo.pm","blob":"`+f.blob+`","lines":[[3,4]]}]}`)
	f.write("r/discussion/c.json", `{"author":"Ann","body":"Why?","anchor":{"path":"Foo.pm","blob":"`+f.blob+`","block":"one"}}`)
	f.write("r/discussion/d.json", `{"author":"Agent","body":"Because.","parent":"c"}`)
	f.write("r/guide.json", `[{"target":{"path":"Foo.pm"},"commentary":"The new module."}]`)
	f.expect("notes, comments, a breakdown and a guide that fit")
}

func TestCountsTextOnly(t *testing.T) {
	dir := testrepo.New(t)
	start := testrepo.Commit(t, dir, "Start", map[string]*string{
		"old.txt": testrepo.Text("going\n"), "old.bin": testrepo.Text("\x00gone"), "keep.txt": testrepo.Text("v1\n"),
	})
	testrepo.Commit(t, dir, "Change", map[string]*string{
		"old.txt": nil, "old.bin": nil, "keep.txt": testrepo.Text("v2\n"),
		"logo.png": testrepo.Text("not checked: an image by its name"), "data.bin": testrepo.Text("a\x00b"),
		"new.pm": testrepo.Text("package New;\n"),
	})
	head := testrepo.Commit(t, dir, "Again", map[string]*string{"keep.txt": testrepo.Text("v3\n")})
	testrepo.Review(t, dir, "r", `{"base":"`+start+`","head":"`+head+`"}`)
	repo, err := git.Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	s, err := store.Find(repo, "r")
	if err != nil {
		t.Fatal(err)
	}
	blob := testrepo.Git(t, dir, "rev-parse", head+":keep.txt")
	testrepo.Write(t, dir, "reviews/breakdowns/"+blob+".json", `[{"name":"all","lines":[[1,1]],"first_line":"v3"}]`)

	res, err := Run(s)
	// Text: old.txt before (deleted), keep.txt before, after Change and
	// after Again, new.pm. Not: old.bin, logo.png, data.bin.
	if err != nil || len(res.Problems) != 0 || res.Contents != 5 || res.Unbroken != 4 {
		t.Errorf("text contents counted, binary files and images not: %+v, %v", res, err)
	}
}

func TestReviewJSON(t *testing.T) {
	f := newFixture(t)
	testrepo.Review(t, f.dir, "r", `{"head":"nope"}`)
	got := f.problems()
	if len(got) != 1 || got[0] != "review.json: unknown revision 'nope'" {
		t.Errorf("a head that names no commit: %q", got)
	}
	testrepo.Review(t, f.dir, "r", `{"head":""}`)
	f.expect("an empty head", "review.json: 'head' must name a commit")
}

func TestNotes(t *testing.T) {
	f := newFixture(t)
	f.write("r/notes/n1.json", `{"color":"blue","kind":"odd","sentence":"","anchors":[{"path":"Foo.pm","blob":"`+strings.Repeat("0", 40)+`"},{"path":"Foo.pm","blob":"`+f.blob+`","lines":[[10,12]]}]}`)
	f.write("r/notes/n2.json", `[1]`)
	f.write("r/notes/n3.json", `{`)
	f.write("r/notes/n4.json", `{"sentence":"x","color":"red","resolved":{"reason":"","time":1,"color":"red"},"detail":[1],"anchors":{}}`)
	f.expect("every problem, by file",
		"notes/n1.json: 'color' must be yellow or red, or left out",
		"notes/n1.json: 'kind' must be one of: assumption, deviation, note, other, self-review, test-revealed",
		"notes/n1.json: 'sentence' must be a non-empty string",
		"notes/n1.json anchor 1: 'blob' names no content in the repository",
		"notes/n1.json anchor 2: 'lines' range 10-12 is past the end of the file (11 lines)",
		"notes/n2.json: must be an object",
		"notes/n3.json: is not valid JSON",
		"notes/n4.json: 'resolved' must give a reason, a time and the color it had",
		"notes/n4.json: a resolved note has no 'color'",
		"notes/n4.json: 'detail' must be a string",
		"notes/n4.json: 'anchors' must be a list",
	)
}

func TestComments(t *testing.T) {
	f := newFixture(t)
	f.write("r/discussion/d1.json", `{"author":"Ann","body":"x","parent":"gone","kind":"rant","status":"maybe"}`)
	f.write("r/discussion/d2.json", `{"author":"Ann","body":"x","anchor":{"note":"gone"}}`)
	f.write("r/discussion/d3.json", `{"author":"Ann","body":"x","anchor":{"path":"Foo.pm","blob":"`+f.blob+`","block":"two"}}`)
	f.write("r/discussion/d4.json", `{"author":" ","body":"x","parent":"d2","archived":{"time":1}}`)
	f.expect("comments that refer to nothing",
		"discussion/d1.json: 'kind' must be comment or explain",
		"discussion/d1.json: 'status' must be open or resolved",
		"discussion/d1.json: 'parent' names no comment",
		"discussion/d2.json: 'anchor' names no note",
		"discussion/d3.json: 'anchor' names no block 'two' in the breakdown of "+f.blob,
		"discussion/d4.json: 'author' must be a non-empty string",
		"discussion/d4.json: 'archived' must give a time and who archived it",
		"discussion/d4.json: a reply is not archived; its thread is",
	)
}

func TestCommentBlocks(t *testing.T) {
	f := newFixture(t)
	f.write("r/discussion/c.json", `{"author":"Ann","body":"x","anchor":{"path":"Foo.pm","blob":"`+f.blob+`","block":"one"}}`)
	tests := []struct {
		name      string
		breakdown string // "" for none
		want      []string
	}{
		{name: "the block is there", breakdown: `[{"name":"one","lines":[[3,5]],"first_line":"sub one {"}]`},
		{name: "no breakdown", want: []string{"discussion/c.json: 'anchor' names no block 'one' in the breakdown of " + f.blob}},
		{name: "another block", breakdown: `[{"name":"two","lines":[[3,5]],"first_line":"sub one {"}]`,
			want: []string{"discussion/c.json: 'anchor' names no block 'one' in the breakdown of " + f.blob}},
		{name: "a breakdown that does not parse", breakdown: `[{"name":`, want: []string{
			"breakdowns/" + f.blob + ".json (Foo.pm): is not valid JSON",
			"discussion/c.json: 'anchor' names block 'one', but the breakdown of " + f.blob + " does not parse",
		}},
	}
	for _, tt := range tests {
		os.Remove(filepath.Join(f.dir, "reviews", "breakdowns", f.blob+".json"))
		if tt.breakdown != "" {
			f.write("breakdowns/"+f.blob+".json", tt.breakdown)
		}
		f.expect(tt.name, tt.want...)
	}
}

func TestGuide(t *testing.T) {
	f := newFixture(t)
	f.write("r/guide.json", `[{"target":{},"commentary":"Calls the new() method."},{"commentary":"`+strings.Repeat("a", 401)+`"},{"target":{"block":"x","view":"side","mode":"x"},"highlight":[[3,1]],"commentary":"Fine."},{"target":{"path":""},"commentary":"Costs $é."}]`)
	f.expect("commentary must read aloud",
		"guide.json step 1: 'commentary' is read aloud, so it holds no code (backticks, ->, ::, (), sigils)",
		"guide.json step 2: 'commentary' is over 400 characters",
		"guide.json step 2: 'target' must be an object",
		"guide.json step 3: 'view' must be file or diff",
		"guide.json step 3: 'mode' must be delta or asis",
		"guide.json step 3: 'block' needs 'path'",
		"guide.json step 3: 'highlight' must be a list of [first, last] line ranges",
		"guide.json step 4: 'commentary' is read aloud, so it holds no code (backticks, ->, ::, (), sigils)",
		"guide.json step 4: 'path' must be a non-empty string",
	)
	f.write("r/guide.json", `{}`)
	f.expect("a guide is a list", "guide.json: must be a list of steps")
}

func TestSeen(t *testing.T) {
	f := newFixture(t)
	f.write("r/seen/Ann.json", `{"reviewer":"Ann","notes":{},"files":{"`+f.blob+`":1764000000}}`)
	f.expect("viewed file contents map blobs to times")

	const bad = "seen/Ann.json: 'files' must map content ids (blobs) to times"
	tests := []struct{ name, files, want string }{
		{"not an object", `[1]`, bad},
		{"a short id", `{"abc":1}`, bad},
		{"a time that is no number", `{"` + f.blob + `":true}`, bad},
		{"a negative time", `{"` + f.blob + `":-1}`, bad},
		{"a fraction", `{"` + f.blob + `":1.5}`, bad},
		{"null", `null`, bad},
		{"empty", `{}`, ""},
	}
	for _, tt := range tests {
		f.write("r/seen/Ann.json", `{"reviewer":"Ann","files":`+tt.files+`}`)
		if tt.want == "" {
			f.expect(tt.name)
		} else {
			f.expect(tt.name, tt.want)
		}
	}
	f.write("r/seen/Ann.json", `{"reviewer":`)
	f.expect("a seen file that does not parse", "seen/Ann.json: is not valid JSON")
	f.write("r/seen/Ann.json", `[]`)
	f.expect("a seen file that is no object", "seen/Ann.json: must be an object")
}

func TestBreakdowns(t *testing.T) {
	f := newFixture(t)
	where := "breakdowns/" + f.blob + ".json (Foo.pm)"
	tests := []struct {
		name, json string
		want       []string
	}{
		{
			name: "a breakdown that does not fit its file",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"sub two {"},{"name":"one","lines":[[5,6]],"first_line":"}"},{"name":"x","lines":[[1,20]],"first_line":"package Foo;"}]`,
			want: []string{
				where + " block 'one': 'first_line' does not match line 3: 'sub one {'",
				where + " block 'one': repeats a name",
				where + " block 'x': 'lines' range 1-20 is past the end of the file (11 lines)",
			},
		},
		{
			name: "blocks may not share code",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"two","lines":[[5,6]],"first_line":"}"}]`,
			want: []string{where + " block 'two': line 5 is also in block 'one'"},
		},
		{
			name: "a rename names the old block",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"  sub one {  ","renamed_from":""}]`,
			want: []string{where + " block 'one': 'renamed_from' must be a non-empty string"},
		},
		{
			name: "a block of documentation alone needs no code",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"About","doc_lines":[[7,8]]}]`,
		},
		{
			name: "blocks may share documentation",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"sub one {","doc_lines":[[9,11]]},{"name":"two","lines":[[1,1]],"first_line":"package Foo;","doc_lines":[[9,11]]}]`,
		},
		{
			name: "never one block's code",
			json: `[{"name":"one","lines":[[3,5]],"first_line":"sub one {"},{"name":"two","lines":[[1,1]],"first_line":"package Foo;","doc_lines":[[4,4]]}]`,
			want: []string{where + " block 'two': line 4 is also in block 'one'"},
		},
		{
			name: "nor docs that become another's code",
			json: `[{"name":"one","lines":[[1,1]],"first_line":"package Foo;","doc_lines":[[4,4]]},{"name":"two","lines":[[3,5]],"first_line":"sub one {"}]`,
			want: []string{where + " block 'two': line 4 is also in block 'one'"},
		},
		{
			name: "a block needs code or documentation",
			json: `[{"name":"none"},{"name":""},7]`,
			want: []string{
				where + " block 'none': 'lines' must be a list of [first, last] line ranges",
				where + " block 2: 'name' must be a non-empty string",
				where + " block 3: must be an object",
			},
		},
		{
			name: "first_line is text",
			json: `[{"name":"one","lines":[[3,5]]}]`,
			want: []string{where + " block 'one': 'first_line' must be the text of its first line"},
		},
		{name: "a list", json: `{}`, want: []string{where + ": must be a list of blocks"}},
		{name: "JSON", json: `[`, want: []string{where + ": is not valid JSON"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f.t = t
			f.write("breakdowns/"+f.blob+".json", tt.json)
			f.expect(tt.name, tt.want...)
		})
	}
}

func TestLineRange(t *testing.T) {
	tests := []struct {
		in          string
		first, last int
		ok          bool
	}{
		{`[1,2]`, 1, 2, true},
		{`[3,3]`, 3, 3, true},
		{`[2.0,4]`, 2, 4, true},
		{`[2,1]`, 0, 0, false},
		{`[0,1]`, 0, 0, false},
		{`[1.5,2]`, 0, 0, false},
		{`["1",2]`, 0, 0, false},
		{`[1]`, 0, 0, false},
		{`[1,2,3]`, 0, 0, false},
		{`{}`, 0, 0, false},
	}
	for _, tt := range tests {
		first, last, ok := lineRange([]byte(tt.in))
		if ok != tt.ok || (ok && (first != tt.first || last != tt.last)) {
			t.Errorf("lineRange(%s) = %d, %d, %v; want %d, %d, %v", tt.in, first, last, ok, tt.first, tt.last, tt.ok)
		}
	}
}
