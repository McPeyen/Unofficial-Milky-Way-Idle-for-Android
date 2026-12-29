// Entries in the game's own menus for screens that live in the app. The page builds these menus when they are opened,
// so they are added whenever they are missing.

const ENTRIES = [['scripts', T('Scripts', '脚本')], ['settings', T('App settings', '应用设置')], ['reload', T('Reload game', '重新加载游戏')]];
const gameButton = () => { const b = $(`button${cls('Button_button')}`); return b ? [...b.classList].filter((c) => /^Button_(button|fullWidth)__/.test(c)).join(' ') : ''; };

watch(() => {
    const menu = $(cls('Header_avatarMenu'));
    if (menu && !$('[data-mwa]', menu)) {
        const title = $(cls('Header_menuTitle'), menu), like = $('button', menu);
        for (const [type, label] of [...ENTRIES].reverse()) {
            const b = el('button', like ? like.className : gameButton(), label);
            b.type = 'button'; b.dataset.mwa = type;
            b.addEventListener('click', () => post(type));
            if (title) title.after(b); else menu.prepend(b);
        }
    }
    const tab = $(cls('SettingsPanel_gameTab'));
    if (tab && !$('[data-mwa]', tab)) {
        const row = el('div'); row.dataset.mwa = 'row';
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;grid-column:1/-1;margin:.5rem 0';
        for (const [type, label] of ENTRIES) { const b = el('button', gameButton(), label); b.type = 'button'; b.addEventListener('click', () => post(type)); row.append(b); }
        tab.prepend(row);
    }
});
