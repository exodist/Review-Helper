// Package kind classifies a file content as the HTTP API's GET /api/file
// does (standards/API.md): its kind, by its extension, else its name, else
// its #! line; and whether it is binary. The server sends both, and check
// counts only the contents that are text.
package kind

import (
	"bytes"
	"path"
	"regexp"
	"strings"
)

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

// The kinds a caller branches on.
const (
	Text  = "text"
	Image = "image"
)

// Of is the kind of the file at p, whose first line is firstLine.
func Of(p, firstLine string) string {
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
	return Text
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

// IsBinary reports whether a NUL byte is in the first 8000 bytes.
func IsBinary(data []byte) bool {
	return bytes.IndexByte(data[:min(len(data), 8000)], 0) >= 0
}

// IsText reports whether the content data of the file at p is text: not an
// image, and not binary.
func IsText(p string, data []byte) bool {
	firstLine, _, _ := bytes.Cut(data, []byte("\n"))
	return Of(p, string(firstLine)) != Image && !IsBinary(data)
}
