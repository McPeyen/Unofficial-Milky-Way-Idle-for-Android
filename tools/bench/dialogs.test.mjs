// Menus and dialogs as sheets. node --test tools/bench/dialogs.test.mjs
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
const item = (icon) => async (g) => { await g.goto('inventory'); await g.ev(`${seen('Item_clickable')}.find(e=>e.querySelector('use[href$="#${icon}"]')).click()`); };
const listings = (button) => async (g) => { await g.goto('marketplace'); if (await g.ev(`!!${seen('button')}.find(b=>/View All Items/.test(b.textContent))`)) await press(g, 'button', 'View All Items'); await press(g, 'MarketplacePanel_marketItems Item_clickable'); await press(g, 'button', button); };
const at = (page, ...then) => async (g) => { await g.goto(page); for (const [sel, text] of then) { await press(g, sel, text); await g.settle(); } };

/** One of every kind that a player meets often */
const KINDS = {
    'item menu': item('large_treasure_chest'), 'ability choice': at('zones', ['AbilitySlot_abilitySlot Ability_ability']), 'consumable picker': at('zones', ['ConsumableSlot_itemSelectorContainer ItemSelector_itemContainer']),
    'item picker with a filter': at('enhancing', ['ItemSelector_itemContainer']), 'avatar menu': at('avatar'), queue: at('queue'), 'friend menu': at('social', ['SocialPanel_characterName span']),
    action: at('action'), zone: at('zone'), room: at('room'), dictionary: at('dictionary'), 'shop item': at('shop', ['ShopPanel_shopItem']), 'sell listing': listings('New Sell'), 'buy now': listings('^Buy'), 'chest opened': at('opened'), 'welcome back': at('offline'),
    profile: at('profile'), 'house buffs': at('house', ['button', 'View Buffs']), question: at('avatar', ['Header_avatarMenu button', 'Logout']), quest: at('header', ['Header_quest']), 'marketplace window': async (g) => { await item('large_treasure_chest')(g); await press(g, '.MuiTooltip-popper button', 'View Marketplace'); },
};
const BOX = '.MuiTooltip-popperInteractive>.MuiTooltip-tooltip,.MuiDialog-paper,[class*="_modalContainer__"]>[class*="_modal__"],[class*="_marketplaceModal__"],[class*="QuestModal_open__"]>[class*="QuestModal_questModal__"]';
const count = (g) => g.ev(`${seen(BOX)}.length`), gone = (g, left = 0) => g.until(`${seen(BOX)}.length===${left}&&(${left}||![...document.querySelectorAll('.mwa-veil')].some(v=>v.style.zIndex==='1069'))`, 1500);
/** The queue and the task are opened from the full header, which stays under them and goes with the next Back */
const below = async (g) => { if (!await g.ev(`!!document.querySelector('.mwa-veil')`)) return false; assert.equal(await g.back(), true); await g.until(`!document.querySelector('.mwa-veil')`, 2000); return true; };
const rest = (g) => g.until(`(b=>b&&!b.getAnimations().length)(${seen(BOX)}.at(-1))`, 2000);
const top = (g) => g.ev(`(()=>{const b=${seen(BOX)}.at(-1),r=b.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,end:innerHeight-r.bottom,room:r.height/innerHeight}})()`);
/** What is wrong with the sheet on top, as text. Nothing is right. */
const faults = (g) => g.ev(`(()=>{const b=${seen(BOX)}.at(-1),out=[],name=e=>(e.textContent.trim()||e.className).slice(0,30);
    for(const e of b.querySelectorAll('button,input:not([aria-hidden]),.MuiSelect-select,[class*="_closeButton__"]')){const r=e.getBoundingClientRect();if(r.width&&r.height&&(r.height<43.5||r.width<43.5)&&!e.closest('.MuiTabs-root'))out.push(name(e)+' is '+Math.round(r.width)+'x'+Math.round(r.height))}
    const walk=document.createTreeWalker(b,4);while(walk.nextNode()){const e=walk.currentNode.parentElement,s=parseFloat(getComputedStyle(e).fontSize);if(walk.currentNode.textContent.trim()&&e.getBoundingClientRect().height&&s<11)out.push('"'+name(e)+'" is '+s+'px')}
    for(const e of [b,...b.children])if(e.scrollWidth>e.clientWidth+1)out.push('sideways: '+e.className.slice(0,40)+' '+e.scrollWidth+'>'+e.clientWidth);
    const main=[...b.querySelectorAll('[class*="Button_success__"]')].pop();if(main&&!b.querySelector('table')){const r=main.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);if(!main.contains(hit))out.push('the main button is covered')}
    return out})()`);

const names = Object.keys(KINDS), FEW = ['item menu', 'item picker with a filter', 'queue', 'zone', 'sell listing', 'marketplace window', 'question'];
for (const [view, list] of [['phone', names.slice(0, 11)], ['phone', names.slice(11)], ['small', FEW]]) bench(`${view}: from ${list[0]} to ${list.at(-1)}, a sheet at the bottom`, { view, scripts: view === 'small' ? ['stand-in'] : [], page: 'milking' }, async (g) => {
    for (const kind of list) {
        await KINDS[kind](g); await rest(g).catch(() => { throw new Error(kind + ' did not open'); });
        const box = await top(g);
        assert.ok(box.x === 0 && box.w === g.width && Math.abs(box.end) < 1 && box.room <= 0.851, `${kind}: ${JSON.stringify(box)}`);
        assert.deepEqual(await faults(g), [], kind);
        if (view === 'small' && kind === 'item menu') assert.ok(await g.box('.stand-in-menu'), 'a row of a script');
        assert.equal(await g.back(), true, kind); await gone(g).catch(() => { throw new Error('Back does not close: ' + kind); });
        assert.equal(await below(g), ['queue', 'quest'].includes(kind), kind);
    }
    assert.deepEqual(await g.ev(`[...new Set(__bench.sent.map(m=>m.type))].filter(t=>/action|logout|buy|sell|post|equip|quest/.test(t))`), []);
});

bench('on its side the same is a panel in the middle', { view: 'land', page: 'milking' }, async (g) => {
    for (const kind of ['item menu', 'action', 'sell listing', 'question', 'quest', 'marketplace window', 'profile']) {
        await KINDS[kind](g); await rest(g);
        const box = await top(g);
        assert.ok(box.w <= 480 && Math.abs(box.x + box.w / 2 - g.width / 2) < 1 && Math.abs(box.end) < 1 && box.room <= 0.921, `${kind}: ${JSON.stringify(box)}`);
        assert.deepEqual(await faults(g), [], kind);
        assert.equal(await g.back(), true); await gone(g); await below(g);
    }
});

bench('the finger: down closes, a little way does not, and lists scroll', { view: 'phone', page: 'milking' }, async (g) => {
    for (const kind of ['action', 'item menu', 'question', 'quest']) {
        await KINDS[kind](g); await rest(g);
        const box = await top(g), grip = [g.width / 2, box.y + 10];
        await g.swipe(grip, [g.width / 2, box.y + 70], { ms: 260, stay: true });
        const pulled = await top(g); assert.ok(Math.abs(pulled.y - box.y - 52) < 14, `${kind} follows: ${pulled.y - box.y}`);
        await new Promise((r) => setTimeout(r, 150)); await g.lift(); await rest(g);
        assert.equal((await top(g)).y, box.y, kind + ' springs back');
        await g.swipe(grip, [g.width / 2, g.height - 20], { ms: 200 }); await gone(g).catch(() => { throw new Error('A pull does not close: ' + kind); });
        assert.equal(await below(g), kind === 'quest', kind);
    }
    // The question counted as no
    assert.equal(await g.ev('location.pathname'), '/game');
    // A list that has been scrolled goes back to its start first
    await KINDS['house buffs'](g); await rest(g);
    await g.ev(`${seen('Modal_modalContent')}[0].insertAdjacentHTML('beforeend','<div style="height:900px;flex:none">long</div>')`);
    const box = await top(g), list = `${seen('Modal_modalContent')}[0]`;
    await g.swipe([200, box.y + 400], [200, box.y + 150]); await g.settle(300);
    const far = await g.ev(`${list}.scrollTop`); assert.ok(far > 100, 'scrolls up: ' + far);
    await g.swipe([200, box.y + 150], [200, box.y + 260]); await g.settle(300);
    assert.ok(await count(g) === 1 && await g.ev(`${list}.scrollTop`) < far, 'scrolls down');
    await g.back(); await gone(g);
    // The handle of a queued action moves the action, not the sheet
    await KINDS.queue(g); await rest(g);
    const handle = await g.box('QueuedActions_dragHandle'), before = await top(g);
    await g.swipe([handle.x + 10, handle.y + 20], [handle.x + 10, handle.y + 90], { stay: true });
    assert.equal((await top(g)).y, before.y); await g.lift(); await g.back(); await gone(g); await below(g);
});

bench('beside it, the cross, and what lies on top of what', { view: 'phone', page: 'milking' }, async (g) => {
    for (const kind of ['item menu', 'action', 'question']) { await KINDS[kind](g); await rest(g); const page = await g.ev('document.title'); await g.tap([g.width / 2, 120]); await gone(g).catch(async () => { throw new Error(`A tap beside it does not close: ${kind}`); }); assert.equal(await g.ev('document.title'), page); }
    await KINDS.action(g); await rest(g); await g.tap('[class^="Modal_closeButton__"]'); await gone(g);
    // A script that presses the cross finds the window gone at once
    await KINDS.action(g); await rest(g); await g.ev(`document.querySelector('[class^="Modal_closeButton__"]').click()`); assert.equal(await count(g), 0);
    // A window in a window: one at a time
    await KINDS['marketplace window'](g); await rest(g); await press(g, 'MainPanel_marketplaceModal button', '^Buy'); await g.until(`${seen(BOX)}.length===2`); await rest(g);
    assert.equal(await g.back(), true); await gone(g, 1); assert.ok(await g.box('MainPanel_marketplaceModal'));
    assert.equal(await g.back(), true); await gone(g);
    // A drop-down opens above the sheet, and goes first
    await KINDS.zone(g); await rest(g); await g.tap('SkillActionDetail_loadoutDropdown .MuiSelect-select'); await g.settle(400);
    const onTop = await g.ev(`${seen('.MuiMenuItem-root')}.every(e=>{const r=e.getBoundingClientRect();return r.height>=44&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})`);
    assert.ok(onTop && await g.box('.MuiMenuItem-root'));
    assert.equal(await g.back(), true); await g.until(`!${seen('.MuiMenuItem-root')}.length`); assert.equal(await count(g), 1);
});

bench('nothing jumps when a menu opens, and none of it stays', { view: 'phone', page: 'inventory' }, async (g) => {
    const boxes = await g.ev(`new Promise(done=>{const out=[];${seen('Item_clickable')}[7].click();let n=0;const step=()=>{const t=document.querySelector('.MuiTooltip-tooltip');if(t){const p=t.parentElement;out.push([p.offsetLeft,p.offsetTop,t.offsetWidth,t.offsetHeight,getComputedStyle(p).transform,document.querySelectorAll('.mwa-veil').length].join())}if(++n<30)requestAnimationFrame(step);else done(out)};requestAnimationFrame(step)})`);
    assert.ok(boxes.length > 20 && new Set(boxes).size === 1, [...new Set(boxes)].join(' | '));
    await press(g, '.MuiTooltip-popper button', 'Dictionary'); await g.settle(400);
    assert.equal(await count(g), 1); assert.equal(await g.ev(`document.querySelectorAll('.mwa-veil').length`), 0, 'the choice takes the veil along');
    await g.back(); await gone(g);
});

for (const view of ['phone', 'small', 'land']) bench(`${view}: with the keyboard the field and the main button stay in view`, { view, page: 'milking' }, async (g) => {
    for (const kind of view === 'small' ? ['item picker with a filter', 'sell listing'] : ['sell listing', 'action']) {
        await KINDS[kind](g); await rest(g);
        await g.ev(`[...${seen(BOX)}.at(-1).querySelectorAll('input:not([aria-hidden])')].pop().focus()`); await g.keyboard(true);
        const now = await g.ev(`(()=>{const b=${seen(BOX)}.at(-1),open=e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},main=[...b.querySelectorAll('[class*="Button_success__"]')].pop();return{field:open(document.activeElement),main:!main||open(main),end:innerHeight-b.getBoundingClientRect().bottom,top:b.getBoundingClientRect().top}})()`);
        assert.ok(now.field && now.main && Math.abs(now.end) < 1 && now.top >= 0, `${kind}: ${JSON.stringify(now)}`);
        await g.ev('document.activeElement.blur()'); await g.keyboard(false); await g.back(); await gone(g);
    }
});

bench('plain information is a small card, never under the finger', { view: 'phone', page: 'inventory' }, async (g) => {
    const NOTE = '.MuiTooltip-popper:not(.MuiTooltip-popperInteractive) .MuiTooltip-tooltip';
    const hold = async (sel) => { const b = await g.box(sel), p = [b.x + b.w / 2, b.y + b.h / 2]; await g.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p[0], y: p[1] }] }); await g.until(`!!document.querySelector('${NOTE}')`, 2000); await g.settle(200); const note = await g.box(NOTE); assert.equal(await g.ev(`document.querySelectorAll('.mwa-veil').length`), 0); await g.lift(); await g.back(); await g.until(`!document.querySelector('${NOTE}')`, 4000); /* the bench also clicks after a long press, a phone does not */ return [note, p]; };
    const bar = await g.box('#mwa-bar'), [high] = await hold('Inventory_items Item_clickable');
    assert.ok(Math.abs(bar.y - high.y - high.h - 8) < 1 && high.x >= 8 && high.w <= g.width - 16, JSON.stringify(high));
    await g.goto('zones');
    const [low, finger] = await hold('Ability_ability');
    assert.ok(low.y >= 0 && low.y + low.h <= finger[1] - 24, JSON.stringify([low, finger]));
});

const KIND = ['action', 'item menu'], parts = async (g) => { const out = []; for (const kind of KIND) { await KINDS[kind](g); await g.settle(350); out.push(await top(g)); await g.back(); await gone(g); } return out; };
bench('the switch gives the game its own back, also while a menu is open', { view: 'phone', page: 'milking' }, async (g) => {
    const sheets = await parts(g);
    await KINDS['item menu'](g); await rest(g); await g.configure({ mobileView: false });
    assert.equal(await g.ev(`document.querySelectorAll('.mwa-veil').length+(document.documentElement.classList.contains('mwa-f-dialogs')?1:0)`), 0);
    assert.ok((await top(g)).w < 250); await g.back(); await gone(g);
    const plain = await parts(g); assert.ok(plain.every((b) => b.w < 300 && b.end > 50), JSON.stringify(plain));
    await g.configure({ mobileView: true }); assert.deepEqual(await parts(g), sheets);
});

bench('wide screens stay as they are', { view: 'fold', page: 'milking' }, async (g) => {
    for (const view of ['fold', 'tablet']) {
        await g.turn(view); await g.configure({ mobileView: true }); const now = await parts(g);
        await g.configure({ mobileView: false }); assert.deepEqual(now, await parts(g), view);
    }
});

test('menus and dialogs as sheets', { concurrency: 3 }, (t) => Promise.all(all.map(([name, run]) => t.test(name, run))));
