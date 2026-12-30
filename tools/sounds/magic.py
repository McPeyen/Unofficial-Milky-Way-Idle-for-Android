"""The sounds of the two magical skills: python magic.py <folder of the generated layers> <out>

Each one is three things on top of each other: something that is really there (bubbles, a tap), glass chimes that are
computed here, and a generated shimmer. local-sounds makes the layers from magic.json. Writes sfx_<id>.wav for pack.mjs.
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

RATE = 48000
LAYERS, OUT = Path(sys.argv[1]), Path(sys.argv[2])
cues = json.loads((LAYERS / "magic.summary.json").read_text(encoding="utf-8"))["cues"]
noise = np.random.default_rng(7)


def silence(seconds):
    return np.zeros(int(seconds * RATE))


def take(name, low=0, high=0):
    """A generated layer, mono, as loud as its loudest sample allows. low and high cut off what is below and above."""
    found = [d["path"] if isinstance(d, dict) else d for d in cues[name]["delivered"]]
    x, rate = sf.read(next(f for f in found if f.endswith(".wav")), always_2d=True)
    assert rate == RATE, name
    x = x.mean(axis=1)
    if low:
        x = sosfilt(butter(2, low, "highpass", fs=RATE, output="sos"), x)
    if high:
        x = sosfilt(butter(2, high, "lowpass", fs=RATE, output="sos"), x)
    return x / np.abs(x).max()


def glass(pitch, seconds, soft=0.004):
    """One chime of thin glass. Each partial is a pair a little apart, which is what makes it shimmer."""
    t = np.arange(int(seconds * RATE)) / RATE
    x = np.zeros_like(t)
    for ratio, gain, life in [(1, 1, 1), (2.004, 0.42, 0.7), (2.76, 0.22, 0.42), (4.07, 0.1, 0.28), (5.43, 0.07, 0.18)]:
        f = pitch * ratio
        if f > 15000:
            continue
        ring = np.exp(-t * 5.2 / (seconds * life))
        x += gain * ring * (np.sin(2 * np.pi * (f - 1.7) * t) + np.sin(2 * np.pi * (f + 1.7) * t + 0.6)) / 2
    return x * np.minimum(1, t / soft)


def drop(start, end, seconds):
    """A round bubble: a short tone that slides up as the bubble gets smaller."""
    t = np.arange(int(seconds * RATE)) / RATE
    f = start * (end / start) ** (t / seconds)
    return np.sin(2 * np.pi * np.cumsum(f) / RATE) * np.sin(np.pi * np.minimum(1, t / seconds)) ** 0.7 * np.exp(-t * 2 / seconds)


def swell(seconds, start, end):
    """A warm breath of air under it all"""
    t = np.arange(int(seconds * RATE)) / RATE
    f = start * (end / start) ** (t / seconds)
    return np.sin(2 * np.pi * np.cumsum(f) / RATE) * np.sin(np.pi * t / seconds) ** 2


def mix(seconds, *layers):
    """layers: (when in seconds, gain in dB, sound)"""
    x = silence(seconds)
    for at, gain, sound in layers:
        i = int(at * RATE)
        n = min(len(sound), len(x) - i)
        x[i:i + n] += 10 ** (gain / 20) * sound[:n]
    return x


def room(x, amount, seconds=0.9):
    """A small bright hall, so that the chimes hang in the air for a moment"""
    t = np.arange(int(seconds * RATE)) / RATE
    tail = noise.standard_normal(len(t)) * np.exp(-t * 6.9 / seconds) * np.minimum(1, t / 0.012)
    tail = sosfilt(butter(2, [500, 9000], "bandpass", fs=RATE, output="sos"), tail)
    wet = fftconvolve(x, tail)[: len(x)]
    return x + amount * wet * np.abs(x).max() / np.abs(wet).max()


def finish(name, x, fade):
    n = int(fade * RATE)
    x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    x = x / np.abs(x).max() * 0.8
    sf.write(OUT / f"sfx_{name}.wav", x, RATE, subtype="FLOAT")


def note(step):
    """Semitones above E5. All sounds share one scale, so that they never clash when they overlap."""
    return 659.26 * 2 ** (step / 12)


OUT.mkdir(parents=True, exist_ok=True)

# A bubble rises in the flask and lights up
finish("alchemy", room(mix(
    1.05,
    (0.00, -5, take("bubbles", low=140, high=5000)),
    (0.02, -6, drop(330, 620, 0.09)), (0.13, -9, drop(420, 860, 0.07)), (0.25, -12, drop(560, 1150, 0.06)),
    (0.10, -13, glass(note(7), 0.7)), (0.19, -14, glass(note(12), 0.7)), (0.29, -15, glass(note(19), 0.65)),
    (0.00, -9, take("potion", low=1800, high=11000)),
), 0.32), 0.3)

# The enhancer touches the piece: a tiny tap, and the metal answers like crystal
finish("enhancing", room(mix(
    1.05,
    (0.00, -9, take("tap", low=300, high=9000)),
    (0.00, -6, glass(note(12), 0.95, 0.002)), (0.012, -10, glass(note(19), 0.8)), (0.09, -16, glass(note(24), 0.6)),
    (0.00, -20, swell(0.35, 260, 520)),
    (0.03, -10, take("rune", low=1800, high=11000)),
), 0.34), 0.32)

# One thing turns into another: a warm breath, and lights that climb out of it
finish("transmute", room(mix(
    1.5,
    (0.00, -11, swell(0.5, 220, 560)),
    *[(0.10 + i * 0.062, -9 - i * 0.9, glass(note(s), 0.9)) for i, s in enumerate([0, 5, 7, 12, 17, 19])],
    (0.05, -9, take("change", low=1200, high=11000)),
), 0.4), 0.45)

# It worked: four crystals upwards, and the last one stays
finish("enchant", room(mix(
    1.7,
    (0.00, -17, swell(0.4, 260, 640)),
    (0.00, -8, glass(note(0), 0.8)), (0.085, -7, glass(note(7), 0.9)), (0.17, -6, glass(note(12), 1.1)),
    (0.265, -5, glass(note(16), 1.35)), (0.27, -9, glass(note(24), 1.2)), (0.36, -16, glass(note(31), 0.8)),
    (0.16, -9, take("success", low=1500, high=12000)),
), 0.42), 0.5)

# It did not: the light goes out
finish("fizzle", room(mix(
    0.75,
    (0.00, -9, glass(note(7), 0.35, 0.01)), (0.09, -11, glass(note(3), 0.4, 0.012)),
    (0.00, -12, take("dust", low=500, high=6000)),
), 0.22), 0.3)
