// Memory-book naming and detection (design §9, §10). Pure.

/**
 * The name LTM and core's /getchatbook give a chat's own book.
 * @param {string} chatId chat file name without .jsonl
 */
export function autoBookName(chatId) {
    return `Chat Book ${chatId}`.replace(/[^a-z0-9]/gi, '_').replace(/_{2,}/g, '_').substring(0, 64);
}

/**
 * Whether a book carries the chat's own name: its automatic one, or that name with the number the
 * organizer adds when a restored copy's name is taken (..._2 up to ..._99). Only such books are ever
 * renamed along with a chat; a book attached by hand never is.
 * @param {string} chatId chat file name without .jsonl
 * @param {string|null|undefined} name
 */
export function isOwnBookName(chatId, name) {
    if (!name) return false;
    const base = autoBookName(chatId);
    if (name === base) return true;
    const suffix = /_(\d{1,2})$/.exec(name);
    if (!suffix || Number(suffix[1]) < 2) return false;
    return name === base.substring(0, 64 - suffix[0].length) + suffix[0];
}

/**
 * Whether a lorebook holds at least one LTM entry (automationId "ltm:<uuid>").
 * @param {any} data lorebook JSON
 */
export function hasLtmEntries(data) {
    return Object.values(data?.entries ?? {}).some((entry) => String(entry?.automationId ?? '').startsWith('ltm:'));
}
