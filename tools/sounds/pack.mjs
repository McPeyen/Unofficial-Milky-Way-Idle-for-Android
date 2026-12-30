// WAV masters → res/raw/sfx_<id>.ogg: mono, trimmed of silence at the end, levelled by kind of sound
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [sheet, dir, out] = process.argv.slice(2), sum = JSON.parse(fs.readFileSync(path.join(dir, 'cues.summary.json'), 'utf8')), cues = JSON.parse(fs.readFileSync(sheet, 'utf8')).cues;
// Loudness of the loudest 100 ms, dB: rewards stand out, plain hits stay in the background, small work sounds are quiet
const LEVEL = { swing_light: -26, swing_heavy: -23, bow: -22, cast: -23, hit_slash: -20, hit_smash: -19, hit_stab: -20, hit_arrow: -20, hit_magic: -20, crit: -15, heal: -21, kill: -18, down: -16, wave: -17, done: -21, rare: -15, level: -14 };
fs.mkdirSync(out, { recursive: true });
const run = (args) => spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8' });
let bytes = 0;
for (const cue of cues) {
  const v = sum.cues[cue.id] || Object.values(sum.cues).find((x) => x.id === cue.id), wav = (v?.delivered || []).map((d) => d.path || d.file || d).find((f) => /\.wav$/.test(f)); if (!wav) { console.log(cue.id, 'MISSING'); continue; }
  const src = cue.id === 'alchemy' ? path.join(dir, 'DSGNMisc_Alchemy_v01.wav') : path.resolve(dir, wav), log = run(['-i', src, '-af', 'aformat=channel_layouts=mono,asetnsamples=4800,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-']).stderr;
  const loud = Math.max(...[...log.matchAll(/RMS_level=(-?[\d.]+)/g)].map((m) => +m[1])), gain = (LEVEL[cue.id] ?? -22) - loud, to = path.join(out, `sfx_${cue.id}.ogg`);
  const r = run(['-y', '-i', src, '-af', `pan=mono|c0=${cue.id === 'heal' ? 'c0' : '0.5*c0+0.5*c1'},silenceremove=stop_periods=-1:stop_threshold=-55dB:stop_duration=0.05,volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=false`, '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '3', to]);
  if (r.status) { console.log(cue.id, 'FAILED', r.stderr.slice(-300)); continue; }
  const s = fs.statSync(to).size; bytes += s; console.log(cue.id.padEnd(16), 'loudest', loud.toFixed(1), 'gain', gain.toFixed(1), Math.round(s / 1024) + ' KB');
}
console.log('total', Math.round(bytes / 1024), 'KB', sum.cues ? '' : '');
