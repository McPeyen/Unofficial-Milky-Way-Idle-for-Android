// Colour themes. The game takes its colours from CSS variables, so a theme is a shift of those: the game's own
// values are read at run time, which keeps shades and contrast right when the game changes them.

const THEMES = {
    // hue in degrees (null keeps it), saturation and lightness as factors
    amoled: { dark: { s: 0.55, l: 0.42, floor: 0.105 }, accent: {}, base: '#000000' },
    nebula: { dark: { h: 272, s: 1.5, l: 0.92 }, accent: { h: 276, s: 1 }, base: '#1d1030' },
    ember: { dark: { h: 12, s: 1.35, l: 0.86 }, accent: { h: 18, s: 0.95 }, base: '#24120f' },
    jade: { dark: { h: 170, s: 1.3, l: 0.86 }, accent: { h: 168, s: 0.75, l: 0.92 }, base: '#0b2320' },
};

function toHsl(css) {
    const probe = toHsl.probe || (toHsl.probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true }));
    probe.clearRect(0, 0, 1, 1); probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
    const [r8, g8, b8] = probe.getImageData(0, 0, 1, 1).data, r = r8 / 255, g = g8 / 255, b = b8 / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
}

function themeCss(theme) {
    const root = getComputedStyle(document.documentElement), out = [];
    const shift = (name, how) => {
        const value = root.getPropertyValue(name).trim();
        if (!value) return;
        const alpha = /,\s*([\d.]+)\)$/.exec(value), opaque = alpha ? value.replace(/,\s*[\d.]+\)$/, ')').replace(/^(rgb|hsl)a/, '$1') : value;
        const [h, s, l] = toHsl(opaque), light = how.floor && l < how.floor ? 0 : l * (how.l || 1);
        const hsl = `${Math.round(how.h === undefined ? h : how.h)} ${Math.round(Math.min(1, s * (how.s || 1)) * 100)}% ${(light * 100).toFixed(1)}%`;
        out.push(`${name}:hsl(${hsl}${alpha ? ` / ${alpha[1]}` : ''})`);
    };
    for (const step of [100, 200, 300, 400, 500, 550, 600, 700, 800, 900]) for (const tail of ['', '-opacity-25', '-opacity-50', '-opacity-80', '-opacity-90']) shift(`--color-midnight-${step}${tail}`, theme.dark);
    for (const step of [650, 700, 750, 800, 850, 880, 900, 950]) shift(`--color-space-${step}`, theme.dark);
    if (theme.accent.h !== undefined) for (const step of [100, 200, 250, 300, 400, 500, 600]) shift(`--color-space-${step}`, theme.accent);
    out.push(`--color-background:${theme.base}`);
    return `:root:root{${out.join(';')}}
        ${cls('GamePage_gamePage')}{background-image:none!important;background-color:${theme.base}!important}`;
}

let themed = null;
function applyTheme() {
    if (themed === config.theme) return;
    const theme = THEMES[config.theme];
    addStyle('mwa-theme', ''); // back to the game's own colours before reading them
    if (!theme) { themed = config.theme; tellBar(); return; }
    if (!getComputedStyle(document.documentElement).getPropertyValue('--color-midnight-900').trim()) return; // style sheet still loading
    addStyle('mwa-theme', themeCss(theme));
    themed = config.theme;
    tellBar();
}
onConfig(() => whenRoot(applyTheme));
watch(applyTheme);
document.addEventListener('DOMContentLoaded', guard(applyTheme));
window.addEventListener('load', guard(applyTheme));
