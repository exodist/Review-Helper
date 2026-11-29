package cli

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/check"
	"github.com/exodist/Review-Helper/go/internal/languages"
	"github.com/exodist/Review-Helper/go/internal/share"
	"github.com/exodist/Review-Helper/go/internal/store"
	"github.com/exodist/Review-Helper/go/internal/version"
)

var (
	flagColors = []string{"yellow", "red"}
	noteKinds  = []string{"assumption", "deviation", "note", "other", "self-review", "test-revealed"}
)

const reviewerDefault = "Default: $REVIEW_HELPER_REVIEWER, else git's user.name and user.email, else the login name."

// given reports whether t was given with more than white space.
func given(t text) bool { return t.set && strings.TrimSpace(t.value) != "" }

// anchorOf anchors to the file at path: at rev when it is given, else as
// it is in the working tree; lines, when given, are lines of it.
func anchorOf(s *store.Store, path, rev, lines text) (store.Anchor, error) {
	var ranges []store.Range
	if lines.set {
		var err error
		if ranges, err = store.ParseLines(lines.value); err != nil {
			return store.Anchor{}, err
		}
	}
	if rev.set {
		return s.AnchorAt(path.value, rev.value, ranges)
	}
	return s.AnchorWorkingTree(path.value, ranges)
}

// noteCmd adds a note: a journal entry, or a flag.
type noteCmd struct {
	flag, kind, path, rev, lines, sentence, detail text
}

func (c *noteCmd) usage() string {
	return "review-helper note REVIEW [--flag yellow|red] [--kind K] [--path P [--rev R] [--lines 3-5,9]] --sentence S [--detail D]"
}

func (c *noteCmd) options() []option {
	return []option{
		{name: "flag", value: &c.flag, usage: "Make it a flag: yellow, a reviewer may object; red, probably an unsolved problem. Without it the note is a journal entry."},
		{name: "kind", value: &c.kind, usage: "deviation, assumption, self-review, test-revealed, note or other (the default)."},
		{name: "path", value: &c.path, usage: "Repository-relative path of the file the note is about."},
		{name: "rev", value: &c.rev, usage: "The commit to anchor at. Default: the file as it is in the working tree."},
		{name: "lines", value: &c.lines, usage: "The lines the note is about, as 3-5,9. Default: the whole file."},
		{name: "sentence", value: &c.sentence, usage: "One sentence, shown on hover."},
		{name: "detail", value: &c.detail, usage: "The full story, shown when the flag is clicked."},
	}
}

func (c *noteCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 1 {
		return &usageError{c.usage()}
	}
	switch {
	case !given(c.sentence):
		return errors.New("--sentence is required")
	case c.flag.set && !slices.Contains(flagColors, c.flag.value):
		return errors.New("--flag must be yellow or red")
	case c.kind.set && !slices.Contains(noteKinds, c.kind.value):
		return fmt.Errorf("--kind must be one of: %s", strings.Join(noteKinds, ", "))
	case !c.path.set && (c.rev.set || c.lines.set):
		return errors.New("--rev and --lines need --path")
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	n := store.Note{Kind: "other", Sentence: c.sentence.value, Color: c.flag.value, Detail: c.detail.value}
	if c.kind.set {
		n.Kind = c.kind.value
	}
	if c.path.set {
		a, err := anchorOf(s, c.path, c.rev, c.lines)
		if err != nil {
			return err
		}
		n.Anchors = []store.Anchor{a}
	}
	id, err := s.AddNote(n)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out.stdout, id)
	return err
}

// commentCmd adds a comment to the review's discussion.
type commentCmd struct {
	body, author, parent, note, path, rev, lines, block, kind text
}

func (c *commentCmd) usage() string {
	return "review-helper comment REVIEW --body B [--author A] [--parent ID] [--note ID | --path P [--rev R] [--lines 3-5,9] [--block NAME]] [--kind explain]"
}

func (c *commentCmd) options() []option {
	return []option{
		{name: "body", value: &c.body, usage: "The comment."},
		{name: "author", value: &c.author, usage: "Who wrote it. " + reviewerDefault},
		{name: "parent", value: &c.parent, usage: "The id of the comment this replies to."},
		{name: "note", value: &c.note, usage: "The id of the note (flag) the comment is on."},
		{name: "path", value: &c.path, usage: "Repository-relative path of the file the comment is on."},
		{name: "rev", value: &c.rev, usage: "The commit to anchor at. Default: the file as it is in the working tree."},
		{name: "lines", value: &c.lines, usage: "The lines the comment is on, as 3-5,9."},
		{name: "block", value: &c.block, usage: "The name of the block in the file's breakdown the comment is on."},
		{name: "kind", value: &c.kind, usage: "comment (the default), or explain to ask for an explanation."},
	}
}

func (c *commentCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 1 {
		return &usageError{c.usage()}
	}
	switch {
	case !given(c.body):
		return errors.New("--body is required")
	case c.kind.set && c.kind.value != "comment" && c.kind.value != "explain":
		return errors.New("--kind must be comment or explain")
	case c.note.set && c.path.set:
		return errors.New("give --note or --path, not both")
	case !c.path.set && (c.rev.set || c.lines.set || c.block.set):
		return errors.New("--rev, --lines and --block need --path")
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	if c.parent.set {
		if _, err := s.Comment(c.parent.value); errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("no comment '%s' to reply to", c.parent.value)
		} else if err != nil {
			return err
		}
	}
	if c.note.set {
		if _, err := s.Note(c.note.value); err != nil {
			return err
		}
	}

	cm := store.Comment{Body: c.body.value, Author: c.author.value, Kind: c.kind.value, Parent: c.parent.value}
	if !c.author.set {
		cm.Author = defaultReviewer(s.Repo())
	}
	if c.note.set {
		cm.Anchor = &store.Anchor{Note: c.note.value}
	}
	if c.path.set {
		a, err := anchorOf(s, c.path, c.rev, c.lines)
		if err != nil {
			return err
		}
		a.Block = c.block.value
		cm.Anchor = &a
	}
	id, err := s.AddComment(cm)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out.stdout, id)
	return err
}

// unflagCmd resolves a flag.
type unflagCmd struct {
	reason, author text
}

func (c *unflagCmd) usage() string { return "review-helper unflag REVIEW NOTE --reason R [--author A]" }

func (c *unflagCmd) options() []option {
	return []option{
		{name: "reason", value: &c.reason, usage: "Why the flag is resolved: what fixed it, or how the reviewer settled it."},
		{name: "author", value: &c.author, usage: "Who unflags it, as recorded on the threads it archives. " + reviewerDefault},
	}
}

func (c *unflagCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 2 {
		return &usageError{c.usage()}
	}
	if !given(c.reason) {
		return errors.New("--reason is required")
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	by := c.author.value
	if !c.author.set {
		by = defaultReviewer(s.Repo())
	}
	archived, err := s.Unflag(args[1], c.reason.value, by)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(out.stdout, "unflagged, %d thread(s) archived\n", archived)
	return err
}

// checkCmd checks a review's files against the format.
type checkCmd struct{}

func (c *checkCmd) usage() string     { return "review-helper check REVIEW" }
func (c *checkCmd) options() []option { return nil }

func (c *checkCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 1 {
		return &usageError{c.usage()}
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	res, err := check.Run(s)
	if err != nil {
		return err
	}
	if n := len(res.Problems); n > 0 {
		return fmt.Errorf("%s\n%d problem(s) in %s", strings.Join(res.Problems, "\n"), n, s.Dir)
	}
	fmt.Fprintln(out.stdout, "ok")
	if res.Unbroken > 0 {
		fmt.Fprintln(out.stdout, unbrokenLine(res.Contents, res.Unbroken))
	}
	return nil
}

// unbrokenLine says how many changed text file contents there are, and how
// many of them have no breakdown.
func unbrokenLine(contents, unbroken int) string {
	verb := "have"
	if unbroken == 1 {
		verb = "has"
	}
	return fmt.Sprintf("%d changed text file contents, %d of which %s no breakdown (not needed, or not written yet)", contents, unbroken, verb)
}

// skillsCmd prints where the shipped skills are.
type skillsCmd struct{}

func (c *skillsCmd) usage() string     { return "review-helper skills path" }
func (c *skillsCmd) options() []option { return nil }

func (c *skillsCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 1 || args[0] != "path" {
		return &usageError{c.usage()}
	}
	dir, err := share.SkillsDir()
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out.stdout, dir)
	return err
}

// languagesCmd lists the language plugins found, or prints where a loaded
// one is. The repository set, and the options that read it, are not built
// yet.
type languagesCmd struct{}

func (c *languagesCmd) usage() string {
	return "review-helper languages | review-helper languages path NAME"
}
func (c *languagesCmd) options() []option { return nil }

func (c *languagesCmd) run(_ context.Context, out output, args []string) error {
	switch {
	case len(args) == 0:
		_, err := fmt.Fprint(out.stdout, languages.LoadInstalled().Listing())
		return err
	case len(args) != 2 || args[0] != "path":
		return &usageError{c.usage()}
	}
	p := languages.LoadInstalled().Lookup(args[1])
	if p == nil {
		return fmt.Errorf("no language plugin '%s' is loaded", args[1])
	}
	dir, err := p.DiskDir()
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out.stdout, dir)
	return err
}

// versionCmd prints the standard and implementation versions.
type versionCmd struct{}

func (c *versionCmd) usage() string     { return "review-helper version" }
func (c *versionCmd) options() []option { return nil }

func (c *versionCmd) run(_ context.Context, out output, args []string) error {
	if len(args) > 0 {
		return &usageError{c.usage()}
	}
	_, err := fmt.Fprintf(out.stdout, "standard %d\nimplementation %s %s\n", version.Standard, version.Name, version.Number)
	return err
}
