---
name: review-build
description: Bring a review-helper review up to date for committed work (a commit, branch, or PR) - its target, the breakdowns of the files it changed, its flags' anchors, and a guided tour - then serve it so a human can review it. Use when a change made with the review-notes skill is committed and ready, after history is rewritten or a branch merged, or when the user asks for a review.
allowed-tools: Bash(review-helper *) Bash(git show *) Bash(git log *) Bash(git diff *) Bash(git grep *) Bash(git rev-parse *) Bash(git rev-list *) Bash(git merge-base *) Bash(git ls-tree *) Bash(git worktree list *) Bash(git status *) Write Edit
---

# Building a review

A review is a directory of JSON files under `reviews/<name>/` at the root of
the main worktree, written by agents to the shapes `standards/FORMAT.md`
gives (`$(review-helper skills path)/../standards/FORMAT.md`; read it before
writing any). You bring it up to date: the commits it covers, the breakdowns
the page navigates by, the flags' anchors, and the guide. Running this again
after more commits, a rebase or a merge does the same, for what changed.

If there is no review yet (no review-notes skill was used), write
`review.json` as that skill says, asking the user for the range if it is
unclear.

## 1. The target

`review.json` names `head` (a branch or commit) and `base` (what it merges
into). After a merge, the branch name may now cover other work: set `base`
and `head` to the commits of the reviewed range. After a rebase, a branch
name still works; commit ids must be updated.

## 2. Breakdowns

For every text file the commits change that has parts a human navigates by
(subs, methods and functions in code, top-level headings in Markdown),
`reviews/breakdowns/<blob>.json` must exist for each content the file takes
in the range: after each commit that changes it, and as it was before the
range, so its documentation diff has both sides. A blob is the file's id at
a commit (`git rev-parse <commit>:<path>`). Breakdowns are shared by every
review, so skip any that already exist. Their shape and naming rules are
"`breakdowns/<blob>.json`" in FORMAT.md.

- What a unit is, how names are qualified, and where documentation sits
  differ by language; each language's plugin says so. `review-helper
  languages` lists the plugins and the files each claims (its kind);
  `review-helper languages path <kind>` prints a plugin's directory. Before
  writing breakdowns of a kind's files, read the `breakdowns.md` there when
  its `language.json` names one (`breakdowns`).
- For more than a few files, draft them with a script, then correct what it
  got wrong; `check` catches offsets. Keep the script for this project in
  `reviews/drafters/` and improve it as you go. A plugin's `drafter` (named
  in its `language.json`; the Perl plugin's drafts Perl, POD and Markdown)
  is an example to copy there and start from. Read a content with
  `git show <blob>`.
- For a later content of a file, start from the previous breakdown and
  adjust it rather than starting over, so names stay steady.
- Documentation that belongs to no unit (a module's overview, a chapter of
  documentation) gets blocks of its own, `doc_lines` and no `lines`, named
  for what each covers.
- Every line of documentation belongs to a block, so none shows as stray
  code between units.
- Files with no such parts, and generated or vendored files, get none.

## 3. Flags

A flag anchors to exact file contents: any commit where the file has that
content shows it, whichever commit the anchor was made at. For each flag
whose file the range changed after the content its last anchor names, add an
anchor for the file's content at the head (path, blob, the lines that now
hold what it is about) to its `anchors` in `notes/<id>.json`; keep the old
ones. After a
rebase or amend, do the same for every anchor whose content the new commits
no longer have. When a flag's problem is fixed, or the reviewer settled it,
resolve it with `review-helper unflag <name> <id> --author "<your name>"
--reason "<what fixed or settled it>"`: it becomes a journal entry and its
threads are archived. Recolor a flag only when your work worsened it or
changed what it is, setting `reason`; turning it red, remove its id from
every `seen/<reviewer>.json`, so every reviewer sees it again. Never delete a comment.

## 4. The guide

Write `guide.json`: a short tour of the change, played step by step in the
page and often read aloud. A few steps for a small change, rarely more than
a dozen. Each step's `target` opens a file, a block of it, as the file or
its diff, over every commit or one; `highlight` marks the lines it talks
about. Skip what the code makes obvious; go to the points of interest, the
flags among them. Start with what the change is for.

### How the commentary should sound

Up to three short sentences, at most 400 characters, with no code in them:
no backticks, `->`, `::`, `()`, or a sigil before a word (`check` refuses
them). Refer to the highlighted lines; never quote them.

Talk as if you were sitting next to the reviewer, pointing at the screen.

- Use "this", "here", "notice", and "so". Make one point per step.
- Say why before what: the purpose, or what is surprising. Leave out details
  the screen already shows.
- Use plain words. If a term from the code or the spec matters, such as
  "blob" or "breakdown", say what it means the first time.
- Never put a list after a colon, never write "X: A, B, C, and D", and keep
  to one comma list per sentence.
- Read each line as if you were saying it out loud, and rewrite any you would
  stumble over.

Bad, then good:

- Bad: "The highlighted method made this review: one entry carrying the head
  commit's text, the base as its parent, no patch id, and the files of the
  range diff. Above it, the normal path lists every commit, works out merge
  ownership, and drops commits that touch none of the given paths."
  Good: "This method is what builds a squashed review. Instead of walking
  each commit, it pretends the whole branch is one big commit, from the base
  to the head. The method just above it is the normal path, one commit at a
  time."
- Bad: "Red flag: the retry loop has no upper bound, no backoff, and no
  logging, so a failing server causes unbounded requests, CPU load, and
  silent failure."
  Good: "Here is the worry. If the server keeps failing, this loop retries
  forever, as fast as it can. Nothing slows it down or stops it, so it needs
  a limit."
- Bad: "This change adds export and import: a JSON writer, a schema check,
  iteration replacement, and ref pinning, with tests, docs, and a Changes
  entry."
  Good: "This change lets you hand a review to someone else. You export it to
  a file, and they import it into their own copy of the repository. Notice
  that an import never touches their own feedback."


## 5. Check and serve

Run `review-helper check <name>` and fix every problem it lists.

If you already started a server for this review in this session and it is
still running, give its URL again. Otherwise start one: run
`review-helper serve <name>` as a background process, so it keeps running,
and give the user the URL it prints on its first line. If the user wants to
review with others on their network, start it (stopping your earlier one)
with `review-helper serve <name> --listen 0.0.0.0` and give them the URL
with the token, the first one it prints; anyone holding it can read the
review and comment. Stop the server when the user asks.

Tell the user the review is ready, with its URL.
