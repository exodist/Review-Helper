package server

import (
	"path"
	"regexp"
	"strings"
)

// A file's kind (standards/API.md, GET /api/file): by its extension, else
// its name, else its #! line.

var kindByExt = func() map[string]string {
	m := map[string]string{"rs": "rust", "mk": "makefile"}
	for kind, exts := range map[string][]string{
		"perl":       {"pm", "pl", "t", "psgi", "pod"},
		"javascript": {"js", "mjs", "cjs", "jsx"},
		"typescript": {"ts", "mts", "cts", "tsx"},
		"html":       {"html", "htm"},
		"xml":        {"xml", "xsd", "xsl", "xslt"},
		"markdown":   {"md", "markdown"},
		"shell":      {"sh", "bash", "zsh", "ksh", "bashrc", "zshrc", "bash_profile"},
		"yaml":       {"yml", "yaml"},
		"ini":        {"ini", "cfg"},
		"python":     {"py", "pyi"},
		"ruby":       {"rb", "rake", "gemspec"},
		"c":          {"c", "h"},
		"cpp":        {"cpp", "cc", "cxx", "hpp", "hh", "hxx"},
		"diff":       {"diff", "patch"},
		"image":      {"png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"},
	} {
		for _, ext := range exts {
			m[ext] = kind
		}
	}
	for _, same := range []string{"css", "sql", "json", "toml", "go", "java"} {
		m[same] = same
	}
	return m
}()

var kindByName = map[string]string{
	"makefile":    "makefile",
	"gnumakefile": "makefile",
	"dockerfile":  "dockerfile",
}

var kindByInterpreter = map[string]string{
	"perl": "perl",
	"sh":   "shell", "bash": "shell", "zsh": "shell", "ksh": "shell", "dash": "shell", "ash": "shell",
	"node": "javascript", "nodejs": "javascript",
	"python": "python",
	"ruby":   "ruby",
}

var (
	shebang       = regexp.MustCompile(`^#!\s*(\S+)(.*)`)
	versionSuffix = regexp.MustCompile(`[\d.]+$`)
)

const textKind = "text"
const imageKind = "image"

// kindOf is the kind of the file at p, whose first line is firstLine.
func kindOf(p, firstLine string) string {
	name := path.Base(p)
	if dot := strings.LastIndexByte(name, '.'); dot >= 0 && dot < len(name)-1 {
		if kind, ok := kindByExt[strings.ToLower(name[dot+1:])]; ok {
			return kind
		}
	}
	if kind, ok := kindByName[strings.ToLower(name)]; ok {
		return kind
	}
	if kind := kindByShebang(firstLine); kind != "" {
		return kind
	}
	return textKind
}

// kindByShebang is the kind a #! line names: its interpreter, or the
// command env runs, less any version number (python3, perl5.36).
func kindByShebang(line string) string {
	m := shebang.FindStringSubmatch(line)
	if m == nil {
		return ""
	}
	program := m[1]
	if program == "env" || strings.HasSuffix(program, "/env") {
		program = ""
		for _, word := range strings.Fields(m[2]) {
			if !strings.HasPrefix(word, "-") && !strings.Contains(word, "=") {
				program = word
				break
			}
		}
	}
	program = versionSuffix.ReplaceAllString(path.Base(program), "")
	return kindByInterpreter[program]
}
