// The page: a browser of the repository at a review's commits. The header
// picks the commits and the mode, the tree on the left the file and block,
// and the view on the right shows the file. Everything shown is in the URL
// fragment (logic.js encodeState), so back, forward and reload restore it.
import { buildTree, decodeState, encodeState, identityLine, rangeOf, inlineCode, textBlocks, plainClick, DOC_PLACES, DOC_FORMS, DOC_ORDERS } from './logic.js';
import { renderTree, markViewed } from './tree.js';
import { renderView } from './view.js';
import { setupGuide, afterDraw } from './guide.js';
import { setupSpeech } from './speech.js';
import { loadPlugins } from './plugins.js';

// Per-browser conveniences. Storage can be unavailable (private mode, blocked
// site data); the page must still work, so failures fall back to defaults.
export const pref = {
    get(key, dflt) {
        try { return localStorage.getItem('review-helper.' + key) ?? dflt }
        catch { return dflt }
    },
    set(key, val) {
        try { localStorage.setItem('review-helper.' + key, val) }
        catch { /* not remembered */ }
    },
};

export const $ = id => document.getElementById(id);

export function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v == null || v === false) continue;
        if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (k === 'html') node.innerHTML = v;
        else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
    return node;
}

export function inline(text) {
    return inlineCode(text).map(p => (p.code ? el('code', {}, p.text) : p.text));
}

export function prose(text) {
    return el('div', { class: 'prose' }, textBlocks(text).map(b =>
        b.type === 'p' ? el('p', {}, inline(b.text)) : el('ul', {}, b.items.map(i => el('li', {}, inline(i))))));
}

// The review as /api/review gives it, and what is shown now.
export let review = null;
export let state = null;
export const ui = {
    order: pref.get('order', 'az'),
    layout: pref.get('layout', 'unified'),
    docsOrder: pref.get('docs-order', 'first'),
    docsPlace: pref.get('docs-place', 'beside'),
    docsFile: pref.get('docs-file', 'rendered'),
    docsDiff: pref.get('docs-diff', 'diff'),
    // The review's files, or the whole repository. Not remembered, so a
    // large repository's page always opens without waiting for every file.
    scope: 'review',
};

// Files outside the review open when the review's tree was drawn this
// session (the browser tab), which the review's tree shows too. Kept here
// as well, so a tab that cannot store them still shows them until it
// reloads.
const ALSO_KEY = 'review-helper.also';
const also = (() => {
    try { return JSON.parse(sessionStorage.getItem(ALSO_KEY)) ?? [] }
    catch { return [] }
})();

function addAlso(path) {
    also.push(path);
    try { sessionStorage.setItem(ALSO_KEY, JSON.stringify(also)) }
    catch { /* not remembered */ }
}

const cache = new Map();

export async function getJSON(url) {
    if (!cache.has(url)) {
        cache.set(url, fetch(url).then(async res => {
            if (!res.ok) throw new Error(`${url}: ${res.status} ${(await res.json().catch(() => ({}))).error ?? res.statusText}`);
            return res.json();
        }));
    }
    return cache.get(url).catch(e => {
        cache.delete(url);
        throw e;
    });
}

// The revisions shown: the commits picked, and in delta mode the base to
// compare with.
export function shown() {
    const { base, rev } = rangeOf(review.target, state.from, state.to);
    return { rev, base: state.mode === 'delta' ? base : null };
}

function query(params) {
    return new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
}

// The tree at the revisions shown, or at others: in the review scope its
// files and those opened from outside it, with every path.
export function treeData(revs = shown()) {
    const params = new URLSearchParams(query(revs));
    if (ui.scope === 'review') {
        params.set('scope', 'review');
        for (const path of also) params.append('also', path);
    }
    return getJSON('api/tree?' + params);
}

export function fileData(path, oldPath = null) {
    return getJSON('api/file?' + query({ ...shown(), path, old_path: oldPath }));
}

export function contentUrl(rev, path) {
    return `api/content/${rev}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

// The review again from the server, after a write.
export async function reloadReview() {
    const records = r => [...r.notes, ...r.discussion].map(x => x.id).join();
    const had = records(review);
    cache.delete('api/review');
    review = await getJSON('api/review');
    // The review's files follow its notes and comments, which the page writes.
    if (records(review) === had) return;
    for (const url of cache.keys()) if (url.startsWith('api/tree?') && url.includes('scope=review')) cache.delete(url);
}

// Draw the page again as it is.
export async function refresh() {
    const y = scrollY;
    await apply();
    scrollTo(0, y);
}

export async function postJSON(url, data) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `${url}: ${res.status}`);
    return body;
}

// Change what is shown: a new history entry, then a redraw.
export function go(changes) {
    const next = { ...state, ...changes };
    const hash = encodeState(next, review.target.commits.length);
    if (('#' + hash) === location.hash || (!hash && !location.hash)) return apply();
    location.hash = hash;
}

// The link to what go(changes) would show, for a link's href: a new tab
// opened on it shows that view (not the guide or walk step showing here).
export function viewHref(changes) {
    return '#' + encodeState({ ...state, step: null, walk: null, ...changes }, review.target.commits.length);
}

// A link to a view of the page: a real link (viewHref), so the middle
// button, Ctrl or Cmd open it in a new tab, while a plain click (or Enter)
// runs follow(e) here instead of loading it.
export function viewLink(attrs, changes, follow, ...kids) {
    return el('a', {
        ...attrs,
        href: viewHref(changes),
        onclick: e => {
            if (!plainClick(e)) return;
            e.preventDefault();
            follow(e);
        },
    }, ...kids);
}

function showError(e) {
    const box = $('error');
    box.textContent = String(e?.message ?? e);
    box.hidden = false;
}

async function apply() {
    state = decodeState(location.hash, review.target.commits.length);
    $('error').hidden = true;
    syncHeader();
    try {
        let data = await treeData();
        // A file outside the review, open as its tree is drawn, joins it.
        if (data.paths && state.path && !data.files.some(f => f.path === state.path) && data.paths.includes(state.path)) {
            addAlso(state.path);
            data = await treeData();
        }
        const tree = buildTree(data.files);
        tree.paths = data.paths ?? null;
        await Promise.all([renderTree(tree), renderView(tree)]);
        afterDraw();
        markViewed(tree).catch(() => null);
    }
    catch (e) {
        showError(e);
    }
}

// ---- header ----

function commitLabel(c, i) {
    return `${i + 1}. ${c.subject}`;
}

function setupHeader() {
    const commits = review.target.commits;
    $('title').textContent = review.review.title || review.review.name;
    document.title = `${review.review.title || review.review.name} · Review Helper`;
    const who = identityLine(review.identity);
    if (who) {
        $('identity').textContent = who;
        $('identity').title = `Whose review, and which repository. Reviewing: ${review.identity.reviewer}`;
        $('identity').hidden = false;
    }

    const pick = $('commit_pick');
    pick.replaceChildren(
        el('option', { value: 'all' }, commits.length === 1 ? 'The one commit' : `All ${commits.length} commits`),
        ...commits.map((c, i) => el('option', { value: String(i) }, commitLabel(c, i))),
        el('option', { value: 'range' }, 'A range…'),
    );
    $('range_from').replaceChildren(...commits.map((c, i) => el('option', { value: String(i) }, commitLabel(c, i))));
    $('range_to').replaceChildren(...commits.map((c, i) => el('option', { value: String(i) }, commitLabel(c, i))));

    pick.addEventListener('change', () => {
        const v = pick.value;
        if (v === 'range') {
            $('custom_range').hidden = false;
            return;
        }
        $('custom_range').hidden = true;
        if (v === 'all') go({ from: 0, to: commits.length - 1 });
        else go({ from: Number(v), to: Number(v) });
    });
    const range = () => {
        const from = Number($('range_from').value);
        const to = Math.max(from, Number($('range_to').value));
        go({ from, to });
    };
    $('range_from').addEventListener('change', range);
    $('range_to').addEventListener('change', range);

    const docDefaults = [
        ['docs_order', 'docsOrder', 'docs-order', DOC_ORDERS],
        ['docs_place', 'docsPlace', 'docs-place', DOC_PLACES],
        ['docs_file', 'docsFile', 'docs-file', DOC_FORMS.filter(f => f !== 'diff')],
        ['docs_diff', 'docsDiff', 'docs-diff', DOC_FORMS],
    ];
    for (const [id, key, pkey, values] of docDefaults) {
        const select = $(id);
        select.replaceChildren(...values.map(m => el('option', { value: m, selected: m === ui[key] }, m)));
        select.addEventListener('change', () => {
            ui[key] = select.value;
            pref.set(pkey, select.value);
            apply();
        });
    }

    switchGroup('mode_toggle', () => state.mode, mode => go({ mode }));
    switchGroup('scope_toggle', () => ui.scope, scope => {
        ui.scope = scope;
        apply();
    });
    switchGroup('order_toggle', () => ui.order, order => {
        ui.order = order;
        pref.set('order', order);
        apply();
    });
    switchGroup('layout_toggle', () => ui.layout, layout => {
        ui.layout = layout;
        pref.set('layout', layout);
        apply();
    });
}

// A row of buttons acting as a radio group: arrow keys move the choice.
export function switchGroup(id, get, set) {
    const box = $(id);
    const buttons = [...box.querySelectorAll('button')];
    box.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (b && b.dataset.value !== get()) set(b.dataset.value);
    });
    box.addEventListener('keydown', e => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const i = buttons.findIndex(b => b.dataset.value === get());
        const next = buttons[(i + step + buttons.length) % buttons.length];
        set(next.dataset.value);
        next.focus();
    });
    box.sync = () => {
        for (const b of buttons) {
            const on = b.dataset.value === get();
            b.classList.toggle('active', on);
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
        }
    };
}

function syncHeader() {
    const n = review.target.commits.length;
    const pick = $('commit_pick');
    if (state.from === 0 && state.to === n - 1) pick.value = 'all';
    else if (state.from === state.to) pick.value = String(state.from);
    else pick.value = 'range';
    $('custom_range').hidden = pick.value !== 'range';
    $('range_from').value = String(state.from);
    $('range_to').value = String(state.to);
    for (const id of ['mode_toggle', 'scope_toggle', 'order_toggle', 'layout_toggle']) $(id).sync?.();
    // Disabled, not hidden, so nothing in the header moves.
    for (const b of $('order_toggle').querySelectorAll('button')) b.disabled = state.mode !== 'delta';
    $('order_toggle').title = state.mode === 'delta' ? 'Order of the tree' : 'Order of the tree: as is, nothing changed comes first';
}

// ---- the tree's tabs and grip ----

const phone = matchMedia('(max-width: 700px)');

// The tree starts open. Opened or closed by its tabs, it stays so on the
// next visit, except at phone width, where it is an overlay that always
// starts closed and closes when a file is picked.
function setTreeHidden(hidden, remember) {
    document.body.classList.toggle('tree-hidden', hidden);
    $('tree_open').setAttribute('aria-expanded', String(!hidden));
    $('tree_close').setAttribute('aria-expanded', String(!hidden));
    if (remember) pref.set('tree-open', hidden ? '0' : '1');
}

export function hideTreeOnPhone() {
    if (phone.matches) setTreeHidden(true, false);
}

function setupTree() {
    setTreeHidden(phone.matches || pref.get('tree-open', '1') !== '1', false);
    const width = Number(pref.get('tree-width', 0));
    if (width) document.body.style.setProperty('--tree-w', width + 'px');

    $('tree_open').addEventListener('click', () => {
        setTreeHidden(false, !phone.matches);
        $('tree_close').focus();
    });
    $('tree_close').addEventListener('click', () => {
        setTreeHidden(true, !phone.matches);
        $('tree_open').focus();
    });

    const grip = $('tree_grip');
    grip.addEventListener('pointerdown', e => {
        grip.setPointerCapture(e.pointerId);
        const move = ev => {
            const w = Math.max(120, Math.min(ev.clientX, window.innerWidth * 0.6));
            document.body.style.setProperty('--tree-w', Math.round(w) + 'px');
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', () => {
            grip.removeEventListener('pointermove', move);
            pref.set('tree-width', parseInt(getComputedStyle(document.body).getPropertyValue('--tree-w')));
        }, { once: true });
    });
}

// ---- start ----

// The header wraps on narrow screens; what sits under it follows its height.
function trackHeader() {
    const set = () => document.documentElement.style.setProperty('--header-h', `${$('header').offsetHeight}px`);
    new ResizeObserver(set).observe($('header'));
    set();
}

async function start() {
    trackHeader();
    setupTree();
    setupSpeech();
    try {
        // The language plugins load beside the review: everything the page
        // does per file kind comes from them (plugins.js).
        [review] = await Promise.all([getJSON('api/review'), loadPlugins()]);
    }
    catch (e) {
        showError(e);
        return;
    }
    setupHeader();
    setupGuide();
    window.addEventListener('hashchange', apply);
    await apply();
}

start();
