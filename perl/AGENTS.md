# perl/AGENTS.md

The Perl backend: the first implementation of the standard in `standards/`,
and the CPAN distribution `Review-Helper` (main module `Review::Helper`,
`lib/Review/Helper.pm`). Read the top-level `AGENTS.md` first. The
declarations in the top-level `AGENTS_OVERRIDE.md` (Perl version,
signatures, POD, test layout, perltidy) govern the code here.

Run every command below from `perl/`.

---

## Layout

- `lib/`, `t/`, `scripts/`, `dist.ini`, `Changes`, `.perltidyrc`,
  `TEMPLATE.pod`, `agent_scripts/`: as in any distribution.
- `scripts/review-helper-perl` is this implementation's command.
  `scripts/review-helper` is a symlink to the dispatcher, `bin/review-helper`
  at the top of the repository, so the distribution installs it too.
- `share/` holds committed symlinks to the top-level `ux/`, `skills/`,
  `standards/` and `languages/` (the shipped language plugins). A checkout runs with no extra lookup logic: `Util::share_dir`
  finds `share/` beside `lib/`. `dist.ini` gathers with `follow_symlinks`,
  so the distribution ships the real files and an installed copy finds them
  through `File::ShareDir`. A plugin's render command
  (`languages/perl/render`) must keep its executable bit in git: the
  backend runs it from there.
- `AI_AND_LLM_POLICY.md` is a symlink to the top-level copy, gathered back
  into the distribution by name.

---

## Testing

```
~/projects/Agents/bin/agent-test-lock -- prove --timer -Ilib -j16 -r t/
```

The tests need git 2.32 or later: they isolate git from the user's
configuration with `GIT_CONFIG_GLOBAL` and create repositories with
`git init -b`.

- `t/integration/js-logic.t` runs the page's unit tests (`share/ux/t/`)
  with `node --test`; it skips without `node`.
- `t/integration/cli-conformance.t` runs the CLI conformance checks
  (`conformance/cli/`) against this checkout's `review-helper-perl`, through
  the dispatcher; it skips without `node`, and outside a checkout.
- `t/integration/page-drive.t` builds the page drive's fixture
  (`conformance/fixtures.mjs`, with its configuration directory holding
  the user plugin whose HTML is hostile), serves it with this checkout's
  `review-helper-perl` and runs `conformance/page-drive.mjs` against it; it
  skips without node 22 or later, without Chrome or Chromium, and outside a
  checkout. `REVIEW_HELPER_E2E_TIMEOUT` sets its time limit.
- `t/integration/dispatcher.t` tests `scripts/review-helper` with fake
  implementations on `PATH`.
- `t/integration/perl-plugin.t` runs the shipped Perl plugin's render
  command (`share/languages/perl/render`, POD through MetaCPAN::Pod::HTML)
  through the render protocol; it skips when the command's `check` fails.
  `t/unit/Languages/Render.t` tests the protocol itself with scratch
  plugins; `t/unit/Languages/Repository.t` and `t/unit/Languages/Trust.t`
  the repository set and the trust record with scratch repositories. Tests
  that read a repository set set `XDG_CACHE_HOME` to a scratch directory,
  where its plugins are written out, and `XDG_CONFIG_HOME` where the trust
  record is. Rendered HTML is sent as the command wrote it: the backend
  parses and filters no HTML, and the page sanitizes it.

---

## Project-specific pre-review gates

Beyond the passes in `~/projects/Agents/AGENTS.md`:

```
perl agent_scripts/audit-test-layout --mode strict --namespace Review::Helper \
    --manual-namespace Review::Helper::Manual
```

---

## Changes

`Changes` tells people upgrading between releases what changed. Each entry
under `{{$NEXT}}` says what differs from the last release: something added
and removed again before the next release gets no entry, and an entry is
rewritten when later work changes what it describes.

---

## Architecture quick-reference

Foundational rules an agent must internalise before writing any code here:

- `use v5.36;` in every module and test; signatures everywhere they fit.
- `Object::HashBase` for objects; `Role::Tiny` for roles. They compose.
  `Review::Helper::VCS` is the one role: every repository access goes
  through it, and only `Review::Helper::VCS::Git` names git.
- `parent` for inheritance, not `base`.
- Web layer is Plack with `Router::Simple`, serving the page from
  `share/ux/` and the HTTP API in `standards/API.md`.
- Tests use `Test2::V0`.
