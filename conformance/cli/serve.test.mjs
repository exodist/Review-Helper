// serve: the page's URL, and the HTTP API (API.md) over the local access
// layer, its reviewer named by REVIEW_HELPER_REVIEWER. Comments, seen marks
// and archives are written as the page writes them, through the API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
    TIMEOUT, REVIEWER, rhId, makeRepo, makeReview, writeBreakdown, records, readJson, commit, git, blobAt, serve, request, get, post,
} from './lib.mjs';

const AS_REVIEWER = { REVIEW_HELPER_REVIEWER: REVIEWER };
const JSON_TYPE = /^application\/json;\s*charset=utf-8$/i;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const BINARY = Buffer.from([0x01, 0x00, 0x02, 0x00, 0xff]);

function setUp() {
    const dir = makeRepo({
        'README': 'Scratch.\n', 'lib/a.txt': 'one\ntwo\nthree\n',
        'lib/old.txt': 'a file\nthat moves\nunchanged\n', 'gone.txt': 'going\n',
    });
    const start = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'checkout', '-q', '-b', 'topic');
    git(dir, 'mv', 'lib/old.txt', 'lib/new.txt');
    fs.writeFileSync(path.join(dir, 'img.png'), PNG);
    fs.writeFileSync(path.join(dir, 'bin.dat'), BINARY);
    const head = commit(dir, 'Change things\n\nThe whole message.', {
        'lib/a.txt': 'one\nTWO\nthree\nfour\n', 'gone.txt': null, 'page.html': '<script>alert(1)</script>\n',
    });
    const rdir = makeReview(dir, 'r', { title: 'Served', base: 'main', head: 'topic' });
    const blocks = [{ name: 'top', lines: [[1, 2]], first_line: 'one' }];
    writeBreakdown(dir, blobAt(dir, head, 'lib/a.txt'), blocks);
    const flag = rhId(dir, ['note', 'r', '--flag', 'red', '--path', 'lib/a.txt', '--rev', head, '--lines', '2', '--sentence', 'Shouting.']);
    const entry = rhId(dir, ['note', 'r', '--sentence', 'A journal entry.']);
    return { dir, rdir, start, head, flag, entry, blocks };
}

// Serve, run the checks, and stop the server whatever happens.
async function withServer(dir, args, fn, extraEnv = AS_REVIEWER) {
    const server = await serve(dir, args, extraEnv);
    try { return await fn(server.url) }
    finally { await server.stop() }
}

const errorOf = (res, status, what) => {
    assert.equal(res.status, status, `${what}: ${res.status} ${res.text}`);
    assert.match(res.headers['content-type'] ?? '', JSON_TYPE, `${what}: a JSON error`);
    assert.equal(typeof res.json?.error, 'string', `${what}: {"error": "..."}`);
    assert.notEqual(res.json.error, '');
};

const ok = (res, what) => {
    assert.equal(res.status, 200, `${what}: ${res.status} ${res.text}`);
    assert.match(res.headers['content-type'] ?? '', JSON_TYPE, `${what}: JSON`);
    return res.json;
};

test('serve prints the URL first, and GET /api/review gives the review and its records', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const reply = rhId(s.dir, ['comment', 'r', '--note', s.flag, '--body', 'Why?', '--author', 'Ann']);
    await withServer(s.dir, ['serve', 'r'], async url => {
        assert.match(url, /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/\S*$/, 'a loopback URL');
        const page = await get(url, '');
        assert.equal(page.status, 200);
        assert.match(page.headers['content-type'] ?? '', /^text\/html/);

        const r = ok(await get(url, 'api/review'), 'GET /api/review');
        assert.equal(r.standard_version, 2);
        assert.deepEqual(r.review, { name: 'r', title: 'Served', base: 'main', head: 'topic' });
        assert.equal(r.identity.reviewer, REVIEWER, 'the reviewer is REVIEW_HELPER_REVIEWER');
        for (const k of ['user', 'host', 'repo']) assert.ok(k in r.identity, `identity.${k}`);

        assert.deepEqual([r.target.start, r.target.head], [s.start, s.head]);
        assert.equal(r.target.commits.length, 1);
        const [c] = r.target.commits;
        assert.deepEqual([c.revision, c.parent, c.parents, c.subject, c.author], [s.head, s.start, [s.start], 'Change things', 'Conformance <conformance@example.com>']);
        assert.match(c.message, /^Change things\n\nThe whole message\./);
        assert.ok(Number.isInteger(c.authored));

        const notes = records(s.rdir, 'notes');
        assert.deepEqual(r.notes.map(n => n.id).sort(), [s.flag, s.entry].sort());
        for (const n of r.notes) assert.deepEqual({ ...n, id: undefined }, { ...notes[n.id], id: undefined }, 'a note as written, with its id');
        assert.deepEqual(r.discussion.map(d => [d.id, d.body, d.author]), [[reply, 'Why?', 'Ann']]);
        assert.deepEqual(r.guide, []);
        assert.deepEqual(r.seen, {});
        assert.deepEqual(r.seen_files, {});
    });
});

test('GET /api/tree with scope=review gives only the review\'s files, and every path', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo({
        'README': 'Scratch.\n', 'a.txt': 'a\n', 'b.txt': 'b\n', 'noted.txt': 'n\n',
        'commented.txt': 'c\n', 'guided.txt': 'g\n', 'old.txt': 'moves\n', 'other.txt': 'o\n', 'caf\u00e9.txt': 'e\n',
    });
    git(dir, 'checkout', '-q', '-b', 'topic');
    const first = commit(dir, 'First', { 'a.txt': 'A\n', 'b.txt': null });
    git(dir, 'mv', 'old.txt', 'new.txt');
    const second = commit(dir, 'Second', { 'c.txt': 'c\n' });
    const rdir = makeReview(dir, 'r', { base: 'main', head: 'topic' });
    rhId(dir, ['note', 'r', '--path', 'noted.txt', '--rev', second, '--sentence', 'A note.']);
    rhId(dir, ['comment', 'r', '--path', 'commented.txt', '--rev', second, '--body', 'A comment.', '--author', 'Ann']);
    fs.writeFileSync(path.join(rdir, 'guide.json'), JSON.stringify([{ target: { path: 'guided.txt' }, commentary: 'Look.' }]));
    const all = ['README', 'a.txt', 'c.txt', 'caf\u00e9.txt', 'commented.txt', 'guided.txt', 'new.txt', 'noted.txt', 'other.txt'];
    await withServer(dir, ['serve', 'r'], async url => {
        const files = tree => tree.files.map(f => [f.path, f.status ?? null]);
        const one = ok(await get(url, `api/tree?rev=${second}&base=${first}&scope=review`), 'one commit');
        assert.deepEqual(files(one), [
            ['a.txt', null], ['c.txt', 'A'], ['commented.txt', null], ['guided.txt', null],
            ['new.txt', 'R'], ['noted.txt', null],
        ], 'files any commit changed, or a record names; a status only from the base');
        assert.equal(one.scope, 'review');
        assert.deepEqual(one.paths, all, 'every path at the revision');
        assert.ok(one.files.every(f => f.blob && f.kind), 'each with its blob and kind');
        const deleted = ok(await get(url, `api/tree?rev=${second}&base=main&scope=review`), 'every commit');
        assert.deepEqual(files(deleted).filter(([, st]) => st === 'D'), [['b.txt', 'D']], 'a file the review deleted is listed');

        const before = ok(await get(url, `api/tree?rev=${first}&scope=review&also=other.txt&also=${encodeURIComponent('caf\u00e9.txt')}&also=nowhere.txt`), 'an earlier revision');
        assert.deepEqual(files(before).map(([p]) => p), ['a.txt', 'caf\u00e9.txt', 'commented.txt', 'guided.txt', 'noted.txt', 'old.txt', 'other.txt'],
            'a renamed file under its old name, and each also there');
        assert.equal(before.base, null);

        const whole = ok(await get(url, `api/tree?rev=${second}`), 'no scope');
        assert.ok(!('scope' in whole) && !('paths' in whole), 'no scope or paths without scope');
        errorOf(await get(url, `api/tree?rev=${second}&scope=all`), 400, 'an unknown scope');
        errorOf(await get(url, `api/tree?rev=${second}&also=README`), 400, 'also without scope');

        // A whole project, with no base: only the files its records name.
        fs.writeFileSync(path.join(rdir, 'review.json'), JSON.stringify({ head: 'topic' }));
        const project = ok(await get(url, `api/tree?rev=${second}&scope=review&also=other.txt`), 'a review with no base');
        assert.deepEqual(files(project).map(([p]) => p), ['commented.txt', 'guided.txt', 'noted.txt', 'other.txt'], 'no commit\'s files, only those its records name, and each also');
        const since = ok(await get(url, `api/tree?rev=${second}&base=main&scope=review`), 'a review with no base, with a base asked for');
        assert.deepEqual(files(since), [['commented.txt', null], ['guided.txt', null], ['noted.txt', null]], 'no file the commits deleted or renamed either');
    });
});

test('a review alone, or the path of its directory, is served too', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    for (const args of [['r'], [s.rdir], ['serve', s.rdir]]) {
        await withServer(s.dir, args, async url => {
            assert.equal(ok(await get(url, 'api/review'), `${args.join(' ')}: GET /api/review`).review.title, 'Served');
        });
    }
});

test('records that do not parse are left out; the guide and seen marks are given', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    fs.writeFileSync(path.join(s.rdir, 'notes', 'broken.json'), '{');
    const steps = [{ target: {}, commentary: 'The summary.' }, { target: { path: 'lib/a.txt', block: 'top' }, highlight: [[1, 2]], commentary: 'The top.' }];
    fs.writeFileSync(path.join(s.rdir, 'guide.json'), JSON.stringify(steps));
    fs.mkdirSync(path.join(s.rdir, 'seen'));
    fs.writeFileSync(path.join(s.rdir, 'seen', 'Ann.json'), JSON.stringify({ reviewer: 'Ann', notes: { [s.flag]: 1764000000 } }));
    await withServer(s.dir, ['serve', 'r'], async url => {
        const r = ok(await get(url, 'api/review'), 'GET /api/review');
        assert.deepEqual(r.notes.map(n => n.id).sort(), [s.flag, s.entry].sort());
        assert.deepEqual(r.guide, steps);
        assert.deepEqual(r.seen, { [s.flag]: [{ reviewer: 'Ann', time: 1764000000 }] });
    });
});

test('GET /api/tree lists every file with its kind, and with a base what changed', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const blob = p => blobAt(s.dir, s.head, p);
    await withServer(s.dir, ['serve', 'r'], async url => {
        const changed = ok(await get(url, `api/tree?rev=${s.head}&base=${s.start}`), 'tree with a base');
        assert.deepEqual([changed.rev, changed.base], [s.head, s.start]);
        assert.deepEqual(changed.files, [
            { path: 'README', blob: blob('README'), kind: 'text' },
            { path: 'bin.dat', blob: blob('bin.dat'), kind: 'text', status: 'A' },
            { path: 'gone.txt', status: 'D' },
            { path: 'img.png', blob: blob('img.png'), kind: 'image', status: 'A' },
            { path: 'lib/a.txt', blob: blob('lib/a.txt'), kind: 'text', status: 'M' },
            { path: 'lib/new.txt', blob: blob('lib/new.txt'), kind: 'text', status: 'R', old_path: 'lib/old.txt' },
            { path: 'page.html', blob: blob('page.html'), kind: 'html', status: 'A' },
        ]);

        const named = ok(await get(url, 'api/tree?rev=topic'), 'tree by a branch name, without a base');
        assert.deepEqual([named.rev, named.base], [s.head, null], 'revisions are given by their full ids');
        assert.deepEqual(named.files.map(f => [f.path, f.blob, f.kind, f.status]),
            changed.files.filter(f => f.status !== 'D').map(f => [f.path, f.blob, f.kind, undefined]));

        errorOf(await get(url, 'api/tree'), 400, 'no rev');
        errorOf(await get(url, 'api/tree?rev=no-such-revision'), 404, 'an unknown revision');
        errorOf(await get(url, 'api/no-such-route'), 404, 'an unknown route');
    });
});

test('GET /api/file gives a file at a revision, as it was at the base, and the diff', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const f = ok(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=lib/a.txt`), 'a changed file');
        assert.deepEqual([f.path, f.rev, f.base, f.blob, f.binary, f.content], ['lib/a.txt', s.head, s.start, blobAt(s.dir, s.head, 'lib/a.txt'), false, 'one\nTWO\nthree\nfour\n']);
        assert.equal(typeof f.kind, 'string');
        assert.deepEqual(f.breakdown, s.blocks);
        assert.deepEqual([f.old.blob, f.old.binary, f.old.content, f.old.breakdown], [blobAt(s.dir, s.start, 'lib/a.txt'), false, 'one\ntwo\nthree\n', null]);
        assert.deepEqual(f.hunks, [{
            old_start: 1, old_count: 3, new_start: 1, new_count: 4,
            lines: [
                { type: ' ', text: 'one', old: 1, new: 1 },
                { type: '-', text: 'two', old: 2, new: null },
                { type: '+', text: 'TWO', old: null, new: 2 },
                { type: ' ', text: 'three', old: 3, new: 3 },
                { type: '+', text: 'four', old: null, new: 4 },
            ],
        }]);

        const alone = ok(await get(url, `api/file?rev=${s.head}&path=lib/a.txt`), 'without a base');
        assert.equal(alone.base, null);
        assert.equal(alone.old, undefined, 'no old without a base');
        assert.deepEqual(alone.hunks, []);

        const moved = ok(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=lib/new.txt&old_path=lib/old.txt`), 'a renamed file');
        assert.equal(moved.old.blob, blobAt(s.dir, s.start, 'lib/old.txt'));
        assert.deepEqual(moved.hunks, [], 'the same content: no hunks');

        const added = ok(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=page.html`), 'an added file');
        assert.equal(added.old.blob, null);
        const deleted = ok(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=gone.txt`), 'a deleted file');
        assert.deepEqual([deleted.blob, deleted.old.blob], [null, blobAt(s.dir, s.start, 'gone.txt')]);

        const binary = ok(await get(url, `api/file?rev=${s.head}&path=bin.dat`), 'a binary file');
        assert.equal(binary.binary, true);
        for (const k of ['content', 'breakdown', 'docs']) assert.equal(binary[k] ?? null, null, `a binary file has no ${k}`);

        errorOf(await get(url, `api/file?rev=${s.head}`), 400, 'no path');
        errorOf(await get(url, 'api/file?path=lib/a.txt'), 400, 'no rev');
        errorOf(await get(url, `api/file?rev=${s.head}&path=lib/../README`), 400, 'an unsafe path');
        errorOf(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=nowhere.txt`), 404, 'a file at neither revision');
        errorOf(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=lib/new.txt&old_path=lib/../README`), 400, 'an unsafe old_path');
        errorOf(await get(url, `api/file?rev=${s.head}&path=lib`), 404, 'a directory');
        errorOf(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=lib`), 404, 'a directory at both revisions');
        errorOf(await get(url, `api/file?rev=no-such-revision&path=lib/a.txt`), 404, 'an unknown revision');
    });
});

test('a broken review still loads: a guide or breakdown that does not parse is served as none', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    fs.writeFileSync(path.join(s.rdir, 'guide.json'), '[{ "target": ');
    fs.writeFileSync(path.join(s.dir, 'reviews', 'breakdowns', `${blobAt(s.dir, s.head, 'lib/a.txt')}.json`), '[{ "name": ');
    await withServer(s.dir, ['serve', 'r'], async url => {
        const r = ok(await get(url, 'api/review'), 'GET /api/review with a guide.json that does not parse');
        assert.deepEqual(r.guide, [], 'no guide');
        assert.deepEqual(r.notes.map(n => n.id).sort(), [s.flag, s.entry].sort(), 'the rest is there');

        const f = ok(await get(url, `api/file?rev=${s.head}&base=${s.start}&path=lib/a.txt`), 'GET /api/file with a breakdown that does not parse');
        assert.equal(f.breakdown ?? null, null, 'no breakdown');
        assert.equal(f.content, 'one\nTWO\nthree\nfour\n', 'the file is served');
        assert.equal(f.hunks.length, 1, 'with its diff');
    });
});

// docs is optional (API.md): checked only when the server sends it.
test('links in rendered docs: to a component by name or a section, http(s) only to the web, nothing else', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo();
    git(dir, 'checkout', '-q', '-b', 'topic');
    const pod = [
        'package Links;', '1;', '__END__', '',
        '=head1 SEE ALSO', '',
        'L<Some::Module/Sec>, L<it|Other::Module>, L</"Sec & \'more\'">, L<the site|https://example.com/a?b=1&c=2>,',
        'L<x|javascript:alert(1)>, L<mailto:a@b.c>, L<crontab(5)>, L<y|data:text/html,z>.', '',
        '=cut', '',
    ].join('\n');
    const head = commit(dir, 'Links', { 'lib/Links.pm': pod });
    makeReview(dir, 'r', { title: 'Links', base: 'main', head: 'topic' });
    writeBreakdown(dir, blobAt(dir, head, 'lib/Links.pm'), [{ name: 'See also', doc_lines: [[5, 8]] }]);
    await withServer(dir, ['serve', 'r'], async url => {
        const f = ok(await get(url, `api/file?rev=${head}&path=lib/Links.pm`), 'a Perl file with POD links');
        if (!f.docs) return;
        const html = f.docs['See also'];
        assert.equal(typeof html, 'string', 'the block\'s POD is rendered');
        for (const want of [
            '<a data-ref="Some::Module" data-section="Sec">',
            '<a data-ref="Other::Module">it</a>',
            '<a data-section="Sec &amp; ',
            '<a href="https://example.com/a?b=1&amp;c=2">the site</a>',
            '<a>x</a>',
        ]) assert.ok(html.includes(want), `has ${want}: ${html}`);
        const tags = html.match(/<a\b[^>]*>/g) ?? [];
        assert.equal(tags.length, 8, `every link is an <a>: ${html}`);
        for (const tag of tags) {
            assert.match(tag, /^<a(?: data-ref="[^"]+")?(?: data-section="[^"]+")?>$|^<a href="https?:\/\/[^"]*">$/, `only the agreed markup: ${tag}`);
        }
        assert.equal((html.match(/\bhref=/g) ?? []).length, 1, 'one href, the https one');
        assert.doesNotMatch(html, /javascript:|data:text|man7|metacpan|\bid=/, 'nothing else links anywhere, and no ids');
    });
});

test('GET /api/content gives raw bytes, typed by extension or content, sandboxed', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        for (const [file, type, bytes] of [
            ['lib/a.txt', /^text\/plain;\s*charset=utf-8$/i, Buffer.from('one\nTWO\nthree\nfour\n')],
            ['page.html', /^text\/plain;\s*charset=utf-8$/i, Buffer.from('<script>alert(1)</script>\n')],
            ['img.png', /^image\/png$/, PNG],
            ['bin.dat', /^application\/octet-stream$/, BINARY],
        ]) {
            const res = await get(url, `api/content/${s.head}/${file}`);
            assert.equal(res.status, 200, file);
            assert.match(res.headers['content-type'] ?? '', type, `${file}: its type`);
            assert.ok(res.body.equals(bytes), `${file}: its bytes`);
            assert.equal(res.headers['content-security-policy'], 'sandbox');
            assert.equal(res.headers['x-content-type-options'], 'nosniff');
        }
        assert.equal((await get(url, `api/content/${s.start}/gone.txt`)).status, 200, 'a file at an older revision');
        for (const route of [`api/content/${s.head}/gone.txt`, `api/content/${s.head}/lib/../README`, `api/content/${s.head}/lib//a.txt`]) {
            assert.equal((await get(url, route)).status, 404, route);
        }
    });
});

test('every API response, an error too, says not to reuse it unasked; the page\'s files do not', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        for (const route of ['api/review', `api/tree?rev=${s.head}`, `api/file?rev=${s.head}&path=lib/a.txt`, `api/content/${s.head}/lib/a.txt`, 'api/languages', 'api/nowhere', `api/content/${s.head}/lib//a.txt`]) {
            assert.equal((await get(url, route)).headers['cache-control'], 'no-cache', route);
        }
        for (const route of ['', 'static/js/app.js']) assert.equal((await get(url, route)).headers['cache-control'], undefined, route || 'the page');
    });
});

test('the page and its assets are served, and nothing else under the page directory', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const js = await get(url, 'static/js/app.js');
        assert.equal(js.status, 200);
        assert.match(js.headers['content-type'] ?? '', /javascript/);
        for (const route of ['static/AGENTS.md', 'static/t/', 'static/js/../../AGENTS.md', 'static/js/']) {
            assert.equal((await get(url, route)).status, 404, route);
        }
    });
});

test('the local access layer: the host check, and POSTs only as JSON from the same origin', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const port = new URL(url).port;
        for (const host of [`127.0.0.1:${port}`, 'localhost', `LocalHost:${port}`, `[::1]:${port}`, '[0:0:0:0:0:0:0:1]']) {
            assert.equal((await request(url, 'api/review', { headers: { Host: host } })).status, 200, `Host ${host}`);
        }
        for (const host of ['evil.example', `evil.example:${port}`, `127.0.0.1.evil.example:${port}`]) {
            errorOf(await request(url, 'api/review', { headers: { Host: host } }), 403, `Host ${host}`);
        }

        errorOf(await request(url, 'api/comment', { method: 'POST', body: '{"body":"x"}', headers: { 'Content-Type': 'text/plain' } }), 415, 'a text/plain POST');
        errorOf(await request(url, 'api/comment', { method: 'POST', body: '{"body":"x"}' }), 415, 'a POST without a content type');
        errorOf(await post(url, 'api/comment', { body: 'x' }, { Origin: 'http://evil.example' }), 403, 'a POST from another origin');
        assert.deepEqual(records(s.rdir, 'discussion'), {}, 'nothing was written');
        assert.equal((await post(url, 'api/comment', { body: 'x' }, { Origin: new URL(url).origin })).status, 200, 'its own origin is accepted');
    });
});

test('POST /api/comment adds a comment by the reviewer', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const blob = blobAt(s.dir, s.head, 'lib/a.txt');
    await withServer(s.dir, ['serve', 'r'], async url => {
        const id = ok(await post(url, 'api/comment', { body: 'Looks fine.' }), 'a comment on the review').id;
        const onNote = ok(await post(url, 'api/comment', { body: 'Why red?', anchor: { note: s.flag } }), 'on a note').id;
        const reply = ok(await post(url, 'api/comment', { body: 'Still?', parent: onNote }), 'a reply').id;
        const onFile = ok(await post(url, 'api/comment', { body: 'Explain.', kind: 'explain', anchor: { path: 'lib/a.txt', blob, lines: [[1, 2]], block: 'top' } }), 'on a file').id;
        assert.equal(new Set([id, onNote, reply, onFile]).size, 4);

        const d = records(s.rdir, 'discussion');
        for (const c of Object.values(d)) {
            assert.equal(c.author, REVIEWER, 'the reviewer is the author');
            assert.ok(Number.isInteger(c.time));
        }
        assert.deepEqual([d[id].body, d[id].anchor, d[id].parent], ['Looks fine.', undefined, undefined]);
        assert.deepEqual(d[onNote].anchor, { note: s.flag });
        assert.equal(d[reply].parent, onNote);
        assert.deepEqual([d[onFile].kind, d[onFile].anchor], ['explain', { path: 'lib/a.txt', blob, lines: [[1, 2]], block: 'top' }]);

        const r = ok(await get(url, 'api/review'), 'GET /api/review');
        assert.deepEqual(r.discussion.map(c => c.id).sort(), [id, onNote, reply, onFile].sort());
        assert.deepEqual(r.seen[s.flag]?.map(m => m.reviewer), [REVIEWER], 'a comment on a note marks it seen');

        for (const [body, what] of [
            [{}, 'no body'],
            [{ body: 'x', kind: 'question' }, 'an unknown kind'],
            [{ body: 'x', parent: 'no-such-comment' }, 'a parent that does not exist'],
            [{ body: 'x', anchor: { note: 'no-such-note' } }, 'a note that does not exist'],
            [{ body: 'x', anchor: { path: 'lib/a.txt', blob: 'f'.repeat(40) } }, 'a blob not in the repository'],
        ]) errorOf(await post(url, 'api/comment', body), 400, what);
        assert.equal(Object.keys(records(s.rdir, 'discussion')).length, 4, 'nothing more was written');
    });
});

test('POST /api/comment/ID edits a comment, by its author only', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const others = rhId(s.dir, ['comment', 'r', '--body', 'By Ann.', '--author', 'Ann']);
    await withServer(s.dir, ['serve', 'r'], async url => {
        const id = ok(await post(url, 'api/comment', { body: 'Frist.' }), 'a comment').id;
        assert.deepEqual(ok(await post(url, `api/comment/${id}`, { body: 'First.' }), 'edit the body'), {});
        let c = records(s.rdir, 'discussion')[id];
        assert.equal(c.body, 'First.');
        assert.ok(Number.isInteger(c.edited), 'edited records when');
        assert.deepEqual(ok(await post(url, `api/comment/${id}`, { status: 'resolved' }), 'resolve it'), {});
        assert.deepEqual(ok(await post(url, `api/comment/${id}`, { body: 'Last.', status: 'open' }), 'both'), {});
        c = records(s.rdir, 'discussion')[id];
        assert.deepEqual([c.body, c.status], ['Last.', 'open']);

        errorOf(await post(url, `api/comment/${others}`, { body: 'Mine now.' }), 403, "another's comment");
        assert.equal(records(s.rdir, 'discussion')[others].body, 'By Ann.');
        errorOf(await post(url, 'api/comment/no-such-comment', { body: 'x' }), 404, 'an unknown comment');
        errorOf(await post(url, `api/comment/${id}`, { status: 'closed' }), 400, 'an unknown status');
    });
});

test('editing, archiving and restoring a comment keep every field the server does not know', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const id = rhId(s.dir, ['comment', 'r', '--body', 'Mine.', '--author', REVIEWER]);
    const file = path.join(s.rdir, 'discussion', `${id}.json`);
    const extra = { nested: [1, { two: 'three' }], text: 'kept' };
    fs.writeFileSync(file, JSON.stringify({ ...readJson(file), x_extra: extra }, null, 2) + '\n');
    await withServer(s.dir, ['serve', 'r'], async url => {
        ok(await post(url, `api/comment/${id}`, { body: 'Mine, edited.', status: 'resolved' }), 'edit');
        assert.deepEqual(readJson(file).x_extra, extra, 'an edit keeps it');
        ok(await post(url, 'api/archive', { comment: id, archived: true }), 'archive');
        assert.deepEqual(readJson(file).x_extra, extra, 'archiving keeps it');
        ok(await post(url, 'api/archive', { comment: id, archived: false }), 'restore');
        const c = readJson(file);
        assert.deepEqual([c.body, c.status, c.archived, c.x_extra], ['Mine, edited.', 'resolved', undefined, extra], 'restoring keeps it');
        assert.equal(fs.statSync(file).mode & 0o444, 0o444, 'and the file is readable by all');
    });
});

test('POST /api/archive archives a thread and restores it; a reply is refused', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const top = ok(await post(url, 'api/comment', { body: 'A thread.' }), 'a comment').id;
        const reply = ok(await post(url, 'api/comment', { body: 'A reply.', parent: top }), 'a reply').id;

        assert.deepEqual(ok(await post(url, 'api/archive', { comment: top, archived: true }), 'archive'), {});
        const { archived } = records(s.rdir, 'discussion')[top];
        assert.equal(archived?.by, REVIEWER);
        assert.ok(Number.isInteger(archived.time));
        assert.equal(ok(await get(url, 'api/review'), 'GET /api/review').discussion.find(c => c.id === top).archived.by, REVIEWER);

        assert.deepEqual(ok(await post(url, 'api/archive', { comment: top, archived: false }), 'restore'), {});
        assert.equal(records(s.rdir, 'discussion')[top].archived, undefined, 'restoring clears it');

        errorOf(await post(url, 'api/archive', { comment: reply, archived: true }), 400, 'a reply');
        assert.equal(records(s.rdir, 'discussion')[reply].archived, undefined);
        errorOf(await post(url, 'api/archive', { comment: 'no-such-comment', archived: true }), 404, 'an unknown comment');
    });
});

test('POST /api/seen marks a note seen by the reviewer, keeping the first time, or not', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const first = ok(await post(url, 'api/seen', { note: s.flag, seen: true }), 'mark it').seen;
        assert.equal(first.length, 1);
        assert.equal(first[0].reviewer, REVIEWER);
        assert.ok(Number.isInteger(first[0].time));
        await sleep(1100);
        assert.deepEqual(ok(await post(url, 'api/seen', { note: s.flag, seen: true }), 'mark it again').seen, first, 'a mark already there keeps its time');

        const file = path.join(s.rdir, 'seen', 'Tess-Tester-tess-example.com.json');
        assert.deepEqual(readJson(file), { reviewer: REVIEWER, notes: { [s.flag]: first[0].time } }, 'seen/<reviewer>.json');
        assert.deepEqual(ok(await get(url, 'api/review'), 'GET /api/review').seen, { [s.flag]: first });

        assert.deepEqual(ok(await post(url, 'api/seen', { note: s.flag, seen: false }), 'unmark it').seen, []);
        assert.deepEqual(ok(await get(url, 'api/review'), 'GET /api/review').seen[s.flag] ?? [], []);
        errorOf(await post(url, 'api/seen', { note: 'no-such-note', seen: true }), 404, 'an unknown note');
    });
});

test('POST /api/seen marks a file content viewed by the reviewer, by blob, or not', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    const blob = blobAt(s.dir, s.head, 'lib/a.txt');
    const before = blobAt(s.dir, s.start, 'lib/a.txt');
    const file = path.join(s.rdir, 'seen', 'Tess-Tester-tess-example.com.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ reviewer: REVIEWER, notes: { [s.flag]: 1764000000 }, x_extra: { kept: true } }));
    await withServer(s.dir, ['serve', 'r'], async url => {
        const first = ok(await post(url, 'api/seen', { file: blob, seen: true }), 'view it').seen;
        assert.equal(first.length, 1);
        assert.equal(first[0].reviewer, REVIEWER);
        assert.ok(Number.isInteger(first[0].time));
        await sleep(1100);
        assert.deepEqual(ok(await post(url, 'api/seen', { file: blob, seen: true }), 'view it again').seen, first, 'a mark already there keeps its time');

        assert.deepEqual(readJson(file), { reviewer: REVIEWER, notes: { [s.flag]: 1764000000 }, files: { [blob]: first[0].time }, x_extra: { kept: true } },
            'seen/<reviewer>.json holds it beside the note marks, keeping fields it does not know');
        const r = ok(await get(url, 'api/review'), 'GET /api/review');
        assert.deepEqual(r.seen_files, { [blob]: first }, 'every reviewer\'s viewed contents, by blob');
        assert.deepEqual(r.seen, { [s.flag]: [{ reviewer: REVIEWER, time: 1764000000 }] }, 'the note marks as they were');
        assert.equal(r.seen_files[before], undefined, 'the file\'s content before is not viewed');

        assert.deepEqual(ok(await post(url, 'api/seen', { file: blob, seen: false }), 'not viewed').seen, []);
        assert.deepEqual(ok(await get(url, 'api/review'), 'GET /api/review').seen_files[blob] ?? [], []);
        assert.deepEqual(readJson(file).x_extra, { kept: true });

        errorOf(await post(url, 'api/seen', { file: 'f'.repeat(40), seen: true }), 404, 'a blob not in the repository');
        errorOf(await post(url, 'api/seen', { file: blob.slice(0, 12), seen: true }), 404, 'part of a blob id');
        errorOf(await post(url, 'api/seen', { file: s.head, seen: true }), 404, 'a commit, no file content');
        errorOf(await post(url, 'api/seen', { file: blob }), 400, 'no seen');
        errorOf(await post(url, 'api/seen', { file: blob, note: s.flag, seen: true }), 400, 'a note and a file');
    });
});

test('without REVIEW_HELPER_REVIEWER the server still names a reviewer', { timeout: TIMEOUT }, async () => {
    const s = setUp();
    await withServer(s.dir, ['serve', 'r'], async url => {
        const r = ok(await get(url, 'api/review'), 'GET /api/review');
        assert.equal(typeof r.identity.reviewer, 'string');
        assert.notEqual(r.identity.reviewer, '');
        const id = ok(await post(url, 'api/comment', { body: 'x' }), 'a comment').id;
        assert.equal(records(s.rdir, 'discussion')[id].author, r.identity.reviewer);
    }, {});
});
