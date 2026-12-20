import { el } from './dom.js';

/**
 * The extension's settings: an inline drawer in #extensions_settings2 built from core's classes (design §7.1).
 * @param {object} options
 * @param {Record<string, any>} options.settings
 * @param {() => void} options.save
 * @param {(text: string) => string} options.t
 * @param {() => Promise<void>} options.onRebuild
 * @param {() => void} options.onCopyNewEntries
 * @param {() => void} options.onGroupChatsChanged
 */
export function createSettingsPanel({ settings, save, t, onRebuild, onCopyNewEntries, onGroupChatsChanged, onRebuildLinks }) {
    const button = (icon, label, handler) => {
        const node = el('div', { className: 'menu_button menu_button_icon interactable', attrs: { role: 'button', tabindex: '0' } },
            el('i', { className: `fa-solid ${icon}`, attrs: { 'aria-hidden': 'true' } }), el('span', { text: label }));
        node.addEventListener('click', () => handler(node));
        node.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handler(node);
            }
        });
        return node;
    };

    let rebuilding = false;
    const rebuild = button('fa-arrows-rotate', t('Rebuild character list'), async (node) => {
        if (rebuilding) return;
        try {
            rebuilding = true;
            node.classList.add('disabled');
            await onRebuild();
        } finally {
            rebuilding = false;
            node.classList.remove('disabled');
        }
    });
    const copy = button('fa-copy', t('Copy new timeline entries'), () => onCopyNewEntries());
    let relinking = false;
    const relink = button('fa-link', t('Rebuild memory book links'), async (node) => {
        if (relinking) return;
        try {
            relinking = true;
            node.classList.add('disabled');
            await onRebuildLinks();
        } finally {
            relinking = false;
            node.classList.remove('disabled');
        }
    });
    const linksStatus = el('div', { className: 'wco-set-status' });

    const groupChats = /** @type {HTMLInputElement} */ (el('input', { attrs: { type: 'checkbox' } }));
    groupChats.checked = Boolean(settings.showGroupChats);
    groupChats.addEventListener('change', () => {
        settings.showGroupChats = groupChats.checked;
        save();
        onGroupChatsChanged();
    });

    const status = el('div', { className: 'wco-set-status' });
    const checkList = (title) => {
        const summary = el('summary', { text: title });
        const items = el('ul', { className: 'wco-set-list' });
        return { node: el('details', { className: 'wco-set-check' }, summary, items), summary, items, title };
    };
    const withoutDoc = checkList(t('Starts with no timeline doc entry'));
    const docUnmatched = checkList(t('Doc entries with no matching greeting'));
    const unplaced = checkList(t('Not yet placed'));

    const content = el('div', { className: 'inline-drawer-content wco-settings' },
        el('div', { className: 'flex-container' }, rebuild, copy),
        status,
        el('div', { className: 'wco-set-checks' }, unplaced.node, withoutDoc.node, docUnmatched.node),
        el('label', { className: 'checkbox_label' }, groupChats, el('span', { text: t('Show group chats on the home screen') })),
        el('div', { className: 'flex-container' }, relink),
        linksStatus);
    const root = el('div', { className: 'inline-drawer wco-settings-drawer' },
        el('div', { className: 'inline-drawer-toggle inline-drawer-header' },
            el('b', { text: t('Weyland Chat Organizer') }),
            el('div', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
        content);

    const fill = (list, values) => {
        list.summary.textContent = `${list.title} (${values.length})`;
        list.items.replaceChildren(...values.map((v) => el('li', { text: v })));
        list.node.classList.toggle('wco-hide', values.length === 0);
    };

    return {
        root,
        /** @param {{chats: number, books: number, complete: boolean}} data */
        updateLinks({ chats, books, complete }) {
            linksStatus.textContent = complete
                ? `${chats} ${t(chats === 1 ? 'chat' : 'chats')} ${t('with memory books')} · ${books} ${t(books === 1 ? 'book' : 'books')}`
                : t('Still finding which chats use memory books…');
        },
        /**
         * @param {{model: any, docReadAt: number|null}} data
         */
        update({ model, docReadAt }) {
            const placed = model ? model.starts.length - model.unplaced.length : 0;
            const parts = [
                model ? `${placed} ${t('starts on the timeline')}` : t('The timeline hasn\'t been built yet.'),
                model?.unplaced.length ? `${model.unplaced.length} ${t('not yet placed')}` : null,
                docReadAt ? `${t('Timeline doc last read')} ${new Date(docReadAt).toLocaleString()}` : t('Using the bundled copy of the timeline doc'),
            ];
            status.textContent = parts.filter(Boolean).join(' · ');
            fill(unplaced, (model?.unplaced ?? []).map((item) => `${item.first.name} #${item.first.idx + 1}`));
            fill(withoutDoc, model?.diagnostics.withoutDoc ?? []);
            fill(docUnmatched, model?.diagnostics.docUnmatched ?? []);
        },
    };
}
