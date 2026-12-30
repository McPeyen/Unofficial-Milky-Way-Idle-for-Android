// The chat sheet. node --test tools/bench/chat.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, shutdown } from './bench.mjs';

after(shutdown);
const all = [];
const bench = (name, options, run) => all.push([name, async () => {
    const g = await open(options);
    try { await run(g); assert.deepEqual(g.errors, []); } finally { await g.close(); }
}]);
const LIST = `document.querySelector('[class*="ChatHistory_chatHistory__"]')`, PANEL = `document.querySelector('[class*="GamePage_chatPanel__"]')`;
const state = (g) => g.ev(`(()=>{const c=__mwiApp.chat,b=document.querySelector('.mwa-chat .mwa-badge');return{isOpen:c.isOpen,unread:c.unread,hasNew:c.hasNew,badge:b&&!b.hidden?b.textContent||'dot':''}})()`);
const isOpen = (g) => g.ev('__mwiApp.chat.isOpen'), atEnd = (g) => g.ev(`(()=>{const l=${LIST};return l.scrollHeight-l.scrollTop-l.clientHeight<3})()`);
const isUp = (g, want = true) => g.until(want ? `${PANEL}.style.transform==='none'` : `${PANEL}.style.visibility==='hidden'`, 2000);
const show = async (g) => { await g.tap('.mwa-chat'); await isUp(g); }, hide = async (g) => { await g.back(); await isUp(g, false); };
const talk = (g, n = 60, from = 0) => g.ev(`for(let i=${from};i<${from + n};i++)__bench.chat('general','line '+i+(i%7?'':' with quite a lot of words in it, so that it has to wrap somewhere'),{cId:2001+i%5,sName:'Player'+i%5})`);
const say = async (g, channel, text, more = {}) => { await g.ev(`__bench.chat(${JSON.stringify(channel)},${JSON.stringify(text)},${JSON.stringify(more)})`); await g.settle(30); };
const sentTypes = (g) => g.ev(`[...new Set(__bench.sent.map(m=>m.type))].filter(t=>t!=='ping')`);

for (const view of ['phone', 'small']) bench(`${view}: the sheet opens, closes and gives its room to the page`, { view, page: 'milking' }, async (g) => {
    const bar = await g.box('#mwa-bar'), page = await g.box('GamePage_mainPanel');
    assert.equal(await g.ev(`getComputedStyle(${PANEL}).visibility`), 'hidden');
    assert.ok(Math.abs(page.y + page.h - bar.y) < 1, 'the page reaches the bar');
    await talk(g);
    await show(g);
    const panel = await g.box('GamePage_chatPanel'), field = await g.box('Chat_chatInputContainer'), tab = await g.box('GamePage_chatPanel [role="tab"]'), fold = await g.box('GamePage_chatPanel TabsComponent_expandCollapseButton');
    assert.ok(Math.abs(panel.h / g.height - 0.72) < 0.01 && Math.abs(panel.y + panel.h - bar.y) < 1, JSON.stringify(panel));
    assert.ok(bar.y - field.y - field.h < 10 && field.h === 36 && tab.h >= 44 && fold.h >= 44 && fold.w >= 44, JSON.stringify([field, tab, fold]));
    assert.ok(parseFloat(await g.ev(`getComputedStyle(${LIST}).fontSize`)) >= 11);
    assert.ok(await atEnd(g));
    await g.tap('.mwa-chat'); await isUp(g, false);
    await show(g); await g.tap('GamePage_chatPanel TabsComponent_expandCollapseButton'); await isUp(g, false);
    assert.equal(await g.ev(`!!document.querySelector('[class*="GamePage_chatCollapsed__"]')`), false);
    await show(g); await g.tap([g.width / 2, 60]); await isUp(g, false);
    await show(g); assert.equal(await g.back(), true); await isUp(g, false);
    assert.equal(await g.back(), false);
    // By finger: up from the button, down by the grip and by the tabs; a short pull springs back; the list only scrolls
    const button = await g.box('.mwa-chat'), at = [button.x + button.w / 2, button.y + button.h / 2];
    await g.swipe(at, [at[0], at[1] - 330]); await isUp(g);
    await g.swipe([g.width / 2, panel.y + 9], [g.width / 2, panel.y + 60], { ms: 300 }); await g.settle(400); assert.ok(await isOpen(g));
    await g.swipe([g.width / 2, panel.y + 200], [g.width / 2, panel.y + 340]); await g.settle(300);
    assert.ok(await isOpen(g) && !await atEnd(g), 'the list scrolls');
    await g.swipe([g.width / 2, panel.y + 9], [g.width / 2, g.height - 80]); await isUp(g, false);
    await g.swipe(at, [at[0], at[1] - 330]); await isUp(g);
    assert.ok(await atEnd(g), 'back at the newest line');
    await g.swipe([tab.x + 20, tab.y + 20], [tab.x + 20, g.height - 80]); await isUp(g, false);
    assert.equal(await g.ev(`document.querySelectorAll('.mwa-veil').length`), 0);
    // The other buttons of the bar go where they say
    await show(g); await g.tap('#mwa-bar button:nth-child(3)'); await isUp(g, false);
    assert.deepEqual(await sentTypes(g), []);
});

const early = { id: 5001, chan: '/chat_channel_types/whisper', cId: 2003, sName: 'Pip', rId: 1001, rName: 'Benchy', gm: 'standard', icon: '', specIcon: '', color: '', m: 'are you there?', isSystemMessage: false, isModMessage: false, linksMetadata: '', t: new Date().toISOString() };
bench('unread: whispers and mentions as a number, the rest as a dot', { view: 'phone', page: 'milking', patch: { whisperChatHistory: [early] } }, async (g) => {
    await g.ev(`window.told=[];addEventListener('mwa-chat',(e)=>told.push(e.detail))`);
    assert.deepEqual(await state(g), { isOpen: false, unread: 1, hasNew: false, badge: '1' }, 'a whisper from before the start');
    await show(g); await hide(g);
    assert.deepEqual(await state(g), { isOpen: false, unread: 0, hasNew: false, badge: '' });
    const ME = await g.ev(`+new URLSearchParams(location.search).get('characterId')`);
    const none = async (...message) => { const before = await state(g); await say(g, ...message); assert.deepEqual(await state(g), before, message.join()); };
    await none('general', 'my own @Benchy', { cId: ME, sName: 'Benchy' });
    await none('general', 'systemMessages.x', { isSystemMessage: true, cId: 0 });
    await none('chinese', 'a channel the player does not have, @Benchy');
    await none('moderator', '@Benchy');
    await none('general', 'for someone else', { isModMessage: true, rId: 5555 });
    await g.say({ type: 'character_blocks_updated', blockedCharacterMap: { 2777: { id: 2777, name: 'Troll' } } });
    await none('whisper', 'let me in', { cId: 2777, sName: 'Troll' });
    await say(g, 'trade', 'selling milk'); assert.equal((await state(g)).badge, 'dot');
    await none('general', 'talking about @Benchytwo');
    await say(g, 'trade', 'hi @benchy, still there?'); assert.equal((await state(g)).badge, '1');
    await say(g, 'whisper', 'psst'); assert.deepEqual(await state(g), { isOpen: false, unread: 2, hasNew: true, badge: '2' });
    await g.settle(400); // it slides in
    const bar = await g.box('#mwa-bar'), line = await g.box('#mwa-whisper');
    assert.ok(line.y + line.h < bar.y && line.h >= 44, JSON.stringify(line));
    // A message taken back does not count any more
    await say(g, 'party', '@Benchy oops', { id: 7777 }); assert.equal((await state(g)).unread, 3);
    await g.say({ type: 'chat_message_updated', message: { id: 7777, chan: '/chat_channel_types/party', isDeleted: true, m: '@Benchy oops', t: new Date().toISOString() } });
    await g.settle(50); assert.equal((await state(g)).unread, 2);
    // The line opens that chat, the game's own badges are still there, and what comes in now is in view
    assert.equal(await g.ev(`[...${PANEL}.querySelectorAll('[role="tab"]')].at(-1).querySelector('.MuiBadge-badge').textContent>0`), true);
    await g.tap('#mwa-whisper'); await isUp(g);
    assert.deepEqual(await state(g), { isOpen: true, unread: 0, hasNew: false, badge: '' });
    assert.equal(await g.ev(`${PANEL}.querySelector('[aria-selected="true"]').textContent.startsWith('Whisper')`), true);
    await say(g, 'whisper', 'and another'); assert.equal((await state(g)).unread, 0);
    assert.ok((await g.ev(`${LIST}.textContent`)).includes('and another') && await atEnd(g));
    assert.ok((await g.ev('told')).some((d) => d.unread === 2 && !d.isOpen) && (await g.ev('told')).at(-1).isOpen);
    // The setting of a channel applies at once
    await hide(g);
    await g.say({ type: 'setting_updated', characterSetting: { showGlobalChat: true, showIroncowChat: true, showTradeChat: false, showRecruitChat: true, showBeginnerChat: true, showHelpChat: true, languageChannelHrid: '/chat_channel_types/english', hideWhisperChatTip: true, hideGlobalChatTip: true } });
    await none('trade', '@Benchy');
    await g.until(`!document.getElementById('mwa-whisper')`, 7000);
});

bench('keyboard: the field sits on it, the last lines stay, and the sheet too', { view: 'phone', page: 'milking' }, async (g) => {
    await talk(g); await show(g);
    await g.keyboard(true);
    let field = await g.box('Chat_chatInputContainer'), height = await g.ev('innerHeight');
    assert.ok(height - field.y - field.h < 10, JSON.stringify([field, height]));
    assert.ok(await atEnd(g)); assert.ok((await g.box('ChatHistory_chatHistory')).h > 180);
    await talk(g, 3, 60); await g.settle(); assert.ok(await atEnd(g));
    await g.keyboard(false);
    assert.ok(await isOpen(g) && await atEnd(g));
    // Reading older lines: neither new ones nor the keyboard pull the list down. Past 100 the game drops the oldest.
    await talk(g, 60, 63); await g.settle();
    const top = `(()=>{const l=${LIST},y=l.getBoundingClientRect().top+4;return [...l.children].find(e=>e.getBoundingClientRect().bottom>y).textContent})()`;
    await g.ev(`${LIST}.scrollTop=${LIST}.scrollHeight*.5`); await g.settle();
    const line = await g.ev(top);
    await talk(g, 6, 123); await g.settle(); assert.equal(await g.ev(top), line);
    await g.keyboard(true); assert.equal(await g.ev(top), line); await g.keyboard(false); assert.equal(await g.ev(top), line);
});

bench('what the chat opens lies over it, and goes first with Back', { view: 'phone', page: 'milking' }, async (g) => {
    await say(g, 'general', 'look {{0}}', { linksMetadata: JSON.stringify([{ linkType: '/chat_link_types/item', itemHrid: '/items/holy_milk', itemCount: 3 }]) });
    await show(g);
    const onTop = (sel) => g.ev(`(()=>{const e=[...document.querySelectorAll('${sel}')].find(e=>e.getBoundingClientRect().height);if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`);
    await g.tap('ChatMessage_clickable'); await g.settle(300);
    assert.ok(await onTop('[class*="ChatMessage_nameActionMenu__"]'));
    assert.equal(await g.back(), true); await g.settle(300);
    assert.ok(await isOpen(g) && !await g.ev(`!!document.querySelector('[class*="ChatMessage_nameActionMenu__"]')`));
    await g.tap('ChatMessage_linkContainer Item_clickable'); await g.settle(300);
    assert.ok(await onTop('.MuiTooltip-popper'));
    // Its link to the market opens a window over the chat. On the market's own page it leads away from the chat.
    const market = async () => { await g.ev(`[...document.querySelectorAll('.MuiTooltip-popper button')].find(b=>/market/i.test(b.textContent)).click()`); await g.settle(400); };
    await market();
    assert.ok(await onTop('[class*="MainPanel_marketplaceModal__"]') && await isOpen(g));
    assert.equal(await g.back(), true); await g.settle(300);
    assert.ok(await isOpen(g) && !await g.box('MainPanel_marketplaceModal'));
    await hide(g); await g.goto('marketplace');
    await g.ev(`[...document.querySelectorAll('button')].find(b=>b.textContent==='View All Items')?.click()`); await g.settle(); await show(g);
    await g.tap('ChatMessage_linkContainer Item_clickable'); await g.settle(300); await market();
    await isUp(g, false);
    assert.ok(await g.box('MarketplacePanel_marketplacePanel'));
    // "Whisper" in a player's profile and the like write into the field: the sheet comes by itself, ready to type
    await g.ev(`(()=>{const f=document.querySelector('[class*="Chat_chatInput__"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,'/w Pip ');f.dispatchEvent(new Event('input',{bubbles:true}));document.body.append(document.createElement('u'))})()`);
    await isUp(g); await g.settle(100);
    assert.ok(await g.ev(`document.activeElement===document.querySelector('[class*="Chat_chatInput__"]')`));
    await hide(g); await g.settle(500);
    assert.equal(await isOpen(g), false, 'a text left in the field does not open it again');
});

for (const folded of [false, true]) bench(`the switch puts the game's chat back as it was, ${folded ? 'folded' : 'unfolded'}`, { view: 'phone', page: 'milking', storage: { isChatCollapsed: folded ? 'collapsed' : 'expanded' } }, async (g) => {
    const PARTS = ['GamePage_mainPanel', 'GamePage_chatPanel', '#mwa-bar'], boxes = async (x) => JSON.stringify(await Promise.all(PARTS.map((p) => x.box(p))));
    const isFolded = () => g.ev(`!!document.querySelector('[class*="GamePage_chatCollapsed__"]')`);
    assert.equal(await isFolded(), false);
    await show(g); assert.ok(await g.box('Chat_chatInputContainer'));
    await g.configure({ mobileView: false }); await g.settle(300);
    const off = await boxes(g);
    assert.equal(await isFolded(), folded);
    assert.equal(await g.ev(`${PANEL}.style.transform+${PANEL}.style.visibility+${PANEL}.style.willChange+localStorage.getItem('isChatCollapsed')+localStorage.getItem('mwi_app_chat_folded')+document.querySelectorAll('.mwa-veil,#mwa-whisper,.mwa-chat').length`), (folded ? 'collapsed' : 'expanded') + 'null0');
    await g.ev(`document.querySelector('[class*="GamePage_chatPanel__"] [class*="TabsComponent_expandCollapseButton__"]').click()`); await g.settle();
    assert.equal(await isFolded(), !folded, 'the game\'s own arrow folds it as before');
    await g.ev(`document.querySelector('[class*="GamePage_chatPanel__"] [class*="TabsComponent_expandCollapseButton__"]').click()`); await g.settle();
    assert.equal(await boxes(g), off);
    await g.configure({ mobileView: true }); await g.settle(300);
    await show(g); assert.ok(await g.box('ChatHistory_chatHistory'));
});

bench('on its side the sheet comes from the right', { view: 'land', page: 'milking' }, async (g) => {
    assert.equal(await g.ev(`document.documentElement.classList.contains('mwa-f-chat')`), await g.ev(`document.documentElement.classList.contains('mwa-f-theatre')`), 'only with the button of the theatre');
    await g.ev(`document.documentElement.classList.add('mwa-f-theatre');document.body.append(document.createElement('u'))`);
    await g.until(`document.documentElement.classList.contains('mwa-f-chat')`);
    await talk(g); await g.ev('__mwiApp.chat.toggle()'); await isUp(g);
    const panel = await g.box('GamePage_chatPanel');
    assert.ok(panel.y === 0 && panel.h === g.height && Math.abs(panel.x + panel.w - g.width) < 1 && panel.w >= 360 && panel.w < g.width / 2, JSON.stringify(panel));
    assert.ok(await atEnd(g));
    await g.keyboard(true);
    const field = await g.box('Chat_chatInputContainer');
    assert.ok(await g.ev('innerHeight') - field.y - field.h < 12 && field.h === 36 && (await g.box('ChatHistory_chatHistory')).h > 90 && await atEnd(g), JSON.stringify(field));
    await g.keyboard(false);
    await g.swipe([panel.x + 60, 200], [g.width - 20, 205]); await isUp(g, false);
});

bench('wide screens keep the game\'s chat', { view: 'tablet', page: 'milking' }, async (g) => {
    const parts = async (x) => JSON.stringify(await Promise.all(['GamePage_mainPanel', 'GamePage_chatPanel', 'Chat_chatInputContainer', 'ChatHistory_chatHistory'].map((p) => x.box(p))));
    for (const view of ['tablet', 'fold']) {
        await g.turn(view); await g.configure({ mobileView: true });
        const now = await parts(g);
        assert.equal(await g.ev(`document.documentElement.classList.contains('mwa-f-chat')`), false);
        await g.configure({ mobileView: false }); assert.equal(await parts(g), now);
    }
    await say(g, 'whisper', 'psst'); assert.ok(!await g.box('#mwa-whisper'));
    // Folded together, the phone is narrow: from here on it is a sheet, and nothing the player has seen counts
    await g.configure({ mobileView: true }); await g.turn('phone'); await g.settle(300);
    assert.deepEqual(await state(g), { isOpen: false, unread: 0, hasNew: false, badge: '' });
    await show(g);
});

test('the chat as a sheet', { concurrency: 3 }, (t) => Promise.all(all.map(([name, run]) => t.test(name, run))));
