# Markdown breakdowns

Guidance for writing breakdowns (`reviews/breakdowns/<blob>.json`) of
Markdown files: `.md` and `.markdown`. The shapes and the general rules are
FORMAT.md's "`breakdowns/<blob>.json`"; this file says what they mean for
Markdown.

## Units

- The headings one level below a single `#` title are the units: `##` when
  the file has exactly one `#` heading, else `#`.
- Each is a block named by its heading's text (`Install`, not
  `## Install`), its `lines` from the heading through the line before the
  next heading of that level (blank lines at its end left out), its
  `first_line` the heading line.
- Text before the first such heading (the title and an introduction) needs
  no block.
- Names are unique in the file; Markdown has no qualified names.

## Documentation

Give the blocks `lines`, not `doc_lines`: the page then shows a Markdown
file as highlighted source, navigated by heading. Whether headings should
instead be free-standing docs sections, which the page renders, is not yet
decided by the owner (`LANGUAGES.md`, open question 5).

## The drafter

The Perl plugin's drafter (`review-helper languages path perl`, `drafter`
there) drafts Markdown headings too, by this rule.
