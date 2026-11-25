// The tree on the left: directories, files, and the blocks of the file
// shown. In delta mode what changed is colored (added green, deleted red,
// changed blue) and can come first; as is, nothing is.
import { $, el, state, ui, go, fileData, hideTreeOnPhone, review } from './app.js';
import { treeEntries, statusClass, parentDirs, changeRuns, blockStatuses, rangesOverlap } from './logic.js';
import { flagBadge, isFlag, anchorsOn } from './notes.js';

// Directories opened or closed by hand, by path; others follow the default:
// open when something under them changed, in delta mode.
const toggled = new Map();

function isOpen(dir) {
    if (toggled.has(dir.path)) return toggled.get(dir.path);
    if (state.path && parentDirs(state.path).includes(dir.path)) return true;
    return state.mode === 'delta' && dir.changed;
}

export async function renderTree(root) {
    const delta = state.mode === 'delta';
    const blocks = state.path ? await blockNodes(state.path, root) : null;

    const list = dir => el('ul', { class: 'tree-list' }, treeEntries(dir, delta ? ui.order : 'az').map(e => (e.dir ? dirNode(e.dir) : fileNode(e.file))));

    const dirNode = dir => {
        const open = isOpen(dir);
        return el('li', { class: 'tree-dir' },
            el('button', {
                type: 'button',
                class: `node dir ${delta && dir.changed ? 'changed' : ''}`,
                'aria-expanded': String(open),
                onclick: () => {
                    toggled.set(dir.path, !open);
                    renderTree(root);
                },
            }, el('span', { class: 'twisty', 'aria-hidden': 'true' }, open ? '▾' : '▸'), dir.name + '/'),
            open ? list(dir) : null);
    };

    const fileNode = file => {
        const current = file.path === state.path;
        return el('li', { class: 'tree-file' },
            el('button', {
                type: 'button',
                class: `node file ${delta ? statusClass(file.status) : ''} ${current ? 'current' : ''}`,
                title: file.old_path ? `${file.old_path} → ${file.path}` : file.path,
                'aria-current': current ? 'true' : null,
                onclick: () => {
                    hideTreeOnPhone();
                    go({ path: file.path, block: null });
                },
            }, file.name, delta && file.old_path ? el('span', { class: 'was' }, ` ← ${wasName(file)}`) : null,
            flagBadge(review.notes.filter(n => isFlag(n) && anchorsOn(n, file.path, file.blob).length))),
            current ? blocks : null);
    };

    const summary = el('button', {
        type: 'button',
        class: `node root ${state.path ? '' : 'current'}`,
        'aria-current': state.path ? null : 'true',
        onclick: () => go({ path: null, block: null }),
    }, 'Summary');
    $('tree').replaceChildren(summary, list(root));
    $('tree').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
}

// The blocks of the file shown, from its breakdown: colored by what the
// change did to them; deleted ones only in the diff view.
async function blockNodes(path, root) {
    const file = findFile(root, path);
    if (!file) return null;
    const data = await fileData(path, file.old_path ?? null);
    const blocks = data.breakdown ?? [];
    const old = data.old?.breakdown ?? null;
    if (!blocks.length && !(old?.length)) return null;

    const delta = state.mode === 'delta';
    const st = blockStatuses(blocks, old, changeRuns(data.hunks), file.status);
    const node = (b, status) => el('li', { class: 'tree-block' },
        el('button', {
            type: 'button',
            class: `node block ${delta ? statusClass({ added: 'A', deleted: 'D', changed: 'M' }[status]) : ''} ${state.block === b.name ? 'current' : ''}`,
            onclick: () => {
                hideTreeOnPhone();
                go({ block: b.name, ...(status === 'deleted' ? { view: 'diff' } : {}) });
            },
        }, b.name, delta && status !== 'deleted' && b.renamed_from ? el('span', { class: 'was' }, ` ← ${b.renamed_from}`) : null,
        flagBadge(blockFlags(b, status === 'deleted' ? data.old?.blob : data.blob))));

    const items = blocks.map(b => node(b, st.of.get(b.name)));
    if (delta && state.view === 'diff') items.push(...st.deleted.map(b => node(b, 'deleted')));
    return el('ul', { class: 'tree-list blocks' }, items);
}

// What a renamed file was: its old name, or its old path when it moved
// between directories.
function wasName(file) {
    const dir = p => p.slice(0, p.lastIndexOf('/') + 1);
    return dir(file.old_path) === dir(file.path) ? file.old_path.slice(dir(file.path).length) : file.old_path;
}

// The flags on a block's lines, in the content it is in.
function blockFlags(block, blob) {
    return review.notes.filter(n => isFlag(n) && anchorsOn(n, state.path, blob).some(a => a.lines && rangesOverlap(a.lines[0][0], a.lines.at(-1)[1], [...(block.lines ?? []), ...(block.doc_lines ?? [])])));
}

function findFile(dir, path) {
    return dir.files.find(f => f.path === path) ?? dir.dirs.map(d => findFile(d, path)).find(Boolean) ?? null;
}
