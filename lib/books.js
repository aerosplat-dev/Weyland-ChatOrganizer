// Memory-book naming and detection (design §9, §10). Pure.

/**
 * The name LTM and core's /getchatbook give a chat's own book.
 * @param {string} chatId chat file name without .jsonl
 */
export function autoBookName(chatId) {
    return `Chat Book ${chatId}`.replace(/[^a-z0-9]/gi, '_').replace(/_{2,}/g, '_').substring(0, 64);
}

/**
 * Whether a book carries the chat's own automatic name. Only such a book is renamed along with the chat
 * or ticked for deletion by default; a book attached by hand never is. A numbered name (..._2) is not
 * accepted: it can be another chat's automatic name ("Adventure 2").
 * @param {string} chatId chat file name without .jsonl
 * @param {string|null|undefined} name
 */
export function isOwnBookName(chatId, name) {
    return Boolean(name) && name === autoBookName(chatId);
}

/**
 * Whether a lorebook holds at least one LTM entry (automationId "ltm:<uuid>").
 * @param {any} data lorebook JSON
 */
export function hasLtmEntries(data) {
    return Object.values(data?.entries ?? {}).some((entry) => String(entry?.automationId ?? '').startsWith('ltm:'));
}
