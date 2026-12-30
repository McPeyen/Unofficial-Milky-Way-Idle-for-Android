// A page view from before Chrome 105, as far as this browser can play one: what came later is missing or throws. The app's own
// frame stays off there. The bar, Back, reminders, alerts and themes have to work. node --test tools/bench/old.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mods } from './files.mjs';
import { open, shutdown } from './bench.mjs';

after(shutdown);
/** What our modules may meet in Chrome 80 to 104. An unknown selector throws, and older ones do not know selector() in supports. */
const old = (version) => `(()=>{const says=CSS.supports.bind(CSS),tooNew=${version < 88 ? '/:(has|is|where)\\(/' : '/:has\\(/'};
CSS.supports=(...a)=>a.length===1&&/^selector\\(/.test(a[0])?${version >= 83}&&!tooNew.test(a[0]):says(...a);
for(const c of [Element,Document,DocumentFragment])for(const name of ['querySelector','querySelectorAll','matches','closest']){const own=c.prototype[name];if(own)c.prototype[name]=function(s){if(tooNew.test(s))throw new DOMException("'"+s+"' is not a valid selector.",'SyntaxError');return own.call(this,s)}}
for(const c of [Element,Document,DocumentFragment]){${version < 84 ? 'delete c.prototype.getAnimations;' : ''}${version < 86 ? 'delete c.prototype.replaceChildren;' : ''}}
delete window.Notification})();`; // which no page view of Android has

test('nothing in our modules is newer than the oldest page view can read', () => {
    // Grammar from after Chrome 80 stops the whole script, and the rest is not missed until somebody comes by
    const code = mods().replace(/\/\*[\s\S]*?\*\/|\/\/ .*$/gm, '');
    for (const [what, sign] of [['||= ??= &&=', /(\|\||\?\?|&&)=/], ['private methods', /^\s+(static |async |get |set )?#\w+\s*\(/m], ['static blocks', /\bstatic\s*\{/],
        ['at', /\.at\(/], ['replaceAll', /\.replaceAll\(/], ['replaceChildren', /\.replaceChildren\(/], ['findLast', /\.findLast/], ['hasOwn', /\.hasOwn\(/], ['copies', /structuredClone|\.to(Sorted|Reversed|Spliced)\(/], ['checkVisibility', /checkVisibility/]]) assert.doesNotMatch(code, sign, what);
});

for (const version of [80, 95]) test(`Chrome ${version}`, async (t) => {
    const g = await open({ view: 'phone', config: { theme: 'nebula', floating: true, notifications: 'granted' }, first: old(version) });
    try {
        const clean = (what) => assert.deepEqual(g.ours, [], what), key = () => g.ev(`[...document.querySelectorAll('[class*="NavigationBar_active__"] use')].map(u=>u.getAttribute('href').split('#')[1]).find(k=>!/triangle/.test(k))`);
        const health = Object.entries(await g.ev('__mwiApp.health()')), named = (list) => list.map(([name]) => name);
        assert.deepEqual(named(health.filter(([, f]) => f.errors)), []);
        assert.deepEqual(named(health.filter(([, f]) => f.on)), ['nav'], 'only the bar, the rest is as the game has it');
        assert.match(await g.ev(`getComputedStyle(document.querySelector('[class*="GamePage_gamePage__"]')).backgroundColor`), /29, 16, 48/, 'the theme');
        clean('at the start');

        await g.tap('#mwa-bar button:nth-child(2)'); assert.equal(await key(), 'combat');
        const close = async (what) => { assert.equal(await g.back(), true, 'Back closes ' + what); await g.settle(400); };
        for (const page of ['item', 'action', 'room', 'avatar', 'profile', 'opened', 'more']) {
            await g.goto(page);
            if (page === 'avatar') assert.ok(await g.ev(`document.querySelectorAll('[class*="Header_avatarMenu__"] [data-mwa]').length>=3`), 'our entries in the menu');
            await close(page); assert.equal(await g.back(), false, 'and nothing is left of ' + page);
        }
        await g.tap('.mwa-more'); await g.settle(500); await g.tap('#mwa-sheet .grid button:nth-child(3)'); await g.settle(500); assert.equal(await key(), 'tasks');
        const isFolded = () => g.ev(`!!document.querySelector('[class*="GamePage_chatCollapsed__"]')`), folded = await isFolded();
        await g.tap('#mwa-bar button:nth-last-child(2)'); assert.equal(await isFolded(), !folded, 'the game\'s own chat');
        clean('after pages and Back');

        assert.ok(g.native.some((m) => m.type === 'queue' && m.synced), 'reminders');
        assert.ok(g.native.some((m) => m.type === 'stage' && m.stage === 'game')); assert.equal(g.native.filter((m) => m.type === 'watch').at(-1).ok, true, 'the small window');
        const status = await g.ev('__mwiApp.status()'); assert.ok(status.action === 'Holy Cow' && !status.idle && status.progress, JSON.stringify(status));
        await g.ev(`Object.defineProperty(document,'hidden',{value:true,configurable:true});new Notification('Pip',{body:'psst'})`); await g.settle(100);
        assert.ok(g.native.some((m) => m.type === 'notify' && m.title === 'Pip'), 'alerts');
        await g.ev(`delete document.hidden;__mwiApp.floating(true)`); await g.settle(700); assert.ok(await g.box('#mwa-watch')); await g.ev(`__mwiApp.floating(false)`); await g.settle(400);

        await g.turn('land'); await g.settle(500);
        assert.ok(g.native.filter((m) => m.type === 'bar').every((m) => !m.theatre) && !await g.ev(`document.documentElement.classList.contains('mwa-f-theatre')`), 'the app keeps its status bar');
        await g.goto('action'); await close('a dialog on its side'); clean('at the end');
        t.diagnostic(`${g.errors.length} errors that are not ours`);
    } finally { await g.close(); }
});
