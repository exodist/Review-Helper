// The dispatcher and the commands every implementation shares: version,
// --which, help, skills path, how a review is named, and errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TIMEOUT, rh, rhOk, rhId, rhFails, makeRepo, makeReview, reviewDir, records, tempDir, git } from './lib.mjs';

const COMMANDS = ['note', 'comment', 'unflag', 'check', 'serve', 'skills', 'languages', 'version'];

test('version prints the standard, then the implementation', { timeout: TIMEOUT }, () => {
    const out = rhOk(tempDir(), ['version']);
    assert.match(out, /^standard 2\nimplementation [^ \n]+ [^ \n]+\n$/);
});

test('--which lists the implementations, marks the one it runs, then prints its versions', { timeout: TIMEOUT }, () => {
    const dir = tempDir();
    const lines = rhOk(dir, ['--which']).split('\n');
    const listed = [];
    while (/^[* ] /.test(lines[0])) listed.push(lines.shift());
    const found = listed.map(line => {
        const m = /^([* ]) ([A-Za-z0-9_-]+) (.+)$/.exec(line);
        assert.ok(m, `a listed implementation: ${line}`);
        const [, mark, impl, file] = m;
        assert.equal(path.basename(file), `review-helper-${impl}`);
        assert.ok(fs.statSync(path.resolve(dir, file)).isFile());
        return { mark, impl };
    });
    assert.equal(new Set(found.map(f => f.impl)).size, found.length, 'each implementation once');
    const chosen = found.filter(f => f.mark === '*');
    assert.equal(chosen.length, 1, 'one is marked');
    if (process.env.REVIEW_HELPER_IMPL) assert.equal(chosen[0].impl, process.env.REVIEW_HELPER_IMPL);
    else assert.equal(found[0], chosen[0], 'the first found runs');
    assert.equal(lines.join('\n'), rhOk(dir, ['version']));
});

test('help names every command; help COMMAND and COMMAND --help give its usage and options', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    const all = rh(dir, ['help']);
    assert.equal(all.status, 0, all.stderr);
    for (const c of COMMANDS) assert.match(all.stdout, new RegExp(`\\b${c}\\b`), `help names ${c}`);

    const options = {
        note: ['--flag', '--kind', '--path', '--rev', '--lines', '--sentence', '--detail'],
        comment: ['--body', '--author', '--parent', '--note', '--path', '--rev', '--lines', '--block', '--kind'],
        unflag: ['--reason', '--author'],
    };
    for (const [command, opts] of Object.entries(options)) {
        for (const args of [['help', command], [command, '--help']]) {
            const r = rh(dir, args);
            assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
            assert.match(r.stdout, new RegExp(`\\b${command}\\b`), `${args.join(' ')} gives the usage line`);
            for (const o of opts) assert.ok(r.stdout.includes(o), `${args.join(' ')} names ${o}`);
        }
    }
    for (const command of ['check', 'serve', 'languages', 'version']) {
        const r = rh(dir, [command, '--help']);
        assert.equal(r.status, 0, `${command} --help: ${r.stderr}`);
        assert.match(r.stdout, new RegExp(`\\b${command}\\b`));
    }
});

test('skills path prints the directory of the shipped skills', { timeout: TIMEOUT }, () => {
    const out = rhOk(tempDir(), ['skills', 'path']);
    assert.match(out, /^[^\n]+\n$/);
    const dir = out.trim();
    // Every backend ships the repository's skills/.
    const skills = fs.readdirSync(new URL('../../skills/', import.meta.url)).filter(s => !s.startsWith('.'));
    assert.ok(skills.length > 0);
    for (const skill of skills) assert.ok(fs.existsSync(path.join(dir, skill, 'SKILL.md')), `${skill} is there`);
});

test('a first argument that is no command names a review to serve: an unknown one fails', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    rhFails(assert, dir, ['no-such-review'], 'serving a review that does not exist');
    rhFails(assert, dir, ['serve', 'no-such-review'], 'serve of a review that does not exist');
});

test('a review is named by its name, from any worktree, or by the path of its directory', { timeout: TIMEOUT }, () => {
    const dir = makeRepo();
    const rdir = makeReview(dir, 'mine', { title: 'Mine', head: 'main' });

    const byName = rhId(dir, ['note', 'mine', '--sentence', 'By name.']);
    fs.mkdirSync(path.join(dir, 'sub'));
    const fromSub = rhId(path.join(dir, 'sub'), ['note', 'mine', '--sentence', 'From a subdirectory.']);

    const other = path.join(tempDir(), 'other');
    git(dir, 'worktree', 'add', '-q', '-b', 'other', other);
    const fromWorktree = rhId(other, ['note', 'mine', '--sentence', 'From a linked worktree.']);
    assert.ok(!fs.existsSync(path.join(other, 'reviews')), 'reviews live in the main worktree');

    const byPath = rhId(dir, ['note', rdir, '--sentence', 'By path.']);
    const byRelative = rhId(dir, ['note', path.join('reviews', 'mine'), '--sentence', 'By a relative path.']);

    const notes = records(rdir, 'notes');
    for (const [id, sentence] of [[byName, 'By name.'], [fromSub, 'From a subdirectory.'], [fromWorktree, 'From a linked worktree.'],
        [byPath, 'By path.'], [byRelative, 'By a relative path.']]) {
        assert.equal(notes[id]?.sentence, sentence, `${sentence} is in the review`);
    }
    assert.equal(Object.keys(notes).length, 5);
});

test('commands fail outside a repository, and for a review that does not exist', { timeout: TIMEOUT }, () => {
    const outside = tempDir();
    assert.throws(() => git(outside, 'rev-parse', '--git-dir'), 'the scratch directory is in no repository');
    rhFails(assert, outside, ['note', 'mine', '--sentence', 'x'], 'note outside a repository');
    rhFails(assert, outside, ['check', 'mine'], 'check outside a repository');

    const dir = makeRepo();
    for (const args of [['note', 'missing', '--sentence', 'x'], ['comment', 'missing', '--body', 'x'], ['check', 'missing'],
        ['unflag', 'missing', 'some-id', '--reason', 'x']]) {
        rhFails(assert, dir, args, `${args[0]} of a review that does not exist`);
    }
    assert.ok(!fs.existsSync(reviewDir(dir, 'missing')), 'no review was made');
});
