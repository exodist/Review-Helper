---
name: review-feedback
description: Act on the discussion in a review-helper review - answer comments and explanation requests, change the code where asked, and bring the review up to date. Use when the user says to act on review feedback, or that a review has comments or questions.
allowed-tools: Bash(review-helper *) Bash(git show *) Bash(git log *) Bash(git diff *) Bash(git grep *) Bash(git rev-parse *) Bash(git worktree list *) Bash(git status *) Write Edit
---

# Acting on review feedback

Reviewers comment in the review's discussion: `reviews/<name>/discussion/`,
one JSON file per comment (shapes in `standards/FORMAT.md`). You answer each
one there, change the code where they ask, and bring the review up to date
so they can see what happened.

## Find what needs an answer

```
review-helper open-comments <name>
```

lists every open thread, oldest first, whichever version of a file it is
on: its id and author, what it is on (the review, a flag, or lines or a
block of a file's content), those lines from the content it was written
on, its body and its replies. A thread needs your answer when it has no
reply after its last human comment. The command cannot tell people from
agents: skip the threads you started, and those whose last comment is
yours. Read the code a comment points at, at the content it names (`git
show <blob>`), since the file may have changed since.

The reviewer may comment while you commit: run it again after each commit,
and answer what came in meanwhile.

## Answer

```
review-helper comment <name> --author "<your agent name>" --parent <id> --body <text>
```

Always give `--author` your own name (for example `Claude`), so your answer
is never taken for the reviewer's words.

- **Explanation requests** (`"kind": "explain"`): explain what they are on:
  what it does, why it is needed, and how it works, in plain sentences. Say
  where the code is if you point at other code.
- **Questions**: answer them; say when you are unsure.
- **Change requests**: say what you changed and in which commit, or why you
  did not.
- **A flag your change resolved, or the reviewer settled**: unflag it, as
  the review-build skill says, after your reply.

Do not mark comments resolved; the reviewer does.

## Change the code

Before changing code, follow the review-notes skill and record notes as you
work, exactly as for the original change. What a fix round finds and fixes
is a journal entry, unless the fix changes behavior the reviewer should
check. Commit the changes; never rewrite or squash commits the reviewer has
seen unless the user asks.

## Bring the review up to date

Follow the review-build skill: its target, the breakdowns of the new
content, the flags' anchors, and the guide where the change deserves a step.
Then check the review and give the user its URL again.
