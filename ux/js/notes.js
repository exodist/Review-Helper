// The agent's notes and the discussion on the page: flags beside the lines
// they concern, each opening a panel above its first line; comments under
// the lines, blocks, notes or review they are on; and the box to write one,
// which can also ask the agent for an explanation.
import { el, review, state, go, refresh, reloadReview, postJSON, prose, viewLink, treeData, fileData } from './app.js';
import { rangeOf } from './logic.js';
import { speakControls } from './speech.js';

// The flags whose panel is open, by note id.
export const openFlags = new Set();
// The threads closed to their bar, by the id of the comment that starts them.
const closedThreads = new Set();
// The places whose archived threads are shown: a file's path, or 'review'.
const showArchived = new Set();
// The comment box open: { key, anchor choices, kind }, and what is typed in
// boxes, by key, kept while the page lives.
let box = null;
const drafts = new Map();

const COLOR_WORD = { red: 'probably a problem', yellow: 'a reviewer may object' };

export function isFlag(note) {
    return note.color === 'red' || note.color === 'yellow';
}

// The note's anchors on a file's content.
export function anchorsOn(note, path, blob) {
    return (note.anchors ?? []).filter(a => a.path === path && a.blob === blob);
}

export function seenBy(note, who) {
    return (review.seen[note.id] ?? []).some(s => s.reviewer === who);
}

// A badge for a set of flags: their count, red when any is, and a dot when
// some are unseen by this reviewer.
export function flagBadge(flags) {
    if (!flags.length) return null;
    const red = flags.some(f => f.color === 'red');
    const unseen = flags.some(f => !seenBy(f, review.identity.reviewer));
    return el('span', { class: `badge flag-${red ? 'red' : 'yellow'}`, title: `${flags.length} flag${flags.length === 1 ? '' : 's'}${unseen ? ', some not seen by you' : ''}` },
        `⚑${flags.length}`, unseen ? el('span', { class: 'unseen-dot' }) : null);
}

// ---- comments ----

function commentsOn(match) {
    return review.discussion.filter(c => !c.parent && match(c.anchor ?? null));
}

function replies(c) {
    return review.discussion.filter(r => r.parent === c.id);
}

function when(t) {
    return new Date(t * 1000).toLocaleString();
}

function comment(c) {
    const mine = c.author === review.identity.reviewer;
    const node = el('div', { class: `comment ${c.status === 'resolved' ? 'resolved' : ''}` },
        el('div', { class: 'comment-head' },
            el('span', { class: 'author' }, c.author),
            el('span', { class: 'time' }, when(c.time)),
            c.kind === 'explain' ? el('span', { class: 'tag explain' }, 'asks for an explanation') : null,
            c.status === 'resolved' ? el('span', { class: 'tag' }, 'resolved') : null,
            mine ? el('button', { type: 'button', class: 'tool', onclick: () => setStatus(c, c.status === 'resolved' ? 'open' : 'resolved') }, c.status === 'resolved' ? 'reopen' : 'resolve') : null),
        prose(c.body),
        el('div', { class: 'replies' }, replies(c).map(comment)),
        c.parent ? null : replyBox(c));
    return node;
}

async function setStatus(c, status) {
    await write(() => postJSON(`api/comment/${encodeURIComponent(c.id)}`, { status }));
}

function replyBox(c) {
    const key = `reply:${c.id}`;
    if (box?.key !== key) return el('button', { type: 'button', class: 'tool reply', onclick: () => openBox({ key }) }, 'reply');
    return writeBox(key, [{ label: 'reply', anchor: null }], body => postJSON('api/comment', { body, parent: c.id }));
}

// Each comment that starts a thread, under a bar like the docs bar:
// clicking it opens or closes the thread; closed, only the bar shows.
// Archived threads show only where their place (a file's path, or 'review')
// has its archived threads shown.
export function thread(comments, place = null) {
    comments = comments.filter(c => !c.archived || showArchived.has(place));
    if (!comments.length) return null;
    return el('div', { class: 'thread' }, comments.map(c => {
        const open = !closedThreads.has(c.id);
        const count = 1 + replies(c).length;
        const toggle = () => {
            if (open) closedThreads.add(c.id);
            else closedThreads.delete(c.id);
            refresh();
        };
        const archive = el('button', {
            type: 'button',
            class: 'tool',
            title: c.archived ? 'Bring this discussion back' : 'Archive this discussion: hide it unless archived ones are shown',
            onclick: e => {
                e.stopPropagation();
                write(() => postJSON('api/archive', { comment: c.id, archived: !c.archived }));
            },
        }, c.archived ? 'restore' : 'archive');
        return el('div', { class: `thread-one ${c.archived ? 'archived' : ''}`, 'data-comment': c.id },
            el('div', {
                class: `thread-bar ${open ? 'open' : ''}`,
                role: 'button',
                tabindex: '0',
                'aria-expanded': String(open),
                title: open ? 'Hide this discussion' : 'Show this discussion',
                onclick: toggle,
                onkeydown: e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle();
                    }
                },
            },
            el('span', { class: 'twisty', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
            el('span', { class: 'author' }, c.author),
            el('span', { class: 'first-line' }, c.body.split('\n')[0]),
            c.kind === 'explain' ? el('span', { class: 'tag explain' }, 'asks for an explanation') : null,
            c.status === 'resolved' ? el('span', { class: 'tag' }, 'resolved') : null,
            c.archived ? el('span', { class: 'tag', title: `Archived by ${c.archived.by}` }, 'archived') : null,
            el('span', { class: 'count' }, `${count} comment${count === 1 ? '' : 's'}`),
            archive),
            open ? comment(c) : null);
    }));
}

// ---- the box to write a comment ----

export function openBox(b) {
    box = b;
    refresh();
}

function closeBox() {
    box = null;
    refresh();
}

async function write(send) {
    try {
        await send();
    }
    catch (e) {
        alert(e.message);
        return false;
    }
    await reloadReview();
    await refresh();
    return true;
}

// A box with a text area; choices of what the comment is on, when there are
// several; and buttons to send it as a comment or, where it is on code, as a
// request for an explanation.
function writeBox(key, choices, send, explain = false, prefer = 0) {
    const text = el('textarea', { rows: '3', placeholder: 'Write a comment', oninput: e => drafts.set(key, e.target.value) });
    text.value = drafts.get(key) ?? '';
    const pick = choices.length > 1
        ? el('select', { class: 'scope', 'aria-label': 'What the comment is on' }, choices.map((c, i) => el('option', { value: String(i), selected: i === prefer }, c.label)))
        : null;
    const chosen = () => choices[pick ? Number(pick.value) : 0];
    const send2 = async kind => {
        const body = text.value.trim() || (kind === 'explain' ? `Please explain ${chosen().label}.` : '');
        if (!body) return text.focus();
        if (await write(() => send(body, chosen().anchor, kind))) {
            drafts.delete(key);
            box = null;
            await refresh();
        }
    };
    const node = el('div', { class: 'write-box' },
        text,
        el('div', { class: 'write-tools' },
            pick ? el('label', {}, 'On ', pick) : null,
            el('button', { type: 'button', class: 'tool', onclick: () => send2('comment') }, 'Comment'),
            explain ? el('button', { type: 'button', class: 'tool explain', title: 'Ask the agent to explain what this is on: what it does, why, and how', onclick: () => send2('explain') }, 'Ask for an explanation') : null,
            el('button', { type: 'button', class: 'tool', onclick: closeBox }, 'Cancel')));
    queueMicrotask(() => text.isConnected && text.focus());
    return node;
}

// ---- in a file ----

// Decorate the view's rows: each flag's bar on its lines and icon on its
// first, its panel above that line when open, comments on lines under their
// last line, and the comment box where it is open. ctx is the view's
// (view.js); choicesAt(side, n) gives what a comment at a line can be on.
export function decorate(container, ctx, choicesAt) {
    const { data } = ctx;
    // A renamed file's old side is under its old path.
    const sides = [['new', data.blob, data.path], ['old', data.old?.blob, ctx.oldPath]].filter(([, blob]) => blob);
    const rowsAt = (side, n) => [...container.querySelectorAll(`tr[data-${side}="${n}"]`)];

    for (const [side, blob, path] of sides) {
        for (const note of review.notes.filter(isFlag)) {
            for (const a of anchorsOn(note, path, blob).filter(a => a.lines)) {
                let first = null;
                for (const [x, z] of a.lines) {
                    for (let n = x; n <= z; n++) {
                        for (const tr of rowsAt(side, n)) {
                            tr.classList.add(`flagged-${note.color}`);
                            first ??= tr;
                        }
                    }
                }
                if (!first) continue;
                first.cells[0].prepend(flagIcon(note));
                if (openFlags.has(note.id)) first.before(fullRow(first, flagPanel(note)));
            }
        }

        // Comments on lines (not on a block or note): under the last of their lines shown.
        for (const c of commentsOn(a => a?.path === path && a.blob === blob && a.lines && !a.block)) {
            const last = c.anchor.lines.flatMap(([x, z]) => Array.from({ length: z - x + 1 }, (_, i) => x + i)).reverse().map(n => rowsAt(side, n)[0]).find(Boolean);
            const shown = thread([c], data.path);
            if (last && shown) last.after(fullRow(last, shown));
        }
    }

    if (box?.side && box.path === data.path) {
        const tr = rowsAt(box.side, box.n)[0];
        const [, blob, path] = sides.find(([side]) => side === box.side) ?? [];
        if (tr && blob) {
            const choices = choicesAt(box.side, box.n);
            tr.after(fullRow(tr, writeBox(box.key, choices, (body, anchor, kind) => postJSON('api/comment', { body, kind, anchor: { path, blob, ...anchor } }), true, Math.min(box.prefer ?? 0, choices.length - 1))));
        }
    }
}

// Line numbers open the comment box under their line.
export function listenLines(container) {
    container.addEventListener('click', e => {
        const td = e.target.closest('td.num');
        if (!td || e.target.closest('button')) return;
        const tr = td.closest('tr');
        const side = tr.dataset.new ? 'new' : tr.dataset.old ? 'old' : null;
        if (!side) return;
        openBox({ key: `line:${side}:${tr.dataset[side]}`, path: state.path, side, n: Number(tr.dataset[side]) });
    });
}

function fullRow(like, content) {
    return el('tr', { class: 'note-row' }, el('td', { colspan: String(like.cells.length) }, content));
}

function flagIcon(note) {
    const seen = seenBy(note, review.identity.reviewer);
    const open = openFlags.has(note.id);
    return el('button', {
        type: 'button',
        class: `flag-icon flag-${note.color} ${seen ? 'seen' : ''}`,
        title: `${note.color} flag, ${COLOR_WORD[note.color]}: ${note.sentence}`,
        'aria-expanded': String(open),
        onclick: () => toggleFlag(note),
    }, '⚑');
}

export async function toggleFlag(note) {
    if (openFlags.has(note.id)) openFlags.delete(note.id);
    else {
        openFlags.add(note.id);
        if (!seenBy(note, review.identity.reviewer)) {
            await write(() => postJSON('api/seen', { note: note.id, seen: true }));
            return;
        }
    }
    await refresh();
}

export function flagPanel(note) {
    const seen = seenBy(note, review.identity.reviewer);
    const others = (review.seen[note.id] ?? []).map(s => s.reviewer);
    const key = `note:${note.id}`;
    return el('div', { class: `flag-panel flag-${note.color}`, 'data-note': note.id },
        el('div', { class: 'flag-head' },
            el('span', { class: `flag-color flag-${note.color}` }, `⚑ ${note.color}`),
            el('span', { class: 'kind' }, note.kind ?? 'other'),
            el('strong', {}, note.sentence),
            speakControls([note.sentence, note.detail].filter(Boolean).join('\n\n')),
            el('button', { type: 'button', class: 'tool', onclick: () => write(() => postJSON('api/seen', { note: note.id, seen: !seen })) }, seen ? 'Mark unseen' : 'Mark seen'),
            el('button', { type: 'button', class: 'tool close', title: 'Close', onclick: () => toggleFlag(note) }, '×')),
        note.detail ? prose(note.detail) : null,
        note.reason ? el('p', { class: 'reason' }, `Color changed: ${note.reason}`) : null,
        others.length ? el('p', { class: 'seen-by' }, `Seen by ${others.join(', ')}`) : null,
        thread(commentsOn(a => a?.note === note.id), placeOf(note)),
        box?.key === key
            ? writeBox(key, [{ label: 'this flag', anchor: { note: note.id } }], body => postJSON('api/comment', { body, anchor: { note: note.id } }))
            : el('button', { type: 'button', class: 'tool', onclick: () => openBox({ key }) }, 'comment'));
}

// The file's flags and comments the view does not show: on the whole file,
// on lines or a block it leaves out, or on another version of the file,
// which a comment can open at. Run once the view is drawn.
export function fileFlags(ctx) {
    const { data } = ctx;
    const shownBlobs = [data.blob, data.old?.blob].filter(Boolean);
    const paths = [data.path, ctx.oldPath];
    const why = (here, part) => (here ? (part ? `on ${part} not shown here` : 'on the whole file') : 'on another version of this file');
    const out = [];
    for (const note of review.notes.filter(isFlag)) {
        const mine = (note.anchors ?? []).filter(a => paths.includes(a.path));
        if (!mine.length) continue;
        const here = mine.filter(a => shownBlobs.includes(a.blob));
        if (here.some(a => a.lines && anyRow(ctx, a))) continue;
        out.push(el('div', { class: 'file-flag' },
            el('button', { type: 'button', class: `flag-icon flag-${note.color}`, onclick: () => toggleFlag(note) }, '⚑'),
            el('span', {}, note.sentence), el('span', { class: 'why' }, ` (${why(here.length, here.some(a => a.lines) && 'lines')})`),
            openFlags.has(note.id) ? flagPanel(note) : null));
    }
    const drawn = new Set([...document.querySelectorAll('#view .thread-one[data-comment]')].map(t => t.dataset.comment));
    for (const c of commentsOn(a => paths.includes(a?.path))) {
        const shown = thread([c], data.path);
        if (drawn.has(c.id) || !shown) continue;
        const here = shownBlobs.includes(c.anchor.blob);
        out.push(el('div', { class: 'file-comment' },
            el('span', { class: 'why' }, `A comment ${why(here, c.anchor.lines ? 'lines' : c.anchor.block && 'a block')}`),
            here ? null : el('button', { type: 'button', class: 'link', onclick: () => openVersion(c.anchor.path, c.anchor.blob, c.anchor.block, c.id) }, 'show it where it was written'),
            shown));
    }
    return out.length ? el('div', { class: 'file-flags' }, out) : null;
}

// Open a file where a content of it (blob) shows, so what is anchored to it
// shows in place, scrolled to the comment id when given: in the commits
// shown when they show it (in the diff view when only their old side does),
// else at the newest commit of the review holding it, or at its start, the
// old side of its first commit, in the diff view. A path a commit renamed is
// opened under its new name, whose old side holds it. Says so when no
// commit of the review has it, and that it is searching while it looks.
export async function openVersion(path, blob, block = null, id = null) {
    const open = (at, changes) => {
        if (id) jumpTo = `.thread-one[data-comment="${CSS.escape(id)}"]`;
        go({ path: at, block: block ?? null, ...changes });
    };
    // The file at revisions: path itself, or the file renamed from it.
    const entry = tree => tree.files.find(f => f.path === path) ?? tree.files.find(f => f.old_path === path);
    let busy = null;
    try {
        const shown = entry(await treeData());
        const now = shown ? await fileData(shown.path, shown.old_path ?? null).catch(() => null) : null;
        if (now?.blob === blob && shown.path === path) return open(path, {});
        // The diff view draws the old side.
        if (now?.old?.blob === blob && (shown.old_path ?? shown.path) === path) return open(shown.path, { view: 'diff' });

        busy = el('div', { class: 'busy-note', role: 'status' }, 'Finding that version…');
        document.body.append(busy);
        const commits = review.target.commits;
        const has = async rev => (await treeData({ rev, base: null })).files.some(f => f.path === path && f.blob === blob);
        for (let i = commits.length - 1; i >= 0; i--) {
            if (await has(commits[i].revision)) return open(path, { mode: 'delta', from: i, to: i });
        }
        const { base: start, rev: first } = commits.length ? rangeOf(review.target, 0, 0) : {};
        if (start && await has(start)) {
            const renamed = entry(await treeData({ rev: first, base: start }));
            return open(renamed?.path ?? path, { mode: 'delta', from: 0, to: 0, view: 'diff' });
        }
        busy.remove();
        alert(`That version of ${path} is no longer in the review's commits.`);
    }
    catch (e) {
        busy?.remove();
        alert(e.message);
    }
    finally {
        busy?.remove();
    }
}

function anyRow(ctx, a) {
    const side = a.blob === ctx.data.blob ? 'new' : 'old';
    return a.lines.some(([x, z]) => {
        for (let n = x; n <= z; n++) if (document.querySelector(`#view tr[data-${side}="${n}"]`)) return true;
        return false;
    });
}

// Comments on a block's documentation, rendered, with the box to add one.
export function blockComments(ctx, block, isNew) {
    const [blob, path] = isNew ? [ctx.data.blob, ctx.data.path] : [ctx.data.old?.blob, ctx.oldPath];
    const key = `block:${block.name}`;
    const comments = commentsOn(a => a?.path === path && a.blob === blob && a.block === block.name && !a.lines);
    const writing = box?.key === key && box.path === ctx.data.path;
    return el('div', { class: 'block-comments' },
        thread(comments, ctx.data.path),
        writing
            ? writeBox(key, [{ label: `the documentation of ${block.name}`, anchor: { block: block.name } }], (body, anchor, kind) => postJSON('api/comment', { body, kind, anchor: { path, blob, ...anchor } }), true)
            : null);
}

export function blockCommentButton(block) {
    return el('button', { type: 'button', class: 'tool comment-docs', title: 'Comment on this documentation', onclick: e => {
        e.stopPropagation();
        openBox({ key: `block:${block.name}`, path: state.path });
    } }, 'comment');
}

// ---- the summary ----

function where(note) {
    const a = (note.anchors ?? []).at(-1);
    if (!a) return null;
    const lines = a.lines ? ':' + a.lines.map(([x, z]) => (x === z ? x : `${x}-${z}`)).join(',') : '';
    // A link to the file: a plain click opens it at the note, with its
    // panel; a new tab opens the file.
    return viewLink({ class: 'link where' }, { path: a.path, block: null }, () => {
        openFlags.add(note.id);
        flagJump(note.id);
        go({ path: a.path, block: null });
    }, a.path + lines);
}

export function summaryNotes() {
    const flags = review.notes.filter(isFlag);
    const journal = review.notes.filter(n => !isFlag(n));
    const sections = [];
    for (const color of ['red', 'yellow']) {
        const these = flags.filter(f => f.color === color);
        if (!these.length) continue;
        sections.push(el('section', { class: 'flags' },
            el('h3', {}, el('span', { class: `flag-color flag-${color}` }, '⚑'), ` ${color === 'red' ? 'Red' : 'Yellow'} flags: ${COLOR_WORD[color]} (${these.length})`),
            el('ul', {}, these.map(f => el('li', { class: seenBy(f, review.identity.reviewer) ? 'seen' : 'unseen' },
                el('button', { type: 'button', class: 'link', onclick: () => toggleFlag(f) }, f.sentence), ' ', where(f),
                openFlags.has(f.id) && !(f.anchors ?? []).length ? flagPanel(f) : null)))));
    }

    const key = 'review';
    sections.push(el('section', { class: 'discussion' },
        el('h3', {}, 'Discussion ', archivedToggle('review')),
        thread(commentsOn(a => !a), 'review'),
        box?.key === key
            ? writeBox(key, [{ label: 'the review', anchor: null }], body => postJSON('api/comment', { body }))
            : el('button', { type: 'button', class: 'tool', onclick: () => openBox({ key }) }, 'comment on the review'),
        codeComments()));

    if (journal.length) {
        sections.push(el('section', { class: 'journal' },
            el('h3', {}, 'Journal'),
            el('p', { class: 'hint' }, 'What the agent noted for your information; it probably needs no attention.'),
            journal.map(n => el('details', {}, el('summary', {}, n.sentence),
                el('p', { class: 'meta' }, n.kind ?? 'other', ' ', where(n)),
                n.resolved ? el('p', { class: 'resolved' }, `Was a ${n.resolved.color} flag, resolved: ${n.resolved.reason}`) : null,
                n.detail ? prose(n.detail) : null,
                thread(commentsOn(a => a?.note === n.id), 'review')))));
    }
    return sections;
}

// Comments on code anywhere, so every comment can be found from here.
function codeComments() {
    const on = commentsOn(a => a?.path);
    if (!on.length) return null;
    return el('div', { class: 'code-comments' }, el('h4', {}, 'On code'),
        el('ul', {}, on.map(c => el('li', {},
            viewLink({ class: 'link where' }, { path: c.anchor.path, block: c.anchor.block ?? null }, () => openVersion(c.anchor.path, c.anchor.blob, c.anchor.block, c.id),
                c.anchor.path + (c.anchor.lines ? ':' + c.anchor.lines.map(([x, z]) => (x === z ? x : `${x}-${z}`)).join(',') : '') + (c.anchor.block ? ` (${c.anchor.block})` : '')),
            ` ${c.author}: `, c.body.split('\n')[0], replies(c).length ? ` (${replies(c).length} repl${replies(c).length === 1 ? 'y' : 'ies'})` : ''))));
}

// What a link jumped to, a flag's panel or a comment's thread, to scroll to
// once its file shows: a selector.
let jumpTo = null;

export function flagJump(id) {
    jumpTo = `.flag-panel[data-note="${CSS.escape(id)}"]`;
}

export function scrollToJump() {
    if (!jumpTo) return;
    document.querySelector(`#view ${jumpTo}`)?.scrollIntoView({ block: 'center' });
    jumpTo = null;
}

// ---- archived threads ----

// Where a note's threads belong: the file its last anchor is on, or the
// review.
function placeOf(note) {
    return (note?.anchors ?? []).at(-1)?.path ?? 'review';
}

// The place of a thread: its file, the file of the flag it is on, or the
// review (for the review, or a journal entry).
function threadPlace(c) {
    const a = c.anchor;
    if (!a) return 'review';
    if (a.note) {
        // A journal entry (a resolved flag, say) shows in the summary.
        const note = review.notes.find(n => n.id === a.note);
        return note?.color ? placeOf(note) : 'review';
    }
    return a.path;
}

// A button showing or hiding a place's archived threads, with how many
// there are; nothing when there are none.
// A renamed file's threads on its old path (oldPlace) count with it.
export function archivedToggle(place, oldPlace = null) {
    const n = review.discussion.filter(c => !c.parent && c.archived && [place, oldPlace].includes(threadPlace(c))).length;
    if (!n) return null;
    const places = [place, oldPlace].filter(Boolean);
    // Shown only when every place is, so one click shows them all.
    const on = places.every(p => showArchived.has(p));
    return el('button', {
        type: 'button',
        class: `tool archived-toggle ${on ? 'active' : ''}`,
        'aria-pressed': String(on),
        title: on ? 'Hide the archived discussions' : 'Show the archived discussions',
        onclick: () => {
            for (const p of places) {
                if (on) showArchived.delete(p);
                else showArchived.add(p);
            }
            refresh();
        },
    }, `Archived (${n})`);
}
