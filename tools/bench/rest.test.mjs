// The game's connection while nobody is there, with the real client. In the app its timers stand still meanwhile, which a
// browser cannot do: phone.mjs has the rest. node --test tools/bench/rest.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
const see = (g, isSeen) => g.ev(`(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>${!isSeen}});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>${isSeen ? "'visible'" : "'hidden'"}});document.dispatchEvent(new Event('visibilitychange',{bubbles:true}))})()`);
const open1 = (g) => g.ev('__bench.sockets.size'), closed = (g) => g.ev('window.__closed');
const running = (g) => g.until(`__bench.sockets.size===1&&!!document.querySelector('[class*="NavigationBar_navigationLink__"]')&&!document.querySelector('[class*="GamePage_connectionMessage__"]')`, 9000);
const start = async (options) => {
    const g = await open({ view: 'phone', page: 'inventory', ...options });
    await g.ev('void(()=>{const own=WebSocket.prototype.close;window.__closed=0;WebSocket.prototype.close=function(){if(this.readyState<2)window.__closed++;return own.call(this)}})()');
    return g;
};

test('a minute away closes the connection, and the game comes back without a tap', async () => {
    const g = await start();
    try {
        const sent = await g.ev('__bench.sent.length');
        await g.ev('__mwiApp.rest()'); await g.settle(200);
        assert.equal(await open1(g), 1, 'not while somebody looks');
        await see(g, false); await g.settle(300); assert.equal(await open1(g), 1, 'nor before the minute is over');
        await g.ev('__mwiApp.rest()'); await g.settle(300);
        assert.equal(await open1(g), 0);
        assert.equal(await g.ev('__mwiApp.isLost()'), false, 'the game connects by itself');
        await see(g, true); await running(g); await g.settle(500);
        assert.equal(await closed(g), 1);
        assert.deepEqual((await g.ev('__bench.sent')).slice(sent).filter((m) => m.type !== 'ping'), []);
        await g.goto('milking');
        const status = await g.ev('__mwiApp.status()'); assert.ok(status.action === 'Holy Cow' && !status.idle, JSON.stringify(status));
        assert.deepEqual(g.errors, []);
    } finally { await g.close(); }
});

test('coming back at the very moment it closes', async () => {
    const g = await start();
    try {
        await see(g, false);
        await g.ev(`(()=>{const e=()=>document.dispatchEvent(new Event('visibilitychange',{bubbles:true}));__mwiApp.rest();Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});e()})()`);
        assert.equal(await open1(g), 0);
        await running(g); await g.settle(500);
        assert.equal(await closed(g), 1); assert.deepEqual(g.errors, []);
    } finally { await g.close(); }
});

test('a connection that was still on its way is closed with its first message, once', async () => {
    const g = await start();
    try {
        await see(g, false); await g.ev('__mwiApp.rest()'); await g.settle(200);
        await g.ev('__mwiApp.rest()'); // there is none now
        await g.until('window.__closed===2', 9000);
        await running(g); await g.settle(1000); // here the timers go on, so the game tries again. That one is left alone.
        assert.equal(await closed(g), 2); assert.deepEqual(g.errors, []);
    } finally { await g.close(); }
});

test('the app can tell when only loading the page again helps', async () => {
    const g = await start();
    try {
        assert.equal(await g.ev('__mwiApp.isLost()'), false);
        await g.say({ type: 'init_client_data', versionTimestamp: '2027-01-01T00:00:00Z', keys: [] }); await g.settle(400); // the server has started anew
        assert.ok(await g.box('GamePage_connectionMessage'));
        assert.equal(await g.ev('__mwiApp.isLost()'), true);
    } finally { await g.close(); }
});
