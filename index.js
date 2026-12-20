// Core modules are imported by absolute URL on purpose: core's index.html sets <base href="/">,
// so these are the same module instances core loaded, wherever this extension is installed.
import { deleteCharacterChatByName, renameGroupOrCharacterChat, setActiveCharacter, updateRemoteChatName } from '/script.js';
import { deleteGroupChatByName } from '/scripts/group-chats.js';
import { openWelcomeScreen } from '/scripts/welcome-screen.js';

import { greetingsOf } from './lib/cards.js';
import { cleanPreview } from './lib/chatList.js';
import { createDataMaidClient } from './lib/dataMaidClient.js';
import { createChatsApi } from './lib/existingChats.js';
import { openRestoredChat } from './lib/openChat.js';
import { createRestoreQueue, restoreSnapshot } from './lib/restore.js';
import { createSessionManager } from './lib/sessionManager.js';
import { applyFirstRun, assistantLockTarget, getSettings } from './lib/settings.js';
import { createSummaryLoader } from './lib/summaryLoader.js';
import { buildTimeline, newTimelineEntries } from './lib/timeline/build.js';
import { buildDocEntries, extractDocItems, TIMELINE_DOC_URL } from './lib/timeline/doc.js';
import { openBackupBrowser } from './lib/ui/browserPopup.js';
import { createCharPanel } from './lib/ui/charPanel.js';
import { createChatPanel } from './lib/ui/chatPanel.js';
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
    const context = getContext();
    const input = await context.callGenericPopup(t('Enter the new name for this chat:'), context.POPUP_TYPE.INPUT, chat.file);
    if (!input || typeof input !== 'string' || input.trim() === chat.file) return;
    const newName = input.trim();
    try {
        if (chat.isGroup) {
            await renameGroupOrCharacterChat({ groupId: chat.key, oldFileName: chat.file, newFileName: newName, loader: false });
        } else {
            const characterId = findCharacterId(chat.key);
            if (characterId < 0) return;
            const wasCurrent = context.characters[characterId].chat === chat.file;
            await renameGroupOrCharacterChat({ characterId: String(characterId), oldFileName: chat.file, newFileName: newName, loader: false });
            // Keep the character's current chat pointing at this file only if it already did.
            if (wasCurrent) await updateRemoteChatName(characterId, newName);
        }
        toastr.success(t('Chat renamed.'), MODULE_NAME);
    } catch {
        toastr.error(t('The chat couldn\'t be renamed.'), MODULE_NAME);
    }
    await refreshWelcome();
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
