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
        remove() { children.splice(children.indexOf(this), 1); this.isConnected = false; },
        getBoundingClientRect: () => ({ width: 200, height: 300 }),
    });
    nodes.set(panel, element());
    const document = {
        documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } },
        head: element(), body: { children, append(...els) { for (const e of els) { e.isConnected = true; children.push(e); } } },
        querySelector: (s) => nodes.get(s) || null, querySelectorAll: (s) => nodes.has(s) ? [nodes.get(s)] : [],
        hasFocus: noop, addEventListener: noop, getElementById: noop, createElement: element, createElementNS: element,
    };
    const context = {
        document, navigator: {}, localStorage: { getItem: noop }, addEventListener: noop, innerWidth: 390, innerHeight: 780,
        matchMedia: () => narrow, getComputedStyle: () => ({ visibility: 'visible' }),
        console: { warn: (m) => warnings.push(m), error: (...args) => errors.push(args) },
        setTimeout, clearTimeout, EventTarget, HTMLAnchorElement: class {}, MessageEvent: class { get data() { return ''; } },
        MutationObserver: class { constructor(fn) { this.fn = fn; } observe(_, { subtree }) { if (subtree) change = this.fn; } }, // the one in core.js
    };
    context.window = context;
    const { app, feature, config } = runInNewContext(`(function(){ 'use strict'; const config = {};
        ${mods}
        return { app, feature, config };
    })()`, context);
    const round = () => { change(); tick(200); };
    tick(200);
    t.after(() => assert.deepEqual(errors, []));
    return {
        app, feature, config, nodes, tick, round, classes, children, warnings,
        health: () => structuredClone(app.health()), width: (fits) => { narrow.matches = fits; for (const fn of resized) fn(); },
    };
}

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
    app.configure({ bottomNav: true });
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
    app.configure({ bottomNav: false }); nav(false);
});
