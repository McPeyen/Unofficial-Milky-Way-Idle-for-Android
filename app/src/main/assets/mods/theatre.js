// Theatre mode: a phone on its side. The bar stands upright on the left (layout.js draws it), the page gets everything
// else, the game's header comes down from the top and the chat (chat.js) in from the right. What runs is told by one
// quiet line in the top right corner, where neither a fight nor a skill's scene has anything to show.

(() => {
    const HEAD = cls('GamePage_headerPanel'), MAIN = cls('GamePage_mainPanel'), CHAT = cls('GamePage_chatPanel'), COMBAT = cls('CombatPanel_combatPanel'), BATTLE = cls('BattlePanel_battlePanel'), INFO = cls('BattlePanel_infoArea');
    const TABS = cls('TabsComponent_tabsContainer'), QUEST = cls('QuestModal_open');
    const any = (list) => `:is(${list.join()})`; // the names stay next to cls, where tools/check-game.mjs looks for them
    // The three panels skills have. Living Combat puts its scene behind the title of each.
    const SKILL = any(['GatheringProductionSkillPanel_gatheringProductionSkillPanel', 'AlchemyPanel_alchemyPanel', 'EnhancingPanel_enhancingPanel'].map(cls));
    const TITLE = any(['GatheringProductionSkillPanel_title', 'AlchemyPanel_title', 'EnhancingPanel_title'].map(cls));
    const ACTIONS = any(['GatheringProductionSkillPanel_skillActions', 'AlchemyPanel_alchemyAction', 'EnhancingPanel_enhancingAction'].map(cls));
    const DRINKS = any(['GatheringProductionSkillPanel_consumablesContainer', 'AlchemyPanel_consumablesContainer', 'EnhancingPanel_consumablesContainer'].map(cls));
    const Z = 146; // the header: over the chat, under the bar
    // The id outweighs the game's own long selectors
    const on = 'html.mwa-f-theatre ', game = on + '#root ', noChat = 'html.mwa-f-theatre:not(.mwa-f-chat) #root ', typing = 'html.mwa-f-theatre.mwa-typing ';

    addStyle('mwa-theatre', `
        html.mwa-f-theatre{--mwa-rail:0rem;--mwa-side:6.5rem;--mwa-scene:calc((100vw - var(--mwa-rail))*.54)}
        html.mwa-nav.mwa-f-theatre{--mwa-bar:0rem;--mwa-rail:3.5rem}
        html.mwa-nav.mwa-f-theatre.mwa-typing{--mwa-rail:0rem}
        ${on}body>#root{width:auto;margin-left:var(--mwa-rail)}
        ${game}${cls('GamePage_middlePanel')}{min-width:0!important;width:100%!important}
        ${game}${MAIN}{height:100%!important;min-height:0!important}
        ${game}${cls('GamePage_middlePanel')}>.gutter{display:none}

        ${on}#mwa-bar{flex-direction:column;top:0;right:auto;width:var(--mwa-rail);height:auto;border-top:0;border-right:1px solid var(--color-midnight-400,#323450)}
        ${on}#mwa-bar button{flex:1 1 0;width:100%;min-height:2.75rem}
        ${on}#mwa-bar button>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
        ${on}#mwa-bar button.on{background:var(--color-midnight-500,#2c2e45)}
        ${on}#mwa-bar button.on::before{top:22%;bottom:22%;left:0;right:auto;width:3px;height:auto;border-radius:0 3px 3px 0}
        ${on}#mwa-bar .mwa-badge{top:calc(50% - 1.25rem)}
        ${on}#mwa-sheet .panel{top:0;right:auto;width:min(60%,32rem);max-height:none;padding:.75rem;border-top:0;border-right:1px solid var(--color-midnight-300,#393a5b);border-radius:0 1rem 1rem 0;animation-name:mwa-left}
        ${on}#mwa-sheet .grip{display:none}
        ${on}#mwa-sheet .grid{grid-template-columns:repeat(auto-fill,minmax(4.75rem,1fr))}
        ${on}#mwa-sheet .grid button{min-height:3.75rem}
        @keyframes mwa-left{from{transform:translateX(-40%);opacity:.4}}
        ${LAUNCHERS.map((l) => on + l).join()}{display:none!important}

        ${game}${HEAD}{position:fixed;z-index:${Z};top:0;left:var(--mwa-rail);right:0;width:auto;visibility:hidden;background:var(--color-midnight-700,#20212f);border-radius:0 0 1rem 1rem;box-shadow:0 0 0 1px var(--color-midnight-400,#323450);touch-action:none}
        ${game}${cls('Header_actionName')}{flex-wrap:wrap;height:auto}
        ${game}${cls('Header_communityBuffs')}:has(.tm-buff-remaining){padding-bottom:.75rem}
        ${game}.tm-buff-remaining{bottom:-.75rem!important;padding:0!important}
        ${game}${HEAD}:has(${QUEST}){transform:none!important;visibility:hidden!important}
        ${game}${QUEST}{position:fixed;left:var(--mwa-rail);width:auto;right:0;visibility:visible}

        #mwa-now{all:unset;position:fixed;z-index:120;top:0;right:0;box-sizing:border-box;display:flex;align-items:center;gap:.3125rem;height:1.5rem;max-width:min(15rem,30%);padding:0 .5rem;overflow:hidden;border-radius:0 0 0 .5rem;background:var(--color-midnight-800-opacity-80,rgba(25,26,36,.8));color:var(--color-neutral-200,#d0d0d0);font:.6875rem/1.5rem Roboto,sans-serif}
        #mwa-now::after{content:"";position:absolute;inset:0;background:#fff;opacity:0}
        #mwa-now:active::after{opacity:.08}
        #mwa-now .mwa-icon{flex:none;width:.875rem;height:.875rem}
        #mwa-now b{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
        #mwa-now span{flex:none;color:var(--color-neutral-400,#a1a1a1);font-variant-numeric:tabular-nums;white-space:nowrap}
        #mwa-now.idle b{color:var(--color-orange-550,#ee9a1d)}
        #mwa-now i{position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--color-space-400,#768ae2);transform:scaleX(0);transform-origin:0 50%}
        #mwa-now.life i{background:var(--color-hitpoints,#2fc4a7)}
        #mwa-now.fight{width:var(--mwa-side);max-width:none;border-radius:0;background:none}
        #mwa-now.fight span{display:none}
        #mwa-now.work{max-width:min(11rem,24%)}
        ${typing}#mwa-now{display:none}

        ${game}${any(['TasksPanel_totalTaskPoints', 'GuildPanel_totalGuildPoints', 'LabyrinthPanel_totalLabyrinthPoints', 'AchievementsPanel_pointsContainer', 'CowbellStorePanel_supporterPoints', 'CowbellStorePanel_famePoints'].map(cls))}{left:8.5rem;right:auto;text-align:left}

        ${game}${COMBAT}>${cls('CombatPanel_title')}{position:absolute;right:.25rem;bottom:.25rem;z-index:2;margin:0;font-size:0}
        ${game}${cls('MainPanel_subPanelContainer')}{position:relative}
        ${game}${COMBAT}>${cls('CombatPanel_title')}>${cls('CombatPanel_guideTooltipContainer')}{position:static;margin:0}
        ${game}${COMBAT}>${cls('CombatPanel_tabsComponentContainer')}{height:100%;min-height:0}
        ${game}${COMBAT}>*>*>${TABS}{position:absolute;z-index:2;top:1.5rem;right:0;width:var(--mwa-side);max-height:8.25rem;margin:0;border:0}
        ${game}${COMBAT}>*>*>${TABS} .MuiTabs-flexContainer{flex-direction:column;gap:1px!important}
        ${game}${COMBAT}>*>*>${TABS} .MuiTab-root{width:100%;max-width:none;min-width:0!important;min-height:2.6875rem;padding:.125rem .25rem;border-radius:0;font-size:.75rem;line-height:1.2}
        ${game}${COMBAT}>*>*>${cls('TabsComponent_tabPanelsContainer')}>${cls('TabPanel_tabPanel')}{box-sizing:border-box;padding:0 var(--mwa-side) 0 0}
        ${game}${BATTLE}{flex-direction:row}
        ${game}${COMBAT} ${BATTLE}{width:calc(100% + var(--mwa-side))}
        ${game}${BATTLE} ${cls('BattlePanel_battleArea')}{flex:1 1 0;width:auto;min-width:0;min-height:0;height:100%}
        ${game}${INFO}{box-sizing:border-box;width:var(--mwa-side);height:100%;margin:0;border-top:0;border-left:1px solid var(--color-midnight-400,#323450);border-radius:0;padding:.25rem .125rem 1.5rem}
        ${game}${COMBAT} ${INFO}{padding-top:10rem}
        ${game}${INFO} ${cls('BattlePanel_infoContainer')}{flex-direction:column;align-items:stretch;gap:.25rem}
        ${game}${INFO} ${any(['BattlePanel_combatConsumables', 'BattlePanel_combatAbilities'].map(cls))}{flex:none;width:100%}
        ${game}${INFO} ${any(['BattlePanel_combatConsumables', 'BattlePanel_combatAbilities'].map(cls))}>${cls('BattlePanel_label')}{display:none}
        ${game}${INFO} ${any(['BattlePanel_combatAbilityGrid', 'BattlePanel_combatConsumableGrid'].map(cls))}{padding-top:0;grid-template-columns:repeat(3,auto);gap:2px}
        ${game}${INFO} ${cls('BattlePanel_buttonsContainer')}{width:auto;max-width:none;margin:0 .125rem}
        ${game}${INFO} ${cls('BattlePanel_buttonsContainer')} button{min-height:2.25rem}
        @media (max-width:48rem){${game}${cls('BattlePanel_battleArea')} ${cls('BattlePanel_combatUnitGrid')}{grid-template-columns:repeat(auto-fit,min(6.875em,77px))}}

        ${game}${SKILL}{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:auto minmax(0,1fr) auto;align-items:stretch;overflow:hidden}
        ${game}${SKILL}>*{grid-column:2}
        ${game}${SKILL}>${TITLE}{grid-column:2/-1;grid-row:1;max-width:calc(100% - 12.5rem);box-sizing:border-box;margin:.125rem 1.5rem .25rem .5rem;display:flex;align-items:center;gap:.5rem;font-size:1.0625rem;line-height:1.5rem;white-space:nowrap}
        ${game}${SKILL}>${TITLE}>${any(['GatheringProductionSkillPanel_guideTooltipContainer', 'AlchemyPanel_guideTooltipContainer', 'EnhancingPanel_guideTooltipContainer'].map(cls))}{position:static;flex:none;margin:0}
        ${game}${SKILL}>${TITLE}>:is(input,button){box-sizing:border-box;flex:0 1 7rem;min-width:0;width:auto!important;height:1.5rem;margin:0!important;padding:0 .375rem!important;font-size:.6875rem!important}
        ${game}${SKILL}>${ACTIONS}{grid-row:2;min-width:0;max-width:none;overflow:auto;overscroll-behavior:contain}
        ${game}${SKILL}>${DRINKS}{grid-column:3;grid-row:2;box-sizing:border-box;width:6.5rem;margin:0;border-top:0;border-left:1px solid var(--color-midnight-400,#323450);border-radius:0;overflow:auto}
        ${game}${SKILL}>.mlc-scene{grid-column:1;grid-row:1/-1;width:var(--mwa-scene);height:auto;margin:0;border-radius:0}
        ${game}${SKILL}>.mlc-scene~${ACTIONS}{grid-column:2/-1}
        ${game}${SKILL}>.mlc-scene~${DRINKS}{grid-column:2/-1;grid-row:3;width:auto;border-left:0;border-top:1px solid var(--color-midnight-400,#323450)}
        ${game}${SKILL}>.mlc-scene~${DRINKS}>${any(['GatheringProductionSkillPanel_label', 'AlchemyPanel_label', 'EnhancingPanel_label'].map(cls))}{display:none}
        ${typing}#root ${SKILL}>:is(${TITLE},${DRINKS},.mlc-scene){display:none}

        ${noChat}${CHAT}{position:fixed;z-index:140;top:0;bottom:0;right:0;width:max(22.5rem,45%);height:auto!important;min-height:0;background:var(--color-midnight-700,#20212f);box-shadow:0 0 0 1px var(--color-midnight-400,#323450)}
        ${noChat}${cls('GamePage_chatCollapsed')} ${CHAT}{visibility:hidden}
    `);

    // ── the line that says what runs ──
    // Until header.js brings app.status(), runBar() and leftText(): the same shape, with what the page shows. Delete with the merge.
    if (!app.status) {
        let last = {};
        const read = () => {
            const name = $(cls('Header_displayName')), icon = $(`${cls('Header_icon')} use`), idle = !$(cls('Header_stopButtonContainer'));
            return { avatar: [], action: idle || !name ? '' : name.textContent.replace(/\s*\([^)]*\)\s*$/, ''), icon: !idle && icon ? icon.getAttribute('href') : '', progress: null, endsAt: null, queued: 0, idle };
        };
        app.status = () => last;
        watch(() => { if (!$(HEAD)) return; const next = read(); if (JSON.stringify(next) === JSON.stringify(last)) return; last = next; dispatchEvent(new CustomEvent('mwa-status', { detail: next })); });
    }
    const run = typeof runBar === 'function' ? runBar : (fill, progress) => { fill.style.transform = `scaleX(${(progress && progress.value) || 0})`; };
    const left = typeof leftText === 'function' ? leftText : (endsAt) => Math.max(0, Math.round((endsAt - Date.now()) / 60000)) + 'm';

    const line = el('button'), name = el('b'), time = el('span'), edge = el('i');
    let icon = null, tick = 0;
    line.id = 'mwa-now'; line.type = 'button';
    line.addEventListener('click', guard(() => { buzz('tap'); head.toggle(); }));
    function tell() {
        clearTimeout(tick);
        if (!line.isConnected) return;
        const { action, icon: href, progress, endsAt, queued, idle, hp } = app.status(), rest = endsAt ? endsAt - Date.now() : 0;
        const text = idle ? T('Idle', '空闲') : action, more = [rest > 0 ? left(endsAt) : '', queued ? '+' + queued : ''].filter(Boolean).join(' · ');
        if (name.textContent !== text) name.textContent = text;
        if (time.textContent !== more) time.textContent = more;
        if ((icon ? icon.dataset.href : '') !== href) { if (icon) icon.remove(); icon = href ? spriteIcon(href) : null; if (icon) { icon.dataset.href = href; line.prepend(icon); } }
        time.hidden = !more;
        line.classList.toggle('idle', idle); line.classList.toggle('life', !!hp);
        line.setAttribute('aria-label', [text, rest > 0 ? T(left(endsAt) + ' left', '剩余 ' + left(endsAt)) : '', queued ? T(queued + ' more waiting', `队列中还有 ${queued} 个`) : '', T('Show the header', '显示顶栏')].filter(Boolean).join(T(', ', '，')));
        run(edge, hp ? { value: Math.min(1, hp.now / (hp.max || 1)) } : progress);
        if (rest > 0 && !document.hidden) tick = setTimeout(guard(tell), rest > 36e5 ? 30000 : rest > 6e4 ? 5000 : 1000);
    }
    line.append(name, time, edge);
    addEventListener('mwa-status', guard(tell));
    document.addEventListener('visibilitychange', guard(tell));

    /** Which part of the page the line has to fit in. The game keeps a second, hidden page around at times. */
    const open = (sel) => $$(sel).some((e) => !e.closest(cls('MainPanel_hidden')));
    function place() {
        const at = open(COMBAT) ? 'fight' : open(SKILL) ? 'work' : '';
        if (line.dataset.at === at) return;
        line.dataset.at = at;
        line.classList.toggle('fight', at === 'fight'); line.classList.toggle('work', at === 'work');
    }

    // ── the game's own header ──
    const head = slider({ find: () => $(HEAD), side: () => 'top', z: Z });
    // What was opened from the header lies over it and goes first
    addEventListener('mwi-app-back', guard((event) => { if (head.isOpen && closeGameLayer()) event.preventDefault(); }));
    addEventListener('click', guard((event) => { if (head.isOpen && event.target.closest && event.target.closest(`#mwa-bar,${cls('Header_avatarMenu')} button,${cls('Header_quest')}`)) head.close(); }), true);
    let shownPage = '';
    /** A link in the header leads to another page */
    function follow() {
        const now = ((currentEntries || []).find((e) => e.active) || {}).key || '';
        if (now !== shownPage && head.isOpen) head.close();
        shownPage = now;
    }

    // ── turning the phone ──
    // The browser keeps how many pixels a list is scrolled, which is another place once the rows are longer. So the entry
    // at the top is noted whenever scrolling ends, and brought back there.
    let anchor = null, noted = 0, from = null;
    const scrollerOf = (e) => { for (let n = e.parentElement; n && !n.matches(MAIN); n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n; return null; };
    function note() {
        noted = 0;
        if (!from.isConnected || !from.scrollTop) { anchor = null; return; }
        const box = from.getBoundingClientRect(), e = document.elementsFromPoint(box.left + box.width / 2, box.top + 12).find((x) => from.contains(x) && x !== from && x.clientHeight < box.height / 2);
        anchor = e ? { e, y: e.getBoundingClientRect().top - box.top } : null;
    }
    document.addEventListener('scroll', (event) => {
        if (!framed() || !event.target.closest || !event.target.closest(MAIN)) return;
        from = event.target; clearTimeout(noted); noted = setTimeout(guard(note), 150);
    }, { capture: true, passive: true });
    function restore() {
        const list = anchor && anchor.e.isConnected && scrollerOf(anchor.e);
        if (list) list.scrollTop += anchor.e.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.y;
    }

    const isField = (e) => !!e && /^(INPUT|TEXTAREA)$/.test(e.tagName);
    /** The keyboard leaves about 160 px. The field has to be in them, and nothing else may have moved for good. */
    function showField() {
        const field = document.activeElement;
        if (isField(field) && field.closest('#root') && !field.closest(CHAT)) field.scrollIntoView({ block: 'center', behavior: 'instant' });
    }

    /** An open foldable is as low as a phone on its side while its keyboard is up, but its screen is not */
    const TALL = matchMedia('(min-device-height:37.5rem)');
    const isOnlyKeyboard = () => TALL.matches && (document.documentElement.classList.contains('mwa-typing') || isField(document.activeElement));

    const check = feature('theatre', {
        when: () => sideways() && !isOnlyKeyboard() && !!$(cls('GamePage_gamePanel')),
        needs: { head: HEAD, main: MAIN, middle: cls('GamePage_middlePanel'), rail: cls('GamePage_navPanel'), link: cls('NavigationBar_navigationLink') },
        on() {
            layout(); // the bar, at any width
            head.keep();
        },
        update() {
            if (!line.isConnected) { document.body.append(line); line.dataset.at = '-'; tell(); }
            place();
            follow(); head.keep();
        },
        off() {
            head.free(); line.remove(); clearTimeout(tick);
            layout();
            if (!NARROW.matches) scriptLayers().forEach((e) => { if (placed.has(e)) release(e); });
        },
    });
    SIDEWAYS.addEventListener('change', guard(() => { clearTimeout(noted); check(); placePanels(); restore(); soon(); }));
    addEventListener('resize', guard(() => { if (hasTheatre() && innerHeight < 256) requestAnimationFrame(guard(showField)); }));
})();
