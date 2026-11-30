// Documentation rendered in the page, and the guard on all of it. The
// server sends what a language plugin's render command wrote (POD through
// the Perl plugin) as it was written; a plugin's page module renders other
// formats (JSDoc, Markdown) through the page's own Markdown renderer
// (markdown, below), in which reviewed text runs nothing: raw HTML shows as
// text and images as their alt text. Whoever rendered it, rendered
// documentation passes DOMPurify (safeDocs), the only guard between a
// plugin's HTML and the page, and its links follow one rule: a web link
// only to http or https, opening a new tab; a link to a component by name
// (data-ref) or to a section (data-section) for the view to follow; any
// other link only its text.
import { Marked } from './marked/marked.esm.js';
import DOMPurify from './dompurify/purify.es.js';
import hljs from './languages.js';
import { codeClass, docElementDiff, docLink, escapeHtml, normText, webLink, wordDiff } from './logic.js';
import { exampleLanguageOf, pageDocs } from './plugins.js';

const marked = new Marked({
    gfm: true,
    renderer: {
        html({ text }) { return escapeHtml(text) },
        link({ href, tokens }) {
            const text = this.parser.parseInline(tokens);
            return webLink(href) ? `<a href="${escapeHtml(href)}">${text}</a>` : text;
        },
        image({ text }) { return escapeHtml(text) },
    },
});

// The page's Markdown renderer, given to page modules as context.markdown
// (standards/PLUGINS.md, section 6.5): GFM, raw HTML as text, images as
// their alt text, links only to http and https.
export function markdown(text) {
    return marked.parse(String(text ?? ''));
}

// HTML for a block's documentation text by the page module of the file's
// plugin, or null when it renders none (no module, no renderDocs, or not
// documentation it renders). where: { path, block }, the file's path and
// the block's name.
export function renderDocs(kind, text, where = {}) {
    return pageDocs(kind, text, { kind, path: where.path ?? null, block: where.block ?? null, markdown, escapeHtml });
}

// Rendered documentation made safe to show (standards/API.md, docs):
// sanitized by DOMPurify with its defaults (which keep ordinary formatting,
// a span's style among it, and drop scripts, event handlers and
// javascript: URLs), then the link rules: an <a> keeps only data-ref and
// data-section (a link the view follows), or else an http or https href
// (opened in a new tab), and is otherwise only its text; a code element
// keeps only a language-X class. target({ ref, section }), when given,
// says where a link the view follows goes, as the page computes it, never
// from the reviewed text: { href } for a view of the page, { href,
// external: true } for the web (a new tab), or null; a link with no href
// is reached by Tab and Enter all the same. Code examples are highlighted
// (see highlightExamples).
export function safeDocs(html, kind, target = null) {
    const box = document.createElement('template');
    // A <style> element would restyle the whole page, not just its docs (a
    // reviewed branch could hide its own flags), so it goes; a style
    // attribute stays, as it touches only its own element.
    box.content.append(DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style'] }));
    for (const a of box.content.querySelectorAll('a')) {
        const link = docLink({ ref: a.getAttribute('data-ref'), section: a.getAttribute('data-section'), href: a.getAttribute('href') });
        for (const name of a.getAttributeNames()) a.removeAttribute(name);
        if (link?.href) {
            a.setAttribute('href', link.href);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
        }
        else if (link) {
            const { ref, section } = link;
            if (ref) a.setAttribute('data-ref', ref);
            if (section) a.setAttribute('data-section', section);
            a.setAttribute('class', 'doc-link');
            const to = target?.({ ref, section });
            if (to?.href) {
                a.setAttribute('href', to.href);
                if (to.external) {
                    a.setAttribute('target', '_blank');
                    a.setAttribute('rel', 'noopener noreferrer');
                }
            }
            else {
                a.setAttribute('role', 'link');
                a.setAttribute('tabindex', '0');
            }
        }
    }
    for (const code of box.content.querySelectorAll('code[class]')) {
        const lang = codeClass(code.getAttribute('class'));
        if (lang) code.setAttribute('class', lang);
        else code.removeAttribute('class');
    }
    highlightExamples(box.content, kind);
    return box.innerHTML;
}

// Highlight each code example (<pre>) in rendered documentation: in the
// language its code element names (language-X), else in the example
// language of the file's plugin (exampleLanguageOf: POD's examples are
// Perl, JSDoc's JavaScript, Markdown's none). An unnamed example with no
// example language, or a language the page does not know, stays plain. The example's text is
// highlighted afresh, so nothing of the HTML it came in survives.
function highlightExamples(root, kind) {
    for (const pre of root.querySelectorAll('pre')) {
        const code = pre.querySelector('code') ?? pre;
        const named = /\blanguage-([\w+#.-]+)/.exec(code.getAttribute('class') ?? '')?.[1];
        const lang = named ? (hljs.getLanguage(named) ? named : null) : exampleLanguageOf(kind);
        if (!lang) continue;
        code.innerHTML = hljs.highlight(code.textContent, { language: lang, ignoreIllegals: true }).value;
        code.classList.add('hljs');
    }
}

// ---- what changed, marked in rendered documentation ----

// The elements of rendered documentation compared between its old and new
// sides, in order: each child of its root (past a lone div, section or
// article wrapping everything), except that a list (ul, ol, dl) gives each
// of its items (li, dt, dd) and a table each of its rows, as an element of
// its own. A list in an item stays in that item.
function docUnits(root) {
    let top = root;
    while (top.children.length === 1 && /^(DIV|SECTION|ARTICLE)$/.test(top.firstElementChild.tagName)) top = top.firstElementChild;
    const out = [];
    for (const e of top.children) {
        if (/^(UL|OL|DL)$/.test(e.tagName)) out.push(...[...e.children].filter(c => /^(LI|DT|DD)$/.test(c.tagName)));
        else if (e.tagName === 'TABLE') out.push(...e.rows);
        else out.push(e);
    }
    return out;
}

// An element's text nodes outside code examples (<pre>), and their text
// joined.
function wordText(e) {
    const nodes = [];
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement?.closest('pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n);
    return { nodes, text: nodes.map(n => n.data).join('') };
}

// Wrap the ranges of an element's text (offsets in wordText's text) in
// <ins class="doc-word">, text node by text node, so its markup (links,
// code spans) stays as it was. Whitespace alone is not wrapped.
function markWords(e, ranges) {
    const { nodes } = wordText(e);
    let at = 0;
    for (const node of nodes) {
        const from = at;
        const to = at + node.data.length;
        at = to;
        const parts = ranges.filter(([a, z]) => a < to && z > from).map(([a, z]) => [Math.max(a, from) - from, Math.min(z, to) - from]);
        if (!parts.some(([a, z]) => node.data.slice(a, z).trim())) continue;
        const frag = document.createDocumentFragment();
        let last = 0;
        for (const [a, z] of parts) {
            const piece = node.data.slice(a, z);
            if (!piece.trim()) continue;
            if (a > last) frag.append(node.data.slice(last, a));
            const ins = document.createElement('ins');
            ins.className = 'doc-word';
            ins.textContent = piece;
            frag.append(ins);
            last = z;
        }
        if (last < node.data.length) frag.append(node.data.slice(last));
        node.replaceWith(frag);
    }
}

// The first words of a text, for the line standing for a removed element.
function firstWords(text, n = 8) {
    const words = normText(text).split(' ');
    return words.length > n ? `${words.slice(0, n).join(' ')}…` : words.join(' ');
}

// The line standing where an old element was removed: a button-like
// element showing and hiding the old element (toggleRemoved), which waits
// in a <template> inside it. Its tag fits where it goes: an item in a
// list, a row in a table, else a div; an old item or row going elsewhere
// is shown in a list or table of its own.
function removedStub(old, parent) {
    const tag = parent.tagName ?? '';
    const kind = /^(UL|OL)$/.test(tag) ? 'li' : /^(TABLE|TBODY|THEAD|TFOOT)$/.test(tag) ? 'tr' : 'div';
    const stub = document.createElement(kind);
    stub.className = 'doc-removed';
    stub.setAttribute('role', 'button');
    stub.setAttribute('tabindex', '0');
    stub.setAttribute('aria-expanded', 'false');
    stub.title = 'Removed: show or hide what was here';
    const label = document.createElement('span');
    label.className = 'doc-removed-text';
    label.textContent = `removed: ${firstWords(old.textContent) || old.tagName.toLowerCase()}`;
    const keep = document.createElement('template');
    let shown = old;
    if (kind === 'div' && (/^(LI|TR)$/.test(old.tagName) || (/^(DT|DD)$/.test(old.tagName) && tag !== 'DL'))) {
        const wrap = old.tagName === 'TR' ? 'table' : old.parentElement.tagName.toLowerCase();
        shown = document.createElement(wrap);
        shown.append(old);
    }
    shown.classList.add('doc-old');
    keep.content.append(shown);
    if (kind === 'tr') {
        const cell = document.createElement('td');
        cell.colSpan = Math.max(1, ...[...parent.querySelectorAll('tr')].map(r => r.cells.length));
        cell.append(label, keep);
        stub.append(cell);
    }
    else stub.append(label, keep);
    return stub;
}

// Show or hide the old element of a removed stub (a click, or Enter or
// Space on it): shown, dimmed, right after the stub.
export function toggleRemoved(e) {
    const stub = e.target.closest?.('.rendered .doc-removed');
    if (!stub || e.target.closest('a')) return;
    if (e.type === 'keydown') {
        if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== stub) return;
        e.preventDefault();
    }
    const open = stub.getAttribute('aria-expanded') === 'true';
    if (open) {
        if (stub.nextElementSibling?.classList.contains('doc-old')) stub.nextElementSibling.remove();
    }
    else stub.after(stub.querySelector('template').content.firstElementChild.cloneNode(true));
    stub.setAttribute('aria-expanded', String(!open));
}

// The new side's rendered documentation (made safe, safeDocs) with what
// changed from the old side's marked (docElementDiff over their elements,
// docUnits): a new element with no old partner gets the class doc-added;
// one paired with an old one doc-changed, and the words added to it
// wrapped in <ins class="doc-word"> (wordDiff; a code example, <pre>, is
// marked changed whole, its words not); an old element with no new partner
// a stub where it was (removedStub). An element the same on both sides is
// left as it is.
export function markDocChanges(newHtml, oldHtml) {
    const make = html => {
        const t = document.createElement('template');
        t.innerHTML = html;
        return t;
    };
    const box = make(newHtml);
    const nu = docUnits(box.content);
    const ou = docUnits(make(oldHtml).content);
    const ops = docElementDiff(ou.map(e => e.textContent), nu.map(e => e.textContent));
    const stubs = [];
    ops.forEach((o, k) => {
        if (o.op === 'added') nu[o.new].classList.add('doc-added');
        else if (o.op === 'changed') {
            const e = nu[o.new];
            e.classList.add('doc-changed');
            if (e.tagName === 'PRE') return;
            const words = wordDiff(wordText(ou[o.old]).text, wordText(e).text);
            if (words?.inserted.length) markWords(e, words.inserted);
        }
        else if (o.op === 'removed') {
            const next = ops.slice(k + 1).find(x => x.new != null);
            const prev = ops.slice(0, k).reverse().find(x => x.new != null);
            stubs.push([ou[o.old], next && nu[next.new], prev && nu[prev.new]]);
        }
    });
    // Each stub goes where its old element was: an item or a row before
    // the next new element when that is an item or row of its kind, else
    // after the one before when that is; anything else among the elements
    // at the top, before the next new one (or its list or table), else
    // after the one before, else at the end. They go in once every new
    // element is marked, in order.
    const group = e => (e ? { LI: 'li', DT: 'dl', DD: 'dl', TR: 'tr' }[e.tagName] ?? null : null);
    const top = e => (group(e) ? e.closest('ul, ol, dl, table') : e);
    const after = new Map();
    const putAfter = (e, stub) => {
        (after.get(e) ?? e).after(stub);
        after.set(e, stub);
    };
    for (const [old, n, p] of stubs) {
        const g = group(old);
        if (g && group(n) === g) n.before(removedStub(old, n.parentElement));
        else if (g && group(p) === g) putAfter(p, removedStub(old, p.parentElement));
        else if (n) top(n).before(removedStub(old, top(n).parentElement ?? box.content));
        else if (p) putAfter(top(p), removedStub(old, top(p).parentElement ?? box.content));
        else box.content.append(removedStub(old, box.content));
    }
    return box.innerHTML;
}
