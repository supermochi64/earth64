#!/usr/bin/env python3
"""The immune looks (life.md "The immune looks"; Dec 9 2026: they can never be hurt or killed): the men in
a black hat (or a kippa) of Jerusalem and New York and the Gulf's women in an abaya and niqab are treated as children
are: no blow, cut, pellet, car, jet or blast hurts them (no blood, no cry, no death), they startle and run -- and the
normal people right beside them still die. One process per run (the harness runs one emulator a process), on the test
map with townspeople (make_test_blob.py --life --looks FOLK,GARB); a person is re-dressed in the look by the
gE64Life.req 7 hook (person_looks rolled until they wear it, as the place dresses people):
  hat-car: a black hat (Israel), cut by a katana, shot, punched, the crash's blast, and run over by the car at speed;
  kippa-plane: a kippa (Israel), the same hand weapons and blast, and the jet rolling fast through them;
  abaya-car / abaya-plane: an abaya (the Gulf), the same.
Each: a close-up screenshot (OUTDIR/<run>_look.png) and one after the car / jet (OUTDIR/<run>_after.png).
usage: test_immune.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else os.path.join(E.OUT, "tests", "immune")
os.makedirs(out, exist_ok=True)
P_OFF, P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD, P_DOWN = range(10)
KATANA, SHOTGUN, PUNCH = 1, 2, 3
GARB_BLACKHAT, GARB_KIPPA, GARB_ABAYA = 12, 13, 14
MS_FLY, PS_GROUND = 2, 1
# run: (look, place's FOLK,GARB, vehicle)
RUNS = {"hat-car": (GARB_BLACKHAT, "11,10", "car"), "kippa-plane": (GARB_KIPPA, "11,10", "plane"),
        "abaya-car": (GARB_ABAYA, "7,3", "car"), "abaya-plane": (GARB_ABAYA, "7,3", "plane")}
CAR = (600, 0, 1200)
RUN_Z = 4000.0
MS_POS, MS_FACE = 0x3C, 0x2E


def life(h):
    b = h.syms["gE64Life"]
    return dict(hits=h.s32(b + 0x88), kills=h.s32(b + 0x8C), blood=h.s32(b + 0x98), downs=h.s32(b + 0xDC),
                cries=h.s32(b + 0xE0), planeHits=h.s32(b + 0xE4), planeKills=h.s32(b + 0xE8),
                blastKills=h.s32(b + 0xEC), blastDowns=h.s32(b + 0xF0))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), garb=h.u8(a + 22), immune=h.u8(a + 23),
                             x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32), hp=h.u8(a + 116)))
    return outp


def person(h, k):
    m = [p for p in people(h) if p["k"] == k]
    return m[0] if m else dict(k=k, mode=P_OFF, kid=0, garb=0, immune=0, x=0.0, y=0.0, z=0.0, hp=0, a=0)


def place(h, p, x, z, yaw=None):
    """(test_runover.py's) a person standing still at (x, z), full of life"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    if yaw is not None:
        h.w16(a + 16, yaw)
    h.w16(a + 18, 30000)
    h.wf32(a + 24, x)
    h.wf32(a + 32, z)
    h.wf32(a + 28, 0.0)
    h.wf32(a + 104, 0.0)
    h.wf32(a + 108, 0.0)
    h.w8(a + 116, 3)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)
    h.wf32(a + 124, 0.0)
    h.wf32(a + 128, 0.0)
    h.wf32(a + 56, 0.0)
    h.wf32(a + 60, 0.0)
    h.wf32(a + 64, 0.0)
    h.wf32(a + 68, 0.0)


def req(h, kind, **kw):
    """a gE64Life.req call (e64_life.c hits_this_frame): 1 sphere, 2 ray, 5 blast, 7 re-dress"""
    b = h.syms["gE64Life"]
    for i, v in enumerate(kw.get("p", (0.0, 0.0, 0.0))):
        h.wf32(b + 0xA0 + 4 * i, float(v))
    for i, v in enumerate(kw.get("d", (0.0, 0.0, 0.0))):
        h.wf32(b + 0xAC + 4 * i, float(v))
    h.wf32(b + 0xB8, float(kw.get("r", 0.0)))
    h.wf32(b + 0xBC, float(kw.get("w", 0.0)))
    h.w32(b + 0xC0, kw.get("yaw", 0))
    h.w32(b + 0xC4, kw.get("k", 0))
    h.w32(b + 0xC8, -1)
    h.w32(b + 0x9C, kind)
    for _ in range(10):
        yield 1
        if h.s32(b + 0x9C) == 0:
            break
    return h.s32(b + 0xC8)


def pick_normal(h, used):
    for p in people(h):
        if p["k"] not in used and not p["kid"] and not p["immune"] and p["mode"] not in (P_OFF, P_DEAD, P_DOWN, P_SIT):
            used.append(p["k"])
            return p
    return None


def park_others(h, keep, x0, z0):
    for i, p in enumerate(people(h)):
        if p["k"] not in keep and p["mode"] != P_DEAD:
            place(h, p, x0 - 150 * (i % 8), z0 + 300.0 * (i // 8))


def unhurt(q):
    return q["mode"] not in (P_DEAD, P_DOWN, P_HURT, P_OFF) and q["hp"] == 3


def make_script(name, res):
    look, _, vehicle = RUNS[name]

    def script(h):
        yield from E.boot_to_map(h, None, res)
        yield 60
        used = []
        ps = [p for p in people(h) if p["mode"] not in (P_OFF, P_DEAD, P_SIT)]
        a = ps[0]
        used.append(a["k"])
        ok = yield from req(h, 7, k=a["k"], yaw=look)
        q = person(h, a["k"])
        res.check("%s: re-dressed in the look, immune" % name, ok == 1 and q["garb"] == look and q["immune"] == 1 and not q["kid"],
                  "req %d garb %d immune %d kid %d" % (ok, q["garb"], q["immune"], q["kid"]))
        b1, b2 = pick_normal(h, used), pick_normal(h, used)
        res.check("%s: two normal adults beside them" % name, b1 is not None and b2 is not None, "")
        if b1 is None or b2 is None:
            return
        # the close-up: the three side by side in front of Mario, facing the camera
        ms = h.syms["gMarioStates"]
        mx, mz = h.f32(ms + MS_POS), h.f32(ms + MS_POS + 8)
        yawr = h.s16(ms + MS_FACE) / 32768 * math.pi
        fx, fz, rx, rz = math.sin(yawr), math.cos(yawr), math.cos(yawr), -math.sin(yawr)
        face = (h.s16(ms + MS_FACE) + 0x8000) & 0xFFFF
        park_others(h, [a["k"], b1["k"], b2["k"]], mx - 2500.0, mz - 2500.0)
        for i, p in enumerate((b1, a, b2)):
            place(h, p, mx + fx * 300 + rx * (i - 1) * 75, mz + fz * 300 + rz * (i - 1) * 75, face)
        yield 24
        # (the debug camera before them at eye height, Mario hidden)
        my = h.f32(ms + MS_POS + 4)
        d = h.syms["gE64DebugCam"]
        for k, v in enumerate((mx + fx * 60, my + 125, mz + fz * 60)):
            h.wf32(d + 4 + 4 * k, v)
        for k, v in enumerate((mx + fx * 300, my + 100, mz + fz * 300)):
            h.wf32(d + 0x10 + 4 * k, v)
        h.wf32(d + 0x1C, 45.0)
        h.w32(d, 1 | 2 | 8)
        yield 4
        h.screenshot(os.path.join(out, "%s_look.png" % name))
        h.w32(d, 0)
        yield 2

        # the hand weapons, 1500 ahead: the punch first (nobody has been hurt yet: no cries, no blood about)
        X, Z = mx + fx * 1500, mz + fz * 1500

        def setup(beside):
            place(h, person(h, a["k"]), X, Z)
            if beside is not None:
                place(h, person(h, beside["k"]), X - 70.0, Z)

        setup(b1)
        yield 2
        l0 = life(h)
        for i in range(3):
            n = yield from req(h, 1, p=(X + 20.0, 80.0, Z), r=30.0, k=PUNCH)
            res.check("%s: punch %d on them does not land" % (name, i + 1), n == 0, "hits %d" % n)
            yield 8
        yield 30
        qa, l1 = person(h, a["k"]), life(h)
        res.check("%s: punched: no hit, no blood, no cry, unhurt, they run" % name,
                  l1["hits"] == l0["hits"] and l1["blood"] == 0 and l1["cries"] == l0["cries"] and unhurt(qa)
                  and qa["mode"] == P_FLEE,
                  "hits %d -> %d blood %d cries %d -> %d mode %d hp %d" % (l0["hits"], l1["hits"], l1["blood"], l0["cries"],
                                                                         l1["cries"], qa["mode"], qa["hp"]))
        setup(b1)
        yield 2
        n = yield from req(h, 1, p=(X - 90.0, 80.0, Z), r=30.0, k=PUNCH)
        res.check("%s: the one beside is punched (hit)" % name, n == 1, "hits %d" % n)
        yield 40
        # the katana: one cut over both
        setup(b1)
        yield 2
        n = yield from req(h, 1, p=(X - 35.0, 80.0, Z), r=60.0, k=KATANA)
        yield 6
        qa, qb = person(h, a["k"]), person(h, b1["k"])
        res.check("%s: katana: the one beside is cut down, they are untouched and run" % name,
                  n == 1 and qb["mode"] == P_DEAD and unhurt(qa) and qa["mode"] == P_FLEE,
                  "hits %d, beside mode %d, they mode %d hp %d" % (n, qb["mode"], qa["mode"], qa["hp"]))
        yield 40
        # the shotgun: two pellets along +x through them into b2 standing behind them
        setup(None)
        place(h, person(h, b2["k"]), X + 90.0, Z)
        yield 2
        r1 = yield from req(h, 2, p=(X - 400.0, 90.0, Z), d=(1.0, 0.0, 0.0), r=900.0, w=4.0, k=SHOTGUN)
        r2 = yield from req(h, 2, p=(X - 400.0, 95.0, Z), d=(1.0, 0.0, 0.0), r=900.0, w=4.0, k=SHOTGUN)
        yield 6
        qa, qb = person(h, a["k"]), person(h, b2["k"])
        res.check("%s: shotgun: the pellets pass through them and kill the one behind" % name,
                  r1 == 1 and r2 == 1 and qb["mode"] == P_DEAD and unhurt(qa),
                  "pellets %d %d, behind mode %d, they mode %d hp %d" % (r1, r2, qb["mode"], qa["mode"], qa["hp"]))
        yield 40

        # the car or the jet
        if vehicle == "car":
            yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
            yield 10
            yield from T.tap(h, H.B, 3, 40)
            res.check("%s: in the car" % name, E.action(h) == E.ACT_E64_DRIVE, "action %x" % E.action(h))
            yield 30
            c = E.car_state(h)
            cx, _, cz = c["pos"]
            b3 = pick_normal(h, used)
            park_others(h, [a["k"], b3["k"]], cx - 2500.0, cz - 2500.0)
            # (side by side in the car's path, +z as test_runover.py drives: the other dead ahead -- off the middle a
            # desperate jump clears the car -- and they 65 beside, well inside the car's width)
            place(h, person(h, a["k"]), cx + 65.0, cz + 1100.0)
            place(h, person(h, b3["k"]), cx, cz + 1100.0)
            l0 = life(h)
            top = 0.0
            for _ in range(60):
                c = E.car_state(h)
                top = max(top, c["fwd"])
                h.press(H.A if c["fwd"] < 40 else 0, (0, 0))
                yield 1
                if person(h, b3["k"])["mode"] == P_DEAD:
                    break
            yield 12
            h.press(0, (0, 0))
            h.screenshot(os.path.join(out, "%s_after.png" % name))
            qa, qb, l1 = person(h, a["k"]), person(h, b3["k"]), life(h)
            res.check("%s: car at speed: the one beside is run over dead, they are not hit" % name,
                      qb["mode"] == P_DEAD and unhurt(qa) and l1["kills"] == l0["kills"] + 1 and top > 20,
                      "speed %.0f beside mode %d, they mode %d hp %d kills %d -> %d" % (top, qb["mode"], qa["mode"], qa["hp"],
                                                                                      l0["kills"], l1["kills"]))
            for _ in range(90):
                h.press(H.B, (0, 0))
                yield 1
            h.press(0, (0, 0))
        else:
            yield from T.tap(h, H.L, 3, 30)
            pb = h.syms["gE64Plane"]
            for _ in range(60):
                if h.s32(pb + 0x30) == MS_FLY:
                    break
                yield 2
            res.check("%s: L calls the jet" % name, h.s32(pb + 0x30) == MS_FLY, "mstate %d" % h.s32(pb + 0x30))
            h.w32(pb + 0x68, 1), h.w8(pb + 0x6C, 0), h.w8(pb + 0x6D, 0), h.w16(pb + 0x6E, 0)

            def jet(speed):
                for i, v in enumerate((0.0, 0.0, RUN_Z)):
                    h.wf32(pb + 0x04 + 4 * i, v)
                for off, v in ((0x10, (0.0, 0.0, 1.0)), (0x80, (0.0, 0.0, 1.0)), (0x8C, (0.0, 1.0, 0.0)), (0x98, (1.0, 0.0, 0.0))):
                    for i in range(3):
                        h.wf32(pb + off + 4 * i, v[i])
                h.wf32(pb + 0x1C, speed)
                h.wf32(pb + 0x20, 0.0)
                h.w32(pb + 0x5C, 0)
                h.w32(pb + 0x2C, PS_GROUND)
            jet(0.0)
            yield 90
            b3 = pick_normal(h, used)
            park_others(h, [a["k"], b3["k"]], -3000.0, RUN_Z - 1200.0)
            place(h, person(h, a["k"]), 40.0, RUN_Z + 900.0)
            place(h, person(h, b3["k"]), -40.0, RUN_Z + 900.0)
            yield 2
            l0 = life(h)
            jet(35.0)
            for _ in range(70):
                yield 2
                if person(h, b3["k"])["mode"] == P_DEAD:
                    break
            yield 16
            h.screenshot(os.path.join(out, "%s_after.png" % name))
            qa, qb, l1 = person(h, a["k"]), person(h, b3["k"]), life(h)
            res.check("%s: the jet rolling fast: the one beside is struck dead, they are not hit" % name,
                      qb["mode"] == P_DEAD and unhurt(qa) and l1["planeKills"] == l0["planeKills"] + 1,
                      "beside mode %d, they mode %d hp %d planeKills %d -> %d" % (qb["mode"], qa["mode"], qa["hp"],
                                                                                  l0["planeKills"], l1["planeKills"]))
            for _ in range(20):
                h.wf32(pb + 0x1C, 0.0)
                yield 2
        yield 30

        # the crash's blast (gE64Life.req 5, no jet): they and another 300 from it, side by side
        b4 = pick_normal(h, used)
        X, Z = h.f32(ms + MS_POS) + 900.0, h.f32(ms + MS_POS + 8)
        park_others(h, [a["k"], b4["k"]], X - 6000.0, Z)
        place(h, person(h, a["k"]), X + 300.0, Z)
        place(h, person(h, b4["k"]), X - 300.0, Z)
        yield 2
        l0 = life(h)
        yield from req(h, 5, p=(X, 0.0, Z))
        yield 40
        qa, qb, l1 = person(h, a["k"]), person(h, b4["k"]), life(h)
        res.check("%s: the blast: the one beside is killed, they run unhurt" % name,
                  qb["mode"] == P_DEAD and unhurt(qa) and qa["mode"] == P_FLEE and l1["blastKills"] == l0["blastKills"] + 1,
                  "beside mode %d, they mode %d hp %d blastKills %d -> %d" % (qb["mode"], qa["mode"], qa["hp"],
                                                                             l0["blastKills"], l1["blastKills"]))
        yield 60
        res.check("%s: runs on" % name, E.in_level(h), "")
    return script


if "--run" in sys.argv:
    name = sys.argv[sys.argv.index("--run") + 1]
    res = E.Result("immune")
    life_rom = os.path.join(out, "e64_test_immune_%s.z64" % name)
    subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life", "--looks",
                           RUNS[name][1]], stdout=subprocess.DEVNULL)
    E.run(life_rom, make_script(name, res), save_dir=os.path.join(out, "save_%s" % name))
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
fails = []
for name in RUNS:
    r = subprocess.run([sys.executable, os.path.abspath(__file__), rom, out, "--run", name], capture_output=True, text=True)
    for line in r.stdout.splitlines():
        if line.startswith(("PASS", "FAIL", "the script")):
            print(line, flush=True)
    if r.returncode:
        fails.append(name)
print("RESULT", "FAIL" if fails else "PASS")
sys.exit(1 if fails else 0)
