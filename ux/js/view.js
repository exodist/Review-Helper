// The view on the right: the commits shown when no file is picked, else the
// file. In delta mode a changed file shows as the file, its changed lines
// tinted, each change able to show its diff in place; or as its diff. A
// block's documentation shows beside its code, in the mode picked for it.
import hljs from './languages.js';
import { $, el, state, ui, go, review, shown, fileData, treeData, contentUrl, switchGroup, viewHref, viewLink } from './app.js';
import {
    highlightChunks, changeRuns, splitRuns, fileSegments, escapeHtml, unifiedRows, splitRows, statusClass,
    DOC_PLACES, DOC_FORMS, DOC_ORDERS, docPlace, docForm, docStatus, groupUnits, arrangeGroups, dropDocGaps, docDiffRows, docText, blockAt,
    sectionBlock, linkRefs, plainClick,
} from './logic.js';
import { renderDocs, safeDocs, markDocChanges, toggleRemoved } from './docs.js';
import { highlighterOf, codeRefsOf, resolveName, registryUrlOf } from './plugins.js';
import { decorate, listenLines, archivedToggle, fileFlags, blockComments, blockCommentButton, summaryNotes, scrollToJump } from './notes.js';

// The changes shown as their diff, by file and revisions: a set of run
// indexes.
const openRuns = new Map();
// The documentation place and form picked for a block, by path and block
// name.
const docPlaces = new Map();
const docForms = new Map();
// The blocks whose documentation is closed (true) or open (false), by path
// and block name.
const docClosed = new Map();
// Every block's documentation opened or closed at once ('open' or
// 'closed'), until one is picked again; null when not.
let docsAll = null;
// On a narrow screen a block's documentation starts closed, and opens
// inlined; docs sections of their own still start open.
const narrow = matchMedia('(max-width: 999px)');
narrow.addEventListener('change', () => lastRoot && redrawView());
// The tree last drawn, so a mode change can draw the view again.
let lastRoot = null;
// The file shown, as /api/file gave it, for links in its documentation.
let shownData = null;
// The paths of the files in the tree shown (in the review scope, every
// path at the revision), by the revisions shown, one list for each, which
// names in code and documentation resolve against (plugins.js resolveName
// builds what it needs once per list).
const pathLists = new Map();
let treePaths = [];

const STATUS = { A: 'added', D: 'deleted', M: 'changed', R: 'renamed' };

// Where the reader was in each file left, by path ('' for the summary), so
// coming back to one returns there; a file not seen before opens at its top.
const positions = new Map();
let placeShown = null;

// Moving to another file: remember where the reader was in the one left.
// Returns whether this draw shows another file than the last.
function leaving() {
    const moved = placeShown !== (state.path ?? '');
    if (moved && placeShown != null) positions.set(placeShown, scrollY);
    placeShown = state.path ?? '';
    return moved;
}

// After drawing another file: its last place, or its top. A block picked or
// a flag jumped to scrolls after this.
function arrive(moved) {
    if (moved) scrollTo(0, positions.get(placeShown) ?? 0);
}

export async function renderView(root) {
    lastRoot = root;
    treePaths = pathsOf(root);
    const view = $('view');
    const moved = leaving();
    if (!state.path) {
        view.replaceChildren(overview());
        return arrive(moved);
    }

    const file = findFile(root, state.path);
    if (!file) {
        view.replaceChildren(el('p', { class: 'missing' }, `${state.path} is not in these commits.`));
        return arrive(moved);
    }
    const data = await fileData(file.path, file.old_path ?? null);
    shownData = data;
    const body = fileBody(file, data);
    view.replaceChildren(fileHead(file, data), body);
    if (body.ctx) view.querySelector('.file-head').after(fileFlags(body.ctx) ?? '');
    view.querySelector('.file-head .head-file').append(changeNav());
    view.querySelector('.file-head .head-docs').append(archivedToggle(file.path) ?? '');
    arrive(moved);
    showBlock(data);
    scrollToJump();
    updateChangeNav();
}

// Mark every other line of each table drawn, counting across its bodies.
function stripe(box) {
    for (const t of box.querySelectorAll('table')) {
        let i = 0;
        for (const r of t.rows) if (r.classList.contains('line')) r.classList.toggle('alt', i++ % 2 === 1);
    }
}

// ---- stepping through the changes ----

// Where each change starts, among what is drawn: a changed line or diff row
// after one that is not, a line saying lines were removed, the bar of
// documentation the change touched (a dot on it). Rows inside documentation
// count through its bar, which sits above the block's code; a line pointing
// to docs elsewhere is not a change of its own.
const CHANGE = 'tr.line.chg, tr.line.add, tr.line.del, tr.line.removed, tr.line:has(> td.add, > td.del), .docs-bar:has(.docs-dot)';

function changeStops() {
    const body = document.querySelector('#view .file-body');
    if (!body) return [];
    return [...body.querySelectorAll(CHANGE)].filter(e => {
        if (e.matches('tr') && e.closest('.docs-inline, table.doc-lines, aside.docs')) return false;
        const prev = e.matches('tr') ? e.previousElementSibling : null;
        return !(prev && prev.matches(CHANGE));
    });
}

// The line under the file's sticky head, and how many changes are at or
// above it: the one being looked at, counting from 1; 0 above the first.
function changeLine() {
    const head = document.querySelector('#view .file-head');
    // Where the head sits once stuck, which it is not yet at the top.
    return head ? parseFloat(getComputedStyle(head).top) + head.offsetHeight : 0;
}

// The change last jumped to, while the page stays where the jump left it:
// near the end of a file the page cannot scroll a change up to the line,
// so the count would not reach it.
let jumped = null;

function changePlace(stops) {
    if (jumped && jumped.y === scrollY && stops[jumped.i] === jumped.stop) return jumped.i + 1;
    jumped = null;
    const line = changeLine();
    return stops.filter(e => e.getBoundingClientRect().top <= line + 10).length;
}

function jumpChange(step) {
    const stops = changeStops();
    if (!stops.length) return;
    const cur = changePlace(stops);
    let i;
    if (step > 0) i = cur % stops.length;
    else {
        // Back to the start of the change being looked at when it is
        // scrolled into; else the one before; before the first, the last.
        const into = cur && stops[cur - 1].getBoundingClientRect().top < changeLine() - 4;
        i = !cur ? stops.length - 1 : into ? cur - 1 : cur - 2;
        if (i < 0) i += stops.length;
    }
    scrollBy(0, stops[i].getBoundingClientRect().top - changeLine() - 6);
    jumped = { i, stop: stops[i], y: scrollY };
    updateChangeNav();
}

// The buttons in the file head: previous, which change of how many, next.
function changeNav() {
    return el('span', { class: 'change-nav', hidden: true },
        el('button', { type: 'button', title: 'Previous change', 'aria-label': 'Previous change', onclick: () => jumpChange(-1) }, '‹'),
        el('span', { class: 'count', 'aria-live': 'polite' }),
        el('button', { type: 'button', title: 'Next change', 'aria-label': 'Next change', onclick: () => jumpChange(1) }, '›'));
}

function updateChangeNav() {
    const nav = document.querySelector('#view .change-nav');
    if (!nav) return;
    const stops = changeStops();
    nav.hidden = !stops.length;
    if (!stops.length) return;
    const cur = changePlace(stops);
    nav.querySelector('.count').textContent = `${cur || '–'}/${stops.length}`;
}

let navFrame = 0;
addEventListener('scroll', () => {
    if (navFrame) return;
    navFrame = requestAnimationFrame(() => {
        navFrame = 0;
        updateChangeNav();
    });
}, { passive: true });

function redrawView() {
    const y = scrollY;
    return renderView(lastRoot).then(() => scrollTo(0, y));
}

function findFile(dir, path) {
    return dir.files.find(f => f.path === path) ?? dir.dirs.map(d => findFile(d, path)).find(Boolean) ?? null;
}

function pathsOf(root) {
    if (root.paths) return root.paths;
    const { rev, base } = shown();
    const key = `${rev}|${base}`;
    if (!pathLists.has(key)) {
        const paths = [];
        const walk = dir => {
            for (const f of dir.files) if (f.blob) paths.push(f.path);
            dir.dirs.forEach(walk);
        };
        walk(root);
        pathLists.set(key, paths);
    }
    return pathLists.get(key);
}

// ---- no file: the commits shown ----

function overview() {
    const commits = review.target.commits.slice(state.from, state.to + 1);
    return el('section', { class: 'overview' },
        el('h2', {}, commits.length === 1 ? 'Commit' : `${commits.length} commits`),
        el('ol', { class: 'commits', start: String(state.from + 1) }, commits.map(c => el('li', {},
            el('div', { class: 'subject' }, c.subject),
            el('div', { class: 'meta' }, `${c.revision.slice(0, 10)} · ${c.author} · ${new Date(c.authored * 1000).toLocaleString()}`),
            c.message.trim() !== c.subject ? el('pre', { class: 'message' }, c.message.replace(/^[^\n]*\n\n?/, '')) : null))),
        el('p', { class: 'hint' }, 'Pick a file in the tree.'),
        ...summaryNotes());
}

// ---- a file ----

function canDiff(file, data) {
    return state.mode === 'delta' && !!file.status && !data.binary && data.kind !== 'image' && !data.old?.binary;
}

function fileHead(file, data) {
    const delta = state.mode === 'delta';
    let what = delta && file.status ? STATUS[file.status] : null;
    if (file.status === 'R') what = `renamed from ${file.old_path}`;

    const tabs = el('span', { class: 'switch', id: 'view_toggle', role: 'radiogroup', 'aria-label': 'View' },
        el('button', { type: 'button', role: 'radio', 'data-value': 'file' }, 'File'),
        el('button', { type: 'button', role: 'radio', 'data-value': 'diff' }, 'Diff'));
    // Two rows: the file, its view and the change stepper; then how its
    // documentation shows, and its archived threads.
    const head = el('div', { class: 'file-head' },
        el('div', { class: 'head-row head-file' },
            el('h2', { class: `path ${delta ? statusClass(file.status) : ''}`, title: file.path }, el('bdi', {}, file.path)),
            what ? el('span', { class: 'what' }, what) : null,
            canDiff(file, data) && file.status !== 'D' && file.status !== 'A' ? tabs : null),
        el('div', { class: 'head-row head-docs' },
            orderSwitch(data),
            allDocsButtons(data)));
    queueMicrotask(() => {
        if (!tabs.isConnected) return;
        switchGroup('view_toggle', () => state.view, v => go({ view: v }));
        tabs.sync();
    });
    return head;
}

function fileBody(file, data) {
    const { rev } = shown();
    if (data.kind === 'image') {
        return el('div', { class: 'image' }, data.blob ? el('img', { src: contentUrl(rev, file.path), alt: file.path }) : el('p', { class: 'missing' }, 'Deleted.'));
    }
    if (data.binary || data.old?.binary) return el('p', { class: 'missing' }, 'A binary file.');

    const diffs = canDiff(file, data);
    const ctx = {
        data,
        // The old side's path, for names its code and documentation hold.
        oldPath: file.old_path ?? data.path,
        canDiff: diffs && !!data.old?.blob && !!data.blob,
        view: diffs && (file.status === 'D' || state.view === 'diff') ? 'diff' : 'file',
        newHtml: lines(data, data.kind, data.path),
        oldHtml: diffs ? lines(data.old, data.old?.kind ?? data.kind, file.old_path ?? data.path) : [],
        newLines: (data.content ?? '').split('\n'),
        oldLines: (data.old?.content ?? '').split('\n'),
    };
    const box = el('div', { class: 'file-body' });
    const runs = diffs ? splitRuns(changeRuns(data.hunks), data.breakdown, data.old?.breakdown) : [];
    // In delta mode, how the change treats each block's documentation.
    ctx.docStatus = block => (diffs ? docStatus(block, isNewBlock(ctx, block), data.old?.breakdown, runs, file.status) : null);
    // What a comment at a line can be on: the line, the change holding it,
    // the block holding it.
    const choicesAt = (side, n) => {
        const out = [{ label: `line ${n}`, anchor: { lines: [[n, n]] } }];
        const run = runs.find(r => (side === 'new' ? r.new : r.old) && n >= (side === 'new' ? r.new : r.old)[0] && n <= (side === 'new' ? r.new : r.old)[1]);
        const range = run && (side === 'new' ? run.new : run.old);
        if (range) out.push({ label: range[1] > range[0] ? `this change (lines ${range[0]}-${range[1]})` : `this change (line ${range[0]})`, anchor: { lines: [range] } });
        const block = blockAt(side === 'new' ? data.breakdown : data.old?.breakdown, n);
        if (block) out.push({ label: `block ${block.name}`, anchor: { lines: block.lines } });
        return out;
    };
    const draw = () => {
        box.replaceChildren(...regions(ctx, ctx.view === 'diff' ? diffUnits(ctx) : fileUnits(ctx, runs, draw)));
        decorate(box, ctx, choicesAt);
        stripe(box);
        sectionHrefs(box).catch(() => null);
        queueMicrotask(updateChangeNav);
    };
    listenLines(box);
    draw();
    box.ctx = ctx;
    return box;
}

// A side's lines as HTML, each block of its breakdown highlighted apart in
// its plugin's highlighter; where the plugin's page module finds component
// names (findRefs), they are links (codeLink).
function lines(side, kind, path) {
    if (side?.content == null) return [];
    const html = highlightChunks(hljs, side.content, highlighterOf(kind), side.breakdown);
    const refs = codeRefsOf(kind);
    if (!refs) return html;
    const link = (name, how) => codeLink(name, how, kind, path);
    return html.map(l => (!refs.hint || refs.hint.test(l) ? linkRefs(l, refs.find, link) : l));
}

// A component name in code (a page module's findRefs) as a link: to its
// file when the tree shown has it (plugins.js resolveName), but the file it
// is in; else, for one the code loads (how 'use'), to its registry page in
// a new tab; else none. Not draggable, so a drag over one selects text.
function codeLink(name, how, kind, path) {
    const to = resolveName(kind, name, treePaths, path);
    if (to) return to === path ? null : { class: 'code-link', href: viewHref({ path: to, block: null }), 'data-path': to, draggable: 'false' };
    if (how !== 'use') return null;
    const url = registryUrlOf(kind, name, path);
    return url ? { class: 'code-link', href: url, target: '_blank', rel: 'noopener noreferrer', draggable: 'false' } : null;
}

// A plain click on a module name in code opens its file here; any other
// click is the browser's (a new tab). A click ending a drag that selected
// text is not followed.
function codeLinkClick(e) {
    const a = e.target.closest?.('#view a.code-link');
    if (!a || !plainClick(e)) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.containsNode(a, true)) {
        e.preventDefault();
        return;
    }
    if (!a.dataset.path) return;
    e.preventDefault();
    go({ path: a.dataset.path, block: null });
}

// A row of code. Its line on each side is in data-new and data-old, for
// flags and comments to find it; an id L<n> or O<n> gives one.
function row(cls, num, html, id = null, extra = null, lines = null) {
    lines ??= id ? { [id[0] === 'L' ? 'new' : 'old']: num } : {};
    return el('tr', { class: cls, id, 'data-new': lines.new ?? null, 'data-old': lines.old ?? null }, el('td', { class: 'num' }, num ?? ''), el('td', { class: 'mark' }, extra), el('td', { class: 'src', html }));
}

// The file as it is, as units: each line, and each change, tinted, with a
// toggle to show its diff in its place.
function fileUnits(ctx, runs, draw) {
    const { data, newHtml, oldHtml } = ctx;
    const key = `${data.path}|${data.base}|${data.rev}`;
    const open = openRuns.get(key) ?? new Set();
    openRuns.set(key, open);

    const units = [];
    for (const seg of fileSegments(newHtml.length, runs)) {
        if (seg.lines) {
            for (let n = seg.lines[0]; n <= seg.lines[1]; n++) units.push({ new: n, old: null, node: row('line', n, newHtml[n - 1], `L${n}`) });
            continue;
        }
        const i = runs.indexOf(seg.run);
        // A one-line removal shows its line: a line saying so would be no shorter.
        const showDiff = open.has(i) || (!seg.run.new && seg.run.lines.length === 1);
        const toggle = el('button', {
            type: 'button',
            class: 'run-toggle',
            title: showDiff ? 'Show the code as it is now' : 'Show what changed here',
            'aria-pressed': String(showDiff),
            onclick: () => {
                if (open.has(i)) open.delete(i);
                else open.add(i);
                draw();
            },
        }, showDiff ? (seg.run.new ? 'now' : 'hide') : 'diff');
        const tools = !seg.run.new && seg.run.lines.length === 1 ? null : toggle;
        // Shown as it is now, a change is its lines, so a block's lines stay
        // with the block; shown as a diff, it is one unit.
        if (!showDiff && seg.run.new) {
            for (let n = seg.run.new[0]; n <= seg.run.new[1]; n++) {
                units.push({ new: n, old: null, changed: true, node: row('line chg', n, newHtml[n - 1], `L${n}`, n === seg.run.new[0] ? tools : null) });
            }
            continue;
        }
        units.push({ new: seg.run.new?.[0] ?? null, old: seg.run.old?.[0] ?? null, changed: true, body: runBody(seg.run, showDiff, newHtml, oldHtml, tools) });
    }
    return units;
}

// One change as its diff (removed lines then added ones), or, for a change
// that only removes lines, as a line saying so.
function runBody(run, showDiff, newHtml, oldHtml, toggle) {
    const body = el('tbody', { class: `run ${showDiff ? 'as-diff' : ''}` });
    let first = true;
    const mark = () => {
        if (!first) return null;
        first = false;
        return toggle;
    };
    if (showDiff) {
        for (const l of run.lines) {
            if (l.type === '-') body.append(row('line del', l.old, oldHtml[l.old - 1] ?? '', `O${l.old}`, mark()));
            else body.append(row('line add', l.new, newHtml[l.new - 1] ?? '', `L${l.new}`, mark()));
        }
        return body;
    }
    if (!run.new) {
        const n = run.lines.length;
        const what = run.removed ? `${escapeHtml(run.removed)} removed here (${n} line${n === 1 ? '' : 's'})` : `${n} line${n === 1 ? '' : 's'} removed here`;
        body.append(row('line removed', '', `<span class="removed-note">${what}</span>`, null, mark()));
        return body;
    }
    return body;
}

const CLS = { ' ': 'ctx', '-': 'del', '+': 'add' };

// The diff, unified or side by side, as units.
function diffUnits(ctx) {
    const { data, newHtml, oldHtml } = ctx;
    const units = [];
    if (ui.layout === 'split') {
        for (const r of splitRows(data.hunks)) {
            if (r.kind === 'hunk') {
                units.push({ new: null, old: null, node: el('tr', { class: 'hunk' }, el('td', { colspan: '4' }, r.header)) });
                continue;
            }
            const side = (s, left) => (s
                ? [
                    el('td', { class: `num ${CLS[s.type]}`, id: left ? (s.type === '-' ? `O${s.line}` : null) : `L${s.line}` }, s.line),
                    el('td', { class: `src ${CLS[s.type]}`, html: (left ? oldHtml : newHtml)[s.line - 1] ?? '' }),
                ]
                : [el('td', { class: 'num empty' }), el('td', { class: 'src empty' })]);
            units.push({
                new: r.right?.line ?? null,
                old: r.left?.line ?? null,
                changed: r.left?.type === '-' || r.right?.type === '+',
                node: el('tr', { class: 'line', 'data-old': r.left?.line ?? null, 'data-new': r.right?.line ?? null }, ...side(r.left, true), ...side(r.right, false)),
            });
        }
        return units;
    }
    for (const r of unifiedRows(data.hunks)) {
        if (r.kind === 'hunk') {
            units.push({ new: null, old: null, node: el('tr', { class: 'hunk' }, el('td', { colspan: '3' }, r.header)) });
            continue;
        }
        units.push({
            new: r.type === '-' ? null : r.new,
            old: r.old,
            changed: r.type !== ' ',
            node: el('tr', { class: `line ${CLS[r.type]}`, id: r.type === '-' ? `O${r.old}` : `L${r.new}`, 'data-old': r.old, 'data-new': r.new },
                el('td', { class: 'num' }, r.old ?? ''),
                el('td', { class: 'num' }, r.new ?? ''),
                el('td', { class: 'src', html: (r.type === '-' ? oldHtml[r.old - 1] : newHtml[r.new - 1]) ?? '' })),
        });
    }
    return units;
}

// ---- documentation beside the code ----

function key(ctx, name) {
    return `${ctx.data.path}|${name}`;
}

function placeOf(ctx, name) {
    return docPlace(docPlaces.get(key(ctx, name)), narrow.matches ? 'inlined' : ui.docsPlace);
}

// Whether a block's documentation shows: as picked for it, else as picked
// for all, else open, except a block's own on a narrow screen.
function isOpen(ctx, block) {
    const closed = docClosed.get(key(ctx, block.name));
    if (closed != null) return !closed;
    if (docsAll) return docsAll === 'open';
    return !(narrow.matches && (block.lines ?? []).length);
}

// Open or close every block's documentation, in every file.
function setAllDocs(how) {
    docsAll = how;
    docClosed.clear();
    redrawView();
}

// Rendered only where the documentation can be; else its source.
function formOf(ctx, block) {
    // A free-standing docs section starts rendered, in either view.
    const dflt = !(block.lines ?? []).length ? 'rendered' : ctx.view === 'diff' ? ui.docsDiff : ui.docsFile;
    const form = docForm(docForms.get(key(ctx, block.name)), dflt, ctx.canDiff);
    return form === 'rendered' && renderedDocs(ctx, block) == null ? 'source' : form;
}

// Pick a block's place or form; the block stays where it is on screen.
async function choose(ctx, name, choices, value) {
    const find = () => document.querySelector(`.region[data-block="${CSS.escape(name)}"]`);
    const before = find()?.getBoundingClientRect().top;
    choices.set(key(ctx, name), value);
    await redrawView();
    const after = find()?.getBoundingClientRect().top;
    if (before != null && after != null) scrollBy(0, after - before);
}

function switchOf(ctx, block, values, current, choices, label) {
    return el('span', { class: 'switch doc-modes', role: 'radiogroup', 'aria-label': `${label} of the documentation of ${block.name}` },
        values.map(v => el('button', {
            type: 'button',
            role: 'radio',
            'aria-checked': String(v === current),
            class: v === current ? 'active' : null,
            disabled: v === 'diff' && !ctx.canDiff,
            onclick: () => choose(ctx, block.name, choices, v),
        }, v)));
}

// The bar over a block that has documentation: across, as a line. Clicking
// it opens or closes the documentation; its switches pick the place and form.
function docsBar(ctx, block, open, place, form) {
    // A free-standing docs section (no code) has nothing to sit beside.
    const free = !(block.lines ?? []).length;
    const name = block.name;
    return el('div', {
        class: `docs-bar ${open ? 'open' : ''}`,
        role: 'button',
        tabindex: '0',
        'aria-expanded': String(open),
        title: open ? 'Hide the documentation' : 'Show the documentation',
        onclick: e => {
            if (!e.target.closest('.doc-modes, button')) choose(ctx, name, docClosed, open);
        },
        onkeydown: e => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                e.preventDefault();
                choose(ctx, name, docClosed, open);
            }
        },
    },
    el('span', { class: 'twisty', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
    docsDot(ctx.docStatus?.(block)),
    el('span', { class: 'docs-name' }, free ? name : `Docs for ${name}`),
    // The switches and comment button show only while the documentation
    // does, at the bar's right end so they sit in the same place on every bar.
    open ? el('span', { class: 'docs-controls' },
        free ? null : switchOf(ctx, block, DOC_PLACES, place, docPlaces, 'Place'),
        switchOf(ctx, block, DOC_FORMS.filter(f => f !== 'rendered' || renderedDocs(ctx, block) != null), form, docForms, 'Form'),
        blockCommentButton(block)) : null);
}

// A dot before a docs bar's name when the change added, deleted or changed
// the documentation, colored as the tree colors files.
const DOT_TITLE = { added: 'Documentation added', deleted: 'Documentation removed', changed: 'Documentation changed' };

function docsDot(status) {
    if (!status) return null;
    return el('span', { class: `docs-dot ${status}`, title: DOT_TITLE[status], role: 'img', 'aria-label': DOT_TITLE[status] });
}

function isNewBlock(ctx, block) {
    return (ctx.data.breakdown ?? []).includes(block);
}

// The block's documentation rendered, or null when it cannot be.
function renderedDocs(ctx, block) {
    return sideDocs(ctx, block, isNewBlock(ctx, block));
}

// A block's documentation rendered from one side, new or old, made safe;
// null when it cannot be.
function sideDocs(ctx, block, isNew) {
    const side = isNew ? ctx.data : ctx.data.old;
    const path = isNew ? ctx.data.path : ctx.oldPath;
    const html = side.docs?.[block.name] ?? renderDocs(side.kind, docText(isNew ? ctx.newLines : ctx.oldLines, block), { path, block: block.name });
    return html == null ? null : safeDocs(html, side.kind, docTarget(ctx, side.kind, path));
}

// Rendered documentation with what changed marked, by file, revisions and
// block name.
const markedDocs = new Map();

// The block's documentation rendered, as shown: in delta mode, when the
// change changed it (its docs bar's dot, docStatus), with what changed
// from the old side's rendered documentation marked (docs.js
// markDocChanges). Documentation added or removed whole is not marked:
// the dot says so.
function shownDocs(ctx, block) {
    const html = renderedDocs(ctx, block);
    if (html == null || ctx.docStatus?.(block) !== 'changed') return html;
    const k = `${ctx.data.path}|${ctx.data.base}|${ctx.data.rev}|${block.name}`;
    if (!markedDocs.has(k)) {
        const named = n => (ctx.data.old?.breakdown ?? []).find(o => o.name === n);
        const oldBlock = (block.renamed_from && named(block.renamed_from)) || named(block.name);
        const old = oldBlock ? sideDocs(ctx, oldBlock, false) : null;
        markedDocs.set(k, old == null ? html : markDocChanges(html, old));
    }
    return markedDocs.get(k);
}

// ---- links in rendered documentation ----

// A link by name (data-ref) is resolved by the plugin of the file holding
// it (standards/PLUGINS.md, 6.4): to a file of the tree shown by its page
// module's resolve or its components rule, else to its registry
// (plugins.js resolveName, registryUrlOf).

// Where a link in the file's rendered documentation goes, for its href
// (docs.js safeDocs): a component in the tree to its file (sectionHrefs
// adds the block of its section once that file's breakdown is in), one not
// in it to its registry, a section of this file to its block. kind and
// path are the side's whose documentation holds the link.
function docTarget(ctx, kind, path) {
    return ({ ref, section }) => {
        if (!ref) {
            const block = sectionBlock(ctx.data.breakdown, section) ?? sectionBlock(ctx.data.old?.breakdown, section);
            return block ? { href: viewHref({ block: block.name }) } : null;
        }
        const to = resolveName(kind, ref, treePaths, path);
        if (to) return { href: viewHref({ path: to, block: null }) };
        const url = registryUrlOf(kind, ref, path, section);
        return url ? { href: url, external: true } : null;
    };
}

// The kind of the file shown, the side's whose documentation is shown.
function shownKind(data) {
    return data?.kind ?? data?.old?.kind ?? null;
}

// The links to a component's section in the tree, with that block in their
// href.
async function sectionHrefs(box) {
    for (const a of box.querySelectorAll('.rendered a.doc-link[data-ref][data-section][href^="#"]')) {
        const path = resolveName(shownKind(shownData), a.dataset.ref, treePaths, shownData?.path);
        const file = path && findFile(lastRoot, path);
        if (!file) continue;
        const data = await fileData(path, file.old_path ?? null);
        const block = sectionBlock(data?.breakdown, a.dataset.section);
        if (block) a.setAttribute('href', viewHref({ path, block: block.name }));
    }
}

// A link to documentation by name goes to that component's file in the
// review's tree, at the block its section names when there is one; one
// not in the tree opens at its registry, in a new tab, or is not followed
// when the plugin has none. A section link alone goes to the block of that
// name in the file shown, if any.
async function followDocLink(a) {
    const { ref, section } = a.dataset;
    if (!ref) {
        const block = sectionBlock(shownData?.breakdown, section) ?? sectionBlock(shownData?.old?.breakdown, section);
        if (block) go({ block: block.name });
        return;
    }
    const kind = shownKind(shownData);
    const files = (await treeData()).files.filter(f => f.blob);
    const path = resolveName(kind, ref, treePaths, shownData?.path);
    if (!path) {
        const url = registryUrlOf(kind, ref, shownData?.path, section);
        if (url) window.open(url, '_blank', 'noopener,noreferrer');
        return;
    }
    const file = files.find(f => f.path === path);
    const data = section ? await fileData(path, file.old_path ?? null) : null;
    go({ path, block: sectionBlock(data?.breakdown, section)?.name ?? null });
}

// A plain click (or Enter) on a link the view follows: followed here. A
// link to the web, or any other click (the middle button, Ctrl or Cmd), is
// the browser's: a new tab. A link with no href follows Enter itself.
function docLinkEvent(e) {
    const a = e.target.closest?.('#view .rendered a.doc-link');
    if (!a) return;
    if (e.type === 'keydown') {
        if (e.key !== 'Enter' || a.hasAttribute('href')) return;
    }
    else if (a.target === '_blank' || !plainClick(e)) return;
    e.preventDefault();
    followDocLink(a).catch(err => console.error(err));
}

// app.js, which this module's imports wait on, has not run yet: no $ here.
document.getElementById('view').addEventListener('click', docLinkEvent);
document.getElementById('view').addEventListener('keydown', docLinkEvent);
document.getElementById('view').addEventListener('click', codeLinkClick);
document.getElementById('view').addEventListener('click', toggleRemoved);
document.getElementById('view').addEventListener('keydown', toggleRemoved);

// The block's documentation as lines, { type, old, new }: its diff, or its
// source.
function docLines(ctx, block, form) {
    const isNew = isNewBlock(ctx, block);
    if (form === 'diff' && isNew) {
        const oldBlock = (ctx.data.old?.breakdown ?? []).find(b => b.name === (block.renamed_from ?? block.name));
        return docDiffRows(ctx.data.hunks, block, oldBlock);
    }
    return (block.doc_lines ?? []).flatMap(([a, z]) => Array.from({ length: z - a + 1 }, (_, i) => ({ type: ' ', old: isNew ? null : a + i, new: isNew ? a + i : null })));
}

function lineHtml(ctx, r) {
    return (r.new != null ? ctx.newHtml[r.new - 1] : ctx.oldHtml[r.old - 1]) ?? '';
}

// A block's documentation inlined, across: rendered, or as rows of the view's
// table at their own line numbers.
function inlinedDocs(ctx, block, form) {
    const html = form === 'rendered' ? shownDocs(ctx, block) : null;
    if (html != null) return { div: el('div', { class: 'docs-inline rendered', html }) };
    const body = el('tbody', { class: 'docs-inline' });
    for (const r of docLines(ctx, block, form)) {
        const cls = `line docs-inline ${r.type === ' ' ? '' : CLS[r.type]}`;
        const at = { 'data-new': r.new, 'data-old': r.old };
        if (ctx.view !== 'diff') body.append(row(cls, r.new ?? r.old, lineHtml(ctx, r), null, null, { new: r.new, old: r.old }));
        else if (ui.layout === 'split') {
            body.append(el('tr', { class: cls, ...at },
                el('td', { class: 'num' }, r.type !== '+' ? r.old ?? '' : ''), el('td', { class: 'src', html: r.type !== '+' ? lineHtml(ctx, r) : '' }),
                el('td', { class: 'num' }, r.type !== '-' ? r.new ?? '' : ''), el('td', { class: 'src', html: r.type !== '-' ? lineHtml(ctx, r) : '' })));
        }
        else body.append(el('tr', { class: cls, ...at }, el('td', { class: 'num' }, r.old ?? ''), el('td', { class: 'num' }, r.new ?? ''), el('td', { class: 'src', html: lineHtml(ctx, r) })));
    }
    return { body };
}

// A block's documentation beside it, in the right half.
function docsPanel(ctx, block, form) {
    const html = form === 'rendered' ? shownDocs(ctx, block) : null;
    const body = html != null
        ? el('div', { class: 'rendered', html })
        : el('table', { class: 'doc-lines' }, el('tbody', {}, docLines(ctx, block, form).map(r => el('tr', { class: `line ${CLS[r.type]}`, 'data-new': r.new, 'data-old': r.old },
            el('td', { class: 'num' }, r.new ?? r.old),
            el('td', { class: 'src', html: lineHtml(ctx, r) })))));
    return el('aside', { class: 'docs' }, body);
}

// The view's units in regions: a block's code under the bar of its
// documentation, which shows below the bar, beside the code or across above
// it, and a line pointing to a block where its documentation sits in the
// file.
function regions(ctx, units) {
    const blocks = ctx.data.breakdown ?? [];
    const oldBlocks = ctx.data.old?.breakdown ?? [];
    const tableClass = ctx.view === 'diff' ? `diff ${ui.layout === 'split' ? 'split' : 'unified'}` : 'code';
    const table = (us, head = null) => {
        const t = el('table', { class: tableClass }, head);
        let body = null;
        for (const u of us) {
            if (u.body) {
                t.append(u.body);
                body = null;
                continue;
            }
            if (!body) t.append(body = el('tbody'));
            body.append(u.node);
        }
        return el('div', { class: 'scroll' }, t);
    };

    // Blank lines that only separate pieces of documentation are left out.
    const isBlank = u => !u.changed && !u.body && u.new != null && !(ctx.newLines[u.new - 1] ?? '').trim();
    return arrangeGroups(dropDocGaps(groupUnits(units, blocks, oldBlocks), isBlank), orderOf(ctx)).map(g => {
        if (g.free) return freeSection(ctx, blocks.find(b => b.name === g.free) ?? oldBlocks.find(b => b.name === g.free), table, g.pointers);
        if (g.docs) return docsPointer(ctx, g);
        if (!g.code) return table(g.units);

        const block = blocks.find(b => b.name === g.code) ?? oldBlocks.find(b => b.name === g.code);
        const region = el('div', { class: 'region', 'data-block': block.name });
        if (!(block.doc_lines ?? []).length) {
            region.append(table(g.units));
            return region;
        }
        const open = isOpen(ctx, block);
        const place = placeOf(ctx, block.name);
        const form = formOf(ctx, block);
        region.append(docsBar(ctx, block, open, place, form), blockComments(ctx, block, isNewBlock(ctx, block) ? ctx.data.blob : ctx.data.old?.blob));
        if (!open) region.append(table(g.units));
        else if (place === 'inlined') {
            const docs = inlinedDocs(ctx, block, form);
            region.append(...(docs.div ? [docs.div, table(g.units)] : [table(g.units, docs.body)]));
        }
        else region.append(el('div', { class: 'with-docs' }, table(g.units), docsPanel(ctx, block, form)));
        return region;
    });
}

// Scroll to the block picked in the tree, and mark its lines.
function showBlock(data) {
    if (!state.block) return;
    const inNew = (data.breakdown ?? []).find(b => b.name === state.block);
    const block = inNew ?? (data.old?.breakdown ?? []).find(b => b.name === state.block);
    if (!block) return;
    const prefix = inNew ? 'L' : 'O';
    for (const [a, z] of block.lines ?? []) {
        for (let n = a; n <= z; n++) document.getElementById(`${prefix}${n}`)?.classList.add('picked');
    }
    const region = document.querySelector(`.region[data-block="${CSS.escape(block.name)}"]`);
    const first = (block.lines ?? [])[0]?.[0];
    (region ?? (first && document.getElementById(`${prefix}${first}`)))?.scrollIntoView({ block: 'start' });
}

// ---- free-standing documentation ----

const ORDER_LABEL = { first: 'Docs first', second: 'Docs second', inplace: 'Docs in place' };
// The order picked for a file, by path; else the header's default.
const docOrders = new Map();

function orderOf(ctx) {
    const o = docOrders.get(ctx.data.path) ?? ui.docsOrder;
    return DOC_ORDERS.includes(o) ? o : 'first';
}

// The switch over a file whose breakdown has documentation: where it goes.
function orderSwitch(data) {
    const hasDocs = [...(data.breakdown ?? []), ...(data.old?.breakdown ?? [])].some(b => (b.doc_lines ?? []).length);
    if (!hasDocs) return null;
    const current = docOrders.get(data.path) ?? ui.docsOrder;
    return el('span', { class: 'switch doc-order', role: 'radiogroup', 'aria-label': 'Where the documentation goes' },
        DOC_ORDERS.map(o => el('button', {
            type: 'button',
            role: 'radio',
            'aria-checked': String(o === current),
            class: o === current ? 'active' : null,
            onclick: () => {
                docOrders.set(data.path, o);
                redrawView();
            },
        }, ORDER_LABEL[o])));
}

// Buttons opening or closing every block's documentation at once.
function allDocsButtons(data) {
    const hasDocs = [...(data.breakdown ?? []), ...(data.old?.breakdown ?? [])].some(b => (b.doc_lines ?? []).length);
    if (!hasDocs) return null;
    return el('span', { class: 'switch all-docs', role: 'group', 'aria-label': 'All documentation' },
        el('button', { type: 'button', title: 'Show the documentation of every block', onclick: () => setAllDocs('open') }, 'Expand docs'),
        el('button', { type: 'button', title: 'Hide the documentation of every block', onclick: () => setAllDocs('closed') }, 'Collapse docs'));
}

// A line pointing to a block's documentation, shown where its code is not.
function docsPointer(ctx, g) {
    g.changed &&= !!ctx.data.old?.blob;
    return viewLink({ class: `docs-pointer ${g.changed ? 'changed' : ''}`, title: 'Go to the block these document' }, { block: g.docs }, () => go({ block: g.docs }),
        `[... Docs for ${g.docs}${g.changed ? ' (changed)' : ''} ...]`);
}

// A docs section of its own: its bar, then the documentation, rendered or as
// rows of the view's table, then the lines pointing to the blocks documented
// within it. Closing it hides them all.
function freeSection(ctx, block, table, pointers) {
    const region = el('div', { class: 'region free-docs', 'data-block': block.name });
    const open = isOpen(ctx, block);
    const form = formOf(ctx, block);
    region.append(docsBar(ctx, block, open, 'inlined', form), blockComments(ctx, block, isNewBlock(ctx, block) ? ctx.data.blob : ctx.data.old?.blob));
    if (!open) return region;
    const docs = inlinedDocs(ctx, block, form);
    region.append(docs.div ?? table([], docs.body), ...(pointers ?? []).map(p => docsPointer(ctx, p)));
    return region;
}
