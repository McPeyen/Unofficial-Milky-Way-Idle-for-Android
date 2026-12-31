// What the bench plays for the trailer. Every scene becomes one folder of pictures. The times are those of the film.
import path from 'node:path';
import { film, LAND, PHONE, stage } from './camera.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fought = async (g) => { await g.until(`!!window.MilkyWayAnimated&&!!document.querySelector('.mwan-stage')&&MilkyWayAnimated.battle.players.concat(MilkyWayAnimated.battle.monsters).every(u=>u.actor.live)`, 30000); await sleep(1200); };
const worked = async (g) => { await g.until(`!!document.querySelector('.mwan-scene')&&!!window.MilkyWayAnimated&&MilkyWayAnimated.Work.units.length>0&&MilkyWayAnimated.Work.units.every(u=>u.actor.live)`, 30000); await sleep(1200); };
/** Pages that were open once come without a wait, as on a phone that has been played on for a while */
const visit = async (g, ...pages) => { for (const p of pages) { await g.goto(p); await sleep(500); } };
const once = async (options, run) => { const g = await stage(options); try { await run(g); } finally { await g.close(); } };

/** Opens one of the tabs above a list */
const tab = (g, name) => g.ev(`[...document.querySelectorAll('[role=tab]')].find((b)=>b.textContent.trim()==='${name}'&&b.offsetParent).click()`);
const turn = async (g, [width, height]) => { await g.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true, screenWidth: width, screenHeight: height, screenOrientation: width > height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } }); Object.assign(g, { width, height }); };
/** A skill at work, with its page open */
const work = (action, options, run) => once({ action, ...options }, async (g) => { await g.goto(action.split('/')[0]); if (options.tab) await tab(g, options.tab); await worked(g); await run(g); });
const LEVEL = (skill, item, n) => `const s=__bench.me.characterSkills.find(s=>s.skillHrid==='/skills/${skill}');s.level=100;__bench.finish('${item}',${n})`;
/** Each theme on another page */
const THEMES = [['game', 'enhancing/enhance'], ['amoled', 'milking/holy_cow'], ['nebula', 'alchemy/transmute'], ['ember', 'cheesesmithing/holy_sword', 'Main Hand'], ['jade', 'cooking/marsberry_donut']];

/** The film begins with everything at once: who has which spell ready, and then blow after blow */
const OPENING = [
    { at: -2600, run: `const f=__bench.fight;clearInterval(f.on);f.on=0;for(const u of f.sides.m)u.currentHitpoints=Math.max(u.currentHitpoints,Math.round(u.maxHitpoints*.55))` },
    { at: -1500, run: `const f=__bench.fight,pMap={};[['0','cleave'],['1','shield_bash'],['2','rain_of_arrows'],['3','toxic_pollen'],['4','firestorm']].forEach(([i,a])=>{const u=f.sides.p[i];u.preparingAbilityHrid='/abilities/'+a;u.isPreparingAutoAttack=false;pMap[i]=f.wire(u)});__bench.say({type:'battle_updated',battleId:f.id,pMap,mMap:{}})` },
    ...[[-650, 'p4', 'm1', 412, true], [-420, 'p2', 'm3', 268, false], [-200, 'p0', 'm0', 356, true], [60, 'p3', 'm2', 187, false], [330, 'p1', 'm3', 243, true], [620, 'm2', 'p1', 64, false], [900, 'p4', 'm0', 221, false]].map(([at, from, to, n, crit]) => ({ at, run: `__bench.fight.hit('${from}','${to}',${n},${crit})` })),
    { at: 1150, run: `const f=__bench.fight;f.on=setInterval(()=>f.tick(),50)` },
];

export const SCENES = {
    /** The fight on its side and then upright, in one go */
    fight: (dir) => once({ zone: 'dragon_planet', hp: 0.7, seed: 21 }, async (g) => {
        await g.goto('combat'); await fought(g); await g.turn(LAND); await sleep(1500);
        await film(g, path.join(dir, 'land'), { ms: 2700, lead: 2600, cues: OPENING });
        await turn(g, PHONE);
        await film(g, path.join(dir, 'fight'), { ms: 2400, lead: 250 });
    }),
    header: (dir) => work('tailoring/silk_robe_top', { seed: 4, tab: 'Body' }, (g) => film(g, path.join(dir, 'header'), { ms: 2500, fingers: [{ at: 380, from: [215, 24], to: [222, 236], ms: 480, rest: 60 }] })),
    chat: (dir) => work('foraging/farmland', { seed: 5 }, (g) => film(g, path.join(dir, 'chat'), { ms: 2600, fingers: [{ at: 380, tap: '#mwa-bar button:nth-last-child(2)' }],
        cues: [{ at: 1400, run: `__bench.chat('general','Marigold, we saved you a spot',${JSON.stringify({ cId: 2004, sName: 'Ember', color: '/name_colors/burble' })})` }] })),
    pages: (dir) => once({ action: 'crafting/arcane_fire_staff', zone: 'twilight_zone', seed: 6 }, async (g) => {
        await visit(g, 'inventory', 'combat'); await fought(g); await visit(g, 'crafting'); await tab(g, 'Staff'); await worked(g);
        await film(g, path.join(dir, 'pages'), { ms: 3000, fingers: [{ at: 300, from: [330, 470], to: [92, 462], ms: 260 }, { at: 1050, from: [330, 470], to: [92, 462], ms: 260 }, { at: 1780, tap: '[class*="Item_clickable__"]:has(use[href$="#large_treasure_chest"])' }] });
    }),
    level: (dir) => work('woodcutting/arcane_tree', { levels: { woodcutting: 99 }, seed: 8 }, (g) => film(g, path.join(dir, 'level'), { ms: 2600, cues: [{ at: 250, run: LEVEL('woodcutting', 'arcane_log', 4) }] })),
    ...Object.fromEntries(THEMES.map(([theme, action, name], i) => ['theme' + (i + 1), (dir) => work(action, { config: { theme }, seed: 9 + i, tab: name }, (g) => film(g, path.join(dir, 'theme' + (i + 1)), { ms: 1200, lead: 500 }))])),
    classic: (dir) => work('brewing/wisdom_tea', { config: { mobileView: false }, seed: 10, storage: { isChatCollapsed: 'collapsed' } }, (g) => film(g, path.join(dir, 'classic'), { ms: 2400 })),
    mobile: (dir) => work('brewing/wisdom_tea', { seed: 10 }, (g) => film(g, path.join(dir, 'mobile'), { ms: 2400 })),
};
