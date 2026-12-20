// The official Weyland Timeline doc: structural parsing (design §7.1). No browser globals at import time.

import { lastDate } from '../cards.js';

/** The published doc core's home-screen Timeline tab reads (welcomeinfo.js). */
export const TIMELINE_DOC_URL = 'https://docs.google.com/document/d/e/2PACX-1vRHGk69-Q9vXH8rhM2ucoFKuh1KFpYd8_sbfnMWOiTmle4Sh-qyukgfYi5r2WqFPKLyyq_Lxsek3L7X/pub?embedded=true';

const YEAR_HEADING = /^(Freshman|Sophomore|Junior|Senior)\b.*\bYear\b/i;
const DATEISH = /\b(semester|winter|spring|summer|fall|break|unknown|day \d|week \d|month \d)\b/i;

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * Walks a parsed doc (a Document or element) into a flat list of paragraphs and list items.
 * Google's style classes (c5, c6...) change on every edit, so only the list-level suffix of
 * `lst-kix_<id>-<N>` is read, with DOM depth as the fallback.
 * @param {ParentNode} root
 * @returns {{kind: 'p'|'li', level: number, text: string}[]}
 */
export function extractDocItems(root) {
    const content = root.querySelector('.doc-content') ?? root.querySelector('body') ?? root;
    /** @type {{kind: 'p'|'li', level: number, text: string}[]} */
    const items = [];
    const walk = (node, depth) => {
        for (const child of Array.from(node.children)) {
            const tag = child.tagName.toLowerCase();
            if (tag === 'p' || /^h[1-6]$/.test(tag)) {
                const text = clean(child.textContent);
                if (text) items.push({ kind: 'p', level: 0, text });
            } else if (tag === 'ol' || tag === 'ul') {
                const match = String(child.className).match(/lst-kix_[a-z0-9]+-(\d+)/i);
                const level = match ? Number(match[1]) : depth;
                for (const li of Array.from(child.children)) {
                    if (li.tagName.toLowerCase() !== 'li') continue;
                    const nested = Array.from(li.children).filter((c) => /^(ol|ul)$/i.test(c.tagName));
                    const own = li.cloneNode(true);
                    for (const n of Array.from(own.children)) if (/^(ol|ul)$/i.test(n.tagName)) n.remove();
                    const text = clean(own.textContent);
                    if (text) items.push({ kind: 'li', level, text });
                    for (const list of nested) walk({ children: [list] }, depth + 1);
                }
            } else if (child.children?.length) {
                walk(child, depth);
            }
        }
    };
    walk(content, 0);
    return items;
}

/**
 * Groups items into entries: year sections, level-0 titles, deeper levels as subpoints.
 * @param {{kind: string, level: number, text: string}[]} items
 * @returns {{year: string|null, title: string, subpoints: string[]}[]}
 */
export function buildDocEntries(items) {
    const entries = [];
    let year = null;
    for (const item of items) {
        if (item.kind === 'p') {
            const match = item.text.match(YEAR_HEADING);
            if (match) year = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
            continue;
        }
        if (item.level === 0) entries.push({ year, title: item.text, subpoints: [] });
        else if (entries.length) {
            const entry = entries.at(-1);
            if (item.level === 1 || !entry.subpoints.length) entry.subpoints.push(item.text);
            else entry.subpoints[entry.subpoints.length - 1] += ` ${item.text}`;
        }
    }
    return entries;
}

/**
 * Reads one entry's date line and summary.
 * @param {{year: string|null, title: string, subpoints: string[]}} entry
 * @returns {{date: {month: number, day: number}|null, vague: boolean, both: boolean, season: string|null, summary: string}}
 */
export function readDocEntry(entry) {
    const first = entry.subpoints[0] ?? '';
    const exact = lastDate(first);
    const isDateLine = Boolean(exact || DATEISH.test(first));
    const rest = isDateLine ? entry.subpoints.slice(1) : entry.subpoints;
    const summary = rest.map((part, i) => {
        const text = clean(part);
        if (i === rest.length - 1 || /[.!?"”’)]$/.test(text)) return text;
        return `${text}.`;
    }).filter(Boolean).join(' ');
    const seasons = isDateLine ? ['fall', 'spring', 'winter', 'summer'].filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(first)) : [];
    return {
        date: exact,
        vague: isDateLine && !exact,
        both: /^\s*both\b/i.test(first),
        season: seasons[0] ?? null,
        summary,
    };
}
