// unflag: a flag becomes a journal entry that records how it was resolved,
// and the threads on it are archived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIMEOUT, REVIEWER, rhOk, rhId, rhFails, makeRepo, makeReview, records } from './lib.mjs';

function setUp() {
    const dir = makeRepo();
    const rdir = makeReview(dir, 'r', { title: 'Unflag', head: 'main' });
    return { dir, rdir };
}

// The output says how many threads were archived: the one number in it.
function archivedCount(out) {
    const numbers = out.match(/\d+/g) ?? [];
    assert.equal(numbers.length, 1, `one number in ${JSON.stringify(out)}`);
    return Number(numbers[0]);
}

test('unflag resolves a flag: its color goes, resolved records the reason, time and color', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const flag = rhId(dir, ['note', 'r', '--flag', 'red', '--kind', 'deviation', '--sentence', 'Probably wrong.', '--detail', 'Story.']);
    const before = records(rdir, 'notes')[flag];

    const t0 = Math.floor(Date.now() / 1000);
    const out = rhOk(dir, ['unflag', 'r', flag, '--reason', 'Fixed in the next commit.']);
    const t1 = Math.floor(Date.now() / 1000);
    assert.equal(archivedCount(out), 0, 'no threads to archive');

    const after = records(rdir, 'notes')[flag];
    assert.equal(after.color, undefined, 'a journal entry from now on');
    const { reason, time, color, ...rest } = after.resolved;
    assert.deepEqual([reason, color, rest], ['Fixed in the next commit.', 'red', {}]);
    assert.ok(Number.isInteger(time) && time >= t0 - 1 && time <= t1 + 1);
    for (const k of ['kind', 'sentence', 'detail', 'time']) assert.deepEqual(after[k], before[k], `${k} is kept`);

    const yellow = rhId(dir, ['note', 'r', '--flag', 'yellow', '--sentence', 'May object.']);
    rhOk(dir, ['unflag', 'r', yellow, '--reason', 'Agreed.']);
    assert.equal(records(rdir, 'notes')[yellow].resolved.color, 'yellow');
});

test('unflag archives every thread on the flag, by the reviewer or --author, and says how many', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const flag = rhId(dir, ['note', 'r', '--flag', 'yellow', '--sentence', 'Flagged.']);
    const other = rhId(dir, ['note', 'r', '--flag', 'yellow', '--sentence', 'Another.']);
    const one = rhId(dir, ['comment', 'r', '--note', flag, '--body', 'One.', '--author', 'Ann']);
    const reply = rhId(dir, ['comment', 'r', '--parent', one, '--body', 'A reply.', '--author', 'Agent']);
    const two = rhId(dir, ['comment', 'r', '--note', flag, '--body', 'Two.', '--author', 'Bob']);
    const elsewhere = rhId(dir, ['comment', 'r', '--note', other, '--body', 'On the other.', '--author', 'Ann']);
    const general = rhId(dir, ['comment', 'r', '--body', 'On the review.', '--author', 'Ann']);

    const t0 = Math.floor(Date.now() / 1000);
    const out = rhOk(dir, ['unflag', 'r', flag, '--reason', 'Settled.'], { REVIEW_HELPER_REVIEWER: REVIEWER });
    const t1 = Math.floor(Date.now() / 1000);
    assert.equal(archivedCount(out), 2);

    const d = records(rdir, 'discussion');
    for (const id of [one, two]) {
        assert.equal(d[id].archived?.by, REVIEWER, 'archived by the reviewer by default');
        assert.ok(Number.isInteger(d[id].archived.time) && d[id].archived.time >= t0 - 1 && d[id].archived.time <= t1 + 1);
    }
    for (const id of [reply, elsewhere, general]) assert.equal(d[id].archived, undefined, 'a reply, and other threads, are not archived');

    const third = rhId(dir, ['note', 'r', '--flag', 'red', '--sentence', 'Third.']);
    const three = rhId(dir, ['comment', 'r', '--note', third, '--body', 'Three.', '--author', 'Ann']);
    assert.equal(archivedCount(rhOk(dir, ['unflag', 'r', third, '--reason', 'Done.', '--author', 'Agent Smith'])), 1);
    assert.equal(records(rdir, 'discussion')[three].archived.by, 'Agent Smith', '--author names who archived it');
});

test('unflag refuses a journal entry, an unknown note, and a missing reason', { timeout: TIMEOUT }, () => {
    const { dir, rdir } = setUp();
    const entry = rhId(dir, ['note', 'r', '--sentence', 'Only a journal entry.']);
    const flag = rhId(dir, ['note', 'r', '--flag', 'red', '--sentence', 'Flagged.']);
    const comment = rhId(dir, ['comment', 'r', '--note', flag, '--body', 'A comment.', '--author', 'Ann']);
    const notes = records(rdir, 'notes');

    rhFails(assert, dir, ['unflag', 'r', entry, '--reason', 'x'], 'a journal entry is no flag');
    rhFails(assert, dir, ['unflag', 'r', 'no-such-note', '--reason', 'x'], 'an unknown note');
    rhFails(assert, dir, ['unflag', 'r', comment, '--reason', 'x'], 'a comment is no note');
    rhFails(assert, dir, ['unflag', 'r', flag], 'no --reason');
    rhFails(assert, dir, ['unflag', 'r', '--reason', 'x'], 'no note');

    assert.deepEqual(records(rdir, 'notes'), notes, 'no note changed');
    assert.equal(records(rdir, 'discussion')[comment].archived, undefined, 'no thread archived');

    rhOk(dir, ['unflag', 'r', flag, '--reason', 'Done.']);
    rhFails(assert, dir, ['unflag', 'r', flag, '--reason', 'Again.'], 'a resolved flag is a journal entry');
});
