"""The two endless streams of magic, for alchemy and enhancing: python magic.py <folder of the generated layers> <out>

Each is a generated texture (a simmering potion, a beam) under a stream of tiny glass chimes that is computed here.
Everything goes round in a circle of exactly 10 seconds: what rings on past the end is heard at the start again, so the
loop has no seam. local-sounds makes the layers from magic.json. Writes sfx_<id>.wav for pack.mjs.
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample

RATE = 44100
SECONDS = 10  # SoundPool holds 1 MB for each sound: not quite 12 seconds in mono
N = RATE * SECONDS
LAYERS, OUT = Path(sys.argv[1]), Path(sys.argv[2])
cues = json.loads((LAYERS / "magic.summary.json").read_text(encoding="utf-8"))["cues"]
chance = np.random.default_rng(11)
t = np.arange(N) / RATE


def level(x, db):
    """As loud as this on average, in dB below full"""
    return x * 10 ** (db / 20) / np.sqrt(np.mean(x ** 2))


def filtered(x, low, high):
    """Keeps what lies between two pitches, with soft edges. In the circle, like all the rest."""
    f = np.fft.rfftfreq(N, 1 / RATE)
    keep = 1 / (1 + (low / np.maximum(f, 1)) ** 4) / (1 + (f / high) ** 4)
    return np.fft.irfft(np.fft.rfft(x) * keep, N)


def layer(name, low, high):
    """A generated loop, mono"""
    found = [d["path"] if isinstance(d, dict) else d for d in cues[name]["delivered"]]
    x, rate = sf.read(next(f for f in found if f.endswith(".wav")), always_2d=True)
    assert len(x) == rate * SECONDS, (name, len(x) / rate)
    return filtered(resample(x.mean(axis=1), N), low, high)


def slow(rounds, depth, start=0.0):
    """Something that swells and ebbs so many times in a round, between 1 - depth and 1"""
    return 1 - depth / 2 + depth / 2 * np.sin(2 * np.pi * (rounds * t / SECONDS + start))


def tone(pitch, *waves):
    """A tone without beginning or end: its pitch is moved to the nearest one that fits the circle"""
    x = np.sin(2 * np.pi * (round(pitch * SECONDS) / SECONDS * t + chance.random()))
    for w in waves:
        x = x * w
    return x


def chime(pitch, life):
    """One tiny glass chime. Each partial is a pair a little apart, which is what makes it glitter."""
    s = np.arange(int(life * 1.6 * RATE)) / RATE
    x = np.zeros_like(s)
    for ratio, gain, share in [(1, 1, 1), (2.004, 0.38, 0.7), (2.76, 0.2, 0.42), (4.07, 0.08, 0.3)]:
        f = pitch * ratio
        if f < 14000:
            x += gain * np.exp(-s * 5 / (life * share)) * np.sin(2 * np.pi * f * s) * np.cos(2 * np.pi * 2.3 * s)
    return x * np.minimum(1, s / 0.006) * np.minimum(1, (s[-1] - s) / 0.02)


def ring(at, sound, into):
    np.add.at(into, (int(at * RATE) + np.arange(len(sound))) % N, sound)


def room(x, amount, seconds):
    """A small bright hall, so that the chimes run into each other and become a stream"""
    s = np.arange(int(seconds * RATE)) / RATE
    tail = np.zeros(N)
    tail[: len(s)] = chance.standard_normal(len(s)) * np.exp(-s * 6.9 / seconds) * np.minimum(1, s / 0.02)
    wet = np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(filtered(tail, 500, 7500)), N)
    return x + wet * amount * np.sqrt(np.mean(x ** 2) / np.mean(wet ** 2))


def note(step):
    """Semitones above E5, so that both streams are in the same key as each other"""
    return 659.26 * 2 ** (step / 12)


SCALE = [0, 2, 4, 7, 9]  # five notes that sound well together in any order


def sprinkle(per_second, low, high, life, rising):
    """The stream itself: chimes that never stop and never repeat a tune. rising: how strongly they climb, in little runs"""
    steps = [o * 12 + s for o in range(-1, 4) for s in SCALE if low <= o * 12 + s <= high]
    x, count, at = np.zeros(N), int(SECONDS * per_second), 0
    for i in range(count):
        when = (i + chance.uniform(-0.32, 0.32)) / per_second
        climb = (i / rising) % 1 if rising else chance.random()
        at = int(np.clip(round(climb * (len(steps) - 1) + chance.normal(0, 1.1)), 0, len(steps) - 1))
        ring(when % SECONDS, chime(note(steps[at]), life * chance.uniform(0.7, 1.3)) * chance.uniform(0.25, 1) ** 1.5, x)
    return x


def finish(name, x):
    OUT.mkdir(parents=True, exist_ok=True)
    x = filtered(x, 90, 13000)
    sf.write(OUT / f"sfx_{name}.wav", x / np.abs(x).max() * 0.8, RATE, subtype="FLOAT")


# Alchemy: a potion simmers, and light trickles out of it all the time
pad = sum(tone(note(s), slow(r, 0.8, i / 5), slow(47 + i, 0.25)) * g for i, (s, r, g) in enumerate([(-12, 2, 0.8), (-5, 3, 0.7), (0, 2, 0.6), (4, 3, 0.35), (7, 4, 0.35)]))
finish("alchemy", (
    level(layer("brew", 180, 5000), -27)
    + level(layer("flow", 1500, 10000), -29)
    + level(room(sprinkle(9, 0, 28, 0.45, 0), 0.7, 1.4), -24)
    + level(pad, -31)
))

# Enhancing: a beam of light hums into the piece, and glitter runs along it
beam = sum(tone(note(s) * d, slow(r, 0.5, i / 7), slow(38, 0.35, i / 9)) * g for i, (s, r, g, d) in enumerate([
    (-17, 3, 0.35, 1), (-12, 2, 0.6, 1.002), (-12, 3, 0.55, 0.998), (-5, 4, 0.6, 1), (0, 3, 0.6, 1.002), (0, 2, 0.55, 0.998), (7, 5, 0.35, 1), (12, 4, 0.22, 1.001)]))
finish("enhancing", (
    level(beam, -29)
    + level(layer("beam", 700, 9000), -28)
    + level(layer("flow", 2500, 11000), -31)
    + level(room(sprinkle(13, 7, 33, 0.3, 12), 0.6, 1.0), -24)
))
