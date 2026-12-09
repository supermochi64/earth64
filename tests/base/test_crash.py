#!/usr/bin/env python3
"""The jet's crash (e64_plane_boom.c, plane.md "The crash"): on the test map L calls a jet, it takes off, then the
test puts the flown jet (E64Plane pos / axes, the assist off) on four paths:
  1. a hard touch-down (10 degrees down, 120 units a frame): since Dec 9 2026 it blows up too (no bouncing
     off the floor; before: a bounce), back at the spawn;
  2. a 40-degree dive into the ground: it blows up -- MS_BOOM, the explosion's parts drawn, the cinematic camera
     (away from the impact, above it, orbiting), the CPU and display-list cost, then SM64's death warp: a life lost,
     back at the spawn, no plane state left;
  3. again (a new jet) level into building D's east wall (x 3800): it blows up against the wall (kind 1);
  4. with E64Plane.test bit 3 (the assist's A/B runs) the same wall only bounces it off;
  5. a glancing hit (12 degrees into the same wall: was a scrape that threw it off) blows it up (kind 1);
  6. / 7. with the assist on: the stick pushed hard into the ground, or steered at the wall: it blows up (the
     flare and the look-ahead only help hands off / with the stick at most half pushed).
usage: test_crash.py ROM [OUTDIR]   (M64_GFX=<GLideN64.so> for the other plugin)"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T
sys.path.insert(0, os.path.join(E.ROOT, "tests", "n64", "emu"))
import dlstate  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "crash")
os.makedirs(out, exist_ok=True)
res = E.Result("crash")
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE, MS_BOOM = range(5)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)
A = 0x8000
SPAWN = (0, 0, 1500)
WALK_AT = (3, 9, 20, 40, 70)    # the explosion's frames whose display list is walked


def st(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                pstate=h.s32(b + 0x2C), mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34), crashes=h.s32(b + 0x48),
                bounces=h.s32(b + 0x4C), count=h.s32(b + 0x58), summons=h.s32(b + 0x64), booms=h.s32(b + 0xCC))


def boom(h):
    b = h.syms["gE64Boom"]
    return dict(frames=h.s32(b), count=h.s32(b + 4), at=(h.f32(b + 8), h.f32(b + 12), h.f32(b + 16)), kind=h.s32(b + 0x14),
                strength=h.f32(b + 0x18), quads=h.s32(b + 0x1C), ticks=h.u32(b + 0x20), gfxFree=h.s32(b + 0x24),
                deathAt=h.s32(b + 0x28), precam=h.s32(b + 0x30), wallCam=h.s32(b + 0x34))


def cam(h):
    b = h.syms["gLakituState"]
    return (h.f32(b + 0x0C), h.f32(b + 0x10), h.f32(b + 0x14))


HUD_NAMES = ["", "lives", "coins", "stars", "power", "camera", "radar", "dial", "prompt", "ribbon", "alt", "attitude",
             "throttle", "stall", "dash", "timer", "keys", "sel_title", "sel_name", "sel_prompt", "gauges", "glass",
             "weapon", "aim", "boss", "textbox", "reds"]


def hud_boxes(h):
    """the HUD elements drawn in the last complete frame (e64_hud.h E64HudBoxes, as test_hud.py)"""
    b = h.syms["gE64HudBoxes"] + 392
    return [HUD_NAMES[i] if 0 <= i < len(HUD_NAMES) else str(i)
            for i in (h.s16(b + 8 + 12 * k) for k in range(min(h.s32(b + 4), 32)))]


def lives(h):
    return h.u8(h.syms["gMarioStates"] + 0xAD)


def ctl(h, sx=0, sy=0, buttons=0, on=True, bits=0):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, (1 if on else 0) | bits)
    h.w8(b + 0x6C, sx & 0xFF)
    h.w8(b + 0x6D, sy & 0xFF)
    h.w16(b + 0x6E, buttons)


def fly(h, frames, sx=0, sy=0, buttons=0, until=None, bits=0):
    ctl(h, sx, sy, buttons, bits=bits)
    for _ in range(frames):
        yield 2
        if until and until(st(h)):
            return


def place(h, pos, fwd, speed):
    """the flown jet put at pos, its nose along fwd (unit), wings level, at speed; the assist off"""
    b = h.syms["gE64Plane"]
    fl = math.hypot(fwd[0], fwd[2])
    up = (-fwd[0] / fl * fwd[1], fl, -fwd[2] / fl * fwd[1]) if fl > 1e-6 else (0.0, 0.0, 1.0)
    left = (up[1] * fwd[2] - up[2] * fwd[1], up[2] * fwd[0] - up[0] * fwd[2], up[0] * fwd[1] - up[1] * fwd[0])
    for i in range(3):
        h.wf32(b + 0x04 + 4 * i, float(pos[i]))
        h.wf32(b + 0x10 + 4 * i, float(fwd[i]))
        h.wf32(b + 0x80 + 4 * i, float(fwd[i]))
        h.wf32(b + 0x8C + 4 * i, float(up[i]))
        h.wf32(b + 0x98 + 4 * i, float(left[i]))
    h.wf32(b + 0x1C, float(speed))
    h.wf32(b + 0x20, 1.0)
    h.w32(b + 0x5C, 0)            # (the assist off: it would pull up)
    h.w32(b + 0x2C, PS_AIR)


def wait_respawn(h, frames=900):
    seen_leave = False
    for _ in range(frames):
        yield 2
        if E.play_mode(h) != 0:
            seen_leave = True
        if seen_leave and E.in_level(h) and T.mario_ready(h):
            break
    yield 30


def take_off(h, tag):
    ctl(h, on=False)
    yield from T.tap(h, H.L, 3, 30)
    for _ in range(40):
        if st(h)["mstate"] == MS_FLY:
            break
        yield 2
    s = st(h)
    res.check("%s: L calls a jet (Mario in it)" % tag, s["mstate"] == MS_FLY, "mstate %d summons %d" % (s["mstate"], s["summons"]))
    yield from fly(h, 400, buttons=A, until=lambda s: s["pstate"] == PS_AIR and s["agl"] > 150)
    yield from fly(h, 40, sy=-25, buttons=A)
    res.check("%s: airborne" % tag, st(h)["pstate"] == PS_AIR, "pstate %d agl %.0f" % (st(h)["pstate"], st(h)["agl"]))


def watch_boom(h, tag, shots):
    """frames of the explosion until the death warp leaves the level: the camera, the cost, shots"""
    seen = dict(maxQuads=0, maxTicks=0, minGfxFree=1 << 30, camD=[], camH=[], camYaw=[], frames=0, leaks=set(), walked=0,
                hud=set())
    nm = dlstate.namer(h)
    # (the approach: the chase camera sat behind the jet's last heading -- the cut must leave that view)
    pb = h.syms["gE64Plane"]
    fx, fz = h.f32(pb + 0x10), h.f32(pb + 0x18)
    seen["behindYaw"] = math.atan2(-fx, -fz) if fx * fx + fz * fz > 1e-4 else None
    for f in range(400):
        b = boom(h)
        if E.play_mode(h) != 0 or b["frames"] == 0:
            break
        seen["frames"] = b["frames"]
        seen["maxQuads"] = max(seen["maxQuads"], b["quads"])
        seen["maxTicks"] = max(seen["maxTicks"], b["ticks"])
        if b["gfxFree"] > 0:
            seen["minGfxFree"] = min(seen["minGfxFree"], b["gfxFree"])
        c = cam(h)
        dx, dy, dz = c[0] - b["at"][0], c[1] - b["at"][1], c[2] - b["at"][2]
        if b["frames"] >= 3:
            # (the HUD in the cinematic: the lives, coins and stars only -- no radar, no instruments, no prompts)
            for bx in hud_boxes(h):
                if bx not in ("lives", "coins", "stars", "reds"):
                    seen["hud"].add(bx)
        if 2 <= b["frames"] <= 80:
            seen["camD"].append(math.hypot(dx, dz))
            seen["camH"].append(dy)
            seen["camYaw"].append(math.atan2(dx, dz))
        if seen["walked"] < len(WALK_AT) and b["frames"] >= WALK_AT[seen["walked"]]:
            # (the render state: no list leaves another render mode / cycle type to the next, bug A-002)
            w = dlstate.walk(h, h.u32(h.u32("gGfxSPTask") + 0x30))
            for l in w.leaks:
                seen["leaks"].add("%s: %s -> %s (then %s)" % (nm(l["dl"]), l["before"][0], l["after"][0], nm(l["next"])))
            seen["walked"] += 1
        if b["frames"] in shots and not shots[b["frames"]]:
            shots[b["frames"]] = True
            h.screenshot(os.path.join(out, "%s_%03d.png" % (tag, b["frames"])))
        yield 2
    return seen


def check_boom(tag, seen, kind, b0):
    res.check("%s: the explosion runs to the death warp" % tag, seen["frames"] >= 84 and b0["deathAt"] >= 84,
              "frames %d deathAt %d" % (seen["frames"], b0["deathAt"]))
    res.check("%s: kind %d" % (tag, kind), b0["kind"] == kind, "kind %d strength %.0f" % (b0["kind"], b0["strength"]))
    res.check("%s: its parts drawn (quads)" % tag, seen["maxQuads"] >= 40, "max quads %d" % seen["maxQuads"])
    # (osGetCount: 46.875 MHz; the tick stays under 1.5 ms)
    res.check("%s: its tick is cheap" % tag, seen["maxTicks"] < 70000, "max %.2f ms" % (seen["maxTicks"] / 46875.0))
    res.check("%s: the display list pool never ran dry" % tag, seen["minGfxFree"] > 1024, "min free %d bytes" % seen["minGfxFree"])
    res.check("%s: no list leaves another render state to the next" % tag, seen["walked"] == len(WALK_AT) and not seen["leaks"],
              "%d frames walked; %s" % (seen["walked"], "; ".join(sorted(seen["leaks"]))[:500]))
    res.check("%s: the cinematic's HUD is the lives, coins and stars only" % tag, not seen["hud"],
              "also drawn: %s" % ", ".join(sorted(seen["hud"])) if seen["hud"] else "")
    d, hh, yw = seen["camD"], seen["camH"], seen["camYaw"]
    if yw and seen["behindYaw"] is not None:
        off = abs((yw[0] - seen["behindYaw"] + math.pi) % (2 * math.pi) - math.pi)
        res.check("%s: the camera cuts away from the approach's view" % tag, off > 0.6,
                  "%.0f degrees off the chase view" % math.degrees(off))
    turn = 0.0
    for a0, a1 in zip(yw, yw[1:]):
        turn += (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
    if kind == 1:
        # into a wall: the wall camera (e64_plane_boom.c) -- held out in front of the wall, a little below the impact
        # looking up at it and the tower, drifting back and rising with the smoke; no orbit (Dec 9 2026: the tower
        # crash must read as one)
        res.check("%s: the wall camera (out in front of the wall, ~50 m, drifting back and up)" % tag,
                  d and b0.get("wallCam") == 1 and min(d) > 1500 and d[-1] >= d[0] - 50 and hh[-1] > hh[0],
                  "wallCam %s dist %.0f..%.0f height %.0f..%.0f orbit %.2f rad" % (b0.get("wallCam"), min(d), max(d), hh[0], hh[-1], turn)
                  if d else "no frames")
        return
    res.check("%s: the cinematic camera (away, above, pulling back, orbiting)" % tag,
              d and min(d) > 350 and min(hh) > 200 and d[-1] >= d[0] - 50 and hh[-1] > hh[0] and abs(turn) > 0.3,
              "dist %.0f..%.0f height %.0f..%.0f orbit %.2f rad" % (min(d), max(d), hh[0], hh[-1], turn) if d else "no frames")


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    lives0 = lives(h)
    pool0 = E.e64_state(h)["poolFreeAfter"]
    yield from take_off(h, "1")
    h.screenshot(os.path.join(out, "0_flying.png"))

    # 1. a hard touch-down (vy ~ -21: past a landing): no bounce any more, it blows up
    s0 = st(h)
    place(h, (0, 300, 6000), (0, -math.sin(math.radians(10)), math.cos(math.radians(10))), 120.0)
    yield from fly(h, 60, until=lambda s: s["bounces"] > s0["bounces"] or s["mstate"] != MS_FLY)
    s = st(h)
    res.check("1: a hard touch-down blows up (no bounce)", s["mstate"] == MS_BOOM and s["bounces"] == s0["bounces"],
              "mstate %d bounces %d -> %d booms %d" % (s["mstate"], s0["bounces"], s["bounces"], s["booms"]))
    yield from wait_respawn(h)
    lives0 = lives(h)
    yield from take_off(h, "1b")

    # 2. a 40-degree dive into the ground
    a = math.radians(40)
    place(h, (-6000, 2600, 2000), (0, -math.sin(a), math.cos(a)), 150.0)
    yield from fly(h, 120, until=lambda s: s["mstate"] != MS_FLY)
    s = st(h)
    res.check("2: the dive blows it up (MS_BOOM)", s["mstate"] == MS_BOOM and s["booms"] >= 1 and s["obj"] == 0,
              "mstate %d booms %d obj %x" % (s["mstate"], s["booms"], s["obj"]))
    shots = {2: False, 6: False, 14: False, 26: False, 44: False, 70: False}
    seen = yield from watch_boom(h, "dive", shots)
    yield from wait_respawn(h)
    s = st(h)
    x, y, z = E.pos(h)
    res.check("2: back at the spawn, a life lost", math.hypot(x - SPAWN[0], z - SPAWN[2]) < 300 and lives(h) == lives0 - 1,
              "pos %.0f %.0f %.0f lives %d -> %d" % (x, y, z, lives0, lives(h)))
    res.check("2: the plane state is reset", s["mstate"] == MS_NONE and boom(h)["frames"] == 0 and E.action(h) != E.ACT_E64_DRIVE,
              "mstate %d boom frames %d action %x" % (s["mstate"], boom(h)["frames"], E.action(h)))
    res.check("2: the pool as before", E.e64_state(h)["poolFreeAfter"] == pool0, "%d -> %d" % (pool0, E.e64_state(h)["poolFreeAfter"]))
    h.screenshot(os.path.join(out, "dive_respawn.png"))
    print("dive", {k: (v if not isinstance(v, list) else len(v)) for k, v in seen.items()}, flush=True)
    check_boom("2", seen, 0, getattr(h, "_boom_last", dict(kind=-1, strength=0.0, deathAt=0)))

    # 3. level into building D's east wall (x 3800, z 1200..2200, 900 high)
    lives1 = lives(h)
    yield from take_off(h, "3")
    place(h, (7000, 300, 1700), (-1.0, 0.0, 0.0), 150.0)
    yield from fly(h, 60, until=lambda s: s["mstate"] != MS_FLY)
    s = st(h)
    res.check("3: the wall blows it up", s["mstate"] == MS_BOOM, "mstate %d pos %s" % (s["mstate"], tuple(round(v) for v in s["pos"])))
    b = boom(h)
    res.check("3: at the wall", abs(b["at"][0] - 3800) < 150 and 1200 < b["at"][2] < 2200, "at %s" % (tuple(round(v) for v in b["at"]),))
    shots = {3: False, 12: False, 30: False, 60: False}
    seen = yield from watch_boom(h, "wall", shots)
    yield from wait_respawn(h)
    res.check("3: a life lost again", lives(h) == lives1 - 1, "%d -> %d" % (lives1, lives(h)))
    check_boom("3", seen, 1, getattr(h, "_boom_last", dict(kind=-1, strength=0.0, deathAt=0)))

    # 4. bit 3 (no explosions): the same wall only throws it off
    yield from take_off(h, "4")
    s0 = st(h)
    place(h, (7000, 300, 1700), (-1.0, 0.0, 0.0), 150.0)
    yield from fly(h, 60, bits=8, until=lambda s: s["crashes"] > s0["crashes"] or s["mstate"] != MS_FLY)
    yield from fly(h, 10, bits=8)
    s = st(h)
    res.check("4: test bit 3: a bounce off the wall, no explosion", s["mstate"] == MS_FLY and s["crashes"] > s0["crashes"] and s["booms"] == 0,
              "mstate %d crashes %d -> %d booms %d" % (s["mstate"], s0["crashes"], s["crashes"], s["booms"]))

    # 5. a glancing hit, 12 degrees into the same wall (into ~31 units a frame: a scrape before Dec 9 2026)
    s0 = st(h)
    a = math.radians(12)
    place(h, (4500, 300, 1400), (-math.cos(a), 0.0, math.sin(a)), 150.0)
    yield from fly(h, 60, until=lambda s: s["mstate"] != MS_FLY)
    s = st(h)
    res.check("5: a glancing hit blows it up (not thrown off)", s["mstate"] == MS_BOOM, "mstate %d pos %s crashes %d -> %d"
              % (s["mstate"], tuple(round(v) for v in s["pos"]), s0["crashes"], s["crashes"]))
    yield from wait_respawn(h)

    # 6. the assist ON (as played): the stick pushed hard at the ground -- no flare, no pull-up: it blows up
    yield from take_off(h, "6")
    place(h, (0, 700, 6000), (0.0, 0.0, 1.0), 120.0)
    h.w32(h.syms["gE64Plane"] + 0x5C, 1)
    yield from fly(h, 150, sy=110, until=lambda s: s["mstate"] != MS_FLY)
    s = st(h)
    res.check("6: assisted, pushed into the ground: it blows up", s["mstate"] == MS_BOOM, "mstate %d agl %.0f bounces %d"
              % (s["mstate"], s["agl"], s["bounces"]))
    yield from wait_respawn(h)

    # 7. the assist ON, steered (stick turned a little) at building D's wall: the look-ahead does not steer it clear
    yield from take_off(h, "7")
    place(h, (7000, 300, 1700), (-1.0, 0.0, 0.0), 150.0)
    h.w32(h.syms["gE64Plane"] + 0x5C, 1)
    yield from fly(h, 90, sx=30, until=lambda s: s["mstate"] != MS_FLY)
    s = st(h)
    res.check("7: assisted, steered at a wall: it blows up (not repelled)", s["mstate"] == MS_BOOM, "mstate %d pos %s"
              % (s["mstate"], tuple(round(v) for v in s["pos"])))
    yield from wait_respawn(h)
    ctl(h, on=False)


_orig_boom = boom


def boom(h):  # noqa: F811  (keeps the last state of an explosion: the level reload clears it)
    b = _orig_boom(h)
    if b["frames"]:
        h._boom_last = b
    return b


E.run(rom, script, save_dir=os.path.join(out, "save"))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
