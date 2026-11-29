// Package languages loads the language plugins (standards/PLUGINS.md) a
// command uses: the shipped set, embedded in the binary, and the user set,
// $XDG_CONFIG_HOME/review-helper/languages. It combines them (section 7.2),
// picks each file's kind from what the loaded plugins claim (section 4.1),
// and reports what it found for review-helper languages, GET
// /api/languages and the server's log.
package languages

import (
	"cmp"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/kind"
	"github.com/exodist/Review-Helper/go/internal/share"
)

// Languages is the plugins found, and those loaded.
type Languages struct {
	found  []*Plugin
	loaded map[string]*Plugin
	index  map[string]string // claim key to the plugin keeping it
}

// Source is one directory of plugins: one subdirectory each.
type Source struct {
	Set Set
	FS  fs.FS
	// Dir names the directory: a path on disk, or in the embedded files.
	Dir string
	// Disk is where a plugin of it is on disk, by name.
	Disk func(name string) (string, error)
}

// LoadInstalled loads the shipped set and the user set, as a command does once
// when it starts.
func LoadInstalled() *Languages {
	sources := []Source{ShippedSource()}
	if dir := UserDir(); dir != "" {
		sources = append(sources, DirSource(User, dir))
	}
	return Load(sources, ShippedHljs())
}

// LoadShipped loads the shipped set alone.
func LoadShipped() *Languages { return Load([]Source{ShippedSource()}, ShippedHljs()) }

// ShippedSource is the shipped set, embedded; a plugin of it is on disk once
// the set is written out to a cache directory.
func ShippedSource() Source {
	sub, err := fs.Sub(share.FS, "languages")
	if err != nil {
		panic(err) // "languages" is a valid path: fs.Sub cannot fail on it
	}
	return Source{Set: Shipped, FS: sub, Dir: "languages", Disk: func(name string) (string, error) {
		dir, err := share.Dir("languages")
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, name), nil
	}}
}

// DirSource is the plugins in dir, on disk.
func DirSource(set Set, dir string) Source {
	return Source{Set: set, FS: os.DirFS(dir), Dir: dir, Disk: func(name string) (string, error) {
		return filepath.Join(dir, name), nil
	}}
}

// UserDir is the user set's directory: $XDG_CONFIG_HOME/review-helper/languages,
// else $HOME/.config/review-helper/languages; "" with neither. A relative
// XDG_CONFIG_HOME counts as unset, as the XDG base directory rules say.
func UserDir() string {
	config := os.Getenv("XDG_CONFIG_HOME")
	if !filepath.IsAbs(config) {
		home := os.Getenv("HOME")
		if home == "" {
			return ""
		}
		config = filepath.Join(home, ".config")
	}
	return filepath.Join(config, "review-helper", "languages")
}

// ShippedHljs is the highlight.js languages the page ships: its grammar
// modules.
func ShippedHljs() map[string]bool {
	names := map[string]bool{}
	files, _ := fs.Glob(share.FS, "ux/js/highlight/*.min.js") // the pattern is valid
	for _, f := range files {
		if name := strings.TrimSuffix(path.Base(f), ".min.js"); name != "core" {
			names[name] = true
		}
	}
	return names
}

// Load reads every plugin of the sources and combines them. A source whose
// directory is missing is an empty set.
func Load(sources []Source, hljs map[string]bool) *Languages {
	l := &Languages{}
	for _, src := range sources {
		l.found = append(l.found, readSet(src, hljs)...)
	}
	slices.SortStableFunc(l.found, func(a, b *Plugin) int {
		return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.Set.rank(), b.Set.rank()), cmp.Compare(a.Dir, b.Dir))
	})
	l.sameNames()
	l.choose()
	l.claims()
	return l
}

// readSet reads each plugin directory of a source; directories starting
// with '.' (a .git, say) are no plugins.
func readSet(src Source, hljs map[string]bool) []*Plugin {
	entries, err := fs.ReadDir(src.FS, ".")
	if err != nil {
		return nil
	}
	var plugins []*Plugin
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		if st, err := fs.Stat(src.FS, name); err != nil || !st.IsDir() {
			continue // a symbolic link is followed
		}
		sub, err := fs.Sub(src.FS, name)
		if err != nil {
			continue
		}
		disk := func() (string, error) { return src.Disk(name) }
		plugins = append(plugins, readPlugin(name, src.Set, path.Join(src.Dir, name), sub, disk, hljs))
	}
	return plugins
}

// sameNames marks a name found twice in the user set: neither loads
// (standards/PLUGINS.md, 7.2).
func (l *Languages) sameNames() {
	byName := map[string][]*Plugin{}
	for _, p := range l.found {
		if p.Set == User {
			byName[p.Name] = append(byName[p.Name], p)
		}
	}
	for _, same := range byName {
		if len(same) < 2 {
			continue
		}
		for _, p := range same {
			for _, other := range same {
				if other != p {
					p.AlsoIn = append(p.AlsoIn, other.Dir)
				}
			}
		}
	}
}

// choose picks the plugin used for each name: the user's over the shipped
// one, of those that can load. One whose dependency is not loaded is
// refused, and so in turn any that depends on it; a refused user plugin
// leaves the shipped one of its name in use.
func (l *Languages) choose() {
	for {
		loaded := map[string]*Plugin{}
		for _, p := range l.found {
			if !p.Loadable() || len(p.AlsoIn) > 0 {
				continue
			}
			if have, ok := loaded[p.Name]; !ok || p.Set.rank() < have.Set.rank() {
				loaded[p.Name] = p
			}
		}
		refused := false
		for _, p := range sortedPlugins(loaded) {
			for _, d := range p.depends {
				if _, ok := loaded[d]; !ok {
					p.addError("depends on '%s', which is not loaded", d)
					refused = true
				}
			}
		}
		if refused {
			continue
		}
		for _, p := range loaded {
			if p.Set != User {
				continue
			}
			for _, other := range l.found {
				if other.Set == Shipped && other.Name == p.Name {
					p.Replaces = other
					break
				}
			}
		}
		l.loaded = loaded
		return
	}
}

// claims works out the claims each loaded plugin keeps: one two plugins of
// a set share is dropped from both (4.2), and one a user plugin makes is
// taken from the shipped set (7.2). Then the index kinds come from.
func (l *Languages) claims() {
	plugins := sortedPlugins(l.loaded)
	bySet := map[Set]map[string][]*Plugin{}
	for _, p := range plugins {
		if bySet[p.Set] == nil {
			bySet[p.Set] = map[string][]*Plugin{}
		}
		for _, c := range p.Claims {
			bySet[p.Set][c.key()] = append(bySet[p.Set][c.key()], p)
		}
	}
	l.index = map[string]string{}
	for _, p := range plugins {
		p.Kept = nil
		for _, c := range p.Claims {
			lost := false
			for _, other := range bySet[p.Set][c.key()] {
				if other != p {
					p.Conflicts = append(p.Conflicts, Conflict{Claim: c, Other: other.Name})
					lost = true
				}
			}
			if lost || (p.Set != User && len(bySet[User][c.key()]) > 0) {
				continue
			}
			p.Kept = append(p.Kept, c)
			l.index[c.key()] = p.Name
		}
	}
}

func sortedPlugins(m map[string]*Plugin) []*Plugin {
	plugins := make([]*Plugin, 0, len(m))
	for _, p := range m {
		plugins = append(plugins, p)
	}
	slices.SortFunc(plugins, func(a, b *Plugin) int { return cmp.Compare(a.Name, b.Name) })
	return plugins
}

// Lookup is the loaded plugin called name, nil for none.
func (l *Languages) Lookup(name string) *Plugin { return l.loaded[name] }

// Found is every plugin found, loaded or not, in the listing's order: by
// name, then the user set before the shipped one.
func (l *Languages) Found() []*Plugin { return l.found }

// Loaded is the loaded plugins, by name.
func (l *Languages) Loaded() []*Plugin { return sortedPlugins(l.loaded) }

// Kind is a file's kind (standards/PLUGINS.md, 4.1): image, else a
// plugin's by the file's name, its extension (the longest claimed), then
// its #! line, read from head (its content, or the start of it) only when
// nothing else settles it and it is not binary; else text. A nil head
// reads no #! line.
func (l *Languages) Kind(p string, head []byte) string {
	if k, ok := l.PathKind(p); ok {
		return k
	}
	if head == nil || kind.IsBinary(head) {
		return kind.Text
	}
	first, _, _ := strings.Cut(string(head), "\n")
	if k, ok := l.InterpreterKind(first); ok {
		return k
	}
	return kind.Text
}

// PathKind is the kind a file's path settles, image or a plugin's name or
// extension, and whether it settles one.
func (l *Languages) PathKind(p string) (string, bool) {
	if kind.IsImage(p) {
		return kind.Image, true
	}
	name := asciiLower(path.Base(p))
	if k, ok := l.index[string(Name)+"\x00"+name]; ok {
		return k, true
	}
	// Each '.' starts an extension the name ends with; the first is the
	// longest.
	for at := strings.IndexByte(name, '.'); at >= 0; {
		if k, ok := l.index[string(Extension)+"\x00"+name[at:]]; ok {
			return k, true
		}
		next := strings.IndexByte(name[at+1:], '.')
		if next < 0 {
			break
		}
		at += next + 1
	}
	return "", false
}

// InterpreterKind is the kind of the plugin claiming the program a #! line
// runs: the program, or the one env runs (the first later word not
// starting with '-' and holding no '='), less a trailing run of digits and
// '.' (perl5.36, python3.12).
func (l *Languages) InterpreterKind(firstLine string) (string, bool) {
	rest, ok := strings.CutPrefix(firstLine, "#!")
	if !ok {
		return "", false
	}
	words := strings.Fields(rest)
	if len(words) == 0 {
		return "", false
	}
	program := words[0]
	if program == "env" || strings.HasSuffix(program, "/env") {
		program = ""
		for _, w := range words[1:] {
			if !strings.HasPrefix(w, "-") && !strings.Contains(w, "=") {
				program = w
				break
			}
		}
		if program == "" {
			return "", false
		}
	}
	program = strings.TrimRight(path.Base(program), "0123456789.")
	k, ok := l.index[string(Interpreter)+"\x00"+program]
	return k, ok
}

// StaticFile is a loaded plugin's page module or highlighter grammar file,
// for GET /languages/NAME/FILE: its content and content type, or ok false
// for any other file.
func (l *Languages) StaticFile(name, file string) (data []byte, contentType string, ok bool) {
	p := l.loaded[name]
	if p == nil {
		return nil, "", false
	}
	ct := p.serves(file)
	if ct == "" {
		return nil, "", false
	}
	data, err := fs.ReadFile(p.fsys, file)
	if err != nil {
		return nil, "", false
	}
	return data, ct, true
}
