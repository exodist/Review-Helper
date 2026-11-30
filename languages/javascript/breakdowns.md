# JavaScript breakdowns

Guidance for writing breakdowns (`reviews/breakdowns/<blob>.json`) of
JavaScript files: `.js`, `.mjs`, `.cjs`, `.jsx`, and files whose `#!` line
runs node. TypeScript follows the same guidance. The shapes and the
general rules are FORMAT.md's "`breakdowns/<blob>.json`"; this file says
what they mean for JavaScript. There is no drafter example for JavaScript
yet: write one for the project in `reviews/drafters/` when there are more
than a few files.

## Units

- Each named function is a block: a `function` declaration, an exported
  one, a function or arrow function assigned to a `const` at the top level,
  and each method of a class (constructor, getters and setters included).
- Its `lines` run from its first line (the JSDoc comment above it is its
  `doc_lines`, not its `lines`) to its closing brace.
- Code between units needs no block.

## Names

- A file whose functions are top level, or with one class, names its
  blocks plainly: `join`, `constructor`, `size`.
- A file with several classes qualifies their methods as JavaScript writes
  them: `Basket.add`, `Item.price`; top-level functions stay plain.
- Names are unique in the file.

## Documentation (JSDoc)

- A unit's documentation is the `/** ... */` comment right above it, in its
  `doc_lines`. The page renders it: the comment markers removed, the text
  as Markdown, each `@tag` a list item.
- `//` comments and `/* */` comments that do not start with `/**` show as
  source; leave them in the unit's `lines`.
- A `/** ... */` comment at the top of the file that documents no unit (a
  module overview, `@file`, `@module`) is a free-standing docs section: a
  block with `doc_lines` and no `lines`, named for what it covers
  (`Overview`).

## Tests

Not yet decided by the owner (`LANGUAGES.md`, open question 6): how
`describe` and `it` (or `test`) fit one flat level, the innermost test
only, or names joined across `describe` blocks. Until it is, give test
blocks no blocks of their own: a test file's breakdown holds only the
named functions the units above cover.

## Also open

- JSDoc depth (`LANGUAGES.md`, open question 7): `@example` is not a code
  block yet and `{@link}` is not a link; write documentation that reads
  well without them.
