import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autoBookName, hasLtmEntries, isOwnBookName } from '../lib/books.js';
import { applyChildRename, applyHeaderChanges, createChatFileWriter, linksOf } from '../lib/chatFileWriter.js';
import { collectRelated, describeRename, renameChatWithBook } from '../lib/rename.js';

test('autoBookName follows LTM and core /getchatbook exactly', () => {
    assert.equal(autoBookName('Eve - 2026-12-11@22h57m21s'), 'Chat_Book_Eve_2026_12_11_22h57m21s');
    assert.equal(autoBookName('Weybot - Kimi'), 'Chat_Book_Weybot_Kimi');
    assert.equal(autoBookName('x'.repeat(100)).length, 64);
    assert.equal(hasLtmEntries({ entries: { 0: { automationId: 'ltm:abc' } } }), true);
    assert.equal(hasLtmEntries({ entries: { 0: { automationId: '12' } } }), false);
});

test('linksOf reads only the link fields', () => {
    const lines = [
        { user_name: 'U', chat_metadata: { world_info: 'B', main_chat: 'P', integrity: 'i', other: 1 } },
        { mes: 'hi', extra: { branches: ['Branch #1', 7] } },
        { mes: 'yo', extra: { bookmark_link: 'Checkpoint #1' } },
        { mes: 'no extra' },
    ];
    assert.deepEqual(linksOf(lines), { worldInfo: 'B', mainChat: 'P', children: [{ name: 'Branch #1', kind: 'branch' }, { name: 'Checkpoint #1', kind: 'checkpoint' }], snapshotName: null, restoring: false });
    assert.deepEqual(linksOf([{}]), { worldInfo: null, mainChat: null, children: [], snapshotName: null, restoring: false });
    const marked = linksOf([{ chat_metadata: { world_info: 'B', weyland_chatorganizer_book: { name: 'B', data: {} }, weyland_chatorganizer_restore: { book: 'copy' } } }]);
    assert.equal(marked.snapshotName, 'B');
    assert.equal(marked.restoring, true);
});

test('applyHeaderChanges allows only the named keys and keeps the rest of the header', () => {
    const lines = [{ user_name: 'U', chat_metadata: { world_info: 'A', integrity: 'keep' } }];
    assert.equal(applyHeaderChanges(lines, { world_info: 'B', main_chat: 'P' }), true);
    assert.deepEqual(lines[0].chat_metadata, { world_info: 'B', integrity: 'keep', main_chat: 'P' });
    assert.equal(applyHeaderChanges(lines, { world_info: 'B' }), false);
    assert.equal(applyHeaderChanges(lines, { world_info: undefined }), true);
    assert.equal('world_info' in lines[0].chat_metadata, false);
    assert.throws(() => applyHeaderChanges(lines, { integrity: 'x' }), /not allowed/);
});

test('applyChildRename renames branch and checkpoint entries only', () => {
    const lines = [{}, { extra: { branches: ['Old', 'Other'] } }, { extra: { bookmark_link: 'Old' } }, { extra: { bookmark_link: 'Keep' } }];
    assert.equal(applyChildRename(lines, 'Old', 'New'), true);
    assert.deepEqual(lines[1].extra.branches, ['New', 'Other']);
    assert.equal(lines[2].extra.bookmark_link, 'New');
    assert.equal(lines[3].extra.bookmark_link, 'Keep');
    assert.equal(applyChildRename(lines, 'Missing', 'X'), false);
});

// ---------------------------------------------------------------- the orchestrator, against a fake I/O layer

const ROOT = 'Cairo - 2026-12-20@10h00m00s';
const BOOK = autoBookName(ROOT);

function fakeWorld({ failSet = new Set(), failRollback = new Set(), taken = [], open = null, sanitize = (n) => n, broken = [] } = {}) {
    const calls = [];
    const books = new Set([BOOK, ...taken]);
    const files = {
        // Like core on disk: the parent's message lost the branch entry (core never saved it), so only the
        // children's own headers link them.
        [ROOT]: { worldInfo: BOOK, mainChat: null, children: [] },
        'Branch #1': { worldInfo: BOOK, mainChat: ROOT, children: [{ name: 'Checkpoint #2', kind: 'checkpoint' }] },
        'Checkpoint #2': { worldInfo: BOOK, mainChat: 'Branch #1', children: [] },
        'Cairo - Other': { worldInfo: null, mainChat: null, children: [] },
        'Cairo - Empty': 'empty',
    };
    const rolledBack = new Set();
    /** @type {import('../lib/rename.js').RenameIO} */
    const io = {
        async readLinks(file) {
            if (files[file] === 'empty') throw Object.assign(new Error('empty'), { reason: 'empty' });
            if (!files[file] || broken.includes(file)) throw Object.assign(new Error('http'), { reason: 'http' });
            return structuredClone(files[file]);
        },
        async renameFile(file, newName) {
            calls.push(['renameFile', file, newName]);
            return sanitize(newName);
        },
        async bookExists(name) {
            return books.has(name);
        },
        async copyBook(from, to) {
            calls.push(['copyBook', from, to]);
            books.add(to);
        },
        async deleteBook(name) {
            calls.push(['deleteBook', name]);
            return books.delete(name);
        },
        async setChatKeys(file, changes) {
            const rollback = changes.world_info === BOOK;
            if (!rollback && failSet.has(file)) throw new Error('integrity');
            if (rollback && failRollback.has(file)) throw new Error('integrity');
            if (rollback) rolledBack.add(file);
            calls.push(['setChatKeys', file, changes]);
        },
        async renameChildLink(parent, oldName, newName) {
            calls.push(['renameChildLink', parent, oldName, newName]);
            return true;
        },
        isOpen: (file) => file === open,
        moveLtmState(oldId, newId) {
            calls.push(['moveLtmState', oldId, newId]);
        },
        bookkeeping(oldBook, newBook) {
            calls.push(['bookkeeping', oldBook, newBook]);
        },
    };
    return { io, calls, books, rolledBack, files };
}

async function run(world, { file = ROOT, newName = 'Cairo - Picnic', renameBook = true } = {}) {
    const links = await world.io.readLinks(file);
    const { related, unreadable } = await collectRelated(file, Object.keys(world.files), world.io.readLinks);
    return renameChatWithBook({ file, newName, renameBook, links, related, unreadable, io: world.io });
}

test('collectRelated reads every other chat; empty files are skipped, unreadable ones reported', async () => {
    const world = fakeWorld({ broken: ['Cairo - Other'] });
    const links = await world.io.readLinks(ROOT);
    const { related, unreadable } = await collectRelated(ROOT, [...Object.keys(world.files), 'Gone #9'], world.io.readLinks);
    assert.deepEqual(related.map((m) => m.file), ['Branch #1', 'Checkpoint #2']);
    assert.deepEqual(unreadable, ['Cairo - Other', 'Gone #9']);
    const d = describeRename(ROOT, links, related, (name) => world.books.has(name));
    assert.deepEqual(d, { book: BOOK, ownBook: true, sharing: 2 });
    assert.equal(describeRename('Branch #1', world.files['Branch #1'], [], () => true).ownBook, false, 'a branch on its parent\'s book has no own book');
});

test('rename moves the book: copy, repoint every chat, then delete the old one', async () => {
    const world = fakeWorld();
    const report = await run(world);
    const target = autoBookName('Cairo - Picnic');
    assert.equal(report.newFile, 'Cairo - Picnic');
    assert.deepEqual(report.book, { status: 'renamed', from: BOOK, to: target });
    assert.deepEqual(world.calls.map((c) => c[0]), ['renameFile', 'copyBook', 'setChatKeys', 'setChatKeys', 'setChatKeys', 'bookkeeping', 'deleteBook', 'moveLtmState']);
    assert.deepEqual(world.calls.filter((c) => c[0] === 'setChatKeys').map((c) => [c[1], c[2]]), [
        ['Cairo - Picnic', { world_info: target }],
        ['Branch #1', { world_info: target, main_chat: 'Cairo - Picnic' }],
        ['Checkpoint #2', { world_info: target }],
    ]);
    assert.deepEqual(report.nav.updated, ['Branch #1']);
    assert.ok(!world.books.has(BOOK) && world.books.has(target));
});

test('the book name follows the sanitized chat name', async () => {
    const world = fakeWorld({ sanitize: (n) => n.replace(/[?:]/g, '') });
    const report = await run(world, { newName: 'Cairo: picnic?' });
    assert.equal(report.newFile, 'Cairo picnic');
    assert.equal(report.book.to, autoBookName('Cairo picnic'));
});

test('a taken book name leaves the book alone but still fixes navigation', async () => {
    const world = fakeWorld({ taken: [autoBookName('Cairo - Picnic')] });
    const report = await run(world);
    assert.equal(report.book.status, 'name-taken');
    assert.ok(!world.calls.some((c) => c[0] === 'copyBook' || c[0] === 'deleteBook'));
    assert.deepEqual(world.calls.filter((c) => c[0] === 'setChatKeys').map((c) => [c[1], c[2]]), [['Branch #1', { main_chat: 'Cairo - Picnic' }]]);
});

test('with the toggle off only the file and navigation change', async () => {
    const world = fakeWorld();
    const report = await run(world, { renameBook: false });
    assert.equal(report.book.status, 'untouched');
    assert.deepEqual(world.calls.map((c) => c[0]), ['renameFile', 'moveLtmState', 'setChatKeys']);
    assert.deepEqual(report.nav.updated, ['Branch #1']);
});

test('a failed repoint rolls every moved chat back and removes the new copy', async () => {
    const world = fakeWorld({ failSet: new Set(['Checkpoint #2']) });
    const report = await run(world);
    assert.equal(report.book.status, 'rolled-back');
    assert.deepEqual([...world.rolledBack].sort(), ['Branch #1', 'Cairo - Picnic']);
    assert.ok(world.books.has(BOOK), 'the old book is kept');
    assert.ok(!world.books.has(autoBookName('Cairo - Picnic')), 'the unused copy is removed');
    assert.ok(!world.calls.some((c) => c[0] === 'bookkeeping'));
});

test('if a rollback fails too, both books stay and the report says which chat uses which', async () => {
    const world = fakeWorld({ failSet: new Set(['Checkpoint #2']), failRollback: new Set(['Branch #1']) });
    const report = await run(world);
    const target = autoBookName('Cairo - Picnic');
    assert.equal(report.book.status, 'split');
    assert.ok(world.books.has(BOOK) && world.books.has(target), 'no chat is left on a deleted book');
    assert.deepEqual(report.book.kept, [
        { file: 'Branch #1', book: target },
        { file: 'Cairo - Picnic', book: BOOK },
        { file: 'Checkpoint #2', book: BOOK },
    ]);
});

test('a chat the scan couldn\'t read keeps the book under its old name; navigation is still fixed', async () => {
    const world = fakeWorld({ broken: ['Cairo - Other'] });
    const report = await run(world);
    assert.equal(report.book.status, 'scan-incomplete');
    assert.deepEqual(report.book.kept, [{ file: 'Cairo - Other', book: BOOK }]);
    assert.ok(!world.calls.some((c) => c[0] === 'copyBook' || c[0] === 'deleteBook'));
    assert.deepEqual(report.nav.updated, ['Branch #1']);
});

test('renaming a branch renames its entry in the parent; an open parent is skipped', async () => {
    const world = fakeWorld();
    const report = await run(world, { file: 'Branch #1', newName: 'Cairo - Detour' });
    assert.equal(report.book.status, 'untouched', 'the book is named after the parent, so it is not this chat\'s own');
    assert.deepEqual(world.calls.find((c) => c[0] === 'renameChildLink'), ['renameChildLink', ROOT, 'Branch #1', 'Cairo - Detour']);
    assert.deepEqual(world.calls.find((c) => c[0] === 'setChatKeys'), ['setChatKeys', 'Checkpoint #2', { main_chat: 'Cairo - Detour' }]);

    const openParent = fakeWorld({ open: ROOT });
    const skipped = await run(openParent, { file: 'Branch #1', newName: 'Cairo - Detour' });
    assert.deepEqual(skipped.nav.skipped, [ROOT]);
    assert.ok(!openParent.calls.some((c) => c[0] === 'renameChildLink'));
});

test('a restored chat waiting for its own copy is neither counted nor moved', async () => {
    const world = fakeWorld();
    world.files['Cairo - Restored'] = { worldInfo: BOOK, mainChat: null, children: [], restoring: true };
    const report = await run(world);
    assert.equal(report.book.status, 'renamed');
    assert.ok(!world.calls.some((c) => c[0] === 'setChatKeys' && c[1] === 'Cairo - Restored'));
    const links = await world.io.readLinks(ROOT);
    const { related } = await collectRelated(ROOT, Object.keys(world.files), world.io.readLinks);
    assert.equal(describeRename(ROOT, links, related, () => true).sharing, 2);
});

test('a book that changed after it was copied is kept, and the chats stay on the copy', async () => {
    const world = fakeWorld();
    world.io.verifyCopy = async () => false;
    const report = await run(world);
    assert.equal(report.book.status, 'old-kept');
    assert.ok(world.books.has(BOOK), 'the old book is not deleted');
    assert.ok(!world.calls.some((c) => c[0] === 'deleteBook'));
    assert.equal(world.calls.filter((c) => c[0] === 'setChatKeys').length, 3);
});

test('the rename toggle goes by the book name: its own, or a restored copy\'s numbered one, never a hand-attached book', () => {
    const own = autoBookName(ROOT);
    const on = (book) => describeRename(ROOT, { worldInfo: book, mainChat: null, children: [] }, [], () => true).ownBook;
    assert.equal(on(own), true);
    assert.equal(on(`${own}_2`), true, 'a restored copy');
    assert.equal(on('WCO Cairo spare'), false, 'a book picked by hand, even if the cache calls it managed');
    assert.equal(on(`${own}_1`), false);
    assert.equal(on('Chat_Book_Other_2'), false);
    const long = 'L'.repeat(80);
    assert.equal(isOwnBookName(long, `${autoBookName(long).substring(0, 61)}_12`), true, 'the number replaces the end of a 64-character name');
});

test('the file writer never writes a chat that was opened, and tells empty from unreadable', async () => {
    const header = { chat_metadata: { world_info: BOOK, integrity: 'u' } };
    let body = [header, { mes: 'hi' }];
    let saves = 0;
    let open = false;
    const fetchImpl = async (url, init) => {
        if (url === '/api/chats/get') return new Response(JSON.stringify(body));
        saves++;
        return new Response(JSON.stringify({ result: 'ok' }));
    };
    const writer = createChatFileWriter({
        fetchImpl,
        getRequestHeaders: () => ({}),
        beforeSave: () => { if (open) throw Object.assign(new Error('open'), { reason: 'open' }); },
    });
    await writer.setHeaderKeys('Cairo.png', ROOT, { world_info: 'New' });
    assert.equal(saves, 1);
    open = true;
    await assert.rejects(writer.setHeaderKeys('Cairo.png', ROOT, { world_info: 'Newer' }), { reason: 'open' });
    assert.equal(saves, 1);
    body = {};
    await assert.rejects(writer.readLinks('Cairo.png', ROOT), { reason: 'unreadable' });
    body = [];
    await assert.rejects(writer.readLinks('Cairo.png', ROOT), { reason: 'empty' });
});
