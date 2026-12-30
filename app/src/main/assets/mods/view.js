// The question which view to use, once ever. The app decides whether to ask, this card asks and passes the answer on. The app
// then sends its settings, and the page changes without a reload.

(() => {
    const Z = 1350; // over the page and what scripts float over it, under celebrations
    const TOO_SOON = 400; // ms in which a tap was still meant for what was there before
    const QUIET_FOR = 800; // ms without anything over the page. The game greets a player who was away a moment after it has drawn itself.

    addStyle('mwa-view-style', `
        #mwa-view{position:fixed;z-index:${Z};top:0;right:0;bottom:0;left:0;display:grid;grid-template-columns:minmax(0,25rem);align-items:center;justify-content:center;box-sizing:border-box;padding:.5rem 1rem;background:rgba(8,9,14,.72);touch-action:none;font:.875rem/1.35 Roboto,sans-serif;color:var(--color-neutral-100,#e7e7e7);animation:mwa-ask .18s ease-out}
        #mwa-view .card{display:grid;grid-gap:.875rem;box-sizing:border-box;max-height:100%;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;padding:1.125rem 1rem 1rem;border:1px solid var(--color-midnight-300,#393a5b);border-radius:1rem;outline:none;background:var(--color-midnight-700,#20212f);box-shadow:0 .5rem 1.75rem #08090e99;text-align:center}
        #mwa-view .title{font-size:1.125rem;font-weight:500;line-height:1.3;color:#fff}
        #mwa-view .views{display:grid;grid-template-columns:1fr 1fr;grid-gap:.625rem}
        #mwa-view button{all:unset;position:relative;box-sizing:border-box;display:grid;grid-template-rows:auto auto 1fr;grid-gap:.25rem;justify-items:center;padding:.75rem .5rem .625rem;border-radius:.75rem;background:var(--color-midnight-600,#26273a);box-shadow:inset 0 0 0 1px var(--color-midnight-300,#393a5b);-webkit-tap-highlight-color:transparent}
        #mwa-view button:active{background:var(--color-midnight-400,#323450)}
        #mwa-view button:focus-visible{outline:2px solid var(--color-space-400,#768ae2);outline-offset:2px}
        #mwa-view .now{box-shadow:inset 0 0 0 2px var(--color-space-400,#768ae2)}
        #mwa-view i{position:absolute;top:-.5rem;left:50%;transform:translateX(-50%);padding:0 .5rem;border-radius:1rem;background:var(--color-space-400,#768ae2);color:#08090e;font:600 .6875rem/1.125rem Roboto,sans-serif;white-space:nowrap}
        #mwa-view b{font-size:.9375rem;font-weight:500;color:#fff}
        #mwa-view span,#mwa-view .hint{font-size:.8125rem;color:var(--color-neutral-300,#b8b8b8);text-wrap:balance;word-break:keep-all}
        #mwa-view svg{display:block;width:4.5rem;height:7.5rem;margin-bottom:.25rem}
        #mwa-view svg .page{fill:var(--color-midnight-900,#131419);stroke:rgba(255,255,255,.3);stroke-width:1.5}
        #mwa-view svg .part{fill:var(--color-midnight-600,#26273a);stroke:rgba(255,255,255,.12);stroke-width:.5}
        #mwa-view svg .tile{fill:rgba(255,255,255,.13)}
        #mwa-view svg .text{fill:rgba(255,255,255,.34)}
        #mwa-view svg .mark{fill:var(--color-space-400,#768ae2)}
        @media (max-height:22rem){#mwa-view svg{width:3.6rem;height:6rem}#mwa-view .card{grid-gap:.625rem;padding:.75rem}#mwa-view button{padding:.5rem}}
        @media (min-width:35rem) and (max-height:30rem){#mwa-view{grid-template-columns:minmax(0,32rem)}}
        @keyframes mwa-ask{from{opacity:0}}
        @media (prefers-reduced-motion:reduce){#mwa-view{animation:none}}
    `);

    // Both layouts in the same small phone, 60 x 100, from plain boxes: [class, x, y, width, height, radius]
    const tiles = (x, y, across, down, size, gap) => Array.from({ length: across * down }, (_, i) => ['tile', x + (i % across) * (size + gap), y + Math.floor(i / across) * (size + gap), size, size, 1.5]);
    const texts = (x, y, widths) => widths.map((w, i) => ['text', x, y + i * 4.5, w, 1.8, 0.9]);
    const CLASSIC = [
        ['part', 3, 3, 54, 14, 1.5], ...texts(6, 6, [22, 14]), ['mark', 6, 12.8, 26, 1.6, 0.8], ['text', 46, 5.5, 8, 8, 1.5], // three lines of header
        ['part', 3, 19, 8, 78, 1.5], ...Array.from({ length: 11 }, (_, i) => [i === 2 ? 'mark' : 'text', 5, 21.5 + i * 6.8, 4, 4, 1]), // the sidebar
        ...tiles(14, 20, 3, 3, 13, 2), // the page
        ['part', 13, 68, 44, 29, 1.5], ...texts(16, 72, [30, 24, 34, 18]), ['tile', 16, 90.5, 38, 4, 1], // the chat
    ];
    const MOBILE = [
        ['part', 3, 3, 54, 6.5, 1.5], ['text', 5, 4.2, 4, 4, 1], ['text', 11, 5.3, 22, 1.8, 0.9], ['text', 47, 5.3, 8, 1.8, 0.9], ['mark', 3, 8.9, 30, 1, 0.5], // one line of header
        ...tiles(3.5, 12, 3, 3, 16.3, 2), // the page
        ['part', 3, 54, 54, 32, 4], ['text', 25, 56.5, 10, 1.4, 0.7], ...texts(8, 61.5, [32, 25, 38, 20]), ['tile', 8, 80, 44, 4, 1], // the chat, slid up
        ['part', 3, 88, 54, 9, 1.5], ...Array.from({ length: 5 }, (_, i) => [i === 3 ? 'mark' : 'text', 6.8 + i * 10.6, 90.5, 4, 4, 1]), // the bar
    ];
    function drawing(boxes) {
        const svg = spriteIcon('', '');
        svg.setAttribute('viewBox', '0 0 60 100');
        svg.innerHTML = [['page', 0.75, 0.75, 58.5, 98.5, 4], ...boxes].map(([kind, x, y, w, h, r]) => `<rect class="${kind}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`).join('');
        return svg;
    }

    let isWanted = false, wasAsked = false, card = null, shownAt = Infinity, pressedAt = 0, quietSince = 0;
    /** Is there a difference on this screen? Without :has() Mobile View is no more than the bar, which is not what the card promises. */
    const isWorthIt = () => canFrame && (NARROW.matches || SIDEWAYS.matches);
    const isFree = () => stage === 'game' && !!$(cls('GamePage_gamePanel')) && !document.documentElement.classList.contains('mwa-float') && !openLayers().length;
    /** Nor over the sound's card, a panel of a script, or while something is typed */
    const isQuiet = () => !document.hidden && !offerCard && !document.documentElement.classList.contains('mwa-typing') && !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('#root');
    const isTooSoon = (when) => when - shownAt < TOO_SOON;

    function hide() { if (card) card.remove(); card = null; shownAt = Infinity; quietSince = 0; }
    function answer(mobile) { isWanted = false; hide(); buzz('tap'); post('viewAnswer', { mobile }); }
    /** Only a finger that came down on the card, and not in the same moment as the card itself */
    const tapped = (event) => { const at = pressedAt || event.timeStamp; pressedAt = 0; return event.isTrusted && !isTooSoon(at); };

    function choice(name, text, boxes, mobile) {
        const b = el('button', mobile ? '' : 'now');
        b.type = 'button';
        b.append(drawing(boxes), el('b', '', name), el('span', '', text));
        if (!mobile) b.append(el('i', '', T('In use', '使用中')));
        b.addEventListener('click', guard((event) => { if (tapped(event)) answer(mobile); }));
        return b;
    }
    function show() {
        wasAsked = true;
        card = el('div'); card.id = 'mwa-view';
        const box = el('div', 'card'), title = el('div', 'title', T('Try the new Mobile View?', '试试新的手机视图？')), views = el('div', 'views');
        box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title.textContent);
        box.tabIndex = -1;
        views.append(
            choice(T('Classic View', '经典视图'), T('The game\'s own layout, with its sidebar', '游戏原本的布局，带侧边栏'), CLASSIC, false),
            choice(T('Mobile View', '手机视图'), T('Bottom bar, one‑line header, chat that slides up', '底部导航栏、单行顶栏、上滑聊天'), MOBILE, true),
        );
        box.append(title, views, el('div', 'hint', T('You can change this in Settings, under App.', '之后可以在“设置”的“应用”中更改。')));
        card.append(box);
        card.addEventListener('pointerdown', (event) => { pressedAt = event.timeStamp; }, { passive: true });
        card.addEventListener('click', guard((event) => { if (event.target === card && tapped(event)) answer(false); }));
        document.body.append(card);
        box.focus({ preventScroll: true });
        // Counted from when it can be seen, however long the page takes to draw it
        const own = card;
        requestAnimationFrame(() => requestAnimationFrame((now) => { if (card === own) shownAt = now; }));
    }

    const check = guard(() => {
        if (config.mobileView || config.viewOffered) isWanted = false;
        const isPossible = isWanted && isWorthIt() && isFree();
        if (card) { if (!isPossible) hide(); return; } // it comes back when whatever took its place is gone
        if (!isPossible || !isQuiet()) { quietSince = 0; return; }
        const now = performance.now();
        if (!quietSince) { quietSince = now; setTimeout(check, QUIET_FOR); } else if (now - quietSince >= QUIET_FOR - 20) show();
    });
    app.offerView = () => { isWanted = true; check(); };
    /** For the sound's card. When this one has been up, the other waits for the next start. */
    app.asksView = () => wasAsked || (isWanted && isWorthIt());
    watch(check);
    onConfig(check);
    addEventListener('resize', check);
    document.addEventListener('visibilitychange', check);
    onBack(() => { if (!card) return false; if (!isTooSoon(performance.now())) answer(false); return true; }, Z);
})();
