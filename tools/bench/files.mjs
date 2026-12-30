// What a page of the bench is made of: the game's public files, our modules, and the answers of the made-up server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { battle, characterData, clientData, marketValues, ME } from './world.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), APP = path.join(HERE, '../../app/src/main');
const CACHE = path.join(HERE, '.cache'); // git-ignored
export const GAME = 'https://www.milkywayidle.com';
const FRESH = 6 * 36e5;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ttf': 'font/ttf' };
const file = (name, body, status = 200) => ({ status, type: TYPES[path.extname(name)] || 'application/octet-stream', body: Buffer.isBuffer(body) ? body : Buffer.from(body) });

/** The only things ever asked of the game's web server. Its API lives on another host, which nothing here contacts. */
export const isPublic = (p) => p === '/' || p === '/asset-manifest.json' || p === '/favicon.svg' || p === '/banner_image.svg' || /^\/static\/(js|css|media)\/[\w.-]+$/.test(p);

const held = new Map();
export function gameFile(p) {
    if (!isPublic(p)) return Promise.reject(new Error('Not a public file of the game: ' + p));
    if (!held.has(p)) held.set(p, fetchFile(p).catch((e) => { held.delete(p); throw e; }));
    return held.get(p);
}
async function fetchFile(p) {
    const name = p === '/' ? 'index.html' : p.slice(1), at = path.join(CACHE, name), stat = fs.statSync(at, { throwIfNoEntry: false });
    if (stat && (p.startsWith('/static/') || Date.now() - stat.mtimeMs < FRESH)) return file(name, fs.readFileSync(at));
    try {
        const r = await fetch(GAME + p, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) return file(name, '', r.status);
        const body = Buffer.from(await r.arrayBuffer());
        fs.mkdirSync(path.dirname(at), { recursive: true });
        fs.writeFileSync(at + '.' + process.pid, body); fs.renameSync(at + '.' + process.pid, at); // two runs may do this at once
        return file(name, body);
    } catch (e) {
        if (stat) return file(name, fs.readFileSync(at));
        throw e;
    }
}

// Android draws the game in Roboto, which a PC does not have. Android Studio brings a copy; without it widths differ a little.
const ROBOTO = [process.env.BENCH_ROBOTO, 'C:/Program Files/Android/Android Studio/plugins/design-tools/resources/layoutlib/data/fonts/Roboto-Regular.ttf'].find((f) => f && fs.existsSync(f));
export const hasRoboto = !!ROBOTO;
const FONT_CSS = ROBOTO ? "@font-face{font-family:Roboto;font-weight:100 900;src:url(/__bench/roboto.ttf)}" : '';

const DEFAULTS = { mobileView: true, viewOffered: true, floating: false, celebrations: true, localFinish: true, haptics: true, fightHaptics: false, sound: false, soundVolume: 60, fight: true, skills: true, rewards: true, theme: 'game', alerts: ['notifyIdle', 'notifyWhisper', 'notifyMarketFilled', 'notifyParty'], background: false, queueAlert: true, offlineAlert: true, offlineLead: 0, canFloat: true, version: '0.0-bench', notifications: 'default' };
const kotlin = (name) => fs.readFileSync(path.join(APP, 'java/com/mcpeyen/unofficialmilkywayidle', name), 'utf8');

/** Our modules, joined as PageMods.source does it. Which files, and in which order, is read from there. */
export function mods(config = {}) {
    const list = /FILES\s*=\s*listOf\(([^)]*)\)/.exec(kotlin('PageMods.kt'));
    if (!list) throw new Error('No list of files in PageMods.kt');
    const body = [...list[1].matchAll(/"([^"]+)"/g)].map((m) => fs.readFileSync(path.join(APP, 'assets/mods', m[1]), 'utf8')).join('\n');
    return `(function(){'use strict';if(window.top!==window||window.__mwiApp)return;const config=${JSON.stringify({ ...DEFAULTS, ...config })};\n${body}\n})();\n//# sourceURL=mods.js`;
}
/** Keys of toPageConfig the bench has no default for, so that a new setting does not go unnoticed */
export const missingDefaults = () => [...kotlin('AppSettings.kt').split('fun toPageConfig')[1].split('enum class')[0].matchAll(/\.put\("(\w+)"/g)].map((m) => m[1]).filter((k) => !(k in DEFAULTS));

/** A userscript at its own @run-at, with the few GM functions most of them use. No @match, no @require. */
function userscript(file) {
    const code = fs.readFileSync(file, 'utf8'), get = (key) => (new RegExp(`^// @${key}\\s+(.+)$`, 'm').exec(code) || ['', ''])[1].trim(), at = get('run-at') || 'document-idle';
    return `__bench.script(${JSON.stringify(get('name') || path.basename(file))},${JSON.stringify(at)},function(unsafeWindow,GM,GM_info,GM_getValue,GM_setValue,GM_deleteValue,GM_listValues,GM_addStyle,GM_registerMenuCommand,GM_unregisterMenuCommand,GM_xmlhttpRequest,GM_notification){\n${code}\n});\n//# sourceURL=${path.basename(file)}`;
}
export const MILKY_WAY_ANIMATED = path.join(APP, 'assets/bundled/milky-way-animated.user.js');
export const STAND_IN = path.join(HERE, 'stand-in.user.js');
export const scriptPath = (s) => ({ 'milky-way-animated': MILKY_WAY_ANIMATED, 'stand-in': STAND_IN }[s] || path.resolve(s));

let client = '';
/** Everything that runs before the page's own code: the made-up server first, then the app's modules, then userscripts. inApp: the app brings both itself. */
export function startScripts({ config, scripts = [], action = 'milking', storage = {}, lang = 'en', patch, inApp = false } = {}) {
    client = client || JSON.stringify(clientData());
    let character = characterData({ action });
    if (patch) character = { ...character, ...patch };
    const world = `const CLIENT=${JSON.stringify(client)},CHARACTER=${JSON.stringify(JSON.stringify(character))},BATTLE=${JSON.stringify(battle())},ME=${ME},IN_APP=${inApp},STORAGE=${JSON.stringify({ i18nextLng: lang, [`lastSelectedChatTab_${ME}`]: '/chat_channel_types/general', ...storage })};`;
    const fake = `(function(){'use strict';if(window.top!==window)return;${world}\n${fs.readFileSync(path.join(HERE, 'page.js'), 'utf8')}\n})();\n//# sourceURL=bench-page.js`;
    return [fake, ...(config === false || inApp ? [] : [mods(config)]), ...scripts.map((s) => userscript(scriptPath(s)))];
}

/** What the page may load, by path. Null means it does not exist, and must not be asked for anywhere else. font: a phone has its own. */
export async function answer(url, { font = true } = {}) {
    const p = url.pathname;
    if (p === '/__bench/roboto.ttf' && ROBOTO) return file(p, fs.readFileSync(ROBOTO));
    if (p.startsWith('/__bench/v1/')) return api(p.slice('/__bench/v1'.length));
    if (p === '/game_data/market_values.json') return file(p, JSON.stringify(marketValues()));
    if (['/', '/game', '/characterSelect', '/rules'].includes(p)) {
        const page = await gameFile('/'); // without the scripts and fonts of other sites
        return file('index.html', page.body.toString().replace(/<script src="https?:[^>]*><\/script>/g, '').replace(/<link[^>]*(preconnect|fonts\.googleapis)[^>]*>/g, '').replace('<head>', `<head><style>${font ? FONT_CSS : ''}</style>`));
    }
    return isPublic(p) ? gameFile(p) : null;
}
function api(p) {
    const { user, email, character } = characterData(), json = (o) => file('x.json', JSON.stringify(o));
    if (p === '/users/me') return json({ user, email, characters: [character] });
    if (p === '/characters') return json({ user, characters: [character] });
    if (p === '/gameInfo/activePlayerCount') return json({ activePlayerCount: 12345 });
    if (p === '/gameInfo/gameModelDetailMap') return json({ gameModeDetailMap: clientData().gameModeDetailMap });
    return file('x.json', '{}', 404);
}
export const GAME_PATH = '/game?characterId=' + ME;
