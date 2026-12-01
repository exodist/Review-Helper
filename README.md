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
definition: see [How it fits together](#how-it-fits-together) and
[Extending it](#extending-it).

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
- **Documentation beside the code.** Each sub's docs sit before or after it,
  their source and their rendered form side by side, under a bar that folds
  them away.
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

## How it fits together

Review Helper is a few parts that meet at a written standard, so each can be
replaced or added to on its own.

| Part | What it does | What exists |
|---|---|---|
| **The review page** (`ux/`) | The web app you review in. One page for everyone: it talks only to the HTTP API and knows nothing about the server behind it. | One, plain JavaScript, CSS and HTML |
| **Backends** (`perl/`, `go/`) | Each is a pair: the web server that hosts the page and its HTTP API, and the `review-helper` command line the agents use. `bin/review-helper` runs whichever backend is installed (`REVIEW_HELPER_IMPL` picks one; `review-helper --which` lists them). | Perl, the reference implementation (a Plack app, the CPAN distribution `Review-Helper`); Go, a single binary |
| **Language plugins** | What one language needs: which files are in it, how they are highlighted, how their documentation renders and links, and how an agent breaks a file into subs and their docs. | Built (`standards/PLUGINS.md`): every language Review Helper knows is a plugin in `languages/`. Both backends and the page take everything per language from the plugins loaded: those shipped, yours (`~/.config/review-helper/languages`, and the directories `REVIEW_HELPER_LANGUAGES` lists), and a project's own (`.review-helper/languages/` in its repository, read from where the review starts, its parts that run only when you trust them). Rendered documentation is sanitized in the page |
| **Agent skills** (`skills/`) | Teach an agent to keep a review while it works, bring it up to date, review a whole project, and answer your comments, using the command line. | Four: `review-notes`, `review-build`, `review-project`, `review-feedback`, for Claude Code and Codex |
| **The standard** (`standards/`) | The contract between them: a review's files (`FORMAT.md`), the command line (`CLI.md`), the HTTP API (`API.md`). | Version 2 |
| **Conformance** (`conformance/`) | Checks any backend runs to show it meets the standard: the command line and API, and the page driven in a real browser. | Both backends pass them |

Each standard has a required core. Implementations may add their own
extensions; names starting `x-<impl>-` (commands) or `/api/x-<impl>/` (routes)
are never used by the standard, so extensions there cannot collide with it.

## Extending it

- **A language plugin** is the thing you are most likely to want: teach
  Review Helper a language it does not know yet, or more of one it half
  knows. A plugin is files and small programs in any language, not backend
  code, so it works with every backend. `LANGUAGES.md` lists the features a
  language can have; `standards/PLUGINS.md` is the plugin format.
  `review-helper languages` lists the plugins loaded, and
  `review-helper languages path NAME` prints where one is.
    - **For yourself:** put the plugin's directory (named for it, holding
      `language.json` and `files.json`) in
      `~/.config/review-helper/languages/`. A team can share a directory
      of plugins by listing it in `REVIEW_HELPER_LANGUAGES`
      (colon-separated). A plugin you install replaces a shipped one of its
      name. Installing one means trusting it: the HTML its render command
      writes reaches the page with only the page's sanitizer in between.
    - **For a project:** commit it under `.review-helper/languages/` in the
      project's repository, so every reviewer gets it. It is read from the
      revision a review starts from on its base, never from the branch
      under review. Its data (which files it claims, a grammar written as
      JSON) is always used; its parts that run (a render command, a page
      module) only when the reviewer starts the server with
      `--repo-languages` and has trusted that plugin's exact content with
      `review-helper languages trust NAME --hash H REVIEW`. Where it
      overlaps a plugin you have installed, `review-helper languages
      REVIEW` shows the choice, and `review-helper languages choose`
      records yours. The agent asks you these questions; only you answer
      them.
- **A backend** in your own language, if neither Perl nor Go suits you:
  implement `standards/`, serve `ux/` and ship `skills/`, and check it with
  `conformance/`. Name its command `review-helper-<impl>` and
  `review-helper` runs it.
- **Skills** for another agent, or another way of working: they only use
  the commands in `standards/CLI.md`.

## Install

[`INSTALL.md`](INSTALL.md): pick a backend (Perl, the reference
implementation, or Go, a single binary), install it, and link the agent
skills. Every backend needs git and a web browser.

## Repository layout

| Directory | What is there |
|---|---|
| `standards/` | The open standards: the review format, the HTTP API between page and server, the command-line interface, and the language plugin format |
| `ux/` | The review page (JavaScript, CSS, HTML), usable with any backend |
| `skills/` | Agent skills: keep a review while working, bring it up to date, act on comments, review a whole project |
| `languages/` | The language plugins every backend ships, one directory per language |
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
