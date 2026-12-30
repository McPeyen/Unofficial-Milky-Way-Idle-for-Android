// Entries in the game's own menus for what belongs to the app. The page builds these menus when they are opened,
// so they are added whenever they are missing.

const ENTRIES = [['scripts', T('Scripts', '脚本')], ['settings', T('App settings', '应用设置')], ['reload', T('Reload game', '重新加载游戏')]];
/** What scripts registered with GM_registerMenuCommand, by script. The app has no toolbar icon to list them under. */
function scriptCommands() {
    const groups = new Map();
    for (const command of window.__mwiMenuCommands || []) {
        if (!groups.has(command.script)) groups.set(command.script, []);
        groups.get(command.script).push(command);
    }
    return groups;
}

const gameButton = () => { const b = $(`button${cls('Button_button')}`); return b ? [...b.classList].filter((c) => /^Button_(button|fullWidth)__/.test(c)).join(' ') : ''; };

/** Also called by dialogs.js, before the menu is drawn */
function addMenuEntries() {
    const menu = $(cls('Header_avatarMenu'));
    if (menu && !$('[data-mwa]', menu)) {
        const title = $(cls('Header_menuTitle'), menu), like = $('button', menu);
        for (const [type, label] of [...ENTRIES].reverse()) {
            const b = el('button', like ? like.className : gameButton(), label);
            b.type = 'button'; b.dataset.mwa = type;
            b.addEventListener('click', (event) => { if (type === 'settings') app.openSettings(event); else post(type); });
            if (title) title.after(b); else menu.prepend(b);
        }
        // The bottom bar's own sheet lists these when it is showing
        if (!document.documentElement.classList.contains('mwa-nav')) {
            for (const commands of scriptCommands().values()) for (const command of commands) {
                const b = el('button', like ? like.className : gameButton(), command.caption);
                b.type = 'button'; b.dataset.mwa = 'command';
                b.addEventListener('click', (event) => command.run(event));
                menu.append(b);
            }
        }
    }
}
watch(() => {
    addMenuEntries();
    const tab = $(cls('SettingsPanel_gameTab'));
    if (tab && !$('[data-mwa]', tab)) {
        const row = el('div'); row.dataset.mwa = 'row';
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;grid-column:1/-1;margin:.5rem 0';
        for (const [type, label] of ENTRIES.filter(([t]) => t !== 'settings')) { const b = el('button', gameButton(), label); b.type = 'button'; b.addEventListener('click', () => post(type)); row.append(b); }
        tab.prepend(row);
    }
});
