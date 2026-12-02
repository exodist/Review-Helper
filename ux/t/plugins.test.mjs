// Test origin: AI
// plugins.js: the page taking everything per file kind from the plugins
// GET /api/languages lists, with their grammars and page modules loaded
// from GET /languages/NAME/FILE. The browser is stood in for by
// document.baseURI (a scratch directory holding a languages/ tree: the
// shipped plugins, linked, and plugins of the test's own) and a fetch
// that answers api/languages and reads file: URLs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import hljs from '../js/languages.js';

const SHIPPED = fileURLToPath(new URL('../../languages/', import.meta.url));
const shipped = name => JSON.parse(fs.readFileSync(path.join(SHIPPED, name, 'language.json'), 'utf8'));

// The test's own plugins: name => { manifest, files }.
const OWN = {
    gram: {
        manifest: { format: 1, name: 'gram', title: 'Gram', highlighter: { grammar: 'grammar.json' } },
        files: { 'grammar.json': JSON.stringify({ name: 'Gram', contains: [{ className: 'keyword', begin: '\\bkw\\b' }] }) },
    },
    gramjs: {
        manifest: { format: 1, name: 'gramjs', title: 'GramJS', highlighter: { grammar: 'g/grammar.js' } },
        files: { 'g/grammar.js': "export default function () { return { name: 'GramJS', contains: [{ className: 'title', begin: 'zz' }] } }\n" },
    },
    later: {
        manifest: { format: 1, name: 'later', title: 'Later', highlighter: { hljs: 'cobol' }, page: 'page.js' },
        files: { 'page.js': "export const pageApi = 2;\nexport function renderDocs() { return '<p>no</p>' }\n" },
    },
    broken: {
        manifest: {
            format: 1, name: 'broken', title: 'Broken', page: 'page.js',
            components: { separator: '::', extensions: ['.pm'], roots: 'any' },
            registry: { url: 'https://example.com/{name}' },
        },
        files: {
            'page.js': 'export const pageApi = 1;\n'
                + "export function findRefs() { throw new Error('findRefs broke') }\n"
                + "export function renderDocs() { throw new Error('renderDocs broke') }\n"
                + "export function resolve() { return 'not/in/the/tree.pm' }\n"
                + "export function registryUrl() { return 'javascript:alert(1)' }\n",
        },
    },
    gone: {
        manifest: { format: 1, name: 'gone', title: 'Gone', highlighter: { grammar: 'missing.json' }, page: 'missing.js' },
        files: {},
    },
};
const LINKED = ['perl', 'javascript', 'typescript', 'markdown', 'css'];

let dir;
const warnings = [];
// The <style> elements page modules add.
const styles = [];
let plugins;
const realWarn = console.warn;

before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-test-'));
    const langs = path.join(dir, 'languages');
    fs.mkdirSync(langs);
    for (const name of LINKED) fs.symlinkSync(path.join(SHIPPED, name), path.join(langs, name));
    for (const [name, p] of Object.entries(OWN)) {
        for (const [file, content] of Object.entries(p.files)) {
            fs.mkdirSync(path.dirname(path.join(langs, name, file)), { recursive: true });
            fs.writeFileSync(path.join(langs, name, file), content);
        }
    }
    const languages = [
        ...LINKED.map(name => ({ name, set: 'shipped', manifest: shipped(name) })),
        ...Object.entries(OWN).map(([name, p]) => ({ name, set: 'user', manifest: p.manifest })),
    ];
    globalThis.document = {
        baseURI: pathToFileURL(dir + '/').href,
        createElement: () => ({ dataset: {}, textContent: '' }),
        head: { append: style => styles.push(style) },
    };
    globalThis.fetch = async url => {
        const u = String(url);
        if (u === 'api/languages') return new Response(JSON.stringify({ format: 1, languages, problems: [] }));
        try {
            return new Response(fs.readFileSync(fileURLToPath(u)));
        }
        catch {
            return new Response('not found', { status: 404 });
        }
    };
    console.warn = (...args) => warnings.push(args.join(' '));
    plugins = await import('../js/plugins.js');
    await plugins.loadPlugins();
});

after(() => {
    console.warn = realWarn;
    fs.rmSync(dir, { recursive: true, force: true });
});

test('highlighterOf: a shipped hljs language, a plugin\'s grammar (JSON or a module) under its name, else plain', () => {
    assert.equal(plugins.highlighterOf('perl'), 'perl');
    assert.equal(plugins.highlighterOf('css'), 'css', 'a minimal plugin is highlighted');
    assert.equal(plugins.highlighterOf('gram'), 'gram');
    assert.match(hljs.highlight('a kw b', { language: 'gram' }).value, /<span class="hljs-keyword">kw<\/span>/, 'the JSON grammar registered');
    assert.equal(plugins.highlighterOf('gramjs'), 'gramjs');
    assert.match(hljs.highlight('a zz', { language: 'gramjs' }).value, /hljs-title/, 'the module grammar registered');
    assert.equal(plugins.highlighterOf('later'), null, 'an hljs name the page does not ship');
    assert.equal(plugins.highlighterOf('gone'), null, 'a grammar that fails to load');
    for (const kind of ['text', 'image', 'no-such', undefined, 'constructor']) assert.equal(plugins.highlighterOf(kind), null, String(kind));
});

test('exampleLanguageOf: the first docs format\'s examples, when highlight.js has it', () => {
    assert.equal(plugins.exampleLanguageOf('perl'), 'perl');
    assert.equal(plugins.exampleLanguageOf('typescript'), 'typescript');
    assert.equal(plugins.exampleLanguageOf('markdown'), null);
    assert.equal(plugins.exampleLanguageOf('css'), null, 'no docs');
    assert.equal(plugins.exampleLanguageOf('text'), null);
});

test('pageDocs: through the page module, TypeScript through JavaScript\'s; none without one, a throw is none', async () => {
    const { markdown } = await import('../js/docs.js');
    const ctx = kind => ({ kind, path: 'x', block: 'b', markdown, escapeHtml: s => s });
    assert.match(plugins.pageDocs('markdown', '# T', ctx('markdown')), /<h1>T<\/h1>/);
    assert.match(plugins.pageDocs('typescript', '/** Hi. */', ctx('typescript')), /<p>Hi\.<\/p>/);
    assert.equal(plugins.pageDocs('perl', '=head1 X', ctx('perl')), null, 'the backend renders POD');
    assert.equal(plugins.pageDocs('css', 'x', ctx('css')), null, 'a minimal plugin');
    assert.equal(plugins.pageDocs('later', 'x', ctx('later')), null, 'a module of another interface version is not used');
    assert.equal(plugins.pageDocs('broken', 'x', ctx('broken')), null, 'a throw is nothing');
});

test('docsClass and docsStyle: a page module\'s style, nested in its kind\'s rendered documentation', () => {
    assert.equal(plugins.docsClass('perl'), 'docs-perl');
    assert.equal(plugins.docsClass('a b"c'), 'docs-a_b_c', 'a kind is a class name, whatever it holds');
    const perl = styles.filter(s => s.dataset.plugin === 'perl');
    assert.equal(perl.length, 1, 'the Perl page module\'s style, once');
    assert.match(perl[0].textContent, /^\.rendered\.docs-perl \{\n[^]*dt \{ font-weight: bold; \}[^]*\n\}$/);
    assert.deepEqual(styles.filter(s => s.dataset.plugin !== 'perl'), [], 'a module with no docsStyle adds none');
});

test('codeRefsOf: a page module\'s findRefs and refHint, or null', () => {
    const perl = plugins.codeRefsOf('perl');
    assert.ok(perl.hint.test('use Foo;'));
    assert.deepEqual(perl.find('use Foo;', '        ').map(r => r.name), ['Foo']);
    assert.ok(plugins.codeRefsOf('typescript'), 'TypeScript, through JavaScript\'s module');
    assert.equal(plugins.codeRefsOf('css'), null);
    assert.equal(plugins.codeRefsOf('markdown'), null, 'a module without findRefs');
    assert.deepEqual(plugins.codeRefsOf('broken').find('x', ' '), [], 'a throw is no refs');
});

test('resolveName: the page module\'s resolve, else the manifest\'s components rule; only paths in the tree', () => {
    const paths = ['lib/Foo.pm', 'lib/Foo/Bar.pm', 'js/a.js', 'js/x.ts', 'lib/Q.pm'];
    assert.equal(plugins.resolveName('perl', 'Foo::Bar', paths, 'lib/Foo.pm'), 'lib/Foo/Bar.pm');
    assert.equal(plugins.resolveName('perl', 'Bar', paths, 'lib/Foo.pm'), null);
    assert.equal(plugins.resolveName('javascript', './x', paths, 'js/a.js'), 'js/x.ts');
    assert.equal(plugins.resolveName('typescript', './a', paths, 'js/x.ts'), 'js/a.js');
    assert.equal(plugins.resolveName('javascript', 'lodash', paths, 'js/a.js'), null);
    assert.equal(plugins.resolveName('broken', 'Q', paths, 'x'), null, 'resolve in place of components, and only to the tree');
    assert.equal(plugins.resolveName('css', 'Foo', paths, 'x'), null, 'no rule');
    assert.equal(plugins.resolveName('text', 'Foo', paths, 'x'), null);
});

test('registryUrlOf: the page module\'s registryUrl, else the manifest\'s registry; only http and https', () => {
    assert.equal(plugins.registryUrlOf('perl', 'List::Util', 'lib/Foo.pm'), 'https://metacpan.org/pod/List::Util');
    assert.equal(plugins.registryUrlOf('perl', 'Some::Where', 'lib/Foo.pm', 'Usage'), 'https://metacpan.org/pod/Some::Where#Usage');
    assert.equal(plugins.registryUrlOf('javascript', 'lodash', 'js/a.js'), 'https://www.npmjs.com/package/lodash', 'npm, the manifest\'s');
    assert.equal(plugins.registryUrlOf('javascript', '@s/p', 'js/a.js'), 'https://www.npmjs.com/package/@s/p');
    assert.equal(plugins.registryUrlOf('typescript', 'node:fs', 'a.ts'), 'https://nodejs.org/api/fs.html', 'a built-in, the module\'s');
    assert.equal(plugins.registryUrlOf('javascript', './gone', 'js/a.js'), null, 'not followed: no fallback to the registry');
    assert.equal(plugins.registryUrlOf('broken', 'X', 'x'), null, 'a URL that is not http or https is not followed');
    assert.equal(plugins.registryUrlOf('css', 'X', 'x'), null, 'no registry');
    assert.equal(plugins.registryUrlOf('markdown', 'X', 'x'), null);
});

test('problems loading are logged, not fatal', () => {
    assert.ok(warnings.some(w => /later/.test(w) && /interface 2/.test(w)), warnings.join('\n'));
    assert.ok(warnings.some(w => /gone/.test(w) && /missing\.json/.test(w)), warnings.join('\n'));
    assert.ok(warnings.some(w => /gone/.test(w) && /missing\.js/.test(w)), warnings.join('\n'));
});
