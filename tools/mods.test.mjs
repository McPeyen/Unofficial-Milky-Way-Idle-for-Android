import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL('../app/src/main/' + path, import.meta.url), 'utf8');
const order = /FILES = listOf\(([^)]+)\)/.exec(read('java/com/mcpeyen/unofficialmilkywayidle/PageMods.kt'))[1];
const mods = [...order.matchAll(/"([^"]+\.js)"/g)].map((m) => read('assets/mods/' + m[1])).join('\n');
const cls = (stem) => `[class*="${stem}__"]`;
const panel = cls('GamePage_gamePanel');
const noop = () => {};

function load(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const tick = (ms) => t.mock.timers.tick(ms);
    const warnings = [], errors = [], nodes = new Map(), children = [];
    let change;
    const resized = [];
    const narrow = { matches: true, addEventListener(_, fn) { resized.push(fn); } };
    const classes = new Set();
    const element = () => ({
        setAttribute: noop, append: noop, replaceChildren: noop, addEventListener: noop,
        style: { removeProperty: noop, setProperty: noop }, classList: { toggle: noop },
        remove() { if (this.isConnected) children.splice(children.indexOf(this), 1); this.isConnected = false; },
        getBoundingClientRect: () => ({ width: 200, height: 300 }),
    });
    nodes.set(panel, element());
    const document = {
        documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } },
        head: element(), body: { children, append(...els) { for (const e of els) { e.isConnected = true; children.push(e); } } },
        querySelector: (s) => nodes.get(s) || null, querySelectorAll: (s) => nodes.has(s) ? [nodes.get(s)] : [],
        hasFocus: noop, addEventListener: noop, getElementById: noop, createElement: element, createElementNS: element,
    };
    const sent = [], storage = new Map(), handlers = new Map();
    const key = (type, options) => type + (options === true || options?.capture ? '+' : '');
    const emit = (type, event) => {
        for (const k of [type + '+', type]) for (const fn of handlers.get(k) || []) fn(event);
    };
    const context = {
        document, navigator: {}, localStorage: { getItem: noop, setItem: (k, v) => storage.set(k, JSON.parse(v)) },
        MwiNative: { addEventListener: noop, postMessage: (s) => sent.push(JSON.parse(s)) }, innerWidth: 390, innerHeight: 780,
        performance, CustomEvent, dispatchEvent: noop, requestAnimationFrame: (fn) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout,
        addEventListener(type, fn, options) {
            const k = key(type, options);
            if (!handlers.has(k)) handlers.set(k, new Set());
            handlers.get(k).add(fn);
        },
        removeEventListener(type, fn, options) { handlers.get(key(type, options))?.delete(fn); },
        matchMedia: () => narrow, getComputedStyle: () => ({ visibility: 'visible' }),
        console: { warn: (m) => warnings.push(m), error: (...args) => errors.push(args) },
        setTimeout, clearTimeout, EventTarget, HTMLAnchorElement: class {}, MessageEvent: class { get data() { return ''; } },
        MutationObserver: class { constructor(fn) { this.fn = fn; } observe(_, { subtree }) { if (subtree) change = this.fn; } }, // the one in core.js
    };
    context.window = context;
    const { app, feature, config, slider, listeners } = runInNewContext(`(function(){ 'use strict'; const config = {};
        ${mods}
        return { app, feature, config, slider, listeners };
    })()`, context);
    const round = () => { change(); tick(200); };
    tick(200);
    t.after(() => assert.deepEqual(errors, []));
    return {
        app, feature, config, nodes, tick, round, classes, children, warnings,
        sent, storage, emit, slider, element, document,
        listenerCount: () => [...handlers.values()].reduce((n, set) => n + set.size, 0),
        message: (type, data) => listeners[type].forEach((fn) => fn(data)),
        health: () => structuredClone(app.health()), width: (fits) => { narrow.matches = fits; for (const fn of resized) fn(); },
    };
}

test('a second finger returns the sheet to rest and free releases every window listener', (t) => {
    const { slider, emit, element, children, listenerCount } = load(t);
    const before = listenerCount(), sheet = element(), heard = {}, opener = { closest: () => true, addEventListener: (type, fn) => { heard[type] = fn; } };
    sheet.offsetHeight = 100;
    const s = slider({ find: () => sheet, opener: '.handle' });
    const touch = (type, y, count = 1) => emit(type, {
        target: opener, timeStamp: 200 - y, touches: Array(count).fill({ clientX: 0, clientY: y }),
    });
    s.keep(); s.keep();
    assert.equal(listenerCount(), before + 4);
    touch('touchstart', 100); touch('touchmove', 90); touch('touchmove', 40);
    assert.equal(sheet.style.transform, 'translateY(50.000%)');
    touch('touchstart', 40, 2); touch('touchend', 40, 0);
    assert.equal(sheet.style.visibility, 'hidden');
    assert.equal(children.length, 0);
    s.free();
    assert.equal(listenerCount(), before);
    touch('touchstart', 100); touch('touchmove', 90); touch('touchmove', 30);
    assert.equal(children.length, 0);
    // The game drops the element under the finger: only that element still hears the finger leave
    s.keep(); touch('touchstart', 100); touch('touchmove', 90); touch('touchmove', 25);
    heard.touchend({ timeStamp: 400, touches: [] });
    assert.equal(sheet.style.visibility, 'visible');
    s.free();
    s.open();
    assert.equal(listenerCount(), before + 5);
    s.free();
    assert.equal(listenerCount(), before);
    s.keep();
    assert.equal(listenerCount(), before + 4);
    s.free();
});

test('rewards sound without cards, except while hidden', (t) => {
    const { app, sent, children, tick, document } = load(t);
    app.configure({ sound: true, rewards: true, soundVolume: 60, celebrations: false });
    app.preview('level'); app.preview('drop'); tick(20);
    assert.deepEqual(sent.filter((m) => m.type === 'sound').map((m) => m.id), ['level', 'rare']);
    assert.equal(children.length, 0);
    document.hidden = true;
    app.preview('level'); tick(20);
    assert.equal(sent.filter((m) => m.type === 'sound').length, 2);
});

test('local finish takes over only the game idle alert until disabled', (t) => {
    const { app, message, storage } = load(t);
    app.configure({ alerts: ['notifyIdle', 'notifyWhisper'], localFinish: true });
    message('init_character_data', { character: { id: 42, name: 'Jane' }, characterSkills: [], characterItems: [] });
    const alerts = () => storage.get('browserNotificationSettings_42');
    assert.equal(alerts().notifyIdle, false);
    assert.equal(alerts().notifyWhisper, true);
    app.configure({ localFinish: false });
    assert.equal(alerts().notifyIdle, true);
});

test('bench launch leaves unrelated old files in the temporary directory alone', async () => {
    const bench = readFileSync(new URL('bench/bench.mjs', import.meta.url), 'utf8');
    const removed = [], fs = {
        readdirSync: () => ['mwi-bench-results'], statSync: () => ({ mtimeMs: 0 }),
        rmSync: (file) => removed.push(file), mkdtempSync() { throw Error('stop before launch'); },
    };
    const launch = runInNewContext(bench.slice(bench.indexOf('async function launch()'), bench.indexOf('export async function shutdown')) + '\nlaunch',
        { fs, os: { tmpdir: () => 'tmp' }, path: { join: (...parts) => parts.join('/') } });
    await assert.rejects(launch(), /stop before launch/);
    assert.deepEqual(removed, []);
});

function sample(t) {
    const page = load(t), calls = [];
    const { nodes, feature, config } = page;
    nodes.set('#a', {}); nodes.set('#b', {});
    feature('sample', {
        when: () => config.enabled !== false,
        needs: { first: '#a', last: () => nodes.get('#b') },
        on: ({ first, last }) => calls.push(['on', first, last]),
        update: ({ first, last }) => calls.push(['update', first, last]),
        off: () => calls.push(['off']),
    });
    return { ...page, calls, offs: () => calls.filter(([what]) => what === 'off').length };
}

test('on runs once, update gets fresh elements, a setting takes effect immediately', (t) => {
    const { calls, nodes, app, classes, round, health, warnings, offs } = sample(t);
    const a = nodes.get('#a'), b = nodes.get('#b'), next = { replaced: true };
    nodes.set('#a', next);
    round();
    assert.deepEqual(calls, [['on', a, b], ['update', a, b], ['update', next, b]]);
    assert.ok(classes.has('mwa-f-sample'));
    app.configure({ enabled: false });
    assert.ok(!classes.has('mwa-f-sample'));
    round();
    assert.equal(offs(), 1);
    assert.deepEqual(health().sample, { on: false, missing: [], errors: 0 });
    assert.deepEqual(warnings, []);
    app.configure({ enabled: true });
    assert.ok(health().sample.on);
});

test('a brief gap recovers, a second gap expires on a quiet page and cleans up once', (t) => {
    const { nodes, tick, round, health, classes, warnings, offs, app } = sample(t);
    nodes.delete('#b'); round(); tick(2500);
    nodes.set('#b', {}); round(); tick(500);
    assert.equal(offs(), 0);
    nodes.delete('#b'); round();
    app.health().sample.missing.length = 0;
    tick(2999);
    assert.deepEqual(health().sample, { on: true, missing: ['last'], errors: 0 });
    tick(1);
    assert.ok(!classes.has('mwa-f-sample'));
    round(); tick(4000);
    assert.deepEqual(health().sample, { on: false, missing: ['last'], errors: 0 });
    assert.equal(offs(), 1);
    assert.deepEqual(warnings, ['[MWI app] sample is off: missing last']);
    nodes.set('#b', {}); round();
    assert.ok(health().sample.on);
});

test('hidden game time and gaps in different needs do not add up', (t) => {
    const { nodes, tick, round, offs } = sample(t);
    const game = nodes.get(panel);
    nodes.delete('#a'); round(); tick(1400);
    nodes.delete(panel); round(); tick(5000);
    nodes.set(panel, game); round(); tick(1800);
    nodes.delete('#b'); round(); tick(500);
    nodes.set('#a', {}); round(); tick(2299);
    assert.equal(offs(), 0);
    tick(1);
    assert.equal(offs(), 1);
});

test('a setting cancels a pending timeout, including after reactivation', (t) => {
    const { nodes, round, app, tick, warnings, offs, health } = sample(t);
    nodes.delete('#a'); round();
    app.configure({ enabled: false });
    app.configure({ enabled: true });
    assert.equal(health().sample.on, false);
    nodes.set('#a', {}); round(); tick(5000);
    assert.ok(health().sample.on);
    assert.equal(offs(), 1);
    assert.deepEqual(warnings, []);
});

for (const phase of ['on', 'update']) test(`a throw in ${phase} cleans up each attempt and stops at three`, (t) => {
    const { feature, classes, health, warnings, round, app } = load(t);
    let starts = 0, stops = 0;
    const fail = () => { throw new Error('broken'); };
    feature('fault', {
        needs: {},
        on() { starts++; if (phase === 'on') fail(); },
        update: fail,
        off() { stops++; },
    });
    assert.equal(stops, 1);
    assert.ok(!classes.has('mwa-f-fault'));
    round(); round(); round(); app.configure({});
    assert.equal(starts, 3);
    assert.equal(stops, 3);
    assert.deepEqual(health().fault, { on: false, missing: [], errors: 3 });
    assert.deepEqual(warnings, Array(3).fill('[MWI app] fault is off: Error: broken'));
});

test('nav needs a usable link, releases the rail on failure and follows width and settings', (t) => {
    const { nodes, round, app, tick, classes, children, width, health, warnings } = load(t);
    const rail = cls('GamePage_navPanel'), link = cls('NavigationBar_navigationLink');
    nodes.set(rail, {});
    const use = { closest: noop, getAttribute: () => 'icons.svg#combat' };
    const entry = { textContent: 'Fight', querySelector: noop, querySelectorAll: (s) => s === 'use' ? [use] : [] };
    app.configure({ mobileView: true });
    const nav = (on) => {
        assert.equal(health().nav.on, on);
        assert.equal(classes.has('mwa-f-nav'), on);
        assert.equal(classes.has('mwa-nav'), on);
        assert.deepEqual(children.map((e) => e.id), on ? ['mwa-bar', 'mwa-sheet'] : []);
    };
    nav(false);
    nodes.set(link, entry); round(); nav(true);
    nodes.delete(link); round(); tick(2999); nav(true);
    tick(1); nav(false);
    assert.deepEqual(warnings, ['[MWI app] nav is off: missing link']);
    nodes.set(link, entry); round(); nav(true);
    width(false); nav(false);
    width(true); nav(true);
    app.configure({ mobileView: false }); nav(false);
});
