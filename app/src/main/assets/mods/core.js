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

// Tells the game it is installed already, so that it does not offer to install itself
try { Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }); } catch (e) { /* the offer can be dismissed */ }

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
/**
 * Presses something of the game's. Whatever the game sends within moments of a scripted click, without a real tap, it marks
 * as automated, and rightly so. Where opening something asks the server, we therefore only press inside a real tap: see
 * isTapped() and QUIET in layout.js. tools/bench/tap.test.mjs keeps watch.
 */
const press = (e) => { if (typeof e.click === 'function') e.click(); else e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
let tappedAt = -1e4;
addEventListener('click', (event) => { if (event.isTrusted) tappedAt = performance.now(); }, true);
const isTapped = () => performance.now() - tappedAt < 90;
const layerOf = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const z = parseInt(getComputedStyle(n).zIndex, 10); if (z) return z; } return 0; };

/** The game's dialogs and item menus come from a library that closes the top one on Escape. For a question that means no. */
const escape = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

function closeLayer(e) {
    if (e.matches('.MuiModal-root')) { escape($('[tabindex]', e) || e); return true; }
    if (e.matches('.MuiTooltip-popper')) { escape(document); return true; }
    const close = $$('[class*="loseButton__"]', e).find(shown) || $$('[class*="_background__"]', e).find(shown);
    if (close) press(close);
    return !!close;
}

function closeGameLayer() {
    const floating = $$('.MuiModal-root').filter(shown).pop() || $$('.MuiTooltip-popper').find(shown);
    if (floating) return closeLayer(floating);
    const menu = $(cls('Header_avatarMenu')), avatar = $(cls('Header_avatar'));
    const layers = $$(['_modalContainer', '_modalWrapper', '_marketplaceModalContainer', 'QuestModal_open'].map(cls).join())
        .filter(shown)
        .map((e, i) => ({ e, i, z: layerOf(e) }))
        .sort((a, b) => b.z - a.z || b.i - a.i);
    for (const { e } of layers) if (closeLayer(e)) return true;
    if (menu && avatar && shown(menu)) { press(avatar); return true; }
    const overlay = $(`${cls('NavigationBar_expanded')} ${cls('NavigationBar_navOverlay')}`);
    if (overlay) { press(overlay); return true; }
    return false;
}

/** What scripts float over the game. They hang it on the page body, at times inside a wrapper of its own. */
function scriptLayers() {
    const found = [], isFixed = (e) => getComputedStyle(e).position === 'fixed';
    for (const child of document.body.children) {
        if (child.id === 'root' || /^mwa-/.test(child.id) || /Mui/.test(child.className) || /^(SCRIPT|STYLE|LINK|IFRAME)$/.test(child.tagName)) continue;
        if (isFixed(child)) found.push(child);
        else if (child.childElementCount < 20) found.push(...[...child.children].filter(isFixed));
    }
    return found;
}

const isCover = (box) => box.left <= 0 && box.right >= innerWidth && box.top <= innerHeight * 0.05 && box.bottom >= innerHeight * 0.95;
const fakeCloses = new WeakSet(); // looked like a close button, but nothing closed

/**
 * Panels of scripts have nothing in common but a button that says close or shows a cross. Lists use the same cross for
 * removing an entry, so a cross only counts when there is one of its kind and it sits in the panel's top right corner.
 */
function closeButtonOf(layer) {
    const text = (e) => e.textContent.trim(), isCross = (e) => /^[×✕✖✗╳❌x]$/i.test(text(e)) || (/close/i.test(e.className + ' ' + e.id) && text(e).length < 3);
    const all = $$('button,[role="button"],a,span,div', layer).filter((e) => shown(e) && !fakeCloses.has(e));
    const named = all.find((e) => [text(e), e.getAttribute('aria-label') || '', e.title].some((t) => /^(close|关闭|關閉)$/i.test(t.trim())));
    if (named) return named;
    const crosses = all.filter((e) => isCross(e) && ![...e.children].some(isCross));
    return crosses.find((e) => {
        const at = e.getBoundingClientRect();
        let panel = layer.getBoundingClientRect();
        for (let n = e.parentElement; n && n !== layer.parentElement; n = n.parentElement) { const box = n.getBoundingClientRect(); if (!isCover(box)) panel = box; }
        const alike = (o) => o.tagName === e.tagName && o.className === e.className && o.parentElement.className === e.parentElement.className;
        return at.top - panel.top < 72 && panel.right - at.right < 72 && crosses.filter(alike).length === 1;
    });
}

function closeScriptPanel(onlyOnTop) {
    const middle = onlyOnTop && document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const isOpen = (e) => {
        const r = e.getBoundingClientRect();
        if (!shown(e) || r.height < 100 || r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) return false;
        // Off the middle, only wide ones: small panels at the side are there to stay
        return onlyOnTop ? r.width > innerWidth * 0.4 && e.contains(middle) : r.width > innerWidth * 0.7;
    };
    const panels = scriptLayers().filter(isOpen).map((e, i) => ({ e, i, z: layerOf(e) })).sort((a, b) => b.z - a.z || b.i - a.i);
    for (const { e } of panels) {
        const close = closeButtonOf(e);
        if (!close) continue;
        press(close);
        setTimeout(() => { if (shown(close) && isOpen(e)) fakeCloses.add(close); }, 600);
        return true;
    }
    return false;
}

const features = new Map();
const app = window.__mwiApp = {
    health() { return Object.fromEntries([...features].map(([name, s]) => [name, { ...s, missing: [...s.missing] }])); },
    /** Called for the Back button. True when something was closed. */
    back() {
        const event = new CustomEvent('mwi-app-back', { cancelable: true }); // any userscript can claim it
        if (!window.dispatchEvent(event)) return true;
        const combat = window.MWILivingCombat;
        if ($('.mlc-modal') && combat && combat.Settings && combat.Settings.close) { combat.Settings.close(); return true; }
        for (const fn of backHandlers) if (fn()) return true;
        return [() => closeScriptPanel(true), closeGameLayer, () => closeScriptPanel(false)].some((close) => guard(close)() === true);
    },
    /** Called when a setting changes in the app, so it applies without a reload */
    configure(next) { Object.assign(config, next); for (const fn of configured) fn(); },
    /** Called when the keyboard opens or closes */
    keyboard(open) { document.documentElement.classList.toggle('mwa-typing', open); },
    onBack,
};
post('start'); // the config above is as old as the last registration, so the app answers with the current one
const configured = [];
const onConfig = (fn) => { const safe = guard(fn); configured.push(safe); safe(); };

function feature(name, { needs, when, on, off, update }) {
    const state = { on: false, missing: [], errors: 0 }, flag = 'mwa-f-' + name;
    features.set(name, state);
    const timers = new Map();
    function cancel(key) {
        clearTimeout(timers.get(key));
        timers.delete(key);
    }
    const resetTimers = () => { for (const key of timers.keys()) cancel(key); };
    function stop(reason) {
        resetTimers();
        if (state.on) {
            state.on = false;
            document.documentElement.classList.remove(flag);
            guard(off)();
        }
        if (reason) console.warn('[MWI app] ' + name + ' is off: ' + reason);
    }
    function check(expired) {
        if (state.errors >= 3 || !document.documentElement) return;
        try {
            state.missing = [];
            if (when && !when()) { stop(); return; }
            const found = {};
            for (const [key, need] of Object.entries(needs)) {
                found[key] = typeof need === 'function' ? need() : $(need);
                if (!found[key]) state.missing.push(key);
                else if (timers.has(key)) cancel(key);
            }
            if (state.missing.length) {
                if (!state.on) return;
                const page = $(cls('GamePage_gamePanel'));
                if (!page || !shown(page)) { resetTimers(); return; }
                if (state.missing.includes(expired)) { stop('missing ' + state.missing.join(', ')); return; }
                // Give each missing element its own grace period, even if the page goes quiet.
                for (const key of state.missing) if (!timers.has(key)) timers.set(key, setTimeout(() => check(key), 3000));
                return;
            }
            if (!state.on) {
                state.on = true;
                document.documentElement.classList.add(flag);
                on(found);
            }
            if (update) update(found);
        } catch (e) {
            state.errors++;
            stop(String(e));
        }
    }
    watch(check);
    onConfig(check);
    return guard(() => check());
}

// Tells the app what is on screen, so the splash ends exactly when there is something to see
let stage = '';
watch(() => {
    const now = $(cls('GamePage_gamePanel')) && $(cls('NavigationBar_navigationLink')) ? 'game'
        : $('[class*="CharacterSelectPage_"]') ? 'characters'
        : $('[class*="HomePage_"],[class*="AuthComponent_"]') ? 'login' : '';
    if (now && now !== stage) { stage = now; post('stage', { stage }); }
});
