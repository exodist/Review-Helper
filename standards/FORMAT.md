# The Review Format

The data a review tool and its agent skills exchange: a review is a directory
of JSON files. Any tool, in any language, may read and write the same files
and drive the same skills by implementing the command line in
[CLI.md](CLI.md).

The aim is a standard, sharable base for AI/LLM-assisted code review: plain
files that many tools, skills, and review processes can build on and extend,
and that git can diff, merge, push and pull.

This document is authoritative for everything it covers. The command line the
skills rely on is [CLI.md](CLI.md) and the HTTP API the page uses is
[API.md](API.md). The three make up the standard, versioned as a whole
([CLI.md](CLI.md), "The standard's version").

Conventions throughout:

- Files are UTF-8 JSON. Writing them pretty-printed with sorted keys is
  recommended, so git diffs and merges them line by line; whitespace may
  differ between tools, and no tool depends on it, only on the data the
  file parses to. Writers replace a file by writing a temporary file
  beside it and renaming it over the old one.
- Files written are readable by all, as other files in a repository are
  (mode 0644).
- A tool that rewrites a record (resolving a flag, editing a comment,
  archiving or restoring a thread, marking a note seen or a file viewed,
  anything) keeps every field it does not know, as it was.
- A value of the wrong JSON type (a number where text is expected, say) is
  a problem, but a tool may read it as its language does instead, so tools
  may differ on such a file.
- Timestamps are integer Unix epoch seconds.
- Lines are 1-based. A range is `[first, last]`, inclusive. A range list is a
  JSON array of ranges.
- Paths are repository-relative with `/` separators.
- An **id** names a record: letters, digits, `.`, `_` and `-`, starting with
  a letter or digit. Tools make them unique (a UUID).

## Terms

A **revision** is one recorded state of the repository, named by its full id
(git: a commit sha). The **empty revision** stands for "nothing yet" (git:
the empty tree's id). A **blob** is the id of one exact file content (git:
the blob id, `git rev-parse <rev>:<path>`): every revision where a file has
that content gives the same blob, so line numbers in a blob never move.

## Where reviews live

`reviews/` at the root of the repository's main worktree (git: the first
worktree `git worktree list` gives), shared by every worktree:

    reviews/
      breakdowns/<blob>.json     shared by every review
      <name>/
        review.json              what is reviewed
        notes/<id>.json          flags and journal entries
        discussion/<id>.json     comments and replies
        seen/<reviewer>.json     what each reviewer has seen and viewed
        guide.json               the guided tour

`reviews/` is either ignored by the repository (git: listed in
`.git/info/exclude` or `.gitignore`), or a worktree of its own, with history
unrelated to the code's, when reviews are to be tracked, pushed and pulled.
A review is shared by copying its directory and the breakdowns its files
use (a tarball, say).

One file per record means two writers never write the same file: a reply is
a new file, not an edit of the comment it answers.

## `review.json`

    { "title": "...", "base": "main", "head": "my-branch" }

- `head` (required) names a revision: a branch, a tag or a commit id.
- `base`, when given, names a revision too: the review covers the commits in
  `head` but not `base`, oldest first, each after its parents (git:
  `git rev-list --reverse --topo-order base..head`), starting from where
  `head` left `base` (git: their merge base; the empty revision when they
  have none). Without `base` the review covers `head` alone, starting from
  its first parent.
- `title` is shown in the page.

A review is living: when history is rewritten, or a branch is merged, the
agent updates `base` and `head` (a merged branch becomes the range of its
commits) and re-anchors what the rewrite moved.

## Anchors

An anchor names a file's content and, optionally, lines in it:

    { "path": "lib/Foo.pm", "blob": "<blob>", "lines": [[12, 14]] }

The page shows an anchored thing at every revision where the file at `path`
has that blob. A record carries one anchor per content it is to show on:
when a later commit changes the file, or history is rewritten, the agent adds
an anchor for the new content. Tools do not move lines through diffs.

## `notes/<id>.json`

    {
      "time": 1764000000,
      "color": "yellow",
      "kind": "deviation",
      "sentence": "Skips expiry when TTL is zero.",
      "detail": "...",
      "reason": "...",
      "anchors": [ { "path": "...", "blob": "...", "lines": [[3, 5]] } ]
    }

A note with a `color` is a **flag**: `yellow` when a reviewer may object,
`red` when it is probably a problem still unsolved. One without is a
**journal** entry, for the reviewer's information. `kind` is one of
`deviation`, `assumption`, `self-review`, `test-revealed`, `note` or `other`
(the default). `sentence` (required) is one line; `detail` the full story;
`reason` why the agent last changed the color. A resolved flag (`review-helper unflag`) loses its
`color` and gains `resolved`: `{ "reason", "time", "color" }`, the color it
had; it is a journal entry from then on. Its threads are archived then; one
already archived keeps its `archived` as it was. No `anchors` (or none showing)
means the note is about the whole review; an anchor with no `lines`, about
the whole file.

## `discussion/<id>.json`

    {
      "time": 1764000000,
      "author": "Ann <ann@example.com>",
      "body": "Why a loop here?",
      "kind": "explain",
      "parent": "<id>",
      "status": "open",
      "edited": 1764000100,
      "anchor": { "path": "...", "blob": "...", "lines": [[3, 5]], "block": "foo" }
    }

`author` and `body` are required. `parent` makes it a reply to that comment.
`kind` is `comment` (the default) or `explain`, a request for the agent to
explain what the anchor names. `status` is `open` (the default) or
`resolved`. `archived`, on a comment that starts a thread, is `{ "time",
"by" }`: the thread is archived, kept but hidden until asked for; clearing it
restores the thread. `anchor` is a file anchor, optionally naming a `block` of the
blob's breakdown (a comment on its rendered documentation), or
`{ "note": "<id>" }` for a comment on a note; none means the whole review.
Only a comment's author edits its `body`; an agent answers with a reply of
its own.

## `seen/<reviewer>.json`

    { "reviewer": "Ann <ann@example.com>", "notes": { "<note id>": 1764000000 },
      "files": { "<blob>": 1764000000 } }

The notes a reviewer has seen, and when; and, optionally, the file contents
they have viewed, and when, by blob (`files`, each blob a whole content id).
A view marks a content, not a path: a file changed later has new content,
which is unviewed until viewed in turn. The file name is the reviewer with
each run of characters other than letters, digits, `.`, `_` and `-` made
`-`, then `-` and `.` removed from its start and `-` from its end; when
nothing is left, `unknown`. A yellow flag turned red is unseen again: whoever recolors it removes
its id from every reviewer's file.

## `guide.json`

A list of steps, each

    { "target": { "path": "lib/Foo.pm", "block": "foo", "view": "diff", "commit": "<rev>" },
      "highlight": [[12, 20]],
      "commentary": "..." }

- `target` says what the page shows: a file (`path`), scrolled to a block of
  its breakdown (`block`), as the file or its diff (`view`: `file`, the
  default, or `diff`), showing what changed or the code as it is (`mode`:
  `delta`, the default, or `asis`), over every commit of the review or, with
  `commit`, that commit alone. An empty target is the review's summary.
- `highlight`, optional, marks lines of the file as it is at the commits
  shown.
- `commentary` (required) is at most 400 characters and written to be read
  aloud: no backticks, `->`, `::`, `()`, or a sigil (`$`, `@`, `%`) followed
  by a word character.

## `breakdowns/<blob>.json`

The named parts of one file content a human cares about, for the page to
navigate to and to show their documentation beside them:

    [
      { "name": "foo", "lines": [[40, 62]], "first_line": "sub foo {",
        "doc_lines": [[310, 325]] }
    ]

- Only files with such parts have one, one level only: subs, methods and
  functions in code; named `subtest "name" => sub {...}` blocks in tests,
  named by the subtest; in Markdown, the headings one level below a single
  `#` title (`##` when the file has exactly one `#`, else `#`); in a module
  that is all POD, each `=head1` as a free-standing docs section.
- `name` is unique in the file. A file defining one package, module or class
  names its blocks plainly (`foo`); one defining several qualifies them as
  its language does (`Foo->foo` in Perl, `Foo.foo` where `.` is used).
- `lines` are the block's code; `first_line` is the text of its first line,
  whitespace at the ends aside, to catch an offset.
- `renamed_from`, when given, is the block's name in the previous content of
  the file, so a renamed sub shows as changed rather than deleted and added.
- `doc_lines`, when given, are its documentation wherever it is (POD after
  `__END__`, a comment block above). Blocks may share them: one paragraph
  documenting several subs goes in each one's `doc_lines`. The page shows
  them with the block; where they sit in the file it shows a placeholder.
- A block with `doc_lines` and no `lines` is a **free-standing docs section**:
  documentation that belongs to no sub, such as POD's NAME, DESCRIPTION and
  SYNOPSIS, named for what it covers. The page shows it rendered, and can
  move all such sections before or after the code.
- Not every line needs a block: code between subs shows with no navigation.
  A header (imports), a footer (`__END__`, `__DATA__`) and globals may have
  blocks of their own. Blocks share no code line, and one block's code is
  never another's documentation.

The agent writes breakdowns; tools do not parse code. Every review shares
them, so a file content broken down once serves every revision and review
that has it.

## Diff convention

Line anchors in diffs depend on diff output, so every diff a tool shows is a
unified diff produced, for git, as:

    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    git diff --no-ext-diff --no-color --no-textconv --indent-heuristic \
        --diff-algorithm=histogram --find-renames -U3 \
        --src-prefix=a/ --dst-prefix=b/ <from> <to> -- :(literal)<path>

with `GIT_LITERAL_PATHSPECS`, `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`
and `GIT_ICASE_PATHSPECS` unset.
