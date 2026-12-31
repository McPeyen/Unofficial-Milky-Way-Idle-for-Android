// Films the bench: opens a page of the game with the app's modules and Milky Way Animated in it, then takes it one
// sixtieth of a second further for every picture, with a finger that really touches the page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../bench/bench.mjs';
import { battle, character, client } from './world.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLOCK = fs.readFileSync(path.join(HERE, 'clock.js'), 'utf8');
export const FPS = 60, STEP = 1000 / FPS;
export const PHONE = [393, 778], LAND = [852, 393];

/** Ten past ten, as on every phone in an advertisement and on those drawn here */
const TEN = new Date().setHours(10, 10, 0, 0);

/** What the server plays differently from the bench: our cast, and fights that begin when we want */
export const director = ({ zone = 'dragon_planet', hp, now } = {}) => `(()=>{if(window.top!==window||!window.__bench)return;
const push=WebSocket.prototype.push,GAME=${JSON.stringify(JSON.stringify(client()))};WebSocket.prototype.push=function(t){return push.call(this,/^.{0,20}init_client_data/.test(t)?GAME:t)};
const f=__bench.fight,B=${JSON.stringify(battle({ zone, hp, now }))};
f.start=function({live=true,keep=false}={}){clearTimeout(this.pause);this.stop();const first=__bench.me.characterActions[0];
if(!keep&&!/combat/.test(first.actionHrid))__bench.setActions([{...first,id:900,actionHrid:'/actions/combat/${zone}',hasMaxCount:false,maxCount:0,currentCount:3,primaryItemHash:''},...__bench.me.characterActions.slice(1)]);
const m=structuredClone(B);m.battleId=++this.id;m.combatStartTime=new Date().toISOString();this.sides={p:m.players,m:m.monsters};let n=0;
for(const u of[...m.players,...m.monsters]){u.step=0;u.at=0;this.next(u);u.at=Date.now()+500+(n++*517)%2300}
__bench.say(m);if(live)this.on=setInterval(()=>this.tick(),50)};})()`;

/** An animation setting the player finds under Settings, Milky Way Animated: here the smooth and lively one */
const ANIMATED = { fps: 0, power: 'normal', scenery: 'full' };

export async function stage({ view = PHONE, page = '', config = {}, scripts = ['milky-way-animated'], action, levels, zone, hp, dpr = 3, storage = {}, seed = 7, before = '' } = {}) {
    const g = await open({ view, page, config, scripts, dpr, patch: character({ action, levels, now: TEN }), first: `window.__start=${TEN};
${CLOCK}\nV.seed(${seed});\n${director({ zone, hp, now: TEN })}\n${before}`, storage: { milky_way_animated_settings: JSON.stringify(ANIMATED), ...storage } });
    await g.ev(`document.head.append(Object.assign(document.createElement('style'),{textContent:'*{caret-color:transparent!important}::-webkit-scrollbar{display:none!important}'}))`);
    return g;
}

const ease = { line: (t) => t, soft: (t) => t * t * (3 - 2 * t), out: (t) => 1 - (1 - t) ** 3 };
const touch = (g, type, at) => g.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });

/**
 * Films ms milliseconds into dir. cues: { at, run: async (g) => … or a string for the page } in the time of the film.
 * fingers: { at, tap: point } or { at, from, to, ms, ease, hold }, points as [x, y] or selectors.
 * Cues before 0 fall into the lead, which is played but not filmed.
 * shot.json gets the finger of every picture, for the dot that stage.html draws.
 */
export async function film(g, dir, { ms, cues = [], fingers = [], lead = 0 }) {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    await g.ev('V.halt()');
    const todo = [...cues].sort((a, b) => a.at - b.at), due = async (now) => { while (todo.length && todo[0].at <= now) { const { run } = todo.shift(); if (typeof run === 'string') await g.ev(`{${run}};0`); else await run(g); } };
    for (let t = -lead; t < 0; t += STEP) { await due(t); await g.ev(`V.step(${STEP});V.drawn(1)`); }
    const hands = fingers.map((f) => ({ ...f, state: 0 })), dots = [], count = Math.round((ms / 1000) * FPS);
    for (let i = 0; i < count; i++) {
        const now = i * STEP;
        await due(now);
        let dot = null;
        for (const h of hands) {
            const t = now - h.at, long = h.tap ? 90 : (h.hold || 0) + h.ms + (h.rest || 0);
            if (t < -220 || t > long + 240) continue;
            if (!h.a) { h.a = await g.point(h.tap || h.from); h.b = h.to ? await g.point(h.to) : h.a; }
            const part = h.tap ? 0 : ease[h.ease || 'soft'](Math.max(0, Math.min(1, (t - (h.hold || 0)) / h.ms))), at = { x: h.a.x + (h.b.x - h.a.x) * part, y: h.a.y + (h.b.y - h.a.y) * part };
            if (t >= 0 && h.state === 0) {
                h.state = 1; await touch(g, 'touchStart', at);
                // The browser tells a tap from a long press by a clock of its own, so a tap is over at once and only its dot stays
                if (h.tap) { await touch(g, 'touchEnd'); h.state = 2; }
            } else if (h.state === 1 && t < long) await touch(g, 'touchMove', at);
            else if (h.state === 1) { h.state = 2; await touch(g, 'touchEnd'); }
            dot = { x: at.x, y: at.y, down: Math.max(0, Math.min(1, t < 0 ? (t + 220) / 220 : t > long ? 1 - (t - long) / 240 : 1)), press: t >= 0 && t <= long };
        }
        dots.push(dot);
        await g.ev(`V.step(${STEP});V.drawn(1)`);
        const { data } = await g.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true });
        fs.writeFileSync(path.join(dir, String(i).padStart(4, '0') + '.jpg'), Buffer.from(data, 'base64'));
    }
    fs.writeFileSync(path.join(dir, 'shot.json'), JSON.stringify({ w: g.width, h: g.height, count, dots }));
    const bad = [...g.ours.map((e) => e.text), ...g.errors.map((e) => e.text)];
    if (bad.length) console.log(path.basename(dir), 'errors:', [...new Set(bad)].slice(0, 4).join('\n').slice(0, 800));
}
