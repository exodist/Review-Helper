#!/usr/bin/env node
// Drive the page in headless Chrome against a running server of any backend,
// serving the fixture review (fixtures.mjs), and check its interactions.
// Prints TAP; exits non-zero when a check fails. conformance/README.md, "The
// page drive", says how to run it.
//
// Usage: node conformance/page-drive.mjs URL [screenshot-dir]
//
// URL is the one the server printed. CHROME names the browser binary
// (default google-chrome-stable). REVIEW_HELPER_E2E_TIMEOUT is the seconds
// the whole run may take before it fails itself (default 180).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TITLE, REVIEWER, AGENT, COMMITS, NOTE, COMMENT, GUIDE, DIRTY_FILE, DIRTY_BLOCK } from './fixtures.mjs';

const [url, shots = null] = process.argv.slice(2);
if (!url) {
    console.error('Usage: node conformance/page-drive.mjs URL [screenshot-dir]');
    process.exit(2);
}
const base = new URL('/', url).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'page-drive-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failed = 0;
let count = 0;
function check(name, ok, info) {
    count++;
    if (!ok) failed++;
    console.log(`${ok ? 'ok' : 'not ok'} ${count} - ${name}${ok || info === undefined ? '' : ' # ' + JSON.stringify(info)}`);
    return ok;
}

// A check that cannot run here, and why.
function skip(name, reason) {
    count++;
    console.log(`ok ${count} - ${name} # SKIP ${reason}`);
}

// ---- Chrome over the DevTools protocol ----

// Port 0: Chrome picks a free port and writes it to DevToolsActivePort.
const chrome = spawn(process.env.CHROME || 'google-chrome-stable', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${tmp}`, '--window-size=1400,900', 'about:blank',
], { stdio: 'ignore' });
const chromeExit = new Promise(r => chrome.once('exit', r));

async function finish(code) {
    chrome.kill();
    await Promise.race([chromeExit, sleep(3000)]);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(code);
}

const limit = Number(process.env.REVIEW_HELPER_E2E_TIMEOUT) || 180;
setTimeout(() => {
    console.log(`not ok ${++count} - driver finished in time # ${limit}s`);
    console.log(`1..${count}`);
    finish(1);
}, limit * 1000).unref();
// A line every ten seconds, so whoever reads the output sees the run is
// alive even while one step hangs.
setInterval(() => console.log('# alive'), 10000).unref();
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => finish(1));
// Whoever reads the output gone, the next write fails; clean up then too.
process.stdout.on('error', () => finish(1));

let ws;
let port;
let seq = 0;
const waiting = new Map();
const errors = [];
const dialogs = [];

function send(method, params = {}) {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => waiting.set(id, m => (m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result))));
}

async function connect() {
    for (let i = 0; i < 100 && !port; i++) {
        await sleep(100);
        try { port = fs.readFileSync(path.join(tmp, 'DevToolsActivePort'), 'utf8').split('\n')[0] }
        catch { /* not written yet */ }
    }
    if (!port) throw new Error('Chrome did not start');
    let targets;
    for (let i = 0; i < 50 && !targets?.some(t => t.type === 'page'); i++) {
        targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => null);
        if (!targets) await sleep(100);
    }
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    ws.addEventListener('message', ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id && waiting.has(msg.id)) {
            waiting.get(msg.id)(msg);
            waiting.delete(msg.id);
            return;
        }
        if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '));
        if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/favicon/.test(msg.params.entry.url || '')) errors.push(msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
        if (msg.method === 'Page.javascriptDialogOpening') {
            dialogs.push(msg.params.message);
            send('Page.handleJavaScriptDialog', { accept: true });
        }
    });
}

async function js(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expr}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
}

async function waitFor(expr, ms = 3000) {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) {
        if (await js(expr).catch(() => false)) return true;
    }
    return false;
}

async function shot(name) {
    if (!shots) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(data, 'base64'));
}

// ---- the page ----

const S = JSON.stringify;
const q = sel => `document.querySelector(${S(sel)})`;
const qa = sel => `[...document.querySelectorAll(${S(sel)})]`;
// The first element matching sel whose text, trimmed, is text.
const byText = (sel, text) => `${qa(sel)}.find(e => e.textContent.trim() === ${S(text)})`;
const click = sel => js(`${q(sel)}.click()`);
const clickText = (sel, text) => js(`${byText(sel, text)}.click()`);
const param = k => js(`new URLSearchParams(location.hash.slice(1)).get(${S(k)})`);
const hash = () => js('location.hash');
const text = sel => js(`${q(sel)}?.textContent.trim() ?? null`);
const reviewData = () => js(`fetch('api/review').then(r => r.json())`);
// A key pressed as a person would, on whatever has the focus.
async function pressKey(key, code = key, keyCode = { Escape: 27 }[key]) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
}

// The page drawn: the tree, and the view with something in it.
const drawn = `!!document.querySelector('#tree .node.root') && document.querySelector('#view').children.length > 0`;

// A fresh document each time: navigating to a URL that differs only in its
// fragment would not reload the page.
async function load(h = '') {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: base + h });
    return waitFor(drawn, 5000);
}

// The names of a tree list's entries, as shown (a directory with its '/').
const entries = ul => js(`[...${ul}.children].map(li => li.querySelector(':scope > .node').firstChild.textContent)`);
const rootList = `document.querySelector('#tree > ul.tree-list')`;
// The list of a directory's entries, by its path's last name.
const dirList = name => `${qa('#tree button.node.dir')}.find(b => b.firstChild.textContent === ${S(name + '/')}).parentElement.querySelector(':scope > ul')`;
const dirBtn = name => `${qa('#tree button.node.dir')}.find(b => b.firstChild.textContent === ${S(name + '/')})`;
// A file's button in the tree, by its path.
const fileBtn = p => `${qa('#tree a.node.file')}.find(b => b.title === ${S(p)} || b.title.endsWith(${S(' → ' + p)}))`;
const blockBtn = name => `${qa('#tree a.node.block')}.find(b => b.firstChild.textContent === ${S(name)})`;
const shownPath = `document.querySelector('#view .file-head h2.path')?.title`;

async function openFile(p) {
    await js(`${fileBtn(p)}.click()`);
    return waitFor(`${shownPath} === ${S(p)}`);
}

// A switch's active button's label.
const active = sel => text(`${sel} button.active`);
// A block's region (its code, or a docs section of its own), its docs pane
// and the pane's bar, by block name.
const region = name => `#view .region[data-block="${name}"]`;
const pane = name => `#view .docs-pane[data-docs="${name}"]`;
const bar = name => `${pane(name)} > .docs-bar`;
// Whether an element shows.
const shows = sel => js(`(e => !!e && e.getClientRects().length > 0)(${q(sel)})`);
// Click a docs bar's switch button by label.
const docSwitch = (name, label) => js(`${byText(`${bar(name)} .doc-modes button`, label)}.click()`);
// The rows of the view at a new-side line.
const rowAt = n => `#view tr[data-new="${n}"]`;
// A thread, by the first line of the comment starting it.
const threadOf = body => `${qa('#view .thread-one')}.find(t => t.querySelector(':scope > .thread-bar .first-line')?.textContent === ${S(body)})`;

// Type into the open comment box (sel finds the box) and press a button of
// it, in one step: a redraw may replace the box between two.
async function writeIn(boxSel, body, button = 'Comment') {
    await waitFor(`!!${q(boxSel)}`);
    await js(`(b => {
        const t = b.querySelector('textarea');
        t.value = ${S(body)};
        t.dispatchEvent(new Event('input', { bubbles: true }));
        [...b.querySelectorAll('button')].find(x => x.textContent === ${S(button)}).click();
    })(${q(boxSel)})`);
}

// The pages (tabs) Chrome has open.
const pages = () => fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).then(t => t.filter(x => x.type === 'page').length);

// Dispatch a click on the element el (an expression) with init's buttons
// and keys; whether the page prevented it, and whether the page stayed
// where it was. The default is prevented after the page's handlers, at
// the window, so no new tab opens.
const clickWith = (target, init) => js(`new Promise(r => {
    const before = location.href;
    window.addEventListener('click', e => { r([e.defaultPrevented, location.href === before]); e.preventDefault() }, { once: true });
    ${target}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, ...${S(init)} }));
})`);
const OTHER_CLICKS = [['the middle button', { button: 1 }], ['Ctrl', { button: 0, ctrlKey: true }], ['Cmd', { button: 0, metaKey: true }], ['Shift', { button: 0, shiftKey: true }]];

// Each click but a plain one on a link is left to the browser.
async function otherClicks(what, target) {
    const at = await hash();
    const out = [];
    for (const [, init] of OTHER_CLICKS) out.push(await clickWith(target, init));
    await sleep(100);
    check(`a middle, Ctrl, Cmd or Shift click on ${what} is left to the browser`, out.every(([prevented, stayed]) => !prevented && stayed) && await hash() === at, [out, at, await hash()]);
}

// The discussion record added with this body.
const commentWith = body => `fetch('api/review').then(r => r.json()).then(r => r.discussion.find(c => c.body === ${S(body)}) ?? null)`;

// ---- the checks ----

async function header() {
    check('the title shows', await text('#title') === TITLE && (await js('document.title')).startsWith(TITLE));
    check('whose review shows', await js(`!${q('#identity')}.hidden && ${q('#identity')}.textContent.length > 0`));
    check('Play guide shows', await js(`!${q('#guide_play')}.hidden`));
    check('Walk new counts the unseen flags', await text('#walk_new') === '⚑ Walk new (2)', await text('#walk_new'));
    check('Walk all counts every flag', await text('#walk_all') === 'Walk all (3)', await text('#walk_all'));
    const opts = await js(`[...${q('#commit_pick')}.options].map(o => o.textContent)`);
    check('the commits picker lists all, each commit and a range', S(opts) === S(['All 2 commits', `1. ${COMMITS[0]}`, `2. ${COMMITS[1]}`, 'A range…']), opts);
    check('every commit is picked at first', await js(`${q('#commit_pick')}.value`) === 'all');
    check('delta mode at first', await active('#mode_toggle') === 'Delta');
    check('A-Z order at first', await active('#order_toggle') === 'A–Z');
    check('unified diffs at first', await active('#layout_toggle') === 'Unified');
}

async function summary() {
    check('the summary is the current tree node', await js(`${q('#tree .node.root')}.classList.contains('current')`));
    check('the summary lists the commits', await text('#view .overview h2') === '2 commits'
        && S(await js(`${qa('#view .overview ol.commits .subject')}.map(e => e.textContent)`)) === S(COMMITS));
    const flagHeads = await js(`${qa('#view section.flags h3')}.map(h => h.textContent)`);
    check('flags listed red then yellow, with counts', flagHeads.length === 2 && /Red flags.*\(1\)/.test(flagHeads[0]) && /Yellow flags.*\(2\)/.test(flagHeads[1]), flagHeads);
    check('unseen flags marked in the summary', await js(`${qa('#view section.flags li.unseen')}.length`) === 2
        && await js(`${qa('#view section.flags li.seen')}.length`) === 1);

    const t = threadOf(COMMENT.review.body);
    check('the review\'s discussion shows its thread, open, with the reply',
        await js(`(t => !!t && t.querySelector('.thread-bar').getAttribute('aria-expanded') === 'true' && t.querySelector('.count').textContent === '2 comments' && t.textContent.includes(${S(COMMENT.reviewReply.body)}))(${t})`));
    check('archived threads are hidden', !(await js(`!!${threadOf(COMMENT.reviewOld.body)}`)));
    const toggle = '#view section.discussion .archived-toggle';
    check('Archived (N) beside Discussion counts the review\'s archived threads', await text(toggle) === 'Archived (2)', await text(toggle));
    await click(toggle);
    check('Archived (N) shows them, dimmed, with restore',
        await waitFor(`(t => !!t && t.classList.contains('archived') && [...t.querySelectorAll('.thread-bar button')].some(b => b.textContent === 'restore'))(${threadOf(COMMENT.reviewOld.body)})`)
        && await js(`${q(toggle)}.getAttribute('aria-pressed')`) === 'true');
    check('an archived thread on a resolved flag shows in the journal', await js(`!!${threadOf(COMMENT.size.body)}`));
    await shot('summary-archived');
    await click(toggle);
    check('Archived (N) hides them again', await waitFor(`!${threadOf(COMMENT.reviewOld.body)}`));

    const journal = await js(`${qa('#view section.journal details')}.map(d => d.querySelector('summary').textContent)`);
    check('the journal lists the entries', [NOTE.size, NOTE.newpm, NOTE.suite].every(n => journal.includes(n.sentence)), journal);
    check('an unflagged flag shows in the journal as resolved, with its reason',
        await js(`${qa('#view section.journal details')}.find(d => d.querySelector('summary').textContent === ${S(NOTE.size.sentence)}).textContent.includes(${S('Was a yellow flag, resolved: ' + NOTE.size.reason)})`));
    check('comments on code are listed', await js(`${q('#view .code-comments')}?.textContent.includes(${S(COMMENT.line.body)})`));
}

async function tree() {
    check('the tree shows the review\'s files at first', await active('#scope_toggle') === 'Review'
        && S(await entries(rootList)) === S(['data.bin', 'docs/', 'gone.txt', 'js/', 'lib/', 'README.md'])
        && S(await entries(dirList('lib'))) === S(['Basket.pm', 'Foo.pm', 'New.pm']), [await entries(rootList), await entries(dirList('lib'))]);
    await clickText('#scope_toggle button', 'All repo');
    check('All repo shows every file', await waitFor(`!!${dirBtn('t')}`) && await active('#scope_toggle') === 'All repo');
    check('the tree lists files and directories A-Z', S(await entries(rootList)) === S(['data.bin', 'docs/', 'gone.txt', 'js/', 'lib/', 'README.md', 't/', 'ts/']), await entries(rootList));
    check('a file sits just above the directory of its name', S(await entries(dirList('lib'))) === S(['Basket.pm', 'Foo.pm', 'Foo/', 'New.pm', 'Util.pm']), await entries(dirList('lib')));
    check('a directory holding a change starts open', await js(`${dirBtn('lib')}.getAttribute('aria-expanded')`) === 'true' && await js(`${dirBtn('lib')}.classList.contains('changed')`));
    check('a directory with no change starts closed', await js(`${dirBtn('t')}.getAttribute('aria-expanded')`) === 'false' && !(await js(`${dirBtn('t')}.classList.contains('changed')`)));
    const cls = p => js(`${fileBtn(p)}.className`);
    check('files are colored by what the commits did',
        /\badded\b/.test(await cls('lib/New.pm')) && /\bdeleted\b/.test(await cls('gone.txt')) && /\bchanged\b/.test(await cls('lib/Foo.pm'))
        && !/\b(added|deleted|changed)\b/.test(await cls('lib/Util.pm')),
        [await cls('lib/New.pm'), await cls('gone.txt'), await cls('lib/Foo.pm'), await cls('lib/Util.pm')]);
    check('a renamed file shows its old name', /\bchanged\b/.test(await cls('lib/Basket.pm')) && await js(`${fileBtn('lib/Basket.pm')}.querySelector('.was')?.textContent`) === ' ← Old.pm');
    check('a file\'s flags show as a badge, red when any is, dotted while unseen',
        await js(`(b => !!b && b.classList.contains('flag-red') && b.textContent === '⚑2' && !!b.querySelector('.unseen-dot'))(${fileBtn('lib/Foo.pm')}.querySelector('.badge'))`)
        && await js(`(b => !!b && b.classList.contains('flag-yellow') && b.textContent === '⚑1' && !b.querySelector('.unseen-dot'))(${fileBtn('README.md')}.querySelector('.badge'))`));

    await js(`${dirBtn('t')}.click()`);
    check('a directory opens by hand', await waitFor(`${dirBtn('t')}.getAttribute('aria-expanded') === 'true' && !!${fileBtn('t/basic.t')}`));
    await js(`${dirBtn('t')}.click()`);
    check('and closes', await waitFor(`${dirBtn('t')}.getAttribute('aria-expanded') === 'false' && !${fileBtn('t/basic.t')}`));

    await clickText('#order_toggle button', 'Changed first');
    check('changed first puts what changed first', await waitFor(`${S(['Basket.pm', 'Foo.pm', 'New.pm', 'Foo/', 'Util.pm'])}.join() === [...${dirList('lib')}.children].map(li => li.querySelector(':scope > .node').firstChild.textContent).join()`),
        await entries(dirList('lib')));
    check('and the order switch says so', await active('#order_toggle') === 'Changed first');
    await clickText('#order_toggle button', 'A–Z');
    await waitFor(`${S(['Basket.pm', 'Foo.pm', 'Foo/', 'New.pm', 'Util.pm'])}.join() === [...${dirList('lib')}.children].map(li => li.querySelector(':scope > .node').firstChild.textContent).join()`);
    await clickText('#scope_toggle button', 'Review');
    check('Review shows the review\'s files again', await waitFor(`!${dirBtn('t')}`));
    await load();
    check('the review\'s files again on the next visit', await active('#scope_toggle') === 'Review' && !(await js(`!!${dirBtn('t')}`)));
}

// Files not viewed are bold, and every directory above one; opening a file
// marks the content shown viewed, on the server, by blob.
async function viewed() {
    await load();
    const unviewed = btn => js(`(b => !!b && b.classList.contains('unviewed') && Number(getComputedStyle(b).fontWeight) >= 600)(${btn})`);
    const plain = btn => js(`(b => !!b && !b.classList.contains('unviewed'))(${btn})`);
    check('a file not yet opened is bold', await unviewed(fileBtn('js/util.js')) && await unviewed(fileBtn('lib/New.pm')));
    check('a directory holding one is bold', await unviewed(dirBtn('js')) && await unviewed(dirBtn('lib')));
    await openFile('js/util.js');
    check('opening a file unbolds it', await waitFor(`(b => !!b && !b.classList.contains('unviewed'))(${fileBtn('js/util.js')})`));
    check('and its directory, with nothing else under it unviewed', await plain(dirBtn('js')) && await unviewed(dirBtn('lib')));
    const blob = await js(`fetch('api/tree?rev=feature').then(r => r.json()).then(t => t.files.find(f => f.path === 'js/util.js').blob)`);
    check('the server holds the content viewed, by blob', await waitFor(`fetch('api/review').then(r => r.json()).then(r => (r.seen_files?.[${S(blob)}] ?? []).some(s => s.reviewer === ${S(REVIEWER)}))`));

    await openFile('gone.txt');
    check('a deleted file is viewed by its content before', await waitFor(`(b => !!b && !b.classList.contains('unviewed'))(${fileBtn('gone.txt')})`));
    await openFile('data.bin');
    await waitFor(`(b => !!b && !b.classList.contains('unviewed'))(${fileBtn('data.bin')})`);

    await load();
    check('a reload keeps them unbold', await plain(fileBtn('js/util.js')) && await plain(dirBtn('js')) && await plain(fileBtn('gone.txt')) && await plain(fileBtn('data.bin')));
    await load('#c=0-0');
    check('another content of a file is not viewed: one commit shows its own', await waitFor(`(b => !!b && b.classList.contains('unviewed'))(${fileBtn('data.bin')})`)
        && await plain(fileBtn('js/util.js')));
    await load('#m=asis');
    check('as is, unviewed files are bold too', await unviewed(fileBtn('README.md')) && await plain(fileBtn('data.bin')));
    await load();
}

async function walk() {
    await js(`${q('#walk_new')}.click()`);
    check('Walk new starts at the first unseen flag, red first',
        await waitFor(`!${q('#guide_bar')}.hidden && ${q('#guide_count')}.textContent === '1 / 2' && ${q('#guide_text')}.textContent === ${S(NOTE.greet.sentence)}`),
        [await text('#guide_count'), await text('#guide_text')]);
    check('the walk is in the URL', await param('w') === 'new' && await param('g') === '0' && await param('f') === 'lib/Foo.pm', await hash());
    check('the step opens the flag\'s file with its panel', await waitFor(`!!${q(`#view .flag-panel[data-note="${NOTE.greet.id}"]`)}`));
    check('the bar offers Mark seen', await waitFor(`!${q('#walk_opts')}.hidden && ${q('#walk_mark')}.textContent === 'Mark seen'`));
    await shot('walk');
    await click('#guide_next');
    check('next goes to the next flag, closing the last one\'s panel',
        await waitFor(`${q('#guide_count')}.textContent === '2 / 2' && !!${q(`#view .flag-panel[data-note="${NOTE.name.id}"]`)} && !${q(`#view .flag-panel[data-note="${NOTE.greet.id}"]`)}`));
    check('moving off a flag marks it seen', await waitFor(`fetch('api/review').then(r => r.json()).then(r => (r.seen[${S(NOTE.greet.id)}] ?? []).some(s => s.reviewer === ${S(REVIEWER)}))`));
    check('the last step has no next', await waitFor(`${q('#guide_next')}.disabled`), await js(`[${q('#guide_count')}.textContent, location.hash, ${q('#guide_next')}.disabled]`));
    // Marked by hand: seen, then unseen; leaving keeps it unseen.
    await click('#walk_mark');
    check('Mark seen in the bar marks it', await waitFor(`${q('#walk_mark')}.textContent === 'Mark unseen'`));
    await click('#walk_mark');
    await waitFor(`${q('#walk_mark')}.textContent === 'Mark seen'`);
    await click('#guide_exit');
    check('exit leaves the walk, back to what showed before', await waitFor(`${q('#guide_bar')}.hidden && !location.hash.includes('g=') && !!${q('#view .overview')}`), await hash());
    check('a flag marked by hand keeps its mark on leaving', !(await js(`fetch('api/review').then(r => r.json()).then(r => (r.seen[${S(NOTE.name.id)}] ?? []).some(s => s.reviewer === ${S(REVIEWER)}))`)));
    check('Walk new counts what is left', await waitFor(`${q('#walk_new')}.textContent === '⚑ Walk new (1)'`), await text('#walk_new'));

    await click('#walk_all');
    check('Walk all goes through every flag', await waitFor(`${q('#guide_count')}.textContent === '1 / 3'`) && await param('w') === 'all');
    await click('#guide_next');
    await waitFor(`${q('#guide_count')}.textContent === '2 / 3'`);
    await click('#guide_next');
    check('red first, then by path', await waitFor(`${q('#guide_count')}.textContent === '3 / 3' && ${q('#guide_text')}.textContent === ${S(NOTE.readme.sentence)} && !!${q(`#view .flag-panel[data-note="${NOTE.readme.id}"]`)}`)
        && await param('f') === 'README.md');
    await pressKey('Escape');
    check('Escape leaves the walk', await waitFor(`${q('#guide_bar')}.hidden && !location.hash.includes('g=')`), await hash());
    check('with every flag seen, Walk new is disabled', await waitFor(`${q('#walk_new')}.textContent === '⚑ Walk new (0)' && ${q('#walk_new')}.disabled`), await text('#walk_new'));
}

async function guide() {
    await click('#guide_play');
    check('Play guide shows the first step', await waitFor(`!${q('#guide_bar')}.hidden && ${q('#guide_text')}.textContent === ${S(GUIDE[0])} && ${q('#guide_count')}.textContent === '1 / 4'`));
    check('the first step has no back', await js(`${q('#guide_back')}.disabled`));
    check('a step with an empty target shows the summary', await param('g') === '0' && !!(await js(`!!${q('#view .overview')}`)));
    await shot('guide');
    await click('#guide_next');
    check('a step opens its file at its block', await waitFor(`${q('#guide_text')}.textContent === ${S(GUIDE[1])} && ${shownPath} === 'lib/Foo.pm'`) && await param('b') === 'greet', await hash());
    const greet = await js(`fetch('api/file?rev=feature&base=main&path=lib/Foo.pm').then(r => r.json()).then(d => d.breakdown.find(b => b.name === 'greet').lines[0])`);
    check('its highlight lines are marked', await waitFor(`${qa('#view tr.guide-hl')}.map(r => Number(r.dataset.new)).join() === ${S(Array.from({ length: greet[1] - greet[0] + 1 }, (_, i) => greet[0] + i).join())}`),
        await js(`${qa('#view tr.guide-hl')}.map(r => r.dataset.new)`));
    await click('#guide_next');
    check('a step can ask for the diff view', await waitFor(`${shownPath} === 'README.md' && !!${q('#view table.diff')}`) && await param('v') === 'diff', await hash());
    await click('#guide_next');
    check('a step naming a commit shows it alone', await waitFor(`${shownPath} === 'lib/Basket.pm' && ${q('#commit_pick')}.value === '1'`) && await param('c') === '1-1', await hash());
    check('the last step has no next', await waitFor(`${q('#guide_next')}.disabled`), await js(`[${q('#guide_count')}.textContent, location.hash]`));
    const last = await hash();
    check('reload restores the step', await load(last) && await waitFor(`!${q('#guide_bar')}.hidden && ${q('#guide_count')}.textContent === '4 / 4' && ${q('#guide_text')}.textContent === ${S(GUIDE[3])}`));
    await click('#guide_back');
    check('back goes to the step before', await waitFor(`${q('#guide_count')}.textContent === '3 / 4' && ${shownPath} === 'README.md'`));
    await click('#guide_replay');
    check('replay shows the step again', await waitFor(`${q('#guide_count')}.textContent === '3 / 4'`) && await param('g') === '2');
    await click('#speech_toggle');
    check('the speech toggle turns on', await waitFor(`${q('#speech_toggle')}.getAttribute('aria-pressed') === 'true'`));
    await click('#speech_toggle');
    check('and off', await waitFor(`${q('#speech_toggle')}.getAttribute('aria-pressed') === 'false'`));
    await click('#guide_exit');
    await waitFor(`${q('#guide_bar')}.hidden`);

    // Exit puts back what showed before the guide began.
    await load('#f=lib/New.pm');
    await click('#guide_play');
    await waitFor(`${q('#guide_count')}.textContent === '1 / 4'`);
    await click('#guide_next');
    await waitFor(`${q('#guide_count')}.textContent === '2 / 4'`);
    await click('#guide_exit');
    check('exit puts back the page as it was before the guide', await waitFor(`${q('#guide_bar')}.hidden && ${shownPath} === 'lib/New.pm'`) && await hash() === '#f=lib/New.pm', await hash());
}

async function fileView() {
    await load();
    check('clicking a file shows it', await openFile('lib/Foo.pm') && await param('f') === 'lib/Foo.pm', await hash());
    check('the tree marks it current', await js(`${fileBtn('lib/Foo.pm')}.classList.contains('current')`));
    check('its head says what happened to it', await text('#view .file-head .what') === 'changed');
    check('a changed file has File | Diff, File first', await active('#view_toggle') === 'File');

    const blocks = await js(`[...${fileBtn('lib/Foo.pm')}.parentElement.querySelectorAll('ul.blocks a.node.block')].map(b => b.firstChild.textContent)`);
    check('the file lists its breakdown\'s blocks under it', S(blocks) === S(['new', 'name', 'size', 'greet', 'describe', 'Name', 'Description', 'Methods']), blocks);
    const bcls = n => js(`${blockBtn(n)}.className`);
    check('blocks are colored by what the change did', /\badded\b/.test(await bcls('greet')) && /\bchanged\b/.test(await bcls('name')) && !/\b(added|changed)\b/.test(await bcls('new')),
        [await bcls('greet'), await bcls('name'), await bcls('new')]);
    const folded = async () => js(`[${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded'), ${fileBtn('lib/Foo.pm')}.parentElement.querySelectorAll('ul.blocks a.node.block').length, location.hash]`);
    const unfolded = await folded();
    check('the file shown has an arrow and starts with its blocks open', unfolded[0] === 'true' && unfolded[1] === 8, unfolded);
    await js(`${fileBtn('lib/Foo.pm')}.click()`);
    await waitFor(`${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded') === 'false'`);
    const closed = await folded();
    check('clicking it again closes its blocks, staying on the file', closed[0] === 'false' && closed[1] === 0 && closed[2] === unfolded[2], closed);
    await js(`${fileBtn('lib/Foo.pm')}.click()`);
    await waitFor(`${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded') === 'true'`);
    check('and again opens them', (await folded())[1] === 8);

    check('a block\'s flags show as its badge', await js(`${blockBtn('greet')}.querySelector('.badge.flag-red')?.textContent`) === '⚑1'
        && await js(`${blockBtn('name')}.querySelector('.badge.flag-yellow')?.textContent`) === '⚑1');

    // Changes, each with its own toggle.
    check('changed lines are tinted', await js(`${qa('#view table.code tr.line.chg')}.length`) > 0);
    const toggles = () => js(`${qa('#view button.run-toggle')}.map(b => b.textContent)`);
    const before = await toggles();
    check('each change has a toggle showing its diff', before.length >= 2 && before.every(t => t === 'diff'), before);
    // Clicked low on the screen, the change stays where it was. Chrome keeps
    // the scroll across the redraw by itself, where Firefox jumped to the
    // top, so this guards the result rather than reproducing that jump.
    await js(`(b => { b.scrollIntoView({ block: 'center' }); window.__toggleTop = b.getBoundingClientRect().top })(${qa('#view button.run-toggle')}[0])`);
    await js(`${qa('#view button.run-toggle')}[0].click()`);
    check('a toggle keeps its change where it was on screen',
        await waitFor(`Math.abs(${qa('#view button.run-toggle')}[0].getBoundingClientRect().top - window.__toggleTop) < 2`),
        await js(`[window.__toggleTop, ${qa('#view button.run-toggle')}[0].getBoundingClientRect().top, scrollY]`));
    check('a toggle shows its change as a diff, in place, alone',
        await waitFor(`(t => t[0] === 'now' && t.slice(1).every(x => x === 'diff'))(${qa('#view button.run-toggle')}.map(b => b.textContent))`)
        && await js(`(b => !!b && !!b.querySelector('tr.line.del') && !!b.querySelector('tr.line.add'))(${q('#view tbody.run.as-diff')})`), await toggles());
    await js(`${qa('#view button.run-toggle')}[0].click()`);
    check('and back to the code as it is', await waitFor(`${qa('#view button.run-toggle')}.every(b => b.textContent === 'diff') && !${q('#view tbody.run.as-diff')}`));

    // The diff view.
    await clickText('#view_toggle button', 'Diff');
    check('Diff shows the diff, unified', await waitFor(`!!${q('#view table.diff.unified')}`) && await param('v') === 'diff' && await active('#view_toggle') === 'Diff');
    await shot('diff');
    // Make the page tall enough to scroll, so the check can show the switch
    // keeps the reader's place.
    // Chrome keeps it across the redraw by itself, where Firefox jumped to
    // the top, so this guards the result rather than reproducing that jump.
    await js(`document.body.style.minHeight = '4000px'; scrollTo(0, 250)`);
    try {
        await clickText('#layout_toggle button', 'Side by side');
        check('side by side', await waitFor(`!!${q('#view table.diff.split')} && !${qa('#view table.diff.unified')}.some(t => !t.closest('.docs-pane'))`));
        check('and the switch keeps the reader\'s place', await js('Math.abs(scrollY - 250) < 2'), await js('scrollY'));
    }
    finally {
        await js(`document.body.style.minHeight = ''`);
    }
    check('documentation lines stay unified', await js(`(ts => ts.length > 0 && ts.every(t => t.matches('.diff.unified')))(${qa('#view .docs-source table')})`));
    await clickText('#layout_toggle button', 'Unified');
    await waitFor(`!!${q('#view table.diff.unified')}`);
    await clickText('#view_toggle button', 'File');
    check('File goes back to the file', await waitFor(`!!${q('#view table.code')} && !${q('#view table.diff')}`) && await param('v') === null);
    await shot('file');
}

async function stepper() {
    const nav = '#view .file-head .change-nav';
    check('the change stepper shows in delta mode', await waitFor(`!!${q(nav)} && !${q(nav)}.hidden`));
    const counts = async () => (await text(`${nav} .count`)).split('/');
    const [, total] = await counts();
    // What could be a change, for the diagnostics when the count is off.
    const drawnChanges = () => js(`${qa('#view .file-body tr.line.chg, #view .file-body tr.line.add, #view .file-body tr.line.del, #view .file-body tr.line.removed, #view .file-body .docs-bar:has(.docs-dot)')}.map(e => e.matches('tr') ? 'line ' + (e.dataset.new ?? e.dataset.old ?? '') : e.querySelector('.docs-name').textContent)`);
    // What is drawn as a change in this file: the docs bars with a dot
    // (Description, Methods, name, size, greet), name's changed line, greet's
    // code, and the blank line added after it, which no block holds.
    check('it counts the changes drawn', total === '8', [total, await drawnChanges()]);
    const stops = Number(total);
    const button = label => js(`${q(nav)}.querySelector('button[aria-label="${label} change"]').click()`);
    await js('scrollTo(0, 0)');
    await sleep(100);
    check('above the first change it says so', (await counts())[0] === '–', await counts());
    const seen = [];
    for (let i = 0; i <= stops; i++) {
        await button('Next');
        await sleep(100);
        seen.push(Number((await counts())[0]));
    }
    check('next steps through every change, then wraps to the first', S(seen) === S([...Array.from({ length: stops }, (_, i) => i + 1), 1]), seen);
    await button('Previous');
    await sleep(100);
    check('previous from the first wraps to the last', Number((await counts())[0]) === stops, await counts());
    await button('Previous');
    await sleep(100);
    check('previous steps back', Number((await counts())[0]) === stops - 1, await counts());
    await js('scrollTo(0, 0)');
}

// Rendered docs are optional (API.md): a backend gives a file's `docs` only
// when a renderer is installed where it runs. Without them, POD shows as its
// source, and the checks of rendered POD are skipped.
const serverDocs = () => js(`fetch('api/review').then(r => r.json())
    .then(r => fetch('api/file?rev=' + r.target.head + '&path=lib/Foo.pm')).then(r => r.json())
    .then(f => !!f.docs && Object.keys(f.docs).length > 0)`);
const NO_DOCS = 'the server sends no rendered docs for lib/Foo.pm (optional)';

async function docs() {
    const pod = await serverDocs();
    const free = await js(`${qa('#view .file-body > .region.free-docs')}.map(r => r.dataset.block)`);
    check('free-standing docs sections show', S(free) === S(['Name', 'Description', 'Methods']), free);
    check('docs first by default: the sections come before the code', await js(`${q('#view .file-body')}.firstElementChild.matches('.free-docs')`)
        && await active('#view .doc-order') === 'Docs first');
    const names = await js(`${qa('#view .docs-bar .docs-name')}.map(e => e.textContent)`);
    check('each documented block has its docs bar', ['Docs for new', 'Docs for name', 'Docs for size', 'Docs for greet'].every(n => names.includes(n)), names);
    const dot = n => js(`${q(bar(n) + ' .docs-dot')}?.className ?? null`);
    check('a dot says the change touched the docs: added, changed, none',
        /\badded\b/.test(await dot('greet')) && /\bchanged\b/.test(await dot('name')) && /\bchanged\b/.test(await dot('Description')) && await dot('new') === null,
        [await dot('greet'), await dot('name'), await dot('Description'), await dot('new')]);
    check('docs start open, before the code, their lines on the left',
        await js(`(r => !!r && r.firstElementChild.matches('.docs-pane') && !!r.querySelector('.docs-cols > .docs-source:first-child tr') && r.querySelector('.docs-bar').getAttribute('aria-expanded') === 'true')(${q(region('name'))})`));
    if (pod) {
        check('and rendered on the right', await js(`!!${q(pane('name') + ' .docs-cols > .docs-source + .rendered')}`));
        check('the server renders POD', await js(`${q(pane('name') + ' .rendered')}.textContent.includes('Accessors')`));
        check('blocks sharing documentation each show it', await js(`${q(pane('size') + ' .rendered')}?.textContent.includes('Accessors')`));
        check('rendered POD looks as on metacpan: its plugin\'s docsStyle applies',
            await js(`(r => !!r && r.classList.contains('docs-perl') && Math.abs(parseFloat(getComputedStyle(r.querySelector('h1')).fontSize) / parseFloat(getComputedStyle(r).fontSize) - 1.5) < 0.01)(${q(region('Name') + ' .rendered')})`));
    }
    else {
        for (const name of ['and rendered on the right', 'the server renders POD', 'blocks sharing documentation each show it', 'rendered POD looks as on metacpan: its plugin\'s docsStyle applies']) skip(name, NO_DOCS);
    }
    check('shared documentation\'s lines show again, with no id twice',
        await js(`${qa(pane('size') + ' .docs-source tr')}.some(r => r.textContent.includes('=head2 name'))`)
        && await js(`(ids => ids.length === new Set(ids).size)(${qa('#view [id]')}.map(e => e.id))`));
    const pointers = await js(`${qa('#view .docs-pointer')}.map(p => p.textContent)`);
    check('where the docs sit, a line points to their block', pointers.includes('[... Docs for greet (changed) ...]') && pointers.some(p => p.startsWith('[... Docs for name')), pointers);

    const source = n => `${pane(n)} .docs-source`;
    check('the lines show as the code does: a change tinted, with its diff toggle',
        await js(`!!${q(source('name') + ' tr.chg')} && !!${q(source('name') + ' .run-toggle')}`));
    await js(`${q(source('size') + ' .run-toggle')}.click()`);
    check('its toggle shows the diff, in each block sharing the docs',
        await waitFor(`!!${q(source('name') + ' tbody.run.as-diff tr.del')} && !!${q(source('size') + ' tbody.run.as-diff tr.del')}`));
    await js(`${q(source('name') + ' .run-toggle')}.click()`);
    await waitFor(`!${q(source('name') + ' tbody.run.as-diff')}`);

    // A narrow screen shows one form at a time, rendered first; the layout
    // follows the width as it changes.
    if (pod) {
        await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false });
        check('a narrow screen shows the docs rendered, not their lines',
            await waitFor(`(${q(pane('name') + ' .rendered')}?.getClientRects().length ?? 0) > 0 && ${q(source('name'))}.getClientRects().length === 0`)
            && await shows(bar('name') + ' .doc-modes'));
        await docSwitch('name', 'source');
        check('and its switch shows the lines instead', await waitFor(`${q(source('name'))}?.getClientRects().length > 0 && ${q(pane('name') + ' .rendered')}.getClientRects().length === 0`));
        await send('Emulation.clearDeviceMetricsOverride');
        check('wide again, both show, the switch hidden',
            await waitFor(`${q(source('name'))}.getClientRects().length > 0 && ${q(pane('name') + ' .rendered')}.getClientRects().length > 0`)
            && !(await shows(bar('name') + ' .doc-modes')));
        await docSwitch('name', 'rendered');
    }
    else {
        for (const name of ['a narrow screen shows the docs rendered, not their lines', 'and its switch shows the lines instead', 'wide again, both show, the switch hidden']) skip(name, NO_DOCS);
    }

    await js(`${q(bar('name') + ' .docs-name')}.click()`);
    check('clicking the bar closes the docs', await waitFor(`${q(bar('name'))}.getAttribute('aria-expanded') === 'false' && !${q(pane('name') + ' .docs-cols')}`));
    check('closed, the bar has no switches', !(await js(`!!${q(bar('name') + ' .docs-controls')}`)));
    check('and the code shows still', await js(`!!${q(region('name') + ' table tr.line')}`));
    await js(`${q(bar('name') + ' .docs-name')}.click()`);
    check('and opens them', await waitFor(`${q(bar('name'))}.getAttribute('aria-expanded') === 'true' && !!${q(pane('name') + ' .docs-cols')}`));

    await clickText('#view .all-docs button', 'Collapse docs');
    check('Collapse docs closes every block\'s docs', await waitFor(`${qa('#view .docs-bar')}.every(b => b.getAttribute('aria-expanded') === 'false')`));
    await clickText('#view .all-docs button', 'Expand docs');
    check('Expand docs opens them all', await waitFor(`${qa('#view .docs-bar')}.every(b => b.getAttribute('aria-expanded') === 'true')`));

    await clickText('#view .doc-order button', 'Docs second');
    check('Docs second puts the sections after the code', await waitFor(`(b => !b.firstElementChild.matches('.free-docs, .docs-pointer') && b.lastElementChild.matches('.free-docs, .docs-pointer') && b.querySelector('.free-docs').previousElementSibling.matches('.region:not(.free-docs), .scroll'))(${q('#view .file-body')})`));
    check('and a block\'s docs after its code', await js(`(r => r.lastElementChild.matches('.docs-pane') && !r.firstElementChild.matches('.docs-pane'))(${q(region('name'))})`));
    await clickText('#view .doc-order button', 'Docs in place');
    check('Docs in place leaves them where they are', await waitFor(`(b => !b.firstElementChild.matches('.free-docs') && b.lastElementChild.matches('.free-docs, .scroll, .docs-pointer'))(${q('#view .file-body')})`)
        && await active('#view .doc-order') === 'Docs in place');
    check('a block\'s docs too: where they sit in the file, with no line pointing to them',
        await js(`!${q(region('name') + ' .docs-pane')} && !!${q(region('Methods') + ' .docs-pane[data-docs="name"]')} && !${qa('#view .docs-pointer')}.some(p => p.textContent.startsWith('[... Docs for name'))`));
    await clickText('#view .doc-order button', 'Docs first');
    await waitFor(`${q('#view .file-body')}.firstElementChild.matches('.free-docs')`);

    await js(`${byText('#view .docs-pointer', '[... Docs for greet (changed) ...]')}.click()`);
    check('a docs pointer goes to its block', await waitFor(`new URLSearchParams(location.hash.slice(1)).get('b') === 'greet'`), await hash());
    check('the block\'s lines are marked', await waitFor(`${qa('#view tr.picked')}.length === 4`));
    await js(`${blockBtn('name')}.click()`);
    check('clicking a block in the tree shows it', await waitFor(`new URLSearchParams(location.hash.slice(1)).get('b') === 'name' && ${qa('#view tr.picked')}.length === 3`));

    // Documentation the change deleted (Old.pm's total documents itself,
    // Basket.pm's sum does not) shows closed, its dot red.
    await load('#f=lib/Basket.pm');
    check('a sub\'s deleted docs show before its code, closed, marked removed',
        await waitFor(`(b => !!b && b.getAttribute('aria-expanded') === 'false' && !!b.querySelector('.docs-dot.deleted'))(${q(bar('total'))})`)
        && await js(`${q(region('sum'))}.firstElementChild.matches('.docs-pane[data-docs="total"]')`));
    await load('#f=gone.txt');
    check('a deleted file\'s docs show closed, marked removed',
        await waitFor(`(b => !!b && b.getAttribute('aria-expanded') === 'false' && !!b.querySelector('.docs-dot.deleted'))(${q(bar('Gone'))})`));
    await load('#f=lib/Basket.pm');
    await waitFor(`!!${q(bar('total'))}`);
    await js(`${q(bar('total') + ' .docs-name')}.click()`);
    check('and open to the old documentation', await waitFor(`${q(pane('total') + ' .docs-source')}?.textContent.includes('Adds the items up.')`));
    await load('#f=lib/Foo.pm');
}

// Links in rendered POD (API.md, `docs`): to a module in the review, at a
// section or not; to one that is not; to a section of the same file; to
// the web; and to anything else, which is only its text. Skipped with the
// other checks of rendered POD when the server sends none.
async function docLinks() {
    const names = [
        'a link to a module in the review opens its file',
        'Enter follows a link too',
        'a link to a module\'s section opens its file at that block',
        'a link to a module not in the review opens its page on the web, in a new tab',
        'a section link goes to its block in the same file',
        'a web link opens in a new tab, with no opener',
        'a link to anything else is only its text',
        'a link to a module in the review is a link to its view, which loads it',
        'a link to a module\'s section is a link to its view at that block, which loads it',
        'a section link is a link to its block\'s view',
    ];
    if (!(await serverDocs())) {
        for (const name of names) skip(name, NO_DOCS);
        return;
    }
    const link = sel => q(`${region('Description')} .rendered ${sel}`);
    const fresh = async () => {
        await load('#f=lib/Foo.pm');
        return waitFor(`!!${link('a')}`);
    };

    await fresh();
    await js(`${link('a[data-ref="Foo::Bar"]')}.click()`);
    check(names[0], await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`), await hash());
    await fresh();
    await js(`${link('a[data-ref="Foo::Bar"]')}.focus()`);
    await pressKey('Enter', 'Enter', 13);
    check(names[1], await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`), await hash());
    await fresh();
    await js(`${link('a[data-ref="Basket"][data-section="sum"]')}.click()`);
    check(names[2], await waitFor(`${shownPath} === 'lib/Basket.pm' && new URLSearchParams(location.hash.slice(1)).get('b') === 'sum'`), await hash());
    // The fixture links no section of a module outside the review: one is
    // made of this link, as the page reads where a link goes from it. The
    // tab forgets the files opened from links so far, so Foo/Bar.pm is not
    // in the tree.
    await js(`sessionStorage.removeItem('review-helper.also')`);
    await fresh();
    await js(`(a => { a.dataset.ref = 'Foo::Bar'; a.click() })(${link('a[data-ref="Basket"][data-section="sum"]')})`);
    check('a link to a section of a module outside the review opens its file', await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`), await hash());

    await fresh();
    const where = link('a[data-ref="Some::Where"]');
    const [prevented, stayed] = await clickWith(where, { button: 0 });
    check(names[3], await js(`(a => a.getAttribute('href') === 'https://metacpan.org/pod/Some::Where#Usage' && a.target === '_blank' && a.rel.split(' ').includes('noopener'))(${where})`)
        && !prevented && stayed && await js(`${shownPath} === 'lib/Foo.pm'`), [await js(`${where}.outerHTML`), prevented, stayed]);
    await js(`${link('a[data-section="greet"]:not([data-ref])')}.click()`);
    check(names[4], await waitFor(`${shownPath} === 'lib/Foo.pm' && new URLSearchParams(location.hash.slice(1)).get('b') === 'greet'`), await hash());

    await fresh();
    check(names[5], await js(`(a => !!a && a.target === '_blank' && a.rel.split(' ').includes('noopener') && a.textContent === 'the site')(${link('a[href="https://example.com/foo"]')})`));
    check(names[6], await js(`(a => !!a && a.attributes.length === 0)([...document.querySelectorAll(${S(`${region('Description')} .rendered a`)})].find(a => a.textContent === 'x'))`)
        && !(await js(`!!${link('a[href^="javascript"]')}`)));

    const bar = await js(`${link('a[data-ref="Foo::Bar"]')}.getAttribute('href')`);
    await otherClicks('a link in rendered documentation', link('a[data-ref="Foo::Bar"]'));
    check(names[7], bar === '#f=lib/Foo/Bar.pm' && await load(bar) && await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`), bar);
    await fresh();
    const sum = 'a[data-ref="Basket"][data-section="sum"]';
    await waitFor(`${link(sum)}.getAttribute('href') === '#f=lib/Basket.pm&b=sum'`);
    const sumHref = await js(`${link(sum)}.getAttribute('href')`);
    check(names[8], sumHref === '#f=lib/Basket.pm&b=sum' && await load(sumHref)
        && await waitFor(`${shownPath} === 'lib/Basket.pm' && ${blockBtn('sum')}?.classList.contains('current')`), sumHref);
    await fresh();
    check(names[9], await js(`${link('a[data-section="greet"]:not([data-ref])')}.getAttribute('href')`) === '#f=lib/Foo.pm&b=greet');
}

// What changed, marked in rendered documentation: in delta mode, where the
// change changed a block's documentation, rendered, an element added has a
// bar, a changed one a bar of its own and its added words marked (its
// links still links), and where one was removed a struck line shows it
// when asked. The fixture's Description (POD) gains a paragraph, changes
// two and loses one; name's (shared with size) gains words. Nothing is
// marked in documentation added whole, unchanged or not rendered, nor as
// is. Skipped with the other checks of rendered POD when the server sends
// none.
async function docChanges() {
    const names = [
        'an element added to rendered docs has the added bar',
        'a changed element has the changed bar, its added words marked',
        'and its links are links still, the words added in one marked',
        'a removed element is a struck line where it was',
        'which shows the old element, dimmed, on a click',
        'and hides it on Enter',
        'a block\'s docs are marked too',
        'documentation added whole, or unchanged, is not marked',
        'nothing is marked in the lines',
        'nothing is marked as is',
    ];
    if (!(await serverDocs())) {
        for (const name of names) skip(name, NO_DOCS);
        return;
    }
    const desc = `${region('Description')} .rendered`;
    await load('#f=lib/Foo.pm');
    await waitFor(`!!${q(desc + ' .doc-changed')}`);
    const css = (sel, prop) => js(`(e => e && getComputedStyle(e)[${S(prop)}])(${sel})`);
    const added = byText(`${desc} > *`, 'It greets in English only.');
    check(names[0], await js(`${added}?.classList.contains('doc-added')`) && await css(added, 'borderLeftColor') === 'rgb(0, 112, 0)' && await css(added, 'borderLeftStyle') === 'solid',
        await js(`${q(desc)}.innerHTML`));
    const holds = `${qa(desc + ' .doc-changed')}.find(e => e.textContent.startsWith('Foo holds'))`;
    check(names[1], await js(`(e => !!e && [...e.querySelectorAll('ins.doc-word')].map(i => i.textContent).join('') === ', and greets one by one')(${holds})`)
        && await css(holds, 'borderLeftColor') === 'rgb(0, 96, 208)' && await js(`!!${holds}.querySelector('span[style] ins.doc-word')`),
    await js(`${holds}?.outerHTML ?? null`));
    const see = `${qa(desc + ' .doc-changed')}.find(e => e.textContent.startsWith('See'))`;
    const sum = `${see}.querySelector('a[data-ref="Basket"][data-section="sum"]')`;
    const linked = await waitFor(`${sum}?.getAttribute('href') === '#f=lib/Basket.pm&b=sum'`)
        && await js(`${sum}.querySelector('ins.doc-word')?.textContent === 'the sum' && !${see}.querySelector('a[data-ref="Foo::Bar"] ins')`);
    await js(`${sum}.querySelector('ins').click()`);
    check(names[2], linked && await waitFor(`${shownPath} === 'lib/Basket.pm' && new URLSearchParams(location.hash.slice(1)).get('b') === 'sum'`), await hash());

    await load('#f=lib/Foo.pm');
    await waitFor(`!!${q(desc + ' .doc-removed')}`);
    const stub = q(desc + ' .doc-removed');
    check(names[3], await js(`(s => !!s && s.textContent === 'removed: It does nothing else yet.' && s.getAttribute('role') === 'button' && s.getAttribute('aria-expanded') === 'false'
        && getComputedStyle(s).borderLeftColor === 'rgb(208, 32, 32)'
        && s.previousElementSibling === ${holds} && s.nextElementSibling === ${see} && getComputedStyle(s.querySelector('.doc-removed-text')).textDecorationLine === 'line-through')(${stub})`),
    await js(`${q(desc)}.innerHTML`));
    await click(desc + ' .doc-removed');
    check(names[4], await waitFor(`(s => s.getAttribute('aria-expanded') === 'true' && s.nextElementSibling?.matches('p.doc-old') && s.nextElementSibling.textContent === 'It does nothing else yet.'
        && Number(getComputedStyle(s.nextElementSibling).opacity) < 1)(${stub})`));
    await shot('docs-changes');
    await js(`${stub}.focus()`);
    await pressKey('Enter', 'Enter', 13);
    check(names[5], await waitFor(`(s => s.getAttribute('aria-expanded') === 'false' && !${q(desc + ' .doc-old')})(${stub})`));

    const words = sel => js(`(e => e && [...e.querySelectorAll('.doc-changed ins.doc-word')].map(i => i.textContent).join(''))(${q(sel)})`);
    check(names[6], await words(pane('name') + ' .rendered') === '(or anon)' && await words(pane('size') + ' .rendered') === '(or anon)'
        && await js(`!!${q(pane('name') + ' .rendered code ins.doc-word')}`), await js(`${q(pane('name') + ' .rendered')}?.innerHTML ?? null`));
    await js(`${q(region('name'))}.scrollIntoView(); scrollBy(0, -110)`);
    await shot('docs-changes-block');

    const marks = '.doc-added, .doc-changed, .doc-removed, ins.doc-word';
    const marked = sel => js(`${qa(sel)}.some(e => !!e.querySelector(${S(marks)}))`);
    check(names[7], await js(`!!${q(region('greet') + ' .rendered')} && !!${q(region('new') + ' .rendered')} && !!${q(region('Name') + ' .rendered')}`)
        && !(await marked(`${region('greet')} .rendered, ${region('new')} .rendered, ${region('Name')} .rendered, ${region('Methods')} .rendered`))
        && !(await js(`${q(desc + ' h1')}.matches(${S(marks)})`)));
    check(names[8], await js(`${qa(region('Description') + ' .docs-source tr')}.length > 0`) && !(await marked(region('Description') + ' .docs-source')));

    await load('#f=lib/Foo.pm&m=asis');
    check(names[9], await waitFor(`!!${q(desc)} && !!${q(region('name') + ' .rendered')}`) && !(await marked('#view')), await hash());
}

// The page sanitizes all rendered documentation (API.md, `docs`;
// PLUGINS.md, section 6.4): the backend sends what a plugin wrote as it
// wrote it. The fixture's user plugin `dirty` (fixtures.mjs, CONFIG)
// renders hostile markup; its scripts, event handlers and links that are
// not allowed must not survive in the page, nor run, while ordinary
// formatting stays and the link rules hold. Skipped when the server was
// not started with the fixture's configuration directory. S<> in the
// fixture's real POD keeps its nowrap span, skipped with the other checks
// of rendered POD.
async function hostileDocs() {
    const nowrap = 'POD\'s S<> keeps its text on one line: its span\'s style survives';
    if (await serverDocs()) {
        const span = q(`${region('Description')} .rendered span[style]`);
        check(nowrap, await load('#f=lib/Foo.pm') && await waitFor(`(s => !!s && s.textContent === 'one by one' && getComputedStyle(s).whiteSpace === 'nowrap')(${span})`),
            await js(`${q(`${region('Description')} .rendered`)}?.innerHTML ?? null`));
    }
    else skip(nowrap, NO_DOCS);

    const names = [
        'a plugin\'s rendered docs reach the page as it wrote them, and nothing in them runs',
        'scripts, frames, event handlers and javascript: actions are gone',
        'a javascript: or data: link, in SVG too, is only its text',
        'a web link keeps only its href, opening a new tab with no opener',
        'a section link is the view\'s, never the plugin\'s href',
        'ordinary formatting stays: a span\'s style, emphasis',
        'a code example keeps only its language-X class, and is highlighted in it',
        'a style element is gone, so the page keeps its look',
    ];
    const sent = await js(`fetch('api/review').then(r => r.json())
        .then(r => fetch('api/file?rev=' + r.target.head + '&path=' + encodeURIComponent(${S(DIRTY_FILE)}))).then(r => r.json())
        .then(f => f.docs?.[${S(DIRTY_BLOCK)}] ?? null)`);
    if (!sent) {
        for (const name of names) skip(name, `no rendered docs for ${DIRTY_FILE}: serve with XDG_CONFIG_HOME set to fixtures.mjs's CONFIG`);
        return;
    }
    const box = `${region(DIRTY_BLOCK)} .rendered`;
    const loaded = await load('#f=' + DIRTY_FILE) && await waitFor(`!!${q(box + ' a')}`);
    // Mouse over and click everything the plugin wrote, as a reviewer might.
    await js(`${qa(box + ' *')}.forEach(e => { for (const t of ['mouseover', 'click']) e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true })) })`);
    await sleep(300);
    check(names[0], loaded && /onclick|<script/.test(sent) && await js('window.pwned === undefined'), await js('String(window.pwned)'));
    const html = await js(`${q(box)}.innerHTML`);
    check(names[1], !/<script|<iframe|\bon[a-z]+=|pwned|javascript/i.test(html) && await js(`(f => !!f && !f.hasAttribute('action'))(${q(box + ' form')})`), html);
    const plain = await js(`${qa(box + ' a')}.filter(a => ['js', 'data', 'svg'].includes(a.textContent)).map(a => [a.textContent, a.attributes.length])`);
    check(names[2], S(plain) === S([['js', 0], ['data', 0], ['svg', 0]]) && !(await js(`${qa(box + ' [href^="javascript" i], ' + box + ' [href^="data" i], ' + box + ' [*|href^="javascript" i]')}.length`)), plain);
    const web = await js(`(a => a && [...a.attributes].map(x => x.name + '=' + x.value).sort())(${qa(box + ' a')}.find(a => a.textContent === 'web'))`);
    check(names[3], S(web) === S(['href=https://example.com/h', 'rel=noopener noreferrer', 'target=_blank']), web);
    const section = await js(`(a => a && [a.getAttribute('href'), a.className, a.getAttributeNames().sort()])(${qa(box + ' a')}.find(a => a.textContent === 'section'))`);
    check(names[4], section?.[0] === '#f=' + DIRTY_FILE + '&b=' + DIRTY_BLOCK && section[1] === 'doc-link' && S(section[2]) === S(['class', 'data-section', 'href']), section);
    check(names[5], await js(`(s => !!s && getComputedStyle(s).whiteSpace === 'nowrap' && s.textContent === 'on one line')(${q(box + ' span[style]')}) && !!${q(box + ' em')} && !!${q(box + ' h2')}`), html);
    const code = await js(`(c => c && [c.className, c.getAttributeNames().sort(), !!c.querySelector('.hljs-keyword, .hljs-variable')])(${q(box + ' pre code')})`);
    check(names[6], code?.[0] === 'language-perl hljs' && S(code[1]) === S(['class']) && code[2], code);
    check(names[7], /<style/.test(sent) && !/<style/i.test(html) && !(await js(`document.querySelectorAll('#view style').length`))
        && await js(`getComputedStyle(${q(box)}).visibility`) === 'visible', html);
}

// Links to views of the page (files, blocks, the summary, docs pointers,
// the summary's places) are real links: each href is the view's fragment,
// which loads it; a plain click is followed in place, with no new tab;
// any other click is the browser's, for a new tab.
async function viewLinks() {
    await load('#f=lib/Foo.pm');
    const href = sel => js(`${sel}?.getAttribute('href') ?? null`);
    const hrefs = [await href(fileBtn('lib/Foo.pm')), await href(fileBtn('README.md')), await href(blockBtn('greet')), await href(q('#tree .node.root'))];
    check('tree files, blocks and the summary are links to their view', S(hrefs) === S(['#f=lib/Foo.pm', '#f=README.md', '#f=lib/Foo.pm&b=greet', '#']), hrefs);
    check('directories stay buttons', await js(`${qa('#tree .node.dir')}.length > 0 && ${qa('#tree .node.dir')}.every(b => b.matches('button'))`));
    await clickText('#scope_toggle button', 'All repo');
    await waitFor(`!!${fileBtn('lib/Util.pm')}`);
    check('tree links look as the buttons did: no underline, the tree\'s colors', await js(`(a => getComputedStyle(a).textDecorationLine === 'none' && getComputedStyle(a).color === getComputedStyle(document.querySelector('#tree .node.dir:not(.changed)') ?? a).color)(${fileBtn('lib/Util.pm')})`));
    await clickText('#scope_toggle button', 'Review');
    await waitFor(`!${fileBtn('lib/Util.pm')}`);
    const pointer = byText('#view .docs-pointer', '[... Docs for greet (changed) ...]');
    check('a docs pointer is a link to its block', await href(pointer) === '#f=lib/Foo.pm&b=greet', await href(pointer));

    await otherClicks('a tree file', fileBtn('README.md'));
    await otherClicks('a tree block', blockBtn('greet'));
    await otherClicks('the summary', q('#tree .node.root'));
    await otherClicks('a docs pointer', pointer);
    const folded = () => js(`${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded')`);
    await otherClicks('the file shown', fileBtn('lib/Foo.pm'));
    check('which does not fold its blocks', await folded() === 'true');
    await js(`${fileBtn('lib/Foo.pm')}.click()`);
    check('a plain click on it still folds them', await waitFor(`${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded') === 'false'`) && await hash() === '#f=lib/Foo.pm');
    await js(`${fileBtn('lib/Foo.pm')}.click()`);
    await waitFor(`${fileBtn('lib/Foo.pm')}.getAttribute('aria-expanded') === 'true'`);

    const tabs = await pages();
    await js(`${fileBtn('README.md')}.click()`);
    check('a plain click on a link is followed in place, with no new tab', await waitFor(`${shownPath} === 'README.md'`) && await hash() === '#f=README.md' && await pages() === tabs, [await hash(), tabs, await pages()]);
    await js(`${fileBtn('lib/Foo.pm')}.focus()`);
    await pressKey('Enter', 'Enter', 13);
    check('Enter on a focused link follows it', await waitFor(`${shownPath} === 'lib/Foo.pm'`), await hash());

    check('a block\'s href loads its view', await load(hrefs[2]) && await waitFor(`${shownPath} === 'lib/Foo.pm' && ${blockBtn('greet')}?.classList.contains('current') && ${qa('#view tr.picked')}.length === 4`));
    await load('#c=1-1&m=asis&f=lib/Basket.pm');
    const kept = await href(fileBtn('lib/Foo.pm'));
    check('an href keeps the commits and mode shown', kept === '#c=1-1&m=asis&f=lib/Foo.pm', kept);

    await load();
    const places = await js(`${qa('#view a.link.where')}.map(a => a.getAttribute('href'))`);
    check('the summary\'s places are links to their file', places.length > 0 && places.every(h => /^#f=[^&]+(&b=.+)?$/.test(h)) && places.includes('#f=lib/Foo.pm'), places);
    await otherClicks('a place in the summary', q('#view a.link.where'));
}

// Code links, from each plugin's page module: module names in Perl code,
// one in the review to its file, one a use names that is not to metacpan,
// pragmas, comments and strings not; JavaScript and TypeScript import
// specifiers, to a file of the review, npm or Node's documentation; none
// in a file of a minimal plugin, which is still highlighted.
async function codeLinks() {
    await load('#f=lib/Foo.pm');
    const line = t => `${qa('#view table.code tr.line')}.find(r => r.querySelector('td.src').textContent === ${S(t)})`;
    const links = t => js(`[...(${line(t)}?.querySelectorAll('td.src a') ?? [])].map(a => [a.textContent, a.getAttribute('href'), a.target, a.rel, a.className])`);
    const inReview = await links('use Foo::Bar;');
    check('a module in the review a use names links to its file', S(inReview) === S([['Foo::Bar', '#f=lib/Foo/Bar.pm', '', '', 'code-link']]), inReview);
    const outside = await links('use List::Util qw(sum);');
    check('a module not in the review links to metacpan, in a new tab, with no opener',
        S(outside) === S([['List::Util', 'https://metacpan.org/pod/List::Util', '_blank', 'noopener noreferrer', 'code-link']]), outside);
    const plain = [await links('use utf8;'), await links('use v5.36;'), await links('# Foo::Bar makes the parts.'), await links("my $MAKER = 'Foo::Bar';")];
    check('pragmas, versions, comments and strings are not linked', plain.every(l => l.length === 0), plain);
    const code = await links("my $MAKE = Foo::Bar->can('new');");
    check('a class name in code links to its file in the review', S(code) === S([['Foo::Bar', '#f=lib/Foo/Bar.pm', '', '', 'code-link']]), code);
    const a = `${line('use Foo::Bar;')}.querySelector('a.code-link')`;
    check('a module link keeps the code\'s color, with no underline', await js(`(a => getComputedStyle(a).textDecorationLine === 'none' && getComputedStyle(a).color === getComputedStyle(a.parentElement).color && getComputedStyle(a).cursor === 'pointer')(${a})`));
    await otherClicks('a module link in code', a);
    await js(`sessionStorage.removeItem('review-helper.also')`);
    await load('#f=lib/Foo.pm');
    check('a file outside the review is not in its tree', await waitFor(`!!${a}`) && S(await entries(dirList('lib'))) === S(['Basket.pm', 'Foo.pm', 'New.pm']), await entries(dirList('lib')));
    const tabs = await pages();
    await js(`${a}.click()`);
    check('a plain click on it opens the file here, with no comment box', await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`) && !(await js(`!!${q('#view .write-box')}`)) && await pages() === tabs, await hash());
    check('a file outside the review opened from a link joins its tree', await waitFor(`!!${fileBtn('lib/Foo/Bar.pm')}`) && await active('#scope_toggle') === 'Review');
    await load();
    check('and stays there for the session', S(await entries(dirList('lib'))) === S(['Basket.pm', 'Foo.pm', 'Foo/', 'New.pm']), await entries(dirList('lib')));
    check('its href loads the file', await load('#f=lib/Foo.pm') && await load(inReview[0][1]) && await waitFor(`${shownPath} === 'lib/Foo/Bar.pm'`));
    await load('#f=lib/Foo.pm');
    await js(`${line('use Foo::Bar;')}.querySelector('td.num').click()`);
    check('the line number still opens the comment box', await waitFor(`!!${q('#view tr.note-row .write-box')}`));
    await clickText('#view tr.note-row .write-box button', 'Cancel');

    // JavaScript: import specifiers, through the JavaScript plugin's page
    // module.
    await load('#f=js/util.js');
    const relative = await links("import { pad } from '../ts/pad';");
    check('a relative import links to its file in the review, its extension found', S(relative) === S([['../ts/pad', '#f=ts/pad.ts', '', '', 'code-link']]), relative);
    const pkg = await links("import chalk from 'chalk';");
    check('a package import links to npm, in a new tab, with no opener',
        S(pkg) === S([['chalk', 'https://www.npmjs.com/package/chalk', '_blank', 'noopener noreferrer', 'code-link']]), pkg);
    const builtin = await links("import { readFileSync } from 'node:fs';");
    check('a Node built-in links to Node\'s documentation, in a new tab',
        S(builtin) === S([['node:fs', 'https://nodejs.org/api/fs.html', '_blank', 'noopener noreferrer', 'code-link']]), builtin);
    check('nothing else in the file is linked', await js(`${qa('#view a.code-link')}.length`) === 3, await js(`${qa('#view a.code-link')}.map(a => a.textContent)`));
    await js(`${line("import { pad } from '../ts/pad';")}.querySelector('a.code-link').click()`);
    check('a plain click on an import opens its file here', await waitFor(`${shownPath} === 'ts/pad.ts'`), await hash());
    const back = await links("import { join } from '../js/util.js';");
    check('TypeScript links its imports through the JavaScript plugin\'s page module', S(back) === S([['../js/util.js', '#f=js/util.js', '', '', 'code-link']]), back);
    check('and renders its JSDoc', await waitFor(`${q(region('pad') + ' .rendered')}?.textContent.includes('Pad a word on the left to a width.')`));

    // A minimal plugin: highlighted, no more.
    await load('#f=docs/style.css');
    const css = line('body { color: black; }');
    check('a file of a minimal plugin is highlighted, with no links',
        await waitFor(`!!${css}?.querySelector('td.src span[class^="hljs-"]')`) && !(await js(`!!${q('#view a.code-link')}`)), await js(`${css}?.innerHTML ?? null`));
    await load('#f=lib/Foo.pm');
}

async function flags() {
    const greetLine = await js(`fetch('api/review').then(r => r.json()).then(r => r.notes.find(n => n.id === ${S(NOTE.greet.id)}).anchors[0].lines[0][0])`);
    check('a flag\'s lines get its color', await js(`${q(rowAt(greetLine))}.classList.contains('flagged-red')`));
    const icon = `${rowAt(greetLine)} button.flag-icon.flag-red`;
    check('its first line has the flag icon', await js(`!!${q(icon)}`));
    await click(icon);
    const panel = `#view .flag-panel[data-note="${NOTE.greet.id}"]`;
    check('the icon opens its panel, right above the line',
        await waitFor(`(p => !!p && p.closest('tr').nextElementSibling === ${q(rowAt(greetLine))})(${q(panel)})`));
    check('the panel shows the color, kind, sentence, detail and its thread',
        await js(`(p => p.textContent.includes('red') && p.textContent.includes('deviation') && p.textContent.includes(${S(NOTE.greet.sentence)}) && p.textContent.includes('Escape it') && p.textContent.includes(${S(COMMENT.flag.body)}))(${q(panel)})`));
    check('the panel says who has seen it', await js(`${q(panel + ' .seen-by')}?.textContent.includes(${S(REVIEWER)})`));
    await shot('flag-panel');
    await clickText(`${panel} .flag-head button`, 'Mark unseen');
    check('Mark unseen unmarks it', await waitFor(`fetch('api/review').then(r => r.json()).then(r => !(r.seen[${S(NOTE.greet.id)}] ?? []).some(s => s.reviewer === ${S(REVIEWER)}))`)
        && await waitFor(`!!${byText(`${panel} .flag-head button`, 'Mark seen')}`));
    check('the tree badge shows it unseen', await waitFor(`!!${fileBtn('lib/Foo.pm')}.querySelector('.badge .unseen-dot')`));
    await clickText(`${panel} .flag-head button`, 'Mark seen');
    check('Mark seen marks it', await waitFor(`!!${byText(`${panel} .flag-head button`, 'Mark unseen')}`));

    await clickText(`${panel} > button.tool`, 'comment');
    await waitFor(`!!${q(panel + ' .write-box textarea')}`);
    await writeIn(`${panel} .write-box`, 'A comment on the flag.');
    const c = await waitFor(`${commentWith('A comment on the flag.')}.then(c => c?.anchor?.note === ${S(NOTE.greet.id)} && c.author === ${S(REVIEWER)})`);
    check('a comment on a flag is stored on it', c);
    check('and shows in its panel', await waitFor(`${q(panel)}.textContent.includes('A comment on the flag.')`));
    await clickText(`${panel} .flag-head button`, '×');
    check('× closes the panel', await waitFor(`!${q(panel)}`));
}

// A change shown as a diff is drawn piece by piece, each with its block:
// util.js is added whole, its JSDoc and its function one change.
async function changePieces() {
    await load('#f=js/util.js');
    await waitFor(`!!${q('#view .run-toggle')}`);
    await js(`${q('#view .run-toggle')}.click()`);
    check('a change shown as a diff keeps each piece with its block: the docs in their pane, the code below',
        await waitFor(`!!${q(pane('join') + ' .docs-source tbody.run.as-diff')} && !!${q(region('join') + ' > .scroll tbody.run.as-diff')}`)
        && await js(`${qa('#view .run-toggle')}.length === 1`), await js(`${qa('#view tbody.run.as-diff')}.length`));
    await load('#f=lib/Foo.pm');
}

// A comment the view does not draw is listed under the file's head, with
// its thread: on lines the view leaves out, or on another version of the
// file, which it opens at. The fixture's earlier comment is on Foo.pm as it
// was at the start, on a line the change rewrote.
async function hiddenComments() {
    const listed = `${qa('#view .file-flags .file-comment')}.find(e => !!e.querySelector('.thread-one[data-comment="${COMMENT.earlier.id}"]'))`;
    await load('#f=lib/Foo.pm');
    check('a comment on lines the view leaves out is listed under the file head, with its thread',
        await waitFor(`(${listed})?.querySelector('.why').textContent === 'A comment on lines not shown here'`)
        && !(await js(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.earlier.id}"]`)}`)));
    const R = await reviewData();
    const nameLine = R.discussion.find(c => c.id === COMMENT.line.id).anchor.lines[0][0];
    await js(`${q(rowAt(nameLine) + ' .run-toggle')}.click()`);
    check('showing its change draws it there, and the list under the head lets it go',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.earlier.id}"]`)} && !(${listed})`));
    await load('#c=1-1&f=lib/Foo.pm');
    check('a comment on another version of the file is listed, with a link to where it was written',
        await waitFor(`(${listed})?.querySelector('.why').textContent === 'A comment on another version of this file' && !!(${listed}).querySelector('button.link')`));
    await js(`(${listed}).querySelector('button.link').click()`);
    check('which opens the commit holding that version, the comment in place',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.earlier.id}"]`)}`)
        && await param('c') === '0-0' && await param('v') === 'diff', await hash());
    await load('#');
    await js(`${qa('#view .code-comments a')}.find(a => a.parentElement.textContent.includes(${S(COMMENT.earlier.body)})).click()`);
    check('the summary\'s link to a comment keeps the commits shown, which show its version, in the diff view for their old side',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.earlier.id}"]`)}`) && await param('c') === null && await param('v') === 'diff', await hash());
    await load('#f=lib/Basket.pm&v=diff');
    check('a comment on a renamed file\'s old path shows on its old side',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.renamed.id}"]`)}`));
    await load('#');
    await js(`${qa('#view .code-comments a')}.find(a => a.parentElement.textContent.includes(${S(COMMENT.renamed.body)})).click()`);
    check('its summary link opens the file under its new name, in the commits shown, on its old side',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.renamed.id}"]`)}`)
        && await param('f') === 'lib/Basket.pm' && await param('v') === 'diff' && await param('c') === null, await hash());
    await load('#c=0-0');
    await js(`${qa('#view .code-comments a')}.find(a => a.parentElement.textContent.includes(${S(COMMENT.renamed.body)})).click()`);
    check('from a commit before the rename, the old path itself',
        await waitFor(`!!${q(`#view .file-body .thread-one[data-comment="${COMMENT.renamed.id}"]`)}`) && await param('f') === 'lib/Old.pm', await hash());
    await load('#f=lib/Foo.pm');
}

async function comments() {
    const R = await reviewData();
    const nameLine = R.discussion.find(c => c.id === COMMENT.line.id).anchor.lines[0][0];
    const blob = R.discussion.find(c => c.id === COMMENT.line.id).anchor.blob;
    const nameBlock = await js(`fetch('api/file?rev=feature&base=main&path=lib/Foo.pm').then(r => r.json()).then(d => d.breakdown.find(b => b.name === 'name').lines)`);
    const greetBlock = await js(`fetch('api/file?rev=feature&base=main&path=lib/Foo.pm').then(r => r.json()).then(d => d.breakdown.find(b => b.name === 'greet').lines)`);

    await js(`${q(rowAt(nameLine) + ' td.num')}.click()`);
    const box = '#view tr.note-row .write-box';
    check('a line number opens the comment box under its line', await waitFor(`!!${q(box)} && ${q(box)}.closest('tr').previousElementSibling === ${q(rowAt(nameLine))}`));
    const scopes = await js(`${qa(box + ' select.scope option')}.map(o => o.textContent)`);
    check('it asks what the comment is on: the line, the change, the block', S(scopes) === S([`line ${nameLine}`, `this change (line ${nameLine})`, 'block name']), scopes);
    await js(`(s => { s.value = '2'; s.dispatchEvent(new Event('change')) })(${q(box + ' select.scope')})`);
    await writeIn(box, 'On the whole block.');
    check('a comment on a block is stored with its lines', await waitFor(`${commentWith('On the whole block.')}.then(c => !!c && c.anchor.path === 'lib/Foo.pm' && c.anchor.blob === ${S(blob)} && JSON.stringify(c.anchor.lines) === ${S(S(nameBlock))} && (c.kind ?? 'comment') === 'comment')`));
    check('it shows under the last line of its anchor', await waitFor(`(t => !!t && t.closest('tr').previousElementSibling === ${q(rowAt(nameBlock[0][1]))})(${threadOf('On the whole block.')})`));

    // Typed text is kept while the page lives.
    await js(`${q(rowAt(nameLine + 1) + ' td.num')}.click()`);
    await waitFor(`!!${q(box)}`);
    await js(`(t => { t.value = 'draft text'; t.dispatchEvent(new Event('input', { bubbles: true })) })(${q(box + ' textarea')})`);
    await clickText(`${box} button`, 'Cancel');
    await waitFor(`!${q(box)}`);
    await js(`${q(rowAt(nameLine + 1) + ' td.num')}.click()`);
    check('what was typed in a box is kept', await waitFor(`${q(box + ' textarea')}?.value === 'draft text'`));
    await clickText(`${box} button`, 'Cancel');

    await js(`${q(rowAt(greetBlock[0][0]) + ' td.num')}.click()`);
    await waitFor(`!!${q(box)}`);
    await clickText(`${box} button`, 'Ask for an explanation');
    const explain = `Please explain line ${greetBlock[0][0]}.`;
    check('Ask for an explanation with no text asks to explain what it is on', await waitFor(`${commentWith(explain)}.then(c => c?.kind === 'explain')`));
    check('the thread says it asks for an explanation', await waitFor(`!!${threadOf(explain)}?.querySelector('.thread-bar .tag.explain')`));

    await js(`${q(bar('greet') + ' button.comment-docs')}.click()`);
    const dbox = `${region('greet')} .block-comments .write-box`;
    check('the docs bar\'s comment button opens a box under the bar', await waitFor(`!!${q(dbox)}`));
    await writeIn(dbox, 'On the docs of greet.');
    check('a comment on documentation names its block', await waitFor(`${commentWith('On the docs of greet.')}.then(c => !!c && c.anchor.block === 'greet' && !c.anchor.lines)`));
    check('and shows under the bar', await waitFor(`${q(region('greet') + ' .block-comments')}?.textContent.includes('On the docs of greet.')`));

    const line = threadOf(COMMENT.line.body);
    await js(`${line}.querySelector('button.reply').click()`);
    await waitFor(`!!${line}.querySelector('.write-box')`);
    await js(`(t => { t.value = 'My reply.'; t.dispatchEvent(new Event('input', { bubbles: true })) })(${line}.querySelector('.write-box textarea'))`);
    await js(`[...${line}.querySelectorAll('.write-box button')].find(b => b.textContent === 'Comment').click()`);
    check('reply adds a reply to the thread', await waitFor(`${commentWith('My reply.')}.then(c => c?.parent === ${S(COMMENT.line.id)} && c.author === ${S(REVIEWER)})`)
        && await waitFor(`${line}?.querySelector('.count').textContent === '3 comments'`));

    await js(`[...${line}.querySelectorAll('.comment-head button')].find(b => b.textContent === 'resolve').click()`);
    check('its author resolves a comment', await waitFor(`${commentWith(COMMENT.line.body)}.then(c => c?.status === 'resolved')`)
        && await waitFor(`!!${line}.querySelector('.thread-bar .tag') && [...${line}.querySelectorAll('.comment-head button')].some(b => b.textContent === 'reopen')`));
    await js(`[...${line}.querySelectorAll('.comment-head button')].find(b => b.textContent === 'reopen').click()`);
    check('and reopens it', await waitFor(`${commentWith(COMMENT.line.body)}.then(c => c?.status === 'open')`));
    check('no resolve on another\'s comment', await js(`(c => !!c && !c.querySelector('.comment-head button'))([...${line}.querySelectorAll('.replies .comment')].find(c => c.querySelector('.author').textContent === ${S(AGENT)}))`));

    await js(`${line}.querySelector('.thread-bar .first-line').click()`);
    check('clicking a thread\'s bar closes it to the bar', await waitFor(`${line}.querySelector('.thread-bar').getAttribute('aria-expanded') === 'false' && !${line}.querySelector('.comment')`));
    await js(`${line}.querySelector('.thread-bar .first-line').click()`);
    check('and opens it', await waitFor(`${line}.querySelector('.thread-bar').getAttribute('aria-expanded') === 'true' && !!${line}.querySelector('.comment')`));

    const toggle = '#view .file-head .archived-toggle';
    check('Archived (N) in the file head counts its archived threads', await text(toggle) === 'Archived (1)', await text(toggle));
    await js(`[...${line}.querySelectorAll('.thread-bar button')].find(b => b.textContent === 'archive').click()`);
    check('archive hides the thread', await waitFor(`${commentWith(COMMENT.line.body)}.then(c => !!c?.archived && c.archived.by === ${S(REVIEWER)})`)
        && await waitFor(`!${line}`));
    check('and counts it archived', await waitFor(`${q(toggle)}?.textContent === 'Archived (2)'`));
    await click(toggle);
    check('Archived (N) shows the archived threads', await waitFor(`!!${line} && ${line}.classList.contains('archived') && !!${threadOf(COMMENT.fileOld.body)}`));
    await js(`[...${line}.querySelectorAll('.thread-bar button')].find(b => b.textContent === 'restore').click()`);
    check('restore brings the thread back', await waitFor(`${commentWith(COMMENT.line.body)}.then(c => !c?.archived)`)
        && await waitFor(`!!${line} && !${line}.classList.contains('archived') && ${q(toggle)}?.textContent === 'Archived (1)'`));
    await click(toggle);
    await waitFor(`!${threadOf(COMMENT.fileOld.body)}`);

    await load();
    await waitFor(`!!${q('#view section.discussion')}`);
    await clickText('#view section.discussion button', 'comment on the review');
    await waitFor(`!!${q('#view section.discussion .write-box')}`);
    await writeIn('#view section.discussion .write-box', 'On the whole review.');
    check('a comment on the review has no anchor', await waitFor(`${commentWith('On the whole review.')}.then(c => !!c && !c.anchor)`)
        && await waitFor(`!!${threadOf('On the whole review.')}`));
}

async function commits() {
    await load('#f=lib/Foo.pm');
    await js(`(s => { s.value = '0'; s.dispatchEvent(new Event('change')) })(${q('#commit_pick')})`);
    check('picking one commit shows it alone', await waitFor(`location.hash.includes('c=0-0') && !!${fileBtn('lib/Old.pm')} && !${fileBtn('lib/Basket.pm')}`), await hash());
    check('the tree shows what that commit did', !/\bdeleted\b/.test(await js(`${fileBtn('gone.txt')}.className`)) && /\bchanged\b/.test(await js(`${fileBtn('lib/Foo.pm')}.className`)));
    await js(`(s => { s.value = '1'; s.dispatchEvent(new Event('change')) })(${q('#commit_pick')})`);
    check('the other commit', await waitFor(`location.hash.includes('c=1-1') && !!${fileBtn('lib/Basket.pm')}`)
        && !/\b(changed|added)\b/.test(await js(`${fileBtn('lib/Foo.pm')}.className`)), await hash());
    check('a file the commit did not change has no File | Diff', await waitFor(`${shownPath} === 'lib/Foo.pm' && !${q('#view_toggle')}`));
    await js(`(s => { s.value = 'range'; s.dispatchEvent(new Event('change')) })(${q('#commit_pick')})`);
    check('A range… offers from and to', await waitFor(`!${q('#custom_range')}.hidden`));
    await js(`(s => { s.value = '0'; s.dispatchEvent(new Event('change')) })(${q('#range_from')})`);
    check('a range shows from one commit to another', await waitFor(`${q('#commit_pick')}.value === 'all' && !location.hash.includes('c=')`), await hash());
    await js(`${q('#tree .node.root')}.click()`);
    check('the summary goes back to the commits shown', await waitFor(`!!${q('#view .overview')} && ${q('#view .overview h2')}.textContent === '2 commits'`));
    await load('#c=1-1');
    check('one commit\'s summary lists it alone', await waitFor(`${q('#view .overview h2')}?.textContent === 'Commit' && ${q('#view .overview .subject')}.textContent === ${S(COMMITS[1])}`));

    // As is.
    await load('#f=lib/Foo.pm');
    await clickText('#mode_toggle button', 'As is');
    check('As is shows the files as they are', await waitFor(`location.hash.includes('m=asis') && !${q('#view tr.line.chg')} && !${q('#view button.run-toggle')}`), await hash());
    check('with no File | Diff, no stepper and no docs dots', !(await js(`!!${q('#view_toggle')} || !!${q('#view .docs-dot')}`)) && await js(`!${q('#view .change-nav')} || ${q('#view .change-nav')}.hidden`));
    check('nothing in the tree is colored, deleted files are gone', !(await js(`${qa('#tree .node')}.some(b => /\\b(added|deleted|changed)\\b/.test(b.className))`)) && !(await js(`!!${fileBtn('gone.txt')}`)));
    check('the order switch is disabled, not hidden', await js(`${qa('#order_toggle button')}.every(b => b.disabled) && !${q('#order_toggle')}.hidden`));
    await clickText('#mode_toggle button', 'Delta');
    check('Delta again', await waitFor(`!location.hash.includes('m=asis') && !!${q('#view tr.line.chg')}`));
}

async function restore() {
    check('the URL restores commits, view and file', await load('#c=0-0&v=diff&f=lib/Foo.pm')
        && await waitFor(`${q('#commit_pick')}.value === '0' && ${shownPath} === 'lib/Foo.pm' && !!${q('#view table.diff')}`) && await active('#view_toggle') === 'Diff');
    check('the URL restores the mode and block', await load('#m=asis&f=lib/Foo.pm&b=greet')
        && await waitFor(`${q('#mode_toggle button.active')}?.textContent === 'As is' && ${blockBtn('greet')}?.classList.contains('current') && ${qa('#view tr.picked')}.length === 4`));
    await load();
    await openFile('lib/Foo.pm');
    await openFile('README.md');
    await js('history.back()');
    check('back goes to what showed before', await waitFor(`${shownPath} === 'lib/Foo.pm'`), await hash());
    await js('history.forward()');
    check('forward again', await waitFor(`${shownPath} === 'README.md'`), await hash());
}

async function otherFiles() {
    await load();
    await openFile('README.md');
    const rb = await js(`[...${fileBtn('README.md')}.parentElement.querySelectorAll('ul.blocks a.node.block')].map(b => b.firstChild.textContent + ':' + b.className.replace(/.*\\bblock\\b\\s*/, '').trim())`);
    check('a Markdown file lists its sections', rb.length === 3 && rb[0].startsWith('Install:') && rb[1].startsWith('Usage:changed') && rb[2].startsWith('Limits:added'), rb);
    check('a seen flag\'s icon shows it seen', await js(`!!${q('#view button.flag-icon.flag-yellow.seen')}`));

    await openFile('lib/New.pm');
    check('an added file says so, with no File | Diff', await text('#view .file-head .what') === 'added' && !(await js(`!!${q('#view_toggle')}`)));
    check('its blocks are added', /\badded\b/.test(await js(`${blockBtn('hello')}.className`)));
    await openFile('gone.txt');
    check('a deleted file shows its diff only', await text('#view .file-head .what') === 'deleted' && !(await js(`!!${q('#view_toggle')}`))
        && await js(`!!${q('#view table.diff tr.line.del')} && !${q('#view table.diff tr.line.add')}`));
    await openFile('lib/Basket.pm');
    check('a renamed file says from where', await text('#view .file-head .what') === 'renamed from lib/Old.pm');
    check('a renamed block shows its old name', await js(`${blockBtn('sum')}.querySelector('.was')?.textContent`) === ' ← total' && /\bchanged\b/.test(await js(`${blockBtn('sum')}.className`)));
    await openFile('docs/logo.png');
    check('an image shows as the picture', await waitFor(`(i => !!i && i.complete && i.naturalWidth > 0)(${q('#view .image img')})`));
    await openFile('data.bin');
    check('a binary file says so', await text('#view .file-body, #view p.missing') === 'A binary file.' || await js(`${q('#view')}.textContent.includes('A binary file.')`));
    await openFile('js/util.js');
    check('the page renders JSDoc', await waitFor(`${q(region('join') + ' .rendered')}?.textContent.includes('Join words with a separator.')`));
}

try {
    await connect();
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Log.enable');

    await send('Page.navigate', { url });
    check('the printed URL opens the page', await waitFor(drawn, 5000) && await js('location.pathname') === '/', await js('location.href'));
    for (const part of [header, summary, tree, viewed, walk, guide, fileView, stepper, docs, docLinks, docChanges, hostileDocs, viewLinks, codeLinks, flags, comments, hiddenComments, changePieces, commits, restore, otherFiles]) {
        try {
            await part();
        }
        catch (e) {
            check(`${part.name} ran`, false, e.message.slice(0, 500));
        }
    }
    check('no stray null or undefined text', !(await js(`/\\b(null|undefined)\\b/.test(document.body.innerText)`)));
    check('no dialogs (failed writes)', dialogs.length === 0, dialogs);
    check('no runtime errors', errors.length === 0, errors);
}
catch (e) {
    check('the drive ran', false, e.message);
}
ws?.close();
console.log(`1..${count}`);
await finish(failed ? 1 : 0);
