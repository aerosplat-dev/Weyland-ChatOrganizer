// Core modules are imported by absolute URL on purpose: core's index.html sets <base href="/">,
// so these are the same module instances core loaded, wherever this extension is installed.
import { deleteCharacterChatByName, is_send_press, renameGroupOrCharacterChat, setActiveCharacter, updateRemoteChatName } from '/script.js';
import { deleteGroupChatByName } from '/scripts/group-chats.js';
import { openWelcomeScreen } from '/scripts/welcome-screen.js';
import { deleteWorldInfo, selected_world_info, world_info, world_names } from '/scripts/world-info.js';

import { greetingsOf } from './lib/cards.js';
import { createChatFileWriter } from './lib/chatFileWriter.js';
import { openChatLinks, setOpenChatBook } from './lib/chatLinks.js';
import { cleanPreview } from './lib/chatList.js';
import { createDataMaidClient } from './lib/dataMaidClient.js';
import { createChatsApi } from './lib/existingChats.js';
import { openRestoredChat } from './lib/openChat.js';
import { collectRelated, describeRename, renameChatWithBook } from './lib/rename.js';
import { createRestoreQueue, restoreSnapshot } from './lib/restore.js';
import { createSessionManager } from './lib/sessionManager.js';
import { applyFirstRun, assistantLockTarget, getSettings } from './lib/settings.js';
import { createSummaryLoader } from './lib/summaryLoader.js';
import { buildTimeline, newTimelineEntries } from './lib/timeline/build.js';
import { buildDocEntries, extractDocItems, TIMELINE_DOC_URL } from './lib/timeline/doc.js';
import { openBackupBrowser } from './lib/ui/browserPopup.js';
import { createCharPanel } from './lib/ui/charPanel.js';
import { createChatPanel } from './lib/ui/chatPanel.js';
import { el } from './lib/ui/dom.js';
import { createSettingsPanel } from './lib/ui/settingsPanel.js';
import { isLightTheme } from './lib/ui/theme.js';

export const MODULE_NAME = 'Weyland-ChatOrganizer';
const LOG_PREFIX = `[${MODULE_NAME}]`;
const DOC_CACHE_KEY = 'weyland-chatorganizer-timeline-doc';
const DOC_MAX_AGE = 24 * 60 * 60 * 1000;
const ASSISTANT_STORAGE_KEY = 'assistant';
const SCENARIOS_URL = '/scripts/extensions/quick-reply-ext/src/scenarios.js';

const getContext = () => SillyTavern.getContext();
const fetchImpl = (input, init) => fetch(input, init);
const getRequestHeaders = (options) => getContext().getRequestHeaders(options);
const t = (text) => {
    try {
        return getContext().translate?.(text) ?? text;
    } catch {
        return text;
    }
};

// ---------------------------------------------------------------- backups (from Backup Browser)

const dataMaid = createDataMaidClient({ fetchImpl, getRequestHeaders });
const chatsApi = createChatsApi({ fetchImpl, getRequestHeaders });
const summaryLoader = createSummaryLoader({ dataMaid });
const restoreQueue = createRestoreQueue();
/** Chats restored during this page session; see restoredChatKey() in lib/ui/browserPopup.js. */
const restoredChats = new Map();

let browserOpen = false;
const sessions = createSessionManager({ dataMaid, restoreQueue, isBrowserOpen: () => browserOpen });

/** Rebuilds the welcome panel so restored chats show under Recent Chats. */
async function refreshWelcome() {
    try {
        const context = getContext();
        if (context.getCurrentChatId() !== undefined || !document.querySelector('#chat .welcomePanel')) return;
        await openWelcomeScreen({ force: true });
    } catch {
        console.warn(`${LOG_PREFIX} Couldn't refresh the welcome screen.`);
    }
}

function openChat({ avatar, fileName }) {
    const context = getContext();
    return openRestoredChat({
        characters: context.characters,
        avatar,
        fileName,
        listChatFiles: chatsApi.listChatFiles,
        selectCharacterById: context.selectCharacterById,
        getSelectedCharacterId: () => getContext().characterId,
        setActiveCharacter,
        saveSettingsDebounced: context.saveSettingsDebounced,
        openCharacterChat: context.openCharacterChat,
    });
}

async function handleOpenBrowser() {
    if (browserOpen) return;
    try {
        browserOpen = true;
        await openBackupBrowser({
            context: getContext(),
            dataMaid,
            chatsApi,
            summaryLoader,
            restoreQueue,
            restoredChats,
            acquireSession: (signal) => sessions.acquire(signal),
            restore: ({ session, character, snapshot }) => restoreSnapshot({
                dataMaid,
                chatsApi,
                session,
                character,
                snapshot,
                fetchImpl,
                getRequestHeaders,
            }),
            openChat,
            refreshWelcome,
        });
    } catch {
        console.error(`${LOG_PREFIX} The backup browser failed.`);
        toastr.error(t('The backup browser failed. Try again.'), MODULE_NAME);
    } finally {
        browserOpen = false;
        void sessions.release();
    }
}

// ---------------------------------------------------------------- character panel

const settings = getSettings(getContext().extensionSettings);
let bundled = null;
let docEntries = [];
let startingYearOf = () => null;
let refreshTimer = 0;
/** The last timeline model, for the settings panel's check lists and the copy helper. */
let lastModel = null;

function save() {
    getContext().saveSettingsDebounced();
    scheduleRefresh();
}

const panel = createCharPanel({
    settings,
    save,
    thumb: (avatar) => getContext().getThumbnailUrl('avatar', avatar),
    t,
    onOpenCharacter: (chid) => void openCharacter(chid),
    onOpenStart: (start) => void openStart(start),
    onDownloader: openDownloader,
});

function readCachedDoc() {
    try {
        const cached = JSON.parse(localStorage.getItem(DOC_CACHE_KEY) ?? 'null');
        return cached && Array.isArray(cached.entries) ? cached : null;
    } catch {
        return null;
    }
}

/** Reads the official timeline doc at most once a day (or when forced); falls back silently. */
async function refreshDoc(force = false) {
    const cached = readCachedDoc();
    if (!force && cached && Date.now() - cached.fetchedAt < DOC_MAX_AGE) return false;
    try {
        const response = await fetch(TIMELINE_DOC_URL, { cache: 'no-store' });
        if (!response.ok) return false;
        const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
        const entries = buildDocEntries(extractDocItems(parsed));
        if (entries.length < 10) return false;
        localStorage.setItem(DOC_CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), entries }));
        docEntries = entries;
        return true;
    } catch {
        console.warn(`${LOG_PREFIX} The official timeline doc couldn't be read; using the saved copy.`);
        return false;
    }
}

async function loadTimelineSources() {
    const dataUrl = (name) => new URL(`./data/${name}`, import.meta.url).href;
    try {
        bundled = await (await fetch(dataUrl('timeline-data.json'))).json();
        const snapshot = await (await fetch(dataUrl('timeline-doc-snapshot.json'))).json();
        docEntries = readCachedDoc()?.entries ?? snapshot.entries ?? [];
    } catch {
        console.error(`${LOG_PREFIX} The bundled timeline data couldn't be loaded.`);
    }
    try {
        const module = await import(SCENARIOS_URL);
        startingYearOf = (name, idx) => module.scenarios?.get?.(name)?.greetings?.[idx]?.StartingYear || null;
    } catch {
        console.warn(`${LOG_PREFIX} Weyland's scenario years couldn't be read; the timeline uses the doc instead.`);
    }
}

function panelCharacters(context) {
    const tagNames = new Map((context.tags ?? []).map((tag) => [tag.id, tag.name]));
    return (context.characters ?? []).map((c, chid) => ({
        chid,
        name: String(c.name ?? ''),
        avatar: String(c.avatar ?? ''),
        tags: (context.tagMap?.[c.avatar] ?? []).map((id) => tagNames.get(id)).filter(Boolean),
        date_added: Number(c.date_added) || 0,
        data_size: Number(c.data_size) || 0,
        fav: c.fav,
    }));
}

/** Keeps core's assistant assignment on Kressa (design §6). */
function lockAssistant(context, characters) {
    const storage = context.accountStorage;
    if (!storage?.getItem) return;
    const target = assistantLockTarget(characters, storage.getItem(ASSISTANT_STORAGE_KEY));
    if (target) storage.setItem(ASSISTANT_STORAGE_KEY, target);
}

function refreshNow() {
    refreshTimer = 0;
    const context = getContext();
    if (!context.characters?.length) return;
    const characters = panelCharacters(context);
    if (applyFirstRun(settings, characters)) context.saveSettingsDebounced();
    lockAssistant(context, characters);
    let model = null;
    if (bundled) {
        const visible = context.characters
            .map((c, chid) => ({ chid, name: String(c.name ?? ''), avatar: String(c.avatar ?? ''), greetings: greetingsOf(c) }))
            .filter((c) => !settings.hidden[c.avatar]);
        try {
            model = buildTimeline({ characters: visible, bundled, docEntries, startingYearOf });
        } catch {
            console.error(`${LOG_PREFIX} The timeline couldn't be built.`);
        }
    }
    lastModel = model;
    panel.setData({ characters, model });
    settingsPanel.update({ model, docReadAt: readCachedDoc()?.fetchedAt ?? null });
}

function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(refreshNow, 150);
}

function markLight() {
    const styles = getComputedStyle(document.documentElement);
    const light = isLightTheme(styles.getPropertyValue('--SmartThemeBodyColor'), styles.getPropertyValue('--SmartThemeBlurTintColor'));
    for (const node of document.querySelectorAll('.wco-root')) node.classList.toggle('wco-light', light);
}

async function openCharacter(chid) {
    try {
        await getContext().selectCharacterById(String(chid));
    } catch {
        toastr.error(t('That character couldn\'t be opened.'), MODULE_NAME);
    }
}

function openDownloader() {
    const button = document.getElementById('wt-char-menu-btn') ?? document.getElementById('wt-nav-button');
    if (button) button.click();
    else toastr.info(t('The Character Downloader isn\'t available.'), MODULE_NAME);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition, timeout = 10000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        try {
            if (condition()) return true;
        } catch { /* keep waiting */ }
        await delay(100);
    }
    return false;
}

let openingStart = false;
/**
 * Starts a new chat on one greeting: open the character, reuse an untouched greeting-only chat or
 * run core's /newchat, then swipe the greeting with core's own swipe (design §7).
 */
async function openStart(start) {
    if (openingStart) return;
    try {
        openingStart = true;
        const chid = String(start.chid);
        const isOpen = () => {
            const c = getContext();
            return String(c.characterId) === chid && !c.groupId && c.chat.length > 0 && !document.querySelector('#chat .welcomePanel');
        };
        if (!isOpen()) {
            await getContext().selectCharacterById(chid);
            if (!await waitFor(isOpen)) throw new Error('open');
        }
        const pristine = () => {
            const c = getContext();
            return c.chat.length === 1 && !c.chat[0].is_user;
        };
        if (!pristine()) {
            await getContext().executeSlashCommandsWithOptions('/newchat');
            if (!await waitFor(() => isOpen() && pristine())) throw new Error('newchat');
        }
        const first = getContext().chat[0];
        const total = Array.isArray(first.swipes) ? first.swipes.length : 1;
        if (start.idx >= total) throw new Error('greeting');
        let steps = (((start.idx - (first.swipe_id ?? 0)) % total) + total) % total;
        while (steps-- > 0) {
            const before = getContext().chat[0]?.swipe_id ?? 0;
            getContext().swipe.right();
            await waitFor(() => (getContext().chat[0]?.swipe_id ?? 0) !== before, 3000);
            await delay(250);
        }
        if ((getContext().chat[0]?.swipe_id ?? 0) !== start.idx) throw new Error('swipe');
    } catch {
        toastr.warning(t('That scenario couldn\'t be opened. Open the character and swipe to the greeting.'), MODULE_NAME);
    } finally {
        openingStart = false;
    }
}

function mountPanel() {
    const block = document.getElementById('rm_characters_block');
    if (!block) {
        console.warn(`${LOG_PREFIX} #rm_characters_block was not found, so the character panel can't be shown.`);
        return;
    }
    const list = document.getElementById('rm_print_characters_block');
    if (list) list.before(panel.root);
    else block.append(panel.root);
    document.body.classList.add('wco-on');
}

// ---------------------------------------------------------------- settings

const settingsPanel = createSettingsPanel({
    settings,
    save: () => getContext().saveSettingsDebounced(),
    t,
    onRebuild: async () => {
        await refreshDoc(true);
        refreshNow();
        toastr.success(t('Character list rebuilt.'), MODULE_NAME);
    },
    onCopyNewEntries: () => void copyNewEntries(),
    onGroupChatsChanged: () => {
        if (chatPanel.root.isConnected) void loadChats();
    },
});

async function copyNewEntries() {
    const entries = lastModel ? newTimelineEntries(lastModel.starts) : [];
    if (!entries.length) {
        toastr.info(t('Every start already has a bundled timeline entry.'), MODULE_NAME);
        return;
    }
    const text = JSON.stringify(entries, null, 4);
    try {
        await navigator.clipboard.writeText(text);
        toastr.success(`${entries.length} ${t('new timeline entries copied.')}`, MODULE_NAME);
    } catch {
        // No clipboard access (permissions or an insecure origin): show the text to copy by hand.
        const area = document.createElement('textarea');
        area.className = 'text_pole wco-copy-area';
        area.readOnly = true;
        area.value = text;
        await getContext().callGenericPopup(area, getContext().POPUP_TYPE.TEXT, '', { wide: true, large: true });
    }
}

function mountSettings() {
    const host = document.getElementById('extensions_settings2');
    if (host) host.append(settingsPanel.root);
    else console.warn(`${LOG_PREFIX} #extensions_settings2 was not found, so the settings can't be shown.`);
}

// ---------------------------------------------------------------- home-screen chat panel

const chatPanel = createChatPanel({
    settings,
    save: () => getContext().saveSettingsDebounced(),
    t,
    onOpen: (chat) => void openListedChat(chat),
    onRename: (chat) => void renameListedChat(chat),
    onDelete: (chat) => void deleteListedChat(chat),
    onBackups: () => void handleOpenBrowser(),
});

let chatLoad = 0;
/** Lists every chat (core's /api/chats/recent without a limit), newest data each time the home screen opens. */
async function loadChats() {
    const load = ++chatLoad;
    chatPanel.setData({ loading: true, failed: false });
    try {
        const response = await fetchImpl('/api/chats/recent', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({}) });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json();
        if (load !== chatLoad) return;
        const context = getContext();
        const toTime = (value) => {
            try {
                const moment = context.timestampToMoment(value);
                return { ms: moment.isValid() ? moment.valueOf() : 0, long: moment.isValid() ? moment.format('LL LT') : '' };
            } catch {
                return { ms: 0, long: '' };
            }
        };
        const byAvatar = new Map(context.characters.map((c) => [c.avatar, c]));
        const byGroup = new Map((context.groups ?? []).map((g) => [g.id, g]));
        const chats = [];
        for (const item of Array.isArray(data) ? data : []) {
            const isGroup = Boolean(item.group);
            if (isGroup && !settings.showGroupChats) continue;
            const owner = isGroup ? byGroup.get(item.group) : byAvatar.get(item.avatar);
            if (!owner) continue;
            const time = toTime(item.last_mes);
            chats.push({
                file: String(item.file_name).replace(/\.jsonl$/, ''),
                key: isGroup ? String(owner.id) : String(owner.avatar),
                isGroup,
                name: String(owner.name ?? ''),
                items: Number(item.chat_items) || 0,
                last: time.ms,
                longDate: time.long,
                preview: cleanPreview(item.mes === '[The chat is empty]' || item.mes === '[The message is empty]' ? '' : item.mes),
                thumb: isGroup ? 'img/five.png' : context.getThumbnailUrl('avatar', owner.avatar),
            });
        }
        const owners = [
            ...context.characters.map((c) => ({ key: String(c.avatar), name: String(c.name ?? ''), thumb: context.getThumbnailUrl('avatar', c.avatar), date_added: Number(c.date_added) || 0, data_size: Number(c.data_size) || 0 })),
            ...(settings.showGroupChats ? (context.groups ?? []).map((g) => ({ key: String(g.id), name: String(g.name ?? ''), thumb: 'img/five.png' })) : []),
        ];
        chatPanel.setData({ chats, owners, loading: false, failed: false });
    } catch {
        if (load !== chatLoad) return;
        console.warn(`${LOG_PREFIX} The chat list couldn't be loaded.`);
        chatPanel.setData({ loading: false, failed: true });
    }
}

/** Core rebuilds the welcome panel as a new child of #chat each time; mount the chat panel into each one. */
function installChatPanel(chatElement) {
    const mount = () => {
        const panel = chatElement.querySelector(':scope > .welcomePanel');
        if (!panel || panel.contains(chatPanel.root)) return;
        const recent = panel.querySelector('.welcomeRecent');
        if (recent) recent.after(chatPanel.root);
        else panel.append(chatPanel.root);
        panel.classList.add('wco-has-panel');
        markLight();
        void loadChats();
    };
    // Direct children only: the welcome panel is appended straight to #chat, and a subtree
    // observer would run on every streamed token.
    new MutationObserver(mount).observe(chatElement, { childList: true });
    mount();
}

function findCharacterId(avatar) {
    return getContext().characters.findIndex((c) => c.avatar === avatar);
}

async function openListedChat(chat) {
    try {
        if (chat.isGroup) await getContext().openGroupChat(chat.key, chat.file);
        else await openChat({ avatar: chat.key, fileName: chat.file });
    } catch {
        toastr.error(t('That chat couldn\'t be opened.'), MODULE_NAME);
    }
}

async function renameListedChat(chat) {
    if (chat.isGroup) await renameGroupChatPlain(chat.key, chat.file);
    else await renameCharacterChat(chat.key, chat.file);
}

// ---------------------------------------------------------------- chat rename with its memory book (design §9)

const chatFiles = createChatFileWriter({ fetchImpl, getRequestHeaders });
let renaming = false;

/** Whether this character chat is the one open right now. */
function isOpenChat(avatar, file) {
    const context = getContext();
    return !context.groupId && context.characters[context.characterId]?.avatar === avatar && context.getCurrentChatId() === file;
}

/** LTM has no API; its chip is the only visible sign that it's writing a memory for the open chat. */
function ltmIsWriting() {
    const chip = document.getElementById('wlm-chip');
    return Boolean(chip && !chip.classList.contains('wlm-chip-hidden') && /generating|drafting/i.test(chip.textContent ?? ''));
}

/** @param {string} avatar @param {string[]} files */
async function chatFilesExist(avatar, files) {
    const names = new Set((await chatsApi.listChatFiles(avatar)).map((n) => n.replace(/\.jsonl$/, '')));
    return files.map((f) => names.has(f));
}

/** The real I/O for lib/rename.js, for one character's chats. */
function renameIO(avatar) {
    return {
        readLinks: async (file) => (isOpenChat(avatar, file) ? openChatLinks(getContext) : chatFiles.readLinks(avatar, file)),
        renameFile: async (file, newName) => {
            const context = getContext();
            let newFile;
            if (isOpenChat(avatar, file)) {
                await context.renameChat(file, newName); // core renames and reloads the open chat
                newFile = getContext().getCurrentChatId();
                if (!newFile || newFile === file) throw new Error('rename');
            } else {
                const response = await fetchImpl('/api/chats/rename', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ is_group: false, avatar_url: avatar, original_file: `${file}.jsonl`, renamed_file: `${newName}.jsonl` }),
                });
                const body = await response.json().catch(() => null);
                if (!response.ok || !body?.ok) throw new Error('rename');
                newFile = String(body.sanitizedFileName || newName);
                const characterId = findCharacterId(avatar);
                // Move the character's current-chat pointer only if it pointed at this chat (unlike core's welcome rename).
                if (characterId >= 0 && context.characters[characterId].chat === file) await updateRemoteChatName(characterId, newFile);
            }
            const [hasNew, hasOld] = await chatFilesExist(avatar, [newFile, file]);
            if (!hasNew || hasOld) throw new Error('verify');
            return newFile;
        },
        bookExists: async (name) => {
            await getContext().updateWorldInfoList();
            return world_names.includes(name);
        },
        copyBook: async (from, to) => {
            const context = getContext();
            const data = await context.loadWorldInfo(from);
            if (!data) throw new Error('load');
            await context.saveWorldInfo(to, structuredClone(data), true); // a clone: core's cache holds the original
            await context.updateWorldInfoList();
            if (!world_names.includes(to)) throw new Error('verify');
        },
        deleteBook: (name) => deleteWorldInfo(name),
        setChatKeys: async (file, changes) => {
            if (isOpenChat(avatar, file)) {
                if ('main_chat' in changes) throw new Error('open');
                await setOpenChatBook(getContext, changes.world_info ?? null);
            } else {
                await chatFiles.setHeaderKeys(avatar, file, changes);
            }
        },
        renameChildLink: (parentFile, oldName, newName) => chatFiles.renameChildLink(avatar, parentFile, oldName, newName),
        isOpen: (file) => isOpenChat(avatar, file),
        moveLtmState: (oldId, newId) => {
            const ltm = getContext().extensionSettings['Weyland-LTM'];
            if (!ltm || typeof ltm !== 'object') return;
            let moved = false;
            for (const key of ['__chatState', '__drafts']) {
                const map = ltm[key]; // mutated in place: LTM holds a live reference to this object
                if (!map || typeof map !== 'object' || !Object.hasOwn(map, oldId)) continue;
                const old = map[oldId];
                const current = map[newId];
                if (current && typeof current === 'object' && key === '__chatState') {
                    // Renaming the open chat reloads it, and LTM rebuilds this chat's record from the chat file's
                    // copy before we get here. Keep the user's overrides from the old record; the newer cursors win.
                    const oldIsNewer = (Number(old?.coverageAt) || 0) > (Number(current.coverageAt) || 0);
                    map[newId] = oldIsNewer ? { ...current, ...old } : { ...old, ...current };
                } else if (!current) {
                    map[newId] = old;
                }
                delete map[oldId];
                moved = true;
            }
            if (moved) getContext().saveSettingsDebounced();
        },
        bookkeeping: (oldBook, newBook) => {
            // Mirror core's World Info rename: the global selection and character lore lists follow the name.
            if (selected_world_info.includes(oldBook) && !selected_world_info.includes(newBook)) selected_world_info.push(newBook);
            for (const lore of world_info.charLore ?? []) {
                if (Array.isArray(lore.extraBooks) && lore.extraBooks.includes(oldBook)) lore.extraBooks = [...lore.extraBooks.filter((b) => b !== oldBook), newBook];
            }
            getContext().saveSettingsDebounced();
        },
    };
}

/** @returns {Promise<{newName: string, renameBook: boolean}|null>} */
async function askRename(file, description) {
    const context = getContext();
    const content = el('div', { className: 'wco-rename' }, el('div', { text: t('Enter the new name for this chat:') }));
    if (description.ownBook && description.sharing) {
        const note = description.sharing === 1
            ? t('One other chat uses this book, such as a branch or checkpoint. It will be updated to stay connected.')
            : `${description.sharing} ${t('other chats use this book, such as branches or checkpoints. They\'ll be updated to stay connected.')}`;
        content.append(el('div', { className: 'wco-rename-note', text: note }));
    }
    const customInputs = description.ownBook ? [{ id: 'wco_rename_book', label: t('Also rename its memory book'), defaultState: true, type: 'checkbox' }] : null;
    const popup = new context.Popup(content, context.POPUP_TYPE.INPUT, file, { customInputs, okButton: t('Rename') });
    const value = await popup.show();
    if (typeof value !== 'string' || !value.trim() || value.trim() === file) return null;
    return { newName: value.trim(), renameBook: Boolean(popup.inputResults?.get('wco_rename_book')) };
}

function reportRename(report) {
    const book = report.book;
    const notes = [];
    if (book.status === 'renamed') notes.push(`${t('Its memory book is now')} ${book.to}.`);
    if (book.status === 'name-taken') notes.push(`${t('A book named')} ${book.to} ${t('already exists, so the memory book kept its name.')}`);
    if (book.status === 'copy-failed' || book.status === 'rolled-back') notes.push(t('The memory book couldn\'t be renamed; every chat still uses it under its old name.'));
    if (book.status === 'scan-incomplete') notes.push(`${t('Some of this character\'s chats couldn\'t be read, so its memory book kept its name:')} ${book.kept.map((k) => k.file).join(', ')}`);
    if (book.status === 'split') notes.push(`${t('The memory book was only partly moved:')} ${book.kept.map((k) => `${k.file} → ${k.book}`).join('; ')}`);
    if (report.nav.failed.length) notes.push(`${t('Couldn\'t update the branch/checkpoint links in:')} ${report.nav.failed.join(', ')}`);
    if (report.nav.skipped.length) notes.push(`${t('Skipped the open chat:')} ${report.nav.skipped.join(', ')}`);
    const warn = ['split', 'copy-failed', 'rolled-back', 'name-taken', 'scan-incomplete'].includes(book.status) || report.nav.failed.length || report.nav.skipped.length;
    toastr[warn ? 'warning' : 'success'](`${t('Chat renamed to')} ${report.newFile}. ${notes.join(' ')}`.trim(), MODULE_NAME, warn ? { timeOut: 15000 } : undefined);
}

/** One rename for both entry points: the home-screen row and the ☰ item. */
async function renameCharacterChat(avatar, file) {
    if (renaming) return;
    let attempted = false;
    try {
        renaming = true;
        // is_send_press is core's own live flag, the one /continue and /trigger wait on.
        if (isOpenChat(avatar, file) && (is_send_press || ltmIsWriting())) {
            toastr.warning(t('Wait until the reply or the memory being written is finished, then rename.'), MODULE_NAME);
            return;
        }
        const io = renameIO(avatar);
        const links = await io.readLinks(file);
        // Branches are linked only from their own headers, so every chat of the character is read (see lib/rename.js).
        const files = (await chatsApi.listChatFiles(avatar)).map((n) => n.replace(/\.jsonl$/, ''));
        const progress = files.length > 10 ? toastr.info(t('Checking which chats use its memory book…'), MODULE_NAME, { timeOut: 0, extendedTimeOut: 0 }) : null;
        let scan;
        try {
            scan = await collectRelated(file, files, io.readLinks);
        } finally {
            if (progress) toastr.clear(progress);
        }
        const { related, unreadable } = scan;
        const description = describeRename(file, links, related, (name) => world_names.includes(name));
        const answer = await askRename(file, description);
        if (!answer) return;
        attempted = true;
        const report = await renameChatWithBook({ file, newName: answer.newName, renameBook: answer.renameBook, links, related, unreadable, io });
        reportRename(report);
    } catch {
        toastr.error(t('The chat couldn\'t be renamed.'), MODULE_NAME);
    } finally {
        renaming = false;
        if (attempted) await refreshWelcome();
    }
}

/** Group chats keep core's plain rename: memory books cover character chats only. */
async function renameGroupChatPlain(groupId, file) {
    const context = getContext();
    const input = await context.callGenericPopup(t('Enter the new name for this chat:'), context.POPUP_TYPE.INPUT, file);
    if (typeof input !== 'string' || !input.trim() || input.trim() === file) return;
    try {
        if (context.groupId === groupId && context.getCurrentChatId() === file) await context.renameChat(file, input.trim());
        else await renameGroupOrCharacterChat({ groupId, oldFileName: file, newFileName: input.trim(), loader: false });
    } catch {
        toastr.error(t('The chat couldn\'t be renamed.'), MODULE_NAME);
    }
    await refreshWelcome();
}

/** The ☰ menu's "Rename chat" item, next to "Manage chat files" (design §9). */
function installMenuItem() {
    const menu = document.getElementById('options');
    if (!menu) return;
    // No id on purpose: core binds its option switch to '#options [id]'.
    const item = el('a', { className: 'wco-menu-rename displayNone' },
        el('i', { className: 'fa-lg fa-solid fa-pen-to-square', attrs: { 'aria-hidden': 'true' } }), el('span', { text: t('Rename chat') }));
    item.addEventListener('click', () => {
        // Close the menu through its own button so core's visibility flag stays in sync.
        if ($('#options').is(':visible')) $('#options_button').trigger('click');
        const context = getContext();
        const file = context.getCurrentChatId();
        if (!file) return;
        if (context.groupId) {
            if (is_send_press) toastr.warning(t('Wait until the reply is finished, then rename.'), MODULE_NAME);
            else void renameGroupChatPlain(context.groupId, file);
            return;
        }
        void renameCharacterChat(context.characters[context.characterId]?.avatar, file);
    });
    const manage = document.getElementById('option_select_chat');
    if (manage) manage.after(item);
    else menu.querySelector('.options-content')?.append(item);
    const update = () => {
        item.classList.toggle('displayNone', getContext().getCurrentChatId() === undefined);
    };
    const { eventSource, eventTypes } = getContext();
    eventSource.on(eventTypes.CHAT_CHANGED, update);
    update();
}

async function deleteListedChat(chat) {
    const context = getContext();
    const confirmed = await context.callGenericPopup(`${t('Delete this chat?')}\n${chat.file}`, context.POPUP_TYPE.CONFIRM);
    if (!confirmed) return;
    try {
        if (chat.isGroup) {
            await deleteGroupChatByName(chat.key, chat.file);
        } else {
            const characterId = findCharacterId(chat.key);
            if (characterId < 0) return;
            await deleteCharacterChatByName(String(characterId), chat.file);
        }
        toastr.success(t('Chat deleted.'), MODULE_NAME);
    } catch {
        toastr.error(t('The chat couldn\'t be deleted.'), MODULE_NAME);
    }
    await refreshWelcome();
}

// ---------------------------------------------------------------- init

async function init() {
    const context = getContext();
    const chatElement = document.getElementById('chat');
    if (chatElement) {
        installChatPanel(chatElement);
    } else {
        console.warn(`${LOG_PREFIX} #chat was not found, so the chat panel can't be shown.`);
    }

    mountPanel();
    mountSettings();
    installMenuItem();
    markLight();
    new MutationObserver(() => markLight()).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });

    const { eventSource, eventTypes } = context;
    eventSource.on(eventTypes.CHARACTER_PAGE_LOADED, scheduleRefresh);
    eventSource.on(eventTypes.APP_READY, () => {
        markLight();
        scheduleRefresh();
    });
    eventSource.on(eventTypes.SETTINGS_UPDATED, markLight);

    await loadTimelineSources();
    scheduleRefresh();
    if (await refreshDoc()) scheduleRefresh();
}

void init();
