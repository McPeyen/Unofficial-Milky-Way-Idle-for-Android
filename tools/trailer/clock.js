// Runs in the page before the game. Every timer, animation frame and CSS or script animation goes by V.now, so the page
// can be taken one sixtieth of a second further, photographed at leisure, and moves evenly in the film.
// It starts by itself in real time, for loading and for getting a page ready. V.halt() hands it to the camera.
// window.__start, set before, is the time of day it begins with. V.rate slows the page down in real time, for footage that is recorded and not photographed.
(() => {
    if (window.top !== window || window.V) return;
    const real = { now: performance.now.bind(performance), raf: window.requestAnimationFrame.bind(window), every: window.setInterval.bind(window), stop: window.clearInterval.bind(window) };
    const RealDate = Date, base = window.__start || RealDate.now(), begin = real.now();
    const V = window.V = { now: 0, real, timers: new Map(), frames: new Map(), auto: 0, rate: 1 };
    let id = 1e6, seed = 12345;
    performance.now = () => begin + V.now;
    const now = () => Math.floor(base + V.now);
    window.Date = class Date extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
    // Speeds of fingers are worked out from this. Real ones would be those of the camera.
    Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => performance.now() });
    const add = (fn, ms, args, every) => { const wait = Math.max(every ? 4 : 0, +ms || 0); V.timers.set(++id, { at: V.now + wait, fn, args, every: every && wait, id }); return id; };
    window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, false);
    window.setInterval = (fn, ms, ...args) => add(fn, ms, args, true);
    window.clearTimeout = window.clearInterval = (n) => { V.timers.delete(n); };
    window.requestAnimationFrame = (fn) => { V.frames.set(++id, fn); return id; };
    window.cancelAnimationFrame = (n) => { V.frames.delete(n); };
    V.seed = (n) => { seed = n | 0; };
    Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

    // Animations of scripts stand still from the start, and keep the place the script gives them
    const known = new WeakMap(), animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { const a = animate.apply(this, args); a.pause(); known.set(a, { at: V.now, from: null }); return a; };
    const paused = Object.getOwnPropertyDescriptor(Animation.prototype, 'playState').get;
    function turn(a) {
        let k = known.get(a);
        if (!k) { a.pause(); known.set(a, k = { at: V.now, from: a.currentTime < 0 ? a.currentTime : 0 }); }
        if (k.done || paused.call(a) === 'idle') return;
        if (k.from === null) k.from = a.currentTime || 0; // set by the script right after animate(), as a run that began earlier
        const t = k.from + V.now - k.at, end = a.effect ? a.effect.getComputedTiming().endTime : 0;
        if (Number.isFinite(end) && t >= end) { k.done = true; a.finish(); } else a.currentTime = t;
    }
    V.step = (dt) => {
        const end = V.now + dt;
        for (let n = 0; n < 5000; n++) {
            let next = null;
            for (const t of V.timers.values()) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
            if (!next) break;
            V.now = Math.max(V.now, next.at);
            if (next.every) next.at += next.every; else V.timers.delete(next.id);
            try { if (typeof next.fn === 'function') next.fn(...next.args); } catch (e) { console.error('timer', (e && e.stack) || e); }
        }
        V.now = end;
        const frames = [...V.frames.values()]; V.frames.clear();
        for (const fn of frames) try { fn(performance.now()); } catch (e) { console.error('frame', (e && e.stack) || e); }
        for (const a of document.getAnimations()) try { turn(a); } catch (e) { /* gone in between */ }
    };
    let last = real.now();
    V.go = () => { last = real.now(); V.auto = real.every(() => { const n = real.now(); V.step(Math.min(60, (n - last) * V.rate)); last = n; }, 8); };
    V.halt = () => { real.stop(V.auto); V.auto = 0; };
    /** What was put off to after a real frame (observers, layout) has had its turn */
    V.drawn = (n = 1) => new Promise((done) => { const next = () => (n-- > 0 ? real.raf(next) : done(1)); next(); });
    V.go();
})();
