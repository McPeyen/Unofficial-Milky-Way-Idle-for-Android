// Classic View and Mobile View: the card that asks once, that Classic View is the game's own layout, and that changing between
// the two leaves nothing behind. node --test tools/bench/view.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, pages, shutdown } from './bench.mjs';

after(shutdown);
const all = [];
const bench = (name, options, run) => all.push([name, async () => {
    const g = await open(options);
    try { await run(g); assert.deepEqual(g.errors.map((e) => `${e.from}: ${e.text}`), []); } finally { await g.close(); }
}]);
const ASK = { mobileView: false, viewOffered: false }, CLASSIC = { mobileView: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── the card ──
const CARD = '#mwa-view .card', isUp = `!!document.querySelector('${CARD}')`;
const offer = async (g) => { await g.ev('__mwiApp.offerView()'); await g.until(isUp, 4000); await sleep(600); };
const answers = (g) => g.native.filter((m) => m.type === 'viewAnswer').map((m) => m.mobile);
/** Long enough for it to come if it were to */
const stays = async (g, why) => { await sleep(1700); assert.equal(await g.ev(isUp), false, why); };

bench('a tap on Mobile View changes the page at once, and it is never asked again', { view: 'phone', page: 'milking', config: ASK }, async (g) => {
    await g.ev('window.__stillHere=1'); const sent = await g.ev('__bench.sent.filter(m=>m.type!=="ping").length');
    await offer(g);
    assert.equal(await g.box('#mwa-bar'), null);
    await g.tap('#mwa-view button:last-child');
    assert.equal(await g.ev(isUp), false); assert.deepEqual(answers(g), [true]);
    await g.configure({ mobileView: true, viewOffered: true }); await g.settle(300); // what the app does with that
    assert.ok(await g.box('#mwa-bar')); assert.equal((await g.box('GamePage_headerPanel')).h, 44);
    assert.equal(await g.ev('window.__stillHere'), 1);
    assert.equal(await g.ev('__bench.sent.filter(m=>m.type!=="ping").length'), sent, 'nothing goes to the server');
    await g.configure({ mobileView: false }); await g.ev('__mwiApp.offerView()'); await stays(g);
});

bench('Classic View, a tap beside it and Back all keep Classic View', { view: 'phone', page: 'milking', config: ASK }, async (g) => {
    for (const [i, way] of [() => g.tap('#mwa-view button'), () => g.tap([190, 60]), async () => assert.equal(await g.back(), true)].entries()) {
        await offer(g); await way();
        assert.equal(await g.ev(isUp), false); assert.deepEqual(answers(g), Array(i + 1).fill(false));
    }
    assert.equal(await g.back(), false, 'nothing is left to close');
});

bench('what comes in the same moment as the card is no answer', { view: 'phone', page: 'milking', config: ASK }, async (g) => {
    const at = [290, 400]; // where Mobile View will be
    await g.ev(`__mwiApp.offerView();new MutationObserver(()=>{if(${isUp}&&!window.__up)window.__up=performance.now()}).observe(document.body,{childList:true})`);
    await g.until(isUp, 4000);
    await g.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at[0], y: at[1] }] });
    assert.ok(await g.ev('performance.now()-__up') < 400, 'the test is quick enough'); assert.ok(await g.ev(`!!document.elementFromPoint(${at}).closest('#mwa-view button:last-child')`));
    assert.equal(await g.back(), true);
    await sleep(500); await g.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); // it came down too early, however late it lets go
    await g.settle(200);
    assert.equal(await g.ev(isUp), true); assert.deepEqual(answers(g), []);
    await g.ev(`document.querySelector('#mwa-view button:last-child').click()`); // a script
    assert.equal(await g.ev(isUp), true); assert.deepEqual(answers(g), []);
    await g.tap(at); assert.deepEqual(answers(g), [true]);
});

bench('it waits for the game\'s dialogs, and makes room when one comes up', { view: 'phone', page: 'milking', config: ASK }, async (g) => {
    await g.goto('offline'); await g.ev('__mwiApp.offerView()'); await stays(g, 'over the greeting');
    assert.equal(await g.back(), true); await g.until(isUp, 4000);
    await g.ev(`__bench.say({type:'profile_shared',profile:__bench.profile('Benchy')})`);
    await g.until(`!${isUp}`, 2000); assert.deepEqual(answers(g), []);
    assert.equal(await g.back(), true); await g.until(isUp, 4000);
    await sleep(600); await g.back(); assert.deepEqual(answers(g), [false]);
});

bench('only on a screen on which there is a difference', { view: 'tablet', page: 'milking', config: ASK }, async (g) => {
    await g.ev('__mwiApp.offerView()'); await stays(g, 'tablet');
    await g.turn('fold'); await stays(g, 'unfolded');
    await g.turn('phone'); await g.until(isUp, 4000);
    await g.turn('fold'); assert.equal(await g.ev(isUp), false); assert.deepEqual(answers(g), []);
    await g.turn('land'); await g.until(isUp, 4000); await sleep(600);
    await g.tap('#mwa-view button:last-child'); assert.deepEqual(answers(g), [true]);
});

bench('not on an old page view, where Mobile View is only the bar', { view: 'phone', page: 'milking', config: ASK, first: `{const says=CSS.supports.bind(CSS);CSS.supports=(...a)=>!/:has/.test(a[0])&&says(...a)}` }, async (g) => {
    await g.ev('__mwiApp.offerView()'); await stays(g);
});

bench('not in the floating window, and the app does not float while it asks', { view: 'phone', action: 'combat', config: { ...ASK, floating: true } }, async (g) => {
    const canFloat = () => g.native.filter((m) => m.type === 'watch').at(-1)?.ok;
    await g.settle(400); assert.equal(canFloat(), true);
    await g.ev('__mwiApp.floating(true);__mwiApp.offerView()'); await stays(g);
    await g.ev('__mwiApp.floating(false)'); await g.until(isUp, 5000); await g.settle(400);
    assert.equal(canFloat(), false);
    await sleep(300); await g.tap('#mwa-view button'); await g.settle(400); assert.equal(canFloat(), true);
});

bench('one question at a time: the sound waits for the next start', { view: 'phone', page: 'combat', scripts: ['milky-way-animated'], config: ASK }, async (g) => {
    const sound = `!!document.getElementById('mwa-sound')`;
    await g.until('!!window.MilkyWayAnimated', 5000);
    await g.ev('__mwiApp.offerView();__mwiApp.offerSound()'); await g.until(isUp, 4000);
    assert.equal(await g.ev(sound), false);
    await sleep(600); await g.tap('#mwa-view button'); await sleep(1200);
    assert.equal(await g.ev(sound), false); assert.ok(!g.native.some((m) => m.type === 'soundOffered'), 'so the app offers it again');
});
bench('where the views are the same the sound does not wait', { view: 'tablet', page: 'combat', scripts: ['milky-way-animated'], config: ASK }, async (g) => {
    await g.until('!!window.MilkyWayAnimated', 5000);
    await g.ev('__mwiApp.offerView();__mwiApp.offerSound()'); await g.until(`!!document.getElementById('mwa-sound')`, 3000);
    await g.turn('phone'); await stays(g, 'over the sound\'s card');
    await g.back(); await g.until(isUp, 4000);
});

for (const [view, lang] of [['phone', 'en'], ['small', 'en'], ['small', 'zh'], ['land', 'en'], ['land', 'zh'], [[640, 330], 'en'], [[320, 560], 'en']]) bench(`it fits: ${view}, ${lang}`, { view, lang, config: ASK }, async (g) => {
    await offer(g);
    const box = await g.box(CARD);
    assert.ok(box.x >= 8 && box.y >= 4 && box.x + box.w <= g.width - 8 && box.y + box.h <= g.height - 4, JSON.stringify(box));
    assert.ok(await g.ev(`(()=>{const c=document.querySelector('${CARD}');return c.scrollHeight<=c.clientHeight&&[...c.querySelectorAll('*')].every(e=>e.scrollWidth<=e.clientWidth+1||getComputedStyle(e).display==='inline')})()`), 'nothing is cut off');
    if (lang === 'zh') assert.match(await g.ev(`document.querySelector('${CARD}').innerText`), /手机视图/);
});

// ── Classic View is the game's own ──
/** Box and looks of everything the game has drawn. Left out: what moves by itself, our entries in its menus, and how far the chat is scrolled. */
const LOOKS = `(()=>{const out=[],own=e=>e.closest('[id^="mwa-"],[data-mwa],[class^="mwa-"]');
    for(const e of document.querySelectorAll('html,body,body *')){
        if(own(e)||/^(SCRIPT|STYLE|USE|OPTION|HEAD)$/i.test(e.tagName)||e.closest('[class*="ProgressBar_"],[class*="ChatHistory_chatHistory__"]>*,[class*="HitpointsBar_"],[class*="ManapointsBar_"]'))continue;
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        out.push([(String(e.className.baseVal??e.className).match(/[A-Za-z]+_\\w+?(?=__)/)||[e.tagName])[0],...[r.x,r.y,r.width,r.height].map(n=>Math.round(n*2)/2),s.visibility,s.display,s.opacity,s.fontSize,s.padding,s.backgroundColor,s.color,s.borderRadius].join(' '))}
    return out})()`;
/** Half a pixel of a list's end is rounded one way or the other, so 1 px is no difference */
const alike = (a, b) => { if (a === b) return true; if (!a || !b) return false; const [p, q] = [a.split(' '), b.split(' ')]; return p.length === q.length && p.every((v, i) => v === q[i] || (i > 0 && i < 5 && Math.abs(v - q[i]) <= 1)); };
const same = (now, own, what) => { const at = own.findIndex((line, i) => !alike(line, now[i])); assert.ok(at < 0 && now.length === own.length, `${what}: ${own[at]} became ${now[at]} (${own.length} and ${now.length} elements)`); };
const LAYERS = ['zone', 'item', 'action', 'room', 'orderbook', 'profile', 'queue', 'chatmenu', 'opened', 'offline'];
const OTHERS = ['dictionary', 'avatar', 'settings', 'options', 'header', 'more', 'combat']; // our entries make some longer, a fight never looks the same twice
const PLAIN = pages.filter((p) => !LAYERS.includes(p) && !OTHERS.includes(p));
/** The game without our modules has no Back, so both are closed by the game's own means */
const CLOSE = `(()=>{const cross=[...document.querySelectorAll('[class*="loseButton__"]')].find(e=>e.getBoundingClientRect().width),dialog=document.querySelector('.MuiModal-root [tabindex]'),esc=e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));if(cross)cross.click();else esc(dialog||document)})()`;
async function looks(view, lang, config, names) {
    const g = await open({ view, lang, config }), found = {};
    try {
        for (const page of names) { await g.goto(page); await g.settle(LAYERS.includes(page) ? 500 : 250); found[page] = await g.ev(LOOKS); if (LAYERS.includes(page)) { await g.ev(CLOSE); await g.settle(400); } }
        if (config) assert.equal(await g.ev(`[...document.documentElement.classList].filter(c=>/^mwa/.test(c)).join()+[...document.body.children].filter(e=>/^mwa-/.test(e.id||e.className)).length`), '0');
    } finally { await g.close(); }
    return found;
}
for (const [view, lang, names] of [['phone', 'en', PLAIN], ['phone', 'zh', PLAIN], ['land', 'en', PLAIN], ['phone', 'en', LAYERS], ['land', 'en', LAYERS]]) all.push([`Classic View is the game's own layout: ${names === PLAIN ? 'pages' : 'what lies over them'}, ${view}, ${lang}`, async () => {
    const own = await looks(view, lang, false, names), now = await looks(view, lang, CLASSIC, names);
    for (const page of names) same(now[page], own[page], page);
}]);

// ── from one to the other ──
/** Everything of ours that could stay behind, and where the game's parts are */
const TRACE = `JSON.stringify({html:document.documentElement.className+'|'+document.documentElement.style.cssText,own:[...document.body.children].map(e=>e.id||e.className).filter(c=>/mwa-/.test(c)).sort(),
    styled:[...document.querySelectorAll('#root *')].filter(e=>/transform|visibility|will-change|transition|opacity|translate/.test(e.style.cssText)&&!e.closest('[class*="ProgressBar_"],[class*="Bar_"],[class*="Mui"],[class*="NavigationBar_"]')).map(e=>e.className+':'+e.style.cssText),
    boxes:['GamePage_navPanel','GamePage_headerPanel','GamePage_mainPanel','GamePage_chatPanel','Chat_chatInputContainer'].map(c=>{const e=document.querySelector('[class*="'+c+'__"]');if(!e)return c;const r=e.getBoundingClientRect();return c+[r.x,r.y,r.width,r.height].map(Math.round)}),
    fold:[localStorage.getItem('isChatCollapsed')||'expanded',localStorage.getItem('mwi_app_chat_folded')],layers:[...document.querySelectorAll('.MuiTooltip-popper,.MuiModal-root,[class*="_modalContainer__"]')].length})`;
const THINGS = {
    nothing: async () => {}, chat: (g) => g.ev('__mwiApp.chat.open()'), more: (g) => g.goto('more'), 'the header': (g) => g.goto('header'), 'the queue over the header': (g) => g.goto('queue'),
    'the character\'s menu': (g) => g.goto('avatar'), 'an item\'s menu': (g) => g.goto('item'), 'a dialog': (g) => g.goto('action'), 'a greeting': (g) => g.goto('offline'), 'a player in the chat': (g) => g.goto('chatmenu'),
};
/** Whatever is left goes as the player would do it. The same page again, so that the boxes can be compared. */
async function tidy(g) { for (let i = 0; i < 5 && await g.back(); i++) await g.settle(350); await g.goto('milking'); await g.ev('document.activeElement.blur()'); await g.settle(700); }
const to = async (g, mobileView) => { await g.configure({ mobileView }); await g.settle(500); };
for (const view of ['phone', 'land']) for (const folded of view === 'phone' ? [false, true] : [false]) bench(`changing the view leaves nothing behind, ${view}${folded ? ', chat folded' : ''}`, { view, config: CLASSIC, page: 'milking', storage: folded ? { isChatCollapsed: 'collapsed' } : {} }, async (g) => {
    await g.ev('window.__stillHere=1'); await tidy(g);
    const classic = await g.ev(TRACE); assert.match(classic, /"own":\[\]/);
    await to(g, true); await tidy(g);
    const mobile = await g.ev(TRACE); assert.notEqual(mobile, classic);
    for (const [name, show] of Object.entries(THINGS).slice(0, folded ? 3 : undefined)) {
        await show(g); await g.settle(500);
        await to(g, false);
        assert.equal(await g.ev(`document.querySelectorAll('[id^="mwa-"]:not(style),.mwa-veil').length`), 0, `${name}: nothing of ours is in sight`);
        await tidy(g); assert.equal(await g.ev(TRACE), classic, `Classic View after ${name}`);
        if (name !== 'more' && name !== 'chat') { await show(g); await g.settle(400); }
        await to(g, true); await tidy(g); assert.equal(await g.ev(TRACE), mobile, `Mobile View after ${name}`);
    }
    // In the middle of a movement
    await g.ev('__mwiApp.chat.open()'); await sleep(60); await to(g, false); await tidy(g); assert.equal(await g.ev(TRACE), classic, 'a chat on its way up');
    await to(g, true);
    // With the keyboard up, and turned while the other view is on
    await g.ev('__mwiApp.chat.open()'); await g.settle(500); await g.tap('Chat_chatInput'); await g.keyboard(true);
    await to(g, false); await g.keyboard(false); await tidy(g); assert.equal(await g.ev(TRACE), classic, 'the keyboard');
    await to(g, true); await g.turn(view === 'phone' ? 'land' : 'phone'); await to(g, false); await g.turn(view); await tidy(g); assert.equal(await g.ev(TRACE), classic, 'turning');
    assert.equal(await g.ev('window.__stillHere'), 1);
});

bench('the setting a page starts with can be an old one: the chat stays as the player had it', { view: 'phone', storage: { isChatCollapsed: 'collapsed' }, first: `addEventListener('DOMContentLoaded',()=>window.__mwiApp.configure({mobileView:false}))` }, async (g) => {
    await g.settle(500);
    assert.ok(await g.ev(`!!document.querySelector('[class*="GamePage_chatCollapsed__"]')`));
    assert.equal(await g.ev(`localStorage.getItem('isChatCollapsed')+localStorage.getItem('mwi_app_chat_folded')`), 'collapsednull');
});

for (const view of ['phone', 'land']) bench(`the floating window opens from Classic View and gives it back, ${view}`, { view, page: 'inventory', action: 'combat', config: { ...CLASSIC, floating: true } }, async (g) => {
    await g.goto('milking'); await g.settle(400);
    const before = await g.ev(TRACE);
    assert.equal(g.native.filter((m) => m.type === 'watch').at(-1)?.ok, true);
    await g.turn([320, 180]); await g.ev('__mwiApp.floating(true)'); await g.settle(1500);
    const scene = await g.box('[data-mwa-scene],#mwa-watch'); assert.ok(scene && scene.w >= 315 && scene.h >= 175, JSON.stringify(scene));
    await g.turn(view); await g.ev('__mwiApp.floating(false)'); await g.settle(1200);
    assert.equal(await g.ev(TRACE), before);
});

test('views', { concurrency: 3 }, (t) => Promise.all(all.map(([name, run]) => t.test(name, run))));
