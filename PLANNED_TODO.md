# Planned work

Features and changes the owner has asked for but deferred. Each entry says
when it is wanted. Remove an entry once it is built; git keeps the history.

## Language plugins: per-plugin fixture checks, and later work

Owner, 2026-11-27: the plugin specification is approved and built
(`standards/PLUGINS.md`, its status table). Not built yet:

- The rest of section 11's conformance checks: each plugin's `fixtures/`
  other than `render/` (`recognize.json`, `files/`, `page.json`,
  `links.json`), run generically for every plugin a backend loads.
- Section 13, possible later work the owner noted, not specified:
  claims settled by a file's content (C and C++ sharing `.h`), and a
  manifest naming a command per platform for a native Windows version.

## `git rh`

Owner, 2026-11-25: deferred until wanted. `git-review-helper` and `git-rh`
installed as symlinks to the `review-helper` dispatcher, so `git rh ...`
works; `review-helper` stays the name in the standard and the skills. Caveat:
`git rh --help` looks for a `git-rh` man page.

## Agent interaction in the browser

Owner, 2026-11-11: wanted before the first release (it missed 0.001). In
the agent-hosted setup this is the listening agent below: the agent that
launched the review answers questions asked on the page. Talking to an AI
from the page with no local agent (an AI API account) belongs to the
centrally hosted variant.

### Discuss with a listening agent

Owner, 2026-11-10, asked whether the agent that launched the review can
watch the file and answer in real time, with a "discuss" option next to
"request" so the human can ask about the section they are in and the agent
replies on the page. Owner: "I think we should do it, but only when an agent
launches the review helper so it can indicate it is listening, when a human
launches it with no agent the widget should not be present."

Evaluated shape, restated for reviews as files: the review's discussion
already holds threaded comments anchored to code; `review-helper watch
REVIEW` blocks until a new comment from a human and prints it with its
context (commit, path, block, code); the agent replies with `review-helper
comment` and watches again; the page polls (the server is single-threaded,
so no long-held connections). Open before building: how "an agent is
listening" is signalled, prompt-injection limits (loopback needs no token,
so any local user reaching the port could post), one listening agent per
review, and when the loop stops.

Owner, 2026-11-10: hold this until the current style and features are
finalized; walk its decisions then. Prepared first decision: how the page
knows an agent is listening (a launch flag, a heartbeat written by `watch`
and shown while fresh, or both; recommended: the heartbeat, with a note in
the thread when it goes stale). The rest: prompt-injection limits, one
listening agent per review, when the loop stops.

## A centrally hosted variant

Owner, 2026-11-11: a company or group deploys the app on a web server with
PostgreSQL or MySQL, real user accounts and security. People post their
reviews there, review them, and ask others to review. Reviews then need repo
and revision metadata so collaborators can find the code. Agent features on
the page need an AI API account there, since no local agent is attached. The
CLI and the skills can then support both the agent-hosted and the centrally
hosted setups. Access as a layer, and content fetches that need no
checkout, are already in `standards/API.md`.

## More backends

Owner, 2026-11-18: add Go and Node backends, each a full implementation of
the standard checked by `conformance/` (its fixture builder runs with any
backend). Go is built (`go/`); Node is next.

- **Node** (`review-helper-node`): runs where agent tools already have node,
  via `npx`; HTTP is built in, so it can ship with no dependencies, and can
  share code with the page.

A Python backend once someone wants one. A `.cmd` dispatcher if native
Windows users appear, with `.exe` names accepted for the Go backend: until
then Go supports Windows only through WSL.

## Extension points in the review format

Owner, 2026-11-10: "after the intiial work we are doing, we should look for
good extention points in the file, what other tables we may want to define,
columsn we may want/need to add, how extentions should have prefixed table
names, would it make sense for allowing other tools to write with custom
columns added to tables with a prefix? That should probably also mean moving
the table schema from the .pm file to share/schema.sql. Things like that."

The request predates reviews as files; in their terms it asks for files and
fields other tools may add. Starting points:

- `standards/CLI.md` and `standards/API.md` keep `x-<impl>-` commands and
  options and `/api/x-<impl>/` routes for implementations;
  `standards/FORMAT.md` does not yet say how an extension names its fields
  or files, or what readers do with ones they do not know.
- Candidate questions: prefixed fields in the core records vs. files of
  their own keyed by core ids; who may write what; how extensions version
  themselves; what records other tools would want (reviews by several
  agents, per-flag authorship, CI results, coverage, links to tickets).

## Test-run evidence per review state

Owner, 2026-11-10: "Future extension to track: test result urls or filenames
attached at point in time, proof of test runs at eaxh review phase."

Likely shape: a list of test runs (URL or file name, when, which head it ran
against, pass/fail), shown in the page beside the commits they ran on and
added through a CLI subcommand. Candidate for the first extension under the
extension design above.

## Collaborators (next, after `serve --listen` with its token)

Owner, 2026-11-10: a **Collaborate** widget at the top, shown to whoever is
on loopback (no token needed) or holds the launch token, opens a modal: name,
optional email, and "may add collaborators" (checked by default). It stores a
token for that person and gives a shareable link; the collaborator opens it
and works on the review with their own settings and seen marks. Owner agreed
the evaluation's defaults:

- Per collaborator: name, email, token hash (never the token), `can_invite`,
  invited_by, created, revoked; never shared with the review. The agreed
  home was a table in the review file; with reviews as files that may be
  pushed, where these are kept is open again.
- Identity per request: loopback or launch token = the owner; a
  collaborator's cookie = that collaborator (comment author, seen marks).
- Link flow as the launch token: token once in the URL, swapped for an
  HttpOnly SameSite=Lax cookie (Lax, as the launch token is, so a link
  clicked in a web app works), redirect to a clean URL.
- Collaborators can do everything except (unless `can_invite`) add
  collaborators. No expiry; revoke instead. The owner revokes anyone; an
  inviter revokes those they invited.
- Needs a fixed port (`--port` or the port command) for links to survive a
  restart. Plain HTTP: tokens are sniffable on the LAN; use HTTPS via a
  proxy or an SSH tunnel beyond a trusted network. Loopback is always the
  owner (local users are trusted, per the earlier ruling).

## Mechanical change groups (phase not decided)

Owner, 2026-11-12: a mechanical change (a rename, an import or version line)
often makes the same one or two line edit in many files. Stepping through a
hundred files of two lines each is a pain when they all hold the same
change. Agreed design, from before reviews became files and the page a
browser of the repository; where the agent's text for a group is kept, and
how a group shows in the tree, are open again:

- The backend finds the groups. It reduces each hunk to its `-` and `+`
  lines (no context, no line numbers); hunks the same in enough files form
  a group. A group holds only hunks the backend checked, so a change that
  is not mechanical cannot hide in one. Owner, 2026-11-12: backend only to
  start; agents may propose groups (still checked by the backend, as
  substitution groups below) only if real reviews show the backend misses
  too much.
- The agent writes each group's name, what and why, or declines it, which
  returns its hunks to normal review.
- The page shows a group first, before the files: the explanation, one diff
  that is right for every file apart from line numbers, and the list of
  files, with a way to see every file's real hunks.
- Grouped hunks leave the other diffs. A file changed only by grouped hunks
  is listed under its group; a file with other changes keeps its own
  changes, with a note naming the group.
- Flags, comments and guide steps can target a group, or one member's line.
- Later, if needed: substitution groups, where the agent states a rule
  (`from` to `to` on each line) and the backend checks every `-` line turns
  into its `+` line; hunks that do not fit go to normal review.

Open: how many files make a group (deferred) and when to build it. Touches
`standards/FORMAT.md` and `standards/API.md`, every backend, the page, the
`review-build` skill and the conformance checks.

## Side by side diffs that pair code with documentation

Owner, 2026-12-01: deferred, rare. In the side by side diff, git can pair
a removed code line with an added documentation line on one row. The row
goes to the documentation, so the code line is missing from its block, and
in the reverse case an old documentation line shows twice (in the code and
in the docs pane) with its id duplicated. Wanted when it is seen in a real
review.

## Telling the reviewer the branch moved

Owner, 2026-12-01: deferred. While a page is open, the agent may commit and
move the review's head. A banner could say so ("the branch moved, N
comments now on an earlier version") instead of the page changing on the
next redraw. The page never asks the server for changes today, so this
needs it to. Wanted if reviewers still lose track of comments now that
comments the view does not draw are listed under the file head.
