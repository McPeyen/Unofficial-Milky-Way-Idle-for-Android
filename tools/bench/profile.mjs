// Where the time goes on a real phone. Like phone.mjs, see README.md.
//   node tools/bench/profile.mjs --scene=fight --view=phone [--effects=off] [--script=<file>,<file>] [--seconds=20] [--rounds=1] [--deep] [--prepare=@<file with code for the page>]
// Without --deep only the threads' processor time and the page's own counters, which cost nothing themselves. With several
// scripts, or 'off' for none, each round measures them in turn, so that a phone that gets warmer does not favour one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, SCENES, shell, start } from './phone.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out/profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** Processor time of every thread so far, in ms, and the clock of the phone in s */
async function threads(pids) {
    const text = await shell(`cat /proc/uptime; for p in ${pids.join(' ')}; do echo "# $p"; cat /proc/$p/task/*/stat; done 2>/dev/null; cat /sys/devices/system/cpu/cpufreq/policy*/stats/time_in_state`), out = new Map(), clocks = [];
    const at = Number(text.split(' ')[0]);
    let which = -1;
    for (const line of text.split('\n').slice(1)) {
        if (line.startsWith('# ')) { which++; continue; }
        const m = /^(\d+) \((.*)\) \S (.*)$/.exec(line);
        if (m) { const f = m[3].split(' '); out.set(m[1], { which, name: m[2], ms: (Number(f[10]) + Number(f[11])) * 10 }); } else if (/^\d+ \d+$/.test(line)) clocks.push(line.split(' ').map(Number));
    }
    return { at, out, clocks };
}
/** What each kind of thread is for. Everything else goes under "rest". */
const KINDS = [[1, /^CrRendererMain/, 'page: main'], [1, /^Compositor$/, 'page: compositor'], [1, /^CompositorTile|^ThreadPoolForeg/, 'page: workers'], [0, /^RenderThread/, 'app: RenderThread'], [0, /^CrGpuMain|^Chrome_InProcGp|^VizCompositor|^VizWebView/, 'app: graphics'], [0, /^mcpeyen|^ayidle\.trial|unofficialmilk/, 'app: main']];
const kind = ({ which, name }) => (KINDS.find(([w, re]) => w === which && re.test(name)) || [0, 0, which ? 'page: rest' : 'app: rest'])[2];
const COUNTERS = ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration', 'LayoutCount', 'RecalcStyleCount'];
const counters = async (g) => Object.fromEntries((await g.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));

// Milky Way Animated clears its drawing once for every picture of its own
const COUNT = `(()=>{const p=window.__own={n:0,slow:0,stuck:0,worst:0,last:0},P=WebGL2RenderingContext.prototype,was=P.clear;P.clear=function(){const t=performance.now(),d=t-p.last;p.last=t;p.n++;if(d>50)p.slow++;if(d>100)p.stuck++;p.worst=Math.max(p.worst,d);return was.apply(this,arguments)}})()`;
const own = (g) => g.ev('(()=>{const p=window.__own,r={...p,at:performance.now()};Object.assign(p,{n:0,slow:0,stuck:0,worst:0,last:performance.now()});return r})()');

/** ms per second for each kind of thread, and what the page did. Frames are counted afterwards: counting them keeps the page busy. */
export async function quick(g, pids, seconds) {
    await shell(`dumpsys gfxinfo ${APP} reset > /dev/null`);
    const a = await counters(g), from = await threads(pids), began = (await own(g)).at;
    await sleep(seconds * 1000);
    const to = await threads(pids), b = await counters(g), mine = await own(g), long = (mine.at - began) / 1e3, s = to.at - from.at, load = {}, names = {};
    const drawn = Number((/Total frames rendered: (\d+)/.exec(await shell(`dumpsys gfxinfo ${APP}`)) || [])[1]) / s;
    await g.ev(`(()=>{const p=window.__gaps={n:0,slow:0,stuck:0,worst:0,off:false,from:performance.now()};let last=0;const f=(t)=>{if(p.off)return;if(last){const d=t-last;p.n++;if(d>34)p.slow++;if(d>100)p.stuck++;p.worst=Math.max(p.worst,d)}last=t;requestAnimationFrame(f)};requestAnimationFrame(f)})()`);
    const gpu = [];
    for (const end = Date.now() + Math.max(4, seconds / 2) * 1000; Date.now() < end; await sleep(900)) { const [on, all] = (await shell('cat /sys/class/kgsl/kgsl-3d0/gpubusy; cat /sys/class/kgsl/kgsl-3d0/gpuclk')).trim().split(/\s+/).map(Number); if (all) gpu.push(on / all); }
    const gaps = await g.ev('(()=>{const p=__gaps,s=(performance.now()-p.from)/1e3;p.off=true;return{fps:p.n/s,slow:p.slow/s*60,stuck:p.stuck/s*60,worst:p.worst}})()');
    for (const [id, t] of to.out) { const was = from.out.get(id), ms = (t.ms - (was ? was.ms : 0)) / s, k = kind(t); load[k] = (load[k] || 0) + ms; if (ms > 4) names[`${t.which ? 'page' : 'app'}/${t.name}`] = (names[`${t.which ? 'page' : 'app'}/${t.name}`] || 0) + ms; }
    const time = to.clocks.map(([khz, t], i) => [khz, t - from.clocks[i][1]]);
    return { load, names, page: Object.fromEntries(COUNTERS.map((k) => [k, ((b[k] - a[k]) / s) * (k.endsWith('Count') ? 1 : 1000)])), gaps, own: { fps: mine.n / long, slow: (mine.slow / long) * 60, stuck: (mine.stuck / long) * 60, worst: mine.worst }, drawn, gpu: (sum(gpu) / Math.max(1, gpu.length)) * 100, mhz: sum(time.map(([k, t]) => k * t)) / Math.max(1, sum(time.map(([, t]) => t))) / 1000 };
}

/** Functions by their own time, in ms per second */
async function functions(g, seconds) {
    await g.send('Profiler.enable'); await g.send('Profiler.setSamplingInterval', { interval: 400 });
    await g.send('Profiler.start'); await sleep(seconds * 1000);
    const { profile } = await g.send('Profiler.stop'), nodes = new Map(profile.nodes.map((n) => [n.id, n])), parent = new Map(), own = new Map(), whole = new Map();
    await g.send('Profiler.disable');
    for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
    const label = (n) => { const f = n.callFrame, file = f.url.split('/').pop().split('?')[0]; return `${f.functionName || '(anonymous)'} ${file}:${f.lineNumber + 1}`; };
    profile.samples.forEach((id, i) => {
        const ms = profile.timeDeltas[i] / 1000 / seconds, n = nodes.get(id), seen = new Set();
        own.set(label(n), (own.get(label(n)) || 0) + ms);
        for (let at = id; at; at = parent.get(at)) { const l = label(nodes.get(at)); if (!seen.has(l)) { seen.add(l); whole.set(l, (whole.get(l) || 0) + ms); } }
    });
    const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
    return { profile, own: top(own, 45), whole: top(whole, 70) };
}

/** Everything the browser does, by the name of its trace events, each without what runs inside it */
async function trace(g, seconds) {
    const events = [];
    g.on('Tracing.dataCollected', ({ value }) => events.push(...value));
    const done = new Promise((r) => g.on('Tracing.tracingComplete', r));
    await g.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'gpu', 'viz', 'blink', 'toplevel', '__metadata'] } });
    await sleep(seconds * 1000);
    await g.send('Tracing.end'); await done;
    const names = new Map(), lanes = new Map(), own = new Map(), count = new Map();
    for (const e of events) if (e.name === 'thread_name') names.set(e.pid + '/' + e.tid, e.args.name);
    for (const e of events) if (e.ph === 'X' && e.dur >= 0) { const k = e.pid + '/' + e.tid; if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push(e); }
    for (const [k, list] of lanes) {
        list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
        const open = [], add = (e) => { const l = `${names.get(k) || k} | ${e.name}`; own.set(l, (own.get(l) || 0) + (e.tdur ?? e.dur) - e.inner); count.set(l, (count.get(l) || 0) + 1); };
        for (const e of list) { e.inner = 0; while (open.length && open.at(-1).ts + open.at(-1).dur <= e.ts) add(open.pop()); if (open.length) open.at(-1).inner += e.tdur ?? e.dur; open.push(e); }
        while (open.length) add(open.pop());
    }
    return { events, own: [...own].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([l, us]) => [l, us / 1000 / seconds, count.get(l) / seconds]) };
}

export async function open(script, { scene = 'fight', view = 'phone', prepare = '' } = {}) {
    const g = await start({ effects: script !== 'off', scripts: script && script !== 'off' && script !== 'app' ? [script] : [], settings: { floating: scene === 'float' } });
    try {
        if (view !== 'phone') await g.turn(view);
        await SCENES[scene](g);
        if (prepare) console.log('prepared:', await g.ev(prepare.startsWith('@') ? fs.readFileSync(prepare.slice(1), 'utf8') : prepare));
        await sleep(6000);
        await g.send('Performance.enable');
        await g.ev(COUNT);
        g.pids = [g.pid, await g.renderer()];
    } catch (e) { await g.close(); throw e; }
    return g;
}

const r = (n) => Math.round(n), show = (load) => Object.entries(load).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${r(v)}`).join(', ');
const total = (load, side) => sum(Object.entries(load).filter(([k]) => k.startsWith(side)).map(([, v]) => v));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const o = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)));
    const scripts = (o.script || (o.effects === 'off' ? 'off' : 'app')).split(','), seconds = Number(o.seconds) || 20, all = new Map();
    fs.mkdirSync(OUT, { recursive: true });
    for (let round = 0; round < (Number(o.rounds) || 1); round++) for (const script of scripts) {
        const name = `${o.scene || 'fight'}-${o.view || 'phone'}-${path.basename(script).replace(/\.user\.js$|\.js$/, '')}`, g = await open(script, o);
        try {
            const q = await quick(g, g.pids, seconds);
            if (!all.has(name)) all.set(name, []);
            all.get(name).push(q);
            console.log(`${name}: page ${r(total(q.load, 'page'))} + app ${r(total(q.load, 'app'))} ms/s | ${show(q.load)}\n   main thread: ${Object.entries(q.page).map(([k, v]) => k.replace('Duration', '') + ' ' + r(v)).join(', ')} | frames ${q.gaps.fps.toFixed(1)}/s, >33 ms ${r(q.gaps.slow)}/min, >100 ms ${r(q.gaps.stuck)}/min, worst ${r(q.gaps.worst)} | Milky Way Animated ${q.own.fps.toFixed(1)}/s, >50 ms ${r(q.own.slow)}/min, >100 ms ${r(q.own.stuck)}/min, worst ${r(q.own.worst)} | drawn ${q.drawn.toFixed(1)}/s | ${r(q.mhz)} MHz, graphics chip ${r(q.gpu)} % | errors ${g.errors.length}`);
            if ('deep' in o && !round) {
                console.log('   threads', Object.entries(q.names).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${r(v)}`).join(', '));
                const f = await functions(g, 10), t = await trace(g, 5);
                fs.writeFileSync(path.join(OUT, name + '.cpuprofile'), JSON.stringify(f.profile)); fs.writeFileSync(path.join(OUT, name + '.trace.json'), JSON.stringify({ traceEvents: t.events }));
                fs.writeFileSync(path.join(OUT, name + '.txt'), ['own time, ms/s', ...f.own.map(([k, v]) => v.toFixed(1) + '  ' + k), '', 'with what it calls, ms/s', ...f.whole.map(([k, v]) => v.toFixed(1) + '  ' + k), '', 'trace: own ms/s, times/s', ...t.own.map(([k, v, n]) => `${v.toFixed(1)}  ${n.toFixed(0)}x  ${k}`)].join('\n'));
                await g.shot(path.join(OUT, name + '.png'), { full: true });
            }
        } finally { await g.close(); }
    }
    if (scripts.length > 1 || all.values().next().value.length > 1) for (const [name, list] of all) { const mean = (f) => sum(list.map(f)) / list.length; console.log(`mean ${name}: page ${r(mean((q) => total(q.load, 'page')))} + app ${r(mean((q) => total(q.load, 'app')))} = ${r(mean((q) => total(q.load, 'page') + total(q.load, 'app')))} ms/s, Milky Way Animated ${mean((q) => q.own.fps).toFixed(1)}/s with >100 ms ${mean((q) => q.own.stuck).toFixed(1)}/min, frames ${mean((q) => q.gaps.fps).toFixed(1)}, >100 ms ${mean((q) => q.gaps.stuck).toFixed(1)}, ${r(mean((q) => q.mhz))} MHz, graphics chip ${r(mean((q) => q.gpu))} %, main ${r(mean((q) => q.load['page: main'] || 0))}, drawn ${mean((q) => q.drawn).toFixed(0)} (${list.map((q) => r(total(q.load, 'page') + total(q.load, 'app'))).join(' ')})`); }
    fs.writeFileSync(path.join(OUT, 'last.json'), JSON.stringify(Object.fromEntries(all), null, 1));
}
