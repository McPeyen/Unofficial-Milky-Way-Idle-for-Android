import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/src/main/assets/mods/queue.js', import.meta.url), 'utf8');
const now = Date.UTC(2026, 11, 1);
const actionHrid = '/actions/milking/cow', skillHrid = '/skills/milking';
const detail = { function: '/action_functions/gathering', type: '/action_types/milking', name: 'Cow',
    baseTimeCost: 10e9, levelRequirement: { skillHrid, level: 10 } };
const counted = (maxCount, currentCount = 0) => ({ id: 1, actionHrid, hasMaxCount: true, maxCount, currentCount });
const buff = (key, flatBoost, ratioBoost = 0) => ({ typeHrid: '/buff_types/' + key, flatBoost, ratioBoost });

function page() {
    const events = {}, on = (name, fn) => { events[name] = fn; };
    const context = {
        Date: class extends Date { static now() { return context.clock; } }, clock: now, stage: 'game',
        window: {}, guard: (fn) => fn, onMessage: on, watch: (fn) => on('render', fn),
    };
    const { running, queueRate } = runInNewContext(source + '\n;({ running: () => runningNow(), queueRate })', context);
    events.init_client_data({ actionDetailMap: { [actionHrid]: detail, '/actions/combat/fly': { function: '/action_functions/combat' } } });
    const init = (actions, extra) => events.init_character_data({ character: { id: 42, name: 'Jane' }, characterActions: actions, ...extra });
    return { context, events, init, running, queueRate };
}

test('nothing is known before the game has started and after signing out or going to the characters', () => {
    const { context, events, init, running } = page();
    assert.equal(running(), null);
    for (const stage of ['login', 'characters']) {
        init([counted(3)]); events.render();
        assert.equal(running().action.id, 1);
        context.stage = stage; events.render();
        assert.equal(running(), null);
        // The next one's data comes while the page still shows the characters
        init([]); events.render();
        assert.equal(running().action, undefined);
        assert.equal(running().waiting, 0);
        context.stage = 'game'; events.render();
    }
});

test('follows the actions by id and notes when a turn began', () => {
    const { init, running, events, context } = page();
    init([counted(2), { ...counted(8), id: 2 }, { ...counted(7), id: 3 }]);
    assert.equal(running().waiting, 2);
    assert.equal(running().started, now);
    context.clock += 10000;
    events.action_completed({ endCharacterAction: counted(2, 1) });
    assert.equal(running().started, now + 10000);
    context.clock += 4000;
    events.actions_updated({ endCharacterActions: [{ id: 2, isDone: true }] });
    assert.equal(running().waiting, 1);
    assert.equal(running().started, now + 10000);
    events.actions_updated({ endCharacterActions: [{ id: 1, isDone: true }] });
    assert.equal(running().action.id, 3);
    assert.equal(running().started, now + 14000);
    events.actions_updated({ endCharacterActions: [{ id: 3, isDone: true }] });
    assert.equal(running().action, undefined);
});

test('party actions come first, and a fight has no speed', () => {
    const { init, running, events } = page();
    init([counted(2)]);
    events.actions_updated({ endCharacterActions: [{ id: 2, actionHrid: '/actions/combat/fly', ordinal: 10, partyID: 1 }] });
    assert.equal(running().action.actionHrid, '/actions/combat/fly');
    assert.equal(running().waiting, 1);
    assert.equal(running().rate, null);
});

test('efficiency includes boosted levels, action level and consumables', () => {
    const { init, running, events } = page();
    init([counted(150)], { characterSkills: [{ skillHrid, level: 20 }],
        equipmentActionTypeBuffsMap: { [detail.type]: [buff('milking_level', 5, 0.5), buff('action_level', 5)] } });
    assert.equal(running().rate.efficiency, 0.2);
    events.consumable_buffs_updated({ consumableActionTypeBuffsMap: { [detail.type]: [buff('efficiency', 0.3)] } });
    assert.equal(running().rate.efficiency, 0.5);
    assert.equal(running().rate.ms, 10000);
});

test('task speed multiplies action speed with a three second floor, for as long as the task lasts', () => {
    const { init, running, events } = page();
    const quest = { id: 10, category: '/quest_category/random_task', type: '/quest_type/action',
        status: '/quest_status/in_progress', actionHrid, goalCount: 100, currentCount: 99 };
    init([counted(100)], { characterQuests: [quest], equipmentTaskActionBuffs: [buff('task_action_speed', 0.25)],
        equipmentActionTypeBuffsMap: { [detail.type]: [buff('action_speed', 1)] } });
    assert.equal(running().rate.ms, 4000);
    events.house_rooms_updated({ houseActionTypeBuffsMap: { [detail.type]: [buff('action_speed', 1)] } });
    assert.equal(running().rate.ms, 3000);
    events.quests_updated({ endCharacterQuests: [{ ...quest, currentCount: 100 }] });
    events.house_rooms_updated({ houseActionTypeBuffsMap: {} });
    assert.equal(running().rate.ms, 5000);
});

test('uses the rules the game has stored when none were sent', () => {
    const { context, init, events, running } = page();
    events.init_client_data({});
    context.window.localStorageUtil = { getInitClientData: () => ({ actionDetailMap: { [actionHrid]: detail } }) };
    init([counted(3)]);
    assert.equal(running().rate.ms, 10000);
});

test('alchemy gains efficiency and enhancing gains speed from the primary item level', () => {
    const { queueRate } = page();
    const action = { primaryItemHash: '42::bag::/items/example::0' };
    const skills = new Map([['/skills/alchemy', 70], ['/skills/enhancing', 45]]);
    const rate = (kind) => ({ ...queueRate(action, { ...detail, function: '/action_functions/' + kind }, { '/items/example': { itemLevel: 20 } }, skills, []) });
    assert.deepEqual(rate('alchemy'), { ms: 10000, efficiency: 0.5 });
    assert.deepEqual(rate('enhancing'), { ms: 8000, efficiency: 0 });
});
