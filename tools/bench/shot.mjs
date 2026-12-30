// Pictures and measurements of the game with our layer on it.
//   node tools/bench/shot.mjs --view=phone,land --page=combat,inventory --out=<dir> [--set='{"theme":"nebula"}']
//        [--script=milky-way-animated,stand-in,<file>] [--do='<js run in the page before the picture>'] [--lang=zh] [--bare]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, pages, shutdown, VIEWS } from './bench.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(a); if (!m) throw new Error('Not understood: ' + a); return [m[1], m[2] ?? true]; }));
const known = ['view', 'page', 'out', 'set', 'script', 'do', 'lang', 'bare', 'action', 'wait'];
for (const key of Object.keys(args)) if (!known.includes(key)) { console.error(`No such option: --${key}. There are: ${known.join(' ')}`); process.exit(2); }
const list = (value, all) => (value === 'all' ? all : String(value).split(',').filter(Boolean));
const views = list(args.view || 'phone', Object.keys(VIEWS)), names = list(args.page || 'milking', pages), out = path.resolve(args.out || path.join(path.dirname(fileURLToPath(import.meta.url)), 'out'));
fs.mkdirSync(out, { recursive: true });

const PARTS = { header: 'GamePage_headerPanel', content: 'GamePage_mainPanel', chat: 'GamePage_chatPanel', bar: '#mwa-bar' };
const report = [];
async function run(view) {
    const g = await open({ view, config: args.bare ? false : JSON.parse(args.set || '{}'), scripts: list(args.script || ''), lang: args.lang, action: args.action });
    try {
        for (const page of names) {
            const entry = { view, page, file: path.join(out, `${view}-${page}.png`) }, before = g.errors.length;
            try {
                await g.goto(page);
                if (args.do) { await g.ev(args.do); await g.settle(); }
                if (args.wait) await new Promise((r) => setTimeout(r, +args.wait));
                entry.boxes = {};
                for (const [part, sel] of Object.entries(PARTS)) entry.boxes[part] = await g.box(sel);
                await g.shot(entry.file);
            } catch (e) { if (page === 'more' && !await g.box('#mwa-bar').catch(() => 1)) entry.skipped = true; else entry.failed = e.message; }
            entry.errors = g.errors.slice(before);
            report.push(entry);
        }
        if (g.blocked.length) report.push({ view, blocked: [...new Set(g.blocked)] });
    } finally { await g.close(); }
}
const results = await Promise.allSettled(views.map(run));
await shutdown();
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
for (const e of report.filter((x) => x.page)) console.log(`${e.view} ${e.page}: ${e.skipped ? 'no bar at this size' : e.failed ? 'FAILED ' + e.failed : Object.entries(e.boxes).map(([k, b]) => `${k} ${b ? `${b.y}+${b.h}` : '-'}`).join('  ')}${e.errors.length ? `  ${e.errors.length} errors: ${e.errors[0].from} ${e.errors[0].text.split('\n')[0].slice(0, 160)}` : ''}`);
for (const r of results) if (r.status === 'rejected') console.error(r.reason.message);
console.log(out);
process.exit(results.some((r) => r.status === 'rejected') || report.some((e) => e.failed) ? 1 : 0);
