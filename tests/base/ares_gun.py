#!/usr/bin/env python3
"""The gun in his hands in ares (bug 2026-12-08: in GLideN64 the shotgun vanished while firing): on the test map, a
close side camera (gE64DebugCam), the shotgun firing by itself (gE64Weapons.autoFire) and then the katana; at each
sample ares is paused, the wrists are measured against the gun's box as drawn (test_weapons.py's gun_hands) and a
picture is taken. PASS: the gun was drawn in every fire sample, his right wrist within HAND_REACH (test_weapons.py),
no dark bar across the picture.
usage: ares_gun.py ROM ELF OUTDIR      (E64_ARES_TOOLS as for ares_hud_row.py)"""
import ast
import math
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rom, elf, out = sys.argv[1:4]
os.makedirs(out, exist_ok=True)
syms = {}
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
for line in subprocess.run([nm, elf], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)

# test_weapons.py's gun box and wrist measure, without running its script
_src = open(os.path.join(HERE, "test_weapons.py")).read()
_ns = dict(os=os, math=math, __file__=os.path.join(HERE, "test_weapons.py"))
for _n in ast.parse(_src).body:
    if isinstance(_n, ast.FunctionDef) and _n.name in ("_gun_bbox", "gun_hands", "W", "dark_streak"):
        exec(compile(ast.Module([_n], []), "test_weapons.py", "exec"), _ns)
    if isinstance(_n, ast.Assign) and any(getattr(t, "id", None) in ("HAND_REACH",) for t in _n.targets):
        exec(compile(ast.Module([_n], []), "test_weapons.py", "exec"), _ns)
_ns["GUN_LO"], _ns["GUN_HI"] = _ns["_gun_bbox"]()


class G:
    """the harness' few readers over a paused ares"""
    def __init__(self, g):
        self.g, self.syms = g, syms

    def u32(self, a):
        return struct.unpack(">I", self.g.read(a, 4))[0]

    def s32(self, a):
        return struct.unpack(">i", self.g.read(a, 4))[0]

    def f32(self, a):
        return struct.unpack(">f", self.g.read(a, 4))[0]


WB = syms["gE64Weapons"]
# (the bug's bar crossed the whole picture, span ~1; in ares' 320x240 at this close camera his blob shadow can touch
# the radar's dark frame: up to ~0.35 with nothing wrong)
STREAK = 0.5


def side_cam(g):
    """gE64DebugCam three quarters from his front right, close (the hands and the gun big in the picture)"""
    x, y, z = struct.unpack(">fff", g.read(syms["gMarioStates"] + 0x3C, 12))
    yaw = struct.unpack(">h", g.read(syms["gMarioStates"] + 0x2E, 2))[0]
    a = (yaw + 0x5000) * math.pi / 0x8000
    g.write(CAM, struct.pack(">i", 1))
    g.write(CAM + 4, struct.pack(">fff", x + math.sin(a) * 300, y + 140, z + math.cos(a) * 300))
    g.write(CAM + 0x10, struct.pack(">fff", x, y + 80, z))
    g.write(CAM + 0x1C, struct.pack(">f", 45.0))
    g.write(CAM + 0x20, struct.pack(">i", 0))
CAM = syms["gE64DebugCam"]
m = ares_run.Ares(rom, port=9185)
bad, rows = [], []
try:
    t0 = time.time()
    while time.time() - t0 < 120:
        time.sleep(0.3)
        g = aresgdb.Gdb(9185)
        g.pause()
        level = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
        act = struct.unpack(">I", g.read(syms["gMarioStates"] + 0x0C, 4))[0]
        g.detach()
        if level == 9 and act:
            break
    time.sleep(3)
    for weapon, name, n in ((2, "shotgun", 8), (1, "katana", 4)):
        g = aresgdb.Gdb(9185)
        g.pause()
        g.write(syms["sWeapon"], struct.pack(">i", weapon))
        g.write(WB, struct.pack(">i", weapon))
        g.write(WB + 0x0C, struct.pack(">i", 200))
        g.write(WB + 0x10, struct.pack(">i", 8))
        side_cam(g)
        g.write(WB + 0xF0, struct.pack(">i", 1 + weapon))
        g.detach()
        time.sleep(1.0)
        for i in range(n):
            time.sleep(0.37)
            g = aresgdb.Gdb(9185)
            g.pause()
            hh = None
            side_cam(g)             # (the katana's cuts carry him forward; the camera follows, next frame)
            if weapon == 2:
                hh = _ns["gun_hands"](G(g))
            g.detach()
            time.sleep(0.05)
            p = os.path.join(out, "ares_gun_%s_%d.png" % (name, i))
            m.shot(p, 2)
            span = _ns["dark_streak"](p)[0]
            rows.append((name, i, hh, span))
            if weapon == 2 and (hh is None or hh[1] > _ns["HAND_REACH"]):
                bad.append("%s %d: hands %s" % (name, i, hh))
            if span >= STREAK:
                bad.append("%s %d: dark streak %.2f" % (name, i, span))
        g = aresgdb.Gdb(9185)
        g.pause()
        g.write(WB + 0xF0, struct.pack(">i", 0))
        g.detach()
finally:
    m.close()
for r in rows:
    print("%-8s %d  wrists %s  streak %.2f" % (r[0], r[1], "none" if r[2] is None else "%.1f / %.1f" % r[2], r[3]))
print("problems:", bad or "none")
print("RESULT", "FAIL" if bad else "PASS")
sys.exit(1 if bad else 0)
