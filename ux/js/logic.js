// Pure functions used by the page. No DOM access, so node tests can load them.

export function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Split highlighter output into one HTML string per source line. A span that
// crosses a newline is closed at the end of the line and reopened on the next,
// so every line is balanced on its own.
export function splitHighlighted(html) {
    const lines = [];
    const open = [];
    let cur = '';
    const re = /(<span[^>]*>)|(<\/span>)|([^<]+)/g;
    let m;
    while ((m = re.exec(html))) {
        if (m[1]) {
            open.push(m[1]);
            cur += m[1];
        }
        else if (m[2]) {
            open.pop();
            cur += m[2];
        }
        else {
            const parts = m[3].split('\n');
            cur += parts[0];
            for (let i = 1; i < parts.length; i++) {
                lines.push(cur + '</span>'.repeat(open.length));
                cur = open.join('') + parts[i];
            }
        }
    }
    lines.push(cur + '</span>'.repeat(open.length));
    return lines;
}

// Highlight a whole file once and return its lines as HTML; lines[0] is
// line 1. lang is the highlight.js language (the file's plugin's
// highlighter, plugins.js highlighterOf); null, or one hljs does not
// have, is plain.
export function highlightLines(hljs, text, lang) {
    if (text.endsWith('\n')) text = text.slice(0, -1);
    return highlightText(hljs, text, lang);
}

// Text's lines as HTML, a last empty line kept.
function highlightText(hljs, text, lang) {
    if (!lang || !hljs?.getLanguage(lang)) return text.split('\n').map(escapeHtml);
    return splitHighlighted(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
}

// Diff rows. Hunk lines are { type: ' '|'-'|'+', text, old, new }.
function hunkHeader(h) {
    return `@@ -${h.old_start},${h.old_count} +${h.new_start},${h.new_count} @@`;
}

export function unifiedRows(hunks) {
    const rows = [];
    for (const h of hunks) {
        rows.push({ kind: 'hunk', header: hunkHeader(h) });
        for (const l of h.lines) rows.push({ kind: 'line', type: l.type, old: l.old ?? null, new: l.new ?? null, text: l.text });
    }
    return rows;
}

// Side by side: context lines fill both sides; a run of removals followed by
// a run of additions is paired row by row, the longer run against blanks.
export function splitRows(hunks) {
    const rows = [];
    for (const h of hunks) {
        rows.push({ kind: 'hunk', header: hunkHeader(h) });
        const lines = h.lines;
        let i = 0;
        while (i < lines.length) {
            const l = lines[i];
            if (l.type === ' ') {
                rows.push({
                    kind: 'pair',
                    left:  { type: ' ', line: l.old, text: l.text },
                    right: { type: ' ', line: l.new, text: l.text },
                });
                i++;
                continue;
            }
            const del = [];
            const add = [];
            while (i < lines.length && lines[i].type === '-') del.push(lines[i++]);
            while (i < lines.length && lines[i].type === '+') add.push(lines[i++]);
            for (let k = 0; k < Math.max(del.length, add.length); k++) {
                const d = del[k];
                const a = add[k];
                rows.push({
                    kind: 'pair',
                    left:  d ? { type: '-', line: d.old, text: d.text } : null,
                    right: a ? { type: '+', line: a.new, text: a.text } : null,
                });
            }
        }
    }
    return rows;
}

// Agent text: blank-line separated paragraphs; lines starting "- " or "* "
// form bullet lists. Returns [{ type: 'p', text } | { type: 'ul', items }].
export function textBlocks(text) {
    const blocks = [];
    for (const chunk of String(text ?? '').split(/\n\s*\n/)) {
        let para = [];
        let list = null;
        const flush = () => {
            if (para.length) blocks.push({ type: 'p', text: para.join(' ') });
            para = [];
        };
        for (const raw of chunk.split('\n')) {
            const line = raw.trim();
            if (!line) continue;
            const m = /^[-*]\s+(.*)$/.exec(line);
            if (m) {
                flush();
                if (!list) blocks.push(list = { type: 'ul', items: [] });
                list.items.push(m[1]);
            }
            else if (list && /^\s/.test(raw)) list.items[list.items.length - 1] += ' ' + line;
            else {
                list = null;
                para.push(line);
            }
        }
        flush();
    }
    return blocks;
}

// Split inline text on backticks: [{ code: bool, text }].
export function inlineCode(text) {
    return String(text).split('`').map((t, i) => ({ code: i % 2 === 1, text: t })).filter(p => p.text !== '');
}

// Voices for the picker: on-device first, then online ones, labelled. The
// default is an on-device voice, the first matching the page language if
// any; with only online voices there is none, so the reader picks one.
export function orderVoices(voices, lang) {
    const local = voices.filter(v => v.localService);
    const online = voices.filter(v => !v.localService);
    const list = [
        ...local.map(v => ({ voice: v, label: `${v.name} (${v.lang})` })),
        ...online.map(v => ({ voice: v, label: `${v.name} (${v.lang}) (online: text leaves this machine)` })),
    ];
    const base = String(lang || '').toLowerCase().split('-')[0];
    const matches = x => String(x.voice.lang).toLowerCase().split(/[-_]/)[0] === base;
    const dflt = list.find(x => x.voice.localService && matches(x)) || list.find(x => x.voice.localService) || null;
    return { list, dflt };
}

// Agent prose as speech reads it, one sentence each: its paragraphs and
// bullets (textBlocks) with Markdown's markers gone (backticks, emphasis,
// headings, quotes, a link's target), and `::` and `->` read as a pause, so
// `Foo::Bar->new` is "Foo, Bar, new" (none where punctuation or an end is
// already). Sentences end at . ! or ? and a space; one longer than
// SPEECH_MAX is cut at ; : or , and failing that between words: Chrome's
// online voices stop an utterance at about 15 seconds, and 140 characters
// take about 13 at the slowest speed offered (0.75x).
export const SPEECH_MAX = 140;

export function speechSentences(text) {
    const lines = String(text ?? '').split('\n').map(l => l.replace(/^\s*(?:#+|>+)\s+/, ''));
    const clean = s => s
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/`+/g, '')
        .replace(/(\*\*|__|\*|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
        .replace(/(^|\s)_(?=\S)(.+?)(?<=\S)_(?=$|[\s.,;:!?)])/g, '$1$2')
        .replace(/\s*(?:::|->)\s*/g, '\u0001')
        .replace(/([.!?;:,])\u0001+/g, '$1 ')
        .replace(/\u0001+(?=[.!?;:,])/g, '')
        .replace(/^\u0001+|\u0001+$/g, '')
        .replace(/\u0001+/g, ', ')
        .replace(/\s+/g, ' ')
        .trim();
    return textBlocks(lines.join('\n'))
        .flatMap(b => (b.type === 'p' ? [b.text] : b.items))
        .flatMap(t => clean(t).split(/(?<=[.!?])\s+/))
        .flatMap(s => shortSpeech(s, /(?<=[;:,])\s+/))
        .flatMap(s => shortSpeech(s, /\s+/))
        .filter(s => /\w/.test(s));
}

// Text in pieces of at most SPEECH_MAX characters where it can be, cut
// where sep matches and packed back together up to that length.
function shortSpeech(s, sep) {
    if (s.length <= SPEECH_MAX) return [s];
    const out = [];
    for (const part of s.split(sep)) {
        if (out.length && out.at(-1).length + 1 + part.length <= SPEECH_MAX) out[out.length - 1] += ' ' + part;
        else out.push(part);
    }
    return out;
}

// ---- the tree ----

// Files ({ path, status, old_path }) as a tree of directories. A directory
// is { name, path, dirs: [], files: [], changed }, changed when anything
// under it has a status.
export function buildTree(files) {
    const root = { name: '', path: '', dirs: [], files: [], changed: false };
    const dirs = new Map([['', root]]);
    const dirOf = path => {
        if (dirs.has(path)) return dirs.get(path);
        const cut = path.lastIndexOf('/');
        const parent = dirOf(cut < 0 ? '' : path.slice(0, cut));
        const dir = { name: path.slice(cut + 1), path, dirs: [], files: [], changed: false };
        parent.dirs.push(dir);
        dirs.set(path, dir);
        return dir;
    };
    for (const file of files) {
        const cut = file.path.lastIndexOf('/');
        const dir = dirOf(cut < 0 ? '' : file.path.slice(0, cut));
        dir.files.push({ ...file, name: file.path.slice(cut + 1) });
        if (!file.status) continue;
        for (let p = dir.path; ; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') {
            dirs.get(p).changed = true;
            if (p === '') break;
        }
    }
    return root;
}

// A directory's entries in the order the tree shows them: directories and
// files mixed, A-Z by name without a file's extension, so Foo.pm and Foo/
// sit together (the file first); in 'changed' order, what changed comes
// first.
export function treeEntries(dir, order) {
    const stem = e => (e.file ? e.name.replace(/(?<=.)\.[^.]*$/, '') : e.name);
    const byName = (a, b) => stem(a).localeCompare(stem(b)) || (a.file ? 0 : 1) - (b.file ? 0 : 1) || a.name.localeCompare(b.name);
    const entries = [
        ...dir.dirs.map(d => ({ dir: d, name: d.name, changed: d.changed })),
        ...dir.files.map(f => ({ file: f, name: f.name, changed: !!f.status })),
    ].sort(byName);
    if (order !== 'changed') return entries;
    return [...entries.filter(e => e.changed), ...entries.filter(e => !e.changed)];
}

// The tree color for a file status.
export function statusClass(status) {
    return { A: 'added', D: 'deleted', M: 'changed', R: 'changed' }[status] ?? '';
}

// The directories holding a path, outermost first: 'a/b/c.txt' gives
// ['a', 'a/b'].
export function parentDirs(path) {
    const parts = path.split('/').slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

// ---- what changed in a file ----

// Each run of removed then added lines in the hunks, as
// { old: [first, last] | null, new: [first, last] | null, at, lines }:
// the lines it removes and adds, and the new line it sits before (for a
// run that only removes, where the removed lines were).
export function changeRuns(hunks) {
    const runs = [];
    for (const h of hunks ?? []) {
        // With no new lines, a hunk's new_start is the line before it.
        let next = h.new_count === 0 ? h.new_start + 1 : h.new_start;
        let run = null;
        for (const l of h.lines) {
            if (l.type === ' ') {
                run = null;
                next = l.new + 1;
                continue;
            }
            if (!run) runs.push(run = { old: null, new: null, at: next, lines: [] });
            run.lines.push(l);
            if (l.type === '-') run.old = run.old ? [run.old[0], l.old] : [l.old, l.old];
            else {
                run.new = run.new ? [run.new[0], l.new] : [l.new, l.new];
                next = l.new + 1;
            }
        }
    }
    return runs;
}

// A file of count lines in the order the page shows it: runs of unchanged
// lines, { lines: [first, last] }, and the change runs, { run }, each at
// its place.
export function fileSegments(count, runs) {
    const segs = [];
    let line = 1;
    const plain = to => {
        if (to >= line) segs.push({ lines: [line, to] });
        line = Math.max(line, to + 1);
    };
    for (const run of [...runs].sort((a, b) => (a.new?.[0] ?? a.at) - (b.new?.[0] ?? b.at))) {
        plain((run.new?.[0] ?? run.at) - 1);
        segs.push({ run });
        if (run.new) line = run.new[1] + 1;
    }
    plain(count);
    return segs;
}

export function rangesOverlap(first, last, ranges) {
    return (ranges ?? []).some(([a, b]) => first <= b && last >= a);
}

// How the change treats a block's documentation, for the dot on its bar:
// added (the block had none before, or is new), deleted (an old block's,
// gone), changed (a run touches it, on either side), or null (unchanged, or
// no documentation). isNew says which breakdown the block is from; status
// is the file's. Without an old breakdown, documentation is changed or not.
export function docStatus(block, isNew, oldBlocks, runs, status) {
    if (!(block.doc_lines ?? []).length) return null;
    if (!isNew) return 'deleted';
    if (status === 'A') return 'added';
    const named = n => (oldBlocks ?? []).find(o => o.name === n);
    const old = (block.renamed_from && named(block.renamed_from)) || named(block.name);
    if (oldBlocks && !(old?.doc_lines ?? []).length) return 'added';
    const touchesNew = runs.some(r => (r.new
        ? rangesOverlap(r.new[0], r.new[1], block.doc_lines)
        : block.doc_lines.some(([a, z]) => r.at > a && r.at <= z)));
    const touchesOld = old && runs.some(r => r.old && rangesOverlap(r.old[0], r.old[1], old.doc_lines));
    return touchesNew || touchesOld ? 'changed' : null;
}

// Each block of a file's breakdown with how the change treats it: added
// (not in the old breakdown), changed (a run touches its lines or
// documentation), or unchanged; and the old blocks the file no longer has,
// deleted. A block naming its old name in renamed_from is that block,
// renamed. Without an old breakdown a block is changed or unchanged only.
// status is the file's, an added file's blocks all being added.
export function blockStatuses(blocks, oldBlocks, runs, status) {
    const oldNames = new Set((oldBlocks ?? []).map(b => b.name));
    const oldName = b => (b.renamed_from && oldNames.has(b.renamed_from) ? b.renamed_from : b.name);
    const newNames = new Set((blocks ?? []).map(oldName));
    const touches = b => runs.some(r => {
        const ranges = [...(b.lines ?? []), ...(b.doc_lines ?? [])];
        if (r.new) return rangesOverlap(r.new[0], r.new[1], ranges);
        return ranges.some(([a, z]) => r.at > a && r.at <= z);
    });
    const touchesOld = b => runs.some(r => r.old && rangesOverlap(r.old[0], r.old[1], [...(b.lines ?? []), ...(b.doc_lines ?? [])]));
    const of = new Map();
    for (const b of blocks ?? []) {
        if (status === 'A' || (oldBlocks && !oldNames.has(oldName(b)))) of.set(b.name, 'added');
        else if (oldName(b) !== b.name || touches(b) || (oldBlocks ?? []).some(o => o.name === oldName(b) && touchesOld(o))) of.set(b.name, 'changed');
        else of.set(b.name, 'unchanged');
    }
    const deleted = (oldBlocks ?? []).filter(b => status === 'D' || !newNames.has(b.name));
    return { of, deleted };
}

// The block whose code holds a line, or null.
export function blockAt(blocks, line) {
    return (blocks ?? []).find(b => (b.lines ?? []).some(([a, z]) => line >= a && line <= z)) ?? null;
}

// ---- what is shown ----

// The revisions a choice of commits stands for: { base, rev }. from and to
// are indexes into the review's commits (from <= to); the base is the
// parent of from's commit, or the review's start for the first.
export function rangeOf(target, from, to) {
    const commits = target.commits;
    if (!commits.length) return { base: target.start, rev: target.head };
    const first = commits[from] ?? commits[0];
    const last = commits[to] ?? commits.at(-1);
    return { base: from <= 0 ? target.start : first.parents[0] ?? target.start, rev: last.revision };
}

// The page's state in the URL fragment: which commits (from and to, indexes
// into the review's commits), the mode (delta or asis), the view (file or
// diff), the file and block shown, and the guide or flag walk step (walk
// is new or all, for a walk). Defaults are left out.
export function emptyState(commits = 0) {
    return { from: 0, to: Math.max(0, commits - 1), mode: 'delta', view: 'file', path: null, block: null, step: null, walk: null };
}

export function encodeState(s, commits = 0) {
    const d = emptyState(commits);
    const p = new URLSearchParams();
    if (s.from !== d.from || s.to !== d.to) p.set('c', `${s.from}-${s.to}`);
    if (s.mode !== d.mode) p.set('m', s.mode);
    if (s.view !== d.view) p.set('v', s.view);
    if (s.path) p.set('f', s.path);
    if (s.block) p.set('b', s.block);
    if (s.step != null) p.set('g', String(s.step));
    if (s.step != null && s.walk) p.set('w', s.walk);
    return p.toString().replace(/%2F/g, '/');
}

export function decodeState(hash, commits = 0) {
    const s = emptyState(commits);
    const p = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
    const c = /^(\d+)-(\d+)$/.exec(p.get('c') ?? '');
    if (c) {
        const last = Math.max(0, commits - 1);
        s.from = Math.min(Number(c[1]), last);
        s.to = Math.min(Math.max(Number(c[2]), s.from), last);
    }
    if (p.get('m') === 'asis') s.mode = 'asis';
    if (p.get('v') === 'diff') s.view = 'diff';
    s.path = p.get('f') || null;
    s.block = s.path && p.get('b') || null;
    if (/^\d+$/.test(p.get('g') ?? '')) {
        s.step = Number(p.get('g'));
        s.walk = ['new', 'all'].includes(p.get('w')) ? p.get('w') : null;
    }
    return s;
}

// "user@host · repo", or null when the server gives no identity.
export function identityLine(identity) {
    if (!identity) return null;
    const who = [identity.user, identity.host].filter(Boolean).join('@');
    const line = [who, identity.repo].filter(Boolean).join(' · ');
    return line || null;
}

// ---- documentation beside the code ----

// Where a block's documentation shows, under its bar: beside the block, or
// inlined above it, across; and in what form: rendered, its source lines, or
// its diff.
export const DOC_PLACES = ['beside', 'inlined'];
export const DOC_FORMS = ['rendered', 'source', 'diff'];

// The place a block's documentation shows in: the reader's choice for it,
// else the default.
export function docPlace(chosen, dflt) {
    return DOC_PLACES.includes(chosen) ? chosen : DOC_PLACES.includes(dflt) ? dflt : 'beside';
}

// The form likewise, the default being the view's; diff only where there is
// an old side.
export function docForm(chosen, dflt, canDiff) {
    const form = DOC_FORMS.includes(chosen) ? chosen : DOC_FORMS.includes(dflt) ? dflt : 'rendered';
    return form === 'diff' && !canDiff ? 'rendered' : form;
}

function inRanges(line, ranges) {
    return line != null && (ranges ?? []).some(([a, z]) => line >= a && line <= z);
}

// The block whose code, or whose documentation, holds a line.
function ownerOf(line, blocks, field) {
    return (blocks ?? []).find(b => inRanges(line, b[field])) ?? null;
}

// The rows of a view grouped for showing documentation beside the code. A
// unit is a row or a change, { new, old, changed }: its first line on each
// side (null where it has none). Units of a block's code group as { code:
// name, units }; units of its documentation as one { docs: name, changed }
// per stretch, which the page shows as a line pointing to the block; the
// documentation of a block with no code (a free-standing docs section) as
// { free: name, changed }; the rest as { units }. Each docs or free group
// appears once, where its block's documentation starts (blocks sharing
// documentation each get one, in breakdown order): the section shows
// all of it there, so its later stretches (such as the lines between a
// chapter's items) fold into it. A line pointing to a block's docs that sit
// within a section's span, such as an item of a chapter, goes in that
// section's pointers, to show and hide with it. A unit with a new line is
// placed by the new breakdown, one with only an old line by the old.
export function groupUnits(units, blocks, oldBlocks) {
    const groups = [];
    const docGroups = new Map();
    const span = b => [Math.min(...b.doc_lines.map(r => r[0])), Math.max(...b.doc_lines.map(r => r[1]))];
    const sectionAround = (line, list) => list.find(b => !(b.lines ?? []).length && (b.doc_lines ?? []).length
        && line >= span(b)[0] && line <= span(b)[1] && docGroups.has(`free\0${b.name}`));
    for (const u of units) {
        const [line, list] = u.new != null ? [u.new, blocks] : [u.old, oldBlocks];
        const code = ownerOf(line, list, 'lines');
        // Blocks may share documentation, so a line may document several.
        const docs = code ? [] : list.filter(b => inRanges(line, b.doc_lines));
        const last = groups.at(-1);
        if (docs.length) {
            for (const doc of docs) {
                const kind = (doc.lines ?? []).length ? 'docs' : 'free';
                const id = `${kind}\0${doc.name}`;
                const seen = docGroups.get(id);
                if (seen) seen.changed ||= !!u.changed;
                else {
                    const g = { [kind]: doc.name, changed: !!u.changed };
                    docGroups.set(id, g);
                    const section = kind === 'docs' ? sectionAround(line, list) : null;
                    if (section) docGroups.get(`free\0${section.name}`).pointers.push(g);
                    else groups.push(kind === 'free' ? { ...g, pointers: [] } : g);
                    if (kind === 'free') docGroups.set(id, groups.at(-1));
                }
            }
        }
        else if (code) {
            if (last?.code === code.name) last.units.push(u);
            else groups.push({ code: code.name, units: [u] });
        }
        else if (last?.units && !last.code) last.units.push(u);
        else groups.push({ units: [u] });
    }
    return groups;
}

// A block's documentation as a diff, from the file's hunks: its lines now,
// as context or added, with the lines removed from its old documentation
// before the line they sat before. [{ type, old, new }].
export function docDiffRows(hunks, block, oldBlock) {
    const added = new Set();
    const removed = [];
    for (const h of hunks ?? []) {
        let next = h.new_count === 0 ? h.new_start + 1 : h.new_start;
        for (const l of h.lines) {
            if (l.type === '+') added.add(l.new);
            if (l.type === '-' && inRanges(l.old, oldBlock?.doc_lines)) removed.push({ type: '-', old: l.old, new: null, at: next });
            if (l.type !== '-') next = l.new + 1;
        }
    }
    const rows = [];
    let r = 0;
    for (const [a, z] of block?.doc_lines ?? []) {
        for (let n = a; n <= z; n++) {
            while (r < removed.length && removed[r].at <= n) rows.push(strip(removed[r++]));
            rows.push({ type: added.has(n) ? '+' : ' ', old: null, new: n });
        }
    }
    while (r < removed.length) rows.push(strip(removed[r++]));
    return rows;
}

function strip({ type, old, new: n }) {
    return { type, old, new: n };
}

// The text of a block's documentation, from the file's lines.
export function docText(lines, block) {
    return (block?.doc_lines ?? []).map(([a, z]) => lines.slice(a - 1, z).join('\n')).join('\n');
}

// The stretches of a file of count lines that are highlighted apart, so a
// quote left open in one (an apostrophe in documentation) cannot color the
// next: each range of a block's code or documentation, and each stretch
// between them. [[first, last], ...] in order, covering every line.
export function chunkRanges(count, blocks) {
    const starts = new Set([1]);
    for (const b of blocks ?? []) {
        for (const [a, z] of [...(b.lines ?? []), ...(b.doc_lines ?? [])]) {
            starts.add(a);
            starts.add(z + 1);
        }
    }
    const sorted = [...starts].filter(n => n >= 1 && n <= count).sort((a, b) => a - b);
    return sorted.map((a, i) => [a, (sorted[i + 1] ?? count + 1) - 1]);
}

// A file's lines as HTML, each chunk (chunkRanges) highlighted on its own.
export function highlightChunks(hljs, text, lang, blocks) {
    if (text.endsWith('\n')) text = text.slice(0, -1);
    const lines = text.split('\n');
    if (!(blocks ?? []).length) return highlightLines(hljs, text, lang);
    return chunkRanges(lines.length, blocks).flatMap(([a, z]) => highlightText(hljs, lines.slice(a - 1, z).join('\n'), lang));
}

// Change runs split where they join different blocks: git pairs any removed
// lines with the added lines after them, so a sub deleted next to a new one
// reads as one change. Each line's block (a removed line's in the old
// breakdown, an added line's in the new, a renamed block counting as the
// one it was) makes a run of its own, in order; a run left only removing
// lines sits before the run's first added line. A run that removes lines of
// one block only carries its name as `removed`.
export function splitRuns(runs, blocks, oldBlocks) {
    const ownerOld = l => ownerOf(l.old, oldBlocks, 'lines')?.name ?? ownerOf(l.old, oldBlocks, 'doc_lines')?.name ?? '';
    const ownerNew = l => {
        const b = ownerOf(l.new, blocks, 'lines') ?? ownerOf(l.new, blocks, 'doc_lines');
        return b ? (b.renamed_from ?? b.name) : '';
    };
    const out = [];
    for (const run of runs) {
        // Only a change that both removes and adds lines can pair unrelated ones.
        if (!run.old || !run.new) {
            out.push(run);
            continue;
        }
        const groups = new Map();
        for (const l of run.lines) {
            const k = l.type === '-' ? ownerOld(l) : ownerNew(l);
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(l);
        }
        if (groups.size < 2) {
            out.push(run);
            continue;
        }
        for (const [k, lines] of groups) {
            const old = lines.filter(l => l.type === '-').map(l => l.old);
            const add = lines.filter(l => l.type === '+').map(l => l.new);
            const part = {
                old: old.length ? [old[0], old.at(-1)] : null,
                new: add.length ? [add[0], add.at(-1)] : null,
                at: add.length ? add[0] : run.new?.[0] ?? run.at,
                lines,
            };
            if (!add.length && k && !(blocks ?? []).some(b => (b.renamed_from ?? b.name) === k)) part.removed = k;
            out.push(part);
        }
    }
    return out;
}

// ---- links in rendered documentation ----

// Whether a link's target may be followed out of the page: http and https
// only.
export function webLink(href) {
    return /^https?:\/\//i.test(String(href ?? ''));
}

// ---- the link rules of rendered documentation (standards/API.md, docs) ----

// What a link of rendered documentation is, from its data-ref, data-section
// and href (after the sanitizer): { ref, section } a link the view follows,
// by name to a component (ref, with section when one is named) or to a
// section of the same document; { href } a web link, http or https only;
// null any other link, shown only as its text. Absent and empty values are
// null.
export function docLink({ ref = null, section = null, href = null } = {}) {
    ref ||= null;
    section ||= null;
    if (ref || section) return { ref, section };
    return webLink(href) ? { href } : null;
}

// The class a code element of rendered documentation keeps: its first
// language-X, X made only of letters, digits, _, +, #, . and -, which names
// an example's language for highlighting; null when it has none.
export function codeClass(value) {
    return String(value ?? '').split(/\s+/).find(c => /^language-[A-Za-z0-9_+#.-]+$/.test(c)) ?? null;
}

// ---- name to file, and the registry (standards/PLUGINS.md, 5.4, 5.5) ----

// Code-point order of two strings.
function byCodePoint(a, b) {
    const x = [...a];
    const y = [...b];
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
        if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0);
    }
    return x.length - y.length;
}

// Whether a name's first segment may start after the directories before
// it (dirs, a list of names) by a components rule's roots: 'any'
// anywhere; 'lowercase' at the top or after a directory whose name does
// not start with an ASCII capital; a list of directory paths, right under
// one of them.
function rootFits(roots, dirs) {
    if (roots === 'any') return true;
    if (roots === 'lowercase') return !dirs.length || !/^[A-Z]/.test(dirs.at(-1));
    if (Array.isArray(roots)) return roots.some(r => String(r).replace(/^\/+|\/+$/g, '') === dirs.join('/'));
    return false;
}

// Every name the review's paths answer to by a plugin's components rule
// ({ separator, extensions, roots, prefer_under }), each to its file, as a
// Map: a path with one of the extensions (the end of its name, compared
// exactly) left out, its segments from a root to the end joined by the
// separator. When several paths answer to one name, the first by: the
// extension's place in the rule, then a path under a prefer_under
// directory, then the shorter path, then code-point order. Perl's rule
// makes lib/Foo/Bar.pm Foo::Bar's and lib::Foo::Bar's file, not Bar's.
export function componentIndex(rule, paths) {
    const index = new Map();
    const sep = rule?.separator;
    const exts = Array.isArray(rule?.extensions) ? rule.extensions.filter(e => typeof e === 'string' && e) : [];
    if (typeof sep !== 'string' || !sep || !exts.length) return index;
    const prefer = new Set(Array.isArray(rule.prefer_under) ? rule.prefer_under : []);
    const rank = new Map();
    const before = (a, b) => {
        const [x, y] = [rank.get(a), rank.get(b)];
        return x[0] - y[0] || x[1] - y[1] || a.length - b.length || byCodePoint(a, b);
    };
    for (const p of paths ?? []) {
        exts.forEach((ext, place) => {
            if (!p.endsWith(ext) || p.length === ext.length) return;
            const parts = p.slice(0, -ext.length).split('/');
            if (parts.some(s => s === '')) return;
            const key = `${place}\0${p}`;
            rank.set(key, [place, parts.slice(0, -1).some(d => prefer.has(d)) ? 0 : 1]);
            for (let i = parts.length - 1; i >= 0; i--) {
                if (!rootFits(rule.roots, parts.slice(0, i))) continue;
                const name = parts.slice(i).join(sep);
                const had = index.get(name);
                if (!had || before(key, had) < 0) index.set(name, key);
            }
        });
    }
    for (const [name, key] of index) index.set(name, key.slice(key.indexOf('\0') + 1));
    return index;
}

// The file of the review's paths a name answers to by a components rule
// (componentIndex), or null.
export function componentPath(rule, name, paths) {
    if (!name) return null;
    return componentIndex(rule, paths).get(String(name)) ?? null;
}

// A name percent-encoded as a registry URL wants it: every character but
// ASCII letters, digits, -, ., _, ~ and those in keep, as UTF-8.
function registryEncode(value, keep) {
    let out = '';
    for (const ch of String(value)) {
        if (/^[A-Za-z0-9._~-]$/.test(ch) || keep.includes(ch)) out += ch;
        else {
            for (const b of new TextEncoder().encode(ch)) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
        }
    }
    return out;
}

// A component's documentation at a plugin's registry ({ url, section,
// keep }): url with {name} the name percent-encoded (registryEncode, keep
// left as they are), and when a section is named and the registry has a
// section template, that appended, {section} encoded without keep. Null
// when the registry has no https url template or no name is given.
export function registryLink(registry, name, section = null) {
    const url = registry?.url;
    if (typeof url !== 'string' || !/^https:\/\//i.test(url) || !name) return null;
    const keep = typeof registry.keep === 'string' ? registry.keep : '';
    let out = url.replaceAll('{name}', registryEncode(name, keep));
    if (section && typeof registry.section === 'string') out += registry.section.replaceAll('{section}', registryEncode(section, ''));
    return out;
}

// The block a link's section names: the one of that name, else the first
// whose name matches it but for case. Null when none does.
export function sectionBlock(blocks, section) {
    if (!section) return null;
    const list = blocks ?? [];
    const lower = section.toLowerCase();
    return list.find(b => b.name === section) ?? list.find(b => String(b.name).toLowerCase() === lower) ?? null;
}

// ---- the guide and the flag walk ----

// The page state a guide step's target asks for: its file and block, its
// view, and, for a target naming a commit, that commit alone (else every
// commit). target: { path, block, view, commit }.
export function stepState(target, commits) {
    const i = target?.commit ? commits.findIndex(c => c.revision === target.commit || c.revision.startsWith(target.commit)) : -1;
    const last = Math.max(0, commits.length - 1);
    return {
        from: i >= 0 ? i : 0,
        to: i >= 0 ? i : last,
        mode: target?.mode === 'asis' ? 'asis' : 'delta',
        view: target?.view === 'diff' ? 'diff' : 'file',
        path: target?.path ?? null,
        block: target?.path ? target.block ?? null : null,
    };
}

// The flags a walk goes through, in order: red first, then by path and
// line; for a walk of new ones, only those unseen by the reviewer (seen:
// note id => [{ reviewer }]).
export function walkOrder(notes, seen, reviewer, walk) {
    const place = n => {
        const a = (n.anchors ?? []).at(-1);
        return [a?.path ?? '', a?.lines?.[0]?.[0] ?? 0];
    };
    return notes
        .filter(n => n.color === 'red' || n.color === 'yellow')
        .filter(n => walk !== 'new' || !(seen[n.id] ?? []).some(s => s.reviewer === reviewer))
        .sort((a, b) => {
            if (a.color !== b.color) return a.color === 'red' ? -1 : 1;
            const [pa, la] = place(a);
            const [pb, lb] = place(b);
            return pa.localeCompare(pb) || la - lb;
        });
}

// The file contents a reviewer has viewed, as a set of blobs, from every
// reviewer's marks (seen_files: blob => [{ reviewer }]).
export function viewedBlobs(seenFiles, reviewer) {
    return new Set(Object.entries(seenFiles ?? {}).filter(([, marks]) => marks.some(m => m.reviewer === reviewer)).map(([blob]) => blob));
}

// The content a file in the tree shows: its blob at the revision shown, or
// for a deleted file, its blob before (oldBlobs: path => blob); null when
// neither is known.
export function shownBlob(file, oldBlobs) {
    return file.blob ?? oldBlobs?.get(file.path) ?? null;
}

// Whether the reviewer has viewed the content a file shows. A file whose
// content is not known has nothing to view, so it counts as viewed.
export function fileViewed(file, viewed, oldBlobs) {
    const blob = shownBlob(file, oldBlobs);
    return !blob || viewed.has(blob);
}

// The paths in a tree (buildTree) not yet viewed: each file whose shown
// content the reviewer has not viewed, and each directory with such a file
// anywhere under it.
export function unviewedPaths(root, viewed, oldBlobs) {
    const paths = new Set();
    const walk = dir => {
        let any = false;
        for (const f of dir.files) {
            if (fileViewed(f, viewed, oldBlobs)) continue;
            paths.add(f.path);
            any = true;
        }
        for (const d of dir.dirs) if (walk(d)) any = true;
        if (any && dir.path !== '') paths.add(dir.path);
        return any;
    };
    walk(root);
    return paths;
}

// Where a file's documentation goes: first, before the code; second, after
// it; or in place. Free-standing docs sections and the lines pointing to a
// block's docs move; a block's code, with its own docs, stays.
export const DOC_ORDERS = ['first', 'second', 'inplace'];

export function arrangeGroups(groups, order) {
    if (order !== 'first' && order !== 'second') return groups;
    const docs = groups.filter(g => g.free || g.docs);
    const code = groups.filter(g => !g.free && !g.docs);
    return order === 'first' ? [...docs, ...code] : [...code, ...docs];
}

// The groups without the runs of blank lines that only separate pieces of
// documentation: a group of unchanged blank lines (isBlank) whose
// neighbors are documentation, a free-standing section or a line pointing to
// a block's docs, or the start or end of the file.
export function dropDocGaps(groups, isBlank) {
    const docish = g => !g || g.free || g.docs;
    return groups.filter((g, i) => {
        if (!g.units || g.code || !g.units.every(isBlank)) return true;
        const prev = groups[i - 1];
        const next = groups[i + 1];
        return !(docish(prev) && docish(next) && (prev || next));
    });
}

// ---- links ----

// Whether a click on a link is a plain left click, which the page follows in
// place; any other (middle button, Ctrl, Cmd, Shift or Alt held) is left to
// the browser, which opens the link in a new tab or window.
export function plainClick(e) {
    return (e.button ?? 0) === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntity(e) {
    const m = /^&(?:#x([0-9a-f]+)|#(\d+)|(\w+));$/i.exec(e);
    if (!m) return e;
    if (m[1]) return String.fromCodePoint(parseInt(m[1], 16));
    if (m[2]) return String.fromCodePoint(Number(m[2]));
    return ENTITY[m[3]] ?? e;
}

// The zone a highlighter's open spans put a character in (linkRefs).
function zoneOf(classes) {
    if (classes.some(c => /\bhljs-(?:comment|doctag|quote)\b/.test(c))) return 'c';
    if (classes.some(c => /\bhljs-(?:string|regexp|subst)\b/.test(c))) return 's';
    if (classes.some(c => /\bhljs-(?:variable|number|symbol)\b/.test(c))) return 'o';
    return ' ';
}

// A highlighted line (balanced HTML, as splitHighlighted makes) with the
// component names a plugin's findRefs finds in it as links (code links,
// standards/PLUGINS.md section 6.5). findRefs(text, zones) gets the line's
// text and its zones, one character per character of text: ' ' code, 'c'
// a comment, 's' a string, 'o' anything else not to look into (a
// variable, a number), from the highlighter's classes; it returns
// [{ start, end, name, how }] in order, not overlapping. resolve(name,
// how, ref) gives the link's attributes ({ href, ... }) or null for none.
// A name is linked only where it lies within one stretch of text between
// tags; a ref out of order, overlapping one before it or outside the text
// is left out. Tags are never looked into.
export function linkRefs(html, findRefs, resolve) {
    let text = '';
    let zones = '';
    const from = [];
    const to = [];
    const seg = [];
    const open = [];
    const re = /(<span([^>]*)>)|(<\/span>)|(<[^>]*>)|([^<]+)/g;
    let m;
    let n = 0;
    while ((m = re.exec(html))) {
        if (m[1]) open.push(m[2]);
        else if (m[3]) open.pop();
        else if (m[5]) {
            const zone = zoneOf(open);
            const ent = /&[#\w]+;|[^&]|&/gu;
            let e;
            while ((e = ent.exec(m[5]))) {
                const ch = e[0].length > 1 ? decodeEntity(e[0]) : e[0];
                for (let k = 0; k < ch.length; k++) {
                    from.push(m.index + e.index);
                    to.push(m.index + e.index + e[0].length);
                    seg.push(n);
                }
                text += ch;
                zones += zone.repeat(ch.length);
            }
            n++;
        }
    }
    let out = '';
    let last = 0;
    let end = 0;
    for (const r of findRefs(text, zones) ?? []) {
        if (!Number.isInteger(r?.start) || !Number.isInteger(r?.end) || r.start < end || r.end <= r.start || r.end > text.length) continue;
        end = r.end;
        if (seg[r.start] !== seg[r.end - 1]) continue;
        const attrs = resolve(r.name, r.how, r);
        if (!attrs?.href) continue;
        const a = from[r.start];
        const z = to[r.end - 1];
        const tag = Object.entries(attrs).filter(([, v]) => v != null).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
        out += html.slice(last, a) + `<a${tag}>` + html.slice(a, z) + '</a>';
        last = z;
    }
    return out + html.slice(last);
}

// ---- what changed in rendered documentation ----

// Text as compared: whitespace runs as one space, none at the ends.
export function normText(text) {
    return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// The words of a text, each { text, start, end } (its offsets in the
// text): a run of letters, digits and _, or one other character that is
// not whitespace (punctuation stands alone). Whitespace is no word.
export function wordTokens(text) {
    const out = [];
    for (const m of String(text ?? '').matchAll(/[\p{L}\p{N}\p{M}_]+|[^\p{L}\p{N}\p{M}_\s]/gu)) {
        out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    }
    return out;
}

// Past this many cells (old length times new length) the longest common
// subsequence is not looked for, and nothing is paired.
const LCS_MAX = 4e6;

// The longest common subsequence of two lists by eq(a, b): the pairs of
// indexes [i, j] it matches, in order; null when the lists are too long.
function lcsPairs(a, b, eq) {
    const n = a.length;
    const m = b.length;
    if (n * m > LCS_MAX) return null;
    const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) len[i][j] = eq(a[i], b[j]) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
    const out = [];
    for (let i = 0, j = 0; i < n && j < m;) {
        if (eq(a[i], b[j]) && len[i][j] === len[i + 1][j + 1] + 1) out.push([i++, j++]);
        else if (len[i + 1][j] >= len[i][j + 1]) i++;
        else j++;
    }
    return out;
}

// How alike two texts are, from 0 to 1: twice the words they share in
// order over the words of both (two empty texts are alike).
export function textSimilarity(a, b) {
    const x = wordTokens(a).map(t => t.text);
    const y = wordTokens(b).map(t => t.text);
    if (!x.length && !y.length) return 1;
    const common = lcsPairs(x, y, (p, q) => p === q);
    return common ? (2 * common.length) / (x.length + y.length) : 0;
}

// Texts at least this alike are one element changed, not one removed and
// another added.
export const DOC_SIMILAR = 0.5;

// What changed between the old and the new elements of rendered
// documentation, given their texts in order: a list of operations, in the
// order to show them, each { op, old, new } with the elements' indexes:
// 'same' (the same text once normalized, normText), 'changed' (an old and
// a new element paired: where the texts differ, in order, at least
// DOC_SIMILAR alike, textSimilarity), 'added' (new only, old null),
// 'removed' (old only, new null). Within a stretch of change, a removed
// element comes before the added ones at the same place.
export function docElementDiff(oldTexts, newTexts) {
    const a = oldTexts.map(normText);
    const b = newTexts.map(normText);
    const same = lcsPairs(a, b, (p, q) => p === q) ?? [];
    const out = [];
    let i = 0;
    let j = 0;
    const region = (iz, jz) => {
        const olds = a.slice(i, iz);
        const news = b.slice(j, jz);
        const pairs = lcsPairs(olds, news, (p, q) => textSimilarity(p, q) >= DOC_SIMILAR) ?? [];
        let x = 0;
        let y = 0;
        for (const [pi, pj] of [...pairs, [olds.length, news.length]]) {
            for (; x < pi; x++) out.push({ op: 'removed', old: i + x, new: null });
            for (; y < pj; y++) out.push({ op: 'added', old: null, new: j + y });
            if (pi < olds.length) out.push({ op: 'changed', old: i + x++, new: j + y++ });
        }
        i = iz;
        j = jz;
    };
    for (const [si, sj] of same) {
        region(si, sj);
        out.push({ op: 'same', old: i++, new: j++ });
    }
    region(a.length, b.length);
    return out;
}

// Matched pairs of a common subsequence moved so each run of unmatched
// tokens on one side (side: 0 the old, 1 the new) starts at a word where
// it can: where the word matched before a run is the run's last token,
// that one is matched instead, and the run starts at the word. Of the
// equally long matchings, this one keeps a word that starts what was
// added with it ("the sum, ..." added before "the site", not "sum, ...
// the"). Punctuation is not moved this way.
function slideRuns(pairs, tokens, side) {
    const out = pairs.map(p => [...p]);
    for (let t = out.length - 1; t >= 0; t--) {
        const at = out[t][side];
        const next = t + 1 < out.length ? out[t + 1][side] : tokens.length;
        if (next - 1 > at && tokens[at].text === tokens[next - 1].text && /[\p{L}\p{N}_]/u.test(tokens[at].text)) out[t][side] = next - 1;
    }
    return out;
}

// The words added to a text and taken from it: { inserted, deleted }, each
// a list of [start, end) offsets, inserted in the new text and deleted in
// the old one. Words next to each other in one run make one range, the
// whitespace between them included; whitespace alone never differs. null
// when the texts are too long to compare.
export function wordDiff(oldText, newText) {
    const x = wordTokens(oldText);
    const y = wordTokens(newText);
    let common = lcsPairs(x.map(t => t.text), y.map(t => t.text), (p, q) => p === q);
    if (!common) return null;
    common = slideRuns(slideRuns(common, y, 1), x, 0);
    const runs = (tokens, kept) => {
        const out = [];
        let prev = -2;
        tokens.forEach((t, k) => {
            if (kept.has(k)) return;
            if (prev === k - 1 && out.length) out.at(-1)[1] = t.end;
            else out.push([t.start, t.end]);
            prev = k;
        });
        return out;
    };
    return {
        inserted: runs(y, new Set(common.map(([, q]) => q))),
        deleted: runs(x, new Set(common.map(([p]) => p))),
    };
}
