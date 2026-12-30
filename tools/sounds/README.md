# The app's sounds

The 27 effects in `app/src/main/res/raw/sfx_<id>.ogg` were made with `local-sounds` (Stable Audio 3 Small)
on 30 December 2026. The prompts of 25 are in `cues.json`. Alchemy and enhancing are made differently, see below. The sounds belong to whoever made them under the Stability AI
Community License. Commercial use needs a free registration with Stability AI.

## Measuring and packing

Run from the project root with Node and ffmpeg on PATH. Leave off the output directory to measure only.

    node tools/sounds/pack.mjs tools/sounds/cues.json app/src/main/res/raw

For new WAVs, keep the summary from the generator beside them.
Check the printed levels and listen to the results before copying the chosen files into `res/raw`.

    <local-sounds>/.venv/Scripts/python.exe <local-sounds>/scripts/sfx.py --batch tools/sounds/cues.json --out <folder>
    node tools/sounds/pack.mjs tools/sounds/cues.json <folder> build/sfx

The original WAVs were gone for this pass. We used the Ogg files from `4111849` as input, with no WAV summary.
To repeat the pass use those originals in a separate folder. Each went through one decode to floating-point PCM
and one Vorbis encode. Never feed the new files back through the packer for another generation.

The old packer measured the WAV before the final mono mix and trim. Several effects last less than 400 ms.
We now measure the loudest sliding 100 ms of the actual mono signal with the two BS.1770 K-weighting filters
at 48 kHz. We adjust gain and limit transients at 192 kHz, allowing room for Vorbis overshoot.
The packer decodes the finished 44.1 kHz mono file for verification only. It fails if true peak exceeds
−1 dBTP or the measured level misses its target by 1 dB or more.

## Alchemy and enhancing

These two are not strokes but one endless stream of magic, which fades in when the work starts and out when it ends.
They are deep and soft and go gently "wob wob": `magic.py` computes a warm low tone that gets brighter and darker,
about once a second for alchemy and twice for enhancing, over a little of a simmering potion or a humming glass.
No chimes and nothing that glitters: that gets on the nerves when it never ends. Half of the sound lies between 200 and
800 Hz, because a phone hardly plays what is lower. Everything in it goes round in a circle of exactly 10 seconds, so the loop
has no seam. Keep it under 11 seconds: SoundPool holds 1 MB of decoded sound. The seeds of the generated layers are in
`magic.json`, so all of it can be made again:

    PY=<local-sounds>/.venv/Scripts/python.exe
    $PY <local-sounds>/scripts/sfx.py --batch tools/sounds/magic.json --out <layers>
    $PY tools/sounds/magic.py <layers> <sources>
    node tools/sounds/pack.mjs alchemy,enhancing <sources> app/src/main/res/raw

They are always in the ear, so they are packed 6 dB below the strokes. The page says when a stream starts and ends
(`stream()` in `feel.js`), `GameSounds.stream()` plays it.

### Levels before the app and media volume controls

RMS is K-weighted dBFS over the loudest 100 ms. Peak is dBTP measured at 192 kHz.

| Cue | Old RMS | Old peak | New RMS | New peak |
|---|---:|---:|---:|---:|
| swing_light | -31.9 | -18.9 | -16.9 | -3.9 |
| swing_heavy | -26.7 | -14.4 | -17.1 | -4.8 |
| bow | -26.2 | -7.6 | -17.6 | -2.7 |
| cast | -25.3 | -16.0 | -17.2 | -7.9 |
| hit_slash | -21.8 | -11.8 | -14.5 | -4.2 |
| hit_smash | -26.6 | -12.4 | -14.3 | -2.6 |
| hit_stab | -26.9 | -9.4 | -14.5 | -2.6 |
| hit_arrow | -24.9 | -8.3 | -14.5 | -2.4 |
| hit_magic | -21.7 | -6.5 | -14.4 | -2.6 |
| crit | -17.4 | -5.3 | -10.7 | -2.5 |
| heal | -17.4 | -9.7 | -15.9 | -7.7 |
| kill | -23.9 | -8.9 | -13.2 | -2.6 |
| down | -23.6 | -8.9 | -12.4 | -2.5 |
| wave | -23.7 | -11.2 | -13.0 | -2.9 |
| milking | -24.8 | -10.1 | -15.2 | -2.6 |
| foraging | -24.3 | -8.3 | -15.3 | -3.0 |
| woodcutting | -27.6 | -12.4 | -15.6 | -2.4 |
| cheesesmithing | -24.2 | -13.5 | -15.4 | -5.5 |
| crafting | -26.7 | -6.9 | -15.3 | -2.7 |
| tailoring | -24.4 | -9.4 | -15.9 | -2.7 |
| cooking | -24.2 | -16.3 | -15.5 | -7.5 |
| brewing | -28.0 | -10.8 | -15.8 | -2.7 |
| alchemy | | | -21.0 | -12.8 |
| enhancing | | | -21.0 | -11.7 |
| done | -27.5 | -9.3 | -13.6 | -2.8 |
| rare | -17.1 | -8.7 | -10.3 | -3.1 |
| level | -16.3 | -8.9 | -10.1 | -2.7 |

At the old defaults a player's hit lost another 5.4 dB (0.60 × 0.90 before random variation).
The new defaults take off 1.9 dB (0.80 × 1). A player who already chose a volume keeps it.
