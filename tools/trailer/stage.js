// The cut. Draws one picture of the trailer at a time: await draw(seconds). The phone's screen always shows filmed
// pictures from out/shots; only the phone's body, the finger, the sky and the words are drawn here.
// Everything is laid out for 1920 x 1080 and drawn at twice that, so that compose.mjs can bring it down sharply.

const canvas = document.querySelector('canvas'), c = canvas.getContext('2d', { alpha: false });
const W = 1920, H = 1080, FPS = 60, FONT = 'Fredoka';
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const span = (t, from, to) => clamp((t - from) / (to - from));
const soft = (t) => t * t * t * (t * (t * 6 - 15) + 10), out = (t) => 1 - (1 - t) ** 4;

// ── the cut: what is seen when ──
// pose: where the phone is, as the point of its screen (in the page's pixels, from the middle) that lies at x, y, and its size
const WHOLE = { x: 1350, y: 540, fx: 0, fy: 0, s: 1.17 };
const SHOTS = [
    { name: 'fight', from: 0, to: 5.3 }, // with the turn, see fight() below
    { name: 'header', from: 5.3, to: 7.6, words: ['Pull down', 'for the details'], pose: { x: 1370, y: 540, fx: 0, fy: -210, s: 2.05 } },
    { name: 'chat', from: 7.6, to: 10.0, words: ['Chat', 'slides up'], pose: { x: 1370, y: 540, fx: 0, fy: 78, s: 1.4 } },
    { name: 'pages', from: 10.0, to: 13.1, words: ['Swipe between', 'your pages'], pose: WHOLE },
    { name: 'level', from: 13.1, to: 15.4, words: ['Celebrate', 'your level ups'], pose: { x: 1375, y: 540, fx: 0, fy: -105, s: 1.62 } },
    { name: 'themes', from: 15.4, to: 17.7, words: ['Five themes'], pose: WHOLE },
    { name: 'mobile', from: 17.7, to: 19.8, words: ['Classic View', 'or Mobile View'], pose: { ...WHOLE, x: 1648, s: 1.075 }, also: { name: 'classic', pose: { ...WHOLE, x: 1168, s: 1.075 } } },
    { name: 'home', from: 19.8, to: 22.1, words: ['Your characters', 'on the home screen'], pose: { x: 1430, y: 540, fx: 0, fy: 22, s: 1.3 } },
    { name: 'float', from: 22.1, to: 24.7, words: ['Keep watching', 'in other apps'], pose: { x: 1350, y: 540, fx: 0, fy: 85, s: 1.42 } },
    { name: 'scripts', from: 24.7, to: 26.3, words: ['Add your', 'own scripts'], pose: { x: 1385, y: 540, fx: 0, fy: 60, s: 1.4 }, at: 0.25 },
    { name: 'end', from: 26.3, to: 29.4 },
];
// What could not be filmed is left out, and the rest moves up
for (let i = SHOTS.length - 1; i >= 0; i--) if (SHOTS[i].name !== 'end' && !SHOOT[SHOTS[i].name]) { const [{ from, to }] = SHOTS.splice(i, 1); for (const s of SHOTS.slice(i)) { s.from -= to - from; s.to -= to - from; } }
const LENGTH = SHOTS.at(-1).to;
const GLIDE = 0.5; // seconds in which the phone finds its new place after a cut
/** Behind the phone the sky takes on a little of the theme that is chosen */
const TINTS = [[0, [67, 87, 175]], [0.44, [70, 74, 92]], [0.88, [122, 62, 190]], [1.32, [178, 84, 44]], [1.76, [36, 150, 122]], [2.3, [36, 150, 122]]];

// ── filmed pictures ──
const about = {}, held = new Map();
async function load() {
    await document.fonts.load('500 14px Roboto').catch(() => 0);
    await Promise.all(['400', '500', '600'].map((w) => document.fonts.load(`${w} 90px ${FONT}`)));
    for (const s of ['fight', 'land', ...SHOTS.flatMap((x) => [x.name, x.also && x.also.name])]) if (s && s !== 'end' && SHOOT[s]) about[s] = SHOOT[s];
    about.icon = await picture('../../app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png');
}
function picture(src) {
    if (!held.has(src)) { const i = new Image(); i.src = src; held.set(src, i.decode().then(() => i, () => { throw new Error('No picture ' + src); })); if (held.size > 24) held.delete(held.keys().next().value); }
    return held.get(src);
}
const frameOf = (name, t) => clamp(Math.round(t * FPS), 0, about[name].count - 1);
const shotAt = (name, t) => picture(`out/shots/${name}/${String(frameOf(name, t)).padStart(4, '0')}.jpg`);

// ── the sky: the app's own loading screen (ShellStarfield.kt) ──
let seed = 7;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const STARS = Array.from({ length: 170 }, () => ({ x: rnd() * 2 - 1, y: rnd() * 2 - 1, d: rnd(), p: rnd() * 6.28, col: ['#ffffff', '#dde2f8', '#98a7e9', '#c7b5e3'][(rnd() * 4) | 0] }));
/** How far the stars have come: a slow drift, and a rush into the end card */
const travelled = (t) => { const rush = t - SHOTS.at(-1).from + 0.35; return t * 0.03 + (rush > 0 ? 0.55 * (1 - Math.exp(-rush * 2.6)) : 0); };
const hurry = (t) => { const rush = t - SHOTS.at(-1).from + 0.35; return rush > 0 ? Math.exp(-rush * 2.6) * Math.min(1, rush * 5) : 0; };
function sky(t, tint, cx) {
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0d1226'); g.addColorStop(1, '#1f2250'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    for (const [x, y, r, col, a] of [[cx, 500, 900, tint, 0.42], [260, 1060, 820, [92, 58, 160], 0.3]]) { const q = c.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(${col.map(Math.round)},${a})`); q.addColorStop(1, `rgba(${col.map(Math.round)},0)`); c.fillStyle = q; c.fillRect(0, 0, W, H); }
    const far = travelled(t), fast = hurry(t), mx = W / 2, my = H * 0.46, reach = Math.hypot(mx, H - my); c.lineCap = 'round';
    for (const s of STARS) {
        const d = 0.02 + ((((s.d - far) % 0.98) + 0.98) % 0.98), k = 0.35 / d, x = mx + s.x * reach * k, y = my + s.y * reach * k;
        if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
        const near = 1 - d, tail = 1 - Math.min(0.35, 0.004 + fast * 0.22); // the fade at the far end hides where a star begins again
        c.globalAlpha = Math.min(1, near * 1.5 + 0.08) * (0.72 + 0.28 * Math.sin(t * 1.7 + s.p)) * Math.min(1, near * 12) * 0.85; c.strokeStyle = s.col; c.lineWidth = 1.2 + near * 2.4;
        c.beginPath(); c.moveTo(mx + (x - mx) * tail, my + (y - my) * tail); c.lineTo(x, y); c.stroke();
    }
    c.globalAlpha = 1;
}

// ── the phone ──
const TOP = 45, END = 28, BEZEL = 9, ROUND = 40; // Android's own strips above and below the page, in the page's pixels
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); probe.canvas.width = probe.canvas.height = 1;
const colorAt = (img, x, y) => { probe.drawImage(img, x, y, 1, 1, 0, 0, 1, 1); return `rgb(${probe.getImageData(0, 0, 1, 1).data.slice(0, 3)})`; };
function body(w, h, k = 1) {
    c.save(); c.shadowColor = 'rgba(4,6,18,.6)'; c.shadowBlur = 90 * k * 2; c.shadowOffsetY = 34 * k * 2; c.fillStyle = '#05060c'; c.beginPath(); c.roundRect(-w / 2 - BEZEL, -h / 2 - BEZEL, w + 2 * BEZEL, h + 2 * BEZEL, ROUND + BEZEL); c.fill(); c.restore();
    const g = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); g.addColorStop(0, '#5d678f'); g.addColorStop(0.35, '#2a3050'); g.addColorStop(0.7, '#3a4268'); g.addColorStop(1, '#6d78a6');
    c.strokeStyle = g; c.lineWidth = 2.2; c.beginPath(); c.roundRect(-w / 2 - BEZEL, -h / 2 - BEZEL, w + 2 * BEZEL, h + 2 * BEZEL, ROUND + BEZEL); c.stroke();
}
/** Upright, with its middle at 0, 0. A page of the bench has no strips, footage of the emulator (whole) brings them. */
function screen(img, whole) {
    const w = 393, h = 851;
    c.save(); c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, ROUND); c.clip();
    if (whole) c.drawImage(img, -w / 2, -h / 2, w, h);
    else {
        c.fillStyle = colorAt(img, 4, 3); c.fillRect(-w / 2, -h / 2, w, TOP + 1);
        c.fillStyle = colorAt(img, 4, img.height - 3); c.fillRect(-w / 2, h / 2 - END - 1, w, END + 1);
        c.drawImage(img, -w / 2, -h / 2 + TOP, w, h - TOP - END);
        c.fillStyle = 'rgba(255,255,255,.92)'; c.font = '500 14px Roboto'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText('10:10', -w / 2 + 58, -h / 2 + 31);
        c.beginPath(); c.roundRect(w / 2 - 36, -h / 2 + 25.4, 7.4, 11.6, 1.6); c.roundRect(w / 2 - 34, -h / 2 + 24, 3.4, 2, 0.6); c.fill();
        c.beginPath(); c.roundRect(-54, h / 2 - 13.5, 108, 4, 2); c.fill();
    }
    c.fillStyle = '#05060c'; c.beginPath(); c.arc(-w / 2 + 32, -h / 2 + 30, 9, 0, 7); c.fill(); // the camera
    c.restore();
}
function finger(dot, x, y, s) {
    if (!dot || !dot.down) return;
    const a = dot.down, r = (dot.press ? 17 : 17 + (1 - a) * 12) * Math.max(1, 1.45 / s) ;
    c.save(); c.globalAlpha = a; c.fillStyle = 'rgba(255,255,255,.34)'; c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 2.2; c.shadowColor = 'rgba(10,12,40,.7)'; c.shadowBlur = 16 * s;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke(); c.restore();
}
async function phone(name, t, pose, more = {}) {
    const img = await shotAt(name, t), a = about[name], dot = a.dots[frameOf(name, t)], k = a.whole ? 393 / a.w : 1;
    c.save(); c.translate(pose.x, pose.y); c.rotate(pose.turn || 0); c.scale(pose.s, pose.s); c.translate(-pose.fx, -pose.fy); c.globalAlpha = more.alpha ?? 1;
    body(393, 851, pose.s); screen(img, a.whole);
    if (dot) finger(dot, dot.x * k - 393 / 2, dot.y * k - 851 / 2 + (a.whole ? 0 : TOP), pose.s);
    c.restore();
}
const between = (a, b, k) => Object.fromEntries(['x', 'y', 'fx', 'fy', 's', 'turn'].map((n) => [n, n === 's' ? a.s * (b.s / a.s) ** k : mix(a[n] || 0, b[n] || 0, k)]));

// ── words: always at the same place ──
function caption(words, t, from, to) {
    if (!words) return;
    const size = 104, line = 118, top = 540 - ((words.length - 1) * line) / 2;
    c.font = `600 ${size}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
    words.forEach((text, i) => {
        const come = out(span(t, from + i * 0.07, from + 0.42 + i * 0.07)), go = span(t, to - 0.16, to);
        c.save(); c.globalAlpha = come * (1 - go); c.shadowColor = 'rgba(8,10,30,.55)'; c.shadowBlur = 40;
        c.fillStyle = i ? '#c3b4ff' : '#ffffff'; c.fillText(text, 130 + (1 - come) * -46, top + i * line); c.restore();
    });
}

// ── the first shot: a fight, the phone turns, and the fight fills the picture ──
const TURN = [2.5, 3.25], FILL = [3.15, 3.95];
async function fight(t) {
    const k = soft(span(t, ...TURN)), full = soft(span(t, ...FILL)), rise = out(span(t, -0.35, 0.75));
    const lay = { x: 960, y: 540, s: 1.95 }, up = { ...WHOLE, y: WHOLE.y + (1 - rise) * 150, s: WHOLE.s * mix(1, 1.035, span(t, 0, TURN[0])) };
    if (k < 0.5) await phone('fight', t, { ...up, turn: -Math.PI / 2 * k, x: mix(up.x, lay.x, k), y: mix(up.y, lay.y, k), s: mix(up.s, lay.s, k) });
    else {
        // The page lies on its side now. The middle of the fight ends up in the middle of the picture, 393 px of the page as high as it.
        const img = await shotAt('land', t - 2.85), w = 851, h = 393, s = mix(mix(up.s, lay.s, k), (H / 393) * 1.03, full), mid = mix(0, 402 - 426, full);
        c.save(); c.translate(mix(up.x, lay.x, k), mix(up.y, lay.y, k)); c.rotate(Math.PI / 2 * (1 - k)); c.scale(s, s); c.translate(-mid, 5.7 * full);
        if (full < 1) body(w, h, s);
        c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, ROUND * (1 - span(full, 0.6, 1))); c.clip(); c.drawImage(img, -w / 2, -h / 2, w, h); c.restore();
    }
}

// ── the last one ──
function end(t) {
    const into = (from, long = 0.5) => out(span(t, from, from + long)), pop = into(0.05, 0.6), icon = about.icon, size = 440 * mix(0.7, 1, pop);
    c.save(); c.globalAlpha = Math.min(1, pop * 1.4); c.translate(960, 272); c.rotate(mix(-0.25, 0, pop));
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 420); g.addColorStop(0, 'rgba(118,138,226,.42)'); g.addColorStop(1, 'rgba(118,138,226,0)'); c.fillStyle = g; c.fillRect(-420, -420, 840, 840);
    c.drawImage(icon, -size / 2, -size / 2, size, size); c.restore();
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const say = (text, y, size, weight, color, from) => { const k = into(from); c.save(); c.globalAlpha = k; c.font = `${weight} ${size}px ${FONT}`; c.fillStyle = color; c.fillText(text, 960, y + (1 - k) * 28); c.restore(); };
    say('Unofficial Milky Way Idle', 530, 118, 600, '#ffffff', 0.15);
    say('for Android', 640, 80, 500, '#c3b4ff', 0.25);
    const pills = ['Free on GitHub', 'It never plays for you'], k = into(0.45); c.save(); c.globalAlpha = k; c.font = `500 54px ${FONT}`;
    const wide = pills.map((p) => c.measureText(p).width + 88), gap = 36; let x = 960 - (wide[0] + wide[1] + gap) / 2;
    pills.forEach((p, i) => { const y = 790 + (1 - k) * 28; c.fillStyle = i ? 'rgba(118,138,226,.2)' : '#768ae2'; c.strokeStyle = '#768ae2'; c.lineWidth = 3; c.beginPath(); c.roundRect(x, y - 54, wide[i], 108, 54); c.fill(); c.stroke(); c.fillStyle = i ? '#ffffff' : '#0d1226'; c.fillText(p, x + wide[i] / 2, y + 2); x += wide[i] + gap; });
    c.restore();
    say('Unofficial fan project, Android 9 or newer', 950, 54, 400, '#a9b4e6', 0.65);
}

async function draw(t) {
    c.setTransform(2, 0, 0, 2, 0, 0); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    const n = Math.max(0, SHOTS.findIndex((s) => t < s.to - 1e-6)), shot = SHOTS[n], u = t - shot.from, before = SHOTS[n - 1];
    let tint = TINTS[0][1];
    if (shot.name === 'themes') { const i = TINTS.findLastIndex(([at]) => u >= at - 0.001), k = i ? span(u, TINTS[i][0], TINTS[i][0] + 0.12) : 1; tint = TINTS[i][1].map((v, j) => mix(TINTS[Math.max(0, i - 1)][1][j], v, k)); }
    if (before && before.name === 'themes') tint = TINTS.at(-1)[1].map((v, j) => mix(v, tint[j], span(u, 0, 0.5)));
    sky(t, tint, shot.name === 'end' ? 960 : 1350);
    if (shot.name === 'fight') { await fight(t); caption(['Milky Way Idle', 'in your pocket'], t, -0.5, 1.42); if (t > 1.42) caption(['Turn it,', 'go full screen'], t, 1.45, 2.88); return; }
    if (shot.name === 'end') { end(u); return; }
    // From the place it had before the cut, and then slowly closer
    const from = before && before.pose ? { ...before.pose, s: before.pose.s * 1.025 } : { ...shot.pose, s: shot.pose.s * 1.12 }, k = out(span(u, 0, GLIDE)), long = shot.to - shot.from;
    const pose = between(from, shot.pose, k); pose.s *= mix(1, 1.025, u / long);
    if (shot.also) { const side = out(span(u, 0, 0.55)); await phone(shot.also.name, u, { ...shot.also.pose, y: shot.also.pose.y + (1 - side) * 1050, s: shot.also.pose.s * mix(1, 1.025, u / long) }); }
    await phone(shot.name, u + (shot.at || 0), pose);
    caption(shot.words, t, shot.from + 0.02, shot.to);
}
