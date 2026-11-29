package languages

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

// plugin is a plugin directory's two files, for a fstest.MapFS.
func plugin(fsys fstest.MapFS, name, files, manifest string) {
	if files != "" {
		fsys[name+"/files.json"] = &fstest.MapFile{Data: []byte(files)}
	}
	if manifest != "" {
		fsys[name+"/language.json"] = &fstest.MapFile{Data: []byte(manifest)}
	}
}

func manifest(name string) string {
	return `{"format":1,"name":"` + name + `","title":"` + strings.ToUpper(name) + `"}`
}

func source(set Set, dir string, fsys fstest.MapFS) Source {
	return Source{Set: set, FS: fsys, Dir: dir, Disk: func(name string) (string, error) { return filepath.Join(dir, name), nil }}
}

var hljs = map[string]bool{"perl": true, "bash": true}

func TestKind(t *testing.T) {
	l := LoadShipped()
	tests := []struct {
		path, content, want string
	}{
		{"lib/Foo.pm", "", "perl"},
		{"t/unit/Foo.t", "", "perl"},
		{"Makefile.PL", "", "perl"},
		{"app.mjs", "", "javascript"},
		{"ui/App.tsx", "", "typescript"},
		{"bin/setup.sh", "", "shell"},
		{".zshrc", "", "shell"},
		{".bash_profile", "", "shell"},
		{"conf.YAML", "", "yaml"},
		{"setup.cfg", "", "ini"},
		{"Cargo.toml", "", "toml"},
		{"src/main.rs", "", "rust"},
		{"src/a.h", "", "c"},
		{"src/a.hpp", "", "cpp"},
		{"pom.xml", "", "xml"},
		{"index.htm", "", "html"},
		{"rules.mk", "", "makefile"},
		{"sub/Makefile", "", "makefile"},
		{"GNUmakefile", "", "makefile"},
		{"makefile", "", "makefile"},
		{"docker/Dockerfile", "", "dockerfile"},
		{"fix.patch", "", "diff"},
		{"README.md", "", "markdown"},
		{"main.go", "", "go"},
		{"img/logo.PNG", "", "image"},
		{"a.svg", "<svg/>", "text"},
		{"README", "", "text"},
		{"x.", "", "text"},
		{"a.dir/README", "", "text"},
		{"bin/tool", "#!/usr/bin/env perl\n", "perl"},
		{"bin/tool", "#!/usr/bin/perl -w\n", "perl"},
		{"bin/tool", "#!/usr/bin/perl5.36\n", "perl"},
		{"bin/tool", "#!/bin/sh\n", "shell"},
		{"bin/tool", "#! /bin/bash -e\n", "shell"},
		{"bin/tool", "#!/bin/dash", "shell"},
		{"bin/tool", "#!/usr/bin/env node\n", "javascript"},
		{"bin/tool", "#!/usr/bin/python3.12\n", "python"},
		{"bin/tool", "#!/usr/bin/env -S ruby -w\n", "ruby"},
		{"bin/tool", "#!/usr/bin/env FOO=1 perl\n", "perl"},
		{"bin/tool", "#!/usr/bin/awk -f\n", "text"},
		{"bin/tool", "#!/usr/bin/env\n", "text"},
		{"bin/tool", "#!/usr/bin/Perl\n", "text"},
		{"bin/tool", "# not a shebang: /bin/sh\n", "text"},
		{"bin/tool", "#!/usr/bin/perl\n\x00binary", "text"},
		{"bin/tool.cgi", "#!/bin/sh\n", "shell"},
		{"lib/a.js", "#!/bin/sh\n", "javascript"},
	}
	for _, tt := range tests {
		if got := l.Kind(tt.path, []byte(tt.content)); got != tt.want {
			t.Errorf("Kind(%q, %q) = %q, want %q", tt.path, tt.content, got, tt.want)
		}
	}
	if got := l.Kind("bin/tool", nil); got != "text" {
		t.Errorf("no content reads no #! line: %q", got)
	}
}

func TestLongestExtension(t *testing.T) {
	fsys := fstest.MapFS{}
	plugin(fsys, "ts", `{"extensions":[".ts"]}`, manifest("ts"))
	plugin(fsys, "dts", `{"extensions":[".d.ts"],"names":["foo.ts"]}`, manifest("dts"))
	l := Load([]Source{source(Shipped, "s", fsys)}, hljs)
	for path, want := range map[string]string{"a.ts": "ts", "a.d.ts": "dts", "A.D.TS": "dts", "x/foo.ts": "dts", ".d.ts": "dts", "a.d.tsx": "text"} {
		if got := l.Kind(path, nil); got != want {
			t.Errorf("Kind(%q) = %q, want %q", path, got, want)
		}
	}
}

func TestCombining(t *testing.T) {
	shipped := fstest.MapFS{}
	plugin(shipped, "perl", `{"extensions":[".pm",".pl"],"interpreters":["perl"]}`, manifest("perl"))
	plugin(shipped, "shell", `{"extensions":[".sh",".bash"],"interpreters":["sh"]}`, manifest("shell"))
	plugin(shipped, "one", `{"extensions":[".x"]}`, manifest("one"))
	plugin(shipped, "two", `{"extensions":[".X",".y"]}`, manifest("two"))
	plugin(shipped, "ts", `{"extensions":[".ts"]}`, `{"format":1,"name":"ts","title":"TS","depends":["js"]}`)
	plugin(shipped, "tsx", `{"extensions":[".tsx"]}`, `{"format":1,"name":"tsx","title":"TSX","depends":["ts"]}`)
	user := fstest.MapFS{}
	plugin(user, "perl", `{"extensions":[".pm"]}`, manifest("perl"))
	plugin(user, "sh-extra", `{"extensions":[".sh",".zsh"]}`, manifest("sh-extra"))
	plugin(user, "broken", `{"extensions":[".b"]}`, `{"format":2,"name":"broken","title":"B"}`)
	user[".git/HEAD"] = &fstest.MapFile{Data: []byte("ref")}
	user["README"] = &fstest.MapFile{Data: []byte("not a plugin")}

	l := Load([]Source{source(Shipped, "/share/languages", shipped), source(User, "/home/u/languages", user)}, hljs)

	kinds := map[string]string{
		"a.pm": "perl", "a.pl": "text", "a.sh": "sh-extra", "a.zsh": "sh-extra", "a.bash": "shell",
		"a.x": "text", "a.y": "two", "a.ts": "text", "a.tsx": "text", "a.b": "text",
	}
	for path, want := range kinds {
		if got := l.Kind(path, nil); got != want {
			t.Errorf("Kind(%q) = %q, want %q", path, got, want)
		}
	}
	if got := l.Kind("bin/tool", []byte("#!/usr/bin/perl\n")); got != "text" {
		t.Errorf("a user plugin replaces a shipped one whole, its interpreter too: %q", got)
	}
	if p := l.Lookup("perl"); p == nil || p.Set != User || p.Replaces == nil || p.Replaces.Set != Shipped {
		t.Errorf("the user's perl is loaded, replacing the shipped one: %+v", p)
	}

	want := strings.Join([]string{
		"broken user B",
		"  problem: language.json's format is not one this backend loads (1)",
		"one shipped ONE",
		"  conflict: .x also claimed by two",
		"perl user PERL",
		"  claims: .pm",
		"  replaces: perl shipped",
		"perl shipped PERL",
		"sh-extra user SH-EXTRA",
		"  claims: .sh .zsh",
		"shell shipped SHELL",
		"  claims: .bash #!sh",
		"ts shipped TS",
		"  problem: depends on 'js', which is not loaded",
		"tsx shipped TSX",
		"  problem: depends on 'ts', which is not loaded",
		"two shipped TWO",
		"  claims: .y",
		"  conflict: .X also claimed by one",
		"",
	}, "\n")
	if got := l.Listing(); got != want {
		t.Errorf("listing:\n%s\nwant:\n%s", got, want)
	}

	wantProblems := []string{
		"broken (user): language.json's format is not one this backend loads (1)",
		"one (shipped): claims .x, which two claims too",
		"ts (shipped): depends on 'js', which is not loaded",
		"tsx (shipped): depends on 'ts', which is not loaded",
	}
	if got := l.Problems(); !slices.Equal(got, wantProblems) {
		t.Errorf("problems %q, want %q", got, wantProblems)
	}
}

func TestSameNameTwiceInTheUserSet(t *testing.T) {
	shipped, one, two := fstest.MapFS{}, fstest.MapFS{}, fstest.MapFS{}
	plugin(shipped, "perl", `{"extensions":[".pm"]}`, manifest("perl"))
	plugin(one, "perl", `{"extensions":[".pm"]}`, manifest("perl"))
	plugin(two, "perl", `{"extensions":[".pl"]}`, manifest("perl"))
	l := Load([]Source{source(Shipped, "/s", shipped), source(User, "/a", one), source(User, "/b", two)}, hljs)
	if p := l.Lookup("perl"); p == nil || p.Set != Shipped {
		t.Fatalf("the shipped plugin is used: %+v", p)
	}
	want := "perl user PERL\n  conflict: also in /b/perl\nperl user PERL\n  conflict: also in /a/perl\nperl shipped PERL\n  claims: .pm\n"
	if got := l.Listing(); got != want {
		t.Errorf("listing:\n%s\nwant:\n%s", got, want)
	}
}

func TestLoadErrors(t *testing.T) {
	tests := []struct {
		name, dir, files, manifest string
		extra                      map[string]string
		want                       []string
	}{
		{"missing files", "a", "", manifest("a"), nil, []string{"files.json is missing"}},
		{"missing manifest", "a", `{}`, "", nil, []string{"language.json is missing"}},
		{"not JSON", "a", `{`, `[]`, nil, []string{"language.json does not parse as a JSON object", "files.json does not parse as a JSON object"}},
		{"core kind", "text", `{}`, manifest("text"), nil, []string{"'text' is a core kind"}},
		{"bad name", "Perl", `{}`, manifest("Perl"), nil, []string{"'Perl' is not a plugin name"}},
		{"name not the directory's", "a", `{}`, manifest("b"), nil, []string{"language.json's name is not the directory's name, 'a'"}},
		{"no format, no title", "a", `{}`, `{"name":"a"}`, nil, []string{"language.json has no format", "language.json has no title"}},
		{"format a string", "a", `{}`, `{"format":"x","name":"a","title":"A"}`, nil, []string{"language.json's format is not one this backend loads (1)"}},
		{"highlighter both", "a", `{}`, `{"format":1,"name":"a","title":"A","highlighter":{"hljs":"perl","grammar":"g.js"}}`, nil, []string{"highlighter must name one of hljs and grammar"}},
		{"grammar not js", "a", `{}`, `{"format":1,"name":"a","title":"A","highlighter":{"grammar":"g.txt"}}`, nil, []string{"highlighter's grammar must name a .js or .json file"}},
		{"grammar missing", "a", `{}`, `{"format":1,"name":"a","title":"A","highlighter":{"grammar":"g.js"}}`, nil, []string{"highlighter.grammar: 'g.js' is missing"}},
		{"page outside", "a", `{}`, `{"format":1,"name":"a","title":"A","page":"../x.js"}`, nil, []string{"page: '../x.js' is not a relative path in the plugin"}},
		{"page absolute", "a", `{}`, `{"format":1,"name":"a","title":"A","page":"/x.js"}`, nil, []string{"page: '/x.js' is not a relative path in the plugin"}},
		{"page not a string", "a", `{}`, `{"format":1,"name":"a","title":"A","page":7}`, nil, []string{"page must name a file in the plugin"}},
		{"drafter missing", "a", `{}`, `{"format":1,"name":"a","title":"A","drafter":"d.pl"}`, nil, []string{"drafter: 'd.pl' is missing"}},
		{"render no command", "a", `{}`, `{"format":1,"name":"a","title":"A","render":{"command":[]}}`, nil, []string{"render: command must be a list of strings"}},
		{"render file missing", "a", `{}`, `{"format":1,"name":"a","title":"A","render":{"command":["./r"]}}`, nil, []string{"render: 'r' is missing"}},
		{"render bad timeout", "a", `{}`, `{"format":1,"name":"a","title":"A","render":{"command":["x"],"timeout":0}}`, nil, []string{"render: timeout must be a whole number of seconds from 1 to 60"}},
		{"depends not a list", "a", `{}`, `{"format":1,"name":"a","title":"A","depends":"b"}`, nil, []string{"depends must be a list of plugin names"}},
		{"claims not a list", "a", `{"extensions":".a"}`, manifest("a"), nil, []string{"files.json's extensions must be a list of non-empty strings"}},
		{"empty name", "a", `{"names":[""]}`, manifest("a"), nil, []string{"files.json's names must be a list of non-empty strings"}},
		{"extension without a dot", "a", `{"extensions":["a"]}`, manifest("a"), nil, []string{"files.json: extension 'a' does not start with '.'"}},
		{"image extension", "a", `{"extensions":[".PNG"]}`, manifest("a"), nil, []string{"files.json claims .PNG, an image extension (images are core)"}},
		{"files present", "a", `{}`, `{"format":1,"name":"a","title":"A","page":"p.js","highlighter":{"grammar":"g/g.json"}}`, map[string]string{"p.js": "", "g/g.json": "{}"}, nil},
	}
	for _, tt := range tests {
		fsys := fstest.MapFS{}
		plugin(fsys, tt.dir, tt.files, tt.manifest)
		for f, data := range tt.extra {
			fsys[tt.dir+"/"+f] = &fstest.MapFile{Data: []byte(data)}
		}
		l := Load([]Source{source(User, "/u", fsys)}, hljs)
		if got := l.Found()[0].Errors; !slices.Equal(got, tt.want) {
			t.Errorf("%s: errors %q, want %q", tt.name, got, tt.want)
		}
		if loaded := l.Lookup(tt.dir) != nil; loaded != (tt.want == nil) {
			t.Errorf("%s: loaded %v", tt.name, loaded)
		}
	}
}

func TestProblems(t *testing.T) {
	fsys := fstest.MapFS{}
	plugin(fsys, "a", `{}`, `{"format":1,"name":"a","title":"A","highlighter":{"hljs":"cobol"},"render":{"command":["true"],"timeout":90}}`)
	l := Load([]Source{source(User, "/u", fsys)}, hljs)
	want := []string{
		"highlighter hljs 'cobol' is not a language the page ships; its files are plain",
		"render: timeout 90 is above 60; 60 is used",
	}
	if p := l.Lookup("a"); p == nil || !slices.Equal(p.Problems, want) {
		t.Errorf("a loads, with problems %+v, want %q", p, want)
	}
}

func TestRenderStatus(t *testing.T) {
	dir := t.TempDir()
	write := func(name, files, manifest string, scripts map[string]string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
		all := map[string]string{"files.json": files, "language.json": manifest}
		for f, data := range scripts {
			all[f] = data
		}
		for f, data := range all {
			if err := os.WriteFile(filepath.Join(dir, name, f), []byte(data), 0o755); err != nil {
				t.Fatal(err)
			}
		}
	}
	m := func(name, render string) string {
		return `{"format":1,"name":"` + name + `","title":"T","render":` + render + `}`
	}
	write("ok", `{}`, m("ok", `{"command":["./r"]}`), map[string]string{"r": "#!/bin/sh\n[ \"$1\" = check ] && [ \"$REVIEW_HELPER_RENDER_PROTOCOL\" = 1 ] && [ -f \"$REVIEW_HELPER_PLUGIN/files.json\" ] && [ -f files.json ]\n"})
	write("fails", `{}`, m("fails", `{"command":["./r"]}`), map[string]string{"r": "#!/bin/sh\necho 'no Pod::Simple::XHTML' >&2\nexit 3\n"})
	write("slow", `{}`, m("slow", `{"command":["./r"],"timeout":1}`), map[string]string{"r": "#!/bin/sh\nexec sleep 5\n"})
	write("needs", `{}`, m("needs", `{"command":["sh"],"requires":["no-such-program-here"]}`), nil)
	write("none", `{}`, m("none", `{"command":["no-such-program-here"]}`), nil)
	write("plain", `{}`, `{"format":1,"name":"plain","title":"P"}`, nil)

	l := Load([]Source{DirSource(User, dir)}, hljs)
	tests := []struct {
		name, want, problem string
	}{
		{"ok", Available, ""},
		{"fails", Unavailable, "render unavailable: its check exited with status 3: no Pod::Simple::XHTML"},
		{"slow", Unavailable, "render unavailable: its check did not finish within 1 seconds"},
		{"needs", Unavailable, "render unavailable: 'no-such-program-here' is not on PATH"},
		{"none", Unavailable, "render unavailable: 'no-such-program-here' is not on PATH"},
	}
	for _, tt := range tests {
		p := l.Lookup(tt.name)
		if got := p.RenderStatus(); got == nil || *got != tt.want {
			t.Errorf("%s: render %v, want %s", tt.name, got, tt.want)
		}
		if tt.problem != "" && !slices.Equal(p.Problems, []string{tt.problem}) {
			t.Errorf("%s: problems %q, want %q", tt.name, p.Problems, tt.problem)
		}
		p.RenderStatus() // checked once: no second problem
		if len(p.Problems) > 1 {
			t.Errorf("%s: checked twice: %q", tt.name, p.Problems)
		}
	}
	if got := l.Lookup("plain").RenderStatus(); got != nil {
		t.Errorf("no render: %v", *got)
	}
}

func TestAPI(t *testing.T) {
	fsys := fstest.MapFS{}
	plugin(fsys, "perl", `{"extensions":[".pm"],"interpreters":["perl"]}`, `{"format":1,"name":"perl","title":"Perl","highlighter":{"hljs":"perl"},"x_extra":{"n":1.50}}`)
	plugin(fsys, "bad", `{}`, `{}`)
	l := Load([]Source{source(User, "/u", fsys)}, hljs)
	data, err := json.Marshal(l.API())
	if err != nil {
		t.Fatal(err)
	}
	want := `{"format":1,"languages":[{"data_only":false,"files":{"extensions":[".pm"],"interpreters":["perl"]},` +
		`"manifest":{"format":1,"highlighter":{"hljs":"perl"},"name":"perl","title":"Perl","x_extra":{"n":1.50}},` +
		`"name":"perl","render":null,"set":"user"}],` +
		`"problems":["bad (user): language.json has no format","bad (user): language.json's name is not the directory's name, 'bad'","bad (user): language.json has no title"]}`
	if string(data) != want {
		t.Errorf("API:\n%s\nwant:\n%s", data, want)
	}
}

func TestStaticFile(t *testing.T) {
	fsys := fstest.MapFS{}
	plugin(fsys, "a", `{}`, `{"format":1,"name":"a","title":"A","page":"js/page.js","highlighter":{"grammar":"g.json"},"drafter":"d.pl"}`)
	for _, f := range []string{"js/page.js", "g.json", "d.pl"} {
		fsys["a/"+f] = &fstest.MapFile{Data: []byte(f)}
	}
	l := Load([]Source{source(User, "/u", fsys)}, hljs)
	tests := []struct {
		name, file, contentType string
	}{
		{"a", "js/page.js", "text/javascript; charset=utf-8"},
		{"a", "g.json", "application/json; charset=utf-8"},
		{"a", "d.pl", ""},
		{"a", "language.json", ""},
		{"b", "js/page.js", ""},
	}
	for _, tt := range tests {
		data, ct, ok := l.StaticFile(tt.name, tt.file)
		if ok != (tt.contentType != "") || ct != tt.contentType || (ok && string(data) != tt.file) {
			t.Errorf("StaticFile(%q, %q) = %q %q %v", tt.name, tt.file, data, ct, ok)
		}
	}
}

func TestUserDir(t *testing.T) {
	tests := []struct {
		xdg, home, want string
	}{
		{"/x", "/h", "/x/review-helper/languages"},
		{"", "/h", "/h/.config/review-helper/languages"},
		{"relative", "/h", "/h/.config/review-helper/languages"},
		{"", "", ""},
	}
	for _, tt := range tests {
		t.Setenv("XDG_CONFIG_HOME", tt.xdg)
		t.Setenv("HOME", tt.home)
		if got := UserDir(); got != tt.want {
			t.Errorf("UserDir with XDG_CONFIG_HOME=%q HOME=%q = %q, want %q", tt.xdg, tt.home, got, tt.want)
		}
	}
}

func TestShippedSetHasNoConflicts(t *testing.T) {
	l := LoadShipped()
	if got := l.Problems(); len(got) != 0 {
		t.Errorf("the shipped set has problems: %q", got)
	}
	if len(l.Loaded()) != len(l.Found()) {
		t.Errorf("every shipped plugin loads: %d of %d", len(l.Loaded()), len(l.Found()))
	}
}
