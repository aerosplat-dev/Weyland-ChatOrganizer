// Pure logic for the home-screen chat panel (design §8). No DOM, no core imports.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One or more leading `¦¦ scene ~ header ¦¦` lines (delimiters ¦, | or │). */
const HEADER = /^(?:\s*(?:¦¦|\|\||││)[^\n]*?(?:¦¦|\|\||││)[ \t]*(?:\r?\n|$))+/;
/** The older `~scene~header~` style. */
const LEGACY_HEADER = /^\s*~[^~\n]+(?:~[^~\n]+)+~[ \t]*(?:\r?\n|$)/;
/** The `[Expression] [Code] [n]` footer: two to four trailing bracket groups. */
const FOOTER = /\s*(?:\[[^[\]\n]{1,40}\][ \t]*){2,4}\s*$/;

/**
 * The last message without its scene header and footer. Always shown as text, never as HTML.
 * @param {string} text
 * @returns {string}
 */
export function cleanPreview(text) {
    return String(text ?? '').replace(HEADER, '').replace(LEGACY_HEADER, '').replace(FOOTER, '').trim();
}

const DEFAULT_NAME = / - (\d{4})-(\d{2})-(\d{2})@(\d{2})h(\d{2})m(\d{2})s$/;

/**
 * The title shown for a chat: "Started Dec 12, 7:40 PM" for default-named chats, otherwise the
 * file name without the leading "Name - ".
 * @param {string} file chat file name without .jsonl
 * @param {string} name character or group name
 * @returns {{title: string, started: boolean}}
 */
export function chatTitle(file, name) {
    const match = String(file).match(DEFAULT_NAME);
    if (match) {
        const hour = Number(match[4]);
        const clock = `${hour % 12 || 12}:${match[5]} ${hour >= 12 ? 'PM' : 'AM'}`;
        return { title: `Started ${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}, ${clock}`, started: true };
    }
    const prefix = `${name} - `;
    return { title: String(file).startsWith(prefix) ? String(file).slice(prefix.length) : String(file), started: false };
}

/**
 * A short relative date: "3h ago", "Yesterday", "4 days ago", then "Dec 12".
 * @param {number} ms
 * @param {number} [now]
 * @returns {string}
 */
export function relativeDate(ms, now = Date.now()) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const date = new Date(ms);
    const today = new Date(now);
    const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((dayStart(today) - dayStart(date)) / 864e5);
    if (days <= 0) return `${Math.max(1, Math.round((now - ms) / 36e5))}h ago`;
    if (days === 1) return 'Yesterday';
    if (days < 7) return `${days} days ago`;
    const year = date.getFullYear() === today.getFullYear() ? '' : `, ${date.getFullYear()}`;
    return `${MONTHS[date.getMonth()]} ${date.getDate()}${year}`;
}

/**
 * @typedef {object} ChatEntry
 * @property {string} file chat file name without .jsonl
 * @property {string} key avatar or group id
 * @property {boolean} isGroup
 * @property {string} name character or group name
 * @property {number} items message count
 * @property {number} last last message time (ms)
 * @property {string} preview cleaned last message
 */

/**
 * @param {ChatEntry[]} chats
 * @param {{field: string, dir: string}} sort Date or Length
 * @returns {ChatEntry[]} a new, sorted array
 */
export function sortChats(chats, sort) {
    const sign = sort?.dir === 'asc' ? 1 : -1;
    const by = sort?.field === 'length' ? (c) => c.items : (c) => c.last;
    return [...chats].sort((a, b) => (by(a) - by(b)) * sign || a.file.localeCompare(b.file));
}

/**
 * Character comparator shared by the character panel and the grouped chat panel: pinned first,
 * then Name, Updated or Tokens.
 * @param {{field: string, dir: string}} sort
 * @param {(c: any) => boolean} isPinned
 */
export function characterComparator(sort, isPinned) {
    const sign = sort?.dir === 'desc' ? -1 : 1;
    return (a, b) => {
        const pa = isPinned(a);
        const pb = isPinned(b);
        if (pa !== pb) return pa ? -1 : 1;
        let d;
        if (sort?.field === 'updated') d = (a.date_added || 0) - (b.date_added || 0);
        else if (sort?.field === 'tokens') d = (a.data_size || 0) - (b.data_size || 0);
        else d = String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' });
        return d * sign || String(a.name).localeCompare(String(b.name));
    };
}

/**
 * Groups chats into one card per character (sorted, pinned first), then group-chat cards.
 * @param {ChatEntry[]} chats already sorted
 * @param {{key: string, name: string, date_added?: number, data_size?: number}[]} owners characters (by avatar) and groups (by id)
 * @param {{sort: {field: string, dir: string}, isPinned: (key: string) => boolean}} options
 * @returns {{owner: any, chats: ChatEntry[], isGroup: boolean}[]}
 */
export function groupChats(chats, owners, { sort, isPinned }) {
    const byKey = new Map();
    for (const chat of chats) {
        if (!byKey.has(chat.key)) byKey.set(chat.key, []);
        byKey.get(chat.key).push(chat);
    }
    const cards = owners.filter((o) => byKey.has(o.key)).map((owner) => ({ owner, chats: byKey.get(owner.key), isGroup: byKey.get(owner.key)[0].isGroup }));
    const compare = characterComparator(sort, (o) => isPinned(o.key));
    const characterCards = cards.filter((c) => !c.isGroup).sort((a, b) => compare(a.owner, b.owner));
    const groupCards = cards.filter((c) => c.isGroup).sort((a, b) => String(a.owner.name).localeCompare(String(b.owner.name)));
    return [...characterCards, ...groupCards];
}
