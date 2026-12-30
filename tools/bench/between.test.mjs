// When something comes in between: a second finger, the system, another dialog, a tap on what is just closing.
// node --test tools/bench/between.test.mjs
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
const MENU = '.MuiTooltip-popperInteractive', BOX = `${MENU}>.MuiTooltip-tooltip,.MuiDialog-paper,[class*="_modalContainer__"]>[class*="_modal__"],[class*="_marketplaceModal__"]`;
const KINDS = {
    'item menu': async (g) => { await g.goto('inventory'); await g.ev(`${seen('Item_clickable')}.find(e=>e.querySelector('use[href$="#large_treasure_chest"]')).click()`); }, action: (g) => g.goto('action'),
    question: async (g) => { await g.goto('avatar'); await press(g, 'Header_avatarMenu button', 'Logout'); }, 'marketplace window': async (g) => { await KINDS['item menu'](g); await press(g, `${MENU} button`, 'View Marketplace'); },
};
const count = (g) => g.ev(`${seen(BOX)}.length`), gone = (g, left = 0) => g.until(`${seen(BOX)}.length===${left}`, 1500);
const rest = (g) => g.until(`(b=>b&&!b.getAnimations().length)(${seen(BOX)}.at(-1))`, 2000);
const top = (g) => g.ev(`(()=>{const b=${seen(BOX)}.at(-1),r=b.getBoundingClientRect();return{y:r.y,h:r.height,end:innerHeight-r.bottom}})()`);
const touch = (g, type, ...points) => g.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
const styled = (g) => g.ev(`(()=>{const b=${seen(BOX)}.at(-1),v=document.querySelector('.mwa-veil');return[b.style.transform,b.style.transition,v?v.style.opacity:'.62'].join()})()`);
bench('a second finger, the system and the keyboard cut a pull short, and it leaves nothing behind', { view: 'phone', page: 'milking' }, async (g) => {
    for (const kind of ['item menu', 'action']) {
        await KINDS[kind](g); await rest(g);
        const box = await top(g), clean = await styled(g), x = g.width / 2, half = [x, box.y + box.h * 0.6];
        for (const [what, cut] of [
            ['a second finger', async () => { await touch(g, 'touchStart', half, [60, half[1]]); await touch(g, 'touchEnd'); }],
            ['the system', () => touch(g, 'touchCancel')],
            ['the keyboard', async () => { await g.keyboard(true); await g.keyboard(false); await g.lift(); }],
        ]) {
            await g.swipe([x, box.y + 10], half, { stay: true }); assert.ok((await top(g)).y > box.y + 40, `${kind} follows`);
            await cut(); await g.settle(300);
            assert.equal((await top(g)).y, box.y, `${kind}: ${what}`); assert.equal(await styled(g), clean, `${kind}: ${what}`);
        }
        assert.equal(await g.back(), true); await gone(g);
    }
});

bench('a dialog on its way out: one Back is one dialog, and what takes its place stays', { view: 'phone', page: 'milking' }, async (g) => {
    await KINDS['marketplace window'](g); await rest(g); await press(g, 'MainPanel_marketplaceModal button', '^Buy'); await g.until(`${seen(BOX)}.length===2`); await rest(g);
    assert.deepEqual(await g.ev('[__mwiApp.back(),__mwiApp.back()]'), [true, true]); await gone(g, 1); await g.settle(500);
    assert.equal(await count(g), 1); await g.back(); await gone(g);
    // The game asks something else in the same place before the first question is gone
    await KINDS.question(g); await rest(g);
    await g.ev(`__mwiApp.back();document.getElementById('dialog-modal-message').firstChild.data='Delete everything?'`); await g.settle(500);
    assert.equal(await count(g), 1); assert.ok(Math.abs((await top(g)).end) < 1, 'it is back in its place');
    await g.back(); await gone(g);
    // The switch in the middle of it: the window stays, as the game has it
    await KINDS.action(g); await rest(g); await g.ev(`__mwiApp.back();__mwiApp.configure({mobileView: false})`); await g.settle(500);
    assert.equal(await count(g), 1); assert.equal(await g.ev(`${seen(BOX)}.at(-1).getAnimations().length`), 0);
    assert.equal(await g.back(), true); await gone(g); await g.configure({ mobileView: true });
});

bench('"More" catches taps until it is as good as gone, and takes the focus along and back', { view: 'phone', page: 'milking' }, async (g) => {
    const isUp = `document.getElementById('mwa-sheet').style.transform==='none'`, isGone = `!document.querySelector('.mwa-veil')`;
    await g.ev(`window.__hits=0;document.getElementById('root').addEventListener('click',()=>__hits++,true)`);
    await g.tap('.mwa-more'); await g.until(isUp);
    assert.deepEqual(await g.ev(`(e=>[!!e.closest('#mwa-sheet .grid'),e.matches(':focus-visible')])(document.activeElement)`), [true, false]);
    // A slow page, so that the tap comes in time on any machine
    await g.ev('window.__raf=requestAnimationFrame;window.requestAnimationFrame=(f)=>setTimeout(()=>f(performance.now()),150);__mwiApp.back()'); await touch(g, 'touchStart', [196, 100]); await touch(g, 'touchEnd');
    assert.ok(await g.ev(`!!document.querySelector('.mwa-veil')`)); await g.until(isGone); await g.ev('window.requestAnimationFrame=__raf');
    assert.equal(await g.ev('__hits'), 0); assert.ok(await g.ev(`document.activeElement.matches('.mwa-more')`));
    await g.tap([196, 100]); assert.equal(await g.ev('__hits'), 1); while (await g.back()) await g.settle(300);
    // The system takes the finger away: open stays open, closed stays closed
    await g.tap('.mwa-more'); await g.until(isUp); const y = (await g.box('#mwa-sheet')).y;
    await g.swipe([196, y + 10], [196, 760], { stay: true }); await touch(g, 'touchCancel'); await g.settle(500); assert.equal(await g.ev(isUp), true);
    await g.back(); await g.until(isGone);
    await g.swipe('.mwa-more', [320, 150], { stay: true }); await touch(g, 'touchCancel'); await g.until(isGone);
    // A field the player went to in the meantime keeps the focus
    await g.tap('.mwa-more'); await g.until(isUp); await g.ev(`document.body.insertAdjacentHTML('beforeend','<input id="try">');__mwiApp.back();document.getElementById('try').focus()`); await g.until(isGone);
    assert.equal(await g.ev('document.activeElement.id'), 'try');
});

bench('the small window is only offered while nothing lies over the game', { view: 'phone', page: 'milking', config: { floating: true } }, async (g) => {
    const ok = () => g.native.filter((m) => m.type === 'watch').at(-1).ok, soon = async (want, what) => { for (let i = 0; i < 25 && ok() !== want; i++) await g.settle(60); assert.equal(ok(), want, what); };
    await soon(true, 'milking');
    for (const page of ['item', 'action', 'room', 'profile', 'opened', 'more']) {
        await g.goto(page); await soon(false, page);
        while (await g.back()) await g.settle(400);
        await soon(true, 'after ' + page);
    }
    await g.goto('avatar'); await soon(false, 'the menu'); await press(g, `${MENU} button`, 'Logout'); await rest(g); await g.settle(300); assert.equal(ok(), false, 'a question');
    await g.back(); await soon(true, 'after the question');
});

test('something comes in between', { concurrency: 3 }, (t) => Promise.all(all.map(([name, run]) => t.test(name, run))));
