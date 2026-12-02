// Package server serves one review over the HTTP API the page uses
// (standards/API.md), behind the local access layer, and serves the page
// itself from the embedded shared files.
package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/languages"
	"github.com/exodist/Review-Helper/go/internal/share"
	"github.com/exodist/Review-Helper/go/internal/store"
)

// Identity says whose review a server serves (GET /api/review).
type Identity struct {
	User     *string `json:"user"`
	Host     *string `json:"host"`
	Repo     string  `json:"repo"`
	Reviewer string  `json:"reviewer"`
}

// Config is what a server serves, and to whom.
type Config struct {
	Store    *store.Store
	Identity Identity // its Reviewer is recorded on what the server writes
	// Token, when set, admits clients other than loopback (the server
	// listens beyond it); Port names the cookie that carries it.
	Token string
	Port  int
	// AllowHosts are the host names, beyond loopback's, that requests
	// may address.
	AllowHosts []string
	// Languages are the language plugins files' kinds and documentation
	// come from; nil is the shipped set alone.
	Languages *languages.Languages
	// Log gets the details of internal errors.
	Log io.Writer
}

// Server serves one review.
type Server struct {
	store     *store.Store
	identity  Identity
	access    *access
	languages *languages.Languages
	log       io.Writer
}

// New makes a server for cfg.
func New(cfg Config) *Server {
	log := cfg.Log
	if log == nil {
		log = io.Discard
	}
	langs := cfg.Languages
	if langs == nil {
		langs = languages.LoadShipped()
	}
	return &Server{
		store:     cfg.Store,
		identity:  cfg.Identity,
		access:    newAccess(cfg.Token, cfg.Port, cfg.AllowHosts),
		languages: langs,
		log:       log,
	}
}

// Handler is the whole server: the access layer, then the routes.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /{$}", s.handle(s.page))
	mux.Handle("GET /static/{path...}", s.handle(s.static))
	mux.Handle("GET /api/review", s.handle(s.review))
	mux.Handle("GET /api/tree", s.handle(s.tree))
	mux.Handle("GET /api/file", s.handle(s.file))
	mux.Handle("GET /api/content/{rev}/{path...}", s.handle(s.content))
	mux.Handle("GET /api/languages", s.handle(s.languagesList))
	mux.Handle("GET /languages/{name}/{file...}", s.handle(s.languageFile))
	mux.Handle("POST /api/comment", s.handle(postOnly(s.addComment)))
	mux.Handle("POST /api/comment/{id}", s.handle(postOnly(s.editComment)))
	mux.Handle("POST /api/seen", s.handle(postOnly(s.setSeen)))
	mux.Handle("POST /api/archive", s.handle(postOnly(s.archive)))
	// Every other route, and a known one with another method, is unknown.
	mux.Handle("/", s.handle(func(http.ResponseWriter, *http.Request) error { return errNotFound }))
	return noCacheAPI(s.access.wrap(cleanPaths(mux)))
}

// noCacheAPI marks every response to an API path not to be reused unasked:
// a review's records and breakdowns change under the same URL. Set first,
// so the access layer's 401 and token 303 replace it with no-store.
func noCacheAPI(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}

// A handlerFunc answers a request, or returns the error to answer with.
type handlerFunc func(w http.ResponseWriter, r *http.Request) error

// apiError is an error with the status to answer with and a message for a
// person.
type apiError struct {
	status  int
	message string
}

func (e *apiError) Error() string { return e.message }

var errNotFound = &apiError{http.StatusNotFound, "Not found"}

func badRequest(format string, args ...any) error {
	return &apiError{http.StatusBadRequest, fmt.Sprintf(format, args...)}
}

func notFound(format string, args ...any) error {
	return &apiError{http.StatusNotFound, fmt.Sprintf(format, args...)}
}

// handle answers the error a handler returns. Any error but an apiError is
// internal: its details can name paths and internals, so only loopback
// clients see them, and the log always gets them.
func (s *Server) handle(h handlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := h(w, r)
		if err == nil {
			return
		}
		var ae *apiError
		if errors.As(err, &ae) {
			writeError(w, ae.status, ae.message)
			return
		}
		fmt.Fprintf(s.log, "review-helper serve: %s %s: %v\n", r.Method, r.URL.Path, err)
		if isLoopback(r) {
			writeError(w, http.StatusInternalServerError, "Internal error: "+err.Error())
		} else {
			writeError(w, http.StatusInternalServerError, "Internal error; the details are in the server output")
		}
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) error {
	var buf strings.Builder
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return fmt.Errorf("encode response: %w", err)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	// The status is sent: a write that fails, the client gone, leaves
	// nothing to answer.
	_, _ = io.WriteString(w, strings.TrimSuffix(buf.String(), "\n"))
	return nil
}

func writeError(w http.ResponseWriter, status int, message string) {
	_ = writeJSON(w, status, struct {
		Error string `json:"error"`
	}{message})
}

// safePath reports whether rel is a relative path with no empty, "." or
// ".." segment, and no NUL or backslash.
func safePath(rel string) bool {
	if rel == "" || strings.ContainsAny(rel, "\x00\\") {
		return false
	}
	for seg := range strings.SplitSeq(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	return true
}

// cleanPaths answers 404 for a path with an empty, "." or ".." segment,
// which the mux would otherwise redirect to its clean form; under /static/,
// /api/content/ and /languages/, where the rest names a file, it may not
// end in "/" either.
func cleanPaths(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		rel := strings.TrimSuffix(strings.TrimPrefix(p, "/"), "/")
		if after, ok := strings.CutPrefix(p, "/static/"); ok {
			rel = after
		} else if after, ok := strings.CutPrefix(p, "/api/content/"); ok {
			rel = after
		} else if after, ok := strings.CutPrefix(p, "/languages/"); ok {
			rel = after
		}
		if p != "/" && !safePath(rel) {
			writeError(w, http.StatusNotFound, "Not found")
			return
		}
		next.ServeHTTP(w, r)
	})
}

var contentTypes = map[string]string{
	"css":  "text/css; charset=utf-8",
	"gif":  "image/gif",
	"html": "text/html; charset=utf-8",
	"ico":  "image/x-icon",
	"jpeg": "image/jpeg",
	"jpg":  "image/jpeg",
	"js":   "text/javascript; charset=utf-8",
	"json": "application/json; charset=utf-8",
	"md":   "text/plain; charset=utf-8",
	"png":  "image/png",
	"svg":  "image/svg+xml",
	"txt":  "text/plain; charset=utf-8",
	"webp": "image/webp",
}

// imageExts are the extensions /api/content serves as images.
var imageExts = map[string]bool{"gif": true, "ico": true, "jpeg": true, "jpg": true, "png": true, "svg": true, "webp": true}

func extension(p string) string { return strings.ToLower(strings.TrimPrefix(path.Ext(p), ".")) }

func (s *Server) page(w http.ResponseWriter, r *http.Request) error {
	return sendShared(w, "ux/html/index.html")
}

// static serves the page's own assets only: ux/ also holds its tests and
// agent notes.
func (s *Server) static(w http.ResponseWriter, r *http.Request) error {
	rel := r.PathValue("path")
	dir, _, _ := strings.Cut(rel, "/")
	if !safePath(rel) || (dir != "css" && dir != "js" && dir != "html") {
		return errNotFound
	}
	return sendShared(w, "ux/"+rel)
}

func sendShared(w http.ResponseWriter, name string) error {
	b, err := fs.ReadFile(share.FS, name)
	if errors.Is(err, fs.ErrNotExist) || isDir(name) {
		return errNotFound
	}
	if err != nil {
		return fmt.Errorf("read %s: %w", name, err)
	}
	ct, ok := contentTypes[extension(name)]
	if !ok {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	_, _ = w.Write(b)
	return nil
}

// languageFile serves a loaded plugin's page module or grammar file, and
// nothing else of it.
func (s *Server) languageFile(w http.ResponseWriter, r *http.Request) error {
	file := r.PathValue("file")
	if !safePath(file) {
		return errNotFound
	}
	data, ct, ok := s.languages.StaticFile(r.PathValue("name"), file)
	if !ok {
		return errNotFound
	}
	w.Header().Set("Content-Type", ct)
	_, _ = w.Write(data)
	return nil
}

func isDir(name string) bool {
	st, err := fs.Stat(share.FS, name)
	return err == nil && st.IsDir()
}

// decodeBody decodes a POST body, which must be a JSON object (an empty
// body is an empty one), into v.
func decodeBody(r *http.Request, v any) error {
	data, err := io.ReadAll(http.MaxBytesReader(nil, r.Body, maxBody))
	if err != nil {
		return badRequest("The request body must be a JSON object")
	}
	if strings.TrimSpace(string(data)) == "" {
		data = []byte("{}")
	}
	if !json.Valid(data) || !strings.HasPrefix(strings.TrimSpace(string(data)), "{") {
		return badRequest("The request body must be a JSON object")
	}
	if err := json.Unmarshal(data, v); err != nil {
		var te *json.UnmarshalTypeError
		if errors.As(err, &te) && te.Field != "" {
			return badRequest("'%s' has the wrong type", te.Field)
		}
		return badRequest("The request body must be a JSON object")
	}
	return nil
}

const maxBody = 16 << 20

var (
	contentRev = regexp.MustCompile(`^[0-9A-Za-z]{4,64}$`)
	commentID  = regexp.MustCompile(`^[0-9A-Za-z._-]+$`)
)
