// Runs in the page before everything else and plays the game's server. Joined by files.mjs, with CLIENT, CHARACTER,
// BATTLE, ME, IN_APP and STORAGE in scope. No real socket can be opened from here: the page only ever sees this class.

for (const [key, value] of Object.entries(STORAGE)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);

const sockets = new Set(), sent = [], native = [];
/** Afterwards, but not with a timer: the app stops those while nobody looks, and a real socket does not mind */
const soon = (fn) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); fn(); }; port2.postMessage(0); };
class BenchSocket extends EventTarget {
    constructor(url) {
        super();
        this.url = String(url); this.readyState = 0; this.binaryType = 'blob'; this.protocol = this.extensions = ''; this.bufferedAmount = 0;
        this.onopen = this.onmessage = this.onclose = this.onerror = null;
        if (!/\/ws\?/.test(this.url)) { setTimeout(() => { this.readyState = 3; this.fire(new Event('error')); this.fire(new CloseEvent('close')); }); return; }
        sockets.add(this);
        setTimeout(() => { this.readyState = 1; this.fire(new Event('open')); this.push(CLIENT); this.push(CHARACTER); setTimeout(() => started && started()); });
    }
    fire(event) { const on = this['on' + event.type]; if (typeof on === 'function') this.addEventListener(event.type, on, { once: true }); this.dispatchEvent(event); }
    push(text) { this.fire(new MessageEvent('message', { data: text, origin: 'wss://api.milkywayidle.com' })); }
    send(text) { const message = JSON.parse(text); sent.push(message); const reply = REPLIES[message.type]; if (reply) setTimeout(() => reply(message), 30); }
    close() { if (this.readyState === 3) return; this.readyState = 3; sockets.delete(this); soon(() => this.fire(new CloseEvent('close'))); }
}
for (const [i, name] of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].entries()) BenchSocket[name] = BenchSocket.prototype[name] = i;
Object.defineProperty(window, 'WebSocket', { value: BenchSocket, writable: true, configurable: true });
const say = (message) => { const text = typeof message === 'string' ? message : JSON.stringify(message); for (const s of sockets) s.push(text); };

// The few questions the client asks over HTTP go to the bench. Anything else for the game's API fails here already.
const local = (url) => { const u = new URL(url, location.href); return /^api(-test)?\.milkywayidle/.test(u.host) ? location.origin + '/__bench' + u.pathname + u.search : url; };
const open = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method, url, ...rest) { return open.call(this, method, local(String(url)), ...rest); };
const load = window.fetch;
window.fetch = (what, ...rest) => load(typeof what === 'string' || what instanceof URL ? local(String(what)) : what, ...rest);
navigator.sendBeacon = () => true;

if (!IN_APP) window.MwiNative = Object.assign(new EventTarget(), { postMessage(text) { native.push(JSON.parse(text)); if (window.__benchNative) window.__benchNative(text); } });
window.open = () => null;
delete window.Notification; // which no page view of Android has

let started = null;
const ready = new Promise((resolve) => { started = resolve; });
const hash = (id) => `${ME}::/item_locations/inventory::${id}::0`;
const now = () => new Date().toISOString();

// ── what the server knows, and its answers to what the client asks ──
const me = JSON.parse(CHARACTER);
const inBag = (itemHrid) => me.characterItems.find((i) => i.hash === hash(itemHrid));
/** The queue as it should be from now on. The client gets told what is new, moved or gone. */
function setActions(list) {
    const gone = me.characterActions.filter((a) => !list.some((b) => b.id === a.id)).map((a) => ({ ...a, isDone: true }));
    if (list[0]?.id !== me.characterActions[0]?.id) fight.stop();
    me.characterActions = list.map((a, i) => ({ ...a, ordinal: i }));
    say({ type: 'actions_updated', endCharacterActions: [...gone, ...me.characterActions] });
}
const profile = (name) => ({
    sharableCharacter: { ...me.character, name, isOnline: true, hideOnlineStatus: false, actionType: '/action_types/milking', hasMooPass: true, createdAt: '2024-02-01T00:00:00Z' },
    guildName: 'Dairy Queens', guildID: 7, guildRole: 'member', characterSkills: me.characterSkills, combatLevel: 96, totalTaskPoints: 312, collectionPoints: 140, bestiaryPoints: 61, famePoints: 0, characterAchievements: me.characterAchievements,
    wearableItemMap: Object.fromEntries(me.characterItems.filter((i) => !/inventory$/.test(i.itemLocationHrid)).map((i) => [i.itemLocationHrid, i])), equippedAbilities: me.characterAbilities.filter((a) => a.slotNumber), characterHouseRoomMap: me.characterHouseRoomMap, slottedTalismans: [], guildBuffLevelMap: {},
});
let actionId = 500;
const REPLIES = {
    ping: () => say({ type: 'pong', serverTimestamp: now() }),
    get_market_item_order_books: (m) => say({ type: 'market_item_order_books_updated', marketItemOrderBooks: orderBooks(m.getMarketItemOrderBooksData.itemHrid) }),
    view_party_list: ({ viewPartyListData: d }) => say({ type: 'party_list_updated', actionHrid: d.actionHrid, difficultyTier: d.difficultyTier, partyInfoList: [], linkedPartyInfo: null }),
    get_loot_log: () => say({ type: 'loot_log_updated', lootLog: [{ actionHrid: '/actions/milking/holy_cow', characterActionId: 1, difficultyTier: 0, partyId: 0, primaryItemHash: '', startTime: new Date(Date.now() - 72e5).toISOString(), endTime: now(), actionCount: 610, drops: { '/items/holy_milk::0': 2210, '/items/milking_essence::0': 34 } }] }),
    get_collections: () => say({ type: 'collections_updated', collections: ['milk', 'holy_milk', 'egg', 'holy_sword'].map((id, i) => ({ itemHrid: '/items/' + id, characterID: ME, count: 10 ** (i + 1) })) }),
    get_monsters: () => say({ type: 'monsters_updated', monsters: ['fly', 'rat', 'gobo_stabby'].map((id, i) => ({ monsterHrid: '/monsters/' + id, characterID: ME, difficultyTier: 0, count: 40 * (i + 1) })) }),
    get_leaderboard: ({ getLeaderboardData: d }) => { const row = (rank, name) => ({ rank, name, chatIconHrid: '', specialChatIconHrid: '', nameColorHrid: '', value1: Math.max(1304, 2100 - rank * 7), value2: Math.round(9e9 / rank) }); say({ type: 'leaderboard_updated', leaderboardType: d.leaderboardType, leaderboardCategory: d.leaderboardCategory, guildTypeFilter: d.guildTypeFilter, gameModeFilter: d.gameModeFilter, trialFilter: d.trialFilter, leaderboardRevision: 1, leaderboard: { type: d.leaderboardType, category: d.leaderboardCategory, columnNames: ['leaderboardPanel.level', 'leaderboardPanel.experience'], rows: Array.from({ length: 40 }, (_, i) => row(i + 1, 'Player' + (i + 1))) }, personalRow: row(812, me.character.name) }); },
    view_profile: (m) => say({ type: 'profile_shared', profile: profile(m.viewProfileData.characterName) }),
    send_chat_message: ({ sendChatMessageData: d }) => chat(d.channelTypeHrid, d.message, { cId: ME, sName: me.character.name, ...(d.receiverName ? { rId: 2003, rName: d.receiverName } : {}) }),
    new_character_action: ({ newCharacterActionData: d }) => { const next = { ...me.characterActions[0], ...d, id: ++actionId, characterID: ME, partyID: 0, currentCount: 0, characterLoadoutID: d.characterLoadoutId || 0, isDone: false, createdAt: now(), updatedAt: now() }; setActions(d.isStartNow ? [next, ...me.characterActions.slice(1)] : [...me.characterActions, next]); if (d.isStartNow && /^\/actions\/combat\//.test(d.actionHrid)) fight.start({ keep: true }); },
    cancel_character_action: (m) => setActions(me.characterActions.filter((a) => a.id !== m.cancelCharacterActionData.characterActionId)),
    cancel_all_queued_character_actions: () => setActions(me.characterActions.slice(0, 1)),
    move_character_action_to_front: (m) => { const id = m.moveCharacterActionToFrontData.characterActionId; setActions([...me.characterActions].sort((a, b) => (b.id === id) - (a.id === id))); },
    move_character_action: ({ moveCharacterActionData: d }) => { const moved = me.characterActions.find((a) => a.id === d.characterActionId), rest = me.characterActions.filter((a) => a !== moved); rest.splice(rest.findIndex((a) => a.id === d.afterCharacterActionId) + 1, 0, moved); setActions(rest); },
    claim_character_quest: (m) => { const quest = me.characterQuests.find((q) => q.id === m.claimCharacterQuestData.characterQuestId); if (quest) say({ type: 'quests_updated', endCharacterQuests: [{ ...quest, status: '/quest_status/claimed' }] }); },
    update_character_setting: (m) => { Object.assign(me.characterSetting, m.updateCharacterSettingData.characterSettingUpdate); say({ type: 'setting_updated', characterSetting: { ...me.characterSetting } }); },
    open_loot: ({ openLootData: d }) => opened(d.itemHash.split('::')[2], d.count),
};
function orderBooks(itemHrid) {
    const rows = (start, step) => Array.from({ length: 20 }, (_, i) => ({ listingId: 900 + i, quantity: 37 * (i + 1) ** 2, price: start + step * i, createdTimestamp: new Date(Date.now() - i * 36e5).toISOString() }));
    return { itemHrid, orderBooks: Array.from({ length: 21 }, (_, level) => (level % 4 ? null : { asks: rows(420 * (level + 1), 5), bids: rows(400 * (level + 1), -5) })) };
}
/** The window that lists what was in a chest */
const opened = (itemHrid = '/items/large_treasure_chest', count = 1) => say({ type: 'loot_opened', openedItem: { itemHrid, count }, gainedItems: [['coin', 812345], ['pearl', 3], ['amber', 2], ['philosophers_mirror', 1]].map(([id, n]) => ({ itemHrid: '/items/' + id, count: n * count, enhancementLevel: 0 })), grantedBuffs: [] });
/** The window that greets a player who was away */
const welcomeBack = (hours = 9, at = Date.now()) => say({ ...me, currentTimestamp: new Date(at).toISOString(), character: { ...me.character, lastOfflineTime: new Date(at - hours * 36e5).toISOString(), inactiveTime: new Date(at).toISOString() }, offlineItems: [['holy_milk', 9120], ['milking_essence', 210], ['small_meteorite_cache', 3], ['super_milking_tea', -108]].map(([id, n]) => ({ itemHrid: '/items/' + id, enhancementLevel: 0, offlineCount: n })), offlineSkills: [{ skillHrid: '/skills/milking', offlineExperience: 912345 }] });
let chatId = 9000;
function chat(channel, text, more) { say({ type: 'chat_message_received', message: { id: ++chatId, chan: channel.startsWith('/') ? channel : '/chat_channel_types/' + channel, cId: 2003, sName: 'Pip', rId: 0, rName: '', gm: 'standard', icon: '', specIcon: '', color: '', m: text, isSystemMessage: false, isModMessage: false, linksMetadata: '', t: now(), ...more } }); }

// ── the fight ──
const fight = {
    on: 0, id: 0, sides: null,
    /** keep: the fight belongs to the action that is running already */
    start({ live = true, action = 'gobo_planet', keep = false } = {}) {
        clearTimeout(this.pause); this.stop();
        const first = me.characterActions[0];
        if (!keep && !/^\/actions\/combat\//.test(first?.actionHrid || '')) setActions([{ ...first, id: ++actionId, characterID: ME, actionHrid: '/actions/combat/' + action, hasMaxCount: false, maxCount: 0, currentCount: 3, primaryItemHash: '', difficultyTier: 0 }, ...me.characterActions]);
        const m = structuredClone(BATTLE);
        m.battleId = ++this.id; m.combatStartTime = now();
        this.sides = { p: m.players, m: m.monsters };
        for (const u of [...m.players, ...m.monsters]) { u.step = 0; u.at = 0; this.next(u); }
        say(m);
        this.hit('p1', 'm0', 212, true); this.hit('p2', 'm1', 148); this.hit('m2', 'p0', 61); this.hit('p4', 'm3', 0); // so that there is something to see at once
        if (live) this.on = setInterval(() => this.tick(), 100);
    },
    stop() { clearInterval(this.on); clearTimeout(this.pause); this.on = 0; },
    next(u) { u.preparingAbilityHrid = u.order[u.step++ % u.order.length]; u.isPreparingAutoAttack = !u.preparingAbilityHrid; u.attackOrCastInterval = (u.isPlayer ? 2200 : 3100) * 1e6; u.at = Date.now() + (u.isPlayer ? 2200 : 3100) + (u.at ? 0 : Math.random() * 1500); },
    wire: (u) => ({ cHP: u.currentHitpoints, mHP: u.maxHitpoints, cMP: u.currentManapoints, mMP: u.maxManapoints, atkCounter: u.attackAttemptCounter, dmgCounter: u.damageSplatCounter, critCounter: u.criticalDamageSplatCounter, abilityHrid: u.preparingAbilityHrid, isAutoAtk: u.isPreparingAutoAttack, int: u.attackOrCastInterval, isActive: u.currentHitpoints > 0, combatBuffMap: {} }),
    /** One blow: who strikes whom, as 'p0' and 'm2'. For tests that want to choose the moment. */
    hit(from, to, damage = 200, isCrit = false) {
        const unit = (name) => this.sides[name[0]][name[1]], a = unit(from), b = unit(to), out = { type: 'battle_updated', battleId: this.id, pMap: {}, mMap: {} };
        a.attackAttemptCounter++; b.damageSplatCounter++; if (isCrit) b.criticalDamageSplatCounter = b.damageSplatCounter;
        b.currentHitpoints = Math.max(0, b.currentHitpoints - damage);
        this.next(a);
        for (const [name, u] of [[from, a], [to, b]]) out[name[0] + 'Map'][name[1]] = this.wire(u);
        say(out);
        return b.currentHitpoints;
    },
    tick() {
        for (const side of ['p', 'm']) this.sides[side].forEach((u, i) => {
            if (u.currentHitpoints <= 0 || u.at > Date.now()) return;
            const foes = this.sides[side === 'p' ? 'm' : 'p'], alive = foes.map((f, k) => k).filter((k) => foes[k].currentHitpoints > 0);
            if (alive.length) this.hit(side + i, (side === 'p' ? 'm' : 'p') + alive[Math.floor(Math.random() * alive.length)], Math.round(side === 'p' ? 90 + Math.random() * 160 : 20 + Math.random() * 40), Math.random() < 0.15);
        });
        if (this.sides.m.every((u) => u.currentHitpoints <= 0) || this.sides.p.every((u) => u.currentHitpoints <= 0)) { this.stop(); this.pause = setTimeout(() => this.start({ keep: true }), 1500); }
    },
};

/** One finished action of the skill at the front of the queue, with what it brought */
function finish(item = 'holy_milk', gained = 3) {
    const action = me.characterActions[0], itemHrid = '/items/' + item;
    let had = inBag(itemHrid);
    if (!had) me.characterItems.push(had = { characterID: ME, itemHrid, itemLocationHrid: '/item_locations/inventory', enhancementLevel: 0, count: 0, hash: hash(itemHrid) });
    action.currentCount++; had.count += gained;
    const skill = me.characterSkills.find((s) => s.skillHrid === '/skills/' + action.actionHrid.split('/')[2]);
    if (skill) skill.experience += 105;
    say({ type: 'action_completed', endCharacterAction: { ...action, updatedAt: now() }, endCharacterItems: [{ ...had }], endCharacterSkills: skill ? [{ ...skill }] : [], endCharacterAbilities: [], endCharacterQuests: [] });
}

function script(name, at, run) {
    const key = (k) => `bench_${name}_${k}`, call = () => {
        const api = {
            getValue: (k, other) => { const v = localStorage.getItem(key(k)); return v === null ? other : JSON.parse(v); }, setValue: (k, v) => localStorage.setItem(key(k), JSON.stringify(v)), deleteValue: (k) => localStorage.removeItem(key(k)), listValues: () => Object.keys(localStorage).filter((k) => k.startsWith(key(''))).map((k) => k.slice(key('').length)),
            addStyle: (css) => { const s = document.createElement('style'); s.textContent = css; document.head.append(s); return s; },
            registerMenuCommand: (caption, fn, o) => { const id = Math.random().toString(36).slice(2); (window.__mwiMenuCommands = window.__mwiMenuCommands || []).push({ id, script: name, caption, run: fn, autoClose: !(o && o.autoClose === false) }); dispatchEvent(new Event('mwi-menu-commands')); return id; },
            unregisterMenuCommand: (id) => { const all = window.__mwiMenuCommands || [], i = all.findIndex((c) => c.id === id); if (i >= 0) all.splice(i, 1); dispatchEvent(new Event('mwi-menu-commands')); },
            xmlhttpRequest: (o) => { setTimeout(() => o.onerror && o.onerror({ status: 0 })); return { abort() {} }; }, notification() {},
        };
        const info = { script: { name, version: 'bench' }, scriptHandler: 'bench' }, GM = { info, ...Object.fromEntries(Object.entries(api).map(([k, f]) => [k, async (...a) => f(...a)])) };
        try { run.call(window, window, GM, info, api.getValue, api.setValue, api.deleteValue, api.listValues, api.addStyle, api.registerMenuCommand, api.unregisterMenuCommand, api.xmlhttpRequest, api.notification); } catch (e) { console.error('Userscript', name, e); }
    };
    if (at === 'document-start') { if (document.head) call(); else { const wait = new MutationObserver(() => { if (document.head) { wait.disconnect(); call(); } }); wait.observe(document, { childList: true, subtree: true }); } }
    else if (at === 'document-idle') { if (document.readyState === 'complete') call(); else addEventListener('load', () => setTimeout(call), { once: true }); }
    else if (document.readyState !== 'loading') call(); else document.addEventListener('DOMContentLoaded', call, { once: true });
}

window.__bench = { say, chat, fight, finish, opened, welcomeBack, setActions, profile, me, script, sent, native, ready, sockets };
