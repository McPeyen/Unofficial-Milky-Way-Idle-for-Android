import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/src/main/assets/mods/queue.js', import.meta.url), 'utf8');
const now = Date.UTC(2026, 11, 1), hour = 3600000;
const actionHrid = '/actions/milking/cow', skillHrid = '/skills/milking';
const detail = { function: '/action_functions/gathering', type: '/action_types/milking', name: 'Cow',
    baseTimeCost: 10e9, levelRequirement: { skillHrid, level: 10 } };
const counted = (maxCount, currentCount = 0) => ({ id: 1, actionHrid, hasMaxCount: true, maxCount, currentCount });
const buff = (key, flatBoost, ratioBoost = 0) => ({ typeHrid: '/buff_types/' + key, flatBoost, ratioBoost });

function page() {
    const events = {}, sent = [];
    const on = (name, fn) => { events[name] = fn; };
    const context = {
        Date: class extends Date { static now() { return context.clock; } }, clock: now - hour,
        performance: { timeOrigin: now - hour, now: () => context.elapsed }, elapsed: 0, stage: 'game',
        window: {}, document: { hidden: true, addEventListener: on }, guard: (fn) => fn,
        silence: 0, get heardAt() { return context.clock - context.silence; }, // in the page core.js notes every message
        onMessage: on, watch: (fn) => on('render', fn), cls: (stem) => stem,
        $: () => context.header, titled: (s) => s.split('/').pop(),
        post(type, data) { assert.equal(type, 'queue'); sent.push(data); },
    };
    runInNewContext(source, context);
    events.init_client_data({ actionDetailMap: { [actionHrid]: detail,
        '/actions/combat/fly': { function: '/action_functions/combat' } } });
    const init = (actions, extra) => events.init_character_data({
        currentTimestamp: new Date(now).toISOString(), character: { id: 42, name: 'Jane' },
        characterInfo: { offlineHourCap: 12 }, characterActions: actions, ...extra,
    });
    return { context, events, sent, init };
}

test('counts remaining turns and keeps partial progress when hidden despite clock skew', () => {
    const { context, init, sent, events } = page();
    init([counted(20, 5)]);
    context.clock += 4000;
    context.elapsed += 4000;
    events.visibilitychange();
    assert.equal(sent.length, 2);
    const q = sent[1];
    assert.equal(q.now, now + 4000);
    assert.equal(q.limitAt, now + 4000 + 12 * hour);
    assert.equal(q.endsAt, now + 150000);
    assert.equal(q.about, false);
    assert.equal(q.name, 'Jane');
    assert.equal(q.characterId, 42);
});

test('adds several actions and takes updates by id', () => {
    const { init, sent, events, context } = page();
    init([counted(2), { ...counted(8), id: 2 }, { ...counted(7), id: 3 }]);
    assert.equal(sent[0].endsAt, now + 170000);
    context.clock += 10000;
    context.elapsed += 10000;
    events.action_completed({ endCharacterAction: counted(2, 1) });
    assert.equal(sent.length, 1);
    events.actions_updated({ endCharacterActions: [{ id: 2, isDone: true }] });
    assert.equal(sent.at(-1).endsAt, now + 90000);
    assert.equal(sent.at(-1).queued, 2);
});

test('an unlimited action in the middle prevents a queue finish', () => {
    const { init, sent } = page();
    init([counted(4), { actionHrid, hasMaxCount: false }, counted(10)]);
    assert.equal(sent[0].endsAt, null);
    assert.equal(sent[0].limitAt, now + 12 * hour);
    assert.equal(sent[0].idle, false);
});

test('even a counted fight uses the offline limit', () => {
    const { init, sent, events } = page();
    init([{ ...counted(1), actionHrid: '/actions/combat/fly' }]);
    events.new_battle({ players: [{ character: { id: 42 } }] });
    assert.equal(sent[0].endsAt, null);
    assert.equal(sent[0].about, true);
    events.character_info_updated({ characterInfo: { offlineHourCap: 15 } });
    assert.equal(sent.at(-1).limitAt, now + 15 * hour);
});

test('empty queue is idle', () => {
    const { init, sent } = page();
    init([]);
    assert.equal(sent[0].idle, true);
    assert.equal(sent[0].queued, 0);
    assert.equal(sent[0].action, '');
    assert.equal(sent[0].endsAt, null);
});

test('efficiency includes boosted levels, action level and consumables', () => {
    const { init, sent, events } = page();
    init([counted(150)], { characterSkills: [{ skillHrid, level: 20 }],
        equipmentActionTypeBuffsMap: { [detail.type]: [buff('milking_level', 5, 0.5), buff('action_level', 5)] } });
    assert.equal(sent[0].endsAt, now + 1250000);
    events.consumable_buffs_updated({ consumableActionTypeBuffsMap: { [detail.type]: [buff('efficiency', 0.3)] } });
    assert.equal(sent.at(-1).endsAt, now + 1000000);
    assert.equal(sent.at(-1).about, true);
});

test('task speed multiplies action speed with a three second floor', () => {
    const { init, sent, events } = page();
    init([counted(100)], { characterQuests: [{ id: 10, category: '/quest_category/random_task',
        type: '/quest_type/action', status: '/quest_status/in_progress', actionHrid, goalCount: 100 }],
        equipmentTaskActionBuffs: [buff('task_action_speed', 0.25)],
        equipmentActionTypeBuffsMap: { [detail.type]: [buff('action_speed', 1)] } });
    assert.equal(sent[0].endsAt, now + 400000);
    events.house_rooms_updated({ houseActionTypeBuffsMap: { [detail.type]: [buff('action_speed', 1)] } });
    assert.equal(sent.at(-1).endsAt, now + 300000);
});

test('task speed runs out even across separate entries and is recalculated each estimate', () => {
    const { init, events, sent } = page();
    const quest = { id: 10, category: '/quest_category/random_task', type: '/quest_type/action',
        status: '/quest_status/in_progress', actionHrid, goalCount: 5, currentCount: 4 };
    const bonuses = { characterQuests: [quest], equipmentTaskActionBuffs: [buff('task_action_speed', 0.25)] };
    init([counted(1000)], bonuses);
    assert.equal(sent[0].endsAt, now + 9998000);
    assert.equal(sent[0].about, true);
    init([counted(1), { ...counted(999), id: 2 }], bonuses);
    events.visibilitychange();
    assert.equal(sent.at(-1).endsAt, now + 9998000);
    events.quests_updated({ endCharacterQuests: [{ ...quest, currentCount: 5 }] });
    events.visibilitychange();
    assert.equal(sent.at(-1).endsAt, now + 10000000);
});

test('offline limit can precede a finite queue finish', () => {
    const { init, sent } = page();
    init([counted(5000)]);
    assert.ok(sent[0].limitAt < sent[0].endsAt);
});

test('uses cached rules and the translated header once rendered', () => {
    const { context, init, events, sent } = page();
    events.init_client_data({});
    context.window.localStorageUtil = { getInitClientData: () => ({ actionDetailMap: { [actionHrid]: detail } }) };
    init([counted(3)]);
    context.header = { textContent: '奶牛 (3)' };
    events.render();
    assert.equal(sent.at(-1).action, '奶牛');
    assert.equal(sent.at(-1).endsAt, now + 30000);
});

test('alchemy gains efficiency and enhancing gains speed from the primary item level', () => {
    const { context } = page();
    const action = { primaryItemHash: '42::bag::/items/example::0' };
    const skills = new Map([['/skills/alchemy', 70], ['/skills/enhancing', 45]]);
    const rate = (kind) => context.queueRate(action, { ...detail, function: '/action_functions/' + kind },
        { '/items/example': { itemLevel: 20 } }, skills, []);
    assert.equal(rate('alchemy').efficiency, 0.5);
    assert.equal(rate('alchemy').ms, 10000);
    assert.equal(rate('enhancing').ms, 8000);
    assert.equal(rate('enhancing').efficiency, 0);
    assert.equal(rate('enhancing').about, true);
});

test('production is approximate even without any efficiency buffs', () => {
    const { context } = page();
    const production = { ...detail, function: '/action_functions/production' };
    const rate = context.queueRate(counted(1), production, {}, new Map(), []);
    assert.equal(context.queueEstimate(now, 10, now, [counted(1)], [rate]).about, true);
});

test('a phone clock adjustment does not move the current turn in game time', () => {
    const { context, events, sent, init } = page();
    init([counted(3)]);
    context.clock += hour + 1000;
    context.elapsed += 1000;
    events.visibilitychange();
    assert.equal(sent.at(-1).now, now + 1000);
    assert.equal(sent.at(-1).synced, false);
    context.clock -= hour;
    context.elapsed += 2000;
    events.pong({ serverTimestamp: now + 1000 });
    assert.equal(sent.at(-1).now, now + 1000);
    assert.equal(sent.at(-1).synced, true);
    assert.equal(sent.at(-1).endsAt, now + 30000);
});

test('a page that has lost its connection does not claim to be running when it is left', () => {
    const { context, events, sent, init } = page();
    init([counted(200)]);
    context.clock += 2 * hour; context.silence = 2 * hour;
    context.document.hidden = false; events.visibilitychange(); events.render();
    context.document.hidden = true; events.visibilitychange();
    assert.equal(sent.length, 1);
    context.silence = 0; events.visibilitychange();
    assert.equal(sent.length, 2);
});

test('while the server talks the app hears about once a minute that the page is connected', () => {
    const { context, events, sent, init } = page();
    init([counted(200)]);
    const minutes = (n) => { const from = sent.length; for (let i = 0; i < n * 12; i++) { context.clock += 5000; context.elapsed += 5000; events.render(); } return sent.length - from; };
    assert.ok([4, 5].includes(minutes(5)));
    context.silence = hour;
    assert.equal(minutes(5), 0);
    context.silence = 0; minutes(2);
    // Somebody looks at it again: at once, and once
    context.document.hidden = false; events.visibilitychange();
    const from = sent.length; events.render(); events.render();
    assert.equal(sent.length, from + 1);
});

test('signing out or selecting another character clears actions before the final visibility event', () => {
    for (const stage of ['login', 'characters']) {
        const { context, events, sent, init } = page();
        init([counted(3)]);
        assert.equal(sent[0].synced, true);
        context.stage = stage;
        events.render();
        events.visibilitychange();
        events.actions_updated({ endCharacterActions: [counted(2)] });
        assert.equal(sent.length, 1);
        context.stage = 'game';
        init([], { character: { id: 43, name: 'John' } });
        assert.equal(sent.at(-1).characterId, 43);
        assert.equal(sent.at(-1).idle, true);
    }
});

test('party actions come first and removing the last action posts idle while hidden', () => {
    const { init, sent, events } = page();
    init([counted(2)]);
    events.actions_updated({ endCharacterActions: [
        { id: 2, actionHrid: '/actions/combat/fly', ordinal: 10, partyID: 1 },
    ] });
    assert.equal(sent.at(-1).actionHrid, '/actions/combat/fly');
    assert.equal(sent.at(-1).endsAt, null);
    events.actions_updated({ endCharacterActions: [{ id: 1, isDone: true }, { id: 2, isDone: true }] });
    assert.equal(sent.at(-1).idle, true);
});
