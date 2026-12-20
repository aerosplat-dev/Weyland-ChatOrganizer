// The chat–book links cache and the memory-book rule (design §10). Pure: functions over the plain
// object stored at extension_settings[MODULE].links, shaped { [avatar]: { [file]: Entry } }.
// The chat files' world_info stays the source of truth; this only saves reading every file.
// Every chat-bound book is recorded, memory book or not, so a book's users are always all known:
// a hand-attached shared book must never look unused.

import { autoBookName, isOwnBookName } from './books.js';

/**
 * @typedef {{book: string, parent: string|null, managed: boolean, memory: boolean}} Entry
 * @typedef {Record<string, Record<string, Entry>>} Links
 */

/**
 * Whether a chat-bound book counts as a memory book: snapshotted, copied, offered for deletion,
 * intercepted in the editor, and restored when missing. Shared world books attached by hand never do.
 * @param {object} chat
 * @param {string} chat.file
 * @param {string|null} chat.worldInfo
 * @param {string[]} [chat.chain] the chats its main_chat chain leads to, nearest first
 * @param {boolean} [chat.managed] recorded as ours (renamed or restored by us)
 * @param {boolean} [chat.ltm] the book holds an LTM entry
 * @param {string|null} [chat.snapshotName] the book our snapshot in this chat copies
 */
export function isMemoryBook({ file, worldInfo, chain = [], managed = false, ltm = false, snapshotName = null }) {
    if (!worldInfo) return false;
    if (worldInfo === autoBookName(file)) return true;
    if (chain.some((name) => autoBookName(name) === worldInfo)) return true;
    return Boolean(managed || ltm || snapshotName === worldInfo);
}

/** @param {Links} links @param {string} avatar @param {string} file @returns {Entry|null} */
export function getEntry(links, avatar, file) {
    return links?.[avatar]?.[file] ?? null;
}

/**
 * Sets or (with null) removes one entry. Returns whether anything changed.
 * @param {Links} links @param {string} avatar @param {string} file @param {Entry|null} entry
 */
export function setEntry(links, avatar, file, entry) {
    const current = getEntry(links, avatar, file);
    if (!entry) {
        if (!current) return false;
        delete links[avatar][file];
        if (!Object.keys(links[avatar]).length) delete links[avatar];
        return true;
    }
    const next = { book: entry.book, parent: entry.parent ?? null, managed: Boolean(entry.managed), memory: entry.memory !== false };
    if (current && current.book === next.book && current.parent === next.parent && current.managed === next.managed && current.memory === next.memory) return false;
    (links[avatar] ??= {})[file] = next;
    return true;
}

/** The chats its parent links lead to, nearest first (stops on loops). */
export function chainOf(links, avatar, file, firstParent = undefined) {
    const chain = [];
    const seen = new Set([file]);
    let next = firstParent !== undefined ? firstParent : getEntry(links, avatar, file)?.parent ?? null;
    while (next && !seen.has(next) && chain.length < 50) {
        chain.push(next);
        seen.add(next);
        next = getEntry(links, avatar, next)?.parent ?? null;
    }
    return chain;
}

/** Entries for a chat file name, across characters (core's CHAT_DELETED names only the file). */
export function findByFile(links, file) {
    const found = [];
    for (const [avatar, chats] of Object.entries(links ?? {})) {
        if (chats[file]) found.push({ avatar, file, entry: chats[file] });
    }
    return found;
}

/** Every chat registered on a book. */
export function usersOf(links, book) {
    const found = [];
    for (const [avatar, chats] of Object.entries(links ?? {})) {
        for (const [file, entry] of Object.entries(chats)) if (entry.book === book) found.push({ avatar, file, entry });
    }
    return found.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** Whether any chat uses the book as its memory book. */
export function isMemoryUse(links, book) {
    return usersOf(links, book).some((u) => u.entry.memory);
}

/**
 * The chat a memory book belongs to: the user whose automatic name it is, else the user nearest the
 * top of the parent chain, else the first user.
 * @param {Links} links @param {string} book
 */
export function ownerOf(links, book) {
    const users = usersOf(links, book).filter((u) => u.entry.memory);
    if (!users.length) return null;
    const named = users.find((u) => autoBookName(u.file) === book);
    if (named) return named;
    const files = new Set(users.map((u) => u.file));
    return users.find((u) => !u.entry.parent || !files.has(u.entry.parent)) ?? users[0];
}

/**
 * Replaces one character's entries from a full read of its chats.
 * @param {Links} links
 * @param {string} avatar
 * @param {{file: string, links: {worldInfo: string|null, mainChat: string|null, snapshotName?: string|null, restoring?: boolean}}[]} chats
 * @param {(book: string) => boolean} ltmBook whether the book holds an LTM entry
 * @returns {boolean} changed
 */
export function applyScan(links, avatar, chats, ltmBook) {
    const before = JSON.stringify(links[avatar] ?? {});
    const previous = links[avatar] ?? {};
    const parents = Object.fromEntries(chats.map((c) => [c.file, c.links.mainChat]));
    /** @type {Record<string, Entry>} */
    const next = {};
    for (const { file, links: l } of chats) {
        // A restore that hasn't completed yet isn't a user of the original book (design §11).
        if (!l.worldInfo || l.restoring) continue;
        const chain = [];
        const seen = new Set([file]);
        for (let p = l.mainChat; p && !seen.has(p) && chain.length < 50; p = parents[p] ?? null) {
            chain.push(p);
            seen.add(p);
        }
        const kept = previous[file]?.book === l.worldInfo && previous[file]?.managed;
        const managed = Boolean(kept || isOwnBookName(file, l.worldInfo));
        const memory = isMemoryBook({ file, worldInfo: l.worldInfo, chain, managed, ltm: ltmBook(l.worldInfo), snapshotName: l.snapshotName ?? null });
        next[file] = { book: l.worldInfo, parent: l.mainChat ?? null, managed, memory };
    }
    if (Object.keys(next).length) links[avatar] = next;
    else delete links[avatar];
    return JSON.stringify(links[avatar] ?? {}) !== before;
}
