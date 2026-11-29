// The repository set (standards/PLUGINS.md, section 7.3): plugins the
// reviewed repository carries, read from the trusted revision; their data
// parts used with no opt-in, their runnable parts only with
// --repo-languages and a matching trust entry; conflicts with installed
// plugins pending until the human chooses; the trust record that
// languages trust and languages choose write; and REVIEW_HELPER_LANGUAGES,
// more directories of the user set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
    TIMEOUT, REVIEWER, rh, rhOk, rhFails, git, makeRepo, commit, blobAt, makeReview, writeBreakdown, tempDir, serve, get,
    readJson, writeJson,
} from './lib.mjs';

const SHIPPED = new URL('../../languages/', import.meta.url).pathname;
const DIR = '.review-helper/languages';

// A plugin's content hash as section 7.3.3 gives it, from its files:
// { path: content } with content a string, or { content, executable }.
function contentHash(files) {
    const h = crypto.createHash('sha256');
    const paths = Object.keys(files).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    for (const p of paths) {
        const f = typeof files[p] === 'string' ? { content: files[p] } : files[p];
        const content = Buffer.from(f.content);
        h.update(`${p}\0${f.executable ? '755' : '644'}\0${content.length}\0`);
        h.update(content);
    }
    return `sha256:${h.digest('hex')}`;
}

// The same over a directory on disk, as for an installed plugin.
function dirFiles(dir, rel = '', out = {}) {
    for (const name of fs.readdirSync(path.join(dir, rel))) {
        const p = rel ? `${rel}/${name}` : name;
        const st = fs.statSync(path.join(dir, p));
        if (st.isDirectory()) dirFiles(dir, p, out);
        else out[p] = { content: fs.readFileSync(path.join(dir, p)), executable: (st.mode & 0o111) !== 0 };
    }
    return out;
}
const shippedHash = name => contentHash(dirFiles(path.join(SHIPPED, name)));

// A render command run by node: each block becomes html.txt with {text}
// filled in.
const RENDER = `import fs from 'node:fs';
if (process.argv[2] === 'check') process.exit(0);
const input = fs.readFileSync(0);
const frames = [];
for (let at = 0; at < input.length;) {
    const nl = input.indexOf(10, at);
    const size = Number(input.subarray(at, nl).toString());
    frames.push(input.subarray(nl + 1, nl + 1 + size).toString());
    at = nl + 1 + size;
}
const template = fs.readFileSync('html.txt', 'utf8');
let out = '';
for (let i = 3; i < frames.length; i += 2) {
    const html = Buffer.from(template.replaceAll('{text}', frames[i]));
    out += 'ok\\n' + html.length + '\\n' + html;
}
process.stdout.write(out);
`;

// The repository plugin rx: claims .rx, with a grammar as JSON (a data
// part), a page module, a render command and breakdown guidance (runnable
// parts).
function rxFiles(html = '<p>base {text}</p>', page = 'export const pageApi = 1; // base\n') {
    return {
        'language.json': JSON.stringify({
            format: 1, name: 'rx', title: 'Rx', highlighter: { grammar: 'grammar.json' }, page: 'page.js', breakdowns: 'breakdowns.md',
            docs: [{ format: 'x', rendered_by: 'backend', examples: null }],
            render: { command: ['node', 'render.mjs'], requires: ['node'] },
        }) + '\n',
        'files.json': JSON.stringify({ extensions: ['.rx'] }) + '\n',
        'grammar.json': '{"name":"Rx"}\n',
        'page.js': page,
        'breakdowns.md': 'Break it down.\n',
        'render.mjs': RENDER,
        'html.txt': html,
    };
}
const inDir = (name, files) => Object.fromEntries(Object.entries(files).map(([f, c]) => [`${DIR}/${name}/${f}`, c]));
const minimal = (name, files, title = name) => ({
    'language.json': JSON.stringify({ format: 1, name, title }) + '\n',
    'files.json': JSON.stringify(files) + '\n',
});

// A repository whose main branch carries rx, and a review of the branch
// topic, which changes rx and adds a plugin of its own; its start is
// main's commit.
function rxRepo() {
    const dir = makeRepo({ 'README': 'Scratch.\n', ...inDir('rx', rxFiles()) });
    const start = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'checkout', '-q', '-b', 'topic');
    const head = commit(dir, 'Topic', {
        'a.rx': 'docs\ncode\n',
        ...inDir('rx', { 'page.js': 'export const pageApi = 1; // topic\n', 'html.txt': '<p>topic {text}</p>' }),
        ...inDir('added', minimal('added', { extensions: ['.added'] })),
    });
    makeReview(dir, 'r', { title: 'Rx', base: 'main', head: 'topic' });
    writeBreakdown(dir, blobAt(dir, head, 'a.rx'), [{ name: 'one', lines: [[2, 2]], doc_lines: [[1, 1]] }]);
    return { dir, start, head, hash: contentHash(rxFiles()) };
}

// The listing as blocks: each plugin's head line to its indented lines.
function blocks(out) {
    const b = {};
    let current;
    for (const line of out.split('\n').filter(Boolean)) {
        if (line.startsWith('  ')) b[current].push(line);
        else b[current = line] = [];
    }
    return b;
}

const AS_REVIEWER = { REVIEW_HELPER_REVIEWER: REVIEWER };

async function withServer(dir, args, env, fn) {
    const server = await serve(dir, args, { ...AS_REVIEWER, ...env });
    try { return await fn(server.url, server.stderr) }
    finally { await server.stop() }
}

async function languagesOf(url) {
    const res = await get(url, 'api/languages');
    assert.equal(res.status, 200, res.text);
    return { byName: Object.fromEntries(res.json.languages.map(l => [l.name, l])), problems: res.json.problems };
}

async function kindOf(url, rev, file) {
    const res = await get(url, `api/file?rev=${rev}&path=${encodeURIComponent(file)}`);
    assert.equal(res.status, 200, res.text);
    return res.json;
}

const trustFile = config => path.join(config, 'review-helper', 'trusted.json');

test('a repository plugin\'s data parts are used with no opt-in; its runnable parts are not', { timeout: TIMEOUT }, async () => {
    const { dir, head, hash } = rxRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };

    const listing = blocks(rhOk(dir, ['languages', 'r'], env));
    assert.deepEqual(listing['rx repository Rx'], ['  claims: .rx', `  hash: ${hash}`, '  trust: untrusted', '  runs: no'], 'rx, read from the review\'s start');
    assert.ok(!Object.keys(listing).some(l => l.startsWith('added ')), 'a plugin the reviewed branch adds is not read');
    assert.ok(!Object.keys(blocks(rhOk(dir, ['languages'], env))).some(l => l.startsWith('rx ')), 'without REVIEW the repository set is not read');

    for (const args of [['serve', 'r'], ['serve', 'r', '--repo-languages']]) {
        await withServer(dir, args, env, async url => {
            const { byName } = await languagesOf(url);
            const rx = byName.rx;
            assert.equal(rx.set, 'repository', `${args}: rx is loaded`);
            assert.equal(rx.data_only, true, `${args}: as data only`);
            assert.deepEqual(rx.files, { extensions: ['.rx'] });
            assert.deepEqual(rx.manifest, { format: 1, name: 'rx', title: 'Rx', highlighter: { grammar: 'grammar.json' }, docs: [{ format: 'x', rendered_by: 'backend', examples: null }] },
                `${args}: its manifest without the fields naming runnable parts`);
            assert.equal(rx.render, null, `${args}: no render command`);
            assert.equal(byName.added, undefined, `${args}: the branch's plugin is not loaded`);
            const file = await kindOf(url, head, 'a.rx');
            assert.equal(file.kind, 'rx', `${args}: its files are its kind`);
            assert.equal(file.docs, undefined, `${args}: its render command does not run`);
            const grammar = await get(url, 'languages/rx/grammar.json');
            assert.equal(grammar.status, 200, `${args}: its JSON grammar is served`);
            assert.equal(grammar.text, '{"name":"Rx"}\n', `${args}: as at the start`);
            assert.equal((await get(url, 'languages/rx/page.js')).status, 404, `${args}: its page module is not`);
        });
    }
    rhFails(assert, dir, ['languages', 'path', 'rx', 'r', '--repo-languages'], 'languages path for an untrusted repository plugin', env);
    assert.ok(!fs.existsSync(trustFile(config)), 'nothing written');
});

test('trusted, with --repo-languages, its runnable parts load from the trusted revision, not the reviewed branch', { timeout: TIMEOUT }, async () => {
    const { dir, head, hash } = rxRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };
    assert.equal(rhOk(dir, ['languages', 'trust', 'rx', '--hash', hash, 'r'], env), `trusted rx ${hash}\n`);

    const record = readJson(trustFile(config));
    assert.equal(record.format, 1);
    assert.equal(record.trusted.length, 1);
    const roots = git(dir, 'rev-list', '--max-parents=0', 'main').split('\n').sort();
    assert.deepEqual(record.trusted[0].repository, roots, 'the repository: its root commits');
    assert.equal(record.trusted[0].plugin, 'rx');
    assert.equal(record.trusted[0].hash, hash);
    assert.ok(Number.isInteger(record.trusted[0].time), 'when');

    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r'], env))['rx repository Rx'], ['  claims: .rx', `  hash: ${hash}`, '  trust: trusted', '  runs: no'], 'trusted, but not run without --repo-languages');
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r', '--repo-languages'], env))['rx repository Rx'], ['  claims: .rx', `  hash: ${hash}`, '  trust: trusted', '  runs: yes'], 'run with it');

    await withServer(dir, ['serve', 'r'], env, async url => {
        assert.equal((await languagesOf(url)).byName.rx.data_only, true, 'trusted, without --repo-languages: data only');
        assert.equal((await get(url, 'languages/rx/page.js')).status, 404);
    });
    await withServer(dir, ['serve', 'r', '--repo-languages'], env, async url => {
        const rx = (await languagesOf(url)).byName.rx;
        assert.equal(rx.data_only, false, 'its runnable parts load');
        assert.equal(rx.manifest.page, 'page.js');
        assert.equal(rx.render, 'available');
        const page = await get(url, 'languages/rx/page.js');
        assert.equal(page.status, 200);
        assert.equal(page.text, 'export const pageApi = 1; // base\n', 'the page module at the trusted revision, not the branch\'s');
        assert.deepEqual((await kindOf(url, head, 'a.rx')).docs, { one: '<p>base docs</p>' }, 'its render command, as at the trusted revision');
    });

    const pdir = rhOk(dir, ['languages', 'path', 'rx', 'r', '--repo-languages'], env).trim();
    assert.ok(path.isAbsolute(pdir), 'languages path: a directory');
    assert.equal(fs.readFileSync(path.join(pdir, 'breakdowns.md'), 'utf8'), 'Break it down.\n', 'its breakdown guidance, for the agent');
    assert.equal(fs.readFileSync(path.join(pdir, 'page.js'), 'utf8'), 'export const pageApi = 1; // base\n', 'the copy at the trusted revision');
    rhFails(assert, dir, ['languages', 'path', 'rx', 'r'], 'languages path without --repo-languages', env);
});

test('a plugin changed at the trusted revision is no longer trusted; --repo-languages-rev names another revision', { timeout: TIMEOUT }, async () => {
    const { dir, hash } = rxRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };
    rhOk(dir, ['languages', 'trust', 'rx', '--hash', hash, 'r'], env);
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'Change rx', inDir('rx', { 'page.js': 'export const pageApi = 1; // changed\n' }));
    const changed = contentHash({ ...rxFiles(), 'page.js': 'export const pageApi = 1; // changed\n' });

    assert.deepEqual(blocks(rhOk(dir, ['languages', '--repo-languages-rev', 'main', '--repo-languages'], env))['rx repository Rx'],
        ['  claims: .rx', `  hash: ${changed}`, '  trust: untrusted', '  runs: no'], 'the changed plugin, untrusted');
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r', '--repo-languages-rev', 'main', '--repo-languages'], env))['rx repository Rx'],
        ['  claims: .rx', `  hash: ${changed}`, '  trust: untrusted', '  runs: no'], 'with a review too');
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r', '--repo-languages'], env))['rx repository Rx'],
        ['  claims: .rx', `  hash: ${hash}`, '  trust: trusted', '  runs: yes'], 'the review\'s start still has the trusted content');
    await withServer(dir, ['serve', 'r', '--repo-languages', '--repo-languages-rev', 'main'], env, async url => {
        assert.equal((await languagesOf(url)).byName.rx.data_only, true, 'serve does not run the changed plugin');
    });

    // A review with no base has no trusted revision.
    makeReview(dir, 'nobase', { title: 'No base', head: 'topic' });
    assert.ok(!Object.keys(blocks(rhOk(dir, ['languages', 'nobase'], env))).some(l => l.startsWith('rx ')), 'no repository set for a review with no base');
});

test('a symbolic link or a submodule in a repository plugin is a load error', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo({
        ...inDir('linky', minimal('linky', { extensions: ['.linky'] })), ...inDir('subby', minimal('subby', { extensions: ['.subby'] })),
        ...inDir('fine', minimal('fine', { extensions: ['.fine'] })),
    });
    fs.symlinkSync('language.json', path.join(dir, DIR, 'linky', 'other.json'));
    commit(dir, 'Link', {});
    // A submodule's entry: a commit, here the repository's own.
    git(dir, 'update-index', '--add', '--cacheinfo', `160000,${git(dir, 'rev-parse', 'HEAD')},${DIR}/subby/vendor`);
    git(dir, 'commit', '-q', '-m', 'Submodule');
    const start = git(dir, 'rev-parse', 'HEAD');
    commit(dir, 'More', { 'x.linky': 'x\n' });
    makeReview(dir, 'r', { title: 'Link', base: start, head: 'main' });
    const listing = blocks(rhOk(dir, ['languages', 'r']));
    const linky = Object.entries(listing).find(([head]) => head.startsWith('linky repository'));
    assert.ok(linky, 'linky is listed');
    assert.ok(linky[1].length > 0 && linky[1].every(l => l.startsWith('  problem: ')), `linky: not loaded, with its problem: ${linky[1]}`);
    assert.match(linky[1].join('\n'), /other\.json/, 'naming the link');
    const subby = Object.entries(listing).find(([head]) => head.startsWith('subby repository'));
    assert.ok(subby && subby[1].length > 0 && subby[1].every(l => l.startsWith('  problem: ')), `subby: not loaded, with its problem: ${subby?.[1]}`);
    assert.match(subby[1].join('\n'), /vendor/, 'naming the submodule');
    assert.deepEqual(listing['fine repository fine'], ['  claims: .fine', `  hash: ${contentHash(minimal('fine', { extensions: ['.fine'] }))}`], 'another plugin loads');
    await withServer(dir, ['serve', 'r'], {}, async (url, stderr) => {
        const { byName, problems } = await languagesOf(url);
        assert.equal(byName.linky, undefined, 'not loaded');
        assert.equal(byName.subby, undefined, 'nor is subby');
        assert.ok(problems.some(p => /linky/.test(p)), 'a problem');
        assert.equal((await kindOf(url, 'main', 'x.linky')).kind, 'text');
        assert.match(stderr(), /linky/, 'serve reports it');
    });
    rhFails(assert, dir, ['languages', 'trust', 'linky', '--hash', 'sha256:00', 'r'], 'trusting a plugin with a load error');
});

// A repository whose main branch carries perl (a shipped plugin's name)
// and shx (claiming .sh, which the shipped shell claims), and a review of
// topic.
function conflictRepo() {
    const perl = minimal('perl', { extensions: ['.pm'] }, 'Repo Perl');
    const shx = minimal('shx', { extensions: ['.sh', '.shx'] }, 'Shx');
    const dir = makeRepo({ 'README': 'Scratch.\n', ...inDir('perl', perl), ...inDir('shx', shx) });
    git(dir, 'checkout', '-q', '-b', 'topic');
    commit(dir, 'Topic', { 'a.sh': 'echo\n', 'a.shx': 'x\n', 'lib/A.pm': '1;\n', 'a.pl': '1;\n' });
    makeReview(dir, 'r', { title: 'Conflicts', base: 'main', head: 'topic' });
    return { dir, perl: contentHash(perl), shx: contentHash(shx) };
}

test('a conflict with installed plugins is pending until chosen; the installed plugins are used meanwhile', { timeout: TIMEOUT }, async () => {
    const { dir, perl, shx } = conflictRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };
    const shell = shippedHash('shell'), shippedPerl = shippedHash('perl');

    const listing = blocks(rhOk(dir, ['languages', 'r'], env));
    assert.deepEqual(listing['perl repository Repo Perl'], [`  hash: ${perl}`, `  against: perl shipped ${shippedPerl} name`, '  choice: pending'], 'perl: pending');
    assert.deepEqual(listing['shx repository Shx'], [`  hash: ${shx}`, `  against: shell shipped ${shell} .sh`, '  choice: pending'], 'shx: pending');
    assert.ok(listing['perl shipped Perl'].includes(`  against: perl repository ${perl} name`), 'the shipped perl shows the other side');
    assert.ok(listing['shell shipped Shell'].includes(`  against: shx repository ${shx} .sh`), 'so does shell');
    assert.match(listing['shell shipped Shell'][0], /^  claims: \.sh /, 'shell keeps .sh');

    await withServer(dir, ['serve', 'r'], env, async (url, stderr) => {
        const { byName, problems } = await languagesOf(url);
        assert.equal(byName.perl.set, 'shipped', 'the installed perl is used');
        assert.equal(byName.shx, undefined, 'shx is not used at all');
        assert.equal((await kindOf(url, 'topic', 'a.sh')).kind, 'shell');
        assert.equal((await kindOf(url, 'topic', 'a.shx')).kind, 'text', 'not even its other claims');
        assert.equal((await kindOf(url, 'topic', 'lib/A.pm')).kind, 'perl');
        assert.ok(problems.some(p => /shx/.test(p)) && problems.some(p => /perl/.test(p)), 'the pending choices are problems');
        assert.match(stderr(), /shx/, 'serve reports the pending choice');
    });
});

test('languages choose records the human\'s answer, which is honored, and asked again when either side changes', { timeout: TIMEOUT }, async () => {
    const { dir, perl, shx } = conflictRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };
    const shell = shippedHash('shell'), shippedPerl = shippedHash('perl');

    assert.equal(rhOk(dir, ['languages', 'choose', 'shx', '--use', 'repository', '--hash', shx, 'r'], env), `chose repository for shx ${shx}\n`);
    assert.equal(rhOk(dir, ['languages', 'choose', 'perl', '--use', 'installed', '--hash', perl, 'r'], env), `chose installed for perl ${perl}\n`);
    const record = readJson(trustFile(config));
    const roots = git(dir, 'rev-list', '--max-parents=0', 'main').split('\n').sort();
    const byPlugin = Object.fromEntries(record.choices.map(c => [c.plugin, c]));
    assert.deepEqual({ ...byPlugin.shx, time: 0 }, { repository: roots, plugin: 'shx', hash: shx, installed: [{ plugin: 'shell', set: 'shipped', hash: shell }], use: 'repository', time: 0 });
    assert.deepEqual({ ...byPlugin.perl, time: 0 }, { repository: roots, plugin: 'perl', hash: perl, installed: [{ plugin: 'perl', set: 'shipped', hash: shippedPerl }], use: 'installed', time: 0 });

    const listing = blocks(rhOk(dir, ['languages', 'r'], env));
    assert.deepEqual(listing['shx repository Shx'], ['  claims: .sh .shx', `  hash: ${shx}`, `  against: shell shipped ${shell} .sh`, '  choice: repository'], 'shx: used');
    assert.ok(!listing['shell shipped Shell'][0].includes(' .sh '), 'shell loses .sh to it');
    assert.deepEqual(listing['perl repository Repo Perl'], [`  hash: ${perl}`, `  against: perl shipped ${shippedPerl} name`, '  choice: installed'], 'perl: not used');
    await withServer(dir, ['serve', 'r'], env, async (url, stderr) => {
        const { byName, problems } = await languagesOf(url);
        assert.equal(byName.shx.set, 'repository');
        assert.equal(byName.perl.set, 'shipped');
        assert.equal((await kindOf(url, 'topic', 'a.sh')).kind, 'shx');
        assert.equal((await kindOf(url, 'topic', 'a.shx')).kind, 'shx');
        assert.ok(!problems.some(p => /pending/.test(p)), `no choice pending: ${problems}`);
    });

    // Asked again: the same choice, recorded again, replaces the entry.
    rhOk(dir, ['languages', 'choose', 'perl', '--use', 'repository', '--hash', perl, 'r'], env);
    assert.equal(readJson(trustFile(config)).choices.filter(c => c.plugin === 'perl').length, 1, 'a choice for the same plugin and hash is replaced');
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r'], env))['perl repository Repo Perl'],
        ['  claims: .pm', '  replaces: perl shipped', `  hash: ${perl}`, `  against: perl shipped ${shippedPerl} name`, '  choice: repository'], 'perl: used, replacing the shipped one');

    // An installed plugin joining the conflict, or the installed side
    // changing: a user plugin claiming .sh takes it from shell, so shx now
    // conflicts with it instead.
    const user = path.join(config, 'review-helper', 'languages', 'mysh');
    writeJson(path.join(user, 'files.json'), { extensions: ['.sh'] });
    writeJson(path.join(user, 'language.json'), { format: 1, name: 'mysh', title: 'My sh' });
    const mysh = contentHash(dirFiles(user));
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r'], env))['shx repository Shx'],
        [`  hash: ${shx}`, `  against: mysh user ${mysh} .sh`, '  choice: pending'], 'shx: pending again');
    rhOk(dir, ['languages', 'choose', 'shx', '--use', 'repository', '--hash', shx, 'r'], env);
    fs.writeFileSync(path.join(user, 'notes.txt'), 'changed\n');
    assert.deepEqual(blocks(rhOk(dir, ['languages', 'r'], env))['shx repository Shx'].at(-1), '  choice: pending', 'pending again when the installed plugin\'s content changes');

    // The repository side changing.
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'Change perl', inDir('perl', { 'notes.txt': 'changed\n' }));
    assert.deepEqual(blocks(rhOk(dir, ['languages', '--repo-languages-rev', 'main'], env))['perl repository Repo Perl'].at(-1), '  choice: pending', 'pending again when the repository plugin changes');
});

test('languages trust and languages choose refuse what does not fit, and write nothing', { timeout: TIMEOUT }, () => {
    const { dir, perl, shx } = conflictRepo();
    const fine = minimal('fine', { extensions: ['.fine'] });
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'Fine', inDir('fine', fine));
    git(dir, 'checkout', '-q', 'topic');
    git(dir, 'merge', '-q', '--no-edit', 'main');
    makeReview(dir, 'nobase', { title: 'No base', head: 'topic' });
    const config = tempDir();
    const before = { format: 1, x_other: { kept: true }, trusted: [{ x_unknown: 1 }] };
    writeJson(trustFile(config), before);
    const bytes = fs.readFileSync(trustFile(config));
    const env = { XDG_CONFIG_HOME: config };
    const fineHash = contentHash(fine);

    for (const [args, what] of [
        [['languages', 'trust', 'shx', '--hash', perl, 'r'], 'another hash'],
        [['languages', 'trust', 'shx', 'r'], 'no --hash'],
        [['languages', 'trust', 'nope', '--hash', shx, 'r'], 'a plugin not in the repository set'],
        [['languages', 'trust', 'shell', '--hash', shippedHash('shell'), 'r'], 'an installed plugin'],
        [['languages', 'trust', 'shx', '--hash', shx, 'nobase'], 'a review with no trusted revision'],
        [['languages', 'trust', 'shx', '--hash', shx], 'no review and no revision'],
        [['languages', 'trust', 'shx', '--hash', shx, 'r', '--use', 'repository'], '--use with trust'],
        [['languages', 'choose', 'shx', '--hash', shx, 'r'], 'no --use'],
        [['languages', 'choose', 'shx', '--use', 'mine', '--hash', shx, 'r'], 'another --use'],
        [['languages', 'choose', 'shx', '--use', 'repository', '--hash', perl, 'r'], 'another hash'],
        [['languages', 'choose', 'fine', '--use', 'repository', '--hash', fineHash, 'r', '--repo-languages-rev', 'main'], 'a plugin in conflict with none'],
        [['languages', 'choose', 'nope', '--use', 'repository', '--hash', shx, 'r'], 'a plugin not in the repository set'],
        [['languages', 'choose', 'shx', '--use', 'repository', '--hash', shx, 'nobase'], 'no trusted revision'],
        [['languages', 'path', 'perl', '--hash', shx], '--hash with path'],
        [['languages', 'r', 'more'], 'more arguments'],
    ]) {
        rhFails(assert, dir, args, what, env);
        assert.deepEqual(fs.readFileSync(trustFile(config)), bytes, `${what}: the record is unchanged`);
    }

    // What it does not know, it keeps.
    rhOk(dir, ['languages', 'trust', 'fine', '--hash', fineHash, '--repo-languages-rev', 'main'], env);
    const after = readJson(trustFile(config));
    assert.deepEqual(after.x_other, { kept: true }, 'a field it does not know');
    assert.deepEqual(after.trusted[0], { x_unknown: 1 }, 'an entry it does not know');
    assert.equal(after.trusted[1].plugin, 'fine');

    // A record that does not parse is not overwritten.
    fs.writeFileSync(trustFile(config), '{ not json');
    rhFails(assert, dir, ['languages', 'trust', 'fine', '--hash', fineHash, '--repo-languages-rev', 'main'], 'a record that does not parse', env);
    assert.equal(fs.readFileSync(trustFile(config), 'utf8'), '{ not json');
});

test('serve --listen beyond loopback warns when runnable repository plugins load', { timeout: TIMEOUT }, async () => {
    const { dir, hash } = rxRepo();
    const config = tempDir();
    const env = { XDG_CONFIG_HOME: config };
    rhOk(dir, ['languages', 'trust', 'rx', '--hash', hash, 'r'], env);
    await withServer(dir, ['serve', 'r', '--repo-languages', '--listen', '0.0.0.0'], env, async (url, stderr) => {
        for (let i = 0; i < 50 && !/rx/.test(stderr()); i++) await new Promise(r => setTimeout(r, 100));
        assert.match(stderr(), /every reviewer/, 'the warning');
        assert.match(stderr(), /rx/, 'naming the plugin');
    });
    await withServer(dir, ['serve', 'r', '--repo-languages'], env, async (url, stderr) => {
        await get(url, 'api/languages');
        assert.doesNotMatch(stderr(), /every reviewer/, 'no warning on loopback');
    });
});

test('REVIEW_HELPER_LANGUAGES lists more directories of the user set', { timeout: TIMEOUT }, () => {
    const config = tempDir();
    const team = tempDir(), more = tempDir();
    const plugin = (root, name, title, files) => {
        writeJson(path.join(root, name, 'files.json'), files);
        writeJson(path.join(root, name, 'language.json'), { format: 1, name, title });
    };
    plugin(team, 'teamlang', 'Team', { extensions: ['.team'] });
    plugin(more, 'perl', 'Team Perl', { extensions: ['.pm'] });
    plugin(path.join(config, 'review-helper', 'languages'), 'twice', 'Twice A', { extensions: ['.tw'] });
    plugin(more, 'twice', 'Twice B', { extensions: ['.tw'] });
    const env = { XDG_CONFIG_HOME: config, REVIEW_HELPER_LANGUAGES: `${team}::${more}:` };
    const listing = blocks(rhOk(tempDir(), ['languages'], env));
    assert.deepEqual(listing['teamlang user Team'], ['  claims: .team'], 'a plugin of a listed directory is in the user set');
    assert.deepEqual(listing['perl user Team Perl'], ['  claims: .pm', '  replaces: perl shipped'], 'replacing a shipped one');
    assert.deepEqual(listing['twice user Twice A'], [`  conflict: also in ${path.join(more, 'twice')}`], 'a name twice in the user set');
    assert.deepEqual(listing['twice user Twice B'], [`  conflict: also in ${path.join(config, 'review-helper', 'languages', 'twice')}`]);
    assert.equal(rhOk(tempDir(), ['languages', 'path', 'teamlang'], env).trim(), path.join(team, 'teamlang'));
});

test('the working tree\'s copy of a repository plugin is never read', { timeout: TIMEOUT }, () => {
    // The working tree's copy of a plugin is never read.
    const { dir, hash } = rxRepo();
    fs.writeFileSync(path.join(dir, DIR, 'rx', 'files.json'), JSON.stringify({ extensions: ['.worktree'] }));
    const listing = blocks(rh(dir, ['languages', 'r']).stdout);
    assert.deepEqual(listing['rx repository Rx'].slice(0, 2), ['  claims: .rx', `  hash: ${hash}`]);
});
