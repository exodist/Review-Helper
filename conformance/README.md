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
  line lists, and the options the standard does not allow.
- `comment`: comments on the review, on a note and on a file (lines, a
  block), replies, `explain`, the author from `--author` or the reviewer, and
  errors.
- `unflag`: a flag becomes a journal entry with `resolved`, the threads on
  it are archived by the reviewer or `--author` and counted, and a journal
  entry, an unknown note or a missing reason is refused.
- `check`: a review using every shape of the format passes with `ok`; the
  count of changed file contents without a breakdown; and one review per
  problem the format names (in `review.json`, notes, the discussion,
  `guide.json` and breakdowns) fails, with the problems on standard error.
- `serve`: the URL it prints; `GET /api/review`, `/api/tree`, `/api/file`
  and `/api/content`; the page and its assets; the local access layer's host
  check, JSON-only and same-origin POSTs; and `POST /api/comment`,
  `/api/comment/ID`, `/api/archive` and `/api/seen`, written as the page
  writes them.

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
so the caller's setup does not leak in. The `serve` checks serve a review on
loopback with `REVIEW_HELPER_REVIEWER` set, as the local access layer allows
([API.md](../standards/API.md), "The local access layer"); each server runs in
a process group of its own and is stopped with it. Each check has a time
limit. The checks test only what the standard states: when it leaves open
something a check needs, the standard is made precise, not the check fitted to
one backend.

## The page drive

`page-drive.mjs` opens the page (`ux/`) in headless Chrome against a running
server of the HTTP API ([API.md](../standards/API.md)) and checks its
interactions. It knows nothing about the backend: it takes the URL the server
printed.

    node conformance/page-drive.mjs [--topics] URL [screenshot-dir]

It prints TAP and exits non-zero when a check fails. Needs `node` and Chrome
or Chromium.

- `CHROME` names the browser binary (default `google-chrome-stable`).
- `REVIEW_HELPER_E2E_TIMEOUT` is the seconds the whole run may take before it
  fails itself (default 180).
- `AUTHOR_TESTING` set and not `0` adds a slow whole-page wheel-scroll check.
- `screenshot-dir`, when given, receives screenshots of the main states.

The drive writes to the review (it adds feedback and requests, marks flags
seen, and closes the review), so give it a fresh fixture each run.

## Fixtures

The drive expects one of two fixture reviews, each over its own throwaway
git repository:

- the history review (no option): two iterations over several commits, with
  sections, flags of both colors, journal entries, a guide, feedback from
  two reviewers, an image, a binary file and merges;
- the topics review (`--topics`): a squashed review of a small codebase split
  into the topics "Perl backend" and "Frontend".

The server must name its reviewer `Tess Tester <tess@example.com>`.

`fixtures.mjs` builds either one, and is the authoritative description of
their content:

    node conformance/fixtures.mjs [--topics] DIR

It makes a git repository in `DIR` (new or empty), builds and fills the
review with `bin/review-helper` (so `REVIEW_HELPER_IMPL` picks the backend,
as for the CLI checks), adds feedback through the HTTP API from short-lived
servers, then edits the review file with `node:sqlite`: a few rows the
format allows but no command or route writes, and adjustments to some the
API wrote (reviewer-less feedback, a seen mark). It prints the review file's
path. It does not serve the review: serve it with any backend, then drive
the page.

    node conformance/fixtures.mjs DIR
    review-helper serve FILE --reviewer 'Tess Tester <tess@example.com>'
    node conformance/page-drive.mjs URL

The builder needs node 22.13 or later, for `node:sqlite`. A fixture built
by one backend can be served by another, which checks that review files are
interchangeable. The page shows the repository's path in its header, so
build in a short directory, as a temporary one is, for the layout checks.
