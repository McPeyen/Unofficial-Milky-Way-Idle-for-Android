// node --test tools/bench/theatre.test.mjs
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { css, open, shutdown, VIEWS } from './bench.mjs';

after(shutdown);
const texts = (g) => g.ours.map((e) => e.text);
const isOn = (g) => g.ev(`document.documentElement.classList.contains('mwa-f-theatre')`);
/** Without chat.js the game's chat starts open */
const closeChat = async (g) => { if (await g.ev(`(()=>{const e=document.querySelector(${JSON.stringify(css('GamePage_chatPanel'))});return !!e&&getComputedStyle(e).visibility!=='hidden'})()`)) { await g.tap('#mwa-bar button:nth-last-child(2)'); await g.settle(500); } };
async function enter(options) { const g = await open(options); await closeChat(g); return g; }
const headDown = (g) => g.until(`document.querySelector('[class*="Header_header__"]').getBoundingClientRect().y===0`);
/** How much of every card is on the screen and inside its side of the fight, in percent */
const cards = (g) => g.ev(`[...document.querySelectorAll('[class*="CombatUnit_combatUnit__"]')].map(e=>{const r=e.getBoundingClientRect(),s=e.closest('[class*="sArea__"]').getBoundingClientRect(),h=Math.min(r.bottom,s.bottom,innerHeight)-Math.max(r.top,s.top,0),w=Math.min(r.right,s.right,innerWidth)-Math.max(r.left,s.left,0);return Math.round(100*Math.max(0,h)*Math.max(0,w)/(r.width*r.height))})`);
const PLACES = ['combat', 'zones', 'milking', 'cheesesmithing', 'alchemy', 'enhancing', 'inventory', 'marketplace', 'orderbook', 'tasks', 'labyrinth', 'shop', 'cowbells', 'lootlog', 'house', 'guild', 'social', 'achievements', 'leaderboard', 'settings', 'options'];

describe('theatre mode', { concurrency: 3 }, () => {
    test('every fighter is in view, with and without Milky Way Animated', async (t) => {
        for (const scripts of [[], ['milky-way-animated']]) {
            const g = await enter({ view: 'land', page: 'combat', scripts });
            try {
                for (const view of ['land', [740, 360], 'landwide', [640, 360]]) {
                    await g.turn(view); await g.settle(400);
                    const seen = await cards(g), area = await g.box('BattlePanel_battleArea');
                    t.diagnostic(`${g.width}x${g.height} ${scripts.join() || 'plain'}: ${area.w} x ${area.h} for the fight, cards ${seen.join(' ')}`);
                    assert.equal(seen.length, 9);
                    assert.ok(seen.every((n) => n === 100), `${view}: ${seen}`);
                    assert.equal(area.h, g.height);
                    // The canvas of Milky Way Animated is larger than the fight and must not make the page scroll
                    assert.deepEqual(await g.ev(`(()=>{const e=document.querySelector('[class*="BattlePanel_battlePanel__"]').parentElement;return[e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight]})()`), [0, 0], `${view} scrolls`);
                    for (const part of ['BattlePanel_combatConsumableGrid', 'BattlePanel_combatAbilityGrid', 'BattlePanel_buttonsContainer']) { const b = await g.box(part); assert.ok(b && b.x >= area.x + area.w - 1 && b.y + b.h <= g.height, part); }
                }
                assert.deepEqual(texts(g), []);
            } finally { await g.close(); }
        }
    });

    test('small fights', async () => {
        const g = await enter({ view: 'land', page: 'combat' });
        try {
            for (const [heroes, monsters] of [[1, 1], [3, 2], [5, 1]]) {
                await g.ev(`(()=>{const s=__bench.fight.sides;__bench.fight.stop();__bench.say({type:'new_battle',battleId:__bench.fight.id+=1,combatStartTime:new Date().toISOString(),players:s.p.slice(0,${heroes}),monsters:s.m.slice(0,${monsters})})})()`);
                await g.settle();
                const seen = await cards(g);
                assert.equal(seen.length, heroes + monsters);
                assert.ok(seen.every((n) => n === 100), seen.join());
            }
        } finally { await g.close(); }
    });

    for (const view of ['land', [740, 360]]) test(`on every page the line covers nothing and nothing is cut off, ${view}`, async () => {
        const g = await enter({ view, scripts: ['stand-in'] });
        try {
            for (const page of PLACES) {
                await g.goto(page);
                const r = await g.ev(`(()=>{
                    const words=(e,x,y)=>{if(e.childElementCount||!e.textContent.trim())return false;const t=document.createRange();t.selectNodeContents(e);const r=t.getBoundingClientRect();return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom},line=document.getElementById('mwa-now'),b=line.getBoundingClientRect(),main=document.querySelector('[class*="GamePage_mainPanel__"]'),m=main.getBoundingClientRect(),out={under:[],cut:[],main:[m.x,m.y,m.width,m.height],line:b.height};
                    for(let x=b.left+2;x<b.right;x+=6)for(let y=b.top+2;y<b.bottom;y+=5)for(const e of document.elementsFromPoint(x,y))if(e!==line&&!line.contains(e)&&main.contains(e)&&(/^(BUTTON|INPUT|SELECT|A)$/.test(e.tagName)||words(e,x,y)))out.under.push(e.textContent.trim().slice(0,30)||e.tagName);
                    for(const e of main.querySelectorAll('button,input,select')){const r=e.getBoundingClientRect();if(!r.width||!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue;let isFree=r.left>=m.left-1&&r.right<=m.right+1&&r.top>=-1&&r.bottom<=innerHeight+1;for(let n=e.parentElement;!isFree&&n&&n!==main.parentElement;n=n.parentElement){const s=getComputedStyle(n);if(/auto|scroll/.test(s.overflowY)&&n.scrollHeight>n.clientHeight||/auto|scroll/.test(s.overflowX)&&n.scrollWidth>n.clientWidth)isFree=true}if(!isFree)out.cut.push(e.textContent.trim().slice(0,30)||e.tagName)}
                    out.under=[...new Set(out.under)];return out})()`);
                assert.deepEqual(r, { under: [], cut: [], main: [56, 0, g.width - 56, 360], line: 24 }, `${page} ${view}`);
            }
            assert.deepEqual(texts(g), []);
        } finally { await g.close(); }
    });

    test('Milky Way Animated gets the full height on skill pages, with the list beside it', async () => {
        const g = await enter({ view: 'land', scripts: ['milky-way-animated'] });
        try {
            for (const page of ['milking', 'cheesesmithing', 'alchemy', 'enhancing']) {
                await g.goto(page); await g.until(`!!document.querySelector('.mwan-scene')`);
                const scene = await g.box('.mwan-scene'), list = await g.box({ alchemy: 'AlchemyPanel_alchemyAction', enhancing: 'EnhancingPanel_enhancingAction' }[page] || 'GatheringProductionSkillPanel_skillActions');
                assert.deepEqual([scene.x, scene.y, scene.h], [56, 0, 360], page);
                assert.ok(list.x >= scene.x + scene.w - 1 && list.w > 340 && list.h > 200, page + JSON.stringify(list));
            }
            assert.deepEqual(texts(g), []);
        } finally { await g.close(); }
    });

    test('the rail, the sheet, the header and Back', async () => {
        const g = await enter({ view: 'land', page: 'inventory', scripts: ['stand-in'], lang: 'zh', config: { theme: 'nebula' } });
        try {
            const rail = await g.box('#mwa-bar');
            assert.deepEqual([rail.x, rail.y, rail.w, rail.h], [0, 0, 56, 360]);
            const buttons = await g.ev(`[...document.querySelectorAll('#mwa-bar button')].map(b=>[b.getBoundingClientRect().height,b.textContent.trim().length>0,b.classList.contains('on')])`);
            assert.equal(buttons.length, 5);
            assert.ok(buttons.every(([h, named]) => h >= 44 && named));
            assert.equal(buttons.filter((b) => b[2]).length, 1);
            assert.equal(await g.box('#mwi-risk-of-ruin-launcher'), null);

            await g.tap('#mwa-bar button:last-child'); await g.until(`document.getElementById('mwa-sheet').style.transform==='none'`);
            const sheet = await g.box('#mwa-sheet .panel');
            assert.ok(sheet.x === 0 && sheet.w < 0.6 * 851 + 0.1 && sheet.h === 360, JSON.stringify(sheet));
            assert.equal(await g.back(), true);

            await g.tap('#mwa-now'); await headDown(g);
            assert.equal((await g.box('Header_header')).y, 0);
            await g.tap('Header_avatar'); await g.settle(300);
            const menu = await g.box('Header_avatarMenu');
            assert.ok(menu.y >= 0 && menu.y + menu.h <= 360, JSON.stringify(menu));
            await g.back(); await g.settle(300);
            assert.equal(await g.box('Header_avatarMenu'), null);
            assert.equal((await g.box('Header_header')).y, 0, 'Back closes the menu first');
            assert.equal(await g.back(), true); await g.settle(600);
            assert.ok((await g.box('Header_header')).y < -50);
            assert.equal(await g.back(), false);

            await g.tap('#mwa-now'); await headDown(g);
            await g.tap('Header_quest'); await g.settle(900);
            const quest = await g.box('QuestModal_questModal');
            assert.ok(quest.x > 56 && quest.y >= 0 && quest.y + quest.h <= 360, JSON.stringify(quest));
            assert.equal(await g.back(), true); await g.settle(400);
            assert.equal(await g.ev(`!!document.querySelector('[class*="QuestModal_open__"]')`), false);
            assert.equal((await g.box('Header_header')).y, 0, 'the header stays under the task');
            assert.equal(await g.back(), true); await g.settle(600);
            assert.ok((await g.box('Header_header')).y < -50);
            assert.deepEqual(texts(g), []);
        } finally { await g.close(); }
    });

    test('ten turns and the switch leave nothing behind, and keep what was typed and scrolled', async () => {
        const g = await open({ view: 'phone', page: 'inventory', scripts: ['stand-in'] });
        try {
            const state = () => g.ev(`(()=>{const own=[...document.body.children].map(e=>e.id||e.tagName+'.'+e.className).sort();return JSON.stringify({own,html:document.documentElement.className.split(' ').sort(),styles:[...document.querySelectorAll('#root [style]')].filter(e=>e.getAttribute('style').trim()&&/headerPanel|header__|mainPanel|middlePanel/.test(e.className)).map(e=>e.className+e.getAttribute('style')),main:(r=>[r.x,r.y,r.width,r.height])(document.querySelector('[class*="GamePage_mainPanel__"]').getBoundingClientRect()),head:(r=>[r.x,r.y,r.width,r.height])(document.querySelector('[class*="Header_header__"]').getBoundingClientRect()),root:document.getElementById('root').getBoundingClientRect().width})})()`);
            await g.settle(400);
            const before = await state();
            const TOP = `(()=>{const m=document.querySelector('[class*="GamePage_mainPanel__"]').getBoundingClientRect(),list=[...document.querySelectorAll('[class*="Inventory_items__"]')].find(e=>e.offsetHeight),n=[...list.querySelectorAll('[class*="Item_itemContainer__"]')].filter(e=>e.getBoundingClientRect().bottom>list.getBoundingClientRect().top+30).map(e=>e.querySelector('use').getAttribute('href').split('#')[1]);return n[0]})()`;
            await g.ev(`(()=>{const e=[...document.querySelectorAll('[class*="Inventory_items__"] *')].find(e=>e.scrollHeight>e.clientHeight+20&&e.clientHeight&&/auto|scroll/.test(getComputedStyle(e).overflowY));e.scrollTop=200;})()`);
            await g.settle(400);
            const place = await g.ev(TOP);
            for (let i = 0; i < 10; i++) { await g.turn(i % 2 ? 'phone' : 'land'); assert.equal(await isOn(g), i % 2 === 0); }
            await g.settle(400);
            assert.ok(place, 'something to scroll to');
            assert.equal(await g.ev(TOP), place, 'the same item is at the top');
            assert.equal(await state(), before);
            await g.ev(`(()=>{const i=document.querySelector('[class*="Inventory_"] input');i.focus();document.execCommand('insertText',false,'ch');i.blur()})()`);
            for (const view of ['land', 'phone']) { await g.turn(view); assert.equal(await g.ev(`document.querySelector('[class*="Inventory_"] input').value`), 'ch'); }

            await g.turn('land'); await closeChat(g);
            const inTheatre = await state();
            await g.configure({ mobileView: false }); await g.settle(400);
            assert.equal(await isOn(g), false);
            assert.equal(await g.box('#mwa-bar'), null);
            assert.equal(await g.box('#mwa-now'), null);
            assert.equal((await g.box('Header_header')).w, 851);
            await g.configure({ mobileView: true }); await g.settle(600); await closeChat(g);
            assert.equal(await state(), inTheatre);
            assert.deepEqual(texts(g), []);
        } finally { await g.close(); }
    });

    test('the keyboard: the field stays in view and everything comes back', async () => {
        const g = await enter({ view: 'land', page: 'marketplace' });
        try {
            const field = 'MarketplacePanel_marketplacePanel input';
            await g.tap(field); await g.keyboard(true); await g.settle(200);
            const at = await g.box(field), height = await g.ev('innerHeight');
            assert.ok(height < 170 && at.y >= 0 && at.y + at.h <= height, JSON.stringify(at));
            assert.equal(await g.box('#mwa-bar'), null);
            assert.equal(await g.box('#mwa-now'), null);
            await g.keyboard(false); await g.settle(200);
            assert.equal((await g.box('GamePage_mainPanel')).h, 360);
            assert.equal(await g.ev(`[...document.querySelectorAll('#root,#root>*,[class*="GamePage_gamePanel__"],[class*="GamePage_middlePanel__"]')].reduce((n,e)=>n+e.scrollTop,0)`), 0);
            assert.deepEqual(texts(g), []);
        } finally { await g.close(); }
    });

    test('the filter in the title of a skill can be typed into, and the title makes room for what scripts add', async () => {
        for (const [page, lang, view] of [['milking', 'en', 'land'], ['cheesesmithing', 'zh', [640, 360]]]) {
            const g = await enter({ view, page, lang, scripts: ['stand-in', 'milky-way-animated'] });
            try {
                const field = '#mwi-action-filter', isFocused = `document.activeElement.id==='mwi-action-filter'`;
                const title = await g.ev(`(()=>{const f=document.querySelector('${field}'),t=f.parentElement,r=t.getBoundingClientRect(),n=document.getElementById('mwa-now').getBoundingClientRect(),out=[...t.children].map(e=>e.getBoundingClientRect()).filter(c=>c.width&&(c.right>r.right+1||c.bottom>r.bottom+1));return{out:out.length,clear:r.right<=n.left||r.top>=n.bottom,h:r.height}})()`);
                assert.ok(!title.out && title.clear, `${page} ${view}: ${JSON.stringify(title)}`);
                await g.tap(field); await g.keyboard(true); await g.settle(200);
                const at = await g.box(field), height = await g.ev('innerHeight');
                assert.ok(at && at.y >= 0 && at.y + at.h <= height && await g.ev(isFocused), `${page}: ${JSON.stringify([at, height])}`);
                assert.equal(await g.ev(`getComputedStyle(document.querySelector('.mwan-scene')).display`), 'none', 'the rest still makes room');
                await g.keyboard(false); await g.ev('document.activeElement.blur()'); await g.keyboard(true);
                assert.equal(await g.box(field), null); await g.keyboard(false);
                assert.deepEqual(texts(g), []);
            } finally { await g.close(); }
        }
    });

    test('the app hears whether the page has this layout, and its colour', async () => {
        const g = await open({ view: 'land', page: 'milking' });
        try {
            const bar = () => g.native.filter((m) => m.type === 'bar').at(-1), soon = async (want) => { for (let i = 0; i < 25 && bar().theatre !== want; i++) await g.settle(60); assert.equal(bar().theatre, want); };
            await soon(true); assert.match(bar().color, /^#[0-9a-f]{6}$/);
            const color = bar().color; await g.configure({ theme: 'nebula' }); assert.notEqual(bar().color, color);
            // The app forgets it with every page and asks for it with its settings
            const told = g.native.length; await g.configure({}); assert.ok(g.native.slice(told).some((m) => m.type === 'bar' && m.theatre));
            await g.turn('phone'); await soon(false); await g.turn('land'); await soon(true);
            await g.configure({ mobileView: false }); await soon(false); assert.equal(bar().color, '');
        } finally { await g.close(); }
    });

    test('foldables and tablets stay as they were, also with the keyboard', async () => {
        for (const view of ['fold', 'tablet', 'phone', 'small']) {
            const g = await open({ view, page: 'marketplace' });
            try {
                assert.equal(await isOn(g), false);
                await g.tap('MarketplacePanel_marketplacePanel input'); await g.keyboard(true);
                assert.equal(await isOn(g), false, view + ' with the keyboard');
            } finally { await g.close(); }
        }
        assert.ok(VIEWS.fold);
    });

    test('goes with the game, comes back with the next character, and steps aside when a part is missing', async () => {
        const g = await enter({ view: 'land', page: 'milking' });
        try {
            await g.goto('avatar');
            await g.ev(`[...document.querySelectorAll('[class*="Header_avatarMenu__"] button')].find(b=>b.textContent==='Switch Character').click()`);
            await g.until(`!!document.querySelector('[class*="CharacterSelectPage_"] a[href*="/game"]')&&!document.getElementById('mwa-now')&&!document.getElementById('mwa-bar')&&!document.querySelector('.mwa-veil')`);
            assert.equal(await isOn(g), false);
            assert.equal((await g.box('#root')).w, 851);
            await g.ev(`document.querySelector('[class*="CharacterSelectPage_"] a[href*="/game"]').click()`);
            await g.until(`(document.querySelector('#mwa-now b')||{}).textContent==='Holy Cow'&&!!document.getElementById('mwa-bar')`);
            assert.deepEqual(texts(g), []);

            await g.ev(`{const e=document.querySelector('[class*="GamePage_middlePanel__"]');e.className='renamed-by-an-update';document.body.append(document.createElement('p'))}`);
            await g.until(`!document.documentElement.classList.contains('mwa-f-theatre')`, 6000);
            assert.equal(await g.box('#mwa-bar'), null);
            assert.ok((await g.box('GamePage_navPanel')).w > 100, 'the game has its own navigation back');
            assert.ok((await g.box('Header_header')).y === 0);
        } finally { await g.close(); }
    });

    test('at rest nothing runs', async () => {
        const g = await enter({ view: 'land', page: 'inventory' });
        try {
            await g.settle(1500);
            const n = await g.ev(`new Promise(r=>{let frames=0,timers=0;const raf=requestAnimationFrame,st=setTimeout;window.requestAnimationFrame=f=>{if(/mods\\.js/.test(new Error().stack))frames++;return raf(f)};window.setTimeout=(f,ms,...a)=>{if(/mods\\.js/.test(new Error().stack))timers++;return st(f,ms,...a)};st(()=>{window.requestAnimationFrame=raf;window.setTimeout=st;r({frames,timers})},4000)})`);
            assert.equal(n.frames, 0);
            assert.ok(n.timers <= 4, `${n.timers} timers in 4 seconds`);
        } finally { await g.close(); }
    });
});
