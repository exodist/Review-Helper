package server

// The read routes: the review, a revision's tree, one file, and raw
// content.

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/exodist/Review-Helper/go/internal/diff"
	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/kind"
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
	repo := s.store.Repo()
	entries, err := repo.Files(rev)
	if err != nil {
		return err
	}
	files := make([]treeFile, 0, len(entries))
	for _, e := range entries {
		files = append(files, treeFile{Path: e.Path, Blob: e.ID})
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
			if c.Status == git.Deleted {
				files = append(files, treeFile{Path: c.Path, Status: git.Deleted})
			}
		}
	}
	slices.SortFunc(files, func(a, b treeFile) int { return cmp.Compare(a.Path, b.Path) })
	return writeJSON(w, http.StatusOK, treeResponse{Rev: rev, Base: nonEmpty(base), Files: files})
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
	// Docs is each breakdown block's POD rendered, by block name.
	Docs map[string]string `json:"docs,omitempty"`
	// pod is each block's POD, by block name, until it is rendered.
	pod map[string]string
}

// binary reports whether the side is a binary file.
func (f fileSide) binary() bool { return f.sideKind != nil && f.Binary }

// file sends one file at a revision, and with a base, as it was there and
// the diff between them. Of documentation it renders POD, when it can; the
// page renders Markdown and JSDoc itself.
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
	s.renderDocs(r.Context(), &res.fileSide, res.Old)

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
	if k == "perl" && breakdown != nil {
		side.pod = podDocs(breakdown, side.Content)
	}
	return side, nil
}

// docsTimeout bounds rendering one file's documentation.
const docsTimeout = 10 * time.Second

// renderDocs renders the POD of the sides given, in one run of the
// renderer. Documentation is optional: without a renderer, or when it
// fails, the sides have no docs, and the log says why it failed.
func (s *Server) renderDocs(ctx context.Context, sides ...*fileSide) {
	type doc struct {
		side *sideText
		name string
	}
	var docs []doc
	var pods []string
	for _, side := range sides {
		if side == nil || side.sideKind == nil || side.sideText == nil {
			continue
		}
		for _, name := range slices.Sorted(maps.Keys(side.pod)) {
			docs = append(docs, doc{side.sideText, name})
			pods = append(pods, side.pod[name])
		}
	}
	if s.pod == nil || len(pods) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, docsTimeout)
	defer cancel()
	html, err := s.pod.Render(ctx, pods)
	if err != nil {
		fmt.Fprintf(s.log, "review-helper serve: no docs sent: %v\n", err)
		return
	}
	for i, d := range docs {
		if d.side.Docs == nil {
			d.side.Docs = map[string]string{}
		}
		d.side.Docs[d.name] = html[i]
	}
}

var (
	podStart = regexp.MustCompile(`^=[a-zA-Z]`)
	podCut   = regexp.MustCompile(`^=cut\b`)
)

// podDocs is each block's documentation that is POD (its first line a
// command), =cut lines left out, by block name.
func podDocs(blocks []store.Block, content string) map[string]string {
	lines := strings.Split(strings.TrimSuffix(content, "\n"), "\n")
	docs := map[string]string{}
	for _, b := range blocks {
		var text []string
		for _, r := range b.DocLines {
			for n := max(r[0], 1); n <= r[1] && n <= len(lines); n++ {
				if !podCut.MatchString(lines[n-1]) {
					text = append(text, lines[n-1])
				}
			}
		}
		if len(text) > 0 && podStart.MatchString(text[0]) {
			docs[b.Name] = strings.Join(text, "\n")
		}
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
