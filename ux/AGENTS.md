# ux/AGENTS.md

The review page: one static HTML shell (`html/index.html`), its stylesheet
(`css/`) and its JavaScript modules (`js/`). Every backend serves these files
as they are, and only these: `/static` serves nothing else under `ux/` (its
tests and these notes). Read the top-level `AGENTS.md` first.

- Vanilla JavaScript modules over the HTTP API in `standards/API.md`. No
  template engine, no jQuery, no framework, no build step.
- The page talks to the server only through the routes in
  `standards/API.md`, by relative URL (`api/...`, `static/...`). A change
  that needs a new route or field changes `standards/API.md` in the same
  commit, and every backend with it.
- Nothing here names a backend: no language, paths or behavior of one.
- Nothing here holds a reviewed language's knowledge either: `js/plugins.js`
  reads `GET /api/languages` at start and loads each plugin's highlighter
  grammar and page module (`standards/PLUGINS.md` sections 5.2 and 6.5,
  how the page uses them in 6.5.1); the highlighter, the example language,
  page-side rendering, code links and name to file and registry rules all
  come from there. What stays here is generic: the shipped highlight.js
  grammars (`js/languages.js`), the Markdown renderer page modules are
  given (`docs.js` `markdown`), the sanitizer, the zones and linking of
  code links (`logic.js` `linkRefs`), and the manifest-driven name to file
  and registry rules (`logic.js` `componentIndex`, `registryLink`). A
  language's own rules go in its plugin under `languages/`, not here.
- Look and theme follow Test2-Harness-UI
  (`~/projects/Test2/Test2-Harness-UI/share/`); read its assets before
  writing new ones.
- highlight.js is vendored, minified, with its license, in `js/highlight/`.
  marked (Markdown, and JSDoc through it) is vendored with its license in
  `js/marked/`; `js/docs.js` configures it so reviewed text runs nothing.
  DOMPurify is vendored in `js/dompurify/` (its ES module build as
  `purify.es.js`, its licenses, and a README giving its version and
  source; update it the same way). Backends send rendered documentation
  as written, so `safeDocs` is the only guard: it passes all rendered
  documentation, whoever rendered it, through DOMPurify with its default
  configuration, then the link rules (`standards/PLUGINS.md` section
  6.4): an `<a>` keeps only `data-ref` and `data-section`, or an `http`
  or `https` `href` (`logic.js` `docLink`), and is otherwise only its
  text; a `code` element keeps only a `language-X` class (`logic.js`
  `codeClass`). The `href` of a `data-ref` or `data-section` link is the
  page's own, from the view, never the reviewed text.
- Pure functions live in `js/logic.js` and are unit tested in
  `t/logic.test.mjs`: `node --test ux/t/` from the top of the repository.
  `t/plugins.test.mjs` tests `js/plugins.js` against a stand-in
  `document.baseURI` and `fetch`; `t/pages.test.mjs` tests the shipped
  plugins' page modules (`languages/*/page.js`).
  `package.json` only tells node that `js/` holds ES modules; older node
  reads them as CommonJS without it.
  Interactions are checked by `conformance/page-drive.mjs` over the fixture
  `conformance/fixtures.mjs` builds (`conformance/README.md`).
