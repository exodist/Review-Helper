// The fixture review the page drive (page-drive.mjs) runs against: a
// throwaway git repository made with plain git, and a review of it written
// directly as the files of standards/FORMAT.md (review.json, notes/,
// discussion/, seen/, guide.json and breakdowns/). No backend is involved:
// serve the result with any backend. This file is the authoritative
// description of the fixture's content; conformance/README.md, "Fixtures",
// says how to use it.
//
// Usage: node conformance/fixtures.mjs DIR [CONFIG]
//
// DIR (new or empty) becomes the repository; the review is
// DIR/reviews/fixture. Prints the review's directory. CONFIG, when given
// (new or empty), becomes a configuration directory holding the user
// plugin `dirty` (DIRTY_PLUGIN): serve with XDG_CONFIG_HOME set to it, and
// docs/hostile.dirty has rendered docs holding hostile markup, which the
// page drive checks the page neutralizes.
//
// The page drive imports the constants below (names, sentences, the
// reviewer) so the two stay in step.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const REVIEW = 'fixture';
export const TITLE = 'Fixture review';
// The server must name its reviewer this (REVIEW_HELPER_REVIEWER, or the
// backend's --reviewer).
export const REVIEWER = 'Tess Tester <tess@example.com>';
export const ANN = 'Ann Other <ann@example.com>';
export const AGENT = 'Agent <agent@example.com>';

// ---- the code ----

// A long sub after the last change, so the page can scroll every change of
// Foo.pm to the top of the window.
const DESCRIBE = 'sub describe ($self) {\n    my @parts;\n'
    + Array.from({ length: 30 }, (_, i) => `    push @parts, 'part ${i + 1}';\n`).join('')
    + "    return join ', ', @parts;\n}\n";

// The top of Foo.pm, the same in both commits: a module in the review, one
// not in it and a pragma loaded; the module named in a comment, a string and
// code. Module names in Perl code are links (the page drive).
const FOO_HEAD = `package Foo;
use v5.36;
use utf8;
use Foo::Bar;
use List::Util qw(sum);

# Foo::Bar makes the parts.
my $MAKER = 'Foo::Bar';
my $MAKE = Foo::Bar->can('new');
`;

const FOO_1 = `${FOO_HEAD}
sub new ($class, %args) {
    return bless {%args}, $class;
}

sub name ($self) {
    return $self->{name};
}

sub size ($self) {
    return $self->{size} // 0;
}

${DESCRIBE}
1;

__END__

=head1 NAME

Foo - a thing with a name

=head1 DESCRIPTION

Foo holds a name and a size.

It does nothing else yet.

See L<Foo::Bar>, L<the site|https://example.com/foo> and L<x|javascript:alert(1)>.

=head1 METHODS

=head2 new

Makes a Foo.

=head2 name

=head2 size

Accessors: the name, and the size.

=cut
`;

const FOO_2 = `${FOO_HEAD}
sub new ($class, %args) {
    return bless {%args}, $class;
}

sub name ($self) {
    return $self->{name} // 'anon';
}

sub size ($self) {
    return $self->{size} // 0;
}

sub greet ($self) {
    my $name = $self->name;
    return "Hello, $name!";
}

${DESCRIBE}
1;

__END__

=head1 NAME

Foo - a thing with a name

=head1 DESCRIPTION

Foo holds a name and a size, and greets S<one by one>.

See L<Foo::Bar>, L<the sum|Basket/sum>, L<Some::Where/Usage>, L</greet>,
L<the site|https://example.com/foo> and L<x|javascript:alert(1)>.

It greets in English only.

=head1 METHODS

=head2 new

Makes a Foo.

=head2 name

=head2 size

Accessors: the name (or C<anon>), and the size.

=head2 greet

Returns a greeting.

=cut
`;

const README_1 = `# Widget

A widget for testing.

## Install

Run the installer.

## Usage

Call it once.
`;

const README_2 = `# Widget

A widget for testing.

## Install

Run the installer.

## Usage

Call it as often as you like.

## Limits

None known yet.
`;

// Old.pm's total documents itself, and becomes Basket.pm's sum, which does
// not: the change deletes the sub's documentation and keeps its code.
const OLD = `package Old;
use v5.36;

# Adds the items up.
sub total (@items) {
    my $t = 0;
    $t += $_ for @items;
    return $t;
}

1;
`;

const BASKET = OLD.replace('package Old;', 'package Basket;').replace('# Adds the items up.\nsub total', 'sub sum');

const NEW = `package New;
use v5.36;

sub hello () { 'hello' }

1;
`;

// util.js imports a file of the review (by a relative specifier with no
// extension: ts/pad.ts), an npm package and a Node built-in; import
// specifiers are links (the page drive). pad.ts, a TypeScript file the
// review does not change, imports util.js back, so TypeScript's code links
// (the JavaScript plugin's page module) are checked too, and its JSDoc
// renders.
const UTIL_JS = `import { readFileSync } from 'node:fs';
import chalk from 'chalk';
import { pad } from '../ts/pad';

/**
 * Join words with a separator.
 */
export function join(words, sep = ' ') {
    return words.join(sep);
}
`;

const PAD_TS = `import { join } from '../js/util.js';

/**
 * Pad a word on the left to a width.
 */
export function pad(word: string, width: number): string {
    return join([' '.repeat(Math.max(0, width - word.length)), word], '');
}
`;

// A file of a minimal plugin (css: recognized and highlighted, no more).
const STYLE_CSS = `body { color: black; }
.box { margin: 0 auto; }
`;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const BYTES_1 = Buffer.from(Array.from({ length: 16 }, (_, i) => i));
const BYTES_2 = Buffer.from(Array.from({ length: 16 }, (_, i) => 15 - i));

// ---- what the drive checks against ----

// The review's commits, oldest first.
export const COMMITS = ['Teach Foo to greet', 'Rename Old to Basket and tidy'];

export const NOTE = {
    greet: { id: 'flag-greet', color: 'red', sentence: 'greet interpolates the name unescaped.' },
    name: { id: 'flag-name', color: 'yellow', sentence: 'name falls back to anon.' },
    readme: { id: 'flag-readme', color: 'yellow', sentence: 'The Limits section is a draft.' },
    size: { id: 'resolved-size', sentence: 'size returned undef for an empty Foo.', reason: 'Fixed: size returns 0.' },
    newpm: { id: 'journal-new', sentence: 'Added New.pm as a stub.' },
    suite: { id: 'journal-suite', sentence: 'Ran the whole suite: all pass.' },
};

export const COMMENT = {
    review: { id: 'c-review', body: 'Is the rename final?' },
    reviewReply: { id: 'c-review-reply', body: 'Yes, Basket is the name now.' },
    reviewOld: { id: 'c-review-old', body: 'An old question about the plan.' },
    line: { id: 'c-line', body: 'Why anon and not undef?' },
    lineReply: { id: 'c-line-reply', body: 'Callers print it.' },
    fileOld: { id: 'c-file-old', body: 'Settled: keep the accessors together.' },
    flag: { id: 'c-flag', body: 'Should this escape HTML?' },
    size: { id: 'c-size', body: 'Does size need a test?' },
    // On Foo.pm as it was at the start: hidden by the change, still listed.
    earlier: { id: 'c-earlier', body: 'Should name ever be undef?' },
    // On Old.pm, which the review renames to Basket.pm.
    renamed: { id: 'c-renamed', body: 'Is total the right name?' },
};

export const GUIDE = [
    'This change teaches Foo to greet, and renames Old to Basket.',
    'The new greet method builds a greeting from the name.',
    'The readme gains a Limits section.',
    'The second commit renames Old to Basket.',
];

// ---- a plugin whose HTML is hostile ----

// A file of the user plugin `dirty`, unchanged by the review, whose one
// free-standing docs section its render command renders as DIRTY_HTML:
// scripts, event handlers and links the page must neutralize, among
// formatting it must keep (S<>'s nowrap span, a named code example).
export const DIRTY_FILE = 'docs/hostile.dirty';
export const DIRTY_BLOCK = 'Hostile';
const DIRTY_TEXT = 'Hostile documentation.\n\ncode\n';
export const DIRTY_HTML = '<h2>Hostile</h2>'
    + '<p onclick="window.pwned=1">Kept <span style="white-space: nowrap;">on one line</span>, <em>em</em>.</p>'
    + '<script>window.pwned=1</script><img src="" alt="i" onerror="window.pwned=1">'
    + '<style>.flag-icon, .docs-dot, .rendered { visibility: hidden }</style>'
    + '<iframe src="javascript:window.pwned=1"></iframe><form action="javascript:window.pwned=1"><button>b</button></form>'
    + '<a href="javascript:window.pwned=1" title="t">js</a>'
    + '<a href="https://example.com/h" target="_top" rel="opener">web</a>'
    + '<a data-section="Hostile" href="javascript:window.pwned=1" onmouseover="window.pwned=1">section</a>'
    + '<a href="data:text/html,x">data</a>'
    + '<svg><a href="javascript:window.pwned=1"><text>svg</text></a><script>window.pwned=1</script></svg>'
    + '<pre><code class="language-perl evil" onclick="window.pwned=1">my $x = 1;</code></pre>';

// The user plugin `dirty`, in CONFIG/review-helper/languages/dirty: it
// claims .dirty and renders every block as DIRTY_HTML, with POSIX sh.
function writeDirtyPlugin(config) {
    config = path.resolve(config);
    fs.mkdirSync(config, { recursive: true });
    if (fs.readdirSync(config).length) throw new Error(`${config} is not empty`);
    const dir = path.join(config, 'review-helper', 'languages', 'dirty');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'files.json'), JSON.stringify({ extensions: ['.dirty'] }) + '\n');
    fs.writeFileSync(path.join(dir, 'language.json'), JSON.stringify({
        format: 1, name: 'dirty', title: 'Dirty',
        docs: [{ format: 'dirty', rendered_by: 'backend', examples: null }],
        render: { command: ['./render'], requires: ['sh'] },
    }, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'hostile.html'), DIRTY_HTML);
    fs.writeFileSync(path.join(dir, 'render'), '#!/bin/sh\n'
        + '[ "$1" = check ] && exit 0\n'
        + 'cat > /dev/null\n'
        + 'printf \'ok\\n%s\\n\' "$(wc -c < hostile.html | tr -d \' \')"\n'
        + 'cat hostile.html\n', { mode: 0o755 });
}

// ---- building it ----

const GIT_ENV = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Agent', GIT_AUTHOR_EMAIL: 'agent@example.com',
    GIT_COMMITTER_NAME: 'Agent', GIT_COMMITTER_EMAIL: 'agent@example.com',
};

function git(dir, ...args) {
    const r = spawnSync('git', ['-C', dir, ...args], { env: GIT_ENV, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
}

// Write each path => content (null deletes), commit at time t, return the sha.
function commit(dir, message, t, files) {
    for (const [p, content] of Object.entries(files)) {
        const file = path.join(dir, p);
        if (content == null) {
            git(dir, 'rm', '-q', '--', p);
            continue;
        }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        git(dir, 'add', '--', p);
    }
    const date = `${t} +0000`;
    const r = spawnSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', message], { env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git commit: ${r.stderr}`);
    return git(dir, 'rev-parse', 'HEAD');
}

// Pretty-printed with sorted keys, as FORMAT.md asks of writers.
function sorted(v) {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])]));
    return v;
}

function writeJSON(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(sorted(data), null, 2) + '\n');
}

// The 1-based number of the line of text that is exactly line, the first
// after line number after.
function at(text, line, after = 0) {
    const lines = text.split('\n');
    for (let i = after; i < lines.length; i++) if (lines[i] === line) return i + 1;
    throw new Error(`no line ${JSON.stringify(line)} after ${after}`);
}

// A code block: its lines from the line starting it to the line ending it.
function block(text, name, first, last, extra = {}) {
    const a = at(text, first);
    return { name, lines: [[a, at(text, last, a - 1)]], first_line: first.trim(), ...extra };
}

// The lines of POD from heading to the line before the next heading or
// =cut, blank lines at the end left out.
function pod(text, heading) {
    const lines = text.split('\n');
    const a = at(text, heading);
    let z = a;
    while (z < lines.length && !/^=/.test(lines[z])) z++;
    while (z > a && !lines[z - 1].trim()) z--;
    return [a, z];
}

function fooBreakdown(text, greet) {
    const accessors = [pod(text, '=head2 name')[0], pod(text, '=head2 size')[1]];
    const blocks = [
        block(text, 'new', 'sub new ($class, %args) {', '}', { doc_lines: [pod(text, '=head2 new')] }),
        // name and size share one paragraph of documentation.
        block(text, 'name', 'sub name ($self) {', '}', { doc_lines: [accessors] }),
        block(text, 'size', 'sub size ($self) {', '}', { doc_lines: [accessors] }),
    ];
    if (greet) blocks.push(block(text, 'greet', 'sub greet ($self) {', '}', { doc_lines: [pod(text, '=head2 greet')] }));
    blocks.push(block(text, 'describe', 'sub describe ($self) {', '}'));
    // Free-standing docs sections: POD that belongs to no sub.
    blocks.push({ name: 'Name', doc_lines: [pod(text, '=head1 NAME')] });
    blocks.push({ name: 'Description', doc_lines: [pod(text, '=head1 DESCRIPTION')] });
    // The METHODS chapter owns its POD lines no item claims (blank lines
    // between items, =cut).
    const claimed = new Set(blocks.flatMap(b => (b.doc_lines ?? []).flatMap(([a, z]) => Array.from({ length: z - a + 1 }, (_, i) => a + i))));
    const chapter = [];
    for (let n = at(text, '=head1 METHODS'); n <= at(text, '=cut'); n++) {
        if (claimed.has(n)) continue;
        if (chapter.length && chapter.at(-1)[1] === n - 1) chapter.at(-1)[1] = n;
        else chapter.push([n, n]);
    }
    blocks.push({ name: 'Methods', doc_lines: chapter });
    return blocks;
}

function readmeBreakdown(text) {
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const starts = lines.flatMap((l, i) => (/^## /.test(l) ? [i + 1] : []));
    return starts.map((a, i) => {
        let z = (starts[i + 1] ?? lines.length + 1) - 1;
        while (z > a && !lines[z - 1].trim()) z--;
        return { name: lines[a - 1].slice(3), lines: [[a, z]], first_line: lines[a - 1] };
    });
}

export function buildFixture(dir, config = null) {
    dir = path.resolve(dir);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.readdirSync(dir).length) throw new Error(`${dir} is not empty`);
    git(dir, 'init', '-q', '-b', 'main');
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), 'reviews/\n');

    const t0 = 1764000000;
    const start = commit(dir, 'Start', t0, {
        'lib/Foo.pm': FOO_1,
        'lib/Foo/Bar.pm': 'package Foo::Bar;\n1;\n',
        'lib/Old.pm': OLD,
        'lib/Util.pm': 'package Util;\n1;\n',
        'README.md': README_1,
        'gone.txt': 'Soon gone.\nIts first line is its documentation.\n',
        'data.bin': BYTES_1,
        't/basic.t': 'use Test2::V0;\nok(1);\ndone_testing;\n',
        'ts/pad.ts': PAD_TS,
        'docs/style.css': STYLE_CSS,
        [DIRTY_FILE]: DIRTY_TEXT,
    });
    git(dir, 'checkout', '-q', '-b', 'feature');
    const c1 = commit(dir, `${COMMITS[0]}\n\nAdds greet, New.pm and util.js; the readme grows.`, t0 + 60, {
        'lib/Foo.pm': FOO_2,
        'lib/New.pm': NEW,
        'js/util.js': UTIL_JS,
        'README.md': README_2,
    });
    git(dir, 'mv', 'lib/Old.pm', 'lib/Basket.pm');
    const c2 = commit(dir, COMMITS[1], t0 + 120, {
        'lib/Basket.pm': BASKET,
        'gone.txt': null,
        'docs/logo.png': PNG,
        'data.bin': BYTES_2,
    });
    git(dir, 'checkout', '-q', 'main');

    const blob = (rev, p) => git(dir, 'rev-parse', `${rev}:${p}`);
    const reviews = path.join(dir, 'reviews');
    const rdir = path.join(reviews, REVIEW);
    writeJSON(path.join(rdir, 'review.json'), { title: TITLE, base: 'main', head: 'feature' });

    // Breakdowns of every content the review shows of these files.
    const bd = (b, blocks) => writeJSON(path.join(reviews, 'breakdowns', `${b}.json`), blocks);
    const foo1 = blob(start, 'lib/Foo.pm');
    const foo2 = blob(c1, 'lib/Foo.pm');
    const readme2 = blob(c1, 'README.md');
    bd(foo1, fooBreakdown(FOO_1, false));
    bd(foo2, fooBreakdown(FOO_2, true));
    bd(blob(start, 'README.md'), readmeBreakdown(README_1));
    bd(readme2, readmeBreakdown(README_2));
    bd(blob(start, 'lib/Old.pm'), [block(OLD, 'total', 'sub total (@items) {', '}', { doc_lines: [[4, 4]] })]);
    // The renamed sub names its old name.
    bd(blob(c2, 'lib/Basket.pm'), [block(BASKET, 'sum', 'sub sum (@items) {', '}', { renamed_from: 'total' })]);
    bd(blob(c1, 'lib/New.pm'), [{ name: 'hello', lines: [[4, 4]], first_line: "sub hello () { 'hello' }" }]);
    bd(blob(start, DIRTY_FILE), [{ name: DIRTY_BLOCK, doc_lines: [[1, 1]] }]);
    // A deleted file's documentation is deleted with it.
    bd(blob(start, 'gone.txt'), [{ name: 'Gone', doc_lines: [[1, 1]] }]);
    const jsdoc = text => [at(text, '/**'), at(text, ' */')];
    bd(blob(c1, 'js/util.js'), [block(UTIL_JS, 'join', "export function join(words, sep = ' ') {", '}', { doc_lines: [jsdoc(UTIL_JS)] })]);
    bd(blob(start, 'ts/pad.ts'), [block(PAD_TS, 'pad', 'export function pad(word: string, width: number): string {', '}', { doc_lines: [jsdoc(PAD_TS)] })]);

    const fooAt = line => at(FOO_2, line);
    const note = (n, fields) => writeJSON(path.join(rdir, 'notes', `${n.id}.json`), { sentence: n.sentence, ...fields });
    note(NOTE.greet, {
        time: t0 + 200, color: 'red', kind: 'deviation',
        detail: 'The greeting goes into HTML. Escape it, or say callers must.',
        anchors: [{ path: 'lib/Foo.pm', blob: foo2, lines: [[fooAt('    return "Hello, $name!";'), fooAt('    return "Hello, $name!";')]] }],
    });
    note(NOTE.name, {
        time: t0 + 210, color: 'yellow', kind: 'assumption',
        detail: 'Assumed no caller tells a missing name from an empty one.',
        reason: 'Was red until the callers were checked.',
        anchors: [{ path: 'lib/Foo.pm', blob: foo2, lines: [[fooAt("    return $self->{name} // 'anon';"), fooAt("    return $self->{name} // 'anon';")]] }],
    });
    note(NOTE.readme, {
        time: t0 + 220, color: 'yellow', kind: 'note',
        anchors: [{ path: 'README.md', blob: readme2, lines: [[at(README_2, '## Limits'), at(README_2, 'None known yet.')]] }],
    });
    // A flag resolved since: a journal entry now.
    note(NOTE.size, {
        time: t0 + 230, kind: 'self-review',
        resolved: { reason: NOTE.size.reason, time: t0 + 300, color: 'yellow' },
        anchors: [{ path: 'lib/Foo.pm', blob: foo2, lines: [[fooAt('    return $self->{size} // 0;'), fooAt('    return $self->{size} // 0;')]] }],
    });
    note(NOTE.newpm, { time: t0 + 240, kind: 'note', anchors: [{ path: 'lib/New.pm', blob: blob(c1, 'lib/New.pm') }] });
    note(NOTE.suite, { time: t0 + 250, kind: 'test-revealed', detail: 'Every test passes on both commits.' });

    const say = (c, fields) => writeJSON(path.join(rdir, 'discussion', `${c.id}.json`), { body: c.body, ...fields });
    say(COMMENT.review, { time: t0 + 400, author: ANN });
    say(COMMENT.reviewReply, { time: t0 + 410, author: AGENT, parent: COMMENT.review.id });
    say(COMMENT.reviewOld, { time: t0 + 300, author: ANN, archived: { time: t0 + 350, by: ANN } });
    const nameLine = fooAt("    return $self->{name} // 'anon';");
    say(COMMENT.line, { time: t0 + 420, author: REVIEWER, anchor: { path: 'lib/Foo.pm', blob: foo2, lines: [[nameLine, nameLine]] } });
    say(COMMENT.lineReply, { time: t0 + 430, author: AGENT, parent: COMMENT.line.id });
    say(COMMENT.fileOld, { time: t0 + 310, author: ANN, archived: { time: t0 + 360, by: ANN }, anchor: { path: 'lib/Foo.pm', blob: foo2, lines: [[nameLine, nameLine]] } });
    say(COMMENT.flag, { time: t0 + 440, author: ANN, anchor: { note: NOTE.greet.id } });
    const earlier = at(FOO_1, '    return $self->{name};');
    say(COMMENT.earlier, { time: t0 + 150, author: REVIEWER, anchor: { path: 'lib/Foo.pm', blob: foo1, lines: [[earlier, earlier]] } });
    const total = at(OLD, 'sub total (@items) {');
    say(COMMENT.renamed, { time: t0 + 160, author: REVIEWER, anchor: { path: 'lib/Old.pm', blob: blob(start, 'lib/Old.pm'), lines: [[total, total]] } });
    // Unflagging archived the thread on the resolved flag.
    say(COMMENT.size, { time: t0 + 250, author: ANN, anchor: { note: NOTE.size.id }, archived: { time: t0 + 300, by: AGENT } });

    // The reviewer has seen the readme's flag already.
    const seenName = REVIEWER.replace(/[^A-Za-z0-9._-]+/g, '-');
    writeJSON(path.join(rdir, 'seen', `${seenName}.json`), { reviewer: REVIEWER, notes: { [NOTE.readme.id]: t0 + 500 } });

    const greet = fooBreakdown(FOO_2, true).find(b => b.name === 'greet');
    writeJSON(path.join(rdir, 'guide.json'), [
        { target: {}, commentary: GUIDE[0] },
        { target: { path: 'lib/Foo.pm', block: 'greet' }, highlight: greet.lines, commentary: GUIDE[1] },
        { target: { path: 'README.md', view: 'diff' }, commentary: GUIDE[2] },
        { target: { path: 'lib/Basket.pm', commit: c2 }, commentary: GUIDE[3] },
    ]);
    if (config) writeDirtyPlugin(config);
    return rdir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const args = process.argv.slice(2);
    if (args.length < 1 || args.length > 2) {
        console.error('Usage: node conformance/fixtures.mjs DIR [CONFIG]');
        process.exit(2);
    }
    try {
        console.log(buildFixture(args[0], args[1] ?? null));
    }
    catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
