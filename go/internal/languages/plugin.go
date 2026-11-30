package languages

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"strings"
	"sync"

	"github.com/exodist/Review-Helper/go/internal/kind"
)

// Set is where a plugin comes from (standards/PLUGINS.md, section 7.1).
type Set string

// The sets.
const (
	User       Set = "user"
	Repository Set = "repository"
	Shipped    Set = "shipped"
)

// rank orders the sets as the listing shows them; a user plugin is used
// over a shipped one.
func (s Set) rank() int {
	switch s {
	case User:
		return 0
	case Repository:
		return 1
	}
	return 2
}

// ClaimType is a field of files.json.
type ClaimType string

// The claim types, in the order files.json lists them.
const (
	Extension   ClaimType = "extensions"
	Name        ClaimType = "names"
	Interpreter ClaimType = "interpreters"
)

var claimTypes = []ClaimType{Extension, Name, Interpreter}

// Claim is one entry of files.json.
type Claim struct {
	Type  ClaimType
	Value string
}

// key is the same for two claims that are the same claim: a name or an
// extension compared without regard to ASCII case, an interpreter exactly.
func (c Claim) key() string {
	if c.Type == Interpreter {
		return string(c.Type) + "\x00" + c.Value
	}
	return string(c.Type) + "\x00" + asciiLower(c.Value)
}

// String is the claim as written for people: an interpreter as #!name.
func (c Claim) String() string {
	if c.Type == Interpreter {
		return "#!" + c.Value
	}
	return c.Value
}

// Conflict is a claim a plugin shares with another of its set, and so
// lost (standards/PLUGINS.md, section 4.2).
type Conflict struct {
	Claim Claim
	Other string
}

// Plugin is one plugin directory, as read, with what combining the sets
// found for it.
type Plugin struct {
	Name string
	Set  Set
	// Dir is where it was found: a directory on disk for the user set,
	// a path in the embedded files for the shipped one.
	Dir string
	// Manifest is language.json as written, nil when it is missing or
	// does not parse.
	Manifest map[string]any
	Claims   []Claim
	Errors   []string // load errors
	Problems []string // problems that are not load errors
	// What combining the sets found.
	Kept      []Claim
	Conflicts []Conflict
	AlsoIn    []string
	Replaces  *Plugin
	// Against is the plugins of the other side it conflicts with: for a
	// repository plugin the installed ones, for an installed plugin the
	// repository ones (standards/PLUGINS.md, 7.3.4).
	Against []Against
	// Choice is a repository plugin's state in a conflict with installed
	// plugins: "" (none), Pending, or the human's answer.
	Choice Choice

	// Hash is the content hash: a repository plugin's at the trusted
	// revision ("" when it holds a symbolic link or a submodule), an
	// installed one's once ContentHash computed it.
	Hash string
	// HasRunnable is whether a repository plugin's manifest names runnable
	// parts (standards/PLUGINS.md, 7.3.2).
	HasRunnable bool
	// Trusted is whether the trust record trusts a repository plugin at
	// its hash.
	Trusted bool
	// Runnable is whether a repository plugin was read with its runnable
	// parts: --repo-languages was given, and it is trusted.
	Runnable bool
	// Runs is whether its runnable parts load: Runnable, and it is used.
	Runs bool

	fsys       fs.FS                  // the plugin's directory
	disk       func() (string, error) // the plugin's directory on disk
	executable func(name string) bool // whether a file of it is executable, when its fsys cannot say
	hashOnce   sync.Once
	title      string
	depends    []string
	render     *render
	page       string
	grammar    string
	// backendDocs is whether a docs entry is rendered_by backend.
	backendDocs bool
	renderOnce  sync.Once
	rendered    renderStatus
}

// render is a manifest's render command (standards/PLUGINS.md, 6.2).
type render struct {
	command  []string
	requires []string
	timeout  int
}

// Against is a plugin of the other side a plugin conflicts with, and what
// they share.
type Against struct {
	Plugin *Plugin
	Name   bool    // they have the same name
	Shared []Claim // the claims they share, as the repository plugin lists them
}

// What is what they share, for people: "name", or the claims.
func (a Against) What() string {
	if a.Name {
		return "name"
	}
	claims := make([]string, len(a.Shared))
	for i, c := range a.Shared {
		claims[i] = c.String()
	}
	return strings.Join(claims, " ")
}

// Choice is a repository plugin's state in a conflict.
type Choice string

// The states: pending until the human answers, then the answer.
const (
	Pending         Choice = "pending"
	ChoseRepository Choice = Choice(UseRepository)
	ChoseInstalled  Choice = Choice(UseInstalled)
)

// runnableFields are the manifest fields naming runnable parts, left out
// of a repository plugin read as data only; a highlighter whose grammar
// is a module is one too.
var runnableFields = []string{"render", "page", "drafter", "breakdowns"}

// Loadable reports whether the plugin has no load error.
func (p *Plugin) Loadable() bool { return len(p.Errors) == 0 }

// Title is the manifest's title, "" when it has none.
func (p *Plugin) Title() string { return p.title }

// DiskDir is the plugin's directory on disk; the shipped set is written
// out to a cache directory for it.
func (p *Plugin) DiskDir() (string, error) { return p.disk() }

// KeptFiles is the claims it keeps, in the shape of files.json, with only
// the types it has.
func (p *Plugin) KeptFiles() map[ClaimType][]string {
	files := map[ClaimType][]string{}
	for _, c := range p.Kept {
		files[c.Type] = append(files[c.Type], c.Value)
	}
	return files
}

// serves is the content type GET /languages/NAME/FILE sends file with,
// when it is the plugin's page module or highlighter grammar file; else "".
func (p *Plugin) serves(file string) string {
	switch {
	case p.page != "" && file == p.page:
		return "text/javascript; charset=utf-8"
	case p.grammar != "" && file == p.grammar:
		if strings.HasSuffix(file, ".json") {
			return "application/json; charset=utf-8"
		}
		return "text/javascript; charset=utf-8"
	}
	return ""
}

func (p *Plugin) addError(format string, args ...any) {
	p.Errors = append(p.Errors, fmt.Sprintf(format, args...))
}

func (p *Plugin) addProblem(format string, args ...any) {
	p.Problems = append(p.Problems, fmt.Sprintf(format, args...))
}

// formats are the plugin format versions this backend loads
// (standards/PLUGINS.md, section 8).
const formats = "1"

// readPlugin reads and checks the plugin in fsys, recording every load
// error (standards/PLUGINS.md, 7.4). hljs holds the highlight.js languages
// the page ships.
func readPlugin(name string, set Set, dir string, fsys fs.FS, disk func() (string, error), hljs map[string]bool) *Plugin {
	return readPluginAs(&Plugin{Name: name, Set: set, Dir: dir, fsys: fsys, disk: disk}, false, hljs)
}

// readPluginAs reads and checks the plugin p names; dataOnly reads it
// without the manifest fields naming runnable parts (standards/PLUGINS.md,
// 7.3.2), noting whether it has any.
func readPluginAs(p *Plugin, dataOnly bool, hljs map[string]bool) *Plugin {
	name := p.Name
	switch {
	case name == kind.Image || name == kind.Text:
		p.addError("'%s' is a core kind", name)
	case !validName(name):
		p.addError("'%s' is not a plugin name", name)
	}
	manifest := p.object("language.json")
	if manifest != nil && p.Set == Repository {
		p.HasRunnable = hasRunnable(manifest)
		if dataOnly {
			p.dataOnly(manifest)
		}
	}
	files := p.object("files.json")
	if manifest != nil {
		p.checkManifest(manifest, hljs)
	}
	if files != nil {
		p.checkFiles(files)
	}
	return p
}

// hasRunnable reports whether a manifest names runnable parts.
func hasRunnable(m map[string]json.RawMessage) bool {
	for _, field := range runnableFields {
		if _, ok := m[field]; ok {
			return true
		}
	}
	return grammarModule(m)
}

// grammarModule reports whether a manifest's highlighter grammar is a
// module (a .js file).
func grammarModule(m map[string]json.RawMessage) bool {
	var h struct {
		Grammar *string `json:"grammar"`
	}
	return json.Unmarshal(m["highlighter"], &h) == nil && h.Grammar != nil && strings.HasSuffix(*h.Grammar, ".js")
}

// dataOnly leaves out the manifest fields naming runnable parts, from
// what is checked and from the manifest as written.
func (p *Plugin) dataOnly(m map[string]json.RawMessage) {
	fields := runnableFields
	if grammarModule(m) {
		fields = append(slices.Clone(fields), "highlighter")
	}
	for _, field := range fields {
		delete(m, field)
		delete(p.Manifest, field)
	}
}

// validName reports whether name is a plugin name: lowercase ASCII
// letters, digits and '-', starting with a letter.
func validName(name string) bool {
	if name == "" || name[0] < 'a' || name[0] > 'z' {
		return false
	}
	for _, c := range []byte(name) {
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
			return false
		}
	}
	return true
}

// object reads a JSON file of the plugin as an object, its fields left as
// they are written: checking a file is saying what in it does not fit, so
// each field is decoded on its own. A field that is null is absent.
func (p *Plugin) object(file string) map[string]json.RawMessage {
	data, err := fs.ReadFile(p.fsys, file)
	if errors.Is(err, fs.ErrNotExist) {
		p.addError("%s is missing", file)
		return nil
	}
	var fields map[string]json.RawMessage
	if err != nil || json.Unmarshal(data, &fields) != nil || fields == nil {
		p.addError("%s does not parse as a JSON object", file)
		return nil
	}
	for k, v := range fields {
		if string(v) == "null" {
			delete(fields, k)
		}
	}
	if file == "language.json" {
		// Kept as written for GET /api/languages, numbers included.
		dec := json.NewDecoder(bytes.NewReader(data))
		dec.UseNumber()
		_ = dec.Decode(&p.Manifest) // it parsed above
	}
	return fields
}

func (p *Plugin) checkManifest(m map[string]json.RawMessage, hljs map[string]bool) {
	var format float64
	if raw, ok := m["format"]; !ok {
		p.addError("language.json has no format")
	} else if json.Unmarshal(raw, &format) != nil || format != 1 {
		p.addError("language.json's format is not one this backend loads (%s)", formats)
	}
	var name string
	if json.Unmarshal(m["name"], &name) != nil || name != p.Name {
		p.addError("language.json's name is not the directory's name, '%s'", p.Name)
	}
	if json.Unmarshal(m["title"], &p.title) != nil || p.title == "" {
		p.title = ""
		p.addError("language.json has no title")
	}
	if raw, ok := m["highlighter"]; ok {
		p.checkHighlighter(raw, hljs)
	}
	for _, field := range []string{"page", "drafter", "breakdowns"} {
		if raw, ok := m[field]; ok {
			if file := p.checkNamed(field, raw); field == "page" {
				p.page = file
			}
		}
	}
	if raw, ok := m["render"]; ok {
		p.checkRender(raw)
	}
	if raw, ok := m["docs"]; ok {
		p.backendDocs = renderedByBackend(raw)
	}
	if raw, ok := m["depends"]; ok && json.Unmarshal(raw, &p.depends) != nil {
		p.depends = nil
		p.addError("depends must be a list of plugin names")
	}
}

func (p *Plugin) checkHighlighter(raw json.RawMessage, hljs map[string]bool) {
	var h map[string]json.RawMessage
	_ = json.Unmarshal(raw, &h) // not an object: names neither
	hl, hasHljs := h["hljs"]
	grammar, hasGrammar := h["grammar"]
	hasHljs = hasHljs && string(hl) != "null"
	hasGrammar = hasGrammar && string(grammar) != "null"
	switch {
	case hasHljs == hasGrammar:
		p.addError("highlighter must name one of hljs and grammar")
	case hasHljs:
		var name string
		if json.Unmarshal(hl, &name) != nil || name == "" {
			p.addError("highlighter's hljs must be a language name")
		} else if !hljs[name] {
			p.addProblem("highlighter hljs '%s' is not a language the page ships; its files are plain", name)
		}
	default:
		var file string
		if json.Unmarshal(grammar, &file) != nil || (!strings.HasSuffix(file, ".js") && !strings.HasSuffix(file, ".json")) {
			p.addError("highlighter's grammar must name a .js or .json file")
			return
		}
		p.grammar = p.checkNamed("highlighter.grammar", grammar)
	}
}

// checkNamed checks a file the manifest names: a relative path, with no
// '..' segment, to a file in the plugin. It returns the path when it is
// one.
func (p *Plugin) checkNamed(field string, raw json.RawMessage) string {
	var file string
	if json.Unmarshal(raw, &file) != nil {
		p.addError("%s must name a file in the plugin", field)
		return ""
	}
	return p.checkFile(field, file)
}

func (p *Plugin) checkFile(field, file string) string {
	if !relative(file) {
		p.addError("%s: '%s' is not a relative path in the plugin", field, file)
		return ""
	}
	if st, err := fs.Stat(p.fsys, file); err != nil || !st.Mode().IsRegular() {
		p.addError("%s: '%s' is missing", field, file)
		return ""
	}
	return file
}

func (p *Plugin) checkRender(raw json.RawMessage) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		p.addError("render must be an object")
		return
	}
	r := &render{timeout: 10}
	ok := true
	if json.Unmarshal(fields["command"], &r.command) != nil || len(r.command) == 0 {
		p.addError("render: command must be a list of strings")
		ok = false
	} else if file, isFile := strings.CutPrefix(r.command[0], "./"); isFile && p.checkFile("render", file) == "" {
		ok = false
	}
	if raw, has := fields["requires"]; has && string(raw) != "null" && json.Unmarshal(raw, &r.requires) != nil {
		p.addError("render: requires must be a list of strings")
		ok = false
	}
	if raw, has := fields["timeout"]; has && string(raw) != "null" {
		if t, valid := wholeNumber(raw); !valid || t < 1 {
			p.addError("render: timeout must be a whole number of seconds from 1 to 60")
			ok = false
		} else if t > 60 {
			p.addProblem("render: timeout %d is above 60; 60 is used", t)
			r.timeout = 60
		} else {
			r.timeout = int(t)
		}
	}
	if ok {
		p.render = r
	}
}

// renderedByBackend reports whether a manifest's docs has an entry
// rendered_by backend (standards/PLUGINS.md, 5.6). docs is information
// beyond that, so an entry of another shape is passed over, not an error.
func renderedByBackend(raw json.RawMessage) bool {
	var docs []json.RawMessage
	_ = json.Unmarshal(raw, &docs) // not a list: no entry
	for _, d := range docs {
		var entry struct {
			RenderedBy string `json:"rendered_by"`
		}
		if json.Unmarshal(d, &entry) == nil && entry.RenderedBy == "backend" {
			return true
		}
	}
	return false
}

func (p *Plugin) checkFiles(files map[string]json.RawMessage) {
	seen := map[string]bool{}
	for _, t := range claimTypes {
		raw, ok := files[string(t)]
		if !ok {
			continue
		}
		var list []string
		if json.Unmarshal(raw, &list) != nil || containsEmpty(list) {
			p.addError("files.json's %s must be a list of non-empty strings", t)
			continue
		}
		for _, v := range list {
			if t == Extension && (len(v) < 2 || v[0] != '.') {
				p.addError("files.json: extension '%s' does not start with '.'", v)
				continue
			}
			if t == Extension && kind.IsImageExtension(v) {
				p.addError("files.json claims %s, an image extension (images are core)", v)
				continue
			}
			c := Claim{Type: t, Value: v}
			if !seen[c.key()] {
				seen[c.key()] = true
				p.Claims = append(p.Claims, c)
			}
		}
	}
}

// wholeNumber is raw as a JSON number written with digits only.
func wholeNumber(raw json.RawMessage) (int64, bool) {
	var n json.Number
	if json.Unmarshal(raw, &n) != nil || n == "" || strings.Trim(string(n), "0123456789") != "" {
		return 0, false
	}
	v, err := n.Int64()
	return v, err == nil
}

func containsEmpty(list []string) bool {
	for _, s := range list {
		if s == "" {
			return true
		}
	}
	return false
}

// relative reports whether file is a relative path with no empty, '.' or
// '..' segment.
func relative(file string) bool {
	if file == "" {
		return false
	}
	for seg := range strings.SplitSeq(file, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	return true
}

// asciiLower lowercases ASCII letters only, as claims are compared.
func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}
