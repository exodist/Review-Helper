# go/AGENTS.md

The Go backend: a second implementation of the standard in `standards/`,
built as one binary, `review-helper-go`, that embeds the page (`ux/`), the
agent skills (`skills/`), the standards and the shipped language plugins
(`languages/`). Read the top-level `AGENTS.md`
first. Run every command below from `go/` unless it says otherwise.

---

## Layout

One package per real boundary, under `internal/`:

- `cmd/review-helper-go/`: the command; it only calls `cli.Run`.
- `internal/cli/`: the command line. `cli.go` dispatches (`help`,
  `COMMAND --help`, a first argument that is no command means `serve`) and
  holds back a command's output until it succeeds; `options.go` reads
  options into typed fields (`flag.Value`s); `commands.go` has `note`,
  `comment`, `unflag`, `check`, `unused-breakdowns`, `open-comments`,
  `skills`,
  `languages` (with `path`, `trust` and `choose`) and `version`, one
  struct per command implementing the `command` interface, and
  `repositorySet`, the trusted revision a command reads the repository
  set from; `serve.go` picks the port,
  listens, prints the URLs and serves until interrupted, shutting down
  through a context. It loads the language plugins once, at start (the
  repository set too, with `--repo-languages` and
  `--repo-languages-rev`), checks
  which render commands can run, gives the store and the server its log
  (standard error), and logs the plugins' load errors, conflicts, pending
  choices and render commands that cannot run, and the shared-mode
  warning.
- `internal/store/`: a review's directory (`standards/FORMAT.md`).
  `format.go` has the typed shapes of every file, `store.go` finding a
  review, reading records and writing files (pretty-printed, sorted keys,
  renamed into place), `target.go` resolving `base` and `head`, `edit.go`
  anchors (lines past a file's end refused), line lists, comment edits,
  archiving, `unflag`, seen marks and viewed files, `unused.go` the
  contents a review shows (`ShownContents`, which `check` counts too),
  the blobs it uses and whether it is broken (`UsedBlobs`), the
  breakdowns no review uses (`UnusedBreakdowns`) and pruning them
  (`Prune`: when `reviews/` is a worktree of its own, one not committed
  there is kept). `Store.Log`, when set,
  gets each file (or guide step) left out because it does not parse.
- `internal/check/`: `review-helper check`, the problems Perl's
  `Review::Helper::Check` reports, with its messages.
- `internal/server/`: the HTTP API (`standards/API.md`) on a
  `net/http.ServeMux` with method and path patterns: `access.go` the local
  access layer, `read.go` the read routes, `write.go` the POST routes;
  `docs` rendered by the file's plugin (`languages`), one run per file
  side, each block sent as the command wrote it (the page sanitizes it).
- `internal/diff/`: unified diff text to the hunks `GET /api/file` sends.
- `internal/kind/`: the core of a file's kind, whatever plugins are
  loaded: whether it is an image, and whether its content is binary;
  `check` counts only the contents that are text by these rules.
- `internal/languages/`: the language plugins (`standards/PLUGINS.md`).
  `plugin.go` reads and checks one plugin directory (its fields decoded
  one by one from `json.RawMessage`, since its job is saying what does not
  fit; `language.json` kept as written for `GET /api/languages`),
  `languages.go` loads the sets (`Source`: the shipped set from the
  embedded files, the user set from disk, its directories from
  `UserDirs`), combines them (a `combination` computed again until every
  dependency is loaded, then applied) and picks a
  file's kind, `repository.go` the repository set (`RepositorySet`: read
  from the trusted revision through `git`, hashed, written to the cache
  directory `review-helper-go/repository/<name>-<hash>` and read from
  there, data only unless `--repo-languages` and trusted), `trust.go` the
  trust record (`TrustRecord`: matching entries, adding them keeping the
  file's unknown fields, renamed into place), `hash.go` the content hash,
  `report.go` the listing `languages` prints and the body of
  `GET /api/languages`, `render.go` the render protocol (section 6):
  whether a command can run (6.3, checked once through a `sync.Once`) and
  `Plugin.Render`, one run over a file side's blocks, framed in and out,
  stopped at its timeout; `proc_unix.go` runs the command in a process
  group of its own so the whole group is stopped (`proc_other.go` is the
  fallback for systems plugins do not support).
- `internal/git/`: every git command and option the backend uses, as
  methods on a `Repo`. Nothing else runs git. `BlobHeads` reads the start
  of many contents in one `cat-file --batch`, for the `#!` lines
  `GET /api/tree` needs; `Roots` and `Tree` give the repository set its
  identity and its files with their modes; `Uncommitted` the files not
  committed as they are, for `unused-breakdowns`.
- `internal/version/`: the implementation's name and version, and the
  standard's.
- `internal/share/`: the embedded shared files, and `Dir`, which writes
  an embedded directory out to a cache directory named by its content: the
  skills for `skills path`, the shipped plugins for `languages path` and
  their render commands. `go:embed` keeps no file modes, so `gen` lists
  the executable files in `files/executables` and `Dir` writes those
  0755 (`Executable`), the rest 0644.
  `go generate ./...` runs `gen`, which copies `ux/html`, `ux/css`,
  `ux/js` (with the vendored highlight.js, marked and DOMPurify), `skills/`,
  `standards/` and `languages/` into `internal/share/files/`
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
  server sends, as are guide steps and breakdowns that do not (a guide
  that does not parse is no guide); the server's log names each, and
  `check` reports them.
- Rewriting a file (`unflag`, comment edits, archive and restore, seen
  marks) keeps every field this backend does not know.
- `docs` (`standards/API.md`, `GET /api/file`) is rendered only through
  a plugin's render command (`standards/PLUGINS.md` section 6): POD by
  the Perl plugin's `languages/perl/render`, the same command the Perl
  backend runs. No renderer is written in Go (owner, 2026-11-26: rendered
  docs are optional and may depend on the right tools being installed).
  Without a command that can run no `docs` is sent, and `serve` says so on
  standard error; a run that fails or passes its timeout is logged and
  sends none. A block's HTML is sent as the command wrote it: the backend
  parses and filters no HTML, and the page sanitizes it (`RULINGS.md`,
  "Rendered docs: the page sanitizes, and trusting a plugin is an
  informed choice"). The page renders Markdown and JSDoc itself.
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
  usage, error messages and exit codes, the commands end to end
  (`languages` with a user set and `REVIEW_HELPER_LANGUAGES`, and with a
  repository set: `trust`, `choose`, `path`), `--lines`
  past a file's end writing nothing, `check`'s count line,
  `unused-breakdowns` (what each review keeps, anchor paths included,
  broken reviews' warnings blocking `--delete` and `--dummy` and printing
  nothing, `--force`, `--dummy` alone and with each, and the
  not-committed guard with `reviews/` a repository of its own and none
  with it ignored in the main one), the port command, and the URLs
  `serve` prints.
- `store/store_test.go`: finding a review (by name, by directory, from a
  linked worktree), the target, record order and what is left out,
  written files' layout, every rewrite keeping unknown fields, `unflag`
  leaving archived threads as they are, comment edits, seen marks and
  viewed files, breakdowns, files left out and logged, anchors and lines
  past a file's end, line lists, reviewer file names, the blobs a review
  uses (records that do not fit their shapes, a broken review and why,
  the files anchors name),
  and the `Range` and `Time` types.
- `check/check_test.go`: every problem `check` reports, with its message,
  line ranges, a comment's block when its breakdown does not parse, and
  counting only text contents.
- `server/server_test.go`: the access layer's Host check, token, cookie
  and POST checks, marking a file content viewed, paths and static files,
  internal errors' details, decoding text that is not UTF-8, `docs`
  from the shipped Perl plugin on both sides and none for a plugin that
  does not render in the backend, `docs` from user plugins' render
  commands (sent as written, each side's own path and revision, an error
  record, a timeout logged), and kinds in the tree, `GET /api/languages` and
  `GET /languages/NAME/FILE`.
- `kind/kind_test.go`: images by extension, image extensions, and what is
  text.
- `languages/languages_test.go`: kinds from the shipped set (name,
  extension, longest extension, `#!` line, binary content, fallback),
  combining the sets (a user plugin replacing a shipped one and taking a
  claim, a claim shared in a set, a name twice in the user set, a refused
  dependency), every load error and problem with its message, the
  listing, `GET /api/languages`'s body, the files `GET /languages/NAME/FILE`
  sends, render availability, the user set's directory, and the shipped
  set free of conflicts. `languages/hash_test.go`: the content hash (a
  known value, order, modes) and an installed plugin's (from disk, from
  the embedded files). `languages/trust_test.go`: the record's place,
  reading it, matching trust and choices, and writing it keeping what it
  does not know. `languages/repository_test.go`: a repository plugin's
  runnable parts in each state of trust and opt-in, symbolic links and
  submodules, conflicts pending, chosen and asked again, and
  `UserDirs`. `languages/render_test.go`: the render protocol
  (the frames and environment a command gets, each record, every way a
  run fails, the timeout stopping the command's group) and the shipped
  Perl plugin's command through it (skipped without perl and
  MetaCPAN::Pod::HTML): headings, formatting codes, an item's list, links
  to modules, sections and the web, other links bare, no ids, no raw
  HTML, `=for highlighter`, blocks that are not POD.
- `share/share_test.go`: the shipped plugins written out with the render
  command executable.
- `diff/diff_test.go`: hunks, counts left out, "No newline" markers,
  stripped blank context lines, malformed diffs.
- `git/git_test.go`: reading `diff-tree --raw -z` output, the start of
  many contents read in one run (`BlobHeads`), root commits and trees,
  and the files not committed under a directory (`Uncommitted`).

A behavior every backend must have, that conformance misses, is added to
`conformance/`.

Gates for every change: `gofmt -l .` prints nothing, `go vet ./...` is
clean, and the tests above pass.
