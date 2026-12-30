// What the app learns about the player's characters, from the real client. node --test tools/bench/characters.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';
import { GAME } from './files.mjs';
import { ME } from './world.mjs';

after(shutdown);
const said = (g) => g.native.filter((m) => m.type === 'character' || m.type === 'characters');
const LOOK = 'avatars_sprite#red_person_1~ avatar_outfits_sprite#mage_1~';

test('playing tells who it is, and later sends the picture from the header', async () => {
    const g = await open({ view: 'phone' });
    try {
        assert.deepEqual(said(g), [{ type: 'character', id: ME, name: 'Benchy' }]);
        for (const end = Date.now() + 12000; Date.now() < end && said(g).length < 2;) await g.settle(200);
        const { png, ...rest } = said(g)[1];
        assert.deepEqual(rest, { type: 'character', id: ME, name: 'Benchy', look: LOOK });
        assert.ok(png.length > 4000 && png.length < 200000, String(png.length)); // as much as Characters.kt takes
        // Something in the middle, nothing in the corners
        const dots = await g.ev(`(async()=>{const i=new Image();i.src='data:image/png;base64,${png}';await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);return[i.width,i.height,...[[96,96],[2,2],[189,2]].map(([a,b])=>x.getImageData(a,b,1,1).data[3])]})()`);
        assert.deepEqual(dots, [192, 192, 255, 0, 0]);
        await g.goto('milking'); await g.settle(4500);
        assert.equal(said(g).length, 2, 'once');
        assert.deepEqual(g.ours, []); assert.deepEqual(g.errors, []);
    } finally { await g.close(); }
});

test('sends no portrait the app has already, and the page with all characters gives the whole list', async () => {
    const list = [{ id: ME + 1, name: 'Gone' }, { id: ME, name: 'Benchy', look: LOOK }];
    const g = await open({ view: 'phone', config: { characters: { origin: GAME, list } } });
    try {
        await g.settle(5000);
        assert.deepEqual(said(g), [{ type: 'character', id: ME, name: 'Benchy' }]);
        // The game goes there without loading a new page. It asks for the list, and shows no slots until it is there.
        await g.ev(`history.pushState({},'','/characterSelect');dispatchEvent(new PopStateEvent('popstate',{state:{}}))`);
        await g.until(`!!document.querySelector('[class*="CharacterSelectPage_slot__"]')`); await g.settle(500);
        assert.deepEqual(said(g).slice(1), [{ type: 'characters', list: [{ id: ME, name: 'Benchy' }] }]);
        assert.deepEqual(g.ours, []);
    } finally { await g.close(); }
});

const where = (g) => g.ev('location.pathname'), slots = (g) => g.ev(`document.querySelectorAll('[class*="CharacterSelectPage_slot__"]').length`);
for (const mobileView of [true, false]) test(`Back goes to the characters once nothing is open, ${mobileView ? 'Mobile' : 'Classic'} View`, async () => {
    const g = await open({ view: 'phone', page: 'inventory', config: { mobileView, backToCharacters: true } });
    try {
        await g.ev('void(window.__mark=1)');
        const sent = await g.ev('__bench.sent.length');
        await g.goto('item'); assert.equal(await g.back(), true); await g.settle(400);
        assert.equal(await where(g), '/game', 'only the menu closed'); assert.equal(await g.box('Item_actionMenu'), null);
        // Two quick presses. The second must not leave the app while the page is still loading.
        assert.deepEqual(await g.ev('[__mwiApp.back(),__mwiApp.back()]'), [true, true]);
        await g.settle(100); assert.equal(await where(g), '/characterSelect'); assert.equal(await g.ev('__mwiApp.back()'), true);
        await g.until(`!!document.querySelector('[class*="CharacterSelectPage_slot__"]')`);
        assert.equal(await g.ev('window.__mark'), 1, 'without loading a page');
        assert.equal(await slots(g), 4); await g.settle(1000);
        assert.equal(await g.back(), false, 'the next one leaves the app');
        assert.deepEqual(said(g).slice(-1), [{ type: 'characters', list: [{ id: ME, name: 'Benchy' }] }]);
        assert.equal(await g.ev('__bench.sockets.size'), 0, 'as when the game itself goes there');
        assert.equal((await g.ev('__bench.sent')).slice(sent).filter((m) => m.type !== 'ping').length, 0, 'and nothing was sent but a ping of the game');
        // And on into the game again
        await g.tap('CharacterSelectPage_slot'); await g.until(`!!document.querySelector('[class*="NavigationBar_navigationLink__"]')`); await g.settle(800);
        assert.equal(await where(g), '/game');
        await g.configure({ backToCharacters: false }); assert.equal(await g.back(), false); assert.equal(await where(g), '/game', 'switched off, as before');
        assert.deepEqual(g.ours, []); assert.deepEqual(g.errors, []);
    } finally { await g.close(); }
});

test('Back while the game connects goes nowhere, or its connection would open over there', async () => {
    const g = await open({ view: 'phone', page: 'inventory', config: { backToCharacters: true } });
    try {
        await g.ev('void [...__bench.sockets].forEach((s)=>s.close())');
        const answers = [];
        for (let i = 0; i < 60 && !(i > 5 && await g.ev('__bench.sockets.size')); i++) { answers.push(await g.ev('__mwiApp.back()')); await g.settle(60); }
        assert.ok(answers.length > 6 && !answers.includes(true), answers.join());
        assert.equal(await where(g), '/game');
        await g.until(`__bench.sockets.size===1&&!!document.querySelector('[class*="NavigationBar_navigationLink__"]')&&!document.querySelector('[class*="GamePage_connectionMessage__"]')`, 9000);
        assert.deepEqual(g.ours, []);
    } finally { await g.close(); }
});

test('Back on a side page is left to the app, and the App tab closes first', async () => {
    const g = await open({ view: 'phone', page: 'milking', config: { backToCharacters: true } });
    try {
        await g.ev('__mwiApp.openSettings()'); await g.settle(400); assert.ok(await g.box('#mwa-settings'));
        assert.equal(await g.back(), true); await g.settle(400); assert.equal(await g.box('#mwa-settings'), null); assert.equal(await where(g), '/game');
        await g.ev(`history.pushState({},'','/rules');dispatchEvent(new PopStateEvent('popstate',{state:{}}))`); await g.settle(500);
        assert.equal(await g.back(), false); assert.equal(await where(g), '/rules');
    } finally { await g.close(); }
});
