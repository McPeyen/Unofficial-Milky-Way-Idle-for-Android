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
let watchTimer = 0, watchEvery = 200; // the floating window makes it slower
function runWatchers() { watchTimer = 0; for (const fn of watchers) fn(); }
const soon = () => { if (!watchTimer) watchTimer = setTimeout(runWatchers, watchEvery); };
const watch = (fn) => { watchers.push(guard(fn)); soon(); };
whenRoot(() => new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true }));

// The game's server messages, read as the game reads them. Nothing is ever sent.
const GAME_SOCKET = /^wss?:\/\/api(-test)?\.milkywayidle(cn)?\.com\/ws/;
const listeners = {};
const onMessage = (type, fn) => { (listeners[type] = listeners[type] || []).push(guard(fn)); };
let gameSocket = null, isResting = false; // see app.rest()
(() => {
    const seen = new WeakSet(), desc = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data'), read = desc.get;
    Object.defineProperty(MessageEvent.prototype, 'data', Object.assign({}, desc, {
        get() {
            const value = read.call(this);
            try {
                const socket = this.currentTarget || this.target;
                if (typeof value === 'string' && !seen.has(this) && socket && typeof socket.url === 'string' && GAME_SOCKET.test(socket.url)) {
                    seen.add(this);
                    gameSocket = socket;
                    if (isResting) { isResting = false; socket.close(); } // it was still on its way when the rest began
                    const m = /"type"\s*:\s*"([a-z_]+)"/.exec(value.slice(0, 120)), fns = m && listeners[m[1]];
                    if (fns) setTimeout(guard(() => { const msg = JSON.parse(value); for (const fn of fns) fn(msg); }), 0);
                }
            } catch (e) { /* never disturb the game */ }
            return value;
        },
    }));
})();

// Back closes the topmost thing, one at a time. Sheets and what the game opens are known to openLayers(); anything else
// registers a function that returns true when it closed something, and its z-index, so that its turn comes at its height.
// Below 0 it comes after everything else, for a place on the page itself.
const backHandlers = [];
const onBack = (fn, z = 160) => backHandlers.push({ run: guard(fn), z });

const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
/**
 * Presses something of the game's. Whatever the game sends within moments of a scripted click, without a real tap, it marks
 * as automated, and rightly so. What asks the server is therefore only pressed in answer to the player's own event for
 * exactly that, which is passed along: see go() and QUIET in layout.js. docs/what-we-press.md lists every press,
 * tools/bench/tap.test.mjs keeps watch.
 */
const press = (e) => { if (typeof e.click === 'function') e.click(); else e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
/** New contents. replaceChildren() came with Chrome 86. */
const refill = (e, ...nodes) => { e.textContent = ''; e.append(...nodes); };

/** The game's dialogs and item menus come from a library that closes the top one on Escape. For a question that means no. */
const escape = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

// ── who is on top ──
// The one place that knows. Back, the finger on a sheet, a tap beside it and the sheets themselves all ask here.
const MENU = '.MuiTooltip-popperInteractive:has(>.MuiTooltip-tooltip>*)'; // choices; plain information is not interactive
const NOTE = `.MuiTooltip-popper:not(${MENU})`;
/** The same as NOTE without :has(), which throws in page views older than Chrome 105. Back needs this one. */
const isInfo = (e) => e.matches('.MuiTooltip-popper') && !(e.matches('.MuiTooltip-popperInteractive') && $(':scope>.MuiTooltip-tooltip>*', e));
const WINDOWS = ['_modalContainer', '_marketplaceModalContainer', 'QuestModal_open'].map(cls).join();
const layers = []; // our open sheets: { find, close }, see slider()
const leaving = new Set(); // still sliding out, but no longer there for anybody who asks
let slideOut = null; // (layer) => true: dialogs.js lets the game's own slide out before they are closed
let readsWhispers = () => false; // chat.js: would a click in the game's chat mark whispers as read just now?
/** A window of the chat passes clicks on to the chat. While that would mark whispers as read, only the player's own tap closes it. */
const isPlayersOwn = (e) => !!e.closest(cls('Chat_chat')) && readsWhispers();

/** The z-indexes from the outside in: what is nested in a window lies over it, whatever its own number says */
const heightOf = (e) => { const z = []; for (let n = e; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n), i = parseInt(s.zIndex, 10); if (i && s.position !== 'static') z.unshift(i); } return z; };
function byHeight(a, b) {
    for (let i = 0; i < Math.max(a.z.length, b.z.length); i++) { const d = (a.z[i] ?? -1e9) - (b.z[i] ?? -1e9); if (d) return d; }
    return a.e.compareDocumentPosition(b.e) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}
/** What lies over the page, lowest first: { e, z, own, isNote }. own is the entry in layers for a sheet of ours. A note explains something and covers nothing. */
function openLayers() {
    const game = $$(`.MuiModal-root,.MuiTooltip-popper,${WINDOWS}`).filter((e) => !leaving.has(e) && shown(e)).map((e) => ({ e, isNote: isInfo(e) }));
    const ours = layers.map((own) => ({ e: own.find(), own })).filter(({ e }) => e);
    return [...game, ...ours].map((layer) => Object.assign(layer, { z: heightOf(layer.e) })).sort(byHeight);
}
const topLayer = () => openLayers().filter((layer) => !layer.isNote).pop();

/** Closes this one and nothing under it, the way the game would */
function closeLayer({ e, own, isNote }) {
    if (own) { own.close(); return true; }
    if (isPlayersOwn(e)) return true; // and nothing under it either
    if (isNote) { // Escape would take an open menu along
        const about = e.firstElementChild && $(`[aria-describedby="${CSS.escape(e.id)}"]`);
        if (about) about.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); else escape(document);
        return true;
    }
    if (e.matches('.MuiModal-root')) { escape($('[tabindex]', e) || e); return true; }
    if (e.matches('.MuiTooltip-popper')) { escape(document); return true; }
    const close = $$('[class*="loseButton__"]', e).find(shown) || $$('[class*="_background__"]', e).find(shown);
    if (close) press(close);
    return !!close;
}
function closeTop(top = openLayers().pop()) {
    return !!top && ((!top.own && !top.isNote && !!slideOut && slideOut(top)) || closeLayer(top));
}
function closeNavigation() {
    const overlay = $(`${cls('NavigationBar_expanded')} ${cls('NavigationBar_navOverlay')}`);
    if (overlay) press(overlay);
    return !!overlay;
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
    const panels = scriptLayers().filter(isOpen).map((e) => ({ e, z: heightOf(e) })).sort(byHeight).reverse();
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
        const top = guard(openLayers)()?.pop(), height = top ? top.z[0] || 0 : -1, last = backHandlers.filter(({ z }) => z < 0).sort((a, b) => b.z - a.z);
        for (const { run, z } of backHandlers) if (z > height && run()) return true;
        return [() => closeScriptPanel(true), () => closeTop(top), closeNavigation, () => closeScriptPanel(false)].some((close) => guard(close)() === true) ||
            last.some(({ run }) => run() === true);
    },
    /**
     * Called when no screen of the app has been up for a minute, with all timers of the page standing still. Closes the game's
     * connection, so that no more messages come. The game notices, and connects again as soon as its timers go on.
     */
    rest() {
        if (!document.hidden) return;
        isResting = !gameSocket || gameSocket.readyState > 1;
        if (!isResting) gameSocket.close();
    },
    /** Is there nothing left but to load the page again? While the game connects by itself, its message has no button. */
    isLost() {
        const says = $(cls('GamePage_connectionMessage'));
        return says ? !!$('button', says) : location.pathname === '/game' && !$(cls('GamePage_gamePanel'));
    },
    /** Called when a setting changes in the app, so it applies without a reload */
    configure(next) { Object.assign(config, next); for (const fn of configured) fn(); },
    /** Called when the keyboard opens or closes */
    keyboard(open) { document.documentElement.classList.toggle('mwa-typing', open); },
    onBack,
};
addEventListener('visibilitychange', () => { if (!document.hidden) isResting = false; });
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
