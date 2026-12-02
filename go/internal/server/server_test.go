package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/languages"
	"github.com/exodist/Review-Helper/go/internal/store"
	"github.com/exodist/Review-Helper/go/internal/testrepo"
)

const ann = "Ann Åberg <ann@example.com>"

// newServer serves a review of one commit, with one flag on it.
func newServer(t *testing.T, cfg Config) (*Server, string) {
	t.Helper()
	dir := testrepo.New(t)
	testrepo.Commit(t, dir, "Start", map[string]*string{"a.txt": testrepo.Text("one\n")})
	testrepo.Review(t, dir, "r", `{"head":"main"}`)
	testrepo.Write(t, dir, "reviews/r/notes/flag.json", `{"color":"yellow","sentence":"Hmm."}`)
	repo, err := git.Find(dir)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Store, err = store.Find(repo, "r"); err != nil {
		t.Fatal(err)
	}
	cfg.Identity.Reviewer = ann
	if cfg.Port == 0 {
		cfg.Port = 5000
	}
	return New(cfg), dir
}

type request struct {
	method, url, host, remote, body, contentType, origin, cookie string
}

func (s *Server) do(r request) *http.Response {
	req := httptest.NewRequest(cmpOr(r.method, http.MethodGet), r.url, strings.NewReader(r.body))
	req.Host = cmpOr(r.host, "127.0.0.1:5000")
	req.RemoteAddr = cmpOr(r.remote, "127.0.0.1:40000")
	if r.contentType != "" {
		req.Header.Set("Content-Type", r.contentType)
	}
	if r.origin != "" {
		req.Header.Set("Origin", r.origin)
	}
	if r.cookie != "" {
		req.Header.Set("Cookie", r.cookie)
	}
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	return w.Result()
}

func cmpOr(s, or string) string {
	if s == "" {
		return or
	}
	return s
}

func body(t *testing.T, res *http.Response) string {
	t.Helper()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestHostCheck(t *testing.T) {
	s, _ := newServer(t, Config{AllowHosts: []string{"dev1", "Dev1.Example.COM", "10.1.2.3", "[2001:DB8:0::5]"}})
	tests := []struct {
		host string
		want int
	}{
		{"127.0.0.1:5000", 200},
		{"localhost", 200},
		{"LOCALHOST:8080", 200},
		{"[::1]:5000", 200},
		{"[0:0:0:0:0:0:0:1]", 200},
		{"dev1:8080", 200},
		{"dev1.example.com", 200},
		{"10.1.2.3:8080", 200},
		{"[2001:db8::5]:8080", 200},
		{"evil.example.com", 403},
		{"127.0.0.1.evil.example.com", 403},
		{"dev1.evil.example.com", 403},
		{"10.1.2.4", 403},
		{"[::1", 403},
		{"::1", 403},
	}
	for _, tt := range tests {
		if res := s.do(request{url: "/api/review", host: tt.host}); res.StatusCode != tt.want {
			t.Errorf("Host %q: %d, want %d", tt.host, res.StatusCode, tt.want)
		}
	}
}

func TestToken(t *testing.T) {
	token := strings.Repeat("ab", 32)
	s, _ := newServer(t, Config{Token: token, AllowHosts: []string{"dev1"}})
	remote := func(url, cookie string) *http.Response {
		return s.do(request{url: url, host: "dev1:5000", remote: "192.0.2.7:1234", cookie: cookie})
	}

	res := remote("/api/review", "")
	if res.StatusCode != 401 || !strings.Contains(body(t, res), "Open the URL review-helper printed") {
		t.Errorf("another machine needs the token: %d", res.StatusCode)
	}
	if got := res.Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("the 401 on an API path: Cache-Control %q, want no-store", got)
	}
	for _, bad := range []string{strings.Repeat("ab", 31) + "ac", "ab"} {
		if res := remote("/?token="+bad, ""); res.StatusCode != 401 {
			t.Errorf("token %q: %d, want 401", bad, res.StatusCode)
		}
	}
	for _, url := range []string{"/?token=" + token, "/api/review?x=2&token=" + token, "//evil.example.com/?tok%65n=" + token, "/%0d%0aX-Evil:%201?token=" + token} {
		res := remote(url, "")
		if res.StatusCode != 303 || res.Header.Get("Location") != "/" || res.Header.Get("X-Evil") != "" {
			t.Errorf("%s: %d to %q, want 303 to /", url, res.StatusCode, res.Header.Get("Location"))
		}
		if got := res.Header.Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control %q, want no-store", url, got)
		}
		if got, want := res.Header.Get("Set-Cookie"), "rh_token_5000="+token+"; Path=/; HttpOnly; SameSite=Lax"; got != want {
			t.Errorf("%s: cookie %q, want %q", url, got, want)
		}
	}
	for cookie, want := range map[string]int{
		"rh_token_5000=" + token:                    200,
		"rh_token_5001=" + token:                    401,
		"rh_token_5000=" + strings.Repeat("cd", 32): 401,
	} {
		if res := remote("/api/review", cookie); res.StatusCode != want {
			t.Errorf("cookie %q: %d, want %d", cookie, res.StatusCode, want)
		}
	}
	for _, addr := range []string{"127.0.0.1:1", "[::1]:1", "[::ffff:127.0.0.1]:1"} {
		if res := s.do(request{url: "/?token=" + token, remote: addr}); res.StatusCode != 200 {
			t.Errorf("loopback %s needs no token, nor logs in with one: %d", addr, res.StatusCode)
		}
	}

	open, _ := newServer(t, Config{})
	if res := open.do(request{url: "/?token=anything", remote: "192.0.2.7:1"}); res.StatusCode != 200 || res.Header.Get("Set-Cookie") != "" {
		t.Errorf("without a token nothing is asked: %d", res.StatusCode)
	}
}

func TestPostChecks(t *testing.T) {
	s, _ := newServer(t, Config{})
	seen := `{"note":"flag","seen":false}`
	tests := []struct {
		name string
		req  request
		want int
	}{
		{"text/plain", request{contentType: "text/plain", body: "{}"}, 415},
		{"no type", request{body: "{}"}, 415},
		{"another origin", request{contentType: "application/json", origin: "http://127.0.0.1:3000", body: "{}"}, 403},
		{"same origin, a charset", request{url: "/api/seen", contentType: "application/json; charset=utf-8", origin: "http://127.0.0.1:5000", body: seen}, 200},
		{"not an object", request{contentType: "application/json", body: "[1]"}, 400},
		{"a field of the wrong type", request{contentType: "application/json", body: `{"body":5}`}, 400},
		{"wrong method", request{method: http.MethodPost, url: "/api/review", contentType: "application/json"}, 404},
		{"unknown route", request{method: http.MethodPost, url: "/api/nowhere", contentType: "application/json"}, 404},
	}
	for _, tt := range tests {
		tt.req.method = cmpOr(tt.req.method, http.MethodPost)
		tt.req.url = cmpOr(tt.req.url, "/api/comment")
		if res := s.do(tt.req); res.StatusCode != tt.want {
			t.Errorf("%s: %d, want %d", tt.name, res.StatusCode, tt.want)
		}
	}
}

func TestSeenFile(t *testing.T) {
	s, dir := newServer(t, Config{})
	blob := testrepo.Git(t, dir, "rev-parse", "main:a.txt")
	commit := testrepo.Git(t, dir, "rev-parse", "main")
	tests := []struct {
		name, body string
		want       int
		viewers    int // who has viewed blob, after
	}{
		{"viewed", `{"file":"` + blob + `","seen":true}`, 200, 1},
		{"viewed again", `{"file":"` + blob + `","seen":true}`, 200, 1},
		{"not viewed", `{"file":"` + blob + `","seen":false}`, 200, 0},
		{"a blob not in the repository", `{"file":"` + strings.Repeat("f", 40) + `","seen":true}`, 404, 0},
		{"part of a blob id", `{"file":"` + blob[:12] + `","seen":true}`, 404, 0},
		{"a commit", `{"file":"` + commit + `","seen":true}`, 404, 0},
		{"null", `{"file":null,"seen":true}`, 404, 0},
		{"seen is no boolean", `{"file":"` + blob + `"}`, 400, 0},
		{"a note too", `{"file":"` + blob + `","note":"flag","seen":true}`, 400, 0},
	}
	for _, tt := range tests {
		res := s.do(request{method: http.MethodPost, url: "/api/seen", contentType: "application/json", body: tt.body})
		got := body(t, res)
		if res.StatusCode != tt.want {
			t.Errorf("%s: %d %s, want %d", tt.name, res.StatusCode, got, tt.want)
			continue
		}
		var review struct {
			SeenFiles map[string][]store.SeenMark `json:"seen_files"`
		}
		if err := json.Unmarshal([]byte(body(t, s.do(request{url: "/api/review"}))), &review); err != nil {
			t.Fatal(err)
		}
		if n := len(review.SeenFiles[blob]); n != tt.viewers || (n == 1 && review.SeenFiles[blob][0].Reviewer != ann) {
			t.Errorf("%s: viewed by %v", tt.name, review.SeenFiles[blob])
		}
	}
}

func TestPaths(t *testing.T) {
	s, _ := newServer(t, Config{})
	tests := []struct {
		url, contentType string
		want             int
	}{
		{"/", "text/html; charset=utf-8", 200},
		{"/static/js/app.js", "text/javascript; charset=utf-8", 200},
		{"/static/css/review.css", "text/css; charset=utf-8", 200},
		{"/static/html/index.html", "text/html; charset=utf-8", 200},
		{"/static/js/marked/marked.esm.js", "text/javascript; charset=utf-8", 200},
		{"/static/js/missing.js", "", 404},
		{"/static/js/%2e%2e/css/review.css", "", 404},
		{"/static/js/..%2Fcss%2Freview.css", "", 404},
		{"/static/AGENTS.md", "", 404},
		{"/static/t/logic.test.mjs", "", 404},
		{"/static/js", "", 404},
		{"/static/js/", "", 404},
		{"//evil.example.com/", "", 404},
		{"/nowhere", "", 404},
		{"/api/content/HEAD/a.txt", "text/plain; charset=utf-8", 200},
		{"/api/content/HEAD/%2e%2e/a.txt", "", 404},
		{"/api/content/HE/a.txt", "", 404},
		{"/api/content/HEAD/nope", "", 404},
	}
	for _, tt := range tests {
		res := s.do(request{url: tt.url})
		if res.StatusCode != tt.want || (tt.contentType != "" && res.Header.Get("Content-Type") != tt.contentType) {
			t.Errorf("%s: %d %q, want %d %q", tt.url, res.StatusCode, res.Header.Get("Content-Type"), tt.want, tt.contentType)
		}
	}
}

func TestInternalErrorsHideDetails(t *testing.T) {
	var log strings.Builder
	s, _ := newServer(t, Config{Token: "t0k", Log: &log})
	broken := s.handle(func(http.ResponseWriter, *http.Request) error { return errors.New("broke at /secret/path") })
	for remote, want := range map[string]string{
		"127.0.0.1:1": "Internal error: broke at /secret/path",
		"192.0.2.7:1": "Internal error; the details are in the server output",
	} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.RemoteAddr = remote
		w := httptest.NewRecorder()
		broken.ServeHTTP(w, req)
		var got struct{ Error string }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || w.Code != 500 || got.Error != want {
			t.Errorf("from %s: %d %q, want 500 %q", remote, w.Code, got.Error, want)
		}
	}
	if strings.Count(log.String(), "broke at /secret/path") != 2 {
		t.Errorf("both go to the log: %q", log.String())
	}
}

func TestLossy(t *testing.T) {
	tests := map[string]string{
		"caf\xc3\xa9":      "caf\u00e9",
		"caf\xe9\n":        "caf\uFFFD\n",
		"a\xe9\xe9b":       "a\uFFFD\uFFFDb",
		"a\xe2\x9cxb":      "a\uFFFDxb", // a character cut short
		"a\xf0\x9f\x98b":   "a\uFFFDb",
		"a\xed\xa0\x80b":   "a\uFFFDb",       // a surrogate
		"a\xc0\x80b":       "a\uFFFDb",       // too long a form
		"a\x80\x80b":       "a\uFFFD\uFFFDb", // stray continuation bytes
		"\xff":             "\uFFFD",
		"ok \xe2\x9c\x93!": "ok \u2713!",
	}
	for in, want := range tests {
		if got := lossy([]byte(in)); got != want {
			t.Errorf("lossy(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestFileDocs(t *testing.T) {
	perl := languages.LoadShipped()
	if !perl.Lookup("perl").RendersDocs() {
		t.Skipf("the perl plugin cannot render here: %q", perl.Lookup("perl").Problems)
	}
	s, dir := newServer(t, Config{Languages: perl})
	const foo = "package Foo;\n\nsub name { 'foo' }\n\n1;\n\n__END__\n\n=head2 name\n\nSays I<foo>.\n\n=cut\n"
	testrepo.Commit(t, dir, "Foo", map[string]*string{"Foo.pm": testrepo.Text(foo), "notes.md": testrepo.Text("# Notes\n")})
	blob := testrepo.Git(t, dir, "rev-parse", "HEAD:Foo.pm")
	testrepo.Write(t, dir, "reviews/breakdowns/"+blob+".json",
		`[{"name":"name","lines":[[3,3]],"first_line":"sub name { 'foo' }","doc_lines":[[9,13]]},{"name":"header","lines":[[1,1]],"first_line":"package Foo;"}]`)

	var got struct {
		Kind      string
		Breakdown []store.Block
		Docs      map[string]string
		Old       *struct{ Docs map[string]string }
	}
	res := s.do(request{url: "/api/file?rev=HEAD&base=HEAD&path=Foo.pm"})
	if err := json.Unmarshal([]byte(body(t, res)), &got); err != nil || res.StatusCode != 200 {
		t.Fatalf("%d: %v", res.StatusCode, err)
	}
	want := map[string]string{"name": "<h2>name</h2>\n\n<p>Says <i>foo</i>.</p>\n\n"}
	if got.Kind != "perl" || len(got.Breakdown) != 2 || !maps.Equal(got.Docs, want) {
		t.Errorf("a Perl file's blocks' POD, rendered by the shipped perl plugin: %+v, want docs %q", got, want)
	}
	if got.Old == nil || !maps.Equal(got.Old.Docs, want) {
		t.Errorf("and the old side's too: %+v", got.Old)
	}
	res = s.do(request{url: "/api/file?rev=HEAD&path=notes.md"})
	if b := body(t, res); strings.Contains(b, `"docs"`) {
		t.Errorf("no docs for a file whose plugin does not render in the backend: %s", b)
	}
}

// TestPluginDocs serves a repository whose files belong to plugins of a
// scratch user set, each with a render command of its own.
func TestPluginDocs(t *testing.T) {
	user := t.TempDir()
	plugin := func(name, script, render string) {
		testrepo.Write(t, user, name+"/files.json", `{"extensions":[".`+name+`"]}`)
		testrepo.Write(t, user, name+"/language.json", `{"format":1,"name":"`+name+`","title":"T",`+
			`"docs":[{"format":"x","rendered_by":"backend","examples":null}],"render":`+render+`}`)
		testrepo.Write(t, user, name+"/r", "#!/bin/sh\n[ \"$1\" = check ] && exit 0\n"+script)
		if err := os.Chmod(filepath.Join(user, name, "r"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	const dirty = `<p onclick="x">hi <a href="javascript:y" data-ref="R" title="t">r</a></p><script>z</script><img src=x>`
	plugin("dirty", "cat >> input\nprintf 'ok\\n%d\\n%s' "+strconv.Itoa(len(dirty))+" '"+dirty+"'\nprintf 'none\\n'\n", `{"command":["./r"]}`)
	plugin("broken", "cat > /dev/null\nprintf 'error\\n4\\nnopeok\\n8\\n<b>b</b>'\n", `{"command":["./r"]}`)
	plugin("slow", "exec sleep 30\n", `{"command":["./r"],"timeout":1}`)
	testrepo.Write(t, user, "quiet/files.json", `{"extensions":[".quiet"]}`)
	testrepo.Write(t, user, "quiet/language.json", `{"format":1,"name":"quiet","title":"Q","render":{"command":["sh"]}}`)
	langs := languages.Load([]languages.Source{languages.ShippedSource(), languages.DirSource(languages.User, user)}, languages.ShippedHljs())

	var log strings.Builder
	s, dir := newServer(t, Config{Languages: langs, Log: &log})
	const text = "doc\ncode\nmore doc\n"
	files := map[string]*string{}
	for _, name := range []string{"dirty", "broken", "slow", "quiet"} {
		files["x."+name] = testrepo.Text(text)
	}
	head := testrepo.Commit(t, dir, "Docs", files)
	testrepo.Commit(t, dir, "Moved", map[string]*string{"x.dirty": nil, "y.dirty": testrepo.Text(text)})
	moved := testrepo.Git(t, dir, "rev-parse", "HEAD")
	blocks := `[{"name":"one","lines":[[2,2]],"doc_lines":[[1,1],[3,3]]},{"name":"two","lines":[[2,2]],"doc_lines":[[1,1]]},{"name":"code","lines":[[2,2]]}]`
	for _, name := range []string{"dirty", "broken", "slow", "quiet"} {
		testrepo.Write(t, dir, "reviews/breakdowns/"+testrepo.Git(t, dir, "rev-parse", head+":x."+name)+".json", blocks)
	}

	docs := func(s *Server, url string) (map[string]string, *struct{ Docs map[string]string }) {
		t.Helper()
		var got struct {
			Docs map[string]string
			Old  *struct{ Docs map[string]string }
		}
		res := s.do(request{url: url})
		if err := json.Unmarshal([]byte(body(t, res)), &got); err != nil || res.StatusCode != 200 {
			t.Fatalf("%s: %d: %v", url, res.StatusCode, err)
		}
		return got.Docs, got.Old
	}

	got, _ := docs(s, "/api/file?rev="+head+"&path=x.dirty")
	if want := map[string]string{"one": dirty}; !maps.Equal(got, want) {
		t.Errorf("rendered by the file's plugin, sent as written (the page sanitizes it), none leaving a block out: %q, want %q", got, want)
	}

	// Each side in a run of its own, with its own path and revision.
	input := filepath.Join(user, "dirty", "input")
	if err := os.Remove(input); err != nil {
		t.Fatal(err)
	}
	_, old := docs(s, "/api/file?rev="+moved+"&base="+head+"&path=y.dirty&old_path=x.dirty")
	if old == nil || old.Docs["one"] == "" {
		t.Errorf("the old side's docs: %+v", old)
	}
	sent, err := os.ReadFile(input)
	if err != nil {
		t.Fatal(err)
	}
	run := "7\n%s40\n%s3\none12\ndoc\nmore doc3\ntwo3\ndoc"
	wantSent := fmt.Sprintf(run+run, "y.dirty", moved, "x.dirty", head)
	if string(sent) != wantSent {
		t.Errorf("the render command got %q, want %q", sent, wantSent)
	}

	got, _ = docs(s, "/api/file?rev="+head+"&path=x.broken")
	if want := map[string]string{"two": "<b>b</b>"}; !maps.Equal(got, want) {
		t.Errorf("an error record leaves its block out: %q, want %q", got, want)
	}
	if want := "review-helper serve: no docs for 'one' in x.broken at " + head + ": nope\n"; !strings.Contains(log.String(), want) {
		t.Errorf("the log says why: %q, want %q", log.String(), want)
	}

	start := time.Now()
	if got, _ = docs(s, "/api/file?rev="+head+"&path=x.slow"); got != nil {
		t.Errorf("a render past its timeout sends no docs: %q", got)
	}
	if time.Since(start) > 10*time.Second {
		t.Errorf("stopped at its timeout: took %v", time.Since(start))
	}
	if want := "review-helper serve: no docs for x.slow at " + head + ": the slow plugin's render did not finish within 1 seconds\n"; !strings.Contains(log.String(), want) {
		t.Errorf("the log says so: %q, want %q", log.String(), want)
	}
	if got, _ = docs(s, "/api/file?rev="+head+"&path=x.quiet"); got != nil {
		t.Errorf("a plugin whose docs are not the backend's sends none: %q", got)
	}
}

func TestLanguages(t *testing.T) {
	user := t.TempDir()
	testrepo.Write(t, user, "tool/files.json", `{"names":["Toolfile"],"interpreters":["tool"]}`)
	testrepo.Write(t, user, "tool/language.json", `{"format":1,"name":"tool","title":"Tool","page":"page.js","highlighter":{"grammar":"g.json"}}`)
	testrepo.Write(t, user, "tool/page.js", "export const pageApi = 1;\n")
	testrepo.Write(t, user, "tool/g.json", "{}\n")
	testrepo.Write(t, user, "tool/notes.txt", "not served\n")
	langs := languages.Load([]languages.Source{languages.ShippedSource(), languages.DirSource(languages.User, user)}, languages.ShippedHljs())
	s, dir := newServer(t, Config{Languages: langs})
	testrepo.Commit(t, dir, "More", map[string]*string{
		"bin/run":   testrepo.Text("#!/usr/bin/env perl\nprint 1;\n"),
		"bin/build": testrepo.Text("#!/usr/bin/tool\n"),
		"bin/same":  testrepo.Text("#!/usr/bin/env perl\nprint 1;\n"),
		"bin/blob":  testrepo.Text("#!/bin/sh\n\x00"),
		"Toolfile":  testrepo.Text("x\n"),
		"lib/A.pm":  testrepo.Text("package A;\n"),
		"logo.png":  testrepo.Text("png"),
	})

	res := s.do(request{url: "/api/tree?rev=HEAD"})
	var tree struct {
		Files []struct{ Path, Kind string }
	}
	if err := json.NewDecoder(res.Body).Decode(&tree); err != nil {
		t.Fatal(err)
	}
	kinds := map[string]string{}
	for _, f := range tree.Files {
		kinds[f.Path] = f.Kind
	}
	want := map[string]string{
		"a.txt": "text", "bin/run": "perl", "bin/same": "perl", "bin/build": "tool", "bin/blob": "text",
		"Toolfile": "tool", "lib/A.pm": "perl", "logo.png": "image",
	}
	if !maps.Equal(kinds, want) {
		t.Errorf("tree kinds %v, want %v", kinds, want)
	}

	res = s.do(request{url: "/api/languages"})
	var list languages.Response
	if err := json.NewDecoder(res.Body).Decode(&list); err != nil {
		t.Fatal(err)
	}
	names := map[string]languages.Set{}
	for _, l := range list.Languages {
		names[l.Name] = l.Set
	}
	if list.Format != 1 || names["tool"] != languages.User || names["perl"] != languages.Shipped || len(list.Problems) != 0 {
		t.Errorf("GET /api/languages: %+v", list)
	}

	tests := []struct {
		url, contentType string
		want             int
	}{
		{"/languages/tool/page.js", "text/javascript; charset=utf-8", 200},
		{"/languages/tool/g.json", "application/json; charset=utf-8", 200},
		{"/languages/tool/notes.txt", "", 404},
		{"/languages/tool/language.json", "", 404},
		{"/languages/tool/../tool/page.js", "", 404},
		{"/languages/tool/%2e%2e/tool/page.js", "", 404},
		{"/languages/tool/", "", 404},
		{"/languages/nope/page.js", "", 404},
		{"/languages/perl/language.json", "", 404},
	}
	for _, tt := range tests {
		res := s.do(request{url: tt.url})
		if res.StatusCode != tt.want || (tt.contentType != "" && res.Header.Get("Content-Type") != tt.contentType) {
			t.Errorf("%s: %d %q, want %d %q", tt.url, res.StatusCode, res.Header.Get("Content-Type"), tt.want, tt.contentType)
		}
	}
}
