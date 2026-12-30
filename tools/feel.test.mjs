import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(new URL('../app/src/main/assets/mods/' + name + '.js', import.meta.url), 'utf8');
const defaults = { sound: true, soundVolume: 80, fight: true, skills: true, rewards: true, fightHaptics: true };
const hit = { kind: 'hit', who: 'me', style: 'slash' }, crit = { ...hit, crit: true };
const kill = { kind: 'kill', who: 'me' }, down = { kind: 'down', on: 'me' };
const noop = () => {};

function page() {
    let now = 0, frame, timer, back, watch, configured;
    const events = {}, posts = [], cards = [], config = { ...defaults }, app = {};
    const listen = (event, fn) => (events[event] ||= []).push(fn);
    const el = (tag, cls, text) => ({
        tag, text, children: [], append(...nodes) { this.children.push(...nodes); }, setAttribute: noop, style: { setProperty: noop },
        remove() { cards.splice(cards.indexOf(this), 1); },
    });
    const document = {
        addEventListener: listen, body: { append: (card) => cards.push(card) },
        documentElement: { classList: { contains: (cls) => cls === 'mwa-float' && document.floating } },
    };
    const context = {
        document, config, app, stage: 'game', addEventListener: listen, onMessage: listen,
        $$: () => [], openLayers: () => document.layers || [], navEntries: () => [], alertAway: noop, buzz: noop, calm: () => true, guard: (fn) => fn,
        addStyle: noop, onConfig: (fn) => { configured ||= fn; }, onBack: (fn) => { back = fn; }, watch: (fn) => { watch = fn; },
        performance: { now: () => now }, requestAnimationFrame: (fn) => { frame = fn; return 1; },
        setTimeout: (fn, ms) => { timer = { fn, ms }; return 1; }, clearTimeout: () => { timer = null; },
        post: (type, data) => posts.push({ type, ...data }), el, T: (en) => en,
    };
    context.window = context;
    const api = runInNewContext(read('celebrate') + '\n' + read('feel') + '\n;({ chooseFeel, limitFeel })', context);
    const fire = (name, e) => events[name].forEach((fn) => fn(e));
    return {
        ...api, posts, config, cards, app, context, fire, timer: () => timer, back: () => back(), watch: () => watch(), configured: () => configured(),
        send: (detail) => fire('milky-way-animated', { detail }),
        hide: (hidden) => { document.hidden = hidden; fire('visibilitychange'); },
        at: (ms) => { now = ms; const fn = frame; frame = null; if (fn) fn(); },
    };
}
const { chooseFeel, limitFeel } = page();
const choose = (m, options, idle = 0) => chooseFeel(m, { ...defaults, ...options }, idle);
const batch = (moments, history = [], now = 0) => limitFeel(moments.map((m) => choose(m)), history, now);
const ids = (result) => Array.from(result.sounds, (s) => s.id);

test('weapons and skills only use known sounds', () => {
    const sounds = new Set([choose(crit).id, choose(kill).id, choose(down).id]);
    for (const [style, swing, impact] of [
        ['slash', 'swing_light', 'hit_slash'], ['stab', 'swing_light', 'hit_stab'], ['smash', 'swing_heavy', 'hit_smash'],
        ['magic', 'cast', 'hit_magic'], ['ranged', 'bow', 'hit_arrow'],
    ]) {
        assert.equal(choose({ kind: 'swing', style }).id, swing);
        assert.equal(choose({ ...hit, style }).id, impact);
        sounds.add(swing).add(impact);
    }
    for (const skill of 'milking foraging woodcutting cheesesmithing crafting tailoring cooking brewing'.split(' ')) {
        assert.equal(choose({ kind: 'work', skill }).id, skill);
        sounds.add(skill);
    }
    for (const kind of ['wave', 'heal', 'done', 'rare', 'level']) {
        assert.equal(choose({ kind }).id, kind);
        sounds.add(kind);
    }
    for (const skill of ['alchemy', 'enhancing']) { // an endless stream, without strokes and without an end to each action
        for (const kind of ['work', 'done']) assert.equal(choose({ kind, skill, count: 1 }), undefined);
        sounds.add(skill);
    }
    const files = readdirSync(new URL('../app/src/main/res/raw/', import.meta.url)).filter((name) => name.startsWith('sfx_'));
    assert.deepEqual([...sounds].map((id) => 'sfx_' + id + '.ogg').sort(), files.sort());
    for (const m of [{ kind: 'miss' }, { kind: 'work', skill: 'kill' }, { kind: 'unknown' }]) assert.equal(choose(m), undefined);
});

test('magic is one stream from its start to its end, whatever else happens', () => {
    const p = page(), flow = (skill) => p.send({ kind: 'stream', skill }), told = () => p.posts.splice(0).map((m) => `${m.type} ${m.id}`);
    for (let i = 0; i < 5; i++) flow('alchemy');
    p.send({ kind: 'work', skill: 'alchemy' }); p.send({ kind: 'done', skill: 'alchemy', count: 1 }); p.at(100);
    assert.deepEqual(told(), ['stream alchemy']); // said once, and nothing over it
    assert.equal(p.timer().ms, 1200);
    flow('enhancing');
    assert.deepEqual(told(), ['stream enhancing']);
    p.timer().fn(); // nothing more is drawn
    assert.deepEqual(told(), ['stream ']);
    flow('alchemy'); p.hide(true); flow('alchemy');
    assert.deepEqual(told(), ['stream alchemy', 'stream ']);
    p.hide(false); flow('alchemy');
    for (const off of [{ sound: false }, { skills: false }, { soundVolume: 0 }]) {
        Object.assign(p.config, off); p.configured();
        flow('alchemy');
        assert.deepEqual(told(), ['stream alchemy', 'stream ']);
        Object.assign(p.config, defaults); p.configured();
        flow('alchemy');
    }
    p.context.document.floating = true; p.configured(); flow('alchemy');
    assert.deepEqual(told(), ['stream alchemy', 'stream ']);
    flow('milking'); flow('kill');
    assert.deepEqual(told(), []);
});

test('fight vibration is independent and only for my hits, crits, kills and falls', () => {
    for (const m of [hit, crit, kill, down]) {
        const off = choose(m, { sound: false, fight: false, haptics: false });
        assert.equal(off.id, undefined);
        assert.equal(off.haptic, m.crit ? 'crit' : m.kind);
        assert.equal(choose(m, { fightHaptics: false }).haptic, undefined);
        for (const who of ['foe', 'ally']) assert.equal(choose({ ...m, who, on: who }).haptic, undefined);
    }
    assert.equal(choose(hit, { soundVolume: 0 }).id, undefined);
    assert.equal(choose({ kind: 'done' }, { skills: false }), undefined);
    assert.equal(choose({ kind: 'rare', skill: 'combat' }, { rewards: false }), undefined);
});

test('a crowd of simultaneous hits cannot bury a reward, down, kill, crit or my hit', () => {
    const result = batch(['foe', 'ally', 'me'].flatMap((who) => ['slash', 'ranged', 'stab', 'magic', 'smash'].map((style) =>
        ({ ...hit, style, who }))).concat(crit, down, kill, { kind: 'rare' }));
    assert.deepEqual(ids(result), ['rare', 'down', 'kill', 'crit', 'hit_slash', 'hit_arrow']);
    assert.equal(result.haptic, 'down');
    const ally = choose({ ...hit, who: 'ally' }), foe = choose({ ...hit, who: 'foe' });
    assert.ok(choose(hit).gain > ally.gain && ally.gain > foe.gain);
    assert.equal(batch([{ ...hit, who: 'foe' }, hit]).sounds[0].gain, choose(hit).gain);
});

test('a crowd in earlier frames leaves room for my hit and a reward', () => {
    const foes = ['slash', 'stab', 'magic', 'smash', 'ranged'].map((style) => ({ ...hit, style, who: 'foe' }));
    const first = batch(foes);
    assert.equal(first.sounds.length, 3);
    const next = batch([{ ...crit, who: 'ally' }, { ...kill, who: 'ally' }], first.history, 100);
    assert.equal(next.sounds.length, 1);
    const mine = batch([hit], next.history, 200);
    assert.equal(mine.sounds[0].gain, 1);
    assert.deepEqual(ids(batch([{ kind: 'level' }], mine.history, 300)), ['level']);
});

test('a reward that has sounded leaves room for the player going down', () => {
    const foes = ['slash', 'stab', 'magic'].map((style) => ({ ...hit, style, who: 'foe' }));
    const rare = batch([{ kind: 'rare' }], batch(foes).history, 100), fallen = batch([down], rare.history, 200);
    assert.deepEqual(ids(fallen), ['down']);
    assert.equal(batch([hit], fallen.history, 300).sounds.length, 1);
});

test('rolling limits leave room for later highlights and expire exactly on the boundary', () => {
    let history = [];
    for (const ms of [660, 740, 820, 900, 980, 1060]) {
        const result = batch([hit], history, ms);
        assert.equal(result.sounds.length, ms < 980 ? 1 : 0);
        assert.equal(!!result.haptic, ms < 820);
        history = result.history;
    }
    const burst = batch([crit, kill, down], history, 1140);
    assert.deepEqual(ids(burst), ['down']); // one place stays free for a reward
    assert.equal(burst.haptic, 'down');
    assert.deepEqual(ids(batch([crit], burst.history, 1659)), []);
    assert.equal(batch([crit], burst.history, 1659).haptic, undefined);
    assert.deepEqual(ids(batch([crit], burst.history, 1660)), ['crit']);
    assert.equal(batch([crit], burst.history, 1660).haptic, 'crit');
});

test('same sound needs 80 ms, duplicate rare announcements coalesce', () => {
    const history = batch([hit, { kind: 'rare' }]).history;
    assert.deepEqual(ids(batch([hit], history, 79)), []);
    assert.deepEqual(ids(batch([hit, { kind: 'rare' }], history, 80)), ['hit_slash']);
});

test('a celebration sounds as its card appears, including queued cards', () => {
    const p = page();
    p.config.celebrations = true;
    p.app.preview('level'); p.app.preview('drop'); p.at(0);
    assert.deepEqual(p.posts.map((m) => m.id), ['level']);
    p.timer().fn(); p.send({ kind: 'rare', skill: 'combat' }); p.at(2800);
    assert.deepEqual(p.posts.map((m) => m.id), ['level', 'rare']);
    assert.ok(p.posts.every((m) => m.type === 'sound'));
});

test('skill and item updates sound without Milky Way Animated or celebration cards', () => {
    const p = page(), itemHrid = '/items/star', skillHrid = '/skills/milking';
    p.config.celebrations = false;
    p.context.localStorageUtil = { getInitClientData: () => ({
        itemDetailMap: { [itemHrid]: { name: 'Star' } },
        actionDetailMap: { cow: { rareDropTable: [{ itemHrid, dropRate: 0.001 }] } },
    }) };
    p.fire('init_character_data', { characterSkills: [{ skillHrid, level: 2 }] });
    p.at(0);
    assert.deepEqual(p.posts, []);
    p.fire('action_completed', {
        endCharacterAction: { actionHrid: '/actions/milking/cow' },
        endCharacterSkills: [{ skillHrid, level: 3 }],
        endCharacterItems: [{ itemHrid, hash: 'star', count: 1 }],
    });
    p.at(10);
    assert.deepEqual(p.posts.map((m) => m.id), ['level', 'rare']);
    assert.equal(p.cards.length, 0);
});

test('a sustained fight stays within both budgets in every rolling second', () => {
    const p = page(), recent = [], last = new Map();
    for (let ms = 0; ms < 30000; ms += 37) {
        p.send(hit);
        p.send({ kind: 'swing', who: 'ally' });
        p.send([crit, kill, down, { kind: 'wave' }, { kind: 'heal', on: 'me' }][ms % 5]);
        p.at(ms);
        while (recent.length && recent[0].at <= ms - 1000) recent.shift();
        for (const event of p.posts.splice(0)) {
            recent.push({ ...event, at: ms });
            if (event.type !== 'sound') continue;
            if (last.has(event.id)) assert.ok(ms - last.get(event.id) >= 80);
            last.set(event.id, ms);
        }
        assert.ok(recent.filter((e) => e.type === 'sound').length <= 6);
        assert.ok(recent.filter((e) => e.type === 'haptic').length <= 3);
    }
    assert.ok(last.size >= 5);
});

test('plain hits fade after ten minutes, a new fight or touch restores them', () => {
    assert.equal(choose(hit, {}, 605000).gain, choose(hit).gain / 2);
    assert.equal(choose(crit, {}, 605000).gain, choose(crit).gain);
    const p = page();
    p.fire('new_battle', { combatStartTime: 1 });
    p.at(605000);
    p.fire('new_battle', { combatStartTime: 1 });
    p.send(hit); p.at(605001);
    p.fire('pointerdown'); p.send(hit); p.at(606001);
    p.at(1300000); p.fire('new_battle', { combatStartTime: 2 }); p.send(hit); p.at(1300001);
    const sounds = p.posts.filter((e) => e.type === 'sound');
    assert.deepEqual(sounds.map((s) => s.gain), [0.5, 1, 1]);
    for (const s of sounds) assert.ok(s.rate >= 0.94 && s.rate <= 1.06 && Math.abs(s.pan) <= 1);
});

test('hidden and disabled frames cannot play on return', () => {
    const p = page();
    p.send(hit); p.hide(true); p.send(down); p.hide(false); p.at(100);
    p.send(crit); p.config.sound = p.config.fightHaptics = false; p.at(200);
    assert.deepEqual(p.posts, []);
});

test('hidden and floating scenes spend none of the next visible frame’s budget', () => {
    const p = page();
    p.send({ kind: 'rare' }); p.at(0);
    p.hide(true); p.hide(false);
    p.context.document.floating = true;
    p.send({ kind: 'rare' }); p.send(hit); p.at(10);
    p.context.document.floating = false;
    p.send({ kind: 'rare' }); p.send({ kind: 'work', skill: 'brewing' }); p.send({ kind: 'done' }); p.at(20);
    assert.deepEqual(p.posts.map((m) => m.id), ['rare', 'rare', 'done', 'brewing']);
});

test('the offer is not spent under a window of the game', () => {
    const p = page();
    p.config.sound = false; p.context.MilkyWayAnimated = { cfg: { on: true } }; p.context.document.layers = [{}];
    p.app.offerSound(); p.watch();
    assert.deepEqual([p.cards.length, p.posts.length], [0, 0]);
    p.context.document.layers = []; p.watch();
    assert.deepEqual([p.cards.length, p.posts.map((m) => m.type)], [1, ['soundOffered']]);
});

test('offer waits for Milky Way Animated and disappears after 20 seconds, Back or a decision', () => {
    for (const action of ['timeout', 'back', 'no', 'yes']) {
        const p = page();
        p.config.sound = false;
        p.app.offerSound();
        assert.equal(p.cards.length, 0);
        p.context.MilkyWayAnimated = { cfg: { on: false } };
        p.watch(); assert.equal(p.cards.length, 0);
        p.context.MilkyWayAnimated.cfg.on = true;
        p.watch(); assert.equal(p.cards.length, 1);
        assert.equal(p.timer().ms, 20000);
        if (action === 'timeout') p.timer().fn();
        else if (action === 'back') assert.ok(p.back());
        else p.cards[0].children[1].children[action === 'yes' ? 1 : 0].onclick({ isTrusted: true });
        p.app.offerSound(); p.watch(); assert.equal(p.cards.length, 0);
        assert.deepEqual(p.posts, [{ type: 'soundOffered' }, { type: 'soundAnswer', yes: action === 'yes' }]);
    }
});

test('damage over time makes no sound and no vibration', () => {
    assert.equal(choose({ kind: 'hit', who: 'me', on: 'foe', style: '' }), undefined);
    assert.equal(choose({ kind: 'hit', who: 'me', on: 'foe', style: '', crit: true }).id, 'crit');
});
