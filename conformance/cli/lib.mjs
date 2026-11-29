// Shared helpers for the CLI conformance tests: run the review-helper
// dispatcher (bin/review-helper, so REVIEW_HELPER_IMPL picks the backend),
// build scratch git repositories with plain git, write and read a review's
// files (standards/FORMAT.md), and talk to a served review.
// conformance/README.md, "The CLI checks", says how to run them.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DISPATCHER = path.resolve(here, '../../bin/review-helper');

// The time any one check may take, for node:test's per-test timeout.
export const TIMEOUT = 120000;

// The reviewer the checks name through the local access layer.
export const REVIEWER = 'Tess Tester <tess@example.com>';

// Scratch directories and servers still running are cleaned up on exit,
// and on an interrupt.
const scratch = [];
const servers = new Set();
function cleanUp() {
    for (const child of servers) killGroup(child, 'SIGKILL');
    for (const d of scratch) fs.rmSync(d, { recursive: true, force: true });
}
process.on('exit', cleanUp);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { cleanUp(); process.exit(1) });

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rh-cli-')));
scratch.push(ROOT);

export function tempDir() {
    return fs.mkdtempSync(path.join(ROOT, 'd-'));
}

// Git sees only what the checks set: no user or system config, no hooks or
// signing, no repository variables inherited from a caller (a git hook that
// runs the checks, say), and no repository above the scratch root.
const GIT_CONFIG = path.join(ROOT, 'gitconfig');
fs.writeFileSync(GIT_CONFIG, [
    '[user]', '\tname = Conformance', '\temail = conformance@example.com',
    '[commit]', '\tgpgsign = false', '[tag]', '\tgpgsign = false',
    '[core]', '\thooksPath = /dev/null', '[init]', '\tdefaultBranch = main', '',
].join('\n'));

// The user's own configuration (their language plugins) stays out:
// XDG_CONFIG_HOME names an empty directory unless a check sets it.
export const NO_CONFIG = path.join(ROOT, 'config');
fs.mkdirSync(NO_CONFIG);

// What a backend caches (the repository plugins it writes out, say) stays
// in the scratch directory too.
const CACHE = path.join(ROOT, 'cache');
fs.mkdirSync(CACHE);

// The environment every command runs in. Every REVIEW_HELPER_ setting but
// REVIEW_HELPER_IMPL is cleared, so the checks set up their own conditions;
// extra adds to it.
export function env(extra = {}) {
    const e = { ...process.env };
    for (const k of Object.keys(e)) {
        if (k.startsWith('GIT_') || (k.startsWith('REVIEW_HELPER_') && k !== 'REVIEW_HELPER_IMPL')) delete e[k];
    }
    return {
        ...e,
        GIT_CONFIG_GLOBAL: GIT_CONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: ROOT,
        GIT_AUTHOR_NAME: 'Conformance', GIT_AUTHOR_EMAIL: 'conformance@example.com',
        GIT_COMMITTER_NAME: 'Conformance', GIT_COMMITTER_EMAIL: 'conformance@example.com',
        XDG_CONFIG_HOME: NO_CONFIG, XDG_CACHE_HOME: CACHE,
        ...extra,
    };
}

export function git(dir, ...args) {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: env() });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
}

// A repository with one base commit and reviews/ ignored (FORMAT.md, "Where
// reviews live"); returns its directory.
export function makeRepo(files = { 'README': 'Scratch.\n' }) {
    const dir = tempDir();
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.name', 'Conformance');
    git(dir, 'config', 'user.email', 'conformance@example.com');
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '/reviews/\n');
    commit(dir, 'Base', files);
    return dir;
}

// Write (or, for null, delete) files and commit them; returns the revision.
export function commit(dir, message, files) {
    for (const [name, content] of Object.entries(files)) {
        const file = path.join(dir, name);
        if (content === null) fs.rmSync(file);
        else {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, content);
        }
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', message);
    return git(dir, 'rev-parse', 'HEAD');
}

// The blob of a file at a revision.
export const blobAt = (dir, rev, file) => git(dir, 'rev-parse', `${rev}:${file}`);

export function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJson(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

// The directory of review NAME in the repository at dir.
export const reviewDir = (dir, name) => path.join(dir, 'reviews', name);

// Write a review's review.json, as an agent does; returns its directory.
export function makeReview(dir, name, review) {
    const rdir = reviewDir(dir, name);
    writeJson(path.join(rdir, 'review.json'), review);
    return rdir;
}

// Write a breakdown for a blob.
export function writeBreakdown(dir, blob, blocks) {
    writeJson(path.join(dir, 'reviews', 'breakdowns', `${blob}.json`), blocks);
}

// Every record of a kind (notes, discussion) in a review directory, by id.
export function records(rdir, kind) {
    const d = path.join(rdir, kind);
    const out = {};
    if (!fs.existsSync(d)) return out;
    for (const f of fs.readdirSync(d)) {
        if (f.endsWith('.json')) out[f.slice(0, -5)] = readJson(path.join(d, f));
    }
    return out;
}

export const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Run the review-helper command in dir: { status, stdout, stderr }.
export function rh(dir, args, extraEnv = {}) {
    const r = spawnSync('sh', [DISPATCHER, ...args], { cwd: dir, encoding: 'utf8', env: env(extraEnv) });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// Run it and require success; returns stdout.
export function rhOk(dir, args, extraEnv = {}) {
    const r = rh(dir, args, extraEnv);
    if (r.status !== 0) throw new Error(`review-helper ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
    return r.stdout;
}

// Run a command that prints one id; returns it.
export function rhId(dir, args, extraEnv = {}) {
    const out = rhOk(dir, args, extraEnv);
    if (!/^[^\n]+\n$/.test(out)) throw new Error(`review-helper ${args.join(' ')} printed ${JSON.stringify(out)}, not one line`);
    const id = out.trim();
    if (!ID.test(id)) throw new Error(`review-helper ${args.join(' ')} printed ${JSON.stringify(id)}, not an id`);
    return id;
}

// Run a command that must fail as CLI.md, "Conventions", says: a non-zero
// exit, nothing on standard output, and a message on standard error.
export function rhFails(assert, dir, args, what, extraEnv = {}) {
    const r = rh(dir, args, extraEnv);
    assert.notEqual(r.status, 0, `${what}: fails (${args.join(' ')})`);
    assert.equal(r.stdout, '', `${what}: nothing on standard output`);
    assert.notEqual(r.stderr.trim(), '', `${what}: says why on standard error`);
    return r;
}

// Signal a server and everything it started: it runs in a process group of
// its own, so a launcher that does not exec its server is no obstacle.
function killGroup(child, signal) {
    try { process.kill(-child.pid, signal) } catch { /* already gone */ }
}

// Serve a review (args after the dispatcher, as ['serve', REVIEW] or
// [REVIEW]); resolves to { url, stop, stderr } once the first line, the
// URL, is printed. stderr() is what it has printed on standard error so far.
export function serve(dir, args, extraEnv = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn('sh', [DISPATCHER, ...args], { cwd: dir, env: env(extraEnv), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        servers.add(child);
        const gone = new Promise(r => child.once('exit', () => { servers.delete(child); r() }));
        const stop = async () => {
            if (child.exitCode !== null || child.signalCode !== null) return;
            killGroup(child, 'SIGTERM');
            const timer = setTimeout(() => killGroup(child, 'SIGKILL'), 5000);
            await gone;
            clearTimeout(timer);
        };
        let out = '', err = '';
        const timer = setTimeout(() => { stop(); reject(new Error(`serve printed no URL: ${err}`)) }, 30000);
        child.stderr.on('data', d => { err += d });
        child.stdout.on('data', d => {
            out += d;
            const nl = out.indexOf('\n');
            if (nl < 0) return;
            clearTimeout(timer);
            resolve({ url: out.slice(0, nl), stop, stderr: () => err });
        });
        gone.then(() => { clearTimeout(timer); reject(new Error(`serve exited before printing a URL: ${err}`)) });
    });
}

// An HTTP request to a served review, with node:http so any header (Host,
// Origin) can be set, and the route is sent as given, dot segments and all
// (relative to the server's root): { status, headers, body (a Buffer), text,
// json }.
export function request(base, route, { method = 'GET', headers = {}, body } = {}) {
    const url = new URL(base);
    // A browser sends a body with its length, never chunked.
    if (body !== undefined) headers = { 'Content-Length': Buffer.byteLength(body), ...headers };
    const options = {
        method, headers, hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'), port: url.port,
        path: url.pathname.replace(/\/?$/, '/') + route.replace(/^\//, ''),
    };
    return new Promise((resolve, reject) => {
        const req = http.request(options, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                const text = buf.toString('utf8');
                let data;
                try { data = JSON.parse(text) } catch { data = undefined }
                resolve({ status: res.statusCode, headers: res.headers, body: buf, text, json: data });
            });
        });
        req.setTimeout(30000, () => req.destroy(new Error(`${method} ${route} timed out`)));
        req.on('error', reject);
        if (body !== undefined) req.write(body);
        req.end();
    });
}

export const get = (base, route) => request(base, route);

// A POST with a JSON body, as the page sends it.
export function post(base, route, data, headers = {}) {
    return request(base, route, {
        method: 'POST', body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json', ...headers },
    });
}
