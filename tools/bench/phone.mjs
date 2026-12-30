// The made-up server of the bench behind the real app on a real phone. See README.md.
//   node tools/bench/phone.mjs smoke
//   node tools/bench/phone.mjs measure --scene=fight --view=phone --minutes=1 [--effects=off]
//   import { start } from './phone.mjs'; const g = await start(); await g.goto('combat'); await g.close();
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { pages, shared } from './bench.mjs';
import { answer, GAME, GAME_PATH, startScripts } from './files.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '../..');
const ADB = [process.env.BENCH_ADB, path.join(process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk'), 'platform-tools/adb.exe')].find((f) => f && fs.existsSync(f)) || 'adb';
const APK = process.env.BENCH_APK || path.join(ROOT, 'app/build/outputs/apk/debug/app-debug.apk'); // another one to compare: a copy next to its output-metadata.json
export const NAMES = 'com.mcpeyen.unofficialmilkywayidle', APP = NAMES + '.trial'; // never the .dev app: somebody may be using that one
const MAIN = `${APP}/${NAMES}.MainActivity`;
const PORT = Number(process.env.BENCH_PORT) || 4401;
const OUT = path.join(HERE, 'out/phone');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const run = (args, input) => new Promise((resolve, reject) => {
    const child = execFile(ADB, args, { encoding: 'buffer', maxBuffer: 1 << 28, timeout: 120000 }, (e, out, err) => (e ? reject(new Error(`adb ${args.join(' ').slice(0, 120)}: ${err.toString().trim() || out.toString().trim() || e.message}`)) : resolve(out)));
    if (input !== undefined) child.stdin.end(input);
});
let serial = process.env.BENCH_PHONE;
async function adb(...args) {
    if (!serial) {
        const found = (await run(['devices'])).toString().split('\n').map((l) => l.trim().split('\t')).filter((l) => l[1] === 'device').map((l) => l[0]);
        if (found.length !== 1) throw new Error(`Connect one phone, or name one in BENCH_PHONE. Found: ${found.join(', ') || 'none'}`);
        serial = found[0];
    }
    return run(['-s', serial, ...args]);
}
export const shell = async (command) => (await adb('shell', command)).toString().replace(/\r/g, '');

/** The app's views with their place on the screen. Works while the page moves, which uiautomator does not. */
async function views() {
    const stack = [], found = [];
    for (const line of (await shell(`dumpsys activity ${MAIN}`)).split('\n')) {
        const m = /^(\s+)([\w.$]+)\{\w+ (\S)\S* \S+ (-?\d+),(-?\d+)-(-?\d+),(-?\d+)(?:[^}]* app:id\/(\w+))?/.exec(line);
        if (!m) continue;
        const depth = m[1].length, [left, top, right, bottom] = m.slice(4, 8).map(Number);
        while (stack.length && stack.at(-1).depth >= depth) stack.pop();
        const parent = stack.at(-1), view = { depth, type: m[2], id: m[8], shown: m[3] === 'V' && (!parent || parent.shown), x: left + (parent ? parent.x : 0), y: top + (parent ? parent.y : 0), w: right - left, h: bottom - top };
        stack.push(view); found.push(view);
    }
    return found;
}

// ── pictures ──
/** Bare pixels, packed on the phone because the cable is the slow part. half: every 2 x 2 pixels become one. */
async function grab(half = true) {
    const raw = zlib.gunzipSync(await adb('exec-out', 'screencap | gzip -1')), W = raw.readUInt32LE(0), H = raw.readUInt32LE(4), from = raw.length - W * H * 4;
    if (from < 12) throw new Error('No picture of the screen');
    const n = half ? 2 : 1, w = Math.floor(W / n), h = Math.floor(H / n), data = Buffer.alloc(w * h * 3);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = from + (y * W + x) * 4 * n;
        for (let c = 0; c < 3; c++) data[o++] = half ? (raw[i + c] + raw[i + 4 + c] + raw[i + W * 4 + c] + raw[i + W * 4 + 4 + c]) >> 2 : raw[i + c];
    }
    return { w, h, data };
}
function png({ w, h, data }) {
    const rows = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) data.copy(rows, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
    const chunk = (name, body) => { const b = Buffer.concat([Buffer.from(name), body]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(body.length); sum.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([size, b, sum]); };
    const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}
/** Several pictures side by side, to look through them quickly */
function sheet(list, across) {
    const w = Math.max(...list.map((p) => p.w)) + 8, h = Math.max(...list.map((p) => p.h)) + 8, W = w * across, H = h * Math.ceil(list.length / across), data = Buffer.alloc(W * H * 3, 90);
    list.forEach((p, i) => { for (let y = 0; y < p.h; y++) p.data.copy(data, ((Math.floor(i / across) * h + y) * W + (i % across) * w) * 3, y * p.w * 3, (y + 1) * p.w * 3); });
    return png({ w: W, h: H, data });
}
const save = (file, body) => { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); fs.writeFileSync(file, body); };

// ── the app ──
const offline = async () => /Active default network: none/.test(await shell('dumpsys connectivity | grep "Active default network"'));
const sandboxes = async () => (await shell('ps -A -o PID,NAME | grep sandboxed_process; true')).split('\n').map((l) => Number(l.trim().split(/\s+/)[0])).filter(Boolean);

async function install() {
    if (!fs.existsSync(APK)) throw new Error('Build the app first: ./gradlew :app:assembleDebug -PdevName=trial');
    const meta = JSON.parse(fs.readFileSync(path.join(path.dirname(APK), 'output-metadata.json'), 'utf8'));
    if (meta.applicationId !== APP) throw new Error(`The build is ${meta.applicationId}. Build it with -PdevName=trial`);
    const mine = crypto.createHash('md5').update(fs.readFileSync(APK)).digest('hex');
    const there = await shell(`p=$(pm path ${APP} | head -1 | cut -d: -f2); [ -n "$p" ] && md5sum $p; true`);
    if (!there.startsWith(mine)) await adb('install', '-r', '-t', APK);
}

/**
 * Starts the app from scratch, waits for its offline screen, puts the made-up server behind its page and presses Retry.
 * What comes back works like open() of bench.mjs, only that fingers, Back and the keyboard are the phone's own.
 * effects: false starts without userscripts. scripts: files to run instead of the app's own, to compare versions without a build. motion: true shows the page's animations even if the phone has them switched off. settings: the app's own, by their keys in AppSettings.kt.
 * The app starts in Classic View. Mobile View is chosen as a player does it, with a tap on the card, unless settings names mobile_view or view_offered. onCard(g) runs while the card is up.
 */
export async function start({ page = '', effects = true, scripts = [], settings = {}, action, storage, lang, patch, motion = false, onOffline, onCard } = {}) {
    if (!await offline()) throw new Error('The phone is online. This is for a phone without network, so that nothing can reach the game.');
    await install();
    await shell(`am force-stop ${APP}; pm clear ${APP}`);
    const text = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const wanted = Object.entries({ asked_for_notifications: true, sound_offered: true, last_game: GAME + GAME_PATH, ...('mobile_view' in settings ? { view_offered: true } : {}), ...settings }).map(([k, v]) => (typeof v === 'string' ? `<string name="${k}">${text(v)}</string>` : `<${typeof v === 'boolean' ? 'boolean' : 'int'} name="${k}" value="${v}" />`));
    await run(['-s', serial, 'exec-in', `run-as ${APP} sh -c 'mkdir -p shared_prefs; cat > shared_prefs/app_settings.xml'`], `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>${wanted.join('')}</map>\n`);
    await shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
    const before = await sandboxes();
    if (scripts.length) effects = false;
    const front = () => shell(`am start -n ${MAIN} ${effects ? '-a android.intent.action.MAIN -c android.intent.category.LAUNCHER' : `-a ${NAMES}.WITHOUT_SCRIPTS`}`);
    await front();
    const wait = async (what, test, ms = 15000) => { for (const end = Date.now() + ms; ;) { const got = await test(); if (got) return got; if (Date.now() > end) throw new Error('Waited in vain for ' + what); await sleep(150); } };
    const pid = Number(await wait('the app', async () => (await shell(`pidof ${APP}; true`)).trim()));
    const retry = await wait('the offline screen', async () => (await views()).find((v) => v.id === 'shell_primary' && v.shown && v.w));
    await sleep(500);
    if (onOffline) await onOffline();
    await adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);

    const errors = [], blocked = [], log = [], waiting = new Map(), hears = new Map();
    let busy = 0, last = Date.now(), closed = false, id = 0, lost = null, view = 'phone', place = null;
    const target = await wait('the page', async () => (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page' && t.webSocketDebuggerUrl));
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('No connection to the page')); });
    const s = (method, params = {}) => new Promise((resolve, reject) => { if (lost) return reject(lost); waiting.set(++id, { resolve, reject, method }); socket.send(JSON.stringify({ id, method, params })); });
    socket.onclose = () => { lost = new Error('The page is gone'); for (const w of waiting.values()) w.reject(lost); waiting.clear(); };

    const problem = (words, trace, url) => { const at = trace && trace.callFrames.find((f) => f.url); errors.push({ text: words, from: ((at && at.url) || url || '').split('/').pop().split('?')[0] }); };
    async function serve({ requestId, request }) {
        const url = new URL(request.url);
        busy++;
        try {
            const found = url.origin === GAME && request.method === 'GET' ? await answer(url, { font: false }) : null;
            if (!found) { blocked.push(request.url); await s('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); return; }
            const headers = [['content-type', found.type], ['cache-control', url.pathname.startsWith('/static/') ? 'max-age=86400' : 'no-store']].map(([name, value]) => ({ name, value }));
            await s('Fetch.fulfillRequest', { requestId, responseCode: found.status, responseHeaders: headers, body: found.body.toString('base64') });
        } catch (e) {
            if (closed || lost) return;
            blocked.push(`${request.url} (${e.message})`);
            await s('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => 0);
        } finally { busy--; last = Date.now(); }
    }
    socket.onmessage = (event) => {
        const { id: to, method, params, result, error } = JSON.parse(event.data), call = waiting.get(to);
        if (call) { waiting.delete(to); if (error) call.reject(new Error(`${call.method}: ${error.message}`)); else call.resolve(result); }
        else if (method === 'Fetch.requestPaused') serve(params);
        else if (method === 'Runtime.consoleAPICalled') { const words = params.args.map((a) => a.value ?? a.description ?? '').join(' '); log.push(`${params.type}: ${words}`); if (params.type === 'error') problem(words, params.stackTrace); }
        else if (hears.has(method)) hears.get(method)(params);
        else if (method === 'Runtime.exceptionThrown') { const d = params.exceptionDetails; problem((d.exception && d.exception.description) || d.text, d.stackTrace, d.url); }
    };

    async function ev(code) {
        const r = await s('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
        return r.result.value;
    }
    async function settle(ms = 260) {
        await sleep(ms);
        for (const end = Date.now() + 8000; Date.now() < end && (busy || Date.now() - last < 60);) await sleep(20);
        // There is no animation frame while the app is in the background
        await ev('new Promise(r=>{requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)));setTimeout(r,1000)})');
    }
    /** A point of the page on the screen, in pixels */
    async function onScreen(what) {
        const at = await g.point(what);
        if (!place) { const web = (await views()).find((v) => /WebView$/.test(v.type) && v.w); place = { x: web.x, y: web.y, dpr: await ev('devicePixelRatio') }; }
        return [Math.round(place.x + at.x * place.dpr), Math.round(place.y + at.y * place.dpr)];
    }
    const hook = (extra) => shell(`am broadcast -a ${NAMES}.BENCH -p ${APP} ${extra}`);

    const g = {
        ev, settle, errors, blocked, log, native: [], send: s, pid, views, front,
        get view() { return view; },
        get ours() { return errors.filter((e) => /\[MWI app\]/.test(e.text)); },
        /** For one kind of message of DevTools */
        on: (method, fn) => hears.set(method, fn),
        /** The process that runs the page */
        async renderer() { return (await sandboxes()).filter((p) => !before.includes(p)).pop(); },
        async tap(what) { const [x, y] = await onScreen(what); await shell(`input tap ${x} ${y}`); await settle(120); },
        async hold(what, ms = 600) { const [x, y] = await onScreen(what); await shell(`input swipe ${x} ${y} ${x} ${y} ${ms}`); await settle(120); },
        /** The finger always leaves the screen at the end: adb cannot keep it there */
        async swipe(from, to, { ms = 160 } = {}) { const a = await onScreen(from), b = await onScreen(to); await shell(`input swipe ${a.join(' ')} ${b.join(' ')} ${ms}`); await settle(120); },
        /** Letters, digits and spaces, through the phone's keyboard */
        type: async (words) => { await shell(`input text '${words.replace(/[^\w.,!?-]/g, (c) => (c === ' ' ? '%s' : ''))}'`); await settle(120); },
        /** Through the debug build's BenchHook, so the phone's own setting stays as it is */
        async turn(to) {
            await hook('--es turn ' + to);
            await g.until(to === 'land' ? 'innerWidth>innerHeight' : 'innerWidth<innerHeight');
            view = to; place = null;
            await settle(400);
        },
        /** Loads the game again, with the app's modules as at the start */
        async reload() { await g.ev('void(window.__old=1)'); await s('Page.reload'); await g.until(`!window.__old&&!!document.querySelector('[class*="NavigationBar_navigationLink__"]')`, 40000); await settle(); },
        /** The real Back key. True while the app is still in front. */
        async back() { await shell('input keyevent KEYCODE_BACK'); await sleep(350); return g.inFront(); },
        async home() { await shell('input keyevent KEYCODE_HOME'); await sleep(900); },
        inFront: async () => (await shell('dumpsys activity activities | grep ResumedActivity; true')).includes(APP + '/'),
        /** At half size, unless full. Returns the bare picture. */
        async shot(file, { full = false } = {}) { const picture = await grab(!full); if (file) save(file, png(picture)); return picture; },
        async close() {
            if (closed) return;
            closed = true;
            socket.close();
            await adb('forward', '--remove', `tcp:${PORT}`).catch(() => 0);
            await shell(`am force-stop ${APP}`);
        },
    };
    Object.assign(g, shared(g));
    try {
        // Fetch.enable comes first: from then on the page only gets what serve() gives it
        await Promise.all([s('Fetch.enable', { patterns: [{ urlPattern: '*' }] }), s('Page.enable'), s('Runtime.enable')]);
        for (const source of startScripts({ inApp: true, scripts, action, storage, lang, patch })) await s('Page.addScriptToEvaluateOnNewDocument', { source });
        if (motion) await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
        errors.length = 0;
        const began = Date.now();
        await shell(`input tap ${Math.round(retry.x + retry.w / 2)} ${Math.round(retry.y + retry.h / 2)}`);
        await g.until(`!!document.querySelector('[class*="NavigationBar_navigationLink__"]')`, 40000).catch((e) => { throw new Error(`The game did not come up. ${errors.map((x) => x.text).join('\n').slice(0, 1500) || e.message}`); });
        g.loaded = Date.now() - began;
        await wait('the offline screen to go away', async () => !(await views()).find((v) => v.id === 'shell_overlay' && v.shown), 8000);
        await hook('--ez awake true --es turn phone');
        await settle();
        if (effects && !('mobile_view' in settings || 'view_offered' in settings)) { // a start without scripts is always in Classic View and does not ask
            await g.until(`!!document.getElementById('mwa-view')`, 10000).catch(() => { throw new Error('The card with the two views did not come up'); });
            await sleep(700); // it ignores a tap in its first moments
            if (onCard) await onCard(g);
            await g.tap('#mwa-view button:last-child');
            await g.until(`!document.getElementById('mwa-view')&&document.documentElement.classList.contains('mwa-nav')`, 4000).catch(() => { throw new Error('A tap on Mobile View did not change the layout'); });
            await settle();
        }
        if (page) await g.goto(page);
    } catch (e) { await g.shot(path.join(OUT, 'failed.png')).catch(() => 0); await g.close(); throw e; }
    return g;
}

export const uninstall = () => adb('uninstall', APP);
export const webview = async () => ((await shell('dumpsys webviewupdate')).split('\n').find((l) => /Current WebView package/.test(l)) || '').trim();

const texts = (g) => g.errors.map((e) => `${e.from || 'app'}: ${e.text.slice(0, 300)}`);

// ── smoke ──
async function smoke() {
    const began = Date.now(), checks = [], shots = { phone: [], land: [] };
    fs.rmSync(OUT, { recursive: true, force: true });
    const check = (name, ok, more = '') => { checks.push({ name, ok: !!ok, more }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? '  ' + more : ''}`); };
    const keep = async (view, name, picture) => { save(path.join(OUT, view, name + '.png'), png(picture)); shots[view].push(picture); };
    const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, e.message.split('\n')[0]); } };
    const g = await start({ onOffline: async () => keep('phone', '0-offline', await grab()), onCard: async (page) => keep('phone', '0-views', await page.shot()) });
    const value = `document.querySelector('[class*="Chat_chatInput__"]').value`;
    try {
        check('offline screen, Retry, game', true, `${g.loaded} ms from Retry to the game`);
        check('the card, and a tap on Mobile View', await g.box('#mwa-bar') && !await g.box('#mwa-view'));
        for (const view of ['phone', 'land']) {
            if (view === 'land') await step('turning', async () => { await g.goto('combat'); await g.turn('land'); await keep(view, '0-turned', await g.shot()); check('turning', true, await g.ev('innerWidth+" x "+innerHeight')); await g.reload(); });
            for (const page of pages) {
                if (page === 'more' && !await g.box('#mwa-bar')) continue;
                const had = g.errors.length;
                await step(`${view} ${page}`, async () => { for (let i = 0; i < 3 && await g.ev(`document.documentElement.classList.contains('mwa-head-open')&&__mwiApp.back()`); i++) await sleep(300); await g.goto(page); await keep(view, page, await g.shot()); });
                for (const e of texts(g).slice(had)) check(`${view} ${page}`, false, e);
            }
            await step(`${view} keyboard`, async () => {
                await g.goto('milking');
                await g.ev('window.__mwiApp.chat.open()'); await g.settle(500);
                const high = await g.ev('innerHeight');
                await g.tap('Chat_chatInput');
                await g.until(`document.documentElement.classList.contains('mwa-typing')`, 4000);
                await g.type('hello');
                const low = await g.ev('innerHeight'), box = await g.box('Chat_chatInput'), typed = await g.ev(value);
                await keep(view, 'keyboard', await g.shot());
                check(`${view} keyboard`, low < high && box && box.y >= 0 && box.y + box.h <= low + 1 && /hello$/i.test(typed), `page ${high} -> ${low}, field ${box && box.y} to ${box && box.y + box.h}, text "${typed}"`);
                await g.back(); await g.until(`!document.documentElement.classList.contains('mwa-typing')`, 4000);
                check(`${view} Back closes only the keyboard`, await g.ev('!!window.__mwiApp.chat.isOpen'));
                const stays = await g.back(); await g.until('!window.__mwiApp.chat.isOpen', 3000);
                check(`${view} Back closes the chat`, stays);
            });
        }
        await step('turning back', () => g.turn('phone'));
        await step('item menu', async () => {
            await g.goto('inventory'); await g.tap('Item_clickable');
            const open = await g.box('Item_actionMenu'), stays = await g.back(); await g.settle(400);
            check('a touch opens an item, Back closes it', open && stays && !await g.box('Item_actionMenu'));
        });
        await step('More', async () => {
            await g.tap('#mwa-bar button:last-child'); await g.settle(300);
            const open = await g.box('#mwa-sheet .panel'), stays = await g.back(); await g.settle(400);
            check('a touch opens More, Back closes it', open && stays && !await g.box('#mwa-sheet .panel'));
        });
        await step('scrolling', async () => {
            const top = '[...document.querySelectorAll("*")].filter(e=>e.closest(\'[class*="GamePage_mainPanel__"]\')).reduce((n,e)=>n+e.scrollTop,0)';
            await g.goto('inventory'); const was = await g.ev(top);
            await g.swipe([200, 550], [200, 250], { ms: 200 }); await g.settle(500);
            const now = await g.ev(top);
            check('the page scrolls under the finger', now > was + 50, `${was} -> ${now}`);
        });
        await step('leaving', async () => {
            await g.ev('window.__stillHere=1');
            for (const [name, leave] of [['Back', () => g.back()], ['Home', () => g.home()]]) {
                await leave(); await sleep(600);
                const away = !await g.inFront();
                await g.front(); await sleep(900);
                check(`${name} leaves the app, and the game is still there afterwards`, away && await g.inFront() && await g.ev('window.__stillHere===1') && await g.box('GamePage_gamePage'));
            }
        });
        const health = await g.ev('window.__mwiApp.health()');
        for (const [name, h] of Object.entries(health)) if (h.errors) check('health ' + name, false, JSON.stringify(h));
        console.log('health', Object.entries(health).map(([n, h]) => `${n} ${h.on ? 'on' : 'off'}${h.missing.length ? ` (missing ${h.missing})` : ''}`).join(', '));
        check('no errors of our modules', !g.ours.length, g.ours.map((e) => e.text).join(' | ').slice(0, 600));
        if (g.blocked.length) console.log('stopped requests', [...new Set(g.blocked)].join(' '));
        save(path.join(OUT, 'report.json'), JSON.stringify({ webview: await webview(), checks, health, errors: g.errors, blocked: g.blocked }, null, 1));
    } finally { await g.close(); }
    for (const [view, across, n] of [['phone', 5, 5], ['land', 2, 6]]) for (let i = 0; i < shots[view].length; i += n) save(path.join(OUT, `sheet-${view}-${1 + i / n}.png`), sheet(shots[view].slice(i, i + n), across));
    const bad = checks.filter((c) => !c.ok).length;
    console.log(`${checks.length - bad} ok, ${bad} failed, ${Math.round((Date.now() - began) / 1000)} s. Pictures: ${OUT}`);
    process.exitCode = bad ? 1 : 0;
}

// ── measure ──
/** Counts the gaps between animation frames. The times are those of the screen, exact to a hundredth, so over 34 means more than two of its pictures. */
const PROBE = `(()=>{const p=window.__probe={n:0,slow:0,stuck:0,worst:0,from:performance.now()};let last=0;const tick=(t)=>{if(last){const gap=t-last;p.n++;if(gap>34)p.slow++;if(gap>100)p.stuck++;if(gap>p.worst)p.worst=gap}last=t;requestAnimationFrame(tick)};requestAnimationFrame(tick)})()`;
const READ = `(()=>{const p=window.__probe,now=performance.now(),r={fps:p.n/(now-p.from)*1e3,slow:p.slow,stuck:p.stuck,worst:p.worst};Object.assign(p,{n:0,slow:0,stuck:0,worst:0,from:now});return r})()`;

/** Processor time each process has used so far, in hundredths of a second */
async function ticks(pids) {
    const lines = (await shell(`cat ${pids.map((p) => `/proc/${p}/stat`).join(' ')} /proc/uptime`)).trim().split('\n');
    const used = pids.map((p) => { const line = lines.find((l) => l.startsWith(p + ' ')); if (!line) return NaN; const f = line.slice(line.lastIndexOf(')') + 2).split(' '); return Number(f[11]) + Number(f[12]); });
    return { used, at: Number(lines.at(-1).split(' ')[0]) };
}
const memory = async (pid) => { const m = /TOTAL(?: PSS)?:?\s+(\d+)/.exec(await shell(`dumpsys meminfo ${pid}`)); return m ? Math.round(m[1] / 1024) : NaN; };
async function battery() { const text = await shell('dumpsys battery'), get = (k) => Number((new RegExp(`^\\s*${k}: (\\d+)`, 'm').exec(text) || [])[1]); return { warm: get('temperature') / 10, level: get('level') }; }
/** The pictures Android drew for the app, the page's among them */
async function drawn() {
    const text = await shell(`dumpsys gfxinfo ${APP}`), num = (re) => Number((re.exec(text) || [])[1]);
    const bars = [...((/^HISTOGRAM: (.+)$/m.exec(text) || [])[1] || '').matchAll(/(\d+)ms=(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]), over = (ms) => bars.filter(([at]) => at > ms).reduce((n, [, c]) => n + c, 0);
    return { frames: num(/Total frames rendered: (\d+)/), slow: over(33), stuck: over(100), p50: num(/50th percentile: (\d+)ms/), p95: num(/95th percentile: (\d+)ms/) };
}

export const SCENES = {
    fight: (g) => g.goto('combat'),
    skill: async (g) => { await g.goto('milking'); await g.ev('void setInterval(()=>__bench.finish(),6000)'); },
    float: async (g) => { await g.goto('combat'); await sleep(1500); await g.home(); await g.until('document.documentElement.classList.contains("mwa-float")', 6000).catch(() => { throw new Error('The floating window did not start'); }); },
};
async function measure({ scene = 'fight', view = 'phone', minutes = 1, effects = 'on', motion = '' }) {
    if (!SCENES[scene]) throw new Error('Scenes: ' + Object.keys(SCENES).join(', '));
    const g = await start({ effects: effects !== 'off', motion: motion === 'on', settings: { floating: scene === 'float' } }), rows = [], name = `${scene}-${view}${effects === 'off' ? '-off' : ''}${motion === 'on' ? '-motion' : ''}`;
    try {
        if (view !== 'phone') await g.turn(view);
        await SCENES[scene](g);
        if (effects !== 'off') await g.until('!!window.MilkyWayAnimated', 5000);
        await sleep(8000); // the first pictures of a page are always slow
        await g.shot(path.join(OUT, `measure-${name}.png`));
        const pids = [g.pid, await g.renderer()], first = await battery();
        if (!pids[1]) throw new Error('The process of the page was not found');
        await g.ev(PROBE);
        console.log(`${name}: ${await webview()}; page ${await g.ev('innerWidth+" x "+innerHeight+" at "+devicePixelRatio+(matchMedia("(prefers-reduced-motion: reduce)").matches?", animations reduced":"")')}; battery ${first.warm} C, ${first.level} %`);
        console.log('min | page: frames/s, >33 ms, >100 ms, worst | drawn: pictures/s, >33 ms, >100 ms, half within, 95 % within | share of one core: app, page | MB: app, page | battery');
        for (let minute = 1; minute <= minutes; minute++) {
            await shell(`dumpsys gfxinfo ${APP} reset > /dev/null`);
            const from = await ticks(pids);
            await g.ev(READ);
            await sleep(60000);
            const p = await g.ev(READ), to = await ticks(pids), d = await drawn(), s = to.at - from.at, cpu = to.used.map((u, i) => Math.round((u - from.used[i]) / s));
            const mb = [await memory(pids[0]), await memory(pids[1])], b = await battery();
            const row = { minute, page: p, drawn: { ...d, fps: d.frames / s }, cpu, mb, battery: b, errors: g.errors.length };
            rows.push(row);
            console.log(`${minute} | ${p.fps.toFixed(1)}, ${p.slow}, ${p.stuck}, ${Math.round(p.worst)} ms | ${row.drawn.fps.toFixed(1)}, ${d.slow}, ${d.stuck}, ${d.p50} ms, ${d.p95} ms | ${cpu[0]} %, ${cpu[1]} % | ${mb[0]}, ${mb[1]} | ${b.warm} C, ${b.level} %`);
            save(path.join(OUT, `measure-${name}.json`), JSON.stringify({ name, first, rows, errors: g.errors }, null, 1));
            if (!await offline()) throw new Error('The phone went online');
        }
        if (g.errors.length) console.log('errors\n' + [...new Set(texts(g))].join('\n'));
    } finally { await g.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [what, ...rest] = process.argv.slice(2), options = Object.fromEntries(rest.map((a) => a.replace(/^--/, '').split('=')));
    const jobs = { smoke, measure: () => measure({ ...options, minutes: Number(options.minutes) || 1 }), uninstall };
    if (!jobs[what]) { console.log('node tools/bench/phone.mjs smoke | measure [--scene=fight|skill|float] [--view=phone|land] [--minutes=1] [--effects=off] [--motion=on] | uninstall'); process.exit(1); }
    // A stopped script still has to leave the phone as it was
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { shell(`am force-stop ${APP}`).finally(() => process.exit(130)); });
    await jobs[what]();
}
