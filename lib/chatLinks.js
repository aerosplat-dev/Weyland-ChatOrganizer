// The only module that touches the OPEN chat's metadata (design §15): world_info and the snapshot key.
// Core replaces the metadata object whenever it (re)loads a chat, e.g. right after a rename, so every
// call takes a fresh context instead of holding on to one.

import { linksOf } from './chatFileWriter.js';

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
    await context.saveMetadata();
    // Core's chat-lorebook button shows whether a book is bound (LTM updates it the same way).
    for (const button of document.querySelectorAll('.chat_lorebook_button')) button.classList.toggle('world_set', Boolean(name));
}
