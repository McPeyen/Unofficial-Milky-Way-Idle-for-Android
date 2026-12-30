// The game's real client on this PC, with a made-up server. See README.md.
//   import { open } from './bench.mjs';
//   const g = await open({ view: 'phone', page: 'combat', config: { theme: 'nebula' }, scripts: ['milky-way-animated'] });
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answer, GAME, GAME_PATH, startScripts } from './files.mjs';

const BROWSER = [process.env.BENCH_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((f) => f && fs.existsSync(f));
export const VIEWS = { phone: [393, 780], small: [360, 640], land: [851, 360], landwide: [915, 412], fold: [840, 760], tablet: [1280, 752] };
const MAX_PAGES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser = null, opened = 0;
const queue = [];

async function launch() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwi-bench-'));
    // Second fence next to the one in open(): no host name resolves in this browser, so not even a stray socket gets out
    const child = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-component-update', '--mute-audio', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--ignore-gpu-blocklist', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const url = await new Promise((resolve, reject) => {
        let text = '';
        const late = setTimeout(() => reject(new Error('The browser did not start: ' + text)), 20000);
        child.stderr.on('data', (d) => { text += d; const m = /DevTools listening on (ws:\S+)/.exec(text); if (m) { clearTimeout(late); resolve(m[1]); } });
        child.once('error', reject);
    });
    const socket = new WebSocket(url), waiting = new Map(), subscribers = new Map();
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    socket.onmessage = (event) => {
        const m = JSON.parse(event.data), call = waiting.get(m.id);
        if (call) { waiting.delete(m.id); if (m.error) call.reject(new Error(`${call.method}: ${m.error.message}`)); else call.resolve(m.result); } else if (subscribers.has(m.sessionId)) subscribers.get(m.sessionId)(m);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject, method }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    process.once('exit', kill);
    return {
        send, subscribers,
        async close() {
            const gone = new Promise((r) => child.once('exit', r));
            send('Browser.close').catch(() => 0);
            await Promise.race([gone, sleep(3000)]); kill(); process.off('exit', kill);
            for (let i = 0; i < 25; i++) try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(200); }
        },
    };
}

/** Ends the browser. Tests and scripts that call open() call this once at the end. */
export async function shutdown() { const b = browser; browser = null; if (b) await (await b).close(); }

/** Words like Header_avatar stand for the class of that stem, everything else is an ordinary selector */
export const css = (sel) => sel.split(' ').map((word) => (/^[A-Z]\w+_\w+$/.test(word) ? `[class*="${word}__"]` : word)).join(' ');

const shownJs = (sel) => `[...document.querySelectorAll(${JSON.stringify(css(sel))})].find(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&getComputedStyle(e).visibility!=='hidden'})`;
const click = (sel, at = 0) => async (g) => { const all = shownJs(sel).replace('.find(', '.filter('); await g.until(`!!${all}.at(${at})`, 3000); await g.ev(`${all}.at(${at}).click()`); };
const tab = (at) => click('GamePage_mainPanel TabsComponent_tabsContainer button', at);
/** In the new frame the header and the chat wait behind a button of ours: #mwa-top upright, #mwa-now on its side */
const bring = (sel, button) => async (g) => { if (await g.ev(`!${shownJs(sel)}&&!!${shownJs(button)}`)) { await click(button)(g); await g.settle(600); } };
const header = async (g) => { await bring('QueuedActions_queuedActions', '#mwa-now')(g); await bring('QueuedActions_queuedActions', '#mwa-top .purse')(g); }, chat = bring('ChatMessage_clickable', '#mwa-bar button:nth-last-child(2)');
/** How a page is reached: the name of its icon in the game's navigation, then what else has to happen */
const PAGES = {
    combat: ['combat', async (g) => { await g.ev('__bench.fight.on||__bench.fight.start()'); await tab(-1)(g); }],
    zones: ['combat', async (g) => { await tab(0)(g); }],
    zone: ['combat', async (g) => { await tab(0)(g); await click('CombatPanel_combatPanel SkillAction_skillAction')(g); }],
    inventory: ['loot'], lootlog: ['loot_tracker'], cowbells: ['cowbell_store'],
    item: ['loot', click('Item_clickable', 4)], // the menu of an item in the bag
    action: ['milking', click('SkillAction_skillAction')], // the dialog that starts an action
    room: ['house', click('HousePanel_houseRoom')],
    dictionary: ['loot', async (g) => { await click('Item_clickable', 8)(g); await g.ev(`[...document.querySelectorAll('[class*="Item_actionMenu__"] button')].find(b=>/dictionary|字典|词典|图鉴/i.test(b.textContent)).click()`); }],
    orderbook: ['marketplace', click('MarketplacePanel_marketItems Item_clickable')],
    options: ['settings', tab(1)], // the tab our own entries are added to
    avatar: ['', async (g) => { const face = await g.box('#mwa-top .face'); if (!face) await header(g); await click(face ? '#mwa-top .face' : 'Header_avatar')(g); }], // the menu of the character
    profile: ['', (g) => g.ev(`__bench.say({type:'profile_shared',profile:__bench.profile('Benchy')})`)],
    header: ['', header], // the full header
    queue: ['', async (g) => { await header(g); await click('QueuedActions_queuedActions')(g); }],
    chatmenu: ['', async (g) => { await chat(g); await click('ChatMessage_clickable', -1)(g); }], // the menu of a player in the chat
    opened: ['loot', (g) => g.ev('__bench.opened()')], // what was in a chest
    offline: ['', (g) => g.ev('__bench.welcomeBack()')], // the greeting after a night away
    more: ['', click('#mwa-bar button:last-child')], // our own sheet, only up to 768 px
};
export const pages = ['milking', 'combat', 'zones', 'zone', 'inventory', 'item', 'dictionary', 'action', 'marketplace', 'orderbook', 'foraging', 'cheesesmithing', 'alchemy', 'enhancing', 'tasks', 'labyrinth', 'shop', 'cowbells', 'lootlog', 'house', 'room', 'guild', 'social', 'achievements', 'leaderboard', 'settings', 'options', 'avatar', 'header', 'profile', 'queue', 'chatmenu', 'opened', 'offline', 'more'];

/** What is the same in this browser and on a phone (phone.mjs). g brings ev and settle. */
export function shared(g) {
    const { ev, settle } = g;
    /** Until an expression is true. Fails with its text after a while. */
    async function until(code, ms = 8000) {
        const end = Date.now() + ms;
        for (;;) {
            const value = await ev(code).catch(() => false);
            if (value) return value;
            if (Date.now() > end) throw new Error(`Waited ${ms} ms in vain for: ${code}`);
            await sleep(40);
        }
    }
    async function point(target) {
        if (Array.isArray(target)) return { x: target[0], y: target[1] };
        const at = await ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(css(target))})].find(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&getComputedStyle(e).visibility!=='hidden'});if(!e)return null;let r=e.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth){e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});r=e.getBoundingClientRect()}return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
        if (!at) throw new Error('Nothing to touch: ' + target);
        return at;
    }
    return {
        until, point,
        async goto(name) {
            const [key, then] = PAGES[name] || [name];
            // What lies over the page goes first, as a player would do it
            for (let i = 0; i < 4 && await ev(`!!(window.__mwiApp&&[...document.querySelectorAll('.MuiModal-root,.MuiTooltip-popper,#mwa-sheet.open,[class*="_modalContainer__"],[class*="QuestModal_open__"],[class*="Header_avatarMenu__"]')].some(e=>e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility!=='hidden')&&__mwiApp.back())`); i++) await sleep(250);
            if (key) {
                const found = await ev(`(()=>{const link=[...document.querySelectorAll(${JSON.stringify(css('NavigationBar_navigationLink'))})].find(l=>[...l.querySelectorAll('use')].some(u=>(u.getAttribute('href')||'').endsWith('#${key}')));if(link)link.click();return !!link})()`);
                if (!found) throw new Error('No such page: ' + name);
                await settle(60);
            }
            if (then) await then(g);
            await settle();
            if (!await ev(`!!document.querySelector(${JSON.stringify(css('GamePage_gamePage'))})`)) throw new Error('The game crashed on this page: ' + (await ev('document.body.innerText')).split('\n').slice(2, 6).join(' '));
            g.page = name;
            return g;
        },
        say: (message) => ev(`__bench.say(${JSON.stringify(message)})`),
        configure: async (next) => { await ev(`__mwiApp.configure(${JSON.stringify(next)})`); await settle(); },
        /** The box of the first visible match, or null */
        box: (sel) => ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(css(sel))})].find(e=>{const r=e.getBoundingClientRect();return r.width&&r.height});if(!e)return null;const r=e.getBoundingClientRect(),n=v=>Math.round(v*10)/10;return{x:n(r.x),y:n(r.y),w:n(r.width),h:n(r.height)}})()`),
    };
}

export async function open({ view = 'phone', page = '', config, scripts = [], action, storage, lang, patch, first = '', dpr = 2, wait = true } = {}) {
    if (opened >= MAX_PAGES) await new Promise((r) => queue.push(r));
    opened++;
    let done = false;
    const release = () => { if (done) return; done = true; opened--; const next = queue.shift(); if (next) next(); };
    try { return await openPage({ view, page, config, scripts, action, storage, lang, patch, first, dpr, wait, release }); } catch (e) { release(); throw e; }
}

async function openPage({ view, page, config, scripts, action, storage, lang, patch, first, dpr, wait, release }) {
    browser = browser || launch();
    const { send, subscribers } = await browser;
    const sizeOf = (v) => (Array.isArray(v) ? v : VIEWS[v]) || (() => { throw new Error('No such view: ' + v); })();
    let [width, fullHeight] = sizeOf(view);
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const errors = [], blocked = [], log = [];
    let busy = 0, last = Date.now(), closed = false;

    const source = (trace, url) => { const at = trace && trace.callFrames.find((f) => f.url); return ((at && at.url) || url || '').split('/').pop().split('?')[0]; };
    const problem = (text, trace, url) => errors.push({ text, from: source(trace, url) });
    async function serve({ requestId, request }) {
        const url = new URL(request.url);
        busy++;
        try {
            const found = url.origin === GAME && request.method === 'GET' ? await answer(url) : null;
            if (!found) { blocked.push(request.url); await s('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); return; }
            const headers = [['content-type', found.type], ['cache-control', url.pathname.startsWith('/static/') ? 'max-age=86400' : 'no-store']].map(([name, value]) => ({ name, value }));
            await s('Fetch.fulfillRequest', { requestId, responseCode: found.status, responseHeaders: headers, body: found.body.toString('base64') });
        } catch (e) {
            if (closed) return;
            blocked.push(`${request.url} (${e.message})`);
            await s('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => 0);
        } finally { busy--; last = Date.now(); }
    }
    subscribers.set(sessionId, ({ method, params }) => {
        if (method === 'Fetch.requestPaused') serve(params);
        else if (method === 'Runtime.consoleAPICalled') { const text = params.args.map((a) => a.value ?? a.description ?? '').join(' '); log.push(`${params.type}: ${text}`); if (params.type === 'error') problem(text, params.stackTrace); }
        else if (method === 'Runtime.exceptionThrown') { const d = params.exceptionDetails; problem((d.exception && d.exception.description) || d.text, d.stackTrace, d.url); }
    });

    const size = (height) => s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: true, screenWidth: width, screenHeight: fullHeight, screenOrientation: width > fullHeight ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
    // Fetch.enable comes first: from then on nothing leaves this page without going through serve()
    await Promise.all([s('Fetch.enable', { patterns: [{ urlPattern: '*' }] }), s('Page.enable'), s('Runtime.enable'), size(fullHeight), s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }), s('Emulation.setFocusEmulationEnabled', { enabled: true }),
        s('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 13; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36', platform: 'Linux armv8l' })]);
    const [server, ...ours] = startScripts({ config, scripts, action, storage, lang, patch });
    for (const code of [server, first, ...ours]) if (code) await s('Page.addScriptToEvaluateOnNewDocument', { source: code });

    async function ev(code) {
        const r = await s('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true, replMode: false });
        if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
        return r.result.value;
    }
    /** Until pictures are there and our watchers, which run 5 times a second, have had their turn */
    async function settle(ms = 260) {
        await sleep(ms);
        for (const end = Date.now() + 8000; Date.now() < end && (busy || Date.now() - last < 60);) await sleep(20);
        await ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))');
    }
    const touch = (type, at) => s('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });

    const g = {
        ev, settle, errors, blocked, log, view, width, height: fullHeight, send: s,
        /** Problems that come from our own modules, not from the game or a script */
        get ours() { return errors.filter((e) => e.from === 'mods.js' || /\[MWI app\]/.test(e.text)); },
        native: [],
        async tap(target) { const at = await point(target); await touch('touchStart', at); await touch('touchEnd'); await settle(120); },
        async hold(target, ms = 600) { const at = await point(target); await touch('touchStart', at); await sleep(ms); await touch('touchEnd'); await settle(120); },
        /** from and to are [x, y] or selectors. stay leaves the finger on the screen; g.lift() takes it off. */
        async swipe(from, to, { ms = 160, stay = false } = {}) {
            const a = await point(from), b = await point(to), steps = Math.max(4, Math.round(ms / 16));
            await touch('touchStart', a);
            for (let i = 1; i <= steps; i++) { await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }); await sleep(ms / steps); }
            if (!stay) await g.lift();
        },
        async lift() { await touch('touchEnd'); await settle(120); },
        /** The app makes the page shorter while the keyboard is up */
        async keyboard(isOpen) { await size(isOpen ? Math.round(fullHeight - Math.min(300, fullHeight * 0.55)) : fullHeight); await ev(`window.__mwiApp&&__mwiApp.keyboard(${!!isOpen})`); await settle(); },
        /** Turns the phone: the page stays open and changes its size */
        async turn(to) { [width, fullHeight] = sizeOf(to); Object.assign(g, { view: to, width, height: fullHeight }); await size(fullHeight); await settle(); },
        back: async () => { const did = await ev('!!(window.__mwiApp&&__mwiApp.back())'); await settle(); return did; },
        async shot(file) { const { data } = await s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }); const png = Buffer.from(data, 'base64'); if (file) { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); fs.writeFileSync(file, png); } return png; },
        async close() { if (closed) return; closed = true; subscribers.delete(sessionId); await send('Target.closeTarget', { targetId }).catch(() => 0); await send('Target.disposeBrowserContext', { browserContextId }).catch(() => 0); release(); },
    };
    Object.assign(g, shared(g));
    const { until, point } = g;
    // g.native is filled as messages come, so that a test can look at it without asking the page
    await s('Runtime.addBinding', { name: '__benchNative' });
    const before = subscribers.get(sessionId);
    subscribers.set(sessionId, (m) => { if (m.method === 'Runtime.bindingCalled' && m.params.name === '__benchNative') g.native.push(JSON.parse(m.params.payload)); else before(m); });

    await s('Page.navigate', { url: GAME + GAME_PATH });
    if (wait) {
        try { await until(`!!document.querySelector('[class*="NavigationBar_navigationLink__"]')`, 15000); } catch (e) { const why = errors.map((x) => x.text).join('\n').slice(0, 1500); await g.close(); throw new Error(`The game did not come up.\n${why || e.message}`); }
        await settle();
        if (page) await g.goto(page);
    }
    return g;
}
