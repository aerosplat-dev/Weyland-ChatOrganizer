// Pure helpers for reading character cards: greetings, scene-header dates, hashes. No browser globals.

const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const SCHOOL_YEARS = ['Freshman', 'Sophomore', 'Junior', 'Senior'];

const DATE_PATTERN = '\\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b';

/**
 * The last month-and-day mention in a piece of text ("Day 1, Aug 24th" → Aug 24).
 * @param {string} text
 * @returns {{month: number, day: number} | null}
 */
export function lastDate(text) {
    const matches = [...String(text ?? '').matchAll(new RegExp(DATE_PATTERN, 'gi'))];
    const match = matches.at(-1);
    if (!match) return null;
    const day = Number(match[2]);
    if (day < 1 || day > 31) return null;
    return { month: MONTH_KEYS.indexOf(match[1].slice(0, 3).toLowerCase()) + 1, day };
}

/** August is month 0 of the school year, July is month 11. */
export const academicMonth = (month) => (month + 12 - 8) % 12;

/** @param {string} greeting */
export const isCustomScenario = (greeting) => /^\s*\[CS\]/.test(String(greeting ?? ''));

/**
 * Every greeting of a card, in swipe order: first_mes, then the alternate greetings.
 * @param {any} card
 * @returns {string[]}
 */
export function greetingsOf(card) {
    const data = card?.data ?? {};
    const first = data.first_mes ?? card?.first_mes ?? '';
    const alternates = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
    return [String(first ?? ''), ...alternates.map((g) => String(g ?? ''))];
}

/**
 * Reads the date, time and location from a greeting's scene header (its first lines).
 * Only the header is read: never infer anything from the prose.
 * @param {string} greeting
 * @returns {{month: number|null, day: number|null, minutes: number|null, location: string}}
 */
export function parseGreetingHeader(greeting) {
    const lines = String(greeting ?? '').split('\n').filter((line) => line.trim());
    const first = lines[0] ?? '';
    const head = lines.slice(0, 3).join(' ');
    const date = lastDate(first) ?? lastDate(head);
    if (!date) return { month: null, day: null, minutes: null, location: '' };
    const time = head.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    const minutes = time ? ((Number(time[1]) % 12) + (time[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(time[2]) : null;
    const parts = head.replace(/¦¦|\|\||││/g, '').split('~').map((part) => part.trim()).filter(Boolean);
    const timeIndex = parts.findIndex((part) => /\d{1,2}:\d{2}/.test(part));
    const rawLocation = timeIndex >= 0 ? (parts[timeIndex + 1] ?? '') : '';
    const location = rawLocation.replace(/\{\{user\}\}'s/gi, 'Your').replace(/\{\{user\}\}/gi, 'You').replace(/[¦|│]+/g, '').trim();
    return { month: date.month, day: date.day, minutes, location };
}

/**
 * A short, stable hash (FNV-1a) used to notice when a card's greetings change.
 * @param {string} text
 * @returns {string}
 */
export function hashString(text) {
    let hash = 0x811c9dc5;
    const value = String(text ?? '');
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
}
