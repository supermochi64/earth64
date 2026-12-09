#!/usr/bin/env python3
"""The lodge and the ward played as a player plays them (2026-12-09 QA pass): the offline collision lint of both rooms
(temple_col_lint.py), then tqa_play.py from the temple door with no test bits -- the lodge's hint, the wrong-way push
answered, the altar pushed east with no early fall (the lid) and no ledge grab on the way down, the fall voiced, the
party's floor panel ground-pounded (its finale fast-forwarded: the party is tested by test_temple.py), the ward
fought by an average player (10-frame reactions) who must win within 2 tries, no blood in the bedrooms, every action
heard (spot, windup, strike, hit, death, hurt, coin), the bookcase broken after a death reload (the soft-lock), the
stair reached, each area's own music with no silence.

usage: test_temple_qa.py [ROM] [OUTDIR]   (ROM default out/roms/lsj.z64; PLAYER=avg|masher, TQA_SEED, TQA_ONLY=ward pass
through)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "temple_qa")
os.makedirs(out, exist_ok=True)
ok = True
lint = subprocess.run([sys.executable, os.path.join(HERE, "temple_col_lint.py")], capture_output=True, text=True, timeout=300, cwd=ROOT)
for ln in lint.stdout.splitlines():
    if ln.startswith(("PASS", "FAIL")):
        print("lint: " + ln)
if "RESULT PASS" not in lint.stdout:
    ok = False
    print("FAIL temple_col_lint.py: %s" % (lint.stderr.strip()[-300:] or "see above"))
env = dict(os.environ, PLAYER=os.environ.get("PLAYER", "avg"), TQA_SEED=os.environ.get("TQA_SEED", "1"))
r = subprocess.run([sys.executable, os.path.join(HERE, "tqa_play.py"), rom, out], capture_output=True, text=True, timeout=1700, env=env)
sys.stdout.write("".join(ln + "\n" for ln in r.stdout.splitlines() if ln.startswith(("PASS", "FAIL", "NOTE"))))
if "RESULT PASS" not in r.stdout:
    ok = False
    if "RESULT" not in r.stdout:
        print("FAIL tqa_play.py exited %d: %s" % (r.returncode, r.stderr.strip()[-300:]))
print("RESULT " + ("PASS" if ok else "FAIL"))
sys.exit(0 if ok else 1)
