#!/usr/bin/env python3
"""The assist's look-ahead (e64_plane.c avoid()): low over a city, hands off, does the plane keep off the buildings?
   python3 tests/n64/emu/plane_avoid.py ROM OUT [ALT_M] [FRAMES]

A plane is summoned over the spawn, then flown hands off at ALT_M metres over the start's ground (default 40: below
the tall roofs) on 8 headings, FRAMES game frames each (default 240, after 20 not counted: a plane put right in front
of a wall has no chance), once with the assist on and once off. Counted
per run: the hits (crashes + bounces: walls, roofs, hard touch-downs) and the frames the assist steered clear.
Passes when the assisted runs hit at most a quarter as often as the unassisted ones (or at most once). mupen64plus. Writes OUT/avoid.json."""
import json
import math
import os
import sys
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
ALT = float(sys.argv[3]) if len(sys.argv) > 3 else 40.0
FRAMES = int(sys.argv[4]) if len(sys.argv) > 4 else 240
os.makedirs(OUT, exist_ok=True)
res = dict(alt=ALT, frames=FRAMES, runs=[])


def pst(h):
    b = h.syms["gE64Plane"]
    return dict(pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C), mstate=h.s32(b + 0x30),
                pstate=h.s32(b + 0x2C), agl=h.f32(b + 0x34), crashes=h.s32(b + 0x48), bounces=h.s32(b + 0x4C),
                ceil=h.f32(b + 0x70), avoids=h.s32("gE64PlaneAvoids") if "gE64PlaneAvoids" in h.syms else 0)


def ctl(h, on=True, summon=False):
    b = h.syms["gE64Plane"]
    # (bit 3: no explosions -- a fatal hit bounces as before, so the run goes on and counts every hit)
    h.w32(b + 0x68, (1 if on else 0) | (2 if summon else 0) | 8)
    h.w8(b + 0x6C, 0)
    h.w8(b + 0x6D, 0)
    h.w16(b + 0x6E, 0)


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def place(h, y, yaw):
    b = h.syms["gE64Plane"]
    f = (math.sin(yaw), 0.0, math.cos(yaw))
    h.wf32(b + 8, y)
    for k in range(3):
        h.wf32(b + 0x10 + 4 * k, f[k])
        h.wf32(b + 0x80 + 4 * k, f[k])
        h.wf32(b + 0x8C + 4 * k, (0.0, 1.0, 0.0)[k])
        h.wf32(b + 0x98 + 4 * k, (f[2], 0.0, -f[0])[k])
    h.wf32(b + 0x1C, 110.0)
    h.wf32(b + 0x20, 0.8)
    h.w32(b + 0x2C, 2)        # PS_AIR


def script(h):
    yield from boot(h)
    x, y0, z = mario_pos(h)
    yield from teleport(h, x, y0 + 1500, z, settle=2)
    ctl(h, summon=True)
    yield 10
    ctl(h)
    b = h.syms["gE64Plane"]
    for assist in (1, 0):
        hits = avoids = 0
        for k in range(8):
            yaw = k * math.pi / 4
            h.w32(b + 0x5C, assist)
            # (where it is: a world rebases its frame as it flies) at the height, on the heading
            place(h, y0 + ALT / 0.01, yaw)
            # (the first 20 frames are not counted: a plane put right in front of a wall has no chance)
            for f in range(20):
                ctl(h)
                yield from game_frame(h)
            s0 = pst(h)
            for f in range(FRAMES):
                ctl(h)
                yield from game_frame(h)
            s1 = pst(h)
            n = (s1["crashes"] - s0["crashes"]) + (s1["bounces"] - s0["bounces"])
            a = s1["avoids"] - s0["avoids"]
            hits += n
            avoids += a
            print("assist %d heading %d: hits %d, avoiding %d frames, mstate %d" % (assist, k * 45, n, a, s1["mstate"]), flush=True)
            if k == 2:
                h.screenshot(os.path.join(OUT, "avoid_assist%d.png" % assist))
            if s1["mstate"] != 2:
                ctl(h, summon=True)
                yield 10
                ctl(h)
        res["runs"].append(dict(assist=assist, hits=hits, avoidFrames=avoids))


h = Harness(ROM)
h.watchdog = 60
h.run(script)
on = next((r for r in res["runs"] if r["assist"] == 1), None)
off = next((r for r in res["runs"] if r["assist"] == 0), None)
ok = bool(on and off and on["hits"] <= max(1, off["hits"] / 4))
res["pass"] = ok
json.dump(res, open(os.path.join(OUT, "avoid.json"), "w"), indent=1)
print(json.dumps(res))
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
