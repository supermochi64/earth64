#!/usr/bin/env python3
"""The flown jet outside a continuous world's core (docs/knowledge/engineering/continuous-world.md): a summoned jet is
flown straight out of the core at a forced speed; shots of it from the chase view inside the core and at a few
distances outside, and every few seconds the jet's model in RAM (e64_plane_*_dl and their vertices / texture, the
engine segment) compared with the ROM's copy -- a changed byte is something writing over the model -- and the fog the
jet's lists are drawn with (jet_fogtrace.py): a negative fog multiplier is gSPFogPosition overflowed (under 4 apart),
the jet's body all the fog colour (the bug of 9 Dec 2026: outside the core only its canopy and flame showed in
GLideN64 / on hardware; Glide64mk2 hides it).

usage: cw_jet_look.py ROM OUT [SPEED (units a frame, default 150)] [FRAMES (default 900)] [DIR "dx,dz" (default 1,0.35)]
env: JET_ALT (height over the summon, default 2500), JET_EVERY (frames between checks), JET_CWDBG (gE64CW.dbg)
Writes OUT/jet.json; exits 1 when the model changed in RAM or the jet's opaque lists see an overflowed fog."""
import json
import math
import os
import struct
import sys
from e64lib import *
import jet_fogtrace

ROM, OUT = sys.argv[1], sys.argv[2]
SPEED = float(sys.argv[3]) if len(sys.argv) > 3 else 150.0
FRAMES = int(sys.argv[4]) if len(sys.argv) > 4 else 900
ALT = float(os.environ.get("JET_ALT", "2500"))
EVERY = int(os.environ.get("JET_EVERY", "150"))
DIR = [float(v) for v in (sys.argv[5] if len(sys.argv) > 5 else "1,0.35").split(",")]
os.makedirs(OUT, exist_ok=True)
ROMDATA = open(ROM, "rb").read()


def st(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34))


def ctl(h, on=True, summon=False):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, (1 if on else 0) | (2 if summon else 0) | 8)   # (bit 3: no explosions)
    h.w8(b + 0x6C, 0)
    h.w8(b + 0x6D, 0)
    h.w16(b + 0x6E, 0)


def set_course(h, yaw):
    b = h.syms["gE64Plane"]
    f = (math.sin(yaw / 32768 * math.pi), 0.0, math.cos(yaw / 32768 * math.pi))
    l = (f[2], 0.0, -f[0])
    for k in range(3):
        h.wf32(b + 0x10 + 4 * k, f[k])
        h.wf32(b + 0x80 + 4 * k, f[k])
        h.wf32(b + 0x8C + 4 * k, (0.0, 1.0, 0.0)[k])
        h.wf32(b + 0x98 + 4 * k, l[k])


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def model_range(h):
    names = [n for n in h.syms if n.startswith("e64_plane_") and (n.endswith("_dl") or "_dl_v" in n or n.endswith("_tex"))]
    lo = min(h.syms[n] for n in names)
    hi = max(h.syms[n] for n in names) + 0x400
    return lo, min(hi, h.syms.get("_engineSegmentEnd", hi))


def model_diff(h, lo, hi):
    """(changed words, first changed address, the model's DLs that changed)"""
    rs, ss = h.syms["_engineSegmentRomStart"], h.syms["_engineSegmentStart"]
    bad, first = 0, None
    for a in range(lo, hi, 4):
        want = struct.unpack(">I", ROMDATA[rs + (a - ss): rs + (a - ss) + 4])[0]
        if h.u32(a) != want:
            bad += 1
            first = a if first is None else first
    return bad, first


def world_pos(h):
    x, y, z = mario_pos(h)
    b = h.syms["gE64World"]
    return x + h.f32(b + 0xC), y, z + h.f32(b + 0x10)


def script(h):
    yield from boot(h)
    lo, hi = model_range(h)
    res = dict(model=[hex(lo), hex(hi)], checks=[])
    b0 = model_diff(h, lo, hi)
    print("model %x..%x at boot: %d changed" % (lo, hi, b0[0]), flush=True)
    yield from teleport(h, mario_pos(h)[0], mario_pos(h)[1] + 1500, mario_pos(h)[2], settle=2)
    ctl(h, summon=True)
    yield 10
    ctl(h)
    pb = h.syms["gE64Plane"]
    cwdbg = int(os.environ.get("JET_CWDBG", "0"))
    yaw = int(math.atan2(DIR[0], DIR[1]) / math.pi * 32768) & 0xFFFF
    set_course(h, yaw)
    y0 = st(h)["pos"][1] + ALT
    for f in range(FRAMES):
        h.wf32(pb + 8, y0)   # (level, ALT above the summon: over the towers)
        h.wf32(pb + 0x60, 400.0)
        h.wf32(pb + 0x1C, SPEED)
        if cwdbg:
            h.w32(h.syms["gE64CW"] + 0x44, cwdbg)
        set_course(h, yaw)   # (straight: no turn of the assist)
        ctl(h)
        yield from game_frame(h)
        if f % 30 == 0:
            print("f", f, h.u32("gGlobalTimer"), [round(v) for v in world_pos(h)], st(h)["mstate"], flush=True)
        if f % EVERY == 0 or f == FRAMES - 1:
            wb = h.syms["gE64World"]
            d = model_diff(h, lo, hi)
            c = dict(f=f, at=[round(v) for v in world_pos(h)], region=[h.u32(wb + 4), h.u32(wb + 8)],
                     mstate=st(h)["mstate"], changed=d[0], first=hex(d[1]) if d[1] else None,
                     cwOn=h.u32(h.syms["gE64CW"]))
            tg = {h.syms[n] & 0x1FFFFFFF: n for n in ("e64_plane_body_dl", "e64_plane_mid_dl", "e64_plane_lod_dl",
                                                       "e64_plane_glass_dl", "e64_plane_frame_dl", "e64_plane_flame_dl")}
            c["jetLists"] = jet_fogtrace.trace(h, tg)
            res["checks"].append(c)
            print("check", json.dumps(c), flush=True)
            h.screenshot(os.path.join(OUT, "jet_%04d.png" % f))
    res["problems"] = ["the jet's model changed in RAM (%d words)" % max(c["changed"] for c in res["checks"])] \
        if any(c["changed"] for c in res["checks"]) else []
    bad = [(c["f"], l["name"], l["fog"]) for c in res["checks"] for l in c["jetLists"]
           if l["name"] not in ("e64_plane_glass_dl", "e64_plane_flame_dl") and l["fog"] and l["fog"][0] < 0]
    if bad:
        res["problems"].append("the jet's opaque lists under an overflowed fog (frame, list, (fm, fo)): %s" % bad[:4])
    json.dump(res, open(os.path.join(OUT, "jet.json"), "w"), indent=1)
    print("RESULT", "PASS" if not res["problems"] else "FAIL", res["problems"], flush=True)
    RES.update(res)
    h.stop()


RES = {}
h = Harness(ROM)
h.watchdog = 600
h.run(script)
sys.exit(1 if RES.get("problems", ["no result"]) else 0)
