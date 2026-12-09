#!/usr/bin/env python3
"""No flicker in the densest city (the regression of 2026-12-08: Manhattan midtown's chunks blinked ~30 times a second
while the camera turned, the ground was drawn twice and the skyline came and went -- the page cache doomed pages it
had just loaded). Generates out/scenes/manhattan_midtown with this tree's base (tools/generate.mjs) and runs the flicker
detector (tests/n64/emu/flicker.py --check) on foot: still (0 blinks, 0 tier flips, 0 holes, the far chunks always
there), orbit (turning in place), walk and run; its thresholds are flicker.py's LIMITS.
usage: test_flicker.py ROM [OUTDIR]   (ROM: ignored, the test makes its own; E64_ROM: the USA ROM)"""
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
import gencache

args = [a for a in sys.argv[1:] if not a.startswith("--")]
out = args[1] if len(args) > 1 else os.path.join(E.OUT, "tests", "flicker")
os.makedirs(out, exist_ok=True)
res = E.Result("flicker")
SCENE = os.path.join(E.OUT, "scenes", "manhattan_midtown")
USA = os.environ["E64_ROM"]
rom = os.path.join(E.OUT, "roms", "flicker_midtown.z64")

if not os.path.isdir(SCENE):
    res.check("the scene is there (out/scenes/manhattan_midtown)", False, SCENE)
else:
    os.makedirs(os.path.dirname(rom), exist_ok=True)
    # (tools/generate.mjs --bps none --quiet; tests/base/gencache.py: once per distinct generator / base / scene)
    gen_ok, gen_err = gencache.rom(SCENE, rom, USA)
    if res.check("the city generates", gen_ok and os.path.exists(rom), gen_err):
        env = dict(os.environ, M64_ELF=os.environ.get("M64_ELF", os.path.join(E.OUT, "base", "earth64-base.elf")))
        f = subprocess.run([sys.executable, os.path.join(E.ROOT, "tests", "n64", "emu", "flicker.py"), rom, out,
                            "--scene", SCENE, "--runs", "still,orbit,walk,run", "--check"],
                           cwd=E.ROOT, capture_output=True, text=True, env=env)
        for line in f.stdout.splitlines():
            if line.split(" ", 1)[0] in ("still", "orbit", "walk", "run", "problem"):
                print(line, flush=True)
        problems = []
        try:
            import json
            problems = json.load(open(os.path.join(out, "flicker.json")))["problems"]
        except (OSError, ValueError, KeyError):
            problems = ["no flicker.json: " + (f.stderr or "")[-300:]]
        res.check("no flicker on foot (flicker.py --check)", f.returncode == 0 and not problems, "; ".join(problems))
    try:
        os.remove(rom)   # (42 MB)
    except OSError:
        pass
print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
