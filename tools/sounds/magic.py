"""The two endless streams of magic, for alchemy and enhancing: python magic.py <folder of the generated layers> <out>

Each is a deep, warm tone that wobbles gently, over a little of a generated texture (a simmering potion, a humming
glass). It stays low on purpose: no chimes, nothing that glitters. Everything goes round in a circle of exactly 10
seconds, so the loop has no seam. local-sounds makes the layers from magic.json. Writes sfx_<id>.wav for pack.mjs.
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


def wave(rounds, start=0.0):
    """Goes up and down between 0 and 1, so many times in a round"""
    return 0.5 - 0.5 * np.cos(2 * np.pi * (rounds * t / SECONDS + start))


def voice(pitch, dark, bright, wob, sway=0.0015):
    """A soft, full tone. It gets brighter and darker with the wobble, which is what goes wob: dark and bright are the
    pitches up to which it is heard at either end. The tone sways a little, so that it feels alive."""
    base = round(pitch * SECONDS) / SECONDS  # the nearest one that fits the circle
    drift = sway * base * SECONDS / 3 / (2 * np.pi) * np.sin(2 * np.pi * 3 * t / SECONDS + chance.uniform(0, 6))
    turn = 2 * np.pi * (base * t + drift)
    open_to = dark * (bright / dark) ** wob
    x = np.zeros(N)
    for k in range(1, int(bright * 2.5 / base) + 1):
        x += np.sin(k * turn + chance.uniform(0, 6)) * k ** -0.6 / (1 + (k * base / open_to) ** 4)
    return x


def pair(pitch, *rest):
    """With a quieter one a hair beside it: broad and soft instead of one thin line. As loud as the first, it would cancel it at times."""
    return voice(pitch, *rest) + 0.35 * voice(pitch * 1.003, *rest)


def finish(name, x):
    OUT.mkdir(parents=True, exist_ok=True)
    x = filtered(x, 110, 2600)  # what is lower no phone can play
    soft = np.convolve(np.r_[x, x] ** 2, np.ones(1764) / 1764, "same")[N // 2:N // 2 + N]
    x = np.roll(x, -N // 2)  # soft begins half a round later
    crossings = np.flatnonzero((x[:-1] <= 0) & (x[1:] > 0))
    x = np.roll(x, -crossings[np.argmin(soft[crossings])])  # it starts again where it is quietest
    sf.write(OUT / f"sfx_{name}.wav", x / np.abs(x).max() * 0.8, RATE, subtype="FLOAT")


# Alchemy: slow and round, like something thick that turns over in the still
wob = wave(12) * (0.85 + 0.15 * wave(2))
finish("alchemy", (
    level((0.8 * pair(110, 260, 700, wob) + 0.7 * pair(165, 270, 720, wob) + 0.6 * pair(220, 290, 760, wave(12, 0.12)) + 0.3 * wave(2, 0.3) * pair(277.2, 290, 720, wob)) * (0.72 + 0.28 * wob), -20)
    + level(layer("brew", 120, 1100), -36)
))

# Enhancing: a beam that hums into the piece, a little quicker and fuller of power
wob = wave(19) * (0.82 + 0.18 * wave(3))
finish("enhancing", (
    level((0.7 * pair(98, 250, 860, wob) + 0.7 * pair(147, 260, 900, wob) + 0.65 * pair(196, 280, 940, wave(19, 0.1)) + 0.3 * wave(3, 0.4) * pair(293.7, 300, 920, wob)) * (0.72 + 0.28 * wob), -20)
    + level(layer("beam", 180, 1300), -38)
))
