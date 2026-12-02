# ARCHITECTURE.md

The authoritative design of Review::Helper. Code follows this document. When
code and this document disagree, stop and flag it; a deliberate change lands
here in the same commit as the code.

`project` is the owner's original brief; this file supersedes it wherever they
differ. The reasons behind contested choices are in `RULINGS.md`.

A review's files (`standards/FORMAT.md`), the command
line the skills use (`standards/CLI.md`) and the HTTP API the page uses
(`standards/API.md`) are specified separately, as a standard other tools may
implement. Those files are authoritative for what they cover; this file does
not repeat them. Each backend ships them in its distribution.

---

## 1. What it is

A local web app that helps a human review code an AI/LLM agent wrote. A
**review** is a living directory of plain files describing a commit, a range
or a branch: the agent's notes, the discussion, a guided tour, and
breakdowns of files into the parts a human navigates by. The agent creates
the review when it starts work, records notes into it as it goes, and when
done starts the review's server (`review-helper serve <review>`, in the
background) and gives the human its link. The page is a browser of the
repository at the review's commits: a tree of files and their subs, the
selected file, what changed, and the agent's flags beside the lines they
concern. The human comments; told to act on the feedback, the agent replies
in the discussion and changes the code.

While writing the code, the agent records notes — wrong assumptions,
deviations, surprises. Those that need the reviewer's judgment are
**flags**, yellow (a reviewer may object) or red (probably a problem); the
rest are the review's **journal**, for the reviewer's information. It also
prepares a **guide**: a short, step-by-step presentation of the change.
Explanations of the code are written on request, not up front: a reviewer
who wants one asks in the discussion (`RULINGS.md`).

Principles:

- **The repository is the source of content.** A review holds only review
  data; file contents, diffs and images are read live from the repository.
- **One VCS interface.** Every repository access goes through the
  `Review::Helper::VCS` role (revisions in a range, changes, diffs, files and
  blobs at a revision, the main worktree, the user).
  `Review::Helper::VCS::Git` is the only implementation and the only code
  that names git commands or pathspec magic; `Review::Helper::VCS->detect`
  picks it, and is where another VCS would be added.
- **Plain files, written by agents.** Agents write a review's files directly,
  to the shapes `standards/FORMAT.md` gives, and run `review-helper check`;
  commands exist only for what needs the repository (`note`, `comment`).
- **Local first.** One review, served by a small local server; loopback by
  default, and `serve --listen` (with a token) opens it to other machines on
  the network.
- **The format is a standard.** A goal of the project is a sharable base for
  AI/LLM-assisted code review that other tools, skills, and processes build on
  and extend. Nothing Perl-specific is stored, and the skills depend only on
  the command line in `standards/CLI.md`, so another tool can reuse both.
  The page is the same for every backend: it needs only the HTTP API in
  `standards/API.md`.
- **KISS.** New options, layers and edge-case support need a real use first.

Scope: committed changes, and code anchored as it is in the working tree
while the agent works. Initial language targets are Perl, JavaScript, CSS,
HTML and Markdown (including agent `.md` files). Every file is listed
whatever its type; images are rendered.

### The components

Review Helper is a set of parts that meet at the standard, each replaceable
or extended on its own:

| Component | Role | Implementations |
|---|---|---|
| **The page** (`ux/`) | The web app the reviewer uses. One for every backend: it needs only the HTTP API (`standards/API.md`) and names no backend. | One |
| **Backends** | Each is a pair from one code base: the server hosting the page and the HTTP API, and the `review-helper` command line (`standards/CLI.md`) the skills use. Both read and write a review's files (`standards/FORMAT.md`) and the repository. `bin/review-helper` is a dispatcher that runs one installed backend (`review-helper-<impl>`). | Perl (`perl/`, the reference) and Go (`go/`) |
| **Language plugins** | Everything one reviewed language needs, in one place: which files are in it (extensions, names, `#!` interpreters), how the page highlights them, renders and links their documentation and links names in their code, how a backend renders their documentation with installed tools, and how an agent breaks a file into units (the drafter and its guidance). Language-neutral data and commands, so every backend and the page load the same plugin. | Built (`standards/PLUGINS.md`): the shipped set (`languages/`, one plugin per kind), the user set (with the directories `REVIEW_HELPER_LANGUAGES` lists) and the reviewed repository's own set, read from the trusted revision, its runnable parts behind an opt-in and the human's trust; every file's kind comes from plugins in both backends, and backends render documentation only through a plugin's render command (the Perl plugin's, for POD), sent as written and sanitized by the page; the page takes everything per kind from the plugins it loads (`GET /api/languages`): highlighter, page-rendered documentation, code links, name to file and registry; plugins carry agents' breakdown guidance and the example drafter |
| **Skills** (`skills/`) | Teach an agent to keep a review, bring it up to date, review a project, and act on the discussion, using only the command line; for a language's breakdowns they defer to its plugin. | Four (section 8) |
| **The standard** (`standards/`) | The contract between the components: a review's files, the command line, the HTTP API, and the plugin format. | Version 2 |
| **Conformance** (`conformance/`) | The checks every backend passes: the command line and API (`cli/`), and the page driven in a browser (`page-drive.mjs`) over a fixture review. | Run against both backends |

Most additions are expected to be language plugins; a backend in another
language is written to the standard and checked by conformance.

---

## 2. Reviews

The layout and every file's shape are in `standards/FORMAT.md`; this
section covers how the parts behave.

### Location

`reviews/` at the root of the main worktree (the first `git worktree list`
gives), shared by every worktree, so a review an agent keeps in a linked
worktree shows from the main checkout too. It is ignored by the repository,
or a worktree of its own with unrelated history when reviews are to be
pushed and pulled. Sharing a review is copying its directory and the
breakdowns it uses.

### A living review

`review.json` names a `head` (a branch, tag or commit) and optionally a
`base`. The commits are `base..head`, starting where `head` left `base`; with
no base, `head` alone. When history is rewritten or a branch merged, the
agent edits `base` and `head`. There are no iterations, pins or registry:
earlier states of a review are git's history of the reviews worktree, if
there is one.

### Anchors

Everything that points at code anchors to a **blob**, one exact file
content, whose line numbers never move: a record shows at every revision
where its file has that content, and a rebase that keeps a file's content
needs nothing. When a commit changes an anchored file, or history is
rewritten, the agent adds an anchor for the new content; the tool maps no
lines through diffs (`RULINGS.md`). `note` and `comment` with no `--rev`
anchor to the file as it is in the working tree, storing its content
(`git hash-object -w`), so a note can be recorded before the commit.

### Writes

One file per record, so concurrent writers (the server adding a comment, an
agent adding a note) never write the same file, and a reviews worktree
merges cleanly. Each file is written to a temporary file beside it and
renamed into place, mode 0644 like other files in a repository; the JSON is
pretty-printed with sorted keys, though whitespace may differ between
backends. A rewrite (unflag, an edit, archive or restore, a seen mark or a viewed file) keeps
every field it does not know. The server writes comments and seen marks;
agents write the rest. `review-helper check` reports every file that does
not fit the standard, and its `ok` line counts the changed text file
contents (binary files and images aside) with how many have no breakdown,
which may be not needed or not written yet. A broken review still loads:
the server skips records that do not parse, and serves a `guide.json` or a
breakdown that does not parse as none, saying on standard error which file
it skipped.

### Fixed diff options

Comments on diff lines anchor to line numbers, so every diff is produced the
same way regardless of configuration. Git runs with `GIT_CONFIG_NOSYSTEM=1`
and `GIT_CONFIG_GLOBAL=/dev/null`, and with explicit options that override
repository config:

```
git diff --no-ext-diff --no-color --no-textconv --indent-heuristic \
    --diff-algorithm=histogram --find-renames -U3 \
    --src-prefix=a/ --dst-prefix=b/ ...
```

---

## 3. Breakdowns

A breakdown lists the named blocks of one file content a human cares about:
subs, methods and functions in code, top-level headings in Markdown. The page
uses it to drill the tree into a file, jump to a block, and show a block's
documentation beside its code. It is keyed by blob, in `reviews/breakdowns/`,
shared by every review, so a content broken down once serves every revision
and review that has it.

The agent writes breakdowns (`RULINGS.md`, "Breakdowns: one flat level of
named blocks"); the tool has no parser. For more than a few files it drafts them
with a script it keeps for the project in `reviews/drafters/` (the
`review-build` skill has an example), then corrects the output; `check`
catches offsets. Blocks may share documentation, never code. For a new content of a file it copies
the previous breakdown and adjusts it. A file needs one only when it has such
parts; one level only, a file defining several packages qualifying names as
its language does (`Foo->bar`, `Foo.bar`). Not every line needs a block.
Documentation in a block's `doc_lines` shows once per block, before or after
its code. Where it sits in the file, the page then shows
`[... Docs for foo ...]`, which goes to the block. With docs in place, the
page shows the documentation where it sits, with no pointer.

The `review-build` skill writes the breakdown of every changed file at each
commit of the review, and at the start, so a documentation diff has both
sides.

---

## 4. Notes, discussion and the guide

- **Notes** are flags and journal entries (`standards/FORMAT.md`). Only
  agents create them. A flag's color is yellow or red; only the agent
  recolors it, with a reason.
- **Discussion** is comments and replies, by people and agents. A comment is
  on the review, a note, a file's lines, or a block's rendered
  documentation. `kind: explain` asks the agent for an explanation; the
  agent answers with a reply when told to act on the feedback. Only a
  comment's author edits it.
- **Seen marks** are each reviewer's own, one file per reviewer: the notes
  seen, and the file contents viewed, by blob.
- **The guide** is the agent's presentation of the change, steps read aloud.

---

## 5. The page

One static HTML shell plus vanilla JavaScript over a JSON API. No template
engine, no jQuery, no JS framework or build step (`RULINGS.md`). Look and
theme follow Test2-Harness-UI (`~/projects/Test2/Test2-Harness-UI/share/css/`).

The page is a browser of the repository at the review's commits. Everything
shown is in the URL fragment (`logic.js` `encodeState`): which commits, the
mode, the view, the file and the block; back, forward and reload restore it.

What takes the reader to another view is a real link whose `href` is that
view's fragment (`app.js` `viewHref`: the commits, mode and view shown, the
target's file and block, no guide or walk step): the tree's files, blocks
and Summary, a `[... Docs for foo ...]` line, a link in rendered
documentation, a place in the summary (a note's or a comment's file), and a
module name in code. A plain click, or Enter, is followed in place, as a
button would be (`logic.js` `plainClick`); the middle button, Ctrl, Cmd or
Shift and the context menu are left to the browser, which opens that view
in a new tab or window (`RULINGS.md`, "Page links are real links; Perl
module names link"). Clicking the file shown still folds its blocks; a
middle click on it opens it in a new tab. Directories, which only open and
close, stay buttons. The links look as the buttons they replace did. A new
tab on a server reached with a token needs no token: the cookie the token
URL set covers it.

### Header

- **Commits:** all of the review's commits (the default), any one of them,
  or a range from one to another. The revisions shown are the last commit
  picked and, to compare with, the parent of the first (the review's start
  for its first commit).
- **Mode:** **delta** (the default) shows what changed between those
  revisions; **as is** shows the files at the last one, nothing about
  changes.
- **Tree files:** **Review** (the default, every visit) or **All repo**
  (`RULINGS.md`, "The tree shows the review's files").
- **Tree order:** A–Z, or changed first; remembered per browser. In as-is
  mode it is disabled, not hidden, so nothing in the header moves.
- **Diff layout:** unified or side by side; remembered per browser.
- The title, and whose review it is (`identity`).

Tree files, tree order, diff layout and the Docs menu's order redraw the
view in place and keep the reader's place on the page.

### Tree

On the left, under a **Summary** node that goes back to the commits shown:
the review's files, or with **All repo** every file. The review's files are
those any of its commits changed, or a note, a comment or a guide step
names, at the last revision shown (for a review with no base, which tours
a whole project, only those its records name). A directory with none under
it is not listed. The server sends only those (`GET /api/tree` with
`scope=review`), with every path for names in code and documentation to
resolve against, so a large repository's page does not wait for every
file. A file outside them that is open when the review's tree is drawn
(opened by a link or a URL, or still open on switching back from **All
repo**) joins them for the rest of the browser tab's session: the page
keeps its path in `sessionStorage` and sends it as `also`.

Directories and files are mixed, A–Z at every level by name without a
file's extension (so `Foo.pm` sits just above `Foo/`), or in changed-first
order what changed first. Faint dotted lines join each entry to what holds
it, and a directory's open or closed arrow follows its name. In delta mode
files are colored by what the commits did (added green, deleted red,
changed or renamed blue, unchanged black), deleted files are listed, and
a directory holding any change is blue and starts open. Directories open
and close by hand. The file
shown lists its breakdown's blocks under it, one level (an arrow after its
name; clicking the file again folds them away, and again shows them; a file
opened shows them), colored the same way
by `logic.js` `blockStatuses` (a block not in the old breakdown is added; one
a change touches, its code or its documentation, is changed); deleted blocks
show only in the diff view. A file content the agent has not broken down
yet lists the old breakdown's blocks as text, uncolored, since the view
cannot place them. A renamed file shows its old name after
its new one (`Basket.pm ← Cart.pm`; the old path when it moved directories).
A block whose breakdown gives `renamed_from` shows as changed, its old
name after its new one (`add ← add_item`); without it, a renamed block
shows as its old name deleted and its new one added. Clicking a file shows it; clicking a block shows
its file scrolled to it, its lines marked.

In either mode a file the reviewer has not viewed is bold, as is every
directory with such a file anywhere under it (`logic.js` `unviewedPaths`).
A view marks the file's content, not its path (`RULINGS.md`, "Viewed files
are marked by content"): the blob the page shows for it, at the last
revision shown, or for a deleted file its blob before. Opening a file marks
that content viewed by the reviewer as soon as it is drawn (`POST
/api/seen` with the blob), and the tree is drawn again without its bold.
New content in later commits is unviewed again, and viewing one commit's
content leaves another's unviewed; over all the commits or a range, a file
is viewed when its content at the end of the range is. Views are kept on
the server, each reviewer's in their seen file.

The tree opens and closes as the previous page's did: a tall `›` tab on the
page's left edge opens it, a `‹` tab on its right edge closes it, a grip
between resizes it, and both are remembered per browser. At phone width it
is an overlay that starts closed and closes when a file or block is picked.

### The file

On the right, under a head that sticks: the path, what happened to it, and,
for a changed text file in delta mode, a **File | Diff** switch.

- **File** (the default): the file at the last revision, syntax highlighted.
  Each change (a run of removed then added lines, `logic.js` `changeRuns`)
  is tinted with a bar, and has its own toggle showing its diff in its place
  (the removed lines, then the added) or the code as it is now; each toggles
  alone. A change that only removes lines shows as one line saying how many
  were removed, which toggles to show them; one that removes a single line
  shows that line, with no toggle. Where breakdowns exist, a change is
  split where its lines belong to different blocks (`logic.js` `splitRuns`):
  git pairs any removed lines with the added lines after them, so a sub
  deleted beside a new one would read as one change (a change that only
  adds or only removes lines is never split), and a block's documentation
  apart from its code; split, the deleted sub
  shows as its own line, `pin_name removed here (9 lines)`. A change still
  one change but holding lines of several blocks (a new sub and its POD,
  added together) is drawn as a diff piece by piece (`logic.js`
  `runPieces`), each piece with its block, its docs in their pane and its
  code with the code, the toggle on the first. Clicking a toggle keeps the
  change where it was on screen.
- **Diff:** the diff from the base to the last revision, unified or side by
  side. A deleted file shows only this.
- **As is:** the file, no tint, no toggles.
- An image shows as the picture; a binary file says so.
- With no file picked, the view lists the commits shown, with their
  messages.

Diffs and code scroll sideways inside their box, so the mouse wheel always
scrolls the page.

### Documentation beside the code

A block of the file's breakdown that has `doc_lines` has a docs pane, before
or after its code (where documentation goes, below): a documentation bar
across its top, like a line, `▾ Docs for foo`, then the documentation's
lines on the left and the documentation rendered on the right, half the
width each, so its source and its rendered form read together. Clicking the
bar opens or closes the pane. Closed, only the bar shows, and the code stays.
Panes start open on any screen, except documentation the change deleted,
which starts closed (the file head's **Expand docs | Collapse docs** opens or
closes every block's documentation at once in every file, and a choice for a
block overrides both). A block that keeps its code but loses its
documentation shows the old documentation's pane. Where the documentation
sits in the file (POD after `__END__`, say), a line `[... Docs for foo ...]`
stands in for it and goes to the block. It says "changed" when a change
touches those lines.
In delta mode a dot before the bar's name says the change touched the
documentation (`logic.js` `docStatus`): green added, red removed, blue
changed. A new file content with no breakdown yet removes nothing: the old
side's blocks show as they are. A deleted file removes all of its
documentation. While it is open, the bar shows a comment button at its right
end.

- **The lines** are the view's own rows for them, as its code shows
  (`logic.js` `groupUnits` keeps them in their block's docs group): in the
  file view the lines as they are now, each change tinted with its own
  toggle to its diff, and in the diff view the diff's rows, which show only
  what changed, so documentation the change left alone has no lines there.
  They are always unified, even when the diff is side by side (its half
  would be a quarter of the screen). Blocks sharing documentation each show
  its lines, a copy after the first, with no ids, whose toggles work the
  first's.
- **Rendered,** where the documentation can be: POD by the server (the Perl
  plugin's render command), Markdown and JSDoc by the page, through the
  Markdown and JavaScript plugins' page modules and the page's own marked
  (`docs.js` `markdown`), raw HTML shown as text and images as their alt
  text. Where it cannot be, or the view has no lines for it, the other side
  takes the whole width.
- **A narrow screen** (under 1000px) shows one side at a time, rendered
  first, and the bar a **rendered | source** switch, picked per block while
  the page lives. Which shows is the stylesheet's, so the layout follows the
  width as it changes.

In delta mode, documentation the change changed (a blue dot) shows what
changed in its rendered form too, for a block's documentation and a
free-standing section alike (`docs.js` `markDocChanges`,
`logic.js` `docElementDiff` and `wordDiff`). The page renders the old
block's documentation as it renders the new (the old side's `docs`, or
its plugin's page module on the old text), sanitizes both, and compares
their elements in order by their text, whitespace collapsed: each child
of the rendered root (inside a lone `div`, `section` or `article`
wrapping everything) is an element, except that a list gives each `li`,
`dt` and `dd` and a table each row as an element of its own. Elements
the same on both sides are left as they are. Where they differ, an old
and a new element at least half alike (words they share in order, twice,
over the words of both), in order, are one element changed: a blue bar at
its left, and the words added to it tinted (`<ins class="doc-word">`,
wrapped text node by text node, so links, code spans and nowrap spans
keep working; a code example, `<pre>`, has the bar alone). A new element
with no partner is added: a green bar. An old one with no partner leaves
a struck line where it was, `removed: ` and its first words, which a
click, Enter or Space opens to the old element, dimmed (`aria-expanded`
says which). A screen reader hears "Added" or "Changed" before a marked
element. Documentation added or removed whole is not marked (its dot says
so), nor its lines, nor anything as is. Marked
documentation is kept per block for the revisions shown.

Backends send rendered documentation as the plugin's render command
wrote it; neither filters it. The page sanitizes all of it, whoever
rendered it (`docs.js` `safeDocs`, `standards/PLUGINS.md` section 6.4):
DOMPurify (vendored in `ux/js/dompurify/`) with its default
configuration, which keeps ordinary formatting and removes scripts, event
handlers and `javascript:` URLs, and with `<style>` elements removed too
(their CSS would restyle the whole page, so a reviewed branch could hide
its own flags), then the link rules below, and a code
example keeps only its `language-X` class. That sanitizer is the only
guard between a plugin's HTML and the page, so installing or trusting a
plugin is an informed choice (`RULINGS.md`, "Rendered docs: the page
sanitizes, and trusting a plugin is an informed choice").

Links in rendered documentation follow one rule, whoever rendered it
(`docs.js` `safeDocs` keeps only the link markup of `standards/API.md`, `docs`):
a link to a component by name (`data-ref`), resolved by the plugin of the
file holding it (`plugins.js` `resolveName`: its page module's `resolve`,
else its manifest's `components` rule, `logic.js` `componentIndex`, built
once for the revisions shown; Perl's makes a path ending in `Foo/Bar.pm` or
`Foo/Bar.pod` at the top of the repository or under a directory whose name
does not start with a capital, such as `lib/`, `t/lib/` or `x/`, the file
of `Foo::Bar` and not of `Bar`, a `.pm` first, then one under `lib/`, then
the shortest), opens the component's file when the review's tree at the
revision shown has it, at the block its `data-section` names (by name,
then ignoring case, `sectionBlock`), else the file alone; one not in the
tree opens at the plugin's registry in a new tab (`plugins.js`
`registryUrlOf`: its page module's `registryUrl`, else its manifest's
`registry`, `logic.js` `registryLink`; Perl's is metacpan), or is not
followed when the plugin has none. A
section link alone (`data-section`) goes to the block of that name in the
file shown, or does nothing. The page gives each its `href` (`safeDocs`
takes it from the view, never from the documentation): the view it opens,
the component's section block added once that file's breakdown is in, or
the registry page with `target="_blank"`; a section link to no block has none,
and is reached by Tab and followed by Enter all the same. A web link (an `http`
or `https` `href`, the only kind kept) opens in a new tab with
`rel="noopener noreferrer"`; any other link is only its text.

Rows are grouped into blocks by `logic.js` `groupUnits`. A change shown as
it is now splits into its lines so each stays with its block, and a change
that removes and adds lines of a block's documentation and its code is two
changes (`logic.js` `splitRuns`), so each shows in its place.

### Flags, comments and the journal

`notes.js`. A record shows wherever its anchor's blob is one of the file's
two sides shown (the last revision, or the base in delta mode).

- **Flags** (notes with a color). Each anchor's lines get a bar of the flag's
  color in the line-number gutter, and its first line shown a `⚑` icon,
  which opens a panel in a row right above that line: color, kind,
  sentence, detail, the reason for the last color change, who has seen it,
  **Mark seen / Mark unseen**, its comments and a box to add one. Opening a
  panel marks the flag seen. Open panels are held by the page, not the URL.
  The file's flags and comments the view does not show (on the whole
  file, on lines or a block the view leaves out, or on another version of
  the file, a renamed file's old path included) are listed under the
  file's head, each flag opening its panel there and each comment with its
  thread. A comment on another version has **show it where it was
  written** (`notes.js` `openVersion`), which scrolls to it: the commits
  shown when they show that version (in the diff view when it is their old
  side), else the newest commit of the review holding it, alone, or its
  first commit in the diff view when that version is where the review
  starts, or a notice that no commit of the review holds it any more. While
  it searches the commits, a note says so.
- **Badges.** A file in the tree, and a block under it, carry a `⚑N` badge
  of their flags (red when any is red) with a dot while some are unseen by
  this reviewer.
- **Resolving.** When a flag's problem is fixed, or the reviewer settled it,
  the agent unflags it (`review-helper unflag`): it loses its color, keeps
  the reason and time, and shows in the journal; its threads are archived,
  but one already archived keeps its mark and is not counted.
- **Archived threads.** Each thread's bar has **archive** (anyone may), and
  an archived one **restore**. Archived threads are hidden; **Archived (N)**
  in a file's head, and beside the summary's Discussion for the review and
  the journal, shows them, dimmed.
- **Comments.** Clicking a line number opens a box under that line; it asks
  what the comment is on: the line, the change holding it, or the block
  holding it. **Comment** sends it; **Ask for an explanation** sends it as an
  `explain` comment (with no text, "Please explain …"). A comment shows under the last line of its anchor that the
  view shows; a comment on a block's documentation (the docs bar's
  **comment** button) under the bar; on a flag, in its panel. Each comment that
  starts a thread sits under a bar like the docs bar (`▾ author first line`,
  whether it asks for an explanation, how many comments), which opens or
  closes the thread; closed, only the bar shows. Each shows its
  author, time, whether it asks for an explanation or is resolved, and its
  replies, with **reply**; its author can **resolve** or **reopen** it. What
  is typed in a box is kept while the page lives.
- **The summary** lists the flags, red then yellow, each with a link to
  where it is, which opens its file with its panel open; the discussion of
  the whole review with a box to add to it; every comment on code, with a
  link that opens it where it was written (`openVersion`), so each can be
  found from here; and the journal, each entry
  behind a disclosure arrow with its kind, where it is and its detail.

### The guide, the flag walk and speech

`guide.js`. One bar, fixed at the bottom of the page, large and accented,
steps through either the agent's guide or the flags: the step's text with
read-aloud buttons, `n / N`, back and next, replay, a speech toggle, and
exit. Nothing advances on its own. The step is in the URL (`g`, and `w` for
a walk), so back, forward and reload follow it; exit (or Escape) puts back
what the page showed before the guide or walk began.

- **Guide** (**▶ Play guide** in the header, shown when the review has one):
  each step sets the page as its target asks (`logic.js` `stepState`: the
  file, the block, file or diff view, every commit or the one named), marks
  its `highlight` lines with a warm tint and a bar, and scrolls to them.
- **Flag walk** (**⚑ Walk new (N)** for the flags unseen by this reviewer,
  **Walk all (M)** for every one; `logic.js` `walkOrder`): red first, then by
  path and line. Each step opens the flag's file with its panel open at the
  flag. Moving off a flag closes its panel and marks it seen, unless the
  reader set its mark by hand (**Mark seen / Mark unseen** in the bar)
  during the walk. The list is made when the walk starts or the page loads,
  so a flag just marked stays in it.
- **Speech** (`speech.js`, kept from the previous page): read-aloud buttons
  on the bar's text and on each flag panel, a voice and speed menu in the
  header, on-device voices first and never an online one by default, one
  sentence per utterance (`logic.js` `speechSentences`). The bar's speech
  toggle reads each step as it shows, one setting for the guide and one for
  the walk, remembered per browser.

Code examples in rendered documentation are highlighted by the page
(`docs.js`): in the language a Markdown fence names, or POD's `=for
highlighter language=X` (or `=for highlighter X`) before it
(MetaCPAN::Pod::HTML, in the Perl plugin's render command, marks it as
`class="language-X"` and drops the paragraph), else in the example
language of the file's plugin (its first `docs` entry's `examples`: POD's
examples as Perl, JSDoc's as JavaScript, Markdown's none); an unnamed
Markdown fence, or a language the page does not know, stays plain.

### Free-standing documentation and where documentation goes

A breakdown block with `doc_lines` and no `lines` is documentation that
belongs to no sub (NAME, DESCRIPTION, a chapter of POD). It shows as a pane
of its own, as a block's does. A switch at the top of a file that has
documentation, **Docs first | Docs second | Docs in place** (`logic.js`
`arrangeGroups`), says where documentation goes:

- **Docs first** and **Docs second** put every free-standing section, and
  the lines pointing to a block's docs, at the top of the file or the
  bottom, and each block's pane right before or after its code.
- **Docs in place** moves nothing: sections and blocks' panes show where
  their documentation sits in the file, with no line pointing to it.

A block whose code or documentation the view leaves out (a diff that
touches only one) has its pane at the other. A section shows once, where
its documentation starts, though its lines may come in stretches (a chapter
owns the lines between its items). What stands for blocks documented within
its span (the chapter's items), their pointing lines or, in place, their
panes, shows inside it, after its documentation, and closes with it. Blocks
sharing documentation each get a pointing line. Blank lines that only
separate pieces of documentation are left out (`logic.js` `dropDocGaps`).
The header's **Docs** menu sets the default, first, remembered per browser.

### Moving between files

Opening a file shows it where the reader last left it in this page
session, or at its top the first time; the summary likewise. A block
picked, a flag jumped to or a guide step scrolls after that.

### Stepping through changes

The file head has two rows: the path, what the change did to the file, its
File | Diff switch and the stepper, kept on one line (a long path loses its
start); then where documentation goes, Expand docs | Collapse docs and the
archived threads. In delta mode the first row has **‹ n/N ›** at its right
end: the change
being looked at (the last whose start is at or above the head's lower edge;
"–" above the first) of how many, and buttons to the previous and next,
wrapping around. A change is what is drawn: a run of changed lines or diff
rows, a line saying lines were removed, or a docs bar with a dot; rows
inside a docs pane count through its bar, and a line pointing to a block's
docs is not one.

### Highlighting and diffs

- Every other line of a table drawn (code, a diff, documentation's lines)
  is a shade darker, counted across the table's bodies (`view.js`
  `stripe`); added, removed and changed lines alternate between two shades
  of their own color. Rendered documentation is not striped.

- highlight.js (BSD-3), vendored in `ux/js/` with its license; DOMPurify
  (Apache-2.0 or MPL-2.0), vendored in `ux/js/dompurify/` with its
  licenses and a note of its version and source.
- A file is highlighted in chunks, then split into lines: each range of a
  breakdown block's code or documentation, and each stretch between them,
  on its own (`logic.js` `chunkRanges`), so a quote left open in one (an
  apostrophe in documentation) cannot color the rest of the file; a file with
  no breakdown is one chunk. Heredocs, POD and template literals inside a
  chunk highlight correctly. Diff rows pick lines by number,
  from the old side's content or the new.
- Diff rendering is ours: two table layouts (unified, side-by-side) over the
  server's hunk JSON.

### Language plugins in the page

The page holds no language's knowledge of its own (`standards/PLUGINS.md`
section 6.5). At start, beside the review, `plugins.js` reads `GET
/api/languages` and loads each plugin's highlighter grammar and page
module from `GET /languages/NAME/FILE`; everything per kind comes from
there: the highlight.js language (`highlighterOf`; the page still ships
and registers the grammars in `ux/js/highlight/` that manifests name),
the example language, documentation the backend did not render (the page
module's `renderDocs`, given the page's Markdown renderer), code links (its
`findRefs`), and where a name leads (`resolveName`, `registryUrlOf`). A
plugin with no page module (a minimal plugin) is recognized and
highlighted, no more; a kind with no plugin is plain.

### Code links

In a file whose plugin's page module has `findRefs`, component names are
links, in the file and diff views, both layouts, and documentation shown
as its source (`RULINGS.md`, "Page links are real links; Perl module names
link"). They are found after highlighting, in each line's text, never in
its tags (`logic.js` `linkRefs`, which gives `findRefs` the line's text
and its zones: code, comment, string or other, from the highlighter's
classes), and only on lines the module's `refHint` passes. A name with a
file in the tree links to it (not the file it is in); one the code loads
(`how` `use`) with no file links to its registry page in a new tab; any
other is not linked.

- **Perl** (`languages/perl/page.js`): a module a `use`, `no` or `require`
  loads, and each listed (quoted or in `qw()`, options such as
  `-norequire` left out) after `use parent`, `use base`, `extends` or
  `with`: to its file (the `components` rule), else metacpan. Pragmas and
  versions are not links: nothing starting lowercase (`strict`, `lib`,
  `parent` itself), `v5.36`, numbers. Elsewhere in code, a qualified name
  (`Foo::Bar`, `Foo::Bar->new`, the package of `Foo::Bar::f(...)`) or a
  class name before `->` (`Basket->new`): only to its file in the review;
  not what `package` or `sub` declares, not a method after `->`. Nothing
  in a comment, a string (but those lists) or a variable.
- **JavaScript and TypeScript** (`languages/javascript/page.js`, which
  TypeScript's re-exports): the specifier of `import ... from`, `export
  ... from`, `import 'x'`, `import('x')` and `require('x')`, in code and
  one string on the line. A relative specifier links to its file in the
  review (`resolve`: the path, a `.js`-family name's TypeScript source,
  each extension added, an `index` file; `LANGUAGES.md` section 4.2), a
  Node built-in to Node's documentation (`registryUrl`), an `http` or
  `https` URL to itself, a package to npm (the manifest's `registry`,
  `lodash/fp` by `lodash`); a relative specifier the tree does not have,
  an absolute path, a `#` subpath import or another scheme is not linked.

A link to a file in the review follows the rule above for links (a plain
click opens the file here, at its top; another click, a new tab). The
links keep the code's color, underlined only under the pointer; a click on
one opens no comment box and toggles no change, a drag over one still
selects text, and the line number still opens the comment box.

---

## 6. Server

- Plack app with `Router::Simple`, run under Plack's `HTTP::Server::PSGI`.
- Binds `127.0.0.1` and prints the plain URL (`http://127.0.0.1:PORT/`),
  unless `--listen ADDR` (or `$REVIEW_HELPER_LISTEN`) names another address:
  IPv4, IPv6 or a host name, `0.0.0.0`/`::` for every interface (owner
  ruling, `RULINGS.md`: reviewing on a shared dev server from a laptop).
  Beyond loopback it prints a URL for other machines (the FQDN for a
  wildcard, else `ADDR` as given), then the loopback URL when the socket
  serves loopback, and warns on stderr that anyone with the token URL, and
  anyone on this machine, can read the review and post comments. The
  port is `--port`, else the integer printed by `--port-command CMD`, else by
  `$REVIEW_HELPER_PORT_COMMAND`, else ephemeral. `CMD` is split on whitespace
  and run in list form, never through a shell. `--open` launches the browser
  (`xdg-open` on Linux, `open` on macOS; elsewhere the URL is only printed).
- Access (`RULINGS.md`): other local users are trusted, so loopback clients
  need no token. Beyond loopback, `serve` makes a launch token (32 bytes of
  `/dev/urandom`, hex) and prints the network URL with `?token=`; a request
  from a non-loopback address must carry it, once in the URL (answered 303
  to `/`, whatever the path and query, setting the `HttpOnly`,
  `SameSite=Lax` cookie `rh_token_PORT`) and then in the cookie; else 401
  and a text page. `Lax`, so a token link clicked in a web app works: GETs
  are read-only, and POSTs still need JSON and the Origin check. Tokens are
  compared in constant time. A reverse proxy on the same machine connects
  from loopback, so everyone behind it gets in without the token; the docs
  say so and suggest no proxy. `Server::_requester` resolves who is
  asking (open server, loopback, URL token, cookie) and is where
  per-reviewer tokens would plug in.
- Requests whose `Host` is not `127.0.0.1`, `localhost`, `[::1]` or one of
  the server's `allow_hosts` are refused. Beyond loopback `allow_hosts` holds
  the address listened on (unless a wildcard), the hostname, FQDN and the
  addresses they resolve to, and the outgoing address (a UDP socket's route,
  no packet sent), plus every `--allow-host NAME` and
  `$REVIEW_HELPER_ALLOW_HOSTS` entry; other interfaces' addresses need
  `--allow-host`. POSTs must send a JSON body, and an `Origin` header, when
  present, must match the Host.
  This keeps rebinding and cross-site web pages out of the repository and the
  discussion. `/api/review` carries `identity` (`user`, `host`, `repo`: login
  name, hostname, repository root) so the page can show whose review a port
  serves.
- **Reviewer.** `identity.reviewer` names who is reviewing: `--reviewer`,
  else `$REVIEW_HELPER_REVIEWER`, else `Name <email>` from git's `user.name`
  and `user.email` for the repository (the one git call that reads the
  user's own configuration), else the login name, else `unknown`. The server
  records it on the comments and seen marks it writes, so a review passed
  between people says who left what. Seen marks are each reviewer's own.
- **Only the author edits a comment.** `POST /api/comment/:id` (body or
  status) answers 403 unless the comment's `author` is the server's
  reviewer; the page shows the edit control only where it would be
  accepted. Others reply. There is no delete.
- **Documentation is rendered through language plugins**
  (`standards/PLUGINS.md` section 6). For a file whose plugin renders a
  documentation format in the backend, the backend runs the plugin's
  `render` command once per file side: no shell, in the plugin's
  directory, with the file's path, the revision and each breakdown block's
  `doc_lines` text as length-prefixed frames on standard input; one record
  per block comes back (`ok` with HTML, `none`, `error`). The command runs
  in a process group of its own, stopped at its timeout (10 seconds, up to
  60); a timeout, a failure or broken output sends no `docs` for that side
  and is logged on standard error. Each `ok` block is sent as the command
  wrote it: no backend parses or filters HTML, and the page sanitizes it.
  Whether a command can run (its `requires` on `PATH`, its `check`) is
  checked once, when `serve` starts. The Perl plugin's command
  (`languages/perl/render`) renders POD with MetaCPAN::Pod::HTML, the
  renderer metacpan.org uses (Pod::Simple::XHTML with its roles), and the
  plugin's page module styles it as metacpan.org does (`docsStyle`), so a
  reviewer reads POD as it will look there: `html` targets passed through
  (for the page to sanitize), no element ids, `=for highlighter`, code examples without their common
  indent, and links
  configured through its link hooks into `data-ref` and `data-section`, an
  `http` or `https` `href`, any other link bare. Rendered docs are
  optional: without `perl` and the module a file has no `docs` and the
  page shows the POD's source. No backend carries a renderer of its own.
- **File kinds come from language plugins** (`standards/PLUGINS.md`).
  Each command that needs kinds loads the shipped set (`languages/`, carried
  in the distribution), the user set
  (`$XDG_CONFIG_HOME/review-helper/languages`, then the directories
  `REVIEW_HELPER_LANGUAGES` lists) and, for a review with a base, the
  repository set once, when it starts; a user
  plugin replaces a shipped one of its name and takes the claims it shares
  with others, and a claim two plugins of one set share is dropped from
  both. A file's kind is `image` by extension (core), else the plugin
  claiming its name, its extension (the longest claimed) or, for a file
  that is not binary, the interpreter of its `#!` line; else `text`.
  `GET /api/tree` sends every file's kind, reading the `#!` lines it needs
  in one `git cat-file --batch`. Load errors and conflicts go to standard
  error when `serve` starts, and to `GET /api/languages`'s `problems`.
  `review-helper languages` lists them.
- **The repository set** (`standards/PLUGINS.md` section 7.3) is read
  through the VCS from the trusted revision (where the review starts on
  its base, or `--repo-languages-rev`), never from the working tree or the
  reviewed head. Each plugin's files are hashed (its content hash) and
  written to a cache directory of the backend's, named by the plugin's
  name and hash (`review-helper-perl/repository/` or
  `review-helper-go/repository/` under `$XDG_CACHE_HOME`), and read and
  run from there; a symbolic link or submodule in one is a load error. Its
  data parts are always used; its runnable parts (render command, page
  module, grammar module, drafter, breakdown guidance) only with
  `--repo-languages` and an entry in the trust record
  (`$XDG_CONFIG_HOME/review-helper/trusted.json`) naming the repository
  (its root commits), the plugin and its hash. Without them the manifest
  fields naming them are left out, so nothing serves or runs them. A
  repository plugin sharing a name or a claim with an installed plugin is
  pending, the installed plugin used, until the human's choice is
  recorded (`languages choose`, a `choices` entry naming both sides'
  hashes); a change on either side makes it pending again. `languages
  trust` and `languages choose` rewrite the record keeping what they do
  not know, renamed into place. `serve` beyond loopback with runnable
  repository plugins warns that their page modules run in every
  reviewer's browser.
- Command errors are for people: they go to standard error with a non-zero
  exit, and name no place in the code (`at FILE line N.` is stripped).
- Git reads run through list-form pipes, never a shell.

### Routes

```
GET  /                       index.html
GET  /static/*               ux/css, ux/js, ux/html assets
GET  /api/review             the review, its commits, notes, discussion, guide, seen marks, viewed files
GET  /api/tree?rev&base      every file at rev, with its kind; with base, what changed since
                             (scope=review&also=P: the review's files only, and every path)
GET  /api/file?rev&base&path one file at rev, at base, the diff, breakdowns, rendered docs
GET  /api/content/:rev/*path raw file content (text, image)
GET  /api/languages          the language plugins loaded, and the problems loading them
GET  /languages/:name/*file  a loaded plugin's page module or highlighter grammar
POST /api/comment            add a comment
POST /api/comment/:id        edit a comment (its author's only)
POST /api/seen               mark a note seen, or a file content viewed, by this reviewer, or not
```

`standards/API.md` specifies every route, its JSON, and the access rules.

---

## 7. CLI

One command, `review-helper`: a POSIX `sh` dispatcher (`bin/review-helper`)
that runs an implementation, `review-helper-<impl>` on `PATH`, chosen by
`REVIEW_HELPER_IMPL` or else the first found walking `PATH`
(`standards/CLI.md`, "The dispatcher"). The Perl backend's command is
`review-helper-perl`; the Perl distribution installs both. Options are parsed
with Getopt::Yath.

```
review-helper <review> [--port N | --port-command CMD] [--listen ADDR] [--allow-host NAME]... [--open]
    [--reviewer NAME] [--repo-languages] [--repo-languages-rev <r>]
                                           serve (shorthand for `serve`)
review-helper serve <review> ...
review-helper note <review> [--flag yellow|red] [--kind <kind>] [--path <p> [--rev <r>] [--lines 3-5,9]]
    --sentence <text> [--detail <text>]
review-helper comment <review> --body <text> [--author <name>] [--parent <id>]
    [--note <id> | --path <p> [--rev <r>] [--lines 3-5,9] [--block <name>]] [--kind explain]
review-helper unflag <review> <note> --reason <text> [--author <name>]
                                           resolve a flag into the journal, archiving its threads
review-helper check <review>               check the review's files
review-helper open-comments <review>       list the open threads, with the lines each is on
review-helper unused-breakdowns [--delete [--force]] [--dummy]
                                           list, delete, or say it would delete, the breakdowns no review uses
review-helper skills path                  print the shipped skills directory
review-helper languages [<review>] [--repo-languages-rev <r>] [--repo-languages]
                                           list the language plugins found: claims, conflicts, problems,
                                           a repository plugin's hash, trust and choice
review-helper languages path <name> [<review>] [--repo-languages-rev <r>] [--repo-languages]
                                           print a loaded plugin's directory
review-helper languages trust <name> --hash <h> [<review>] [--repo-languages-rev <r>]
                                           record the human's trust in a repository plugin
review-helper languages choose <name> --use repository|installed --hash <h> [<review>] [--repo-languages-rev <r>]
                                           record the human's choice in a conflict
review-helper version                      print the standard and implementation versions
review-helper --which                      (the dispatcher) name the implementation it runs
```

A first argument that is a known subcommand is a subcommand; anything else is
a review. A review is named, under the main worktree's `reviews/`, or given
as its directory.

---

## 8. Skills

Four skills ship in `skills/<name>/SKILL.md` (`RULINGS.md`, "Four skills;
explanations on request"). They say only what an agent cannot work out for
itself: where a review lives, what to record and when, and how the page
reads what it writes. The shapes of the files are in `standards/FORMAT.md`,
which the skills point to rather than repeat.

| Skill | Does |
|---|---|
| `review-notes` | Read before writing any code. Create the review for the branch (`review.json`, `/reviews/` in `info/exclude`), then record each note with `review-helper note` as it happens: a yellow flag when a reviewer may object, a red flag for a probable unsolved problem, a journal entry for the rest, anchored to the lines it is about. Also serves a second agent adding its own flags. |
| `review-build` | Bring a review up to date: its target, breakdowns for every content of every changed file (and the content before the range), new anchors for flags whose code changed or was rewritten, the guide, `check`, and the server. Holds the rules for commentary written to be heard. |
| `review-project` | Review a codebase, or part of one, as it lands: deduce points of interest from history, docs, tests, loose ends and issues, record them as notes at the head, break down the files the tour visits, and write a tour of the code as it is (`"mode": "asis"`). |
| `review-feedback` | Answer each open comment and explanation request with `review-helper comment --author <agent>` (never as the human), change the code where asked with notes kept as in `review-notes`, then bring the review up to date as `review-build` does. |

The skills that build or change a review start its server themselves with
`review-helper serve <review>` in the background and give the user the
printed link; they reuse the server they started in the session while it
runs, and serve with `--listen 0.0.0.0` (the token link) when the user wants
to share with others on the network (`RULINGS.md`).

Skills run only `review-helper` subcommands and read-only `git` commands,
and write the review's files. Where the harness supports it, each skill's
frontmatter grants exactly that.

### Install

`skills path` prints the shipped directory. The user symlinks each skill's
directory into `~/.claude/skills` (Claude Code) or `~/.agents/skills`
(Codex), both of which load symlinked skill directories, or asks the agent
to install them. A link always matches the installed tool, so there is no
install command, version stamp, or version check.

---

## 9. Code layout

The repository:

```
standards/   the standard: FORMAT.md, API.md, CLI.md, and PLUGINS.md (language plugins)
ux/          the page (html/, css/, js/) and its unit tests (t/)
skills/      the agent skills, one directory each
languages/   the shipped language plugins, one directory each (files.json, language.json; page.js, render, drafter, breakdowns.md where a plugin has them)
conformance/ checks any backend runs: the CLI checks and the page drive
bin/         review-helper, the dispatcher
perl/        the Perl backend and its distribution (dist.ini, Changes)
go/          the Go backend: one binary embedding ux/, skills/, standards/ and languages/
AI_DOCS/     working documents for upcoming development only
```

Each part keeps what is specific to it in its own `AGENTS.md`. A backend
ships the shared parts in its distribution: `perl/share/` holds committed
symlinks to `ux/`, `skills/`, `standards/` and `languages/`, so a checkout runs as is, and
`dist.ini` follows them so the distribution carries the real files.
`perl/scripts/review-helper` is a symlink to `bin/review-helper`.

The Perl backend, under `perl/`:

```
lib/Review/Helper.pm                 version, standard version, overview POD
lib/Review/Helper/CLI.pm             subcommand dispatch
lib/Review/Helper/CLI/*.pm           one class per subcommand
lib/Review/Helper/VCS.pm             the VCS role: the interface every repository access uses
lib/Review/Helper/VCS/Git.pm         git: locate repo, fixed-option diffs, files and blobs
lib/Review/Helper/Store.pm           a review's directory: read records, write them atomically
lib/Review/Helper/Check.pm           check a review's files against the standard
lib/Review/Helper/Diff.pm            diff text -> hunks
lib/Review/Helper/Kind.pm            the core kinds: images, binary content; text to lines
lib/Review/Helper/Languages.pm       load the language plugins, combine the sets, pick each file's kind, report
lib/Review/Helper/Languages/Plugin.pm one plugin read from its directory, with its load errors
lib/Review/Helper/Languages/Render.pm runs a plugin's render command: the render protocol
lib/Review/Helper/Languages/Repository.pm the repository set: read from the trusted revision, hashed, written out
lib/Review/Helper/Languages/Trust.pm  the trust record: trusted plugins and choices in conflicts
lib/Review/Helper/Util.pm            JSON, UUID, time, share dir, reviewer helpers
lib/Review/Helper/Server.pm          PSGI app, routes
lib/Review/Helper/Manual.pm          user manual (POD)

scripts/review-helper-perl           the Perl implementation's command
scripts/review-helper                symlink to the dispatcher
share/{ux,skills,standards,languages} symlinks to the shared parts
```

Dependencies: Plack, Router::Simple, File::ShareDir, UUID, Path::Tiny,
Cpanel::JSON::XS, Object::HashBase, Role::Tiny, Getopt::Yath, Capture::Tiny
(the port command's output in `serve`). External: `git`. Vendored:
highlight.js, in `ux/js/highlight/`, marked (MIT), in `ux/js/marked/`, and
DOMPurify (Apache-2.0 or MPL-2.0), in `ux/js/dompurify/`.

---

## 10. Not in the first version

Reviewing uncommitted changes (notes may anchor to them, but the page shows
commits). Viewing a review without its repository.
Collaborators with their own links (planned next; see
`PLANNED_TODO.md`). Editing code from the UI. A tool splitter or
parser: the agent writes breakdowns, by design.
Opening a browser on platforms other than Linux and macOS.
