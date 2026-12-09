#!/usr/bin/env python3
"""Street life shots (e64_life.c): people, cars and birds near Mario, from the test camera.

   python3 tests/n64/emu/life_look.py ROM OUT [x,z ...]

For the spawn and each place (level units; world units in a seamless world) Mario is put there and the life has a
few seconds to fill in; then three shots: a close one of the person nearest Mario (the camera 3.2 m off them, at
eye height), a street view from Mario's place along his facing (2.5 m up), and a high one looking down. Prints the
life's counters (people, cars, birds, ways in RAM, the update's CPU time) for each place. Also a bump test: Mario
is put on the nearest person and must not be hurt or stuck (they step aside)."""
import os
import struct
import sys
import math
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
PLACES = [tuple(float(v) for v in a.split(",")) for a in sys.argv[3:]]
os.makedirs(OUT, exist_ok=True)
with open(ROM, "rb") as f:
    f.seek(blob_rom_of(ROM))
    head = f.read(0x100)
WORLD = struct.unpack(">I", head[0x90:0x94])[0] != 0 and struct.unpack(">I", head[4:8])[0] >= 4
problems = []


def life(h):
    b = h.syms["gE64Life"]
    return dict(on=h.s32(b), people=h.s32(b + 4), cars=h.s32(b + 8), birds=h.s32(b + 12), drawn=h.s32(b + 16), ways=h.s32(b + 20),
                loads=h.s32(b + 24), carSpawns=h.s32(b + 28), ticks=h.u32(b + 32), bytes=h.u32(b + 36),
                near=(h.f32(b + 0x34), h.f32(b + 0x38), h.f32(b + 0x3C)), nearMode=h.s32(b + 0x40), dodges=h.s32(b + 0x4C),
                nearYaw=h.s32(b + 0x74),
                car=(h.f32(b + 0x50), h.f32(b + 0x54), h.f32(b + 0x58)), carMode=h.s32(b + 0x5C),
                bird=(h.f32(b + 0x60), h.f32(b + 0x64), h.f32(b + 0x68)), birdMode=h.s32(b + 0x6C), carSpeed=h.f32(b + 0x70))


def put(h, x, z):
    """Mario to (x, z) (level or world units), standing; yields"""
    if WORLD:
        b = h.syms["gE64World"]
        h.wf32(b + 0x40, x); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, z); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        set_mario_pos(h, x - cx, 30000, z - cz)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x - cx, fl + 50, z - cz, settle=20)
    else:
        set_mario_pos(h, x, 30000, z)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x, fl + 50, z, settle=20)


def shot(h, name, cam, foc, fov=50.0, hide_mario=False):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 8 | (2 if hide_mario else 0))
    for k in range(3):
        h.wf32(d + 4 + 4 * k, cam[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, fov)
    for _ in range(200):
        yield 1
        if e64_state(h)["chunksMissing"] == 0:
            break
    yield 4
    h.screenshot(os.path.join(OUT, name + ".png"))
    h.w32(d, 0)


def script(h):
    yield from boot(h)
    ms = h.syms["gMarioStates"]
    places = [None] + PLACES
    for n, pl in enumerate(places):
        if pl is not None:
            yield from put(h, pl[0], pl[1])
        yield 150
        L = life(h)
        mp = [h.f32(ms + 0x3C + 4 * k) for k in range(3)]
        yaw = h.s16(ms + 0x2E)
        print("place", n, "mario", [round(v) for v in mp], "life", {k: v for k, v in L.items() if k not in ("near", "car", "bird", "nearYaw")}, "near", [round(v) for v in L["near"]], "car", [round(v) for v in L["car"]], "bird", [round(v) for v in L["bird"]], flush=True)
        if not L["on"]:
            problems.append("place %d: no life in the blob" % n)  # (the street and above shots still come: a before)
        elif L["people"] == 0:
            problems.append("place %d: nobody about" % n)
        # the nearest person, close up: from the front a little to the side (their facing; 2.6 m off, eye height),
        # and from the side
        if L["nearMode"]:
            px, py, pz = L["near"]
            for tag, turn, dist in (("person", 0.35, 340), ("side", 1.4, 340)):
                a = L["nearYaw"] / 32768.0 * math.pi + turn
                cam = (px + math.sin(a) * dist, py + 130, pz + math.cos(a) * dist)
                yield from shot(h, "p%d_%s" % (n, tag), cam, (px, py + 95, pz), 40.0, hide_mario=True)
        # the nearest driving car and the nearest bird (from 600 / 350 units, towards Mario)
        for what, dist, up, fov in (("car", 450, 700, 50.0), ("bird", 260, 60, 40.0)):
            if L[what + "Mode"]:
                px, py, pz = L[what]
                dx, dz = mp[0] - px, mp[2] - pz
                dl = math.hypot(dx, dz) or 1.0
                yield from shot(h, "p%d_%s" % (n, what), (px + dx / dl * dist, py + up, pz + dz / dl * dist), (px, py + (60 if what == "car" else 5), pz), fov, hide_mario=True)
        # the street from Mario's place, and from above
        fx, fz = math.sin(yaw / 32768 * math.pi), math.cos(yaw / 32768 * math.pi)
        yield from shot(h, "p%d_street" % n, (mp[0] - fx * 200, mp[1] + 250, mp[2] - fz * 200), (mp[0] + fx * 1500, mp[1] + 80, mp[2] + fz * 1500), 60.0)
        yield from shot(h, "p%d_above" % n, (mp[0] - fx * 1200, mp[1] + 1400, mp[2] - fz * 1200), (mp[0] + fx * 600, mp[1], mp[2] + fz * 600), 55.0)
        # bump: Mario onto the nearest walker; they must step aside, he must not get hurt
        L = life(h)
        if L["nearMode"]:
            hp0 = h.s16(ms + 0xAE)
            d0 = L["dodges"]
            px, py, pz = L["near"]
            set_mario_pos(h, px + 30, py + 20, pz)
            yield 40
            L2 = life(h)
            hp1 = h.s16(ms + 0xAE)
            print("  bump: dodges", L2["dodges"] - d0, "health", hp0, "->", hp1, flush=True)
            if hp1 < hp0:
                problems.append("place %d: Mario got hurt bumping into someone" % n)
            if L2["dodges"] == d0:
                problems.append("place %d: nobody stepped aside" % n)
    print("problems", len(problems), problems, flush=True)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
