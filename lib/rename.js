// Chat rename with its memory book and branch/checkpoint links (design §9). All I/O is injected, so the
// step order, verification and rollback are unit-tested; index.js supplies the real implementations.

import { autoBookName } from './books.js';

const FAMILY_LIMIT = 60;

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
 * The chats descended from one chat (its branches and checkpoints, and theirs), with their link fields.
 * @param {string} file
 * @param {Links} links
 * @param {(file: string) => Promise<Links>} readLinks
 * @returns {Promise<{family: {file: string, links: Links}[], unreadable: string[]}>}
 */
export async function collectFamily(file, links, readLinks) {
    const family = [];
    const unreadable = [];
    const seen = new Set([file]);
    const queue = links.children.map((c) => c.name);
    while (queue.length && family.length + unreadable.length < FAMILY_LIMIT) {
        const next = queue.shift();
        if (seen.has(next)) continue;
        seen.add(next);
        try {
            const childLinks = await readLinks(next);
            family.push({ file: next, links: childLinks });
            queue.push(...childLinks.children.map((c) => c.name));
        } catch {
            unreadable.push(next); // a deleted branch leaves its name behind in the parent; nothing to update
        }
    }
    return { family, unreadable };
}

/**
 * What the rename dialog shows: whether the book toggle applies, and how many other chats share the book.
 * @param {string} file
 * @param {Links} links
 * @param {{file: string, links: Links}[]} family
 * @param {(name: string) => boolean} bookExists synchronous check against core's current list
 */
export function describeRename(file, links, family, bookExists) {
    const book = links.worldInfo;
    const ownBook = Boolean(book && book === autoBookName(file) && bookExists(book));
    const sharing = ownBook ? family.filter((m) => m.links.worldInfo === book).length : 0;
    return { book, ownBook, sharing };
}

/**
 * Renames a chat (§9 steps 1–4). Each step verifies before the next; failures after the file rename
 * are reported, not thrown.
 * @param {object} options
 * @param {string} options.file
 * @param {string} options.newName
 * @param {boolean} options.renameBook the dialog's toggle
 * @param {Links} options.links read before the dialog
 * @param {{file: string, links: Links}[]} options.family read before the dialog
 * @param {RenameIO} options.io
 */
export async function renameChatWithBook({ file, newName, renameBook, links, family, io }) {
    const report = {
        newFile: '',
        book: /** @type {{status: string, from?: string, to?: string, kept?: {file: string, book: string}[]}} */ ({ status: 'untouched' }),
        nav: { updated: /** @type {string[]} */ ([]), failed: /** @type {string[]} */ ([]), skipped: /** @type {string[]} */ ([]) },
    };

    // 1. The file. Throws on failure: nothing else has changed yet.
    const newFile = await io.renameFile(file, newName);
    report.newFile = newFile;

    const children = family.filter((m) => m.links.mainChat === file);
    const pendingMainChat = new Set(children.map((c) => c.file));

    // 2. The book.
    const oldBook = links.worldInfo;
    if (renameBook && oldBook && oldBook === autoBookName(file) && await io.bookExists(oldBook)) {
        const target = autoBookName(newFile);
        if (target === oldBook) {
            report.book = { status: 'same-name', from: oldBook, to: target };
        } else if (await io.bookExists(target)) {
            report.book = { status: 'name-taken', from: oldBook, to: target };
        } else {
            let copied = false;
            try {
                await io.copyBook(oldBook, target);
                copied = true;
            } catch {
                report.book = { status: 'copy-failed', from: oldBook, to: target };
            }
            if (copied) {
                const linked = [newFile, ...family.filter((m) => m.links.worldInfo === oldBook).map((m) => m.file)];
                const moved = [];
                const failed = [];
                for (const chat of linked) {
                    if (chat !== newFile && io.isOpen(chat)) {
                        failed.push(chat);
                        continue;
                    }
                    const changes = { world_info: target };
                    if (pendingMainChat.has(chat)) changes.main_chat = newFile;
                    try {
                        await io.setChatKeys(chat, changes);
                        moved.push(chat);
                        if (pendingMainChat.delete(chat)) report.nav.updated.push(chat);
                    } catch {
                        failed.push(chat);
                    }
                }
                if (!failed.length) {
                    // Bookkeeping first: core's deleteWorldInfo drops the old name from the selected list.
                    io.bookkeeping(oldBook, target);
                    await io.deleteBook(oldBook);
                    report.book = { status: 'renamed', from: oldBook, to: target };
                } else {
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
                        report.book = { status: 'rolled-back', from: oldBook, to: target };
                    } else {
                        report.book = {
                            status: 'split', from: oldBook, to: target,
                            kept: [...stuck.map((c) => ({ file: c, book: target })), ...linked.filter((c) => !stuck.includes(c)).map((c) => ({ file: c, book: oldBook }))],
                        };
                    }
                }
            }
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
