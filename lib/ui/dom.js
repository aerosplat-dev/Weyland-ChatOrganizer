/**
 * Creates an element. Text only ever goes in through textContent.
 * @param {string} tag
 * @param {{className?: string, text?: string, attrs?: Record<string, string>}} [options]
 * @param {...(Node|null|undefined|false)} children
 * @returns {HTMLElement}
 */
export function el(tag, { className, text, attrs } = {}, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (attrs) {
        for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    }
    for (const child of children) {
        if (child) node.append(child);
    }
    return node;
}

/**
 * A core-styled button with a Font Awesome icon and an optional label.
 * @param {{icon: string, label?: string, className?: string, title?: string, onClick: () => void, disabled?: boolean}} options
 * @returns {HTMLButtonElement}
 */
export function iconButton({ icon, label, className = '', title, onClick, disabled = false }) {
    const button = /** @type {HTMLButtonElement} */ (el(
        'button',
        { className: `menu_button menu_button_icon ${className}`.trim(), attrs: { type: 'button' } },
        el('i', { className: `fa-solid ${icon} fa-fw`, attrs: { 'aria-hidden': 'true' } }),
        label ? el('span', { text: label }) : null,
    ));
    if (title) button.title = title;
    // Narrow layouts hide the label, so the button keeps an accessible name either way.
    if (label || title) button.setAttribute('aria-label', label || title);
    if (disabled) {
        button.disabled = true;
        button.classList.add('disabled');
    }
    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
    });
    return button;
}

/**
 * A core-styled square icon button as core draws its toolbar buttons (a div.menu_button).
 * @param {{icon: string, title: string, className?: string, onClick: (event: Event) => void}} options
 * @returns {HTMLElement}
 */
export function menuIcon({ icon, title, className = '', onClick }) {
    const button = el('div', {
        className: `menu_button interactable ${className}`.trim(),
        attrs: { role: 'button', tabindex: '0', title, 'aria-label': title },
    }, el('i', { className: `fa-solid ${icon} fa-fw`, attrs: { 'aria-hidden': 'true' } }));
    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick(event);
    });
    button.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            button.click();
        }
    });
    return button;
}

/**
 * An avatar image with the extension's avatar class.
 * @param {string} src
 * @param {string} [extra] more classes
 * @returns {HTMLImageElement}
 */
export function avatarImg(src, extra = '') {
    return /** @type {HTMLImageElement} */ (el('img', { className: `wco-av ${extra}`.trim(), attrs: { src, alt: '', loading: 'lazy', draggable: 'false' } }));
}
