// Read only public build files. Neither our scripts nor the game's code are run.
import { readdirSync, readFileSync } from 'node:fs';

const assets = new URL('../app/src/main/assets/', import.meta.url);
const extras = {
    'milky-way-animated.user.js': 'Milky Way Animated', 'theme.js': 'themes',
    'celebrate.js': 'celebrations',
};

export function collect(file, source) {
    const refs = new Map(), local = new Set();
    const optional = extras[file.split('/').pop()];
    source = source.replace(/^[ \t]*\/\/.*$/gm, '');
    for (const m of source.matchAll(/(--[\w-]+)\s*:|setProperty\(['"](--[\w-]+)/g)) local.add(m[1] || m[2]);
    const scriptStyle = source.match(/addStyle\('mwa-script-layout',[^`]*`[\s\S]*?\n`\);/);
    const barStyle = source.match(/html\.mwa-nav\{[\s\S]*?\n`\);/);
    const nav = source.indexOf('function navEntries(');
    const inside = (section, at) => section && at >= section.index && at < section.index + section[0].length;
    const lines = [0];
    for (const m of source.matchAll(/\n/g)) lines.push(m.index + 1);
    function add(at, kind, name) {
        if (/^(?:--)?(?:tm|mwi|mwan|mwa)-/.test(name)) return;
        const line = lines.findLastIndex((start) => start <= at) + 1;
        const extra = inside(scriptStyle, at) ? 'script layout'
            : inside(barStyle, at) || (nav >= 0 && at >= nav) ? 'bottom bar' : optional;
        refs.set([line, kind, name].join(), { file, line, kind, name, ...(extra && { optional: extra }) });
    }
    const stem = (at, name) => add(at, 'class', name.startsWith('Mui') ? name : name + '__');
    for (const m of source.matchAll(/\b(?:cls|gameClass)\(\s*['"`]([\w-]+)['"`]/g)) stem(m.index, m[1]);
    for (const m of source.matchAll(/\[([^\[\]]+)\]\s*\.map\(\s*(cls\s*\)|\(\w+\)\s*=>\s*`\[class\*=)/g)) {
        for (const item of m[1].matchAll(/['"]([\w-]+)['"]/g)) {
            if (m[2].startsWith('cls')) stem(m.index + 1 + item.index, item[1]);
            else add(m.index + 1 + item.index, 'class', item[1]);
        }
    }
    for (const m of source.matchAll(/\[class\s*\*=\s*['"]([\w-]+)['"]\s*\]|\.(Mui[\w-]+)/g)) add(m.index, 'class', m[1] || m[2]);
    for (const m of source.matchAll(/\/(?:\^)?(\w+_)(\w+|\([\w|]+\))__\//g)) {
        for (const part of m[2].replace(/[()]/g, '').split('|')) stem(m.index, m[1] + part);
    }
    for (const m of source.matchAll(/\bonMessage\(\s*['"]([\w-]+)['"]/g)) add(m.index, 'message', m[1]);
    for (const m of source.matchAll(/for \(const (\w+) of \[([^\]]+)\]\)\s*\{?\s*onMessage\(\s*(\w+)\s*,/g)) {
        if (m[1] === m[3]) for (const item of m[2].matchAll(/['"]([\w-]+)['"]/g)) add(m.index, 'message', item[1]);
    }
    // Milky Way Animated uses both method shorthand and key: callback in its dispatch table.
    const table = /\bHANDLERS\s*=\s*\{[\s\S]*?\n\s*\};/.exec(source);
    if (table) {
        const indent = /\n([ \t]*)\S/.exec(table[0])?.[1];
        for (const m of table[0].matchAll(/^([ \t]*)([a-z]\w*)\s*[:(]/gm)) {
            if (m[1] === indent) add(table.index + m.index + indent.length, 'message', m[2]);
        }
    }
    for (const m of source.matchAll(/(?<!\.add\()['"]([\w-]+_sprite)['"]/g)) add(m.index, 'sprite', m[1]); // not the monster Jungle Sprite, whose drawing is added under its name
    for (const m of source.matchAll(/\blocalStorageUtil\b/g)) add(m.index, 'global', m[0]);
    for (const m of source.matchAll(/\b(?:util|localStorageUtil)\.(\w+)\s*\(/g)) add(m.index, 'global', m[1]);
    for (const m of source.matchAll(/\b(?:var|getPropertyValue)\(\s*['"]?(--[\w-]+)|(--color-[\w-]+)(?=:)/g)) {
        if (m[2] || !local.has(m[1])) add(m.index, 'variable', m[1] || m[2]);
    }
    // The theme probes extra opacity variants only if they exist. Check the base shades.
    for (const m of source.matchAll(/for \(const step of \[([\d, ]+)\].*?shift\(`(--[\w-]+)\$\{step\}/g)) {
        for (const step of m[1].split(',')) add(m.index, 'variable', m[2] + step.trim());
    }
    return [...refs.values()].sort((a, b) => a.line - b.line);
}

export function check(refs, game) {
    const classes = [...new Set(game.match(/\b[\w-]+__[\w-]+/g))];
    const mui = new Set(game.match(/\bMui[\w-]+/g));
    // MUI also generates class names from a component and its registered slots.
    for (const m of game.matchAll(/['"](Mui\w+)['"]\s*,\s*\[([^\]]*)\]/g)) {
        for (const slot of m[2].matchAll(/['"]([\w-]+)['"]/g)) mui.add(m[1] + '-' + slot[1]);
    }
    const variables = new Set(game.match(/--[\w-]+(?=["']?\s*:)/g));
    const tests = {
        class: (name) => name.startsWith('Mui') ? mui.has(name) : classes.some((c) => c.includes(name)),
        message: (name) => new RegExp(`(?:["']${name}["']|\\b${name}\\s*:)`).test(game),
        sprite: (name) => new RegExp(`\\b${name}\\.`).test(game),
        global: (name) => new RegExp(`\\b${name}\\b`).test(game),
        variable: (name) => variables.has(name),
    };
    const results = new Map(), missing = [];
    for (const ref of refs) {
        const key = ref.kind + ' ' + ref.name;
        if (!results.has(key)) results.set(key, tests[ref.kind](ref.name));
        if (!results.get(key)) missing.push(ref);
    }
    return { checked: results.size, failed: [...results.values()].filter((ok) => !ok).length, missing };
}

export async function readGame(request = fetch) {
    const home = 'https://www.milkywayidle.com/', controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]);
    async function read(url) {
        const response = await request(url, { signal, redirect: 'error' });
        if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
        const text = await response.text();
        if (!text.trim() || (url !== home && /^\s*</.test(text))) throw new Error(`Unexpected content at ${url}`);
        return text;
    }
    try {
        const [page, manifest] = await Promise.all([read(home), read(home + 'asset-manifest.json')]);
        const { files, entrypoints = [] } = JSON.parse(manifest);
        const urls = [...new Set([...Object.values(files), ...entrypoints].map((path) => new URL(path, home).href))]
            .filter((url) => /\.(js|css)$/.test(new URL(url).pathname));
        if (!urls.length || urls.some((url) => !url.startsWith(home + 'static/'))) throw new Error('Unexpected chunk list in asset-manifest.json');
        const parts = [page, manifest], queue = urls.values();
        async function worker() {
            for (const url of queue) parts.push(await read(url));
        }
        await Promise.all(Array.from({ length: 6 }, worker));
        return { game: parts.join('\n'), chunks: urls.length };
    } finally { controller.abort(); }
}

async function main() {
    const json = process.argv.includes('--json');
    try {
        const files = readdirSync(new URL('mods/', assets)).filter((f) => f.endsWith('.js')).sort().map((f) => 'mods/' + f);
        files.push('bundled/milky-way-animated.user.js');
        const refs = files.flatMap((file) => collect(file, readFileSync(new URL(file, assets), 'utf8')));
        const { game, chunks } = await readGame();
        const result = check(refs, game);
        if (json) console.log(JSON.stringify({ ...result, chunks }));
        else {
            let last;
            for (const { file, line, kind, name, optional } of result.missing) {
                if (last !== file) console.log(last = file);
                console.log(`  ${line}  ${kind} ${name}${optional ? ' (optional: ' + optional + ')' : ''}`);
            }
            console.log(`Checked ${result.checked} game references across ${chunks} chunks, ${result.failed} missing.`);
        }
        return result.failed ? 1 : 0;
    } catch (e) {
        const error = e.cause?.message || e.message;
        if (json) console.log(JSON.stringify({ error }));
        else console.error('Check failed:', error);
        return 2;
    }
}

if (import.meta.main) process.exitCode = await main();
