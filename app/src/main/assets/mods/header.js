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
    const isRunning = /ProgressBar_active__/.test(fill.className) && ms > 0, motion = isRunning && fill.getAnimations()[0];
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

function readStatus() {
    const head = $(cls('Header_header')), name = head && $(cls('Header_displayName'), head);
    if (!name) return;
    // Scripts add their own texts to the name. The game's is the bare one.
    const label = [...name.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('') || name.textContent;
    const now = app.running && app.running(), idle = now ? !now.action : !$(cls('Header_stopButtonContainer'), head);
    const box = $(cls('Header_progressBarContainer'), head), icon = $(`${cls('Header_icon')} use`, head);
    const life = box && $(cls('HitpointsBar_hpValue'), box), hp = life && /(\d+)\D+(\d+)/.exec(life.textContent);
    const next = {
        avatar: $$(`${cls('Header_avatar')} use`, head).map((u) => ({ href: hrefOf(u), small: !!u.closest(cls('FullAvatar_frameCanvas')) })),
        action: idle ? '' : label.replace(COUNT, '').trim(), icon: !idle && icon ? hrefOf(icon) : '',
        progress: idle || hp || !box ? null : progressOf(box), endsAt: null, queued: now ? now.waiting : 0, idle,
        hp: hp ? { now: +hp[1], max: +hp[2] } : null, coins,
        news: !!$(`${cls('Header_task')}:is(${cls('Header_completed')},${cls('Header_new')})`, head),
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
/** Lets a bar (full width, transform-origin left) run along with status.progress. One animation per turn, no work in between. */
const barRuns = new WeakMap();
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
