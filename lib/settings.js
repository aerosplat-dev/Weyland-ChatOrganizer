// Extension settings: defaults, back-fill and migration from Weyland-BackupBrowser (design §5).

export const SETTINGS_KEY = 'Weyland-ChatOrganizer';
export const LEGACY_SETTINGS_KEY = 'Weyland-BackupBrowser';
/** Core's default assistant card (welcome-screen.js defaultAssistantAvatar). */
export const DEFAULT_ASSISTANT_AVATAR = 'default_Assistant.png';
export const ASSISTANT_NAME = 'Kressa';

const DEFAULTS = Object.freeze({
    view: 'grid',
    charSort: { field: 'name', dir: 'asc' },
    chatSort: { field: 'date', dir: 'desc' },
    groupSort: { field: 'name', dir: 'asc' },
    grouped: false,
    showGroupChats: false,
    pins: {},
    favImported: false,
    hidden: {},
    hiddenSeeded: false,
    links: {},
    movedBooks: {},
    linksScan: { done: [], completedAt: 0, version: 0 },
});

/**
 * Returns the live settings object, creating and back-filling it.
 * @param {Record<string, any>} extensionSettings
 * @returns {typeof DEFAULTS & Record<string, any>}
 */
export function getSettings(extensionSettings) {
    if (!extensionSettings[SETTINGS_KEY] || typeof extensionSettings[SETTINGS_KEY] !== 'object') {
        const legacy = extensionSettings[LEGACY_SETTINGS_KEY];
        extensionSettings[SETTINGS_KEY] = { ...structuredClone(DEFAULTS), ...(legacy && typeof legacy === 'object' ? structuredClone(legacy) : {}) };
        // The Backup Browser's settings now live under the new key; don't keep a stale second copy.
        delete extensionSettings[LEGACY_SETTINGS_KEY];
    }
    const settings = extensionSettings[SETTINGS_KEY];
    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (settings[key] === undefined || (typeof value === 'object' && (typeof settings[key] !== 'object' || settings[key] === null))) {
            settings[key] = structuredClone(value);
        }
    }
    return settings;
}

/**
 * One-time first-run work: import core favourites as pins, hide core's default assistant card.
 * @param {ReturnType<typeof getSettings>} settings
 * @param {{avatar: string, fav?: any}[]} characters
 * @returns {boolean} whether anything changed
 */
export function applyFirstRun(settings, characters) {
    let changed = false;
    if (!settings.favImported && characters.length) {
        for (const c of characters) {
            if (c.fav === true || c.fav === 'true') settings.pins[c.avatar] = true;
        }
        settings.favImported = true;
        changed = true;
    }
    if (!settings.hiddenSeeded) {
        settings.hidden[DEFAULT_ASSISTANT_AVATAR] = true;
        delete settings.pins[DEFAULT_ASSISTANT_AVATAR];
        settings.hiddenSeeded = true;
        changed = true;
    }
    return changed;
}

/**
 * What the assistant lock should store, if anything.
 * @param {{name: string, avatar: string}[]} characters
 * @param {string|null} current the account-storage value
 * @returns {string|null} the avatar to store, or null when nothing should change
 */
export function assistantLockTarget(characters, current) {
    const matches = characters.filter((c) => c.name === ASSISTANT_NAME);
    if (matches.length !== 1) return null;
    return current === matches[0].avatar ? null : matches[0].avatar;
}
