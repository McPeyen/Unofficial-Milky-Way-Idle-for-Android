import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(new URL('../app/src/main/assets/mods/' + name + '.js', import.meta.url), 'utf8');
const hit = { kind: 'hit', who: 'me', style: 'slash' }, crit = { ...hit, crit: true };
const kill = { kind: 'kill', who: 'me' }, down = { kind: 'down', on: 'me' };
const noop = () => {};

function page() {
    let now = 0, frame, timer;
    const events = {}, posts = [], cards = [], buzzes = [], config = { fightHaptics: true }, app = {};
    const listen = (event, fn) => (events[event] ||= []).push(fn);
    const el = () => ({
        append: noop, setAttribute: noop, style: { setProperty: noop },
        remove() { cards.splice(cards.indexOf(this), 1); },
    });
    const document = {
        addEventListener: listen, body: { append: (card) => cards.push(card) },
        documentElement: { classList: { contains: (cls) => cls === 'mwa-float' && document.floating } },
    };
    const context = {
        document, config, app, addEventListener: listen, onMessage: listen,
        $$: () => [], navEntries: () => [], buzz: (kind) => buzzes.push(kind), calm: () => true, guard: (fn) => fn,
        addStyle: noop, onBack: noop, performance: { now: () => now }, requestAnimationFrame: (fn) => { frame = fn; return 1; },
        setTimeout: (fn, ms) => { timer = { fn, ms }; return 1; }, clearTimeout: () => { timer = null; },
        post: (type, data) => posts.push({ type, ...data }), el, T: (en) => en,
    };
    context.window = context;
    const api = runInNewContext(read('celebrate') + '\n' + read('feel') + '\n;({ chooseFeel, limitFeel })', context);
    const fire = (name, e) => events[name].forEach((fn) => fn(e));
    return {
        ...api, posts, config, cards, buzzes, app, context, fire, timer: () => timer,
        send: (detail) => fire('milky-way-animated', { detail }),
        hide: (hidden) => { document.hidden = hidden; fire('visibilitychange'); },
        at: (ms) => { now = ms; const fn = frame; frame = null; if (fn) fn(); },
    };
}
const { chooseFeel, limitFeel } = page();
const batch = (moments, history = [], now = 0) => limitFeel(moments.map(chooseFeel).filter(Boolean), history, now);

test('fight vibration has its own switch and is only for my hits, crits, kills and falls', () => {
    for (const m of [hit, crit, kill, down]) {
        const kind = m.crit ? 'crit' : m.kind;
        assert.equal(chooseFeel(m), kind);
        for (const who of ['foe', 'ally']) assert.equal(chooseFeel({ ...m, who, on: who }), undefined);
        for (const [config, posts] of [[{ fightHaptics: true, haptics: false }, [{ type: 'haptic', kind }]], [{ fightHaptics: false, haptics: true }, []]]) {
            const p = page();
            Object.assign(p.config, config);
            p.send(m); p.at(0);
            assert.deepEqual(p.posts, posts);
        }
    }
});

test('moments that are only seen, and kinds from another version, are ignored', () => {
    const p = page();
    for (const kind of ['swing', 'miss', 'heal', 'wave', 'work', 'done', 'stream', 'rare', 'level', 'unknown', undefined]) p.send({ kind, who: 'me', skill: 'alchemy', style: 'magic' });
    p.send(null); p.send(undefined); p.send({}); p.at(0);
    assert.deepEqual(p.posts, []);
});

test('a crowd of simultaneous hits is one vibration, for the strongest of mine', () => {
    const crowd = ['foe', 'ally', 'me'].flatMap((who) => ['slash', 'ranged', 'stab', 'magic', 'smash'].map((style) => ({ ...hit, style, who })));
    assert.equal(batch(crowd).haptic, 'hit');
    assert.equal(batch([...crowd, crit]).haptic, 'crit');
    assert.equal(batch([crit, kill, ...crowd]).haptic, 'kill');
    assert.equal(batch([...crowd, crit, down, kill, { kind: 'rare' }]).haptic, 'down');
    assert.equal(batch([{ ...crit, who: 'ally' }, { ...down, on: 'foe' }]).haptic, undefined);
    const p = page();
    for (const m of [...crowd, crit, down, kill]) p.send(m);
    p.at(0);
    assert.deepEqual(p.posts, [{ type: 'haptic', kind: 'down' }]);
});

test('rolling limits leave room for later highlights and expire exactly on the boundary', () => {
    let history = [];
    for (const ms of [660, 740, 820, 900, 980, 1060]) {
        const result = batch([hit], history, ms);
        assert.equal(!!result.haptic, ms < 820);
        history = result.history;
    }
    const burst = batch([crit, kill, down], history, 1140);
    assert.equal(burst.haptic, 'down');
    assert.equal(batch([crit], burst.history, 1659).haptic, undefined);
    assert.equal(batch([crit], burst.history, 1660).haptic, 'crit');
});

test('a sustained fight stays within the budget in every rolling second', () => {
    const p = page(), recent = [], felt = new Set();
    for (let ms = 0; ms < 30000; ms += 37) {
        p.send(hit);
        p.send({ kind: 'swing', who: 'ally' });
        p.send([crit, kill, down, { kind: 'wave' }, { kind: 'heal', on: 'me' }][ms % 5]);
        p.at(ms);
        while (recent.length && recent[0].at <= ms - 1000) recent.shift();
        for (const event of p.posts.splice(0)) {
            assert.equal(event.type, 'haptic');
            recent.push({ ...event, at: ms });
            felt.add(event.kind);
        }
        assert.ok(recent.length <= 3);
        assert.ok(recent.filter((e) => e.kind === 'hit').length <= 2);
    }
    assert.ok(felt.size >= 3);
});

test('a celebration vibrates as its card appears, including queued cards', () => {
    const p = page();
    p.config.celebrations = true;
    p.app.preview('level'); p.app.preview('drop'); p.at(0);
    assert.equal(p.buzzes.length, 1);
    assert.equal(p.cards.length, 1);
    p.timer().fn(); p.send({ kind: 'rare', skill: 'combat' }); p.at(2800);
    assert.equal(p.buzzes.length, 2);
    assert.equal(p.cards.length, 1);
    p.timer().fn();
    assert.deepEqual([p.buzzes.length, p.cards.length], [2, 0]);
    assert.deepEqual(p.posts, []);
});

test('skill and item updates are celebrated without Milky Way Animated, and not with the switch off', () => {
    for (const celebrations of [true, false]) {
        const p = page(), itemHrid = '/items/star', skillHrid = '/skills/milking';
        p.config.celebrations = celebrations;
        p.context.localStorageUtil = { getInitClientData: () => ({
            itemDetailMap: { [itemHrid]: { name: 'Star' } },
            actionDetailMap: { cow: { rareDropTable: [{ itemHrid, dropRate: 0.001 }] } },
        }) };
        p.fire('init_character_data', { characterSkills: [{ skillHrid, level: 2 }] });
        assert.deepEqual(p.buzzes, []);
        p.fire('action_completed', {
            endCharacterAction: { actionHrid: '/actions/milking/cow' },
            endCharacterSkills: [{ skillHrid, level: 3 }],
            endCharacterItems: [{ itemHrid, hash: 'star', count: 1 }],
        });
        assert.equal(p.cards.length, celebrations ? 1 : 0);
        if (celebrations) p.timer().fn();
        assert.deepEqual(p.buzzes, celebrations ? ['level', 'drop'] : []);
    }
});

test('hidden and disabled frames cannot vibrate on return', () => {
    const p = page();
    p.send(hit); p.hide(true); p.send(down); p.hide(false); p.at(100);
    p.send(crit); p.config.fightHaptics = false; p.at(200);
    p.config.fightHaptics = true; p.at(300);
    assert.deepEqual(p.posts, []);
});

test('hidden and floating scenes spend none of the next visible frame’s budget', () => {
    const p = page();
    for (const ms of [0, 5, 8]) { p.send(crit); p.at(ms); }
    p.send(crit); p.at(9);
    assert.equal(p.posts.splice(0).length, 3);
    p.hide(true); p.hide(false);
    p.context.document.floating = true;
    for (const ms of [10, 11, 12]) { p.send(crit); p.at(ms); }
    assert.deepEqual(p.posts, []);
    p.context.document.floating = false;
    for (const [i, m] of [hit, hit, down].entries()) { p.send(m); p.at(20 + i); }
    assert.deepEqual(p.posts.map((m) => m.kind), ['hit', 'hit', 'down']);
});

test('damage over time makes no vibration', () => {
    assert.equal(chooseFeel({ kind: 'hit', who: 'me', on: 'foe', style: '' }), undefined);
    assert.equal(chooseFeel({ kind: 'hit', who: 'me', on: 'foe', style: '', crit: true }), 'crit');
});
