// The one-line header on upright phones, and what the character is doing right now for every part of the frame.
// The game's own header stays in the page and is only read: it tells what runs, the messages tell how much is left.

/**
 * app.status(), and the event `mwa-status` on window with the same object as `detail` when something in it changed:
 *   avatar    layers of the picture, back to front: [{ href, small }]; avatarPicture() draws them
 *   action    name of the running action in the game's language, '' when idle
 *   icon      sprite of its skill, '' when it has none
 *   progress  { from, ms } one turn of the action, on the clock of Date.now(); { value } from 0 to 1 when the game counts it
 *             itself; null when there is nothing to show. runBar() draws it
 *   endsAt    when the running action ends, on the clock of Date.now(); null without an end
 *   queued    how many actions wait behind it
 *   idle      nothing is running
 *   hp        { now, max } in a fight, otherwise null
 *   coins     null until known
 *   news      a task is done or a new message waits in the header
 */
let status = { avatar: [], action: '', icon: '', progress: null, endsAt: null, queued: 0, idle: false, hp: null, coins: null, news: false };
let coins = null, statusTimer = 0;
app.status = () => status;
function readLater() { if (!statusTimer) statusTimer = setTimeout(guard(() => { statusTimer = 0; readStatus(); }), 120); }

const COIN = /::\/item_locations\/inventory::\/items\/coin::0$/;
const countCoins = (rows) => { const row = (rows || []).find((i) => COIN.test(i.hash)); if (row) { coins = row.count; readLater(); } };
onMessage('init_character_data', (m) => { coins = 0; countCoins(m.characterItems); });
for (const type of ['action_completed', 'items_updated']) onMessage(type, (m) => countCoins(m.endCharacterItems));

const hrefOf = (use) => use.getAttribute('href') || use.getAttribute('xlink:href') || '';
const UNITS = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
const COUNT = /\s*\(([\d.,]+)([KMBT]?)\)\s*$/; // the game puts what is left behind the name, cut by the material at hand

let turn = { bar: null, progress: null }; // the game draws a new bar for every turn, so one look at each is enough
function progressOf(box) {
    const fill = $(cls('ProgressBar_innerBar'), box);
    if (!fill) return null;
    if (/staticProgress__/.test(fill.className)) return { value: parseFloat(fill.style.width) / 100 || 0 };
    if (fill === turn.bar) return turn.progress;
    const ms = parseFloat(fill.closest(cls('ProgressBar_progressBar')).style.getPropertyValue('--duration')) * 1000;
    const isRunning = /ProgressBar_active__/.test(fill.className) && ms > 0, motion = isRunning && fill.getAnimations?.()[0];
    turn = { bar: fill, progress: isRunning ? { from: Math.round(Date.now() - ((motion && motion.currentTime) || 0)), ms } : null };
    return turn.progress;
}

function endOf(label, progress, now) {
    const shownLeft = COUNT.exec(label);
    if (!now || !now.action || !now.rate || !shownLeft) return null;
    const { action, rate } = now, goal = action.hasMaxCount ? action.maxCount - action.currentCount : Infinity;
    const text = parseFloat(shownLeft[1].replace(/,/g, '')) * (UNITS[shownLeft[2]] || 1), left = goal < text * 1.02 ? goal : text;
    if (!(left > 0)) return null;
    const { from, ms } = progress && progress.ms ? progress : { from: now.started, ms: rate.ms };
    return Math.round(from + Math.max(1, left / (1 + rate.efficiency)) * ms);
}

/** The game's own picture of the character: background, avatar, costume and frame */
const avatarLayers = () => $$(`${cls('Header_header')} ${cls('Header_avatar')} use`).map((u) => ({ href: hrefOf(u), small: !!u.closest(cls('FullAvatar_frameCanvas')) }));

function readStatus() {
    const head = $(cls('Header_header')), name = head && $(cls('Header_displayName'), head);
    if (!name) return;
    // Scripts add their own texts to the name. The game's is the bare one.
    const label = [...name.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('') || name.textContent;
    const now = runningNow(), idle = now ? !now.action : !$(cls('Header_stopButtonContainer'), head);
    const box = $(cls('Header_progressBarContainer'), head), icon = $(`${cls('Header_icon')} use`, head);
    const life = box && $(cls('HitpointsBar_hpValue'), box), hp = life && /(\d+)\D+(\d+)/.exec(life.textContent);
    const next = {
        avatar: avatarLayers(),
        action: idle ? '' : label.replace(COUNT, '').trim(), icon: !idle && icon ? hrefOf(icon) : '',
        progress: idle || hp || !box ? null : progressOf(box), endsAt: null, queued: now ? now.waiting : 0, idle,
        hp: hp ? { now: +hp[1], max: +hp[2] } : null, coins,
        news: !!$(['Header_completed', 'Header_new'].map((c) => cls('Header_task') + cls(c)).join(), head),
    };
    if (!idle) next.endsAt = endOf(label, next.progress, now);
    // Each turn moves the end by a breath. That is not news.
    if (next.action === status.action && next.endsAt && Math.abs(next.endsAt - status.endsAt) < 2000) next.endsAt = status.endsAt;
    if (JSON.stringify(next) === JSON.stringify(status)) return;
    status = next;
    window.dispatchEvent(new CustomEvent('mwa-status', { detail: status }));
}

// Texts in the header change without a new element, which the shared observer does not see
let readFrom = null, headerEyes = null;
watch(() => {
    const at = $(cls('Header_header'));
    if (at === readFrom) return;
    if (headerEyes) headerEyes.disconnect();
    readFrom = at;
    if (!at) return;
    headerEyes = new MutationObserver(readLater);
    headerEyes.observe(at, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'href', 'style'] });
    readLater();
});

/** "8h 12m", as the game writes it, but only as exact as somebody wants to know at a glance */
function leftText(endsAt) {
    const s = Math.max(0, Math.round((endsAt - Date.now()) / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m` : `${s}s`;
}
/** Large numbers as the game shortens them */
function shortCount(n) {
    for (const [unit, size, from] of [['T', 1e12, 1e13], ['B', 1e9, 1e10], ['M', 1e6, 1e7], ['K', 1e3, 1e5]]) if (n >= from) return Math.floor(n / size) + unit;
    return Math.floor(n).toLocaleString('en-US');
}
function avatarPicture(layers) {
    const box = el('span', 'mwa-avatar');
    for (const { href, small } of layers) box.append(spriteIcon(href, small ? 'small' : 'whole'));
    return box;
}
const barRuns = new WeakMap();
/** Lets a bar (full width, transform-origin left) run along with status.progress. One animation per turn, no work in between. */
function runBar(fill, progress) {
    const key = JSON.stringify(progress);
    if (barRuns.get(fill) === key) return;
    barRuns.set(fill, key);
    for (const a of fill.getAnimations()) a.cancel();
    fill.style.transform = `scaleX(${(progress && progress.value) || 0})`;
    if (!progress || !progress.ms) return;
    const run = fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: progress.ms, fill: 'forwards', easing: calm() ? `steps(${Math.max(1, Math.round(progress.ms / 1000))})` : 'linear' });
    run.currentTime = Math.min(progress.ms, Date.now() - progress.from);
}
addStyle('mwa-status', `
    .mwa-avatar{position:relative;display:block;width:2rem;height:2rem;overflow:hidden;border-radius:.375rem;background:var(--color-midnight-500,#2c2e45)}
    .mwa-avatar svg{position:absolute;inset:0;width:100%;height:100%}
    .mwa-avatar svg.small{inset:11.5%;width:77%;height:77%}
`);

// ── the line ──
// At rest the game's header lies invisible under the line, so that its menus and scripts find it where they expect it.
// The slider only moves it while it opens and closes.
const HEAD = cls('Header_header'), QUEST = cls('QuestModal_open');
const inHead = (stem) => `html.mwa-f-head ${HEAD.repeat(6)} ${cls(stem)}`; // the game's own rules go six classes deep
addStyle('mwa-top-style', `
    html.mwa-f-head{--mwa-top:2.75rem}
    html.mwa-f-head ${cls('GamePage_headerPanel')}{flex:none;height:var(--mwa-top)}
    #mwa-top{position:fixed;top:0;left:0;right:0;height:2.75rem;z-index:150;box-sizing:border-box;display:flex;align-items:stretch;background:var(--color-midnight-700,#20212f);color:var(--color-neutral-100,#e7e7e7);font:500 .875rem/1 Roboto,sans-serif;touch-action:none}
    #mwa-top button{all:unset;box-sizing:border-box;display:flex;align-items:center;min-width:2.75rem;-webkit-tap-highlight-color:transparent;transition:opacity .12s}
    #mwa-top button:active{opacity:.6}
    #mwa-top button:focus-visible{outline:2px solid var(--color-space-400,#768ae2);outline-offset:-2px;border-radius:.375rem}
    #mwa-top .face{flex:none;justify-content:center;position:relative;width:3rem}
    #mwa-top .news{position:absolute;top:.25rem;right:.25rem;width:.5rem;height:.5rem;border-radius:50%;background:var(--color-orange-550,#ee9a1d);box-shadow:0 0 0 2px var(--color-midnight-700,#20212f)}
    #mwa-top .run{flex:1;min-width:0;gap:.375rem;padding:0 .25rem}
    #mwa-top .mwa-icon{flex:none;width:1.125rem;height:1.125rem}
    #mwa-top b{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;line-height:1.4}
    #mwa-top span:not(.mwa-avatar){flex:none;white-space:nowrap;font-size:.8125rem;font-variant-numeric:tabular-nums;color:var(--color-neutral-400,#a1a1a1)}
    #mwa-top .left{margin-left:auto}
    #mwa-top span.hp{color:var(--color-hitpoints,#44d0ad)}
    #mwa-top .queue{padding:.1875rem .3125rem;border-radius:.375rem;background:var(--color-midnight-500,#2c2e45);font-size:.6875rem;color:var(--color-neutral-100,#e7e7e7)}
    #mwa-top .purse{flex:none;gap:.25rem;padding:0 .75rem 0 .375rem;justify-content:flex-end}
    #mwa-top .purse .mwa-icon{width:1rem;height:1rem}
    #mwa-top .idle b{color:var(--color-orange-550,#ee9a1d)}
    #mwa-top [hidden]{display:none}
    #mwa-top .rail{position:absolute;left:0;right:0;bottom:0;height:2px;overflow:hidden;background:var(--color-midnight-400,#323450);pointer-events:none}
    #mwa-top .rail i{display:block;height:100%;background:var(--color-space-400,#768ae2);transform:scaleX(0);transform-origin:left}
    #mwa-top .rail.life i{background:var(--color-hitpoints,#44d0ad)}

    html.mwa-f-head ${HEAD}{position:fixed;top:0;left:0;right:0;z-index:149;box-sizing:border-box;width:auto;min-height:0;max-height:82%;overflow:auto;overscroll-behavior:contain;padding:.75rem .75rem 0;display:flex;flex-direction:column;gap:.75rem;background:var(--color-midnight-700,#20212f);border-radius:0 0 1rem 1rem}
    html.mwa-head-open ${HEAD}{z-index:170}
    html.mwa-f-head:not(.mwa-head-open) ${HEAD}{transform:none!important;visibility:hidden!important}
    html.mwa-f-head ${HEAD}:has(>${QUEST}){z-index:300}
    html.mwa-f-head ${HEAD}>${QUEST}{position:fixed;inset:0;visibility:visible}
    html.mwa-f-head ${HEAD}::after{content:"";flex:none;align-self:center;width:2.25rem;height:.25rem;margin-bottom:.5rem;border-radius:1rem;background:var(--color-midnight-100,#454771)}
    html.mwa-f-head ${HEAD}>:is(${cls('Header_leftHeader')},${cls('Header_rightHeader')}){--font-size-xs:.6875rem;--font-size-sm:.8125rem;--font-size-base:.875rem;--font-size-md:1rem;--spacing-xs:.375rem;--spacing-lg-plus:1.25rem;--spacing-2xl-plus:2.75rem;--item-size-normal:2.75rem;flex:none;width:100%;max-width:none;min-width:0}
    ${inHead('Header_rightHeader')}{order:-1;flex-direction:row;align-items:flex-start;gap:.5rem}
    ${inHead('Header_characterInfo')}{flex:1 1 0;min-width:0;width:auto;flex-direction:row-reverse;align-items:flex-start;justify-content:flex-end;gap:.625rem}
    ${inHead('Header_info')}{min-width:0;align-items:flex-start}
    ${inHead('Header_questInfo')}{flex:0 1 auto;width:auto;margin:0}
    ${inHead('Header_quest')}{min-width:8rem;max-width:10rem}
    ${inHead('Header_task')}{border-color:var(--color-midnight-300,#393a5b);background:var(--color-midnight-600,#26273a)}
    ${inHead('Header_actionInfo')}{flex-direction:column;gap:.75rem}
    ${inHead('Header_myActions')}{width:100%;align-items:flex-end;gap:.5rem}
    ${inHead('Header_actionName')}{flex-wrap:nowrap;height:auto}
    ${inHead('Header_displayName')}{flex:1;white-space:normal}
    ${inHead('Header_currentAction')}{flex:1;min-width:0;width:auto;max-width:none;margin:0}
    ${inHead('Header_progressBarAndButton')}{height:2.75rem}
    ${inHead('HitpointsBar_hitpointsBar')},${inHead('ManapointsBar_manapointsBar')}{height:1.375rem}
    ${inHead('Header_stopButtonContainer')}{width:4.5rem}
    ${inHead('Header_stopButtonContainer')} button{height:2.75rem}
    ${inHead('QueuedActions_queuedActions')}{min-height:2.75rem;display:grid;align-content:center;box-sizing:border-box}
    html.mwa-f-head .mwi-appended-stats,html.mwa-f-head :is(.mwi-networth-header,.mwi-market-order-totals){font-size:.6875rem!important}
    html.mwa-f-head:not(.mwa-head-open) ${cls('Header_characterInfo')}>div:has(>${cls('Header_avatar')}){position:fixed;top:.375rem;left:.5rem;width:2rem;height:2rem;overflow:hidden}
    html.mwa-f-head:not(.mwa-head-open) ${cls('Header_lootContainer')}{position:fixed;top:3rem;left:3rem;width:auto;margin:0;visibility:visible}
`);

let top44 = null, topTimer = 0, coinIcon = '';
const setText = (e, text) => { if (e.textContent !== text) e.textContent = text; e.hidden = !text; };

function drawTop() {
    clearTimeout(topTimer);
    if (!top44) return;
    const { face, run, name, left, hp, queue, purse, amount, rail, fill } = top44, s = status, pictures = JSON.stringify(s.avatar);
    if (face.dataset.of !== pictures) { face.dataset.of = pictures; refill(face, avatarPicture(s.avatar), top44.news); }
    top44.news.hidden = !s.news;
    if (run.dataset.icon !== s.icon) { run.dataset.icon = s.icon; $('.mwa-icon', run)?.remove(); if (s.icon) run.prepend(spriteIcon(s.icon)); }
    run.classList.toggle('idle', s.idle);
    setText(name, s.idle ? T('Idle', '空闲') : s.action);
    const time = s.endsAt ? leftText(s.endsAt) : '';
    setText(left, time);
    setText(hp, s.hp ? s.hp.now.toLocaleString('en-US') : '');
    setText(queue, s.queued ? '+' + s.queued : '');
    setText(amount, s.coins === null ? '' : shortCount(s.coins));
    if (!coinIcon) {
        const use = $('use[href*="/items_sprite"]');
        if (use) { coinIcon = hrefOf(use).split('#')[0] + '#coin'; purse.prepend(spriteIcon(coinIcon)); }
    }
    run.setAttribute('aria-label', s.idle ? T('Idle. Open the skill used last', '空闲。打开上次使用的技能')
        : [s.action, time && T(time + ' left', '剩余 ' + time), s.queued && T(s.queued + ' waiting', s.queued + ' 个排队中')].filter(Boolean).join(T(', ', '，')) + T('. Show everything', '。显示全部'));
    purse.setAttribute('aria-label', (s.coins === null ? '' : T(amount.textContent + ' coins. ', amount.textContent + ' 金币。')) + T('Show the full header', '显示完整顶栏'));
    rail.classList.toggle('life', !!s.hp);
    runBar(fill, s.hp ? { value: Math.min(1, s.hp.now / (s.hp.max || 1)) } : s.progress);
    if (!time || document.hidden) return;
    const rest = s.endsAt - Date.now();
    if (rest > 0) topTimer = setTimeout(guard(drawTop), rest < 60000 ? 1000 : (rest % 60000) + 600);
}

const head = slider({
    find: () => $(HEAD), side: () => 'top', z: 170, opener: '#mwa-top',
    onMove: (p) => document.documentElement.classList.toggle('mwa-head-open', p > 0),
    // A slow pull brings up the game's tooltip for what is under the finger, and it would stay behind
    onRest: (isOpen) => { if (!isOpen) for (const layer of openLayers()) if (layer.isNote) closeLayer(layer); },
});
/** A choice in the character's menu opens a window over the header, or leads away, at times to the page that is open already */
const closeAfterMenu = (sheet) => document.addEventListener('click', guard((event) => {
    if (sheet.isOpen && event.target.closest && event.target.closest(`${cls('Header_avatarMenu')} button`)) setTimeout(guard(() => { if (topLayer()?.own) sheet.close(); }), 300);
}), true);
closeAfterMenu(head);

function openLastSkill() {
    const entries = navEntries(), entry = entries.find((e) => e.key === lastSkill) || entries.find((e) => SKILLS.includes(e.key));
    if (entry) go(entry);
}
function buildTop() {
    const bar = el('div'), face = el('button', 'face'), run = el('button', 'run'), purse = el('button', 'purse'), rail = el('div', 'rail'), fill = el('i');
    bar.id = 'mwa-top';
    for (const b of [face, run, purse]) b.type = 'button';
    face.setAttribute('aria-label', T('Character menu', '角色菜单'));
    top44 = { bar, face, run, purse, rail, fill, news: el('i', 'news'), name: el('b'), left: el('span', 'left'), hp: el('span', 'left hp'), queue: el('span', 'queue'), amount: el('span') };
    run.append(top44.name, top44.left, top44.hp, top44.queue);
    purse.append(top44.amount);
    rail.append(fill);
    bar.append(face, run, purse, rail);
    face.addEventListener('click', guard(() => { buzz('tap'); press($(cls('Header_avatar'))); }));
    run.addEventListener('click', guard(() => { if (status.idle) openLastSkill(); else { buzz('tap'); head.open(); } }));
    purse.addEventListener('click', guard(() => { buzz('tap'); head.open(); }));
}
const headPart = feature('head', {
    when: () => framed() && NARROW.matches && !sideways() && !!$(cls('GamePage_gamePanel')),
    needs: { panel: cls('GamePage_headerPanel'), header: HEAD, name: cls('Header_displayName'), avatar: cls('Header_avatar') },
    on: buildTop,
    update() {
        if (!top44.bar.isConnected) { document.body.append(top44.bar); drawTop(); }
        if (!coinIcon && $('use[href*="/items_sprite"]')) drawTop();
        head.keep();
    },
    off() {
        clearTimeout(topTimer);
        head.free();
        document.documentElement.classList.remove('mwa-head-open');
        top44?.bar.remove();
        top44 = null;
    },
});
addEventListener('mwa-status', guard(drawTop));
addEventListener('resize', headPart);
document.addEventListener('visibilitychange', guard(drawTop));
