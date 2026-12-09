#!/usr/bin/env python3
"""The open world's pedestrian kills, heard (docs/knowledge/engineering/sound.md "Pedestrian hits on the map"): every
way of hurting the townspeople played through twice side by side on a city map and recorded through the dumpaudio
plugin (tests/n64/emu/ped_sfx.py) -- once with the map's music (OUTDIR/ped_audio.wav, events.txt) and once with the
music muted (OUTDIR/solo/). The runs are deterministic (the same hits in the same frames), so the solo recording is the
effects alone and mix minus solo the music under them.

Fails if any kind of hit is silent or buried: per hit frame its sound's loudest 30 ms (30..400 ms after the frame)
against the music playing under it -- the median of every kind (the fists' hit, kill and slam; the katana's cut,
combo, lunge, dash and spin; the shotgun's hits and kills close and far and the blast into three; the car's bump and
run through three) >= +6 dB, no single hit under +3 dB; each hit got its impact, each knock-down / kill its cry and
its fall (the sound's log); no pile-up clips the mixer.

usage: test_ped_sfx.py [ROM] [OUTDIR] [--city CITYROM] [--analyse]   (ROM: the suite's test map, unused -- the city
       is out/roms/manhattan_ped.z64, made from out/scenes/manhattan_midtown by tests/base/gencache.py on this base, or
       --city's; --analyse: only measure OUTDIR's two runs again)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--city"]
city = sys.argv[sys.argv.index("--city") + 1] if "--city" in sys.argv else None
rom = city or os.path.join(ROOT, "out", "roms", "manhattan_ped.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "ped_sfx")
ANALYSE = "--analyse" in sys.argv
os.makedirs(out, exist_ok=True)
ok = True
if not ANALYSE:
    if city is None:
        import gencache
        usa = os.environ["E64_ROM"]
        g_ok, g_msg = gencache.rom(os.path.join(ROOT, "out", "scenes", "manhattan_midtown"), rom, usa)
        print("%s the city map (Manhattan midtown) %s" % ("PASS" if g_ok else "FAIL", g_msg), flush=True)
        if not g_ok:
            print("RESULT FAIL")
            sys.exit(1)
    script = os.path.join(ROOT, "tests", "n64", "emu", "ped_sfx.py")
    runs = []
    for name, extra in (("mix", []), ("solo", ["--solo"])):
        env = dict(os.environ)
        env.pop("E64_FAST", None)       # (it skips the audio lists: nothing to record)
        if env.get("M64_WORK"):
            env["M64_WORK"] = env["M64_WORK"] + "_" + name
        d = out if name == "mix" else os.path.join(out, "solo")
        runs.append((name, subprocess.Popen([sys.executable, script, rom, d] + extra, env=env, stdout=subprocess.PIPE,
                                            stderr=subprocess.STDOUT, text=True)))
    for name, p in runs:
        txt, _ = p.communicate(timeout=1500)
        open(os.path.join(out, "%s.log" % name), "w").write(txt)
        for ln in txt.splitlines():
            if ln.startswith(("PASS ", "FAIL ")):
                print("%s [%s] %s" % (ln[:4], name, ln[5:]))
            elif ln.startswith(("counts", "recording")):
                print("  [%s] %s" % (name, ln))
        ok &= "RESULT PASS" in txt

# what each scene's hits must have: the impact (the sound's log, in the hit's frame or the next two), a cry (a person's
# voice within 6 frames; kills and knock-downs), a fall (a body's, within 40 frames; kills and knock-downs)
IMPACT = {"flesh", "kill", "punch", "thud"}
GROUPS = {"fists": ("fist_hit", "fist_kill", "slam"),
          "katana": ("katana_cut", "katana_combo", "katana_lunge", "katana_dash", "katana_spin"),
          "shotgun": ("shotgun_hit_close", "shotgun_kill_close", "shotgun_crowd", "shotgun_hit_far", "shotgun_kill_far"),
          "car": ("car_bump", "car_kill"),
          "finishing blows": ("finish_jab", "finish_katana", "finish_shotgun")}   # (on someone knocked down)
DOWNS = {"slam", "car_bump"}
CROWDS = {"slam", "katana_combo", "katana_dash", "katana_spin", "shotgun_crowd", "car_kill"}   # (several people)        # (knocked down: the cry and the fall without a kill)


def analyse(mixdir, solodir, report=None):
    """each hit's effect (the solo run) against the music under it (the mix's power minus the solo's) -> ok"""
    import json
    import math
    import wave
    import numpy as np

    def load(d):
        w = wave.open(os.path.join(d, "ped_audio.wav"))
        a = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()).astype(np.float64)
        j = json.load(open(os.path.join(d, "events.json")))
        return a.mean(1) / 32768.0, np.abs(a).max(1) / 32768.0, w.getframerate(), j

    xm, am, rate, jm = load(mixdir)
    xs, _, _, js = load(solodir)
    em, es = jm["events"], js["events"]
    good = True
    same = len(em) == len(es) and all((a["frame"], a["scene"], a["hits"]) == (b["frame"], b["scene"], b["hits"]) for a, b in zip(em, es))
    print("%s [cmp] the two runs hit the same people in the same frames (%d, %d hit frames)" % ("PASS" if same else "FAIL", len(em), len(es)))
    if not same:
        return False
    W = int(0.03 * rate)
    pm = np.convolve(xm * xm, np.ones(W) / W, mode="same")
    ps = np.convolve(xs * xs, np.ones(W) / W, mode="same")
    db = lambda p: 10 * math.log10(p + 1e-12)
    snd = jm["sounds"]
    rows, by = [], {}
    for a, b in zip(em, es):
        i, j = a["rel"], b["rel"]
        i, j = int(round(i * rate)), int(round(j * rate))
        lo, hi = j + int(0.03 * rate), j + int(0.40 * rate)
        if hi + W >= len(ps) or i + (hi - j) + W >= len(pm):
            continue
        k = lo + int(np.argmax(ps[lo:hi]))      # the effect's loudest 30 ms
        km = i + (k - j)
        eff = float(ps[k])
        inst = max(float(np.max(pm[km - W:km + W])) - eff, eff * 1e-4)   # (the instant under it: capped at +40 dB)
        # the reference: the music bed around the hit -- the 75th percentile of the music's 30 ms power (mix minus solo)
        # over the 3 s either side, undocked. The music in the one instant under a hit swings 20 dB and more with the
        # song's position (a drum, a rest), which a new map blob's timing moves: judged on the instant, single hits
        # flipped past the threshold between unrelated builds. The bed is stable and ignores our duck: conservative.
        n3 = min(int(3.0 * rate), i, j)
        n3b = min(int(3.0 * rate), len(pm) - i, len(ps) - j)
        bed = np.maximum(pm[i - n3:i + n3b] - ps[j - n3:j + n3b], 0.0)
        mus = max(float(np.percentile(bed, 75)), eff * 1e-4)
        pre = xm[max(0, i - int(0.5 * rate)):i]
        post = xm[i + int(0.03 * rate):i + int(0.40 * rate)]
        fr = a["frame"]
        evs = [s for s in snd if fr <= s["frame"] <= fr + 2]
        cry = [s for s in snd if s["event"] == "cry" and fr <= s["frame"] <= fr + 6]
        fall = [s for s in snd if s["event"] == "fall" and fr <= s["frame"] <= fr + 40]
        r = dict(scene=a["scene"], frame=fr, hits=a["hits"], kills=a["kills"], eff_db=db(eff), over=db(eff) - db(mus), inst=db(eff) - db(inst),
                 mix_peak=db(float(np.max(pm[i + int(0.03 * rate):i + int(0.40 * rate)]))),
                 mix_rms=db(float(np.mean(post * post))), pre_rms=db(float(np.mean(pre * pre))),
                 pre_peak=db(float(np.max(pm[max(0, i - int(0.5 * rate)):i]))),
                 clip=int(np.sum(am[i:i + int(0.6 * rate)] > 0.995)),
                 impacts=sum(s["event"] in IMPACT for s in evs), cries=len(cry), falls=len(fall))
        rows.append(r)
        by.setdefault(a["scene"], []).append(r)
    print("  [cmp] scene               n  impact  cry  fall   effect   over the music bed (median, min)  (instant)  mix peak-preRMS  peak-prePeak  clip")
    for name in [n for g in GROUPS.values() for n in g]:
        v = by.get(name, [])
        if not v:
            print("FAIL [cmp] %-18s no hit recorded" % name)
            good = False
            continue
        o = [r["over"] for r in v]
        print("  [cmp] %-18s %2d  %4d   %4d %5d  %6.1f   %+6.1f  %+6.1f                  (%+5.1f)    %+6.1f         %+6.1f   %4d" % (
            name, len(v), sum(r["impacts"] for r in v), sum(r["cries"] for r in v), sum(r["falls"] for r in v),
            max(r["eff_db"] for r in v), float(np.median(o)), min(o), float(np.median([r["inst"] for r in v])),
            float(np.median([r["mix_peak"] - r["pre_rms"] for r in v])),
            float(np.median([r["mix_peak"] - r["pre_peak"] for r in v])), sum(r["clip"] for r in v)))
    if report:
        json.dump(rows, open(report, "w"), indent=1)
    for g, names in GROUPS.items():
        v = [r for n in names for r in by.get(n, [])]
        o = [r["over"] for r in v]
        med = float(np.median(o)) if o else -99.0
        c = bool(v) and med >= 6.0 and min(o) >= 3.0
        good &= c
        print("%s [cmp] %s: every hit stands over the music under it (median %+.1f dB >= +6, min %+.1f >= +3)" % (
            "PASS" if c else "FAIL", g, med, min(o) if o else -99))
    fists = [(n, round(float(np.median([r["over"] for r in by[n]])), 1)) for n in ("fist_hit", "fist_kill", "finish_jab") if n in by]
    c = len(fists) == 3 and all(v >= 8.0 for _, v in fists)
    good &= c
    print("%s [cmp] the fists land clearly (the jab, the felling punch, the jab on someone down: each >= +8 dB) %s" % ("PASS" if c else "FAIL", fists))
    weak = [(n, round(float(np.median([r["over"] for r in v])), 1)) for n, v in by.items() if float(np.median([r["over"] for r in v])) < 6.0]
    good &= not weak
    print("%s [cmp] no kind of hit is quiet (each scene's median >= +6 dB) %s" % ("FAIL" if weak else "PASS", weak or ""))
    silent = [(r["scene"], r["frame"]) for r in rows if r["eff_db"] < -26.0 or r["impacts"] < 1]
    good &= not silent
    print("%s [cmp] every hit frame has its impact (logged, and >= -26 dBFS alone) %s" % ("FAIL" if silent else "PASS", silent[:6]))
    crowd = [(r["scene"], r["frame"], r["hits"], r["impacts"]) for r in rows
             if r["scene"] in CROWDS and r["hits"] >= 2 and r["impacts"] < 2]     # (hits: a shotgun's pellets in one body count each)
    good &= not crowd
    print("%s [cmp] several hit in one frame: an impact each (two at least) %s" % ("FAIL" if crowd else "PASS", crowd[:6]))
    for name in [n for g in GROUPS.values() for n in g]:
        v = by.get(name, [])
        downs = sum(r["kills"] for r in v) + (sum(r["hits"] for r in v) if name in DOWNS else 0)
        if not v or downs == 0:
            continue
        cries = sum(r["cries"] for r in v)
        falls = sum(r["falls"] for r in v)
        c = cries >= 1 and falls >= 1
        good &= c
        print("%s [cmp] %s: the cry and the body's fall (cries %d, falls %d; %d down)" % ("PASS" if c else "FAIL", name, cries, falls, downs))
    # (the old game already touched full scale for a few ms at the busiest hits -- the shotgun's own blast, the combo's
    # third cut under Mario's "hoo-hah": 254 clipped samples in these windows before the hit voices, 246 after. A
    # pile-up of the new sounds would be many times that; one hit's window over ~4 ms of clipping is one)
    clip = sum(r["clip"] for r in rows)
    worst = max((r["clip"] for r in rows), default=0)
    c = clip <= 360 and worst <= 130
    good &= c
    print("%s [cmp] no pile-up clips (clipped samples in the hits' 0.6 s: %d <= 360, the worst hit %d <= 130)" % ("PASS" if c else "FAIL", clip, worst))
    return good


if ok or ANALYSE:
    try:
        ok &= analyse(out, os.path.join(out, "solo"), os.path.join(out, "cmp.json"))
    except Exception as ex:     # (a missing recording: the runs above failed already)
        print("FAIL [cmp] %r" % ex)
        ok = False
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
