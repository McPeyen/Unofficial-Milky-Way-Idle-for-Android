// Shared plumbing for the app's own page modules. PageMods.kt joins every file in this folder into one
// function that runs at document start, with `config` already in scope.
// Game classes are matched by their stem ("Header_avatarMenu__"), never by the build hash after it.

const isZH = (() => { try { return (localStorage.getItem('i18nextLng') || '').toLowerCase().startsWith('zh'); } catch (e) { return false; } })();
const T = (en, zh) => (isZH ? zh : en);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const cls = (stem) => `[class*="${stem}__"]`;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const guard = (fn) => (...args) => { try { return fn(...args); } catch (e) { console.error('[MWI app]', e); return undefined; } };

function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
}

function spriteIcon(href, className) {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', className || 'mwa-icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', href);
    svg.append(use);
    return svg;
}

/** Messages to the app; MwiNative only exists on the game's own pages */
function post(type, data) {
    const port = window.MwiNative;
    if (port) port.postMessage(JSON.stringify(Object.assign({ type }, data)));
}
const buzz = (kind) => { if (config.haptics) post('haptic', { kind }); };

function whenRoot(fn) {
    if (document.documentElement) { fn(); return; }
    const wait = new MutationObserver(() => { if (document.documentElement) { wait.disconnect(); fn(); } });
    wait.observe(document, { childList: true });
}

/** The game shrinks its root font to 11px on phones. Our own controls keep their size, so rem means 16px here. */
const fixed = (css) => css.replace(/([\d.]+)rem/g, (_, n) => n * 16 + 'px');

function addStyle(id, css) {
    whenRoot(() => {
        let style = document.getElementById(id);
        if (!style) { style = el('style'); style.id = id; (document.head || document.documentElement).append(style); }
        style.textContent = fixed(css);
    });
}

// One observer for everyone. Battles change the page many times a second, so watchers run at most 5 times a second.
const watchers = [];
let watchTimer = 0;
function runWatchers() { watchTimer = 0; for (const fn of watchers) fn(); }
const soon = () => { if (!watchTimer) watchTimer = setTimeout(runWatchers, 200); };
const watch = (fn) => { watchers.push(guard(fn)); soon(); };
whenRoot(() => new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true }));

// The game's server messages, read as the game reads them. Nothing is ever sent.
const GAME_SOCKET = /^wss?:\/\/api(-test)?\.milkywayidle(cn)?\.com\/ws/;
const listeners = {};
const onMessage = (type, fn) => { (listeners[type] = listeners[type] || []).push(guard(fn)); };
(() => {
    const seen = new WeakSet(), desc = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data'), read = desc.get;
    Object.defineProperty(MessageEvent.prototype, 'data', Object.assign({}, desc, {
        get() {
            const value = read.call(this);
            try {
                const socket = this.currentTarget || this.target;
                if (typeof value === 'string' && !seen.has(this) && socket && typeof socket.url === 'string' && GAME_SOCKET.test(socket.url)) {
                    seen.add(this);
                    const m = /"type"\s*:\s*"([a-z_]+)"/.exec(value.slice(0, 120)), fns = m && listeners[m[1]];
                    if (fns) setTimeout(guard(() => { const msg = JSON.parse(value); for (const fn of fns) fn(msg); }), 0);
                }
            } catch (e) { /* never disturb the game */ }
            return value;
        },
    }));
})();

// Back: the topmost thing that can be closed is closed. Handlers return true when they did something.
const backHandlers = [];
const onBack = (fn) => backHandlers.push(guard(fn));

const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
const press = (e) => { if (typeof e.click === 'function') e.click(); else e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
const layerOf = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const z = parseInt(getComputedStyle(n).zIndex, 10); if (z) return z; } return 0; };

/** The game's dialogs and item menus come from a library that closes the top one on Escape. For a question that means no. */
const escape = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

function closeGameLayer() {
    const dialog = $$('.MuiModal-root').filter(shown).pop();
    if (dialog) { escape($('[tabindex]', dialog) || dialog); return true; }
    if ($$('.MuiTooltip-popper').some(shown)) { escape(document); return true; }
    const menu = $(cls('Header_avatarMenu')), avatar = $(cls('Header_avatar'));
    const layers = $$(['_modalContainer', '_modalWrapper', '_marketplaceModalContainer', 'QuestModal_open'].map(cls).join())
        .filter(shown)
        .map((e, i) => ({ e, i, z: layerOf(e) }))
        .sort((a, b) => b.z - a.z || b.i - a.i);
    for (const { e } of layers) {
        const close = $$('[class*="_closeButton__"]', e).find(shown) || $$('[class*="_background__"]', e).find(shown);
        if (close) { press(close); return true; }
    }
    if (menu && avatar && shown(menu)) { press(avatar); return true; }
    const overlay = $(`${cls('NavigationBar_expanded')} ${cls('NavigationBar_navOverlay')}`);
    if (overlay) { press(overlay); return true; }
    return false;
}

const app = window.__mwiApp = {
    /** Called for the Back button. True when something was closed. */
    back() {
        const event = new CustomEvent('mwi-app-back', { cancelable: true }); // any userscript can claim it
        if (!window.dispatchEvent(event)) return true;
        const combat = window.MWILivingCombat;
        if ($('.mlc-modal') && combat && combat.Settings && combat.Settings.close) { combat.Settings.close(); return true; }
        for (const fn of backHandlers) if (fn()) return true;
        return guard(closeGameLayer)() === true;
    },
    /** Called when a setting changes in the app, so it applies without a reload */
    configure(next) { Object.assign(config, next); for (const fn of configured) fn(); },
    /** Called when the keyboard opens or closes */
    keyboard(open) { document.documentElement.classList.toggle('mwa-typing', open); },
    onBack,
};
const configured = [];
const onConfig = (fn) => { const safe = guard(fn); configured.push(safe); safe(); };

// Tells the app what is on screen, so the splash ends exactly when there is something to see
let stage = '';
watch(() => {
    const now = $(cls('GamePage_gamePanel')) && $(cls('NavigationBar_navigationLink')) ? 'game'
        : $('[class*="CharacterSelectPage_"]') ? 'characters'
        : $('[class*="HomePage_"],[class*="AuthComponent_"]') ? 'login' : '';
    if (now && now !== stage) { stage = now; post('stage', { stage }); }
});

// Files a script offers for download live in this page's memory, out of the app's reach: read them here
document.addEventListener('click', guard((event) => {
    const link = event.target.closest && event.target.closest('a[download]');
    if (!link || !/^(blob|data):/.test(link.href)) return;
    event.preventDefault();
    fetch(link.href).then((r) => r.blob()).then((blob) => {
        const reader = new FileReader();
        reader.onload = () => post('save', { name: link.download || 'milky-way-idle.txt', mime: blob.type || 'application/octet-stream', data: String(reader.result).split(',')[1] || '' });
        reader.readAsDataURL(blob);
    }).catch((e) => console.error('[MWI app] could not read the file', e));
}), true);
