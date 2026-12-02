package Review::Helper::Manual;
use v5.36;

our $VERSION = '0.003';

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Manual - How to review your AI agent's code with review-helper.

=head1 EARLY VERSION

This is a very early version. Some key features are still to come, and it is
not ready for daily use. Expect changes between releases, including to the
commands, the review page and the review format; a review made with one
release may not open in the next.

=head1 DESCRIPTION

review-helper helps you review code an AI agent wrote. While it works, the
agent keeps a B<review>: notes on what you should look at, B<flags> beside
the lines they concern (yellow when you may object, red when something is
probably still wrong) and a B<journal> of the rest; a breakdown of each file
into its subs and their documentation; and a short guided tour. You read it
in a local web page that browses the repository at the review's commits: a
tree of files and subs, each file with what changed tinted and the agent's
flags beside it, documentation beside the code it documents. You comment,
or ask the agent to explain something, and the agent answers there.

A review is a directory of plain JSON files, under F<reviews/> at the root of
your repository's main worktree. You can read them, keep them out of git or
track them in a worktree of their own, and copy them to someone else.

=head1 QUICK START

=over 4

=item 1.

Install the skills (L</Installing the skills>) and tell your agent to use
B<review-notes> before it starts work. It creates the review and records
notes as it goes.

=item 2.

When the work is committed, have it use B<review-build>. It writes the
breakdowns and the guide, checks the review, starts the page, and gives you
its URL.

=item 3.

Read the change, play the guide or walk the flags, and comment where you
want an answer or a change.

=item 4.

Tell the agent to act on the review's feedback (B<review-feedback>). It
answers in the discussion, changes the code, and brings the review up to
date.

=back

=head1 REVIEWING IN THE BROWSER

=head2 What is shown

The header picks the commits: all of the review's, one, or a range. B<Delta>
shows what they changed; B<As is> shows the files as they are after them.
The view's state is in the URL, so back, forward and reload keep your place.

Files, subs and B<Summary> in the tree, the lines pointing to documentation,
links in documentation and the places the summary lists are links: click one
to go there, or middle-click it (or Ctrl-click, Cmd-click on a Mac) to open
that view in a new tab. A new tab works on a server you reached with a
token too, as the token's cookie covers it.

=head2 The tree

On the left: B<Summary>, then directories and files. In delta mode, added
files are green, deleted red, changed blue and the rest black, and B<Changed
first> lists what changed first. The file you open lists its subs under it,
colored the same way; a sub the agent marked as renamed shows its old name.
Click the open file again to fold its subs away, and again to show them.
Badges count flags. The tree closes and opens with the tab on its edge, and
its edge drags to resize it.

A file you have not looked at yet is bold, and so is every directory with
such a file under it. Opening a file marks what it shows as viewed, and the
bold goes. A view is of the file's content: when a later commit changes the
file, its new content is bold again, and a single commit shows a file bold
until you have viewed it as that commit left it. Views are yours, kept with
the review, so they last across reloads and other reviewers keep their own.

=head2 A file

B<File> shows the file as it is, each change tinted with a B<diff> toggle
that shows that change's diff in its place. B<Diff> shows the whole diff,
unified or side by side. A sub deleted beside a new one shows as its own
"removed here" line. In delta mode, B<‹ n/N ›> in the file's head steps
to the previous or next change.

In Perl code, module names are links. A module a C<use>, C<no> or
C<require> loads, or one listed after C<use parent>, C<use base>,
C<extends> or C<with>, opens its file when the review has it, and
otherwise its page on metacpan, in a new tab; pragmas such as C<strict> and
versions are not links. Other module names in the code, such as
C<< Foo::Bar->new >>, are links only to files in the review. Names in
comments and strings are not links, but for those lists. In JavaScript and
TypeScript code, what an C<import>, C<export ... from> or C<require> names
is a link: a relative path (C<./util>) opens that file of the review, its
extension or C<index> file found; a Node built-in (C<fs>, C<node:path>) its
page of Node's documentation; and a package its page on npm, both in a new
tab. Underlined only under the pointer, code links open in a new tab with a
middle click too. Each language's plugin says what links in its code.

=head2 Documentation

A sub's documentation shows under a bar, B<Docs for foo>, which you click to
open or close it: its lines on the left, as the code shows them (each change
tinted, with its own toggle to its diff, or the diff), and rendered on the
right. Documentation the change deleted starts closed, and a sub that lost
its documentation still shows what it had. On a narrow screen one shows at
a time, rendered first, with a B<rendered> or B<source> switch on the bar.
Documentation that belongs to no sub, such as a module's NAME and
DESCRIPTION, is a section of its own. With
B<Docs first> or B<Docs second> those sections go before or after the code,
each sub's documentation right before or after the sub, and where the
documentation sat in the file a line points to its sub. B<Docs in place>
leaves all of it where it is. The B<Docs> menu in the header sets the
default.

In delta mode, rendered documentation the change changed shows what
changed: a green bar beside a paragraph (or list item, heading, example)
added, a blue bar beside one changed, with the words added to it tinted,
and a struck line where one was removed, which you click to see the old
text.

Links in rendered documentation work. A link to a module opens that
module's file when the review's tree has it (at the section the link names,
when the file has a block of that name), and otherwise its page on
metacpan, in a new tab. A link to a section of the same documentation goes
to the block of that name in the file. A web link opens in a new tab, and
only if it is C<http> or C<https>; any other link is only its text.

Documentation is rendered by each language's plugin (POD by the Perl
plugin, when C<perl> with L<MetaCPAN::Pod::HTML> is installed, rendered and
styled as metacpan.org shows it); without it, you see the source. The page
sanitizes all rendered documentation before it shows it (with DOMPurify):
ordinary formatting stays, while scripts, event handlers and links other
than the ones above do not.

=head2 Flags

A flag shows as a colored bar beside its lines and a flag icon on the first;
the icon opens its panel: what the agent noticed, the details, who has seen
it, and its comments. Opening it marks it seen; B<Mark unseen> undoes that.
Flags on lines the view does not show are listed under the file's name. The
summary lists every flag, red first.

=head2 Comments and explanations

Click a line number to comment, on that line, the change around it, or the
whole sub. B<Ask for an explanation> sends it as a request for the agent to
explain what it is on. Comment on documentation from its bar, on a flag from
its panel, and on the whole review from the summary. Each thread folds to
one line under its bar, and B<archive> hides it; B<Archived (N)> shows
archived threads again, each with B<restore>. A comment the view does not
show, such as one on an earlier version of the file the agent has since
changed or renamed, is listed under the file's name with its thread, and
B<show it where it was written> opens the commit holding that version. The
summary lists every comment on code, each opening where it was written, so
none is lost. When the agent resolves a flag it becomes a journal entry and
its threads are archived.

=head2 The guide and the flag walk

B<Play guide> steps through the agent's tour; B<Walk new> through the flags
you have not seen, B<Walk all> through every one. The bar at the bottom
moves back and forth, replays, and exits back to where you were. Walking off
a flag marks it seen, unless you set its mark yourself.

=head2 Speech

The speaker menu picks a voice and speed; the play and stop buttons read the
agent's text aloud, and the bar's B<speech> toggle reads each step as it
shows. On-device voices come first; online ones send the text away and are
labeled so.

=head2 Who is reviewing

The page records who you are on the comments, seen marks and views you
make, so a review passed between several people says who left what.
By default you are C<< Name <email> >> from git's C<user.name> and
C<user.email> for the repository, or your login name when git has neither
(C<unknown> when there is no login name either). Set
C<REVIEW_HELPER_REVIEWER>, or start the server with C<--reviewer NAME>, to use
another name. Hover over the header's identity line to see the name in use.

Only the person who wrote a comment can resolve or reopen it; answer anyone
else's with a reply of your own.

=head2 Reviewing from another machine

To run review-helper on a shared dev server and review from a browser on your
laptop, listen on the network:

    review-helper my-change --listen 0.0.0.0

It prints two URLs: one with the server's name (its fully qualified name) and
a token, for your laptop, and the usual 127.0.0.1 one. Open the first on your
laptop; the page then keeps the token in a cookie for that browser and drops
it from the address bar. Other machines without the token get an error page.
The 127.0.0.1 URL needs no token, as before. Use C<--listen ::> to listen on
IPv6 as well, or give one address or host name of the server to listen there
alone. Set C<REVIEW_HELPER_LISTEN> to do this every time, and use C<--port> or
C<--port-command> for a port your laptop can reach through any firewall.

The page answers to the server's hostname, its fully qualified name, the
addresses those names resolve to, and the address its outgoing traffic uses.
If you reach it by another name or address, such as a DNS alias or the address
of a VPN, add C<--allow-host NAME> (repeatable), or list the names,
comma-separated, in C<REVIEW_HELPER_ALLOW_HOSTS>. Any other name gets an error
page; this is what keeps hostile web pages from reaching the review through a
name of their own.

B<Anyone with the token URL can read the review, including the code it
shows, and post comments,> and so can anyone logged in to the server, with
no token at all. The server says so when it starts. Do not put a reverse
proxy (nginx, Caddy, ...) on the server in front of it: the proxy connects
from the server itself, so everyone who can reach the proxy gets in without
the token. To review together, give the token URL only to people you trust
with the code, directly; do not paste it into a ticket or a public channel.
The token is new each time the server starts. Over plain http, someone watching
the network could read it, so do this only on a network you trust, such as a
work network behind a firewall, and stop the server when you are done.

=head1 WORKING WITH AN AGENT

review-helper ships four skills: instructions your agent follows. Invoke a
skill by name, for example C</review-build> in Claude Code, or "use the
review-build skill" in any agent.

=over 4

=item review-notes

Use it B<before the agent writes any code> and keep it in effect for the
whole task. The agent creates the review and records a note whenever an
assumption proves wrong, it deviates from the plan, a test exposes a
misunderstanding, self-review corrects something, or a point deserves your
attention. It also serves a second agent adding its own flags to a review.

=item review-build

Use it when the work is committed, and again after more commits, a rebase
or a merge. The agent updates what the review covers, writes the
breakdowns of the files it changed, moves flags onto the new code, writes
the guide, checks the review and serves it.

=item review-feedback

Use it after you comment. The agent answers each comment and explanation
request in the discussion, under its own name, changes the code where you
asked, and brings the review up to date.

=item review-project

Use it to review a whole project, or one area of it, as it lands, or to
learn a codebase. See L</REVIEWING A WHOLE PROJECT>.

=back

=head2 Installing the skills

C<review-helper skills path> prints the directory the skills ship in, one
subdirectory per skill. Link the skills you use into your agent's skills
directory, one line per skill:

    ln -s "$(review-helper skills path)/SKILL" ~/.claude/skills/    # Claude Code
    ln -s "$(review-helper skills path)/SKILL" ~/.agents/skills/    # Codex

Replace C<SKILL> with the skill's name, such as C<review-build>, and create
the directory first if it does not exist. Or ask your agent to install the
review-helper skills. Linked skills follow the installed review-helper, so
upgrading it updates them.

Both agents load a skill whose directory is a symlink. In Claude Code, an
auto-update once removed symlinked skills
(L<https://github.com/anthropics/claude-code/issues/50052>); link them again
if they disappear. Its C</skills> menu may not list symlinked skills, though
they still load (L<https://github.com/anthropics/claude-code/issues/14836>).

=head2 Granting the skills' commands

Each skill's C<allowed-tools> line pre-grants C<review-helper>, read-only
C<git> commands, and writing files (the review's). Everything else a skill
runs follows your normal approvals, such as the commits B<review-feedback>
makes.

In Claude Code, a skill's commands are allowed only for the turn that invoked
it. To stop later prompts, allow C<Bash(review-helper *)> in your settings
(F<~/.claude/settings.json>, or F<.claude/settings.json> in a project):

    {
        "permissions": {
            "allow": ["Bash(review-helper *)"]
        }
    }

In Codex, add a rule to F<~/.codex/rules/default.rules>:

    prefix_rule(pattern = ["review-helper"], decision = "allow")

=head1 WHERE REVIEWS LIVE

Each review is a directory, F<reviews/E<lt>nameE<gt>/>, at the root of the
repository's main worktree, shared by every worktree of it. Breakdowns, in
F<reviews/breakdowns/>, are shared by every review. The agent adds
F</reviews/> to F<.git/info/exclude> so reviews stay out of your commits.

To keep reviews in git instead, make F<reviews/> a worktree of a branch of
its own with no shared history (C<git worktree add --orphan -b reviews
reviews>); commit, push and pull it like any branch. To share one review
without that, copy its directory and the breakdowns it uses, as a tarball
for example.

=head1 REVIEWING A WHOLE PROJECT

Use B<review-project> to review a codebase, or one area of it, as it is now,
or what changed since a point such as the last release. There is no author
journal and no commit-by-commit walk: the agent reads the code as it lands,
deduces what deserves attention from the history, docs, tests, loose ends
and, if you name a forge, the issues, and records them as flags. It then
writes a guided tour of the code as it is, which also serves for learning a
codebase. Play it with B<Play guide>.

=head1 COMMANDS

All commands run inside a git repository. Output goes to standard output;
errors go to standard error with a non-zero exit code.

C<review-helper> runs an implementation of the review-helper standard found
on your C<PATH>; this distribution's is C<review-helper-perl>, and the two
take the same commands. When several are installed, the first found on
your C<PATH> runs, unless C<REVIEW_HELPER_IMPL> names one (C<perl> and so
on). C<review-helper --which> lists the implementations it finds with their
paths, marks the one it runs with C<*>, and prints the versions that one
reports.

C<review-helper help> lists the commands; C<review-helper help COMMAND>, or
C<COMMAND --help>, prints one command's usage and options.

=over 4

=item review-helper REVIEW [--port N | --port-command CMD] [--listen ADDR] [--allow-host NAME]... [--open] [--reviewer NAME] [--repo-languages] [--repo-languages-rev REV]

=item review-helper serve REVIEW [--port N | --port-command CMD] [--listen ADDR] [--allow-host NAME]... [--open] [--reviewer NAME] [--repo-languages] [--repo-languages-rev REV]

Serve the review page for C<REVIEW> (a review's name, or its directory) on
127.0.0.1 and print its URL. C<--port> fixes the
port (the default is any free port). C<--port-command> instead runs C<CMD>
and listens on the port number it prints, for example a port-lease tool
that gives each worktree its own port; set C<REVIEW_HELPER_PORT_COMMAND> to
use one every time. C<CMD> is split on spaces and run without a shell.
C<--listen> listens on another address, such as C<0.0.0.0> for every
interface, and C<--allow-host> accepts another name for this machine (see
L</Reviewing from another machine>; C<REVIEW_HELPER_LISTEN> and
C<REVIEW_HELPER_ALLOW_HOSTS> set them every time, the names adding to those
of C<--allow-host>). C<--open> also opens your
browser on Linux and macOS, on the loopback URL when there is one.
C<--reviewer> names who is reviewing (see L</Who is reviewing>).
C<--repo-languages> loads the parts that run of the reviewed repository's
own language plugins you trust, and C<--repo-languages-rev> reads those
plugins from another revision (see L</LANGUAGE PLUGINS>).

=item review-helper note REVIEW [--flag COLOR] [--kind KIND] [--path PATH [--rev REV] [--lines LINES]] --sentence TEXT [--detail TEXT]

Add a note to a review and print its id. Without C<--flag> the note is a
journal entry; with it, a flag of C<COLOR>, C<yellow> or C<red>. C<KIND> is one
of C<deviation>, C<assumption>, C<self-review>, C<test-revealed>, C<note> or
C<other>, the default. C<--path> anchors it to a file, at C<--rev> or as the
file is in the working tree; C<--lines> (like C<3-5,9>) to lines of it.

=item review-helper comment REVIEW --body TEXT [--author NAME] [--parent ID] [--note ID | --path PATH [--rev REV] [--lines LINES] [--block NAME]] [--kind KIND]

Add a comment to a review's discussion and print its id: a reply to
C<--parent>, on a flag (C<--note>), on a file's lines or one of its blocks,
or on the whole review. C<--kind explain> asks for an explanation.

=item review-helper unflag REVIEW NOTE --reason TEXT [--author NAME]

Resolve a flag: it becomes a journal entry recording why and when, and the
comment threads on it are archived. Agents run this when a flag's problem is
fixed or you settled it.

=item review-helper check REVIEW

Check a review's files and print C<ok>, with how many of the text file
contents its commits change have no breakdown (not needed, or not written
yet); or list every problem and fail.

=item review-helper open-comments REVIEW

List the review's open threads, oldest first, whichever version of a file
each is on, with the lines it is on, its body and its replies. Agents run
this to find the comments they need to answer.

=item review-helper unused-breakdowns [--delete [--force]] [--dummy]

List the breakdowns no review uses any more, and with C<--delete> delete
them. C<--dummy> shows what C<--delete> would delete, and deletes nothing.
A breakdown not yet committed in the reviews worktree is kept. A review
whose commits cannot be found, or whose files do not parse, is named in a
warning, and then nothing is deleted unless C<--force>.

=item review-helper skills path

Print the directory the shipped skills are in.

=item review-helper languages [REVIEW] [--repo-languages-rev REV] [--repo-languages]

List the language plugins found, loaded or not, each with the files it
claims (extensions, names, C<#!> interpreters), what it replaces, and any
conflict or problem. With C<REVIEW>, the reviewed repository's own plugins
are listed too, each with its content hash, whether you trust it, whether
its parts that run load, and any choice it waits on (see
L</LANGUAGE PLUGINS>).

=item review-helper languages path NAME [REVIEW] [--repo-languages-rev REV] [--repo-languages]

Print the directory of the loaded plugin C<NAME>; a repository plugin's only
when its parts that run load.

=item review-helper languages trust NAME --hash HASH [REVIEW] [--repo-languages-rev REV]

Record that you trust the repository plugin C<NAME> at content hash
C<HASH>, as C<review-helper languages REVIEW> printed it, and print
C<trusted NAME HASH>.

=item review-helper languages choose NAME --use repository|installed --hash HASH [REVIEW] [--repo-languages-rev REV]

Record which plugin you choose where the repository plugin C<NAME> overlaps
plugins you have installed, and print C<chose USE for NAME HASH>.

=item review-helper version

Print the version of the standard this tool implements (the review file
format, these commands and the page's HTTP API) on a line starting
C<standard>, then the tool's own version on a line starting
C<implementation>.

=back

=head1 LANGUAGE PLUGINS

A file's kind, which picks how the page highlights it, renders its
documentation and links names in it, comes from language plugins, as
F<standards/PLUGINS.md> in the share directory describes. Three sets are
loaded:

=over 4

=item The shipped plugins

One per language this distribution knows, in its share directory.

=item Your own

One directory each in F<~/.config/review-helper/languages> (under
C<$XDG_CONFIG_HOME> when it is set), and in each directory
C<REVIEW_HELPER_LANGUAGES> lists (colon-separated), for a team sharing
plugins. One with the name of a shipped plugin replaces it. Install only
plugins you trust: the HTML a plugin's render command writes reaches the
page as it is, and the page's sanitizer is the only guard against it.

=item The reviewed repository's

A project may keep plugins for its own files in
F<.review-helper/languages/>. They are read from the revision the review
starts from on its base, never from the branch under review or your working
tree, so a plugin the branch adds or changes is reviewed as code and never
runs. A review with no base has none. Their data (the files they claim, a
grammar written as JSON) is always used. Their parts that run (a render
command, which runs on your machine; a page module or grammar module, which
runs in the review page; guidance and a drafter for agents) load only when
you start the server with C<--repo-languages> I<and> you have trusted that
plugin's exact content:

    review-helper languages REVIEW         # shows each one's hash: and trust:
    review-helper languages trust NAME --hash HASH REVIEW

Trust is recorded in F<~/.config/review-helper/trusted.json> (under
C<$XDG_CONFIG_HOME> when it is set) for this repository, the plugin and its
content: any change to the plugin needs your trust again. Trusting one means
accepting that the HTML it renders reaches the page with only the page's
sanitizer between it and the page, and that its commands run on your
machine.

A repository plugin with the name of one you have installed (or a shipped
one), or claiming the same files, waits on your choice: until you make it,
the installed plugin is used. C<review-helper languages REVIEW> shows
C<choice: pending> and what the two share;
C<review-helper languages choose NAME --use repository|installed --hash HASH REVIEW>
records your answer, which is asked again when either plugin changes.

=back

An agent following the shipped skills asks you these questions the first
time and whenever a plugin changes; only your answer counts. A server
listening beyond this machine with a repository plugin's parts that run
loaded warns that its page module runs in every reviewer's browser.

=head1 THE REVIEW FORMAT

The review format is an open, documented format, not a private detail of
this tool. One goal of the project is a standard base for AI-assisted code
review that other tools, agent skills and review processes can build on and
extend. It is specified in the Markdown file F<standards/FORMAT.md> in the
distribution's share directory, next to the F<skills> directory that
C<review-helper skills path> prints:

    less "$(review-helper skills path)/../standards/FORMAT.md"

Beside it, F<CLI.md> specifies the commands the skills rely on and how the
C<review-helper> command finds an implementation, and F<API.md> the HTTP API
the review page uses. The three make up one standard with one version, which
C<review-helper version> prints. In the source repository they are in the
top-level F<standards> directory.

=head1 SOURCE

The source code repository for Review-Helper can be found at
L<https://github.com/exodist/Review-Helper>.

=head1 MAINTAINERS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 AUTHORS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 COPYRIGHT

Copyright Chad Granum E<lt>exodist7@gmail.comE<gt>.

This program is free software; you can redistribute it and/or
modify it under the same terms as Perl itself.

See L<https://dev.perl.org/licenses/>

=cut
