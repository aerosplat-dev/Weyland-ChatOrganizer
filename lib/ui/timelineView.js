// Renders the timeline model (lib/timeline/build.js) as DOM, with the mockup's theme-tested classes.

import { MONTH_NAMES } from '../cards.js';
import { avatarImg, el } from './dom.js';

const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));
const yearMonth = (year, month) => `${year} · ${MONTH_NAMES[month - 1] ?? '?'}`;

/**
 * @param {object} options
 * @param {ReturnType<import('../timeline/build.js').buildTimeline>} options.model
 * @param {(name: string) => boolean} options.matches search filter
 * @param {(avatar: string) => string} options.thumb
 * @param {(start: {chid: any, idx: number, name: string}) => void} options.onStart
 * @param {(chid: any) => void} options.onCharacter
 * @param {(id: string) => void} options.onJump
 * @param {(key: string) => string} options.t translator for fixed strings
 * @returns {HTMLElement}
 */
export function renderTimeline({ model, matches, thumb, onStart, onCharacter, onJump, t }) {
    const root = el('div', { className: 'wco-timeline' });

    const tiles = model.tiles.filter((tile) => matches(tile.name));
    if (tiles.length) {
        const row = el('div', { className: 'wco-tiles' });
        for (const tile of tiles) {
            const node = el('div', { className: 'wco-tile', attrs: { role: 'button', tabindex: '0', title: tile.name } },
                avatarImg(thumb(tile.avatar)),
                el('div', {}, el('div', { className: 'wco-tile-n', text: tile.name }), el('div', { className: 'wco-tile-r', text: tile.label })),
            );
            activate(node, () => onCharacter(tile.chid));
            row.append(node);
        }
        root.append(row);
    }

    const tag = (className, onClick, ...children) => {
        const node = el('span', { className: `wco-tag ${className}`, attrs: { role: 'button', tabindex: '0' } }, ...children);
        activate(node, onClick);
        return node;
    };

    const tagsFor = (it) => {
        const out = [];
        if (it.altTo) {
            out.push(tag('wco-alt', () => onJump(it.altTo.id), el('b', { text: t('OR') }), document.createTextNode(` ${yearMonth(it.altTo.year, it.altTo.month)} ${it.altTo.down ? '↓' : '↑'}`)));
        }
        if (it.chainTo) out.push(tag('wco-chain', () => onJump(it.chainTo.id), document.createTextNode(`↑ ${t('After')} ${yearMonth(it.chainTo.year, it.chainTo.month)}`)));
        for (const x of it.xchains) {
            const mini = el('img', { className: 'wco-mini', attrs: { src: thumb(x.avatar), alt: '', title: x.name } });
            out.push(tag('wco-chain wco-x', () => onJump(x.id), document.createTextNode(`↑ ${t('After')} `), mini, document.createTextNode(yearMonth(x.year, x.month))));
        }
        return out;
    };

    const describe = (s) => {
        if (s.summary) return s.summary;
        const bits = [`${SHORT_MONTHS[(s.month ?? 1) - 1]} ${s.day ?? ''}`.trim(), s.location].filter(Boolean);
        return s.month ? bits.join(' · ') : s.location;
    };

    const entryFor = (it) => {
        const s = it.first;
        const classes = ['wco-entry'];
        if (it.contNext) classes.push('wco-cont-next');
        if (it.kind === 'branch') {
            const branch = el('div', { className: 'wco-branch', attrs: { role: 'button', tabindex: '0' } },
                avatarImg(thumb(s.avatar)),
                el('div', { className: 'wco-mlab', text: t('ALTERNATE TIMELINE') }),
                el('div', { className: 'wco-name', text: s.name }),
                el('div', { className: 'wco-desc', text: describe(s) }),
            );
            activate(branch, () => onStart(s));
            return el('div', { className: classes.join(' '), attrs: { id: it.id } }, el('span', { className: 'wco-junction' }), branch, ...tagsFor(it));
        }
        if (it.kind === 'fork') {
            const fork = el('div', { className: 'wco-fork' });
            it.options.forEach((o, k) => {
                const card = el('div', { className: 'wco-altc', attrs: { id: `${it.id}-${k}`, role: 'button', tabindex: '0' } },
                    el('div', { className: 'wco-altc-t', text: o.label ?? s.name }, el('i', { className: 'fa-solid fa-chevron-right', attrs: { 'aria-hidden': 'true' } })),
                    el('div', { className: 'wco-altc-d', text: describe(o) }),
                );
                activate(card, () => onStart(o));
                fork.append(card);
            });
            return el('div', { className: classes.join(' '), attrs: { id: it.id } },
                avatarImg(thumb(s.avatar), 'wco-forked'),
                el('div', { className: 'wco-name', text: s.name }),
                fork,
                ...tagsFor(it));
        }
        classes.push('wco-start');
        if (it.altTo) classes.push('wco-has-alt');
        const node = el('div', { className: classes.join(' '), attrs: { id: it.id, role: 'button', tabindex: '0' } },
            avatarImg(thumb(s.avatar)),
            el('i', { className: 'wco-go fa-solid fa-chevron-right', attrs: { 'aria-hidden': 'true' } }),
            el('div', { className: 'wco-name', text: s.name }),
            el('div', { className: 'wco-desc', text: describe(s) }),
            ...tagsFor(it),
        );
        activate(node, () => onStart(s));
        return node;
    };

    const section = (heading, id, months) => {
        const body = el('div', { className: 'wco-ybody' });
        for (const m of months) {
            const items = m.items.filter((it) => matches(it.first.name));
            if (!items.length) continue;
            if (m.month) body.append(el('div', { className: 'wco-month' }, el('span', { className: 'wco-ring' }), document.createTextNode(MONTH_NAMES[m.month - 1])));
            for (const it of items) body.append(entryFor(it));
        }
        if (!body.childElementCount) return;
        root.append(el('div', { className: 'wco-yhead', text: heading, attrs: { id, 'data-year': id } }), body);
    };

    for (const y of model.years) section(`${String(y.year).toUpperCase()} ${t('YEAR')}`, `wco-y-${y.year}`, y.months);
    if (model.unplaced.length) section(t('NOT YET PLACED'), 'wco-y-unplaced', [{ month: null, items: model.unplaced }]);
    if (model.endText && root.querySelector('.wco-ybody')) root.append(el('div', { className: 'wco-end', text: model.endText }));
    if (!root.childElementCount) root.append(el('div', { className: 'wco-plain wco-empty', text: t('No matching characters.') }));
    return root;
}

/** Click and Enter/Space activation for a role=button element; inner tags stop propagation. */
function activate(node, handler) {
    node.addEventListener('click', (event) => {
        event.stopPropagation();
        handler();
    });
    node.addEventListener('keydown', (event) => {
        if (event.target !== node) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            handler();
        }
    });
}

/**
 * Sets --wco-tail on every year body so the line stops at its last avatar's centre.
 * @param {HTMLElement} root
 */
export function updateLineTails(root) {
    for (const body of root.querySelectorAll('.wco-ybody')) {
        const entries = Array.from(body.children).filter((child) => !child.classList.contains('wco-month') && child instanceof HTMLElement && child.offsetParent !== null);
        const last = entries.at(-1);
        if (!last) continue;
        const marker = last.querySelector(':scope > .wco-av') ?? last.querySelector(':scope > .wco-junction');
        const centre = marker instanceof HTMLElement ? marker.offsetTop + marker.offsetHeight / 2 : 0;
        const tail = Math.max(0, body.clientHeight - (last.offsetTop + centre));
        body.style.setProperty('--wco-tail', `${tail}px`);
    }
}
