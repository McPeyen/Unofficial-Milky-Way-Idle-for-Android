// What the parts of the app's own frame share: one switch, sheets that follow the finger, and the order Back closes them in.
// The game draws its chat and dialogs with React, so nothing here moves or wraps an element of the page: a sheet is the
// element where it always was, pushed off the screen with a transform.

/** Needs :has(), which came with Chrome 105. Older page views keep the game's own frame. */
const canFrame = !!(window.CSS && CSS.supports && CSS.supports('selector(:has(a))'));
const framed = () => config.frame !== false && canFrame;
/** A phone on its side. Asks for the height of the screen, because the keyboard makes any page low. */
const SIDEWAYS = matchMedia('(min-width:35rem) and (max-device-height:30rem)');
const sideways = () => framed() && SIDEWAYS.matches;

/** What lies over the page, oldest first. Back and a tap beside it close the newest. */
const layers = [];
onBack(() => { const top = layers[layers.length - 1]; if (!top || isCovered(top)) return false; top.close(); return true; });
/** A menu or dialog of the game that a sheet has opened lies over it and goes first */
const isCovered = ({ z, find }) => $$('.MuiModal-root,.MuiTooltip-popper,[class*="_modalContainer__"],[class*="_modalWrapper__"]').some((e) => !e.contains(find()) && shown(e) && layerOf(e) > z);

addStyle('mwa-frame', `
    .mwa-veil{position:fixed;inset:0;background:#08090e;opacity:0;touch-action:none}
    .mwa-grip{flex:none;display:flex;align-items:center;justify-content:center;height:1.25rem;touch-action:none}
    .mwa-grip::before{content:"";width:2.25rem;height:.25rem;border-radius:1rem;background:var(--color-midnight-100,#454771)}
`);

const VEIL = 0.62; // how dark the page behind an open sheet gets
const STIFF = 420, DAMP = 2 * Math.sqrt(STIFF); // a spring that never overshoots
const FLING = 0.9; // sheets a second: faster than this, the direction decides and not the place
const SLACK = 8; // px a finger may wander before it means something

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
    const layer = { z, find, close: () => self.close() };
    const across = () => side() === 'left' || side() === 'right', sign = () => (side() === 'bottom' || side() === 'right' ? 1 : -1);
    const size = () => { const e = find(); return (e && (across() ? e.offsetWidth : e.offsetHeight)) || 1; };

    function paint() {
        const e = find();
        if (e) {
            e.style.transform = p === 1 ? 'none' : `translate${across() ? 'X' : 'Y'}(${((1 - p) * 100 * sign()).toFixed(3)}%)`;
            e.style.visibility = p > 0 ? 'visible' : 'hidden';
            e.style.willChange = p > 0 && p < 1 ? 'transform' : '';
        }
        veil.style.opacity = p * VEIL;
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
        if (to && at < 0) layers.push(layer); else if (!to && at >= 0) layers.splice(at, 1);
        if (to) addEventListener('touchmove', move, { passive: false }); // only now: it makes the page wait before it scrolls
        cancelAnimationFrame(raf); raf = 0;
        if (calm()) rest(); else { last = performance.now(); raf = requestAnimationFrame(step); }
        veil.style.pointerEvents = to ? '' : 'none'; // what is on its way out is not in the way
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
    const begin = guard((event) => {
        if (drag?.isOurs) glide(goal);
        drag = null;
        if (event.touches.length !== 1) return;
        const sheet = find(), t = event.touches[0], opens = !goal && opener && event.target.closest && event.target.closest(opener);
        if (!sheet || !(opens || (goal && (sheet.contains(event.target) || event.target === veil) && !isCovered(layer)))) return;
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
