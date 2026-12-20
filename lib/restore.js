import { sanitizeFilename } from './backupNames.js';
import { RESTORE_KEY, SNAPSHOT_KEY } from './chatFileWriter.js';
import { summarizeBackup } from './chatSummary.js';

/**
 * Runs restore jobs one at a time, in the order they were queued.
 */
export function createRestoreQueue() {
    /** @type {Set<string>} ids queued or running */
    const active = new Set();
    /** @type {Set<() => void>} */
    const listeners = new Set();
    let tail = Promise.resolve();

    function notify() {
        for (const listener of listeners) {
            try {
                listener();
            } catch {
                // A broken listener must not stall the queue.
            }
        }
    }

    /**
     * @template T
     * @param {string} id
     * @param {() => Promise<T>} job
     * @returns {Promise<T>}
     */
    async function enqueue(id, job) {
        if (active.has(id)) throw new Error(`Restore already queued: ${id}`);
        try {
            active.add(id);
            notify();
            const previous = tail;
            let release;
            tail = new Promise((resolve) => { release = resolve; });
            try {
                await previous;
                return await job();
            } finally {
                release();
            }
        } finally {
            active.delete(id);
            notify();
        }
    }

    /** Resolves once nothing is queued or running. */
    async function whenIdle() {
        while (active.size > 0) {
            await tail;
        }
    }

    return {
        enqueue,
        whenIdle,
        has: (id) => active.has(id),
        isBusy: () => active.size > 0,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

/**
 * The multipart body core's /api/chats/import expects for a JSONL chat. Core uses
 * character_name unsanitized as part of the new file's path, so it is sanitized here.
 * @param {{blob: Blob, backupName: string, avatar: string, characterName: string, userName: string}} input
 * @returns {FormData}
 */
export function buildImportForm({ blob, backupName, avatar, characterName, userName }) {
    const form = new FormData();
    form.set('avatar', new File([blob], backupName, { type: 'application/octet-stream' }));
    form.set('file_type', 'jsonl');
    form.set('avatar_url', avatar);
    form.set('character_name', sanitizeFilename(characterName) || 'Restored chat');
    form.set('user_name', userName);
    return form;
}

/**
 * The book fields of a backup's header line, and nothing else (headers carry chat variables).
 * @param {string} text the backup's JSONL text
 * @returns {{worldInfo: string|null, snapshot: {name: string, savedAt: number, data: any}|null}}
 */
export function backupBookInfo(text) {
    const end = text.indexOf('\n');
    let meta = {};
    try {
        meta = JSON.parse(end === -1 ? text : text.slice(0, end))?.chat_metadata ?? {};
    } catch {
        return { worldInfo: null, snapshot: null };
    }
    const snap = meta[SNAPSHOT_KEY];
    return {
        worldInfo: typeof meta.world_info === 'string' && meta.world_info ? meta.world_info : null,
        snapshot: snap && typeof snap === 'object' && snap.data && typeof snap.data === 'object' ? snap : null,
    };
}

/**
 * What a restore does with the backup's memory book (design §11).
 * - With a snapshot: the restored chat gets its own copy of the book as it was, made on first open.
 * - A shared book attached by hand is left as core would leave it.
 * - An old backup whose memory book still exists: ask; a copy of it now (which may hold later memories),
 *   carried in the uploaded header like a snapshot, or none.
 * - An old backup whose memory book is gone: none.
 * @param {{worldInfo: string|null, snapshot: object|null}} info
 * @param {{bookExists: (name: string) => boolean, isMemoryBook: (name: string) => boolean}} deps
 * @returns {{book: 'copy'|'none'|null, ask: boolean}}
 */
export function planRestoreBook(info, { bookExists, isMemoryBook }) {
    if (info.snapshot) return { book: 'copy', ask: false };
    if (!info.worldInfo || !isMemoryBook(info.worldInfo)) return { book: null, ask: false };
    if (bookExists(info.worldInfo)) return { book: null, ask: true };
    return { book: 'none', ask: false };
}

/**
 * The backup text with the restore mark added to its header. Every message line is passed through
 * untouched; the backup file on disk is never changed.
 * @param {string} text
 * @param {object} mark
 * @param {object|null} [snapshot] a book copy to carry, for old backups that have none (design §11)
 */
export function markBackupText(text, mark, snapshot = null) {
    const end = text.indexOf('\n');
    const header = JSON.parse(end === -1 ? text : text.slice(0, end));
    header.chat_metadata = { ...(header.chat_metadata ?? {}), [RESTORE_KEY]: mark, ...(snapshot ? { [SNAPSHOT_KEY]: snapshot } : {}) };
    return JSON.stringify(header) + (end === -1 ? '' : text.slice(end));
}

/**
 * Restores one backup as a new chat of `character` through core's own import.
 * @returns {Promise<{status: 'restored', fileName: string|null, book?: string|null} | {status: 'cancelled'} | {status: 'gone'} | {status: 'unreadable'} | {status: 'failed', reason: string}>}
 */
export async function restoreSnapshot({ dataMaid, chatsApi, session, character, snapshot, fetchImpl, getRequestHeaders, chooseBook }) {
    const read = await dataMaid.fetchBackup(session, snapshot.hash);
    if (read.status === 'gone') return { status: 'gone' };
    const text = await read.blob.text();
    const summary = summarizeBackup(text);
    if (!summary) return { status: 'unreadable' };

    // The memory book: decided before upload and recorded in the uploaded copy's header (design §11).
    let blob = read.blob;
    let book = null;
    if (chooseBook) {
        const info = backupBookInfo(text);
        const choice = await chooseBook(info);
        if (choice?.cancel) return { status: 'cancelled' };
        if (choice?.book) {
            book = choice.book;
            const mark = { from: snapshot.name, at: Date.now(), book };
            blob = new Blob([markBackupText(text, mark, choice.snapshot ?? null)], { type: 'application/octet-stream' });
        }
    }

    const before = new Set(await chatsApi.listChatFiles(character.avatar));
    await chatsApi.ensureChatFolder(character.avatar);

    let response;
    try {
        response = await fetchImpl('/api/chats/import', {
            method: 'POST',
            headers: getRequestHeaders({ omitContentType: true }),
            body: buildImportForm({
                blob,
                backupName: snapshot.name,
                avatar: character.avatar,
                characterName: character.name,
                userName: summary.userName,
            }),
        });
    } catch (error) {
        return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
    }
    if (!response.ok) return { status: 'failed', reason: `HTTP ${response.status}` };
    const data = await response.json().catch(() => null);
    if (data?.res !== true) return { status: 'failed', reason: 'The import was rejected' };

    let fileName = null;
    try {
        const added = (await chatsApi.listChatFiles(character.avatar)).filter((name) => !before.has(name));
        fileName = added.length === 1 ? added[0] : null;
    } catch {
        // Restored, but the new file's name can't be confirmed.
    }
    return { status: 'restored', fileName, book };
}
