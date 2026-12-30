// What the parts of the app's own frame share: one switch, and sheets that follow the finger. What lies over what is told by core.js.
// The game draws its chat and dialogs with React, so nothing here moves or wraps an element of the page: a sheet is the
// element where it always was, pushed off the screen with a transform.

/** Needs :has(), which came with Chrome 105. Older page views keep the game's own frame. */
const canFrame = !!(window.CSS && CSS.supports && CSS.supports('selector(:has(a))'));
const framed = () => config.mobileView === true && canFrame;
/** A phone on its side. Asks for the height of the screen, because the keyboard makes any page low. */
const SIDEWAYS = matchMedia('(min-width:35rem) and (max-device-height:30rem)');
const sideways = () => framed() && SIDEWAYS.matches;
const hasTheatre = () => document.documentElement.classList.contains('mwa-f-theatre'); // the bar stands upright there, see theatre.js

// A sheet belongs to the page it was opened on. Whatever leads to another one, from inside it or from above, closes it.
// The market also changes its item without a new page; the window it opens over
// another page is not one, nor what is left of that window, hidden, once it is closed.
const pageNow = () => $$(`${cls('NavigationBar_active')} use,${cls('MarketplacePanel_currentItem')} use`).filter((u) => !u.closest(`${cls('_marketplaceModalContainer')},${cls('MainPanel_hidden')}`)).map((u) => u.getAttribute('href')).join();
let openedOn = '';
watch(() => { if (layers.length && pageNow() !== openedOn) for (const layer of [...layers]) layer.close(); });

addStyle('mwa-frame', `
    .mwa-veil{position:fixed;inset:0;background:#08090e;opacity:0;touch-action:none}
    .mwa-grip{flex:none;display:flex;align-items:center;justify-content:center;height:1.25rem;touch-action:none}
    .mwa-grip::before{content:"";width:2.25rem;height:.25rem;border-radius:1rem;background:var(--color-midnight-100,#454771)}
`);

// The phone's own bars run on in the colour of ours, whatever the theme makes of it, and its status bar goes while the theatre is on
let barTold;
function tellBar() {
    const theatre = hasTheatre(), ours = $('#mwa-top') || (theatre ? $('#mwa-bar') : null);
    const color = ours ? '#' + (getComputedStyle(ours).backgroundColor.match(/\d+/g) || []).slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('') : '';
    if (color + theatre !== barTold) { barTold = color + theatre; post('bar', { color, theatre }); }
}
watch(tellBar);
onConfig(() => { if (barTold === undefined) return; barTold = undefined; tellBar(); }); // the app sends its settings when it has forgotten about the page

const VEIL = 0.62; // how dark the page behind an open sheet gets
const STIFF = 420, DAMP = 2 * Math.sqrt(STIFF); // a spring that never overshoots
const FLING = 0.9; // sheets a second: faster than this, the direction decides and not the place
const SLACK = 8; // px a finger may wander before it means something
const NEARLY = 0.15; // so far open a sheet is as good as gone, and what is behind it can be touched again

/** For what follows a finger: another app, a turned phone or the keyboard cuts that short, and where it began means nothing any more */
const interrupted = [], onInterrupt = (fn) => interrupted.push(guard(fn)), interrupt = () => { for (const fn of interrupted) fn(); };
for (const type of ['blur', 'resize']) addEventListener(type, interrupt);
document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); });

/**
 * Makes an element a sheet that slides in from a side and follows the finger. Pulling it back closes it; lists inside it
 * keep scrolling until they are at their start.
 *   find       function returning the element. Asked every time, because the game may replace it.
 *   side       function returning 'bottom', 'top', 'left' or 'right' (it may change when the phone is turned)
 *   z          its z-index, the veil goes one below
 *   opener     selector: a drag from there towards the page opens it. Needs `touch-action:none`.
 *   onMove(p)  how far open it is, 0 to 1, on every frame of a movement
 *   onTurn(isOpen)  it has been opened or closed and sets off
 *   onRest(isOpen)  it has arrived
 * Call keep() when the page changed, and free() to leave no trace.
 */
function slider({ find, side = () => 'bottom', z = 170, opener, onMove, onTurn, onRest }) {
    const veil = el('div', 'mwa-veil');
    let p = 0, speed = 0, goal = 0, raf = 0, last = 0, drag = null, isFree = true;
    const layer = { find, close: () => self.close() };
    const across = () => side() === 'left' || side() === 'right', sign = () => (side() === 'bottom' || side() === 'right' ? 1 : -1);
    const size = () => { const e = find(); return (e && (across() ? e.offsetWidth : e.offsetHeight)) || 1; };

    function paint() {
        const e = find();
        if (e) {
            e.style.transform = p === 1 ? 'none' : `translate${across() ? 'X' : 'Y'}(${((1 - p) * 100 * sign()).toFixed(3)}%)`;
            e.style.visibility = p > 0 ? 'visible' : 'hidden';
            e.style.willChange = p > 0 && p < 1 ? 'transform' : '';
        }
        veil.style.opacity = p * VEIL; veil.style.pointerEvents = goal || p > NEARLY ? '' : 'none';
        if (p > 0 && !veil.isConnected) { veil.style.zIndex = z - 1; document.body.append(veil); } else if (!p) veil.remove();
        if (onMove) onMove(p);
    }
    function rest() {
        p = goal; speed = 0; paint();
        if (!goal) removeEventListener('touchmove', move, { passive: false });
        if (onRest) onRest(goal === 1);
    }
    function step(now) {
        const dt = Math.min(0.034, (now - last) / 1000); last = now;
        speed += (-STIFF * (p - goal) - DAMP * speed) * dt; p = Math.max(0, Math.min(1, p + speed * dt));
        if (Math.abs(p - goal) < 0.002 && Math.abs(speed) < 0.05) { raf = 0; rest(); return; }
        paint(); raf = requestAnimationFrame(step);
    }
    function glide(to) {
        attach();
        const isTurn = to !== goal; goal = to;
        const at = layers.indexOf(layer);
        if (to && at < 0) { if (!layers.length) openedOn = pageNow(); layers.push(layer); } else if (!to && at >= 0) layers.splice(at, 1);
        if (to) addEventListener('touchmove', move, { passive: false }); // only now: it makes the page wait before it scrolls
        cancelAnimationFrame(raf); raf = 0;
        if (calm()) rest(); else { last = performance.now(); raf = requestAnimationFrame(step); }
        if (isTurn && onTurn) onTurn(goal === 1);
    }

    const at = (t) => (across() ? [t.clientX, t.clientY] : [t.clientY, t.clientX]);
    /** Is there a list under the finger that still has something to scroll back to? */
    function scrolled(target, sheet) {
        for (let n = target; n && n !== sheet.parentElement; n = n.parentElement) {
            const start = across() ? n.scrollLeft : n.scrollTop;
            if (sign() > 0) { if (start > 0) return true; continue; }
            const isMore = across() ? start < n.scrollWidth - n.clientWidth - 1 : start < n.scrollHeight - n.clientHeight - 1;
            if (isMore && /auto|scroll/.test(getComputedStyle(n)[across() ? 'overflowX' : 'overflowY'])) return true; // others only spill over
        }
        return false;
    }
    /** Back to where it was before the finger came */
    function giveUp() { const was = drag; drag = null; if (was?.isOurs) { speed = 0; glide(goal); } }
    onInterrupt(giveUp);
    const begin = guard((event) => {
        giveUp();
        if (event.touches.length !== 1) return;
        const sheet = find(), t = event.touches[0], opens = !goal && opener && event.target.closest && event.target.closest(opener);
        if (!sheet || !(opens || (goal && (sheet.contains(event.target) || event.target === veil) && topLayer()?.own === layer))) return;
        const [main, other] = at(t);
        drag = { main, other, target: event.target, opens: !!opens, isOurs: false, from: 0, base: 0, then: main, when: event.timeStamp, isField: /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) };
        for (const type of ['touchend', 'touchcancel']) event.target.addEventListener(type, end, { passive: true }); // the window never hears of a finger whose element is gone
    });
    function move(event) {
        if (!drag || event.touches.length !== 1) return;
        const [main, other] = at(event.touches[0]), way = (main - drag.main) * sign(), aside = Math.abs(other - drag.other);
        if (!drag.isOurs) {
            if (Math.abs(way) < SLACK && aside < SLACK) return;
            const isRight = drag.opens ? way < 0 : way > 0, sheet = find();
            if (!isRight || aside > Math.abs(way) || drag.isField || !sheet || (!drag.opens && scrolled(drag.target, sheet))) { drag = null; return; }
            cancelAnimationFrame(raf); raf = 0;
            Object.assign(drag, { isOurs: true, base: main, from: p });
        }
        if (event.cancelable && !drag.opens) event.preventDefault(); // an opener has touch-action:none instead
        const to = Math.max(0, Math.min(1, drag.from - ((main - drag.base) * sign()) / size())), dt = Math.max(1, event.timeStamp - drag.when) / 1000;
        speed = speed * 0.4 + ((to - p) / dt) * 0.6; p = to; drag.then = main; drag.when = event.timeStamp;
        paint();
    }
    const end = guard((event) => {
        if (event.type === 'touchcancel') { giveUp(); return; }
        const was = drag; drag = null;
        if (!was || !was.isOurs) return;
        if (event.timeStamp - was.when > 80) speed = 0; // held still before letting go
        glide(Math.abs(speed) > FLING ? (speed > 0 ? 1 : 0) : p > 0.5 ? 1 : 0);
    });
    const openMove = (event) => { if (drag?.opens) move(event); };
    function attach() {
        if (!isFree) return;
        isFree = false;
        addEventListener('touchstart', begin, { passive: true, capture: true });
        if (opener) addEventListener('touchmove', openMove, { passive: true });
        for (const type of ['touchend', 'touchcancel']) addEventListener(type, end, { passive: true, capture: true });
    }
    veil.addEventListener('click', () => self.close());

    const self = {
        get isOpen() { return goal === 1; },
        open() { if (!goal) glide(1); },
        close() { if (goal) glide(0); },
        toggle() { glide(goal ? 0 : 1); },
        /** Puts the element where it belongs, also a new one the game has drawn in its place */
        keep() { attach(); if (!raf && !drag) paint(); },
        /** Everything back to how the game had it */
        free() {
            cancelAnimationFrame(raf); raf = 0; goal = p = speed = 0; drag = null; isFree = true;
            removeEventListener('touchstart', begin, true);
            removeEventListener('touchmove', openMove);
            for (const type of ['touchend', 'touchcancel']) removeEventListener(type, end, true);
            removeEventListener('touchmove', move, { passive: false }); veil.remove();
            const n = layers.indexOf(layer), e = find();
            if (n >= 0) layers.splice(n, 1);
            if (e) for (const name of ['transform', 'visibility', 'will-change']) e.style.removeProperty(name);
        },
    };
    return self;
}

// A sheet has to be able to hold back the page's scrolling, and as long as a finger may still scroll the browser keeps timers
// waiting, about 100 ms. The game's notes on buffs open by a timer of 0 ms that lifting the finger cancels, so over a sheet a
// quick tap would explain nothing. The game gets such a tap once more, when timers run again. Never on anything that does something.
let tapped = null;
// At the document the game listens for a touch beside its menus. One that the tap has just opened must not take the repeat for that.
for (const type of ['touchstart', 'touchend']) document.addEventListener(type, (event) => { if (event.isRepeat) event.stopImmediatePropagation(); });
addEventListener('touchstart', (event) => {
    if (!event.isTrusted) return;
    const t = event.touches[0];
    tapped = event.touches.length === 1 ? { target: event.target, when: event.timeStamp, x: t.clientX, y: t.clientY } : null;
}, { passive: true, capture: true });
addEventListener('touchend', guard((event) => {
    const was = tapped, t = event.changedTouches && event.changedTouches[0];
    if (!event.isTrusted) return;
    tapped = null;
    if (!was || !t || !framed() || event.timeStamp - was.when > 150 || Math.hypot(t.clientX - was.x, t.clientY - was.y) > SLACK) return;
    if (!was.target.closest || was.target.closest('input,textarea,select,button,a,[role="button"],[role="tab"],[role="option"],[role="menuitem"],[aria-roledescription],[class*="_dragHandle__"]') || !topLayer()) return;
    const again = (type) => { if (was.target.isConnected) was.target.dispatchEvent(Object.assign(new TouchEvent(type, { bubbles: true }), { isRepeat: true })); };
    setTimeout(() => { again('touchstart'); setTimeout(again, 20, 'touchend'); });
}), { passive: true, capture: true });
