// The app's own tab on the game's Settings page.
//   node --test tools/bench/settings.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
const LIST = '[class*="SettingsPanel_tabsComponentContainer__"] [role="tablist"]', PANELS = '[class*="SettingsPanel_tabsComponentContainer__"] [class*="TabsComponent_tabPanelsContainer__"]';
/** What is on the screen of the page: the tabs, which one is chosen by its look and for a screen reader, and the panels shown */
const look = (g) => g.ev(`(()=>{const tabs=[...document.querySelectorAll('${LIST}>*')],color=getComputedStyle(document.documentElement).getPropertyValue('--color-space-600').trim(),probe=document.body.appendChild(document.createElement('i'));probe.style.background=color;const lit=getComputedStyle(probe).backgroundColor;probe.remove();
    return{tabs:tabs.map(t=>t.textContent),lit:tabs.filter(t=>getComputedStyle(t).backgroundColor===lit).map(t=>t.textContent),chosen:tabs.filter(t=>t.getAttribute('aria-selected')==='true').map(t=>t.textContent),panels:[...document.querySelectorAll('${PANELS}>*')].filter(p=>p.getBoundingClientRect().height>0).map(p=>p.id||p.className.replace(/__.*/,''))}})()`);
const tab = (g, name) => g.tap(`${LIST}>[data-at="${name}"]`);
/** Names the tabs, so that a finger can find them */
const label = (g) => g.ev(`for(const t of document.querySelectorAll('${LIST}>*'))t.dataset.at=t.textContent`);
const page = (g) => g.ev(`[...document.querySelectorAll('[class*="NavigationBar_active__"] use')].map(u=>u.getAttribute('href').split('#')[1]).find(k=>!/^triangle/.test(k))`);
const ours = async (g, others = ['Profile', 'Game', 'Chat', 'Account']) => assert.deepEqual(await look(g), { tabs: [...others, 'App'], lit: ['App'], chosen: ['App'], panels: ['mwa-settings'] });
const game = async (g, name) => { const now = await look(g); assert.deepEqual([now.lit, now.chosen, now.panels], [[name], [name], ['TabPanel_tabPanel']]); };
const control = (key) => `[aria-labelledby="mwa-set-${key}"]`;

test('the App tab', { concurrency: 3 }, async (t) => {
    const on = (name, options, run) => t.test(name, async () => { const g = await open(options); try { await run(g); assert.deepEqual(g.ours, []); } finally { await g.close(); } });
    await Promise.all([
        ...[['phone', true], ['small', false], ['land', true], ['land', false], ['tablet', false]].map(([view, mobileView]) => on(`stands beside the game's own, ${view}, ${mobileView ? 'Mobile' : 'Classic'} View`, { view, page: 'settings', config: { mobileView } }, async (g) => {
            await label(g); await game(g, 'Profile');
            await tab(g, 'App'); await ours(g);
            const box = await g.box('#mwa-settings'), all = await g.box(PANELS);
            assert.deepEqual([box.w, box.h], [all.w, all.h]);
            assert.deepEqual(await g.ev(`(()=>{const p=document.getElementById('mwa-settings');return[p.scrollWidth-p.clientWidth,[...p.querySelectorAll('label,button,a')].filter(e=>e.offsetHeight&&e.offsetHeight<44).map(e=>e.textContent)]})()`), [0, []]);
            // The one the game takes for chosen all the while, and another
            await tab(g, 'Profile'); await game(g, 'Profile');
            await tab(g, 'App'); await ours(g);
            await tab(g, 'Chat'); await game(g, 'Chat');
        })),

        on('survives the game drawing the page anew', { page: 'settings' }, async (g) => {
            await label(g); await tab(g, 'App');
            await g.ev(`document.querySelector('${LIST}').lastElementChild.remove();document.getElementById('mwa-settings').remove()`); await g.settle(400);
            await ours(g);
            await g.goto('milking'); assert.equal(await g.box('#mwa-settings'), null); assert.equal(await g.ev(`document.documentElement.classList.contains('mwa-app-tab')`), false);
            await g.goto('settings'); await label(g); await game(g, 'Profile');
            await tab(g, 'App'); await ours(g);
            await g.turn('land'); await ours(g); await g.turn('phone'); await ours(g);
            await g.configure({ mobileView: false }); await ours(g); await g.configure({ mobileView: true }); await ours(g);
        }),

        on('lives with the tabs of Milky Way Animated and other scripts', { page: 'settings', scripts: ['milky-way-animated'] }, async (g) => {
            const five = ['Profile', 'Game', 'Chat', 'Account', 'Milky Way Animated'];
            await g.until(`!!document.querySelector('.mwan-key')`);
            await label(g);
            const sorted = async () => { const now = await look(g); now.tabs.sort(); now.chosen.sort(); return now; };
            const both = { tabs: [...five, 'App'].sort() };
            await tab(g, 'Milky Way Animated'); assert.deepEqual(await sorted(), { ...both, lit: ['Milky Way Animated'], chosen: ['Milky Way Animated', 'Profile'], panels: ['mwan-panel'] });
            await tab(g, 'App'); assert.deepEqual(await sorted(), { ...both, lit: ['App'], chosen: ['App'], panels: ['mwa-settings'] });
            await tab(g, 'Milky Way Animated'); assert.deepEqual((await sorted()).panels, ['mwan-panel']);
            await g.ev('__mwiApp.openSettings()'); await g.settle(300); assert.deepEqual(await sorted(), { ...both, lit: ['App'], chosen: ['App'], panels: ['mwa-settings'] });
            await tab(g, 'Profile'); await game(g, 'Profile');
            // One that puts the others away by hand, as Toolasha does
            await g.ev(`(()=>{const list=document.querySelector('${LIST}'),panels=document.querySelector('${PANELS}'),key=list.firstElementChild.cloneNode(false),panel=document.createElement('div');key.textContent=key.dataset.at='Other';panel.id='other';panel.style.cssText='display:none;height:50px';list.append(key);panels.append(panel);
                key.addEventListener('click',()=>{for(const t of list.children){t.classList.remove('Mui-selected');t.setAttribute('aria-selected','false')}for(const p of panels.children)p.style.display='none';key.classList.add('Mui-selected');key.setAttribute('aria-selected','true');panel.style.display='block'})})()`);
            await tab(g, 'Other'); assert.deepEqual((await look(g)).panels, ['other']);
            await tab(g, 'App'); assert.deepEqual([(await look(g)).panels, (await look(g)).lit], [['mwa-settings'], ['App']]);
            await tab(g, 'Other'); assert.deepEqual([(await look(g)).panels, (await look(g)).lit], [['other'], ['Other']]);
        }),

        on('Back leaves nothing of ours when a script that came later shows all panels by hand', { page: 'settings' }, async (g) => {
            await g.until(`!!document.getElementById('mwa-settings-tab')`); await label(g);
            // Toolasha hangs a handler of its own on every tab that is there, ours too
            await g.ev(`(()=>{const list=document.querySelector('${LIST}'),panels=document.querySelector('${PANELS}');[...list.children].forEach((key,i)=>key.addEventListener('click',()=>{for(const t of list.children){t.classList.remove('Mui-selected');t.setAttribute('aria-selected','false')}for(const p of panels.children)p.style.display='none';key.classList.add('Mui-selected');key.setAttribute('aria-selected','true');(panels.children[i]||panels.lastElementChild).style.display='block'}))})()`);
            await tab(g, 'Game'); await tab(g, 'App'); assert.deepEqual((await look(g)).panels, ['mwa-settings']);
            assert.equal(await g.back(), true); await g.settle(300);
            const now = await look(g); assert.ok(!now.panels.includes('mwa-settings') && now.panels.length === 1, JSON.stringify(now));
            assert.equal(await g.box('#mwa-settings'), null);
        }),

        on('an alert that has just been picked stays when other news come first', { page: 'milking' }, async (g) => {
            await g.ev('__mwiApp.openSettings()'); await g.settle(400);
            const pick = (value) => g.ev(`document.querySelector('#mwa-settings [value="${value}"]').click()`), sent = () => g.native.filter((m) => m.key === 'alerts').at(-1)?.value;
            await pick('rareFind'); await g.configure({ soundBlocked: 'volume' }); await pick('notifyIdle');
            assert.deepEqual(sent(), ['notifyWhisper', 'notifyMarketFilled', 'notifyParty', 'rareFind']);
            await g.configure({ alerts: sent() }); await g.configure({ alerts: ['notifyIdle'] });
            assert.deepEqual(await g.ev(`[...document.querySelectorAll('#mwa-settings .alerts input:checked')].map(b=>b.value)`), ['notifyIdle']);
        }),

        on('the arrow keys choose as they do on the game\'s tabs', { page: 'settings' }, async (g) => {
            const key = async (name) => { for (const type of ['keyDown', 'keyUp']) await g.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowRight: 39 }[name] }); await g.settle(100); };
            await label(g); await tab(g, 'Account'); await g.ev(`document.querySelector('${LIST}>[data-at="Account"]').focus()`);
            await key('ArrowRight'); await ours(g);
            await key('ArrowLeft'); await game(g, 'Account');
        }),

        on('every control tells the app, and shows what the app answers', { page: 'milking', config: { sound: true, canAskNotify: true } }, async (g) => {
            await g.ev('__mwiApp.openSettings()'); await g.settle(400);
            /** The bar and the chat cover what is not scrolled up yet */
            const touch = async (sel) => { await g.ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center',behavior:'instant'})`); await g.tap(sel); };
            /** What was sent, without the buzz of a tap */
            const sent = async (what) => { const from = g.native.length; await what(); await g.settle(100); return g.native.slice(from).filter((m) => m.type !== 'haptic' && m.type !== 'bar'); };
            const DEFAULTS = { floating: false, celebrations: true, fight: true, skills: true, rewards: true, haptics: true, fightHaptics: false, background: false, queueAlert: true };
            for (const [key, was] of Object.entries(DEFAULTS)) {
                assert.equal(await g.ev(`document.querySelector('${control(key)}').checked`), was, key);
                assert.deepEqual(await sent(() => touch(control(key))), [{ type: 'set', key, value: !was }]);
                await g.configure({ [key]: !was }); assert.equal(await g.ev(`document.querySelector('${control(key)}').checked`), !was, key);
                await g.configure({ [key]: was }); assert.equal(await g.ev(`document.querySelector('${control(key)}').checked`), was, key);
            }
            // The words belong to the control
            assert.deepEqual(await sent(() => touch('#mwa-set-haptics')), [{ type: 'set', key: 'haptics', value: false }]);

            for (const theme of ['amoled', 'nebula', 'ember', 'jade', 'game']) { assert.deepEqual(await sent(() => touch(`[name="mwa-theme"][value="${theme}"]`)), [{ type: 'set', key: 'theme', value: theme }]); await g.configure({ theme }); }
            assert.deepEqual(await sent(() => touch('[name="mwa-mobileView"][value="false"]')), [{ type: 'set', key: 'mobileView', value: false }]);
            await g.configure({ mobileView: false }); await ours(g); assert.equal(await g.box('#mwa-bar'), null);
            assert.deepEqual(await sent(() => touch('[name="mwa-mobileView"][value="true"]')), [{ type: 'set', key: 'mobileView', value: true }]);
            await g.configure({ mobileView: true }); assert.ok(await g.box('#mwa-bar'));

            assert.deepEqual(await sent(() => touch(control('sound'))), [{ type: 'set', key: 'sound', value: false }]);
            await g.configure({ sound: false });
            assert.deepEqual(await g.ev(`['soundVolume','fight','skills','rewards'].map(k=>document.querySelector('[aria-labelledby="mwa-set-'+k+'"]').matches(':disabled'))`), [true, true, true, true]);
            assert.deepEqual(await sent(() => touch(control('sound'))), [{ type: 'set', key: 'sound', value: true }, { type: 'soundTest' }]);
            await g.configure({ sound: true });
            const silent = () => g.ev(`[...document.querySelectorAll('#mwa-settings .warn')].some(e=>e.offsetHeight&&/media volume is at 0/.test(e.textContent))`);
            assert.equal(await silent(), false); await g.configure({ soundBlocked: 'volume' }); assert.equal(await silent(), true); await g.configure({ soundBlocked: '' }); assert.equal(await silent(), false);

            // One message and one sound when the finger lets go, and an older answer does not pull the slider back
            const slider = control('soundVolume'), value = () => g.ev(`+document.querySelector('${slider}').value`);
            await g.ev(`document.querySelector('${slider}').scrollIntoView({block:'center',behavior:'instant'})`);
            const at = await g.box(slider), y = at.y + at.h / 2, x = (part) => at.x + 10 + (at.w - 20) * part;
            assert.deepEqual(await sent(() => g.swipe([x(0.6), y], [x(0.25), y], { stay: true })), []);
            const pulled = await value(); assert.ok(pulled < 35 && pulled > 15, String(pulled));
            await g.configure({ haptics: true }); assert.equal(await value(), pulled);
            assert.deepEqual(await sent(() => g.lift()), [{ type: 'set', key: 'soundVolume', value: pulled }, { type: 'soundTest' }]);
            assert.equal(await page(g), 'settings', 'it is no swipe to the next page');

            const boxes = '#mwa-settings .alerts input';
            assert.deepEqual(await sent(() => touch(`${boxes}[value="rareFind"]`)), [{ type: 'set', key: 'alerts', value: ['notifyIdle', 'notifyWhisper', 'notifyMarketFilled', 'notifyParty', 'rareFind'] }]);
            assert.deepEqual(await sent(() => touch(`${boxes}[value="notifyIdle"]`)), [{ type: 'set', key: 'alerts', value: ['notifyWhisper', 'notifyMarketFilled', 'notifyParty', 'rareFind'] }]);
            await g.configure({ alerts: ['notifyWhisper', 'notifyMarketFilled', 'notifyParty', 'rareFind'] }); await g.configure({ alerts: [] }); assert.equal(await g.ev(`document.querySelectorAll('${boxes}:checked').length`), 0);

            const words = () => g.ev(`(()=>{const p=[...document.querySelectorAll('#mwa-settings section')].find(s=>/^Alerts/.test(s.textContent));return[p.querySelector('p').textContent,p.querySelector('button').textContent]})()`);
            assert.deepEqual(await words(), ['Notifications are off, so alerts and reminders can\'t reach you', 'Allow notifications']);
            assert.deepEqual(await sent(() => g.ev(`[...document.querySelectorAll('#mwa-settings button')].find(b=>b.textContent==='Allow notifications').click()`)), [{ type: 'allowAlerts' }]);
            await g.ev(`__mwiApp.notifyPermission('denied',false)`); assert.equal((await words())[1], 'Open notification settings');
            await g.ev(`__mwiApp.notifyPermission('granted',false)`); assert.deepEqual(await words(), ['Notifications are allowed', 'Open notification settings']);

            const lead = control('offlineLead');
            assert.deepEqual(await sent(() => g.ev(`(()=>{const s=document.querySelector('${lead}');s.value=15;s.dispatchEvent(new Event('change'))})()`)), [{ type: 'set', key: 'offlineLead', value: 15 }]);
            await g.configure({ offlineLead: 60 }); assert.equal(await g.ev(`document.querySelector('${lead}').selectedOptions[0].textContent`), '1 hour before');
            assert.deepEqual(await sent(() => touch(control('offlineAlert'))), [{ type: 'set', key: 'offlineAlert', value: false }]);
            await g.configure({ offlineAlert: false }); assert.equal(await g.box(lead), null);

            assert.deepEqual(await sent(() => g.ev(`[...document.querySelectorAll('#mwa-settings button')].find(b=>b.textContent==='Manage scripts').click()`)), [{ type: 'scripts' }]);
            assert.deepEqual(await g.ev(`(()=>{const a=document.querySelector('#mwa-settings a');return[a.href,a.target]})()`), ['https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android', '_blank']);
            // Nothing without a name
            assert.deepEqual(await g.ev(`[...document.querySelectorAll('#mwa-settings input,#mwa-settings select')].filter(e=>!(document.getElementById(e.getAttribute('aria-labelledby'))||e.closest('label')).textContent.trim()).length`), 0);
        }),

        on('every entry leads to it, and Back to where the player was', { page: 'combat' }, async (g) => {
            const before = await g.ev('__bench.sent.length');
            await g.tap('.mwa-more'); await g.settle(500); await g.tap('#mwa-sheet [data-mwa="settings"]'); await g.settle(600);
            await ours(g); assert.equal(await g.box('#mwa-sheet .panel'), null);
            assert.equal(await g.back(), true); assert.equal(await page(g), 'combat'); assert.equal(await g.back(), false);

            await g.goto('avatar'); await g.tap('Header_avatarMenu [data-mwa="settings"]'); await g.settle(600);
            await ours(g); assert.equal(await g.box('Header_avatarMenu'), null);
            assert.equal(await g.back(), true); assert.equal(await page(g), 'combat');

            await g.ev('__mwiApp.openSettings()'); await g.settle(400); await ours(g);
            // From a page that asks the server Back does not go there again
            await g.goto('guild'); await g.ev('__mwiApp.openSettings()'); await g.settle(400); await ours(g);
            assert.equal(await g.back(), true); assert.equal(await page(g), 'settings'); await game(g, 'Profile'); assert.equal(await g.back(), false);
            // Chosen by hand it leads to the game's own tab, and a layer above it goes first
            await label(g); await tab(g, 'Game'); await tab(g, 'App'); await g.ev(`__bench.say({type:'profile_shared',profile:__bench.profile('Benchy')})`); await g.settle(500);
            assert.equal(await g.back(), true); await g.settle(400); await ours(g);
            assert.equal(await g.back(), true); await game(g, 'Game');
            // The row in the game's tab does without it now
            assert.deepEqual(await g.ev(`[...document.querySelectorAll('[class*="SettingsPanel_gameTab__"] [data-mwa] button')].map(b=>b.textContent)`), ['Scripts', 'Reload game']);
            const sent = JSON.parse(await g.ev(`JSON.stringify(__bench.sent.slice(${before}).map(m=>m.type))`)).filter((type) => type !== 'ping');
            assert.deepEqual(sent.filter((type) => !/guild/.test(type)), [], 'only the guild page asks');
        }),
        on('the same in Classic View', { view: 'small', page: 'combat', config: { mobileView: false } }, async (g) => {
            await g.goto('avatar'); await g.tap('Header_avatarMenu [data-mwa="settings"]'); await g.settle(600);
            await ours(g); assert.equal(await g.box('Header_avatarMenu'), null);
            assert.equal(await g.back(), true); assert.equal(await page(g), 'combat'); assert.equal(await g.back(), false);
        }),
        on('the same with the phone on its side', { view: 'land', page: 'combat' }, async (g) => {
            await g.tap('.mwa-more'); await g.settle(500); await g.tap('#mwa-sheet [data-mwa="settings"]'); await g.settle(600);
            await ours(g); assert.equal(await g.back(), true); assert.equal(await page(g), 'combat');
        }),

        on('a screen too large for Mobile View gets a note instead of the choice', { view: [1200, 1920], page: 'milking', dpr: 1, config: { mobileView: false, canFloat: false } }, async (g) => {
            await g.ev('__mwiApp.openSettings()'); await g.settle(400);
            assert.equal(await g.box('#mwa-settings .views'), null); assert.match(await g.ev(`document.getElementById('mwa-settings').innerText`), /too large for Mobile View/);
            assert.equal(await g.box(control('floating')), null);
        }),
        on('after a start without scripts the choice is the stored one', { page: 'milking', config: { mobileView: false, savedView: true } }, async (g) => {
            await g.ev('__mwiApp.openSettings()'); await g.settle(400);
            assert.equal(await g.box('#mwa-bar'), null); assert.equal(await g.ev(`document.querySelector('[name="mwa-mobileView"]:checked').value`), 'true');
            assert.match(await g.ev(`document.getElementById('mwa-settings').innerText`), /Started without scripts/);
        }),
        on('in Chinese', { page: 'milking', lang: 'zh', config: { sound: true, soundBlocked: 'volume' } }, async (g) => {
            await g.ev('__mwiApp.openSettings()'); await g.settle(400);
            assert.equal((await look(g)).chosen.join(), '应用');
            const left = (await g.ev(`document.getElementById('mwa-settings').innerText`)).replace(/Milky Way Idle|GitHub|Android|0\.0-bench/g, '').match(/[A-Za-z]{2,}/g);
            assert.equal(left, null);
        }),
    ]);
});
