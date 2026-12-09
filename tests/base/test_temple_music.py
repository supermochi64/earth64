#!/usr/bin/env python3
"""The temple's own music (tools/music/{lodge,party,wing,stair,moloch}.mjs): each area plays its sequence, the notes
sound, it still plays (loops) after 60 s, jump and punch sound over it with seq 0 in the persistent pool; in the pit
the stair's music goes on, the idol's roar starts Moloch's theme and phase III the final one
(tests/n64/emu/temple_music.py; one emulator, the areas one after another).

usage: test_temple_music.py [ROM] [OUTDIR] [--record]   (ROM default out/roms/lsj.z64: a map ROM with the lsj_temple
landmark, tools/generate.mjs --scene out/scenes/special/little_st_james; --record also writes temple_<area>.wav)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "temple_music")
os.makedirs(out, exist_ok=True)
cmd = [sys.executable, os.path.join(ROOT, "tests", "n64", "emu", "temple_music.py"), rom, out, "--secs", "65"]
if "--record" in sys.argv:
    cmd.append("--record")
r = subprocess.run(cmd, capture_output=True, text=True, timeout=1500)
sys.stdout.write("".join(ln + "\n" for ln in r.stdout.splitlines() if ln.startswith(("PASS", "FAIL", "RESULT"))))
if r.returncode and "RESULT" not in r.stdout:
    print("FAIL temple_music.py exited %d: %s" % (r.returncode, r.stderr.strip()[-300:]))
    print("RESULT FAIL")
sys.exit(0 if "RESULT PASS" in r.stdout else 1)
