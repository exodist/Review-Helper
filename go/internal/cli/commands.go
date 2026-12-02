package cli

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/check"
	"github.com/exodist/Review-Helper/go/internal/git"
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

// unusedBreakdownsCmd lists, and with --delete deletes (with --dummy says
// it would delete), the breakdowns no review uses.
type unusedBreakdownsCmd struct {
	delete, force, dummy toggle
}

func (c *unusedBreakdownsCmd) usage() string {
	return "review-helper unused-breakdowns [--delete [--force]] [--dummy]"
}

func (c *unusedBreakdownsCmd) options() []option {
	return []option{
		{name: "delete", value: &c.delete, usage: "Delete the unused breakdowns."},
		{name: "force", value: &c.force, usage: "With --delete, delete even while a review is broken."},
		{name: "dummy", value: &c.dummy, usage: "Do all --delete would, and delete nothing: print what it would delete."},
	}
}

// run counts every review, open or closed. Repairing a broken one may
// need any breakdown, so none is deleted while one is broken, unless
// forced; a run that would delete prints nothing then.
func (c *unusedBreakdownsCmd) run(_ context.Context, out output, args []string) error {
	if len(args) > 0 {
		return &usageError{c.usage()}
	}
	repo, err := currentRepo()
	if err != nil {
		return err
	}
	unused, found, err := store.UnusedBreakdowns(repo)
	if err != nil || !found {
		return err
	}
	for _, b := range unused.Broken {
		fmt.Fprintf(out.stderr, "review '%s' is broken (%s), not pruning: fix it, or ask your agent to fix it\n", b.Name, b.Why)
	}
	if !c.delete && !c.dummy {
		for _, blob := range unused.Blobs {
			if _, err := fmt.Fprintf(out.stdout, "breakdowns/%s.json\n", blob); err != nil {
				return err
			}
		}
		return nil
	}
	if len(unused.Broken) > 0 && !c.force {
		return nil
	}
	pruned, err := unused.Prune(bool(c.dummy))
	if err != nil {
		return err
	}
	for _, p := range pruned {
		line := "deleted breakdowns/" + p.Blob + ".json"
		switch {
		case p.Kept:
			line = "kept breakdowns/" + p.Blob + ".json (not committed)"
		case bool(c.dummy):
			line = "would delete breakdowns/" + p.Blob + ".json"
		}
		if _, err := fmt.Fprintln(out.stdout, line); err != nil {
			return err
		}
	}
	return nil
}

// openCommentsCmd lists a review's open threads, each with the lines it is
// on from its own file content, its body and its replies.
type openCommentsCmd struct{}

func (c *openCommentsCmd) usage() string     { return "review-helper open-comments REVIEW" }
func (c *openCommentsCmd) options() []option { return nil }

func (c *openCommentsCmd) run(_ context.Context, out output, args []string) error {
	if len(args) != 1 {
		return &usageError{c.usage()}
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	comments, err := s.Discussion()
	if err != nil {
		return err
	}
	replies := map[string][]store.Comment{}
	for _, cm := range comments {
		if cm.Parent != "" {
			replies[cm.Parent] = append(replies[cm.Parent], cm)
		}
	}

	var b strings.Builder
	for _, root := range comments {
		if root.Parent != "" || root.Status == "resolved" || root.Archived != nil {
			continue
		}
		b.WriteString(root.ID + " " + root.Author)
		if root.Kind == "explain" {
			b.WriteString(" explain")
		}
		b.WriteString("\n")
		if err := writeAnchor(&b, s.Repo(), root.Anchor); err != nil {
			return err
		}
		writeBody(&b, root.Body)
		for _, r := range descendants(replies, root.ID) {
			b.WriteString("reply " + r.ID + " " + r.Author + "\n")
			writeBody(&b, r.Body)
		}
		b.WriteString("\n")
	}
	_, err = io.WriteString(out.stdout, b.String())
	return err
}

// writeAnchor writes what a thread is on and, for lines of a file, those
// lines of its own content, as the file holds them; lines past its end are
// left out.
func writeAnchor(b *strings.Builder, repo *git.Repo, a *store.Anchor) error {
	switch {
	case a == nil:
		b.WriteString("on review\n")
		return nil
	case a.Note != "":
		b.WriteString("on note " + a.Note + "\n")
		return nil
	}
	b.WriteString("on " + a.Path + "@" + a.Blob)
	if len(a.Lines) > 0 {
		b.WriteString(" lines " + store.FormatLines(a.Lines))
	}
	if a.Block != "" {
		b.WriteString(" block " + a.Block)
	}
	b.WriteString("\n")
	if len(a.Lines) == 0 {
		return nil
	}
	ok, err := repo.HasBlob(a.Blob)
	if err != nil || !ok {
		return err
	}
	content, err := repo.Blob(a.Blob)
	if err != nil {
		return err
	}
	lines := strings.Split(string(content), "\n")
	if lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1] // the final newline ends a line, starting none
	}
	for _, r := range a.Lines {
		for n := max(r[0], 1); n <= r[1] && n <= len(lines); n++ {
			fmt.Fprintf(b, "  %d: %s\n", n, lines[n-1])
		}
	}
	return nil
}

// writeBody writes each line of a body, empty lines included, as "> line".
func writeBody(b *strings.Builder, body string) {
	if body == "" {
		return
	}
	for _, line := range strings.Split(body, "\n") {
		b.WriteString("> " + line + "\n")
	}
}

// descendants are the replies to the comment id, and theirs, oldest first
// (by time, then id).
func descendants(replies map[string][]store.Comment, id string) []store.Comment {
	var all []store.Comment
	seen := map[string]bool{id: true}
	queue := []string{id}
	for len(queue) > 0 {
		parent := queue[0]
		queue = queue[1:]
		for _, r := range replies[parent] {
			if seen[r.ID] {
				continue
			}
			seen[r.ID] = true
			all = append(all, r)
			queue = append(queue, r.ID)
		}
	}
	slices.SortFunc(all, func(a, b store.Comment) int {
		return cmp.Or(cmp.Compare(a.Time, b.Time), strings.Compare(a.ID, b.ID))
	})
	return all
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

// languagesCmd lists the language plugins found, prints where a loaded one
// is, and records the human's trust in a repository plugin and their
// choices in its conflicts (standards/PLUGINS.md, 9.2).
type languagesCmd struct {
	repoLanguages toggle
	repoRev, hash text
	use           text
}

func (c *languagesCmd) usage() string {
	return "review-helper languages [REVIEW] [--repo-languages-rev R] [--repo-languages]" +
		" | review-helper languages path NAME [REVIEW] [--repo-languages-rev R] [--repo-languages]" +
		" | review-helper languages trust NAME --hash H [REVIEW] [--repo-languages-rev R]" +
		" | review-helper languages choose NAME --use repository|installed --hash H [REVIEW] [--repo-languages-rev R]"
}

func (c *languagesCmd) options() []option {
	return []option{
		{name: "repo-languages", value: &c.repoLanguages, usage: "Load the runnable parts of the repository's trusted plugins, as serve --repo-languages would."},
		{name: "repo-languages-rev", value: &c.repoRev, usage: "Read the repository's plugins from this revision. Default: where REVIEW starts on its base."},
		{name: "hash", value: &c.hash, usage: "trust and choose: the repository plugin's content hash, as languages prints it."},
		{name: "use", value: &c.use, usage: "choose: repository or installed, the plugin the human chose."},
	}
}

func (c *languagesCmd) run(_ context.Context, out output, args []string) error {
	sub := ""
	if len(args) > 0 && (args[0] == "path" || args[0] == "trust" || args[0] == "choose") {
		sub = args[0]
		if len(args) < 2 || len(args) > 3 {
			return &usageError{c.usage()}
		}
	} else if len(args) > 1 {
		return &usageError{c.usage()}
	}
	switch {
	case (c.hash.set || c.use.set) && sub != "trust" && sub != "choose":
		return errors.New("--hash and --use are for languages trust and languages choose")
	case c.use.set && sub != "choose":
		return errors.New("--use is for languages choose")
	case bool(c.repoLanguages) && (sub == "trust" || sub == "choose"):
		return errors.New("--repo-languages is not for languages trust and languages choose")
	case (sub == "trust" || sub == "choose") && !given(c.hash):
		return errors.New("--hash is required")
	case sub == "choose" && c.use.value != string(languages.UseRepository) && c.use.value != string(languages.UseInstalled):
		return errors.New("--use must be repository or installed")
	}

	review := ""
	switch {
	case sub != "" && len(args) == 3:
		review = args[2]
	case sub == "" && len(args) == 1:
		review = args[0]
	}
	var s *store.Store
	if review != "" {
		var err error
		if s, err = openReview(review); err != nil {
			return err
		}
	}
	set, err := repositorySet(s, c.repoRev, bool(c.repoLanguages))
	if err != nil {
		return err
	}
	l, err := languages.LoadAll(set)
	if err != nil {
		return err
	}

	switch sub {
	case "":
		_, err := fmt.Fprint(out.stdout, l.Listing())
		return err
	case "path":
		return c.path(out, l, args[1])
	}
	if set == nil {
		return errors.New("no trusted revision to read the repository's plugins from: give a REVIEW that has a base, or --repo-languages-rev R")
	}
	p, err := repositoryPlugin(l, set, args[1], c.hash.value)
	if err != nil {
		return err
	}
	if sub == "trust" {
		if err := set.Record.AddTrust(set.Identity, p.Name, p.Hash); err != nil {
			return err
		}
		_, err = fmt.Fprintf(out.stdout, "trusted %s %s\n", p.Name, p.Hash)
		return err
	}
	if len(p.Against) == 0 {
		return fmt.Errorf("repository plugin '%s' conflicts with no installed plugin: there is no choice to make", p.Name)
	}
	use := languages.Use(c.use.value)
	if err := set.Record.AddChoice(set.Identity, p.Name, p.Hash, languages.InstalledRefs(p.Against), use); err != nil {
		return err
	}
	_, err = fmt.Fprintf(out.stdout, "chose %s for %s %s\n", use, p.Name, p.Hash)
	return err
}

// path prints the directory of the loaded plugin name; a repository
// plugin's only when its runnable parts load.
func (c *languagesCmd) path(out output, l *languages.Languages, name string) error {
	p := l.Lookup(name)
	if p == nil {
		return fmt.Errorf("no language plugin '%s' is loaded", name)
	}
	if p.Set == languages.Repository && !p.Runs {
		return fmt.Errorf("the runnable parts of repository plugin '%s' do not load: that needs --repo-languages and the human's trust (languages trust)", name)
	}
	dir, err := p.DiskDir()
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out.stdout, dir)
	return err
}

// repositoryPlugin is the repository set's plugin name, whose content hash
// must be hash.
func repositoryPlugin(l *languages.Languages, set *languages.RepositorySet, name, hash string) (*languages.Plugin, error) {
	for _, p := range l.Found() {
		if p.Set != languages.Repository || p.Name != name {
			continue
		}
		if p.Hash == "" {
			return nil, fmt.Errorf("repository plugin '%s' has no content hash: %s", name, strings.Join(p.Errors, "; "))
		}
		if p.Hash != hash {
			return nil, fmt.Errorf("repository plugin '%s' has content hash %s at %s, not %s", name, p.Hash, set.Rev, hash)
		}
		return p, nil
	}
	return nil, fmt.Errorf("no repository plugin '%s' at %s", name, set.Rev)
}

// repositorySet is how a command reads the repository set
// (standards/PLUGINS.md, 7.3.1): from rev when it is given, else from
// where the review s starts on its base. nil when there is no trusted
// revision: no rev and no review, a review with no base, or one whose
// start is the empty revision.
func repositorySet(s *store.Store, rev text, runnable bool) (*languages.RepositorySet, error) {
	var repo *git.Repo
	if s != nil {
		repo = s.Repo()
	}
	trusted := ""
	switch {
	case rev.set:
		if repo == nil {
			var err error
			if repo, err = currentRepo(); err != nil {
				return nil, err
			}
		}
		var err error
		if trusted, err = repo.Resolve(rev.value); err != nil {
			return nil, err
		}
	case s != nil:
		review, err := s.Review()
		if err != nil {
			return nil, err
		}
		if review.Base == nil {
			return nil, nil
		}
		target, err := s.Target()
		if err != nil {
			return nil, err
		}
		empty, err := repo.EmptyRevision()
		if err != nil {
			return nil, err
		}
		if target.Start == empty {
			return nil, nil
		}
		trusted = target.Start
	default:
		return nil, nil
	}
	return languages.NewRepositorySet(repo, trusted, runnable)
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
