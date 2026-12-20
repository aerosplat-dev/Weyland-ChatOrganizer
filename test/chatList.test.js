import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chatTitle, cleanPreview, groupChats, relativeDate, sortChats } from '../lib/chatList.js';

test('cleanPreview strips scene headers (all delimiter styles) and the bracket footer', () => {
    assert.equal(cleanPreview('¦¦ Friday ~ 10:08 PM ~ Cafe ~ (SAPH) ¦¦\n*She waves.* "Hi." [Happy] [E3]'), '*She waves.* "Hi."');
    assert.equal(cleanPreview('|| A ~ B ||\n││ C ~ D ││\nText [Pouting] [E3] [2]'), 'Text');
    assert.equal(cleanPreview('~Dorm~Night~\nOld style.'), 'Old style.');
    assert.equal(cleanPreview('A single [bracket] stays.'), 'A single [bracket] stays.');
    assert.equal(cleanPreview('¦¦ only a header ¦¦\n[A] [B]'), '');
    assert.equal(cleanPreview(undefined), '');
});

test('chatTitle shows "Started …" for default names and drops the "Name - " prefix otherwise', () => {
    assert.deepEqual(chatTitle('Eve - 2026-12-11@22h57m21s', 'Eve'), { title: 'Started Dec 11, 10:57 PM', started: true });
    assert.deepEqual(chatTitle('Kressa - 2026-06-20@08h59m02s', 'Kressa'), { title: 'Started Jun 20, 8:59 AM', started: true });
    assert.deepEqual(chatTitle('Weybot - Kimi', 'Weybot'), { title: 'Kimi', started: false });
    assert.deepEqual(chatTitle('My own name', 'Eve'), { title: 'My own name', started: false });
});

test('relativeDate: hours today, Yesterday, days this week, then a date', () => {
    const now = new Date(2026, 11, 20, 15, 0).getTime();
    assert.equal(relativeDate(new Date(2026, 11, 20, 12, 0).getTime(), now), '3h ago');
    assert.equal(relativeDate(new Date(2026, 11, 20, 14, 50).getTime(), now), '1h ago');
    assert.equal(relativeDate(new Date(2026, 11, 19, 23, 0).getTime(), now), 'Yesterday');
    assert.equal(relativeDate(new Date(2026, 11, 16, 9, 0).getTime(), now), '4 days ago');
    assert.equal(relativeDate(new Date(2026, 7, 2, 9, 0).getTime(), now), 'Aug 2');
    assert.equal(relativeDate(new Date(2025, 7, 2, 9, 0).getTime(), now), 'Aug 2, 2025');
    assert.equal(relativeDate(0, now), '');
});

const chats = [
    { file: 'a', key: 'A.png', isGroup: false, name: 'A', items: 10, last: 300, preview: '' },
    { file: 'b', key: 'B.png', isGroup: false, name: 'B', items: 50, last: 100, preview: '' },
    { file: 'c', key: 'A.png', isGroup: false, name: 'A', items: 5, last: 200, preview: '' },
    { file: 'g', key: 'grp1', isGroup: true, name: 'Party', items: 7, last: 400, preview: '' },
];

test('sortChats sorts by date or length without touching the input', () => {
    const copy = structuredClone(chats);
    assert.deepEqual(sortChats(chats, { field: 'date', dir: 'desc' }).map((c) => c.file), ['g', 'a', 'c', 'b']);
    assert.deepEqual(sortChats(chats, { field: 'length', dir: 'asc' }).map((c) => c.file), ['c', 'g', 'a', 'b']);
    assert.deepEqual(chats, copy);
});

test('groupChats: one card per character, pinned first, then group-chat cards', () => {
    const owners = [
        { key: 'A.png', name: 'A' }, { key: 'B.png', name: 'B' }, { key: 'Z.png', name: 'Z' }, { key: 'grp1', name: 'Party' },
    ];
    const sorted = sortChats(chats, { field: 'date', dir: 'desc' });
    const cards = groupChats(sorted, owners, { sort: { field: 'name', dir: 'asc' }, isPinned: (key) => key === 'B.png' });
    assert.deepEqual(cards.map((c) => c.owner.name), ['B', 'A', 'Party']);
    assert.deepEqual(cards[1].chats.map((c) => c.file), ['a', 'c']);
    assert.equal(cards[2].isGroup, true);
});
