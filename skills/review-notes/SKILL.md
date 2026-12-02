---
name: review-notes
description: Keep a review-helper review while writing code - create the review when work starts, and record points of interest for the human reviewer as they happen (wrong assumptions, deviations from a plan or spec, misunderstandings exposed by tests, corrections made in self-review, anything the reviewer should notice). Read this BEFORE writing any code for a change that will be reviewed with review-helper, and keep doing it for the whole task. Also for a second agent adding its own flags to an existing review.
allowed-tools: Bash(review-helper note *) Bash(review-helper check *) Bash(review-helper open-comments *) Bash(git rev-parse *) Bash(git worktree list *) Bash(git branch *) Write Edit
---

# Keeping review notes

A human will review this work with `review-helper`. A note that needs their
judgment becomes a **flag** beside the lines it concerns; every other note
is a **journal** entry, listed in the review's summary for their
information. The context behind a note only exists while you work: record
each one **when it happens**, not at the end.

## Start the review

Before the first change, make sure the work has a review: a directory under
`reviews/` at the root of the repository's **main** worktree (the first
entry of `git worktree list`), shared by every worktree. Name it after the
branch, unless the user names it.

- If `reviews/<name>/review.json` exists, use it.
- Otherwise write it: `{"title": "<short name of the change>", "base":
  "<the branch this work will merge into>", "head": "<this branch>"}`. Its
  shape is in `standards/FORMAT.md` (`$(review-helper skills
  path)/../standards/FORMAT.md`).
- Unless `reviews/` is already ignored or is a worktree of its own (ask the
  user if unsure), add `/reviews/` to `$(git rev-parse
  --git-common-dir)/info/exclude`, so reviews never end up in a commit.

Run `review-helper check <name>` once to confirm it is well formed.

The review's notes are the agents': you may correct one you wrote in place
(its `notes/<id>.json`), recolor it with a `reason`, or delete your own
duplicate. When you turn a yellow flag red, remove its id from every
`seen/<reviewer>.json`, so every reviewer sees it again. Once a note has comments or seen marks, correct it rather than
delete it, and say in a comment on it what changed. Leave notes other agents
wrote alone.

## What to record

Record a note whenever:

- **An assumption proved wrong**: about the code, an API, the data, the
  user's intent. Include what you believed and what was true.
- **You deviated** from the plan, spec, architecture, or the user's words,
  and why.
- **A test exposed a misunderstanding**: not every red test, only ones that
  changed how you understood the problem.
- **Self-review or code review corrected something** that a reviewer of the
  final code would not otherwise know was once wrong.
- **A point deserves attention**: a subtle invariant, a non-obvious
  tradeoff, a place you are unsure about, a workaround for something
  external.

Record only what a reviewer would need. Do not record routine progress, typo
fixes, or things the code and its comments already make obvious.

## Flag or journal entry

- **Yellow flag** (`--flag yellow`): a reviewer may object: a decision you
  made, a deviation, or a problem you solved in a way you are not sure will
  be accepted.
- **Red flag** (`--flag red`): probably a problem, still unsolved. Nothing
  you solved is red.
- **Journal entry** (no `--flag`): everything else: worth knowing, but no
  one is likely to object.

One flag per decision. A finding from a review-and-fix round is a journal
entry, unless the fix changes behavior a reviewer should check.

## Kind

Where the note came from; `other` when none fits, and the default:
`deviation`, `assumption` (one that proved wrong), `self-review`,
`test-revealed`, `note` (a point worth the reviewer's attention).

## How

```
review-helper note <name> [--flag yellow|red] [--kind <kind>] \
    [--path <file> [--rev <commit>] [--lines 12-20]] \
    --sentence <one sentence> [--detail <text>]
```

- `--path` (relative to the repository root) anchors the note to the file;
  `--lines` to lines of it. Without `--rev` it anchors to the file as it is
  in the working tree now, so record it while the lines are fresh, even
  before committing. Without `--path` the note is about the whole change.
- `--sentence` is what the reviewer sees first: one plain sentence.
- `--detail` is the full story: what you expected, what happened, what you
  did, and what the reviewer should check.

Example:

```
review-helper note my-branch --flag red --kind deviation --path lib/Foo/Cache.pm \
    --lines 40-52 \
    --sentence 'Expiry is skipped when TTL is zero, contrary to the spec.' \
    --detail 'The spec says TTL 0 expires immediately. Three callers in lib/Foo/Session.pm pass 0 to mean "never expire", so this keeps their behavior; changing them is out of scope. The owner should decide whether the spec or the callers change.'
```

A note anchors to the file's exact content. When later work changes lines
a flag points at, the review-build skill moves it; you need not.

The reviewer may comment while you work. Before and after each commit, run
`review-helper open-comments <name>`, and answer anything new as the
review-feedback skill says.

## A second opinion on a review

Asked to review an existing review's change, read its commits and record
your own flags on them with `--rev <commit>`: red for a suspected problem,
yellow for a choice the author may defend. Add no journal entries and change
nothing else.

## Writing style

Short sentences, plain words. The reviewer reads dozens of these; make the
first sentence carry the point.

## Documentation the reviewer reads

The review page renders the documentation beside the code it documents. In
Perl POD, name the language of a large code example where practical:
`=for highlighter language=sql` (or `perl`, `json`, `bash`, ...) on its own
paragraph before the verbatim block. It holds for the blocks after it until
the next `=for highlighter`. Leave short snippets and `C<...>` alone.
