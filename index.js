// Core modules are imported by absolute URL on purpose: core's index.html sets <base href="/">,
// so these are the same module instances core loaded, wherever this extension is installed.
import { deleteCharacterChatByName, is_send_press, renameGroupOrCharacterChat, setActiveCharacter, updateRemoteChatName } from '/script.js';
import { deleteGroupChatByName } from '/scripts/group-chats.js';
import { openWelcomeScreen } from '/scripts/welcome-screen.js';
import { deleteWorldInfo, selected_world_info, world_info, world_names } from '/scripts/world-info.js';

import { autoBookName, hasLtmEntries, isOwnBookName } from './lib/books.js';
import { greetingsOf } from './lib/cards.js';
import { createChatFileWriter } from './lib/chatFileWriter.js';
import { completeOpenRestore, holdRestoredChat, openChatBookState, openChatLinks, setOpenChatBook, setOpenChatSnapshot } from './lib/chatLinks.js';
import { cleanPreview } from './lib/chatList.js';
import { createDataMaidClient } from './lib/dataMaidClient.js';
import { createChatsApi } from './lib/existingChats.js';
import { openRestoredChat } from './lib/openChat.js';
import { applyScan, chainOf, findByFile, getEntry, isMemoryBook, isMemoryUse, ownerOf, setEntry, usersOf } from './lib/registry.js';
import { collectRelated, describeRename, moveBook, renameChatWithBook } from './lib/rename.js';
import { createRestoreQueue, planRestoreBook, restoreSnapshot } from './lib/restore.js';
import { createSessionManager } from './lib/sessionManager.js';
import { hashBook, makeSnapshot, needsRefresh } from './lib/snapshot.js';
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
                chooseBook: chooseRestoreBook,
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
    onRebuildLinks: async () => {
        try {
            if (!await scanAllLinks({ force: true })) {
                toastr.info(t('Already finding memory book links. Try again when it finishes.'), MODULE_NAME);
                return;
            }
            const all = Object.values(links()).flatMap((chats) => Object.values(chats));
            toastr.success(`${t('Memory book links rebuilt:')} ${all.length} ${t(all.length === 1 ? 'chat' : 'chats')}`, MODULE_NAME);
        } catch {
            toastr.error(t('The memory book links couldn\'t be rebuilt.'), MODULE_NAME);
        }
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

const chatFiles = createChatFileWriter({
    fetchImpl,
    getRequestHeaders,
    // Core's integrity id doesn't catch concurrent edits: never write a chat that is open now.
    beforeSave: (avatar, file) => {
        if (isOpenChat(avatar, file)) throw Object.assign(new Error('The chat was opened meanwhile.'), { reason: 'open' });
    },
});
/** What each book copy contained when it was taken, to check before the old book is deleted. */
const copyHashes = new Map();

/** Book names are file names: on Windows and macOS a name differing only in case is the same file. */
function bookNameTaken(name) {
    const lower = name.toLowerCase();
    return world_names.some((n) => n.toLowerCase() === lower);
}

/**
 * Points the open chat at a book (or none) and confirms the change reached the file; core's metadata
 * save swallows failures. If it didn't, the chat goes back to its previous book and this throws.
 */
async function setOpenBookConfirmed(avatar, file, book) {
    const previous = openChatLinks(getContext).worldInfo;
    await setOpenChatBook(getContext, book);
    let saved = false;
    try {
        saved = (await chatFiles.readLinks(avatar, file)).worldInfo === book;
    } catch { /* unknown counts as failed */ }
    if (saved) return;
    try {
        await setOpenChatBook(getContext, previous);
    } catch { /* still back in memory */ }
    throw new Error('The chat\'s memory book change could not be confirmed.');
}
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
            return bookNameTaken(name);
        },
        copyBook: async (from, to) => {
            const context = getContext();
            const data = await context.loadWorldInfo(from);
            if (!data) throw new Error('load');
            const copy = structuredClone(data); // a clone: core's cache holds the original
            copyHashes.set(`${from}\u0000${to}`, hashBook(copy));
            await context.saveWorldInfo(to, copy, true);
            await context.updateWorldInfoList();
            if (!world_names.includes(to)) throw new Error('verify');
        },
        verifyCopy: async (from, to) => {
            // LTM resolves its book when it saves: a memory saved after the copy went into the old book.
            const key = `${from}\u0000${to}`;
            const copied = copyHashes.get(key);
            copyHashes.delete(key);
            const context = getContext();
            const old = await context.loadWorldInfo(from);
            if (!old || copied === undefined) return false;
            if (hashBook(old) === copied) return true;
            const target = await context.loadWorldInfo(to);
            if (target && hashBook(target) === copied) {
                await context.saveWorldInfo(to, structuredClone(old), true); // nothing new in the copy: take the newer old book
                return true;
            }
            return false; // both changed: keep both rather than lose a memory
        },
        deleteBook: (name) => deleteWorldInfo(name),
        setChatKeys: async (file, changes) => {
            if (isOpenChat(avatar, file)) {
                if ('main_chat' in changes) throw new Error('open');
                await setOpenBookConfirmed(avatar, file, changes.world_info ?? null);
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
        bookkeeping: (oldBook, newBook, chats = [], { oldKept = false } = {}) => {
            // Mirror core's World Info rename: the global selection and character lore lists follow the name
            // (keeping the old one too when it stays).
            if (selected_world_info.includes(oldBook) && !selected_world_info.includes(newBook)) selected_world_info.push(newBook);
            for (const lore of world_info.charLore ?? []) {
                if (Array.isArray(lore.extraBooks) && lore.extraBooks.includes(oldBook) && !lore.extraBooks.includes(newBook)) {
                    lore.extraBooks = oldKept ? [...lore.extraBooks, newBook] : [...lore.extraBooks.filter((b) => b !== oldBook), newBook];
                }
            }
            recordMove(oldBook, newBook, avatar, chats); // before the old book is deleted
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
    if (book.status === 'old-kept') notes.push(`${t('Its memory book is now')} ${book.to}, ${t('but new memories reached the old book during the move, so')} ${book.from} ${t('was kept too. Check both before deleting the old one.')}`);
    if (book.status === 'scan-incomplete') notes.push(`${t('Some of this character\'s chats couldn\'t be read, so its memory book kept its name:')} ${book.kept.map((k) => k.file).join(', ')}`);
    if (book.status === 'split') notes.push(`${t('The memory book was only partly moved:')} ${book.kept.map((k) => `${k.file} → ${k.book}`).join('; ')}`);
    if (report.nav.failed.length) notes.push(`${t('Couldn\'t update the branch/checkpoint links in:')} ${report.nav.failed.join(', ')}`);
    if (report.nav.skipped.length) notes.push(`${t('Skipped the open chat:')} ${report.nav.skipped.join(', ')}`);
    const warn = ['split', 'copy-failed', 'rolled-back', 'name-taken', 'scan-incomplete', 'old-kept'].includes(book.status) || report.nav.failed.length || report.nav.skipped.length;
    toastr[warn ? 'warning' : 'success'](`${t('Chat renamed to')} ${report.newFile}. ${notes.join(' ')}`.trim(), MODULE_NAME, warn ? { timeOut: 15000 } : undefined);
}

/** One rename for both entry points: the home-screen row and the ☰ item. */
async function renameCharacterChat(avatar, file) {
    if (renaming) return;
    let attempted = false;
    try {
        renaming = true;
        if (editorBusy) {
            toastr.info(t('A memory book is being changed. Try again in a moment.'), MODULE_NAME);
            return;
        }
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
        // The files changed under the links cache: re-read this character's chats in the background.
        void rescanCharacter(avatar).then(() => reconcileOpenChat({ dialogs: false })).catch(() => {});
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
    if (chat.isGroup) {
        const confirmed = await context.callGenericPopup(`${t('Delete this chat?')}\n${chat.file}`, context.POPUP_TYPE.CONFIRM);
        if (!confirmed) return;
        try {
            await deleteGroupChatByName(chat.key, chat.file);
            toastr.success(t('Chat deleted.'), MODULE_NAME);
        } catch {
            toastr.error(t('The chat couldn\'t be deleted.'), MODULE_NAME);
        }
        await refreshWelcome();
        return;
    }
    const characterId = findCharacterId(chat.key);
    if (characterId < 0) return;
    if (renaming || editorBusy) {
        toastr.info(t('A memory book is being changed. Try again in a moment.'), MODULE_NAME);
        return;
    }
    // The book and everyone who uses it, read from the files rather than the cache (design §12).
    let offer = null;
    try {
        await rescanCharacter(chat.key);
        const entry = getEntry(links(), chat.key, chat.file);
        if (entry?.memory && world_names.includes(entry.book) && !bookUsedOutsideChats(entry.book)) {
            const { users, unreadable } = await bookUsers(entry.book, [chat.key]);
            if (!unreadable.length) {
                const others = users.filter((u) => u.avatar !== chat.key || u.file !== chat.file).map((u) => ({ avatar: u.avatar, file: u.file }));
                offer = { book: entry.book, others, byDefault: !others.length && isOwnBookName(chat.file, entry.book) && Boolean(settings.linksScan?.completedAt) };
            }
        }
    } catch { /* no book offer: the chat is still deletable */ }
    if (isOpenChat(chat.key, chat.file)) {
        toastr.info(t('That chat was opened meanwhile. Delete it from Manage chat files instead.'), MODULE_NAME);
        return;
    }

    const content = el('div', { className: 'wco-dialog' }, el('div', { text: `${t('Delete this chat?')} ${chat.file}` }));
    if (offer?.others.length) {
        content.append(el('div', { className: 'wco-rename-note', text: `${offer.others.length} ${t(offer.others.length === 1 ? 'other chat uses its memory book and would lose it.' : 'other chats use its memory book and would lose it.')}` }));
    }
    const customInputs = offer ? [{ id: 'wco_delete_book', label: t('Also delete its memory book'), defaultState: offer.byDefault, type: 'checkbox' }] : null;
    const popup = new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', { customInputs, okButton: t('Delete') });
    if (!await popup.show()) return;
    const alsoBook = Boolean(offer && popup.inputResults?.get('wco_delete_book'));
    try {
        try {
            suppressedDeletes.add(chat.file); // our own dialog already asked about the book
            await deleteCharacterChatByName(String(characterId), chat.file);
        } finally {
            suppressedDeletes.delete(chat.file);
        }
        // Core's delete returns quietly on failure: only a chat that is really gone lets its book go.
        if (!await chatGone(chat.key, chat.file)) throw new Error('not deleted');
        setEntry(links(), chat.key, chat.file, null);
        context.saveSettingsDebounced();
        if (alsoBook) {
            if (await deleteMemoryBook(offer.book, offer.others)) toastr.success(t('Chat and memory book deleted.'), MODULE_NAME);
        } else {
            toastr.success(t('Chat deleted.'), MODULE_NAME);
        }
    } catch {
        toastr.error(t('The chat couldn\'t be deleted.'), MODULE_NAME);
    }
    updateLinksStatus();
    await refreshWelcome();
}

// ---------------------------------------------------------------- memory books: links, snapshots, restores, deletes (design §10–§13)

const openingChats = new Set();
const restoringChats = new Set();
const suppressedDeletes = new Set();
let scanningLinks = false;
let pendingDeletes = [];
let deleteTimer = null;
let offeringDeletes = false;
let snapshotTimer = null;
let editorBusy = false;
let editorPassThrough = false;
const MOVES_KEPT = 200;
/** Bumped when the links cache's shape changes: the next start rebuilds it in the background. */
const LINKS_VERSION = 2;

/** The chat–book links cache (design §10); the chat files stay the source of truth. */
function links() {
    if (!settings.links || typeof settings.links !== 'object') settings.links = {};
    return settings.links;
}

function updateLinksStatus() {
    const memory = Object.values(links()).flatMap((chats) => Object.values(chats)).filter((e) => e.memory);
    settingsPanel.updateLinks({ chats: memory.length, books: new Set(memory.map((e) => e.book)).size, complete: Boolean(settings.linksScan?.completedAt) });
}

/**
 * Books we moved: old name → { to, chats }. A device that still had one of those chats open writes the old
 * name back on its next save; opening that chat then follows the move instead of reporting the book
 * missing. Only the chats that were moved follow, so a later chat that reuses the old name never picks up
 * another chat's book. Restores of old backups use it too ("the registry knows its rename", design §11).
 */
function recordMove(from, to, avatar, files) {
    if (!settings.movedBooks || typeof settings.movedBooks !== 'object') settings.movedBooks = {};
    delete settings.movedBooks[from];
    settings.movedBooks[from] = { to, chats: files.map((f) => `${avatar}/${f}`) };
    const keys = Object.keys(settings.movedBooks);
    for (const key of keys.slice(0, Math.max(0, keys.length - MOVES_KEPT))) delete settings.movedBooks[key];
    getContext().saveSettingsDebounced();
}

/**
 * Where a moved book lives now, if it still exists.
 * @param {string} name
 * @param {string|null} chatKey "avatar/file": follow only moves that took this chat along; null: any
 */
function followMoves(name, chatKey) {
    const moves = settings.movedBooks ?? {};
    const seen = new Set([name]);
    let current = name;
    for (;;) {
        const move = moves[current];
        if (!move || typeof move !== 'object' || typeof move.to !== 'string' || seen.has(move.to)) break;
        if (chatKey !== null && !(Array.isArray(move.chats) && move.chats.includes(chatKey))) break;
        current = move.to;
        seen.add(current);
    }
    return current !== name && world_names.includes(current) ? current : null;
}

/** Books also used outside chats (selected globally, a character's book or lore) are never offered for deletion. */
function bookUsedOutsideChats(book) {
    if (selected_world_info.includes(book)) return true;
    if ((world_info.charLore ?? []).some((lore) => Array.isArray(lore.extraBooks) && lore.extraBooks.includes(book))) return true;
    return getContext().characters.some((c) => c?.data?.extensions?.world === book);
}

async function chatGone(avatar, file) {
    const names = (await chatsApi.listChatFiles(avatar)).map((n) => n.replace(/\.jsonl$/, ''));
    return !names.includes(file);
}

/** The open character chat, or null (group chats are out of scope). */
function currentCharacterChat() {
    const context = getContext();
    if (context.groupId || context.characterId === undefined) return null;
    const avatar = context.characters[context.characterId]?.avatar;
    const file = context.getCurrentChatId();
    return avatar && file ? { avatar, file } : null;
}

function stillOpen(open) {
    const now = currentCharacterChat();
    return Boolean(now && now.avatar === open.avatar && now.file === open.file);
}

/** Still the same chat, still on the same book (re-checked after every await). */
function stillOn(open, book) {
    return stillOpen(open) && openChatLinks(getContext).worldInfo === book;
}

async function bookHasLtm(name) {
    if (!world_names.includes(name)) return false;
    try {
        return hasLtmEntries(await getContext().loadWorldInfo(name));
    } catch {
        return false;
    }
}

/** Re-reads one character's chats and refreshes its links. Chats that couldn't be read keep their entry. */
async function rescanCharacter(avatar) {
    const files = (await chatsApi.listChatFiles(avatar)).map((n) => n.replace(/\.jsonl$/, ''));
    const { related, unreadable } = await collectRelated('\u0000', files, (f) => chatFiles.readLinks(avatar, f));
    await getContext().updateWorldInfoList();
    const ltm = new Map();
    for (const book of new Set(related.map((c) => c.links.worldInfo).filter(Boolean))) ltm.set(book, await bookHasLtm(book));
    const previous = { ...(links()[avatar] ?? {}) };
    let changed = applyScan(links(), avatar, related, (book) => ltm.get(book) ?? false);
    for (const file of unreadable) if (previous[file]) changed = setEntry(links(), avatar, file, previous[file]) || changed;
    if (changed) getContext().saveSettingsDebounced();
    return { related, unreadable };
}

/**
 * Everyone using a book, freshly read: the characters the cache names plus any given.
 * @returns {Promise<{users: ReturnType<typeof usersOf>, unreadable: {avatar: string, file: string}[]}>}
 */
async function bookUsers(book, alsoAvatars = []) {
    const avatars = new Set([...usersOf(links(), book).map((u) => u.avatar), ...alsoAvatars]);
    const unreadable = [];
    for (const avatar of avatars) {
        if (findCharacterId(avatar) < 0) {
            delete links()[avatar];
            continue;
        }
        const scan = await rescanCharacter(avatar);
        unreadable.push(...scan.unreadable.map((file) => ({ avatar, file })));
    }
    return { users: usersOf(links(), book), unreadable };
}

/**
 * Finds every character chat's book once, in the background, resumably (design §10). There is no
 * metadata-only listing in core, so each chat file is read; only its link fields are kept.
 * @returns {Promise<boolean>} false if a scan was already running
 */
async function scanAllLinks({ force = false } = {}) {
    if (scanningLinks) return false;
    let progress = null;
    try {
        scanningLinks = true;
        const stale = !settings.linksScan || typeof settings.linksScan !== 'object' || settings.linksScan.version !== LINKS_VERSION;
        if (force || stale) {
            // Rescan every character, keeping what's known meanwhile so nothing is unprotected until it's
            // reached. Entries from before the memory flag were all memory books.
            for (const chats of Object.values(links())) for (const entry of Object.values(chats ?? {})) if (entry && !('memory' in entry)) entry.memory = true;
            settings.linksScan = { done: [], completedAt: 0, version: LINKS_VERSION };
        }
        if (settings.linksScan.completedAt) return true;
        const response = await fetchImpl('/api/chats/recent', { method: 'POST', headers: getRequestHeaders(), body: '{}' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const items = await response.json();
        const avatars = [...new Set((Array.isArray(items) ? items : []).filter((i) => i?.avatar && !i.group).map((i) => i.avatar))]
            .filter((avatar) => findCharacterId(avatar) >= 0);
        const todo = avatars.filter((avatar) => !settings.linksScan.done.includes(avatar));
        if (force || todo.length > 5) progress = toastr.info(t('Finding which chats use memory books…'), MODULE_NAME, { timeOut: 0, extendedTimeOut: 0 });
        let incomplete = 0;
        for (const avatar of todo) {
            try {
                const { unreadable } = await rescanCharacter(avatar);
                if (unreadable.length) incomplete++; // tried again next start
                else settings.linksScan.done.push(avatar);
            } catch {
                incomplete++;
            }
            getContext().saveSettingsDebounced();
        }
        for (const avatar of Object.keys(links())) if (!avatars.includes(avatar)) delete links()[avatar];
        if (!incomplete) settings.linksScan.completedAt = Date.now();
        getContext().saveSettingsDebounced();
        return true;
    } finally {
        scanningLinks = false;
        if (progress) toastr.clear(progress);
        updateLinksStatus();
    }
}

/**
 * On every chat open: complete a pending restore, follow a moved book, catch a missing memory book,
 * refresh the link and the snapshot (design §10, §11, §13).
 */
async function reconcileOpenChat({ dialogs = true } = {}) {
    const open = currentCharacterChat();
    if (!open) return;
    const key = `${open.avatar}/${open.file}`;
    if (openingChats.has(key)) return;
    try {
        openingChats.add(key);
        const context = getContext();
        const { snapshot, restore } = openChatBookState(getContext);
        if (restore) {
            holdRestoredChat(getContext); // before any await: never on the original book meanwhile
            if (dialogs) await completeRestore(open, restore, snapshot);
            return;
        }
        const chatLinks = openChatLinks(getContext);
        const book = chatLinks.worldInfo;
        let changed = false;
        if (!book) {
            changed = setEntry(links(), open.avatar, open.file, null);
        } else {
            await context.updateWorldInfoList();
            if (!stillOn(open, book)) return;
            const entry = getEntry(links(), open.avatar, open.file);
            const managed = Boolean(entry?.book === book && entry.managed) || isOwnBookName(open.file, book);
            const chain = chainOf(links(), open.avatar, open.file, chatLinks.mainChat);
            const snapshotName = snapshot?.name ?? null;
            if (!world_names.includes(book)) {
                if (!isMemoryBook({ file: open.file, worldInfo: book, chain, managed, snapshotName })) return;
                const moved = followMoves(book, `${open.avatar}/${open.file}`);
                if (moved) {
                    await setOpenChatBook(getContext, moved); // a stale save brought back the old name
                    const movedData = await context.loadWorldInfo(moved);
                    if (movedData && stillOn(open, moved)) setOpenChatSnapshot(getContext, makeSnapshot(moved, movedData, Date.now()));
                    setEntry(links(), open.avatar, open.file, { book: moved, parent: chatLinks.mainChat, managed: isOwnBookName(open.file, moved) });
                    context.saveSettingsDebounced();
                    toastr.info(`${t('This chat\'s memory book was renamed; it now uses')} ${moved}.`, MODULE_NAME);
                    return;
                }
                if (dialogs) await missingBookDialog(open, book, snapshot);
                return;
            }
            const data = await context.loadWorldInfo(book);
            if (!stillOn(open, book)) return;
            const memory = isMemoryBook({ file: open.file, worldInfo: book, chain, managed, ltm: hasLtmEntries(data), snapshotName });
            changed = setEntry(links(), open.avatar, open.file, { book, parent: chatLinks.mainChat, managed, memory });
            if (memory && needsRefresh(snapshot, book, data)) setOpenChatSnapshot(getContext, makeSnapshot(book, data, Date.now()));
        }
        if (changed) {
            context.saveSettingsDebounced();
            updateLinksStatus();
        }
    } catch {
        console.warn(`${LOG_PREFIX} Couldn't check the open chat's memory book.`);
    } finally {
        openingChats.delete(key);
    }
}

/** Keeps the open chat's snapshot current while its memory book is edited (in memory; design §11). */
function onWorldInfoUpdated(name, data) {
    const open = currentCharacterChat();
    const entry = open ? getEntry(links(), open.avatar, open.file) : null;
    if (!entry?.memory || entry.book !== name) return;
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(() => {
        if (!stillOn(open, name)) return;
        const { snapshot } = openChatBookState(getContext);
        if (needsRefresh(snapshot, name, data)) setOpenChatSnapshot(getContext, makeSnapshot(name, data, Date.now()));
    }, 1500);
}

/** A free book name: the automatic one, or with a number if a book already has it. */
function freeBookName(base) {
    if (!bookNameTaken(base)) return base;
    for (let n = 2; n < 100; n++) {
        const suffix = `_${n}`;
        const name = base.substring(0, 64 - suffix.length) + suffix;
        if (!bookNameTaken(name)) return name;
    }
    throw new Error('No free book name');
}

/** A restored chat's first open: its own copy of the book from the header's copy, or none (design §11). */
async function completeRestore(open, mark, snapshot) {
    const key = `${open.avatar}/${open.file}`;
    if (restoringChats.has(key)) return;
    try {
        restoringChats.add(key);
        const context = getContext();
        await context.updateWorldInfoList();
        let data = mark.book === 'copy' && snapshot?.data && typeof snapshot.data === 'object' ? snapshot.data : null;
        // Marks from an earlier build of this branch name the source book instead of carrying a copy.
        if (!data && mark.book === 'copy-current' && typeof mark.source === 'string' && world_names.includes(mark.source)) data = await context.loadWorldInfo(mark.source);
        let book = null;
        let newSnapshot = null;
        if (data) {
            book = freeBookName(autoBookName(open.file));
            await context.saveWorldInfo(book, structuredClone(data), true);
            await context.updateWorldInfoList();
            if (!world_names.includes(book)) throw new Error('The book copy was not saved');
            newSnapshot = makeSnapshot(book, data, Date.now());
        }
        if (!stillOpen(open)) {
            if (book) await deleteWorldInfo(book); // finished on the next open instead
            return;
        }
        await completeOpenRestore(getContext, { book, snapshot: newSnapshot });
        const parent = openChatLinks(getContext).mainChat;
        setEntry(links(), open.avatar, open.file, book ? { book, parent, managed: true, memory: true } : null);
        context.saveSettingsDebounced();
        updateLinksStatus();
        if (book) toastr.success(`${t('This restored chat has its own memory book now:')} ${book}`, MODULE_NAME);
        else if (mark.book === 'none') toastr.info(t('This chat was restored without its memory book.'), MODULE_NAME);
        else toastr.warning(t('The restored chat carried no copy of its memory book, so it continues without one.'), MODULE_NAME);
    } catch {
        toastr.error(t('The restored chat\'s memory book couldn\'t be set up. It will be tried again next time the chat opens.'), MODULE_NAME);
    } finally {
        restoringChats.delete(key);
    }
}

/** What a restore does with the backup's memory book (design §11); asks only for old backups. */
async function chooseRestoreBook(info) {
    const context = getContext();
    await context.updateWorldInfoList();
    let current = info.worldInfo;
    if (current && !world_names.includes(current)) current = followMoves(current, null) ?? current;
    const memory = Boolean(info.worldInfo && (info.worldInfo.startsWith('Chat_Book_') || isMemoryUse(links(), current) || await bookHasLtm(current)));
    const plan = planRestoreBook({ worldInfo: current, snapshot: info.snapshot }, { bookExists: (name) => world_names.includes(name), isMemoryBook: () => memory });
    if (!plan.ask) return plan.book ? { book: plan.book } : null;
    const result = await new context.Popup(
        `${t('This backup is older than memory book copies. Its memory book still exists:')} ${current}. ${t('A copy may hold memories from after this backup. Give the restored chat a copy?')}`,
        context.POPUP_TYPE.TEXT, '', { okButton: t('Attach a copy'), cancelButton: t('Cancel'), customButtons: [{ text: t('No memories'), result: 2 }] }).show();
    if (result === 2) return { book: 'none' };
    if (result !== 1) return { cancel: true }; // Escape or Cancel: don't restore, rather than decide for the player
    // The copy is taken now and carried in the uploaded header, like a snapshot.
    const data = await context.loadWorldInfo(current);
    if (!data) return { book: 'none' };
    return { book: 'copy', snapshot: makeSnapshot(current, data, Date.now()) };
}

/** The open chat names a memory book that no longer exists (design §13). */
async function missingBookDialog(open, book, snapshot) {
    const context = getContext();
    const hasCopy = Boolean(snapshot?.data && typeof snapshot.data === 'object');
    const content = el('div', { className: 'wco-dialog' },
        el('h3', { text: t('This chat\'s memory book is missing.') }),
        el('div', { text: `${t('Book:')} ${book}` }),
        el('div', { text: hasCopy
            ? `${t('The chat carries a copy of it, saved')} ${new Date(snapshot.savedAt).toLocaleString()}.`
            : t('The chat carries no copy of it, so it can\'t be restored from here.') }));
    const customButtons = [
        ...(hasCopy ? [{ text: t('Restore it'), result: 2 }] : []),
        { text: t('Choose a book…'), result: 3 },
        { text: t('Continue without a book'), result: 4 },
    ];
    const result = await new context.Popup(content, context.POPUP_TYPE.TEXT, '', { okButton: t('Decide later'), customButtons }).show();
    // Dismissing isn't a choice: it asks again next open. Anything that changed meanwhile wins too.
    if (![2, 3, 4].includes(Number(result)) || !stillOn(open, book)) return;
    try {
        await context.updateWorldInfoList();
        if (world_names.includes(book) || !stillOn(open, book)) return; // it came back, or the chat changed, meanwhile
        if (result === 2 && hasCopy) {
            await context.saveWorldInfo(book, structuredClone(snapshot.data), true);
            await context.updateWorldInfoList();
            if (!world_names.includes(book)) throw new Error('not saved');
            setEntry(links(), open.avatar, open.file, { book, parent: openChatLinks(getContext).mainChat, managed: isOwnBookName(open.file, book), memory: true });
            toastr.success(`${t('Memory book restored:')} ${book}`, MODULE_NAME);
        } else if (result === 3) {
            const chosen = await chooseBookDialog();
            if (!chosen || !stillOn(open, book)) return;
            const data = await context.loadWorldInfo(chosen);
            if (!stillOn(open, book)) return;
            setOpenChatSnapshot(getContext, makeSnapshot(chosen, data, Date.now()));
            await setOpenChatBook(getContext, chosen);
            // The player's own pick, maybe a shared world book: never managed, so never renamed with the chat.
            setEntry(links(), open.avatar, open.file, { book: chosen, parent: openChatLinks(getContext).mainChat, managed: false, memory: true });
            toastr.success(`${t('Attached')} ${chosen}.`, MODULE_NAME);
        } else if (result === 4) {
            await setOpenChatBook(getContext, null);
            setEntry(links(), open.avatar, open.file, null);
            toastr.info(t('This chat continues without a memory book.'), MODULE_NAME);
        }
        context.saveSettingsDebounced();
        updateLinksStatus();
    } catch {
        toastr.error(t('That didn\'t work. The dialog will ask again next time the chat opens.'), MODULE_NAME);
    }
}

async function chooseBookDialog() {
    const context = getContext();
    await context.updateWorldInfoList();
    const select = /** @type {HTMLSelectElement} */ (el('select', { className: 'text_pole' }));
    for (const name of [...world_names].sort((a, b) => a.localeCompare(b))) select.append(el('option', { text: name, attrs: { value: name } }));
    const content = el('div', { className: 'wco-dialog' }, el('div', { text: t('Attach which book to this chat?') }), select);
    const ok = await new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', { okButton: t('Attach') }).show();
    return ok && select.value ? select.value : null;
}

/** Removes a chat's link to a book, only if it still names that book. A pending restore is left alone. */
async function detachChat(avatar, file, book) {
    if (isOpenChat(avatar, file)) {
        if (openChatBookState(getContext).restore) return;
        if (openChatLinks(getContext).worldInfo === book) await setOpenBookConfirmed(avatar, file, null);
    } else {
        let current = null;
        try {
            current = await chatFiles.readLinks(avatar, file);
        } catch (error) {
            if (error?.reason !== 'empty' && !await chatGone(avatar, file)) throw error;
            // empty or gone: nothing to detach
        }
        if (current?.restoring) return;
        if (current?.worldInfo === book) await chatFiles.setHeaderKeys(avatar, file, { world_info: undefined });
    }
    if (getEntry(links(), avatar, file)?.book === book) setEntry(links(), avatar, file, null);
}

/**
 * Detaches every listed chat, then deletes the book. Keeps the book if any chat couldn't be detached or
 * the cache still knows a user that wasn't listed.
 */
async function deleteMemoryBook(book, users) {
    const failed = [];
    for (const user of users) {
        try {
            await detachChat(user.avatar, user.file, book);
        } catch {
            failed.push(user.file);
        }
    }
    failed.push(...usersOf(links(), book).map((u) => u.file).filter((f) => !failed.includes(f)));
    if (failed.length) {
        toastr.warning(`${t('The memory book was kept, because these chats still use it:')} ${failed.join(', ')}`, MODULE_NAME, { timeOut: 15000 });
        getContext().saveSettingsDebounced();
        updateLinksStatus();
        return false;
    }
    // Mirror core's editor delete: character lore lists drop the book too.
    if (Array.isArray(world_info.charLore)) {
        for (const lore of world_info.charLore) if (Array.isArray(lore.extraBooks)) lore.extraBooks = lore.extraBooks.filter((b) => b !== book);
        world_info.charLore = world_info.charLore.filter((lore) => !Array.isArray(lore.extraBooks) || lore.extraBooks.length);
    }
    const deleted = await deleteWorldInfo(book);
    getContext().saveSettingsDebounced();
    updateLinksStatus();
    if (!deleted) toastr.warning(`${t('The memory book couldn\'t be deleted:')} ${book}`, MODULE_NAME);
    return deleted;
}

/** Core deleted a chat (Manage chat files, /delchat, deleting a character): offer its memory book (design §12). */
function onChatDeleted(name) {
    if (suppressedDeletes.has(name)) return;
    const found = findByFile(links(), name);
    if (!found.length) return;
    pendingDeletes.push(...found);
    clearTimeout(deleteTimer);
    deleteTimer = setTimeout(() => void offerBookDeletes(), 600); // a character deletion emits one event per chat
}

async function offerBookDeletes() {
    if (offeringDeletes) {
        clearTimeout(deleteTimer);
        deleteTimer = setTimeout(() => void offerBookDeletes(), 600);
        return;
    }
    const batch = pendingDeletes.splice(0);
    if (!batch.length) return;
    try {
        offeringDeletes = true;
        const context = getContext();
        const gone = [];
        for (const avatar of new Set(batch.map((b) => b.avatar))) {
            const present = new Set((await chatsApi.listChatFiles(avatar).catch(() => [])).map((n) => n.replace(/\.jsonl$/, '')));
            for (const item of batch.filter((b) => b.avatar === avatar)) if (!present.has(item.file)) gone.push(item);
        }
        for (const item of gone) setEntry(links(), item.avatar, item.file, null);
        context.saveSettingsDebounced();
        await context.updateWorldInfoList();
        /** @type {Map<string, string[]>} */
        const books = new Map();
        for (const item of gone) {
            const book = item.entry.book;
            if (item.entry.memory && world_names.includes(book) && !bookUsedOutsideChats(book)) books.set(book, [...(books.get(book) ?? []), item.file]);
        }
        if (!books.size) return;
        const entries = [];
        for (const [book, chats] of books) {
            const { users, unreadable } = await bookUsers(book, gone.map((g) => g.avatar).filter((a) => findCharacterId(a) >= 0));
            if (!unreadable.length) entries.push({ book, chats, users, id: `wco_book_${entries.length}` });
        }
        if (!entries.length) return;
        const content = el('div', { className: 'wco-dialog' }, el('div', {
            text: entries.length === 1 ? t('The deleted chat had a memory book. Delete it too?') : t('The deleted chats had memory books. Delete them too?'),
        }));
        const customInputs = entries.map((e) => ({
            id: e.id,
            type: 'checkbox',
            defaultState: !e.users.length && e.chats.some((c) => isOwnBookName(c, e.book)) && Boolean(settings.linksScan?.completedAt),
            label: `${e.book} (${e.chats.join(', ')})${e.users.length ? ` · ${e.users.length} ${t(e.users.length === 1 ? 'other chat uses it and would lose it' : 'other chats use it and would lose it')}` : ''}`,
        }));
        const popup = new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', { customInputs, okButton: t('Delete selected'), cancelButton: t('Keep them') });
        if (!await popup.show()) return;
        for (const e of entries) {
            if (popup.inputResults?.get(e.id)) await deleteMemoryBook(e.book, e.users.map((u) => ({ avatar: u.avatar, file: u.file })));
        }
    } catch {
        toastr.error(t('Couldn\'t check the deleted chat\'s memory book.'), MODULE_NAME);
    } finally {
        offeringDeletes = false;
        updateLinksStatus();
        if (!currentCharacterChat()) await refreshWelcome();
    }
}

/** The book open in core's World Info editor. */
function editorBook() {
    const option = /** @type {HTMLSelectElement|null} */ (document.getElementById('world_editor_select'))?.selectedOptions?.[0];
    if (!option || option.value === '') return null;
    return world_names[Number(option.value)] ?? option.textContent?.trim() ?? null;
}

/** Re-runs core's own button handler for a book we don't handle after all. */
function passToCore(button) {
    try {
        editorPassThrough = true;
        $(button).trigger('click');
    } finally {
        editorPassThrough = false;
    }
}

/** Core's World Info editor: Delete and Rename on a memory book come here first (design §12). */
function installEditorIntercepts() {
    document.addEventListener('click', (event) => {
        if (editorPassThrough) return;
        const button = event.target instanceof Element ? event.target.closest('#world_popup_delete, #world_popup_name_button') : null;
        if (!button) return;
        const book = editorBook();
        if (!book || !isMemoryUse(links(), book)) return; // not a memory book: core's button, untouched
        event.preventDefault();
        event.stopImmediatePropagation();
        if (button.id === 'world_popup_delete') void editorDeleteBook(book, button);
        else void editorRenameBook(book, button);
    }, true);
}

async function editorDeleteBook(book, button) {
    if (editorBusy) return;
    try {
        editorBusy = true;
        if (renaming) {
            toastr.info(t('A chat is being renamed. Try again in a moment.'), MODULE_NAME);
            return;
        }
        const context = getContext();
        const { users, unreadable } = await bookUsers(book);
        if (unreadable.length) {
            toastr.warning(`${t('Some chats couldn\'t be read, so the memory book was left alone:')} ${unreadable.map((u) => u.file).join(', ')}`, MODULE_NAME);
            return;
        }
        if (!users.some((u) => u.entry.memory)) {
            passToCore(button);
            return;
        }
        const owner = ownerOf(links(), book);
        const others = users.filter((u) => u.avatar !== owner.avatar || u.file !== owner.file);
        const content = el('div', { className: 'wco-dialog' },
            el('div', { text: `${t('This book holds the memories of')} ${owner.file}${others.length ? ` ${t('and')} ${others.length} ${t(others.length === 1 ? 'other chat' : 'other chats')}` : ''}.` }));
        const result = await new context.Popup(content, context.POPUP_TYPE.TEXT, '', {
            okButton: t('Cancel'),
            customButtons: [{ text: t('Delete the chat and the book'), result: 2 }, { text: t('Delete only the book'), result: 3 }],
        }).show();
        if (result === 2) {
            try {
                suppressedDeletes.add(owner.file);
                if (isOpenChat(owner.avatar, owner.file)) await context.executeSlashCommandsWithOptions('/delchat');
                else await deleteCharacterChatByName(String(findCharacterId(owner.avatar)), owner.file);
            } finally {
                suppressedDeletes.delete(owner.file);
            }
            // Core's delete paths return quietly on failure (and /delchat times out): check before the book goes.
            if (!await chatGone(owner.avatar, owner.file)) {
                toastr.error(t('The chat couldn\'t be deleted, so its memory book was kept.'), MODULE_NAME);
                return;
            }
            setEntry(links(), owner.avatar, owner.file, null);
            if (await deleteMemoryBook(book, others.map((u) => ({ avatar: u.avatar, file: u.file })))) toastr.success(t('Chat and memory book deleted.'), MODULE_NAME);
        } else if (result === 3) {
            if (await deleteMemoryBook(book, users.map((u) => ({ avatar: u.avatar, file: u.file })))) toastr.success(t('Memory book deleted; its chats continue without it.'), MODULE_NAME);
        }
    } catch {
        toastr.error(t('The memory book couldn\'t be deleted.'), MODULE_NAME);
    } finally {
        editorBusy = false;
        if (!currentCharacterChat()) await refreshWelcome();
    }
}

async function editorRenameBook(book, button) {
    if (editorBusy) return;
    try {
        editorBusy = true;
        if (renaming) {
            toastr.info(t('A chat is being renamed. Try again in a moment.'), MODULE_NAME);
            return;
        }
        const context = getContext();
        const { users, unreadable } = await bookUsers(book);
        if (unreadable.length) {
            toastr.warning(`${t('Some chats couldn\'t be read, so the memory book was left alone:')} ${unreadable.map((u) => u.file).join(', ')}`, MODULE_NAME);
            return;
        }
        if (!users.some((u) => u.entry.memory)) {
            passToCore(button);
            return;
        }
        const avatars = [...new Set(users.map((u) => u.avatar))];
        if (avatars.length > 1) {
            toastr.warning(t('Chats of more than one character use this book, so it can\'t be renamed here.'), MODULE_NAME);
            return;
        }
        const open = currentCharacterChat();
        if (open && users.some((u) => u.avatar === open.avatar && u.file === open.file) && (is_send_press || ltmIsWriting())) {
            toastr.warning(t('Wait until the reply or the memory being written is finished, then rename.'), MODULE_NAME);
            return;
        }
        const owner = ownerOf(links(), book);
        const input = await context.callGenericPopup(t('Rename this memory book. Its chats will follow it.'), context.POPUP_TYPE.INPUT, book);
        const target = typeof input === 'string' ? input.trim() : '';
        if (!target || target === book) return;
        // The server sanitizes file names, and a case-only change would overwrite the book on some systems.
        if (/[\\/:*?"<>|]/.test(target) || target.toLowerCase() === book.toLowerCase()) {
            toastr.warning(t('Choose a different name without \\ / : * ? " < > |.'), MODULE_NAME);
            return;
        }
        await context.updateWorldInfoList();
        if (world_names.some((name) => name.toLowerCase() === target.toLowerCase())) {
            toastr.warning(t('A book with that name already exists.'), MODULE_NAME);
            return;
        }
        const { result } = await moveBook({ oldBook: book, target, chats: users.map((u) => u.file), io: renameIO(avatars[0]) });
        if (result.status === 'renamed' || result.status === 'old-kept') {
            // A name other than the owning chat's automatic one makes the book unmanaged (design §12).
            for (const user of users) setEntry(links(), user.avatar, user.file, { ...user.entry, book: target, managed: isOwnBookName(owner.file, target) });
            context.saveSettingsDebounced();
            const index = world_names.indexOf(target);
            if (index >= 0) $('#world_editor_select').val(String(index)).trigger('change');
        }
        if (result.status === 'renamed') toastr.success(`${t('Memory book renamed; its chats follow it:')} ${target}`, MODULE_NAME);
        else if (result.status === 'old-kept') toastr.warning(`${t('Its chats now use')} ${target}, ${t('but new memories reached')} ${book} ${t('during the move, so it was kept too. Check both before deleting the old one.')}`, MODULE_NAME, { timeOut: 15000 });
        else if (result.status === 'split') toastr.warning(`${t('The memory book was only partly renamed:')} ${result.kept.map((k) => `${k.file} → ${k.book}`).join('; ')}`, MODULE_NAME, { timeOut: 15000 });
        else toastr.error(t('The memory book couldn\'t be renamed; every chat still uses it under its old name.'), MODULE_NAME);
        void rescanCharacter(avatars[0]).then(() => reconcileOpenChat({ dialogs: false })).catch(() => {});
    } catch {
        toastr.error(t('The memory book couldn\'t be renamed.'), MODULE_NAME);
    } finally {
        editorBusy = false;
    }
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
    installEditorIntercepts();
    updateLinksStatus();
    markLight();
    new MutationObserver(() => markLight()).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });

    const { eventSource, eventTypes } = context;
    eventSource.on(eventTypes.CHARACTER_PAGE_LOADED, scheduleRefresh);
    eventSource.on(eventTypes.APP_READY, () => {
        markLight();
        scheduleRefresh();
        // The one-time links scan waits until the app has settled (design §10).
        setTimeout(() => void scanAllLinks().catch(() => console.warn(`${LOG_PREFIX} The memory book links scan failed; it resumes next start.`)), 5000);
    });
    eventSource.on(eventTypes.SETTINGS_UPDATED, markLight);
    eventSource.on(eventTypes.CHAT_CHANGED, () => void reconcileOpenChat());
    eventSource.on(eventTypes.WORLDINFO_UPDATED, onWorldInfoUpdated);
    eventSource.on(eventTypes.CHAT_DELETED, onChatDeleted);

    await loadTimelineSources();
    scheduleRefresh();
    if (await refreshDoc()) scheduleRefresh();
}

void init();
