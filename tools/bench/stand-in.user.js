// ==UserScript==
// @name         Stand-in for Toolasha and MWITools
// @description  Puts the elements we know of these scripts where they put them. Names marked "known" are the ones layout.js cares for, everything else is only similar in size and place.
// @version      1
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// ==/UserScript==
(function () {
    'use strict';
    const $ = (sel, root = document) => root.querySelector(sel), $$ = (sel, root = document) => [...root.querySelectorAll(sel)], cls = (stem) => `[class*="${stem}__"]`;
    const make = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
    const once = (parent, sel, html, how = 'append') => { if (parent && !$(sel, parent)) parent[how](make(html)); };

    function header() {
        once($(cls('Header_actionName')), '.mwi-appended-stats', '<span class="mwi-appended-stats" style="margin-left:8px;color:#9bd">(38.2% eff) 453/hr · 3,766 left · 8h 19m 04s → 19:42 · 118,000 xp/hr</span>'); // known
        for (const buff of $$(`${cls('Header_communityBuffs')}>*`)) { buff.style.position = 'relative'; once(buff, '.tm-buff-remaining', '<div class="tm-buff-remaining" style="position:absolute;bottom:0;left:0;right:0;padding:1px;text-align:center;font-size:10px;white-space:nowrap">1d 6h</div>'); } // known
        const info = $(`${cls('Header_characterInfo')} ${cls('Header_info')}`);
        once(info, '.mwi-networth-header', '<div class="mwi-networth-header" style="font-size:.8rem;white-space:nowrap"><span><span style="display:inline-block;width:16px;height:16px">Net</span> 1.284B</span> <span>Gold: 184M</span></div>'); // known
        once(info, '.mwi-market-order-totals', '<div class="mwi-market-order-totals" style="display:flex;flex-wrap:wrap;gap:8px;height:24px;font-size:.8rem"><div><span>Buy</span> 21.0M</div><div><span>Sell</span> 4.13M</div><div><span>Claim</span> 2.10M</div></div>'); // known
    }
    function panels() {
        for (const title of $$(cls('SkillPanel_title')).concat($$(cls('GatheringProductionSkillPanel_title')))) once(title, '#mwi-action-filter', '<input id="mwi-action-filter" placeholder="Filter actions..." style="padding:8px 12px;width:200px;margin-left:12px">', 'append'); // known
        for (const tile of $$(cls('SkillAction_skillAction'))) tile.style.position = 'relative', once(tile, '.stand-in-profit', '<div class="stand-in-profit" style="position:absolute;bottom:0;left:0;right:0;background:rgba(0,0,0,.7);font-size:.55rem;line-height:1.3;text-align:center">+1.24M/hr<br>118k xp/hr</div>');
        const slots = $(cls('TasksPanel_taskSlotCount'));
        if (slots) for (const text of ['Sort Tasks', '1.2M per task', '61% done']) if (!slots.textContent.includes(text)) slots.append(make(`<span style="margin-left:12px">${text}</span>`));
        for (const item of $$(`${cls('Inventory_items')} ${cls('Item_item')}`)) item.style.position = 'relative', once(item, '.stand-in-price', '<div class="stand-in-price" style="position:absolute;top:1px;left:1px;font-size:.5rem;color:#fc6;pointer-events:none">1.2M</div>');
        for (const menu of $$(cls('Item_actionMenu'))) once(menu, '.stand-in-menu', `<button type="button" class="stand-in-menu ${($('button', menu) || {}).className || ''}">Add to shopping list</button>`);
        for (const link of $$(`${cls('NavigationBar_navigationLink')}:has(${cls('NavigationBar_level')}) ${cls('NavigationBar_textContainer')}`)) once(link, '.stand-in-xp', '<span class="stand-in-xp" style="font-size:9px;white-space:nowrap">1,204,551 xp left</span>');
    }
    function floating() {
        if ($('#mwi-risk-of-ruin-launcher')) return;
        const launcher = make('<button id="mwi-risk-of-ruin-launcher" style="position:fixed;right:16px;bottom:16px;z-index:9000;padding:10px 16px;border-radius:20px">Risk of Ruin</button>'); // known
        const panel = make('<div id="stand-in-panel" style="display:none;position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:9999;width:640px;height:700px;background:#1b1c2b;border:1px solid #667;color:#eee;padding:12px"><div style="display:flex;justify-content:space-between"><b>A script\'s panel</b><button type="button" class="stand-in-close">×</button></div><p>640 x 700, made for a desktop window.</p></div>');
        launcher.addEventListener('click', () => { panel.style.display = 'block'; });
        $('.stand-in-close', panel).addEventListener('click', () => { panel.style.display = 'none'; });
        document.body.append(launcher, panel);
    }
    GM_registerMenuCommand('Open the panel', () => $('#mwi-risk-of-ruin-launcher').click());
    const all = () => { header(); panels(); floating(); };
    let timer = 0;
    new MutationObserver(() => { if (!timer) timer = setTimeout(() => { timer = 0; all(); }, 100); }).observe(document.body, { childList: true, subtree: true });
    all();
})();
