// The language plugins the server loaded (standards/PLUGINS.md), as the
// page uses them: GET /api/languages read once at start, with each
// plugin's highlighter grammar (section 5.2) and page module (section 6.5)
// loaded from GET /languages/NAME/FILE. Everything the page does per file
// kind comes from here: the highlighter, the example language, rendering
// documentation the backend did not, code links, and following a name to
// its file in the review or to its registry. A kind with no plugin, or a
// plugin with no page module (a minimal plugin), still works: plain or
// highlighted, with nothing more.
import hljs from './languages.js';
import { componentIndex, registryLink, webLink } from './logic.js';

// The interface version of page modules the page knows (section 6.5).
const PAGE_API = 1;

// name => { manifest, page: module or null, lang: hljs language or null }
const plugins = new Map();

// Problems loading plugins, for people: logged, never fatal.
function warn(...args) {
    console.warn('review-helper plugins:', ...args);
}

// The URL of a file of a loaded plugin, from the page's own.
function pluginUrl(name, file) {
    return new URL(`languages/${encodeURIComponent(name)}/${String(file).split('/').map(encodeURIComponent).join('/')}`, document.baseURI).href;
}

// Register a plugin's grammar with highlight.js under the plugin's name: a
// .js module's default export (a language definition function), or a
// .json definition, used as written (highlight.js takes regular
// expressions as their source strings, and 'self').
async function loadGrammar(name, file) {
    if (file.endsWith('.json')) {
        const res = await fetch(pluginUrl(name, file));
        if (!res.ok) throw new Error(`${file}: ${res.status}`);
        const def = await res.json();
        hljs.registerLanguage(name, () => structuredClone(def));
    }
    else {
        const mod = await import(pluginUrl(name, file));
        if (typeof mod.default !== 'function') throw new Error(`${file} exports no language definition`);
        hljs.registerLanguage(name, mod.default);
    }
    return name;
}

async function loadPage(name, file) {
    const mod = await import(pluginUrl(name, file));
    if (mod.pageApi !== PAGE_API) {
        warn(`${name}: ${file} follows page interface ${String(mod.pageApi)}, not ${PAGE_API}; not used`);
        return null;
    }
    if (typeof mod.docsStyle === 'string') addDocsStyle(name, mod.docsStyle);
    return mod;
}

// A page module's docsStyle: CSS for the documentation its plugin's files
// render, nested in the class their rendered documentation carries
// (docsClass), so it styles nothing else.
function addDocsStyle(name, css) {
    const style = document.createElement('style');
    style.dataset.plugin = name;
    style.textContent = `.rendered.${docsClass(name)} {\n${css}\n}`;
    document.head.append(style);
}

// The class of a file kind's rendered documentation.
export function docsClass(kind) {
    return `docs-${String(kind).replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

// Read the loaded plugins and load what each names for the page. Never
// throws: a plugin whose parts fail to load is used without them.
export async function loadPlugins() {
    let list;
    try {
        const res = await fetch('api/languages');
        if (!res.ok) throw new Error(`api/languages: ${res.status}`);
        list = (await res.json()).languages ?? [];
    }
    catch (e) {
        warn(e.message ?? e);
        return;
    }
    await Promise.all(list.map(async ({ name, manifest }) => {
        if (typeof name !== 'string' || !manifest) return;
        const plugin = { manifest, page: null, lang: null };
        plugins.set(name, plugin);
        const h = manifest.highlighter ?? {};
        const jobs = [];
        if (typeof h.hljs === 'string') plugin.lang = hljs.getLanguage(h.hljs) ? h.hljs : null;
        else if (typeof h.grammar === 'string') {
            jobs.push(loadGrammar(name, h.grammar).then(l => { plugin.lang = l }, e => warn(`${name}: grammar ${h.grammar}:`, e.message ?? e)));
        }
        if (typeof manifest.page === 'string') {
            jobs.push(loadPage(name, manifest.page).then(m => { plugin.page = m }, e => warn(`${name}: page module ${manifest.page}:`, e.message ?? e)));
        }
        await Promise.all(jobs);
    }));
}

function pluginOf(kind) {
    return (typeof kind === 'string' && plugins.get(kind)) || null;
}

// Call a page module's export; a throw is logged and taken as nothing
// returned (section 6.5).
function call(kind, fn, ...args) {
    const page = pluginOf(kind)?.page;
    if (typeof page?.[fn] !== 'function') return undefined;
    try {
        return page[fn](...args);
    }
    catch (e) {
        warn(`${kind}: ${fn}:`, e?.message ?? e);
        return undefined;
    }
}

// The highlight.js language a file of this kind is highlighted in, or null
// for plain.
export function highlighterOf(kind) {
    return pluginOf(kind)?.lang ?? null;
}

// The language an unnamed code example in a file's rendered documentation
// is highlighted in: the first documentation format's `examples` (section
// 5.6), when highlight.js has it; else null, plain.
export function exampleLanguageOf(kind) {
    const docs = pluginOf(kind)?.manifest.docs;
    const lang = Array.isArray(docs) ? docs[0]?.examples : null;
    return typeof lang === 'string' && hljs.getLanguage(lang) ? lang : null;
}

// A block's documentation rendered by the kind's page module, or null when
// it has no renderDocs or renders none of this. context: { kind, path,
// block, markdown, escapeHtml }.
export function pageDocs(kind, text, context) {
    const html = call(kind, 'renderDocs', text, context);
    return typeof html === 'string' ? html : null;
}

// The code links of a kind: { hint, find(text, zones) } when its page
// module has findRefs, else null. hint is the module's refHint, a test a
// line's HTML must pass first, or null.
export function codeRefsOf(kind) {
    const page = pluginOf(kind)?.page;
    if (typeof page?.findRefs !== 'function') return null;
    return {
        hint: page.refHint instanceof RegExp ? page.refHint : null,
        find: (text, zones) => {
            const refs = call(kind, 'findRefs', text, zones);
            return Array.isArray(refs) ? refs : [];
        },
    };
}

// What is built once for a list of paths: the set of them, and each
// plugin's components index.
const built = new WeakMap();

function builtFor(paths) {
    if (!built.has(paths)) built.set(paths, { set: new Set(paths), byKind: new Map() });
    return built.get(paths);
}

// The path of the review's tree (paths, a list) a name in a file of this
// kind at path refers to, or null: the page module's resolve when it has
// one, else the manifest's components rule (section 6.4). A path resolve
// gives that the tree does not have is none.
export function resolveName(kind, name, paths, path) {
    const plugin = pluginOf(kind);
    if (!plugin || !name) return null;
    const { set, byKind } = builtFor(paths);
    if (typeof plugin.page?.resolve === 'function') {
        const to = call(kind, 'resolve', name, paths, { kind, path });
        return typeof to === 'string' && set.has(to) ? to : null;
    }
    const rule = plugin.manifest.components;
    if (!rule) return null;
    if (!byKind.has(kind)) byKind.set(kind, componentIndex(rule, paths));
    return byKind.get(kind).get(name) ?? null;
}

// The http or https URL a name the review's tree does not have opens at:
// the page module's registryUrl when it gives one (null or undefined from
// it means the registry; anything else not http or https means not
// followed), else the manifest's registry (section 5.5); null when none.
export function registryUrlOf(kind, name, path, section = null) {
    const plugin = pluginOf(kind);
    if (!plugin || !name) return null;
    const url = call(kind, 'registryUrl', name, { kind, path, section: section || null });
    if (url != null) return typeof url === 'string' && webLink(url) ? url : null;
    return registryLink(plugin.manifest.registry, name, section);
}
