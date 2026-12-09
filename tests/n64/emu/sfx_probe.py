#!/usr/bin/env python3
"""A catalogue of SM64 sound effects as the game plays them (to pick the temple's sounds by ear-free measurement):
each sound is asked for (written into audio/external.c's request ring, at gGlobalSoundSource: the camera, no distance
loss) on the map with the music muted; per sound its onset (frames until a note sounds), how long its bank's channel
holds it, its notes' gain and, recorded (dumpaudio), its peak / RMS over 300 ms and its length to -40 dB.
Continuous sounds (no SOUND_DISCRETE) are asked for every frame for --hold frames.

   python3 tests/n64/emu/sfx_probe.py ROM OUT NAME[,NAME...] [--hold 30] [--record]
   NAME: a sounds.h name without SOUND_ (OBJ2_BOWSER_ROAR) or bits (0x90040080)."""
import json
import math
import os
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
ROM, OUT, LIST = sys.argv[1], sys.argv[2], sys.argv[3]
HOLD = int(sys.argv[sys.argv.index("--hold") + 1]) if "--hold" in sys.argv else 30
RECORD = "--record" in sys.argv
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_probe.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402

BITS = {}
for ln in open(os.path.join(E.OUT, "base", "sm64", "include", "sounds.h")):
    if ln.startswith("#define SOUND_") and "/* 0x" in ln:
        BITS.setdefault(ln.split()[1][6:], int(ln.split("/* ")[1].split()[0], 16))
sounds = [(n, int(n, 16) if n.startswith("0x") else BITS[n]) for n in LIST.split(",")]
log = []


def gain(h, bank):
    P = h.syms["gSequencePlayers"]
    ch = h.u32(P + 0x140 * 2 + 0x2C + 4 * bank)
    notes, g, n = h.u32(h.syms["gNotes"]), 0, 0
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        na = notes + 0xC0 * i
        layer = h.u32(na + 0x2C)
        if h.u8(na) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) == ch:
            g = max(g, h.u16(na + 0x3C), h.u16(na + 0x3E))
            n += 1
    return g, n


def ask(h, bits):
    c = h.u8(h.syms["sSoundRequestCount"])
    a = h.syms["sSoundRequests"] + 8 * c
    h.w32(a, bits | 1)    # (SOUND_STATUS_WAITING: sounds.h comments leave it out)
    h.w32(a + 4, h.syms["gGlobalSoundSource"])
    h.w8(h.syms["sSoundRequestCount"], (c + 1) & 0xFF)


def script(h):
    yield from E.boot_to_map(h)
    yield 60
    P = h.syms["gSequencePlayers"]
    for name, bits in sounds:
        for _ in range(30):     # (quiet first)
            h.wf32(P + 0x18, 0.0)
            yield 1
        bank, sid = bits >> 28, (bits >> 16) & 0xFF
        rec = dict(name=name, bits="%08x" % bits, start=os.path.getsize(RAW) if RECORD and os.path.exists(RAW) else 0)
        onset, hold, peak, voices, frames = None, 0, 0, 0, []
        for f in range(150):
            h.wf32(P + 0x18, 0.0)
            if f == 0 or (not bits & 0x80 and f < HOLD):
                ask(h, bits)
            yield 1
            g, n = gain(h, bank)
            idx = h.u8(h.syms["sCurrentSound"] + bank)
            cur = -1
            if idx != 0xFF:
                e = h.syms["sSoundBanks"] + (bank * 40 + idx) * 0x1C
                cur = (h.u32(e + 0x14) >> 16) & 0xFF if h.u8(e + 0x18) == 2 else -1
            if cur == sid:
                hold += 1
            if g > 0 and onset is None:
                onset = f
            peak, voices = max(peak, g), max(voices, n)
            frames.append(g)
        last = max((i for i, g in enumerate(frames) if g > 0), default=-1)
        rec.update(onset=onset, hold=hold, gain=peak, voices=voices, sounding=last + 1 - (onset or 0) if onset is not None else 0,
                   end=os.path.getsize(RAW) if RECORD and os.path.exists(RAW) else 0)
        log.append(rec)
        print("%-34s onset %s hold %3d gain %5d voices %d sounding %d frames" % (name, onset, hold, peak, voices, rec["sounding"]), flush=True)


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)
if RECORD and os.path.exists(RAW):
    import numpy as np
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    raw = open(RAW, "rb").read()
    for r in log:
        x = np.frombuffer(raw[r["start"] - r["start"] % 4:r["end"] - r["end"] % 4], "<i2").astype(float).reshape(-1, 2).mean(axis=1) / 32768
        if len(x) == 0:
            continue
        blk = int(rate * 0.02)
        lv = [float(np.sqrt(np.mean(x[i:i + blk] ** 2))) for i in range(0, len(x) - blk, blk)]
        on = next((i for i, v in enumerate(lv) if v > 10 ** (-50 / 20)), None)
        if on is None:
            r.update(wav_onset_ms=None)
            continue
        pk = max(lv)
        lastl = max(i for i, v in enumerate(lv) if v > pk * 10 ** (-30 / 20))
        seg = x[on * blk:on * blk + int(0.3 * rate)]
        r.update(wav_onset_ms=on * 20, wav_len_ms=(lastl - on + 1) * 20, peak_db=round(20 * math.log10(max(1e-6, float(np.max(np.abs(x))))), 1),
                 rms300_db=round(20 * math.log10(max(1e-6, float(np.sqrt(np.mean(seg ** 2))))), 1))
        print("%-34s wav: onset %4d ms  length %5d ms (to -30 dB)  peak %6.1f dBFS  rms(300 ms) %6.1f dBFS" % (
            r["name"], r["wav_onset_ms"], r["wav_len_ms"], r["peak_db"], r["rms300_db"]))
    os.remove(RAW)
json.dump(log, open(os.path.join(OUT, "sfx_probe.json"), "w"), indent=1)
