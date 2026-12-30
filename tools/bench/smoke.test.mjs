// node --test tools/bench/smoke.test.mjs
import net from 'node:net';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { open, pages, shutdown } from './bench.mjs';
import { hasRoboto, isPublic, missingDefaults } from './files.mjs';
import { ME } from './world.mjs';

after(shutdown);
const texts = (list) => list.map((e) => `${e.from}: ${e.text}`);

describe('the bench', { concurrency: 3 }, () => {
    for (const mobileView of [true, false]) for (const view of ['phone', 'land']) test(`every page opens in ${mobileView ? 'Mobile' : 'Classic'} View, ${view}`, async () => {
        const g = await open({ view, config: { mobileView } });
        try {
            for (const page of pages) {
                if (page === 'more' && !await g.box('#mwa-bar')) continue;
                await g.goto(page);
                assert.deepEqual(texts(g.errors), [], page);
            }
        } finally { await g.close(); }
    });

    test('nothing gets out', async () => {
        assert.ok(!isPublic('/v1/users/me') && !isPublic('/static/../v1/users/me') && !isPublic('/game_data/marketplace.json'));
        const g = await open();
        let arrived = 0;
        const listener = net.createServer((s) => { arrived++; s.destroy(); });
        try {
            // First with a listener of our own, so that a broken fence is found before the game's address is ever used
            await new Promise((r) => listener.listen(4339, '127.0.0.1', r));
            await g.ev(`(async()=>{const w=document.body.appendChild(document.createElement('iframe')).contentWindow;for(const host of ['127.0.0.1','localhost'])await new Promise((r)=>{const s=new w.WebSocket('wss://'+host+':4339/ws');s.onopen=s.onerror=r;setTimeout(r,3000)})})()`);
            assert.equal(arrived, 0, 'the browser opened a real socket');
            // An empty frame has the browser's own WebSocket and fetch, not the bench's
            const tried = await g.ev(`(async()=>{
                const w=document.body.appendChild(document.createElement('iframe')).contentWindow,out={native:w.WebSocket!==WebSocket&&/native code/.test(w.WebSocket)};
                const attempt=(p)=>p.then(()=>'got through',()=>'stopped');
                for(const host of ['api.milkywayidle.com','www.milkywayidle.com','api-test.milkywayidlecn.com'])out['socket '+host]=await new Promise((r)=>{const s=new w.WebSocket('wss://'+host+'/ws');s.onopen=()=>r('got through');s.onerror=()=>r('stopped');setTimeout(()=>r('silent'),4000)});
                out.api=await attempt(w.fetch('https://api.milkywayidle.com/v1/users/me',{mode:'no-cors'}));
                out.post=await attempt(w.fetch('https://www.milkywayidle.com/',{method:'POST',body:'x'}));
                out.data=await attempt(w.fetch('https://www.milkywayidle.com/game_data/marketplace.json'));
                out.other=await attempt(w.fetch('https://example.com/',{mode:'no-cors'}));
                return out})()`);
            const { native, ...rest } = tried;
            assert.equal(native, true);
            for (const [what, result] of Object.entries(rest)) assert.equal(result, 'stopped', what);
            for (const url of ['https://api.milkywayidle.com/v1/users/me', 'https://www.milkywayidle.com/', 'https://example.com/']) assert.ok(g.blocked.includes(url), url);
        } finally { listener.close(); await g.close(); }
    });

    test('touch, keyboard, Back, the server and the app work as on a phone', async () => {
        const g = await open({ view: 'phone', scripts: ['stand-in'], config: { theme: 'jade' } });
        try {
            assert.ok(await g.ev(`document.getElementById('mwa-theme').textContent.length>100`), 'theme');
            await g.tap('#mwa-bar button:last-child');
            assert.ok(await g.box('#mwa-sheet .panel'));
            assert.equal(await g.back(), true);
            await g.until(`!document.querySelector('#mwa-sheet .panel')`, 1000);
            assert.equal(await g.back(), false);

            await g.ev(`(document.querySelector('[class*="Chat_chatInput__"]')||{focus(){}}).focus()`);
            await g.keyboard(true);
            assert.equal(await g.ev('innerHeight'), 480);
            assert.equal(await g.box('#mwa-bar'), null);
            await g.keyboard(false);

            await g.ev(`__bench.chat('general','a line from the server')`);
            await g.ev('window.__mwiApp.chat.open()');
            await g.until(`document.querySelector('[class*="Chat_chat__"]').innerText.includes('a line from the server')`);
            await g.back();
            await g.until('!window.__mwiApp.chat.isOpen');

            await g.goto('inventory');
            const top = '[...document.querySelectorAll("*")].filter(e=>e.closest(\'[class*="GamePage_mainPanel__"]\')).reduce((n,e)=>n+e.scrollTop,0)';
            await g.swipe([200, 400], [200, 200]);
            assert.ok(await g.ev(top) > 50, 'the page scrolls under the finger');

            await g.goto('avatar');
            await g.tap('[data-mwa="settings"]');
            await g.until(`document.querySelector('#mwa-settings')?.offsetHeight>0`, 2000);
            assert.ok(g.native.some((m) => m.type === 'stage' && m.stage === 'game'));

            await g.turn('land');
            assert.deepEqual(await g.ev('[innerWidth,innerHeight]'), [851, 360]);
            assert.deepEqual(texts(g.errors), []);
        } finally { await g.close(); }
    });

    test('the game does without notifications, also where they were switched on before', async () => {
        const picked = Object.fromEntries(['Idle', 'Whisper', 'MarketFilled', 'Achievement', 'Party', 'SkillLevelUp'].map((name) => ['notify' + name, true]));
        const g = await open({ view: 'phone', storage: { ['browserNotificationSettings_' + ME]: JSON.stringify({ enabled: true, onlyWhenInactive: false, ...picked }) } });
        try {
            assert.equal(await g.ev(`'Notification' in window`), false);
            await g.ev(`(()=>{const {me,say,chat,setActions}=__bench,skill=me.characterSkills.find(s=>s.skillHrid==='/skills/milking');
                chat('whisper','psst');
                say({type:'skills_updated',endCharacterSkills:[{...skill,level:skill.level+1}]});
                say({type:'achievements_updated',achievements:[{achievementHrid:'/achievements/defeat_jerry',progress:10,isCompleted:true}]});
                say({type:'market_listings_updated',endMarketListings:[{...me.myMarketListings[0],status:'/market_listing_status/filled'}]});
                setActions([])})()`);
            await g.settle(500);
            for (const page of ['settings', 'options', 'social']) await g.goto(page);
            assert.deepEqual(texts(g.errors), []);
        } finally { await g.close(); }
    });

    test('Milky Way Animated runs on it', async () => {
        const g = await open({ view: 'phone', page: 'combat', scripts: ['milky-way-animated'] });
        try {
            await g.until(`!!window.MilkyWayAnimated&&!!document.querySelector('[class*="mwan-"]')`);
            assert.deepEqual(texts(g.errors), []);
        } finally { await g.close(); }
    });

    test('the bench knows every setting of the app', (t) => {
        assert.deepEqual(missingDefaults(), [], 'add them to DEFAULTS in files.mjs');
        if (!hasRoboto) t.diagnostic('Roboto was not found, texts are a little wider than on a phone');
    });
});
