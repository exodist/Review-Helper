// Documentation rendered in the page: Markdown, and JSDoc through Markdown.
// The server renders POD. Reviewed text is untrusted, so raw HTML shows as
// text and images as their alt text: nothing it holds runs here. Links
// follow one rule, whoever rendered them (safeDocs): a web link only to
// http or https, opening a new tab; a link to documentation by name
// (data-pod) or to a section (data-section) for the view to follow; any
// other link only its text.
import { Marked } from './marked/marked.esm.js';
import hljs from './languages.js';
import { escapeHtml, jsdocToMarkdown, langForKind, webLink } from './logic.js';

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
// keeps only data-pod and data-section (a link the view follows), or else
// an http or https href (opened in a new tab); every other attribute goes.
// target({ pod, section }), when given, says where a link the view follows
// goes, as the page computes it, never from the reviewed text: { href } for
// a view of the page, { href, external: true } for the web (a new tab), or
// null; a link with no href is reached by Tab and Enter all the same. Code
// examples are highlighted (see highlightExamples).
export function safeDocs(html, kind, target = null) {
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
            a.setAttribute('class', 'doc-link');
            const to = target?.({ pod, section });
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
        else if (webLink(href)) {
            a.setAttribute('href', href);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
        }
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
