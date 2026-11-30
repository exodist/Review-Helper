// Test origin: AI
// The shipped plugins' page modules (standards/PLUGINS.md, section 6.5):
// their pure functions, as the page calls them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import hljs from '../js/languages.js';
import { splitHighlighted, linkRefs } from '../js/logic.js';
import { markdown } from '../js/docs.js';
import * as perl from '../../languages/perl/page.js';
import * as js from '../../languages/javascript/page.js';
import * as ts from '../../languages/typescript/page.js';
import * as md from '../../languages/markdown/page.js';

test('every shipped page module follows page interface 1', () => {
    for (const [name, mod] of Object.entries({ perl, js, ts, md })) assert.equal(mod.pageApi, 1, name);
});

// ---- Perl ----

// zones for a line: ' ' code, 's' each quoted stretch (quotes and qw() too),
// 'c' from # on.
function zonesOf(text) {
    let z = '';
    let quote = null;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (!quote && c === '#') return z + 'c'.repeat(text.length - i);
        if (!quote && (c === "'" || c === '"')) { quote = c; z += 's'; continue }
        if (!quote && text.startsWith('qw(', i)) { quote = ')'; z += 's'; continue }
        if (quote && c === quote) { quote = null; z += 's'; continue }
        z += quote ? 's' : ' ';
    }
    return z;
}
const refs = text => perl.findRefs(text, zonesOf(text)).map(r => [r.name, r.how, text.slice(r.start, r.end)]);

test('perl findRefs: what use, no and require load', () => {
    assert.deepEqual(refs('use Foo::Bar;'), [['Foo::Bar', 'use', 'Foo::Bar']]);
    assert.deepEqual(refs('use List::Util qw(sum max);'), [['List::Util', 'use', 'List::Util']], 'imports are not modules');
    assert.deepEqual(refs('no Moose;'), [['Moose', 'use', 'Moose']]);
    assert.deepEqual(refs('    require Foo::Bar;'), [['Foo::Bar', 'use', 'Foo::Bar']]);
    assert.deepEqual(refs('eval { require Foo; 1 } or die;'), [['Foo', 'use', 'Foo']], 'require in an expression');
    assert.deepEqual(refs('BEGIN { use Foo 1.2; }'), [['Foo', 'use', 'Foo']], 'a version after the name');
    for (const s of ['use strict;', 'use warnings;', 'use v5.36;', 'use 5.036;', 'use lib "lib";', 'use utf8;', 'use constant X => 1;', 'require 5.006;', 'require $file;', 'no warnings "once";']) {
        assert.deepEqual(refs(s), [], s);
    }
    assert.deepEqual(refs('$obj->use(Foo)'), [], 'a method named use');
    assert.deepEqual(refs('my $x = 1; use Foo;'), [['Foo', 'use', 'Foo']], 'after another statement');
    assert.deepEqual(refs('print "use Foo";'), [], 'in a string');
    assert.deepEqual(refs('# use Foo::Bar;'), [], 'in a comment');
});

test('perl findRefs: parent, base, extends and with lists', () => {
    assert.deepEqual(refs("use parent -norequire, 'Foo::Base', \"Other\";"), [['Foo::Base', 'use', 'Foo::Base'], ['Other', 'use', 'Other']], 'options left out');
    assert.deepEqual(refs('use base qw(Some::Base Another);'), [['Some::Base', 'use', 'Some::Base'], ['Another', 'use', 'Another']], 'qw() and not qw itself');
    assert.deepEqual(refs("extends 'Moo::Base';"), [['Moo::Base', 'use', 'Moo::Base']]);
    assert.deepEqual(refs("with 'Role::One', 'Role::Two';"), [['Role::One', 'use', 'Role::One'], ['Role::Two', 'use', 'Role::Two']]);
    assert.deepEqual(refs("with 'R'; my $x = 'Not::This';"), [['R', 'use', 'R']], 'the list ends at its semicolon');
    assert.deepEqual(refs("$self->with('Foo')"), [], 'a method named with');
    assert.deepEqual(refs("use parent 'lower';"), [], 'nothing starting lowercase');
});

test('perl findRefs: qualified and class names in code', () => {
    assert.deepEqual(refs("my $m = Foo::Bar->can('new');"), [['Foo::Bar', 'name', 'Foo::Bar']]);
    assert.deepEqual(refs('Basket->new + Foo::Bar::thing(1)'), [['Basket', 'name', 'Basket'], ['Foo::Bar', 'name', 'Foo::Bar']], 'a function call names its package');
    assert.deepEqual(refs('Foo::thing ()'), [['Foo', 'name', 'Foo']]);
    assert.deepEqual(refs('my $k = Foo::Bar::Baz;'), [['Foo::Bar::Baz', 'name', 'Foo::Bar::Baz']]);
    assert.deepEqual(refs("my $k = 'Foo::Bar'; # Foo::Bar"), [], 'not in a string or a comment');
    assert.deepEqual(refs('package Foo::Bar; sub Foo::Bar::x {}'), [], 'not what package or sub declares');
    assert.deepEqual(refs('$self->SUPER::new; utf8::upgrade($x); __PACKAGE__->x; $obj->Foo::Bar'), [], 'methods, lowercase packages, __PACKAGE__');
    assert.deepEqual(refs('lc->x Foo -> y'), [['Foo', 'name', 'Foo']], 'a class name starts uppercase');
    const zones = 'oooooooooooooooooooo';
    assert.deepEqual(perl.findRefs('$Foo::Bar::VERSION', zones.slice(0, 18)), [], 'variables are not looked into');
});

test('perl refHint: the quick test lines pass before a scan', () => {
    for (const l of ['use Foo;', 'Foo::Bar', 'Foo-&gt;new', '  require X;', "with 'R';"]) assert.match(l, perl.refHint, l);
    for (const l of ['my $x = 1;', 'return $self;', 'sub user {']) assert.doesNotMatch(l, perl.refHint, l);
});

// ---- JavaScript and TypeScript ----

test('jsdocToMarkdown: the comment\'s markers gone, each tag a list item', () => {
    assert.equal(
        js.jsdocToMarkdown('/**\n * Adds two numbers.\n *\n * @param {number} a the first\n *   and more\n * @returns {number}\n */'),
        'Adds two numbers.\n\n\n- **@param** {number} a the first and more\n- **@returns** {number}',
    );
});

test('renderDocs: JSDoc and Markdown through the page\'s Markdown renderer', () => {
    const context = { kind: 'javascript', path: 'a.js', block: 'f', markdown, escapeHtml: s => s };
    assert.match(js.renderDocs('/**\n * Adds.\n * @param {number} a\n */', context), /<strong>@param<\/strong>/);
    assert.equal(js.renderDocs('// not JSDoc', context), null, 'line comments show as source');
    assert.equal(js.renderDocs('/* not JSDoc */', context), null);
    assert.match(js.renderDocs('/** See [x](javascript:alert(1)) and <b>b</b>. */', context), /^<p>See x and &lt;b&gt;b&lt;\/b&gt;\.<\/p>/, 'nothing of the comment runs');
    assert.match(md.renderDocs('# Title\n\nText.', { ...context, kind: 'markdown' }), /<h1>Title<\/h1>\s*<p>Text\.<\/p>/);
});

test('TypeScript\'s page module is JavaScript\'s', () => {
    for (const name of ['pageApi', 'renderDocs', 'findRefs', 'refHint', 'resolve', 'registryUrl']) assert.equal(ts[name], js[name], name);
});

// zones for a line of JavaScript: ' ' code, 's' each quoted stretch, 'c'
// from // on.
function jsZones(text) {
    let z = '';
    let quote = null;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (!quote && text.startsWith('//', i)) return z + 'c'.repeat(text.length - i);
        if (!quote && (c === "'" || c === '"' || c === '`')) { quote = c; z += 's'; continue }
        if (quote && c === quote) { quote = null; z += 's'; continue }
        z += quote ? 's' : ' ';
    }
    return z;
}
const jsRefs = text => js.findRefs(text, jsZones(text)).map(r => [r.name, r.how, text.slice(r.start, r.end)]);

test('js findRefs: the specifier of import, export, dynamic import and require', () => {
    assert.deepEqual(jsRefs("import { a } from './a.js';"), [['./a.js', 'use', './a.js']]);
    assert.deepEqual(jsRefs('import x from "lodash/fp";'), [['lodash', 'use', 'lodash/fp']], 'a package, by its name');
    assert.deepEqual(jsRefs("import '@scope/pkg/sub';"), [['@scope/pkg', 'use', '@scope/pkg/sub']], 'a scoped package, for its effects');
    assert.deepEqual(jsRefs("const fs = require('node:fs');"), [['node:fs', 'use', 'node:fs']], 'a built-in, as written');
    assert.deepEqual(jsRefs("export * from 'fs/promises';"), [['fs/promises', 'use', 'fs/promises']]);
    assert.deepEqual(jsRefs("const m = await import('./m.mjs');"), [['./m.mjs', 'use', './m.mjs']], 'a dynamic import');
    assert.deepEqual(jsRefs("} from 'x';"), [['x', 'use', 'x']], 'the end of an import over several lines');
    assert.deepEqual(jsRefs("import type { T } from './t';"), [['./t', 'use', './t']], 'TypeScript\'s import type');
    assert.deepEqual(jsRefs("import a from 'a'; import b from 'b';"), [['a', 'use', 'a'], ['b', 'use', 'b']]);
    assert.deepEqual(jsRefs('const r = require(`./r`);'), [['./r', 'use', './r']], 'a template literal without a substitution');
});

test('js findRefs: nothing in a comment or a string, and no lookalikes', () => {
    for (const line of [
        "// import x from 'y';", 'const s = "import x from \'y\'";', "obj.require('x');", "Array.from('abc');",
        'const from = \'x\';', 'require(`./${name}`);', "import x from 'a\\'b';", "import('x' + y);", 'require(name);', "import x from '';",
    ]) assert.deepEqual(jsRefs(line), [], line);
    assert.deepEqual(js.findRefs("import x from 'y';", ' '.repeat(18)), [], 'the specifier must be a string');
});

test('js refHint: the quick test lines pass before a scan', () => {
    for (const l of ['import x from', '} from &#x27;x&#x27;;', 'require(', 'await import(']) assert.match(l, js.refHint, l);
    for (const l of ['const x = 1;', 'return y;']) assert.doesNotMatch(l, js.refHint, l);
});

test('js findRefs over real highlighting: linked by linkRefs, comments and strings left alone', () => {
    const src = ["import fs from 'node:fs';", "// import x from 'y';", 'const m = require("./m");', "const s = 'from here';"].join('\n');
    const lines = splitHighlighted(hljs.highlight(src, { language: 'javascript', ignoreIllegals: true }).value);
    const out = lines.map(l => linkRefs(l, js.findRefs, name => ({ href: `#${name}` })));
    assert.match(out[0], /&#x27;<a href="#node:fs">node:fs<\/a>&#x27;/);
    assert.equal(out[1], lines[1], 'a comment');
    assert.match(out[2], /&quot;<a href="#.\/m">.\/m<\/a>&quot;/);
    assert.equal(out[3], lines[3], 'a string');
    const tsLine = splitHighlighted(hljs.highlight("import type { A } from './a';", { language: 'typescript', ignoreIllegals: true }).value)[0];
    assert.match(linkRefs(tsLine, ts.findRefs, name => ({ href: `#${name}` })), /<a href="#.\/a">.\/a<\/a>/, 'TypeScript too');
});

test('js resolve: a relative specifier to its file in the review', () => {
    const paths = ['js/util.js', 'js/text/pad.ts', 'js/lib/index.js', 'ts/pad.ts', 'index.js', 'js/b.json', 'js/c.js', 'js/c.ts', 'js/d.jsx', 'js/e.mts'];
    const from = { kind: 'javascript', path: 'js/main.js' };
    for (const [spec, want] of [
        ['./util.js', 'js/util.js'], ['./util', 'js/util.js'], ['./text/pad', 'js/text/pad.ts'], ['./text/pad.js', 'js/text/pad.ts'],
        ['./lib', 'js/lib/index.js'], ['./lib/', 'js/lib/index.js'], ['../ts/pad', 'ts/pad.ts'], ['../index.js', 'index.js'],
        ['..', 'index.js'], ['./b.json', 'js/b.json'], ['./util.js?raw', 'js/util.js'], ['./c', 'js/c.js'], ['./d', 'js/d.jsx'],
        ['./e.mjs', 'js/e.mts'], ['../../x', null], ['./missing', null], ['lodash', null], ['/abs/x.js', null], ['node:fs', null],
    ]) assert.equal(js.resolve(spec, paths, from), want, spec);
    assert.equal(js.resolve('./c', paths, { kind: 'typescript', path: 'js/main.ts' }), 'js/c.ts', 'a TypeScript file tries .ts first');
    assert.equal(js.resolve('./index.js', paths, { kind: 'javascript', path: 'main.js' }), 'index.js', 'from the top');
    assert.equal(js.resolve('.', paths, { kind: 'javascript', path: 'main.js' }), 'index.js');
    assert.equal(js.resolve('./util', new Set(paths), from), 'js/util.js', 'paths as any iterable');
});

test('js registryUrl: Node built-ins to Node\'s documentation; packages to the registry; the rest not linked', () => {
    for (const [name, want] of [
        ['fs', 'https://nodejs.org/api/fs.html'], ['node:fs/promises', 'https://nodejs.org/api/fs.html'],
        ['node:path', 'https://nodejs.org/api/path.html'], ['stream/web', 'https://nodejs.org/api/webstreams.html'],
        ['node:test', 'https://nodejs.org/api/test.html'], ['trace_events', 'https://nodejs.org/api/tracing.html'],
        ['child_process', 'https://nodejs.org/api/child_process.html'],
        ['test', null], ['lodash', null], ['@scope/pkg', null],
        ['node:nope', ''], ['./x', ''], ['../x', ''], ['/x', ''], ['#internal', ''], ['jsr:@std/x', ''],
        ['https://esm.sh/x', 'https://esm.sh/x'],
    ]) assert.equal(js.registryUrl(name, { kind: 'javascript', path: 'a.js', section: null }), want, name);
});
