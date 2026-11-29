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
		if p.Set == Repository && p.Hash != "" {
			fmt.Fprintf(&b, "  hash: %s\n", p.Hash)
			if p.HasRunnable {
				fmt.Fprintf(&b, "  trust: %s\n  runs: %s\n", yesNo(p.Trusted, "trusted", "untrusted"), yesNo(p.Runs, "yes", "no"))
			}
		}
		for _, c := range p.Conflicts {
			fmt.Fprintf(&b, "  conflict: %s also claimed by %s\n", c.Claim, c.Other)
		}
		for _, dir := range p.AlsoIn {
			fmt.Fprintf(&b, "  conflict: also in %s\n", dir)
		}
		for _, a := range p.Against {
			fmt.Fprintf(&b, "  against: %s %s %s %s\n", a.Plugin.Name, a.Plugin.Set, a.Plugin.ContentHash(), a.What())
		}
		if p.Choice != "" {
			fmt.Fprintf(&b, "  choice: %s\n", p.Choice)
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
		if p.Choice == Pending {
			others := make([]string, len(p.Against))
			for i, a := range p.Against {
				others[i] = fmt.Sprintf("%s (%s)", a.Plugin.Name, a.Plugin.Set)
			}
			problems = append(problems, fmt.Sprintf("%sconflicts with %s; a choice is pending (review-helper languages choose), so it is not used", who, strings.Join(others, ", ")))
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
			DataOnly: p.Set == Repository && p.HasRunnable && !p.Runnable,
		})
	}
	res.Problems = l.Problems()
	return res
}

// yesNo is yes when ok, else no.
func yesNo(ok bool, yes, no string) string {
	if ok {
		return yes
	}
	return no
}

// RunnableRepository is the names of the repository plugins whose
// runnable parts load, for serve's warning in shared mode
// (standards/PLUGINS.md, 7.3.6).
func (l *Languages) RunnableRepository() []string {
	var names []string
	for _, p := range l.Loaded() {
		if p.Runs {
			names = append(names, p.Name)
		}
	}
	return names
}
