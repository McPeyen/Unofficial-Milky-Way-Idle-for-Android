// Films the whole trailer: node tools/trailer/film.mjs. See README.md.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shutdown } from '../bench/bench.mjs';
import { compose, stills } from './compose.mjs';
import { SCENES } from './scenes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '../..'), OUT = path.join(HERE, 'out'), SHOTS = path.join(OUT, 'shots');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--(only|stills|no-emulator|no-cut)(?:=(.+))?$/.exec(a); if (!m) { console.error('Not understood: ' + a + '. There are --only=<shots>, --only=cut, --no-emulator, --no-cut, --stills=<seconds>'); process.exit(2); } return [m[1], m[2] ?? true]; }));
const PHONE = ['home', 'float', 'scripts'], only = args.only && String(args.only).split(','), wanted = (name) => !only || only.includes(name);
for (const n of only || []) if (n !== 'cut' && !SCENES[n] && !PHONE.includes(n)) { console.error(`No such shot: ${n}. There are ${[...Object.keys(SCENES), ...PHONE].join(', ')}`); process.exit(2); }
const began = Date.now(), tell = (text) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${text}`);
const run = (file, list, options = {}) => new Promise((ok, bad) => { const p = spawn(file, list, { stdio: 'inherit', cwd: ROOT, ...options }); p.on('error', bad); p.on('close', (code) => (code ? bad(new Error(`${path.basename(file)} ended with ${code}`)) : ok())); });
fs.mkdirSync(SHOTS, { recursive: true });

if (args.stills) { await stills(String(args.stills).split(',')); process.exit(0); }

// The emulator first and alone, because it is the one that can stumble over a busy computer
const phone = PHONE.filter(wanted);
if (phone.length && !args['no-emulator']) try {
    const env = { ...process.env, JAVA_HOME: process.env.JAVA_HOME || 'C:/Program Files/Android/Android Studio/jbr', ANDROID_HOME: process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk') };
    const build = [':app:assembleDebug', '-PdevName=trial', '-q'];
    if (process.platform === 'win32') await run('cmd.exe', ['/d', '/c', path.join(ROOT, 'gradlew.bat'), ...build], { env }); else await run(path.join(ROOT, 'gradlew'), build, { env }); tell('the app is built');
    await run(process.execPath, [path.join(HERE, 'phone.mjs'), phone.join()], { env }); tell('emulator: ' + phone.join(', '));
} catch (e) { console.log(`The emulator's shots failed (${e.message}). Those filmed earlier are used, missing ones are left out.`); process.exitCode = 1; }

const todo = Object.keys(SCENES).filter(wanted);
await Promise.all([0, 1, 2].map(async () => {
    while (todo.length) { const name = todo.shift(); try { await SCENES[name](SHOTS); } catch { tell(name + ' once more'); await SCENES[name](SHOTS); } tell('bench: ' + name); }
}));
await shutdown();
if (args['no-cut']) process.exit();
const file = await compose();
tell(`${file}, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
process.exit();
