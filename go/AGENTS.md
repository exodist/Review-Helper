# go/AGENTS.md

The Go backend: a second implementation of the standard in `standards/`,
built as one binary, `review-helper-go`, that embeds the page (`ux/`), the
agent skills (`skills/`) and the standards. Read the top-level `AGENTS.md`
first. Run every command below from `go/` unless it says otherwise.

---

## Layout

One package per real boundary, under `internal/`:

- `cmd/review-helper-go/`: the command; it only calls `cli.Run`.
- `internal/cli/`: the command line. `cli.go` dispatches (`help`,
  `COMMAND --help`, a first argument that is no command means `serve`) and
  holds back a command's output until it succeeds; `options.go` reads
  options into typed fields (`flag.Value`s); `commands.go` has `note`,
  `comment`, `unflag`, `check`, `skills` and `version`, one struct per
  command implementing the `command` interface; `serve.go` picks the port,
  listens, prints the URLs and serves until interrupted, shutting down
  through a context.
- `internal/store/`: a review's directory (`standards/FORMAT.md`).
  `format.go` has the typed shapes of every file, `store.go` finding a
  review, reading records and writing files (pretty-printed, sorted keys,
  renamed into place), `target.go` resolving `base` and `head`, `edit.go`
  anchors, line lists, comment edits, archiving, `unflag` and seen marks.
- `internal/check/`: `review-helper check`, the problems Perl's
  `Review::Helper::Check` reports, with its messages.
- `internal/server/`: the HTTP API (`standards/API.md`) on a
  `net/http.ServeMux` with method and path patterns: `access.go` the local
  access layer, `read.go` the read routes, `write.go` the POST routes,
  `kind.go` file kinds.
- `internal/diff/`: unified diff text to the hunks `GET /api/file` sends.
- `internal/pod/`: POD to the HTML `GET /api/file` sends as `docs`, safe
  to put in the page: no raw HTML from the file (`=begin html` is
  dropped), links reduced to their text, no ids. It renders what Perl's
  Pod::Simple::XHTML does for documentation excerpts, not all of POD.
- `internal/git/`: every git command and option the backend uses, as
  methods on a `Repo`. Nothing else runs git.
- `internal/version/`: the implementation's name and version, and the
  standard's.
- `internal/share/`: the embedded shared files, and `SkillsDir`, which
  writes the skills out for `skills path`. `go generate ./...` runs `gen`,
  which copies `ux/html`, `ux/css`, `ux/js` (with the vendored highlight.js
  and marked), `skills/` and `standards/` into `internal/share/files/`
  (gitignored): `go:embed` reads neither symlinks nor files outside the
  module (`RULINGS.md`, 2026-11-11 layout ruling). Run it before building,
  after any change to those files.
- `internal/testrepo/`: scratch git repositories and reviews for tests.

Add a package only where a real boundary shows up, and an interface only
when a second implementation exists.

---

## Conventions

- **Go, not Perl in Go.** The standards are the contract; the Perl backend
  (`perl/lib/`) shows behavior where they are silent. Write native Go.
  Owner, 2026-11-18: "If the results is basically forcing a perl shape
  into a go source then we are doing it wrong." In practice:
    - Typed structs with JSON tags for every JSON shape, optional fields
      as pointers or `omitempty`. The exceptions are deliberate: `check`
      reads fields as `json.RawMessage`, since its job is saying what in a
      file does not fit, and `store` rewrites a record through a map of
      `json.RawMessage` (`patch`) so an edit keeps fields other tools
      wrote.
    - Errors returned, wrapped with `%w`, in lower case; sentinel or typed
      errors where a caller branches on them (`store.ErrNotFound`,
      `store.ErrReply`, `git.UnknownRevisionError`). No panics for
      control flow.
    - Methods on types and interfaces rather than tables of closures;
      no option bags keyed by strings.
    - Table-driven tests.
- Dependencies: the standard library only. Nothing else without the owner.
- No commands, options, routes or fields beyond the standard; an extension
  would be named `x-go-...` (`standards/CLI.md`, "Extensions").
- Error messages keep Perl's text where the standard or Perl fixes it, in
  Go's lower case for the command line (`review-helper check: no review
  'x': ...`); the API's `{"error": ...}` messages are Perl's exactly.
- Records that do not parse into their types are left out of what the
  server sends, as are guide steps and breakdowns that do not; `check`
  reports them.
- `docs` (`standards/API.md`, `GET /api/file`) is sent as Perl sends it:
  for a Perl file with a breakdown, each block whose documentation is POD
  (its first line a command), rendered by `internal/pod`, `=cut` lines
  left out. The page renders Markdown and JSDoc itself.
- Windows is supported only through WSL: the `review-helper` command is a
  POSIX `sh` script that would not run a `.exe` (`PLANNED_TODO.md`, "More
  backends").

---

## Testing

    go generate ./... && go vet ./... && go test ./...
    go build -o bin/review-helper-go ./cmd/review-helper-go

then, from the repository root, the conformance checks against that binary:

    PATH="$PWD/go/bin:$PATH" REVIEW_HELPER_IMPL=go node --test conformance/cli/

and the page drive (`conformance/README.md`), served by this backend.
`make go-test` runs all but the page drive.

The conformance checks are the behavioral contract. Unit tests cover what
they cannot reach or pin precisely, each in the `_test.go` file of the code
it tests:

- `cli/cli_test.go`: option reading (anywhere, `--`, a lone `-`, values
  starting with `-`, repeatable and value-less options, UTF-8), help and
  usage, error messages and exit codes, the commands end to end, the port
  command, and the URLs `serve` prints.
- `store/store_test.go`: finding a review (by name, by directory, from a
  linked worktree), the target, record order and what is left out,
  written files' layout, `unflag` keeping unknown fields, comment edits,
  seen marks, breakdowns, anchors, line lists, reviewer file names, and
  the `Range` and `Time` types.
- `check/check_test.go`: every problem `check` reports, with its message,
  and line ranges.
- `server/server_test.go`: the access layer's Host check, token, cookie
  and POST checks, paths and static files, internal errors' details, file
  kinds, decoding text that is not UTF-8, and `docs` for Perl files only.
- `pod/pod_test.go`: headings, formatting codes, links, entities, lists,
  verbatim blocks, and no raw HTML.
- `diff/diff_test.go`: hunks, counts left out, "No newline" markers,
  stripped blank context lines, malformed diffs.
- `git/git_test.go`: reading `diff-tree --raw -z` output.

A behavior every backend must have, that conformance misses, is added to
`conformance/`.

Gates for every change: `gofmt -l .` prints nothing, `go vet ./...` is
clean, and the tests above pass.
