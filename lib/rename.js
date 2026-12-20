// Chat rename with its memory book and branch/checkpoint links (design §9). All I/O is injected, so the
// step order, verification and rollback are unit-tested; index.js supplies the real implementations.

import { autoBookName, isOwnBookName } from './books.js';

const SCAN_CONCURRENCY = 4;

/**
 * @typedef {{worldInfo: string|null, mainChat: string|null, children: {name: string, kind: string}[]}} Links
 * @typedef {object} RenameIO
 * @property {(file: string) => Promise<Links>} readLinks the chat's link fields (open chat from memory, closed from its file)
 * @property {(file: string, newName: string) => Promise<string>} renameFile renames and verifies; resolves to the actual (sanitized) new name
 * @property {(name: string) => Promise<boolean>} bookExists after refreshing core's list
 * @property {(from: string, to: string) => Promise<void>} copyBook saves a copy and verifies it exists
 * @property {(name: string) => Promise<boolean>} deleteBook
 * @property {(file: string, changes: Record<string, any>) => Promise<void>} setChatKeys world_info / main_chat on one chat
 * @property {(parentFile: string, oldName: string, newName: string) => Promise<boolean>} renameChildLink
 * @property {(file: string) => boolean} isOpen
 * @property {(oldId: string, newId: string) => void} moveLtmState
 * @property {(oldBook: string, newBook: string) => void} bookkeeping core's selected books and character lore lists
 */

/**
 * Every other chat of the character, with its link fields. Core records a new branch in its parent only in
 * memory and switches chats without saving, so the parent's list can't be trusted: the child's own header
 * (main_chat, world_info) is the only reliable link, and finding it means reading each chat.
 * @param {string} file the chat being renamed
 * @param {string[]} files all of the character's chat names, without .jsonl
 * @param {(file: string) => Promise<Links>} readLinks
 * @returns {Promise<{related: {file: string, links: Links}[], unreadable: string[]}>}
 */
export async function collectRelated(file, files, readLinks) {
    const queue = files.filter((f) => f !== file);
    const related = [];
    const unreadable = [];
    async function worker() {
        while (queue.length) {
            const next = /** @type {string} */ (queue.shift());
            try {
                related.push({ file: next, links: await readLinks(next) });
            } catch (error) {
                // An empty chat file has no header and so no book or parent; anything else is a real gap.
                if (error?.reason !== 'empty') unreadable.push(next);
            }
        }
    }
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, worker));
    const byName = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
    return { related: related.sort(byName), unreadable: unreadable.sort() };
}

/**
 * What the rename dialog shows: whether the book toggle applies, and how many other chats share the book.
 * @param {string} file
 * @param {Links} links
 * @param {{file: string, links: Links}[]} related
 * @param {(name: string) => boolean} bookExists synchronous check against core's current list
 */
export function describeRename(file, links, related, bookExists) {
    const book = links.worldInfo;
    // Decided by the name alone (a restored copy is ..._2): a hand-attached book is never offered.
    const ownBook = Boolean(isOwnBookName(file, book) && bookExists(book));
    const sharing = ownBook ? related.filter((m) => m.links.worldInfo === book && !m.links.restoring).length : 0;
    return { book, ownBook, sharing };
}

/**
 * Moves a book to a new name for every chat on it (design §9 step 2): save a copy, repoint each chat,
 * and only then delete the old book. If a chat can't be repointed, the moved ones go back to the old
 * book and the copy is removed; if that fails too, both books stay and the result says which chat
 * uses which. A chat is never left on a deleted book.
 * @param {object} options
 * @param {string} options.oldBook
 * @param {string} options.target
 * @param {string[]} options.chats every chat on the old book
 * @param {Pick<RenameIO, 'copyBook'|'setChatKeys'|'deleteBook'|'bookkeeping'> & {verifyCopy?: (oldBook: string, target: string) => Promise<boolean>}} options.io
 * @param {(chat: string) => Record<string, any>} [options.extraChanges] header changes to make in the same write
 * @returns {Promise<{result: {status: string, from: string, to: string, kept?: {file: string, book: string}[]}, moved: string[]}>}
 */
export async function moveBook({ oldBook, target, chats, io, extraChanges = () => ({}) }) {
    try {
        await io.copyBook(oldBook, target);
    } catch {
        return { result: { status: 'copy-failed', from: oldBook, to: target }, moved: [] };
    }
    const moved = [];
    const failed = [];
    for (const chat of chats) {
        try {
            await io.setChatKeys(chat, { world_info: target, ...extraChanges(chat) });
            moved.push(chat);
        } catch {
            failed.push(chat);
        }
    }
    if (!failed.length) {
        // LTM may have written into the old book after the copy was taken: never delete what the copy lacks.
        if (io.verifyCopy && !await io.verifyCopy(oldBook, target)) {
            io.bookkeeping(oldBook, target, moved, { oldKept: true });
            return { result: { status: 'old-kept', from: oldBook, to: target }, moved };
        }
        // Bookkeeping first: core's deleteWorldInfo drops the old name from the selected list.
        io.bookkeeping(oldBook, target, moved, { oldKept: false });
        await io.deleteBook(oldBook);
        return { result: { status: 'renamed', from: oldBook, to: target }, moved };
    }
    // Put the moved chats back on the old book; never leave a chat on a deleted book.
    const stuck = [];
    for (const chat of moved) {
        try {
            await io.setChatKeys(chat, { world_info: oldBook });
        } catch {
            stuck.push(chat);
        }
    }
    if (!stuck.length) {
        await io.deleteBook(target);
        return { result: { status: 'rolled-back', from: oldBook, to: target }, moved: [] };
    }
    return {
        result: {
            status: 'split', from: oldBook, to: target,
            kept: [...stuck.map((c) => ({ file: c, book: target })), ...chats.filter((c) => !stuck.includes(c)).map((c) => ({ file: c, book: oldBook }))],
        },
        moved: stuck,
    };
}

/**
 * Renames a chat (§9 steps 1–4). Each step verifies before the next; failures after the file rename
 * are reported, not thrown.
 * @param {object} options
 * @param {string} options.file
 * @param {string} options.newName
 * @param {boolean} options.renameBook the dialog's toggle
 * @param {Links} options.links read before the dialog
 * @param {{file: string, links: Links}[]} options.related the character's other chats, read before the dialog
 * @param {string[]} [options.unreadable] chats the scan couldn't read: the book can't be moved safely
 * @param {RenameIO} options.io
 */
export async function renameChatWithBook({ file, newName, renameBook, links, related, unreadable = [], io }) {
    const report = {
        newFile: '',
        book: /** @type {{status: string, from?: string, to?: string, kept?: {file: string, book: string}[]}} */ ({ status: 'untouched' }),
        nav: { updated: /** @type {string[]} */ ([]), failed: /** @type {string[]} */ ([]), skipped: /** @type {string[]} */ ([]) },
    };

    // 1. The file. Throws on failure: nothing else has changed yet.
    const newFile = await io.renameFile(file, newName);
    report.newFile = newFile;

    const children = related.filter((m) => m.links.mainChat === file);
    const pendingMainChat = new Set(children.map((c) => c.file));

    // 2. The book.
    const oldBook = links.worldInfo;
    if (renameBook && oldBook && oldBook === autoBookName(file) && await io.bookExists(oldBook)) {
        const target = autoBookName(newFile);
        if (target === oldBook) {
            report.book = { status: 'same-name', from: oldBook, to: target };
        } else if (unreadable.length) {
            // A chat we couldn't read may use the book; deleting it could strand that chat.
            report.book = { status: 'scan-incomplete', from: oldBook, to: target, kept: unreadable.map((c) => ({ file: c, book: oldBook })) };
        } else if (await io.bookExists(target)) {
            report.book = { status: 'name-taken', from: oldBook, to: target };
        } else {
            // A restore that hasn't completed carries its own copy and isn't a user of this book (design §11).
            const chats = [newFile, ...related.filter((m) => m.links.worldInfo === oldBook && !m.links.restoring).map((m) => m.file)];
            const moved = await moveBook({
                oldBook, target, chats, io,
                extraChanges: (chat) => (pendingMainChat.has(chat) ? { main_chat: newFile } : {}),
            });
            report.book = moved.result;
            for (const chat of moved.moved) if (pendingMainChat.delete(chat)) report.nav.updated.push(chat);
        }
    }

    // 3. LTM's own per-chat leftovers follow the new id.
    try {
        io.moveLtmState(file, newFile);
    } catch { /* LTM's shape differs: skip silently */ }

    // 4. Branch and checkpoint navigation, whether or not the book moved.
    for (const child of pendingMainChat) {
        if (io.isOpen(child)) {
            report.nav.skipped.push(child);
            continue;
        }
        try {
            await io.setChatKeys(child, { main_chat: newFile });
            report.nav.updated.push(child);
        } catch {
            report.nav.failed.push(child);
        }
    }
    if (links.mainChat) {
        if (io.isOpen(links.mainChat)) {
            report.nav.skipped.push(links.mainChat);
        } else {
            try {
                if (await io.renameChildLink(links.mainChat, file, newFile)) report.nav.updated.push(links.mainChat);
            } catch {
                report.nav.failed.push(links.mainChat);
            }
        }
    }
    return report;
}
