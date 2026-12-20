import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { academicMonth, greetingsOf, isCustomScenario, lastDate, MONTH_NAMES, parseGreetingHeader } from '../lib/cards.js';
import { applyFirstRun, assistantLockTarget, getSettings, LEGACY_SETTINGS_KEY, SETTINGS_KEY } from '../lib/settings.js';
import { buildTimeline, listRows, newTimelineEntries } from '../lib/timeline/build.js';
import { buildDocEntries, readDocEntry } from '../lib/timeline/doc.js';
import { resolveTitle } from '../lib/timeline/match.js';
import { isLightTheme } from '../lib/ui/theme.js';

const readJson = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const bundled = readJson('timeline-data.json');
const docEntries = readJson('timeline-doc-snapshot.json').entries;

// ---------------------------------------------------------------- card headers

test('lastDate takes the last month-day mention and ignores lone month words', () => {
    assert.deepEqual(lastDate('Day 1, Aug 24th ~ later Sept 3rd'), { month: 9, day: 3 });
    assert.deepEqual(lastDate('Friday, Oct 1st, 2021'), { month: 10, day: 1 });
    assert.equal(lastDate('Spring Semester'), null);
    assert.equal(lastDate('may I come in?'), null);
});

test('academicMonth starts the school year in August', () => {
    assert.equal(academicMonth(8), 0);
    assert.equal(academicMonth(12), 4);
    assert.equal(academicMonth(7), 11);
});

test('parseGreetingHeader reads the date, time and location from a scene header', () => {
    const header = parseGreetingHeader('¦¦ Friday, Oct 1st, 2021 ~ 10:08 PM ~ {{user}}\'s Dorm Room ~ (SAPH) ¦¦\n*Text*');
    assert.equal(header.month, 10);
    assert.equal(header.day, 1);
    assert.equal(header.minutes, 22 * 60 + 8);
    assert.match(header.location, /^Your Dorm Room/);
    assert.deepEqual(parseGreetingHeader('*No header here.*'), { month: null, day: null, minutes: null, location: '' });
});

test('greetingsOf lists the first message then the alternates; [CS] greetings are recognised', () => {
    const card = { first_mes: 'a', data: { alternate_greetings: ['b', '[CS] build one'] } };
    assert.deepEqual(greetingsOf(card), ['a', 'b', '[CS] build one']);
    assert.equal(isCustomScenario('[CS] build one'), true);
    assert.equal(isCustomScenario('b'), false);
});

// ---------------------------------------------------------------- the official timeline doc

test('buildDocEntries groups list items under year headings', () => {
    const entries = buildDocEntries([
        { kind: 'p', text: 'Freshman Year' },
        { kind: 'li', level: 0, text: 'Kai' },
        { kind: 'li', level: 1, text: 'Aug 24th' },
        { kind: 'li', level: 1, text: 'Meet Kai in the shared bathroom' },
        { kind: 'li', level: 2, text: 'continued' },
    ]);
    assert.deepEqual(entries, [{ year: 'Freshman', title: 'Kai', subpoints: ['Aug 24th', 'Meet Kai in the shared bathroom continued'] }]);
});

test('readDocEntry: the first subpoint is the date, the rest join into the summary', () => {
    const read = readDocEntry({ year: 'Freshman', title: 'X', subpoints: ['Sept 21st', 'First part', 'Second part.'] });
    assert.deepEqual(read.date, { month: 9, day: 21 });
    assert.equal(read.summary, 'First part. Second part.');
    const vague = readDocEntry({ year: 'Freshman', title: 'Fasti', subpoints: ['Spring Semester', 'Something happens.'] });
    assert.equal(vague.date, null);
    assert.equal(vague.vague, true);
    assert.equal(vague.season, 'spring');
    assert.equal(readDocEntry({ year: 'Junior', title: 'Y', subpoints: ['Both Oct 3rd', 'z'] }).both, true);
});

test('every snapshot entry with more than a date line yields a summary; 80 entries', () => {
    assert.equal(docEntries.length, 80);
    for (const entry of docEntries.filter((e) => e.subpoints.length > 1)) assert.ok(readDocEntry(entry).summary.length > 0, entry.title);
});

test('resolveTitle handles combined cards, dashes and prefixes the way the operator described', () => {
    const cards = ['Blake', 'Serra', 'Blake & Serra', 'Jenn', 'Lucy', 'Belle'];
    assert.equal(resolveTitle('Betrayed Blake', cards).card, 'Blake');
    assert.equal(resolveTitle('Drunk Blake and Serra', cards).card, 'Blake & Serra');
    assert.equal(resolveTitle('Drunk Jenn & Lucy', cards).card, null, 'a joined title goes only to a combined card');
    assert.equal(resolveTitle('Drunk Jenn & Lucy', [...cards, 'Jenn & Lucy']).card, 'Jenn & Lucy');
    assert.equal(resolveTitle('Belle - Fight & Drunken Return', cards).card, 'Belle');
    assert.equal(resolveTitle('Summer - Vindica', cards).card, null);
    assert.equal(resolveTitle('Odd title', cards, { 'Odd title': 'Lucy' }).card, 'Lucy');
});

// ---------------------------------------------------------------- building the timeline

/** Cards rebuilt from the bundled data alone: a header line per greeting, plus a [CS] greeting. */
function syntheticCharacters({ datelessLurkle = true } = {}) {
    const byName = new Map();
    for (const e of bundled.entries) {
        if (!byName.has(e.character)) byName.set(e.character, { avatar: e.avatar, greetings: [] });
        const time = e.minutes === null ? '' : ` ~ ${((Math.floor(e.minutes / 60) + 11) % 12) + 1}:${String(e.minutes % 60).padStart(2, '0')} ${e.minutes >= 720 ? 'PM' : 'AM'}`;
        const date = e.month === null || (datelessLurkle && e.character === 'Lurkle' && e.greeting === 1) ? 'Someday' : `Friday, ${MONTH_NAMES[e.month - 1].slice(0, 3)} ${e.day}th, 2021`;
        byName.get(e.character).greetings[e.greeting] = `¦¦ ${date}${time} ~ ${e.location ?? 'Somewhere'} ~ (SAPH) ¦¦\n*…*`;
    }
    for (const tile of bundled.tiles) byName.set(tile.character, { avatar: `${tile.character}.png`, greetings: ['*Hello.*'] });
    return [...byName.entries()].map(([name, c], chid) => ({
        chid, name, avatar: c.avatar,
        greetings: [...Array.from({ length: c.greetings.length }, (_, i) => c.greetings[i] ?? '[CS] custom'), '[CS] custom'],
    }));
}

const startingYearOf = (name, idx) => {
    const e = bundled.entries.find((x) => x.character === name && x.greeting === idx);
    return e?.yearSource === 'scenarios.js' ? e.year : null;
};

test('the bundled timeline rebuilds in bundled order with every start bound and placed', () => {
    const model = buildTimeline({ characters: syntheticCharacters(), bundled, docEntries, startingYearOf });
    const items = model.years.flatMap((y) => y.months.flatMap((m) => m.items));
    assert.deepEqual(model.tiles.map((t) => `${t.name}:${t.label}`), ['Kressa:Assistant', 'Weybot:Sandbox']);
    assert.deepEqual(model.years.map((y) => y.year), ['Freshman', 'Sophomore', 'Junior']);
    assert.equal(model.starts.filter((s) => s.n !== null).length, bundled.entries.length);
    assert.equal(model.unplaced.length, 0);
    const order = items.flatMap((it) => it.options.map((o) => o.n));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.equal(items.filter((i) => i.kind === 'fork').length, 3);
    assert.deepEqual(items.filter((i) => i.kind === 'branch').map((i) => i.first.name), ['Mirror Weyland']);
    assert.equal(items.filter((i) => i.altTo).length, 4);
    for (const s of model.starts) assert.notEqual(s.summary, undefined);
    assert.equal(model.starts.filter((s) => s.summarySource === 'none').length, 0);
});

test('a hidden character (left out of the input) drops out of the timeline', () => {
    const characters = syntheticCharacters().filter((c) => c.name !== 'Lentyl');
    const model = buildTimeline({ characters, bundled, docEntries, startingYearOf });
    assert.equal(model.starts.some((s) => s.name === 'Lentyl'), false);
    assert.equal(model.unplaced.length, 0);
});

test('a newly installed character is placed from the doc, with the doc summary', () => {
    const characters = [...syntheticCharacters(), { chid: 999, name: 'Fasti', avatar: 'Fasti.png', greetings: ['¦¦ Tuesday, Mar 3rd ~ 4:00 PM ~ The Quad ~ (SAPH) ¦¦\n*…*', '[CS] custom'] }];
    const model = buildTimeline({ characters, bundled, docEntries, startingYearOf });
    const fasti = model.starts.find((s) => s.name === 'Fasti');
    assert.ok(fasti, 'Fasti is a start');
    assert.equal(fasti.year, 'Freshman');
    assert.equal(fasti.docTitle, 'Fasti');
    assert.equal(fasti.summarySource, 'doc');
    assert.equal(model.unplaced.length, 0);
    assert.ok(model.diagnostics.newStarts.some((s) => s.name === 'Fasti'));
});

test('Copy new timeline entries outputs only unbundled starts, in the bundled entry shape', () => {
    const characters = [...syntheticCharacters(), { chid: 999, name: 'Fasti', avatar: 'Fasti.png', greetings: ['¦¦ Tuesday, Mar 3rd ~ 4:00 PM ~ The Quad ~ (SAPH) ¦¦\n*…*'] }];
    const model = buildTimeline({ characters, bundled, docEntries, startingYearOf });
    const entries = newTimelineEntries(model.starts);
    assert.equal(entries.length, 1);
    assert.deepEqual(Object.keys(entries[0]).sort(), Object.keys(bundled.entries[0]).filter((k) => k !== 'n').sort());
    assert.equal(entries[0].character, 'Fasti');
    assert.equal(entries[0].yearSource, 'doc');
    assert.equal(entries[0].docTitle, 'Fasti');
    assert.equal(entries[0].summaryFallback, null);
    assert.deepEqual(newTimelineEntries(buildTimeline({ characters: syntheticCharacters(), bundled, docEntries, startingYearOf }).starts), []);
});

// ---------------------------------------------------------------- settings and the assistant lock

test('getSettings migrates the Backup Browser key and back-fills defaults', () => {
    const store = { [LEGACY_SETTINGS_KEY]: { chatSort: { field: 'name', dir: 'asc' } } };
    const s = getSettings(store);
    assert.equal(store[SETTINGS_KEY], s);
    assert.equal(LEGACY_SETTINGS_KEY in store, false);
    assert.deepEqual(s.chatSort, { field: 'name', dir: 'asc' });
    assert.equal(s.view, 'grid');
    assert.deepEqual(s.hidden, {});
});

test('applyFirstRun imports favourites once and hides the default assistant once', () => {
    const s = getSettings({});
    const characters = [{ avatar: 'a.png', fav: true }, { avatar: 'b.png', fav: 'true' }, { avatar: 'c.png', fav: false }];
    assert.equal(applyFirstRun(s, characters), true);
    assert.deepEqual(Object.keys(s.pins).sort(), ['a.png', 'b.png']);
    assert.equal(s.hidden['default_Assistant.png'], true);
    delete s.hidden['default_Assistant.png'];
    delete s.pins['a.png'];
    assert.equal(applyFirstRun(s, characters), false, 'later runs leave the operator\'s choices alone');
    assert.equal(s.hidden['default_Assistant.png'], undefined);
    assert.equal(s.pins['a.png'], undefined);
});

test('assistantLockTarget picks the single card named exactly Kressa', () => {
    const kressa = { name: 'Kressa', avatar: 'Kressa.png' };
    assert.equal(assistantLockTarget([kressa, { name: 'Ava', avatar: 'Ava.png' }], 'default_Assistant.png'), 'Kressa.png');
    assert.equal(assistantLockTarget([kressa], 'Kressa.png'), null);
    assert.equal(assistantLockTarget([{ name: 'kressa', avatar: 'k.png' }], null), null);
    assert.equal(assistantLockTarget([kressa, { name: 'Kressa', avatar: 'Kressa2.png' }], null), null);
});

test('isLightTheme compares text against the blended surface', () => {
    assert.equal(isLightTheme('rgba(220, 220, 210, 1)', 'rgba(23, 23, 23, 1)'), false);
    assert.equal(isLightTheme('rgba(30, 30, 30, 1)', 'rgba(245, 245, 245, 0.9)'), true);
    assert.equal(isLightTheme('rgb(0 0 0)', 'rgb(255 255 255 / 1)'), true);
});

test('the list puts a single OR line between alternatives: OR pairs and switch groups alike', () => {
    const model = buildTimeline({ characters: syntheticCharacters(), bundled, docEntries, startingYearOf });
    const avatarOf = (name) => bundled.entries.find((e) => e.character === name).avatar;
    const rows = (name) => listRows(model.perCharacter.get(avatarOf(name)) ?? []);
    const shape = (name) => rows(name).map((r) => (r.kind === 'or' ? 'OR' : 'start')).join(' ');
    assert.equal(shape('Rosa'), 'start OR start', 'different-day alternatives (OR pair)');
    assert.equal(shape('Eve'), 'start OR start');
    assert.equal(shape('Lurkle'), 'start OR start', 'same-day alternatives (switch group)');
    assert.equal(shape('Belle').split(' ').filter((x) => x === 'OR').length, 2, 'one OR per switch group');
    for (const r of rows('Belle')) if (r.kind === 'or') assert.ok(r.between.length === 2);
    const total = [...model.perCharacter.values()].map((starts) => listRows(starts).filter((r) => r.kind === 'or').length).reduce((a, b) => a + b, 0);
    assert.equal(total, 5, 'two OR pairs and three switch groups');
    assert.equal(rows('Ava').filter((r) => r.kind === 'or').length, 0);
});

test('listRows: an OR goes before a later member of the same group, never before the first', () => {
    const a = { alt: 'g1', summary: 'a' };
    const b = { alt: null, summary: 'b' };
    const c = { alt: 'g1', summary: 'c' };
    assert.deepEqual(listRows([a, b, c]).map((r) => r.kind), ['start', 'start', 'or', 'start']);
    assert.deepEqual(listRows([b]).map((r) => r.kind), ['start']);
});

test('a curated summary override beats the doc: Belle\'s two May alternatives read differently', () => {
    const model = buildTimeline({ characters: syntheticCharacters(), bundled, docEntries, startingYearOf });
    const byN = (n) => model.starts.find((s) => s.n === n);
    assert.equal(byN(60).label, 'Missing');
    assert.equal(byN(60).summary, 'Belle gets into a fight with you and leaves.');
    assert.equal(byN(61).label, 'Came Back');
    assert.equal(byN(61).summary, 'Dash returns Belle to you, drunk.');
    assert.equal(byN(60).summarySource, 'bundled');
});

test('summaryOverride is general: every override wins, every other entry keeps its doc summary', () => {
    const model = buildTimeline({ characters: syntheticCharacters(), bundled, docEntries, startingYearOf });
    const plain = buildTimeline({
        characters: syntheticCharacters(),
        bundled: { ...bundled, entries: bundled.entries.map(({ summaryOverride, ...e }) => e) },
        docEntries,
        startingYearOf,
    });
    const plainByN = new Map(plain.starts.map((s) => [s.n, s]));
    for (const s of model.starts) {
        const override = bundled.entries.find((e) => e.n === s.n)?.summaryOverride;
        if (override) assert.equal(s.summary, override, `#${s.n} uses its override`);
        else assert.equal(s.summary, plainByN.get(s.n)?.summary, `#${s.n} is untouched`);
    }
});
