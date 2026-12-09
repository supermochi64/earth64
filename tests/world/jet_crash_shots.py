#!/usr/bin/env python3
"""The jet's crash in a real city (e64_plane_boom.c, plane.md "The crash"): Mario gets in at the first plane spot of
a world ROM, takes off and climbs, then the assist goes off and he dives the jet into the city: shots of the
explosion (the game's own cinematic camera), the frames' state in OUT/crash.json.
   M64_RES=1280x960 python3 tests/world/jet_crash_shots.py ROM OUT [--gfx gliden64|glide64] [--wall]
--wall: level and low into the buildings instead (a wall hit, if one comes within ~8 s)."""
import os
import sys
import json
import math

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tests", "n64", "emu"))
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if arg("--gfx", "gliden64") == "gliden64" and os.path.exists(_gl):
    os.environ.setdefault("M64_GFX", _gl)
from e64lib import *  # noqa
import struct  # noqa

ROM, OUT = sys.argv[1], sys.argv[2]
WALL = "--wall" in sys.argv
os.makedirs(OUT, exist_ok=True)
A = 0x8000
MS_FLY, MS_BOOM = 2, 4
SHOT_AT = [2, 5, 10, 18, 30, 46, 64, 82]       # the explosion's frames shot


def st(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                pstate=h.s32(b + 0x2C), mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34), crashes=h.s32(b + 0x48),
                bounces=h.s32(b + 0x4C), count=h.s32(b + 0x58), booms=h.s32(b + 0xCC))


def boom(h):
    b = h.syms["gE64Boom"]
    return dict(frames=h.s32(b), at=[round(h.f32(b + 8 + 4 * i)) for i in range(3)], kind=h.s32(b + 0x14),
                strength=round(h.f32(b + 0x18), 1), quads=h.s32(b + 0x1C), ticksMs=round(h.u32(b + 0x20) / 46875.0, 2),
                gfxFree=h.s32(b + 0x24), deathAt=h.s32(b + 0x28))


def ctl(h, sx=0, sy=0, buttons=0, on=True):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, 1 if on else 0)
    h.w8(b + 0x6C, sx & 0xFF)
    h.w8(b + 0x6D, sy & 0xFF)
    h.w16(b + 0x6E, buttons)


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def fly(h, frames, sx=0, sy=0, buttons=0, until=None):
    for _ in range(frames):
        ctl(h, sx, sy, buttons)
        yield from game_frame(h)
        if until and until(st(h)):
            return


def spots(rom):
    data = open(rom, "rb").read()
    br = blob_rom_of(rom)
    seg = struct.unpack(">I", data[br + 0x98: br + 0x9C])[0]
    o = br + (seg & 0xFFFFFF)
    ver, n = struct.unpack(">HH", data[o: o + 4])
    out = []
    for i in range(n):
        x, z, y, yaw, run, kind = struct.unpack(">iihhHB", data[o + 8 + 16 * i: o + 8 + 16 * i + 15])
        out.append(dict(x=x, z=z, y=y, yaw=yaw & 0xFFFF, run=run, kind=kind))
    return out


def script(h):
    log = dict(frames=[])
    yield from boot(h)
    # a jet called on the spot (E64Plane.test bit 1: L), Mario in it -- on the ground, or flying in over the roofs
    yield 30
    h.w32(h.syms["gE64Plane"] + 0x68, 2)
    for _ in range(300):
        yield from game_frame(h)
        if st(h)["mstate"] == MS_FLY:
            break
    print("in", st(h), flush=True)
    yield 20
    # the take-off, a climb out
    yield from fly(h, 400, buttons=A, until=lambda s: s["pstate"] == 2 and s["agl"] > 150)
    yield from fly(h, 50, sy=-30, buttons=A)
    lives0 = h.u8(h.syms["gMarioStates"] + 0xAD)
    if WALL:
        # low and level over the roofs, the assist off: on into whatever stands in the way
        yield from fly(h, 120, sy=-40, buttons=A, until=lambda s: s["agl"] > 900)
        h.w32(h.syms["gE64Plane"] + 0x5C, 0)
        yield from fly(h, 60, sy=20, buttons=A, until=lambda s: s["agl"] < 350)
        yield from fly(h, 300, sy=-6, buttons=A, until=lambda s: s["mstate"] != MS_FLY)
    else:
        yield from fly(h, 200, sy=-50, buttons=A, until=lambda s: s["agl"] > 2600)
        h.w32(h.syms["gE64Plane"] + 0x5C, 0)            # (the assist off: it would pull up)
        yield from fly(h, 30, sy=64, buttons=A)
        h.screenshot(os.path.join(OUT, "00_dive.png"))
        yield from fly(h, 300, sy=40, buttons=A, until=lambda s: s["mstate"] != MS_FLY)
    log["impact"] = st(h)
    print("impact", log["impact"], boom(h), flush=True)
    n = 0
    for f in range(300):
        bb = boom(h)
        if bb["frames"] == 0:
            break
        log["frames"].append(bb)
        if n < len(SHOT_AT) and bb["frames"] >= SHOT_AT[n]:
            h.screenshot(os.path.join(OUT, "%02d_boom_%03d.png" % (n + 1, bb["frames"])))
            n += 1
        yield from game_frame(h)
    for _ in range(600):
        yield 2
        if h.s16("sCurrPlayMode") == 0 and st(h)["mstate"] == 0 and h.u32(h.syms["gMarioStates"] + 0x0C) != 0:
            break
    yield 90
    h.screenshot(os.path.join(OUT, "09_respawn.png"))
    log["lives"] = [lives0, h.u8(h.syms["gMarioStates"] + 0xAD)]
    log["after"] = st(h)
    print("lives", log["lives"], "after", log["after"], flush=True)
    json.dump(log, open(os.path.join(OUT, "crash.json"), "w"), indent=1)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
