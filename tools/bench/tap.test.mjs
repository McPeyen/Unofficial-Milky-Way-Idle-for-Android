// The game marks what it sends right after a scripted click, without a real tap, as automated. Nothing of ours may cause that:
// not Back, not a swipe, not the floating window. And nothing may be sent that the player did not ask for.
//   node --test tools/bench/tap.test.mjs     about a minute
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

const seen = (sel) => `[...document.querySelectorAll('${sel}')].find(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&getComputedStyle(e).visibility!=='hidden'})`;
const REPORT = seen('[class*="Chat_chat__"] [class*="Modal_modal__"]'), WHISPERS = `[...document.querySelectorAll('[class*="GamePage_chatPanel__"] [role="tab"]')].at(-1)`, UNREAD = `!!${WHISPERS}.querySelector('.MuiBadge-badge:not(.MuiBadge-invisible)')`;
/** The chat with its whispers in front, and over it the window that reports one of them */
async function report(g) {
    if (!await g.ev('__mwiApp.chat.isOpen')) { await g.tap('.mwa-chat'); await g.settle(500); }
    await g.ev(`${WHISPERS}.scrollIntoView()`); await g.tap(await g.ev(`(()=>{const r=${WHISPERS}.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()`));
    await g.tap('ChatMessage_chatMessage [class*="ChatMessage_name__"] span'); await g.settle(400);
    await g.ev(`[...document.querySelectorAll('.MuiTooltip-popper button')].find(b=>b.textContent==='Report').click()`);
    await g.until(`!!${REPORT}&&!${REPORT}.getAnimations().length`, 3000);
}

test('nothing is sent without a tap', { concurrency: true }, async (t) => {
    for (const mobileView of [true, false]) for (const view of ['phone', 'land']) {
        t.test(`Back closes everything in silence, ${mobileView ? 'Mobile' : 'Classic'} View, ${view}`, async () => {
            const g = await open({ view, config: { mobileView } });
            try {
                for (const page of ['item', 'dictionary', 'action', 'zone', 'room', 'avatar', 'header', 'profile', 'queue', 'chatmenu', 'opened', 'offline', ...(mobileView ? ['more'] : [])]) {
                    await g.goto(page);
                    assert.deepEqual(await during(g, async () => { for (let i = 0; i < 4 && await g.back(); i++) await g.settle(400); }), [], page);
                }
            } finally { await g.close(); }
        });
    }
    for (const mobileView of [true, false]) t.test(`the floating window leaves pages alone that ask the server, ${mobileView ? 'Mobile' : 'Classic'} View`, async () => {
        const g = await open({ view: 'phone', action: 'combat', config: { mobileView } });
        try {
            await g.goto('combat');
            for (const key of ['leaderboard', 'guild', 'social', 'loot_tracker', 'loot', 'milking']) {
                await g.ev(press(key));
                await g.settle(500);
                assert.deepEqual(await during(g, async () => { await g.ev('__mwiApp.floating(true)'); await g.settle(900); await g.ev('__mwiApp.floating(false)'); }), [], key);
            }
        } finally { await g.close(); }
    });
    t.test('Find Party stays where it is when the fight floats, the zones make room for it and come back', async () => {
        const g = await open({ view: 'phone', action: 'combat', page: 'combat' });
        try {
            const tab = () => g.ev(`document.querySelector('[class*="CombatPanel_tabsComponentContainer__"] [aria-selected="true"]').textContent`);
            const pick = (n) => g.ev(`document.querySelectorAll('[class*="CombatPanel_tabsComponentContainer__"] [role="tab"]')[${n}].click()`);
            const float = () => during(g, async () => { await g.ev('__mwiApp.floating(true)'); await g.settle(900); });
            await pick(1); await g.say({ type: 'party_list_updated', actionHrid: '/actions/combat/gobo_planet', difficultyTier: 0, partyInfoList: [], linkedPartyInfo: null }); await g.settle(300);
            const party = await tab();
            assert.deepEqual(await float(), []); assert.equal(await tab(), party); assert.ok(await g.box('#mwa-watch'), 'the card instead');
            assert.deepEqual(await during(g, () => g.ev('__mwiApp.floating(false)')), []); assert.equal(await tab(), party);
            // This is what coming back to it would have done
            assert.deepEqual(await during(g, async () => { await pick(0); await pick(1); }), ['view_party_list (automated)']);
            await pick(0); const zones = await tab(); await g.settle(300);
            assert.deepEqual(await float(), []); assert.match(await tab(), /\d/); assert.equal(await g.box('#mwa-watch'), null);
            assert.deepEqual(await during(g, () => g.ev('__mwiApp.floating(false)')), []); assert.equal(await tab(), zones);
        } finally { await g.close(); }
    });
    t.test('a whisper that comes in over the window of a report stays unread until the player closes it', async () => {
        const g = await open({ view: 'phone' });
        try {
            // Nothing unread: Back and a pull close it as they do elsewhere
            await report(g); assert.equal(await g.ev(UNREAD), false);
            assert.deepEqual(await during(g, () => g.back()), []); assert.equal(await g.ev(`!!${REPORT}`), false);
            const pull = async () => { const y = await g.ev(`${REPORT}.getBoundingClientRect().y`); await g.swipe([196, y + 10], [196, 770], { ms: 140 }); await g.settle(400); };
            await report(g); assert.deepEqual(await during(g, pull), []); assert.equal(await g.ev(`!!${REPORT}`), false);
            // One comes in while it is up, and while it is on its way out
            await report(g);
            assert.deepEqual(await during(g, async () => { await g.ev(`__mwiApp.back();__bench.chat('whisper','psst')`); await g.settle(500); }), []);
            assert.equal(await g.ev(UNREAD), true); assert.equal(await g.ev(`${REPORT}.getBoundingClientRect().bottom>700`), true, 'it comes back');
            assert.deepEqual(await during(g, async () => { assert.equal(await g.back(), true); assert.equal(await g.back(), true); await pull(); }), []);
            assert.ok(await g.ev(`!!${REPORT}&&__mwiApp.chat.isOpen&&${UNREAD}`), 'all of it is still there');
            assert.deepEqual(await during(g, () => g.tap('[class*="Chat_chat__"] [class^="Modal_closeButton__"]')), ['update_character_setting'], 'the tap of the player');
            assert.equal(await g.ev(`!!${REPORT}`), false);
        } finally { await g.close(); }
    });
    t.test('a tap somewhere else does not open a page that asks the server, a tap on it does', async () => {
        const g = await open({ view: 'phone', page: 'milking', storage: { mwi_app_pins: '["social","combat","loot"]' } });
        try {
            const elsewhere = (what) => during(g, async () => { await g.ev(`document.addEventListener('click',()=>{${what}},{once:true})`); await g.tap([200, 150]); });
            assert.deepEqual(await elsewhere(`document.querySelector('#mwa-bar button').click()`), []);
            await g.tap('.mwa-more'); await g.settle(500);
            assert.deepEqual(await elsewhere(`document.querySelector('#mwa-sheet use[href$="#guild"]').closest('button').click()`), []);
            await g.back(); await g.settle(400);
            assert.deepEqual(await during(g, () => g.tap('#mwa-bar button')), ['get_social_info']);
        } finally { await g.close(); }
    });
    t.test('a view changes in silence with unread whispers in front, also when a script has taken the mark off the tabs', async () => {
        for (const from of [true, false]) {
            const g = await open({ view: 'phone', page: 'milking', config: { mobileView: from }, storage: from ? { isChatCollapsed: 'collapsed' } : {} });
            try {
                await g.ev(`__mwiApp.chat.open()`); await g.settle(500); await g.ev(`${WHISPERS}.click()`); await g.settle(300);
                await g.ev(`__bench.chat('whisper','psst')`); await g.settle(300); assert.equal(await g.ev(UNREAD), true);
                for (const strip of [false, true]) {
                    if (strip) await g.ev(`document.querySelectorAll('[role="tab"]').forEach(t=>{t.setAttribute('aria-selected','false');t.classList.remove('Mui-selected')})`);
                    assert.deepEqual(await during(g, async () => { for (const mobileView of [!from, from, !from, from]) { await g.configure({ mobileView }); await g.settle(500); } }), [], `from ${from ? 'Mobile' : 'Classic'} View, ${strip ? 'no tab marked' : 'as the game marks it'}`);
                }
                assert.equal(await g.ev(UNREAD), true);
            } finally { await g.close(); }
        }
    });
    t.test('the App tab opens from any quiet page and Back leads there again, all in silence', async () => {
        const g = await open({ view: 'phone' });
        try {
            for (const key of ['milking', 'enhancing', 'combat', 'loot', 'tasks', 'labyrinth', 'shop', 'cowbell_store', 'house', 'achievements', 'settings']) {
                await g.ev(press(key)); await g.settle(400);
                assert.deepEqual(await during(g, async () => { await g.ev('__mwiApp.openSettings()'); await g.settle(400); assert.ok(await g.box('#mwa-settings'), key); assert.equal(await g.back(), true); assert.equal(await g.box('#mwa-settings'), null); }), [], key);
            }
        } finally { await g.close(); }
    });
    t.test('the card with the two views and changing between them ask the server for nothing', async () => {
        const g = await open({ view: 'phone', page: 'milking', config: { mobileView: false, viewOffered: false }, storage: { isChatCollapsed: 'collapsed' } });
        try {
            await g.ev(`__bench.chat('whisper','psst')`);
            assert.deepEqual(await during(g, async () => {
                await g.ev('__mwiApp.offerView()'); await g.until(`!!document.getElementById('mwa-view')`, 4000); await g.settle(500);
                await g.tap('#mwa-view button:last-child'); await g.configure({ mobileView: true }); await g.settle(500);
                await g.configure({ mobileView: false }); await g.settle(500);
            }), []);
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
