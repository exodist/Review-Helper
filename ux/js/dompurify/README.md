# DOMPurify, vendored

DOMPurify 3.5.0 (Cure53 and contributors), the HTML sanitizer the page
passes all rendered documentation through (`../docs.js`).

- Source: the npm package `dompurify` 3.5.0,
  <https://registry.npmjs.org/dompurify/-/dompurify-3.5.0.tgz>
  (integrity `sha512-LYC0ZkE8P1V42JsRYTwMdme/2ET8SpOc5AA2eOFjP/IadvRd2fwiT4TVz5vkfy0XUx12aS2UaRkTnfVPNOv9vw==`).
- `purify.es.js` is the package's `dist/purify.es.mjs`, unchanged but for
  its name: backends serve `.js` as JavaScript, not `.mjs`.
- License: Apache-2.0 or MPL-2.0, at your choice; `LICENSE` (Apache) and
  `LICENSE-MPL` are the package's (one line's trailing space trimmed).

To update, take the same files from a newer release and change the version
here.
