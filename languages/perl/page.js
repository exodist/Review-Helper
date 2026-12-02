// The Perl plugin's page module (standards/PLUGINS.md, section 6.5): code
// links, and the look of rendered POD. Names resolve by the manifest's
// `components` rule and open at its `registry` (metacpan) when the review's
// tree does not have them, so this module has no resolve or registryUrl.
// Self-contained: the page serves only this file of the plugin.

export const pageApi = 1;

// Rendered POD as metacpan.org shows it (metacpan-web's pod.scss and
// global.scss, and its code colors in syntaxhighlighter-theme.scss mapped
// onto highlight.js's classes), so a reviewer sees the documentation as it
// will read there. The page nests it in this plugin's rendered
// documentation.
export const docsStyle = `
    background: #FFFFFF;
    color: #000000;

    a[href], a.doc-link { color: #3366CC; }

    h1 { font-size: 1.5em; }
    h2 { font-size: 1.3em; }
    h3, h4 { font-size: 1.1em; }
    h1, h2, h3, h4 { font-weight: bold; }

    p, dt { font-size: 1.1em; }
    dt { font-weight: bold; }
    dd { margin-left: 1.5em; }
    ol { list-style: decimal; }
    ul { list-style: disc; }
    li > :only-child { margin-top: 0; margin-bottom: 0; }

    code {
        font-family: Menlo, Monaco, Consolas, "Liberation Mono", "Bitstream Vera Sans Mono", Courier, "Courier New", monospace;
    }
    pre {
        white-space: pre;
        overflow-x: auto;
        margin-left: 0;
        margin-right: 0;
        padding: 10px;
        background: #F5F5F5;
        border: 1px solid #CCCCCC;
        border-radius: 4px;
    }
    pre code { white-space: pre; }

    table { display: table; border-collapse: collapse; }
    th { text-align: center; background: #FAFAFA; font-weight: bold; padding: 5px 10px; border: 1px solid #DDDDDD; }
    td { padding: 5px 10px; border: 1px solid #DDDDDD; }

    pre .hljs-comment, pre .hljs-quote { color: #008200; font-style: normal; }
    pre .hljs-string, pre .hljs-regexp { color: #0000FF; }
    pre .hljs-keyword, pre .hljs-selector-tag { color: #006699; font-weight: bold; }
    pre .hljs-variable, pre .hljs-template-variable, pre .hljs-params { color: #AA7700; }
    pre .hljs-number, pre .hljs-literal, pre .hljs-symbol { color: #009900; font-weight: normal; }
    pre .hljs-built_in, pre .hljs-title { color: #FF1493; font-weight: normal; }
    pre .hljs-meta, pre .hljs-doctag { color: #808080; }
    pre .hljs-attr, pre .hljs-attribute, pre .hljs-property, pre .hljs-type { color: #0066CC; }
`;

// A quick test a line of highlighted Perl (HTML) must pass to hold a
// module name worth linking.
export const refHint = /::|-&gt;|\b(?:use|no|require|extends|with)\b/;

const NAME = '[A-Za-z_]\\w*(?:::\\w+)*';

// Names in a list after use parent, use base, extends or with: quoted or in
// qw(), that is in a string; options (-norequire) and the quote operators
// themselves left out.
function listNames(text, zones, from, out) {
    let end = from;
    while (end < text.length && !(text[end] === ';' && zones[end] === ' ')) end++;
    const re = new RegExp(`-?${NAME}`, 'g');
    re.lastIndex = from;
    let m;
    while ((m = re.exec(text)) && m.index < end) {
        if (zones[m.index] !== 's' || m[0].startsWith('-') || /^[a-z]/.test(m[0])) continue;
        out.push({ start: m.index, end: m.index + m[0].length, name: m[0], how: 'use' });
    }
}

// The module names in a line of Perl, as { start, end, name, how } in
// order, without overlaps. text is the line; zones gives, for each of its
// characters, what the highlighter made it: ' ' code, 'c' a comment, 's' a
// string, 'o' anything else not to look into (a variable, a number).
//
// how 'use': a name a use, no or require statement loads (not a pragma or
// a version: nothing starting lowercase), or one listed (quoted or in
// qw()) after use parent, use base, extends or with. how 'name': elsewhere
// in code, a qualified name (Foo::Bar, Foo::Bar->new; Foo::Bar::f( as
// Foo::Bar), or a class name before -> (Foo->new).
// Nothing in a comment or a string is a name, but those lists.
export function findRefs(text, zones) {
    const out = [];
    const code = (a, b) => {
        for (let i = a; i < b; i++) if (zones[i] !== ' ') return false;
        return true;
    };
    const statementStart = i => /(?:^|[;{}])\s*$/.test(text.slice(0, i));
    const kw = /\b(use|no|require|extends|with)\b/g;
    let m;
    while ((m = kw.exec(text))) {
        const at = m.index;
        if (!code(at, at + m[0].length) || /(?:->|[$@%&*:])$/.test(text.slice(0, at))) continue;
        if (m[1] !== 'require' && !statementStart(at)) continue;
        if (m[1] === 'extends' || m[1] === 'with') {
            listNames(text, zones, at + m[0].length, out);
            continue;
        }
        const nm = new RegExp(`\\s+(${NAME})`, 'y');
        nm.lastIndex = at + m[0].length;
        const n = nm.exec(text);
        if (!n) continue;
        const start = nm.lastIndex - n[1].length;
        if (!code(start, nm.lastIndex)) continue;
        if (m[1] === 'use' && (n[1] === 'parent' || n[1] === 'base')) {
            listNames(text, zones, nm.lastIndex, out);
            continue;
        }
        if (/^[a-z]/.test(n[1])) continue;
        out.push({ start, end: nm.lastIndex, name: n[1], how: 'use' });
    }

    const taken = (a, b) => out.some(r => a < r.end && b > r.start);
    const named = new RegExp(`[A-Za-z_]\\w*(?:::\\w+)+|[A-Z]\\w*(?=\\s*->)`, 'g');
    const more = [];
    while ((m = named.exec(text))) {
        const start = m.index;
        const end = start + m[0].length;
        const before = text.slice(0, start);
        if (!/^[A-Z]/.test(m[0]) || !code(start, end) || taken(start, end)) continue;
        if (/(?:->|[$@%&*\w:'])$/.test(before) || /\b(?:package|sub)\s+$/.test(before)) continue;
        const parts = m[0].split('::');
        if (parts.length >= 2 && /^[a-z_]/.test(parts.at(-1)) && /^\s*\(/.test(text.slice(end))) {
            const name = parts.slice(0, -1).join('::');
            more.push({ start, end: start + name.length, name, how: 'name' });
        }
        else more.push({ start, end, name: m[0], how: 'name' });
    }
    return [...out, ...more].sort((a, b) => a.start - b.start);
}
