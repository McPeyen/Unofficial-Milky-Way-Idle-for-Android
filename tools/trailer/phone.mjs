// The shots that need Android itself: home screen, shortcuts, floating window, script manager. They are recorded from
// the real app in an emulator, behind which the bench plays the server. The emulator has no network.
//   node tools/trailer/phone.mjs [home,float,scripts]
// Android and the page run SLOW times slower while the screen is recorded. Played at normal speed that gives far more
// than 60 pictures a second to choose from, so the film moves evenly whatever the emulator manages.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { character } from './world.mjs';
import { CLOCK, director, FPS } from './camera.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '../..'), OUT = path.join(HERE, 'out/shots');
const SDK = process.env.ANDROID_HOME = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk');
const EMULATOR = 'emulator-5554', AVD = process.env.TRAILER_AVD || 'Pixel_4a', FFMPEG = process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe';
process.env.BENCH_PHONE = EMULATOR; // never another phone that happens to be connected
const APP = 'com.mcpeyen.unofficialmilkywayidle.trial', MAIN = 'com.mcpeyen.unofficialmilkywayidle.MainActivity', LAUNCHER = 'com.google.android.apps.nexuslauncher';
const SLOW = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (file, args) => new Promise((ok, bad) => execFile(file, args, { encoding: 'buffer', maxBuffer: 1 << 29 }, (e, out, err) => (e ? bad(new Error(`${path.basename(file)} ${args.join(' ').slice(0, 160)}: ${err}`)) : ok(out))));
const adb = (...args) => run(path.join(SDK, 'platform-tools/adb.exe'), ['-s', EMULATOR, ...args]);
const sh = async (command) => (await adb('shell', command)).toString().replace(/\r/g, '').trim();
const settle = async () => { while (await sh('getprop sys.boot_completed').catch(() => '') !== '1') await sleep(1000); };

// ── the emulator ──
let own = null;
async function emulator() {
    if (await sh('getprop sys.boot_completed').catch(() => '') !== '1') {
        // Without a window, and read-only: the AVD stays as it is
        own = spawn(path.join(SDK, 'emulator/emulator.exe'), ['-avd', AVD, '-port', '5554', '-read-only', '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-gpu', 'host', '-memory', '6144', '-cores', '6'], { stdio: 'ignore' });
        await settle(); await sleep(5000);
    }
    await adb('root'); await sleep(2000); await adb('wait-for-device'); await settle();
    await sh('cmd uimode night yes; settings put system screen_off_timeout 1800000; settings put global sysui_demo_allowed 1');
}
/** The bench only plays the server for a phone that cannot reach the real one */
async function offline() {
    for (let i = 0; i < 20; i++) { await sh('cmd connectivity airplane-mode enable; svc wifi disable; svc data disable'); await sleep(1500); if (/Active default network: none/.test(await sh('dumpsys connectivity | grep "Active default network"'))) return; }
    throw new Error('The emulator stays online');
}
/** Night blue with stars, so that the home screen fits the film */
async function wallpaper() {
    const W = 1080, H = 2340, rgb = Buffer.alloc(W * H * 3); let s = 5;
    const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; }, from = [13, 18, 38], to = [44, 34, 86];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = Math.min(1, Math.max(0, (y / H) * 0.9 + (x / W - 0.5) * 0.15)), grain = (rnd() - 0.5) * 1.6; for (let c = 0; c < 3; c++) rgb[(y * W + x) * 3 + c] = Math.max(0, from[c] + (to[c] - from[c]) * t + grain); }
    for (let i = 0; i < 190; i++) {
        const X = Math.round(rnd() * W), Y = Math.round(rnd() * H), size = 1 + rnd() * rnd() * 4, light = 0.25 + rnd() * 0.6;
        for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) {
            const k = Math.max(0, Math.min(1, size + 0.5 - Math.hypot(x, y))) * light, px = X + x, py = Y + y;
            if (k && px >= 0 && py >= 0 && px < W && py < H) for (let c = 0; c < 3; c++) { const o = (py * W + px) * 3 + c; rgb[o] += ([221, 226, 248][c] - rgb[o]) * k; }
        }
    }
    const file = path.join(HERE, 'out/wallpaper.png');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await new Promise((ok, bad) => { const p = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', file], { stdio: ['pipe', 'ignore', 'inherit'] }); p.on('close', (code) => (code ? bad(new Error('ffmpeg')) : ok())); p.stdin.end(rgb); });
    return file;
}
/** Wallpaper and icons are written where Android keeps them, and it starts again with those */
async function homeScreen() {
    if (await sh('[ -f /data/local/tmp/trailer ] && echo yes; true') === 'yes') return;
    await adb('push', await wallpaper(), '/data/local/tmp/wall.png');
    const icon = (id, title, at, x, y, what) => `insert into favorites(_id,title,container,screen,cellX,cellY,spanX,spanY,itemType,appWidgetId,intent) values(${id},'${title}',${at},${at === -101 ? x : 0},${x},${y},1,1,0,-1,'#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;launchFlags=0x10200000;component=${what};end');`;
    const sql = 'delete from favorites;' + icon(1, 'Phone', -101, 0, 0, 'com.google.android.dialer/.extensions.GoogleDialtactsActivity') + icon(2, 'Messages', -101, 1, 0, 'com.google.android.apps.messaging/.ui.ConversationListActivity') + icon(3, 'Settings', -101, 2, 0, 'com.android.settings/.Settings') + icon(4, 'Milky Way Idle', -101, 3, 0, `${APP}/${MAIN}`);
    fs.writeFileSync(path.join(HERE, 'out/home.sql'), sql);
    await adb('push', path.join(HERE, 'out/home.sql'), '/data/local/tmp/home.sql');
    await sh(`stop; for n in wallpaper wallpaper_orig; do f=/data/system/users/0/$n; cp /data/local/tmp/wall.png $f; chown system:system $f; chmod 600 $f; restorecon $f; done; db=$(ls /data/data/${LAUNCHER}/databases/launcher_*.db | head -1); sqlite3 $db < /data/local/tmp/home.sql; touch /data/local/tmp/trailer; setprop sys.boot_completed 0; start`);
    await settle(); await sleep(15000);
}
async function statusBar() {
    const demo = (extra) => `am broadcast -a com.android.systemui.demo -e command ${extra} > /dev/null; `;
    await sh(demo('enter') + demo('clock -e hhmm 1010') + demo('battery -e level 100 -e plugged false') + demo('network -e wifi hide') + demo('network -e mobile hide') + demo('notifications -e visible false'));
}

// ── the app ──
const CAST = [['Marigold', 'red_person_1', 'warrior_2'], ['Quill', 'green_person_1', 'ranger_2'], ['Ember', 'purple_person_2', 'mage_2'], ['Moss', 'cat_2', 'cow_suit']];
const as = (i) => { const c = character({ action: 'milking' }); Object.assign(c.character, { id: 1001 + i, name: CAST[i][0], avatarHrid: '/avatars/' + CAST[i][1], avatarOutfitHrid: '/avatar_outfits/' + CAST[i][2] }); return c; };
/** The emulator's graphics garble large paths on a canvas that the graphics card draws, so the processor draws them */
const PAGE = `{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,o){return get.call(this,k,k==='2d'?{...o,willReadFrequently:true}:o)}}\n${CLOCK}\nlocalStorage.setItem('milky_way_animated_settings',JSON.stringify({fps:0,power:'normal',scenery:'full'}));`;
async function app() {
    const { start } = await import('../bench/phone.mjs'), { startScripts } = await import('../bench/files.mjs');
    const g = await start({ patch: as(0), motion: true, settings: { mobile_view: true, view_offered: true, floating: false } });
    await sleep(5500); // each portrait is drawn a few seconds after its character has come up
    for (const i of [1, 2, 3, 0]) {
        await g.send('Page.addScriptToEvaluateOnNewDocument', { source: startScripts({ inApp: true, patch: as(i) })[0] });
        if (!i) await g.send('Page.addScriptToEvaluateOnNewDocument', { source: `${PAGE}\nV.seed(3);\n${director({ zone: 'infernal_abyss' })}` });
        await g.reload(); await sleep(6000);
    }
    return g;
}

/** The place of a text on the screen */
async function find(words) { const xml = await sh('uiautomator dump /sdcard/ui.xml > /dev/null; cat /sdcard/ui.xml'), m = new RegExp(`(?:text|content-desc)="${words}"[^>]*bounds="[[]([0-9]+),([0-9]+)][[]([0-9]+),([0-9]+)]"`).exec(xml); if (!m) throw new Error('Not on the screen: ' + words); const [l, t, r, b] = m.slice(1).map(Number); return [(l + r) / 2, (t + b) / 2]; }
const tap = async (at) => { await sh(`input tap ${at.join(' ')}`); await sleep(1500); };
/** With the button on the App tab of the settings, and Android's own question after it */
async function widget(g) {
    if ((await sh(`sqlite3 $(ls /data/data/${LAUNCHER}/databases/launcher_*.db | head -1) "select count(*) from favorites where appWidgetProvider like '%CharacterWidget%'"`)) !== '0') return;
    for (let i = 0; ; i++) {
        await g.front(); await sleep(3000);
        await g.ev(`MwiNative.postMessage(JSON.stringify({type:'addWidget'}))`); await sleep(4000);
        const button = await find('Add to home screen').catch((e) => { if (i === 3) throw e; return null; });
        if (button) { await tap(button); break; }
        fs.writeFileSync(path.join(HERE, `out/widget-${i}.png`), await adb('exec-out', 'screencap -p'));
    }
    await home();
    // Across the whole width and on the first page, as one would drag it
    await sh(`am force-stop ${LAUNCHER}; sqlite3 $(ls /data/data/${LAUNCHER}/databases/launcher_*.db | head -1) "update favorites set screen=0,cellX=0,cellY=1,spanX=4,spanY=1 where appWidgetProvider like '%CharacterWidget%'"`);
    await sleep(1000); await home(); await sleep(3000);
}

// ── recording ──
/** Moments of Android's own clock, in seconds */
const clock = async () => Number((await sh('cat /proc/uptime')).split(' ')[0]);
/** A finger, and when it was really down: input itself takes a moment to start */
async function finger(from, to, ms) { const end = Number((await sh(`input swipe ${[...from, ...(to || from)].join(' ')} ${ms}; cat /proc/uptime`)).split(' ')[0]) - 0.03; return { from, to: to || from, down: end - ms / 1000, up: end }; }
/** Runs act() while the screen is recorded and keeps ms milliseconds of film from the moment it names */
async function record(name, ms, act) {
    await sh(`settings put global window_animation_scale ${SLOW}; settings put global transition_animation_scale ${SLOW}; settings put global animator_duration_scale ${SLOW}`);
    const file = `/sdcard/${name}.mp4`, going = adb('shell', `screenrecord --bit-rate 80000000 --time-limit 120 ${file}`).catch(() => 0);
    await sleep(1500);
    const { zero, fingers = [] } = await act();
    while (await clock() < zero + (ms / 1000) * SLOW + 0.4) await sleep(200);
    await sh('pkill -INT screenrecord'); await going; await sleep(500);
    await sh('settings put global window_animation_scale 1; settings put global transition_animation_scale 1; settings put global animator_duration_scale 1');
    const dir = path.join(OUT, name), local = path.join(HERE, 'out', name + '.mp4');
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    await adb('pull', file, local);
    // screenrecord notes in the file at which moment of Android's clock each picture was drawn
    const body = fs.readFileSync(local), at = body.indexOf('#VV1NSC0PET1ME2#'), first = at < 0 ? null : Number(body.readBigUInt64LE(at + 16 + 4 + 8 + 4)) / 1e9, n = at < 0 ? 0 : body.readUInt32LE(at + 28);
    if (!first) throw new Error('No times in the recording');
    const count = Math.round((ms / 1000) * FPS), began = zero - first;
    await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', local, '-vf', `setpts=(PTS-STARTPTS-${began.toFixed(4)}/TB)/${SLOW},fps=${FPS}:start_time=0`, '-frames:v', count, '-q:v', '2', '-start_number', '0', path.join(dir, '%04d.jpg')]);
    const got = fs.readdirSync(dir).length, last = path.join(dir, String(got - 1).padStart(4, '0') + '.jpg');
    for (let i = got; i < count; i++) fs.copyFileSync(last, path.join(dir, String(i).padStart(4, '0') + '.jpg'));
    const dots = Array.from({ length: count }, (_, i) => {
        const t = zero + (i / FPS) * SLOW;
        for (const f of fingers) {
            const before = (f.down - t) / SLOW, after = (t - f.up) / SLOW;
            if (before > 0.22 || after > 0.24) continue;
            const part = Math.max(0, Math.min(1, (t - f.down) / (f.up - f.down)));
            return { x: f.from[0] + (f.to[0] - f.from[0]) * part, y: f.from[1] + (f.to[1] - f.from[1]) * part, down: Math.max(0, Math.min(1, before > 0 ? 1 - before / 0.22 : after > 0 ? 1 - after / 0.24 : 1)), press: before <= 0 && after <= 0 };
        }
        return null;
    });
    fs.writeFileSync(path.join(dir, 'shot.json'), JSON.stringify({ w: 1080, h: 2340, count, dots, whole: true }));
    console.log(`${name}: ${count} pictures from ${n} recorded ones, ${(n / ((body.readBigUInt64LE(at + 32 + 8 * (n - 1)) - body.readBigUInt64LE(at + 32) + 1n) .toString() / 1e9) * SLOW).toFixed(0)} a second`);
}
const setting = async (g, key, value) => { await g.ev(`MwiNative.postMessage(JSON.stringify({type:'set',key:'${key}',value:${value}}))`); await sleep(800); };
const home = async () => { await sh('input keyevent KEYCODE_HOME'); await sleep(1500); };

const SHOTS = {
    async scripts() {
        await home(); await sh(`am start -n ${APP}/com.mcpeyen.unofficialmilkywayidle.ScriptManagerActivity`); await sleep(3000);
        const add = await find('Add script');
        await record('scripts', 2600, async () => { const zero = await clock() + 0.3; await sleep(300 + 500 * SLOW); return { zero, fingers: [await finger(add, null, 60)] }; });
        await sh('input keyevent KEYCODE_BACK'); await sleep(1500); await sh('input keyevent KEYCODE_BACK'); await sleep(800); await home();
    },
    /** The fight goes on in a window of its own, first over the home screen and then over another app */
    async float(g) {
        await sh('am start -n com.android.settings/.Settings'); await sleep(3000); await home(); // so that it opens at once later
        await g.front(); await sleep(1500);
        await setting(g, 'floating', true); await g.goto('combat'); await g.until(`!!document.querySelector('.mwan-stage')`); await sleep(4000);
        await record('float', 3000, async () => {
            // The page lays itself out anew for the small window, which goes by its own clock. Slowed down that would take many times as long as Android needs for its part.
            await g.ev(`V.rate=${1 / SLOW};addEventListener('resize',()=>{V.rate=1;const wait=V.real.every(()=>{if(document.querySelector('html.mwa-float [data-mwa-scene]')){V.real.stop(wait);setTimeout(()=>{V.rate=${1 / SLOW}},700)}},20)},{once:true})`); await sleep(500);
            const zero = await clock() + 0.3;
            await sleep(300 + 250 * SLOW); await sh('input keyevent KEYCODE_HOME');
            while (await clock() < zero + 1.42 * SLOW) await sleep(50);
            const f = await finger([664, 1890], null, 60);
            return { zero, fingers: [f] };
        });
        await g.ev('V.rate=1'); await home(); await g.front(); await sleep(1500); await setting(g, 'floating', false); await home();
    },
    async home(g) {
        await home();
        await record('home', 3000, async () => { const zero = await clock() + 0.3; await sleep(300 + 380 * SLOW); return { zero, fingers: [await finger([917, 1890], null, 480 * SLOW)] }; });
        await home();
    },
};

export async function phone(only) { try { await shoot(only); } finally { if (own && !process.env.KEEP_EMULATOR) await adb('emu', 'kill').catch(() => 0); } }
async function shoot(only = Object.keys(SHOTS)) {
    await emulator();
    await adb('install', '-r', '-t', path.join(ROOT, 'app/build/outputs/apk/debug/app-debug.apk')); // before its icon goes on the home screen
    await homeScreen(); await offline();
    let g = null;
    for (let i = 0; !g; i++) try { g = await app(); } catch (e) { if (i === 2) throw e; console.log('Once more:', e.message); await sleep(5000); } // an emulator that has just started takes its time
    try {
        await home();
        await widget(g);
        await statusBar();
        for (const name of only) await SHOTS[name](g);
    } finally { await g.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { await phone(process.argv[2]?.split(',')); process.exit(0); }
