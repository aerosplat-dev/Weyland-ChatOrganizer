// The extension's one piece of theme logic: is the theme's text darker than its surface? Then the
// .wco-light class swaps in darker accent variants (design §14).

const rgbaOf = (value) => {
    const match = String(value).match(/rgba?\(([^)]+)\)/);
    if (!match) return [0, 0, 0, 1];
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map((x) => parseFloat(x));
    if (parts.length < 4) parts.push(1);
    return parts;
};

const luminance = (c) => {
    const f = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};

/**
 * @param {string} bodyColor --SmartThemeBodyColor
 * @param {string} blurTint --SmartThemeBlurTintColor
 * @returns {boolean}
 */
export function isLightTheme(bodyColor, blurTint) {
    const text = rgbaOf(bodyColor);
    const tint = rgbaOf(blurTint);
    const under = [0, 1, 2].map((i) => tint[i] * tint[3] + 128 * (1 - tint[3]));
    return luminance(text) < luminance(under);
}
