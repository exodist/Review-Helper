// Package pod renders Perl's POD documentation as HTML that is safe to put
// in the review page (standards/API.md, GET /api/file, "docs"): the
// reviewed file is untrusted, so no raw HTML from it passes (=begin html
// and its like are dropped), links keep only their text, and nothing
// carries an id. It renders what documentation excerpts use: headings,
// paragraphs, verbatim blocks, lists, and the formatting codes.
package pod

import (
	"fmt"
	"html"
	"regexp"
	"strconv"
	"strings"
)

// HTML renders a piece of POD. An excerpt that starts with an =item gets
// the list around it that it needs.
func HTML(pod string) string {
	if strings.HasPrefix(pod, "=item") {
		pod = "=over 4\n\n" + pod + "\n\n=back"
	}
	r := &renderer{}
	for _, para := range paragraphs(pod) {
		r.paragraph(para)
	}
	r.closeLists()
	return r.out.String()
}

var blankLine = regexp.MustCompile(`\n[ \t]*\n`)

// paragraphs splits POD at blank lines, joining the verbatim paragraphs
// that follow each other, as POD parsers do.
func paragraphs(pod string) []string {
	var out []string
	for _, p := range blankLine.Split(strings.ReplaceAll(pod, "\r\n", "\n"), -1) {
		p = strings.Trim(p, "\n")
		if strings.TrimSpace(p) == "" {
			continue
		}
		if n := len(out); n > 0 && isVerbatim(p) && isVerbatim(out[n-1]) {
			out[n-1] += "\n\n" + p
			continue
		}
		out = append(out, p)
	}
	return out
}

func isVerbatim(p string) bool { return p[0] == ' ' || p[0] == '\t' }

// oneLine joins a paragraph's lines, as a POD parser does outside
// verbatim blocks.
func oneLine(p string) string { return strings.ReplaceAll(p, "\n", " ") }

// list is an open =over: its kind, set by its first item.
type list struct {
	kind     string // "ul", "ol" or "dl"; "" before the first item
	itemOpen bool
}

type renderer struct {
	out    strings.Builder
	lists  []*list
	skipTo string // the =end that closes the =begin being skipped
}

var command = regexp.MustCompile(`^=([a-zA-Z]\S*)[ \t]*((?s).*)$`)

func (r *renderer) paragraph(p string) {
	if r.skipTo != "" {
		if m := command.FindStringSubmatch(p); m != nil && m[1] == "end" && strings.TrimSpace(m[2]) == r.skipTo {
			r.skipTo = ""
		}
		return
	}
	if isVerbatim(p) {
		fmt.Fprintf(&r.out, "<pre><code>%s</code></pre>\n\n", html.EscapeString(p))
		return
	}
	m := command.FindStringSubmatch(p)
	if m == nil {
		fmt.Fprintf(&r.out, "<p>%s</p>\n\n", inline(oneLine(p)))
		return
	}
	name, text := m[1], oneLine(strings.TrimSpace(m[2]))
	switch name {
	case "head1", "head2", "head3", "head4", "head5", "head6":
		fmt.Fprintf(&r.out, "<h%c>%s</h%c>\n\n", name[4], inline(text), name[4])
	case "over":
		r.lists = append(r.lists, &list{})
	case "item":
		r.item(text)
	case "back":
		r.closeList()
	case "begin":
		// Formats meant for another renderer (raw HTML among them) are
		// left out; so is a =begin with no =end, to the end.
		r.skipTo = strings.Fields(text + " -")[0]
	}
	// =pod, =cut, =encoding, =for and unknown commands show nothing.
}

var (
	number      = regexp.MustCompile(`^\d+\.?\s*`)
	firstNumber = regexp.MustCompile(`^1\.?$`)
)

func (r *renderer) item(text string) {
	if len(r.lists) == 0 {
		r.lists = append(r.lists, &list{})
	}
	l := r.lists[len(r.lists)-1]
	if l.kind == "" {
		switch {
		case text == "" || strings.HasPrefix(text, "*"):
			l.kind = "ul"
		case firstNumber.MatchString(text): // a numbered list: "1", then "2"...
			l.kind = "ol"
		default:
			l.kind = "dl"
		}
		fmt.Fprintf(&r.out, "<%s>\n\n", l.kind)
	}
	r.closeItem(l)
	l.itemOpen = true
	switch l.kind {
	case "dl":
		fmt.Fprintf(&r.out, "<dt>%s</dt>\n<dd>\n\n", inline(text))
	case "ol":
		r.out.WriteString("<li>")
		if rest := number.ReplaceAllString(text, ""); rest != "" {
			fmt.Fprintf(&r.out, "<p>%s</p>\n\n", inline(rest))
		}
	default:
		r.out.WriteString("<li>")
		if rest := strings.TrimSpace(strings.TrimPrefix(text, "*")); rest != "" {
			fmt.Fprintf(&r.out, "<p>%s</p>\n\n", inline(rest))
		}
	}
}

func (r *renderer) closeItem(l *list) {
	if !l.itemOpen {
		return
	}
	if l.kind == "dl" {
		r.out.WriteString("</dd>\n")
	} else {
		r.out.WriteString("</li>\n")
	}
	l.itemOpen = false
}

func (r *renderer) closeList() {
	n := len(r.lists)
	if n == 0 {
		return
	}
	l := r.lists[n-1]
	r.lists = r.lists[:n-1]
	r.closeItem(l)
	if l.kind != "" {
		fmt.Fprintf(&r.out, "</%s>\n\n", l.kind)
	}
}

func (r *renderer) closeLists() {
	for len(r.lists) > 0 {
		r.closeList()
	}
}

// inline renders text with its formatting codes.
func inline(text string) string {
	var b strings.Builder
	for i := 0; i < len(text); {
		if c, ok := codeAt(text, i); ok {
			raw, next := span(text, c)
			b.WriteString(render(c.letter, raw))
			i = next
			continue
		}
		b.WriteString(html.EscapeString(text[i : i+1]))
		i++
	}
	return b.String()
}

// code is a formatting code's opening: X<, or X<< and white space.
type code struct {
	letter   byte
	brackets int // how many ">" close it
	content  int // where its content starts
}

// codeAt reads the opening of a formatting code at text[i], if one is
// there.
func codeAt(text string, i int) (code, bool) {
	if i+1 >= len(text) || text[i] < 'A' || text[i] > 'Z' || text[i+1] != '<' {
		return code{}, false
	}
	j := i + 1
	for j < len(text) && text[j] == '<' {
		j++
	}
	n := j - i - 1
	if n == 1 || j >= len(text) || !isSpace(text[j]) {
		return code{letter: text[i], brackets: 1, content: i + 2}, true
	}
	for j < len(text) && isSpace(text[j]) {
		j++
	}
	return code{letter: text[i], brackets: n, content: j}, true
}

// span reads a code's content, up to the ">" that closes it, or for one
// opened by several "<", the white space and as many ">"; it returns the
// content and where the code ends. Codes inside are passed over whole.
func span(text string, c code) (string, int) {
	closing := strings.Repeat(">", c.brackets)
	for i := c.content; i < len(text); {
		if inner, ok := codeAt(text, i); ok {
			_, i = span(text, inner)
			continue
		}
		if c.brackets == 1 && text[i] == '>' {
			return text[c.content:i], i + 1
		}
		if c.brackets > 1 && isSpace(text[i]) {
			j := i
			for j < len(text) && isSpace(text[j]) {
				j++
			}
			if strings.HasPrefix(text[j:], closing) {
				return text[c.content:i], j + c.brackets
			}
			i = j
			continue
		}
		i++
	}
	return text[c.content:], len(text)
}

func render(code byte, raw string) string {
	switch code {
	case 'B':
		return "<b>" + inline(raw) + "</b>"
	case 'I', 'F':
		return "<i>" + inline(raw) + "</i>"
	case 'C':
		return "<code>" + inline(raw) + "</code>"
	case 'S':
		return strings.ReplaceAll(inline(raw), " ", "&nbsp;")
	case 'L':
		return "<a>" + inline(linkText(raw)) + "</a>"
	case 'E':
		return entity(raw)
	case 'X', 'Z':
		return ""
	}
	return html.EscapeString(string(code)+"<") + inline(raw) + "&gt;"
}

// linkText is what a link shows: its text, else its target in words.
func linkText(raw string) string {
	if text, _, ok := strings.Cut(raw, "|"); ok {
		return text
	}
	if strings.Contains(raw, "://") {
		return raw
	}
	name, section, ok := strings.Cut(raw, "/")
	if !ok {
		return raw
	}
	section = `"` + strings.Trim(section, `"`) + `"`
	if name == "" {
		return section
	}
	return section + " in " + name
}

var namedEntities = map[string]string{"lt": "&lt;", "gt": "&gt;", "amp": "&amp;", "quot": "&quot;", "apos": "&#39;", "verbar": "|", "sol": "/"}

var entityName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]*$`)

// entity renders E<...>: a name, or a character's number.
func entity(name string) string {
	if e, ok := namedEntities[name]; ok {
		return e
	}
	if n, err := strconv.ParseInt(name, 0, 32); err == nil && n > 0 {
		return html.EscapeString(string(rune(n)))
	}
	if entityName.MatchString(name) {
		return "&" + name + ";"
	}
	return html.EscapeString("E<" + name + ">")
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' }
