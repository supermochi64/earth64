#!/usr/bin/env python3
"""Earth 64's sound (docs/knowledge/engineering/sound.md): tests/n64/emu/sound_check.py on the test map -- the
sound player and its banks in the audio heap's persistent pools, an ambience bed, Mario's jump, the car's engine,
revs, tyres, horn, the engine stopping when he gets out, the per-frame cost.
usage: test_sound.py ROM [OUTDIR]"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
EMU = os.path.join(os.path.dirname(HERE), "n64", "emu")
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else None
env = dict(os.environ)
env.setdefault("M64_ELF", os.path.join(os.path.dirname(os.path.dirname(HERE)), "out", "base", "earth64-base.elf"))
r = subprocess.run([sys.executable, os.path.join(EMU, "sound_check.py"), os.path.abspath(rom)] + ([os.path.abspath(out)] if out else []),
                   cwd=EMU, env=env, capture_output=True, text=True)
lines = [ln for ln in r.stdout.splitlines() if ln.startswith(("PASS", "FAIL"))]
for ln in lines:
    print(ln, flush=True)
ok = r.returncode == 0 and lines and all(ln.startswith("PASS") for ln in lines)
if not ok and r.returncode != 0:
    print(r.stderr[-2000:])
print("RESULT", "PASS" if ok else "FAIL")
