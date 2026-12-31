// What the bench plays for the trailer. Every scene becomes one folder of pictures. The times are those of the film.
import path from 'node:path';
import { film, LAND, PHONE, stage } from './camera.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fought = async (g) => { await g.until(`!!window.MilkyWayAnimated&&!!document.querySelector('.mwan-stage')&&MilkyWayAnimated.battle.players.concat(MilkyWayAnimated.battle.monsters).every(u=>u.actor.live)`, 30000); await sleep(1200); };
const worked = async (g) => { await g.until(`!!document.querySelector('.mwan-scene')&&!!window.MilkyWayAnimated&&MilkyWayAnimated.Work.units.length>0&&MilkyWayAnimated.Work.units.every(u=>u.actor.live)`, 30000); await sleep(1200); };
/** Pages that were open once come without a wait, as on a phone that has been played on for a while */
const visit = async (g, ...pages) => { for (const p of pages) { await g.goto(p); await sleep(500); } };
const once = async (options, run) => { const g = await stage(options); try { await run(g); } finally { await g.close(); } };

export const SCENES = {
    /** The fight, upright and then on its side in one go */
    fight: (dir) => once({ hp: 0.62, seed: 21 }, async (g) => {
        await g.goto('combat'); await fought(g);
        await film(g, path.join(dir, 'fight'), { ms: 3400 });
        const [width, height] = LAND;
        await g.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true, screenWidth: width, screenHeight: height, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
        Object.assign(g, { width, height });
        await film(g, path.join(dir, 'land'), { ms: 3200, lead: 250 });
    }),
    header: (dir) => once({ action: 'milking', seed: 4 }, async (g) => {
        await worked(g);
        await film(g, path.join(dir, 'header'), { ms: 2600, fingers: [{ at: 380, from: [215, 24], to: [222, 236], ms: 520, rest: 60 }] });
    }),
    chat: (dir) => once({ action: 'milking', seed: 5 }, async (g) => {
        await worked(g);
        await film(g, path.join(dir, 'chat'), { ms: 2800, fingers: [{ at: 350, tap: '#mwa-bar button:nth-last-child(2)' }],
            cues: [{ at: 1250, run: `__bench.chat('general','Marigold, we saved you a spot',${JSON.stringify({ cId: 2004, sName: 'Ember', color: '/name_colors/burble' })})` }] });
    }),
    pages: (dir) => once({ action: 'milking', seed: 6 }, async (g) => {
        await visit(g, 'inventory', 'combat'); await fought(g); await visit(g, 'milking'); await worked(g);
        await film(g, path.join(dir, 'pages'), { ms: 3400, fingers: [{ at: 300, from: [318, 470], to: [92, 462], ms: 300 }, { at: 1150, from: [318, 470], to: [92, 462], ms: 300 }, { at: 2050, tap: '[class*="Item_clickable__"]:has(use[href$="#large_treasure_chest"])' }] });
    }),
    level: (dir) => once({ action: 'milking', levels: { milking: 99 }, seed: 8 }, async (g) => {
        await worked(g);
        await film(g, path.join(dir, 'level'), { ms: 2800, cues: [{ at: 300, run: `const s=__bench.me.characterSkills.find(s=>s.skillHrid==='/skills/milking');s.level=100;__bench.finish('holy_milk',4)` }] });
    }),
    themes: (dir) => once({ action: 'milking', seed: 9 }, async (g) => {
        await worked(g);
        await film(g, path.join(dir, 'themes'), { ms: 2600, cues: ['amoled', 'nebula', 'ember', 'jade'].map((theme, i) => ({ at: 440 * (i + 1), run: `__mwiApp.configure({theme:'${theme}'})` })) });
    }),
    classic: (dir) => once({ config: { mobileView: false }, action: 'milking', seed: 10, storage: { isChatCollapsed: 'collapsed' } }, async (g) => { await worked(g); await film(g, path.join(dir, 'classic'), { ms: 2400 }); }),
    mobile: (dir) => once({ action: 'milking', seed: 10 }, async (g) => { await worked(g); await film(g, path.join(dir, 'mobile'), { ms: 2400 }); }),
};
