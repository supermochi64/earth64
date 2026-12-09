#!/usr/bin/env python3
"""The party's duel (e64t_party.c) played through by two scripted players, side by side
(tests/n64/emu/party_duel.py): an average player (10-frame reactions, waits for openings, 2-3 cuts, backs off, picks
up coins) must win with more than half of Mario's power left; a button-masher (toward the nearest fighter, B every few
frames, no defence) must win too; a wary one (kept away from the host) must draw his leap and dodge it -- three times, at three
timings before the pull (other dice each), so the leap does not come by luck. The normal way in: the temple door, the lodge's altar hole, the intro, B at the blade.

usage: test_party_duel.py [ROM] [OUTDIR]   (ROM default out/roms/lsj.z64: a map ROM with the lsj_temple landmark)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "party_duel")
os.makedirs(out, exist_ok=True)
procs = {}
for mode, delay in (("avg", 0), ("mash", 0), ("leap", 0), ("leap", 17), ("leap", 45)):
    tag = mode + ("_d%d" % delay if delay else "")
    env = dict(os.environ, M64_WORK=os.path.join(os.environ.get("M64_WORK", os.path.join(ROOT, "out", "m64work", "party_duel")), tag))
    log = open(os.path.join(out, "party_duel_%s.log" % tag), "w")
    procs[tag] = (subprocess.Popen([sys.executable, os.path.join(ROOT, "tests", "n64", "emu", "party_duel.py"), rom, out, "--mode", mode,
                                    "--delay", str(delay)], stdout=log, stderr=subprocess.STDOUT, env=env), log)
ok = True
for mode, (p, log) in procs.items():
    try:
        rc = p.wait(timeout=1500)
    except subprocess.TimeoutExpired:
        p.kill()
        rc = 124
    log.close()
    text = open(os.path.join(out, "party_duel_%s.log" % mode), errors="replace").read()
    for ln in text.splitlines():
        if ln.startswith(("PASS", "FAIL", "duel ")):
            print("[%s] %s" % (mode, ln))
    if "RESULT PASS" not in text:
        ok = False
        if "RESULT" not in text:
            print("FAIL [%s] party_duel.py exited %d: %s" % (mode, rc, text.strip()[-300:]))
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
