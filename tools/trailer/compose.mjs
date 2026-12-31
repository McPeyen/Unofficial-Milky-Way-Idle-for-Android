// Puts the filmed shots together: draws stage.html picture by picture and gives them to FFmpeg.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, 'out');
export const FFMPEG = process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe';
const BROWSER = [process.env.BENCH_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((f) => f && fs.existsSync(f));
const FPS = 60, HANDS = 4;
const ffmpeg = (args, pipe) => { const p = spawn(FFMPEG, ['-y', '-loglevel', 'error', ...args], { stdio: [pipe ? 'pipe' : 'ignore', 'inherit', 'inherit'] }); p.done = new Promise((ok, bad) => p.on('close', (code) => (code ? bad(new Error('ffmpeg ' + args.at(-1))) : ok()))); return p; };

async function browser() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwi-trailer-'));
    const child = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--allow-file-access-from-files', '--no-first-run', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-renderer-backgrounding', '--ignore-gpu-blocklist', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const url = await new Promise((ok, bad) => { let s = ''; child.once('error', bad); child.stderr.on('data', (d) => { s += d; const m = /DevTools listening on (ws:\S+)/.exec(s); if (m) ok(m[1]); }); });
    const socket = new WebSocket(url), waiting = new Map(); let id = 0;
    await new Promise((ok) => { socket.onopen = ok; });
    socket.onmessage = (e) => { const m = JSON.parse(e.data), w = waiting.get(m.id); if (w) { waiting.delete(m.id); if (m.error) w[1](new Error(m.error.message)); else w[0](m.result); } };
    const send = (method, params = {}, sessionId) => new Promise((ok, bad) => { waiting.set(++id, [ok, bad]); socket.send(JSON.stringify({ id, method, params, sessionId })); });
    async function page() {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), s = (m, p) => send(m, p, sessionId);
        const ev = async (expression) => { const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
        await s('Emulation.setFocusEmulationEnabled', { enabled: true });
        const shots = Object.fromEntries(fs.readdirSync(path.join(OUT, 'shots')).filter((n) => fs.existsSync(path.join(OUT, 'shots', n, 'shot.json'))).map((n) => [n, JSON.parse(fs.readFileSync(path.join(OUT, 'shots', n, 'shot.json'), 'utf8'))]));
        await s('Page.enable'); await s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.SHOOT=' + JSON.stringify(shots) });
        await s('Page.navigate', { url: pathToFileURL(path.join(HERE, 'stage.html')).href });
        for (let i = 0; i < 200 && !await ev(`typeof draw==='function'&&document.readyState==='complete'`).catch(() => false); i++) await new Promise((r) => setTimeout(r, 50));
        await ev('load().then(()=>0)');
        return { ev, length: await ev('LENGTH'), async picture(t) { return Buffer.from(await ev(`draw(${t}).then(()=>new Promise(ok=>canvas.toBlob(b=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.readAsDataURL(b)},'image/jpeg',0.97)))`), 'base64'); } };
    }
    return { page, async close() { const gone = new Promise((r) => child.once('exit', r)); send('Browser.close').catch(() => 0); await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]); child.kill(); for (let i = 0; i < 20; i++) try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); } } };
}

const DOWN = 'scale=1920:1080:flags=area:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p';
/** Single pictures, to look at: out/still-<seconds>.png */
export async function stills(times) {
    const b = await browser();
    try { const p = await b.page(); for (const t of times) { const file = path.join(OUT, `still-${t}.jpg`); fs.writeFileSync(file, await p.picture(t)); await ffmpeg(['-i', file, '-vf', 'scale=1920:1080:flags=area', file.replace('.jpg', '.png')]).done; fs.rmSync(file); } } finally { await b.close(); }
}
export async function compose() {
    const b = await browser(), file = path.join(OUT, 'app-trailer.mp4');
    try {
        const pages = await Promise.all(Array.from({ length: HANDS }, () => b.page())), count = Math.round(pages[0].length * FPS);
        const film = ffmpeg(['-f', 'image2pipe', '-framerate', FPS, '-c:v', 'mjpeg', '-i', '-', '-vf', DOWN, '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '16', '-maxrate', '14M', '-bufsize', '20M', '-g', '60', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', '-an', file].map(String), true);
        const ready = new Map(); let next = 0, written = 0, wake = () => 0;
        const hands = pages.map(async (p) => { while (next < count) { const i = next++; while (i - written > 40) await new Promise((r) => setTimeout(r, 20)); ready.set(i, await p.picture(i / FPS)); wake(); } });
        const all = Promise.all(hands); all.catch(() => wake());
        for (; written < count; written++) { while (!ready.has(written)) await Promise.race([new Promise((r) => { wake = r; }), all.then(() => 0)]); if (!film.stdin.write(ready.get(written))) await new Promise((r) => film.stdin.once('drain', r)); ready.delete(written); }
        film.stdin.end(); await film.done;
    } finally { await b.close(); }
    // One picture every half second, to judge the film by
    await ffmpeg(['-i', file, '-vf', 'fps=2:start_time=0:round=down,scale=480:-1,tile=6x10:padding=6:color=0x888888', '-frames:v', '1', path.join(OUT, 'contact-sheet.png')]).done;
    return file;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { if (process.argv[2]) await stills(process.argv[2].split(',')); else console.log(await compose()); process.exit(0); }
