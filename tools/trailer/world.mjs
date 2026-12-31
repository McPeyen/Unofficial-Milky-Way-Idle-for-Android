// The bench's made-up world with the trailer's cast: five friends with friendly names, a tidy bag and a kind chat.
// Nobody in here is a real player.
import { battle as benchBattle, characterData, clientData, combatDetails, ME } from '../bench/world.mjs';

export const HERO = 'Marigold';
const FRIENDS = ['Bram', 'Quill', 'Moss', 'Ember', 'Tansy', 'Fern', 'Coral', 'Pip', 'Clover'];
const LOOKS = { Marigold: ['red_person_1', 'warrior_2'], Bram: ['yellow_person_1', 'warrior_1'], Quill: ['green_person_1', 'ranger_2'], Moss: ['blue_person_2', 'mage_1'], Ember: ['purple_person_2', 'mage_2'] };
const look = (name) => ({ avatarHrid: '/avatars/' + LOOKS[name][0], avatarOutfitHrid: '/avatar_outfits/' + LOOKS[name][1] });
const COLORS = { Marigold: 'coral', Bram: 'blue', Quill: 'green', Moss: '', Ember: 'burble', Tansy: '', Fern: 'green', Coral: 'coral', Pip: '', Clover: 'blue' };

const TALK = {
    general: [['Fern', 'good morning, farmers'], ['Moss', 'my cow smiled at me today'], ['Ember', 'level 90 brewing! tea for everyone'], ['Bram', 'gz Ember!!'], ['Tansy', 'gratz!'], ['Clover', 'what do you all brush with?'], ['Fern', 'holy brush +10 and a lot of love'], ['Pip', 'moo'], ['Coral', 'moooo'], ['Quill', 'anyone up for Gobo Planet?'], ['Bram', 'in! my shield is polished'], ['Moss', 'I bring the snacks']],
    english: [['Pip', 'hello'], ['Fern', 'hi there']], chinese: [], trade: [['Tansy', 'selling holy cheese, freshly made']], recruit: [], beginner: [['Clover', 'where do teas go?'], ['Coral', 'tap the empty slot under the skill']], help: [],
    guild: [['Ember', 'trial at eight?'], ['Bram', 'I am in'], ['Quill', 'me too']], party: [['Quill', 'ready?'], ['Moss', 'one second, snacks']], whisper: [],
};

const color = (name) => (COLORS[name] ? '/name_colors/' + COLORS[name] : '');
const idOf = (name) => (name === HERO ? ME : 2001 + FRIENDS.indexOf(name));
let messageId = 100;
const message = (channel, [name, text], minutesAgo, now) => ({ id: ++messageId, chan: '/chat_channel_types/' + channel, cId: idOf(name), sName: name, rId: 0, rName: '', gm: 'standard', icon: name === 'Fern' || name === 'Clover' ? '/chat_icons/clover' : name === 'Moss' ? '/chat_icons/frog' : '', specIcon: '', color: color(name), m: text, isSystemMessage: false, isModMessage: false, linksMetadata: '', t: new Date(now - minutesAgo * 6e4).toISOString() });
/** The part of a message that __bench.chat() wants besides its text */
export const from = (name) => ({ cId: idOf(name), sName: name, color: color(name) });

/** Amounts as they are in a bag somebody plays with */
const amount = (i) => [214, 38, 1260, 7, 96, 540, 3105, 62, 18, 877, 2450, 131][i % 12];

// ── what there is in the game ──
// The bench has a few of everything. On film a list should be as long as in the game, so its own things are added, by its own names.
const TIERS = ['cheese', 'verdant', 'azure', 'burble', 'crimson', 'rainbow', 'holy'], WOODS = ['wooden', 'birch', 'cedar', 'purpleheart', 'ginkgo', 'redwood', 'arcane'];
const HIDES = ['rough', 'reptile', 'gobo', 'beast', 'umbral'], CLOTHS = ['cotton', 'linen', 'bamboo', 'silk', 'radiant'], WORK = ['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing', 'alchemy', 'enhancing'];
const each = (names, ...ends) => ends.flatMap((end) => names.map((n) => `${n}_${end}`)), FRUIT = ['blueberry', 'blackberry', 'strawberry', 'mooberry', 'marsberry', 'spaceberry'], TREE = ['apple', 'orange', 'plum', 'peach', 'dragon_fruit', 'star_fruit'];
const MORE = {
    'brewing/tea': [...each(WORK, 'tea'), ...each(WORK.map((w) => 'super_' + w), 'tea'), 'gathering_tea', 'gourmet_tea', 'wisdom_tea', 'processing_tea', 'efficiency_tea', 'artisan_tea', 'catalytic_tea', 'blessed_tea', ...each(WORK.map((w) => 'ultra_' + w), 'tea')],
    'cooking/instant_heal': ['donut', ...each(FRUIT, 'donut')], 'cooking/heal_over_time': ['cupcake', ...each(FRUIT, 'cake')], 'cooking/instant_mana': ['gummy', ...each(TREE, 'gummy')], 'cooking/mana_over_time': ['yogurt', ...each(TREE, 'yogurt')],
    'tailoring/material': [...each(HIDES, 'leather'), ...each(CLOTHS, 'fabric')], 'tailoring/body': [...each(HIDES, 'tunic'), ...each(CLOTHS, 'robe_top'), 'icy_robe_top', 'flaming_robe_top', 'luna_robe_top', 'marine_tunic', 'griffin_tunic', 'dairyhands_top', 'foragers_top', 'lumberjacks_top', 'cheesemakers_top', 'crafters_top', 'tailors_top', 'chefs_top', 'brewers_top', 'alchemists_top', 'enhancers_top'],
    'tailoring/feet': [...each(HIDES, 'boots'), ...each(CLOTHS, 'boots')], 'tailoring/hands': [...each(HIDES, 'bracers'), ...each(CLOTHS, 'gloves')], 'tailoring/head': [...each(HIDES, 'hood'), ...each(CLOTHS, 'hat')],
    'cheesesmithing/main_hand': [...each(TIERS, 'sword', 'spear', 'mace')], 'cheesesmithing/off_hand': [...each(TIERS, 'buckler')], 'cheesesmithing/head': each(TIERS, 'helmet'), 'cheesesmithing/feet': each(TIERS, 'boots'), 'cheesesmithing/tool': each(TIERS, 'brush', 'shears', 'hatchet', 'hammer', 'chisel'),
    'crafting/staff': each(WOODS, 'water_staff', 'nature_staff', 'fire_staff'), 'crafting/bow': each(WOODS, 'bow'), 'crafting/off_hand': each(WOODS, 'shield'),
    'foraging/farmland': ['egg', 'wheat', 'sugar', 'cotton', 'farmland'], 'foraging/shimmering_lake': ['blueberry', 'apple', 'arabica_coffee_bean', 'flax', 'shimmering_lake'],
};
const ZONES = { twilight_zone: ['zombie', 'vampire', 'werewolf', 'dusk_revenant'], dragon_planet: ['sky_dragon', 'evergreen_dragon', 'frostfire_dragon', 'elder_dragon'], infernal_abyss: ['abyssal_imp', 'soul_hunter', 'infernal_warlock', 'demonic_overlord'] };
const titled = (id) => id.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
export function client() {
    const c = clientData(), copy = (o) => JSON.parse(JSON.stringify(o)); let order = 1000;
    for (const [category, ids] of Object.entries(MORE)) {
        const skill = category.split('/')[0], type = `/action_categories/${category}`, all = Object.values(c.actionDetailMap), like = all.find((a) => a.category === type) || all.find((a) => a.type === '/action_types/' + skill && a.outputItems);
        c.actionCategoryDetailMap[type] = c.actionCategoryDetailMap[type] || { hrid: type, name: titled(category.split('/')[1]), sortIndex: order, type: '/action_types/' + skill };
        ids.forEach((id, i) => {
            const hrid = `/actions/${skill}/${id}`, item = '/items/' + id, a = c.actionDetailMap[hrid] || Object.assign(copy(like), { hrid, name: titled(id), upgradeItemHrid: '' });
            if (skill !== 'foraging') {
                a.outputItems = [{ itemHrid: item, count: 1 }];
                if (!c.itemDetailMap[item]) c.itemDetailMap[item] = Object.assign(copy(c.itemDetailMap[like.outputItems[0].itemHrid]), { hrid: item, name: titled(id), sortIndex: order });
            }
            c.actionDetailMap[hrid] = Object.assign(a, { category: type, sortIndex: ++order, levelRequirement: { skillHrid: '/skills/' + skill, level: Math.min(100, 1 + i * 3) } });
        });
    }
    const loot = ['large_artisans_crate', 'medium_artisans_crate', 'large_meteorite_cache', 'medium_meteorite_cache', 'small_treasure_chest'], essences = each(WORK, 'essence');
    for (const [ids, like] of [[loot, 'small_artisans_crate'], [essences, 'milking_essence']]) for (const id of ids) if (!c.itemDetailMap['/items/' + id]) c.itemDetailMap['/items/' + id] = Object.assign(copy(c.itemDetailMap['/items/' + like]), { hrid: '/items/' + id, name: titled(id), sortIndex: ++order });
    const field = Object.values(c.actionDetailMap).find((a) => a.hrid === '/actions/combat/gobo_planet');
    for (const [zone, ids] of Object.entries(ZONES)) {
        const a = copy(field), category = '/action_categories/combat/' + zone, spawn = (id) => ({ combatMonsterHrid: '/monsters/' + id, difficultyTier: 0, rate: 0.3, strength: 1 });
        c.actionCategoryDetailMap[category] = { hrid: category, name: titled(zone), sortIndex: ++order, type: '/action_types/combat' };
        a.combatZoneInfo.fightInfo.randomSpawnInfo.spawns = ids.map(spawn); a.combatZoneInfo.fightInfo.bossSpawns = [spawn(ids.at(-1))];
        c.actionDetailMap['/actions/combat/' + zone] = Object.assign(a, { hrid: '/actions/combat/' + zone, name: titled(zone), category, sortIndex: ++order });
        c.combatMonsterDetailMap = c.combatMonsterDetailMap || {};
        ids.forEach((id, i) => { c.combatMonsterDetailMap['/monsters/' + id] = Object.assign(copy(c.combatMonsterDetailMap['/monsters/gobo_stabby']), { hrid: '/monsters/' + id, name: titled(id), sortIndex: i + 1, isBoss: i === 3 }); });
    }
    return c;
}

/** action: what runs, such as brewing/wisdom_tea. levels: { brewing: 99 } */
export function character({ action = 'milking', levels = {}, now = Date.now() } = {}) {
    const c = JSON.parse(JSON.stringify(characterData({ now, action: 'milking' })).replaceAll('Benchy', HERO));
    Object.assign(c.character, look(HERO), { nameColorHrid: color(HERO), chatIconHrid: '' });
    c.combatUnit.character.name = HERO;
    const say = (channel) => (TALK[channel] || []).map((line, i, all) => message(channel, line, (all.length - i) * 2, now));
    c.chatHistoryByChannelMap = Object.fromEntries(Object.keys(c.chatHistoryByChannelMap).map((key) => [key, say(key.split('/').pop())]));
    Object.assign(c, { guildChatHistory: say('guild'), partyChatHistory: say('party'), whisperChatHistory: [], friendCharacterMap: {}, characterAchievements: [], characterLoadoutMap: {} });
    Object.assign(c.guild, { name: 'Moonlit Meadow', noticeMessage: 'Trial today at eight.' });
    for (const [id, one] of Object.entries(c.guildSharableCharacterMap)) if (+id !== ME) one.name = FRIENDS[(+id - 2001) % FRIENDS.length];
    // Armed for a fight with the sword, as in battle() below
    const worn = { main_hand: ['holy_sword', 12], off_hand: ['knights_aegis', 8], head: ['holy_helmet', 7], body: ['holy_plate_body', 7], legs: ['holy_plate_legs', 7], hands: ['holy_gauntlets', 7], feet: ['holy_boots', 7] };
    let n = 0;
    for (const i of c.characterItems) {
        const place = i.itemLocationHrid.split('/').pop();
        if (worn[place]) { i.itemHrid = '/items/' + worn[place][0]; i.enhancementLevel = worn[place][1]; i.hash = `${ME}::${i.itemLocationHrid}::${i.itemHrid}::${i.enhancementLevel}`; } else if (place === 'inventory' && i.itemHrid === '/items/coin') i.count = 48250331; else if (place === 'inventory' && i.count > 1) i.count = amount(n++) * (/leaf|berry$|lumber|fabric|cheese$|egg|wheat|sugar|leather|milk$/.test(i.itemHrid) ? 70 : 1); // enough to work with
    }
    for (const s of c.characterSkills) { const id = s.skillHrid.split('/').pop(); if (id !== 'total_level') s.level = levels[id] || Math.max(s.level, 101); }
    Object.assign(c.characterActions[0], { actionHrid: '/actions/' + (action.includes('/') ? action : 'milking/holy_cow'), maxCount: 5000, currentCount: 1234 });
    // These two work on a thing out of the bag
    const inHand = { 'enhancing/enhance': 'holy_sword::4', 'alchemy/transmute': 'holy_milk::0' }[action];
    if (inHand) Object.assign(c.characterActions[0], { primaryItemHash: `${ME}::/item_locations/inventory::/items/${inHand}`, enhancingMaxLevel: 12, enhancingProtectionMinLevel: 5 });
    for (const a of c.characterActions) a.createdAt = a.updatedAt = new Date(now).toISOString();
    const total = c.characterSkills.find((s) => /total_level$/.test(s.skillHrid)); total.level = c.characterSkills.reduce((n, s) => n + (s === total ? 0 : s.level), 0);
    c.characterInfo.unreadTaskCount = 0;
    c.characterQuests = c.characterQuests.filter((q) => q.status === '/quest_status/in_progress');
    return c;
}

/** Five friends against those who live in a zone. hp: how much of it the enemies have. */
export function battle({ zone = 'dragon_planet', hp = 1, now = Date.now() } = {}) {
    const b = benchBattle(now), second = 1e9;
    const cast = [
        [HERO, 'slash', 'physical', ['cleave', '', 'maim', ''], 2480],
        ['Bram', 'smash', 'physical', ['shield_bash', '', 'taunt', ''], 3150],
        ['Quill', 'ranged', 'physical', ['rain_of_arrows', '', 'flame_arrow'], 2210],
        ['Moss', 'magic', 'nature', ['toxic_pollen', 'heal', '', 'entangle'], 2105],
        ['Ember', 'magic', 'fire', ['firestorm', '', 'fireball'], 1990],
    ];
    b.players.forEach((p, i) => {
        const [name, style, damage, order, most] = cast[i], spells = order.filter(Boolean);
        Object.assign(p, { name, order: order.map((a) => a && '/abilities/' + a), currentHitpoints: Math.round(most * [0.93, 0.71, 1, 0.96, 0.88][i]), maxHitpoints: most, combatDetails: combatDetails({ currentHitpoints: most, maxHitpoints: most, combatStats: { combatStyleHrids: ['/combat_styles/' + style], damageType: '/damage_types/' + damage } }) });
        Object.assign(p.character, { id: idOf(name), name }, look(name));
        p.combatAbilities = spells.map((a, k) => ({ abilityHrid: '/abilities/' + a, level: 72 - k * 6, experience: 0, availableTime: new Date(now + k * 4000).toISOString() }));
        p.combatConsumables = p.combatConsumables.map((x, k) => (k === 2 ? { ...x, itemHrid: '/items/swiftness_coffee', itemHash: x.itemHash.replace('super_magic', 'swiftness') } : x));
    });
    b.monsters.forEach((m, i) => { const id = (ZONES[zone] || [])[i]; if (id) Object.assign(m, { hrid: '/monsters/' + id, name: titled(id) }); m.currentHitpoints = Math.round(m.maxHitpoints * hp); m.attackOrCastInterval = 3 * second; });
    return b;
}
