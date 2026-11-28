// comment: comments on the review, on notes and on files, replies, explain
// requests, the author, and errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, REVIEWER, rhId, rhFails, makeRepo, makeReview, records, commit, git, blobAt } from './lib.mjs';

function setUp() {
    const dir = makeRepo({ 'lib/a.txt': 'one\ntwo\nthree\n' });
    const head = commit(dir, 'Change a', { 'lib/a.txt': 'one\nTWO\nthree\nfour\n' });
    const rdir = makeReview(dir, 'r', { title: 'Comments', base: `${head}~1`, head: 'main' });
    const note = rhId(dir, ['note', 'r', '--flag', 'red', '--sentence', 'A flag.']);
    return { dir, head, rdir, note };
}

test('comment adds a comment on the whole review, by the reviewer, and prints its id', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const before = Math.floor(Date.now() / 1000);
    const id = rhId(dir, ['comment', 'r', '--body', 'Looks fine.'], { REVIEW_HELPER_REVIEWER: REVIEWER });
    const after = Math.floor(Date.now() / 1000);

    const c = records(rdir, 'discussion')[id];
    assert.ok(c, 'one file per comment, named by its id');
    assert.equal(c.body, 'Looks fine.');
    assert.equal(c.author, REVIEWER, 'the author defaults to REVIEW_HELPER_REVIEWER');
    assert.ok(Number.isInteger(c.time) && c.time >= before - 1 && c.time <= after + 1, 'the time is integer epoch seconds');
    assert.ok(c.kind === undefined || c.kind === 'comment', 'the kind defaults to comment');
    assert.ok(c.status === undefined || c.status === 'open', 'a new comment is open');
    assert.equal(c.parent, undefined);
    assert.equal(c.anchor, undefined, 'no anchor: the whole review');
    assert.equal(c.archived, undefined);
});

test('--author names the author; --parent makes a reply; --note puts it on a note', { timeout: TIMEOUT }, () => {
    const { dir, rdir, note } = setUp();
    const top = rhId(dir, ['comment', 'r', '--note', note, '--body', 'Why red?', '--author', 'Ann <ann@example.com>']);
    const reply = rhId(dir, ['comment', 'r', '--parent', top, '--body', 'Because.', '--author', 'Agent']);

    const d = records(rdir, 'discussion');
    assert.notEqual(top, reply);
    assert.deepEqual([d[top].author, d[top].body, d[top].anchor], ['Ann <ann@example.com>', 'Why red?', { note }]);
    assert.equal(d[top].parent, undefined);
    assert.deepEqual([d[reply].author, d[reply].body, d[reply].parent], ['Agent', 'Because.', top]);
});

test('--path anchors to a file at --rev or in the working tree, with lines and a block; --kind explain', { timeout: TIMEOUT }, () => {
    const { dir, head, rdir } = setUp();
    const blob = blobAt(dir, head, 'lib/a.txt');
    const onLines = rhId(dir, ['comment', 'r', '--path', 'lib/a.txt', '--rev', head, '--lines', '2,4', '--body', 'These.']);
    const onBlock = rhId(dir, ['comment', 'r', '--path', 'lib/a.txt', '--rev', head, '--block', 'top', '--kind', 'explain', '--body', 'Explain this.']);
    const asComment = rhId(dir, ['comment', 'r', '--path', 'lib/a.txt', '--rev', `${head}~1`, '--kind', 'comment', '--body', 'The old one.']);

    fs.writeFileSync(path.join(dir, 'lib', 'a.txt'), 'edited\n');
    const working = git(dir, 'hash-object', '--', 'lib/a.txt');
    const onWorking = rhId(dir, ['comment', 'r', '--path', 'lib/a.txt', '--lines', '1', '--body', 'Not committed yet.']);

    const d = records(rdir, 'discussion');
    assert.deepEqual(d[onLines].anchor, { path: 'lib/a.txt', blob, lines: [[2, 2], [4, 4]] });
    assert.deepEqual(d[onBlock].anchor, { path: 'lib/a.txt', blob, block: 'top' });
    assert.equal(d[onBlock].kind, 'explain');
    assert.deepEqual(d[asComment].anchor, { path: 'lib/a.txt', blob: blobAt(dir, `${head}~1`, 'lib/a.txt') });
    assert.equal(d[asComment].kind ?? 'comment', 'comment');
    assert.deepEqual(d[onWorking].anchor, { path: 'lib/a.txt', blob: working, lines: [[1, 1]] });
    assert.equal(git(dir, 'cat-file', '-t', working), 'blob', 'the working-tree content is stored');
});

test('comment refuses what the standard does not allow, and writes nothing', { timeout: TIMEOUT }, () => {
    const { dir, head, rdir, note } = setUp();
    for (const [args, what] of [
        [[], 'no --body'],
        [['--note', note], 'no --body, on a note'],
        [['--body', 'x', '--kind', 'question'], 'a kind other than comment or explain'],
        [['--body', 'x', '--note', note, '--path', 'lib/a.txt'], 'both --note and --path'],
        [['--body', 'x', '--path', 'lib/missing.txt', '--rev', head], 'a file not at the revision'],
        [['--body', 'x', '--path', 'lib/a.txt', '--rev', 'no-such-revision'], 'an unknown revision'],
        [['--body', 'x', '--parent', 'no-such-comment'], 'a --parent that names no comment'],
        [['--body', 'x', '--note', 'no-such-note'], 'a --note that names no note'],
        [['--body', 'x', '--path', 'lib/a.txt', '--rev', head, '--lines', '4-5'], 'lines past the end of the file at the revision'],
        [['--body', 'x', '--path', 'lib/a.txt', '--rev', `${head}~1`, '--lines', '1,4'], 'a line past the end, in a list'],
        [['--body', 'x', '--path', 'lib/a.txt', '--lines', '5'], 'a line past the end of the file in the working tree'],
    ]) rhFails(assert, dir, ['comment', 'r', ...args], what);
    assert.deepEqual(records(rdir, 'discussion'), {}, 'nothing was written');
});
