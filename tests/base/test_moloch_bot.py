#!/usr/bin/env python3
"""The suite's Moloch difficulty check (full tier: `moloch_bot`, headless): the average-player
bot of play_moloch.py fights Moloch on fixed seeds with real inputs only, and the fight must stay fair:

  - every seed: a win on the first try
  - at least all but one of the seeds end with more than half of Mario's health (> 4 wedges)
  - every attack's wind-up, as the game ran it, at least 15 game frames (0.5 s) in every phase
  - no hit stacked on the last one (taken while still knocked back / burning, or within 10 frames of control)
  - no fire burns Mario from beyond its drawn flame

usage: test_moloch_bot.py [ROM] [OUTDIR]   (E64_MOLOCH_SEEDS=1,2,5,6 to change the seeds)
docs/knowledge/engineering/temple.md "Difficulty (2026-12-09 QA)".
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import play_moloch as P  # noqa: E402

rom = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "out", "tests", "moloch_bot")
os.makedirs(out, exist_ok=True)
seeds = [int(s) for s in os.environ.get("E64_MOLOCH_SEEDS", "1,2,5,6").split(",")]
env = dict(os.environ)
env.setdefault("M64_CPO", "1")          # (a common player setup: CountPerOp 1)
runs = []
procs = []
for sd in seeds:
    e = dict(env, M64_WORK=os.path.join(env.get("M64_WORK", os.path.join(out, "work")), "seed%d" % sd))
    cmd = [sys.executable, os.path.join(HERE, "play_moloch.py"), rom, out, "--child", "--seed", str(sd), "--tries", "1"]
    procs.append((sd, cmd, e))
# two emulators at a time (the suite gives this test one slot; the box keeps 4 threads spare)
running = []
while procs or running:
    while procs and len(running) < 2:
        sd, cmd, e = procs.pop(0)
        lf = open(os.path.join(out, "run_average_%d.log" % sd), "w")
        running.append((sd, subprocess.Popen(cmd, stdout=lf, stderr=subprocess.STDOUT, env=e), lf))
    sd, p, lf = running.pop(0)
    p.wait()
    lf.close()
    try:
        runs.append(json.load(open(os.path.join(out, "run_average_%d.json" % sd))))
    except (OSError, ValueError):
        runs.append(dict(profile="average", seed=sd, tries=[], ok=False))
runs.sort(key=lambda r: r["seed"])
print(P.summary(runs), flush=True)
json.dump(dict(runs=runs), open(os.path.join(out, "play_moloch.json"), "w"), indent=1)

ok = True


def check(what, good, detail=""):
    global ok
    print("%s %s %s" % ("PASS" if good else "FAIL", what, detail), flush=True)
    ok = ok and bool(good)


firsts = [(r["seed"], (r.get("tries") or [{}])[0]) for r in runs]
check("the average player wins the first try on every seed (%s)" % ",".join(map(str, seeds)),
      all(t.get("result") == "win" for _, t in firsts),
      str([(sd, t.get("result"), "boss hp %s" % t.get("boss_hp_end")) for sd, t in firsts]))
healthy = [sd for sd, t in firsts if t.get("result") == "win" and t.get("wedges_end", 0) > 4]
check("... with more than half his health (> 4 wedges) on all seeds but at most one",
      len(healthy) >= len(seeds) - 1, str([(sd, t.get("wedges_end")) for sd, t in firsts]))
for what, good, detail in P.checks(runs, "average")[len(runs):]:    # (the per-seed win checks are the two above)
    check(what, good, detail)
print("RESULT", "PASS" if ok else "FAIL", flush=True)
sys.exit(0 if ok else 1)
