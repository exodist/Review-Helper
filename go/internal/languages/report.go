package languages

import (
	"fmt"
	"strings"
)

// Listing is what review-helper languages prints (standards/CLI.md): each
// plugin found, then the claims it keeps, what it replaces, its conflicts
// and its problems.
func (l *Languages) Listing() string {
	l.CheckRenders()
	var b strings.Builder
	for _, p := range l.found {
		b.WriteString(p.Name + " " + string(p.Set))
		if p.title != "" {
			b.WriteString(" " + p.title)
		}
		b.WriteString("\n")
		if len(p.Kept) > 0 {
			claims := make([]string, len(p.Kept))
			for i, c := range p.Kept {
				claims[i] = c.String()
			}
			fmt.Fprintf(&b, "  claims: %s\n", strings.Join(claims, " "))
		}
		if p.Replaces != nil {
			fmt.Fprintf(&b, "  replaces: %s %s\n", p.Replaces.Name, p.Replaces.Set)
		}
		for _, c := range p.Conflicts {
			fmt.Fprintf(&b, "  conflict: %s also claimed by %s\n", c.Claim, c.Other)
		}
		for _, dir := range p.AlsoIn {
			fmt.Fprintf(&b, "  conflict: also in %s\n", dir)
		}
		for _, msg := range append(append([]string{}, p.Errors...), p.Problems...) {
			fmt.Fprintf(&b, "  problem: %s\n", msg)
		}
	}
	return b.String()
}

// Problems is each load error, conflict and problem, for people, naming
// the plugin and its set: what GET /api/languages sends as problems and
// serve prints when it starts.
func (l *Languages) Problems() []string {
	problems := []string{}
	for _, p := range l.found {
		who := fmt.Sprintf("%s (%s): ", p.Name, p.Set)
		for _, msg := range p.Errors {
			problems = append(problems, who+msg)
		}
		for _, c := range p.Conflicts {
			if p.Name < c.Other {
				problems = append(problems, fmt.Sprintf("%sclaims %s, which %s claims too", who, c.Claim, c.Other))
			}
		}
		for _, dir := range p.AlsoIn {
			problems = append(problems, who+"also in "+dir)
		}
		for _, msg := range p.Problems {
			problems = append(problems, who+msg)
		}
	}
	return problems
}

// Response is the body of GET /api/languages (standards/API.md).
type Response struct {
	Format    int        `json:"format"`
	Languages []Language `json:"languages"`
	Problems  []string   `json:"problems"`
}

// Language is one loaded plugin, for the page. Its fields are declared in
// the order of their names, so its keys come out sorted, as a map's do.
type Language struct {
	DataOnly bool                   `json:"data_only"`
	Files    map[ClaimType][]string `json:"files"`
	Manifest map[string]any         `json:"manifest"`
	Name     string                 `json:"name"`
	Render   *string                `json:"render"`
	Set      Set                    `json:"set"`
}

// API is the body of GET /api/languages.
func (l *Languages) API() Response {
	l.CheckRenders()
	res := Response{Format: 1, Languages: []Language{}}
	for _, p := range l.Loaded() {
		res.Languages = append(res.Languages, Language{
			Name:     p.Name,
			Set:      p.Set,
			Files:    p.KeptFiles(),
			Manifest: p.Manifest,
			Render:   p.RenderStatus(),
		})
	}
	res.Problems = l.Problems()
	return res
}
