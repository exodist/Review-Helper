// Documentation rendered in the page: Markdown, and JSDoc through Markdown.
// The server sends what a language plugin's render command wrote (POD
// through the Perl plugin) as it was written. Reviewed text is untrusted,
// so in what the page renders itself raw HTML shows as text and images as
// their alt text. Whoever rendered it, rendered documentation passes
// DOMPurify (safeDocs), the only guard between a plugin's HTML and the
// page, and its links follow one rule: a web link only to http or https,
// opening a new tab; a link to a component by name (data-ref) or to a
// section (data-section) for the view to follow; any other link only its
// text.
import { Marked } from './marked/marked.esm.js';
import DOMPurify from './dompurify/purify.es.js';
import hljs from './languages.js';
import { codeClass, docLink, escapeHtml, jsdocToMarkdown, langForKind, webLink } from './logic.js';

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
    box.content.append(DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true }));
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
// language a Markdown fence names, else in the file's own language (POD's
// examples are Perl, JSDoc's JavaScript). An unnamed fence in Markdown, or
// a language the page does not know, stays plain. The example's text is
// highlighted afresh, so nothing of the HTML it came in survives.
function highlightExamples(root, kind) {
    for (const pre of root.querySelectorAll('pre')) {
        const code = pre.querySelector('code') ?? pre;
        const named = /\blanguage-([\w+#.-]+)/.exec(code.getAttribute('class') ?? '')?.[1];
        const lang = named ? (hljs.getLanguage(named) ? named : null) : kind === 'markdown' ? null : langForKind(kind);
        if (!lang) continue;
        code.innerHTML = hljs.highlight(code.textContent, { language: lang, ignoreIllegals: true }).value;
        code.classList.add('hljs');
    }
}
