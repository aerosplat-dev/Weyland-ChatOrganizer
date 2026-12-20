import { chatTitle, groupChats, relativeDate, sortChats } from '../chatList.js';
import { avatarImg, el, menuIcon } from './dom.js';

const CHAT_SORTS = [
    { id: 'date', label: 'Date', icon: 'fa-clock' },
    { id: 'length', label: 'Length', icon: 'fa-comment' },
];
const CHARACTER_SORTS = [
    { id: 'name', label: 'Name', icon: 'fa-arrow-down-a-z' },
    { id: 'updated', label: 'Updated', icon: 'fa-clock-rotate-left' },
    { id: 'tokens', label: 'Tokens', icon: 'fa-coins' },
];

/**
 * @typedef {import('../chatList.js').ChatEntry & {thumb: string, longDate: string}} PanelChat
 * @typedef {{key: string, name: string, thumb: string, date_added?: number, data_size?: number}} PanelOwner
 */

/**
 * The home-screen chat panel (design §8). Built once; mounted into each new welcome panel.
 * @param {object} options
 * @param {Record<string, any>} options.settings
 * @param {() => void} options.save
 * @param {(text: string) => string} options.t
 * @param {(chat: PanelChat) => void} options.onOpen
 * @param {(chat: PanelChat) => void} options.onRename
 * @param {(chat: PanelChat) => void} options.onDelete
 * @param {() => void} options.onBackups
 */
export function createChatPanel({ settings, save, t, onOpen, onRename, onDelete, onBackups }) {
    const state = {
        /** @type {PanelChat[]} */ chats: [],
        /** @type {PanelOwner[]} */ owners: [],
        loading: true,
        failed: false,
        /** @type {Set<string>} */ closed: new Set(),
    };

    const grouped = /** @type {HTMLInputElement} */ (el('input', { attrs: { type: 'checkbox' } }));
    grouped.checked = Boolean(settings.grouped);
    grouped.addEventListener('change', () => {
        settings.grouped = grouped.checked;
        save();
        render();
    });
    const backups = el('div', { className: 'menu_button menu_button_icon interactable wco-backups', attrs: { role: 'button', tabindex: '0', title: t('Chat backups') } },
        el('i', { className: 'fa-solid fa-box-open', attrs: { 'aria-hidden': 'true' } }), el('span', { text: t('Backups') }));
    backups.addEventListener('click', () => onBackups());
    backups.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onBackups();
        }
    });
    const head = el('div', { className: 'wco-head' },
        el('div', { className: 'wco-title', text: t('Chats') }),
        el('label', { className: 'checkbox_label wco-grouped' }, grouped, el('span', { text: t('Grouped') })),
        backups);
    const sorts = el('div', { className: 'wco-sorts' });
    const list = el('div', { className: 'wco-list-chats' });
    const root = el('div', { className: 'wco-root wco-panel' }, head, sorts, list);

    function sortPill({ options, sort, title }) {
        const current = options.find((o) => o.id === sort.field) ?? options[0];
        const select = /** @type {HTMLSelectElement} */ (el('select', { className: 'text_pole wco-sel', attrs: { 'aria-label': title } }));
        for (const o of options) {
            const option = el('option', { text: t(o.label), attrs: { value: o.id } });
            if (o.id === current.id) option.setAttribute('selected', '');
            select.append(option);
        }
        select.addEventListener('change', () => {
            sort.field = select.value;
            save();
            render();
        });
        const asc = sort.dir === 'asc';
        const dir = menuIcon({
            icon: asc ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short',
            title: asc ? t('Ascending') : t('Descending'),
            className: 'wco-dir',
            onClick: () => {
                sort.dir = asc ? 'desc' : 'asc';
                save();
                render();
            },
        });
        return el('div', { className: 'wco-sort', attrs: { title } },
            el('span', { className: 'wco-selw' }, el('i', { className: `fa-solid ${current.icon} wco-si`, attrs: { 'aria-hidden': 'true' } }), select), dir);
    }

    function actionButton(icon, title, handler) {
        const button = el('div', { className: 'menu_button interactable', attrs: { role: 'button', tabindex: '0', title, 'aria-label': title } },
            el('i', { className: `fa-solid ${icon}`, attrs: { 'aria-hidden': 'true' } }));
        const run = (event) => {
            event.stopPropagation();
            handler();
        };
        button.addEventListener('click', run);
        button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                run(event);
            }
        });
        return button;
    }

    /** @param {PanelChat} chat @param {boolean} flat */
    function chatRow(chat, flat) {
        const { title } = chatTitle(chat.file, chat.name);
        const name = flat
            ? el('span', { className: 'wco-cn', attrs: { title: chat.file } }, el('b', { text: chat.name }), el('span', { className: 'wco-sep', text: '–' }), el('span', { text: title }))
            : el('span', { className: 'wco-cn', text: title, attrs: { title: chat.file } });
        const row = el('div', { className: 'wco-chat recentChat', attrs: { role: 'button', tabindex: '0', 'data-file': chat.file, 'data-key': chat.key } },
            flat ? avatarImg(chat.thumb) : null,
            el('div', { className: 'wco-info' },
                el('div', { className: 'wco-r1' }, name, el('span', { className: 'wco-dt', text: relativeDate(chat.last), attrs: { title: chat.longDate } })),
                el('div', { className: 'wco-msg', text: chat.preview || t('No messages yet.') }),
                el('div', { className: 'wco-r3' },
                    el('span', { className: 'wco-mc', attrs: { title: t('Messages') } }, el('i', { className: 'fa-solid fa-comment', attrs: { 'aria-hidden': 'true' } }), String(chat.items)),
                    actionButton('fa-pen-to-square', t('Rename chat'), () => onRename(chat)),
                    actionButton('fa-trash-can', t('Delete chat'), () => onDelete(chat)))));
        row.addEventListener('click', () => onOpen(chat));
        row.addEventListener('keydown', (event) => {
            if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onOpen(chat);
            }
        });
        return row;
    }

    function groupCard({ owner, chats, isGroup }) {
        const pinned = !isGroup && Boolean(settings.pins?.[owner.key]);
        const card = el('div', { className: `wco-group recentChat${state.closed.has(owner.key) ? ' wco-closed' : ''}`, attrs: { 'data-key': owner.key } });
        const header = el('div', { className: 'wco-gh', attrs: { role: 'button', tabindex: '0', 'aria-expanded': String(!state.closed.has(owner.key)) } },
            avatarImg(owner.thumb),
            el('span', { className: `wco-gn${pinned ? ' wco-pinned-name' : ''}`, text: owner.name }),
            pinned ? el('i', { className: 'fa-solid fa-thumbtack wco-pinmark', attrs: { title: t('Pinned') } }) : null,
            el('span', { className: 'wco-cnt', text: chats.length === 1 ? t('1 chat') : `${chats.length} ${t('chats')}` }),
            el('i', { className: 'fa-solid fa-chevron-down wco-chev', attrs: { 'aria-hidden': 'true' } }));
        const toggle = () => {
            if (state.closed.has(owner.key)) state.closed.delete(owner.key);
            else state.closed.add(owner.key);
            card.classList.toggle('wco-closed', state.closed.has(owner.key));
            header.setAttribute('aria-expanded', String(!state.closed.has(owner.key)));
        };
        header.addEventListener('click', toggle);
        header.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                toggle();
            }
        });
        card.append(header, el('div', { className: 'wco-rows' }, ...chats.map((c) => chatRow(c, false))));
        return card;
    }

    function render() {
        grouped.checked = Boolean(settings.grouped);
        sorts.replaceChildren(
            ...(settings.grouped ? [sortPill({ options: CHARACTER_SORTS, sort: settings.groupSort, title: t('Sort characters') })] : []),
            sortPill({ options: CHAT_SORTS, sort: settings.chatSort, title: t('Sort chats') }));
        sorts.classList.toggle('wco-one', !settings.grouped);
        if (state.loading || state.failed || !state.chats.length) {
            const text = state.loading ? t('Loading chats…') : state.failed ? t('Chats couldn\'t be loaded.') : t('No chats yet. Pick a character to start one.');
            list.replaceChildren(el('div', { className: 'wco-plain wco-empty', text }));
            return;
        }
        const sorted = sortChats(state.chats, settings.chatSort);
        if (settings.grouped) {
            const cards = groupChats(sorted, state.owners, { sort: settings.groupSort, isPinned: (key) => Boolean(settings.pins?.[key]) });
            list.replaceChildren(...cards.map(groupCard));
        } else {
            list.replaceChildren(...sorted.map((c) => chatRow(c, true)));
        }
    }

    return {
        root,
        render,
        /** @param {{chats?: PanelChat[], owners?: PanelOwner[], loading?: boolean, failed?: boolean}} data */
        setData(data) {
            Object.assign(state, data);
            render();
        },
    };
}
