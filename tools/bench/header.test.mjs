// node --test tools/bench/header.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
const SCRIPTS = ['tools/bench/header-scripts.user.js'];
const HEAD = `document.querySelector('[class*="Header_header__"]')`;
const isOpen = (g) => g.ev(`document.documentElement.classList.contains('mwa-head-open')`);
const text = (g, sel) => g.ev(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent`);
const opened = async (g) => { await g.tap('#mwa-top .purse'); await g.until(`${HEAD}.style.transform==='none'`); };
const closed = (g) => g.until(`!document.documentElement.classList.contains('mwa-head-open')`);
const stop = [77, 1, 2, 3, 4].map((id) => ({ id, isDone: true }));

test('header', { concurrency: 3 }, async (t) => {
    const on = (name, options, run) => t.test(name, async () => { const g = await open(options); try { await run(g); assert.deepEqual(g.ours, []); } finally { await g.close(); } });
    await Promise.all([
        on('one line of 44 px says what runs, how long, and what waits', { page: 'milking' }, async (g) => {
            assert.deepEqual(await g.box('GamePage_headerPanel'), { x: 0, y: 0, w: 393, h: 44 });
            assert.deepEqual(await g.box('#mwa-top'), { x: 0, y: 0, w: 393, h: 44 });
            assert.equal(await text(g, '#mwa-top b'), 'Holy Cow');
            assert.match(await text(g, '#mwa-top .left'), /^6h \d+m$/);
            assert.equal(await text(g, '#mwa-top .queue'), '+2');
            assert.equal(await text(g, '#mwa-top .purse'), '184M');
            for (const b of ['.face', '.run', '.purse']) { const box = await g.box('#mwa-top ' + b); assert.ok(box.h >= 44 && box.w >= 44, b); }
            assert.equal(await g.ev(`[...document.querySelectorAll('#mwa-top button')].every(b=>b.getAttribute('aria-label'))`), true);
            assert.ok(await g.ev(`Math.min(...[...document.querySelectorAll('#mwa-top b,#mwa-top span')].filter(e=>e.textContent&&!e.hidden).map(e=>parseFloat(getComputedStyle(e).fontSize)))`) >= 11);
        }),
        on('the bar runs with the game\'s own, by one animation per turn', { page: 'milking' }, async (g) => {
            await g.ev('__bench.finish()'); await g.settle(500);
            const gap = `(()=>{const at=(e)=>new DOMMatrix(getComputedStyle(e).transform).a;return Math.abs(at(document.querySelector('#mwa-top .rail i'))-at(${HEAD}.querySelector('[class*="ProgressBar_innerBar__"]')))})()`;
            assert.ok(await g.ev(gap) < 0.02);
            assert.equal(await g.ev(`document.querySelector('#mwa-top .rail i').getAnimations().length`), 1);
            // Between two turns our line changes nothing
            assert.equal(await g.ev(`new Promise(r=>{let n=0;const o=new MutationObserver(m=>n+=m.length);o.observe(document.getElementById('mwa-top'),{childList:true,subtree:true,attributes:true,characterData:true});setTimeout(()=>{o.disconnect();r(n)},2500)})`), 0);
        }),
        on('the full header opens by tap and drag and closes three ways', { page: 'milking', scripts: SCRIPTS }, async (g) => {
            await opened(g);
            for (const sel of ['.mwi-appended-stats', '.mwi-networth-header', '.mwi-market-order-totals', '.tm-buff-remaining', 'QueuedActions_queuedActions', 'Header_stopButtonContainer', 'Header_quest']) {
                const box = await g.box(sel), sheet = await g.box('Header_header');
                assert.ok(box && box.x >= 0 && box.x + box.w <= 393 && box.y + box.h <= sheet.y + sheet.h, sel);
            }
            assert.equal(await text(g, '#mwa-top b'), 'Holy Cow'); // without what the script put behind it
            assert.equal(await g.back(), true); await closed(g);
            await opened(g); await g.tap([200, 600]); await closed(g);
            for (const from of ['Header_displayName', 'Header_stopButtonContainer', 'Header_communityBuffs', 'Header_totalLevel']) {
                await opened(g);
                const { x, y, w, h } = await g.box(from);
                await g.swipe([x + w / 2, y + h / 2], [x + w / 2, y + h / 2 - 230]); await closed(g); // slow, so the way counts and not the speed
            }
            await g.until(`![...document.querySelectorAll('.MuiTooltip-popper')].some(e=>e.getBoundingClientRect().height)`, 1000); // no tooltip stays behind
            await g.swipe([200, 20], [200, 260]); await g.until(`${HEAD}.style.transform==='none'`);
            assert.equal(await g.back(), true); await closed(g);
            assert.equal(await g.ev('window.__headerSeen>0'), true);
        }),
        on('what the header opens lies over it, and Back closes the newest first', { view: 'small', page: 'milking' }, async (g) => {
            await opened(g);
            await g.tap('QueuedActions_queuedActions'); await g.settle(300);
            assert.ok(await g.box('QueuedActions_queuedActionsEditMenu'));
            await g.back(); await g.settle(200);
            assert.equal(await g.box('QueuedActions_queuedActionsEditMenu'), null);
            assert.equal(await isOpen(g), true);
            await g.tap('Header_quest'); await g.settle(400);
            const quest = await g.box('QuestModal_open');
            assert.deepEqual([quest.w, quest.h], [360, 640]);
            assert.equal(await g.back(), true); await g.until(`!document.querySelector('[class*="QuestModal_open__"]')`, 1500);
            assert.equal(await isOpen(g), true, 'the header is still there');
            assert.equal(await g.back(), true); await closed(g);
        }),
        on('the avatar opens the game\'s menu, and a tap up there closes it', { view: 'small', page: 'milking' }, async (g) => {
            await g.tap('#mwa-top .face'); await g.settle(200);
            const menu = await g.box('Header_avatarMenu');
            assert.ok(menu.x >= 0 && menu.y >= 36 && menu.x + menu.w <= 360 && menu.x < 40, JSON.stringify(menu));
            await g.tap('#mwa-top .face'); await g.settle(300);
            assert.equal(await g.box('Header_avatarMenu'), null);
            await g.tap('#mwa-top .face'); await g.settle(200);
            assert.equal(await g.back(), true); await g.settle(200);
            assert.equal(await g.box('Header_avatarMenu'), null);
        }),
        on('idle in Chinese leads to the skill used last', { page: 'foraging', lang: 'zh', config: { theme: 'nebula' } }, async (g) => {
            await g.goto('inventory');
            await g.say({ type: 'actions_updated', endCharacterActions: stop }); await g.settle(300);
            assert.equal(await text(g, '#mwa-top b'), '空闲');
            assert.equal((await g.ev('__mwiApp.status()')).idle, true);
            await g.tap('#mwa-top .run'); await g.settle(200);
            assert.equal(await isOpen(g), false);
            assert.match(await g.ev(`document.querySelector('[class*="NavigationBar_active__"] use').getAttribute('href')`), /#foraging$/);
        }),
        on('a fight shows HP, also with Milky Way Animated', { page: 'combat', scripts: ['milky-way-animated'] }, async (g) => {
            await g.ev(`__bench.fight.stop();window.left=__bench.fight.hit('m0','p0',300)`); await g.settle(300);
            const { hp } = await g.ev('__mwiApp.status()');
            assert.equal(hp.now, await g.ev('left'));
            assert.equal((await text(g, '#mwa-top .hp')).replace(',', ''), String(hp.now));
            assert.ok(Math.abs(await g.ev(`new DOMMatrix(getComputedStyle(document.querySelector('#mwa-top .rail i')).transform).a`) - hp.now / hp.max) < 0.01);
        }),
        on('keyboard, turning and the switch leave nothing behind', { page: 'milking', config: { theme: 'amoled' } }, async (g) => {
            await g.keyboard(true); assert.equal((await g.box('#mwa-top')).h, 44); await g.keyboard(false);
            await opened(g);
            await g.turn('land'); await g.until(`!document.getElementById('mwa-top')`);
            assert.equal(await isOpen(g), false);
            assert.equal(await g.ev(`${HEAD}.style.transform+${HEAD}.style.visibility+document.querySelectorAll('.mwa-veil').length`), '0');
            await g.turn('phone'); await g.until(`!!document.getElementById('mwa-top')`);
            await g.configure({ mobileView: false });
            assert.equal(await g.box('#mwa-top'), null);
            assert.equal((await g.box('GamePage_headerPanel')).h, 91);
            await g.configure({ mobileView: true });
            assert.equal((await g.box('GamePage_headerPanel')).h, 44);
            await g.goto('marketplace'); assert.equal((await g.box('#mwa-top')).h, 44);
        }),
        on('goes with the game, comes back with the next character, and marks news', { view: 'small', page: 'milking' }, async (g) => {
            const { characterData } = await import('./world.mjs');
            assert.equal(await g.box('#mwa-top .news'), null);
            await g.say({ type: 'quests_updated', endCharacterQuests: characterData().characterQuests.map((q) => ({ ...q, status: '/quest_status/completed', currentCount: q.goalCount })) }); await g.settle(300);
            assert.ok(await g.box('#mwa-top .news'));
            await g.ev(`document.querySelector('#mwa-top b').textContent='A name much longer than any phone is wide, and then some more'`); // the rest stays in sight
            assert.ok((await g.box('#mwa-top .purse')).x + (await g.box('#mwa-top .purse')).w <= 360);
            assert.ok((await g.box('#mwa-top .left')).w > 30);
            await g.goto('avatar');
            await g.ev(`[...document.querySelectorAll('[class*="Header_avatarMenu__"] button')].find(b=>b.textContent==='Switch Character').click()`);
            await g.until(`!!document.querySelector('[class*="CharacterSelectPage_"]')&&!document.getElementById('mwa-top')&&!document.documentElement.classList.contains('mwa-f-head')`);
            await g.until(`!!document.querySelector('[class*="CharacterSelectPage_"] a[href*="/game"]')`);
            await g.ev(`document.querySelector('[class*="CharacterSelectPage_"] a[href*="/game"]').click()`);
            await g.until(`(document.querySelector('#mwa-top b')||{}).textContent==='Holy Cow'`);
        }),
        ...['fold', 'tablet'].map((view) => on('unchanged: ' + view, { view, page: 'milking' }, async (g) => {
            const boxes = `JSON.stringify([...document.querySelectorAll('[class*="GamePage_headerPanel__"],[class*="GamePage_headerPanel__"] *,[class*="GamePage_mainPanel__"]')].filter(e=>!e.closest('svg')&&!/ProgressBar_innerBar__/.test(e.className)).map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}))`;
            const withFrame = await g.ev(boxes);
            assert.equal(await g.box('#mwa-top'), null);
            assert.equal((await g.ev('__mwiApp.status()')).action, 'Holy Cow'); // the other parts can still ask
            await g.configure({ mobileView: false });
            assert.equal(await g.ev(boxes), withFrame);
        })),
    ]);
});
