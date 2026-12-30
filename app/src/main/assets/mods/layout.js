// Phone layout: touch fixes for everyone, and on narrow screens a bottom bar in place of the game's side rail.
// The bar only presses the game's own navigation entries, so everything keeps working when entries are added.

const NARROW = matchMedia('(max-width: 48rem)');
const PIN_KEY = 'mwi_app_pins';
const PIN_COUNT = 3;
const AUTO = 'auto'; // follows the skill you used last
/** Floating buttons of scripts that have no free corner on a phone. The sheet lists them instead. */
const LAUNCHERS = ['#mwi-risk-of-ruin-launcher'];
const SKILLS = ['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing', 'alchemy', 'enhancing'];

/** Pages that open without asking the server for anything, measured on the bench. Only these may open without the player's own tap on them. */
const QUIET = [...SKILLS, 'combat', 'loot', 'tasks', 'labyrinth', 'shop', 'cowbell_store', 'house', 'achievements', 'settings'];

const readPins = () => { try { const p = JSON.parse(localStorage.getItem(PIN_KEY)); if (Array.isArray(p) && p.length) return p.slice(0, PIN_COUNT); } catch (e) { /* use the default */ } return [AUTO, 'combat', 'loot']; };
let pins = readPins(), lastSkill = localStorage.getItem(PIN_KEY + '_skill') || 'milking';

addStyle('mwa-layout', `
    html,body{overscroll-behavior:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
    body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
    input,textarea,[contenteditable],${cls('Chat_chat')},${cls('Chat_chat')} *,${cls('ChatMessage_chatMessage')} *{-webkit-user-select:text;user-select:text}
    ${cls('_closeButton')}{position:relative}
    ${cls('_closeButton')}::after{content:"";position:absolute;top:-.75rem;right:-.75rem;bottom:-.75rem;left:-.75rem}
    .mwa-icon{width:1.5rem;height:1.5rem;display:block}
    #mwa-bar,#mwa-sheet{display:none;font-family:Roboto,sans-serif}
    @media (max-width:48rem){
        html.mwa-nav ${cls('Chat_chatInputContainer')}{flex-shrink:0;height:2.25rem!important}
        html.mwa-nav ${cls('Chat_chatInputContainer')} :is(form,${cls('Chat_chatInput')},${cls('Chat_buttonContainer')},button){height:100%!important;box-sizing:border-box}
    }
    @media (max-width:48rem),${SIDEWAYS.media}{
        html.mwa-nav{--mwa-bar:3.5rem}
        html.mwa-nav.mwa-typing{--mwa-bar:0rem}
        html.mwa-nav.mwa-nav body>#root{height:calc(100% - var(--mwa-bar))!important}
        html.mwa-nav ${cls('GamePage_navPanel')}{position:absolute!important;width:0!important;height:0!important;overflow:hidden!important;visibility:hidden;pointer-events:none}
        html.mwa-nav ${cls('GamePage_contentPanel')}{min-width:0!important}
        html.mwa-nav #mwa-bar{display:flex;position:fixed;left:0;right:0;bottom:0;height:var(--mwa-bar);z-index:150;background:var(--color-midnight-700,#20212f);border-top:1px solid var(--color-midnight-400,#323450)}
        html.mwa-nav.mwa-typing #mwa-bar{display:none}
        #mwa-bar button{all:unset;box-sizing:border-box;flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;position:relative;color:var(--color-neutral-400,#a1a1a1);font-size:.6875rem;line-height:1;transition:color .15s}
        #mwa-bar button span{max-width:100%;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 .125rem}
        #mwa-bar button .mwa-icon{transition:transform .18s cubic-bezier(.3,1.6,.6,1)}
        #mwa-bar button:active .mwa-icon{transform:scale(.86)}
        #mwa-bar button.on{color:#fff}
        #mwa-bar button:focus-visible,#mwa-sheet button:focus-visible{outline:2px solid var(--color-space-400,#768ae2);outline-offset:-2px}
        #mwa-bar button.on::before{content:"";position:absolute;top:-1px;left:22%;right:22%;height:2px;border-radius:2px;background:var(--color-space-400,#768ae2)}
        #mwa-bar .mwa-line{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
        .mwa-badge{position:absolute;top:.25rem;left:calc(50% + .5rem);min-width:.9rem;height:.9rem;box-sizing:border-box;padding:0 .2rem;border-radius:1rem;background:var(--color-orange-550,#ee9a1d);color:#131419;font-size:.625rem;font-weight:700;line-height:.9rem;text-align:center}
        .mwa-badge:empty{top:.4375rem;min-width:.5rem;height:.5rem;padding:0}
        #mwa-bar .mwa-more{touch-action:none}
        #mwa-sheet{display:flex;flex-direction:column;position:fixed;left:0;right:0;bottom:0;z-index:160;max-height:82%;box-sizing:border-box;overflow:hidden;visibility:hidden;border-radius:1rem 1rem 0 0;background:var(--color-midnight-700,#20212f);border-top:1px solid var(--color-midnight-300,#393a5b)}
        #mwa-sheet:not(.open){pointer-events:none}
        #mwa-sheet .panel{min-height:0;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;padding:0 .75rem 1rem}
        #mwa-sheet .grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.375rem}
        #mwa-sheet button{all:unset;box-sizing:border-box;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.25rem;min-height:4.25rem;padding:.375rem .125rem;border-radius:.625rem;background:var(--color-midnight-600,#26273a);color:var(--color-neutral-100,#e7e7e7);font-size:.75rem;line-height:1.15;text-align:center}
        #mwa-sheet button:active{background:var(--color-midnight-400,#323450)}
        #mwa-sheet button.on{box-shadow:inset 0 0 0 1px var(--color-space-400,#768ae2)}
        #mwa-sheet button.pinned::after{content:"";position:absolute;top:.375rem;right:.375rem;width:.4rem;height:.4rem;border-radius:50%;background:var(--color-space-400,#768ae2)}
        #mwa-sheet .long{font-size:.6875rem;letter-spacing:-.01em}
        #mwa-sheet button small{color:var(--color-space-300,#98a7e9);font-size:.6875rem}
        #mwa-sheet .hint{margin:.625rem 0;color:var(--color-neutral-400,#a1a1a1);font-size:.75rem;text-align:center}
        #mwa-sheet .row{display:flex;flex-wrap:wrap;gap:.375rem}
        #mwa-sheet .row button{flex:1 1 30%;min-height:3rem}
    }
`);

// Toolasha and the like add text and buttons made for a desktop window. Make room for them instead of scrolling sideways.
addStyle('mwa-script-layout', `
    @media (max-width:48rem){
        ${cls('Header_leftHeader')},${cls('Header_actionInfo')},${cls('Header_myActions')},${cls('Header_actionName')}{min-width:0!important}
        ${cls('Header_actionName')}{flex-wrap:wrap;height:auto!important}
        ${cls('Header_actionName')}>*{min-width:0;white-space:normal}
        ${cls('Header_communityBuffs')}:has(.tm-buff-remaining){padding-bottom:.75rem}
        .tm-buff-remaining{bottom:-.75rem!important;padding:0!important;font-size:.5625rem!important}
        ${cls('Header_rightHeader')}{max-width:8.5rem}
        ${cls('Header_totalLevel')}{white-space:nowrap}
        .mwi-appended-stats{font-size:.5625rem;line-height:1.15}
        .mwi-networth-header,.mwi-market-order-totals{font-size:.5625rem!important;line-height:1.15}
        .mwi-market-order-totals{height:auto!important;gap:0 .25rem!important;margin:0!important;padding:0!important;place-content:flex-end!important}
        :is(.mwi-networth-header>span,.mwi-market-order-totals>div)>span:first-child{width:auto!important;height:auto!important;background:none!important;font-size:.5rem!important}
        ${cls('SkillPanel_title')}:has(>#mwi-action-filter){gap:.3125rem!important;justify-content:center}
        ${cls('SkillPanel_title')}>:is(input,button){box-sizing:border-box;height:1.625rem;padding:0 .375rem!important;font-size:.625rem!important}
        ${cls('SkillPanel_title')}>input{flex:1 1 4rem!important;width:auto!important;min-width:0}
        #mwi-action-filter~${cls('guideTooltipContainer')}{position:static!important;margin:0!important}
        ${cls('TasksPanel_taskBoardInfo')}:has(${cls('TasksPanel_taskSlotCount')}>:nth-child(2)){height:auto!important}
        ${cls('TasksPanel_taskSlotCount')}{flex-wrap:wrap;gap:.25rem .375rem}
        ${cls('TasksPanel_taskSlotCount')}>*{margin-left:0!important;white-space:nowrap}
        ${cls('GuildPanel_dataBlockGroup')},${cls('GuildPanel_dataBlock')}{min-width:0!important}
        ${LAUNCHERS.map((l) => 'html.mwa-nav ' + l).join(',')}{display:none!important}
    }
`);

/** The game's navigation entries, keyed by icon name so the language does not matter */
function navEntries() {
    return $$(cls('NavigationBar_navigationLink')).map((link) => {
        // Combat starts with the small triangle that folds its skills away
        const use = $$('use', link).find((u) => !u.closest(cls('NavigationBar_toggleContainer')));
        const href = use && (use.getAttribute('href') || use.getAttribute('xlink:href')) || '';
        const label = $(cls('NavigationBar_label'), link), level = $(cls('NavigationBar_level'), link);
        return {
            link, href, key: href.split('#')[1] || '',
            label: ((label || link).textContent || '').trim(),
            level: level && !$(cls('NavigationBar_subSkills'), link)?.contains(level) ? level.textContent.trim() : '',
            badge: $$(cls('NavigationBar_badge'), link).map((b) => b.textContent.trim()).find(Boolean) || '',
            active: /NavigationBar_active__/.test(link.className),
        };
    }).filter((entry) => entry.key);
}

const lineIcon = (path) => { const svg = spriteIcon('', 'mwa-icon mwa-line'); svg.setAttribute('viewBox', '0 0 24 24'); svg.innerHTML = `<path d="${path}"/>`; return svg; };
const CHAT_ICON = 'M4 5.5h16v10.5H11l-4.5 3.5V16H4z';
const MORE_ICON = 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z';
const chatToggle = () => $(`${cls('GamePage_chatPanel')} ${cls('TabsComponent_expandCollapseButton')}`);
const chatOpen = () => !!chatToggle() && !$(cls('GamePage_chatCollapsed'));

let bar = null, sheet = null, more = null, drawn = '';

/** event: the player's own, for exactly this page. Without one only a quiet page opens. */
function go(entry, event) {
    if (!event?.isTrusted && !QUIET.includes(entry.key)) return;
    buzz('tap');
    if (SKILLS.includes(entry.key)) { lastSkill = entry.key; localStorage.setItem(PIN_KEY + '_skill', lastSkill); }
    press(entry.link);
    closeSheet();
    soon();
}
/** By name, because the game may have drawn its navigation anew */
function goTo(key, event) { const entry = navEntries().find((e) => e.key === key); if (entry) go(entry, event); }

function barButton(icon, label, on, run, badge) {
    const b = el('button', on ? 'on' : '');
    b.type = 'button';
    b.append(icon, el('span', '', label));
    if (badge) b.append(el('i', 'mwa-badge', badge === true ? '' : badge));
    b.addEventListener('click', guard(run));
    return b;
}

function drawBar(entries) {
    const byKey = new Map(entries.map((e) => [e.key, e])), slots = [];
    for (const pin of pins) { const e = byKey.get(pin === AUTO ? lastSkill : pin); if (e && !slots.includes(e)) slots.push(e); }
    const talking = chatOpen(), pinnedActive = slots.some((e) => e.active), rest = entries.filter((e) => !slots.includes(e) && e.badge).length;
    const state = JSON.stringify([slots.map((e) => [e.key, e.label, e.active, e.badge]), talking, pinnedActive, rest, !!chatToggle(), !!app.chat.button]);
    if (state === drawn && bar.isConnected) return;
    drawn = state;
    refill(bar, ...slots.map((e) => barButton(spriteIcon(e.href), e.label, e.active, (event) => goTo(e.key, event), e.badge)));
    if (chatToggle()) bar.append(app.chat.button || barButton(lineIcon(CHAT_ICON), T('Chat', '聊天'), talking, (event) => { buzz('tap'); app.chat.toggle(event); soon(); }));
    more.className = 'mwa-more' + (pinnedActive ? '' : ' on');
    refill(more, lineIcon(MORE_ICON), el('span', '', T('More', '更多')), ...(rest > 0 ? [el('i', 'mwa-badge', '')] : []));
    bar.append(more);
}

function togglePin(key) {
    if (!pins.includes(key) && pins.includes(AUTO) && key === lastSkill) key = AUTO; // its dot stands for that slot
    const has = pins.includes(key);
    if (has && pins.length === 1) return;
    pins = has ? pins.filter((p) => p !== key) : [...pins, key].slice(-PIN_COUNT);
    localStorage.setItem(PIN_KEY, JSON.stringify(pins));
    buzz('pin');
    drawn = '';
    drawSheet();
    soon();
}

let isHeld = false; // the finger that pinned a tile lets go over the new one drawn in its place
function drawSheet() {
    const entries = navEntries(), panel = el('div', 'panel'), grid = el('div', 'grid');
    const keep = $('.panel', sheet), top = keep ? keep.scrollTop : 0, hadFocus = !!keep && keep.contains(document.activeElement);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', T('All pages', '全部页面'));
    for (const e of entries) {
        const b = el('button', (e.active ? 'on ' : '') + (pins.includes(e.key) || (pins.includes(AUTO) && e.key === lastSkill) ? 'pinned' : ''));
        b.type = 'button';
        const text = e.label.replace(/\d+$/, '') || e.label;
        b.append(spriteIcon(e.href), el('span', text.length > 12 ? 'long' : '', text));
        if (e.level) b.append(el('small', '', T('Lv ', '等级 ') + e.level));
        if (e.badge) b.append(el('i', 'mwa-badge', e.badge));
        let hold = 0, x = 0, y = 0;
        const stop = () => clearTimeout(hold);
        b.addEventListener('pointerdown', (event) => { isHeld = false; x = event.clientX; y = event.clientY; hold = setTimeout(() => { isHeld = true; togglePin(e.key); }, 480); });
        b.addEventListener('pointermove', (event) => { if (Math.hypot(event.clientX - x, event.clientY - y) > SLACK) stop(); }); // the sheet is being pulled
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(type, stop);
        b.addEventListener('contextmenu', (event) => event.preventDefault());
        b.addEventListener('click', guard((event) => { if (isHeld) isHeld = false; else goTo(e.key, event); }));
        grid.append(b);
    }
    const appRow = el('div', 'row'), minor = el('div', 'row');
    for (const [label, type] of [[T('Scripts', '脚本'), 'scripts'], [T('App settings', '应用设置'), 'settings'], [T('Reload', '重新加载'), 'reload']]) {
        const b = el('button', '', label); b.type = 'button'; b.dataset.mwa = type;
        b.addEventListener('click', (event) => { if (type === 'settings') { app.openSettings(event); return; } closeSheet(); post(type); });
        appRow.append(b);
    }
    for (const link of $$(cls('NavigationBar_minorNavigationLink'))) {
        const b = el('button', '', link.textContent.trim()); b.type = 'button';
        b.addEventListener('click', (event) => { if (!event.isTrusted) return; closeSheet(); press(link); }); // opening the news marks them as read
        minor.append(b);
    }
    // What scripts register with GM_registerMenuCommand has no other place to show up in the app.
    const scripts = el('div');
    for (const [name, commands] of scriptCommands()) {
        const row = el('div', 'row');
        for (const command of commands) {
            const b = el('button', '', command.caption); b.type = 'button';
            if (command.title) b.title = command.title;
            b.addEventListener('click', (event) => { if (command.autoClose !== false) closeSheet(); command.run(event); });
            row.append(b);
        }
        scripts.append(el('div', 'hint', name), row);
    }
    const launchers = LAUNCHERS.map((l) => $(l)).filter(Boolean);
    if (launchers.length) {
        const row = el('div', 'row');
        for (const launcher of launchers) {
            const b = el('button', '', launcher.textContent.trim()); b.type = 'button';
            b.addEventListener('click', (event) => { if (!event.isTrusted) return; closeSheet(); launcher.click(); });
            row.append(b);
        }
        scripts.prepend(el('div', 'hint', 'Toolasha'), row);
    }
    panel.append(grid, el('div', 'hint', T('Hold an icon to add it to the bar or take it off', '长按图标可固定到底栏或取消')), appRow);
    if (minor.childElementCount) { minor.style.marginTop = '.375rem'; panel.append(minor); }
    if (scripts.childElementCount) panel.append(scripts);
    refill(sheet, el('div', 'mwa-grip'), panel);
    if (top) panel.scrollTop = top;
    if (hadFocus) focusSheet();
}
const focusSheet = () => ($('.grid .on', sheet) || $('button', sheet))?.focus({ preventScroll: true });
const pagesSheet = slider({
    find: () => sheet, z: 160, opener: '.mwa-more', side: () => (hasTheatre() ? 'left' : 'bottom'),
    onTurn: (isOpen) => sheet.classList.toggle('open', isOpen),
    onRest(isOpen) {
        if (isOpen) { focusSheet(); return; }
        const at = document.activeElement, isOurs = !at || at === document.body || sheet.contains(at);
        refill(sheet);
        if (isOurs) more.focus({ preventScroll: true });
    },
});
function openSheet() { if (!sheet) return; if (!$('.panel', sheet)) drawSheet(); pagesSheet.open(); }
function closeSheet() { pagesSheet.close(); }
addEventListener('mwi-menu-commands', guard(() => { if (pagesSheet.isOpen) drawSheet(); }));

/** Scripts place their buttons and panels for a desktop window. Here they belong inside the screen and above the bar. */
const BAR_HEIGHT = 56; // --mwa-bar
const placed = new WeakMap(); // what was changed on a panel, and for which screen
function release(e) {
    const { changes } = placed.get(e) || { changes: {} };
    for (const [name, [before, priority, now]] of Object.entries(changes)) if (e.style.getPropertyValue(name) === now) e.style.setProperty(name, before, priority);
    placed.delete(e);
}
function placeOthers(hasBar) {
    const isTyping = document.documentElement.classList.contains('mwa-typing'), gap = 8;
    const bar = hasBar && !isTyping ? BAR_HEIGHT : 0, start = hasTheatre() ? bar : 0;
    const width = innerWidth, end = innerHeight - bar + start, room = end - 2 * gap, screen = [width, innerHeight, end, start].join();
    for (const e of scriptLayers()) {
        const last = placed.get(e);
        if (last && last.screen === screen) continue;
        if (last) release(e);
        let box = e.getBoundingClientRect();
        if (!box.width || box.right <= 0 || box.left >= width) continue; // not open yet
        const changes = {}, rules = e.computedStyleMap(), isAuto = (name) => String(rules.get(name)) === 'auto';
        const change = (name, value, priority = '') => {
            const before = [e.style.getPropertyValue(name), e.style.getPropertyPriority(name)];
            e.style.setProperty(name, value, priority);
            changes[name] = [...before, e.style.getPropertyValue(name)];
        };
        placed.set(e, { screen, changes });
        if (isCover(box)) continue;
        const hangs = isAuto('top') && !isAuto('bottom'), canMove = getComputedStyle(e).transform === 'none';
        if (box.width > width - start || box.height > room) change('box-sizing', 'border-box');
        if (box.width > width - start) { change('min-width', '0', 'important'); change('max-width', width - start - 2 * gap + 'px', 'important'); }
        if (box.height > room) { change('min-height', '0', 'important'); change('max-height', room + 'px', 'important'); change('overflow-y', 'auto'); }
        if (hangs && box.bottom > end) change('margin-bottom', innerHeight - end + 'px');
        box = e.getBoundingClientRect();
        if (canMove && (box.left < start || box.right > width)) { change('left', Math.max(start + gap, Math.min(box.left, width - box.width - gap)) + 'px'); change('right', 'auto'); }
        if (canMove && !hangs && box.bottom > end) change('top', Math.max(gap, end - box.height - gap) + 'px');
    }
}

let currentEntries;
const layout = feature('nav', {
    when: () => (config.mobileView && NARROW.matches || hasTheatre()) && !!$(cls('GamePage_gamePanel')),
    needs: {
        rail: cls('GamePage_navPanel'),
        link: () => { currentEntries = navEntries(); return currentEntries[0]?.link; },
    },
    on() {
        bar = el('nav'); bar.id = 'mwa-bar';
        sheet = el('div'); sheet.id = 'mwa-sheet';
        // It stays the same element, so that a finger on it survives a new drawing of the bar
        more = el('button'); more.type = 'button';
        more.addEventListener('touchstart', guard(() => { if (!pagesSheet.isOpen) drawSheet(); }), { passive: true }); // a pull needs its height
        more.addEventListener('click', guard(openSheet));
        document.documentElement.classList.add('mwa-nav');
    },
    update() {
        if (!bar.isConnected || !sheet.isConnected) document.body.append(bar, sheet);
        const skill = currentEntries.find((e) => e.active && SKILLS.includes(e.key));
        if (skill && skill.key !== lastSkill) { lastSkill = skill.key; localStorage.setItem(PIN_KEY + '_skill', lastSkill); }
        drawBar(currentEntries);
    },
    off() {
        document.documentElement.classList.remove('mwa-nav');
        bar?.remove(); sheet?.remove();
        bar = sheet = more = currentEntries = null;
        pagesSheet.free();
        drawn = '';
    },
});

// Script panels still need to fit when the game's rail is in use.
const placePanels = () => { if (document.body && (NARROW.matches || hasTheatre())) placeOthers(document.documentElement.classList.contains('mwa-nav')); };
watch(placePanels);
onConfig(placePanels);
NARROW.addEventListener('change', guard(() => { if (!NARROW.matches) scriptLayers().forEach(release); layout(); placePanels(); }));
