// ==UserScript==
// @name         Header stand-in
// @run-at       document-idle
// ==/UserScript==
// What Toolasha and MWITools put into the game's header, by the class names our style sheets know and from memory of how they
// do it: texts behind the action's name, totals below the level, the time left on each buff. It writes them again when they go.
const part = (stem) => document.querySelector(`[class*="${stem}__"]`);
function put(parent, className, text, css = '') {
    if (!parent) return;
    let e = parent.querySelector(':scope>.' + className);
    if (!e) { e = document.createElement('span'); e.className = className; e.style.cssText = css; parent.append(e); }
    if (e.textContent !== text) e.textContent = text;
}
function draw() {
    const end = new Date(Date.now() + 8.2 * 36e5).toTimeString().slice(0, 5);
    put(part('Header_displayName'), 'mwi-appended-stats', ` (7.95s) 452/hr · Queue 11h 40m → ${end}`, 'margin-left:4px;color:#98a7e9');
    put(part('Header_info'), 'mwi-networth-header', 'Net worth: 1.24B', 'font-size:13px;white-space:nowrap');
    put(part('Header_info'), 'mwi-market-order-totals', 'Buy 21M · Sell 4.4M', 'font-size:13px;white-space:nowrap');
    for (const buff of document.querySelectorAll('[class*="CommunityBuff_communityBuff__"]')) put(buff, 'tm-buff-remaining', '1d 6h', 'position:absolute;bottom:-14px;left:0;font-size:10px');
    window.__headerSeen = part('Header_header') && part('Header_header').getBoundingClientRect().height; // some measure it to place things
}
draw(); setInterval(draw, 1000);
