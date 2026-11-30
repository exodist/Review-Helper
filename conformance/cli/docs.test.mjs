// Rendered documentation through language plugins (standards/PLUGINS.md,
// section 6): each shipped plugin's render fixtures, a file's docs coming
// from its plugin's render command, the render timeout, and rendered HTML
// sent as the plugin wrote it: the page sanitizes it, not the backend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, REVIEWER, makeRepo, commit, blobAt, makeReview, writeBreakdown, tempDir, serve, get, writeJson } from './lib.mjs';

const AS_REVIEWER = { REVIEW_HELPER_REVIEWER: REVIEWER };

// The shipped set every backend carries.
const SHIPPED = new URL('../../languages/', import.meta.url).pathname;

// Serve, run the checks, and stop the server whatever happens; fn gets the
// URL and what the server has printed on standard error so far.
async function withServer(dir, args, fn, extraEnv = {}) {
    const server = await serve(dir, args, { ...AS_REVIEWER, ...extraEnv });
    try { return await fn(server.url, server.stderr) }
    finally { await server.stop() }
}

async function fileOf(url, rev, file) {
    const res = await get(url, `api/file?rev=${rev}&path=${encodeURIComponent(file)}`);
    assert.equal(res.status, 200, `GET /api/file ${file}: ${res.text}`);
    return res.json;
}

// HTML as parsed fragments (PLUGINS.md, section 11): its tags, each with
// its attributes sorted, and its text, character references read and
// white space collapsed, white space alone between tags left out. Enough
// for the well-formed HTML the fixtures hold.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(text) {
    return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (all, ref) => {
        if (ref[0] !== '#') return ENTITIES[ref.toLowerCase()] ?? all;
        return String.fromCodePoint(ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1)));
    });
}
function fragments(html) {
    const out = [];
    for (const [, tag, text] of String(html).matchAll(/(<[^>]*>)|([^<]+)/g)) {
        if (text !== undefined) {
            const t = decode(text).replace(/\s+/g, ' ');
            if (t.trim() !== '') out.push(t);
            continue;
        }
        const [, end, name, rest] = /^<(\/?)([A-Za-z0-9-]+)(.*?)\/?>$/s.exec(tag) ?? [null, '', tag, ''];
        const attrs = [...rest.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, n, v]) => `${n.toLowerCase()}=${decode(v ?? '')}`).sort();
        out.push(`<${end}${name.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>`);
    }
    return out;
}

// A user set: XDG_CONFIG_HOME holding review-helper/languages/<name>/ for
// each plugin given, each rendering with render.mjs (run by node, which
// runs these checks): every block's documentation becomes the plugin's
// html.txt, {path}, {revision}, {name} and {text} filled in; a plugin
// with `slow` never answers; `check` always succeeds.
const RENDER = `import fs from 'node:fs';
if (process.argv[2] === 'check') process.exit(0);
const slow = fs.existsSync('slow');
if (slow) setTimeout(() => {}, 60000);
else {
    const input = fs.readFileSync(0);
    const frames = [];
    for (let at = 0; at < input.length;) {
        const nl = input.indexOf(10, at);
        const size = Number(input.subarray(at, nl).toString());
        frames.push(input.subarray(nl + 1, nl + 1 + size).toString());
        at = nl + 1 + size;
    }
    const [file, revision, ...blocks] = frames;
    const template = fs.readFileSync('html.txt', 'utf8');
    let out = '';
    for (let i = 0; i < blocks.length; i += 2) {
        const html = Buffer.from(template.replaceAll('{path}', file).replaceAll('{revision}', revision).replaceAll('{name}', blocks[i]).replaceAll('{text}', blocks[i + 1]));
        out += 'ok\\n' + html.length + '\\n' + html;
    }
    process.stdout.write(out);
}
`;
function userSet(plugins) {
    const config = tempDir();
    for (const [name, p] of Object.entries(plugins)) {
        const dir = path.join(config, 'review-helper', 'languages', name);
        writeJson(path.join(dir, 'files.json'), p.files);
        writeJson(path.join(dir, 'language.json'), {
            format: 1, name, title: name,
            docs: [{ format: 'x', rendered_by: 'backend', examples: null }],
            render: { command: ['node', 'render.mjs'], requires: ['node'], ...(p.timeout ? { timeout: p.timeout } : {}) },
        });
        fs.writeFileSync(path.join(dir, 'render.mjs'), RENDER);
        fs.writeFileSync(path.join(dir, 'html.txt'), p.html ?? '');
        if (p.slow) fs.writeFileSync(path.join(dir, 'slow'), '');
    }
    return config;
}

test('each shipped plugin\'s render fixtures give the expected docs, when its render command can run', { timeout: TIMEOUT }, async () => {
    const cases = [];
    for (const name of fs.readdirSync(SHIPPED).sort()) {
        const dir = path.join(SHIPPED, name, 'fixtures', 'render');
        if (!fs.existsSync(dir)) continue;
        const ext = JSON.parse(fs.readFileSync(path.join(SHIPPED, name, 'files.json'), 'utf8')).extensions?.[0];
        assert.ok(ext, `${name}: a plugin with render fixtures claims an extension to serve them under`);
        for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort()) {
            const base = f.slice(0, -4);
            const html = path.join(dir, `${base}.html`);
            const none = fs.existsSync(path.join(dir, `${base}.none`));
            assert.ok(none !== fs.existsSync(html), `${name}/${base}: a .html or a .none`);
            cases.push({ plugin: name, file: `${name}/${base}${ext}`, text: fs.readFileSync(path.join(dir, f), 'utf8'), want: none ? null : fs.readFileSync(html, 'utf8') });
        }
    }
    assert.ok(cases.some(c => c.plugin === 'perl'), 'the Perl plugin has render fixtures');

    const dir = makeRepo();
    const head = commit(dir, 'Fixtures', Object.fromEntries(cases.map(c => [c.file, c.text])));
    makeReview(dir, 'r', { title: 'Render fixtures', head: 'main' });
    for (const c of cases) {
        const lines = c.text.replace(/\n$/, '').split('\n').length;
        writeBreakdown(dir, blobAt(dir, head, c.file), [{ name: 'Case', lines: [[1, lines]], doc_lines: [[1, lines]] }]);
    }
    await withServer(dir, ['serve', 'r'], async url => {
        const available = Object.fromEntries((await get(url, 'api/languages')).json.languages.map(l => [l.name, l.render === 'available']));
        for (const c of cases) {
            const f = await fileOf(url, head, c.file);
            assert.equal(f.kind, c.plugin, `${c.file}: the plugin's file`);
            if (!available[c.plugin]) {
                assert.equal(f.docs, undefined, `${c.file}: no docs when the render command cannot run`);
                continue;
            }
            if (c.want === null) assert.equal(f.docs?.Case, undefined, `${c.file}: not documentation the plugin renders`);
            else assert.deepEqual(fragments(f.docs?.Case), fragments(c.want), `${c.file}: the expected docs`);
        }
    });
});

test('a file\'s docs come from its plugin\'s render command, given its path and revision, one run per side', { timeout: TIMEOUT }, async () => {
    const config = userSet({ perl: { files: { extensions: ['.pm'] }, html: '<p>{path} {revision} {name}: {text}</p>' } });
    const dir = makeRepo();
    const start = commit(dir, 'Old', { 'lib/Old.pm': 'docs\ncode\n' });
    const head = commit(dir, 'New', { 'lib/Old.pm': null, 'lib/New.pm': 'docs\ncode\n' });
    makeReview(dir, 'r', { title: 'Docs', base: start, head: 'main' });
    writeBreakdown(dir, blobAt(dir, head, 'lib/New.pm'), [{ name: 'one', lines: [[2, 2]], doc_lines: [[1, 1]] }, { name: 'code', lines: [[2, 2]] }]);
    await withServer(dir, ['serve', 'r'], async url => {
        const res = await get(url, `api/file?rev=${head}&base=${start}&path=lib/New.pm&old_path=lib/Old.pm`);
        assert.equal(res.status, 200, res.text);
        assert.deepEqual(res.json.docs, { one: `<p>lib/New.pm ${head} one: docs</p>` }, 'the new side, from the perl plugin of the user set');
        assert.deepEqual(res.json.old.docs, { one: `<p>lib/Old.pm ${start} one: docs</p>` }, 'the old side, with its own path and revision');
    }, { XDG_CONFIG_HOME: config });
});

test('a render that passes its timeout gives no docs, and the server logs it', { timeout: TIMEOUT }, async () => {
    const config = userSet({ slow: { files: { extensions: ['.slow'] }, slow: true, timeout: 1 } });
    const dir = makeRepo();
    const head = commit(dir, 'Slow', { 'x.slow': 'docs\n' });
    makeReview(dir, 'r', { title: 'Slow', head: 'main' });
    writeBreakdown(dir, blobAt(dir, head, 'x.slow'), [{ name: 'one', lines: [[1, 1]], doc_lines: [[1, 1]] }]);
    await withServer(dir, ['serve', 'r'], async (url, stderr) => {
        const started = Date.now();
        const f = await fileOf(url, head, 'x.slow');
        assert.equal(f.docs, undefined, 'no docs');
        assert.equal(f.content, 'docs\n', 'the file is served');
        assert.ok(Date.now() - started < 15000, 'stopped at its timeout');
        for (let i = 0; i < 50 && !/x\.slow/.test(stderr()); i++) await new Promise(r => setTimeout(r, 100));
        assert.match(stderr(), /x\.slow/, 'the server log names the file');
    }, { XDG_CONFIG_HOME: config });
});

// Rendered HTML a sanitizer would have work on, and links of every kind.
const DIRTY = '<div class="d"><p onclick="x" style="y">kept <span>text</span> &amp; <em>em</em></p>'
    + '<script>alert(1)</script><style>p{}</style><img src="x" onerror="y"><!-- c -->'
    + '<a href="javascript:alert(1)" title="t">j</a><a href="https://example.com/" target="_top">w</a>'
    + '<a data-ref="Foo::Bar" data-section="Sec" href="https://example.com/" rel="opener">r</a>'
    + '<pre><code class="language-sql" id="i">SELECT 1;</code></pre><code class="language-x onload">c</code></div>';

test('rendered docs are sent as the plugin wrote them', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo();
    const head = commit(dir, 'Dirty', { 'x.dirty': 'docs\n' });
    makeReview(dir, 'r', { title: 'Dirty', head: 'main' });
    writeBreakdown(dir, blobAt(dir, head, 'x.dirty'), [{ name: 'one', lines: [[1, 1]], doc_lines: [[1, 1]] }]);
    const config = userSet({ dirty: { files: { extensions: ['.dirty'] }, html: DIRTY } });
    await withServer(dir, ['serve', 'r'], async url => {
        assert.equal((await fileOf(url, head, 'x.dirty')).docs?.one, DIRTY, 'byte for byte: no backend filters rendered docs');
    }, { XDG_CONFIG_HOME: config });
});
