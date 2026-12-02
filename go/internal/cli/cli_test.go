package cli

import (
	"bytes"
	"context"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

func run(t *testing.T, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = Run(context.Background(), args, &out, &errOut)
	return code, out.String(), errOut.String()
}

func TestParseOptions(t *testing.T) {
	type bound struct {
		body, rev text
		hosts     texts
		open      toggle
		cmd       text
	}
	tests := []struct {
		name     string
		args     []string
		wantRest []string
		want     bound
		wantErr  string
	}{
		{name: "options anywhere", args: []string{"r", "--body", "x", "y", "--rev=HEAD"},
			wantRest: []string{"r", "y"}, want: bound{body: text{"x", true}, rev: text{"HEAD", true}}},
		{name: "-- ends them", args: []string{"a", "--", "--b"}, wantRest: []string{"a", "--b"}},
		{name: "a lone - is an argument that ends them", args: []string{"a", "-", "--body", "x"},
			wantRest: []string{"a", "-", "--body", "x"}},
		{name: "a value may start with -", args: []string{"--body", "-x"}, want: bound{body: text{"-x", true}}},
		{name: "an empty value is given", args: []string{"--body="}, want: bound{body: text{"", true}}},
		{name: "repeatable", args: []string{"--allow-host", "a", "--allow-host=b"}, want: bound{hosts: texts{"a", "b"}}},
		{name: "a toggle", args: []string{"--open"}, want: bound{open: true}},
		{name: "a toggle takes no value", args: []string{"--open=yes"}, wantErr: "'--open' takes no value"},
		{name: "unknown", args: []string{"--bogus"}, wantErr: "'--bogus' is not a valid option"},
		{name: "one dash", args: []string{"-body", "x"}, wantErr: "'-body' is not a valid option"},
		{name: "a value is needed", args: []string{"--body"}, wantErr: "'--body' needs a value"},
		{name: "text is UTF-8", args: []string{"--body", "caf\xe9"}, wantErr: "the value of --body is not valid UTF-8"},
		{name: "a command is taken as given", args: []string{"--cmd", "caf\xe9"}, want: bound{cmd: text{"caf\xe9", true}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got bound
			opts := []option{
				{name: "body", value: &got.body},
				{name: "rev", value: &got.rev},
				{name: "allow-host", value: &got.hosts},
				{name: "open", value: &got.open},
				{name: "cmd", value: &got.cmd, asGiven: true},
			}
			rest, err := parseOptions(opts, tt.args)
			if tt.wantErr != "" {
				if err == nil || err.Error() != tt.wantErr {
					t.Fatalf("error %v, want %q", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(rest, tt.wantRest) {
				t.Errorf("rest %q, want %q", rest, tt.wantRest)
			}
			if got.body != tt.want.body || got.rev != tt.want.rev || got.open != tt.want.open || got.cmd != tt.want.cmd || !slices.Equal(got.hosts, tt.want.hosts) {
				t.Errorf("bound %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestHelp(t *testing.T) {
	code, _, stderr := run(t)
	if code != 1 || !strings.HasPrefix(stderr, "Usage: review-helper <command>") ||
		!strings.Contains(stderr, "Commands: check, comment, languages, note, open-comments, serve, skills, unflag, unused-breakdowns, version\n") {
		t.Errorf("no arguments: %d %q", code, stderr)
	}
	for _, args := range [][]string{{"help"}, {"--help"}, {"help", "nope"}} {
		if code, stdout, _ := run(t, args...); code != 0 || !strings.Contains(stdout, "Commands: check,") {
			t.Errorf("%q: %d %q", args, code, stdout)
		}
	}
	for _, args := range [][]string{{"help", "note"}, {"note", "--help"}, {"note", "r", "-h"}} {
		code, stdout, _ := run(t, args...)
		if code != 0 || !strings.HasPrefix(stdout, "Usage: review-helper note REVIEW") ||
			!regexp.MustCompile(`(?m)^  --sentence +One sentence`).MatchString(stdout) {
			t.Errorf("%q: %d %q", args, code, stdout)
		}
	}
	if _, stdout, _ := run(t, "--bogus", "--help"); !strings.HasPrefix(stdout, "Usage: review-helper serve") {
		t.Errorf("a first argument that is no command means serve: %q", stdout)
	}
}

func TestErrors(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\n")})
	testrepo.Review(t, dir, "r", `{"head":"main"}`)
	t.Chdir(dir)

	tests := []struct {
		args []string
		want string
	}{
		{[]string{"check", "--bogus"}, "review-helper check: '--bogus' is not a valid option\n"},
		{[]string{"check", "a", "b"}, "review-helper check: usage: review-helper check REVIEW\n"},
		{[]string{"note", "r", "--sentence", "caf\xe9"}, "review-helper note: the value of --sentence is not valid UTF-8\n"},
		{[]string{"nope"}, "review-helper serve: no review 'nope': " + filepath.Join(dir, "reviews", "nope") + " has no review.json\n"},
		{[]string{"serve", "r", "--port", "x"}, "review-helper serve: invalid port 'x'\n"},
		{[]string{"serve", "r", "--port", "1", "--port-command", "echo 2"}, "review-helper serve: give --port or --port-command, not both\n"},
		{[]string{"serve", "r", "--port-command", "false"}, "review-helper serve: port command 'false' failed with exit code 1\n"},
	}
	for _, tt := range tests {
		code, stdout, stderr := run(t, tt.args...)
		if code != 1 || stdout != "" || stderr != tt.want {
			t.Errorf("%q: %d %q %q, want 1 and %q", tt.args, code, stdout, stderr, tt.want)
		}
	}
}

func TestCommands(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\ntwo\n")})
	testrepo.Review(t, dir, "r", `{"head":"main"}`)
	t.Chdir(dir)
	t.Setenv("REVIEW_HELPER_REVIEWER", "")

	id := regexp.MustCompile(`^[0-9a-f-]{36}\n$`)
	code, flag, stderr := run(t, "note", "r", "--flag", "red", "--path", "a.txt", "--rev", "HEAD", "--lines", "1-2", "--sentence", "Hmm.")
	if code != 0 || !id.MatchString(flag) {
		t.Fatalf("note: %d %q %q", code, flag, stderr)
	}
	flag = strings.TrimSpace(flag)
	code, out, stderr := run(t, "comment", "r", "--note", flag, "--body", "Why?")
	if code != 0 || !id.MatchString(out) {
		t.Fatalf("comment: %d %q %q", code, out, stderr)
	}
	data, err := os.ReadFile(filepath.Join(dir, "reviews", "r", "discussion", strings.TrimSpace(out)+".json"))
	if err != nil || !strings.Contains(string(data), `"author": "Tester <tester@example.com>"`) {
		t.Errorf("by the repository user: %s %v", data, err)
	}
	if code, out, _ := run(t, "unflag", "r", flag, "--reason", "Fixed."); code != 0 || out != "unflagged, 1 thread(s) archived\n" {
		t.Errorf("unflag: %d %q", code, out)
	}
	if code, out, _ := run(t, "check", "r"); code != 0 || out != "ok\n1 changed text file contents, 1 of which has no breakdown (not needed, or not written yet)\n" {
		t.Errorf("check: %d %q", code, out)
	}
	testrepo.Write(t, dir, "reviews/r/notes/n1.json", `{"sentence":""}`)
	testrepo.Write(t, dir, "reviews/r/notes/n2.json", `{`)
	code, out, stderr = run(t, "check", "r")
	want := "review-helper check: notes/n1.json: 'sentence' must be a non-empty string\nnotes/n2.json: is not valid JSON\n2 problem(s) in " + filepath.Join(dir, "reviews", "r") + "\n"
	if code != 1 || out != "" || stderr != want {
		t.Errorf("check with problems: %d %q %q\nwant %q", code, out, stderr, want)
	}
	if code, out, _ := run(t, "version"); code != 0 || !regexp.MustCompile(`^standard 2\nimplementation Review-Helper-Go \S+\n$`).MatchString(out) {
		t.Errorf("version: %d %q", code, out)
	}
}

func TestLinesPastTheEnd(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\ntwo\n")})
	testrepo.Review(t, dir, "r", `{"head":"main"}`)
	testrepo.Write(t, dir, "wip.txt", "one\ntwo\nthree\n")
	t.Chdir(dir)
	t.Setenv("REVIEW_HELPER_REVIEWER", "Tess")

	tests := []struct {
		name    string
		args    []string
		wantErr string // "" when it is written
	}{
		{"a note's last line", []string{"note", "r", "--path", "a.txt", "--rev", "HEAD", "--lines", "2", "--sentence", "S."}, ""},
		{"a note past the end", []string{"note", "r", "--path", "a.txt", "--rev", "HEAD", "--lines", "1,3", "--sentence", "S."}, "line 3 is past the end of 'a.txt' at 'HEAD', which has 2 line(s)"},
		{"a note past the working tree's end", []string{"note", "r", "--path", "wip.txt", "--lines", "2-4", "--sentence", "S."}, "line 4 is past the end of 'wip.txt', which has 3 line(s)"},
		{"a comment on the working tree", []string{"comment", "r", "--path", "wip.txt", "--lines", "3", "--body", "B."}, ""},
		{"a comment past the end", []string{"comment", "r", "--path", "a.txt", "--rev", "HEAD", "--lines", "5", "--body", "B."}, "line 5 is past the end of 'a.txt'"},
		{"a comment past the working tree's end", []string{"comment", "r", "--path", "wip.txt", "--lines", "4", "--body", "B."}, "line 4 is past the end of 'wip.txt'"},
		{"a reply to no comment", []string{"comment", "r", "--parent", "nope", "--body", "B."}, "no comment 'nope' to reply to"},
		{"a comment on no note", []string{"comment", "r", "--note", "nope", "--body", "B."}, "no note 'nope'"},
	}
	count := func() int {
		n := 0
		for _, sub := range []string{"notes", "discussion"} {
			entries, _ := os.ReadDir(filepath.Join(dir, "reviews", "r", sub))
			n += len(entries)
		}
		return n
	}
	for _, tt := range tests {
		before := count()
		code, out, stderr := run(t, tt.args...)
		if tt.wantErr == "" {
			if code != 0 || count() != before+1 {
				t.Errorf("%s: %d %q %q; want one record written", tt.name, code, out, stderr)
			}
			continue
		}
		if code == 0 || out != "" || !strings.Contains(stderr, tt.wantErr) || count() != before {
			t.Errorf("%s: %d %q %q; want %q, and nothing written", tt.name, code, out, stderr, tt.wantErr)
		}
	}
}

func TestUnbrokenLine(t *testing.T) {
	tests := []struct {
		contents, unbroken int
		want               string
	}{
		{1, 1, "1 changed text file contents, 1 of which has no breakdown (not needed, or not written yet)"},
		{3, 2, "3 changed text file contents, 2 of which have no breakdown (not needed, or not written yet)"},
		{5, 0, "5 changed text file contents, 0 of which have no breakdown (not needed, or not written yet)"},
	}
	for _, tt := range tests {
		if got := unbrokenLine(tt.contents, tt.unbroken); got != tt.want {
			t.Errorf("unbrokenLine(%d, %d) = %q, want %q", tt.contents, tt.unbroken, got, tt.want)
		}
	}
}

func TestPortCommand(t *testing.T) {
	tests := []struct {
		command string
		want    int
		wantErr string
	}{
		{command: "echo 8124", want: 8124},
		{command: "  echo   8125  ", want: 8125},
		{command: "echo eighty", wantErr: "port command 'echo eighty' printed 'eighty', not a port number"},
		{command: "echo 70000", wantErr: "printed '70000', not a port number"},
		{command: "echo ${IFS}8123", wantErr: "printed '${IFS}8123', not a port number"},
		{command: "false", wantErr: "failed with exit code 1"},
		{command: "/no/such/command", wantErr: "cannot run port command '/no/such/command': "},
	}
	for _, tt := range tests {
		got, err := runPortCommand(tt.command, &bytes.Buffer{})
		if tt.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("%q: %v, want %q", tt.command, err, tt.wantErr)
			}
		} else if err != nil || got != tt.want {
			t.Errorf("%q = %d, %v; want %d", tt.command, got, err, tt.want)
		}
	}

	t.Setenv("REVIEW_HELPER_PORT_COMMAND", "echo 8126")
	for _, tt := range []struct {
		c    serveCmd
		want int
	}{
		{serveCmd{}, 8126},
		{serveCmd{port: text{"8123", true}}, 8123},
		{serveCmd{portCommand: text{"echo 8127", true}}, 8127},
	} {
		if got, err := tt.c.pickPort(&bytes.Buffer{}); err != nil || got != tt.want {
			t.Errorf("pickPort = %d, %v; want %d", got, err, tt.want)
		}
	}
}

func TestServeURLs(t *testing.T) {
	addr := func(ip string) *net.TCPAddr { return &net.TCPAddr{IP: net.ParseIP(ip), Port: 80} }
	tests := []struct {
		listen, bound string
		want          []string
	}{
		{"localhost", "127.0.0.1", []string{"http://127.0.0.1:80/"}},
		{"::1", "::1", []string{"http://[::1]:80/"}},
		{"dev1", "10.0.0.1", []string{"http://dev1:80/"}},
		{"fe80::1", "fe80::1", []string{"http://[fe80::1]:80/"}},
		{"0.0.0.0", "0.0.0.0", []string{"http://host.example.com:80/", "http://127.0.0.1:80/"}},
		{"::", "::", []string{"http://host.example.com:80/", "http://[::1]:80/"}},
	}
	for _, tt := range tests {
		if got := serveURLs(tt.listen, addr(tt.bound), "host.example.com"); !slices.Equal(got, tt.want) {
			t.Errorf("serveURLs(%s, %s) = %q, want %q", tt.listen, tt.bound, got, tt.want)
		}
	}
}

func TestLanguages(t *testing.T) {
	config := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", config)
	user := filepath.Join(config, "review-helper", "languages")
	testrepo.Write(t, user, "perl/files.json", `{"extensions":[".pm"]}`)
	testrepo.Write(t, user, "perl/language.json", `{"format":1,"name":"perl","title":"My Perl"}`)
	t.Chdir(t.TempDir())

	code, out, stderr := run(t, "languages")
	if code != 0 || !strings.Contains(out, "perl user My Perl\n  claims: .pm\n  replaces: perl shipped\nperl shipped Perl\n") ||
		!strings.Contains(out, "css shipped CSS\n  claims: .css\n") {
		t.Errorf("languages: %d %q %q", code, out, stderr)
	}
	if code, out, _ := run(t, "languages", "path", "perl"); code != 0 || out != filepath.Join(user, "perl")+"\n" {
		t.Errorf("languages path perl: %d %q", code, out)
	}
	if code, out, _ := run(t, "languages", "path", "css"); code != 0 || !strings.HasSuffix(out, "/languages/css\n") {
		t.Errorf("languages path css: %d %q", code, out)
	} else if _, err := os.Stat(filepath.Join(strings.TrimSpace(out), "language.json")); err != nil {
		t.Errorf("the shipped plugin is on disk: %v", err)
	}
	tests := []struct {
		args []string
		want string
	}{
		{[]string{"languages", "path", "nope"}, "review-helper languages: no language plugin 'nope' is loaded\n"},
		{[]string{"languages", "path"}, "review-helper languages: usage: " + (&languagesCmd{}).usage() + "\n"},
		{[]string{"languages", "a", "b"}, "review-helper languages: usage: " + (&languagesCmd{}).usage() + "\n"},
		{[]string{"languages", "--hash", "h"}, "review-helper languages: --hash and --use are for languages trust and languages choose\n"},
		{[]string{"languages", "trust", "x", "--use", "repository", "--hash", "h"}, "review-helper languages: --use is for languages choose\n"},
		{[]string{"languages", "trust", "x"}, "review-helper languages: --hash is required\n"},
		{[]string{"languages", "trust", "x", "--hash", "h", "--repo-languages"}, "review-helper languages: --repo-languages is not for languages trust and languages choose\n"},
		{[]string{"languages", "choose", "x", "--hash", "h", "--use", "mine"}, "review-helper languages: --use must be repository or installed\n"},
		{[]string{"languages", "trust", "x", "--hash", "h"}, "review-helper languages: no trusted revision to read the repository's plugins from: give a REVIEW that has a base, or --repo-languages-rev R\n"},
	}
	for _, tt := range tests {
		if code, out, stderr := run(t, tt.args...); code != 1 || out != "" || stderr != tt.want {
			t.Errorf("%q: %d %q %q, want %q", tt.args, code, out, stderr, tt.want)
		}
	}
	if _, err := os.Stat(filepath.Join(config, "review-helper", "trusted.json")); err == nil {
		t.Error("an error wrote the trust record")
	}

	// REVIEW_HELPER_LANGUAGES: more directories of the user set.
	team := t.TempDir()
	testrepo.Write(t, team, "team/files.json", `{"extensions":[".team"]}`)
	testrepo.Write(t, team, "team/language.json", `{"format":1,"name":"team","title":"Team"}`)
	t.Setenv("REVIEW_HELPER_LANGUAGES", ":"+team+":")
	if code, out, _ := run(t, "languages"); code != 0 || !strings.Contains(out, "team user Team\n  claims: .team\n") {
		t.Errorf("languages with REVIEW_HELPER_LANGUAGES: %d %q", code, out)
	}
}

// TestRepositoryLanguages runs languages, trust and choose on a
// repository whose base carries plugins, as section 9.2 says.
func TestRepositoryLanguages(t *testing.T) {
	config := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", config)
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "base", map[string]*string{
		".review-helper/languages/rx/language.json": testrepo.Text(`{"format":1,"name":"rx","title":"Rx","page":"page.js"}`),
		".review-helper/languages/rx/files.json":    testrepo.Text(`{"extensions":[".rx",".sh"]}`),
		".review-helper/languages/rx/page.js":       testrepo.Text("export const pageApi = 1;\n"),
	})
	testrepo.Git(t, dir, "checkout", "-q", "-b", "topic")
	testrepo.Commit(t, dir, "topic", map[string]*string{"a.rx": testrepo.Text("x\n")})
	testrepo.Review(t, dir, "r", `{"title":"R","base":"main","head":"topic"}`)
	t.Chdir(dir)

	_, out, stderr := run(t, "languages", "r")
	block := regexp.MustCompile(`(?m)^rx repository Rx\n((?:  .*\n)*)`).FindStringSubmatch(out)
	if block == nil {
		t.Fatalf("no rx in %q (%s)", out, stderr)
	}
	hash := regexp.MustCompile(`hash: (\S+)`).FindStringSubmatch(block[1])[1]
	if want := "  hash: " + hash + "\n  trust: untrusted\n  runs: no\n  against: shell shipped "; !strings.HasPrefix(block[1], want) || !strings.HasSuffix(block[1], " .sh\n  choice: pending\n") {
		t.Errorf("rx: %q", block[1])
	}

	tests := []struct {
		args       []string
		code       int
		out, error string
	}{
		{[]string{"languages", "trust", "rx", "--hash", "sha256:0", "r"}, 1, "", "has content hash " + hash},
		{[]string{"languages", "trust", "nope", "--hash", hash, "r"}, 1, "", "no repository plugin 'nope'"},
		{[]string{"languages", "path", "rx", "r", "--repo-languages"}, 1, "", "no language plugin 'rx' is loaded"}, // pending
		{[]string{"languages", "trust", "rx", "--hash", hash, "r"}, 0, "trusted rx " + hash + "\n", ""},
		{[]string{"languages", "choose", "rx", "--use", "repository", "--hash", hash, "r"}, 0, "chose repository for rx " + hash + "\n", ""},
		{[]string{"languages", "choose", "rx", "--use", "installed", "--hash", hash, "--repo-languages-rev", "main"}, 0, "chose installed for rx " + hash + "\n", ""},
	}
	for _, tt := range tests {
		code, out, stderr := run(t, tt.args...)
		if code != tt.code || out != tt.out || !strings.Contains(stderr, tt.error) {
			t.Errorf("%q: %d %q %q", tt.args, code, out, stderr)
		}
	}
	_, out, _ = run(t, "languages", "r", "--repo-languages")
	if !strings.Contains(out, "rx repository Rx\n  hash: "+hash+"\n  trust: trusted\n  runs: no\n") || !strings.Contains(out, "  choice: installed\n") {
		t.Errorf("chose installed: %q", out)
	}
	run(t, "languages", "choose", "rx", "--use", "repository", "--hash", hash, "r")
	_, out, _ = run(t, "languages", "r", "--repo-languages")
	if !strings.Contains(out, "rx repository Rx\n  claims: .rx .sh\n  hash: "+hash+"\n  trust: trusted\n  runs: yes\n") {
		t.Errorf("chose repository, trusted: %q", out)
	}
	if code, out, _ := run(t, "languages", "path", "rx", "r", "--repo-languages"); code != 0 || !strings.HasSuffix(out, "/rx\n") {
		t.Errorf("languages path rx: %d %q", code, out)
	}
	data, err := os.ReadFile(filepath.Join(config, "review-helper", "trusted.json"))
	if err != nil || strings.Count(string(data), `"use"`) != 1 {
		t.Errorf("one choice for the plugin and hash: %s %v", data, err)
	}
}

func TestUnusedBreakdowns(t *testing.T) {
	type blobs struct{ one, two, guide, note string }
	const usageLine = "review-helper unused-breakdowns [--delete [--force]] [--dummy]"
	warning := func(name, why string) string {
		return "review '" + name + "' is broken (" + why + "), not pruning: fix it, or ask your agent to fix it\n"
	}
	// each is one printed line per blob, verb before it.
	each := func(verb string, list ...string) []string {
		var out []string
		for _, blob := range list {
			out = append(out, strings.TrimLeft(verb+" breakdowns/"+blob+".json", " "))
		}
		return out
	}
	kept := func(list ...string) []string {
		var out []string
		for _, blob := range list {
			out = append(out, "kept breakdowns/"+blob+".json (not committed)")
		}
		return out
	}
	broken := func(b blobs) map[string]string {
		return map[string]string{
			"b/review.json":  `{"base":"main","head":"auto-omit"}`,
			"b/notes/n.json": `{"sentence":"S.","anchors":[{"path":"x","blob":"` + b.note + `"}]}`,
		}
	}
	tests := []struct {
		name  string
		files func(b blobs) map[string]string // review files to write, under reviews/
		// reviewsGit, when set, puts reviews/ in git after the files are
		// written: "own" makes it a repository of its own, all committed,
		// then changes the note's breakdown and adds an untracked one
		// (c0ffee); "ignored" ignores it in the main repository.
		reviewsGit string
		args       []string
		// printed lists the lines printed, in any order (they are checked
		// sorted by file); left, the breakdowns left after.
		printed, left func(b blobs) []string
		wantErr       string
		noDir         bool
	}{
		{name: "unused listed, shown contents kept",
			printed: func(b blobs) []string { return each("", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a note's anchor keeps its blob",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/notes/n.json": `{"sentence":"S.","anchors":[{"path":"x","blob":"` + b.note + `"}]}`}
			},
			printed: func(b blobs) []string { return each("", "abcd", b.guide) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a comment's anchor and a viewed file keep their blobs",
			files: func(b blobs) map[string]string {
				return map[string]string{
					"r/discussion/c.json": `{"author":"A","body":"B","anchor":{"path":"x","blob":"` + b.note + `"}}`,
					"r/seen/tess.json":    `{"reviewer":"Tess","files":{"` + b.guide + `":1}}`,
				}
			},
			printed: func(b blobs) []string { return each("", "abcd") },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a comment's anchor path keeps the file at the head, whatever blob it names",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/discussion/c.json": `{"author":"A","body":"B","anchor":{"path":"g.txt","blob":"abcd"}}`}
			},
			printed: func(b blobs) []string { return each("", b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a note's anchor path keeps the file, a path that names nothing keeps nothing",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/notes/n.json": `{"sentence":"S.","anchors":[{"path":"g.txt"},{"path":"nope.txt"},{"path":""},{"path":1}]}`}
			},
			printed: func(b blobs) []string { return each("", "abcd", b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a broken review's anchor paths keep nothing",
			files: func(b blobs) map[string]string {
				return map[string]string{
					"b/review.json":  `{"base":"main","head":"auto-omit"}`,
					"b/notes/n.json": `{"sentence":"S.","anchors":[{"path":"g.txt"}]}`,
				}
			},
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return each("", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a guide step's file kept",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/guide.json": `[{"commentary":"C.","target":{"path":"g.txt"}}]`}
			},
			printed: func(b blobs) []string { return each("", "abcd", b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a guide step at an unknown commit keeps nothing",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/guide.json": `[{"commentary":"C.","target":{"path":"g.txt","commit":"nope"}}]`}
			},
			printed: func(b blobs) []string { return each("", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "--delete deletes", args: []string{"--delete"},
			printed: func(b blobs) []string { return each("deleted", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{b.one, b.two} }},
		{name: "--dummy deletes nothing, saying what it would", args: []string{"--dummy"},
			printed: func(b blobs) []string { return each("would delete", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "--dummy with --delete deletes nothing", args: []string{"--delete", "--dummy"},
			printed: func(b blobs) []string { return each("would delete", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a broken review warns once and blocks --delete, printing nothing", args: []string{"--delete"},
			files:   broken,
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return nil },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a broken review blocks --dummy, printing nothing", args: []string{"--dummy"},
			files:   broken,
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return nil },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a broken review's named blobs are used, listed without --delete",
			files:   broken,
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return each("", "abcd", b.guide) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "--force deletes, keeping the broken review's blobs", args: []string{"--delete", "--force"},
			files:   broken,
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return each("deleted", "abcd", b.guide) },
			left:    func(b blobs) []string { return []string{b.note, b.one, b.two} }},
		{name: "--dummy with --force deletes nothing", args: []string{"--dummy", "--force"},
			files:   broken,
			wantErr: warning("b", "unknown revision 'auto-omit'"),
			printed: func(b blobs) []string { return each("would delete", "abcd", b.guide) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "--force alone deletes nothing", args: []string{"--force"},
			printed: func(b blobs) []string { return each("", "abcd", b.guide, b.note) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "an empty range is broken", args: []string{"--delete"},
			files: func(b blobs) map[string]string {
				return map[string]string{"e/review.json": `{"base":"main","head":"main"}`}
			},
			wantErr: warning("e", "it covers no commits"),
			printed: func(b blobs) []string { return nil },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a note that does not parse is broken", args: []string{"--delete"},
			files: func(b blobs) map[string]string {
				return map[string]string{"r/notes/x.json": `{`, "r/guide.json": `{`}
			},
			wantErr: warning("r", "notes/x.json does not parse"),
			printed: func(b blobs) []string { return nil },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "a guide that does not parse is broken",
			files: func(b blobs) map[string]string {
				return map[string]string{"r/guide.json": `[`}
			},
			wantErr: warning("r", "guide.json does not parse"),
			printed: func(b blobs) []string { return each("", "abcd", b.guide, b.note, b.one, b.two) },
			left:    func(b blobs) []string { return []string{"abcd", b.guide, b.note, b.one, b.two} }},
		{name: "reviews/ a repository of its own: what is not committed is kept", args: []string{"--delete"},
			reviewsGit: "own",
			printed: func(b blobs) []string {
				return append(each("deleted", "abcd", b.guide), kept(b.note, "c0ffee")...)
			},
			left: func(b blobs) []string { return []string{"c0ffee", b.note, b.one, b.two} }},
		{name: "reviews/ a repository of its own, --dummy", args: []string{"--dummy"},
			reviewsGit: "own",
			printed: func(b blobs) []string {
				return append(each("would delete", "abcd", b.guide), kept(b.note, "c0ffee")...)
			},
			left: func(b blobs) []string { return []string{"abcd", "c0ffee", b.guide, b.note, b.one, b.two} }},
		{name: "reviews/ listed without --delete is unchanged by its repository",
			reviewsGit: "own",
			printed:    func(b blobs) []string { return each("", "abcd", "c0ffee", b.guide, b.note) },
			left:       func(b blobs) []string { return []string{"abcd", "c0ffee", b.guide, b.note, b.one, b.two} }},
		{name: "reviews/ ignored in the main repository: no guard", args: []string{"--delete"},
			reviewsGit: "ignored",
			printed:    func(b blobs) []string { return each("deleted", "abcd", b.guide, b.note) },
			left:       func(b blobs) []string { return []string{b.one, b.two} }},
		{name: "no breakdowns directory", noDir: true,
			printed: func(b blobs) []string { return nil },
			left:    func(b blobs) []string { return nil }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := testrepo.New(t)
			start := testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\n"), "g.txt": testrepo.Text("guide\n")})
			testrepo.Commit(t, dir, "Change", map[string]*string{"a.txt": testrepo.Text("two\n")})
			testrepo.Write(t, dir, "note.txt", "note\n")
			b := blobs{
				one:   testrepo.Git(t, dir, "rev-parse", start+":a.txt"),
				two:   testrepo.Git(t, dir, "rev-parse", "main:a.txt"),
				guide: testrepo.Git(t, dir, "rev-parse", "main:g.txt"),
				note:  testrepo.Git(t, dir, "hash-object", "-w", "note.txt"),
			}
			testrepo.Review(t, dir, "r", `{"base":"`+start+`","head":"main"}`)
			if !tt.noDir {
				for _, blob := range []string{"abcd", b.one, b.two, b.guide, b.note} {
					testrepo.Write(t, dir, "reviews/breakdowns/"+blob+".json", "[]")
				}
				testrepo.Write(t, dir, "reviews/breakdowns/README", "not a breakdown")
				if err := os.Mkdir(filepath.Join(dir, "reviews", "breakdowns", "dead.json"), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			if tt.files != nil {
				for path, content := range tt.files(b) {
					testrepo.Write(t, dir, "reviews/"+path, content)
				}
			}
			switch reviews := filepath.Join(dir, "reviews"); tt.reviewsGit {
			case "own":
				testrepo.Git(t, reviews, "init", "-q", "-b", "reviews")
				testrepo.Git(t, reviews, "add", "-A")
				testrepo.Git(t, reviews, "commit", "-q", "-m", "Reviews")
				testrepo.Write(t, reviews, "breakdowns/"+b.note+".json", "[1]")
				testrepo.Write(t, reviews, "breakdowns/c0ffee.json", "[]")
			case "ignored":
				testrepo.Commit(t, dir, "Ignore", map[string]*string{".gitignore": testrepo.Text("/reviews/\n")})
			}
			t.Chdir(dir)

			code, stdout, stderr := run(t, append([]string{"unused-breakdowns"}, tt.args...)...)
			want := tt.printed(b)
			file := func(line string) string { return line[strings.Index(line, "breakdowns/"):] }
			slices.SortFunc(want, func(x, y string) int { return strings.Compare(file(x), file(y)) })
			wantOut := ""
			for _, line := range want {
				wantOut += line + "\n"
			}
			if code != 0 || stdout != wantOut || stderr != tt.wantErr {
				t.Errorf("got %d %q %q\nwant 0 %q %q", code, stdout, stderr, wantOut, tt.wantErr)
			}
			var left []string
			entries, _ := os.ReadDir(filepath.Join(dir, "reviews", "breakdowns"))
			for _, e := range entries {
				if blob, ok := strings.CutSuffix(e.Name(), ".json"); ok && !e.IsDir() {
					left = append(left, blob)
				}
			}
			if wantLeft := slices.Sorted(slices.Values(tt.left(b))); !slices.Equal(left, wantLeft) {
				t.Errorf("left %q, want %q", left, wantLeft)
			}
		})
	}

	t.Run("an argument is a usage error", func(t *testing.T) {
		dir := testrepo.New(t)
		testrepo.Commit(t, dir, "Start", nil)
		t.Chdir(dir)
		code, stdout, stderr := run(t, "unused-breakdowns", "r")
		if code != 1 || stdout != "" || stderr != "review-helper unused-breakdowns: usage: "+usageLine+"\n" {
			t.Errorf("%d %q %q", code, stdout, stderr)
		}
		if code, stdout, _ := run(t, "help", "unused-breakdowns"); code != 0 ||
			!strings.HasPrefix(stdout, "Usage: "+usageLine+"\n") || !strings.Contains(stdout, "--force") || !strings.Contains(stdout, "--dummy") {
			t.Errorf("help: %d %q", code, stdout)
		}
	})
}
