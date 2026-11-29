# LANGUAGES.md

The features Review Helper offers for each language of reviewed code, how
each is provided, what each language has today, and how to add one.

`ARCHITECTURE.md` is the authoritative design and `standards/` the
authoritative contract; this file cites them and does not restate them.
Where this file and either disagree, they win: flag it. Owner decisions are
in `RULINGS.md`. What is not decided is listed under "Open questions", not
decided here.

`standards/PLUGINS.md` (approved by the owner on 2026-11-27, being
implemented; its status table says what is built) specifies how each
language becomes a self-contained plugin providing these features. Every
kind below is a plugin in `languages/`, and both backends take file kinds
from the plugins; the rest of what each language has is still built into
the page and the backends. This file describes what is built today.

---

## 1. The principle

There is one common feature set. Every language gets each feature, in its
own terms: Perl's documentation is POD, JavaScript's is JSDoc, Markdown is
its own documentation. The concepts, their names, the page's behavior and
the standard's fields stay the same for every language.

A language differs from the common set only where it must:

- **An omission** is allowed only where the language makes the feature
  impractical (a language with no documentation format renders none).
- **An addition** is allowed only where the language's differences require
  it (POD's `=for highlighter`, a paragraph only POD has).

Both are recorded in the language's profile (section 4) with the reason. A
feature a language simply does not have yet is not an omission: the profile
says "not yet".

---

## 2. Who provides what

| Provider | Does | Language knowledge it holds |
|---|---|---|
| The agent | Writes breakdowns, by hand or with the project's drafter; writes documentation the page renders well | Units, names, where documentation sits |
| The language plugins (`languages/`) | Say which files are the language's; describe it (`language.json`) | Extensions, names and `#!` interpreters; highlighter, units, name to file, registry, documentation formats |
| The backend | Picks each file's kind from the plugins; renders documentation when an installed tool can (`RULINGS.md`, "Rendered docs are optional") | The renderer's configuration |
| The page | Highlights; renders the documentation formats it carries a library for; follows links; finds code links | Kind to highlighter; page-side renderers; name to file; registry URLs |

The tool has no parser of reviewed code (`RULINGS.md`, "Breakdowns: one flat
level of named blocks"). Anything that needs to understand a language's
structure is the agent's job, written into a breakdown; anything the page
does per language works from text and highlighter output.

---

## 3. The common feature set

Each feature: what the reader sees, who provides it, the contract it rests
on, and the concept names to use for every language.

### 3.1 File kind

- **Reader sees:** the file highlighted as its language; an image as a
  picture.
- **Provided by:** the language's plugin, `languages/<kind>/files.json`
  (`standards/PLUGINS.md` section 4): its extensions, file names and `#!`
  interpreters. Both backends load the same plugins and pick the kind from
  them: an image first (core), then a claimed file name, then the longest
  claimed extension, then the `#!` line, else `text`. A reviewer may add or
  replace plugins in their user set
  (`$XDG_CONFIG_HOME/review-helper/languages`); `review-helper languages`
  lists what is loaded.
- **Contract:** `standards/API.md`, "File kinds", `kind` in `GET /api/file`
  and `GET /api/tree`. The standard says how a kind is picked, not the list
  of kinds; the page depends on the names (section 6).
- **Concept:** a file's **kind**, one lowercase word per language
  (`perl`, `javascript`, `markdown`). Everything below keys on it.

### 3.2 Highlighting

- **Reader sees:** code, diffs, documentation as source, and code examples
  in rendered documentation, all highlighted.
- **Provided by:** the page. `logic.js` `LANG` maps a kind to a
  highlight.js language; `languages.js` registers it. A kind not in `LANG`
  is plain. Files are highlighted in chunks along the breakdown
  (`ARCHITECTURE.md`, "Highlighting and diffs").
- **Code examples:** an example in rendered documentation is
  `<pre><code>`, with `class="language-X"` when the documentation names its
  language (`standards/API.md`, `docs`). The page highlights it in X, else
  in the file's own language (`docs.js` `highlightExamples`); an X the page
  does not know stays plain.
- **Concept:** the **example language**. Each language with documentation
  says how an example names it (POD: `=for highlighter language=X`;
  Markdown: the fence's info string), and what an unnamed one is.

### 3.3 Breakdowns

The contract is `standards/FORMAT.md`, "`breakdowns/<blob>.json`"; the design
is `ARCHITECTURE.md` section 3. The agent writes them.

- **Units.** The named blocks a reader navigates by: subs, methods,
  functions, and in tests the named test cases. One flat level. Each
  language says what its units are.
- **Qualified names.** A file defining one package, module or class names
  units plainly; one defining several qualifies them as the language does.
  Each language names its separator: Perl `Pkg->name`, a `.` language
  `Class.method`.
- **Test units.** Named test cases are units, named by their test name
  (Perl: `subtest "name" => sub {...}`).
- **Unit docs.** A unit's `doc_lines` are its documentation wherever it sits
  in the file. The page shows them with the unit; where they sit it shows
  the **docs pointer** (`[... Docs for foo ...]`).
- **Shared docs.** One passage documenting several units goes in each one's
  `doc_lines`; each gets a docs pointer.
- **Free-standing docs sections.** Documentation that belongs to no unit
  (`doc_lines`, no `lines`), named for what it covers; rendered by default,
  and movable before or after the code (`ARCHITECTURE.md`, "Free-standing
  documentation and where documentation goes").
- **Renamed units.** `renamed_from`, written by the agent, so a renamed unit
  shows as changed.
- **The drafter.** For more than a few files the agent drafts breakdowns
  with a script it keeps for the project in `reviews/drafters/`, then
  corrects the output. The tool ships none; the `review-build` skill gives
  an example (`skills/review-build/examples/`). Each language with units
  should have a drafter example there.

### 3.4 Documentation rendering

- **Reader sees:** a unit's or section's documentation rendered beside its
  code, or inlined; switchable to source or to the **docs diff** (its lines
  now, with removed lines where they were). The docs diff and source forms
  are the same for every language: they come from the file's lines and
  hunks.
- **Provided by:** either the backend or the page.
  - **Backend:** through the plugin's `render` command
    (`standards/PLUGINS.md` section 6), only with a renderer installed
    where it runs, never one of the backend's own (`RULINGS.md`,
    "Rendered docs are optional"). Without it the page shows source.
  - **Page:** with a library vendored in `ux/js/` (`docs.js`
    `renderDocs`). Today Markdown and JSDoc, through marked.
- **Which formats:** POD, Markdown and JSDoc; any other shows as source
  (`RULINGS.md`, "Rendered documentation: POD, Markdown, JSDoc"). A new
  rendered format needs the owner to revisit that ruling.
- **Safety:** reviewed documentation is untrusted. A backend sends each
  rendered block as the plugin's render command wrote it; the page
  sanitizes everything, whoever rendered it, in `docs.js` `safeDocs`:
  DOMPurify with its defaults, then the link rules (`standards/PLUGINS.md`
  section 6.4). A render command should write only the markup
  `standards/API.md` describes in `docs` and no raw HTML from the source.
  Page-side renderers show raw HTML as text and images as their alt
  text.

### 3.5 Documentation links

All three kinds use the link markup of `standards/API.md`, `docs`, and the
rule in `ARCHITECTURE.md`, "Documentation beside the code".

- **Section link:** to a unit or section in the same file
  (`data-section`). The page goes to the block of that name (`logic.js`
  `sectionBlock`: exact, then ignoring case).
- **Link by name to a component in the review:** a module, package or class
  named in documentation (`data-ref`, with an optional `data-section`). The
  page maps the name to a file in the review's tree (**name to file**), by
  the rules of the plugin of the file holding the link, and opens it, at
  the named section's block when there is one.
- **Link by name to an external component:** a name the review's tree does
  not have opens the component's documentation on the language's
  **registry** docs site, in a new tab.
- **Web link:** `http` or `https`, in a new tab. Any other link shows only
  its text.

Each language says how its documentation writes each kind, its name to file
rule, and its registry. Today the page holds one name to file rule and one
registry, both Perl's (section 4.1), and follows links by name only in
`perl` files; until it loads plugins' page modules and their `components`
and `registry` (`standards/PLUGINS.md` sections 5.4, 5.5 and 6.5), another
plugin's links by name are not followed.

### 3.6 Code links

- **Reader sees:** names of components in source code (imports, `use`
  lines, class references) as links, to the component's file in the review
  or its registry page.
- **Provided by:** the page, from the highlighted line: the highlighter's
  output tells code from comments and strings, so no parser is needed.
- **Contract:** none in the standard; it uses only `content` and the tree.
- **Concept:** a **code link**. It uses the language's name to file rule and
  registry, the same as links by name in documentation.

### 3.7 Links to views of the page (in progress)

Links the page draws to its own views (to a file, a block) are becoming real
links (`href="#..."`): a plain click follows them in place, while the middle
button, Ctrl or Cmd opens them in a new tab (`app.js` `viewLink`,
`logic.js` `plainClick`). This is language-neutral; code links and links in
documentation use it.

---

## 4. Language profiles

### Feature matrix

| Feature | Perl | JavaScript / TypeScript | Markdown | Other highlighted kinds |
|---|---|---|---|---|
| Kind detection | `.pm .pl .t .psgi .pod`, `#!` perl | JS `.js .mjs .cjs .jsx`, `#!` node; TS `.ts .mts .cts .tsx` | `.md .markdown` | Yes (section 4.4) |
| Highlighting | Yes | Yes | Yes (source) | Yes |
| Units named in FORMAT.md | Subs, methods | Functions (generic) | Headings below a single `#` title | Not yet |
| Qualified names | `Pkg->name` | `Class.method` (FORMAT.md's `.` rule) | Not needed | Not yet |
| Test units | `subtest "name"` | Not yet | Not needed | Not yet |
| Drafter example | Yes | Not yet | Yes | Not yet |
| Documentation rendered | POD, by the backend | JSDoc `/** */`, by the page | By the page | Source only |
| Example language | `=for highlighter language=X`; unnamed: Perl | Not yet (`@example` collapses) | Fence info string; unnamed: plain | — |
| Section links | `L</Section>` | Not yet | Not yet | — |
| Links to components in the review | `L<Foo::Bar>`, `L<Foo::Bar/Section>` | Not yet | Not yet | — |
| Registry | metacpan | Not yet | Not needed | — |
| Web links | Yes | Yes | Yes | — |
| Code links | In progress | Not yet | Not needed | Not yet |
| Skill guidance | Yes | No | No | No |

### 4.1 Perl

The fullest profile; the reference for the others.

- **Kind:** `perl` for `.pm`, `.pl`, `.t`, `.psgi` and `.pod`, and a `#!`
  line running perl.
- **Units:** `sub` blocks, methods included; in tests, `subtest "name" =>
  sub {...}`, named by the subtest. Several packages in a file: `Pkg->name`.
  A header (`package`, `use`) and a footer (`__END__`, `__DATA__`) may have
  blocks (`RULINGS.md`, "Breakdowns").
- **Unit docs:** POD wherever it is: an `=item` or `=head2` naming a sub is
  its `doc_lines`, usually after `__END__`. One POD paragraph documenting
  several subs is shared.
- **Free-standing sections:** each `=head1` no sub claims (NAME,
  DESCRIPTION, SYNOPSIS). POD's own lines (`=pod`, `=over`, `=back`,
  `=cut`, `=begin`, `=end`) and blank lines between items go with the item
  or chapter around them (`skills/review-build/SKILL.md`, "Breakdowns").
- **Drafter:** `skills/review-build/examples/draft-breakdowns.pl` (subs,
  subtests, `Pkg->name`, POD items and chapters; Markdown too). It puts
  comment lines above a sub in the sub's `lines`, not its `doc_lines`.
- **Rendering:** by the backend, through the Perl plugin's render command
  (`languages/perl/render`, run by the `perl` on `PATH`), with
  Pod::Simple::XHTML, which ships with perl; both backends run the same
  command. A block is rendered only when its documentation, its `=cut`
  lines left out, starts with a POD command; any other block is `none`. No
  raw `html` targets, no element ids, links through the module's link
  hooks (`ARCHITECTURE.md` section 6). Without perl or the module, source.
  Documentation in `#` comments shows as source. Its conformance cases are `languages/perl/fixtures/render/`.
- **Example language (an addition):** `=for highlighter language=X` names
  the language of the verbatim blocks after it, until the next; the
  paragraph itself is dropped. An unnamed example is Perl. The
  `review-notes` skill asks agents to name the language of large examples.
- **Links:** `L<Foo::Bar>` and `L<text|Foo::Bar/Section>` are links by name;
  `L</Section>` a section link; `L<https://...>` a web link; man page and
  other links show only their text.
- **Name to file** (`logic.js` `podModulePath`): `Foo::Bar` is a path ending
  in `Foo/Bar.pm` or `Foo/Bar.pod`; a `.pm` before a `.pod`, then a path
  under `lib/`, then the shortest, then by name.
- **Registry:** `https://metacpan.org/pod/Foo::Bar`, with `#Section` when
  named (`logic.js` `moduleUrl`).
- **Code links (in progress):** module names in Perl source become links,
  to the file in the review by the same ranking as `podModulePath`, else to
  the registry, as real links (section 3.7). Linked: the name a `use`, `no` or `require` loads (not a
  pragma or version: nothing starting lowercase); names listed, quoted or in
  `qw()`, after `use parent`, `use base`, `extends` or `with`; elsewhere in
  code, a qualified name (`Foo::Bar`, `Foo::Bar->new`; `Foo::Bar::f(` links
  `Foo::Bar`) and a class name before `->` (`Foo->new`). Nothing in a
  comment or string, but those lists. A file in the review answers to every
  name its path's trailing segments give (`lib/Foo/Bar.pm`: `Bar`,
  `Foo::Bar`, `lib::Foo::Bar`). A name not in the review opens on
  metacpan in a new tab. Being built now (`logic.js` `perlModuleRefs`,
  `linkPerlModules`, `moduleIndex`, and `view.js`); the same work moves
  links by name in documentation onto `moduleIndex` and real links
  (section 3.7).

### 4.2 JavaScript and TypeScript

Two kinds, `javascript` and `typescript`, sharing one profile.

What exists:

- **Kind and highlighting:** as in the matrix; `.jsx` and `.tsx`
  highlighted by the JavaScript and TypeScript grammars.
- **Units:** FORMAT.md's generic rule (functions; several classes in a file
  qualify as `Class.method`). No JavaScript-specific guidance in the skills,
  and no drafter example.
- **Unit docs:** a `/** ... */` comment above a function, in `doc_lines`.
- **Rendering:** by the page (`docs.js`, `logic.js` `jsdocToMarkdown`),
  only when the documentation starts with `/**`: the comment markers are
  stripped, the text is rendered as Markdown, and each `@tag` becomes a
  list item with the tag in bold. Line comments (`//`) show as source.
  Markdown links and bare URLs in the text are web links.

Not yet, compared to Perl:

- **Examples:** an `@example` tag's lines are joined into its list item as
  one line of text; it is not a code block and is not highlighted.
- **Doc links:** `{@link Name}` and `{@link Name text}` stay literal text;
  there is no section link and no link by name.
- **Code links:** `import` and `require` specifiers are not linked.
- **Name to file:** no rule for a specifier (relative path, package name,
  package subpath) or a class name.
- **Registry:** none (npm or another docs site; section 6).
- **Test units:** no convention for `test('name', ...)`, `describe` and
  `it` (nested `describe` blocks against one flat level; section 6).
- **Drafter example and skill guidance:** none.
- **Type annotations:** `@param {Type}` shows as written; types are not
  links.

### 4.3 Markdown

Agent `.md` files and project documents.

- **Kind:** `markdown` for `.md` and `.markdown`.
- **Units:** the headings one level below a single `#` title (`##` when the
  file has one `#`, else `#`). The drafter example and the conformance
  fixture give them `lines`, so they show as highlighted Markdown source,
  with the tree navigating by heading.
- **Rendering:** by the page, with marked (GFM). Only text in `doc_lines`
  is rendered, so a Markdown file renders only where its breakdown makes
  sections free-standing docs sections; neither the drafter nor the fixture
  does (section 6).
- **Example language:** the fence's info string, by highlight.js name or
  alias (`js`, `sh`, `html`); an unnamed fence stays plain.
- **Links:** `http` and `https` links are web links. A relative link (to
  another file in the review) and an in-page anchor link (`#heading`) show
  only their text: neither is a section link nor a link by name yet.
- **Not needed:** qualified names, test units, registry, code links.

### 4.4 Other highlighted kinds

Highlighted only: `css`, `html` and `xml` (XML grammar), `shell` (bash),
`sql`, `json`, `yaml`, `ini` and `toml` (INI grammar), `python`, `ruby`,
`go`, `rust`, `c`, `cpp`, `java`, `makefile`, `dockerfile`, `diff`. `text`
and unknown kinds are plain; SVG is `text`.

No units convention, drafter, rendering or links. An agent may still write
breakdowns for them by FORMAT.md's generic rules, and their documentation
shows as source. CSS and HTML are initial targets (`ARCHITECTURE.md`
section 1) with highlighting alone.

---

## 5. Adding a language

In order of value; stop where the language's profile stops. Each step names
where it lands.

1. **Kind.** Add a plugin, `languages/<kind>/`, with `files.json` (its
   extensions, names and `#!` interpreters) and `language.json` (`format`,
   `name`, `title`, `highlighter`), as `standards/PLUGINS.md` sections 4
   and 5 say; no backend changes. The conformance checks keep the shipped
   set free of shared claims.
2. **Highlighting.** Vendor the highlight.js grammar in `ux/js/highlight/`,
   register it in `ux/js/languages.js`, map the kind in `ux/js/logic.js`
   `LANG` (until the page reads the plugin's `highlighter`), and name the
   grammar in the plugin's `highlighter`.
3. **Units and names.** Decide what the units are, the qualified name
   separator, and what a test unit is. Where FORMAT.md's generic rules do
   not cover the language, that is a change to `standards/FORMAT.md`
   (deliberate and versioned: `standards/CLI.md`, "The standard's
   version"), else guidance in `skills/review-build/SKILL.md`.
4. **Drafter example.** Add one to `skills/review-build/examples/` (or
   extend the existing one), with its units, names, unit docs and
   free-standing sections; mention it in the skill.
5. **Documentation rendering.** Ask the owner to extend the ruling on
   rendered formats, and where to render (section 6). Backend: a `render`
   command in the plugin (`standards/PLUGINS.md` section 6) configuring an
   installed tool to emit the markup `standards/API.md` describes in `docs`,
   its `check` failing without the tool, with cases in the plugin's
   `fixtures/render/`. Page: vendor the library in `ux/js/` and add the
   format to `docs.js` `renderDocs`. Either way the page sanitizes the
   output.
6. **Example language.** Decide how the documentation names an example's
   language and what an unnamed one is; emit `class="language-X"`. If the
   documentation format has no way, record the omission.
7. **Documentation links.** Map the format's section links, links by name
   and web links to the `docs` markup. Add the name to file rule and the
   registry URL beside Perl's in `logic.js` (today Perl-only; section 6).
8. **Code links.** Recognize component names in highlighted source, as
   `perlModuleRefs` does for Perl, using the same name to file rule and
   registry.
9. **Skill guidance.** Where agents write documentation the reviewer reads
   (`skills/review-notes/SKILL.md`, "Documentation the reviewer reads"), say
   what renders well, as for POD's `=for highlighter`.
10. **Tests.** Unit tests in `ux/t/` for every pure function; a file of the
    language in the conformance fixture (`conformance/fixtures.mjs`), with
    page-drive checks for rendering and links, and `serve.test.mjs` checks
    of any backend-rendered `docs` markup.
11. **Documents.** The language's profile and matrix column here;
    `ARCHITECTURE.md` where the page's or a backend's behavior changes;
    `RULINGS.md` for each owner decision.

---

## 6. Open questions

For the owner. An item marked **Settled** is decided for language
plugins (`standards/PLUGINS.md`, approved 2026-11-27) and waits on them
being built; the rest is not decided. The numbers stay as they are, since
`standards/PLUGINS.md` section 12 cites them.

1. **Links by name for other languages. Settled:** `data-ref` replaces
   `data-pod` outright, and a name is resolved by the plugin of the file
   holding the link (its name to file rule, then its registry); the link
   carries no language (`standards/PLUGINS.md` section 6.4).
2. **JavaScript registry and name to file.** The registry is **settled**:
   npm (`https://www.npmjs.com/package/X`), with Node's built-in modules
   (`fs`, `node:path`) linking to Node's documentation by a rule in the
   JavaScript plugin (`standards/PLUGINS.md` section 5.5). Still open: how
   does an import specifier (relative path, package, subpath, `index.js`)
   map to a file in the review?
3. **Where to render.** Backends render only with installed tools; the page
   carries marked. For a new format (JSDoc beyond today's, Python
   docstrings, Go doc comments), is the page or the backend preferred?
   Settled meanwhile: shipped plugins render with an existing tool when one
   meets the need, and write their own only when none exists or none
   works; for third-party plugins that is a recommendation
   (`standards/PLUGINS.md` section 6.6).
4. **The list of kinds. Settled:** kinds are plugin names plus the core
   `image` and `text`, and `GET /api/languages` lists the loaded ones; the
   standard needs no list (`standards/PLUGINS.md` section 12). Today the
   page still branches on kind names, and `logic.js` cites a FORMAT.md
   section, "File kind", that does not exist.
5. **Markdown sections.** Should Markdown headings be units with `lines`
   (source, as now) or free-standing docs sections (rendered)? Should
   relative links and `#heading` links be followed?
6. **JavaScript test units.** How do `describe` and `it` fit one flat
   level: the innermost test only, or names joined across `describe`
   blocks?
7. **JSDoc depth.** `@example` as a highlighted code block, `{@link}` as a
   link, `@param` types: which does the owner want, and does a JSDoc
   renderer replace the page's conversion?
8. **Docs inside a unit.** Python docstrings sit inside the function's own
   lines. `check` allows a block's `doc_lines` to overlap its own `lines`;
   what the page should show then is not decided.
