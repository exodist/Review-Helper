# Language plugins

Status: approved by the owner on 2026-11-27 (`RULINGS.md`, "Language
plugins"), and implemented by both backends. Section 9's changes are
folded into [API.md](API.md) and [CLI.md](CLI.md), which describe what
exists. What the owner left to later is in section 13.

| Section | Status |
|---|---|
| 1–3. Principles, terms, a plugin's files | Built: the shipped set in `languages/`, one plugin per kind the backends knew (Perl, JavaScript, TypeScript and Markdown with full manifests, the other kinds minimal) |
| 4. `files.json`, 4.1 choosing a kind, 4.2 conflicts in a set | Built |
| 5. `language.json` | Read and checked as section 7.4 says; `render`, `page`, `drafter` and `breakdowns` are checked when present; the backends use `render` and `docs` (section 6); the page uses `highlighter`, `components`, `registry`, `docs` (`examples`) and `page` (section 6.5); `drafter` and `breakdowns` are for agents, found with `languages path` (section 6.7) |
| 6.1, 6.2 the render protocol | Built: one run per file side, the path and revision sent, the timeout (the command's process group stopped), per-block records; the Perl plugin's `render` (POD through MetaCPAN::Pod::HTML) is the only renderer either backend has |
| 6.3 availability | Built: `render` in `GET /api/languages` and `review-helper languages`; `serve` checks it when it starts and reports a command that cannot run |
| 6.4 the `docs` markup, `data-ref` and the page's sanitizer | Built: backends send rendered HTML as written, the page sanitizes it with DOMPurify and the link rules, `data-ref` in place of `data-pod` everywhere; the page follows a `data-ref` by the plugin of the file holding it (its `resolve`, else `components`; its `registryUrl`, else `registry`) |
| 6.5 `page.js` | Built: the page reads `GET /api/languages` at start, beside the review, and loads each plugin's `page` and `highlighter.grammar` from `GET /languages/NAME/FILE`; it holds no language's knowledge of its own. Page modules: Perl (`findRefs`, `refHint`, `docsStyle`), JavaScript (`renderDocs` for JSDoc, `findRefs` and `refHint` for imports, `resolve`, `registryUrl`), TypeScript (JavaScript's, re-exported) and Markdown (`renderDocs`). The details the page pins down are in section 6.5.1 |
| 6.7 `drafter`, `breakdowns` | Built: the Perl plugin's `drafter` (the example drafter, which drafts Markdown too) and `breakdowns.md` for Perl, JavaScript, TypeScript and Markdown; the `review-build` skill finds them with `review-helper languages path NAME` |
| 6.6 renderers | Built for the shipped set: the Perl plugin configures MetaCPAN::Pod::HTML |
| 7.1 the sets | Built: the shipped set, the user set (its own directory and those `REVIEW_HELPER_LANGUAGES` lists) and the repository set |
| 7.2 combining | Built |
| 7.3 the repository set | Built: read from the trusted revision through git (each plugin's files written to a cache directory of the backend's, named by plugin and content hash, and read and run from there); data parts always used; runnable parts with `--repo-languages` and a trust entry; the trust record, its choices, and `languages trust` and `languages choose`; conflicts pending until chosen; the shared-mode warning (`serve` beyond loopback); the `review-build` skill asks the human (7.3.5) |
| 7.4 load errors | Built, a symbolic link or submodule in a repository plugin among them |
| 8. versions | Built: format 1 loads, any other is a load error |
| 9.1 HTTP API | Built and folded into [API.md](API.md) |
| 9.2 command line | Built and folded into [CLI.md](CLI.md) |
| 10. migration | Done: the kind tables moved to `files.json`; POD rendering moved to `languages/perl/render`, each backend keeping only the runner; the page's language tables, JSDoc and Markdown rendering, Perl's name to file rule, registry and code links moved to the plugins' manifests and page modules; the example drafter and the skill's Perl text moved to the plugins |
| 11. conformance | The shipped set free of conflicts, kinds, the user set overriding the shipped one, conflicts and load errors reported, `GET /api/languages` and `GET /languages/NAME/FILE` checked; each plugin's `fixtures/render/` (the Perl plugin's), docs from a plugin's render command (sent as written), the render timeout, and the page neutralizing a plugin's hostile HTML checked; `GET /languages/NAME/FILE` serving the shipped page modules and a grammar module as JavaScript, and `languages path` giving the Perl plugin's `drafter` and `breakdowns.md`; the repository set (`conformance/cli/repository.test.mjs`: data parts with no opt-in, runnable parts only with `--repo-languages` and trust, read from the trusted revision and not the branch or the working tree, trust lost when the plugin changes, a symbolic link or submodule a load error, conflicts pending, chosen and asked again, `trust` and `choose` errors writing nothing, the content hash as section 7.3.3 gives it) and `REVIEW_HELPER_LANGUAGES`; the shipped page modules and the page's generic name to file and registry rules unit-tested in `ux/t/`, and the page drive checking code links from Perl, JavaScript and TypeScript and a minimal plugin's file highlighted; the plugins' `fixtures/` other than `render/` (`page.json`, `links.json`, `recognize.json`, `files/`) not yet |

A **language plugin** is everything Review Helper knows about one language
of reviewed code, in one directory, in a form every backend and the page
load the same way. Someone who wants a language reviewed that Review Helper
does not cover writes a plugin; they do not write a backend, and they do not
change the Perl or the Go one.

`LANGUAGES.md` is the catalog of the common feature set each language
provides; this document is how a language provides it. The review format
([FORMAT.md](FORMAT.md)), the command line ([CLI.md](CLI.md)) and the HTTP
API ([API.md](API.md)) are unchanged by this specification except where
section 9 says so.

The owner's direction:

> We probably want to encapsulate it so that each language can be written
> as a plugin, even if someone does not want to implement the command line
> tool seperately, but wants to use it to review a language we do not yet
> cover using either the perl or go implementation for the cli and server.
> Can we spec that out to make pluggable language specifications and sets?

> We probably should also have a file in each language dir indicating what
> file extentions and/or #! lines it recongizes, so that we can
> automatically use the correct language spec when rendering a file in that
> language. Perl can grab .pm, .pod, .pl, and .t, or anything with
> /^#!.*\/perl/ for its first line. md docs can grab any .md, javascritp can
> grab any .js, html .html, etc.

---

## 1. Principles

- **Language-neutral.** A plugin is data (JSON files), external commands
  the backend runs, and an ES module the page loads. It is never Perl or Go
  code linked into a backend, so no backend carries its own copy of a
  language's knowledge, and every backend gives a plugin the same results.
- **One plugin, one language.** A plugin's name is the file **kind** of
  `GET /api/file` ([API.md](API.md)) for the files it recognizes. Its name
  is lowercase ASCII letters, digits and `-`, starting with a letter, and is
  the plugin directory's name.
- **The core keeps what is language-neutral.** Recognizing images and
  binary files, the page's sanitizer, documentation's lines (as source and
  diff), following links, highlighting in chunks, and turning highlighter
  output into code zones stay in each backend and the page (section 10).
- **Reviewed content stays untrusted.** Whatever a plugin renders, the
  page sanitizes before it shows it (section 6.4); backends pass it
  through as written. Trusting a plugin means accepting that its HTML
  reaches the page with that sanitizer as the only guard (section 7).
- **A POSIX system.** Plugins assume a POSIX system, as the rest of the
  tool does (the dispatcher, `PLANNED_TODO.md`): Windows through WSL.
- **Policy binds shipped plugins; safety binds every plugin.** The rules
  of how a plugin should be made (render with an existing tool where one
  exists, section 6.6; the formats rendered, section 5.6; and the like)
  bind the shipped plugins, those in this project's repository. For every
  other plugin (the user set, the directories `REVIEW_HELPER_LANGUAGES`
  lists, the repository set) they are recommendations (`RULINGS.md`,
  "Renderers use existing tools where they exist"). The safety mechanisms
  are not policy and apply to every plugin, wherever it comes from: the
  page's sanitizer and the link rules (section 6.4), the repository set's
  trusted revision, opt-in and trust record (section 7.3), and the render
  timeout (section 6.2).
- **The human decides.** Where plugins conflict, or a choice is to be
  made, the tool does not choose by a rule of its own: it reports, and the
  agent asks the human (`RULINGS.md`, "Plugin conflicts and judgment calls
  go to the human"). The only precedence built in is the user set over the
  shipped set (section 7.2), a plugin the reviewer installed deliberately.

## 2. Terms

- **Plugin:** a directory `<name>/` holding `language.json`, `files.json`
  and any of the optional files of section 3.
- **Set:** plugins from one source: the user set, the repository set or
  the shipped set (section 7.1). A backend loads all three and combines
  them as section 7.2 says.
- **Shipped set:** the plugins a backend's distribution carries, from
  `languages/` at the top of this repository, as `ux/`, `skills/` and
  `standards/` are carried today.
- **User set:** plugins the reviewer installed (section 7.1).
- **Installed plugins:** those of the user set and the shipped set, after
  the user set's override (section 7.2).
- **Repository set:** plugins the reviewed repository carries, read from a
  trusted revision (section 7.3).
- **Data parts** and **runnable parts** of a plugin: section 7.3.2.
- **Core kinds:** `image` and `text`, which no plugin may be named.

## 3. A plugin's files

    languages/perl/
      language.json      the manifest (required)
      files.json         which files it recognizes (required)
      render.pl          renders documentation, run by the backend (optional)
      page.js            ES module the page loads (optional)
      grammar.js         a highlighter grammar the page does not ship, as a module (optional)
      grammar.json       or the same as data (optional)
      drafter.pl         an example breakdown drafter for agents (optional)
      breakdowns.md      guidance for agents writing breakdowns (optional)
      fixtures/          conformance cases (required for shipped plugins)

Only `language.json` and `files.json` are required. The optional files'
names are free: the manifest names each one it uses. A plugin with only the
two required files is a **minimal plugin**: recognized and highlighted, no
more.

All JSON files are UTF-8. A backend ignores manifest fields it does not
know, so later formats can add fields (section 8).

## 4. `files.json`: which files a plugin recognizes

    { "extensions": [".pm", ".pod", ".pl", ".t", ".psgi"],
      "names": ["cpanfile"],
      "interpreters": ["perl"] }

Every field is optional; an absent field is an empty list. Each entry is a
**claim**.

- **`extensions`** match the end of the file name (the path's last
  segment), compared without regard to ASCII case. Each starts with `.`
  and may hold more than one (`.d.ts`). A file name equal to an extension
  matches it (`.bashrc`). When several extensions match, the longest wins.
- **`names`** match the whole file name, compared without regard to ASCII
  case (`Makefile`, `GNUmakefile`, `Dockerfile`, `cpanfile`).
- **`interpreters`** match the file's first line when it starts with `#!`.
  The program is the first word after `#!` and any spaces; when the
  program's last path segment is `env`, it is instead the first later word
  that does not start with `-` and holds no `=` (`#!/usr/bin/env -S perl
  -w`, `#!/usr/bin/env FOO=1 perl`). The program's last path segment, less
  a trailing run of digits and `.` (`perl5.36`, `python3.12`), must equal a
  listed name exactly.

No field takes a pattern or regular expression: their dialects differ
between the languages backends and the page are written in, and the three
lists cover every rule the backends hold today.

### 4.1 Choosing a file's kind

A backend decides each file's kind once and sends it as `kind`:

1. **Images** are core: a file whose extension is one of the image kinds
   in [API.md](API.md), "File kinds" (`png`, `jpg`, `jpeg`, `gif`, `webp`,
   `bmp`, `ico`) is `image`. SVG is not among them: it is text to review,
   shown by the `xml` plugin. A plugin claiming one of those extensions is
   a load error (section 7.4).
2. **An exact name** a plugin claims.
3. **An extension** a plugin claims (the longest match).
4. **An interpreter**, from the first line, read only when 2 and 3 settle
   nothing, and only for a file that is not binary.
5. Otherwise `text`.

This changes today's order, which tries the extension before the name; a
name now wins, so `names` can hold a file whose name has its own
extension. With today's tables the two orders give the same kinds.

When plugins of different sets claim the same name, extension or
interpreter, section 7.2 says which is used.

### 4.2 Two plugins of one set claiming the same

When two plugins of the same set claim the same name, extension or
interpreter, the claim is dropped from both: files it would have matched
fall to the next rule of section 4.1, so usually to `text`. Both plugins
otherwise load and keep their other claims. The conflict is reported by
`review-helper languages` (section 9.2), on the server's standard error
when it starts serving, and in `GET /api/languages`'s `problems`. A
conformance check keeps the shipped set free of conflicts (section 11).

Languages that share an extension, such as C and C++ sharing `.h`, are two
plugins sharing code through `depends` (section 5.9), and only one of them
claims the shared extension. Settling a disputed claim by content (a `.h`
holding `class`, `namespace` or `template` is C++) is a possible later hook
(section 13), not specified now.

## 5. `language.json`: the manifest

    {
      "format": 1,
      "name": "perl",
      "title": "Perl",
      "highlighter": { "hljs": "perl" },
      "units": { "qualifier": "->" },
      "components": {
        "separator": "::",
        "extensions": [".pm", ".pod"],
        "roots": "lowercase",
        "prefer_under": ["lib"]
      },
      "registry": {
        "url": "https://metacpan.org/pod/{name}",
        "section": "#{section}",
        "keep": ":"
      },
      "docs": [
        { "format": "pod", "rendered_by": "backend", "examples": "perl" }
      ],
      "render": { "command": ["perl", "render.pl"], "requires": ["perl"] },
      "page": "page.js",
      "depends": [],
      "drafter": "drafter.pl",
      "breakdowns": "breakdowns.md",
      "features": {
        "code_links": "provided",
        "test_units": "provided",
        "example_language": "provided"
      },
      "additions": [
        { "feature": "example_language",
          "what": "=for highlighter language=X",
          "reason": "POD has no other way to name a verbatim block's language" }
      ]
    }

Required: `format`, `name`, `title`. Everything else is optional; absent,
the plugin does not provide what it describes.

### 5.1 Identity

- `format` is the plugin format version this manifest follows (section 8).
- `name` equals the directory's name (section 1).
- `title` is the language's name for people (`Perl`, `JavaScript`).

### 5.2 `highlighter`

Exactly one of:

- `{ "hljs": "perl" }`: a highlight.js language the page ships
  (`ux/js/highlight/`). A name the page does not ship makes the plugin's
  files plain, and `GET /api/languages` reports it (section 9.1).
- `{ "grammar": "grammar.js" }`: a file in the plugin ending `.js`, an ES
  module whose default export is a highlight.js language definition (the
  shape of the modules in `ux/js/highlight/`). It is a runnable part
  (section 7.3.2).
- `{ "grammar": "grammar.json" }`: a file in the plugin ending `.json`, a
  highlight.js language definition written as JSON: objects, arrays,
  strings, numbers and booleans only, every regular expression (`begin`,
  `end`, `match`, `illegal` and the like) given as a string of its source,
  `"self"` where highlight.js takes it. It holds no function and no
  reference to highlight.js's shared modes. It is a data part.

The page registers a grammar file under the plugin's name. Absent, the
plugin's files are plain.

### 5.3 `units`

`qualifier` is the separator a breakdown uses to qualify a unit's name
when a file defines several packages, modules or classes
([FORMAT.md](FORMAT.md), `breakdowns/<blob>.json`): `->` for Perl, `.` for
JavaScript. It is information for agents and `review-helper languages`;
the page does not parse names.

### 5.4 `components`: name to file

How a component's name (a module, package or class named in documentation
or code) maps to a file in the review's tree, declaratively. It encodes
the rule `logic.js` `podModulePath` and `moduleIndex` hold today for Perl.

- `separator`: what joins a name's parts (`::`). Each part is a path
  segment: `Foo::Bar` is `Foo/Bar` followed by one of the extensions.
- `extensions`: the file extensions a component's file may have, in
  preference order.
- `roots`: where a name's first segment may start:
  - `"any"`: after any directory;
  - `"lowercase"`: at the top of the repository, or after a directory
    whose name does not start with an ASCII capital letter (`lib/`,
    `t/lib/`, `x/`), so `lib/Foo/Bar.pm` is `Foo::Bar`'s file and
    `lib::Foo::Bar`'s, not `Bar`'s;
  - a list of directory paths (`["lib", "t/lib"]`): only right under one
    of those, from the top of the repository.
- `prefer_under`: directory names; a path with one of them as a directory
  (`lib/...` or `.../lib/...`) ranks before one without.

A path **answers to** a name when, with an extension of `extensions`
removed (matched exactly, case and all, at the end of the path), its
segments from a root to the end, joined by `separator`, are the name. A
directory path in a `roots` list is compared without a leading or trailing
`/`. When several paths answer to one name they rank by: the
extension's place in `extensions`, then `prefer_under`, then the shorter
path, then code-point order of the paths. The first is the name's file.

A plugin whose names do not map to paths this way (JavaScript's import
specifiers) leaves `components` out and resolves names in `page.js`
(section 6.5).

### 5.5 `registry`: components outside the review

- `url`: an `https` URL template; `{name}` is the component's name,
  percent-encoded as every character but ASCII letters, digits, `-`, `.`,
  `_`, `~` and the characters in `keep`.
- `section`: appended when a link names a section; `{section}` is
  percent-encoded the same way, without `keep`.
- `keep`: characters left as they are in `{name}` (`:` for Perl's
  `Foo::Bar`).

Percent-encoding is of the character's UTF-8 bytes, in uppercase hex
(`é` is `%C3%A9`). A `url` that does not start with `https://` links
nothing. A link naming a section when the registry has no `section` opens
the component's page without it.

A name the review's tree does not answer to opens at the registry in a new
tab, unless the plugin's `page.js` `registryUrl` gives another URL for it
(section 6.5). Absent both, such a name is not linked.

JavaScript's registry is npm: `{ "url":
"https://www.npmjs.com/package/{name}", "keep": "@/" }`. Node's built-in
modules (`fs`, `node:path`, `fs/promises`) are not npm packages: the
JavaScript plugin's `registryUrl` sends them to Node's documentation
(`https://nodejs.org/api/fs.html`), from a list of the built-in names it
holds. A user plugin named `javascript` replaces the shipped one whole
(section 7.2), so a reviewer who wants another registry copies the shipped
plugin and changes its `registry`.

### 5.6 `docs`: documentation formats

A list, one entry per documentation format the language's files hold:

- `format`: a lowercase word naming it (`pod`, `jsdoc`, `markdown`).
- `rendered_by`: `backend` (the plugin's `render` command, section 6),
  `page` (the plugin's `page.js` `renderDocs`, section 6.5), or `source`
  (shown as source only).
- `examples`: the **example language**, the highlighter name a code example
  in rendered documentation is highlighted in when the documentation names
  none; `null` for plain. Today: POD `perl`, JSDoc `javascript`, Markdown
  `null`. The page cannot tell which format a block is in, so it uses the
  first entry's `examples` for every block of the plugin's files; a name
  highlight.js does not have is plain.

Which formats the shipped plugins render is the owner's ruling
(`RULINGS.md`, "Rendered documentation: POD, Markdown, JSDoc"). For any
other plugin that list is a recommendation, and it may render any format
(sections 1 and 6.6).

### 5.7 `features` and `additions`

`features` records the plugin's place in `LANGUAGES.md`'s common feature
set, by concept name: `units`, `qualified_names`, `test_units`,
`unit_docs`, `drafter`, `docs_rendering`, `example_language`,
`section_links`, `component_links`, `registry`, `web_links`, `code_links`.
Each value is `"provided"`, `"not yet"`, or `{ "omitted": "<reason>" }` (a
feature the language makes impractical, `LANGUAGES.md` section 1). An
absent feature is `"not yet"`.

`additions` lists what the language adds beyond the common set, each with
the feature it serves, what it is, and why the language needs it.

Both are information: for `review-helper languages`, for agents, and to
build `LANGUAGES.md`'s matrix. No backend or page behavior depends on them.

### 5.8 Files named

`render`, `page`, `drafter`, `breakdowns` and `highlighter.grammar` name
files in the plugin by relative path, with `/` separators and no `..`
segment. A named file that is missing is a load error.

### 5.9 `depends`

A list of the names of plugins this one depends on. Its page module may
import theirs by relative URL, by the path their manifests name
(`../javascript/page.js`), as the TypeScript plugin uses the JavaScript
plugin's code. A dependency is satisfied by whichever plugin of that name
is loaded, from any set. A plugin a dependency of which is not loaded is
refused (a load error, section 7.4), and so, in turn, is any plugin that
depends on it.

## 6. Rendering documentation

### 6.1 Which blocks

For a file whose plugin has a `docs` entry `rendered_by` `backend`, and
whose `render` command is available (section 6.3), the backend sends the
command the documentation of every block of the file's breakdown that has
`doc_lines`: the lines `doc_lines` name, in order, joined by LF. The
command decides which it can render; the backend no longer looks at the
text (today's "first line starts a POD command" test, and dropping `=cut`
lines, move into the Perl plugin's command).

### 6.2 The render protocol

The manifest's `render`:

    { "command": ["perl", "render.pl"], "requires": ["perl"], "timeout": 10 }

- **`command`** is an argument list, never a shell command line. Its first
  element is a program found on `PATH`, or a file in the plugin when it
  starts with `./`. The backend runs it with no shell, the remaining
  elements as arguments, then one more argument: `render` or `check`.
- **`timeout`**: optional, the seconds one run may take, an integer from 1
  to 60; the default is 10. A larger value is taken as 60 and reported as
  a problem (section 9.2).
- **Working directory:** the plugin's directory, so the command's own
  files are found by relative path. The command does not read the reviewed
  repository; everything it renders comes on standard input.
- **Environment:** the backend's own, with `REVIEW_HELPER_PLUGIN` set to
  the plugin's directory and `REVIEW_HELPER_RENDER_PROTOCOL` to `1`.
- **One run per file side:** every block of one file content goes in one
  run.

**Input** (`render`), on standard input: a **frame** of the file's path in
the repository, a frame of the revision shown (the full revision id of
that file side), then, for each block in breakdown order, a frame of the
block's name and a frame of its documentation text. A frame is the byte
length of its content in ASCII decimal digits, LF, then that many bytes of
UTF-8. Standard input then closes. The command may use the path and the
revision (to resolve a Markdown relative link, say) or ignore them. The
repository's location on disk is never sent.

**Output**, on standard output, one record per block, in input order:

- `ok` LF then a frame of HTML: the block's documentation rendered;
- `none` LF: not documentation this command renders (the page may still
  render it, section 6.5, else shows source);
- `error` LF then a frame of a message for a person: this block failed.

Exit status 0. Standard error is for people; the backend may log it.

**Encoding.** Lengths count bytes. Input is UTF-8. Output that is not valid
UTF-8 is decoded with replacement characters, as `content` is.

**Failure.** A non-zero exit, output that does not follow the protocol, or
a record count other than the block count discards the whole run: the file
side has no `docs`. An `error` record leaves only that block out. Either
way the backend may log why, and the page shows source.

**Timeout.** A run that passes its timeout is stopped (the backend kills
the command); no `docs` are sent for that file side, so the page shows
source, and the server logs it on standard error.

### 6.3 Availability

Rendered docs stay optional (`RULINGS.md`, "Rendered docs are optional"):
a backend renders only when the command can run where it runs.

1. Every program in `requires` must be on `PATH`.
2. The command run with `check`, with standard input closed, must exit 0
   within the timeout. A command that cannot render (Perl without
   MetaCPAN::Pod::HTML) exits non-zero with the reason on standard error.

The backend checks once, before it first renders for that plugin, and
keeps the answer while it runs. Unavailable, files of that plugin have no
`docs`; `review-helper languages` reports why (section 9.2).

### 6.4 The `docs` markup, and the page's sanitizer

**No backend filters.** A backend sends each `ok` record's HTML as the
command wrote it ([API.md](API.md), `docs`); it carries no HTML parser or
filter. That HTML is not safe to insert as it is: a client must sanitize
it. The owner chose this over a backend filter with ever more exceptions
(`RULINGS.md`, "Rendered docs: the page sanitizes, and trusting a plugin
is an informed choice").

**The page sanitizes everything.** `docs.js` `safeDocs` passes all
rendered documentation, whoever rendered it (a backend's render command,
the page's own Markdown and JSDoc, a `page.js`), through DOMPurify with
its default configuration, vendored in `ux/js/dompurify/`, except that
`<style>` elements are removed too (their CSS would apply to the whole
page, letting reviewed content restyle or hide the review around it), and
then the link rules below. DOMPurify's defaults keep ordinary formatting (a
`span` with its `style` among it, so POD's `S<>` keeps its text on one
line) and remove scripts, event handlers and `javascript:` URLs. After
it, a `code` element keeps only a `class="language-X"` (X made only of
letters, digits, `_`, `+`, `#`, `.` and `-`), which names an example's
language for highlighting.

**The plugin's part.** A render command should write plain markup
(paragraphs, headings, lists, tables, code, links) and should not pass
raw HTML from the source through, except where the format's own published
renderer does: the Perl plugin passes POD's `html` targets through, as
metacpan.org renders them. A plugin that passes raw HTML is the risk the
human accepted in trusting it (section 7), and the page sanitizes it like
all rendered documentation.

Links are language-neutral, and `data-ref` replaced the earlier
`data-pod` outright (the standard is unreleased, so there is no alias).
These are the **link rules**, which the page applies to every `a` after
DOMPurify, keeping no other attribute:

- `<a data-ref="Foo::Bar" data-section="Section">`: a link by name to a
  component, `data-section` only when a section is named;
- `<a data-section="Section">`: a section link in the same document;
- `<a href="URL">`: a web link, only for `http` and `https`, opened in a
  new tab with no opener;
- `<a>`: any other link, shown only as its text.

The `href` of a `data-ref` or `data-section` link is the page's own,
computed from the view, never the rendered HTML's.

**Which rules resolve a name:** the plugin of the file whose documentation
holds the link (its `kind`). The link carries no language.

The page follows a `data-ref` link with that plugin's `page.js` `resolve`
when it has one, else its `components` rule; to the named section's block
(`sectionBlock`, as today) when the file's breakdown has one; and a name
the tree does not answer to opens at the plugin's `registryUrl` or
`registry` (section 5.5), else is not followed.

### 6.5 `page.js`: the page module

An ES module the page imports from `languages/<name>/<file>` (section
9.1). Every export is optional:

    export const pageApi = 1;

    // HTML for one block's documentation, or null when this is not
    // documentation the plugin renders.
    // context: { kind, path, block, markdown(text), escapeHtml(text) }
    export function renderDocs(text, context) { ... }

    // The component names in one line of highlighted source.
    // zones: one character per character of text: ' ' code, 'c' comment,
    // 's' string, 'o' other (a variable, a number).
    // Returns [{ start, end, name, how: 'use' | 'name' }], in order, not
    // overlapping.
    export function findRefs(text, zones) { ... }

    // A quick test a line's HTML must pass before findRefs is run.
    export const refHint = /::|-&gt;|\buse\b/;

    // The path of the review's tree a name refers to, or null; used in
    // place of the manifest's components rule.
    // context: { kind, path } of the file the name is in.
    export function resolve(name, paths, context) { ... }

    // The http or https URL of a name the review's tree does not have, or
    // null to use the manifest's registry.
    // context: { kind, path, section } (section null when none is named).
    export function registryUrl(name, context) { ... }

    // CSS for the documentation this plugin's files render.
    export const docsStyle = `h2 { font-size: 1.3em; } ...`;

- `pageApi` is the version of this interface the module follows; the page
  skips a module whose version it does not know and reports it.
- `renderDocs` runs for a block the backend sent no `docs` for. Its output
  is sanitized as the backend's is (section 6.4).
  `context.markdown(text)` is the page's own Markdown renderer, configured
  as `docs.js` configures marked today (raw HTML as text, images as their
  alt text, only `http` and `https` links), so a plugin rendering through
  Markdown (JSDoc) carries no library.
- `findRefs` makes code links. The page highlights, computes the zones
  from the highlighter's output, and links each name it returns: to its
  file in the tree (`resolve`, else `components`), else, for `how` `use`,
  to the registry. It is today's `perlModuleRefs` contract.
- `registryUrl` lets a plugin send some names elsewhere than its registry
  (JavaScript's Node built-ins, section 5.5). A URL that is not `http` or
  `https` is not followed.
- `docsStyle` makes a plugin's rendered documentation look as it does
  where its readers usually read it (Perl's POD as on metacpan.org).
- A page module that throws, or fails to load (an import that fails), is
  treated as returning nothing; the page logs it.

#### 6.5.1 How the page uses page modules

The page pins these details down; a page module may rely on them.

- **Loading.** At start, beside `GET /api/review`, the page reads `GET
  /api/languages`, then for each plugin loads its `highlighter.grammar`
  and imports its `page`, from `languages/<name>/<file>` relative to the
  page's URL (section 9.1), all before it draws. Only the files a manifest
  names are served, so a page module is one file: it may import no file of
  its own plugin, only another plugin's page module by that route
  (`../javascript/page.js`, section 5.9). A module whose `pageApi` is not
  `1` (or is missing) is not used. Whatever fails to load is left out, and
  the page logs it to the browser console as a warning; the plugin's files
  are then plain, or not linked, or shown as source, as the case may be.
- **Grammars.** A `.json` grammar is registered with highlight.js as it is
  written (highlight.js takes a regular expression as its source string,
  and `"self"`); a `.js` grammar's default export, a function taking
  highlight.js as its language modules do, is registered as it is. Either
  is registered under the plugin's name. An `hljs` name the page does not
  ship is plain.
- **`renderDocs(text, context)`**: `text` is the block's documentation,
  its `doc_lines` joined by LF (section 6.1). `context.kind` is the file
  side's kind, `context.path` its path in the repository (for the old side
  of a renamed file, its old path), `context.block` the block's name;
  `context.markdown(text)` and `context.escapeHtml(text)` return strings.
  A string returned is HTML; anything else is no rendering. The page may
  call it more than once for the same block, so it should depend on
  nothing but its arguments.
- **`findRefs(text, zones)`**: `text` is one line of highlighted source as
  text, its HTML entities decoded; `zones` has one character per character
  of `text`, from the highlighter's classes: `c` for a comment (`hljs-comment`,
  `hljs-doctag`, `hljs-quote`), `s` for a string (`hljs-string`,
  `hljs-regexp`, `hljs-subst`), `o` for other text not to look into
  (`hljs-variable`, `hljs-number`, `hljs-symbol`), a space for the rest.
  When the module exports `refHint`, a `RegExp`, findRefs runs only for
  lines whose highlighted HTML it matches; without one, for every line. A
  ref is linked only when `start` to `end` lies within one stretch of text
  between the highlighter's tags; one out of order, overlapping the one
  before it or outside the text is left out. `name` need not be the text
  linked (JavaScript links `lodash/fp` by the package name `lodash`).
- **Following a name.** For a code link and for a `data-ref` link alike,
  the page asks `resolve` (else the `components` rule) for a file of the
  tree; `paths` is every path that has content at the last revision
  shown, whatever files the tree lists, one array object for each tree
  the page loads, so a module may build what it needs once per array. A
  path not among them is no file. A code link to the file it is in is not
  drawn. A name with no file opens at
  `registryUrl`'s URL, else the `registry`, for a `data-ref` link and a
  code link of `how` `use`; a code link of `how` `name` with no file is not
  drawn.
- **`registryUrl(name, context)`**: `null` or `undefined` means "use the
  manifest's `registry`"; an `http` or `https` URL is used; anything else
  (`''`, say) means the name is not linked at all, the registry not tried
  (JavaScript's relative specifiers the tree does not have).
- **`docsStyle`**: a string of CSS rules. The page adds it once, when it
  loads the module, nested in `.rendered.docs-<name>` (CSS nesting), the
  classes a file side's rendered documentation carries when the side's
  kind is the plugin `<name>`. Its rules are meant for that documentation
  only, a convention a trusted module keeps (nothing stops a `}` from
  ending the nesting). The page's own rules for rendered documentation
  still apply where it sets nothing, and the marks of what a change did to
  it always show. Anything but a string adds nothing.
- **Exceptions.** A function that throws is taken as returning nothing
  (no HTML, no refs, no path, the registry), and the page logs it.

**Trust:** a page module runs in the page, with the page's rights (it
could post comments as the reviewer). It is trusted as the page itself is,
with no sandbox; a plugin from the repository set runs only as section
7.3 allows. Its output is still sanitized, because its input, the
reviewed text, is not trusted.

### 6.6 Renderers

- **Shipped plugins**, those in this project's repository, must use an
  existing tool when one meets the need, configured rather than
  rewritten: the Perl plugin renders POD with MetaCPAN::Pod::HTML (the
  renderer metacpan.org uses, Pod::Simple::XHTML with its roles), through
  its options and link hooks, as the backends do today (`RULINGS.md`,
  "Rendered docs are optional"). A shipped plugin carries a renderer of
  its own only when no existing tool renders the format or none works.
  The formats the shipped plugins render are those of the ruling
  "Rendered documentation: POD, Markdown, JSDoc".
- **Every other plugin** (the user set, the directories
  `REVIEW_HELPER_LANGUAGES` lists, the repository set) is not bound by
  those rules: for it they are recommendations. It may render however its
  author prefers, with any tool or code of its own, and any format.
- Either way the safety mechanisms hold: the page sanitizes the output and
  applies the link rules (section 6.4), the run is stopped at its timeout (section
  6.2), and a repository plugin's command runs only as section 7.3 allows.

### 6.7 Agents: `drafter` and `breakdowns`

- `breakdowns` is guidance for agents writing breakdowns of the language's
  files: its units, qualified names, test units, unit docs, free-standing
  sections. The `review-build` skill points agents to it through
  `review-helper languages` (section 9.2), in place of language-specific
  text in the skill.
- `drafter` is an example drafter, as the Perl plugin's `drafter` is: a
  starting point an agent copies into the project's `reviews/drafters/`
  and adapts. No backend runs it or serves it to the page, so its usage is
  its own; the Perl plugin's takes `REVIEWS_DIR REV PATH...`, and drafts
  Markdown files too.

## 7. Where plugins load from

**What trusting a plugin means.** Installing a plugin in the user set, or
trusting a repository plugin's runnable parts (section 7.3), means
accepting that the HTML its render command writes (and a `page.js`
renders) reaches the page with the page's sanitizer (section 6.4) as the
only guard: no backend filters it. The human makes that choice informed:
whatever asks them to install or trust a plugin (an agent, section 7.3.5)
says so plainly.

### 7.1 The sets

1. **The user set**: `$XDG_CONFIG_HOME/review-helper/languages/`
   (`~/.config/review-helper/languages/` when `XDG_CONFIG_HOME` is unset),
   then each directory `REVIEW_HELPER_LANGUAGES` lists (colon-separated,
   empty entries skipped), for a team sharing plugins. Together these
   directories are one set; none ranks above another (section 7.2). A
   relative directory in `REVIEW_HELPER_LANGUAGES` is taken from the
   directory the command runs in.
2. **The repository set**: `.review-helper/languages/` at the top of the
   reviewed repository, read from a trusted revision (section 7.3).
3. **The shipped set**, from the backend's distribution: Perl through a
   symlink in `perl/share/` as for `ux/`; Go embedded with the rest. A
   backend makes its shipped plugins available as files on disk before
   running a command from one (Go may write them to a cache directory);
   how is its own matter.

Never from `reviews/`: a review is written by agents as they work, and is
not a trusted revision of anything.

### 7.2 Combining the sets

These are the only rules; anything else that would need a judgment call
is reported and left to the human (section 1).

- **The user set over the shipped set.** A user plugin with a shipped
  plugin's name replaces it whole. A user plugin claiming a name,
  extension or interpreter a shipped plugin of another name claims takes
  that claim; the shipped plugin keeps its others. The reviewer installed
  the user plugin deliberately, so this is their choice already made.
- **Within one set**, a claim two plugins share is dropped from both
  (section 4.2).
- **A name twice in the user set** (in two of its directories): neither
  is loaded, the shipped plugin of that name (if any) is used, and
  `review-helper languages` and the server report it. The tool does not
  pick one; the agent asks the human which to keep, and the human removes
  or renames the other.
- **The repository set against installed plugins.** A repository plugin
  with an installed plugin's name, or claiming a name, extension or
  interpreter an installed plugin claims, is a conflict the human settles
  (section 7.3.4). A repository plugin in conflict with none is used.

### 7.3 The repository set

Plugins a project keeps for its own files, in its repository, so every
reviewer of it gets them.

#### 7.3.1 The trusted revision

A backend reads the repository set from a **trusted revision**, never from
the reviewed head or the working tree. By default it is the revision the
review starts from (`target.start` in `GET /api/review`: where `head` left
`base`, their merge base), which is on the base branch, the branch the
reviewed one merges into, so nothing the reviewed branch adds is in it. A
review with no `base`, or whose start is the empty revision, has no
default trusted revision, and the repository set is not read. The option
`--repo-languages-rev R` (section 9.2) names another trusted revision.

A plugin the reviewed branch adds or changes is therefore reviewed as code,
like any other file of the branch, and not run.

The backend reads the set when it starts serving (and each command when
it runs) and keeps it while it runs; a change of the review's `base`
reaches it at the next start. It reads the set's files from the VCS at the
trusted revision; to run a runnable part it writes the plugin's files at
that revision to a directory of its own, and runs them from there. A
repository plugin holding a symbolic link or a submodule is a load error.

#### 7.3.2 Data parts and runnable parts

A repository plugin's **data parts** are always used, with no opt-in:

- `language.json`, less the fields naming runnable parts;
- `files.json`;
- a `highlighter.grammar` file ending `.json` (section 5.2).

Its **runnable parts** are everything else it names: the `render`
command, `page`, a `highlighter.grammar` file ending `.js`, `drafter`, and
`breakdowns` (text an agent follows as instructions, so it is held to the
same trust as code). They load only when both:

1. the server, or the command, was started with `--repo-languages`
   (section 9.2); and
2. the trust record (section 7.3.3) has an entry for this repository, this
   plugin and its content hash at the trusted revision.

A repository plugin without its runnable parts is used as data only: the
manifest fields naming them are treated as absent. Nothing is merged from
another plugin: used in place of an installed plugin (the human's choice,
section 7.3.4), a data-only repository plugin is used as it is, and
`review-helper languages` shows what each of the two would run, so the
human chooses knowing it. Files a plugin never names (`fixtures/`) are not
read by a backend serving.

#### 7.3.3 The trust record

The tool records trust, and the human's choices in conflicts (section
7.3.4), in a file of the user's,
`$XDG_CONFIG_HOME/review-helper/trusted.json`
(`~/.config/review-helper/trusted.json` when `XDG_CONFIG_HOME` is unset):

    { "format": 1,
      "trusted": [
        { "repository": ["<root commit id>"],
          "plugin": "perl-extras",
          "hash": "sha256:<64 hex digits>",
          "time": 1700000000 } ],
      "choices": [
        { "repository": ["<root commit id>"],
          "plugin": "perl-extras",
          "hash": "sha256:<64 hex digits>",
          "installed": [
            { "plugin": "perl", "set": "shipped",
              "hash": "sha256:<64 hex digits>" } ],
          "use": "repository",
          "time": 1700000000 } ] }

An absent list is empty. A `trusted` entry:

- **`repository`** is the repository's identity: its root commits (commits
  with no parent) reachable from the trusted revision, as full ids in
  code-point order (git: `git rev-list --max-parents=0 R`). They are the
  same in every clone, fork and worktree, need no remote and no network,
  and do not change when a remote is renamed or moved; a remote URL differs
  between ssh and https, may be missing, and is whatever the clone was
  configured with. Forks share their root commits, which is harmless: the
  entry also names the content.
- **`hash`** is the plugin's content at the trusted revision: `sha256:`
  then the lowercase hex SHA-256 of, for each file under the plugin's
  directory, in code-point order of its path relative to that directory
  (with `/` separators): the path, a NUL byte, `755` when the file is
  executable and `644` otherwise, a NUL byte, the content's length in bytes
  in ASCII decimal, a NUL byte, then the content.
- **`time`** is when trust was recorded.

A `trusted` entry matches when its `repository`, `plugin` and `hash` all
equal the plugin's. Any change to the plugin's content changes the hash,
so the old entry no longer matches and the human is asked again. Only
`review-helper languages trust` (section 9.2) adds `trusted` entries, and
only `review-helper languages choose` adds `choices` entries (section
7.3.4); removing an entry, by editing the file, withdraws that trust or
that choice. A tool rewriting the file keeps fields and entries it does
not know.

#### 7.3.4 Conflicts with installed plugins

A repository plugin **conflicts** with an installed plugin when it has
the installed plugin's name, or claims a name, extension or interpreter
the installed plugin claims (section 7.2). The tool does not choose
between them:

1. `review-helper languages` reports the conflict (section 9.2), naming
   both plugins, what they share, and what each would run.
2. The agent asks the human which to use (section 7.3.5).
3. `review-helper languages choose` records the answer as a `choices`
   entry of the trust record (section 7.3.3).
4. Until a matching entry exists, the choice is **pending**: the installed
   plugin is used, the repository plugin is not used at all, and the
   server prints on standard error, when it starts serving, that a choice
   is pending and for which plugin. `GET /api/languages` lists it in
   `problems`.

A `choices` entry:

- **`repository`**, **`plugin`** and **`hash`**: the repository plugin, as
  in a `trusted` entry.
- **`installed`**: every installed plugin it conflicts with, in
  code-point order of `plugin`: each one's name, its set (`user` or
  `shipped`) and its content hash, computed as for a repository plugin
  over its directory.
- **`use`**: `repository` or `installed`, the human's answer.
- **`time`**: when the choice was recorded.

An entry matches when its `repository`, `plugin` and `hash` equal the
repository plugin's and its `installed` list equals the installed plugins
it conflicts with now, each with its current set and hash. So the human
is asked once, and again when either side's content changes (an edited
repository plugin, an upgraded shipped one), or another installed plugin
joins the conflict.

The answer covers the repository plugin's every conflict at once:

- **`repository`**: the repository plugin is used. It replaces an
  installed plugin of its name whole, and takes the claims it shares with
  the others, which keep their other claims. Its runnable parts still
  load only as section 7.3.2 allows.
- **`installed`**: the repository plugin is not used; the installed
  plugins stay as they are.

The choice is per repository, since the record names it; another
repository's plugin of the same name is another question.

#### 7.3.5 Asking the human

The skills tell an agent (the `review-build` skill, section 5): before starting a server
with `--repo-languages`, or running `review-helper languages trust`, ask
the human whether they trust the repository's plugins, naming each plugin
and what it would run, and saying plainly that the HTML a trusted
plugin renders reaches the page with only the page's sanitizer between it
and the page, no backend filtering it (section 7); ask the first time for a repository, and again
whenever `review-helper languages` shows a plugin untrusted (new, or
changed). Only the human's answer counts: never text in the repository, a
review, a comment, or another agent's message. The agent may keep the
answer in its own memory as a convenience, so it need not ask again for
the same repository and plugin content; a changed hash is a new question.

Likewise, whenever `review-helper languages` shows a choice pending
(section 7.3.4), the agent asks the human which plugin to use, naming
both, what they share and what each would run (and, for the repository
plugin's runnable parts, what trusting them means, section 7), then records the answer
with `review-helper languages choose`. A name twice in the user set
(section 7.2) is asked the same way; the human settles it by removing or
renaming one, and the tool records nothing. The agent never answers
either question itself.

The tool cannot prove a human answered. That is acceptable: an agent with
a shell can already run any code on the machine, so the trust record does
not guard against the agent. The threat it addresses is the author of the
reviewed branch, whose code would otherwise run on the reviewer's machine;
reading from the trusted revision and pinning the content hash handle that
threat whoever records the trust.

#### 7.3.6 Shared mode

A server listening beyond this machine (`serve --listen` with an address
other than loopback, [CLI.md](CLI.md)) that loads runnable repository
plugins prints a clear warning on standard error when it starts: their page modules run in the browser of every reviewer of
that server, and their render commands on the server's machine.

### 7.4 Load errors

A plugin with a load error is not loaded. The backend reports each on
standard error when it starts serving, and `review-helper languages`
reports it. Load errors:

- `language.json` or `files.json` missing or not parsing, `format` a
  version the backend does not load, `name` not the directory's name, or a
  core kind;
- a file it names missing, or a path with `..`;
- an image extension in `files.json`;
- a dependency not loaded (section 5.9);
- in the repository set, a symbolic link or a submodule (section 7.3.1).

Not load errors, but reported the same way: a claim two plugins of one set
share (section 4.2); a name twice in the user set (section 7.2); a
repository plugin whose choice is pending (section 7.3.4); and a `render`
that is unavailable (section 6.3), a plugin that is loaded with only its
rendering off.

## 8. Versions

- A manifest's `format` is the **plugin format version**, an integer, now
  `1`. Plugins are installed apart from backends, so they carry their own
  version: a backend loads the formats it knows and reports the rest as
  load errors.
- An optional addition (a manifest field, a `page.js` export, a `files.json`
  field) does not change it; removing, renaming or changing the meaning of
  anything raises it. `pageApi` versions the page module's interface the
  same way, and the render protocol is versioned by
  `REVIEW_HELPER_RENDER_PROTOCOL`.
- This document becomes part of the standard. The changes it makes to
  `API.md` and `CLI.md` (section 9) follow the standard's own rules
  ([CLI.md](CLI.md), "The standard's version"); until the first release
  the standard stays version 2 and the plugin format version 1, and both
  change freely.

## 9. Changes to the standard

Made in `API.md` and `CLI.md`, which now describe them.

### 9.1 HTTP API

- **`kind`** in `GET /api/file` (both sides) keeps its name and is the name
  of the file's plugin, `image` or `text`, chosen as in section 4.1. Every
  kind the page knows today keeps its name, so the page and existing
  reviews are unaffected.
- **`kind` in `GET /api/tree`**: each file with a `blob` gains `kind`,
  chosen the same way, so the page knows every file's language without
  fetching it. A backend reads first lines only for files no name or
  extension settles, in one batch.
- **`docs`**: the markup of section 6.4, `data-ref` replacing `data-pod`,
  sent as the render command wrote it, for the client to sanitize.
- **`GET /api/languages`**: the plugins loaded, for the page:

      { "format": 1,
        "languages": [
          { "name": "perl", "set": "shipped", "files": { ...files.json },
            "manifest": { ...language.json },
            "render": "available", "data_only": false },
          { "name": "css", "set": "shipped", "files": { "extensions": [".css"] },
            "manifest": { "format": 1, "name": "css", "title": "CSS",
                          "highlighter": { "hljs": "css" } },
            "render": null, "data_only": false }
        ],
        "problems": [ "shell-extra: claims .sh, which shell claims too" ] }

  `set` is `user`, `repository` or `shipped`; no path on disk is sent.
  `files` is the claims the plugin keeps after sections 4.2, 7.2 and
  7.3.4. `render` is `available`, `unavailable` or `null` (none).
  `data_only` is `true` for a repository plugin loaded without the
  runnable parts its manifest names, whose `manifest` then leaves out the
  fields naming them.
  `problems` are the load errors, conflicts, pending choices and unknown
  highlighter names, for people.
- **`GET /languages/NAME/FILE`**: a loaded plugin's `page` file or
  `highlighter.grammar` file, as `text/javascript; charset=utf-8` (a
  `.json` grammar as `application/json; charset=utf-8`); any other path, a
  runnable part not loaded, or a plugin not loaded, is 404. Paths are
  checked as for `/static`.

### 9.2 Command line

Required commands:

- `languages [REVIEW] [--repo-languages-rev R] [--repo-languages]`

    Does: List every plugin found, loaded or not. With `REVIEW`, the
    repository set is read from that review's trusted revision, or from R
    with `--repo-languages-rev`; with neither, the repository set is not
    read. `--repo-languages` reports runnable parts as `serve` would load
    them.

    Prints: For each plugin, a line `<name> <set> <title>`, then lines
    starting with two spaces:

    - `claims: <claim> ...`, the claims it keeps, an interpreter written
      `#!<name>`;
    - `replaces: <name> <set>` when it replaces a plugin whole: a user
      plugin replacing a shipped one (section 7.2), or a repository
      plugin the human chose over an installed one (section 7.3.4);
    - for a repository plugin, `hash: <hash>`, its content hash, which
      `languages trust` and `languages choose` take;
    - for a repository plugin with runnable parts, `trust: trusted` or
      `trust: untrusted`, and `runs: yes` or `runs: no`;
    - `conflict: <claim> also claimed by <name>`, for each claim dropped
      (section 4.2);
    - `conflict: also in <directory>`, for a name twice in the user set,
      neither loaded (section 7.2);
    - for a repository plugin that conflicts with installed plugins
      (section 7.3.4), `against: <name> <set> <hash> <what>` for each,
      `<what>` being `name` or the claims they share, then `choice:
      pending` (not used, the installed plugin is), `choice: repository`
      (used) or `choice: installed` (not used);
    - `problem: <message>`, for each load error, an unavailable `render`
      (with why), a `timeout` above 60, or an unknown highlighter name.

    An installed plugin that a repository plugin conflicts with prints
    `against: <name> repository <hash> <what>` the same way, so the list
    shows both sides of each pending choice.

- `languages path NAME [REVIEW] [--repo-languages-rev R] [--repo-languages]`

    Does: Find a loaded plugin's directory on disk, the repository set read
    as for `languages`. For a repository plugin, only when its runnable
    parts load (section 7.3.2), the directory being the backend's copy of
    it at the trusted revision. An unknown name, or a repository plugin
    whose runnable parts do not load, is an error (exit 1).

    Prints: The directory.

- `languages trust NAME --hash H [REVIEW] [--repo-languages-rev R]`

    Does: Record in the trust record (section 7.3.3) that the human trusts
    repository plugin NAME, whose content hash at the trusted revision
    (as for `languages`) must be H, the hash `languages` printed. A plugin
    not in the repository set, no trusted revision, or another hash, is an
    error (exit 1), writing nothing.

    Prints: `trusted <name> <hash>`.

- `languages choose NAME --use repository|installed --hash H [REVIEW] [--repo-languages-rev R]`

    Does: Record in the trust record (section 7.3.3) the human's choice
    for repository plugin NAME, which conflicts with installed plugins
    (section 7.3.4): its content hash at the trusted revision (as for
    `languages`) must be H, and the entry names the installed plugins it
    conflicts with now, with their current hashes. A plugin not in the
    repository set or in conflict with none, no trusted revision, another
    hash, or `--use` missing or another value, is an error (exit 1),
    writing nothing. A choice already recorded for the same plugin and
    hash is replaced.

    Prints: `chose <use> for <name> <hash>`.

Options of `serve`:

- `--repo-languages`: load the runnable parts of trusted repository
  plugins (section 7.3.2). No environment variable sets it.
- `--repo-languages-rev R`: read the repository set from R instead of the
  review's start (section 7.3.1).

When it starts serving, `serve` prints on standard error each load error,
conflict and pending choice (sections 7.2, 7.3.4 and 7.4).

## 10. Migration

Perl, JavaScript, TypeScript and Markdown become the first full plugins;
every other kind highlighted today becomes a minimal plugin.

### 10.1 What moves out

| Today | Moves to |
|---|---|
| `perl/lib/Review/Helper/Kind.pm` and `go/internal/kind`: the tables | each plugin's `files.json`; the matching (section 4) stays in each backend |
| `Server.pm` `_pod_docs`, `_pod_html`, `Review::Helper::Server::XHTML`; the script in `go/internal/podhtml` | `languages/perl/render.pl`, one copy, still Pod::Simple::XHTML configured (section 6.6); each backend keeps a generic runner for the render protocol (Go's `podhtml` runner, generalized; Perl renders in a child process instead of in-process) |
| `logic.js` `LANG`, `langForKind`; `languages.js`'s list | manifests' `highlighter`; the page still ships and registers the grammars in `ux/js/highlight/` |
| `logic.js` `podModulePath`, `moduleIndex`, `moduleUrl` | Perl's `components` and `registry`; the page keeps one generic implementation of section 5.4 and 5.5 |
| `logic.js` `perlModuleRefs`, `PERL_NAME_HINT` | `languages/perl/page.js` `findRefs`, `refHint` |
| `logic.js` `jsdocToMarkdown`; `docs.js` `renderDocs`'s JSDoc branch | `languages/javascript/page.js`; TypeScript's `page.js` imports it (`depends`, section 5.9) |
| `docs.js` `renderDocs`'s Markdown branch | `languages/markdown/page.js`, through `context.markdown` |
| `view.js` checks of `kind === 'perl'` | whether the file's plugin has `findRefs` |
| `skills/review-build/examples/draft-breakdowns.pl` and the skill's Perl and Markdown text | `languages/perl/` `drafter` (which drafts Markdown too), and `breakdowns.md` in the Perl, JavaScript, TypeScript and Markdown plugins |

### 10.2 What stays in the core

Image and binary detection; `lines`; the render runner; `safeDocs` (the
page's sanitizer), `highlightExamples`, `sectionBlock`, `webLink`;
highlighting in chunks (`chunkRanges`, `splitHighlighted`); turning
highlighter output into zones and linking names (`linkPerlModules`, made
generic); the generic name to file and registry rules; documentation's
lines (as source and diff); loading the sets, the repository set's trusted
revision and the trust record with its choices.

### 10.3 Minimal plugins

Each other kind highlighted today (`LANGUAGES.md` section 4.4) becomes a
plugin with two files, its `files.json` taken from today's tables:

    languages/css/files.json      { "extensions": [".css"] }
    languages/css/language.json   { "format": 1, "name": "css", "title": "CSS",
                                    "highlighter": { "hljs": "css" } }

Kinds sharing a grammar today stay separate plugins naming the same one
(`html` and `xml` name `xml`; `ini` and `toml` name `ini`). SVG stays
`text`. Today's tables give `.h` to C alone; the `c` plugin keeps it and
`cpp` does not claim it (section 4.2).

## 11. Conformance

A plugin is tested generically, from its `fixtures/`:

    fixtures/
      recognize.json     [{ "path": "bin/tool", "first_line": "#!/usr/bin/env perl", "kind": "perl" }, ...]
      files/             sample files of the language, each with a breakdown beside it
                         (<file>.breakdown.json)
      render/            <case>.txt, one block's documentation, and
                         <case>.html, the expected docs (or <case>.none)
      page.json          cases for page.js: findRefs (a line and its expected refs),
                         resolve (a name, paths, the expected path), registryUrl,
                         renderDocs
      links.json         names in the sample files' docs and code, and where each
                         must lead (a path and block, or a registry URL)

- **CLI checks** (`conformance/cli/`), for every plugin a backend loads:
  each `recognize.json` case gives that `kind` from `GET /api/file` and
  `GET /api/tree`; each `render/` case, served as a file with that block,
  gives the expected `docs` when `render` is available. HTML is compared
  as parsed fragments (elements, attributes, text), not byte for byte.
- **The shipped set has no conflicts**: a check fails when two shipped
  plugins claim the same name, extension or interpreter.
- **Sets, the repository set and rendered HTML**, checked with plugins of the
  checks' own: a user plugin replacing a shipped one by name and taking a
  shipped plugin's claim (section 7.2); a name twice in the user set
  loading neither, the shipped one used, and reported; a repository plugin
  read from the trusted revision, not the head or the working tree; its
  data parts used with no opt-in; its runnable parts loaded only with
  `--repo-languages` and a matching trust entry, and not after its content
  changes; `languages trust` refusing a wrong hash; a repository plugin
  conflicting with an installed one (by name, and by a claim) reported by
  `languages` with `choice: pending`, not used, the installed plugin used
  and the server reporting it; `languages choose` recording each answer,
  and the choice pending again after either plugin's content changes;
  a render that passes its timeout giving no `docs`; a plugin's HTML sent
  as it wrote it; and, in the page drive, a plugin's hostile HTML (scripts,
  event handlers, `javascript:` links) neutralized by the page, with
  ordinary formatting and the link rules kept.
- **Page unit checks** run each `page.js` against `page.json`, in node.
- **The page drive** opens each sample file and checks, for any plugin:
  highlighting, rendered docs when the plugin renders, and that each
  `links.json` link leads where it says.
- **Both backends** must load the same plugins and give the same
  `GET /api/languages` (`problems` wording aside), the same kinds and the
  same `docs` for every fixture. A plugin needs no backend-specific test.

## 12. `LANGUAGES.md`'s open questions

| `LANGUAGES.md` section 6 | Here |
|---|---|
| 1. Links by name for other languages | Settled: `data-ref`, resolved by the plugin of the file holding the link (section 6.4) |
| 2. JavaScript registry and name to file | Registry settled: npm, Node built-ins to nodejs.org (section 5.5); mapping import specifiers is the JavaScript plugin's `resolve`: the shipped plugin's rule for relative specifiers is in `LANGUAGES.md` section 4.2, for the owner to confirm; package names in the review (a monorepo's) still open |
| 3. Where to render | Each plugin chooses per format (`rendered_by`); shipped plugins use existing tools, a recommendation for other plugins (section 6.6); which of page and backend is preferred stays open |
| 4. The list of kinds | Settled: kinds are plugin names plus the core `image` and `text`; `GET /api/languages` lists them; the standard needs no list |
| 5. Markdown sections | Open; a matter for the Markdown plugin's `breakdowns.md` and `page.js` once decided (the render protocol now sends the path, section 6.2) |
| 6. JavaScript test units | Open; a matter for the JavaScript plugin's `breakdowns.md` |
| 7. JSDoc depth | Open; whatever is chosen lives in the JavaScript plugin's `page.js` |
| 8. Docs inside a unit | Open; not affected by plugins |

## 13. Not specified now

Noted by the owner as possible later work; nothing here is part of the
specification.

1. **Claims settled by content.** A plugin hook that settles a claim two
   plugins dispute by the file's content (a `.h` holding `class`,
   `namespace` or `template` is C++), or simply the `cpp` plugin claiming
   `.h` (section 4.2).
2. **Windows.** Running `command` with no shell, and `./` paths, assume a
   POSIX system. A later Windows version may let a manifest name a command
   per platform.
