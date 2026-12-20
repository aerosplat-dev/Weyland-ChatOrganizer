// The only module that touches the OPEN chat's metadata (design §15): world_info and the snapshot key.
// Core replaces the metadata object whenever it (re)loads a chat, e.g. right after a rename, so every
// call takes a fresh context instead of holding on to one.

import { linksOf, RESTORE_KEY, SNAPSHOT_KEY } from './chatFileWriter.js';

/**
 * The open chat's link fields: its book, its parent, and the branches/checkpoints made from its messages.
 * Reads the live chat; never writes it.
 * @param {() => any} getContext
 */
export function openChatLinks(getContext) {
    const context = getContext();
    const header = { chat_metadata: context.chatMetadata ?? {} };
    return linksOf([header, ...(context.chat ?? [])]);
}

/**
 * Points the open chat at a book (or detaches it with null) and saves its metadata.
 * @param {() => any} getContext
 * @param {string|null} name
 */
export async function setOpenChatBook(getContext, name) {
    const context = getContext();
    const meta = context.chatMetadata;
    if (!meta) throw new Error('No chat is open.');
    if (name) meta.world_info = name;
    else delete meta.world_info;
    // The snapshot names the book it copies: it follows a move and goes with a detach (design §11).
    const snap = meta[SNAPSHOT_KEY];
    if (snap && typeof snap === 'object') {
        if (!name) delete meta[SNAPSHOT_KEY];
        else if (snap.name !== name) meta[SNAPSHOT_KEY] = { ...snap, name };
    }
    await context.saveMetadata();
    // Core's chat-lorebook button shows whether a book is bound (LTM updates it the same way).
    for (const button of document.querySelectorAll('.chat_lorebook_button')) button.classList.toggle('world_set', Boolean(name));
}

/**
 * The open chat's book fields: its snapshot and a pending restore mark. Never the rest of the metadata.
 * @param {() => any} getContext
 * @returns {{snapshot: {name: string, savedAt: number, hash?: string, data: any}|null, restore: {from: string, at: number, book: string, source?: string}|null}}
 */
export function openChatBookState(getContext) {
    const meta = getContext().chatMetadata ?? {};
    const snap = meta[SNAPSHOT_KEY];
    const mark = meta[RESTORE_KEY];
    return {
        snapshot: snap && typeof snap === 'object' ? snap : null,
        restore: mark && typeof mark === 'object' ? mark : null,
    };
}

/**
 * Replaces the open chat's snapshot in memory only. No save: the chat's next natural save carries it,
 * so snapshots never cause an extra save or backup (design §11).
 * @param {() => any} getContext
 * @param {object|null} snapshot
 */
export function setOpenChatSnapshot(getContext, snapshot) {
    const meta = getContext().chatMetadata;
    if (!meta) return;
    if (snapshot) meta[SNAPSHOT_KEY] = snapshot;
    else delete meta[SNAPSHOT_KEY];
}

/**
 * Finishes a restore on the restored chat's first open: its own book (or none), its snapshot, and the
 * mark removed, in one metadata save.
 * @param {() => any} getContext
 * @param {{book: string|null, snapshot: object|null}} result
 */
export async function completeOpenRestore(getContext, { book, snapshot }) {
    const context = getContext();
    const meta = context.chatMetadata;
    if (!meta) throw new Error('No chat is open.');
    if (book) meta.world_info = book;
    else delete meta.world_info;
    if (snapshot) meta[SNAPSHOT_KEY] = snapshot;
    else delete meta[SNAPSHOT_KEY];
    delete meta[RESTORE_KEY];
    await context.saveMetadata();
    for (const button of document.querySelectorAll('.chat_lorebook_button')) button.classList.toggle('world_set', Boolean(book));
}

/**
 * A restored chat whose own book isn't made yet must not use the original book meanwhile (World Info
 * would inject its later memories and LTM would write into it). Drops the link in memory only and keeps
 * the mark, so a later save stores "no book, restore pending" and the next open tries again.
 * @param {() => any} getContext
 */
export function holdRestoredChat(getContext) {
    const meta = getContext().chatMetadata;
    if (!meta || !meta[RESTORE_KEY] || !meta.world_info) return;
    delete meta.world_info;
    for (const button of document.querySelectorAll('.chat_lorebook_button')) button.classList.remove('world_set');
}
