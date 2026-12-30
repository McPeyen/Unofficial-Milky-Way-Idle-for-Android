// Movement of the frame: pages come in from their side, a swipe leads to the pin next door, items fly into the bag and
// coins count up. Everything is set off by something that happened and ends by itself, so at rest nothing runs.

(() => {
    const MAIN = cls('MainPanel_mainPanel'), NAV = cls('GamePage_navPanel');
    const CALM = matchMedia('(prefers-reduced-motion: reduce)'), UPRIGHT = matchMedia('(orientation:portrait)');
    let isOn = false;

    addStyle('mwa-motion', `
        html.mwa-f-motion ${MAIN}{overflow-x:hidden}
        #mwa-mark{position:fixed;left:0;bottom:calc(var(--mwa-bar,0rem) - 2px);z-index:151;height:2px;pointer-events:none;transition:transform .22s cubic-bezier(.3,.9,.3,1)}
        #mwa-mark::before{content:"";position:absolute;inset:0 22%;border-radius:2px;background:var(--color-space-400,#768ae2)}
        #mwa-mark[hidden],html.mwa-typing #mwa-mark{display:none}
        html.mwa-f-motion #mwa-bar button.on:not(.mwa-chat)::before{opacity:0}
        html.mwa-f-motion #mwa-bar button.mwa-down .mwa-icon{transform:scale(.86);transition-duration:.05s}
        html.mwa-f-motion #mwa-sheet button{transition:transform .16s}
        html.mwa-f-motion #mwa-sheet button.mwa-down{transform:scale(.95);transition-duration:.05s;background:var(--color-midnight-400,#323450)}
        html.mwa-f-motion #mwa-top .purse span{contain:layout}
        #mwa-fly{position:fixed;inset:0;z-index:1400;overflow:hidden;contain:strict;pointer-events:none}
        #mwa-fly div{position:absolute;left:0;top:0;width:1.75rem;height:1.75rem}
        #mwa-fly .mwa-icon{width:100%;height:100%}
    `);

    // ── the mark on the bar ──
    let mark = null;
    /** The place on the bar of the page that is open. Pages without a pin belong to "More", which is the last. */
    const placeOnBar = () => (bar ? [...bar.children].findIndex((b) => b.classList.contains('on') && b !== app.chat.button) : -1);
    function moveMark() {
        const at = placeOnBar();
        mark.hidden = at < 0;
        if (at < 0) return;
        const width = 100 / bar.childElementCount + '%', to = `translateX(${at * 100}%)`;
        if (mark.style.width !== width) mark.style.width = width;
        if (mark.style.transform !== to) mark.style.transform = to;
    }

    // ── a page comes in ──
    const pageNow = () => $$(`${MAIN}>${cls('MainPanel_subPanelContainer')}`).find((e) => !/MainPanel_hidden__/.test(e.className));
    const activeLink = () => $(cls('NavigationBar_active'));
    let coming = null, eyes = null, patience = 0;
    function run(e, frames, duration) {
        if (coming) coming.cancel();
        const own = coming = e.animate(frames, { duration, easing: 'cubic-bezier(.2,.8,.3,1)' });
        own.onfinish = () => { if (coming === own) coming = null; };
    }
    function forget() { clearTimeout(patience); if (eyes) eyes.disconnect(); eyes = null; }
    /** The player pressed something. If that opens another page, it comes from the left (-1), the right (1) or below (0). */
    function expect(way) {
        forget();
        const nav = $(NAV), was = activeLink();
        if (!nav) return;
        // It is told right after the game has changed the page, and before anything of it is drawn
        eyes = new MutationObserver(guard(() => {
            if (activeLink() === was) return;
            forget();
            const page = pageNow();
            if (page) run(page, [{ transform: way ? `translateX(${way * 24}px)` : 'translateY(14px)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], 160);
            if (bar) { drawBar(navEntries()); moveMark(); }
        }));
        eyes.observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
        patience = setTimeout(forget, 400);
    }
    document.addEventListener('click', guard((event) => {
        if (!isOn || !event.isTrusted || !event.target.closest) return; // others come from scripts and from ourselves
        const button = event.target.closest('#mwa-bar button');
        expect(button ? Math.sign([...bar.children].indexOf(button) - placeOnBar()) : 0);
    }), true);

    // ── swiping to the pin next door ──
    const EDGE = 32; // belongs to Android's back gesture
    const TAP = 6; // px a finger wanders in a tap. Below that the browser is not told anything, or the tap would be lost
    const START = 12; // px within which it has to be clear that this is a swipe
    const HOLD = 350; // ms after which the finger wants something else
    const STAGE = 32; // px by which Milky Way Animated's canvas hangs over the edge of a fight. There is nothing to see there.
    const OWN_USE = `input,textarea,select,[contenteditable],[draggable="true"],[role="slider"],${cls('TabsComponent_tabsContainer')}`;
    const OVER = `.MuiModal-root,.MuiTooltip-popper:has(button),${MENU},${WINDOWS},${cls('_modalWrapper')}`; // a mere hint is not in the way
    let pulled = null, main = null;

    /** Does anything between the finger and the page move sideways itself? */
    function isTaken(target) {
        for (let n = target; n && n !== main; n = n.parentElement) {
            if (n.matches(OWN_USE)) return true;
            const style = getComputedStyle(n);
            if (/none|pan-x/.test(style.touchAction) || (/auto|scroll/.test(style.overflowX) && n.scrollWidth > n.clientWidth + ($('.mwan-stage', n) ? STAGE : 1))) return true;
        }
        return $$(OVER).some(shown);
    }
    /** The pins to the left and to the right of the open page */
    function neighbours() {
        const entries = navEntries(), slots = [...new Set(pins.map((pin) => entries.find((e) => e.key === (pin === AUTO ? lastSkill : pin))))].filter(Boolean);
        const at = slots.findIndex((e) => e.active), here = at < 0 ? slots.length : at;
        const quiet = (e) => (e && QUIET.includes(e.key) ? e : undefined); // a swipe is no tap: see press() in core.js
        return { left: quiet(slots[here - 1]), right: quiet(slots[here + 1]) };
    }
    const nextTo = ({ sides, dx }) => (dx > 0 ? sides.left : sides.right);
    function touched(event) {
        if (pulled) drop(true);
        const t = event.touches[0];
        if (event.touches.length !== 1 || layers.length || t.clientX < EDGE || t.clientX > innerWidth - EDGE || document.documentElement.classList.contains('mwa-typing')) return;
        pulled = { target: event.target, x: t.clientX, y: t.clientY, since: event.timeStamp, when: event.timeStamp, isOurs: false, isFree: false, dx: 0, shift: 0, speed: 0 };
        // A fight redraws what is under the finger, and of an element that is gone nobody above it hears any more
        event.target.addEventListener('touchmove', onPull, { passive: false });
        for (const type of ['touchend', 'touchcancel']) event.target.addEventListener(type, letGo, { passive: true });
    }
    function pull(event) {
        const p = pulled;
        if (!p) return;
        if (event.touches.length !== 1) { drop(true); return; }
        const t = event.touches[0], dx = t.clientX - p.x, dy = Math.abs(t.clientY - p.y), far = Math.abs(dx);
        if (!p.isOurs) {
            if (far < TAP && dy < TAP) return;
            const isClear = far > dy * 1.5 && event.cancelable && event.timeStamp - p.since < HOLD;
            if (!isClear || (!p.isFree && isTaken(p.target))) { drop(true); return; }
            p.isFree = true;
            event.preventDefault(); // or the browser takes the finger for a scroll of its own
            if (far < START) return;
            p.page = pageNow();
            if (!p.page) { drop(true); return; }
            if (coming) coming.cancel();
            Object.assign(p, { isOurs: true, sides: neighbours(), base: dx });
            p.page.style.willChange = 'transform';
        }
        if (event.cancelable) event.preventDefault();
        const next = dx - p.base, speed = (next - p.dx) / Math.max(1, event.timeStamp - p.when);
        Object.assign(p, { dx: next, when: event.timeStamp, speed: p.speed * 0.4 + speed * 0.6 });
        const most = nextTo(p) ? 96 : 20; // it gives way less and less, and hardly at all where there is no pin
        p.shift = Math.sign(next) * most * (1 - Math.exp(-Math.abs(next) / 160));
        p.page.style.transform = `translateX(${p.shift.toFixed(1)}px)`;
    }
    const letGo = guard((event) => {
        const p = pulled;
        if (p && p.isOurs && event.timeStamp - p.when > 80) p.speed = 0; // held still before letting go
        drop(event.type === 'touchcancel');
    });
    function drop(isOff) {
        const p = pulled;
        pulled = null;
        if (!p) return;
        p.target.removeEventListener('touchmove', onPull);
        for (const type of ['touchend', 'touchcancel']) p.target.removeEventListener(type, letGo);
        if (!p.isOurs) return;
        for (const name of ['transform', 'will-change']) p.page.style.removeProperty(name);
        if ($$('.MuiTooltip-popper').some(shown)) escape(document); // a slow finger brings up the game's tooltip for what is under it
        const next = nextTo(p), way = Math.sign(p.dx), far = Math.abs(p.dx);
        if (isOn && p.shift) run(p.page, [{ transform: `translateX(${p.shift}px)` }, { transform: 'none' }], 180); // the next page takes over if there is one
        if (isOff || !next || !(far > 72 || (far > 20 && p.speed * way > 0.4))) return;
        if (p.page !== pageNow() || topLayer()) return; // something else has come up under the finger
        expect(-way); goTo(next.key);
    }
    const onTouch = guard(touched), onPull = guard(pull), ask = () => {};
    onInterrupt(() => drop(true));
    /** The browser asks us before it scrolls only where a listener for moves is there from the start. That costs a moment, so only while swiping is possible. */
    function listen(next) {
        if (next === main) return;
        drop(true);
        if (main) { main.removeEventListener('touchstart', onTouch); main.removeEventListener('touchmove', ask); }
        main = next;
        if (main) { main.addEventListener('touchstart', onTouch, { passive: true }); main.addEventListener('touchmove', ask, { passive: false }); }
    }

    // ── items fly into the bag ──
    const PAUSE = 1000, MOST = 3, FLIGHT = 620;
    const counts = new Map();
    let flownAt = -PAUSE, tapped = null, sky = null;
    /** What there is more of now, by item. What was only put on, taken off or enhanced is no gain. */
    function gains(rows) {
        const more = new Map();
        for (const { hash, itemHrid, count } of rows || []) { more.set(itemHrid, (more.get(itemHrid) || 0) + count - (counts.get(hash) || 0)); counts.set(hash, count); }
        return [...more].filter(([, n]) => n > 0).map(([hrid]) => hrid);
    }
    /** The first of each list that is in view, with its middle. Told after the next frame, so the page is never laid out just for us. */
    function look(lists, then) {
        const eye = new IntersectionObserver(guard((seen) => {
            eye.disconnect();
            const inView = new Map(seen.filter((s) => s.isIntersecting).map(({ target: e, boundingClientRect: r }) => [e, { e, x: r.left + r.width / 2, y: r.top + r.height / 2 }]));
            then(...lists.map((list) => inView.get(list.find((e) => inView.has(e)))));
        }));
        for (const e of new Set(lists.flat())) if (e) eye.observe(e);
    }
    /** The pin of the bag, on whatever bar there is, or the character */
    const bags = () => [$('[id^="mwa-"]:not(#mwa-sheet) button use[href$="#loot"]')?.closest('svg'), $('#mwa-top .mwa-avatar'), $(cls('Header_avatar'))];
    /** from() returns where it was won: elements to choose from, or a point */
    function fly(hrids, from) {
        if (!isOn || document.hidden || !hrids.length || performance.now() - flownAt < PAUSE) return;
        const start = from(), point = start && start.x !== undefined ? start : null;
        if (!start) return;
        flownAt = performance.now();
        look([point ? [] : start, bags()], (found, bag) => {
            const at = point || found;
            if (!isOn || !at || !bag) { flownAt = -PAUSE; return; }
            const icons = hrids.slice(0, MOST).map((hrid) => spriteUrl('items_sprite', hrid.split('/').pop())).filter(Boolean);
            if (sky) sky.remove();
            const own = sky = el('div'), half = 14;
            own.id = 'mwa-fly';
            own.setAttribute('aria-hidden', 'true');
            icons.forEach((href, i) => {
                // One box goes sideways, the one in it up and down at another pace: together that is an arc
                const across = el('div'), down = el('div'), x = (to) => `translateX(${(to - half).toFixed(1)}px)`, y = (to, size) => `translateY(${(to - half).toFixed(1)}px) scale(${size})`;
                const timing = { duration: FLIGHT, delay: i * 80, fill: 'both' };
                down.append(spriteIcon(href)); across.append(down); own.append(across);
                across.animate([{ transform: x(at.x) }, { transform: x(bag.x) }], { ...timing, easing: 'cubic-bezier(.3,.1,.6,1)' });
                down.animate([{ transform: y(at.y, 1) }, { transform: y(bag.y, 0.6) }], { ...timing, easing: 'cubic-bezier(.5,-.45,.85,.6)' });
                const fade = down.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], timing);
                if (i === icons.length - 1) fade.onfinish = () => { own.remove(); if (sky === own) sky = null; if (bag.e.isConnected) bag.e.animate([{ transform: 'none' }, { transform: 'translateY(2px) scale(.88)' }, { transform: 'none' }], { duration: 220, easing: 'ease-out' }); };
            });
            if (icons.length) document.body.append(own);
        });
    }
    const lastTap = () => (tapped && performance.now() - tapped.when < 3000 ? tapped : null);
    onMessage('init_character_data', (m) => { counts.clear(); gains(m.characterItems); });
    onMessage('items_updated', (m) => fly(gains(m.endCharacterItems), lastTap));
    onMessage('loot_opened', (m) => fly((m.gainedItems || []).map((i) => i.itemHrid), lastTap));
    onMessage('action_completed', (m) => {
        const won = gains(m.endCharacterItems), [, , skill, action] = String((m.endCharacterAction || {}).actionHrid).split('/');
        if (!isOn || !won.length || !SKILLS.includes(skill) || $('.mwan-stage')) return; // Milky Way Animated has a tray for it
        fly(won, () => {
            const here = navEntries().find((e) => e.active);
            if (!here || here.key !== skill) return null;
            return [$(`${MAIN} ${cls('SkillAction_skillAction')} use[href$="#${action}"]`)?.closest('svg'), $('#mwa-top .run .mwa-icon')];
        });
    });

    // ── coins count up ──
    let purse = null, counting = null;
    const show = (n) => { if (top44) top44.amount.textContent = shortCount(n); };
    function count() {
        if (!counting) return;
        const { from, to, start } = counting, part = Math.min(1, (performance.now() - start) / 400);
        if (part === 1 || !isOn) { counting = null; show(to); return; }
        counting.now = from + (to - from) * (1 - (1 - part) ** 3);
        show(counting.now);
        requestAnimationFrame(() => requestAnimationFrame(count)); // every other frame is enough for digits
    }
    onMessage('init_character_data', () => { purse = counting = null; });
    addEventListener('mwa-status', guard(({ detail: { coins: now } }) => { // the line has drawn itself by now
        const was = purse; purse = now;
        if (now === was) { if (counting) show(counting.now); return; }
        const from = counting ? counting.now : was, isRunning = !!counting;
        counting = null;
        if (!isOn || document.hidden || !top44 || was === null || !(now > was) || shortCount(from) === shortCount(now)) return;
        counting = { from, to: now, start: performance.now(), now: from };
        show(from);
        if (!isRunning) requestAnimationFrame(count);
    }));

    // ── a press shows at once. The browser's own :active waits to see whether it becomes a scroll. ──
    let down = null;
    function release() { if (down) down.b.classList.remove('mwa-down'); down = null; }
    document.addEventListener('pointerdown', guard((event) => {
        if (!isOn || !event.isTrusted || !event.target.closest) return;
        tapped = { x: event.clientX, y: event.clientY, when: performance.now() };
        release();
        const b = event.target.closest('#mwa-bar button,#mwa-sheet button');
        if (b) { b.classList.add('mwa-down'); down = { b, x: event.clientX, y: event.clientY }; }
    }), { capture: true, passive: true });
    document.addEventListener('pointermove', (event) => { if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > SLACK) release(); }, { capture: true, passive: true });
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, release, { capture: true, passive: true });

    /** The same element until the game draws a new one. A fight asks five times a second, and a search costs more than all the rest. */
    const kept = (sel) => { let e = null; return () => (e && e.isConnected ? e : (e = $(sel))); };
    const game = kept(cls('GamePage_gamePanel'));
    const check = feature('motion', {
        when: () => framed() && !CALM.matches && (NARROW.matches || sideways()) && !document.documentElement.classList.contains('mwa-float') && !!game(),
        needs: { main: kept(MAIN), nav: kept(NAV) },
        on() {
            isOn = true;
            mark = el('div'); mark.id = 'mwa-mark';
        },
        update({ main: now }) {
            if (!mark.isConnected) document.body.append(mark);
            moveMark();
            listen(bar && UPRIGHT.matches ? now : null);
        },
        off() {
            isOn = false;
            forget(); listen(null); release();
            if (coming) coming.cancel();
            coming = null;
            mark?.remove(); sky?.remove();
            mark = sky = null;
        },
    });
    for (const query of [CALM, UPRIGHT, NARROW, SIDEWAYS]) query.addEventListener('change', check);
})();
