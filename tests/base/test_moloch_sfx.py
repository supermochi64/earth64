#!/usr/bin/env python3
"""The sound of the temple's last part, heard: the stair, the pit, Moloch's fight (every attack's tell and impact, every
blow on him, the clang, his roars), his death, the tapes, the island after -- every sound the game asks for takes its
bank's channel and stands near the music, no silence over 1.5 s, the music's cues on time
(tests/n64/emu/temple_sfx.py; one emulator; headless: it reads the audio engine's RAM, no pixels).

usage: test_moloch_sfx.py [ROM] [OUTDIR] [--record]   (ROM default out/roms/lsj.z64: a map ROM with the lsj_temple
landmark; --record also writes OUTDIR/temple_sfx.wav and moloch_fight.wav)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "moloch_sfx")
os.makedirs(out, exist_ok=True)
cmd = [sys.executable, os.path.join(ROOT, "tests", "n64", "emu", "temple_sfx.py"), rom, out]
if "--record" in sys.argv:
    cmd.append("--record")
r = subprocess.run(cmd, capture_output=True, text=True, timeout=1500)
open(os.path.join(out, "temple_sfx.log"), "w").write(r.stdout + r.stderr)
sys.stdout.write("".join(ln + "\n" for ln in r.stdout.splitlines() if ln.startswith(("PASS", "FAIL", "RESULT"))))
if r.returncode and "RESULT" not in r.stdout:
    print("FAIL temple_sfx.py exited %d: %s" % (r.returncode, r.stderr.strip()[-300:]))
    print("RESULT FAIL")
sys.exit(0 if "RESULT PASS" in r.stdout else 1)
