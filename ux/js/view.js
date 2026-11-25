// The view on the right: the commits shown when no file is picked, else the
// file. In delta mode a changed file shows as the file, its changed lines
// tinted, each change able to show its diff in place; or as its diff.
import hljs from './languages.js';
import { $, el, state, ui, go, review, shown, fileData, contentUrl, switchGroup } from './app.js';
import { highlightLines, changeRuns, fileSegments, unifiedRows, splitRows, statusClass } from './logic.js';

// The changes shown as their diff, by file and revisions: a set of run
// indexes.
const openRuns = new Map();

const STATUS = { A: 'added', D: 'deleted', M: 'changed', R: 'renamed' };

export async function renderView(root) {
    const view = $('view');
    if (!state.path) return view.replaceChildren(overview());

    const file = findFile(root, state.path);
    if (!file) return view.replaceChildren(el('p', { class: 'missing' }, `${state.path} is not in these commits.`));
    const data = await fileData(file.path, file.old_path ?? null);
    view.replaceChildren(fileHead(file, data), el('div', { class: 'scroll' }, fileBody(file, data)));
    showBlock(data);
}

function findFile(dir, path) {
    return dir.files.find(f => f.path === path) ?? dir.dirs.map(d => findFile(d, path)).find(Boolean) ?? null;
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
        el('p', { class: 'hint' }, 'Pick a file in the tree.'));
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
    const head = el('div', { class: 'file-head' },
        el('h2', { class: `path ${delta ? statusClass(file.status) : ''}` }, file.path),
        what ? el('span', { class: 'what' }, what) : null,
        canDiff(file, data) && file.status !== 'D' && file.status !== 'A' ? tabs : null);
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
    if (diffs && (file.status === 'D' || state.view === 'diff')) return diffTable(data);
    return codeTable(data, diffs ? changeRuns(data.hunks) : []);
}

function lines(side, kind) {
    return side?.content != null ? highlightLines(hljs, side.content, kind) : [];
}

function row(cls, num, html, id = null, extra = null) {
    return el('tr', { class: cls, id }, el('td', { class: 'num' }, num ?? ''), el('td', { class: 'mark' }, extra), el('td', { class: 'src', html }));
}

// The file as it is, each change tinted with a toggle to show its diff in
// its place, the rest of the file around it as it was.
function codeTable(data, runs) {
    const newHtml = lines(data, data.kind);
    const oldHtml = runs.length ? lines(data.old, data.old?.kind ?? data.kind) : [];
    const key = `${data.path}|${data.base}|${data.rev}`;
    const open = openRuns.get(key) ?? new Set();
    openRuns.set(key, open);

    const table = el('table', { class: 'code' });
    for (const seg of fileSegments(newHtml.length, runs)) {
        if (seg.lines) {
            const body = el('tbody', {});
            for (let n = seg.lines[0]; n <= seg.lines[1]; n++) body.append(row('line', n, newHtml[n - 1], `L${n}`));
            table.append(body);
            continue;
        }
        const i = runs.indexOf(seg.run);
        const showDiff = open.has(i);
        const toggle = el('button', {
            type: 'button',
            class: 'run-toggle',
            title: showDiff ? 'Show the code as it is now' : 'Show what changed here',
            'aria-pressed': String(showDiff),
            onclick: () => {
                if (open.has(i)) open.delete(i);
                else open.add(i);
                table.replaceWith(codeTable(data, runs));
            },
        }, showDiff ? (seg.run.new ? 'now' : 'hide') : 'diff');
        table.append(runBody(seg.run, showDiff, newHtml, oldHtml, toggle));
    }
    return table;
}

// One change: its new lines tinted, or its diff (removed lines then added
// ones). A change that only removes lines shows as a line saying so.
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
        body.append(row('line removed', '', `<span class="removed-note">${n} line${n === 1 ? '' : 's'} removed here</span>`, null, mark()));
        return body;
    }
    for (let n = run.new[0]; n <= run.new[1]; n++) body.append(row('line chg', n, newHtml[n - 1], `L${n}`, mark()));
    return body;
}

function diffTable(data) {
    const newHtml = lines(data, data.kind);
    const oldHtml = lines(data.old, data.old?.kind ?? data.kind);
    const htmlOf = (type, n) => (type === '-' ? oldHtml[n - 1] : newHtml[n - 1]) ?? '';
    const cls = { ' ': 'ctx', '-': 'del', '+': 'add' };

    if (ui.layout === 'split') {
        const table = el('table', { class: 'diff split' });
        for (const r of splitRows(data.hunks)) {
            if (r.kind === 'hunk') {
                table.append(el('tr', { class: 'hunk' }, el('td', { colspan: '4' }, r.header)));
                continue;
            }
            const side = (s, left) => (s
                ? [
                    el('td', { class: `num ${cls[s.type]}`, id: left ? (s.type === '-' ? `O${s.line}` : null) : `L${s.line}` }, s.line),
                    el('td', { class: `src ${cls[s.type]}`, html: (left ? oldHtml : newHtml)[s.line - 1] ?? '' }),
                ]
                : [el('td', { class: 'num empty' }), el('td', { class: 'src empty' })]);
            table.append(el('tr', { class: 'line' }, ...side(r.left, true), ...side(r.right, false)));
        }
        return table;
    }

    const table = el('table', { class: 'diff unified' });
    for (const r of unifiedRows(data.hunks)) {
        if (r.kind === 'hunk') {
            table.append(el('tr', { class: 'hunk' }, el('td', { colspan: '3' }, r.header)));
            continue;
        }
        table.append(el('tr', { class: `line ${cls[r.type]}`, id: r.type === '-' ? `O${r.old}` : `L${r.new}` },
            el('td', { class: 'num' }, r.old ?? ''),
            el('td', { class: 'num' }, r.new ?? ''),
            el('td', { class: 'src', html: htmlOf(r.type, r.type === '-' ? r.old : r.new) })));
    }
    return table;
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
    const first = (block.lines ?? [])[0]?.[0];
    const target = first && (document.getElementById(`${prefix}${first}`) ?? [...document.querySelectorAll('tr.picked')][0]);
    target?.scrollIntoView({ block: 'start' });
}
