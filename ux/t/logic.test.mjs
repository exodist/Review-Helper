// Test origin: AI
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import hljs from '../js/highlight/core.min.js';
import perl from '../js/highlight/perl.min.js';
import javascript from '../js/highlight/javascript.min.js';
import pageHljs from '../js/languages.js';
import * as perlPage from '../../languages/perl/page.js';
import {
    splitHighlighted, highlightLines, unifiedRows, splitRows, textBlocks, inlineCode, escapeHtml, orderVoices,
    identityLine, speechSentences, SPEECH_MAX,
    buildTree, treeEntries, statusClass, parentDirs, changeRuns, fileSegments, blockStatuses, blockAt, rangeOf,
    emptyState, encodeState, decodeState,
    groupUnits, docText, chunkRanges, highlightChunks, splitRuns, runPieces, stepState, walkOrder, DOC_ORDERS, arrangeGroups, dropDocGaps, docStatus,
    webLink, docLink, codeClass, sectionBlock, viewedBlobs, shownBlob, fileViewed, unviewedPaths,
    plainClick, componentIndex, componentPath, registryLink, linkRefs,
    normText, wordTokens, textSimilarity, DOC_SIMILAR, docElementDiff, wordDiff,
} from '../js/logic.js';

hljs.registerLanguage('perl', perl);
hljs.registerLanguage('javascript', javascript);

// The shipped plugins' manifests (languages/ at the top of the repository).
const LANGUAGES = new URL('../../languages/', import.meta.url);
const manifestOf = name => JSON.parse(fs.readFileSync(new URL(`${name}/language.json`, LANGUAGES), 'utf8'));
const PERL = manifestOf('perl');

const stripTags = s => s.replace(/<[^>]*>/g, '');
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const balanced = s => (s.match(/<span/g) || []).length === (s.match(/<\/span>/g) || []).length;

test('splitHighlighted closes and reopens spans across newlines', () => {
    const lines = splitHighlighted('a<span class="x">b\nc<span class="y">d\ne</span>f\ng</span>h');
    assert.deepEqual(lines, [
        'a<span class="x">b</span>',
        '<span class="x">c<span class="y">d</span></span>',
        '<span class="x"><span class="y">e</span>f</span>',
        '<span class="x">g</span>h',
    ]);
});

test('splitHighlighted keeps empty and trailing lines', () => {
    assert.deepEqual(splitHighlighted('a\n\nb\n'), ['a', '', 'b', '']);
});

test('highlightLines over Perl with POD and a heredoc', () => {
    const src = [
        'package Foo;',
        'my $x = <<"EOT";',
        'not <code> here',
        'EOT',
        '',
        'sub bar { return "a & b" }',
        '',
        '__END__',
        '',
        '=head1 NAME',
        '',
        'Foo - thing',
        '',
        '=cut',
        '',
    ].join('\n');
    const lines = highlightLines(hljs, src, 'perl');
    const want = src.replace(/\n$/, '').split('\n');
    assert.equal(lines.length, want.length);
    lines.forEach((l, i) => {
        assert.ok(balanced(l), `line ${i + 1} balanced: ${l}`);
        assert.equal(unescape(stripTags(l)), want[i], `line ${i + 1} text`);
    });
    // The POD block is one comment span split over its lines.
    assert.match(lines[11], /hljs-comment/);
});

test('highlightLines over a JS template literal', () => {
    const src = 'const s = `a\n${b}\nc`;\nf();\n';
    const lines = highlightLines(hljs, src, 'javascript');
    assert.equal(lines.length, 4);
    assert.match(lines[2], /^<span class="hljs-string">c`<\/span>/);
    lines.forEach(l => assert.ok(balanced(l)));
});

test('highlightLines escapes plain text: no language, or one highlight.js does not have', () => {
    assert.deepEqual(highlightLines(hljs, '<a>\nb & c\n', null), ['&lt;a&gt;', 'b &amp; c']);
    assert.deepEqual(highlightLines(hljs, '<a>\n', 'cobol'), ['&lt;a&gt;']);
    assert.equal(escapeHtml(`"'`), '&quot;&#39;');
});

test('every shipped plugin\'s hljs highlighter is a language the page registers', () => {
    const names = fs.readdirSync(LANGUAGES).filter(n => !n.startsWith('.'));
    assert.ok(names.length > 20, 'the shipped set');
    for (const name of names) {
        const lang = manifestOf(name).highlighter?.hljs;
        assert.ok(lang, `${name} names an hljs language`);
        assert.ok(pageHljs.getLanguage(lang), `${name}: ${lang} is registered`);
    }
});

test('highlightLines over a shell script', () => {
    const src = '#!/bin/sh\nset -e\nfor f in "$@"; do\n    echo "$f" # each\ndone\n';
    const lines = highlightLines(pageHljs, src, 'bash');
    assert.equal(lines.length, 5);
    assert.match(lines[0], /hljs-meta/);
    assert.match(lines[2], /hljs-keyword">for</);
    assert.match(lines[3], /hljs-comment/);
    lines.forEach((l, i) => assert.equal(unescape(stripTags(l)), src.split('\n')[i]));
});

const hunks = [{
    old_start: 10, old_count: 5, new_start: 10, new_count: 4,
    lines: [
        { type: ' ', text: 'a', old: 10, new: 10 },
        { type: '-', text: 'b', old: 11 },
        { type: '-', text: 'c', old: 12 },
        { type: '-', text: 'd', old: 13 },
        { type: '+', text: 'B', new: 11 },
        { type: '+', text: 'C', new: 12 },
        { type: ' ', text: 'e', old: 14, new: 13 },
        { type: '+', text: 'f', new: 14 },
    ],
}];

test('unifiedRows', () => {
    const rows = unifiedRows(hunks);
    assert.equal(rows[0].header, '@@ -10,5 +10,4 @@');
    assert.equal(rows.length, 9);
    assert.deepEqual(rows[2], { kind: 'line', type: '-', old: 11, new: null, text: 'b' });
    assert.deepEqual(rows[5], { kind: 'line', type: '+', old: null, new: 11, text: 'B' });
});

test('splitRows pairs removals with additions', () => {
    const rows = splitRows(hunks);
    const sig = rows.slice(1).map(r => `${r.left ? r.left.type + r.left.line : '_'}|${r.right ? r.right.type + r.right.line : '_'}`);
    assert.deepEqual(sig, [' 10| 10', '-11|+11', '-12|+12', '-13|_', ' 14| 13', '_|+14']);
});

test('textBlocks and inlineCode', () => {
    assert.deepEqual(textBlocks('One\ntwo.\n\n- a\n- b\n  more\nAfter'), [
        { type: 'p', text: 'One two.' },
        { type: 'ul', items: ['a', 'b more'] },
        { type: 'p', text: 'After' },
    ]);
    assert.deepEqual(textBlocks(null), []);
    assert.deepEqual(inlineCode('call `foo()` now'), [
        { code: false, text: 'call ' }, { code: true, text: 'foo()' }, { code: false, text: ' now' },
    ]);
});

test('orderVoices', () => {
    const voices = [
        { name: 'Net', lang: 'en-US', localService: false },
        { name: 'Hans', lang: 'de-DE', localService: true },
        { name: 'Ann', lang: 'en_GB', localService: true },
    ];
    const { list, dflt } = orderVoices(voices, 'en');
    assert.deepEqual(list.map(x => x.voice.name), ['Hans', 'Ann', 'Net']);
    assert.match(list[2].label, /online: text leaves this machine/);
    assert.doesNotMatch(list[0].label, /online/);
    assert.equal(dflt.voice.name, 'Ann');
    assert.equal(orderVoices(voices, 'fr').dflt.voice.name, 'Hans');
    assert.equal(orderVoices([voices[0]], 'en').dflt, null, 'never an online voice by default');
    assert.equal(orderVoices([], 'en').dflt, null);
    assert.equal(orderVoices([voices[0], voices[1]], 'en').dflt.voice.name, 'Hans', 'on-device before an online voice in the page language');
});

test('speechSentences: agent prose as speech reads it', () => {
    assert.deepEqual(speechSentences('The `Foo::Bar->new` call works. It **does** _this_ now! Is it?'),
        ['The Foo, Bar, new call works.', 'It does this now!', 'Is it?'], 'one sentence each; backticks and emphasis go; :: and -> read as a pause');
    assert.deepEqual(speechSentences('Done. `->new` builds; `$x->y` too. Ends at `Foo::`.'), ['Done.', 'new builds; $x, y too.', 'Ends at Foo.'],
        'a pause at either end of a sentence, or next to other punctuation, is dropped');
    assert.deepEqual(speechSentences('Use x, i.e., y. Or e.g., z.'), ['Use x, i.e., y.', 'Or e.g., z.'], "the author's own commas stay, so an abbreviation does not end a sentence");
    assert.deepEqual(speechSentences('Keeps snake_case_name and 2 * 3 as written.'), ['Keeps snake_case_name and 2 * 3 as written.'], 'underscores and stars inside words or alone stay');
    assert.deepEqual(speechSentences('# Head\n\nOne. Two.\n\n- an item `a`\n- a [link](https://x.example/) item\n> Quoted.'),
        ['Head', 'One.', 'Two.', 'an item a', 'a link item', 'Quoted.'], 'headings, bullets, quotes and link targets lose their markers');
    assert.deepEqual(speechSentences('Wrapped\nacross lines.'), ['Wrapped across lines.'], 'a paragraph is one run of text');
    assert.deepEqual(speechSentences(''), [], 'nothing to read');
    assert.deepEqual(speechSentences('`::` ->'), [], 'nor only markers');
    const clauses = Array.from({ length: 30 }, (_, i) => `clause ${i} of it;`).join(' ');
    const cut = speechSentences(clauses);
    assert.ok(cut.length > 1 && cut.every(x => x.length <= SPEECH_MAX && x.endsWith(';')) && cut.join(' ') === clauses, 'a long sentence is cut at its semicolons, in pieces up to the cap');
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    const cutWords = speechSentences(words);
    assert.ok(cutWords.length > 1 && cutWords.every(x => x.length <= SPEECH_MAX) && cutWords.join(' ') === words, 'with no punctuation, between words');
});

test('identityLine', () => {
    assert.equal(identityLine({ user: 'ann', host: 'box', repo: 'Foo' }), 'ann@box · Foo');
    assert.equal(identityLine({ user: 'ann', repo: 'Foo' }), 'ann · Foo');
    assert.equal(identityLine({ host: 'box' }), 'box');
    assert.equal(identityLine({}), null);
    assert.equal(identityLine(undefined), null);
});

test('buildTree nests files in directories and marks what changed', () => {
    const root = buildTree([{ path: 'README' }, { path: 'lib/A.pm', status: 'M' }, { path: 'lib/x/B.pm' }, { path: 't/a.t', status: 'D' }]);
    assert.deepEqual(root.files.map(f => f.name), ['README']);
    assert.deepEqual(root.dirs.map(d => [d.path, d.changed]), [['lib', true], ['t', true]]);
    const lib = root.dirs[0];
    assert.deepEqual(lib.dirs.map(d => [d.path, d.changed]), [['lib/x', false]]);
    assert.equal(lib.files[0].name, 'A.pm');
    assert.equal(root.changed, true);
});

test('treeEntries: A-Z, directories and files mixed, or what changed first', () => {
    const root = buildTree([{ path: 'b.txt' }, { path: 'a.txt' }, { path: 'c.txt', status: 'A' }, { path: 'z/1' }, { path: 'y/2', status: 'M' }]);
    assert.deepEqual(treeEntries(root, 'az').map(e => e.name), ['a.txt', 'b.txt', 'c.txt', 'y', 'z']);
    assert.deepEqual(treeEntries(root, 'changed').map(e => e.name), ['c.txt', 'y', 'a.txt', 'b.txt', 'z']);
});

test('treeEntries: a module sits beside its directory, the file first', () => {
    const root = buildTree(['Role/x.pm', 'Role.pm', 'Map.pm', 'Manual/a.pm', 'Manual.pm', 'Dialect/b.pm', 'DB.pm', '.perltidyrc'].map(path => ({ path })));
    assert.deepEqual(treeEntries(root, 'az').map(e => e.name), ['.perltidyrc', 'DB.pm', 'Dialect', 'Manual.pm', 'Manual', 'Map.pm', 'Role.pm', 'Role']);
});

test('statusClass and parentDirs', () => {
    assert.deepEqual(['A', 'D', 'M', 'R', undefined].map(statusClass), ['added', 'deleted', 'changed', 'changed', '']);
    assert.deepEqual(parentDirs('a/b/c.txt'), ['a', 'a/b']);
    assert.deepEqual(parentDirs('c.txt'), []);
});

test('changeRuns: each run of removals then additions, where it sits', () => {
    const runs = changeRuns(hunks);
    assert.equal(runs.length, 2);
    assert.deepEqual([runs[0].old, runs[0].new, runs[0].at], [[11, 13], [11, 12], 11]);
    assert.deepEqual([runs[1].old, runs[1].new, runs[1].at], [null, [14, 14], 14]);

    const removal = changeRuns([{ old_start: 4, old_count: 2, new_start: 3, new_count: 0, lines: [{ type: '-', old: 4, text: 'x' }, { type: '-', old: 5, text: 'y' }] }]);
    assert.deepEqual([removal[0].old, removal[0].new, removal[0].at], [[4, 5], null, 4], 'a removal at the end sits after the last line kept');
});

test('fileSegments: unchanged lines around each change', () => {
    const runs = changeRuns(hunks);
    const segs = fileSegments(16, runs);
    assert.deepEqual(segs.map(s => (s.lines ? `${s.lines[0]}-${s.lines[1]}` : `run${runs.indexOf(s.run)}`)), ['1-10', 'run0', '13-13', 'run1', '15-16']);

    const removal = changeRuns([{ old_start: 2, old_count: 1, new_start: 1, new_count: 0, lines: [{ type: '-', old: 2, text: 'x' }] }]);
    assert.deepEqual(fileSegments(3, removal).map(s => (s.lines ? s.lines.join('-') : 'run')), ['1-1', 'run', '2-3'], 'a removal sits between the lines around it');
});

test('blockStatuses: added, changed, unchanged and deleted blocks', () => {
    const runs = changeRuns(hunks);
    const blocks = [
        { name: 'top', lines: [[1, 9]] },
        { name: 'mid', lines: [[10, 12]] },
        { name: 'new', lines: [[13, 16]] },
        { name: 'doc', lines: [[20, 22]], doc_lines: [[14, 14]] },
    ];
    const old = [{ name: 'top', lines: [[1, 9]] }, { name: 'mid', lines: [[10, 13]] }, { name: 'doc', lines: [[20, 22]] }, { name: 'gone', lines: [[30, 31]] }];
    const st = blockStatuses(blocks, old, runs, 'M');
    assert.deepEqual([...st.of], [['top', 'unchanged'], ['mid', 'changed'], ['new', 'added'], ['doc', 'changed']]);
    assert.deepEqual(st.deleted.map(b => b.name), ['gone']);

    assert.deepEqual([...blockStatuses(blocks, null, runs, 'M').of.values()], ['unchanged', 'changed', 'changed', 'changed'], 'without an old breakdown nothing is added');
    assert.deepEqual([...blockStatuses(blocks, null, [], 'A').of.values()], ['added', 'added', 'added', 'added'], "an added file's blocks are added");
    const renamed = blockStatuses([{ name: 'add', renamed_from: 'add_item', lines: [[1, 2]] }], [{ name: 'add_item', lines: [[1, 2]] }], [], 'M');
    assert.deepEqual([[...renamed.of], renamed.deleted], [[['add', 'changed']], []], 'a renamed block is changed, not added and deleted');
    assert.equal(blockAt(blocks, 11).name, 'mid');
    assert.equal(blockAt(blocks, 17), null);
});

test('rangeOf: the revisions a choice of commits stands for', () => {
    const target = { start: 's', head: 'c3', commits: [{ revision: 'c1', parents: ['s'] }, { revision: 'c2', parents: ['c1'] }, { revision: 'c3', parents: ['c2'] }] };
    assert.deepEqual(rangeOf(target, 0, 2), { base: 's', rev: 'c3' });
    assert.deepEqual(rangeOf(target, 1, 1), { base: 'c1', rev: 'c2' });
    assert.deepEqual(rangeOf(target, 1, 2), { base: 'c1', rev: 'c3' });
    assert.deepEqual(rangeOf({ start: 's', head: 'h', commits: [] }, 0, 0), { base: 's', rev: 'h' });
});

test('state round trip', () => {
    assert.deepEqual(decodeState('', 3), emptyState(3));
    assert.equal(encodeState(emptyState(3), 3), '');
    const s = { from: 1, to: 2, mode: 'asis', view: 'diff', path: 'lib/Foo Bar.pm', block: 'Foo->new', step: 3, walk: 'new' };
    const hash = encodeState(s, 3);
    assert.match(hash, /f=lib\/Foo/);
    assert.deepEqual(decodeState('#' + hash, 3), s);
    assert.deepEqual(decodeState('#c=9-1&m=x&v=y&b=z', 3), { ...emptyState(3), from: 2, to: 2 }, 'junk is clamped or dropped; a block needs a file');
});

test('groupUnits: code beside its docs, docs elsewhere as one group each, holding their units', () => {
    const blocks = [{ name: 'foo', lines: [[3, 5]], doc_lines: [[10, 12]] }, { name: 'bar', lines: [[6, 7]] }];
    const old = [{ name: 'gone', lines: [[20, 21]] }];
    const u = n => ({ new: n, old: null });
    const units = [u(1), u(2), u(3), u(4), u(5), u(6), u(7), u(8), u(10), { new: 11, old: 11, changed: true }, u(12), u(13), { new: null, old: 20 }];
    const sig = g => (g.code ? `code ${g.code} ${g.units.map(x => x.new ?? 'o' + x.old).join(',')}` : g.docs ? `docs ${g.docs}${g.changed ? ' changed' : ''} ${g.units.map(x => x.new).join(',')}` : `plain ${g.units.map(x => x.new ?? 'o' + x.old).join(',')}`);
    assert.deepEqual(groupUnits(units, blocks, old).map(sig), ['plain 1,2', 'code foo 3,4,5', 'code bar 6,7', 'plain 8', 'docs foo changed 10,11,12', 'plain 13', 'code gone o20']);
});

test('docText', () => {
    assert.equal(docText(['a', 'b', 'c', 'd'], { doc_lines: [[2, 2], [4, 4]] }), 'b\nd');
});

test('the page\'s Markdown renderer: nothing of the reviewed text run, and links only to the web', async () => {
    const { markdown } = await import('../js/docs.js');
    const html = markdown('# Title\n\nSee [the site](https://example.com/?a=1&b="2") and ![a pic](https://evil.example/x.png).\n\n<script>alert(1)</script>\n\n<b onclick="x()">bold</b>\n\n[run](javascript:alert(1)), [mail](mailto:a@b.c) and [here](#x).');
    assert.match(html, /<h1>Title<\/h1>/);
    assert.doesNotMatch(html, /<img\b|<script|<b /, 'no images or raw tags');
    assert.deepEqual(html.match(/<a\b[^>]*>/g), ['<a href="https://example.com/?a=1&amp;b=&quot;2&quot;">'], 'an http or https link only, its href escaped');
    assert.match(html, /<p>run, mail and here\.<\/p>/, 'other links are their text');
    assert.match(html, /the site/);
    assert.match(html, /a pic/);
    assert.match(html, /&lt;script&gt;/);
});

test('renderDocs: only through a plugin\'s page module; none loaded, nothing rendered', async () => {
    const { renderDocs } = await import('../js/docs.js');
    assert.equal(renderDocs('markdown', '# Title'), null);
    assert.equal(renderDocs('perl', '=item foo'), null);
});

test('chunkRanges and highlightChunks: each block highlighted apart', () => {
    assert.deepEqual(chunkRanges(10, [{ lines: [[3, 4]], doc_lines: [[8, 9]] }]), [[1, 2], [3, 4], [5, 7], [8, 9], [10, 10]]);
    assert.deepEqual(chunkRanges(3, []), [[1, 3]]);

    const text = "=item foo\n\nIt isn't so.\n\n=cut\n\nsub foo { 'x' }\n";
    const blocks = [{ name: 'foo', lines: [[7, 7]], doc_lines: [[1, 5]] }];
    const lines = highlightChunks(hljs, text, 'perl', blocks);
    assert.equal(lines.length, 7);
    assert.ok(lines.every(balanced), 'every line balanced');
    assert.match(lines[6], /hljs-keyword[^>]*>sub</, 'the code after the docs highlights as code');
    assert.equal(highlightChunks(hljs, 'a\n\nb\n', 'perl', [{ lines: [[3, 3]] }]).length, 3, 'a chunk ending in a blank line keeps it');
});

test('splitRuns: a deleted sub next to a new one is two changes', () => {
    const runs = changeRuns([{
        old_start: 10, old_count: 4, new_start: 10, new_count: 3,
        lines: [
            { type: '-', old: 10, text: 'sub pin {' },
            { type: '-', old: 11, text: '}' },
            { type: '-', old: 12, text: 'sub keep {' },
            { type: '+', new: 10, text: 'sub files {' },
            { type: '+', new: 11, text: '}' },
            { type: '+', new: 12, text: 'sub keep { 1' },
            { type: ' ', old: 13, new: 13, text: '}' },
        ],
    }]);
    const old = [{ name: 'pin', lines: [[10, 11]] }, { name: 'keep', lines: [[12, 13]] }];
    const now = [{ name: 'files', lines: [[10, 11]] }, { name: 'keep', lines: [[12, 13]] }];
    const parts = splitRuns(runs, now, old);
    assert.deepEqual(parts.map(p => [p.old, p.new, p.at, p.removed ?? null]), [
        [[10, 11], null, 10, 'pin'],
        [[12, 12], [12, 12], 12, null],
        [null, [10, 11], 10, null],
    ]);
    assert.equal(splitRuns(runs, [], []).length, 1, 'without breakdowns a run stays whole');
    assert.equal(splitRuns(runs, [{ name: 'files', renamed_from: 'pin', lines: [[10, 11]] }, now[1]], old).length, 2, 'a renamed block stays with what it was');
});

test('stepState: what a guide step shows', () => {
    const commits = [{ revision: 'aaa111' }, { revision: 'bbb222' }, { revision: 'ccc333' }];
    assert.deepEqual(stepState({ path: 'a.pm', block: 'foo' }, commits), { from: 0, to: 2, mode: 'delta', view: 'file', path: 'a.pm', block: 'foo' });
    assert.deepEqual(stepState({ path: 'a.pm', view: 'diff', commit: 'bbb' }, commits), { from: 1, to: 1, mode: 'delta', view: 'diff', path: 'a.pm', block: null });
    assert.equal(stepState({ path: 'a.pm', mode: 'asis' }, commits).mode, 'asis', 'a tour of the code as it is');
    assert.deepEqual(stepState({}, commits), { from: 0, to: 2, mode: 'delta', view: 'file', path: null, block: null }, 'the summary');
});

test('walkOrder: red first, then by place; a new walk only what is unseen', () => {
    const notes = [
        { id: 'y1', color: 'yellow', anchors: [{ path: 'b.pm', lines: [[5, 5]] }] },
        { id: 'r1', color: 'red', anchors: [{ path: 'z.pm', lines: [[1, 1]] }] },
        { id: 'y2', color: 'yellow', anchors: [{ path: 'a.pm', lines: [[9, 9]] }] },
        { id: 'j1', anchors: [] },
    ];
    assert.deepEqual(walkOrder(notes, {}, 'me', 'all').map(n => n.id), ['r1', 'y2', 'y1']);
    assert.deepEqual(walkOrder(notes, { y2: [{ reviewer: 'me' }] }, 'me', 'new').map(n => n.id), ['r1', 'y1']);
});

test('groupUnits and arrangeGroups: free-standing docs, first, second or in place', () => {
    const blocks = [{ name: 'NAME', doc_lines: [[1, 2]] }, { name: 'foo', lines: [[3, 4]], doc_lines: [[6, 6]] }];
    const units = [1, 2, 3, 4, 5, 6].map(n => ({ new: n, old: null }));
    const groups = groupUnits(units, blocks, []);
    const sig = gs => gs.map(g => (g.free ? `free ${g.free}` : g.docs ? `docs ${g.docs}` : g.code ? `code ${g.code}` : `plain ${g.units.map(u => u.new).join(',')}`));
    assert.deepEqual(sig(groups), ['free NAME', 'code foo', 'plain 5', 'docs foo']);
    assert.deepEqual(DOC_ORDERS, ['first', 'second', 'inplace']);
    assert.deepEqual(sig(arrangeGroups(groups, 'first')), ['free NAME', 'docs foo', 'code foo', 'plain 5']);
    assert.deepEqual(sig(arrangeGroups(groups, 'second')), ['code foo', 'plain 5', 'free NAME', 'docs foo']);
    assert.deepEqual(sig(arrangeGroups(groups, 'inplace')), sig(groups));
});

test('groupUnits: a docs section split by other blocks docs shows once, where it starts', () => {
    // A chapter owns its heading and the lines between its items; each item
    // documents a sub further down.
    const blocks = [
        { name: 'METHODS', doc_lines: [[1, 1], [3, 3], [5, 5]] },
        { name: 'a', lines: [[7, 7]], doc_lines: [[2, 2]] },
        { name: 'b', lines: [[8, 8]], doc_lines: [[4, 4], [6, 6]] },
    ];
    const units = [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ new: n, old: null, changed: n === 5 }));
    const sig = gs => gs.map(g => (g.free ? `free ${g.free}${g.changed ? '*' : ''}` : g.docs ? `docs ${g.docs}` : `code ${g.code}`));
    const groups = groupUnits(units, blocks, []);
    assert.deepEqual(sig(groups), ['free METHODS*', 'code a', 'code b']);
    assert.deepEqual(sig(groups[0].pointers), ['docs a', 'docs b'], 'the items point from inside the chapter');
});

test('groupUnits: blocks sharing documentation each get a group of it', () => {
    const blocks = [
        { name: 'a', lines: [[5, 5]], doc_lines: [[1, 3]] },
        { name: 'b', lines: [[6, 6]], doc_lines: [[2, 3]] },
        { name: 'c', lines: [[7, 7]], doc_lines: [[2, 3]] },
    ];
    const units = [1, 2, 3].map(n => ({ new: n, old: null, changed: n === 3 }));
    const groups = groupUnits(units, blocks, []);
    assert.deepEqual(groups.map(g => [g.docs, g.changed, g.units.map(u => u.new)]), [['a', true, [1, 2, 3]], ['b', true, [2, 3]], ['c', true, [2, 3]]]);
    assert.equal(groups[1].units[0], groups[2].units[0], 'sharing blocks hold the same units');
});

test('docStatus: added, deleted, changed or unchanged documentation', () => {
    const old = [{ name: 'a', lines: [[10, 12]], doc_lines: [[1, 3]] }, { name: 'b', lines: [[13, 14]] }, { name: 'c', lines: [[15, 16]], doc_lines: [[5, 6]] }];
    const now = [{ name: 'a', lines: [[11, 13]], doc_lines: [[1, 4]] }, { name: 'b', lines: [[14, 15]], doc_lines: [[6, 7]] }, { name: 'c', lines: [[16, 17]], doc_lines: [[8, 9]] }];
    const runs = [{ old: null, new: [4, 4], at: 4 }];
    assert.equal(docStatus(now[0], true, old, runs, 'M'), 'changed', 'a run touches it');
    assert.equal(docStatus(now[1], true, old, runs, 'M'), 'added', 'it had no docs');
    assert.equal(docStatus(now[2], true, old, runs, 'M'), null, 'untouched');
    assert.equal(docStatus(old[2], false, old, runs, 'M'), 'deleted', 'an old block');
    assert.equal(docStatus(now[2], true, old, [{ old: [5, 5], new: null, at: 8 }], 'M'), 'changed', 'lines removed from the old docs');
    assert.equal(docStatus(now[2], true, null, runs, 'A'), 'added', 'an added file');
    assert.equal(docStatus({ name: 'x', lines: [[1, 1]] }, true, old, runs, 'M'), null, 'no docs');
});

test('dropDocGaps: blank lines only between documentation go', () => {
    const blank = n => ({ units: [{ new: n, blank: true }] });
    const isBlank = u => u.blank;
    const groups = [blank(1), { free: 'NAME' }, blank(3), { docs: 'foo' }, blank(5), { code: 'foo', units: [] }, blank(7), { free: 'END' }, blank(9)];
    const kept = dropDocGaps(groups, isBlank).map(g => g.free ?? g.docs ?? g.code ?? `blank ${g.units[0].new}`);
    assert.deepEqual(kept, ['NAME', 'foo', 'blank 5', 'foo', 'blank 7', 'END'], 'blanks next to code stay');
    assert.deepEqual(dropDocGaps([blank(1)], isBlank).length, 1, 'a file of nothing but blanks keeps them');
});

test('splitRuns: a block\'s docs and code changed together are two changes', () => {
    const runs = changeRuns([{
        old_start: 1, old_count: 2, new_start: 1, new_count: 2,
        lines: [
            { type: '-', old: 1, text: '=head2 foo' },
            { type: '-', old: 2, text: 'sub foo {}' },
            { type: '+', new: 1, text: '=head2 foo (new)' },
            { type: '+', new: 2, text: 'sub foo { 1 }' },
        ],
    }]);
    const blocks = [{ name: 'foo', lines: [[2, 2]], doc_lines: [[1, 1]] }];
    assert.deepEqual(splitRuns(runs, blocks, blocks).map(p => [p.old, p.new]), [[[1, 1], [1, 1]], [[2, 2], [2, 2]]]);
});

test('groupUnits: an old block\'s lines group under the block it was renamed to', () => {
    const old = [{ name: 'pin', lines: [[2, 2]], doc_lines: [[1, 1]] }];
    const now = [{ name: 'files', renamed_from: 'pin', lines: [[2, 2]], doc_lines: [[1, 1]] }];
    const units = [{ new: null, old: 1, changed: true }, { new: 1, old: null, changed: true }, { new: null, old: 2, changed: true }, { new: 2, old: null, changed: true }];
    const sig = g => (g.docs ? `docs ${g.docs} ${g.units.length}` : `code ${g.code} ${g.units.length}`);
    assert.deepEqual(groupUnits(units, now, old).map(sig), ['docs files 2', 'code files 2']);
});

test('groupUnits: an old item\'s docs nest under its renamed section', () => {
    const old = [{ name: 'OLDSEC', doc_lines: [[1, 3]] }, { name: 'foo', lines: [[5, 5]], doc_lines: [[2, 2]] }];
    const now = [{ name: 'NEWSEC', renamed_from: 'OLDSEC', doc_lines: [[1, 3]] }, { name: 'foo', lines: [[5, 5]], doc_lines: [[3, 3]] }];
    const units = [{ new: 1, old: null }, { new: null, old: 2, changed: true }, { new: 3, old: null, changed: true }];
    const groups = groupUnits(units, now, old);
    assert.deepEqual(groups.map(g => g.free), ['NEWSEC']);
    assert.deepEqual(groups[0].pointers.map(p => [p.docs, p.units.length]), [['foo', 2]]);
});

test('dropDocGaps keeps a block\'s documentation, blank lines and all', () => {
    const groups = [{ docs: 'a', units: [{ new: 1 }] }, { units: [{ new: 2 }] }, { free: 'B', units: [{ new: 3 }], pointers: [] }];
    assert.deepEqual(dropDocGaps(groups, () => true).map(g => g.docs ?? g.free ?? 'gap'), ['a', 'B']);
});

test('runPieces: a change in pieces, one for each stretch a block\'s code or documentation holds', () => {
    const added = changeRuns([{ old_start: 0, old_count: 0, new_start: 1, new_count: 6, lines: [1, 2, 3, 4, 5, 6].map(n => ({ type: '+', new: n, text: 'x' })) }]);
    const blocks = [{ name: 'a', lines: [[3, 4]], doc_lines: [[1, 2]] }, { name: 'b', doc_lines: [[5, 6]] }];
    assert.deepEqual(runPieces(added[0], blocks, []).map(p => [p.new, p.lines.length]), [[[1, 2], 2], [[3, 4], 2], [[5, 6], 2]]);
    assert.equal(runPieces(added[0], [], []).length, 1, 'with no breakdown, one piece');
    const gone = changeRuns([{ old_start: 1, old_count: 3, new_start: 0, new_count: 0, lines: [1, 2, 3].map(n => ({ type: '-', old: n, text: 'x' })) }]);
    assert.deepEqual(runPieces(gone[0], [], [{ name: 'c', lines: [[2, 3]], doc_lines: [[1, 1]] }]).map(p => [p.old, p.removed]), [[[1, 1], 'c'], [[2, 3], 'c']], 'removed lines by the old breakdown');
});

test('splitRuns leaves a change that only adds or only removes whole', () => {
    const added = changeRuns([{ old_start: 0, old_count: 0, new_start: 1, new_count: 4, lines: [1, 2, 3, 4].map(n => ({ type: '+', new: n, text: 'x' })) }]);
    const blocks = [{ name: 'a', lines: [[2, 2]] }, { name: 'b', doc_lines: [[4, 4]] }];
    assert.equal(splitRuns(added, blocks, []).length, 1, 'an added file is one change');
});

test('componentPath: by the Perl manifest\'s components rule, a module to its file in the tree', () => {
    const paths = ['README.md', 'lib/Foo.pm', 'lib/Foo/Bar.pm', 'lib/Foo/Bar.pod', 't/lib/Foo/Bar.pm', 'Bar.pm', 'x/Foo/Bar.pm'];
    assert.equal(componentPath(PERL.components, 'Foo::Bar', paths), 'lib/Foo/Bar.pm', 'under lib/');
    assert.equal(componentPath(PERL.components, 'Foo', paths), 'lib/Foo.pm', 'one name');
    assert.equal(componentPath(PERL.components, 'Foo::Bar', ['lib/Foo/Bar.pod', 'x/Foo/Bar.pm']), 'x/Foo/Bar.pm', '.pm before .pod, even out of lib/');
    assert.equal(componentPath(PERL.components, 'Foo::Bar', ['lib/Foo/Bar.pod']), 'lib/Foo/Bar.pod', 'a .pod when there is no .pm');
    assert.equal(componentPath(PERL.components, 'Foo::Bar', ['a/b/Foo/Bar.pm', 'c/Foo/Bar.pm']), 'c/Foo/Bar.pm', 'else the shortest');
    assert.equal(componentPath(PERL.components, 'Foo::Bar', ['t/lib/Foo/Bar.pm', 'Foo/Bar.pm']), 't/lib/Foo/Bar.pm', 'a lib/ anywhere in the path');
    assert.equal(componentPath(PERL.components, 'A::B::C::D', ['dist/lib/A/B/C/D.pm']), 'dist/lib/A/B/C/D.pm', 'nested ::');
    assert.equal(componentPath(PERL.components, 'Bar', ['lib/Foo/XBar.pm', 'lib/FooBar.pm']), null, 'a whole name, not part of one');
    assert.equal(componentPath(PERL.components, 'Bar', ['lib/Foo/Bar.pm']), null, 'a bare name is not the last part of another module\'s');
    assert.equal(componentPath(PERL.components, 'Foo::Bar', ['lib/Baz/Foo/Bar.pm']), null, 'nor is a qualified one');
    for (const p of ['lib/Bar.pm', 'Bar.pm', 't/lib/Bar.pm']) assert.equal(componentPath(PERL.components, 'Bar', [p, 'lib/Foo/Bar.pm']), p, `a bare name under a root: ${p}`);
    assert.equal(componentPath(PERL.components, 'No::Such', paths), null, 'none');
    assert.equal(componentPath(PERL.components, '', paths), null, 'no module');
    assert.equal(componentPath(PERL.components, 'Foo', null), null, 'no tree');
});

test('componentIndex: roots, extensions in order, prefer_under, then the shorter path and code-point order', () => {
    const rule = { separator: '.', extensions: ['.js', '.ts'], roots: ['src', 'lib/x'], prefer_under: ['main'] };
    const index = componentIndex(rule, ['src/a/b.js', 'src/a/b.ts', 'lib/x/c.ts', 'other/a/b.js', 'src/main/z.js', 'lib/x/main/z.ts', 'lib/x/d.js/']);
    assert.equal(index.get('a.b'), 'src/a/b.js', 'the extension\'s place first');
    assert.equal(index.get('c'), 'lib/x/c.ts', 'a root of more than one directory');
    assert.equal(index.has('b'), false, 'only from a root');
    assert.equal(index.has('other.a.b'), false, 'a list of roots: nowhere else, not the top');
    assert.equal(index.get('main.z'), 'src/main/z.js', 'the extension before prefer_under');
    const any = componentIndex({ separator: '::', extensions: ['.pm'], roots: 'any', prefer_under: ['lib'] }, ['A/B/C.pm', 'lib/X/C.pm', 'C.pm', 'b/C.pm', 'a/C.pm']);
    assert.equal(any.get('B::C'), 'A/B/C.pm', 'any: after any directory, capital or not');
    assert.equal(any.get('C'), 'lib/X/C.pm', 'prefer_under before the shorter path');
    assert.equal(componentIndex({ separator: '::', extensions: ['.pm'], roots: 'any' }, ['b/C.pm', 'a/C.pm']).get('C'), 'a/C.pm', 'then code-point order');
    assert.equal(componentIndex({ separator: '::', extensions: ['.pm'], roots: 'any' }, ['b/C.pm', 'a/C.pm', 'C.pm']).get('C'), 'C.pm', 'the shorter path first');
    assert.equal(componentIndex(null, ['a.pm']).size, 0, 'no rule');
    assert.equal(componentIndex({ separator: '::', extensions: [] }, ['a.pm']).size, 0, 'no extensions');
    assert.equal(componentPath(rule, '', ['src/a.js']), null, 'no name');
});

test('registryLink: a name and section percent-encoded into a registry\'s URL', () => {
    assert.equal(registryLink(PERL.registry, 'Foo::Bar'), 'https://metacpan.org/pod/Foo::Bar', 'keep leaves : as it is');
    assert.equal(registryLink(PERL.registry, 'Foo::Bar', 'Two words & more'), 'https://metacpan.org/pod/Foo::Bar#Two%20words%20%26%20more');
    assert.equal(registryLink(PERL.registry, 'Odd/Name#x'), 'https://metacpan.org/pod/Odd%2FName%23x');
    assert.equal(registryLink(PERL.registry, 'Foo', 'new(): é!*'), 'https://metacpan.org/pod/Foo#new%28%29%3A%20%C3%A9%21%2A', 'as UTF-8, every character but A-Z a-z 0-9 - . _ ~');
    const npm = manifestOf('javascript').registry;
    assert.equal(registryLink(npm, '@scope/pkg'), 'https://www.npmjs.com/package/@scope/pkg');
    assert.equal(registryLink(npm, 'lodash', 'x'), 'https://www.npmjs.com/package/lodash', 'no section template: the section is left out');
    assert.equal(registryLink({ url: 'http://x/{name}' }, 'a'), null, 'only an https template');
    assert.equal(registryLink({ url: 'javascript:{name}' }, 'a'), null);
    assert.equal(registryLink(null, 'a'), null, 'no registry');
    assert.equal(registryLink(PERL.registry, ''), null, 'no name');
});

test('sectionBlock: the block a section names, exactly, then but for case', () => {
    const blocks = [{ name: 'Description' }, { name: 'greet' }, { name: 'GREET' }];
    assert.equal(sectionBlock(blocks, 'GREET'), blocks[2], 'exactly first');
    assert.equal(sectionBlock(blocks, 'DESCRIPTION'), blocks[0], 'then but for case');
    assert.equal(sectionBlock(blocks, 'Greet'), blocks[1], 'the first of those');
    assert.equal(sectionBlock(blocks, 'Usage'), null, 'none');
    assert.equal(sectionBlock(null, 'Usage'), null, 'no breakdown');
    assert.equal(sectionBlock(blocks, null), null, 'no section');
});

test('webLink: http and https only', () => {
    for (const href of ['https://example.com/', 'http://example.com', 'HTTPS://X.COM/a']) assert.equal(webLink(href), true, href);
    for (const href of ['javascript:alert(1)', ' https://x', 'mailto:a@b.c', 'data:text/html,x', '//example.com', '#x', '', null, 'ftp://x']) assert.equal(webLink(href), false, String(href));
});

test('docLink: the link rules of rendered documentation', () => {
    assert.deepEqual(docLink({ ref: 'Foo::Bar' }), { ref: 'Foo::Bar', section: null }, 'by name');
    assert.deepEqual(docLink({ ref: 'Foo::Bar', section: 'Usage' }), { ref: 'Foo::Bar', section: 'Usage' }, 'by name, at a section');
    assert.deepEqual(docLink({ section: 'Usage' }), { ref: null, section: 'Usage' }, 'a section of the same document');
    assert.deepEqual(docLink({ ref: 'Foo', href: 'https://x.y/' }), { ref: 'Foo', section: null }, 'the view\'s link before an href');
    assert.deepEqual(docLink({ href: 'https://x.y/' }), { href: 'https://x.y/' }, 'a web link');
    assert.deepEqual(docLink({ href: 'HTTP://x.y' }), { href: 'HTTP://x.y' }, 'http, any case');
    for (const href of ['javascript:alert(1)', ' https://x.y', 'data:text/html,x', '//x.y', '#x', 'mailto:a@b.c', '', null]) {
        assert.equal(docLink({ href }), null, `${href}: only its text`);
    }
    assert.equal(docLink({ ref: '', section: '' }), null, 'empty names are none');
    assert.equal(docLink(), null, 'no attributes');
});

test('codeClass: a code element keeps only a language-X class', () => {
    for (const [value, want] of [
        ['language-perl', 'language-perl'], ['language-c++', 'language-c++'], ['language-f#.x_y-z', 'language-f#.x_y-z'],
        ['hljs language-js extra', 'language-js'], ['language-a language-b', 'language-a'],
        ['language-', null], ['language-perl"x', null], ['language-<b>', null], ['x', null], ['', null], [null, null], [undefined, null],
    ]) assert.equal(codeClass(value), want, String(value));
});

test('viewedBlobs: the contents this reviewer has viewed, not others\' views', () => {
    const seen = { b1: [{ reviewer: 'me', time: 1 }], b2: [{ reviewer: 'you', time: 2 }], b3: [{ reviewer: 'you' }, { reviewer: 'me' }], b4: [] };
    assert.deepEqual([...viewedBlobs(seen, 'me')].sort(), ['b1', 'b3']);
    assert.deepEqual([...viewedBlobs(undefined, 'me')], [], 'none given');
});

test('shownBlob and fileViewed: a file\'s content as shown, a deleted one\'s from before', () => {
    const old = new Map([['gone.txt', 'old1']]);
    assert.equal(shownBlob({ path: 'a.txt', blob: 'b1' }, old), 'b1');
    assert.equal(shownBlob({ path: 'gone.txt', status: 'D' }, old), 'old1', 'a deleted file: its content before');
    assert.equal(shownBlob({ path: 'gone.txt', status: 'D' }, null), null, 'not known');

    const viewed = new Set(['b1', 'old1']);
    assert.equal(fileViewed({ path: 'a.txt', blob: 'b1' }, viewed, old), true);
    assert.equal(fileViewed({ path: 'a.txt', blob: 'b2' }, viewed, old), false, 'new content is not viewed');
    assert.equal(fileViewed({ path: 'gone.txt', status: 'D' }, viewed, old), true);
    assert.equal(fileViewed({ path: 'gone.txt', status: 'D' }, new Set(), old), false);
    assert.equal(fileViewed({ path: 'x', status: 'D' }, new Set(), null), true, 'nothing known to view');
});

test('unviewedPaths: unviewed files, and every directory above one', () => {
    const root = buildTree([
        { path: 'README', blob: 'r' },
        { path: 'lib/A.pm', blob: 'a' },
        { path: 'lib/deep/B.pm', blob: 'b' },
        { path: 't/a.t', blob: 't' },
        { path: 'old/gone.txt', status: 'D' },
    ]);
    const old = new Map([['old/gone.txt', 'g']]);
    assert.deepEqual([...unviewedPaths(root, new Set(['r', 'a', 't', 'g']), old)].sort(), ['lib', 'lib/deep', 'lib/deep/B.pm']);
    assert.deepEqual([...unviewedPaths(root, new Set(['r', 'b', 't']), old)].sort(), ['lib', 'lib/A.pm', 'old', 'old/gone.txt'],
        'a directory is unviewed while anything under it is, and only those above');
    assert.deepEqual([...unviewedPaths(root, new Set(['r', 'a', 'b', 't', 'g']), old)], [], 'all viewed');
    assert.deepEqual([...unviewedPaths(root, new Set(), old)].sort(), ['README', 'lib', 'lib/A.pm', 'lib/deep', 'lib/deep/B.pm', 'old', 'old/gone.txt', 't', 't/a.t']);
});

test('plainClick: only a plain left click is the page\'s to follow', () => {
    assert.equal(plainClick({ button: 0 }), true, 'left');
    assert.equal(plainClick({}), true, 'Enter on a link clicks with button 0');
    assert.equal(plainClick({ button: 1 }), false, 'middle');
    assert.equal(plainClick({ button: 2 }), false, 'right');
    for (const k of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) assert.equal(plainClick({ button: 0, [k]: true }), false, k);
});

test('componentIndex: every name componentPath gives, at once, by the Perl rule', () => {
    const paths = ['README.md', 'lib/Foo.pm', 'lib/Foo/Bar.pm', 'lib/Foo/Bar.pod', 't/lib/Foo/Bar.pm', 'Bar.pm', 'x/Foo/Bar.pm', 'a/b/Q/R.pm', 'c/Q/R.pm', 'lib/X.pod', 'lib/Baz/Foo/Bar.pm', 'Top/Mod.pm'];
    const index = componentIndex(PERL.components, paths);
    for (const name of ['Foo', 'Foo::Bar', 'Bar', 'lib::Foo::Bar', 'Q::R', 'R', 'X', 'Baz::Foo::Bar', 'Top::Mod', 'Mod', 'No::Such']) {
        assert.equal(index.get(name) ?? null, componentPath(PERL.components, name, paths), name);
    }
    assert.equal(index.get('Foo::Bar'), 'lib/Foo/Bar.pm');
    assert.equal(index.get('Bar'), 'Bar.pm', 'a bare name only where nothing is between it and its root');
    assert.equal(componentIndex(PERL.components, ['lib/Foo/Bar.pm']).has('Bar'), false, 'not the last part of Foo::Bar');
    assert.equal(index.has('R'), false);
    assert.equal(index.has('Mod'), false);
    assert.equal(index.has('README'), false, 'only .pm and .pod files');
    assert.equal(componentIndex(PERL.components, null).size, 0, 'no tree');
});

test('linkRefs: a plugin\'s refs as links, in the text between tags, never in them', () => {
    const lines = splitHighlighted(hljs.highlight([
        'use Foo::Bar;',
        "use parent -norequire, 'Foo::Base';",
        'use strict;',
        "my $k = 'Foo::Bar'; # Foo::Bar too",
        "my $m = Foo::Bar->can('new') && Some::Other->x;",
        'print "a & b <c>";',
    ].join('\n'), { language: 'perl', ignoreIllegals: true }).value);
    const inReview = new Set(['Foo::Bar']);
    const resolve = (name, how) => (inReview.has(name) ? { class: 'code-link', href: `#f=${name}` } : how === 'use' ? { href: `https://x/${name}`, target: '_blank' } : null);
    const out = lines.map(l => linkRefs(l, perlPage.findRefs, resolve));
    out.forEach((l, i) => {
        assert.equal(unescape(stripTags(l)), unescape(stripTags(lines[i])), `line ${i + 1}: the text is unchanged`);
        assert.equal((l.match(/<a /g) || []).length, (l.match(/<\/a>/g) || []).length, `line ${i + 1}: balanced`);
    });
    assert.match(out[0], /<a class="code-link" href="#f=Foo::Bar">Foo::Bar<\/a>/);
    assert.match(out[1], /&#x27;<a href="https:\/\/x\/Foo::Base" target="_blank">Foo::Base<\/a>&#x27;/, 'inside the string span, the quotes outside');
    assert.equal(out[2], lines[2], 'a pragma');
    assert.equal(out[3], lines[3], 'a string and a comment');
    assert.equal((out[4].match(/<a /g) || []).length, 1, 'a name not in the review elsewhere is not linked');
    assert.equal(out[5], lines[5], 'entities');
    assert.equal(linkRefs('use <span class="x">Foo</span>::Bar;', perlPage.findRefs, resolve), 'use <span class="x">Foo</span>::Bar;', 'a name split by a tag is not linked');
    assert.equal(linkRefs('use Foo::Bar;', perlPage.findRefs, () => ({ href: '#f="x"&<' })), 'use <a href="#f=&quot;x&quot;&amp;&lt;">Foo::Bar</a>;', 'attributes escaped');
    const odd = () => [{ start: 4, end: 7, name: 'Foo', how: 'use' }, { start: 5, end: 9, name: 'x', how: 'use' }, { start: 9, end: 99, name: 'y', how: 'use' }, { start: 'a', end: 2 }, null];
    assert.equal(linkRefs('use Foo::Bar;', odd, () => ({ href: '#x' })), 'use <a href="#x">Foo</a>::Bar;', 'refs overlapping, outside the text or malformed are left out');
    assert.equal(linkRefs('use Foo;', () => null, () => ({ href: '#x' })), 'use Foo;', 'no refs');
});

test('normText: whitespace runs as one space, none at the ends', () => {
    assert.equal(normText('  Foo\n holds\t\ta  name. '), 'Foo holds a name.');
    assert.equal(normText(''), '');
    assert.equal(normText(null), '');
    assert.equal(normText('\n\n'), '');
});

test('wordTokens: words and punctuation, with their offsets; whitespace is none', () => {
    assert.deepEqual(wordTokens('See Foo::Bar, now.').map(t => t.text), ['See', 'Foo', ':', ':', 'Bar', ',', 'now', '.']);
    assert.deepEqual(wordTokens(' ab  c').map(t => [t.start, t.end]), [[1, 3], [5, 6]]);
    assert.deepEqual(wordTokens('naïve café_2').map(t => t.text), ['naïve', 'café_2']);
    assert.deepEqual(wordTokens('   '), []);
});

test('textSimilarity: shared words in order over the words of both', () => {
    assert.equal(textSimilarity('a b c', 'a b c'), 1);
    assert.equal(textSimilarity('a b', 'c d'), 0);
    assert.equal(textSimilarity('', ''), 1);
    assert.equal(textSimilarity('a b c d', 'a b'), 2 * 2 / 6);
    assert.ok(textSimilarity('Foo holds a name and a size.', 'Foo holds a name and a size, and greets one by one.') >= DOC_SIMILAR);
    assert.ok(textSimilarity('It does nothing else yet.', 'It greets in English only.') < DOC_SIMILAR);
});

test('docElementDiff: added, removed, changed and the same, in the order shown', () => {
    const ops = (a, b) => docElementDiff(a, b).map(o => [o.op, o.old, o.new]);
    assert.deepEqual(ops(['A', 'B'], ['A', 'B']), [['same', 0, 0], ['same', 1, 1]], 'nothing changed');
    assert.deepEqual(ops(['A  b', 'C'], [' A b ', 'C']), [['same', 0, 0], ['same', 1, 1]], 'whitespace alone is no change');
    assert.deepEqual(ops(['A'], ['A', 'New one here', 'And another']), [['same', 0, 0], ['added', null, 1], ['added', null, 2]], 'pure additions');
    assert.deepEqual(ops(['Gone first', 'A', 'B'], ['A', 'B']), [['removed', 0, null], ['same', 1, 0], ['same', 2, 1]], 'a pure removal at the top');
    assert.deepEqual(ops(['A', 'B'], ['A']), [['same', 0, 0], ['removed', 1, null]], 'a pure removal at the end');
    assert.deepEqual(ops(['Head', 'the quick brown fox jumps', 'Tail'], ['Head', 'the quick red fox jumps', 'Tail']),
        [['same', 0, 0], ['changed', 1, 1], ['same', 2, 2]], 'a change in the middle');
    assert.deepEqual(ops(['H', 'Foo holds a name and a size.', 'It does nothing else yet.', 'See Foo::Bar, the site and x.'],
        ['H', 'Foo holds a name and a size, and greets one by one.', 'See Foo::Bar, the sum, Usage in Some::Where, greet, the site and x.', 'It greets in English only.']),
    [['same', 0, 0], ['changed', 1, 1], ['removed', 2, null], ['changed', 3, 2], ['added', null, 3]], 'changed, removed and added in one stretch');
    const reorder = ops(['one two three', 'four five six'], ['four five six', 'one two three']);
    assert.equal(reorder.filter(o => o[0] === 'same').length, 1, 'a reorder keeps one element the same');
    assert.deepEqual(reorder.filter(o => o[0] !== 'same').map(o => o[0]).sort(), ['added', 'removed'], 'and moves the other: removed where it was, added where it is');
    assert.deepEqual(ops(['x y z'], ['p q r']), [['removed', 0, null], ['added', null, 0]], 'nothing alike: removed, then added');
    assert.deepEqual(ops([], []), [], 'empty');
});

test('wordDiff: the words inserted and deleted, as ranges', () => {
    const at = (text, ranges) => ranges.map(([a, z]) => text.slice(a, z));
    const o = 'Foo holds a name and a size.';
    const n = 'Foo holds a name and a size, and greets one by one.';
    const d = wordDiff(o, n);
    assert.deepEqual(at(n, d.inserted), [', and greets one by one'], 'an insertion: one range, punctuation and spaces within it');
    assert.deepEqual(d.deleted, [], 'nothing deleted');
    assert.deepEqual(wordDiff('a b c', 'a c'), { inserted: [], deleted: [[2, 3]] }, 'a deletion');
    const r = wordDiff('the quick brown fox', 'the quick red fox');
    assert.deepEqual(at('the quick red fox', r.inserted), ['red']);
    assert.deepEqual(at('the quick brown fox', r.deleted), ['brown']);
    assert.deepEqual(wordDiff('Accessors: the name, and the size.', 'Accessors: the name (or anon), and the size.').inserted.map(([a, z]) => 'Accessors: the name (or anon), and the size.'.slice(a, z)), ['(or anon)'], 'punctuation is its own word');
    assert.deepEqual(wordDiff('a  b\n c', 'a b c'), { inserted: [], deleted: [] }, 'whitespace alone differs in nothing');
    assert.deepEqual(at('x a y b', wordDiff('a b', 'x a y b').inserted), ['x', 'y'], 'insertions apart are ranges apart');
    const see = 'See Foo::Bar, the sum, Usage in Some::Where, the site and x.';
    assert.deepEqual(at(see, wordDiff('See Foo::Bar, the site and x.', see).inserted), ['the sum, Usage in Some::Where,'], 'a run starts at a word it repeats, not after it');
    assert.deepEqual(at('the cat the dog sat', wordDiff('the cat sat', 'the cat the dog sat').inserted), ['the dog']);
    assert.deepEqual(at('a b c d', wordDiff('a b c d', 'a c d').deleted), ['b'], 'deletions likewise');
});
