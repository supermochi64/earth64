#!/usr/bin/env python3
"""The stems of tests/n64/emu/temple_sfx.py --record: three runs of the same play (frame-identical: the same inputs),
one full (OUT_MIX), one with the music muted (OUT_SFX: the effects alone, --mute music), one with the effects muted
(OUT_MUS: --mute sfx). For each sound request: the effects' level in the 300 ms after it against the music's in the same
window (dB), and the full mix's quiet stretches and clipping. Needs numpy.

   python3 tests/n64/emu/temple_sfx_stems.py OUT_MIX OUT_SFX OUT_MUS [--from EVENT] [--to EVENT] [--grep NAME] [--json OUT]"""
import json
import math
import os
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import temple_sfx_check as C  # noqa: E402


def load(d):
    with wave.open(os.path.join(d, "temple_sfx.wav")) as w:
        rate, n = w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float64).reshape(-1, 2) / 32768.0
    j = json.load(open(os.path.join(d, "temple_sfx.json")))
    start = json.load(open(os.path.join(d, "temple_sfx_wav.json")))["start"]
    off = [(s - start) // 4 for s in j["sizes"]]
    return rate, x, off, j


def db(v):
    return 20 * math.log10(max(v, 1e-6))


def rms(x):
    return float(np.sqrt(np.mean(x * x))) if len(x) else 0.0


def main():
    a = [v for v in sys.argv[1:] if not v.startswith("--")]
    opt = lambda k, d=None: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d   # noqa: E731
    mix, sfx, mus = (load(d) for d in a[:3])
    rate, xm, off, j = mix
    xs, xu = sfx[1], mus[1]
    rep = C.Rep(os.path.join(a[0], "temple_sfx.json"))
    ev = dict((n, f) for f, n in j["events"])
    f0 = ev.get(opt("--from"), 0) if opt("--from") else 0
    f1 = ev.get(opt("--to"), len(off) - 1) if opt("--to") else len(off) - 1
    grep = opt("--grep")
    win = int(0.3 * rate)
    rows = []
    for r, fa in zip(rep.reqs, rep.fate):
        f = r[0]
        if f < f0 or f > f1 or f >= len(off):
            continue
        name = rep.name(r[1])
        if grep and grep not in name:
            continue
        s = off[f]
        pre = rms(xs[max(0, s - win // 2):s].mean(axis=1))
        e = rms(xs[s:s + win].mean(axis=1))
        m = rms(xu[s:s + win].mean(axis=1))
        rows.append(dict(f=f, name=name, label=r[4], src=r[2], dist=r[3], sfx=round(db(e), 1), pre=round(db(pre), 1),
                         music=round(db(m), 1), snr=round(db(e) - db(m), 1), ram=fa))
        print("f%5d %-7s %-32s %-6s d%5d  sfx %6.1f dB (before %6.1f)  music %6.1f  snr %+5.1f  ram: %s" % (
            f, r[4], name, r[2], r[3], db(e), db(pre), db(m), db(e) - db(m), "ok" if fa["ok"] else fa["why"]))
    # the full mix: quiet stretches (100 ms blocks under -45 dBFS), clipping, levels per section
    blk = int(0.1 * rate)
    mono = xm[off[f0]:off[f1]].mean(axis=1)
    lv = [db(rms(mono[i:i + blk])) for i in range(0, len(mono) - blk, blk)]
    quiet, run = [], 0
    for i, v in enumerate(lv + [0]):
        if v < -45:
            run += 1
        else:
            if run >= 5:
                t = off[f0] / rate + (i - run) * 0.1
                fr = min(range(len(off)), key=lambda g: abs(off[g] - t * rate))
                quiet.append((round(run * 0.1, 1), fr))
            run = 0
    clip = int(np.sum(np.abs(xm[off[f0]:off[f1]]) >= 0.999))
    print("quiet stretches (s, frame) under -45 dBFS, >= 0.5 s:", quiet)
    print("clipped samples:", clip, " peak %.1f dBFS" % db(float(np.max(np.abs(xm[off[f0]:off[f1]])))))
    names = sorted(set(n for _, n in j["events"] if n in ("stair", "pit", "intro", "fight", "final_blow", "tapes", "tapes_taken", "island", "end")),
                   key=lambda n: ev[n])
    for p, q in zip(names, names[1:]):
        if ev[q] >= len(off):
            continue
        seg = xm[off[ev[p]]:off[ev[q]]].mean(axis=1)
        print("  %-12s %5.1f s  rms %6.1f dBFS  music %6.1f  sfx %6.1f" % (p, len(seg) / rate, db(rms(seg)),
              db(rms(xu[off[ev[p]]:off[ev[q]]].mean(axis=1))), db(rms(xs[off[ev[p]]:off[ev[q]]].mean(axis=1)))))
    if opt("--json"):
        json.dump(dict(rows=rows, quiet=quiet, clip=clip), open(opt("--json"), "w"), indent=0)


if __name__ == "__main__":
    main()
