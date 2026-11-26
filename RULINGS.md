# RULINGS.md

Decisions this project's owner has already made. A recorded ruling stands
until the owner changes it.

Read this file when a decision is in front of you, not for general context.
When new evidence — a bug report, a pull request, a user request, a changed
constraint — suggests a ruling needs revisiting, flag it for the owner rather
than acting against it. See `~/projects/Agents/AGENTS.md` under "Rulings".

Newest first. Each entry gives the date, what was ruled, and enough evidence
for the next reader to judge whether the situation has changed.

Only current rulings are kept. A new ruling replaces the one it changes, and
an amendment is folded into the ruling it amends; git keeps the history.

Only decisions that could be raised again belong here — contentious calls,
questions likely to recur, and rulings that may need revisiting when
circumstances change. Routine decisions nobody will ever question stay out;
see `~/projects/Agents/AGENTS.md` under "What earns a place in `RULINGS.md`".

---

## 2026-11-25 — Four skills; explanations on request

**Ruling (owner): the skills are `review-notes` (create the review when
work starts, record notes into it; also a second agent adding flags, which
absorbs `review-add-notes`), `review-build` (bring a review up to date:
breakdowns and anchors for new blobs, re-anchoring after a rewrite, the
target, the guide, `check`, the server), `review-project` (a guided tour of
a codebase at one commit) and `review-feedback` (reply in the discussion,
change code where asked, refresh the review).** `review-requests`,
`review-pr` and `review-publish` are dropped; the last two may return
together when PR reviews are wanted again, reworked for the new store.

Explanations are written on request, not up front: a reviewer who wants one
asks in the discussion, and the agent replies there when told to act on
feedback. The owner: "Instead of assuming we need such things up front that
can be handled by someone leaving feedback asking the agent to explain
things". A "request explanation" widget on a block or a highlighted change
may make asking quick; the reply typically covers what, why and how.
Owner, 2026-11-25: build that widget now, as a button that starts a
discussion comment asking for an explanation, and nothing more behind it;
keep the flag walker.

Owner, 2026-11-25: a note's text belongs to the agents. An agent may correct
its own note in place, delete its own duplicate, or recolor one with a
`reason`; once a note has comments or seen marks it is corrected, not
deleted, with a comment saying what changed. A second-opinion agent leaves
notes it did not write alone. Rules out a supersede field and notes that
can never change.

Rules out: debates and split requests, and explanations written for every
commit, file or block. Revisit if reviewers keep asking for the same
explanations everywhere.

## 2026-11-25 — Breakdowns: one flat level of named blocks

**Ruling (owner): a file gets a breakdown only when it has distinct parts a
human cares about: subs, methods and functions in code, top-level headings in
Markdown. A breakdown is one flat list of blocks, each
`{name, lines, first_line, doc_lines}`.** The owner: "We only need to
support 1 level of breakout for now".

- **Names.** A file defining one package, module or object names its blocks
  plainly (`method_a`). One defining several qualifies them in the
  language's own way, `Foo->method_a` in Perl, `Foo.method_a` where `.` is
  used, instead of a tree.
- **Not every line needs a block.** Code between subs and the like shows in
  the file and diff without a block. Global variables may have blocks, and a
  header (`package` and `use` lines) or a footer (`__END__`, `__DATA__`) may
  where the language suggests it.
- **Docs show once.** Documentation in a block's `doc_lines` shows only with
  that block; where it sits in the file (POD after `__END__`, say) the page
  shows `[... Docs for foo ...]`, which goes to the block.
- **The agent writes them; the tool has no parser** (owner, 2026-11-10:
  "identifying sections is the kind of thing an agent is good at"; brace,
  PPI and Markdown splitters were built and dropped, their corpus results
  in git history).
- A file with no breakdown simply has no navigation below it; `check` does
  not require one.

Owner, 2026-11-25: a renamed block names its old name in `renamed_from`, which
the agent writes; the tool detects no renames.
Owner, 2026-11-25, after a dogfood of 89 breakdowns and about 1,200 blocks:
drafters are language and project specific, so the tool ships none. The
`review-build` skill gives one small example (Perl, POD and Markdown) as
documentation, and the agent writes and keeps a drafter for the project in
`reviews/drafters/`, runs it, and corrects its output; `check` catches
offsets. Rules out a drafter command and drafters in the standard.

Owner, 2026-11-25: blocks may share `doc_lines` (one POD paragraph often
documents several subs); code lines are never shared, and a block's code
never overlaps another's docs. A block with `doc_lines` and no `lines` is a
free-standing docs section, which the page can move before or after the
code (docs first by default).

Rules out: nested packages or classes in the tree, a `package` field,
blocks covering every line, deleted units and `old_lines`. Revisit if one
level proves too flat for large multi-class files.

## 2026-11-25 — The revision is prototyped in Perl first

**Ruling (owner): the page and storage rework in `revision` is built in the
Perl backend first; the Go backend is brought into line only once the owner
accepts the final shape in Perl. The work is a prototyping session: the
documents are changed as it goes, and the owner tweaks the result after
seeing it.** Rules out a design pass ahead of code and keeping both backends
in step while the shape still moves. Revisit when the owner accepts the
shape.

## 2026-11-25 — No agent explanations

**Ruling (owner): the agent no longer writes what/why/how summaries for the
review, its commits, files or sections, nor a reading order.** After using
the tool, the owner found the flags with the journal, and the guided tour,
the valuable parts. Rules out the sheet items, storage and page panels for
those explanations. Revisit if reviewers miss them in the new page.

## 2026-11-25 — Rendered documentation: POD, Markdown, JSDoc

**Ruling (owner): documentation shows `rendered` for POD, Markdown and JSDoc;
any other format falls back to `raw`.** Revisit when another language's
documentation is wanted rendered.

## 2026-11-25 — A review is a directory of plain files

**Ruling (owner, after the complexity auditor's flags): a review is a named,
living directory of JSON files, not a SQLite file.** It holds:

- **Target** (`review.json`): a branch, a commit or a range, with a title
  and state. It changes as history does, and goes from a branch to a range
  when the branch is merged.
- **Notes** (`notes/<id>.json`): flags (a note with a color) and journal
  entries (none), each with a list of anchors `{path, blob, lines}`.
- **Discussion** (`discussion/<id>.json`): comments by people and agents; a
  reply is its own file naming its `parent`. An anchor is lines, a note, or
  the review.
- **Seen marks** (`seen/<reviewer>.json`) and the **guide** (`guide.json`).
- **Breakdowns**, shared by every review: `reviews/breakdowns/<blob>.json`,
  each block's name, package, lines and documentation lines for one file
  content.

`reviews/` sits at the root of the main checkout, shared by every worktree:
either gitignored, or a worktree of its own unrelated history when reviews
are to be tracked, pushed and pulled. Export and import is a tarball of a
review's directory and the breakdowns it uses.

- **Anchors key on the git blob**, the file's exact content, whose line
  numbers never move: every commit with that content shares the anchor and
  the breakdown, and a rewrite that keeps a file's content needs nothing.
- **One file per record**, so pushes and pulls do not conflict and history
  changes move no files.
- **The agent maintains anchors and breakdowns.** When a commit changes a
  flagged file, or history is rewritten, the agent adds the new anchor; for
  a new file content it copies the previous breakdown and adjusts it. The
  tool maps no lines through diffs (the auditor: that is the old
  carry-forward machinery under a new name).
- **Agents write the files directly** to the shapes the standard documents.
  `review-helper check <review>` validates a whole review (anchors fit their
  blob, first lines match, ids unique); the skills run it after writing.
  Other commands stay only where they do mechanical work (an id, the blob of
  a path at a commit).
- **A review starts with the work:** the agent creates it for its branch
  and writes notes into it directly; no separate journal, no placement step.
- File contents, diffs and images are still read live from the repository.

Rules out: the SQLite file and its schema, the fill sheet and `fill`,
iterations and carry-forward, pins, the registry, `prune` and
`review-cleanup`, the JSON export, and `format_version` checks, and any converter
from the old SQLite reviews (owner, 2026-11-25: an agent carries old flags
over by hand once, with `note --rev`, where they are wanted) (a version in
`review.json` may return when needed). Caveat: an anchor on a commit a
rewrite discarded is re-anchored by the agent from its last anchor and
snippet, while git still holds the old blob.

Revisit if agents re-anchor badly or slowly enough to want tool-side
mapping, or concurrent writers corrupt records.

## 2026-11-22 — The agent's notes open inline; tabs replace the list view

**Ruling (owner, after using the page): the main pane shows each commit or
topic with its files nested under it; the per-section list view is gone,
and the agent's notes on a file and its sections open inline, between the
lines of the code, when the reader asks for them.** The owner: "I think we
still need the left bar, with navigation for commit (or topic), files under
it, and sections (methods, etc) under that ... But I think the main pane
can use some work. I think each commit/topic, then nested under it each
file." On the notes: "Guide items at the file level are accessed by
clicking a new widget next to the method/sub/block the line where the sub
starts, or line 1 for things that apply to the entire file. These ...
expand as a new div/block above the line the sub/block is defined on ...
They are collapsed by default. ... I am just getting rid of the 'list' view
and moving the extra agent details from there to expandable/collapsable
sections between lines in the diff, file, and/or docs that can be opened
when a human wants them, closed by default. Similar to how flags are
flagged next to lines of code." Why: "The new view (list view) is
distracting and combersome, so we will ditch it."

- A commit's tabs are `details` (its message) and `notes` (the agent's
  what, why and how), plus `resolution` on a merge that resolved
  conflicts; a topic's notes are its one tab. Its files, or a merge's
  commits, show under whichever tab. A commit has no whole-commit diff.
- A file's tabs are `diff` (the default) and `source` (the whole file,
  highlighted), and `docs` once a backend renders a file's documentation.
  An added file has no `diff`; a deleted file has `diff` alone; a binary
  file or an image `source` alone (its picture, or that it is binary).
- Each section the commit changed whose note says something (the agent's
  `what`, a flag, feedback or a request) has a mark on the line it starts on
  (its code's first line, so `sub foo {`, not the POD above it; a deleted
  section's on its old first line, in the diff only). The mark opens the
  agent's notes in a block above that line, closed by default. The file's
  own notes show always on its card instead, under its head and above its
  flags: "The 'i notes' widget at the top of the file is not ideal now that
  I see it, that content can be always shown, and not in the file/diff,
  under the header, but above the flags in the file tile." Section feedback
  and requests live there. The section's documentation does not: "Docs do
  not need to be included in the new notes expansion like it did in the
  previous list tab, thats extra and unnecessary noise in the new layout."
  An empty note gets no mark: "Notes like this, essentially empty, need not
  be given a widget at all."
- For a section or file the commit adds whole, the agent's `what` says why
  it is needed and what uses it, not that it was added: "This looks like it
  is because it is new, so what changed is it was written. Instead it should
  get details of why it was needed, what uses it, etc."
- Feedback can be given and read on the `docs` tab, on the line of a
  heading or list item, shown at the end of its part of the documentation;
  feedback on code does not show there: "I also want to be able to add/view
  feedback in the documentation tab, the feedback can attach to the document
  section or rough line (may not be 1:1 match, just close enough). Only
  feedback to documentation lines show up, comments on regular code does not
  need to show on docs tab."
- In the diff, a section's first line the hunks leave out is put in before
  its changes, set apart: "can we inject the lines where the sub/block/
  method definition starts, so we always have a `sub foo {` ... `lines of
  diff`?"
- The tree keeps commit, file and section; a section node goes to the
  section's first line on its file's tab and leaves the note closed.
- The play guide and the commentary stay as they were.
- A flag opens the same way, inline, not in a popup: "The flags should
  also move to an expanding section like the 'i' widget does, instead of
  the popover/modal it uses now. That is a better interface, and good for
  consistency in line widget behavior." Its gutter icon opens its panel
  in a row above its first shown line, under any notes open there; a
  card's or the summary's flag line opens it under the line. Panels start
  closed; which are open the page holds, not the URL. A flag is open in one
  place at a time, the last opened, so what is typed in it has one home; a
  link opens it where it lands, and it stays open as one opened by hand
  does.
- The flag walk keeps its bar, counts and order, and each step opens its
  flag's panel where it lands: "Yes, open during walking." Moving off the
  flag closes the panel the step opened, not one the reader had open or
  opened or closed by hand. A step reached by the browser's Back or Forward
  opens its panel too. The panel replaces the walk's callout, which
  only repeated the flag's sentence.
- `docs` shows only when the backend renders the file's documentation
  (Go renders none, so has no `docs` tab): all of it, "the docs tab should
  show all docs, and highlight sections that were added or modified,
  deleted sections do not need to show up". It is one rendered block per
  section in file order, a block per file with no sections; flags, change
  tints and note marks mark whole blocks ("blocks are fine"). The API
  sends it as `docs` on `GET /api/file`, which replaced each section's
  `doc_html`.
- The section diff (`GET /api/diff/ID?section=`) is removed from the
  standard and both backends, as nothing uses it any more; that raised the
  standard to version 2.

This replaces "A file's list, diff and file are tabs" and "A commit's list
and diff are tabs", and takes sections out of "The page renders one
recursive node". Built on a branch, merged only if the owner likes the
result.

Revisit if: readers miss reading a file's sections one after another
without the code around them.

## 2026-11-18 — A repository's own git settings reach its diffs

**Ruling (owner): git calls ignore global and system config, but a
repository's own `.git/config` still applies. A setting is pinned with a
flag on the call that needs it only when it breaks Review-Helper's
output.** Rules out overriding repository config centrally for every git
call.

Evidence: of the diff settings tried, only `log.showSignature` broke
anything (fixed with `--no-show-signature`). `diff.suppressBlankEmpty` is
already handled by the parser, `core.quotePath` changes only header lines
the parser skips, and `diff.relative` and `diff.orderFile` have no
visible effect. The rest give people the diffs they configured.

## 2026-11-18 — No NJH smoker guard; native Windows perl is unsupported

**Ruling (owner): `Makefile.PL` stops only on a perl that cannot fork
(native Windows perl), so those testers report NA; Cygwin's perl stays
supported. It carries no NJH smoker guard, although the shared packaging
audit expects one beside a configure-time header.** Rules out adding the
guard as an audit fix.

Evidence: the git runner forks, and the 0.001 reports from native Windows
all failed. The NJH smokers' broken results date from years ago and may be
fixed. Revisit native Windows if users ask for it (the work: a git runner
without fork, path handling, the `sh` dispatcher); add the NJH guard back if
those smokers send broken reports again.

## 2026-11-12 — `AI_DOCS` holds only documents for upcoming development

**Ruling (owner): `AI_DOCS/` keeps only working documents an agent needs for
development still to come. Review transcripts, review-cycle records, plans of
built work, decision walks and other history do not go there.** Its
`README.md` says so. Rules out keeping history in `AI_DOCS/` for context:
git keeps it, and `RULINGS.md` and `PLANNED_TODO.md` hold what is current.

Evidence: before sharing the repository, the owner found none of the
documents there were needed for new development. Revisit if agents keep
rediscovering context that a kept document would have given them.

## 2026-11-12 — The agent starts the review server

**Ruling (owner, option A): after building or changing a review
(`review-build`, `review-project`, `review-pr`, `review-feedback`,
`review-requests`), the agent runs `review-helper serve FILE` in the
background and gives the user the link it prints. When the user wants to
share with others on the network, it serves with `--listen 0.0.0.0` and gives
the token link. It reuses a server it started for that review in the
session while that still runs (it keeps the URL it printed), and stops the
server when the review is closed or when the user asks.** Rules out telling
the user to run the command, and tooling to find or manage running servers:
the agent keeps track of the process it started.

Evidence: the README review found the README promised the agent would start
the server while every skill told the user to run it. Revisit if users want
to start servers themselves by default, or agents lose track of the servers
they started.

## 2026-11-12 — When the standard's version changes

**Ruling (owner): the standard's version stays 1 and may change freely until
the first release. After it, an optional addition (a route, a response
field, a command, an option) does not change it; removing, renaming or
changing anything required raises it; and raising the review file's
`format_version` raises it too.** `standards/CLI.md`, "The standard's
version", states it for implementers. Rules out raising the version for
every addition, and a version per part of the standard.

Evidence: the phase-3 review found the standard said where its version is
reported but not when it changes, so an implementer could not tell what
"implements standard 1" promises. Revisit if implementers need to tell
optional additions apart (a minor version).

## 2026-11-11 — The repository is a standard, a page and skills; Perl is one backend

**Ruling (owner): the page and the review database are the main value, and
some people will not want to run Perl. The top level is language-neutral:
`standards/` (`FORMAT.md`, `review.sql`, `API.md`, `CLI.md`), `ux/` (the
page and its unit tests), `skills/`, `conformance/` (checks any backend
runs) and `perl/` (the first backend and the CPAN distribution). Each part
has its own agent instructions.** Packaging: the Perl distribution builds
from `perl/`; `perl/share/` holds committed symlinks to `ux/`, `skills/` and
`standards/`, and `[GatherDir]` with `follow_symlinks = 1` ships the real
files, so a checkout runs with no extra lookup logic.

Owner, 2026-11-18: a backend whose tools cannot follow symlinks copies the
shared files at build time instead. Go's `go:embed` refuses symlinks, so a
Go generator (`go generate`) copies `ux/`, `skills/` and `standards/` into a
gitignored directory under `go/`; the copies are never committed, and
`go install ...@latest` does not work (its install guide says so). A root
`Makefile` gives every backend the same targets (`make go`, `go-build`,
`go-test`, `go-install`, `perl-test`, `perl-install`, ...), each calling that
language's own tools; it copies none of the shared files itself, but an
install target installs the `review-helper` command beside its backend, as
`dzil install` does for Perl. A root `INSTALL.md` covers
what all backends share and points to each backend's `INSTALL.md`. The root
holds nothing language-specific beyond the `Makefile` and `INSTALL.md`.

The standard has a required core and room to extend: `CLI.md` lists the
commands, options and output the skills rely on, `API.md` the routes and
JSON the page relies on, with access as a layer (a token is one kind) and
content fetches that need no checkout, so a hosted variant can follow.
Implementations may add their own; the standard never uses commands or
options starting `x-<impl>-` or routes under `/api/x-<impl>/`, and anything
else an implementation adds may collide with a later version. The standard
is versioned as a whole; `review-helper version` and `standard_version` in
`GET /api/review` report it.

Rules out: committed copies of the shared files in a backend, hard links
or hooks to keep copies in step, lookup logic to find them from a checkout,
and a `go.mod` at the repository root. Revisit if a platform the
distribution must install on cannot hold symlinks in a checkout, if
`go install` from the module proxy is wanted, or if the standard's parts
need versions of their own.

## 2026-11-11 — One `review-helper` command dispatches to implementations

**Ruling (owner): `review-helper` is a short POSIX `sh` dispatcher at
`bin/review-helper`, symlinked into `perl/scripts/` so the Perl distribution
installs it. Implementations are executables named `review-helper-<impl>` on
`PATH`; `REVIEW_HELPER_IMPL` picks one, else the first found walking
`PATH` in order runs. `review-helper --which` lists every implementation
found, marks the chosen one, and prints the versions it reports.** The Perl
command is `review-helper-perl`. A fixed order of implementation names
would have named implementations nobody has written; the order of `PATH` is
the user's own choice.

Rules out: a dispatcher in any one backend's language, a configuration
file for choosing, and a fixed preference order of implementations. Skills
keep one command name whatever is installed.
Revisit if Windows users appear (a `.cmd` dispatcher, `PLANNED_TODO.md`).

## 2026-11-11 — `Changes` starts after the first release

**Ruling (owner, phase-2 review): `Changes` holds a single "Initial release"
entry until the first release; entries are added only after it.** `Changes`
is for people upgrading between releases, and changes made before the first
one mean nothing to them. Revisit at the first release.

## 2026-11-11 — The page renders one recursive node

**Ruling (owner): every level of the page (topic or commit, merge, file,
whole-file view) renders through one node: closed, an outlined
row; open, a card with a title head and a left line; one path to open,
close, hold the clicked head and stick heads; each level plugs in only its
color and content.** A merge lists its commits as rows that expand in place,
as a commit lists its files. This rules out per-level renderers with their
own row, head or hold logic, and the drill-down that folded a merge into a
label to show one commit.

Evidence: the owner found a merge's commits did not look openable, a
commit's title was larger than its merge's, merges and commits shared a
color, collapsed section rows were not outlined, and opening a commit in a
merge made the page jump and hid the merge's other commits. Revisit if a
level needs a presentation the shared node cannot give it.

## 2026-11-11 — Flags are yellow or red; every other note is the journal

**Ruling (owner, flag rework after the phase-2 review): a flag is the agent
asking for the reviewer's judgment. It is yellow, "a reviewer may object"
(a decision, a deviation, a problem solved in a way that may not be
accepted), or red, "this is probably a problem" (unsolved; nothing solved is
red). Every other note is a journal entry. A resolved flag becomes a
journal entry.** It rules out severity levels and reviewers clearing flags
for each other. The owner's answers:

- **Colors.** Only the agent sets a color, and recolors a flag with a reason
  for the last change; no history. A yellow flag turned red is unseen for
  everyone again.
- **Unflagging** (owner, 2026-11-25, replacing "no unflag"): when a flag's
  problem is fixed or the reviewer settled it, the agent unflags it with
  `review-helper unflag`, which drops its color, records the reason and
  time (`resolved`), and archives its comment threads; it then shows in the
  journal. Only agents unflag. A thread is archived by an `archived` mark on
  its first comment, not by moving files: anyone may archive or restore one
  from the page, and archived threads are hidden until asked for.
- **Journal entries.** `review-helper note` records one by default;
  `--flag yellow` or `--flag red` records a flag. `build` and `iterate` copy
  the entries into that iteration's journal with their path and unit: no
  sheet item, no placement, no lines. An entry belongs to the iteration it
  was taken into (not carried), takes no comments, has no badge and is not
  walked. The page lists them in a Journal section at the very end, a
  bullet each that opens its details, labelled as things the agent noted
  that probably need no attention; a click on its path goes to the file.
- **Badges** count yellow and red flags, colored by the worst. **Walk new**
  and **Walk all** differ only by seen and unseen; the summary groups flags
  by color, each group with its own pair.
- **Carry:** a flag whose code changed is kept, recolored (with a reason)
  or retired.
- **Kept:** seen per reviewer, comments on flags, the kind label.
- **The speech stop button** is a black square everywhere, not the stop
  character, which phones draw as a yellow or orange emoji.
- **The sweep** (owner, option C after the review): `build` and `iterate`
  take every journal entry in the worktree's journal, by design, even one
  recorded for other work; no filter by path and no switch to skip them.
  review-pr and review-project ask before building when the user may have
  recorded notes in the worktree for other work.
  Revisit if entries from unrelated work turn up in reviews.

Also ruled for flags (owner and review rounds):

- **Seen** is set when the walker moves past a flag (the last one when the
  walk is left), moving back included; on clicking a flag or a link to it
  (the walker's own jumps do not count); and on commenting, by the server
  as part of adding the feedback. The flag panel's toggle clears it. A mark the
  reader sets by hand while the walk shows a flag holds for the rest of
  the walk.
- **Comments:** a flag is a feedback target, by its note id. Flag feedback
  keeps the flag's commit and path (and topic for a whole-commit flag) and
  its sentence (`flag_sentence`), so a retire turns it into `file` or
  `commit` feedback that still reads "was on flag: <sentence>".
- **Carry:** unchanged code (moved lines, a renamed file) carries a flag
  with its seen marks and comments. Changed code makes it pending, without
  seen marks, on the span of its lines the diff kept (the whole file when
  none); the agent cannot place it again, so when it fits no lines it is
  retired and a new note recorded. `sheet --all` lists every flag, so an
  agent answering a comment can recolor or retire one whose code did not
  change.
- **Icons:** no number on or beside a flag icon (it would read as a count);
  what the color means is in the hover title and the flag's panel. No dark tokens
  yet: the page has no dark theme.

Implementer's calls, pending the owner:

- **Storage: a `journal_entry` table**, not flag rows with a kind. Entries
  have no commit, lines, seen marks, comments or carry; in `flag` they would
  need a nullable `commit_id` and a kind filter in every flag query (badges,
  walks, seen marks, carry, export).
- **Names:** columns `color` and `color_reason`, the sheet decision
  `recolor`, and the journal note field `flag`, as the `--flag` option;
  American spelling, as the code and documents use.
- **Skills:** review-pr records its notes before building, as
  review-project does, so the build takes their entries; review-add-notes,
  which adds no iteration, records flags only. A fix round's findings are
  journal entries unless the fix changes behavior a reviewer should check.
- **An entry's link** goes to the file in the last entry of the iteration
  that changed its path, on its default tab; an entry on a file the
  iteration did not change names it without a link. A closed entry drops
  its details, so a reading of it pauses as a collapsed card's does. An
  entry's path stays required, as every note's.
- **The header has no flag menu**: with no minimum severity and no "show
  unflagged" it had nothing left. A color group's walk is `w=fr`, `w=ay`
  and so on in the URL.

Revisit if: reviewers ask for a level between yellow and red, or a way to
clear a flag for later reviewers.

## 2026-11-11 — Seen flags always show

**Ruling (owner, final phase-2 walk F5, option C): there is no "show seen"
setting. Seen flags always show, marked with an eye; Walk new skips them and
Walk all includes them. Badges count flags seen or not.** It rules out
hiding a flag because you have seen it.

Evidence: with Walk new and Walk all, the toggle was a third way to say
which flags to walk, and Walk all with it off was a walk of unseen flags
again. The eye already shows what you have seen. Revisit if reviewers of
large reviews ask to hide what they have seen.

## 2026-11-11 — The header wraps rather than cut the identity

**Ruling (owner, final phase-2 walk F4, option A): when the header does
not fit on one line, the controls move to a second line under the
identity and title; on a wide screen it stays one line.** The walk pair
is normal size, and the page under the header follows its real height.
This rules out cutting the identity short to keep the header one line, and
shrinking controls to make room.

Evidence: with Walk new and Walk all in it, a one-line header cut the
identity to a few characters at 1280 pixels. Revisit if the controls alone
need more than one line at desktop width.

## 2026-11-11 — Flag walks start as Walk new or Walk all

**Ruling (owner, dogfood6 item 7, option A): a flag walk starts from one of
two buttons, "Walk new (N)" and "Walk all (M)", in the header and on each
color group in the summary.** Walk new walks the flags not seen yet, from
the first of them (so starting it again resumes); it is disabled when none
is unseen. Walk all walks every flag, seen ones too, from the first. The
mode stays in the URL (`w=f` new, `w=a` all). This rules out a mode switch
inside a running walk, such as a "skip seen" checkbox.

Evidence: dogfood6 review; a single Walk flags button with a "skip seen"
checkbox hid which walk was running and whether starting again would
resume.

## 2026-11-11 — The guide has next and previous topic

**Ruling (owner, dogfood6 item 1): the guide bar has "next topic" and
"previous topic" ("commit" in a review not split into topics).** Next goes
to the first later step whose group differs from the current step's;
previous to the first step of the run of steps before the current step's
run. A step's group is the entry its target is on (file, section, diff and
view steps: the commit and the path's topic; a flag step: the flag's);
summary steps have none and are passed over. Each hides when there is
nowhere to go. Flag steps passed over are not marked seen. This rules out
grouping by position (a guide may come back to a topic; that visit is a run
of its own).

Evidence: guides that dwell on one topic or jump around had no quick way
past it. Revisit if guides gain explicit chapters.

## 2026-11-11 — A flag's panel keeps what is typed

**Ruling (owner, dogfood6 item 11, a bug, made of the popup the panel
replaced): no panel action or redraw (the seen toggle, closing and
reopening) discards an unsent comment; drafts stay until sent or cleared by
hand.** This rules out clearing the box on a redraw. A flag is open in one
place at a time, so a draft has one box. Drafts (and comment edits left
open) live in the page, so a reload still loses them.

Evidence: a redraw of the flag's popup, as it then was, erased a typed
comment.

## 2026-11-11 — `feedback --publish` builds each comment

**Ruling (owner, dogfood6 item 17): `review-helper feedback FILE --publish`
prints, per item to post, the exact final text (location prefix included),
the line comment anchor when one fits, else null, and the general comment to
fall back on. The prefix table lives in code; review-publish passes the text
verbatim.** The line-fit check is in code, decided from the review file alone
(its latest iteration stands for the request), so a line in a file a later
commit changed is never posted at stale line numbers. This is the one forge
concern the tool keeps (see "Forge access is the agent's").

Rules out: prefix tables and line-fit checks in the skill, and git or forge
queries in the check.

Evidence: owner item 17 of the dogfood6 audit walk; the phase-2 docs review
found that with the check in the skill gone a line in a file changed later
in the request would post at stale lines. Revisit if the review's latest
iteration often lags the request, so that anchors miss.

## 2026-11-11 — Repository access goes through a VCS role

**Ruling (owner, D4 and D4b): `Review::Helper::VCS` is a Role::Tiny role
(its `requires` is the interface) and `Review::Helper::VCS::Git` is the one
implementation, holding every git specific: commands and options, ref names
under `refs/review-helper/`, the git directory and `--git-path`, pathspec
magic, patch ids, remerge diffs and `user.name`/`user.email`. Every other
module asks the VCS object for concepts and builds no git string.
`Review::Helper::VCS->detect($path)` returns the implementation and is where
another VCS would be added.**

The neutral names the role and the format use (revision, empty revision,
path spec, pin, change id) are defined in `standards/FORMAT.md`. Keys named
`commit` stay: they name the commit, by its revision id. The skills keep
their git commands, since the agent drives its own VCS. Objects keep their
`repo` attribute.

Rules out: git commands, ref names or git paths outside
`Review::Helper::VCS::Git`, and a plugin or configuration mechanism for VCS
choice before a second implementation exists.

Evidence: dogfood6 review #5 (owner): "don't bake in git-only; make a
source-control role, implement Git as one implementation, obvious way to add
others later; rename/restructure now." Revisit when a second VCS is added
(detection order, and whether the interface fits it).

## 2026-11-11 — The standard is Markdown

**Ruling (owner, D3): the Review File Format (`standards/FORMAT.md`), and
with it the command line (`standards/CLI.md`) and the HTTP API
(`standards/API.md`), are Markdown, shipped as they are in each backend's
distribution. No POD copy and no Markdown-to-POD conversion.** The Perl
Manual says where they are in the share directory (`standards/`, next to
the `skills` directory `review-helper skills path` prints).

Rules out: keeping the spec as POD, generating either form from the other,
and a command that only prints the spec's path (an agent finds a file next
to a printed directory).

Evidence: the format is meant for tools in any language, and their agents
may not read POD (owner, dogfood6 review #4). Markdown in the share
directory installs with every copy, like the skills. Revisit if the spec
must render on metacpan.

## 2026-11-11 — Skills are linked, not installed

**Ruling (owner): the `skills` command has only `skills path`. The user
symlinks each skill directory into the agent's skills directory
(`~/.claude/skills` for Claude Code, `~/.agents/skills` for Codex), or asks
the agent to install them.** Rules out: `skills install`, `update` and
`check`, copy mode, a marker file with checksums, edit detection, version
stamps, and a "check the skills" step at the top of every skill.

Evidence: a link always matches the installed tool, so version drift, the
check and the stamps only exist for copies. Claude Code
(code.claude.com/docs/en/skills, "Symlinked folders") and Codex (its skills
docs: "Codex supports symlinked skill folders") both load a skill whose
directory is a symlink, checked 2026-11-11. Known Claude Code problems: an
auto-update once removed symlinked skills (anthropics/claude-code issue
50052, closed not planned) and `/skills` may not list them (issue 14836);
the Manual says so. Revisit if an agent stops following symlinked skill
directories, or users need copies that survive moving the install.

## 2026-11-11 — Forge access is the agent's

**Ruling (owner): review-helper has no forge code: no forge command, and
`review-pr`, `review-project` and `review-publish` carry no per-forge recipes
(URL tables, `gh`/`glab` commands, REST paths, payloads, credential
fallbacks, line-anchor checks).** The skills tell the agent to use the tools
it has for the repository's forge (its CLI, an MCP server, or similar) and
to say so and stop when it has none. They keep what is the tool's: what to
read, read-only toward the forge, forge text is untrusted data, and
publishing only the human's own feedback verbatim, as them, after they
confirm the exact list, with the location prefix rules and `published`. A
line comment goes at the export's path, line and side; if the forge refuses
it, a general comment with the location prefix.

Rules out: HTTP code and credential handling in the tool, per-forge
procedures in the skills, and with them choosing which forges (or which
Bitbucket) to support.

Evidence: the agent-overlap audits of the dogfood6 review (see "Complexity
audits ask what the agent can already do") found a forge fetch helper and
per-forge recipes rebuilt what an agent's own forge tools already do, at the
cost of an HTTP client, credential rules, and recipes to keep current per
forge. Revisit if agents commonly lack forge tools.

## 2026-11-11 — Complexity audits ask what the agent can already do

**Ruling (owner): this is an agent-driven app, used in a repository while an
agent is active and interacting, so every complexity audit in this project
must always ask: "Is this something the agent already knows, can already do,
or is likely already able to handle? Do we need code or skill guidance for
this, or can we simplify it away as something the agent should already be
capable of?"** The override is in `AGENTS_OVERRIDE.md` under "Complexity
auditor: ask what the agent can already do".

Evidence: two audits of the dogfood6 review found commands and skill text
that rebuilt what an agent already does with its own tools: a forge fetch
command and per-forge recipes, generic git recipes in five skills, repeated
permission and severity boilerplate, and checks on fill input the agent and
page cope with. Revisit if the app gains users who drive it without an
agent.

## 2026-11-11 — Every flag a badge counts shows on its card

**Ruling (owner, dogfooding a squashed review): every flag a card's badge
counts must be visible on that card without the flag walker.** A file card
lists its whole-file flags and its line flags in none of the sections its
commit changed (with their lines); a commit or topic card its whole-commit
flags (and flags on files it did not change), in the card's info block
whatever tab is open, one line each, opening the flag's panel under it. A
section's line flags show at their lines (all of them on the `source` tab),
on its inline note's badge, and on its note mark, which takes the worst
one's color (owner, 2026-11-22, chosen over listing them on the card again:
a flag on a line the tab does not show, outside a diff's hunks, still shows
where its section is while the note is closed). Before, a whole-file flag
showed only as the head's badge and the walker's temporary mark; 165 of 326
file flags in the dogfood review were whole-file.

Revisit if: a card's flag lines crowd out its summary in large reviews.

## 2026-11-11 — Extensions use an `x_` prefix, naming left open

The format says extension tables and columns are prefixed `x_`, and that how
an extension names itself within that prefix is part of the extension design
still to come (`PLANNED_TODO.md`). Every reader accepts any `x_` name; export
and import leave `x_` tables and columns out.

Implementer's call, pending owner confirmation: the format states what the
code does rather than requiring `x_<name>_`, which would pick an extension
naming scheme before the extension design is done.

Revisit if: the extension design settles how extensions are named.

## 2026-11-11 — Squashed reviews split by topic

**Ruling F6 (owner):** squashed reviews split by topic. The owner,
verbatim: "The goal of a squashed review is to avoid reviewing churn, no
reason to review how we use module X in commit A when commit B replaces X
with Y and rewrites the things that previously used X. So a squashed review
means reviewing the entire project, or an entire PR or branch (from its
branch point) only at its final head, not all the intermediate steps. But
for large ones (like our dogfood where we have a LOT) that leads to a single
giant commit, so splitting that to commits by topic (skills, perl backend,
frontend, etc), may make it easier to review."

Agreed design: the agent groups the squashed `base..head` files into named
topics; each topic is an entry like a commit (same base and head, limited to
its files) with its own what/why/how; a sheet `topics` item lists each
topic's name and files; `fill` checks every file is in exactly one topic and
names are unique and not empty; a small review may keep one topic (before
the agent fills it, one entry holds all files); topics pair by name on
iterate (files keep their topic, new files are asked for); the page shows
topics where commits are ("1. Perl backend"), each with its files.

Details, as built:

- **Shape: a `commit_entry` per topic**, no topic table. Each has the head's
  revision and parent and a nullable `topic` column; files in no topic share
  one entry with a NULL topic (before the first fill, the only entry). A
  unique index on `(iteration, revision, IFNULL(topic, ''))`.
- **Addressing.** Revision + path still names one entry, so flags, notes and
  file, section and line feedback anchor as before and resolve to the topic
  holding the path. Anchors with no path name the topic: `commit` feedback
  and requests (a nullable `topic` column on `feedback` and `request`, in
  the feedback export), guide `commit` and `diff` targets without a path
  (`topic` key, allowed on those two types only), and the note item (a
  `topic` field, needed only for a whole-change note). Flags in
  `/api/review` carry `entry` (their commit entry id); commits carry `topic`.
- **The `topics` item** is required while any file is in no topic, so every
  squashed review asks for it once; `about` gives `paths` and `unassigned`,
  `fields.topics` the stored topics. A sheet that fills it may not fill
  `commit`, `order`, `note` or `guide` items (they name entries the fill
  moves); the agent fills topics alone first.
- **Writing topics.** A topic keeps the entry of its name, else an entry
  with exactly its files (so naming the one entry, or renaming a topic,
  keeps its text); a kept entry whose files change loses what/why/how and
  reading order; flags follow their paths (a whole-entry flag on an entry
  that goes moves to the first topic); `commit` feedback and requests on an
  entry that goes become `review` ones keeping their revision and `topic` as
  context, which the page shows ("was on: Frontend"); on a renamed entry
  they take the new name. A stored guide step whose commit, topic or path
  no longer resolves makes the guide item not done, so the sheet asks again.
- **What carries on iterate** (same base and paths, per "carry-forward is
  only important for human feedback"): each file keeps the topic that held
  its path; new files go to an entry with no topic, last; a topic left with
  no file is dropped. Entries pair by topic name (NULL with NULL). Flags,
  marks, splits and file text carry by the existing rules; reading order
  when the topic lists the same paths; the topic's what/why/how only when,
  besides, every file reads the same after both (with the same base the
  change is then the same). Human feedback is never copied: a `commit`
  feedback or request with a topic shows under the topic of that name in any
  iteration.
- **Order:** per topic, as per commit; topics are listed in the order the
  agent gives them.
- **Skill guidance:** group by area or layer, a handful of topics, each
  readable in one sitting; tests go with the code they test, and a test
  suite spanning every area may be its own topic; topics in reading order.

Revisit if: agents choose topics poorly enough that reviewers regroup them
by hand, or commit-level feedback moving to the review on a topics refill
loses context reviewers needed.

## 2026-11-10 — A flag lives on a file its commit changed

**Ruling (owner): a note is placed only on a file its commit changed, as
`fill` enforces. A view of a file that commit did not change (a guide `view`
step at the head) therefore shows no flags; the skill and docs say so
instead of promising them.**

Found dogfooding: ARCHITECTURE and the review-build skill said a head view
showed the flags anchored at that commit, which placement could never
produce. The alternative, placing notes on any file present at the
commit, was declined: a note about existing code a commit affects belongs
on the changed file that causes it. Revisit if reviewers need flags on
untouched files.

## 2026-11-10 — Access: no token on loopback, a token beyond it

**Ruling (owner): the local server asks loopback clients for nothing: no
per-run token or cookie. It keeps the Host check, JSON-only POSTs and the
Origin check, shows whose review and which repository in the page header,
and warns when a tab's review id differs from the server's. `serve --listen
ADDR` (and `REVIEW_HELPER_LISTEN`) may bind another address, printing a URL
another machine can open; then clients other than loopback need a token: a
random launch token in the printed URL, traded for an `HttpOnly`,
`SameSite=Lax` cookie.**

The owner runs this on machines whose other users are trusted (work behind a
firewall, a personal laptop). The real local risk is opening someone else's
port by accident and being confused, which a token answers only with a 403;
the identity header and stale-tab check answer it directly. The web-page
threats (DNS rebinding, cross-site POSTs) stay blocked by the other checks.
That trust does not extend to everyone on the network. The owner, verbatim:
"add the addr so I can open it directly. My use case at work involves
running it on a shared dev server and accessing it from a browser on the
laptop, so we need to be able to open it to the local network". The Host
check also accepts the machine's own names and `--allow-host` names. The
check is shaped as "who is asking" (loopback, launch token, and later
perhaps per-collaborator tokens stored in the review file), so a hosted
variant can put another layer there (`standards/API.md`, "Access").

The cookie is `Lax`, not `Strict`: a token link clicked inside a web app
(Slack, Gmail, a ticket) is a cross-site navigation, so a `Strict` cookie
set by its redirect was not sent on the page load that followed, and the
page answered 401 on every click. `Lax` costs nothing here: every GET route
is read-only, POSTs need a JSON body and a matching `Origin`, and `Lax`
still withholds the cookie from cross-site background requests such as
POSTs.

Revisit if: the tool is run on machines with untrusted local users,
per-collaborator tokens are adopted, or the tool is served over a network
that is not trusted (the token travels over plain http).

## 2026-11-10 — Feedback and request forms open under the clicked header (trial)

**Ruling (owner, for now): a head's feedback and request forms open directly
under the head whose button was clicked, above that card's content, with no
scrolling. The clicked head stays put as the form opens, is sent, or is
cancelled. Posted feedback and requests stay where they were, in the card's
notes after its content. This covers commit, file and section heads and the
summary.**

Owner, choosing option a of the placements offered: "lets try a for now".

A form appended to the card's notes after its whole file or section list
and scrolled into view moved the clicked head, against the owner's rule that
a click in a section header never moves it. A trial: revisit if the form
under the head proves awkward in use (for example, pushing a long card's
content down while it is open).

## 2026-11-10 — Changed files are blue, whatever their size did

**Ruling (owner): an existing file whose content changed is blue, whether it
grew, shrank, or kept its size; new files are green and deleted red. No
grew/shrank colors.** The owner: "I think thats too complicated, just blue
for files that were changed but already existed". A rename alone is
uncolored. The `~` changed line counts are purple, so they stay apart from
the changed-file blue they sit beside.

Revisit if: readers miss seeing at a glance which files grew.

## 2026-11-10 — Leaving a guide step undoes what the step changed

**Ruling (owner, option a): leaving a guide or flag-walker step, to another
step or out of guide mode, also collapses any file or section that step
expanded, and reopens a commit panel it closed to show its target; anything
the reader had open before the step stays open. The step records what it
changed (slot and value before) in the URL (`u=`) when entered, and leaving
undoes exactly that.** Recomputing what to close from the step alone, with
no record, closed panels the reader had opened too and left every file a
step expanded open, so a tour slowly expanded the whole page.

Revisit if: the record grows the URL past what browsers keep, or readers
want a step's layout kept after leaving it.

## 2026-11-10 — Capture::Tiny for Perl-level output; git keeps fork and exec

**Ruling: in the Perl backend, Capture::Tiny captures output where it is
simpler — the port command's stdout in `serve`, and tests capturing Perl's
own output. Running git in `Review::Helper::VCS::Git::_run` keeps its own
fork and exec.** Capture::Tiny redirects Perl's STDOUT and STDERR handles,
but git inherits descriptors. When those handles are elsewhere (an in-memory
STDERR, as in the tests) git's errors escape the capture; the capture takes
STDOUT's layers and decodes git's bytes; and it cannot feed input, which
`patch-id` needs. Making it work took aliasing handles onto descriptors 1
and 2 and redirecting descriptor 0 by hand, more code than the fork it
replaced. `_run` instead sets descriptors 0 and 2 in the child and reads a
raw pipe. `VCS::Git::user` also stays a plain `open '-|'` pipe, as a capture
there would need the same aliasing. `serve` does alias STDOUT onto
descriptor 1 for the port command, which is still shorter than a fork and
close-on-exec errno pipe, and lets the command's errors through untouched.
Tests in `perl/t/unit/VCS/Git.t` (`running_git`) pin raw bytes under UTF-8
layers, an in-memory STDERR and STDIN, a closed descriptor 0, and a missing
git; and `perl/t/unit/CLI/Serve.t` (`port_command`) pins the port read past
an in-memory STDOUT.

Revisit if: Capture::Tiny gains descriptor-level capture without layers, and
input.

## 2026-11-10 — Only the author edits their feedback

**Ruling: a reviewer can edit (body or status) only the feedback they
wrote; others reply with feedback of their own. Feedback with no reviewer,
written before reviewers were recorded, stays editable by anyone.** The
server answers 403 with `{"error": ...}` for anyone else's, and the page
shows no edit control there. Agents' `fill` writes (responses, status) are
not edits of the human's text and are not limited. Nothing deletes feedback
and the page does not edit requests, so neither needs the rule yet; one that
is added follows it.

With reviewers recorded, an edit by someone else still showed the original
author, putting words in their name.

Revisit if: exports carry feedback between reviewers (`PLANNED_TODO.md`,
"Exports that carry feedback"), which must decide whose edits win on import.

## 2026-11-10 — review-publish may post the human's own feedback

**Ruling: posting the human's feedback verbatim, through the human's own
account, after the human confirms the exact list, is allowed under the shared
AI/LLM policy.** The agent only transports text the human wrote; the one
mechanical addition is a location prefix when a line comment cannot anchor.

Revisit if: the skill ever adds or rewrites text.

## 2026-11-09 — One static page, vanilla JS, JSON API

**Ruling: the UI is one static HTML shell plus vanilla JavaScript that talks
to a JSON API. No template engine, no jQuery, no JS framework or build
step.**

Theming (colors, fonts, panel styling) follows Test2-Harness-UI's CSS; its
stack (Text::Xslate shell, jQuery) does not carry over. The page is a single
view, so a template engine has nothing to fill, and modern DOM APIs cover what
jQuery provided. View state lives in the URL so back and reload work with no
server session. With no build step the same files serve from every backend.

Revisit if: the server needs to render dynamic page content.
