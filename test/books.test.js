import test from 'node:test';
import assert from 'node:assert/strict';

import { autoBookName } from '../lib/books.js';
import { applyHeaderChanges, SNAPSHOT_KEY } from '../lib/chatFileWriter.js';
import { applyScan, chainOf, findByFile, isMemoryBook, isMemoryUse, ownerOf, setEntry, usersOf } from '../lib/registry.js';
import { backupBookInfo, markBackupText, planRestoreBook } from '../lib/restore.js';
import { hashBook, makeSnapshot, needsRefresh } from '../lib/snapshot.js';

const ROOT = 'Cairo - 2026-12-20@10h00m00s';
const BOOK = autoBookName(ROOT);

test('memory book: automatic name, parent chain, managed, LTM entries or our snapshot; never a hand-attached book', () => {
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: BOOK }), true);
    assert.equal(isMemoryBook({ file: 'Branch #1', worldInfo: BOOK, chain: [ROOT] }), true, 'a branch on its parent\'s book');
    assert.equal(isMemoryBook({ file: 'Branch #1', worldInfo: BOOK }), false);
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: 'Weyland', managed: true }), true);
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: 'Renamed', ltm: true }), true);
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: 'Renamed', snapshotName: 'Renamed' }), true);
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: 'Weyland', snapshotName: 'Old' }), false, 'a stale snapshot of another book');
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: 'Weyland' }), false);
    assert.equal(isMemoryBook({ file: ROOT, worldInfo: null, managed: true }), false);
});

test('links cache: scan, chain, lookups and owner', () => {
    const links = {};
    const chats = [
        { file: ROOT, links: { worldInfo: BOOK, mainChat: null } },
        { file: 'Branch #1', links: { worldInfo: BOOK, mainChat: ROOT } },
        { file: 'Checkpoint #2', links: { worldInfo: BOOK, mainChat: 'Branch #1' } },
        { file: 'Cairo - Shared', links: { worldInfo: 'Weyland', mainChat: null } },
        { file: 'Cairo - Memories', links: { worldInfo: 'Renamed book', mainChat: null } },
        { file: 'Cairo - Restored', links: { worldInfo: BOOK, mainChat: null, restoring: true } },
    ];
    assert.equal(applyScan(links, 'Cairo.png', chats, (b) => b === 'Renamed book'), true);
    assert.deepEqual(Object.keys(links['Cairo.png']).sort(), ['Branch #1', 'Cairo - Memories', 'Cairo - Shared', ROOT, 'Checkpoint #2'].sort(), 'every bound chat is recorded; a pending restore is not');
    assert.equal(links['Cairo.png']['Cairo - Shared'].memory, false);
    assert.equal(links['Cairo.png'][ROOT].memory, true);
    assert.equal(isMemoryUse(links, 'Weyland'), false);
    assert.equal(isMemoryUse(links, BOOK), true);
    assert.equal(links['Cairo.png'][ROOT].managed, true);
    assert.equal(links['Cairo.png']['Branch #1'].managed, false);
    assert.deepEqual(chainOf(links, 'Cairo.png', 'Checkpoint #2'), ['Branch #1', ROOT]);
    assert.deepEqual(usersOf(links, BOOK).map((u) => u.file), ['Branch #1', ROOT, 'Checkpoint #2']);
    assert.equal(ownerOf(links, BOOK).file, ROOT);
    assert.equal(ownerOf(links, 'Renamed book').file, 'Cairo - Memories');
    assert.deepEqual(findByFile(links, 'Branch #1').map((f) => f.avatar), ['Cairo.png']);
    assert.equal(applyScan(links, 'Cairo.png', chats, (b) => b === 'Renamed book'), false, 'a second identical scan changes nothing');

    assert.equal(setEntry(links, 'Cairo.png', 'Cairo - Memories', { book: 'Renamed book', parent: null, managed: true }), true);
    applyScan(links, 'Cairo.png', chats, () => false);
    assert.equal(links['Cairo.png']['Cairo - Memories']?.memory, true, 'a managed book stays a memory book on rescan');
    assert.equal(setEntry(links, 'Cairo.png', ROOT, null), true);
    assert.equal(applyScan(links, 'Cairo.png', [], () => false), true);
    assert.equal(links['Cairo.png'], undefined);
});

test('snapshot hash and refresh decisions', () => {
    const data = { entries: { 0: { key: ['a'], content: 'x' } } };
    const snap = makeSnapshot('B', data, 5);
    assert.equal(snap.hash, hashBook(data));
    assert.notEqual(snap.data, data, 'a copy, not the cached object');
    assert.equal(needsRefresh(snap, 'B', structuredClone(data)), false);
    assert.equal(needsRefresh(snap, 'B', { entries: {} }), true);
    assert.equal(needsRefresh(snap, 'C', data), true, 'the book changed');
    assert.equal(needsRefresh(null, 'B', data), true);
    assert.equal(needsRefresh({ name: 'B', data }, 'B', data), false, 'an old snapshot without a hash');
    assert.equal(needsRefresh(snap, 'B', null), false);
});

test('a book move renames the snapshot; a detach removes it', () => {
    const lines = [{ chat_metadata: { world_info: 'A', [SNAPSHOT_KEY]: { name: 'A', savedAt: 1, data: {} } } }];
    assert.equal(applyHeaderChanges(lines, { world_info: 'B' }), true);
    assert.equal(lines[0].chat_metadata[SNAPSHOT_KEY].name, 'B');
    assert.equal(applyHeaderChanges(lines, { world_info: undefined }), true);
    assert.equal(SNAPSHOT_KEY in lines[0].chat_metadata, false);
});

test('restore: the book plan and the header mark', () => {
    const header = { user_name: 'U', chat_metadata: { world_info: BOOK, [SNAPSHOT_KEY]: { name: BOOK, savedAt: 1, data: { entries: {} } } } };
    const text = `${JSON.stringify(header)}\n{"mes":"a"}\n{"mes":"b"}`;
    const info = backupBookInfo(text);
    assert.equal(info.worldInfo, BOOK);
    assert.ok(info.snapshot);
    const deps = { bookExists: () => true, isMemoryBook: () => true };
    assert.deepEqual(planRestoreBook(info, deps), { book: 'copy', ask: false });
    assert.deepEqual(planRestoreBook({ worldInfo: BOOK, snapshot: null }, deps), { book: null, ask: true });
    assert.deepEqual(planRestoreBook({ worldInfo: BOOK, snapshot: null }, { ...deps, bookExists: () => false }), { book: 'none', ask: false });
    assert.deepEqual(planRestoreBook({ worldInfo: 'Weyland', snapshot: null }, { ...deps, isMemoryBook: () => false }), { book: null, ask: false });
    assert.deepEqual(planRestoreBook({ worldInfo: null, snapshot: null }, deps), { book: null, ask: false });

    const marked = markBackupText(text, { book: 'copy', from: 'x.jsonl', at: 1 });
    assert.equal(marked.slice(marked.indexOf('\n')), text.slice(text.indexOf('\n')), 'messages pass through byte for byte');
    const markedHeader = JSON.parse(marked.slice(0, marked.indexOf('\n')));
    assert.deepEqual(markedHeader.chat_metadata.weyland_chatorganizer_restore, { book: 'copy', from: 'x.jsonl', at: 1 });
    assert.equal(markedHeader.user_name, 'U');
    assert.deepEqual(backupBookInfo('not json'), { worldInfo: null, snapshot: null });
});
