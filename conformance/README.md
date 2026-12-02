# Conformance

Checks that any backend of the standard (`standards/`) can run, whatever
language it is written in: the CLI checks and the page drive.

## The CLI checks

`cli/` checks the command line the skills rely on
([CLI.md](../standards/CLI.md)), the review files it reads and writes
([FORMAT.md](../standards/FORMAT.md)), and the HTTP API a served review
answers ([API.md](../standards/API.md)):

- `basics`: `version`, `--which`, `help`, `help COMMAND` and
  `COMMAND --help`, `skills path`, a review named by its name (from a
  subdirectory or a linked worktree) or by the path of its directory, and
  the errors for a review that does not exist or a directory outside any
  repository.
- `note`: journal entries and flags, each kind, the id printed and the file
  named by it, anchors at a revision or in the working tree (the blob stored),
  line lists, and the options the standard does not allow (lines past the
  end of the file among them).
- `comment`: comments on the review, on a note and on a file (lines, a
  block), replies, `explain`, the author from `--author` or the reviewer, and
  errors (an unknown `--parent` or `--note`, lines past the end of the
  file).
- `unflag`: a flag becomes a journal entry with `resolved`, the threads on
  it are archived by the reviewer or `--author` and counted in its exact
  output line, a thread already archived is left as it was and not counted,
  fields it does not know are kept, the files written are readable by all,
  and a journal entry, an unknown note or a missing reason is refused.
- `check`: a review using every shape of the format passes with `ok`; the
  exact line counting changed text file contents and those without a
  breakdown (binary files and images not counted); and one review per
  problem the format names (in `review.json`, notes, the discussion,
  `guide.json`, a reviewer's viewed files and breakdowns) fails, with the problems on standard error.
- `open-comments`: the open threads, oldest first, each with what it is on,
  the lines of its own blob, its body and its replies, and none resolved or
  archived; nothing printed when none is open.
- `unused-breakdowns`: the breakdowns no review uses listed, sorted,
  deleted with `--delete` and only reported with `--dummy` (other files
  left alone); the contents a review shows, its guide's files, the files
  its notes name and the blobs its notes, comments and viewed files name
  all used; when `reviews/` is a worktree of its own, a breakdown not
  committed there kept; a broken review (an unknown revision, no commits, a
  file that does not parse) warned about once by name, blocking deletion
  but for `--force`, which keeps the blobs it names.
- `languages`: the listing of the shipped set (each plugin, its title and
  claims, no conflicts), `languages path` (a shipped plugin's files, a user
  plugin's own directory, an unknown name refused), a user set replacing a
  shipped plugin whole and taking a shipped plugin's claim, a claim two
  user plugins share dropped from both, load errors (another format, a
  dependency not loaded) reported; every file's kind in `GET /api/tree` and
  `GET /api/file` (by name, extension, the longest extension, `#!` line
  through `env` and with a version, binary content, else `text`, an image),
  with the shipped set and with a user set, and `serve` reporting the
  problems on standard error; `GET /api/languages` (the plugins loaded,
  their kept claims and manifests, the problems); `GET /languages/NAME/FILE`
  (a page module, the shipped page modules as written, a grammar as JSON
  and a grammar module as JavaScript, and 404 for any other file, a
  plugin's `breakdowns.md` among them, a path with `..`, an unknown plugin
  or one not loaded); `languages path perl` giving the Perl plugin's
  `drafter` and `breakdowns.md`.
- `repository`: the repository set (`.review-helper/languages/`): its data
  parts used with no opt-in (kinds, a JSON grammar served, the manifest
  without the fields naming runnable parts, `data_only`); its runnable
  parts (page module, render command, `languages path`) loaded only with
  `--repo-languages` and a trust entry, from the trusted revision, not the
  reviewed branch or the working tree; trust lost when the plugin changes
  at the trusted revision; `--repo-languages-rev`; no repository set for a
  review with no base; a symbolic link or a submodule a load error;
  conflicts with installed plugins (by name and by a claim) pending, the
  installed plugins used and the server reporting it; `languages choose`
  recording each answer, honored, replaced, and pending again when either
  side changes; `languages trust` and `languages choose` refusing what
  does not fit and writing nothing, keeping what they do not know; the
  trust record's shape; each content hash as `PLUGINS.md` section 7.3.3
  computes it (so every backend prints the same); `serve` beyond loopback
  warning of runnable repository plugins; and `REVIEW_HELPER_LANGUAGES`
  adding directories to the user set.
- `docs`: rendered documentation through language plugins: each shipped
  plugin's `fixtures/render/` cases (the Perl plugin's), served as a file
  with that block, give the expected `docs` (compared as parsed
  fragments) when the plugin's render command can run here; a file's
  `docs` come from its plugin's render command, each side given its own
  path and revision; a render past its timeout gives no `docs` and is
  logged; a plugin's HTML, hostile markup included, is sent byte for byte
  as the plugin wrote it: no backend filters it, so every backend sends
  the same `docs`. Its plugins of a user set render with a script run by
  `node`.
- `serve`: the URL it prints; `GET /api/review`, `/api/tree` (with
  `scope=review` and `also` too, for a review with a base and one
  without), `/api/file` and `/api/content` (a directory is 404, an unsafe
  `old_path` 400); a broken review still loading (a `guide.json` or
  breakdown that does not parse served as none); links in a Perl file's
  `docs`, when the server sends them, only as the standard allows; the page and its assets; the
  local access layer's
  host check, JSON-only and same-origin POSTs; and `POST /api/comment`,
  `/api/comment/ID`, `/api/archive` and `/api/seen` (a note seen, a file
  content viewed by its blob), written as the page writes them, keeping
  fields the server does not know.

Each test builds scratch git repositories with plain `git`, writes the
review files an agent writes itself (`review.json`, breakdowns, and for
`check` every record), and runs only `bin/review-helper`, so the dispatcher
picks the implementation.

Put the implementation on `PATH` as `review-helper-<impl>`, then:

    REVIEW_HELPER_IMPL=<impl> node --test conformance/cli/

Needs node 18 or later and git 2.32 or later. `REVIEW_HELPER_IMPL` may be left
out when the implementation is the first the dispatcher finds. The checks run
git with a configuration of their own, in scratch directories outside any
repository, and clear the `REVIEW_HELPER_*` settings but `REVIEW_HELPER_IMPL`,
so the caller's setup does not leak in; `XDG_CONFIG_HOME` names an empty
directory of their own, so the caller's language plugins and trust record
stay out, unless a check sets up a user set or a trust record there, and
`XDG_CACHE_HOME` a scratch directory, where a backend writes out what it
caches. The `serve` checks serve a review on
loopback with `REVIEW_HELPER_REVIEWER` set, as the local access layer allows
([API.md](../standards/API.md), "The local access layer"); each server runs in
a process group of its own and is stopped with it. Each check has a time
limit. The checks test only what the standard states: when it leaves open
something a check needs, the standard is made precise, not the check fitted to
one backend. Where the standard lets backends differ (an error message's
wording, whitespace in the JSON written, how a value of the wrong JSON type
is read), the checks test neither way.

## The page drive

`page-drive.mjs` opens the page (`ux/`) in headless Chrome against a running
server of the HTTP API ([API.md](../standards/API.md)) serving the fixture
review, and checks its interactions. It knows nothing about the backend: it
takes the URL the server printed.

    node conformance/page-drive.mjs URL [screenshot-dir]

It prints TAP and exits non-zero when a check fails. Needs node 22 or later
(for its built-in `WebSocket`) and Chrome or Chromium.

- `CHROME` names the browser binary (default `google-chrome-stable`).
- `REVIEW_HELPER_E2E_TIMEOUT` is the seconds the whole run may take before it
  fails itself (default 180).
- `screenshot-dir`, when given, receives screenshots of the main states.

What it checks:

- the header: title, whose review, Play guide, Walk new and Walk all with
  their counts, the commits picker, the mode, order and layout switches;
- the summary: the commits, flags red then yellow, the discussion with
  replies, Archived (N) showing and hiding archived threads, the journal with
  an unflagged flag and its reason, and the comments on code;
- the tree: the review's files at first and at every visit, All repo
  showing every file and Review again, a file outside the review joining
  the tree when a link opens it and staying for the session, directories
  and files A–Z (a file above the directory of its
  name), changed first, colors for added, deleted, changed and renamed files,
  directories open when they hold a change and by hand, flag badges, and the
  shown file's blocks with their colors and badges;
- a file: File | Diff, each change's toggle, unified and side by side diffs,
  the change stepper's count and wrapping, and added, deleted, renamed (a
  renamed block too), image and binary files;
- documentation: docs panes before and after the code, their lines (tinted,
  with toggles, unified in a side by side diff) beside them rendered, one
  at a time on a narrow screen, deleted documentation starting closed,
  closing a bar, Expand docs and Collapse docs, Docs first, second and in
  place, the dot for a change, shared documentation, free-standing sections,
  the lines pointing to a block's docs, POD rendered by the server and JSDoc
  by the page, and links in rendered POD: to a module in the review (at a
  section's block too, by click or Enter), to one that is not (metacpan, in
  a new tab), to a section of the same file, to the web (a new tab, no
  opener), and to anything else (only text), each with the href of the
  view it opens; what changed marked in rendered documentation the change
  changed (an element added, one changed with its added words, its links
  still links, one removed shown on a click and hidden on Enter), in a
  block's pane and in a free-standing section, and nothing marked in
  documentation added whole or unchanged, in its lines or as is
  (rendered docs are optional:
  when the server sends no `docs` for the fixture's Perl module, the checks
  of rendered POD are skipped, `# SKIP` in the TAP), POD's `S<>` keeping
  its nowrap span; and the page sanitizing a plugin's hostile HTML (the
  fixture's user plugin `dirty`): nothing in it runs, scripts, frames,
  event handlers and `javascript:` actions gone, `javascript:` and `data:`
  links (in SVG too) only their text, a web link a new tab with no opener,
  a section link the view's own, ordinary formatting kept, and a code
  example only its `language-X` class (skipped when the server was not
  started with the fixture's configuration directory);
- flags: their color on lines, the icon, the panel and its Mark seen and
  Mark unseen, docs stepping aside, a comment on a flag;
- comments: a line number's box and its choice of line, change or block,
  Ask for an explanation, a comment on documentation and on the review,
  replies, resolve and reopen, closing a thread to its bar, archive and
  restore with Archived (N), and typed text kept;
- the guide (play, next, back, replay, speech toggle, exit, reload) and the
  flag walk (red first, seen marks on leaving, Mark seen by hand, Escape);
- links to views: the tree's files, blocks and Summary, docs pointers and
  the summary's places are links whose href loads their view (keeping the
  commits and mode), directories stay buttons, a plain click or Enter is
  followed in place with no new tab (the file shown still folds), and a
  middle, Ctrl, Cmd or Shift click is left to the browser;
- code links, from each plugin's page module: in Perl code, a module in
  the review a `use` names links to its file, one not in it to metacpan in
  a new tab, a class name in code to its file; pragmas, versions, comments
  and strings are not linked; the links keep the code's color, a plain
  click opens the file with no comment box, the line number still opens
  one; in JavaScript, a relative import links to its file (its extension
  found), a package to npm and a Node built-in to Node's documentation, in
  a new tab, and nothing else in the file; in TypeScript, through the
  JavaScript plugin's page module, an import links to its file and JSDoc
  renders; a file of a minimal plugin (CSS) is highlighted, with no links;
- one commit, a range and As is; the state in the URL fragment restored on
  load, back and forward;
- no runtime errors, no failed writes, no stray `null` or `undefined`.

The drive writes to the review (comments, replies, archive marks, seen
marks), so give it a fresh fixture each run.

## Fixtures

`fixtures.mjs` builds the fixture review the drive expects, and is the
authoritative description of its content. It makes a git repository in `DIR`
(new or empty) with plain `git`, then writes the review `fixture` as an agent
would, file by file ([FORMAT.md](../standards/FORMAT.md)), and prints its
directory. No backend is involved, so one fixture serves for any backend.
Given `CONFIG` (new or empty), it also makes it a configuration directory
holding the user plugin `dirty`, whose render command writes hostile HTML
for `docs/hostile.dirty`.

    node conformance/fixtures.mjs DIR [CONFIG]

The review covers two commits on a branch: a Perl module gaining a sub
(loading a module in the review, one not in it and a pragma, and naming a
module in a comment, a string and code), with
POD after `__END__` (documentation two subs share, and free-standing
sections, one with links of every kind, whose paragraphs the change adds
to, changes and removes), a Markdown file gaining a section,
a JavaScript file added (importing a TypeScript file of the review by a
relative specifier with no extension, an npm package and a Node
built-in, with JSDoc), added, deleted and renamed
files (a renamed sub too), an image and a binary file. Unchanged by it: the
TypeScript file (importing the JavaScript one back, with JSDoc) and a CSS
file, of a minimal plugin. Its notes are flags of
both colors (one already seen by the reviewer), a resolved flag and journal
entries; its discussion has replies and archived threads; it has a guide and
breakdowns for every content the drive opens.

Serve it with the reviewer named `Tess Tester <tess@example.com>`, and
`XDG_CONFIG_HOME` set to `CONFIG`, then drive the page with the URL the
server prints:

    node conformance/fixtures.mjs DIR CONFIG
    cd DIR && XDG_CONFIG_HOME=CONFIG REVIEW_HELPER_REVIEWER='Tess Tester <tess@example.com>' review-helper serve fixture
    node conformance/page-drive.mjs URL

The page shows the repository's path in its header, so build in a short
directory, as a temporary one is.
