// note: journal entries and flags, their ids, anchors and blobs, and errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, rhId, rhFails, makeRepo, makeReview, records, commit, git, blobAt } from './lib.mjs';

const KINDS = ['deviation', 'assumption', 'self-review', 'test-revealed', 'note', 'other'];

function setUp() {
    const dir = makeRepo({ 'lib/a.txt': 'one\ntwo\nthree\nfour\nfive\n' });
    const head = commit(dir, 'Change a', { 'lib/a.txt': 'one\nTWO\nthree\nfour\nfive\nsix\n' });
    const rdir = makeReview(dir, 'r', { title: 'Notes', base: `${head}~1`, head: 'main' });
    return { dir, head, rdir };
}

test('note writes a journal entry by default, a flag with --flag, and prints its id', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const before = Math.floor(Date.now() / 1000);
    const entry = rhId(dir, ['note', 'r', '--sentence', 'Worth knowing.']);
    const red = rhId(dir, ['note', 'r', '--flag', 'red', '--kind', 'deviation', '--sentence', 'Probably wrong.', '--detail', 'The whole story.']);
    const yellow = rhId(dir, ['note', 'r', '--flag', 'yellow', '--sentence', 'May object.']);
    const after = Math.floor(Date.now() / 1000);

    const notes = records(rdir, 'notes');
    assert.deepEqual(Object.keys(notes).sort(), [entry, red, yellow].sort(), 'one file per note, named by its id');
    assert.equal(new Set([entry, red, yellow]).size, 3, 'ids are unique');

    const e = notes[entry];
    assert.equal(e.color, undefined, 'no color: a journal entry');
    assert.ok(e.kind === undefined || e.kind === 'other', 'the kind defaults to other');
    assert.equal(e.sentence, 'Worth knowing.');
    assert.ok(Number.isInteger(e.time) && e.time >= before - 1 && e.time <= after + 1, 'the time is integer epoch seconds');
    assert.ok(!e.anchors || e.anchors.length === 0, 'no --path: about the whole review');

    assert.deepEqual([notes[red].color, notes[red].kind, notes[red].sentence, notes[red].detail],
        ['red', 'deviation', 'Probably wrong.', 'The whole story.']);
    assert.equal(notes[yellow].color, 'yellow');
    assert.equal(notes[yellow].resolved, undefined);
});

test('every kind is taken', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const ids = Object.fromEntries(KINDS.map(k => [k, rhId(dir, ['note', 'r', '--kind', k, '--sentence', `A ${k}.`])]));
    const notes = records(rdir, 'notes');
    for (const k of KINDS) assert.equal(notes[ids[k]].kind ?? 'other', k);
});

test('--path anchors to the file at --rev, its lines with --lines', { timeout: TIMEOUT }, () => {
    const { dir, head, rdir } = setUp();
    const atHead = rhId(dir, ['note', 'r', '--path', 'lib/a.txt', '--rev', head, '--sentence', 'The whole file.']);
    const atBase = rhId(dir, ['note', 'r', '--path', 'lib/a.txt', '--rev', `${head}~1`, '--lines', '2-3,5', '--sentence', 'Lines.']);
    const byName = rhId(dir, ['note', 'r', '--flag', 'yellow', '--path', 'lib/a.txt', '--rev', 'main', '--lines', '6', '--sentence', 'One line.']);

    const notes = records(rdir, 'notes');
    assert.deepEqual(notes[atHead].anchors, [{ path: 'lib/a.txt', blob: blobAt(dir, head, 'lib/a.txt') }], 'no lines: the whole file');
    assert.deepEqual(notes[atBase].anchors, [{ path: 'lib/a.txt', blob: blobAt(dir, `${head}~1`, 'lib/a.txt'), lines: [[2, 3], [5, 5]] }]);
    assert.deepEqual(notes[byName].anchors, [{ path: 'lib/a.txt', blob: blobAt(dir, head, 'lib/a.txt'), lines: [[6, 6]] }],
        '--rev takes any revision name');
});

test('--path without --rev anchors to the file as it is in the working tree, its content stored', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const content = 'not\nyet\ncommitted\n';
    fs.writeFileSync(path.join(dir, 'lib', 'new.txt'), content);
    const expected = hashOf(dir, path.join(dir, 'lib', 'new.txt'));
    assert.throws(() => git(dir, 'cat-file', '-e', expected), 'not in the repository before');

    const id = rhId(dir, ['note', 'r', '--path', 'lib/new.txt', '--lines', '2-3', '--sentence', 'Uncommitted.']);
    const [anchor] = records(rdir, 'notes')[id].anchors;
    assert.deepEqual(anchor, { path: 'lib/new.txt', blob: expected, lines: [[2, 3]] });
    assert.equal(git(dir, 'cat-file', '-p', expected) + '\n', content, 'the blob exists');

    // A path is repository-relative wherever the command runs.
    const fromSub = rhId(path.join(dir, 'lib'), ['note', 'r', '--path', 'lib/new.txt', '--sentence', 'From lib/.']);
    assert.deepEqual(records(rdir, 'notes')[fromSub].anchors, [{ path: 'lib/new.txt', blob: expected }]);
});

// The blob id git gives a file's content, without storing it.
function hashOf(dir, file) {
    return git(dir, 'hash-object', '--', file);
}

test('note refuses what the standard does not allow, and writes nothing', { timeout: TIMEOUT }, () => {
    const { dir, head, rdir } = setUp();
    for (const [args, what] of [
        [['--flag', 'green', '--sentence', 'x'], 'a color other than yellow or red'],
        [['--kind', 'gossip', '--sentence', 'x'], 'an unknown kind'],
        [[], 'no --sentence'],
        [['--path', 'lib/a.txt'], 'no --sentence, with a path'],
        [['--path', 'lib/missing.txt', '--rev', head, '--sentence', 'x'], 'a file not at the revision'],
        [['--path', 'lib/missing.txt', '--sentence', 'x'], 'a file not in the working tree'],
        [['--path', 'lib/a.txt', '--rev', 'no-such-revision', '--sentence', 'x'], 'an unknown revision'],
        [['--path', 'lib/a.txt', '--lines', 'three', '--sentence', 'x'], 'a line list that is not one'],
        [['--path', 'lib/a.txt', '--rev', `${head}~1`, '--lines', '5-6', '--sentence', 'x'], 'lines past the end of the file at the revision'],
        [['--path', 'lib/a.txt', '--rev', head, '--lines', '2,7', '--sentence', 'x'], 'a line past the end, in a list'],
        [['--path', 'lib/a.txt', '--lines', '7', '--sentence', 'x'], 'a line past the end of the file in the working tree'],
    ]) rhFails(assert, dir, ['note', 'r', ...args], what);
    assert.deepEqual(records(rdir, 'notes'), {}, 'nothing was written');
});
