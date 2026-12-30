// The app's own settings, as one more tab on the game's Settings page. The game's tabs and panels stay as they are: while
// ours is chosen, a class on <html> keeps the others out of sight. Scripts add tabs of their own there in much the same way.
// Nothing is changed here. Every control asks the app (SettingChange.kt has the list), and its answer comes through configure().

(() => {
    const TABS = `${cls('SettingsPanel_tabsComponentContainer')}>${cls('TabsComponent_tabsComponent')}`;
    const LIST = `${TABS}>${cls('TabsComponent_tabsContainer')} [role="tablist"]`, PANELS = `${TABS}>${cls('TabsComponent_tabPanelsContainer')}`;
    const PROJECT = 'https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android';
    const on = 'html.mwa-app-tab ', our = '#mwa-settings ';

    addStyle('mwa-settings-style', `
        ${on}${PANELS}>:not(#mwa-settings){display:none!important}
        ${on}${LIST}>:not(#mwa-settings-tab){background:var(--color-midnight-500,#2c2e45)!important}
        #mwa-settings{display:none;box-sizing:border-box;width:100%;height:100%;padding:.25rem 1rem 1.5rem;overflow:hidden auto;overscroll-behavior:contain;color:var(--color-neutral-100,#e7e7e7);font:.875rem/1.35 Roboto,sans-serif;text-align:left}
        ${on}#mwa-settings{display:block}
        ${our}[hidden]{display:none!important}
        ${our}section{max-width:34rem;margin:0 auto 1.25rem}
        ${our}h2{margin:.5rem 0 .25rem;padding-bottom:.375rem;border-bottom:1px solid var(--color-divider,#323450);font-size:1rem;font-weight:600;text-align:center}
        ${our}h3{margin:.625rem 0 .375rem;font-size:inherit;font-weight:500}
        ${our}p{margin:.5rem 0}
        ${our}b{font-weight:500}
        ${our}small{display:block;color:var(--color-space-300,#98a7e9);font-size:.75rem;line-height:1.35}
        ${our}fieldset{min-width:0;margin:0;padding:0;border:0;transition:opacity .15s}
        ${our}fieldset:disabled{opacity:.45}
        ${our}.warn{color:var(--color-orange-550,#ee9a1d)}

        ${our}label{position:relative;display:flex;align-items:center;box-sizing:border-box;gap:.75rem;min-height:3rem;padding:.375rem 0;cursor:pointer}
        ${our}label>span{flex:1;min-width:0;overflow-wrap:anywhere}
        ${our}input{-webkit-appearance:none;appearance:none;position:relative;flex:none;box-sizing:border-box;margin:0;cursor:pointer}
        ${our}:disabled,${our}:disabled label{cursor:auto}
        ${our}:focus{outline:none}
        ${our}:focus-visible{outline:2px solid var(--color-space-300,#98a7e9);outline-offset:2px}

        ${our}[role="switch"]{width:2.75rem;height:1.5rem;border:1px solid var(--color-midnight-100,#454771);border-radius:1rem;background:var(--color-midnight-600,#26273a);transition:background .15s}
        ${our}[role="switch"]::after{content:"";position:absolute;top:.1875rem;left:.1875rem;width:1rem;height:1rem;border-radius:50%;background:var(--color-neutral-400,#a1a1a1);transition:transform .15s,background .15s}
        ${our}[role="switch"]:checked{border-color:transparent;background:var(--color-space-600,#4357af)}
        ${our}[role="switch"]:checked::after{background:#fff;transform:translateX(1.25rem)}

        ${our}.themes{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:.25rem;max-width:24rem}
        ${our}.themes label{flex-direction:column;gap:.25rem;font-size:.75rem;text-align:center}
        ${our}.themes input{width:2.5rem;height:2.5rem;border:1px solid var(--color-midnight-100,#454771);border-radius:50%;background:var(--base)}
        ${our}.themes input::after{content:"";position:absolute;top:50%;left:50%;width:.75rem;height:.75rem;margin:-.375rem;border-radius:50%;background:var(--accent)}
        ${our}.themes input:checked{border:3px solid var(--accent)}

        ${our}.views label{margin-bottom:.5rem;padding:.625rem .75rem;border-radius:.25rem;background:var(--color-midnight-800,#191a24)}
        ${our}.views input{position:static;width:1.25rem;height:1.25rem;border:2px solid var(--color-neutral-400,#a1a1a1);border-radius:50%}
        ${our}.views input::before{content:"";position:absolute;top:0;right:0;bottom:0;left:0;border:1px solid var(--color-midnight-300,#393a5b);border-radius:.25rem}
        ${our}.views input:checked{border:.375rem solid var(--color-space-400,#768ae2);background:#fff}
        ${our}.views input:checked::before{border-color:var(--color-space-400,#768ae2)}

        ${our}.volume{flex-wrap:wrap;gap:0;padding-bottom:0}
        ${our}.volume output{color:var(--color-space-300,#98a7e9);font-variant-numeric:tabular-nums}
        ${our}[type="range"]{flex:1 1 100%;width:100%;height:2.5rem;background:none;touch-action:pan-y}
        ${our}[type="range"]::-webkit-slider-runnable-track{height:.375rem;border-radius:1rem;background:linear-gradient(to right,var(--color-space-400,#768ae2) var(--at),var(--color-midnight-300,#393a5b) var(--at))}
        ${our}[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;width:1.25rem;height:1.25rem;margin-top:-.4375rem;border-radius:50%;background:var(--color-space-100,#dde2f8)}

        ${our}button{display:flex;align-items:center;justify-content:center;width:auto;min-width:min(100%,14rem);height:auto;min-height:2.75rem;margin:.625rem auto;padding:.375rem 1rem;font-size:inherit;line-height:1.25;white-space:normal}
        ${our}a{display:flex;align-items:center;justify-content:center;min-height:2.75rem;color:var(--color-space-300,#98a7e9);text-align:center}
    `);

    // ── the controls ──
    const updates = []; // each brings one control in line with config
    const set = (key, value) => post('set', { key, value });
    const text = (tag, words, className) => el(tag, className, words);

    /** One line: what it is, what it does, and the control. Named apart, so that a screen reader says the name first. */
    function row(key, control, title, more) {
        const label = el('label'), words = el('span'), name = text('b', title);
        name.id = 'mwa-set-' + key;
        words.append(name);
        control.setAttribute('aria-labelledby', name.id);
        if (more) { const note = text('small', more); note.id = name.id + '-more'; words.append(note); control.setAttribute('aria-describedby', note.id); }
        label.append(words, control);
        return label;
    }
    function toggle(key, title, more, then) {
        const input = el('input');
        input.type = 'checkbox'; input.setAttribute('role', 'switch');
        input.addEventListener('change', guard(() => { set(key, input.checked); if (then) then(input.checked); }));
        updates.push(() => { input.checked = !!config[key]; });
        return row(key, input, title, more);
    }
    /** One out of several. options: [value, title, more, what else to do to the control] */
    function choice(key, title, className, now, options) {
        const group = el('div', className);
        group.setAttribute('role', 'radiogroup'); group.setAttribute('aria-label', title);
        for (const [value, name, more, dress] of options) {
            const input = el('input'), line = row(`${key}-${value}`, input, name, more);
            input.type = 'radio'; input.name = 'mwa-' + key; input.value = value;
            line.prepend(input);
            if (dress) dress(input);
            input.addEventListener('change', guard(() => set(key, value)));
            updates.push(() => { input.checked = now() === value; });
            group.append(line);
        }
        return group;
    }
    const button = (label, run) => { const b = el('button', gameButton(), label); b.type = 'button'; b.addEventListener('click', guard(run)); return b; };
    const section = (title, ...parts) => { const s = el('section'); s.append(text('h2', title), ...parts); return s; };

    function look() {
        const swatch = (base, accent) => (input) => { input.style.setProperty('--base', base); input.style.setProperty('--accent', accent); };
        const themes = choice('theme', T('Theme', '主题'), 'themes', () => config.theme, [
            ['game', T('Game', '游戏'), '', swatch('#131c37', '#748ce7')],
            ['amoled', T('Black', '纯黑'), '', swatch(THEMES.amoled.base, '#e7e7e7')],
            ['nebula', T('Nebula', '星云'), '', swatch(THEMES.nebula.base, '#a272e4')],
            ['ember', T('Ember', '余烬'), '', swatch(THEMES.ember.base, '#ee9a1d')],
            ['jade', T('Jade', '翡翠'), '', swatch(THEMES.jade.base, '#2fc4a7')],
        ]);
        // After a start without scripts the page is in Classic View whatever was chosen. savedView is the choice then.
        const views = choice('mobileView', T('View', '视图'), 'views', () => config.savedView ?? config.mobileView, [
            [false, T('Classic View', '经典视图'), T('The game\'s own layout, with its sidebar.', '游戏原本的布局，带侧边栏。')],
            [true, T('Mobile View', '手机视图'), canFrame ? T('Bottom bar, chat that slides up, and a wide view when you turn your phone.', '底部导航栏、上滑聊天，横屏时使用宽屏界面。')
                : T('A bottom bar. Update Android System WebView for the rest of it.', '底部导航栏。更新 Android System WebView 后可使用其余部分。')],
        ]);
        const note = text('p', '');
        note.setAttribute('role', 'status');
        updates.push(() => {
            const isNow = NARROW.matches || SIDEWAYS.matches, isEver = isNow || Math.min(screen.width, screen.height) <= 768; // see NARROW
            views.hidden = !isEver;
            const words = !isEver ? T('This screen is too large for Mobile View, so the game keeps its own layout.', '屏幕较大，不适用手机视图，因此使用游戏原本的布局。')
                : config.savedView !== undefined ? T('Started without scripts, so this time the game is in Classic View. Reload the game to go back to your choice.', '本次以无脚本方式启动，因此使用经典视图。重新加载游戏即可恢复你的选择。')
                    : !isNow ? T('On this screen, Mobile View shows when you hold it upright.', '在此屏幕上，竖屏时才会显示手机视图。') : '';
            if (note.textContent !== words) note.textContent = words;
            note.hidden = !words;
        });
        const floating = toggle('floating', T('Floating window', '悬浮窗'), T('Keep watching in a small window when you leave the app.', '离开应用后，在小窗口中继续观看。'));
        updates.push(() => { floating.hidden = !config.canFloat; });
        return section(T('Look', '外观'), text('h3', T('Theme', '主题')), themes, text('h3', T('View', '视图')), views, note, floating,
            toggle('celebrations', T('Level-up and rare drop effects', '升级与稀有掉落特效'), T('Shows a full-screen effect when something special happens.', '发生特别的事情时显示全屏特效。')));
    }

    function sound() {
        const silent = text('p', T('Your phone\'s media volume is at 0.', '手机的媒体音量为 0。'), 'warn');
        silent.setAttribute('role', 'status');
        const volume = el('input'), percent = el('output'), line = row('soundVolume', volume, T('Volume', '音量')), parts = el('fieldset');
        let isPulled = false; // what the app answers meanwhile is older than the finger
        const show = () => { percent.textContent = volume.value + '%'; volume.setAttribute('aria-valuetext', percent.textContent); volume.style.setProperty('--at', percent.textContent); };
        volume.type = 'range'; volume.min = 0; volume.max = 100; volume.step = 1;
        line.className = 'volume'; volume.before(percent);
        volume.addEventListener('input', guard(() => { isPulled = true; show(); }));
        volume.addEventListener('change', guard(() => { isPulled = false; show(); set('soundVolume', +volume.value); post('soundTest'); }));
        parts.append(line, toggle('fight', T('Fight sounds', '战斗音效')), toggle('skills', T('Skill sounds', '技能音效')),
            toggle('rewards', T('Reward sounds', '奖励音效'), T('Level-ups and rare finds.', '升级和稀有发现。')));
        updates.push(() => {
            silent.hidden = config.soundBlocked !== 'volume';
            parts.disabled = !config.sound;
            if (!isPulled) { volume.value = config.soundVolume; show(); }
        });
        return section(T('Sound', '声音'), toggle('sound', T('Sound effects', '音效'), T('Plays alongside your music and follows the media volume.', '可与你的音乐同时播放，跟随媒体音量。'), (isOn) => { if (isOn) post('soundTest'); }), silent, parts);
    }

    const vibration = () => section(T('Vibration', '振动'),
        toggle('haptics', T('Taps and rewards', '点击与奖励'), T('Vibrate on taps, level-ups and rare finds.', '点击、升级和稀有发现时振动。')),
        toggle('fightHaptics', T('Fights', '战斗'), T('Vibrate when you hit, land a critical hit, make a kill or go down.', '命中、暴击、击杀或倒下时振动。')));

    const back = () => section(T('Back button', '返回键'), toggle('backToCharacters', T('Back goes to character select', '返回键回到角色选择'),
        T('When nothing is open any more, Back takes you to your characters. Press it once more there to leave the app.', '没有打开的窗口时，按返回键会回到角色选择。在那里再按一次即可离开应用。')));

    function home() {
        const s = section(T('Home screen', '主屏幕'), text('p', T('A widget with your characters. Tap one to open the game with it.', '显示你的角色的小组件。点击角色即可直接进入游戏。')),
            button(T('Add character widget', '添加角色小组件'), () => post('addWidget')));
        updates.push(() => { s.hidden = !config.canAddWidget; });
        return s;
    }

    function about() {
        const link = text('a', T('Project page on GitHub', 'GitHub 项目页面'));
        link.href = PROJECT; link.target = '_blank'; link.rel = 'noopener';
        return section(T('About', '关于'), text('p', T('Version ', '版本 ') + config.version),
            text('p', T('This is an unofficial app made by a fan. It isn\'t made or supported by the developers of Milky Way Idle.', '这是由玩家制作的非官方应用，并非由 Milky Way Idle 的开发者制作或支持。')), link);
    }

    // ── the tab ──
    let tab = null, panel = null, isChosen = false, veiled = [];
    let cameFrom = '', wantedUntil = 0; // set by openSettings()
    const refresh = () => { if (isChosen) for (const update of updates) update(); };

    function build() {
        tab = el('button'); tab.id = 'mwa-settings-tab'; tab.type = 'button';
        tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', 'mwa-settings');
        tab.addEventListener('click', guard(() => show(true)));
        panel = el('div'); panel.id = 'mwa-settings';
        panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', tab.id);
        panel.append(look(), sound(), vibration(), back(), home(), section(T('Scripts', '脚本'), button(T('Manage scripts', '管理脚本'), () => post('scripts'))), about());
    }
    /** Only one tab may call itself the chosen one. The others get it back before anybody else hears of the tap. */
    function veil() { for (const other of $$(`${LIST}>[aria-selected="true"]`)) if (other !== tab) { other.setAttribute('aria-selected', 'false'); veiled.push(other); } }
    function show(want) {
        if (isChosen && !want) cameFrom = '';
        isChosen = want;
        document.documentElement.classList.toggle('mwa-app-tab', want);
        tab.classList.toggle('Mui-selected', want);
        tab.setAttribute('aria-selected', String(want));
        tab.tabIndex = want ? 0 : -1;
        if (want) { panel.style.display = ''; veil(); refresh(); return; } // a script that shows its own tab may have hidden it
        panel.style.display = ''; // Toolasha shows and hides all panels by hand
        for (const other of veiled) if (other.classList.contains('Mui-selected')) other.setAttribute('aria-selected', 'true'); // the game moves on as soon as another has the focus, before the tap
        veiled = [];
    }
    /** The game draws the page when it is opened, and at times anew */
    const place = guard(() => {
        const list = $(LIST), panels = $(PANELS), like = list && $$('[role="tab"]', list).find((t) => t !== tab);
        if (!like || !panels || !window.MwiNative) { if (isChosen) show(false); return; }
        if (!tab) build();
        if (tab.parentElement !== list) {
            const label = $(cls('TabsComponent_badge'), like);
            tab.className = like.className;
            refill(tab, el('span', label ? label.className : '', T('App', '应用')));
            list.append(tab);
            show(isChosen);
        }
        if (panel.parentElement !== panels) panels.append(panel);
        if (performance.now() < wantedUntil) { wantedUntil = 0; tab.click(); tab.focus({ preventScroll: true }); }
    });
    watch(place);
    document.addEventListener('click', () => setTimeout(place)); // sooner than the watchers, or the tab would pop up late
    onConfig(refresh);
    addEventListener('resize', guard(refresh));

    // At the window, so that it comes before the game and any script
    addEventListener('click', guard((event) => { const other = isChosen && event.target.closest && event.target.closest(`${LIST}>*`); if (other && other !== tab) show(false); }), true);
    /** The game chooses the tab that the arrow keys lead to */
    addEventListener('keyup', guard(() => {
        const at = document.activeElement?.closest(`${LIST}>*`);
        if (at && at === tab && !isChosen) tab.click(); else if (at && at !== tab && isChosen) show(false);
    }));

    /** Opens the page and our tab on it, from any entry of ours or from the app. The page is a quiet one, so this needs no tap. */
    app.openSettings = guard((event) => {
        const top = topLayer(), from = navEntries().find((e) => e.active);
        if (top && (top.own || top.e.matches('.MuiTooltip-popper'))) closeTop(top); // the menu this was chosen from
        if (from && from.key !== 'settings') cameFrom = from.key;
        wantedUntil = performance.now() + 3000;
        goTo('settings', event);
        setTimeout(place);
    });
    // Back to where the player was, if that page opens without asking the server, or else to the game's own tab
    onBack(() => {
        if (!isChosen || !shown(panel)) return false;
        const to = cameFrom, last = veiled[0];
        show(false);
        if (to) goTo(to); else if (last && last.isConnected && ![...$(PANELS).children].some(shown)) press(last); // put away by hand as well
        return true;
    }, -1);
})();
