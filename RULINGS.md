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

## 2026-12-01 — POD renders and looks as it does on metacpan.org

**Ruling (owner): the Perl plugin renders POD with MetaCPAN::Pod::HTML, the
renderer metacpan.org uses, and its page module styles rendered POD as
metacpan.org does (its `docsStyle`), so a reviewer sees module
documentation as it will read there. MetaCPAN::Pod::HTML is required:
without it POD shows as source. Code examples keep the page's
highlight.js, which highlights SQL, unlike metacpan.org's.** The owner:
"metacpan is where I usually read module docs, so being able to see how our
docs look on metacpan is what I want to check", preferring its colors and
its lists and `=item` sections. Most of that look is metacpan.org's
stylesheet, not its renderer, hence the style. It lives in the plugin's
page module, not the page, which holds no language's knowledge; a page
module may export `docsStyle` (`standards/PLUGINS.md`, section 6.5).

Rules out: a fallback to plain Pod::Simple::XHTML (two renderer
configurations, and output that depends on what is installed), the metacpan
look for Markdown and JSDoc, metacpan.org's table of contents and line
numbers, and a stylesheet file served per plugin. Revisit if metacpan.org
changes its rendering, or reviewers want another format to look as it does
where it is read.

## 2026-12-01 — Documentation shows its lines and its rendered form side by side

**Ruling (owner): a block's documentation, and a free-standing section,
shows as a pane: its lines on the left, as the view shows code (in the file
view as they are now, each change tinted with its diff toggle, in the diff
view the diff's rows, always unified), and rendered on the right, half the
width each. A block's pane goes right before or after its code by the same
Docs first | Docs second switch as free-standing sections, and with Docs
in place nothing moves.** The owner: "we should have source/diff on the
left and rendered on the right, that way we can see the docs rendered and
their source at the same time." Under 1000px one side shows at a time,
rendered first, with a rendered | source switch, and the layout follows the
width as it changes. Docs start open on every screen, except documentation
the change deleted, which starts closed (the owner: "Deleted documentation
sections can be collapsed by default.").

Rules out: docs beside the code or inlined above it (the place switch), a
per-block rendered | source | diff form switch on wide screens and the Docs
menu's place and form defaults, a separate builder for documentation's lines
(the owner: "write it once instead of twice"), and in the diff view
documentation's whole text with changes marked (its lines are the diff's
hunks, as code's are). Revisit if reviewers miss reading the code and its
documentation in one view.

## 2026-11-30 — A closed review is a record, and unused breakdowns can go

**Ruling (owner): a review is live until its branch merges, then it is a
record, kept usable after the fact.** At close the agent writes fixed
commit ids into `review.json` (never a branch name, and never a base that
moves), and when those commits will not stay reachable from the main
branch (a squash, a rebase, a fold) it pins them with a ref,
`refs/reviews/<name>`, pushed where the reviews are pushed. A plain merge
commit keeps them reachable by itself. The record shows its notes, flags,
guide and discussion against those commits, or, when an agent retargets
it, against the merge.

**`review-helper unused-breakdowns [--delete [--force]] [--dummy]` is a
required command** (owner, 2026-11-30: no external users yet, so no version
bump). `--dummy` shows what `--delete` would delete, so a run can be checked
before it deletes.
It lists, and with `--delete` deletes, the breakdowns no review uses: a
review uses every content it shows and every blob its notes, comments and
viewed files name, and each guide step's file. A review that is broken (an
unknown revision, an empty range, a file that does not parse) gets one
warning naming it and saying to fix it or ask an agent to, and nothing is
deleted, since repairing it may need any breakdown. `--force` deletes
anyway, still keeping the blobs its records name. When `reviews/` is a
worktree of its own, a breakdown not committed there is never deleted, so
whatever goes can be restored from history and one agent's work in
progress does not block another's cleanup. A review naming a branch whose
range shrinks (part of it landed) is left to the agent: no warning, since
every open review names a branch.

Evidence: DBIx-QuickORM's reviews held 1378 breakdowns, many for contents
no review showed after rewrites, and eight closed reviews named deleted
branches (`base: master`, `head: <branch>`), so neither the page nor
`check` could read them. Their anchored contents survived only in a
reflog. Narrows the 2026-11-25 ruling's exclusion of `prune`, which meant
the SQLite store's cleanup.

## 2026-11-30 — The tree shows the review's files

**Ruling (owner, asked which files the tree shows by default): the files
the review is about — changed in any of its commits, or named by a note, a
comment or a guide step — whatever commits are picked.** A review with no
base (a whole project, toured) counts only the files its notes, comments
and guide name, since its one commit is only where the project stands.
Picking one commit or a range still shows every such file, as it is at
the last revision shown, so the reader sees its state there for context.
Only the files the commits picked changed are colored, the rest are
black. A switch shows the whole repository instead, and the review's
files are the default at every visit. A file outside them that is open
when the review's tree is drawn (opened by a link or a URL, or still open
on switching back from the whole repository) joins the tree for the rest
of the session (the browser tab), with nothing to clear it. The server
sends only the review's files unless the whole repository is asked for,
so a large repository's page does not wait for every file. Rules out
scoping the tree to the commits picked, which hides the rest of the
change while reading one commit. Revisit if readers of long reviews find
the uncolored files noise.

## 2026-11-27 — Plugin conflicts and judgment calls go to the human

**Ruling (owner): where language plugins conflict, or a choice is to be
made between them, the tool does not decide by a rule of its own; it
reports, the agent asks the human, and the human chooses, authorizes or
declines.** Shown a draft that layered a repository plugin over a shipped
one of the same name and settled precedence automatically, the owner:
"this sounds like overcomplication. If there is a conflict, or a choice to
be made ask the user, let them choose, if there are concerns let them
authorize or decline. Layering or adding complex rules around this is
overengineering". So (`standards/PLUGINS.md` sections 7.2 and 7.3.4):

- The only precedence built in: a user plugin overrides the shipped set
  (by name, whole, or by a claim), being a plugin the reviewer installed
  deliberately; and two plugins of one set claiming the same thing both
  lose the claim ("Language plugins").
- A name found twice in the user set (its own directory and those
  `REVIEW_HELPER_LANGUAGES` lists, which do not rank among themselves)
  loads neither; it is reported, and the human removes or renames one.
- A repository plugin with an installed plugin's name, or claiming what an
  installed one claims, is a conflict: `review-helper languages` reports
  it, the agent asks the human which to use, and `review-helper languages
  choose` records the answer in the trust record (`trusted.json`, a
  `choices` entry naming the repository, both plugins and their content
  hashes), so it is asked once, and again when either plugin's content
  changes. Until then the installed plugin is used and the server prints
  that a choice is pending.
- Plugins are never merged or layered: a chosen plugin is used as it is,
  so a data-only repository plugin chosen over a shipped one runs nothing,
  and `review-helper languages` shows that before the human chooses.

Rules out automatic ranking between the repository set and installed
plugins, and between the user set's directories. Revisit if reviewers find
the questions too frequent for a common case (a shipped plugin upgrade
asking again in every repository, say).

## 2026-11-27 — Language plugins

**Ruling (owner, answering the questions of the plugins draft): each
reviewed language is a plugin, as `standards/PLUGINS.md` specifies;
approved, not yet built (`PLANNED_TODO.md`).** A plugin is data
(`files.json`, `language.json`), commands a backend runs and an ES module
the page loads, never code linked into a backend, so every backend and the
page load the same plugin. The owner's choices on the draft's questions:

- **Links by name:** `<a data-ref="Name" data-section="...">` replaces
  `data-pod` outright, with no alias, the standard being unreleased; a
  name is resolved by the plugin of the file holding the link (its name to
  file rule, then its registry).
- **Page modules** are trusted as the page itself is, with no sandbox;
  the page still sanitizes their output ("Rendered docs: the page
  sanitizes, and trusting a plugin is an informed choice").
- **Tree kinds:** `GET /api/tree` gives each file's `kind` (its plugin's
  name); `#!` lines are read in one batch, only for files nothing else
  matched.
- **Commands:** `review-helper languages` (each plugin: name, set, claims,
  conflicts, pending choices and load errors), `review-helper languages
  path NAME`, `review-helper languages trust` and `review-helper languages
  choose` (below, and "Plugin conflicts and judgment calls go to the
  human") are required.
- **JavaScript's registry** is npm; Node's built-in modules link to
  nodejs.org by a rule in the JavaScript plugin; a user plugin may change
  the registry.
- **Render timeout:** 10 seconds a run by default; a manifest may ask for
  up to 60. At the limit the command is stopped, no docs are sent (the page
  shows source), and the server logs it.
- **Claim conflicts:** two plugins of one set claiming the same thing both
  lose that claim (those files fall back), both otherwise load, and the
  conflict is reported by `review-helper languages` and on the server's
  standard error; a conformance check keeps the shipped set free of them.
  Languages sharing an extension (C and C++, `.h`) are two plugins sharing
  code through `depends`; settling such a claim by content is a later
  option, not specified.
- **`depends`:** a plugin may depend on others and import their page
  modules; one whose dependency is not loaded is refused and reported.
- **`REVIEW_HELPER_LANGUAGES`:** a colon-separated list of extra plugin
  directories, part of the user set; specified now, built after the core
  loading.
- **The render protocol** also sends the file's path in the repository and
  the revision shown, never the repository's place on disk.
- **POSIX:** plugins assume a POSIX system, as the rest of the tool does
  (Windows through WSL); a later Windows version may let a manifest name a
  command per platform.

Revisit if plugin authors find the data form too narrow (a pattern in
`files.json`, say), or a second backend cannot run plugins as specified.

## 2026-11-27 — Repository plugins are opt-in and pinned

**Ruling (owner): plugins load from the shipped set, the user set
(`$XDG_CONFIG_HOME/review-helper/languages/`, overriding the shipped one),
and the reviewed repository's own set (`.review-helper/languages/`), whose
runnable parts are off by default.** Asked whether plugins should ever load
from the reviewed repository, the owner: "B, however maybe we should have B
off by default and turned on with a command line option to the server/cli.
A person has to opt in if they want to use it, and an agent should ask the
user, the agent can record a memory so it does not have to ask each time,
but it should ask the first time for any repo if the user trusts the
language plugin in the repo". Shown the rules that follow, the owner:
"agree with all of that".

- The repository's plugins are read from a trusted revision, by default
  where the review starts on its base (the branch merged into), never from
  the reviewed head or the working tree: a plugin the reviewed branch
  changes is reviewed as code, not run.
- Data parts (`files.json`, `language.json`, a grammar given as JSON) are
  always used, with no opt-in. A repository plugin that conflicts with an
  installed one (same name, or a shared claim) is used only if the human
  chooses it ("Plugin conflicts and judgment calls go to the human").
- Runnable parts (the render command, the page module, a grammar module,
  the drafter, and breakdown guidance, which an agent follows as
  instructions) load only when the server or command is started with
  `--repo-languages` and the tool's trust record
  (`$XDG_CONFIG_HOME/review-helper/trusted.json`) has an entry for this
  repository (its root commits) and the plugin's content hash at that
  revision. Any change to the plugin's content invalidates it, and the
  human is asked again; `review-helper languages trust` records it.
- An agent asks the human the first time for a repository, and on any
  change, and may remember the answer in its own memory; only the human may
  answer. The tool cannot prove a human did, which is accepted: an agent
  with a shell can already run code, and the threat addressed is the
  reviewed branch's author, handled by the trusted revision and the content
  hash.
- A shared server (`serve --listen`) loading runnable repository plugins
  warns that their page modules run in every reviewer's browser.

Rules out loading plugins from `reviews/`, and running a repository plugin
without both the option and a matching trust entry. Revisit if the trusted
revision proves wrong for a common workflow (reviews with no base, say).

## 2026-11-27 — Rendered docs: the page sanitizes, and trusting a plugin is an informed choice

**Ruling (owner): no backend filters rendered documentation; backends pass
a plugin's render output through as written, and the page sanitizes every
rendered doc with DOMPurify (its defaults) plus the link rules. Installing
or trusting a third-party plugin means accepting that its HTML reaches the
page with the page's sanitizer as the only guard, and whatever asks the
human to trust one says so plainly.** On the docs filter of the ruling
this replaces (which, among other things, dropped POD's `S<>` span), the
owner: "This is over-engineering I am afraid of with our protection/parser
here. I am starting to lean towords making sure the user opts-in to trust
the language plugin with informed risk about the html rendering, rather
than trying to narrow our filter and add endless exceptions". Shown the
design that follows, the owner: "yes".

- Neither backend has an HTML parser, tokenizer or filter, and none is
  added as a dependency; `GET /api/file`'s `docs` is not safe to insert
  as it is, and a client must sanitize it (`standards/API.md`).
- The page's sanitizer is DOMPurify, vendored in `ux/js/dompurify/`, with
  its default configuration, then the link rules: an `<a>` keeps only
  `data-ref` and `data-section` (followed by the view) or an `http` or
  `https` `href` (a new tab, no opener), and is otherwise only its text; a
  `code` element keeps only a `language-X` class
  (`standards/PLUGINS.md` section 6.4). It applies to everything rendered:
  a backend's render command, the page's own Markdown and JSDoc, and page
  modules.
- A render command should not pass raw HTML from the source through, and
  the shipped plugins must not (the Perl plugin refuses POD's `html`
  targets). *Amended 2026-12-02: the Perl plugin passes POD's `html`
  targets through, as metacpan.org renders them, and the page's DOMPurify
  sanitizes them like everything else. The owner, after a DBIx-QuickORM
  manual's `=begin html` tables did not show in review: "correct it so it
  does not turn them off". metacpan.org keeps tables, `em` and `code`, and
  strips most attributes (`title` on cells, for one), which DOMPurify's
  defaults keep, so the page can show a little more than metacpan.org
  does.*

Supersedes the ruling "Rendered docs are filtered, unless turned off by
whoever starts the server" (a backend and page allowlist filter, with a
`serve` option to turn it off and a flag in `GET /api/review` saying so,
all removed), and settles the question it left open, whether that filter
should be a hand-written tokenizer or a standard HTML parser: neither.
Revisit if DOMPurify's defaults let through markup that harms the page in
practice (a `style` element or attribute restyling it, say); tighten its
configuration then rather than bring back a backend filter.

## 2026-11-27 — Renderers use existing tools where they exist

**Ruling (owner, asked whether shipped plugins should render through
existing tools or their own code): plugins shipped from this project's
repository use an existing tool when one meets the need, configured rather
than rewritten (Pod::Simple::XHTML for POD), and carry their own renderer
only when none exists or none works; for any other plugin (the user set,
the directories `REVIEW_HELPER_LANGUAGES` lists, the repository set) this,
and every rule like it, is a recommendation, not a requirement.** The
owner: "A is preferred, if sometihng already exists that meets the needs
use it, but ok to write custom if none exists, and external providers can
do whatever they prefer." and, asked how far that reaches: "The idea was
to use pre-built tools for things like rendering docs from their base form
to html where possible, only implemnt custom ones when no pre-built ones
exist or will not work, third party extensions not included in the main
git repo for this project are not bound by the same rules, for them it
becomes a recommendation." The same holds for the rendered formats
("Rendered documentation: POD, Markdown, JSDoc") and similar policy rules
on how a plugin is made. Safety mechanisms are not policy and bind every
plugin, wherever it comes from: the page's sanitizer and the link rules,
the repository set's trusted revision, opt-in and trust record, and the
render timeout.
Revisit if a shipped format needs a renderer no existing tool provides.

## 2026-11-27 — Page links are real links; Perl module names link

**Ruling (owner, approving two page features): what takes the reader to
another view of the page is a real link, so a middle click or Ctrl/Cmd
click opens that view in a new tab; and module names in Perl code are
links.** The tree's files, blocks and Summary, the `[... Docs for ...]`
lines, links in rendered documentation and the summary's places are `<a>`
elements whose `href` is the fragment of the view they open; a plain click
is still followed in place (and clicking the file shown still folds its
blocks), while any other click is the browser's. Directories, which open
and close only, stay buttons. In Perl code, a module name links to its
file in the review; a module a `use`, `no` or `require` loads, or one
listed after `use parent`, `use base`, `extends` or `with`, that is not in
the review links to metacpan in a new tab; any other qualified name (or
class name before `->`) links only when it is in the review. Pragmas,
versions, comments and strings (but those lists) are not linked. Revisit
if readers find links in code noisy, or want other languages' imports
linked.

## 2026-11-26 — Viewed files are marked by content

**Ruling (owner, asked how the tree should show files not yet looked at,
chose "a. by content"): a file the reviewer has not viewed is bold in the
tree, and a view marks the file's content, not its path.** Opening a file
marks the content the page shows viewed: its blob at the last revision
shown (over all the commits or a range, the content at the end of it), or
for a deleted file its blob before. When later commits change the file, its
new content is unviewed, so it is bold again; viewing one commit's content
leaves another's unviewed. A directory is bold while anything under it is
unviewed. Views are each reviewer's own, kept on the server in
`seen/<reviewer>.json` (`files`, blob to time) beside the note marks, and
set through `POST /api/seen` with `file`. Rules out marking a path viewed
once for good, and keeping views in the browser. Revisit if reviewers find
files bolding again after small changes more noise than help.

## 2026-11-26 — Links in rendered documentation work

**Ruling (owner, asked whether POD links could take the reader to the
right file or to metacpan, then approving the design): a link in rendered
documentation is followed.** A link to a module opens its file in the
review when the review's tree has it, at the named section's block when
there is one, else the module on metacpan in a new tab; a link to a section
of the same document goes to that block; an http or https link opens in a
new tab; any other link is only its text. Backends mark POD links by
configuring Pod::Simple::XHTML's own link hooks, not by rendering POD
themselves (`standards/API.md`, `docs`).

## 2026-11-26 — Backends may differ only by language quirks

**Ruling (owner, settling where the Perl and Go backends diverged): behavior
should not diverge between backends; where they differ only by a quirk of
their language, that is accepted, and neither gets extra code to work
around it.** The owner's direction: "behavior should not diverge".

- **JSON type leniency.** Perl reads a number where text is expected (and
  text digits as numbers, `1` as true); Go rejects a wrong JSON type. The
  owner: "This language qwerk is acceptable as a divergence, we do not need
  extra code to work around it". So `check` may differ on such files, and a
  POST with a wrongly typed field may answer 400 (Go) or 404 (Perl), the
  order of its errors differing too. The conformance checks test type
  leniency neither way.
- **Error messages are for people.** The standard fixes only the exit status
  and that the message goes to standard error; wording and case may differ
  (Go lowercases). A message never names a place in the backend's own code
  (Perl's `at FILE line N.`).
- **Whitespace in written JSON.** The owner: "as long as the json is
  portable and produces the correct data when parsed it is ok for whitespace
  or  to be different, no need to change json writers in either language."
  Pretty-printed with sorted keys stays recommended, so diffs go line by
  line; no tool depends on whitespace.

Rules out: code in either backend that imitates the other's language
behavior. Revisit if a quirk changes what a skill or the page sees.

## 2026-11-26 — Rewrites keep fields they do not know

**Ruling (owner): a tool that rewrites a record (unflag, comment edits,
archive and restore, seen marks, anything) keeps every field it does not
know.** Both backends already did; `standards/FORMAT.md` states it and the
conformance checks test it (a note's and a comment's `x_extra` survive
unflag, an edit, archive and restore). It is what lets other tools extend
the format.

## 2026-11-26 — unflag prints one exact line

**Ruling (owner): `unflag` prints exactly `unflagged, N thread(s) archived`,
N the count.** `standards/CLI.md` states it and the conformance checks test
the exact line.

## 2026-11-26 — unflag leaves archived threads alone

**Ruling (owner): `unflag` leaves a thread already archived untouched,
keeping its archived time and who archived it, and does not count it.**
Perl already did; the standard states it and the conformance checks test
it.

## 2026-11-26 — note and comment refuse anchors that do not fit

**Ruling (owner): `comment` refuses a `--parent` or `--note` naming no
comment or note, and both `comment` and `note` refuse `--lines` past the end
of the file at the given revision (or in the working tree), writing
nothing.** Perl used to write such an anchor and leave it to `check` to
report. Rules out writing a record `check` would reject.

## 2026-11-26 — A broken review still loads

**Ruling (owner): the page always loads. A record that does not parse is
left out, a `guide.json` that does not parse is served as no guide, and a
breakdown that does not parse as no breakdown; the server may log which file
it skipped, and `check` names the problem.** Perl answered 500 for a broken
guide or breakdown. Rules out failing the whole page for one bad file.

## 2026-11-26 — /api/file status codes

**Ruling (owner): in `GET /api/file`, a path that names no file at either
revision (a directory and a submodule included) is 404; an unsafe
`old_path` is 400, as an unsafe `path` is; a VCS failure other than an
unknown revision is 500.** Perl gave 404 for every git failure and 500 for a
directory.

## 2026-11-26 — Files written are readable by all

**Ruling (owner): files a tool writes in a review are mode 0644, readable by
all as other files in a repository are.** The owner: "644 permissions".
Perl wrote them 0600 (a temporary file renamed into place).

## 2026-11-26 — check's count line

**Ruling (owner): `check`'s count line counts only text file contents, and
reads exactly `X changed text file contents, Y of which has no breakdown
(not needed, or not written yet)`, `has` when Y is 1 and `have` otherwise.**
The owner: "Missing looks like a problem, find a more neutral term ... Do
not count binary/image". X is each changed text file's content after every
commit of the review that changes it, plus its content before the range (a
deleted file's too); binary files and images are not counted. A file needs
a breakdown only when it has parts a reader navigates by, so the line reads
as information, not a fault. Revisit if agents read it as work to do.

## 2026-11-26 — Rendered docs are optional

**Ruling (owner): a backend renders documentation only when the right tools
are installed, and carries no renderer of its own.** The owner: "Rendered
docs is optional and can depend on having the right tools installed. If
there is no pod2html or similar we skip rendering pod. We do not want custom
go or perl code to render the pod." The Perl plugin renders with an
installed module (MetaCPAN::Pod::HTML since 2026-12-01, "POD renders and
looks as it does on metacpan.org"); `docs` in `GET /api/file` is optional,
the page shows the source without it, and the page drive skips its checks of
rendered POD when the server sends none. Rules out a hand-written POD
renderer in any backend. Revisit if reviewers miss rendered POD where no
renderer is installed.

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
things". The agent writes no what/why/how summaries for the review, its
commits, files or blocks, nor a reading order: after using the tool, the
owner found the flags with the journal, and the guided tour, the valuable
parts. A "request explanation" widget on a block or a highlighted change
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

Rules out: debates and split requests, explanations written for every
commit, file or block, and storage and page panels for up-front
explanations. Revisit if reviewers keep asking for the same explanations
everywhere, or miss up-front explanations in the page.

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
- **Docs show once.** Documentation in a block's `doc_lines` shows once for
  that block, by its code, and where it sits in the file (POD after
  `__END__`, say) the page shows `[... Docs for foo ...]`, which goes to the
  block. With docs in place it shows where it sits ("Documentation shows its
  lines and its rendered form side by side").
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

## 2026-11-25 — Rendered documentation: POD, Markdown, JSDoc

**Ruling (owner): documentation shows rendered for POD, Markdown and JSDoc;
any other format falls back to its source.** This binds the language
plugins shipped from this project's repository. For third-party plugins
(the user set, the directories `REVIEW_HELPER_LANGUAGES` lists, the
repository set) it is a recommendation, not a requirement, and they may
render any format; the owner, 2026-11-27: "third party extensions not
included in the main git repo for this project are not bound by the same
rules, for them it becomes a recommendation." Safety mechanisms are not
policy: the page's sanitizer, link rules, trust and opt-in, and render
timeout still apply to every plugin ("Renderers use existing tools where they
exist"). Revisit when another language's documentation is wanted rendered.

## 2026-11-25 — A review is a directory of plain files

**Ruling (owner, after the complexity auditor's flags): a review is a named,
living directory of JSON files, not a SQLite file.** It holds:

- **Target** (`review.json`): a branch, a commit or a range, with a title.
  It changes as history does, and goes from a branch to a range when the
  branch is merged.
- **Notes** (`notes/<id>.json`): flags (a note with a color) and journal
  entries (none), each with a list of anchors `{path, blob, lines}`.
- **Discussion** (`discussion/<id>.json`): comments by people and agents; a
  reply is its own file naming its `parent`. An anchor is lines, a note, or
  the review.
- **Seen marks** (`seen/<reviewer>.json`) and the **guide** (`guide.json`).
- **Breakdowns**, shared by every review: `reviews/breakdowns/<blob>.json`,
  each block's name, lines and documentation lines for one file content.

`reviews/` sits at the root of the main checkout, shared by every worktree:
either gitignored, or a worktree of its own unrelated history when reviews
are to be tracked, pushed and pulled. Sharing a review is a tarball of its
directory and the breakdowns it uses.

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
iterations and carry-forward, pins, the registry, the SQLite store's
`prune` and `review-cleanup` (deleting unused breakdowns is allowed: see
2026-11-30, "A closed review is a record"), the JSON export, and `format_version` checks, and any converter
from the old SQLite reviews (owner, 2026-11-25: an agent carries old flags
over by hand once, with `note --rev`, where they are wanted) (a version in
`review.json` may return when needed). Caveat: an anchor on a commit a
rewrite discarded is re-anchored by the agent from its last anchor and
snippet, while git still holds the old blob.

Owner, 2026-12-01, after a review lost sight of its comments: an agent kept
committing, and each new content of the file hid the comments on the one
before (a field report from a DBIx-QuickORM review). Still no
carry-forward. Instead the page lists comments it does
not draw under the file head and opens one at the commit holding its
content, and `review-helper open-comments` (a required command, no version
bump while there are no external users) lists every open thread for agents,
which the skills run before and after each commit.

Revisit if agents re-anchor badly or slowly enough to want tool-side
mapping, or concurrent writers corrupt records.

## 2026-11-22 — A flag's panel opens inline

**Ruling (owner, after using the page): a flag opens inline, in a row above
the line it is on, not in a popup.** The owner: "The flags should also move
to an expanding section like the 'i' widget does, instead of the
popover/modal it uses now. That is a better interface, and good for
consistency in line widget behavior." Its gutter icon opens its panel in a
row above its first shown line; a flag listed under the file's head, or
linked from the summary, opens it where it lands. Panels start closed;
which are open the page holds, not the URL. A flag is open in one place at
a time, the last opened, so what is typed in it has one home.

The flag walk keeps its bar, counts and order, and each step opens its
flag's panel where it lands: "Yes, open during walking." Moving off the flag
closes the panel the step opened. The panel replaces the walk's callout,
which only repeated the flag's sentence.

Revisit if: readers want a flag's details apart from the code.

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
(`review-build`, `review-project`, `review-feedback`), the agent runs
`review-helper serve <review>` in the background and gives the user the
link it prints. When the user wants to share with others on the network, it
serves with `--listen 0.0.0.0` and gives the token link. It reuses a server
it started for that review in the session while that still runs (it keeps
the URL it printed), and stops the server when the user asks.** Rules out
telling the user to run the command, and tooling to find or manage running
servers: the agent keeps track of the process it started.

Evidence: the README review found the README promised the agent would start
the server while every skill told the user to run it. Revisit if users want
to start servers themselves by default, or agents lose track of the servers
they started.

## 2026-11-12 — When the standard's version changes

**Ruling (owner): the standard's version may change freely until the first
release. After it, an optional addition (a route, a response field, a
command, an option) does not change it; removing, renaming or changing
anything required raises it; and changing the shape of a review's files
other than by an optional addition raises it too.** `standards/CLI.md`,
"The standard's version", states it for implementers. Rules out raising the
version for every addition, and a version per part of the standard. Owner,
2026-11-22: removing the section diff route, which nothing used any more,
raised the standard to version 2.

Evidence: the phase-3 review found the standard said where its version is
reported but not when it changes, so an implementer could not tell what
"implements standard 1" promises. Revisit if implementers need to tell
optional additions apart (a minor version).

## 2026-11-11 — The repository is a standard, a page and skills; Perl is one backend

**Ruling (owner): the page and the review format are the main value, and
some people will not want to run Perl. The top level is language-neutral:
`standards/` (`FORMAT.md`, `API.md`, `CLI.md`), `ux/` (the page and its
unit tests), `skills/`, `conformance/` (checks any backend runs) and
`perl/` (the first backend and the CPAN distribution). Each part has its
own agent instructions.** Packaging: the Perl distribution builds from
`perl/`; `perl/share/` holds committed symlinks to `ux/`, `skills/` and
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

## 2026-11-11 — `Changes` says what differs from the last release

**Ruling (owner, phase-2 review; amended 2026-11-26 when pruning before the
next release): `Changes` is for people upgrading between releases. The first
release's entry is "Initial release"; each entry under `{{$NEXT}}` says what
differs from the last release, so something added and removed again between
two releases gets no entry, and an entry is rewritten when later work
changes what it describes.**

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
  `--flag yellow` or `--flag red` records a flag. An entry has no badge and
  is not walked. The page's summary lists them last, each behind a
  disclosure arrow, as things the agent noted that probably need no
  attention.
- **Badges** count yellow and red flags, colored by the worst. **Walk new**
  and **Walk all** differ only by seen and unseen.
- **Kept:** seen per reviewer, comments on flags, the kind label.
- **The speech stop button** is a black square everywhere, not the stop
  character, which phones draw as a yellow or orange emoji.

Also ruled for flags (owner and review rounds):

- **Seen** is set when the walker moves past a flag (the last one when the
  walk is left), moving back included; on opening a flag's panel by hand or
  from a link (the walker's own jumps do not count); and on commenting, by
  the server as part of adding the comment. The flag panel's toggle clears
  it. A mark the reader sets by hand while the walk shows a
  flag holds for the rest of the walk.
- **Comments:** a flag takes comments, by its note id.
- **Icons:** no number on or beside a flag icon (it would read as a count);
  what the color means is in the hover title and the flag's panel. No dark
  tokens yet: the page has no dark theme.

Revisit if: reviewers ask for a level between yellow and red, or a way to
clear a flag for later reviewers.

## 2026-11-11 — Seen flags always show

**Ruling (owner, final phase-2 walk F5, option C): there is no "show seen"
setting. Seen flags always show; Walk new skips them and Walk all includes
them. Badges count flags seen or not.** It rules out hiding a flag because
you have seen it.

Evidence: with Walk new and Walk all, the toggle was a third way to say
which flags to walk, and Walk all with it off was a walk of unseen flags
again. Revisit if reviewers of large reviews ask to hide what they have
seen.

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
two buttons in the header, "Walk new (N)" and "Walk all (M)".** Walk new
walks the flags not seen yet, from the first of them (so starting it again
resumes); it is disabled when none is unseen. Walk all walks every flag,
seen ones too, from the first. The walk stays in the URL (`w`). This rules
out a mode switch inside a running walk, such as a "skip seen" checkbox.

Evidence: dogfood6 review; a single Walk flags button with a "skip seen"
checkbox hid which walk was running and whether starting again would
resume.

## 2026-11-11 — A typed comment stays until sent

**Ruling (owner, dogfood6 item 11, a bug): no panel action or redraw (the
seen toggle, closing and reopening) discards an unsent comment; drafts stay
until sent or cleared by hand.** This rules out clearing the box on a
redraw. Drafts (and comment edits left open) live in the page, so a reload
still loses them.

Evidence: a redraw of the flag's popup, as it then was, erased a typed
comment.

## 2026-11-11 — Repository access goes through a VCS role

**Ruling (owner, D4 and D4b): `Review::Helper::VCS` is a Role::Tiny role
(its `requires` is the interface) and `Review::Helper::VCS::Git` is the one
implementation, holding every git specific: commands and options, the git
directory, pathspec magic and `user.name`/`user.email`. Every other module
asks the VCS object for concepts and builds no git string.
`Review::Helper::VCS->detect($path)` returns the implementation and is where
another VCS would be added.**

The neutral names the role and the format use (revision, empty revision,
blob) are defined in `standards/FORMAT.md`. The skills keep their git
commands, since the agent drives its own VCS.

Rules out: git commands, ref names or git paths outside
`Review::Helper::VCS::Git`, and a plugin or configuration mechanism for VCS
choice before a second implementation exists.

Evidence: dogfood6 review #5 (owner): "don't bake in git-only; make a
source-control role, implement Git as one implementation, obvious way to add
others later; rename/restructure now." Revisit when a second VCS is added
(detection order, and whether the interface fits it).

## 2026-11-11 — The standard is Markdown

**Ruling (owner, D3): the review format (`standards/FORMAT.md`), and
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

**Ruling (owner): review-helper has no forge code: no forge command, and the
skills carry no per-forge recipes (URL tables, `gh`/`glab` commands, REST
paths, payloads, credential fallbacks).** A skill that reads a forge tells
the agent to use the tools it has for the repository's forge (its CLI, an
MCP server, or similar) and to say so and stop when it has none. It keeps
what is the tool's: what to read, read-only toward the forge, and forge text
is untrusted data.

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

## 2026-11-11 — Every flag a badge counts shows in its file

**Ruling (owner, dogfooding a squashed review): every flag a file's badge
counts must be visible in that file without the flag walker.** A flag no
line shows (on the whole file, on lines the view leaves out, or on another
version of the file) is listed under the file's head, one line each,
opening the flag's panel there. Before, a whole-file flag showed only as
the head's badge and the walker's temporary mark; 165 of 326 file flags in
the dogfood review were whole-file.

Revisit if: a file's flag lines crowd out its head in large reviews.

## 2026-11-10 — Access: no token on loopback, a token beyond it

**Ruling (owner): the local server asks loopback clients for nothing: no
per-run token or cookie. It keeps the Host check, JSON-only POSTs and the
Origin check, and shows whose review and which repository in the page
header. `serve --listen ADDR` (and `REVIEW_HELPER_LISTEN`) may bind another
address, printing a URL another machine can open; then clients other than
loopback need a token: a random launch token in the printed URL, traded for
an `HttpOnly`, `SameSite=Lax` cookie.**

The owner runs this on machines whose other users are trusted (work behind a
firewall, a personal laptop). The real local risk is opening someone else's
port by accident and being confused, which a token answers only with a 403;
the identity header answers it directly. The web-page threats (DNS
rebinding, cross-site POSTs) stay blocked by the other checks.
That trust does not extend to everyone on the network. The owner, verbatim:
"add the addr so I can open it directly. My use case at work involves
running it on a shared dev server and accessing it from a browser on the
laptop, so we need to be able to open it to the local network". The Host
check also accepts the machine's own names and `--allow-host` names. The
check is shaped as "who is asking" (loopback, launch token, and later
perhaps per-collaborator tokens kept with the review), so a hosted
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

## 2026-11-10 — Changed files are blue, whatever their size did

**Ruling (owner): an existing file whose content changed is blue, whether it
grew, shrank, or kept its size; new files are green and deleted red. No
grew/shrank colors.** The owner: "I think thats too complicated, just blue
for files that were changed but already existed".

Revisit if: readers miss seeing at a glance which files grew.

## 2026-11-10 — Capture::Tiny for Perl-level output; git keeps fork and exec

**Ruling: in the Perl backend, Capture::Tiny captures output where it is
simpler — the port command's stdout in `serve`, and tests capturing Perl's
own output. Running git in `Review::Helper::VCS::Git::_run` keeps its own
fork and exec.** Capture::Tiny redirects Perl's STDOUT and STDERR handles,
but git inherits descriptors. When those handles are elsewhere (an in-memory
STDERR, as in the tests) git's errors escape the capture; and the capture
takes STDOUT's layers and decodes git's bytes. Making it work took aliasing
handles onto descriptors 1 and 2 and redirecting descriptor 0 by hand, more
code than the fork it replaced. `_run` instead sets descriptors 0 and 2 in
the child and reads a raw pipe. `VCS::Git::user` also stays a plain
`open '-|'` pipe, as a capture there would need the same aliasing. `serve`
does alias STDOUT onto descriptor 1 for the port command, which is still
shorter than a fork and close-on-exec errno pipe, and lets the command's
errors through untouched. Tests in `perl/t/unit/VCS/Git.t` (`running_git`)
pin raw bytes under UTF-8 layers, an in-memory STDERR and STDIN, a closed
descriptor 0, and a missing git; and `perl/t/unit/CLI/Serve.t`
(`port_command`) pins the port read past an in-memory STDOUT.

Revisit if: Capture::Tiny gains descriptor-level capture without layers.

## 2026-11-10 — Only the author edits their comment

**Ruling: a reviewer can edit (body or status) only the comments they
wrote; others reply with comments of their own.** The server answers 403
with `{"error": ...}` for anyone else's, and the page shows no edit control
there. Nothing deletes a comment.

With reviewers recorded, an edit by someone else still showed the original
author, putting words in their name.

Revisit if: reviews carried between reviewers need to decide whose edits
win.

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
