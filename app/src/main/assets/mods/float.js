// Picture in picture. Keep the skill title laid out: Living Combat uses its size to decide whether to draw.
(() => {
    addStyle('mwa-float-style', `
        html.mwa-float{zoom:var(--mwa-zoom)!important;width:400px!important;height:225px!important;overflow:hidden!important;--mwa-bar:0px!important}
        html.mwa-float body{visibility:hidden!important;overflow:hidden!important;background:var(--color-background-game,#131c37)}
        html.mwa-float body>:not(#root):not(#mwa-watch),html.mwa-float .mlc-quick{display:none!important}
        html.mwa-float [data-mlc-quick]:not([data-mlc-rail]){padding-top:0!important}
        html.mwa-float [data-mwa-scene],html.mwa-float #mwa-watch{
            visibility:visible!important;position:fixed!important;top:0!important;left:0!important;z-index:2147483647!important;
            box-sizing:border-box!important;width:400px!important;height:225px!important;max-width:none!important;max-height:none!important;
            margin:0!important;border-radius:0!important;overflow:hidden!important;pointer-events:none!important}
        #mwa-watch{display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--color-midnight-700,#20212f);
            color:#fff;text-align:center;font:600 27px/1.2 Roboto,sans-serif;padding:24px}
        #mwa-watch strong{max-height:3.6em;overflow:hidden;overflow-wrap:anywhere}
        #mwa-watch div{width:100%;height:12px;border-radius:6px;background:#ffffff26;overflow:hidden;margin:20px 0 12px}
        #mwa-watch div[hidden]{display:none}
        #mwa-watch i{display:block;height:100%;background:#85dbc4;transform-origin:left}
        #mwa-watch small{color:#c9d2f7;font-variant-numeric:tabular-nums}
    `);

    const game = () => stage === 'game' && $(cls('GamePage_gamePanel')) && $(cls('NavigationBar_navigationLink'));
    const status = () => app.status?.() || { idle: !$(cls('Header_stopButtonContainer')), action: $(cls('Header_displayName'))?.textContent.trim() };
    let reported;
    function report() {
        if (!stage) return;
        let ok = false;
        if (config.floating !== false && game() && !$('#mwa-sheet.open,#mwa-sound,.mlc-modal') && !layers.length) {
            try { ok = status().idle === false && !topLayer(); } catch (e) { /* wait for a working header */ }
        }
        if (ok !== reported) { reported = ok; post('watch', { ok }); }
    }
    watch(report);
    onConfig(report);
    addEventListener('mwa-status', guard(report));
    addEventListener('click', soon, true); // a task opens by its class alone, which the watchers do not hear of

    let requested = false, previous, hadZones = false, scene, card, title, fill, time, timer;
    /** Those of Combat itself. The zones have tabs of their own, further in. */
    const tabs = () => $$(`${cls('CombatPanel_tabsComponentContainer')} [role="tab"]`).filter((e, i, all) => e.closest('[role="tablist"]') === all[0].closest('[role="tablist"]')), isChosen = (e) => e.getAttribute('aria-selected') === 'true';
    function showFight() {
        if (previous || hadZones || topLayer()) return;
        const entries = navEntries(), current = entries.find((e) => e.active), fight = entries.find((e) => e.key === 'combat');
        if (!current || !fight || (!fight.active && !QUIET.includes(current.key))) return; // coming back would ask the server
        if (!fight.active) {
            previous = current.key;
            press(fight.link);
            return;
        }
        // Already on Combat, but looking at the zones, the first tab. Only the battle tab, the last, has a number.
        // Every other tab stays: coming back to Find Party asks the server for its list. There the card is shown.
        const choices = tabs(), battle = choices[choices.length - 1];
        if (choices.length > 1 && isChosen(choices[0]) && /\d/.test(battle.textContent)) { hadZones = true; press(battle); }
    }
    function restore() {
        const key = previous, wasZones = hadZones;
        previous = null; hadZones = false;
        if (!game()) return;
        const choices = tabs();
        if (wasZones && choices.length > 1 && isChosen(choices[choices.length - 1])) press(choices[0]);
        if (key) {
            const entry = navEntries().find((e) => e.key === key);
            if (entry && !entry.active) press(entry.link);
        }
    }

    function remaining(end) {
        if (!end || !Number.isFinite(end)) return '';
        const s = Math.max(0, Math.ceil((end - Date.now()) / 1000)), pad = (n) => String(n).padStart(2, '0');
        return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
    }
    function draw(info) {
        if (!card) {
            card = el('div'); card.id = 'mwa-watch';
            title = el('strong'); fill = el('i'); time = el('small');
            const bar = el('div'); bar.append(fill);
            card.append(title, bar, time);
        }
        if (!card.isConnected) document.body.append(card);
        let { progress, endsAt } = info;
        if (progress) progress = progress.ms ? ((Date.now() - progress.from) / progress.ms) % 1 : progress.value;
        if (info.hp) progress = info.hp.now / (info.hp.max || 1);
        if (!app.status && !info.idle) { // the header part is missing: read the game's own bar
            const bar = $(`${cls('Header_progressBarContainer')} ${cls('ProgressBar_innerBar')}`);
            const timing = bar?.getAnimations?.()[0]?.effect?.getComputedTiming();
            progress = timing?.progress ?? (parseFloat(bar?.style.width) / 100);
            if (timing && !endsAt) endsAt = Date.now() + timing.endTime - timing.localTime;
        }
        const name = info.idle ? T('Idle', '空闲') : info.action || T('In progress', '进行中');
        const left = info.idle ? '' : remaining(endsAt);
        if (title.textContent !== name) title.textContent = name;
        if (time.textContent !== left) time.textContent = left;
        fill.parentElement.hidden = !info.idle && progress == null;
        fill.style.transform = `scaleX(${info.idle ? 0 : Math.max(0, Math.min(1, progress || 0))})`;
    }

    // CSS zoom works on older WebViews too, without asking Android to honour a wide viewport.
    const scale = () => document.documentElement.style.setProperty('--mwa-zoom', Math.min(innerWidth / 400, innerHeight / 225) || 1);
    const refresh = feature('float', {
        when: () => requested && game(),
        needs: { body: () => document.body },
        on() {
            scale();
            document.documentElement.classList.add('mwa-float');
            addEventListener('resize', scale);
            timer = setInterval(refresh, 500);
        },
        update() {
            const info = status(), fighting = !!$(cls('Header_hpMpBars'));
            let next = info.idle ? null : $(cls('BattlePanel_battleArea'));
            if (!info.idle && !next) {
                if (fighting) showFight();
                else next = $('.mlc-stage')?.parentElement;
            }
            if (scene !== next) {
                scene?.removeAttribute('data-mwa-scene');
                scene = next;
                scene?.setAttribute('data-mwa-scene', '');
            }
            if (scene) card?.remove();
            else draw(info);
        },
        off() {
            clearInterval(timer);
            removeEventListener('resize', scale);
            document.documentElement.classList.remove('mwa-float');
            document.documentElement.style.removeProperty('--mwa-zoom');
            scene?.removeAttribute('data-mwa-scene');
            scene = null;
            card?.remove();
            restore();
        },
    });
    app.floating = (on) => { requested = on; refresh(); };
})();
