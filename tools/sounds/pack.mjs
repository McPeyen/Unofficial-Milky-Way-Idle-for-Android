// Level the actual mono mix. Work in float up to the one Vorbis encode.
//   node pack.mjs <cue sheet, or ids with commas> <folder with the sources> [out]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [sheet, dir, out] = process.argv.slice(2);
const ids = sheet.endsWith('.json') ? JSON.parse(fs.readFileSync(sheet, 'utf8')).cues.map((cue) => cue.id) : sheet.split(',');
const summary = path.join(dir, 'cues.summary.json');
const wavs = fs.existsSync(summary) && JSON.parse(fs.readFileSync(summary, 'utf8')).cues;
if (out && path.resolve(dir) === path.resolve(out)) throw Error('Keep the sources in a separate directory');
if (out) fs.mkdirSync(out, { recursive: true });

// Loudest 100 ms in K-weighted dBFS. Leave the most room for the sounds heard over and over.
const level = {
    swing_light: -17, swing_heavy: -17, bow: -17, cast: -17,
    hit_slash: -14, hit_smash: -14, hit_stab: -14, hit_arrow: -14, hit_magic: -14,
    crit: -10, heal: -15, kill: -13, down: -12, wave: -13, done: -13, rare: -10, level: -10,
};
/** These go round without end: always in the ear, so they stay well below the strokes. Only their gain changes, or the seam would be heard. */
const loops = { alchemy: -21, enhancing: -21 };

function ffmpeg(args, input) {
    const result = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 16 * 1024 * 1024 });
    if (result.error) throw result.error;
    if (result.status) throw Error(result.stderr.toString());
    return result.stdout;
}

const pcm = ['-f', 'f32le', '-ar', '192000', '-ac', '1'];
function decode(file, filters = []) {
    return ffmpeg(['-i', file, ...filters, ...pcm, '-']);
}

function biquad(b0, b1, b2, a1, a2) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (x) => {
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        return y;
    };
}

function measure(data) {
    // True peak at 192 kHz, BS.1770 K weighting at 48 kHz (the clips are band-limited to 22.05 kHz).
    const samples = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
    const shelf = biquad(1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
    const lowCut = biquad(1, -2, 1, -1.99004745483398, 0.99007225036621);
    const window = new Float64Array(4800);
    let peak = 0, sum = 0, loud = 0;
    for (let i = 0; i < samples.length; i++) {
        peak = Math.max(peak, Math.abs(samples[i]));
        if (i % 4) continue;
        const slot = (i / 4) % window.length, power = lowCut(shelf(samples[i])) ** 2;
        sum += power - window[slot];
        window[slot] = power;
        loud = Math.max(loud, sum);
    }
    return { rms: 10 * Math.log10(loud / window.length), peak: 20 * Math.log10(peak) };
}

function source(id, name) {
    if (!wavs) { const wav = path.join(dir, `sfx_${id}.wav`); return decode(fs.existsSync(wav) ? wav : path.join(dir, name)); }
    const cue = wavs[id] || Object.values(wavs).find((v) => v.id === id);
    const wav = cue.delivered.map((d) => d.path || d.file || d).find((f) => /\.wav$/.test(f));
    const mix = id === 'heal' ? 'pan=mono|c0=c0' : 'aformat=channel_layouts=mono';
    return decode(path.resolve(dir, wav), ['-af', mix + ',silenceremove=stop_periods=-1:stop_threshold=-55dB:stop_duration=0.05']);
}

function adjust(data, gain) {
    // Allow headroom for Vorbis overshoot. Compensate the lookahead so hits stay in time.
    const filter = `volume=${gain}dB,alimiter=limit=0.72:attack=3:release=35:level=false:latency=true`;
    return ffmpeg([...pcm, '-i', '-', '-af', filter, ...pcm, '-'], data);
}

const show = ({ rms, peak }) => `${rms.toFixed(1)} | ${peak.toFixed(1)}`;
for (const id of ids) {
    const name = `sfx_${id}.ogg`, data = source(id, name), before = measure(data);
    if (!out) { console.log(`| ${id} | ${show(before)} |`); continue; }
    const target = loops[id] ?? level[id] ?? -15, file = path.join(out, name);
    if (loops[id]) {
        ffmpeg(['-i', path.join(dir, `sfx_${id}.wav`), '-af', `volume=${target - before.rms}dB`, '-ac', '1', '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '5', '-y', file]);
        const after = measure(decode(file));
        console.log(`| ${id} | ${show(before)} | ${show(after)} |`);
        if (!(after.peak <= -1 && Math.abs(after.rms - target) < 1)) throw Error('Check the level of ' + id);
        continue;
    }
    let gain = target - before.rms, mix = adjust(data, gain);
    // A few sharp transients need extra gain after limiting. Always start from the decoded source.
    for (let i = 0; i < 4; i++) {
        const delta = target - measure(mix).rms;
        if (delta < 0.15) break;
        gain += delta;
        mix = adjust(data, gain);
    }
    ffmpeg([...pcm, '-i', '-', '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '6', '-y', file], mix);
    const after = measure(decode(file));
    console.log(`| ${id} | ${show(before)} | ${show(after)} |`);
    if (!(after.peak <= -1 && Math.abs(after.rms - target) < 1)) throw Error('Check the level of ' + id);
}
