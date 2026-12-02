// open-comments: every open thread, whichever file content it is on, with
// the lines it is on from its own blob, its body and its replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TIMEOUT, DISPATCHER, env, rhOk, rhFails, makeRepo, makeReview, commit, blobAt, writeJson } from './lib.mjs';

test('open-comments lists open threads oldest first, each on its own content', { timeout: TIMEOUT }, () => {
    const dir = makeRepo({ 'lib/Foo.pm': 'one\ntwo\nthree\n' });
    const old = blobAt(dir, 'HEAD', 'lib/Foo.pm');
    commit(dir, 'Change', { 'lib/Foo.pm': 'one\n2\nthree\nfour\n' });
    const now = blobAt(dir, 'HEAD', 'lib/Foo.pm');
    const rdir = makeReview(dir, 'r', { title: 'Open', head: 'main' });
    const say = (id, data) => writeJson(path.join(rdir, 'discussion', `${id}.json`), data);

    say('c1', { time: 100, author: 'Ann', body: 'Why two?\nSecond line.', anchor: { path: 'lib/Foo.pm', blob: old, lines: [[2, 2]] } });
    say('c1r', { time: 110, author: 'Agent', body: 'Fixed.', parent: 'c1' });
    say('c1rr', { time: 120, author: 'Ann', body: 'Thanks.', parent: 'c1r' });
    say('c2', { time: 90, author: 'Bob', body: 'Explain this.', kind: 'explain', anchor: { path: 'lib/Foo.pm', blob: now, lines: [[3, 4], [9, 9]], block: 'x' } });
    say('c3', { time: 130, author: 'Ann', body: 'Overall fine.' });
    say('c4', { time: 140, author: 'Ann', body: 'On the flag.', anchor: { note: 'n1' } });
    say('c5', { time: 50, author: 'Ann', body: 'Done.', status: 'resolved' });
    say('c6', { time: 60, author: 'Ann', body: 'Hidden.', archived: { time: 70, by: 'Ann' } });

    const out = rhOk(dir, ['open-comments', 'r']);
    assert.equal(out, [
        'c2 Bob explain',
        `on lib/Foo.pm@${now} lines 3-4,9 block x`,
        '  3: three',
        '  4: four',
        '> Explain this.',
        '',
        'c1 Ann',
        `on lib/Foo.pm@${old} lines 2`,
        '  2: two',
        '> Why two?',
        '> Second line.',
        'reply c1r Agent',
        '> Fixed.',
        'reply c1rr Ann',
        '> Thanks.',
        '',
        'c3 Ann',
        'on review',
        '> Overall fine.',
        '',
        'c4 Ann',
        'on note n1',
        '> On the flag.',
        '',
        '',
    ].join('\n'));
});

test('open-comments writes text as UTF-8 and a blob\'s lines as their bytes, and no lines for a blob not there', { timeout: TIMEOUT }, () => {
    const dir = makeRepo({ 'a.txt': Buffer.concat([Buffer.from('naïve\n'), Buffer.from([0xff, 0x41, 0x0a])]) });
    const blob = blobAt(dir, 'HEAD', 'a.txt');
    const rdir = makeReview(dir, 'r', { title: 'Bytes', head: 'main' });
    const say = (id, data) => writeJson(path.join(rdir, 'discussion', `${id}.json`), data);
    say('u1', { time: 1, author: 'Zoë', body: 'Ça va?', anchor: { path: 'a.txt', blob, lines: [[1, 2]] } });
    say('u2', { time: 2, author: 'Ann', body: 'Gone.', anchor: { path: 'a.txt', blob: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', lines: [[1, 1]] } });

    const r = spawnSync('sh', [DISPATCHER, 'open-comments', 'r'], { cwd: dir, env: env() });
    assert.equal(r.status, 0, String(r.stderr));
    assert.deepEqual(r.stdout, Buffer.concat([
        Buffer.from(`u1 Zoë\non a.txt@${blob} lines 1-2\n  1: naïve\n  2: `),
        Buffer.from([0xff, 0x41]),
        Buffer.from('\n> Ça va?\n\nu2 Ann\non a.txt@deadbeefdeadbeefdeadbeefdeadbeefdeadbeef lines 1\n> Gone.\n\n'),
    ]));
});

test('open-comments prints nothing when no thread is open, and needs one review', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    makeReview(dir, 'r', { title: 'Quiet', head: 'main' });
    assert.equal(rhOk(dir, ['open-comments', 'r']), '');
    rhFails(assert, dir, ['open-comments'], 'no review');
});
