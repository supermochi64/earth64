#!/usr/bin/env python3
"""Running people over (life.md "Run over", Dec 9 2026: pedestrians can be run over by
car and die): the test map with its townspeople (make_test_blob.py --life), Mario in the red car, one adult put on
the road ahead:
  1. driven at them fast (~40 units a frame): they are hit (P_DEAD, a kill), thrown along the car's way, blood;
  2. a slow car (~7 a frame) at another: they step out of its way in time (alive, not hit);
  3. someone beside the car's path (300 off its side) is not hit (they step aside).
usage: test_runover.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "runover")
os.makedirs(out, exist_ok=True)
res = E.Result("runover")
P_STAND, P_DEAD, P_DOWN = 2, 8, 9
CAR = (600, 0, 1200)
life_rom = os.path.join(out, "e64_test_life.z64")
subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life"],
                      stdout=subprocess.DEVNULL)


def life(h):
    b = h.syms["gE64Life"]
    return dict(hits=h.s32(b + 0x88), kills=h.s32(b + 0x8C), downs=h.s32(b + 0xDC))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32),
                             hp=h.u8(a + 116)))
    return outp


def person(h, k):
    return [p for p in people(h) if p["k"] == k][0]


def place(h, p, x, z, hp=3):
    """(test_punch.py's) a person standing still at (x, z), full of life"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    h.w16(a + 18, 30000)
    h.wf32(a + 24, x)
    h.wf32(a + 32, z)
    h.wf32(a + 28, 0.0)
    h.wf32(a + 104, 0.0)
    h.wf32(a + 108, 0.0)
    h.w8(a + 116, hp)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)
    h.wf32(a + 124, 0.0)
    h.wf32(a + 128, 0.0)
    h.wf32(a + 56, 0.0)
    h.wf32(a + 60, 0.0)


def adults(h, used):
    return [p for p in people(h) if not p["kid"] and p["mode"] not in (P_DEAD, P_DOWN) and p["k"] not in used]


def park_others(h, keep):
    for i, p in enumerate(people(h)):
        if p["k"] not in keep and p["mode"] != P_DEAD:
            place(h, p, -2500.0 - 150 * i, -2500.0)


def run_at(h, target, speed, frames=40):
    """the car pointed straight at the target (+z), held at speed"""
    for _ in range(frames):
        c = E.car_state(h)
        h.press(H.A if c["fwd"] < speed else 0, (0, 0))
        yield 1
        if person(h, target)["mode"] in (P_DEAD, P_DOWN):
            break


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    res.check("in the car", E.action(h) == E.ACT_E64_DRIVE, "action %x" % E.action(h))
    yield 30
    used = []
    # 1. fast, straight at someone 900 ahead of the car's nose (+z)
    c = E.car_state(h)
    cx, _, cz = c["pos"]
    p = adults(h, used)[0]
    used.append(p["k"])
    park_others(h, used)
    place(h, p, cx, cz + 1100)
    l0 = life(h)
    yield from run_at(h, p["k"], 40)
    yield 12
    q = person(h, p["k"])
    h.screenshot(os.path.join(out, "1_fast.png"))
    res.check("1: run over fast: dead", q["mode"] == P_DEAD and life(h)["kills"] == l0["kills"] + 1,
              "mode %d kills %d -> %d" % (q["mode"], l0["kills"], life(h)["kills"]))
    res.check("1: thrown along the car's way", q["z"] > cz + 1100 + 40, "z %.0f (stood at %.0f)" % (q["z"], cz + 1100))
    # stop
    for _ in range(90):
        h.press(H.B, (0, 0))
        yield 1
    h.press(0, (0, 0))
    yield 20
    # 2. slow bump
    c = E.car_state(h)
    cx, _, cz = c["pos"]
    yaw = h.s16(h.syms["gE64Car"] + 0x24) / 32768 * math.pi
    fx, fz = math.sin(yaw), math.cos(yaw)
    p = adults(h, used)[0]
    used.append(p["k"])
    park_others(h, used)
    place(h, p, cx + fx * 420, cz + fz * 420)
    l0 = life(h)
    for _ in range(60):
        c = E.car_state(h)
        h.press(H.A if c["fwd"] < 7 else (H.B if c["fwd"] > 9 else 0), (0, 0))
        yield 1
        if person(h, p["k"])["mode"] in (P_DEAD, P_DOWN):
            break
    q = person(h, p["k"])
    h.press(0, (0, 0))
    h.screenshot(os.path.join(out, "2_slow.png"))
    res.check("2: a slow car: they step aside, alive", q["mode"] != P_DEAD and life(h)["kills"] == l0["kills"],
              "mode %d hp %d kills %d -> %d" % (q["mode"], q["hp"], l0["kills"], life(h)["kills"]))
    for _ in range(90):
        h.press(H.B, (0, 0))
        yield 1
    h.press(0, (0, 0))
    yield 60
    # 3. beside the path: 300 off the car's side, 900 ahead
    c = E.car_state(h)
    cx, _, cz = c["pos"]
    yaw = h.s16(h.syms["gE64Car"] + 0x24) / 32768 * math.pi
    fx, fz = math.sin(yaw), math.cos(yaw)
    p = adults(h, used)[0]
    used.append(p["k"])
    park_others(h, used)
    place(h, p, cx + fx * 900 + fz * 320, cz + fz * 900 - fx * 320)
    l0 = life(h)
    for _ in range(45):
        c = E.car_state(h)
        h.press(H.A if c["fwd"] < 35 else 0, (0, 0))
        yield 1
    q = person(h, p["k"])
    res.check("3: beside the car's path: not hit", q["mode"] not in (P_DEAD, P_DOWN) and life(h)["hits"] == l0["hits"],
              "mode %d hits %d -> %d" % (q["mode"], l0["hits"], life(h)["hits"]))
    h.press(0, (0, 0))


E.run(life_rom, script, save_dir=os.path.join(out, "save"))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
