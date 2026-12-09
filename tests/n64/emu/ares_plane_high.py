#!/usr/bin/env python3
"""The plane high up, in ares (cycle-accurate CPU + RSP: the far plane past 32767 and the halved clip coordinates are
real there, e64_plane.c's view / rendering_graph_node.c): a plane is summoned over the spawn, put at each altitude
(metres over the start's ground) on a heading, flown level by the assist; after the view has eased in, the game
frames a second (4 s of emulated time), the view's state (gE64View: near, far, fog) and a screenshot; at the end the
cockpit view at the last altitude.

usage: ares_plane_high.py ROM OUT_DIR [ALTITUDES_M] [HEADING_DEG]   (symbols: <rom>.elf next to the ROM)
  E64_ARES_TOOLS: folder with ares_run.py + aresgdb.py (default tests/harness)"""
import json
import math
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom, outdir = sys.argv[1], sys.argv[2]
alts = [float(v) for v in sys.argv[3].split(",")] if len(sys.argv) > 3 else [150, 250, 350, 400]
heading = float(sys.argv[4]) if len(sys.argv) > 4 else 30.0
os.makedirs(outdir, exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9191"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
PB, VB = syms["gE64Plane"], syms["gE64View"]


def gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def ctl(sx=0, sy=0, buttons=0, test=1):
    gdb(lambda g: g.write(PB + 0x68, struct.pack(">ibbH", test, sx, sy, buttons)))


def place(y, yaw):
    """the flown plane at height y, level, on the heading yaw (radians: x = sin, z = cos), at cruise speed"""
    f = (math.sin(yaw), 0.0, math.cos(yaw))
    def w(g):
        g.write(PB + 0x08, struct.pack(">f", y))
        g.write(PB + 0x10, struct.pack(">fff", *f))
        g.write(PB + 0x1C, struct.pack(">f", 120.0))
        g.write(PB + 0x20, struct.pack(">f", 0.8))
        g.write(PB + 0x80, struct.pack(">fffffffff", f[0], 0, f[2], 0, 1, 0, f[2], 0, -f[0]))
    gdb(w)


def state():
    def f(g):
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        drawn = struct.unpack(">i", g.read(syms["gE64"] + 16, 4))[0]
        pos = struct.unpack(">fff", g.read(PB + 4, 12))
        agl, = struct.unpack(">f", g.read(PB + 0x34, 4))
        ceil, = struct.unpack(">f", g.read(PB + 0x70, 4))
        alt, = struct.unpack(">f", g.read(PB + 0xB0, 4))
        crashes, = struct.unpack(">i", g.read(PB + 0x48, 4))
        ms, = struct.unpack(">i", g.read(PB + 0x30, 4))
        vh, vk, fnu, ffu, drop, near, far, fn, ff = struct.unpack(">fffffHHhh", g.read(VB, 28))   # (one read)
        return dict(vi=v, t=t, chunks=drawn, y=round(pos[1]), agl=round(agl), ceil=round(ceil), altM=round(alt), crashes=crashes,
                    mstate=ms, view=dict(h=round(vh), k=round(vk, 2), fogNearU=round(fnu), fogFarU=round(ffu), lodDrop=round(drop),
                                         near=near, far=far, fogN=fn, fogF=ff))
    return gdb(f)


m = ares_run.Ares(rom, port=port)
views = []
try:
    for _ in range(120):
        time.sleep(0.5)
        level, act = gdb(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        if level == 9 and act:
            break
    time.sleep(4)
    ms = syms["gMarioStates"]
    def up(g):
        x, y, z = struct.unpack(">fff", g.read(ms + 0x3C, 12))
        g.write(ms + 0x3C, struct.pack(">fff", x, y + 1500, z))
        return y
    y0 = gdb(up)
    mpu = 0.01
    if "gE64Map" in syms:
        pass
    ctl(test=3)                          # summon (in the air: flying at once)
    time.sleep(1.0)
    ctl()
    yaw = math.radians(heading)
    for a in alts:
        y = y0 + a / mpu
        place(y, yaw)
        time.sleep(3.0)                  # (the view eases in; the pages stream)
        place(y, yaw)
        time.sleep(1.0)
        s0 = state()
        time.sleep(4)
        s1 = state()
        fps = (s1["t"] - s0["t"]) * 60.0 / max(1, s1["vi"] - s0["vi"])
        name = "alt_%d" % a
        m.shot(os.path.join(outdir, "ares_%s.png" % name))
        r = dict(name=name, altitude=a, fps=round(fps, 1), **{k: v for k, v in s1.items() if k not in ("vi", "t")})
        views.append(r)
        print(json.dumps(r), flush=True)
    # the cockpit at the last altitude
    ctl(0, 0, 0x0008)
    time.sleep(0.3)
    ctl()
    time.sleep(2.0)
    s0 = state()
    time.sleep(4)
    s1 = state()
    fps = (s1["t"] - s0["t"]) * 60.0 / max(1, s1["vi"] - s0["vi"])
    m.shot(os.path.join(outdir, "ares_cockpit_high.png"))
    r = dict(name="cockpit", altitude=alts[-1], fps=round(fps, 1), **{k: v for k, v in s1.items() if k not in ("vi", "t")})
    views.append(r)
    print(json.dumps(r), flush=True)
finally:
    m.close()
fps = [v["fps"] for v in views]
res = dict(rom=os.path.basename(rom), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=views)
json.dump(res, open(os.path.join(outdir, "ares_high.json"), "w"), indent=1)
print(json.dumps({k: v for k, v in res.items() if k != "views"}))
