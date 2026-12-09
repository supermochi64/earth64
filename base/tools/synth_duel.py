#!/usr/bin/env python3
"""The sword duel's sounds (the party), synthesised from scratch like synth_sounds.py: numpy + scipy, fixed seeds
(rerunning gives identical samples), no recording goes in.

    python3 base/tools/synth_duel.py

writes preview WAVs to out/look/partysfx/samples/ (the scrape's loop repeated to ~1 s), a fight demo _combo.wav
(22050 Hz, random pitch +-8 % and gain per hit, as the game plays them) and prints the ADPCM budget and an analysis
table. DUEL_SOUNDS is the bank's order (the game references the instruments by index).

The game plays each one as a one-shot (the scrape loops) under loud club music (F minor, 152 bpm, RMS ~ -19 dBFS), so
every sample is a dense, punchy event with its energy where the music is thin: a hard onset (within 2 ms, except the
whooshes, whose build-up is the sound), a 1-5 kHz bite, nothing under ~50 Hz (high-passed), driven into tanh like
punch() and normalised to 0.96. Budget: all of them (the eleven and their _b variants) <= 60 KB of VADPCM (9 bytes per 16 samples)."""
import math
import os
import sys
from fractions import Fraction

import numpy as np
from scipy import signal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from synth_sounds import (rng, t_axis, norm, bp, lp, hp, reson, damped, env_ad, fade_tail, pad16, write_wav,  # noqa: E402
                          smooth_noise, shape_circ)

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
PREVIEW = os.path.join(ROOT, "out", "look", "partysfx", "samples")
BUDGET = 60 * 1024


# ---------------------------------------------------------------------------------------------------- helpers
def nlen(secs, sr):
    """a length in samples, a whole number of ADPCM frames (16)"""
    return int(round(secs * sr / 16.0)) * 16


def glide(t, pts):
    """a frequency curve through (time, Hz) points, interpolated in log frequency"""
    ts, fs = zip(*pts)
    return np.exp(np.interp(t, ts, np.log(fs)))


def svf(x, sr, fc, q):
    """a time-varying band-pass (TPT state-variable filter, unity gain at the peak): fc, q per sample or constant"""
    n = len(x)
    fc = np.broadcast_to(np.asarray(fc, float), (n,))
    q = np.broadcast_to(np.asarray(q, float), (n,))
    g = np.tan(np.pi * np.clip(fc, 20.0, sr * 0.45) / sr)
    k = 1.0 / q
    a1 = 1.0 / (1.0 + g * (g + k))
    a2 = g * a1
    a3 = g * a2
    out = np.empty(n)
    ic1 = ic2 = 0.0
    xs, a1l, a2l, a3l, kl = x.tolist(), a1.tolist(), a2.tolist(), a3.tolist(), k.tolist()
    for i in range(n):
        v3 = xs[i] - ic2
        v1 = a1l[i] * ic1 + a2l[i] * v3
        v2 = ic2 + a2l[i] * ic1 + a3l[i] * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        out[i] = v1 * kl[i]
    return out


def swell(t, tp, dec, sharp=2.0, rise=None):
    """a whoosh's loudness: a smooth rise to the peak at tp (over the last `rise` s, steeper with sharp), then an
    exponential fall"""
    rise = tp if rise is None else rise
    s = np.clip((t - (tp - rise)) / rise, 0, 1)
    rise = (s * s * (3 - 2 * s)) ** sharp
    return np.where(t < tp, rise, np.exp(-(t - tp) / dec))


def rough(n, sr, r, rate, depth):
    """turbulence: a jittery loudness around 1"""
    return 1.0 + depth * (smooth_noise(n, sr, rate, r, -1, 1))


def jag(n, sr, r, rate, power):
    """stick-slip grit: sparse random peaks (0..1)"""
    return np.clip(smooth_noise(n, sr, rate, r, 0, 1), 0, 1) ** power


def modes(n, sr, r, parts, start=0.0, beat=(0.003, 0.008), glide_amt=0.0, glide_t=0.02):
    """inharmonic steel: each (Hz, decay s, gain) partial is a slightly detuned pair (beating), random phases;
    glide_amt starts each partial that fraction sharp, settling in glide_t (the blade's tension after a hit)"""
    t = t_axis(n, sr) - start
    on = t >= 0
    tt = np.maximum(t, 0)
    y = np.zeros(n)
    for f, dec, g in parts:
        for twin in (0, 1):
            ff = f * (1 + (r.uniform(*beat) * (1 if twin else -0.4)))
            fi = ff * (1 + glide_amt * np.exp(-tt / glide_t))
            ph = 2 * np.pi * np.cumsum(fi) / sr + r.uniform(0, 6.28)
            y += np.sin(ph) * np.exp(-tt / (dec * (0.85 if twin else 1.0))) * g * (0.8 if twin else 1.0)
    return y * on * np.minimum(1.0, tt / 0.0004)


def bubble(sr, f0, dur, rise, r):
    """a Minnaert bubble 'plip': a sine whose pitch rises as it dies (wet, not a drum)"""
    k = max(8, int(dur * sr))
    t = np.arange(k) / sr
    f = f0 * (1 + rise * t / dur)
    return np.sin(2 * np.pi * np.cumsum(f) / sr + r.uniform(0, 6.28)) * np.exp(-t / (dur * 0.35)) * np.minimum(1, t / 0.0004)


def add_at(y, x, i, g=1.0):
    if i >= len(y):
        return
    k = min(len(x), len(y) - i)
    y[i:i + k] += x[:k] * g


def meat(n, sr, r, scale=1.0, lev=1.0):
    """punch()'s thwack: noise bands whose brightness falls from ~4 kHz to ~150 Hz in tens of ms"""
    t = t_axis(n, sr)
    y = np.zeros(n)
    for lo, hi, dec, g in ((2200, min(5000, sr * 0.45), 0.004, 0.55), (1000, 2200, 0.010, 1.4),
                           (450, 1000, 0.018, 1.7), (200, 450, 0.026, 1.7), (90, 200, 0.040, 0.45)):
        y += bp(r.normal(0, 1, n), sr, lo, hi, 2) * np.exp(-t / (dec * scale)) * g
    return y * np.minimum(1.0, t / 0.0007) * lev


def flesh_modes(n, sr, r, scale=1.0, lev=1.0):
    """punch()'s flesh and bone: short damped modes 165-610 Hz, detuned per hit"""
    y = np.zeros(n)
    for f, d, g in ((165, 0.020, 1.0), (228, 0.016, 0.8), (317, 0.012, 0.65), (446, 0.009, 0.5), (610, 0.006, 0.4)):
        y += damped(n, sr, f * r.uniform(0.94, 1.06), d * scale, r.uniform(0, 6.28)) * g
    return y * np.minimum(1.0, t_axis(n, sr) / 0.0007) * lev


def thump(n, sr, f0, f1, fall, dec, lev):
    t = t_axis(n, sr)
    f = f1 + (f0 - f1) * np.exp(-t / fall)
    return np.sin(2 * np.pi * np.cumsum(f) / sr) * np.minimum(1.0, t / 0.002) * np.exp(-t / dec) * lev


def room(y, sr, taps=((0.011, 0.16), (0.023, 0.10), (0.037, 0.06)), fc=2200):
    """a club, not a void: a few dull early reflections"""
    out = np.zeros(len(y))
    for dl, g in taps:
        d = int(dl * sr)
        out[d:] += y[:-d] * g
    return y + lp(out, sr, fc)


def finish(y, sr, drive, tail, hpf=50.0, roomy=True, peak=0.96):
    """tanh drive (dense and hard), the room, the high-pass (no mud), a clean tail, normalised"""
    y = y / np.max(np.abs(y))
    y = np.tanh(y * drive) / np.tanh(drive)
    if roomy:
        y = room(y, sr)
    y = hp(y, sr, hpf, 2)
    y = y - np.mean(y)
    return norm(fade_tail(y, sr, tail), peak)


# ---------------------------------------------------------------------------------------------------- the cuts
def _whoosh(n, sr, r, tp, dec, sweep, q, sharp=2.0, rate=140.0, depth=0.35):
    t = t_axis(n, sr)
    fc = glide(t, sweep)
    x = svf(r.normal(0, 1, n), sr, fc, q)
    return x * swell(t, tp, dec, sharp) * rough(n, sr, r, rate, depth)


def _whistle(n, sr, r, tp, width, f0, drop, lev, q=40.0):
    """the blade's narrow whistle with a Doppler drop through the pass: a gliding sine + its narrow noise band"""
    t = t_axis(n, sr)
    f = f0 * (1 + drop / 2 * np.tanh(-(t - tp) / (width * 0.7)))
    f *= 1 + 0.004 * smooth_noise(n, sr, 60.0, r, -1, 1)
    env = np.exp(-0.5 * ((t - tp) / width) ** 2)
    tone = np.sin(2 * np.pi * np.cumsum(f) / sr) * 0.6
    air = svf(r.normal(0, 1, n), sr, f, q) * 1.6
    return (tone + air) * env * lev


# (seed, length s, peak time s, the band's start / peak / end Hz, the "shh" peak Hz, whistle Hz and Doppler drop,
#  the tear's level)
CUTS_LIGHT = {
    "a": (2101, 0.23, 0.040, 600, 4600, 1500, 6200, 2650, 0.16, 0.50),
    "b": (2121, 0.22, 0.034, 700, 5100, 1750, 6800, 2300, 0.22, 0.65),
}


def cut_light(v="a"):
    """Mario's katana, a quick light cut: a bright "fwip / shhk" - a noise band sweeping ~600 Hz -> 4.6 kHz (the peak
    at ~40 ms) -> 1.5 kHz, a narrower "shh" band above it, a faint blade whistle (~2.6 kHz, Doppler drop), and the
    air tearing at the peak (a tiny bright crack). Variant b: a snappier, brighter pass (34 ms, 5.1 kHz), a lower
    whistle with a deeper drop, a harder tear."""
    seed, secs, tp, f0, fp, f1, fs, fw, drop, tear_l = CUTS_LIGHT[v]
    sr = 16000
    r = rng(seed)
    n = nlen(secs, sr)
    t = t_axis(n, sr)
    body = _whoosh(n, sr, r, tp, 0.030, ((0, f0), (tp, fp), (tp + 0.06, f1 * 1.3), (secs, f1)), 1.3, 2.2)
    shh = _whoosh(n, sr, r, tp + 0.002, 0.020, ((0, f0 * 2.5), (tp, fs), (tp + 0.05, fs * 0.5), (secs, fs * 0.42)),
                  3.0, 2.6, rate=260.0, depth=0.5)
    whistle = _whistle(n, sr, r, tp, 0.018, fw, drop, 0.45)
    tear = bp(r.normal(0, 1, n), sr, 2500, 7000) * np.exp(-np.abs(t - tp) / 0.003) * tear_l
    lowair = _whoosh(n, sr, r, tp + 0.004, 0.035, ((0, 300), (tp, 900), (secs, 500)), 1.0, 2.0) * 0.35
    y = body + 0.8 * shh + whistle + tear + lowair
    return finish(y, sr, 2.2, 0.08, hpf=90.0, roomy=False), sr, None


# (seed, length s, peak time s, the whoomp's / the edge's peak Hz, whistle Hz, the push's Hz)
CUTS_HEAVY = {
    "a": (2102, 0.30, 0.070, 1100, 3600, 1900, 130),
    "b": (2122, 0.30, 0.078, 940, 3250, 1650, 115),
}


def cut_heavy(v="a"):
    """a heavier cut (third cut, the running lunge; the guests' sabres pitched down): a "whoomp" of air body (a
    broad 220 Hz -> 1.1 kHz -> 350 Hz band) under the edge (0.9 -> 3.6 -> 1.4 kHz) and a hiss, a lower whistle
    (~1.9 kHz), a 130 Hz push at the peak (~70 ms), a heavier tail. Variant b: later and darker (78 ms, the whoomp
    peaking at 940 Hz, a 1.65 kHz whistle)."""
    seed, secs, tp, fwh, fed, fw, fth = CUTS_HEAVY[v]
    sr = 16000
    r = rng(seed)
    n = nlen(secs, sr)
    t = t_axis(n, sr)
    whoomp = _whoosh(n, sr, r, tp, 0.050, ((0, 220), (tp, fwh), (tp + 0.09, fwh * 0.45), (secs, 350)), 0.9, 1.8,
                     rate=90.0, depth=0.3) * 1.25
    edge = _whoosh(n, sr, r, tp + 0.003, 0.035, ((0, 900), (tp, fed), (tp + 0.08, fed * 0.5), (secs, 1400)), 2.0, 2.3,
                   rate=200.0, depth=0.45) * 0.85
    hiss = _whoosh(n, sr, r, tp + 0.004, 0.022, ((0, 2500), (tp, fed * 1.55), (secs, 3000)), 3.5, 3.0,
                   rate=300.0, depth=0.5) * 0.35
    whistle = _whistle(n, sr, r, tp, 0.026, fw, 0.2, 0.42, q=30.0)
    thud = np.sin(2 * np.pi * fth * t) * np.exp(-0.5 * ((t - tp) / 0.022) ** 2) * 0.35
    y = whoomp + edge + hiss + whistle + thud
    return finish(y, sr, 2.4, 0.10, hpf=60.0, roomy=False), sr, None


def spin():
    """the air spin / the dash slash: a swirling double whoosh - two passes 150 ms apart (the second stronger), each
    a sweeping band with a ~22 Hz swirl (the band and the loudness wobble as the blade turns), a whistle on each."""
    sr = 11025
    r = rng(2103)
    n = nlen(0.42, sr)
    t = t_axis(n, sr)
    y = np.zeros(n)
    for tp, g, lo, hi, wf in ((0.09, 0.7, 450, 3000, 2100), (0.24, 1.0, 380, 3700, 1850)):
        sweep = ((0, lo), (tp - 0.05, lo * 1.4), (tp, hi), (tp + 0.07, hi * 0.5), (1.0, lo * 1.5))
        swirl = 1 + 0.28 * np.sin(2 * np.pi * 22 * t + r.uniform(0, 6))
        fc = glide(t, sweep) * swirl
        e = swell(t, tp, 0.040 if g < 1 else 0.06, 1.6, rise=0.085)
        e *= 1 + 0.35 * np.sin(2 * np.pi * 22 * t + 1.2)
        x = svf(r.normal(0, 1, n), sr, fc, 1.4) * 1.0 + svf(r.normal(0, 1, n), sr, fc * 1.9, 3.0) * 0.45
        x *= e * rough(n, sr, r, 120.0, 0.3)
        y += x * g
        y += _whistle(n, sr, r, tp, 0.024, wf, 0.18, 0.35 * g, q=30.0)
    return finish(y, sr, 2.4, 0.10, hpf=70.0, roomy=False), sr, None


# ---------------------------------------------------------------------------------------------------- steel on steel
# (seed, length s, the partials (Hz, decay s, gain), the grind's band and length, the sparks' band, the knock's level)
CLASHES = {
    "a": (2104, 0.50,
          [(930, 0.19, 0.55), (1297, 0.18, 0.6), (1742, 0.17, 0.85), (2216, 0.155, 0.9), (2589, 0.14, 0.85),
           (3071, 0.12, 0.75), (3507, 0.10, 0.65), (3990, 0.085, 0.55), (4405, 0.07, 0.5), (4790, 0.06, 0.4),
           (5130, 0.05, 0.35)],
          (1400, 6500, 0.040), (6000, 7500), 0.35),
    # another blade pair: a stiffer, brighter steel (its own inharmonic set from ~1.1 kHz), a longer grind, the
    # sparks a little lower, a heavier knock
    "b": (2124, 0.48,
          [(1104, 0.17, 0.5), (1563, 0.16, 0.7), (1931, 0.16, 0.8), (2478, 0.14, 0.95), (2847, 0.13, 0.7),
           (3302, 0.115, 0.8), (3866, 0.095, 0.6), (4231, 0.085, 0.55), (4718, 0.07, 0.5), (5265, 0.055, 0.4),
           (5840, 0.045, 0.3), (6390, 0.035, 0.25)],
          (1100, 5800, 0.055), (5600, 7200), 0.5),
}


def clash(v="a"):
    """blade meets blade: a hard broadband click (~1 ms), a short grinding scrape burst (~30 ms, jagged), an
    inharmonic steel ring by modal synthesis (eleven partials 0.9-5.1 kHz, each a detuned pair: beating; starting a
    touch sharp; the high ones dying faster) excited also through narrow resonators fed by the hit's noise (grain,
    not a chime), a short low knock of the hilts, and the sparks' "tsss" (6-7.5 kHz crackle, fast). Variant b: a
    different blade pair (twelve partials from 1.1 kHz, its own ratios), a longer grind, lower sparks."""
    seed, secs, parts, (glo, ghi, glen), (slo, shi), kl = CLASHES[v]
    sr = 16000
    r = rng(seed)
    n = nlen(secs, sr)
    t = t_axis(n, sr)
    click = (r.normal(0, 1, n) * np.exp(-t / 0.0005) * 2.0 + np.exp(-t / 0.00015) * 3.0)
    click = hp(click, sr, 400)
    grind = bp(r.normal(0, 1, n), sr, glo, ghi) * np.exp(-t / (glen * 0.3)) * (0.3 + 1.4 * jag(n, sr, r, 900, 3)) * 1.1
    grind *= np.clip((glen - t) / 0.005, 0, 1)
    knock = (flesh_modes(n, sr, r, 0.5, kl) + bp(r.normal(0, 1, n), sr, 300, 1200) * np.exp(-t / 0.006) * 0.8)
    parts = [(f * r.uniform(0.985, 1.015), d, g * r.uniform(0.75, 1.15)) for f, d, g in parts]
    ring = modes(n, sr, r, parts, 0.0005, (0.004, 0.011), glide_amt=0.012, glide_t=0.015)
    exc = r.normal(0, 1, n) * np.exp(-t / 0.004)
    grain = np.zeros(n)
    for f, d, g in parts:
        grain += reson(exc, sr, f, 90) * g
    grain = grain / np.max(np.abs(grain)) * 0.8
    ring = ring / np.max(np.abs(ring)) * 1.1
    sp_on = np.clip((t - 0.004) / 0.002, 0, 1)
    sparks = bp(r.normal(0, 1, n), sr, slo, shi, 3) * (0.25 + jag(n, sr, r, 1600, 4) * 1.6) \
        * np.exp(-np.maximum(t - 0.004, 0) / 0.035) * sp_on * 1.0
    hit = click + grind + knock
    hit = hit / np.max(np.abs(hit))
    hit = np.tanh(hit * 3.0) / np.tanh(3.0)
    y = hit * 1.6 + ring + grain + sparks
    return finish(y, sr, 1.4, 0.14, hpf=120.0), sr, None


def parry():
    """a lighter deflection, a "tching": a click, a short sliding blade-on-blade scrape (~60 ms, the band sliding up
    2.6 -> 4.4 kHz with a fast stick-slip judder) and a shorter, higher ring (2.4-6.7 kHz) than the clash."""
    sr = 16000
    r = rng(2105)
    n = nlen(0.30, sr)
    t = t_axis(n, sr)
    click = hp(r.normal(0, 1, n) * np.exp(-t / 0.0004) * 2.0 + np.exp(-t / 0.0001) * 2.0, sr, 800)
    fc = glide(t, ((0, 2600), (0.06, 4400), (0.30, 4600)))
    judder = 0.35 + 0.65 * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 310 * t + r.uniform(0, 6)))) * jag(n, sr, r, 700, 1.5)
    slide = svf(r.normal(0, 1, n), sr, fc, 7.0) * judder * env_ad(n, sr, 0.003, 0.028) * (t < 0.075) * 1.4
    slide += svf(r.normal(0, 1, n), sr, fc * 1.47, 9.0) * judder * env_ad(n, sr, 0.003, 0.022) * 0.7
    parts = [(2410, 0.10, 1.0), (3160, 0.085, 0.8), (3870, 0.07, 0.7), (4620, 0.055, 0.6), (5340, 0.045, 0.5),
             (6080, 0.035, 0.4), (6700, 0.028, 0.3)]
    parts = [(f * r.uniform(0.985, 1.015), d, g) for f, d, g in parts]
    ring = modes(n, sr, r, parts, 0.0005, (0.005, 0.012), glide_amt=0.008, glide_t=0.01)
    ring = ring / np.max(np.abs(ring)) * 1.3
    knock = bp(r.normal(0, 1, n), sr, 600, 1600) * np.exp(-t / 0.005) * 0.6
    y = click + slide + ring + knock
    return finish(y, sr, 2.0, 0.09, hpf=150.0, roomy=True), sr, None


# ---------------------------------------------------------------------------------------------------- flesh
def _squelch(n, sr, r, start, pts, q, dec, lev, bubbles=6, bub_span=0.06):
    """wet: noise through a resonant band whose formant moves fast (with a second formant above), sloppy AM, and
    Minnaert bubble plips"""
    t = t_axis(n, sr) - start
    on = np.clip(t / 0.003, 0, 1)
    fc = glide(np.maximum(t, 0), pts)
    src = r.normal(0, 1, n) * (0.5 + jag(n, sr, r, 180, 1.5) * 1.5)
    x = svf(src, sr, fc, q) + 0.5 * svf(r.normal(0, 1, n), sr, fc * 2.3, q * 1.3)
    x *= on * np.exp(-np.maximum(t, 0) / dec) * lev
    for _ in range(bubbles):
        at = start + r.uniform(0, bub_span)
        b = bubble(sr, r.uniform(700, 2200), r.uniform(0.004, 0.012), r.uniform(0.3, 0.9), r)
        add_at(x, b, int(at * sr), lev * r.uniform(0.25, 0.6) * math.exp(-(at - start) / (dec * 1.5)))
    return x


def _slice(n, sr, r, hi, lo, secs, lev):
    """the blade's fast wet slice: a filtered noise swish falling hi -> lo in secs"""
    t = t_axis(n, sr)
    fc = glide(t, ((0, hi), (secs, lo), (1.0, lo * 0.8)))
    x = svf(r.normal(0, 1, n), sr, fc, 2.2) + 0.5 * svf(r.normal(0, 1, n), sr, fc * 0.6, 4.0)
    return x * np.minimum(1, t / 0.0008) * np.exp(-t / (secs * 0.45)) * rough(n, sr, r, 400, 0.4) * lev


def _crunch(n, sr, r, count, spread, lo, hi):
    """bone: sparse 3 ms crackles in the first tens of ms"""
    y = np.zeros(n)
    k = int(0.003 * sr)
    for _ in range(count):
        i = int(r.exponential(spread) * sr) + int(0.002 * sr)
        if i + k < n:
            y[i:i + k] += bp(r.normal(0, 1, k), sr, lo, hi) * np.exp(-np.arange(k) / sr / 0.0009) * r.uniform(0.3, 1.0)
    return y


# (seed, length s, the slice's Hz from, to and its time, the squelch's formant path, its Q, decay, bubbles over s,
#  the thump's Hz from, to)
FLESH = {
    "a": (2106, 0.28, (6200, 2000, 0.040), ((0, 450), (0.025, 1200), (0.07, 650), (0.2, 500)), 6.0, 0.045, 7, 0.07,
          (165, 98)),
    "b": (2126, 0.28, (5600, 1800, 0.034), ((0, 520), (0.018, 1380), (0.05, 760), (0.09, 1000), (0.2, 560)), 7.0,
          0.05, 10, 0.09, (175, 104)),
}


def flesh(v="a"):
    """the katana cutting into a body: a fast wet slice (a swish falling 6 -> 2 kHz in ~40 ms) over punch()'s meaty
    thwack (150-600 Hz meat, short damped modes, a short thump) and a squelch (a resonant formant sweeping
    450 -> 1200 -> 650 Hz with bubble plips). Variant b: a shorter slice, a squelch whose formant flicks twice,
    more bubbles, a bit of bone."""
    seed, secs, (shi, slo, ssec), pts, q, dec, nb, span, (t0, t1) = FLESH[v]
    sr = 16000
    r = rng(seed)
    n = nlen(secs, sr)
    t = t_axis(n, sr)
    sl = _slice(n, sr, r, shi, slo, ssec, 2.0)
    m = meat(n, sr, r, 0.9, 0.7) + flesh_modes(n, sr, r, 0.9, 0.75) + thump(n, sr, t0, t1, 0.02, 0.03, 0.45)
    sq = _squelch(n, sr, r, 0.006, pts, q, dec, 3.6, nb, span)
    crack = bp(r.normal(0, 1, n), sr, 1800, 5500) * np.exp(-t / 0.0015) * 1.5
    bone = _crunch(n, sr, r, 6, 0.012, 1500, 5000) * 0.6 if v == "b" else 0.0
    y = sl + m + sq + crack + bone
    return finish(y, sr, 2.7, 0.08, hpf=55.0), sr, None


# (seed, length s, the slice's Hz from, to, the squelch's formant path, the crunch's count and spread s, the thump's
#  Hz from, to, decay s and level)
FLESH_HEAVY = {
    "a": (2107, 0.40, (4800, 1400), ((0, 380), (0.03, 1150), (0.075, 520), (0.12, 950), (0.2, 420), (0.4, 350)),
          26, 0.022, (165, 76, 0.07, 1.1)),
    "b": (2127, 0.40, (5300, 1600), ((0, 420), (0.022, 1250), (0.06, 600), (0.10, 1100), (0.15, 480), (0.24, 800),
                                     (0.4, 380)),
          36, 0.03, (175, 74, 0.075, 1.15)),
}


def flesh_heavy(v="a"):
    """the killing blow: a lower slice (4.8 -> 1.4 kHz), a deep, hard body thump (a sine falling ~165 -> 74 Hz, with
    a 100-300 Hz body knock), more meat, bone crunch crackles in the first ~70 ms, and a longer, wetter squelch (two
    formant sweeps, more bubbles). Variant b: a brighter slice, more and later bone, a squelch with three sweeps."""
    seed, secs, (shi, slo), pts, nk, spread, (t0, t1, tdec, tlev) = FLESH_HEAVY[v]
    sr = 16000
    r = rng(seed)
    n = nlen(secs, sr)
    t = t_axis(n, sr)
    sl = _slice(n, sr, r, shi, slo, 0.050, 1.7)
    body = thump(n, sr, t0, t1, 0.03, tdec, tlev)
    body += bp(r.normal(0, 1, n), sr, 100, 300) * np.exp(-t / 0.035) * np.minimum(1, t / 0.001) * 1.4
    m = meat(n, sr, r, 1.3, 1.0) + flesh_modes(n, sr, r, 1.25, 1.1) + body
    crunch = _crunch(n, sr, r, nk, spread, 1200, 4800)
    sq = _squelch(n, sr, r, 0.008, pts, 5.0, 0.095, 3.8, 12, 0.16)
    crack = bp(r.normal(0, 1, n), sr, 1500, 5000) * np.exp(-t / 0.002) * 1.4
    y = sl + m + crunch * 1.1 + sq + crack
    return finish(y, sr, 3.0, 0.10, hpf=62.0), sr, None


# (seed, length s, grains, the grains' formant range, the spatter's count, the spray's formant path)
GORE = {
    "a": (2108, 0.40, 100, (300, 2500), 13, ((0, 600), (0.02, 1300), (0.06, 500))),
    "b": (2128, 0.40, 120, (250, 2800), 16, ((0, 480), (0.015, 1500), (0.04, 700), (0.08, 1100))),
}


def gore(v="a"):
    """the blood splatter: a wet spray burst, then granular droplets (2-8 ms grains of noise through random
    300-2500 Hz formants, and bubble plips) dense at the start, thinning into sparse spatter landing on the floor (a
    tick and a little plop each). Variant b: a gushier spray (its formant flicks back), more grains, more spatter."""
    seed, secs, ng, (flo, fhi), nsp, pts = GORE[v]
    sr = 11025
    r = rng(seed)
    n = nlen(secs, sr)
    spray = bp(r.normal(0, 1, n), sr, 500, 3200) * (0.3 + jag(n, sr, r, 400, 2) * 1.4) * env_ad(n, sr, 0.001, 0.03) * 1.2
    spray += _squelch(n, sr, r, 0.0, pts, 4.0, 0.03 if v == "a" else 0.045, 0.9, 0)
    y = spray
    for _ in range(ng):
        at = r.exponential(0.04)
        if at > secs - 0.05:
            continue
        k = int(r.uniform(0.002, 0.008) * sr)
        if r.uniform() < 0.3:
            g = bubble(sr, r.uniform(600, 2400), k / sr * 1.5, r.uniform(0.3, 1.0), r)
        else:
            g = reson(r.normal(0, 1, k), sr, r.uniform(flo, fhi), r.uniform(3, 10)) * np.exp(-np.arange(k) / k * 3.5)
            g *= np.minimum(1, np.arange(k) / (0.0004 * sr))
            g = g / (np.max(np.abs(g)) + 1e-9)
        add_at(y, g, int(at * sr), r.uniform(0.3, 0.9) * (0.4 + 0.6 * math.exp(-at / 0.05)))
    for _ in range(nsp):                                  # the spatter landing, thinning out
        at = 0.07 + r.exponential(0.09)
        if at > secs - 0.04:
            continue
        k = int(0.012 * sr)
        tick = bp(r.normal(0, 1, k), sr, 1500, 4500) * np.exp(-np.arange(k) / sr / 0.0008)
        plop = damped(k, sr, r.uniform(350, 800), 0.004, r.uniform(0, 6))
        add_at(y, tick * 0.5 + plop * 0.6, int(at * sr), r.uniform(0.25, 0.55) * math.exp(-(at - 0.07) / 0.25))
    return finish(y, sr, 2.4, 0.06, hpf=70.0, roomy=True), sr, None


# ---------------------------------------------------------------------------------------------------- the floor
def fall():
    """a body hitting the club's dance floor: a hard low thud (a sine falling 140 -> 74 Hz under a 110-420 Hz body)
    with a flesh / cloth slap, a small bounce ~120 ms later, and the dropped sabre's quiet metal clatter (high modes,
    two touches) ~180 ms in."""
    sr = 11025
    r = rng(2109)
    n = nlen(0.45, sr)
    t = t_axis(n, sr)

    def body(lev, sc):
        th = thump(n, sr, 140, 76, 0.025, 0.06 * sc, 0.95)
        th += bp(r.normal(0, 1, n), sr, 110, 420) * np.exp(-t / (0.035 * sc)) * 1.3
        slap = bp(r.normal(0, 1, n), sr, 700, 3500) * np.exp(-t / 0.006) * 1.2
        cloth = bp(r.normal(0, 1, n), sr, 1000, 4500) * env_ad(n, sr, 0.002, 0.03) * (0.4 + jag(n, sr, r, 300, 2)) * 0.45
        return (th + meat(n, sr, r, 1.1 * sc, 0.5) + flesh_modes(n, sr, r, 1.0, 0.6) + slap + cloth) * lev

    y = body(1.0, 1.0)
    add_at(y, body(0.35, 0.6), int(0.12 * sr))
    for at, lev in ((0.18, 0.22), (0.225, 0.12)):
        parts = [(f * r.uniform(0.98, 1.02), d, g) for f, d, g in
                 ((2140, 0.05, 1.0), (2870, 0.04, 0.8), (3620, 0.03, 0.7), (4380, 0.025, 0.6), (5050, 0.02, 0.5))]
        k = n - int(at * sr)
        c = modes(k, sr, r, parts, 0.0, (0.004, 0.01))
        c += hp(r.normal(0, 1, k) * np.exp(-np.arange(k) / sr / 0.0012), sr, 1500) * 1.5
        add_at(y, c / np.max(np.abs(c)), int(at * sr), lev)
    return finish(y, sr, 3.4, 0.08, hpf=62.0), sr, None


def scrape():
    """steel grinding out of a stone / glass floor, a seamless loop (built periodic: circular filtering, a judder of a
    whole number of cycles, memoryless drive - the last sample runs into the first): gritty noise through metal
    resonances, with a stick-slip judder (~33 Hz: a slip's bright burst, the stick's quieter grind)."""
    sr = 11025
    r = rng(2110)
    n = 3312                                            # 0.300 s, 207 ADPCM frames
    cycles = 10                                         # 33.3 Hz judder
    peaks = ((980, 60, 1.0), (1530, 70, 0.8), (2270, 80, 0.9), (2960, 90, 0.7), (3720, 110, 0.6), (4460, 130, 0.45))

    def metal(f):
        g = 0.35 * np.clip((f - 400) / 400, 0, 1) * np.exp(-np.maximum(f - 5000, 0) / 300)
        for c, w, a in peaks:
            g = g + a * np.exp(-0.5 * ((f - c) / w) ** 2)
        return g

    grit = shape_circ(r.normal(0, 1, n), sr, metal)
    grit /= np.std(grit)
    bright = shape_circ(r.normal(0, 1, n), sr, lambda f: np.exp(-0.5 * ((f - 3800) / 900) ** 2) * (f > 0))
    bright /= np.std(bright)
    low = shape_circ(r.normal(0, 1, n), sr, lambda f: np.exp(-0.5 * ((f - 450) / 200) ** 2) * (f > 0))
    low /= np.std(low)
    i = np.arange(n)
    env = np.zeros(n)
    burst = np.zeros(n)
    per = n / cycles
    for c in range(cycles):
        on = c * per + r.uniform(-0.12, 0.12) * per
        d = (i - on) % n                                # circular distance after this slip
        a = r.uniform(0.7, 1.0)
        rise = np.minimum(1, d / (0.0012 * sr))
        env += a * rise * np.exp(-d / (0.25 * per)) * (d < per * 1.3)
        burst += a * rise * np.exp(-d / (0.004 * sr)) * (d < per)
    y = grit * (0.12 + 0.9 * env ** 1.5) + bright * burst * 1.1 + low * (0.12 + 0.3 * env)
    y = y / np.max(np.abs(y))
    y = np.tanh(y * 2.2) / np.tanh(2.2)
    y = shape_circ(y, sr, lambda f: np.clip((f - 40) / 40, 0, 1))   # periodic high-pass (and no DC)
    sm = np.convolve(np.abs(np.tile(y, 2)), np.ones(33) / 33, "same")[n // 2:n // 2 + n]
    y = np.roll(y, -((int(np.argmin(sm)) + n // 2) % n))   # the seam (and the loop's start) in a quiet stick phase
    y = norm(y, 0.95)
    return y, sr, (0, n)


def ring():
    """the blade pulled free: a quick rising scrape (~40 ms, 1.5 -> 5.2 kHz, jagged) into a long bright "shiiing"
    (partials 2.1-6 kHz as slowly beating detuned pairs, lifting a touch in pitch as they bloom, with a grain of
    noise through the same resonances)."""
    sr = 16000
    r = rng(2111)
    n = nlen(0.50, sr)
    t = t_axis(n, sr)
    fc = glide(t, ((0, 1500), (0.04, 5200), (0.50, 5600)))
    sc = svf(r.normal(0, 1, n), sr, fc, 5.0) * (0.35 + jag(n, sr, r, 500, 2) * 1.3)
    sc *= (0.5 + 0.5 * np.minimum(1, t / 0.035)) * np.minimum(1, t / 0.001) * np.where(t < 0.042, 1.0, np.exp(-(t - 0.042) / 0.018))
    st = 0.036
    tt = np.maximum(t - st, 0)
    parts = [(2140, 0.34, 1.0), (2795, 0.30, 0.8), (3380, 0.25, 0.75), (4065, 0.21, 0.6), (4730, 0.17, 0.5),
             (5410, 0.14, 0.42), (6020, 0.11, 0.35)]
    rg = np.zeros(n)
    exc = r.normal(0, 1, n) * np.exp(-tt / 0.03) * (t >= st)
    for f, d, g in parts:
        f *= r.uniform(0.99, 1.01)
        for twin, df in ((0, 0.0), (1, r.uniform(1.5, 4.0))):
            fi = (f + df) * (1 - 0.006 * np.exp(-tt / 0.05))
            ph = 2 * np.pi * np.cumsum(fi) / sr + r.uniform(0, 6.28)
            rg += np.sin(ph) * np.exp(-tt / d) * g * (0.85 if twin else 1.0)
        rg += reson(exc, sr, f, 150) * g * 4.0
    rg *= np.minimum(1, tt / 0.006) * (t >= st)
    rg = rg / np.max(np.abs(rg)) * 1.6
    y = sc * 1.2 + rg
    return finish(y, sr, 1.5, 0.15, hpf=300.0, roomy=True), sr, None


# ---------------------------------------------------------------------------------------------------- the floor breaks
def crack():
    """the dance floor (stone / glass tiles over a hollow) cracking from below: a hard snap (a broadband click and a
    3 ms 1.5-6 kHz smack, driven), a brittle crackle (a fast cascade of ~250 tiny clicks, 2-7 kHz, thinning out over
    ~150 ms, with glassy pings of the tiles among them), a low hollow boom under it (a sine falling 140 -> 78 Hz and
    the cavity's modes 95-300 Hz), and grit / debris ticks trailing. The game plays it three times rising."""
    sr = 16000
    r = rng(2130)
    n = nlen(0.60, sr)
    t = t_axis(n, sr)
    snap = hp(r.normal(0, 1, n) * np.exp(-t / 0.0006) * 2.0 + np.exp(-t / 0.00015) * 3.0, sr, 300)
    snap += bp(r.normal(0, 1, n), sr, 1500, 6000) * np.exp(-t / 0.003) * 1.6
    crackle = np.zeros(n)
    for _ in range(260):
        at = r.exponential(0.05)
        if at > 0.22:
            continue
        k = int(r.uniform(0.0004, 0.002) * sr) + 4
        c = bp(r.normal(0, 1, k + 8), sr, r.uniform(2000, 3500), r.uniform(4500, 7200))[8:]
        c *= np.exp(-np.arange(k) / k * 3.0)
        add_at(crackle, c / (np.max(np.abs(c)) + 1e-9), int(at * sr), r.uniform(0.3, 1.0) * math.exp(-at / 0.08))
    for _ in range(9):                                    # the tiles' glassy pings
        at = r.exponential(0.04)
        k = int(0.03 * sr)
        ping = np.zeros(k)
        for f in r.uniform(3000, 6800, 3):
            ping += damped(k, sr, f, r.uniform(0.004, 0.012), r.uniform(0, 6))
        add_at(crackle, ping / 3, int(at * sr), r.uniform(0.2, 0.5) * math.exp(-at / 0.1))
    boom = thump(n, sr, 140, 80, 0.035, 0.09, 0.32)
    hollow = np.zeros(n)
    for f, d, g in ((95, 0.14, 0.8), (158, 0.10, 0.6), (231, 0.07, 0.45), (298, 0.05, 0.3)):
        hollow += damped(n, sr, f * r.uniform(0.97, 1.03), d, r.uniform(0, 6.28)) * g * 0.35
    hollow += reson(r.normal(0, 1, n) * np.exp(-t / 0.05), sr, 120, 6) * 0.5
    hollow *= np.minimum(1, t / 0.003)
    debris = np.zeros(n)
    for _ in range(16):
        at = 0.12 + r.exponential(0.12)
        if at > 0.52:
            continue
        k = int(0.015 * sr)
        tick = bp(r.normal(0, 1, k), sr, 1800, 5500) * np.exp(-np.arange(k) / sr / 0.0008)
        tock = damped(k, sr, r.uniform(500, 1400), 0.003, r.uniform(0, 6))
        debris_at = int(at * sr)
        add_at(debris, tick * 0.7 + tock * 0.5, debris_at, r.uniform(0.2, 0.5) * math.exp(-(at - 0.12) / 0.2))
    hit = snap + crackle * 1.3
    hit = hit / np.max(np.abs(hit))
    hit = np.tanh(hit * 2.5) / np.tanh(2.5)
    y = hit * 1.6 + boom + hollow + debris * 0.9
    y = finish(y, sr, 2.2, 0.12, hpf=60.0, roomy=False)
    y = room(y, sr, ((0.017, 0.22), (0.031, 0.15), (0.052, 0.1), (0.079, 0.06)), 1500)   # the hollow below
    y = hp(y, sr, 60.0)
    return norm(fade_tail(y - np.mean(y), sr, 0.1), 0.96), sr, None


# ---------------------------------------------------------------------------------------------------- the bank
# (name, generator, release_rate): the order is the game's (indices); the _b variants (other seeds and detail, the
# same character) follow the eleven, so repeats in a combo don't sound like one sample
DUEL_SOUNDS = [
    ("duel_cut_light", cut_light, 220),
    ("duel_cut_heavy", cut_heavy, 220),
    ("duel_spin", spin, 220),
    ("duel_clash", clash, 200),
    ("duel_parry", parry, 210),
    ("duel_flesh", flesh, 220),
    ("duel_flesh_heavy", flesh_heavy, 220),
    ("duel_gore", gore, 210),
    ("duel_fall", fall, 210),
    ("duel_scrape", scrape, 220),
    ("duel_ring", ring, 200),
    ("duel_cut_light_b", lambda: cut_light("b"), 220),
    ("duel_cut_heavy_b", lambda: cut_heavy("b"), 220),
    ("duel_clash_b", lambda: clash("b"), 200),
    ("duel_flesh_b", lambda: flesh("b"), 220),
    ("duel_flesh_heavy_b", lambda: flesh_heavy("b"), 220),
    ("duel_gore_b", lambda: gore("b"), 210),
    ("duel_crack", crack, 200),
]


def adpcm_bytes(n):
    return -(-n // 16) * 9


# ---------------------------------------------------------------------------------------------------- analysis
def analyse(name, x, sr, loop):
    """duration, peak, RMS (first 150 ms), spectral centroid, time to -20 dB below the envelope's peak, crest"""
    w = max(1, int(0.005 * sr))
    e = np.sqrt(np.convolve(x * x, np.ones(w) / w, "same") + 1e-20)
    ip = int(np.argmax(e))
    below = np.nonzero(e[ip:] < e[ip] * 0.1)[0]
    t20 = (ip + below[0]) / sr if len(below) else len(x) / sr
    on = np.nonzero(np.abs(x) > 0.1 * np.max(np.abs(x)))[0][0] / sr
    k = min(len(x), int(0.15 * sr))
    rms150 = 20 * np.log10(np.sqrt(np.mean(x[:k] ** 2)) + 1e-12)
    P = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    f = np.fft.rfftfreq(len(x), 1.0 / sr)
    cen = np.sum(f * P) / np.sum(P)
    act = e > e[ip] * 0.01
    crest = 20 * np.log10(np.max(np.abs(x)) / np.sqrt(np.mean(x[act] ** 2)))
    lo = np.sum(P[f < 100]) / np.sum(P) * 100
    bite = np.sum(P[(f >= 1000) & (f <= 5000)]) / np.sum(P) * 100
    issues = []
    if not np.all(np.isfinite(x)):
        issues.append("NaN")
    if np.max(np.abs(x)) > 0.98:
        issues.append("peak>0.98")
    if abs(np.mean(x)) > 2e-3:
        issues.append("DC %.4f" % np.mean(x))
    if loop:
        d = np.abs(np.diff(x))
        seam = abs(x[loop[0]] - x[loop[1] - 1])
        if seam > np.percentile(d, 99):
            issues.append("seam %.3f > p99 %.3f" % (seam, np.percentile(d, 99)))
        issues.append("seam %.3f (step percentile %.0f, median step %.3f)" % (seam, np.mean(d < seam) * 100,
                                                                             np.median(d)))
    else:
        if np.max(np.abs(x[-16:])) > 0.01:
            issues.append("tail not faded")
    return (name, sr, len(x) / sr, adpcm_bytes(len(x)) / 1024.0, np.max(np.abs(x)), rms150, cen, t20 * 1000,
            ip / sr * 1000, on * 1000, crest, lo, bite, issues)


def resample(x, sr, out_sr, pitch):
    fr = Fraction(out_sr / (sr * pitch)).limit_denominator(400)
    return signal.resample_poly(x, fr.numerator, fr.denominator)


def combo(sounds):
    """a 4 s fight at 22050 Hz: each hit at a random pitch (+-8 %, resampled) and gain"""
    out_sr = 22050
    r = rng(2199)
    y = np.zeros(int(4.0 * out_sr))
    seq = [(0.10, ["duel_cut_light"]), (0.42, ["duel_cut_light_b", "duel_flesh", "duel_gore"]),
           (0.85, ["duel_cut_heavy", "duel_clash"]), (1.30, ["duel_parry"]), (1.62, ["duel_spin", "duel_flesh_b"]),
           (2.05, ["duel_cut_heavy_b", "duel_flesh_heavy", "duel_gore_b"]), (2.42, ["duel_fall"])]
    offs = {"duel_flesh": 0.035, "duel_flesh_b": 0.035, "duel_flesh_heavy": 0.06, "duel_gore": 0.05,
            "duel_gore_b": 0.05, "duel_clash": 0.06, "duel_spin": 0.0}
    for at, names in seq:
        for nm in names:
            x, sr, _ = sounds[nm]
            p = r.uniform(0.92, 1.08)
            g = r.uniform(0.7, 0.95)
            o = offs.get(nm, 0.0)
            if nm.startswith("duel_flesh") and "duel_spin" in names:
                o = 0.23
            add_at(y, resample(x, sr, out_sr, p) * g, int((at + o) * out_sr))
    # the sword pull: the scrape held 1 s, tugging, then the ring
    x, sr, loop = sounds["duel_scrape"]
    held = np.tile(x, int(math.ceil(1.05 * sr / len(x))))
    held = resample(held, sr, out_sr, 1.0)[:int(1.0 * out_sr)]
    tt = np.arange(len(held)) / out_sr
    tug = 0.45 + 0.4 * np.clip(np.sin(2 * np.pi * 2.6 * tt), 0, 1) + 0.15 * tt
    held *= tug * np.minimum(1, tt / 0.02) * np.minimum(1, (1.0 - tt) / 0.02)
    add_at(y, held * 0.8, int(2.85 * out_sr))
    x, sr, _ = sounds["duel_ring"]
    add_at(y, resample(x, sr, out_sr, 1.0) * 0.9, int(3.83 * out_sr))
    m = np.max(np.abs(y))
    if m > 0.97:
        y *= 0.97 / m
    return y, out_sr


def fight_b(sounds):
    """the variants against the originals: each pair back to back (a, b, a, b) at random pitch and gain"""
    out_sr = 22050
    r = rng(2198)
    y = np.zeros(int(5.0 * out_sr))
    at = 0.1
    for base in ("duel_cut_light", "duel_cut_heavy", "duel_clash", "duel_flesh", "duel_flesh_heavy", "duel_gore"):
        for nm in (base, base + "_b", base, base + "_b"):
            x, sr, _ = sounds[nm]
            add_at(y, resample(x, sr, out_sr, r.uniform(0.92, 1.08)) * r.uniform(0.7, 0.95), int(at * out_sr))
            at += 0.19
        at += 0.06
    return y[:int((at + 0.4) * out_sr)] * 0.97 / np.max(np.abs(y)), out_sr


def crack3(sounds):
    """the floor breaking: duel_crack three times rising (pitch and volume), the last biggest"""
    out_sr = 22050
    y = np.zeros(int(2.4 * out_sr))
    x, sr, _ = sounds["duel_crack"]
    for at, p, g in ((0.1, 0.9, 0.55), (0.75, 1.0, 0.75), (1.4, 1.08, 1.0)):
        add_at(y, resample(x, sr, out_sr, p) * g, int(at * out_sr))
    return y * 0.97 / np.max(np.abs(y)), out_sr


def main():
    os.makedirs(PREVIEW, exist_ok=True)
    sounds, rows, total = {}, [], 0
    for name, gen, rel in DUEL_SOUNDS:
        x, sr, loop = gen()
        if loop is None:
            assert len(x) % 16 == 0
        else:
            assert loop[1] == len(x) and loop[0] % 16 == 0 and loop[1] % 16 == 0, (name, loop, len(x))
        sounds[name] = (x, sr, loop)
        total += adpcm_bytes(len(x))
        rows.append(analyse(name, x, sr, loop))
        y = np.tile(x, int(math.ceil(1.0 * sr / len(x)))) if loop else x
        write_wav(os.path.join(PREVIEW, name + ".wav"), y, sr)
    print("%-17s %5s %6s %6s %5s %7s %6s %6s %6s %5s %5s %5s %5s" % (
        "name", "Hz", "len s", "KB", "peak", "rms150", "cent", "-20dB", "pk ms", "on", "crest", "<100%", "1-5k%"))
    for (nm, sr, d, kb, pk, rms, cen, t20, tpk, on, crest, lo, bite, iss) in rows:
        print("%-17s %5d %6.3f %6.2f %5.3f %7.1f %6.0f %6.0f %6.0f %5.1f %5.1f %5.2f %5.1f %s" % (
            nm, sr, d, kb, pk, rms, cen, t20, tpk, on, crest, lo, bite, " ".join(iss)))
    print("total %.2f KB ADPCM (budget %.0f KB)%s" % (total / 1024.0, BUDGET / 1024.0,
                                                       "" if total <= BUDGET else "  OVER BUDGET"))
    y, sr = combo(sounds)
    write_wav(os.path.join(PREVIEW, "_combo.wav"), y, sr)
    write_wav(os.path.join(PREVIEW, "_variants.wav"), *fight_b(sounds))
    write_wav(os.path.join(PREVIEW, "_crack3.wav"), *crack3(sounds))
    print("previews:", PREVIEW)
    assert total <= BUDGET


if __name__ == "__main__":
    main()
