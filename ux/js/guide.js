// The guide and the flag walk: one bar at the bottom of the page that steps
// through the agent's guide, or through the flags, driving the page as a
// click would. Nothing advances on its own. Exiting puts back what the page
// showed before the guide or walk began.
import { $, el, state, review, go, pref, postJSON, reloadReview } from './app.js';
import { stepState, walkOrder } from './logic.js';
import { openFlags, flagJump } from './notes.js';
import { speakControls, playFromStart, stop } from './speech.js';

// What the page showed before the guide or walk began, and the walk's list
// of flags (made when it starts or the page loads, so marking one seen does
// not move it).
let before = null;
let walkList = null;
let walkKind = null;
// Flags whose seen mark the reader set by hand on this walk; moving off
// them leaves it as set.
const markedByHand = new Set();
// Whether each mode reads its steps aloud as they show (set up in setupGuide:
// app.js, which this imports from, is still loading here).
let autoplay = { guide: false, walk: false };

function walkFlags(kind = state.walk) {
    if (!walkList || walkKind !== kind) {
        walkList = walkOrder(review.notes, review.seen, review.identity.reviewer, kind).map(n => n.id);
        walkKind = kind;
    }
    return walkList.map(id => review.notes.find(n => n.id === id)).filter(Boolean);
}

function steps() {
    return state.walk ? walkFlags() : review.guide;
}

function seen(note) {
    return (review.seen[note.id] ?? []).some(s => s.reviewer === review.identity.reviewer);
}

// Leaving a walk's flag marks it seen, unless the reader set its mark by
// hand, and closes its panel.
async function leaveFlag() {
    if (!state.walk || state.step == null) return;
    const off = walkFlags()[state.step];
    if (!off) return;
    openFlags.delete(off.id);
    if (markedByHand.has(off.id) || seen(off)) return;
    await postJSON('api/seen', { note: off.id, seen: true }).catch(() => null);
    await reloadReview();
}

async function moveTo(i, walk = state.walk) {
    if (state.step == null) before = { ...state, step: null, walk: null };
    await leaveFlag();
    let target;
    if (walk) {
        const note = walkFlags(walk)[i];
        const a = (note?.anchors ?? []).at(-1);
        target = stepState({ path: a?.path }, review.target.commits);
        if (note) {
            openFlags.add(note.id);
            flagJump(note.id);
        }
    }
    else target = stepState(review.guide[i]?.target ?? {}, review.target.commits);
    go({ ...target, step: i, walk: walk ?? null });
}

export function playGuide() {
    markedByHand.clear();
    moveTo(0, null);
}

export function playWalk(kind) {
    markedByHand.clear();
    walkList = null;
    moveTo(0, kind);
}

async function exit() {
    stop(barText());
    await leaveFlag();
    const back = before ?? {};
    before = null;
    walkList = null;
    go({ ...back, step: null, walk: null });
}

function barText() {
    const i = state.step;
    if (i == null) return '';
    if (state.walk) {
        const note = walkFlags()[i];
        return note ? [note.sentence, note.detail].filter(Boolean).join('\n\n') : '';
    }
    return review.guide[i]?.commentary ?? '';
}

// After the page draws: the bar, the step's highlights, and its reading.
export function showGuide() {
    const bar = $('guide_bar');
    const list = state.step == null ? [] : steps();
    document.body.classList.toggle('guiding', state.step != null);
    if (state.step == null || !list.length || state.step >= list.length) {
        bar.hidden = true;
        return;
    }
    bar.hidden = false;
    const i = state.step;
    const text = barText();
    $('guide_text').textContent = state.walk ? walkFlags()[i].sentence : text;
    $('guide_count').textContent = `${i + 1} / ${list.length}`;
    $('guide_speak').replaceChildren(speakControls(text) ?? '');
    $('guide_back').disabled = i === 0;
    $('guide_next').disabled = i >= list.length - 1;
    $('walk_opts').hidden = !state.walk;
    if (state.walk) $('walk_mark').textContent = seen(walkFlags()[i]) ? 'Mark unseen' : 'Mark seen';
    const auto = state.walk ? autoplay.walk : autoplay.guide;
    $('speech_toggle').classList.toggle('active', auto);
    $('speech_toggle').setAttribute('aria-pressed', String(auto));

    if (!state.walk) highlight(review.guide[i]);
    if (auto && text) playFromStart(text, false);
}

function highlight(step) {
    const lines = step?.highlight ?? [];
    let first = null;
    for (const [a, z] of lines) {
        for (let n = a; n <= z; n++) {
            for (const tr of document.querySelectorAll(`#view tr[data-new="${n}"]`)) {
                tr.classList.add('guide-hl');
                first ??= tr;
            }
        }
    }
    if (first) first.scrollIntoView({ block: 'center' });
    else if (!state.block) scrollTo(0, 0);
}

function syncButtons() {
    const flags = review.notes.filter(n => n.color === 'red' || n.color === 'yellow');
    const unseen = flags.filter(n => !seen(n));
    $('guide_play').hidden = !review.guide.length;
    $('walk_new').hidden = !flags.length;
    $('walk_all').hidden = !flags.length;
    $('walk_new').textContent = `⚑ Walk new (${unseen.length})`;
    $('walk_new').disabled = !unseen.length;
    $('walk_all').textContent = `Walk all (${flags.length})`;
}

export function setupGuide() {
    autoplay = { guide: pref.get('speech-guide', '0') === '1', walk: pref.get('speech-walk', '0') === '1' };
    $('guide_play').addEventListener('click', playGuide);
    $('walk_new').addEventListener('click', () => playWalk('new'));
    $('walk_all').addEventListener('click', () => playWalk('all'));
    $('guide_next').addEventListener('click', () => moveTo(state.step + 1));
    $('guide_back').addEventListener('click', () => moveTo(state.step - 1));
    $('guide_replay').addEventListener('click', () => moveTo(state.step));
    $('guide_exit').addEventListener('click', exit);
    $('speech_toggle').addEventListener('click', () => {
        const key = state.walk ? 'walk' : 'guide';
        autoplay[key] = !autoplay[key];
        pref.set(`speech-${key}`, autoplay[key] ? '1' : '0');
        if (autoplay[key]) playFromStart(barText());
        else stop(barText());
        showGuide();
    });
    $('walk_mark').addEventListener('click', async () => {
        const note = walkFlags()[state.step];
        if (!note) return;
        markedByHand.add(note.id);
        await postJSON('api/seen', { note: note.id, seen: !seen(note) });
        await reloadReview();
        go({});
    });
    document.addEventListener('keydown', e => {
        if (state.step == null || e.target.closest?.('input, textarea, select')) return;
        if (e.key === 'Escape') exit();
    });
}

export function afterDraw() {
    syncButtons();
    // A walk step reached by its URL (a reload, back or forward) opens its
    // flag as a step taken by the bar does.
    const note = state.walk && state.step != null ? walkFlags()[state.step] : null;
    if (note && !openFlags.has(note.id)) {
        openFlags.add(note.id);
        flagJump(note.id);
        go({});
        return;
    }
    showGuide();
}
