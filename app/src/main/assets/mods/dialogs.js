// The game's menus and dialogs from the bottom of the screen. They come and go with React, so all of this is style: the
// game opens them, and closes them itself when a sheet is pulled down, tapped beside or left with Back.

(() => {
    const DIALOG = '.MuiDialog-root';
    const MODAL = cls('_modalContainer'), MARKET = cls('_marketplaceModalContainer'), QUEST = cls('QuestModal_open');
    const LAYERS = `body>${MENU},${DIALOG},${MODAL},${MARKET},${QUEST}`;
    const PULLED = ':is(input,textarea,select,[draggable="true"],[class*="_dragHandle__"])'; // these have their own use for a finger
    const Z = 1069; // under the game's menus
    const IN = '.24s cubic-bezier(.2,.8,.3,1)', on = 'html.mwa-f-dialogs:not(#m) ';
    const LOW = '@media ' + SIDEWAYS.media;

    // The three shapes a sheet has: what slides, and what scrolls in it
    const BOX = `:is(${MODAL}>${cls('_modal')},${MARKET}>${cls('_marketplaceModal')},${cls('QuestModal_questModal')},.MuiDialog-paper,${MENU}>.MuiTooltip-tooltip)`;
    const BODY = `:is(${cls('_modal')}>${cls('_modalContent')},${cls('_marketplaceModalContent')},${cls('QuestModal_questModalContentInner')})`;
    const VEILS = `:is(${MODAL}>${cls('_background')},${MARKET}>${cls('_marketplaceModalBackdrop')},${cls('QuestModal_background')})`;
    const CROSS = `:is(${cls('_modal')}>${cls('_closeButton')},${cls('_marketplaceModalCloseButton')},${cls('QuestModal_closeButton')})`;
    const DETAIL = `${BODY} ${cls('SkillActionDetail_skillActionDetail')}`, MARKETING = `${BODY} ${cls('MarketplacePanel_modalContent')}`;
    const FOOT = `:is(${BODY}>button${cls('Button_button')}:last-of-type,${BODY}>*>button${cls('Button_button')}:last-of-type)`;
    const FEET = `:is(${['_postButtonContainer', '_buttonContainer', '_buttonsContainer', '_creatorCodeButtons', '_markButtons', '_footer', '_createFooter'].map((c) => `${BODY}>*>${cls(c)}:last-child`).join()},${DETAIL} ${cls('SkillActionDetail_buttonsContainer')},${cls('QuestModal_buttonContainer')})`;
    const ACTIONS = `:is(${cls('ctionMenu')},${cls('Header_avatarMenu')},${cls('_partySlotMenu')},${cls('_actionButtons')},${cls('_playerButtons')},${cls('_modButtons')})`;
    const PICKER = `:is(${cls('ItemSelector_itemList')},${cls('_availableAbilities')},${cls('_availableTalismans')})`;

    addStyle('mwa-dialogs', `
        ${on}${BOX}{--mwa-sheet:var(--color-midnight-700,#20212f);--spacing-xxs:.125rem;--spacing-xs:.25rem;--spacing-xs-plus:.375rem;--spacing-sm:.5rem;--spacing-sm-plus:.625rem;--spacing-md:.75rem;--spacing-lg:1rem;--spacing-xl:1.5rem;--font-size-xs:.6875rem;--font-size-sm:.8125rem;--font-size-base:.875rem;--font-size-md:1rem;--font-size-lg:1.0625rem;--radius-sm:.375rem;--button-height-small:2.75rem;--button-height-normal:2.75rem;--button-height-large:2.75rem;--button-min-width-small:2.75rem;--button-min-width-normal:2.75rem;--input-height-small:2.75rem;--input-height-normal:2.75rem;--form-control-height-small:2.75rem;--form-control-height-normal:2.75rem;--form-control-height-large:2.75rem;--item-size-small:2.75rem;--item-size-normal:3.25rem;--item-size-large:4rem;--icon-size-tiny:1rem;--icon-size-small:1.5rem;--icon-size-normal:2rem;
            position:relative;box-sizing:border-box;grid-area:1/1;place-self:end stretch;display:flex;flex-direction:column;width:100%;min-width:0;max-width:none!important;height:auto;min-height:0;max-height:85%;margin:0!important;padding:1.25rem 0 0;border:0;border-radius:1rem 1rem 0 0;background:var(--mwa-sheet);box-shadow:0 0 0 1px var(--color-midnight-400,#323450);font-size:.875rem;line-height:1.35;animation:mwa-rise ${IN}}
        ${on}${BOX}::before{content:"";position:absolute;top:.5rem;left:50%;width:2.25rem;height:.25rem;margin-left:-1.125rem;border-radius:1rem;background:var(--color-midnight-100,#454771)}
        ${on}${MODAL}>${cls('_modal')}:not(:has(>${cls('_closeButton')}))::before{display:none}
        html.mwa-f-dialogs.mwa-typing:not(#m) ${BOX}{max-height:calc(100% - .5rem)}
        @keyframes mwa-rise{from{transform:translateY(100%)}}
        @keyframes mwa-dim{from{opacity:0}}

        ${on}:is(${MODAL},${MARKET},${cls('QuestModal_questModalContainer')}){position:fixed;inset:0;width:auto;height:auto}
        ${on}${cls('QuestModal_questModalContainer')}:not(${QUEST}){pointer-events:none}
        ${on}${VEILS}{background:#08090e;opacity:.62;animation:mwa-dim .16s;touch-action:none}
        ${on}${BODY}{box-sizing:border-box;flex:0 1 auto;min-height:0;padding:0 1rem;overflow:hidden auto;overscroll-behavior:contain;scroll-padding:1rem 0 5rem}
        ${on}${BODY}>:not(button){flex:none;box-sizing:border-box;width:100%!important;max-width:none!important;min-width:0;height:auto;overflow:visible}
        ${on}${BODY}>:last-child:not(button){padding-bottom:1rem}
        ${on}${BODY}>:last-child:is(:has(>:is(button:last-of-type,[class*="utton"]:last-child)),${cls('SkillActionDetail_skillActionDetail')}){padding-bottom:0}
        ${on}:is(${BODY},${BODY}>*)>${cls('_header')}{padding:0 2.25rem;font-size:1.0625rem;font-weight:500;line-height:1.3;text-align:center}
        ${on}${CROSS}{position:absolute;z-index:3;top:.375rem;right:.25rem;box-sizing:border-box;width:2.75rem;height:2.75rem;margin:0;padding:.875rem;opacity:.75}
        ${on}${CROSS}::after{content:none}
        ${on}${BODY}>*>${cls('_closeButton')}{display:none}

        ${on}${FOOT}{position:sticky;z-index:2;bottom:1rem;flex:none;align-self:stretch;width:100%;margin:.5rem 0 1rem;box-shadow:0 .25rem 0 1rem var(--mwa-sheet)}
        ${on}${FEET}{position:sticky;z-index:2;bottom:0;order:9;flex:none;align-self:stretch;box-sizing:border-box;width:auto;margin:0 -1rem;padding:.5rem 1rem 1rem;background:var(--mwa-sheet)}
        ${on}${FEET}:has(>button:nth-child(2)),${on}${FEET}:has(>div:nth-child(2)){display:flex;gap:.5rem}
        ${on}${FEET}>*{flex:1 1 0;min-width:0}
        ${on}${FEET} button{width:100%}

        ${on}${DETAIL}{display:block;min-height:0}
        ${on}${DETAIL} ${cls('SkillActionDetail_regularComponent')}{min-width:0;max-width:none;padding:0;overflow:visible;gap:.5rem}
        ${on}${DETAIL} ${cls('SkillActionDetail_name')}{padding:0 2.25rem;font-size:1.0625rem;font-weight:500;line-height:1.3;text-align:center}
        ${on}${DETAIL} ${cls('SkillActionDetail_content')}{flex:none;overflow:visible;margin-bottom:.25rem}
        ${on}${DETAIL} ${cls('SkillActionDetail_info')}{grid-template-columns:auto 1fr;gap:.375rem 1rem;align-items:start}
        ${on}${DETAIL} ${cls('SkillActionDetail_info')}>*{margin:0;line-height:1.75rem}
        ${on}${DETAIL} ${cls('SkillActionDetail_actionContainer')}{display:contents}
        ${on}${DETAIL} :is(${cls('SkillActionDetail_loadoutDropdown')},${cls('SkillActionDetail_maxActionCountInput')}){height:auto;min-height:2.75rem;gap:.5rem}
        ${on}${DETAIL} :is(${cls('SkillActionDetail_loadoutDropdown')},${cls('SkillActionDetail_maxActionCountInput')})>${cls('SkillActionDetail_label')}{flex:none;width:4.5rem;margin:0;text-align:left}
        ${on}${DETAIL} ${cls('SkillActionDetail_maxActionCountInput')}>${cls('SkillActionDetail_input')}{flex:1;max-width:none}
        ${on}${DETAIL} ${cls('SkillActionDetail_maxActionCountInput')}>button{flex:none}
        ${on}${DETAIL} ${cls('SkillActionDetail_loadoutDropdown')}>${cls('Dropdown_dropdown')}{flex:1;max-width:none}
        ${on}${DETAIL} ${cls('SkillActionDetail_loadoutDropdown')} .MuiFormControl-root{width:100%;max-width:none}
        ${on}${DETAIL} :is(${cls('SkillActionDetail_levelRequirement')},${cls('SkillActionDetail_expGain')}){display:flex;align-items:center;gap:.25rem}

        ${on}${MARKETING}{gap:.5rem}
        ${on}${MARKETING} ${cls('MarketplacePanel_itemContainer')}{flex:none}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')}{flex:none;align-self:stretch;align-items:stretch}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')}>${cls('MarketplacePanel_label')}{margin:0 0 .25rem}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')} :is(${cls('MarketplacePanel_priceInputs')},${cls('MarketplacePanel_quantityInputs')}){gap:.5rem}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')} :is(${cls('MarketplacePanel_priceInputs')},${cls('MarketplacePanel_quantityInputs')})>${cls('MarketplacePanel_buttonContainer')}{width:3.5rem}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')} ${cls('MarketplacePanel_input')}{flex:1;width:auto}
        ${on}${MARKETING} ${cls('MarketplacePanel_inputContainer')} ${cls('MarketplacePanel_priceFeedback')}{align-self:center;max-width:100%}
        ${on}:is(${MARKET},${cls('SharableProfile_modalContainer')},${cls('SharableGuildProfile_modalContainer')})>:is(${cls('_marketplaceModal')},${cls('_modal')}){height:85%}
        ${on}:is(${cls('SharableProfile_modalContent')},${cls('SharableGuildProfile_modalContent')},${cls('_marketplaceModalContent')}){flex:1}

        ${on}${BOX} ${cls('Input_input')}{box-sizing:border-box;padding:0 .625rem;border:1px solid var(--color-midnight-300,#393a5b);border-radius:.375rem;background:var(--color-midnight-900,#131419);color:var(--color-text-dark-mode,#e7e7e7);font-size:1rem}
        ${on}${BOX} ${cls('Input_clearButton')}{top:0;right:0;width:2.75rem;height:2.75rem;padding:.875rem}
        ${on}${BOX} ${cls('Dropdown_dropdown')} :is(.MuiFormControl-root,.MuiInputBase-root){border-radius:.375rem;background:var(--color-midnight-900,#131419);color:var(--color-text-dark-mode,#e7e7e7)}
        ${on}${BOX} ${cls('Dropdown_dropdown')} .MuiInputBase-root{box-shadow:inset 0 0 0 1px var(--color-midnight-300,#393a5b)}
        ${on}${BOX} ${cls('Dropdown_dropdown')} .MuiSelect-icon{color:inherit}
        ${on}${BOX} ${cls('Dropdown_dropdown')} .MuiSelect-select{box-sizing:border-box;height:100%;display:flex;align-items:center;padding:0 1.5rem 0 .625rem}
        ${on}${BODY} ${cls('_itemRequirements')}{align-items:center}
        ${on}:is(${cls('OfflineProgressModal_itemList')},${cls('OfflineProgressModal_expList')}){justify-content:start;grid-template-columns:repeat(auto-fill,2.75rem);gap:.375rem}
        ${on}${cls('OfflineProgressModal_expList')}{grid-template-columns:repeat(3,1fr)}
        ${on}${cls('SharableProfile_statsSection')}{box-sizing:border-box;width:100%;max-width:18rem}
        ${on}${MARKET} table button{min-width:2.75rem;padding:0 .25rem;white-space:nowrap;gap:.125rem}
        ${on}${BOX} .MuiBadge-badge{min-width:1rem;height:1rem;font-size:.6875rem}
        ${on}${BOX} .MuiTabs-root{min-height:2.75rem}
        ${on}${BOX} .MuiTab-root{min-height:2.75rem;font-size:.8125rem}
        ${on}${BOX} ${cls('Item_inline')}{height:1.75rem;padding:0 .5rem;position:relative;overflow:visible}
        ${on}${BOX} ${cls('Item_inline')}${cls('Item_clickable')}::after{content:"";position:absolute;inset:-.5rem 0}

        ${on}body>.MuiTooltip-popper{inset:auto 0 0!important;width:auto!important;margin:0!important;transform:none!important}
        ${on}${MENU}>.MuiTooltip-tooltip{max-height:85vh;overflow:hidden}
        html.mwa-f-dialogs.mwa-typing:not(#m) ${MENU}>.MuiTooltip-tooltip{max-height:calc(100vh - .5rem)}
        ${on}${MENU}>.MuiTooltip-tooltip>*{flex:0 1 auto;box-sizing:border-box;width:100%!important;min-width:0;min-height:0;max-height:none;padding:.25rem 1rem 1rem;overflow:hidden auto;overscroll-behavior:contain}
        ${on}${MENU} ${ACTIONS}{display:flex;flex-flow:row wrap;justify-content:center;gap:.5rem}
        ${on}${MENU} ${ACTIONS} ${ACTIONS}{flex:1 1 100%;margin:0}
        ${on}${MENU} ${ACTIONS}>*{flex:1 1 100%;box-sizing:border-box;max-width:100%;margin:0}
        ${on}${MENU} ${ACTIONS}>button{flex:1 1 calc(50% - .25rem);width:auto;min-width:0;height:auto;min-height:2.75rem;padding:.25rem .5rem;line-height:1.15}
        ${on}${MENU} ${ACTIONS}>:first-child:not(button){margin-bottom:.25rem;font-size:1.0625rem;line-height:1.3;text-align:center;justify-content:center}
        ${on}${MENU} ${cls('Item_amountInputContainer')}{height:2.75rem;gap:.5rem}
        ${on}${MENU} ${cls('Item_amountInputContainer')} ${cls('Item_button')}{flex:none;width:3.5rem}
        ${on}${MENU} ${PICKER}{width:100%;max-height:none;padding:.125rem;overflow:visible;grid-template-columns:repeat(auto-fill,var(--item-size-normal));gap:.5rem;justify-content:center}
        ${on}${MENU} ${cls('ItemSelector_menu')}>${cls('Input_inputContainer')}{position:sticky;z-index:2;top:0;margin-bottom:.25rem;box-shadow:0 0 0 .25rem var(--mwa-sheet)}
        ${on}${MENU}>.MuiTooltip-tooltip:has(${cls('ItemSelector_menu')}>${cls('Input_inputContainer')}){height:66vh}
        html.mwa-f-dialogs.mwa-typing:not(#m) ${MENU}>.MuiTooltip-tooltip:has(${cls('ItemSelector_menu')}>${cls('Input_inputContainer')}){height:100vh}
        ${on}${MENU} ${cls('QueuedActions_label')}{font-size:1.0625rem}
        ${on}${MENU} ${cls('QueuedActions_upgradeButtonContainer')}{width:auto}
        ${on}${MENU} ${cls('QueuedActions_upgradeButtonContainer')}>*{flex:1}
        ${on}${MENU} ${cls('QueuedActions_action')} ${cls('QueuedActions_dragHandle')}{box-sizing:border-box;min-width:2rem;height:2.75rem;margin:0 0 0 -.5rem;justify-content:center}
        ${on}${MENU} ${cls('CombatTriggersSetting_triggerInputs')}{max-height:none;overflow:visible}
        ${on}${MENU} ${cls('CombatTriggersSetting_combatTrigger')} ${cls('CombatTriggersSetting_inputs')}{flex:1;width:auto;gap:.375rem}

        ${on}body>${NOTE}{bottom:var(--mwa-note,calc(var(--mwa-bar,0rem) + .5rem))!important}
        ${on}${NOTE}>.MuiTooltip-tooltip{--spacing-xs:.25rem;--spacing-sm:.5rem;--spacing-md:.75rem;--font-size-xs:.6875rem;--font-size-sm:.8125rem;--font-size-base:.8125rem;--font-size-md:.9375rem;--icon-size-tiny:1rem;--icon-size-small:1.5rem;box-sizing:border-box;width:fit-content;min-width:0;max-width:min(100% - 1rem,26rem)!important;max-height:calc(100vh - var(--mwa-note,calc(var(--mwa-bar,0rem) + .5rem)) - .5rem);margin:0 auto!important;padding:.625rem .75rem;border-radius:.75rem;font-size:.8125rem;animation:mwa-note .14s ease-out}
        @keyframes mwa-note{from{opacity:0;transform:translateY(.5rem)}}

        ${on}${DIALOG} .MuiDialog-container{align-items:flex-end}
        ${on}${DIALOG} .MuiBackdrop-root{background:#08090e9e}
        ${on}${DIALOG} ${cls('DialogModal_title')}{flex:none;margin:0 1rem .5rem;font-size:1.0625rem;text-align:center}
        ${on}${DIALOG} ${cls('DialogModal_message')}{flex:0 1 auto;min-height:0;margin:0;padding:.5rem 1rem;overflow:auto;overscroll-behavior:contain;font-size:.9375rem;line-height:1.45;text-align:center}
        ${on}${DIALOG} ${cls('DialogModal_buttonsContainer')}{flex:none;width:auto;margin:0;padding:.75rem 1rem 1rem;gap:.5rem}
        ${on}${DIALOG} ${cls('DialogModal_buttonsContainer')} ${cls('DialogModal_buttonContainer')}{flex:1 1 7rem;width:auto}
        ${on}${DIALOG} ${cls('DialogModal_buttonsContainer')} button{width:100%;height:auto;min-height:2.75rem;line-height:1.2}
        ${on}.MuiModal-root>.MuiPaper-root:has(.MuiMenuItem-root){border-radius:.625rem;background:var(--color-midnight-500,#2c2e45);color:var(--color-text-dark-mode,#e7e7e7);box-shadow:0 .5rem 1.5rem #08090e99}
        ${on}.MuiModal-root .MuiMenuItem-root{min-height:2.75rem!important;padding:.25rem 1rem!important;font-size:.9375rem!important;white-space:normal}
        ${on}.MuiModal-root .MuiMenuItem-root.Mui-selected{background:var(--color-midnight-300,#393a5b);color:#fff}

        ${on}${cls('QuestModal_questModal')}{align-items:stretch;animation:none;transform:translateY(100%);transition:transform ${IN}}
        ${on}${QUEST} ${cls('QuestModal_questModal')}{transform:none}
        ${on}${cls('QuestModal_npcContainer')}{position:absolute;left:1rem;bottom:100%;margin:0 0 -.25rem}
        ${on}${cls('QuestModal_questModalContent')}{display:contents}
        ${on}${cls('QuestModal_questModalContentInner')}{gap:.5rem}
        ${on}${cls('QuestModal_instructions')}{min-height:0}
        ${on}${cls('QuestModal_buttonContainer')}{width:auto!important}

        ${LOW}{
            ${on}${BOX}{max-width:30rem!important;--item-size-large:2.75rem;max-height:92%;justify-self:center}
            ${on}${MENU}>.MuiTooltip-tooltip{max-height:92vh;margin:0 auto!important}
            ${on}:is(${MARKET},${cls('SharableProfile_modalContainer')},${cls('SharableGuildProfile_modalContainer')})>:is(${cls('_marketplaceModal')},${cls('_modal')}){height:92%}
        }
        @media (prefers-reduced-motion:reduce){${on}:is(${BOX},${VEILS},${NOTE}>.MuiTooltip-tooltip){animation:none;transition:none}}
    `);

    // ── the sheet on top ──
    const veil = el('div', 'mwa-veil'); // the game puts nothing behind its menus
    let isOn = false, isArmed = false, drag = null;

    /** A layer of the game as { layer, box, veil }, or null when it is not a sheet (a drop-down, one of ours) */
    function sheetOf(top) {
        const layer = top && !top.own && top.e, box = layer && $(BOX, layer);
        if (!box) return null;
        const isWindow = !layer.matches(`${DIALOG},${MENU}`);
        if (isWindow && (!$(CROSS, layer) || isPlayersOwn(layer))) return { layer, box, isFast: true }; // the game wants an answer first, or the chat its tap
        return { layer, box, veil: isWindow ? $(VEILS, layer) : layer.matches(MENU) ? veil : $('.MuiBackdrop-root', layer) };
    }
    const topSheet = () => sheetOf(topLayer());

    const moved = (box) => new DOMMatrix(getComputedStyle(box).transform).m42;
    const runs = new Set(); // sheets that slide out, or have and are to be closed any moment
    /** What tells one dialog from the next in the same place: a question by its words, a window by what is drawn into it */
    const contentOf = (layer, box) => (layer.matches(DIALOG) ? box.textContent : ($(BODY, box) || box).firstElementChild);
    /** Slides a sheet out, then lets the game close it. If the game does not, or shows something else there by now, it comes back. */
    function leave(sheet, ms = 180) {
        const { layer, box } = sheet;
        if (leaving.has(layer)) return;
        const content = contentOf(layer, box), from = moved(box), options = { duration: calm() ? 0 : ms, easing: 'cubic-bezier(.4,0,.7,.4)', fill: 'forwards' };
        const moves = [box.animate([{ transform: `translateY(${from}px)` }, { transform: 'translateY(100%)' }], options)];
        if (sheet.veil) moves.push(sheet.veil.animate([{ opacity: getComputedStyle(sheet.veil).opacity }, { opacity: 0 }], options));
        release(sheet);
        leaving.add(layer);
        const run = { layer, moves, timer: 0, isWaiting: true };
        runs.add(run);
        const close = guard(() => {
            run.isWaiting = false;
            const isSame = () => layer.isConnected && $(BOX, layer) === box && contentOf(layer, box) === content;
            if (isSame() && !isPlayersOwn(layer)) closeLayer({ e: layer }); else { comeBack(run); return; }
            if (isSame()) run.timer = setTimeout(comeBack, 350, run); else comeBack(run); // the game fades some of them out
        });
        if (options.duration) run.timer = setTimeout(close, options.duration); else close();
    }
    function comeBack(run) {
        clearTimeout(run.timer);
        runs.delete(run); leaving.delete(run.layer);
        for (const move of run.moves) move.cancel();
        soon();
    }
    onBack(() => [...runs].some((run) => run.isWaiting), Infinity); // one Back, one dialog: not the next one down as well
    /** Takes back what a pull has changed */
    function release({ box, veil: back, pace, was }) {
        if (pace === undefined) return;
        box.style.removeProperty('transform'); box.style.transition = pace;
        if (back) back.style.opacity = was;
    }

    // ── the finger ──
    /** Not far enough, or cut short: it springs back */
    function giveUp() {
        const was = drag; drag = null;
        if (!was || !was.isOurs) return;
        if (!calm()) was.box.animate([{ transform: `translateY(${was.by}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.3,1)' });
        release(was);
    }
    onInterrupt(giveUp);
    const begin = guard((event) => {
        giveUp();
        if (!isOn || event.touches.length !== 1 || !event.target.closest || event.target.closest(PULLED)) return;
        const sheet = topSheet();
        if (!sheet || !sheet.box.contains(event.target)) return;
        for (let n = event.target; n && n !== sheet.box.parentElement; n = n.parentElement) if (n.scrollTop > 0) return;
        const { clientX: x, clientY: y } = event.touches[0];
        drag = { ...sheet, x, y, isOurs: false, by: 0, speed: 0, when: event.timeStamp, was: sheet.veil ? sheet.veil.style.opacity : '' };
    });
    function move(event) {
        if (!drag || event.touches.length !== 1) return;
        const { clientX: x, clientY: y } = event.touches[0];
        if (!drag.isOurs) {
            const down = y - drag.y, aside = Math.abs(x - drag.x);
            if (Math.abs(down) < SLACK && aside < SLACK) return;
            if (down <= aside) { drag = null; return; }
            Object.assign(drag, { isOurs: true, y, height: drag.box.offsetHeight, pace: drag.box.style.transition });
            for (const run of drag.box.getAnimations()) run.cancel(); // still on its way in
            drag.box.style.transition = 'none';
        }
        if (event.cancelable) event.preventDefault();
        const pull = Math.max(0, y - drag.y), by = drag.isFast ? 40 * (1 - Math.exp(-pull / 120)) : pull, dt = Math.max(1, event.timeStamp - drag.when);
        drag.speed = drag.speed * 0.4 + ((by - drag.by) / dt) * 0.6; drag.by = by; drag.when = event.timeStamp;
        drag.box.style.transform = `translateY(${by.toFixed(1)}px)`;
        if (drag.veil) drag.veil.style.opacity = VEIL * Math.max(0, 1 - by / drag.height);
    }
    const end = guard((event) => {
        const was = drag, speed = !was || event.timeStamp - was.when > 80 ? 0 : was.speed; // px in a millisecond
        if (was && was.isOurs && !was.isFast && event.type === 'touchend' && (speed > 0.5 || (was.by > was.height * 0.35 && speed > -0.2))) { drag = null; leave(was, Math.max(80, Math.min(180, (was.height - was.by) / Math.max(speed, 1.5)))); } else giveUp();
    });
    /** Only while a sheet is up: this makes the page wait before it scrolls */
    function arm(want) {
        if (want === isArmed) return;
        isArmed = want;
        if (want) addEventListener('touchmove', move, { passive: false }); else removeEventListener('touchmove', move, { passive: false });
    }
    addEventListener('touchstart', begin, { passive: true, capture: true });
    for (const type of ['touchend', 'touchcancel']) addEventListener(type, end, { passive: true, capture: true });

    // ── the other ways out: beside it, the cross, Back ──
    for (const type of ['touchend', 'mousedown']) veil.addEventListener(type, (event) => event.stopPropagation()); // the game would close the menu at once
    veil.addEventListener('click', guard(() => { const sheet = topSheet(); if (sheet && sheet.veil === veil) leave(sheet); }));
    addEventListener('click', guard((event) => {
        if (!isOn || !event.isTrusted || !event.target.closest || event.target === veil) return;
        const isBeside = event.target.matches(`${VEILS},.MuiDialog-container`);
        if (!isBeside && !event.target.closest(CROSS)) return;
        const sheet = topSheet();
        if (!sheet || sheet.isFast || !sheet.layer.contains(event.target)) return;
        event.stopPropagation(); event.preventDefault();
        leave(sheet);
    }), true);
    slideOut = (top) => {
        const sheet = isOn && sheetOf(top);
        if (!sheet || sheet.isFast) return false;
        leave(sheet);
        return true;
    };
    // The game closes a menu as soon as anything else is touched, so a question over the menu would take it along
    for (const type of ['touchend', 'mousedown']) document.addEventListener(type, guard((event) => { if (isOn && $(`body>${MENU}`) && !topLayer()?.e.matches(MENU)) event.stopImmediatePropagation(); })); // ours is the first listener there
    addEventListener('click', () => { if (isOn) setTimeout(() => { if (isOn) arm(!!$(LAYERS)); }, 50); }, true); // a task opens by its class alone, which nobody hears of

    // ── menus and notes hang on the page body ──
    let isGoing = false, finger = { y: 0, at: -1e4 };
    addEventListener('pointerdown', (event) => { finger = { y: event.clientY, at: performance.now() }; }, { passive: true, capture: true });
    function showVeil(want) {
        if (want === (!!veil.isConnected && !isGoing)) return;
        const now = veil.isConnected ? +getComputedStyle(veil).opacity : 0;
        for (const run of veil.getAnimations()) run.cancel();
        isGoing = !want; veil.style.opacity = want ? VEIL : 0;
        if (want) { veil.style.zIndex = Z; document.body.append(veil); if (!calm()) veil.animate([{ opacity: now }, { opacity: VEIL }], 160); return; }
        if (calm() || now < 0.05) { veil.remove(); return; }
        veil.animate([{ opacity: now }, { opacity: 0 }], 140).onfinish = () => { if (isGoing) veil.remove(); };
    }
    /** Above the bar, unless the finger is there */
    function place(note) {
        const card = note.firstElementChild;
        note.style.removeProperty('--mwa-note');
        if (!card || performance.now() - finger.at > 2000) return;
        const top = card.offsetTop + note.getBoundingClientRect().top;
        if (finger.y > top - 24) note.style.setProperty('--mwa-note', Math.round(innerHeight - finger.y + 36) + 'px');
    }
    const look = guard((changes) => {
        if (!isOn) return;
        const menu = $(`body>${MENU}`);
        if (menu && !veil.isConnected && $(cls('Header_avatarMenu'), menu)) addMenuEntries();
        showVeil(!!menu);
        arm(!!$(LAYERS));
        for (const { addedNodes } of changes || []) for (const node of addedNodes) if (node.nodeType === 1 && node.matches(NOTE)) place(node);
    });
    const looker = new MutationObserver(look); // hears only what comes and goes directly on the body, so it may stay

    addEventListener('resize', guard(() => {
        const field = document.activeElement;
        if (isOn && field && /^(INPUT|TEXTAREA)$/.test(field.tagName) && field.closest(BOX)) field.scrollIntoView({ block: 'nearest' }); // the keyboard has come up
    }));

    const check = feature('dialogs', {
        when: () => framed() && (NARROW.matches || SIDEWAYS.matches),
        needs: { page: cls('GamePage_gamePanel') },
        on() { isOn = true; looker.observe(document.body, { childList: true }); look(); },
        update() { arm(!!$(LAYERS)); },
        off() {
            isOn = false; arm(false); looker.disconnect();
            for (const run of [...runs]) comeBack(run);
            if (drag && drag.isOurs) release(drag);
            drag = null;
            isGoing = false; veil.remove();
            for (const note of $$('.MuiTooltip-popper')) note.style.removeProperty('--mwa-note');
        },
    });
    for (const query of [NARROW, SIDEWAYS]) query.addEventListener('change', check);
})();
