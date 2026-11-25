// Documentation rendered in the page: Markdown, and JSDoc through Markdown.
// The server renders POD. Reviewed text is untrusted, so raw HTML shows as
// text, links as their text, and images as their alt text: nothing it holds
// runs here or reaches another site.
import { Marked } from './marked/marked.esm.js';
import { escapeHtml, jsdocToMarkdown } from './logic.js';

const marked = new Marked({
    gfm: true,
    renderer: {
        html({ text }) { return escapeHtml(text) },
        link({ tokens }) { return this.parser.parseInline(tokens) },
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
