#!/usr/bin/env python3
"""The plane in a seamless world (e64_plane.c, docs/knowledge/engineering/plane.md), mupen64plus.
   python3 tests/n64/emu/plane_world.py out/plane/<world>.z64 OUT [SPEEDS]

1. flight: Mario is put by the generator's first plane spot (blob header 0x98), B gets him in, full throttle, the
   assisted take-off along the spot's run, a climb, a turn over the city across region borders, a descent and a
   landing (anywhere: a street, a roof, a park, water), the brakes, out with Z. Screenshots and the HUD's state.
2. streaming at speed: a summoned plane flies straight lines across the world at forced speeds (units a frame);
   for each speed: the frames in which chunks near the camera wait for their page (gE64.chunksMissingNear), the
   longest wait, the frame rate. The fastest speed where the near chunks keep up (longest wait <= 2 frames, waiting
   in <= 2 % of the frames) is the world speed cap (E64_PLANE_WORLD_CAP).
Writes OUT/result.json."""
import os
import sys
import json
import math
import struct
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
SPEEDS = [int(v) for v in sys.argv[3].split(",")] if len(sys.argv) > 3 else [60, 90, 120, 150, 180]
os.makedirs(OUT, exist_ok=True)
res = dict(flight={}, stream=[], problems=[])
A, B, Z, CUP = 0x8000, 0x4000, 0x2000, 0x0008
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE = range(4)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


def ws(h):
    b = h.syms["gE64World"]
    return dict(on=h.s32(b), cx=h.f32(b + 0xC), cz=h.f32(b + 0x10), rebases=h.s32(b + 0x14), recentres=h.s32(b + 0x18))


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


def fly(h, frames, sx=0, sy=0, buttons=0, log=None, until=None):
    ctl(h, sx, sy, buttons)
    for f in range(frames):
        yield from game_frame(h)
        s = st(h)
        if log is not None and f % 20 == 0:
            w = ws(h)
            log.append((round(s["pos"][0] + w["cx"]), round(s["pos"][1]), round(s["pos"][2] + w["cz"]), round(s["speed"], 1), s["pstate"], round(s["agl"])))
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


def set_course(h, yaw):
    """the flown plane level on a heading (SM64 yaw), its path along it"""
    b = h.syms["gE64Plane"]
    f = (math.sin(yaw / 32768 * math.pi), 0.0, math.cos(yaw / 32768 * math.pi))
    u = (0.0, 1.0, 0.0)
    l = (f[2], 0.0, -f[0])   # up x fwd
    for k in range(3):
        h.wf32(b + 0x10 + 4 * k, f[k])
        h.wf32(b + 0x80 + 4 * k, f[k])
        h.wf32(b + 0x8C + 4 * k, u[k])
        h.wf32(b + 0x98 + 4 * k, l[k])


def script(h):
    yield from boot(h)
    sp = spots(ROM)
    res["spots"] = sp
    print("spots", sp, flush=True)
    if not sp:
        problem("no plane spots in the blob (an old blob?): the streaming part only")
    else:
        yield from flight(h, sp[0])
    yield from stream(h)


def flight(h, s0):
    # ---- 1: the flight from the first spot: put Mario beside its cockpit (the plane's left, ahead of the wing)
    a = s0["yaw"] / 32768 * math.pi
    fx, fz = math.sin(a), math.cos(a)
    lx, lz = fz, -fx
    tp = (s0["x"] + fx * 150 + lx * 220, s0["y"] + 150, s0["z"] + fz * 150 + lz * 220)
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, tp[0]); h.wf32(b + 0x44, tp[1]); h.wf32(b + 0x48, tp[2]); h.w32(b + 0x3C, 1)
    for _ in range(300):
        yield 2
        if st(h)["count"] >= 1 and action(h) & 0x800 == 0:
            break
    yield 30
    h.screenshot(os.path.join(OUT, "1_spot.png"))
    s = st(h)
    fl = res["flight"]
    fl["parked"] = s["count"]
    if s["count"] < 1:
        problem("no plane parked at the spot")
    ctl(h, on=False)
    h.press(0x40)    # B (the harness's bit)
    yield 6
    h.release()
    for _ in range(40):
        yield 2
        if st(h)["mstate"] == MS_FLY:
            break
    s = st(h)
    fl["boarded"] = s["mstate"] == MS_FLY
    if s["mstate"] != MS_FLY:
        problem("B did not get Mario in (mstate %d, action %x)" % (s["mstate"], action(h)))
        # (the rest of the flight from a summoned one)
        ctl(h, summon=True)
        yield 10
    log = []
    w0 = ws(h)
    yield from fly(h, 500, buttons=A, log=log, until=lambda s: s["pstate"] == PS_AIR and s["agl"] > 200)
    s = st(h)
    fl["takeoff"] = s["takeoffs"] >= 1 and s["pstate"] == PS_AIR
    if not fl["takeoff"]:
        problem("no take-off (pstate %d takeoffs %d crashes %d)" % (s["pstate"], s["takeoffs"], s["crashes"]))
    h.screenshot(os.path.join(OUT, "2_takeoff.png"))
    yield from fly(h, 90, sy=-30, log=log)
    yield from fly(h, 60, sx=40, log=log)
    h.screenshot(os.path.join(OUT, "3_bank.png"))
    yield from fly(h, 200, sx=40, sy=-5, log=log)
    yield from fly(h, 200, log=log)
    h.screenshot(os.path.join(OUT, "4_city.png"))
    ctl(h, 0, 0, CUP)
    yield 4
    yield from fly(h, 40, log=log)
    h.screenshot(os.path.join(OUT, "5_cockpit.png"))
    ctl(h, 0, 0, CUP)
    yield 4
    s = st(h)
    fl["cruise"] = dict(kmh=round(s["kmh"]), alt=round(s["alt"]), speed=round(s["speed"], 1), ceil=round(s["ceil"]))
    yield from fly(h, 30, buttons=B, log=log)
    yield from fly(h, 900, sy=35, log=log, until=lambda s: s["pstate"] == PS_GROUND)
    s = st(h)
    h.screenshot(os.path.join(OUT, "6_landed.png"))
    fl["landed"] = s["pstate"] == PS_GROUND
    fl["bounces"], fl["crashes"] = s["bounces"], s["crashes"]
    if not fl["landed"]:
        problem("no landing (pstate %d)" % s["pstate"])
    t0 = s["takeoffs"]
    yield from fly(h, 300, buttons=B, until=lambda s: s["speed"] < 3)
    s = st(h)
    fl["stayedDown"] = s["takeoffs"] == t0 and s["pstate"] == PS_GROUND
    if not fl["stayedDown"]:
        problem("took off again on the roll-out under B (takeoffs %d -> %d, pstate %d, speed %.1f)" % (t0, s["takeoffs"], s["pstate"], s["speed"]))
    ctl(h, 0, 0, Z)
    yield 6
    ctl(h, on=False)
    yield 60
    s = st(h)
    fl["out"] = s["mstate"] == MS_NONE and action(h) != 0
    if not fl["out"]:
        problem("Z did not get Mario out after the landing (mstate %d, action %x)" % (s["mstate"], action(h)))
    fl["rebases"] = ws(h)["rebases"] - w0["rebases"]
    fl["route"] = log
    print("flight", json.dumps({k: v for k, v in fl.items() if k != "route"}), flush=True)
    h.screenshot(os.path.join(OUT, "7_out.png"))


def stream(h):
    # ---- 2: streaming at speed: straight lines through the world's middle, the speed forced every frame
    yield from teleport(h, mario_pos(h)[0], mario_pos(h)[1] + 1500, mario_pos(h)[2], settle=2)
    ctl(h, summon=True)
    yield 10
    ctl(h)
    pb = h.syms["gE64Plane"]
    heading = 0
    for v in SPEEDS:
        h.wf32(pb + 0x60, 400.0)          # (the cap off: the speed is forced)
        frames = missing = streak = longest = 0
        t0, v0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
        rb0 = ws(h)["rebases"]
        # 3 legs, each turned towards the world's middle
        for leg in range(3):
            s = st(h)
            w = ws(h)
            wx, wz = s["pos"][0] + w["cx"], s["pos"][2] + w["cz"]
            to_mid = math.atan2(-wx, -wz)
            heading = int(to_mid / math.pi * 32768 + (leg - 1) * 0x1800) & 0xFFFF
            set_course(h, heading)
            for f in range(min(240, int(22000 / v))):   # (a leg of ~22000 units: inside the world)
                h.wf32(pb + 0x1C, float(v))
                ctl(h)
                yield from game_frame(h)
                frames += 1
                m = e64_state(h)["chunksMissingNear"]
                if m > 0:
                    missing += 1
                    streak += 1
                    longest = max(longest, streak)
                else:
                    streak = 0
                if st(h)["mstate"] != MS_FLY:
                    problem("speed %d: not flying any more" % v)
                    break
        t1, v1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
        fps = (t1 - t0) * 60.0 / max(1, v1 - v0)
        r = dict(speed=v, kmh=round(v * 30 * 3.6 * 0.01, 0), frames=frames, missingFrames=missing, longestWait=longest,
                 share=round(missing / max(1, frames), 4), fps=round(fps, 1), rebases=ws(h)["rebases"] - rb0, agl=round(st(h)["agl"]))
        print("stream", json.dumps(r), flush=True)
        res["stream"].append(r)
        h.screenshot(os.path.join(OUT, "8_speed_%d.png" % v))
    ok = [r["speed"] for r in res["stream"] if r["longestWait"] <= 2 and r["share"] <= 0.02]
    res["maxSpeed"] = max(ok) if ok else 0
    ctl(h, on=False)


h = Harness(ROM)
h.watchdog = 60
h.run(script)
json.dump(res, open(os.path.join(OUT, "result.json"), "w"), indent=1)
print("RESULT", "PASS" if not res["problems"] else "FAIL", "max streaming speed", res.get("maxSpeed"))
sys.exit(0 if not res["problems"] else 1)
