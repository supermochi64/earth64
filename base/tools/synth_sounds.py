#!/usr/bin/env python3
"""Earth 64's own sounds, synthesised from scratch (numpy + scipy, fixed seeds: rerunning writes byte-identical
files). No recording and no Nintendo data goes in: every sample is computed here (docs/knowledge/engineering/sound.md),
except the townspeople's cries (people_*), which are speech made by a TTS model from text descriptions of voices
(base/tools/voices/make_people.py, voices.md "The townspeople"): read from base/tools/voices/people/ship/*.wav.

    python3 base/tools/synth_sounds.py [--preview DIR]

Writes base/sound/samples/sfx_e64/NN_name.aiff (16-bit mono AIFF; loops as a sustain loop, MARK + INST, which the
decomp's vadpcm_enc turns into an ADPCM loop) and base/sound/sound_banks/26_e64.json (bank 11 of the sound player,
sound/sequences.json). base/build.sh copies base/sound/ over the decomp tree's sound/ before make. --preview also
writes plain WAVs (loops repeated a few times) to listen to.

The engine is a V8 (8 firings per two revolutions, a cross-plane's uneven pulses per bank: the burble) recorded at a
fixed rpm per sample; the game plays two of them (low, high) pitched by the revs and cross-faded (e64_sound.c).
Loops are either exactly periodic (built in the frequency domain over the loop's length: no seam at all) or a longer
take cross-faded into its own start (equal power)."""
import json
import os
import struct
import sys

import numpy as np
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(HERE)
OUT = os.path.join(BASE, "sound", "samples", "sfx_e64")
BANK = os.path.join(BASE, "sound", "sound_banks", "26_e64.json")


# ---------------------------------------------------------------------------------------------------- AIFF
def _ext80(x):
    """IEEE 754 80-bit extended (the AIFF sample rate)"""
    e = int(np.floor(np.log2(x)))
    m = int(round(x / 2.0 ** e * (1 << 63)))
    return struct.pack(">HQ", e + 16383, m)


def write_aiff(path, x, rate, loop=None):
    """x: floats in -1..1; loop: (start, end) in sample frames (a sustain loop), or None"""
    pcm = np.clip(np.round(np.asarray(x) * 32767), -32768, 32767).astype(">i2").tobytes()
    chunks = [b"COMM" + struct.pack(">IhIh", 18, 1, len(x), 16) + _ext80(rate)]
    if loop:
        mark = struct.pack(">h", 2)
        for mid, pos, nm in ((1, loop[0], b"start"), (2, loop[1], b"end")):
            s = struct.pack(">hIB", mid, pos, len(nm)) + nm
            if (len(nm) + 1) % 2:
                s += b"\0"
            mark += s
        chunks.append(b"MARK" + struct.pack(">I", len(mark)) + mark)
        inst = struct.pack(">bbbbbbhhhhhhh", 60, 0, 0, 127, 0, 127, 0, 1, 1, 2, 0, 0, 0)
        chunks.append(b"INST" + struct.pack(">I", len(inst)) + inst)
    chunks.append(b"SSND" + struct.pack(">III", 8 + len(pcm), 0, 0) + pcm)
    body = b"AIFF" + b"".join(chunks)
    with open(path, "wb") as f:
        f.write(b"FORM" + struct.pack(">I", len(body)) + body)


def write_wav(path, x, rate):
    import wave
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(int(rate))
        w.writeframes(np.clip(np.round(np.asarray(x) * 32767), -32768, 32767).astype("<i2").tobytes())


# ---------------------------------------------------------------------------------------------------- helpers
def rng(seed):
    return np.random.RandomState(seed)


def t_axis(n, sr):
    return np.arange(n) / float(sr)


def norm(x, peak=0.9):
    m = np.max(np.abs(x))
    return x * (peak / m) if m > 0 else x


def shape_circ(x, sr, fn):
    """periodic filtering: the spectrum of the whole (looping) signal times fn(freqs) -- seamless by construction"""
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1.0 / sr)
    return np.fft.irfft(X * fn(f), len(x))


def bp(x, sr, lo, hi, order=2):
    sos = signal.butter(order, [lo / (sr / 2), min(0.99, hi / (sr / 2))], "bandpass", output="sos")
    return signal.sosfilt(sos, x)


def lp(x, sr, fc, order=2):
    return signal.sosfilt(signal.butter(order, min(0.99, fc / (sr / 2)), "lowpass", output="sos"), x)


def hp(x, sr, fc, order=2):
    return signal.sosfilt(signal.butter(order, fc / (sr / 2), "highpass", output="sos"), x)


def reson(x, sr, f0, q):
    """a resonant band-pass (peaking at f0, bandwidth f0 / q)"""
    b, a = signal.iirpeak(f0 / (sr / 2), q)
    return signal.lfilter(b, a, x)


def smooth_noise(n, sr, rate, r, lo=0.0, hi=1.0):
    """a slow random curve: rate points per second, cubic between them"""
    k = max(4, int(n / sr * rate) + 4)
    pts = r.uniform(lo, hi, k)
    xs = np.linspace(0, k - 1, n)
    from scipy.interpolate import CubicSpline
    return CubicSpline(np.arange(k), pts)(xs)


def loop_xfade(x, n, xf):
    """a loop of n samples from a take of n + xf: the tail cross-faded into the head (equal power)"""
    y = x[:n].copy()
    a = np.sin(np.linspace(0, np.pi / 2, xf))
    y[:xf] = x[:xf] * a + x[n:n + xf] * np.cos(np.linspace(0, np.pi / 2, xf))
    return y


def env_ad(n, sr, att, dec):
    t = t_axis(n, sr)
    return np.minimum(1.0, t / max(att, 1e-4)) * np.exp(-np.maximum(0, t - att) / dec)


def damped(n, sr, f, dec, phase=0.0):
    t = t_axis(n, sr)
    return np.sin(2 * np.pi * f * t + phase) * np.exp(-t / dec)


def fade_tail(x, sr, secs):
    k = int(secs * sr)
    y = x.copy()
    y[-k:] *= np.linspace(1, 0, k) ** 2
    return y


def pad16(x):
    """ADPCM frames are 16 samples"""
    return np.concatenate([x, np.zeros((-len(x)) % 16)])


# ---------------------------------------------------------------------------------------------------- the engine
def engine(rpm, sr, cycles, seed, bright):
    """A V8 at `rpm`, `cycles` engine cycles (two revolutions each) long, exactly periodic. Each firing is an exhaust
    pulse (a short pressure kick + a little combustion noise); the pulse train goes through the exhaust (pipe and
    muffler resonances, circular: the loop has no seam). Cross-plane bank firing: the two banks' pulses differ, a
    cycle-long pattern (the burble's lope). `bright` 0..1: more rasp and intake (high revs, on load)."""
    r = rng(seed)
    cyc = sr * 120.0 / rpm                      # samples per cycle
    n = int(round(cyc * cycles))
    assert abs(cyc * cycles - n) < 1e-6, "the loop must hold whole cycles"
    fire = 8 * cycles
    x = np.zeros(n)
    # cross-plane firing order 1-8-4-3-6-5-7-2: banks L R R L R L L R -> unequal pulse spacing / strength per bank
    bank = [0, 1, 1, 0, 1, 0, 0, 1]
    gains = np.array([1.0, 0.78, 0.9, 1.08, 0.82, 0.97, 1.12, 0.74])
    offs = np.array([0.0, 0.05, -0.03, 0.04, -0.05, 0.02, 0.06, -0.04])
    plen = int(sr * 0.004)
    tp = np.arange(plen) / sr
    for k in range(fire):
        cyl = k % 8
        at = (k + offs[cyl] * (1 - 0.2 * bright) + r.normal(0, 0.012)) * cyc / 8
        a = gains[cyl] * (1 + r.normal(0, 0.07))
        kick = np.sin(np.pi * np.minimum(1, tp / (plen * 0.6 / sr))) * np.exp(-tp / (0.0016 - 0.0008 * bright))
        kick += r.normal(0, 0.35, plen) * np.exp(-tp / 0.0012) * (0.6 + 0.8 * bright)
        if bank[cyl]:
            kick *= 0.92
        i0 = int(at) % n
        idx = (i0 + np.arange(plen)) % n
        x[idx] += a * kick
    # the exhaust: pipe modes + muffler (low) + rasp (high), as one frequency response
    def exhaust(f):
        h = 1.0 / np.sqrt(1 + (f / (700 + 1300 * bright)) ** 4)                # muffler low-pass
        for f0, g, q in ((95, 2.2, 3), (190, 1.5, 4), (330, 1.1, 5), (610, 0.8, 6), (1250, 0.35 + 0.6 * bright, 5)):
            h = h + g / np.sqrt(1 + ((f - f0) / (f0 / q)) ** 2)
        h *= 1.0 / np.sqrt(1 + (40.0 / np.maximum(f, 1)) ** 4)                # nothing below the pipe's lowest mode
        h += bright * 0.6 / np.sqrt(1 + ((f - 2200) / 1100.0) ** 2) + bright * 0.5 / np.sqrt(1 + ((f - 900) / 400.0) ** 2)            # rasp
        return h
    y = shape_circ(x, sr, exhaust)
    # intake / mechanical: a whisper of noise, pulsed by the firing (periodic noise: built over the loop's length)
    noise = shape_circ(r.normal(0, 1, n), sr, lambda f: 1.0 / np.sqrt(1 + ((f - 1800) / 1400.0) ** 2) * (f > 300))
    puls = shape_circ(np.abs(x), sr, lambda f: 1.0 / (1 + (f / 400.0) ** 2))
    puls = puls / (np.max(puls) + 1e-9)
    y = norm(y) + noise / (np.max(np.abs(noise)) + 1e-9) * (0.05 + 0.12 * bright) * (0.4 + puls)
    # a faint whine (cam drive): the 8th order, periodic over the loop
    t = t_axis(n, sr)
    y += 0.03 * bright * np.sin(2 * np.pi * (8 * cycles * 4) * t / (n / sr))
    return norm(y, 0.92)


def engine_lo():
    # 1200 rpm: a cycle is 0.1 s = 1120 samples at 11200 Hz; 8 cycles
    sr = 11200
    x = engine(1200, sr, 8, 101, 0.0)
    return x, sr, (0, len(x))


def engine_hi():
    # 4000 rpm: a cycle is 0.03 s = 480 samples at 16000 Hz; 24 cycles
    sr = 16000
    x = engine(4000, sr, 24, 102, 1.0)
    return x, sr, (0, len(x))


# ---------------------------------------------------------------------------------------------------- tyres, road
def squeal():
    """tyres sliding on asphalt: two or three narrow, wandering tones (stick-slip) over a scrubbing hiss"""
    sr, n, xf = 16000, 16000, 3200
    r = rng(201)
    m = n + xf
    t = t_axis(m, sr)
    y = np.zeros(m)
    for f0, a, wob in ((1150, 1.0, 0.05), (1720, 0.55, 0.04), (2410, 0.25, 0.06)):
        f = f0 * (1 + wob * (smooth_noise(m, sr, 3.0, r, -1, 1)) + 0.01 * smooth_noise(m, sr, 25.0, r, -1, 1))
        ph = 2 * np.pi * np.cumsum(f) / sr
        am = 0.6 + 0.4 * smooth_noise(m, sr, 30.0, r, 0, 1)               # stick-slip flutter
        y += a * np.sin(ph) * am * smooth_noise(m, sr, 2.0, r, 0.6, 1.0)
    hiss = bp(r.normal(0, 1, m), sr, 900, 5000) * 0.35 * (0.6 + 0.4 * smooth_noise(m, sr, 8.0, r, 0, 1))
    y = y + hiss
    return norm(loop_xfade(y, n, xf), 0.9), sr, (0, n)


def road():
    """tyre roar and wind at speed: rumbly noise with a hint of tread hum (the game pitches it with the speed)"""
    sr, n, xf = 11200, 16800, 2800
    r = rng(301)
    m = n + xf
    x = r.normal(0, 1, m)
    rum = lp(x, sr, 380, 2) * 1.0 + bp(x, sr, 500, 1600) * 0.35
    hum = reson(r.normal(0, 1, m), sr, 210, 6) * 0.25
    wind = hp(r.normal(0, 1, m), sr, 1500) * 0.08 * (0.6 + 0.4 * smooth_noise(m, sr, 1.5, r, 0, 1))
    y = rum + hum + wind
    y *= 0.8 + 0.2 * smooth_noise(m, sr, 2.0, r, 0, 1)
    return norm(loop_xfade(y, n, xf), 0.9), sr, (0, n)


# ---------------------------------------------------------------------------------------------------- ambience beds
def traffic():
    """a city street from a pavement: the distant roar of the avenues, cars passing (a swell with a Doppler dip),
    a bus's diesel, tyres on wet-ish asphalt"""
    sr, n, xf = 8000, 8000 * 7, 8000
    r = rng(401)
    m = n + xf
    t = t_axis(m, sr)
    x = r.normal(0, 1, m)
    bed = lp(x, sr, 260, 2) * 1.0 + bp(r.normal(0, 1, m), sr, 300, 1200) * 0.18
    bed *= 0.75 + 0.25 * smooth_noise(m, sr, 0.6, r, 0, 1)
    y = bed * 0.55
    # passing cars: band noise swelling and fading, the tyre band's centre gliding down as it passes
    for k in range(9):
        c = r.uniform(0.3, m / sr - 0.3)
        w = r.uniform(0.9, 2.2)
        e = np.exp(-((t - c) / (w * 0.42)) ** 2)
        lo_f = r.uniform(250, 420)
        car = bp(r.normal(0, 1, m), sr, lo_f, lo_f * 3.5) * e
        # an engine tone, Doppler: higher coming, lower going
        f0 = r.uniform(70, 120) * (1 + 0.06 * np.tanh(-(t - c) / (w * 0.25)))
        tone = np.sin(2 * np.pi * np.cumsum(f0) / sr) + 0.5 * np.sin(4 * np.pi * np.cumsum(f0) / sr)
        y += car * r.uniform(0.35, 0.8) + tone * e * r.uniform(0.05, 0.14)
    # a bus pulling away: diesel clatter rising
    c = r.uniform(2, 6)
    e = np.exp(-((t - c) / 1.4) ** 2)
    f0 = 38 + 10 * np.clip((t - c + 1.5) / 3.0, 0, 1)
    clat = (np.sin(2 * np.pi * np.cumsum(f0) / sr) > 0.6) * 1.0
    y += lp(clat - clat.mean(), sr, 500) * e * 0.35
    y = hp(y, sr, 35)
    return norm(loop_xfade(y, n, xf), 0.85), sr, (0, n)


def park():
    """leaves in a breeze: soft rustling noise, gusting, with crackly grains"""
    sr, n, xf = 12800, 12800 * 3, 6400
    r = rng(501)
    m = n + xf
    x = r.normal(0, 1, m)
    gust = smooth_noise(m, sr, 0.8, r, 0.25, 1.0) ** 1.5
    rustle = bp(x, sr, 1800, 6000) * gust
    grains = (r.uniform(0, 1, m) > 1 - 0.004 * gust) * r.normal(0, 1, m)
    grains = bp(grains, sr, 2500, 6000) * 2.0
    breeze = lp(r.normal(0, 1, m), sr, 300) * 0.5 * gust
    y = rustle * 0.6 + grains * 0.5 + breeze
    return norm(loop_xfade(y, n, xf), 0.85), sr, (0, n)


def water():
    """water against a quay: slow laps (a swell of low noise whose brightness follows it), small slaps and gurgles"""
    sr, n, xf = 11200, 11200 * 4, 8400
    r = rng(601)
    m = n + xf
    t = t_axis(m, sr)
    y = lp(r.normal(0, 1, m), sr, 220) * 0.4
    c = 0.0
    while c < m / sr:
        w = r.uniform(0.25, 0.6)
        e = np.exp(-np.maximum(0, t - c) / w) * np.minimum(1, np.maximum(0, t - c + 0.18) / 0.18)
        e[t < c - 0.18] = 0
        lap = bp(r.normal(0, 1, m), sr, r.uniform(250, 500), r.uniform(1500, 3200)) * e
        y += lap * r.uniform(0.55, 1.0)
        # a few gurgles (bubbles: a sine whose pitch jumps up as it rises)
        for _ in range(r.randint(1, 4)):
            b0 = c + r.uniform(0.05, 0.5)
            ln = r.uniform(0.02, 0.05)
            i0 = int(b0 * sr)
            k = int(ln * sr)
            if i0 + k >= m:
                continue
            tb = np.arange(k) / sr
            fb = r.uniform(500, 1100) * (1 + 0.8 * tb / ln)
            y[i0:i0 + k] += np.sin(2 * np.pi * np.cumsum(fb) / sr) * np.exp(-tb / (ln * 0.4)) * r.uniform(0.1, 0.3)
        c += r.uniform(0.35, 0.9)
    y = hp(y, sr, 40)
    return norm(loop_xfade(y, n, xf), 0.85), sr, (0, n)


def wind():
    """wind on a rooftop: gusting broadband noise, a soft howl in two slowly wandering resonances"""
    sr, n, xf = 8000, 8000 * 5, 8000
    r = rng(701)
    m = n + xf
    gust = smooth_noise(m, sr, 0.5, r, 0.2, 1.0) ** 2
    x = r.normal(0, 1, m)
    body = lp(x, sr, 900, 2) * (0.3 + gust)
    # the howl: block-wise moving narrow band-passes
    howl = np.zeros(m)
    blk = 1024
    f1 = smooth_noise(m, sr, 0.4, r, 380, 720)
    f2 = smooth_noise(m, sr, 0.3, r, 900, 1500)
    for i in range(0, m, blk):
        seg = x[max(0, i - 2048):i + blk]
        for fc, g in ((f1[i], 1.0), (f2[i], 0.5)):
            yv = reson(seg, sr, fc, 12) * g
            howl[i:i + blk] += yv[-min(blk, m - i):]
    howl *= gust ** 1.3
    y = body + howl * 0.8 + hp(r.normal(0, 1, m), sr, 2500) * 0.05 * gust
    return norm(loop_xfade(y, n, xf), 0.85), sr, (0, n)


# ---------------------------------------------------------------------------------------------------- one-shots
def door_open():
    """a car door opening: the handle's click, the latch letting go (a double clack), the seal's soft pop"""
    sr = 16000
    r = rng(801)
    n = int(0.45 * sr)
    y = np.zeros(n)
    def click(at, gain, f_lo, f_hi, dec):
        i = int(at * sr)
        k = int(0.03 * sr)
        c = bp(r.normal(0, 1, k), sr, f_lo, f_hi) * np.exp(-np.arange(k) / sr / dec)
        y[i:i + k] += c[:n - i] * gain
    click(0.0, 0.6, 1500, 6000, 0.004)
    click(0.07, 1.0, 900, 4500, 0.006)
    click(0.085, 0.7, 2000, 6500, 0.003)
    i = int(0.09 * sr)
    k = n - i
    pop = damped(k, sr, 140, 0.05) * 0.7 + lp(r.normal(0, 1, k), sr, 600) * np.exp(-np.arange(k) / sr / 0.04) * 0.6
    y[i:] += pop
    i = int(0.13 * sr)
    k = n - i
    y[i:] += (damped(k, sr, 310, 0.03) + damped(k, sr, 470, 0.02) * 0.6) * 0.25     # the panel
    return norm(fade_tail(y, sr, 0.05), 0.85), sr, None


def door_close():
    """a solid car door shutting: a deep body thump, the panel's ring, the latch catching"""
    sr = 16000
    r = rng(802)
    n = int(0.5 * sr)
    t = t_axis(n, sr)
    thump = np.sin(2 * np.pi * np.cumsum(95 * np.exp(-t / 0.08) + 58) / sr) * np.exp(-t / 0.09)
    air = lp(r.normal(0, 1, n), sr, 500) * np.exp(-t / 0.025) * 0.8
    panel = (damped(n, sr, 230, 0.07) + damped(n, sr, 355, 0.05) * 0.7 + damped(n, sr, 590, 0.03) * 0.4) * 0.45
    latch = bp(r.normal(0, 1, n), sr, 1800, 6500) * np.exp(-t / 0.006) * 0.9
    k = int(0.012 * sr)
    latch2 = np.zeros(n)
    latch2[k:] = (bp(r.normal(0, 1, n), sr, 2500, 7000) * np.exp(-t / 0.004))[:n - k] * 0.6
    rattle = bp(r.normal(0, 1, n), sr, 1200, 4000) * np.exp(-t / 0.05) * 0.15 * (np.sin(2 * np.pi * 37 * t) > 0)
    y = thump * 1.2 + air + panel + latch + latch2 + rattle
    return norm(fade_tail(y, sr, 0.1), 0.92), sr, None


def starter():
    """the engine starting: the starter motor cranking (a whine with the compression chugs), the engine catching,
    a rev flare, settling towards idle (the idle loop takes over at its end)"""
    sr = 16000
    r = rng(803)
    crank = 0.62
    n = int(1.45 * sr)
    t = t_axis(n, sr)
    y = np.zeros(n)
    # cranking: ~200 rpm, a chug per compression stroke (8 cyl -> ~13 Hz)
    kc = int(crank * sr)
    tc = t[:kc]
    fch = 11.5 + 3.0 * tc / crank
    ph = np.cumsum(fch) / sr
    chug = (0.5 + 0.5 * np.cos(2 * np.pi * ph)) ** 3
    whine_f = 620 + 160 * (0.5 + 0.5 * np.cos(2 * np.pi * ph))
    whine = (np.sin(2 * np.pi * np.cumsum(whine_f) / sr) + 0.4 * np.sin(4 * np.pi * np.cumsum(whine_f) / sr)) * 0.18
    grind = bp(r.normal(0, 1, kc), sr, 400, 2500) * 0.25
    body = lp(r.normal(0, 1, kc), sr, 250) * chug * 1.4
    y[:kc] = (whine + grind) * (0.6 + 0.4 * chug) + body
    y[:kc] *= np.minimum(1, tc / 0.03)
    # catching: firing pulses at a quickly rising, then falling rpm, through the same exhaust as the loops
    tf = t[kc:] - crank
    rpm = 400 + 1900 * (1 - np.exp(-tf / 0.12)) * np.exp(-tf / 0.38) + 1200 * (1 - np.exp(-tf / 0.3))
    fire_ph = np.cumsum(rpm / 15.0) / sr              # V8: 4 firings per revolution
    k_idx = np.nonzero(np.diff(np.floor(fire_ph)) > 0)[0]
    x = np.zeros(n - kc)
    plen = int(0.004 * sr)
    tp = np.arange(plen) / sr
    for i, j in enumerate(k_idx):
        a = (1.0 if i > 1 else 0.6) * (1 + r.normal(0, 0.12))
        kick = np.exp(-tp / 0.0016) * np.sin(np.pi * np.minimum(1, tp / 0.0024)) + r.normal(0, 0.4, plen) * np.exp(-tp / 0.001)
        e = min(len(x), j + plen)
        x[j:e] += a * kick[:e - j]
    b, a = signal.butter(2, 600 / (sr / 2))
    ex = signal.lfilter(b, a, x)
    for f0, g, q in ((95, 2.2, 3), (190, 1.5, 4), (330, 1.1, 5), (610, 0.6, 6)):
        ex += reson(x, sr, f0, q) * g * 0.35
    ex = norm(ex, 1.0)
    y[kc:] = ex * np.minimum(1, tf / 0.02)
    y[kc - 200:kc] *= np.linspace(1, 0.3, 200)
    return norm(fade_tail(y, sr, 0.45), 0.9), sr, None


def crash():
    """a car hitting a wall: a deep impact, crumpling metal (a burst of jagged noise and inharmonic panel modes),
    scattering glass and bits"""
    sr = 16000
    r = rng(804)
    n = int(1.25 * sr)
    t = t_axis(n, sr)
    boom = np.sin(2 * np.pi * np.cumsum(110 * np.exp(-t / 0.05) + 42) / sr) * np.exp(-t / 0.16) * 1.3
    jag = smooth_noise(n, sr, 120.0, r, 0, 1) ** 4
    crunch = bp(r.normal(0, 1, n), sr, 250, 4500) * np.exp(-t / 0.12) * (0.4 + 1.6 * jag)
    metal = np.zeros(n)
    for f0 in (412, 655, 1137, 1544, 1873, 2651, 3310):
        metal += damped(n, sr, f0 * r.uniform(0.97, 1.03), r.uniform(0.08, 0.35), r.uniform(0, 6)) * r.uniform(0.2, 0.6)
    metal *= 0.5
    deb = np.zeros(n)
    for _ in range(38):
        at = 0.04 + r.exponential(0.22)
        i = int(at * sr)
        k = int(0.06 * sr)
        if i + k >= n:
            continue
        f0 = r.uniform(2500, 6500)
        ping = np.sin(2 * np.pi * f0 * np.arange(k) / sr) * np.exp(-np.arange(k) / sr / r.uniform(0.008, 0.025))
        deb[i:i + k] += ping * r.uniform(0.05, 0.3) * np.exp(-at / 0.5)
    y = boom + crunch + metal + deb
    return norm(fade_tail(y, sr, 0.3), 0.95), sr, None


def pop():
    """an exhaust pop (lifting off at high revs): a sharp crack with a little burble"""
    sr = 16000
    r = rng(805)
    n = int(0.22 * sr)
    t = t_axis(n, sr)
    y = lp(r.normal(0, 1, n), sr, 1800) * np.exp(-t / 0.012) * 1.2
    y += np.sin(2 * np.pi * np.cumsum(140 * np.exp(-t / 0.02) + 60) / sr) * np.exp(-t / 0.035)
    k = int(0.05 * sr)
    y[k:] += (lp(r.normal(0, 1, n), sr, 1200) * np.exp(-t / 0.008))[:n - k] * 0.5
    return norm(fade_tail(y, sr, 0.05), 0.92), sr, None


def horn():
    """a car's twin horn: two brassy tones a major third apart (400 + 500 Hz, each a pair 10 Hz apart: the beat),
    through the trumpets' resonance; a short attack, then a seamless loop held while the button is"""
    sr = 16000
    loop = 1600                       # 0.1 s: whole cycles of 400, 410, 500 and 510 Hz
    att = 640
    t = t_axis(loop, sr)
    y = np.zeros(loop)
    for f0, a in ((400, 1.0), (410, 0.55), (500, 0.85), (510, 0.45)):
        ph = 2 * np.pi * f0 * t
        # a buzzy, pulse-like wave (the diaphragm): odd and even harmonics falling off slowly
        y += a * sum(np.sin(k * ph) / k ** 0.9 * (1.0 if k % 2 else 0.7) for k in range(1, 16))
    # the trumpets: filtered over the period (periodic: the loop has no seam)
    def tract(f):
        return (1.0 / np.sqrt(1 + ((f - 1400) / 700.0) ** 2) + 0.5 / np.sqrt(1 + ((f - 2900) / 600.0) ** 2)) * (f > 250)
    p = shape_circ(y, sr, tract)
    # the attack: the first `att` samples of the period swelling in; the loop is the period from there on
    y = np.concatenate([p[:att] * np.minimum(1, t[:att] / 0.02), np.roll(p, -att)])
    return norm(y, 0.9), sr, (att, att + loop)


def bird(kind):
    """birdsong, one call per sample (pitched and panned at random by the game)"""
    sr = 16000
    r = rng(900 + kind)
    out = []
    def note(dur, f0, f1, trill=0.0, trate=0.0, amp=1.0, curve=1.0):
        k = int(dur * sr)
        tt = np.arange(k) / sr
        f = f0 + (f1 - f0) * (tt / dur) ** curve
        if trill:
            f = f * (1 + trill * np.sin(2 * np.pi * trate * tt))
        e = np.sin(np.pi * np.minimum(1, tt / dur)) ** 0.6
        ph = 2 * np.pi * np.cumsum(f) / sr
        return amp * e * (np.sin(ph) + 0.12 * np.sin(2 * ph))
    def gap(d):
        return np.zeros(int(d * sr))
    if kind == 0:          # sparrow chirps: quick falling cheeps
        for i in range(r.randint(3, 5)):
            out += [note(r.uniform(0.045, 0.07), r.uniform(4800, 5600), r.uniform(3200, 3800), amp=r.uniform(0.7, 1.0)), gap(r.uniform(0.06, 0.12))]
    elif kind == 1:        # a warbler: a run of varied notes and a trill
        for i in range(7):
            f = r.uniform(2400, 4200)
            out += [note(r.uniform(0.05, 0.11), f, f * r.uniform(0.8, 1.25), trill=0.04, trate=r.uniform(40, 70)), gap(r.uniform(0.02, 0.05))]
        out += [note(0.28, 3800, 3600, trill=0.09, trate=28, amp=0.8)]
    elif kind == 2:        # tit: "tee-chu tee-chu"
        for i in range(3):
            out += [note(0.09, 5000, 5300, amp=0.9), gap(0.02), note(0.12, 3400, 2900, amp=0.8), gap(0.09)]
    else:                  # a pigeon's coo: low, breathy "hoo-hrrroo"
        k = int(0.9 * sr)
        tt = np.arange(k) / sr
        f = 430 + 90 * np.exp(-((tt - 0.12) / 0.08) ** 2) + 60 * np.exp(-((tt - 0.55) / 0.2) ** 2)
        e = (np.exp(-((tt - 0.13) / 0.08) ** 2) + 0.9 * np.exp(-((tt - 0.55) / 0.18) ** 2)) * (1 + 0.4 * np.sin(2 * np.pi * 26 * tt))
        ph = 2 * np.pi * np.cumsum(f) / sr
        v = (np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.1 * np.sin(3 * ph)) * e
        v += lp(r.normal(0, 1, k), sr, 900) * e * 0.15
        out = [v]
    y = np.concatenate(out + [gap(0.05)])
    if kind != 3:
        y = hp(y, sr, 1500)
    return norm(y, 0.85), sr, None


def far_horn():
    """a car horn a few streets away: two honks, dull (high frequencies gone) and a little reverberant"""
    sr = 8000
    r = rng(1001)
    n = int(0.95 * sr)
    t = t_axis(n, sr)
    g = np.zeros(n)
    for a, b in ((0.0, 0.16), (0.24, 0.62)):
        g += ((t >= a) & (t < b)) * 1.0
    g = lp(g, sr, 40)
    y = np.zeros(n)
    for f0, a in ((370, 1.0), (466, 0.8)):
        ph = 2 * np.pi * f0 * t
        y += a * sum(np.sin(k * ph) / k for k in range(1, 9))
    y = lp(y * g, sr, 1600, 2)
    # a short smear of reflections
    ir = r.normal(0, 1, int(0.25 * sr)) * np.exp(-np.arange(int(0.25 * sr)) / sr / 0.07)
    y = y + np.convolve(y, ir)[:n] * 0.08
    return norm(fade_tail(y, sr, 0.1), 0.85), sr, None


def siren():
    """a distant siren: a slow wail up and down, filtered by the distance"""
    sr = 8000
    r = rng(1002)
    n = int(2.4 * sr)
    t = t_axis(n, sr)
    f = 700 + 480 * (0.5 - 0.5 * np.cos(2 * np.pi * t / 1.6))
    ph = 2 * np.pi * np.cumsum(f) / sr
    y = np.sin(ph) + 0.3 * np.sin(2 * ph) + 0.12 * np.sin(3 * ph)
    y = lp(y, sr, 1500) * np.minimum(1, t / 0.4) * np.minimum(1, (t[-1] - t) / 0.6)
    ir = r.normal(0, 1, int(0.4 * sr)) * np.exp(-np.arange(int(0.4 * sr)) / sr / 0.12)
    y = y + np.convolve(y, ir)[:n] * 0.05
    return norm(y, 0.8), sr, None


# ---------------------------------------------------------------------------------------------------- the plane
def jet():
    """a jet engine at cruise power, heard from just behind the cockpit: the turbine's whine (the compressor's blade
    passing: a strong tone with its octave and a few beating partials), the fan's buzz, the exhaust's roar (broadband,
    a mid hump, a hiss on top) and a low rumble. One exactly periodic loop of 1 s (every tone a whole number of
    cycles, the noise shaped over the loop's length: no seam); the game pitches it by the spool (throttle)"""
    sr = 16000
    n = 16000
    r = rng(1102)
    t = t_axis(n, sr)
    y = np.zeros(n)
    # the whine: 2100 Hz, a slow beat against 2103 and 2097 (blade-count partials), its octave, a sub tone
    for f0, a in ((2100, 1.0), (2103, 0.45), (2097, 0.35), (4200, 0.22), (1050, 0.18), (3150, 0.12), (5600, 0.08)):
        y += a * np.sin(2 * np.pi * f0 * t + r.uniform(0, 6.28))
    y *= 0.16 * (1 + 0.15 * np.sin(2 * np.pi * 3 * t))          # a slight pulse (whole cycles of 3 Hz)
    # the fan's buzz: 350 Hz, band-limited saw
    buzz = sum(np.sin(2 * np.pi * 350 * k * t) / k for k in range(1, 12))
    y += 0.05 * buzz
    # the roar: noise shaped over the loop (a hump at 500-900 Hz, a hiss at 3-6 kHz), a low rumble
    def roar(f):
        h = 1.0 / np.sqrt(1 + ((f - 650) / 520.0) ** 2) + 0.35 / np.sqrt(1 + ((f - 4200) / 1500.0) ** 2)
        h += 0.9 / np.sqrt(1 + (f / 90.0) ** 4) * (f > 25)
        return h
    nz = shape_circ(r.normal(0, 1, n), sr, roar)
    nz /= np.max(np.abs(nz)) + 1e-9
    # its crackle: the roar's loudness wobbling fast (a periodic random envelope over the loop)
    env = shape_circ(r.normal(0, 1, n), sr, lambda f: 1.0 / (1 + (f / 30.0) ** 2) * (f > 0.5))
    env = 1 + 0.25 * env / (np.max(np.abs(env)) + 1e-9)
    y += 0.75 * nz * env
    return norm(y, 0.9), sr, (0, n)


def stall():
    """the stall warning: a steady electronic horn, 1100 Hz with a little buzz, pulsing 5 times a second"""
    sr = 16000
    n = 3200                          # 0.2 s: one pulse (on 0.12 s), whole cycles of 1100 Hz (220 of them)
    t = t_axis(n, sr)
    ph = 2 * np.pi * 1100 * t
    y = np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.18 * np.sin(3 * ph)
    on = int(0.12 * sr)
    env = np.zeros(n)
    env[:on] = np.minimum(1, np.minimum(np.arange(on) / 80.0, (on - np.arange(on)) / 160.0))
    return norm(y * env, 0.8), sr, (0, n)


def boom():
    """the jet blowing up: a white-hot crack, the blast's deep thump rolling off (a falling sub tone, a long low
    rumble with slow swells), the fireball's roar (broadband, rushing in and fading), a crackle of popping fuel, the
    wreck's metal clanging and its pieces rattling down for two seconds. 3.4 s, a one-shot"""
    sr = 11200
    r = rng(1201)
    n = int(3.4 * sr)
    t = t_axis(n, sr)
    # the crack: a short burst of bright noise, then the shock's thump (a sweep from 150 down to 32 Hz)
    crack = hp(r.normal(0, 1, n), sr, 900) * np.exp(-t / 0.018) * 1.4
    thump = np.sin(2 * np.pi * np.cumsum(120 * np.exp(-t / 0.09) + 32) / sr) * np.exp(-t / 0.55) * 1.6
    # the rumble: low noise, swelling twice as the fireball rolls
    swell = 0.55 + 0.45 * smooth_noise(n, sr, 3.0, r, 0, 1)
    rumble = lp(r.normal(0, 1, n), sr, 160, 4) * np.exp(-t / 1.1) * swell * 7.0
    # the roar: mid noise, rushing in over 80 ms
    roar = bp(r.normal(0, 1, n), sr, 200, 2600) * env_ad(n, sr, 0.08, 0.7) * (0.6 + 0.4 * swell) * 0.9
    # the crackle: sparse sharp pops, thinning out
    crk = np.zeros(n)
    for _ in range(140):
        at = 0.05 + r.exponential(0.7)
        i = int(at * sr)
        k = int(0.012 * sr)
        if i + k >= n:
            continue
        crk[i:i + k] += hp(r.normal(0, 1, k), sr, 1200) * np.exp(-np.arange(k) / sr / 0.003) * r.uniform(0.2, 0.8)
    crk *= np.exp(-t / 1.4) * 0.7
    # the metal: inharmonic panel modes ringing off the blast, then pieces landing (clanks + small pings)
    metal = np.zeros(n)
    for f0 in (233, 371, 589, 811, 1207, 1630):
        metal += damped(n, sr, f0 * r.uniform(0.97, 1.03), r.uniform(0.15, 0.5), r.uniform(0, 6)) * r.uniform(0.15, 0.4)
    metal *= 0.35
    deb = np.zeros(n)
    for _ in range(46):
        at = 0.45 + r.uniform(0, 1.9) ** 1.3
        i = int(at * sr)
        k = int(0.09 * sr)
        if i + k >= n:
            continue
        kk = np.arange(k)
        f0 = r.uniform(700, 3800)
        hit = np.sin(2 * np.pi * f0 * kk / sr) + 0.6 * np.sin(2 * np.pi * f0 * 1.47 * kk / sr)
        hit += lp(r.normal(0, 1, k), sr, 2500) * 0.8
        deb[i:i + k] += hit * np.exp(-kk / sr / r.uniform(0.01, 0.04)) * r.uniform(0.08, 0.35) * np.exp(-(at - 0.45) / 1.6)
    y = crack + thump + rumble + roar + crk + metal + deb
    y = np.tanh(y * 0.9) / 0.9         # a little grit: the blast is loud
    return norm(fade_tail(y, sr, 0.8), 0.97), sr, None


def fire():
    """the wreck burning: a low roar of flame (noise shaped over the loop: a hump at 150-400 Hz, a soft hiss), its
    loudness flickering, and the crackle of burning bits. One exactly periodic loop of 1 s"""
    sr = 8000
    n = 8000
    r = rng(1202)
    nz = shape_circ(r.normal(0, 1, n), sr, lambda f: (1.0 / np.sqrt(1 + ((f - 260) / 220.0) ** 2)
                                                         + 0.18 / np.sqrt(1 + ((f - 2200) / 900.0) ** 2)) * (f > 30))
    nz /= np.max(np.abs(nz)) + 1e-9
    flick = shape_circ(r.normal(0, 1, n), sr, lambda f: 1.0 / (1 + (f / 6.0) ** 2) * (f > 0.5))
    flick = 1 + 0.35 * flick / (np.max(np.abs(flick)) + 1e-9)
    y = nz * flick
    crk = np.zeros(n)
    for _ in range(22):
        i = r.randint(0, n)
        k = int(0.01 * sr)
        pop_ = hp(r.normal(0, 1, k), sr, 900) * np.exp(-np.arange(k) / sr / 0.0025) * r.uniform(0.3, 1.0)
        idx = (i + np.arange(k)) % n          # wrapping round the loop: no seam
        crk[idx] += pop_
    y += 0.55 * crk
    return norm(y, 0.9), sr, (0, n)


# ---------------------------------------------------------------------------------------------------- the punches
# (seed, the thump's start and end Hz, its decay s and level, the meat's decay scale, the crack's level, the crunch's
#  level and crackles, length s, drive)
PUNCHES = {
    "jab":  (1301, 150.0, 82.0, 0.030, 0.50, 0.85, 1.00, 0.45, 10, 0.26, 2.6),
    "hook": (1302, 135.0, 72.0, 0.040, 0.65, 1.00, 1.05, 0.75, 16, 0.30, 3.0),
    "kick": (1303, 120.0, 60.0, 0.060, 0.95, 1.30, 0.95, 1.00, 24, 0.38, 3.4),
    "plane": (1304, 104.0, 44.0, 0.110, 1.30, 1.75, 0.90, 1.35, 38, 0.60, 3.9),   # (splat(): the jet's body hit)
}


def punch(kind):
    """a fist (or a foot) landing on a body, the way films make it sound (docs/knowledge/engineering/sound.md "The
    punch"). Not a boom and not a slap: the weight sits in the 150-600 Hz "meat", whose brightness falls from ~4 kHz
    to ~150 Hz in a few tens of ms (noise bands with staggered decays: the thwack); a cluster of short damped modes
    (flesh and bone, 165-610 Hz, detuned per blow); a short body thump (a sine falling ~140 -> 70 Hz); the knuckles'
    crack (1.7-5.5 kHz, 2 ms, its tiny second smack 4.5 ms later); a crunch (sparse 1.5-5.5 kHz crackles in the
    first ~45 ms); all driven hard into tanh (dense: the crest ~18 dB) and given a tiny dull room (three early
    reflections). Jab, hook, kick: lighter to heavier (more thump, longer meat, more crunch). 0.26-0.38 s."""
    seed, f0, f1, tdec, tlev, ms, wc, wk, nk, secs, drive = PUNCHES[kind]
    sr = 22050
    r = rng(seed)
    n = int(secs * sr)
    t = t_axis(n, sr)
    edge = np.minimum(1.0, t / 0.0007)
    # the meat: noise whose brightness falls fast (bands with staggered decays: a sweep from 4 kHz down to 150 Hz)
    meat = np.zeros(n)
    for lo, hi, dec, g in ((2200, 5000, 0.004, 0.55), (1000, 2200, 0.010, 1.4), (450, 1000, 0.018, 1.7),
                           (200, 450, 0.026, 1.7), (90, 200, 0.040, 0.55)):
        meat += bp(r.normal(0, 1, n), sr, lo, hi, 2) * np.exp(-t / (dec * ms)) * g
    meat *= edge
    # flesh and bone: short damped modes, a little detuned per blow (short: longer ones ring like a drum)
    modes = np.zeros(n)
    for f, d, g in ((165, 0.020, 1.0), (228, 0.016, 0.8), (317, 0.012, 0.65), (446, 0.009, 0.5), (610, 0.006, 0.4)):
        modes += damped(n, sr, f * r.uniform(0.94, 1.06), d * ms, r.uniform(0, 6.28)) * g
    modes *= edge * 1.1
    # the body thump: a sine falling f0 -> f1 (most of the fall in 25 ms), short
    f = f1 + (f0 - f1) * np.exp(-t / 0.025)
    thump = np.sin(2 * np.pi * np.cumsum(f) / sr) * np.minimum(1.0, t / 0.002) * np.exp(-t / tdec) * tlev
    # the crack: the knuckles on skin, a hard-edged 1.7-5.5 kHz click and its tiny second smack
    cr = bp(r.normal(0, 1, n), sr, 1700, 5500, 2)
    crack = cr * (np.exp(-t / 0.0022) + 0.4 * np.exp(-np.maximum(0, t - 0.0045) / 0.003) * (t > 0.0045)) * 3.2 * wc
    # the crunch: sparse crackles in the first ~45 ms
    crunch = np.zeros(n)
    k = int(0.003 * sr)
    for _ in range(nk):
        i = int(r.exponential(0.014) * sr) + int(0.002 * sr)
        if i + k >= n:
            continue
        crunch[i:i + k] += bp(r.normal(0, 1, k), sr, 1500, 5500) * np.exp(-np.arange(k) / sr / 0.0009) * r.uniform(0.3, 1.0)
    crunch *= wk * 0.9
    y = meat + modes + thump + crack + crunch
    y /= np.max(np.abs(y))
    y = np.tanh(y * drive) / np.tanh(drive)          # (driven: dense and hard)
    room = np.zeros(n)                               # (a street, not a void: three dull early reflections)
    for dl, g in ((0.011, 0.16), (0.023, 0.10), (0.037, 0.06)):
        d = int(dl * sr)
        room[d:] += y[:-d] * g
    y = hp(y + lp(room, sr, 1800), sr, 45)
    return norm(fade_tail(y, sr, 0.06), 0.97), sr, None


def splat():
    """a body struck by the jet, or thrown by its crash's blast (e64_sound_impact; docs/knowledge/engineering/sound.md
    "The jet's hit"): the heaviest punch (punch("plane"): a deeper, longer body thump, more meat and crunch) under a
    hollow knock of the airframe (damped modes 290-1450 Hz, ~60 ms) and a wet splat (400-2600 Hz noise, ragged,
    ~50 ms), driven together: a crunch that sits over the jet's roar. ~0.6 s."""
    x, sr, _ = punch("plane")
    n = len(x)
    t = t_axis(n, sr)
    r = rng(1305)
    metal = np.zeros(n)
    for f, d, g in ((290, 0.070, 1.0), (515, 0.055, 0.8), (780, 0.045, 0.6), (1130, 0.032, 0.45), (1450, 0.025, 0.3)):
        metal += damped(n, sr, f * r.uniform(0.97, 1.03), d, r.uniform(0, 6.28)) * g
    metal *= np.minimum(1.0, t / 0.001) * 0.32
    wet = bp(r.normal(0, 1, n), sr, 400, 2600, 2)
    wet *= (0.55 + 0.45 * np.abs(np.sin(2 * np.pi * 41 * t))) * np.exp(-np.maximum(0, t - 0.006) / 0.05) * (t > 0.006) * 0.9
    y = x + metal + wet
    y /= np.max(np.abs(y))
    y = np.tanh(y * 2.2) / np.tanh(2.2)
    y = hp(y, sr, 40)
    return norm(fade_tail(y, sr, 0.08), 0.97), sr, None


# ---------------------------------------------------------------------------------------------------- the townspeople
# Not synthesised here: their cries are TTS voices designed from text (no recording, no cloning), made into WAVs by
# base/tools/voices/make_people.py (docs/knowledge/engineering/voices.md "The townspeople"); this only puts them in
# the bank, after the punches, in e64_sound.h's order (E64_SND_PEOPLE + voice * E64_CRIES + cry).
PEOPLE_VOICES = ["man_a", "man_b", "woman_a", "woman_b"]
PEOPLE_CRIES = ["ow", "ugh", "agh", "down", "scream", "help"]
PEOPLE_DIR = os.path.join(HERE, "voices", "people", "ship")
PEOPLE_H = os.path.join(BASE, "src", "earth64", "e64_people.h")


def people(voice, cry):
    import wave
    with wave.open(os.path.join(PEOPLE_DIR, "%s_%s.wav" % (voice, cry))) as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float64) / 32768.0
    return x, sr, None


def write_people_h():
    """the cries' lengths in game frames (e64_sound.c holds a voice's channel that long)"""
    import wave
    fr = []
    for v in PEOPLE_VOICES:
        for c in PEOPLE_CRIES:
            with wave.open(os.path.join(PEOPLE_DIR, "%s_%s.wav" % (v, c))) as w:
                fr.append(int(np.ceil(w.getnframes() / w.getframerate() * 30)))
    with open(PEOPLE_H, "w") as f:
        f.write("/* generated by base/tools/synth_sounds.py: the townspeople's cries' lengths in frames (30 a second),\n"
                "   voice-major (E64_SND_PEOPLE + voice * E64_CRIES + cry) */\n")
        f.write("static const u8 sPeopleFrames[%d] = { %s };\n" % (len(fr), ", ".join(str(v) for v in fr)))


# ---------------------------------------------------------------------------------------------------- the bank
# (name, generator, release_rate): the order is the bank's instrument list (00_sound_player.s chan_setinstr)
SOUNDS = [
    ("engine_lo", engine_lo, 220),
    ("engine_hi", engine_hi, 220),
    ("squeal", squeal, 200),
    ("road", road, 200),
    ("traffic", traffic, 160),
    ("park", park, 160),
    ("water", water, 160),
    ("wind", wind, 160),
    ("door_open", door_open, 200),
    ("door_close", door_close, 200),
    ("starter", starter, 200),
    ("crash", crash, 200),
    ("pop", pop, 220),
    ("horn", horn, 250),
    ("bird_sparrow", lambda: bird(0), 200),
    ("bird_warbler", lambda: bird(1), 200),
    ("bird_tit", lambda: bird(2), 200),
    ("pigeon", lambda: bird(3), 200),
    ("far_horn", far_horn, 200),
    ("siren", siren, 200),
    ("jet", jet, 220),
    ("stall", stall, 250),
    ("boom", boom, 220),
    ("fire", fire, 200),
    ("punch_jab", lambda: punch("jab"), 220),
    ("punch_hook", lambda: punch("hook"), 220),
    ("punch_kick", lambda: punch("kick"), 220),
] + [("people_%s_%s" % (v, c), (lambda v=v, c=c: people(v, c)), 220) for v in PEOPLE_VOICES for c in PEOPLE_CRIES]
JET_HIT_SOUNDS = [("splat", splat, 220)]   # (after the sword fight's: E64_SND_SPLAT)


DUEL_H = os.path.join(BASE, "src", "earth64", "e64_duel.h")


def frame_peaks(x, sr):
    """each game frame's (1/30 s) peak, x 255 of full scale, rounded up (e64_sound.c's pool limiter adds them up)"""
    n = max(1, int(np.ceil(len(x) / sr * 30)))
    return [int(min(255, np.ceil(255 * float(np.max(np.abs(x[int(i * sr / 30):int((i + 1) * sr / 30)])))))) if
            int(i * sr / 30) < len(x) else 0 for i in range(n)]


def write_duel_h(frames, envs, people_at):
    """the sword fight's one-shots' lengths in game frames (e64_sound.c holds a pool voice that long, at pitch 1), and
    the pool's sounds' peak envelopes: the duel's samples, then the townspeople's cries (E64_SND_PEOPLE on)"""
    at, flat = [], []
    for e in envs:
        at.append(len(flat))
        flat += e
    at.append(len(flat))
    with open(DUEL_H, "w") as f:
        f.write("/* generated by base/tools/synth_sounds.py: the sword fight's samples' lengths in frames (30 a second),\n"
                "   E64_SND_DUEL on (base/tools/synth_duel.py DUEL_SOUNDS' order) */\n")
        f.write("static const u8 sDuelFrames[%d] = { %s };\n" % (len(frames), ", ".join(str(v) for v in frames)))
        f.write("/* the pool's sounds' peaks per frame (x 255 of full scale): the duel's (E64_SND_DUEL on), then the\n"
                "   townspeople's cries (E64_SND_PEOPLE on); sound k's frames are sEnv[sEnvAt[k] .. sEnvAt[k + 1]) (a\n"
                "   loop: one, its peak) */\n")
        f.write("#define E64_ENV_SOUNDS %d\n" % len(envs))
        f.write("#define E64_ENV_PEOPLE %d   /* the townspeople's first (after the duel's and the jet's hit) */\n" % people_at)
        f.write("static const u16 sEnvAt[%d] = { %s };\n" % (len(at), ", ".join(str(v) for v in at)))
        f.write("static const u8 sEnv[%d] = {\n" % len(flat))
        for i in range(0, len(flat), 24):
            f.write("    %s,\n" % ", ".join(str(v) for v in flat[i:i + 24]))
        f.write("};\n")


def main():
    # the sword fight's (base/tools/synth_duel.py), after the townspeople: E64_SND_DUEL on
    from synth_duel import DUEL_SOUNDS
    sounds = SOUNDS + DUEL_SOUNDS + JET_HIT_SOUNDS
    duel_frames, duel_env, people_env = [], [], []
    preview = None
    if "--preview" in sys.argv:
        preview = sys.argv[sys.argv.index("--preview") + 1]
        os.makedirs(preview, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith(".aiff"):
            os.remove(os.path.join(OUT, f))
    insts, names, total = {}, [], 0
    for i, (name, gen, rel) in enumerate(sounds):
        x, sr, loop = gen()
        if i >= len(SOUNDS):
            duel_frames.append(int(np.ceil(len(x) / sr * 30)) if loop is None else 0)
            duel_env.append(frame_peaks(x, sr) if loop is None else [frame_peaks(x, sr)[0] and max(frame_peaks(x, sr))])
        elif name.startswith("people_"):
            people_env.append(frame_peaks(x, sr))
        if loop is None:
            x = pad16(x)
        else:
            assert loop[1] == len(x) and loop[1] % 16 == 0 and loop[0] % 16 == 0, (name, loop, len(x))
        fn = "%02X_%s" % (i, name)
        write_aiff(os.path.join(OUT, fn + ".aiff"), x, sr, loop)
        adpcm = len(x) // 16 * 9
        total += adpcm
        print("%-14s %5d Hz %6.2f s %s ~%5.1f KB ADPCM" % (name, sr, len(x) / sr, "loop" if loop else "    ", adpcm / 1024.0))
        insts["inst_" + name] = {"release_rate": rel, "envelope": "flat", "sound": fn}
        names.append("inst_" + name)
        if preview:
            y = np.concatenate([x[:loop[0]]] + [x[loop[0]:loop[1]]] * max(1, int(3 * sr / (loop[1] - loop[0])))) if loop else x
            write_wav(os.path.join(preview, name + ".wav"), y, sr)
    print("total ~%.1f KB ADPCM in the ROM" % (total / 1024.0))
    write_people_h()
    write_duel_h(duel_frames, duel_env + people_env, len(duel_env))
    bank = {
        "date": "2026-12-07",
        "sample_bank": "sfx_e64",
        "envelopes": {"flat": [[1, 32700], [32700, 32700], "hang"]},
        "instruments": insts,
        "instrument_list": names,
    }
    os.makedirs(os.path.dirname(BANK), exist_ok=True)
    with open(BANK, "w") as f:
        json.dump(bank, f, indent=4)
        f.write("\n")


if __name__ == "__main__":
    main()
