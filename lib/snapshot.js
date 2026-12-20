// Book snapshots carried in a chat's header (design §11). Pure.

/**
 * A short, stable fingerprint of a lorebook, to tell whether the snapshot is out of date.
 * FNV-1a over the JSON text: not cryptographic, only a change detector.
 * @param {any} data lorebook JSON
 */
export function hashBook(data) {
    const text = JSON.stringify(data ?? null);
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * @param {string} name
 * @param {any} data
 * @param {number} now
 * @returns {{name: string, savedAt: number, hash: string, data: any}}
 */
export function makeSnapshot(name, data, now) {
    const copy = structuredClone(data);
    return { name, savedAt: now, hash: hashBook(copy), data: copy };
}

/**
 * Whether the chat's snapshot needs replacing with the book's current contents.
 * @param {{name?: string, hash?: string, data?: any}|null|undefined} snapshot
 * @param {string} name the chat's book
 * @param {any} data the book's current contents
 */
export function needsRefresh(snapshot, name, data) {
    if (!data || typeof data !== 'object') return false;
    if (!snapshot || typeof snapshot !== 'object' || snapshot.name !== name) return true;
    const known = typeof snapshot.hash === 'string' ? snapshot.hash : hashBook(snapshot.data);
    return known !== hashBook(data);
}
