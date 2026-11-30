package server

// The read routes: the review, a revision's tree, one file, and raw
// content.

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/exodist/Review-Helper/go/internal/diff"
	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/kind"
	"github.com/exodist/Review-Helper/go/internal/languages"
	"github.com/exodist/Review-Helper/go/internal/store"
	"github.com/exodist/Review-Helper/go/internal/version"
)

type reviewResponse struct {
	StandardVersion int                         `json:"standard_version"`
	Review          reviewInfo                  `json:"review"`
	Identity        Identity                    `json:"identity"`
	Target          targetInfo                  `json:"target"`
	Notes           []noteRecord                `json:"notes"`
	Discussion      []commentRecord             `json:"discussion"`
	Guide           []store.Step                `json:"guide"`
	Seen            map[string][]store.SeenMark `json:"seen"`
	SeenFiles       map[string][]store.SeenMark `json:"seen_files"`
}

// reviewInfo is review.json as written, with the review's name.
type reviewInfo struct {
	Name  string  `json:"name"`
	Title *string `json:"title"`
	Base  *string `json:"base"`
	Head  string  `json:"head"`
}

type targetInfo struct {
	Start   string       `json:"start"`
	Head    string       `json:"head"`
	Commits []commitInfo `json:"commits"`
}

type commitInfo struct {
	Revision string   `json:"revision"`
	Parent   *string  `json:"parent"`
	Parents  []string `json:"parents"`
	Subject  string   `json:"subject"`
	Message  string   `json:"message"`
	Author   string   `json:"author"`
	Authored int64    `json:"authored"`
}

// noteRecord and commentRecord are records with their ids.
type noteRecord struct {
	ID string `json:"id"`
	store.Note
}

type commentRecord struct {
	ID string `json:"id"`
	store.Comment
}

func (s *Server) review(w http.ResponseWriter, r *http.Request) error {
	rv, err := s.store.Review()
	if err != nil {
		return err
	}
	target, err := s.store.Target()
	if err != nil {
		return err
	}
	commits := make([]commitInfo, 0, len(target.Commits))
	for _, c := range target.Commits {
		info, err := s.store.Repo().Info(c.Revision)
		if err != nil {
			return err
		}
		commits = append(commits, commitInfo{
			Revision: info.Revision,
			Parent:   nonEmpty(info.Parent),
			Parents:  c.Parents,
			Subject:  info.Subject,
			Message:  info.Message,
			Author:   info.Author,
			Authored: info.Authored,
		})
	}
	notes, err := s.store.Notes()
	if err != nil {
		return err
	}
	comments, err := s.store.Discussion()
	if err != nil {
		return err
	}
	guide, err := s.store.Guide()
	if err != nil {
		return err
	}
	seen, err := s.store.Seen()
	if err != nil {
		return err
	}
	seenFiles, err := s.store.SeenFiles()
	if err != nil {
		return err
	}
	res := reviewResponse{
		StandardVersion: version.Standard,
		Review:          reviewInfo{Name: s.store.Name, Title: rv.Title, Base: rv.Base, Head: rv.Head},
		Identity:        s.identity,
		Target:          targetInfo{Start: target.Start, Head: target.Head, Commits: commits},
		Notes:           make([]noteRecord, 0, len(notes)),
		Discussion:      make([]commentRecord, 0, len(comments)),
		Guide:           guide,
		Seen:            seen,
		SeenFiles:       seenFiles,
	}
	for _, n := range notes {
		res.Notes = append(res.Notes, noteRecord{ID: n.ID, Note: n})
	}
	for _, c := range comments {
		res.Discussion = append(res.Discussion, commentRecord{ID: c.ID, Comment: c})
	}
	return writeJSON(w, http.StatusOK, res)
}

type treeResponse struct {
	Rev   string     `json:"rev"`
	Base  *string    `json:"base"`
	Files []treeFile `json:"files"`
	Scope string     `json:"scope,omitempty"`
	Paths []string   `json:"paths,omitzero"`
}

type treeFile struct {
	Path    string     `json:"path"`
	Blob    string     `json:"blob,omitempty"`
	Kind    string     `json:"kind,omitempty"`
	Status  git.Status `json:"status,omitempty"`
	OldPath string     `json:"old_path,omitempty"`
}

// tree lists every file at a revision; with a base, each changed one
// carries its status, and files deleted since the base are listed too.
// With scope=review, only the review's files, and every path at the
// revision.
func (s *Server) tree(w http.ResponseWriter, r *http.Request) error {
	rev, err := s.revision(r, "rev")
	if err != nil {
		return err
	}
	if rev == "" {
		return badRequest("'rev' is required")
	}
	base, err := s.revision(r, "base")
	if err != nil {
		return err
	}
	query := r.URL.Query()
	scope, also := query.Get("scope"), query["also"]
	if query.Has("scope") && scope != "review" {
		return badRequest("'scope' must be 'review'")
	}
	if len(also) > 0 && scope == "" {
		return badRequest("'also' needs 'scope' of 'review'")
	}
	repo := s.store.Repo()
	entries, err := repo.Files(rev)
	if err != nil {
		return err
	}
	var paths []string
	var review map[string]bool
	if scope != "" {
		paths = make([]string, 0, len(entries))
		for _, e := range entries {
			paths = append(paths, e.Path)
		}
		slices.Sort(paths)
		if review, err = s.reviewPaths(); err != nil {
			return err
		}
		for _, p := range also {
			review[p] = true
		}
	}
	files := make([]treeFile, 0, len(entries))
	for _, e := range entries {
		if review == nil || review[e.Path] {
			files = append(files, treeFile{Path: e.Path, Blob: e.ID})
		}
	}
	if err := s.treeKinds(files); err != nil {
		return err
	}
	if base != "" {
		changes, err := repo.Changes(base, rev)
		if err != nil {
			return err
		}
		byPath := map[string]git.Change{}
		for _, c := range changes {
			byPath[c.Path] = c
		}
		for i := range files {
			if c, ok := byPath[files[i].Path]; ok {
				files[i].Status, files[i].OldPath = c.Status, c.OldPath
				delete(byPath, c.Path)
			}
		}
		for _, c := range byPath {
			if c.Status == git.Deleted && (review == nil || review[c.Path]) {
				files = append(files, treeFile{Path: c.Path, Status: git.Deleted})
			}
		}
	}
	slices.SortFunc(files, func(a, b treeFile) int { return cmp.Compare(a.Path, b.Path) })
	return writeJSON(w, http.StatusOK, treeResponse{Rev: rev, Base: nonEmpty(base), Files: files, Scope: scope, Paths: paths})
}

// reviewPaths are the paths the review is about: those any of its commits
// changed, and those a note, a comment or a guide step names. A review
// with no base (a whole project) has only the paths its records name.
func (s *Server) reviewPaths() (map[string]bool, error) {
	paths := map[string]bool{}
	review, err := s.store.Review()
	if err != nil {
		return nil, err
	}
	if review.Base != nil {
		target, err := s.store.Target()
		if err != nil {
			return nil, err
		}
		changed, err := s.store.Repo().CommitsPaths(target.Commits)
		if err != nil {
			return nil, err
		}
		for _, p := range changed {
			paths[p] = true
		}
	}
	notes, err := s.store.Notes()
	if err != nil {
		return nil, err
	}
	for _, n := range notes {
		for _, a := range n.Anchors {
			paths[a.Path] = true
		}
	}
	comments, err := s.store.Discussion()
	if err != nil {
		return nil, err
	}
	for _, c := range comments {
		if c.Anchor != nil {
			paths[c.Anchor.Path] = true
		}
	}
	guide, err := s.store.Guide()
	if err != nil {
		return nil, err
	}
	for _, step := range guide {
		if step.Target != nil {
			paths[step.Target.Path] = true
		}
	}
	delete(paths, "")
	return paths, nil
}

// treeKinds gives each file its kind. The #! lines of the files no name
// or extension settles are read in one batch.
func (s *Server) treeKinds(files []treeFile) error {
	var unsettled []int
	var blobs []string
	for i := range files {
		k, ok := s.languages.PathKind(files[i].Path)
		if ok {
			files[i].Kind = k
			continue
		}
		unsettled = append(unsettled, i)
		blobs = append(blobs, files[i].Blob)
	}
	if len(unsettled) == 0 {
		return nil
	}
	slices.Sort(blobs)
	heads, err := s.store.Repo().BlobHeads(slices.Compact(blobs), 8000)
	if err != nil {
		return err
	}
	for _, i := range unsettled {
		files[i].Kind = s.languages.Kind(files[i].Path, heads[files[i].Blob])
	}
	return nil
}

// languagesList sends the language plugins loaded, and the problems found
// loading them.
func (s *Server) languagesList(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, http.StatusOK, s.languages.API())
}

type fileResponse struct {
	Path string  `json:"path"`
	Rev  string  `json:"rev"`
	Base *string `json:"base"`
	fileSide
	Old   *fileSide   `json:"old,omitempty"`
	Hunks []diff.Hunk `json:"hunks"`
}

// fileSide is a file at one revision: its blob, null when it is not
// there; its kind, when it is; and its text and breakdown, when it is
// neither binary nor an image.
type fileSide struct {
	Blob *string `json:"blob"`
	*sideKind
}

type sideKind struct {
	Kind   string `json:"kind"`
	Binary bool   `json:"binary"`
	*sideText
}

type sideText struct {
	Content   string        `json:"content"`
	Breakdown []store.Block `json:"breakdown"`
	// Docs is each breakdown block's documentation rendered by the
	// file's plugin, by block name.
	Docs map[string]string `json:"docs,omitempty"`
}

// binary reports whether the side is a binary file.
func (f fileSide) binary() bool { return f.sideKind != nil && f.Binary }

// file sends one file at a revision, and with a base, as it was there and
// the diff between them, each side with its documentation rendered by its
// plugin when the plugin renders it in the backend.
func (s *Server) file(w http.ResponseWriter, r *http.Request) error {
	rev, err := s.revision(r, "rev")
	if err != nil {
		return err
	}
	if rev == "" {
		return badRequest("'rev' is required")
	}
	base, err := s.revision(r, "base")
	if err != nil {
		return err
	}
	q := r.URL.Query()
	path := q.Get("path")
	if !safePath(path) {
		return badRequest("'path' is required")
	}
	oldPath := path
	if q.Has("old_path") {
		if oldPath = q.Get("old_path"); !safePath(oldPath) {
			return badRequest("'old_path' must be a path")
		}
	}

	repo := s.store.Repo()
	newBlob, err := repo.BlobID(rev, path)
	if err != nil {
		return err
	}
	res := fileResponse{Path: path, Rev: rev, Base: nonEmpty(base), Hunks: []diff.Hunk{}}
	if res.fileSide, err = s.side(path, newBlob); err != nil {
		return err
	}
	oldBlob := ""
	if base != "" {
		if oldBlob, err = repo.BlobID(base, oldPath); err != nil {
			return err
		}
		old, err := s.side(oldPath, oldBlob)
		if err != nil {
			return err
		}
		res.Old = &old
	}
	if newBlob == "" && oldBlob == "" {
		return notFound("No file '%s' at %s", path, rev)
	}
	s.renderDocs(r.Context(), &res.fileSide, path, rev)
	if res.Old != nil {
		s.renderDocs(r.Context(), res.Old, oldPath, base)
	}

	if res.Old != nil && oldBlob != newBlob && !res.binary() && !res.Old.binary() {
		from := oldPath
		if from == path {
			from = ""
		}
		text, err := repo.Diff(base, rev, path, from)
		if err != nil {
			return err
		}
		if res.Hunks, err = diff.Parse(lossy(text)); err != nil {
			return err
		}
	}
	return writeJSON(w, http.StatusOK, res)
}

func (s *Server) side(path, blob string) (fileSide, error) {
	if blob == "" {
		return fileSide{}, nil
	}
	data, err := s.store.Repo().Blob(blob)
	if err != nil {
		return fileSide{}, err
	}
	k := s.languages.Kind(path, data)
	side := fileSide{Blob: &blob, sideKind: &sideKind{Kind: k}}
	if k == kind.Image {
		return side, nil
	}
	if side.Binary = kind.IsBinary(data); side.Binary {
		return side, nil
	}
	breakdown, err := s.store.Breakdown(blob)
	if err != nil {
		return fileSide{}, err
	}
	side.sideText = &sideText{Content: lossy(data), Breakdown: breakdown}
	return side, nil
}

// renderDocs renders a file side's documentation with its plugin's render
// command (standards/PLUGINS.md, 6.1 to 6.4), in one run, each block's
// HTML as the command wrote it: the page sanitizes it. Rendered docs are
// optional: without a render command that can run here, or when its run
// fails, the side has none, and the log says why.
func (s *Server) renderDocs(ctx context.Context, side *fileSide, path, rev string) {
	if side.sideKind == nil || side.sideText == nil || side.Breakdown == nil {
		return
	}
	p := s.languages.Lookup(side.Kind)
	if p == nil || !p.RendersDocs() {
		return
	}
	blocks := docBlocks(side.Breakdown, side.Content)
	if len(blocks) == 0 {
		return
	}
	records, err := p.Render(ctx, path, rev, blocks)
	if err != nil {
		fmt.Fprintf(s.log, "review-helper serve: no docs for %s at %s: %v\n", path, rev, err)
		return
	}
	for i, rec := range records {
		name := blocks[i].Name
		switch rec.Status {
		case languages.RecordError:
			fmt.Fprintf(s.log, "review-helper serve: no docs for '%s' in %s at %s: %s\n", name, path, rev, lossy([]byte(rec.Text)))
		case languages.RecordOK:
			if side.Docs == nil {
				side.Docs = map[string]string{}
			}
			side.Docs[name] = lossy([]byte(rec.Text))
		}
	}
}

// docBlocks is the documentation of each block that has doc_lines: the
// lines they name, in order, joined by LF.
func docBlocks(blocks []store.Block, content string) []languages.DocBlock {
	lines := strings.Split(strings.TrimSuffix(content, "\n"), "\n")
	var docs []languages.DocBlock
	for _, b := range blocks {
		if b.DocLines == nil {
			continue
		}
		var text []string
		for _, r := range b.DocLines {
			for n := max(r[0], 1); n <= r[1] && n <= len(lines); n++ {
				text = append(text, lines[n-1])
			}
		}
		docs = append(docs, languages.DocBlock{Name: b.Name, Text: strings.Join(text, "\n")})
	}
	return docs
}

// content sends a file's raw bytes at a revision. Reviewed content is
// untrusted: no browser may run it on this origin.
func (s *Server) content(w http.ResponseWriter, r *http.Request) error {
	rev, rel := r.PathValue("rev"), r.PathValue("path")
	if !contentRev.MatchString(rev) || !safePath(rel) {
		return errNotFound
	}
	data, err := s.store.Repo().File(rev, rel)
	if err != nil {
		return err
	}
	if data == nil {
		return notFound("No such file at that commit")
	}
	ct := "text/plain; charset=utf-8"
	if ext := extension(rel); imageExts[ext] {
		ct = contentTypes[ext]
	} else if kind.IsBinary(data) {
		ct = "application/octet-stream"
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "sandbox")
	_, _ = w.Write(data)
	return nil
}

// revision is the revision a query parameter names, resolved; "" when it
// is not given.
func (s *Server) revision(r *http.Request, name string) (string, error) {
	rev := r.URL.Query().Get(name)
	if rev == "" {
		return "", nil
	}
	if rev[0] == '-' {
		return "", badRequest("'%s' must be a revision", name)
	}
	sha, err := s.store.Repo().Resolve(rev)
	if unknown := (*git.UnknownRevisionError)(nil); errors.As(err, &unknown) {
		return "", notFound("Unknown revision '%s'", rev)
	}
	return sha, err
}

func nonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// lossy decodes text as UTF-8, each malformed sequence replaced by one
// U+FFFD: a byte that starts a sequence, with the continuation bytes after
// it that its sequence would hold (whether cut short, too long a form, or
// no character), or a stray continuation byte.
func lossy(data []byte) string {
	if utf8.Valid(data) {
		return string(data)
	}
	var b bytes.Buffer
	b.Grow(len(data) + 16)
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r == utf8.RuneError && size <= 1 {
			size = malformed(data)
			b.WriteRune(utf8.RuneError)
		} else {
			b.Write(data[:size])
		}
		data = data[size:]
	}
	return b.String()
}

// malformed is the length of the malformed sequence data starts with.
func malformed(data []byte) int {
	want := 1
	switch lead := data[0]; {
	case lead >= 0xFC && lead <= 0xFD:
		want = 6
	case lead >= 0xF8:
		want = 5
	case lead >= 0xF0:
		want = 4
	case lead >= 0xE0:
		want = 3
	case lead >= 0xC0:
		want = 2
	}
	if data[0] >= 0xFE {
		want = 1
	}
	n := 1
	for n < want && n < len(data) && data[n] >= 0x80 && data[n] <= 0xBF {
		n++
	}
	return n
}
