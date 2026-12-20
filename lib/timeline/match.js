// Matches official-doc entries to installed greetings (design §7.1, "Matching doc entries to greetings").

import { readDocEntry } from './doc.js';

const SEASON_MONTHS = { fall: [8, 9, 10, 11, 12], spring: [1, 2, 3, 4, 5], winter: [12, 1, 2], summer: [5, 6, 7, 8] };
const JOIN = / and /;

/** NFKD, strip combining marks, & → and, drop punctuation, lower-case, collapse spaces. */
export function normalizeName(text) {
    return String(text ?? '')
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .replace(/\s*&\s*/g, ' and ')
        .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasPhrase = (haystack, needle) => new RegExp(`(?:^| )${escapeRegex(needle)}(?: |$)`).test(haystack);

/**
 * Resolves a doc title to at most one installed card name.
 * @param {string} title
 * @param {string[]} cardNames installed card names
 * @param {Record<string, string|null>} [titleToCard] bundled exceptions
 * @returns {{card: string|null, how: string}}
 */
export function resolveTitle(title, cardNames, titleToCard = {}) {
    if (Object.prototype.hasOwnProperty.call(titleToCard, title)) {
        const card = titleToCard[title];
        return { card: card && cardNames.includes(card) ? card : null, how: 'exception' };
    }
    const cards = cardNames.map((name) => [name, normalizeName(name)]).sort((a, b) => b[1].length - a[1].length);
    const cut = title.search(/\s[-–—]\s/);
    const subject = normalizeName(cut < 0 ? title : title.slice(0, cut));
    const variant = cut < 0 ? '' : normalizeName(title.slice(cut + 3));
    for (const segment of [subject, variant].filter(Boolean)) {
        if (JOIN.test(segment)) {
            const combo = cards.find(([, n]) => JOIN.test(n) && n.split(' and ').every((half) => hasPhrase(segment, half)));
            return combo ? { card: combo[0], how: 'combined' } : { card: null, how: 'combined card not installed' };
        }
        const found = [];
        for (const [name, n] of cards) {
            if (JOIN.test(n) || !hasPhrase(segment, n)) continue;
            if (found.some((f) => hasPhrase(normalizeName(f), n))) continue;
            found.push(name);
        }
        if (found.length === 1) return { card: found[0], how: segment === subject ? 'name' : 'name after dash' };
        if (found.length > 1) return { card: null, how: `ambiguous: ${found.join(' / ')}` };
    }
    return { card: null, how: 'no installed card' };
}

/**
 * @typedef {{key: string, name: string, idx: number, month: number|null, day: number|null, minutes: number|null, year: string|null}} MatchGreeting
 * @typedef {{year: string|null, title: string, subpoints: string[]}} DocEntry
 */

/**
 * Pairs doc entries with greetings. Earlier rules win: bundled pins, exact date, the one dateless
 * greeting, the one vague-date entry (with year and season guards).
 * @param {object} options
 * @param {MatchGreeting[]} options.greetings
 * @param {DocEntry[]} options.docEntries
 * @param {string[]} options.cardNames
 * @param {Record<string, string|null>} [options.titleToCard]
 * @param {Map<string, {title: string|null, year?: string|null}>} [options.pins] greeting key → bundled docTitle (null = no doc entry)
 * @returns {{matches: Map<string, number>, records: object[], unmatchedForInstalled: object[]}}
 */
export function matchDocToGreetings({ greetings, docEntries, cardNames, titleToCard = {}, pins = new Map() }) {
    const records = docEntries.map((entry, i) => ({ i, year: entry.year, title: entry.title, ...readDocEntry(entry), ...resolveTitle(entry.title, cardNames, titleToCard) }));
    /** @type {Map<string, number>} */
    const matches = new Map();
    const used = new Set();
    const blocked = new Set();
    const take = (greeting, record) => {
        matches.set(greeting.key, record.i);
        if (!record.both) used.add(record.i);
    };

    // 1. Bundled pins.
    for (const greeting of greetings) {
        if (!pins.has(greeting.key)) continue;
        const pin = pins.get(greeting.key);
        if (pin.title === null) { blocked.add(greeting.key); continue; }
        const candidates = records.filter((r) => r.title === pin.title && (!used.has(r.i) || r.both));
        const record = candidates.find((r) => !pin.year || r.year === pin.year) ?? candidates[0];
        if (record) take(greeting, record);
    }
    const free = (g) => !matches.has(g.key) && !blocked.has(g.key);

    // 2. Exact date, in order within a character and date.
    const groups = new Map();
    for (const g of greetings) {
        if (!free(g) || !g.month) continue;
        const k = `${g.name}|${g.month}|${g.day}`;
        if (!groups.has(k)) groups.set(k, { gs: [], rs: [] });
        groups.get(k).gs.push(g);
    }
    for (const r of records) {
        if (!r.card || !r.date || used.has(r.i)) continue;
        groups.get(`${r.card}|${r.date.month}|${r.date.day}`)?.rs.push(r);
    }
    for (const { gs, rs } of groups.values()) {
        gs.sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.idx - b.idx);
        if (rs.length === 1 && rs[0].both) { for (const g of gs) take(g, rs[0]); used.add(rs[0].i); continue; }
        rs.forEach((r, j) => { if (gs[j]) take(gs[j], r); });
    }

    // 3. The one dateless greeting and the one leftover entry.
    for (const name of cardNames) {
        const dateless = greetings.filter((g) => g.name === name && !g.month && free(g));
        const left = records.filter((r) => r.card === name && !used.has(r.i));
        if (dateless.length === 1 && left.length === 1) take(dateless[0], left[0]);
    }

    // 4. The one leftover greeting and the one leftover vague-date entry, if year and season agree.
    for (const name of cardNames) {
        const leftG = greetings.filter((g) => g.name === name && free(g));
        const leftR = records.filter((r) => r.card === name && !used.has(r.i));
        if (leftG.length !== 1 || leftR.length !== 1 || leftR[0].date) continue;
        const [g] = leftG;
        const [r] = leftR;
        if (g.year && r.year && g.year !== r.year) continue;
        if (g.month && r.season && !SEASON_MONTHS[r.season].includes(g.month)) continue;
        take(g, r);
    }

    const matchedRecords = new Set(matches.values());
    const unmatchedForInstalled = records.filter((r) => r.card && !matchedRecords.has(r.i));
    return { matches, records, unmatchedForInstalled };
}

/**
 * For a vague-date entry, the doc-order position: the nearest preceding entry in the same year
 * with an exact date.
 * @param {object[]} records from matchDocToGreetings
 * @param {number} index
 * @returns {{month: number, day: number}|null}
 */
export function vaguePosition(records, index) {
    const year = records[index]?.year;
    for (let i = index - 1; i >= 0; i--) {
        if (records[i].year !== year) break;
        if (records[i].date) return records[i].date;
    }
    return null;
}
