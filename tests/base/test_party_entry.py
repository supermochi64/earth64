#!/usr/bin/env python3
"""The party entered the normal way (tests/n64/emu/party_entry.py): the temple door, the lodge's altar hole, the
intro -- every guest and the host stand upright through it (object and rig root), with shots of the player's own
camera (the far fighters: test_geo_rigs.py checks their geo). The suite's video plugin; M64_GFX chooses
Glide64mk2 / GLideN64.

usage: test_party_entry.py [ROM] [OUTDIR]   (ROM default out/roms/lsj.z64)"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0] if args else os.path.join(ROOT, "out", "roms", "lsj.z64")
out = args[1] if len(args) > 1 else os.path.join(ROOT, "out", "tests", "party_entry")
gfx = "gliden64" if "GLideN64" in os.environ.get("M64_GFX", "") else "glide64mk2"
sys.exit(subprocess.call([sys.executable, os.path.join(ROOT, "tests", "n64", "emu", "party_entry.py"), rom, out, "--gfx", gfx]))
