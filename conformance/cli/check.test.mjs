// check: a review written to the shapes of FORMAT.md passes; each kind of
// problem the standard names is reported on standard error, with a non-zero
// exit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, REVIEWER, rh, rhFails, makeRepo, makeReview, writeJson, writeBreakdown, readJson, commit, git, blobAt } from './lib.mjs';

const FOO_1 = `package Foo;
use strict;

sub foo {
    return 1;
}

1;

__END__

=head1 NAME

Foo - a module

=head1 FUNCTIONS

=head2 foo

Returns one.

=cut
`;

const FOO_2 = `package Foo;
use strict;

sub foo {
    return 1;
}

sub bar {
    return 2;
}

1;

__END__

=head1 NAME

Foo - a module

=head1 FUNCTIONS

=head2 foo, bar

Return numbers.

=cut
`;

const TEST = `use Test2::V0;
use Foo;

subtest "foo" => sub {
    is(Foo::foo(), 1);
};

done_testing;
`;

// A review that uses every shape FORMAT.md gives: notes of each sort,
// threads with replies, anchors with lines and blocks, seen marks and viewed
// file contents, a guide, and a breakdown for every file content its commit
// changes, before and after. Returns what the cases below need.
function validReview() {
    const dir = makeRepo({ 'lib/Foo.pm': FOO_1, 'README.md': '# Scratch\n' });
    git(dir, 'checkout', '-q', '-b', 'topic');
    const head = commit(dir, 'Add bar, and a test', { 'lib/Foo.pm': FOO_2, 't/foo.t': TEST });
    const old = blobAt(dir, 'main', 'lib/Foo.pm');
    const foo = blobAt(dir, head, 'lib/Foo.pm');
    const t = blobAt(dir, head, 't/foo.t');

    const rdir = makeReview(dir, 'r', { title: 'Add bar', base: 'main', head: 'topic' });
    const time = 1764000000;

    writeBreakdown(dir, old, [
        { name: 'header', lines: [[1, 2]], first_line: 'package Foo;' },
        { name: 'foo', lines: [[4, 6]], first_line: 'sub foo {', doc_lines: [[18, 20]] },
        { name: 'NAME', doc_lines: [[12, 14]] },
    ]);
    const fooBlocks = [
        { name: 'header', lines: [[1, 2]], first_line: 'package Foo;' },
        { name: 'foo', lines: [[4, 6]], first_line: 'sub foo {', doc_lines: [[22, 24]] },
        { name: 'bar', lines: [[8, 10]], first_line: '  sub bar {  ', doc_lines: [[22, 24]] },
        { name: 'NAME', doc_lines: [[16, 18]] },
        { name: 'footer', lines: [[14, 14]], first_line: '__END__' },
    ];
    writeBreakdown(dir, foo, fooBlocks);
    writeBreakdown(dir, t, [{ name: 'foo', lines: [[4, 6]], first_line: 'subtest "foo" => sub {' }]);

    const notes = {
        'flag-red': { time, color: 'red', kind: 'deviation', sentence: 'Bar returns two.', detail: 'Two, not one.', reason: 'Unsure.',
            anchors: [{ path: 'lib/Foo.pm', blob: foo, lines: [[8, 10]] }, { path: 'lib/Foo.pm', blob: old }] },
        'flag-yellow': { time: time + 1, color: 'yellow', sentence: 'A yellow one.' },
        'journal': { time: time + 2, kind: 'assumption', sentence: 'Assumed strict.', anchors: [] },
        'resolved': { time: time + 3, kind: 'other', sentence: 'Was red.', resolved: { reason: 'Fixed.', time: time + 9, color: 'red' } },
    };
    for (const [id, note] of Object.entries(notes)) writeJson(path.join(rdir, 'notes', `${id}.json`), note);

    const discussion = {
        'c-note': { time, author: REVIEWER, body: 'Why two?', anchor: { note: 'flag-red' } },
        'c-reply': { time: time + 1, author: 'Agent', body: 'Because.', parent: 'c-note', status: 'resolved' },
        'c-explain': { time: time + 2, author: REVIEWER, body: 'Explain bar.', kind: 'explain', status: 'open',
            anchor: { path: 'lib/Foo.pm', blob: foo, lines: [[8, 9]], block: 'bar' } },
        'c-archived': { time: time + 3, author: REVIEWER, body: 'Old.', kind: 'comment', edited: time + 4,
            archived: { time: time + 5, by: REVIEWER } },
        'c-file': { time: time + 4, author: REVIEWER, body: 'The test.', anchor: { path: 't/foo.t', blob: t } },
    };
    for (const [id, c] of Object.entries(discussion)) writeJson(path.join(rdir, 'discussion', `${id}.json`), c);

    writeJson(path.join(rdir, 'seen', 'Tess-Tester-tess-example.com.json'), { reviewer: REVIEWER, notes: { 'flag-red': time }, files: { [foo]: time, [old]: time + 1 } });
    writeJson(path.join(rdir, 'guide.json'), [
        { target: {}, commentary: 'Start with the summary. It is 100% done, more or less.' },
        { target: { path: 'lib/Foo.pm', block: 'bar', view: 'diff', mode: 'delta' }, highlight: [[8, 10]],
          commentary: 'The new sub bar returns two.' },
        { target: { path: 't/foo.t', view: 'file', mode: 'asis', commit: head }, commentary: 'Its test.' },
    ]);
    return { dir, rdir, head, old, foo, t, fooBlocks };
}

const edit = (file, change) => {
    const data = readJson(file);
    const out = change(data) ?? data;
    writeJson(file, out);
};

test('a review in the shapes of the format passes: ok, and nothing else when every content is broken down', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = validReview();
    for (const which of ['r', rdir]) {
        const r = rh(dir, ['check', which]);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, 'ok\n');
    }
});

const COUNT = (x, y) => `${x} changed text file contents, ${y} of which ${y === 1 ? 'has' : 'have'} no breakdown (not needed, or not written yet)\n`;

test('ok, then how many changed text file contents have no breakdown', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    const head = commit(dir, 'Add two files', { 'x.txt': 'x\n', 'y.txt': 'y\n' });
    makeReview(dir, 'r', { head: 'main' });
    let r = rh(dir, ['check', 'r']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `ok\n${COUNT(2, 2)}`);
    assert.equal(COUNT(2, 2), '2 changed text file contents, 2 of which have no breakdown (not needed, or not written yet)\n');

    writeBreakdown(dir, blobAt(dir, head, 'x.txt'), [{ name: 'x', lines: [[1, 1]], first_line: 'x' }]);
    r = rh(dir, ['check', 'r']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ok\n2 changed text file contents, 1 of which has no breakdown (not needed, or not written yet)\n');
});

test('the count takes each text content before and after every commit, and no binary file or image', { timeout: TIMEOUT }, () => {
    const dir = makeRepo({ 'a.txt': 'one\n', 'gone.txt': 'bye\n' });
    const start = git(dir, 'rev-parse', 'HEAD');
    commit(dir, 'One', {
        'a.txt': 'two\n', 'pic.png': Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'data.bin': Buffer.from([0x61, 0x00, 0x62]),
    });
    commit(dir, 'Two', { 'a.txt': 'three\n', 'gone.txt': null });
    makeReview(dir, 'r', { base: start, head: 'main' });
    // a.txt before, after One and after Two; gone.txt before.
    const r = rh(dir, ['check', 'r']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `ok\n${COUNT(4, 4)}`);
});

// Each case changes one thing in the valid review and must be reported.
const CASES = [
    // review.json
    ['review.json without head', c => edit(path.join(c.rdir, 'review.json'), r => { delete r.head })],
    ['review.json whose head names no revision', c => edit(path.join(c.rdir, 'review.json'), r => { r.head = 'no-such-branch' })],
    ['review.json whose base names no revision', c => edit(path.join(c.rdir, 'review.json'), r => { r.base = 'no-such-branch' })],
    ['review.json that is not JSON', c => fs.writeFileSync(path.join(c.rdir, 'review.json'), '{ "head": ')],

    // notes
    ['a note with a color other than yellow or red', c => editNote(c, 'flag-red', n => { n.color = 'green' })],
    ['a note with an unknown kind', c => editNote(c, 'journal', n => { n.kind = 'gossip' })],
    ['a note without a sentence', c => editNote(c, 'journal', n => { delete n.sentence })],
    ['a note anchored to a blob not in the repository', c => editNote(c, 'flag-red', n => { n.anchors[1].blob = 'f'.repeat(40) })],
    ['a note anchored to lines past the end of its blob', c => editNote(c, 'flag-red', n => { n.anchors[0].lines = [[8, 99]] })],
    ['a note anchored to a backwards range', c => editNote(c, 'flag-red', n => { n.anchors[0].lines = [[10, 8]] })],
    ['a resolved flag that kept its color', c => editNote(c, 'resolved', n => { n.color = 'red' })],
    ['a resolved flag without the color it had', c => editNote(c, 'resolved', n => { delete n.resolved.color })],
    ['a resolved flag without a reason', c => editNote(c, 'resolved', n => { delete n.resolved.reason })],
    ['a note that is not JSON', c => fs.writeFileSync(path.join(c.rdir, 'notes', 'broken.json'), '{')],

    // discussion
    ['a comment without an author', c => editComment(c, 'c-file', d => { delete d.author })],
    ['a comment without a body', c => editComment(c, 'c-file', d => { delete d.body })],
    ['a comment with an unknown kind', c => editComment(c, 'c-file', d => { d.kind = 'question' })],
    ['a comment with an unknown status', c => editComment(c, 'c-file', d => { d.status = 'closed' })],
    ['a reply to a comment that does not exist', c => editComment(c, 'c-reply', d => { d.parent = 'no-such-comment' })],
    ['a comment on a note that does not exist', c => editComment(c, 'c-note', d => { d.anchor = { note: 'no-such-note' } })],
    ['a comment on a block not in the breakdown', c => editComment(c, 'c-explain', d => { d.anchor.block = 'baz' })],
    ['a comment anchored to a blob not in the repository', c => editComment(c, 'c-file', d => { d.anchor.blob = 'f'.repeat(40) })],
    ['a comment on lines past the end of its blob', c => editComment(c, 'c-file', d => { d.anchor.lines = [[1, 99]] })],
    ['an archived reply', c => editComment(c, 'c-reply', d => { d.archived = { time: 1764000000, by: REVIEWER } })],
    ['an archived thread without who archived it', c => editComment(c, 'c-archived', d => { delete d.archived.by })],

    // guide.json
    ['a guide that is not a list', c => writeJson(path.join(c.rdir, 'guide.json'), { steps: [] })],
    ['a guide step without commentary', c => editStep(c, 1, s => { delete s.commentary })],
    ['a guide step with commentary over 400 characters', c => editStep(c, 1, s => { s.commentary = 'Long. '.repeat(70) })],
    ...[['backticks', 'Calls `bar` here.'], ['->', 'Calls Foo->bar here.'], ['::', 'Calls Foo::bar here.'], ['()', 'Calls bar() here.'],
        ['a $ sigil', 'Reads $count here.'], ['an @ sigil', 'Reads @items here.'], ['a % sigil', 'Reads %seen here.']]
        .map(([what, text]) => [`guide commentary with ${what}`, c => editStep(c, 1, s => { s.commentary = text })]),
    ['a guide step with an unknown view', c => editStep(c, 1, s => { s.target.view = 'side' })],
    ['a guide step with an unknown mode', c => editStep(c, 1, s => { s.target.mode = 'raw' })],

    // seen/<reviewer>.json
    ['viewed files that are not an object', c => editSeen(c, m => { m.files = [c.foo] })],
    ['a viewed file named by no blob id', c => editSeen(c, m => { m.files = { 'not-a-blob': 1764000000 } })],
    ['a viewed file whose time is no number', c => editSeen(c, m => { m.files = { [c.foo]: 'yesterday!' } })],
    ['a viewed file whose time is a fraction', c => editSeen(c, m => { m.files = { [c.foo]: 1.5 } })],

    // breakdowns of the files the commits change
    ['a breakdown whose first_line is off by a line', c => editBlocks(c, b => { b[2].lines = [[7, 10]] })],
    ['a breakdown whose first_line does not match', c => editBlocks(c, b => { b[1].first_line = 'sub food {' })],
    ['a breakdown with a name twice', c => writeBreakdown(c.dir, c.t, [
        { name: 'foo', lines: [[4, 6]], first_line: 'subtest "foo" => sub {' },
        { name: 'foo', lines: [[8, 8]], first_line: 'done_testing;' },
    ])],
    ['a breakdown with a code line in two blocks', c => editBlocks(c, b => { b[0].lines = [[1, 4]] })],
    ['a breakdown with one block\'s code as another\'s documentation', c => editBlocks(c, b => { b[3].doc_lines = [[8, 9]] })],
    ['a breakdown with lines past the end of its blob', c => editBlocks(c, b => { b[4].lines = [[40, 41]]; b[4].first_line = '' })],
    ['a breakdown that is not a list', c => writeBreakdown(c.dir, c.t, { foo: { lines: [[4, 6]], first_line: 'subtest "foo" => sub {' } })],
    ['a breakdown of an added file', c => writeBreakdown(c.dir, c.t, [{ name: 'foo', lines: [[4, 6]], first_line: 'subtest "bar" => sub {' }])],
];

function editNote(c, id, change) { edit(path.join(c.rdir, 'notes', `${id}.json`), change) }
function editComment(c, id, change) { edit(path.join(c.rdir, 'discussion', `${id}.json`), change) }
function editSeen(c, change) { edit(path.join(c.rdir, 'seen', 'Tess-Tester-tess-example.com.json'), change) }
function editStep(c, n, change) { edit(path.join(c.rdir, 'guide.json'), steps => { change(steps[n]) }) }
function editBlocks(c, change) {
    const blocks = structuredClone(c.fooBlocks);
    change(blocks);
    writeBreakdown(c.dir, c.foo, blocks);
}

test('each problem the format names is reported, with a non-zero exit', { timeout: TIMEOUT }, () => {
    const c = validReview();
    const reviews = path.join(c.dir, 'reviews');
    const saved = path.join(path.dirname(c.dir), `${path.basename(c.dir)}-reviews`);
    fs.cpSync(reviews, saved, { recursive: true });
    for (const [what, change] of CASES) {
        fs.rmSync(reviews, { recursive: true, force: true });
        fs.cpSync(saved, reviews, { recursive: true });
        assert.equal(rh(c.dir, ['check', 'r']).stdout, 'ok\n', `the review passes before: ${what}`);
        change(c);
        rhFails(assert, c.dir, ['check', 'r'], what);
    }
});

test('every problem is reported, one per line', { timeout: TIMEOUT }, () => {
    const c = validReview();
    editNote(c, 'flag-red', n => { n.color = 'green' });
    editComment(c, 'c-file', d => { delete d.author });
    editBlocks(c, b => { b[1].first_line = 'sub food {' });
    const r = rhFails(assert, c.dir, ['check', 'r'], 'three problems');
    assert.ok(r.stderr.trim().split('\n').length >= 3, `three lines at least:\n${r.stderr}`);
});
