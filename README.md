# Review Helper

A web app for reviewing code that an AI agent wrote.

Code review is the bottleneck of any agentic workflow that is not
review-free "vibe" coding. Review tools are still built for humans reading
human-written code, and they were never great at that either.

Opinion swings between two extremes: let the AI review all the code, or have
humans read every line. Neither works. There is too much code for a human to
read the trivial parts, and an agent reviewing its own work will not catch
itself going off the rails. Review Helper aims to close that divide: point the
human at the parts that matter or look questionable, without burying them in
volume and trivia.

The tool is new and still finding that balance. Expect it to try a few
things along the way; this is the place for those trials.

**Review Helper is a language-agnostic standard first.** The review format,
the HTTP API the page uses and the commands the agent skills
run are all specified in `standards/`, so a backend in any language can
serve the same page and run the same skills, checked by `conformance/`.
The Perl code in `perl/` is the reference implementation, not the
definition: see [Standards](#standards) and [Backends](#backends).

## Key ideas

- **A journal.** While it works, the agent notes what a reviewer will need to
  know. Notes a reviewer may object to are **flags** beside the lines they
  concern; the rest is a journal to read if you want.
- **A guided tour.** The agent presents the change step by step, opening each
  place and highlighting the lines that matter, read aloud if you like.
- **The code, not a diff.** You browse the repository at the review's commits
  and read each file as it is, its changes tinted, each one able to show its
  diff in place. Documentation sits beside the code it documents.
- **Explanations on request.** Nothing is explained up front; ask the agent
  about any sub or change and it answers in the review's discussion.
- **Plain files.** A review is a directory of JSON files: easy to read, keep
  out of git, track in git, or hand to someone.

## How it works

1. Before making the change, your agent starts a review and records notes as
   it works, using the `review-notes` skill.
2. When the work is committed, it brings the review up to date with
   `review-build` (`review-project` for a whole project or one area of it):
   it breaks each changed file down into its subs and their docs, moves its
   flags onto the final code, and writes the guide.
3. The agent starts a small web server for that review and gives you its
   link. Ask it to share the review and it serves it on your network
   instead, with a link holding a token that others can open.
4. Comment on the page, or ask for explanations. With `review-feedback` your
   agent answers there, changes the code, and brings the review up to date.

The servers are throwaway and self-hosted: one per review, started by the
agent when you need it. Nothing leaves your machine unless you ask.

## The review page

![A file of a review: its changes tinted, docs beside the code](docs/screenshots/file.png)

- **A tree of the change.** Files and directories, colored by what the
  commits did, and under the file you open, its subs. Pick all of the
  review's commits, one, or a range; **Delta** shows what changed, **As is**
  shows the code as it is.
- **Each file as it is.** Changes are tinted, and each has its own toggle to
  show its diff in place; or read the whole diff, unified or side by side.
- **Documentation beside the code.** Each sub's docs sit beside it or above
  it, rendered, as source, or as a diff, under a bar that folds them away.
- **Flags** mark what the agent thinks needs you: yellow for a decision you
  may question, red for a probable problem. **Walk new** visits the ones you
  have not seen yet; **Walk all** visits every one.
- **Play guide** walks you through the change step by step.
- **Listen instead of read.** The guide, the flag walk, and the agent's
  notes can be read aloud by speech synthesis.
- **Comments** go on a line, a change, a sub, its docs, a flag or the whole
  review, and can ask the agent for an explanation. Threads fold to a line.

Walking the flags:

![A flag during a flag walk](docs/screenshots/flag-walk.png)

## Status

**Early version.** Some key features are still to come, and Review Helper
is not ready for daily use. Expect changes between releases, including to
the commands, the review page and the review format.

Works now:

- Agents keeping a review with notes while they work, and bringing it up to
  date for the finished work
- The review page and its web server, shared on your network through a
  token link
- Comments and explanation requests the agent answers in the review

Coming soon:

- Talking to the agent live from the review page
- A central server, for organizations that want reviews kept in one place
  instead of on one-off servers

## Standards

The page, the review format and the skills do not depend on any one
language. What a backend must do is written down in `standards/`:

| File | Defines |
|---|---|
| `FORMAT.md` | A review's files: what is reviewed, notes, discussion, seen marks, the guide, and the breakdowns of files |
| `API.md` | The HTTP API between the review page and its server |
| `CLI.md` | The `review-helper` commands the skills rely on, and how `review-helper` picks a backend |

Each standard has a required core. Implementations may add their own
extensions; names starting `x-<impl>-` (commands) or `/api/x-<impl>/` (routes)
are never used by the standard, so extensions there cannot collide with it.

## Backends

`perl/` is the reference implementation: it reads and checks reviews,
anchors notes and comments to git, and serves the page. It is a Perl 5.36
Plack app, shipped as the CPAN distribution `Review-Helper`. The Go backend
in `go/` is a second implementation, a single binary.

Other backends can follow and be checked against `conformance/`.
`review-helper` picks the backend named by `REVIEW_HELPER_IMPL`, or else the
first one installed on your `PATH`; `review-helper --which` lists those it
finds and marks the one it uses.

## Install

[`INSTALL.md`](INSTALL.md): pick a backend (Perl, the reference
implementation, or Go, a single binary), install it, and link the agent
skills. Every backend needs git and a web browser.

## Repository layout

| Directory | What is there |
|---|---|
| `standards/` | The open standards: the review format, the HTTP API between page and server, and the command-line interface |
| `ux/` | The review page (JavaScript, CSS, HTML), usable with any backend |
| `skills/` | Agent skills: keep a review while working, bring it up to date, act on comments, review a whole project |
| `perl/` | The Perl backend, the reference implementation |
| `go/` | The Go backend, a single binary |
| `conformance/` | Tests any backend can run to check it meets the standards |
| `bin/` | `review-helper`, one command that runs whichever backend is installed |
| `docs/` | Images for this README |

## Good to know

- **Where reviews live.** Each review is a directory under `reviews/` at the
  root of your repository's main worktree, kept out of git through
  `.git/info/exclude`. Make `reviews/` a worktree of a branch of its own to
  track reviews in git and push and pull them.
- **Git only, for now.** The backend reads the repository through a
  version-control interface with git as its first implementation.
- **Sharing.** Copy a review's directory, with the breakdowns it uses, or
  share the branch holding `reviews/`.
- **Access.** On your machine the page needs no login. Shared on the network
  (served with `--listen`) it needs the token in the link; anyone holding the
  link can read the review and comment.
- **Agents.** The skills work with Claude Code and Codex.

## For agents and contributors

- `AGENTS.md`: how the project is organized and its rules; `perl/` and
  `ux/` have their own `AGENTS.md` too.
- `ARCHITECTURE.md`: the design.
- `LANGUAGES.md`: the features each reviewed language gets, and adding one.
- `RULINGS.md`: the owner's decisions and why.
- `PLANNED_TODO.md`: planned work.
- Tests: `perl/AGENTS.md`, "Testing" (they need git 2.32 or later, node 18
  or later, and for the page checks node 22.13 or later and Chrome or
  Chromium);
  `conformance/README.md` for checking any backend.

## License

Copyright Chad Granum. Free software; you can redistribute it and/or modify
it under the same terms as Perl 5 itself.
