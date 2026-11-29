package languages

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

// repoWithPlugins makes a repository whose first commit carries the
// plugins given (path under .review-helper/languages to content), and
// returns it and that commit.
func repoWithPlugins(t *testing.T, files map[string]string) (*git.Repo, string) {
	t.Helper()
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	dir := testrepo.New(t)
	commit := map[string]*string{}
	for p, c := range files {
		commit[RepositoryDir+"/"+p] = testrepo.Text(c)
	}
	rev := testrepo.Commit(t, dir, "plugins", commit)
	repo, err := git.Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	return repo, rev
}

func loadRepository(t *testing.T, repo *git.Repo, rev string, runnable bool, record *TrustRecord, user Source) *Languages {
	t.Helper()
	identity, err := repo.Roots(rev)
	if err != nil {
		t.Fatal(err)
	}
	set := &RepositorySet{Repo: repo, Rev: rev, Identity: identity, Runnable: runnable, Record: record}
	sources := []Source{ShippedSource()}
	if user.FS != nil {
		sources = append(sources, user)
	}
	l, err := LoadWith(sources, set, ShippedHljs())
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func found(l *Languages, name string, set Set) *Plugin {
	for _, p := range l.Found() {
		if p.Name == name && p.Set == set {
			return p
		}
	}
	return nil
}

func TestRepositoryRunnableParts(t *testing.T) {
	repo, rev := repoWithPlugins(t, map[string]string{
		"rx/language.json":   `{"format":1,"name":"rx","title":"Rx","page":"page.js","highlighter":{"grammar":"grammar.js"},"breakdowns":"b.md"}`,
		"rx/files.json":      `{"extensions":[".rx"]}`,
		"rx/page.js":         "export const pageApi = 1;\n",
		"rx/grammar.js":      "export default () => ({});\n",
		"rx/b.md":            "guidance\n",
		"data/language.json": `{"format":1,"name":"data","title":"Data","highlighter":{"grammar":"g.json"}}`,
		"data/files.json":    `{"extensions":[".data"]}`,
		"data/g.json":        `{}`,
	})
	identity, _ := repo.Roots(rev)
	hash := contentHash([]hashFile{
		{"b.md", false, []byte("guidance\n")},
		{"files.json", false, []byte(`{"extensions":[".rx"]}`)},
		{"grammar.js", false, []byte("export default () => ({});\n")},
		{"language.json", false, []byte(`{"format":1,"name":"rx","title":"Rx","page":"page.js","highlighter":{"grammar":"grammar.js"},"breakdowns":"b.md"}`)},
		{"page.js", false, []byte("export const pageApi = 1;\n")},
	})
	trusted := &TrustRecord{Trusted: []TrustEntry{{Repository: identity, Plugin: "rx", Hash: hash}}}
	tests := []struct {
		name      string
		runnable  bool
		record    *TrustRecord
		trusted   bool
		runs      bool
		dataOnly  bool
		manifest  []string
		pageFound bool
	}{
		{"untrusted, no opt-in", false, &TrustRecord{}, false, false, true, []string{"format", "name", "title"}, false},
		{"untrusted, opted in", true, &TrustRecord{}, false, false, true, []string{"format", "name", "title"}, false},
		{"trusted, no opt-in", false, trusted, true, false, true, []string{"format", "name", "title"}, false},
		{"trusted and opted in", true, trusted, true, true, false, []string{"breakdowns", "format", "highlighter", "name", "page", "title"}, true},
	}
	for _, tt := range tests {
		l := loadRepository(t, repo, rev, tt.runnable, tt.record, Source{})
		p := l.Lookup("rx")
		if p == nil || p.Set != Repository {
			t.Fatalf("%s: rx not loaded: %v", tt.name, l.Problems())
		}
		var keys []string
		for k := range p.Manifest {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		res := l.API()
		var lang Language
		for _, x := range res.Languages {
			if x.Name == "rx" {
				lang = x
			}
		}
		_, _, page := l.StaticFile("rx", "page.js")
		switch {
		case p.Hash != hash:
			t.Errorf("%s: hash %s, want %s", tt.name, p.Hash, hash)
		case !p.HasRunnable || p.Trusted != tt.trusted || p.Runs != tt.runs:
			t.Errorf("%s: runnable %v trusted %v runs %v", tt.name, p.HasRunnable, p.Trusted, p.Runs)
		case lang.DataOnly != tt.dataOnly:
			t.Errorf("%s: data_only %v", tt.name, lang.DataOnly)
		case !slices.Equal(keys, tt.manifest):
			t.Errorf("%s: manifest %v, want %v", tt.name, keys, tt.manifest)
		case page != tt.pageFound:
			t.Errorf("%s: page module served %v", tt.name, page)
		}
		if k := l.Kind("a.rx", nil); k != "rx" {
			t.Errorf("%s: kind %s", tt.name, k)
		}
		// A plugin with data parts only: its JSON grammar served, never
		// data_only.
		if _, _, ok := l.StaticFile("data", "g.json"); !ok || found(l, "data", Repository).HasRunnable {
			t.Errorf("%s: the data plugin", tt.name)
		}
		dir, err := p.DiskDir()
		if err != nil {
			t.Fatal(err)
		}
		if b, err := os.ReadFile(filepath.Join(dir, "b.md")); err != nil || string(b) != "guidance\n" {
			t.Errorf("%s: written out: %q %v", tt.name, b, err)
		}
	}
	if !strings.Contains(loadRepository(t, repo, rev, true, trusted, Source{}).Listing(), "rx repository Rx\n  claims: .rx\n  hash: "+hash+"\n  trust: trusted\n  runs: yes\n") {
		t.Error("the listing")
	}
}

func TestRepositoryLoadErrors(t *testing.T) {
	repo, _ := repoWithPlugins(t, map[string]string{
		"fine/language.json": `{"format":1,"name":"fine","title":"Fine"}`,
		"fine/files.json":    `{}`,
		"README":             "a file beside the plugins\n",
		".hidden/x":          "no plugin\n",
	})
	dir := repo.Root
	if err := os.Symlink("../fine", filepath.Join(dir, RepositoryDir, "linked")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("files.json", filepath.Join(dir, RepositoryDir, "fine", "f.json")); err != nil {
		t.Fatal(err)
	}
	testrepo.Git(t, dir, "add", "-A")
	testrepo.Git(t, dir, "update-index", "--add", "--cacheinfo", "160000,"+testrepo.Git(t, dir, "rev-parse", "HEAD")+","+RepositoryDir+"/sub/vendor")
	testrepo.Git(t, dir, "commit", "-q", "-m", "links")
	rev := testrepo.Git(t, dir, "rev-parse", "HEAD")

	l := loadRepository(t, repo, rev, false, &TrustRecord{}, Source{})
	var names []string
	for _, p := range l.Found() {
		if p.Set == Repository {
			names = append(names, p.Name)
		}
	}
	if !slices.Equal(names, []string{"fine", "linked", "sub"}) {
		t.Errorf("found %v", names)
	}
	tests := []struct{ name, error string }{
		{"fine", RepositoryDir + "/fine/f.json is a symbolic link; a repository plugin may hold none"},
		{"linked", RepositoryDir + "/linked is a symbolic link; a repository plugin may hold none"},
		{"sub", RepositoryDir + "/sub/vendor is a submodule; a repository plugin may hold none"},
	}
	for _, tt := range tests {
		p := found(l, tt.name, Repository)
		if p == nil || !slices.Equal(p.Errors, []string{tt.error}) || p.Hash != "" || l.Lookup(tt.name) != nil {
			t.Errorf("%s: %+v", tt.name, p)
		}
	}
}

func TestRepositoryConflicts(t *testing.T) {
	repo, rev := repoWithPlugins(t, map[string]string{
		"perl/language.json": `{"format":1,"name":"perl","title":"Repo Perl"}`,
		"perl/files.json":    `{"extensions":[".pm"]}`,
		"shx/language.json":  `{"format":1,"name":"shx","title":"Shx"}`,
		"shx/files.json":     `{"extensions":[".sh",".shx"]}`,
		"lone/language.json": `{"format":1,"name":"lone","title":"Lone"}`,
		"lone/files.json":    `{"extensions":[".lone"]}`,
	})
	identity, _ := repo.Roots(rev)
	pending := loadRepository(t, repo, rev, false, &TrustRecord{}, Source{})
	shx := found(pending, "shx", Repository)
	shell := pending.Lookup("shell")
	refs := InstalledRefs(shx.Against)
	perlRefs := InstalledRefs(found(pending, "perl", Repository).Against)
	choice := func(plugin string, installed []InstalledRef, use Use) ChoiceEntry {
		return ChoiceEntry{Repository: identity, Plugin: plugin, Hash: found(pending, plugin, Repository).Hash, Installed: installed, Use: use}
	}

	tests := []struct {
		name                  string
		record                *TrustRecord
		user                  Source
		shx, perl             Choice
		shKind, pmKind        string
		shxAgainst            string
		shellKeepsSh          bool
		perlReplacesInstalled bool
	}{
		{"pending", &TrustRecord{}, Source{}, Pending, Pending, "shell", "perl", "shell", true, false},
		{"chosen", &TrustRecord{Choices: []ChoiceEntry{choice("shx", refs, UseRepository), choice("perl", perlRefs, UseRepository)}}, Source{},
			ChoseRepository, ChoseRepository, "shx", "perl", "shell", false, true},
		{"installed chosen", &TrustRecord{Choices: []ChoiceEntry{choice("shx", refs, UseInstalled), choice("perl", perlRefs, UseInstalled)}}, Source{},
			ChoseInstalled, ChoseInstalled, "shell", "perl", "shell", true, false},
		{"another installed plugin joins", &TrustRecord{Choices: []ChoiceEntry{choice("shx", refs, UseRepository)}}, userShell(t),
			Pending, Pending, "mysh", "perl", "mysh", false, false},
		{"the installed plugin changed", &TrustRecord{Choices: []ChoiceEntry{choice("shx", []InstalledRef{{Plugin: "shell", Set: Shipped, Hash: "sha256:old"}}, UseRepository)}}, Source{},
			Pending, Pending, "shell", "perl", "shell", true, false},
	}
	for _, tt := range tests {
		l := loadRepository(t, repo, rev, false, tt.record, tt.user)
		shx, perl := found(l, "shx", Repository), found(l, "perl", Repository)
		switch {
		case shx.Choice != tt.shx || perl.Choice != tt.perl:
			t.Errorf("%s: shx %q perl %q", tt.name, shx.Choice, perl.Choice)
		case l.Kind("a.sh", nil) != tt.shKind || l.Kind("a.shx", nil) != map[bool]string{true: "shx", false: "text"}[tt.shx == ChoseRepository]:
			t.Errorf("%s: a.sh %s, a.shx %s", tt.name, l.Kind("a.sh", nil), l.Kind("a.shx", nil))
		case len(shx.Against) != 1 || shx.Against[0].Plugin.Name != tt.shxAgainst || shx.Against[0].What() != ".sh":
			t.Errorf("%s: shx against %+v", tt.name, shx.Against)
		case len(perl.Against) != 1 || perl.Against[0].What() != "name":
			t.Errorf("%s: perl against %+v", tt.name, perl.Against)
		case (l.Lookup("perl").Set == Repository) != tt.perlReplacesInstalled:
			t.Errorf("%s: perl is %s's", tt.name, l.Lookup("perl").Set)
		case l.Lookup("lone") == nil:
			t.Errorf("%s: a repository plugin in conflict with none is used", tt.name)
		}
		if tt.perlReplacesInstalled && (perl.Replaces == nil || perl.Replaces.Set != Shipped) {
			t.Errorf("%s: perl replaces %v", tt.name, perl.Replaces)
		}
		keeps := slices.ContainsFunc(l.Lookup("shell").Kept, func(c Claim) bool { return c.Value == ".sh" })
		if tt.user.FS == nil && keeps != tt.shellKeepsSh {
			t.Errorf("%s: shell keeps .sh: %v", tt.name, keeps)
		}
		pendingProblem := slices.ContainsFunc(l.Problems(), func(p string) bool { return strings.HasPrefix(p, "shx (repository): conflicts with") })
		if pendingProblem != (tt.shx == Pending) {
			t.Errorf("%s: pending problem %v: %v", tt.name, pendingProblem, l.Problems())
		}
	}
	if len(shell.Against) != 1 || shell.Against[0].Plugin != shx {
		t.Errorf("shell shows the other side: %+v", shell.Against)
	}
}

// userShell is a user set holding mysh, claiming .sh.
func userShell(t *testing.T) Source {
	dir := t.TempDir()
	testrepo.Write(t, dir, "mysh/language.json", `{"format":1,"name":"mysh","title":"My sh"}`)
	testrepo.Write(t, dir, "mysh/files.json", `{"extensions":[".sh"]}`)
	return DirSource(User, dir)
}

func TestUserDirs(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", "/config")
	t.Setenv("REVIEW_HELPER_LANGUAGES", "/team::rel:")
	wd, _ := os.Getwd()
	want := []string{"/config/review-helper/languages", "/team", filepath.Join(wd, "rel")}
	if got := UserDirs(); !slices.Equal(got, want) {
		t.Errorf("%v, want %v", got, want)
	}
}
