# The Review Helper command line, standard version 2

The commands the agent skills (`skills/`) rely on, and how one command name
reaches any implementation. An implementation that provides the required
commands below drives the same skills and reads and writes the same reviews, whatever language it is written in.

The standard has three parts, versioned as a whole: the review
format ([FORMAT.md](FORMAT.md)), the HTTP API the page uses
([API.md](API.md)), and this command line. `version` reports it.

## The standard's version

The standard is versioned as a whole; this is version 2. Until the first
release it stayed 1 and changed freely. After it:

- An optional addition (a route, a response field, a command, an option)
  does not change the version.
- Removing, renaming or changing anything required raises it.
- Changing the shape of a review's files ([FORMAT.md](FORMAT.md)) other
  than by an optional addition raises it too.

## The dispatcher

Skills and people run `review-helper`. It is a short POSIX `sh` script
(`bin/review-helper` in the repository, installed with every
implementation) that runs an implementation found on `PATH`:

- An implementation is an executable regular file named
  `review-helper-<impl>` in a `PATH` directory, where `<impl>` is its name:
  one or more letters, digits, `_` and `-`. A file whose name has any other
  character after `review-helper-` (`review-helper-x.bak`), a file that is
  not executable, and a directory are passed over. `PATH` is walked in
  order, and within a directory the files are taken in the order the shell
  sorts them; empty entries in `PATH` and directories that cannot be read
  are skipped. When several directories hold an implementation of the same
  name, the first is that implementation.
- `REVIEW_HELPER_IMPL`, when set, names the one to run. It is an error
  (exit 127) when that one is not on `PATH`, and (exit 2) when the name has
  any other character.
- Otherwise the first implementation found runs. None found is an error
  (exit 127).
- Every argument is passed on unchanged, and the implementation's exit
  status is the dispatcher's.
- `review-helper --which` prints one line for each implementation found, in
  the order found: `* <impl> <path>` for the one it would run and
  `  <impl> <path>` (two spaces first) for each other, where `<path>` is
  the `PATH` entry, `/`, and the file name. Then it runs the chosen
  implementation's `version`.

## Conventions

- `review-helper help`, `review-helper help COMMAND` and `COMMAND --help`
  print usage: the commands, or one command's usage line and options.
- Commands run inside a repository, located from the current directory.
- Output goes to standard output; errors go to standard error with a
  non-zero exit status, and a command that fails prints nothing on
  standard output and writes nothing.
- Error messages are for people. The standard fixes only the exit status
  and that the message goes to standard error; its wording and case may
  differ between implementations, and it names no place in the
  implementation's own code.
- `REVIEW` is a review: its name, under the main worktree's `reviews/`, or
  the path of its directory ([FORMAT.md](FORMAT.md), "Where reviews live").
  `R` is a revision as the VCS names it; `P` a repository-relative path; `L`
  a line list such as `3-5,9`.
- Terms (revision, blob, anchor, breakdown) are those of
  [FORMAT.md](FORMAT.md).
- Agents write `review.json`, `guide.json` and breakdowns themselves; the
  commands do only what needs the repository (an id, a blob, the author).

## Required commands

Every implementation provides these, with these options and this output.

- `note REVIEW [--flag C] [--kind K] [--path P [--rev R] [--lines L]] --sentence T [--detail D]`

    Does: Add a note to the review: a journal entry, or with `--flag` a flag
    of color C (`yellow` or `red`). `--kind` is one of `deviation`,
    `assumption`, `self-review`, `test-revealed`, `note`, `other` (the
    default). `--path` anchors it to the file at revision `--rev`, or,
    without one, to the file as it is in the working tree, its content
    stored in the repository so the blob exists; `--lines` to lines of it.
    Lines past the end of the file at that revision (or in the working
    tree) are refused.

    Prints: The note id.

- `comment REVIEW --body T [--author A] [--parent ID] [--note ID | --path P [--rev R] [--lines L] [--block B]] [--kind K]`

    Does: Add a comment to the review's discussion: a reply to `--parent`,
    on note `--note`, on a file anchored as for `note` (and optionally a
    block of its breakdown), or on the whole review. `--kind` is `comment`
    (the default) or `explain`. `--author` defaults to the reviewer as the
    local access layer names it ([API.md](API.md)). A `--parent` or `--note`
    naming no comment or note, and `--lines` past the end of the file at
    that revision (or in the working tree), are refused.

    Prints: The comment id.

- `unflag REVIEW NOTE --reason T [--author A]`

    Does: Resolve flag NOTE: it loses its color and records `resolved`
    (the reason, the time and the color it had), and every thread on it is
    archived by `--author` (by default the reviewer as the local access
    layer names it). A thread already archived is left as it is, keeping
    its archived time and who archived it, and is not counted.

    Prints: Exactly `unflagged, N thread(s) archived`, where N is how many
    threads it archived.

- `check REVIEW`

    Does: Check every file of the review, and the breakdowns of the files
    its commits change, against [FORMAT.md](FORMAT.md): shapes, ids that
    refer to records, blobs in the repository, lines inside them, block
    names unique, no code line in two blocks, `first_line` matching.

    Prints: `ok`, then, when some of the text file contents its commits
    change have no breakdown, exactly
    `X changed text file contents, Y of which have no breakdown (not needed, or not written yet)`,
    with `has` for `have` when Y is 1; or fails with one problem per line
    on standard error. X counts each changed text file's content after
    every commit of the review that changes it, and its content before the
    review's first commit (a deleted file's too); binary files (a NUL byte
    in the first 8000 bytes) and images ([API.md](API.md), `GET /api/file`)
    are not counted. Y is how many of those X have no breakdown.

- `unused-breakdowns [--delete [--force]] [--dummy]`

    Does: Find the breakdowns no review uses: the files
    `reviews/breakdowns/<blob>.json` ([FORMAT.md](FORMAT.md)) whose blob no
    review under `reviews/` (each directory holding a `review.json`, open
    or closed) uses. A review uses every content its commits show (each
    file they change, after each commit and at the review's start, as
    `check` counts them, binary files and images included), every blob its
    notes, comments and viewed files (`seen/`) name, each file its notes
    and comments name at the head and at the start, and each guide step's
    file at the step's `commit` (else the head) and at the start. With
    `--delete`, delete them. `--dummy` does all `--delete` would, and
    deletes nothing.

    When `reviews/` is a worktree of its own (git: its top-level
    directory), a breakdown not committed there (untracked, or changed
    since its last commit) is kept, so whatever is deleted can be restored
    from that history.

    A review is broken when its `head` or `base` names no revision, it
    covers no commits, or one of its files does not parse. Each broken
    review gets one warning on standard error naming it, saying it is not
    pruned and to fix it or have an agent fix it. While any review is
    broken nothing is deleted, since repairing it may need any breakdown.
    `--force` deletes anyway, still keeping every blob the broken review's
    files that parse name. Warnings do not make the command fail. A review
    naming a branch covers what the branch holds now: when part of it
    lands on its base, the breakdowns of the earlier contents may go
    unused, and the agent restores or rewrites them.

    Prints: One line per unused breakdown, sorted. Without `--delete` or
    `--dummy`, `breakdowns/<blob>.json`. Otherwise `deleted
    breakdowns/<blob>.json` (`would delete` with `--dummy`) for each one
    deleted, and `kept breakdowns/<blob>.json (not committed)` for each one
    kept as not committed. Nothing is printed for a run a broken review
    stops, beyond its warnings.

- `open-comments REVIEW`

    Does: List the review's open threads, so an agent finds every comment
    it may need to answer, whichever file content each is on. A thread is
    a comment with no `parent`, with its replies (those naming it as
    `parent`, and theirs). It is open when its first comment is not
    `resolved` and not `archived`. The command cannot tell a person from an
    agent: the agent skips threads it started and threads whose last
    comment is its own.

    Prints: Each open thread, oldest first (by `time`, then id), its lines
    in this order, and an empty line after each:

    - `<id> <author>`, then ` explain` when its `kind` is `explain`.
    - `on review`, `on note <id>`, or `on <path>@<blob>` for a file anchor,
      then ` lines <L>` when it has `lines` (the line list form, `3-5,9`)
      and ` block <B>` when it has `block`.
    - For an anchor with `lines`, each of those lines of its own blob, as
      `  <n>: <text>` (two spaces, the line number, `: `, the line), lines
      past the blob's end left out, and none when the blob is not in the
      repository.
    - Each line of its body, as `> <text>`.
    - Each reply, oldest first: `reply <id> <author>`, then each line of
      its body as `> <text>`.

    Prints nothing when no thread is open.

- `serve REVIEW [--repo-languages] [--repo-languages-rev R]`, and `REVIEW` alone (any first argument that is not a command)

    Does: Serve the review page and the HTTP API ([API.md](API.md)) for
    `REVIEW` until stopped. It loads the language plugins once, when it
    starts ([PLUGINS.md](PLUGINS.md), section 7): the shipped set, the user
    set and the repository set, read from where the review starts on its
    base, or from R with `--repo-languages-rev`. `--repo-languages` loads
    the runnable parts of the repository plugins the trust record trusts
    (section 7.3.2); no environment variable sets it. When it starts
    serving it prints on standard error each load error, claim conflict
    and pending choice the plugins have, and each render command that
    cannot run there (with why); listening beyond this machine with
    runnable repository plugins loaded, a warning that their page modules
    run in the browser of every reviewer of the server and their render
    commands on its machine (section 7.3.6).

    Prints: The page's URL, as its first line.

- `skills path`

    Does: Find the agent skills this implementation ships, one directory
    per skill.

    Prints: Their directory.

- `languages [REVIEW] [--repo-languages-rev R] [--repo-languages]`

    Does: List every language plugin found ([PLUGINS.md](PLUGINS.md)),
    loaded or not: the shipped set, the user set
    (`$XDG_CONFIG_HOME/review-helper/languages/`, or
    `~/.config/review-helper/languages/` when `XDG_CONFIG_HOME` is unset or
    not an absolute path, then each directory `REVIEW_HELPER_LANGUAGES`
    lists, colon-separated) and the repository set. The repository set
    (`.review-helper/languages/` in the reviewed repository) is read with
    `REVIEW` from where the review starts on its base (none for a review
    with no `base`, or whose start is the empty revision), or from R with
    `--repo-languages-rev`; with neither it is not read, and the command
    runs anywhere, in a repository or not. `--repo-languages` reports
    runnable parts as `serve --repo-languages` would load them.

    Prints: For each plugin, sorted by name and then the user set, the
    repository set and the shipped set in that order, a line
    `<name> <set> <title>` (`<name> <set>` when its `language.json` gives
    no title, or was not read), then lines starting with two spaces, in
    this order:

    - `claims: <claim> ...`, the claims it keeps once the sets are
      combined, its extensions, then its names, then its interpreters, each
      as `files.json` lists them, an interpreter written `#!<name>`; no
      line when it keeps none (a plugin not used keeps none);
    - `replaces: <name> <set>` when it replaces a plugin whole: a user
      plugin replacing the shipped one of its name, or a repository plugin
      the human chose over the installed plugin of its name;
    - for a repository plugin, `hash: <hash>`, its content hash at the
      trusted revision ([PLUGINS.md](PLUGINS.md), section 7.3.3), which
      `languages trust` and `languages choose` take; none for one holding
      a symbolic link or a submodule, which is not read;
    - for a repository plugin whose manifest names runnable parts,
      `trust: trusted` or `trust: untrusted` (whether the trust record
      trusts it at that hash), then `runs: yes` or `runs: no` (whether its
      runnable parts load: `--repo-languages` given, trusted, and the
      plugin used);
    - `conflict: <claim> also claimed by <name>`, for each claim it shares
      with another plugin of its set, which both lose;
    - `conflict: also in <directory>`, for a name found twice in the user
      set, neither loaded;
    - `against: <name> <set> <hash> <what>` for each plugin of the other
      side it conflicts with ([PLUGINS.md](PLUGINS.md), section 7.3.4): on
      a repository plugin each installed plugin, on an installed plugin
      each repository plugin; `<what>` is `name` when they have the same
      name, else the claims they share;
    - for a repository plugin in conflict, `choice: pending` (not used,
      the installed plugins are), `choice: repository` (used) or
      `choice: installed` (not used);
    - `problem: <message>`, for each load error (the plugin is not loaded),
      a render command that cannot run (with why), a render `timeout` above
      60, or a highlighter name the page does not ship.

- `languages path NAME [REVIEW] [--repo-languages-rev R] [--repo-languages]`

    Does: Find the directory on disk of the loaded plugin `NAME`, the
    repository set read as for `languages`. For a repository plugin, only
    when its runnable parts load, the directory being the implementation's
    copy of it at the trusted revision. A name no loaded plugin has, or a
    repository plugin whose runnable parts do not load, is an error (exit
    1).

    Prints: The directory.

- `languages trust NAME --hash H [REVIEW] [--repo-languages-rev R]`

    Does: Record in the trust record
    (`$XDG_CONFIG_HOME/review-helper/trusted.json`, [PLUGINS.md](PLUGINS.md)
    section 7.3.3) that the human trusts repository plugin `NAME` at
    content hash H, for this repository (its root commits reachable from
    the trusted revision). The repository set is read as for `languages`;
    H must be the plugin's hash there. No trusted revision, a plugin not in
    the repository set (or holding a symbolic link or a submodule), another
    hash, `--hash` missing, or a trust record that does not parse, is an
    error (exit 1), writing nothing. An entry for the same repository,
    plugin and hash is replaced; fields and entries the implementation
    does not know are kept, and the file is replaced whole, by a rename.

    Prints: `trusted <name> <hash>`.

- `languages choose NAME --use repository|installed --hash H [REVIEW] [--repo-languages-rev R]`

    Does: Record in the trust record the human's answer for repository
    plugin `NAME`, which conflicts with installed plugins: the entry names
    them with their sets and current content hashes. The repository set is
    read as for `languages`; H must be the plugin's hash there. No trusted
    revision, a plugin not in the repository set or in conflict with none,
    another hash, `--hash` missing, `--use` missing or another value, or a
    trust record that does not parse, is an error (exit 1), writing
    nothing. A choice already recorded for the same repository, plugin and
    hash is replaced; the file is written as for `languages trust`.

    Prints: `chose <use> for <name> <hash>`.

- `version`

    Prints: `standard <N>`, the version of the standard implemented, then
    `implementation <name> <version>`, where `<name>` is the
    implementation's distribution or product name (`Review-Helper` for the
    Perl one), not its `<impl>`, and `<version>` is that distribution's
    version; neither has spaces.

## Optional options with standard names

An implementation need not provide these. One that offers the behavior uses
these names and meanings.

- `serve`:
    - `--port N` listens on port N (default: any free port);
    - `--port-command CMD` runs CMD (split on spaces, no shell) and listens
      on the port number it prints; `REVIEW_HELPER_PORT_COMMAND` sets it
      every time;
    - `--listen ADDR` listens on another address, which needs the token of
      the local access layer ([API.md](API.md), "The local access layer");
      `REVIEW_HELPER_LISTEN` sets it every time;
    - `--allow-host NAME` (repeatable) accepts another host name for this
      machine; `REVIEW_HELPER_ALLOW_HOSTS` (comma-separated) adds to them every
      time;
    - `--open` opens a browser on the page;
    - `--reviewer NAME` names who is reviewing.
- `REVIEW_HELPER_REVIEWER` names who is reviewing, when `--reviewer` does
  not. An implementation that uses the local access layer must honor it
  ([API.md](API.md), "The local access layer").

## Extensions

An implementation may add commands and options of its own. The standard
never defines a command or option starting `x-<impl>-`, where `<impl>` is
the implementation's name; one added under any other name may collide with
one a later version of the standard defines. Likewise the standard never
defines an environment variable starting `REVIEW_HELPER_X_<IMPL>_` (`<impl>`
in upper case, `-` as `_`), so an implementation's own variables go there.
