import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (part) => readFileSync(new URL('../app/src/main/assets/mods/' + part + '.js', import.meta.url), 'utf8');
const cls = (stem) => `[class*="${stem}__"]`;
const noop = () => {};
const panel = cls('GamePage_gamePanel'), fight = cls('BattlePanel_battleArea'), hp = cls('Header_hpMpBars');

function element() {
    const attrs = new Map();
    return {
        style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
        classList: new Set(), children: [], textContent: '', isConnected: false,
        getAttribute: (k) => attrs.get(k), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
        append(...nodes) { for (const n of nodes) { n.parentElement = this; n.isConnected = true; this.children.push(n); } },
        remove() { this.isConnected = false; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((n) => n !== this); },
    };
}

function load(t) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 100000 });
    const root = element(), body = element(), nodes = new Map(), events = new Map(), messages = [], clicks = [], errors = [];
    root.classList.remove = (...names) => names.forEach((n) => root.classList.delete(n));
    const links = ['inventory', 'combat', 'milking'].map((key) => ({
        key, active: key === 'inventory', link: { click() {
            clicks.push(key);
            for (const e of links) e.active = e.key === key;
        } },
    }));
    nodes.set(panel, element());
    nodes.set(cls('NavigationBar_navigationLink'), links[0].link);
    let changed;
    const document = {
        documentElement: root, head: element(), body, getElementById: noop, createElement: element,
        querySelector: (s) => nodes.get(s), querySelectorAll: (s) => nodes.get(s) || [],
    };
    const ctx = {
        document, navigator: {}, localStorage: { getItem: noop }, innerWidth: 192, innerHeight: 108,
        addEventListener: (name, fn) => events.set(name, fn), removeEventListener: (name) => events.delete(name),
        MwiNative: { postMessage: (data) => messages.push(JSON.parse(data)) },
        MutationObserver: class { constructor(fn) { changed = fn; } observe() {} },
        MessageEvent: class { get data() { return ''; } }, setTimeout, clearTimeout, setInterval, clearInterval, Date,
        console: { warn: noop, error: (...args) => errors.push(args) }, navEntries: () => links, QUIET: ['milking', 'inventory', 'combat'],
    };
    ctx.window = ctx;
    const { app, layers, streams } = runInNewContext(`(function(){'use strict'; const config = {}, streams = [], stream = (id) => streams.push(id);
        ${read('core')}
        ${read('float')}
        return { app, layers, streams };
    })()`, ctx);
    const info = { action: 'Cheese', progress: { value: 0.4 }, endsAt: 107000, idle: false };
    app.status = () => info;
    const round = () => { changed(); t.mock.timers.tick(root.classList.has('mwa-float') ? 500 : 200); };
    round();
    t.after(() => assert.deepEqual(errors, []));
    return { app, layers, streams, info, root, body, events, ctx, nodes, clicks, links, round,
        reports: () => messages.filter((m) => m.type === 'watch').map((m) => m.ok) };
}

test('only an active game without an open sheet is watchable, and changes are sent once', (t) => {
    const { nodes, info, round, reports, layers } = load(t);
    round();
    info.idle = true; round(); round();
    info.idle = false; round();
    layers.push({}); round();
    layers.pop(); round();
    nodes.delete(panel); round();
    assert.deepEqual(reports(), [true, false, true, false, true, false]);
});

test('turning the switch off and on works without a reload, unknown activity stays off', (t) => {
    const { app, info, round, reports } = load(t);
    app.configure({ floating: false });
    app.configure({ floating: true });
    delete info.idle; round();
    assert.deepEqual(reports(), [true, false, true, false]);
});

test('a replacement page can be told to float before the game appears', (t) => {
    const { nodes, app, root, round } = load(t);
    nodes.delete(panel);
    app.floating(true);
    assert.ok(!root.classList.has('mwa-float'));
    nodes.set(panel, element()); round();
    assert.ok(root.classList.has('mwa-float'));
    nodes.delete(panel); round();
    assert.ok(!root.classList.has('mwa-float'));
});

test('the endless sound ends with the large page, so that it is asked for anew afterwards', (t) => {
    const { app, streams, round } = load(t);
    assert.equal(streams.join('|'), '');
    app.floating(true); round(); app.floating(false); app.floating(true);
    assert.deepEqual([...streams], ['', '']);
});

test('a fight borrows Combat once and goes back by key even when the game replaces a link', (t) => {
    const { nodes, app, body, clicks, links, round } = load(t);
    nodes.set(hp, element());
    app.floating(true); round(); app.floating(true);
    assert.deepEqual(clicks, ['combat']);
    const area = element();
    nodes.set(fight, area); round();
    assert.equal(area.getAttribute('data-mwa-scene'), '');
    assert.equal(body.children.length, 0);
    links[0].link = { click: () => clicks.push('new inventory') };
    app.floating(false); app.floating(false);
    assert.deepEqual(clicks, ['combat', 'new inventory']);
    assert.equal(area.getAttribute('data-mwa-scene'), undefined);
});

for (const [chosen, expected] of [['Zones', ['Battle #178', 'Zones']], ['Find party', []], ['My party', []], ['Battle #178', []]]) test(`on Combat itself only the zones make room for the fight: ${chosen}`, (t) => {
    const { nodes, app, body, clicks, links, round } = load(t);
    links[0].active = false; links[1].active = true;
    let open = chosen;
    const tabs = ['Zones', 'Find party', 'My party', 'Battle #178'].map((textContent) => ({
        textContent, isConnected: true, closest: () => tabs, getAttribute: () => String(textContent === open), click: () => { open = textContent; clicks.push(textContent); },
    }));
    // What the zones hold are tabs as well
    if (chosen === 'Zones') tabs.push({ textContent: 'Planet 2', closest: () => body, getAttribute: () => 'true', click: () => clicks.push('Planet 2') });
    nodes.set(cls('CombatPanel_tabsComponentContainer') + ' [role="tab"]', tabs);
    nodes.set(hp, element());
    app.floating(true); round();
    assert.equal(body.children.length, 1); // the card, as this page draws no fight
    app.floating(false);
    assert.deepEqual(clicks, expected);
    assert.equal(open, chosen);
});

test('nothing is left or restored once the fight is over and the game has changed the tab itself', (t) => {
    const { nodes, app, clicks, links } = load(t);
    links[0].active = false; links[1].active = true;
    let open = 'Zones';
    const tab = (textContent) => ({ textContent, isConnected: true, closest: noop, getAttribute: () => String(textContent === open), click: () => { open = textContent; clicks.push(textContent); } });
    const at = cls('CombatPanel_tabsComponentContainer') + ' [role="tab"]';
    nodes.set(at, ['Zones', 'Find party', 'Battle #178'].map(tab)); nodes.set(hp, element());
    app.floating(true);
    open = 'Zones'; nodes.set(at, ['Zones', 'Find party'].map(tab));
    app.floating(false);
    assert.deepEqual(clicks, ['Battle #178']);
});

test('the skill scene scales with the window, follows replacements and leaves the DOM in place', (t) => {
    const { nodes, app, root, events, ctx, round, clicks } = load(t);
    const a = element(), b = element(), stage = element(), page = element();
    a.append(stage); page.append(a, b);
    nodes.set('.mwan-stage', stage);
    app.floating(true);
    assert.equal(stage.parentElement, a);
    assert.equal(a.getAttribute('data-mwa-scene'), '');
    assert.ok(root.classList.has('mwa-float'));
    assert.equal(root.style['--mwa-zoom'], 0.48);
    ctx.innerWidth = 320; ctx.innerHeight = 180; events.get('resize')();
    assert.equal(root.style['--mwa-zoom'], 0.8);
    assert.equal(page.getAttribute('data-mwa-way'), ''); // what lies beside the way to the scene is not rendered
    b.append(element()); nodes.set('.mwan-stage', b.children[0]); round();
    assert.equal(a.getAttribute('data-mwa-scene'), undefined);
    assert.equal(b.getAttribute('data-mwa-scene'), '');
    app.floating(false);
    assert.equal(b.getAttribute('data-mwa-scene'), undefined);
    assert.equal(page.getAttribute('data-mwa-way'), undefined);
    assert.ok(!root.classList.has('mwa-float'));
    assert.ok(!events.has('resize'));
    assert.equal(root.style['--mwa-zoom'], undefined);
    assert.deepEqual(clicks, []);
});

test('the card counts down without mutations, clamps progress and clears on idle or exit', (t) => {
    const { app, info, body, round } = load(t);
    app.floating(true);
    const [title, bar, left] = body.children[0].children;
    assert.equal(title.textContent, 'Cheese');
    assert.equal(bar.children[0].style.transform, 'scaleX(0.4)');
    assert.equal(left.textContent, '00:07');
    info.progress = { value: 1.2 };
    t.mock.timers.tick(1000);
    assert.equal(left.textContent, '00:06');
    assert.equal(bar.children[0].style.transform, 'scaleX(1)');
    info.idle = true; round();
    assert.equal(title.textContent, 'Idle');
    assert.equal(left.textContent, '');
    app.floating(false); t.mock.timers.tick(2000);
    assert.equal(body.children.length, 0);
});

test('without the app header the native header identifies idle, action and animation time', (t) => {
    const { app, nodes, round, reports, body } = load(t);
    delete app.status; round();
    nodes.set(cls('Header_displayName'), { textContent: 'Milk' });
    nodes.set(cls('Header_stopButtonContainer'), element());
    nodes.set(cls('Header_progressBarContainer') + ' ' + cls('ProgressBar_innerBar'), {
        getAnimations: () => [{ effect: { getComputedTiming: () => ({ progress: 0.25, endTime: 4000, localTime: 1000 }) } }],
    });
    round();
    assert.deepEqual(reports(), [true, false, true]);
    app.floating(true);
    const [title, bar, left] = body.children[0].children;
    assert.equal(title.textContent, 'Milk');
    assert.equal(bar.children[0].style.transform, 'scaleX(0.25)');
    assert.equal(left.textContent, '00:03');
});

test('feature errors release the scene and zoom, and restore the previous page', (t) => {
    const { nodes, app, root, clicks, body } = load(t);
    nodes.set(hp, element());
    app.floating(true);
    app.status = () => { throw new Error('broken header'); };
    app.floating(true);
    assert.equal(app.health().float.errors, 1);
    assert.ok(!root.classList.has('mwa-float'));
    assert.equal(root.style['--mwa-zoom'], undefined);
    assert.equal(body.children.length, 0);
    assert.deepEqual(clicks, ['combat', 'inventory']);
});
