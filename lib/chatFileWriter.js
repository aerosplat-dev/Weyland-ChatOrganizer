// The only module that writes a chat file (design §15): changes to a CLOSED character chat, saved
// unforced with the file's existing integrity value. Core's integrity value is a fixed id per chat, so
// it only stops a different chat being written over this file; it does NOT detect a concurrent edit.
// The caller's beforeSave hook re-checks, right before each write, that the chat hasn't been opened.
// Allowed changes:
//   - the header keys in ALLOWED_HEADER_KEYS;
//   - in a parent chat, the renamed entry in one message's extra.branches[] or extra.bookmark_link.
// Headers carry chat variables (including the decoded master prompt): they are held only to write the
// file back unchanged, and nothing here reads, returns or logs them.

export const SNAPSHOT_KEY = 'weyland_chatorganizer_book';
/** Added to a restored chat's uploaded copy; removed when its first open completes the restore (design §11). */
export const RESTORE_KEY = 'weyland_chatorganizer_restore';
export const ALLOWED_HEADER_KEYS = Object.freeze(['world_info', SNAPSHOT_KEY, 'main_chat']);

export class ChatWriteError extends Error {
    /** @param {string} message @param {string} reason integrity | unreadable | empty | http | open */
    constructor(message, reason) {
        super(message);
        this.name = 'ChatWriteError';
        this.reason = reason;
    }
}

/**
 * The link fields of a parsed chat file, and nothing else.
 * @param {any[]} lines header + messages
 * @returns {{worldInfo: string|null, mainChat: string|null, children: {name: string, kind: 'branch'|'checkpoint'}[], snapshotName: string|null, restoring: boolean}}
 */
export function linksOf(lines) {
    const meta = lines?.[0]?.chat_metadata ?? {};
    const children = [];
    for (const message of (lines ?? []).slice(1)) {
        const extra = message?.extra;
        if (!extra) continue;
        if (Array.isArray(extra.branches)) {
            for (const name of extra.branches) if (typeof name === 'string' && name) children.push({ name, kind: 'branch' });
        }
        if (typeof extra.bookmark_link === 'string' && extra.bookmark_link) children.push({ name: extra.bookmark_link, kind: 'checkpoint' });
    }
    return {
        worldInfo: typeof meta.world_info === 'string' && meta.world_info ? meta.world_info : null,
        mainChat: typeof meta.main_chat === 'string' && meta.main_chat ? meta.main_chat : null,
        children,
        snapshotName: typeof meta[SNAPSHOT_KEY]?.name === 'string' ? meta[SNAPSHOT_KEY].name : null,
        restoring: Boolean(meta[RESTORE_KEY]),
    };
}

/**
 * Sets (or, with undefined, removes) allowed header keys. Returns whether anything changed.
 * @param {any[]} lines
 * @param {Record<string, any>} changes
 */
export function applyHeaderChanges(lines, changes) {
    const header = lines?.[0];
    if (!header || typeof header !== 'object') throw new ChatWriteError('The chat file has no header.', 'unreadable');
    for (const key of Object.keys(changes)) {
        if (!ALLOWED_HEADER_KEYS.includes(key)) throw new Error(`Header key not allowed: ${key}`);
    }
    if (!header.chat_metadata || typeof header.chat_metadata !== 'object') header.chat_metadata = {};
    const meta = header.chat_metadata;
    let changed = false;
    // The snapshot names the book it copies: it follows a book move, and goes with a detach (design §9, §11).
    if ('world_info' in changes && !(SNAPSHOT_KEY in changes) && meta[SNAPSHOT_KEY] && typeof meta[SNAPSHOT_KEY] === 'object') {
        if (changes.world_info === undefined) {
            delete meta[SNAPSHOT_KEY];
            changed = true;
        } else if (meta[SNAPSHOT_KEY].name !== changes.world_info) {
            meta[SNAPSHOT_KEY] = { ...meta[SNAPSHOT_KEY], name: changes.world_info };
            changed = true;
        }
    }
    for (const [key, value] of Object.entries(changes)) {
        if (value === undefined) {
            if (key in meta) {
                delete meta[key];
                changed = true;
            }
        } else if (JSON.stringify(meta[key]) !== JSON.stringify(value)) {
            meta[key] = value;
            changed = true;
        }
    }
    return changed;
}

/**
 * Renames one branch or checkpoint entry in a parent chat's messages. Returns whether anything changed.
 * @param {any[]} lines
 * @param {string} oldName
 * @param {string} newName
 */
export function applyChildRename(lines, oldName, newName) {
    let changed = false;
    for (const message of (lines ?? []).slice(1)) {
        const extra = message?.extra;
        if (!extra) continue;
        if (Array.isArray(extra.branches)) {
            const i = extra.branches.indexOf(oldName);
            if (i !== -1) {
                extra.branches[i] = newName;
                changed = true;
            }
        }
        if (extra.bookmark_link === oldName) {
            extra.bookmark_link = newName;
            changed = true;
        }
    }
    return changed;
}

/**
 * @param {object} deps
 * @param {typeof fetch} deps.fetchImpl
 * @param {(options?: any) => Record<string, string>} deps.getRequestHeaders
 */
export function createChatFileWriter({ fetchImpl, getRequestHeaders, beforeSave = () => {} }) {
    async function read(avatar, file) {
        const response = await fetchImpl('/api/chats/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ avatar_url: avatar, file_name: file }),
            cache: 'no-cache',
        });
        if (!response.ok) throw new ChatWriteError(`The chat file couldn't be read (${response.status}).`, 'http');
        const lines = await response.json().catch(() => null);
        // Core answers {} for a missing file AND for any read error, and [] for an empty file.
        if (!Array.isArray(lines)) throw new ChatWriteError('The chat file couldn\'t be read.', 'unreadable');
        if (!lines.length) throw new ChatWriteError('The chat file is empty.', 'empty');
        return lines;
    }

    async function save(avatar, file, lines) {
        await beforeSave(avatar, file); // throws if the chat was opened meanwhile: its next save would undo ours
        const response = await fetchImpl('/api/chats/save', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ avatar_url: avatar, file_name: file, chat: lines, force: false }),
        });
        if (!response.ok) {
            let body = null;
            try {
                body = await response.json();
            } catch { /* not JSON */ }
            if (body?.error === 'integrity') throw new ChatWriteError('The chat changed since it was read.', 'integrity');
            throw new ChatWriteError(`The chat couldn't be saved (${response.status}).`, 'http');
        }
        const body = await response.json().catch(() => null);
        if (body?.result !== 'ok') throw new ChatWriteError('The chat couldn\'t be saved.', 'http');
    }

    return {
        /** @returns {Promise<ReturnType<typeof linksOf>>} */
        async readLinks(avatar, file) {
            return linksOf(await read(avatar, file));
        },
        /** Changes allowed header keys of a closed chat. Resolves to whether it wrote. */
        async setHeaderKeys(avatar, file, changes) {
            const lines = await read(avatar, file);
            if (!applyHeaderChanges(lines, changes)) return false;
            await save(avatar, file, lines);
            return true;
        },
        /** Renames a branch/checkpoint entry in a closed parent chat. Resolves to whether it wrote. */
        async renameChildLink(avatar, parentFile, oldName, newName) {
            const lines = await read(avatar, parentFile);
            if (!applyChildRename(lines, oldName, newName)) return false;
            await save(avatar, parentFile, lines);
            return true;
        },
    };
}
