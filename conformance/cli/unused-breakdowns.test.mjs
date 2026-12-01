// unused-breakdowns: the breakdowns no review uses, listed and with --delete
// deleted; a broken review is warned about once and blocks deleting unless
// --force.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, rh, rhOk, rhFails, makeRepo, makeReview, commit, blobAt, git, writeJson, writeBreakdown } from './lib.mjs';

const lines = (list, prefix = '') => list.map((b) => `${prefix}breakdowns/${b}.json\n`).join('');
const exists = (dir, b) => fs.existsSync(path.join(dir, 'reviews', 'breakdowns', `${b}.json`));

// Review r covers one commit changing a.txt, and its guide names g.txt.
// Each blob in blobs has a breakdown.
function setUp() {
    const dir = makeRepo({ 'a.txt': 'one\n', 'b.txt': 'bee\n', 'g.txt': 'guide\n', 'v.txt': 'viewed\n' });
    const base = git(dir, 'rev-parse', 'HEAD');
    const head = commit(dir, 'Change', { 'a.txt': 'two\n' });
    const rdir = makeReview(dir, 'r', { title: 'Unused', base, head });
    writeJson(path.join(rdir, 'guide.json'), [{ target: { path: 'g.txt' }, commentary: 'Look here.' }]);
    const blobs = {
        before: blobAt(dir, base, 'a.txt'),
        after: blobAt(dir, head, 'a.txt'),
        guide: blobAt(dir, base, 'g.txt'),
        unused: blobAt(dir, base, 'b.txt'),
        viewed: blobAt(dir, base, 'v.txt'),
        missing: 'deadbeef'.repeat(5),
    };
    for (const b of Object.values(blobs)) writeBreakdown(dir, b, []);
    return { dir, rdir, base, head, blobs };
}

test('unused-breakdowns lists the breakdowns no review uses, sorted, and deletes nothing', { timeout: TIMEOUT }, () => {
    const { dir, blobs } = setUp();
    const out = rhOk(dir, ['unused-breakdowns']);
    assert.equal(out, lines([blobs.unused, blobs.viewed, blobs.missing].sort()));
    for (const b of Object.values(blobs)) assert.ok(exists(dir, b), `${b} is kept`);
});

test("unused-breakdowns counts a note's, a comment's and a viewed file's blob as used", { timeout: TIMEOUT }, () => {
    const { dir, rdir, blobs } = setUp();
    rhOk(dir, ['note', 'r', '--path', 'b.txt', '--rev', 'main', '--sentence', 'On b.']);
    writeJson(path.join(rdir, 'discussion', 'c1.json'), { author: 'Ann', body: 'Hm.', time: 1, anchor: { path: 'x', blob: blobs.missing } });
    writeJson(path.join(rdir, 'seen', 'ann.json'), { reviewer: 'Ann', files: { [blobs.viewed]: 1 } });
    assert.equal(rhOk(dir, ['unused-breakdowns']), '');
});

test('unused-breakdowns --delete deletes them, and leaves other files alone', { timeout: TIMEOUT }, () => {
    const { dir, blobs } = setUp();
    fs.writeFileSync(path.join(dir, 'reviews', 'breakdowns', 'README'), 'Not a breakdown.\n');
    const gone = [blobs.unused, blobs.viewed, blobs.missing].sort();
    let r = rh(dir, ['unused-breakdowns', '--dummy']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, lines(gone, 'would delete '), ''], '--dummy says what it would delete');
    for (const b of gone) assert.ok(exists(dir, b), `${b} is still there after --dummy`);
    r = rh(dir, ['unused-breakdowns', '--delete']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, lines(gone, 'deleted '), '']);
    for (const b of [blobs.unused, blobs.viewed, blobs.missing]) assert.ok(!exists(dir, b), `${b} is deleted`);
    for (const b of [blobs.before, blobs.after, blobs.guide]) assert.ok(exists(dir, b), `${b} is kept`);
    assert.ok(fs.existsSync(path.join(dir, 'reviews', 'breakdowns', 'README')));
});

test('a broken review is warned about once, and nothing is deleted unless --force', { timeout: TIMEOUT }, () => {
    const { dir, blobs } = setUp();
    const odir = makeReview(dir, 'old', { base: 'main', head: 'gone-branch' });
    writeJson(path.join(odir, 'seen', 'ann.json'), { reviewer: 'Ann', files: { [blobs.viewed]: 1 } });
    writeJson(path.join(odir, 'notes', 'n1.json'), { sentence: 'One.', time: 1, anchors: [{ path: 'x', blob: blobs.missing }] });
    writeJson(path.join(odir, 'notes', 'n2.json'), { sentence: 'Two.', time: 2, anchors: [{ path: 'y', blob: blobs.missing }] });

    assert.equal(rhOk(dir, ['unused-breakdowns']), lines([blobs.unused]), "the broken review's named blobs are used");
    for (const mode of ['--dummy', '--delete']) {
        const w = rh(dir, ['unused-breakdowns', mode]);
        assert.deepEqual([w.status, w.stdout], [0, ''], `${mode}: a warning is not a failure, and nothing is deleted`);
    }
    let r = rh(dir, ['unused-breakdowns', '--delete']);
    const warnings = r.stderr.split('\n').filter((l) => l !== '');
    assert.equal(warnings.length, 1, `one warning: ${r.stderr}`);
    assert.match(warnings[0], /'old'/, 'naming the review');
    assert.ok(exists(dir, blobs.unused), 'nothing deleted');

    r = rh(dir, ['unused-breakdowns', '--delete', '--force']);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, lines([blobs.unused], 'deleted '));
    assert.ok(!exists(dir, blobs.unused), '--force deletes');
    assert.ok(exists(dir, blobs.viewed) && exists(dir, blobs.missing), "keeping what the broken review names");
});

test("unused-breakdowns counts the file a note names at the head and the start, whatever blob it anchors", { timeout: TIMEOUT }, () => {
    const { dir, rdir, blobs } = setUp();
    writeJson(path.join(rdir, 'notes', 'n1.json'), { sentence: 'On b.', time: 1, anchors: [{ path: 'b.txt', blob: blobs.missing }] });
    assert.equal(rhOk(dir, ['unused-breakdowns']), lines([blobs.viewed]));
});

test('when reviews/ is a worktree of its own, a breakdown not committed there is kept', { timeout: TIMEOUT }, () => {
    const { dir, blobs } = setUp();
    const rdir = path.join(dir, 'reviews');
    git(rdir, 'init', '-q', '-b', 'reviews');
    git(rdir, 'config', 'user.name', 'Conformance');
    git(rdir, 'config', 'user.email', 'conformance@example.com');
    git(rdir, 'add', '-A');
    git(rdir, 'commit', '-q', '-m', 'Reviews');
    fs.writeFileSync(path.join(rdir, 'breakdowns', `${blobs.viewed}.json`), '[1]\n');
    const added = 'c0ffee22'.repeat(5);
    writeBreakdown(dir, added, []);
    const r = rh(dir, ['unused-breakdowns', '--delete']);
    const kept = [blobs.viewed, added];
    const want = [...[blobs.unused, blobs.missing].map((b) => `deleted breakdowns/${b}.json`), ...kept.map((b) => `kept breakdowns/${b}.json (not committed)`)];
    want.sort((a, b) => a.split(' ').find((w) => w.startsWith('breakdowns/')).localeCompare(b.split(' ').find((w) => w.startsWith('breakdowns/'))));
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, want.map((l) => l + '\n').join(''), '']);
    for (const b of kept) assert.ok(exists(dir, b), `${b} is kept`);
    for (const b of [blobs.unused, blobs.missing]) assert.ok(!exists(dir, b), `${b} is deleted`);
});

test('a review covering no commits, or with a file that does not parse, is broken', { timeout: TIMEOUT }, () => {
    const { dir, rdir, head, blobs } = setUp();
    makeReview(dir, 'empty', { base: head, head });
    fs.mkdirSync(path.join(rdir, 'notes'), { recursive: true });
    fs.writeFileSync(path.join(rdir, 'notes', 'bad.json'), '{');
    const r = rh(dir, ['unused-breakdowns', '--delete']);
    assert.equal(r.status, 0);
    const warnings = r.stderr.split('\n').filter((l) => l !== '');
    assert.equal(warnings.length, 2, `two warnings: ${r.stderr}`);
    assert.ok(warnings.some((l) => /'empty'/.test(l)), 'the empty range');
    assert.ok(warnings.some((l) => /'r'/.test(l)), 'the file that does not parse');
    assert.ok(exists(dir, blobs.unused), 'nothing deleted');
});

test('unused-breakdowns with no breakdowns prints nothing; an argument is refused', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    assert.equal(rhOk(dir, ['unused-breakdowns']), '');
    rhFails(assert, dir, ['unused-breakdowns', 'r'], 'an argument');
});
