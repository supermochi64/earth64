#!/usr/bin/env python3
"""The party duel's sound (docs/knowledge/engineering/sound.md "The party duel"): the duel played through twice side by
side and recorded through the dumpaudio plugin (tests/n64/emu/party_sfx.py) -- once with the fight's music (every
event's sound, the strikes standing over the music; OUTDIR/duel_audio.wav, events.txt) and once with the music muted
(a transient in the recording at every sound the game logged; OUTDIR/solo/). The two runs are deterministic (the same
events in the same frames), so the solo recording is each sound alone and mix minus solo the music under it: every
strike's loudest 30 ms must stand well over the music playing in that moment (ducked, see sound.md). A third run
plays the party's intro (the duel's skip it) for the guests drawing their sabres (OUTDIR/intro/). No run may clip.

usage: test_temple_sfx.py [ROM] [OUTDIR]   (ROM default out/roms/lsj.z64: a map ROM with the lsj_temple landmark)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "temple_sfx")
os.makedirs(out, exist_ok=True)
script = os.path.join(ROOT, "tests", "n64", "emu", "party_sfx.py")
runs = []
for name, extra in (("mix", []), ("solo", ["--solo"]), ("intro", ["--intro"])):
    env = dict(os.environ)
    env.pop("E64_FAST", None)       # (it skips the audio lists: nothing to record)
    if env.get("M64_WORK"):
        env["M64_WORK"] = env["M64_WORK"] + "_" + name
    d = out if name == "mix" else os.path.join(out, name)
    runs.append((name, subprocess.Popen([sys.executable, script, rom, d] + extra, env=env, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, text=True)))
ok = True
for name, p in runs:
    txt, _ = p.communicate(timeout=1500)
    open(os.path.join(out, "%s.log" % name), "w").write(txt)
    for ln in txt.splitlines():
        if ln.startswith(("PASS ", "FAIL ")):
            print("%s [%s] %s" % (ln[:4], name, ln[5:]))
        elif ln.startswith(("duel:", "music bed", "counts")):
            print("  [%s] %s" % (name, ln))
    ok &= "RESULT PASS" in txt


def compare():
    """each strike's effect (the solo run) against the music under it (the mix's power minus the solo's)"""
    import json
    import math
    import wave
    import numpy as np

    def load(d):
        w = wave.open(os.path.join(d, "duel_audio.wav"))
        a = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()).astype(np.float64).mean(1)
        return a / 32768.0, w.getframerate(), sorted(json.load(open(os.path.join(d, "events.json")))["events"],
                                                     key=lambda e: e["at"])
    xm, rate, em = load(out)
    xs, _, es = load(os.path.join(out, "solo"))
    same = len(em) == len(es) and all((a["frame"], a["event"]) == (b["frame"], b["event"]) for a, b in zip(em, es))
    print("%s [cmp] the two runs played the same events in the same frames (%d, %d)" % ("PASS" if same else "FAIL", len(em), len(es)))
    if not same:
        return False
    W = int(0.03 * rate)
    pm = np.convolve(xm * xm, np.ones(W) / W, mode="same")
    ps = np.convolve(xs * xs, np.ones(W) / W, mode="same")
    db = lambda p: 10 * math.log10(p + 1e-12)
    by = {}
    for a, b in zip(em, es):
        if a["event"] in ("scrape", "draw", "ring"):
            continue
        i, j = int(a["rel"] * rate), int(b["rel"] * rate)
        lo, hi = j + int(0.03 * rate), j + int(0.30 * rate)
        if hi >= len(ps) or i + (hi - j) + W >= len(pm):
            continue
        k = lo + int(np.argmax(ps[lo:hi]))      # the effect's loudest 30 ms
        km = i + (k - j)
        eff, mix = float(ps[k]), float(np.max(pm[km - W:km + W]))
        by.setdefault(a["event"], []).append(db(eff) - db(max(mix - eff, eff * 1e-4)))   # (capped at +40 dB: the music nil under it)
    good = True
    for ev, v in sorted(by.items()):
        print("  [cmp] %-6s n=%3d  effect over the music under it: median %+5.1f dB, min %+5.1f" % (ev, len(v), float(np.median(v)), min(v)))
    imp = [d for ev in ("flesh", "kill", "clash", "parry", "hurt", "crack") for d in by.get(ev, [])]
    med = float(np.median(imp)) if imp else -99
    share = sum(d >= 3.0 for d in imp) / max(1, len(imp))
    good &= len(imp) > 20 and med >= 10.0
    print("%s [cmp] the impacts stand over the music under them (median %+.1f dB >= +10)" % ("PASS" if len(imp) > 20 and med >= 10.0 else "FAIL", med))
    good &= share >= 0.9
    print("%s [cmp] (nearly) no impact buried: %.0f%% of %d >= +3 dB (>= 90%%)" % ("PASS" if share >= 0.9 else "FAIL", 100 * share, len(imp)))
    weak = [ev for ev, v in by.items() if ev != "cry" and len(v) >= 2 and float(np.median(v)) < 4.0]
    good &= not weak
    print("%s [cmp] every kind of sound reads over the music (each median >= +4 dB) %s" % ("FAIL" if weak else "PASS", weak or ""))
    return good


if ok:
    try:
        ok &= compare()
    except Exception as ex:     # (a missing recording: the runs above failed already)
        print("FAIL [cmp] %r" % ex)
        ok = False
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
