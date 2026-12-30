// Runs in the page before everything else and plays the game's server. Joined by files.mjs, with CLIENT, CHARACTER,
// BATTLE, ME and STORAGE in scope. No real socket can be opened from here: the page only ever sees this class.

for (const [key, value] of Object.entries(STORAGE)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);

const sockets = new Set(), sent = [], native = [];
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
    close() { if (this.readyState === 3) return; this.readyState = 3; sockets.delete(this); setTimeout(() => this.fire(new CloseEvent('close'))); }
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

window.MwiNative = Object.assign(new EventTarget(), { postMessage(text) { native.push(JSON.parse(text)); if (window.__benchNative) window.__benchNative(text); } });
window.open = () => null;

let started = null;
const ready = new Promise((resolve) => { started = resolve; });
const hash = (id) => `${ME}::/item_locations/inventory::${id}::0`;
const now = () => new Date().toISOString();

const REPLIES = {
    ping: () => say({ type: 'pong', serverTimestamp: now() }),
    get_market_item_order_books: (m) => { const itemHrid = Object.values(m)[1]?.itemHrid || '/items/milk'; say({ type: 'market_item_order_books_updated', marketItemOrderBooks: orderBooks(itemHrid) }); },
    get_loot_log: () => say({ type: 'loot_log_updated', lootLog: [{ actionHrid: '/actions/milking/holy_cow', characterActionId: 1, difficultyTier: 0, partyId: 0, primaryItemHash: '', startTime: new Date(Date.now() - 72e5).toISOString(), endTime: now(), actionCount: 610, drops: { '/items/holy_milk::0': 2210, '/items/milking_essence::0': 34 } }] }),
    get_collections: () => say({ type: 'collections_updated', collections: ['milk', 'holy_milk', 'egg', 'holy_sword'].map((id, i) => ({ itemHrid: '/items/' + id, characterID: ME, count: 10 ** (i + 1) })) }),
    get_monsters: () => say({ type: 'monsters_updated', monsters: ['fly', 'rat', 'gobo_stabby'].map((id, i) => ({ monsterHrid: '/monsters/' + id, characterID: ME, difficultyTier: 0, count: 40 * (i + 1) })) }),
    send_chat_message: (m) => { const { channelTypeHrid, message } = Object.values(m).find((v) => v && typeof v === 'object') || {}; chat(channelTypeHrid, message, { cId: ME, sName: 'Benchy' }); },
    cancel_character_action: (m) => { const id = Object.values(m).find((v) => v && v.characterActionId)?.characterActionId; const action = JSON.parse(CHARACTER).characterActions.find((a) => a.id === id); if (action) say({ type: 'actions_updated', endCharacterActions: [{ ...action, isDone: true }] }); },
};
function orderBooks(itemHrid) {
    const rows = (start, step) => Array.from({ length: 20 }, (_, i) => ({ listingId: 900 + i, quantity: 37 * (i + 1) ** 2, price: start + step * i, createdTimestamp: new Date(Date.now() - i * 36e5).toISOString() }));
    return { itemHrid, orderBooks: Array.from({ length: 21 }, (_, level) => (level % 4 ? null : { asks: rows(420 * (level + 1), 5), bids: rows(400 * (level + 1), -5) })) };
}
let chatId = 9000;
function chat(channel, text, more) { say({ type: 'chat_message_received', message: { id: ++chatId, chan: channel.startsWith('/') ? channel : '/chat_channel_types/' + channel, cId: 2003, sName: 'Pip', rId: 0, rName: '', gm: 'standard', icon: '', specIcon: '', color: '', m: text, isSystemMessage: false, isModMessage: false, linksMetadata: '', t: now(), ...more } }); }

// ── the fight ──
const fight = {
    on: 0, id: 0, sides: null,
    start({ live = true, action = 'gobo_planet' } = {}) {
        this.stop();
        say({ type: 'actions_updated', endCharacterActions: [{ ...JSON.parse(CHARACTER).characterActions[0], id: 77, actionHrid: '/actions/combat/' + action, hasMaxCount: false, maxCount: 0, currentCount: 3, primaryItemHash: '', ordinal: -1 }] });
        const m = structuredClone(BATTLE);
        m.battleId = ++this.id; m.combatStartTime = now();
        this.sides = { p: m.players, m: m.monsters };
        for (const u of [...m.players, ...m.monsters]) { u.step = 0; u.at = 0; this.next(u); }
        say(m);
        if (live) this.on = setInterval(() => this.tick(), 100);
    },
    stop() { clearInterval(this.on); this.on = 0; },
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
        if (this.sides.m.every((u) => u.currentHitpoints <= 0) || this.sides.p.every((u) => u.currentHitpoints <= 0)) { this.stop(); setTimeout(() => this.start(), 1500); }
    },
};

/** One finished action of the skill at the front of the queue, with what it brought */
function finish(item = 'holy_milk', gained = 3) {
    const me = finish.me || (finish.me = JSON.parse(CHARACTER)), action = me.characterActions[0], itemHrid = '/items/' + item, had = me.characterItems.find((i) => i.hash === hash(itemHrid)) || { characterID: ME, itemHrid, itemLocationHrid: '/item_locations/inventory', enhancementLevel: 0, count: 0, hash: hash(itemHrid) };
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

window.__bench = { say, chat, fight, finish, script, sent, native, ready, sockets };
