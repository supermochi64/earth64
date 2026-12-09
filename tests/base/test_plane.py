#!/usr/bin/env python3
"""The plane (e64_plane.c): Mario walks to the parked plane (the test map: (-3000, 0, 3500), nose +x), B gets him in,
full throttle, the assisted take-off, a climbing turn, a descent and a landing, the brakes, Z out; then L summons a
plane on the spot, it takes off again and he bails out (a sky dive into a belly slide, no damage).
The flying is scripted through the plane's test inputs (E64Plane.test bit 0: testStickX / Y, testButtons).
usage: test_plane.py ROM [OUTDIR]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "plane")
os.makedirs(out, exist_ok=True)
res = E.Result("plane")
PLANE = (-3000, 0, 3500)
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE = range(4)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)
A, B, Z, CUP = 0x8000, 0x4000, 0x2000, 0x0008     # (SM64's button bits: the plane's test inputs)


def st(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                throttle=h.f32(b + 0x20), pitch=h.s16(b + 0x26), roll=h.s16(b + 0x28), pstate=h.s32(b + 0x2C),
                mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34), takeoffs=h.s32(b + 0x40), landings=h.s32(b + 0x44),
                crashes=h.s32(b + 0x48), bounces=h.s32(b + 0x4C), stall=h.s32(b + 0x50), hud=h.s32(b + 0x54),
                count=h.s32(b + 0x58), assist=h.s32(b + 0x5C), summons=h.s32(b + 0x64), ceil=h.f32(b + 0x70),
                maxSpeed=h.f32(b + 0x7C), spots=h.s32(b + 0xA4), kmh=h.f32(b + 0xAC), alt=h.f32(b + 0xB0))


def ctl(h, sx=0, sy=0, buttons=0, on=True):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, (h.s32(b + 0x68) & ~1) | (1 if on else 0))
    h.w8(b + 0x6C, sx & 0xFF)
    h.w8(b + 0x6D, sy & 0xFF)
    h.w16(b + 0x6E, buttons)


def fly(h, frames, sx=0, sy=0, buttons=0, log=None, until=None):
    ctl(h, sx, sy, buttons)
    for f in range(frames):
        yield 2
        s = st(h)
        if log is not None and f % 15 == 0:
            log.append((round(s["pos"][0]), round(s["pos"][1]), round(s["pos"][2]), round(s["speed"], 1), s["pstate"]))
        if until and until(s):
            return


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    s = st(h)
    res.check("the plane spot is read and a plane parked", s["spots"] == 1 and s["count"] >= 1, "spots %d planes %d" % (s["spots"], s["count"]))
    # beside the nose, just ahead of the wing (the cockpit's left: the plane's local x -200, z 150)
    yield from E.walk_to(h, PLANE[0] + 150, PLANE[2] - 200, frames=400, radius=40, mag=40)
    yield 10
    h.screenshot(os.path.join(out, "1_by_the_plane.png"))
    yield from T.tap(h, H.B, 3, 30)
    s = st(h)
    for _ in range(20):
        if st(h)["mstate"] != MS_BOARD:
            break
        yield 2
    s = st(h)
    res.check("B by the cockpit gets Mario in", E.action(h) == E.ACT_E64_DRIVE and s["mstate"] == MS_FLY,
              "action %x mstate %d" % (E.action(h), s["mstate"]))
    h.screenshot(os.path.join(out, "2_in.png"))
    hp0 = T.health(h)

    log = []
    # the take-off run: full throttle, the assist rotates by itself
    yield from fly(h, 400, buttons=A, log=log, until=lambda s: s["pstate"] == PS_AIR and s["agl"] > 150)
    s = st(h)
    res.check("takes off on its own run", s["takeoffs"] == 1 and s["pstate"] == PS_AIR, "takeoffs %d pstate %d at x %.0f" % (s["takeoffs"], s["pstate"], s["pos"][0]))
    h.screenshot(os.path.join(out, "3_takeoff.png"))
    # climb, then a climbing turn to the right, half the throttle back
    yield from fly(h, 60, sy=-25, buttons=0, log=log)
    yield from fly(h, 30, sx=50, sy=-10, log=log)
    h.screenshot(os.path.join(out, "4_bank.png"))
    yield from fly(h, 230, sx=50, sy=-10, log=log)
    s = st(h)
    res.check("climbs (assisted)", s["agl"] > 600, "agl %.0f" % s["agl"])
    res.check("the HUD shows (speed, altitude)", s["kmh"] > 80 and s["alt"] > 3, "kmh %.0f alt %.1f m" % (s["kmh"], s["alt"]))
    # level, the cockpit view for a moment
    yield from fly(h, 40, log=log)
    h.screenshot(os.path.join(out, "5_level.png"))
    ctl(h, 0, 0, CUP)          # C-up
    yield 4
    ctl(h, 0, 0, 0)
    yield from fly(h, 30, log=log)
    h.screenshot(os.path.join(out, "6_cockpit.png"))
    ctl(h, 0, 0, CUP)
    yield 4
    # the descent: the throttle back, the nose down, the assist flares
    yield from fly(h, 30, buttons=B, log=log)
    yield from fly(h, 600, sy=30, log=log, until=lambda s: s["pstate"] == PS_GROUND)
    s = st(h)
    h.screenshot(os.path.join(out, "7_landed.png"))
    res.check("lands (no bounce)", s["landings"] >= 1 and s["pstate"] == PS_GROUND and s["bounces"] == 0,
              "landings %d bounces %d pstate %d" % (s["landings"], s["bounces"], s["pstate"]))
    # the roll-out (bug A-011): a fast touch-down (113 km/h, past the assisted rotation speed) with the throttle closed,
    # B held: it stays on the ground and stops -- no take-off by itself
    t0, b = s["takeoffs"], h.syms["gE64Plane"]
    h.wf32(b + 0x1C, 105.0)
    h.wf32(b + 0x20, 0.0)
    n = 0
    for n in range(1, 121):
        yield from fly(h, 1, buttons=B)
        if st(h)["speed"] < 3 or st(h)["pstate"] != PS_GROUND:
            break
    s = st(h)
    res.check("B after a fast touch-down: stays down and stops", s["takeoffs"] == t0 and s["pstate"] == PS_GROUND and s["speed"] < 3,
              "takeoffs %d -> %d pstate %d speed %.1f after %d frames" % (t0, s["takeoffs"], s["pstate"], s["speed"], n))
    yield from fly(h, 300, buttons=B, log=log, until=lambda s: s["speed"] < 3)
    ctl(h, 0, 0, Z)
    yield 6
    ctl(h, 0, 0, 0)
    for _ in range(60):
        yield 2
        if E.action(h) != E.ACT_E64_DRIVE and (E.action(h) & 0x800) == 0:
            break
    yield 30
    s = st(h)
    print("route", log, flush=True)
    res.check("Z gets Mario out on the ground", E.action(h) != E.ACT_E64_DRIVE and s["mstate"] == MS_NONE,
              "action %x mstate %d" % (E.action(h), s["mstate"]))
    res.check("no damage", T.health(h) >= hp0, "health %x -> %x" % (hp0, T.health(h)))
    h.screenshot(os.path.join(out, "8_out.png"))
    print("max speed %.1f units a frame" % s["maxSpeed"], flush=True)

    # L: a plane on the spot; up again and a bail-out
    ctl(h, on=False)
    yield from T.tap(h, H.L, 3, 30)
    s = st(h)
    res.check("L summons a plane (Mario in it)", s["summons"] == 1 and s["mstate"] == MS_FLY, "summons %d mstate %d" % (s["summons"], s["mstate"]))
    yield from fly(h, 400, buttons=A, until=lambda s: s["pstate"] == PS_AIR and s["agl"] > 150)
    yield from fly(h, 80, sy=-25)
    s = st(h)
    res.check("the summoned plane flies", s["pstate"] == PS_AIR and s["agl"] > 400, "pstate %d agl %.0f" % (s["pstate"], s["agl"]))
    yield from fly(h, 14, buttons=Z)
    ctl(h, 0, 0, 0)
    s = st(h)
    res.check("Z held in the air: a bail-out", s["mstate"] == MS_SKYDIVE, "mstate %d" % s["mstate"])
    yield 30
    h.screenshot(os.path.join(out, "9_skydive.png"))
    for _ in range(400):
        yield 2
        if st(h)["mstate"] == MS_NONE:
            break
    yield 90
    x, y, z = E.pos(h)
    res.check("the dive ends safely on the ground", st(h)["mstate"] == MS_NONE and T.health(h) >= hp0 - 0x100 and abs(y - E.floor_height(h)) < 5,
              "health %x action %x y %.0f" % (T.health(h), E.action(h), y))
    h.screenshot(os.path.join(out, "10_after_dive.png"))
    for _ in range(900):
        yield 2
        if st(h)["pstate"] == PS_PARKED:
            break
    s = st(h)
    res.check("the empty plane spirals down and stops", s["pstate"] == PS_PARKED and s["agl"] < 5, "pstate %d agl %.0f at %.0f %.0f" % (s["pstate"], s["agl"], s["pos"][0], s["pos"][2]))
    ctl(h, on=False)


E.run(rom, script, save_dir=os.path.join(out, "save"))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
