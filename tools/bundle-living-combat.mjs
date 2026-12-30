// Copies MWI Living Combat into the app with phone defaults and a frame rate cap.
//   node tools/bundle-living-combat.mjs path/to/mwi-living-combat.user.js
// Every change below must find its place exactly once, so a new version that moved things fails here, not on a phone.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) { console.error('Usage: node tools/bundle-living-combat.mjs <mwi-living-combat.user.js>'); process.exit(1); }
const target = fileURLToPath(new URL('../app/src/main/assets/bundled/living-combat.user.js', import.meta.url));
let code = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');

function change(what, find, replace) {
    const parts = code.split(find);
    if (parts.length !== 2) { console.error(`Cannot apply "${what}": found ${parts.length - 1} places, expected 1`); process.exit(1); }
    code = parts.join(replace);
}

change('phone defaults',
    '    const cfg = Object.assign({}, DEFAULTS, store.get(SETTINGS_KEY, {}));\n',
    `    DEFAULTS.fps = 0; // frames a second, 0 for the screen's own rate
    if (window.__mwiApp) Object.assign(DEFAULTS, { fps: 30, glow: 'low', power: 'low', shake: false });
    const cfg = Object.assign({}, DEFAULTS, store.get(SETTINGS_KEY, {}));\n`);
change('frame rate cap',
    '            if (!ready() || !root) { FX.wipe(); return; }\n            const gap = now - last;',
    `            if (!ready() || !root) { FX.wipe(); return; }
            if (cfg.fps && now - last < 1000 / cfg.fps - 4) { raf = requestAnimationFrame(tick); return; }
            const pace = cfg.fps ? Math.max(0, 1000 / cfg.fps - 16) : 0; // frames left out on purpose are not a slow device
            const gap = now - last;`);
change('narrow scene on phones', // most are 360 to 430 wide, where the wide layout's card covers the character
    'const slim = () => root.clientWidth < 34 * rem();',
    'const slim = () => root.clientWidth < 42 * rem();');
change('slow device check',
    'if (lite ? slow < 19 && ++flips < 3 : slow > 36) lite = !lite;',
    'if (lite ? slow < 19 + pace && ++flips < 3 : slow > 36 + pace) lite = !lite;');
change('frame rate setting',
    "            ['power', T('Effect strength', '特效强度'),",
    `            ['fps', T('Frame rate', '帧率'), T('Lower saves battery and heat', '较低更省电、更凉爽'), [[30, '30'], [60, '60'], [0, T('Screen', '屏幕')]]],
            ['power', T('Effect strength', '特效强度'),`);

// Older builds target two classes the game no longer exports. The attack wrapper follows the model.
code = code.replaceAll('[class*="CombatUnit_attackBar"]', '[class*="CombatUnit_model"]+div')
    .replace('[class*="BattlePanel_combatAbility_"],[class*="BattlePanel_combatAbility"]:not([class*="Grid"])', '[class*="CombatAbility_combatAbility"]');

new Function(code); // syntax check
writeFileSync(target, code);
console.log(`Bundled version ${/@version\s+(\S+)/.exec(code)[1]}, ${Math.round(code.length / 1024)} KB`);
