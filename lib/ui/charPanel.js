// The character panel that replaces core's character list in the right drawer (design §6, §7).

import { MONTH_NAMES } from '../cards.js';
import { listRows } from '../timeline/build.js';
import { avatarImg, el, menuIcon } from './dom.js';
import { renderTimeline, updateLineTails } from './timelineView.js';

const VIEWS = [
    { id: 'grid', icon: 'fa-table-cells-large', title: 'Grid' },
    { id: 'list', icon: 'fa-list', title: 'List' },
    { id: 'timeline', icon: 'fa-timeline', title: 'Timeline' },
];
const SORTS = [
    { id: 'name', label: 'Name', icon: 'fa-arrow-down-a-z' },
    { id: 'updated', label: 'Updated', icon: 'fa-clock-rotate-left' },
    { id: 'tokens', label: 'Tokens', icon: 'fa-coins' },
];

/**
 * @typedef {{chid: any, name: string, avatar: string, tags: string[], date_added: number, data_size: number}} PanelCharacter
 */

/**
 * @param {object} options
 * @param {any} options.settings live extension settings
 * @param {() => void} options.save
 * @param {(avatar: string) => string} options.thumb
 * @param {(text: string) => string} options.t
 * @param {(chid: any) => void} options.onOpenCharacter
 * @param {(start: any) => void} options.onOpenStart
 * @param {() => void} options.onDownloader
 */
export function createCharPanel({ settings, save, thumb, t, onOpenCharacter, onOpenStart, onDownloader }) {
    const state = {
        query: '',
        editing: false,
        draftPins: /** @type {Record<string, boolean>} */ ({}),
        draftHidden: /** @type {Record<string, boolean>} */ ({}),
        frozenOrder: /** @type {string[]|null} */ (null),
        characters: /** @type {PanelCharacter[]} */ ([]),
        model: /** @type {any} */ (null),
        lastView: '',
    };

    const input = /** @type {HTMLInputElement} */ (el('input', { className: 'text_pole', attrs: { type: 'search', placeholder: t('Search characters'), 'aria-label': t('Search characters'), autocomplete: 'off' } }));
    input.addEventListener('input', () => {
        state.query = input.value.trim().toLowerCase();
        render();
    });
    const search = el('div', { className: 'wco-search' }, el('i', { className: 'fa-solid fa-magnifying-glass', attrs: { 'aria-hidden': 'true' } }), input);
    const downloader = menuIcon({ icon: 'fa-server', title: t('Character Downloader'), className: 'wco-dl', onClick: () => onDownloader() });

    const views = el('div', { className: 'wco-views', attrs: { role: 'group', 'aria-label': t('View') } });
    for (const view of VIEWS) {
        const button = menuIcon({
            icon: view.icon,
            title: t(view.title),
            onClick: () => {
                if (settings.view === view.id) return;
                if (state.editing) finishEditing();
                settings.view = view.id;
                save();
                render();
            },
        });
        button.dataset.view = view.id;
        views.append(button);
    }
    const sortWrap = el('div', { className: 'wco-sortwrap' });
    const editButton = menuIcon({ icon: 'fa-thumbtack', title: t('Pin or hide characters'), className: 'wco-pinedit', onClick: () => (state.editing ? finishEditing() : startEditing()) });

    const editText = el('span');
    const done = el('div', { className: 'menu_button interactable', text: t('Done'), attrs: { role: 'button', tabindex: '0' } });
    done.addEventListener('click', () => finishEditing());
    const editBar = el('div', { className: 'wco-editbar wco-hide' }, editText, done);

    const body = el('div', { className: 'wco-body' });
    const root = el('div', { className: 'wco-root wco-chars' },
        el('div', { className: 'wco-row' }, search, downloader),
        el('div', { className: 'wco-row' }, views, sortWrap, editButton),
        editBar,
        body,
    );

    // ---- helpers ----
    const isPinned = (c) => Boolean(state.editing ? state.draftPins[c.avatar] : settings.pins[c.avatar]);
    const isHidden = (c) => Boolean(state.editing ? state.draftHidden[c.avatar] : settings.hidden[c.avatar]);
    const matches = (c) => !state.query || c.name.toLowerCase().includes(state.query) || c.tags.some((tag) => tag.toLowerCase().includes(state.query));
    const nameMatches = (name) => {
        const c = state.characters.find((x) => x.name === name);
        return c ? matches(c) : !state.query || name.toLowerCase().includes(state.query);
    };

    function compare(a, b) {
        const { field, dir } = settings.charSort;
        let d = 0;
        if (field === 'updated') d = (a.date_added || 0) - (b.date_added || 0);
        else if (field === 'tokens') d = (a.data_size || 0) - (b.data_size || 0);
        if (d === 0) d = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        return dir === 'desc' ? -d : d;
    }

    function ordered() {
        if (state.editing && state.frozenOrder) {
            const byAvatar = new Map(state.characters.map((c) => [c.avatar, c]));
            return state.frozenOrder.map((a) => byAvatar.get(a)).filter(Boolean);
        }
        const list = state.characters.filter((c) => !isHidden(c)).sort(compare);
        return [...list.filter(isPinned), ...list.filter((c) => !isPinned(c))];
    }

    function startEditing() {
        state.editing = true;
        state.draftPins = { ...settings.pins };
        state.draftHidden = { ...settings.hidden };
        const visible = state.characters.filter((c) => !settings.hidden[c.avatar]).sort(compare);
        const hidden = state.characters.filter((c) => settings.hidden[c.avatar]).sort(compare);
        state.frozenOrder = [...visible.filter((c) => settings.pins[c.avatar]), ...visible.filter((c) => !settings.pins[c.avatar]), ...hidden].map((c) => c.avatar);
        render();
    }

    function finishEditing() {
        settings.pins = Object.fromEntries(Object.entries(state.draftPins).filter(([, v]) => v));
        settings.hidden = Object.fromEntries(Object.entries(state.draftHidden).filter(([, v]) => v));
        state.editing = false;
        state.frozenOrder = null;
        save();
        render();
    }

    function togglePin(c) {
        const next = !state.draftPins[c.avatar];
        state.draftPins[c.avatar] = next;
        if (next) state.draftHidden[c.avatar] = false;
        render();
    }

    function toggleHidden(c) {
        const next = !state.draftHidden[c.avatar];
        state.draftHidden[c.avatar] = next;
        if (next) state.draftPins[c.avatar] = false;
        render();
    }

    function badges(c) {
        if (!state.editing) return [];
        const pin = el('span', { className: 'wco-pinb', attrs: { 'aria-hidden': 'true' } }, el('i', { className: 'fa-solid fa-thumbtack' }));
        const hide = el('span', { className: 'wco-hideb', attrs: { role: 'button', tabindex: '0', title: isHidden(c) ? t('Unhide') : t('Hide'), 'aria-label': isHidden(c) ? t('Unhide') : t('Hide') } },
            el('i', { className: `fa-solid ${isHidden(c) ? 'fa-eye-slash' : 'fa-eye'}` }));
        hide.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleHidden(c);
        });
        return [pin, hide];
    }

    function cardClasses(base, c) {
        const classes = [base];
        if (isPinned(c)) classes.push('wco-pinned');
        if (state.editing && isHidden(c)) classes.push('wco-hidden');
        return classes.join(' ');
    }

    function onCard(c) {
        if (state.editing) togglePin(c);
        else onOpenCharacter(c.chid);
    }

    function bindActivate(node, handler) {
        node.addEventListener('click', handler);
        node.addEventListener('keydown', (event) => {
            if (event.target === node && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                handler();
            }
        });
    }

    // ---- views ----
    function renderGrid() {
        const grid = el('div', { className: 'wco-grid' });
        const list = ordered().filter(matches);
        let separated = false;
        const anyPinned = list.some(isPinned);
        for (const c of list) {
            if (anyPinned && !separated && !isPinned(c) && !state.editing) {
                grid.append(el('div', { className: 'wco-gsep' }));
                separated = true;
            }
            const card = el('div', { className: cardClasses('wco-ct', c), attrs: { role: 'button', tabindex: '0', title: c.name, 'data-avatar': c.avatar } },
                avatarImg(thumb(c.avatar), 'wco-portrait'),
                el('div', { className: 'wco-n', text: c.name }),
                ...badges(c));
            bindActivate(card, () => onCard(c));
            grid.append(card);
        }
        if (!list.length) grid.append(el('div', { className: 'wco-plain wco-empty', text: t('No matching characters.') }));
        return grid;
    }

    function renderList() {
        const wrap = el('div', { className: 'wco-list' });
        const tiles = new Map((state.model?.tiles ?? []).map((tile) => [tile.avatar, tile.label]));
        const list = ordered().filter(matches);
        for (const c of list) {
            const startsGrid = el('div', { className: 'wco-starts' });
            const starts = state.model?.perCharacter.get(c.avatar) ?? [];
            if (tiles.has(c.avatar)) startsGrid.append(el('div', { className: 'wco-plain', text: tiles.get(c.avatar) }));
            for (const r of listRows(starts)) {
                if (r.kind === 'or') {
                    // One OR between alternatives, on its own line under the summaries.
                    startsGrid.append(el('div', { className: 'wco-orgap', attrs: { 'aria-hidden': 'true' } }), el('div', { className: 'wco-orline', text: t('OR') }));
                    continue;
                }
                const s = r.start;
                startsGrid.append(
                    el('div', { className: `wco-when${s.mirror ? ' wco-mirror' : ''}${s.sameAsPrev ? ' wco-same' : ''}`, text: `${s.year} · ${MONTH_NAMES[s.month - 1]}` }),
                    el('div', { className: 'wco-what', text: s.summary || '' }),
                );
            }
            const name = el('div', { className: 'wco-lr-name' }, el('span', { text: c.name }), isPinned(c) && !state.editing ? el('i', { className: 'fa-solid fa-thumbtack wco-pinmark', attrs: { 'aria-hidden': 'true' } }) : null);
            const row = el('div', { className: cardClasses('wco-lr', c), attrs: { role: 'button', tabindex: '0', 'data-avatar': c.avatar } },
                avatarImg(thumb(c.avatar), 'wco-portrait'),
                el('div', { className: 'wco-lr-body' }, name, startsGrid.childElementCount ? startsGrid : null),
                ...badges(c));
            bindActivate(row, () => onCard(c));
            wrap.append(row);
        }
        if (!list.length) wrap.append(el('div', { className: 'wco-plain wco-empty', text: t('No matching characters.') }));
        return wrap;
    }

    let resizeObserver = null;
    function renderTimelineView() {
        if (!state.model) return el('div', { className: 'wco-plain wco-empty', text: t('Building the timeline…') });
        const view = renderTimeline({
            model: state.model,
            matches: nameMatches,
            thumb,
            t,
            onStart: (s) => onOpenStart(s),
            onCharacter: (chid) => onOpenCharacter(chid),
            onJump: (id) => jump(id),
        });
        resizeObserver?.disconnect();
        resizeObserver = new ResizeObserver(() => updateLineTails(view));
        resizeObserver.observe(view);
        return view;
    }

    function topIn(node) {
        let y = 0;
        let current = node;
        while (current && current !== body) {
            y += current.offsetTop;
            current = /** @type {HTMLElement} */ (current.offsetParent);
        }
        return y;
    }

    function jump(id) {
        const target = body.querySelector(`#${CSS.escape(id)}`);
        if (!(target instanceof HTMLElement)) return;
        body.scrollTo({ top: topIn(target) - 12, behavior: 'smooth' });
        target.classList.add('wco-flash');
        setTimeout(() => target.classList.remove('wco-flash'), 1400);
    }

    // ---- toolbar pills ----
    function sortPill() {
        const current = SORTS.find((s) => s.id === settings.charSort.field) ?? SORTS[0];
        const select = /** @type {HTMLSelectElement} */ (el('select', { className: 'text_pole wco-sel', attrs: { 'aria-label': t('Sort characters') } }));
        for (const s of SORTS) {
            const option = el('option', { text: t(s.label), attrs: { value: s.id } });
            if (s.id === current.id) option.setAttribute('selected', '');
            select.append(option);
        }
        select.addEventListener('change', () => {
            settings.charSort.field = select.value;
            save();
            render();
        });
        const asc = settings.charSort.dir !== 'desc';
        const dir = menuIcon({
            icon: asc ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short',
            title: asc ? t('Ascending') : t('Descending'),
            className: 'wco-dir',
            onClick: () => {
                settings.charSort.dir = asc ? 'desc' : 'asc';
                save();
                render();
            },
        });
        return el('div', { className: 'wco-sort', attrs: { title: t('Sort characters') } },
            el('span', { className: 'wco-selw' }, el('i', { className: `fa-solid ${current.icon} wco-si`, attrs: { 'aria-hidden': 'true' } }), select), dir);
    }

    function yearPill() {
        const headings = Array.from(body.querySelectorAll('.wco-yhead'));
        const select = /** @type {HTMLSelectElement} */ (el('select', { className: 'text_pole wco-sel', attrs: { 'aria-label': t('Jump to a school year'), 'data-year-pill': '' } }));
        for (const h of headings) select.append(el('option', { text: h.id === 'wco-y-unplaced' ? t('Not yet placed') : `${h.id.slice(6)} ${t('Year')}`, attrs: { value: h.id } }));
        select.addEventListener('change', () => {
            const target = body.querySelector(`#${CSS.escape(select.value)}`);
            if (target instanceof HTMLElement) body.scrollTo({ top: topIn(target) - 6, behavior: 'smooth' });
        });
        return el('div', { className: 'wco-sort wco-yearpill', attrs: { title: t('Jump to a school year') } },
            el('span', { className: 'wco-selw' }, el('i', { className: 'fa-solid fa-graduation-cap wco-si', attrs: { 'aria-hidden': 'true' } }), select));
    }

    function syncYear() {
        const select = sortWrap.querySelector('select[data-year-pill]');
        // While the drawer is closed every offset reads 0; measure only once the body has a size.
        if (!(select instanceof HTMLSelectElement) || body.clientHeight === 0) return;
        let current = null;
        for (const h of body.querySelectorAll('.wco-yhead')) if (topIn(/** @type {HTMLElement} */ (h)) <= body.scrollTop + 24) current = h;
        current ??= body.querySelector('.wco-yhead');
        if (current && select.value !== current.id) select.value = current.id;
    }
    let spyFrame = 0;
    // The drawer opening (or the window resizing) gives the body a new size: re-measure then.
    new ResizeObserver(() => {
        if (settings.view !== 'timeline') return;
        updateLineTails(body);
        syncYear();
    }).observe(body);
    body.addEventListener('scroll', () => {
        if (settings.view !== 'timeline' || spyFrame) return;
        spyFrame = requestAnimationFrame(() => {
            spyFrame = 0;
            syncYear();
        });
    }, { passive: true });

    // ---- render ----
    function render() {
        const view = VIEWS.some((v) => v.id === settings.view) ? settings.view : 'grid';
        const keepScroll = state.lastView === view ? body.scrollTop : 0;
        for (const button of views.children) button.classList.toggle('active', /** @type {HTMLElement} */ (button).dataset.view === view);
        editButton.classList.toggle('wco-hide', view === 'timeline');
        editButton.classList.toggle('active', state.editing);
        editBar.classList.toggle('wco-hide', !state.editing);
        if (state.editing) {
            const hiddenCount = state.characters.filter((c) => state.draftHidden[c.avatar]).length;
            editText.textContent = `${t('Tap to pin. The eye hides.')} ${hiddenCount ? `${hiddenCount} ${t('hidden')}` : ''}`.trim();
        }
        root.classList.toggle('wco-editing', state.editing);
        body.replaceChildren(view === 'grid' ? renderGrid() : view === 'list' ? renderList() : renderTimelineView());
        sortWrap.replaceChildren(view === 'timeline' ? yearPill() : sortPill());
        body.scrollTop = keepScroll;
        state.lastView = view;
        if (view === 'timeline') {
            updateLineTails(body);
            syncYear();
        }
    }

    return {
        root,
        /** @param {{characters?: PanelCharacter[], model?: any}} data */
        setData(data) {
            if (data.characters) state.characters = data.characters;
            if (data.model !== undefined) state.model = data.model;
            render();
        },
        render,
        isEditing: () => state.editing,
    };
}
