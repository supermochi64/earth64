#!/usr/bin/env python3
"""What the flown plane itself costs, in ares (A/B between two bases on the same world): a plane is summoned high
over the spawn and flown level with the world's chunks all skipped (gE64DebugCam.skipKinds, the debug camera off:
the game's own chase / cockpit camera), so the RSP time left is the plane, Mario, the HUD, the sky; then the same
with the world drawn. SM64's profiler (tasks queued -> RSP done; the game thread's CPU), 12 samples per view.

usage: ares_plane_cost.py ROM [OUT_JSON] [--parked]   (symbols: <rom>.elf; E64_ARES_PORT)
  --parked: a clean A/B instead (the flown plane's place differs with the plane's speed): the plane summoned at the
            spawn on the ground, the debug camera at three fixed chase-like spots round it, with and without the world"""
import json
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".plane_cost.json"
port = int(os.environ.get("E64_ARES_PORT", "9189"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
PB = syms["gE64Plane"]
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8


def gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def ctl(sx=0, sy=0, buttons=0, test=1):
    gdb(lambda g: g.write(PB + 0x68, struct.pack(">ibbH", test, sx, sy, buttons)))


def sample():
    def f(g):
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        agl, = struct.unpack(">f", g.read(PB + 0x34, 4))
        return v, t, (gfx[1] - gfx[0]) * TICK_MS if gfx[1] > gfx[0] else None, (game[2] - game[0]) * TICK_MS if game[2] > game[0] else None, agl
    return gdb(f)


def skip(mask):
    gdb(lambda g: g.write(syms["gE64DebugCam"] + 0x20, struct.pack(">I", mask)))


def measure(name, n=12):
    s0 = sample()
    rs, cs = [], []
    for _ in range(n):
        time.sleep(0.25)
        s = sample()
        if s[2] is not None and s[2] < 200:
            rs.append(s[2])
        if s[3] is not None and s[3] < 200:
            cs.append(s[3])
    fps = (s[1] - s0[1]) * 60.0 / max(1, s[0] - s0[0])
    rs.sort()
    cs.sort()
    r = dict(view=name, fps=round(fps, 1), rsp=round(rs[len(rs) // 2], 2) if rs else None, rspMin=round(rs[0], 2) if rs else None,
             cpu=round(cs[len(cs) // 2], 2) if cs else None, agl=round(s[4]))
    print("%-16s fps %5.1f  rsp median %s min %s  cpu %s  agl %s" % (name, r["fps"], r["rsp"], r["rspMin"], r["cpu"], r["agl"]), flush=True)
    return r


m = ares_run.Ares(rom, port=port)
res = []
try:
    for _ in range(120):
        time.sleep(0.5)
        level, act = gdb(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        if level == 9 and act:
            break
    time.sleep(4)
    if "--parked" in sys.argv:
        # the same place in both ROMs: a plane summoned where Mario stands at the spawn (on the ground, Mario in it,
        # the throttle at 0), the debug camera behind and above it like the chase camera (no HUD)
        ctl(test=3)
        time.sleep(3.0)
        ctl(test=1)

        def place(g, ang):
            p = struct.unpack(">3f", g.read(PB + 0x04, 12))
            f = struct.unpack(">3f", g.read(PB + 0x80, 12))
            import math
            c, s_ = math.cos(ang), math.sin(ang)
            d = (f[0] * c - f[2] * s_, f[2] * c + f[0] * s_)
            eye = (p[0] - d[0] * 1500, p[1] + 520, p[2] - d[1] * 1500)
            foc = (p[0], p[1] + 150, p[2])
            g.write(syms["gE64DebugCam"], struct.pack(">I7f", 1 | 4, *eye, *foc, 45.0))
        for name, ang in (("behind", 0.0), ("3/4 rear", 0.8), ("front", 3.14159)):
            gdb(lambda g: place(g, ang))
            skip(0xFFFFFFFF)
            time.sleep(2.0)
            res.append(measure(name + ", no world"))
            skip(0)
            time.sleep(2.5)
            res.append(measure(name + ", world"))
        raise SystemExit
    ms = syms["gMarioStates"]

    def up(g):
        x, y, z = struct.unpack(">fff", g.read(ms + 0x3C, 12))
        g.write(ms + 0x3C, struct.pack(">fff", x, y + 6000, z))
    gdb(up)
    ctl(test=3)
    time.sleep(1.0)
    ctl(0, 0, 0x8000)                    # full throttle, level (the assist holds it)
    time.sleep(3.0)
    skip(0xFFFFFFFF)
    time.sleep(1.0)
    res.append(measure("chase, no world"))
    ctl(0, 0, 0x0008)
    time.sleep(0.2)
    ctl(0, 0, 0)
    time.sleep(1.5)
    res.append(measure("cockpit, no world"))
    ctl(0, 0, 0x0008)
    time.sleep(0.2)
    ctl(0, 0, 0)
    time.sleep(1.0)
    skip(0)
    time.sleep(1.5)
    res.append(measure("chase, world"))
except SystemExit:
    pass
finally:
    m.close()
json.dump(dict(rom=os.path.basename(rom), views=res), open(out, "w"), indent=1)
print(json.dumps(res))
