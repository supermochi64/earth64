#!/usr/bin/env python3
"""Earth 64's sound in the emulator (docs/knowledge/engineering/sound.md): records what the game plays (mupen64plus
with the dumpaudio plugin: the emulated audio, sample-exact) through a short scripted scene and writes it as WAVs
with a timeline, so the sound can be measured and listened to.

   python3 tests/n64/emu/sound_demo.py ROM OUT [scene ...]

--solo: the level's music silenced (E64Sound.testSolo). Scenes: walk (Mario stands and walks: the ambience, the footsteps), drive (the nearest car: in, idle, full throttle
through the gears, a drift, hard braking, the horn, a wall, out), jetcrash (the jet flown, dived into the ground: the
explosion and its fire). Writes OUT/<scene>.wav (16-bit stereo at the
game's rate) and OUT/<scene>.json (the phases' start times in seconds and the game's own sound state per frame).
Needs M64_AUDIO_PLUGIN (default $M64_DUMPAUDIO); never E64_FAST (it skips
the audio lists)."""
import os
import sys
import json
import math
import wave

DUMP = os.environ.get("M64_DUMPAUDIO", "dumpaudio.so")
os.environ.setdefault("M64_AUDIO_PLUGIN", DUMP)
os.environ.pop("E64_FAST", None)
from e64lib import *  # noqa: E402

ROM, OUT = sys.argv[1], sys.argv[2]
SCENES = [a for a in sys.argv[3:] if a != "--solo"] or ["walk", "drive"]
SOLO = "--solo" in sys.argv
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_dump.raw")
os.environ["DUMPAUDIO_FILE"] = RAW


def written(h):
    for p in h.plugins:
        try:
            f = p.dumpaudio_written
        except AttributeError:
            continue
        f.restype = C.c_longlong
        return f()
    return 0


class Rec:
    def __init__(self, h):
        self.h = h
        self.marks = []
        self.frames = []

    def mark(self, name):
        self.marks.append((name, written(self.h)))
        print("  %-10s at %.2f s" % (name, written(self.h) / 4 / 32000.0), flush=True)

    def sample(self):
        h = self.h
        st = dict(t=written(h), act=action(h))
        if "gE64Sound" in h.syms:
            b = h.syms["gE64Sound"]
            st.update(rpm=h.f32(b + 0), gear=h.s32(b + 4), throttle=h.f32(b + 8), engVol=h.f32(b + 12),
                      engPitch=h.f32(b + 16), squeal=h.f32(b + 20), bed=[round(h.f32(b + 24 + 4 * i), 3) for i in range(5)],
                      slots=[(h.u8(b + 0x2C) ^ 0x80) - 0x80, (h.u8(b + 0x2D) ^ 0x80) - 0x80], height=h.f32(b + 0x30), shots=h.s32(b + 0x38),
                      last=h.s32(b + 0x3C), ticks=h.u32(b + 0x48))
        gc = h.syms["gE64Car"]
        st.update(speed=h.f32(gc + 0x1C), slip=h.f32(gc + 0x20))
        self.frames.append(st)


def run_frames(rec, n, keys=0, stick=(0, 0)):
    h = rec.h
    for _ in range(n):
        h.press(keys, stick)
        yield 1
        rec.sample()
    h.release()


def get_in(h):
    gc = h.syms["gE64Car"]
    m = mario_pos(h)
    cars = objects(h, "bhvE64Car")
    cars.sort(key=lambda o: math.hypot(o["pos"][0] - m[0], o["pos"][2] - m[2]))
    for c in cars[:4]:
        cp = c["pos"]
        yaw = h.s32(c["addr"] + 0xD4) / 65536.0 * 2 * math.pi
        for side in (1, -1):
            sx, sz = cp[0] + side * math.cos(yaw) * 172 * 1.6, cp[2] - side * math.sin(yaw) * 172 * 1.6
            yield from teleport(h, sx, cp[1] + 100, sz, settle=40)
            for _ in range(45):
                h.press(0, stick_towards(h, cp[0], cp[2], 40))
                yield 1
                if h.s32(gc + 0x9C) != 0:
                    break
            h.release()
            yield 4
            h.press(B)
            yield 4
            h.release()
            for _ in range(60):
                yield 1
                if h.u32(gc) == c["addr"] and action(h) == 0x28830178:
                    return True
    return False


def scene_walk(h, rec):
    rec.mark("stand")
    yield from run_frames(rec, 150)
    rec.mark("walk")
    yield from run_frames(rec, 120, 0, (0, 80))
    rec.mark("run")
    yield from run_frames(rec, 90, 0, (60, 80))
    rec.mark("end")


def scene_drive(h, rec):
    if not (yield from get_in(h)):
        print("PROBLEM no car to get into", flush=True)
        return
    rec.mark("in")
    yield from run_frames(rec, 70)
    rec.mark("throttle")
    yield from run_frames(rec, 150, A)
    rec.mark("lift")
    yield from run_frames(rec, 40)
    rec.mark("drift")
    yield from run_frames(rec, 45, A | R, (80, 0))
    rec.mark("brake")
    yield from run_frames(rec, 40, B)
    rec.mark("horn")
    yield from run_frames(rec, 30, U_CBUTTON)
    yield from run_frames(rec, 15)
    rec.mark("crash")
    yield from run_frames(rec, 160, A, (0, 0))
    rec.mark("out")
    yield from run_frames(rec, 4, Z)
    yield from run_frames(rec, 70)
    rec.mark("end")


def tp_world(h, x, y, z):
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, float(x))
    h.wf32(b + 0x44, float(y))
    h.wf32(b + 0x48, float(z))
    h.w32(b + 0x3C, 1)


def scene_tour(h, rec):
    """places (world units; E64_TOUR="name:x:z,...", default spots in Manhattan mid): dropped from high above
    onto whatever is there (a roof or the street), then standing"""
    spots = os.environ.get("E64_TOUR", "park:5823:-35858,water:18695:-36164,street:0:0")
    for spot in spots.split(","):
        name, x, z = spot.split(":")
        tp_world(h, float(x), 20000.0, float(z))
        yield 30
        for _ in range(200):
            yield 1
            fl = floor_height(h)
            if fl > NO_FLOOR and mario_pos(h)[1] > fl + 400:
                mx, _, mz = mario_pos(h)
                set_mario_pos(h, mx, fl + 100, mz)
            if action(h) & 0x800 == 0 and abs(mario_pos(h)[1] - floor_height(h)) < 5:
                break
        rec.mark(name)
        yield from run_frames(rec, 150)
    rec.mark("end")


def scene_jetcrash(h, rec):
    """the jet (e64_plane.c): called in the air over the spawn, flown level for a moment, then put in a 40-degree dive
    with the assist off into the ground: the explosion (e64_plane_boom.c), its fire, the death warp's fade, back"""
    pb = h.syms["gE64Plane"]
    x, y, z = mario_pos(h)
    set_mario_pos(h, x, y + 1500, z)
    h.w32(pb + 0x68, 3)                          # (test bit 0: the plane's test inputs, bit 1: called now)
    for _ in range(60):
        yield 1
        if h.s32(pb + 0x30) == 2:
            break
    h.wf32(pb + 0x20, 1.0)
    rec.mark("fly")
    yield from run_frames(rec, 150)
    a = math.radians(40)
    fwd, up = (0.0, -math.sin(a), math.cos(a)), (0.0, math.cos(a), math.sin(a))
    left = (up[1] * fwd[2] - up[2] * fwd[1], up[2] * fwd[0] - up[0] * fwd[2], up[0] * fwd[1] - up[1] * fwd[0])
    px, py, pz = (h.f32(pb + 4 + 4 * i) for i in range(3))
    for i in range(3):
        h.wf32(pb + 0x04 + 4 * i, (px, max(py, y + 2400.0), pz)[i])
        h.wf32(pb + 0x10 + 4 * i, fwd[i])
        h.wf32(pb + 0x80 + 4 * i, fwd[i])
        h.wf32(pb + 0x8C + 4 * i, up[i])
        h.wf32(pb + 0x98 + 4 * i, left[i])
    h.w32(pb + 0x5C, 0)                          # (the assist off: it would pull up)
    rec.mark("dive")
    for _ in range(400):
        yield 1
        rec.sample()
        if h.s32(pb + 0x30) == 4:
            break
    rec.mark("boom")
    yield from run_frames(rec, 330)
    rec.mark("end")


def script(h):
    yield from boot(h)
    if SOLO and "gE64Sound" in h.syms:
        h.w32(h.syms["gE64Sound"] + 0x4C, 1)      # the level's music off: Earth 64's own sounds alone
    yield 30
    for name in SCENES:
        rec = Rec(h)
        print("scene", name, flush=True)
        yield from globals()["scene_" + name](h, rec)
        h.recs = getattr(h, "recs", []) + [(name, rec)]


def save(h):
    data = open(RAW, "rb").read()
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    for name, rec in getattr(h, "recs", []):
        if not rec.marks:
            continue
        a, b = rec.marks[0][1], rec.marks[-1][1]
        a -= a % 4
        b -= b % 4
        with wave.open(os.path.join(OUT, name + ".wav"), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(data[a:b])
        json.dump(dict(rate=rate, marks=[(n, (t - a) / 4.0 / rate) for n, t in rec.marks],
                       frames=[dict(f, t=(f["t"] - a) / 4.0 / rate) for f in rec.frames]),
                  open(os.path.join(OUT, name + ".json"), "w"))
        print("wrote", os.path.join(OUT, name + ".wav"), "%.1f s at %d Hz" % ((b - a) / 4.0 / rate, rate), flush=True)
    os.remove(RAW)


h = Harness(ROM)
h.run(script, speed_limit=False)
h.stop()
save(h)
