// Vibration for what Milky Way Animated shows in a fight: my own hits, critical hits, kills and falls

const FEELS = ['hit', 'crit', 'kill', 'down']; // the later the stronger

/** What one moment feels like, if anything. Milky Way Animated also tells of moments that are only seen. */
function chooseFeel(m) {
    if ((m.who || m.on) !== 'me') return;
    if (m.kind === 'hit') return m.crit ? 'crit' : m.style ? 'hit' : undefined; // poison, fire and thorns: seen, not felt
    if (m.kind === 'kill' || m.kind === 'down') return m.kind;
}

/** The strongest of a whole frame. At most three in any second, only two of them plain hits: that saves room for what matters more. */
function limitFeel(batch, history, now) {
    const recent = history.filter((e) => now - e.at < 1000), haptic = FEELS[Math.max(...batch.map((kind) => FEELS.indexOf(kind)))];
    if (!haptic || recent.length >= 3 || (haptic === 'hit' && recent.filter((e) => e.haptic === 'hit').length >= 2)) return { history: recent };
    return { haptic, history: [...recent, { at: now, haptic }] };
}

let feelFrame = 0, feelHistory = [];
const pendingFeel = [];
function feel(moment) {
    if (!moment || document.hidden || !config.fightHaptics) return;
    pendingFeel.push(moment);
    if (!feelFrame) feelFrame = requestAnimationFrame(flushFeel);
}
function flushFeel() {
    feelFrame = 0;
    const batch = pendingFeel.splice(0).map(chooseFeel).filter(Boolean);
    if (document.hidden || !config.fightHaptics || document.documentElement.classList.contains('mwa-float')) return;
    const { haptic, history } = limitFeel(batch, feelHistory, performance.now());
    feelHistory = history;
    if (haptic) post('haptic', { kind: haptic });
}
addEventListener('milky-way-animated', (e) => feel(e.detail));
document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pendingFeel.length = 0; feelHistory = []; }
});
