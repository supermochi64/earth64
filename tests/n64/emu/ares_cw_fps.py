#!/usr/bin/env python3
"""Frame rate in ares (cycle-accurate CPU + RSP) of a continuous world (docs/CONTINUOUS_WORLD.md): standing views in
the core and on synthesized regions, then a drive -- Mario carried at car speed across region borders (a rebase and
fresh synthesis every ~80 frames) -- with the slowest game frame over it (gGlobalTimer vs VIs, sampled).

usage: ares_cw_fps.py ROM [OUT.json]   (symbols: <rom>.elf next to the ROM)
  views (world units): the spawn looking 4 ways; 3 synthesized spots; the drive: 100 units a frame, 1200 frames
"""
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
out = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".cwfps.json"
port = int(os.environ.get("E64_ARES_PORT", "9188"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
MS, W, CW = syms["gMarioStates"], syms["gE64World"], syms["gE64CW"]


def gdb():
    g = aresgdb.Gdb(port)
    g.pause()
    return g


def counters(g):
    return g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])


def f32(g, a):
    return struct.unpack(">f", g.read(a, 4))[0]


def teleport(x, y, z, yaw):
    g = gdb()
    g.write(W + 0x40, struct.pack(">fff", x, y, z))
    g.write(W + 0x3C, struct.pack(">i", 1))
    g.write(MS + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))
    g.detach()


def onto_floor(yaw):
    # (Mario onto the floor under him, standing still)
    g = gdb()
    fl = f32(g, MS + 0x70)
    x, z = f32(g, MS + 0x3C), f32(g, MS + 0x44)
    if fl > -30000:
        g.write(MS + 0x3C, struct.pack(">fff", x, fl + 2, z))
    g.write(MS + 0x48, struct.pack(">fff", 0, 0, 0))
    g.write(MS + 0x54, struct.pack(">f", 0))
    g.write(MS + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))
    g.detach()


def measure(secs=4.0):
    g = gdb()
    v0, t0 = counters(g)
    g.detach()
    time.sleep(secs)
    g = gdb()
    v1, t1 = counters(g)
    st = [g.u32(CW + 4 * k) for k in range(17)]
    g.detach()
    return (t1 - t0) * 60.0 / max(1, v1 - v0), st


m = ares_run.Ares(rom, port=port)
views = []
res = {}
try:
    for _ in range(120):
        time.sleep(0.5)
        g = gdb()
        level = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
        act = g.u32(MS + 0x0C)
        g.detach()
        if level == 9 and act:
            break
    time.sleep(4)
    g = gdb()
    cx, cz = f32(g, W + 0xC), f32(g, W + 0x10)
    sx, sz = f32(g, MS + 0x3C) + cx, f32(g, MS + 0x44) + cz
    g.detach()
    spots = [("spawn", sx, sz, yaw) for yaw in (0, 0x4000, 0x8000, 0xC000)]
    spots += [("synth_e", 60000.0, 20000.0, 0x4000), ("synth_nw", -50000.0, -80000.0, 0x2000), ("synth_far", 150000.0, 50000.0, 0xC000)]
    # (E64_CW_SPOTS: a JSON file of [name, x, z, yaw] in world units -- e.g. a map's showcase views -- instead)
    if os.environ.get("E64_CW_SPOTS"):
        spots = [(n, float(x), float(z), int(y)) for n, x, z, y in json.load(open(os.environ["E64_CW_SPOTS"]))]
    for k, (name, x, z, yaw) in enumerate(spots):
        teleport(x, 30000.0, z, yaw)
        time.sleep(1.5)
        onto_floor(yaw)
        # (a teleport loads the whole window at once -- 25 regions synthesized one a frame, collision, far pages,
        #  life, the map's tiles: settled before measuring; driving brings one region at a time, the drive below)
        time.sleep(6.0)
        fps, st = measure()
        m.shot(os.path.join(os.path.dirname(os.path.abspath(out)), "aresfps_%d_%s.png" % (k, name)))
        views.append(dict(view=name, at=[round(x), round(z)], yaw=yaw, fps=round(fps, 1), farTiles=st[9], farMs=round(st[12] / 46875.0, 2), skyDrawn=st[15]))
        print("view", views[-1], flush=True)
    # the drive: Mario carried 100 units a frame (writes from here every ~0.1 s at the emulator's pace: positions
    # set with the frame counter -- what matters is the game's frame time while regions stream and synthesize)
    teleport(sx, 30000.0, sz, 0x4000)
    time.sleep(1.5)
    g = gdb()
    v0, t0 = counters(g)
    g.detach()
    worst = 99.0
    samples = []
    tl = t0
    vl = v0
    x0, z0 = sx, sz
    for step in range(80):
        g = gdb()
        v, t = counters(g)
        cx, cz = f32(g, W + 0xC), f32(g, W + 0x10)
        frames = t - t0
        wx, wz = x0 + 100.0 * frames, z0 + 35.0 * frames
        g.write(MS + 0x3C, struct.pack(">fff", wx - cx, 31000.0, wz - cz))
        g.write(MS + 0x48, struct.pack(">fff", 0, 0, 0))
        g.detach()
        if v > vl:
            fps = (t - tl) * 60.0 / (v - vl)
            samples.append(round(fps, 1))
            worst = min(worst, fps)
        tl, vl = t, v
        time.sleep(0.25)
    g = gdb()
    v1, t1 = counters(g)
    st = [g.u32(CW + 4 * k) for k in range(17)]
    g.detach()
    res["drive"] = dict(frames=t1 - t0, km=round(100.0 * (t1 - t0) / 100000.0, 2), fps=round((t1 - t0) * 60.0 / max(1, v1 - v0), 1),
                        worstWindowFps=round(worst, 1), samples=samples, synthDraws=st[1], synthCols=st[2],
                        drawMaxMs=round(st[4] / 46875.0, 2), colMaxMs=round(st[6] / 46875.0, 2), dropped=st[7])
    print("drive", {k: v for k, v in res["drive"].items() if k != "samples"}, flush=True)
finally:
    m.close()
fps = [v["fps"] for v in views]
res.update(rom=os.path.basename(rom), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=views)
json.dump(res, open(out, "w"), indent=1)
print(json.dumps({k: v for k, v in res.items() if k not in ("views",)})[:600])
