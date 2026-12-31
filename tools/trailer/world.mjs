// The bench's made-up world with the trailer's cast: five friends with friendly names, a tidy bag and a kind chat.
// Nobody in here is a real player.
import { battle as benchBattle, characterData, combatDetails, ME } from '../bench/world.mjs';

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

/** action: what runs. levels: { milking: 99 } */
export function character({ action = 'milking', levels = {}, now = Date.now() } = {}) {
    const c = JSON.parse(JSON.stringify(characterData({ now, action })).replaceAll('Benchy', HERO));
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
        if (worn[place]) { i.itemHrid = '/items/' + worn[place][0]; i.enhancementLevel = worn[place][1]; i.hash = `${ME}::${i.itemLocationHrid}::${i.itemHrid}::${i.enhancementLevel}`; } else if (place === 'inventory' && i.itemHrid === '/items/coin') i.count = 48250331; else if (place === 'inventory' && i.count > 1) i.count = amount(n++);
    }
    for (const s of c.characterSkills) { const id = s.skillHrid.split('/').pop(); if (levels[id]) s.level = levels[id]; }
    for (const a of c.characterActions) a.createdAt = a.updatedAt = new Date(now).toISOString();
    c.characterInfo.unreadTaskCount = 0;
    c.characterQuests = c.characterQuests.filter((q) => q.status === '/quest_status/in_progress');
    return c;
}

/** Five friends against the gobos of their planet. hp: how much of it the gobos have. */
export function battle({ hp = 1, now = Date.now() } = {}) {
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
    b.monsters.forEach((m) => { m.currentHitpoints = Math.round(m.maxHitpoints * hp); m.attackOrCastInterval = 3 * second; });
    return b;
}
