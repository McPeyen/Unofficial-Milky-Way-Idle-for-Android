// Level-ups and rare finds, worked out from what the server says. Drawn over the page and never in the way of a tap.

const rules = { drops: null, names: {} };
const RARE_RATE = 0.002; // at or below this chance per action a drop counts as rare
const HUGE_RATE = 0.0004;
const LEVEL_MILESTONE = 10;

/** item → its best drop chance anywhere, from the game's own data */
function loadRules() {
    if (rules.drops) return rules.drops;
    const util = window.localStorageUtil;
    let data = util && util.getInitClientData ? util.getInitClientData() : null;
    if (typeof data === 'string') data = JSON.parse(data);
    if (!data || !data.itemDetailMap) return null;
    const drops = {};
    const note = (rows) => { for (const d of rows || []) if (d && d.itemHrid && d.dropRate > 0) drops[d.itemHrid] = Math.max(drops[d.itemHrid] || 0, d.dropRate); };
    for (const map of [data.actionDetailMap, data.combatMonsterDetailMap]) for (const d of Object.values(map || {})) { note(d.dropTable); note(d.rareDropTable); }
    for (const [hrid, rate] of Object.entries(drops)) {
        if (rate > RARE_RATE) delete drops[hrid];
        else rules.names[hrid] = (data.itemDetailMap[hrid] || {}).name || '';
    }
    return (rules.drops = drops);
}

const levels = new Map(), stock = new Map();
let loot = null, lootOf = 0, myId = 0;
/** Names in the game's language, taken from what the page shows; the data only has the English ones */
const skillName = (hrid) => (navEntries().find((e) => e.key === hrid.split('/').pop()) || {}).label || titled(hrid);
const itemName = (hrid) => { const use = $$('svg[aria-label] use[href*="items_sprite"]').find((u) => u.getAttribute('href').endsWith('#' + hrid.split('/').pop())); return (use && use.closest('svg').getAttribute('aria-label')) || rules.names[hrid] || titled(hrid); };
const titled = (hrid) => String(hrid || '').split('/').pop().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function readSkills(rows, quiet, tell) {
    for (const row of rows || []) {
        const was = levels.get(row.skillHrid);
        levels.set(row.skillHrid, row.level);
        if (quiet || was === undefined || !(row.level > was) || /total_level$/.test(row.skillHrid)) continue;
        if (tell) alertAway('notifySkillLevelUp', T('Skill Level Up', '技能升级'), skillName(row.skillHrid) + ' ' + row.level);
        celebrate({ kind: 'level', big: row.level % LEVEL_MILESTONE === 0, sprite: 'skills_sprite', icon: row.skillHrid.split('/').pop(), title: T('Level ', '等级 ') + row.level, text: skillName(row.skillHrid) });
    }
}
function found(hrid) {
    const drops = loadRules(), rate = drops && drops[hrid];
    if (!rate) return;
    alertAway('rareFind', T('Rare find', '稀有掉落'), itemName(hrid));
    celebrate({ kind: 'drop', big: rate <= HUGE_RATE, sprite: 'items_sprite', icon: hrid.split('/').pop(), title: itemName(hrid), text: T('Rare find', '稀有掉落') });
}
function readItems(rows, quiet) {
    for (const row of rows || []) {
        const was = stock.get(row.hash) || 0;
        stock.set(row.hash, row.count);
        if (!quiet && row.count > was) found(row.itemHrid);
    }
}

onMessage('init_character_data', (m) => {
    levels.clear(); stock.clear(); loot = null;
    myId = m.character && m.character.id;
    readSkills(m.characterSkills, true);
    readItems(m.characterItems, true);
});
onMessage('skills_updated', (m) => readSkills(m.endCharacterSkills));
onMessage('items_updated', (m) => readItems(m.endCharacterItems, true)); // bought, opened or crafted by hand: not a find
onMessage('action_completed', (m) => {
    readSkills(m.endCharacterSkills, false, true); // the game only notifies about levels from skills_updated
    readItems(m.endCharacterItems, /^\/actions\/(combat|enhancing|alchemy)/.test((m.endCharacterAction || {}).actionHrid || ''));
});
onMessage('new_battle', (m) => {
    const me = (m.players || []).find((p) => p.character && p.character.id === myId);
    if (!me) return;
    const now = {};
    for (const row of Object.values(me.totalLootMap || {})) now[row.itemHrid] = (now[row.itemHrid] || 0) + row.count;
    const fresh = lootOf !== m.combatStartTime;
    if (loot) for (const [hrid, n] of Object.entries(now)) if (n > ((!fresh && loot[hrid]) || 0)) found(hrid);
    loot = now; lootOf = m.combatStartTime;
});

addStyle('mwa-celebrate', `
    #mwa-fx{position:fixed;inset:0;z-index:1500;pointer-events:none;overflow:hidden;contain:strict;font-family:Roboto,sans-serif}
    #mwa-fx canvas{position:absolute;inset:0;width:100%;height:100%}
    #mwa-fx .card{position:absolute;left:50%;top:38%;display:flex;flex-direction:column;align-items:center;gap:.25rem;width:90%;text-align:center;transform:translate(-50%,-50%);animation:mwa-pop 2.8s both}
    #mwa-fx.big::before{content:"";position:absolute;inset:0;background:radial-gradient(circle at 50% 38%,rgba(8,9,14,.86),rgba(8,9,14,.5) 40%,rgba(8,9,14,0) 75%);animation:mwa-calm 2.8s both}
    #mwa-fx .words{display:flex;flex-direction:column;gap:.25rem;min-width:0}
    #mwa-fx.small .card{top:18%;flex-direction:row;gap:.75rem;box-sizing:border-box;width:max-content;max-width:90%;padding:.5rem 1.125rem .5rem .75rem;text-align:left;border-radius:1rem;background:var(--color-midnight-700,#20212f);box-shadow:inset 0 0 0 1px var(--mwa-tint),0 .5rem 1.75rem rgba(0,0,0,.6)}
    #mwa-fx.small .words{gap:.125rem}
    #mwa-fx .mwa-icon{width:5.5rem;height:5.5rem;filter:drop-shadow(0 .25rem .9rem rgba(0,0,0,.55))}
    #mwa-fx.small .mwa-icon{width:2.5rem;height:2.5rem;flex:none}
    #mwa-fx b{color:#fff;font-size:1.75rem;font-weight:800;line-height:1.1;text-shadow:0 .125rem .5rem rgba(0,0,0,.8)}
    #mwa-fx.small b{font-size:1.125rem}
    #mwa-fx span{color:var(--mwa-tint);font-size:.9375rem;font-weight:600;text-shadow:0 .0625rem .3rem rgba(0,0,0,.9)}
    @keyframes mwa-pop{0%{opacity:0;transform:translate(-50%,-40%) scale(.5)}12%{opacity:1;transform:translate(-50%,-52%) scale(1.08)}18%,82%{opacity:1;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-62%) scale(.98)}}
    @keyframes mwa-calm{0%,100%{opacity:0}12%,85%{opacity:1}}
    @media (prefers-reduced-motion:reduce){#mwa-fx .card{animation-name:mwa-calm}}
`);

const queue = [];
let playing = null;
const PALETTE = { level: ['#768ae2', '#a272e4', '#dde2f8', '#2fc4a7'], drop: ['#faa21e', '#ffe08a', '#fcc778', '#ffffff'] };

function celebrate(event) {
    if (document.hidden) return;
    if (!config.celebrations) return feel({ kind: event.kind === 'drop' ? 'rare' : 'level' });
    if (queue.length > 3) queue.splice(0, queue.length - 3);
    queue.push(event);
    if (!playing) play();
}

/** The game's sprite sheets have build hashes in their names: take the address from an icon already on the page */
function spriteUrl(sheet, id) {
    const use = $$('use').find((u) => (u.getAttribute('href') || u.getAttribute('xlink:href') || '').includes(sheet + '.'));
    return use ? (use.getAttribute('href') || use.getAttribute('xlink:href')).split('#')[0] + '#' + id : null;
}

function play() {
    const event = queue.shift();
    if (!event || !document.body) { playing = null; return; }
    const host = el('div', event.big ? 'big' : 'small'), card = el('div', 'card'), href = spriteUrl(event.sprite, event.icon), cols = PALETTE[event.kind];
    host.id = 'mwa-fx';
    host.setAttribute('role', 'status');
    host.style.setProperty('--mwa-tint', cols[0]);
    if (href) card.append(spriteIcon(href));
    const words = el('div', 'words');
    words.append(el('b', '', event.title), el('span', '', event.text));
    card.append(words);
    host.append(card);
    document.body.append(host);
    if (!document.hidden) {
        buzz(event.big ? 'big' : event.kind);
        feel({ kind: event.kind === 'drop' ? 'rare' : 'level' });
    }
    if (!calm()) burst(host, event.big, cols);
    playing = setTimeout(() => { host.remove(); play(); }, 2800);
}
onBack(() => { if (!playing) return false; clearTimeout(playing); queue.length = 0; playing = null; const host = $('#mwa-fx'); if (host) host.remove(); return false; }, Infinity);

function burst(host, big, cols) {
    const canvas = el('canvas'), c = canvas.getContext('2d'), k = Math.min(2, window.devicePixelRatio || 1), w = innerWidth, h = innerHeight;
    canvas.width = w * k; canvas.height = h * k; host.prepend(canvas);
    const cx = w / 2, cy = h * (big ? 0.38 : 0.18), rnd = (a, b) => a + Math.random() * (b - a), start = performance.now();
    const bits = Array.from({ length: big ? 90 : 26 }, () => {
        const a = rnd(0, Math.PI * 2), v = rnd(big ? 160 : 90, big ? 560 : 260);
        return { x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (big ? 140 : 60), r: rnd(2, big ? 6 : 4), spin: rnd(-9, 9), a: rnd(0, 6), life: rnd(1.1, big ? 2.4 : 1.6), col: cols[(Math.random() * cols.length) | 0], star: Math.random() < 0.35 };
    });
    let last = start;
    const frame = (now) => {
        if (!canvas.isConnected) return;
        const t = (now - start) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
        c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, w, h);
        if (big && t < 2.4) {
            const fade = Math.min(1, t * 5) * Math.min(1, (2.4 - t) * 1.6), len = Math.max(w, h) * 0.75;
            c.save(); c.translate(cx, cy); c.rotate(t * 0.35);
            const glow = c.createRadialGradient(0, 0, 0, 0, 0, len); glow.addColorStop(0, cols[0] + '88'); glow.addColorStop(0.55, cols[1] + '22'); glow.addColorStop(1, cols[1] + '00');
            c.fillStyle = glow; c.globalAlpha = fade * 0.75;
            for (let i = 0; i < 12; i++) { c.rotate(Math.PI / 6); c.beginPath(); c.moveTo(0, 0); c.lineTo(len, -len * 0.085); c.lineTo(len, len * 0.085); c.fill(); }
            c.restore();
        }
        if (t < 0.6) { c.globalAlpha = 1 - t / 0.6; c.strokeStyle = cols[2]; c.lineWidth = 5 * (1 - t / 0.6); c.beginPath(); c.arc(cx, cy, 20 + t * (big ? 420 : 190), 0, 7); c.stroke(); }
        for (const b of bits) {
            const left = 1 - t / b.life; if (left <= 0) continue;
            b.vx *= 1 - 1.6 * dt; b.vy = b.vy * (1 - 1.2 * dt) + 420 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.spin * dt;
            c.save(); c.globalAlpha = Math.min(1, left * 2); c.fillStyle = b.col; c.translate(b.x, b.y); c.rotate(b.a);
            if (b.star) { c.beginPath(); for (let i = 0; i < 8; i++) { const q = i % 2 ? b.r * 0.45 : b.r * 1.7; c.lineTo(Math.cos(i * Math.PI / 4) * q, Math.sin(i * Math.PI / 4) * q); } c.fill(); } else c.fillRect(-b.r, -b.r * 0.55, b.r * 2, b.r * 1.1);
            c.restore();
        }
        if (t < 2.6) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}
app.preview = guard((kind) => celebrate(kind === 'drop'
    ? { kind: 'drop', big: true, sprite: 'items_sprite', icon: 'coin', title: T('Rare find', '稀有掉落'), text: T('Preview', '预览') }
    : { kind: 'level', big: true, sprite: 'skills_sprite', icon: 'milking', title: T('Level 100', '等级 100'), text: T('Preview', '预览') }));
