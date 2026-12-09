#!/usr/bin/env python3
"""The jet's crash into a tower on a real generated map (e64_plane_boom.c): frames of the fireball against the
building, at street level or high up its wall, for review sheets (the promo's must-have shot).

   python3 tests/n64/emu/boom_look.py OUT [--where street|high] [--cam game|street] [--rom ROM]

ROM: Manhattan midtown (out/scenes/manhattan_midtown through tests/base/gencache.py, as planekill_look.py). Mario
stands at the spawn, L calls the jet (as on the pad); the flown jet is then put (E64Plane pos / axes, the assist off,
no stick) out in front of Club Quarters' long north wall (129 m tall: scene.json w218348086, its street clear for
32 m), its nose at the wall, and flies into it: --where street ~3 m up, high ~70 m up the tower. --cam game: the
game's own boom camera (what the player sees); street: a fixed spectator camera (gE64DebugCam) down on the street
beside the tower, looking up at the impact. Frames: OUT/frames/*.png (the last of the approach, then every game frame
of the boom's first 45, every third after), OUT/boom_look.json (per frame: the boom's frame, quads, gfxFree,
starved). The video plugin is the harness default (Glide64mk2 + HLE RSP); M64_GFX / M64_CPO=1 choose others.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.append(os.path.join(ROOT, "tests", "base"))
argv = sys.argv[1:]


def opt(name, default=None):
    if name in argv:
        i = argv.index(name)
        v = argv[i + 1]
        del argv[i:i + 2]
        return v
    return default


ROM = opt("--rom")
BASE_DIR = opt("--base-dir")    # (another base's web/base: the ROM made on it -- a before / after -- with --elf, its ELF)
ELF = opt("--elf")
if ELF:
    os.environ["M64_ELF"] = os.path.abspath(ELF)
WHERE = opt("--where", "street")
CAM = opt("--cam", "game")
PEOPLE = int(opt("--people", "0"))   # (adults put on the street in front of the impact: the blast kills them)
OUT = os.path.abspath(argv[0] if argv else os.path.join(ROOT, "out", "tests", "boom_look"))
if ROM is None:
    import gencache
    ROM = os.path.join(ROOT, "out", "roms", "planekill_midtown.z64" if BASE_DIR is None else "boom_midtown_other.z64")
    usa = os.environ["E64_ROM"]
    ok, msg = gencache.rom(os.path.join(ROOT, "out", "scenes", "manhattan_midtown"), ROM, usa,
                           None if BASE_DIR is None else list(gencache.DEFAULT_ARGS) + ["--base-dir", BASE_DIR])
    if not ok:
        sys.exit("the midtown ROM: %s" % msg)
    sys.argv = [sys.argv[0], ROM]
FR = os.path.join(OUT, "frames")
os.makedirs(FR, exist_ok=True)
from e64lib import *  # noqa: E402,F401

MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE, MS_BOOM = range(5)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)
MPU = 0.011845252977372055
# Club Quarters (scene.json w218348086): its north wall's middle (units), the outward normal, the ground there (m),
# the spawn's ground (m) -- Mario's y at the spawn is the spawn's ground
WALL = (7107.0, -10386.0)
NRM = (-0.479, 0.878)
GROUND_M, SPAWN_M = 4.5004, 3.8372
meta = []
log = dict(rom=os.path.basename(ROM), gfx=os.path.basename(os.environ.get("M64_GFX", "mupen64plus-video-glide64mk2.so")),
           cpo=os.environ.get("M64_CPO", "default"), where=WHERE, cam=CAM, events=[])


def ev(*a):
    s = " ".join(str(x) for x in a)
    print(s, flush=True)
    log["events"].append(s)


def plane(h):
    b = h.syms["gE64Plane"]
    v = lambda o: tuple(h.f32(b + o + 4 * i) for i in range(3))
    return dict(pos=v(0x04), speed=h.f32(b + 0x1C), pstate=h.s32(b + 0x2C), mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34))


def boom(h):
    b = h.syms["gE64Boom"]
    return dict(frames=h.s32(b), at=(h.f32(b + 8), h.f32(b + 12), h.f32(b + 16)), kind=h.s32(b + 0x14),
                quads=h.s32(b + 0x1C), ticks=h.u32(b + 0x20), gfxFree=h.s32(b + 0x24), starved=h.s32(b + 0x2C), precam=h.s32(b + 0x30), wallCam=h.s32(b + 0x34))


P_OFF, P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD, P_DOWN = range(10)


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32)))
    return outp


def place_person(h, a, x, y, z):
    """(test_planekill.py's) a person standing still at (x, z), full of life"""
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    h.w16(a + 18, 30000)
    h.wf32(a + 24, x)
    h.wf32(a + 32, z)
    h.wf32(a + 28, y)
    for o in (104, 108, 124, 128, 56, 60):
        h.wf32(a + o, 0.0)
    h.w8(a + 116, 3)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)


def life(h):
    b = h.syms["gE64Life"]
    return dict(blastKills=h.s32(b + 0xEC), blastDowns=h.s32(b + 0xF0), kills=h.s32(b + 0x8C))


def put_people(h, gy):
    # (put late, ~10 frames before the hit: placed earlier, the low fast jet scattered them -- they run from it)
        # adults on the street in front of where the jet will hit (the street run's impact: the house in front of the
        # tower), 3-8 m out from it, spread along it
        hit = (6878.0, -9966.0) if WHERE == "street" else WALL
        tx, tz = -NRM[1], NRM[0]
        adults = [p for p in people(h) if p["kid"] == 0 and p["mode"] not in (P_DEAD, P_OFF)][:PEOPLE]
        for i, p in enumerate(adults):
            # (to either side of the impact, not in front of it: the fireball hides what is between it and the camera)
            out_ = 260.0 + 90.0 * (i % 3)
            along = (1 if i % 2 == 0 or CAM == "kills" else -1) * (520.0 + 120.0 * (i // 2 if CAM != "kills" else i))
            place_person(h, p["a"], hit[0] + NRM[0] * out_ + tx * along, gy, hit[1] + NRM[1] * out_ + tz * along)
        ev("people placed", len(adults))
        return life(h)


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def spectator(h, cam=None, foc=None, fov=55.0):
    d = h.syms["gE64DebugCam"]
    if cam is None:
        h.w32(d, 0)
        return
    h.w32(d, 1 | 8)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, float(cam[k]))
        h.wf32(d + 0x10 + 4 * k, float(foc[k]))
    h.wf32(d + 0x1C, fov)


def ctl(h, on=True):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, 1 if on else 0)
    h.w8(b + 0x6C, 0)
    h.w8(b + 0x6D, 0)
    h.w16(b + 0x6E, 0)


def place(h, pos, fwd, speed):
    """the flown jet at pos, its nose along fwd (unit), wings level, at speed; the assist off (test_crash.py's)"""
    b = h.syms["gE64Plane"]
    fl = math.hypot(fwd[0], fwd[2])
    up = (-fwd[0] / fl * fwd[1], fl, -fwd[2] / fl * fwd[1])
    left = (up[1] * fwd[2] - up[2] * fwd[1], up[2] * fwd[0] - up[0] * fwd[2], up[0] * fwd[1] - up[1] * fwd[0])
    for i in range(3):
        h.wf32(b + 0x04 + 4 * i, float(pos[i]))
        h.wf32(b + 0x10 + 4 * i, float(fwd[i]))
        h.wf32(b + 0x80 + 4 * i, float(fwd[i]))
        h.wf32(b + 0x8C + 4 * i, float(up[i]))
        h.wf32(b + 0x98 + 4 * i, float(left[i]))
    h.wf32(b + 0x1C, float(speed))
    h.wf32(b + 0x20, 1.0)
    h.w32(b + 0x5C, 0)
    h.w32(b + 0x2C, PS_AIR)


def grab(h, tag, extra):
    path = os.path.join(FR, "%s_%03d.png" % (tag, len(meta)))
    h.screenshot(path)
    meta.append(dict(file=os.path.basename(path), **extra))


def script(h):
    yield from boot(h)
    ms = h.syms["gMarioStates"]
    for _ in range(300):        # (the map loads: Mario on its ground)
        yield 2
        if h.f32(ms + 0x40) != 0.0:
            break
    yield 150
    my = h.f32(ms + 0x40)
    gy = my + (GROUND_M - SPAWN_M) / MPU
    ev("spawn: mario y", round(my), "the tower's ground", round(gy))
    h.press(0x2000)     # L: the jet
    yield 4
    h.release()
    for _ in range(120):
        yield from game_frame(h)
        if plane(h)["mstate"] == MS_FLY:
            break
    if plane(h)["mstate"] != MS_FLY:
        ev("no jet came")
        h.stop()
        return
    yield 20
    hgt = 260.0 if WHERE == "street" else 70.0 / MPU
    d0 = 2300.0
    start = (WALL[0] + NRM[0] * d0, gy + hgt, WALL[1] + NRM[1] * d0)
    impact = (WALL[0], gy + hgt + 150.0, WALL[1])
    ctl(h, True)
    place(h, start, (-NRM[0], 0.0, -NRM[1]), 90.0)
    ev("placed at", [round(v) for v in start], "flying at the wall", [round(v) for v in impact])
    if CAM == "kills":
        # (--people: a spectator on the street beside the people, the impact at the frame's edge: the blast's victims)
        hit = (6878.0, -9966.0) if WHERE == "street" else WALL
        tx, tz = -NRM[1], NRM[0]
        cam = (hit[0] + NRM[0] * 1500 + tx * 1900, gy + 230.0, hit[1] + NRM[1] * 1500 + tz * 1900)
        foc = (hit[0] + NRM[0] * 300 + tx * 600, gy + 200.0, hit[1] + NRM[1] * 300 + tz * 600)
        spectator(h, cam, foc, 60.0)
    if CAM == "street":
        # down on the street, along the wall and out in front of it, looking up at the impact
        tx, tz = -NRM[1], NRM[0]
        cam = (WALL[0] + NRM[0] * 1700 + tx * 2200, gy + 170.0, WALL[1] + NRM[1] * 1700 + tz * 2200)
        foc = (impact[0], impact[1] + (300.0 if WHERE == "street" else 500.0), impact[2])
        spectator(h, cam, foc, 62.0 if WHERE == "street" else 70.0)
    k = 0
    for k in range(90):
        yield from game_frame(h)
        place_left = plane(h)
        if place_left["mstate"] != MS_FLY:
            break
        if PEOPLE and k == 12:
            L0 = put_people(h, gy)
        if k % 2 == 0:
            grab(h, "approach", dict(f=k, pos=[round(v) for v in place_left["pos"]]))
    B = boom(h)
    ev("boom: frames", B["frames"], "at", [round(v) for v in B["at"]], "kind", B["kind"], "mstate", plane(h)["mstate"],
       "precam", B["precam"], "wallCam", B["wallCam"])
    if B["frames"] == 0:
        ev("no boom")
        h.stop()
        return
    for k in range(80):
        yield from game_frame(h)
        if k < 46 or k % 3 == 0:
            B = boom(h)
            grab(h, "boom", dict(boom=B["frames"], quads=B["quads"], gfxFree=B["gfxFree"], starved=B["starved"], ticks=B["ticks"]))
            if k % 5 == 0:
                ev("  boom +%d: quads %d gfxFree %d starved %d ticks %d" % (B["frames"], B["quads"], B["gfxFree"], B["starved"], B["ticks"]))
    if PEOPLE:
        L1 = life(h)
        ev("blast kills", L1["blastKills"] - L0["blastKills"], "downs", L1["blastDowns"] - L0["blastDowns"])
        log["blastKills"] = L1["blastKills"] - L0["blastKills"]
        log["blastDowns"] = L1["blastDowns"] - L0["blastDowns"]
    spectator(h)
    h.stop()


h = Harness(ROM)
h.watchdog = int(os.environ.get("E64_WATCHDOG", "120"))
h.on_stall = lambda hh: (ev("STALL at frame %d" % hh.frame), dump_state(hh))
try:
    h.run(script)
finally:
    json.dump(dict(log=log, frames=meta), open(os.path.join(OUT, "boom_look.json"), "w"), indent=0)
print("frames", len(meta), "->", FR)
