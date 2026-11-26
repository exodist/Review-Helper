// Documentation rendered in the page: Markdown, and JSDoc through Markdown.
// The server renders POD. Reviewed text is untrusted, so raw HTML shows as
// text and images as their alt text: nothing it holds runs here. Links
// follow one rule, whoever rendered them (safeDocs): a web link only to
// http or https, opening a new tab; a link to documentation by name
// (data-pod) or to a section (data-section) for the view to follow; any
// other link only its text.
import { Marked } from './marked/marked.esm.js';
import { escapeHtml, jsdocToMarkdown, webLink } from './logic.js';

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

const JSDOC_KINDS = new Set(['javascript', 'typescript']);

// HTML for a block's documentation text, or null when the page cannot render
// documentation of this kind (the server renders POD).
export function renderDocs(kind, text) {
    if (kind === 'markdown') return marked.parse(text);
    if (JSDOC_KINDS.has(kind) && /^\s*\/\*\*/.test(text)) return marked.parse(jsdocToMarkdown(text));
    return null;
}

// Rendered documentation with its links as the page takes them: an <a>
// keeps only data-pod and data-section (a link the view follows, reached
// by Tab and Enter), or else an http or https href (opened in a new tab);
// every other attribute goes.
export function safeDocs(html) {
    const box = document.createElement('template');
    box.innerHTML = html;
    for (const a of box.content.querySelectorAll('a')) {
        const href = a.getAttribute('href');
        const pod = a.getAttribute('data-pod');
        const section = a.getAttribute('data-section');
        for (const name of a.getAttributeNames()) a.removeAttribute(name);
        if (pod || section) {
            if (pod) a.setAttribute('data-pod', pod);
            if (section) a.setAttribute('data-section', section);
            a.setAttribute('role', 'link');
            a.setAttribute('tabindex', '0');
            a.setAttribute('class', 'doc-link');
        }
        else if (webLink(href)) {
            a.setAttribute('href', href);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
        }
    }
    return box.innerHTML;
}
