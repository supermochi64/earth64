#!/usr/bin/env python3
"""The frame rate through the jet's crash in ares (cycle-accurate CPU + RSP; e64_plane_boom.c): a jet is summoned over
the spawn (E64Plane.test bit 1, Mario 1500 units up), put in a 40-degree dive (the assist off) and flown into the
ground; the game frames a second are measured in windows of ~0.5 s from the dive to the death warp's fade, with the
explosion's frame, its quads, its tick, the RSP / logic / render ms of SM64's profiler, and a few shots.

usage: ares_crash_fps.py ROM [OUT_JSON]   (symbols: <rom>.elf next to the ROM; E64_ARES_PORT, E64_ARES_TOOLS as
ares_plane_fps.py)"""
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

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".crash_fps.json"
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9189"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
PB, BB = syms["gE64Plane"], syms["gE64Boom"]
FRAME = 0xC8 if "gProfilerFrameData" in syms else 0   # (SM64's profiler: one ProfilerFrameData)
TICK_MS = 1000.0 / 46875000.0


def gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def state():
    def f(g):
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        mst, = struct.unpack(">i", g.read(PB + 0x30, 4))
        fr, = struct.unpack(">i", g.read(BB, 4))
        quads, ticks = struct.unpack(">iI", g.read(BB + 0x1C, 8))
        gfx_free, = struct.unpack(">i", g.read(BB + 0x24, 4))
        prof = {}
        if FRAME:
            i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
            i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
            base = syms["gProfilerFrameData"]
            game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
            gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
            ms_ = lambda a, b: round((b - a) * TICK_MS, 1) if 0 < b - a < 46875 * 200 else None
            prof = dict(logic=ms_(game[0], game[1]), render=ms_(game[1], game[2]), rsp=ms_(gfx[0], gfx[1]))
        mode = struct.unpack(">h", g.read(syms["sCurrPlayMode"], 2))[0]
        return dict(v=v, t=t, mstate=mst, boom=fr, quads=quads, tickMs=round(ticks * TICK_MS, 2), gfxFree=gfx_free,
                    mode=mode, **prof)
    return gdb(f)


m = ares_run.Ares(rom, port=port)
wins, shots = [], []
try:
    for _ in range(120):
        time.sleep(0.5)
        level, act = gdb(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        if level == 9 and act:
            break
    time.sleep(4)
    ms = syms["gMarioStates"]
    sx, sy, sz = struct.unpack(">fff", gdb(lambda g: g.read(ms + 0x3C, 12)))

    def up(g):
        g.write(ms + 0x3C, struct.pack(">fff", sx, sy + 1500, sz))
    gdb(up)
    gdb(lambda g: g.write(PB + 0x68, struct.pack(">ibbH", 3, 0, 0, 0)))     # summon (in the air: flying at once)
    time.sleep(1.5)
    a = math.radians(35)
    fwd = (0.0, -math.sin(a), math.cos(a))
    up_ = (0.0, math.cos(a), math.sin(a))
    left = (up_[1] * fwd[2] - up_[2] * fwd[1], up_[2] * fwd[0] - up_[0] * fwd[2], up_[0] * fwd[1] - up_[1] * fwd[0])

    def put(g):
        g.write(PB + 0x04, struct.pack(">3f", sx, sy + 2600, sz - 3600))
        g.write(PB + 0x10, struct.pack(">3f", *fwd))
        g.write(PB + 0x1C, struct.pack(">ff", 120.0, 1.0))
        g.write(PB + 0x2C, struct.pack(">i", 2))
        g.write(PB + 0x5C, struct.pack(">i", 0))
        g.write(PB + 0x74, struct.pack(">i", 0))
        g.write(PB + 0x80, struct.pack(">9f", *fwd, *up_, *left))
        g.write(PB + 0x68, struct.pack(">ibbH", 1, 0, 0, 0))
    gdb(put)
    prev = state()
    want_shot = [2, 8, 20, 45, 75]
    t_end = time.time() + 40
    while time.time() < t_end:
        time.sleep(0.45)
        s = state()
        dv, dt = s["v"] - prev["v"], s["t"] - prev["t"]
        w = dict(fps=round(dt * 60.0 / max(1, dv), 1), frames=dt, **{k: s[k] for k in s if k not in ("v", "t")})
        wins.append(w)
        print(w, flush=True)
        if want_shot and s["boom"] >= want_shot[0]:
            p = os.path.join(os.path.dirname(os.path.abspath(out)), "ares_boom_%03d.png" % s["boom"])
            m.shot(p)
            shots.append(os.path.basename(p))
            while want_shot and s["boom"] >= want_shot[0]:
                want_shot.pop(0)
        prev = s
        if s["mstate"] == 0 and any(x["boom"] for x in wins) and s["mode"] == 0:
            break
finally:
    m.close()
dive = [w["fps"] for w in wins if w["boom"] == 0 and w["mstate"] == 2]
boom = [w for w in wins if w["boom"] > 0]
r = dict(rom=os.path.basename(rom), diveFps=dive, boomFps=[w["fps"] for w in boom],
         boomMin=min([w["fps"] for w in boom]) if boom else 0,
         boomMean=round(sum(w["fps"] for w in boom) / max(1, len(boom)), 1),
         maxRsp=max([w.get("rsp") or 0 for w in boom] or [0]), maxQuads=max([w["quads"] for w in boom] or [0]),
         maxTickMs=max([w["tickMs"] for w in boom] or [0]), minGfxFree=min([w["gfxFree"] for w in boom if w["gfxFree"]] or [0]),
         windows=wins, shots=shots)
json.dump(r, open(out, "w"), indent=1)
print(json.dumps({k: v for k, v in r.items() if k != "windows"}))
