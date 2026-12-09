#!/usr/bin/env python3
"""Moloch's model, looked at on its own in the game (GLideN64, M64_RES=1280x960): the idol held in a pose in the middle
of its pit (gE64Temple.test bit 14: e64t_boss.c skips the fight and only poses it from sB), the overlay's cinematic
camera held on set spots (sCam, as test_temple.py's sheet does).

Shots (OUT/mm_<pose>_<view>.png):
  rest (standing): front, three-quarters from both sides, side, back, below, the fight camera, the torso and three
  head close-ups (three-quarter, front, side)
  the extreme poses from the three-quarter front and the side: seated (the throne pose), the slam's raise, kneeling (the
  stagger), the roar (jaw wide), a stride at its widest both ways, the charge (head down); a few close-ups of them
usage: moloch_model.py ROM OUT   (the ROM: out/roms/lsj.z64; MM_ONLY=pose_view,... limits the shots; a contact sheet:
tests/base/temple_sheet.py OUT SHEET.jpg ROWS.json)
"""
import json
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
res = E.Result("moloch_model")
LEVEL_TEMPLE = 24
A_WALK, A_CHARGE, A_IDLE = 0, 8, 11
data = open(rom, "rb").read()
import struct
B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
_, dx, dy, dz, dyaw, k = next(o for o in objects if o[0] == 8)
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)

# the idol stands at the pit's middle facing +z (the way in); units (its horns' tips ~1500 up)
BX, BY, BZ = 0.0, 0.0, -300.0
VIEWS = {
    "front": ((0, 650, 1550), (0, 640, 0)),
    "q34": ((1080, 760, 1120), (0, 640, 0)),
    "side": ((1550, 660, 0), (0, 640, 0)),
    "back": ((-380, 820, -1500), (0, 680, 0)),
    "below": ((260, 40, 720), (0, 760, 0)),
    "head": ((380, 930, 760), (0, 870, 150)),
    "headf": ((0, 900, 800), (0, 880, 150)),
    "heads": ((760, 900, 220), (0, 880, 150)),
    "torso": ((520, 640, 820), (0, 600, 80)),
    "fight": ((-700, 1100, 1900), (0, 560, 0)),
    "q34l": ((-1080, 760, 1120), (0, 640, 0)),
}
POSES = {   # stand, kneel, armsUp, jaw, action, timer
    "rest": (1.0, 0.0, 0.0, 0.0, A_IDLE, 0),
    "seated": (0.0, 0.0, 0.0, 0.0, A_IDLE, 0),
    "slam": (1.0, 0.0, 1.0, 0.4, A_IDLE, 0),
    "kneel": (1.0, 1.0, 0.0, 0.3, A_IDLE, 0),
    "roar": (1.0, 0.0, 0.0, 1.0, A_IDLE, 0),
    "stride": (1.0, 0.0, 0.0, 0.0, A_WALK, 12),
    "stride2": (1.0, 0.0, 0.0, 0.0, A_WALK, 36),
    "charge": (1.0, 0.0, 0.0, 0.2, A_CHARGE, 0),
}
SHOTS = [("rest", v) for v in ("front", "q34", "side", "back", "below", "head", "headf", "heads", "torso", "fight", "q34l")] + \
    [(p, v) for p in ("seated", "slam", "kneel", "roar", "stride", "stride2", "charge") for v in ("q34", "side")] + \
    [("roar", "head"), ("roar", "heads"), ("slam", "below"), ("slam", "back"), ("kneel", "front"), ("kneel", "torso"),
     ("seated", "front"), ("seated", "torso"), ("charge", "head")]
ONLY = os.environ.get("MM_ONLY")
if ONLY:
    SHOTS = [x for x in SHOTS if "%s_%s" % x in ONLY.split(",")]


def S(h, off):
    return h.s32(h.syms["gE64Temple"] + off)


def cam_at(h, eye, focus):
    a = h.syms["sCam"]
    h.w32(a, 1)
    h.w32(a + 4, 0)
    h.w32(a + 8, 0)
    for off, v in ((0x0C, eye), (0x18, focus), (0x24, eye), (0x30, focus), (0x3C, eye), (0x48, focus)):
        for i in range(3):
            h.wf32(a + off + 4 * i, float(v[i]))


def pose(h, p):
    st, kn, au, jaw, act, tm = POSES[p]
    b = h.syms["sB"]
    h.w32(b + 4, act)
    h.w32(b + 8, tm)
    h.w32(b + 12, 0)
    h.wf32(b + 24, kn)
    h.wf32(b + 28, st)
    h.wf32(b + 32, jaw)
    h.wf32(b + 36, au)
    h.w32(b + 44, 230)
    o = h.u32(b)
    h.wf32(o + 0xA0, BX)
    h.wf32(o + 0xA4, BY)
    h.wf32(o + 0xA8, BZ)
    h.w32(o + 0xD4, 0)
    h.w32(o + 0xC8, 0)


def wait_area(h, a, frames=900):
    for _ in range(frames):
        yield 1
        if S(h, 0x04) == a and S(h, 0x00):
            return


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    yield 200
    h.w32(h.syms["gE64Temple"] + 0x60, 5 << 8)
    yield from wait_area(h, 5)
    yield 60
    h.w32(h.syms["gE64Temple"] + 0x60, 0x4000)
    E.set_pos(h, 0, 0, 2150)       # (Mario out of the way, by the entrance)
    res.check("the pit, the idol held", S(h, 0x04) == 5 and h.u32(h.syms["sB"]) != 0, "area %d" % S(h, 0x04))
    h.w32(h.syms["gE64HudForce"], 2)      # (no counters)
    for p, v in SHOTS:
        h.w32(h.syms["sText"] + 4, 0)      # (no area name)
        pose(h, p)
        eye, foc = VIEWS[v]
        cam_at(h, [eye[0] + BX, eye[1] + BY, eye[2] + BZ], [foc[0] + BX, foc[1] + BY, foc[2] + BZ])
        for _ in range(6):
            E.set_pos(h, 0, 0, 2150)
            pose(h, p)
            yield 2
        h.screenshot(os.path.join(out, "mm_%s_%s.png" % (p, v)))
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)


E.run(rom, script, save_dir=os.path.join(out, "save"), watchdog=120)
