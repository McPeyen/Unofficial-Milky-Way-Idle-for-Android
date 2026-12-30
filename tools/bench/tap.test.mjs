// The game marks what it sends right after a scripted click, without a real tap, as automated. Nothing of ours may cause that:
// not Back, not a swipe, not the floating window. And nothing may be sent that the player did not ask for.
//   node --test tools/bench/tap.test.mjs     about 30 seconds
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
const press = (key) => `[...document.querySelectorAll('[class*="NavigationBar_navigationLink__"]')].find(l=>[...l.querySelectorAll('use')].some(u=>(u.getAttribute('href')||'').endsWith('#${key}'))).click()`;
/** What the client sends while something happens, apart from its own sign of life */
async function during(g, what) {
    const from = await g.ev('__bench.sent.length');
    await what();
    await g.settle(500);
    return JSON.parse(await g.ev(`JSON.stringify(__bench.sent.slice(${from}).filter(m=>m.type!=='ping').map(m=>m.type+(m.isAuto?' (automated)':'')))`));
}

test('nothing is sent without a tap', { concurrency: true }, async (t) => {
    for (const view of ['phone', 'land']) {
        t.test(`Back closes everything in silence, ${view}`, async () => {
            const g = await open({ view });
            try {
                for (const page of ['item', 'dictionary', 'action', 'zone', 'room', 'avatar', 'header', 'profile', 'queue', 'chatmenu', 'opened', 'offline', 'more']) {
                    await g.goto(page);
                    assert.deepEqual(await during(g, async () => { for (let i = 0; i < 4 && await g.back(); i++) await g.settle(400); }), [], page);
                }
            } finally { await g.close(); }
        });
    }
    t.test('the floating window leaves pages alone that ask the server', async () => {
        const g = await open({ view: 'phone', action: 'combat' });
        try {
            await g.goto('combat');
            for (const key of ['leaderboard', 'guild', 'social', 'loot_tracker', 'loot', 'milking']) {
                await g.ev(press(key));
                await g.settle(500);
                assert.deepEqual(await during(g, async () => { await g.ev('__mwiApp.floating(true)'); await g.settle(900); await g.ev('__mwiApp.floating(false)'); }), [], key);
            }
        } finally { await g.close(); }
    });
    t.test('a swipe up on the chat button does not mark whispers as read', async () => {
        const g = await open({ view: 'phone', storage: { isChatCollapsed: 'collapsed' } });
        try {
            await g.settle(600);
            const box = await g.box('#mwa-bar .mwa-chat'), x = box.x + box.w / 2, y = box.y + box.h / 2;
            assert.deepEqual(await during(g, () => g.swipe([x, y], [x, y - 400], { ms: 200 })), []);
            assert.equal(await g.ev('__mwiApp.chat.isOpen'), true);
            assert.equal(await g.ev(`!!document.querySelector('[class*="GamePage_chatCollapsed__"]')`), false);
        } finally { await g.close(); }
    });
});
