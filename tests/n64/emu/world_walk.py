#!/usr/bin/env python3
"""Seamless worlds (blob v4, docs/WORLD_STREAMING.md): Mario crosses region borders in the emulator.
   python3 tests/n64/emu/world_walk.py out/roms/<world>.z64 out/worldtest/<name> [--shots]

1. boot: the world is on, the start frame's windows are loaded, Mario stands on ground
2. walk: Mario runs in a straight line (east, then south, west, north) across several region borders; every frame
   his WORLD position (frame + the frame's centre) must move on smoothly (no jump at a rebase), he must keep a
   floor, the rebases must happen
3. teleports (gE64World.teleport, world units) to far points of the world: recentre, he lands on a floor,
   chunks are drawn and the pages arrive (chunksMissing falls to 0)
4. nothing was dropped (gE64World.dropped == 0), the slowest rebase in ms
Writes OUT/result.json (+ screenshots with --shots)."""
import os
import sys
import json
import math
import struct
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
SHOTS = "--shots" in sys.argv
os.makedirs(OUT, exist_ok=True)
BLOB = blob_rom_of(ROM)


def world_header(rom):
    with open(rom, "rb") as f:
        f.seek(BLOB)
        head = f.read(0x100)
        ver = struct.unpack(">I", head[4:8])[0]
        world = struct.unpack(">I", head[0x90:0x94])[0]
        assert head[:4] == b"E64L" and ver == 4 and world >> 24 == 0x0E, "not a world blob"
        f.seek(BLOB + (world & 0xFFFFFF))
        w = f.read(0x60)
    s32 = lambda o: struct.unpack(">i", w[o:o + 4])[0]
    u16 = lambda o: struct.unpack(">H", w[o:o + 2])[0]
    return dict(R=u16(2), nx=w[4], nz=w[5], x0=s32(8), z0=s32(12), spawnX=s32(0x10), spawnZ=s32(0x14),
                startI=u16(0x18), startJ=u16(0x1A), borderX=s32(0x1C), borderZ=s32(0x20))


W = world_header(ROM)
print("world", W, flush=True)
res = dict(world=W, walk=[], teleports=[], problems=[])


def ws(h):
    b = h.syms["gE64World"]
    return dict(on=h.s32(b), fi=h.s32(b + 4), fj=h.s32(b + 8), cx=h.f32(b + 0xC), cz=h.f32(b + 0x10),
                rebases=h.s32(b + 0x14), recentres=h.s32(b + 0x18), colLoads=h.s32(b + 0x1C), drawLoads=h.s32(b + 0x20),
                surfaces=h.s32(b + 0x24), nodes=h.s32(b + 0x28), objects=h.s32(b + 0x2C), collected=h.s32(b + 0x30),
                lastTicks=h.u32(b + 0x34), maxTicks=h.u32(b + 0x38), dropped=h.s32(b + 0x4C), blocksFree=h.s32(b + 0x50))


def world_pos(h):
    x, y, z = mario_pos(h)
    s = ws(h)
    return x + s["cx"], y, z + s["cz"]


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


def tp(h, x, y, z):
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, float(x))
    h.wf32(b + 0x44, float(y))
    h.wf32(b + 0x48, float(z))
    h.w32(b + 0x3C, 1)


def run_line(h, dx, dz, frames, label):
    """run with the stick towards a far point in the world direction (dx, dz); per frame the world position"""
    s0 = ws(h)
    last = world_pos(h)
    jumps = 0
    no_floor = 0
    rebases0 = s0["rebases"]
    falls = 0
    for f in range(frames):
        wx, wy, wz = world_pos(h)
        s = ws(h)
        # a far target in frame coordinates (the frame moves: recompute every frame)
        tx, tz = wx + dx * 100000 - s["cx"], wz + dz * 100000 - s["cz"]
        h.press(0, stick_towards(h, tx, tz, mag=127))
        yield 1
        p = world_pos(h)
        step = math.hypot(p[0] - last[0], p[2] - last[2])
        if step > 120:
            jumps += 1
            if jumps <= 3:
                problem("%s: world position jumped %.0f units at frame %d (%s -> %s)" % (label, step, f, [round(v) for v in last], [round(v) for v in p]))
        if p[1] < last[1] - 400:
            falls += 1
        fl = floor_height(h)
        if fl < NO_FLOOR:
            no_floor += 1
        last = p
    h.release()
    s1 = ws(h)
    rec = dict(label=label, frames=frames, rebases=s1["rebases"] - rebases0, jumps=jumps, noFloorFrames=no_floor,
               falls=falls, end=[round(v) for v in last], region=[s1["fi"], s1["fj"]],
               surfaces=s1["surfaces"], nodes=s1["nodes"], objects=s1["objects"], lastMs=round(s1["lastTicks"] / 46875.0, 1))
    print("walk", rec, flush=True)
    res["walk"].append(rec)
    if SHOTS:
        h.screenshot(os.path.join(OUT, "walk_%s.png" % label))


def script(h):
    yield from boot(h)
    yield 30
    s = ws(h)
    st = e64_state(h)
    res["boot"] = dict(world=s, chunksDrawn=st["chunksDrawn"], missing=st["chunksMissing"], cache=st["cacheSize"],
                       mario=[round(v) for v in world_pos(h)], floor=round(floor_height(h)))
    print("boot", res["boot"], flush=True)
    if not s["on"]:
        problem("the world is not on")
    if s["surfaces"] == 0:
        problem("no world surfaces after boot")
    if SHOTS:
        h.screenshot(os.path.join(OUT, "boot.png"))
    for dx, dz, label in [(1, 0, "east"), (0, 1, "south"), (-1, 0, "west"), (0, -1, "north")]:
        yield from run_line(h, dx, dz, 420, label)
    # glide: Mario carried 80 units a frame in a straight line high over the city (walls do not stop him): many
    # rebases in a row, each one's cost
    for dx, dz, label in [(1, 0, "glide_east"), (0, 1, "glide_south"), (-1, -1, "glide_nw")]:
        s0 = ws(h)
        costs = []
        last_reb = s0["rebases"]
        for f in range(300):
            x, y, z = mario_pos(h)
            set_mario_pos(h, x + 80 * dx, 9000, z + 80 * dz)
            for i in range(3):
                h.wf32(h.syms["gMarioStates"] + Mario.VEL + 4 * i, 0.0)
            yield 1
            s = ws(h)
            if costs:
                # the regions that come after a rebase load on the next frames: the slowest such frame
                for k in (6, 7):  # the slowest frame of unlinking the dying regions / building the new ones
                    costs[-1][k] = max(costs[-1][k], round(h.u32(h.syms["gE64World"] + 0x54 + 4 * k) / 46875.0, 1))
            if s["rebases"] != last_reb:
                b = h.syms["gE64World"]
                costs.append([round(h.u32(b + 0x54 + 4 * k) / 46875.0, 1) for k in range(8)])
                last_reb = s["rebases"]
            wx = world_pos(h)
            if abs(wx[0]) > W["borderX"] - 2000 or abs(wx[2]) > W["borderZ"] - 2000:
                break
        st = e64_state(h)
        rec = dict(label=label, rebases=len(costs), ms=costs, missing=st["chunksMissing"], at=[round(v) for v in world_pos(h)])
        print("glide", rec, flush=True)
        res.setdefault("glide", []).append(rec)
        if SHOTS:
            h.screenshot(os.path.join(OUT, "%s.png" % label))
    # teleports to far corners and the middle
    R = W["R"]
    pts = []
    for fx, fz in [(0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8), (0.5, 0.5)]:
        pts.append((W["x0"] + fx * W["nx"] * R, W["z0"] + fz * W["nz"] * R))
    for k, (x, z) in enumerate(pts):
        tp(h, x, 30000, z)  # (high up, then straight onto the top floor there: the ground may lie as low as -28000)
        yield 2
        fl = floor_height(h)
        if fl > NO_FLOOR:
            mx, _, mz = mario_pos(h)
            set_mario_pos(h, mx, fl + 200, mz)
        for _ in range(200):
            yield 1
            if action(h) & 0x800 == 0 and floor_height(h) > NO_FLOOR and abs(mario_pos(h)[1] - floor_height(h)) < 5:
                break
        for _ in range(150):
            yield 1
            if e64_state(h)["chunksMissing"] == 0:
                break
        yield 10
        s = ws(h)
        st = e64_state(h)
        rec = dict(target=[round(x), round(z)], at=[round(v) for v in world_pos(h)], floor=round(floor_height(h)),
                   region=[s["fi"], s["fj"]], recentres=s["recentres"], chunksDrawn=st["chunksDrawn"],
                   missing=st["chunksMissing"], surfaces=s["surfaces"], nodes=s["nodes"], objects=s["objects"], ms=round(s["lastTicks"] / 46875.0, 1))
        print("teleport", rec, flush=True)
        res["teleports"].append(rec)
        if floor_height(h) < NO_FLOOR:
            problem("teleport %d: no floor at %s" % (k, rec["at"]))
        if st["chunksDrawn"] == 0:
            problem("teleport %d: nothing drawn" % k)
        if SHOTS:
            h.screenshot(os.path.join(OUT, "tp%d.png" % k))
    s = ws(h)
    res["end"] = s
    res["maxRebaseMs"] = round(s["maxTicks"] / 46875.0, 1)
    if s["dropped"]:
        problem("dropped %d (surfaces / nodes / objects / blocks that did not fit)" % s["dropped"])
    if not any(w["rebases"] for w in res["walk"]):
        problem("no rebase while walking")
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
json.dump(res, open(os.path.join(OUT, "result.json"), "w"), indent=1)
print("problems:", len(res["problems"]), "max rebase ms", res.get("maxRebaseMs"), flush=True)
