// node --test tools/bench/motion.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
// Every movement the page starts, with what moves, from where and for how long
const LOG = `window.__moves=[];(()=>{const run=Element.prototype.animate;Element.prototype.animate=function(frames,o){const of=this.closest('#mwa-fly')?'fly':this.closest('#mwa-bar')?'nod':/subPanelContainer/.test(this.className.baseVal??this.className)?'page':'';if(of)__moves.push([of,frames[0].transform||'',o.duration]);return run.call(this,frames,o)}})();
window.__pulls=0;new MutationObserver(m=>{for(const {target:t} of m)if(t.style.transform&&/subPanelContainer/.test(t.className))__pulls++}).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['style']})`;
const moves = async (g, of) => (await g.ev('__moves.splice(0)')).filter(([what]) => !of || what === of);
const key = (g) => g.ev(`[...document.querySelectorAll('[class*="NavigationBar_active__"] use')].map(u=>u.getAttribute('href').split('#')[1]).find(k=>!/triangle/.test(k))`);
const pin = (n) => `#mwa-bar button:nth-child(${n})`;
const left = (g, y = 400, o) => g.swipe([300, y], [120, y + 5], o), right = (g, y = 400, o) => g.swipe([100, y], [280, y + 5], o);
const press = (g, type, at) => g.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const none = (g) => g.ev(`!document.querySelector('#mwa-sheet .panel')&&!document.querySelector('.mwa-veil')`);

test('motion', { concurrency: 3 }, async (t) => {
    const on = (name, options, run) => t.test(name, async () => { const g = await open(options); try { await g.ev(LOG); await run(g); assert.deepEqual(g.ours, []); } finally { await g.close(); } });
    await Promise.all([
        on('a page comes in from the side of its pin, from the sheet it rises, by itself it does not move', { page: 'milking' }, async (g) => {
            await moves(g);
            await g.tap(pin(3)); assert.deepEqual(await moves(g), [['page', 'translateX(24px)', 160]]);
            await g.tap(pin(2)); assert.deepEqual(await moves(g), [['page', 'translateX(-24px)', 160]]);
            await g.tap(pin(2)); assert.deepEqual(await moves(g), []); // is open already
            await g.tap('.mwa-more'); await g.settle(500);
            await g.tap('#mwa-sheet .grid button:nth-child(3)'); assert.equal(await key(g), 'tasks');
            assert.deepEqual(await moves(g), [['page', 'translateY(14px)', 160]]);
            await g.tap(pin(1)); assert.deepEqual(await moves(g), [['page', 'translateX(-24px)', 160]]); // "More" is the last place
            await g.goto('house'); assert.deepEqual(await moves(g), []);
            await g.settle(400);
            assert.equal(await g.ev(`document.getAnimations().filter(a=>a.effect.target.closest('[id^="mwa-"],[class*="subPanelContainer"]')&&!a.effect.target.closest('.rail')).length`), 0);
        }),
        on('a swipe leads to the pin next door, and too short a one back', { page: 'milking' }, async (g) => {
            await left(g); assert.equal(await key(g), 'combat');
            assert.deepEqual((await moves(g, 'page')).at(-1), ['page', 'translateX(24px)', 160]);
            await left(g); assert.equal(await key(g), 'loot');
            await left(g); assert.equal(await key(g), 'loot'); // the last one
            await right(g); assert.equal(await key(g), 'combat');
            assert.deepEqual((await moves(g, 'page')).at(-1), ['page', 'translateX(-24px)', 160]);
            await g.swipe([300, 400], [250, 402], { ms: 500 }); assert.equal(await key(g), 'combat');
            await g.goto('tasks'); await right(g); assert.equal(await key(g), 'loot'); // from "More" to the last pin
            assert.equal(await g.ev(`[...document.querySelectorAll('[class*="subPanelContainer"]')].some(e=>e.style.transform||e.style.willChange)`), false);
            // The game redraws what is under the finger, as a fight does all the time
            await g.ev(`(()=>{const e=document.createElement('div');e.id='gone';e.style='position:absolute;z-index:9;inset:0';document.querySelector('[class*="MainPanel_mainPanel__"]').append(e)})()`);
            await g.swipe([100, 400], [160, 400], { stay: true }); await g.ev(`document.getElementById('gone').remove()`);
            for (const x of [200, 240, 280]) await press(g, 'touchMove', [x, 400]);
            await g.lift(); await g.settle(250); assert.equal(await key(g), 'combat');
            await left(g); assert.equal(await key(g), 'loot');
            // Taken over by the system in the middle
            await g.swipe([300, 400], [120, 400], { stay: true }); await press(g, 'touchCancel'); await g.settle(250);
            assert.equal(await key(g), 'loot');
            assert.equal(await g.ev(`[...document.querySelectorAll('[class*="subPanelContainer"]')].some(e=>e.style.transform||e.style.willChange)`), false);
        }),
        on('a swipe works over a running fight, also with Milky Way Animated', { page: 'combat', scripts: ['milky-way-animated', 'stand-in'], config: { theme: 'amoled' } }, async (g) => {
            await g.until(`!!document.querySelector('.mwan-stage')`);
            await left(g); assert.equal(await key(g), 'loot'); await right(g); assert.equal(await key(g), 'combat');
            await right(g); assert.equal(await key(g), 'milking'); assert.deepEqual(g.errors, []);
        }),
        on('nothing else that is done sideways becomes a swipe', { page: 'inventory' }, async (g) => {
            const still = async (what, run) => { await g.ev('__pulls=0'); const was = await key(g); await run(); await g.settle(200); assert.deepEqual([await key(g), await g.ev('__pulls')], [was, 0], what); };
            await still('left edge', () => g.swipe([20, 400], [220, 400]));
            await still('right edge', () => g.swipe([375, 400], [175, 400]));
            await still('tabs', () => g.swipe([120, 56], [320, 58]));
            await still('slanted', () => g.swipe([100, 400], [240, 520]));
            const scrolled = '[...document.querySelectorAll(\'[class*="MainPanel_mainPanel__"] *\')].reduce((n,e)=>n+e.scrollTop,0)';
            await still('scrolling', () => g.swipe([200, 600], [215, 300])); assert.ok(await g.ev(scrolled) > 100);
            const put = (html) => g.ev(`(()=>{document.getElementById('try')?.remove();const e=document.createElement('div');e.id='try';e.style='position:absolute;z-index:9;top:200px;left:40px;width:320px;height:100px;background:#333';e.innerHTML=${JSON.stringify(html)};document.querySelector('[class*="MainPanel_mainPanel__"]').append(e)})()`);
            for (const [what, html] of [['field', '<input style="width:100%;height:100px">'], ['slider', '<div role="slider" style="height:100px"></div>'], ['drag handle or labyrinth', '<div style="touch-action:none;height:100px"></div>'], ['wide table', '<div style="overflow-x:auto;height:100px"><div style="width:900px;height:80px"></div></div>']]) {
                await put(html); await still(what, () => right(g, 300));
            }
            assert.ok(await g.ev(`document.querySelector('#try>div').scrollLeft===0`));
            await g.swipe([300, 300], [150, 300]); assert.ok(await g.ev(`document.querySelector('#try>div').scrollLeft`) > 50, 'it scrolls instead');
            await g.ev(`document.getElementById('try').remove()`);
            // The market over another page lies in the page itself
            await g.goto('inventory'); await g.ev(`document.querySelector('[class*="Item_clickable__"]:has(use[href$="#large_treasure_chest"])').click()`); await g.settle(300); await g.ev(`[...document.querySelectorAll('.MuiTooltip-popper button')].find(b=>b.textContent==='View Marketplace').click()`); await g.settle(500);
            const market = await g.box('MainPanel_marketplaceModal');
            for (const y of [market.y + 12, market.y + 60]) { await still('marketplace', () => right(g, y)); await still('marketplace', () => left(g, y)); }
            assert.ok(await g.box('MainPanel_marketplaceModal')); await g.back(); await g.settle(400);
            await g.goto('opened'); await still('dialog', () => right(g)); await g.back(); await g.settle(200);
            await g.tap('.mwa-more'); await g.settle(500); await still('sheet', () => right(g, 60)); await g.back(); await g.until(`!document.querySelector('.mwa-veil')`);
            await g.ev(`__mwiApp.keyboard(true)`); await still('keyboard', () => right(g)); await g.ev(`__mwiApp.keyboard(false)`);
            await g.ev('__pulls=0'); await right(g); assert.equal(await key(g), 'combat'); // and now it is one
        }),
        on('a shaky tap stays a tap, and a swipe asks again when it ends', { page: 'milking' }, async (g) => {
            const box = await g.box('SkillAction_skillAction'), at = [box.x + box.w / 2, box.y + box.h / 2];
            await press(g, 'touchStart', at); await press(g, 'touchMove', [at[0] + 4, at[1] + 1]); await press(g, 'touchEnd'); await g.settle(400);
            assert.ok(await g.box('Modal_modal'), 'it opens the action'); await g.back(); await g.settle(500);
            // Another page came up under the finger, or a window
            await g.swipe([300, 400], [120, 405], { stay: true }); await g.goto('tasks'); await g.lift(); await g.settle(200); assert.equal(await key(g), 'tasks');
            await g.goto('milking'); await g.swipe([300, 400], [120, 405], { stay: true }); await g.ev(`__bench.say({type:'profile_shared',profile:__bench.profile('Benchy')})`); await g.settle(100); await g.lift(); await g.settle(200);
            assert.equal(await key(g), 'milking'); assert.ok(await g.box('SharableProfile_modal')); await g.back(); await g.settle(500);
            await left(g); assert.equal(await key(g), 'combat');
        }),
        on('what a skill brings flies from its tile to the bag, once a second at most', { page: 'milking' }, async (g) => {
            await g.ev('__bench.finish()'); await wait(300);
            const at = await g.ev(`(()=>{const m=(s)=>{const r=document.querySelector(s).getBoundingClientRect();return r.left+r.width/2-14};return [m('[class*="SkillAction_skillAction__"] svg:has([href$="#holy_cow"])'),m('#mwa-bar svg:has([href$="#loot"])')].map(n=>n.toFixed(1)+'px')})()`);
            assert.deepEqual((await moves(g, 'fly')).map((m) => m[1])[0], `translateX(${at[0]})`);
            await g.ev('__bench.finish()'); await wait(150); assert.equal(await g.ev(`__moves.some(([what])=>what==='fly')`), false);
            await wait(700); assert.equal(await g.ev(`!document.getElementById('mwa-fly')`), true); assert.equal((await moves(g, 'nod')).length, 1);
            await wait(300);
            // Five things at once are three icons
            await g.ev(`__bench.say({type:'action_completed',endCharacterAction:{actionHrid:'/actions/milking/holy_cow'},endCharacterItems:['egg','apple','peach','plum','cotton'].map(id=>({itemHrid:'/items/'+id,hash:'x::'+id,count:9}))})`);
            await wait(200); assert.equal(await g.ev(`document.querySelectorAll('#mwa-fly svg').length`), 3); await wait(900); await moves(g);
            await g.goto('inventory'); await g.ev('__bench.finish()'); await wait(300); assert.deepEqual(await moves(g, 'fly'), []); // not the page of the skill
            // A chest: from where the finger was
            await g.tap([200, 300]); await moves(g); await g.ev('__bench.opened()'); await wait(250);
            assert.equal((await moves(g, 'fly'))[0][1], 'translateX(186.0px)'); await wait(1100); await moves(g);
            // Put on and taken off again: nothing won
            await g.ev(`(()=>{const w=__bench.me.characterItems.find(i=>!/inventory$/.test(i.itemLocationHrid)&&i.count);__bench.say({type:'items_updated',endCharacterItems:[{...w,count:0},{...w,itemLocationHrid:'/item_locations/inventory',hash:w.hash+'#',count:1}]})})()`);
            await wait(300); assert.deepEqual(await moves(g, 'fly'), []);
        }),
        on('coins count up, but not to another character', { page: 'milking', scripts: ['milky-way-animated'] }, async (g) => {
            const purse = (n) => g.ev(`__bench.say({type:'items_updated',endCharacterItems:[{...__bench.me.characterItems.find(i=>/::\\/items\\/coin::0$/.test(i.hash)),count:${n}}]})`);
            await g.ev(`window.__seen=[];new MutationObserver(()=>{const t=document.querySelector('#mwa-top .purse').textContent;if(t!==__seen.at(-1))__seen.push(t)}).observe(document.querySelector('#mwa-top .purse'),{subtree:true,childList:true,characterData:true})`);
            const seen = async () => { await wait(800); return g.ev('__seen.splice(0)'); };
            await purse(1200); assert.deepEqual(await seen(), ['1,200']); // spent
            await purse(9000); const up = (await seen()).map((s) => +s.replace(',', ''));
            assert.ok(up.length > 5 && up.at(-1) === 9000 && up.every((n, i) => !i || n > up[i - 1] || n === 1200), up.join());
            await g.ev(`__bench.say({...__bench.me})`); const other = await seen(); assert.ok(other.length <= 1, other.join());
            // Milky Way Animated keeps its tray to itself
            await g.until(`!!document.querySelector('.mwan-stage')`); await moves(g);
            await g.ev('__bench.finish()'); await wait(300); assert.deepEqual(await moves(g, 'fly'), []);
        }),
        on('the "More" sheet follows the finger, scrolls, pins and goes with Back', { view: 'small', page: 'milking' }, async (g) => {
            const y = () => g.ev(`new DOMMatrix(getComputedStyle(document.getElementById('mwa-sheet')).transform).f`), isUp = `document.getElementById('mwa-sheet').style.transform==='none'`;
            await g.tap('.mwa-more'); await g.until(isUp);
            await g.swipe([180, 135], [180, 235], { stay: true }); const at = await y(); assert.ok(at > 70 && at < 110, String(at));
            await press(g, 'touchMove', [180, 160]); await wait(150); await g.lift(); await g.until(isUp); // held near the top, so it goes back up
            await g.swipe([180, 500], [180, 250]); await g.settle(300);
            const top = '#mwa-sheet .panel'; assert.ok(await g.ev(`document.querySelector('${top}').scrollTop`) > 100);
            await g.ev(`document.querySelector('${top}').scrollTop=60`); await g.swipe([180, 300], [180, 400]); await g.settle(500);
            assert.equal(await g.ev(isUp), true); assert.ok(await g.ev(`document.querySelector('${top}').scrollTop`) < 5); // first the list, then the sheet
            const pins = () => g.ev(`localStorage.getItem('mwi_app_pins')`);
            await g.hold('#mwa-sheet .grid button:nth-child(3)', 700); assert.match(await pins(), /tasks/); assert.equal(await g.ev(isUp), true);
            assert.equal(await g.ev(`document.querySelectorAll('#mwa-sheet .grid button')[2].className`), 'pinned');
            const before = await pins(); // a finger that pulls the sheet pins nothing
            await g.swipe([180, 250], [180, 300], { stay: true }); await wait(600); await press(g, 'touchMove', [180, 420]); await wait(20); await g.lift(); assert.equal(await pins(), before);
            await wait(700); if (!await none(g)) await g.back(); await g.until(`!document.querySelector('.mwa-veil')`);
            await g.swipe('.mwa-more', [320, 250]); await g.until(isUp); // pulled out of the bar
            assert.equal(await g.back(), true); await g.until(`!document.querySelector('.mwa-veil')`); assert.equal(await none(g), true); assert.equal(await g.back(), false);
            await g.tap('.mwa-more'); await g.until(isUp); await g.tap([180, 60]); await g.until(`!document.querySelector('.mwa-veil')`);
            await g.configure({ mobileView: false }); await g.configure({ mobileView: true }); await g.tap('.mwa-more'); await g.until(isUp);
        }),
        on('a press shows before the browser says so, and the mark slides', { page: 'milking', lang: 'zh', config: { theme: 'nebula' } }, async (g) => {
            const box = await g.box(pin(3)), at = [box.x + box.w / 2, box.y + 28];
            await press(g, 'touchStart', at); assert.equal(await g.ev(`document.querySelector('${pin(3)}').classList.contains('mwa-down')`), true);
            const x = () => g.ev(`document.getElementById('mwa-mark').getBoundingClientRect().x`), start = await x();
            const way = g.ev(`new Promise(r=>{const seen=[],end=performance.now()+500,f=()=>{seen.push(document.getElementById('mwa-mark').getBoundingClientRect().x);performance.now()<end?requestAnimationFrame(f):r(seen)};f()})`);
            await press(g, 'touchEnd'); const seen = await way;
            assert.equal(start, 0); assert.ok(seen.some((v) => v > 5 && v < 150)); assert.ok(Math.abs(seen.at(-1) - box.x) < 0.5);
            assert.equal(await g.ev(`document.querySelectorAll('.mwa-down').length`), 0);
        }),
        on('all of it goes with "remove animations", Classic View and the floating window', { page: 'milking' }, async (g) => {
            const health = () => g.ev('__mwiApp.health().motion.on');
            const link = (icon) => `[class*="NavigationBar_navigationLink__"] use[href$="#${icon}"]`; // Classic View has the game's sidebar instead of our bar
            const quiet = async (what, first = pin(1), second = pin(2)) => { await moves(g); assert.equal(await health(), false, what); assert.equal(await g.ev(`document.getElementById('mwa-mark')`), null, what); if (what === 'Classic View') await g.tap(second); else await g.ev(`document.querySelector('${second}').click()`); if (what !== 'float') { await g.tap(first); await left(g); } await g.ev('__bench.finish()'); await wait(300); assert.deepEqual(await moves(g), [], what); };
            await g.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await g.settle(300); await quiet('calm');
            await g.tap('.mwa-more'); assert.ok(await g.box('#mwa-sheet .panel')); await g.back(); assert.equal(await none(g), true);
            await g.send('Emulation.setEmulatedMedia', { features: [] }); await g.settle(300); assert.equal(await health(), true);
            await g.configure({ mobileView: false }); await quiet('Classic View', link('milking'), link('combat')); await g.configure({ mobileView: true }); assert.equal(await health(), true);
            const turns = async (on) => { for (let i = 0; i < 20 && (await health()) !== on; i++) await g.settle(100); }; // the page looks for the floating window once a second
            await g.ev('__mwiApp.floating(true)'); await turns(false); await g.settle(100); await quiet('float'); await g.ev('__mwiApp.floating(false)'); await turns(true); await g.settle(100); assert.equal(await health(), true);
            await g.goto('milking'); await left(g); assert.equal(await key(g), 'combat');
            for (const view of ['fold', 'tablet']) { await g.turn(view); await g.settle(300); assert.equal(await health(), false, view); }
        }),
    ]);
});
