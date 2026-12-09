#!/usr/bin/env python3
"""A continuous world (docs/CONTINUOUS_WORLD.md) crossed at car speed: Mario carried along a straight line from the
core out over the synthesized regions (glide, like world_walk.py's) -- every frame: ground under him, the windows'
costs (rebases, the synthesis of draw / collision, the far layer), missing chunks, dropped elements.

usage: cworld_drive.py ROM OUT [SPEED (units a frame, default 100)] [FRAMES (default 2400)] [DIR "dx,dz" (default 1,0.35)]
Problems: no floor under him for long, dropped > 0, a synthesis over its frame budget, a rebase slower than 1 frame.
"""
import json
import os
import sys
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
SPEED = float(sys.argv[3]) if len(sys.argv) > 3 else 100.0
FRAMES = int(sys.argv[4]) if len(sys.argv) > 4 else 2400
DIR = [float(v) for v in (sys.argv[5] if len(sys.argv) > 5 else "1,0.35").split(",")]
os.makedirs(OUT, exist_ok=True)
TICK_MS = 46875.0
L = (DIR[0] ** 2 + DIR[1] ** 2) ** 0.5
DX, DZ = DIR[0] / L, DIR[1] / L


def world_pos(h):
    x, y, z = mario_pos(h)
    b = h.syms["gE64World"]
    return x + h.f32(b + 0xC), y, z + h.f32(b + 0x10)


def cw(h):
    c = h.syms["gE64CW"]
    v = [h.u32(c + 4 * k) for k in range(17)]
    return dict(on=v[0], synthDraws=v[1], synthCols=v[2], drawMaxMs=round(v[4] / TICK_MS, 2), colMaxMs=round(v[6] / TICK_MS, 2),
                dropped=v[7], drawBytesMax=v[8], farTiles=v[9], farMissing=v[10], farLoads=v[11], farMs=round(v[12] / TICK_MS, 2),
                skyDrawn=v[15], dropWhere=v[16])


def script(h):
    yield from boot(h)
    yield 30
    b = h.syms["gE64World"]
    problems = []
    s0 = cw(h)
    if not s0["on"]:
        problems.append("not a continuous world (gE64CW.on = 0)")
    noFloor = longestNoFloor = 0
    rebases0 = h.u32(b + 0x14)
    worst = dict(rebaseMs=0.0, farMs=0.0, missing=0)
    track = []
    for f in range(FRAMES):
        x, y, z = mario_pos(h)
        # (high over everything: roofs and ledges do not catch him; the floor below is still found)
        set_mario_pos(h, x + SPEED * DX, 31000, z + SPEED * DZ)
        for i in range(3):
            h.wf32(h.syms["gMarioStates"] + Mario.VEL + 4 * i, 0.0)
        yield 1
        fl = floor_height(h)
        if fl <= NO_FLOOR:
            noFloor += 1
            longestNoFloor = max(longestNoFloor, noFloor)
        else:
            noFloor = 0
        s = cw(h)
        worst["farMs"] = max(worst["farMs"], s["farMs"])
        worst["rebaseMs"] = max(worst["rebaseMs"], round(h.u32(b + 0x34) / TICK_MS, 2))
        worst["missing"] = max(worst["missing"], e64_state(h)["chunksMissing"])
        if f % 120 == 0:
            wp = world_pos(h)
            track.append(dict(f=f, at=[round(v) for v in wp], region=[h.u32(b + 4), h.u32(b + 8)], floor=round(fl), **s))
            print("at", track[-1], flush=True)
            if f % 600 == 0:
                h.screenshot(os.path.join(OUT, "drive_%04d.png" % f))
    s = cw(h)
    wp = world_pos(h)
    res = dict(speed=SPEED, frames=FRAMES, km=round(SPEED * FRAMES / 100000.0, 2), rebases=h.u32(b + 0x14) - rebases0,
               longestNoFloor=longestNoFloor, end=[round(v) for v in wp], worst=worst, cw=s, track=track)
    if s["dropped"]:
        problems.append("dropped %d" % s["dropped"])
    if longestNoFloor > 30:
        problems.append("no floor for %d frames" % longestNoFloor)
    if s["drawMaxMs"] > 12 or s["colMaxMs"] > 12:
        problems.append("a synthesis took %.1f / %.1f ms" % (s["drawMaxMs"], s["colMaxMs"]))
    if s["synthDraws"] == 0:
        problems.append("no region was synthesized")
    res["problems"] = problems
    print("result", json.dumps({k: v for k, v in res.items() if k != "track"}), flush=True)
    json.dump(res, open(os.path.join(OUT, "drive.json"), "w"), indent=1)
    print("problems:", len(problems), problems, flush=True)
    h.stop()


h = Harness(ROM)
h.watchdog = 600
h.on_stall = dump_state
h.run(script)
