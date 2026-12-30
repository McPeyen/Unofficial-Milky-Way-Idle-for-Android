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

test('says nothing the app knows already, and the page with all characters gives the whole list', async () => {
    const list = [{ id: ME + 1, name: 'Gone' }, { id: ME, name: 'Benchy', look: LOOK }];
    const g = await open({ view: 'phone', config: { characters: { origin: GAME, list } } });
    try {
        await g.settle(5000);
        assert.deepEqual(said(g), []);
        // The game goes there without loading a new page. It asks for the list, and shows no slots until it is there.
        await g.ev(`history.pushState({},'','/characterSelect');dispatchEvent(new PopStateEvent('popstate',{state:{}}))`);
        await g.until(`!!document.querySelector('[class*="CharacterSelectPage_slot__"]')`); await g.settle(500);
        assert.deepEqual(said(g), [{ type: 'characters', list: [{ id: ME, name: 'Benchy' }] }]);
        assert.deepEqual(g.ours, []);
    } finally { await g.close(); }
});
