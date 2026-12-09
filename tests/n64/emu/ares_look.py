#!/usr/bin/env python3
"""Screenshots of a generated ROM in ares (accurate RDP: detail textures, fog, the sky as on hardware):
the spawn looking four ways at street level, then views from above (Mario held in the air, so the
camera looks over the roofs). Boots like ares_fps.py.

usage: ares_look.py ROM OUTDIR [HOVER_UNITS]   (symbols: <rom>.elf next to the ROM)
"""
import json
import os
import struct
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402
import subprocess  # noqa: E402


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

rom, out = sys.argv[1], sys.argv[2]
hover = float(sys.argv[3]) if len(sys.argv) > 3 else 1800
os.makedirs(out, exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9191"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
with open(rom, "rb") as f:
    f.seek(_blob_at(f))
    head = f.read(0x80)
spawn = struct.unpack(">hhh", head[0x24:0x2A])
extent = struct.unpack(">h", head[0x38:0x3A])[0]


def poke(writes):
    g = aresgdb.Gdb(port)
    g.pause()
    for a, data in writes:
        g.write(a, data)
    g.detach()


def place(x, y, z, yaw):
    ms = syms["gMarioStates"]
    poke([(ms + 0x3C, struct.pack(">fff", x, y, z)), (ms + 0x48, struct.pack(">fff", 0, 0, 0)), (ms + 0x54, struct.pack(">f", 0)),
          (ms + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))])


m = ares_run.Ares(rom, port=port)
try:
    # (the base boots through its logo straight into the map: no input needed)
    for _ in range(120):
        time.sleep(0.5)
        g = aresgdb.Gdb(port)
        g.pause()
        level = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
        act = g.u32(syms["gMarioStates"] + 0x0C)
        g.detach()
        if level == 9 and act:
            break
    time.sleep(4)
    sx, sy, sz = spawn
    k = 0
    for yaw in (0, 0x4000, 0x8000, 0xC000):
        place(sx, sy + 2, sz, yaw)
        time.sleep(2.5)
        m.shot(os.path.join(out, "street_%d.png" % k))
        k += 1
    if hover > 0:
        # over the roofs: held in the air at four corners of the map, looking towards the middle
        import math
        e = extent * 0.55
        for i, (x, z) in enumerate([(-e, -e), (e, -e), (e, e), (-e, e)]):
            yaw = int(math.atan2(-x, -z) / (2 * math.pi) * 65536) & 0xFFFF
            t_end = time.time() + 3.0
            while time.time() < t_end:
                place(x, sy + hover, z, yaw)
                time.sleep(0.08)
            m.shot(os.path.join(out, "above_%d.png" % i))
finally:
    m.close()
print("wrote", out)
