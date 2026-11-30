// The JavaScript plugin's page module (standards/PLUGINS.md, section 6.5),
// which the TypeScript plugin re-exports: JSDoc rendered through the page's
// Markdown renderer, and import links. Self-contained: the page serves only
// this file of the plugin.
//
// Import links (findRefs): the module specifier of `import ... from 'x'`,
// `export ... from 'x'`, `import 'x'`, `import('x')` and `require('x')`,
// in code, each a link:
//   - a relative specifier ('./x', '../x') to its file in the review
//     (resolve: the path itself, then a .js-family name's TypeScript
//     source, then each extension added, then an index file);
//   - a Node built-in ('fs', 'node:path', 'fs/promises') to Node's
//     documentation (registryUrl);
//   - an http or https URL to itself;
//   - any other bare specifier to its package ('lodash/fp' is 'lodash',
//     '@scope/pkg/x' is '@scope/pkg') at the manifest's registry (npm);
//   - anything else (an absolute path, a '#' subpath import, another
//     scheme, a relative specifier the tree does not have) is not linked.

export const pageApi = 1;

// ---- JSDoc ----

// A JSDoc comment as Markdown: the comment's markers gone, and each tag a
// list item with its name in bold.
export function jsdocToMarkdown(text) {
    const lines = String(text).replace(/^\s*\/\*\*?/, '').replace(/\*\/\s*$/, '').split('\n').map(l => l.replace(/^\s*\* ?/, ''));
    const out = [];
    let tags = false;
    for (const line of lines) {
        const m = /^@(\w+)\s*(.*)$/.exec(line);
        if (m) {
            if (!tags) out.push('');
            tags = true;
            out.push(`- **@${m[1]}** ${m[2]}`);
        }
        else if (tags && line.trim()) out[out.length - 1] += ' ' + line.trim();
        else out.push(line);
    }
    return out.join('\n').trim();
}

// A block's documentation as HTML when it is a JSDoc comment (it starts
// with /**); null for anything else (line comments show as source).
export function renderDocs(text, context) {
    if (!/^\s*\/\*\*/.test(text)) return null;
    return context.markdown(jsdocToMarkdown(text));
}

// ---- import links ----

// Node's built-in modules a specifier may name without the node: prefix,
// and the page of Node's documentation of those whose page has another
// name.
const BUILTINS = new Set([
    'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'diagnostics_channel',
    'dns', 'domain', 'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks',
    'process', 'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys', 'timers', 'tls',
    'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);
// Built-ins only ever named with the prefix (node:test; test alone is an
// npm package).
const PREFIXED_ONLY = new Set(['sea', 'sqlite', 'test']);
const DOC_PAGE = {
    'stream/web': 'webstreams', 'stream/consumers': 'webstreams', sys: 'util', trace_events: 'tracing',
    sea: 'single-executable-applications',
};

// The page of Node's documentation of a built-in module (without node:),
// or null when it is none.
function nodeDocs(mod, prefixed) {
    const base = mod.split('/')[0];
    if (!BUILTINS.has(base) && !(prefixed && PREFIXED_ONLY.has(base))) return null;
    return `https://nodejs.org/api/${DOC_PAGE[mod] ?? DOC_PAGE[base] ?? base}.html`;
}

const RELATIVE = /^\.\.?(?:\/|$)/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

// Whether a specifier names a built-in module.
function isBuiltin(spec) {
    if (spec.startsWith('node:')) return true;
    return BUILTINS.has(spec.split('/')[0]);
}

// The name a link resolves: the specifier, but for a package, its name.
function refName(spec) {
    if (RELATIVE.test(spec) || spec.startsWith('/') || spec.startsWith('#') || SCHEME.test(spec) || isBuiltin(spec)) return spec;
    const parts = spec.split('/');
    return spec.startsWith('@') && parts.length > 1 ? parts.slice(0, 2).join('/') : parts[0];
}

// A quick test a line of highlighted code (HTML) must pass to hold an
// import worth linking.
export const refHint = /\b(?:from|import|require)\b/;

// The module specifiers in one line of highlighted JavaScript or
// TypeScript, as { start, end, name, how: 'use' } in order: start and end
// the specifier's text within its quotes, name what it resolves as
// (refName). zones: one character per character of text, ' ' code, 'c'
// comment, 's' string, 'o' other. The keyword must be code and the
// specifier one string on the line (a call's whole first argument): a
// template literal with a substitution, an expression, or a specifier
// with an escape, is not linked.
export function findRefs(text, zones) {
    const out = [];
    const re = /\b(from|import|require)(\s*\(\s*|\s*)(['"`])/g;
    let m;
    while ((m = re.exec(text))) {
        const [, kw, gap, quote] = m;
        const call = gap.includes('(');
        if ((kw === 'from' && call) || (kw === 'require' && !call)) continue;
        const at = m.index;
        if (/[.$]\s*$/.test(text.slice(0, at))) continue;
        let code = true;
        for (let i = at; i < at + kw.length; i++) if (zones[i] !== ' ') code = false;
        if (!code) continue;
        const open = at + m[0].length - 1;
        const close = text.indexOf(quote, open + 1);
        if (close < 0) continue;
        const spec = text.slice(open + 1, close);
        if (!spec || spec.includes('\\') || (quote === '`' && spec.includes('${'))) continue;
        // A call's argument is the string alone: import('x' + y) is not.
        if (call && !/^\s*(?:[,)]|$)/.test(text.slice(close + 1))) continue;
        let str = true;
        for (let i = open; i <= close; i++) if (zones[i] !== 's') str = false;
        if (!str) continue;
        out.push({ start: open + 1, end: close, name: refName(spec), how: 'use' });
        re.lastIndex = close + 1;
    }
    return out;
}

// The extensions a relative specifier may leave out, in the order they are
// tried: a TypeScript file tries TypeScript's first.
const JS_EXTS = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.json'];
const TS_EXTS = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
// A .js-family name's TypeScript sources (TypeScript imports a.ts as a.js).
const TS_SOURCES = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

const pathSets = new WeakMap();

function pathSet(paths) {
    if (!Array.isArray(paths)) return new Set(paths ?? []);
    if (!pathSets.has(paths)) pathSets.set(paths, new Set(paths));
    return pathSets.get(paths);
}

// A relative path joined to a directory, '.' and '..' resolved; null when
// it climbs above the top of the repository.
function joinPath(dir, rel) {
    const parts = dir ? dir.split('/') : [];
    for (const seg of rel.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') {
            if (!parts.length) return null;
            parts.pop();
        }
        else parts.push(seg);
    }
    return parts.join('/');
}

// The file of the review's tree a relative specifier names, from the file
// at context.path: the path itself; for a name ending .js, .jsx, .mjs or
// .cjs, its TypeScript source (.ts and .tsx, .tsx, .mts, .cts); the path
// with each extension added (JS_EXTS, or TS_EXTS from a TypeScript file);
// then index with each extension in it as a directory. A query or
// fragment (?raw) is left out. Null for any other specifier, and when the
// tree has none of these.
export function resolve(name, paths, context) {
    if (!RELATIVE.test(name)) return null;
    const from = String(context?.path ?? '');
    const spec = name.replace(/[?#].*$/, '');
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
    const base = joinPath(dir, spec);
    if (base == null) return null;
    const exts = context?.kind === 'typescript' ? TS_EXTS : JS_EXTS;
    const tries = [];
    if (base && !spec.endsWith('/') && !/(?:^|\/)\.\.?$/.test(spec)) {
        tries.push(base);
        const js = /\.(?:jsx?|mjs|cjs)$/.exec(base)?.[0];
        for (const ext of TS_SOURCES[js] ?? []) tries.push(base.slice(0, -js.length) + ext);
        for (const ext of exts) tries.push(base + ext);
    }
    for (const ext of exts) tries.push((base ? base + '/' : '') + 'index' + ext);
    const have = pathSet(paths);
    return tries.find(p => have.has(p)) ?? null;
}

// Where a name the review's tree does not have opens: a Node built-in at
// Node's documentation, an http or https URL at itself; '' (not linked)
// for a relative or absolute path, a '#' subpath import, another scheme or
// an unknown node: name; null for a package, which opens at the manifest's
// registry (npm).
export function registryUrl(name, context) {
    if (RELATIVE.test(name) || name.startsWith('/') || name.startsWith('#')) return '';
    if (/^https?:\/\//i.test(name)) return name;
    if (name.startsWith('node:')) return nodeDocs(name.slice(5), true) ?? '';
    if (SCHEME.test(name)) return '';
    return nodeDocs(name, false);
}
