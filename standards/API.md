# The Review Helper HTTP API, standard version 2

The HTTP API the review page (`ux/`) relies on. A backend that serves one
review over these routes, with the access rules below, runs the page
unchanged, whatever language it is written in. The page is part of the
standard: a backend serves it as shipped.

The standard has three parts, versioned as a whole: the review
format ([FORMAT.md](FORMAT.md)), the command line the agent skills use
([CLI.md](CLI.md)), and this API. A backend reports the version it
implements as `standard_version` in `GET /api/review`, and the command line
reports it from `version`. When the version changes is in
[CLI.md](CLI.md), "The standard's version".

## Conventions

- One server serves one review. Routes are relative to the server's root;
  the page addresses them relatively (`api/review`, `static/js/app.js`).
- Request and response bodies are UTF-8 JSON, sent as
  `application/json; charset=utf-8`.
- Records, ranges, revisions, timestamps and paths are as in
  [FORMAT.md](FORMAT.md).
- Line numbers, timestamps and `standard_version` are JSON numbers; `binary`
  and `seen` are JSON booleans; an absent value is JSON `null`.
- `REV` is a full revision id; `ID` a record id.
- A field of the wrong JSON type (a number where text is expected, say) is
  bad input, but a backend may read it as its language does instead, so
  such a request may get another error, or none.
- Every response to a request whose path starts with `/api/` carries
  `Cache-Control: no-cache`, errors included, so the browser asks the
  server again rather than reusing a stored copy. A file's breakdown and
  the review's records change while the URL that returns them stays the
  same. A 401, and the 303 that trades a token for a cookie, carry
  `Cache-Control: no-store` instead.
- An error is an HTTP status with `{"error": "<message for a person>"}`:
  400 for bad input, 403 when refused, 404 for an unknown route, id,
  revision or file, 415 for a POST without a JSON body, 500 for an internal
  error. The page shows the message; it is for a person, and its wording
  may differ between backends. A request the access layer does not
  admit gets 401 with a `text/plain` page instead ("Access").

## Access

Access is a layer in front of every route. The standard fixes what the page
needs from it and leaves how requests are admitted to the backend, so a
local server and a hosted one with user accounts can both run the page.

Required of every access layer:

- The page sends no credentials of its own: no `Authorization` header, no
  token in its API calls. A layer admits a request by what the browser sends
  anyway (its address, cookies, a client certificate) or by a sign-in that
  ends with such a cookie.
- A request that is not admitted gets 401 with a short `text/plain` page
  telling the person how to get in.
- Every admitted request has a **reviewer**: a name the server records on
  the comments and seen marks that request writes, and reports in
  `identity.reviewer`.
- POST bodies must have `Content-Type: application/json` (415 otherwise),
  and an `Origin` header, when present, must be the server's own origin
  (403 otherwise). A form on another site cannot send a JSON body without a
  CORS preflight, which the server never grants.
- Reviewed content is untrusted: `GET /api/content` responses carry
  `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.

### The local access layer

The layer a backend serving a review on the reviewer's own machine uses.

- **Host check.** Every request's `Host` must name `127.0.0.1`,
  `localhost`, `[::1]` or a host name the server was told to allow (any port,
  any case, an IPv6 address in any spelling); anything else gets 403. This
  keeps DNS-rebinding pages out.
- **No token.** The server listens on loopback only and admits every
  request.
- **A token.** The server listens beyond loopback and prints a URL ending in
  `?token=TOKEN`. A loopback client is admitted without it, and its requests
  skip token handling, a `?token=` in them included. Any other client
  needs it: a request carrying `?token=TOKEN` is answered with 303 to `/`
  (whatever its path and query), setting the cookie `rh_token_PORT=TOKEN`
  (`HttpOnly`, `SameSite=Lax`, `Path=/`, where PORT is the server's port, so
  servers on different ports keep separate cookies); later requests carry
  the cookie. Tokens are compared in constant time.
- **The reviewer** is the server's one reviewer: as given at start-up, else
  `REVIEW_HELPER_REVIEWER`, else the VCS user's name and email, else the
  login name, else `unknown`.
- **Error details.** A 500 shows its details to loopback clients only.

## Routes

### Page

- `GET /` — the page, `ux/html/index.html`.
- `GET /static/PATH` — a file under `ux/css/`, `ux/js/` or `ux/html/`,
  with a content type by extension; nothing else under `ux/` (its tests and
  agent notes) is served. A path with an empty, `.` or `..` segment, a NUL
  or a backslash, or that names a directory, gets 404.

### `GET /api/review`

The review: what it covers, and every record in it.

    {
      "standard_version": 2,
      "review": { "name": "my-branch", "title": "...", "base": "main", "head": "my-branch" },
      "identity": { "user": "<login>", "host": "<host name>", "repo": "<repository root>",
                    "reviewer": "Ann <ann@example.com>" },
      "target": {
        "start": "<REV>", "head": "<REV>",
        "commits": [ { "revision": "<REV>", "parent": "<REV or null>", "parents": ["<REV>"],
                       "subject": "...", "message": "...", "author": "Name <email>",
                       "authored": 1700000000 } ]
      },
      "notes": [ { "id": "...", ...note } ],
      "discussion": [ { "id": "...", ...comment } ],
      "guide": [ ...step ],
      "seen": { "<note id>": [ { "reviewer": "...", "time": 1700000000 } ] },
      "seen_files": { "<blob>": [ { "reviewer": "...", "time": 1700000000 } ] }
    }

- `review` is `review.json` as written, with the review's `name`.
- `identity` says whose review this is, so a reader who opened someone
  else's port can tell. A hosted backend may leave `user`, `host` and `repo`
  null.
- `target` is what `base` and `head` resolve to ([FORMAT.md](FORMAT.md),
  "`review.json`"): `start`, the revision the commits start from, `head`,
  and the `commits`, oldest first.
- `notes`, `discussion` and `guide` are the records of
  [FORMAT.md](FORMAT.md), each note and comment with its `id`, oldest
  first; records that do not parse are left out, and a `guide.json` that
  does not parse is served as no guide (`[]`).
- A broken review still loads: the page always gets its review. What is
  left out is not an error; `review-helper check` ([CLI.md](CLI.md)) names
  the problem, and a backend may log which file it skipped.
- `seen` is every reviewer's seen marks, by note id.
- `seen_files` is every reviewer's viewed file contents, by blob
  ([FORMAT.md](FORMAT.md), "`seen/<reviewer>.json`").

### `GET /api/tree?rev=R&base=B`

Every file at revision `R`; with `B`, what changed between `B` and `R`:

    { "rev": "<REV>", "base": "<REV or null>",
      "files": [ { "path": "lib/Foo.pm", "blob": "<blob>", "kind": "perl", "status": "M" },
                 { "path": "lib/New.pm", "blob": "<blob>", "kind": "perl", "status": "R", "old_path": "lib/Old.pm" },
                 { "path": "lib/Gone.pm", "status": "D" },
                 { "path": "README", "blob": "<blob>", "kind": "text" } ] }

Files sorted by path. `blob` is the content's id at `R` (a deleted file has none), and `kind` its kind, as in `GET /api/file` ("File kinds"). With `base`, a changed file has `status` `A`, `M`, `R`
(with `old_path`) or `D` (a file deleted since `base`, listed too); an
unchanged one has none. `R` and `B` may be any revision names; 400 without
`rev`, 404 for an unknown revision.

With `scope=review`, only the review's files, so a large repository's
page need not wait for all of them:

    GET /api/tree?rev=R&base=B&scope=review&also=P&also=Q

    { "rev": "<REV>", "base": "<REV or null>", "scope": "review",
      "files": [ ...as above, the review's files only ],
      "paths": [ "README", "lib/Foo.pm", ... ] }

- The **review's files** are those at `R` that any of the review's commits
  changed (a renamed file under its old name and its new), that a note's
  or a comment's anchor names, or that a guide step's target names, and
  each path given as `also` (the page sends each file outside them that
  was open when it drew the review's tree this session). A review with no `base` (a whole
  project) has no commits' files among them, only those its records name
  and `also`.
- With `B`, each has its `status` as above, and a file deleted between `B`
  and `R` is listed as above when it is one of the review's files, named
  the same way though it is not at `R`.
- `paths` is every file's path at `R`, sorted, so names in code and
  documentation resolve against the whole repository.

Without `scope` there is no `scope` or `paths`. 400 for another `scope`,
or for `also` without `scope=review`. An `also` path not at `R`, and not
deleted between `B` and `R`, is left out.

### `GET /api/file?rev=R&base=B&path=P&old_path=O`

One file at `R`, and with `B`, as it was there (at `O` for a rename) and the
diff between them:

    { "path": "lib/Foo.pm", "rev": "<REV>", "base": "<REV or null>",
      "blob": "<blob or null>", "kind": "perl", "binary": false,
      "content": "...", "breakdown": [ ...block ], "docs": { "foo": "<p>...</p>" },
      "old": { "blob": "...", "kind": "perl", "binary": false, "content": "...",
               "breakdown": null },
      "hunks": [ hunk ] }

- `blob` is null when the file is not at `R` (deleted); `old` is there only
  with `base`, its `blob` null when the file was not at `B` (added).
- `kind` is the file's kind ("File kinds", below); `binary` true when a NUL
  byte is in its first 8000 bytes. A binary file or an image has
  no `content`, `breakdown` or `docs`; fetch it from `/api/content`.
- `content` is the text, decoded as UTF-8 with replacements.
- `breakdown` is the blob's breakdown ([FORMAT.md](FORMAT.md)), or null,
  as it is when the breakdown does not parse: the file is still served.
- `docs` is optional, and depends on the tools installed where the backend
  runs: a backend renders a block's documentation only through the render
  command of the file's language plugin ([PLUGINS.md](PLUGINS.md), section
  6), when the plugin renders a documentation format in the backend and
  the command can run there (Perl's POD, through `perl` and
  MetaCPAN::Pod::HTML), and carries no renderer of its own. Each file side
  is rendered in one run, sent the side's path and revision. Without a
  command that can run, or when its run fails or passes its timeout, the
  side has no `docs`, and the page shows the documentation's source. Given,
  it is HTML by block name, holding only blocks the command rendered.

  A backend sends each block's HTML **as the command wrote it**; no
  backend filters it. It is **not safe to insert as it is**: a client
  must sanitize it before showing it. The page does, whoever rendered it,
  with DOMPurify and then the link rules below ([PLUGINS.md](PLUGINS.md),
  section 6.4). A render command should write plain markup (paragraphs,
  headings, lists, tables, code, links) and no raw HTML from the
  reviewed file. Links are these `<a>` elements (the **link rules**),
  which are what the page follows; it keeps no other attribute on a link:
    - `<a data-ref="Foo::Bar" data-section="Section">` for a link to a
      component by name (POD's `L<Foo::Bar/Section>`), `data-section` only
      when the link names a section, with its text as written;
    - `<a data-section="Section">` for a link to a section of the same
      document (`L</Section>`);
    - `<a href="URL">` for a web link, only when the URL is `http` or
      `https`;
    - `<a>` with no attributes for any other link (other schemes, man
      pages), which shows only its text; the page shows any other link so.

  A code example is `<pre><code>`; when the documentation names its
  language (POD's `=for highlighter language=X`, holding for the examples
  after it until the next), `<code class="language-X">`. The page
  highlights an example in that language, else in the file's own; it
  keeps no other class on a `code` element.

  The page follows them: a link by name is resolved by the rules of the
  plugin of the file holding it (its kind), to that component's file in
  the review's tree when there is one (to the named section's block when
  the file's breakdown has one), else to its documentation on the web; a
  section link to the block of that name in the same file; a web link in a
  new tab. The page renders Markdown and JSDoc itself, keeping web links by
  the same rule, and sanitizes that HTML the same way.
- `hunks` is the diff from `B` to `R`, empty without `base` or when the
  content is the same. A hunk is `{old_start, old_count, new_start,
  new_count, lines}`; a line is `{type, text, old, new}` with `type` one of
  `" "`, `"-"`, `"+"` and `old` and `new` its line numbers, null on the side
  it does not exist. The diff follows [FORMAT.md](FORMAT.md), "Diff
  convention".

400 without `rev` or `path`, or for an unsafe `path` or `old_path` (as for
`/static`); 404 for an unknown revision, or when `path` (or `old_path` at
`B`) names no file at either revision, a directory or a submodule included;
500 when the VCS fails otherwise.

### File kinds

A file's **kind** names its language: the name of the language plugin
([PLUGINS.md](PLUGINS.md)) whose claims it matches, or one of the core
kinds `image` and `text`. A backend picks it from the plugins it loaded:

1. `image` when the file's extension (after its last `.`, in any case) is
   `png`, `jpg`, `jpeg`, `gif`, `webp`, `bmp` or `ico`;
2. else the plugin claiming the file's name (its path's last segment,
   compared without regard to ASCII case);
3. else the plugin claiming an extension the name ends with, the longest
   when several do, compared without regard to ASCII case;
4. else, for a file that is not binary, the plugin claiming the program its
   first line runs when it starts with `#!` (through `env`, the first word
   after it not starting with `-` and holding no `=`; a trailing run of
   digits and `.` left out, so `perl5.36` is `perl`);
5. else `text`.

[PLUGINS.md](PLUGINS.md) sections 4 and 7 say what each plugin claims and
how plugins of different sets combine. The page depends on no kind's name:
it takes how to highlight, render and link each kind's files from the
plugin of that name in `GET /api/languages` ([PLUGINS.md](PLUGINS.md),
section 6.5).

### `GET /api/content/REV/PATH`

A file's raw bytes at a revision: an image content type by extension
(`gif`, `ico`, `jpeg`, `jpg`, `png`, `svg`, `webp`), else
`text/plain; charset=utf-8`, or `application/octet-stream` when a NUL byte
is in its first 8000 bytes. 404 for an unsafe path (as for `/static`) or a
file not at that revision. Content fetches name a revision and a path, never
a location on disk, so a backend without a checkout can serve them.

### `GET /api/languages`

The language plugins the server loaded ([PLUGINS.md](PLUGINS.md)), for the
page:

    { "format": 1,
      "languages": [
        { "name": "perl", "set": "shipped",
          "files": { "extensions": [".pm", ".pl", ".t", ".psgi", ".pod"], "interpreters": ["perl"] },
          "manifest": { "format": 1, "name": "perl", "title": "Perl", "highlighter": { "hljs": "perl" }, ... },
          "render": "available", "data_only": false } ],
      "problems": [ "shell-extra (user): claims .sh, which shell claims too" ] }

- `format` is the plugin format version ([PLUGINS.md](PLUGINS.md), section
  8).
- `languages` holds each loaded plugin, sorted by name: `name`; `set`, where
  it came from (`user`, `repository` or `shipped`; no path on disk is
  sent); `files`, the claims it keeps once the sets are combined, in the
  shape of its `files.json`, with only the fields it has claims in;
  `manifest`, its `language.json` as written, less the fields naming
  runnable parts for a repository plugin loaded without them
  ([PLUGINS.md](PLUGINS.md), section 7.3.2); `render`, `available` or
  `unavailable` when the manifest has a render command (whether it can run
  where the server runs, [PLUGINS.md](PLUGINS.md) section 6.3), else null;
  `data_only`, `true` for a repository plugin whose manifest names
  runnable parts that did not load (the server was started without
  `--repo-languages`, or the trust record does not trust it), else
  `false`. A repository plugin whose choice is pending, or the human
  answered `installed`, is not loaded.
- `problems` are the load errors, claim conflicts, pending choices,
  unknown highlighter names and render commands that cannot run, for
  people; their wording may differ between backends.

### `GET /languages/NAME/FILE`

A file of the loaded plugin `NAME`: its manifest's `page` module, or its
`highlighter.grammar` file, `FILE` being the path the manifest names (for
a repository plugin loaded without its runnable parts, only a grammar
ending `.json`). Sent
as `text/javascript; charset=utf-8`, a grammar ending `.json` as
`application/json; charset=utf-8`. Any other file, a plugin not loaded, and
a path as `/static` refuses, are 404.

### `POST /api/comment`

Add a comment: `{body, kind, parent, anchor}`, as in [FORMAT.md](FORMAT.md),
"`discussion/<id>.json`"; `body` is required. The server records the
reviewer as `author` and the time. A comment on a note marks the note seen by
the reviewer. Returns `{"id": "..."}`. 400 for a bad field, a `parent` or
note that does not exist, or an anchor whose blob is not in the repository.

### `POST /api/comment/ID`

Edit a comment: `{body, status}`, either or both. Only its author may (403
otherwise); 404 for an unknown id. Returns `{}`.

### `POST /api/archive`

Archive a thread, or restore it: `{"comment": "<id>", "archived": true}`.
The comment must start a thread (400 for a reply); archiving records the
reviewer and the time in its `archived`, restoring clears it. Returns `{}`;
404 for an unknown comment.

### `POST /api/seen`

Mark a note seen, or not, by the reviewer: `{"note": "<id>", "seen": true}`.
A mark already there keeps its time. Returns `{"seen": [{reviewer, time}]}`
for that note. 404 for an unknown note.

Or mark a file content viewed, or not: `{"file": "<blob>", "seen": true}`,
the blob a whole content id (git: 40 or 64 hex digits). The page marks the
content it shows of a file when it opens it: the blob at the last revision
shown, or for a deleted file its blob before. A mark already there keeps
its time. Returns `{"seen": [{reviewer, time}]}` for that blob. 404 when
the blob is no file content in the repository; 400 when `note` is given
too.

## Extensions

A backend may add routes of its own. The standard never defines a route
under `/api/x-<impl>/`, where `<impl>` is the implementation's name as in
`review-helper-<impl>` ([CLI.md](CLI.md)); a route added anywhere else may
collide with one a later version of the standard defines. Likewise a
backend may add fields to responses and request bodies: the standard never
defines a field starting `x_<impl>_`, anything else may collide with a later
version, and the page ignores response fields it does not know.
