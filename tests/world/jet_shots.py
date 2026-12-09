#!/usr/bin/env python3
"""The jet's look in the emulator (e64_plane.c, docs/knowledge/engineering/plane.md): Mario walks to the first plane
spot of a world ROM and gets in, then the debug camera (gE64DebugCam) frames the parked jet -- three-quarter front,
side, top, rear with the exhaust (throttle held up, the jet held still) -- and the flight: the take-off run and the
lift-off (the game's chase camera), the climb-out, a bank, the cockpit view, the afterburner from behind, low over
the city from above.
   M64_RES=640x480 python3 tests/world/jet_shots.py ROM OUT [--gfx gliden64]
Writes OUT/NN_<what>.png and OUT/shots.json (tests/world/jet_sheet.py makes the contact sheet)."""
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

ROM, OUT = sys.argv[1], sys.argv[2]
import struct  # noqa
os.makedirs(OUT, exist_ok=True)
# (the plane's helpers, as tests/n64/emu/plane_world.py has them)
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


shots = []
A, B, Z, CUP = 0x8000, 0x4000, 0x2000, 0x0008
PB = None
BASIS = {}


def vec(h, off):
    return [h.f32(PB + off + 4 * i) for i in range(3)]


def local(h, lx, ly, lz):
    """the jet's local point (x left, y up, z nose) in level coordinates"""
    p, f, u, l = vec(h, 0x04), vec(h, 0x80), vec(h, 0x8C), vec(h, 0x98)
    return [p[i] + l[i] * lx + u[i] * ly + f[i] * lz for i in range(3)]


def cam(h, eye, focus, fov=45.0):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 4)          # (bit 1 would hide Mario: he sits in the cockpit)
    for i in range(3):
        h.wf32(d + 4 + 4 * i, float(eye[i]))
        h.wf32(d + 0x10 + 4 * i, float(focus[i]))
    h.wf32(d + 0x1C, fov)
    h.w32(d + 0x20, 0)


def cam_off(h):
    h.w32(h.syms["gE64DebugCam"], 0)


def shot(h, name):
    p = os.path.join(OUT, "%02d_%s.png" % (len(shots), name))
    h.screenshot(p)
    s = st(h)
    shots.append(dict(name=name, png=os.path.basename(p), speed=round(s["speed"], 1), agl=round(s["agl"]),
                      pstate=s["pstate"], throttle=round(s["throttle"], 2)))
    print("shot", name, shots[-1], flush=True)


def hold(h, frames, eye_l=None, focus_l=(0, 150, 0), fov=45.0, sx=0, sy=0, buttons=0, throttle=None, still=None):
    """frames of the game with the test inputs; the debug camera at a local point of the jet (follows it)"""
    for _ in range(frames):
        ctl(h, sx, sy, buttons)
        if throttle is not None:
            h.wf32(PB + 0x20, throttle)
        if still is not None:
            for i in range(3):
                h.wf32(PB + 0x04 + 4 * i, still[i])
                for o in (0x10, 0x80, 0x8C, 0x98):
                    h.wf32(PB + o + 4 * i, BASIS[o][i])
            h.wf32(PB + 0x1C, 0.0)
        if eye_l is not None:
            cam(h, local(h, *eye_l), local(h, *focus_l), fov)
        yield from game_frame(h)


def script(h):
    global PB
    PB = h.syms["gE64Plane"]
    yield from boot(h)
    sp = spots(ROM)
    s0 = sp[0]
    a = s0["yaw"] / 32768 * math.pi
    fx, fz = math.sin(a), math.cos(a)
    lx, lz = fz, -fx
    tp = (s0["x"] + fx * 150 + lx * 230, s0["y"] + 250, s0["z"] + fz * 150 + lz * 230)
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, tp[0]); h.wf32(b + 0x44, tp[1]); h.wf32(b + 0x48, tp[2]); h.w32(b + 0x3C, 1)
    for _ in range(300):
        yield 2
        if st(h)["count"] >= 1:
            break
    yield 60
    # in: B by the cockpit (the harness's B bit), then seated
    ctl(h, on=False)
    for _ in range(3):
        h.press(0x40)
        yield 4
        h.release()
        yield 30
        if st(h)["mstate"] != 0:
            break
    yield 60
    still = vec(h, 0x04)
    for o in (0x10, 0x80, 0x8C, 0x98):
        BASIS[o] = vec(h, o)
    # ---- parked (Mario in it, the engine idling)
    yield from hold(h, 50, (760, 330, 980), (0, 160, 40), 42, still=still)
    shot(h, "parked_front34")
    yield from hold(h, 30, (1650, 210, 60), (0, 160, 40), 42, still=still)
    shot(h, "parked_side")
    yield from hold(h, 30, (0, 1750, -260), (0, 120, 0), 48, still=still)
    shot(h, "parked_top")
    yield from hold(h, 40, (-640, 300, -1250), (0, 170, -120), 42, throttle=1.0, still=still)
    shot(h, "parked_rear_exhaust")
    yield from hold(h, 30, (420, 110, 1180), (0, 170, 80), 44, still=still, throttle=0.0)
    shot(h, "parked_front_low")
    # the controls: stick right and back, the tail and the left wing close (deflections, hinges)
    yield from hold(h, 30, (520, 420, -900), (180, 160, -260), 40, sx=64, sy=-64, still=still)
    shot(h, "controls")
    # ---- the take-off: the game's camera
    cam_off(h)
    ctl(h, 0, 0, 0)
    yield 10
    took = False
    for f in range(400):
        yield from hold(h, 1, buttons=A)
        if st(h)["pstate"] == 2:
            took = True
            break
    yield from hold(h, 4, buttons=A)
    shot(h, "takeoff")
    yield from hold(h, 70, sy=-20)
    shot(h, "climb_out")
    # up over the towers first (the assist steers round them low down)
    for _ in range(400):
        yield from hold(h, 1, sy=-50, buttons=A)
        if st(h)["agl"] > 9000:
            break
    yield from hold(h, 40, buttons=A)
    shot(h, "chase_cruise")
    yield from hold(h, 22, sx=60)
    shot(h, "bank")
    yield from hold(h, 40, sx=-30)
    yield from hold(h, 30)
    # the cockpit view
    yield from hold(h, 2, buttons=CUP)
    yield from hold(h, 40, sx=20)
    shot(h, "cockpit")
    yield from hold(h, 2, buttons=CUP)
    yield from hold(h, 20)
    # the afterburner from behind and beside (the debug camera following)
    yield from hold(h, 40, (-420, 260, -1300), (0, 170, -100), 44, buttons=A, throttle=1.0)
    shot(h, "afterburner")
    yield from hold(h, 30, (900, 420, 700), (0, 150, 0), 46, throttle=1.0, sx=25)
    shot(h, "flying_front34")
    # low over the city: from above and ahead, the streets below
    for _ in range(300):
        yield from hold(h, 1, sy=40, throttle=0.6)
        if st(h)["agl"] < 5000:
            break
    yield from hold(h, 30, (-700, 900, -1500), (0, 0, 600), 50, throttle=0.8)
    shot(h, "low_over_city")
    cam_off(h)
    res = dict(took_off=took, final=st(h))
    json.dump(dict(shots=shots, res=res), open(os.path.join(OUT, "shots.json"), "w"), indent=1)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
print(json.dumps(shots))
