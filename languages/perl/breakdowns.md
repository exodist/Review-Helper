# Perl breakdowns

Guidance for writing breakdowns (`reviews/breakdowns/<blob>.json`) of Perl
files: `.pm`, `.pl`, `.t`, `.psgi`, `.pod`, and files whose `#!` line runs
perl. The shapes and the general rules are FORMAT.md's
"`breakdowns/<blob>.json`"; this file says what they mean for Perl.

## Units

- Each `sub` is a block, methods included: its `lines` run from the `sub`
  line (or the comment lines right above it) to its closing `}`.
- In tests, each `subtest "name" => sub {...}` is a block named by its
  subtest name (`a fresh Foo has no name`, not `subtest`).
- A header (`package` and `use` lines) or a footer (`__END__`, `__DATA__`)
  may have a block when the file is long enough to want one; code between
  subs needs none.

## Names

- A file with one `package` names its blocks plainly: `new`, `name`.
- A file with several packages qualifies them as Perl writes a method
  call: `Foo::Bar->new`, `Foo::Baz->new`. Subtests stay as named.
- Names are unique in the file.

## Documentation (POD)

- A sub's documentation is its `doc_lines`, wherever the POD sits, usually
  after `__END__`: the `=item` or `=head2` naming the sub, through the line
  before the next heading or item.
- One POD paragraph documenting several subs (`=head2 name` and
  `=head2 size` sharing a paragraph) goes in each one's `doc_lines`.
- POD that documents no sub gets free-standing docs sections (blocks with
  `doc_lines` and no `lines`), one per `=head1` (NAME, DESCRIPTION,
  SYNOPSIS, a chapter such as METHODS), named for what it covers
  (`Name`, `Description`, `Methods`). A module that is all POD is only such
  sections.
- Every line of POD belongs to a block, so none shows as stray code between
  subs: POD's own lines (`=pod`, `=over`, `=back`, `=cut`, `=begin` and
  `=end`) and the blank lines between items go with the item or chapter
  around them, and POD that documents no sub goes in the free-standing
  section of its `=head1`.
- `#` comments above a sub belong to its `lines`, not its `doc_lines`: the
  page renders POD only.

## The drafter

`drafter`, beside this file, drafts all of the above (subs, subtests,
`Pkg->name`, POD items and chapters; and Markdown headings, so a Perl
project's `.md` files draft in the same run). Copy it into the project's
`reviews/drafters/`, adapt it to the project, run it as its header says,
then correct what it got wrong.
