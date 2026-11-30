// Language plugins (standards/PLUGINS.md): the shipped set, the user set
// overriding it, conflicts and load errors as review-helper languages and
// GET /api/languages report them, a file's kind in GET /api/tree and
// GET /api/file, and GET /languages/NAME/FILE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, REVIEWER, rhOk, rhFails, makeRepo, makeReview, tempDir, serve, get, writeJson } from './lib.mjs';

// The shipped set every backend carries: languages/ at the top of the
// repository.
const SHIPPED = new URL('../../languages/', import.meta.url).pathname;
const shippedNames = fs.readdirSync(SHIPPED).filter(n => !n.startsWith('.')).sort();
const readShipped = (name, file) => JSON.parse(fs.readFileSync(path.join(SHIPPED, name, file), 'utf8'));

// A claim as the listing writes it: an interpreter as #!name.
function claimsOf(files) {
    return [...(files.extensions ?? []), ...(files.names ?? []), ...(files.interpreters ?? []).map(i => `#!${i}`)];
}

// A user set: XDG_CONFIG_HOME holding review-helper/languages/<name>/ for
// each plugin given as { files, manifest, extra: { file: content } }.
function userSet(plugins) {
    const config = tempDir();
    for (const [name, p] of Object.entries(plugins)) {
        const dir = path.join(config, 'review-helper', 'languages', name);
        fs.mkdirSync(dir, { recursive: true });
        if (p.files !== undefined) writeJson(path.join(dir, 'files.json'), p.files);
        if (p.manifest !== undefined) writeJson(path.join(dir, 'language.json'), p.manifest);
        for (const [file, content] of Object.entries(p.extra ?? {})) {
            fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
            fs.writeFileSync(path.join(dir, file), content);
        }
    }
    return config;
}

const manifest = (name, title, more = {}) => ({ format: 1, name, title, ...more });

// The user set the checks below share: perl replacing the shipped one
// whole; tool taking shell's .sh and claiming a name and an interpreter,
// with a page module and a grammar; dts claiming a longer extension than
// typescript's; one and two both claiming .zz; a plugin of another format;
// one whose dependency is not loaded.
const USER = {
    perl: { files: { extensions: ['.pm'] }, manifest: manifest('perl', 'My Perl') },
    tool: {
        files: { extensions: ['.sh'], names: ['Toolfile'], interpreters: ['tool'] },
        manifest: manifest('tool', 'Tool', { page: 'js/page.js', highlighter: { grammar: 'grammar.json' } }),
        extra: { 'js/page.js': 'export const pageApi = 1;\n', 'grammar.json': '{}\n', 'notes.txt': 'not served\n' },
    },
    dts: { files: { extensions: ['.d.ts'] }, manifest: manifest('dts', 'Declarations') },
    one: { files: { extensions: ['.zz', '.one'] }, manifest: manifest('one', 'One') },
    two: { files: { extensions: ['.ZZ'] }, manifest: manifest('two', 'Two') },
    later: { files: { extensions: ['.later'] }, manifest: manifest('later', 'Later', { format: 99 }) },
    needy: { files: { extensions: ['.needy'] }, manifest: manifest('needy', 'Needy', { depends: ['no-such-plugin'] }) },
};

test('languages lists the shipped set: each plugin, its title and its claims, with no conflicts', { timeout: TIMEOUT }, () => {
    const want = shippedNames.map(name => {
        const claims = claimsOf(readShipped(name, 'files.json'));
        return `${name} shipped ${readShipped(name, 'language.json').title}\n` + (claims.length ? `  claims: ${claims.join(' ')}\n` : '');
    }).join('');
    assert.equal(rhOk(tempDir(), ['languages']), want);
});

test('languages path prints a loaded plugin\'s directory; an unknown name or other arguments fail', { timeout: TIMEOUT }, () => {
    const dir = tempDir();
    for (const name of ['perl', 'css']) {
        const out = rhOk(dir, ['languages', 'path', name]);
        assert.match(out, /^[^\n]+\n$/);
        const pdir = out.trim();
        assert.ok(path.isAbsolute(pdir), `${name}: an absolute path`);
        for (const file of ['files.json', 'language.json']) {
            assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pdir, file), 'utf8')), readShipped(name, file), `${name}: its ${file}`);
        }
    }
    // The agent-facing parts (PLUGINS.md, section 6.7) are there for the
    // agent to read and copy.
    const perl = rhOk(dir, ['languages', 'path', 'perl']).trim();
    for (const file of ['drafter', 'breakdowns.md']) {
        assert.equal(fs.readFileSync(path.join(perl, file), 'utf8'), fs.readFileSync(path.join(SHIPPED, 'perl', file), 'utf8'), `perl: its ${file}`);
    }
    rhFails(assert, dir, ['languages', 'path', 'no-such-plugin'], 'a name no loaded plugin has');
    rhFails(assert, dir, ['languages', 'path'], 'path without a name');
    rhFails(assert, dir, ['languages', 'path', 'perl', 'more'], 'path with more arguments');

    const config = userSet({ perl: USER.perl });
    assert.equal(rhOk(dir, ['languages', 'path', 'perl'], { XDG_CONFIG_HOME: config }).trim(),
        path.join(config, 'review-helper', 'languages', 'perl'), 'a user plugin\'s own directory');
});

test('a user plugin replaces a shipped one whole and takes a shipped claim; conflicts and load errors are reported', { timeout: TIMEOUT }, () => {
    const config = userSet(USER);
    const out = rhOk(tempDir(), ['languages'], { XDG_CONFIG_HOME: config });
    const blocks = {};
    let current;
    for (const line of out.split('\n').filter(Boolean)) {
        if (line.startsWith('  ')) blocks[current].push(line);
        else blocks[current = line] = [];
    }
    assert.deepEqual(blocks['perl user My Perl'], ['  claims: .pm', '  replaces: perl shipped'], 'the user perl');
    assert.deepEqual(blocks['perl shipped Perl'], [], 'the shipped perl, replaced, keeps no claim');
    assert.deepEqual(blocks['tool user Tool'], ['  claims: .sh Toolfile #!tool'], 'tool');
    const shell = claimsOf(readShipped('shell', 'files.json')).filter(c => c !== '.sh');
    assert.deepEqual(blocks['shell shipped Shell'], [`  claims: ${shell.join(' ')}`], 'shell loses only .sh');
    assert.deepEqual(blocks['one user One'], ['  claims: .one', '  conflict: .zz also claimed by two'], 'one');
    assert.deepEqual(blocks['two user Two'], ['  conflict: .ZZ also claimed by one'], 'two');
    for (const name of ['later', 'needy']) {
        const block = Object.entries(blocks).find(([head]) => head.startsWith(`${name} user`));
        assert.ok(block, `${name} is listed`);
        assert.equal(block[1].length, 1, `${name}: one line`);
        assert.match(block[1][0], /^  problem: \S/, `${name}: not loaded, with its problem`);
    }
    for (const name of shippedNames.filter(n => n !== 'perl')) {
        assert.ok(blocks[`${name} shipped ${readShipped(name, 'language.json').title}`], `${name} is still listed`);
    }
});

// The kinds of these files, with the shipped set alone, and with the user
// set above.
const FILES = {
    'lib/Foo.pm': 'package Foo;\n1;\n',
    'lib/a.js': '#!/bin/sh\n',
    'Makefile': 'all:\n',
    'conf.YAML': 'a: 1\n',
    'types/a.d.ts': 'export {};\n',
    'bin/run': '#!/usr/bin/env perl\nprint 1;\n',
    'bin/env-s': '#!/usr/bin/env -S FOO=1 perl -w\n',
    'bin/versioned': '#!/usr/bin/python3.12\n',
    'bin/tool': '#!/usr/bin/tool\n',
    'bin/awk': '#!/usr/bin/awk -f\n',
    'bin/blob': '#!/bin/sh\n\u0000binary',
    'bin/setup.sh': 'echo\n',
    'Toolfile': 'x\n',
    'logo.png': 'not really a picture',
    'a.svg': '<svg/>\n',
    'a.zz': 'zz\n',
    'README': 'Scratch.\n',
};
const SHIPPED_KINDS = {
    'lib/Foo.pm': 'perl', 'lib/a.js': 'javascript', 'Makefile': 'makefile', 'conf.YAML': 'yaml',
    'types/a.d.ts': 'typescript', 'bin/run': 'perl', 'bin/env-s': 'perl', 'bin/versioned': 'python',
    'bin/tool': 'text', 'bin/awk': 'text', 'bin/blob': 'text', 'bin/setup.sh': 'shell', 'Toolfile': 'text',
    'logo.png': 'image', 'a.svg': 'text', 'a.zz': 'text', 'README': 'text',
};
const USER_KINDS = {
    ...SHIPPED_KINDS,
    'types/a.d.ts': 'dts', 'bin/run': 'text', 'bin/env-s': 'text', 'bin/tool': 'tool', 'bin/setup.sh': 'tool', 'Toolfile': 'tool',
};

async function kinds(env) {
    const dir = makeRepo(FILES);
    makeReview(dir, 'r', { title: 'Kinds', head: 'main' });
    const server = await serve(dir, ['serve', 'r'], { REVIEW_HELPER_REVIEWER: REVIEWER, ...env });
    try {
        const tree = await get(server.url, 'api/tree?rev=main');
        assert.equal(tree.status, 200, tree.text);
        const byTree = Object.fromEntries(tree.json.files.map(f => [f.path, f.kind]));
        const byFile = {};
        for (const p of Object.keys(FILES)) {
            const file = await get(server.url, `api/file?rev=main&path=${encodeURIComponent(p)}`);
            assert.equal(file.status, 200, file.text);
            byFile[p] = file.json.kind;
        }
        return { byTree, byFile, server };
    }
    catch (e) {
        await server.stop();
        throw e;
    }
}

test('a file\'s kind, in GET /api/tree and GET /api/file: by name, extension, #! line, else text', { timeout: TIMEOUT }, async () => {
    const { byTree, byFile, server } = await kinds({});
    await server.stop();
    assert.deepEqual(byTree, SHIPPED_KINDS, 'GET /api/tree');
    assert.deepEqual(byFile, SHIPPED_KINDS, 'GET /api/file');
});

test('a file\'s kind with a user set: its plugins claim names, extensions and interpreters; serve reports its problems', { timeout: TIMEOUT }, async () => {
    const { byTree, byFile, server } = await kinds({ XDG_CONFIG_HOME: userSet(USER) });
    const stderr = server.stderr();
    await server.stop();
    assert.deepEqual(byTree, USER_KINDS, 'GET /api/tree');
    assert.deepEqual(byFile, USER_KINDS, 'GET /api/file');
    assert.match(stderr, /\.zz/i, 'the conflict on standard error');
    assert.match(stderr, /later/, 'a load error on standard error');
});

test('GET /api/languages: the loaded plugins, their kept claims and manifests, and the problems', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo();
    makeReview(dir, 'r', { title: 'Languages', head: 'main' });
    for (const [env, users] of [[{}, {}], [{ XDG_CONFIG_HOME: userSet(USER) }, USER]]) {
        const server = await serve(dir, ['serve', 'r'], { REVIEW_HELPER_REVIEWER: REVIEWER, ...env });
        try {
            const res = await get(server.url, 'api/languages');
            assert.equal(res.status, 200, res.text);
            assert.match(res.headers['content-type'], /^application\/json; charset=utf-8$/);
            const { format, languages, problems } = res.json;
            assert.equal(format, 1);
            assert.ok(Array.isArray(problems) && problems.every(p => typeof p === 'string'));
            const names = languages.map(l => l.name);
            assert.deepEqual(names, [...names].sort(), 'sorted by name');
            for (const l of languages) {
                assert.deepEqual(Object.keys(l).sort(), ['data_only', 'files', 'manifest', 'name', 'render', 'set']);
                assert.equal(l.data_only, false);
                if (l.manifest.render) assert.ok(['available', 'unavailable'].includes(l.render), `${l.name}: whether its render command can run`);
                else assert.equal(l.render, null, `${l.name}: no render command`);
                const users_ = users[l.name];
                assert.equal(l.set, users_ ? 'user' : 'shipped', `${l.name}: its set`);
                assert.deepEqual(l.manifest, users_ ? users_.manifest : readShipped(l.name, 'language.json'), `${l.name}: its manifest`);
            }
            const byName = Object.fromEntries(languages.map(l => [l.name, l]));
            if (users === USER) {
                assert.deepEqual(names.filter(n => USER[n]), ['dts', 'one', 'perl', 'tool', 'two'], 'the user plugins loaded');
                assert.deepEqual(byName.perl.files, { extensions: ['.pm'] });
                assert.deepEqual(byName.one.files, { extensions: ['.one'] }, 'a claim shared in a set is dropped');
                assert.deepEqual(byName.two.files, {});
                assert.ok(!byName.shell.files.extensions.includes('.sh'), 'a user plugin takes a shipped claim');
                assert.ok(problems.some(p => /\.zz/i.test(p)), 'the conflict is a problem');
                assert.ok(problems.some(p => /later/.test(p)) && problems.some(p => /needy/.test(p)), 'so are the load errors');
            }
            else {
                assert.deepEqual(names, shippedNames, 'every shipped plugin');
                for (const l of languages) assert.deepEqual(l.files, readShipped(l.name, 'files.json'), `${l.name}: its claims`);
                const unavailable = languages.filter(l => l.render === 'unavailable').length;
                assert.equal(problems.length, unavailable, `the shipped set has no problems but a render command that cannot run here: ${problems}`);
            }
        }
        finally {
            await server.stop();
        }
    }
});

// A user plugin whose grammar is a module.
const GJS = {
    files: { extensions: ['.gjs'] },
    manifest: manifest('gjs', 'Grammar module', { highlighter: { grammar: 'grammar.js' } }),
    extra: { 'grammar.js': 'export default function () { return { name: "G" } }\n' },
};

test('GET /languages/NAME/FILE: a loaded plugin\'s page module or grammar, and nothing else', { timeout: TIMEOUT }, async () => {
    const dir = makeRepo();
    makeReview(dir, 'r', { title: 'Languages', head: 'main' });
    const server = await serve(dir, ['serve', 'r'], { REVIEW_HELPER_REVIEWER: REVIEWER, XDG_CONFIG_HOME: userSet({ ...USER, gjs: GJS }) });
    try {
        // The shipped page modules (TypeScript's imports JavaScript's by
        // this route), as written, as JavaScript.
        for (const name of shippedNames) {
            const page = readShipped(name, 'language.json').page;
            if (!page || name === 'perl') continue;
            const res = await get(server.url, `languages/${name}/${page}`);
            assert.equal(res.status, 200, `${name}: ${page}`);
            assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8', `${name}: ${page}`);
            assert.equal(res.text, fs.readFileSync(path.join(SHIPPED, name, page), 'utf8'), `${name}: ${page} as written`);
        }
        const gjs = await get(server.url, 'languages/gjs/grammar.js');
        assert.equal(gjs.status, 200);
        assert.equal(gjs.headers['content-type'], 'text/javascript; charset=utf-8', 'a grammar module is JavaScript');
        assert.equal(gjs.text, GJS.extra['grammar.js']);
        const page = await get(server.url, 'languages/tool/js/page.js');
        assert.equal(page.status, 200);
        assert.equal(page.headers['content-type'], 'text/javascript; charset=utf-8');
        assert.equal(page.text, USER.tool.extra['js/page.js']);
        const grammar = await get(server.url, 'languages/tool/grammar.json');
        assert.equal(grammar.status, 200);
        assert.equal(grammar.headers['content-type'], 'application/json; charset=utf-8');
        for (const route of [
            'languages/tool/notes.txt', 'languages/tool/language.json', 'languages/tool/files.json',
            'languages/tool/js/../js/page.js', 'languages/tool/%2e%2e/tool/js/page.js', 'languages/tool/js/',
            'languages/no-such-plugin/js/page.js', 'languages/later/js/page.js', 'languages/perl/language.json',
            'languages/javascript/breakdowns.md', 'languages/markdown/files.json',
        ]) {
            assert.equal((await get(server.url, route)).status, 404, route);
        }
    }
    finally {
        await server.stop();
    }
});
