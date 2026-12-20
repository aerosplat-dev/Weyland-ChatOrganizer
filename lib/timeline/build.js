// Builds the timeline model from installed cards, the bundled data and the official doc (design §7, §7.1).

import { academicMonth, isCustomScenario, parseGreetingHeader, SCHOOL_YEARS } from '../cards.js';
import { matchDocToGreetings, vaguePosition } from './match.js';

/**
 * @typedef {{chid: number|string, name: string, avatar: string, greetings: string[]}} TimelineCharacter
 * @typedef {object} Start
 * @property {string} key avatar#idx
 * @property {number|string} chid
 * @property {string} name
 * @property {string} avatar
 * @property {number} idx greeting index into [first_mes, ...alternate_greetings]
 * @property {string|null} year
 * @property {string|null} yearSource scenarios.js | doc | bundled entry's source
 * @property {number|null} month
 * @property {number|null} day
 * @property {number|null} minutes
 * @property {string} kind start | alt-linked | alt-switch | bonus | branch
 * @property {string|null} label
 * @property {string} summary
 * @property {string} summarySource doc | bundled | none
 * @property {string} location
 * @property {number|null} n bundled entry number
 * @property {string|null} docTitle
 */

const yearIndex = (year) => {
    const i = SCHOOL_YEARS.indexOf(year);
    return i < 0 ? 99 : i;
};
const sameMonth = (a, b) => a.year === b.year && a.month === b.month;

/**
 * @param {object} options
 * @param {TimelineCharacter[]} options.characters installed, not hidden
 * @param {any} options.bundled timeline-data.json
 * @param {{year: string|null, title: string, subpoints: string[]}[]} [options.docEntries]
 * @param {(name: string, idx: number) => (string|null)} [options.startingYearOf] scenarios.js StartingYear
 */
export function buildTimeline({ characters, bundled, docEntries = [], startingYearOf = () => null }) {
    const tileNames = new Set((bundled.tiles ?? []).map((t) => t.character));
    const tiles = (bundled.tiles ?? [])
        .map((t) => ({ ...t, char: characters.find((c) => c.name === t.character) }))
        .filter((t) => t.char)
        .map((t) => ({ name: t.char.name, avatar: t.char.avatar, chid: t.char.chid, label: t.label }));

    // Greetings of every non-tile character, with header dates only.
    const greetings = [];
    for (const c of characters) {
        if (tileNames.has(c.name)) continue;
        c.greetings.forEach((text, idx) => {
            if (isCustomScenario(text)) return;
            const header = parseGreetingHeader(text);
            greetings.push({ key: `${c.avatar}#${idx}`, chid: c.chid, name: c.name, avatar: c.avatar, idx, ...header, year: startingYearOf(c.name, idx) || null });
        });
    }

    // Bind bundled entries by character + date (+ time), then dateless greetings by index.
    const bound = new Map();
    const taken = new Set();
    for (const e of bundled.entries ?? []) {
        const candidates = greetings.filter((g) => g.name === e.character && !taken.has(g.key));
        const exact = candidates.filter((g) => g.month && g.month === e.month && g.day === e.day && (g.minutes ?? null) === (e.minutes ?? null));
        const sameDay = candidates.filter((g) => g.month && g.month === e.month && g.day === e.day);
        const g = exact.find((x) => x.idx === e.greeting) ?? exact[0]
            ?? (sameDay.length === 1 ? sameDay[0] : sameDay.find((x) => x.idx === e.greeting))
            ?? candidates.find((x) => !x.month && x.idx === e.greeting);
        if (g) { bound.set(g.key, e); taken.add(g.key); }
    }

    const pins = new Map();
    for (const [key, e] of bound) pins.set(key, { title: e.docTitle ?? null, year: e.year });
    const cardNames = characters.filter((c) => !tileNames.has(c.name)).map((c) => c.name);
    const { matches, records, unmatchedForInstalled } = matchDocToGreetings({
        greetings,
        docEntries,
        cardNames,
        titleToCard: bundled.docMatching?.titleToCard ?? {},
        pins,
    });

    /** @type {Start[]} */
    const starts = [];
    for (const g of greetings) {
        const e = bound.get(g.key);
        const ri = matches.get(g.key);
        const r = ri === undefined ? null : records[ri];
        if (!e && !g.month && !r) continue; // dateless and unknown to both sources: not a timeline start
        let { month, day, minutes } = g;
        let year = g.year ?? r?.year ?? null;
        let yearSource = g.year ? 'scenarios.js' : (r?.year ? 'doc' : null);
        if (e) ({ year, month, day, minutes, yearSource } = { year: e.year, month: e.month, day: e.day, minutes: e.minutes, yearSource: e.yearSource ?? 'bundled' });
        else if (!month && r?.date) ({ month, day } = r.date);
        else if (!month && r?.vague) {
            const at = vaguePosition(records, r.i);
            if (at) { ({ month, day } = at); minutes = 24 * 60; }
        }
        // A curated override (an operator exception) beats the doc; the fallback only fills a gap.
        const summary = e?.summaryOverride || r?.summary || e?.summaryFallback || '';
        starts.push({
            key: g.key, chid: g.chid, name: g.name, avatar: g.avatar, idx: g.idx,
            year, yearSource, month, day, minutes,
            kind: e?.kind ?? 'start', label: e?.label ?? null,
            summary, summarySource: e?.summaryOverride ? 'bundled' : (r?.summary ? 'doc' : (e?.summaryFallback ? 'bundled' : 'none')),
            location: g.location, n: e?.n ?? null, docTitle: r?.title ?? null,
        });
    }

    const placed = starts.filter((s) => s.year && s.month);
    const unplacedStarts = starts.filter((s) => !(s.year && s.month));
    placed.sort((a, b) => yearIndex(a.year) - yearIndex(b.year)
        || academicMonth(a.month) - academicMonth(b.month)
        || (a.day ?? 0) - (b.day ?? 0)
        || (a.minutes ?? 0) - (b.minutes ?? 0)
        || (a.n ?? 1e6) - (b.n ?? 1e6)
        || a.idx - b.idx);

    // Items: switch groups become one forked item at the first option's place.
    const byN = new Map(placed.filter((s) => s.n !== null).map((s) => [s.n, s]));
    const groupOf = new Map();
    for (const group of bundled.relations?.switchGroups ?? []) {
        const options = group.entries.map((n) => byN.get(n)).filter(Boolean);
        if (options.length >= 2) for (const s of options) groupOf.set(s.key, options);
    }
    const items = [];
    const seen = new Set();
    for (const s of placed) {
        if (seen.has(s.key)) continue;
        const options = groupOf.get(s.key) ?? [s];
        for (const o of options) seen.add(o.key);
        items.push({ id: `wco-t${items.length}`, index: items.length, first: s, options, kind: s.kind === 'branch' ? 'branch' : (options.length > 1 ? 'fork' : 'start'), xchains: [] });
    }
    const itemOfKey = new Map();
    for (const it of items) for (const o of it.options) itemOfKey.set(o.key, it);
    const anchorOf = (s) => {
        const it = itemOfKey.get(s.key);
        const k = it.options.indexOf(s);
        return it.options.length > 1 ? `${it.id}-${k}` : it.id;
    };

    // OR pairs.
    const orChars = new Set(Object.keys(bundled.relations?.orPairs ?? {}));
    for (const pair of Object.values(bundled.relations?.orPairs ?? {})) {
        const [a, b] = pair.map((n) => byN.get(n));
        if (!a || !b) continue;
        const ia = itemOfKey.get(a.key);
        const ib = itemOfKey.get(b.key);
        ia.altTo = { id: ib.id, year: b.year, month: b.month, down: ib.index > ia.index };
        ib.altTo = { id: ia.id, year: a.year, month: a.month, down: ia.index > ib.index };
    }

    // Same-character chains.
    const independent = new Set(bundled.relations?.independent ?? []);
    const lastByChar = new Map();
    for (const it of items) {
        const s = it.first;
        const prev = lastByChar.get(s.name);
        if (prev && !orChars.has(s.name) && it.kind !== 'branch' && !independent.has(s.n)) {
            if (prev.index === it.index - 1 && sameMonth(prev.first, s)) prev.contNext = true;
            else it.chainTo = { id: prev.id, year: prev.first.year, month: prev.first.month };
        }
        lastByChar.set(s.name, it);
    }

    // Cross-character chains [dependent, prerequisite].
    for (const [dep, pre] of bundled.relations?.crossCharacterChains ?? []) {
        const d = byN.get(dep);
        const p = byN.get(pre);
        if (!d || !p) continue;
        const di = itemOfKey.get(d.key);
        const pi = itemOfKey.get(p.key);
        if (pi.index === di.index - 1 && sameMonth(p, d) && pi.options.length === 1) pi.contNext = true;
        else di.xchains.push({ id: anchorOf(p), year: p.year, month: p.month, avatar: p.avatar, name: p.name });
    }

    // Years → months → items.
    const years = [];
    for (const it of items) {
        const s = it.first;
        let y = years.at(-1);
        if (!y || y.year !== s.year) { y = { year: s.year, months: [] }; years.push(y); }
        let m = y.months.at(-1);
        if (!m || m.month !== s.month) { m = { month: s.month, items: [] }; y.months.push(m); }
        m.items.push(it);
    }
    const unplaced = unplacedStarts.map((s, i) => ({ id: `wco-u${i}`, index: -1, first: s, options: [s], kind: 'start', xchains: [] }));

    // Per-character starts for the list view, in timeline order. `alt` names the group of alternatives a
    // start belongs to: an OR pair (different days) or a switch group (same day) alike.
    const perCharacter = new Map();
    for (const it of items) {
        const alt = it.altTo ? [it.id, it.altTo.id].sort().join('+') : (it.options.length > 1 ? it.id : null);
        it.options.forEach((s, k) => {
            if (!perCharacter.has(s.avatar)) perCharacter.set(s.avatar, []);
            perCharacter.get(s.avatar).push({ year: s.year, month: s.month, summary: s.summary, alt, mirror: it.kind === 'branch', sameAsPrev: k > 0 });
        });
    }

    return {
        tiles,
        years,
        unplaced,
        endText: bundled.relations?.endText ?? '',
        perCharacter,
        starts,
        diagnostics: {
            withoutDoc: starts.filter((s) => !s.docTitle).map((s) => `${s.name} #${s.idx + 1}`),
            docUnmatched: unmatchedForInstalled.map((r) => `${r.title} (${r.card})`),
            newStarts: starts.filter((s) => s.n === null),
        },
    };
}

/**
 * The list view's rows for one character's starts: each start, with a single OR line before every later
 * member of a group of alternatives (so between the two alternatives when they're adjacent).
 * @template {{alt: string|null}} T
 * @param {T[]} starts in timeline order
 * @returns {({kind: 'start', start: T} | {kind: 'or', between: [T, T]})[]}
 */
export function listRows(starts) {
    const rows = [];
    const lastOf = new Map();
    for (const start of starts) {
        if (start.alt && lastOf.has(start.alt)) rows.push({ kind: 'or', between: [lastOf.get(start.alt), start] });
        rows.push({ kind: 'start', start });
        if (start.alt) lastOf.set(start.alt, start);
    }
    return rows;
}

/**
 * The operator helper (design §7.1): every start with no bundled entry, in timeline-data.json's entry
 * shape, ready to paste into the next update. Only starts the doc doesn't cover need summaryFallback text.
 * @param {Start[]} starts
 * @returns {object[]}
 */
export function newTimelineEntries(starts) {
    return starts.filter((s) => s.n === null).map((s) => ({
        character: s.name,
        avatar: s.avatar,
        greeting: s.idx,
        year: s.year,
        yearSource: s.yearSource,
        month: s.month,
        day: s.day,
        minutes: s.minutes,
        location: s.location || null,
        kind: s.kind,
        label: s.label,
        docTitle: s.docTitle,
        summaryFallback: null,
    }));
}
