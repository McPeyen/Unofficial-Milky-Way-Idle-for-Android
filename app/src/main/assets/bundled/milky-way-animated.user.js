// ==UserScript==
// @name         Milky Way Animated
// @namespace    milky-way-animated
// @version      0.9.0
// @description  Your character, in its costume and with its own weapon and tools in hand, acts out every attack, ability and skill. New combat cards, turn order and effects, each with its own switch in Settings. Display only: it never sends anything to the game server.
// @author       McPeyen
// @license      MIT
// @match        https://www.milkywayidle.com/*
// @match        https://milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @icon         https://www.milkywayidle.com/favicon.svg
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * How it works
 *  - Reads the game's own WebSocket messages as they arrive. Nothing is ever sent.
 *  - Art is the game's own sprites, loaded from the page and cut into limbs so one rig fits every avatar.
 *  - A unit's next action and its duration are in the messages, so wind-ups are timed to the real
 *    attack bar and the strike lands when the server says it did.
 *  - Effects are drawn in each body's own space, in layers behind, on and in front of it, so they wrap
 *    round enemies and move with them. Statuses come from the flags and buff lists the server sends, and
 *    from what the ability that just landed is known to do.
 *  - Skill pages get the same treatment: your character works with the skill's own tool, timed to the pace
 *    the server has shown so far, and what flies out of the work is the change in your item counts.
 *  - Characters always show their costume. What they hold is their real weapon and off-hand, lit up by enhancement
 *    level; the average level of the armour underneath gives the figure one even outline.
 *  - Your own gear is always known. Party gear is only known once you have opened that player's
 *    View Loadout or profile; until then, and whenever a loadout is hidden, they hold a plain weapon matching their stats.
 *  - Cards, turn order, numbers and scenery are laid over the game's own, which is only measured and hidden, never moved.
 *    Everything can be switched off on its own under Settings > Milky Way Animated, and the game's own look comes straight back.
 */
(function () {
    'use strict';
    if (window.MilkyWayAnimated) return;

    const VERSION = '0.9.0';
    const BUILD = 'app'; // build.mjs writes 'app' here for the Android app
    const PHONE = BUILD === 'app';
    const TAG = '[Milky Way Animated]';
    const isZH = (() => { try { return (localStorage.getItem('i18nextLng') || '').toLowerCase().startsWith('zh'); } catch (e) { return false; } })();
    const T = (en, zh) => (isZH ? zh : en);

    // ───────────────────────── small helpers ─────────────────────────
    const lerp = (a, b, t) => a + (b - a) * t;
    const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
    const RAD = Math.PI / 180;
    const TAU = Math.PI * 2;
    const smooth = (t) => t * t * (3 - 2 * t);
    const outCubic = (t) => 1 - Math.pow(1 - t, 3);
    const rnd = (a, b) => a + Math.random() * (b - a);
    const tail = (h) => String(h || '').split('/').pop();
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
    const store = {
        get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
    };

    // ───────────────────────── settings ─────────────────────────
    const SETTINGS_KEY = 'milky_way_animated_settings';
    const calmByDefault = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const DEFAULTS = {
        on: true, casts: true, grip2h: true, glow: 'full', fx: true, power: 'normal', shake: !calmByDefault, work: true, enemies: true, status: true,
        idle: !calmByDefault, dash: true, pause: true, trails: true, hits: true, bits: true, hud: true, rail: true, numbers: true,
        callouts: true, chips: true, scenery: true, drops: true, gains: true
    };
    DEFAULTS.fps = 0; // frames a second, 0 for the screen's own rate
    if (PHONE) Object.assign(DEFAULTS, { fps: 30, power: 'low', shake: false }); // it runs for hours on a battery
    const cfg = Object.assign({}, DEFAULTS, store.get(SETTINGS_KEY, {}));
    const saveCfg = () => store.set(SETTINGS_KEY, cfg);

    // ───────────────────────── gear memory ─────────────────────────
    const SLOTS = ['head', 'body', 'legs', 'feet', 'hands', 'back', 'main_hand', 'two_hand', 'off_hand'];
    const GEAR_KEY = 'milky_way_animated_gear';
    const GEAR_MAX_AGE = 14 * 24 * 3600 * 1000;
    const me = { id: null, name: null, gear: {}, tools: {}, stock: new Map(), stocked: false };
    /** name → { loadout?: {t, hidden, gear}, profile?: {t, hidden, gear} } */
    const seen = store.get(GEAR_KEY, {});

    /** lv holds a level for every slot that is filled, 0 included, so "not enhanced" is never mistaken for "not known" */
    function wearablesToGear(map) {
        const gear = { lv: {} };
        for (const [key, row] of Object.entries(map || {})) {
            // a row, or a short form: owner::place::item::level
            const p = typeof row === 'string' ? row.split('::') : null, item = p ? p[2] : row && row.itemHrid, slot = tail((!p && row && row.itemLocationHrid) || key);
            if (!item || !SLOTS.includes(slot)) continue;
            gear[slot] = tail(item); gear.lv[slot] = (p ? parseInt(p[3], 10) : row.enhancementLevel) || 0;
        }
        return gear;
    }
    /** Fill in levels one source left out from the other, as long as it is the same item */
    function levelsOf(gear, others) {
        const lv = Object.assign({}, gear.lv);
        for (const slot of SLOTS) if (gear[slot] && !lv[slot]) for (const o of others) if (o !== gear && o[slot] === gear[slot] && o.lv && o.lv[slot]) { lv[slot] = o.lv[slot]; break; }
        return lv;
    }

    function rememberGear(name, source, hidden, gear) {
        if (!name) return;
        const now = Date.now();
        (seen[name] = seen[name] || {})[source] = { t: now, hidden: !!hidden, gear: gear || {} };
        const names = Object.keys(seen);
        const newest = (n) => Math.max(seen[n].loadout ? seen[n].loadout.t : 0, seen[n].profile ? seen[n].profile.t : 0);
        for (const n of names) if (now - newest(n) > GEAR_MAX_AGE) delete seen[n];
        names.filter((n) => seen[n]).sort((a, b) => newest(b) - newest(a)).slice(80).forEach((n) => delete seen[n]);
        store.set(GEAR_KEY, seen);
        Stage.refreshLooks();
    }

    // ───────────────────────── weapon knowledge ─────────────────────────
    /** n: direction the icon art points (deg, 0 = right), g: grip in 50-unit icon space, s: drawn size */
    const WCLASS = {
        sword: { style: 'slash', n: -45, g: [7, 43], s: 43 },
        slasher: { style: 'slash', n: -45, g: [20, 30], s: 49 },
        spear: { style: 'stab', n: -45, g: [21, 29], s: 53 },
        sai: { style: 'stab', n: -55, g: [6, 45], s: 40 },
        mace: { style: 'smash', n: -45, g: [8, 42], s: 44 },
        flail: { style: 'smash', n: -67, g: [5, 42], s: 46 },
        bulwark: { style: 'smash', n: 0, g: [25, 25], s: 48, upright: true },
        bow: { style: 'ranged', n: 45, g: [30, 30], s: 50 },
        crossbow: { style: 'ranged', n: -45, g: [15, 35], s: 46 },
        sling: { style: 'ranged', n: -45, g: [9, 41], s: 40 },
        staff: { style: 'magic', n: -45, g: [19, 31], s: 53 },
        boom: { style: 'magic', n: 135, g: [32, 18], s: 50 },
    };
    /** Where the head of a long weapon begins, in units of its picture from where it is held at rest. No hand slides further up than half a fist below that */
    const SHAFT = [[/trident/, 16.3], [/infernal/, 17], [/frost_staff/, 17.9], [/jackalope/, 9.9], [/staff/, 23.6], [/werewolf/, 11.6], [/bludgeon/, 19], [/./, 18]];
    function weaponClass(id) {
        const w = id || '';
        if (/bulwark/.test(w)) return 'bulwark';
        if (/crossbow/.test(w)) return 'crossbow';
        if (/shooter|sling/.test(w)) return 'sling';
        if (/(^|_)bow($|_)/.test(w)) return 'bow'; // not the bow in rainbow
        if (/boomstick/.test(w)) return 'boom';
        if (/staff|trident|wand|scepter/.test(w)) return 'staff';
        if (/slasher|scythe|halberd|glaive|axe/.test(w)) return 'slasher';
        if (/stabber/.test(w)) return 'sai';
        if (/spear|lance|pike/.test(w)) return 'spear';
        if (/flail/.test(w)) return 'flail';
        if (/mace|smasher|bludgeon|hammer|club/.test(w)) return 'mace';
        return 'sword';
    }
    /** Two-handed weapons, for party members whose gear has not been seen: the slot decides whenever it is known */
    const TWO_HANDED = /(^|_)bow$|bulwark|werewolf_slasher/;
    function inBothHands(id, gear) {
        if (!id) return false;
        if (gear && gear.two_hand === id) return true;
        if (gear && gear.main_hand === id) return false;
        const known = GameData.twoHanded(id);
        return known === null ? TWO_HANDED.test(cleanId(id)) : known;
    }
    const weaponOf = (gear) => (gear && (gear.two_hand || gear.main_hand)) || null;

    /** Weapons that leave a signature stat in battle data, visible to everyone in the fight */
    const SIGNATURE = [
        ['blaze', 'blazing_trident'], ['bloom', 'blooming_trident'], ['ripple', 'rippling_trident'],
        ['mayhem', 'chaotic_flail'], ['pierce', 'sundering_crossbow'], ['curse', 'cursed_bow'],
        ['parry', 'regal_sword'], ['fury', 'furious_spear'], ['weaken', 'griffin_bulwark'],
    ];
    const STYLE_OK = (style, id) => WCLASS[weaponClass(id)].style === style;

    function basicWeapon(unit) {
        for (const [stat, id] of SIGNATURE) if (unit.stats[stat] > 0 && STYLE_OK(unit.style, id)) return id;
        switch (unit.style) {
            case 'stab': return 'cheese_spear';
            case 'smash': return /defense/.test(unit.stats.primaryTraining || '') ? 'cheese_bulwark' : 'cheese_mace';
            case 'ranged': return (unit.stats.attackInterval || 0) >= 3.4e9 ? 'wooden_crossbow' : 'wooden_bow';
            case 'magic': return { water: 'wooden_water_staff', nature: 'wooden_nature_staff' }[unit.element] || 'wooden_fire_staff';
            default: return 'cheese_sword';
        }
    }

    /** What should this player hold right now? They always wear their costume */
    function resolveLook(unit) {
        if (unit.work) return Work.look();
        const look = pickLook(unit);
        look.lv = (cfg.glow !== 'off' && unit.wears && unit.levels) || null;
        look.two = cfg.grip2h && !look.off && inBothHands(look.weapon, unit.wears);
        return look;
    }
    function pickLook(unit) {
        const mine = me.name && unit.name === me.name;
        let gear = null;
        let status = 'unseen', others = [];
        unit.wears = unit.levels = null;
        if (mine) {
            gear = me.gear;
            status = 'own';
        } else {
            const rec = seen[unit.name];
            if (rec && (rec.loadout || rec.profile)) {
                const list = [rec.loadout, rec.profile].filter(Boolean).sort((a, b) => b.t - a.t);
                if (list[0].hidden) status = 'hidden';
                else {
                    // A profile can show skilling gear: only trust a set whose weapon fits this fight
                    const hit = list.find((r) => !r.hidden && weaponOf(r.gear) && STYLE_OK(unit.style, weaponOf(r.gear)));
                    if (hit) { gear = hit.gear; status = 'seen'; others = list.filter((r) => !r.hidden).map((r) => r.gear || {}); }
                }
            }
        }
        unit.gearStatus = status;
        if (status === 'hidden' || !gear || !weaponOf(gear)) return { weapon: basicWeapon(unit), off: null };
        unit.wears = gear; unit.levels = levelsOf(gear, others);
        return { weapon: weaponOf(gear), off: gear.off_hand || null };
    }

    // ───────────────────────── sprites ─────────────────────────
    const Sprites = (() => {
        const FILES = {
            avatars: 'avatars_sprite', outfits: 'avatar_outfits_sprite', items: 'items_sprite', abilities: 'abilities_sprite', monsters: 'combat_monsters_sprite', actions: 'actions_sprite', skills: 'skills_sprite', misc: 'misc_sprite',
        };
        const urls = {};
        const texts = {};
        const images = new Map();
        let manifest = null;

        function urlFromPage(kind) {
            const re = new RegExp('/' + FILES[kind] + '\\.[^/#?]+\\.svg');
            for (const use of document.querySelectorAll('svg use')) {
                const href = (use.getAttribute('href') || use.getAttribute('xlink:href') || '').split('#')[0];
                if (re.test(href)) return href;
            }
            for (const e of performance.getEntriesByType('resource')) if (re.test(e.name)) return e.name.split('#')[0];
            return null;
        }
        async function url(kind) {
            if (urls[kind]) return urls[kind];
            let u = urlFromPage(kind);
            if (!u) { // static file list next to the page, not the game server
                manifest = manifest || fetch('/asset-manifest.json').then((r) => r.json());
                const files = (await manifest).files || {};
                u = Object.values(files).find((v) => String(v).includes('/' + FILES[kind] + '.'));
            }
            if (!u) throw new Error('no sprite file for ' + kind);
            return (urls[kind] = u);
        }
        function text(kind) {
            return (texts[kind] = texts[kind] || url(kind)
                .then((u) => fetch(u, { cache: 'force-cache' }))
                .then((r) => { if (!r.ok) throw new Error(kind + ' ' + r.status); return r.text(); })
                .catch((e) => { delete texts[kind]; throw e; }));
        }
        /** Cut one <symbol> out of the sheet without parsing megabytes of SVG */
        function symbol(src, id) {
            const needle = 'id="' + id + '"';
            for (let at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) {
                const open = src.lastIndexOf('<symbol', at);
                if (open < 0 || src.slice(open, at).includes('>')) continue;
                const start = src.indexOf('>', at) + 1;
                const end = src.indexOf('</symbol>', start);
                const vb = /viewBox="([^"]+)"/.exec(src.slice(open, start));
                return { inner: src.slice(start, end), viewBox: vb ? vb[1] : '0 0 100 100' };
            }
            return null;
        }
        /** Promise of a square canvas holding the symbol, or null when the game has no such art */
        function get(kind, id, px) {
            const key = kind + '|' + id + '|' + px;
            if (images.has(key)) return images.get(key);
            const job = (async () => {
                const sym = symbol(await text(kind), id);
                if (!sym) return null;
                const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" fill="none" viewBox="' +
                    sym.viewBox + '" width="' + px + '" height="' + px + '">' + sym.inner + '</svg>';
                const blob = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
                try {
                    const img = new Image();
                    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('art ' + id)); img.src = blob; });
                    const cv = document.createElement('canvas');
                    cv.width = cv.height = px;
                    cv.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, px, px);
                    return cv;
                } finally { URL.revokeObjectURL(blob); }
            })();
            images.set(key, job);
            job.catch(() => images.delete(key));
            return job;
        }
        /** An icon for the page itself, straight from the game's sheet. box: the part of a 100×100 picture to show */
        function icon(kind, id, box) {
            const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
            if (box) { s.setAttribute('viewBox', box); u.setAttribute('width', '100'); u.setAttribute('height', '100'); } else { u.setAttribute('width', '100%'); u.setAttribute('height', '100%'); }
            s.setAttribute('aria-hidden', 'true'); s.append(u); url(kind).then((href) => u.setAttribute('href', href + '#' + id)).catch(() => {});
            return s;
        }
        return { get, icon };
    })();

    // ───────────────────────── enhancement glow ─────────────────────────
    /** What an item's enhancement level looks like: [from level, light → dark]. 18 and up runs through every colour */
    const TIERS = [
        [15, ['#ffffff', '#ffc2b8', '#ff4f4a', '#a81f2c']], [12, ['#ffffff', '#ffe9a8', '#ffb32c', '#c26d0c']], [10, ['#ffffff', '#e6ccff', '#b266ff', '#6a2bc0']],
        [8, ['#ffffff', '#bfe2ff', '#459fff', '#1c55c0']], [5, ['#ffffff', '#c9ffd8', '#4fdc86', '#1d8c4c']], [1, ['#ffffff', '#f2f5ff', '#cdd6ff', '#7d88bd']],
    ];
    const HUES = [0, 45, 100, 170, 215, 285];
    /** A colour from its hue, how strong and how light it is */
    const paint = (h, s, l) => '#' + [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }).join('');
    const prism = (h) => ['#ffffff', paint(h, 1, 0.84), paint(h, 1, 0.62), paint(h, 0.75, 0.4)];
    /** How strongly each level shines. Most gear is between 5 and 15, so that is where the scale has its steps: 5 is plain to see, and every level counts */
    const SHINE = [0, 0.1, 0.16, 0.22, 0.28, 0.7, 0.86, 1.02, 1.22, 1.38, 1.5, 1.74, 1.82, 1.92, 2.02, 2.14, 2.19, 2.24, 2.29, 2.34, 2.4];
    /** less: for what is not the weapon itself */
    function tierOf(lv, less = 1) {
        if (!(lv > 0)) return null;
        return { lv, k: SHINE[Math.min(lv, SHINE.length - 1)] * less, col: TIERS.find((t) => lv >= t[0])[1], prism: lv >= 18 };
    }
    /** The tier's colours at this moment */
    const tierNow = (tier, now) => { if (!tier.prism) return tier.col; const [i, f] = hueAt(now), a = HUES[i], b = HUES[(i + 1) % HUES.length]; return prism((a + (((b - a + 360) % 360) * f)) % 360); };
    /** Every colour in turn: it rests on one for most of a second, then slides to the next. [which one, how far it has slid] */
    const hueAt = (now) => { const v = now * 0.001, i = Math.floor(v); return [i % HUES.length, smooth(clamp((v - i - 0.7) / 0.3))]; };
    const GLOW = { off: 0, low: 0.86, full: 1 };
    const glowPower = () => (cfg.glow in GLOW ? GLOW[cfg.glow] : 1);

    const paper = (w, h = w) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e.getContext('2d', { willReadFrequently: true }); };
    /** One canvas, or one for every colour to fade between */
    const inColours = (tier, make) => (tier.prism ? HUES.map(prism) : [tier.col]).map(make);
    /**
     * Light round a picture, in its own outline: far out it is wide and soft, close by it gathers into a bright rim. It is made once and kept.
     * unit: dots to one unit of the picture, reach: how far out it goes. What is thin is made a little fatter first, or it would have no light at all
     */
    function haloOf(cv, tier, unit, reach = 1) {
        const w = cv.width, h = cv.height, p = tier.k, far = w * 2, fat = paper(w, h), d = unit * (0.5 + 0.5 * Math.min(1.4, p)); for (let i = 0; i < 12; i++) fat.drawImage(cv, Math.cos((i / 12) * TAU) * d, Math.sin((i / 12) * TAU) * d);
        return inColours(tier, (col) => {
            const c = paper(w, h); c.shadowOffsetX = far; // only the shadow lands on the canvas
            const cast = (blur, colour, times) => { c.shadowBlur = blur * unit; c.shadowColor = colour; for (let left = times; left > 0.02; left--) { c.globalAlpha = Math.min(1, left); c.drawImage(fat.canvas, -far, 0); } }; // as often as it takes to be so strong
            cast((7 + 5 * p) * reach, col[2], (0.35 + 1.25 * p) * (reach === 1 ? 1.35 : 1)); cast((3 + 3 * p) * reach, col[2], (0.3 + 1.1 * p) * (reach === 1 ? 1.2 : 1)); cast(1.9 * reach, col[1], 0.25 + 0.95 * p); if (reach === 1) cast(0.7, col[0], 0.75 * p - 0.1);
            return c.canvas;
        });
    }
    /** The same light on the picture itself, just inside its outline, so that it seems to come from within */
    function rimOf(cv, tier) {
        return inColours(tier, (col) => {
            const n = 200, c = paper(n); c.drawImage(cv, 0, 0, n, n); c.globalCompositeOperation = 'source-in'; c.fillStyle = col[1]; c.fillRect(0, 0, n, n);
            const shape = paper(n); shape.drawImage(cv, 0, 0, n, n); c.globalCompositeOperation = 'destination-out'; c.shadowOffsetX = n * 2; c.shadowColor = '#000'; c.shadowBlur = 7 + 2.5 * tier.k; c.drawImage(shape.canvas, -n * 2, 0); return c.canvas;
        });
    }
    /** How much of a picture has nearly the colour col, 0 to 1 */
    function akin(img, col) {
        const n = 24, c = paper(n); c.drawImage(img, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data; let all = 0, same = 0;
        const hue = (r, g, b) => { const M = Math.max(r, g, b), l = M - Math.min(r, g, b); return l < 60 ? null : (M === r ? (g - b) / l : M === g ? 2 + (b - r) / l : 4 + (r - g) / l) * 60; }, h = hue(...rgb(col).map((v) => v * 255));
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 110) { all++; const q = hue(d[i], d[i + 1], d[i + 2]); if (q !== null && Math.abs(around(q - h, -180)) < 28) same++; } return all ? same / all : 0;
    }
    /** What parts something from the fire behind it: a narrow dark line all round it, then a bright one. Both stand out more where it has the colour of the fire. unit: dots to one unit of the picture, s: units of it to one of the body */
    function lineOf(cv, img, tier, unit, s) {
        return inColours(tier, (col) => {
            const n = cv.width, c = paper(n), same = akin(img, col[2]) > 0.2, w = unit * Math.sqrt(s), ring = (r, colour, show, blur) => {
                const e = paper(n); for (let i = 0; i < 20; i++) e.drawImage(cv, Math.cos((i / 20) * TAU) * r, Math.sin((i / 20) * TAU) * r); e.globalCompositeOperation = 'source-in'; e.fillStyle = colour; e.fillRect(0, 0, n, n);
                c.globalAlpha = show; c.shadowBlur = blur; c.shadowColor = colour; c.drawImage(e.canvas, 0, 0);
            };
            ring((same ? 1 : 0.9) * w, same ? col[0] : col[1], 0.85, 1.6 * w); ring((same ? 0.55 : 0.4) * w, deep(col[3]), same ? 0.9 : 0.7, 0); return c.canvas;
        });
    }
    const deep = (hex) => '#' + rgb(hex).map((v) => Math.round(v * 140).toString(16).padStart(2, '0')).join('');
    /** Places spread evenly along the outline of a picture of 50 units, whatever its shape: [x, y, and which way is out] */
    function brinkOf(cv, most = 22) {
        const n = 50, c = paper(n); c.drawImage(cv, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data, on = (x, y) => (x >= 0 && y >= 0 && x < n && y < n && d[(y * n + x) * 4 + 3] > 110 ? 1 : 0), all = [];
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (on(x, y) && !(on(x - 1, y) && on(x + 1, y) && on(x, y - 1) && on(x, y + 1))) {
            let a = 0, b = 0; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (!on(x + i, y + j)) { a += i; b += j; } const l = Math.hypot(a, b) || 1; all.push([x + 0.5, y + 0.5, a / l, b / l]);
        }
        const out = all.length ? [all[0]] : [];
        while (out.length < Math.min(most, all.length)) {
            let best = null, far = -1;
            for (const p of all) {
                let q = 1e9; for (const o of out) q = Math.min(q, (p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2); if (q > far) { far = q; best = p; }
            }
            if (far < 4) break;
            out.push(best);
        }
        return out;
    }
    const SPARE = 20; // units of room for the light round a picture of 50
    /** Everything that lights up one thing at its level, or null at none. size: how large the 50 units of its picture are on a body */
    function lightOf(img, lv, size, less = 1) {
        const tier = img && tierOf(lv, less); if (!tier) return null; const k = 3.5, t = paper((50 + SPARE * 2) * k); t.drawImage(img, SPARE * k, SPARE * k, 50 * k, 50 * k);
        const edge = brinkOf(img), mx = edge.reduce((n, p) => n + p[0], 0) / edge.length, my = edge.reduce((n, p) => n + p[1], 0) / edge.length, sum = (f) => edge.reduce((n, [x, y]) => n + f(x - mx, y - my), 0);
        const way = Math.atan2(2 * sum((x, y) => x * y), sum((x, y) => x * x - y * y)) / 2, far = edge.map(([x, y]) => (x - mx) * Math.cos(way) + (y - my) * Math.sin(way)); // which way it is longest, and how long
        const span = Math.max(...far) - Math.min(...far); return { img, tier, mid: [mx, my], way, span, long: span * size / 50, frames: haloOf(t.canvas, tier, k), rims: rimOf(img, tier), lines: lv >= 12 ? lineOf(t.canvas, img, tier, k, 50 / size) : null, edge, seed: rnd(0, 99) };
    }
    /** A tongue of flame rooted at x, y */
    function tongue(c, x, y, w, h, t, seed, col) {
        const hh = h * (0.72 + 0.28 * Math.sin(t * 0.017 + seed * 2.3)), sw = Math.sin(t * 0.0105 + seed) * w * 0.7;
        for (const [k, q, cl] of [[1, 1, col[2]], [0.68, 0.7, col[1]], [0.36, 0.42, col[0]]]) {
            const W1 = w * k, H1 = hh * q;
            c.fillStyle = cl; c.beginPath(); c.moveTo(x - W1 * 0.8, y);
            c.bezierCurveTo(x - W1 * 1.25, y - H1 * 0.45, x + sw * 0.2 - W1 * 0.25, y - H1 * 0.55, x + sw * q, y - H1);
            c.bezierCurveTo(x + sw * 0.3 + W1 * 0.4, y - H1 * 0.6, x + W1 * 1.25, y - H1 * 0.4, x + W1 * 0.8, y);
            c.quadraticCurveTo(x, y + W1 * 0.55, x - W1 * 0.8, y); c.fill();
        }
    }

    // ───────────────────────── rig: turn sprites into limbs ─────────────────────────
    // Avatar space is the sprite's own 100×100 box. Canvases carry a 15-unit margin, which is exactly the
    // margin the game leaves around an avatar inside its frame, so tall hats and long weapons have room.
    const M = 15;
    const BOX = 100 + M * 2;
    const RS = (window.devicePixelRatio || 1) > 1.5 ? 4 : 3; // raster pixels per avatar unit
    const ARM = 'M51 44.6C52 41 56 41.2 60 43.4C68 47 77 55 80.6 59.6C82.6 63 80.4 67 76.6 67C74.4 67 73.4 65.6 72.4 64C69 59.4 66 55.6 63.8 53.4C60 50 55 47 51 44.6Z';
    const TORSO = 'M46 38L55 38L59.6 50L63 65L66 84L70 100L30 100L34 84L36.6 64L40 50Z';
    // The arms are drawn starting behind the neck; the joint belongs where they leave the torso
    const SH_R = [60.4, 48];
    const SH_L = [39.6, 48];
    const PALM = [77, 61.8];
    const REST = Math.atan2(PALM[1] - SH_R[1], PALM[0] - SH_R[0]) / RAD; // angle the arm is drawn at
    const REACH = Math.hypot(PALM[1] - SH_R[1], PALM[0] - SH_R[0]); // shoulder to palm
    const EDGE_OF_ARM = 1.6; // how far outside its drawn path an arm's own outline and shading reach
    const LIMB = { x: -9, y: -21, w: 46, h: 42 }; // the strip a straightened arm is kept on: along it, across it

    // An arm is an upper arm and a forearm of equal length with a soft elbow between them. f runs 1 → -1 through the elbow
    const ELBOW = [0.24, 0.76];
    const bendAt = (s) => (s <= ELBOW[0] ? 1 : s >= ELBOW[1] ? -1 : Math.cos((Math.PI * (s - ELBOW[0])) / (ELBOW[1] - ELBOW[0])));
    /** What is left of an arm's reach, 0..1, when it is folded by 0, 1, 2 … 84 degrees */
    const FOLDED = Array.from({ length: 85 }, (_, d) => { let sum = 0; for (let i = 0; i < 60; i++) sum += Math.cos(d * RAD * bendAt((i + 0.5) / 60)); return sum / 60; });
    function foldFor(k) { let d = 0; while (d < 84 && FOLDED[d + 1] > k) d++; return k >= 1 ? 0 : d >= 84 ? 84 : d + (FOLDED[d] - k) / (FOLDED[d] - FOLDED[d + 1]); }
    const around = (a, from) => ((((a - from) % 360) + 360) % 360) + from; // the same angle, counted from another start
    const ease = (k) => { const q = clamp(k); return q * q * (3 - 2 * q); };
    /**
     * The shape of an arm whose palm is at angle a, k of its reach away. Counted for the right arm, q: 0 straight out, 90 down, 180
     * across the chest, -90 up. The elbow is below the arm while the hand is out or raised, and out at the side while it hangs or
     * reaches across; hold: how firmly it carries something, which keeps the elbow tucked in under it for longer. The upper arm never leans
     * in over the body and the elbow never rises above the shoulder. Between the two the arm is straight and reads as pointing at us, so
     * it never snaps over. flat: how far it is drawn that way on purpose, over: the elbow held up and out. Angles in degrees, s: length kept
     */
    function armShape(a, k, left, hold = 0, flat = 0, over = 0) {
        const q = around(left ? 180 - a : a, -130), full = foldFor(k), side = lerp(1 - 2 * ease((q - lerp(12, 58, hold)) / lerp(34, 28, hold)), -1, over);
        const b = (side > 0 ? side * Math.min(full, Math.max(0, 102 - q)) : side * Math.min(full, Math.max(0, q + 4))) * (1 - flat), d = Math.abs(b), i = Math.min(83, Math.floor(d));
        return { up: left ? 180 - (q + b) : q + b, bend: left ? -b : b, fore: left ? 180 - (q - b) : q - b, s: k / lerp(FOLDED[i], FOLDED[i + 1], d - i), side };
    }

    function layer() {
        const cv = document.createElement('canvas');
        cv.width = cv.height = BOX * RS;
        const c = cv.getContext('2d', { willReadFrequently: true }); // most of them are looked at pixel by pixel
        c.setTransform(RS, 0, 0, RS, M * RS, M * RS);
        return c;
    }
    /** Lets the page draw a frame between two pieces of work */
    const breath = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
    const mirrored = (c, fn) => { c.save(); c.transform(-1, 0, 0, 1, 100, 0); fn(); c.restore(); };
    const grow = (c, path, w) => { c.lineWidth = w * 2; c.lineJoin = 'round'; c.fill(path); c.stroke(path); };

    /** Dominant colours of an icon, most common first */
    function palette(cv) {
        const n = 40;
        const t = document.createElement('canvas');
        t.width = t.height = n;
        const c = t.getContext('2d', { willReadFrequently: true });
        c.drawImage(cv, 0, 0, n, n);
        const d = c.getImageData(0, 0, n, n).data;
        const bins = new Map();
        for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 200) continue;
            const k = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4);
            const b = bins.get(k) || [0, 0, 0, 0];
            b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2];
            bins.set(k, b);
        }
        const cols = [...bins.values()].sort((a, b) => b[0] - a[0]).map((b) => [b[1] / b[0], b[2] / b[0], b[3] / b[0]]);
        const c1 = cols[0] || [150, 150, 160];
        const css = (v, k = 1) => 'rgb(' + v.map((x) => Math.round(clamp(x * k, 0, 255))).join(',') + ')';
        return { main: css(c1), dark: css(c1, 0.76) };
    }

    /** A bow's picture: where its straight string runs, tip to tip, its colour, and where the limb is held. The string comes off, so ours can be drawn back */
    function bowOf(img, def) {
        const n = 200, k = n / 50, t = document.createElement('canvas'); t.width = t.height = n; const c = t.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, n, n);
        const d = c.getImageData(0, 0, n, n).data, R = Math.SQRT1_2, spot = (o, v) => [25 + (o + v) * R, 25 + (o - v) * R],
            px = (o, v) => { const [x, y] = spot(o, v); return x < 0 || y < 0 || x >= 50 || y >= 50 ? -1 : (((y * k) | 0) * n + ((x * k) | 0)) * 4; },
            on = (o, v) => { const i = px(o, v); return i >= 0 && d[i + 3] > 120; };
        const runs = []; for (let o = -24, lo = null; o <= 26; o += 0.25) { const hit = o < 26 && on(o, 0); if (hit && lo === null) lo = o; if (!hit && lo !== null) { runs.push([lo, o]); lo = null; } }
        const s = runs.findIndex((r) => r[1] - r[0] < 3); if (s < 0 || !runs[s + 1]) return { img, def };
        const os = (runs[s][0] + runs[s][1]) / 2, m = px(os, 0), col = [d[m], d[m + 1], d[m + 2]], like = (i) => i >= 0 && d[i + 3] > 40 && Math.abs(d[i] - col[0]) + Math.abs(d[i + 1] - col[1]) + Math.abs(d[i + 2] - col[2]) < 48;
        const end = (dir) => { let last = 0; for (let v = 0; v < 36 && v - last < 1.6; v += 0.25) if ([-0.5, 0, 0.5].some((e) => like(px(os + e, v * dir)))) last = v; return last * dir; }, lo = end(-1), hi = end(1), limb = runs[s + 1];
        const im = c.getImageData(0, 0, n, n), out = document.createElement('canvas'); out.width = img.width; out.height = img.height; const q = out.getContext('2d'); q.drawImage(img, 0, 0);
        q.globalCompositeOperation = 'destination-out'; q.setTransform(img.width / 50, 0, 0, img.height / 50, 0, 0); // only the string: where the limb comes this close, its own colour keeps it
        for (let v = lo - 0.5; v <= hi + 0.5; v += 0.25) {
            let from = null;
            for (let o = os - 1.7; o <= os + 1.8; o += 0.125) {
                const i = px(o, v), mine = i >= 0 && (like(i) || d[i + 3] < 130);
                if (mine && from === null) from = o;
                if ((!mine || o > os + 1.65) && from !== null) {
                    const a = spot(from - 0.06, v), b = spot(o, v);
                    q.lineWidth = 0.42;
                    q.beginPath();
                    q.moveTo(...a);
                    q.lineTo(...b);
                    q.stroke();
                    from = null;
                }
            }
        }
        return { img: out, def: Object.assign({}, def, { g: spot(limb[0] + Math.min((limb[1] - limb[0]) / 2, 4), 0), cord: [spot(os, lo), spot(os, hi)], thread: col.map((x) => x / 255) }) };
    }

    const cleanId = (id) => String(id || '').replace(/_refined$/, '');

    /** Outline of the visible art in 0..50 icon units: the furthest point in each of 24 directions */
    function hullOf(cv) {
        const n = 50, t = document.createElement('canvas');
        t.width = t.height = n;
        const c = t.getContext('2d', { willReadFrequently: true });
        c.drawImage(cv, 0, 0, n, n);
        const d = c.getImageData(0, 0, n, n).data, best = [];
        for (let k = 0; k < 24; k++) best.push([-1e9, 25, 25, Math.cos((k * TAU) / 24), Math.sin((k * TAU) / 24)]);
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
            if (d[(y * n + x) * 4 + 3] < 60) continue;
            for (const b of best) { const v = x * b[3] + y * b[4]; if (v > b[0]) { b[0] = v; b[1] = x + 0.5; b[2] = y + 0.5; } }
        }
        return best.map((b) => [b[1] + b[3] * 0.6, b[2] + b[4] * 0.6]);
    }

    /**
     * Where a weapon is really held, read off its own picture: from the usual spot for its kind to the middle of the shaft there, turned to
     * run exactly along it. Icons of one kind differ, and a fist beside the handle looks wrong at once.
     */
    function gripOn(img, def) {
        const n = 200, t = document.createElement('canvas'); t.width = t.height = n; const c = t.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, n, n);
        const d = c.getImageData(0, 0, n, n).data, k = n / 50, on = (x, y) => x >= 0 && y >= 0 && x < 50 && y < 50 && d[(((y * k) | 0) * n + ((x * k) | 0)) * 4 + 3] > 120, a = def.n * RAD, ux = Math.cos(a), uy = Math.sin(a), px = -uy, py = ux;
        const mid = (v, wide) => { // the solid stretch nearest to the line, this far along it: its middle and its width
            const x = def.g[0] + ux * v, y = def.g[1] + uy * v; let at = null; for (let o = 0; o < 8 && at === null; o += 0.25) at = on(x + px * o, y + py * o) ? o : on(x - px * o, y - py * o) ? -o : null; if (at === null) return null;
            let lo = at, hi = at; while (hi < 14 && on(x + px * (hi + 0.25), y + py * (hi + 0.25))) hi += 0.25; while (lo > -14 && on(x + px * (lo - 0.25), y + py * (lo - 0.25))) lo -= 0.25; return hi - lo <= wide ? [(lo + hi) / 2, hi - lo] : null;
        };
        const P = []; for (let v = -15; v <= 15; v += 0.5) { const m = mid(v, 7.5); if (m) P.push([v, m[0], m[1]]); } if (P.length < 8) return def;
        const thin = P.map((q) => q[2]).sort((x, y) => x - y)[P.length >> 1], S = P.filter((q) => Math.abs(q[2] - thin) < 1.6); if (S.length < 8) return def;
        let sx = 0, sy = 0, xx = 0, xy = 0; for (const [x, y] of S) { sx += x; sy += y; } const mx = sx / S.length, my = sy / S.length; for (const [x, y] of S) { xx += (x - mx) * (x - mx); xy += (x - mx) * (y - my); }
        const b = xx > 60 ? xy / xx : 0, off = my - b * mx, bad = S.reduce((v, q) => v + Math.abs(q[1] - off - b * q[0]), 0) / S.length; if (bad > 0.7 || Math.abs(b) > 0.3 || Math.abs(off) > 6) return def;
        return Object.assign({}, def, { n: def.n + Math.atan(b) / RAD, g: [def.g[0] + px * off, def.g[1] + py * off] });
    }

    /** What the other hand may carry. n: where its business end points, g: grip, s: size, fist: the hand closes over it, float: it hovers above the palm */
    const OFFHAND = [
        [/defender/, { style: 'stab', n: 135, g: [43, 6.5], s: 33, blade: true, fist: true }],
        [/dirk|dagger/, { style: 'stab', n: 147, g: [38.5, 8.7], s: 35, blade: true, fist: true }], [/relic/, { g: [25, 40.5], s: 29, fist: true }],
        [/tome|book|codex|bible|scroll/, { g: [25, 47], s: 24, float: 7, page: true }], [/eye|orb|lantern/, { g: [25, 42], s: 23, float: 3 }],
        [/quiver/, { back: true }], [/./, { g: [25, 26], s: 31, shield: true }]
    ];
    /** A flail's picture taken apart: the handle, and the ball that swings from it on its chain. Null if it does not look like one */
    function flailOf(img) {
        const n = 200, k = n / 50, read = document.createElement('canvas'); read.width = read.height = n; const c = read.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data; let grey = 0, red = 0;
        const a = document.createElement('canvas'), b = document.createElement('canvas'); for (const x of [a, b]) x.width = x.height = n; const qa = a.getContext('2d'), qb = b.getContext('2d'), ia = qa.createImageData(n, n), ib = qb.createImageData(n, n);
        for (let i = 0; i < n * n; i++) {
            const o = i * 4;
            if (!d[o + 3]) continue;
            const x = (i % n) / k, y = ((i / n) | 0) / k, plain = Math.max(d[o], d[o + 1], d[o + 2]) - Math.min(d[o], d[o + 1], d[o + 2]) < 40,
                ball = Math.hypot(x - 36, y - 36.5) < 16.5 && !(y < 28 && x > 36.2 && x < 42 && Math.hypot(x - 45, y - 29) > 5),
                to = plain && x < 26 ? ((grey++), ia) : ball && !plain ? ((red++), ib) : null;
            if (to) for (let e = 0; e < 4; e++) to.data[o + e] = d[o + e];
        }
        const at = ((12 * k) | 0) * n + ((38.2 * k) | 0); if (grey < 1500 || red < 2500 || !d[at * 4 + 3]) return null; qa.putImageData(ia, 0, 0); qb.putImageData(ib, 0, 0);
        return { handle: a, ball: { img: b, c: [36, 36.5], hang: [22.3, 5], bend: [32, 3], len: 22, col: [d[at * 4] / 255, d[at * 4 + 1] / 255, d[at * 4 + 2] / 255] } };
    }
    /** A crossbow's picture taken apart: the bow without its string, and the bolt that lies on it. Left whole when it does not look like one */
    function crossbowOf(img, def) {
        const n = 200, k = n / 50, t = document.createElement('canvas'); t.width = t.height = n; const c = t.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, n, n);
        // v runs along the bolt, o across it
        const d = c.getImageData(0, 0, n, n).data, R = Math.SQRT1_2, spot = (o, v) => [25 + (o + v) * R, 25 + (o - v) * R],
            px = (o, v) => { const [x, y] = spot(o, v); return x < 0 || y < 0 || x >= 50 || y >= 50 ? -1 : (((y * k) | 0) * n + ((x * k) | 0)) * 4; },
            on = (o, v) => { const i = px(o, v); return i >= 0 && d[i + 3] > 120; };
        const line = (o) => { for (let v = -18, lo = null; v < 12; v += 0.125) { const hit = on(o, v); if (hit && lo === null) lo = v; if (!hit && lo !== null) return v - lo < 2.6 ? [(lo + v) / 2, px(o, (lo + v) / 2)] : null; } return null; };
        const a = line(-11), b = line(-20), e = line(11); if (!a || !b || !e) return { img, def };
        // the string: from the nut out to the end of a limb
        const col = [d[a[1]], d[a[1] + 1], d[a[1] + 2]],
            like = (i, C, w = 60) => i >= 0 && d[i + 3] > 40 && Math.abs(d[i] - C[0]) + Math.abs(d[i + 1] - C[1]) + Math.abs(d[i + 2] - C[2]) < w,
            m = (b[0] - a[0]) / 9, nut = a[0] - m * 11;
        let far = 20;
        while (far < 34 && [-0.4, 0, 0.4].some((q) => like(px(-far, nut + m * far + q), col))) far += 0.25;
        let front = 8;
        while (front < 26 && (on(2.4, front) || on(-2.4, front))) front += 0.25;
        const j = px(0, 0), shaft = [d[j], d[j + 1], d[j + 2]];
        let back = 0;
        while (back > -24 && like(px(0, back), shaft)) back -= 0.25;
        const wood = [px(2.6, -2), px(-2.6, -2)].find((i) => i >= 0 && d[i + 3] > 200);
        if (wood === undefined || front < 12) return { img, def };
        // from here on: across, along
        const make = (fn) => {
            const o = document.createElement('canvas');
            o.width = img.width;
            o.height = img.height;
            const q = o.getContext('2d');
            q.drawImage(img, 0, 0);
            q.setTransform(img.width / 50, 0, 0, img.height / 50, 0, 0);
            q.transform(R, R, R, -R, 25, 25);
            fn(q);
            return o;
        };
        const slot = (q, w, l) => { q.beginPath(); q.rect(-w, back - 0.2, w * 2, front - back + 0.4); q.rect(-l, front, l * 2, 30); };
        const bolt = make((q) => { q.globalCompositeOperation = 'destination-in'; slot(q, 1.15, 8); q.fill(); }), bare = make((q) => {
            q.globalCompositeOperation = 'destination-out'; slot(q, 1.3, 8); q.fill(); for (const s of [-1, 1]) { q.lineWidth = 2.2; q.beginPath(); q.moveTo(s * 5.4, nut + m * 5.4); q.lineTo(s * (far - 0.4), nut + m * (far - 0.4)); q.stroke(); }
            q.globalCompositeOperation = 'destination-over'; q.fillStyle = `rgb(${Math.round(d[wood] * 0.62)},${Math.round(d[wood + 1] * 0.62)},${Math.round(d[wood + 2] * 0.62)})`; q.fillRect(-2.3, back - 1, 4.6, front - back + 0.6);
        });
        return { img: bare, bolt, def: Object.assign({}, def, { cord: [spot(-far, nut + m * far), spot(far, nut + m * far)], nut: spot(0, nut), thread: col.map((x) => x / 255) }) };
    }
    /** A slingshot's picture taken apart: the fork, and the pouch on its two bands */
    function slingOf(img, def) {
        const tips = [[25.7, 5.2], [43.9, 19.6]], hang = [26.3, 40.4], w = img.width, c = document.createElement('canvas');
        c.width = w;
        c.height = img.height;
        const q = c.getContext('2d', { willReadFrequently: true });
        q.drawImage(img, 0, 0);
        const im = q.getImageData(0, 0, w, c.height), d = im.data, k = w / 50, at = (x, y) => (((y * k) | 0) * w + ((x * k) | 0)) * 4,
            g = at(...def.g);
        if (d[g + 3] < 200) return { img, def };
        const wood = [d[g], d[g + 1], d[g + 2]], pouch = document.createElement('canvas'); pouch.width = w; pouch.height = c.height; const qp = pouch.getContext('2d'), ip = qp.createImageData(w, c.height); let n = 0;
        for (let i = 0; i < w * c.height; i++) {
            const o = i * 4;
            if (!d[o + 3]) continue;
            const x = (i % w) / k, y = ((i / w) | 0) / k;
            if (
                Math.abs(d[o] - wood[0]) + Math.abs(d[o + 1] - wood[1]) + Math.abs(d[o + 2] - wood[2]) < 24
                || tips.some(([a, b]) => Math.hypot(x - a, y - b) < 3.7)
            )
                continue;
            if (Math.hypot(x - hang[0], y - hang[1]) < 6.6) { n++; for (let e = 0; e < 4; e++) ip.data[o + e] = d[o + e]; }
            d[o + 3] = 0;
        }
        // where a band had run across a prong
        if (n < 300 * k * k * 0.1) return { img, def };
        q.putImageData(im, 0, 0);
        qp.putImageData(ip, 0, 0);
        q.setTransform(k, 0, 0, k, 0, 0);
        q.globalCompositeOperation = 'destination-over';
        q.strokeStyle = `rgb(${wood})`;
        q.lineWidth = 2.6;
        q.beginPath();
        q.moveTo(29, 23.4);
        q.lineTo(41, 20.2);
        q.stroke();
        return { img: c, pouch, def: Object.assign({}, def, { cord: tips, hang, thread: [0.6, 0.65, 0.91] }) };
    }
    /**
     * The head as seen from behind, and the face on its own, for when the figure spins round: whatever is not the colour on top
     * (hair, fur or bare scalp) belongs to the face. hat: what is worn, which stays as it is. wide: how far the head reaches to either side, row by row.
     */
    function headRound(avatar, crown, hat) {
        const N = BOX * RS, t = layer();
        t.drawImage(avatar, 0, 0, 100, 100);
        const a = read(t).data, w = read(hat).data, at = (x, y) => w[(Math.round((y + M) * RS) * N + Math.round((x + M) * RS)) * 4 + 3],
            mask = [[44, 30], [56, 30], [50, 24], [50, 36]].every(([x, y]) => at(x, y) > 40), back = layer(), face = layer(), ib = read(crown),
            io = face.createImageData(N, N), d = ib.data, f = io.data, px = (u) => Math.round((u + M) * RS), bins = new Map();
        let top = px(-12); while (top < px(30) && a[(top * N + px(50)) * 4 + 3] < 200) top++;
        for (let y = top + 2; y < top + 7 * RS; y++)
            for (let x = px(42); x < px(58); x++) {
                const i = (y * N + x) * 4;
                if (a[i + 3] < 200) continue;
                const k = (a[i] >> 4) * 256 + (a[i + 1] >> 4) * 16 + (a[i + 2] >> 4), b = bins.get(k) || [0, 0, 0, 0];
                b[0]++;
                b[1] += a[i];
                b[2] += a[i + 1];
                b[3] += a[i + 2];
                bins.set(k, b);
            }
        const best = [...bins.values()].sort((x, y) => y[0] - x[0])[0]; if (!best) return { back: crown.canvas, face: null }; const hair = [best[1] / best[0], best[2] / best[0], best[3] / best[0]];
        // within reach of the face the back is the colour on top with one darker side, like everything the game draws; ears, buns and horns out at the sides stay
        const wide = FACE_Y.map((y) => { const row = Math.round((y + M) * RS) * N, up = Math.round(1.1 * RS) * N, on = (i) => d[i * 4 + 3] > 128, side = (dir) => { for (let u = 26; u > 6; u -= 0.25) { const i = row + px(50 + u * dir); if (on(i) && (on(i - up) || on(i + up))) return Math.min(22.4, u); } return 0; }; return [side(-1), side(1)]; }); // whiskers are not the edge of a head
        const tone = mask ? tonesOf(d, d, 0, N, 21 * RS, 200) : null;
        for (let i = 0; i < N * N; i++) {
            const o = i * 4; if (!d[o + 3] || (w[o + 3] > 110 && !mask)) continue; const H = (tone && tone[(i / N) | 0]) || hair; const x = (i % N) / RS - M - 50, y = ((i / N) | 0) / RS - M, in_ = clamp((21.8 - Math.abs(x)) / 1.4); if (!in_) continue;
            const dim = 1 - 0.1 * clamp((x + Math.max(0, y - 24) * 0.85 - 18) * 1.6); let far = 0; for (let e = 0; e < 3; e++) far = Math.max(far, Math.abs(d[o + e] - H[e] * dim)); const mine = clamp((far - 5) / 12) * in_;
            f[o] = d[o]; f[o + 1] = d[o + 1]; f[o + 2] = d[o + 2]; f[o + 3] = d[o + 3] * mine; for (let e = 0; e < 3; e++) d[o + e] = lerp(d[o + e], H[e] * dim, in_);
        }
        back.setTransform(1, 0, 0, 1, 0, 0);
        back.putImageData(ib, 0, 0);
        face.setTransform(1, 0, 0, 1, 0, 0);
        face.putImageData(io, 0, 0);
        wide.forEach((w, i) => { if (!w[0] || !w[1]) wide[i] = wide.find((v, j) => j > i && v[0] && v[1]) || [22.4, 22.4]; });
        return { back: back.canvas, face: face.canvas, wide };
    }

    /** The colour that fills most of each height of a picture, the lighter one where a cloth has two tones. d, w: its pixels and those that count */
    function tonesOf(d, w, from, to, reach, least) {
        const N = BOX * RS, mid = (50 + M) * RS, rows = [], span = Math.round(RS * 1.2);
        for (let y = from; y < to; y++) {
            const m = new Map(); rows.push(m);
            for (let x = Math.round(mid - reach); x < mid + reach; x++) {
                const o = (y * N + x) * 4;
                if (w[o + 3] < least || d[o + 3] < 200) continue;
                const k = (d[o] >> 4) * 256 + (d[o + 1] >> 4) * 16 + (d[o + 2] >> 4), b = m.get(k) || [0, 0, 0, 0];
                b[0]++;
                b[1] += d[o];
                b[2] += d[o + 1];
                b[3] += d[o + 2];
                m.set(k, b);
            }
        }
        const lum = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, kin = (a, b) => { const r = lum(a) / (lum(b) || 1); return r > 0.62 && r < 1.62 && a.every((v, i) => Math.abs(v - b[i] * r) < 16); }; // two tones of one cloth
        return rows.map((_, r) => {
            const all = new Map(); for (let i = Math.max(0, r - span); i <= Math.min(rows.length - 1, r + span); i++) for (const [k, b] of rows[i]) { const s = all.get(k) || [0, 0, 0, 0]; for (let e = 0; e < 4; e++) s[e] += b[e]; all.set(k, s); }
            const tones = [...all.values()].sort((a, b) => b[0] - a[0]).slice(0, 10).map((s) => ({ n: s[0], c: [s[1] / s[0], s[2] / s[0], s[3] / s[0]] })), sets = [];
            for (const t of tones) { const f = sets.find((q) => kin(q[0].c, t.c)); if (f) f.push(t); else sets.push([t]); }
            const best = sets.map((q) => [q.reduce((n, t) => n + t.n, 0), q]).sort((a, b) => b[0] - a[0])[0]; if (!best) return null;
            return best[1].filter((t) => t.n > best[0] * 0.18).sort((a, b) => lum(b.c) - lum(a.c))[0].c;
        });
    }
    /**
     * The costume from behind, made out of the costume from the front: each height keeps the colour that fills most of it, with one
     * darker side, so belts and hems run right round while buttons, ties and badges stay at the front.
     */
    function rearOf(base, cloth) {
        const N = BOX * RS, im = read(base), d = im.data, w = read(cloth).data, top = Math.round((41 + M) * RS), mid = (50 + M) * RS, hue = tonesOf(d, w, top, N, 24 * RS, 200);
        for (let y = top; y < N; y++) for (let x = 0; x < N; x++) {
            if (w[(y * N + x) * 4 + 3] < 8) continue; let e = x; while (e < N && w[(y * N + e) * 4 + 3] >= 8) e++; // one stretch of cloth at a time: a leg, or the whole skirt
            const wide = e - x, edge = e - Math.min(wide * 0.3, 5.5 * RS);
            for (; x < e; x++) {
                const o = (y * N + x) * 4, u = (x - mid) / RS, in_ = clamp((24 - Math.abs(u)) / 2) * (w[o + 3] / 255), c = hue[clamp(Math.round(y - top + (1 - (u * u) / 196) * RS * 0.9), 0, hue.length - 1)]; if (!in_ || !c || !d[o + 3]) continue;
                const k = 1 - 0.14 * clamp((x - edge) / 2); for (let q = 0; q < 3; q++) d[o + q] = lerp(d[o + q], c[q] * k, in_);
            }
        }
        const out = layer(); out.setTransform(1, 0, 0, 1, 0, 0); out.putImageData(im, 0, 0); return out.canvas;
    }

    /** The raw pixels of a layer */
    const read = (c) => c.getImageData(0, 0, BOX * RS, BOX * RS);
    const RAYS = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)]);
    /**
     * Remove the arms from the bare avatar. Hair, tails and wings that ran behind an arm are carried on across the gap wherever
     * the same colour shows on both sides of it, so lifting the arm does not leave a hole in them.
     */
    function withoutArms(avatar, arm) {
        const mask = layer(), t = layer();
        mask.fillStyle = mask.strokeStyle = '#000';
        grow(mask, arm, EDGE_OF_ARM); mirrored(mask, () => grow(mask, arm, EDGE_OF_ARM));
        t.drawImage(avatar, 0, 0, 100, 100);
        return bridged(t, mask);
    }
    /** What is under a mask goes; what ran on beneath it is drawn through */
    function bridged(t, mask) {
        const N = BOX * RS, im = read(t), d = im.data, m = read(mask).data, src = new Uint8ClampedArray(d), far = 17 * RS;
        const P = far + 2, W = N + 2 * P, open = new Uint8Array(W * W).fill(2); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) open[(y + P) * W + x + P] = m[(y * N + x) * 4 + 3] < 8 ? 1 : 0; // 0: under the mask, 1: free, 2: off the picture
        const ways = RAYS.map(([a, b]) => [[a, b], [-a, -b]].map(([dx, dy]) => ({
            dx, dy, x: Int16Array.from({ length: far }, (_, i) => Math.round(dx * i)),
            y: Int16Array.from({ length: far }, (_, i) => Math.round(dy * i))
        })));
        for (const w of ways.flat()) w.o = Int32Array.from(w.x, (x, i) => w.y[i] * W + x);
        let hit = 0; // the pixel it saw
        const look = (x, y, w, most) => { // how far the first pixel beyond the arm is this way; the colour is taken a little clear of its edge. 0: nothing there
            const s = (y + P) * W + x + P, O = w.o, n = Math.min(far, Math.floor(most) + 1);
            for (let i = 1; i < n; i++) {
                const q = open[s + O[i]];
                if (!q) continue;
                if (q === 2) return 0;
                const px = x + w.x[i], py = y + w.y[i],
                    o = (clamp(Math.round(py + w.dy * RS * 0.7), 0, N - 1) * N + clamp(Math.round(px + w.dx * RS * 0.7), 0, N - 1)) * 4,
                    z = (clamp(Math.round(py + w.dy * RS * 1.9), 0, N - 1) * N + clamp(Math.round(px + w.dx * RS * 1.9), 0, N - 1)) * 4;
                hit = o;
                return src[o + 3] > 200 && src[z + 3] > 200 ? i : 0;
            }
            return 0;
        };
        const made = new Uint8Array(N * N);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const i = (y * N + x) * 4; if (!m[i + 3]) continue;
            let best = far * 1.4, k = -1, p = 0, r = 0;
            for (const w of ways) {
                const a = look(x, y, w[0], best); if (!a) continue; const A = hit, b = look(x, y, w[1], best - a); if (!b) continue; const B = hit;
                if (Math.abs(src[A] - src[B]) + Math.abs(src[A + 1] - src[B + 1]) + Math.abs(src[A + 2] - src[B + 2]) > 70) continue;
                best = a + b; k = a / best; p = A; r = B;
            }
            if (k >= 0) { for (let c = 0; c < 3; c++) d[i + c] = lerp(src[p + c], src[r + c], k); d[i + 3] = 255; made[y * N + x] = 1; } else d[i + 3] = d[i + 3] * (1 - m[i + 3] / 255);
        }
        // threads too thin to be hair or a tail go again, and the edge of the rest is drawn smoothly
        const q = RS + 2, area = (q * 2 + 1) * (q * 2 + 1), solid = (o) => made[o] || (src[o * 4 + 3] > 200 && !m[o * 4 + 3]), fix = [];
        for (let y = q; y < N - q; y++) for (let x = q; x < N - q; x++) {
            const o = y * N + x; if (!m[o * 4 + 3]) continue; let n = 0, from = -1, near = 1e9;
            for (let b = -q; b <= q; b++) for (let a = -q; a <= q; a++) { const z = o + b * N + a; if (!solid(z)) continue; n++; const e = a * a + b * b; if (e < near) { near = e; from = z; } }
            if (n) fix.push([o, from, clamp(((n / area) - 0.42) * 8)]); else if (!n && made[o]) fix.push([o, -1, 0]);
        }
        const now = new Uint8ClampedArray(d);
        for (const [o, from, a] of fix) { const i = o * 4, z = from * 4; if (from >= 0 && !made[o]) { if (a * 255 <= now[i + 3]) continue; d[i] = now[z]; d[i + 1] = now[z + 1]; d[i + 2] = now[z + 2]; } d[i + 3] = a * 255; }
        t.setTransform(1, 0, 0, 1, 0, 0); t.putImageData(im, 0, 0);
        return t.canvas;
    }
    /** Pieces of a picture that hang together. Calls each with its size and a list of its pixels; solid(i): is pixel i part of anything */
    function pieces(N, solid, each) {
        const seen = new Uint8Array(N * N), stack = [];
        for (let s = 0; s < N * N; s++) {
            if (seen[s] || !solid(s)) continue;
            const list = []; stack.push(s); seen[s] = 1;
            while (stack.length) { const p = stack.pop(), x = p % N; list.push(p); for (const q of [x > 0 ? p - 1 : -1, x < N - 1 ? p + 1 : -1, p - N, p + N]) if (q >= 0 && q < N * N && !seen[q] && solid(q)) { seen[q] = 1; stack.push(q); } }
            each(list);
        }
    }

    /**
     * The same face with its eyes shut, as a layer to lay over the head. Each eye is found on the picture: what is unlike everything round it, near
     * where eyes are. It is painted out with the skin to either side, and a small arc takes its place. Null for a face that has none to shut
     */
    const MASKED = /daddyvladi|auspicious|goodguyjack|jbq|owengod|lsx|h0lyduck|jack_o|windoge|neronex|goldenhound|weilan|invincbriv/;
    /** Eyes that cannot be told from what is round them. The left one's middle and size (the right one is its mirror image), a spot that has the colour of the skin, and what else to paint back: a muzzle that reaches under the eye, a star behind it */
    const SHUT = {
        dog_5: ['#262626', 41.2, 27.3, 3.7, 5.1, 38, 27.3], cat_5: ['#484848', 41.2, 27.2, 4.5, 5.8, 47.4, 25.5], custom_aaron0701: ['#4a1518', 41.5, 26.9, 4.4, 4.8, 47.2, 25], custom_catopia: ['#3a3a3a', 42.6, 27.6, 5.2, 5, 40, 21, [50, 32.5, 8.3, 7.7, 48, 30]],
        custom_immortalphoenix: ['#383838', 41, 28, 3.7, 4.6, 37.6, 27.4], custom_joey: ['#343434', 41, 29.2, 5.8, 5.5, 47.6, 26], custom_kiyuu: ['#34428a', 38.6, 26.6, 3.5, 3.5, 43, 25, [61.5, 26.4, 7, 7.2, 57.4, 23.4, true]],
    };
    function lidsOf(from, id) {
        if (MASKED.test(id)) return null;
        const lids = (c, arcs) => {
            c.lineCap = 'round';
            c.lineWidth = 1.7;
            const level = (arcs[0][1] + arcs[1][1]) / 2, same = Math.max(arcs[0][2], arcs[1][2]);
            for (const [x, , , col] of arcs) {
                c.strokeStyle = col;
                c.beginPath();
                c.moveTo(x - same, level - same * 0.18);
                c.quadraticCurveTo(x, level + same * 0.86, x + same, level - same * 0.18);
                c.stroke();
            }
            return c.canvas;
        };
        if (SHUT[id]) {
            const [ink, x, y, rx, ry, sx, sy, more] = SHUT[id], c = layer(), px = read(from).data,
                tone = (u, v) => {
                    const i = (Math.round((v + M) * RS) * BOX * RS + Math.round((u + M) * RS)) * 4; return `rgb(${px[i]},${px[i + 1]},${px[i + 2]})`;
                },
                eyes = new Path2D();
            for (const f of [(u) => u, (u) => 100 - u]) {
                const e = new Path2D(); e.ellipse(f(x), y, rx, ry, 0, 0, TAU); c.fillStyle = tone(f(sx), sy); c.fill(e); eyes.addPath(e);
            }
            if (more) {
                const [u, v, w, h, mx, my, star] = more;
                c.save();
                c.fillStyle = tone(mx, my);
                c.beginPath();
                if (star)
                    for (let i = 0; i < 8; i++) {
                        const a = (i / 8) * TAU, r = i % 2 ? 0.42 : 1; c.lineTo(u + Math.sin(a) * w * r, v - Math.cos(a) * h * r);
                    } else { c.clip(eyes); c.beginPath(); c.ellipse(u, v, w, h, 0, 0, TAU); }
                c.fill();
                c.restore();
            }
            const half = clamp(rx * 1.05, 2.8, 4.4); return lids(c, [[x, y + ry * 0.2, half, ink], [100 - x, y + ry * 0.2, half, ink]]);
        }
        const N = BOX * RS, d = read(from).data, at = (x, y) => Math.round((y + M) * RS) * N + Math.round((x + M) * RS), frog = /frog/.test(id),
            y0 = frog ? 13 : /cow|jack_o/.test(id) ? 24 : 27.5, dx = frog ? 13 : /bunny/.test(id) ? 7.4 : 8.8, out = layer(),
            im = out.createImageData(N, N), o = im.data, arcs = [];
        for (const s of [-1, 1]) {
            const cx = 50 + s * dx, tally = new Map(); let all = 0;
            for (let a = 0; a < 60; a++)
                for (const r of [1, 1.2, 1.45]) {
                    const i = at(cx + Math.cos((a / 60) * TAU) * 4.9 * r, y0 + Math.sin((a / 60) * TAU) * 6.6 * r) * 4;
                    if (d[i + 3] < 250) continue;
                    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3), t = tally.get(k) || [0, d[i], d[i + 1], d[i + 2]];
                    t[0]++;
                    tally.set(k, t);
                    all++;
                }
            const round = [...tally.values()].filter((t) => t[0] > all * 0.07), odd = (i) => (d[i * 4 + 3] < 250 ? 0 : Math.min(...round.map((t) => Math.hypot(d[i * 4] - t[1], d[i * 4 + 1] - t[2], d[i * 4 + 2] - t[3])))); if (!round.length || all < 60) return null;
            let start = -1, most = 62; for (let x = cx - 2.6; x <= cx + 2.6; x += 0.4) for (let y = y0 - 3.4; y <= y0 + 3.4; y += 0.4) { const i = at(x, y), f = odd(i); if (f > most) { most = f; start = i; } } if (start < 0) return null;
            // all that hangs together with that spot, as far as an eye can reach
            const mx = (cx + M) * RS, my = (y0 + 0.4 + M) * RS, w = 6.4 * RS, h = 7.4 * RS, seen = new Set([start]), todo = [start], rows = new Map(), sum = [0, 0, 0]; let x0 = N, x1 = 0, top = N, low = 0, n = 0;
            while (todo.length) {
                const i = todo.pop(), x = i % N, y = (i / N) | 0, r = rows.get(y);
                if (r) { r[0] = Math.min(r[0], x); r[1] = Math.max(r[1], x); } else rows.set(y, [x, x]);
                x0 = Math.min(x0, x);
                x1 = Math.max(x1, x);
                top = Math.min(top, y);
                low = Math.max(low, y);
                n++;
                for (let q = 0; q < 3; q++) sum[q] += d[i * 4 + q];
                for (const j of [i - 1, i + 1, i - N, i + N])
                    if (!seen.has(j) && odd(j) > 34 && Math.hypot(((j % N) - mx) / w, (((j / N) | 0) - my) / h) < 1) { seen.add(j); todo.push(j); }
            }
            const wide = (x1 - x0) / RS, high = (low - top) / RS, mean = sum.map((v) => v / n), dim = mean[0] * 0.3 + mean[1] * 0.59 + mean[2] * 0.11 > 96 ? 0.5 : 0.9; if (wide < 2.2 || high < 2.4) return null;
            // the flat colour on both sides of it, row by row, a lash or a strand of hair being stepped over. Where the two are not the same, the one of the cheek below wins
            const kind = (i) => {
                let b = -1, m = 24;
                for (const [k, t] of round.entries()) {
                    const f = Math.hypot(d[i * 4] - t[1], d[i * 4 + 1] - t[2], d[i * 4 + 2] - t[3]); if (f < m) { m = f; b = k; }
                }
                return d[i * 4 + 3] < 250 ? -1 : b;
            },
                often = (l) => {
                    const n = new Map();
                    let b = -1, m = 0;
                    for (const v of l) if (v >= 0) { const c = (n.get(v) || 0) + 1; n.set(v, c); if (c > m) { m = c; b = v; } }
                    return b;
                };
            const cheek = Math.max(0, often(Array.from({ length: 66 }, (_, j) => {
                const an = (40 + (j % 22) * 4.6) * RAD, r = 1.12 + ((j / 22) | 0) * 0.14;
                return kind(at(cx + Math.cos(an) * 4.9 * r, y0 + Math.sin(an) * 6.6 * r));
            }))),
                near = (k) => Math.hypot(...[1, 2, 3].map((q) => round[k][q] - round[cheek][q]));
            const side = (x, y, way) => { for (let i = 2; i < 10; i++) { const k = kind(y * N + x + way * i); if (k >= 0) return k; } return -1; }, F = [];
            for (let y = top - 2; y <= low + 2; y++) { const r = rows.get(y) || rows.get(y < top ? top : low) || [mx | 0, mx | 0], a = side(r[0], y, -1), b = side(r[1], y, 1); F.push([r[0] - 3, r[1] + 3, a < 0 ? (b < 0 ? cheek : b) : b < 0 || near(a) <= near(b) ? a : b]); }
            for (let y = top - 2, z = 0; y <= low + 2; y++, z++) { const col = round[often(F.slice(Math.max(0, z - 5), z + 6).map((f) => f[2]))]; for (let x = F[z][0] + 1; x < F[z][1]; x++) { const i = (y * N + x) * 4; for (let q = 0; q < 3; q++) o[i + q] = col[q + 1]; o[i + 3] = 255; } }
            arcs.push([(x0 + x1) / 2 / RS - M, (top + low) / 2 / RS - M + high * 0.14, clamp(wide * 0.62, 2.6, 4.4), `rgb(${mean.map((v) => Math.round(v * dim)).join()})`]);
        }
        out.setTransform(1, 0, 0, 1, 0, 0); out.putImageData(im, 0, 0); out.setTransform(RS, 0, 0, RS, M * RS, M * RS); return lids(out, arcs);
    }

    /**
     * Which pixels of an outfit belong to the arms, as a mask in layer space. Row by row it looks for the gap between body and sleeve;
     * where they touch, the body keeps everything up to the underside of the arm. So the side of a shirt never swings with the sleeve.
     */
    function sleevesOf(img, tight) {
        const t = layer(), N = BOX * RS, px = (u) => Math.round((u + M) * RS);
        t.drawImage(img, 0, 0, 100, 100);
        const d = t.getImageData(0, 0, N, N).data, out = t.createImageData(N, N), o = out.data;
        const under = (y) => { const p = [[50, 60], [53.4, 63.8], [59.4, 69], [64, 72.4], [67, 76], [97, 103]]; let i = 0; while (i < 4 && y > p[i + 1][0]) i++; return lerp(p[i][1], p[i + 1][1], (y - p[i][0]) / (p[i + 1][0] - p[i][0])); };
        const ux = Math.cos(REST * RAD), uy = Math.sin(REST * RAD), y0 = px(36), y1 = px(92);
        for (const side of [1, -1]) { const cuts = [], open = []; for (let y = y0; y < y1; y++) {
            const Y = y / RS - M, at = (k) => (y * N + (side > 0 ? k : N - 1 - k)) * 4 + 3, clear = (k) => d[at(k)] < 40;
            let cut = px(58.6 + (Y - 36) * 0.12), gap = Y < 50;
            if (Y >= 50) {
                const edge = px(Math.max(1 + (Y < 65 ? 59.6 + (Y - 50) * 0.227 : 63 + (Y - 65) * 0.16), under(Y) - 4.5)), low = edge - 7 * RS, high = px(under(Y));
                let k = edge;
                while (k > low && !clear(k)) k--; // a gap on the body's side of the line
                if (k > low) { while (k > low - 6 * RS && clear(k - 1)) k--; cut = k; gap = true; } else { k = edge; while (k < high && !clear(k)) k++; gap = k < high; cut = gap ? k : edge; } // or a little beyond it
            }
            cuts.push(cut); open.push(gap);
        }
        const n = cuts.length; // where cloth has to be parted, let the line run smoothly from one real gap to the next
        for (let i = 1; i < n; i++) if (!open[i]) cuts[i] = Math.min(cuts[i], cuts[i - 1] + 1);
        for (let i = n - 2; i >= 0; i--) if (!open[i]) cuts[i] = Math.min(cuts[i], cuts[i + 1] + 1);
        for (let i = 0; i < n; i++) { const y = y0 + i, Y = y / RS - M; for (let k = cuts[i]; k < N; k++) { const rx = k / RS - M - SH_R[0], ry = Y - SH_R[1]; if (-rx * uy + ry * ux < 15 && (rx * ux + ry * uy > 0 || rx * rx + ry * ry < 31)) o[(y * N + (side > 0 ? k : N - 1 - k)) * 4 + 3] = 255; } }
        }
        let high = 0; // a sleeve hangs from its arm; what rises well above it is something else
        for (let y = y0; y < y1; y += 2) for (let x = 0; x < N; x += 2) { const i = (y * N + x) * 4 + 3; if (!o[i] || d[i] < 40) continue; const X = x / RS - M, rx = (X > 50 ? X : 100 - X) - SH_R[0], ry = y / RS - M - SH_R[1]; if (-rx * uy + ry * ux < -7.5 && rx * ux + ry * uy > 6) high++; }
        if (tight || high * 4 > 22 * RS * RS) {
            const g = layer(), a = new Path2D(ARM); g.fillStyle = g.strokeStyle = '#000'; grow(g, a, tight ? 0.4 : 1.4); mirrored(g, () => grow(g, a, tight ? 0.4 : 1.4)); const k = read(g).data;
            for (let i = 3; i < k.length; i += 4) o[i] = Math.min(o[i], k[i]);
            if (!tight) { // wings, a cape, a tail: they stay with the body, and are drawn through behind the arm. But the rim of a glove or a cuff is no wing
                const free = (i) => d[i * 4 + 3] > 40 && o[i * 4 + 3] < 128,
                    beside = (list) => list.some((i) => [i - 1, i + 1, i - N, i + N].some((q) => o[q * 4 + 3] > 127)),
                    take = (list) => {
                        for (const i of list) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) o[(i + y * N + x) * 4 + 3] = 255;
                    };
                const inReach = (list, off = 12.5) => {
                    let near = 0;
                    for (const i of list) {
                        const X = (i % N) / RS - M, rx = (X > 50 ? X : 100 - X) - SH_R[0], ry = ((i / N) | 0) / RS - M - SH_R[1],
                            on = rx * ux + ry * uy;
                        if (on > 7 && on < 31 && Math.abs(-rx * uy + ry * ux) < off) near++;
                    }
                    return near > list.length * 0.8;
                };
                t.canvas.winged = true; const lost = layer(), gone = lost.createImageData(N, N); let any = false;
                // a crumb of something that ran behind the arm is left out altogether
                pieces(N, free, (list) => {
                    if (list.length > 90 * RS * RS || !beside(list)) return;
                    if (inReach(list, 16)) take(list);
                    else if (list.length < 16 * RS * RS) {
                        any = true;
                        for (const i of list) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) gone.data[(i + y * N + x) * 4 + 3] = 255;
                    }
                });
                // and where the rim touches a cape, its colour tells them apart: a small patch that runs on from the arm in the same colour is the arm's
                const alike = (a, b) => Math.abs(d[a * 4] - d[b * 4]) + Math.abs(d[a * 4 + 1] - d[b * 4 + 1]) + Math.abs(d[a * 4 + 2] - d[b * 4 + 2]) < 54, seen = new Uint8Array(N * N);
                for (let s = N; s < N * N - N; s++) {
                    if (seen[s] || !free(s)) continue;
                    const from = [s - 1, s + 1, s - N, s + N].find((q) => o[q * 4 + 3] > 127 && d[q * 4 + 3] > 200 && alike(q, s));
                    if (from === undefined) continue;
                    const list = [s], todo = [s];
                    seen[s] = 1;
                    while (todo.length) {
                        const i = todo.pop();
                        for (const q of [i - 1, i + 1, i - N, i + N])
                            if (!seen[q] && free(q) && alike(q, s)) { seen[q] = 1; list.push(q); todo.push(q); }
                    }
                    if (list.length < 70 * RS * RS && inReach(list)) take(list);
                }
                if (any) { lost.setTransform(1, 0, 0, 1, 0, 0); lost.putImageData(gone, 0, 0); t.canvas.lost = lost.canvas; }
            }
        } else { pieces(N, (i) => d[i * 4 + 3] > 40 && !o[i * 4 + 3], (list) => { // scraps cut loose from the body go with the sleeve they came from
            if (list.length > 60 * RS * RS || !list.some((i) => [i - 1, i + 1, i - N, i + N].some((q) => o[q * 4 + 3]))) return;
            for (const i of list) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) o[(i + y * N + x) * 4 + 3] = 255;
        });
            // the corner of a sleeve's hem that sticks out of the side of the body goes with it as well: whatever there is no taller than so many rows
            const ya = px(46), yb = px(75), tall = Math.round(5 * RS); for (const side of [1, -1]) {
                const at = (y, k) => (y * N + (side > 0 ? k : N - 1 - k)) * 4 + 3, e = []; for (let y = ya; y < yb; y++) { let k = px(86); while (k > px(54) && !(d[at(y, k)] > 40 && !o[at(y, k)])) k--; e.push(k); }
                const n = e.length, low = e.map((_, i) => (i + tall <= n ? Math.min(...e.slice(i, i + tall)) : -1));
                for (let i = tall; i < n - tall; i++) {
                    const to = Math.max(...low.slice(Math.max(0, i - tall + 1), i + 1));
                    if (to > px(54) && e[i] - to > 0.4 * RS && e[i] - to < 6 * RS) for (let k = to + 1; k <= e[i] + 1; k++) o[at(ya + i, k)] = 255;
                }
            }
        }
        t.setTransform(1, 0, 0, 1, 0, 0); t.clearRect(0, 0, N, N); t.putImageData(out, 0, 0);
        return t.canvas;
    }
    /** Hems, seams and threads left standing at the shoulders once the arms are gone: whatever out there is thinner than cloth */
    function tidy(ctx, torso) {
        const N = BOX * RS, im = read(ctx), d = im.data, keep = layer(), px = (u) => Math.round((u + M) * RS);
        keep.fill(torso);
        const T = read(keep).data, x0 = px(8), x1 = px(92), y0 = px(38), y1 = px(76), r = Math.round(RS * 0.95), disc = [],
            on = (i) => d[i * 4 + 3] > 110, core = new Uint8Array(N * N), out = [];
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 0.5) disc.push(y * N + x);
        for (let y = y0 - r; y < y1 + r; y++) for (let x = x0 - r; x < x1 + r; x++) { const i = y * N + x; if (on(i) && disc.every((o) => on(i + o))) core[i] = 1; }
        const wide = disc.concat([-(r + 1), r + 1, -(r + 1) * N, (r + 1) * N]);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * N + x; if (d[i * 4 + 3] && T[i * 4 + 3] < 128 && Math.abs(x / RS - M - 50) > 9 && !wide.some((o) => core[i + o])) out.push(i); }
        const gone = new Uint8Array(N * N); for (const i of out) gone[i] = 1;
        pieces(N, (i) => gone[i], (list) => { // the tip of a corner stays, it is only a thread when it is long or hangs loose
            let a = N, b = 0, c = N, e = 0, held = false; for (const i of list) { const x = i % N, y = (i / N) | 0; a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); e = Math.max(e, y); if (!held && wide.some((o) => core[i + o * 2 | 0])) held = true; }
            if (!held || Math.max(b - a, e - c) > 2.2 * RS) for (const i of list) d[i * 4 + 3] = 0;
        });
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(im, 0, 0); ctx.restore();
    }
    /** Crumbs: what used to hang on an arm, and hangs on nothing now that the arms are gone. whole: the figure with its arms */
    function crumbs(ctx, whole) {
        const N = BOX * RS, im = read(ctx), d = im.data, w = read(whole).data, px = (u) => Math.round((u + M) * RS), x0 = px(2), x1 = px(98), y0 = px(28), y1 = px(86); let any = false;
        pieces(N, (i) => { const x = i % N; return x > x0 && x < x1 && i > y0 * N && i < y1 * N && d[i * 4 + 3] > 40; }, (list) => {
            if (list.length > 14 * RS * RS) return; let edge = false, hung = false;
            for (const i of list) { const x = i % N, y = (i / N) | 0; if (x < x0 + 3 || x > x1 - 3 || y < y0 + 3 || y > y1 - 3) edge = true; if (!hung && [i - 3, i + 3, i - 3 * N, i + 3 * N].some((q) => w[q * 4 + 3] > 200 && d[q * 4 + 3] < 40)) hung = true; }
            if (hung && !edge) { any = true; for (const i of list) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) d[(i + y * N + x) * 4 + 3] = 0; }
        });
        if (any) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(im, 0, 0); ctx.restore(); }
    }
    /** Cloth is parted from the arms row by row, which leaves a flight of stairs down each side: that edge is drawn smoothly. whole: the figure with its arms */
    function soften(ctx, whole) {
        const N = BOX * RS, L = N + 1, im = read(ctx), d = im.data, was = new Uint8ClampedArray(d), w = read(whole).data, q = Math.round(RS * 1.15), all = (2 * q + 1) * (2 * q + 1), px = (u) => Math.round((u + M) * RS), x0 = px(14), x1 = px(86), y0 = px(41), y1 = px(82);
        const kept = new Uint32Array(L * L), cut = new Uint32Array(L * L), count = (s, x, y) => s[(y + q + 1) * L + x + q + 1] - s[(y - q) * L + x + q + 1] - s[(y + q + 1) * L + x - q] + s[(y - q) * L + x - q]; // of the square round a pixel, how many
        for (let y = 0; y < N; y++) for (let x = 0, a = 0, b = 0; x < N; x++) { const i = (y * N + x) * 4 + 3, o = (y + 1) * L + x + 1; a += d[i] > 127 ? 1 : 0; b += w[i] > 200 && d[i] < 60 ? 1 : 0; kept[o] = kept[o - L] + a; cut[o] = cut[o - L] + b; }
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
            if (count(cut, x, y) < 3) continue; const i = (y * N + x) * 4, n = count(kept, x, y); if (!n || n === all) continue; const a = clamp((n / all - 0.5) * 3.2 + 0.5) * 255; if (a <= was[i + 3]) { d[i + 3] = a; continue; } if (was[i + 3] < 127) {
                let near = 1e9, from = -1;
                for (let v = -q; v <= q; v++)
                    for (let u = -q; u <= q; u++) {
                        const z = i + (v * N + u) * 4, e = u * u + v * v; if (e < near && was[z + 3] > 200) { near = e; from = z; }
                    }
                if (from < 0) continue;
                d[i] = was[from];
                d[i + 1] = was[from + 1];
                d[i + 2] = was[from + 2]; }
            d[i + 3] = a;
        }
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(im, 0, 0); ctx.restore();
    }
    /** The outline of an avatar's own arm: its drawn path, and just outside it only what is plainly still arm and not hair or a tail behind it */
    function edgeOf(avatar, arm) {
        const tight = layer(), wide = layer(), t = layer(), N = BOX * RS;
        for (const [c, w] of [[tight, 0.35], [wide, EDGE_OF_ARM]]) { c.fillStyle = c.strokeStyle = '#000'; grow(c, arm, w); mirrored(c, () => grow(c, arm, w)); }
        t.drawImage(avatar, 0, 0, 100, 100);
        const a = read(tight), k = a.data, w = read(wide).data, d = read(t).data, ux = Math.cos(REST * RAD), uy = Math.sin(REST * RAD);
        let ring = 0, stout = 0; const keep = [];
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const i = (y * N + x) * 4; if (k[i + 3] > 200 || !w[i + 3]) continue;
            const X = x / RS - M, Y = y / RS - M, side = X > 50 ? 1 : -1, rx = (side > 0 ? X : 100 - X) - SH_R[0], ry = Y - SH_R[1], off = -rx * uy + ry * ux, s = off > 0 ? 1 : -1; if (rx * ux + ry * uy < 8) continue; // near the body the drawn line is the line
            const nx = -uy * s * side, ny = ux * s, at = (v) => (clamp(Math.round(y + ny * v * RS), 0, N - 1) * N + clamp(Math.round(x + nx * v * RS), 0, N - 1)) * 4, out = at(2.2), inn = at(-1.8);
            ring++; if (d[i + 3] < 8 || (d[out + 3] > 90 && rx * ux + ry * uy < 22)) continue; // something else goes on behind it
            if (Math.abs(d[i] - d[inn]) + Math.abs(d[i + 1] - d[inn + 1]) + Math.abs(d[i + 2] - d[inn + 2]) > 90) continue;
            stout++; keep.push(i);
        }
        if (stout > ring * 0.3) for (const i of keep) k[i + 3] = w[i + 3];
        tight.setTransform(1, 0, 0, 1, 0, 0); tight.putImageData(a, 0, 0); return tight.canvas;
    }

    /** What floats round a costume and belongs to no sleeve, told by its colour: smoke stays whole, behind the arms. A lance on the back would come out in pieces and is left away */
    const AFLOAT = { custom_leica: [(r, g, b) => b > 205 && b - r > 60, true], custom_zyford: [(r, g, b) => r > 110 && r - g > 50 && Math.abs(g - b) < 45, false] };
    /** Wings and fans of tails that stand as high as the head: a raised weapon goes in front of those, and behind the head only */
    const WINGED = /auspicious|bestcow|hamunekou|sumimi|pyrothe|dripyy|leica/;
    /** Tails that run on behind a hand: the stretch where they are kept as they were drawn */
    const TAILS = { custom_bestcow: [66, 68, 81, 68, 84, 58, 96, 58, 96, 79, 66, 79], custom_mooooooooo: [65, 67.4, 88, 67.4, 88, 80, 65, 80] };
    /** A costume in two layers: without what floats round it, the holes closed with the cloth on both sides of them, and that by itself */
    function parted(img, is) {
        const N = 100 * RS,
            make = () => {
                const c = document.createElement('canvas'); c.width = c.height = N; return c.getContext('2d', { willReadFrequently: true });
            },
            a = make(), b = make();
        a.drawImage(img, 0, 0, N, N);
        b.drawImage(img, 0, 0, N, N);
        const A = a.getImageData(0, 0, N, N), B = b.getImageData(0, 0, N, N), s = new Uint8ClampedArray(A.data), hit = new Uint8Array(N * N),
            wide = new Uint8Array(N * N);
        for (let i = 0; i < N * N; i++) if (s[i * 4 + 3] > 30 && is(s[i * 4], s[i * 4 + 1], s[i * 4 + 2])) { hit[i] = 1; for (const q of [i, i - 1, i + 1, i - N, i + N]) wide[q] = 1; }
        const far = 7 * RS, cloth = (i, way) => { for (let n = 1; n < far; n++) { const q = i + way * n; if (q < 0 || q >= N * N) return null; if (!wide[q]) return s[q * 4 + 3] > 200 ? [n, q * 4] : null; } return null; };
        for (let i = 0; i < N * N; i++) if (!hit[i]) B.data[i * 4 + 3] = 0;
        for (const last of [false, true]) {
            const shut = [];
            for (let i = 0; i < N * N; i++) {
                if (!wide[i]) continue;
                const l = cloth(i, -1), r = l && cloth(i, 1), u = cloth(i, -N), d = u && cloth(i, N),
                    best = [l && r && (l[0] < r[0] ? l : r), u && d && (u[0] < d[0] ? u : d)].filter(Boolean).sort((x, y) => x[0] - y[0])[0];
                if (best) shut.push([i, best[1]]);
                else if (last) A.data[i * 4 + 3] = 0;
            }
            for (const [i, from] of shut) {
                for (let k = 0; k < 3; k++) A.data[i * 4 + k] = s[i * 4 + k] = s[from + k]; A.data[i * 4 + 3] = s[i * 4 + 3] = 255; wide[i] = 0;
            }
        }
        a.putImageData(A, 0, 0); b.putImageData(B, 0, 0); return [a.canvas, b.canvas];
    }
    async function buildRig(look, avatarId, outfitId) {
        const icon = (id) => (id ? Sprites.get('items', cleanId(id), 200) : null);
        let [avatar, outfit, weaponRaw, offArt] = await Promise.all([
            Sprites.get('avatars', avatarId || 'person_default', 100 * RS), outfitId ? Sprites.get('outfits', outfitId, 100 * RS) : null, icon(look.weapon), icon(look.off),
        ]);
        if (!avatar) throw new Error('avatar art missing: ' + avatarId);
        const float = outfit && AFLOAT[outfitId]; let around_ = null; if (float) { const [rest, more] = parted(outfit, float[0]); outfit = rest; if (float[1]) around_ = more; }
        await breath();
        const sai = !look.tool && cleanId(look.weapon) === 'gobo_stabber', twin = sai && !look.off; // the icon shows a pair: one for each hand, or only one when the other hand is taken
        const weaponArt = weaponRaw && (look.tool ? toolArt(toolKind(look.weapon), weaponRaw) : sai ? oneSai(weaponRaw) : weaponRaw);
        const arm = new Path2D(ARM), torso = new Path2D(TORSO);
        let cut = null; const sleeves = () => cut || (cut = sleevesOf(outfit, sheer));
        const whole = (c, img) => c.drawImage(img, 0, 0, 100, 100);
        const stamp = (c, src) => c.drawImage(src, -M, -M, BOX, BOX);
        const sheer = (() => {
            if (!outfit) return false;
            const t = document.createElement('canvas'); t.width = t.height = 50;
            const q = t.getContext('2d', { willReadFrequently: true }); q.drawImage(outfit, 0, 0, 50, 50);
            const d = q.getImageData(0, 0, 50, 50).data; let soft = 0, all = 0;
            for (let i = 3; i < d.length; i += 4) if (d[i] > 20) { all++; if (d[i] < 225) soft++; }
            return soft > all * 0.4;
        })();

        /** The costume. Its sleeves are left out where they belong to the moving arms */
        const worn = (c, whole_) => {
            if (!outfit) return;
            const t = layer(); whole(t, outfit);
            if (!whole_ && !sheer) {
                const s = sleeves();
                if (s.winged) {
                    const m = layer();
                    stamp(m, s);
                    if (s.lost) { t.globalCompositeOperation = 'destination-out'; stamp(t, s.lost); t.globalCompositeOperation = 'source-over'; }
                    stamp(c, bridged(t, m));
                    return;
                }
                t.globalCompositeOperation = 'destination-out';
                stamp(t, s);
            }
            stamp(c, t.canvas);
        };

        // The figure exactly as the game stacks it: skin, then the costume over it
        const flat = layer();
        whole(flat, avatar);
        worn(flat, true);

        const base = layer();
        stamp(base, withoutArms(avatar, arm)); await breath();
        base.save(); base.clip(torso); whole(base, avatar); base.restore();
        worn(base, false);
        tidy(base, torso); crumbs(base, flat); soften(base, flat); await breath();
        {
            const tail = TAILS[avatarId];
            base.save();
            base.globalCompositeOperation = 'destination-over';
            if (around_) whole(base, around_);
            if (tail) {
                base.beginPath(); for (let i = 0; i < tail.length; i += 2) base.lineTo(tail[i], tail[i + 1]); base.clip(); stamp(base, flat.canvas);
            }
            base.restore();
        }

        const edge = edgeOf(avatar, arm);
        /** One arm, cut out of the finished figure so that at rest it lines up with it exactly */
        const limb = (flip) => {
            const side = (c, fn) => (flip ? mirrored(c, fn) : fn());
            const c = layer();
            c.fillStyle = c.strokeStyle = '#000';
            c.save(); c.beginPath(); c.rect(flip ? -M : 50, -M, 50 + M, BOX); c.clip(); stamp(c, edge); c.restore();
            side(c, () => {
                if (sheer) return; // a round joint that runs smoothly into the underside of the arm
                c.save(); c.translate(SH_R[0], SH_R[1]); c.rotate(REST * RAD); c.beginPath(); c.arc(0, 0, 5.4, 90 * RAD, 270 * RAD); c.quadraticCurveTo(4, -5.6, 9, -5); c.lineTo(9, 2.4); c.quadraticCurveTo(4, 4.6, 0, 5.4); c.fill(); c.restore();
            });
            if (outfit) {
                const t = layer();
                t.beginPath(); t.rect(flip ? -M : 50, -M, 50 + M, BOX); t.clip();
                stamp(t, sleeves());
                t.globalCompositeOperation = 'source-in';
                whole(t, outfit);
                stamp(c, t.canvas);
            }
            const skin = layer(), low = flip ? Math.sin(REST * RAD) * 3.6 : -Math.sin(REST * RAD) * 3.6; // cloth or skin from just above fills the gap of the armpit
            if (!sheer) { skin.save(); skin.beginPath(); skin.arc(...(flip ? SH_L : SH_R), 10, 0, TAU); skin.clip(); skin.drawImage(flat.canvas, -M + low, -M + Math.cos(REST * RAD) * 3.6, BOX, BOX); skin.restore(); }
            stamp(skin, flat.canvas);
            c.globalCompositeOperation = 'source-in';
            stamp(c, skin.canvas);
            // round off the shoulder so the joint turns in place
            c.globalCompositeOperation = 'destination-in';
            side(c, () => {
                const ux = Math.cos(REST * RAD), uy = Math.sin(REST * RAD), at = (k, o) => [SH_R[0] + ux * k - uy * o, SH_R[1] + uy * k + ux * o];
                c.beginPath();
                c.moveTo(...at(0, -40)); c.lineTo(...at(70, -40)); c.lineTo(...at(70, 40)); c.lineTo(...at(0, 40)); c.closePath();
                c.moveTo(SH_R[0] + 5.6, SH_R[1]); c.arc(SH_R[0], SH_R[1], 5.6, 0, TAU);
                c.fill();
            });
            { // whatever small thing hangs on no arm belongs to none
                const n = BOX * RS, im = read(c), v = im.data, all = []; pieces(n, (i) => v[i * 4 + 3] > 40, (list) => all.push(list)); all.sort((x, y) => y.length - x.length); let some = false;
                for (const list of all.slice(1)) if (list.length < 9 * RS * RS) { some = true; for (const i of list) for (const p of [i, i - 1, i + 1, i - n, i + n]) v[p * 4 + 3] = 0; }
                if (some) { c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'copy'; c.putImageData(im, 0, 0); c.restore(); }
            }
            // laid out straight along its own length, so it can be bent at the elbow
            const s = document.createElement('canvas'), k = RS + 1, q = s.getContext('2d'), rest = flip ? 180 - REST : REST, sh = flip ? SH_L : SH_R;
            s.width = LIMB.w * k; s.height = LIMB.h * k;
            q.imageSmoothingQuality = 'high'; q.setTransform(k, 0, 0, k, -LIMB.x * k, -LIMB.y * k);
            q.rotate(-rest * RAD); q.translate(-sh[0], -sh[1]); q.drawImage(c.canvas, -M, -M, BOX, BOX);
            const d = q.getImageData(0, 0, s.width, s.height).data; let loose = 0; // a wide sleeve needs finer slices to bend cleanly
            for (let y = 0; y < s.height; y += 3) if (Math.abs(y / k + LIMB.y) > 9) for (let x = 0; x < s.width; x += 3) if (d[(y * s.width + x) * 4 + 3] > 90) loose++;
            s.fine = loose > 25;
            // The hand by itself, rounded off at the wrist: it goes over what is held. A bare hand is shown whole, with the cloth hanging over it left below
            const h = document.createElement('canvas'), z = h.getContext('2d'), mid = REACH + 0.5; h.width = s.width; h.height = s.height; z.drawImage(s, 0, 0); z.setTransform(k, 0, 0, k, -LIMB.x * k, -LIMB.y * k);
            z.globalCompositeOperation = 'destination-in'; z.beginPath(); z.ellipse(mid, 0, 7, 6.6, 0, 0, TAU); z.fill();
            if (outfit) {
                const o = document.createElement('canvas'), v = o.getContext('2d', { willReadFrequently: true }); o.width = s.width; o.height = s.height; v.setTransform(k, 0, 0, k, -LIMB.x * k, -LIMB.y * k); v.rotate(-rest * RAD); v.translate(-sh[0], -sh[1]); v.drawImage(outfit, 0, 0, 100, 100);
                const e = v.getImageData(0, 0, s.width, s.height).data; let bare = 0, all = 0; for (let x = REACH; x < REACH + 4; x += 0.5) for (let y = -3; y <= 3; y += 0.5) { all++; if (e[(Math.round((y - LIMB.y) * k) * s.width + Math.round((x - LIMB.x) * k)) * 4 + 3] < 90) bare++; }
                if (bare > all * 0.5) {
                    const own = layer(); own.save(); own.beginPath(); own.rect(flip ? -M : 50, -M, 50 + M, BOX); own.clip(); stamp(own, edge); own.restore(); own.globalCompositeOperation = 'source-in'; whole(own, avatar);
                    z.globalCompositeOperation = 'source-over';
                    z.clearRect(LIMB.x, LIMB.y, LIMB.w, LIMB.h);
                    z.save();
                    z.imageSmoothingQuality = 'high';
                    z.beginPath();
                    z.ellipse(mid, 0, 7, 6.6, 0, 0, TAU);
                    z.clip();
                    z.rotate(-rest * RAD);
                    z.translate(-sh[0], -sh[1]);
                    z.drawImage(own.canvas, -M, -M, BOX, BOX);
                    z.restore();
                }
            }
            s.hand = h;
            return s;
        };

        const armR = limb(false); await breath(); const armL = limb(true); await breath();
        const crown = layer(); stamp(crown, base.canvas); crown.globalCompositeOperation = 'destination-in';
        {
            const g = crown.createLinearGradient(0, 33, 0, 38);
            g.addColorStop(0, '#000');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            const k = layer();
            k.fillStyle = g;
            k.fillRect(-M, -M, BOX, BOX);
            k.fillStyle = '#000';
            k.beginPath();
            k.ellipse(50, 24.5, 24.6, 19.2, 0, 0, TAU);
            k.fill();
            stamp(crown, k.canvas);
            if (WINGED.test(`${avatarId} ${outfitId}`)) {
                const q = layer(); q.fillStyle = '#000'; q.fillRect(22, -M, 56, 26 + M); q.fillRect(27.5, 25.9, 45, 40); stamp(crown, q.canvas);
            }
        }
        const hatOnly = layer(); worn(hatOnly, false); const round = headRound(avatar, crown, hatOnly); await breath();
        const wc = weaponArt ? (look.tool ? 'tool' : weaponClass(look.weapon)) : null, flail = wc === 'flail' && flailOf(weaponArt);
        const kind = look.off ? OFFHAND.find((o) => o[0].test(look.off))[1] : null, offDef = kind && offArt && kind.blade ? gripOn(offArt, kind) : kind;
        const sized = (k) => Object.assign({}, WCLASS[k], { s: WCLASS[k].s * (look.two ? BIG[k] || 1.4 : 1) }),
            strung = look.tool || !weaponArt ? null : wc === 'bow' ? bowOf(weaponArt, sized('bow'))
                : wc === 'crossbow' ? crossbowOf(weaponArt, gripOn(weaponArt, sized('crossbow')))
                : wc === 'sling' ? slingOf(weaponArt, gripOn(weaponArt, sized('sling'))) : null;
        const def = !weaponArt ? null : strung ? strung.def
            : look.tool ? Object.assign({ style: 'tool' }, TOOLS[toolKind(look.weapon)] || { n: -45, g: [11, 39], s: 40 })
            : sai ? { style: 'stab', n: -60.4, g: [5.6, 41.8], s: 46, tip: [26.8, 4.8] }
            : wc === 'bulwark' ? Object.assign({}, WCLASS[wc], { s: WCLASS[wc].s * (look.two ? BIG[wc] : 1) })
            : gripOn(weaponArt, Object.assign({}, WCLASS[wc], { s: WCLASS[wc].s * (look.two ? BIG[wc] || 1.4 : 1) }));
        if (def && !look.tool) { const head = SHAFT.find(([is]) => is.test(look.weapon)); def.free = Math.max(0, head[1] * (def.s / 50) - 6); }
        // Enhancement glow: each piece lights up its own outline
        const lv = look.lv || {}, glow = {};
        const lit = lv.two_hand ? 'two_hand' : 'main_hand'; await breath(); glow.weapon = lightOf(strung ? strung.img : flail ? flail.handle : weaponArt, lv[lit], def ? def.s : 50, flail ? 0.7 : 1); glow.ball = flail ? lightOf(flail.ball.img, lv[lit], def.s) : null;
        await breath(); glow.off = lightOf(offArt, lv.off_hand, offDef ? offDef.s : 50, 0.8); await breath();
        { // the figure itself has one even outline, for the enhancement of its armour as a set, calmer than what it holds
            const set = ['head', 'body', 'legs', 'hands', 'feet'], mean = Math.floor(set.reduce((n, k) => n + (lv[k] || 0), 0) / set.length), tier = mean >= 5 ? tierOf(mean, 0.54) : null;
            if (tier) { glow.body = haloOf(base.canvas, tier, RS, 0.72); glow.arms = [armR, armL].map((a) => haloOf(a, tier, RS + 1, 0.72)); }
        }
        const baseHull = hullOf(base.canvas).map(([x, y]) => [(x / 50) * BOX - M, (y / 50) * BOX - M]);
        return {
            base: base.canvas, lids: lidsOf(base, avatarId || ''), rear: outfit ? rearOf(base, hatOnly) : base.canvas, crown: crown.canvas, flat: flat.canvas, armR, armL,
            head: baseHull.filter((q) => q[1] < 58),
            weapon: strung ? strung.img : flail ? flail.handle : weaponArt || null, bolt: (strung && strung.bolt) || null,
                pouch: (strung && strung.pouch) || null, whole: weaponArt || null, ball: flail ? flail.ball : null, back: round.back,
                face: round.face, wide: round.wide, slide: slideOf(round.wide, /frog|koi/.test(avatarId || '')), offDef: look.aid ? Object.assign({ aid: look.aid }, AIDS[look.aid]) : offDef,
            hull: weaponArt ? hullOf(weaponArt) : null,
            wc, icon: weaponArt ? cleanId(look.weapon) : null, off: look.aid ? aidArt(look.aid) : offArt, offId: look.off || look.aid || null,
                two: !!look.two && !!weaponArt, shape: shapeOf(base.canvas, -M, -M, BOX), glow, def, tool: !!look.tool, twin,
                blades: look.tool && def && def.pivot ? bladesOf(weaponArt, def) : null,
        };
    }

    // ───────────────────────── ink: bends the game's art on the graphics card ─────────────────────────
    /**
     * One WebGL canvas shared by every body on screen. Pictures are laid over fine meshes, so an arm curves, a cape
     * swings and a monster squashes without a single seam. Meshes are queued during a frame and drawn in one go.
     */
    const Ink = (() => {
        const VERT = `#version 300 es
            in vec2 p; in vec2 t; in float a; uniform vec2 view; out vec2 uv; out float k;
            void main() { uv = t; k = a; gl_Position = vec4(p.x * view.x - 1.0, 1.0 - p.y * view.y, 0.0, 1.0); }`;
        const FRAG = `#version 300 es
            precision highp float;
            in vec2 uv; in float k; out vec4 o;
            uniform sampler2D art; uniform vec4 tint; uniform float dry; uniform float show; uniform vec2 melt; uniform vec3 rim;
            float hash(vec2 q) { return fract(sin(dot(q, vec2(41.3, 289.1))) * 43758.5453); }
            float noise(vec2 q) { vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
            void main() {
                vec4 c = texture(art, uv, -0.7);
                c.rgb = mix(mix(c.rgb, vec3(dot(c.rgb, vec3(0.3, 0.59, 0.11))), dry), tint.rgb * c.a, tint.a);
                if (melt.x > 0.0) { // breaks up from the top down, along one crisp bright edge
                    float n = noise(uv * melt.y) * 0.5 + noise(uv * melt.y * 2.4 + 9.0) * 0.18 + uv.y * 0.32, e = melt.x * 1.16 - 0.08, w = fwidth(n) + 0.002;
                    c.rgb = mix(rim * c.a, c.rgb, smoothstep(e + 0.055 - w, e + 0.055 + w, n));
                    c *= smoothstep(e - w, e + w, n);
                }
                o = c * (k * show);
            }`;
        const STRIDE = 5; // x, y, u, v, strength
        let cv = null, gl = null, at = null, seen = new WeakMap(), P = new Float32Array(STRIDE * 12000), E = new Uint32Array(60000), nv = 0, ne = 0, calls = [], place = -1, dead = false;
        function setup() {
            const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); return s; };
            const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr); gl.useProgram(pr);
            at = {}; for (const n of ['view', 'tint', 'dry', 'show', 'melt', 'rim']) at[n] = gl.getUniformLocation(pr, n);
            gl.bindVertexArray(gl.createVertexArray());
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
            for (const [n, size, from] of [['p', 2, 0], ['t', 2, 2], ['a', 1, 4]]) { const l = gl.getAttribLocation(pr, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, STRIDE * 4, from * 4); }
            gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.clearColor(0, 0, 0, 0);
            seen = new WeakMap();
        }
        /** The canvas, or null where the browser has no WebGL: the game's own art is then left as it is */
        function canvas() {
            if (cv || dead) return cv;
            const c = document.createElement('canvas'); c.className = 'mwan-ink';
            try { gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false }); if (!gl) throw new Error('no WebGL 2'); setup(); cv = c; } catch (e) { dead = true; console.warn(TAG, 'characters stay still:', e.message); return null; }
            c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); at = null; });
            c.addEventListener('webglcontextrestored', () => { try { setup(); } catch (e) { /* the next restore tries again */ } });
            return cv;
        }
        function texture(img) {
            let t = seen.get(img); if (t) return t;
            t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            for (const s of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, s, gl.CLAMP_TO_EDGE);
            seen.set(img, t); return t;
        }
        function begin(w, h) {
            nv = ne = 0; calls = [];
            if (!canvas() || !at) return false;
            if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
            return true;
        }
        /** Queue a mesh. V: x, y, u, v, strength per corner; I: triangles. o: tint [r, g, b, amount, how much of its own colour it loses first], show 0..1, melt 0..1, rim colour */
        function mesh(img, V, n, I, o) {
            if (!img || !n) return;
            if ((nv + n) * STRIDE > P.length) { const q = new Float32Array(Math.max(P.length * 2, (nv + n) * STRIDE)); q.set(P); P = q; }
            if (ne + I.length > E.length) { const q = new Uint32Array(Math.max(E.length * 2, ne + I.length)); q.set(E); E = q; }
            P.set(n * STRIDE === V.length ? V : V.subarray(0, n * STRIDE), nv * STRIDE);
            for (let i = 0; i < I.length; i++) E[ne + i] = I[i] + nv;
            const call = { img, from: ne, n: I.length, o: o || NONE }; if (place < 0) calls.push(call); else calls.splice(place++, 0, call); nv += n; ne += I.length;
        }
        /** Queue what fn draws at an earlier place, under all that has come since. Returns how many that were */
        function under(at, fn) { place = at; fn(); const n = place - at; place = -1; return n; }
        const NONE = {}, Q = new Float32Array(20), QI = [0, 1, 2, 1, 3, 2];
        /** Queue a flat picture. m: canvas-style matrix from picture units to pixels; x, y, w, h in those units */
        function quad(img, m, x, y, w, h, o) {
            for (let i = 0; i < 4; i++) { const u = i & 1, v = i >> 1, X = x + w * u, Y = y + h * v; Q[i * 5] = m[0] * X + m[2] * Y + m[4]; Q[i * 5 + 1] = m[1] * X + m[3] * Y + m[5]; Q[i * 5 + 2] = u; Q[i * 5 + 3] = v; Q[i * 5 + 4] = 1; }
            mesh(img, Q, 4, QI, o);
        }
        const WHITE = [1, 1, 1];
        function end() {
            if (!cv || !at || gl.isContextLost()) return;
            gl.viewport(0, 0, cv.width, cv.height); gl.clear(gl.COLOR_BUFFER_BIT);
            if (!calls.length) return;
            gl.bufferData(gl.ARRAY_BUFFER, P.subarray(0, nv * STRIDE), gl.STREAM_DRAW); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, E.subarray(0, ne), gl.STREAM_DRAW);
            gl.uniform2f(at.view, 2 / cv.width, 2 / cv.height);
            let last = null, atop = false;
            for (const { img, from, n, o } of calls) {
                const t = texture(img), tint = o.tint; if (t !== last) { gl.bindTexture(gl.TEXTURE_2D, t); last = t; }
                if (tint) gl.uniform4f(at.tint, tint[0], tint[1], tint[2], tint[3]); else gl.uniform4f(at.tint, 0, 0, 0, 0);
                gl.uniform1f(at.dry, (tint && tint[4]) || 0); gl.uniform1f(at.show, o.show === undefined ? 1 : o.show); gl.uniform2f(at.melt, o.melt || 0, o.grain || 9); const r = o.rim || WHITE; gl.uniform3f(at.rim, r[0], r[1], r[2]);
                if (!!o.atop !== atop) { atop = !!o.atop; gl.blendFunc(atop ? gl.DST_ALPHA : gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
                gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4);
            }
            if (atop) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
        /** Triangles for a grid of cols × rows corners */
        function weave(cols, rows) { const I = []; for (let y = 0; y < rows - 1; y++) for (let x = 0; x < cols - 1; x++) { const a = y * cols + x, b = a + cols; I.push(a, a + 1, b, a + 1, b + 1, b); } return new Uint32Array(I); }
        return { canvas, begin, mesh, under, quad, end, weave, /** how much is queued so far */ get here() { return calls.length; }, get ok() { return !!canvas(); }, /** can it draw right now? The browser may take its context away for a while */ get up() { return !!at; } };
    })();
    const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

    // ───────────────────────── motion: one smooth engine for everybody ─────────────────────────
    /** A weight on a spring. w: how fast it answers, z: 1 settles straight away, less lets it swing a little */
    const SLOW = 0.12; // the longest picture in seconds that bodies keep up with. It is taken in small steps
    class Spring {
        constructor(x = 0) { this.x = x; this.v = 0; }
        step(dt, to, w, z = 1) {
            for (let left = Math.min(dt, SLOW); left > 1e-6; left -= 0.008) { const h = Math.min(0.008, left); this.v += (w * w * (to - this.x) - 2 * z * w * this.v) * h; this.x += this.v * h; }
            return this.x;
        }
        get still() { return Math.abs(this.x) < 0.03 && Math.abs(this.v) < 0.3; }
    }
    /**
     * Holds a pose and its velocity. Between blows it follows a target on a critically damped spring; a blow runs through
     * its key poses on a monotone cubic, entering at the current speed. Parts of the body run a little ahead of or behind
     * the keys (LEAD, in ms), so a blow starts in the hips and ends in the wrist. Nothing snaps when messages arrive mid-movement.
     */
    class Motion {
        constructor(fields, start, lead) {
            this.f = fields; this.lead = lead || {};
            this.x = Object.assign({}, start); this.v = {};
            for (const k of fields) this.v[k] = 0;
            this.track = null;
        }
        /** keys: [[0..1, pose], …] ending at 1. lead: another order for the parts of the body */
        play(keys, ms, now, lead = this.lead) {
            const n = keys.length + 1, t = {}, y = {}, m = {};
            for (const f of this.f) {
                const off = (lead[f] || 0) / ms, tt = [0]; // early parts lead every key but the last, which closes the move for everyone
                keys.forEach((k, i) => tt.push(i === keys.length - 1 ? 1 : Math.max(tt[i] + 0.012, Math.min(k[0] - off, 1 - (keys.length - 1 - i) * 0.03))));
                const p = [this.x[f], ...keys.map((k) => k[1][f])], s = [], d = new Array(n).fill(0);
                for (let i = 0; i < n - 1; i++) s.push((p[i + 1] - p[i]) / (tt[i + 1] - tt[i]));
                const lim = 3 * Math.abs(s[0]);
                d[0] = clamp((this.v[f] * ms) / 1000, -lim, lim);
                if (d[0] * s[0] < 0) d[0] *= 0.35; // turning round: bleed the old speed off early
                for (let i = 1; i < n - 1; i++) {
                    if (s[i - 1] * s[i] <= 0) continue; // a turning point eases to a stop
                    const h0 = tt[i] - tt[i - 1], h1 = tt[i + 1] - tt[i], w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
                    d[i] = (w1 + w2) / (w1 / s[i - 1] + w2 / s[i]);
                }
                t[f] = tt; y[f] = p; m[f] = d;
            }
            this.track = { t, y, m, ms, t0: now };
        }
        at(f, u, k = this.track) {
            const t = k.t[f], y = k.y[f], m = k.m[f]; let i = 0;
            while (i < t.length - 2 && u > t[i + 1]) i++;
            const h = t[i + 1] - t[i], q = clamp((u - t[i]) / h), q2 = q * q, q3 = q2 * q, ma = m[i] * h, mb = m[i + 1] * h;
            return [(2 * q3 - 3 * q2 + 1) * y[i] + (q3 - 2 * q2 + q) * ma + (3 * q2 - 2 * q3) * y[i + 1] + (q3 - q2) * mb,
                (((6 * q2 - 6 * q) * (y[i] - y[i + 1]) + (3 * q2 - 4 * q + 1) * ma + (3 * q2 - 2 * q) * mb) / h) * (1000 / k.ms)];
        }
        /** The pose at a moment of the current blow, without advancing anything */
        peek(time) { const k = this.track, u = clamp((time - k.t0) / k.ms), out = {}; for (const f of this.f) out[f] = this.at(f, u)[0]; return out; }
        step(now, dt, target) {
            const k = this.track;
            if (k) {
                const u = (now - k.t0) / k.ms;
                if (u < 1) { for (const f of this.f) [this.x[f], this.v[f]] = this.at(f, Math.max(0, u)); return this.x; }
                this.track = null;
            }
            const w = 14;
            for (let left = Math.min(dt, SLOW); left > 1e-6; left -= 0.008) {
                const h = Math.min(0.008, left);
                for (const f of this.f) { this.v[f] += (w * w * (target[f] - this.x[f]) - 2 * w * this.v[f]) * h; this.x[f] += this.v[f] * h; }
            }
            return this.x;
        }
    }
    // yaw: the chest turned so that the other shoulder comes forward, elb: the elbow of the tool arm held up and out, slip: how far up the shaft the hand
    // has moved
    const ZERO = {
        ra: 38, rr: 1, wd: -60, la: 142, lr: 1, od: 0, lean: 0, dx: 0, dy: 0, sq: 1, draw: 0, two: 0, glow: 0, turn: 0.62, grab: 0, yaw: 0, elb: 0,
        slip: 0
    };
    const FIELDS = Object.keys(ZERO);
    const pose = (...parts) => {
        const out = Object.assign({}, ZERO);
        for (const p of parts) if (p) for (const k of FIELDS) if (p[k] !== undefined) out[k] = p[k];
        return out;
    };

    const H0 = (x, y, wd, o) => Object.assign({ ra: Math.atan2(y - SH_R[1], x - SH_R[0]) / RAD, rr: Math.hypot(x - SH_R[0], y - SH_R[1]) / REACH, wd }, o);
    /** Per weapon class: how it is carried, and how it is readied as the attack bar fills */
    const STANCE = {
        sword: { idle: { ra: 34, wd: -66, la: 126, lr: 0.85 }, ready: { ra: -68, rr: 0.96, wd: -116, lean: -8, dx: -9 } },
        slasher: { idle: { ra: 40, rr: 0.95, wd: -72 }, ready: { ra: -56, rr: 0.94, wd: -76, lean: -9, dx: -9 } },
        spear: { idle: { ra: 40, rr: 0.95, wd: -76, la: 122, lr: 0.9 }, ready: H0(71, 60, -4, { lean: -7, dx: -13 }) },
        sai: { idle: { ra: 30, wd: -50, la: 150, lr: 1 }, ready: H0(72, 59, -8, { la: 122, lr: 0.95, lean: -7, dx: -10 }) },
        mace: { idle: { ra: 36, wd: -60, la: 126, lr: 0.85 }, ready: { ra: -68, rr: 0.98, wd: -112, lean: -10, dx: -9 } },
        flail: { idle: { ra: 32, wd: -76, la: 126, lr: 0.85 }, ready: { ra: -66, rr: 0.98, wd: -116, lean: -10, dx: -9 } },
        bulwark: { idle: H0(76, 65, 0, { la: 76, lr: 0.62 }), ready: H0(70, 66, -6, { la: 92, lr: 0.6, lean: -7, dx: -8 }) },
        bow: { idle: { ra: 26, rr: 0.96, wd: 16, la: 124, lr: 0.9 }, ready: H0(83, 44, 0, { la: 206, lr: 0.6, grab: 1, draw: 1, lean: -4, dx: -3 }) },
        crossbow: { idle: H0(73, 58, 10, { la: 122, lr: 0.9 }), ready: H0(75, 52.5, 0, { la: 122, lr: 0.9, lean: -3, dx: -3 }) },
        sling: { idle: { ra: 30, wd: -60, la: 124, lr: 0.9 }, ready: H0(82, 54, -52, { la: 200, lr: 0.62, grab: 1, draw: 1, lean: -5, dx: -3 }) },
        staff: { idle: { ra: 36, rr: 0.98, wd: -82, la: 138 }, ready: { ra: -24, rr: 0.96, wd: -72, la: 196, lr: 0.95, dy: -2, glow: 1 } },
        boom: { idle: { ra: 36, rr: 0.95, wd: -78, la: 138 }, ready: { ra: -20, rr: 0.96, wd: -60, la: 196, dy: -2, glow: 1 } },
        none: { idle: { ra: 40, la: 140 }, ready: { ra: 100, rr: 0.7, la: 120, lr: 0.8, lean: -6, dx: -4 } },
    };
    /** The same weapons when they are two-handed: held out in front at guard, where both hands reach the shaft */
    const STANCE2 = {
        slasher: { idle: H0(71, 57, -38, {}), ready: H0(70, 48, -66, { lean: -8, dx: -8 }) },
        staff: { idle: H0(71, 57, -42, {}), ready: { ra: -24, rr: 0.96, wd: -72, la: 196, lr: 0.95, dy: -2, glow: 1 } },
        bow: { idle: { ra: 32, rr: 0.95, wd: 22, la: 124, lr: 0.9 }, ready: H0(83, 44, 0, { la: 206, lr: 0.6, grab: 1, draw: 1, lean: -4, dx: -3 }) },
    };
    /** How high the end of a staff may rise while a spell is made, in units of the figure: a little below the mana bar, and how low: the light on it stays clear of the bar underfoot */
    const LID = -3, SOIL = 88;
    /** How far behind the leading hand the other hand holds a two-handed weapon */
    const SPREAD = { slasher: 10, staff: 11, spear: 11, crossbow: 8 };
    /** Two-handed weapons are drawn this much larger */
    const BIG = { sword: 1.6, slasher: 1.5, spear: 1.55, sai: 1.35, mace: 1.68, flail: 1.5, bow: 1.32, bulwark: 1.24, staff: 1.45, boom: 1.45, crossbow: 1.35, sling: 1.3 };

    /** Readied poses for abilities that are not a weapon swing, used when every ability shares the same cast */
    const READY = {
        cast: { ra: -24, rr: 0.96, la: 196, lr: 0.95, dy: -2, glow: 1 },
        pray: { ra: -48, rr: 0.92, la: 228, lr: 0.92, dy: -2, glow: 1 },
        flex: { ra: -30, rr: 0.66, la: 210, lr: 0.66, sq: 0.97, glow: 0.5 },
        shoot: { ra: -3, rr: 1.04, la: 40, lr: 0.6, lean: -4, dx: -3 },
    };

    /**
     * Strikes. t: family, hit: ms from the start to contact, k: [time 0..1, pose change]. free lets go of a two-handed weapon.
     * wind: how the ability is readied, loop: what the body does while it channels, base: the plain move it stands in for,
     * twirl: a full turn of the weapon over [from, to, turns], spin: the same for the whole body about its own axis, flip: a somersault,
     * hop: how high it leaps on the way to its target, heavy: lands with weight, plant: how high the foot of a staff is over the ground,
     * b: how an enemy performs it.
     */
    const mv = (t, ms, hit, k, o) => Object.assign({ t, ms, hit, k }, o);
    /** A pose given by where the leading hand is, in body units, and where the weapon points */
    const H = (x, y, wd, o) => Object.assign({ ra: Math.atan2(y - SH_R[1], x - SH_R[0]) / RAD, rr: Math.hypot(x - SH_R[0], y - SH_R[1]) / REACH, wd }, o);
    const DRAWN = { la: 206, lr: 0.6, grab: 1 }, LOOSED = { la: 214, lr: 0.74, draw: 1, grab: 0 }, EASED = { la: 126, lr: 0.94, draw: 0, grab: 0 }; // string hand: at the jaw, thrown back past the ear as the arrow goes, then coming down to the side
    const MOVES = {
        // slash is slash: the edge travels in an arc
        slash: mv('melee', 560, 152, [[0.1, H(80, 37, -116, { lean: -12, dx: -9 })], [0.3, H(87, 54, 12, { lean: 11, dx: 6, dy: 1 })], [0.43, H(78, 66, 68, { lean: 9, dx: 4 })], [0.62, H(76, 66, 76, { lean: 5, dx: 2 })]], { wind: H(80, 40, -90, { lean: -8, dx: -7 }), b: 'swipe' }),
        reap: mv(
            'melee', 760, 205,
            [
                [0.09, H(79, 43, -92, { lean: -15, dx: -12, sq: 1.03 })], [0.28, H(84, 57, 16, { lean: 15, dx: 8, dy: 1, sq: 0.95 })],
                [0.42, H(74, 67, 88, { lean: 13, dx: 7 })], [0.64, H(74, 66, 92, { lean: 8, dx: 4 })]
            ],
            { heavy: 1, wind: H(79, 46, -78, { lean: -11, dx: -9 }), b: 'swipe' }
        ),
        rake: mv('melee', 560, 120, [[0.08, H(80, 41, -112, { lean: -6, dx: -7 })], [0.23, H(87, 55, 22, { lean: 10, dx: 5 })], [0.34, H(79, 64, 62, { lean: 8, dx: 4 })], [0.5, H(87, 49, -26, { lean: 9, dx: 7, dy: -1 })], [0.64, H(79, 41, -80, { lean: 3, dx: 3 })]],
            { base: 'slash', b: 'swipe', more: [0.485], wind: H(80, 44, -92, { lean: 4, dx: -5, sq: 0.97 }) }),
        // one wide cut from hip to hip
        sweep: mv('melee', 720, 196, [
            [0.1, H(58, 58, 170, { lean: -9, dx: -10, sq: 0.95 })], [0.2, H(72, 63, 84, { lean: 2, dx: -2, sq: 0.95 })],
            [0.29, H(88, 55, 0, { lean: 11, dx: 8 })], [0.42, H(86, 50, -26, { lean: 9, dx: 9 })], [0.66, H(81, 48, -52, { lean: 3, dx: 4 })]
        ],
            { base: 'slash', b: 'swipe', wind: H(61, 58, 150, { lean: -7, dx: -8, sq: 0.96 }) }),
        lowCut: mv('melee', 620, 172, [[0.1, H(70, 69, 130, { lean: 9, dx: -10, sq: 0.93, dy: 1 })], [0.29, H(89, 54, 2, { lean: 8, dx: 6 })], [0.44, H(81, 40, -64, { lean: -5, dx: 4, dy: -3, sq: 1.04 })], [0.66, H(80, 41, -72, { lean: -4, dx: 2 })]],
            { base: 'slash', b: 'swipe', wind: H(72, 68, 116, { lean: 8, dx: -8, sq: 0.95 }) }),
        doubleCut: mv('melee', 820, 178, [[0.08, H(80, 38, -122, { lean: -13, dx: -10 })], [0.22, H(87, 56, 18, { lean: 12, dx: 6 })], [0.34, H(75, 67, 94, { lean: 11, dx: 6 })], [0.52, H(89, 52, -8, { lean: 9, dx: 10 })], [0.66, H(80, 40, -74, { lean: -5, dx: 6, dy: -2 })]],
            { base: 'slash', b: 'swipe', more: [0.5], wind: H(79, 40, -98, { lean: -11, dx: -9 }) }),
        // poke is poke: the point goes straight out and straight back
        stab: mv('melee', 500, 132, [[0.08, H(71, 60, -4, { lean: -9, dx: -16 })], [0.27, H(89, 53, -5, { lean: 10, dx: 8 })], [0.41, H(88, 54, -4, { lean: 8, dx: 6 })], [0.66, H(72, 59, -22, { lean: 1, dx: -2 })]], { wind: H(71, 60, -5, { lean: -7, dx: -13 }) }),
        jab: mv('melee', 420, 100, [[0.08, H(72, 58, -6, { lean: -5, dx: -11 })], [0.25, H(89, 52, -6, { lean: 8, dx: 6 })], [0.44, H(72, 58, -8, { lean: 2, dx: -2 })]], { base: 'stab', wind: H(72, 58, -6, { lean: -4, dx: -10 }) }),
        twinJab: mv(
            'melee', 640, 112,
            [
                [0.06, H(72, 57, -10, { lean: -5, dx: -10, la: 104, lr: 0.72 })], [0.175, H(89, 50, -12, { lean: 8, dx: 5, la: 116, lr: 0.7 })],
                [0.29, H(76, 57, -22, { lean: 4, dx: 4, la: 78, lr: 0.72, yaw: 0.35 })],
                [0.42, H(71, 59, -72, { lean: 14, dx: 15, la: -6, lr: 1.14, yaw: 1.35 })],
                [0.52, H(71, 59, -72, { lean: 12, dx: 14, la: -4, lr: 1.1, yaw: 1.3 })],
                [0.72, H(74, 59, -56, { lean: 4, dx: 4, la: 112, lr: 0.86, yaw: 0.1 })]
            ],
            { base: 'stab', more: [0.42], wind: H(72, 57, -10, { lean: -4, dx: -9, la: 104, lr: 0.75 }) }
        ),
        flurry: mv('melee', 760, 112, [
            [0.05, H(72, 56, -14, { lean: -5, dx: -11 })], [0.15, H(89, 45, -20, { lean: 8, dx: 4 })], [0.26, H(73, 60, 0, { lean: 1, dx: -3 })],
            [0.37, H(89, 60, 6, { lean: 10, dx: 7 })], [0.48, H(73, 58, -5, { lean: 2, dx: -1 })],
            [0.6, H(90, 51, -7, { lean: 13, dx: 12, sq: 0.95 })], [0.76, H(80, 56, -14, { lean: 5, dx: 4 })]
        ],
            { base: 'stab', more: [0.36, 0.59], wind: H(72, 59, -5, { lean: -4, dx: -12, sq: 0.95 }) }),
        leapStab: mv('melee', 700, 205, [[0.12, H(72, 46, -8, { lean: -12, dx: -16, sq: 0.88, dy: 3 })], [0.21, H(74, 35, 2, { lean: -4, dx: -3, dy: -12, sq: 1.08 })], [0.3, H(89, 46, 20, { lean: 14, dx: 15, dy: -1, sq: 0.96 })], [0.58, H(88, 49, 20, { lean: 12, dx: 13, dy: 1, sq: 0.94 })]],
            { base: 'stab', heavy: 1, b: 'pounce', hop: 52, wind: H(72, 48, -8, { lean: -10, dx: -13, sq: 0.93, dy: 1 }) }),
        drive: mv('melee', 660, 158, [
            [0.09, H(68, 63, -8, { duo: 1, lean: -8, dx: -17, sq: 0.9, dy: 2 })],
            [0.25, H(82, 60, -13, { duo: 1, lean: 13, dx: 12, sq: 0.9, dy: 1 })], [0.4, H(77, 61, -11, { duo: 1, lean: 10, dx: 9, sq: 0.92 })],
            [0.54, H(83, 59, -13, { duo: 1, lean: 15, dx: 18, sq: 0.88, dy: 1 })], [0.74, H(78, 60, -12, { duo: 1, lean: 9, dx: 10, sq: 0.95 })]
        ],
            { base: 'stab', b: 'pounce', wind: H(68, 63, -8, { duo: 1, lean: -7, dx: -14, sq: 0.92, dy: 1 }) }), // both hands on the shaft, low, all the weight behind it
        // smash is smash: straight down, with weight behind it
        smash: mv(
            'melee', 640, 188,
            [
                [0.13, H(80, 35, -112, { lean: -12, dx: -8, dy: -5, sq: 1.07 })], [0.3, H(87, 55, -4, { lean: 15, dx: 6, dy: 2, sq: 0.89 })],
                [0.41, H(86, 51, -20, { lean: 10, dx: 6, sq: 0.98 })], [0.52, H(87, 56, -2, { lean: 12, dx: 5, sq: 0.95 })],
                [0.7, H(84, 57, -14, { lean: 7, dx: 3 })]
            ],
            { b: 'slam', wind: H(79, 38, -90, { lean: -9, dx: -8, dy: -1, sq: 1.02 }) }
        ),
        lash: mv(
            'melee', 700, 215,
            [
                [0.16, H(78, 40, -84, { lean: -7, dx: -7 })], [0.32, H(89, 52, -2, { lean: 14, dx: 8 })], [0.46, H(86, 58, 14, { lean: 12, dx: 6 })],
                [0.66, H(82, 58, -6, { lean: 6, dx: 2 })]
            ],
            { base: 'smash', b: 'slam', twirl: [0, 0.27, 1], wind: H(78, 42, -80, { lean: -5, dx: -6 }) }
        ),
        lowSweep: mv('melee', 720, 205, [[0.1, H(60, 66, 148, { lean: -6, dx: -11, sq: 0.94 })], [0.29, H(89, 60, 14, { lean: 10, dx: 6, sq: 0.96 })], [0.44, H(85, 45, -40, { lean: 5, dx: 6 })], [0.66, H(82, 43, -56, { lean: 1, dx: 3 })]],
            { base: 'smash', b: 'swipe', wind: H(62, 66, 136, { lean: -5, dx: -9, sq: 0.95 }) }),
        leapSmash: mv('melee', 700, 232, [[0.19, H(80, 34, -118, { lean: -12, dx: -4, dy: -12, sq: 1.08 })], [0.34, H(87, 56, 0, { lean: 15, dx: 8, dy: 2, sq: 0.87 })], [0.45, H(86, 52, -16, { lean: 11, dx: 7, sq: 0.97 })], [0.6, H(87, 57, 2, { lean: 11, dx: 7, dy: 1, sq: 0.94 })]],
            { base: 'smash', heavy: 1, b: 'slam', hop: 54, wind: H(79, 37, -98, { lean: -12, dx: -9, sq: 0.95 }) }),
        quake: mv('melee', 840, 292, [[0.2, H(80, 34, -92, { lean: -14, dx: -2, dy: -18, sq: 1.1 })], [0.345, H(84, 64, 30, { lean: 17, dx: 9, dy: 4, sq: 0.8 })], [0.5, H(84, 64, 33, { lean: 15, dx: 8, dy: 3, sq: 0.86 })], [0.7, H(84, 62, 24, { lean: 11, dx: 7, dy: 1, sq: 0.94 })]],
            { base: 'smash', heavy: 2, b: 'slam', hop: 84, wind: H(80, 38, -84, { lean: -13, dx: -6, dy: -2, sq: 1.04 }), loop: 'tremble' }),
        bash: mv(
            'melee', 520, 128,
            [
                [0.1, H(67, 65, 0, { la: 84, lr: 0.6, lean: -13, dx: -14, sq: 0.96 })],
                [0.27, H(83, 60, 8, { la: 60, lr: 0.95, lean: 15, dx: 21, dy: -1 })], [0.5, H(80, 62, 5, { la: 64, lr: 0.85, lean: 9, dx: 12 })]
            ],
            { heavy: 1, wind: H(70, 65, -4, { la: 84, lr: 0.6, lean: -7, dx: -8 }) }
        ),
        ram: mv(
            'melee', 560, 140,
            [
                [0.1, H(72, 60, -72, { lean: -12, dx: -14, sq: 0.94, dy: 1, la: 96, lr: 0.62, yaw: -0.2, lead: 1 })],
                [0.265, H(73, 60, -84, { lean: 16, dx: 19, sq: 0.95, dy: 1, la: -6, lr: 1.12, yaw: 1.25, lead: 1 })],
                [0.44, H(73, 60, -82, { lean: 12, dx: 15, la: -2, lr: 1.04, yaw: 1.2, lead: 1 })],
                [0.68, H(76, 60, -66, { lean: 4, dx: 4, la: 104, lr: 0.84, yaw: 0.1, lead: 1 })]
            ],
            { base: 'slash', heavy: 1, b: 'pounce', wind: H(73, 61, -68, { lean: -8, dx: -9, la: 94, lr: 0.66, lead: 1 }) }
        ),
        // more than one way to swing it: what a plain attack goes through in turn, and what a critical hit looks like
        riser: mv(
            'melee', 620, 180,
            [
                [0.1, H(67, 68, 140, { lean: 9, dx: -10, sq: 0.88, dy: 3 })], [0.29, H(89, 50, -12, { lean: 6, dx: 9, dy: -6, sq: 1.05 })],
                [0.42, H(80, 35, -88, { lean: -8, dx: 9, dy: -11, sq: 1.1 })], [0.66, H(80, 42, -72, { lean: -3, dx: 3 })]
            ],
            { base: 'slash', b: 'swipe', hop: 16, wind: H(69, 67, 124, { lean: 8, dx: -8, sq: 0.93, dy: 1 }) }
        ),
        thrust: mv(
            'melee', 540, 142,
            [
                [0.09, H(71, 58, -8, { lean: -10, dx: -16, sq: 0.96 })], [0.26, H(91, 51, -3, { lean: 13, dx: 13, sq: 0.95, dy: 1 })],
                [0.42, H(89, 52, -2, { lean: 11, dx: 10, sq: 0.97 })], [0.66, H(76, 57, -34, { lean: 2 })]
            ],
            { base: 'slash', arm: 'stab', wind: H(71, 58, -12, { lean: -8, dx: -12 }) }
        ),
        spinCut: mv(
            'melee', 780, 268,
            [
                [0.11, H(76, 57, 34, { lean: -7, dx: -9, sq: 0.88, dy: 3, la: 128, lr: 0.95 })],
                [0.22, H(89, 54, 4, { lean: 0, dx: 0, dy: -5, sq: 1.02, la: 184, lr: 1.04 })],
                [0.345, H(91, 53, -2, { lean: 5, dx: 7, sq: 0.97, la: 188, lr: 1.04 })],
                [0.5, H(88, 54, 22, { lean: 8, dx: 7, sq: 0.95, dy: 1, la: 172, lr: 1 })],
                [0.74, H(80, 56, -30, { lean: 2, dx: 2, la: 148, lr: 0.94 })]
            ],
            {
                base: 'slash', b: 'swipe', hop: 12, spin: [0.09, 0.4, -1],
                wind: H(74, 59, 44, { lean: -6, dx: -8, sq: 0.92, dy: 1, la: 122, lr: 0.95 })
            }
        ),
        leapCut: mv(
            'melee', 820, 300,
            [
                [0.1, H(79, 46, -96, { lean: 4, dx: -9, sq: 0.84, dy: 4 })], [0.25, H(78, 33, -132, { lean: -12, dx: 0, dy: -20, sq: 1.1 })],
                [0.372, H(88, 57, 8, { lean: 17, dx: 9, dy: 3, sq: 0.84 })], [0.44, H(83, 65, 46, { lean: 17, dx: 9, dy: 3, sq: 0.84 })],
                [0.62, H(82, 65, 52, { lean: 12, dx: 8, dy: 2, sq: 0.92 })]
            ],
            { base: 'slash', b: 'pounce', heavy: 1, hop: 58, wind: H(79, 44, -96, { lean: -4, dx: -9, sq: 0.92 }) }
        ),
        flipCut: mv(
            'melee', 860, 320,
            [
                [0.09, H(79, 50, -80, { lean: 6, dx: -9, sq: 0.82, dy: 5 })],
                [0.24, H(76, 40, -116, { lean: 2, dx: 0, dy: -22, sq: 1.02, la: 110, lr: 0.7 })],
                [0.378, H(88, 57, 8, { lean: 17, dx: 10, dy: 3, sq: 0.82 })], [0.445, H(83, 65, 46, { lean: 17, dx: 10, dy: 3, sq: 0.82 })],
                [0.62, H(82, 65, 52, { lean: 12, dx: 8, dy: 2, sq: 0.91 })]
            ],
            { base: 'slash', b: 'pounce', heavy: 2, hop: 74, flip: [0.1, 0.35, 1], wind: H(79, 44, -96, { lean: -4, dx: -9, sq: 0.92 }) }
        ),
        overStab: mv(
            'melee', 580, 152,
            [
                [0.1, H(72, 35, 6, { lean: -12, dx: -13, dy: -3, sq: 1.05 })], [0.26, H(91, 43, 24, { lean: 15, dx: 12, dy: 1 })],
                [0.42, H(89, 45, 24, { lean: 12, dx: 9 })], [0.66, H(76, 54, -30, { lean: 2 })]
            ],
            { base: 'stab', b: 'pounce', hop: 22, wind: H(73, 37, 2, { lean: -9, dx: -10 }) }
        ),
        twirlStab: mv(
            'melee', 800, 292,
            [
                [0.13, H(77, 50, -74, { lean: -5, dx: -9, sq: 0.96, la: 150, lr: 0.98 })],
                [0.26, H(71, 59, -5, { lean: -11, dx: -16, sq: 0.95, la: 58, lr: 0.94 })],
                [0.365, H(91, 52, -3, { lean: 14, dx: 14, sq: 0.95, la: 198, lr: 1.04 })],
                [0.52, H(89, 53, -2, { lean: 11, dx: 10, la: 188, lr: 1 })], [0.74, H(74, 57, -40, { lean: 1, la: 132, lr: 0.92 })]
            ],
            { base: 'stab', b: 'lunge', twirl: [0.02, 0.25, 1], hop: 10, wind: H(77, 49, -82, { lean: -4, dx: -7 }) }
        ),
        crossCut: mv(
            'melee', 580, 148,
            [
                [0.1, H(83, 37, -64, { la: 214, lr: 1.05, lean: -5, dx: -9, sq: 1.05, dy: -2 })],
                [0.255, H(80, 63, 34, { la: 66, lr: 1.02, lean: 13, dx: 11, sq: 0.93, dy: 1 })],
                [0.42, H(76, 65, 48, { la: 58, lr: 0.96, lean: 10, dx: 8, sq: 0.95 })], [0.66, H(82, 55, -36, { la: 140, lr: 0.95, lean: 2, dx: 1 })]
            ],
            { base: 'stab', b: 'swipe', wind: H(83, 40, -60, { la: 206, lr: 1, lean: -4, dx: -7 }) }
        ),
        spinJab: mv(
            'melee', 760, 262,
            [
                [0.11, H(74, 58, -10, { lean: -6, dx: -10, sq: 0.88, dy: 3, la: 118, lr: 0.8 })],
                [0.22, H(88, 54, -6, { dy: -6, sq: 1.02, la: 150, lr: 0.96 })], [0.345, H(91, 52, -4, { lean: 12, dx: 12, la: 128, lr: 0.84 })],
                [0.5, H(89, 53, -4, { lean: 9, dx: 9, la: 124, lr: 0.86 })]
            ],
            { base: 'stab', b: 'pounce', hop: 16, spin: [0.09, 0.36, 1], ahead: 1, wind: H(72, 58, -8, { lean: -5, dx: -9, sq: 0.93 }) }
        ),
        uppercut: mv(
            'melee', 700, 205,
            [
                [0.13, H(65, 68, 146, { lean: 11, dx: -11, sq: 0.84, dy: 5 })], [0.293, H(89, 51, -8, { lean: 4, dx: 9, dy: -7, sq: 1.08 })],
                [0.42, H(79, 32, -100, { lean: -11, dx: 9, dy: -16, sq: 1.13 })], [0.68, H(79, 41, -80, { lean: -4, dx: 3 })]
            ],
            { base: 'smash', b: 'slam', heavy: 1, hop: 20, wind: H(67, 67, 130, { lean: 9, dx: -9, sq: 0.9, dy: 2 }) }
        ),
        backhand: mv(
            'melee', 660, 186,
            [
                [0.1, H(52, 65, 172, { lean: -12, dx: -12, sq: 0.94 })], [0.19, H(70, 68, 98, { lean: 0, dx: -2, sq: 0.97 })],
                [0.283, H(91, 51, 6, { lean: 13, dx: 11 })], [0.42, H(87, 45, -34, { lean: 9, dx: 9, dy: -1 })],
                [0.68, H(80, 50, -58, { lean: 2, dx: 2 })]
            ],
            { base: 'smash', b: 'swipe', hop: 8, wind: H(55, 66, 152, { lean: -9, dx: -10, sq: 0.95 }) }
        ),
        flipSmash: mv(
            'melee', 860, 325,
            [
                [0.09, H(79, 50, -80, { lean: 6, dx: -9, sq: 0.82, dy: 5 })],
                [0.25, H(77, 36, -124, { lean: 0, dx: 0, dy: -24, sq: 1.04, la: 110, lr: 0.7 })],
                [0.372, H(87, 57, 0, { lean: 18, dx: 10, dy: 4, sq: 0.8 })], [0.5, H(86, 53, -14, { lean: 13, dx: 8, dy: 1, sq: 0.95 })],
                [0.64, H(87, 57, 0, { lean: 13, dx: 8, dy: 1, sq: 0.92 })]
            ],
            { base: 'smash', b: 'slam', heavy: 2, hop: 82, flip: [0.1, 0.355, 1], wind: H(79, 37, -98, { lean: -12, dx: -9, sq: 0.93 }) }
        ),
        shieldSlam: mv(
            'melee', 720, 238,
            [
                [0.15, H(73, 42, -8, { lean: -10, dx: -10, dy: -7, sq: 1.08 })], [0.33, H(80, 69, 10, { lean: 16, dx: 15, dy: 3, sq: 0.84 })],
                [0.56, H(79, 67, 8, { lean: 11, dx: 10, dy: 1, sq: 0.93 })]
            ],
            { base: 'bash', b: 'slam', heavy: 1, hop: 34, wind: H(73, 54, -6, { lean: -9, dx: -9, sq: 0.97 }) }
        ),
        leapShot: mv(
            'shoot', 780, 232,
            [
                [0.09, H(82, 50, 8, { draw: 0.8, lean: 4, dx: -3, sq: 0.84, dy: 5, ...DRAWN })],
                [0.24, H(83, 46, 10, { draw: 1.08, lean: -6, dx: -2, dy: -29, sq: 1.08, ...DRAWN })],
                [0.297, H(83, 46, 10, { draw: 1.1, lean: -5, dx: -2, dy: -31, sq: 1.05, ...DRAWN })],
                [0.393, H(84, 45, 6, { lean: 5, dx: 0, dy: -30, sq: 1.03, ...LOOSED })],
                [0.465, H(84, 46, 8, { lean: 5, dx: 0, dy: -23, sq: 1.02, ...LOOSED })],
                [0.56, H(82, 53, 12, { lean: 5, dx: 1, dy: 4, sq: 0.86, ...LOOSED, la: 176, lr: 0.86 })],
                [0.74, H(81, 53, 14, { lean: 1, sq: 1.01, ...EASED })]
            ],
            { base: 'shoot', wind: H(83, 47, 4, { draw: 0.95, lean: 2, dx: -4, sq: 0.94, dy: 1, ...DRAWN }) }
        ),
        spinShot: mv(
            'shoot', 660, 206,
            [
                [0.1, H(80, 52, 14, { draw: 0.5, lean: -3, dx: -5, sq: 0.92, dy: 2, ...DRAWN })],
                [0.24, H(83, 45, 0, { draw: 1.04, lean: -5, dx: -3, ...DRAWN })], [0.312, H(83, 45, 0, { draw: 1.06, lean: -5, dx: -3, ...DRAWN })],
                [0.429, H(85, 45, -4, { lean: 7, dx: 5, ...LOOSED })], [0.518, H(85, 45, -4, { lean: 7, dx: 5, ...LOOSED })],
                [0.6, H(83, 50, 6, { lean: 3, dx: 2, ...EASED })]
            ],
            { base: 'shoot', spin: [0, 0.23, 1], wind: H(83, 46, 2, { draw: 0.9, lean: -3, dx: -3, ...DRAWN }) }
        ),
        hipBolt: mv(
            'shoot', 520, 74,
            [
                [0.08, H(78, 60, -8, { lean: 3, dx: 3, sq: 0.95, dy: 1 })], [0.2, H(72, 54, -30, { lean: -9, dx: -10, sq: 1.02 })],
                [0.46, H(78, 60, -4, { lean: 2, dx: 0, sq: 0.97 })], [0.72, H(79, 55, 2, {})]
            ],
            { base: 'bolt', wind: H(78, 59, -7, { lean: 4, dx: 2, sq: 0.95, dy: 1 }) }
        ),
        twirlCast: mv(
            'cast', 680, 208,
            [
                [0.12, H(80, 45, -84, { la: 198, lr: 1, lean: -7, dx: -6, dy: -2, glow: 1 })],
                [0.305, H(90, 50, -14, { la: 176, lr: 1, lean: 12, dx: 10, glow: 1 })],
                [0.48, H(87, 52, -18, { la: 164, lr: 0.95, lean: 9, dx: 7, glow: 0.5 })],
                [0.72, H(80, 56, -50, { la: 144, lr: 0.95, lean: 3, dx: 2, glow: 0.1 })]
            ],
            {
                base: 'cast', twirl: [0, 0.27, 1], trail: true, wind: H(79, 46, -88, { la: 188, lr: 0.95, lean: -5, dx: -5, glow: 0.8 }),
                loop: 'swell'
            }
        ),
        slamCast: mv(
            'cast', 760, 236,
            [
                [0.15, H(78, 36, -92, { la: 208, lr: 1.02, lean: -6, dx: -3, dy: -12, sq: 1.1, glow: 1 })],
                [0.31, H(80, 63, -80, { la: 150, lr: 1, lean: 9, dx: 5, dy: 4, sq: 0.82, glow: 1 })],
                [0.52, H(80, 62, -76, { la: 146, lr: 0.96, lean: 7, dx: 4, dy: 2, sq: 0.92, glow: 0.7 })],
                [0.76, H(79, 58, -78, { la: 142, lr: 0.94, lean: 2, glow: 0.1 })]
            ],
            {
                base: 'cast', b: 'slam', heavy: 1, wind: H(78, 42, -92, { la: 200, lr: 0.98, lean: -5, dx: -2, dy: -3, sq: 1.03, glow: 0.9 }),
                loop: 'pump'
            }
        ),
        // bows: draw, hold, loose
        shoot: mv(
            'shoot', 500, 90,
            [
                [0.17, H(83, 44, 0, { draw: 1.05, lean: -5, dx: -4, ...DRAWN })], [0.342, H(85, 44, -5, { lean: 3, dx: 1, ...LOOSED })],
                [0.444, H(85, 44, -5, { lean: 3, dx: 1, ...LOOSED })], [0.62, H(83, 48, 4, { lean: 1, ...EASED })]
            ],
            { wind: H(83, 44, 0, { draw: 1, lean: -4, dx: -3, ...DRAWN }) }
        ),
        snapShot: mv(
            'shoot', 360, 58,
            [
                [0.15, H(82, 48, 6, { draw: 0.85, lean: 3, dx: 2, ...DRAWN })], [0.362, H(84, 47, 0, { lean: 7, dx: 5, ...LOOSED })],
                [0.433, H(84, 47, 0, { lean: 7, dx: 5, ...LOOSED })], [0.5, H(82, 52, 8, { lean: 3, dx: 2, ...EASED })]
            ],
            { base: 'shoot', wind: H(82, 48, 6, { draw: 0.85, lean: 3, dx: 1, ...DRAWN }) }
        ),
        steadyShot: mv(
            'shoot', 660, 110,
            [
                [0.16, H(84, 45, 2, { draw: 1.1, lean: -4, dx: -5, sq: 0.9, dy: 2, ...DRAWN })],
                [0.289, H(85, 45, -2, { lean: -4, dx: -8, sq: 0.91, dy: 2, ...LOOSED })],
                [0.398, H(85, 45, -2, { lean: -4, dx: -8, sq: 0.91, dy: 2, ...LOOSED })],
                [0.55, H(83, 48, -2, { lean: -1, dx: -3, sq: 0.93, dy: 1, ...EASED })]
            ],
            { base: 'shoot', wind: H(84, 45, 2, { draw: 1.1, lean: -4, dx: -5, sq: 0.9, dy: 2, ...DRAWN }) }
        ),
        arcShot: mv(
            'shoot', 520, 100,
            [
                [0.18, H(83, 40, -9, { draw: 1, lean: -11, dx: -5, ...DRAWN })], [0.34, H(84, 38, -14, { lean: -5, dx: -2, ...LOOSED })],
                [0.443, H(84, 38, -14, { lean: -5, dx: -2, ...LOOSED })], [0.62, H(83, 44, -6, { lean: -2, ...EASED })]
            ],
            { base: 'shoot', wind: H(83, 40, -9, { draw: 1, lean: -11, dx: -5, ...DRAWN }) }
        ),
        flareShot: mv(
            'shoot', 540, 95,
            [
                [0.165, H(83, 46, 4, { draw: 1.08, lean: -7, dx: -5, ...DRAWN })], [0.318, H(85, 44, -6, { lean: 6, dx: 3, dy: -1, ...LOOSED })],
                [0.422, H(85, 44, -6, { lean: 6, dx: 3, dy: -1, ...LOOSED })], [0.55, H(83, 47, -4, { lean: 3, ...EASED })]
            ],
            { base: 'shoot', wind: H(83, 46, 4, { draw: 1.08, lean: -7, dx: -5, ...DRAWN }), loop: 'swell' }
        ),
        slyShot: mv(
            'shoot', 500, 90,
            [
                [0.17, H(83, 46, -3, { draw: 1, lean: 7, dx: -6, sq: 0.88, dy: 3, ...DRAWN })],
                [0.332, H(85, 46, -6, { lean: 10, dx: -2, sq: 0.9, dy: 2, ...LOOSED })],
                [0.444, H(85, 46, -6, { lean: 10, dx: -2, sq: 0.9, dy: 2, ...LOOSED })],
                [0.55, H(82, 51, 6, { lean: 8, dx: -4, sq: 0.92, dy: 1, ...EASED })]
            ],
            { base: 'shoot', wind: H(83, 46, -3, { draw: 1, lean: 7, dx: -6, sq: 0.88, dy: 3, ...DRAWN }) }
        ),
        powerShot: mv(
            'shoot', 680, 120,
            [
                [0.17, H(85, 46, 8, { draw: 1.2, lean: -9, dx: -5, sq: 0.95, ...DRAWN })],
                [0.288, H(85, 45, 4, { lean: -12, dx: -13, dy: -1, ...LOOSED })], [0.398, H(85, 45, 4, { lean: -12, dx: -13, dy: -1, ...LOOSED })],
                [0.5, H(83, 47, -4, { lean: -5, dx: -7, ...EASED })]
            ],
            { base: 'shoot', heavy: 1, wind: H(85, 46, 8, { draw: 1.2, lean: -9, dx: -5, sq: 0.95, ...DRAWN }), loop: 'tremble' }
        ),
        lowShot: mv(
            'shoot', 520, 95,
            [
                [0.17, H(82, 51, 10, { draw: 1, lean: 3, dx: -4, ...DRAWN })], [0.33, H(84, 50, 6, { lean: 7, dx: 1, ...LOOSED })],
                [0.443, H(84, 50, 6, { lean: 7, dx: 1, ...LOOSED })], [0.55, H(81, 53, 12, { lean: 4, ...EASED })]
            ],
            { base: 'shoot', wind: H(82, 51, 10, { draw: 1, lean: 3, dx: -4, ...DRAWN }) }
        ),
        shootUp: mv(
            'shoot', 600, 120,
            [
                [0.19, H(82, 37, -25, { draw: 0.94, lean: -14, dx: -4, dy: 1, sq: 1.02, ...DRAWN })],
                [0.323, H(82, 36, -31, { lean: -11, dx: -2, ...LOOSED })], [0.44, H(82, 36, -31, { lean: -11, dx: -2, ...LOOSED })],
                [0.66, H(82, 43, -14, { lean: -4, ...EASED })]
            ],
            { wind: H(82, 37, -25, { draw: 0.94, lean: -14, dx: -4, dy: 1, sq: 1.02, ...DRAWN }) }
        ),
        // the other ranged weapons kick instead of drawing
        bolt: mv('shoot', 460, 62, [[0.08, H(80, 52, 0, { lean: 2, dx: 1 })], [0.2, H(74, 47, -17, { lean: -8, dx: -8 })], [0.46, H(80, 53, 5, { lean: 1, dx: 0 })], [0.7, H(79, 53, 2, {})]], { base: 'bolt', wind: H(80, 52, 0, { lean: 3, dx: 2 }) }),
        pop: mv(
            'shoot', 480, 84,
            [
                [0.165, H(83, 54, -52, { lean: -7, dx: -5, draw: 1.05, ...DRAWN })], [0.334, H(86, 52, -40, { lean: 7, dx: 3, ...LOOSED })],
                [0.425, H(86, 52, -42, { lean: 6, dx: 2, ...LOOSED })], [0.62, H(82, 55, -54, { lean: 2, ...EASED })]
            ],
            { base: 'pop', wind: H(82, 54, -52, { lean: -6, dx: -4, draw: 1, ...DRAWN }) }
        ),
        blastOff: mv('cast', 520, 110, [[0.1, H(82, 53, -4, { lean: 4, dx: 2, glow: 1 })], [0.22, H(75, 47, -20, { lean: -10, dx: -10, glow: 1 })], [0.55, H(81, 55, -26, { lean: 1, dx: -1, glow: 0.3 })]], { base: 'blastOff', wind: H(81, 54, -8, { lean: 3, dx: 2, glow: 1 }), loop: 'swell' }),
        // spells
        cast: mv(
            'cast', 520, 148,
            [
                [0.1, { ra: -40, rr: 0.9, wd: -100, la: 112, lr: 0.88, lean: -9, dx: -6, glow: 1 }],
                [0.28, { ra: -2, rr: 1.15, wd: -18, la: 172, lr: 1.02, lean: 12, dx: 9, glow: 1 }],
                [0.46, { ra: -1, rr: 1.12, wd: -20, la: 168, lr: 1, lean: 10, dx: 7, glow: 0.7 }],
                [0.7, { ra: 12, rr: 1.04, wd: -34, la: 156, lr: 0.97, lean: 5, dx: 4, glow: 0.2 }]
            ],
            { wind: { ra: -34, rr: 0.92, wd: -94, la: 122, lr: 0.9, lean: -7, dx: -4, dy: -1, glow: 1 } }
        ),
        // a backhand sweep of the staff that ends in a flick of the wrist, the whole body turning into it
        leafCast: mv('cast', 640, 172, [
            [0.1, H(76, 43, -97, { la: 132, lr: 0.95, lean: -8, dx: -7, glow: 1 })],
            [0.27, H(86, 51, -14, { la: 146, lr: 0.95, lean: 9, dx: 6, glow: 1 })],
            [0.4, H(82, 57, 14, { la: 148, lr: 0.95, lean: 8, dx: 6, dy: 1, glow: 0.4 })],
            [0.68, H(79, 57, -36, { la: 138, lr: 0.95, lean: 3, dx: 2, glow: 0.1 })]
        ],
            { base: 'cast', wind: H(77, 47, -88, { la: 130, lr: 0.92, lean: -5, dx: -5, glow: 0.8 }), loop: 'sway', trail: true }),
        castUp: mv('cast', 640, 155, [
            [0.12, { ra: 24, rr: 0.8, wd: -80, la: 150, lean: -3, sq: 0.95, glow: 1 }],
            [0.3, { ra: -62, rr: 0.86, wd: -84, la: 246, lr: 1.05, dy: -3, sq: 1.04, glow: 1 }],
            [0.6, { ra: -50, rr: 0.84, wd: -78, la: 234, lr: 1, dy: -2, sq: 1.02, glow: 0.6 }]
        ], { b: 'summon' }),
        // held up in front with a weight of water on it: a short draw back over the shoulder, then one throw, at full stretch when it lets go
        fling: mv('cast', 640, 205, [
            [0.17, { ra: -46, rr: 0.8, wd: -104, la: 172, lr: 0.9, lean: -11, dx: -8, sq: 0.98, glow: 1 }],
            [0.32, { ra: -10, rr: 1.18, wd: -30, la: 158, lr: 1, lean: 13, dx: 10, dy: -1, glow: 1 }],
            [0.48, { ra: 12, rr: 1.14, wd: -4, la: 160, lr: 1, lean: 11, dx: 9, glow: 0.4 }],
            [0.72, { ra: 22, rr: 1, wd: -36, la: 146, lr: 0.95, lean: 4, dx: 4, glow: 0.1 }]
        ],
            { base: 'cast', wind: { ra: -16, rr: 1.02, wd: -63, la: 150, lr: 0.92, lean: -3, dx: -3, glow: 1 }, loop: 'rock' }),
        hurl: mv('cast', 600, 165, [[0.11, { ra: -112, rr: 0.95, wd: -14, la: 8, lr: 1.08, lean: -14, dx: -11, glow: 1 }], [0.28, { ra: -4, rr: 1.2, wd: -4, la: 150, lr: 0.9, lean: 15, dx: 11, glow: 1 }], [0.55, { ra: 28, rr: 1.05, wd: 22, la: 150, lr: 0.95, lean: 11, dx: 8, glow: 0.2 }]],
            { base: 'cast', wind: { ra: -104, rr: 0.9, wd: -12, la: 8, lr: 1.05, lean: -10, dx: -8, glow: 1 }, loop: 'aim' }),
        sweepCast: mv('cast', 720, 190, [[0.1, { ra: 122, rr: 0.95, wd: 158, la: 206, lr: 1.05, lean: -11, dx: -9, glow: 1 }], [0.34, { ra: 0, rr: 1.15, wd: -24, la: 40, lr: 1.05, lean: 9, dx: 7, glow: 1 }], [0.62, { ra: -34, rr: 1.05, wd: -60, la: 8, lr: 1, lean: 3, dx: 4, glow: 0.4 }]],
            { base: 'castUp', b: 'swipe', wind: { ra: 116, rr: 0.92, wd: 146, la: 200, lr: 1.02, lean: -8, dx: -7, glow: 1 }, loop: 'sway' }),
        raise: mv('cast', 820, 200, [[0.12, { ra: 66, rr: 0.88, wd: -56, la: 92, lr: 0.85, sq: 0.9, dy: 3, glow: 1 }], [0.36, { ra: -40, rr: 1.02, wd: -86, la: 220, lr: 1.02, sq: 1.05, dy: -5, glow: 1 }], [0.66, { ra: -58, rr: 1.05, wd: -88, la: 238, lr: 1.05, sq: 1.06, dy: -6, glow: 0.7 }]],
            { base: 'castUp', b: 'summon', wind: { ra: 56, rr: 0.84, wd: -62, la: 100, lr: 0.8, sq: 0.95, dy: 2, glow: 1 }, loop: 'pump' }),
        // the staff stands beside them; it is lifted a little and its foot comes down on the ground with their whole weight
        uproot: mv('cast', 860, 215, [
            [0.12, { ra: 4, rr: 1.06, wd: -84, la: 6, lr: 0.86, lean: -3, dx: -2, dy: -6, sq: 1.07, glow: 1, plant: 11 }],
            [0.25, { ra: 30, rr: 1.08, wd: -90, la: 92, lr: 0.9, lean: 9, dx: 4, dy: 4, sq: 0.84, glow: 1, plant: 0 }],
            [0.42, { ra: 30, rr: 1.07, wd: -90, la: 102, lr: 0.9, lean: 8, dx: 4, dy: 3, sq: 0.88, glow: 0.6, plant: 0 }],
            [0.68, { ra: 26, rr: 1.03, wd: -86, la: 128, lr: 0.92, lean: 2, dx: 1, sq: 0.98, glow: 0.2, plant: 0 }]
        ],
            { base: 'cast', b: 'slam', wind: { ra: 20, rr: 1.08, wd: -84, la: 10, lr: 0.82, lean: 1, glow: 1, plant: 0 }, loop: 'breathe' }),
        scatter: mv('cast', 760, 170, [
            [0.1, { ra: -62, rr: 0.62, wd: -108, la: 40, lr: 0.62, lean: -6, dx: -4, glow: 1 }],
            [0.24, { ra: -16, rr: 1.12, wd: -44, la: -8, lr: 1.1, lean: 10, dx: 5, glow: 1 }],
            [0.42, { ra: 34, rr: 1.05, wd: 0, la: 48, lr: 1, lean: 7, dx: 6, glow: 0.8 }],
            [0.6, { ra: -22, rr: 1.1, wd: -52, la: -12, lr: 1.05, lean: 9, dx: 5, glow: 0.6 }],
            [0.76, { ra: 20, rr: 0.95, wd: -30, la: 60, lr: 0.9, lean: 4, dx: 3, glow: 0.3 }]
        ],
            { base: 'castUp', wind: { ra: -30, rr: 0.7, wd: -78, la: 44, lr: 0.62, lean: -4, dx: -3, glow: 1 }, loop: 'sway' }),
        weave: mv('cast', 780, 190, [
            [0.16, { ra: -76, rr: 1.05, wd: -96, la: 256, lr: 1.05, lean: -5, dy: -4, sq: 1.04, glow: 1 }],
            [0.34, { ra: 18, rr: 1.1, wd: -50, la: 162, lr: 1.1, lean: 6, glow: 1 }],
            [0.52, { ra: 78, rr: 0.8, wd: -42, la: 80, lr: 0.72, lean: 6, sq: 0.95, dy: 1, glow: 0.9 }],
            [0.74, { ra: 30, rr: 0.85, wd: -80, la: 150, lr: 0.85, glow: 0.4 }]
        ],
            { base: 'castUp', b: 'summon', wind: { ra: 10, rr: 0.95, wd: -62, la: 180, lr: 0.85, dy: -1, glow: 1 }, loop: 'orbit' }),
        drain: mv('cast', 760, 70, [[0.1, { ra: -6, rr: 1.18, wd: -20, la: 6, lr: 1.1, lean: 11, dx: 7, glow: 1 }], [0.34, { ra: 18, rr: 0.9, wd: -52, la: 60, lr: 0.75, lean: -4, dx: -2, glow: 1 }], [0.7, { ra: 40, rr: 0.66, wd: -72, la: 112, lr: 0.6, lean: -8, dx: -5, sq: 1.03, glow: 0.8 }]],
            { base: 'drain', wind: { ra: -6, rr: 1.12, wd: -24, la: 6, lr: 1.05, lean: 8, dx: 5, glow: 1 }, loop: 'tremble' }),
        lob: mv('cast', 640, 175, [
            [0.11, { ra: -92, rr: 1.02, wd: -142, la: 26, lr: 0.95, lean: -14, dx: -10, dy: -1, glow: 1 }],
            [0.29, { ra: 2, rr: 1.2, wd: 18, la: 146, lr: 0.95, lean: 15, dx: 11, dy: 1, sq: 0.96, glow: 1 }],
            [0.56, { ra: 40, rr: 1.05, wd: 52, la: 146, lr: 0.95, lean: 11, dx: 8, glow: 0.2 }]
        ],
            { base: 'cast', wind: { ra: -84, rr: 0.95, wd: -128, la: 30, lr: 0.9, lean: -10, dx: -8, glow: 1 }, loop: 'swell' }),
        clap: mv('cast', 680, 196, [
            [0.11, { ra: -34, rr: 1.15, wd: -78, la: 178, lr: 1.12, lean: -9, dx: -6, sq: 1.03, glow: 1 }],
            [0.29, { ra: 6, rr: 1.12, wd: -10, la: 24, lr: 1.06, lean: 14, dx: 9, sq: 0.94, glow: 1 }],
            [0.44, { ra: -14, rr: 1.16, wd: -34, la: 30, lr: 1.05, lean: 10, dx: 8, glow: 0.7 }],
            [0.66, { ra: 0, rr: 1.02, wd: -40, la: 60, lr: 0.9, lean: 6, dx: 4, glow: 0.3 }]
        ],
            { base: 'castUp', b: 'summon', heavy: 1, wind: { ra: -22, rr: 1.08, wd: -72, la: 184, lr: 1.08, lean: -6, dx: -4, glow: 1 }, loop: 'swell' }),
        callDown: mv('cast', 860, 250, [
            [0.14, { ra: -84, rr: 1.12, wd: -92, la: 264, lr: 1.12, dy: -7, sq: 1.08, glow: 1 }],
            [0.36, { ra: 48, rr: 1.08, wd: 22, la: 122, lr: 1.02, lean: 13, dx: 5, dy: 3, sq: 0.88, glow: 1 }],
            [0.66, { ra: 44, rr: 1, wd: 12, la: 124, lr: 0.98, lean: 10, dx: 4, dy: 1, sq: 0.94, glow: 0.4 }]
        ],
            { base: 'castUp', b: 'summon', heavy: 1, wind: { ra: -76, rr: 1.05, wd: -90, la: 256, lr: 1.05, dy: -4, sq: 1.04, glow: 1 }, loop: 'tremble' }),
        flick: mv('cast', 660, 178, [
            [0.14, { ra: -40, rr: 0.84, wd: -96, la: 118, lr: 0.74, lean: -7, dx: -4, dy: -2, glow: 1 }],
            [0.27, { ra: 62, rr: 1.12, wd: 40, la: 150, lr: 0.9, lean: 13, dx: 6, sq: 0.93, dy: 2, glow: 1 }],
            [0.5, { ra: 40, rr: 0.95, wd: -30, la: 150, lr: 0.95, lean: -8, dx: -10, glow: 0.3 }],
            [0.74, { ra: 40, rr: 0.95, wd: -60, la: 144, lean: -4, dx: -6 }]
        ],
            { base: 'castUp', wind: { ra: 44, rr: 0.72, wd: -78, la: 96, lr: 0.66, lean: 4, sq: 0.94, dy: 2, glow: 1 }, loop: 'rub' }),
        // help for the party
        pray: mv('pray', 640, 100, [[0.2, { ra: -66, rr: 1.05, la: 246, lr: 1.05, dy: -5, sq: 1.04, glow: 1 }], [0.65, { ra: -50, rr: 1, la: 230, lr: 1, dy: -3, glow: 0.7 }]], { wind: READY.pray }),
        offer: mv('pray', 600, 95, [[0.14, { ra: 60, rr: 0.8, la: 92, lr: 0.62, sq: 0.95, dy: 1, glow: 1, free: 1 }], [0.34, { ra: 34, rr: 0.9, la: 246, lr: 0.95, sq: 1.04, dy: -3, glow: 1, free: 1 }], [0.68, { ra: 36, rr: 0.92, la: 236, lr: 0.9, dy: -2, glow: 0.6, free: 1 }]],
            { base: 'pray', wind: { ra: 50, rr: 0.8, la: 96, lr: 0.6, sq: 0.97, glow: 1, free: 1 } }),
        // underarm, out to the party
        toss: mv('pray', 440, 90, [
            [0.14, { ra: 66, rr: 0.8, la: 86, lr: 0.6, lean: 4, dx: 2, sq: 0.97, glow: 1, free: 1 }],
            [0.34, { ra: 40, rr: 0.9, la: 206, lr: 1.06, lean: -8, dx: -4, dy: -2, glow: 1, free: 1 }],
            [0.62, { ra: 40, la: 194, lr: 0.95, lean: -4, dx: -2, glow: 0.4, free: 1 }]
        ],
            { base: 'pray', wind: { ra: 62, rr: 0.8, la: 88, lr: 0.6, lean: 3, glow: 1, free: 1 } }),
        bless: mv('pray', 900, 170, [[0.14, { ra: 88, rr: 0.7, wd: -86, la: 92, lr: 0.7, sq: 0.92, dy: 2, glow: 1 }], [0.36, { ra: -18, rr: 1.12, wd: -84, la: 198, lr: 1.12, sq: 1.06, dy: -6, glow: 1 }], [0.72, { ra: -30, rr: 1.1, wd: -84, la: 210, lr: 1.1, sq: 1.04, dy: -5, glow: 0.8 }]],
            { base: 'pray', wind: { ra: 84, rr: 0.7, wd: -86, la: 96, lr: 0.7, sq: 0.95, dy: 1, glow: 1 } }),
        summon: mv('pray', 1080, 260, [
            [0.14, { ra: 78, rr: 0.95, wd: -80, la: 102, lr: 0.95, lean: 10, sq: 0.84, dy: 4, glow: 1 }],
            [0.44, { ra: -78, rr: 1.12, wd: -90, la: 258, lr: 1.12, lean: -4, sq: 1.09, dy: -8, glow: 1 }],
            [0.78, { ra: -70, rr: 1.08, wd: -90, la: 250, lr: 1.08, lean: -2, sq: 1.05, dy: -5, glow: 0.9 }]
        ],
            { base: 'pray', b: 'summon', lit: true, wind: { ra: 76, rr: 0.9, wd: -80, la: 104, lr: 0.9, lean: 9, sq: 0.88, dy: 3, glow: 1 }, loop: 'pump' }),
        guard: mv(
            'pray', 700, 110,
            [
                [0.18, { ra: 128, rr: 0.7, wd: -96, la: 52, lr: 0.7, sq: 0.93, dy: 1, glow: 1 }],
                [0.4, { ra: -6, rr: 1.02, wd: -88, la: 186, lr: 1.02, sq: 1.05, dy: -3, glow: 1 }],
                [0.72, { ra: 0, rr: 0.95, wd: -88, la: 180, lr: 0.95, sq: 1.02, dy: -1, glow: 0.6 }]
            ],
            { base: 'pray', wind: { ra: 122, rr: 0.7, wd: -92, la: 58, lr: 0.7, sq: 0.96, glow: 1 } }
        ),
        roar: mv(
            'pray', 720, 130,
            [
                [0.2, { ra: 96, rr: 0.7, wd: -70, la: 84, lr: 0.7, lean: 9, sq: 0.86, dy: 3, glow: 1 }],
                [0.4, { ra: -44, rr: 1.02, wd: -54, la: 224, lr: 1.02, lean: -11, sq: 1.09, dy: -5, glow: 1 }],
                [0.74, { ra: -38, rr: 0.98, wd: -50, la: 218, lr: 0.98, lean: -8, sq: 1.05, dy: -3, glow: 0.7 }]
            ],
            { base: 'pray', b: 'roar', quiver: 2, wind: { ra: 92, rr: 0.7, wd: -70, la: 88, lr: 0.7, lean: 7, sq: 0.9, dy: 2, glow: 1 } }
        ),
        bloom: mv(
            'pray', 820, 150,
            [
                [0.18, { ra: 100, rr: 0.55, wd: -88, la: 80, lr: 0.55, sq: 0.82, dy: 5, glow: 1 }],
                [0.48, { ra: -34, rr: 1.12, wd: -88, la: 214, lr: 1.12, sq: 1.1, dy: -7, glow: 1 }],
                [0.76, { ra: -24, rr: 1.05, wd: -86, la: 204, lr: 1.05, sq: 1.04, dy: -4, glow: 0.7 }]
            ],
            { base: 'pray', wind: { ra: 98, rr: 0.55, wd: -88, la: 82, lr: 0.55, sq: 0.88, dy: 3, glow: 1 } }
        ),
        ignite: mv(
            'pray', 700, 120,
            [
                [0.16, { ra: 60, rr: 0.8, wd: -40, la: 130, lr: 0.8, sq: 0.93, dy: 1, glow: 1 }],
                [0.36, { ra: -80, rr: 1.15, wd: -90, la: 130, lr: 0.75, sq: 1.07, dy: -5, glow: 1 }],
                [0.74, { ra: -78, rr: 1.12, wd: -90, la: 130, lr: 0.75, sq: 1.04, dy: -4, glow: 1 }]
            ],
            { base: 'pray', wind: { ra: 54, rr: 0.8, wd: -44, la: 130, lr: 0.8, sq: 0.95, glow: 1 } }
        ),
        salute: mv(
            'pray', 700, 130,
            [
                [0.18, { ra: -66, rr: 0.55, wd: -90, la: 120, lr: 0.7, sq: 1.02, glow: 1 }],
                [0.36, { ra: -62, rr: 0.6, wd: -90, la: 120, lr: 0.7, dy: -2, glow: 1 }],
                [0.52, { ra: -6, rr: 1.15, wd: -10, la: 160, lr: 0.95, lean: 7, dx: 4, glow: 1 }],
                [0.76, { ra: -4, rr: 1.08, wd: -10, la: 156, lean: 4, dx: 3, glow: 0.6 }]
            ],
            { base: 'pray', wind: { ra: -62, rr: 0.55, wd: -88, la: 120, lr: 0.7, glow: 1 } }
        ),
        whirl: mv(
            'pray', 800, 120,
            [
                [0.16, { ra: 70, rr: 0.8, wd: -70, la: 112, lr: 0.8, lean: -4, sq: 0.95, dy: 1, glow: 1 }],
                [0.34, { ra: -40, rr: 1.04, wd: -80, la: 132, lr: 0.95, lean: 8, dx: 3, dy: -3, glow: 1 }],
                [0.52, { ra: 46, rr: 0.95, wd: -52, la: 222, lr: 1.04, lean: -8, dx: -3, dy: -3, glow: 1 }],
                [0.74, { ra: -38, rr: 1.05, wd: -84, la: 218, lr: 1.05, sq: 1.05, dy: -5, glow: 0.8 }]
            ],
            { base: 'pray', spin: [0.06, 0.66, 2], wind: { ra: 104, rr: 0.7, wd: -80, la: 76, lr: 0.7, sq: 0.95, glow: 1 } }
        ),
        orbitPray: mv(
            'pray', 760, 130,
            [
                [0.18, { ra: -80, rr: 1.05, wd: -94, la: 260, lr: 1.05, dy: -4, sq: 1.04, glow: 1 }],
                [0.44, { ra: 4, rr: 1.08, wd: -80, la: 176, lr: 1.08, glow: 1 }],
                [0.68, { ra: 92, rr: 0.7, wd: -88, la: 88, lr: 0.7, sq: 0.96, glow: 0.8 }]
            ],
            { base: 'pray', wind: { ra: -20, rr: 0.8, wd: -88, la: 200, lr: 0.8, glow: 1 }, loop: 'orbit' }
        ),
        // help for yourself
        flex: mv('flex', 580, 90, [[0.12, { ra: 20, rr: 0.7, la: 160, lr: 0.7, sq: 0.92, dy: 1 }], [0.32, { ra: -44, rr: 0.92, la: 224, lr: 0.92, sq: 1.07, dy: -4, glow: 0.8 }], [0.65, { ra: -36, rr: 0.8, la: 216, lr: 0.8, sq: 1.02, dy: -2, glow: 0.4 }]], { wind: READY.flex }),
        rage: mv('flex', 760, 120, [
            [0.14, { ra: 60, rr: 0.72, wd: -80, la: 104, lr: 0.76, lean: 11, sq: 0.84, dy: 3 }],
            [0.34, { ra: -58, rr: 1.02, wd: -58, la: 238, lr: 1.02, lean: -13, sq: 1.11, dy: -6, glow: 1 }],
            [0.74, { ra: -46, rr: 0.98, wd: -52, la: 230, lr: 0.98, lean: -10, sq: 1.07, dy: -4, glow: 0.8 }]
        ], { base: 'flex', b: 'roar', quiver: 3 }),
        flourish: mv('flex', 620, 110, [[0.2, { ra: 0, rr: 1.06, wd: -60, la: 150, lr: 0.8, dy: -2, lean: 3, glow: 0.7 }], [0.62, { ra: 4, rr: 1.04, wd: -60, la: 150, lr: 0.8, dy: -2, lean: 3, glow: 0.7 }]], { base: 'flex', twirl: [0.1, 0.78, 2] }),
        // raised, then pointed and held there, while the sights close in on it
        focus: mv('flex', 900, 130, [
            [0.2, { ra: -72, rr: 0.5, wd: -90, la: 112, lr: 0.62, sq: 1.02, glow: 0.4 }],
            [0.38, { ra: -72, rr: 0.5, wd: -90, la: 112, lr: 0.62, sq: 1.03, dy: -1, glow: 1 }],
            [0.56, { ra: -10, rr: 1.05, wd: -20, la: 130, lr: 0.8, lean: 5, glow: 0.8 }],
            [0.8, { ra: -8, rr: 1.08, wd: -16, la: 132, lr: 0.82, lean: 6, glow: 0.6 }]
        ], { base: 'flex' }),
        stomp: mv('flex', 640, 230, [
            [0.22, { ra: -10, rr: 0.95, wd: -84, la: 190, lr: 0.95, dy: -9, sq: 1.07 }],
            [0.4, { ra: 54, rr: 0.86, wd: -76, la: 126, lr: 0.86, dy: 4, sq: 0.82, glow: 1 }],
            [0.68, { ra: 48, rr: 0.84, wd: -78, la: 132, lr: 0.84, dy: 2, sq: 0.94, glow: 0.6 }]
        ], { base: 'flex', b: 'slam', heavy: 1 }),
        crossArms: mv('flex', 720, 130, [
            [0.24, { ra: 134, rr: 0.8, wd: -104, la: 46, lr: 0.8, lean: 6, sq: 0.93, dy: 2, glow: 0.6 }],
            [0.46, { ra: 134, rr: 0.8, wd: -104, la: 46, lr: 0.8, lean: 6, sq: 0.92, dy: 2, glow: 1 }],
            [0.66, { ra: -12, rr: 1.1, wd: -70, la: 192, lr: 1.1, lean: -6, sq: 1.06, dy: -4, glow: 1 }]
        ], { base: 'flex' }),
        spinWeave: mv('flex', 760, 120, [[0.2, { ra: -50, rr: 0.95, wd: -70, la: 230, lr: 0.95, dy: -3, glow: 1 }], [0.62, { ra: -40, rr: 0.95, wd: -70, la: 220, lr: 0.95, dy: -4, glow: 1 }]], { base: 'flex', spin: [0.08, 0.72, 2], twirl: [0.1, 0.8, 1], loop: 'orbit' }),
        hunch: mv('flex', 700, 150, [
            [0.3, { ra: 60, rr: 0.7, wd: -88, la: 106, lr: 0.74, lean: 11, sq: 0.8, dy: 5, glow: 0.5 }],
            [0.46, { ra: -14, rr: 1.12, wd: -70, la: 194, lr: 1.12, lean: -5, sq: 1.1, dy: -4, glow: 1 }],
            [0.72, { ra: 10, rr: 0.95, wd: -74, la: 170, lr: 0.95, sq: 1.02, glow: 0.5 }]
        ], { base: 'flex', quiver: 1 }),
        sidestep: mv('flex', 660, 90, [[0.18, { dx: -18, lean: -14, ra: 20, la: 160 }], [0.4, { dx: 14, lean: 13, ra: 60, la: 120, dy: -2 }], [0.6, { dx: -9, lean: -8, ra: 30, la: 150 }], [0.8, { dx: 3, lean: 3 }]], { base: 'flex', ghost: 1 }),
        parry: mv('flex', 660, 110, [
            [0.22, { ra: 60, rr: 0.72, wd: -58, la: 22, lr: 0.95, lean: -9, dx: -7, sq: 0.95, glow: 0.6 }],
            [0.5, { ra: 60, rr: 0.74, wd: -56, la: 22, lr: 0.95, lean: -9, dx: -7, sq: 0.95, glow: 1 }],
            [0.68, { ra: -4, rr: 1.15, wd: -8, la: 140, lean: 9, dx: 5, glow: 0.7 }]
        ], { base: 'flex' }),
        twitch: mv('flex', 900, 110, [
            [0.1, { ra: -30, rr: 0.8, wd: -100, la: 130, lr: 0.7, lean: 13, dx: 4 }],
            [0.22, { ra: 50, rr: 0.8, wd: -34, la: 222, lr: 1, lean: -12, dx: -6, sq: 0.95 }],
            [0.34, { ra: -80, rr: 1, wd: -130, la: 150, lr: 0.6, lean: 10, dx: 5, sq: 1.05 }],
            [0.48, { ra: 20, rr: 0.8, wd: -60, la: 220, lr: 1.02, lean: -9, dx: -3 }],
            [0.64, { ra: -50, rr: 1.04, wd: -56, la: 218, lr: 1.05, lean: -7, sq: 1.1, dy: -6, glow: 1 }],
            [0.82, { ra: -48, rr: 1, wd: -52, la: 230, lr: 1, lean: -4, sq: 1.05, dy: -3, glow: 0.8 }]
        ], { base: 'flex', b: 'roar', quiver: 3 }),
        titan: mv('flex', 820, 130, [
            [0.16, { ra: 70, rr: 0.7, wd: -80, la: 110, lr: 0.7, sq: 0.86, dy: 3 }],
            [0.38, { ra: -32, rr: 0.72, wd: -92, la: 212, lr: 0.72, sq: 1.04, dy: -4, glow: 1 }],
            [0.78, { ra: -28, rr: 0.7, wd: -92, la: 208, lr: 0.7, sq: 1.03, dy: -4, glow: 1 }]
        ], { base: 'flex', b: 'roar' }),
        // attention
        shout: mv('shout', 600, 90, [[0.12, { ra: 60, rr: 0.8, la: 120, lr: 0.8, lean: -8, sq: 0.96 }], [0.3, { ra: -20, rr: 1.05, la: 200, lr: 1.05, lean: 10, dx: 5, sq: 1.05 }], [0.65, { ra: -14, rr: 1, la: 194, lean: 7, dx: 4 }]], { b: 'roar' }),
        // arms open: come on then
        beckon: mv('shout', 880, 150, [
            [0.14, { ra: 22, rr: 0.95, la: 192, lr: 1.02, lean: -3, free: 1 }],
            [0.28, { ra: 18, rr: 0.95, la: 228, lr: 0.66, lean: -6, dx: -1, free: 1 }],
            [0.42, { ra: 22, rr: 0.95, la: 194, lr: 1.02, lean: -3, free: 1 }],
            [0.56, { ra: 18, rr: 0.95, la: 228, lr: 0.66, lean: -6, dx: -1, free: 1 }],
            [0.72, { ra: 10, rr: 1, la: 196, lr: 1.02, lean: 4, dx: 3, free: 1 }]
        ], { base: 'shout', b: 'roar' }),
        warcry: mv('shout', 760, 120, [
            [0.12, { ra: 70, rr: 0.8, wd: -60, la: 110, lr: 0.8, lean: 7, sq: 0.9, dy: 2 }],
            [0.28, { ra: -82, rr: 1.12, wd: -92, la: 200, lr: 1.05, lean: -8, sq: 1.08, dy: -6 }],
            [0.42, { ra: -40, rr: 0.95, wd: -88, la: 190, lr: 0.95, lean: 2, dy: 0 }],
            [0.56, { ra: -84, rr: 1.14, wd: -92, la: 206, lr: 1.08, lean: 8, dx: 5, sq: 1.06, dy: -5 }],
            [0.76, { ra: -76, rr: 1.05, wd: -90, la: 200, lean: 6, dx: 4, dy: -3 }]
        ], { base: 'shout', b: 'roar', quiver: 1.5 }),
    };
    for (const k of Object.keys(MOVES)) MOVES[k].id = k;
    const POINTED = /^(thrust|stab|overStab|leapStab|drive|jab|flurry|twinJab|twirlStab|spinJab|ram)$/;
    /** How long the point or the head of a weapon is in the body before the arm is out all the way, in ms. The hit shows by that much sooner */
    const EARLY = { stab: 42, overStab: 26, twirlStab: 42, thrust: 48, spinCut: 48, smash: 42, lash: 42, bash: 42, shieldSlam: 72 };
    /** The same blows with both hands on the shaft: they start beside the chin and never go where only one hand could follow */
    const UP2 = H(70, 48, -66, { lean: -8, dx: -8 }), TWO = { // the blade beside the head, on the enemy's side
        slash: { wind: UP2, k: [[0.1, H(69, 46, -84, { lean: -13, dx: -10, sq: 1.02 })], [0.3, H(81, 53, 12, { lean: 12, dx: 7, dy: 1 })], [0.43, H(72, 63, 76, { lean: 10, dx: 5 })], [0.62, H(71, 63, 84, { lean: 6, dx: 3 })]] },
        reap: { wind: UP2, k: [[0.09, H(69, 46, -86, { lean: -15, dx: -12, sq: 1.03 })], [0.28, H(81, 53, 14, { lean: 15, dx: 8, dy: 1, sq: 0.95 })], [0.42, H(72, 63, 84, { lean: 13, dx: 7 })], [0.64, H(71, 63, 90, { lean: 8, dx: 4 })]] },
        rake: { wind: UP2, k: [[0.08, H(69, 46, -84, { lean: -8, dx: -7 })], [0.23, H(80, 54, 20, { lean: 10, dx: 5 })], [0.34, H(73, 61, 62, { lean: 8, dx: 4 })], [0.5, H(80, 50, -22, { lean: 9, dx: 7, dy: -1 })], [0.64, H(71, 46, -76, { lean: 3, dx: 3 })]] },
        sweep: { wind: H(70, 63, 82, { lean: -6, dx: -9, sq: 0.94, dy: 1 }), k: [[0.1, H(69, 63, 92, { lean: -8, dx: -11, sq: 0.92, dy: 2 })], [0.27, H(82, 54, 4, { lean: 11, dx: 8 })], [0.42, H(76, 47, -58, { lean: 7, dx: 8 })], [0.66, H(72, 47, -80, { lean: 2, dx: 4 })]] },
        lowCut: { wind: H(70, 63, 78, { lean: 8, dx: -8, sq: 0.95 }), k: [[0.1, H(69, 64, 90, { lean: 9, dx: -10, sq: 0.93, dy: 1 })], [0.29, H(82, 54, 2, { lean: 8, dx: 6 })], [0.44, H(72, 45, -78, { lean: -5, dx: 4, dy: -3, sq: 1.04 })], [0.66, H(71, 46, -84, { lean: -4, dx: 2 })]] },
        riser: { wind: H(70, 63, 80, { lean: 8, dx: -8, sq: 0.93, dy: 1 }), k: [
            [0.1, H(69, 64, 94, { lean: 9, dx: -10, sq: 0.88, dy: 3 })], [0.29, H(82, 52, -8, { lean: 6, dx: 9, dy: -6, sq: 1.05 })],
            [0.42, H(71, 44.5, -96, { lean: -8, dx: 9, dy: -11, sq: 1.1 })], [0.66, H(71, 47, -80, { lean: -3, dx: 3 })]
        ] },
        doubleCut: { wind: UP2, k: [[0.08, H(69, 46, -84, { lean: -13, dx: -10 })], [0.22, H(81, 54, 16, { lean: 12, dx: 6 })], [0.35, H(71, 63, 86, { lean: 11, dx: 6 })], [0.52, H(82, 52, -6, { lean: 9, dx: 10 })], [0.66, H(71, 45, -84, { lean: -5, dx: 6, dy: -2 })]] },
        spinCut: { wind: H(73, 61, 26, { lean: -6, dx: -8, sq: 0.92, dy: 1 }), k: [
            [0.11, H(74, 62, 20, { lean: -7, dx: -9, sq: 0.88, dy: 3 })], [0.22, H(80, 58, 4, { dy: -5, sq: 1.02 })],
            [0.345, H(82, 53, 0, { lean: 5, dx: 7, sq: 0.97 })], [0.5, H(79, 55, 24, { lean: 8, dx: 7, sq: 0.95, dy: 1 })],
            [0.74, H(74, 55, -20, { lean: 2, dx: 2 })]
        ] },
        leapCut: { wind: H(70, 48, -70, { lean: -4, dx: -9, sq: 0.92 }), k: [
            [0.1, H(68, 53, -64, { lean: 4, dx: -9, sq: 0.84, dy: 4 })], [0.25, H(69, 45, -88, { lean: -10, dy: -20, sq: 1.1 })],
            [0.372, H(80, 56, 8, { lean: 17, dx: 9, dy: 3, sq: 0.84 })], [0.45, H(74, 62, 52, { lean: 17, dx: 9, dy: 3, sq: 0.84 })],
            [0.62, H(73, 62, 58, { lean: 13, dx: 8, dy: 2, sq: 0.9 })]
        ] },
        flipCut: { wind: H(70, 48, -70, { lean: -4, dx: -9, sq: 0.92 }), k: [
            [0.09, H(68, 53, -64, { lean: 6, dx: -9, sq: 0.82, dy: 5 })], [0.24, H(69, 46, -88, { lean: 2, dy: -22, sq: 1.02 })],
            [0.378, H(80, 56, 8, { lean: 17, dx: 10, dy: 3, sq: 0.82 })], [0.45, H(74, 62, 52, { lean: 17, dx: 10, dy: 3, sq: 0.82 })],
            [0.62, H(73, 62, 58, { lean: 13, dx: 8, dy: 2, sq: 0.9 })]
        ] },
    }; TWO.backhand = TWO.lowSweep = TWO.sweep;
    /** Plain attacks go through these in turn, so a long fight never looks like one blow on repeat; a critical hit gets the big one */
    const COMBO = {
        sword: ['slash', 'riser', 'thrust', 'spinCut'], slasher: ['reap', 'riser', 'spinCut'], spear: ['stab', 'overStab', 'twirlStab'], sai: ['twinJab', 'crossCut', 'spinJab'], mace: ['smash', 'uppercut', 'backhand'], flail: ['lash', 'uppercut', 'backhand'],
        bulwark: ['bash', 'bash', 'shieldSlam'], bow: ['shoot', 'spinShot', 'shoot', 'leapShot'], crossbow: ['bolt', 'bolt', 'hipBolt'], sling: ['pop'], staff: ['cast', 'twirlCast', 'cast', 'slamCast'], boom: ['blastOff'],
    };
    const CRIT = { sword: 'flipCut', slasher: 'leapCut', spear: 'leapStab', sai: 'spinJab', mace: 'flipSmash', flail: 'leapSmash', bulwark: 'shieldSlam', bow: 'leapShot', crossbow: 'hipBolt', staff: 'slamCast' };
    /** What the free arm does while the other one strikes, so the whole body takes part: [drawn back, landing, afterwards]. No two moves in a row use it alike */
    const COUNTER = {
        slash: [
            [{ la: 26, lr: 0.86 }, { la: 166, lr: 0.98 }, { la: 152, lr: 0.94 }], // reaches out before it, and is flung behind
            [{ la: 66, lr: 0.6 }, { la: 124, lr: 1.02 }, { la: 120, lr: 0.9 }], // guards the chest, then pulls down and back
            [{ la: 196, lr: 0.98 }, { la: 104, lr: 0.72 }, { la: 122, lr: 0.86 }], // out behind, and in to the belt as the body turns
        ],
        stab: [
            [{ la: 44, lr: 0.78 }, { la: 180, lr: 1.04 }, { la: 164, lr: 0.98 }], // one long line from hand to hand
            [{ la: 2, lr: 1.02 }, { la: 128, lr: 0.98 }, { la: 126, lr: 0.9 }], // points at the target first
            [{ la: 108, lr: 0.66 }, { la: 128, lr: 0.68 }, { la: 124, lr: 0.8 }], // a fist at the hip
            [{ la: 150, lr: 0.92 }, { la: 192, lr: 1.04 }, { la: 168, lr: 0.98 }], // thrown out behind for balance
        ],
        smash: [
            [{ la: -6, lr: 0.92 }, { la: 156, lr: 1 }, { la: 146, lr: 0.95 }],
            [{ la: 54, lr: 0.6 }, { la: 116, lr: 1 }, { la: 122, lr: 0.9 }],
            [{ la: 176, lr: 1 }, { la: 92, lr: 0.7 }, { la: 116, lr: 0.84 }],
        ],
        held: [
            [{ la: 74, lr: 0.84 }, { la: 146, lr: 0.95 }, { la: 132, lr: 0.9 }], // a shield or a book is carried along
            [{ la: 100, lr: 0.76 }, { la: 126, lr: 0.98 }, { la: 122, lr: 0.9 }],
            [{ la: 58, lr: 0.8 }, { la: 84, lr: 0.8 }, { la: 108, lr: 0.86 }],
        ],
    };
    const WAY = {
        slash: 0, rake: 2, sweep: 1, lowCut: 0, doubleCut: 1, riser: 1, thrust: 2, leapCut: 1, flipCut: 2, reap: 2, stab: 0, jab: 2, overStab: 1,
        leapStab: 3, flurry: 2, twirlStab: 3, drive: 0, smash: 0, uppercut: 1, backhand: 2, lash: 0, leapSmash: 1, quake: 0, flipSmash: 1, lowSweep: 2
    };
    /** How each kind of weapon attacks on its own, and the matching blow of each family, light to heavy */
    const AUTO = { sword: 'slash', slasher: 'reap', spear: 'stab', sai: 'twinJab', mace: 'smash', flail: 'lash', bulwark: 'bash', bow: 'shoot', crossbow: 'bolt', sling: 'pop', staff: 'cast', boom: 'blastOff' };
    const FAMILY = { slash: ['rake', 'sweep', 'lowCut', 'doubleCut', 'slash'], stab: ['jab', 'drive', 'leapStab', 'flurry', 'stab'], smash: ['smash', 'lowSweep', 'leapSmash', 'quake', 'smash'] };
    /** The weapon in hand decides the motion: a blade never draws like a bow, and a spear never swings like a club */
    function suit(name, wc, guard) { // guard: there is a shield on the other arm
        const m = MOVES[name], style = wc && WCLASS[wc] && WCLASS[wc].style;
        if (!m || !style) return name;
        if (m.t === 'melee') {
            if (name === 'bash' && guard && style !== 'ranged' && wc !== 'bulwark') return 'ram';
            if (style === 'ranged' || (style === 'magic' && wc === 'boom')) return AUTO[wc];
            if (name === 'bash') return wc === 'bulwark' ? name : style === 'magic' ? name : AUTO[wc];
            const from = Object.keys(FAMILY).find((k) => FAMILY[k].includes(name));
            if (from && FAMILY[style] && from !== style) return FAMILY[style][FAMILY[from].indexOf(name)];
            return name === 'slash' && wc === 'slasher' ? 'reap' : name === 'stab' && wc === 'sai' ? 'twinJab' : name === 'smash' && wc === 'flail' ? 'lash' : name;
        }
        if (m.t === 'shoot' && wc !== 'bow') return AUTO[wc];
        if (/^(cast|leafCast)$/.test(name) && wc === 'boom') return 'blastOff';
        return name;
    }
    const moveOf = (ab, unit) => {
        const rig = unit && unit.isPlayer && unit.actor && unit.actor.rig, list = rig && !rig.tool && ab.plain && cfg.casts && COMBO[rig.wc];
        if (list && !(rig.wc === 'staff' && ab.m === 'leafCast' && unit.turn % 2 === 0)) return list[(unit.turn || 0) % list.length];
        const base = cfg.casts || !MOVES[ab.m] || !MOVES[ab.m].base ? ab.m : MOVES[ab.m].base; return rig && !rig.tool ? suit(base, rig.wc, !!(rig.off && rig.offDef && rig.offDef.shield)) : base;
    };

    /** What the body does while a spell is being channelled, on top of the readied pose */
    const LOOPS = {
        breathe: (p, t, k) => { const s = Math.sin(t * 0.0036); p.sq += s * 0.012 * k; p.la += s * 5 * k; p.lr += s * 0.03 * k; },
        rock: (p, t, k) => { const s = Math.sin(t * 0.0029); p.lean += s * 3.4 * k; p.dx += s * 2.6 * k; p.wd -= s * 3.4 * k; p.la -= s * 5 * k; }, // the body sways, what it holds up does not
        aim: (p, t, k) => { p.dx -= (1.4 + 1.4 * Math.sin(t * 0.0042)) * k; p.ra += Math.sin(t * 0.0042) * 5 * k; p.la += Math.sin(t * 0.009) * 2 * k; },
        sway: (p, t, k) => { const s = Math.sin(t * 0.004); p.lean += s * 4.5 * k; p.dx += s * 3 * k; p.la += s * 10 * k; p.wd += s * 9 * k; },
        pump: (p, t, k) => { const s = Math.sin(t * 0.0068); p.dy += s * 1.7 * k; p.sq += s * 0.022 * k; p.ra -= s * 9 * k; p.la += s * 9 * k; },
        orbit: (p, t, k) => { const a = t * 0.0045; p.ra += Math.sin(a) * 26 * k; p.la += Math.sin(a + 1.6) * 20 * k; p.rr += Math.cos(a) * 0.14 * k; p.lr += Math.cos(a + 1.6) * 0.14 * k; },
        swell: (p, t, k) => { const s = Math.sin(t * 0.0092); p.sq += s * 0.014 * k; p.rr += s * 0.05 * k; p.lean += s * 1.6 * k; },
        rub: (p, t, k) => { const s = Math.sin(t * 0.016); p.ra += s * 9 * k; p.la += s * 9 * k; p.lean += s * 0.8 * k; },
        tremble: (p, t, k) => { p.ra += Math.sin(t * 0.051) * 2 * k; p.la += Math.sin(t * 0.047 + 1) * 2 * k; p.lean += Math.sin(t * 0.043) * 0.8 * k; p.dx += Math.sin(t * 0.06) * 0.35 * k; },
    };

    // ───────────────────────── abilities ─────────────────────────

    // ───────────────────────── what an enhanced thing does ─────────────────────────
    /**
     * From level 8 on sparks rise from it, from 10 on wisps of energy lick along it, from 12 on it burns. All of it is drawn behind whatever is held,
     * so that nothing of that is ever hidden, from one soft picture for each colour, all in one go.
     * at: from a place in its picture to one on the stage, size: dots to one unit of a body, less for a small thing
     */
    const Shine = (() => {
        const V = new Float32Array(5 * 1200), I = new Uint32Array(5000), arts = new Map(); let n = 0, q = 0;
        const hash = (i) => { const x = Math.sin(i * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); };
        /** A tongue of fire, root below, a wisp of light or a spark: soft at its edge, bright within */
        function art(kind, col) {
            const key = kind + col[2]; let e = arts.get(key); if (e) return e; if (arts.size > 60) arts.clear(); const w = 64, h = kind === 'spark' ? 64 : 128, c = paper(w, h);
            const shape = (k, tall) => {
                c.beginPath();
                if (kind === 'flame') {
                    const W = 21 * k, y = 112, H = 98 * tall;
                    c.moveTo(32, y - H);
                    c.bezierCurveTo(32 + W * 0.2, y - H * 0.62, 32 + W, y - H * 0.42, 32 + W, y - H * 0.16);
                    c.bezierCurveTo(32 + W, y + 8, 32 - W, y + 8, 32 - W, y - H * 0.16);
                    c.bezierCurveTo(32 - W, y - H * 0.42, 32 - W * 0.2, y - H * 0.62, 32, y - H);
                } else if (kind === 'spark')
                    c.arc(32, 32, 15 * k * k, 0, TAU);
                else c.ellipse(32, 64, 13 * k, 52 * tall, 0, 0, TAU);
                c.closePath();
            };
            for (const [k, tall, colour, blur, show] of [
                [1, 1, col[2], 16, 0.8], [0.8, 0.86, col[2], 7, 0.95], [0.6, 0.7, col[1], 6, 0.95], [0.36, 0.48, col[0], 6, 0.95]
            ]) {
                c.globalAlpha = show;
                c.shadowBlur = blur;
                c.shadowColor = colour;
                c.shadowOffsetX = w * 2;
                c.save();
                c.translate(-w * 2, 0);
                shape(k, tall);
                c.fill();
                c.restore();
            }
            arts.set(key, (e = c.canvas)); return e;
        }
        /** That picture laid along some places, root first, so wide */
        function strip(P, wide, show, root) { // root: it comes out of something, and has no end of its own there
            if ((n + P.length * 2) * 5 > V.length || q + P.length * 6 > I.length) return;
            for (let i = 0; i < P.length; i++) {
                const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
                for (const s of [1, -1]) { const k = n * 5; V[k] = P[i][0] - (dy / l) * s * wide; V[k + 1] = P[i][1] + (dx / l) * s * wide; V[k + 2] = (1 - s) / 2; V[k + 3] = 1 - i / (P.length - 1); V[k + 4] = root && !i ? 0 : show; n++; }
                if (i) { I[q++] = n - 4; I[q++] = n - 3; I[q++] = n - 2; I[q++] = n - 3; I[q++] = n - 1; I[q++] = n - 2; }
            }
        }
        function pour(img, show) { if (q) Ink.mesh(img, V, n, I.subarray(0, q), { show }); n = q = 0; }
        /** Fire that stands on its outline and always points up. Every tongue rises, thins out and starts again */
        function flames(L, at, size, t, cols, show, head) {
            const { lv, k } = L.tier, hot = lv >= 15, many = hot ? 32 : 13 + (lv - 12) * 3, high = (hot ? 36 : 25 + (lv - 12) * 2) * size * Math.min(1.2, k / 1.3), E = L.edge;
            for (let i = 0; i < many; i++) {
                // none that would come out of the hair
                const v = t / (760 + 300 * hash(i + 9)) + hash(i + L.seed), run = Math.floor(v), f = v - run,
                    p = E[Math.floor(hash(run * 13 + i * 37 + L.seed) * E.length)], a = at(p), b = at([p[0] + p[2] * 2, p[1] + p[3] * 2]);
                if (head && Math.hypot(a[0] - head[0], a[1] - head[1]) < head[2]) continue;
                const h = high * (0.55 + 0.5 * hash(run + i * 5)) * (0.5 + 0.6 * outCubic(f)) * (1 - 0.6 * f ** 4), out = 1.7 * (b[0] - a[0]), x0 = a[0] - (b[0] - a[0]) * 0.4, y0 = a[1] + h * 0.2 - f * h * 0.32, s = i * 2.3 + run, P = [];
                for (let j = 0; j < 6; j++) { const u = j / 5; P.push([x0 + Math.sin(u * 3 - t * 0.009 + s) * h * 0.13 * u + out * (1 - (1 - u) * (1 - u)), y0 - h * u]); } strip(P, h * 0.34 * (1 - 0.75 * f * f), Math.min(1, f * 6) * (1 - f ** 5), true);
            }
            pour(art('flame', cols), show);
        }
        /** Wisps that run along its outline, one after another */
        function wisps(L, at, size, t, cols, show) {
            const { lv } = L.tier, E = L.edge, many = lv >= 15 ? 6 : lv >= 12 ? 5 : 5 + (lv - 10);
            for (let i = 0; i < many; i++) {
                const v = t / 1300 + i / many + hash(i + L.seed) * 0.3, run = Math.floor(v), f = v - run, A = E[Math.floor(hash(run * 7 + i * 31 + L.seed) * E.length)]; let B = null, best = 1e9;
                for (const p of E) { const d = Math.hypot(p[0] - A[0], p[1] - A[1]), w = Math.abs(d - 30) + (p[2] * A[2] + p[3] * A[3] < 0 ? 14 : 0); if (w < best) { best = w; B = p; } } if (!B) continue;
                const a = at(A), b = at(B), o1 = at([A[0] + A[2] * 5, A[1] + A[3] * 5]), nx = o1[0] - a[0], ny = o1[1] - a[1], P = [];
                for (let j = 0; j < 12; j++) { const s = f * 0.4 + (j / 11) * 0.6, o = Math.sin(Math.PI * s) * 1.05 + 0.3 + Math.sin(s * 9 - t * 0.011 + i) * 0.2; P.push([lerp(a[0], b[0], s) + nx * o, lerp(a[1], b[1], s) + ny * o]); } strip(P, 6 * size, Math.sin(Math.PI * f));
            }
            pour(art('wisp', cols), show);
        }
        /** Sparks that come off it, embers once it burns. None over a head */
        function sparks(L, at, size, now, cols, show, head) {
            const { lv, k } = L.tier, E = L.edge, many = Math.max(1, Math.round((lv >= 15 ? 10 : lv >= 12 ? 7 : lv - 5) * (cfg.glow === 'low' ? 0.5 : 1)));
            for (let i = 0; i < many; i++) {
                if (i % 4 === 3 && lv < 12) continue; const v = now / 1500 + i / many + hash(i + L.seed) * 0.35, run = Math.floor(v), f = v - run, id = run + i * 57 + L.seed, e = E[Math.floor(hash(id) * E.length)], p = at([e[0] + e[2] * 2.4, e[1] + e[3] * 2.4]);
                const x = p[0] + Math.sin(f * 5 + id) * (2 + 6 * f) * size, y = p[1] - (lv >= 12 ? 42 : 32) * (0.35 * f + 0.65 * outCubic(f)) * size, free = head ? ramp(Math.hypot(x - head[0], y - head[1]) / head[2], 0.92, 1.2) : 1;
                const r = 2.7 * (1.5 + 1.3 * hash(id + 4)) * (0.75 + 0.35 * k) * size * Math.min(1, f * 9) * (1 - f * f) * free; if (r > size) strip([[x, y + r], [x, y - r]], r, 1);
            }
            pour(art('spark', cols), show);
        }
        /** All that moves behind it */
        function behind(L, at, unit, t, now, show, head) {
            const { lv } = L.tier; if (Stage.tiny || lv < 8 || show < 0.05 || !L.edge.length) return; const cols = L.tier.prism ? prism(HUES[hueAt(now)[0]]) : L.tier.col, size = unit * Math.min(1, L.long / 44);
            if (cfg.glow !== 'low') { if (lv >= 12) flames(L, at, size, t, cols, show, head); if (lv >= 10) wisps(L, at, size, t, cols, show); } if (cfg.fx) sparks(L, at, size, now, cols, show, head);
        }
        /** How far a gleam has got on its way over the thing, 0 to 1, or -1 between two of them */
        const gleam = (L, now) => { const { lv } = L.tier, every = lv < 5 ? 4800 : 2900 - Math.min(10, lv - 5) * 70, v = ((now + L.seed * 997) % every) / 560; return v < 1 ? v : -1; };
        /** Which of its pictures shows at the moment, and which one comes after it: [index, how strongly, index, how strongly] */
        const turns = (L, now) => { if (L.frames.length < 2) return [0, 1, 0, 0]; const [i, f] = hueAt(now); return [i, 1 - f * 0.4, (i + 1) % L.frames.length, f]; };
        /** It breathes, and from 15 on it beats, slowly and strongly */
        const breath = (L, t, phase) => (L.tier.lv < 15 ? 0.87 + 0.13 * Math.sin(t * 0.0031 + phase) : 0.9 + 0.1 * Math.sin(t * 0.0026 + phase)), beat = (L, t, phase) => (L.tier.lv < 15 ? 0 : 0.6 * Math.pow(0.5 + 0.5 * Math.sin(t * 0.0026 + phase), 3));
        /** How strong the light on the thing itself may be: it never drowns its own colours */
        const inner = (L) => Math.min(0.42, 0.24 + 0.26 * L.tier.k), GLEAM = 0.45;
        return { behind, gleam, turns, breath, beat, inner, GLEAM };
    })();

    // ───────────────────────── figure: a body that bends as one piece ─────────────────────────
    // Everything here is in avatar units. The hips carry a curved spine with the head on top, the feet stay where they
    // are put, and each arm is one smooth curve of fixed thickness from shoulder to wrist with a firm hand at its end.
    const HIP = 71, NECK = 43, GROUND = 97, CHEST = 48;
    const COLS = [-15, -4, 6, 14, 20, 25, 29, 33, 37, 41, 44, 47, 50, 53, 56, 59, 63, 67, 71, 75, 80, 86, 94, 104, 115];
    const ROWS = [-15, -6, 2, 8, 13, 18, 23, 28, 32, 36, 39.5, 42, 44.5, 47, 50, 53, 57, 61, 65, 68, 71, 74, 78, 82, 86, 90, 94, 98, 106, 115];
    const BODY_TRIS = Ink.weave(COLS.length, ROWS.length), BODY_V = new Float32Array(COLS.length * ROWS.length * 5);
    const bump = (v, r) => { const q = clamp(1 - Math.abs(v) / r); return q * q * (3 - 2 * q); }; // 1 in the middle, 0 at r and beyond
    const ramp = (v, a, b) => { const q = clamp((v - a) / (b - a)); return q * q * (3 - 2 * q); };

    /**
     * Joints for a pose. Returns where the spine runs, the frame of the head and both shoulders.
     * p: dx, dy, sq, lean plus turn (-1..1, looking left or right), tilt (head, degrees), hip (sideways weight), breath
     */
    function skeleton(p) {
        const sq = p.sq || 1, low = lerp(1, sq, 0.75), hx = 50 + p.dx + (p.hip || 0), hy = GROUND - (GROUND - HIP) * low + p.dy, long = (HIP - NECK) * sq, sx = [hx], sy = [hy], N = 8;
        const bend = (f) => p.lean * (0.3 + 0.8 * f); // the hips turn a little, the chest the most
        for (let i = 1; i <= N; i++) { const a = bend((i - 0.5) / N) * RAD; sx.push(sx[i - 1] + (Math.sin(a) * long) / N); sy.push(sy[i - 1] - (Math.cos(a) * long) / N); }
        const at = (y) => { const f = clamp((HIP - y) / (HIP - NECK), -0.2, 1) * N, i = clamp(Math.floor(f), 0, N - 1), q = f - i; return [lerp(sx[i], sx[i + 1], q), lerp(sy[i], sy[i + 1], q), bend(f / N) * RAD]; };
        const wide = 1 / Math.sqrt(sq), chest = at(CHEST), ha = (p.lean * 0.5 + (p.tilt || 0)) * RAD, tall = lerp(1, sq, 0.4);
        const shoulder = (side, up, out) => { const c = Math.cos(chest[2]), s = Math.sin(chest[2]), x = side * 10.4 * wide + (p.turn || 0) * (side < 0 ? 1.8 : 0.5) + (p.yaw || 0) * (side < 0 ? 10.5 : -5.5) + out, y = -up; return [chest[0] + x * c - y * s, chest[1] + x * s + y * c]; };
        return { hx, hy, at, sx, sy, wide, chest, neck: [sx[N], sy[N] - (p.breath || 0) * 0.55], ha, tall, shoulder, lean: chest[2] / RAD };
    }
    // What depends only on the place in the mesh is worked out once
    const HUMP = (u, r) => Math.pow(Math.cos((Math.PI / 2) * clamp(u / r, -1, 1)), 2),
        COL = COLS.map((x) => {
            const u = x - 50, out = Math.abs(u);
            return {
                u, w: ramp(x, 46.5, 53.5), hem: ramp(out, 10, 26),
                chest: HUMP(u, 13)
            };
        });
    const ROW = ROWS.map((y) => ({ head: 1 - ramp(y, 40.5, 46.5), leg: y > HIP ? (y - HIP) / (GROUND - HIP) : 0, chest: 1.7 * bump(y - 56, 18), breath: 0.014 * bump(y - 53, 14) }));
    const SLIDE = 3.7, SLOPE = 6.4, IN = 13, OUT = 21; // how far a face goes to the side at a full turn, the width of the skin beside it that takes up the difference, and the two columns of the mesh this skin lies between
    /**
     * How a head turns: x: where the columns of the mesh lie on it, to: how far each point goes to the side at a turn of 1. The face goes as
     * one piece, so both eyes keep the shape they were drawn in; only the skin between it and the edge of this very head is drawn out on
     * one side and pushed together on the other. The edge itself stays, on a column of its own, or it would show corners, and the ears go
     * the other way. wide: how far the head reaches, as measured by headRound. tops: eyes on top of the head (a frog, a fish worn as a hat)
     * go along with all that is round them
     */
    function slideOf(wide, tops) {
        const nc = COLS.length, N = ROWS.length * nc, S = { x: new Float32Array(N), to: new Float32Array(N), loose: new Float32Array(N) }, all = FACE_Y.map((_, i) => (wide ? Math.min(...wide[i]) : 22.4)),
            bare = all.map((v, i) => (i > 4 && v > 21 ? Math.min(v, all[4] + 1) : v)), half = bare.map((v, i) => (i && i < 10 ? Math.max(v, Math.min(bare[i - 1], bare[i + 1])) : v)); // without the ears beside the eyes, and without the dent below those on top
        const at = (y) => { let i = 0; while (i < half.length - 2 && y > FACE_Y[i + 1]) i++; return lerp(half[i], half[i + 1], clamp((y - FACE_Y[i]) / (FACE_Y[i + 1] - FACE_Y[i]))); };
        ROWS.forEach((y, r) => {
            const edge = tops && y < 20 ? 27 : at(y), face = edge - SLOPE, k = SLIDE * (tops ? 0.65 * ramp(y, -6, 8) : ramp(y, 3, 18)) * (1 - ramp(y, 33, 47));
            COL.forEach((C, c) => {
                const o = Math.abs(C.u), i = r * nc + c, far = 44, u = ROW[r].head <= 0 || o >= far ? o : o <= IN ? (o / IN) * face : o <= OUT ? lerp(face, edge, (o - IN) / (OUT - IN)) : lerp(edge, far, (o - OUT) / (far - OUT));
                S.x[i] = u * Math.sign(C.u); S.loose[i] = ramp(u, 19, 40); S.to[i] = k * clamp((edge - u) / SLOPE) - 0.9 * ramp(u, 18, 26);
            });
        });
        return S;
    }
    /** The whole body over its mesh. slide: how its head turns, feet: [left, right] as [x, y] from where they stand; sway: what hangs loose, trailing behind; m: scale and place */
    function bodyMesh(J, p, slide, feet, sway, m) {
        const V = BODY_V, turn = p.turn || 0, twist = clamp(turn + (p.yaw || 0) * 1.3, -1, 1.9), knee = p.knee || 0, breath = p.breath || 0, ch = Math.cos(J.ha), shh = Math.sin(J.ha), nc = COLS.length;
        let n = 0;
        for (let r = 0; r < ROWS.length; r++) {
            const y = ROWS[r], R = ROW[r], head = R.head, leg = R.leg, bent = Math.sin(Math.PI * clamp(leg)), low = clamp(leg * 1.4), e = leg > 1 ? leg : leg * (0.7 + 0.3 * leg), squat = Math.sqrt(J.tall);
            const s = y > NECK - 8 && y <= HIP + 0.01 ? J.at(Math.max(y, NECK)) : null, cs = s ? Math.cos(s[2]) : 1, ss = s ? Math.sin(s[2]) : 0, girth = J.wide * (1 + breath * R.breath);
            for (let c = 0; c < nc; c++) {
                const C = COL[c], i = r * nc + c, u = slide.x[i], x0 = 50 + u, loose = slide.loose[i]; let X, Y;
                if (leg > 0) {
                    const w = C.w, fx = lerp(feet[0][0], feet[1][0], w), fy = lerp(feet[0][1], feet[1][1], w);
                    const span = GROUND + fy - J.hy, bow = clamp(1 - span / (GROUND - HIP), -0.1, 0.5) * 9 * bent * (w * 2 - 1);
                    X = lerp(J.hx + u * J.wide, x0 + fx, e) + bow + knee * bent * (0.5 + 0.5 * w) + sway[0] * 0.55 * C.hem * low; Y = J.hy + span * leg;
                } else {
                    let hxx = 0, hyy = 0, bx = 0, by = 0;
                    if (head > 0) {
                        const hx = u + turn * slide.to[i], hy = (y - NECK) * J.tall, wx = hx / squat;
                        hxx = J.neck[0] + wx * ch - hy * shh; hyy = J.neck[1] + wx * shh + hy * ch;
                    }
                    if (head < 1) {
                        const wx = (u + twist * C.chest * R.chest) * girth;
                        bx = s[0] + wx * cs; by = s[1] + wx * ss;
                    }
                    X = lerp(bx, hxx, head) + sway[0] * loose; Y = lerp(by, hyy, head) + sway[1] * loose;
                }
                V[n] = X * m[0] + Y * m[2] + m[4]; V[n + 1] = X * m[1] + Y * m[3] + m[5]; V[n + 2] = (x0 + M) / BOX; V[n + 3] = (y + M) / BOX; V[n + 4] = 1; n += 5;
            }
        }
        return COLS.length * ROWS.length;
    }

    const HEAD_TRIS = BODY_TRIS.slice(0, (COLS.length - 1) * 6 * ROWS.indexOf(47)); // the rows of the head alone

    const FACE_U = [-22, -20.5, -18, -14.5, -10.5, -6, -2, 2, 6, 10.5, 14.5, 18, 20.5, 22], FACE_Y = [2, 8, 13, 18, 22, 26, 30, 34, 38, 42, 46], FACE_TRIS = Ink.weave(FACE_U.length, FACE_Y.length), FACE_V = new Float32Array(FACE_U.length * FACE_Y.length * 5);
    /** The face on a round head that has turned by a degrees (0..360): its features slide to the side, go out of sight round the edge and come back on the other side */
    function faceMesh(J, a, m, wide) {
        const V = FACE_V, ch = Math.cos(J.ha), sh = Math.sin(J.ha), from = a > 180 ? a - 360 : a, near = from < 0 ? -1 : 1, last = 90 - 40 * ramp(Math.abs(from), 8, 50); let n = 0; // the strip along the edge that turns towards us is cut off, or it would be drawn out into a smear
        for (const [row, y] of FACE_Y.entries()) for (const c of FACE_U) {
            const R = wide[row], r = R[c < 0 ? 0 : 1], own = Math.asin(clamp(c / r, -1, 1)) / RAD, over = own * near > last,
                u = over ? r * Math.sin(last * RAD) * near : c, at = clamp((over ? last * near : own) - from, -90, 90),
                wx = (R[at < 0 ? 0 : 1] * Math.sin(at * RAD)) / Math.sqrt(J.tall), hy = (y - NECK) * J.tall, X = J.neck[0] + wx * ch - hy * sh,
                Y = J.neck[1] + wx * sh + hy * ch;
            V[n] = X * m[0] + Y * m[2] + m[4]; V[n + 1] = X * m[1] + Y * m[3] + m[5]; V[n + 2] = (50 + u + M) / BOX; V[n + 3] = (y + M) / BOX; V[n + 4] = 1; n += 5;
        }
        return FACE_U.length * FACE_Y.length;
    }

    // ── arms ──
    const SPOTS = [-8.5, -6, -4, -2, 0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5, 15, 15.9, 16.6, 18, 19.5, 21, 22.5, 24, 25.5, 27, 29.5, 33, 37], WRIST = 15.8; // stations along an arm; beyond the wrist it is the hand
    const ACROSS = 7, ARM_TRIS = Ink.weave(ACROSS, SPOTS.length), ARM_V = new Float32Array(SPOTS.length * ACROSS * 5);
    /** The drawn arm is slightly crooked. Its middle and half width along the way, so it can be laid out straight */
    const LINES = (() => {
        const k = 8, c = document.createElement('canvas'); c.width = 48 * k; c.height = 32 * k;
        const q = c.getContext('2d', { willReadFrequently: true }); q.setTransform(k, 0, 0, k, 10 * k, 16 * k); q.rotate(-REST * RAD); q.translate(-SH_R[0], -SH_R[1]); q.fill(new Path2D(ARM));
        const d = q.getImageData(0, 0, c.width, c.height).data,
            raw = SPOTS.map((s) => {
                const x = Math.round((clamp(s, -4, 26.4) + 10) * k);
                let a = null, b = null;
                for (let y = 0; y < c.height; y++) if (d[(y * c.width + x) * 4 + 3] > 120) { if (a === null) a = y; b = y; }
                return a === null ? [0, 4] : [(a + b) / 2 / k - 16, (b - a) / 2 / k];
            });
        return SPOTS.map((s, i) => { const [mid, half] = raw[i], fit = ramp(s, 1, 6), want = s < 18 ? lerp(4.7, 4.25, ramp(s, 0, 10)) : s < 22 ? lerp(4.25, 4.5, ramp(s, 18, 22)) : half; return { mid: mid * fit, half, want: lerp(half, want, fit * (1 - ramp(s, 21, 25))) }; });
    })();
    /**
     * Lay out one arm. from: the shoulder, a: where the hand is from there (degrees), k: how far, 1 being a straight arm. o: hold and flat
     * as in armShape, firm: the hand must be exactly there. Returns the stations along it, the palm, and which way the forearm points.
     */
    const LONGEST = 1.06;
    function armCurve(from, a, k, left, o = {}) {
        let full = clamp(k, 0.16, LONGEST), sh = armShape(a, Math.min(full, 1), left, o.hold, o.flat, o.over);
        if (!o.firm && !o.flat && sh.s < 0.82) { full = Math.min(1, full * lerp(1, 0.82 / sh.s, 0.85)); sh = armShape(a, full, left, o.hold, 0, o.over); } // rather a little further out than a stump
        const n = SPOTS.length, dir = new Array(n), q = sh.up - sh.bend; // q: straight from shoulder to hand
        for (let i = 0; i < n; i++) dir[i] = (q + sh.bend * bendAt(clamp(SPOTS[i] / REACH))) * RAD;
        // two stretches: the arm, which may give a little, and the hand, which never does
        let ax = 0, ay = 0, hx = 0, hy = 0; const mids = [];
        for (let i = 4; i < n - 1; i++) {
            const s0 = SPOTS[i], s1 = SPOTS[i + 1], e = Math.min(s1, REACH);
            if (e <= s0) break;
            const d = (dir[i] + dir[i + 1]) / 2, l = e - s0;
            mids.push([d, l]);
            if (s1 <= WRIST + 1) { ax += Math.cos(d) * l; ay += Math.sin(d) * l; } else { hx += Math.cos(d) * l; hy += Math.sin(d) * l; }
        }
        const A = ax * ax + ay * ay, B = ax * hx + ay * hy, C = hx * hx + hy * hy - Math.pow(full * REACH, 2), give = clamp((-B + Math.sqrt(Math.max(0, B * B - A * C))) / (A || 1), 0.4, 1.3), off = a * RAD - Math.atan2(ay * give + hy, ax * give + hx);
        const X = new Array(n), Y = new Array(n), D = dir.map((d) => d + off); X[4] = from[0]; Y[4] = from[1];
        for (let i = 5; i < n; i++) { const s = SPOTS[i], d = (D[i - 1] + D[i]) / 2, l = (s - SPOTS[i - 1]) * (s <= WRIST + 1 ? give : 1); X[i] = X[i - 1] + Math.cos(d) * l; Y[i] = Y[i - 1] + Math.sin(d) * l; }
        for (let i = 3; i >= 0; i--) { const l = SPOTS[i + 1] - SPOTS[i]; X[i] = X[i + 1] - Math.cos(D[i]) * l; Y[i] = Y[i + 1] - Math.sin(D[i]) * l; }
        const at = (s) => { let i = 0; while (i < n - 2 && s > SPOTS[i + 1]) i++; const f = (s - SPOTS[i]) / (SPOTS[i + 1] - SPOTS[i]); return [lerp(X[i], X[i + 1], f), lerp(Y[i], Y[i + 1], f), lerp(D[i], D[i + 1], f)]; };
        const palm = at(REACH); return { X, Y, D, palm, fore: palm[2] / RAD, up: D[7] / RAD, at, left, give };
    }
    /** An arm laid out by where its elbow is, for one that is drawn back beside the body: seen partly from the front, so either half may look short */
    function armThrough(from, E, H, left) {
        const n = SPOTS.length, half = REACH / 2, X = new Array(n), Y = new Array(n), D = new Array(n), ux = E[0] - from[0], uy = E[1] - from[1], fx = H[0] - E[0], fy = H[1] - E[1], fl = Math.hypot(fx, fy) || 1, fore = Math.atan2(fy, fx), lu = Math.hypot(ux, uy);
        const near = around(Math.atan2(Math.max(uy, 4 * (1 - clamp(lu / 9))), ux) / RAD, fore / RAD - 188), up = near * RAD, r = 4.6; // the joint turns the short way, and by way of below when it is folded flat
        for (let i = 0; i < n; i++) {
            const s = SPOTS[i], w = ease((s - half + r) / (2 * r)), d = lerp(up, fore, w); D[i] = d;
            if (s <= 0) { X[i] = from[0] + Math.cos(d) * s; Y[i] = from[1] + Math.sin(d) * s; continue; }
            const at = (q) => (q <= half ? [from[0] + (ux * q) / half, from[1] + (uy * q) / half] : q <= REACH ? [E[0] + (fx * (q - half)) / half, E[1] + (fy * (q - half)) / half] : [H[0] + (fx / fl) * (q - REACH), H[1] + (fy / fl) * (q - REACH)]);
            const near = clamp(1 - Math.abs(s - half) / r), a = at(s), b = at(s - r * near), c = at(s + r * near), k = near * 0.5; X[i] = lerp(a[0], (b[0] + c[0]) / 2, k); Y[i] = lerp(a[1], (b[1] + c[1]) / 2, k); // a round elbow
        }
        const at = (s) => {
            let i = 0;
            while (i < n - 2 && s > SPOTS[i + 1]) i++;
            const f = (s - SPOTS[i]) / (SPOTS[i + 1] - SPOTS[i]);
            return [lerp(X[i], X[i + 1], f), lerp(Y[i], Y[i + 1], f), lerp(D[i], D[i + 1], f)];
        },
            palm = at(REACH);
        return { X, Y, D, palm, fore: fore / RAD, up: up / RAD, at, left, give: 1 };
    }
    /** From one way of laying out an arm to another. Its joints turn, so it is as long on the way as at either end. over: the hand goes up and over, else by way of below */
    function armBetween(a, b, k, over) {
        if (k <= 0) return a; if (k >= 1) return b;
        const S = a.at(0),
            bones = (c) => {
                const e = c.at(REACH / 2), h = c.at(REACH);
                return [
                    Math.atan2(e[1] - S[1], e[0] - S[0]) / RAD, Math.hypot(e[0] - S[0], e[1] - S[1]), Math.atan2(h[1] - e[1], h[0] - e[0]) / RAD,
                    Math.hypot(h[0] - e[0], h[1] - e[1])
                ];
            },
            A = bones(a), B = bones(b), low = over ? 90 : -90;
        const turn = (x, y, from) => lerp(around(x, from), around(y, from), k), u = turn(A[0], B[0], -90) * RAD, f = turn(A[2], B[2], low) * RAD,
            lu = lerp(A[1], B[1], k), lf = lerp(A[3], B[3], k), E = [S[0] + Math.cos(u) * lu, S[1] + Math.sin(u) * lu],
            way = armThrough(S, E, [E[0] + Math.cos(f) * lf, E[1] + Math.sin(f) * lf], a.left), w = smooth(clamp(Math.min(k, 1 - k) / 0.2));
        const X = a.X.map((v, i) => lerp(lerp(v, b.X[i], k), way.X[i], w)), Y = a.Y.map((v, i) => lerp(lerp(v, b.Y[i], k), way.Y[i], w)), D = a.D.map((v, i) => { const d = turn(v / RAD, b.D[i] / RAD, SPOTS[i] < REACH / 2 ? -90 : low); return lerp(d, around(way.D[i] / RAD, d - 180), w) * RAD; });
        const at = (s) => {
            let i = 0;
            while (i < SPOTS.length - 2 && s > SPOTS[i + 1]) i++;
            const f = (s - SPOTS[i]) / (SPOTS[i + 1] - SPOTS[i]);
            return [lerp(X[i], X[i + 1], f), lerp(Y[i], Y[i + 1], f), lerp(D[i], D[i + 1], f)];
        },
            palm = at(REACH);
        return { X, Y, D, palm, fore: palm[2] / RAD, up: D[7] / RAD, at, left: a.left, give: 1 };
    }
    /** The arm's mesh. hand: only the part beyond the wrist, to go over whatever it holds; fist: closed round something */
    function armMesh(cv, m, hand, fist) {
        const V = ARM_V, flip = cv.left ? -1 : 1; let n = 0;
        for (let i = 0; i < SPOTS.length; i++) {
            const s = SPOTS[i], L = LINES[i], e = L.half + 1.5, w = L.want + 1.5, tex = [-21, -L.half - 5, -e, 0, e, L.half + 5, 21], pos = [-21 - (w - e), -L.want - 5, -w, 0, w, L.want + 5, 21 + (w - e)];
            const c = Math.cos(cv.D[i]), sn = Math.sin(cv.D[i]), show = !hand || s >= 13.5 ? 1 : 0, back = fist && s > REACH ? (s - REACH) * -0.2 : 0, fat = fist ? 1 + 0.06 * ramp(s, 17, 21) : 1;
            for (let j = 0; j < ACROSS; j++) {
                const v = pos[j] * fat, u = tex[j] + L.mid * flip;
                const X = cv.X[i] + c * back - sn * v, Y = cv.Y[i] + sn * back + c * v;
                V[n] = X * m[0] + Y * m[2] + m[4]; V[n + 1] = X * m[1] + Y * m[3] + m[5];
                V[n + 2] = (s - LIMB.x) / LIMB.w; V[n + 3] = (u - LIMB.y) / LIMB.h; V[n + 4] = show; n += 5;
            }
        }
        return SPOTS.length * ACROSS;
    }

    // ── what is held ──
    /** The limbs of a drawn bow give: the further from the grip, the more they come back towards the archer */
    const bent = (X, Y, nx, ny, size, k) => { const ac = (Y * nx - X * ny) * (1 - 0.05 * k), al = X * nx + Y * ny - (0.34 * k * ac * ac) / size; return [al * nx - ac * ny, al * ny + ac * nx]; };
    const HELD = 8, HELD_TRIS = Ink.weave(HELD, HELD), HELD_V = new Float32Array(HELD * HELD * 5);
    /** An item picture (50 units with some air round it) held at its grip g, turned, and bent back a little along its length n when it moves fast */
    function heldMesh(m, x, y, size, g, turn, n, flex, air, pinch, limb) { // limb: how far the ends of a bow are drawn back
        const V = HELD_V, k = size / 50, ca = Math.cos(turn), sa = Math.sin(turn), nx = Math.cos(n), ny = Math.sin(n), full = 50 + air * 2; let q = 0;
        for (let r = 0; r < HELD; r++) for (let c = 0; c < HELD; c++) {
            const u = (c / (HELD - 1)) * full - air, v = (r / (HELD - 1)) * full - air; let X = (u - g[0]) * k, Y = (v - g[1]) * k;
            const along = Math.max(0, X * nx + Y * ny) / size, b = flex * along * along, cb = Math.cos(b), sb = Math.sin(b);
            [X, Y] = [X * cb - Y * sb, X * sb + Y * cb];
            if (pinch) { const al = X * nx + Y * ny, ac = (Y * nx - X * ny) * pinch; X = al * nx - ac * ny; Y = al * ny + ac * nx; }
            if (limb) [X, Y] = bent(X, Y, nx, ny, size, limb);
            const px = x + X * ca - Y * sa, py = y + X * sa + Y * ca; V[q] = px * m[0] + py * m[2] + m[4]; V[q + 1] = px * m[1] + py * m[3] + m[5]; V[q + 2] = (u + air) / full; V[q + 3] = (v + air) / full; V[q + 4] = 1; q += 5;
        }
        return HELD * HELD;
    }

    /** Where one place of such a picture comes to lie */
    function heldAt(m, x, y, size, g, turn, n, flex, limb) {
        const k = size / 50, ca = Math.cos(turn), sa = Math.sin(turn), nx = Math.cos(n), ny = Math.sin(n);
        return ([u, v]) => {
            let X = (u - g[0]) * k, Y = (v - g[1]) * k; const along = Math.max(0, X * nx + Y * ny) / size, b = (flex || 0) * along * along, cb = Math.cos(b), sb = Math.sin(b);
            [X, Y] = [X * cb - Y * sb, X * sb + Y * cb]; if (limb) [X, Y] = bent(X, Y, nx, ny, size, limb);
            const px = x + X * ca - Y * sa, py = y + X * sa + Y * ca; return [px * m[0] + py * m[2] + m[4], px * m[1] + py * m[3] + m[5]];
        };
    }

    const LINKS = 14, CORD_TRIS = Ink.weave(2, LINKS), CORD_V = new Float32Array(LINKS * 2 * 5);
    /** A cord w wide through four control points */
    function cordMesh(m, a, b, c, d, w) {
        let n = 0; for (let i = 0; i < LINKS; i++) {
            const t = i / (LINKS - 1), u = 1 - t, x = u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], y = u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1];
            const dx = u * u * (b[0] - a[0]) + 2 * u * t * (c[0] - b[0]) + t * t * (d[0] - c[0]), dy = u * u * (b[1] - a[1]) + 2 * u * t * (c[1] - b[1]) + t * t * (d[1] - c[1]), l = Math.hypot(dx, dy) || 1, ox = (-dy / l) * w * 0.5, oy = (dx / l) * w * 0.5;
            for (const k of [1, -1]) { const X = x + ox * k, Y = y + oy * k; CORD_V[n] = X * m[0] + Y * m[2] + m[4]; CORD_V[n + 1] = X * m[1] + Y * m[3] + m[5]; CORD_V[n + 2] = CORD_V[n + 3] = 0.5; CORD_V[n + 4] = 1; n += 5; }
        }
        return LINKS * 2;
    }
    // m: body move, f: effect, e: colour theme, plus effect options
    const A = (m, f, e, o) => Object.assign({ m, f, e }, o);
    const ABILITIES = {
        quick_shot: A('spinShot', 'arrow', 'wind', { big: 0.9 }), steady_shot: A('steadyShot', 'arrow', 'wind', { big: 1.35, aim: true }),
        aqua_arrow: A('arcShot', 'arrow', 'water', { arc: 0.24 }), flame_arrow: A('flareShot', 'arrow', 'fire', { big: 1.15 }),
        silencing_shot: A('slyShot', 'arrow', 'veil', { hush: true }), penetrating_shot: A('powerShot', 'arrow', 'wind', { rings: true, through: true, big: 1.25 }),
        pestilent_shot: A('lowShot', 'arrow', 'poison', { cloud: true }), rain_of_arrows: A('shootUp', 'rain', 'wind'),
        scratch: A('rake', 'claw', 'blood'), cleave: A('spinCut', 'arc', 'blood', { wide: true }),
        maim: A('riser', 'arc', 'blood', { bleed: true, rise: true }), crippling_slash: A('doubleCut', 'arc', 'blood', { cross: true }),
        poke: A('jab', 'thrust', 'blood', { big: 0.9 }), impale: A('leapStab', 'thrust', 'blood', { big: 1.4, bleed: true, through: true }),
        puncture: A('flurry', 'thrust', 'blood', { twice: true, holes: true }), penetrating_strike: A('drive', 'thrust', 'blood', { rings: true, big: 1.25, through: true }),
        smack: A('uppercut', 'slam', 'blood'), sweep: A('backhand', 'slam', 'blood', { arc: true }),
        stunning_blow: A('flipSmash', 'slam', 'gold', { big: 1.2, daze: true }), fracturing_impact: A('quake', 'slam', 'blood', { cracks: true, big: 1.4 }),
        shield_bash: A('bash', 'bash', 'blood'),
        water_strike: A('fling', 'orb', 'water', { ball: true }), ice_spear: A('hurl', 'ice', 'ice'), frost_surge: A('sweepCast', 'surge', 'ice'),
        mana_spring: A('raise', 'spring', 'water'), entangle: A('uproot', 'vines', 'nature'), toxic_pollen: A('scatter', 'cloud', 'poison', { pollen: true }),
        natures_veil: A('weave', 'cloud', 'veil', { eyes: true }), life_drain: A('drain', 'drain', 'life'),
        fireball: A('lob', 'orb', 'fire', { big: 1.25 }), flame_blast: A('clap', 'blast', 'fire'), firestorm: A('callDown', 'meteor', 'fire'),
        smoke_burst: A('flick', 'cloud', 'smoke', { burst: true }),
        minor_heal: A('offer', 'heal', 'holy', { big: 0.85 }), heal: A('pray', 'heal', 'holy', { big: 1.2, ribbon: true }), quick_aid: A('toss', 'heal', 'holy', { toss: true }),
        rejuvenate: A('bless', 'heal', 'holy', { all: true, ribbon: true }), revive: A('summon', 'revive', 'holy'),
        guardian_aura: A('guard', 'aura', 'water'), fierce_aura: A('roar', 'aura', 'blood'), mystic_aura: A('orbitPray', 'aura', 'veil'),
        aqua_aura: A('raise', 'aura', 'water'), sylvan_aura: A('bloom', 'aura', 'nature'), flame_aura: A('ignite', 'aura', 'fire'),
        critical_aura: A('salute', 'aura', 'gold'), speed_aura: A('whirl', 'aura', 'wind'),
        berserk: A('rage', 'buff', 'blood'), frenzy: A('flourish', 'buff', 'gold'), precision: A('focus', 'buff', 'gold', { aim: true }), toughness: A('stomp', 'buff', 'gold', { ground: true }),
        vampirism: A('crossArms', 'buff', 'blood'), elemental_affinity: A('spinWeave', 'buff', 'gold', { trio: true }), spike_shell: A('hunch', 'buff', 'gold', { spikes: true }),
        elusiveness: A('sidestep', 'buff', 'wind', { ghost: true }), retribution: A('parry', 'buff', 'gold'), insanity: A('twitch', 'buff', 'veil'),
        invincible: A('titan', 'buff', 'water', { shell: true }), promote: A('salute', 'buff', 'gold'),
        taunt: A('beckon', 'taunt', 'gold'), provoke: A('warcry', 'taunt', 'blood'),
    };
    const SUPPORT = new Set(['heal', 'revive', 'aura', 'buff', 'taunt']);

    function autoAttack(unit) {
        // Go by the weapon on show, so what is swung and what lands always match
        const rig = unit.isPlayer && unit.actor && unit.actor.rig, wc = rig && !rig.tool && rig.wc, style = wc ? WCLASS[wc].style : unit.style;
        const P = (m, f, e, o) => A(m, f, e, Object.assign({ plain: true }, o));
        if (wc === 'bulwark') return P('bash', 'bash', 'steel');
        switch (style) {
            case 'stab': return P('stab', 'thrust', 'steel');
            case 'smash': return unit.shield && !wc ? P('bash', 'bash', 'steel') : P('smash', 'slam', 'steel');
            case 'ranged': return P('shoot', 'arrow', 'steel');
            case 'magic': return unit.element === 'nature' ? P('leafCast', 'leaves', 'nature') : P('cast', 'orb', unit.element || 'veil', { big: 0.75 });
            default: return P('slash', 'arc', 'steel');
        }
    }
    const STRUCK = { arrow: 'ranged', rain: 'ranged', arc: 'slash', claw: 'slash', thrust: 'stab', slam: 'smash', bash: 'smash' };
    /** An arrow needs a bow and a cut needs an edge: show an ability with the weapon it is really used with */
    function inKeeping(unit, ab) {
        const rig = unit.isPlayer && unit.actor && unit.actor.rig, wc = rig && !rig.tool && rig.wc, style = wc && WCLASS[wc].style, need = STRUCK[ab.f];
        if (!need || !style || style === need || style === 'magic' || (ab.f === 'bash' && rig.off && rig.offDef && rig.offDef.shield)) return ab;
        const own = autoAttack(unit);
        return Object.assign({}, own, { m: ab.m, e: ab.e, big: Math.max(1, ab.big || 1.15), daze: ab.daze, cracks: ab.cracks && own.f === 'slam', bleed: ab.bleed, wide: ab.wide });
    }
    /** An ability the table does not know yet (new content) still gets a sensible animation */
    function recipe(unit, abilityId, targets, healed) {
        if (!abilityId) return autoAttack(unit);
        if (ABILITIES[abilityId]) return inKeeping(unit, ABILITIES[abilityId]);
        if (targets.length) {
            const a = Object.assign({}, autoAttack(unit), { big: 1.25 });
            if (a.e === 'steel') a.e = unit.style === 'ranged' ? 'wind' : 'blood';
            return a;
        }
        if (/aura/.test(abilityId)) return A('pray', 'aura', 'veil');
        return healed.length ? A('pray', 'heal', 'holy') : A('flex', 'buff', 'gold');
    }

    const COLORS = { // light → dark
        steel: ['#ffffff', '#e6ecff', '#aebbe6', '#6f7fb8'], blood: ['#ffffff', '#ffd9d9', '#ff5d68', '#a8232f'],
        wind: ['#ffffff', '#c9fff0', '#5fe0bd', '#1f9c7c'], water: ['#f2fbff', '#a9e2ff', '#3fa3f5', '#1c5fc0'],
        ice: ['#ffffff', '#dcefff', '#93c8ff', '#6d7be8'], fire: ['#fff6c9', '#ffc145', '#ff7a1f', '#c5301c'],
        nature: ['#f1ffd9', '#a8ec76', '#45bd6c', '#1d7a52'], poison: ['#fbffd0', '#d3ec5c', '#8cba2c', '#4f7a1e'],
        smoke: ['#efeaff', '#b9b2d6', '#7b7399', '#45405c'], veil: ['#f6ecff', '#d2b4ff', '#9a6bf0', '#5a37b0'],
        life: ['#ffe9f1', '#ff9dbf', '#e8447d', '#8d1f52'], holy: ['#ffffff', '#d2ffe0', '#63e592', '#25a563'],
        gold: ['#fffbe0', '#ffe08a', '#ffb52e', '#c67a10'],
    };
    for (const [lv, col] of TIERS) COLORS['lit_' + lv] = col; HUES.forEach((h, i) => { COLORS['lit' + i] = prism(h); }); // the colours of enhanced weapons
    const POWER = { low: { n: 0.5, size: 0.86, shake: 0.5 }, normal: { n: 1, size: 1, shake: 1 }, high: { n: 1.7, size: 1.2, shake: 1.6 } };
    const power = () => POWER[cfg.power] || POWER.normal;

    // ───────────────────────── what the game says abilities do ─────────────────────────
    /** The game keeps its own rules in the page. Only read, once per game update, for hand slots and effect durations */
    const GameData = (() => {
        const KEY = 'milky_way_animated_rules';
        let rules = null, tries = 0;
        function digest(o) {
            const r = { ab: {}, two: [], act: {}, boss: [], rare: [] };
            const sec = (ns) => Math.round((ns || 0) / 1e8) / 10;
            for (const [hrid, d] of Object.entries(o.abilityDetailMap || {})) {
                const out = {};
                for (const e of (d && d.abilityEffects) || []) {
                    if (!/enem/i.test(e.targetType || '')) { for (const b of e.buffs || []) out.aid = Math.max(out.aid || 0, sec(b.duration)); continue; } // help for its own side
                    if (e.damageOverTimeRatio > 0) out.dot = sec(e.damageOverTimeDuration);
                    if (e.damageType) out.type = tail(e.damageType);
                    for (const b of e.buffs || []) out.buff = Math.max(out.buff || 0, sec(b.duration));
                }
                if (out.dot || out.buff || out.aid) r.ab[tail(hrid)] = out;
            }
            for (const [hrid, d] of Object.entries(o.itemDetailMap || {})) if (/two_hand$/.test((d && d.equipmentDetail && d.equipmentDetail.type) || '')) r.two.push(tail(hrid));
            for (const [hrid, d] of Object.entries(o.combatMonsterDetailMap || {})) { if (d && d.isBoss) r.boss.push(tail(hrid)); for (const x of (d && d.rareDropTable) || []) if (!r.rare.includes(tail(x.itemHrid))) r.rare.push(tail(x.itemHrid)); }
            for (const [hrid, d] of Object.entries(o.actionDetailMap || {})) {
                const p = hrid.split('/'), out = d && ((d.outputItems && d.outputItems[0]) || (d.dropTable && d.dropTable[0]));
                if (SKILLS[p[2]]) { r.act[p[2] + '/' + p[3]] = [Math.round(((d && d.baseTimeCost) || 0) / 1e6), out ? tail(out.itemHrid) : '']; if (p[2] === 'foraging' && d && d.dropTable && d.dropTable.length > 1) r.act[p[2] + '/' + p[3]].push(d.dropTable.map((x) => tail(x.itemHrid))); }
            }
            return r;
        }
        const action = (hrid) => (rules && rules.act && rules.act[String(hrid || '').split('/').slice(2, 4).join('/')]) || null;
        function load() {
            if (rules || tries++ > 5) return;
            try {
                const raw = localStorage.getItem('initClientData') || '', stamp = '5:' + raw.length + ':' + raw.slice(0, 48);
                const kept = store.get(KEY, null);
                if (raw && kept && kept.stamp === stamp) { rules = kept; return; }
                const util = window.localStorageUtil;
                let o = util && typeof util.getInitClientData === 'function' ? util.getInitClientData() : null;
                if (typeof o === 'string') o = JSON.parse(o);
                if (!o || !o.abilityDetailMap) return;
                rules = Object.assign(digest(o), { stamp });
                store.set(KEY, rules);
                Stage.refreshLooks();
            } catch (e) { console.warn(TAG, 'game rules not readable, using built-in ones', e); tries = 99; }
        }
        return {
            /** ms an action takes before any speed bonus; the real pace is measured as soon as one has finished */
            actionMs: (hrid) => { const a = action(hrid); return a && a[0] ? a[0] * 0.6 : 0; }, output: (hrid) => { const a = action(hrid); return (a && a[1]) || null; }, drops: (hrid) => { const a = action(hrid); return (a && (a[2] || (a[1] && [a[1]]))) || []; },
            load, digest,
                boss: (hrid) => !!(rules && rules.boss && rules.boss.includes(tail(hrid))), /** what the game itself lists as an enemy's rare drops */
                rare: (id) => (rules && rules.rare && rules.rare.length ? rules.rare.includes(id) : /crate|cache|chest|charm|key_fragment/.test(id)),
                ability: (id) => (rules && rules.ab[id]) || null,
                twoHanded: (id) => (rules && rules.two.length ? rules.two.includes(cleanId(id)) : null),
                use(o) { rules = Object.assign(digest(o), { stamp: 'given' }); } };
    })();

    // ───────────────────────── statuses ─────────────────────────
    /** What each ability leaves on an enemy it hits, in seconds. The game's own durations win where they can be read */
    const INFLICTS = {
        maim: { bleeding: 9, sundered: 12 }, firestorm: { burning: 6 }, crippling_slash: { weakened: 12 }, fracturing_impact: { sundered: 12 },
        puncture: { sundered: 10 }, pestilent_shot: { corroded: 12 }, toxic_pollen: { corroded: 10 }, ice_spear: { chilled: 8 }, frost_surge: { chilled: 9 },
        smoke_burst: { smoked: 8 },
    };
    const OVER_TIME = { burning: 1, bleeding: 1 };
    const FROM_FLAG = { isStunned: 'stunned', isBlinded: 'blinded', isSilenced: 'silenced' };
    /** Debuffs by kind, for anything the table above does not name: [status, sign that makes it bad for the enemy] */
    const FROM_BUFF = {
        armor: ['sundered', -1], damage_taken: ['sundered', 1], water_resistance: ['corroded', -1], nature_resistance: ['corroded', -1], fire_resistance: ['corroded', -1],
        accuracy: ['smoked', -1], evasion: ['smoked', -1], attack_speed: ['chilled', -1], cast_speed: ['chilled', -1], damage: ['weakened', -1], physical_amplify: ['weakened', -1], curse: ['cursed', 1],
    };
    const Status = {
        on(u, key, ms, wait = 0) {
            const now = performance.now(), s = u.status[key], until = now + wait + ms;
            if (s && !s.off) { s.until = Math.max(s.until, until); return s; }
            return (u.status[key] = { t0: now + wait, until, off: 0, tick: -1e9, seed: Math.random() * 100 });
        },
        /** What a blow brings shows once it has landed, ms from now. Returns it: every blow has its own */
        hold(u, ms) { const now = performance.now(), own = Object.values(u.status).filter((s) => !s.off && !s.held && s.t0 > now); for (const s of own) { s.held = true; s.t0 = now + ms; } return own; },
        /** It has landed */
        show(own) { const now = performance.now(); for (const s of own) if (!s.off && s.t0 > now) s.t0 = now; },
        off(u, key) { const s = u.status[key]; if (s && !s.off) s.off = performance.now(); },
        has(u, key) { const s = u.status[key]; return !!s && !s.off && performance.now() >= s.t0; },
        /** 0..1, easing in and out; 0 for good once it is over */
        level(u, key, now) {
            const s = u.status[key];
            if (!s || now < s.t0) return 0;
            if (!s.off && (now > s.until || u.hp <= 0)) s.off = Math.min(now, Math.max(s.until, s.t0));
            if (!s.off) return smooth(clamp((now - s.t0) / 260));
            const k = 1 - (now - s.off) / 420;
            if (k <= 0) { delete u.status[key]; return 0; }
            return smooth(k);
        },
        /** What shows on the body itself, { status: 0..1 }: what holds somebody first, then the newest, two at the most. The row of icons has them all */
        worn(u, now) {
            if (u.wornAt === now) return u.worn; const q = Math.min(1, ((now - (u.wornAt || now)) / 1000) * 7), first = (k) => ({ stunned: 3, silenced: 2, blinded: 2, rooted: 1 })[k] || 0; u.wornAt = now;
            const top = Object.keys(u.status).filter((k) => !u.status[k].off && now >= u.status[k].t0).sort((a, b) => first(b) - first(a) || u.status[b].t0 - u.status[a].t0).slice(0, 2), out = (u.worn = {});
            for (const k in u.status) { const s = u.status[k], to = top.includes(k) ? 1 : 0; if (now < s.t0) continue; if (s.see === undefined) s.see = to; else if (!s.off) s.see = Math.abs(to - s.see) < 0.02 ? to : s.see + (to - s.see) * q; out[k] = s.see; }
            return out;
        },
        /** An ability has landed */
        landed(u, id) {
            const rule = GameData.ability(id), set = Object.assign({}, INFLICTS[id]);
            if (rule && rule.dot && !Object.keys(set).some((k) => OVER_TIME[k])) set[rule.type === 'fire' ? 'burning' : rule.type === 'nature' ? 'corroded' : 'bleeding'] = rule.dot;
            for (const [key, s] of Object.entries(set)) Status.on(u, key, 1000 * ((rule && (OVER_TIME[key] ? rule.dot : rule.buff)) || s));
        },
        /** Flags and buff lists sent with a unit. d may be a full unit or a battle update */
        read(u, d, wait) {
            for (const [flag, key] of Object.entries(FROM_FLAG)) {
                if (d[flag]) Status.on(u, key, 1e7, wait); else Status.off(u, key);
            }
            if (!d.combatBuffMap) return;
            const live = {};
            for (const b of Object.values(d.combatBuffMap)) {
                const from = Object.keys(INFLICTS).find((id) => String(b.uniqueHrid || '').includes(id));
                const rule = FROM_BUFF[tail(b.typeHrid)], amount = (b.ratioBoost || 0) + (b.flatBoost || 0);
                const keys = from ? Object.keys(INFLICTS[from]).filter((k) => !OVER_TIME[k]) : rule && amount * rule[1] > 0 ? [rule[0]] : [];
                for (const k of keys) live[k] = Math.max(live[k] || 0, (b.duration || 0) / 1e6 || 1e4);
            }
            for (const key of new Set(Object.values(FROM_BUFF).map((r) => r[0]))) {
                if (live[key] === undefined) Status.off(u, key);
                else if (!Status.has(u, key) && !(u.status[key] && !u.status[key].off)) Status.on(u, key, live[key], wait);
            }
        },
    };

    // ───────────────────────── bodies ─────────────────────────
    /** A body by height, in units of its own 100×100 art, so effects can go round it instead of over it */
    function bodyShape(L, R, top, bottom, rim = []) {
        const at = (y) => { const i = clamp(Math.round(y / 2), 0, 49); return [L[i], R[i]]; };
        const sh = {
            top, bottom, h: bottom - top, rim,
            mid: (y) => { const [l, r] = at(clamp(y, top, bottom)); return (l + r) / 2; },
            half: (y) => { const [l, r] = at(clamp(y, top, bottom)); return Math.max(5, (r - l) / 2); },
            /** fx -1..1 across the body, fy 0..1 from head to foot */
            at: (fx, fy) => { const y = lerp(top, bottom, fy); return [sh.mid(y) + fx * sh.half(y), y]; },
        };
        sh.headY = top + sh.h * 0.17;
        sh.headHalf = Math.min(26, sh.half(sh.headY));
        sh.footHalf = clamp(Math.max(sh.half(bottom - sh.h * 0.06), sh.half(bottom - sh.h * 0.25) * 0.8), 12, 42);
        return sh;
    }
    /** The outline of a picture of n × n dots as closed lines, in body units: along every side between a full dot and an empty one, then smoothed */
    function contour(n, full) {
        const next = new Map(), side = (x, y, X, Y) => { const k = y * 100 + x; if (!next.has(k)) next.set(k, []); next.get(k).push(Y * 100 + X); }, out = [];
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (full(x, y)) { if (!full(x, y - 1)) side(x, y, x + 1, y); if (!full(x + 1, y)) side(x + 1, y, x + 1, y + 1); if (!full(x, y + 1)) side(x + 1, y + 1, x, y + 1); if (!full(x - 1, y)) side(x, y + 1, x, y); }
        for (const [k, to] of next)
            while (to.length) {
                const P = [];
                let at = k;
                do { P.push([at % 100, Math.floor(at / 100)]); at = next.get(at).pop(); } while (at !== k);
                if (P.length > 11)
                    out.push(P.map((_, i) => [0, 1].map(
                        (j) => [-2, -1, 0, 1, 2].reduce((s, d) => s + P[(i + d + P.length) % P.length][j], 0) * 0.4
                    )).filter((_, i) => i % 2));
            }
        return out;
    }
    /** x0, y0, size: where the picture sits in body units */
    function shapeOf(cv, x0 = 0, y0 = 0, size = 100) {
        const n = 50, t = document.createElement('canvas');
        t.width = t.height = n;
        const c = t.getContext('2d', { willReadFrequently: true });
        c.drawImage(cv, (x0 * n) / 100, (y0 * n) / 100, (size * n) / 100, (size * n) / 100);
        const d = c.getImageData(0, 0, n, n).data, l = [], r = [];
        let top = n, bottom = -1;
        for (let y = 0; y < n; y++) {
            l[y] = n; r[y] = -1;
            for (let x = 0; x < n; x++) if (d[(y * n + x) * 4 + 3] > 90) { l[y] = Math.min(l[y], x); r[y] = x; }
            if (r[y] >= 0) { top = Math.min(top, y); bottom = y; }
        }
        if (bottom < 0) return SHAPE0;
        const soft = (a, y) => { let s = 0, k = 0; for (let i = -3; i <= 3; i++) { const q = clamp(y + i, top, bottom); if (r[q] >= 0) { s += a[q]; k++; } } return k ? s / k : a === l ? 15 : 35; };
        const L = [], R = [];
        for (let y = 0; y < n; y++) { L[y] = soft(l, y) * 2; R[y] = (soft(r, y) + 1) * 2; }
        return bodyShape(L, R, top * 2, (bottom + 1) * 2, contour(n, (x, y) => x >= 0 && y >= 0 && x < n && y < n && d[(y * n + x) * 4 + 3] > 90));
    }
    const SHAPE0 = bodyShape(new Array(50).fill(28), new Array(50).fill(72), 12, 96);

    // ───────────────────────── effects layer ─────────────────────────
    // ───────────────────────── moments ─────────────────────────
    /**
     * Says on the page what is just being shown, at the instant it is seen, so that sound, vibration or another script can
     * join in. docs/moments.md lists the kinds. Nobody has to listen, and nothing here ever goes to the game.
     */
    const moment = (kind, detail) => { if (cfg.on) try { window.dispatchEvent(new CustomEvent('milky-way-animated', { detail: Object.assign({ kind }, detail) })); } catch (e) { /* a listener's fault is not ours */ } };

    // ───────────────────────── effects: tools ─────────────────────────
    /**
     * Flat shapes in a few tones, like the game's own art. They snap in, hold for a blink, then wear away to nothing: no blur, no slow
     * fade. Two layers: behind everybody and in front of everybody, so a ring or a flame can go round a body.
     */
    const FX = (() => {
        let list = [], queue = [], bits = [], quakes = [];
        const sunk = [0, 0]; // until when the bars of our side and of theirs lie behind what comes down on them
        let due = 0; // the moment a queued event was meant for: all it starts is timed from there, so a flash, its burst and its number share one frame
        const clock = () => due || performance.now(), hair = () => 1.4 / Math.max(1, window.devicePixelRatio || 1), many = (n) => Math.max(1, Math.round(n * power().n)), pick = (a) => a[(Math.random() * a.length) | 0], of = (r) => (Array.isArray(r) ? rnd(r[0], r[1]) : r);
        const outQuint = (t) => 1 - Math.pow(1 - clamp(t), 5), outBack = (t) => { const q = clamp(t) - 1; return 1 + 2.4 * q * q * q + 1.4 * q * q; };
        /** How far somebody has gone since now, on the way to a target or back from one: what has hit them goes along. Returns a function: [x, y] */
        const ride = (a) => { const at = () => [a.go[0], a.go[1] - (a.lift || 0) * (a.joints || !a.seat ? 1 : a.seat.w / 100)], p = at(); return () => { if (!a.seat) return [0, 0]; const q = at(); return [q[0] - p[0], q[1] - p[1]]; }; };
        /** Something drawn for a while. layer: 0 behind, 1 in front, 2 both (draw is then told which), 3 words, above it all. draw(c, q 0..1, age in ms, side). on: whom it belongs to and moves along with; of: the same for what is drawn from the body anyway */
        const add = (layer, wait, ms, draw, on, of) => { list.push({ layer, at: clock() + wait, ms, draw, go: on ? ride(on) : null, a: on || of || null }); };
        /** What lies in front of bodies is painted after all of them. So where another stands before its owner, it is cut out along the outline of that one. struck: a blow is seen in full though, whoever deals it */
        const behind = (c, a, struck) => { for (const o of a.before || []) if (!struck || !o.prey.includes(a)) { c.beginPath(); c.rect(-1e4, -1e4, 2e4, 2e4); for (const P of o.outline()) { P.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); } c.clip('evenodd'); } };
        const later = (ms, fn) => { queue.push([clock() + ms, fn]); };

        // ── shapes, one unit in size ──
        const S = {}, D = {
            star: 'M0 -1C.05 -.2 .2 -.05 1 0C.2 .05 .05 .2 0 1C-.05 .2 -.2 .05 -1 0C-.2 -.05 -.05 -.2 0 -1Z',
            leaf: 'M-1 0C-.5 -.6 .45 -.6 1 0C.45 .6 -.5 .6 -1 0Z', leaf2: 'M-1 0C-.5 .6 .45 .6 1 0Z',
            shard: 'M.05 -1.15L.5 -.2L.22 1L-.36 .55L-.46 -.35Z', shard2: 'M.05 -1.15L.5 -.2L.22 1L0 -.1Z',
            drop: 'M-1.25 0C-.55 -.1 -.2 -.6 .32 -.6A.6 .6 0 0 1 .32 .6C-.2 .6 -.55 .1 -1.25 0Z', drop2: 'M.16 -.36A.36 .36 0 0 1 .62 -.02A.5 .5 0 0 0 .16 -.36Z',
            plus: 'M-.3 -1H.3V-.3H1V.3H.3V1H-.3V.3H-1V-.3H-.3Z',
            chip: 'M-.85 -.5L.25 -.9L.95 .05L.25 .85L-.75 .55Z', chip2: 'M.25 -.9L.95 .05L.25 .85L.12 0Z',
            heart: 'M0 .95C-1.5 -.1 -.85 -1.15 0 -.45C.85 -1.15 1.5 -.1 0 .95Z', chev: 'M-1 .5L0 -.5L1 .5V1.05L0 .05L-1 1.05Z',
            ember: 'M0 -1L.62 0L0 1L-.62 0Z', dot: 'M-1 0A1 1 0 1 0 1 0A1 1 0 1 0 -1 0Z', moon: 'M.3 -.95A1 1 0 1 0 .3 .95A.8 .8 0 1 1 .3 -.95Z',
            head: 'M1 0L-.55 -.62L-.2 0L-.55 .62Z', head2: 'M1 0L-.2 0L-.55 .62Z',
            shield: 'M0 -1L.85 -.72V.02C.85 .55 .45 .86 0 1.05C-.45 .86 -.85 .55 -.85 .02V-.72Z', shield2: 'M0 -1L.85 -.72V.02C.85 .55 .45 .86 0 1.05Z',
            skull: 'M0 -1C.75 -1 1 -.5 1 -.05C1 .3 .78 .45 .6 .5V.95H-.6V.5C-.78 .45 -1 .3 -1 -.05C-1 -.5 -.75 -1 0 -1Z',
        }; for (const k in D) S[k] = new Path2D(D[k]);
        const stamp = (c, p, x, y, s, rot, fill, flat = 1) => { if (s <= 0.02) return; c.save(); c.translate(x, y); if (rot) c.rotate(rot); c.scale(s, s * flat); c.fillStyle = fill; c.fill(p); c.restore(); };
        /** Pieces shaded the way the game shades: light with one darker side */
        const PIECE = {
            star: (c, x, y, s, r, k) => { stamp(c, S.star, x, y, s * 1.35, r, k[2]); stamp(c, S.star, x, y, s * 0.8, r, k[0]); },
            leaf: (c, x, y, s, r, k) => { stamp(c, S.leaf, x, y, s, r, k[2]); stamp(c, S.leaf2, x, y, s, r, k[3]); },
            shard: (c, x, y, s, r, k) => { stamp(c, S.shard, x, y, s, r, k[1]); stamp(c, S.shard2, x, y, s, r, k[2]); },
            drop: (c, x, y, s, r, k) => { stamp(c, S.drop, x, y, s, r, k[2]); stamp(c, S.drop2, x, y, s, r, k[0]); },
            chip: (c, x, y, s, r, k) => { stamp(c, S.chip, x, y, s, r, k[1]); stamp(c, S.chip2, x, y, s, r, k[2]); },
            plus: (c, x, y, s, r, k) => { stamp(c, S.plus, x, y + s * 0.18, s, r, k[3]); stamp(c, S.plus, x, y, s, r, k[1]); },
            ember: (c, x, y, s, r, k) => { stamp(c, S.ember, x, y, s, r, k[2]); stamp(c, S.ember, x, y, s * 0.5, r, k[0]); },
            puff: (c, x, y, s, r, k) => { stamp(c, S.dot, x, y, s, 0, k[3]); stamp(c, S.dot, x - s * 0.1, y - s * 0.14, s * 0.84, 0, k[2]); },
            dot: (c, x, y, s, r, k) => { stamp(c, S.dot, x, y, s, 0, k[2]); stamp(c, S.dot, x - s * 0.25, y - s * 0.25, s * 0.36, 0, k[0]); },
            moon: (c, x, y, s, r, k) => { stamp(c, S.moon, x, y, s, r, k[2]); },
            heart: (c, x, y, s, r, k) => { stamp(c, S.heart, x, y, s, r, k[2]); },
        };
        const FLAT = { star: ['star', 1.35, 1], ember: ['ember', 1, 1], leaf: ['leaf', 1, 2], shard: ['shard', 1, 1], drop: ['drop', 1, 2], chip: ['chip', 1, 1], puff: ['dot', 1, 2], dot: ['dot', 1, 2] }; // pieces too small for two tones: shape, size, colour
        /** A band along a line, wide(0..1) either side of it. It is never drawn as a hairline: it gets fainter instead, and thread-like ends are left off */
        function band(c, P, wide, fill) {
            const N = P.length; if (N < 2) return; const W = []; let top = 0; for (let i = 0; i < N; i++) { const w = Math.max(0, wide(i / (N - 1))); W.push(w); if (w > top) top = w; } if (top < 0.05) return;
            const min = hair() * 0.5, k = top < min ? min / top : 1, thread = Math.min(min * 0.7, top * k * 0.3), keep = c.globalAlpha; let a = 0, b = N - 1; while (a < b - 1 && W[a] * k < thread && W[a + 1] * k < thread) a++; while (b > a + 1 && W[b] * k < thread && W[b - 1] * k < thread) b--;
            const L = [], R = [], n = b - a + 1;
            for (let i = a; i <= b; i++) {
                const p = P[Math.max(0, i - 1)], q = P[Math.min(N - 1, i + 1)], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1,
                    w = W[i] * k;
                L.push([P[i][0] - (dy / l) * w, P[i][1] + (dx / l) * w]);
                R.push([P[i][0] + (dy / l) * w, P[i][1] - (dx / l) * w]);
            }
            c.fillStyle = fill; if (k > 1) c.globalAlpha = keep / k; c.beginPath(); c.moveTo(L[0][0], L[0][1]);
            for (let i = 1; i < n - 1; i++) c.quadraticCurveTo(L[i][0], L[i][1], (L[i][0] + L[i + 1][0]) / 2, (L[i][1] + L[i + 1][1]) / 2);
            c.lineTo(L[n - 1][0], L[n - 1][1]); c.lineTo(R[n - 1][0], R[n - 1][1]);
            for (let i = n - 2; i > 0; i--) c.quadraticCurveTo(R[i][0], R[i][1], (R[i][0] + R[i - 1][0]) / 2, (R[i][1] + R[i - 1][1]) / 2);
            c.lineTo(R[0][0], R[0][1]); c.closePath(); c.fill(); if (k > 1) c.globalAlpha = keep;
        }
        const curve = (a, b, d, n = 16) => { const P = []; for (let i = 0; i < n; i++) { const t = i / (n - 1), u = 1 - t; P.push([u * u * a[0] + 2 * u * t * b[0] + t * t * d[0], u * u * a[1] + 2 * u * t * b[1] + t * t * d[1]]); } return P; };
        /** A cut: pointed at both ends, bowed a little. at: how much of its length has been drawn, thin: 1 whole … 0 gone */
        function cut(c, x, y, len, w, ang, bow, at, thin, cols) {
            // half of it is there at once
            if (thin <= 0 || at <= 0) return;
            const ux = Math.cos(ang), uy = Math.sin(ang), h = len / 2, a = [x - ux * h, y - uy * h], d = [x + ux * h, y + uy * h],
                m = [x - uy * bow, y + ux * bow], P = curve(a, m, d, 18).slice(0, Math.max(3, Math.round(18 * Math.max(0.5, at))));
            const lens = (k) => (t) => Math.sin(Math.PI * Math.pow(t, 0.8)) * w * 0.5 * k * thin; band(c, P, lens(1), cols[2]); band(c, P, lens(0.66), cols[1]); band(c, P, lens(0.34), cols[0]);
        }
        /** Part of a flat ring, thickest at `fat` of the way along it. ry: how tall it is for its width */
        function bow(c, x, y, r, ry, a0, a1, w, fill, fat = 0.62) {
            if (w <= 0.05 || r <= 0) return; const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) * 7)), P = []; for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); P.push([x + Math.cos(a) * r, y + Math.sin(a) * r * ry]); }
            band(c, P, (t) => w * 0.5 * (t < fat ? Math.sin((t / fat) * Math.PI * 0.5) : Math.cos(((t - fat) / (1 - fat)) * Math.PI * 0.5)), fill);
        }
        /** A whole ring, w wide. Not before it is wider than its own line: until then it would be a dot */
        function ring(c, x, y, rx, ry, w, fill, a0 = 0, a1 = TAU) {
            if (rx <= 0 || w <= 0.05 || (a1 - a0 >= TAU - 0.001 && w > rx * 0.72)) return; const min = hair(), keep = c.globalAlpha; if (w < min) { c.globalAlpha = keep * (w / min); w = min; } const k = Math.max(0, 1 - w / rx); c.fillStyle = fill; c.beginPath(); c.ellipse(x, y, rx, ry, 0, a0, a1);
            if (a1 - a0 >= TAU - 0.001) { c.moveTo(x + rx * k, y); c.ellipse(x, y, rx * k, ry * k, 0, a1, a0, true); } else { c.ellipse(x, y, rx * k, ry * k, 0, a1, a0, true); c.closePath(); } c.fill('evenodd'); c.globalAlpha = keep;
        }
        /** Spikes flying out of one point: together they are a star, then they part and thin out. dirs: [[angle, length], …] */
        function spikes(c, x, y, R, dirs, q, cols, fat = 0.17, edge = false) {
            const grow = 0.55 + 0.45 * outQuint(q * 3.4), gone = ramp(q, 0.3, 1), hole = gone * gone * 0.94; if (q >= 0.94) return;
            for (const [col, k, f] of edge ? [[cols[3], 1.1, 1.24], [cols[2], 0.96, 1], [cols[1], 0.74, 1], [cols[0], 0.48, 1]] : [[cols[2], 1, 1], [cols[1], 0.74, 1], [cols[0], 0.46, 1]]) {
                c.fillStyle = col; c.beginPath();
                for (const [a, l] of dirs) {
                    const r1 = R * l * k * grow * (1 + 0.25 * gone), r0 = Math.min(r1, R * l * hole),
                        w = Math.max(hair() * 0.6, R * fat * k * f * (1 - gone)), ux = Math.cos(a), uy = Math.sin(a), rw = r0 + (r1 - r0) * 0.16;
                    c.moveTo(x + ux * r0, y + uy * r0);
                    c.lineTo(x + ux * rw - uy * w, y + uy * rw + ux * w);
                    c.lineTo(x + ux * r1, y + uy * r1);
                    c.lineTo(x + ux * rw + uy * w, y + uy * rw - ux * w);
                    c.closePath();
                }
                c.fill(); if (gone < 0.5) { c.beginPath(); c.arc(x, y, R * 0.27 * k * f * grow * (1 - gone * 2), 0, TAU); c.fill(); }
            }
        }
        const around8 = (n, turn, uneven = 0.4) => Array.from({ length: n }, (_, i) => [turn + ((i + rnd(-0.2, 0.2)) / n) * TAU, i % 2 ? rnd(0.5, 0.5 + uneven * 0.5) : rnd(1 - uneven * 0.3, 1)]);
        /** A soft flat light: two plain discs */
        const halo = (c, x, y, r, col, k = 1) => { const keep = c.globalAlpha; c.fillStyle = col; c.globalAlpha = keep * 0.16 * k; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.globalAlpha = keep * 0.22 * k; c.beginPath(); c.arc(x, y, r * 0.64, 0, TAU); c.fill(); c.globalAlpha = keep; };
        /** An ice crystal standing on the ground. up: 0..1 */
        function crystal(c, x, y, w, h, lean, up, cols) {
            if (up <= 0.02) return; const H = h * up, l = lean * up, W = w * Math.min(1, up * 1.6) * 0.5, f = (col, ...p) => { c.fillStyle = col; c.beginPath(); p.forEach(([a, b], i) => (i ? c.lineTo(x + a, y + b) : c.moveTo(x + a, y + b))); c.closePath(); c.fill(); };
            f(cols[2], [-W, 0], [-W * 1.02 + l * 0.5, -H * 0.5], [l, -H], [W * 0.95 + l * 0.55, -H * 0.6], [W * 0.86, 0]);
            f(cols[1], [-W, 0], [-W * 1.02 + l * 0.5, -H * 0.5], [l, -H], [l * 0.6 + W * 0.12, -H * 0.42], [W * 0.05, 0]);
            f(cols[0], [-W * 1.02 + l * 0.5, -H * 0.5], [l, -H], [l * 0.6 - W * 0.42, -H * 0.4]);
            f(cols[3], [W * 0.95 + l * 0.55, -H * 0.6], [W * 0.86, 0], [W * 0.42, 0], [l * 0.55 + W * 0.55, -H * 0.5]);
        }
        /** Clouds as the game draws them: any number of lobes make one flat body, lit from above. B2: [[x, y, r], …] */
        function cloud(c, B2, cols, u) {
            const L = B2.filter((b) => b[2] > 1); if (!L.length) return; const body = new Path2D(), mean = L.reduce((t, b) => t + b[2], 0) / L.length; for (const [x, y, r] of L) { body.moveTo(x + r, y); body.arc(x, y, r, 0, TAU); }
            c.fillStyle = cols[3]; c.fill(body); c.save(); c.clip(body); for (const [col, d] of [[cols[2], 0.34], [cols[1], 0.98]]) { c.save(); c.translate(-mean * d * 0.34, -mean * d); c.fillStyle = col; c.fill(body); c.restore(); } c.restore();
        }

        /** One small cloud with a flat belly */
        const tuft = (c, x, y, r, cols, u) => cloud(c, [[x - 0.82 * r, y + 0.16 * r, 0.6 * r], [x, y - 0.22 * r, 0.92 * r], [x + 0.86 * r, y + 0.12 * r, 0.66 * r], [x + 0.1 * r, y + 0.32 * r, 0.62 * r]], cols, u);

        // ── loose pieces ──
        /** n pieces thrown from x, y. v: speed, dir and arc: where to, g: pull, drag, ms: life, s: size, shape, cols, on: the body they travel with; everything in card units */
        function spray(n, o) {
            if (cfg.bits === false) return; const u = o.u, now = clock() + (o.wait || 0), go = o.on ? ride(o.on) : null;
            for (let i = 0, m = o.exact ? n : many(n); i < m; i++) {
                const a = (o.dir === undefined ? rnd(0, TAU) : o.dir + rnd(-1, 1) * (o.arc === undefined ? 0.6 : o.arc)), v = of(o.v || [60, 140]) * u, r = of(o.r || 0) * u, ra = o.dir === undefined ? a : rnd(0, TAU);
                bits.push({
                    at: now + rnd(0, o.over || 0), ms: of(o.ms || [320, 560]), x: o.x + Math.cos(ra) * r, y: o.y + Math.sin(ra) * r * (o.flat || 1),
                    vx: Math.cos(a) * v, vy: Math.sin(a) * v * (o.flat || 1), g: (o.g || 0) * u, k: o.drag === undefined ? 3 : o.drag,
                    s: of(o.s || [2, 3.6]) * u * power().size, shape: Array.isArray(o.shape) ? pick(o.shape) : o.shape || 'star', cols: o.cols,
                    a: rnd(0, TAU), w: rnd(-1, 1) * (o.spin === undefined ? 7 : o.spin), layer: o.layer === undefined ? 1 : o.layer, floor: o.floor,
                    sway: o.sway ? rnd(0.6, 1) * o.sway * u : 0, u, go, of: o.on
                });
            }
        }
        function drawBits(c, now, layer) {
            let who = null; for (const b of bits) {
                if (b.layer !== layer) continue;
                const age = now - b.at;
                if (age < 0 || age >= b.ms) continue;
                const v = layer && b.of && b.of.before && b.of.before.length ? b.of : null;
                if (v !== who) { if (who) c.restore(); if (v) { c.save(); behind(c, v, true); } who = v; }
                const q = age / b.ms, t = age / 1000, e = b.k ? (1 - Math.exp(-b.k * t)) / b.k : t;
                let x = b.x + b.vx * e, y = b.y + b.vy * e + 0.5 * b.g * t * t;
                if (b.sway) x += Math.sin(t * 5 + b.a) * b.sway;
                const vx = b.vx * Math.exp(-b.k * t), vy = b.vy * Math.exp(-b.k * t) + b.g * t;
                let s = b.s * Math.min(1, 0.5 + age / 50) * (1 - q * q * q);
                if (s < 1.3) continue;
                let still = false;
                if (b.floor !== undefined && y > b.floor) { y = b.floor; still = true; }
                if (b.go) { const p = b.go(); x += p[0]; y += p[1]; }
                if (b.of && layer) { s *= clear(b.of, x, y, now); if (s < 1.3) continue; }
                if (b.shape === 'line') {
                    const l = Math.hypot(vx, vy) || 1, len = Math.min(l * 0.055, 26 * b.u) + s, w = Math.max(hair() * 0.6, s * 0.36), ux = vx / l,
                        uy = vy / l;
                    for (const [cl, k] of s < 4.4 ? [[b.cols[1], 1]] : [[b.cols[2], 1], [b.cols[0], 0.5]]) {
                        c.fillStyle = cl;
                        c.beginPath();
                        c.moveTo(x, y);
                        c.lineTo(x - ux * len * 0.3 - uy * w * k, y - uy * len * 0.3 + ux * w * k);
                        c.lineTo(x - ux * len, y - uy * len);
                        c.lineTo(x - ux * len * 0.3 + uy * w * k, y - uy * len * 0.3 - ux * w * k);
                        c.closePath();
                        c.fill();
                    }
                    continue;
                }
                const turn = b.shape === 'drop' ? Math.atan2(vy, vx) : b.shape === 'plus' || b.shape === 'heart' ? 0 : b.a + (still ? 0 : b.w * t),
                    flat = s < 3.1 && FLAT[b.shape];
                if (flat) stamp(c, S[flat[0]], x, y, s * flat[1], turn, b.cols[flat[2]]);
                else PIECE[b.shape](c, x, y, s, turn, b.cols);
            }
            if (who) c.restore();
        }

        /** 0 on somebody's eyes, 1 well clear of them: no loose piece may lie on an eye. r: how far it reaches itself, in units */
        function clear(a, x, y, now, r = 0) {
            if (!a.eyes || !a.skin || !a.seat) return 1; if (a.gazeAt !== now) { a.gazeAt = now; a.gaze = a.eyes.map(([x0, y0, x1, y1]) => [0.18, 0.82].map((v) => a.skin(lerp(x0, x1, v), lerp(y0, y1, v)))); }
            let far = 1e9; for (const [p, q] of a.gaze) { const dx = q.x - p.x, dy = q.y - p.y, t = clamp(((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1)); far = Math.min(far, Math.hypot(x - p.x - dx * t, y - p.y - dy * t)); } return ramp(far / a.u - r, 5, 11);
        }

        // ── where things are ──
        const foot = (a) => { const s = a.shape; return a.joints ? a.point(50 + (a.feet[0][0] + a.feet[1][0]) / 2, GROUND + 2) : a.point(lerp(s.mid(s.bottom), s.mid((s.top + s.bottom) / 2), 0.45), s.bottom - 1); };
        /** Somewhere on a body: fx -1..1 across, fy 0..1 from head to foot */
        const spot = (a, fx, fy) => { const q = a.shape.at(fx, fy); return a.point(q[0], q[1]); };
        const girth = (a, fy = 0.6) => { const s = a.shape, y = lerp(s.top, s.bottom, fy); return clamp(s.half(y) * Math.hypot(a.m[0], a.m[1]) / a.u, 14, 44); };
        const shake = (k) => { if (cfg.shake) quakes.push({ at: clock(), k: k * power().shake, s: Math.random() * 99 }); };
        function shaken(now) {
            let x = 0, y = 0;
            quakes = quakes.filter((q) => now - q.at < 260);
            for (const q of quakes) {
                const t = (now - q.at) / 260, a = q.k * (1 - t) * (1 - t);
                x += Math.sin((now - q.at) * 0.11 + q.s) * a;
                y += Math.cos((now - q.at) * 0.13 + q.s * 2) * a * 0.8;
            }
            return [x, y];
        }

        // ── what every blow has in common ──
        const SPARK = ['#ffffff', '#fff0b8', '#ffc247', '#c67a10']; // plain steel strikes a warm spark: it shows on any body
        /**
         * A blow lands. o: kind (slash, stab, smash, shot, fire, water, ice, nature, veil …), cols, dir: angle it came along, k: size, crit
         */
        function strike(a, p, o) {
            if (cfg.hits === false) return; const u = p.u, k = (o.k || 1) * power().size * (o.crit ? 1.25 : 1), cols = !o.cols || o.cols === COLORS.steel ? SPARK : o.cols, dir = o.dir === undefined ? 0 : o.dir, x = p.x, y = p.y;
            const star = (R, dirs, ms = 230, cl = cols, fat, wait = 0) => add(1, wait, ms, (c, q) => spikes(c, x, y, R * u * k, dirs, q, cl, fat, true), a), out = { r: [15, 22], wait: 45, on: a };
            if (o.crit) { // one long bright cross, there and gone
                const t = rnd(-0.2, 0.2);
                add(1, 0, 210, (c, q) => spikes(
                    c, x, y, 58 * u * k, [[t, 1], [t + Math.PI, 1], [t + Math.PI / 2, 0.62], [t - Math.PI / 2, 0.62]], q, COLORS.gold, 0.07
                ), a);
                hoop(x, y, 42 * k, 5, COLORS.gold[1], 260, 1, 45, u, 1, a, 0.6);
                spray(7, {
                    on: a, x, y, u, r: [16, 24], wait: 60, v: [120, 260], ms: [260, 460], s: [3, 4.6], shape: 'star', cols: COLORS.gold, drag: 4
                });
            }
            if (o.kind === 'slash') {
                const len = 62 * u * k, w = 9.5 * u * k, bend = (o.bend === undefined ? 7 : o.bend) * u * k; add(1, 0, 230, (c, q) => cut(c, x + Math.cos(dir) * q * 6 * u, y + Math.sin(dir) * q * 6 * u, len, w, dir, bend, outQuint(q * 4.5), 1 - ramp(q, 0.26, 1), cols), a);
                star(20, around8(6, dir, 0.6), 170); spray(6, { ...out, x, y, u, v: [110, 260], dir, arc: 0.55, ms: [200, 380], s: [2.6, 4.4], shape: 'line', cols, drag: 3.4 });
            } else if (o.kind === 'stab') {
                const L = 52 * u * k;
                add(1, 0, 210, (c, q) => {
                    const g = outQuint(q * 4), t = 1 - ramp(q, 0.25, 1),
                        P = [
                            [x - Math.cos(dir) * L * 0.62, y - Math.sin(dir) * L * 0.62], [x, y],
                            [x + Math.cos(dir) * L * 0.62 * g, y + Math.sin(dir) * L * 0.62 * g]
                        ];
                    for (const [cl, w] of [[cols[2], 1], [cols[1], 0.62], [cols[0], 0.3]])
                        band(c, curve(P[0], P[1], P[2], 12), (v) => Math.sin(Math.PI * Math.pow(v, 1.6)) * 5.4 * u * k * w * t, cl);
                }, a);
                add(1, 0, 240, (c, q) => { c.save(); c.translate(x, y); c.rotate(dir); ring(c, 0, 0, 6.5 * u * k * outCubic(q), 20 * u * k * outCubic(q), 4 * u * k * (1 - q), cols[1]); c.restore(); }, a);
                star(17, around8(6, dir, 0.7), 160); spray(7, { ...out, x, y, u, v: [130, 300], dir, arc: 0.34, ms: [180, 340], s: [2.6, 4.4], shape: 'line', cols, drag: 3.4 });
            } else if (o.kind === 'smash') {
                star(38, around8(11, rnd(0, 1), 0.7), 280, cols, 0.15); hoop(x, y, 36 * k, 6, cols[1], 250, 1, 30, u, 1, a, 0.6); spray(8, { ...out, r: [20, 28], x, y, u, v: [110, 260], ms: [220, 420], s: [2.8, 4.8], shape: 'line', cols, drag: 3.2 });
            } else if (o.kind === 'shot') {
                star(23, around8(7, dir + Math.PI, 0.7), 190); spray(6, { ...out, x, y, u, v: [100, 240], dir: dir + Math.PI, arc: 0.75, ms: [200, 360], s: [2.4, 4], shape: 'line', cols, drag: 3.4 });
            } else { // magic: each element breaks in its own way
                const piece = {
                    fire: 'ember', water: 'drop', ice: 'shard', nature: 'leaf', poison: 'dot', life: 'drop', holy: 'plus', smoke: 'puff',
                    gold: 'star', blood: 'star'
                }[o.kind] || 'star';
                if (!o.soft) { star(30, around8(9, rnd(0, 1), 0.6), 250); hoop(x, y, 34 * k, 5.5, cols[1], 280, 1, 25, u, 1, a, 0.6); }
                if (piece !== 'puff')
                    spray(8, {
                        ...out, r: o.soft ? [22, 32] : [18, 26], x, y, u, v: o.soft ? [150, 300] : [70, 190], ms: [360, 640],
                        s: piece === 'leaf' ? [4.8, 7] : piece === 'shard' ? [4.2, 6.6] : [3.6, 5.6], shape: piece, cols,
                        g: piece === 'drop' || piece === 'shard' ? 330 : piece === 'ember' ? -40 : 60, drag: 2.6
                    });
            }
        }
        /** A ring running outwards. from: how large it is at the start, for one round a flash, which must not cross its white core */
        const hoop = (x, y, r, w, col, ms, layer = 1, wait = 0, u = 1, flat = 1, on = null, from = 0) => add(layer, wait, ms, (c, q) => { const e = lerp(from, 1, outCubic(q)), W = w * u * (1 - Math.pow(q, 1.7)); if (W > 1.4) ring(c, x, y, r * u * e, r * u * e * flat, W, col); }, on);
        /** Dust kicked up at somebody's feet. way: -1 back, 1 forward, 0 both */
        function dust(a, k = 1, way = 0) {
            if (cfg.bits === false || !a.seat) return; const f = foot(a), D = ['#ffffff', '#c9cbe6', '#9b9dc4', '#6c6e99'];
            for (const s of way ? [-way] : [-1, 1]) spray(3 * k, { x: f.x + s * (a.bust ? a.shape.half(97) * 0.8 : 8) * f.u, y: f.y, u: f.u, v: [40, 95], dir: s > 0 ? -0.35 : Math.PI + 0.35, arc: 0.3, ms: [260, 420], s: [3, 5.4], shape: 'puff', cols: D, drag: 5, g: -26, layer: 0 });
        }
        /** It went wide: air where the target was */
        function whiff(p, dir) {
            const x = p.x, y = p.y, u = p.u;
            for (const [o, l] of [[-9, 1], [2, 1.3], [12, 0.8]])
                add(1, Math.abs(o) * 2, 220, (c, q) => {
                    const s = outCubic(q) * 34 * u * dir, L = 22 * l * u * Math.sin(Math.PI * clamp(q * 1.1));
                    band(
                        c, [[x + s - L, y + o * u], [x + s, y + o * u], [x + s + L * 0.4, y + o * u]], (t) => Math.sin(Math.PI * t) * 1.5 * u,
                        '#dde2f8'
                    );
                });
        }

        /** Somebody goes down: what is left of them blows away */
        function slain(a) {
            if (!cfg.fx || cfg.bits === false || !a.seat) return; const p = a.centre(), f = foot(a), mix = (k) => 'rgb(' + (a.fur || [0.8, 0.82, 0.95]).map((v) => Math.round(clamp(k > 0 ? lerp(v, 1, k) : v * (1 + k)) * 255)).join() + ')', cols = [mix(0.7), mix(0.35), mix(0), mix(-0.35)];
            hoop(f.x, f.y, 46, 7, '#dde2f8', 420, 0, 90, p.u, 0.3, a);
            // a hero just drops: dust where the body lands
            if (a.rig) {
                for (const s of [-1, 1])
                    spray(3, {
                        on: a, wait: 560, x: p.x + s * 30 * p.u, y: f.y, u: p.u, v: [30, 80], dir: s > 0 ? -0.35 : Math.PI + 0.35, arc: 0.3,
                        ms: [260, 420], s: [3, 5.4], shape: 'puff', cols: ['#ffffff', '#c9cbe6', '#9b9dc4', '#6c6e99'], drag: 5, g: -26, layer: 0
                    });
                return;
            }
            spray(12, { on: a, x: p.x, y: p.y, u: p.u, wait: 120, over: 260, v: [30, 95], dir: -Math.PI / 2, arc: 1.1, ms: [460, 820], s: [3.4, 6.6], r: [4, 28], shape: ['chip', 'ember'], cols, g: -50, drag: 1.6 });
        }

        // ── the path of a blade ──
        /** How strongly somebody's weapon shines, from level 5 on, else 0 */
        const force = (a) => { const g = a.rig && !a.rig.tool && cfg.glow !== 'off' && a.rig.glow.weapon; return g && g.tier.lv >= 5 ? g.tier.k : 0; };
        /** A blow with a weapon that shines has the colour of its level, as a theme of its own. One made of fire, ice and the like keeps that */
        const theme = (a, e) => { if (!force(a) || !/^(steel|blood|wind|gold)$/.test(e)) return e; const { tier } = a.rig.glow.weapon; return tier.prism ? 'lit' + (Math.floor(clock() / 1000) % HUES.length) : 'lit_' + TIERS.find((t) => tier.lv >= t[0])[0]; };
        /** The colours of a swing: the ability's own, else what the weapon's enhancement shines in, else steel */
        const edge = (a) => COLORS[a.dye] || COLORS.steel;
        /** Speed lines behind somebody running in */
        function rush(c, a, now) {
            const v = Math.abs(a.speed || 0) / a.u; if (!a.trip || v < 6) return; const k = ramp(v, 6, 16), dir = Math.sign(a.speed), u = a.u;
            for (let i = 0; i < 4; i++) {
                const p = spot(a, -dir * 0.5, 0.2 + i * 0.22), L = (26 + ((i * 7.3 + now * 0.09) % 11) * 2.4) * k * u,
                    x = p.x - dir * (6 + i % 2 * 7) * u;
                band(
                    c, [[x, p.y], [x - dir * L * 0.4, p.y], [x - dir * L, p.y]], (t) => (1 - t) * 1.5 * u * k * Math.min(1, t * 8 + 0.2),
                    i % 2 ? '#98a7e9' : '#dde2f8'
                );
            }
        }

        // ── every frame ──
        function run(now) {
            for (let n = 0; n < 500 && queue.length; n++) {
                let k = -1;
                for (let i = 0; i < queue.length; i++) if (queue[i][0] <= now && (k < 0 || queue[i][0] < queue[k][0])) k = i;
                if (k < 0) return;
                const e = queue.splice(k, 1)[0];
                due = Math.max(e[0], now - 60);
                try { e[1](); } catch (x) { console.error(TAG, x); }
                due = 0;
            }
        }
        function shadow(c, a, now) {
            if (a.fall >= 1 && !a.joints || a.sunk) return;
            const f = foot(a), s = a.shape, high = Math.max(0, a.joints ? a.air : a.lift || 0) / a.u,
                down = a.joints && a.fall ? smooth(ramp(a.fall, 0.2, 0.58)) : 0,
                w = (a.grown === undefined ? 1 : a.grown) * (
                    a.joints ? lerp(22, 40, down) : clamp(s.footHalf * Math.hypot(a.m[0], a.m[1]) / a.u, 16, 36)
                ) * (1 - clamp(high / 190, 0, 0.55)),
                fly = a.airborne ? 5 : 0;
            let y = f.y + (a.joints ? a.air : (a.lift || 0) * (a.m[3] ? 1 : 0));
            c.fillStyle = a.fall ? `rgba(10,11,24,${0.42 * (1 - a.fall * 0.7)})` : 'rgba(10,11,24,.42)'; if (down) { f.x = lerp(f.x, a.centre().x, down); y = lerp(y, a.seat.y + ((GROUND + 2 + M) * a.seat.w) / BOX + a.go[1], down); } // under the body, once that lies there
            c.beginPath(); c.ellipse(f.x, y + (1.5 + fly) * f.u, w * f.u, w * 0.2 * f.u, 0, 0, TAU); c.fill();
        }
        function layer(c, now, side) {
            for (const e of list) {
                if (e.layer !== side && (e.layer !== 2 || side === 3)) continue;
                const age = now - e.at;
                if (age < 0 || age >= e.ms) continue;
                c.save();
                if (side && side < 3 && e.a) behind(c, e.a, true);
                if (e.go) { const [x, y] = e.go(); if (x || y) c.translate(x, y); }
                try { e.draw(c, age / e.ms, age, side); } catch (x) { e.ms = 0; console.error(TAG, x); }
                c.restore();
            }
            if (side < 2) drawBits(c, now, side);
        }
        function under(c, now, cast) {
            for (const { actor: a } of cast) shadow(c, a, now);
            if (cfg.fx) for (const u of cast) FX.aura && FX.aura(c, now, u, 0);
            layer(c, now, 0);
        }
        function over(c, now, cast) {
            if (cfg.fx) for (const u of cast) { const a = u.actor; if (a.trip && cfg.trails !== false) rush(c, a, now); if (FX.aura) FX.aura(c, now, u, 1); }
            layer(c, now, 1); layer(c, now, 3);
            list = list.filter((e) => now - e.at < e.ms); bits = bits.filter((b) => now - b.at < b.ms); if (bits.length > 900) bits.splice(0, bits.length - 900);
        }
        return {
            /** Something falls on this one, or bursts there: for so long all the bars on that side are behind it */
            sink(u, ms) { const i = u.isPlayer ? 0 : 1; sunk[i] = Math.max(sunk[i], clock() + ms); }, under_(u, now) { return now < sunk[u.isPlayer ? 0 : 1]; },
            add, later, run, edge, force, theme, get now() { return clock(); }, under, over, shaken, shake, dust, whiff, strike, spray, hoop, slain,
            wipe() { list = []; bits = []; quakes = []; queue = []; settle(); Work.stale(); }, get count() { return list.length + bits.length; }, get busy() { return queue.length; },
            kit: { S, D, PIECE, stamp, band, curve, cut, bow, ring, spikes, around8, halo, crystal, cloud, tuft, spray, foot, spot, girth, hoop, hair, outQuint, outBack, add, many, tongue, ride, behind, clear },
        };
    })();

    // ───────────────────────── effects: abilities ─────────────────────────
    (() => {
        const { S, PIECE, stamp, band, curve, cut, bow, ring, spikes, around8, halo, crystal, cloud, tuft, spray, foot, spot, girth, hoop, outQuint, outBack, add, many, hair, ride } = FX.kit, outSine = (t) => Math.sin((t * Math.PI) / 2), strike = FX.strike, size = () => power().size;
        const KIND = { fire: 'fire', water: 'water', ice: 'ice', nature: 'nature', poison: 'poison', life: 'life', holy: 'holy', smoke: 'smoke' }, far = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
        /** Of a wave along the ground, which gathers speed: when it sets out and how long it takes at most. gets: when it is so far, front: how far it is by then */
        const WAVE = { blast: [50, 330], surge: [80, 310], taunt: [70, 440] }, gets = (kind, d) => WAVE[kind][0] + WAVE[kind][1] * (1 - Math.exp(-Math.max(0, d) / 480)), front = (kind, age) => -480 * Math.log(1 - clamp((age - WAVE[kind][0]) / WAVE[kind][1], 0, 0.99));
        /** A flare climbs into the sky before its meteor falls out of it. What is drained flows home */
        const climb = (d) => clamp(d / 1.5, 200, 300), FALL = 350, SIP = 440;
        /** ms from letting go to landing */
        function eta(kind, from, to) {
            if (WAVE[kind]) return gets(kind, from && to ? Math.abs(to.x - from.x) / (to.u || 1) : 0); const d = from && to ? far(from, to) / (to.u || 1) : 0;
            switch (kind) {
                case 'arrow':
                return clamp(d / 1.9, 70, 230);
                case 'orb':
                case 'ice':
                case 'leaves':
                return clamp(d / 1.35, 110, 320);
                case 'rain':
                return 240;
                case 'meteor':
                return climb(d) + FALL;
                case 'spring':
                case 'vines':
                case 'cloud':
                return clamp(d / 1.25, 160, 360);
                case 'drain':
                return clamp(d / 1.9, 110, 230);
                case 'sip': // and what it takes is back with whoever drains
                return SIP;
                default:
                return 0;
            }
        }
        /** The same for one target: worked out when the thing is let go, so that the burst and the blow it stands for share one frame */
        const when = (kind, from, t) => (t.eta === undefined ? eta(kind, from, t.p) : t.eta);
        /** Whoever goes down takes along what is wound round them. 1 … 0 */
        const still = (a) => 1 - ramp(a.fall || 0, 0.02, 0.34);
        /** The rows somebody's targets stand in. at(d): the spot so far on along that row's own floor; back: there is another row nearer to us */
        function lanes(o, T, dir, x0) {
            const g = foot(o.caster.a), u = T.length ? foot(T[0].a).u : g.u, R = [];
            for (const t of T) {
                const f = foot(t.a), d = ((f.x - x0) * dir) / u, r = R.find((e) => Math.abs(e.y - f.y) < 60 * u);
                if (!r) R.push({ y: f.y, L: d });
                else if (d > r.L) { r.L = d; r.y = f.y; }
            }
            if (!R.length) R.push({ y: g.y, L: 150 });
            const low = Math.max(...R.map((r) => r.y)); for (const r of R) { r.L = Math.max(r.L, 30); r.back = r.y < low - 30 * u; r.at = (d) => [x0 + dir * d * u, lerp(g.y, r.y, smooth(clamp(d / Math.min(130, r.L * 0.7))))]; } return { u, R };
        }
        /** Not on its own card just now, but over at somebody else's */
        const away = (a) => !!a.trip && Math.hypot(a.go[0], a.go[1]) > 26 * a.u;
        const rand = (n, f) => Array.from({ length: n }, (_, i) => f(i)),
            onto = (P, q) => {
                const i = clamp(q) * (P.length - 1), a = Math.floor(i), b = Math.min(P.length - 1, a + 1), t = i - a;
                return [
                    lerp(P[a][0], P[b][0], t), lerp(P[a][1], P[b][1], t),
                    Math.atan2(P[b][1] - P[Math.max(0, a - (a === b ? 1 : 0))][1], P[b][0] - P[Math.max(0, a - (a === b ? 1 : 0))][0])
                ];
            };
        /** The last stretch of a path, newest first */
        const tailOf = (P, q, len, n = 12) => rand(n, (i) => { const [x, y] = onto(P, q - (len * i) / (n - 1)); return [x, y]; });
        /** Who is in the way of something thrown at a target. hide: stretches where it passes behind somebody, lift: how much higher it has to go */
        function between(from, t) {
            const out = { lift: 0, hide: [] }, team = t.u && t.a && t.a.seat && !t.miss ? (t.u.isPlayer ? battle.players : battle.monsters) : []; if (!team.length) return out; const g = foot(t.a).y;
            for (const v of team) {
                const a = v.actor; if (v === t.u || !a || !a.seat || !a.live || a.fall >= 1 || !Stage.placed(v)) continue; const m = a.centre(), u = m.u, q = (m.x - from.x) / (t.p.x - from.x || 1), w = (girth(a) + 9) * u; if (q < 0.06 || q > 0.94 || Math.abs(t.p.x - m.x) < w * 0.7) continue;
                const y = lerp(from.y, t.p.y, q), top = spot(a, 0, 0).y - 9 * u, f = foot(a).y; if (y < top || y > f + 6 * u) continue; if (f > g + 8 * u) out.hide.push([m.x - w, m.x + w]); else out.lift = Math.max(out.lift, (y - top) / (2 * q * (1 - q)));
            }
            out.lift = Math.min(out.lift, 260 * t.p.u); return out;
        }
        /** Send something from a to b on a bow, after the target if that one moves. draw(c, tail, x, y, angle, q, age, gone, side, at), at(q): any place on its way. miss: it sails past */
        function flight(from, t, lift, ms, dir, draw, o = {}) {
            const way = between(from, t), u = t.p.u, a = [from.x, from.y],
                b = t.miss ? [t.p.x + dir * 80 * u, t.p.y - 34 * u] : [t.p.x + (o.dx || 0) * u, t.p.y + (o.dy || 0) * u],
                P = curve(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - Math.max(lift, way.lift)], b, 40), all = t.miss ? ms * 1.35 : ms,
                after = o.after || 130, go = t.a ? ride(t.a) : null;
            const now = () => { const d = go && go(); return d && (d[0] || d[1]) ? P.map(([x, y], i) => { const w = Math.pow(i / (P.length - 1), 1.4); return [x + d[0] * w, y + d[1] * w]; }) : P; };
            add(way.hide.length ? 2 : 1, o.wait || 0, all + after, (c, q0, age, side) => {
                if (way.hide.length) {
                    c.beginPath();
                    if (side) c.rect(-1e4, -1e4, 2e4, 2e4);
                    for (const [x0, x1] of way.hide) c.rect(x0, -1e4, x1 - x0, 2e4);
                    c.clip('evenodd');
                }
                const q = clamp(age / all), gone = clamp((age - all) / after), len = (o.len || 0.34) * (1 - gone), W = now(),
                    [x, y, ang] = onto(W, q);
                draw(c, len > 0.01 ? tailOf(W, q, Math.min(len, q)) : null, x, y, ang, q, age, gone, side, (v) => onto(W, v));
            });
            P.hide = way.hide; return P;
        }
        /** A round, heavy ball of water that never quite holds still. sag: how far its weight draws it out below */
        function water(c, x, y, r, t, cols, sag = 0) {
            const w = t * 0.0062;
            for (const [col, s] of [[cols[3], 1.1], [cols[2], 0.96]]) {
                c.fillStyle = col;
                c.beginPath();
                for (let i = 0; i < 28; i++) {
                    const an = (i / 28) * TAU, R = r * s * (1 + 0.045 * Math.sin(an * 3 + w) + 0.03 * Math.sin(an * 2 - w * 1.6));
                    c.lineTo(x + Math.cos(an) * R * (1 - sag * 0.6), y + Math.sin(an) * R * (1 + sag));
                }
                c.closePath();
                c.fill();
            }
            band(c, rand(9, (i) => { const an = 0.5 + (i / 8) * 2.1 + Math.sin(w) * 0.2; return [x + Math.cos(an) * r * 0.68, y + Math.sin(an) * r * 0.7]; }), (v) => r * 0.13 * Math.sin(Math.PI * v), cols[1]);
            stamp(c, S.dot, x - r * 0.32, y - r * 0.36, r * 0.3, 0, cols[1]); stamp(c, S.dot, x - r * 0.36, y - r * 0.42, r * 0.17, 0, cols[0]);
        }
        /** A burning, dripping or glowing ball with its tail */
        function comet(c, tail, x, y, r, cols, now, gone, wave = 0.2, flat = 1) {
            if (tail) for (const [col, k] of [[cols[3], 1.12], [cols[2], 0.92], [cols[1], 0.56]]) band(c, tail, (t) => r * k * Math.pow(1 - t, 0.75) * (1 + wave * Math.sin(t * 15 - now * 0.045) * t * 2), col);
            const s = 1 - gone; if (s <= 0) return; for (const [col, k, d] of [[cols[3], 1.12, 0], [cols[2], 0.95, 0], [cols[1], 0.66, 0.08], [cols[0], 0.36, 0.14]]) stamp(c, S.dot, x + d * r, y - d * r, r * k * s, 0, col, flat);
        }
        /** An arrow, tip at x, y */
        function arrow(c, x, y, ang, k, cols, len = 27, buried) {
            c.save(); c.translate(x, y); c.rotate(ang); c.scale(k, k); const f = (col, ...p) => { c.fillStyle = col; c.beginPath(); p.forEach(([a, b], i) => (i ? c.lineTo(a, b) : c.moveTo(a, b))); c.closePath(); c.fill(); };
            if (buried) {
                f('#a87245', [-len, -1.3], [0, -1.3], [0, 0], [-len, 0]);
                f('#7d5230', [-len, 0], [0, 0], [0, 1.3], [-len, 1.3]);
                f(cols[1], [-len - 4, -5], [-len + 6, -5], [-len + 9.5, 0], [-len, 0]);
                f(cols[2], [-len - 4, 5], [-len + 6, 5], [-len + 9.5, 0], [-len, 0]);
                c.restore();
                return;
            }
            f('#a87245', [-len, -1.05], [-5, -1.05], [-5, 0], [-len, 0]);
            f('#7d5230', [-len, 0], [-5, 0], [-5, 1.05], [-len, 1.05]);
            f(cols[1], [-len - 3, -4.4], [-len + 5, -4.4], [-len + 8.5, 0], [-len, 0]);
            f(cols[2], [-len - 3, 4.4], [-len + 5, 4.4], [-len + 8.5, 0], [-len, 0]);
            f('#ffffff', [2, 0], [-8.5, -4.6], [-6, 0]);
            f(cols[2], [2, 0], [-6, 0], [-8.5, 4.6]);
            c.restore();
        }
        /** Pushed into somebody: stays with the body for a moment, then draws itself out of sight */
        function lodged(a, ang, k, cols, wait, ms = 460, fx = rnd(-0.35, 0.15), fy = rnd(0.42, 0.62)) {
            add(1, wait, ms, (c, q, age) => {
                const p = spot(a, fx, fy), s = 1 - ramp(q, 0.78, 1);
                arrow(
                    c, p.x + Math.cos(ang) * 5 * p.u, p.y + Math.sin(ang) * 5 * p.u, ang + Math.sin(age * 0.09) * 0.12 * Math.exp(-age / 90),
                    k * p.u * s, cols, 15, true
                );
            }, null, a);
        }
        /** Flames standing in a ring round somebody's feet: the far ones behind, the near ones in front */
        function fires(a, n, r, h, ms, wait, cols, o = {}) {
            const seeds = rand(n, () => [rnd(0, 9), rnd(0.7, 1.15)]);
            add(2, wait, ms, (c, q, age, side) => {
                const f = o.at || foot(a), u = f.u, up = Math.min(1, q * 7) * (1 - ramp(q, 0.55, 1)),
                    R = r * u * (0.55 + 0.45 * outCubic(clamp(q * 2.4)));
                seeds.forEach(([s, k], i) => {
                    const ang = (i / n) * TAU + s * 0.05, y = Math.sin(ang);
                    if ((y >= 0 ? 1 : 0) !== side) return;
                    const H = h * u * k * up * (0.8 + 0.2 * Math.sin(age * 0.02 + s));
                    if (H > 1) FX.kit.tongue(c, f.x + Math.cos(ang) * R, f.y + y * R * 0.28, H * 0.34, H, age, s, cols);
                });
            }, null, o.at ? null : a);
        }
        /** Crosses that climb one after the other on both sides of somebody, wide of the face */
        function crosses(a, n) {
            const g = Math.max(17, girth(a) * 1.05), L = rand(many(n), (i) => ({ d: i % 2 ? 1 : -1, t0: i * 78 + rnd(0, 24), ms: rnd(600, 740), x: g + rnd(0, 4) + (i % 4 > 1 ? 9 : 0), out: rnd(8, 13), low: rnd(3, 11), up: rnd(58, 76), s: [5.4, 3.7, 4.5][Math.floor(i / 2) % 3], w: rnd(0, TAU) }));
            add(1, 0, n * 78 + 780, (c, q, age) => {
                const f = foot(a), u = f.u, k = still(a);
                for (const p of L) {
                    const t = (age - p.t0) / p.ms;
                    if (t <= 0 || t >= 1) continue;
                    PIECE.plus(
                        c, f.x + (p.d * (p.x + p.out * smooth(t)) + Math.sin(p.w + t * 7) * 1.3) * u, f.y - (p.low + p.up * Math.pow(t, 0.86)) * u,
                        p.s * u * outBack(clamp(t * 6)) * (1 - ramp(t, 0.7, 1)) * k, 0, COLORS.holy
                    );
                }
            }, null, a);
        }
        /** Cracks in the ground, and what is thrown up from them */
        function cracks(a, k, cols) {
            const f = foot(a), u = f.u,
                L = away(a) ? [] : rand(7, (i) => {
                    const an = (i / 7) * TAU + rnd(-0.25, 0.25), l = rnd(26, 46) * k, P = [[0, 0]];
                    let r = 0, b = an;
                    while (r < l) { r += rnd(7, 12); b = an + rnd(-0.35, 0.35); P.push([Math.cos(b) * r, Math.sin(b) * r * 0.32]); }
                    return P;
                });
            add(0, 0, 900, (c, q) => {
                const g = outQuint(q * 5), w = 1 - ramp(q, 0.62, 1);
                c.translate(f.x, f.y);
                c.scale(u, u);
                for (const [col, d, k2] of [['#0c0d1c', 0, 1], [cols[2], -0.9, 0.42]])
                    for (const P of L) {
                        const m = Math.max(2, Math.ceil(P.length * g));
                        band(c, P.slice(0, m).map(([x, y]) => [x, y + d]), (t) => (1 - t) * 2.5 * w * k2 + 0.15 * w, col);
                    }
            });
            for (const s of [-1, 1])
                spray(3.5 * k, {
                    on: a, x: f.x + s * 44 * u, y: f.y, u, wait: 60, v: [150 * k, 240 * k], dir: -Math.PI / 2 + s * 0.3, arc: 0.34, g: 640, drag: 0.8,
                    ms: [420, 620], s: [4.8, 7.6], r: [0, 12], flat: 0.5, shape: 'chip', cols: ['#ffffff', '#8b8db4', '#565981', '#33355a'],
                    floor: f.y + 2 * u
                });
        }
        const pool = (a, r, w, col, ms, wait = 0) => { const f = foot(a); hoop(f.x, f.y, r, w, col, ms, 0, wait, f.u, 0.3, a); };
        /** Armour giving way: a shield that splits, beside the head, on the side away from the enemy */
        function breach(a, wait = 0) {
            const where = () => { const d = a.rig ? -1 : 1, p = spot(a, d * 0.9, 0.2), far2 = d * 13 * p.u; return { x: p.x + far2, y: p.y - 2 * p.u, u: p.u }; };
            add(1, wait, 680, (c, q) => {
                const p = where(), u = p.u, s = 13 * u * outBack(q * 6) * (1 - ramp(q, 0.75, 1)), o = ramp(q, 0.24, 0.95), g = o * o * 16 * u;
                for (const [d, col, edge] of [[-1, '#dde2f8', '#98a7e9'], [1, '#98a7e9', '#546ddb']]) {
                    c.save();
                    c.translate(p.x + d * o * 9 * u, p.y + g);
                    c.rotate(d * o * 0.55);
                    c.beginPath();
                    if (d < 0) {
                        c.moveTo(-40 * u, -40 * u);
                        c.lineTo(0, -40 * u);
                        c.lineTo(-0.1 * s, -0.45 * s);
                        c.lineTo(0.16 * s, -0.12 * s);
                        c.lineTo(-0.14 * s, 0.3 * s);
                        c.lineTo(0, 40 * u);
                        c.lineTo(-40 * u, 40 * u);
                    } else {
                        c.moveTo(40 * u, -40 * u);
                        c.lineTo(0, -40 * u);
                        c.lineTo(-0.1 * s, -0.45 * s);
                        c.lineTo(0.16 * s, -0.12 * s);
                        c.lineTo(-0.14 * s, 0.3 * s);
                        c.lineTo(0, 40 * u);
                        c.lineTo(40 * u, 40 * u);
                    }
                    c.clip();
                    stamp(c, S.shield, 0, 0, s, 0, edge);
                    stamp(c, S.shield, 0, 0, s * 0.8, 0, col);
                    c.restore();
                }
            }, null, a);
            add(1, wait + 130, 200, (c, q) => { const p = where(); spikes(c, p.x, p.y, 21 * p.u, SHARDS, q, COLORS.steel); }, null, a);
        }
        const SHARDS = around8(8, 0.3);
        /** One great sweep that passes in front of everyone it hits, one for each row they stand in. first: whom the weapon itself has struck; there the trace of the weapon runs on into the sweep */
        function scythe(all, dir, cols, w = 15, tilt = 0.17, ms = 270, first = null) {
            const rows = []; for (const t of all) { const y = foot(t.a).y, r = rows.find((e) => Math.abs(e.y - y) < 60 * t.p.u); if (r) r.T.push(t); else rows.push({ y, T: [t] }); } rows.forEach(({ T }, n) => {
            // chest high
            const xs = T.map((t) => t.p.x), u = T[0].p.u, on = T.length > 1 && T.includes(first), lone = T.length < 2 && w > 11,
                gap = (side) => (lone ? 75 : on && side === -dir ? 0 : 44) * u /* a sweep past only one is still a sweep */,
                x0 = Math.min(...xs) - gap(-1), x1 = Math.max(...xs) + gap(1), cx = (x0 + x1) / 2, r = (x1 - x0) / 2,
                up = on ? first.p.y - T.reduce((s, t) => s + (t === first ? 0 : t.p.y), 0) / (T.length - 1) : 0,
                lean = on ? -clamp(up + 4 * u, 8 * u, 26 * u) / r /* it rises to the others */ : lone ? 0.3 : tilt,
                y = on ? first.p.y : T.reduce((s, t) => s + t.a.centre().y, 0) / T.length + 7 * u - r * lean;
            add(1, n * 50, ms, (c, q) => {
                const h = outQuint(q * 2.6), t = Math.pow(ramp(q, 0.12, 1), 1.4), from = Math.PI * 1.06, to = -Math.PI * 0.06,
                    a0 = lerp(from, to, t * 0.96), a1 = lerp(from, to, h), W = w * u * size() * (1 - ramp(q, 0.5, 1) * 0.75);
                c.translate(cx, y);
                c.scale(dir, 1);
                for (const [col, k, d] of [[cols[2], 1, 0], [cols[1], 0.62, 1.5], [cols[0], 0.28, 2.6]])
                    bow(c, 0, d * u, r, lean, a0, a1, W * k, col, 0.72);
            }); });
        }

        /** What flies is as large as whoever is larger, them or us: a creature's picture is smaller than a hero's */
        const large = (o, t) => Math.max(t.p.u, o.caster.a.u);
        /** What flies high passes in front of the bars on both sides */
        const above = (o, t, ms) => { FX.sink(o.caster.u, ms); FX.sink(t.u, ms + 60); };
        /** Where somebody stands on the ground, whatever they do in the air */
        const ground = (a) => { const f = foot(a); return { x: f.x, y: f.y + (a.joints ? a.air : a.lift || 0), u: f.u }; };
        const seeded = (n) => { const x = Math.sin(n * 91.7) * 43758.5453; return x - Math.floor(x); };
        /**
         * A root that races through the ground from s to somebody's feet: it breaks the soil open, arches out of it again and again, and
         * throws up earth and leaves. Once it is there it sinks back, from its far end on. Behind whoever stands nearer to us than its way
         */
        function root(s, t, ms, dir, u) {
            const cols = COLORS.nature, N = 18, seed = rnd(0, 99), g0 = ground(t.a), end = () => { const f = t.a.seat ? ground(t.a) : g0; return t.miss ? [f.x + dir * 70 * u, f.y] : [f.x - dir * 6 * u, f.y]; };
            const [ex, ey] = end(), long = Math.hypot(ex - s.x, ey - s.y) / u, at = (v, [x, y]) => [lerp(s.x, x, v), lerp(s.y, y, smooth(v)) + 2 * u], arches = Math.max(2, Math.round(long / 52));
            const hide = battle.players.concat(battle.monsters).filter((v) => v !== t.u && v.actor.seat && v.actor.live && v.actor.fall < 1).map((v) => {
                const f = ground(v.actor), v0 = clamp((f.x - s.x) / (ex - s.x || 1)), y = at(v0, [ex, ey])[1], w = (girth(v.actor) + 8) * u; return v0 > 0 && v0 < 1 && f.y > y + 4 * u && spot(v.actor, 0, 0).y - 8 * u < y ? [f.x - w, f.x + w] : null;
            }).filter(Boolean);
            /** How far it stands out of the ground there */
            const out = (v) => Math.pow(Math.abs(Math.sin(v * arches * Math.PI + seed)), 0.7) * (11 + 9 * seeded(seed + Math.floor(v * arches + seed / Math.PI)));
            add(2, 0, ms + 460, (c, q, age, side) => {
                if (hide.length) { c.beginPath(); if (side) c.rect(-1e4, -1e4, 2e4, 2e4); for (const [x0, x1] of hide) c.rect(x0, -1e4, x1 - x0, 2e4); c.clip('evenodd'); } else if (!side) return;
                const e = end(), head = clamp(age / ms), from = ramp(age, ms * 0.75, ms + 400), sink = 1 - ramp(age, ms + 120, ms + 450); if (head - from < 0.01 || sink <= 0) return;
                const V = rand(N, (i) => lerp(from, head, i / (N - 1))), soil = V.map((v) => at(v, e)), near = (v) => 1 - ramp((head - v) * long, 0, 70), taper = (k) => Math.min(1, k * 5, (1 - k) * 9 + 0.35);
                for (const [col, w, d] of [['#2a1a18', 5.2, 0.6], ['#6b4a30', 3.5, -0.2]]) band(c, soil.map(([x, y], i) => [x, y + (d + (i % 2 ? 0.9 : -0.9)) * u]), (k) => w * u * taper(k) * (0.55 + 0.45 * sink), col);
                const P = soil.map(([x, y], i) => [x, y - (out(V[i]) * sink * (0.75 + 0.45 * near(V[i])) + 9 * Math.pow(near(V[i]), 6) * (1 - ramp(age, ms, ms + 80))) * u]);
                for (const [col, w, d] of [[cols[3], 7, 0.9], [cols[2], 5.5, 0], [cols[1], 1.9, -2]]) band(c, P.map(([x, y]) => [x, y + d * u]), (k) => w * u * taper(k) * lerp(0.62, 1, ramp(k, 0.3, 0.9)) * (0.4 + 0.6 * sink) * size(), col);
                for (let i = 1, n = Math.round(arches * 1.5); i < n; i++) { // leaves where it has come up
                    const v = i / n, grown = clamp((head - v) * long / 26) * (1 - ramp(from, v - 0.05, v + 0.02)) * sink; if (grown <= 0.05) continue;
                    const [x, y] = at(v, e), Y = y - out(v) * sink * u, w = i % 2 ? 1 : -1; PIECE.leaf(c, x + w * 3 * u, Y - 5 * u, 7.4 * u * grown, -Math.PI / 2 + w * 0.8 + Math.sin(age * 0.012 + i) * 0.14, cols);
                }
                const lit = 1 - ramp(age, ms, ms + 110); if (lit <= 0) return; const [hx, hy] = P[N - 1], a = Math.atan2(hy - P[N - 4][1], hx - P[N - 4][0]);
                halo(c, hx, hy, 19 * u * lit * size(), cols[1], 1.1); stamp(c, S.leaf, hx + Math.cos(a) * 5 * u, hy + Math.sin(a) * 5 * u, 12 * u * lit * size(), a, cols[2]); stamp(c, S.leaf, hx + Math.cos(a) * 5 * u, hy + Math.sin(a) * 5 * u, 7.5 * u * lit * size(), a, cols[0]);
            });
            for (let i = 1, n = Math.max(4, Math.round(long / 34)); i <= n; i++) {
                const [x, y] = at(i / n, [ex, ey]), wait = (ms * i) / n; if (hide.some(([x0, x1]) => x > x0 && x < x1)) continue;
                spray(2, { x, y, u, wait, v: [80, 170], dir: -Math.PI / 2 - dir * 0.35, arc: 0.6, g: 560, drag: 0.9, ms: [300, 460], s: [3.4, 5.6], r: [0, 6], shape: 'chip', cols: SOIL, floor: y + 2 * u, exact: true });
                spray(1, { x, y: y - 6 * u, u, wait, v: [60, 130], dir: -Math.PI / 2 - dir * 0.2, arc: 0.8, g: 150, drag: 1.8, ms: [380, 620], s: [4.4, 6.6], shape: 'leaf', cols, sway: 4 });
            }
        }
        const SOIL = ['#ffffff', '#a9794f', '#7a5233', '#4d3320'];
        /** A moth from above, two pairs of wings that beat. ang: where it flies to, s: half as wide as it is */
        function moth(c, x, y, s, beat, cols, ang) {
            c.save(); c.translate(x, y); c.rotate(ang + Math.PI / 2); const open = 0.3 + 0.7 * Math.abs(Math.sin(beat));
            for (const w of [-1, 1]) {
                c.save(); c.scale(w * open, 1);
                stamp(c, S.dot, s * 0.36, s * 0.34, s * 0.35, 0.6, '#2f1d63', 1.15); stamp(c, S.dot, s * 0.54, -s * 0.24, s * 0.58, -0.45, '#2f1d63', 0.74);
                stamp(c, S.dot, s * 0.36, s * 0.33, s * 0.27, 0.6, cols[2], 1.15); stamp(c, S.dot, s * 0.53, -s * 0.24, s * 0.48, -0.45, cols[1], 0.72); stamp(c, S.dot, s * 0.68, -s * 0.32, s * 0.12, 0, '#2f1d63');
                c.restore();
            }
            stamp(c, S.leaf, 0, 0, s * 0.5, Math.PI / 2, '#2f1d63', 0.5); stamp(c, S.leaf, 0, -s * 0.04, s * 0.38, Math.PI / 2, cols[0], 0.36); c.restore();
        }

        const CASTS = {
            // ── bows ──
            arrow(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.steel, k = (o.big || 1) * size(), kind = KIND[o.e];
                T.forEach((t) => {
                    const u = t.p.u, d = far(from, t.p), ms = when('arrow', from, t), lift = d * (o.arc || 0.02);
                    const P = flight(from, t, lift, ms, dir, (c, tail, x, y, ang, q, age, gone) => {
                        if (o.e === 'fire') comet(c, tail, x - Math.cos(ang) * 7 * u, y - Math.sin(ang) * 7 * u, 6.6 * u * k, cols, age, gone, 0.55);
                        else if (tail)
                            for (const [col, w] of [[cols[2], 3.4], [cols[0], 1.3]])
                                band(c, tail, (v) => w * k * u * Math.pow(1 - v, 0.7) * Math.min(1, v * 9), col);
                        if (gone) return;
                        if (o.stone) { stamp(c, S.dot, x, y, 5.2 * u, 0, '#6c6e99'); stamp(c, S.dot, x - u, y - u, 4 * u, 0, '#b8bada'); } else
                            arrow(c, x, y, ang, u * (0.8 + 0.2 * k), cols);
                    }, { len: 0.5, after: 150 });
                    if (kind && !P.hide.length)
                        for (let i = 1; i < 7; i++) {
                            const [x, y] = onto(P, i / 7);
                            spray(1, {
                                x, y, u, wait: (ms * i) / 7, v: [10, 40], ms: [120, 190], s: [2.8, 4],
                                shape: { fire: 'ember', water: 'drop', poison: 'dot' }[o.e] || 'star', cols, g: o.e === 'water' ? 260 : -30,
                                exact: true
                            });
                        }
                    if (o.rings) for (const f of [0.35, 0.62, 0.88]) { const [x, y, a] = onto(P, f); add(1, ms * f, 300, (c, q) => { c.translate(x, y); c.rotate(a); ring(c, 0, 0, 5 * u * outCubic(q), 17 * u * k * outCubic(q), 3 * u * (1 - q), cols[1]); }); }
                    if (t.miss) return; const ang = onto(P, 1)[2];
                    FX.later(ms, () => {
                        const p = t.a.centre();
                        strike(t.a, p, { kind: kind || 'shot', cols, dir: ang, k: 0.85 * (o.big || 1), crit: t.crit, soft: o.e === 'fire' });
                        if (o.e === 'fire') { boom(t.a, p, 26 * k, cols); fires(t.a, 7, 20, 26, 520, 40, cols); }
                        if (o.cloud) puffs(t.a, cols, 760, 0.86);
                        if (o.hush) mute(t.a);
                        if (o.aim) lock(t.a, cols);
                        if (o.through)
                            add(1, 0, 210, (c, q) => {
                                const L = 92 * u * outQuint(q * 3), w = 1 - ramp(q, 0.2, 1), x = p.x + Math.cos(ang) * L, y = p.y + Math.sin(ang) * L;
                                for (const [col, k2] of [[cols[2], 5], [cols[1], 3], [cols[0], 1.3]])
                                    band(
                                        c,
                                        [
                                            [x, y], [lerp(p.x, x, 0.5), lerp(p.y, y, 0.5)],
                                            [p.x - Math.cos(ang) * 10 * u, p.y - Math.sin(ang) * 10 * u]
                                        ],
                                        (v) => k2 * u * w * Math.sin(Math.PI * Math.min(1, 0.12 + v)), col
                                    );
                            }, t.a);
                    });
                    if (!o.through && !o.stone) lodged(t.a, ang, 0.85, cols, ms);
                });
            },
            rain(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.wind, me = o.caster.a, aim = me.aim && me.aim(), up = aim === null || aim === undefined ? -Math.PI / 2 + dir * 0.5 : aim;
                FX.sink(o.caster.u, 320);
                for (const [i, d] of [0, 0.075, -0.075].entries()) {
                    const a = up + d;
                    add(1, i * 26, 240, (c, q) => {
                        const u = from.u, D = 190 * u * q * (1 + 0.5 * q), x = from.x + Math.cos(a) * D, y = from.y + Math.sin(a) * D,
                            L = Math.min(D, 74 * u), w = 1 - ramp(q, 0.8, 1);
                        for (const [col, k] of [[cols[2], 2.6], [cols[0], 1]])
                            band(
                                c, [[x, y], [x - Math.cos(a) * L * 0.5, y - Math.sin(a) * L * 0.5], [x - Math.cos(a) * L, y - Math.sin(a) * L]],
                                (v) => k * u * w * (1 - v) * Math.min(1, v * 9), col
                            );
                        arrow(c, x, y, a, 0.9 * u * w, cols, 25);
                    });
                }
                T.forEach((t) => { // round its feet on its own card, the ground is struck too; over at somebody else's, only the body is
                    const f = foot(t.a), u = f.u, w = girth(t.a) * 1.25, gone = away(t.a), n = Math.max(5, many(7)); FX.sink(t.u, t.after + 240 + n * 34); /* they fall in front of the bars */ for (let i = 0; i < n; i++) {
                        const fx = ((i + 0.5) / n - 0.5) * 1.1, fy = rnd(0.24, 0.72), b = gone && spot(t.a, fx, fy),
                            x = b ? b.x : f.x + ((i + 0.5) / n - 0.5 + rnd(-0.06, 0.06)) * 2 * w * u, y = b ? b.y : f.y + rnd(-14, 5) * u,
                            wait = 110 + t.after + ((i * 5) % n) * 34, fall = 130, sx = x - dir * 58 * u, sy = y - 200 * u,
                            ang = Math.atan2(y - sy, x - sx), front = b || y > f.y - 5 * u ? 1 : 0, on = gone ? t.a : null;
                        add(1, wait, fall, (c, q) => {
                            const X = lerp(sx, x, q), Y = lerp(sy, y, q), l = 58 * u;
                            for (const [col, k] of [[cols[2], 2.4], [cols[0], 1]])
                                band(c, [
                                    [X, Y], [X - Math.cos(ang) * l * 0.5, Y - Math.sin(ang) * l * 0.5], [X - Math.cos(ang) * l, Y - Math.sin(ang) * l]
                                ], (v) => k * u * (1 - v), col);
                            arrow(c, X, Y, ang, 0.8 * u, cols, 22);
                        }, on);
                        if (b) { if (i % 2) lodged(t.a, ang, 0.8, cols, wait + fall, 520, fx, fy); } else add(front, wait + fall, 520, (c, q, age) => { const s = 1 - ramp(q, 0.7, 1); arrow(c, x, y, ang + Math.sin(age * 0.1) * 0.1 * Math.exp(-age / 80), 0.8 * u, cols, 22 * s); });
                        add(1, wait + fall, 150, (c, q) => spikes(c, x, y, 13 * u, SHARDS, q, cols), on); if (i % 2 && !b) spray(2, { x, y, u, wait: wait + fall, v: [30, 70], dir: -Math.PI / 2, arc: 1, ms: [240, 380], s: [2.4, 4], shape: 'puff', cols: DUST, layer: 0 });
                    }
                    if (!t.miss) FX.later(eta('rain') + t.after, () => strike(t.a, t.a.centre(), { kind: 'shot', cols, dir: 1.2, crit: t.crit, k: 0.9 }));
                });
            },
            // ── blades ──
            claw(from, T, o, dir) {
                const cols = COLORS[o.e];
                T.forEach((t) => {
                    const p = t.p, u = p.u;
                    if (t.miss) return;
                    for (const i of [-1, 0, 1]) {
                        const x = p.x + i * 13 * u, y = p.y + i * 3 * u, a = (dir > 0 ? 1.12 : Math.PI - 1.12) + i * 0.07;
                        add(1, (i + 1) * 26, 280, (c, q) => cut(
                            c, x, y, 62 * u * size(), 9 * u * size(), a, dir * -8 * u, outQuint(q * 4.4), 1 - ramp(q, 0.3, 1), cols
                        ), t.a);
                    }
                    spray(9, {
                        on: t.a, x: p.x, y: p.y, u, v: [110, 230], dir: dir > 0 ? 1 : 2.1, arc: 0.6, ms: [220, 420], s: [2.6, 4.4], shape: 'line',
                        cols
                    });
                    if (t.crit) strike(t.a, p, { kind: 'slash', cols, crit: true, k: 0.6, dir: dir > 0 ? 1.1 : 2 });
                });
            },
            arc(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.steel, ang = o.rise ? -1 : 0.72, hit = T.filter((t) => !t.miss), turn = (a) => (dir > 0 ? a : Math.PI - a); if (o.wide && T.length) scythe(T, dir, cols, 15, 0.17, o.cross ? 185 : 270); // the first of two is gone before the next one crosses it
                hit.forEach((t) => {
                    FX.later(t.after, () => strike(t.a, t.p, { kind: 'slash', cols, dir: turn(ang), k: o.big || 1, crit: t.crit }));
                    if (o.cross)
                        o.again(0, 235, () => {
                            const p = t.a.centre();
                            strike(t.a, p, { kind: 'slash', cols, dir: turn(-0.72), k: 1.1 });
                            if (o.wide) scythe([Object.assign({}, t, { p })], dir, cols, 11);
                        });
                    if (o.bleed) gore(t.a, t.p, turn(ang));
                });
            },
            thrust(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.steel, flat = dir > 0 ? 0 : Math.PI, me = o.caster.a, aim = me.aim && me.aim(); T.forEach((t, n) => {
                    const a = n || aim === null || aim === undefined ? flat : flat + clamp(around((aim - flat) / RAD, -180), -34, 34) * RAD;
                    if (t.miss) return;
                    const go = (off, k, crit) => {
                        const dy = me.rig ? 0 : off, c0 = o.touch(t, n), p = { x: c0.x, y: c0.y + dy * c0.u, u: c0.u };
                        strike(t.a, p, { kind: 'stab', cols, dir: a + dir * dy * 0.012, k, crit });
                        return p;
                    },
                        p = go(o.twice ? -9 : 0, (o.big || 1) * (o.twice ? 0.85 : 1), t.crit), u = p.u;
                    if (o.twice) { o.again(0, 165, () => go(6, 0.85)); o.again(1, 340, () => go(-1, 1.15)); } if (o.holes) breach(t.a, 180); if (o.bleed) gore(t.a, p, a);
                    if (o.rings) for (const [i, d] of [16, 40, 66].entries()) add(1, i * 38, 300, (c, q) => { c.translate(p.x + Math.cos(a) * d * u, p.y + Math.sin(a) * d * u); c.rotate(a); ring(c, 0, 0, 5.5 * u * outCubic(q), (22 - i * 4) * u * outCubic(q), 3.4 * u * (1 - q), cols[1]); }, t.a);
                    if (o.through)
                        add(1, 0, 230, (c, q) => {
                            const L = 108 * u * (0.5 + 0.5 * outQuint(q * 3)), w = 1 - ramp(q, 0.18, 1),
                                at = (d) => [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d];
                            for (const [col, k] of [[cols[2], 7], [cols[1], 4.2], [cols[0], 1.8]])
                                band(
                                    c, [at(-24 * u), at(L * 0.3), at(L)], (v) => k * u * w * Math.sin(Math.PI * Math.pow(clamp(v + 0.04), 0.7)), col
                                );
                        }, t.a);
                });
            },
            slam(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.steel; if (o.arc && T.length > 1) scythe(T, dir, cols, 18, 0.19, 270, T.find((t) => !t.after) || T[0]); T.forEach((t) => FX.later(t.after, () => { // where the head has got to by then
                    if (t.miss) return;
                    const g = foot(t.a), at = o.cracks ? { x: lerp(g.x, t.p.x, 0.6), y: g.y - 7 * g.u, u: g.u } : t.p;
                    strike(t.a, at, { kind: 'smash', cols, k: o.big || 1, crit: t.crit });
                    pool(t.a, 44 * (o.big || 1), 7, cols[1], 320, 20);
                    if (o.cracks) { cracks(t.a, o.big || 1, cols); breach(t.a, 160); FX.shake(5); } else
                        spray(4, {
                            on: t.a, x: foot(t.a).x, y: foot(t.a).y, u: t.p.u, v: [70, 150], dir: -Math.PI / 2, arc: 1.1, g: 520, drag: 1,
                            ms: [320, 480], s: [2.4, 4], shape: 'chip', cols: ROCK, floor: foot(t.a).y + 2 * t.p.u, layer: 0
                        });
                    if (o.daze) { const h = spot(t.a, 0, 0); spray(8, { on: t.a, x: h.x, y: h.y, u: h.u, v: [80, 170], ms: [420, 700], s: [3.6, 6], shape: 'star', cols: COLORS.gold, drag: 2.6, g: 120 }); }
                }));
            },
            bash(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.steel;
                T.forEach((t) => {
                    if (t.miss) return;
                    const p = t.p, u = p.u;
                    strike(t.a, p, { kind: 'smash', cols, k: 0.95, crit: t.crit });
                    for (let i = 0; i < 3; i++)
                        add(1, i * 34, 260, (c, q) => {
                            const r = (16 + i * 13) * u, x = p.x - dir * 14 * u + dir * outCubic(q) * 16 * u;
                            c.translate(x, p.y);
                            c.scale(dir, 1);
                            for (const [col, k] of [[cols[2], 1], [cols[0], 0.45]])
                                bow(c, 0, 0, r, 1, -0.85, 0.85, (6.5 - i * 1.3) * u * k * (1 - ramp(q, 0.3, 1)), col, 0.5);
                        }, t.a);
                });
            },
            // ── staves ──
            orb(from, T, o, dir) {
                const e = o.e, cols = COLORS[e] || COLORS.veil, k = (o.big || 1) * size(); T.forEach((t) => {
                    const u = t.p.u, ms = when('orb', from, t), r = 9.4 * k * u, lift = far(from, t.p) * (e === 'fire' ? 0.2 : 0.07);
                    add(1, 0, 110, (c, q) => { const p = o.caster.a.origin(); spikes(c, p.x, p.y, 18 * u * k, SHARDS, q, cols); });
                    flight(from, t, lift, ms, dir, (c, tail, x, y, ang, q, age, gone, side) => {
                        if (e === 'veil' || !KIND[e]) {
                            if (tail)
                                for (const [col, w] of [[cols[2], 0.62], [cols[1], 0.36]]) band(c, tail, (v) => r * w * Math.pow(1 - v, 0.8), col);
                            if (!gone) {
                                halo(c, x, y, r * 1.9, cols[2]);
                                stamp(c, S.star, x, y, r * 1.75, age * 0.011, cols[2]);
                                stamp(c, S.star, x, y, r * 1.1, age * 0.011, cols[1]);
                                stamp(c, S.dot, x, y, r * 0.42, 0, cols[0]);
                            }
                        } else if (o.ball) { // as heavy as it hung from the staff
                            const R = 11.6 * large(o, t) * size() * o.grown; if (tail) for (const [col, w] of [[cols[3], 0.94], [cols[2], 0.76], [cols[1], 0.3]]) band(c, tail, (v) => R * w * Math.pow(1 - v, 0.8) * (1 + 0.28 * Math.sin(v * 14 - age * 0.05) * v), col);
                            if (!gone) { halo(c, x, y, R * 1.8, cols[2], 0.9); FX.kit.water(c, x, y, R, age * 2.4, cols); }
                        } else {
                            if (!gone) halo(c, x, y, r * 1.8, cols[2], 0.8); comet(c, tail, x, y, r, cols, age, gone, e === 'fire' ? 0.42 : 0.22);
                        }
                        if (gone || !tail || side === 0 || Math.random() > 0.55) return;
                        spray(1, {
                            x: x - Math.cos(ang) * r, y: y - Math.sin(ang) * r, u, v: [10, 46], ms: [110, 170], s: [2.8, 4],
                            shape: { fire: 'ember', water: 'drop' }[e] || 'star', cols, g: e === 'water' ? 240 : -20, exact: true
                        });
                    }, { len: e === 'fire' ? 0.42 : 0.34 });
                    if (!t.miss) FX.later(ms, () => { const p = t.a.centre(); strike(t.a, p, { kind: KIND[e] || 'veil', cols, k: 0.95 * (o.big || 1), crit: t.crit, dir: dir > 0 ? 0 : Math.PI, soft: e === 'fire' && k > 0.8 }); after[e] && after[e](t.a, p, k); });
                });
            },
            leaves(from, T, o, dir) {
                const cols = COLORS.nature; T.forEach((t) => {
                    const u = t.p.u, ms = when('leaves', from, t), d = far(from, t.p);
                    flight(from, t, d * 0.07, ms, dir, (c, tail, x, y, ang, q, age) => {
                        if (!tail) return;
                        const P = tail.map(([X, Y], i) => {
                            const v = i / (tail.length - 1), s = Math.sin(v * 11 - age * 0.03) * 4.4 * u * Math.sin(Math.PI * Math.min(1, v * 1.15));
                            return [X - Math.sin(ang) * s, Y + Math.cos(ang) * s];
                        });
                        for (const [col, w] of [[cols[3], 4.6], [cols[2], 3.3], [cols[1], 1.3]])
                            band(c, P, (v) => w * u * Math.pow(1 - v, 0.8) * Math.min(1, v * 9 + 0.25), col);
                    }, { len: 0.5, after: 110 });
                    for (let i = 0; i < 8; i++) {
                        const wob = rnd(-1, 1), s0 = rnd(4.8, 7.2) * u;
                        flight(
                            from, t, d * (0.07 + wob * 0.12), ms, dir,
                            (c, tail, x, y, ang, q, age, gone) => {
                                if (!gone)
                                    PIECE.leaf(
                                        c, x, y + Math.sin(q * 9 + i) * 5 * u, s0 * Math.min(1, q * 6), ang + Math.sin(age * 0.03 + i) * 0.9, cols
                                    );
                            },
                            { len: 0.26, wait: i * 13, after: 60 }
                        );
                    }
                    if (!t.miss) FX.later(ms, () => { const p = t.a.centre(); strike(t.a, p, { kind: 'nature', cols, k: 0.9, crit: t.crit }); swirl(t.a, 'leaf', cols, 7, 520); });
                });
            },
            ice(from, T, o, dir) {
                const cols = COLORS.ice, k = size(); T.forEach((t) => {
                    const u = large(o, t) * 1.45, ms = when('ice', from, t);
                    flight(from, t, far(from, t.p) * 0.03, ms, dir, (c, tail, x, y, ang, q, age, gone) => {
                        if (tail)
                            for (const [col, w] of [[cols[3], 7.2], [cols[2], 5.4], [cols[1], 2.4]])
                                band(c, tail, (v) => w * u * k * Math.pow(1 - v, 0.9), col);
                        if (gone) return; halo(c, x, y, 17 * u * k, cols[2], 1.2);
                        const s = Math.min(1, 0.4 + q * 4) * u * k;
                        c.translate(x, y);
                        c.rotate(ang);
                        c.scale(s, s);
                        for (
                            const [col, ...p] of [
                                [cols[2], 14, 0, -4, -8, -34, -3, -30, 0, -34, 4, -4, 8], [cols[1], 14, 0, -4, -8, -34, -3, -30, 0],
                                [cols[0], 14, 0, -4, -8, -9, -2.6]
                            ]
                        ) {
                            c.fillStyle = col; c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); c.fill();
                        }
                    }, { len: 0.36 });
                    if (!t.miss) FX.later(ms, () => { const p = t.a.centre(); strike(t.a, p, { kind: 'ice', cols, k: 1.15, crit: t.crit }); freeze(t.a, 5, 0.9, 700); });
                });
            },
            surge(from, T, o, dir) { // the cold strikes the ground at the foot of the caster, and from there ice breaks out of it, higher and higher
                const cols = COLORS.ice, me = ground(o.caster.a), { u, R } = lanes(o, T, dir, from.x), k = size() * (T.length ? large(o, T[0]) / u : 1);
                add(1, 0, 190, (c, q) => {
                    const w = Math.sin(Math.PI * Math.min(1, q * 1.15 + 0.12)), y = lerp(from.y, me.y, outCubic(clamp(q * 2.6)));
                    for (const [col, b] of [[cols[2], 8], [cols[1], 5], [cols[0], 2.2]])
                        band(
                            c, [[from.x, from.y], [from.x + dir * 3 * u, lerp(from.y, y, 0.5)], [from.x + dir * 7 * u, y]],
                            (v) => b * u * w * k * (0.5 + 0.5 * v), col
                        );
                    halo(c, from.x, from.y, 20 * u * w, cols[2], 1.2);
                });
                for (const r of R) {
                    for (let d = 8, i = 0; d < r.L - 10; d += rnd(12, 16), i++) {
                        const [x, y0] = r.at(d), front = i % 2, y = y0 + (front ? 5 : -4) * u, far2 = d / r.L, h = (front ? rnd(0.4, 0.54) : rnd(0.86, 1.12)) * lerp(34, 82, Math.pow(far2, 1.2)) * k, w = h * rnd(0.36, 0.44), l = dir * h * rnd(0.2, 0.34);
                        add(!r.back && front ? 1 : 0, Math.max(0, gets('surge', d) - 45), 500 + 60 * far2, (c, q) => crystal(c, x, y, w * u, h * u, l * u, outBack(q * 6.5) * (1 - Math.pow(ramp(q, 0.55, 1), 1.5)), cols));
                    }
                    // its crest, and the snow it throws ahead
                    const all = gets('surge', r.L); add(r.back ? 0 : 1, 0, all + 60, (c, q, age) => {
                        if (age < 60) return; const d = Math.min(r.L, front('surge', age)), [x, y] = r.at(d), H = lerp(30, 58, d / r.L) * k * (1 - ramp(age, all, all + 60)), s = Math.min(1, (age - 60) / 50);
                        halo(c, x, y - H * 0.4 * u, H * 0.62 * u * s, cols[2], 1.2); for (const [b, f, w] of [[-15, 0.62, 0.42], [0, 1, 0.4], [9, 0.5, 0.42]]) crystal(c, x + dir * b * u, y + 4 * u, H * w * u, H * f * u, dir * H * 0.42 * f * u, s, cols);
                    });
                    for (let i = 1; i < 8; i++) {
                        const [x, y] = r.at((r.L * i) / 8);
                        spray(2, {
                            x, y: y - 8 * u, u, wait: gets('surge', (r.L * i) / 8), v: [70, 170], dir: dir > 0 ? -0.9 : Math.PI + 0.9, arc: 0.6,
                            ms: [260, 420], s: [3.4, 5.4], shape: 'shard', cols, g: 330, layer: r.back ? 0 : 1
                        });
                    }
                }
                T.forEach((t) => { FX.later(when('surge', from, t) + t.after, () => { freeze(t.a, 7, 1.3, 760); if (t.miss) return; strike(t.a, t.a.centre(), { kind: 'ice', cols, k: 1.1, crit: t.crit }); pool(t.a, 48, 6, cols[1], 360); }); });
            },
            spring(from, T, o, dir) { // a great drop is thrown high, strikes the ground, and there the spring breaks out
                const cols = COLORS.water; T.forEach((t) => {
                    if (!t.a.seat) return; const ms = when('spring', from, t), g = ground(t.a), k = size(); above(o, t, ms);
                    for (const w of [ms - 170, ms - 60]) pool(t.a, 30, 4, cols[1], 240, Math.max(0, w));
                    flight(from, { a: t.a, u: t.u, p: { x: g.x, y: g.y - 3 * g.u, u: g.u } }, far(from, t.p) * 0.3, ms, dir, (c, tail, x, y, ang, q, age, gone, side, at) => {
                        const u = large(o, t), r = 18 * u * k * Math.min(1, 0.45 + q * 4) * (1 - gone), wob = 1 + 0.1 * Math.sin(age * 0.035);
                        if (tail) for (const [col, w] of [[cols[3], 0.66], [cols[2], 0.52], [cols[1], 0.2]]) band(c, tail, (v) => r * w * Math.pow(1 - v, 0.8) * (1 + 0.3 * Math.sin(v * 13 - age * 0.05) * v), col);
                        for (const [i, d] of [0.13, 0.21, 0.29].entries()) if (q > d && !gone) { const [X, Y] = at(q - d); PIECE.drop(c, X, Y + (i % 2 ? 5 : -4) * u, (8.4 - i * 1.7) * u * k, ang, cols); }
                        if (gone) return; halo(c, x, y, r * 1.7, cols[2], 0.8);
                        for (const [col, s, dx, dy] of [[cols[3], 1.12, 0, 0], [cols[2], 0.98, 0, 0], [cols[1], 0.66, 0.1, -0.12], [cols[0], 0.26, 0.3, -0.36]]) stamp(c, S.drop, x + (Math.cos(ang) * -0.2 + dx) * r, y + (Math.sin(ang) * -0.2 + dy) * r, r * s * 1.36, ang, col, wob);
                    }, { len: 0.34, after: 40 });
                    FX.later(ms, () => well(t));
                });
                /** What breaks out where it has struck */
                const well = (t) => {
                    if (!t.a.seat) return;
                    const f = foot(t.a), u = f.u, wide = girth(t.a) * 1.02 + 3,
                        high = Math.min(Math.max(86, (f.y - spot(t.a, 0, 0).y) / u + 16), (f.y - t.a.seat.y) / u - 2 - wide * 0.64),
                        lobes = [[-0.86, 0.26, 0], [-0.4, 0.4, 0.55], [0.12, 0.46, 0.8], [0.6, 0.36, 0.42], [0.92, 0.22, -0.1]], seed = rnd(0, 9);
                    for (const w of [0, 110, 220]) pool(t.a, wide * 1.7, 5, cols[1], 420, w);
                    /** One sheet of water, as wide as it is told, with a round crest that rolls over. It sinks back the way it came */
                    const sheet = (c, W, H, age, col, sway) => {
                        const y = f.y + 3 * u, top = y - H, B = new Path2D();
                        B.moveTo(f.x - W * 1.1, y);
                        B.bezierCurveTo(f.x - W * 0.82, y - H * 0.24, f.x - W * 0.8 + sway, y - H * 0.7, f.x - W * 0.9 + sway, top);
                        B.lineTo(f.x + W * 0.9 + sway, top);
                        B.bezierCurveTo(f.x + W * 0.8 + sway, y - H * 0.7, f.x + W * 0.82, y - H * 0.24, f.x + W * 1.1, y);
                        B.ellipse(f.x, y, W * 1.1, W * 0.26, 0, 0, Math.PI);
                        for (const [i, [x, r, up]] of lobes.entries()) {
                            const R = W * r * (1 + 0.1 * Math.sin(age * 0.018 + i * 2.1)), X = f.x + sway + x * W * 0.94,
                                Y = top - up * W * 0.2 + Math.sin(age * 0.021 + i * 1.7 + seed) * 1.6 * u;
                            B.moveTo(X + R, Y);
                            B.arc(X, Y, R, 0, TAU);
                        }
                        c.fillStyle = col;
                        c.fill(B);
                        return B;
                    };
                    add(2, 0, 760, (c, q, age, side) => {
                        const up = outQuint(q * 2.7) * (1 - Math.pow(ramp(q, 0.46, 0.96), 1.6)), H = high * u * up, W = wide * u * (0.84 + 0.14 * outCubic(clamp(q * 4)) + 0.2 * ramp(q, 0.55, 1)), sway = Math.sin(age * 0.011 + seed) * 1.6 * u; if (H < 5 * u) return;
                        if (!side) { sheet(c, W * 1.1, H * 1.04, age, cols[3], sway); return; }
                        c.globalAlpha = 0.6;
                        const B = sheet(c, W, H, age, cols[2], sway);
                        c.save();
                        c.clip(B);
                        c.globalAlpha = 0.5;
                        for (const [i, x] of [-0.5, 0.02, 0.5].entries()) {
                            const L = H * (0.5 + 0.12 * Math.sin(i * 2)), v = ((age * 0.0021 + i * 0.37) % 1.3) - 0.15, y1 = f.y - H * v;
                            band(
                                c, [[f.x + x * W, y1 + L * 0.5], [f.x + x * W + sway * 0.6, y1], [f.x + x * W * 0.94 + sway, y1 - L * 0.5]],
                                (k) => W * 0.13 * Math.sin(Math.PI * k), cols[1]
                            );
                        }
                        c.restore();
                        // foam down both edges
                        c.globalAlpha = 1;
                        for (const s of [-1, 1])
                            band(c, rand(9, (i) => {
                                const v = i / 8;
                                return [
                                    f.x + s * W * (1.06 - 0.24 * Math.sin(Math.PI * Math.min(1, v * 0.95 + 0.05))) + sway * v,
                                    f.y + 2 * u - H * v * 0.97
                                ];
                            }), (v) => (2.5 - 1.1 * v) * u, cols[0]);
                        for (const [i, [x, r, l]] of lobes.entries()) tuft(c, f.x + sway + x * W * 0.94 - W * r * 0.12, f.y + 3 * u - H - l * W * 0.2 - W * r * 0.24 + Math.sin(age * 0.021 + i * 1.7 + seed) * 1.6 * u, W * r * (i % 2 ? 0.62 : 0.5), [cols[0], cols[0], cols[0], cols[1]], u);
                        const b = 1 - ramp(q, 0.8, 1); for (let i = 0; i < 7; i++) { const v = i / 6 - 0.5; stamp(c, S.dot, f.x + v * W * 2.5, f.y + (2.6 - Math.abs(v) * 5) * u, (4.2 + 1.8 * Math.sin(age * 0.02 + i * 2.4)) * u * b, 0, i % 2 ? cols[0] : cols[1], 0.72); }
                    }, t.a);
                    add(0, 450, 640, (c, q) => {
                        const w = wide * 1.25 * u * outCubic(clamp(q * 2.4)) * (1 - ramp(q, 0.6, 1));
                        c.fillStyle = cols[3];
                        c.beginPath();
                        c.ellipse(f.x, f.y + u, w, w * 0.26, 0, 0, TAU);
                        c.fill();
                        c.fillStyle = cols[2];
                        c.beginPath();
                        c.ellipse(f.x - u, f.y, w * 0.84, w * 0.19, 0, 0, TAU);
                        c.fill();
                    }, t.a);
                    spray(16, {
                        on: t.a, x: f.x, y: f.y - high * 0.9 * u, u, wait: 80, over: 280, v: [60, 170], dir: -Math.PI / 2, arc: 1.35, g: 520,
                        drag: 0.7, ms: [420, 640], s: [3.2, 5.2], shape: 'drop', cols, r: [4, 14]
                    });
                    spray(9, { x: f.x, y: f.y - 4 * u, u, v: [130, 260], dir: -Math.PI / 2, arc: 1.2, g: 620, drag: 0.7, ms: [320, 520], s: [3.4, 5.6], r: [4, 16], shape: 'drop', cols, floor: f.y + 2 * u });
                    if (!t.miss) strike(t.a, t.a.centre(), { kind: 'water', cols, k: 1, crit: t.crit });
                };
            },
            vines(from, T, o, dir) { // out of the ground at the foot of the staff, through it, and up round whoever stands at the other end
                const me = o.caster.a, u0 = me.u, s = me.rootAt ? me.rootAt() : { x: ground(me).x + dir * girth(me) * 0.8 * u0, y: ground(me).y }, tip = me.rig && me.rig.wc === 'staff' ? from : null;
                if (T[0] && !T[0].after) { // once, however many it goes for
                    // the light runs down the staff
                    if (tip)
                        add(1, 0, 170, (c, q) => {
                            const a = outQuint(q * 1.6), b = ramp(q, 0.25, 1), Y = (v) => [lerp(tip.x, s.x, v), lerp(tip.y, s.y, v)];
                            if (a - b < 0.02) return;
                            for (const [col, w] of [[COLORS.nature[2], 5], [COLORS.nature[0], 2]])
                                band(c, [Y(b), Y((a + b) / 2), Y(a)], (v) => w * u0 * Math.sin(Math.PI * clamp(v * 0.8 + 0.2)), col);
                        }, me);
                    hoop(s.x, s.y, 38, 6, COLORS.nature[1], 340, 0, 0, u0, 0.3); hoop(s.x, s.y, 27, 7, '#c9cbe6', 300, 0, 40, u0, 0.3);
                    for (const w of [-1, 1]) {
                        spray(3, {
                            x: s.x + w * 6 * u0, y: s.y, u: u0, v: [70, 130], dir: w > 0 ? -0.4 : Math.PI + 0.4, arc: 0.35, ms: [300, 460],
                            s: [4, 6.6], shape: 'puff', cols: DUST, drag: 4.4, g: -24
                        });
                        spray(3, {
                            x: s.x + w * 5 * u0, y: s.y - 2 * u0, u: u0, v: [80, 170], dir: w > 0 ? -0.95 : Math.PI + 0.95, arc: 0.5, ms: [420, 640],
                            s: [4.4, 6.4], shape: 'leaf', cols: COLORS.nature, g: 260, drag: 2
                        });
                    }
                }
                T.forEach((t) => {
                    const ms = when('vines', from, t); root(s, t, ms, dir, large(o, t));
                    if (!t.miss) FX.later(ms, () => {
                        if (!t.a.seat) return; const f = foot(t.a); strike(t.a, t.a.centre(), { kind: 'nature', cols: COLORS.nature, k: 0.8, crit: t.crit });
                        spray(8, {
                            on: t.a, x: f.x, y: f.y, u: f.u, v: [70, 150], dir: -Math.PI / 2, arc: 1, g: 520, drag: 1, ms: [320, 520], s: [2.6, 4.6],
                            r: [6, 26], shape: 'chip', cols: SOIL, floor: f.y + 2 * f.u, layer: 0
                        });
                        add(
                            2, 0, 1150, (c, q, age, side) => tangle(c, t.a, outCubic(clamp(q * 4.2)) * (1 - ramp(q, 0.78, 1)) * still(t.a), age, side),
                            null, t.a
                        );
                    });
                });
            },
            cloud(from, T, o, dir) {
                const cols = COLORS[o.e] || COLORS.smoke, k = size(); T.forEach((t) => {
                    const u = large(o, t), ms = when('cloud', from, t), d = far(from, t.p), aim = { a: t.a, u: t.u, p: t.a.centre(), miss: t.miss }; above(o, t, ms);
                    if (o.eyes) { // a wisp with a flock of moths about it, which close in at the end
                        const L = rand(6, (i) => ({ lag: 0.03 + 0.062 * i, a: i * 2.4 + rnd(0, 0.6), r: rnd(12, 21), s: rnd(12, 16), w: rnd(0.9, 1.15) }));
                        flight(from, aim, d * 0.1, ms, dir, (c, tail, x, y, ang, q, age, gone, side, at) => {
                            if (tail) {
                                const P = tail.map(([X, Y], j) => {
                                    const v = j / (tail.length - 1), s = Math.sin(v * 9 - age * 0.028) * 8 * u * Math.min(1, v * 4);
                                    return [X - Math.sin(ang) * s, Y + Math.cos(ang) * s];
                                });
                                for (const [col, b] of [[cols[3], 6], [cols[2], 4], [cols[1], 1.7]])
                                    band(c, P, (v) => b * u * k * Math.pow(1 - v, 0.7), col);
                            }
                            const s = 1 - gone; if (s > 0.02) { halo(c, x, y, 26 * u * k * s, cols[2], 1.4); stamp(c, S.dot, x, y, 10 * u * k * s, 0, cols[2]); stamp(c, S.dot, x, y, 7 * u * k * s, 0, cols[1]); stamp(c, S.dot, x, y, 4 * u * k * s, 0, cols[0]); }
                            for (const m of L) {
                                const v = q - m.lag * (1 - ramp(q, 0.75, 1));
                                if (v <= 0) continue;
                                const [X, Y] = at(v), r = m.r * u * Math.min(1, v * 5) * (1 - 0.35 * ramp(q, 0.8, 1)), an = m.a + age * 0.0075 * m.w;
                                moth(
                                    c, X + Math.cos(an) * r, Y + Math.sin(an) * r * 0.8, m.s * u * k * Math.min(1, 0.4 + v * 5) * s,
                                    age * 0.03 * m.w + m.a, cols, ang + Math.cos(an) * 0.35
                                );
                            }
                        }, { len: 0.4, after: 170 });
                    } else if (o.burst) { // a bomb with a burning fuse, end over end, that leaves its smoke behind
                        const seed = rnd(0, 9); flight(from, aim, d * 0.3, ms, dir, (c, tail, x, y, ang, q, age, gone, side, at) => {
                            for (let i = 9; i > 0; i--) {
                                const v = q - i * 0.048;
                                if (v <= 0 || v > 1) continue;
                                const [X, Y] = at(v), g = i / 9,
                                    r = (7.6 + 7 * g) * u * k * (1 - Math.pow(g, 3) * 0.7) * (1 - gone) * Math.min(1, v * 9);
                                if (r > 1)
                                    tuft(
                                        c, X + Math.sin(i * 2.3 + seed) * 3 * u, Y - g * 7 * u, r,
                                        i > 4 ? [cols[1], cols[1], cols[2], cols[3]] : [cols[0], cols[0], cols[1], cols[2]], u
                                    );
                            }
                            if (gone) return; const r = 13 * u * k * Math.min(1, 0.55 + q * 4), spin = dir * age * 0.013 + seed, fx = x + Math.cos(spin) * r * 1.35, fy = y + Math.sin(spin) * r * 1.35;
                            band(c, [[x, y], [lerp(x, fx, 0.7), lerp(y, fy, 0.7)], [fx, fy]], () => 1.7 * u, '#c9a36b');
                            stamp(c, S.dot, x, y, r * 1.14, 0, cols[1]);
                            stamp(c, S.dot, x, y, r, 0, '#372f52');
                            stamp(c, S.dot, x - r * 0.12, y - r * 0.16, r * 0.76, 0, '#5d5482');
                            stamp(c, S.dot, x - r * 0.36, y - r * 0.4, r * 0.24, 0, '#ffffff');
                            halo(c, fx, fy, 17 * u * k, '#ff9a3d', 1.6); PIECE.star(c, fx, fy, (9.6 + 2.2 * Math.sin(age * 0.09)) * u * k, age * 0.02, COLORS.gold);
                        }, { len: 0.1, after: 200 });
                    } else { // pollen rolls along as one bank with a round front, and thins out behind
                        const L = rand(11, (i) => (i < 6 ? { f: 1, a: (i / 6) * TAU, r: 11.5 + 3 * seeded(i), d: 14 } : { f: 0, d: 24 + (i - 6) * 18, r: 15 - (i - 6) * 2.3, y: (i % 2 ? 1 : -1) * 6 })), G = ['#fffbd0', '#f3e27a', '#d9b53a', '#9c7a1e'];
                        flight(from, aim, d * 0.13, ms, dir, (c, tail, x, y, ang, q, age, gone, side, at) => {
                            const g = Math.min(1, 0.4 + q * 3.4) * (0.9 + 0.2 * q) * k * (1 - gone); if (g < 0.05) return; const cs = Math.cos(ang), sn = Math.sin(ang);
                            halo(c, x, y, 38 * u * g, cols[2], 0.9);
                            cloud(c, L.map((l) => {
                                if (l.f) {
                                    const an = l.a + dir * age * 0.011;
                                    return [x + Math.cos(an) * l.d * u * g, y + Math.sin(an) * l.d * u * g, l.r * u * g];
                                }
                                const b = l.d * u * g * Math.min(1, q * 3.4);
                                return [x - cs * b - sn * l.y * u * g, y - sn * b + cs * l.y * u * g, l.r * u * g];
                            }).concat([[x, y, 16 * u * g]]), cols, u);
                            for (let i = 0; i < 12; i++) {
                                const v = seeded(i + 3), b = (v * 130 - 24) * Math.min(1, q * 3), s = Math.sin(age * 0.013 + i * 2.1) * (20 + 8 * v),
                                    z = (3.2 + 2.6 * seeded(i + 40)) * u * g * (0.7 + 0.3 * Math.sin(age * 0.03 + i));
                                PIECE.dot(c, x - cs * b * u - sn * s * u, y - sn * b * u + cs * s * u, z, 0, i % 3 ? G : cols);
                            }
                        }, { len: 0.1, after: 150 });
                    }
                    if (t.miss) return;
                    FX.later(ms, () => {
                        if (o.eyes) shroud(t.a, cols); else if (o.burst) { puffs(t.a, cols, 760, 1.12, HEAP); pool(t.a, 46, 6, cols[1], 320); const p = t.a.centre(); add(1, 0, 200, (c, q) => spikes(c, p.x, p.y, 40 * p.u * k, BURST, q, COLORS.gold, 0.13), t.a); } else puffs(t.a, cols, 900, 1);
                        if (o.pollen) { swirl(t.a, 'dot', cols, 4, 900, 0.52); swirl(t.a, 'dot', ['#fffbd0', '#f3e27a', '#d9b53a', '#9c7a1e'], 4, 760, 0.52); } strike(t.a, t.a.centre(), { kind: o.eyes ? 'veil' : KIND[o.e] || 'veil', cols, k: 0.75, crit: t.crit });
                    });
                });
            },
            drain(from, T, o, dir) { // a barbed feeler shoots out and takes hold; what it draws out of them runs back along it, and its end comes home last
                const cols = COLORS.life, me = o.caster.a, k = size(); T.forEach((t) => {
                    const u = large(o, t), ms = when('drain', from, t), N = 26, bend = (n) => (n % 2 ? -1 : 1), way = bend(Math.round(t.p.x)) * 0.1, all = ms + SIP, a0 = { x: from.x, y: from.y }, z0 = { x: t.p.x, y: t.p.y }, past = t.miss ? 60 * u * dir : 0;
                    add(1, 0, t.miss ? ms + 220 : all + 60, (c, q, age) => {
                        const a = me.seat ? me.origin() : a0, z = t.a.seat ? t.a.centre() : z0, dx = z.x + past - a.x, dy = z.y - a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
                        const head = t.miss ? clamp(age / ms) : age < ms ? age / ms : 1 - Math.pow(ramp(age, ms + SIP * 0.52, all), 1.5), low = t.miss ? ramp(age, ms * 0.6, ms + 200) : 0; if (head - low < 0.015) return;
                        const at = (v) => { const s = Math.sin(Math.PI * v) * L * way + Math.sin(v * 11 - age * 0.02) * 3.4 * u * Math.sin(Math.PI * v); return [a.x + dx * v + nx * s, a.y + dy * v + ny * s]; }, P = rand(N, (i) => at(lerp(low, head, i / (N - 1))));
                        for (const [col, w] of [[cols[3], 7.6], [cols[2], 5.4], [cols[1], 1.9]]) band(c, P, (v) => w * u * k * (0.62 + 0.38 * v) * Math.min(1, (1 - v) * 14 + 0.4) * (t.miss ? 1 - ramp(age, ms, ms + 200) : 1), col);
                        if (age > ms && !t.miss) for (let i = 0; i < 6; i++) { // mouthfuls, one after another, from them to us
                            const v = 1 - (age - ms - 20 - i * 42) / 215;
                            if (v > head || v < 0 || v > 1) continue;
                            const [x, y] = at(v), r = (10 + 2.6 * seeded(i)) * u * k * Math.min(1, (1 - v) * 9 + 0.35);
                            halo(c, x, y, r * 1.8, cols[2]);
                            stamp(c, S.dot, x, y, r * 1.1, 0, cols[3]);
                            stamp(c, S.dot, x, y, r * 0.92, 0, cols[2]);
                            stamp(c, S.dot, x - r * 0.24, y - r * 0.26, r * 0.36, 0, cols[0]);
                        }
                        const [hx, hy] = P[N - 1], an = Math.atan2(hy - P[N - 3][1], hx - P[N - 3][0]),
                            grip = t.miss ? 0 : ramp(age, ms - 20, ms + 70) * (1 - ramp(age, ms + SIP * 0.5, ms + SIP * 0.6)),
                            s = 23 * u * k * Math.min(1, age / 50) * (1 - ramp(age, t.miss ? ms : all - 60, t.miss ? ms + 200 : all + 20));
                        if (s < 1) return;
                        halo(c, hx, hy, s * 1.3, cols[2], 1.1);
                        for (const w of [-1, 0, 1]) {
                            const b = an + w * lerp(0.62, 0.95, grip), e = an + w * lerp(0.1, -0.75, grip),
                                R = [
                                    [hx, hy], [hx + Math.cos(b) * s * 0.75, hy + Math.sin(b) * s * 0.75],
                                    [hx + Math.cos(b) * s * 0.75 + Math.cos(e) * s * 0.8, hy + Math.sin(b) * s * 0.75 + Math.sin(e) * s * 0.8]
                                ];
                            for (const [col, h] of [[cols[3], 0.2], [cols[1], 0.11]])
                                band(c, curve(R[0], R[1], R[2], 7), (v) => s * h * (1 - v * 0.92), col);
                        }
                        stamp(c, S.dot, hx, hy, s * 0.34, 0, cols[2]); stamp(c, S.dot, hx, hy, s * 0.18, 0, cols[0]);
                    });
                    if (t.miss) return;
                    FX.later(ms, () => { const p = t.a.centre(); strike(t.a, p, { kind: 'life', cols, k: 0.8, crit: t.crit }); add(1, 0, 300, (c, q) => ring(c, p.x, p.y, 36 * u * (1 - outCubic(q)), 36 * u * (1 - outCubic(q)), 5 * u * Math.sin(q * Math.PI), cols[1]), t.a); });
                    FX.later(ms + 240, () => { const c0 = me.origin(); hoop(c0.x, c0.y, 17, 4.5, cols[1], 240, 1, 0, c0.u, 1, me); });
                    FX.later(all, () => { const c0 = me.centre(); hoop(c0.x, c0.y, 30, 5, cols[1], 320, 1, 0, c0.u, 1, me); crosses(me, 6); });
                });
            },
            blast(from, T, o, dir) {
                const cols = COLORS.fire, { u, R } = lanes(o, T, dir, from.x), gap = 13 + (R.length - 1) * 3; add(1, 0, 180, (c, q) => { const p = o.caster.a.origin(); spikes(c, p.x, p.y, 28 * p.u, SHARDS, q, cols); });
                for (const r of R) {
                    for (let d = 4, i = 0; d < r.L + 14; d += gap, i++) {
                        const [x, y0] = r.at(d), y = y0 + (i % 2 ? 5 : -4) * u,
                            h = (i % 2 ? 26 : 38) * (0.7 + 0.5 * Math.min(1, d / r.L)) * rnd(0.85, 1.12), s = rnd(0, 9);
                        add(
                            !r.back && i % 2 ? 1 : 0, Math.max(0, gets('blast', d) - 40), 330,
                            (c, q, age) => {
                                const H = h * u * outBack(clamp(q * 4.2)) * (1 - ramp(q, 0.42, 1));
                                if (H > 2 * u) FX.kit.tongue(c, x + dir * q * 10 * u, y, H * 0.4, H, age, s, cols);
                            }
                        );
                    }
                    // its crest
                    const all = gets('blast', r.L);
                    add(r.back ? 0 : 1, 0, all + 40, (c, q, age) => {
                        const d = Math.min(r.L, front('blast', age)), [x, y] = r.at(d),
                            H = (30 + 26 * (d / r.L)) * u * Math.min(1, age / 60) * (1 - ramp(age, all, all + 40));
                        for (const [k, b, f] of [[0, 0, 1], [1, 13, 0.74], [2, 25, 0.5]])
                            if (H * f > 2) FX.kit.tongue(c, x - dir * b * u, y + (k % 2 ? 3 : 1) * u, H * f * 0.52, H * f, age, k * 2.3, cols);
                    });
                }
                T.forEach((t) => {
                    FX.later(when('blast', from, t) + t.after, () => {
                        pool(t.a, 56, 9, cols[1], 340);
                        fires(t.a, 13, 40, 44, 640, 0, cols);
                        scorch(t.a, 34);
                        if (!t.miss) {
                            const p = t.a.centre(); boom(t.a, p, 34, cols); strike(t.a, p, { kind: 'fire', cols, k: 1.05, crit: t.crit, soft: true });
                        }
                    });
                });
            },
            meteor(from, T, o, dir) { // all of them set out from the same height above the upper row, though never out of sight; a lower one just has further to fall, and starts no further back
                const cols = COLORS.fire; T.forEach((t, n) => {
                    const sky = Math.min(foot(t.a).y, ...(t.u.isPlayer ? battle.players : battle.monsters).filter((v) => Stage.placed(v) && v.actor.live).map((v) => foot(v.actor).y));
                    const f = foot(t.a), u = f.u, ms = when('meteor', from, t), up = ms - FALL, sy = Math.max(sky - 262 * u, Stage.pad - 6 * u),
                        sx = f.x - dir * 94 * u, r = 15 * u * size(), a = Math.atan2(f.y - 16 * u - sy, f.x - sx),
                        all = Math.hypot(f.y - 16 * u - sy, f.x - sx);
                    FX.sink(t.u, ms + 420);
                    FX.sink(o.caster.u, up + 120);
                    { // first a flare climbs from the staff to the place in the sky it will come from
                        const mid = [lerp(from.x, sx, 0.34), Math.min(from.y, sy) - 34 * u], P = curve([from.x, from.y], mid, [sx, sy], 40);
                        if (!n && !t.after) add(1, 0, 130, (c, q) => { const p = o.caster.a.origin(); spikes(c, p.x, p.y, 26 * u, SHARDS, q, cols); });
                        add(1, 0, up + 160, (c, q0, age) => {
                            const q = outSine(clamp(age / up)), gone = clamp((age - up) / 160), [x, y] = onto(P, q), len = 0.5 * (1 - gone);
                            comet(c, len > 0.02 ? tailOf(P, q, Math.min(len, q)) : null, x, y, 9.6 * u * size(), cols, age, gone, 0.4);
                            if (!gone) {
                                halo(c, x, y, 21 * u * size(), cols[2], 1.1); stamp(c, S.star, x, y, 17 * u * size(), age * 0.012, cols[0]);
                            }
                        });
                        for (let i = 1; i < 7; i++) { const [x, y] = onto(P, outSine(i / 7)); spray(2, { x, y, u, wait: (up * i) / 7, v: [14, 60], ms: [200, 340], s: [3, 4.8], shape: 'ember', cols, g: 120 }); }
                    }
                    add(0, up - 60, ms - up + 60, (c, q) => { const R = 30 * u * outCubic(q * 1.6 > 1 ? 1 : q * 1.6); c.globalAlpha = 0.9; ring(c, f.x, f.y, R, R * 0.3, 3 * u, cols[2]); ring(c, f.x, f.y, R * (1 - q), R * 0.3 * (1 - q), 2 * u, cols[1]); }, t.a);
                    add(1, up - 20, 230, (c, q) => { spikes(c, sx, sy, 44 * u, SHARDS, q, cols); halo(c, sx, sy, 26 * u * Math.sin(Math.PI * q), cols[2], 1.3); }); // the sky lights up where it breaks through
                    add(1, up, FALL, (c, q, age) => {
                        const e = q * q * 0.6 + q * 0.4, X = lerp(sx, f.x, e), Y = lerp(sy, f.y - 16 * u, e),
                            k = 0.3 + 0.7 * outCubic(clamp(age / 90)), D = Math.min(96 * u, all * e),
                            tail = rand(12, (i) => [X - Math.cos(a) * D * (i / 11), Y - Math.sin(a) * D * (i / 11)]);
                        comet(c, D > 6 * u ? tail : null, X, Y, r * 1.12 * k, cols, age, 0, 0.5);
                        c.translate(X, Y);
                        c.rotate(age * 0.006);
                        c.scale(r * k, r * k);
                        for (
                            const [col, ...p] of [
                                ['#5b2a2a', -0.7, -0.45, 0.05, -0.85, 0.72, -0.4, 0.8, 0.3, 0.2, 0.8, -0.55, 0.62, -0.85, 0.1],
                                ['#8a4338', -0.7, -0.45, 0.05, -0.85, 0.4, -0.55, 0.1, 0.1, -0.6, 0.2, -0.85, 0.1],
                                ['#ffc145', 0.1, 0.1, 0.45, -0.1, 0.35, 0.2, 0.1, 0.5]
                            ]
                        ) {
                            c.fillStyle = col; c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); c.fill();
                        }
                    }, t.a);
                    FX.later(ms, () => {
                        const g = foot(t.a);
                        FX.shake(n ? 3 : 5);
                        pool(t.a, 62, 10, cols[1], 380);
                        fires(t.a, 11, 34, 44, 700, 20, cols);
                        cracks(t.a, 0.8, cols);
                        scorch(t.a, 38);
                        boom(t.a, { x: g.x, y: g.y - 30 * u, u }, 46 * size(), cols);
                        if (!t.miss) strike(t.a, t.a.centre(), { kind: 'fire', cols, k: 1.15, crit: t.crit, soft: true });
                    });
                });
            },
            // ── help ──
            heal(from, T, o, dir) {
                const cols = COLORS.holy, k = o.big || 1; T.forEach((t) => {
                    let wait = 0;
                    if (o.toss && t.a !== o.caster.a) {
                        wait = 240;
                        flight(from, t, far(from, t.p) * 0.34, wait, dir, (c, tail, x, y, ang, q, age, gone) => {
                            if (tail) band(c, tail, (v) => 3 * t.p.u * (1 - v), cols[1]);
                            if (gone) return;
                            const s = 6.4 * t.p.u;
                            c.translate(x, y);
                            c.rotate(age * 0.012);
                            stamp(c, S.dot, 0, s * 0.2, s, 0, cols[3]);
                            stamp(c, S.dot, 0, s * 0.2, s * 0.8, 0, cols[2]);
                            stamp(c, S.plus, 0, s * 0.2, s * 0.46, 0, '#fff');
                            c.fillStyle = '#c98a4b';
                            c.fillRect(-s * 0.32, -s * 1.3, s * 0.64, s * 0.56);
                        }, { len: 0.3 });
                    }
                    FX.later(wait, () => {
                        const f = foot(t.a), u = f.u;
                        seal(t.a, 32 * k, cols, 760, 'plus');
                        if (o.ribbon) ribbon(t.a, cols, 720);
                        add(0, 0, 620, (c, q) => {
                            const p = t.a.centre(); halo(c, p.x, p.y, 46 * u * k * outCubic(clamp(q * 3)), cols[2], Math.sin(q * Math.PI) * 1.1);
                        });
                        crosses(t.a, 6 * k);
                        hoop(t.a.centre().x, t.a.centre().y, 34 * k, 5, cols[1], 340, 1, 0, u, 1, t.a);
                    });
                });
            },
            revive(from, T, o) {
                const cols = COLORS.holy;
                T.forEach((t) => {
                    const f = foot(t.a), u = f.u;
                    seal(t.a, 40, cols, 1200, 'plus');
                    add(2, 0, 1000, (c, q, age, side) => {
                        const w = 30 * u * outBack(q * 4) * (1 - ramp(q, 0.68, 1)), top = f.y - 260 * u;
                        for (
                            const [col, k, al] of side ? [[cols[1], 0.5, 0.35], [cols[0], 0.2, 0.55]] : [[cols[2], 1.2, 0.4], [cols[1], 0.86, 0.5]]
                        ) {
                            c.globalAlpha = al;
                            c.fillStyle = col;
                            c.beginPath();
                            c.moveTo(f.x - w * k, f.y);
                            c.lineTo(f.x - w * k * 0.82, top);
                            c.lineTo(f.x + w * k * 0.82, top);
                            c.lineTo(f.x + w * k, f.y);
                            c.ellipse(f.x, f.y, w * k, w * k * 0.26, 0, 0, Math.PI);
                            c.fill();
                        }
                    }, t.a);
                    ribbon(t.a, cols, 1000);
                    spray(16, {
                        on: t.a, x: f.x, y: f.y, u, over: 500, v: [60, 150], dir: -Math.PI / 2, arc: 0.2, ms: [700, 1100], s: [3.4, 6], r: [4, 30],
                        flat: 0.6, shape: ['plus', 'star'], cols, drag: 0.6
                    });
                });
            },
            aura(from, T, o) {
                const cols = COLORS[o.e] || COLORS.gold, me = o.caster;
                seal(me.a, 44, cols, 1050, null);
                const f = foot(me.a);
                for (const w of [0, 130]) hoop(f.x, f.y, 150, 9, cols[w ? 2 : 1], 560, 0, w, f.u, 0.3, me.a);
                T.forEach((t) => {
                    const d = t.a === me.a ? 60 : 160 + far(me.p, t.p) / t.p.u * 0.35;
                    FX.later(d, () => {
                        const g = foot(t.a);
                        if (t.a !== me.a) seal(t.a, 30, cols, 800, null);
                        rise(t.a, cols, 5, 720);
                        spray(7, {
                            on: t.a, x: g.x, y: g.y, u: g.u, over: 220, v: [60, 130], dir: -Math.PI / 2, arc: 0.12, ms: [480, 760], s: [2.6, 4.6],
                            r: [14, 28], flat: 0.35, shape: PARTICLE[o.e] || 'star', cols, drag: 0.8
                        });
                    });
                });
            },
            buff(from, T, o, dir) { // some have a mark of their own, the rest a burst of light
                const cols = COLORS[o.e] || COLORS.gold, me = T[0] || o.caster, a = me.a, u = me.p.u, own = o.aim || o.shell || o.ground || o.trio || o.spikes || o.ghost; seal(a, 34, cols, 820, null); if (!own || o.aim) rise(a, cols, 4, 760);
                if (!own) { add(0, 0, 340, (c, q) => { const p = a.centre(); spikes(c, p.x, p.y, 62 * u * size(), BURST, q, cols, 0.12); }); hoop(me.p.x, me.p.y, 40, 6, cols[1], 340, 1, 0, u, 1, a); }
                if (o.aim) lock(a, cols, null, 560, 15, 290);
                if (o.shell) shell(a, cols);
                if (o.ground) { cracks(a, 0.7, cols); pool(a, 54, 8, cols[1], 380); plates(a); }
                if (o.trio) trio(a);
                if (o.spikes) thorns(a, cols);
                if (o.ghost) FX.whiff(me.p, dir);
                if (o.e === 'blood') fires(a, 9, 26, 26, 620, 0, COLORS.blood);
            },
            taunt(from, T, o, dir) { // a shout that runs on to the last of them; each takes it up as it gets there
                const cols = COLORS[o.e] || COLORS.gold, me = o.caster, u = me.p.u, m = spot(me.a, 0.4 * dir, 0.3),
                    foes = (me.u && me.u.isPlayer ? battle.monsters : battle.players).filter((x) => x.hp > 0 && Stage.placed(x)),
                    off = foes.map((x) => { const p = x.actor.centre(); return [Math.abs(p.x - m.x) / u, p.y]; }),
                    ys = off.length ? off.map((d) => d[1]) : [m.y], mid = (Math.min(...ys) + Math.max(...ys)) / 2,
                    reach = Math.max(90, ...off.map((d) => d[0])), tall = Math.max(36, (Math.max(...ys) - mid) / u + 24), all = gets('taunt', reach);
                for (const x of [me.u, foes[0]]) if (x) FX.sink(x, all + 260); // tall as it is, it passes in front of the bars of both sides
                for (let i = 0; i < 3; i++)
                    add(1, i * 85, all + 90, (c, q, age) => {
                        const r = Math.min(reach, 14 + front('taunt', age) * (1 - 14 / reach)),
                            open = Math.asin(clamp((tall * Math.min(1, 0.3 + r / (reach * 0.7))) / r, 0.05, 0.62)),
                            w = Math.min(1, age / 70) * (1 - ramp(age, all - 60, all + 90));
                        if (w < 0.22) return;
                        c.translate(m.x, lerp(m.y, mid, ramp(r / reach, 0, 0.8))); /* from the mouth, and level with all of them when it gets there */
                        c.scale(dir, 1);
                        for (const [col, k] of [[cols[2], 1], [cols[0], 0.42]])
                            bow(c, 0, 0, r * u, 1, -open, open, (9.5 - i * 1.4) * u * k * w, col, 0.5);
                    });
                foes.forEach((x, i) => FX.later(gets('taunt', off[i][0]), () => { angry(x.actor); if (x.actor.jolt) x.actor.jolt(); }));
            },
        };

        // ── parts several of them share ──
        const DUST = ['#ffffff', '#c9cbe6', '#9b9dc4', '#6c6e99'], ROCK = ['#ffffff', '#8b8db4', '#565981', '#33355a'], BURST = around8(13, 0.2, 0.8), PARTICLE = { fire: 'ember', water: 'drop', nature: 'leaf', veil: 'moon', blood: 'ember', holy: 'plus' };
        const after = {
            fire(a, p, k) {
                fires(a, 9, 24, 34 * k, 520, 0, COLORS.fire);
                spray(6, {
                    on: a, x: p.x, y: p.y, u: p.u, wait: 60, v: [40, 110], dir: -Math.PI / 2, arc: 0.7, ms: [420, 700], s: [2.8, 4.6], r: [2, 16],
                    shape: 'ember', cols: COLORS.fire, drag: 1.4, g: -30
                });
                if (k > 0.8) boom(a, p, 30 * k, COLORS.fire);
            },
            water(a, p) { pool(a, 38, 5.5, COLORS.water[1], 420, 60); spray(7, { on: a, x: p.x, y: p.y, u: p.u, v: [90, 170], dir: -Math.PI / 2, arc: 0.9, ms: [420, 620], s: [3, 5], shape: 'drop', cols: COLORS.water, g: 480, drag: 0.8 }); },
            nature(a) { swirl(a, 'leaf', COLORS.nature, 6, 520); }, veil(a, p) { spray(5, { on: a, x: p.x, y: p.y, u: p.u, v: [30, 80], ms: [420, 700], s: [3, 4.6], shape: 'moon', cols: COLORS.veil }); },
        };
        const SOOT = ['#ffffff', '#8486ac', '#65678f', '#474970'], DRIFT = [[-0.3, 0.27, 0.1], [-1, 0.2, 0], [0.42, 0.15, 0.05]]; // where each puff goes, its size and its turn: all off to the back, never across a face
        /** An explosion on somebody: a white core with fire around it that burns out from the middle, so that one lumpy ring is left and wears thin all round at once; then a few puffs of smoke that drift off behind */
        function boom(a, p, R, cols) {
            const { x, y, u } = p, N = 90, L = rand(9, (i) => ({ a: (i / 9) * TAU + rnd(-0.16, 0.16), d: rnd(0.52, 0.64), r: rnd(0.38, 0.5) })), way = a.rig ? -1 : 1; L.push({ a: 0, d: 0, r: 0.7 });
            /** How far out the lumps reach in every direction, when they are f times their size */
            const edge = (f) => rand(N, (i) => {
                let far = 0;
                for (const l of L) {
                    const t = (i / N) * TAU - l.a, d = l.d * (0.5 + 0.5 * f), r = l.r * f, h = r * r - Math.pow(d * Math.sin(t), 2);
                    if (h > 0) far = Math.max(far, d * Math.cos(t) + Math.sqrt(h));
                }
                return far;
            }),
                [out, fire, hot] = [1.14, 0.98, 0.76].map(edge);
            add(1, 0, 300, (c, q) => {
                const g = (0.55 + 0.45 * outQuint(q * 2)) * R * u, open = Math.pow(ramp(q, 0.26, 1), 0.8), up = q * q * 7 * u; if (open > 0.94) return;
                const line = (r, back) => { for (let j = 0; j <= N; j++) { const i = back ? N - j : j, t = (i / N) * TAU, X = x + Math.cos(t) * r(i % N) * g, Y = y + Math.sin(t) * r(i % N) * g - up; if (j) c.lineTo(X, Y); else c.moveTo(X, Y); } c.closePath(); }, hole = (i) => open * out[i];
                for (const [e, k, col] of [[out, 1, cols[3]], [fire, 1, cols[2]], [hot, 1 - 0.26 * q, cols[1]], [hot, 0.72 * (1 - q * 3.4), '#ffffff']]) { if (k <= 0.05) continue; c.fillStyle = col; c.beginPath(); line((i) => Math.max(e[i] * k, hole(i))); if (open) line(hole, true); c.fill(); }
            }, a);
            add(1, 170, 330, (c, q) => {
                for (const [d0, r, w] of DRIFT) {
                    const t = clamp((q - w) / 0.9), s = R * u * r * Math.min(1, 0.5 + t * 2.4) * (1 - Math.pow(ramp(t, 0.34, 1), 1.3)),
                        d = R * u * (0.94 + 0.5 * outCubic(t));
                    if (t <= 0 || s <= 1.4) continue;
                    const X = x + way * Math.cos(d0) * d, Y = y + Math.sin(d0) * d * 0.8 - t * 12 * u,
                        z = s * FX.kit.clear(a, X, Y, q, (s / u) * 0.7);
                    if (z > 1.4) tuft(c, X, Y, z, SOOT, u);
                }
            }, a);
            add(1, 50, 230, (c, q) => { const e = outCubic(q), W = 6 * u * (1 - Math.pow(q, 1.7)); if (W > 1.4) ring(c, x, y, R * u * lerp(0.86, 1.34, e), R * u * lerp(0.86, 1.34, e), W, cols[1]); }, a); // a ring that runs ahead of it, never across the white of its core
        }
        function gore(a, p, dir) { spray(10, { on: a, x: p.x, y: p.y, u: p.u, r: [15, 24], wait: 40, v: [90, 230], dir, arc: 0.7, ms: [380, 640], s: [3, 5.6], shape: 'drop', cols: COLORS.blood, g: 520, drag: 1.2 }); }
        const scorch = (a, r) => {
            if (away(a)) return;
            const f = foot(a);
            let left = 1, was = 0;
            add(0, 0, 900, (c, q, age) => {
                if (a.abroad) left = Math.max(0, left - (age - was) / 150); /* it does not stay behind alone */
                was = age;
                const s = (1 - ramp(q, 0.55, 1)) * f.u * r * left;
                if (s < 1) return;
                c.fillStyle = '#14121f';
                c.beginPath();
                c.ellipse(f.x, f.y, s, s * 0.28, 0, 0, TAU);
                c.fill();
                c.fillStyle = '#3a1d22';
                c.beginPath();
                c.ellipse(f.x, f.y - f.u, s * 0.7, s * 0.18, 0, 0, TAU);
                c.fill();
            });
        };
        /** Ice standing up round somebody's feet, behind and in front */
        function freeze(a, n, k, ms) {
            const L = rand(n, (i) => { const t = (i + 0.5) / n; return { x: (t - 0.5) * 2, h: rnd(20, 34) * k * (1.2 - Math.abs(t - 0.5)), w: rnd(10, 15) * k, d: i * 14, s: i % 2 }; }), wide = girth(a) * 1.02;
            for (const l of L) add(l.s ? 1 : 0, l.d, ms, (c, q) => { const f = foot(a), u = f.u; crystal(c, f.x + l.x * wide * u, f.y + (l.s ? 5 : -2) * u, l.w * u, (l.s ? 0.62 : 1.25) * l.h * u, l.x * 9 * u, outBack(q * 6.5) * (1 - ramp(q, 0.68, 1)), COLORS.ice); }, null, a);
            spray(6, { on: a, x: foot(a).x, y: foot(a).y, u: foot(a).u, wait: ms * 0.7, v: [30, 80], dir: -Math.PI / 2, arc: 1.1, ms: [300, 480], s: [2.4, 4], r: [6, 26], shape: 'shard', cols: COLORS.ice, g: 260 });
        }
        /** Creepers: out of the soil on either side of somebody, then twice across the front of the body, up to the chest. up 0..1: how far they have grown */
        const PI = Math.PI, VINES = [ // [thickness, [how far along, angle round the body, height 0..1]]
            [1, [[0, PI, 0], [0.2, PI * 0.98, 0.15], [0.5, 0, 0.5], [0.68, -PI, 0.64], [1, -PI * 1.8, 1]]], [0.9, [[0, 0, 0], [0.16, PI * 0.02, 0.1], [0.46, PI, 0.35], [0.66, PI * 2, 0.5], [1, PI * 2.85, 0.8]]],
        ].map(([fat, K]) => {
            const N = 46;
            let P = rand(N, (j) => {
                const v = j / (N - 1);
                let n = 1;
                while (n < K.length - 1 && K[n][0] < v) n++;
                const a = K[n - 1], b = K[n], q = (v - a[0]) / (b[0] - a[0]);
                return [v, lerp(a[1], b[1], q), lerp(a[2], b[2], q)];
            });
            for (let k = 0; k < 4; k++)
                P = P.map((p, j) => (j && j < N - 1 ? [
                    p[0], (P[j - 1][1] + 2 * p[1] + P[j + 1][1]) / 4, (P[j - 1][2] + 2 * p[2] + P[j + 1][2]) / 4
                ] : p));
            return [fat, P];
        });
        function tangle(c, a, up, t, side) {
            if (up < 0.02) return; const s = a.shape, most = a.rig ? 21 : a.airborne ? 24 : 36, cols = COLORS.nature, u = foot(a).u, low = s.bottom + 1.5, high = lerp(s.bottom, s.top, a.rig ? 0.5 : 0.68);
            for (const [fat, way] of VINES) {
                const P = way.filter((w) => w[0] <= up).map(([v, an, h]) => {
                    const y = lerp(low, high, h), yb = Math.min(y, s.bottom - 2),
                        rr = Math.min(s.half(yb), most) * 1.05 + 1.5 + 12 * Math.pow(1 - ramp(v, 0, 0.2), 1.4),
                        q = a.point(s.mid(yb) + Math.cos(an) * rr, y + Math.sin(an) * 3.4 + Math.sin(t * 0.004 + v * 6) * 0.35);
                    return [q.x, q.y, Math.sin(an) >= -0.08 ? 1 : 0, v];
                });
                if (side && P.length) { const b = P[0]; for (const [w, h, dy, col] of [[10.5, 4.2, 0.7, '#4d3320'], [8.6, 3, -0.2, '#7a5233']]) { c.fillStyle = col; c.beginPath(); c.ellipse(b[0], b[1] + dy * u, w * fat * u, h * fat * u, 0, 0, TAU); c.fill(); } }
                const thick = (v) => lerp(4.3, 1.7, Math.pow(v, 0.9)) * fat * u * clamp((up - v) * 7 + 0.12);
                let run = [];
                const flush = () => {
                    if (run.length > 1) {
                        const w0 = run[0][3], w1 = run[run.length - 1][3];
                        for (const [col, k, d] of [[cols[3], 1.18, 1], [cols[2], 0.94, -0.1], [cols[1], 0.3, -1.5]])
                            band(c, run.map((p) => [p[0], p[1] + d * u * fat]), (q) => thick(lerp(w0, w1, q)) * k, col);
                    }
                    run = [];
                };
                P.forEach((p) => { if (p[2] === side) run.push(p); else if (run.length) { run.push(p); flush(); } }); flush();
                P.forEach((p, j) => { if (j % 6 === 5 && p[2] === side) { const g = clamp((up - p[3]) * 6), d = j % 12 === 5 ? 1 : -1; PIECE.leaf(c, p[0] + d * 3.6 * u, p[1] - 4.6 * u, 6.6 * fat * u * g, -Math.PI / 2 + d * (0.75 + Math.sin(t * 0.005 + j) * 0.12), cols); } });
            }
        }
        /** Smoke swelling up: a few clouds of very different sizes, the big ones behind somebody, two small ones in front of the legs. They part, climb and shrink away. low: how far down the big ones start */
        const HEAP = [[-0.86, 0.5, 16.5, 0, 0], [0.98, -0.3, 11, 0, 0.07], [0.62, 0.95, 6.6, 1, 0.12]]; // a big one low on one side, a smaller one behind the other shoulder, a small one at the feet
        const BANK = [[-0.98, 0, 15, 0, 0], [1.02, -0.16, 12, 0, 0.06], [0.1, -0.9, 9.6, 0, 0.12], [-0.66, 0.78, 7.4, 1, 0.05], [0.8, 0.88, 5.4, 1, 0.11]];
        function puffs(a, cols, ms, k = 1, bank = BANK) {
            const turn = bank === HEAP && Math.random() < 0.5 ? -1 : 1, L = bank.map(([x, y, r, f, d]) => ({ x: x * turn * rnd(0.94, 1.1), y, r: r * rnd(0.92, 1.1) * k, f, d }));
            for (const side of [0, 1])
                add(side, 0, ms, (c, q) => {
                    const p = a.centre(), u = p.u, g = girth(a) + 3, left = still(a);
                    for (const b of L) {
                        const t = clamp((q - b.d) / (1 - b.d));
                        if (b.f !== side || t <= 0) continue;
                        const R = b.r * u * (0.45 + 0.55 * outBack(clamp(t * 4.5))) * (1 - Math.pow(ramp(t, 0.42, 1), 1.4)) * left;
                        if (R > 1.2)
                            tuft(
                                c, p.x + b.x * (g * (0.4 + 0.6 * outQuint(t * 1.4)) + t * 10) * u, p.y + (b.y * 20 - (side ? 5 : 20) * t * t) * u, R,
                                cols, u
                            );
                    }
                }, null, a);
        }
        /** Dark ribbons that close in round a head and tighten over the eyes */
        function shroud(a, cols) {
            add(2, 0, 720, (c, q, age, side) => {
                if (!a.seat) return;
                for (const [i, from] of [0, 2.1, 4.2].entries()) {
                    const head = outCubic(clamp((q - i * 0.05) * 1.7)), tail = Math.max(ramp(q, 0.4, 1), 1 - still(a)), N = 34, P = [];
                    if (head - tail < 0.03) continue;
                    const e = a.eyes[0], mid = a.skin((e[0] + e[2]) / 2, (e[1] + e[3]) / 2);
                    for (let j = 0; j <= N; j++) {
                        const v = lerp(tail, head, j / N), an = from + v * 7.2,
                            r = (Math.hypot(e[2] - e[0], e[3] - e[1]) * 0.5 * (a.seat.w / (a.rig ? BOX : 100)) / mid.u + 24 * (1 - v) + 3) * mid.u;
                        P.push([
                            mid.x + Math.cos(an) * r, mid.y + Math.sin(an) * r * 0.24 + (i - 1) * 17 * (1 - v) * mid.u, Math.sin(an) >= 0 ? 1 : 0,
                            j / N
                        ]);
                    }
                let run = [];
                const flush = () => {
                    if (run.length > 1) {
                        const t0 = run[0][3], t1 = run[run.length - 1][3];
                        for (const [col, k, d] of [['#2b2450', 1, 0.8], [cols[3], 0.8, -0.3], [cols[2], 0.2, -1.8]])
                            band(
                                c, run.map((p) => [p[0], p[1] + d * mid.u]),
                                (t) => 5.4 * mid.u * k * Math.pow(Math.sin(Math.PI * clamp(lerp(t0, t1, t) * 0.94 + 0.03)), 0.6), col
                            );
                    }
                    run = [];
                };
                for (const p of P) { if (p[2] === side) run.push(p); else if (run.length) { run.push(p); flush(); } }
                flush(); } }, null, a);
        }
        /** Bits circling a body once, passing behind and in front of it */
        function swirl(a, shape, cols, n, ms, top = 0.2) {
            const L = rand(many(n), (i) => ({ a: (i / n) * TAU, y: rnd(top, 0.85), s: rnd(3.6, 5.8), w: rnd(0.8, 1.2) }));
            add(2, 0, ms, (c, q, age, side) => {
                for (const l of L) {
                    const an = l.a + outCubic(q) * 5.5 * l.w;
                    if ((Math.sin(an) >= 0 ? 1 : 0) !== side) continue;
                    const p = spot(a, 0, l.y), r = (girth(a) + 7) * p.u;
                    PIECE[shape](
                        c, p.x + Math.cos(an) * r, p.y + Math.sin(an) * r * 0.26 - q * 10 * p.u, l.s * p.u * Math.sin(Math.PI * Math.pow(q, 0.6)) ,
                        an * 1.4, cols
                    );
                }
            }, null, a);
        }
        /** A sign on the ground under somebody, turning slowly */
        function seal(a, r, cols, ms, sign) {
            const turn = rnd(0, 3); add(0, 0, ms, (c, q, age) => {
                const f = foot(a), u = f.u, g = outBack(clamp(q * 4.5)), w = 1 - ramp(q, 0.66, 1), R = r * u * g;
                if (w <= 0) return;
                c.translate(f.x, f.y);
                c.scale(1, 0.3);
                c.fillStyle = cols[2];
                c.globalAlpha = 0.2 * w;
                c.beginPath();
                c.arc(0, 0, R, 0, TAU);
                c.fill();
                c.globalAlpha = 1;
                ring(c, 0, 0, R, R, 3.4 * u * w, cols[1]);
                ring(c, 0, 0, R * 0.74, R * 0.74, 1.9 * u * w, cols[2]);
                c.rotate(turn + age * 0.0012);
                for (let i = 0; i < 6; i++) {
                    c.save();
                    c.rotate((i / 6) * TAU);
                    c.translate(R * 0.87, 0);
                    stamp(c, sign ? S[sign] : S.ember, 0, 0, (sign ? 4.6 : 5.6) * u * w, 0, cols[0]);
                    c.restore();
                }
                for (let i = 0; i < 3; i++) {
                    c.save();
                    c.rotate((i / 3) * TAU - age * 0.0032);
                    band(
                        c, rand(9, (j) => { const an = (j / 8) * 1.5; return [Math.cos(an) * R * 0.5, Math.sin(an) * R * 0.5]; }),
                        (v) => 2.6 * u * w * Math.sin(Math.PI * v), cols[1]
                    );
                    c.restore();
                }
            });
        }
        /** A ribbon winding up round a body */
        function ribbon(a, cols, ms) {
            add(2, 0, ms, (c, q, age, side) => {
                for (const o of [0, Math.PI]) {
                    const head = outCubic(clamp(q * 1.25)), tail = ramp(q, 0.28, 1), N = 40, P = [];
                    for (let i = 0; i <= N; i++) {
                        const v = lerp(tail, head, i / N), p = spot(a, 0, 1.02 - v * (a.rig ? 0.66 : 0.75)), an = o + v * 8,
                            r = (girth(a) * (1.06 - 0.3 * v) + 5) * p.u;
                        P.push([p.x + Math.cos(an) * r, p.y + Math.sin(an) * r * 0.24, Math.sin(an) >= 0 ? 1 : 0, i / N, p.u]);
                    }
                    if (head - tail < 0.02) return;
                    let run = [];
                    const flush = () => {
                        if (run.length > 2) {
                            const t0 = run[0][3], t1 = run[run.length - 1][3], u = run[0][4];
                            for (const [col, k] of [[cols[2], 1], [cols[0], 0.42]])
                                band(c, run, (t) => 2.7 * u * k * Math.sin(Math.PI * clamp(lerp(t0, t1, t) * 0.94 + 0.03)), col);
                        }
                        run = [];
                    };
                    for (const p of P) { if (p[2] === side) run.push(p); else if (run.length) { run.push(p); flush(); } }
                    flush();
                }
            }, null, a);
        }
        /** Arrows pointing up at either side: stronger */
        function rise(a, cols, n, ms) {
            const L = rand(n, (i) => ({ x: (i % 2 ? 1 : -1) * rnd(0.85, 1.15), d: i * 0.075, y: rnd(0.75, 0.95) }));
            add(1, 40, ms, (c, q) => {
                for (const l of L) {
                    const t = clamp((q - l.d) / (1 - l.d * 1.6));
                    if (t <= 0 || t >= 1) continue;
                    const p = spot(a, 0, l.y), g = Math.sin(Math.PI * Math.pow(t, 0.55));
                    const x = p.x + l.x * (girth(a) + 7) * p.u, y = p.y - outCubic(t) * 46 * p.u, s = 7 * p.u * g;
                    stamp(c, S.chev, x, y + s * 0.42, s, 0, cols[3]);
                    stamp(c, S.chev, x, y, s, 0, cols[1]);
                }
            }, null, a);
        }
        /** Sights closing in and locking on */
        function lock(a, cols, fy = 0.45, ms = 520, wide = 15, wait = 0) {
            let shut = null;
            add(1, wait, ms, (c, q, age) => {
                const p = fy !== null ? spot(a, 0, fy) : q > 0.5 && shut ? shut : (shut = a.origin()) /* where they have closed they stay */, u = p.u,
                    g = 1 + 1.6 * (1 - outQuint(q * 2.6)), w = 1 - ramp(q, 0.74, 1), r = wide * u * g;
                c.translate(p.x, p.y);
                c.rotate((1 - outQuint(q * 2.2)) * 1.6);
                ring(c, 0, 0, r, r, 2.6 * u * w, cols[1]);
                for (let i = 0; i < 4; i++) { c.rotate(Math.PI / 2); c.fillStyle = cols[2]; c.fillRect(r - 4 * u, -1.5 * u * w, 9 * u, 3 * u * w); }
                stamp(c, S.dot, 0, 0, 2.6 * u * w * (q > 0.36 ? 1 : 0), 0, cols[0]);
            }, null, a);
        }
        /** The sound is taken away */
        function mute(a) {
            add(1, 0, 460, (c, q) => {
                const E = a.eyes,
                    p = a.skin(E.reduce((s, e) => s + (e[0] + e[2]) / 2, 0) / E.length, Math.max(...E.map((e) => Math.max(e[1], e[3]))) + 11),
                    u = p.u, r = 26 * u * (1 - outCubic(q) * 0.55), /* below the eyes */ w = Math.sin(Math.PI * clamp(q * 1.02));
                for (const k of [1, 0.66]) ring(c, p.x, p.y, r * k, r * k, 4 * u * w * k, COLORS.veil[k === 1 ? 2 : 1]);
            }, null, a);
        }
        /** The mark of temper, as comics draw it */
        const VEIN = new Path2D('M-1 -.3C-.45 -.3 -.3 -.45 -.3 -1H-.02C-.02 -.3 -.3 -.02 -1 -.02ZM.3 -1C.3 -.45 .45 -.3 1 -.3V-.02C.3 -.02 .02 -.3 .02 -1ZM1 .3C.45 .3 .3 .45 .3 1H.02C.02 .3 .3 .02 1 .02ZM-.3 1C-.3 .45 -.45 .3 -1 .3V.02C-.3 .02 -.02 .3 -.02 1Z');
        function angry(a) {
            let seen = 1, was = 0;
            add(1, 0, 900, (c, q, age) => {
                const e = a.eyes[0], p = a.skin(a.rig ? e[2] - 3 : lerp(e[0], e[2], 0.12), Math.min(e[1], e[3]) - (a.rig ? 17 : 19)), u = p.u,
                    s = 12 * u * (0.5 + 0.5 * outBack(q * 6)) * (1 + 0.1 * Math.sin(age * 0.022)) * (1 - ramp(q, 0.84, 1)) * seen;
                seen = clamp(seen + (HUD.taken(p.x, p.y, 8 * u) ? was - age : age - was) / 80);
                was = age; /* a number that comes there has the place to itself */
                stamp(c, VEIN, p.x, p.y + 1.2 * u, s, 0.2, '#7d1f25');
                stamp(c, VEIN, p.x, p.y, s, 0.2, '#ff5d68');
            }, null, a);
        }
        /** From the lower edge of somebody's bars to the upper edge of the row at the foot of the card: what closes round them stays between the two */
        const pane = (a) => { const h = a.unit.hud; if (!h || !a.seat) return [-1e4, 1e4]; const top = Stage.rect(h.mp.el), foot = Stage.rect(h.el.lastChild); return [top.y + top.h, foot.y]; };
        /** A faceted shell closing round somebody, that rings and is gone */
        function shell(a, cols) {
            const [sky, soil] = pane(a), six = rand(6, (i) => [Math.cos((i / 6) * TAU + Math.PI / 6), Math.sin((i / 6) * TAU + Math.PI / 6)]);
            add(1, 60, 820, (c, q) => {
                const p = spot(a, 0, 0.48), u = p.u,
                    R = Math.max(
                        girth(a, 0.5) * 1.32 + 14, (foot(a).y - spot(a, 0, 0).y) / u / 2.32 + (a.rig ? 15 : 9)
                    ) * u * (0.5 + 0.5 * outBack(q * 4.5)),
                    w = 1 - ramp(q, 0.74, 1), H = Math.min(R * 1.16, (soil - sky) / 2 - 4 * u);
                c.translate(p.x, clamp(p.y, sky + H + 4 * u, soil - H - 4 * u));
                c.scale(1, H / R);
                const face = (i, col, al) => {
                    const A = six[i], B = six[(i + 1) % 6];
                    c.globalAlpha = al * w;
                    c.fillStyle = col;
                    c.beginPath();
                    c.moveTo(0, 0);
                    c.lineTo(A[0] * R, A[1] * R);
                    c.lineTo(B[0] * R, B[1] * R);
                    c.closePath();
                    c.fill();
                };
                const lit = Math.floor(q * 14) % 6;
                for (let i = 0; i < 6; i++) face(i, i === lit ? '#fff' : cols[i < 3 ? 2 : 1], i === lit ? 0.42 : 0.24);
                c.globalAlpha = 1;
                c.lineJoin = 'round';
                for (const [col, lw] of [[cols[2], 4.4], [cols[0], 1.6]]) {
                    c.strokeStyle = col;
                    c.lineWidth = lw * u * w;
                    if (c.lineWidth > 0.1) {
                        c.beginPath(); six.forEach(([x, y], i) => (i ? c.lineTo(x * R, y * R) : c.moveTo(x * R, y * R))); c.closePath(); c.stroke();
                    }
                }
            }, null, a);
            FX.later(720, () => { const p = spot(a, 0, 0.5); spray(10, { on: a, x: p.x, y: p.y, u: p.u, v: [60, 130], ms: [320, 520], s: [3, 5], r: 34, shape: 'shard', cols }); });
        }
        /** Fire, water and leaf wheeling round somebody */
        function trio(a) {
            add(2, 0, 1050, (c, q, age, side) => {
                ['fire', 'water', 'nature'].forEach((e, i) => {
                    const an = (i / 3) * TAU + age * 0.0075, p = spot(a, 0, 0.44), g = Math.min(1, q * 7) * (1 - ramp(q, 0.76, 1)),
                        r = (girth(a) + 17) * p.u;
                    if ((Math.sin(an) >= 0 ? 1 : 0) !== side || g < 0.05) return;
                    const at = (b) => [p.x + Math.cos(b) * r, p.y + Math.sin(b) * r * 0.32 - q * 8 * p.u], [x, y] = at(an);
                    comet(c, rand(9, (j) => at(an - j * 0.12)), x, y, 8.4 * p.u * g, COLORS[e], age, 0, 0.2);
                });
            }, null, a);
        }
        /** A shell with thorns all round it, behind the one it guards */
        function thorns(a, cols) {
            const [sky, soil] = pane(a), n = 15, L = rand(n, (i) => [(i / n) * TAU - Math.PI / 2, i % 2 ? 0.86 : 1.06]); add(0, 0, 940, (c, q) => {
                const f = foot(a), t = spot(a, 0, 0), u = f.u, g = (0.5 + 0.5 * outBack(clamp(q * 5))) * (1 - ramp(q, 0.76, 1)),
                    X = (girth(a) + 11) * u * g, Y = Math.min(((f.y - t.y) / 2 + 3 * u) * g, (soil - sky) / 2 - 10 * u * g),
                    H = Math.min(24 * u * g, (soil - sky) / 2 - Y * 0.9) /* how far a thorn reaches */,
                    y = clamp((f.y + t.y) / 2 + 3 * u, sky + Y * 0.9 + H, soil - Y * 0.9 - H);
                if (g < 0.05 || Y < 4 * u) return;
                for (const [an, l] of L) {
                    const x0 = Math.cos(an), y0 = Math.sin(an), bx = f.x + x0 * X * 0.9, by = y + y0 * Y * 0.9,
                        d = lerp(21 * u * g, H * 0.9, Math.abs(y0)) * l, k = Math.hypot(x0 * Y, y0 * X) || 1, nx = (x0 * Y) / k, ny = (y0 * X) / k,
                        w = 7 * u * g;
                    for (const [col, s] of [[cols[3], 1], [cols[2], -1]]) {
                        c.fillStyle = col;
                        c.beginPath();
                        c.moveTo(bx + nx * d, by + ny * d);
                        c.lineTo(bx - ny * w * s, by + nx * w * s);
                        c.lineTo(bx, by);
                        c.closePath();
                        c.fill();
                    }
                }
                for (const [col, k, dy] of [[cols[3], 1, 0], [cols[2], 0.88, -1.5], [cols[3], 0.58, -1.5]]) { c.fillStyle = col; c.beginPath(); c.ellipse(f.x, y + dy * u, X * k, Y * k, 0, 0, TAU); c.fill(); }
            });
        }
        /** Slabs of rock that come up out of the ground and close round somebody */
        function plates(a) {
            const L = rand(7, (i) => ({ a: (i / 7) * TAU + 0.3, h: a.rig ? 0.54 + ((i * 3) % 7) * 0.058 : 0.3 + ((i * 3) % 7) * 0.085, s: rnd(8, 10.5), t: rnd(-0.5, 0.5), d: (i % 3) * 0.05 })); add(2, 0, 860, (c, q, age, side) => { for (const l of L) {
                const t = clamp((q - l.d) / (1 - l.d)), an = l.a + t * 1.5;
                if ((Math.sin(an) >= 0 ? 1 : 0) !== side || t <= 0) continue;
                const f = foot(a), u = f.u, high = (f.y - spot(a, 0, l.h).y) * outBack(clamp(t * 2.6)), shut = ramp(t, 0.62, 0.84),
                    r = (girth(a) + lerp(17, 1, shut)) * u, s = l.s * u * Math.min(1, t * 7) * (1 - ramp(t, 0.84, 1));
                if (s > 1.5 * u) PIECE.chip(c, f.x + Math.cos(an) * r, f.y - high + Math.sin(an) * r * 0.24, s, l.t + t * 1.2, ROCK);
            } }, null, a); FX.later(700, () => { const p = a.centre(); hoop(p.x, p.y, 36, 7, '#dde2f8', 260, 1, 0, p.u, 1, a); });
        }

        FX.eta = (kind, from, to) => (cfg.fx ? eta(kind, from, to) : 0);
        FX.play = (kind, from, targets, o, dir) => { if (!cfg.fx || !from) return; const run = CASTS[kind]; if (run) run(from, targets, o, dir); if (!SUPPORT.has(kind)) for (const t of targets) if (t.miss && /^(claw|arc|thrust|slam|bash)$/.test(kind)) FX.whiff(t.p, dir); };
        Object.assign(FX.kit, { water, boom, tangle, puffs, swirl, seal, ribbon, rise, fires, comet, arrow, flight, crystal, pool, CASTS });
    })();

    // ───────────────────────── where enemies have their eyes ─────────────────────────
    /** For a blindfold: the line the eyes are on, from one side of the head to the other, and how tall a cloth covers them. In units of the enemy's own 100×100 picture */
    const EYES = (() => {
        const raw = `abyssal_imp 9 47 34 38 8|acrobat 27 41 81 60 13|alligator 26 9 58 13 9|anchor_shark 28 11 78 17 10|aquahorse 4 27 46 35 9
|black_bear 13 40 87 40 11|brine_marksman 31 40 79 40 13|butterjerry 6 57 50 57 9|captain_fishhook 17 42 83 42 13|centaur_archer 20 22 45 22 8
|chronofrost_sorcerer 37 35 68 38 9|crab 30 42 71 33 12|crystal_colossus 37 30 70 34 11|cyclops 33 25 73 27 16|demonic_overlord 32 35 69 35 11
|deranged_jester 27 57 73 57 12|dodocamel 12 8 33 11 9|draco 35 31 65 31 9|dryad 29 31 66 31 12|dusk_revenant 19 36 57 36 11|elder_dragon 3 37 24 27 8
|elementalist 41 37 74 34 10|enchanted_bishop 33 35 68 35 10|enchanted_king 30 35 73 35 10|enchanted_knight 33 34 67 34 13
|enchanted_pawn 31 35 72 35 11|enchanted_queen 32 35 76 35 11|enchanted_rook 29 32 71 32 13|evergreen_dragon 3 41 24 34 8|eye 8 53 92 53 24
|eyes 4 39 94 39 17,4 77 94 77 17|flame_sorcerer 31 34 67 37 10|fly 6 27 69 24 15|frog 38 21 94 15 14|frost_sniper 45 31 83 31 10
|frostfire_dragon 17 34 40 32 8|gemini 16 27 45 27 9,57 27 87 27 9|giant_mantis 31 34 76 38 11|giant_scorpion 21 67 63 71 10
|giant_shoebill 39 20 64 22 9|gobo_boomy 17 43 83 43 12|gobo_chieftain 17 43 83 43 12|gobo_shooty 18 43 82 43 12|gobo_slashy 18 43 82 43 12
|gobo_smashy 18 43 82 43 12|gobo_stabby 18 43 82 43 12|granite_golem 26 35 77 35 11|griffin 12 53 36 49 8|grizzly_bear 17 30 83 30 11
|gummy_bear 14 38 84 38 12|ice_sorcerer 44 37 76 34 10|infernal_warlock 30 39 70 39 10|jackalope 14 56 61 56 11|juggler 39 36 76 61 12
|jungle_sprite 35 37 66 37 8|leo 32 33 67 33 9|luna_empress 42 32 56 29 6|magician 30 54 79 54 13|magnetic_golem 22 29 84 29 12
|manticore 11 62 44 60 9|marine_huntress 8 12 26 6 7|mimic 20 38 82 45 12|myconid 24 80 76 80 9|nom_nom 24 21 81 30 15|novice_sorcerer 31 34 65 37 10
|orion 39 23 77 28 10|panda 11 38 90 38 16|pegasus 36 25 66 30 9|polar_bear 13 26 87 26 11|porcupine 7 32 48 32 9|pyre_hunter 46 30 80 44 10
|rabid_rabbit 27 51 80 40 12|rat 31 42 93 41 10|red_panda 14 38 84 38 11|salamander 25 36 63 36 12|sea_snail 4 16 40 19 13
|shadow_archer 36 27 71 27 10|siren 34 34 76 34 11|skunk 13 38 59 38 10|sky_dragon 1 82 20 75 7|slimy 7 35 95 51 16|snake 40 27 77 31 10
|soul_hunter 29 38 67 38 11|squawker 13 30 50 28 12|stalactite_golem 20 33 76 54 11|swampy 23 57 78 45 13|taurus 36 31 71 31 10
|the_kraken 22 41 74 35 10|the_watcher 13 57 87 57 20|tidal_conjuror 19 36 74 36 13|treant 36 73 60 73 9|trial_badger 11 39 74 50 11
|trial_beetle 10 46 46 49 14|trial_chameleon 4 21 44 21 17|trial_dragonfly 3 59 30 66 10|trial_firefly 6 43 34 46 14|trial_hedgehog 10 64 46 68 11
|trial_jellyfish 38 10 84 33 9|trial_wasp 6 66 34 70 11|turtle 54 47 98 47 9|vampire 29 64 71 64 10|veyes 4 52 96 52 16,2 71 98 71 13
|werewolf 20 26 80 47 11|zombie 18 36 82 45 13|zombie_bear 16 30 84 30 11`;
        const map = {}; for (const e of raw.split('|')) { const k = e.indexOf(' '); map[e.slice(0, k)] = e.slice(k + 1).split(',').map((l) => l.split(' ').map(Number)); } return map;
    })();

    // ───────────────────────── effects: what lasts ─────────────────────────
    /**
     * Statuses, spells being readied and the shine on enhanced weapons. Nothing here is stored: every bit runs round a loop of its own
     * worked out from the time, so it can start, stop and fade at any moment. Drawn once behind the body and once in front of it.
     */
    (() => {
        const { S, PIECE, stamp, band, ring, halo, crystal, tuft, spray, foot, spot, girth, tongue, tangle, spikes, around8, behind } = FX.kit;
        const hash = (n) => { const x = Math.sin(n * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); }, rand = (n, f) => Array.from({ length: n }, (_, i) => f(i));
        /** Goes from 0 to 1 every ms, the i-th of n a bit later. Second value: how many rounds it has done */
        const loop = (t, ms, i, n, seed) => { const v = t / ms + i / n + hash(i + seed) * 0.35, r = Math.floor(v); return [v - r, r + i * 57 + seed]; };
        const FLAKE = new Path2D('M-.13 -1H.13V-.42L.5 -.63L.62 -.42L.26 -.2V.2L.62 .42L.5 .63L.13 .42V1H-.13V.42L-.5 .63L-.62 .42L-.26 .2V-.2L-.62 -.42L-.5 -.63L-.13 -.42Z');

        // a curved plate with a gold rim, torn off below
        const DARK = '#3d2413',
            PLATE = [
                'M-.82 -.7Q0 -1.08 .82 -.7Q1.02 .08 .56 .8L.2 .46L-.02 .92Q-.98 .52 -.82 -.7Z', 'M.12 -.88Q.52 -.84 .82 -.7Q1.02 .08 .56 .8L.2 .46Z',
                'M-.82 -.7Q0 -1.08 .82 -.7L.84 -.42Q0 -.8 -.84 -.42Z', 'M.12 -.88Q.52 -.84 .82 -.7L.84 -.42Q.5 -.58 .12 -.6Z'
            ].map((d) => new Path2D(d));
        const SHOW = {
            burning(c, a, k, t, side, s) {
                const f = foot(a), u = f.u, r = girth(a, 0.8) * 0.96, cols = COLORS.fire, n = 7, flare = 1 + 0.5 * clamp(1 - (t - s.tick) / 420);
                for (let i = 0; i < n; i++) {
                    const an = (i / n) * TAU + 0.5, y = Math.sin(an);
                    if ((y > 0 ? 1 : 0) !== side) continue;
                    const h = (side ? 15 : 34) * (0.85 + 0.3 * hash(i + s.seed)) * k * flare * u;
                    tongue(c, f.x + Math.cos(an) * r * u, f.y + y * r * 0.24 * u + 2 * u, h * 0.36, h, t, i * 1.7 + s.seed, cols);
                }
                if (!side) for (const x of [-0.95, 0.9]) { const p = spot(a, x, 0.42); tongue(c, p.x, p.y + 6 * u, 6.4 * u * k * flare, 20 * u * k * flare, t, x * 3 + s.seed, cols); }
                for (let i = 0; i < 4; i++) {
                    if (i % 2 !== side) continue;
                    const [q, id] = loop(t, 1050, i, 4, s.seed),
                        p = spot(a, side ? (id % 2 ? 1 : -1) * (0.85 + hash(id) * 0.4) : (hash(id) - 0.5) * 2, 1 - q * 1.15);
                    PIECE.ember(c, p.x + Math.sin(q * 7 + id) * 4 * u, p.y, 2.7 * u * Math.sin(Math.PI * q) * k, 0, cols);
                }
            },
            bleeding(c, a, k, t, side, s) {
                const f = foot(a), u = f.u, cols = COLORS.blood;
                if (!side) {
                    const w = girth(a, 0.8) * 0.72 * k * u;
                    c.fillStyle = cols[3];
                    c.beginPath();
                    c.ellipse(f.x + 3 * u, f.y + 1.5 * u, w, w * 0.2, 0, 0, TAU);
                    c.fill();
                    c.fillStyle = '#d23a47';
                    c.beginPath();
                    c.ellipse(f.x + 1.5 * u, f.y + 0.8 * u, w * 0.72, w * 0.12, 0, 0, TAU);
                    c.fill();
                    return;
                }
                for (let i = 0; i < 4; i++) {
                    const [q, id] = loop(t, 1150, i, 4, s.seed), p = spot(a, (hash(id) - 0.5) * 1.5, 0.56 + hash(id + 9) * 0.2), g = f.y + 2 * u,
                        fall = clamp((q - 0.3) / 0.45), y = lerp(p.y, g, fall * fall);
                    if (q < 0.75) stamp(c, S.drop, p.x, y, 3.6 * u * k * Math.min(1, q * 4), -Math.PI / 2 + Math.PI, cols[2]);
                    else { const w = clamp((q - 0.75) / 0.25); ring(c, p.x, g, 7 * u * w * k, 2 * u * w * k, 1.6 * u * (1 - w), cols[2]); }
                }
            },
            sundered(c, a, k, t, side, s) { // plates of armour that have come loose: they hang askew at the sides and swing a little
                const off = ramp(t - s.t0, 370, 590); if (!side || !off) return; for (const [d, y, z0, w] of a.rig ? [[-1, 0.84, 8, 0], [1, 0.86, 6.8, 2.1]] : [[-1, 0.66, 9.6, 0], [-0.45, 0.88, 7.6, 2.1]]) {
                    const p = spot(a, d * (0.5 + 0.5 * off), y), u = p.u, z = z0 * u * k * off;
                    if (z < 1) continue;
                    c.save();
                    c.translate(p.x + d * 4 * u, p.y + (Math.sin(t * 0.0026 + w) * 1.2 - Math.sin(off * Math.PI) * 5) * u);
                    c.rotate(d * (0.36 + 0.14 * Math.sin(t * 0.0031 + w)));
                    c.scale(z * d, z);
                    c.fillStyle = '#23243a'; c.save(); c.scale(1.2, 1.17); c.fill(PLATE[0]); c.restore(); for (const [n, col] of [[0, '#aab0c9'], [1, '#7d83a3'], [2, '#ffc247'], [3, '#c67a10']]) { c.fillStyle = col; c.fill(PLATE[n]); } c.restore();
                }
            },
            weakened(c, a, k, t, side, s) {
                if (!side) return;
                for (let i = 0; i < 4; i++) {
                    const [q] = loop(t, 1500, i, 4, 0), d = i % 2 ? 1 : -1, p = spot(a, 0, 0.3 + q * 0.5), wide = spot(a, d, 0.3 + q * 0.5), u = p.u,
                        z = 8.6 * u * k * Math.sin(Math.PI * Math.pow(q, 0.8)),
                        x = p.x + d * (
                            Math.max(girth(a), Math.min(46, Math.abs(wide.x - p.x) / u)) + (a.rig || d > 0 ? 11 : 19)
                        ) * u; /* further out where a creature has its nose */
                    stamp(c, S.chev, x, p.y + z * 0.4, z, Math.PI, '#7d1f25');
                    stamp(c, S.chev, x, p.y, z, Math.PI, '#e3858b');
                }
            },
            corroded(c, a, k, t, side, s) {
                const f = foot(a), u = f.u, cols = COLORS.poison;
                if (!side) {
                    const w = girth(a, 0.8) * 0.92 * k * u;
                    c.fillStyle = cols[3];
                    c.beginPath();
                    c.ellipse(f.x, f.y + 1.5 * u, w, w * 0.22, 0, 0, TAU);
                    c.fill();
                    c.fillStyle = cols[2];
                    c.beginPath();
                    c.ellipse(f.x - u, f.y + 0.6 * u, w * 0.8, w * 0.15, 0, 0, TAU);
                    c.fill();
                }
                for (let i = 0; i < 7; i++) {
                    if ((i % 3 ? 1 : 0) !== side) continue;
                    const [q, id] = loop(t, 1700, i, 7, s.seed), p = spot(a, (hash(id) - 0.5) * 2, 0.95 - q * (side ? 0.4 : 0.72)),
                        r = (2.2 + 2.4 * hash(id + 2)) * u * k * Math.min(1, q * 5), x = p.x + Math.sin(q * 8 + id) * 3 * u;
                    if (q > 0.9) { ring(c, x, p.y, r * 1.5, r * 1.5, 1.3 * u * (1 - q) * 10, cols[1]); continue; }
                    stamp(c, S.dot, x, p.y, r, 0, cols[3]);
                    stamp(c, S.dot, x, p.y, r * 0.78, 0, cols[2]);
                    stamp(c, S.dot, x - r * 0.3, p.y - r * 0.32, r * 0.26, 0, cols[0]);
                }
            },
            chilled(c, a, k, t, side, s) {
                const f = foot(a), u = f.u, r = girth(a, 0.85) * 1.04, cols = COLORS.ice, up = Math.min(1, k * 1.05);
                for (
                    const [x, h, w, d] of side ? [[-0.72, 11, 8, 4], [0.05, 8, 7, 6], [0.8, 12, 8, 4]] : [
                        [-1.02, 23, 10, 0], [-0.45, 17, 9, -2], [0.5, 19, 9, -2], [1.04, 25, 11, 0]
                    ]
                )
                    crystal(c, f.x + x * r * u, f.y + (d + 1) * u, w * u, h * u, x * 7 * u, up, cols);
                for (let i = 0; i < 5; i++) {
                    if (i % 2 !== side) continue;
                    const [q, id] = loop(t, 2600, i, 5, s.seed),
                        p = spot(a, side ? (id % 2 ? 1 : -1) * (1 + hash(id) * 0.35) : (hash(id) - 0.5) * 2.5, q * 0.95);
                    stamp(c, FLAKE, p.x + Math.sin(q * 6 + id) * 5 * u, p.y, 3.4 * u * k * Math.sin(Math.PI * q), q * 2 + id, cols[side ? 0 : 1]);
                }
            },
            smoked(c, a, k, t, side, s) { // wisps of smoke that climb past both sides of the body, one after another
                for (let i = 0; i < 4; i++) {
                    if ((i < 2 ? 0 : 1) !== side) continue;
                    const [q, id] = loop(t, 3300, [0, 2, 1, 3][i], 4, s.seed), d = i % 2 ? 1 : -1, p = spot(a, 0, lerp(0.94, side ? 0.62 : 0.4, q)),
                        u = p.u, R = (side ? 7.4 : 10.5) * (0.88 + 0.24 * hash(id)) * u * k * Math.pow(Math.sin(Math.PI * Math.pow(q, 0.8)), 0.7);
                    if (R > 1.2) tuft(c, p.x + d * (girth(a, 0.75) * (0.78 + 0.34 * q) + Math.sin(q * 5 + id) * 3) * u, p.y, R, COLORS.smoke, u);
                }
            },
            stunned(c, a, k, t, side) { // round the crown of the head, as high as the bars allow
                const p = spot(a, 0, 0), u = p.u, r = clamp(girth(a, 0.16), 15, 25) * 1.08 * k,
                    y = Math.max(p.y - 6 * u, a.seat.y + (a.rig ? 11 : 5.5) * u), cols = COLORS.gold;
                for (const [w, col] of [[3.6, DARK], [1.8, cols[2]]])
                    ring(c, p.x, y, r * u, r * 0.26 * u, w * u * k, col, side ? 0 : Math.PI, side ? Math.PI : TAU);
                for (let i = 0; i < 3; i++) {
                    const an = (i / 3) * TAU + t * 0.0056, d = Math.sin(an);
                    if ((d > 0 ? 1 : 0) !== side) continue;
                    const x = p.x + Math.cos(an) * r * u, h = y + d * r * 0.26 * u, z = (7.4 + d * 1.4) * u * k, w = t * 0.004 + i;
                    five(c, x, h, z * 1.34, w, DARK);
                    five(c, x, h + 0.7 * u, z, w, cols[2]);
                    five(c, x, h - 0.2 * u, z * 0.8, w, cols[1]);
                }
            },
            blinded(c, a, k, t, side) { // a cloth over the eyes, knotted at the back of the head
                const cols = COLORS.veil, back = a.rig ? -1 : 1; for (const [x0, y0, x1, y1, tall] of a.eyes) {
                    if (a.rig && a.fall > 0) c.globalAlpha *= 1 - ramp(a.fall, 0.05, 0.25);
                    const N = 12, un = a.seat.w / (a.rig ? BOX : 100), h = tall * 0.5 * un * (0.55 + 0.45 * k), long = Math.hypot(x1 - x0, y1 - y0),
                        P = rand(N + 1, (i) => {
                            const v = i / N, w = back > 0 ? v : 1 - v,
                                q = a.skin(lerp(x0, x1, w), lerp(y0, y1, w) + Math.sin(Math.PI * v) * long * 0.02);
                            return [q.x, q.y];
                        }),
                        end = P[N], dx = end[0] - P[N - 2][0], dy = end[1] - P[N - 2][1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l,
                        z = clamp(h, 3 * un, 6 * un);
                    if (!side) {
                        for (const [d, len] of [[0.9, 15], [0.35, 11]])
                            band(
                                c,
                                rand(8, (i) => {
                                    const v = i / 7, w = v * len * un * k;
                                    return [
                                        end[0] + ux * w * 0.75, end[1] + uy * w * 0.4 + w * d + Math.sin(v * 4.4 - t * 0.006 + d * 3) * 2 * v * un
                                    ];
                                }),
                                (v) => z * (0.62 - 0.2 * v) * (v > 0.96 ? 0.6 : 1), d > 0.5 ? '#33236e' : cols[3]
                            );
                        continue;
                    }
                    const m = Math.max(2, Math.round((N + 1) * k)), part = P.slice(N + 1 - m),
                        off = (d) => part.map(([x, y]) => [x - uy * d * back * 1, y + ux * d * back * 1]);
                    band(c, part, () => h, '#33236e');
                    band(c, off(-h * 0.2 * back), () => h * 0.8, cols[3]);
                    band(c, off(-h * 0.62 * back), () => h * 0.16, cols[2]);
                    stamp(c, S.dot, end[0] + ux * z * 0.2, end[1] + uy * z * 0.2, z * 0.66 * k, 0, '#33236e'); stamp(c, S.dot, end[0] + ux * z * 0.16, end[1] + uy * z * 0.16 - z * 0.12, z * 0.5 * k, 0, cols[3]);
                }
            },
            silenced(c, a, k, t, side) {
                if (!side) return;
                const p = spot(a, 0.75, 0.02), u = p.u, x = p.x + 6 * u, y = p.y - (4 + Math.sin(t * 0.003) * 1.2) * u, z = 8.4 * u * k;
                if (z < 0.5) return;
                const bubble = (dx, dy, col) => {
                    c.fillStyle = col;
                    c.beginPath();
                    c.ellipse(x + dx, y + dy, z * 1.16, z * 0.92, 0, 0, TAU);
                    c.fill();
                    c.beginPath();
                    c.moveTo(x - z * 0.75 + dx, y + z * 0.35 + dy);
                    c.lineTo(x - z * 1.25 + dx, y + z * 1.3 + dy);
                    c.lineTo(x - z * 0.05 + dx, y + z * 0.86 + dy);
                    c.closePath();
                    c.fill();
                };
                bubble(0.8 * u, 1.3 * u, '#98a7e9'); bubble(0, 0, '#ffffff'); for (const r of [0.785, -0.785]) { c.save(); c.translate(x, y); c.rotate(r); c.fillStyle = COLORS.veil[2]; c.fillRect(-z * 0.56, -z * 0.14, z * 1.12, z * 0.28); c.restore(); }
            },
            cursed(c, a, k, t, side) {
                const cols = COLORS.veil, f = foot(a), u = f.u, r = girth(a, 0.8); if (!side) { for (const [i, x] of [-1, -0.5, 0.1, 0.6, 1.05].entries()) tongue(c, f.x + x * r * u, f.y + 1.5 * u, 6.8 * u * k, (24 + i % 2 * 9) * u * k, t * 0.7, i * 2.1, [cols[2], cols[3], '#3b2370']); return; }
                const p = spot(a, 0, 0), y = Math.max(p.y - 12 * u, a.seat.y + (a.rig ? 12 : 7) * u) + Math.sin(t * 0.0028) * 1.6 * u,
                    z = 7.4 * u * k;
                stamp(c, S.skull, p.x, y + 0.4 * u, z * 1.22, 0, '#261748');
                stamp(c, S.skull, p.x + 0.8 * u, y + 1.1 * u, z, 0, cols[3]);
                stamp(c, S.skull, p.x, y, z, 0, cols[1]);
                for (const d of [-1, 1]) stamp(c, S.dot, p.x + d * z * 0.42, y + z * 0.02, z * 0.25, 0, '#3b2370', 1.15);
                c.fillStyle = '#3b2370';
                for (const d of [-0.24, 0.16]) c.fillRect(p.x + d * z, y + z * 0.62, z * 0.09, z * 0.34);
            },
            rooted(c, a, k, t, side) { tangle(c, a, k, t, side); },
        };
        /** A plain five-pointed star, the kind that circles a dizzy head */
        const FIVE = (() => { const p = new Path2D(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.46 : 1, a = -Math.PI / 2 + (i / 10) * TAU; if (i) p.lineTo(Math.cos(a) * r, Math.sin(a) * r); else p.moveTo(Math.cos(a) * r, Math.sin(a) * r); } p.closePath(); return p; })();
        const five = (c, x, y, s, r, col) => stamp(c, FIVE, x, y, s, r, col);

        /** A spell gathering where it will leave from: a core that grows while bits of its element are drawn in */
        function gather(c, a, now, k, e, p, side) {
            const cols = COLORS[e];
            if (!cols || !side) return;
            const q = a.origin(), u = q.u, r = (2.4 + 4.6 * smooth(clamp((p - 0.12) / 0.8))) * u * k * power().size,
                beat = 1 + 0.1 * Math.sin(now * 0.017), eye = a.eyes[0], face = a.skin((eye[0] + eye[2]) / 2, (eye[1] + eye[3]) / 2),
                off = Math.atan2(q.y - face.y, q.x - face.x) /* they come in from the side away from the face */,
                piece = {
                    fire: 'ember', water: 'drop', ice: 'shard', nature: 'leaf', poison: 'dot', holy: 'plus', veil: 'moon', life: 'dot', smoke: 'puff'
                }[e] || 'star';
            halo(c, q.x, q.y, r * 2.7 * beat, cols[2], 1.1);
            if (cfg.bits !== false)
                for (let i = 0; i < 5; i++) {
                    const [v, id] = loop(now, 720, i, 5, 1), d = (1 - v * v) * 23 * u, an = off + (hash(id) - 0.5) * 2.6 + (v - 0.5) * 1.4;
                    PIECE[piece](
                        c, q.x + Math.cos(an) * d, q.y + Math.sin(an) * d, 2.9 * u * k * Math.sin(Math.PI * Math.pow(v, 0.7)), an + v * 3, cols
                    );
                }
            stamp(c, S.dot, q.x, q.y, r * beat, 0, cols[2]); stamp(c, S.dot, q.x - r * 0.08, q.y - r * 0.1, r * 0.72 * beat, 0, cols[1]); stamp(c, S.dot, q.x - r * 0.14, q.y - r * 0.18, r * 0.4 * beat, 0, cols[0]);
        }
        /** Water collects into a ball that hangs from where it will be thrown. It ends as large as what flies */
        function ball(c, a, now, k, e, p, side) {
            const cols = COLORS[e]; if (!side) return; const q = a.origin(), { u } = q, full = smooth(clamp((p - 0.12) / 0.75)), r = lerp(3.4, 11.6, full) * u * k * power().size, sag = 0.05 + 0.03 * Math.sin(now * 0.008), y = q.y + r * 0.12;
            halo(c, q.x, y, r * 1.8, cols[2], 0.9);
            if (cfg.bits !== false)
                for (let i = 0; i < 5; i++) {
                    const [v, id] = loop(now, 820, i, 5, 1), an = hash(id) * TAU, d = r + (1 - v * v) * 20 * u;
                    PIECE.drop(
                        c, q.x + Math.cos(an) * d, y + Math.sin(an) * d, 3.1 * u * k * Math.sin(Math.PI * Math.pow(v, 0.7)) * (1 - 0.5 * full),
                        an + Math.PI, cols
                    );
                }
            FX.kit.water(c, q.x, y, r, now, cols, sag);
        }
        /** The ground lights up under somebody casting */
        function circle(c, a, now, k, e) {
            const cols = COLORS[e];
            if (!cols) return;
            const f = foot(a), u = f.u, r = 27 * u * outCubic(k);
            c.save();
            c.translate(f.x, f.y + u);
            c.scale(1, 0.29);
            c.fillStyle = cols[2];
            c.globalAlpha = 0.17 * k;
            c.beginPath();
            c.arc(0, 0, r, 0, TAU);
            c.fill();
            c.globalAlpha = 1;
            ring(c, 0, 0, r, r, 2.3 * u * k, cols[2]);
            c.rotate(now * 0.0011);
            for (let i = 0; i < 3; i++) {
                c.rotate(TAU / 3);
                band(
                    c, rand(9, (j) => { const an = (j / 8) * 1.55; return [Math.cos(an) * r * 0.74, Math.sin(an) * r * 0.74]; }),
                    (v) => 2.2 * u * k * Math.sin(Math.PI * v), cols[1]
                );
                stamp(c, S.ember, r, 0, 4.6 * u * k, 0, cols[0]);
            }
            c.restore();
        }
        /** A glint that runs up to the point of a weapon just before an ability falls */
        function gleam(c, a, left, e, k) {
            if (left > 210 || left < 0 || !a.joints || !a.joints.def) return;
            const q = 1 - left / 210, p = a.origin(), z = Math.sin(Math.PI * q) * 13 * p.u * k, cols = COLORS[e] || COLORS.steel;
            stamp(c, S.star, p.x, p.y, z * 1.3, q * 1.2, cols[2]);
            stamp(c, S.star, p.x, p.y, z * 0.8, q * 1.2, '#ffffff');
        }
        /** A glint now and then on the enhanced things somebody holds, until they burn, and from then on light on the ground */
        function sparkle(c, a, now, side) {
            const L = a.lights; if (!L || !L.length || a.fall || cfg.glow === 'off') return; const skull = a.skin && a.skin(50, 24), free = (x, y) => (skull ? ramp(Math.hypot(x - skull.x, y - skull.y) / a.u, 23, 30) : 1); // none over a head
            if (!side) { const g = a.rig && a.rig.glow.weapon; if (g && g.tier.lv >= 12) floor(c, a, now, g); return; }
            for (const [h, at, dpr] of L) {
                const { lv, k } = h.tier, cols = tierNow(h.tier, now), E = h.edge; if (!E.length || lv >= 12) continue;
                const [q, id] = loop(now, lv < 8 ? 3400 : 1500, 0, 1, h.seed), e = E[Math.floor(hash(id) * E.length)], off = lv < 8 ? 0 : 2.4, p = at([e[0] + e[2] * off, e[1] + e[3] * off]), x = p[0] / dpr, y = p[1] / dpr;
                const v = q / (lv < 8 ? 0.16 : 0.34); if (v >= 1) continue; const z = Math.sin(Math.PI * v) * (4 + 3.4 * Math.min(1, k)) * a.u * Math.min(1, h.long / 30) * free(x, y);
                stamp(c, S.star, x, y, z, v * 0.7, cols[1]); stamp(c, S.star, x, y, z * 0.5, v * 0.7, '#ffffff');
            }
        }
        /** The ground under somebody whose weapon burns is lit by it, and flickers with it */
        function floor(c, a, now, h) {
            const { lv, k } = h.tier, col = tierNow(h.tier, now)[2], f = foot(a), u = f.u, wave = 1 + 0.05 * Math.sin(now * 0.011 + h.seed) + 0.04 * Math.sin(now * 0.023) + 0.12 * Shine.beat(h, a.t, a.phase), r = (25 + 13 * k) * u * wave;
            const n = parseInt(col.slice(1), 16), tone = (al) => `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${(al * Math.min(1, 0.3 + 0.42 * k)).toFixed(3)})`, g = c.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, tone(0.85)); g.addColorStop(0.45, tone(0.5)); g.addColorStop(1, tone(0));
            c.save(); c.translate(f.x, f.y + (a.air || 0)); c.scale(1, 0.32); c.fillStyle = g; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.restore();
        }

        /** All of it, and never over somebody who stands in front */
        FX.aura = (c, now, u, side) => {
            const a = u.actor;
            if (!a.seat || !a.live || Stage.tiny) return;
            const hid = side && a.before && a.before.length, dusk = side && a.dim > 0.02;
            if (hid || dusk) c.save();
            if (hid) behind(c, a);
            if (dusk) c.globalAlpha = 1 - 0.5 * a.dim;
            lasting(c, now, u, side, a);
            if (hid || dusk) c.restore();
        };
        function lasting(c, now, u, side, a) {
            if (cfg.status) { const worn = Status.worn(u, now); for (const key in u.status) { const k = Status.level(u, key, now) * (worn[key] || 0), show = SHOW[key]; if (k > 0.01 && show) { c.save(); show(c, a, k, now, side, u.status[key]); c.restore(); } } }
            sparkle(c, a, now, side);
            readied(c, now, u, side, a);
        }
        /** The light of what somebody is getting ready. Once they do not go on with it, it fades where it is. Otherwise it stays with the hand until that lets it go */
        function readied(c, now, u, side, a) {
            if (a.body.track) { if (!a.lit || a.lit.glint || !(a.t < a.letGo)) { a.lit = null; a.dark = now; return; } a.lit.at = now; }
            const ab = !a.body.track && cfg.casts && readies(u) && !u.auto && ABILITIES[u.next], mv = ab && MOVES[ab.m];
            if (mv) {
                const p = clamp((now - u.prepAt) / u.interval), left = u.interval * (1 - p), spell = mv.t === 'cast' || mv.t === 'pray', glint = a.rig && mv.t === 'melee';
                const come = smooth(clamp((now - (a.dark || 0)) / 320)); // the next one comes up softly, however far it has got behind the last move
                const k = spell || (mv.t === 'shoot' && COLORS[ab.e] && ab.e !== 'wind') ? come * smooth(clamp((p - (a.rig ? 0.1 : 0.35)) / 0.3)) : glint && left <= 210 ? 1 : 0;
                if (k > 0 && (!a.lit || k >= waning(a.lit, now))) a.lit = { k, p, left, spell, glint, ball: ab.ball, e: ab.e, at: now };
            }
            const l = a.lit, k = l ? waning(l, now) : 0; if (k <= 0.02) return;
            if (l.glint) { if (side) gleam(c, a, l.left, l.e, k); return; }
            if (!side && l.spell) circle(c, a, now, k, l.e);
            const grown = 1 + 0.36 * FX.force(a); // the better the staff, the larger the light on it
            if (l.ball) ball(c, a, now, k * grown, l.e, l.p, side); else gather(c, a, now, k * (l.spell ? 1 : 0.62) * grown, l.e, l.p, side);
        }
        /** How bright such a light still is */
        const waning = (l, now) => l.k * smooth(clamp(1 - (now - l.at) / 260));
        /** Hurt by something that lasts */
        FX.tick = (u, key) => {
            const a = u.actor;
            if (!cfg.fx || !a.seat) return;
            const p = a.centre(), cols = COLORS[key === 'burning' ? 'fire' : 'blood'];
            spray(5, {
                x: p.x, y: p.y, u: p.u, v: [50, 130], dir: -Math.PI / 2, arc: 1.3, ms: [320, 560], s: [2.6, 4.4], r: [2, 12],
                shape: key === 'burning' ? 'ember' : 'drop', cols, g: key === 'burning' ? -30 : 430, drag: 1.6
            });
        };
        FX.kit.SHOW = SHOW;
    })();

    // ───────────────────────── everyone on stage ─────────────────────────
    /**
     * What heroes and enemies share: a place on the stage, a clock of their own that stops for a hit pause,
     * the way out to a target and back, and the flash when a blow lands.
     */
    class Actor {
        constructor(unit) {
            this.unit = unit; this.el = null; this.seat = null; this.t = performance.now(); this.frozen = 0; this.flash = null;
            this.fall = unit.hp > 0 ? 0 : 1;
            this.jobs = [];
            this.trip = null;
            this.go = [0, 0];
            this.phase = Math.random() * 10;
            this.shape = SHAPE0;
            this.m = [1, 0, 0, 1, 0, 0];
            this.seen = 0;
            this.lift = 0;
            this.speed = 0;
            this.dim = 0;
            this.before = [];
            this.hull = null;
            this.prey = [];
            this.letGo = -1e9;
            this.guests = [];
            this.dodged = -1e9;
            this.ev = 0;
            this.ail = [0, 0, 0, 0, 0];
        }
        /** x, y, w, h of the picture's frame on the stage */
        sit(el, r) { this.el = el; this.seat = r; }
        leave() { this.el = this.seat = null; }
        /** The game's own picture makes way for this one */
        get due() { return this.live; }
        freeze(ms) { if (cfg.pause) this.frozen = Math.max(this.frozen, performance.now() + ms); }
        /** Own time: stands still while frozen */
        clock(now, dt) {
            if (now < this.frozen) return 0; this.t += dt * 1000;
            if (this.jobs.length) { const due = this.jobs.filter((e) => e[0] <= this.t); if (due.length) { this.jobs = this.jobs.filter((e) => e[0] > this.t); for (const [at, fn] of due) if (this.t - at < 400) fn(); } }
            return dt;
        }
        /** Do something so many ms from now on its own clock, so it keeps step with the body through a hit pause */
        after(ms, fn) { this.jobs.push([this.t + ms, fn]); }
        /** Run to a spot on the stage and be back again. hit: when the blow lands, last: how long after it the last one does, hop: how high it leaps on the way, in stage pixels */
        dash(way, hit, hop, home, last = 0) {
            const g = this.go, s = this.seat, to = way(hit) || [0, 0]; if (!s) return;
            // no joints yet: the figure is only just built
            const out = Math.max(90, hit - 22),
                k = (this.trip = {
                    from: [g[0], g[1]], to, way, t0: this.t, out, free: hit + last + 30, hold: hit + (home || 90),
                    back: clamp(Math.hypot(to[0], to[1]) * 0.5 + 200, 240, 430), hop: 0
                });
            if (this.bust || !hop || (this.rig && !this.joints)) return;
            // nobody jumps out of the picture, or into the turn-order bar
            const roof = this.roof + 3 * this.u;
            for (let i = 1; i < 16; i++) {
                const q = i / 16; hop = Math.min(hop, (this.peak(k.t0 + q * out) + this.tripAt(k.t0 + q * out)[1] - roof) / Math.sin(Math.PI * q));
            }
            k.hop = Math.max(0, hop);
        }
        /** How high up there is room: to the turn-order bar, or else to where the page cuts the picture off */
        get roof() { const r = Stage.area && $('.mwan-rail', Stage.area), s = this.unit.side; return Stage.pad + Math.max(s && s.scrollTop > 2 ? s.offsetTop : 0, r ? r.offsetHeight * ($('.mwan-plaque:not(:empty)', r) ? 1 : 0.75) : 0); }
        /** The highest place of head and weapon at a moment of the move, as it would be on its own card with nothing but the move's own spring off the ground */
        peak(t) {
            const r = this.seat; if (!this.joints) { const p = this.body.peek(t), s = this.shape, k = r.w / 100, z = this.zoom || 1; return r.y + k * (s.bottom + p.y - z * (s.bottom - s.top) * p.sy); }
            // a big head reaches further than the end of its handle
            const p = this.moment(t), S = this.solve(p), m = this.frame(p, t, [0, 0, 0]), y = (q) => m[1] * q[0] + m[3] * q[1] + m[5], J = S.J,
                k = r.w / BOX;
            return Math.min(
                y([J.neck[0] + Math.sin(J.ha) * 18, J.neck[1] - Math.cos(J.ha) * 18]) - 22 * k, y(this.tipOf(S)) - (this.rig.ball ? 13 : 4) * k,
                ...(
                    this.rig.hull && S.def && !this.rig.ball && !S.def.cord
                    ? this.rig.hull.map((q) => y(this.spot(S.R.palm, S.wdir, S.def)(q)) - 4 * k)
                    : []
                )
            );
        }
        /** Where a dash has got to at a moment: x, y, height */
        tripAt(time) {
            const k = this.trip, t = k ? time - k.t0 : 0; if (!k) return [0, 0, 0];
            if (t < k.hold && k.high !== undefined) { const q = clamp(t / k.out), e = outCubic(q); return [lerp(k.from[0], k.to[0], e), lerp(k.from[1], k.to[1], e), k.high * (1 - q * q)]; }
            if (t < k.hold) { const q = clamp(t / k.out), e = k.hop > 24 ? smooth(q) : q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2; return [lerp(k.from[0], k.to[0], e), lerp(k.from[1], k.to[1], e), Math.sin(Math.PI * q) * k.hop]; }
            const q = clamp((t - k.hold) / k.back), e = 1 - smooth(q); return [k.to[0] * e, k.to[1] * e, this.bust ? 0 : Math.sin(Math.PI * q) * 15];
        }
        /** Struck when its own blow has already landed: it lets go and makes for home at once. Not when it has gone down */
        shaken() { const k = this.trip, t = k ? this.t - k.t0 : 0; if (k && k.high === undefined && t > k.free && t < k.hold) k.hold = t; }
        /** A hero goes down away from home: after their last blow they are thrown back to where they belong */
        downed() { const k = this.trip, t = k ? this.t - k.t0 : 0; if (k && t < k.hold) k.hold = Math.max(t, k.free); }
        /** In the middle of a move: what it swings or stretches may cross its own bars, in front of them. Not in a beam of light, which would wash them out */
        get acting() { return !!this.body.track && !(this.move && this.move.lit); }
        /** Off its own card, or off the ground: it passes in front of everybody's bars */
        get abroad() { return !!this.seat && (Math.hypot(this.go[0], this.go[1]) > 7 * this.u || (this.joints ? this.air : this.lift || 0) > 9 * this.u); }
        /** Where its middle will be in so many ms, going by what it is doing now */
        ahead(ms) { const c = this.centre(), [x, y] = this.tripAt(this.t + ms); return { x: c.x - this.go[0] + x, dy: y }; }
        travel(dt) {
            const k = this.trip, was = this.go[0], left = k ? k.out - (this.t - k.t0) : 0;
            if (left > 0 && dt) { const to = k.way(left), q = 1 - Math.exp(-dt * 16); if (to) k.to = [lerp(k.to[0], to[0], q), lerp(k.to[1], to[1], q)]; } // whom it is after may set off as well
            [this.go[0], this.go[1], this.lift] = this.tripAt(this.t); this.speed = this.go[0] - was;
            if (k && this.t - k.t0 >= k.hold + k.back) { this.trip = null; this.speed = 0; if (this.landed) this.landed(); }
        }
        /** Gets out of the way of something that is about to arrive. ducked: how far out of the way it is now, 0 to 1 */
        evade() { if (this.t - this.dodged > 260) this.dodged = this.t; }
        get ducked() { const q = this.t - this.dodged; return q < 0 || q > 440 ? 0 : outCubic(clamp(q / 130)) * (1 - smooth(clamp((q - 185) / 250))); }
        point(x, y) { const m = this.m; return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], u: this.u }; }
        /** Stage pixels to one unit of a full-size card */
        get u() { return this.seat ? this.seat.w / 120 : 1; }
        centre() { const q = this.shape.at(0, 0.5); return this.point(q[0], q[1]); }
        /** Lights up for a moment: white first, whatever colour it is itself, then in the colour of what struck it */
        stung(kind, e) { if (kind === 'tick') this.glint([1, 0.42, 0.42], 150, 0.4); else this.glint(rgb((COLORS[e] || COLORS.steel)[e && COLORS[e] ? 2 : 1]), kind === 'crit' ? 170 : 140, kind === 'crit' ? 0.95 : 0.86, true); }
        glint(col, ms, k = 0.9, white) { this.flash = { col, ms, k, white, at: performance.now() }; }
        tint(now) {
            const f = this.flash;
            if (!f) return null;
            const q = clamp((now - f.at) / f.ms);
            if (q >= 1) { this.flash = null; return null; }
            const w = f.white ? 0.94 * (1 - ramp(q, 0.3, 0.55)) : 0;
            return [
                ...f.col.map((v) => lerp(v, 1, w)),
                f.k * (f.white ? (q < 0.36 ? 1 : 0.72 * (1 - ramp(q, 0.4, 1))) : q < 0.45 ? 1 : 1 - (q - 0.45) / 0.55)
            ];
        }
        /** Its colour just now: lit by a blow, else dusk while somebody stands in front of it. own: what a status gives it */
        ailing(now, dt, alive) { // the colour somebody takes on while something ails them
            const u = this.unit, w = this.ail, worn = cfg.status && cfg.fx && alive ? Status.worn(u, now) : {}, key = Object.keys(AILS).find((k) => u.status[k] && worn[k] > 0.5); if (!key) { w[3] *= Math.max(0, 1 - dt * 6); w[4] *= Math.max(0, 1 - dt * 6); return; }
            const n = Status.level(u, key, now) * (key === 'burning' ? 0.7 + 0.3 * Math.sin(now * 0.012) : 1), a = AILS[key]; for (let i = 0; i < 5; i++) w[i] += ((i < 3 ? a[i] : (a[i] || 0) * n) - w[i]) * Math.min(1, dt * 7);
        }
        shade(now, own) { const f = this.tint(now), k = 0.52 * this.dim; if (f || k < 0.02) return f || own; const b = own ? own[3] * (1 - k) : 0, a = k + b; return [...DUSK.map((v, i) => (v * k + (own ? own[i] * b : 0)) / a), a, (own && own[4]) || 0]; }
    }
    const DUSK = [0.12, 0.125, 0.2];

    // ───────────────────────── heroes ─────────────────────────
    // OWN: the other arm has a part of its own and keeps time, BOTH: a gesture of two arms
    const LEAD = { lean: 34, dx: 28, dy: 18, sq: 22, turn: 44, yaw: 30, wd: -14, la: -42, lr: -36, od: -48 },
        OWN = Object.assign({}, LEAD, { yaw: 8, la: 0, lr: 0, od: 0 }), BOTH = Object.assign({}, LEAD, { la: -16, lr: -16, od: -22 });
    /** A hand keeps out of the face: the nearest spot beside or below the head instead, on its own side when it is well inside */
    function clear(J, h, side) {
        const cx = J.neck[0] + Math.sin(J.ha) * 18, cy = J.neck[1] - Math.cos(J.ha) * 18, x = (h[0] - cx) / 26, y = (h[1] - cy) / 22.5, r = Math.hypot(x, y); if (r >= 1) return h;
        const q = 1 - r, vx = x + side * 0.9 * q, vy = y + 0.6 * q, l = Math.hypot(vx, vy) || 1; return [cx + (vx / l) * 26, cy + (vy / l) * 22.5];
    }
    const DOT = (() => { const c = document.createElement('canvas'); c.width = c.height = 2; const q = c.getContext('2d'); q.fillStyle = '#fff'; q.fillRect(0, 0, 2, 2); return c; })(), STRAND = new Uint32Array([0, 1, 2, 1, 3, 2]);
    /** A straight thread from a to b, w wide */
    function strand(m, a, b, w) {
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ox = (-dy / l) * w * 0.5, oy = (dx / l) * w * 0.5; let n = 0;
        for (const [x, y] of [[a[0] + ox, a[1] + oy], [a[0] - ox, a[1] - oy], [b[0] + ox, b[1] + oy], [b[0] - ox, b[1] - oy]]) { HELD_V[n] = x * m[0] + y * m[2] + m[4]; HELD_V[n + 1] = x * m[1] + y * m[3] + m[5]; HELD_V[n + 2] = HELD_V[n + 3] = 0.5; HELD_V[n + 4] = 1; n += 5; }
        return 4;
    }
    /** An arrow in the game's flat style, on a 50-unit square, nock at the left */
    let arrowArt = null;
    function shaft() {
        if (arrowArt) return arrowArt;
        const c = document.createElement('canvas'), k = 5, q = c.getContext('2d'); c.width = c.height = 50 * k; q.setTransform(k, 0, 0, k, 0, 0);
        const f = (col, d) => { q.fillStyle = col; q.fill(new Path2D(d)); };
        f('#8a5d38', 'M2 24.1H42V25H2Z'); f('#6e4729', 'M2 25H42V25.9H2Z');
        f('#eef1ff', 'M1 21.6H8.4L11.4 25H3.6Z'); f('#c3cbec', 'M1 28.4H8.4L11.4 25H3.6Z');
        f('#eef1ff', 'M49 25L40.4 21.2L42.6 25Z'); f('#b9c1df', 'M49 25L40.4 28.8L42.6 25Z');
        return (arrowArt = c);
    }
    const FRONT = /^(bow|crossbow|sling|bulwark)$/;
    const STREAK = 34, STREAK_V = new Float32Array(STREAK * 10), STREAK_TRIS = Ink.weave(2, STREAK), TONE = new Map();
    /** A colour as the graphics card takes it */
    function tone(col) {
        let c = TONE.get(col); if (c) return c;
        c = rgb(col); if (TONE.size > 400) TONE.clear();
        TONE.set(col, c); return c;
    }
    /** How far a shoulder goes up with its arm, and out with it */
    const RAISE = (a) => bump(around(a + 90, -180), 105) * 2.2, JUT = (a, k) => 1.4 * ramp(k, 0.8, 1.15) * Math.max(0, Math.cos(a * RAD));
    class Puppet extends Actor {
        constructor(unit) {
            super(unit); this.key = ''; this.rig = null;
            this.body = new Motion(FIELDS, pose(STANCE.none.idle), LEAD);
            this.knock = new Spring(); this.tip = new Spring(); this.nod = new Spring(); this.whip = new Spring(); this.sx = new Spring(); this.sy = new Spring(); this.hang = new Spring(); this.press = new Spring(); this.trail = new Spring();
            this.feet = [[0, 0], [0, 0]]; this.stand = 0; this.step = [new Spring(), new Spring()]; this.lastX = null; this.lastY = 0; this.lastW = null; this.flex = new Spring();
            this.cyc = null; this.cycW = 0; this.chan = 0; this.daze = 0; this.move = null; this.joints = null; this.air = 0; this.look = new Spring(0.6);
            this.wink = 0; this.sore = -1e9; this.second = new Spring(-20); this.arcs = []; this.looseAt = -1e9; this.more = []; this.pinch = 0; this.grasp = null;
        }
        get live() { return !!(this.seat && this.rig); }
        get due() { return !!this.rig; }
        refresh() {
            const u = this.unit, look = resolveLook(u), key = JSON.stringify([u.avatar, u.outfit, look, cfg.grip2h]);
            if (key === this.key || !Ink.ok || (key === this.bad && performance.now() < this.later)) return;
            this.key = key;
            buildRig(look, u.avatar, u.outfit).then((rig) => {
                if (this.key !== key) return;
                const regrip = !this.rig || this.rig.wc !== rig.wc || this.rig.two !== rig.two;
                this.rig = rig; this.shape = rig.shape;
                if (regrip) { this.body.track = null; Object.assign(this.body.x, this.idlePose()); }
                Stage.kick();
            }).catch((e) => { console.warn(TAG, 'could not build', u.name, e); if (this.key === key) { this.key = ''; this.bad = key; this.later = performance.now() + 6e4; } }); // the game's own avatar stays in place; it is tried again in a minute
        }
        stance() { const wc = (this.rig && this.rig.wc) || 'none'; return (this.rig && this.rig.two && STANCE2[wc]) || STANCE[wc]; }
        idlePose() {
            const rig = this.rig, off = rig && rig.off && !rig.offDef.back;
            return pose(Object.assign({}, this.stance().idle, rig && rig.def && rig.def.rest), off ? rig.offDef.aid ? rig.offDef.idle : { la: 112, lr: 0.86 } : null, rig && (rig.two || /^(bulwark|crossbow)$/.test(rig.wc)) && !off ? { two: 1, slip: rig.wc === 'mace' ? 9 : 0 } : null);
        }
        /** Fit a move to the weapon in hand: shields stay upright, aimed weapons aimed, two-handed weapons in both hands. phase: 0 drawn back, 1 landing, 2 afterwards */
        fit(idle, d, type, phase = 0, both = true, name = '') {
            const p = pose(idle, d), rig = this.rig, wc = (rig && rig.wc) || 'none', held = rig && rig.off && !rig.offDef.back && !rig.offDef.blade && !rig.offDef.aid, spell = /cast|pray|flex|shout/.test(type), empty = rig && !rig.twin && (!rig.off || rig.offDef.back);
            if (d.wd !== undefined) {
                if (wc === 'bulwark') p.wd = clamp(d.wd, -10, 10);
                else if (wc === 'sling' && type !== 'shoot') p.wd = clamp(d.wd, -80, -20);
                else if (wc === 'bow' && type !== 'shoot') p.wd = clamp(d.wd, -70, 50);
            }
            if (p.ra < -50 && p.ra > -140) p.ra = -50; // no higher than beside the head
            if (type !== 'melee' && type !== 'work' && p.ra < 24) p.wd = Math.max(p.wd, -97); // held up beside the head, not across it
            if (spell && rig && rig.def && p.ra > 58 && p.wd < -30) { p.ra = 58 + (p.ra - 58) * 0.12; p.rr = Math.max(p.rr, 0.66); } // a staff held upright before the chest: the forearm points up under it, a hand that hangs could not do that
            if (spell && rig && rig.two && wc === 'staff' && p.wd > 35 && p.wd < 90) p.wd = 180 - p.wd; // a trident set on the ground leans away from the head, not up behind it
            // Both hands are on it for a blow; a spell or a cheer is made with one of them free
            p.two = held || wc === 'none' ? 0 : wc === 'bulwark' || wc === 'crossbow' ? (spell ? 0 : 1) : rig && rig.two && STANCE2[wc] && wc !== 'bow' && !spell && !d.free && both ? 1 : d.duo && empty ? 1 : 0;
            if (/^(crossbow|bulwark)$/.test(wc)) {
                p.la = d.la === undefined ? idle.la : clamp(d.la, 60, 226); p.lr = d.lr === undefined ? idle.lr : clamp(d.lr, 0.6, 1.08);
                if (wc === 'bulwark' && type !== 'melee') { p.ra = clamp(p.ra, 26, 60); p.rr = clamp(p.rr, 0.8, 1); } else if (spell) { p.ra = clamp(p.ra, 6, 60); p.wd = clamp(p.wd, -50, 40); }
            } else if (wc !== 'bow' && wc !== 'sling') { // The other arm takes part: it reaches out as a blow is drawn back and is flung behind as it lands, or carries its shield along
                const all = type === 'melee' ? COUNTER[held ? 'held' : (WCLASS[wc] && WCLASS[wc].style) || 'slash'] || COUNTER.slash : null, c = all && all[(WAY[name] || 0) % all.length];
                if (d.lead) { p.la = d.la; p.lr = d.lr || 1; }
                else if (c && (held || d.la === undefined)) { const i = Math.min(1, Math.floor(phase)), q = ease(phase - i); p.la = lerp(c[i].la, c[i + 1].la, q); p.lr = lerp(c[i].lr, c[i + 1].lr, q); }
                else if (held) { p.la = clamp(lerp(idle.la, p.la, 0.3), 80, 156); p.lr = clamp(lerp(idle.lr, p.lr, 0.3), 0.7, 1); }
                else { p.la = clamp(p.la, -8, 226); p.lr = clamp(p.lr, 0.55, 1.12); }
            } else p.la = clamp(p.la, wc === 'sling' && type !== 'shoot' ? 114 : -20, 226);
            // what is tall is lifted by a hand further up the shaft, and slides out through it again in the blow: its end stays below our own bars, and
            // one that points down rests on the ground
            if (rig && rig.def && (spell ? wc === 'staff' && d.plant === undefined : type === 'melee' && this.long && !this.away)) {
                p.slip = 0; const most = rig.def.free || 0; for (let i = 0; i < 12; i++) {
                    const S = this.solve(p), y = this.tipOf(S)[1], up = Math.sin(S.wdir), far = up < 0 ? LID + (wc === 'mace' ? 12 : spell ? 6 : 0) - y : spell ? y - SOIL : 0; if (far < 0.5) break;
                    if (p.slip < most - 0.1) p.slip = Math.min(most, p.slip + far / Math.max(0.5, Math.abs(up))); // as far as the head allows
                    else if (up < 0 && spell && p.ra < 24) p.ra = Math.min(24, p.ra + clamp(far * 2.6, 3, 16)); // and what is left the arm does
                    else if (up > 0 && (Math.cos(S.wdir) > 0 || Math.cos(S.wdir) < -0.55)) p.wd -= Math.sign(Math.cos(S.wdir)) * clamp(far, 1.5, 8); // or the wrist, when it points at the ground
                    else break;
                }
            }
            if (d.plant !== undefined && wc === 'staff') for (let i = 0; i < 9; i++) { // its foot stands on the ground, or so far above it: the arm sees to that, and the hand slides along it for the rest
                const far = GROUND - 1 - d.plant - this.heelOf(this.solve(p))[1]; if (Math.abs(far) < 0.4) break;
                if (p.ra + far * 1.9 < 58 && p.ra + far * 1.9 > -40) p.ra += far * 1.9; else p.slip = clamp(p.slip + far, 0, rig.def.free || 0);
            }
            return p;
        }
        /** A great hammer or axe on a long shaft */
        get long() { const r = this.rig; return !!(r && r.two && /^(mace|slasher)$/.test(r.wc)); }
        /** Two hands on one long weapon */
        get pair() { const r = this.rig; return !!(r && r.two && r.wc !== 'bow' && r.wc !== 'bulwark' && STANCE2[r.wc]); }
        /** The ability being readied, its move, and how far along the bar is */
        readying(now) {
            const u = this.unit;
            if (!readies(u)) return null;
            const spell = !u.auto && u.next, ab = spell ? ABILITIES[u.next] || autoAttack(u) : autoAttack(u);
            return { ab, spell, mv: MOVES[moveOf(ab, u)], p: clamp((now - u.prepAt) / u.interval) };
        }
        /** Where the body should be while the attack bar fills */
        readyPose(now) {
            const u = this.unit, idle = this.idlePose(), r = this.readying(now);
            this.act = r;
            if (u.stunned) return pose(idle, this.rig && this.rig.two ? { dy: 1, sq: 0.97 } : { ra: 66, la: 114, rr: 0.95, lr: 0.95, sq: 0.97 });
            if (!r) return idle;
            const wc = (this.rig && this.rig.wc) || 'none', mv = r.mv, t = mv.t, left = u.interval * (1 - r.p); let target;
            const two = this.pair && TWO[mv.id], wind = two ? two.wind : mv.wind;
            if (wind) target = this.fit(idle, wind, t, 0, !!two, mv.id);
            else if (t === 'pray' || t === 'flex') target = this.fit(idle, READY[t], t);
            else if (t === 'cast') target = this.fit(idle, Object.assign({ lean: -7, dx: -4 }, wc === 'staff' || wc === 'boom' ? this.stance().ready : READY.cast), t);
            else if (t === 'shout') target = this.fit(idle, {}, t);
            else if (t === 'shoot') target = wc === 'none' ? pose(idle, READY.shoot) : pose(idle, this.stance().ready);
            else target = pose(idle, this.stance().ready);
            // a spell is held for as long as it takes to cast; a blow is drawn back in the last moments before it falls
            let k;
            if ((t === 'cast' || target.glow) && r.spell) k = ramp(r.p, 0.04, 0.32); else if (t === 'shoot') k = 1 - ramp(left, 120, Math.min(1150, u.interval * 0.75)); else k = 1 - ramp(left, 90, Math.min(r.spell ? 760 : 560, u.interval * 0.6));
            const out = {}; for (const f of FIELDS) out[f] = lerp(idle[f], target[f], k); // the other parts lag a touch through the spring
            if (target.grab) { out.grab = ramp(k, 0.05, 0.42); out.draw = target.draw * ramp(k, 0.36, 1); out.yaw = 0.95 * out.grab * (1 - ramp(k, 0.36, 0.95)); } // the chest turns to reach for the string, then opens as it is drawn
            return out;
        }
        /** Act out a move. Returns the ms until it connects */
        strike(name, far) {
            // running over takes a moment longer
            const mv = MOVES[name] || MOVES.slash, ms = clamp(this.unit.interval ? this.unit.interval * 0.92 : mv.ms, 260, mv.ms),
                idle = this.idlePose(), wc = (this.rig && this.rig.wc) || 'none',
                late = far ? clamp(50 + far * 0.24, 70, Math.min(190, (this.unit.interval || 2000) * 0.12)) : 0, all = ms + late;
            const at = (t) => (late ? (t * ms + late * (t * mv.ms >= mv.hit * 0.98 ? 1 : (t * mv.ms) / mv.hit)) / all : t),
                first = mv.k[0][0] * mv.ms,
                when = (t) => {
                    const v = t * mv.ms;
                    return v < mv.hit ? clamp((v - first) / (mv.hit * 0.98 - first)) : 1 + clamp((v - mv.hit * 1.3) / (mv.ms * 0.35));
                };
            this.away = true; const two = this.pair && TWO[mv.id], keys = (two || mv).k.map(([t, d]) => [at(t), this.fit(idle, mv.twirl || mv.spin ? Object.assign({}, d, mv.twirl ? { free: 1 } : null) : d, mv.t, when(t), !!two, mv.id)]); // a spinning shaft is let go of with the other hand
            this.away = false; const again = idle.two && keys[keys.length - 1][1].two < 0.5 ? 180 : 0, q = all / (all + again); // taking hold of it again afterwards is a move of its own
            this.body.play([...keys.map(([t, d]) => [t * q, d]), ...(again ? [[q, Object.assign({}, idle, { two: 0, la: 112, lr: 0.92 })]] : []), [1, idle]], all + again, this.t, !/melee|shoot/.test(mv.t) ? BOTH : !two && mv.k.some(([, d]) => d.la !== undefined) ? OWN : LEAD);
            this.span = all; this.pace = ms / mv.ms; this.move = mv; this.letGo = this.hitAt = this.t + (mv.hit * ms) / mv.ms + late; this.turned = 0;
            this.swing = (mv.t === 'melee' || !!mv.trail) && !['bow', 'crossbow', 'sling', 'bulwark'].includes(wc) && !POINTED.test(name); // a thrust has no edge to leave a trace
            if (mv.t === 'shoot') this.looseAt = this.hitAt;
            this.more = (mv.more || []).map((t) => t * ms - (mv.hit * ms) / mv.ms); // when it connects again, from the first time on
            this.arcs = []; this.landing = null;
            if (this.rig && this.rig.wc && this.joints) {
                const S = this.solve(this.moment(this.hitAt)), q = this.tipOf(S);
                this.landing = [q[0] - 50, q[1]];
                if (this.swing) this.arcs = [0, ...this.more].map((ms) => this.stroke(this.hitAt + ms, ms > 0)).filter(Boolean);
                else if (POINTED.test(name) && /^(spear|sword|slasher|sai)$/.test(wc))
                    this.arcs = [0, ...(name === 'flurry' ? this.more : [])].map((ms) => ({
                        line: [], from: this.hitAt + ms - 95, to: this.hitAt + ms - 10
                    }));
            }
            return this.hitAt - this.t;
        }
        hurt(kind, e) {
            const k = kind === 'crit' ? 1.7 : kind === 'tick' ? 0.35 : 1;
            if (kind === 'dodge') { this.evade(); return; }
            this.knock.v -= 125 * k; this.tip.v -= 120 * k; this.nod.v -= 210 * k; this.press.v += 1.5 * k; this.sore = performance.now();
            this.stung(kind, e);
        }
        landed() { this.press.v += 1.9; this.nod.v += 60; if (FX.dust) FX.dust(this, 0.7); }
        /** Extra turn of the weapon in a flourish, in degrees */
        twirl(t) { return this.round('twirl', t); }
        /** How far a full turn has got, in degrees. It ends where it began, so there is nothing to undo */
        round(what, t) {
            const k = this.body.track, w = k && this.move && this.move[what];
            if (!w) return 0;
            const q = clamp(((t - k.t0) / this.span - w[0]) / (w[1] - w[0]));
            return q >= 1 ? 0 : 360 * w[2] * (
                what === 'twirl' ? smooth(q) : q < 0.5 ? 2 * q * q * 0.82 + q * 0.18 : 1 - (2 * (1 - q) * (1 - q) * 0.82 + (1 - q) * 0.18)
            );
        }

        /** Go round and round a set of poses without ever stopping. keys: [[0..1, pose], …], the last one flows back into the first */
        cycle(keys, beat, o = {}) { this.cyc = Object.assign({ t0: this.t, beat, lag: 1.4 }, o); this.recut(keys); }
        /** The same round with other poses */
        recut(keys) { const idle = this.idlePose(); this.cyc.t = keys.map((k) => k[0]); this.cyc.k = keys.map((k) => this.fit(idle, k[1], 'work')); }
        /** A movement of its own in the middle of the work, which then goes on */
        gesture(keys, ms) { if (!this.rig) return; if (this.lastCyc) for (const f of FIELDS) { this.body.x[f] = this.lastCyc[f]; this.body.v[f] = 0; } const idle = this.idlePose(); this.move = null; this.body.play(keys.map(([t, d]) => [t, this.fit(idle, d, 'work')]), ms, this.t); }
        cyclePose(time) {
            const { t, k, beat, t0, lag } = this.cyc, n = t.length, out = {};
            for (const f of FIELDS) {
                const u = (((time - t0 + (LEAD[f] || 0) * lag) / beat) % 1 + 1) % 1; let i = n - 1; for (let j = 0; j < n; j++) if (u >= t[j]) i = j; // the hips lead and the wrist trails here too
                if (u < t[0]) i = n - 1;
                const at = (j) => Math.floor(j / n) + t[((j % n) + n) % n], val = (j) => k[((j % n) + n) % n][f], v = u < t[0] ? u + 1 : u, h = at(i + 1) - at(i), q = clamp((v - at(i)) / h), q2 = q * q, q3 = q2 * q;
                const slope = (j) => { const a = (val(j) - val(j - 1)) / (at(j) - at(j - 1)), b = (val(j + 1) - val(j)) / (at(j + 1) - at(j)); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }; // eases only where it turns round
                out[f] = (2 * q3 - 3 * q2 + 1) * val(i) + (q3 - 2 * q2 + q) * slope(i) * h + (3 * q2 - 2 * q3) * val(i + 1) + (q3 - q2) * slope(i + 1) * h;
            }
            return out;
        }

        /** Everything about this moment, before any drawing: the pose with all that sways, breathes and gives */
        update(now, dt0) {
            const rig = this.rig, u = this.unit; if (!rig || !this.seat) return;
            const dt = this.clock(now, dt0), t = this.t, alive = u.hp > 0;
            const p = Object.assign({}, this.body.step(t, dt, this.readyPose(now)));
            this.cycW += ((this.cyc && !this.body.track ? 1 : 0) - this.cycW) * Math.min(1, dt * 8);
            if (this.cyc) { const q = this.cyclePose(t); for (const f of FIELDS) p[f] = lerp(p[f], q[f], this.cycW); this.lastCyc = Object.assign({}, p); }
            else if (this.lastCyc) { for (const f of FIELDS) { this.body.x[f] = p[f] = this.lastCyc[f]; this.body.v[f] = 0; } this.lastCyc = null; this.cycW = 0; }
            this.fall = clamp(this.fall + (alive ? -dt / 0.5 : dt / 0.95));
            this.daze += ((u.stunned ? 1 : 0) - this.daze) * Math.min(1, dt * 8); this.ailing(now, dt0, alive);
            const calm = (cfg.idle ? 1 : 0) * (1 - this.fall), ph = this.phase, br = Math.sin(t * 0.0026 + ph), quiet = calm * (1 - ramp(Math.abs(p.dx) + Math.abs(p.lean), 3, 14));
            // breathing lifts the chest, the arms ride on it, and the weight drifts from one leg to the other
            p.breath = br * calm; p.ra += Math.sin(t * 0.0026 + ph - 0.5) * 1.6 * calm; p.la -= Math.sin(t * 0.0026 + ph - 0.6) * 1.8 * calm; p.wd += Math.sin(t * 0.0026 + ph - 1) * 1.8 * calm;
            const shift = Math.sin(t * 0.00087 + ph * 2) * quiet; p.hip = shift * 1.5; p.lean += shift * -1.6 + Math.sin(t * 0.006) * 5 * this.daze;
            this.knock.step(dt, 0, 17, 0.7); this.tip.step(dt, 0, 17, 0.62); this.press.step(dt, 0, 24, 0.5); this.whip.step(dt, 0, 30, 0.42);
            p.dx += this.knock.x; p.lean += this.tip.x; p.sq *= 1 - clamp(this.press.x, -0.2, 0.22);
            const ev = this.ev = alive ? this.ducked : 0; if (ev) { p.dx -= 15 * ev; p.lean -= 14 * ev; p.dy += 3 * ev; p.sq *= 1 - 0.05 * ev; if (!p.two) p.la += 26 * ev; }
            // channelling: each spell keeps the body busy in its own way until it is let go
            const act = this.act, casting = act && act.spell && act.mv.t !== 'melee' && !this.body.track ? act : null, chanTo = casting ? smooth(clamp((act.p - 0.1) / 0.3)) : 0;
            this.chan += (chanTo - this.chan) * Math.min(1, dt * (chanTo < this.chan ? 16 : 7));
            const loop = LOOPS[(casting ? act.mv.loop : this.loop) || '']; if (casting) this.loop = act.mv.loop;
            if (loop && cfg.casts && this.chan > 0.01) loop(p, t, this.chan);
            const mv = this.move, k = this.body.track ? clamp((t - this.body.track.t0) / this.body.track.ms) : 1;
            if (mv && this.body.track) {
                if (mv.quiver) { const q = Math.sin(k * Math.PI) * mv.quiver; p.dx += Math.sin(t * 0.075) * 0.7 * q; p.ra += Math.sin(t * 0.067) * 2 * q; p.la += Math.cos(t * 0.071) * 2 * q; }
                p.tw = this.twirl(t);
            }
            p.wd += this.whip.x;
            const [sag, over] = this.fall ? this.keel(this.fall) : [0, 0];
            if (this.fall) { // out cold: the knees go first, then it tips over backwards with the arms trailing, and everything goes slack, one arm across the belly and the knees up
                const q = smooth(clamp(this.fall / 0.26)), up = Math.sin(Math.PI * clamp(over * 1.02)), sink = sag * (1 - over),
                    limp = {
                        ra: alive ? 58 : lerp(118, 4, up), rr: alive ? 1 : 0.94, la: lerp(98, 168, up), lr: 0.94, two: 0, grab: 0, draw: 0, glow: 0,
                        lean: (alive ? 19 : 7) * sink - 3 * over, dx: (alive ? 5 : 2) * sink, dy: 9 * sink, sq: 1 - 0.13 * sink, od: 30, yaw: 0
                    };
                for (const f in limp) p[f] = lerp(p[f], limp[f], q);
            }
            const loose = rig.off && !rig.offDef.back ? 0.45 : 1 - clamp(p.two + p.grab * 3); p.la += this.trail.x * loose; if (!rig.wc) p.ra += this.trail.x * 0.8;
            this.travel(dt);
            // running: lean into it, one foot after the other
            const run = this.trip ? clamp(Math.abs(this.speed) / (this.u * 14)) : 0; if (run) { p.lean += Math.sign(this.speed) * run * 9; }
            // the head keeps level, looks where the blow goes, and arrives a little late
            const lookTo = clamp((p.turn === undefined ? 0.62 : p.turn) + clamp(p.dx / 22, -0.5, 0.4) + (cfg.idle && quiet > 0.6 && !act && !this.cyc ? Math.sin(t * 0.00053 + ph) * 0.35 : 0), -1, 1);
            p.turn = this.look.step(dt, lookTo * (1 - this.fall), 11, 0.8);
            p.tilt = this.nod.step(dt, this.fall ? 15 * sag * (1 - ramp(over, 0.75, 1)) - 7 * ramp(over, 0.75, 1) : clamp(-p.lean * 0.16, -5, 5) + shift * 2 + (this.bow || 0), 13, 0.5); // out cold, it hangs forward and comes down last
            // feet stay where they are until the weight has moved on, then step after it
            const lean = p.dx + p.lean * 0.16; if (Math.abs(lean - this.stand) > (this.body.track || this.trip ? 2.2 : 3.4)) this.stand = lean; else if (Math.abs(lean) < 0.8 && !this.body.track) this.stand = 0;
            const crouch = Math.max(0, p.dy) + Math.max(0, 1 - p.sq) * 26, air = Math.max(0, -p.dy - 2.5), wide = clamp(Math.abs(p.dx) * 0.16 + crouch * 0.35, 0, 5), to = this.stand;
            const goL = to > 0 ? Math.max(0, lean - 8) - wide * 0.5 : to * 0.95 - wide, goR = to > 0 ? to * 1.02 + wide : Math.min(0, lean + 8) + wide * 0.6; // one foot goes with the weight, the other stays until it is pulled along
            this.step[0].step(dt, goL, to > 0 ? 30 : 28, 0.9); this.step[1].step(dt, goR, to > 0 ? 28 : 30, 0.9);
            const trot = run ? Math.sin(t * 0.045) * 6 * run : 0;
            // off the ground the knees come up, most of all in a somersault
            const turnt = mv && mv.flip && this.body.track ? clamp(
                ((t - this.body.track.t0) / this.span - mv.flip[0]) / (mv.flip[1] - mv.flip[0])
            ) : 0,
                tuck = Math.max(
                    Math.sin(Math.PI * turnt), 0.55 * ramp((this.lift || 0) / this.u + air, 12, 46), 0.9 * ramp(air, 5, 24)
                ) * (1 - this.fall),
                slump = smooth(clamp((this.fall - 0.25) / 0.5));
            p.knee = 6.5 * tuck + 6 * slump;
            this.feet = [
                [
                    this.step[0].x + trot - 2.5 * tuck,
                    -air - clamp(Math.abs(this.step[0].v) * 0.022, 0, 3.4) - Math.max(0, trot) * 0.5 - 7.5 * tuck - 3 * slump
                ],
                [
                    this.step[1].x - trot + 1.5 * tuck,
                    -air - clamp(Math.abs(this.step[1].v) * 0.022, 0, 3.4) - Math.max(0, -trot) * 0.5 - 10 * tuck - 6.5 * slump
                ]
            ];
            if (dt) {
                const wx = p.dx + p.lean * 0.45 + this.go[0] / (this.seat.w / BOX), wy = p.dy, vx = this.lastX === null ? 0 : clamp((wx - this.lastX) / dt, -420, 420), vy = clamp((wy - this.lastY) / dt, -260, 260); this.lastX = wx; this.lastY = wy;
                this.sx.step(dt, clamp(-vx * 0.028, -5, 5), 15, 0.42); this.sy.step(dt, clamp(-vy * 0.03, -4, 4), 15, 0.42);
                this.trail.step(dt, clamp(vx * 0.075, -20, 24) + clamp(vy * 0.06, -10, 14), 12, 0.42);
                this.hang.step(dt, clamp(vx * 0.12, -26, 34) - p.lean * 0.3, 8, 0.45);
            }
            { // a crossbow is spanned again by hand after every shot, unless the next one is already due
                const since = t - this.looseAt, q = clamp((u.interval || 3000) / 2600, 0.35, 1);
                this.cocked = rig.wc !== 'crossbow' || since < 0 ? 1 : ramp(since, 330 * q, 640 * q);
                this.bolted = rig.wc !== 'crossbow' || since < 0 ? 1 : ramp(since, 700 * q, 840 * q);
                p.cock = rig.wc === 'crossbow' && since > 0 ? ramp(since, 190 * q, 330 * q) * (1 - ramp(since, 690 * q, 850 * q)) : 0;
            }
            // the second of a pair of blades: forward at guard, straight ahead when its hand strikes, up only when that arm is drawn back
            // and outward in a spin
            const la = around(p.la, 0), out = ramp(Math.cos(la * RAD) * p.lr, 0.35, 0.95),
                round = mv && mv.spin && this.body.track && k > mv.spin[0] - 0.05 && k < mv.spin[1] + (mv.ahead ? 0.03 : 0),
                whirl = round && !mv.ahead;
            this.second.step(
                dt, whirl ? -158 : round ? 12 : lerp(-24, -5, out) - 48 * ramp(la, 132, 178) - 40 * ramp(la, 182, 222), whirl ? 34 : 24, 0.85
            );
            this.p = p; this.pose3(p); this.drag(dt);
        }
        /** Shoulders, arms and weapon for a pose, in avatar units. Pure: also used to trace the path of a swing */
        solve(p) {
            const rig = this.rig, whole = rig.wc ? rig.def || WCLASS[rig.wc] : null,
                def = whole && p.slip > 0.5 ? Object.assign({}, whole, { g: [
                    whole.g[0] + Math.cos(whole.n * RAD) * p.slip * (50 / whole.s), whole.g[1] + Math.sin(whole.n * RAD) * p.slip * (50 / whole.s)
                ], slid: p.slip }) : whole,
                J = skeleton(p), L = J.lean, up = RAISE, far = REACH * 1.05;
            const SR = J.shoulder(1, up(p.ra), JUT(p.ra, p.rr)), SL = J.shoulder(-1, up(180 - p.la) * (1 - p.two), Math.max(5.4 * ease(p.two) * (rig.wc === 'bulwark' ? 0.4 : 1), 2.4 * ease(p.grab)));
            const aim = (S, a, k, side) => clear(J, [S[0] + Math.cos((a + L) * RAD) * REACH * k, S[1] + Math.sin((a + L) * RAD) * REACH * k], side);
            const reach = (S, H, left, o) => armCurve(S, Math.atan2(H[1] - S[1], H[0] - S[0]) / RAD, Math.hypot(H[0] - S[0], H[1] - S[1]) / REACH, left, o);
            const steady = def && FRONT.test(rig.wc), tilt = def && def.upright ? p.lean * 0.4 : L, pair = def && p.two > 0.01 && rig.wc !== 'bow' && rig.wc !== 'sling' && rig.wc !== 'bulwark', want = (def && def.spread) || SPREAD[rig.wc] || 8;
            const swing = (S, a, b, k) => { // from one place to another as an arm does it: round the shoulder, by way of below
                if (k <= 0) return a; if (k >= 1) return b;
                const pa = around(Math.atan2(a[1] - S[1], a[0] - S[0]) / RAD, -90), pb = around(Math.atan2(b[1] - S[1], b[0] - S[0]) / RAD, -90),
                    an = lerp(pa, pb, k) * RAD, r = lerp(Math.hypot(a[0] - S[0], a[1] - S[1]), Math.hypot(b[0] - S[0], b[1] - S[1]), k);
                return [S[0] + Math.cos(an) * r, S[1] + Math.sin(an) * r];
            };
            let hr = aim(SR, p.ra, p.rr, 1), w = p.wd + tilt;
            if (pair) { // both hands on one weapon: bring it in to where the second hand can take hold of it too
                const e0 = Math.hypot(hr[0] - SR[0], hr[1] - SR[1]), c = Math.cos(w * RAD), s = Math.sin(w * RAD), g = Math.max(4, want - 4),
                    [ox, oy] = def.second ? this.spot([0, 0], w * RAD, def)(def.second) : [-c * g, -s * g], x = hr[0] + ox - SL[0],
                    y = hr[1] + oy - SL[1], d = Math.hypot(x, y), k = d > far ? (1 - far / d) * clamp(p.two) : 0;
                hr = [hr[0] - x * k, hr[1] - y * k];
                const e = Math.hypot(hr[0] - SR[0], hr[1] - SR[1]), least = Math.min(REACH * 0.5, e0);
                if (k && e < least) hr = [SR[0] + ((hr[0] - SR[0]) / (e || 1)) * least, SR[1] + ((hr[1] - SR[1]) / (e || 1)) * least];
            }
            const R = reach(SR, hr, false, { hold: def ? 1 : 0, firm: pair || (def && def.firm), over: p.elb });
            if (def && !steady) { const at = around(w - R.fore, def.wrist > 130 ? -176 : -224); w += clamp(at, -134, def.wrist || 48) - at; } // a wrist only turns so far
            const wdir = (w + (p.tw || 0)) * RAD, ux = Math.cos(w * RAD), uy = Math.sin(w * RAD); let hl = aim(SL, p.la, p.lr, -1), hold = 0;
            const L0 = (o) => reach(SL, hl, true, Object.assign({ hold: rig.off && rig.offDef.hold ? 1 : 0, firm: rig.off && rig.offDef.firm }, o)); // the elbow of a second blade goes back and out, never in front of the body
            if (rig.wc === 'bow' || rig.wc === 'sling') { // the string hand: from in front of the chest back to the jaw, the elbow behind it on the line of the arrow
                hold = ease(p.grab); if (hold < 0.01) return { J, L: L0(), R, def, wdir, hold: 0, SR, SL };
                const n = this.nock(R.palm, wdir, p.draw, def, J), q = ramp(n[0] - SL[0], 9, 21), c = Math.cos(wdir), s = Math.sin(wdir), back = [n[0] - c * 15, Math.max(SL[1] - 1.5, n[1] - s * 13 + 1)], low = [lerp(SL[0], n[0], 0.46), Math.max(SL[1], n[1]) + 9];
                return { J, L: armBetween(L0(), armThrough(SL, [lerp(back[0], low[0], q), lerp(back[1], low[1], q)], n, true), hold, p.draw > p.grab), R, def, wdir, hold, SR, SL };
            }
            if (p.cock > 0 && def && def.nut) {
                const at = this.spot(R.palm, wdir, def), k = this.cocked, a = at(def.cord[0]), b = at(def.cord[1]), n = at(def.nut), y = ease(p.cock),
                    q = [lerp((a[0] + b[0]) / 2, n[0], k), lerp((a[1] + b[1]) / 2, n[1], k)];
                hold = ease(p.two);
                const g = [R.palm[0] - ux * 8, R.palm[1] - uy * 8];
                hl = swing(SL, hl, [lerp(g[0], q[0], y), lerp(g[1], q[1], y)], hold);
                return { J, L: L0({ firm: true }), R, def, wdir, hold: hold * (1 - y), SR, SL };
            }
            if (rig.wc === 'bulwark') { hold = ease(p.two); hl = swing(SL, hl, [R.palm[0] - 10, R.palm[1] + 4], hold); }
            else if (pair) { // it takes the shaft wherever it can reach it, as near to its usual place as possible
                const dx = R.palm[0] - SL[0], dy = R.palm[1] - SL[1], b = dx * ux + dy * uy, D = b * b - (dx * dx + dy * dy - far * far),
                    r = D > 0 ? Math.sqrt(D) : 0, g = clamp(clamp(want, b - r, b + r), 4, want + 6),
                    q = def.second ? this.spot(R.palm, wdir, def)(def.second) : [R.palm[0] - ux * g, R.palm[1] - uy * g];
                hold = ease(p.two) * (1 - ramp(Math.hypot(q[0] - SL[0], q[1] - SL[1]), REACH * 1.2, REACH * 1.6)); hl = swing(SL, hl, q, hold);
            }
            return { J, L: L0({ firm: hold > 0.5 }), R, def, wdir, hold, SR, SL };
        }
        /** Where the string hand is when a bow is drawn by k */
        nock(palm, dir, k, def, J) {
            if (def.hang) { const h = this.spot(palm, dir, def)(def.hang), q = [J.neck[0] - 1, J.neck[1] + 4.5]; return [lerp(h[0], q[0], k), lerp(h[1], q[1], k)]; } // a pouch goes to the chin
            const s = lerp((def.s / 50) * 13.2, 36, k); return [palm[0] - Math.cos(dir) * s, palm[1] - Math.sin(dir) * s];
        }
        /** Where a point of the picture in the hand comes to lie. bend: how far the ends of a bow are drawn back, flex: how far a swung thing bends */
        spot(palm, dir, def, bend = 0, flex = 0) {
            const k = def.s / 50, turn = dir - (def.upright ? 0 : def.n * RAD), c = Math.cos(turn), s = Math.sin(turn), nx = Math.cos(def.n * RAD), ny = Math.sin(def.n * RAD);
            return ([u, v]) => {
                let X = (u - def.g[0]) * k, Y = (v - def.g[1]) * k;
                if (flex) {
                    const a = Math.max(0, X * nx + Y * ny) / def.s, b = flex * a * a;
                    [X, Y] = [X * Math.cos(b) - Y * Math.sin(b), X * Math.sin(b) + Y * Math.cos(b)];
                }
                if (bend) [X, Y] = bent(X, Y, nx, ny, def.s, bend);
                return [palm[0] + X * c - Y * s, palm[1] + X * s + Y * c];
            };
        }
        /** How somebody goes down: how far the knees have given way, how far it has tipped over, and the bounce when it lands */
        keel(f) { const q = clamp((f - 0.2) / 0.38); return [smooth(clamp(f / 0.24)), Math.pow(q, 1.8), f > 0.58 ? Math.sin(clamp((f - 0.58) / 0.2) * Math.PI) : 0]; }
        /** Where the whole figure is drawn at a moment: its seat, the way to its target, then any somersault, turn about its own axis, or fall */
        frame(p, t, go, upright, stand) {
            const r = this.seat, k = r.w / BOX; let m = [k, 0, 0, k, r.x + M * k + go[0], r.y + M * k + go[1] - go[2]];
            const spun = upright ? 0 : this.round('spin', t), tossed = this.round('flip', t);
            if (tossed) { const a = tossed * RAD, c = Math.cos(a), s = Math.sin(a), x = 50 + p.dx, y = 60 + p.dy; m = [k * c, k * s, -k * s, k * c, m[4] + k * (x - c * x + s * y), m[5] + k * (y - s * x - c * y)]; }
            if (spun) { const c0 = Math.cos(spun * RAD), c = (c0 < 0 ? -1 : 1) * Math.max(0.28, Math.abs(c0)), s = Math.sin(spun * RAD) * 0.13, x = 50 + p.dx; m = [m[0] * c, m[1] * c + m[3] * s, m[2], m[3], m[4] + m[0] * x * (1 - c), m[5] - m[3] * x * s + m[1] * x * (1 - c)]; }
            if (this.fall > 0 && !stand) { const [, q, h] = this.keel(this.fall), a = (-88 * q + 3.5 * h) * RAD, c = Math.cos(a), s = Math.sin(a), x = 42, y = GROUND; m = [k * c, k * s, -k * s, k * c, m[4] + k * (50 - 3 * q - 50 * c + s * (y - 43)), m[5] + k * (y - 6 * q - 4 * h - s * x - c * y)]; }
            return m;
        }
        pose3(p) {
            const S = (this.joints = this.solve(p)), k = this.seat.w / BOX, go = [this.go[0], this.go[1], this.lift];
            this.spun = this.round('spin', this.t); this.m = this.frame(p, this.t, go); this.mb = this.spun ? this.frame(p, this.t, go, true) : this.m; this.air = this.lift + Math.max(0, -p.dy) * k;
            // fast swings bend what is swung
            const w = S.wdir / RAD, turn = this.lastW === null ? 0 : around(w - this.lastW, -180);
            this.lastW = w;
            const steel = /^(sword|slasher|spear|mace|sai)$/.test(this.rig.wc),
                blow = this.body.track && this.t < this.hitAt + Math.max(0, ...(this.more || [])),
                soft = (
                    { flail: 0.006, staff: 0.009, spear: 0.008, boom: 0.004, tool: 0.004 }[this.rig.wc] || 0.005
                ) * (steel ? (blow ? 0.45 : 0.15) : 1); /* steel gives a little in the blow itself, and is straight again on the way home */
            this.flex.step(1 / 60, clamp(-turn * soft, -20 * soft, 20 * soft), 40, 0.75);
        }
        /** A flail's ball: a weight on a chain, pulled along by whatever the handle does */
        drag(dt) {
            const B = this.rig && this.rig.ball, S = this.joints; if (!B || !S || !S.def) return; const def = S.def, k = def.s / 50, at = this.spot(S.R.palm, S.wdir, def, 0, this.flex.x);
            const q = this.seat.w / BOX, ox = this.go[0] / q, oy = (this.go[1] - this.lift) / q, hang = at(B.hang), root = at(B.bend),
                len = B.len * k;
            let b = this.ball;
            if (!b || Math.hypot(b.x - root[0] - ox, b.y - root[1] - oy) > 150)
                b = this.ball = { x: root[0] + ox, y: root[1] + oy + len, vx: 0, vy: 0, rx: root[0] + ox, ry: root[1] + oy };
            const X = root[0] + ox, Y = root[1] + oy, n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
            for (let i = 1; i <= n && dt; i++) { // small steps, with the handle moving along between them
                const rx = lerp(b.rx, X, i / n), ry = lerp(b.ry, Y, i / n); b.vy += 1500 * h; const f = Math.exp(-3.4 * h); b.vx *= f; b.vy *= f; let nx = b.x + b.vx * h, ny = b.y + b.vy * h; const dx = nx - rx, dy = ny - ry, d = Math.hypot(dx, dy);
                if (d > len) { nx = rx + (dx / d) * len; ny = ry + (dy / d) * len; } b.vx = clamp((nx - b.x) / h, -1500, 1500); b.vy = clamp((ny - b.y) / h, -1500, 1500); b.x = nx; b.y = ny;
            }
            b.rx = X; b.ry = Y; b.at = [b.x - ox, b.y - oy]; b.hang = hang; b.root = root; b.k = k; b.w = S.wdir; if (dt) { (b.log = b.log || []).push([this.t, b.at[0], b.at[1]]); if (b.log.length > 40) b.log.shift(); }
        }
        ink(now, dpr) {
            const rig = this.rig, S = this.joints; if (!S || !this.live) return;
            const p = this.p, def = S.def, spun = this.spun, e = this.m.map((v) => v * dpr), d = spun ? this.mb.map((v) => v * dpr) : e, t = this.t,
                ghost = this.fall ? 1 - 0.14 * smooth(this.fall) : 1,
                ail = this.ail[3] > 0.01 ? [this.ail[0], this.ail[1], this.ail[2], this.ail[3] * 0.7, this.ail[4] * 0.5] : null,
                tint = this.fall ? [0.13, 0.14, 0.26, 0.5 * smooth(this.fall)] : this.shade(now, ail), o = { tint, show: ghost },
                sway = [this.sx.x, this.sy.x], shiny = glowPower() * (1 - this.fall), breath = 0.88 + 0.12 * Math.sin(t * 0.0031 + this.phase); this.lights = [];
            const put = (img, V, n, I, q) => Ink.mesh(img, V, n, I, q || o);
            const halo = (h, V, n, I) => {
                if (!h) return;
                const [i, a, j, b] = Shine.turns(h, now); Ink.mesh(h.frames[i], V, n, I, { show: h.show * a }); if (b) Ink.mesh(h.frames[j], V, n, I, { show: h.show * b });
            };
            // Turning about its own axis: which side the weapon is on, whether we see its back, and how wide the body is from here
            const deep = spun ? Math.sin(spun * RAD) : 0, behind = spun && Math.cos(spun * RAD) < 0, J = spun ? Object.assign({}, S.J, { wide: S.J.wide * (0.76 + 0.24 * Math.abs(Math.cos(spun * RAD))) }) : S.J, turned = ((spun % 360) + 360) % 360, still = spun ? 1 - ramp(180 - Math.abs(180 - turned), 0, 70) : 0, look = spun ? Object.assign({}, p, { turn: p.turn * still }) : p; // it sets off from where the head looks, and ends there
            let bent = 0; const whole = () => bent || (bent = bodyMesh(J, look, rig.slide, this.feet, sway, d)); // the body as it stands now, for all that is drawn over it
            const dark = (dx, dy) => [e[0], e[1], e[2], e[3], e[4] + dx * d[0], e[5] + dy * d[3]], DIM = { tint: [0.07, 0.07, 0.17, 1], show: 0.2 * ghost, atop: true }; let soft = true; // a crisp shadow on whatever something passes over
            const out = this.fall > 0, quiver = rig.off && rig.offDef && rig.offDef.back, closed = !!def && !out, both = S.hold > 0.5 && closed,
                bow = rig.wc === 'bow', strung = def && def.cord, gone = strung && this.body.track && t >= this.looseAt ? t - this.looseAt : -1,
                pull = strung && gone < 0 ? S.hold * p.draw : 0,
                limbs = bow ? pull + (gone >= 0 ? 0.22 * Math.cos(gone * 0.09) * Math.exp(-gone / 60) : 0) : 0;
            const arm = (img, c, hand, fist) => put((hand && img.hand) || img, ARM_V, armMesh(c, e, hand, fist), ARM_TRIS), limb = (img, c, fist) => { if (soft) Ink.mesh(img, ARM_V, armMesh(c, dark(-0.5, 1.5), false, false), ARM_TRIS, DIM); arm(img, c, false, fist); };
            const item = (img, h, x, y, size, g, turn, n, flex, pinch, limb) => {
                if (soft) Ink.mesh(img, HELD_V, heldMesh(dark(-0.5, 1.7), x, y, size, g, turn, n, flex, 0, pinch, limb), HELD_TRIS, DIM);
                if (h && shiny) shine(h, x, y, size, g, turn, n, flex, pinch, limb);
                put(img, HELD_V, heldMesh(e, x, y, size, g, turn, n, flex, 0, pinch, limb), HELD_TRIS);
                if (h && shiny) within(img, h, () => heldMesh(e, x, y, size, g, turn, n, flex, 0, pinch, limb));
            };
            /** The light of everything held lies under all of it, so that none ever covers another: first what glows and burns, over that the line round each */
            let bed = 0, brim = 0; const below = this.below, lay = () => { bed = brim = below === undefined ? Ink.here : below; }; this.below = undefined; // below: where another one has just left room for it
            const skull = this.skin(50, 24);
            const shine = (h, x, y, size, g, turn, n, flex, pinch, limb) => {
                const at = heldAt(e, x, y, size, g, turn, n, flex, limb), show = shiny * ghost * Shine.breath(h, t, this.phase), k = heldMesh(e, x, y, size, g, turn, n, flex, SPARE, pinch, limb);
                const some = Ink.under(bed, () => {
                    halo({ frames: h.frames, show }, HELD_V, k, HELD_TRIS); const more = Shine.beat(h, t, this.phase); if (more > 0.02) halo({ frames: h.frames, show: show * more }, HELD_V, k, HELD_TRIS);
                    Shine.behind(h, at, Math.hypot(e[0], e[1]), t, now, shiny * ghost, [skull.x * dpr, skull.y * dpr, 25 * Math.hypot(e[0], e[1])]);
                });
                bed += some; brim += some; if (h.lines) brim += Ink.under(brim, () => halo({ frames: h.lines, show: shiny * ghost }, HELD_V, k, HELD_TRIS)); this.lights.push([h, at, dpr]);
            };
            /** The light on it: along the inside of its outline, and a gleam that runs over it now and then */
            const within = (img, h, mesh) => {
                halo({ frames: h.rims, show: Shine.inner(h) * shiny * ghost * Shine.breath(h, t, this.phase) }, HELD_V, mesh(), HELD_TRIS);
                const q = Shine.gleam(h, now); if (q < 0) return; const N = mesh(), c = Math.cos(h.way), s = Math.sin(h.way), to = lerp(-0.7, 0.7, q) * h.span;
                for (let i = 0; i < N; i++) { const d = ((HELD_V[i * 5 + 2] * 50 - h.mid[0]) * c + (HELD_V[i * 5 + 3] * 50 - h.mid[1]) * s - to) / (0.12 * h.span); HELD_V[i * 5 + 4] = Math.exp(-d * d); }
                Ink.mesh(img, HELD_V, N, HELD_TRIS, { tint: [1, 1, 1, Shine.GLEAM], show: clamp(0.4 + 0.45 * h.tier.k) * shiny * ghost });
            };
            const pack = () => { if (!quiver) return; const q = J.at(52); put(rig.off, HELD_V, heldMesh(d, q[0], q[1], 36, [36, 27], q[2] - 0.12, 0, 0, 0), HELD_TRIS); };
            const outline = () => { // one light round the whole figure, arms and all, before any of it is drawn
                if (!rig.glow.body || !shiny) return; const show = 0.92 * shiny * breath * ghost;
                halo({ frames: rig.glow.arms[1], show }, ARM_V, armMesh(S.L, e, false, false), ARM_TRIS); halo({ frames: rig.glow.arms[0], show }, ARM_V, armMesh(S.R, e, false, false), ARM_TRIS);
                halo({ frames: rig.glow.body, show }, BODY_V, whole(), BODY_TRIS);
            };
            const body = () => {
                if (!behind) pack();
                put(behind ? rig.rear : rig.base, BODY_V, whole(), BODY_TRIS);
                if (behind) pack();
                if (!spun || !rig.face) return;
                put(rig.back, BODY_V, whole(), HEAD_TRIS); put(rig.face, FACE_V, faceMesh(J, (turned - Math.asin((p.turn * still * SLIDE) / 19) / RAD + 360) % 360, d, rig.wide), FACE_TRIS, Object.assign({ atop: true }, o)); // the head stays round: the face goes round it
            };
            const left = () => { // the off arm, and what it carries
                const aid = rig.offDef && rig.offDef.aid ? rig.offDef : null; limb(rig.armL, S.L, both || closed || !!(aid && aid.fist));
                if (rig.twin) { const [x, y] = S.L.palm; if (!out) { item(rig.weapon, rig.glow.weapon, x, y, def.s, def.g, this.pairTurn(S) - def.n * RAD, def.n * RAD, this.flex.x); arm(rig.armL, S.L, true, true); } }
                if (!rig.off || quiver || (out && !rig.offDef.shield)) return;
                if (aid) { // what the other hand carries while this one works
                    const at = aid.up ? S.L.at(REACH - aid.up) : S.L.palm,
                        a = (p.od + (aid.hang ? (this.hang.x * 0.45 + this.trail.x * 0.3) * aid.hang : 0)) * RAD,
                        hx = this.grasp && aid.jaw ? this.grasp[0] - at[0] : 0, hy = hx ? this.grasp[1] - at[1] : 0;
                    if (hx)
                        item(
                            rig.off, null, at[0], at[1], clamp((50 * Math.hypot(hx, hy)) / aid.jaw, aid.s * 0.72, aid.s * 1.3), aid.g,
                            Math.atan2(hy, hx), 0, 0
                        );
                    else item(rig.off, null, at[0], at[1], aid.s, aid.g, a, 0, 0);
                    if (aid.fist) arm(rig.armL, S.L, true, true); return;
                }
                const [x, y] = S.L.palm, L = J.lean, f = rig.offDef, bob = f.float ? (f.float + Math.sin(t * 0.0032 + this.phase) * 0.8) * (f.page ? p.glow : 0.25 + p.glow) : 0;
                if (f.blade) item(rig.off, rig.glow.off, x, y, f.s, f.g, this.pairTurn(S) - f.n * RAD, f.n * RAD, this.flex.x * 0.6); else item(rig.off, rig.glow.off, x, y, f.s, [f.g[0], f.g[1] + bob], (p.od + L * (f.shield ? 0.35 : 0.2)) * RAD, 0, 0);
                if (f.fist || (f.page && p.glow < 0.3)) arm(rig.armL, S.L, true, true); // a book lies in the hand, and rises from it for a spell
            };
            /** What lies in the thing the other hand holds, in front of the tool that goes in under it. x, y: its middle, sy: how much of its height is seen, low: only the lowest part of the picture, which ends there. lip: the near side of that thing comes over the tool */
            const serve = (lip) => {
                const aid = rig.offDef; if (out || !rig.off || !aid.aid) return;
                if (lip && aid.lip) put(aidArt(aid.lip), HELD_V, heldMesh(e, S.L.palm[0], S.L.palm[1], aid.s, aid.g, p.od * RAD, 0, 0, 0), HELD_TRIS);
                if (this.topping) this.topping((img, x, y, s, q) => {
                    const n = heldMesh(e, x, y, s, [25, 25], q.rot || 0, 0, 0, 0, q.sy || 0); if (q.low) for (let i = 0; i < n; i++) HELD_V[i * 5 + 4] = clamp((HELD_V[i * 5 + 3] * 100 - q.low + 36) / 30);
                    put(img, HELD_V, n, HELD_TRIS, { tint: q.tint || tint, show: ghost });
                }, now);
            };
            const right = () => limb(rig.armR, S.R, closed);
            const chain = () => {
                const B = rig.ball, b = this.ball;
                if (!B || !b || !b.at) return;
                const [x, y] = b.at, dx = b.root[0] - x, dy = b.root[1] - y, l = Math.hypot(dx, dy) || 1,
                    top = [x + (dx / l) * 8.2 * b.k, y + (dy / l) * 8.2 * b.k], ux = Math.cos(b.w), uy = Math.sin(b.w),
                    slack = Math.max(0, B.len * b.k - l) * 0.5, cord = { tint: [...B.col, 1], show: ghost };
                put(DOT, CORD_V, cordMesh(e, b.hang, [b.hang[0] + ux * (8 + slack) * b.k, b.hang[1] + uy * (8 + slack) * b.k], [lerp(top[0], b.root[0], 0.7), lerp(top[1], b.root[1], 0.7) - slack], top, 2.1 * b.k), CORD_TRIS, cord);
                item(B.img, rig.glow.ball, x, y, def.s, B.c, Math.atan2(dy, dx) + 80 * RAD, 0, 0);
            };
            const weapon = () => {
                if (!rig.weapon) return;
                const size = def.s, g = def.g, turn = def.upright ? S.wdir : S.wdir - def.n * RAD, [x, y] = S.R.palm;
                if (rig.blades) { // two halves that turn on a pin
                    const c = this.spot(S.R.palm, S.wdir, def)(def.pivot), f = this.pinch * def.close * RAD, h = rig.glow.weapon; if (h && shiny) shine(h, x, y, size, g, turn, def.n * RAD, 0, this.pinch * 0.42, 0);
                    item(rig.blades[0], null, c[0], c[1], size, def.pivot, turn + f, 0, 0); item(rig.blades[1], null, c[0], c[1], size, def.pivot, turn - f, 0, 0); put(rig.blades[2], HELD_V, heldMesh(e, c[0], c[1], size, def.pivot, turn, 0, 0, 0), HELD_TRIS); return;
                }
                item(rig.weapon, rig.glow.weapon, x, y, size, g, turn, def.n * RAD, FRONT.test(rig.wc) ? 0 : this.flex.x, def.flat || 0, limbs);
                if (!strung) return; // our own string, drawn back to the hand, and what lies on it
                const at = this.spot(S.R.palm, S.wdir, def, limbs), a = at(def.cord[0]), z = at(def.cord[1]), wx = Math.cos(S.wdir),
                    wy = Math.sin(S.wdir), cord = { tint: [...(def.thread || [1, 0.95, 0.86]), 1], show: ghost }, h = S.L.palm,
                    line = (q, w) => { put(DOT, HELD_V, strand(e, a, q, w), STRAND, cord); put(DOT, HELD_V, strand(e, q, z, w), STRAND, cord); };
                if (bow) { const n = gone < 0 ? S.hold * ramp(p.draw, 0, 0.12) : 0, hum = gone >= 0 ? Math.sin(gone * 0.11) * 3.2 * Math.exp(-gone / 70) : 0; line([lerp((a[0] + z[0]) / 2 + wx * hum, h[0], n), lerp((a[1] + z[1]) / 2 + wy * hum, h[1], n)], 0.95); }
                else if (def.nut) {
                    const n = at(def.nut), k = this.cocked, hum = gone >= 0 ? Math.sin(gone * 0.12) * 2.2 * Math.exp(-gone / 60) : 0; line([lerp((a[0] + z[0]) / 2 + wx * hum, n[0], k), lerp((a[1] + z[1]) / 2 + wy * hum, n[1], k)], 1.15);
                    if (rig.bolt && this.bolted > 0) { const o = (1 - this.bolted) * 7; put(rig.bolt, HELD_V, heldMesh(e, x + wx * o, y + wy * o, size, g, turn, 0, 0, 0), HELD_TRIS, { tint, show: ghost * clamp(this.bolted * 3) }); }
                } else if (def.hang) { // let go, the pouch flies through the fork, swings back and hangs still
                    const r = at(def.hang), fly = gone >= 0 ? Math.exp(-gone / 95) * Math.cos(gone * 0.034) : 0,
                        mid = [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2],
                        q = gone < 0 ? [lerp(r[0], h[0], S.hold), lerp(r[1], h[1], S.hold)]
                            : [lerp(r[0], mid[0] + 15, fly), lerp(r[1], mid[1] - 2, fly)];
                    line(q, 1.5);
                    if (rig.pouch) put(rig.pouch, HELD_V, heldMesh(e, q[0], q[1], size, def.hang, turn, 0, 0, 0), HELD_TRIS);
                }
            };
            const arrow = () => {
                if (!bow || gone >= 0 || p.draw * S.hold < 0.02) return;
                const h = S.L.palm;
                put(
                    shaft(), HELD_V, heldMesh(e, h[0] - Math.cos(S.wdir) * 1.5, h[1] - Math.sin(S.wdir) * 1.5, 50, [2, 25], S.wdir, 0, 0, 0),
                    HELD_TRIS, { tint, show: ghost * clamp(p.draw * S.hold * 7) }
                );
            };
            const fists = () => { if (!closed || def.upright) return; arm(rig.armR, S.R, true, true); arrow(); if (both) arm(rig.armL, S.L, true, true); };
            // in line with the forearm its end goes under the sleeve
            const along = def && !def.upright && !strung && !def.over
                && Math.abs(around((S.wdir - (p.tw || 0) * RAD) / RAD - S.R.fore, -180)) < (def.under || 32),
                reach = () => { if ((along || (def && def.low)) && !out) { weapon(); right(); } else { right(); if (!out) weapon(); } };
            const head = () => { if (rig.weapon && rig.wc !== 'bulwark') Ink.mesh(rig.crown, BODY_V, whole(), HEAD_TRIS, o); }; // whatever is swung or drawn passes behind the head, never across the face
            const trace = (flat) => { for (const A of this.arcs) if (!!A.flat === flat) this.streak(A, now, dpr); }; trace(false); outline();
            if (spun) { // whatever is on the far side goes first
                const front = Math.cos(spun * RAD) > 0, near = both || bow ? front : deep > 0; soft = false; const main = () => { if (both) left(); reach(); chain(); fists(); };
                lay(); if (near) { if (!both) left(); } else main();
                body(); trace(true); lay();
                if (near) main(); else if (!both) left();
                return;
            }
            const lead = (p.yaw > 0.5 || (rig.tool && !(def && def.front)) || (rig.wc === 'spear' && !both && rig.offDef && rig.offDef.shield)) && !bow; // the arm nearer to us goes in front of everything, as it always does at work unless the tool is used in what that hand holds, and a shield covers the shaft behind it
            body(); trace(true); lay(); if (def && def.front && !out) { right(); left(); weapon(); } else { if (!lead) left(); reach(); if (!out) chain(); } head(); if (!lead) serve(true); fists(); if (lead) { left(); serve(); if (both && !def.upright) arm(rig.armL, S.L, true, true); }
            if (rig.lids && !spun && (this.fall > 0.08 || now - this.sore < 170 || this.blink(now))) Ink.mesh(rig.lids, BODY_V, whole(), HEAD_TRIS, o);
            if (out) this.dropped(now, dpr, put, o);
        }
        /** Every few seconds, sometimes twice */
        blink(now) { if (!cfg.idle) return false; if (now > this.wink + 115) this.wink = now + (this.wink && now - this.wink < 400 && Math.random() < 0.18 ? 90 : rnd(2200, 6400)); return now >= this.wink; }
        /** What was in the hands of somebody knocked out: it slips away as they go down and comes to rest flat on the ground */
        dropped(now, dpr, put, o) {
            const rig = this.rig, S = this.joints, def = S.def,
                m = this.frame(this.p, this.t, [this.go[0], this.go[1], this.lift], true, true).map((v) => v * dpr), f = this.fall,
                rest = this.stance().idle, q = this.unit.hp > 0 ? clamp(f / 0.36) : clamp((f - 0.06) / 0.5), down = q * q,
                hop = f > 0.56 ? Math.sin(clamp((f - 0.56) / 0.2) * Math.PI) * 2.6 : 0;
            const lay = (img, size, g, n, from, a0, x, y, a1, thin, hull) => {
                if (hull) {
                    const t = (a1 - n) * RAD, e = hull.map(([u, v]) => ((u - g[0]) * Math.cos(t) - (v - g[1]) * Math.sin(t)) * (size / 50));
                    x = clamp(x, -9 - Math.min(...e), 106 - Math.max(...e));
                }
                const a = lerp(a0, around(a1, a0 - 180), smooth(q)) * RAD, X = lerp(from[0], x, smooth(q)), Y = lerp(from[1], y, down) - hop,
                    k = lerp(1, thin, down);
                put(img, HELD_V, heldMesh(
                    [m[0], m[1], m[2] * k, m[3] * k, m[4] + m[2] * Y * (1 - k), m[5] + m[3] * Y * (1 - k)], X, Y, size, g, a - n * RAD, 0, 0, 0
                ), HELD_TRIS, o);
            },
                arm = (SH, a, k) => [SH[0] + Math.cos(a * RAD) * REACH * k, SH[1] + Math.sin(a * RAD) * REACH * k],
                risen = this.unit.hp > 0 && rig.wc !== 'bulwark' /* on the way up it goes to where the hand is now */,
                hand = risen ? S.R.palm : arm(SH_R, rest.ra === undefined ? 38 : rest.ra, rest.rr || 1),
                other = risen ? S.L.palm : arm(SH_L, rest.la === undefined ? 130 : rest.la, rest.lr || 1);
            if (rig.off && !rig.offDef.back && !rig.offDef.shield && !rig.offDef.aid) { const F = rig.offDef; lay(rig.off, F.s, F.g, F.n || 0, other, F.n ? -20 : 0, F.blade ? 46 : 60, GROUND + 5, F.n ? 10 : 8, F.blade ? 0.8 : 0.5); }
            if (rig.twin) lay(rig.weapon, def.s, def.g, def.n, other, -24, 50, GROUND + 8, 7, 0.85);
            if (rig.weapon && def) {
                const w = rest.wd === undefined ? -60 : rest.wd, tall = rig.wc === 'bulwark', b = rig.wc === 'bow';
                lay(
                    rig.whole && !rig.ball ? rig.whole : rig.weapon, def.s, tall ? [25, 25] : def.g, def.upright ? 0 : def.n, hand,
                    tall ? 0 : risen ? S.wdir / RAD : w, b ? 84 : tall ? 86 : rig.two ? 72 : 74, GROUND + (b ? 6 : tall ? 1 : 4),
                    b ? 82 : tall ? 12 : 3, b ? 0.42 : tall ? 0.4 : 0.85, rig.hull
                );
                if (rig.ball) lay(rig.ball.img, def.s, rig.ball.c, 0, [hand[0] + 6, hand[1] - 16], 0, 99, GROUND - 3, 40, 1);
            }
        }
        /** The pose at one moment of the blow, as far as the blow itself decides it */
        moment(t) { const p = Object.assign(this.body.peek(t), { hip: 0, tilt: 0 }); p.turn = this.p ? this.p.turn : 0.62; p.tw = this.twirl(t); return p; }
        /**
         * The part of a blow that leaves a trace: from the moment it lands, back for as long as the weapon keeps turning the same way at
         * speed. One stroke with one shape, known before it begins, so it cannot fold or tear. { from, to, pts: [[ms, tip, hand], …] }, in avatar units from the corner of its seat
         */
        stroke(hit, again) {
            const k = this.body.track;
            if (!k || !this.seat) return null;
            const at = (t) => { const p = this.moment(t), S = this.solve(p); return [t, this.edgeOf(S), S.R.palm, p]; }, keep = this.m,
                seat = this.seat, unit = seat.w / BOX,
                see = (e) => {
                    this.m = this.frame(e[3], e[0], [0, 0, 0]);
                    return [this.point(...e[1]), this.point(...e[2])].map((q) => ({ x: (q.x - seat.x) / unit, y: (q.y - seat.y) / unit }));
                },
                done = (o) => { this.m = keep; return o; };
            const spin = !again && this.move.spin, flip = !again && this.move.flip, last = Math.min(hit + 14, k.t0 + this.span), N = 34, pts = []; // nothing is added once it has landed
            if (spin) { // all the way round: the half that passes in front of the body, as one flat crescent
                const turned = (t) => Math.abs(this.round('spin', t)) || (t > hit - 60 ? 360 : 0); let from = k.t0; while (from < last && turned(from) < 178) from += 4; if (last - from < 30) return done(null);
                const e = at(last), [q] = see(e), f = (360 - turned(last)) * RAD, mid = (p) => 50 + M + p.dx, R = (q.x - mid(e[3])) / Math.cos(f), y = q.y - R * 0.3 * Math.sin(f);
                for (let i = 0; i <= N; i++) { const t = lerp(from, last, i / N), a = (360 - turned(t)) * RAD, x = mid(this.moment(t)); pts.push([t, [x + R * Math.cos(a), y + R * 0.3 * Math.sin(a)], [x + R * 0.6 * Math.cos(a), y - 8 + R * 0.04 * Math.sin(a)]]); }
                return done({ from, to: last, pts, tip: [0, 0], hand: [0, 0], swept: 180, flat: true });
            }
            const rough = []; for (let t = last; t > Math.max(k.t0, hit - 330); t -= 7) { const e = at(t), [q, h] = see(e), c = { x: 50 + M + e[3].dx, y: 50 + M + e[3].dy }; rough.push({ t, x: q.x - c.x, y: q.y - c.y, h }); }
            const v = (i) => { const a = rough[i], b = rough[i + 1]; return Math.hypot(a.x - b.x, a.y - b.y); }, turn = (i) => { const a = rough[i], b = rough[i + 1]; return around((Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x)) / RAD, -180); };
            // which way it comes shows just before it lands: right after, a club is on its way back already
            let fast = 0, way = 0, swept = 0, from = last, to = last;
            for (let i = 0; i < rough.length - 1; i++) {
                if (rough[i].t > hit - 64 && rough[i].t <= hit) { fast = Math.max(fast, v(i)); way += turn(i); }
            }
            way = Math.sign(way);
            const club = this.joints.def.style === 'smash', most = club ? (way > 0 ? 80 : 100) : 130; // what falls from above leaves the last part of its way only
            if (flip) { way = 1; swept = 230; from = Math.min(last, k.t0 + this.span * lerp(flip[0], flip[1], 0.62)); }
            // it stops where the weapon does
            else
                for (let i = 0; i < rough.length - 1; i++) {
                    const right = Math.sign(turn(i)) === way, late = rough[i].t > hit - 10;
                    if (late && (!right || v(i) < fast * 0.2)) { to = from = rough[i + 1].t; swept = 0; continue; }
                    if (!late && (!right || v(i) < fast * 0.3)) break;
                    swept += Math.abs(turn(i));
                    from = rough[i + 1].t;
                    if (swept > most) break;
                }
            if (!way || swept < 35 || to - from < 12) return done(null);
            for (let i = 0; i <= N; i++) { const e = at(lerp(from, to, i / N)), [q, h] = see(e); pts.push([e[0], [q.x, q.y], [h.x, h.y]]); } return done({ from, to, pts, tip: [0, 0], hand: [0, 0], swept });
        }
        /** The trace itself, drawn right behind the one who strikes */
        streak(A, now, dpr) {
            const t = this.t, FADE = 130; if (t > A.to + FADE || !this.body.track) { this.arcs = this.arcs.filter((e) => e !== A); return; } if (t <= A.from || !cfg.fx || cfg.trails === false || this.fall) return;
            if (A.line) { this.lunge(A, now, dpr); return; }
            const N = STREAK, seat = this.seat, unit = seat.w / BOX, end = clamp((t - A.to) / FADE), head = Math.min(t, A.to),
                tail = lerp(A.from, A.to, end * end * 0.9 + end * 0.1), S = this.joints, V = STREAK_V, go = [this.go[0], this.go[1], this.lift],
                wide = Math.min(0.95, ({ slash: 0.7, smash: 0.46, tool: 0.5 }[S.def.style] || 0.4) * (1 + 0.42 * FX.force(this))), B = this.rig.ball && this.ball && this.ball.log,
                force = FX.force(this), cols = FX.edge(this).map(tone);
            const pick = (time) => {
                const f = clamp((time - A.from) / (A.to - A.from)) * (A.pts.length - 1), i = Math.min(A.pts.length - 2, Math.floor(f)), q = f - i,
                    a = A.pts[i], b = A.pts[i + 1], z = A.pts[Math.max(0, i - 1)], c = A.pts[Math.min(A.pts.length - 1, i + 2)],
                    cr = (m, j) => 0.5 * (
                        2 * a[m][j] + (b[m][j] - z[m][j]) * q + (2 * z[m][j] - 5 * a[m][j] + 4 * b[m][j] - c[m][j]) * q * q
                        + (3 * a[m][j] - z[m][j] - 3 * b[m][j] + c[m][j]) * q * q * q
                    );
                return [[cr(1, 0), cr(1, 1)], [cr(2, 0), cr(2, 1)]];
            },
                on = (q, d) => ({ x: seat.x + go[0] + (q[0] + d[0]) * unit, y: seat.y + go[1] - go[2] + (q[1] + d[1]) * unit });
            // breathing, recoil and give shift the weapon a little: the trace ends exactly on it
            if (t <= A.to && !B && !A.flat) {
                const q = pick(t),
                    live = [this.edgeOf(S, this.flex.x), S.R.palm].map((e) => this.point(e[0], e[1])).map((e) => [
                        (e.x - seat.x - go[0]) / unit, (e.y - seat.y - go[1] + go[2]) / unit
                    ]);
                A.tip = [live[0][0] - q[0][0], live[0][1] - q[0][1]];
                A.hand = [live[1][0] - q[1][0], live[1][1] - q[1][1]];
            }
            const out = [], grow = ramp(((head - A.from) / (A.to - A.from)) * A.swept, 20, 75); if (grow <= 0.06 || ((head - tail) / (A.to - A.from)) * A.swept < 16) return;
            const ball = (time) => {
                let i = B.length - 2;
                while (i > 0 && B[i][0] > time) i--;
                const a = B[i], b = B[i + 1], q = clamp((time - a[0]) / (b[0] - a[0] || 1)), z = B[Math.max(0, i - 1)],
                    c = B[Math.min(B.length - 1, i + 2)],
                    cr = (j) => 0.5 * (
                        2 * a[j] + (b[j] - z[j]) * q + (2 * z[j] - 5 * a[j] + 4 * b[j] - c[j]) * q * q
                        + (3 * a[j] - z[j] - 3 * b[j] + c[j]) * q * q * q
                    );
                return [cr(1), cr(2)];
            };
            if (B && !A.flat && B.length < 4) return;
            for (let i = 0; i < N; i++) {
                const s = i / (N - 1), time = lerp(tail, head, s); const w = lerp(Math.pow(s, 0.85), 0.86 * Math.sin(Math.PI * Math.pow(s, 0.85)), ramp(end, 0, 0.4)) * grow * (1 - Math.pow(end, 1.6));
                if (B && !A.flat) {
                    const back = Math.max(B[0][0], A.from, head - 105 * (1 - end * 0.8)), q = ball(lerp(back, head, s)),
                        z = ball(lerp(back, head, Math.max(0, s - 0.03))), dx = q[0] - z[0], dy = q[1] - z[1], l = Math.hypot(dx, dy) || 1,
                        h = 7.5 * w * (1 + 0.5 * force);
                    out.push([this.point(q[0] + (dy / l) * h, q[1] - (dx / l) * h), this.point(q[0] - (dy / l) * h, q[1] + (dx / l) * h)]);
                    continue;
                }
                const e = pick(time), a = on(e[0], A.tip), b = on(e[1], A.hand); out.push([a, { x: lerp(a.x, b.x, wide * w), y: lerp(a.y, b.y, wide * w) }]);
            }
            for (const [col, k] of [[cols[2], 1], [cols[1], force ? 0.46 : 0.64], [cols[0], force ? 0.17 + 0.05 * force : 0.28]]) {
                let n = 0;
                for (const [a, b] of out)
                    for (const q of [0, k]) {
                        V[n] = lerp(a.x, b.x, q) * dpr; V[n + 1] = lerp(a.y, b.y, q) * dpr; V[n + 2] = V[n + 3] = 0.5; V[n + 4] = 1; n += 5;
                    }
                Ink.mesh(DOT, V, N * 2, STREAK_TRIS, { tint: [...col, 1] });
            }
        }
        /** What a thrust leaves: a slim streak along the weapon, from its point back to where that came from */
        lunge(A, now, dpr) {
            const t = this.t, log = A.line, on = this.edgeOf(this.joints, this.flex.x), p = this.point(on[0], on[1]), q = this.handAt(), u = this.u,
                end = clamp((t - A.to) / 120);
            if (t <= A.to || !log.length) log.push([p.x, p.y]);
            const from = log[Math.max(0, log.length - 7)], a = Math.atan2(p.y - q.y, p.x - q.x);
            if (t <= A.to) A.far = (p.x - from[0]) * Math.cos(a) + (p.y - from[1]) * Math.sin(a);
            const long = Math.min(84 * u, (A.far || 0) * 1.9) * (1 - end * end * 0.6), thin = Math.min(1, long / (40 * u)) * (1 - end);
            if (long < 16 * u) return;
            const N = STREAK, V = STREAK_V, cols = FX.edge(this).map(tone), force = FX.force(this), c = Math.cos(a), s = Math.sin(a),
                tip = 7 * u * (1 - end);
            for (const [col, k] of [[cols[2], 1], [cols[1], 0.76], [cols[0], 0.5]]) {
                let n = 0;
                for (let i = 0; i < N; i++) {
                    const v = i / (N - 1), d = lerp(-long, tip, v), w = 5.5 * (1 + 0.6 * force) * u * k * thin * Math.sin(Math.PI * Math.pow(v, 1.25));
                    for (const m of [-w, w]) {
                        V[n] = (p.x + c * d - s * m) * dpr; V[n + 1] = (p.y + s * d + c * m) * dpr; V[n + 2] = V[n + 3] = 0.5; V[n + 4] = 1; n += 5;
                    }
                }
                Ink.mesh(DOT, V, N * 2, STREAK_TRIS, { tint: [...col, 1] });
            }
        }
        /** Which way the second of a pair of blades points */
        pairTurn(S) { return (this.second.x + S.J.lean * 0.5) * RAD; }
        /** Where a thing in the hand is: its working end, and the hand itself */
        tipOf(S = this.joints, flex = 0) {
            const def = S.def;
            if (!def) return S.R.palm;
            if (this.rig.ball && S === this.joints && this.ball && this.ball.at) return this.ball.at;
            const reach = (
                def.tip ? Math.hypot(def.tip[0] - def.g[0], def.tip[1] - def.g[1])
                : { bow: 2, crossbow: 22, sling: 12, bulwark: 14 }[this.rig.wc] || 39
            ) * (def.s / 50) - (def.tip ? 0 : def.slid || 0),
                a = (
                    def.tip ? S.wdir + Math.atan2(def.tip[1] - def.g[1], def.tip[0] - def.g[0]) - def.n * RAD : S.wdir
                ) + flex * Math.pow(reach / def.s, 2);
            return [S.R.palm[0] + Math.cos(a) * reach, S.R.palm[1] + Math.sin(a) * reach];
        }
        /** The other end of a staff, away from its head */
        heelOf(S = this.joints) {
            const { def } = S, c = Math.cos(def.n * RAD), s = Math.sin(def.n * RAD), l = Math.min(...this.rig.hull.map(([x, y]) => (x - def.g[0]) * c + (y - def.g[1]) * s)) * (def.s / 50);
            return [S.R.palm[0] + Math.cos(S.wdir) * l, S.R.palm[1] + Math.sin(S.wdir) * l];
        }
        /** Where a spell that goes into the ground does so: at the foot of the staff, or below the hand */
        rootAt() { const S = this.joints; return !S ? this.centre() : this.point(this.rig.wc === 'staff' ? this.heelOf(S)[0] : S.R.palm[0] + 5, GROUND + 2); }
        /** The very end of a blade or a club, which leaves the trace */
        edgeOf(S = this.joints, flex = 0) {
            const r = this.rig, def = S.def; if (!def || def.tip || r.ball || !r.hull) return this.tipOf(S, flex);
            if (!r.end) {
                const c = Math.cos(def.n * RAD), s = Math.sin(def.n * RAD), far = r.hull.map(([x, y]) => [x - def.g[0], y - def.g[1]]),
                    along = ([x, y]) => x * c + y * s, l = Math.max(...far.map(along)),
                    q = def.style === 'slash' ? far.filter((e) => along(e) > l * 0.7).reduce((a, b) => (Math.hypot(...a) > Math.hypot(...b) ? a : b))
                        : [l * 0.92 * c, l * 0.92 * s];
                r.end = [(Math.hypot(...q) * def.s) / 50, Math.atan2(q[1], q[0]) - def.n * RAD];
            }
            const [l, turn] = r.end, a = S.wdir + turn + flex * Math.pow(l / def.s, 2); return [S.R.palm[0] + Math.cos(a) * l, S.R.palm[1] + Math.sin(a) * l];
        }
        /** Its outline on the stage, head and body without the arms, worked out once a picture */
        outline() {
            if (this.hull || !this.joints) return this.hull || []; const J = this.joints.J, F = this.feet, mid = 50 + (F[0][0] + F[1][0]) / 2;
            return (this.hull = this.shape.rim.map((P) => P.map(([x, y]) => { if (y < NECK) return this.skin(x, y); const h = J.at(Math.min(y, HIP)), q = ramp(y, HIP, GROUND); return this.point(lerp(h[0], mid, q) + x - 50, lerp(h[1], y, q)); })));
        }
        /** Where a point of the head has got to on the stage */
        skin(x, y) { const J = this.joints && this.joints.J; if (!J) return this.point(x, y); const hy = (y - NECK) * J.tall, wx = (x - 50) / Math.sqrt(J.tall), c = Math.cos(J.ha), s = Math.sin(J.ha); return this.point(J.neck[0] + wx * c - hy * s, J.neck[1] + wx * s + hy * c); }
        get eyes() { const id = this.unit.avatar || '', y = /frog/.test(id) ? 13 : /cow|jack_o/.test(id) ? 23.5 : /custom|bunny|hamster/.test(id) ? 28.5 : 27, w = clamp(this.shape.half(y), 15, 22.5); return [[50 - w, y, 50 + w, y, 10]]; }
        /** The way its weapon points on the stage */
        aim() { const S = this.joints; if (!S || !S.def) return null; const q = this.tipOf(), a = this.point(S.R.palm[0], S.R.palm[1]), b = this.point(q[0], q[1]); return Math.atan2(b.y - a.y, b.x - a.x); }
        origin() { if (!this.joints) return this.centre(); const q = this.tipOf(); return this.point(q[0], q[1]); }
        handAt() { if (!this.joints) return this.centre(); const q = this.joints.R.palm; return this.point(q[0], q[1]); }
        centre() { const J = this.joints && this.joints.J, q = J ? J.at(56) : [50, 56]; return this.point(q[0] + 25 * this.ev, q[1] - 6); } // what misses goes where it stood
    }

    // ───────────────────────── enemies ─────────────────────────
    /** Enemies are one picture each. Laid over a mesh with a spine, they lean, coil, wobble and flap instead of sliding about as a card */
    const BF = ['x', 'y', 'r', 'sx', 'sy', 'b'];
    const beast = (o) => Object.assign({ x: 0, y: 0, r: 0, sx: 1, sy: 1, b: 0 }, o);
    // x: toward the party is negative, y: up is negative, r: lean, b: how far the top runs ahead of the lean. The fourth key or so is contact
    const BEAST_MOVES = {
        lunge: { hop: 9, k: [
            [0.12, beast({ x: 5, r: 10, sx: 1.05, sy: 0.93, b: 5 })], [0.24, beast({ x: -3, r: -8, sx: 0.95, sy: 1.06, b: 8 })],
            [0.31, beast({ x: -12, r: -19, sx: 1.08, sy: 0.96, b: -14 })], [0.46, beast({ x: -7, r: -6, sx: 1.03, b: -4 })],
            [0.7, beast({ r: 4, sx: 0.98, sy: 1.02, b: 3 })], [1, beast()]
        ] },
        swipe: { hop: 8, k: [
            [0.13, beast({ x: 6, r: 17, sx: 0.97, sy: 1.02, b: 12 })], [0.24, beast({ x: -2, r: 6, sx: 0.96, sy: 1.05, b: 18 })],
            [0.32, beast({ x: -11, r: -25, sx: 1.07, b: -20 })], [0.46, beast({ x: -7, r: -13, sx: 1.02, b: -6 })],
            [0.68, beast({ x: -2, r: 5, b: 5 })], [1, beast()]
        ] },
        pounce: { hop: 34, k: [
            [0.13, beast({ x: 7, y: 2, r: 9, sx: 1.12, sy: 0.82, b: 4 })], [0.23, beast({ x: -3, y: -8, r: -10, sx: 0.9, sy: 1.16, b: 10 })],
            [0.32, beast({ x: -12, r: -15, sx: 1.16, sy: 0.84, b: -12 })], [0.46, beast({ x: -7, r: -5, sx: 0.97, sy: 1.04 })],
            [0.68, beast({ sx: 1.03, sy: 0.97 })], [1, beast()]
        ] },
        slam: { hop: 40, k: [
            [0.16, beast({ x: 3, y: -4, r: 8, sx: 0.92, sy: 1.14, b: 8 })], [0.29, beast({ x: -5, y: -10, r: 4, sx: 0.9, sy: 1.18, b: 12 })],
            [0.345, beast({ x: -10, r: -9, sx: 1.24, sy: 0.74, b: -10 })], [0.5, beast({ x: -8, r: -3, sx: 0.95, sy: 1.07 })],
            [0.7, beast({ sx: 1.03, sy: 0.97 })], [1, beast()]
        ] },
        cast: { k: [[0.16, beast({ x: 5, y: -2, r: 9, sx: 0.96, sy: 1.07, b: 8 })], [0.3, beast({ x: -8, r: -13, sx: 1.05, sy: 0.96, b: -13 })], [0.5, beast({ x: -4, r: -4, b: -3 })], [0.74, beast({ r: 3, b: 2 })], [1, beast()]] },
        summon: { k: [[0.15, beast({ y: 1, sx: 1.11, sy: 0.86 })], [0.32, beast({ y: -6, sx: 0.91, sy: 1.16, b: 3 })], [0.58, beast({ y: -4, sx: 0.95, sy: 1.1 })], [0.76, beast({ sx: 1.05, sy: 0.95 })], [1, beast()]] },
        roar: { k: [
            [0.14, beast({ x: 6, r: 11, sx: 0.96, sy: 0.94, b: 7 })], [0.28, beast({ x: -7, y: -1, r: -14, sx: 1.13, sy: 1.07, b: -12 })],
            [0.4, beast({ x: -6, r: -10, sx: 1.07, sy: 1.02, b: -7 })], [0.52, beast({ x: -7, y: -1, r: -14, sx: 1.13, sy: 1.07, b: -11 })],
            [0.76, beast({ x: -2, r: -3, sx: 1.02 })], [1, beast()]
        ] },
        hop: { k: [[0.15, beast({ sx: 1.08, sy: 0.89 })], [0.36, beast({ y: -9, sx: 0.95, sy: 1.09 })], [0.62, beast({ sx: 1.07, sy: 0.92 })], [0.8, beast({ sx: 0.99, sy: 1.02 })], [1, beast()]] },
    };
    /** Those that hang in the air: how far their wings close, how many beats a second, how much they bob */
    const AIRBORNE = {
        fly: [0, 0, 2.2], butterjerry: [0, 0, 2.6], luna_empress: [0.22, 1.7, 2.8], trial_dragonfly: [0, 0, 2.2], trial_firefly: [0, 0, 2.4], trial_wasp: [0, 0, 2], abyssal_imp: [0.14, 2.4, 2.6], sky_dragon: [0.13, 1.5, 2.6],
        marine_huntress: [0.05, 0.9, 2.4], nom_nom: [0.03, 0.8, 2.6], aquahorse: [0.03, 0.8, 2.2], trial_jellyfish: [0.07, 0.9, 3.2], the_kraken: [0.05, 0.6, 2.4], swampy: [0.05, 1.4, 2.4], eye: [0.02, 0.6, 2.2], eyes: [0.02, 0.5, 1.4], siren: [0.02, 0.6, 1.8],
    };
    /**
     * Wings that beat by themselves while the body hangs still. hz: beats a second; keep: colours that belong to the body; over: they are in front of it;
     * root: where they lie on it and stay seen on both; back: a round thing behind them that is made whole again. Each wing: what to cut out, its joint,
     * where it points, how far it swings in degrees, how much it closes lengthwise and crosswise
     */
    const WINGS = {
        fly: { hz: 10, keep: (r, g) => g < 192, bits: [['M0 42L12 36L24 38L24 70L0 72Z', [19, 52], [4, 57], 15, 0, 0.3], ['M55 34L100 34L100 74L66 74Z', [62, 47], [94, 58], -15, 0, 0.3]] },
        trial_wasp: { hz: 10, over: 1, root: ['M30 52L37 50L46 52L54 57L50 60L33 63L30 58Z', (r) => r > 176], bits: [['M29 59L26 48L34 10L44 -2L60 -2L60 14L78 2L102 2L102 20L84 46L66 57L54 57L46 53L38 51L32 53Z', [32, 58], [74, 22], 9, 0, 0.16]] },
        trial_dragonfly: { hz: 9, over: 1, bits: [['M27 56L22 10L36 8L48 24L66 -2L88 -2L88 22L76 38L102 34L102 50L78 74L54 75L46 70L39 65L35 61L31 56Z', [36, 62], [80, 26], 8, 0, 0.14]] },
        trial_firefly: { hz: 8, over: 1, back: [56.2, 78.6, 18.6, 40, 82], bits: [['M31 51L31.6 44L30.4 39L27.6 35.2L24.4 33L26 24L38 -2L58 -2L58 12L88 8L88 22L102 22L102 40L86 57L74 61.6L64 63.4L56 63.6L49 62.4L41 58.4L36 54Z', [32, 49], [86, 32], 8, 0, 0.16]] },
        butterjerry: { hz: 3.2, keep: (r, g, b) => r > b + 22, bits: [
            ['M12 -2L38 -2L38 34L34 43L18 44L12 30Z', [30, 44], [26, 2], 7, 0, 0.42],
            ['M34 40L48 14L70 2L102 2L102 72L72 72.4L64 71.6L58 69.8L52 66.8L46 62L42 54Z', [42, 46], [92, 22], 5, 0.3, 0],
            ['M40 60L60 64L102 72L102 102L42 102Z', [50, 70], [74, 96], -5, 0.26, 0]
        ] },
    };
    /** Takes the wings out of a picture: what is left of the body, and each wing alone */
    function unwing(art, W) {
        const n = art.width, k = n / 100, sheet = () => { const c = document.createElement('canvas'); c.width = c.height = n; return c.getContext('2d', { willReadFrequently: true }); }, body = sheet(); body.drawImage(art, 0, 0, n, n); const D = body.getImageData(0, 0, n, n), d = D.data;
        const R = W.root && sheet(); let rd = null; if (R) { R.setTransform(k, 0, 0, k, 0, 0); R.fill(new Path2D(W.root[0])); rd = R.getImageData(0, 0, n, n).data; }
        const bits = W.bits.map(([path, at, to, swing, along, across]) => {
            const m = sheet(), w = sheet(); m.setTransform(k, 0, 0, k, 0, 0); m.fill(new Path2D(path)); const M = m.getImageData(0, 0, n, n).data, B = w.createImageData(n, n), b = B.data;
            for (let i = 0; i < d.length; i += 4)
                if (
                    M[i + 3] > 127 && d[i + 3] && !(W.keep && W.keep(d[i], d[i + 1], d[i + 2]))
                ) { for (let j = 0; j < 4; j++) b[i + j] = d[i + j]; d[i + 3] = 0; } else if (rd && rd[i + 3] > 127 && d[i + 3] && W.root[1](d[i]))
                    for (let j = 0; j < 4; j++) b[i + j] = d[i + j];
            w.putImageData(B, 0, 0); const l = Math.hypot(to[0] - at[0], to[1] - at[1]); return { img: w.canvas, at, ux: (to[0] - at[0]) / l, uy: (to[1] - at[1]) / l, swing: swing * RAD, along, across };
        });
        const B = W.back, at = B && ((((B[4] * k) | 0) * n + ((B[3] * k) | 0)) * 4), tone = B && `rgba(${d[at]},${d[at + 1]},${d[at + 2]},${d[at + 3] / 255})`; body.putImageData(D, 0, 0);
        if (B) {
            const c = sheet();
            c.fillStyle = tone;
            c.beginPath();
            c.arc(B[0] * k, B[1] * k, B[2] * k, 0, TAU);
            c.fill();
            const S = body.getImageData(0, 0, n, n).data, C = c.getImageData(0, 0, n, n), e = C.data;
            for (let i = 3; i < e.length; i += 4) if (S[i] > 8) e[i] = 0;
            c.putImageData(C, 0, 0);
            body.globalCompositeOperation = 'destination-over';
            body.drawImage(c.canvas, 0, 0);
        }
        return { body: body.canvas, bits, over: W.over, hz: W.hz };
    }
    const FACE_ABOUT = new Set(['giant_shoebill', 'frog', 'rat', 'turtle', 'stalactite_golem']); // drawn looking away from the party
    const NX = 11, NY = 13, HIDE_TRIS = Ink.weave(NX, NY), HIDE_V = new Float32Array(NX * NY * 5);
    const AILS = { burning: [1, 0.45, 0.1, 0.2], chilled: [0.5, 0.76, 1, 0.34, 0.6], corroded: [0.62, 0.82, 0.2, 0.26], cursed: [0.48, 0.25, 0.75, 0.28], smoked: [0.3, 0.27, 0.42, 0.24], stunned: [1, 0.92, 0.6, 0.1] };
    const KNOWN = new WeakMap(); // pictures that have been measured
    const LATE = 250; // a creature whose picture takes longer than this to come is shown by the game until then, and does not pop up any more
    class Beast extends Actor {
        constructor(unit) {
            super(unit); this.body = new Motion(BF, beast(), { r: 20, x: 14, b: -24 });
            this.knock = new Spring(); this.tip = new Spring(); this.wob = new Spring(); this.press = new Spring(); this.gripAt = -1e9; this.born = performance.now(); this.lastX = null; this.lift = 0; this.rest = rnd(1800, 5200); this.p = beast();
            const id = tail(unit.hrid); this.air = AIRBORNE[id] || null; this.about = FACE_ABOUT.has(id); this.fur = [1, 1, 1];
            if (id)
                Sprites.get('monsters', id, 320).then((art) => {
                    const now = performance.now(), late = !art || now - this.born > LATE;
                    this.born = late ? -1e9 : now + (this.wait || 0);
                    if (!art) return;
                    this.wear(art);
                    if (!late && !this.air) this.after((this.wait || 0) + 230, () => { if (this.moves()) FX.dust(this, 0.7); });
                }).catch(() => { this.born = -1e9; });
        }
        wear(art) {
            this.art = art;
            let k = KNOWN.get(art);
            const W = WINGS[tail(this.unit.hrid)];
            if (!k)
                KNOWN.set(art, (k = { s: shapeOf(art), fur: palette(art).main.match(/\d+/g).map((v) => v / 255), cut: W ? unwing(art, W) : null }));
            const s = k.s;
            this.cut = k.cut;
            this.beat = Math.random();
            this.shape = this.about ? Object.assign({}, s, {
                mid: (y) => 100 - s.mid(y), rim: s.rim.map((P) => P.map(([x, y]) => [100 - x, y])),
                at: (fx, fy) => { const q = s.at(-fx, fy); return [100 - q[0], q[1]]; }
            }) : s;
            this.bust = !this.air && this.shape.bottom > 97 && this.shape.half(98) > 20; // cut off at the chest: grows out of the ground, so it glides along on it and never leaves it
            this.fur = k.fur; if (this.fresh) this.fresh();
        }
        get live() { return !!(this.seat && this.art); }
        get due() { return !!this.art || performance.now() - this.born < LATE; }
        get airborne() { return !!this.air; }
        /** How high it may hop on the spot before it touches the bars above it: 1 as high as it likes */
        get headroom() { const s = this.shape, f = s.bottom; return clamp((f + (s.top - f) * (this.zoom || 1) - ((this.unit.brim || -99) * 100) / this.seat.w - 2) / 17); }
        moves() { return cfg.enemies; }
        grip() { this.gripAt = performance.now(); }
        strike(name, far) {
            const mv = MOVES[name] || MOVES.slash, kind = (cfg.casts && mv.b) || { melee: 'lunge', shoot: 'cast', cast: 'cast' }[mv.t] || 'hop', how = BEAST_MOVES[kind] || BEAST_MOVES.lunge, ms = clamp(this.unit.interval ? this.unit.interval * 0.92 : mv.ms, 260, Math.max(600, mv.ms));
            const at = how.k[/^(cast|summon|roar|hop)$/.test(kind) ? 1 : 2][0], hit = clamp(at * ms, 110, 300), late = far ? clamp(50 + far * 0.24, 70, Math.min(190, (this.unit.interval || 2000) * 0.12)) : 0, all = ms + late; // running over takes a moment longer
            this.body.play(how.k.map(([t, d]) => [(t <= at ? (t / at) * (hit + late) : hit + late + ((t - at) / (1 - at)) * (all - hit - late)) / all, d]), all, this.t); this.hop = how.hop || 0; this.letGo = this.t + hit + late; return hit + late;
        }
        hurt(kind, e) {
            if (!this.moves()) { if (kind !== 'dodge') this.stung(kind, e); return; }
            const k = kind === 'crit' ? 1.75 : kind === 'tick' ? 0.35 : 1;
            if (kind === 'dodge') { this.evade(); return; }
            this.knock.v += 150 * k; this.tip.v += 130 * k; this.wob.v += 230 * k; this.press.v += 1.7 * k;
            this.stung(kind, e);
        }
        /** The pose in which a move lands */
        contact(name) { const mv = MOVES[name] || MOVES.slash, kind = (cfg.casts && mv.b) || 'lunge', how = BEAST_MOVES[kind] || BEAST_MOVES.lunge; return how.k[/^(cast|summon|roar|hop)$/.test(kind) ? 1 : 2][1]; }
        /** How far it reaches toward the party when that blow lands, from the middle of its base: whatever sticks out furthest, leaning and all */
        reach(name) {
            const p = this.contact(name), s = this.shape, foot = s.bottom, high = Math.max(20, foot - s.top), ox = this.air ? 50 : s.mid(foot),
                from = this.air ? 0.5 : 0;
            let far = 0;
            for (let q = 0.3; q < 0.86; q += 0.08) {
                const y = foot - q * high, hh = q - from;
                far = Math.max(far, (s.half(y) - s.mid(y) + ox) * p.sx - p.x - Math.tan((p.r * 0.9 + p.b * 0.5 * hh) * RAD) * hh * high * p.sy);
            }
            return far * (this.zoom || 1);
        }
        /** It goes down: whatever it was doing ends there. It comes to rest a little further on, out of the air if it was in it, and breaks up where it lies */
        downed() {
            this.body.track = null; this.jobs = []; if (!this.trip) return;
            const out = 150, [x, y] = this.go, was = this.tripAt(this.t - 8), v = [x - was[0], y - was[1]].map((d) => (d / 8) * (out / 3)), k = Math.min(1, (24 * this.u) / (Math.hypot(v[0], v[1]) || 1)); // at the speed it had
            this.trip = Object.assign({}, this.trip, { from: [x, y], to: [x + v[0] * k, y + v[1] * k], way: () => null, t0: this.t, out, free: 0, hold: 1700, high: this.lift });
        }
        /** Whoever has gone down away from home does not come back: once nothing is left of them they are simply no longer out there */
        travel(dt) {
            const k = this.trip; if (!k || k.high === undefined || this.unit.hp > 0 || this.t - k.t0 < k.hold) { super.travel(dt); return; }
            this.trip = null; this.go = [0, 0]; this.lift = this.speed = 0;
        }
        landed() { this.press.v += 1.8; if (FX.dust && !this.air) FX.dust(this, 0.7); }
        update(now, dt0) {
            if (!this.seat || !this.art) return;
            const u = this.unit, alive = u.hp > 0, dt = this.clock(now, dt0), t = this.t, held = u.stunned, sick = cfg.status && alive ? u.status : {}, moving = this.moves(), slow = sick.chilled ? 0.45 : held ? 0.3 : 1;
            // draws itself back in the last moments before its blow
            const left = u.prepAt + u.interval - now, ready = moving && u.interval > 250 && readies(u) ? 1 - ramp(left, 60, Math.min(520, u.interval * 0.5)) : 0;
            if (
                moving && cfg.idle && alive && !held && !this.solid && !this.body.track && left > 1100
                && t > (this.next || (this.next = t + this.rest))
            ) {
                const high = Math.random() < 0.5 && !this.bust ? this.headroom : 0;
                this.body.play(
                    high > 0.2 ? BEAST_MOVES.hop.k.map(([q, d]) => [q, beast({
                        y: d.y * high, sx: 1 + (d.sx - 1) * high, sy: 1 + (d.sy - 1) * high
                    })])
                        : [[0.25, beast({ r: 6, b: 4 })], [0.5, beast({ r: -6, b: -4 })], [0.75, beast({ r: 3, b: 2 })], [1, beast()]],
                    620, t
                );
                this.next = t + rnd(3200, 8200);
            }
            const p = Object.assign({}, this.body.step(t, dt, beast({ x: 5 * ready, r: 7 * ready, sx: 1 + 0.045 * ready, sy: 1 - 0.07 * ready, b: 5 * ready })));
            this.knock.step(dt, 0, 17, 0.62); this.tip.step(dt, 0, 16, 0.5); this.press.step(dt, 0, 24, 0.42); this.travel(dt);
            this.fall = clamp(this.fall + (alive ? -dt / 0.3 : dt / 0.62));
            p.x += this.knock.x;
            p.r += this.tip.x;
            const ev = this.ev = moving && alive ? this.ducked : 0;
            if (ev) {
                p.x += 19 * ev;
                p.r += 17 * ev;
                p.b += 6 * ev;
                p.sy *= 1 - 0.07 * ev;
                p.sx *= 1 - 0.03 * ev;
                if (!this.bust) p.y -= 5 * Math.sin(Math.PI * clamp((t - this.dodged) / 440));
            }
            const q = clamp(this.press.x, -0.24, 0.24);
            p.sy *= 1 - q;
            p.sx *= 1 + q * 0.8;
            if (dt) { const wx = p.x + this.go[0] / (this.seat.w / 100), vx = this.lastX === null ? 0 : clamp((wx - this.lastX) / dt, -500, 500); this.lastX = wx; this.wob.step(dt, clamp(-vx * 0.03, -9, 9), 15, 0.34); }
            const b = cfg.idle && !this.solid && alive ? Math.sin(t * 0.0026 * slow + this.phase) : 0;
            p.sy *= 1 + b * 0.016; p.sx *= 1 - b * 0.01;
            if (this.air) {
                const [close, beat, bob] = this.air;
                p.y += -3 + (cfg.idle ? Math.sin(t * 0.0021 * slow + this.phase) * bob : 0);
                p.r += cfg.idle ? Math.sin(t * 0.0013 * slow + this.phase) * 2.4 : 0;
                this.wings = cfg.idle && alive ? close * (0.5 + 0.5 * Math.sin(t * 0.001 * TAU * beat * (held ? 0.25 : slow))) : 0;
            } else if (cfg.idle && !this.solid && alive) {
                p.r += Math.sin(t * 0.0011 * slow + this.phase) * 1.3; p.b += Math.sin(t * 0.0011 * slow + this.phase - 0.7) * 1.4;
            }
            if (this.cut && cfg.idle && alive && moving) this.beat += dt * this.cut.hz * (held ? 0.25 : slow) * (this.trip ? 1.3 : 1);
            // each status shows in how the creature holds itself, too
            if (held) { p.r += Math.sin(now * 0.0052) * 6; p.b += Math.sin(now * 0.0052 - 0.8) * 8; p.sy *= 0.965; }
            if (sick.blinded && !held) { p.r += Math.sin(now * 0.0019) * 6; p.x += Math.sin(now * 0.0019 + 0.6) * 3; }
            if (sick.burning) { p.x += Math.sin(now * 0.036) * 0.7; p.b += Math.sin(now * 0.021) * 1.6; }
            if (sick.weakened) { p.sy *= 0.96; p.b -= 4; }
            if (sick.chilled) p.x += Math.sin(now * 0.06) * 0.4;
            const coil = u.status.rooted && alive ? Status.level(u, 'rooted', now) : 0;
            if (coil) { const g = Math.max(0, 1 - (now - this.gripAt) / 260); p.sx *= 1 - coil * (0.045 + 0.07 * g); p.sy *= 1 + coil * 0.05 * g; p.b += coil * Math.sin(now * 0.017) * 2.4; }
            if (this.bust && this.trip && cfg.fx && dt && Math.abs(this.speed) > 3 * this.u && now > (this.scuff || 0)) { this.scuff = now + 40; FX.dust(this, 0.7, Math.sign(this.speed)); }
            if (this.bust) { p.y = Math.max(0, p.y); if (p.sy < 1) p.sy = lerp(1, p.sy, 0.8); }
            if (!moving) { Object.assign(p, beast()); this.knock.x = this.tip.x = this.wob.x = 0; this.wings = 0; }
            // arriving: pops up with a bounce
            const age = (now - this.born) / 420, pop = age < 1 && moving && !this.solid ? 1 + Math.pow(1 - clamp(age), 2) * -1 + Math.sin(clamp(age) * Math.PI) * 0.14 : 1; p.sx *= lerp(1, pop, 0.8); p.sy *= pop; this.grown = Math.min(1, pop);
            this.ailing(now, dt0, alive);
            this.p = p; const r = this.seat, k = r.w / 100, zoom = this.zoom || 1, foot = this.shape.bottom; this.k = k * zoom;
            const ox = this.shape.mid(foot); this.m = [k * zoom, 0, 0, k * zoom, r.x + ox * k * (1 - zoom) + this.go[0] + p.x * k, r.y + foot * k * (1 - zoom) + this.go[1] + p.y * k - (this.lift || 0) * k];
        }
        /** bend: moves a point of the picture before the body does */
        mesh(dpr, bend) {
            const V = HIDE_V, p = this.p, s = this.shape, foot = s.bottom, high = Math.max(20, foot - s.top), ox = this.air ? 50 : s.mid(foot), m = this.m.map((v) => v * dpr), d = smooth(this.fall), from = this.air ? 0.5 : 0; let n = 0;
            if (bend) {
                for (let r = 0; r < NY; r++)
                    for (let i = 0; i < NX; i++) {
                        const x = (i / (NX - 1)) * 100, y = (r / (NY - 1)) * 100, [bx, by] = bend(x, y), q = this.flex(bx, by);
                        V[n] = q[0] * m[0] + q[1] * m[2] + m[4];
                        V[n + 1] = q[0] * m[1] + q[1] * m[3] + m[5];
                        V[n + 2] = this.about ? 1 - x / 100 : x / 100;
                        V[n + 3] = y / 100;
                        V[n + 4] = 1;
                        n += 5;
                    }
                return NX * NY;
            }
            for (let r = 0; r < NY; r++) {
                const y = (r / (NY - 1)) * 100, h = (foot - y) / high - from, hh = Math.max(-0.75, h),
                    a = (p.r * (0.45 + 0.75 * hh) + p.b * hh * hh * Math.sign(hh)) * RAD,
                    lean = Math.tan((p.r * 0.9 + p.b * 0.5 * hh) * RAD) * hh * high * p.sy + this.wob.x * (hh * hh - 0.12 * hh) * 0.9,
                    c = Math.cos(a * 0.6), sn = Math.sin(a * 0.6), wide = p.sx * (1 + d * 0.12 * hh);
                for (let i = 0; i < NX; i++) {
                    const x = (i / (NX - 1)) * 100, w = x - ox, flap = this.wings ? 1 - this.wings * ramp(Math.abs(w), 6, 50) : 1, v = w * wide * flap, X = ox + lean + v * c, Y = foot - (hh + from) * high * p.sy + v * sn + d * 4 * hh;
                    V[n] = X * m[0] + Y * m[2] + m[4]; V[n + 1] = X * m[1] + Y * m[3] + m[5]; V[n + 2] = this.about ? 1 - x / 100 : x / 100; V[n + 3] = y / 100; V[n + 4] = 1; n += 5;
                }
            }
            return NX * NY;
        }
        /** Where a point of the picture has got to on the stage, with every lean and wobble */
        skin(x, y) { const q = this.flex(x, y); return this.point(q[0], q[1]); }
        /** Its outline on the stage, worked out once a picture */
        outline() { return this.hull || (this.hull = this.shape.rim.map((P) => P.map(([x, y]) => this.skin(x, y)))); }
        flex(x, y) {
            const p = this.p, s = this.shape, foot = s.bottom, high = Math.max(20, foot - s.top), ox = this.air ? 50 : s.mid(foot),
                from = this.air ? 0.5 : 0, hh = Math.max(-0.75, (foot - y) / high - from),
                a = (p.r * (0.45 + 0.75 * hh) + p.b * hh * hh * Math.sign(hh)) * RAD,
                lean = Math.tan((p.r * 0.9 + p.b * 0.5 * hh) * RAD) * hh * high * p.sy + this.wob.x * (hh * hh - 0.12 * hh) * 0.9;
            const w = x - ox, v = w * p.sx * (this.wings ? 1 - this.wings * ramp(Math.abs(w), 6, 50) : 1); return [ox + lean + v * Math.cos(a * 0.6), foot - (hh + from) * high * p.sy + v * Math.sin(a * 0.6)];
        }
        /** The lines its eyes are on: [x0, y0, x1, y1, how tall] */
        get eyes() { const s = this.shape, own = EYES[tail(this.unit.hrid)], L = own || [[s.mid(s.headY) - s.headHalf, s.headY, s.mid(s.headY) + s.headHalf, s.headY, 9]]; return this.about && own ? L.map((e) => [100 - e[2], e[3], 100 - e[0], e[1], e[4]]) : L; }
        ink(now, dpr) {
            if (!this.live) return;
            const tint = this.shade(now, this.ail[3] > 0.01 ? this.ail : null);
            if (this.fall >= 1) return;
            const o = { tint, melt: this.fall > 0 ? 0.02 + this.fall * 0.98 : 0, grain: 7, rim: this.fur.map((v) => 0.45 + v * 0.55), show: 1 }, K = this.cut, w = K ? Math.sin(this.beat * TAU) : 0;
            const wings = () => {
                for (let i = K.bits.length - 1; i >= 0; i--) {
                    const f = K.bits[i], c = Math.cos(f.swing * w), s = Math.sin(f.swing * w), al = 1 - f.along * (0.5 - 0.5 * w),
                        ac = 1 - f.across * (0.5 - 0.5 * w);
                    Ink.mesh(f.img, HIDE_V, this.mesh(dpr, (x, y) => {
                        const dx = x - f.at[0], dy = y - f.at[1], a = (dx * f.ux + dy * f.uy) * al, b = (dy * f.ux - dx * f.uy) * ac,
                            X = a * f.ux - b * f.uy, Y = a * f.uy + b * f.ux;
                        return [f.at[0] + X * c - Y * s, f.at[1] + X * s + Y * c];
                    }), HIDE_TRIS, o);
                }
            };
            if (K && !K.over) wings(); Ink.mesh(K ? K.body : this.art, HIDE_V, this.mesh(dpr), HIDE_TRIS, o); if (K && K.over) wings();
        }
        centre() { const s = this.shape, q = s.at(0, 0.5), p = this.p, h = 0.5; return this.point(q[0] + Math.tan(p.r * 0.9 * RAD) * h * 50 - 26 * this.ev, s.bottom - (s.bottom - q[1]) * p.sy); }
        origin() { const s = this.shape, y = lerp(s.top, s.bottom, 0.45), f = this.point(s.mid(s.bottom), s.bottom); return Object.assign(this.point(s.mid(y) - s.half(y) * 0.8, y), { fx: f.x, fy: f.y }); }
        handAt() { return this.origin(); }
    }
    // ───────────────────────── battle state ─────────────────────────
    const battle = { id: null, wave: 0, players: [], monsters: [] };
    /** Is there anybody left to hit? us: it is the party that asks. key: 'hp' for what has been seen so far, 'real' for what the server has said, which is ahead of it until a blow has landed */
    const anyLeft = (us, key = 'hp') => (us ? battle.monsters : battle.players).some((u) => u[key] > 0);
    /** Is somebody getting ready for their next move? Not while there is nobody left to hit, though the server may go on with it */
    const readies = (u) => u.interval > 0 && u.hp > 0 && !u.stunned && anyLeft(u.isPlayer);
    /** Will what they are getting ready find nobody? So it is once the last one is seen to be down, and already before that for what the server has begun or wasted since */
    const idles = (u) => !anyLeft(u.isPlayer) || (u.spent === u.prepAt && !anyLeft(u.isPlayer, 'real'));

    function makeUnit(raw, isPlayer) {
        const ch = raw.character || {};
        const stats = (raw.combatDetails && raw.combatDetails.combatStats) || {};
        const u = {
            isPlayer, name: ch.name || raw.name || '', hrid: raw.hrid || '', charId: ch.id,
            avatar: tail(ch.avatarHrid), outfit: tail(ch.avatarOutfitHrid),
            // hp is what is shown, real what the server last said: a blow counts when it is seen to land
            left: !!raw.leftCombat, hp: (!raw.leftCombat && raw.currentHitpoints) || 0, real: (!raw.leftCombat && raw.currentHitpoints) || 0,
                maxHp: raw.maxHitpoints || 1, mp: raw.currentManapoints || 0, maxMp: raw.maxManapoints || 1, tier: raw.difficultyTier || 0,
                enraged: !!raw.isEnraged, buffs: {},
            atk: raw.attackAttemptCounter, dmg: raw.damageSplatCounter,
            next: tail(raw.preparingAbilityHrid), auto: !!raw.isPreparingAutoAttack,
            interval: (raw.attackOrCastInterval || 0) / 1e6, prepAt: performance.now(), stunned: !!raw.isStunned, status: {},
            stats, style: tail((stats.combatStyleHrids || [])[0]) || 'smash', element: tail(stats.damageType), gearStatus: 'unseen',
        };
        if (!COLORS[u.element]) u.element = u.element === 'physical' || !u.element ? null : 'veil';
        u.shield = u.style === 'smash' && /defense/.test(stats.primaryTraining || '') && isPlayer;
        u.actor = isPlayer ? new Puppet(u) : new Beast(u);
        Status.read(u, raw, 0);
        return u;
    }

    function onNewBattle(msg) {
        const old = new Map(battle.players.map((u) => [u.name, u]));
        battle.monsters.forEach(Stage.release);
        battle.id = msg.battleId; battle.wave++; battle.no = msg.wave || 0;
        battle.players = (msg.players || []).map((raw) => {
            const u = makeUnit(raw, true);
            const before = old.get(u.name);
            if (before) { // same person, next wave: keep the canvas so nothing flickers
                old.delete(u.name);
                u.actor = before.actor; u.buffs = before.buffs;
                u.actor.unit = u;
            }
            u.actor.refresh();
            return u;
        });
        old.forEach(Stage.release);
        battle.monsters = (msg.monsters || []).map((raw, i) => { const u = makeUnit(raw, false); u.actor.wait = i * 70; return u; }); // they pop up one after the other
        setTimeout(GameData.load, 1200); battle.fresh = cfg.on && !document.hidden ? performance.now() : 0; spoils(msg);
        Stage.sync(); Stage.soon(); // at once, so that the game's own cards never flash up in between, and again once the page has surely caught up
    }

    // ── what is told to whoever listens ──
    const whose = (u) => (!u.isPlayer ? 'foe' : (me.id !== null && u.charId === me.id) || (me.name && u.name === me.name) ? 'me' : 'ally');
    /** Only about somebody who is really drawn just now */
    const tell = (kind, u, detail) => { if (cfg.on && Stage.ready() && u.actor.live) moment(kind, detail); };
    /** The new enemies have come up. Said once for each group, and not at all when somebody only comes back to look at a fight */
    function arrived(now) { if (!battle.fresh || !battle.monsters.some((u) => u.actor.live && now >= u.actor.born)) return; if (now - battle.fresh < 3000) tell('wave', battle.monsters.find((u) => u.actor.live), { boss: battle.monsters.some((u) => GameData.boss(u.hrid)) }); battle.fresh = 0; }
    let bag = null;
    /** What the run has brought in is in the message that starts the next fight. What was not there before is new */
    function spoils(msg) {
        const i = (msg.players || []).findIndex((p) => p.character && (p.character.id === me.id || p.character.name === me.name)), map = i < 0 ? null : msg.players[i].totalLootMap; if (!map) { bag = null; return; }
        const n = {}; for (const r of Object.values(map)) n[tail(r.itemHrid)] = (n[tail(r.itemHrid)] || 0) + (r.count || 0); const was = bag && msg.battleId > bag.id ? bag.n : null; bag = { id: msg.battleId, n };
        if (was && cfg.on && cfg.gains && !document.hidden) Object.keys(n).filter((id) => n[id] > (was[id] || 0) && GameData.rare(id)).forEach((id, k) => HUD.find(battle.players[i], id, 400 + k * 900));
    }

    function onUpdate(msg) {
        if (msg.battleId !== undefined && battle.id !== null && msg.battleId !== battle.id) return;
        const now = performance.now();
        const seenNow = [];
        for (const [map, list] of [[msg.pMap, battle.players], [msg.mMap, battle.monsters]]) {
            for (const [i, d] of Object.entries(map || {})) {
                const u = list[i];
                if (!u || !d) continue;
                if (d.leftCombat !== undefined && d.leftCombat !== null) u.left = !!d.leftCombat; const hp = u.left ? 0 : d.cHP === undefined ? u.real : d.cHP; // whoever has left the fight counts as down, whatever they had
                const e = {
                    u, acted: u.atk !== undefined && d.atkCounter > u.atk, struck: u.dmg !== undefined && d.dmgCounter > u.dmg,
                    hp, delta: u.left ? 0 : hp - u.real, mana: d.cMP === undefined ? 0 : d.cMP - u.mp, seq: ++count, crit: d.critCounter !== undefined && d.critCounter === d.dmgCounter,
                    ability: u.auto ? '' : u.next,
                };
                e.miss = e.struck && e.delta >= 0;
                seenNow.push(e);
                u.real = e.hp; if (d.mHP) u.maxHp = d.mHP; if (d.cMP !== undefined) u.mp = d.cMP; if (d.mMP) u.maxMp = d.mMP; if (d.isEnraged !== undefined) u.enraged = !!d.isEnraged;
                if (d.atkCounter !== undefined) u.atk = d.atkCounter;
                if (d.dmgCounter !== undefined) u.dmg = d.dmgCounter;
                u.dazed = !!d.isStunned; if (!u.dazed || !e.struck) u.stunned = u.dazed; u.marked = !!(d.isStunned || d.isBlinded || d.isSilenced); // what stuns is seen to land first
                Status.read(u, d, e.struck ? 260 : 0); // shows once the blow that caused it has landed
                const next = tail(d.abilityHrid), interval = (d.int || 0) / 1e6;
                if (e.acted || next !== u.next || !!d.isAutoAtk !== u.auto || Math.abs(interval - u.interval) > 1) {
                    u.next = next; u.auto = !!d.isAutoAtk; u.interval = interval; u.prepAt = now;
                }
            }
        }
        if (!cfg.on || !Stage.ready()) { settle(); return; }
        for (const e of seenNow) if (e.u.prepAt === now && !anyLeft(e.u.isPlayer, 'real') && !(e.acted && blows(e, seenNow).length)) e.u.spent = now;
        const claimed = new Set();
        for (const e of seenNow) if (e.acted) act(e, seenNow, claimed);
        for (const e of seenNow) {
            if (claimed.has(e)) continue;
            if (!e.struck) { land(e); continue; }
            alone(e);
        }
        Stage.kick();
    }
    /** Damage over time, thorns: somebody is hurt without an attacker */
    function alone(e) {
        const sore = !e.miss && Object.keys(OVER_TIME).filter((k) => Status.has(e.u, k));
        if (sore) sore.forEach((k) => { e.u.status[k].tick = performance.now(); FX.tick(e.u, k); });
        Status.show(e.held || Status.hold(e.u, 0)); e.u.actor.hurt(e.miss ? 'dodge' : sore && sore.length ? 'tick' : e.crit ? 'crit' : 'hit');
        land(e, sore && sore.length ? sore[0] : null, !!(sore && sore.length));
    }

    let count = 0;
    /** Everybody as the server has them, without waiting for a blow that will not be drawn */
    function settle() { for (const u of battle.players.concat(battle.monsters)) { if (u.hp > 0 && u.real <= 0) u.actor.downed(); u.hp = u.real; u.stunned = !!u.dazed; } }
    /** A change of somebody's hit points is seen to happen. e: what it was done with */
    function land(x, e, tick) {
        const u = x.u, by = x.by ? whose(x.by) : u.isPlayer ? 'foe' : battle.players.length > 1 ? 'ally' : 'me', style = x.by ? x.by.style : '',
            share = clamp(Math.abs(x.delta) / u.maxHp);
        if (x.done) return;
        x.done = true;
        const alive = u.hp > 0; /* by: whoever did it, or whose side they are on */
        if (u.dazed !== undefined) u.stunned = u.dazed;
        if (x.seq > (u.seq || 0) && (x.struck || x.delta || u.left)) { u.seq = x.seq; u.hp = x.hp; } // a later one may have got there first. One that brings nothing new must not get ahead of a blow on its way
        if (x.miss) HUD.pop(u, 'miss', 0); else if (x.delta < 0) HUD.pop(u, tick ? 'tick' : x.crit ? 'crit' : 'hit', -x.delta, e); else if (x.delta > 0) HUD.pop(u, 'heal', x.delta);
        if (x.mana > 0) HUD.pop(u, 'mana', x.mana);
        if (x.miss) tell('miss', u, { who: by, on: whose(u) }); else if (x.struck) tell('hit', u, { who: by, on: whose(u), crit: x.crit, share, style }); else if (x.delta > 0) tell('heal', u, { on: whose(u), share });
        if (alive && u.hp <= 0) { if (u.isPlayer) { if (!u.left) tell('down', u, { on: whose(u) }); } else tell('kill', u, { who: by, boss: GameData.boss(u.hrid) }); }
        if (alive && u.hp <= 0) { u.actor.downed(); if (Stage.placed(u)) FX.slain(u.actor); }
    }

    const ROOM = [[0, 0], [40, -19], [46, 15], [72, -3], [76, -26], [80, 22]]; // where the first, the second… of several stand that strike the same one: further off, and further back or nearer to us
    const BESIDE = [[0, 0], [10, 0], [0, 12], [-6, 14], [8, 16], [20, 4], [-4, 24], [10, 28], [22, 20], [30, 0], [-8, 34], [32, 30]];
    /** A step aside from the best place to strike from, so that nobody who only looks on has their face hidden for as long as it takes. way: how it gets there, dir: which way it faces. Returns that step in units of the one it strikes */
    function giveWay(a, near, prey, way, dir) {
        const s = a.shape, k = a.rig ? a.u : a.k, half = (a.rig ? 24 : Math.max(s.half(lerp(s.top, s.bottom, 0.35)), s.half(lerp(s.top, s.bottom, 0.65)))) * k, tall = ((a.rig ? 92 : s.bottom - s.top) / 2) * k, c = a.centre(), x0 = c.x - a.go[0] + way[0], y0 = c.y - a.go[1] + way[1];
        const faces = (near.unit.isPlayer ? battle.players : battle.monsters).map((v) => v.actor).filter(
            (b) => b !== a && b.seat && b.live && !b.fall && (!b.trip || b === near)
        ).map(
            (b) => {
                const [l, t, r, d] = b.eyes[0], p = b.skin((l + r) / 2, (t + d) / 2);
                return [p.x, p.y, b.rig ? 17 * b.u : Math.max(9, (r - l) / 2) * b.k, prey.includes(b) ? 1.6 : 1];
            }
        ).concat(
            near.guests.filter((g) => g.a !== a && g.a.seat && g.a.trip).map((g) => {
                const [l, t, r, d] = g.a.eyes[0], p = g.a.skin((l + r) / 2, (t + d) / 2);
                return [p.x - g.a.go[0] + g.a.trip.to[0], p.y - g.a.go[1] + g.a.trip.to[1], 14 * near.u, 0.7];
            })
        );
        const lap = (m, h, x, r) => Math.max(0, Math.min(m + h, x + r) - Math.max(m - h, x - r)) / (2 * r),
            cost = ([b, d]) => {
                const x = x0 - b * near.u * dir, y = y0 + d * near.u;
                return faces.reduce(
                    (n, [fx, fy, r, w]) => { const v = lap(x, half, fx, r) * lap(y, tall, fy, r); return n + v * v * w; }, (b * b + d * d) / 4200
                );
            };
        return BESIDE.reduce((p, q) => (cost(q) < cost(p) ? q : p));
    }
    /** The way to a melee target: next to the nearest one hit, a weapon's length from where that one will be after so many ms. Null when it stands there already */
    function approach(a, prey, dir, name) {
        const near = prey.slice().sort((p, q) => Math.abs(p.seat.x - a.seat.x) - Math.abs(q.seat.x - a.seat.x))[0], far = a.rig ? 0 : a.reach(name);
            near.guests = near.guests.filter((g) => g.a !== a && g.a.seat && g.a.trip && g.a.t - g.a.trip.t0 < g.a.trip.hold); const taken = near.guests.map((g) => g.n), n = Math.max(0, ROOM.findIndex((_, i) => !taken.includes(i))), room = ROOM[n]; near.guests.push({ a, n });
        const way = (ms) => {
            const home = a.seat, there = near.seat; if (!home || !there) return null;
            const k = home.w / (a.rig ? BOX : 100),
                wide = (b) => (b.rig ? 21 / BOX : (b.shape.half(lerp(b.shape.top, b.shape.bottom, 0.55)) * (b.zoom || 1)) / 100) * b.seat.w,
                half = wide(near) * (near.rig || !a.rig ? 1 : 0.8), at = near.ahead(ms),
                mine = a.rig ? home.x + (50 + M) * k : home.x + (a.air ? 50 : a.shape.mid(a.shape.bottom)) * k;
            // from its own middle to where the blow lands. A creature comes as close as its foremost part allows, claw, horn or snout
            const ground = (b) => b.seat.y + b.seat.h * (b.rig ? (GROUND + M) / BOX : b.shape.bottom / 100),
                reach = a.rig ? (a.landing ? a.landing[0] - 5 : (a.rig.def || WCLASS[a.rig.wc] || { s: 30 }).s * 0.6 + 26) * k : (far - 7) * k;
            // a step nearer to us than the one it strikes
            return [
                Math.max(0, (at.x - mine) * dir - half - reach - room[0] * near.u * (a.rig ? 0.62 : 1) - step[0] * near.u) * dir,
                (
                    a.rig ? there.y + there.h - home.y - home.h + 7 * a.u : ground(near) - ground(a) + 4 * a.u
                ) + at.dy + room[1] * a.u + step[1] * near.u
            ];
        }; let step = [0, 0]; const first = way(260); if (first) step = giveWay(a, near, prey, first, dir); const w = way(260);
        return Math.abs(w[0]) < 20 && Math.abs(w[1]) < a.seat.h * 0.4 ? null : way;
    }

    /** Helps its own side and strikes nobody, whoever else is struck in the same message */
    const aids = (e) => !!ABILITIES[e.ability] && SUPPORT.has(ABILITIES[e.ability].f);
    /** Those on the other side who have been struck by it, or by somebody who struck at the same time */
    const blows = (e, all) => (aids(e) ? [] : all.filter((x) => x.struck && x.u.isPlayer !== e.u.isPlayer));
    /** Does its work without an enemy. An ability the table does not know may have been a blow */
    const helps = (plan, id) => SUPPORT.has(plan.f) && plan.f !== 'taunt' && (plan.f !== 'buff' || !!ABILITIES[id] || !!(GameData.ability(id) || {}).aid);
    function act(e, all, claimed) {
        const u = e.u, mine = (x) => x.u.isPlayer === u.isPlayer;
        const foes = blows(e, all);
        const healed = all.filter((x) => mine(x) && x.delta > 0 && x.u !== u);
        const plan = recipe(u, e.ability, foes, healed);
        if (!all.some((x) => !mine(x) && x.struck) && !anyLeft(u.isPlayer, 'real') && !helps(plan, e.ability)) return; // it was begun with nobody left to hit, and went to waste: nothing of it is seen
        const actor = u.actor; actor.landing = null; actor.prey = foes.map((x) => x.u.actor);
        const cut = () => !u.isPlayer && u.hp <= 0; // an enemy that has gone down since does not finish what it began. What it did to others still counts
        if ((!u.isPlayer && !cfg.enemies) || !Stage.placed(u)) return;
        const shade = FX.theme(actor, plan.e), force = shade === plan.e ? 0 : FX.force(actor); actor.dye = shade; // a weapon that shines leaves its own colour on what it does
        const wc = u.isPlayer && actor.rig && actor.rig.wc, big = plan.plain && cfg.casts && wc && CRIT[wc] && foes.some((x) => x.crit && !x.miss), name = big ? CRIT[wc] : moveOf(plan, u), mv = MOVES[name], dir = u.isPlayer ? 1 : -1;
        const prey = mv.t === 'melee' && cfg.dash && actor.live ? foes.filter((x) => Stage.placed(x.u) && x.u.actor.seat) : [], way = prey.length ? approach(actor, prey.map((x) => x.u.actor), dir, name) : null;
        const wait = actor.strike(name, way ? Math.hypot(...way(260)) : 0); if (plan.plain) u.turn = (u.turn || 0) + 1; // next time it swings another way
        // it stays until its last blow has landed
        const last = way && actor.rig && actor.more.length ? Math.max(...actor.more) : 0;
        if (way)
            actor.dash(
                way, wait, (actor.rig ? mv.hop || 0 : actor.hop || 0) * actor.u + 6,
                Math.max(clamp((mv.ms - mv.hit) * 0.4, 100, 300), last ? last + 70 : 0), last
            );
        const start = Math.max(0, wait - (actor.rig && way ? ((EARLY[name] || 0) * actor.pace) : 0)), from = actor.origin();
        /** p: where its middle is just then, unless a spot on it has been picked */
        const live = (o) => { let at = null; return Object.defineProperty(o, 'p', { get: () => at || o.a.centre(), set: (v) => { at = v; }, enumerable: true, configurable: true }); };
        const target = (s) => live({ s, a: s.x.u.actor, u: s.x.u, miss: s.x.miss, crit: s.x.crit, after: s.after, eta: s.eta });
        const friend = (x) => live({ a: x.actor, u: x });
        // whoever the blade is in comes first
        const first = prey.length ? prey.map((x) => x.u.actor).sort(
            (p, q) => Math.abs(p.seat.x - actor.seat.x) - Math.abs(q.seat.x - actor.seat.x)
        )[0].seat : from,
            off = (x) => (x.u.actor.seat ? Math.hypot(x.u.actor.seat.x - first.x, x.u.actor.seat.y - first.y) : 1e9);
        const each = /^(meteor|spring|vines|leaves|cloud)$/.test(plan.f), step = cfg.fx ? { meteor: 85, spring: 60, vines: 45, rain: 40, leaves: 40, cloud: 35, arc: 28, slam: plan.arc ? 28 : 0 }[plan.f] || 0 : 0; // each: one after another, and not all at once
        const shots = foes.slice().sort((p, q) => off(p) - off(q)).map((x, i) => ({ x, after: i * step }));
        /** A shot leaves or it does not: that is settled at the moment it would, and what has left goes on without whoever sent it */
        const leaves = (s) => { const k = each ? s : shots[0]; if (k.gone === undefined) k.gone = !cut(); return k.gone; }, coming = (s) => { const { gone } = each ? s : shots[0]; return gone === undefined ? !cut() : gone; };
        // struck in the same message, and not by anybody on the other side: by the thorns of whom it strikes. So its blow lands first
        const own = e.struck && shots.length && !all.some((x) => x.acted && !mine(x) && !aids(x)); let flying = shots.length, latest = 0;
        FX.later(Math.max(0, start - (mv.t === 'melee' ? 110 : 0)), () => { if (!cut()) tell('swing', u, { who: whose(u), ability: e.ability, style: u.style }); }); // a blade is heard on its way, just before it lands
        for (const s of shots) {
            const { x, after } = s; claimed.add(x);
            const trip = (at) => (Stage.placed(x.u) && cfg.fx ? FX.eta(plan.f, at, x.u.actor.centre()) : 0), guess = start + trip(from) + after; x.held = (x.held || []).concat(Status.hold(x.u, guess)); latest = Math.max(latest, guess);
            if (x.miss) FX.later(Math.max(0, guess - 135), () => { if (coming(s)) x.u.actor.evade(); }); // out of the way just before it arrives
            const lands = () => {
                const first = !x.done; if (own && !--flying) FX.later(60, () => alone(e)); // two may have struck in one message: whoever gets there first has done it
                if (first) { x.by = u; Status.show(x.held); land(x, plan.e); } if (x.miss) return;
                if (first) { x.u.actor.hurt(x.crit ? 'crit' : 'hit', shade); x.u.actor.shaken(); }
                if (!x.u.isPlayer && e.ability) Status.landed(x.u, e.ability);
                if (mv.t === 'melee' && (mv.heavy || x.crit) && !cut()) { const ms = 45 + 25 * (mv.heavy || 0); actor.freeze(ms); x.u.actor.freeze(ms); }
            };
            FX.later(start, () => { // how long it takes is known once it leaves the weapon
                s.eta = trip(actor.origin()); FX.later(each ? after : 0, () => { if (leaves(s)) FX.later(s.eta + (each ? 0 : after), lands); else lands(); });
            });
        }
        if (own) { claimed.add(e); e.held = Status.hold(u, latest + 60); }
        const team = u.isPlayer ? battle.players : battle.monsters;
        const support = SUPPORT.has(plan.f);
        if (e.ability) HUD.call(u, e.ability, plan.e, start);
        // help arrives with its light; what a blow gives back comes with the blow
        const gains = all.filter((x) => mine(x) && !x.struck && !claimed.has(x) && (x.delta > 0 || x.mana > 0) && (support || x.u === u));
        gains.forEach((x) => {
            claimed.add(x);
            FX.later(start + (plan.f === 'drain' ? latest - start + FX.eta('sip') : !support ? 90 : plan.toss && x.u !== u ? 240 : 0), () => land(x));
        });
        FX.later(start, () => {
            if (!Stage.placed(u)) return;
            let targets = shots.filter((s) => Stage.placed(s.x.u)).map(target);
            const self = friend(u);
            if (plan.f === 'aura' || plan.all) targets = team.filter((x) => x.hp > 0 && Stage.placed(x)).map(friend);
            else if (support) {
                targets = /^(heal|revive)$/.test(plan.f) ? healed.filter((x) => Stage.placed(x.u)).map((x) => friend(x.u)) : []; // anything else is for whoever does it
                if (!targets.length) targets = [self];
            }
            if (/^(buff|aura)$/.test(plan.f) && e.ability) { const rule = GameData.ability(e.ability), ms = 1000 * ((rule && rule.aid) || (plan.f === 'aura' ? 120 : 20)); for (const t of targets) t.u.buffs[e.ability] = { t0: performance.now(), until: performance.now() + ms, ms }; }
            if (shots.length && !each ? !leaves(shots[0]) : cut()) return;
            const launch = actor.origin(), order = (x) => (x.u && x.a.seat ? (mv.t === 'melee' ? off(x) : Math.abs(x.p.x - launch.x)) : 0);
            if (!support) targets.sort((x, y) => order(x) - order(y));
            /** Where a blow meets a body: level with the weapon, just inside the near side. Others it hits are hit in the middle */
            const touch = (x, n) => {
                const m = x.a.centre(), tip = actor.origin();
                if (n || mv.t !== 'melee' || !x.a.seat || !actor.landing) return m;
                const w = FX.kit.girth(x.a) * m.u, top = FX.kit.spot(x.a, 0, 0.2).y, low = FX.kit.foot(x.a).y - 12 * m.u;
                return { x: clamp(tip.x, m.x - w * 0.6, m.x + w * 0.6), y: clamp(tip.y, top, Math.max(top, low)), u: m.u };
            };
            if (mv.t === 'melee') targets.forEach((x, n) => { x.p = touch(x, n); });
            /** The next blows of a move that has several come when the arm gets there, and only as many as it makes. A creature has no arm to go by: so many ms on */
            const again = (n, ms, fn) => { if (!actor.rig || !actor.landing) { if (!n) FX.later(ms, () => { if (!cut()) fn(); }); } else if (actor.more && actor.more[n] !== undefined) actor.after(actor.more[n], fn); };
            const opts = Object.assign({}, plan, { e: shade, big: (plan.big || 1) * (1 + 0.26 * force), grown: 1 + 0.36 * FX.force(actor), id: e.ability, caster: self, stone: !!(actor.rig && actor.rig.wc === 'sling'), touch, again });
            if (each) targets.forEach((t) => FX.later(t.after, () => { if (leaves(t.s)) FX.play(plan.f, launch, [t], opts, dir); }));
            else FX.play(plan.f, support && !plan.toss ? self.p : launch, targets, opts, dir);
        });
    }


    // ───────────────────────── small parts shared by the displays ─────────────────────────
    const UI = (() => {
        const box = (cls, ...kids) => { const e = document.createElement('div'); if (cls) e.className = cls; e.append(...kids); return e; };
        const words = (id) => String(id || '').split('_').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ').replace(/ Of /g, ' of ').replace(/ The /g, ' the ');
        const near = (a, b, dt, k) => a + (b - a) * (1 - Math.exp(-dt * k));
        const cutAt = (v) => `inset(0 ${((1 - v) * 100).toFixed(2)}% 0 0 round .1875rem)`;
        /** A bar with its figures inside: light on the empty part, dark on the full one and on the part just lost */
        class Meter {
            constructor(cls) {
                const word = () => document.createElement('span');
                this.says = [word(), word(), word()];
                this.lag = box('mwan-lag', this.says[1]);
                this.fill = box('mwan-fill', this.says[2]);
                this.el = box('mwan-meter ' + cls, this.says[0], this.lag, this.fill);
                this.v = this.w = -1;
                this.t = null;
            }
            put(v, w) { if (Math.abs(v - this.v) > 0.0008) { this.v = v; this.fill.style.clipPath = cutAt(v); } if (w !== undefined && Math.abs(w - this.w) > 0.0008) { this.w = w; this.lag.style.clipPath = cutAt(w); } }
            text(t) { if (t !== this.t) { this.t = t; for (const e of this.says) e.textContent = t; } }
            up(on) { this.lag.dataset.up = on ? '1' : ''; }
            /** Done: the full bar runs out to the right, f of the way */
            run(f) { this.lag.style.clipPath = f < 1 ? `inset(0 0 0 ${(f * 100).toFixed(1)}% round .1875rem)` : 'inset(0 0 0 100%)'; }
        }
        let face = '', ruler = null;
        /** How wide a text runs at so many pixels */
        const wide = (text, px, weight = 500) => { face = face || getComputedStyle(document.body).fontFamily || 'Roboto, sans-serif'; ruler = ruler || document.createElement('canvas').getContext('2d'); ruler.font = `${weight} ${px}px ${face}`; return ruler.measureText(text).width; };
        /** The proper size of a text in pixels: .75rem where nothing else is said, and never under 9px */
        const plain = (rem = 0.75) => Math.max(9, rem * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
        /** A name that is too long for its place is set a little smaller, down to three quarters or as far as is said. room: in pixels */
        function fit(e, text, room, weight, px = plain(), least = 0.74) { const w = wide(text, px, weight) + 0.6, size = w > room && room > 0 ? (px * Math.max(least, room / w)).toFixed(2) + 'px' : ''; if (e.style.fontSize !== size) e.style.fontSize = size; }
        /** Whether it would have to be set in letters of less than 8px */
        const tight = (text, room, weight) => { const px = plain(), w = wide(text, px, weight); return w > room && (px * room) / w < 8; };
        /** Figures in two flat tones, split across the middle, with a firm dark edge */
        function figures(c, text, x, y, size, hi, lo, o = {}) {
            face = face || getComputedStyle(document.body).fontFamily || 'Roboto, sans-serif'; const k = o.k === undefined ? 1 : o.k; if (k <= 0.01) return 0;
            c.save(); c.translate(x, y); c.scale(k, k); c.globalAlpha *= o.alpha === undefined ? 1 : o.alpha; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.font = `${o.weight || 800} ${size}px ${face}`;
            const [one, two] = text.split('→'), a = c.measureText(one).width, b = two === undefined ? 0 : c.measureText(two).width, s = size, gap = two === undefined ? 0 : s * 1.24, w = a + b + gap, left = -w / 2, m = left + a + gap / 2;
            let shaft = null; if (gap) { shaft = new Path2D(); [[-0.42, -0.11], [0.02, -0.11], [0.02, -0.36], [0.44, 0], [0.02, 0.36], [0.02, 0.11], [-0.42, 0.11]].forEach(([p, q], i) => (i ? shaft.lineTo(m + p * s, q * s) : shaft.moveTo(m + p * s, q * s))); shaft.closePath(); }
            const put = (stroke, dy) => { const how = stroke ? 'strokeText' : 'fillText'; c[how](one, left + a / 2, dy); if (gap) { c[how](two, left + a + gap + b / 2, dy); c.save(); c.translate(0, dy); c[stroke ? 'stroke' : 'fill'](shaft); c.restore(); } };
            c.lineWidth = o.edge || size * 0.25; c.strokeStyle = o.ink || '#14151f'; put(true, size * 0.07); c.fillStyle = hi; put(false, 0);
            c.beginPath(); c.rect(-w - 4, size * 0.04, w * 2 + 8, size); c.clip(); c.fillStyle = lo; put(false, 0); c.restore(); return w * k;
        }
        const edged = new WeakMap();
        /** A picture with a firm dark edge like that of the figures beside it. It is a little larger all round: by a sixteenth */
        function inked(art) {
            let cv = edged.get(art); if (cv) return cv; const n = art.width, m = art.height, e = n / 16; cv = document.createElement('canvas'); cv.width = Math.ceil(n + e * 2); cv.height = Math.ceil(m + e * 2); const q = cv.getContext('2d');
            for (let i = 0; i < 14; i++) q.drawImage(art, e + Math.cos((i / 14) * TAU) * e * 0.8, e + (Math.sin((i / 14) * TAU) * 0.8 + 0.16) * e);
            q.globalCompositeOperation = 'source-in';
            q.fillStyle = '#14151f';
            q.fillRect(0, 0, cv.width, cv.height);
            q.globalCompositeOperation = 'source-over';
            q.drawImage(art, e, e);
            edged.set(art, cv);
            return cv;
        }
        /** How a word behaves as it comes up: a pop, a rise, and it is gone. age in ms → [scale, rise 0..1, alpha] */
        const pop = (age, all) => [(age < 90 ? 0.45 + 0.85 * smooth(age / 90) : age < 200 ? 1.3 - 0.3 * smooth((age - 90) / 110) : 1) * (0.7 + 0.3 * (1 - ramp(age / all, 0.82, 1))), outCubic(clamp(age / 420)), 1 - ramp(age / all, 0.82, 1)];
        const count = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 2 : 1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(n < 1e5 ? 1 : 0) + 'K' : Math.round(n).toLocaleString('en'));
        return { box, words, near, Meter, figures, inked, wide, plain, fit, tight, pop, count };
    })();

    // ───────────────────────── places to work ─────────────────────────
    /**
     * A backdrop for each skill, painted once: flat shapes in the game's own style, dark and quiet enough that whoever works in front of them
     * stands out. Everything is in hundredths of the height; x runs from the middle, so a wider page simply shows more of the place.
     */
    const PLACES = (() => {
        /** Nothing is cut in two by the panel in the top left corner (it ends at 45, on a phone at 30 and is as wide as the page) or by the tray in the top right one (24) */
        const TITLE = 111, HEAD = -44;
        function brush(c, half, it, small) {
            const dip = small ? 4 : 0, nook = small ? null : [-half + TITLE + 3, HEAD]; // the free wall between the panel and the worker's head
            /** The middle of the nook when something so wide fits, or else null */
            const fits = (w) => (nook && nook[1] - nook[0] >= w ? Math.max((nook[0] + nook[1]) / 2, nook[1] - w * 1.1) : null);
            // what stands at the sides moves in on a narrow page: 1 the left group, -1 the right one, 0 the middle. On a phone the tray takes the right
            // side, so nothing stands there unless there is room for both. most: how far it may come in, where the work would stand before it
            const side = clamp(152 - half, 0, 50);
            let gone = 0;
            const go = (k, stay, most = 50) => {
                const to = small && k < 0 && !stay ? (half < 140 ? 900 : half - 186) : k * Math.min(side, most); c.translate(to - gone, 0); gone = to;
            };
            const P = (d, col, x = 0, y = 0, sx = 1, sy = Math.abs(sx)) => { c.save(); c.translate(x, y); c.scale(sx, sy); c.fillStyle = col; c.fill(new Path2D(d)); c.restore(); };
            const rect = (x, y, w, h, col, r = 0) => { c.fillStyle = col; c.beginPath(); if (r) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fill(); };
            const dot = (x, y, r, col, ry = r) => { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, r, ry, 0, 0, TAU); c.fill(); };
            const poly = (col, ...p) => { c.fillStyle = col; c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); };
            const line = (x0, y0, x1, y1, w, col) => { c.strokeStyle = col; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
            const wall = (y0, y1, col) => rect(-half - 1, y0, half * 2 + 2, y1 - y0, col);
            /** The same picks every time, so a place looks the same whenever it is painted */
            const dice = (seed) => { let s = seed; return () => { s = (s * 16807 + 11) % 2147483647; return s / 2147483647; }; };
            const hills = (y, amp, len, col, at = 0) => {
                c.fillStyle = col;
                c.beginPath();
                c.moveTo(-half - 2, 101);
                for (let x = -half - 2; x <= half + 4; x += 4)
                    c.lineTo(x, y - amp * (0.6 * Math.sin((x + at) / len) + 0.4 * Math.sin((x + at * 2) / (len * 0.43))));
                c.lineTo(half + 4, 101);
                c.closePath();
                c.fill();
            };
            const stars = (n, y1, seed, cols = ['#8f9be0', '#c9d2f7', '#6472bd']) => {
                const d = dice(seed);
                for (let i = 0; i < n; i++) {
                    const x = (d() * 2 - 1) * half, y = d() * y1 + 2, r = 0.25 + d() * 0.5;
                    if (i % 7 === 0) P('M0 -1C.1 -.2 .2 -.1 1 0C.2 .1 .1 .2 0 1C-.1 .2 -.2 .1 -1 0C-.2 -.1 -.1 -.2 0 -1Z', cols[1], x, y, 1.9);
                    else dot(x, y, r, cols[i % 3]);
                }
            };
            const every = (step, at, fn) => { for (let i = Math.floor((-half - at) / step) - 1; i * step + at < half + step; i++) fn(i * step + at, ((i % 997) + 997) % 997); };
            const jar = (x, y, w, h, col, lit) => { rect(x, y - h, w, h, col, w * 0.24); rect(x + w * 0.62, y - h, w * 0.38, h, 'rgba(0,0,0,.18)', w * 0.2); rect(x + w * 0.22, y - h - w * 0.26, w * 0.56, w * 0.3, lit || '#6d5a86', w * 0.06); };
            const plank = (x, y, w, col, under) => { rect(x, y, w, 2.2, col); rect(x, y + 2.2, w, 0.9, under); };
            const floor = (y, col, lip, seams) => { wall(y, 101, col); wall(y, y + 1.5, lip); if (seams) every(26, 7, (x) => poly(seams, [x, y + 1.5], [x + 0.7, y + 1.5], [x * 1.16 + 0.8, 101], [x * 1.16, 101])); };
            return { c, half, it, small, dip, fits, go, P, rect, dot, poly, line, wall, dice, hills, stars, every, jar, plank, floor };
        }
        const barn = (b, x, y, k) => {
            b.c.save(); b.c.translate(x, y); b.c.scale(k, k);
            b.rect(-20, -24, 40, 24, '#74242f'); b.rect(6, -24, 14, 24, '#5e1c27'); b.poly('#4a4c7c', [-24, -23], [-15, -38], [0, -43], [15, -38], [24, -23]); b.poly('#3a3b63', [0, -43], [15, -38], [24, -23], [6, -23]);
            b.rect(-7.5, -16, 15, 16, '#4c1620');
            for (const [p, q] of [[[-7, -15.5], [7, -0.5]], [[7, -15.5], [-7, -0.5]]]) b.line(...p, ...q, 1.3, '#c7a9b4');
            b.c.strokeStyle = '#c7a9b4';
            b.c.lineWidth = 1.3;
            b.c.strokeRect(-7.5, -16, 15, 16);
            b.rect(-3.5, -33, 7, 6, '#fcc778', 0.8);
            b.rect(-0.4, -33, 0.8, 6, '#74242f');
            b.c.restore();
        };
        const roll = (b, x, y, w, h, col, dark) => { b.rect(x, y, w, h, col, h * 0.5); b.rect(x, y + h * 0.55, w, h * 0.45, dark, h * 0.24); b.dot(x + h * 0.5, y + h * 0.5, h * 0.5, dark); b.dot(x + h * 0.5, y + h * 0.5, h * 0.26, '#efe6ff'); };
        const barrel = (b, x, y, k, col = '#7b5233', dark = '#5e3c25') => {
            b.P('M-9 0C-11 -7 -11 -13 -9 -20H9C11 -13 11 -7 9 0Z', col, x, y, k);
            b.P('M3 0C4.4 -7 4.4 -13 3 -20H9C11 -13 11 -7 9 0Z', dark, x, y, k);
            b.rect(x - 10.2 * k, y - 16.6 * k, 20.4 * k, 1.9 * k, '#565d80');
            b.rect(x - 10.2 * k, y - 5.6 * k, 20.4 * k, 1.9 * k, '#565d80');
        };
        const lamps = (half, small) => (small ? [] : half - TITLE > 74 ? [-60, 70] : [70]); // where they hang in the brewery
        const PLACE = {
            milking(b) {
                b.wall(0, 101, '#1a2148');
                b.wall(38, 101, '#20295a');
                b.stars(54, 48, 7);
                {
                    const n = b.fits(30), x = n === null ? (b.small ? -58 : 82) : n, y = b.small ? 45 : 21, k = b.small ? 0.8 : 1;
                    b.dot(x, y, 15 * k, '#20295a');
                    b.dot(x, y, 9.5 * k, '#dde2f8');
                    b.dot(x + 4.4 * k, y - 2.6 * k, 8 * k, '#20295a');
                }
                b.hills(62, 6, 46, '#24346b', 20);
                b.hills(69, 5, 33, '#22505f', 90);
                b.go(-1);
                barn(b, 128, 77, 0.92);
                b.rect(150.5, 40, 12, 37, '#8b93c4');
                b.rect(157.5, 40, 5, 37, '#6d75a8');
                b.dot(156.5, 40, 6, '#a9b1dd', 5);
                b.rect(156.5, 40, 6, 5, '#6d75a8');
                b.go(1);
                b.rect(-148.4, 64, 2.6, 16, '#3a3140');
                b.dot(-150, 60, 9.4, '#1f6159');
                b.dot(-141, 64, 7, '#1a514c');
                b.dot(-154, 65, 6, '#1a514c');
                b.go(0);
                b.every(15, 4, (x) => { b.rect(x, 65, 2.6, 15, '#62493f'); b.rect(x + 1.6, 65, 1, 15, '#4b3632'); }); b.wall(68.5, 70.4, '#6f5448'); b.wall(73.8, 75.7, '#6f5448');
                b.wall(78, 101, '#1f5f55'); b.wall(78, 79.6, '#2b7767'); const d = b.dice(5); for (let i = 0; i < 40; i++) { const x = (d() * 2 - 1) * b.half, y = 82 + d() * 17; b.poly(i % 3 ? '#2b7767' : '#174b45', [x, y], [x + 0.8, y - 2.6], [x + 1.6, y], [x + 2.6, y - 1.9], [x + 3.2, y]); }
            },
            foraging(b) {
                b.wall(0, 101, '#263264'); b.wall(30, 101, '#33407a'); b.wall(50, 101, '#4a5191'); b.go(-1, true); for (const [r, col] of [[27, '#5a5899'], [19, '#8a6f9c'], [12, '#f3ae62']]) b.dot(83, b.small ? 49 : 41, r, col); b.go(0); b.stars(20, 26, 3);
                b.poly('#3c4a8a', [-190, 70], [-150, 36], [-128, 52], [-98, 28], [-60, 70]);
                b.poly('#4c5b9e', [-98, 28], [-60, 70], [-88, 70], [-104, 44]);
                b.poly('#3c4a8a', [70, 70], [112, 34], [138, 54], [160, 40], [200, 70]);
                b.poly('#4c5b9e', [112, 34], [138, 54], [148, 70], [118, 70], [106, 48]);
                b.hills(68, 4, 21, '#2c6a68', 11); b.every(19, 3, (x, i) => { const k = 0.7 + ((i * 37) % 10) / 18; b.poly('#23595b', [x - 6 * k, 74], [x, 74 - 20 * k], [x + 6 * k, 74]); b.poly('#1d4c50', [x, 74 - 20 * k], [x + 6 * k, 74], [x + 1, 74]); });
                b.hills(76, 2, 30, '#2d7a63', 40); b.wall(80, 101, '#2a725d'); const d = b.dice(9);
                for (let i = 0; i < 64; i++) {
                    const x = (d() * 2 - 1) * b.half, y = 79 + d() * 20, col = ['#f39ac0', '#fcc778', '#e3e7fb', '#a9c4ff'][(i >> 1) % 4];
                    if (i % 2) { b.rect(x - 0.2, y - 3, 0.5, 3, '#1f5c4c'); b.dot(x, y - 3.2, 1.15, col); b.dot(x, y - 3.2, 0.42, '#7a4f1e'); } else
                        b.poly(i % 4 ? '#3a9075' : '#1f5c4c', [x, y], [x + 0.7, y - 2.8], [x + 1.5, y], [x + 2.6, y - 2], [x + 3.2, y]);
                }
                for (const [x, k] of [[-150, 1], [146, 1.15]]) { b.go(x < 0 ? 1 : -1); b.dot(x, 82, 13 * k, '#236552', 9 * k); b.dot(x + 11 * k, 84, 9 * k, '#1e5848', 7 * k); for (const [p, q] of [[-6, -3], [1, -6], [6, 0], [-1, 1], [12, -2]]) b.dot(x + p * k, 82 + q * k, 1.3, '#d95c64'); } b.go(0);
            },
            woodcutting(b) {
                b.wall(0, 101, '#143433'); b.poly('#1b423e', [-90, 0], [-40, 0], [-110, 80], [-180, 80]); b.poly('#1b423e', [40, 0], [78, 0], [30, 80], [-26, 80]); b.poly('#1b423e', [150, 0], [176, 0], [150, 80], [110, 80]);
                b.every(17, 6, (x, i) => { const w = 3 + (i * 7) % 3; b.rect(x, 0, w, 80, '#1d4743'); }); b.hills(74, 3, 17, '#1a4f45', 5);
                b.every(46, 26, (x, i) => {
                    if (Math.abs(x + 4) < 40) return;
                    const w = 9 + (i * 5) % 4;
                    b.P(`M0 0H${w}L${w + 1} 74Q${w + 2} 80 ${w + 5} 82H-5Q-1 80 -1 74Z`, '#3a3a3f', x, 0);
                    b.P(`M${w * 0.62} 0H${w}L${w + 1} 74Q${w + 2} 80 ${w + 5} 82H${w * 0.7}Z`, '#2d2e35', x, 0);
                    b.line(x + 2, 22 + (i % 3) * 9, x + 4.5, 22 + (i % 3) * 9, 0.9, '#2d2e35');
                    b.line(x + 1.4, 46 - (i % 3) * 5, x + 3.6, 46 - (i % 3) * 5, 0.9, '#2d2e35');
                });
                b.every(22, 0, (x, i) => { b.dot(x, -2, 17, '#0f2a2b', 11 + (i * 5) % 6); }); b.every(31, 12, (x, i) => { b.dot(x, 83, 12, '#1a5145', 6 + (i % 3) * 2); });
                b.wall(80, 101, '#2c4632'); b.wall(80, 81.5, '#3b5a3b'); const d = b.dice(3); for (let i = 0; i < 44; i++) { const x = (d() * 2 - 1) * b.half, y = 84 + d() * 15; b.P('M-1 0C-.5 -.6 .45 -.6 1 0C.45 .6 -.5 .6 -1 0Z', ['#8a6a2e', '#4d7443', '#a3542f'][i % 3], x, y, 1.7, 1.5); }
                const log = (x, y, r) => {
                    b.dot(x, y, r, '#5e3b24');
                    b.dot(x, y, r * 0.8, '#b98249');
                    b.dot(x, y, r * 0.52, '#a06d3a');
                    b.dot(x, y, r * 0.34, '#b98249');
                    b.dot(x, y, r * 0.13, '#7a4f2d');
                };
                b.go(1);
                for (const [x, y] of [[-150, 82], [-138, 82], [-126, 82], [-144, 72], [-132, 72], [-138, 62]]) log(x, y, 6.2);
                b.go(-1);
                b.P('M-9 0L-7 -11H7L9.6 0Z', '#5e3b24', 134, 88, 1.2);
                b.P('M2 0L3 -11H7L9.6 0Z', '#4a2e1c', 134, 88, 1.2);
                b.dot(134, 75, 8.6, '#c08a4c', 2.6);
                b.dot(134, 75, 5, '#a06d3a', 1.5);
                for (const [x, k] of [[112, 1], [117, 0.7], [-112, 0.9]]) {
                    b.go(x < 0 ? 1 : -1);
                    b.rect(x - k, 88 - 4 * k, 2 * k, 4 * k, '#eadfd0');
                    b.P('M-4 0Q0 -6 4 0Z', '#c93d49', x, 88 - 3.6 * k, k);
                    b.dot(x - k, 88 - 5.4 * k, 0.6 * k, '#fff');
                }
                b.go(0);
            },
            cheesesmithing(b) {
                b.wall(0, 101, '#2c2440'); for (let r = 0; r < 9; r++) b.every(20, (r % 2) * 10 + 3, (x, i) => { if ((i * 7 + r * 5) % 4) b.rect(x, r * 9.4 - 2, 18.6, 8.2, (i + r) % 3 ? '#322948' : '#372e50', 0.9); });
                b.go(1);
                b.P('M-34 0V-14Q-32 -33 0 -34Q32 -33 34 -14V0Z', '#4b4066', -118, 81);
                b.P('M8 -33.7Q32 -31 34 -14V0H21V-13Q19 -28 8 -33.7Z', '#3d3456', -118, 81);
                for (const [x, y, w] of [[-26, -9, 8], [-24, -19, 7], [-13, -27.6, 9], [4, -28.6, 9], [17, -20, 7], [21, -9, 8]])
                    b.rect(-118 + x, 81 + y, w, 3.6, '#5b4f7a', 0.8);
                b.P('M-17 0V-9Q-16 -23 0 -23.6Q16 -23 17 -9V0Z', '#1a1226', -118, 81);
                b.dot(-118, 77, 15, '#7a2c1c', 4.4);
                b.dot(-118, 78, 11, '#b3472a', 3);
                b.go(-1);
                b.c.translate(0, b.dip);
                b.plank(74, 43, 78, '#7b5233', '#4f3323');
                for (const [x, r] of [[86, 7.4], [104, 5.6], [120, 8]]) {
                    b.dot(x, 43 - r, r, '#eab25c');
                    b.dot(x + r * 0.2, 43 - r, r * 0.8, '#d9984a');
                    b.dot(x - r * 0.2, 43 - r * 1.1, r * 0.16, '#b9762f');
                    b.dot(x + r * 0.35, 43 - r * 0.7, r * 0.13, '#b9762f');
                }
                b.P('M0 0L15 0L15 -6L2 -9Z', '#f2c06c', 132, 43);
                b.P('M0 0L15 0L15 -4.4L.8 -4.4Z', '#fdf2df', 132, 43);
                b.rect(74, 53, 54, 2, '#5b4f7a');
                for (const [x, kind] of [[80, 0], [93, 1], [107, 0], [120, 2]]) {
                    b.rect(x - 0.7, 54, 1.4, 15, '#6a5a52');
                    if (kind === 0) {
                        b.rect(x - 4.5, 66, 9, 5.4, '#6f7799', 0.8); b.rect(x + 1, 66, 3.5, 5.4, '#565d80', 0.8);
                    } else if (kind === 1) {
                        b.line(x - 1.6, 56, x - 2.4, 73, 1.3, '#6f7799'); b.line(x + 1.6, 56, x + 2.4, 73, 1.3, '#565d80');
                    } else
                        b.P('M-4 0Q0 8 4 0Z', '#6f7799', x, 65);
                }
                b.c.translate(0, -b.dip); b.go(0); b.floor(81, '#3b3050', '#4d4066', '#322846'); b.go(1); b.rect(-156, 79, 76, 5, '#5b4f7a'); b.rect(-156, 82, 76, 2, '#463c60'); b.go(-1); barrel(b, 148, 91, 1.05); b.go(0);
            },
            crafting(b) {
                b.wall(0, 101, '#372b36'); b.every(15, 5, (x, i) => { b.rect(x, 0, 14.4, 82, i % 3 ? '#3d303b' : '#413440'); b.dot(x + 5 + (i % 4) * 1.4, 18 + (i * 29) % 50, 1.1, '#332732', 1.8); });
                {
                    const n = b.fits(45), z = 0.86;
                    if (n !== null) {
                        b.c.save();
                        b.c.translate(n + 126 * z, 2);
                        b.c.scale(z, z);
                        b.rect(-150, 14, 48, 38, '#8a5f3f', 1.5);
                        b.rect(-146.5, 17.5, 41, 31, '#26356e');
                        b.dot(-116, 26, 4.6, '#dde2f8');
                        b.P('M-146.5 48.5V40Q-138 34 -130 41Q-120 34 -105.5 42V48.5Z', '#2e4f6a');
                        b.rect(-127, 17.5, 2.2, 31, '#8a5f3f');
                        b.rect(-146.5, 32, 41, 2, '#8a5f3f');
                        b.rect(-153, 51, 54, 3.4, '#a4744d');
                        b.rect(-153, 53, 54, 1.4, '#6e4930');
                        b.c.restore();
                    }
                }
                b.go(-1); b.c.save(); b.c.translate(8, 17.5 + b.dip); b.c.scale(0.9, 0.9); b.rect(76, 12, 84, 44, '#54424c', 1.5); b.rect(78, 14, 80, 40, '#5e4a55', 1); const m = '#a3abcf', n = '#7f89b4', w = '#b98249', v = '#8f6236';
                b.P('M0 0L30 6V10L0 12Z', m, 84, 19); b.P('M0 6L30 8V10L0 12Z', n, 84, 19); b.P('M29 3.4Q31 1 35 1.4Q40 2 39.6 7Q39 12.6 34 12.6Q30.6 12.4 29 10.6ZM33.4 5V9H36V5Z', w, 84, 19); // a saw
                b.P('M0 0H3.4V21.6H20V25H0Z', m, 132, 19); b.rect(133, 40.6, 18, 1, n); b.rect(132, 41, 20, 3, w, 0.6); // a square
                b.rect(86, 40, 15, 2.6, w, 1.3); b.P('M0 -2.6H3L8.6 0L3 2.6H0Z', m, 101, 41.3); b.rect(86, 46, 13, 2.6, v, 1.3); b.rect(99, 46.4, 9, 1.8, n, 0.5); // awl and screwdriver
                b.rect(120.6, 37, 2.6, 14, w, 1.2); b.rect(116.4, 34, 11, 6.4, m, 1); b.rect(123, 34, 4.4, 6.4, n, 1); // mallet
                b.c.restore();
                b.go(1); b.plank(-134, 64, 40, '#8a5f3f', '#5c3e2a'); for (const [x, y] of [[-128, 60.4], [-120.6, 60.4], [-113.2, 60.4], [-105.8, 60.4], [-124.3, 54.6], [-116.9, 54.6]]) { b.dot(x, y, 3.5, '#6e4930'); b.dot(x, y, 2.5, '#c08a4c'); b.dot(x, y, 1.1, '#a06d3a'); } b.go(0);
                b.floor(81, '#5b4030', '#73523c', '#4e3628');
                const d = b.dice(12);
                for (let i = 0; i < 26; i++) b.P('M-1 .2Q0 -1 1 .2Q0 -.3 -1 .2Z', '#d5a468', (d() * 2 - 1) * b.half, 86 + d() * 12, 1.7);
                b.go(1);
                b.poly('#8a5f3f', [-158, 84], [-153, 50], [-150, 50], [-153.6, 84]);
                b.poly('#a4744d', [-151, 84], [-146, 56], [-142.4, 56], [-146, 84]);
                b.go(-1);
                barrel(b, 144, 90, 0.95);
                b.go(0);
            },
            tailoring(b) {
                b.wall(0, 101, '#3a2f5c'); b.every(16, 3, (x) => b.rect(x, 0, 8, 60, '#403464')); b.wall(58, 82, '#2f264d'); b.wall(57, 59, '#54467f'); b.every(24, 9, (x) => b.rect(x, 63, 18, 14, '#372d58', 1));
                b.go(1);
                {
                    const cols = [['#d9668c', '#b54a70'], ['#4aa3e6', '#2f7fc0'], ['#fcc778', '#d99f4c'], ['#5fe0bd', '#3ab394']];
                    b.rect(-158, 50, 62, 32, '#5a4272', 1.5);
                    b.rect(-155, 53, 56, 26, '#2b2148');
                    for (let r = 0; r < 2; r++)
                        for (let i = 0; i < 2; i++) { const [a, z] = cols[r * 2 + i]; roll(b, -153 + i * 27, 56 + r * 13.4, 25, 8.4, a, z); }
                    b.rect(-155, 65.2, 56, 1.8, '#5a4272');
                    b.rect(-157, 82, 5, 3, '#4a3866');
                    b.rect(-102, 82, 5, 3, '#4a3866');
                }
                b.go(-1);
                b.plank(74, 42, 34, '#6b5185', '#4a3866');
                for (const [x, a, z] of [
                    [77, '#ff8fb3', '#d9668c'], [85, '#fcc778', '#d99f4c'], [93, '#77baec', '#4a8fd0'], [101, '#82dcca', '#4fb59f']
                ]) {
                    b.rect(x, 33, 6, 8.4, a, 0.6);
                    b.rect(x + 3.6, 33, 2.4, 8.4, z, 0.6);
                    b.rect(x - 0.6, 32, 7.2, 1.6, '#c9a47e', 0.5);
                    b.rect(x - 0.6, 40.6, 7.2, 1.5, '#c9a47e', 0.5);
                }
                b.go(0); b.floor(82, '#4d3f74', '#63528f', '#443768'); b.dot(6, 92, 74, '#5b4a86', 7.4); b.dot(6, 92, 66, '#66549a', 6);
                b.go(-1);
                b.c.save();
                b.c.translate(133, 88);
                b.c.scale(b.small ? 0.8 : 0.86, b.small ? 0.8 : 0.86);
                b.c.translate(-133, -88);
                b.rect(131.8, 52, 2.6, 34, '#6e5140');
                b.P('M-9 0H9L11 3H-11Z', '#6e5140', 133, 86);
                b.P(
                    'M-9 -30C-13 -26 -11 -17 -8 -12C-10 -6 -11 -2 -10 2H10C11 -2 10 -6 8 -12C11 -17 13 -26 9 -30C5 -32 -5 -32 -9 -30Z', '#e6d3bd',
                    133, 52
                );
                b.P(
                    'M3 -31.6C5 -31.6 7.6 -31 9 -30C13 -26 11 -17 8 -12C10 -6 11 -2 10 2H4C5 -6 3 -10 3.4 -14C5 -22 4.6 -28 3 -31.6Z', '#c9b19b', 133,
                    52
                );
                b.rect(130, 17.6, 6, 4.6, '#b48f74', 1);
                b.P('M-7.4 -31C-7 -26 -5.4 -20 -5.4 -4H-2.6C-2.6 -20 -4 -26 -4.4 -31.4Z', '#fcc778', 133, 52); b.P('M4.4 -31.4C4 -26 3 -20 3 -9H5.8C5.8 -20 7 -26 7.4 -31Z', '#e0a550', 133, 52); b.c.restore(); b.go(0);
            },
            cooking(b) {
                b.wall(0, 101, '#1f3c4b'); for (let r = 0; r < 7; r++) b.every(12, (r % 2) * 6, (x, i) => b.rect(x + 0.4, r * 12 - 2, 11.2, 11.2, (i * 5 + r * 3) % 7 === 0 ? '#2b5263' : '#244656', 0.8));
                b.go(1);
                b.plank(-156, 63, 66, '#8a5f3f', '#5c3e2a');
                b.jar(-152, 63, 8, 11, '#e49880');
                b.jar(-141, 63, 7, 9, '#fcc778');
                b.jar(-131, 63, 9, 12, '#8fd0a8');
                b.jar(-119, 63, 7, 8, '#c7b3ea');
                b.jar(-109, 63, 8, 11, '#e3858b');
                b.rect(-156, 78.6, 66, 6.4, '#5c3e2a');
                b.plank(-157, 77, 68, '#8a5f3f', '#6e4930');
                for (const x of [-149, -138.6, -128.2]) { b.dot(x, 72, 5, '#dfe4f7'); b.dot(x, 72, 3.2, '#bcc6ea'); }
                b.P('M0 0H16Q15 -7 8 -7Q1 -7 0 0Z', '#4aa3e6', -116, 77);
                b.rect(-117, 75.8, 18, 1.4, '#2f7fc0', 0.7);
                b.go(0); { const x = b.it; b.P('M-24 0L-13 -14V-40H13V-14L24 0Z', '#4c5377', x, 20); b.P('M8 -40H13V-14L24 0H13L8 -14Z', '#3f4666', x, 20); b.rect(x - 26, 18, 52, 4, '#656d91', 1); b.rect(x - 26, 20.4, 52, 1.6, '#4c5377', 0.8); } b.go(-1);
                b.rect(98, 31, 60, 1.8, '#a3abcf');
                for (const [x, r] of [[106, 6], [122, 7.6], [140, 5.4]]) {
                    b.rect(x - 0.8, 32, 1.6, 11, '#565d80'); b.dot(x, 42 + r, r, '#474e70'); b.dot(x - r * 0.12, 42 + r * 0.92, r * 0.74, '#565d80');
                }
                b.line(153, 32, 153, 49, 1.6, '#b98249');
                b.dot(153, 52, 2.6, '#b98249', 4);
                b.go(0);
                b.wall(81, 101, '#2c3557');
                b.wall(81, 82.4, '#424d7c');
                b.every(20, 0, (x, i) => {
                    b.poly(i % 2 ? '#35406a' : '#2c3557', [x, 82.4], [x + 20, 82.4], [(x + 20) * 1.1, 91], [x * 1.1, 91]);
                    b.poly(i % 2 ? '#2c3557' : '#35406a', [x * 1.1, 91], [(x + 20) * 1.1, 91], [(x + 20) * 1.22, 101], [x * 1.22, 101]);
                });
            },
            brewing(b) {
                b.wall(0, 101, '#3b2935'); b.every(22, 4, (x, i) => b.rect(x, 0, 21, 82, i % 2 ? '#412e3a' : '#3e2b37')); b.wall(0, 5, '#5c3e2f'); b.wall(4, 5.6, '#48301f');
                for (const [x0, top, rows] of [[-158, 48, [64, 80]], [84, 28, [43, 61, 79]]]) {
                    b.go(x0 < 0 ? 1 : -1, false, x0 < 0 ? 50 : 0);
                    b.rect(x0 - 2, top, 2.4, 81 - top, '#5c3e2f');
                    b.rect(x0 + 72, top, 2.4, 81 - top, '#5c3e2f');
                    for (const y of rows) b.plank(x0 - 2, y, 76.4, '#8a5f3f', '#5c3e2a');
                }
                const cup = (x, y, col, dark) => {
                    b.P('M0 -6H8Q8 0 5 0H3Q0 0 0 -6Z', col, x, y);
                    b.P('M5.4 -6H8Q8 0 5 0H4Q5.4 -2 5.4 -6Z', dark, x, y);
                    b.c.strokeStyle = col;
                    b.c.lineWidth = 1;
                    b.c.beginPath();
                    b.c.arc(x + 8.6, y - 3.8, 1.7, -1.5, 1.6);
                    b.c.stroke();
                },
                    pot = (x, y, col, dark) => {
                        b.dot(x, y - 5.4, 7, col, 5.4);
                        b.dot(x + 2.6, y - 5, 4.2, dark, 4.6);
                        b.dot(x, y - 11, 1.5, dark);
                        b.P('M0 0L5.4 -5.4L6.4 -4L2 2Z', col, x + 5.4, y - 5);
                    };
                b.go(1);
                b.jar(-154, 64, 9, 11, '#d9668c');
                b.jar(-142, 64, 9, 11, '#5fe0bd');
                b.jar(-130, 64, 9, 11, '#fcc778');
                b.jar(-118, 64, 9, 11, '#4aa3e6');
                b.jar(-106, 64, 9, 11, '#a272e4');
                pot(-146, 80, '#c96a4c', '#a5503a');
                cup(-131, 80, '#e6eafb', '#b4bde4');
                cup(-118, 80, '#9adfca', '#6fbba4');
                pot(-98, 80, '#4aa3e6', '#2f7fc0');
                b.go(-1, false, 0);
                for (let i = 0; i < 5; i++) cup(88 + i * 14, 43, ['#e6eafb', '#e49880', '#e6eafb', '#c7b3ea', '#e6eafb'][i], '#b4bde4');
                pot(96, 61, '#8fd0a8', '#63a981');
                b.jar(108, 61, 9, 11, '#b98249');
                b.jar(120, 61, 9, 11, '#b98249');
                pot(142, 61, '#e8b45a', '#c08a3c');
                b.jar(88, 79, 9, 11, '#e3858b');
                b.jar(100, 79, 9, 11, '#fcc778');
                b.jar(112, 79, 9, 11, '#5fe0bd');
                b.jar(124, 79, 9, 11, '#a9c4ff');
                b.jar(136, 79, 9, 11, '#e6eafb');
                b.go(0);
                for (const x of lamps(b.half, b.small)) {
                    b.rect(x - 0.4, 5, 0.8, 9, '#8a5f3f');
                    b.dot(x, 20, 15, 'rgba(252,199,120,.08)');
                    b.dot(x, 20, 9.4, 'rgba(252,199,120,.13)');
                    b.P('M-5 0L-3 -7H3L5 0L3 7H-3Z', '#fcc778', x, 20);
                    b.P('M1 -7H3L5 0L3 7H1Z', '#e49a4a', x, 20);
                    b.rect(x - 3.4, 12, 6.8, 1.6, '#5c3e2f');
                    b.rect(x - 3.4, 26.4, 6.8, 1.6, '#5c3e2f');
                }
                b.floor(81, '#5a3c33', '#75503f', '#4d322b');
            },
            alchemy(b) {
                b.wall(0, 101, '#241d42'); for (let r = 0; r < 8; r++) b.every(24, (r % 2) * 12, (x, i) => { if ((i * 5 + r * 3) % 5 > 1) b.rect(x, r * 10.6 - 1, 22.6, 9.4, (i + r) % 3 ? '#292148' : '#2e2651', 1.2); });
                if (b.half - TITLE > 66) {
                    b.P('M-20 0V-30Q-20 -52 0 -58Q20 -52 20 -30V0Z', '#4b4080', -46, 64);
                    b.P('M-16.4 0V-30Q-16.4 -48 0 -53.4Q16.4 -48 16.4 -30V0Z', '#26377c', -46, 64);
                    b.dot(-40, 28, 7.4, '#dde2f8');
                    b.dot(-36.8, 26, 6.2, '#26377c');
                    for (const [x, y] of [[-56, 22], [-52, 40], [-35, 46], [-58, 52]]) b.dot(x, y, 0.7, '#c9d2f7');
                    b.rect(-46.9, 10.6, 1.8, 54, '#4b4080');
                    b.rect(-62.4, 38, 32.8, 1.8, '#4b4080');
                    b.rect(-68, 63, 44, 3, '#5b4f96');
                }
                const vial = (x, y, col, dark, kind) => {
                    if (kind) {
                        b.dot(x + 5, y - 5, 5, col);
                        b.dot(x + 6.6, y - 4.4, 3.2, dark);
                        b.rect(x + 3.4, y - 14, 3.2, 5, '#c9d2f7');
                        b.rect(x + 2.8, y - 15.4, 4.4, 2, '#8a5f3f', 0.5);
                    } else {
                        b.rect(x + 2, y - 12, 6, 12, col, 1.4);
                        b.rect(x + 5.6, y - 12, 2.4, 12, dark, 1);
                        b.rect(x + 2.8, y - 14.6, 4.4, 2.8, '#8a5f3f', 0.5);
                    }
                };
                const ROWS = (x0) => (x0 < 0 ? [63, 80] : b.small ? [47, 63.5, 80] : [43, 61, 79]);
                for (const x0 of [-160, 84]) {
                    b.go(x0 < 0 ? 1 : -1, false, x0 < 0 ? 50 : 0); for (const y of ROWS(x0)) b.plank(x0, y, 74, '#5b4f96', '#3d3470');
                }
                const V = [
                    ['#5fe0bd', '#2fa98a'], ['#e3858b', '#c05a62'], ['#a272e4', '#7f4fc2'], ['#fcc778', '#d99f4c'], ['#4aa3e6', '#2f7fc0'],
                    ['#b7dd4a', '#8cb02c']
                ];
                let n = 0;
                for (const x0 of [-157, 87])
                    for (const y of (b.go(x0 < 0 ? 1 : -1, false, x0 < 0 ? 50 : 0), ROWS(x0)))
                        for (let i = 0; i < 6; i++) {
                            n++;
                            if (n % 5 === 2) {
                                for (let j = 0; j < 3; j++) {
                                    b.rect(x0 + i * 11.6 + j * 3.1, y - 11 + (j % 2), 2.8, 11 - (j % 2), ['#c05a62', '#4aa3e6', '#e8b45a'][j], 0.3);
                                }
                            } else if (n % 7) { const [a, z] = V[(n * 5) % 6]; vial(x0 + i * 11.6, y, a, z, n % 3); }
                        }
                b.go(0); b.floor(81, '#342b5c', '#483c7c', '#2c2450'); b.dot(b.it, 92, 60, '#3d3370', 6.4); b.dot(b.it, 92, 52, '#342b5c', 5.2); b.dot(b.it, 92, 46, '#3d3370', 4.4);
            },
            enhancing(b) {
                b.wall(0, 101, '#151c40'); b.stars(70, 76, 11); const X = b.it, Y = 45; b.dot(X, Y, 46, '#1b2553'); b.dot(X, Y, 42.8, '#192149'); b.dot(X, Y, 33, '#1f2b61'); b.dot(X, Y, 31.6, '#192149');
                b.c.strokeStyle = '#26347a';
                b.c.lineWidth = 0.9;
                for (const o of [0, 0.5]) {
                    b.c.beginPath();
                    for (let i = 0; i < 4; i++) {
                        const a = (i + o) * (TAU / 3) - Math.PI / 2, x = X + Math.cos(a) * 32, y = Y + Math.sin(a) * 32;
                        if (i) b.c.lineTo(x, y);
                        else b.c.moveTo(x, y);
                    }
                    b.c.stroke();
                }
                for (const x of [-196, -86, 112, 222]) {
                    if (!b.small && x + 18 > -b.half && x - 3 < -b.half + TITLE || b.small && x > 0) continue;
                    {
                        b.rect(x, 6, 15, 72, '#273474');
                        b.rect(x + 9.4, 6, 5.6, 72, '#1f2a60');
                        b.rect(x + 2.4, 6, 1.4, 72, '#34459a');
                        b.rect(x - 3, 2, 21, 5, '#34459a', 0.8);
                        b.rect(x - 3, 75, 21, 6, '#34459a', 0.8);
                        b.rect(x - 3, 78.4, 21, 2.6, '#273474');
                    }
                }
                b.go(1);
                const gem = (x, y, k, a, z, d) => {
                    b.P('M0 -9L4.4 -3L0 9L-4.4 -3Z', a, x, y, k); b.P('M0 -9L4.4 -3L0 9Z', z, x, y, k); b.P('M0 -9L-4.4 -3H0Z', d, x, y, k);
                };
                gem(-122, 60, 1.1, '#77baec', '#3f86cf', '#c4e2fb');
                gem(-104, 68, 0.7, '#c3a0f0', '#8657c9', '#e3d2fb');
                gem(-140, 69, 0.65, '#5fe0bd', '#2fa98a', '#c2f5e5');
                b.go(-1);
                gem(140, 40, 1.1, '#c3a0f0', '#8657c9', '#e3d2fb');
                gem(156, 60, 0.65, '#77baec', '#3f86cf', '#c4e2fb');
                b.go(0);
                b.wall(80, 101, '#202b63'); b.wall(80, 81.6, '#34459a'); b.dot(X - 14, 91, 84, '#283679', 8.2); b.dot(X - 14, 91, 75, '#202b63', 6.7); b.dot(X - 14, 91, 69, '#283679', 5.8);
            },
        };
        /** Paint one onto a canvas w × h page pixels in size. it: where the work stands, in the units of the place */
        function paint(cv, skill, w, h, d, it = 34, small = false) {
            cv.width = Math.round(w * d); cv.height = Math.round(h * d); const c = cv.getContext('2d'), k = (h / 100) * d; c.setTransform(k, 0, 0, k, (w / 2) * d, 0); if (PLACE[skill]) PLACE[skill](brush(c, (w / h) * 50, it, small));
        }
        const SIGNS = ['M-1.6 -2L1.6 -2L0 2Z', 'M-1.5 -2H-.5V2H-1.5ZM.5 -2H1.5V2H.5Z', 'M0 -2.2L1.8 0L0 2.2L-1.8 0Z', 'M-2 -.6H-.6V-2H.6V-.6H2V.6H.6V2H-.6V.6H-2Z'].map((d) => new Path2D(d));
        const float = (i, a, b) => a + (((i * 0.61803 + 0.13) % 1 + 1) % 1) * (b - a); // spread evenly, the same every time
        /** The little that moves in each place. q: half the width, busy 0..1, p: how far the work is, it: where it stands */
        const LIVE = {
            milking(c, t, q) { // fireflies over the grass, a star that winks
                for (let i = 0; i < 9; i++) {
                    const x = float(i, -q.half, q.half) + Math.sin(t * 0.00031 * (1 + (i % 3) * 0.4) + i) * 9,
                        y = float(i * 3 + 1, 58, 92) + Math.sin(t * 0.00053 + i * 2) * 5,
                        k = Math.pow(Math.max(0, Math.sin(t * 0.0011 + i * 1.7)), 2);
                    if (k < 0.03) continue;
                    c.globalAlpha = k * 0.22;
                    c.fillStyle = '#ffe08a';
                    c.beginPath();
                    c.arc(x, y, 2.6, 0, TAU);
                    c.fill();
                    c.globalAlpha = k;
                    c.fillStyle = '#fff3b8';
                    c.beginPath();
                    c.arc(x, y, 0.75, 0, TAU);
                    c.fill();
                }
                twinkle(c, t, q, 5, 34);
            },
            foraging(c, t, q) {
                for (let i = 0; i < 12; i++) {
                    const f = (t * 0.000045 * (1 + (i % 4) * 0.2) + float(i, 0, 1)) % 1, x = q.half * 1.05 - f * q.half * 2.1,
                        y = float(i * 5 + 2, 30, 88) + Math.sin(f * 19 + i) * 5;
                    c.globalAlpha = 0.75 * Math.sin(f * Math.PI);
                    FX.kit.stamp(c, FX.kit.S.leaf, x, y, 1.15, f * 16 + i, i % 3 ? '#f7b9d2' : '#fff0d0');
                }
            },
            woodcutting(c, t, q) {
                for (let i = 0; i < 10; i++) {
                    const f = (t * 0.00007 * (1 + (i % 3) * 0.25) + float(i, 0, 1)) % 1,
                        x = float(i * 3 + 1, -q.half, q.half) + Math.sin(f * 11 + i) * 6 - f * 9, y = f * 92;
                    c.globalAlpha = Math.min(1, (1 - f) * 6, f * 8) * 0.9;
                    FX.kit.stamp(c, FX.kit.S.leaf, x, y, 1.7, Math.sin(f * 11 + i) * 1.2 + i, ['#4d9a6a', '#c98b3a', '#8fb04a'][i % 3]);
                }
            },
            cheesesmithing(c, t, q) { // the fire in the furnace
                const x = -118 + clamp(152 - q.half, 0, 50); c.globalAlpha = 0.13 + 0.04 * Math.sin(t * 0.009); c.fillStyle = '#ff8a3a'; c.beginPath(); c.arc(x, 70, 19, 0, TAU); c.fill(); c.globalAlpha = 0.09; c.beginPath(); c.arc(x, 70, 27, 0, TAU); c.fill(); c.globalAlpha = 1;
                for (let i = 0; i < 6; i++) FX.kit.tongue(c, x - 10.5 + i * 4.2, 79, 3.6, 8.5 + (i % 3) * 3.4, t, i * 1.9, COLORS.fire);
                for (let i = 0; i < 5; i++) { const f = (t * 0.00042 + i / 5) % 1; c.globalAlpha = Math.sin(f * Math.PI); FX.kit.stamp(c, FX.kit.S.ember, x + float(i, -11, 11) + Math.sin(f * 9 + i) * 2, 74 - f * 15, 0.7, 0, '#ffd27a'); }
            },
            crafting(c, t, q) {
                for (let i = 0; i < 9; i++) {
                    const x = float(i, -q.half * 0.75, 20) + Math.sin(t * 0.0002 + i) * 6,
                        y = float(i * 3, 18, 74) + Math.sin(t * 0.00033 + i * 2) * 5;
                    c.globalAlpha = 0.16 + 0.24 * Math.pow(Math.sin(t * 0.0006 + i * 1.3), 2);
                    c.fillStyle = '#ffe2b0';
                    c.beginPath();
                    c.arc(x, y, 0.55, 0, TAU);
                    c.fill();
                }
            },
            tailoring() {},
            cooking(c, t, q) { if (q.busy < 0.02) return; c.fillStyle = '#ffb45a'; for (const [r, a] of [[22, 0.075], [33, 0.05]]) { c.globalAlpha = q.busy * (a + 0.02 * Math.sin(t * 0.008 + r)); c.beginPath(); c.arc(q.it, 62, r, 0, TAU); c.fill(); } }, // firelight on the tiles
            brewing(c, t, q) { for (const x of lamps(q.half, q.small)) { c.globalAlpha = 0.06 + 0.03 * Math.sin(t * 0.0023 + x); c.fillStyle = '#ffd48a'; c.beginPath(); c.arc(x, 20, 22, 0, TAU); c.fill(); } },
            alchemy(c, t, q) {
                for (let i = 0; i < 10; i++) {
                    const f = (t * 0.00006 * (1 + (i % 3) * 0.3) + float(i, 0, 1)) % 1;
                    c.globalAlpha = Math.sin(f * Math.PI) * 0.8;
                    FX.kit.stamp(
                        c, FX.kit.S.star, float(i * 7 + 1, -q.half, q.half), 84 - f * 70, 1.1 + (i % 3) * 0.3, 0,
                        ['#b99bf0', '#7fd8c4', '#f0c27a'][i % 3]
                    );
                }
                if (q.half - TITLE > 66) twinkle(c, t, { half: 14, off: -46 }, 3, 40);
            },
            enhancing(c, t, q) { // the signs on the great ring turn, and light up one by one as the attempt runs
                const n = 12, on = q.busy > 0.02 ? q.p * n : 0;
                for (let i = 0; i < n; i++) {
                    const a = (i / n) * TAU + t * 0.00005 - Math.PI / 2, lit = clamp(on - i);
                    c.save();
                    c.translate(q.it + Math.cos(a) * 37.8, 45 + Math.sin(a) * 37.8);
                    c.rotate(a + Math.PI / 2);
                    c.scale(1 + lit * 0.25, 1 + lit * 0.25);
                    c.fillStyle = lit > 0.02 ? '#a9c4ff' : '#4a5fc0';
                    c.fill(SIGNS[i % 4]);
                    c.restore();
                }
                twinkle(c, t, q, 6, 70);
            },
        };
        function twinkle(c, t, q, n, low) {
            for (let i = 0; i < n; i++) {
                const k = Math.pow(Math.max(0, Math.sin(t * 0.0007 * (1 + (i % 3) * 0.3) + i * 2.1)), 6);
                if (k < 0.02) continue;
                c.globalAlpha = k;
                FX.kit.stamp(c, FX.kit.S.star, (q.off || 0) + float(i * 11 + 4, -q.half, q.half) * 0.96, float(i * 5 + 3, 6, low), 2.1, 0, '#ffffff');
            }
            c.globalAlpha = 1;
        }
        /** What moves in a place, on a canvas set to stage pixels. x: the middle of the place, y: its top, h: its height */
        function live(c, skill, now, x, y, w, h, q) { if (!LIVE[skill]) return; c.save(); c.beginPath(); c.rect(x - w / 2, y, w, h); c.clip(); c.translate(x, y); c.scale(h / 100, h / 100); LIVE[skill](c, now, Object.assign({ half: (w / h) * 50 }, q)); c.restore(); }
        return { paint, live, brush };
    })();

    // ───────────────────────── tools, and what stands around where they are used ─────────────────────────
    /**
     * How each tool is held, read off the game's own icons (50×50). n: direction of the business end, g: grip, tip: where it works.
     * turn: 'x' mirrors the art, 'axis' flips it over its own length so the working side leads. band: keep only the art along the tool.
     * under: within how many degrees of the forearm its end goes below the sleeve, wrist: how far it may be tipped down.
     * second: where the other hand holds on, over: it always lies over the sleeve, however the wrist turns, low: it lies under both arms, front: it is over what the other hand holds while its own arm stays behind that hand, flat: how much of its width is seen, lying as flat as this, firm: the hand is exactly where it is put, steel: its blade is drawn on, see toolArt, pivot and close: blades that turn on a pin, and by how much each.
     */
    const TOOLS = {
        enhancer: { n: 0, g: [14.4, 17.8], tip: [49.6, 21], s: 30, second: [6.8, 41.4], over: true, low: true }, brush: { n: -45, g: [9, 40.5], tip: [38, 28], s: 42 }, shears: { n: -45, g: [12.4, 37.2], tip: [37.4, 12.4], s: 42, pivot: [22.4, 27.1], close: 14, over: true },
        hatchet: { n: -62, g: [16, 30], tip: [44.5, 25.5], s: 54, spread: 12 }, hammer: { n: -45, g: [13, 37], tip: [45.5, 26], s: 44, turn: 'axis', under: 181 }, chisel: { n: -45, g: [18, 31.8], tip: [45.3, 4.7], s: 21.6, butt: [2.6, 47.2], steel: true, over: true, wrist: 92, firm: true },
        needle: { n: 110, g: [23.4, 15.1], tip: [11.6, 49], butt: [27.3, 4.4], s: 34, band: 4.4, fist: 3, over: true }, spatula: { n: -45, g: [7.8, 42.1], tip: [37, 13], s: 31, front: true, over: true, wrist: 176, flat: 0.62 }, pot: { n: 0, g: [3, 27.4], tip: [49.6, 16.2], s: 40, turn: 'x', wrist: 130 },
    };
    /** The stabber's icon crosses two sai: lift out one, to be held in each hand */
    function oneSai(img) {
        const out = document.createElement('canvas'), c = out.getContext('2d'), k = img.width / 50;
        out.width = img.width; out.height = img.height; c.setTransform(k, 0, 0, k, 0, 0);
        for (const part of ['M0 20.5H23.2V50H0Z', 'M9.2 32.6L22.4 9.6L25.2 4.4L27 3.6L28.6 5L25.1 12.2L12.3 34.4Z']) { c.save(); c.clip(new Path2D(part)); c.drawImage(img, 0, 0, 50, 50); c.restore(); }
        return out;
    }
    const toolKind = (id) => cleanId(id).split('_').pop();
    function toolArt(kind, img) {
        const t = TOOLS[kind];
        if (!t || !(t.turn || t.band || t.steel)) return img;
        const out = document.createElement('canvas'), c = out.getContext('2d'), k = img.width / 50;
        out.width = img.width; out.height = img.height;
        c.setTransform(k, 0, 0, k, 0, 0);
        if (t.turn === 'x') c.transform(-1, 0, 0, 1, 50, 0);
        if (t.turn === 'axis') c.transform(0, -1, -1, 0, 50, 50);
        if (t.band) { // the needle's icon has a loop of thread round it, which is ours to draw
            const [x, y] = t.tip, ux = Math.cos(t.n * RAD), uy = Math.sin(t.n * RAD), w = t.band;
            c.beginPath(); c.moveTo(x - uy * w + ux * 3, y + ux * w + uy * 3); c.lineTo(x + uy * w + ux * 3, y - ux * w + uy * 3); c.lineTo(x + uy * w - ux * 54, y - ux * w - uy * 54); c.lineTo(x - uy * w - ux * 54, y + ux * w - uy * 54); c.closePath(); c.clip();
        }
        if (t.steel) { // the icon's own edge is a thin white line, lost at this size: the broad part gets a blade of bare steel in front of it
            c.drawImage(img, 0, 7, 43, 43); for (const [col, d] of [['#dde5fb', 'M35.6 8.4L43.1 0.9L47.5 8.5L41.6 14.4Z'], ['#9facd8', 'M38.6 11.4L45.3 4.7L47.5 8.5L41.6 14.4Z'], ['#ffffff', 'M43.1 0.9L47.5 8.5L45.7 10.3L41.3 2.7Z']]) { c.fillStyle = col; c.fill(new Path2D(d)); } return out;
        }
        c.drawImage(img, 0, 0, 50, 50);
        return out;
    }

    /** Shears come apart into two blades, each with the handle across from it, and the pin they turn on */
    function bladesOf(img, def) {
        const k = img.width / 50, [px, py] = def.pivot, to = (a) => [px + Math.cos(a * RAD) * 90, py + Math.sin(a * RAD) * 90];
        const part = (...wedges) => {
            const cv = document.createElement('canvas'), c = cv.getContext('2d');
            cv.width = img.width;
            cv.height = img.height;
            c.setTransform(k, 0, 0, k, 0, 0);
            c.beginPath();
            if (!wedges.length) c.arc(px, py, 7.9, 0, TAU);
            for (const a of wedges) { c.moveTo(px, py); for (const d of [0, 45, 90]) c.lineTo(...to(def.n + a + d)); c.closePath(); }
            c.clip();
            c.drawImage(img, 0, 0, 50, 50);
            return cv;
        };
        return [part(-90, 90), part(0, 180), part()];
    }
    /** A long thin thing is laid flat to be worked on, its lower left end to the left. low: something broader lies there too, seen from the side, this much of its height, over: turned upside down. k: how much bigger its picture has become for it */
    function laidFlat(art, low, over) {
        const n = 56, t = document.createElement('canvas'), c = t.getContext('2d', { willReadFrequently: true }); t.width = t.height = n; c.drawImage(art, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data; let m = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
        for (let i = 0; i < n * n; i++) if (d[i * 4 + 3] > 120) { const X = i % n, Y = (i / n) | 0; m++; x += X; y += Y; xx += X * X; yy += Y * Y; xy += X * Y; }
        if (!m) return { art, k: 1 }; x /= m; y /= m; xx = xx / m - x * x; yy = yy / m - y * y; xy = xy / m - x * y; const mid = (xx + yy) / 2, r = Math.hypot((xx - yy) / 2, xy); if (!low && mid + r < 5 * Math.max(0.01, mid - r)) return { art, k: 1 };
        const cv = document.createElement('canvas'), q = cv.getContext('2d'), size = Math.round(art.width * 1.42);
        cv.width = cv.height = size;
        q.imageSmoothingQuality = 'high';
        q.translate(size / 2, size / 2);
        q.scale(1, (low || 1) * (over ? -1 : 1));
        q.rotate(-0.5 * Math.atan2(2 * xy, xx - yy));
        q.drawImage(art, -art.width / 2, -art.height / 2, art.width, art.height);
        return { art: cv, k: 1.42, long: true };
    }

    /** Where a thing is highest within a part of its width (0..1), for something as wide as a hammer's face: [x, y] in hundredths of its picture */
    function crestOf(art, from = 0.3, to = 0.62) {
        const n = 50, t = document.createElement('canvas'), c = t.getContext('2d', { willReadFrequently: true }), H = []; t.width = t.height = n; c.drawImage(art, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data;
        for (let x = 0; x < n; x++) { let y = 0; while (y < n && d[(y * n + x) * 4 + 3] < 130) y++; H.push(y); }
        const on = H.map((y, x) => (y < n ? x : -1)).filter((x) => x >= 0); if (!on.length) return [50, 50]; const a = on[0], b = on[on.length - 1], lo = Math.round(lerp(a, b, from)), hi = Math.round(lerp(a, b, to)), mid = (lo + hi) / 2; let best = mid, low = 1e9;
        for (let x = lo; x <= hi; x++) { const k = H[x] + Math.abs(x - mid) * 0.2; if (k < low) { low = k; best = x; } }
        return [((best + 0.5) / n) * 100, (Math.min(...H.slice(Math.max(0, best - 4), best + 5)) / n) * 100];
    }

    /** Three places for a chisel along the top of a thing, from a part of its width (0..1) on: [x, y] in hundredths of its picture */
    function ridgeOf(art, from) {
        const n = 50, t = document.createElement('canvas'), c = t.getContext('2d', { willReadFrequently: true }); t.width = t.height = n; c.drawImage(art, 0, 0, n, n);
        const d = c.getImageData(0, 0, n, n).data, H = Array.from({ length: n }, (_, x) => { let y = 0; while (y < n && d[(y * n + x) * 4 + 3] < 130) y++; return y; });
        const on = H.map((y, x) => (y < n ? x : -1)).filter((x) => x >= 0); if (!on.length) return [[40, 50], [44, 50], [48, 50]];
        const a = on[0], b = on[on.length - 1];
        return [0, 1, 2].map((i) => { const x = clamp(Math.round(lerp(a, b, from) + i * 1.7), a, b), y = Math.min(H[x], H[Math.min(b, x + 1)]); return [((x + 0.5) / n) * 100, ((y < n ? y : n / 2) / n) * 100]; });
    }
    /** What is carved lies on the bench: long things along it, a bow on its string, what is broad on its back, seen from the side. Jewels are small */
    function onBench(art, id) {
        if (/^(ring|earrings|necklace)_|_(ring|earrings|necklace|charm)$/.test(id)) { const flat = laidFlat(art, 0.6); return Object.assign(flat, { k: flat.k * 0.62 }); }
        const long = /crossbow/.test(id) ? 0.2 : /lumber$/.test(id) ? 0.6 : 0, flat = laidFlat(art, long, /bow$/.test(id) && !long);
        return flat.long ? flat : laidFlat(art, 0.4);
    }

    /** Flat art in the game's manner: size units square, light with one darker side. paint(f, q): f(colour, path) fills a path */
    function flatArt(size, px, paint) {
        const cv = document.createElement('canvas'), q = cv.getContext('2d'), k = px / size; cv.width = cv.height = px; q.setTransform(k, 0, 0, k, 0, 0);
        paint((col, d) => { q.fillStyle = col; q.fill(new Path2D(d)); }, q); return cv;
    }
    const PAN_K = 0.84, PAN_X = 9; // the pan is drawn a little smaller on its square and pushed along, for a handle long enough to leave the spatula room before the rim
    /**
     * What the other hand does while one hand works: it carries, steadies or strikes too. On a 50-unit square, held at g and drawn s wide.
     * hang: swings from the hand, up: laid over the forearm this far from the hand, fist: the fingers close round it, idle: where that hand rests.
     */
    const AIDS = {
        pail: { s: 30, g: [25, 4.6], hang: 1, fist: true, steps: 6, idle: { la: 118, lr: 0.95 }, paint(f, q, k) {
            q.strokeStyle = '#8693c4'; q.lineWidth = 1.9; q.beginPath(); q.moveTo(10.6, 21); q.quadraticCurveTo(11, 4.6, 25, 4.6); q.quadraticCurveTo(39, 4.6, 39.4, 21); q.stroke();
            f('#56618c', 'M9 21A16 4.4 0 0 1 41 21A16 4.4 0 0 1 9 21Z'); if (k) { q.save(); q.clip(new Path2D('M9 21A16 4.4 0 0 1 41 21A16 4.4 0 0 1 9 21Z')); q.fillStyle = '#ffffff'; q.beginPath(); q.ellipse(25, 27.4 - k * 6, 15.4, 3.9, 0, 0, TAU); q.fill(); q.restore(); }
            f('#b4bfe2', 'M9 21A16 4.4 0 0 0 41 21L37.4 44A12.4 3.4 0 0 1 12.6 44Z');
            f('#8f9bca', 'M30 25.2A16 4.4 0 0 0 41 21L37.4 44A12.4 3.4 0 0 1 28.6 47.3Z');
            f('#dfe5fa', 'M9 21A16 4.4 0 0 0 41 21L40.7 23A15.8 4.4 0 0 1 9.3 23Z');
            f('#7a87b8', 'M10.7 32A14.6 4 0 0 0 39.3 32L38.9 34.4A14.2 4 0 0 1 11.1 34.4Z');
        } },
        basket: { s: 36, g: [25, 4.4], hang: 1, fist: true, steps: 5, idle: { la: 116, lr: 0.93 }, paint(f, q, k, goods) {
            q.strokeStyle = '#8d5f38'; q.lineWidth = 2.6; q.beginPath(); q.moveTo(9, 27); q.quadraticCurveTo(8, 4.4, 25, 4.4); q.quadraticCurveTo(42, 4.4, 41, 27); q.stroke(); f('#5b3b22', 'M7 27A18 4 0 0 1 43 27A18 4 0 0 1 7 27Z');
            if (goods && k) { const n = Math.round(k * 5), at = [[17, 23, 13], [31, 22.6, 13], [24, 19.6, 14], [12.6, 25, 11], [36.6, 25, 11]]; for (let i = n - 1; i >= 0; i--) { const [x, y, s] = at[i]; q.drawImage(goods[i % goods.length], x - s / 2, y - s / 2, s, s); } }
            f('#c68f52', 'M7 27A18 4 0 0 0 43 27L39.6 43.4A14.6 3.4 0 0 1 10.4 43.4Z');
            f('#a37039', 'M31 30.9A18 4 0 0 0 43 27L39.6 43.4A14.6 3.4 0 0 1 29.4 46.7Z');
            q.save();
            q.clip(new Path2D('M7 27A18 4 0 0 0 43 27L39.6 43.4A14.6 3.4 0 0 1 10.4 43.4Z'));
            q.strokeStyle = 'rgba(91,59,34,.55)';
            q.lineWidth = 0.9;
            for (let i = 0; i < 3; i++) { q.beginPath(); q.ellipse(25, 31 + i * 4.8, 19, 4, 0, 0, Math.PI); q.stroke(); }
            for (let i = 0; i < 9; i++) { q.beginPath(); q.moveTo(8 + i * 4.3, 26); q.lineTo(11.4 + i * 3.4, 48); q.stroke(); }
            q.restore();
            f('#dcab6c', 'M7 27A18 4 0 0 0 43 27L42.6 29.2A17.6 4 0 0 1 7.4 29.2Z');
        } },
        tongs: { s: 54, g: [7, 25], jaw: 39.6, hold: 1, fist: true, idle: { la: 74, lr: 0.86, od: 16 }, paint(f) {
            f('#5f6b98', 'M1 27.6L27 25.4L40 21.2Q44 20.6 49 23.6L48 25.2Q43.6 23.4 41 24L28 28L1.4 30Z'); f('#8b98c6', 'M1 22.4L27 24.6L40 28.8Q44 29.4 49 26.4L48 24.8Q43.6 26.6 41 26L28 22L1.4 20Z'); f('#c3cdec', 'M24.6 25A2.6 2.6 0 0 1 29.8 25A2.6 2.6 0 0 1 24.6 25Z');
        } },
        mallet: { s: 24, g: [25, 40], face: [38.4, 12], hold: 1, firm: true, fist: true, idle: { la: 108, lr: 0.9, od: -34 }, paint(f) {
            f('#9a6a3b', 'M22.8 17H27.2V45Q25 46.4 22.8 45Z');
            f('#7a5230', 'M25 17H27.2V45Q26.2 45.7 25 45.7Z');
            f('#d19c5e', 'M11.6 5Q25 2.6 38.4 5V19.4Q25 21.8 11.6 19.4Z');
            f('#ab773e', 'M11.6 13.4Q25 15.6 38.4 13.4V19.4Q25 21.8 11.6 19.4Z');
            f('#e6ba80', 'M11.6 5Q25 2.6 38.4 5V7.4Q25 5 11.6 7.4Z');
            f('#6f7aa6', 'M15.4 4.4L18.4 4V20.6L15.4 20.2ZM31.6 4L34.6 4.4V20.2L31.6 20.6Z');
        } },
        spool: { s: 24, g: [25, 35], hold: 0, fist: true, idle: { la: 80, lr: 0.72 }, paint(f) {
            f('#d9ae82', 'M12 6H38V12H12Z');
            f('#ff8fb3', 'M14.6 12H35.4V36H14.6Z');
            f('#dd6590', 'M27 12H35.4V36H27Z');
            for (let y = 15.4; y < 35; y += 4.2) f('rgba(255,255,255,.4)', `M14.6 ${y}L27 ${y + 1.2}V${y + 2.4}L14.6 ${y + 1.2}Z`);
            f('#b98a5c', 'M12 36H38V42H12Z');
            f('#c79a6b', 'M12 10H38V12H12Z');
        } },
        pan: { s: 73.8, g: [5.5, 20.7], hold: 1, fist: true, idle: { la: 62, lr: 0.9 }, over: [38.1, 20.5], lip: 'panLip', paint(f, q) {
            q.scale(PAN_K, PAN_K); f('#8d5f38', 'M1.2 22.8Q1 21.6 3 21.8L23.4 23.2V26.4L3 27Q1 27.2 1.2 26Z'); f('#6f4728', 'M1.2 25L23.4 24.9V26.4L3 27Q1 27.2 1.2 26Z'); f('#8693c4', 'M22.8 23.2L34 24V26.2L22.8 26.4Z'); q.translate(PAN_X, 0);
            f('#6b77a8', 'M23 24.8A13.4 3.2 0 0 0 49.8 24.8L47.2 30.4Q46.4 32 44.4 32H28.4Q26.4 32 25.6 30.4Z');
            f('#545f8d', 'M37 28A13.4 3.2 0 0 0 49.8 24.8L47.2 30.4Q46.4 32 44.4 32H37Z');
            f('#aab6de', 'M23 24.8A13.4 3.2 0 0 1 49.8 24.8A13.4 3.2 0 0 1 23 24.8Z');
            f('#343b61', 'M24.6 24.9A11.8 2.4 0 0 1 48.2 24.9A11.8 2.4 0 0 1 24.6 24.9Z');
        } },
        /** The side of the pan towards us, over whatever reaches into it */
        panLip: { paint(f, q) {
            q.scale(PAN_K, PAN_K); q.translate(PAN_X, 0);
            f('#6b77a8', 'M23 24.8A13.4 3.2 0 0 0 49.8 24.8L47.2 30.4Q46.4 32 44.4 32H28.4Q26.4 32 25.6 30.4Z');
            f('#545f8d', 'M37 28A13.4 3.2 0 0 0 49.8 24.8L47.2 30.4Q46.4 32 44.4 32H37Z');
            f('#aab6de', 'M23 24.8A13.4 3.2 0 0 0 49.8 24.8L48.2 24.9A11.8 2.4 0 0 1 24.6 24.9Z');
        } },
        towel: { s: 25, g: [25, 7], up: 5.4, hang: 0.4, idle: { la: 74, lr: 0.74 }, paint(f) {
            f('#ffffff', 'M10 8Q25 1.6 40 8L41.4 40Q37.4 44.6 33.6 41.4Q29.4 46.4 25 42Q20.4 46.4 16.4 41.4Q12.6 44.6 8.6 40Z');
            f('#cfd7f2', 'M29 4.4Q35 5.6 40 8L41.4 40Q37.4 44.6 33.6 41.4Q31.8 43.6 29.8 43.8Z');
            f('#77baec', 'M9 31.4Q25 35.4 41 31.4L41.2 34.4Q25 38.4 8.8 34.4Z');
            f('#e8ecfb', 'M16 5.8L17.4 40.6L18.8 40.4L18 5.2Z');
        } },
        /** Open towards its reader: we see it from behind and a little from above, the covers, the back and the top of the leaves. k: a leaf on its way over */
        book: { s: 37, g: [25, 38.6], hold: 0, fist: true, steps: 7, idle: { la: 74, lr: 0.78 }, paint(f, q, k) {
            f('#fff6e4', 'M3.4 12V7.6Q14 3 25 11.4Q36 3 46.6 7.6V12L25 20Z'); f('#eadcc0', 'M46.6 12V7.6Q36 3 25 11.4V20Z'); // the leaves, bulging on both sides
            q.strokeStyle = '#c9b48f'; q.lineWidth = 0.6; for (const s of [-1, 1]) for (const d of [1.5, 3]) { q.beginPath(); q.moveTo(25 + s * 21.6, 7.6 + d); q.quadraticCurveTo(25 + s * 11, 3 + d, 25, 11.4 + d); q.stroke(); }
            if (k > 0 && k < 1) { const a = Math.PI * k, x = 25 - Math.cos(a) * 20, y = 7 - Math.sin(a) * 5.4, b = Math.cos(a) * 3; f(k < 0.5 ? '#ffffff' : '#f3e7cf', `M25 11.4Q${(25 + x) / 2 + b} ${y - 1.6} ${x} ${y}V${y + 7}L25 20Z`); }
            f('#3fae8f', 'M2 10.4L25 16V44.6L3.6 37.4Q2 36.8 2 35.4Z'); f('#2c8a70', 'M48 10.4L25 16V44.6L46.4 37.4Q48 36.8 48 35.4Z');
            f('#7fdcc0', 'M2 10.4L25 16V17.6L2 12Z'); f('#4fc0a0', 'M48 10.4L25 16V17.6L48 12Z');
            f('#fcc778', 'M2 12V18.4L8 13.4ZM2 30.6V35.4Q2 36.8 3.6 37.4L8 38.9Z'); f('#e0a550', 'M48 12V18.4L42 13.4ZM48 30.6V35.4Q48 36.8 46.4 37.4L42 38.9Z');
            f('#1f6b57', 'M22 15.2L25 16L28 15.2V43.6L25 44.6L22 43.6Z'); f('#fcc778', 'M22 19.4L25 20.2L28 19.4V21.4L25 22.2L22 21.4ZM22 25.4L25 26.2L28 25.4V27.4L25 28.2L22 27.4Z');
            q.save(); q.transform(1, -0.26, 0, 1, 37.4, 26); q.strokeStyle = '#fcc778'; q.lineWidth = 1.3; q.lineJoin = 'round'; q.beginPath(); q.arc(0, 0, 6.8, 0, TAU); q.moveTo(0, -5); q.lineTo(4.5, 3); q.lineTo(-4.5, 3); q.closePath(); q.moveTo(-3.4, 0); q.lineTo(3.4, 0); q.stroke(); q.restore();
        } },
    };
    const aidKept = new Map();
    /** The picture of such a thing. k: how full it is, goods: the things that fill it */
    function aidArt(name, k = 0, goods = null) {
        const a = AIDS[name], step = a.steps ? Math.round(clamp(k) * a.steps) : 0, key = name + step; let e = aidKept.get(key); if (!e || e.goods !== goods) { e = { goods, art: flatArt(50, 300, (f, q) => a.paint(f, q, a.steps ? step / a.steps : 0, goods)) }; aidKept.set(key, e); }
        return e.art;
    }

    /**
     * The places work is done at, 100 units square, standing on the ground at 97. at: where the piece sits (its middle), size: how big it
     * is, top: the height of what it lies on, hit: where the tool should meet it, back/front: which part is drawn before and after the piece.
     */
    const STATIONS = {
        anvil: { at: [46, 0], size: 42, top: 68.4, hit: [40, 55], edge: 9, paint(f) {
            f('#6b4830', 'M28 82H70L73 97.5H25Z'); f('#50341f', 'M54 82H70L73 97.5H57Z'); f('#8d6240', 'M28 82H70L70.4 84.6H27.6Z'); f('#50341f', 'M26.2 90H71.8L72.2 92H25.8Z');
            f('#7a87b6', 'M4 68.4Q18 66.4 24 66.4H86V73.4Q78 74.4 72 76.4L64.6 79.4Q63 82.4 69 84.4H29Q35 82.4 33.4 79.4L28 76Q14 75.4 4 68.4Z'); f('#5f6b99', 'M54 73.4H86Q78 74.4 72 76.4L64.6 79.4Q63 82.4 69 84.4H54Z'); f('#bac5e8', 'M4 68.4Q18 66.4 24 66.4H86V69H7.4Q5.4 69 4 68.4Z');
        } },
        bench: { at: [51, 0], size: 36, top: 73.6, hit: [33, 55], edge: 1.5, paint(f) {
            f('#7a4f2d', 'M15 79H24L21 97.5H12Z'); f('#7a4f2d', 'M76 79H85L88 97.5H79Z'); f('#5e3b20', 'M81 79H85L88 97.5H83.6Z'); f('#5e3b20', 'M20 79H24L21 97.5H16.6Z'); f('#8a5b35', 'M18 88.4H82L82.4 92H17.6Z'); f('#6c4526', 'M18 90.6H82.2L82.4 92H17.6Z');
            f('#b98249', 'M4 72.4H96L97.4 80H2.6Z');
            f('#94632f', 'M3.2 76.8H96.8L97.4 80H2.6Z');
            f('#d9a768', 'M4 72.4H96L96.4 74.4H3.6Z');
            f('#6f7aa6', 'M79 67.6H93V72.4H79Z');
            f('#94a1ce', 'M79 65.6H85V72.4H79Z');
            f('#565f8a', 'M90 65.6H93V72.4H90Z');
            f('#e9c58c', 'M12 71.6Q14 67.6 17.4 70Q15 70 15.6 72.4H12ZM68 72.4Q69 69 72 70.6Q70.4 70.8 70.6 72.4Z');
        } },
        table: { at: [48, 0], size: 37, top: 68, hit: [41, 58], paint(f) {
            f('#6a4f8f', 'M20 82H27V97.5H20Z');
            f('#6a4f8f', 'M73 82H80V97.5H73Z');
            f('#533c74', 'M77 82H80V97.5H77ZM24 82H27V97.5H24Z');
            f(
                '#f0e6ff',
                'M5 66H95L97 80Q92.6 86 87 80.6Q81 86.6 74.6 80.6Q68.6 86.6 62.4 80.6Q56.4 86.6 50 80.6Q43.6 86.6 37.6 80.6Q31.4 86.6 25.4 80.6Q19 86.6 13 80.6Q7.4 86 3 80Z'
            );
            f('#c9b6ea', 'M74 66H95L97 80Q92.6 86 87 80.6Q81 86.6 74.6 80.6Z');
            f('#ffffff', 'M5 66H95L95.5 69H4.5Z');
            f('#ff8fb3', 'M4.1 73.6H95.9L96.2 75.6H3.8Z');
            f('#d9ae82', 'M78 52.6H90V55H78Z');
            f('#77baec', 'M79.4 55H88.6V63.4H79.4Z');
            f('#4a8fd0', 'M85 55H88.6V63.4H85Z');
            f('#b98a5c', 'M78 63.4H90V66H78Z');
        } },
        stove: { at: [46, 0], size: 28, hit: [46, 58], paint(f) {
            f('#5a658f', 'M10 68H90L92 97.5H8Z');
            f('#475078', 'M70 68H90L92 97.5H72Z');
            f('#262c4b', 'M22 77.4H64V92.4H22Z');
            f('#7a2c1c', 'M24 87H62V92.4H24Z');
            f('#c1502c', 'M28 89.4H58V92.4H28Z');
            f('#8b98c6', 'M20 74.4H66V76.6H20Z');
            f('#c3cdec', 'M74 76.4A3 3 0 0 1 80 76.4A3 3 0 0 1 74 76.4ZM82.4 76.4A3 3 0 0 1 88.4 76.4A3 3 0 0 1 82.4 76.4Z');
            f('#8390bf', 'M7 63.4H93V69H7Z');
            f('#6673a2', 'M7 66.4H93V69H7Z');
            f('#313858', 'M28 61.4H64L62 63.6H30Z');
            f('#c75b4a', 'M74 50.6H92V61.6Q92 63.4 90 63.4H76Q74 63.4 74 61.6Z');
            f('#a04436', 'M85 50.6H92V61.6Q92 63.4 90 63.4H85Z');
            f('#e07a68', 'M72.6 48H93.4V51.4H72.6Z');
            f('#313858', 'M81.4 44.8H84.6V48H81.4Z');
        } },
        bar: { at: [46, 59], size: 27, hit: [44, 41], paint(f) {
            f('#7a5040', 'M10 78H90L88 97.5H12Z');
            f('#5f3d30', 'M66 78H90L88 97.5H66Z');
            for (const x of [18, 33.4, 48.8]) f('#8c5f4c', `M${x} 82H${x + 12}V94H${x}Z`);
            for (const x of [68, 79]) f('#6d4839', `M${x} 82H${x + 8}V94H${x}Z`);
            f('#c08a5e', 'M5 71.6H95L96 78.6H4Z');
            f('#99683f', 'M4.5 75.4H95.5L96 78.6H4Z');
            f('#e0b283', 'M5 71.6H95L95.3 73.6H4.7Z');
            f('#e9edfb', 'M74 60H88V69.6Q88 71.6 86 71.6H76Q74 71.6 74 69.6Z'); f('#bcc7ea', 'M83 60H88V69.6Q88 71.6 86 71.6H83Z'); f('#8d5f38', 'M73 57.4H89V60.4H73Z'); f('#6b4830', 'M78.6 64H81V67.4H78.6ZM82 63.4H84.4V66.8H82Z'); f('#dfe5fa', 'M30 70.4H62L58 72.6H34Z');
        } },
        burner: { at: [30, 15], size: 26, hit: [36, 34], still: [49, 45.5, 54], paint(f) {
            f('#5d4f96', 'M8 78H92L89 97.5H11Z');
            f('#463a76', 'M66 78H92L89 97.5H66Z');
            f('#7566b3', 'M22 83H52V93H22Z');
            f('#54478a', 'M70 83H84V93H70Z');
            f('#c3b5ee', 'M35.4 87A1.6 1.6 0 0 1 38.6 87A1.6 1.6 0 0 1 35.4 87ZM75.4 87A1.6 1.6 0 0 1 78.6 87A1.6 1.6 0 0 1 75.4 87Z');
            f('#8c7cc9', 'M4 71.8H96L97 78.6H3Z');
            f('#6a5ba5', 'M3.5 75.6H96.5L97 78.6H3Z');
            f('#b3a5e6', 'M4 71.8H96L96.3 73.8H3.7Z');
            f('#c05a62', 'M81 58.6L89 57.4L90.6 71.8H83Z'); f('#4aa3e6', 'M75.6 56H80.8V71.8H75.6Z');
        } },
        altar: { at: [50, 45], size: 36, hit: [21, 46], paint(f) {
            f('#35468f', 'M18 91H82L86 97.5H14Z');
            f('#28377a', 'M60 91H82L86 97.5H64Z');
            f('#4a5fc0', 'M18 91H82L82.8 92.6H17.2Z');
            f('#3f52a6', 'M34 80H66L70 91H30Z');
            f('#2f3f8a', 'M54 80H66L70 91H57Z');
            f('#5a71d6', 'M22 74.4Q50 71 78 74.4L73.6 81Q50 84 26.4 81Z');
            f('#4155b0', 'M58 72.8Q70 73.2 78 74.4L73.6 81Q66 82.2 58 82.6Z');
            f('#98a7e9', 'M22 74.4Q50 69.4 78 74.4Q50 79.4 22 74.4Z');
            f('#6f86ea', 'M29 74.4Q50 71 71 74.4Q50 77.8 29 74.4Z');
        } },
    };
    /** The two flat colours of a log, light first, as a set for its chips and the cut in its tree */
    function woodOf(cv) {
        const n = 32, t = document.createElement('canvas'), c = t.getContext('2d', { willReadFrequently: true }), bins = new Map(); t.width = t.height = n; c.drawImage(cv, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data;
        for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 230) continue; const k = (d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4), b = bins.get(k) || [0, 0, 0, 0]; b[0]++; for (let e = 0; e < 3; e++) b[e + 1] += d[i + e]; bins.set(k, b); }
        const top = [...bins.values()].sort((a, b) => b[0] - a[0]).slice(0, 2).map((b) => [b[1] / b[0], b[2] / b[0], b[3] / b[0]]).sort(
            (a, b) => b[0] + b[1] + b[2] - a[0] - a[1] - a[2]
        ),
            css = (q, to, k) => 'rgb(' + q.map((v) => Math.round(lerp(v, to, k))).join(',') + ')';
        if (top.length < 2) return COLORS.wood;
        return [css(top[0], 255, 0.62), css(top[0], 255, 0.12), css(top[1], 255, 0.06), css(top[1], 0, 0.32)];
    }
    /** From where to where the trunk goes in a picture of a tree at a height, all of it in hundredths */
    function trunkAt(art, y) {
        const w = art.width, c = document.createElement('canvas');
        c.width = w;
        c.height = 1;
        const q = c.getContext('2d', { willReadFrequently: true });
        q.drawImage(art, 0, clamp(Math.round((y / 100) * art.height), 0, art.height - 1), w, 1, 0, 0, w, 1);
        const d = q.getImageData(0, 0, w, 1).data;
        let a = -1, b = w;
        for (let x = 0; x < w; x++) { const on = d[x * 4 + 3] > 120; if (on && a < 0) a = x; else if (!on && a >= 0) { if (x - a > w * 0.025) { b = x; break; } a = -1; } } return a < 0 ? [45, 55] : [(a / w) * 100, (b / w) * 100];
    }
    let notchFor = null;
    /** The cut an axe leaves, open to the left: the upper face in the shade, the lower one bright */
    function notchArt(wood) { if (!notchFor || notchFor.wood !== wood) notchFor = { wood, art: flatArt(100, 200, (f) => { f(wood[3], 'M2 14L96 50L2 86Z'); f(wood[2], 'M2 20L90 50L2 56Z'); f(wood[1], 'M2 56L90 50L2 80Z'); f(wood[0], 'M2 72L74 53L2 80Z'); }) }; return notchFor.art; }

    /** The same cut as deep as it is by now, kept inside the trunk. x, y: its middle on the tree, s and h: how wide and tall, in hundredths of the picture */
    function notchIn(wood, tree, x, y, s, h) {
        const cv = document.createElement('canvas'), c = cv.getContext('2d'), n = 160, k = tree.width / 100, v = tree.height / 100;
        cv.width = cv.height = n;
        c.drawImage(notchArt(wood), 0, 0, n, n);
        c.globalCompositeOperation = 'destination-in';
        c.drawImage(tree, (x - s / 2) * k, (y - h / 2) * v, s * k, h * v, 0, 0, n, n);
        return cv;
    }

    /** still: art of the tool that stands there, for an alembic on its table */
    const station = (name, still) => flatArt(100, 420, (f, q) => { const S = STATIONS[name]; S.paint(f, q); if (still && S.still) { const [x, y, s] = S.still; q.imageSmoothingQuality = 'high'; q.drawImage(still, x - s / 2, y - s / 2, s, s); } });

    /** A big leafy bush for gathering from. SPOTS_ON: where things grow on it: x, y, size */
    const GROWS = [[25, 60, 16], [15, 80, 14], [31, 46, 15.5], [52, 44, 17], [71, 60, 17], [45, 71, 17], [65, 80, 16], [84, 79, 14]]; // the first three are where the shears go
    const bushArt = () => flatArt(100, 420, (f, q) => {
        const blob = (col, ...B) => { q.fillStyle = col; q.beginPath(); for (const [x, y, r] of B) { q.moveTo(x + r, y); q.arc(x, y, r, 0, TAU); } q.fill(); };
        q.save(); q.beginPath(); q.rect(0, 0, 100, 97.5); q.clip();
        blob('#1c6152', [22, 80, 19], [78, 80, 19], [50, 56, 27], [32, 66, 21], [69, 66, 21], [50, 86, 30]);
        blob('#2a8068', [20, 78, 16.6], [47, 53, 24], [30, 63, 18.6], [66, 63, 18], [46, 82, 25], [73, 78, 16]);
        blob('#3a9d7c', [17, 74, 10], [43, 46, 15], [27, 58, 11.6], [62, 57, 10.6], [42, 73, 12], [70, 74, 8.6]);
        for (const [x, y, a] of [
            [36, 40, -0.6], [55, 38, 0.5], [22, 55, -0.9], [76, 58, 0.8], [12, 72, -1.1], [88, 74, 1], [50, 64, 0.2], [34, 86, -0.3], [70, 88, 0.4]
        ]) {
            q.save();
            q.translate(x, y);
            q.rotate(a - Math.PI / 2);
            q.fillStyle = '#5cc79c';
            q.beginPath();
            q.moveTo(-4, 0);
            q.quadraticCurveTo(0, -3, 4.4, 0);
            q.quadraticCurveTo(0, 3, -4, 0);
            q.fill();
            q.restore();
        }
        q.restore();
    });

    // ───────────────────────── skilling ─────────────────────────
    /** Where the other hand is, in body units, and how far what it holds is turned */
    const O = (x, y, od, o) => Object.assign({ la: around(Math.atan2(y - SH_L[1], x - SH_L[0]) / RAD, -90), lr: Math.hypot(x - SH_L[0], y - SH_L[1]) / REACH, od: od || 0 }, o);
    const W = (...parts) => Object.assign({}, ...parts);
    /**
     * A pose at work told by where things are, in body units with the feet at 97: how the body stands, [x, y, which way the tool points]
     * for the tool hand, [x, y, how far what it holds is turned] for the other hand. The arms follow from that.
     */
    function P(body, hand, other) {
        const p = Object.assign({ turn: 0.8, lean: 0, dx: 0, dy: 0, sq: 1 }, body), J = skeleton(Object.assign({ hip: 0, tilt: 0 }, p)), L = J.lean;
        const arm = (side, [x, y]) => {
            let a = side > 0 ? 40 : 120, k = 1;
            for (let i = 0; i < 5; i++) {
                const S = side > 0 ? J.shoulder(1, RAISE(a), JUT(a, k)) : J.shoulder(-1, RAISE(180 - a), 0);
                a = around(Math.atan2(y - S[1], x - S[0]) / RAD - L, side > 0 ? -180 : -90);
                k = Math.hypot(x - S[0], y - S[1]) / REACH;
            }
            return [a, k];
        };
        [p.ra, p.rr] = arm(1, hand); p.wd = hand[2] - L; if (other) { [p.la, p.lr] = arm(-1, other); p.od = other[2] || 0; } return p;
    }
    /** At the anvil, for a hand that is y high when the hammer lands */
    const SMITH = (y) => [
        [0, P({ lean: -6, dx: 0, dy: -1, yaw: 0.35 }, [78, Math.min(41, y - 2), -120], TONGS)],
        [0.42, P({ lean: 11, dx: 9, dy: 1.5, sq: 0.96, yaw: 0.4, elb: 1 }, [87, y, 0], TONGS)],
        [0.56, P({ lean: 5, dx: 6, yaw: 0.4, elb: 0.3 }, [84.5, y - 9.8, -46], TONGS)],
        [0.73, P({ lean: 10, dx: 8.5, dy: 1, sq: 0.97, yaw: 0.4, elb: 1 }, [87, y - 0.2, -1], TONGS)]
    ];
    /**
     * At the bench, for the places the edge is set down on, [x, y] in body units. The near hand has the mallet, the far one the chisel. All
     * follows from the edge: the chisel leans back from it by w degrees, and the mallet's face lies flat on its butt when it lands. The blow
     * drives the chisel on along the wood, the mallet goes with it. A set of keys for every place
     */
    const CARVE = (spots, w) => {
        const C = TOOLS.chisel, A = AIDS.mallet, c = C.s / 50, a = A.s / 50, fore = Math.hypot(C.tip[0] - C.g[0], C.tip[1] - C.g[1]) * c,
            back = Math.hypot(C.butt[0] - C.g[0], C.butt[1] - C.g[1]) * c, far = (A.g[1] - A.face[1]) * a + 1.2, wide = (A.face[0] - A.g[0]) * a;
        // between two cuts the edge is off the wood, always at the same place
        const mid = [spots.reduce((s, q) => s + q[0], 0) / spots.length - 1.4, Math.min(...spots.map((q) => q[1])) - 2.4];
        // where the hands are for an edge at a place, off: how far the mallet is from the butt
        const hold = ([x, y], a = w) => { const u = Math.cos(a * RAD), v = Math.sin(a * RAD); return [x - u * fore, y - v * fore, a]; };
        const meet = (q, off) => { const h = hold(q), u = Math.cos(w * RAD), v = Math.sin(w * RAD), d = back + wide + off; return [h[0] - u * d - v * far, h[1] - v * d + u * far, w]; };
        return spots.map((s) => {
            const at = hold(s), end = [s[0] + 4.4, s[1] + 1], deep = hold(end), up = hold(mid, w - 3); // the drive: further than the body moves, or nobody sees it
            return [
                [0, P({ lean: 6.6, dx: 6, yaw: 0.06 }, up, [29.4, 57, -56])],
                [0.13, P({ lean: 6, dx: 5.8, dy: -0.4, sq: 1.01, yaw: 0 }, at, [27.6, 51, -50])],
                [0.28, P({ lean: 5.6, dx: 5.6, dy: -0.5, sq: 1.012, yaw: -0.02 }, at, [27, 49, -52])],
                [0.385, P({ lean: 7.4, dx: 6.4, dy: 0.5, yaw: 0.16 }, at, [51, 69, -20])], // late and close to the end: it is fastest when it lands. The arm swings through below, stretched, not folded before the belly
                [0.45, P({ lean: 7.4, dx: 6.4, dy: 0.3, sq: 0.995, yaw: 0.2 }, at, meet(s, 0))],
                [0.495, P({ lean: 8.6, dx: 7.2, dy: 0.7, sq: 0.985, yaw: 0.22 }, deep, meet(end, 0))],
                [0.58, P({ lean: 8, dx: 6.8, dy: 0.6, sq: 0.985, yaw: 0.18 }, deep, [59, 69, -8])], // it springs back downwards, away from the chin
                [0.7, P({ lean: 7.4, dx: 6.4, dy: 0.4, yaw: 0.16 }, hold([s[0] + 1, s[1] - 0.6]), [42, 70, -56])],
                [0.84, P({ lean: 6.8, dx: 6.2, dy: 0.1, yaw: 0.1 }, up, [33, 65, -64])]
            ];
        });
    };
    const TONGS = [52, 66], PAN = [67, 60.7, 0], PAGE = [48, 67, -5];
    /**
     * The work itself, going round without a pause, for both hands. at: the moments of contact, 0..1, snip: when shears start to close, are
     * shut, start to open, are open, pour: when a stream starts and stops, lag: how much the arms trail the body, exact: they do
     * not, because two hands have to meet, vary: the same stroke at other places, in turn
     */
    const CYCLES = {
        woodcutting: { beat: 1180, at: [0.46], lag: 0.9, keys: [
            [0, P({ lean: 2, dx: 1, yaw: 0.5 }, [78, 54, -74])], [0.22, P({ lean: -11, dx: -6, sq: 1.03, yaw: 0.45 }, [74, 47, -116])],
            [0.46, P({ lean: 18, dx: 10, dy: 3.6, sq: 0.91, yaw: 0.6 }, [86.5, 70, -33])], [0.58, P({ lean: 17, dx: 9.6, dy: 3.2, sq: 0.92, yaw: 0.6 }, [86.2, 69.8, -34.5])], [0.78, P({ lean: 6, dx: 5, sq: 0.98, yaw: 0.55 }, [82, 59, -60])]] },
        milking: { beat: 1150, at: [0.24], keys: [[0, W(H(86, 48, -80, { lean: 5, dx: 8 }), O(28, 66))], [0.46, W(H(85, 70, -62, { lean: 10, dx: 11, dy: 1, turn: 0.74 }), O(29, 68))]] },
        foraging: { beat: 960, at: [0.43], snip: [0.3, 0.43, 0.6, 0.86], vary: [[[87, 56, 10], 10, 10], [[83.5, 62, 38], 9, 7], [[92, 55.5, -11], 13, 14]].map(([cut, lean, dx]) => [
            [0, P({ lean: 1, dx: 3 }, [80, 57, -42], [32, 66])], [0.32, P({ lean: lean - 1, dx }, [cut[0] - 2.4, cut[1] - 0.4, cut[2] - 3], [30, 66])], [0.5, P({ lean, dx }, cut, [30, 66])], [0.78, P({ lean: 3, dx: 5 }, [80, 60, -30], [33, 67])]]) },
        cheesesmithing: { beat: 1000, at: [0.42, 0.73], lag: 0.8, keys: SMITH(56.6) },
        crafting: { beat: 1100, at: [0.45], exact: true },
        tailoring: { beat: 1350, at: [0.3], lag: 0.8, keys: [
            [0, P({ lean: 4, dx: 6 }, [81.5, 49.5, 8], [45, 66, 0])], [0.3, P({ lean: 10, dx: 9 }, [83.6, 53.6, 20], [47, 67, 4])], [0.42, P({ lean: 10, dx: 9.4 }, [84.6, 54, 19], [47, 67, 4])], [0.74, P({ lean: 0, dx: 4, turn: 0.76 }, [88, 37, -38], [43, 68, -6])]] },
        /** A round at the stove: the pan is shaken on the fire while the spatula goes in under the food, then it is lifted, pushed forward with its far lip down and pulled back with a flick, which throws the food (toss) for the pan to catch again (the first of at) */
        cooking: { beat: 2000, at: [0.84, 0.2], toss: 0.575, lag: 0.7, keys: [ // the spatula keeps level all the way round: it waits above the near rim, clear of the handle, and goes in under the food from there
            [0, P({ lean: 4, dx: 5.6, yaw: 0.4 }, [75.4, 52, 8], PAN)], [0.08, P({ lean: 3, dx: 5, yaw: 0.4 }, [75, 51.6, 10], PAN)],
            [0.2, P({ lean: 6, dx: 7, yaw: 0.36 }, [87.6, 55, 13], [68.6, 60.7, 0])], [0.28, P({ lean: 3.4, dx: 5.4, yaw: 0.38 }, [83.4, 54, 13], [65.6, 60.7, 0])],
            [0.36, P({ lean: 6, dx: 7, yaw: 0.36 }, [87.6, 55, 13], [68.6, 60.5, 0])], [0.45, P({ lean: 3.6, dx: 5.6, yaw: 0.4 }, [77, 49.2, 5], [66.6, 59.4, 0])],
            [0.53, P({ lean: 8, dx: 8.6, dy: 1.4, sq: 0.97, yaw: 0.45 }, [80.4, 46.8, 5], [71.6, 57.4, 6])], [0.62, P({ lean: -2, dx: 3.4, dy: -1.6, sq: 1.03, yaw: 0.35 }, [74.6, 45, 2], [64.4, 57.4, -11])],
            [0.72, P({ lean: 2, dx: 4.6, yaw: 0.38 }, [74.8, 46.8, 2], [66, 57.4, -3])], [0.84, P({ lean: 3, dx: 5.2, dy: -0.4, sq: 1.01, yaw: 0.4 }, [75, 48.4, 2], [66.4, 57.6, 0])],
            [0.9, P({ lean: 6, dx: 6.6, dy: 1.4, sq: 0.97, yaw: 0.4 }, [76, 51.4, 8], PAN)]] },
        brewing: { beat: 2600, at: [0.13, 0.62], lag: 1, pour: [0.1, 0.56], keys: [
            [0, P({ lean: 2, dx: 5 }, [80.6, 43, 4], [42, 66])], [0.12, P({ lean: 5, dx: 7 }, [84.6, 37, 32], [42, 66])], [0.42, P({ lean: -2, dx: 6, dy: -2.6, sq: 1.03 }, [82.6, 23, 34], [44, 65])],
            [0.55, P({ lean: 4, dx: 6.4 }, [84.4, 34, 32], [42, 66])], [0.66, P({ lean: 3, dx: 5 }, [79.6, 44, 0], [41, 66.5])], [0.84, P({ lean: 0, dx: 4 }, [79, 45, 4], [43, 66])]] },
        alchemy: {
            beat: 1900, at: [0.3, 0.8], read: [0.36, 0.74], // read: when the eyes are on the book
            keys: [
                [0, W(H(82, 44, 0, { lean: 3, dx: 5, glow: 1 }))], [0.3, W(H(88, 50, 0, { lean: 7, dx: 7, glow: 1 }))],
                [0.42, W(H(87, 55, 0, { lean: 5, dx: 6, glow: 1, turn: -0.5 }))], [0.64, W(H(84, 60, 0, { lean: 4, dx: 5.6, glow: 1, turn: -0.5 }))], [0.82, W(H(78, 52, 0, { lean: 3, dx: 5, glow: 1 }))]
            ].map(([t, k]) => { const q = P(k, [84, 50, 0], PAGE); return [t, Object.assign({}, k, { la: q.la, lr: q.lr, od: q.od })]; })
        },
        enhancing: { beat: 1700, at: [0.5], lag: 0.8, keys: [
            [0, P({ lean: 1, dx: 4.4, yaw: 0.94 }, [83, 51.4, -7])], [0.3, P({ lean: 6, dx: 7, dy: 0.8, sq: 0.985, yaw: 0.98 }, [87, 49.6, 0])],
            [0.55, P({ lean: 7.5, dx: 8, dy: 1.2, sq: 0.98, yaw: 0.98 }, [87.6, 47.6, 5])],
            [0.8, P({ lean: 3.4, dx: 5.8, dy: 0.2, yaw: 0.94 }, [84.6, 48.6, 0])]
        ] },
    };
    CYCLES.foraging.keys = CYCLES.foraging.vary[0];
    /** The cuts go along the piece and back again, two blows at either end */
    const carve = (cuts) => { // cuts: how much further than the first one, and how high. The butt stays where the mallet comes down, clear of the chin: on flat things the chisel stands steeper, on thick ones it lies lower, and further out if that is not enough
        const C = TOOLS.chisel, long = Math.hypot(C.tip[0] - C.butt[0], C.tip[1] - C.butt[1]) * (C.s / 50), y = cuts[1][1], w = clamp(Math.asin(clamp((y - 52) / long)) / RAD, 38, 54), x = 80.6 + Math.max(0, 52 - y + long * Math.sin(w * RAD)) * 0.5 + long * Math.cos(w * RAD);
        const [a, b, c] = CARVE(cuts.map((q) => [x + q[0], q[1]]), w); CYCLES.crafting.vary = [a, a, b, c, c, b]; CYCLES.crafting.keys = a;
    };
    carve([[0, 72], [2, 72], [4, 72]]);
    for (const [n, at] of [['pot', [79, 50, 3]], ['enhancer', [80, 57, -12]]]) { const q = P({}, at); TOOLS[n].rest = { ra: q.ra, rr: q.rr, wd: q.wd }; } // at rest these two are not held up like something with a handle
    { const b = { lean: 3, dx: 5, yaw: 0.4 }, q = P(b, [76, 52, 8], PAN); TOOLS.spatula.rest = Object.assign({ ra: q.ra, rr: q.rr, wd: q.wd }, b); Object.assign(AIDS.pan.idle, { la: q.la, lr: q.lr }); } // the cook stays at the stove, the pan on the fire and the spatula at its rim
    STANCE.tool = { idle: { ra: 40, wd: -58, la: 128, lr: 0.9 }, ready: { ra: 40, wd: -58 } };
    STANCE2.tool = { idle: { ra: 52, rr: 0.8, wd: -56 }, ready: { ra: 52, rr: 0.8, wd: -56 } };
    SPREAD.tool = 11;
    COLORS.coffee = ['#ffffff', '#e9c39a', '#a56a3c', '#6b3f22'];
    COLORS.tea = ['#ffffff', '#ffe3a1', '#e3a03c', '#a86a1f'];
    COLORS.milk = ['#ffffff', '#f7f3ff', '#d9e2ff', '#9fb0e0'];
    COLORS.wood = ['#fff1d6', '#f0c98a', '#c08a4c', '#7a4f28'];
    COLORS.ember = ['#ffffff', '#ffe28a', '#ff9a2e', '#d1481c'];
    COLORS.rose = ['#ffffff', '#ffd3e2', '#ff7fa8', '#c93d6e'];

    /** tool: the kind of tool, held: false when it stands at the station instead, aid: what the other hand has, station: what the work is done at */
    const SKILLS = {
        milking: { tool: 'brush', aid: 'pail' }, foraging: { tool: 'shears', aid: 'basket' }, woodcutting: { tool: 'hatchet', two: true, z: 1.22 },
        cheesesmithing: { tool: 'hammer', aid: 'tongs', station: 'anvil', z: 0.75 }, crafting: { tool: 'chisel', aid: 'mallet', station: 'bench', z: 0.86 }, tailoring: { tool: 'needle', aid: 'spool', station: 'table' },
        cooking: { tool: 'spatula', aid: 'pan', station: 'stove', z: 0.74 }, brewing: { tool: 'pot', aid: 'towel', station: 'bar', z: 0.88 }, alchemy: { tool: 'alembic', aid: 'book', station: 'burner', held: false },
        enhancing: { tool: 'enhancer', station: 'altar', two: true },
    };
    const TITLES = {
        milking: ['milking', '挤奶'], foraging: ['foraging', '采摘', '采集'], woodcutting: ['woodcutting', '伐木'], cheesesmithing: ['cheesesmithing', '奶酪锻造'], crafting: ['crafting', '制作'],
        tailoring: ['tailoring', '缝纫'], cooking: ['cooking', '烹饪'], brewing: ['brewing', '冲泡', '酿造'], alchemy: ['alchemy', '炼金'], enhancing: ['enhancing', '强化'],
    };

    /** What stands on the right: an animal, a tree, a bush or a place to work. It moves the way an enemy does, and may carry the piece being worked on */
    const PUT_V = new Float32Array(20), PUT_I = [0, 1, 2, 1, 3, 2];
    class Prop extends Beast {
        moves() { return true; }
        show(art, solid) { if (this.shown === art) return; this.shown = art; this.solid = !!solid; this.born = solid || !this.art ? -1e9 : performance.now(); this.knock.x = this.tip.x = this.wob.x = this.press.x = 0; this.wear(art); }
        /** Lay a picture on it: x, y: its middle, s: its size, in the units of the thing itself. o: rot, sx, sy, from, to (which rows, or which columns with side), tint, show, melt, fade: [how solid it is at from, at to] */
        put(img, x, y, s, o = {}) {
            const c = Math.cos(o.rot || 0), n = Math.sin(o.rot || 0), w = (s / 2) * (o.sx || 1), h = (s / 2) * (o.sy || 1), a = o.from || 0, b = o.to === undefined ? 1 : o.to, m = this.m, d = this.dpr; if (!img || b <= a) return;
            for (let i = 0; i < 4; i++) {
                const e = i & 1, f = i >> 1, u = !o.side ? e : e ? b : a, v = o.side ? f : f ? b : a, X = (u * 2 - 1) * w, Y = (v * 2 - 1) * h,
                    px = x + X * c - Y * n, py = y + X * n + Y * c;
                PUT_V[i * 5] = (m[0] * px + m[2] * py + m[4]) * d;
                PUT_V[i * 5 + 1] = (m[1] * px + m[3] * py + m[5]) * d;
                PUT_V[i * 5 + 2] = u;
                PUT_V[i * 5 + 3] = v;
                PUT_V[i * 5 + 4] = o.fade ? o.fade[e] : 1;
            }
            Ink.mesh(img, PUT_V, 4, PUT_I, o);
        }
        ink(now, dpr) { this.dpr = dpr; this.lights = null; super.ink(now, dpr); if (this.live && this.extra) this.extra(now); }
    }

    const Work = (() => {
        const TITLE = ['GatheringProductionSkillPanel_title', 'AlchemyPanel_title', 'EnhancingPanel_title'].map((s) => `[class*="${s}"]`).join(',');
        const parse = (hash) => { const p = String(hash || '').split('::'); return { id: tail(p[2]), level: parseInt(p[3], 10) || 0 }; };
        const { box, words, count, Meter, figures, inked } = UI, K = FX.kit;
        const actions = new Map(), hauls = new Map(), xpAt = {}, names = new Map(), bush = {}; // actions: id → the server's row; hauls: what each action has brought in so far
        let root = null, ui = null, page = '', skill = null, shownKey = '', before = 0, started = 0, period = 0, pace = {}, piece = null, bump = -1e9,
            fresh = -1e9, ends = null, ended = 0, notched = 0, turnNo = 0, lately = null, poured = [-1e9, -1e9], wet = -1e9, surge = -1e9,
            level = null, idleKey = '', hold = 0, follows = 0, running = null, painted = '', busy = 0, seats = null, gap = null, bite = null,
            flare = null, grown = [], usual = null, flow = 0, streamed = 0, last = 0, loaded = 0, sure = true, asked = 0;
        const worker = { isPlayer: true, name: '', hp: 1, real: 1, status: {}, stats: {}, style: 'work', interval: 0, prepAt: 0, next: '', auto: true, stunned: false, element: null };
        const target = { isPlayer: false, name: '', hrid: '', hp: 1, real: 1, status: {}, stats: {}, interval: 0, prepAt: 0, next: '', auto: true, stunned: false };
        worker.actor = new Puppet(worker); target.actor = new Prop(target); worker.actor.z = 1;
        const units = [target, worker], me1 = worker.actor, it = target.actor;

        const split = (hrid) => { const p = String(hrid || '').split('/'); return { skill: p[2] || '', id: p[3] || '' }; };
        /** The action that last reported in is the one running; until one has, the head of the queue */
        const current = () => actions.get(running) || [...actions.values()].filter((a) => !a.isDone).sort((a, b) => (a.ordinal || 0) - (b.ordinal || 0))[0] || null;
        const doing = () => { const a = current(); return a && split(a.actionHrid).skill === skill ? a : null; };
        const hrefOf = (u) => u.getAttribute('href') || u.getAttribute('xlink:href') || '';
        /** The game's own wording for an action or item, from its tile on the page; else its id in words */
        function nameOf(id) {
            if (!id) return ''; const key = id + isZH; if (names.has(key)) return names.get(key);
            for (const tile of $$('[class*="SkillAction_skillAction"]')) { const n = $('[class*="SkillAction_name"]', tile), u = $('[class*="SkillAction_icon"] use', tile); if (n && u && hrefOf(u).endsWith('#' + id)) { names.set(key, n.textContent.trim()); return names.get(key); } }
            for (const u of $$(`svg[aria-label] use[href$="#${id}"]`)) { const n = /items_sprite/.test(hrefOf(u)) && u.closest('svg').getAttribute('aria-label').trim(); if (n) { names.set(key, n); return n; } } // every picture of an item carries its name
            return words(id);
        }

        /** Which skill page is open? The panel says it for some, the title or its icon for the rest */
        function pageSkill(title) {
            if (title.matches('[class*="AlchemyPanel"]')) return 'alchemy';
            if (title.matches('[class*="EnhancingPanel"]')) return 'enhancing';
            const text = title.textContent.trim().toLowerCase();
            const hit = Object.keys(TITLES).find((k) => TITLES[k].some((n) => text === n || text.startsWith(n)));
            if (hit) return hit;
            for (const use of $$('use', title.parentElement).concat($$('[class*="NavigationBar_active"] use'))) { const id = hrefOf(use).split('#')[1]; if (SKILLS[id]) return id; }
            return null;
        }
        /** The scene for the open skill page, or null when there is none to show */
        function scene() {
            const title = cfg.work ? $$(TITLE).find((el) => el.offsetParent !== null || el.getClientRects().length) : null, sk = title && pageSkill(title);
            if (!sk || !Ink.ok) { leave(); return null; }
            if (!root) build();
            const under = near(title);
            if (!root.isConnected || root.parentElement !== under.parentElement) under.insertAdjacentElement('afterend', root);
            if (sk !== skill) { skill = sk; shownKey = idleKey = painted = me1.key = ''; me1.cyc = me1.rig = it.art = it.shown = null; ends = flare = gap = lately = null; it.extra = me1.topping = null; FX.wipe(); } // nobody is shown until they hold the right tool
            const lead = $('div,span', title); page = ((lead && lead.textContent) || title.textContent).trim();
            return root;
        }
        /** Stay below the title, never beside it */
        function near(title) {
            let n = title;
            for (let i = 0; i < 3 && n.parentElement; i++) { const s = getComputedStyle(n.parentElement); if (/flex/.test(s.display) && !/column/.test(s.flexDirection)) n = n.parentElement; else break; }
            return n;
        }
        function build() {
            const place = document.createElement('canvas'), spot = () => document.createElement('i'); place.className = 'mwan-place';
            ui = { place, pic: box('mwan-job-pic'), name: box('mwan-job-name'), sub: box('mwan-job-sub'), rate: box('mwan-job-rate'), left: box('mwan-job-left'), bar: new Meter('mwan-job-bar'), haul: box('mwan-haul'), me: spot(), it: spot() };
            ui.job = box('mwan-job', ui.pic, box('mwan-job-words', ui.name, ui.sub), ui.bar.el, ui.rate, ui.left);
            root = box('mwan-scene', place, ui.job, ui.haul, ui.me, ui.it); root.setAttribute('aria-hidden', 'true'); ui.me.hidden = ui.it.hidden = true;
        }
        function leave() { if (root && root.isConnected) root.remove(); if (!skill) return; me1.cyc = null; units.forEach((u) => u.actor.leave()); it.shown = null; skill = null; }
        function mount() {
            worker.name = me.name || ''; worker.avatar = me.avatar || ''; worker.outfit = me.outfit || ''; worker.work = skill;
            if (!worker.avatar) { // not sent yet: take it from the picture in the page header
                for (const [k, kind] of [['avatar', 'avatars_sprite'], ['outfit', 'avatar_outfits_sprite']]) { const u = $$('[class*="Header"] use').map(hrefOf).find((h) => h.includes('/' + kind + '.')); if (u) worker[k] = u.split('#')[1]; }
            }
            me1.el = ui.me; it.el = ui.it; me1.refresh(); dress(); tray();
        }
        /** What the worker holds: the skill's own tool, and something for the other hand */
        function look() {
            const s = SKILLS[skill], t = me.tools[skill], lv = Object.assign({}, me.gear.lv);
            delete lv.main_hand; delete lv.two_hand; delete lv.off_hand;
            if (t) lv.main_hand = t.lv;
            return { weapon: s.held === false ? null : t ? t.id : 'cheese_' + s.tool, off: null, aid: s.aid || null, two: !!s.two, tool: true, lv: cfg.glow !== 'off' ? lv : null };
        }
        /** What is being made. Its level stays whole when the name is too long for the card */
        const title = (name, lv) => { const t = name + '|' + (lv || ''); if (ui.name.dataset.t !== t) { ui.name.dataset.t = t; ui.name.replaceChildren(box('mwan-job-it', name), lv ? box('mwan-job-lv', '+' + lv) : ''); } };
        /** Set up whatever is being worked on */
        function dress() {
            if (performance.now() < hold) return; // let the last result play out
            const act = doing(), info = act && split(act.actionHrid), s = SKILLS[skill];
            let id = info && info.id, item = null;
            if (act && (skill === 'alchemy' || skill === 'enhancing')) { const h = parse(act.primaryItemHash); item = h.id; if (skill === 'enhancing') level = h.level; }
            else if (act) item = id;
            if (act) lately = { id, item, goods: skill === 'foraging' ? gathered(act) : null };
            else if (lately) ({ id, item } = lately); // it stays when the work is over
            else { // the page has just been opened and nothing of this kind is running: show the first thing on it, at rest
                const use = $$('[class*="SkillAction_"] use').map(hrefOf).find((h) => /actions_sprite|items_sprite/.test(h));
                id = use ? use.split('#')[1] : null; item = id;
            }
            const goods = skill === 'foraging' ? (lately ? lately.goods : [id]).slice(0, 4) : null, key = [skill, id, item, !!act, isZH, goods].join('|'), fits = nameOf(skill === 'enhancing' || skill === 'alchemy' ? item : id);
            title(!act ? T('Not running', '未进行') : fits, act && skill === 'enhancing' && level); root.classList.toggle('mwan-rest', !act);
            if (key === shownKey) return;
            shownKey = key; gap = null;
            if (act && idleKey !== act.actionHrid + act.primaryItemHash) {
                idleKey = act.actionHrid + act.primaryItemHash;
                usual = null;
                if (performance.now() > follows + 500)
                    started = performance.now(); /* one that was waiting has been running since the last one ended */
                sure = started - loaded > 1500;
                period = told() || pace[act.actionHrid] || GameData.actionMs(act.actionHrid) || 6000;
                plan();
            }
            if (!act) me1.cyc = null;
            const gather = /^(milking|woodcutting|foraging)$/.test(skill), pic = act ? Sprites.icon(gather ? 'actions' : 'items', gather ? id : cleanId(item || id)) : Sprites.icon('skills', skill); ui.pic.replaceChildren(...(pic ? [pic] : []));
            if (!piece || piece.id !== (s.station ? item : id)) piece = it.extra = me1.topping = null; // the same one just stays where it is
            const mine = () => shownKey === key;
            if (s.station) {
                if (s.held === false) Sprites.get('items', cleanId((me.tools[skill] || {}).id || 'cheese_' + s.tool), 320).catch(() => null).then((art) => { if (mine()) it.show(station(s.station, art), true); }); else it.show(bush[skill] || (bush[skill] = station(s.station)), true);
                if (item)
                    Sprites.get('items', cleanId(item), 256).catch(() => null).then((art) => {
                        if (mine() && art) {
                            piece = prepare(art, item);
                            if (piece.cuts) carving(); else if (piece.crest) settle();
                            it.extra = PIECES[skill] || null;
                            if (skill === 'cooking') me1.topping = food;
                            if (skill === 'brewing')
                                piece.theme = /coffee/.test(item) ? COLORS.coffee : /ultra/.test(item) ? COLORS.rose : COLORS.tea;
                        }
                    });
            } else if (skill === 'foraging') {
                it.show(bush.foraging || (bush.foraging = bushArt()), false);
                Promise.all(goods.map((g) => Sprites.get('items', cleanId(g), 96).catch(() => null))).then((arts) => {
                    const have = arts.filter(Boolean);
                    if (!mine()) return;
                    piece = have.length ? { id, arts: have } : null;
                    grown = GROWS.map((g, i) => ({ at: -1e9, k: i }));
                    it.extra = PIECES.foraging;
                });
            } else if (id) Sprites.get('actions', id, 320).catch(() => null).then((art) => { if (mine() && art) { it.show(art, false); if (skill === 'woodcutting') { piece = timber(art, id); it.extra = PIECES.woodcutting; } else piece = { id, art }; } });
        }
        /** What a gathering spot gives: from the game's rules, else what has come out of it so far */
        const gathered = (act) => {
            const known = GameData.drops(act.actionHrid), h = hauls.get(act.actionHrid),
                seenHere = h ? [...h.items.keys()].filter((i) => !RARE.test(i)) : [], id = split(act.actionHrid).id;
            return known.length ? known : seenHere.length ? seenHere : [GameData.output(act.actionHrid) || id];
        };
        /** The art of the piece and the colours it brings along */
        function prepare(art, id) {
            const pal = palette(art),
                light = 'rgb(' + (pal.main.match(/\d+/g) || [200, 200, 200]).map((v) => Math.round(lerp(+v, 255, 0.55))).join(',') + ')';
            const flat = skill === 'crafting' ? onBench(art, id) : skill === 'cheesesmithing' ? laidFlat(art, /crossbow/.test(id) ? 0.2 : /lumber$/.test(id) && 0.8)
                : /_fabric$|_leather$/.test(id) ? laidFlat(art, 0.6) : { art, k: 1 };
            return Object.assign(
                { id, theme: ['#ffffff', light, pal.main, pal.dark], halo: null, haloLv: -1, shape: shapeOf(flat.art) }, flat,
                skill === 'crafting' ? { cuts: ridgeOf(flat.art, 0.26) } : skill !== 'cheesesmithing' ? {} : flat.long ? { crest: crestOf(flat.art, 0.52, 0.64) } : { k: 0.72, crest: crestOf(flat.art) }
            );
        }
        /** The strokes at the anvil for the piece that lies there: the hammer's face comes to rest on its highest place */
        function settle() {
            const [, py, ps] = lies(), top = py + ((piece.crest[1] - 50) / 100) * ps, t = TOOLS.hammer,
                face = Math.sin(
                    Math.atan2(t.tip[1] - t.g[1], t.tip[0] - t.g[0]) - t.n * RAD
                ) * Math.hypot(t.tip[0] - t.g[0], t.tip[1] - t.g[1]) * (t.s / 50);
            CYCLES.cheesesmithing.keys = SMITH(clamp(97 - (97.5 - top) * SKILLS.cheesesmithing.z - face + 0.7, 36, 62));
            if (me1.cyc && me1.cyc.of === skill) me1.recut(CYCLES.cheesesmithing.keys);
        }
        /** The strokes at the bench for the piece that lies there: every cut is set down on its surface */
        function carving() {
            const [px, py, ps] = lies(), z = SKILLS.crafting.z, x0 = piece.cuts[0][0];
            piece.crest = piece.cuts[0]; // where the first cut is comes to lie under the edge, see arrange
            carve(piece.cuts.map(([x, y]) => [((x - x0) / 100) * ps * z, 97 - (97.5 - (py + ((y - 50) / 100) * ps)) * z + 0.6]));
            if (me1.cyc && me1.cyc.of === skill) me1.recut(CYCLES.crafting.keys);
        }
        /** A tree with the colours of its own wood, taken from the log it gives */
        function timber(art, id) { const t = prepare(art, id), log = id.replace(/_?tree$/, ''); t.wood = COLORS.wood; Sprites.get('items', log ? log + '_log' : 'log', 96).catch(() => null).then((cv) => { if (cv) t.wood = woodOf(cv); }); return t; }
        function haloFor(lv) {
            if (piece.haloLv !== lv) {
                piece.haloLv = lv;
                piece.halo = lightOf(piece.art, lv, 44);
            }
            return piece.halo;
        }
        const progress = (now) => (doing() && period ? clamp((now - started) / period) : 0);
        const kickOf = (now) => Math.max(0, 1 - (now - bump) / 240);
        /** A new piece pops up where the last one was */
        const birth = (now) => { const q = clamp((now - fresh - 120) / 280); return q >= 1 ? 1 : q <= 0 ? 0 : K.outBack(q); };

        // ── where everybody stands ──
        const slim = () => root.clientWidth < 48 * rem(); /* less than that, and the card would lie on the worker's face */ const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        /** The far side of the tool, in body units, as it meets the work */
        function meets() {
            const w = CYCLES[skill], a = me1; if (!a.rig || a.rig.offDef && a.rig.offDef.aid !== SKILLS[skill].aid) return null;
            const i = skill === 'cooking' ? 0 : w.keys.findIndex((k) => k[0] >= w.at[0] - 0.09), S = a.solve(Object.assign({ hip: 0, tilt: 0, tw: 0 }, a.fit(a.idlePose(), w.keys[Math.max(0, i)][1], 'work'))), off = a.rig.offDef;
            if (skill === 'cooking') return [S.L.palm[0] + (off.over[0] - off.g[0]) * (off.s / 50), S.L.palm[1]];
            if (skill === 'alchemy') return [S.R.palm[0] + 15, S.R.palm[1]];
            return a.tipOf(S);
        }
        function arrange() {
            // high: the room below the card, where that lies above them
            const s = SKILLS[skill], small = slim(), h = root.clientHeight, w = root.clientWidth, em = rem(),
                ground = Stage.pad + h * (small ? 0.92 : 0.905), high = small ? ground - Stage.pad - ui.job.offsetTop - ui.job.offsetHeight - 1 : 1e9;
            const beside = small ? 0 : (0.5 + Math.max(16, Math.min(24, (0.34 * w) / em))) * em + 6,
                tray = small && cfg.drops !== false ? 4.875 * em + 3 : 3, wide = gap && gap.right ? gap.right : 170,
                U = Math.min(h * (small ? 0.0061 : 0.0079), high / 97, (w - beside - 4) / (wide - 18));
            let z = s.z || (skill === 'milking' ? 0.98 : skill === 'foraging' ? 0.94 : 1);
            if (small && skill === 'woodcutting') z = Math.min(z, high / U / (it.shape.bottom - it.shape.top)); // the crown stays in sight
            if (gap === null || gap.of !== it.shape || gap.piece !== piece || Math.abs((gap.z || z) - z) > 0.001) {
                const tip = meets(); if (!tip || !it.art) { if (gap === null) gap = { v: 76, of: null }; } else {
                    const base = skill === 'milking' ? 100 : skill === 'woodcutting' ? it.shape.bottom : 97.5, y = base - (97 - tip[1]) / z; let hx, cut = null; // y: the height at which they meet, in the units of the thing
                    if (s.station) {
                        const S = STATIONS[s.station];
                        hx = S.hit[0];
                        if (S.edge && piece) {
                            const [px, py, ps] = lies(), sh = piece.shape, row = clamp(((y - py) / ps) * 100 + 50, sh.top + 2, sh.bottom - 2);
                            hx = piece.crest ? px + ((piece.crest[0] - 50) / 100) * ps : px + ((sh.mid(row) - sh.half(row) - 50) / 100) * ps + S.edge;
                        }
                    }
                    else if (skill === 'woodcutting') { const [a, b] = trunkAt(it.art, y); cut = { x: a, y, w: b - a }; hx = a + Math.min(4.6, (b - a) * 0.42); }
                    else { const sh = it.shape, row = clamp(y, sh.top + 2, base - 1); hx = sh.mid(row) - sh.half(row) + (skill === 'foraging' ? 9 : 5); }
                    const v = clamp(tip[0] - hx * z, skill === 'woodcutting' ? 16 : 34, 120), sh = it.shape; let far = 0; for (let q = sh.top; q <= sh.bottom; q += 4) far = Math.max(far, sh.mid(q) + sh.half(q)); gap = { v, of: sh, piece, cut, y, z, right: v + far * z };
                }
            }
            // clear of the card on the left, and on a phone of the tray on the right
            const base = skill === 'milking' ? 100 : skill === 'woodcutting' ? it.shape.bottom : 97.5,
                mid = (38 + gap.v + (skill === 'woodcutting' ? 50 : 56) * z) / 2,
                x0 = Stage.pad + w / 2 + (small ? 0 : clamp((w - 560) * 0.045, 0, 18)) - mid * U,
                x = Math.max(
                    Math.min(x0, Stage.pad + w - tray - (gap.right || 0) * U), Math.min(x0, Stage.pad + 4 - 12 * U),
                    small ? -1e9 : Stage.pad + beside - 18 * U
                );
            seats = { me: { x: x - M * U, y: ground - (97 + M) * U, w: BOX * U, h: BOX * U }, it: { x: x + gap.v * U, y: ground - base * z * U, w: 100 * z * U, h: 100 * z * U }, U, ground, w, h, small };
            seats.mid = (seats.it.x + seats.it.w * (s.station ? STATIONS[s.station].at[0] / 100 : 0.5) - Stage.pad - w / 2) / (h / 100);
        }
        const seat = (u) => (seats ? Object.assign({}, u === worker ? seats.me : seats.it) : null);
        function scenery() {
            const d = Math.min(window.devicePixelRatio || 1, 2), key = cfg.scenery === false ? 'plain' : [skill, seats.w, seats.h, d, Math.round(seats.mid), seats.small].join(); if (key === painted) return; painted = key;
            root.dataset.place = key === 'plain' ? 'plain' : skill; if (key !== 'plain') PLACES.paint(ui.place, skill, seats.w, seats.h, d, seats.mid, seats.small);
        }

        // ── the piece, as it takes shape ──
        const bed = () => STATIONS[SKILLS[skill].station], big = () => bed().size, SEAM = 40; // SEAM: where on the table the needle goes in; the cloth is fed past it
        const side = (row, right) => { const sh = piece.shape; return sh.mid(row) + (right ? 1 : -1) * sh.half(row); };
        /** How far along the piece the finished part reaches, 0..1 of its picture */
        const reached = (p) => {
            const row = skill === 'tailoring' ? seamRow() : null, sh = piece.shape;
            let a = 100, b = 0;
            if (row !== null) { a = side(row); b = side(row, true); } else
                for (let y = sh.top; y <= sh.bottom; y += 4) { a = Math.min(a, side(y)); b = Math.max(b, side(y, true)); }
            return lerp(a, b, p) / 100;
        };
        const seamRow = () => { const S = bed(), sh = piece.shape; return clamp((((gap && gap.y) || 62) - S.top) / S.size * 100 + sh.bottom, sh.top + 6, sh.bottom - 5); };
        /** Where the piece lies: the middle of its picture and how big that is. It rests on top of the station unless it has a place of its own there */
        const lies = () => {
            const S = bed(), s = S.size * ((piece && piece.k) || 1);
            return S.top === undefined || !piece ? [S.at[0], S.at[1], s] : [
                skill === 'tailoring' ? SEAM - (reached(doing() ? progress(performance.now()) : 0.5) - 0.5) * s : S.at[0],
                S.top - ((piece.shape.bottom - 50) / 100) * s, s
            ];
        };
        /** The middle of what we see of it */
        const at = () => { const S = bed(); if (S.top === undefined) return S.at; if (!piece) return [S.at[0], S.top - 14]; const [x, y, s] = lies(), sh = piece.shape; return [x + ((sh.mid((sh.top + sh.bottom) / 2) - 50) / 100) * s, y + (((sh.top + sh.bottom) / 2 - 50) / 100) * s]; };
        const glare = (now) => { if (!flare) return null; const q = (now - flare.t) / flare.ms; if (q >= 1) { flare = null; return null; } return [...flare.col, flare.k * (1 - q)]; };
        /** The piece where it lies, at its size for now: a new one grows up from where it stands */
        const placed = (now) => { const k = birth(now), [x, y, s] = lies(); return k <= 0 ? null : [x, y + ((s * (1 - k)) * (piece.shape.bottom - 50)) / 100, s * k]; };
        /** The unfinished piece with the finished part spreading over it: upwards, or from the left with along */
        function growing(now, p, raw, along, dx = 0) {
            const q = placed(now); if (!q) return; const [x, y, s] = q, X = x + dx, f = along ? (p >= 1 ? 1 : p <= 0 ? 0 : reached(p)) : 1 - p, o = along ? { side: true } : {}, G = glare(now);
            if (p < 1) it.put(piece.art, X, y, s, Object.assign({}, o, { tint: raw }, along ? { from: f } : { to: f })); if (p > 0) it.put(piece.art, X, y, s, Object.assign({}, o, { tint: G }, along ? { to: f } : { from: f }));
            if (p > 0.02 && p < 0.98) it.put(piece.art, X, y, s, Object.assign({}, o, { from: Math.max(0, f - 0.016), to: Math.min(1, f + 0.016), tint: [1, 1, 1, 0.85] }));
        }
        const RAW = [0.6, 0.42, 0.25, 0.93], FADE = [0, 1], PIECES = {
            /** Every blow leaves the cut a little deeper */
            woodcutting(now) {
                const g = gap && gap.cut;
                if (!g || !piece || !piece.wood || !doing() || notched <= 0) return;
                const s = g.w * lerp(0.42, 0.78, notched) * 1.08, h = clamp(11 / s, 0.62, 1.1), x = g.x + s * 0.46, y = g.y - 0.6;
                if (!bite || bite.of !== piece || bite.wood !== piece.wood || Math.abs(bite.s - s) > 0.05 || bite.x !== g.x)
                    bite = { of: piece, wood: piece.wood, s, x: g.x, art: notchIn(piece.wood, it.art, x, y, s, s * h) };
                it.put(bite.art, x, y, s, { sy: h });
            },
            cheesesmithing(now) {
                const q = placed(now);
                if (!q) return;
                const [x, y, s] = q, on = !!doing(), p = on ? progress(now) : 1, k = kickOf(now), heat = on ? clamp(1.12 - p * 1.12) : 0,
                    tint = heat > 0.01 ? [
                        1, lerp(0.44, 0.86, heat * 0.55 + k * 0.45), lerp(0.1, 0.5, k * 0.7 + heat * 0.12), clamp(heat * 1.15 + k * 0.25, 0, 0.94)
                    ] : null;
                it.put(piece.art, x, y + k * 0.6, s, { sy: 1 - 0.1 * k, sx: 1 + (piece.long ? 0.02 : 0.05) * k, tint: glare(now) || tint });
            },
            /** Bare wood that takes on its colours from the far end. They fade out well before the chisel's edge: what lies under that stays wood until it is done, or it would look like a part of the tool. Then all of it is seen finished, just before the next one comes */
            crafting(now) {
                const last = now - fresh < 120, q = last ? lies() : placed(now), p = progress(now), k = kickOf(now); if (!q) return; const [x, y, s] = q, X = x + k * 0.8 + Math.sin(now * 0.09) * k * 0.7, G = glare(now); if (last || !doing()) { it.put(piece.art, X, y, s, { tint: G }); return; }
                const f = lerp(1, piece.cuts[2][0] / 100 + 0.09, p), g = Math.min(1, f + 0.13); it.put(piece.art, X, y, s, { tint: G || RAW });
                if (f < 1) it.put(piece.art, X, y, s, { side: true, tint: G, from: f, to: g, fade: FADE }); if (g < 1) it.put(piece.art, X, y, s, { side: true, tint: G, from: g });
            },
            tailoring(now) { growing(now, doing() ? progress(now) : 1, [0.8, 0.77, 0.93, 0.9], true); },
            brewing(now) { const [x, y] = at(), on = !!doing(), p = on ? progress(now) : 1, k = birth(now); if (k > 0) it.put(piece.art, x, y + (big() * (1 - k)) / 2, big() * k, { tint: on ? [0.75, 0.79, 0.93, 0.62 * (1 - smooth(clamp(p * 1.15)))] : null }); },
            alchemy(now) {
                const on = !!doing(), p = progress(now), [x, y0] = at(), y = y0 + Math.sin(now * 0.0026) * 1.6, k = birth(now),
                    melt = on ? smooth(ramp(p, 0.25, 1)) * 0.9 : 0;
                if (k > 0)
                    it.put(
                        piece.art, x, y, big() * k * (1 - melt * 0.16),
                        { rot: on ? Math.sin(now * 0.004) * 0.12 : 0, melt: melt > 0.01 ? melt : 0, grain: 6, rim: [0.85, 0.72, 1], show: 1 }
                    );
            },
            enhancing(now) {
                const on = !!doing(), p = progress(now), [x, y0] = at(), lift = Math.sin(now * 0.0024) * 1.4 - kickOf(now) * 5, y = y0 + lift,
                    s = big(), lv = level || 0, halo = cfg.glow === 'off' ? null : haloFor(lv), e = ends && now - ended < ends.ms ? ends : null,
                    f = e ? (now - ended) / e.ms : 1,
                    shiver = (e && e.bad ? Math.sin(now * 0.09) * 3.2 * (1 - f) : 0) + (on ? Math.sin(now * 0.07) * 0.32 * p * p : 0);
                const lay = (img, k, show, o) => { if (show > 0.01) it.put(img, x + shiver, y, s * k, Object.assign({ show }, o)); }, shiny = halo ? glowPower() * Shine.breath(halo, now, 0) : 0, [i, q, j, f1] = halo ? Shine.turns(halo, now) : [], wide = 1 + SPARE / 25;
                if (halo) {
                    const more = shiny * Shine.beat(halo, now, 0); lay(halo.frames[i], wide, shiny * q); lay(halo.frames[j], wide, shiny * f1); lay(halo.frames[i], wide, more);
                    const m = it.m, d = it.dpr, k = s / 50, spot = ([u, v]) => { const px = x + shiver + (u - 25) * k, py = y + (v - 25) * k; return [(m[0] * px + m[2] * py + m[4]) * d, (m[1] * px + m[3] * py + m[5]) * d]; };
                    Shine.behind(halo, spot, Math.hypot(m[0], m[1]) * d * 0.8, now, now, glowPower()); it.lights = [[halo, spot, d]];
                }
                me1.below = Ink.here; if (halo && halo.lines) { lay(halo.lines[i], wide, glowPower() * q); lay(halo.lines[j], wide, glowPower() * f1); } // the light of the tool stays under the piece
                it.put(piece.art, x + shiver, y, s, { tint: glare(now) || (on ? [1, 1, 1, clamp(p * p * 0.42) * (0.8 + 0.2 * Math.sin(now * 0.03))] : null) });
                if (halo) {
                    lay(halo.rims[i], 1, Shine.inner(halo) * shiny); const g = Shine.gleam(halo, now), to = g * 1.3 - 0.15;
                    if (g >= 0) for (const [a, b, fade] of [[to - 0.16, to, [0, 1]], [to, to + 0.16, [1, 0]]]) if (a > 0 && b < 1) lay(piece.art, 1, clamp(0.4 + 0.45 * halo.tier.k), { side: true, from: a, to: b, fade, tint: [1, 1, 1, Shine.GLEAM] });
                }
            },
            foraging(now) {
                if (piece && piece.arts)
                    for (const g of grown) {
                        const [x, y, s] = GROWS[g.k], art = piece.arts[g.k % piece.arts.length], q = clamp((now - g.at - 700) / 900),
                            k = g.at < 0 ? 1 : q <= 0 ? 0 : K.outBack(q);
                        if (k > 0.02) it.put(art, x, y, s * k, { rot: Math.sin(now * 0.0013 + g.k * 2) * 0.07 });
                    }
            },
        };
        /** The middle of the pan as it is held just now, x along its floor from there, y up from it, in body units */
        const dish = (x = 0, y = 0) => {
            const q = me1.joints.L.palm, d = AIDS.pan, k = d.s / 50, a = me1.p.od * RAD, c = Math.cos(a), s = Math.sin(a), X = (d.over[0] - d.g[0]) * k + x, Y = (d.over[1] - d.g[1]) * k - y;
            return [q[0] + X * c - Y * s, q[1] + X * s + Y * c];
        };
        const inPan = (x, y) => me1.point(...dish(x, y));
        const HOP = 15, air = { on: false, was: null, t0: 0, ms: 1, x: 0, y: 0, a: 0, lag: null, seen: 0 }; // HOP: how high the food is thrown, air: its way through the air, and how far it trails the pan
        /**
         * Whatever is in the pan. It lies there and goes wherever the pan goes, sliding a little; the flick throws it, it turns over once on
         * its way, its underside to us at the top of the arc, and comes down where the pan is by then.
         */
        function food(draw, now) {
            const k = birth(now); if (!piece || !me1.joints || k <= 0) { air.on = false; return; }
            const { at: [land, push], toss } = CYCLES.cooking, on = !!doing(), f = phase(), free = on && me1.cyc && !me1.body.track && me1.cycW > 0.9, dt = clamp((now - air.seen) / 1000, 0, 0.1), sh = piece.shape, s = 23 * k; air.seen = now;
            if (free && air.was !== null && air.was < toss && f >= toss && f < land && k >= 1) { const [x, y] = air.last; Object.assign(air, { on: true, x, y, a: air.turn, ms: (land - toss) * me1.cyc.beat }); }
            air.was = free ? f : null;
            let q = 1; if (air.on) { if (free && f >= toss) { q = (f - toss) / (land - toss); air.t0 = me1.t - q * air.ms; } else q = (me1.t - air.t0) / air.ms; if (q >= 1 || k < 1) air.on = false; }
            const [px] = dish(); air.lag = air.lag === null || Math.abs(air.lag - px) > 12 ? px : air.lag + (px - air.lag) * Math.min(1, dt * 9);
            const near = (a, w) => (free ? smooth(clamp(1 - Math.abs(f - a) / w)) : 0), pry = Math.max(near(push, 0.07), near(push + 0.16, 0.07)), press = near(land + 0.03, 0.05), a = me1.p.od * RAD,
                mid = ((sh.top + sh.bottom) / 2 - 50) / 100, half = (sh.bottom - sh.top) / 200, sy = 1 - press * 0.14, slide = clamp(air.lag - px, -3, 3) + 2 + pry * 1.4,
                raw = on ? 0.62 * (1 - smooth(progress(now))) : 0, G = glare(now), skin = G || (raw > 0.01 ? [0.98, 0.93, 0.86, raw] : null);
            /** Its middle, not that of its picture, at x, y. c: how much of its height is seen, less than nothing from below */
            const lay = (x, y, r, c, tint, low) => draw(piece.art, x + Math.sin(r) * mid * s * c, y - Math.cos(r) * mid * s * c, s, { rot: r, sy: c, tint, low });
            const toast = (x, y, r, c, k) => { if (k > 0.02 && !G) { SEAR[3] = k; lay(x, y, r, c, SEAR, sh.bottom); } }; // where it lay on the pan it is browned, in the air as in the pan: nothing changes colour on the way
            let [x, y] = dish(slide, half * s * sy - 1.6 + pry * 0.8); const r = a + pry * 0.1;
            if (!air.on) { air.last = [x, y]; air.turn = r; lay(x, y, r, sy, skin); toast(x, y, r, sy, 0.34); return; }
            x = lerp(air.x, x, q); y = lerp(air.y, y, q) - 4 * HOP * clamp(air.ms / 440, 0.7, 1.2) * q * (1 - q);
            const an = q * TAU, c = Math.cos(an), n = Math.sin(an), thick = 0.3 * s, turn = lerp(air.a, r, q), under = c < 0, C = (under ? -1 : 1) * Math.max(0.24, Math.abs(c)), N = 8;
            for (let i = 0; i < N; i++) { // seen edge on it is as thick as a slice: a few layers, the one nearest to us last
                const z = (i / (N - 1) - 0.5) * thick * (under ? -1 : 1), o = -z * n; if (i < N - 1 && Math.abs(n) < 0.12) continue;
                lay(x - Math.sin(turn) * o, y + Math.cos(turn) * o, turn, C, i < N - 1 && (under ? i > N - 4 : i < 2) ? CRUST : skin);
            }
            toast(x - Math.sin(turn) * (-0.5 * thick * (under ? -1 : 1) * n), y + Math.cos(turn) * (-0.5 * thick * (under ? -1 : 1) * n), turn, C, 0.34 + 0.4 * ramp(-c, 0, 0.6));
        }
        const CRUST = [0.93, 0.71, 0.45, 0.85], SEAR = [0.8, 0.5, 0.24, 0];

        // ── what runs between the hands and the work ──
        const line = (c, pts, w, col) => {
            c.strokeStyle = col;
            c.lineWidth = w;
            c.lineCap = c.lineJoin = 'round';
            c.beginPath();
            c.moveTo(pts[0].x, pts[0].y);
            if (pts.length === 3) c.quadraticCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y);
            else for (const p of pts.slice(1)) c.lineTo(p.x, p.y);
            c.stroke();
        };
        const palmL = () => { const q = me1.joints.L.palm; return me1.point(q[0], q[1]); };
        const mood = () => ({ coinify: COLORS.gold, decompose: COLORS.life, transmute: COLORS.veil }[split((doing() || {}).actionHrid).id] || COLORS.veil);
        const mix = (a, b, f) => ({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) });
        const UNDER = {
            cheesesmithing(c, now) { if (!doing() || !piece) return; const heat = clamp(1.1 - progress(now)); if (heat > 0.25) steam(c, it.point(at()[0] + 2, at()[1] - 4), now, 3, heat * 0.7, '#ffd9b0'); },
            brewing(c, now) { if (doing() && piece) steam(c, it.point(at()[0] - 1.5, at()[1] - big() * 0.26), now, 3); },
            cooking(c, now) {
                if (!doing()) return;
                if (piece && me1.joints) steam(c, inPan(0, 6), now, 4, 0.5 + 0.5 * progress(now), '#eef1ff', 30);
                const p = it.point(46, 62.8), u = p.u;
                for (let i = 0; i < 7; i++)
                    K.tongue(c, p.x + (i - 3) * 6.2 * u, p.y + 1.5 * u, 4 * u, (8 + (i % 3) * 2.6) * u, now, i * 1.8, COLORS.fire);
            },
            alchemy(c, now) { if (!doing() || !piece) return; const p = it.point(...at()), k = 0.7 + 0.3 * Math.sin(now * 0.005); K.halo(c, p.x, p.y, 25 * p.u * (0.9 + 0.1 * k), mood()[2], k); },
            enhancing(c, now) {
                if (!piece) return; const on = !!doing(), p = progress(now), q = it.point(...at()), u = q.u, halo = piece.halo, col = (halo && tierNow(halo.tier, now)) || COLORS.water; if (!on) return;
                K.ring(c, q.x, q.y, 34 * u, 34 * u, 2.6 * u, 'rgba(152,167,233,.22)');
                K.ring(c, q.x, q.y, 34 * u, 34 * u, 2.6 * u, col[2], -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0.001, p));
                const a = -Math.PI / 2 + TAU * p;
                K.stamp(c, K.S.star, q.x + Math.cos(a) * 32.7 * u, q.y + Math.sin(a) * 32.7 * u, 4.6 * u, now * 0.004, '#ffffff');
            },
        };
        const OVER = {
            tailoring(c, now) { // the thread runs from the spool through the needle's eye, and from the seam to where the needle last went in
                if (!piece || !me1.rig || !me1.joints || !doing()) return; const u = me1.u, S = me1.joints, def = S.def, a = palmL(), e = me1.point(...me1.spot(S.R.palm, S.wdir, def)(def.butt));
                const top = { x: a.x + 3 * u, y: a.y - 13 * u }, sag = 8 + 2 * Math.sin(now * 0.003); line(c, [top, { x: (top.x + e.x) / 2, y: Math.max(top.y, e.y) + sag * u }, e], 1.35 * u, '#ff7fa8');
                const [X, Y, S1] = lies(), row = Y + ((seamRow() - 50) / 100) * S1, x0 = X + ((side(seamRow()) - 50) / 100) * S1 + 1, last = it.point(SEAM - 0.6, row); line(c, [e, { x: lerp(e.x, last.x, 0.5), y: Math.max(lerp(e.y, last.y, 0.5), last.y - 6 * u) + 4 * u }, last], 1.35 * u, '#ff7fa8');
                for (let v = SEAM - 2.8, i = 0; v > x0; v -= 3.9, i++) line(c, [it.point(v, row), it.point(Math.min(SEAM - 0.6, v + 2.1), row)], 1.5 * u, i % 2 ? '#ff7fa8' : '#ffc4d8');
            },
            brewing(c, now) { // poured from the spout: the stream falls into the cup, is drawn out as the pot goes up, and drops off when it is tipped back
                // round where it falls, drawn out to a point where it stops
                if (!piece || !doing() || !me1.joints) return;
                const [t0, t1] = poured, head = clamp((now - t0) / 110), tail0 = t1 > t0 ? clamp((now - t1) / 130) : 0;
                if (now - t0 > 6000 || tail0 >= 1) return;
                const a = me1.origin(), b = it.point(at()[0] - 1, at()[1] - big() * 0.33), th = piece.theme, u = a.u,
                    wob = Math.sin(now * 0.007) * 0.9 * u,
                    P = K.curve(
                        [a.x, a.y], [lerp(a.x, b.x, 0.8) + 3 * u, a.y - 1 * u], [b.x + wob * 0.4, b.y], 20
                    ).filter((q, i, A) => i / (A.length - 1) >= tail0 && i / (A.length - 1) <= head);
                if (P.length < 2) return;
                const flow = (t) => (head < 1 ? Math.sqrt(clamp((1 - t) / 0.3)) : 1) * (tail0 > 0 ? Math.sqrt(clamp(t / 0.45)) : 1);
                K.band(c, P, (t) => (2.5 - t * 0.7 + Math.sin(t * 14 - now * 0.02) * 0.25) * u * flow(t), th[3]);
                K.band(c, P, (t) => (1.8 - t * 0.5 + Math.sin(t * 14 - now * 0.02) * 0.25) * u * flow(t), th[2]);
                K.band(c, P.map(([x, y]) => [x - 0.5 * u, y]), (t) => 0.6 * u * flow(t) * Math.max(0, Math.sin(t * 9 - now * 0.022)), th[1]);
                if (cfg.fx && cfg.bits !== false && head === 1 && Math.random() < 0.3) K.spray(1, { x: b.x, y: b.y, u, v: [40, 90], dir: -Math.PI / 2, arc: 0.9, g: 330, ms: [260, 420], s: [1.2, 2], shape: 'drop', cols: th, exact: true });
            },
            alchemy(c, now) { // motes stream from the hand and out of the item into the still, and what comes of it drips out at the other end
                const act = doing();
                if (!act || !me1.joints || !piece || flow < 0.04) return;
                const th = mood(), a = me1.handAt(), m = it.point(at()[0], at()[1]), neck = it.point(36.6, 30), belly = it.point(37, 61), u = a.u,
                    shape = split(act.actionHrid).id === 'coinify' ? 'star' : split(act.actionHrid).id === 'decompose' ? 'ember' : 'star';
                K.halo(c, a.x + 3 * u, a.y, 9 * u * flow, th[2], 0.9 + 0.1 * Math.sin(now * 0.01));
                for (let i = 0; i < 9; i++) { const f = (now * 0.0009 + i / 9) % 1, q = mix(a, m, f), s = Math.sin(f * Math.PI); K.PIECE[shape](c, q.x + Math.sin(f * 8 + i) * 2.4 * u, q.y - s * 13 * u, (1.3 + (i % 3) * 0.5) * u * Math.min(1, s * 3) * flow, now * 0.003 + i, th); }
                for (let i = 0; i < 6; i++) { const f = (now * 0.0011 + i / 6) % 1, q = mix(m, neck, f), r = (1 - f) * 8 * u; K.PIECE.ember(c, q.x + Math.cos(i * 2.4 + f * 7) * r, q.y + 8 * u * (1 - f), 1.8 * u * Math.sin(f * Math.PI) * flow, 0, th); }
                for (let i = 0; i < 5; i++) { const f = (now * 0.0008 + i / 5) % 1, x = belly.x + Math.sin(i * 2.6 + f * 4) * 9 * u, y = belly.y + lerp(7, -7, f) * u; c.globalAlpha = Math.sin(f * Math.PI) * 0.9; K.stamp(c, K.S.dot, x, y, (1.3 + (i % 3) * 0.6) * u, 0, th[1]); } c.globalAlpha = 1;
                const f = (now * 0.0012) % 1, d = it.point(67.4, 52 + f * 7); if (f < 0.8) K.PIECE.drop(c, d.x, d.y, 1.9 * u * Math.min(1, f * 4), Math.PI / 2, th);
            },
            enhancing(c, now) { // the beam never lets up: it runs from the tip of the enhancer into the piece and swells as the attempt goes on
                const lv = level || 0; if (!piece) return; const m = it.point(...at()), halo = piece.halo, col = halo ? tierNow(halo.tier, now) : COLORS.water;
                if (doing() && me1.joints && flow > 0.04) {
                    const a = me1.origin(), b = { x: m.x - 9 * m.u, y: m.y }, p = progress(now), u = a.u, n = 14, tick = Math.floor(now / 45),
                        hash = (i) => { const v = Math.sin((tick * 7.13 + i * 3.71) * 12.9898) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; },
                        dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L,
                        thick = (0.8 + 0.7 * p) * (1 + 0.1 * Math.sin(now * 0.04)) * flow;
                    const run = (amp, w, cl, o) => {
                        const P = [];
                        for (let i = 0; i <= n; i++) {
                            const f = i / n, e = Math.sin(f * Math.PI),
                                d = (hash(i + o) * amp + Math.sin(f * 11 - now * 0.02 + o) * amp * 0.7) * e * u;
                            P.push([a.x + dx * f + nx * d, a.y + dy * f + ny * d]);
                        }
                        K.band(c, P, (t) => w * 0.5 * u * thick * (0.7 + 0.3 * Math.sin(t * 9 - now * 0.03)), cl);
                    };
                    run(0.5, 7, col[3], 0); run(0.5, 5, col[2], 0); run(3.2, 1.6, col[1], 40); run(0.4, 2.2, '#ffffff', 0);
                    for (let i = 0; i < 5; i++) { const f = (now * 0.0021 + i / 5) % 1; K.stamp(c, K.S.star, a.x + dx * f, a.y + dy * f, 3.2 * u * flow * Math.sin(f * Math.PI), now * 0.01 + i, i % 2 ? '#ffffff' : col[1]); }
                    const g = (
                        1 + 0.12 * Math.sin(now * 0.05) + 0.4 * Math.max(0, 1 - (now - surge) / 240)
                    ) * flow; /* it flares up with every push */
                    K.stamp(c, K.S.star, a.x, a.y, (7 + 4 * p) * u * g, now * 0.003, col[1]);
                    K.stamp(c, K.S.star, a.x, a.y, (4 + 2 * p) * u * g, now * 0.003, '#ffffff');
                    K.stamp(c, K.S.star, b.x, b.y, (6 + 3 * p) * u * g, -now * 0.004, col[1]);
                    K.stamp(c, K.S.star, b.x, b.y, (3.5 + 2 * p) * u * g, -now * 0.004, '#ffffff');
                    if (cfg.fx && cfg.bits !== false && Math.random() < 0.35 * flow) K.spray(1, { x: b.x, y: b.y, u, v: [70, 150], dir: Math.PI, arc: 1.2, ms: [260, 460], s: [1.8, 3], shape: 'star', cols: col, exact: true });
                }
                if (lv && now - ended > 1500) { const q = it.point(50, 86.5); figures(c, '+' + lv, q.x, q.y, 12.5 * q.u, col[1], halo && lv >= 5 ? col[2] : '#c9d2f7'); }
            },
        };
        /** Steam: a few flat wisps winding upwards side by side, gone at both ends */
        function steam(c, p, now, n, k = 1, col = '#eef1ff', tall = 25) {
            const u = p.u, keep = c.globalAlpha; c.globalAlpha = keep * 0.36 * k;
            for (let i = 0; i < n; i++) {
                const a = now * 0.0024 + i * 0.8, x = p.x + (i - (n - 1) / 2) * 6.6 * u,
                    h = tall * (0.78 + 0.3 * ((i * 0.618 + 0.3) % 1)) * (0.94 + 0.06 * Math.sin(a * 0.8)) * u, P = [];
                for (let j = 0; j <= 16; j++) { const t = j / 16; P.push([x + Math.sin(t * 5.6 - a) * (0.5 + 2.3 * t) * u, p.y - t * h]); }
                K.band(c, P, (t) => Math.sin(Math.PI * Math.pow(t, 0.8)) * (1.55 + 0.35 * Math.sin(a * 1.3 + i * 2)) * u, col);
            }
            c.globalAlpha = keep;
        }

        // ── the moment a tool touches the work ──
        const nudge = (x, r, b) => { it.knock.v += x; it.tip.v += r; it.wob.v += b || 0; };
        const spit = (n, p, o) => K.spray(n, Object.assign({ x: p.x, y: p.y, u: p.u }, o));
        const CONTACT = {
            woodcutting() {
                nudge(60, 50, 180);
                const p = me1.origin(), wood = (piece && piece.wood) || COLORS.wood;
                notched = Math.max(0.12, progress(performance.now()));
                FX.strike(it, p, { kind: 'smash', cols: wood, k: 0.34 });
                spit(10, p, {
                    dir: Math.PI + 0.95, arc: 0.75, v: [110, 240], g: 460, ms: [440, 720], s: [3, 5.4], shape: 'chip', cols: wood, drag: 1.2
                });
                const q = K.spot(it, 0, 0.22);
                spit(3, q, {
                    r: [6, 24], v: [8, 30], dir: Math.PI / 2, arc: 1, g: 46, ms: [900, 1500], s: [3, 4.4], shape: 'leaf',
                    cols: (piece && piece.theme) || COLORS.nature, drag: 1.4, sway: 5
                });
                if (cfg.shake) FX.shake(1);
            },
            milking() {
                it.press.v += 0.5;
                it.wob.v += 60;
                const p = me1.origin();
                spit(4, p, { dir: -2.3, arc: 0.9, r: [2, 8], v: [30, 76], ms: [360, 620], s: [2, 3.4], shape: 'star', cols: COLORS.milk, drag: 3 });
                if (Math.random() < 0.3)
                    spit(1, K.spot(it, -0.2, 0.08), {
                        dir: -Math.PI / 2, arc: 0.4, v: [26, 40], ms: [900, 1200], s: [4, 5.4], shape: 'heart', cols: COLORS.rose, drag: 0.6, sway: 4,
                        exact: true
                    });
            },
            foraging() { nudge(14, 26, 120); const p = me1.origin(); spit(6, p, { v: [50, 130], g: 120, ms: [420, 800], s: [3, 4.6], shape: 'leaf', cols: COLORS.nature, drag: 2.4, sway: 3 }); pick(p); },
            cheesesmithing() {
                bump = performance.now();
                const p = me1.origin(), big1 = before < 0.5;
                FX.strike(it, p, { kind: 'smash', cols: COLORS.ember, k: big1 ? 0.4 : 0.29 });
                spit(big1 ? 11 : 6, p, {
                    dir: -Math.PI / 2, arc: 1.25, v: [120, 290], g: 520, ms: [360, 640], s: [2, 3.4], shape: 'line', cols: COLORS.ember, drag: 1.2
                });
                if (cfg.shake && big1) FX.shake(1.2);
            },
            crafting() {
                bump = performance.now();
                const p = me1.origin();
                spit(3, p, { dir: -1.1, arc: 0.7, v: [70, 150], g: 420, ms: [320, 520], s: [1.5, 2.5], shape: 'chip', cols: COLORS.wood, drag: 1.4 });
                shaving(p);
                const S = me1.joints;
                if (S && S.def) {
                    const b = me1.point(...me1.spot(S.R.palm, S.wdir, S.def)(S.def.butt));
                    FX.add(1, 0, 120, (c, q) => K.spikes(c, b.x, b.y, 5.4 * b.u, K.around8(5, 0.3, 0.5), q, COLORS.wood));
                }
            },
            tailoring() { const p = me1.origin(); FX.add(1, 0, 200, (c, q) => K.spikes(c, p.x, p.y, 10 * p.u, K.around8(5, 0.4, 0.5), q, COLORS.rose)); spit(3, p, { v: [30, 70], ms: [260, 460], s: [1.6, 2.6], shape: 'star', cols: COLORS.rose, drag: 3 }); },
            cooking() {
                const p = it.point(46, 60);
                if (before < 0.5)
                    for (const x of [-20, -16.5, -13, 14, 18]) spit(1, it.point(46 + x + rnd(-1, 1), 61.4), { // out on both sides from under the pan
                        dir: -Math.PI / 2 + x * 0.03, arc: 0.3, v: [50, 110], g: 90, ms: [300, 520], s: [1.8, 2.8], shape: 'ember', cols: COLORS.fire, drag: 2, layer: 0, exact: true
                    });
                else {
                    for (let i = 0; i < 6; i++) { // from all along the far rim, outwards, and behind the food
                        const x = (i - 2.5) * 5.6 + rnd(-1.4, 1.4); spit(1, me1.joints ? inPan(x, 1.5) : p, { dir: -Math.PI / 2 + x * 0.05, arc: 0.2, v: [60, 120], g: 260, ms: [260, 460], s: [1.6, 2.6], shape: 'drop', cols: COLORS.gold, drag: 1.6, layer: 0, exact: true });
                    }
                }
            },
            brewing() {}, enhancing() { surge = performance.now(); },
            alchemy() { const p = it.point(36.6, 30); spit(4, p, { v: [36, 90], ms: [360, 620], s: [2, 3.2], shape: 'star', cols: mood(), drag: 2.6 }); },
        };
        /** A curl of wood: it rolls up before the edge while that goes in, then jumps off over the piece and falls */
        function shaving(p) {
            if (cfg.bits === false) return; const u = p.u, vx = rnd(26, 40), vy = rnd(46, 60), spin = rnd(5, 8), N = 15, P = Array.from({ length: N }, () => [0, 0]);
            FX.add(1, 0, 620, (c, q, age) => {
                const grow = clamp(age / 90), t = Math.max(0, age - 90) / 1000, R = 3.1 * u * (0.45 + 0.55 * grow) * (1 - ramp(q, 0.72, 1)), x = p.x + (4.4 * grow + vx * t) * u, y = p.y - (2.6 * grow + vy * t - 190 * t * t) * u; if (R < 0.5) return;
                for (let i = 0; i < N; i++) { const s = i / (N - 1), a = 2.4 - s * 7.6 * (0.35 + 0.65 * grow) + spin * t, r = R * (1.1 - 0.75 * s); P[i][0] = x + Math.cos(a) * r; P[i][1] = y + Math.sin(a) * r; }
                const w = (v) => R * 0.3 * Math.min(1, v * 6, (1 - v) * 8); K.band(c, P, (v) => w(v) * 1.35, COLORS.wood[2]); K.band(c, P, w, COLORS.wood[0]);
            });
        }
        /** Something on the bush is cut off and drops into the basket; another grows in its place */
        function pick(p) {
            if (!piece || !piece.arts || !me1.joints) return;
            const now = performance.now(), ripe = grown.filter((g) => now - g.at > 1700 || g.at < 0);
            if (!ripe.length) return;
            const near2 = (g) => { const q = it.point(GROWS[g.k][0], GROWS[g.k][1]); return Math.hypot(q.x - p.x, q.y - p.y); },
                g = ripe.sort((a, b) => near2(a) - near2(b))[0], from = it.point(GROWS[g.k][0], GROWS[g.k][1]),
                art = piece.arts[g.k % piece.arts.length], s0 = GROWS[g.k][2] * (it.seat ? it.seat.w / 100 : 1);
            g.at = now;
            FX.add(1, 0, 620, (c, q) => {
                if (!me1.joints) return;
                const to = palmL(), e = q * q * (3 - 2 * q), x = lerp(from.x, to.x, e),
                    y = lerp(from.y, to.y + 12 * to.u, e) + Math.sin(q * Math.PI) * 7 * to.u, s = s0 * lerp(1, 0.6, e);
                c.translate(x, y);
                c.rotate(-q * 5);
                c.globalAlpha = q > 0.94 ? (1 - q) / 0.06 : 1;
                c.drawImage(art, -s / 2, -s / 2, s, s);
            });
        }

        /** How high something may go at x: up to the panel, or else to the edge */
        const roof = (x) => { const r = Stage.rect(ui.job); return x < r.x + r.w ? r.y + r.h : Stage.pad; };
        /** How far to the right: on a phone the tray runs down that side */
        const shore = () => (slim() ? [...slots.values()].reduce((m, s) => Math.min(m, Stage.rect(s.el).x), Stage.pad + root.clientWidth) : Stage.pad + root.clientWidth);
        /** Words and numbers that pop up, rise a little and go. They stay in the scene and clear of the panel. row: of several at once, which one from below, of how many, how far apart, tall: the size of the tallest of them, p.left: p is where they begin, not their middle */
        function say(p, text, size, hi, lo, o = {}) {
            const all = o.ms || 1300, rise = o.rise === undefined ? 16 : o.rise, art = o.art && inked(o.art), u = p.u, s = size * 1.45 * u,
                [i, n, step] = o.row || [0, 1, 0], half = (text.length * size * 0.3 + (art ? size * 0.7 : 0)) * u,
                x0 = clamp(p.left ? p.x + half : p.x, Stage.pad + half + 4, Math.max(Stage.pad + half + 4, shore() - half - 4)),
                ceil = roof(x0 - half - 4 * u);
            const y = Math.max(p.y - (n - 1) * step * u, ceil + ((o.tall || size) * 0.72 + rise + (art ? size * 0.1 : 0)) * u) + (n - 1 - i) * step * u;
            FX.add(3, o.wait || 0, all, (c, q, age) => {
                const [k, up, alpha] = UI.pop(age, all),
                    w = figures(c, text, x0 + (art ? s * 0.5 : 0), y - up * rise * u, size * u, hi, lo, { k, alpha, ink: o.ink });
                if (art) {
                    c.globalAlpha *= alpha; c.drawImage(art, x0 + s * 0.5 - w / 2 - s * k * 1.02, y - up * rise * u - (s * k) / 2, s * k, s * k);
                }
            });
        }
        const BESIDE = { cheesesmithing: [90, 40], cooking: [108, 34], brewing: [89, 43], crafting: [96, 45], milking: [116, 20], foraging: [46, 10] };
        const over = () => {
            if (skill === 'alchemy') return W(slim() ? it.point(88, 34) : it.point(48, -5), { left: true }); // right of the pearl that hangs there, and well clear of the head
            if (BESIDE[skill]) return it.point(...BESIDE[skill]);
            const s = SKILLS[skill].station, st = s && STATIONS[s];
            if (st && st.top !== undefined) {
                const [x, y] = at(), k = piece ? ((piece.shape.bottom - piece.shape.top) / 200) * st.size * (piece.k || 1) : 14;
                return it.point(
                    x + (skill === 'tailoring' ? 10 : piece && piece.long ? 5 : 0), y - Math.max(k, 11) - (skill === 'tailoring' ? 10 : 7)
                );
            }
            return st ? it.point(st.at[0], Math.max(-6, st.at[1] - st.size / 2 - 7)) : K.spot(it, 0, 0.06); };
        const source = () => {
            const s = SKILLS[skill].station, st = s && STATIONS[s];
            if (skill === 'cooking' && me1.joints) return inPan(0, 8);
            if (/foraging|milking/.test(skill) && me1.joints) { const p = palmL(); return { x: p.x, y: p.y + 10 * p.u, u: p.u }; }
            if (skill === 'alchemy') return it.point(67.4, 56);
            return st ? it.point(...at()) : K.spot(it, skill === 'woodcutting' ? 0 : -0.1, skill === 'woodcutting' ? 0.7 : 0.62);
        };

        // ── what it brings in ──
        const RARE = /crate|cache|chest|butter_of|thread_of|branch_of|charm/;
        const haulOf = (hrid) => { let h = hauls.get(hrid); if (!h) hauls.set(hrid, (h = { items: new Map(), xp: 0, gain: 0, n: 0, tries: [] })); return h; };
        let slots = new Map(), shownHaul = null;
        const slotOf = (key, fill) => { let s = slots.get(key); if (!s) { const pic = box('mwan-slot-pic'), num = box('mwan-slot-num'); s = { el: box('mwan-slot mwan-wait', pic, num), num, v: 0 }; const art = fill(); if (art) pic.append(art); slots.set(key, s); ui.haul.append(s.el); } return s; };
        const setSlot = (s, v, lively) => {
            s.v = v;
            s.num.textContent = v ? count(v) : '';
            s.el.classList.remove('mwan-wait');
            if (lively && s.el.animate)
                s.el.animate([
                    { transform: 'scale(1)', filter: 'brightness(1)' }, { transform: 'scale(1.2)', filter: 'brightness(1.5)', offset: 0.3 },
                    { transform: 'scale(1)', filter: 'brightness(1)' }
                ], { duration: 320, easing: 'ease-out' });
        };
        const xpSlot = () => { const s = slotOf('xp', () => Sprites.icon('misc', 'experience')); s.el.classList.add('mwan-slot-xp'); return s; };
        const itemSlot = (id) => { const s = slotOf(id, () => Sprites.icon('items', cleanId(id))); if (RARE.test(id)) s.el.classList.add('mwan-slot-rare'); return s; };
        /** Lay out what the running action has brought in so far */
        function tray() {
            if (performance.now() < hold) return; // the last piece is still on its way there
            const act = doing(),
                key = act && cfg.drops !== false ? act.actionHrid + (skill === 'enhancing' ? act.primaryItemHash.split('::')[2] : '') : null;
            if (shownHaul === key) return;
            shownHaul = key;
            slots = new Map();
            ui.haul.replaceChildren();
            if (!key) return;
            const h = haulOf(act.actionHrid);
            if (skill === 'enhancing') { h.tries.slice(slim() ? -5 : -10).forEach((t) => ui.haul.append(tryChip(t))); return; } if (h.xp) setSlot(xpSlot(), h.xp); for (const [id, n] of stay([...h.items])) setSlot(itemSlot(id), n);
        }
        const room = () => (slim() ? 5 : 9);
        /** Those there is room for: rare ones first, then what came last */
        const stay = (all) => { const n = room(), rare = all.filter(([id]) => RARE.test(id)).slice(-n), rest = all.filter(([id]) => !RARE.test(id)), some = rare.length < n ? rest.slice(rare.length - n) : []; return all.filter((e) => rare.includes(e) || some.includes(e)); };
        const tryChip = (t) => { const e = box('mwan-try', '+' + t.to); e.dataset.how = t.how; return e; };
        /** Things gained leap out of the work and fly to their place in the tray. More of them for a bigger haul */
        function loot(gains, xp, h) {
            const trayOn = cfg.drops !== false && shownHaul, many = gains.length > 1, luck = Math.random(), rares = gains.filter((g) => g.rare).slice(0, 6), shown = gains.filter((g) => !g.rare).slice(0, 6 - rares.length).concat(rares);
            for (const g of gains) if (trayOn && !shown.includes(g) && slots.has(g.id)) { const s = slots.get(g.id), n = h.items.get(g.id); FX.later(760, () => setSlot(s, n, true)); } gains = shown; // more kinds at once than there is time to show: the rest is only counted
            if (trayOn && xp) { const s = xpSlot(); FX.later(420, () => setSlot(s, h.xp, true)); }
            gains.forEach((g, i) => {
                Sprites.get('items', cleanId(g.id), 96).catch(() => null).then((art) => {
                    if (!root || !root.isConnected || !it.live) return;
                    let slot = null;
                    if (trayOn) {
                        while (!slots.has(g.id) && slots.size > room()) {
                            const old = [...slots.keys()].find((k) => k !== 'xp' && !RARE.test(k) && !gains.some((x) => x.id === k))
                                || (g.rare && [...slots.keys()].reverse().find((k) => k !== 'xp' && !RARE.test(k)));
                            if (!old) break;
                            slots.get(old).el.remove();
                            slots.delete(old);
                        }
                        if (slots.has(g.id) || slots.size <= room() || g.rare) slot = itemSlot(g.id);
                    }
                    if (g.rare) { treasure(g, art, slot, i * 110, h); return; }
                    const from = source(), far = /foraging|milking/.test(skill), n = slot ? clamp(Math.round((1 + Math.log2(Math.max(1, g.n)) * 0.8) * power().n), 1, gains.length > 3 ? 2 : many ? 4 : 6) : 0, total = h.items.get(g.id) || g.n, el = slot && slot.el;
                    for (let k = 0; k < n; k++) {
                        const a = -Math.PI / 2 + (
                            far ? -0.16 - 1.05 * ((luck + i * 0.382 + k * 0.618) % 1) /* evenly over the open side, never behind the head */
                            : rnd(-1, 1) * (n > 1 ? 0.9 : 0.3) + 0.45
                        ),
                            r = (far ? rnd(54, 78) : rnd(20, 36)) * from.u, upX = from.x + Math.cos(a) * r,
                            top = roof(upX - 14 * from.u) + 14 * from.u, up = { x: upX, y: Math.max(top, from.y + Math.sin(a) * r) },
                            hop = Math.min(far ? 26 : 16, (up.y - top) / from.u), turn = rnd(-1, 1), last = k === n - 1, wait = i * 110 + k * 55,
                            card = Stage.rect(ui.job), brow = me1.skin(50, 8);
                        let end = null;
                        FX.add(far ? 0 : 1, wait, 760, (c, q) => {
                            if (!end || Math.random() < 0.1) { if (!el.isConnected) return; const e = Stage.rect(el); end = { x: e.x + e.w / 2, y: e.y + e.h / 2, s: e.w * 0.7 }; }
                            const o = K.outQuint(clamp(q / 0.42)), f = clamp((q - 0.36) / 0.64), e = f * f * (2.4 - 1.4 * f),
                                x = lerp(lerp(from.x, up.x, o), end.x, e), s = lerp(21 * from.u * (0.3 + 0.7 * o), end.s, e),
                                over1 = far ? 1 - ramp(Math.abs(x - brow.x) / from.u, 24, 46) : 0 /* over the worker's head, not behind it */,
                                y = Math.max(
                                    (x - s / 2 < card.x + card.w ? card.y + card.h : Stage.pad) + s * 0.52,
                                    ((v) => lerp(v, Math.min(v, brow.y - s * 0.55), over1))(
                                        lerp(lerp(from.y, up.y, o), end.y, e) - Math.sin(e * Math.PI) * hop * from.u
                                    )
                                );
                            c.translate(x, y); c.rotate(turn * (1 - e) * o * 0.7); if (art) c.drawImage(art, -s / 2, -s / 2, s, s); else K.stamp(c, K.S.star, 0, 0, s / 2, 0, '#ffe08a');
                        });
                        if (last)
                            FX.later(wait + 745, () => {
                                if (!slot || !slot.el.isConnected) return;
                                setSlot(slot, total, true);
                                const e = Stage.rect(el), q = { x: e.x + e.w / 2, y: e.y + e.h / 2, u: from.u };
                                if (many && cfg.gains !== false) tell(slot, g);
                                if (cfg.fx) spit(4, q, { v: [40, 90], ms: [260, 480], s: [2, 3.2], shape: 'star', cols: COLORS.steel, drag: 3 });
                            });
                    }
                    if (cfg.gains !== false && !(many && trayOn) && i < 3) {
                        const p = over(), size = many ? 13 : 15 + Math.min(6, Math.log2(Math.max(1, g.n)) * 1.1) + (g.big ? 3 : 0);
                        say(
                            { x: p.x, y: p.y + 6 * p.u, u: p.u, left: p.left }, '+' + count(g.n), size, g.big ? '#fff0b8' : '#ffffff',
                            g.big ? '#ffb52e' : '#c9d2f7', { art, wait: 30 + i * 110, rise: 9, ms: 1150, row: [i, Math.min(3, gains.length), 18] }
                        );
                    }
                    if (g.big) { const p = source(); FX.hoop(p.x, p.y, 40, 5, COLORS.gold[1], 420, 1, i * 110, p.u); spit(10, p, { v: [70, 170], ms: [400, 700], s: [2.2, 3.8], shape: 'star', cols: COLORS.gold, drag: 2.6 }); }
                });
            });
        }
        /** Something rare: it rises beside the lifted arm, hangs there in its own light, then goes to its place in the tray */
        function treasure(g, art, slot, wait, h) {
            /** Where it hangs: over the lifted hand, or lower where the panel or the edge would cut into its light. R: how far that reaches */
            const u = seats.U, full = 31 * u,
                place = (x, low) => {
                    const X = seats.me.x + (x + M) * u, top = roof(X - full),
                        Y = clamp(top + full + 2, seats.me.y + (12 + M) * u, seats.me.y + (low + M) * u);
                    return { X, Y, top, R: Math.min(full, Y - top - 2) };
                };
            let at = place(8, 26);
            if (at.R < 20 * u) at = place(-9, 62); /* no room under the card: further from the worker and lower */
            const { X, Y, top } = at, R = Math.max(1, at.R);
            const from = source(), turn = rnd(0, TAU), RISE = 0.17, STAY = 0.66, el = slot && slot.el; let end = null; FX.later(wait + 260, () => { if (cfg.gains !== false) banner(nameOf(g.id)); moment('rare', { skill, item: g.id }); });
            const spot = (now) => ({ x: X, y: Y + Math.sin(now * 0.005) * 1.4 * u });
            FX.later(wait + 300, () => {
                if (!me1.live) return;
                const p = { x: X, y: Y, u };
                FX.hoop(X, Y, (R / u) * 0.8, 4.4, COLORS.gold[1], 420, 0, 0, u, 1, null, 0.62);
                FX.hoop(X, Y, R / u, 3, COLORS.gold[2], 540, 0, 70, u, 1, null, 0.5);
                spit(16, p, { layer: 0, r: [13, 18], v: [70, 170], ms: [480, 900], s: [2.4, 4.4], shape: 'star', cols: COLORS.gold, drag: 2.4 });
                if (cfg.shake) FX.shake(1.6);
            });
            cheer();
            const at0 = (q, now) => {
                const h = spot(now), o = K.outQuint(clamp(q / RISE));
                if (q <= STAY || !el)
                    return [
                        lerp(from.x, h.x, o), lerp(from.y, h.y, o) - Math.sin(o * Math.PI) * 8 * u, 22 * u * lerp(0.35, 1, K.outBack(clamp(q / RISE)))
                    ];
                if (el.isConnected && !end) { const e = Stage.rect(el); end = { x: e.x + e.w / 2, y: e.y + e.h / 2, s: e.w * 0.7 }; }
                const f = (q - STAY) / (1 - STAY), e = f * f * (2.4 - 1.4 * f);
                return end ? [
                    lerp(h.x, end.x, e), lerp(h.y, end.y, e) - Math.sin(e * Math.PI) * Math.max(0, Math.min(22 * u, h.y - top - 13 * u)),
                    lerp(22 * u, end.s, e)
                ] : [h.x, h.y, 0];
            };
            FX.add(0, wait, 1900, (c, q) => { // the rays turn slowly behind it, and the thing itself passes behind the worker
                const now = performance.now(), [x, y, s] = at0(q, now), k = ramp(q, RISE * 0.6, RISE * 1.3) * (1 - ramp(q, STAY - 0.03, STAY + 0.08)); if (s <= 0) return;
                if (k > 0 && cfg.fx) {
                    c.save();
                    c.translate(x, y);
                    c.rotate(turn + now * 0.0007);
                    const G = c.createRadialGradient(0, 0, 0, 0, 0, R * k);
                    G.addColorStop(0, 'rgba(255,240,200,1)');
                    G.addColorStop(0.42, 'rgba(255,227,161,.86)');
                    G.addColorStop(1, 'rgba(255,227,161,0)');
                    c.fillStyle = G;
                    c.beginPath();
                    for (let i = 0; i < 12; i++) {
                        const a = (i / 12) * TAU, r = (i % 2 ? 0.76 : 1) * R * k, w = i % 2 ? 0.055 : 0.09;
                        c.moveTo(0, 0);
                        c.lineTo(Math.cos(a - w) * r, Math.sin(a - w) * r);
                        c.lineTo(Math.cos(a + w) * r, Math.sin(a + w) * r);
                        c.closePath();
                    }
                    c.fill();
                    c.restore();
                    K.halo(c, x, y, 15 * u * k, '#ffe3a1', 1.6);
                }
                c.globalAlpha = !el && q > 0.9 ? (1 - q) / 0.1 : 1; if (art) c.drawImage(art, x - s / 2, y - s / 2, s, s); else K.stamp(c, K.S.star, x, y, s / 2, 0, '#ffe08a');
            });
            if (el)
                FX.later(wait + 1890, () => {
                    if (!el.isConnected) return;
                    setSlot(slot, h.items.get(g.id) || g.n, true);
                    const e = Stage.rect(el);
                    if (cfg.fx)
                        spit(
                            12, { x: e.x + e.w / 2, y: e.y + e.h / 2, u },
                            { v: [60, 150], ms: [260, 480], s: [2, 3.2], shape: 'star', cols: COLORS.gold, drag: 3 }
                        );
                });
        }
        /** One of several things gained: how many, for a moment in its own slot, while the picture there steps back */
        function tell(s, g) {
            const t = '+' + count(g.n), e = box('mwan-slot-gain' + (g.big ? ' mwan-big' : ''), t);
            for (const x of $$('.mwan-slot-gain', s.el)) x.remove();
            s.el.append(e);
            const pic = $('.mwan-slot-pic', s.el);
            if (pic && pic.animate)
                pic.animate([
                    { opacity: 1 }, { opacity: 0.4, offset: 0.08 }, { opacity: 0.4, offset: 0.42 }, { opacity: 1, offset: 0.62 }, { opacity: 1 }
                ], { duration: 1150 });
            e.style.fontSize = Math.min(slim() ? 0.875 : 1, (slim() ? 1.95 : 2.4) / (t.length * 0.6)).toFixed(3) + 'rem';
            const done = () => e.remove();
            setTimeout(done, 1200);
            if (e.animate)
                e.animate(
                    [
                        { transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: 0.09 },
                        { transform: 'scale(1)', opacity: 1, offset: 0.19 }, { transform: 'scale(1)', opacity: 1, offset: 0.86 },
                        { transform: 'scale(.94)', opacity: 0 }
                    ],
                    { duration: 1150, easing: 'ease-out', fill: 'both' }
                ).onfinish = done;
        }
        /** Something rare has turned up: its name runs across the scene for a moment */
        function banner(text) {
            const e = box('mwan-find', Sprites.icon('misc', 'loot') || '', box('', text));
            (slim() ? root : ui.haul).append(e);
            if (e.animate)
                e.animate(
                    [
                        { clipPath: 'inset(0 50% 0 50%)', opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 1, offset: 0.1 },
                        { clipPath: 'inset(0 0 0 0)', opacity: 1, offset: 0.86 }, { clipPath: 'inset(0 0 0 0)', opacity: 0 }
                    ],
                    { duration: 2600, easing: 'ease-out' }
                ).onfinish = () => e.remove();
            setTimeout(() => e.remove(), 2700);
        }

        // ── one piece is finished ──
        const DONE = {
            woodcutting() { nudge(150, 150, 420); notched = 0; const p = K.spot(it, 0, 0.24); spit(13, p, { r: [6, 30], v: [20, 80], dir: Math.PI / 2, arc: 1.6, g: 60, ms: [900, 1600], s: [3, 5], shape: 'leaf', cols: (piece && piece.theme) || COLORS.nature, drag: 1.6, sway: 6 }); },
            milking() {
                it.press.v += 2.2;
                it.wob.v -= 90;
                spit(10, source(), {
                    dir: -Math.PI / 2, arc: 1, v: [90, 190], g: 420, ms: [420, 700], s: [2.4, 4], shape: 'drop', cols: COLORS.milk, drag: 1.2
                });
                for (let i = 0; i < 3; i++)
                    spit(1, K.spot(it, 0.78 + i * 0.1, 0.42 - i * 0.12), {
                        wait: i * 120, dir: -Math.PI / 2, arc: 0.4, v: [30, 46], ms: [1000, 1300], s: [4.4, 6], shape: 'heart', cols: COLORS.rose,
                        drag: 0.6, sway: 4, exact: true
                    });
            },
            foraging() { nudge(30, 60, 240); const p = K.spot(it, 0, 0.4); spit(12, p, { r: [4, 26], v: [60, 150], g: 130, ms: [500, 1000], s: [3, 4.8], shape: 'leaf', cols: COLORS.nature, drag: 2.2, sway: 4 }); },
            cheesesmithing() { made('ring', COLORS.ember); fizz(source(), '#dfe4f7'); },
            crafting() { made('curls', COLORS.wood); spit(7, source(), { v: [80, 180], g: 380, ms: [420, 700], s: [2.4, 4], shape: 'chip', cols: COLORS.wood, drag: 1.6 }); },
            tailoring() { made('thread', COLORS.rose); }, cooking() { made('dish', COLORS.gold); fizz(source(), '#c9d3ee'); }, brewing() { made('splash', piece ? piece.theme : COLORS.water); fizz(source(), '#d3c9ea'); },
            alchemy(g, act) {
                const p = it.point(67.4, 54);
                if (!g.length) { fizz(p); ends = { ms: 1 }; say(over(), T('Failed', '失败'), 15, '#ffd3d6', '#e3858b', { rise: 8 }); slump(); return; }
                BURST.sign({ x: p.x, y: p.y - 6 * p.u }, p.u, mood());
                gleam(p, p.u, mood(), 22);
                spit(12, p, {
                    v: [80, 190], dir: -Math.PI / 2, arc: 1.4, g: 160, ms: [420, 760], s: [2.4, 4.2],
                    shape: split(act.actionHrid).id === 'coinify' ? 'dot' : 'star', cols: mood(), drag: 2
                });
            },
        };
        /** What bursts from a finished piece, each trade in its own way */
        const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
        const gleam = (p, u, cols, R = 27) => FX.add(1, 0, 260, (c, q) => { const r = R * u * Math.sin(Math.PI * Math.pow(q, 0.55)); for (const [k, col] of [[1, cols[1]], [0.6, '#ffffff']]) K.stamp(c, K.S.star, p.x, p.y, r * k, q * 0.5, col); });
        const BURST = {
            /** Metal: a hard flash and a ring */
            ring(p, u, cols) {
                const rays = K.around8(10, 0.2, 0.7);
                FX.add(1, 0, 300, (c, q) => K.spikes(c, p.x, p.y, 40 * u, rays, q, cols));
                FX.hoop(p.x, p.y, 38, 5.5, cols[1], 360, 1, 20, u, 1, null, 0.4);
                spit(10, p, { v: [80, 190], ms: [380, 680], s: [2.4, 4.2], shape: 'star', cols, drag: 2.6 });
            },
            /** Wood: long shavings fly off and roll up */
            curls(p, u, cols) {
                gleam(p, u, COLORS.gold); const N = 22, L = list(7, (i) => ({ a: -Math.PI / 2 + (i - 3) * 0.46 + rnd(-0.08, 0.08), v: rnd(32, 47), r: rnd(5, 7.4), d: i % 2 ? 1 : -1, turn: rnd(0, TAU), col: cols[i % 3] }));
                FX.add(1, 0, 820, (c, q) => {
                    for (const l of L) {
                        const o = outCubic(q), x = p.x + Math.cos(l.a) * l.v * o * u, y = p.y + Math.sin(l.a) * l.v * o * u + q * q * 44 * u,
                            R = l.r * u * Math.min(1, q * 8) * (1 - Math.pow(ramp(q, 0.55, 1), 1.6));
                        if (R < 1.4) continue;
                        const P = list(N, (i) => {
                            const s = i / (N - 1), an = l.turn + l.d * (s * 9 + q * 6), r = R * (1.15 - 0.92 * s);
                            return [x + Math.cos(an) * r, y + Math.sin(an) * r * 0.86];
                        }),
                            w = (v) => Math.min(1, v * 7, (1 - v) * 9);
                        K.band(c, P.map(([a, b]) => [a, b + R * 0.11]), (v) => R * 0.27 * w(v), cols[3]);
                        K.band(c, P, (v) => R * 0.23 * w(v), l.col);
                    }
                });
            },
            /** Cloth: the thread whips round it once more and is pulled tight */
            thread(p, u, cols) {
                gleam(p, u, cols); const at2 = (s) => { const an = -2.5 + s * TAU * 1.7, r = (37 - 7 * s) * u; return [p.x + Math.cos(an) * r, p.y - 3 * u + Math.sin(an) * r * 0.7]; };
                FX.add(1, 0, 640, (c, q) => {
                    const head = outCubic(Math.min(1, q * 1.45)), tail = Math.pow(ramp(q, 0.24, 1), 1.3);
                    if (head - tail < 0.02) return;
                    const P = list(44, (i) => at2(lerp(tail, head, i / 43))), w = (v) => Math.min(1, v * 8, (1 - v) * 14);
                    K.band(c, P, (v) => 2.3 * u * w(v), cols[3]);
                    K.band(c, P, (v) => 1.4 * u * w(v), cols[1]);
                    const e = P[43];
                    if (q < 0.75) K.stamp(c, K.S.star, e[0], e[1], 5.4 * u * Math.min(1, (0.75 - q) * 6), q * 5, '#ffffff');
                });
                spit(8, p, { wait: 60, v: [70, 160], ms: [420, 700], s: [2.4, 4], shape: 'star', cols, drag: 2.6 });
            },
            /** A dish: little stars pop up over it one after another, and it steams */
            dish(p, u, cols) {
                gleam(p, u, cols, 24);
                FX.add(1, 0, 620, (c, q, age) => {
                    for (let i = 0; i < 7; i++) {
                        const t = (age - 40 - Math.abs(i - 3) * 34) / 420;
                        if (t <= 0 || t >= 1) continue;
                        const an = -Math.PI + ((i + 0.5) / 7) * Math.PI, R = (38 + 9 * outCubic(t)) * u, x = p.x + Math.cos(an) * R,
                            y = p.y + Math.sin(an) * R * 0.9,
                            s = (i % 2 ? 4.6 : 7) * u * Math.sin(Math.PI * Math.pow(t, 0.6)) * K.clear(
                                me1, x, y, performance.now(), 5
                            ); /* none on an eye */
                        K.stamp(c, K.S.star, x, y, s, t * 0.8, cols[1]);
                        K.stamp(c, K.S.star, x, y, s * 0.55, t * 0.8, '#ffffff');
                    }
                });
            },
            /** A drink: it splashes up in a crown and steams */
            splash(p, u, cols) {
                gleam(p, u, cols, 22);
                FX.hoop(p.x, p.y + 7 * u, 30, 4.4, cols[1], 380, 1, 0, u, 0.3, null, 0.4);
                for (let i = 0; i < 9; i++) {
                    const s = i / 4 - 1;
                    spit(1, { x: p.x + s * 9 * u, y: p.y, u: p.u }, {
                        wait: Math.abs(s) * 24, dir: -Math.PI / 2 + s * 0.72, arc: 0.05, v: [168 - Math.abs(s) * 34, 190 - Math.abs(s) * 34],
                        ms: [520, 640], s: [3.4, 5], shape: 'drop', cols, drag: 1, g: 430
                    });
                }
            },
            /** What an alchemist draws: a circle with a star in it lights up behind the still, turns a little and is gone */
            sign(p, u, cols) {
                FX.add(0, 0, 900, (c, q) => {
                    const g = K.outBack(Math.min(1, q * 2.8)), w = 1 - Math.pow(ramp(q, 0.4, 1), 1.5), R = 43 * u * g;
                    if (w * 3 * u < 1) return;
                    K.halo(c, p.x, p.y, R * 1.1 * w, cols[2], 1.4);
                    K.ring(c, p.x, p.y, R, R, 3 * u * w, cols[1]);
                    K.ring(c, p.x, p.y, R * 0.86, R * 0.86, 1.5 * u * w, cols[2]);
                    c.strokeStyle = cols[1];
                    c.lineJoin = 'miter';
                    c.lineWidth = 1.7 * u * w;
                    for (const h of [0, Math.PI]) {
                        c.beginPath();
                        for (let i = 0; i < 3; i++) {
                            const an = h - Math.PI / 2 + q * 0.5 + (i / 3) * TAU;
                            c.lineTo(p.x + Math.cos(an) * R * 0.86, p.y + Math.sin(an) * R * 0.86);
                        }
                        c.closePath();
                        c.stroke();
                    }
                    for (let i = 0; i < 6; i++) {
                        const an = -Math.PI / 2 + q * 0.5 + (i / 6) * TAU;
                        K.stamp(c, K.S.dot || K.S.star, p.x + Math.cos(an) * R, p.y + Math.sin(an) * R, 2.8 * u * w, 0, '#ffffff');
                    }
                });
            },
        };
        /** The finished piece shines once and hops off its place */
        function made(kind, cols) { flare = { t: performance.now(), ms: 260, col: [1, 1, 1], k: 0.95 }; const p = source(); BURST[kind](p, p.u * (skill === 'cooking' ? 0.8 : 0.9), cols); }
        /** Smoke or steam in a rush: a few flat clouds of one colour that part, rise and shrink away behind whatever stands there */
        function fizz(p, col = '#a3abd4') {
            if (!cfg.fx || cfg.bits === false) return; const u = p.u, B = [[-2.5, 0.95, 6.6], [-2.02, 1.3, 9], [-1.62, 1.62, 7.4], [-1.18, 1.36, 9.6], [-0.7, 1, 6.4]].map(([a, k, r]) => [a + rnd(-0.1, 0.1), k * rnd(0.94, 1.08), r * rnd(0.92, 1.1), rnd(0, 80), rnd(0, TAU)]);
            FX.add(0, 90, 800, (c, q, age) => {
                c.fillStyle = col;
                c.beginPath();
                for (const [a, k, r, wait, turn] of B) {
                    const f = clamp((age - wait) / 700);
                    if (f <= 0 || f >= 1) continue;
                    const d = (14 + 15 * K.outQuint(f)) * k * u, R = r * u * Math.sin(Math.PI * Math.pow(f, 0.5)), x = p.x + Math.cos(a) * d,
                        y = p.y + Math.sin(a) * d - f * 9 * u;
                    for (const [o, z] of [[0, 1], [2.3, 0.7], [4.4, 0.62]]) {
                        const X = x + (o ? Math.cos(turn + o) * R * 0.86 : 0), Y = y + (o ? Math.sin(turn + o) * R * 0.5 : 0);
                        c.moveTo(X + R * z, Y);
                        c.arc(X, Y, R * z, 0, TAU);
                    }
                }
                c.fill();
            });
        }
        // how the worker takes it
        const STAYS = { cooking: [PAN, 3], cheesesmithing: [TONGS, 2], crafting: [[29.6, 66, -62], 7], tailoring: [[44, 67, 0], 7] }; // a hand that has its work to hold does not go up as well: where it stays, and how high the leap may be
        const back = (t, k) => (t === 1 && skill === 'enhancing' ? CYCLES.enhancing.keys[0][1] : k); // both hands are on it again only where they can reach it: the body turns to its work first, or it would be pulled in to the chin
        const cheer = () => me1.gesture(JOY.map(([t, k]) => {
            k = back(t, k);
            if (skill === 'brewing' && k.wd !== undefined) k = W(k, { wd: -6 }); // nobody tips a full pot over
            if (skill === 'milking' && !slim()) k = W(k, { dy: Math.max(-1, k.dy || 0), sq: Math.min(1, k.sq || 1) }); // a brush held up is long
            if (slim()) k = W(k, { dy: Math.max(-1, k.dy || 0), sq: Math.min(1, k.sq || 1), ra: k.ra < 0 ? k.ra + 26 : k.ra }); // the card is close above
            const s = STAYS[skill]; if (!s) return [t, k]; const q = P({ lean: k.lean || 0, turn: 0.7 }, [82, 40, -70], s[0]); return [t, Object.assign({}, k, { la: q.la, lr: q.lr, od: q.od, turn: 0.7, dy: Math.max(-s[1], k.dy || 0), free: 0 })]; }), 1280);
        const JOY = [
            [0.13, { ra: 44, rr: 0.8, wd: -40, la: 118, lr: 0.8, two: 0, dy: 2.4, sq: 0.94, free: 1 }],
            [0.32, { ra: -42, rr: 1, wd: -78, la: 214, lr: 0.96, two: 0, dy: -9, lean: -4, sq: 1.05, turn: 0.4, free: 1 }],
            [0.5, { ra: -36, rr: 0.96, wd: -70, la: 208, lr: 0.92, dy: 0.6, sq: 0.95, turn: 0.4, free: 1 }],
            [0.62, { ra: -40, rr: 0.98, wd: -76, la: 212, lr: 0.95, dy: -1, sq: 1.01, turn: 0.4, free: 1 }],
            [1, { ra: 30, rr: 0.95, wd: -50, la: 122, lr: 0.9 }]
        ];
        const slump = () => me1.gesture([
            [0.28, { ra: 20, rr: 0.9, wd: -80, lean: -13, dx: -8, la: 150, lr: 0.95, free: 1 }],
            [0.5, { ra: 66, rr: 0.92, wd: -6, lean: 8, dx: -2, dy: 2.4, sq: 0.94, la: 112, lr: 0.94, turn: 0.2, free: 1 }],
            [0.8, { ra: 66, rr: 0.92, wd: -4, lean: 8, dx: -2, dy: 2.4, sq: 0.94, la: 112, lr: 0.94, turn: 0.2, free: 1 }],
            [1, back(1, { ra: 50, rr: 0.9, wd: -30, la: 118, lr: 0.9 })]
        ], 1080);

        /** How an enhancement went. was/now: levels before and after */
        function enhanced(was, now, act) {
            const p = it.point(...at()), u = p.u, up = now > was, lost = was - now, minProt = act.enhancingProtectionMinLevel || 0,
                kept = !up && lost === 1 && was >= 2 && minProt >= 2 && was >= minProt, high = Math.max(now, was), tier = tierOf(Math.max(1, now)),
                key = tier && tier.prism ? 'gold'
                    : {
                        1: 'steel', 5: 'holy', 8: 'water', 10: 'veil', 12: 'gold', 15: 'fire'
                    }[[15, 12, 10, 8, 5, 1].find((l) => now >= l)] || 'steel',
                col = COLORS[key], T0 = performance.now();
            if (ui) title(nameOf(parse(act.primaryItemHash).id), now); // also after the last one of all, when nothing else would say so
            ended = T0; level = now; const h = haulOf(act.actionHrid), blessed = up && now - was >= 2, how = blessed ? 'blessed' : up ? 'up' : kept ? 'kept' : 'down'; h.tries.push({ to: now, how }); if (h.tries.length > 40) h.tries.shift();
            if (shownHaul) {
                const e = tryChip({ to: now, how });
                ui.haul.append(e);
                while (ui.haul.children.length > (slim() ? 5 : 10)) ui.haul.firstChild.remove();
                if (e.animate)
                    e.animate([
                        { transform: 'scale(0)' }, { transform: 'scale(1.25)', offset: 0.5 }, { transform: 'scale(1)' }
                    ], { duration: 300, easing: 'ease-out' });
            }
            if (!cfg.fx) return;
            const burst = (R, cols, n = 11, wait = 0) => { const rays = K.around8(n, 0.2, 0.7); FX.add(1, wait, 320, (c, q) => K.spikes(c, p.x, p.y, R * u, rays, q, cols, 0.16)); };
            if (up) {
                ends = { ms: 500 }; bump = T0; flare = { t: T0, ms: 380, col: [1, 1, 1], k: 1 }; const big1 = now >= 10 ? 1.35 : now >= 5 ? 1.12 : 0.92;
                burst(54 * big1, col); FX.hoop(p.x, p.y, 50 * big1, 7, col[1], 420, 1, 0, u); FX.hoop(p.x, p.y, 36 * big1, 5, col[2], 360, 1, 90, u); spit(12 + now * 1.6, p, { r: [18, 27], wait: 50, v: [100, 200 + now * 9], ms: [460, 900], s: [2.6, 4.8], shape: 'star', cols: col, drag: 2.4 });
                const f = it.point(50, 74),
                    pillar = (cols, wait) => FX.add(2, wait, 620, (c, q, age, side) => {
                        const y = lerp(f.y, f.y - 74 * u, outCubic(q)), r = 34 * u * (1 - q * 0.25), w = 4.4 * u * (1 - q);
                        K.ring(c, f.x, y, r, r * 0.26, w, cols[side ? 1 : 2], side ? 0 : Math.PI, side ? Math.PI : TAU);
                    });
                pillar(col, 0);
                if (blessed || now >= 10) pillar(COLORS.gold, 130);
                if (blessed) {
                    burst(70, COLORS.gold, 13, 60);
                    spit(14, p, { r: [24, 34], wait: 60, v: [120, 260], ms: [520, 980], s: [3, 5], shape: 'star', cols: COLORS.gold, drag: 2.2 });
                }
                for (let i = 0; i < (now >= 15 ? 5 : now >= 10 ? 3 : 0); i++)
                    FX.later(160 + i * 170, () => {
                        const q = { x: p.x + rnd(-46, 46) * u, y: p.y - rnd(6, 34) * u, u },
                            e = COLORS[['gold', 'rose', 'water', 'holy', 'veil'][i % 5]];
                        const rays = K.around8(8, i, 0.6);
                        FX.add(1, 0, 260, (c, k) => K.spikes(c, q.x, q.y, 24 * u, rays, k, e));
                        spit(10, q, { v: [70, 170], g: 120, ms: [420, 760], s: [2, 3.4], shape: 'star', cols: e, drag: 2 });
                    });
                const top = over(), tall = (20 + Math.min(9, now * 0.7)) * (blessed && slim() ? 0.8 : 1), step = slim() ? 14 : 18;
                if (blessed) top.y += 4 * top.u;
                if (cfg.shake) FX.shake(1 + now * 0.25);
                say(
                    top, '+' + now, tall, col[0] === '#ffffff' && key === 'steel' ? '#ffffff' : col[1], col[2],
                    { ms: 1500, rise: 6, row: blessed ? [1, 2, step] : null, tall }
                );
                if (blessed) say(top, T('Blessed!', '祝福！'), 12, '#fff0b8', '#ffb52e', { ms: 1500, rise: 6, wait: 110, row: [0, 2, step], tall });
                if (now >= 5 || blessed) cheer(); else me1.press.v -= 1.4;
            } else if (kept) { // the protection takes the blow: a shell flares up and breaks
                ends = { ms: 480, bad: true };
                const R = 31 * u;
                FX.add(1, 0, 340, (c, q) => {
                    const r = R * (0.94 + 0.06 * Math.sin(q * 20));
                    K.halo(c, p.x, p.y, r, '#93c8ff', 1.3);
                    K.ring(c, p.x, p.y, r, r, 3 * u, '#dff1ff');
                });
                FX.later(330, () => {
                    FX.hoop(p.x, p.y, 46, 6, '#dff1ff', 320, 1, 0, u);
                    spit(14, p, { r: [20, 30], v: [90, 220], g: 260, ms: [420, 760], s: [3, 5.4], shape: 'shard', cols: COLORS.ice, drag: 1.6 });
                });
                {
                    const o = over(), step = slim() ? 13 : 16;
                    o.y += 4 * o.u;
                    say(o, '+' + now, 17, '#e4f3ff', '#93c8ff', { ms: 1400, rise: 6, row: [1, 2, step], tall: 17 });
                    say(o, T('Protected', '已保护'), 11.5, '#e4f3ff', '#93c8ff', { ms: 1400, rise: 6, wait: 60, row: [0, 2, step], tall: 17 });
                }
                if (cfg.shake) FX.shake(2);
                me1.knock.v -= 90;
            } else {
                ends = { ms: 640, bad: true }; const pain = clamp(high / 10, 0.4, 1.4); flare = { t: T0, ms: 520, col: [0.95, 0.2, 0.25], k: 0.9 }; const red = ['#ffffff', '#ffb9be', '#ff4a55', '#a01f2c'];
                burst(34 + 22 * pain, red, 9); FX.hoop(p.x, p.y, 34 + 18 * pain, 6, '#ff7d86', 340, 1, 0, u); if (piece && was >= 1) shatter(p, 0.6 + pain * 0.5); fizz(p); if (cfg.shake) FX.shake(1.2 + 4.4 * clamp(high / 15));
                say(over(), was > 0 ? '+' + was + '→+' + now : T('Failed', '失败'), 15 + Math.min(5, was * 0.5), '#ffd3d6', '#e3858b', { ms: 1500, rise: 5 }); if (was >= 3) slump(); else me1.knock.v -= 120;
            }
        }
        /** Ghost pieces of what the item used to be fly apart; the item itself stays */
        function shatter(p, k) {
            if (cfg.bits === false) return; const art = piece.art, n = 3, s = big() * (it.seat.w / 100) * 0.94, cut = art.width / n;
            for (let i = 0; i < n * n; i++) {
                const gx = i % n, gy = (i / n) | 0, dx = (gx - 1) * 70 + rnd(-30, 30), dy = (gy - 1) * 50 - 70 + rnd(-20, 20), r = rnd(-7, 7);
                FX.add(1, 0, 700, (c, q, age) => {
                    const t = age / 1000, z = 1 - q * q;
                    c.translate(p.x + (gx - 1) * (s / n) + dx * t * k * p.u * 1.7, p.y + (gy - 1) * (s / n) + dy * t * k * p.u + 260 * t * t * p.u);
                    c.rotate(r * t);
                    c.scale(z, z);
                    c.drawImage(art, gx * cut, gy * cut, cut, cut, -s / n / 2, -s / n / 2, s / n, s / n);
                });
            }
        }

        // ── timing ──
        /** The game's own bar at the top knows how long the action under way takes, in ms */
        const told = () => { const e = $('[class*="Header_progressBarContainer"] [class*="ProgressBar_progressBar"]'), d = e ? parseFloat(e.style.getPropertyValue('--duration')) : 0; return d >= 0.2 && d < 36000 ? d * 1000 : 0; };
        /** Fit whole strokes into one action, so a blow lands as it finishes. The motion itself never jumps: only its pace is trimmed */
        function plan() {
            const w = CYCLES[skill], cyc = me1.cyc, at0 = w.at[0], from = cyc && cyc.of === skill ? phase() : 0;
            let turns = Math.max(1, Math.round(period / w.beat - (at0 - from))) + at0 - from; if (turns < 0.35) turns += 1;
            const beat = clamp(period / turns, w.beat * 0.6, w.beat * 1.6);
            if (!cyc || cyc.of !== skill) { me1.cycle(w.keys, beat, Object.assign({ of: skill, rig: me1.rig }, w.exact ? { lag: 0 } : null)); before = 0; }
            Object.assign(me1.cyc, { beat, t0: me1.t - from * beat });
        }
        /** How far a leaf of the book has turned: in every second round, while it is being read */
        const leaf = (f) => (Math.floor((me1.t - me1.cyc.t0) / me1.cyc.beat) % 2 ? clamp((f - 0.48) / 0.2) : 0);
        const phase = (ms = 0) => { const c = me1.cyc; return c ? (((me1.t + ms - c.t0) / c.beat) % 1 + 1) % 1 : 0; };
        const span = (ms) => { const s = Math.round(ms / 1000), m = Math.round(s / 60), h = Math.floor(m / 60); return s < 60 ? s + T('s', '秒') : m < 60 ? m + T('m', '分') : h < 24 ? h + T('h ', '时') + (m % 60) + T('m', '分') : Math.floor(h / 24) + T('d ', '天') + (h % 24) + T('h', '时'); };
        function plate(now) {
            if (now > asked && doing()) { asked = now + 500; const real = told(); if (real && Math.abs(real - period) > period * 0.02) { pace[doing().actionHrid] = period = real; if (me1.cyc) plan(); } }
            const act = doing(), p = progress(now), stalled = act && now - started > period + 400; ui.bar.put(act ? (stalled ? 1 : p) : root.classList.contains('mwan-rest') ? 0 : 1); ui.bar.text(!act ? '' : stalled ? '' : (Math.max(0, period - (now - started)) / 1000).toFixed(1) + T('s', '秒'));
            const set = (e, t) => { if (e.textContent !== t) e.textContent = t; }, h = act && hauls.get(act.actionHrid), left = act && act.hasMaxCount ? Math.max(0, act.maxCount - act.currentCount) : null, goal = act && skill === 'enhancing' && act.enhancingMaxLevel;
            set(ui.sub, !act ? (root.classList.contains('mwan-rest') ? T('Pick something to begin', '选择一项开始') : T('Done', '已完成')) : page + (goal ? ' · ' + T('goal +', '目标 +') + goal : left !== null ? ' · ' + T('', '剩余 ') + left.toLocaleString('en') + T(' left', '') : ''));
            set(ui.rate, h && h.gain && pace[act.actionHrid] ? count((h.gain / period) * 3.6e6) + T(' XP/h', ' 经验/时') : ''); set(ui.left, left !== null && h && h.n ? span(Math.max(0, (left / (h.step || 1)) * period - (now - started))) : '');
        }
        function step(now, ahead = 0) {
            if (!root || !skill) return; arrange(); scenery(); const slimNow = seats.small; if (root.classList.contains('mwan-slim') !== slimNow) root.classList.toggle('mwan-slim', slimNow);
            it.sunk = skill === 'milking' && cfg.scenery !== false;
            const act = doing(), live = act && me1.rig && it.live, dt = Math.min(0.05, (now - last) / 1000), eyes = CYCLES[skill].read; me1.bow = eyes && live && me1.cyc && phase() > eyes[0] && phase() < eyes[1] ? -7 : 0; // the head goes down to the book
            last = now;
            flow = clamp(flow + (live && me1.cyc && !me1.body.track && !(ends && ends.bad && now - ended < ends.ms) ? dt * 6 : -dt * 9));
            busy += ((live && now - started < period * 3 + 4000 ? 1 : 0) - busy) * 0.08;
            plate(now);
            if (!live) return;
            if (now - started > period * 3 + 4000) { me1.cyc = null; return; } // the action has stalled or ended without a word
            if ((skill === 'alchemy' || skill === 'enhancing') && now - streamed >= 400) { streamed = now; moment('stream', { skill }); }
            if (!me1.cyc || me1.cyc.of !== skill || me1.cyc.rig !== me1.rig) { me1.cyc = null; plan(); gap = null; }
            const w = CYCLES[skill], f = phase(now < me1.frozen ? 0 : ahead * 1000) /* where the round will be in the picture about to be drawn */, off = me1.rig.offDef, p = progress(now);
            me1.pinch = w.snip ? (f < w.snip[2] ? ramp(f, w.snip[0], w.snip[1]) : 1 - ramp(f, w.snip[2], w.snip[3])) : 0;
            if (w.vary && f < before - 0.5) me1.recut(w.vary[(turnNo = (turnNo + 1) % w.vary.length)]);
            if (w.pour) { const on = f >= w.pour[0] && f < w.pour[1] && !me1.body.track, was = poured[0] > poured[1]; if (on && !was) poured = [now - Math.min(dt * 1000, (f - w.pour[0]) * me1.cyc.beat), -1e9]; /* it began between two pictures */ else if (!on && was) poured = [poured[0], now]; }
            me1.grasp = null;
            if (off && off.jaw && piece) {
                const [px, py, ps] = lies(), sh = piece.shape,
                    row = piece.long ? 50 : clamp(((63.5 - py) / ps) * 100 + 50, sh.top + 4, sh.bottom - 4),
                    q = it.point(px + ((side(row) - 50) / 100) * ps + (piece.long ? 5 : 1.5), piece.long ? at()[1] : 63.5);
                me1.grasp = [(q.x - me1.m[4]) / me1.m[0], (q.y - me1.m[5]) / me1.m[3]];
            }
            if (off && off.steps) me1.rig.off = aidArt(off.aid, skill === 'alchemy' ? leaf(f) : skill === 'foraging' ? 0.2 + p * 0.8 : p, (piece && piece.arts) || null);
            me1.swing = false;
            // once the figure stands there
            if (!me1.body.track)
                for (const a of w.at)
                    if (before <= f ? before < a && f >= a : before < a || f >= a)
                        FX.later(0, () => {
                            if (!skill || w !== CYCLES[skill] || !me1.live) return;
                            const b = before;
                            before = a - 0.001;
                            if (cfg.fx) CONTACT[skill]();
                            before = b;
                            if (!w.pour) moment('work', { skill });
                        });
            if (w.pour && wet !== poured[0] && poured[0] > poured[1] && now - poured[0] >= 110) { wet = poured[0]; moment('work', { skill }); } // when the stream reaches the cup
            before = f;
        }
        function under(c, now) {
            if (!seats || !skill) return;
            if (cfg.scenery !== false && !Stage.lite && cfg.idle)
                PLACES.live(
                    c, skill, now, Stage.pad + seats.w / 2, Stage.pad, seats.w, seats.h, { busy, p: progress(now), it: seats.mid, small: seats.small }
                );
            if (it.live && UNDER[skill]) { c.save(); UNDER[skill](c, now); c.restore(); }
        }
        /** The grass the cow sits in: a low rise with tufts on it, some behind and some before its edge */
        const TUFTS = [[-54, 5.6], [-49, 8.6], [-45, 7], [-39, 10], [-27, 6.4], [-15, 9], [-3, 6], [8, 8.4], [20, 6.4], [31, 10], [41, 7], [46, 8.4], [50, 9.4], [55, 6]];
        function meadow(c, now) {
            const f = it.point(50, 100), u = f.u, y = f.y + 1.6 * u,
                hill = (r, h, dy, col) => {
                    c.fillStyle = col;
                    c.beginPath();
                    c.moveTo(f.x - r * u, y + 3 * u);
                    c.bezierCurveTo(f.x - r * 0.86 * u, y - h * u + dy * u, f.x - r * 0.5 * u, y - h * u + dy * u, f.x, y - (h - 0.7) * u + dy * u);
                    c.bezierCurveTo(f.x + r * 0.5 * u, y - (h + 0.5) * u + dy * u, f.x + r * 0.86 * u, y - h * u + dy * u, f.x + r * u, y + 3 * u);
                    c.bezierCurveTo(f.x + r * 0.7 * u, y + 7.4 * u, f.x - r * 0.7 * u, y + 7.4 * u, f.x - r * u, y + 3 * u);
                    c.closePath();
                    c.fill();
                };
            const blade = (x, h, lean, w, col) => {
                c.fillStyle = col;
                c.beginPath();
                c.moveTo(x - w * u, y);
                c.quadraticCurveTo(x - w * 0.5 * u + lean * 0.3 * u, y - h * 0.62 * u, x + lean * u, y - h * u);
                c.quadraticCurveTo(x + w * 0.7 * u + lean * 0.4 * u, y - h * 0.5 * u, x + w * u, y);
                c.closePath();
                c.fill();
            };
            hill(58, 5.4, 0, '#1f5f55');
            TUFTS.forEach(([x, h], i) => {
                const s = Math.sin(now * 0.0012 + i * 1.7) * 0.8, X = f.x + x * u;
                blade(X - 1.8 * u, h * 0.86 + 1.6, -3 + s, 1.7, '#1f5f55');
                blade(X + 2 * u, h * 0.8 + 1.6, 3.2 + s, 1.6, '#1f5f55');
                blade(X, h + 2, 0.4 + s * 1.2, 1.8, '#2f8371');
            });
            hill(60, 3.4, 0.6, '#26695d');
        }
        function front(c, now) { if (!it.live || !me1.live) return; if (skill === 'milking' && cfg.scenery !== false) meadow(c, now); if (OVER[skill]) { c.save(); OVER[skill](c, now); c.restore(); } }

        // ── the server's words ──
        /** Somebody else is playing now */
        function forget() { hauls.clear(); names.clear(); pace = {}; for (const k in xpAt) delete xpAt[k]; shownHaul = undefined; level = lately = null; }
        function setActions(rows, all) {
            if (all) { actions.clear(); loaded = performance.now(); }
            running = null;
            for (const a of rows || []) if (a && a.id !== undefined) { if (a.isDone) actions.delete(a.id); else actions.set(a.id, a); }
            Stage.soon();
        }
        function setSkills(rows) {
            let gain = 0, of = null;
            for (const r of rows || []) {
                const k = tail(r.skillHrid), was = xpAt[k];
                xpAt[k] = r.experience || 0;
                if (was !== undefined && r.experience > was && k !== 'total_level') { if (SKILLS[k]) { gain = r.experience - was; of = k; } }
            }
            return { gain, of };
        }
        /** One action finished: items in rows carry their new totals */
        function finished(m) {
            const act = m.endCharacterAction || {}, info = split(act.actionHrid), now = performance.now(), gains = [], known = actions.get(act.id), was = known ? parse(known.primaryItemHash) : null, xp = setSkills(m.endCharacterSkills);
            for (const r of m.endCharacterItems || []) { const n = stockChange(r); if (n > 0 && info.skill !== 'enhancing') gains.push({ id: tail(r.itemHrid), n }); }
            if (act.id !== undefined) { setActions([act]); if (!act.isDone) running = act.id; }
            if (!SKILLS[info.skill]) return;
            const h = haulOf(act.actionHrid), more = known && act.currentCount - known.currentCount;
            h.n++;
            if (more > 0) h.step = h.step ? h.step * 0.9 + more * 0.1 : more;
            if (xp.of === info.skill) { h.xp += xp.gain; h.gain = h.gain ? h.gain * 0.85 + xp.gain * 0.15 : xp.gain; }
            for (const g of gains) h.items.set(g.id, (h.items.get(g.id) || 0) + g.n);
            const since = now - started, real = told();
            if (real) pace[act.actionHrid] = period = real; else if (started && sure && since > 250 && since < 6e5 && !document.hidden) pace[act.actionHrid] = period = since; // the first one after loading was already under way
            started = now; sure = true;
            if (!cfg.on || !cfg.work || skill !== info.skill || !Stage.ready() || !it.live) { shownHaul = undefined; return; } // laid out afresh when somebody looks
            const main = GameData.output(act.actionHrid);
            gains.forEach((g) => { g.rare = g.id !== main && RARE.test(g.id) && !(info.skill === 'alchemy' || info.id === g.id); });
            gains.sort((a, b) => (a.rare ? 1 : 0) - (b.rare ? 1 : 0) || b.n - a.n);
            if (gains[0]) { const g = gains[0], avg = usual && usual.id === g.id ? usual.avg : g.n; g.big = g.n >= 4 && g.n > avg * 1.7; usual = { id: g.id, avg: avg * 0.85 + g.n * 0.15 }; }
            const closing = act.isDone && !doing(), report = (count) => moment('done', { skill: info.skill, count }); if (!act.isDone) tray();
            if (info.skill === 'enhancing') { const e = parse(act.primaryItemHash), w = was && was.id === e.id ? was.level : level !== null && piece && piece.id === e.id ? level : otherLevel(m, e); enhanced(w, e.level, act); report(e.level > w ? 1 : 0); }
            else { report(gains.reduce((n, g) => n + g.n, 0)); if (cfg.fx) DONE[info.skill](gains, act); loot(gains, xp.gain, h); if (!closing && (gains.length || info.skill !== 'alchemy')) fresh = now; }
            // after the last one the tool is lowered at once, and the finished piece stays
            if (act.isDone) {
                hold = now + (gains.some((g) => g.rare) ? 2900 : 1500); /* a rare find is longer on its way, and its name is read until then */
                if (closing) me1.cyc = null;
                follows = closing ? 0 : hold;
            } else
                plan();
            Stage.soon(); Stage.kick();
        }
        const otherLevel = (m, h) => { const other = (m.endCharacterItems || []).find((r) => tail(r.itemHrid) === h.id && (r.enhancementLevel || 0) !== h.level); return other ? other.enhancementLevel || 0 : h.level; };
        return {
            stale() { shownHaul = undefined; }, forget, scene, leave, mount, look, units, seat, step, under, over: front, setActions, setSkills,
            finished, dev: { cheer, slump }, refresh: () => { shownKey = painted = ''; shownHaul = undefined; gap = null; },
            get on() { return !!(root && root.isConnected); }, get busy() { return busy > 0.02 || !!me1.body.track || performance.now() < hold; },
            get state() {
                return {
                    skill, period, level, gap, seats, phase: phase(), progress: progress(performance.now()),
                    haul: doing() && hauls.get(doing().actionHrid), actions: [...actions.values()]
                };
            }
        };
    })();

    const WORK_CSS = `
        .mwan-scene{
            position:relative; isolation:isolate; flex:none; grid-column:1/-1; align-self:stretch; box-sizing:border-box; width:auto; height:14rem;
            margin:0 .5rem .5rem; border-radius:var(--radius-lg,.5rem); overflow:hidden; background:var(--color-space-900,#192142);
            color:var(--color-neutral-100,#e7e7e7); font-size:.8125rem; line-height:1.125rem; font-weight:500; text-align:left; --mwan-edge:.5rem
        }
        .mwan-scene *{box-sizing:border-box}
        .mwan-place{position:absolute;inset:0;width:100%;height:100%}
        [data-place="plain"] .mwan-place{display:none}
        .mwan-job{
            position:absolute; z-index:6; left:var(--mwan-edge); top:var(--mwan-edge); box-sizing:border-box; width:max-content; min-width:16rem;
            max-width:min(24rem,34%); display:grid; grid-template-columns:2.25rem 1fr auto; column-gap:.5rem; row-gap:.3125rem; align-items:center;
            padding:.4375rem .5rem; border-radius:.375rem; background:var(--color-midnight-700,#20212f)
        }
        .mwan-job-pic{width:2.25rem;height:2.25rem;padding:.25rem;border-radius:.25rem;background:var(--color-midnight-500,#2c2e45)}
        .mwan-job-pic svg,.mwan-slot-pic svg,.mwan-find svg{display:block;width:100%;height:100%}
        .mwan-job-words{grid-column:2/4;min-width:0}
        .mwan-job-words>*{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
        .mwan-job-name{display:flex;gap:.25em;font-size:.875rem;font-weight:600;line-height:1.1875rem}
        .mwan-job-it{min-width:0;overflow:hidden;text-overflow:ellipsis}.mwan-job-lv{flex:none}
        .mwan-job-sub{font-size:max(.75rem,9px);line-height:1rem;color:var(--color-space-300,#98a7e9);font-variant-numeric:tabular-nums}
        .mwan-job-bar{grid-column:1/4;height:1rem;font-size:max(.75rem,9px);line-height:1rem}
        .mwan-job-rate,.mwan-job-left{font-size:max(.75rem,9px);line-height:.9375rem;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--color-space-200,#bbc5f1)}
        .mwan-job-rate{grid-column:1/3}.mwan-job-left{grid-column:3;text-align:right}
        .mwan-job-rate:empty,.mwan-job-left:empty{display:none}
        .mwan-rest .mwan-job-bar{display:none}
        .mwan-haul{position:absolute;z-index:1;right:var(--mwan-edge);top:var(--mwan-edge);display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.25rem;width:15rem}
        .mwan-slot{position:relative;flex:none;width:2.625rem;height:2.625rem;border-radius:.25rem;background:var(--color-midnight-500,#2c2e45);box-shadow:0 0 0 .0625rem var(--color-midnight-700,#20212f)}
        .mwan-slot-pic{position:absolute;left:15%;top:12%;width:70%;height:70%}
        .mwan-slot-num{position:absolute;right:.1875rem;bottom:-.0625rem;font-size:.75rem;line-height:1rem;font-weight:600;font-variant-numeric:tabular-nums;text-shadow:-1px 0 #131419,0 1px #131419,1px 0 #131419,0 -1px #131419}
        .mwan-slot-gain{position:absolute;inset:0 -.5rem .5625rem;display:grid;place-items:center;font-weight:800;line-height:1;white-space:nowrap;text-shadow:-1px 0 #131419,0 1.5px #131419,1px 0 #131419,0 -1px #131419,1px 1px #131419,-1px 1px #131419}
        .mwan-slot-gain.mwan-big{color:var(--color-orange-300,#fcc778)}
        .mwan-slot.mwan-wait{opacity:0}
        .mwan-slot-xp{background:var(--color-space-800,#273366)}
        .mwan-slot-rare{background:var(--color-orange-800,#64410b);box-shadow:inset 0 0 0 .125rem var(--color-orange-500,#faa21e)}
        .mwan-try{min-width:2rem;height:1.375rem;padding:0 .25rem;border-radius:.25rem;font-size:.75rem;line-height:1.375rem;font-weight:700;text-align:center;background:var(--color-midnight-500,#2c2e45);box-shadow:inset 0 -.1875rem 0 rgba(0,0,0,.14)}
        .mwan-try[data-how="up"]{background:var(--color-jade-500,#2fc4a7);color:#06281f}
        .mwan-try[data-how="blessed"]{background:var(--color-orange-500,#faa21e);color:#3a2400}
        .mwan-try[data-how="kept"]{background:var(--color-ocean-400,#4aa3e6);color:#06203a}
        .mwan-try[data-how="down"]{background:var(--color-scarlet-400,#d95c64);color:#2b0508}
        .mwan-find{
            order:9; display:flex; align-items:center; gap:.375rem; height:1.75rem; padding:.125rem .75rem .125rem .375rem; border-radius:.25rem;
            background:var(--color-orange-500,#faa21e); box-shadow:inset 0 -.1875rem 0 rgba(0,0,0,.14); color:#3a2400; font-size:.875rem;
            font-weight:700; white-space:nowrap
        }
        .mwan-slim .mwan-find{position:absolute;z-index:7;top:calc(var(--mwan-edge) + .3125rem);right:calc(var(--mwan-edge) + .375rem);max-width:calc(100% - 9.5rem);height:1.875rem}.mwan-slim .mwan-find>div{overflow:hidden;text-overflow:ellipsis}
        .mwan-find svg{flex:none;width:1.375rem;height:1.375rem}
        .mwan-slim{height:14.5rem;--mwan-edge:.375rem}
        .mwan-slim .mwan-job{width:auto;min-width:0;max-width:none;right:var(--mwan-edge);grid-template-columns:1.875rem 1fr auto;padding:.3125rem .375rem;row-gap:.25rem}
        .mwan-slim .mwan-job-pic{width:1.875rem;height:1.875rem;padding:.1875rem}
        .mwan-slim .mwan-job-words{grid-column:2/3}
        .mwan-slim .mwan-job-rate{grid-column:3;grid-row:1;align-self:start;padding-top:.125rem}.mwan-slim .mwan-job-left{grid-column:3;grid-row:1;align-self:end;padding-bottom:.125rem}
        .mwan-slim .mwan-haul{top:4.875rem;bottom:var(--mwan-edge);width:4.5rem;flex-direction:column;flex-wrap:wrap-reverse;justify-content:flex-start;align-content:flex-start}
        .mwan-slim .mwan-slot{width:2.125rem;height:2.125rem}
        .mwan-slim .mwan-slot-num{font-size:.6875rem;line-height:.875rem}
    `;

    // ───────────────────────── stage: tie units to the page ─────────────────────────
    /**
     * Three layers over the battle (or the skill scene): what lies behind bodies, the bodies, and what flies in front. The page
     * itself is only measured, never moved: the game's own picture is hidden where one of ours stands in for it.
     */
    const Stage = (() => {
        const PANEL = '[class*="BattlePanel_battleArea"]', PADS = 32; // room beyond the edge for a raised sword, but none on the right: the page would get a scroll bar
        let area = null, root = null, back = null, front = null, over = null, raf = 0, last = 0, queued = false, cost = 0, slow = 16, lite = false,
            flips = 0, calm = 0, fine = 0, working = false, W = 0, H = 0, D = 1, box = null, odd = false, long = [], cut = '', sides = [], laid = '',
            strip = true, zoom = 1, asleep = false, tiny = false, readAt = 0;
        const places = new Map(); // asked for several times in one picture, read once

        const findArea = () => $$(PANEL).find((el) => !el.closest('[class*="GuildPanel"]')) || null;
        const cards = (side) => (area ? $$('[class*="BattlePanel_' + side + '"] [class*="CombatUnit_combatUnit"]', area) : []);
        const fighters = () => battle.players.concat(battle.monsters);
        const units = () => (working ? Work.units : fighters());

        function build(host) {
            root = document.createElement('div'); root.className = 'mwan-stage'; root.setAttribute('aria-hidden', 'true');
            const flat = (cls) => { const c = document.createElement('canvas'); c.className = cls; root.append(c); return c.getContext('2d'); };
            back = flat('mwan-back'); const ink = Ink.canvas(); if (ink) root.append(ink); front = flat('mwan-front'); if (PHONE && !working) Bars.build(root);
            over = document.createElement('div'); over.className = 'mwan-stage mwan-over'; over.setAttribute('aria-hidden', 'true'); host.append(root, over); W = H = 0; cut = '';
        }
        function strike() { if (root) { root.remove(); over.remove(); } root = back = front = over = null; }
        /** The one place that hides the game's own picture or brings it back. It is hidden only behind one of ours, so nobody's card is ever empty */
        const veil = (u, on) => { const el = u.actor.el; if (el) el.classList.toggle('mwan-hide', on && Ink.up && u.actor.due); };
        function sit(u, el) {
            if (!el || !el.isConnected) { if (u.actor.el) release(u); return; }
            if (u.actor.el !== el) { const seat = u.actor.seat; if (u.actor.el) release(u); u.actor.el = el; u.actor.seat = seat; veil(u, ready()); } // a card built anew stands where the old one stood; the next frame has the last word
        }
        function release(u) { veil(u, false); u.actor.leave(); }

        // ── room for everybody ──
        const plain = (s) => { delete s.dataset.mwanFit; for (const k of 'wmin') s.style.removeProperty('--mwan-' + k); };
        const mark = (s, p) => { s.dataset.mwanFit = p.level; for (const [k, v] of [['w', p.w + 'px'], ['m', p.m + 'px'], ['i', p.i + 'px'], ['n', p.n]]) s.style.setProperty('--mwan-' + k, v); };
        const unlay = () => { sides.forEach(plain); sides = []; laid = ''; strip = true; };
        /**
         * Everybody has to be in sight. Where the cards are too tall for the battle, the strip above them goes first, then the cards get smaller, and in the
         * end names and figures give way (level 1: slim bars, 2: hardly more than the picture). It follows from the size of the battle and how many there are.
         */
        function lay() {
            if (!sides.length || working) return;
            const grids = sides.map((s) => $('[class*="BattlePanel_combatUnitGrid"]', s)),
                key = [
                    area.clientWidth, area.clientHeight, innerWidth, innerHeight, cfg.hud, cfg.rail,
                    ...grids.map((g) => (g ? g.childElementCount : 0))
                ].join();
            if (key === laid) return;
            const card = grids[0] && grids[0].firstElementChild, model = card && $('[class*="CombatUnit_model"]', card); if (!model) return; laid = key; sides.forEach(plain);
            const em = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, H = area.clientHeight, W = sides[0].offsetWidth,
                gap = 2 * em, count = grids.map((g) => (g ? g.childElementCount : 0)),
                high = cfg.rail && area.clientWidth > HUD.NARROW ? 48 * em : 0;
            const need = Math.max(...grids.map((g) => {
                const a = g && g.firstElementChild, z = g && g.lastElementChild; return a ? z.offsetTop + z.offsetHeight - a.offsetTop + 4 : 0;
            })),
                full = { w: card.offsetWidth, m: model.offsetHeight, i: ($('[class*="CombatUnit_monsterIcon"]', area) || model).offsetHeight };
            if (need > H) {
                const rest = [0, 1, 2].map((level) => { mark(sides[0], { level, w: full.w, m: full.m, i: full.i, n: 1 }); return card.offsetHeight - model.offsetHeight + 1; }), LEAST = [52, 40, 20]; // what a card has besides its picture, and the smallest picture that is worth it
                const size = (n, level, most) => {
                    let best = null;
                    for (let c = 1; c <= n; c++) {
                        const rows = Math.ceil(n / c), w = Math.min(full.w, Math.floor((W - 6 - (c - 1) * gap) / c)),
                            m = Math.floor(Math.min(w, most, (H - 6 - (rows - 1) * gap) / rows - rest[level]));
                        if (!best || m > best.m * 1.06 || (m >= best.m && w >= best.w) || (rows === 1 && m > best.m * 0.94 && w > 84 * em)) // one row leaves them room to leap, as long as the figures fit on it
                            best = { level, w, m, n: c, i: Math.round(m * (level ? 0.8 : full.i / full.m)) };
                    }
                    return best;
                };
                const choose = (n, from = 0, most = full.m) => { if (!n) return null; for (let level = from; level < 3; level++) { const p = size(n, level, most); if (p.m >= Math.min(LEAST[level], most)) return p; } return null; };
                const us = choose(count[0]), them = us && choose(count[1], us.level, us.m), plans = us && (them || !count[1]) ? [us, them] : []; // enemies are never larger than the party, whose size stays from wave to wave
                sides.forEach((s, i) => (plans[i] ? mark(s, plans[i]) : plain(s)));
            }
            strip = need <= H - high; HUD.fresh(); soon();
        }

        function sync() {
            queued = false; readAt = 0;
            GameTab.check();
            const fight = findArea(), found = cfg.on ? fight || Work.scene() : null;
            zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1; if (area && area !== found) { fighters().forEach(release); if (!found || fight) Work.leave(); HUD.leave(); FX.wipe(); unlay(); strike(); area = null; }
            if (!found) { Work.leave(); return; }
            area = found; working = !fight; asleep = !!area.checkVisibility && !area.checkVisibility(); // the page is there, but the part with the battle is not shown
            if (!root || root.parentNode !== area) { strike(); build(area); }
            if (working) { Work.mount(); kick(); return; }
            const byName = new Map();
            for (const card of cards('playersArea')) { const n = $('[class*="CombatUnit_name"]', card); if (n) byName.set(n.textContent.trim(), card); }
            battle.players.forEach((u) => { const card = byName.get(u.name); u.card = card || null; if (card) u.actor.refresh(); sit(u, card && $('[class*="FullAvatar_fullAvatar"]', card)); });
            const foes = cards('monstersArea'), same = foes.length === battle.monsters.length;
            battle.monsters.forEach((u, i) => { u.card = (same && foes[i]) || null; const el = u.card && $('[class*="CombatUnit_unitIconContainer"]', u.card); sit(u, el && ($('svg', el) || $('img', el))); });
            HUD.sync(area, fighters());
            const now = ['players', 'monsters'].map((s) => $('[class*="BattlePanel_' + s + 'Area"]', area)).filter(Boolean); if (now.some((s, i) => s !== sides[i])) { unlay(); sides = now; } lay();
            // how far down its picture its own bars reach
            for (const u of fighters()) {
                const bar = u.card && (u.hud ? u.hud.mp.el : $('[class*="ManapointsBar_"]', u.card));
                u.brim = bar && u.actor.el ? (
                    bar.getBoundingClientRect().bottom - u.actor.el.getBoundingClientRect().top
                ) / ((box && box.k) || 1) : 0;
            }
            long = $$('[class*="BattlePanel_playersArea"],[class*="BattlePanel_monstersArea"]', area).filter((s) => s.scrollHeight > s.clientHeight + 8); // the game's own grid is always 4 px too tall for its side
            kick();
        }
        function soon() { if (!queued) { queued = true; setTimeout(sync, 30); } }
        const placed = (u) => !!u.actor.seat && (u.actor.live || !u.isPlayer || !!u.card);
        const stuck = () => !!raf && performance.now() - last > 2500; // a covered window can stop getting frames without being called hidden
        const ready = () => !!area && area.isConnected && !asleep && !document.hidden && !stuck();

        function measure() {
            const a = area.getBoundingClientRect(), k = area.offsetWidth ? a.width / area.offsetWidth : 1; // the page may be scaled as a whole
            const w = Math.round(a.width / k) + PADS, h = Math.round(a.height / k) + PADS * 2, d = Math.min((window.devicePixelRatio || 1) * zoom * Math.min(k, 1.5), lite ? 1 : 2);
            if (w !== W || h !== H || d !== D) { W = w; H = h; D = d; for (const c of [back.canvas, front.canvas]) { c.width = Math.round(W * D); c.height = Math.round(H * D); } }
            tiny = PHONE && a.width * zoom < 300; /* as in the app's floating window: a few centimetres, on the two slowest cores of the phone */
            box = { x: a.left - PADS * k, y: a.top - PADS * k, k }; if (PHONE && !working) Bars.place(box, W, H, (window.devicePixelRatio || 1) * zoom);
        }
        /** A side that has to scroll is cut off where the page cuts it, wherever there is more of it to come */
        function trim() {
            let top = 0, foot = 0; for (const s of long) { if (s.scrollTop > 2) top = PADS + s.offsetTop; if (s.scrollTop < s.scrollHeight - s.clientHeight - 6) foot = PADS; }
            const to = top || foot ? `inset(${top}px 0 ${foot}px)` : ''; if (to !== cut) root.style.clipPath = over.style.clipPath = cut = to;
        }
        /** A seat somewhat larger, its ground where it was, then a little lower */
        const seatIn = (r, z, low) => { const g = (GROUND + M) / BOX; r.x -= (r.w * (z - 1)) / 2; r.y += r.h * (low - g * (z - 1)); r.w *= z; r.h *= z; };
        /** Where an element is, in stage pixels */
        function rect(el) {
            if (working) return read(el); let at = places.get(el); if (!at) places.set(el, (at = read(el))); return { ...at };
        }
        function read(el) { const r = el.getBoundingClientRect(); return { x: (r.left - box.x) / box.k, y: (r.top - box.y) / box.k, w: r.width / box.k, h: r.height / box.k }; }

        const NOBODY = [];
        const rank = (a) => (a.arcs && a.arcs.length ? 2 : a.trip ? 1 : 0); // whoever is striking is in front
        /** Whoever leaves their card, or the ground, passes in front of the bars there, not behind them; and a bystander they stop in front of stands back in the dusk */
        function pass(all, dt, cast, now) {
            if (tiny) { for (const { actor: a, hud } of all) { a.before = NOBODY; a.hull = null; a.dim = 0; if (hud) hud.lower(false, false); } return; }
            const out = all.filter((u) => u.card && u.actor.live && u.actor.fall < 1 && u.actor.abroad).map((u) => u.actor), at = (a, k) => { const s = a.seat, x = s.x + s.w / 2 + a.go[0], y = s.y + a.go[1] - (a.lift || 0); return [x - s.w * k, x + s.w * k, y, y + s.h]; };
            for (const u of all) {
                const a = u.actor, under = FX.under_(u, now); let low = a.acting || !!(a.arcs && a.arcs.length) || under, others = under, dim = 0; // a raised sword and the trace of a blade go over the bars of its own card too
                if (out.length && a.seat && u.card) {
                    const r = rect(u.card), m = at(a, 0.28); for (const o of out) {
                        if (o === a) { low = true; if (a.go[1] > 4 * a.u) others = true; continue; } const b = at(o, 0.36); if (o.prey.includes(a)) { b[0] -= o.seat.w * 0.4; b[1] += o.seat.w * 0.4; } if (b[1] < r.x || b[0] > r.x + r.w || b[3] < r.y || b[2] > r.y + r.h) continue; low = others = true;
                        if (Math.abs(o.speed) < 2.5 * o.u && o.fall < 0.12 && !o.prey.includes(a) && !a.abroad) dim = Math.max(dim, ramp((Math.min(b[1], m[1]) - Math.max(b[0], m[0])) / (m[1] - m[0]), 0.3, 0.6) * ramp((Math.min(b[3], m[3]) - Math.max(b[2], m[2])) / (m[3] - m[2]), 0.3, 0.6));
                    }
                }
                a.before = NOBODY;
                a.hull = null;
                if (out.length && a.seat && a.live) {
                    const mine = cast.indexOf(u), m = at(a, 0.62);
                    a.before = out.filter((o) => {
                        if (o === a || cast.indexOf(o.unit) < mine) return false;
                        const b = at(o, 0.5);
                        return b[0] < m[1] && b[1] > m[0] && b[2] < m[3] && b[3] > m[2];
                    });
                    if (!a.before.length) a.before = NOBODY;
                }
                a.dim = dim || a.dim > 0.01 ? a.dim + (dim - a.dim) * Math.min(1, dt * 14) : 0; if (u.hud) u.hud.lower(low, others);
            }
        }
        function tick(now) {
            raf = 0;
            try { draw(now); } catch (e) { units().forEach((u) => veil(u, false)); strike(); if (PHONE) HUD.leave(); throw e; } // the game's own pictures step in until the next try, and its bars where ours are drawn
        }
        /** The next picture. In between the page may sleep: asking for every one of the screen's own keeps all of it awake. 14 ms early, so that the right one is not missed */
        function again(now) { const rest = cfg.fps ? 1000 / cfg.fps - 14 - (performance.now() - now) : 0; if (rest < 4) raf = requestAnimationFrame(tick); else { raf = -1; setTimeout(() => { raf = requestAnimationFrame(tick); }, rest); } }
        function draw(now) {
            if (!ready() || !root) { FX.wipe(); return; }
            const gap = now - last; if (cfg.fps && gap < 1000 / cfg.fps - 4) { raf = requestAnimationFrame(tick); return; }
            const pace = cfg.fps ? Math.max(0, 1000 / cfg.fps - 16) : 0; // frames left out on purpose are not a slow device
            if (gap > 2500) FX.wipe(); slow += (Math.min(100, gap) - slow) * 0.02;
            // the longer it holds, the sooner it may be tried again
            if (
                lite ? (slow < 19 + pace || (slow < 35 + pace && cost < 4)) && now > calm : slow > (cfg.fps ? Math.max(36, 1000 / cfg.fps + 8) : 36)
            ) { lite = !lite; if (lite) { flips = now - fine < 3e5 ? Math.min(6, flips + 1) : 1; calm = now + 2e4 * flips; } else fine = now; }
            // At the screen's own rate, up to a hundred times a second. Fewer when nobody is at work, and on a device that cannot keep up, between blows
            odd = !odd; if (gap < 9.5 || (!FX.count && (working ? !Work.busy && gap < 24 : cost > 9 && odd && !cfg.fps))) { raf = requestAnimationFrame(tick); return; }
            const dt = Math.min(SLOW, gap / 1000 || 0.016), began = performance.now(); last = now;
            if (!tiny || working || now - readAt > 250) { readAt = now; places.clear(); lay(); measure(); if (!working) trim(); } /* nobody can scroll in a tiny window */
            const all = units();
            if (working) Work.step(now, dt);
            for (const u of all) {
                const a = u.actor, el = a.el; if (!el) { a.seat = null; continue; }
                const r = working ? Work.seat(u, rect) : rect(el); a.seat = r && r.w > 4 ? r : null; if (!a.seat) continue;
                if (!working) {
                    if (r.h < r.w - 1) { r.x += (r.w - r.h) / 2; r.w = r.h; }
                    if (u.isPlayer) seatIn(r, 1.06, 0.018);
                    else { a.zoom = 1.16; r.y += r.h * 0.004; }
                    const s = u.side || (u.side = el.closest('[class*="BattlePanel_playersArea"],[class*="BattlePanel_monstersArea"]'));
                    if (s && s.isConnected) {
                        const q = rect(s); if (r.x + r.w < q.x || r.x > q.x + q.w || r.y + r.h < q.y || r.y > q.y + q.h) { a.seat = null; continue; }
                    } else
                        u.side = null;
                }
                a.update(now, dt);
            }
            for (const u of all) veil(u, !!u.actor.seat); // whoever has no seat is not drawn
            FX.run(now); // what is due happens where everybody is now, not where they were a moment ago
            const cast = all.filter((u) => u.actor.live).sort((a, b) => (a.actor.z || 0) - (b.actor.z || 0) || rank(a.actor) - rank(b.actor) || a.actor.seat.y + a.actor.go[1] - b.actor.seat.y - b.actor.go[1]);
            if (!working) pass(all, dt, cast, now);
            for (const c of [back, front]) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.setTransform(D, 0, 0, D, 0, 0); }
            const [sx, sy] = FX.shaken(now); if (sx || sy) { back.translate(sx, sy); front.translate(sx, sy); }
            if (working) Work.under(back, now); FX.under(back, now, cast);
            if (Ink.begin(back.canvas.width, back.canvas.height)) { for (const u of cast) { if (sx || sy) { u.actor.m = u.actor.m.slice(); u.actor.m[4] += sx; u.actor.m[5] += sy; } u.actor.ink(now, D); } Ink.end(); }
            FX.over(front, now, cast, D); if (working) Work.over(front, now); else { HUD.frame(front, now, dt, all); arrived(now); }
            cost += (performance.now() - began - cost) * 0.05;
            again(now);
        }
        function kick() { if (!raf && ready()) { last = performance.now() - 16; raf = requestAnimationFrame(tick); } }
        function refreshLooks() { battle.players.forEach((u) => u.actor.refresh()); if (working) soon(); GameTab.update(); }
        function reset() { units().forEach((u) => { release(u); }); Work.refresh(); sync(); }
        return {
            sync, soon, kick, ready, placed, refreshLooks, reset, release, rect, get strip() { return strip; }, get tiny() { return tiny; },
            get lite() { return lite; }, get width() { return W - PADS; }, get area() { return area; }, get root() { return root; },
            get over() { return over; }, get cost() { return cost; }, get pad() { return PADS; }
        };
    })();

    // ───────────────────────── the bars of the cards, drawn ─────────────────────────
    /**
     * On the phone the bars are no parts of the page but drawn, on canvases as fine as the screen. As parts of the page every step of one
     * made the browser paint the card behind it anew. Only a bar that has changed is drawn again. The page still says where a bar is and
     * what it looks like: its element is there, but empty.
     */
    const Bars = (() => {
        const FADE = 350; // as long as the card itself takes to fade
        let over = null, under = null, box = null, B = 1, fx = 0, fy = 0, W = 0, H = 0;
        const flat = (root, first) => { const c = document.createElement('canvas'); c.className = 'mwan-bars'; if (first) root.prepend(c); else root.append(c); c.addEventListener('contextrestored', () => { lost++; }); return c.getContext('2d'); };
        /** One in front of the figures, one behind them for whoever's card is being passed */
        function build(root) { under = flat(root, true); over = flat(root, false); W = H = behind = 0; under.canvas.style.display = 'none'; }
        /** at: the stage on the page, w and h: its size, k: the scale of the page, s: pixels of the screen to one of the page */
        function place(at, w, h, s) {
            box = at; const b = s * at.k, x = Math.round(at.x * s) - at.x * s, y = Math.round(at.y * s) - at.y * s, cw = Math.ceil(w * b) + 1, ch = Math.ceil(h * b) + 1;
            const same = cw === W && ch === H && b === B; if (same && Math.abs(x - fx) < 0.02 && Math.abs(y - fy) < 0.02) return;
            W = cw; H = ch; B = b; fx = x; fy = y;
            for (const c of [under, over]) { const e = c.canvas; if (!same) { e.width = W; e.height = H; e.style.width = W / B + 'px'; e.style.height = H / B + 'px'; } e.style.left = fx / B + 'px'; e.style.top = fy / B + 'px'; }
            if (!same) lost++;
        }
        let behind = 0; // bars on the canvas behind the figures: without any it is taken out, and costs nothing
        const settle = () => { const on = behind > 0 ? '' : 'none'; if (under.canvas.style.display !== on) under.canvas.style.display = on; };
        let lost = 0; // counts up when everything has to be drawn again
        if (PHONE && document.fonts) document.fonts.addEventListener('loadingdone', () => { lost++; });
        document.addEventListener('visibilitychange', () => { lost++; }); // a phone may throw away pictures nobody sees

        /** The same bar as UI.Meter, to be used in the same way */
        class Drawn {
            constructor(cls) { this.word = document.createElement('span'); this.el = UI.box('mwan-meter mwan-drawn ' + cls, this.word); this.v = this.w = 0; this.from = 1; this.t = ''; this.rising = false; this.look = this.had = null; this.stale = true; this.step = 0.0008; }
            put(v, w = 0) { if (Math.abs(v - this.v) > this.step || Math.abs(w - this.w) > this.step || (v !== this.v && (v === 0 || v === 1))) { this.v = v; this.w = w; this.stale = true; } }
            text(t) { if (t !== this.t) { this.t = t; this.stale = true; this.short = null; } }
            up(on) { this.rising = on; this.stale = true; }
            run(f) { this.from = f; this.stale = true; }
            /** Reads from the page how it is to look */
            read(card) {
                const e = this.el, a = card.getBoundingClientRect(), r = e.getBoundingClientRect(), s = getComputedStyle(e),
                    px = parseFloat(s.fontSize) * B, k = box.k, own = (n, d) => s.getPropertyValue(n).trim() || d, word = getComputedStyle(this.word),
                    rem = parseFloat(getComputedStyle(document.documentElement).fontSize) * B;
                const look = {
                    x: (r.left - a.left) / k, y: (r.top - a.top) / k, w: r.width / k, h: r.height / k,
                    font: `${s.fontWeight} ${px.toFixed(2)}px ${s.fontFamily}`, line: parseFloat(s.lineHeight) * B,
                    pad: parseFloat(word.paddingLeft) * B, R: rem * 0.1875, bare: word.display === 'none', base: s.backgroundColor, light: s.color,
                    col: own('--c', '#a272e4'), ink: own('--ink', '#1c0f33'), hot: own('--hot', '')
                };
                const key = JSON.stringify(look) + B; if (key !== this.key) { this.key = key; this.look = look; this.step = (Stage.tiny ? 1 : 0.5) / Math.max(1, look.w * B); /* half a pixel */ this.stale = true; this.short = null; }
            }
            /** What of the text there is room for */
            says(c) {
                if (this.short === null) {
                    const { w, pad } = this.look, room = w * B - pad * 2 + 0.5, m = c.measureText(this.t);
                    let t = this.t;
                    if (m.width > room) { while (t && c.measureText(t + '…').width > room) t = t.slice(0, -1); t += '…'; }
                    this.short = t;
                    const up = Math.round(m.fontBoundingBoxAscent), low = Math.round(m.fontBoundingBoxDescent);
                    this.base = Math.round((this.look.line - up - low) / 2 + up);
                }
                return this.short;
            }
            wipe() { const o = this.had; if (!o) return; if (o.c === under) behind--; if (o.c.canvas.isConnected) o.c.clearRect(o.x, o.y, o.w, o.h); this.had = null; }
            paint(c, x, y, w, h, alpha) {
                const l = this.look, R = l.R, say = (ink) => { if (l.bare || !this.t) return; c.fillStyle = ink; c.fillText(this.says(c), x + w / 2, y + this.base); };
                c.font = l.font; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
                const shape = (a, b) => { c.beginPath(); if (c.roundRect) c.roundRect(a, y, b - a, h, Math.min(R, (b - a) / 2)); else c.rect(a, y, b - a, h); };
                const part = (p, q, col, ink, shade) => { const a = x + p * w, b = x + q * w; if (b - a < 0.3) return; c.save(); shape(a, b); c.fillStyle = col; c.fill(); c.clip(); if (shade) { c.fillStyle = 'rgba(0,0,0,.14)'; c.fillRect(a, y + h - R, b - a, R); } say(ink); c.restore(); };
                if (h < 9 && l.bare && alpha > 0.999) { // too thin for round ends and words
                    const bit = (p, q, col, dark) => { const a = Math.round(p * w), b = Math.round(q * w); if (b <= a) return; c.fillStyle = col; c.fillRect(x + a, y, b - a, h); if (dark) { c.fillStyle = 'rgba(0,0,0,.14)'; c.fillRect(x + a, y + h - 1, b - a, 1); } };
                    bit(0, 1, l.base); bit(this.v, this.w, this.rising ? '#d5f3ed' : '#fff'); bit(0, this.v, l.col, true); bit(this.from, 1, l.hot); return;
                }
                shape(x, x + w); c.fillStyle = l.base; c.fill(); say(l.light);
                if (this.w > this.v) part(0, this.w, this.rising ? '#d5f3ed' : '#fff', '#2c2e45');
                part(0, this.v, l.col, l.ink, true); if (this.from < 1) part(this.from, 1, l.hot, l.ink);
                if (alpha < 0.999) { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.globalCompositeOperation = 'destination-in'; c.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`; c.fillRect(x, y, w, h); c.restore(); }
            }
            draw(at, low, alpha) {
                const l = this.look, c = low ? under : over; if (!l || !c) return; const x = Math.round((at.x + l.x) * B - fx), y = Math.round((at.y + l.y) * B - fy), w = Math.round(l.w * B), h = Math.round(l.h * B), o = this.had;
                if (!this.stale && o && o.c === c && o.x === x && o.y === y && o.alpha === alpha && o.lost === lost) return;
                this.wipe(); this.stale = false; if (o && o.lost !== lost) this.short = null; if (w < 1 || h < 1) return; this.paint(c, x, y, w, h, alpha); this.had = { c, x, y, w, h, alpha, lost }; if (c === under) behind++;
            }
        }
        /** All bars of one card. low: the ones at the top are behind the figures, shy: the one at the foot */
        function draw(p, now) {
            if (p.gone !== p.dim) { p.pale = p.dim === undefined ? (p.gone ? 0.42 : 1) : p.pale; p.was0 = p.pale; p.dimAt = p.dim === undefined ? -1e9 : now; p.dim = p.gone; }
            const t = clamp((now - p.dimAt) / FADE), to = p.gone ? 0.42 : 1; p.pale = t < 1 ? p.was0 + (to - p.was0) * t * (2 - t) : to;
            const at = Stage.rect(p.card); p.hp.draw(at, p.low, p.pale); p.mp.draw(at, p.low, p.pale); p.cast.draw(at, p.shy, p.pale);
        }
        return { Drawn, build, place, draw, settle };
    })();

    // ───────────────────────── combat display ─────────────────────────
    /**
     * How a fight reads: bars that move when a blow is seen to land, what everybody is about to do, what is on them and for how long, whose
     * turn is next. It lies over the game's own card, which stays where it is and can still be clicked. Turned off, the game's bars are back.
     */
    const HUD = (() => {
        const NS = 'http://www.w3.org/2000/svg', { box, words, near, figures } = UI, DRAWN = PHONE, Meter = DRAWN ? Bars.Drawn : UI.Meter;
        /** Small pictures for what is on somebody: [colour, shape, what it is] */
        const FIVE = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.46 : 1, a = -Math.PI / 2 + (i / 10) * TAU; return (i ? 'L' : 'M') + (Math.cos(a) * r).toFixed(2) + ' ' + (0.08 + Math.sin(a) * r).toFixed(2); }).join('') + 'Z';
        const SIGNS = {
            burning: ['#ff9a3d', 'M.08 -1C.2 -.5 .78 -.18 .7 .4C.63 .82 .32 1 0 1C-.32 1 -.68 .8 -.7 .36C-.71 .02 -.44 -.1 -.38 -.44C-.18 -.32 -.1 -.18 -.08 0C.12 -.22 .18 -.6 .08 -1Z', T('Burning', '燃烧')],
            bleeding: ['#ff6f79', 'M0 -1C.32 -.45 .68 -.05 .68 .34A.68 .66 0 0 1 -.68 .34C-.68 -.05 -.32 -.45 0 -1Z', T('Bleeding', '流血')],
            sundered: ['#b9c6f5', 'M-.14 -.98L-.88 -.72V.02C-.88 .5 -.5 .8 -.14 1L.04 .42L-.26 .16L.06 -.28L-.22 -.52ZM.2 -.96L.88 -.72V.02C.88 .5 .52 .8 .18 1L.36 .42L.06 .16L.38 -.28L.1 -.52Z', T('Armor broken', '破甲')],
            weakened: ['#f0939a', 'M-.34 -.95H.34V-.02H.88L0 .95L-.88 -.02H-.34Z', T('Weakened', '虚弱')],
            corroded: ['#b7dd4a', 'M-.28 -.12A.55 .55 0 1 0 -.28 .98A.55 .55 0 1 0 -.28 -.12ZM.52 -.6A.38 .38 0 1 0 .52 .16A.38 .38 0 1 0 .52 -.6ZM-.22 -.98A.27 .27 0 1 0 -.22 -.44A.27 .27 0 1 0 -.22 -.98Z', T('Corroded', '腐蚀')],
            chilled: ['#a8d4ff', 'M-.14 -1H.14V-.42L.52 -.66L.66 -.42L.28 -.2V.2L.66 .42L.52 .66L.14 .42V1H-.14V.42L-.52 .66L-.66 .42L-.28 .2V-.2L-.66 -.42L-.52 -.66L-.14 -.42Z', T('Slowed', '减速')],
            smoked: ['#c9c2e4', 'M-.56 .62A.44 .44 0 0 1 -.6 -.24A.54 .54 0 0 1 .34 -.5A.46 .46 0 0 1 .76 .02A.33 .33 0 0 1 .66 .62Z', T('Smoke', '烟雾')],
            stunned: ['#ffc44d', FIVE, T('Stunned', '眩晕')],
            blinded: ['#bda0ff', 'M-1 .04C-.6 -.62 .6 -.62 1 .04C.6 .7 -.6 .7 -1 .04ZM0 -.3A.34 .34 0 1 0 0 .38A.34 .34 0 1 0 0 -.3ZM-.92 .7L.7 -.92L.92 -.7L-.7 .92Z', T('Blinded', '致盲')],
            silenced: ['#bda0ff', 'M-.95 -.85H.95V.42H-.1L-.55 .92V.42H-.95ZM-.36 -.62L-.52 -.46L-.24 -.2L-.52 .06L-.36 .22L-.02 -.04L.32 .22L.48 .06L.2 -.2L.48 -.46L.32 -.62L-.02 -.36Z', T('Silenced', '沉默')],
            cursed: ['#bda0ff', 'M0 -1C.75 -1 1 -.5 1 -.05C1 .3 .78 .45 .6 .5V.95H-.6V.5C-.78 .45 -1 .3 -1 -.05C-1 -.5 -.75 -1 0 -1ZM-.4 -.3A.26 .26 0 1 0 -.4 .22A.26 .26 0 1 0 -.4 -.3ZM.4 -.3A.26 .26 0 1 0 .4 .22A.26 .26 0 1 0 .4 -.3Z', T('Cursed', '诅咒')],
            rooted: ['#7fdc8e', 'M-.9 .9C-1 -.3 -.2 -1 .95 -.95C1 .2 .3 1 -.9 .9ZM-.72 .72L.42 -.5L.5 -.42L-.62 .82Z', T('Rooted', '缠绕')],
        };
        function sign(key) {
            const [col, d] = SIGNS[key], s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
            s.setAttribute('viewBox', '-1.1 -1.1 2.2 2.2');
            s.setAttribute('aria-hidden', 'true');
            p.setAttribute('d', d);
            p.setAttribute('fill', col);
            p.setAttribute('fill-rule', 'evenodd');
            s.append(p);
            return s;
        }
        const HELD = /^(stunned|silenced|blinded)$/, names = {}, whole = (v) => String(Math.max(0, Math.round(v))); // names: the game's own wording, once it has been on screen
        /** The game's own bar for what comes next stands right below the picture; what it stands in has no name of its own there */
        function learn(card, key) { const pic = $('[class*="CombatUnit_model"]', card), bar = pic && pic.nextElementSibling, n = bar && $('[class*="ProgressBar_text"]', bar), t = n && n.textContent.trim(); if (t) names[key] = t; }
        /** What is laid over one card */
        class Panel {
            constructor(card) {
                this.card = card;
                this.name = document.createElement('span');
                this.tier = document.createElement('i');
                this.rage = Sprites.icon('misc', 'enraged');
                this.rage.style.display = 'none';
                this.hp = new Meter('mwan-hp');
                this.mp = new Meter('mwan-mp');
                this.cast = new Meter('mwan-cast');
                this.pic = box('mwan-pic');
                this.chips = box('mwan-chips');
                this.el = box(
                    'mwan-hud', box('mwan-top', box('mwan-id', this.name), this.hp.el, this.mp.el),
                    box('mwan-foot', box('mwan-act', this.pic, this.cast.el), this.chips)
                );
                this.rank = box('mwan-rank', this.rage, this.tier);
                for (const e of [this.el, this.rank]) e.setAttribute('aria-hidden', 'true');
                this.v = this.w = null; this.hold = this.p = 0; this.key = this.act = this.kind = null; this.flash = -1e9; this.marks = []; this.next = 0; card.append(this.el, this.rank); card.dataset.mwan = 'on';
            }
            /** Behind the figures for as long as somebody passes in front of this card, or its own figure reaches over the bars. The row at the foot and the marks in the corners only make way for others: a ring on the ground runs out behind them */
            lower(on, others) { if (on !== this.low) { this.low = on; this.el.firstChild.style.zIndex = on ? 2 : ''; } if (others !== this.shy) { this.shy = others; this.el.lastChild.style.zIndex = this.rank.style.zIndex = others ? 2 : ''; } }
            leave() { if (DRAWN) for (const m of [this.hp, this.mp, this.cast]) m.wipe(); this.el.remove(); this.rank.remove(); delete this.card.dataset.mwan; delete this.card.dataset.mwanGone; delete this.card.dataset.mwanBack; }
            step(u, now, dt) {
                if (this.el.parentNode !== this.card) this.card.append(this.el, this.rank);
                const gone = u.hp <= 0, to = clamp(u.hp / u.maxHp); if (gone !== this.gone) { this.gone = gone; if (gone) this.card.dataset.mwanGone = ''; else delete this.card.dataset.mwanGone; this.next = this.eye = 0; }
                const said = calls.has(u) && calls.get(u).up ? 0 : 1; if (said !== this.shown) { this.shown = said; this.name.style.transition = said ? '' : 'none'; this.name.style.opacity = said; }
                if (this.unit !== u) {
                    this.unit = u;
                    this.v = this.w = to;
                    this.m = clamp(u.mp / u.maxMp);
                    this.act = null;
                    this.flash = -1e9;
                    this.called(u);
                    this.tier.textContent = u.tier > 0 ? 'T' + u.tier : '';
                    this.label = 0;
                }
                if (u.enraged !== this.mad) { this.mad = u.enraged; this.rage.style.display = u.enraged ? '' : 'none'; }
                if (to < this.v - 0.0005) {
                    if (this.w <= this.v + 0.002 || this.up) this.w = this.v;
                    this.up = false;
                    this.v = near(this.v, to, dt, 34);
                    this.hold = now + 320;
                } else if (to > this.v + 0.0005) {
                    this.up = true; this.w = Math.max(to, this.v); this.v = Math.min(to, near(this.v, to, dt, 5) + dt * 0.04);
                } else
                    this.v = to;
                if (!this.up && now > this.hold && this.w > this.v) this.w = Math.max(this.v, this.w - dt * (0.25 + (this.w - this.v) * 3)); if (this.up && this.v >= to - 0.0005) { this.up = false; this.w = this.v; }
                const state = gone ? 'gone' : to < 0.3 ? 'low' : ''; if (state !== this.state) { this.state = state; this.hp.el.dataset.state = state; this.eye = 0; } if (this.up !== this.was) { this.was = this.up; this.hp.up(this.up); }
                this.hp.put(this.v, this.w); this.hp.text(whole(u.hp) + '/' + whole(u.maxHp)); this.m = near(this.m, clamp(u.mp / u.maxMp), dt, 14); this.mp.put(this.m); this.mp.text(whole(u.mp) + '/' + whole(u.maxMp));
                this.casting(u, now, dt, gone);
                if (now > this.next) {
                    this.next = Stage.tiny ? now + 500 : PHONE ? (Math.floor(now / 90) + 1) * 90 : now + 90; /* all cards in the same picture */
                    this.status(u, now, gone);
                    const back = gone && u.isPlayer && !!$(':scope>[class*="CountdownOverlay_"]', this.card);
                    if (back !== this.back) { this.back = back; if (back) this.card.dataset.mwanBack = ''; else delete this.card.dataset.mwanBack; }
                } /* back: the game counts down to their return */
            }
            /** Where the bars are drawn: their places are read now and then, and when something about them has changed */
            draw(now) { if (now > (this.eye || 0)) { this.eye = now + (Stage.tiny ? 1500 : 400); for (const m of [this.hp, this.mp, this.cast]) m.read(this.card); } Bars.draw(this, now); }
            /** The name on the game's own card, which may be redrawn a little after the message has got here */
            called(u) { const n = $('[class*="CombatUnit_name"]', this.card), t = (n && n.textContent.trim()) || u.name; if (t !== this.name.textContent) this.name.textContent = t; }
            /** A long name is set a little smaller and, where that is not enough, runs to the edges of the card: what the game shows in full is never cut here. row: the width of the bars */
            naming(row) {
                const say = this.name.textContent, px = UI.plain(0.875), least = Math.max(0.85, 8 / px),
                    snug = UI.wide(say, px) * least > row - 2 * em;
                if (snug !== this.snug) { this.snug = snug; this.name.parentNode.dataset.snug = snug ? '1' : ''; }
                UI.fit(this.name, say, row + (snug ? 6 : -2) * em, 500, px, least);
            }
            casting(u, now, dt, gone) {
                const busy = !gone && !u.stunned && u.interval > 0 && (u.auto || u.next), key = busy ? u.next || 'auto' : '', held = key === 'auto' && u.actor.rig ? u.actor.rig.icon : '', rests = busy && idles(u);
                if (key !== this.key || held !== this.held) {
                    this.key = key; this.held = held; this.kind = !key ? '' : u.auto || !u.next ? 'auto' : 'ability'; this.cast.el.dataset.kind = this.kind; this.pic.replaceChildren(); this.label = this.eye = 0;
                    if (this.kind === 'ability') this.pic.append(Sprites.icon('abilities', key)); else if (this.kind) this.pic.append(weaponPic(u));
                }
                // a long name on a small card takes the place of its picture
                if (!this.label || now > this.label) {
                    this.label = now + (Stage.tiny ? 1500 : 400);
                    this.eye = 0;
                    this.called(u);
                    if (busy) learn(this.card, key);
                    const say = busy ? names[key] || (key === 'auto' ? T('Auto Attack', '自动攻击') : words(key)) : '';
                    this.cast.text(say);
                    const row = this.el.clientWidth - 10 * em;
                    this.naming(row);
                    const bare = this.kind === 'ability' && UI.tight(say, row - 30.5 * em);
                    if (bare !== this.bare) {
                        this.bare = bare; this.pic.style.display = bare ? 'none' : ''; this.cast.el.dataset.bare = bare ? '1' : '';
                    }
                    UI.fit(this.cast.el, say, row - (bare ? 3 : 30.5) * em);
                }
                // done: the full bar runs out to the right and the next one fills behind it
                if (u.prepAt !== this.act) { if (this.act !== null && !idles(u)) this.flash = now; this.act = u.prepAt; }
                const f = outCubic(clamp((now - this.flash) / 240));
                if (f !== this.lit) { this.lit = f; this.cast.run(f); }
                this.p = rests ? (this.p > 0.004 ? near(this.p, 0, dt, 12) : 0) : busy ? clamp((now - u.prepAt) / u.interval) : 0; this.cast.put(this.p); // with nobody left to hit it runs empty, and waits for the next group
            }
            status(u, now, gone) {
                const list = [];
                if (!gone && cfg.chips) {
                    for (const k in u.status)
                        if (SIGNS[k] && Status.has(u, k)) {
                            const s = u.status[k], all = s.until - s.t0; list.push([k, all > 6e5 ? 1 : clamp((s.until - now) / all), 0]);
                        }
                    for (const id in u.buffs) {
                        const b = u.buffs[id]; if (now > b.until) delete u.buffs[id]; else list.push([id, clamp((b.until - now) / b.ms), 1]);
                    }
                }
                const show = list.slice(0, list.length > 5 ? 4 : 5), more = list.length - show.length, key = show.map((x) => x[0]).join() + more;
                if (key !== this.set) {
                    this.set = key;
                    this.marks = show.map(([k, , own]) => {
                        const bar = document.createElement('u'), e = box('mwan-chip', own ? Sprites.icon('abilities', k) : sign(k), bar);
                        if (!own) e.style.setProperty('--c', SIGNS[k][0]);
                        return { e, bar };
                    });
                    this.chips.replaceChildren(...this.marks.map((m) => m.e), ...(more ? [box('mwan-more', '+' + more)] : []));
                    this.word = null;
                }
                show.forEach(([, v], i) => { const m = this.marks[i], x = PHONE ? Math.ceil(v * 50) / 50 : +v.toFixed(3); if (x !== m.x) { m.x = x; m.bar.style.transform = `scaleX(${x})`; } }); // on the phone a step is about one pixel
                const n = $('[class*="CombatUnit_status"]', this.card), held = show.find((x) => HELD.test(x[0])),
                    only = show.length === 1 && !show[0][2] ? SIGNS[show[0][0]][2] : '',
                    word = u.marked && cfg.chips ? (held ? SIGNS[held[0]][2] : only) : (n && n.textContent.trim()) || only;
                if (word !== this.word) {
                    this.word = word;
                    if (this.tag) this.tag.remove();
                    this.tag = null;
                    if (word && show.length < 3) {
                        this.tag = document.createElement('span');
                        this.tag.textContent = word;
                        this.chips.append(this.tag);
                        UI.fit(this.tag, word, this.el.clientWidth - (12 + 20 * show.length) * em);
                    }
                }
            }
        }
        /** What somebody attacks with when it is no ability: the weapon in hand, or the kind of attack */
        function weaponPic(u) { const id = u.isPlayer && u.actor.rig && u.actor.rig.icon; return id ? Sprites.icon('items', id) : Sprites.icon('skills', u.style === 'magic' ? 'magic' : u.style === 'ranged' ? 'ranged' : 'attack'); }

        // ── whose turn is next ──
        const WINDOW = 4200, NARROW = 560; // ms shown on either side of the middle; no room for it on anything narrower than this
        const panels = new Map(), tokens = new Map(), calls = new Map(); let em = 1, root = null, rail = null, gem = null, plaque = null, nums = [], burst = { t: -1e9, col: '#98a7e9' }, wave = '';
        /** The size of the cards has changed: everything on them is measured afresh */
        function fresh() { for (const p of panels.values()) p.label = p.next = p.eye = 0; }
        function railStep(all, now, dt, W) {
            const on = cfg.rail && W > NARROW && Stage.strip; if (!on) { if (rail) dropRail(); return; }
            // not on the stage itself, which is cut off where a side scrolls
            if (rail && rail.parentNode !== Stage.area) dropRail();
            if (!rail) {
                gem = box('mwan-gem');
                plaque = box('mwan-plaque');
                rail = box('mwan-rail', gem, plaque);
                rail.setAttribute('aria-hidden', 'true');
                Stage.area.append(rail);
                Stage.area.dataset.mwanRail = '';
            }
            const reach = Math.min(W / 2 - 28 * em, 340 * em), near0 = 25 * em; if (rail.R !== reach) { rail.R = reach; rail.style.setProperty('--r', reach + 15 * em + 'px'); }
            for (const [u, t] of tokens) if (!all.includes(u)) { t.el.remove(); tokens.delete(u); }
            const due = [], over = battle.monsters.length && !anyLeft(true) ? 1 : battle.players.length && !anyLeft(false) ? 2 : 0; // decided: nobody's turn any more, the faces stop and go, and the word stands in their place
            for (const u of all) {
                if (!u.card) continue; let t = tokens.get(u);
                if (!t) {
                    t = { x: reach + 40 * em, to: reach, s: 0, left: WINDOW, el: box('mwan-token'), ab: box('mwan-with') };
                    t.el.dataset.side = u.isPlayer ? 'us' : 'them';
                    if (PHONE)
                        t.el.style.willChange = 'transform,opacity'; /* they slide all the time: moved by the graphics chip, not painted anew */
                    if (u.actor.about) t.el.dataset.about = '';
                    t.el.append(box(
                        'mwan-face',
                        u.isPlayer ? Sprites.icon('avatars', u.avatar || 'person_default', '22 2 56 56') : Sprites.icon('monsters', tail(u.hrid))
                    ), t.ab);
                    rail.append(t.el);
                    tokens.set(u, t);
                }
                const gone = u.hp <= 0, busy = !gone && !u.stunned && u.interval > 0; t.gone = gone; due.push([u, t, busy]); if (over || idles(u)) continue;
                t.left = busy ? Math.max(0, u.prepAt + u.interval - now) : WINDOW; t.to = near0 + (reach - near0) * Math.min(1, t.left / WINDOW);
            }
            for (const side of over ? [] : [true, false]) { // due at the same moment: side by side, each face in full, the first in front
                const row = due.filter((d) => d[0].isPlayer === side && !d[1].gone).map((d) => d[1]).sort((a, b) => a.to - b.to), gap = Math.min(32 * em, (reach - near0) / Math.max(1, row.length - 1));
                row.reduce((min, t) => (t.to = Math.max(t.to, min)) + gap, 0); row.reduceRight((max, t) => (t.to = Math.min(t.to, max)) - gap, reach);
            }
            for (const [u, t, busy] of due) {
                if (u.prepAt !== t.turn) { if (t.turn !== undefined && !over && !idles(u) && t.to > t.x + 20 * em) t.leap = now; t.turn = u.prepAt; } const q = t.leap ? (now - t.leap) / 260 : 1, out = q < 0.4; // its turn is over: it goes up in the middle and is back at the end of the row, past nobody's face
                if (!out) { if (t.leap) { t.leap = 0; t.x = t.to; t.born = now; } t.x = t.to > t.x ? near(t.x, t.to, dt, 9) : near(t.x, t.to, dt, 22); } const fresh = t.born ? clamp((now - t.born) / 170) : 1; t.s = near(t.s, t.gone || over ? 0 : 0.86 + 0.18 * (1 - ramp(t.left, 0, 420)), dt, 12);
                t.el.style.opacity = (out ? 1 - q / 0.4 : fresh).toFixed(2);
                t.el.style.transform = `translate(${((u.isPlayer ? -1 : 1) * t.x).toFixed(1)}px,0) scale(${(t.s * (out ? 1 + q : 0.6 + 0.4 * outCubic(fresh))).toFixed(3)})`;
                const deep = String(100 - due.filter((d) => d[1].x < t.x).length);
                if (deep !== t.deep) { t.deep = deep; t.el.style.zIndex = deep; }
                const st = u.stunned ? 'held' : '';
                if (st !== t.st) { t.st = st; t.el.dataset.held = st; }
                const ab = busy && !u.auto && u.next ? u.next : ''; if (ab !== t.id) { t.id = ab; t.ab.replaceChildren(...(ab ? [Sprites.icon('abilities', ab)] : [])); t.ab.style.display = ab ? '' : 'none'; }
            }
            const q = clamp((now - burst.t) / 340), k = 1 + 0.75 * Math.sin(Math.PI * Math.min(1, q * 1.4)) * (1 - q); gem.style.transform = `rotate(45deg) scale(${k.toFixed(3)})`; gem.style.background = q < 1 ? burst.col : '';
            const text = over ? (over === 1 ? T('Victory', '胜利') : T('Defeated', '战败')) : wave; if (text !== plaque.t) { plaque.t = text; plaque.textContent = text; plaque.dataset.loud = over || ''; gem.style.visibility = over ? 'hidden' : ''; }
        }
        function dropRail() { if (rail) rail.remove(); rail = gem = plaque = null; tokens.clear(); if (Stage.area) delete Stage.area.dataset.mwanRail; }

        // ── numbers ──
        const LOOK = { hit: [17, '#ffffff', '#d5dcf7'], hurt: [17, '#ffb3b8', '#ff737d'], crit: [21, '#fff0b8', '#ffb52e'], sore: [21, '#ffd0d3', '#ff4f5c'], tick: [14, '#ffd9a0', '#ff9a3d'], heal: [17, '#c8ffe9', '#5fe0bd'], mana: [14, '#cfe9ff', '#77baec'], miss: [15, '#f1f3fd', '#bbc5f1'] };
        /**
         * Three places under the bars of its owner's own card, wherever that one has gone: the middle, then beside the head, first on the side away from the enemy.
         * Small change keeps to the sides, and a critical blow has the middle to itself: what stood there moves over
         */
        const PLACE = [[0, 0], [1, 9], [-1, 9]];
        function pop(u, kind, n, e) {
            if (!cfg.numbers || !Stage.placed(u)) return;
            const now = performance.now(), own = u.isPlayer && /^(hit|crit)$/.test(kind),
                cols = kind === 'hit' && !own && e !== 'steel' && e !== 'blood' && COLORS[e],
                look = LOOK[own ? (kind === 'crit' ? 'sore' : 'hurt') : kind], live = nums.filter((x) => x.u === u && !x.out),
                small = /^(tick|mana)$/.test(kind);
            if (live.length && Stage.rect(u.card).w < 56 * em) { if (small) return; for (const x of live) x.out = now; live.length = 0; } // a card this narrow has room for one: the older one goes
            let at = (small && Stage.rect(u.card).w >= 56 * em ? [1, 2, 0] : [0, 1, 2]).find((k) => !live.some((x) => x.at === k)); if (at === undefined) { const old = live.reduce((a, b) => (a.t < b.t ? a : b)); old.out = now; at = old.at; } // the oldest makes room
            const mid = at && kind === 'crit' && live.find((x) => !x.at && x.kind !== 'crit' && !x.out); if (mid) { Object.assign(mid, { at, dx: 0, dy: 0, k: 1 }); at = 0; }
            nums.push({
                u, a: u.actor, t: now,
                text: kind === 'miss' ? T('Miss', '未命中')
                    : (kind === 'heal' || kind === 'mana' ? '+' : '') + Math.round(n) + (kind === 'crit' ? '!' : ''),
                size: look[0], hi: cols ? cols[1] : look[1], lo: cols ? cols[2] : look[2], all: kind === 'crit' ? 1150 : 950, at, kind
            });
            const it = nums[nums.length - 1];
            it.w = UI.wide(it.text, it.size, 800);
        }
        /** Does a number stand here? r: how far the thing at x, y reaches */
        const taken = (x, y, r) => nums.some((n) => n.box && Math.abs(n.box[0] - x) < n.box[2] + r && Math.abs(n.box[1] - y) < n.box[3] + r);
        /** The size of their type, in units of u pixels: the same on both sides, and never smaller than the game's own numbers */
        const type = (size, u) => Math.max(size, (13 * em) / u);
        /** One beside the middle never touches what stands there: it is a little smaller where the card is narrow, and a line lower where even that is not enough. half: that of the card */
        function aside(n, low, half, dt, u) {
            const mid = nums.find((x) => x.u === n.u && !x.at), tall = (x) => type(x.size, u), wide = (x) => (x.w * tall(x)) / x.size,
                m = mid ? wide(mid) / 2 : 17;
            let k = Math.min(1, (half - m - 2) / wide(n));
            if (k * tall(n) < type(13, u)) n.drop = Math.max(n.drop || 0, (mid ? tall(mid) : 17) + 1);
            if (n.drop) k = Math.min(1, type(17, u) / tall(n));
            const w = (wide(n) * k) / 2, x = Math.min(m + 5.5 + w, half - w), y = n.drop || low, go = (key, to) => { n[key] = n[key] === undefined ? to : near(n[key], to, dt, 38); }; go('dx', Math.max(n.dx || 0, x)); go('dy', y); go('k', k);
        }
        function numbers(c, now, dt) {
            if (!nums.length) return; nums = nums.filter((n) => now - n.t < n.all && (!n.out || now - n.out < 90) && n.a.seat && n.u.card);
            for (const n of nums) { // they come up from the body and come to rest just below the bars, never on them
                // beside another it comes up without swelling over it
                const age = now - n.t, s = n.a.seat, own = Stage.rect(n.u.card),
                    f = Stage.rect($('[class*="CombatUnit_model"]', n.u.card) || n.u.card), u = Math.min(own.w, f.h * 1.3) / 113,
                    size = type(n.size, u), [side, low] = PLACE[n.at], [z, up, alpha] = UI.pop(age, n.all),
                    k = z > 1 && nums.some((x) => x !== n && x.u === n.u && !x.out) ? 1 + (z - 1) * 0.3 : z;
                if (side) aside(n, low, own.w / 2 / u - 2.5, dt, u);
                const x = s.x + s.w / 2 + (n.u.isPlayer ? -side : side) * (n.dx || 0) * u * (0.6 + 0.4 * up), top = f.y + (2 + size * 0.5 + (n.dy || 0)) * u;
                n.box = [x, top, (n.w * size * u * (n.k || 1)) / n.size / 2, size * u * 0.4];
                figures(c, n.text, x, top + (1 - up) * (n.kind === 'heal' ? 9 : 26) * u, n.size, n.hi, n.lo, {
                    k: (k * u * size * (n.k || 1)) / n.size, alpha: alpha * (n.out ? 1 - (now - n.out) / 90 : 1), edge: n.kind === 'crit' ? 5.4 : 4.2,
                    ink: n.kind !== 'crit' ? '#14151f' : n.u.isPlayer ? '#5a0d18' : '#6b2208'
                });
            }
        }

        // ── what has just been used: its name takes the place of its user's for a moment ──
        const LAST = 980;
        function call(u, id, e, wait) {
            const col = (COLORS[e] || COLORS.steel)[e === 'steel' || !e ? 1 : 2]; burst = { t: performance.now() + wait - 60, col }; if (!cfg.callouts || Stage.tiny || !root || !u.card || !Stage.placed(u) || $('[data-mwan-fit="2"]', Stage.area)) return; const was = calls.get(u); if (was) unsay(was);
            const text = document.createElement('span'), tag = box('mwan-call', box('mwan-pic', Sprites.icon('abilities', id)), text), n = parseInt(col.slice(1), 16), lum = ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; text.textContent = names[id] || words(id);
            tag.style.setProperty('--c', col);
            tag.style.setProperty('--ink', lum > 0.42 ? '#191a24' : '#fff');
            tag.style.visibility = 'hidden';
            const say = text.textContent, edge = u.hud ? 5 * em : 0, room = Stage.rect(u.card).w - edge * 2,
                bare = UI.tight(say, room - 27 * em, 700), slim = bare && UI.tight(say, room - 6 * em, 700);
            if (bare) { tag.firstChild.remove(); tag.dataset.bare = slim ? 'slim' : '1'; }
            UI.fit(text, say, room - (bare ? 6 : 27) * em, slim ? 500 : 700);
            Stage.over.append(tag);
            const line = !u.hud && $('[class*="CombatUnit_name"]', u.card), own = line && Stage.rect(line);
            calls.set(u, {
                el: tag, card: u.card, t: performance.now() + Math.max(0, wait - 170), up: false, edge,
                dy: own ? own.y - Stage.rect(u.card).y + (own.h - 18 * em) / 2 : 3 * em
            });
            if (u.name === me.name && u.isPlayer) FX.later(wait - 170, () => slotOf(id)); // its place in the row of your abilities jumps too
        }
        /** A banner goes, and the name comes back on the card it stood on, whoever that belongs to by now */
        const unsay = (k) => { k.el.remove(); delete k.card.dataset.mwanCall; };
        function slotOf(id) {
            const grid = $('[class*="BattlePanel_combatAbilityGrid"]'), use = grid && $$('use', grid).find((x) => (x.getAttribute('href') || x.getAttribute('xlink:href') || '').endsWith('#' + id)); let slot = use || null; while (slot && slot.parentElement !== grid) slot = slot.parentElement;
            if (slot && slot.animate) slot.animate([{ transform: 'scale(1)', filter: 'brightness(1)' }, { transform: 'scale(1.14)', filter: 'brightness(1.7)', offset: 0.25 }, { transform: 'scale(1)', filter: 'brightness(1)' }], { duration: 320, easing: 'ease-out' });
        }
        function callsStep(now) {
            for (const [u, k] of calls) {
                const age = now - k.t; if (age > LAST || u.card !== k.card || (!k.up && !u.isPlayer && u.hp <= 0)) { unsay(k); calls.delete(u); continue; } if (age < 0) continue; if (!u.hud && !k.up) u.card.dataset.mwanCall = '';
                // it is wiped away the way it came, and only then does the name come back
                const at = Stage.rect(u.card), a = outCubic(clamp(age / 150)), z = ramp(age, LAST - 190, LAST);
                const s = u.side && u.side.isConnected ? Stage.rect(u.side) : null;
                k.up = true;
                k.el.style.visibility = s && (at.y + k.dy < s.y - 3 || at.y + k.dy + 18 * em > s.y + s.h + 3) ? 'hidden' : '';
                k.el.style.width = (at.w - k.edge * 2).toFixed(1) + 'px';
                k.el.style.clipPath = a < 1 || z > 0 ? `inset(0 ${((1 - a) * 100).toFixed(1)}% 0 ${(z * 100).toFixed(1)}% round .1875rem)` : ''; k.el.style.transform = `translate(${(at.x + k.edge).toFixed(1)}px,${(at.y + k.dy).toFixed(1)}px)`;
            }
        }

        /** Something rare has come out of the last fight: it comes up beside the head of the one who found it, on the side away from the enemy, and stays for a moment */
        function find(u, id, wait) {
            FX.later(wait, () => {
                if (!root || !u.card || !Stage.placed(u)) return;
                const r = Stage.rect($('[class*="CombatUnit_model"]', u.card) || u.card), e = box('mwan-chest', Sprites.icon('items', id)),
                    tiny = r.h < 52 * em, size = Math.min(28 * em, r.h * (tiny ? 0.3 : 0.4), r.w * 0.3);
                e.style.width = e.style.height = size + 'px';
                e.style.left = (tiny ? Stage.rect(u.card).x + 1 * em : r.x + 3 * em) + size / 2 + 'px';
                e.style.top = r.y + (tiny ? size / 2 : Math.min(20 * em, r.h * 0.4)) + 'px';
                if (tiny) e.style.padding = 0;
                Stage.over.append(e);
                setTimeout(() => e.remove(), 2200);
                moment('rare', { skill: 'combat', item: id });
            });
        }

        function sync(area, all) {
            root = Stage.root; em = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16; const live = new Set(cfg.hud ? all.map((u) => u.card).filter(Boolean) : []);
            for (const [card, p] of panels) if (!live.has(card) || !card.isConnected) { p.leave(); panels.delete(card); }
            for (const u of all) { u.hud = null; if (!u.card || !cfg.hud) continue; let p = panels.get(u.card); if (!p) panels.set(u.card, (p = new Panel(u.card))); u.hud = p; p.label = p.eye = 0; p.step(u, performance.now(), 0); }
            if (panels.size) area.dataset.mwanHud = ''; else delete area.dataset.mwanHud; if (cfg.numbers) area.dataset.mwanNums = ''; else delete area.dataset.mwanNums; if (!cfg.rail) dropRail(); // the game's own numbers step aside for ours
            wave = battle.no > 0 ? T('Wave ', '第 ') + battle.no + T('', ' 波') : '';
        }
        function leave() { for (const p of panels.values()) p.leave(); panels.clear(); for (const k of calls.values()) unsay(k); calls.clear(); nums = []; dropRail(); if (Stage.area) { delete Stage.area.dataset.mwanNums; delete Stage.area.dataset.mwanHud; } }
        function frame(c, now, dt, all) {
            if (!root) return; const W = Stage.width;
            // a name steps aside in the same moment its banner opens
            callsStep(now);
            for (const u of all)
                if (u.hud) { u.hud.step(u, now, dt); if (DRAWN) u.hud.draw(now); } else if (
                    u.card && u.next && !u.auto && u.hp > 0 && !u.stunned && now > (u.heard || 0)
                ) { u.heard = now + 400; learn(u.card, u.next); }
            if (DRAWN) Bars.settle(); railStep(all, now, dt, W); numbers(c, now, dt);
        }
        return { sync, leave, frame, fresh, pop, taken, call, find, SIGNS, NARROW };
    })();
    // The game's own bars stand still behind ours: unseen, they would keep the phone's screen redrawing. On the desktop it would change how the browser smooths the text on the cards
    const STILL = PHONE ? `
        [data-mwan="on"]>:not(.mwan-hud):not(.mwan-rank) :is([class*="ProgressBar_innerBar__"],[class*="HitpointsBar_currentHp"],[class*="ManapointsBar_currentMp"]){animation:none!important;transition:none!important}
        [data-mwan-nums] [class*="CombatUnit_splatsContainer"]{display:none!important}
    ` : '';
    const HUD_CSS = STILL + `
        [data-mwan="on"]>:not([class*="CombatUnit_model"]):not(.mwan-hud):not(.mwan-rank),[data-mwan-nums] [class*="CombatUnit_splatsContainer"],[data-mwan="on"] [class*="CombatUnit_difficultyTier"],[data-mwan="on"] [class*="CombatUnit_enragedIcon"],[data-mwan-call] [class*="CombatUnit_name"]{opacity:0}
        [data-mwan="on"][class*="CombatUnit_combatUnit"]{opacity:1;transition:opacity .35s ease-out}
        [data-mwan="on"][data-mwan-gone]:not([data-mwan-back]){opacity:.42}
        [data-mwan-back]>.mwan-hud,[data-mwan-back]>.mwan-rank{opacity:.42}
        .mwan-hud,.mwan-rank{transition:opacity .35s ease-out}
        [data-mwan="on"]>[class*="CountdownOverlay_"]{z-index:2;top:3.375rem;height:auto;padding-top:.5rem;background:none;text-align:center;letter-spacing:0;color:var(--color-neutral-100,#e7e7e7);font-size:1.25rem;line-height:1.375rem;font-weight:700;font-variant-numeric:tabular-nums}
        [data-mwan="on"][data-mwan-gone]>[class*="CountdownOverlay_"]:not(.mwan-hud){opacity:1;transition:opacity .3s ease-out .95s}
        [data-mwan="on"]>[class*="CountdownOverlay_"] span{display:block}
        [data-mwan="on"]>[class*="CountdownOverlay_"] br{display:none}
        [data-mwan="on"]>[class*="CountdownOverlay_"] span>span:first-child{font-size:max(.75rem,9px);line-height:.9375rem;font-weight:500;color:var(--color-space-200,#bbc5f1)}
        [data-mwan-hud] [class*="CombatUnit_combatUnit"]:not([data-mwan]){animation:mwan-late .01s .5s both}
        @keyframes mwan-late{from{visibility:hidden}}
        [data-mwan="on"][data-mwan="on"]>[class*="CombatUnit_name"]{height:1.3125rem}
        [data-mwan="on"][data-mwan="on"]>[class*="HitpointsBar_"]{height:1.125rem;min-height:0}
        [data-mwan="on"][data-mwan="on"]>[class*="ManapointsBar_"]{height:.9375rem;min-height:0}
        [data-mwan="on"][data-mwan="on"]>[class*="CombatUnit_model"]+*{height:1.4375rem;min-height:0;overflow:hidden}
        [data-mwan="on"][data-mwan="on"]>[class*="CombatUnit_status"]{height:1.25rem}
        .mwan-top,.mwan-foot{position:relative;z-index:4}
        .mwan-hud{position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:.25rem .3125rem .3125rem;pointer-events:none;color:var(--color-neutral-100,#e7e7e7);font-size:.875rem;line-height:1.125rem;font-weight:500;text-align:left}
        .mwan-hud *,.mwan-call,.mwan-call *,.mwan-rail *{box-sizing:border-box}
        .mwan-hud,.mwan-rank,.mwan-call,.mwan-rail{letter-spacing:0}
        .mwan-id{height:1.125rem;padding:0 .0625rem}.mwan-id[data-snug="1"]{margin:0 -.1875rem;padding:0}
        .mwan-id span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;transition:opacity .14s ease-out}
        .mwan-rank{position:absolute;left:.375rem;right:.375rem;bottom:2.875rem;z-index:4;display:flex;align-items:flex-end;justify-content:space-between;pointer-events:none}
        .mwan-rank svg{flex:none;width:1rem;height:1rem}
        .mwan-rank i{margin-left:auto;font-style:normal;font-size:max(.75rem,9px);line-height:.875rem;font-weight:700;color:var(--color-orange-500,#faa21e);-webkit-text-stroke:.1875rem var(--color-midnight-500,#2c2e45);paint-order:stroke fill}
        .mwan-meter{position:relative;overflow:hidden;border-radius:.1875rem;background:var(--color-midnight-800,#191a24);text-align:center;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;--c:var(--color-burble-350,#a272e4);--ink:#1c0f33}
        .mwan-meter>*,.mwan-meter span{position:absolute;inset:0;overflow:hidden;text-overflow:ellipsis}
        .mwan-fill{background:var(--c);box-shadow:inset 0 -.1875rem 0 rgba(0,0,0,.14);color:var(--ink);clip-path:inset(0 100% 0 0)}
        .mwan-lag{background:#fff;color:#2c2e45;clip-path:inset(0 100% 0 0)}
        .mwan-lag[data-up="1"]{background:var(--color-jade-100,#d5f3ed)}
        .mwan-drawn{visibility:hidden}
        .mwan-hp{height:1.0625rem;font-size:.8125rem;line-height:1.0625rem;--c:var(--color-hitpoints,#2fc4a7);--ink:#06281f}
        .mwan-hp[data-state="low"]{--c:var(--color-scarlet-400,#d95c64);--ink:#2b0508}
        .mwan-mp{height:.875rem;margin-top:.125rem;font-size:max(.71875rem,9px);line-height:.9375rem;--c:var(--color-manapoints,#4aa3e6);--ink:#06203a}
        [data-mwan-gone] :is(.mwan-hp,.mwan-mp){--c:var(--color-neutral-500,#8d8f9c)}
        .mwan-act{display:flex;gap:.25rem;align-items:center;height:1.1875rem}
        .mwan-pic{flex:none;width:1.1875rem;height:1.1875rem;padding:.0625rem;border-radius:.25rem;background:var(--color-midnight-800,#191a24)}
        .mwan-pic svg,.mwan-chip svg,.mwan-face svg,.mwan-with svg{display:block;width:100%;height:100%}
        .mwan-cast{flex:1;min-width:0;height:1.0625rem;font-size:max(.75rem,9px);line-height:1.0625rem;font-weight:500;--hot:#d9c0ff}
        .mwan-cast span{padding:0 .1875rem}.mwan-cast[data-bare="1"] span{padding:0}
        .mwan-cast[data-kind="ability"]{--c:#eda33c;--ink:#2e1902;--hot:#ffdc9e}
        .mwan-cast .mwan-lag{background:var(--hot);color:var(--ink);z-index:2}
        .mwan-chips{display:flex;gap:.1875rem;align-items:center;height:1.0625rem;margin-top:.25rem;font-size:max(.75rem,9px);line-height:1.0625rem;color:var(--color-space-200,#bbc5f1);white-space:nowrap;overflow:hidden}
        .mwan-chips>span{min-width:0;margin-left:.125rem;overflow:hidden;text-overflow:ellipsis}
        .mwan-chip{position:relative;flex:none;width:1.0625rem;height:1.0625rem;padding:.125rem .125rem .25rem;border-radius:.25rem;background:var(--color-midnight-800,#191a24);overflow:hidden;--c:var(--color-orange-500,#faa21e)}
        .mwan-chip u{position:absolute;left:0;right:0;bottom:0;height:.125rem;background:var(--c);transform-origin:0 50%}
        .mwan-more{flex:none;padding:0 .125rem;font-weight:700;font-size:max(.6875rem,9px)}
        .mwan-call{
            position:absolute; left:0; top:0; display:flex; align-items:center; gap:.25rem; height:1.125rem; padding:0 .25rem 0 0;
            border-radius:.1875rem; overflow:hidden; background:var(--c); box-shadow:inset 0 -.1875rem 0 rgba(0,0,0,.14); color:var(--ink);
            font-size:max(.75rem,9px); line-height:1.125rem; font-weight:700; white-space:nowrap
        }
        .mwan-call[data-bare]{padding:0 .1875rem}.mwan-call[data-bare="slim"]{font-weight:500}
        .mwan-call .mwan-pic{width:1.125rem;height:1.125rem;border-radius:.1875rem}
        .mwan-call>span{min-width:0;overflow:hidden;text-overflow:ellipsis}
        [data-mwan-rail]{box-sizing:border-box;padding-top:3rem}
        .mwan-rail{position:absolute;left:0;right:0;top:0;height:3rem;z-index:3;pointer-events:none}
        .mwan-rail::before{content:"";position:absolute;left:calc(50% - var(--r));right:calc(50% - var(--r));top:1.125rem;height:.25rem;border-radius:.125rem;background:var(--color-midnight-500,#2c2e45)}
        .mwan-gem{position:absolute;left:50%;top:1.25rem;width:.75rem;height:.75rem;margin:-.375rem;border-radius:.125rem;background:var(--color-space-300,#98a7e9);box-shadow:0 0 0 .25rem var(--color-midnight-900,#131419)}
        .mwan-token{position:absolute;left:50%;top:1.25rem;width:1.75rem;height:1.75rem;margin:-.875rem;--c:var(--color-space-300,#98a7e9)}
        .mwan-token[data-side="them"]{--c:var(--color-scarlet-400,#d95c64)}
        .mwan-token[data-held="held"]{filter:grayscale(1) brightness(.7)}
        .mwan-face{width:100%;height:100%;padding:.125rem;border-radius:.375rem;background:var(--color-midnight-400,#323450);box-shadow:inset 0 0 0 .125rem var(--c),0 0 0 .125rem var(--color-midnight-900,#131419);overflow:hidden}
        .mwan-token[data-about] .mwan-face svg{transform:scaleX(-1)}
        .mwan-with{position:absolute;right:-.3125rem;bottom:-.6875rem;width:1rem;height:1rem;padding:.0625rem;border-radius:.25rem;background:var(--color-midnight-800,#191a24);box-shadow:0 0 0 .0625rem var(--color-midnight-900,#131419)}
        .mwan-token[data-side="us"] .mwan-with{right:auto;left:-.3125rem}
        .mwan-plaque{position:absolute;left:50%;top:2.1875rem;transform:translateX(-50%);padding:0 .375rem;background:var(--color-midnight-900,#131419);border-radius:.1875rem;font-size:.6875rem;line-height:.8125rem;font-weight:500;color:var(--color-space-300,#98a7e9);white-space:nowrap}
        .mwan-plaque:empty{display:none}
        .mwan-plaque[data-loud]:not([data-loud=""]){top:.5rem;padding:0 .25rem;color:var(--color-orange-300,#fcc778);font-weight:700;font-size:1.25rem;line-height:1.5rem;animation:mwan-say .36s ease-out}
        .mwan-plaque[data-loud="2"]:not([data-loud=""]){color:var(--color-scarlet-300,#e8959b)}
        .mwan-plaque[data-loud]:not([data-loud=""])::before,.mwan-plaque[data-loud]:not([data-loud=""])::after{content:"";display:inline-block;width:.4375rem;height:.4375rem;margin:0 .625rem .1875rem;border-radius:.0625rem;background:currentColor;transform:rotate(45deg)}
        @keyframes mwan-say{0%{opacity:0;transform:translateX(-50%) scale(.5)}55%{opacity:1;transform:translateX(-50%) scale(1.14)}}
        .mwan-chest{
            position:absolute; box-sizing:border-box; translate:-50% -50%; padding:.1875rem; border-radius:.375rem;
            background:var(--color-orange-800,#64410b);
            box-shadow:inset 0 0 0 .125rem var(--color-orange-500,#faa21e),0 0 0 .125rem var(--color-midnight-900,#131419);
            animation:mwan-chest 2.1s ease-out both
        }
        .mwan-chest svg{display:block;width:100%;height:100%}
        @keyframes mwan-chest{0%{opacity:0;transform:translateY(1.5rem) scale(.4)}12%{opacity:1;transform:translateY(-.125rem) scale(1.15)}20%{transform:none}86%{opacity:1;transform:none}100%{opacity:0;transform:translateY(-.375rem)}}
        [data-mwan-fit]>[class*="BattlePanel_combatUnitGrid"]{grid-template-columns:repeat(var(--mwan-n),var(--mwan-w))!important}
        [data-mwan-fit] [class*="CombatUnit_combatUnit"]{width:var(--mwan-w)!important}
        [data-mwan-fit] [class*="CombatUnit_model"]{grid-template-rows:var(--mwan-m)!important}
        [data-mwan-fit] [class*="CombatUnit_unitIconContainer"]:not([class*="CombatUnit_player"]){width:var(--mwan-i)!important;height:var(--mwan-i)!important}
        [data-mwan-fit]:not([data-mwan-fit="0"]) [class*="CombatUnit_status"]{display:none}
        [data-mwan-fit]:not([data-mwan-fit="0"]) :is([class*="ManapointsBar_"],[class*="CombatUnit_model"]+*){overflow:hidden;color:transparent!important}
        [data-mwan-fit="1"] [class*="CombatUnit_name"]{height:1.125rem!important;font-size:max(.75rem,9px)!important;line-height:1.125rem!important}
        [data-mwan-fit="1"] [class*="CombatUnit_combatUnit"]>[class*="HitpointsBar_"]{height:.9375rem!important;min-height:0;font-size:.8125rem;line-height:.9375rem}
        [data-mwan-fit="1"] [class*="CombatUnit_combatUnit"]>[class*="ManapointsBar_"]{height:.375rem!important;min-height:0}
        [data-mwan-fit="1"] [class*="CombatUnit_model"]+*{height:.5625rem!important;min-height:0}
        [data-mwan-fit="2"] [class*="CombatUnit_name"]{display:none}
        [data-mwan-fit="2"] [class*="CombatUnit_combatUnit"]>[class*="HitpointsBar_"]{height:.5rem!important;min-height:0;overflow:hidden;color:transparent!important}
        [data-mwan-fit="2"] [class*="CombatUnit_combatUnit"]>[class*="ManapointsBar_"]{height:.25rem!important;min-height:0}
        [data-mwan-fit="2"] [class*="CombatUnit_model"]+*{height:.375rem!important;min-height:0}
        [data-mwan-fit="1"] .mwan-hud{padding:.125rem .25rem .1875rem}[data-mwan-fit="2"] .mwan-hud{padding:.125rem .1875rem}
        :is([data-mwan-fit="1"],[data-mwan-fit="2"]) :is(.mwan-chips,.mwan-act .mwan-pic,.mwan-act span,.mwan-mp span),[data-mwan-fit="2"] :is(.mwan-id,.mwan-hp span){display:none!important}
        [data-mwan-fit="1"] .mwan-id{height:1.0625rem;font-size:max(.75rem,9px);line-height:1.0625rem}
        [data-mwan-fit="1"] .mwan-hp{height:.875rem;line-height:.875rem}[data-mwan-fit="1"] .mwan-mp{height:.25rem}[data-mwan-fit="1"] .mwan-act,[data-mwan-fit="1"] .mwan-cast{height:.3125rem}
        [data-mwan-fit="2"] .mwan-hp{height:.375rem}[data-mwan-fit="2"] .mwan-mp{height:.1875rem;margin-top:.0625rem}[data-mwan-fit="2"] .mwan-act,[data-mwan-fit="2"] .mwan-cast{height:.25rem}
        [data-mwan-fit="1"] .mwan-rank{bottom:.625rem}[data-mwan-fit="2"] .mwan-rank{left:.1875rem;right:.1875rem;bottom:.4375rem}
        [data-mwan-fit] [data-mwan="on"]>[class*="CountdownOverlay_"]{padding-top:.125rem;font-size:1rem;line-height:1.125rem;white-space:nowrap}
        [data-mwan-fit="1"] [data-mwan="on"]>[class*="CountdownOverlay_"]{top:2.625rem}
        [data-mwan-fit="2"] [data-mwan="on"]>[class*="CountdownOverlay_"]{top:.75rem;font-size:max(.75rem,9px);line-height:1rem}
        [data-mwan-fit="2"] [data-mwan="on"]>[class*="CountdownOverlay_"] span>span:first-child{display:none}
    `;

    // ───────────────────────── settings ─────────────────────────
    const ONOFF = [[true, T('On', '开')], [false, T('Off', '关')]];
    /** Everything that can be changed: [title, [[key, label, what it does, choices, spell it out]]]. It fills a tab of the game's own Settings page */
    const OPTIONS = [
        [T('Characters', '角色'), [
            ['casts', T('Attack moves', '攻击动作'), T('A move of its own for every ability, or one plain swing for all', '每个技能使用独立动作，或统一使用简单动作'), [[true, T('Unique', '独立')], [false, T('Simple', '简单')]]],
            ['grip2h', T('Two-handed grip', '双手握持'), T('Two-handed weapons are held in both hands', '双手武器用双手握持')],
            ['glow', T('Enhancement glow', '强化光效'), T('Weapons and costume shine by the levels of your gear', '武器与时装依装备强化等级发光'), [['full', T('Full', '完整')], ['low', T('Subtle', '柔和')], ['off', T('Off', '关')]]],
            ['idle', T('Idle movement', '待机动作'), T('Breathing, blinking lights and drifting scenery while nothing happens', '空闲时的呼吸、灯光与场景动态')],
        ]],
        [T('Combat', '战斗'), [
            ['dash', T('Run to target', '冲向目标'), T('Fighters close in for a melee blow and leap back', '近战时冲向目标后返回')],
            ['enemies', T('Animate enemies', '敌人动画'), T('Enemies attack, flinch and fall', '敌人会攻击、受击与倒下')],
            ['pause', T('Freeze on hit', '命中定格'), T('A heavy blow holds still for an instant', '重击瞬间短暂停顿'), null, true],
            ['shake', T('Screen shake', '屏幕震动'), T('On critical hits and great spells', '暴击与强力法术时震动')],
        ]],
        [T('Effects', '特效'), [
            ['fx', T('Spell effects', '法术特效'), T('Spells, shots and auras. Off hides trails, flashes and sparks too', '法术、射击与光环。关闭后拖影、闪光与火花也会隐藏'), null, true],
            ['trails', T('Weapon trails', '武器拖影'), T('The arc a swung weapon leaves behind', '挥动武器留下的弧光')],
            ['hits', T('Hit flashes', '命中闪光'), T('The burst where a blow lands', '命中处的爆闪')],
            ['bits', T('Sparks and debris', '火花与碎片'), T('Small pieces that fly off', '飞散的细小碎片')],
            ...(PHONE ? [['fps', T('Frame rate', '帧率'), T('Lower saves battery and heat', '较低更省电、更凉爽'), [[30, '30'], [60, '60'], [0, T('Screen', '屏幕')]]]] : []),
            ['power', T('Effect strength', '特效强度'), T('How large and how many', '特效的大小与数量'), [['low', T('Low', '低')], ['normal', T('Normal', '中')], ['high', T('High', '高')]]],
            ['status', T('Status animations', '状态动画'), T('Burning, frozen, stunned and the like, on the body', '在身上显示燃烧、冰冻、眩晕等状态'), null, true],
        ]],
        [T('Interface', '界面'), [
            ['hud', T('Unit cards', '单位卡片'), T('The new cards, or the ones the game came with', '使用新卡片或游戏原版卡片'), [[true, T('New', '新版')], [false, T('Classic', '原版')]]],
            ['rail', T('Turn order', '行动顺序'), T('Who acts next, along the top of the battle where there is room', '空间足够时在战斗上方显示下一个行动者'), null, true],
            ['numbers', T('Damage numbers', '伤害数字'), T('Numbers that land with the blow', '随打击出现的数字')],
            ['callouts', T('Ability names', '技能名称'), T('The name of an ability as it is used', '使用技能时显示其名称')],
            ['chips', T('Status icons', '状态图标'), T('Small icons with the time left, on the new cards', '新卡片上带剩余时间的小图标')],
        ]],
        [T('Skill pages', '技能页面'), [
            ['work', T('Animated scene', '动画场景'), T('Your character at work above the list of actions', '在动作列表上方显示角色工作')],
            ['scenery', T('Scenery', '场景背景'), T('The place behind your character', '角色身后的场景')],
            ['drops', T('Loot tray', '收获栏'), T('What the action has brought in, item by item', '逐项显示本次动作的收获')],
            ['gains', T('Loot pop-ups', '收获提示'), T('Numbers and rare finds that pop up', '弹出的数量与稀有收获')],
        ]],
    ];
    const roomy = () => { const e = $('[class*="GamePage_mainPanel"]'); return !e || e.clientWidth > HUD.NARROW; };
    /** Rows that have no effect as things are set now, or as wide as the page is */
    const NEEDS = { trails: 'fx', hits: 'fx', bits: 'fx', power: 'fx', chips: 'hud', scenery: 'work', drops: 'work', gains: 'work', rail: roomy };
    /** What such a row is waiting for, where it is not plain to see */
    const WHY = { rail: T('Needs a wider screen', '需要更宽的屏幕'), chips: T('Needs the new cards', '需要使用新卡片') };
    const inert = (key) => { const n = NEEDS[key]; return !cfg.on || (n ? (n.call ? !n() : !cfg[n]) : false); };
    const GEAR_STATUS = {
        hidden: T('Hides their gear: shown with a plain weapon', '已隐藏装备：显示普通武器'),
        unseen: T('Open their profile or loadout once to show their own weapon', '打开一次对方的资料或配装即可显示其武器'),
    };
    const SLOT_NAMES = [['Weapon', '武器', 'two_hand', 'main_hand'], ['Off hand', '副手', 'off_hand'], ['Head', '头部', 'head'], ['Body', '身体', 'body'], ['Legs', '腿部', 'legs'], ['Hands', '手部', 'hands'], ['Feet', '脚部', 'feet'], ['Back', '背部', 'back']];
    /** How far each piece somebody has equipped is enhanced, in a few words */
    function levelLine(gear, lv) {
        const out = [];
        for (const [en, zh, ...slots] of SLOT_NAMES) { const slot = slots.find((x) => gear && gear[x]); if (slot) out.push(T(en, zh) + ' +' + ((lv && lv[slot]) || 0)); }
        return out.join(', ');
    }
    function setOption(key, value) {
        cfg[key] = value;
        saveCfg();
        if (key === 'fx' && !value) FX.wipe();
        Stage.reset();
        Stage.refreshLooks();
    }
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls.trim(); if (text) e.textContent = text; return e; };
    function fillOptions(root) {
        const keep = document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset.mwan : null, cols = el('div', 'mwan-cols');
        const option = ([key, name, about, choices, plain], idle) => {
            const list = choices || ONOFF, row = el('label', 'mwan-opt' + (idle ? ' mwan-idle' : '')), pick = el('select', 'mwan-select'), label = el('span', 'mwan-label', name + T(':', '：'));
            pick.dataset.mwan = key; row.title = about; list.forEach(([value, text], i) => { const o = el('option', '', text); o.value = i; pick.append(o); }); pick.value = String(Math.max(0, list.findIndex(([value]) => value === cfg[key])));
            const why = idle && cfg.on && WHY[key]; if (plain || why) label.append(el('small', '', why || about)); pick.addEventListener('change', () => setOption(key, list[+pick.value][0])); row.append(label, pick); return row;
        };
        const main = el('div', 'mwan-grid mwan-main'); main.append(option(['on', T('Milky Way Animated', '银河动画'), T('Everything on this page, on or off at once', '一键开启或关闭本页全部功能'), null, true], false));
        for (const [title, rows] of OPTIONS) { const grid = el('div', 'mwan-grid'), group = el('section', 'mwan-group'); group.append(el('div', 'mwan-sec', title), grid); cols.append(group); for (const r of rows) grid.append(option(r, inert(r[0]))); }
        const group = el('section', 'mwan-group'), who = (name, text) => { if (text) { const row = el('div', 'mwan-worn'); row.append(el('b', '', name), el('span', '', text)); group.append(row); } };
        group.append(el('div', 'mwan-sec', T('Enhancement levels', '强化等级')));
        if (me.name) who(me.name, levelLine(me.gear, me.gear.lv) || T('Nothing equipped', '未装备'));
        const tools = Object.keys(SKILLS).filter((k) => me.tools[k]).map((k) => (isZH ? TITLES[k][1] : k[0].toUpperCase() + k.slice(1)) + ' +' + me.tools[k].lv);
        if (tools.length) who(T('Tools', '工具'), tools.join(', '));
        for (const u of battle.players) if (u.name !== me.name) who(u.name, u.wears ? levelLine(u.wears, u.levels) : GEAR_STATUS[u.gearStatus] || GEAR_STATUS.unseen);
        if (group.children.length > 1) cols.append(group);
        const reset = el('button', 'mwan-button ' + gameClass('Button_button'), T('Restore defaults', '恢复默认')), foot = el('div', 'mwan-end'); reset.type = 'button'; reset.dataset.mwan = 'reset';
        reset.addEventListener('click', () => { Object.assign(cfg, DEFAULTS); saveCfg(); FX.wipe(); Stage.reset(); Stage.refreshLooks(); }); foot.append(reset, el('span', '', 'Milky Way Animated v' + VERSION + T(' by McPeyen', ' 作者 McPeyen')));
        root.replaceChildren(main, cols, foot);
        if (keep) { const e = $$('[data-mwan]', root).find((x) => x.dataset.mwan === keep); if (e) e.focus({ preventScroll: true }); }
    }

    /**
     * The game's own classes for buttons, so ours look like the rest of it. Their endings change with every release, so they
     * are looked up in the game's style sheet. Where one is missing the plain look in our own styles stands in.
     */
    const gameClass = (() => {
        let known = {}, sheets = 0;
        return (stem) => {
            if (!known[stem] && document.styleSheets.length !== sheets) {
                sheets = document.styleSheets.length;
                for (const sheet of document.styleSheets) {
                    let rules = null;
                    try { rules = sheet.cssRules; } catch (e) { continue; } // from another site: not readable
                    for (const r of rules || []) for (const m of (r.selectorText || '').matchAll(/\.(Button_[A-Za-z]+)(__[\w-]+)/g)) known[m[1]] = known[m[1]] || m[1] + m[2];
                }
            }
            return known[stem] || '';
        };
    })();

    /**
     * A tab of our own at the end of the game's Settings page. The game's tabs are left as they are: while ours is open, a mark on the
     * page keeps their panels out of sight, and a click on any of them takes the mark away again.
     */
    const GameTab = (() => {
        let key = null, panel = null, tabs = null, wanted = false;
        function show(on) {
            wanted = on; if (!tabs || !key) return;
            if (on) { tabs.dataset.mwanTab = 'on'; fillOptions(panel); } else delete tabs.dataset.mwanTab;
            key.classList.toggle('Mui-selected', on); key.setAttribute('aria-selected', String(on)); key.tabIndex = on ? 0 : -1;
        }
        function check() {
            if (key && key.isConnected && panel.isConnected) return;
            if (key) { key.remove(); panel.remove(); if (tabs) delete tabs.dataset.mwanTab; key = panel = tabs = null; wanted = false; }
            const page = $('[class*="SettingsPanel_settingsPanel"]'), root = page && $('[class*="TabsComponent_tabsComponent"]', page), list = root && $('[role="tablist"]', root), own = list && $$('[role="tab"]', list), panels = root && $('[class*="TabsComponent_tabPanelsContainer"]', root);
            if (!panels || !own.length) return;
            tabs = root; key = own[own.length - 1].cloneNode(false); key.removeAttribute('id'); key.removeAttribute('aria-controls'); key.classList.remove('Mui-selected'); key.classList.add('mwan-key'); key.textContent = T('Milky Way Animated', '银河动画');
            panel = el('div', 'mwan-panel'); panel.setAttribute('role', 'tabpanel');
            key.addEventListener('click', () => show(true)); list.addEventListener('click', (e) => { const t = e.target.closest('[role="tab"]'); if (t && t !== key) show(false); }, true);
            list.append(key); panels.append(panel); show(false);
        }
        /** The page is built when it is opened, so look again right after a click */
        const watch = () => document.addEventListener('click', () => { for (const ms of [0, 60, 250]) setTimeout(Stage.sync, ms); }, true);
        return { check, watch, update() { if (wanted && panel.isConnected) fillOptions(panel); } };
    })();

    const SETTINGS_CSS = `
        [data-mwan-tab="on"] [class*="TabsComponent_tabPanelsContainer"]>:not(.mwan-panel){display:none!important}
        [data-mwan-tab="on"] [class*="TabsComponent_tabsContainer"] [role="tab"].Mui-selected:not(.mwan-key){background:var(--color-midnight-500,#2c2e45)!important}
        [data-mwan-tab="on"] [class*="TabsComponent_tabsContainer"] [role="tab"].Mui-selected:not(.mwan-key):hover{background:var(--color-midnight-300,#393a5b)!important}
        .mwan-key{white-space:nowrap}
        .mwan-panel{display:none}[data-mwan-tab="on"] .mwan-panel{display:block}
        .mwan-panel{container-type:inline-size;box-sizing:border-box;padding:.75rem 1rem 1rem;font-size:.875rem;line-height:1.25;color:var(--color-neutral-100,#e7e7e7)}
        .mwan-cols{columns:17.5rem 3;column-gap:1.5rem;max-width:62rem;margin:0 auto}
        .mwan-group{break-inside:avoid;padding-bottom:1.125rem}
        .mwan-sec{margin-bottom:.625rem;padding-bottom:.25rem;border-bottom:1px solid var(--color-divider,#323450);font-size:1rem;font-weight:600;text-align:center}
        .mwan-grid{display:grid;grid-template-columns:1fr auto;gap:.5rem .625rem;align-items:center}
        .mwan-opt{display:contents;cursor:pointer}
        .mwan-label{min-width:0;text-align:right;overflow-wrap:anywhere}
        .mwan-label small{display:block;text-wrap:balance;font-size:max(.75rem,10px);line-height:${isZH ? 1.4 : 1.2};color:var(--color-space-300,#98a7e9)}
        .mwan-main{justify-content:center;grid-template-columns:auto auto;max-width:62rem;margin:0 auto 1rem;padding-bottom:.875rem;border-bottom:1px solid var(--color-divider,#323450)}
        .mwan-main .mwan-label{font-weight:600}.mwan-main small{font-weight:400}
        @container (max-width:36.4rem){.mwan-main{grid-template-columns:1fr auto}}
        .mwan-idle>*{opacity:.45}
        .mwan-select{
            appearance:none; -webkit-appearance:none; width:8.5rem; max-width:100%; height:var(--form-control-height-normal,1.875rem); margin:0;
            padding:.25rem 1.25rem .25rem .375rem; border:0; border-radius:.125rem;
            background:var(--color-space-100,#dde2f8) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M7 10l5 5 5-5z'/%3E%3C/svg%3E") no-repeat right 0 center/1.375rem;
            color:#000; font:inherit; font-weight:500; text-overflow:ellipsis; cursor:pointer
        }
        .mwan-select option{background:#fff;color:#000}
        .mwan-select:focus-visible,.mwan-button:focus-visible{outline:2px solid var(--color-space-300,#98a7e9);outline-offset:1px}
        .mwan-worn{padding-bottom:.5rem;font-size:.8125rem;text-align:center;text-wrap:balance}.mwan-worn b{display:block;font-weight:600;overflow-wrap:anywhere}.mwan-worn span{color:var(--color-space-300,#98a7e9)}
        .mwan-end{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem 1rem;padding-top:.5rem;font-size:.75rem;color:var(--color-space-300,#98a7e9)}
        :where(.mwan-button){min-height:2rem;padding:0 .875rem;border:0;border-radius:.25rem;background:var(--color-space-600,#4357af);color:#fff;font:inherit;font-size:.875rem;font-weight:600;cursor:pointer}
    `;
    // ───────────────────────── reading the game's messages ─────────────────────────
    function applyOwnItems(rows) {
        for (const r of rows || []) {
            const slot = tail(r.itemLocationHrid), id = tail(r.itemHrid), tool = /^(.+)_tool$/.exec(slot);
            if (tool) { const t = me.tools[tool[1]]; if (r.count > 0) me.tools[tool[1]] = { id, lv: r.enhancementLevel || 0 }; else if (t && t.id === id && t.lv === (r.enhancementLevel || 0)) delete me.tools[tool[1]]; }
            if (!SLOTS.includes(slot)) continue;
            const lv = me.gear.lv || (me.gear.lv = {});
            if (r.count > 0) { me.gear[slot] = id; lv[slot] = r.enhancementLevel || 0; }
            else if (me.gear[slot] === id && (r.enhancementLevel || 0) === (lv[slot] || 0)) { delete me.gear[slot]; delete lv[slot]; }
        }
    }
    /** Keep count of the bag. Returns how much this row changed it by, or 0 when that cannot be known */
    function stockChange(r) {
        if (tail(r.itemLocationHrid) !== 'inventory') return 0;
        const key = tail(r.itemHrid) + '::' + (r.enhancementLevel || 0), was = me.stock.get(key), n = r.count || 0;
        me.stock.set(key, n);
        return was === undefined && !me.stocked ? 0 : n - (was || 0);
    }
    function meet(character, items, actions, skills) {
        if (me.id !== null && character && character.id !== me.id) Work.forget();
        me.id = character && character.id; me.name = character && character.name;
        me.avatar = tail(character && character.avatarHrid); me.outfit = tail(character && character.avatarOutfitHrid);
        me.gear = {}; me.tools = {}; me.stock.clear(); me.stocked = false; bag = null;
        applyOwnItems(items);
        (items || []).forEach(stockChange);
        me.stocked = !!(items && items.length);
        Work.setActions(actions, true); if (skills) Work.setSkills(skills);
        setTimeout(GameData.load, 2500);
        Stage.refreshLooks();
    }
    const HANDLERS = {
        init_character_data(m) {
            meet(m.character, m.characterItems, m.characterActions, m.characterSkills);
        },
        items_updated(m) {
            (m.endCharacterItems || []).forEach(stockChange);
            if (!(m.endCharacterItems || []).some((r) => SLOTS.includes(tail(r.itemLocationHrid)) || /_tool$/.test(r.itemLocationHrid || ''))) return;
            // An item leaving a slot can be listed after its replacement: clear first, then fill
            applyOwnItems(m.endCharacterItems.filter((r) => !(r.count > 0)));
            applyOwnItems(m.endCharacterItems.filter((r) => r.count > 0));
            Stage.refreshLooks();
        },
        action_completed: (m) => Work.finished(m),
        actions_updated: (m) => Work.setActions(m.endCharacterActions),
        new_battle: onNewBattle,
        battle_updated: onUpdate,
        profile_shared(m) {
            const p = m.profile || {}, name = p.sharableCharacter && p.sharableCharacter.name;
            rememberGear(name, 'profile', p.hideWearableItems === true || !p.wearableItemMap, wearablesToGear(p.wearableItemMap));
        },
        loadout_shared(m) {
            const l = m.loadout || {}, name = l.sharableCharacter && l.sharableCharacter.name;
            rememberGear(name, 'loadout', l.hasLoadout === false || l.hideWearableItems === true, wearablesToGear(l.wearableItemMap));
        },
    };
    const TYPE = /^\s*\{\s*"type"\s*:\s*"([a-z_]+)"/;
    function receive(text) {
        if (typeof text !== 'string') return;
        const m = TYPE.exec(text.slice(0, 120));
        if (m ? !HANDLERS[m[1]] : !/"type"\s*:\s*"(init_character_data|items_updated|new_battle|battle_updated|profile_shared|loadout_shared|action_completed|actions_updated)"/.test(text)) return;
        const obj = JSON.parse(text);
        if (HANDLERS[obj.type]) HANDLERS[obj.type](obj);
    }

    // Same passive hook the other MWI scripts use: read each message as the game reads it. Our work runs
    // afterwards on its own, so a fault here can never cost the game a message.
    const GAME_SOCKET = /^wss?:\/\/api(-test)?\.milkywayidle(cn)?\.com\/ws/;
    const taken = new WeakSet();
    const desc = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data');
    const readData = desc.get;
    Object.defineProperty(MessageEvent.prototype, 'data', Object.assign({}, desc, {
        get() {
            const value = readData.call(this);
            try {
                const socket = this.currentTarget || this.target;
                if (!taken.has(this) && socket && typeof socket.url === 'string' && GAME_SOCKET.test(socket.url)) {
                    taken.add(this);
                    setTimeout(() => { try { receive(value); } catch (e) { console.error(TAG, e); } }, 0);
                }
            } catch (e) { /* never disturb the game */ }
            return value;
        },
    }));

    /** Loaded after login (Steam client, late injection): read your own gear from the page's state instead */
    function ownGearFromPage() {
        if (me.name) return;
        const el = $('[class*="GamePage_gamePage"]');
        const key = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
        for (let f = key && el[key], n = 0; f && n < 40; f = f.return, n++) {
            const s = f.stateNode && f.stateNode.state;
            if (!s || !s.characterItemMap || !s.character) continue;
            const rows = (v) => (v instanceof Map ? [...v.values()] : Object.values(v || {}));
            meet(s.character, rows(s.characterItemMap), rows(s.characterActions), rows(s.characterSkillMap));
            return;
        }
    }

    // ───────────────────────── start ─────────────────────────
    const CSS_TEXT = `
        .mwan-stage{position:absolute;inset:-32px 0 -32px -32px;pointer-events:none;z-index:3;overflow:visible}
        .mwan-over{z-index:5}
        .mwan-stage > canvas:not(.mwan-bars){position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
        .mwan-bars{position:absolute}
        svg.mwan-hide,img.mwan-hide,.mwan-hide > [class*="FullAvatar_avatar__"],.mwan-hide > [class*="FullAvatar_avatarOutfit"]{visibility:hidden}
    `;
    function start() {
        const style = document.createElement('style');
        style.textContent = CSS_TEXT + HUD_CSS + WORK_CSS + SETTINGS_CSS;
        document.head.appendChild(style);
        GameTab.watch();
        setInterval(() => { if (!document.hidden) { ownGearFromPage(); Stage.sync(); } }, 500);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { FX.wipe(); Stage.soon(); } });
        console.info(TAG, 'v' + VERSION, 'ready');
    }
    if (document.head && document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });

    window.MilkyWayAnimated = {
        version: VERSION, cfg, battle, seen, me, ABILITIES, MOVES, STANCE, WCLASS, FX, receive, resolveLook, buildRig, Motion, Status, GameData, Work,
        setOption,
        fits: (name, rig) => {
            const wc = rig.wc, mv = MOVES[name];
            if ((COMBO[wc] || []).includes(name) || CRIT[wc] === name) return true;
            return suit(name, wc) === name && !(mv.t === 'shoot' && !/bow|sling/.test(wc || ''))
                && !(mv.t === 'melee' && FRONT.test(wc || '') && name !== 'bash');
        },
        dev: { gripOn, WCLASS, weaponClass, Puppet, Beast, Ink, Stage, HUD, Sprites, ABILITIES, INFLICTS, WINGS, unwing }
    };
})();
