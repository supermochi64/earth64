#!/usr/bin/env python3
"""The weapon row under the stars in ares (native 320 x 240, shown 2x): the fists, the katana, the shotgun (a full tube,
low, loading), poked into gE64Weapons / sWeapon on the map; the top right corners side by side.
usage: ares_hud_row.py ROM SYMBOLS_TXT OUT.png   (E64_ARES_TOOLS as for ares_boot.py)"""
import os
import struct
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

rom, symfile, dst = sys.argv[1:4]
tmp = os.path.splitext(dst)[0] + "_frames"
os.makedirs(tmp, exist_ok=True)
syms = {}
for line in open(symfile):
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16))
W = syms["gE64Weapons"]
m = ares_run.Ares(rom, port=9183)
shots = []
try:
    t0 = time.time()
    while time.time() - t0 < 120:
        time.sleep(0.2)
        g = aresgdb.Gdb(9183)
        g.pause()
        level = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
        act = g.u32(syms["gMarioStates"] + 0x0C)
        g.detach()
        if level == 9 and act:
            break
    time.sleep(3)
    for label, weapon, shells, reloading in (("fists", 0, 8, 0), ("katana", 1, 8, 0), ("shotgun (8)", 2, 8, 0),
                                              ("low ammo (2)", 2, 2, 0), ("reloading", 2, 3, 1)):
        g = aresgdb.Gdb(9183)
        g.pause()
        for a, v in ((syms["sWeapon"], weapon), (W, weapon), (W + 0x0C, 200), (W + 0x10, shells), (W + 0x14, reloading)):
            g.write(a, struct.pack(">i", v))
        g.detach()
        time.sleep(1.0 if shells == 8 else 0.2)        # (a part tube reloads by itself once he stands a while)
        p = os.path.join(tmp, "%02d.png" % len(shots))
        m.shot(p, 2)
        shots.append((p, label))
finally:
    m.close()
CROP = (440, 0, 640, 130)
TW, TH = (CROP[2] - CROP[0]) * 2, (CROP[3] - CROP[1]) * 2
sheet = Image.new("RGB", (TW * len(shots), TH + 22), (24, 26, 32))
d = ImageDraw.Draw(sheet)
for i, (p, label) in enumerate(shots):
    sheet.paste(Image.open(p).convert("RGB").crop(CROP).resize((TW, TH), Image.NEAREST), (i * TW, 22))
    d.text((i * TW + 6, 5), label + " (ares, 320x240)", fill=(235, 235, 235))
sheet.save(dst)
print("wrote", dst, sheet.size)
