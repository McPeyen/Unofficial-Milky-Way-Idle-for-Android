// Sound and vibration for what is seen in fights, on skill pages and in celebrations

const workSounds = new Set(['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing']);
/** These two are one endless stream of magic, without strokes and without an end to each action. See stream() */
const streams = new Set(['alchemy', 'enhancing']);

function chooseFeel(m, settings, idle = 0) {
    let id, group = 'fight', priority = 0, haptic;
    const who = m.who || m.on, own = who === 'me';
    switch (m.kind) {
        case 'swing':
            id = m.style === 'magic' ? 'cast' : m.style === 'ranged' ? 'bow' : m.style === 'smash' ? 'swing_heavy' : 'swing_light';
            break;
        case 'hit':
            if (!m.style && !m.crit) return; // poison, fire and thorns: seen, not heard
            id = m.crit ? 'crit' : m.style === 'ranged' ? 'hit_arrow' : ['stab', 'smash', 'magic'].includes(m.style) ? 'hit_' + m.style : 'hit_slash';
            priority = m.crit ? 3 : 1;
            if (own) haptic = m.crit ? 'crit' : 'hit';
            break;
        case 'heal': case 'wave': id = m.kind; priority = 2; break;
        case 'kill': case 'down':
            id = m.kind; priority = id === 'down' ? 5 : 4;
            if (own) haptic = id;
            break;
        case 'work':
            if (!workSounds.has(m.skill)) return;
            id = m.skill; group = 'skills'; break;
        case 'done':
            if (streams.has(m.skill)) return;
            id = 'done'; group = 'skills'; priority = 2; break;
        case 'rare': case 'level': id = m.kind; group = 'rewards'; priority = 6; break;
        default: return;
    }
    if (!settings.fightHaptics) haptic = undefined;
    if (!settings.sound || !settings.soundVolume || !settings[group]) id = undefined;
    if (!id && !haptic) return;
    const gain = who === 'foe' ? 0.35 : who === 'ally' ? 0.58 : 1;
    const plain = m.kind === 'hit' && !m.crit;
    const fade = plain ? 1 - 0.5 * Math.min(1, Math.max(0, (idle - 600000) / 5000)) : 1;
    return { id, haptic, priority, ownHit: own && m.kind === 'hit', gain: gain * fade, pan: who === 'foe' ? 0.25 : who === 'ally' ? -0.2 : 0 };
}

// Rank a whole frame together. Save room for important moments later in the same rolling second.
function limitFeel(batch, history, now) {
    const recent = history.filter((e) => now - e.at < 1000), sounds = [];
    const taps = recent.filter((e) => e.haptic), played = recent.filter((e) => e.id);
    const light = taps.filter((t) => !t.important).length;
    let ordinary = played.filter((e) => !e.important).length;
    let haptic;
    for (const e of [...batch].sort((a, b) => b.priority - a.priority || b.gain - a.gain)) {
        const important = e.priority >= 3;
        if (e.haptic && !haptic && taps.length < 3 && (important || light < 2)) {
            haptic = e.haptic;
            recent.push({ at: now, haptic, important });
        }
        if (!e.id || played.length >= 6) continue;
        // A crowd can spend the whole budget before the frame with my hit or a reward.
        const reward = e.priority === 6, saveHit = !e.ownHit && !played.some((r) => r.ownHit);
        if (!important && ordinary >= (saveHit ? 3 : 4)) continue;
        if (!reward && played.length >= 5 && !played.some((r) => r.reward)) continue;
        if (!reward && saveHit && played.length >= (played.some((r) => r.reward) ? 5 : 4)) continue;
        // The same find can arrive through both Milky Way Animated and a celebration.
        if (recent.some((r) => r.id === e.id && (e.id === 'rare' || now - r.at < 80))) continue;
        sounds.push(e);
        const entry = { at: now, id: e.id, important, ownHit: e.ownHit, reward };
        recent.push(entry);
        played.push(entry);
        if (!important) ordinary++;
    }
    return { sounds, haptic, history: recent };
}

let lastTouch = 0, fightStart, feelFrame = 0, feelHistory = [];
const pendingFeel = [];
addEventListener('pointerdown', () => { lastTouch = performance.now(); }, { passive: true, capture: true });
onMessage('new_battle', (m) => {
    if (fightStart === m.combatStartTime) return;
    fightStart = m.combatStartTime;
    lastTouch = performance.now();
});
let streaming = '', streamEnds = 0;
const canStream = () => config.sound && config.soundVolume > 0 && config.skills && !document.hidden && !document.documentElement?.classList.contains('mwa-float'); // there is none yet when the page begins
/** The app loops it until it hears of another one, or of none. Whoever draws it says again and again that it still flows. */
function stream(id) {
    clearTimeout(streamEnds);
    if (id) streamEnds = setTimeout(() => stream(''), 1200);
    if (id !== streaming) { streaming = id; post('stream', { id }); }
}
function feel(moment) {
    if (!moment || document.hidden || (!config.sound && !config.fightHaptics)) return;
    if (moment.kind === 'stream') { if (streams.has(moment.skill) && canStream()) stream(moment.skill); return; }
    pendingFeel.push(moment);
    if (!feelFrame) feelFrame = requestAnimationFrame(flushFeel);
}
function flushFeel() {
    feelFrame = 0;
    const now = performance.now(), batch = pendingFeel.splice(0);
    if (document.hidden || document.documentElement.classList.contains('mwa-float')) return;
    const result = limitFeel(batch.map((m) => chooseFeel(m, config, now - lastTouch)).filter(Boolean), feelHistory, now);
    feelHistory = result.history;
    for (const { id, gain, pan } of result.sounds) {
        post('sound', { id, gain, pan, rate: 0.94 + Math.random() * 0.12 });
    }
    if (result.haptic) post('haptic', { kind: result.haptic });
}
addEventListener('milky-way-animated', (e) => feel(e.detail));
document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pendingFeel.length = 0; feelHistory = []; stream(''); }
});
onConfig(() => { if (!canStream()) stream(''); });

addStyle('mwa-sound-style', `
    #mwa-sound{position:fixed;z-index:155;left:.75rem;right:.75rem;bottom:calc(var(--mwa-bar,0px) + .75rem);margin:auto;max-width:23rem;box-sizing:border-box;padding:1rem 1rem .75rem;border-radius:1rem;background:var(--color-midnight-700,#20212f);border:1px solid var(--color-midnight-300,#393a5b);box-shadow:0 .5rem 1.75rem #08090e99;font:500 1rem/1.4 Roboto,sans-serif;color:#fff}
    #mwa-sound div{display:flex;justify-content:flex-end;gap:.5rem;margin-top:.75rem}
    #mwa-sound button{font:600 .9rem Roboto,sans-serif;min-height:2.75rem;padding:0 1rem;border:none;border-radius:2rem;color:#dde2f8;background:transparent}
    #mwa-sound button:last-child{background:var(--color-space-400,#768ae2);color:#08090e}
    #mwa-sound button:active{opacity:.75}
`);
let offerState = 'idle', offerCard, offerTimer;
function dismissSound(yes = false) {
    if (!offerCard) return false;
    clearTimeout(offerTimer);
    offerCard.remove();
    offerCard = null;
    offerState = 'closed';
    post('soundAnswer', { yes });
    return true;
}
function checkSoundOffer() {
    if (offerState !== 'active') return;
    if (config.sound) { offerState = 'closed'; dismissSound(); return; }
    const combat = window.MilkyWayAnimated;
    if (stage !== 'game' || !combat || !combat.cfg || !combat.cfg.on || document.hidden) { dismissSound(); return; }
    if (offerCard || app.asksView?.() || openLayers().length) return; // one question at a time, and where it can be seen
    offerCard = el('aside');
    offerCard.id = 'mwa-sound';
    offerCard.setAttribute('aria-live', 'polite');
    const buttons = el('div'), no = el('button', '', T('No thanks', '不用了')), yes = el('button', '', T('Turn on', '开启'));
    no.onclick = () => dismissSound();
    yes.onclick = (e) => { if (e.isTrusted) dismissSound(true); };
    buttons.append(no, yes);
    offerCard.append(T('Milky Way Animated has sound now. Turn it on?', 'Milky Way Animated 现在有音效了。要开启吗？'), buttons);
    document.body.append(offerCard);
    post('soundOffered');
    offerTimer = setTimeout(dismissSound, 20000);
}
app.offerSound = () => { if (offerState === 'idle') { offerState = 'active'; checkSoundOffer(); } };
watch(checkSoundOffer);
onConfig(checkSoundOffer);
onBack(dismissSound, 155);
document.addEventListener('visibilitychange', checkSoundOffer);
