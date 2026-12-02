// The tree on the left: directories, files, and the blocks of the file
// shown. In delta mode what changed is colored (added green, deleted red,
// changed blue) and can come first; as is, nothing is. In either, a file
// whose content shown the reviewer has not viewed is bold, as is every
// directory above it; opening the file marks its content viewed.
import { $, el, state, ui, go, fileData, treeData, hideTreeOnPhone, review, shown, postJSON, reloadReview, viewLink } from './app.js';
import { treeEntries, statusClass, parentDirs, changeRuns, blockStatuses, rangesOverlap, viewedBlobs, unviewedPaths } from './logic.js';
import { flagBadge, isFlag, anchorsOn } from './notes.js';

// The file shown whose blocks are closed by hand, or null.
let blocksClosed = null;

// Directories opened or closed by hand, by path; others follow the default:
// open when something under them changed, in delta mode.
const toggled = new Map();

function isOpen(dir) {
    if (toggled.has(dir.path)) return toggled.get(dir.path);
    if (state.path && parentDirs(state.path).includes(dir.path)) return true;
    return state.mode === 'delta' && dir.changed;
}

// The tree drawn last, to draw again once a file is marked viewed.
let lastRoot = null;

export async function renderTree(root) {
    lastRoot = root;
    const delta = state.mode === 'delta';
    const [blocks, oldBlobs] = await Promise.all([state.path ? blockNodes(state.path, root) : null, deletedBlobs(root)]);
    const unviewed = unviewedPaths(root, viewedBlobs(review.seen_files, review.identity.reviewer), oldBlobs);

    const list = dir => el('ul', { class: 'tree-list' }, treeEntries(dir, delta ? ui.order : 'az').map(e => (e.dir ? dirNode(e.dir) : fileNode(e.file))));

    const dirNode = dir => {
        const open = isOpen(dir);
        return el('li', { class: 'tree-dir' },
            el('button', {
                type: 'button',
                class: `node dir ${delta && dir.changed ? 'changed' : ''} ${unviewed.has(dir.path) ? 'unviewed' : ''}`,
                'aria-expanded': String(open),
                onclick: () => {
                    toggled.set(dir.path, !open);
                    renderTree(root);
                },
            }, dir.name + '/', el('span', { class: 'twisty', 'aria-hidden': 'true' }, open ? '▾' : '▸')),
            open ? list(dir) : null);
    };

    // The file shown lists its blocks under it, open at first. Clicking it
    // again closes them, and again opens them; another file opens with its
    // blocks shown. Files, blocks and the summary are links to their view,
    // so a middle click opens one in a new tab (viewLink).
    if (blocksClosed !== state.path) blocksClosed = null;
    const fileNode = file => {
        const current = file.path === state.path;
        const folds = current && !!blocks;
        const open = folds && blocksClosed !== file.path;
        return el('li', { class: 'tree-file' },
            viewLink({
                class: `node file ${delta ? statusClass(file.status) : ''} ${current ? 'current' : ''} ${unviewed.has(file.path) ? 'unviewed' : ''}`,
                title: file.old_path ? `${file.old_path} → ${file.path}` : file.path,
                'aria-current': current ? 'true' : null,
                'aria-expanded': folds ? String(open) : null,
            }, { path: file.path, block: null }, () => {
                if (folds) {
                    blocksClosed = open ? file.path : null;
                    return renderTree(root);
                }
                hideTreeOnPhone();
                go({ path: file.path, block: null });
            }, file.name, delta && file.old_path ? el('span', { class: 'was' }, ` ← ${wasName(file)}`) : null,
            folds ? el('span', { class: 'twisty', 'aria-hidden': 'true' }, open ? '▾' : '▸') : null,
            flagBadge(review.notes.filter(n => isFlag(n) && anchorsOn(n, file.path, file.blob).length))),
            open ? blocks : null);
    };

    const summary = viewLink({
        class: `node root ${state.path ? '' : 'current'}`,
        'aria-current': state.path ? null : 'true',
    }, { path: null, block: null }, () => go({ path: null, block: null }), 'Summary');
    $('tree').replaceChildren(summary, list(root));
    $('tree').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
}

// What each file deleted in the commits shown was before them, by path: the
// content the page shows for it. Only asked for when there is one.
async function deletedBlobs(root) {
    const { base } = shown();
    const deleted = dir => dir.files.some(f => !f.blob) || dir.dirs.some(deleted);
    if (!base || !deleted(root)) return null;
    const { files } = await treeData({ rev: base });
    return new Map(files.filter(f => f.blob).map(f => [f.path, f.blob]));
}

// Mark the content of the file shown viewed by the reviewer, once it is
// drawn, and draw the tree again without its bold.
export async function markViewed(root) {
    const file = state.path ? findFile(root, state.path) : null;
    if (!file) return;
    const data = await fileData(file.path, file.old_path ?? null);
    const blob = data.blob ?? data.old?.blob;
    if (!blob || viewedBlobs(review.seen_files, review.identity.reviewer).has(blob)) return;
    await postJSON('api/seen', { file: blob, seen: true });
    await reloadReview();
    await renderTree(lastRoot);
}

// The blocks of the file shown, from its breakdown: colored by what the
// change did to them; deleted ones only in the diff view. A new file content
// with no breakdown yet lists the old blocks as text, uncolored, as its
// documentation shows them, since the view cannot place them. A deleted
// file's blocks are deleted.
async function blockNodes(path, root) {
    const file = findFile(root, path);
    if (!file) return null;
    const data = await fileData(path, file.old_path ?? null);
    const blocks = data.breakdown ?? [];
    const old = data.old?.breakdown ?? null;
    if (!blocks.length && !(old?.length)) return null;

    const delta = state.mode === 'delta';
    const pending = !data.breakdown && !!data.blob;
    const st = pending ? { of: new Map(), deleted: [] } : blockStatuses(blocks, old, changeRuns(data.hunks), file.status);
    const node = (b, status) => {
        if (pending) return el('li', { class: 'tree-block' }, el('span', { class: 'node block' }, b.name, flagBadge(blockFlags(b, data.old?.blob))));
        const to = { path, block: b.name, ...(status === 'deleted' ? { view: 'diff' } : {}) };
        return el('li', { class: 'tree-block' },
            viewLink({
                class: `node block ${delta ? statusClass({ added: 'A', deleted: 'D', changed: 'M' }[status]) : ''} ${state.block === b.name ? 'current' : ''}`,
            }, to, () => {
                hideTreeOnPhone();
                go(to);
            }, b.name, delta && status !== 'deleted' && b.renamed_from ? el('span', { class: 'was' }, ` ← ${b.renamed_from}`) : null,
            flagBadge(blockFlags(b, status === 'deleted' ? data.old?.blob : data.blob))));
    };

    const items = (pending ? old : blocks).map(b => node(b, st.of.get(b.name)));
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
