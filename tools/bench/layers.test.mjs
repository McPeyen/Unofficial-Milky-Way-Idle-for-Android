// What lies over what, and that every way out closes the top one only. node --test tools/bench/layers.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { css, open, shutdown } from './bench.mjs';

after(shutdown);
const all = [];
const bench = (name, options, run) => all.push([name, async () => {
    const g = await open(options);
    try { await run(g); assert.deepEqual(g.errors, []); } finally { await g.close(); }
}]);
const seen = (sel) => `[...document.querySelectorAll(${JSON.stringify(css(sel))})].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&getComputedStyle(e).visibility!=='hidden'})`;
const press = async (g, sel, text = '') => { const e = `${seen(sel)}.find(e=>new RegExp(${JSON.stringify(text)}).test(e.textContent))`; await g.until(`!!${e}`, 3000); await g.ev(`${e}.click()`); };
const MENU = '.MuiTooltip-popperInteractive', MARKET = '[class*="MainPanel_marketplaceModal__"]';
const BOX = `${MENU}>.MuiTooltip-tooltip,.MuiDialog-paper,.MuiMenu-paper,[class*="_modalContainer__"]>[class*="_modal__"],${MARKET},[class*="QuestModal_open__"]>[class*="QuestModal_questModal__"],#mwa-sheet.open .panel`;
/** Everything that is open and where, lowest first as far as the page's order tells. Counts the veils of ours as well. */
const state = (g) => g.ev(`(()=>{const at=e=>{const r=e.getBoundingClientRect();return[r.x,r.y,r.width,r.height].map(Math.round).join()},name=e=>(e.className.match(/[A-Za-z]+_\\w+?(?=__)/)||[e.className.split(' ')[0]])[0];
    const own=['Header_header','GamePage_headerPanel','GamePage_chatPanel'].map(s=>document.querySelector('[class*="'+s+'__"]')).filter(e=>e.style.visibility==='visible');
    return[...own,...${seen(BOX)}].map(e=>name(e)+' '+at(e)).concat([...document.querySelectorAll('.mwa-veil')].map(v=>'veil '+v.style.zIndex))})()`);
async function rest(g) {
    for (let last = '', same = 0, i = 0; i < 40 && same < 3; i++) { const now = JSON.stringify(await state(g)); same = now === last ? same + 1 : 0; last = now; await new Promise((r) => setTimeout(r, 60)); }
    return state(g);
}
const top = `${seen(BOX)}.sort((a,b)=>{const z=e=>{const o=[];for(let n=e;n&&n!==document.body;n=n.parentElement){const s=getComputedStyle(n);if(+s.zIndex&&s.position!=='static')o.unshift(+s.zIndex)}return o},p=z(a),q=z(b);for(let i=0;i<4;i++){const d=(p[i]||0)-(q[i]||0);if(d)return d}return 0}).at(-1)`;
const isOnTop = (g) => g.ev(`(()=>{const e=${top};if(!e)return true;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+12))})()`);
const sheetBox = (g) => g.ev(`(()=>{const e=${top}||['Header_header','GamePage_headerPanel','GamePage_chatPanel'].map(s=>document.querySelector('[class*="'+s+'__"]')).find(e=>e.style.visibility==='visible'),r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,isGame:!!${top}}})()`);
const WAYS = {
    Back: async (g) => assert.equal(await g.back(), true),
    beside: async (g) => { const b = await sheetBox(g), isHeader = !b.isGame && b.y < 5 && b.x < 100; await g.tap(g.width > g.height ? (isHeader ? [g.width / 2, b.h + 30] : [b.x - 25, b.y + b.h / 2]) : [g.width / 2, isHeader ? b.h + 30 : b.y - 12]); },
    pulling: async (g) => {
        const b = await sheetBox(g), x = b.x + b.w / 2;
        if (!b.isGame && b.y < 5) await g.swipe([x, b.h - 12], [x, 3], { ms: 120 }); else await g.swipe([x, b.y + 9], [x, g.height - 6], { ms: 140 });
    },
};
/** Opens one after the other, then closes them one at a time. After each step everything below is exactly where it was. */
async function pile(g, steps, way) {
    const states = [await rest(g)], names = [];
    for (const [name, run, how] of steps) {
        await run(g);
        const now = await rest(g);
        assert.ok(await isOnTop(g), `${name} lies on top: ${now.join(' | ')}`);
        if (how === 'instead') { states.pop(); names.pop(); } // a choice takes its menu along
        assert.deepEqual(now.filter((l) => !/^veil/.test(l) && states.at(-1).includes(l)), states.at(-1).filter((l) => !/^veil/.test(l)), `${name} leaves what is under it alone`);
        assert.ok(now.length > states.at(-1).length, `${name} opens`);
        states.push(now); names.push(name);
    }
    while (names.length) {
        const name = names.pop();
        states.pop();
        await WAYS[way](g);
        await new Promise((r) => setTimeout(r, 200)); // time enough for one too many to go
        assert.deepEqual(await rest(g), states.at(-1), `${way} closes ${name} and nothing else`);
    }
}

const item = (icon) => async (g) => g.ev(`${seen('Item_clickable')}.find(e=>e.querySelector('use[href$="#${icon}"]')).click()`);
const header = ['the header', (g) => g.goto('header')], chat = ['the chat', (g) => g.ev('__mwiApp.chat.open()')], market = ['the marketplace', (g) => press(g, `${MENU} button`, 'View Marketplace'), 'instead'], buy = ['the buy dialog', (g) => press(g, `${MARKET} button`, '^Buy')];
const PILES = {
    'queue and its question': ['milking', [header, ['the queue', (g) => g.tap('QueuedActions_queuedActions')], ['the question', (g) => press(g, `${MENU} button`, 'Clear Queue')]]],
    'character menu and question': ['milking', [header, ['the menu', (g) => g.tap('Header_avatar')], ['the question', (g) => press(g, `${MENU} button`, 'Logout'), 'instead']]],
    'profile from the character menu': ['milking', [header, ['the menu', (g) => g.tap('Header_avatar')], ['the profile', (g) => press(g, `${MENU} button`, 'View Profile'), 'instead']]],
    task: ['milking', [header, ['the task', (g) => g.tap('Header_quest')]]],
    'chat, item link, marketplace, buying': ['milking', [chat, ['the item', (g) => press(g, 'ChatMessage_linkContainer Item_clickable')], market, buy]],
    'chat, name, report': ['milking', [chat, ['the name', (g) => press(g, 'ChatMessage_chatMessage [class*="ChatMessage_name__"] span')], ['the report', (g) => press(g, `${MENU} button`, 'Report'), 'instead']]],
    'dialog, item, marketplace, buying': ['house', [['the room', (g) => press(g, 'HousePanel_houseRoom')], ['the item', (g) => press(g, 'HousePanel_itemRequirements Item_clickable', 'Lumber|Cheese')], market, buy]],
    'dialog and drop-down': ['zones', [['the zone', (g) => press(g, 'CombatPanel_combatPanel SkillAction_skillAction')], ['the drop-down', (g) => g.tap('SkillActionDetail_loadoutDropdown .MuiSelect-select')]]],
    'menu and drop-down': ['zones', [['the triggers', (g) => g.tap('CombatTriggersSetting_combatTriggersSetting')], ['the drop-down', (g) => g.tap(`${MENU} .MuiSelect-select`)]]],
};
const LINK = { linksMetadata: JSON.stringify([{ linkType: '/chat_link_types/item', itemHrid: '/items/holy_milk', itemCount: 3 }]) };
const names = Object.keys(PILES), QUEUE = names[0], TASK = 'task', CHAT = 'chat, item link, marketplace, buying', ROOM = 'dialog, item, marketplace, buying', NAME = 'chat, name, report';
for (const [view, way, mine] of [
    ['phone', 'Back', names.slice(0, 5)], ['phone', 'Back', names.slice(5)],
    ['phone', 'beside', [QUEUE, TASK]], ['phone', 'beside', [ROOM, 'dialog and drop-down']],
    ['phone', 'pulling', [QUEUE, TASK]], ['phone', 'pulling', [CHAT]],
    ['land', 'Back', [TASK]], ['land', 'beside', [QUEUE, NAME]],
]) {
    bench(`${view}, ${way}: ${mine.join('; ')}`, { view }, async (g) => {
        await g.ev(`__bench.chat('general','look {{0}}',${JSON.stringify(LINK)})`);
        for (const name of mine) {
            const [page, steps] = PILES[name];
            await g.goto(page);
            await pile(g, steps, way).catch((e) => { e.message = `${name}: ${e.message}`; throw e; });
        }
        assert.equal(await g.back(), false, 'nothing is left');
    });
}

bench('buffs: the note over the header goes first; "More", and what the server opens over it', { view: 'phone', page: 'milking' }, async (g) => {
    const BUFF = '[class*="Header_communityBuffs__"]>*:nth-child(2) div', NOTE = `document.querySelector('.MuiTooltip-popper:not(.MuiTooltip-popperInteractive)')`;
    await g.goto('header'); const before = await rest(g);
    await g.tap(BUFF); await g.until(`!!${NOTE}`, 2000);
    assert.equal(await g.back(), true); await g.until(`!${NOTE}`, 1500);
    assert.deepEqual(await rest(g), before);
    // A note explains something, it does not hold the header back
    await g.tap(BUFF); await g.until(`!!${NOTE}`, 2000);
    await WAYS.pulling(g); assert.deepEqual(await rest(g), []); await g.until(`!${NOTE}`, 1500);
    await pile(g, [['More', (x) => x.goto('more')], ['a profile', (x) => x.ev(`__bench.say({type:'profile_shared',profile:__bench.profile('Benchy')})`)]], 'Back');
});

bench('a choice that leads to another page takes the header along', { view: 'phone', page: 'milking' }, async (g) => {
    for (const [sel, button, text] of [['Header_avatar', `${MENU} button`, '^Settings$'], ['Header_avatar', `${MENU} button`, '^Settings$'], ['Header_quest', '[class*="QuestModal_open__"] button', 'Go']]) {
        await g.goto('header'); await g.tap(sel); await rest(g); await press(g, button, text);
        await g.until(`!document.documentElement.classList.contains('mwa-head-open')&&!document.querySelector('.mwa-veil')`, 3000);
    }
});

for (const [name, kinds, change, undo] of [
    ['turning', ['queue', 'chat'], (g) => g.turn('land'), (g) => g.turn('phone')],
    ['the keyboard', ['chat'], (g) => g.keyboard(true), (g) => g.keyboard(false)],
    ['the switch', ['queue', 'chat'], (g) => g.configure({ mobileView: false }), (g) => g.configure({ mobileView: true })],
]) bench(`${name} with two layers open leaves nothing behind`, { view: 'phone', page: 'milking' }, async (g) => {
    const trace = () => g.ev(`JSON.stringify({own:[...document.body.children].map(e=>e.id||e.className).filter(c=>c&&!/^mwa-(bar|top|now|sheet)$/.test(c)).sort(),styled:[...document.querySelectorAll('[class*="Header_header__"],[class*="GamePage_headerPanel__"],[class*="GamePage_chatPanel__"],[class*="_modal__"],[class*="QuestModal_questModal__"]')].map(e=>[e.style.transform,e.style.visibility,e.style.transition,e.getAnimations().length]),open:document.documentElement.classList.contains('mwa-head-open')})`);
    await g.goto('header'); await g.back(); await rest(g);
    const clean = await trace();
    for (const [kind, first, second] of [['queue', header[1], (x) => x.tap('QueuedActions_queuedActions')], ['chat', chat[1], (x) => press(x, 'ChatMessage_chatMessage [class*="ChatMessage_name__"] span')]].filter(([kind]) => kinds.includes(kind))) {
        await first(g); await rest(g); await second(g); await rest(g);
        await change(g); await g.settle(500);
        for (let i = 0; i < 3 && (await state(g)).length; i++) { const before = (await state(g)).length; assert.equal(await g.back(), true, `${kind}: ${await state(g)}`); await g.settle(400); assert.ok((await state(g)).length < before, `${kind}: Back closes something`); }
        assert.deepEqual(await state(g), [], kind);
        await undo(g); await g.settle(500);
        assert.equal(await trace(), clean, kind);
    }
});

test('layers', { concurrency: 3 }, (t) => Promise.all(all.map(([name, run]) => t.test(name, run))));
