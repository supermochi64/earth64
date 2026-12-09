#!/usr/bin/env python3
"""A plane spot in a level (not a world: tests/n64/emu/plane_world.py does those): Mario is put beside the first spot's
cockpit, B gets him in, full throttle, the assisted take-off along the spot's heading, the climb-out. Screenshots:
the parked plane, the run, the lift-off, the climb-out looking back along the run. mupen64plus.
   python3 tests/n64/emu/plane_spot_takeoff.py ROM OUT [SPOT_INDEX]
Writes OUT/takeoff.json; passes when Mario boarded, took off and has not hit anything by 150 frames after lift-off."""
import json
import math
import os
import sys
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
IDX = int(sys.argv[3]) if len(sys.argv) > 3 else 0
os.makedirs(OUT, exist_ok=True)
import struct

A, B, Z, CUP = 0x8000, 0x4000, 0x2000, 0x0008
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE = range(4)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)


def st(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                throttle=h.f32(b + 0x20), pstate=h.s32(b + 0x2C), mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34),
                takeoffs=h.s32(b + 0x40), landings=h.s32(b + 0x44), crashes=h.s32(b + 0x48), bounces=h.s32(b + 0x4C),
                count=h.s32(b + 0x58), cap=h.f32(b + 0x60), summons=h.s32(b + 0x64), ceil=h.f32(b + 0x70),
                maxSpeed=h.f32(b + 0x7C), spots=h.s32(b + 0xA4), capFrames=h.s32(b + 0xA8), kmh=h.f32(b + 0xAC), alt=h.f32(b + 0xB0))


def ctl(h, sx=0, sy=0, buttons=0, on=True, summon=False):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, (1 if on else 0) | (2 if summon else 0))
    h.w8(b + 0x6C, sx & 0xFF)
    h.w8(b + 0x6D, sy & 0xFF)
    h.w16(b + 0x6E, buttons)


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def trace_row(h, s):
    """(x, y, z, heading in degrees (the HUD's: 0 north = -z, 90 east = +x), speed, state, agl, bank, hits, avoid frames,
    avoid side, border turn, run abort, avoid climb)"""
    b = h.syms["gE64Plane"]
    dx, dz = h.f32(b + 0x10), h.f32(b + 0x18)
    hdg = round(math.degrees(math.atan2(dx, -dz)) % 360)
    bank = round(math.degrees(math.asin(max(-1.0, min(1.0, h.f32(b + 0x9C))))))
    av = h.s32("gE64PlaneAvoids") if "gE64PlaneAvoids" in h.syms else -1
    # (the assist's state, when the ELF has it: the avoid's side and climb (degrees), the border turn, the run's abort)
    ex = tuple(h.s32(n) if n in h.syms else None for n in ("sAvoidSide", "sBorderRot", "sRunAbort"))
    ac = round(h.s16("sAvoidClimb") * 360 / 65536) if "sAvoidClimb" in h.syms else None
    return (round(s["pos"][0]), round(s["pos"][1]), round(s["pos"][2]), hdg, round(s["speed"], 1), s["pstate"], round(s["agl"]),
            bank, s["crashes"] + s["bounces"], av) + ex + (ac,)


TRACE = []


def fly(h, frames, sx=0, sy=0, buttons=0, log=TRACE, until=None):
    ctl(h, sx, sy, buttons)
    for f in range(frames):
        yield from game_frame(h)
        s = st(h)
        if log is not None and f % 5 == 0:
            log.append(trace_row(h, s))
        if until and until(s):
            return


def spots(rom):
    """the plane spots from the blob's header (0x98) in the ROM"""
    data = open(rom, "rb").read()
    br = blob_rom_of(rom)
    seg = struct.unpack(">I", data[br + 0x98: br + 0x9C])[0]
    if seg == 0:
        return []
    o = br + (seg & 0xFFFFFF)
    ver, n = struct.unpack(">HH", data[o: o + 4])
    out = []
    for i in range(n):
        x, z, y, yaw, run, kind = struct.unpack(">iihhHB", data[o + 8 + 16 * i: o + 8 + 16 * i + 15])
        out.append(dict(x=x, z=z, y=y, yaw=yaw & 0xFFFF, run=run, kind=kind))
    return out



res = dict(problems=[])


def script(h):
    yield from boot(h)
    sp = spots(ROM)
    res["spots"] = sp
    s0 = sp[IDX]
    a = s0["yaw"] / 32768 * math.pi
    fx, fz = math.sin(a), math.cos(a)
    lx, lz = fz, -fx
    # (on the water, kind 6: he swims up to it -- boarding from the surface; a few tries while he bobs up)
    water = s0["kind"] == 6
    yield from teleport(h, s0["x"] + fx * 150 + lx * 220, s0["y"] + (20 if water else 100), s0["z"] + fz * 150 + lz * 220, settle=90 if water else 60)
    h.screenshot(os.path.join(OUT, "1_parked.png"))
    s = st(h)
    res["parked"] = s["count"]
    ctl(h, on=False)
    for _ in range(8 if water else 1):
        h.press(0x40)    # B (the harness's bit)
        yield 6
        h.release()
        for _ in range(20):
            yield 2
            if st(h)["mstate"] == MS_FLY:
                break
        if st(h)["mstate"] != MS_NONE:
            break
    for _ in range(40):
        if st(h)["mstate"] == MS_FLY:
            break
        yield 2
    res["boarded"] = st(h)["mstate"] == MS_FLY
    if not res["boarded"]:
        res["mario"] = dict(pos=[round(v) for v in mario_pos(h)], action=hex(action(h)))
    if not res["boarded"]:
        res["problems"].append("B did not get Mario in")
        return
    s = st(h)
    c0 = s["crashes"] + s["bounces"]     # (from the run's start: a hit on the run counts too)
    yield from fly(h, 40, buttons=A)
    h.screenshot(os.path.join(OUT, "2_run.png"))
    # (the real lift-off: in the air and clear of the ground -- a hop over a bridge's hump on the run is not one)
    yield from fly(h, 600, buttons=A, until=lambda s: s["pstate"] == PS_AIR and s["agl"] > 150)
    s = st(h)
    res["takeoff"] = s["pstate"] == PS_AIR
    res["runUsed"] = round(math.hypot(s["pos"][0] - s0["x"], s["pos"][2] - s0["z"]))
    res["hops"] = sum(1 for a, b in zip(TRACE, TRACE[1:]) if a[5] != PS_AIR and b[5] == PS_AIR) - (1 if res["takeoff"] else 0)
    h.screenshot(os.path.join(OUT, "3_liftoff.png"))
    yield from fly(h, 150, buttons=A)
    s = st(h)
    h.screenshot(os.path.join(OUT, "4_climbout.png"))
    res["hitsAfterLiftoff"] = s["crashes"] + s["bounces"] - c0
    res["climbOut"] = dict(agl=round(s["agl"]), speed=round(s["speed"], 1), alt=round(s["alt"]))
    res["trace"] = TRACE
    if not res["takeoff"]:
        res["problems"].append("no take-off")
    if res["hitsAfterLiftoff"]:
        res["problems"].append("hit something climbing out")


h = Harness(ROM)
h.watchdog = 60
h.run(script)
json.dump(res, open(os.path.join(OUT, "takeoff.json"), "w"), indent=1)
print(json.dumps({k: v for k, v in res.items() if k not in ("spots", "trace")}))
print("RESULT", "PASS" if not res["problems"] else "FAIL")
sys.exit(0 if not res["problems"] else 1)
