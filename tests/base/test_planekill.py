#!/usr/bin/env python3
"""Mario's jet and the townspeople (life.md "The plane", Dec 9 2026: the plane can kill
pedestrians too): the test map with its townspeople (make_test_blob.py --life), L calls a jet, then the test puts the
jet (E64Plane pos / axes / speed, the inputs through E64Plane.test bit 0) on these runs:
  1. rolling fast (35 units a frame) at an adult dead ahead: struck (E64_HIT_PLANE), dead, thrown along its way and up
     into the air, a body-hit sound (gE64Sound.impacts) with their cry on a free channel;
  2. at 60 at an adult under the right wing (260 off the nose's line, clear of the fuselage): the wing kills them;
  3. a slow roll (8 a frame): knocked down, alive (the car's thresholds: no kill below 12);
  4. a crawl (2.5 a frame): pushed aside, still standing;
  5. a child dead ahead at 35: never hit (pushed out of its way, alive);
  6. rolling fast (50) past an adult 800 to the side: not struck, but they run (a low, fast jet frightens people);
  7. a 40-degree dive into the ground among people: the crash's blast kills the two near the impact (thrown outwards,
     away from it), knocks down the one further out, the child near it lives (and runs), the one far out runs; the
     kills are heard (two body hits under the boom, on the engine's second channel).
usage: test_planekill.py ROM [OUTDIR] [--record]
  --record: the real audio mixed through the dumpaudio plugin (no E64_FAST): OUTDIR/planekill.wav and per hit the
  peak / RMS of the 0.35 s at the hit against the 0.5 s before it (OUTDIR/planekill_audio.json) -- the suite never
  mixes audio, this is how the hits' sound is measured (testing.md "Sound is not tested by the suite")."""
import json
import math
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if not a.startswith("--")]
rom = args[0]
RECORD = "--record" in sys.argv
QUIET7 = "--no-blast-people" in sys.argv   # (the control recording: the same crash with nobody near it)
OUT0 = os.path.join(os.path.dirname(HERE), "..", "out")
out = args[1] if len(args) > 1 else os.path.join(OUT0, "tests", "planekill")
os.makedirs(out, exist_ok=True)
RAW = os.path.join(out, "_planekill.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
sys.path.insert(0, HERE)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

res = E.Result("planekill")
P_OFF, P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD, P_DOWN = range(10)
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE, MS_BOOM = range(5)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)
life_rom = os.path.join(out, "e64_test_life.z64")
subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life"],
                      stdout=subprocess.DEVNULL)
marks = []      # (name, byte offset in RAW)


def mark(name):
    marks.append((name, os.path.getsize(RAW) if RECORD and os.path.exists(RAW) else 0))


def life(h):
    b = h.syms["gE64Life"]
    return dict(hits=h.s32(b + 0x88), kills=h.s32(b + 0x8C), downs=h.s32(b + 0xDC), planeHits=h.s32(b + 0xE4),
                planeKills=h.s32(b + 0xE8), blastKills=h.s32(b + 0xEC), blastDowns=h.s32(b + 0xF0),
                planeFlees=h.s32(b + 0xF4), impacts=h.s32(b + 0xF8))


def snd(h):
    b = h.syms["gE64Sound"]
    return dict(impacts=h.s32(b + 0x1E4), cries=h.s32(b + 0x1E8), frame=h.s32(b + 0x1EC), ch=h.s32(b + 0x1F0),
                notes=h.s32(b + 0x1F4), retries=h.s32(b + 0x1F8), why=h.s32(b + 0x1FC))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32),
                             hp=h.u8(a + 116), hop=h.f32(a + 64)))
    return outp


def person(h, k):
    m = [p for p in people(h) if p["k"] == k]
    return m[0] if m else dict(k=k, mode=P_OFF, kid=0, x=0.0, y=0.0, z=0.0, hp=0, hop=0.0, a=0)


def place_person(h, p, x, z, kid=None):
    """(test_runover.py's) a person standing still at (x, z), full of life"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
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
    if kid is not None:
        h.w8(a + 8, kid)


def pick(h, used, kid=0):
    for p in people(h):
        if p["k"] not in used and p["mode"] not in (P_DEAD, P_DOWN, P_OFF):
            if kid is None or p["kid"] == kid:
                used.append(p["k"])
                return p
    return None


def park_others(h, keep):
    for i, p in enumerate(people(h)):
        if p["k"] not in keep and p["mode"] != P_DEAD:
            place_person(h, p, -3000.0 - 150 * (i % 8), RUN_Z - 1200.0 + 300.0 * (i // 8))   # (off the runs, near enough to stay)


def pst(h):
    b = h.syms["gE64Plane"]
    return dict(obj=h.u32(b), pos=(h.f32(b + 4), h.f32(b + 8), h.f32(b + 12)), speed=h.f32(b + 0x1C),
                pstate=h.s32(b + 0x2C), mstate=h.s32(b + 0x30), booms=h.s32(b + 0xCC))


def boom(h):
    b = h.syms["gE64Boom"]
    return dict(frames=h.s32(b), at=(h.f32(b + 8), h.f32(b + 12), h.f32(b + 16)))


def ctl(h, buttons=0):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, 1)
    h.w8(b + 0x6C, 0)
    h.w8(b + 0x6D, 0)
    h.w16(b + 0x6E, buttons)


def jet_at(h, pos, fwd, speed, pstate):
    """the flown jet at pos, its nose along fwd (unit), wings level, at speed; no throttle, the assist off"""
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
    h.wf32(b + 0x20, 0.0)
    h.w32(b + 0x5C, 0)
    h.w32(b + 0x2C, pstate)


RUN_Z = 4000.0       # the ground runs: the jet at (x, 0, RUN_Z) rolling +z (open ground, away from the walkers' loop)


def ground_run(h, tag, target, x0, speed, hold=False, frames=70, stop=None):
    """the jet put on the ground at (x0, 0, RUN_Z) heading +z at speed (held there each frame: hold), run until the
    target is struck / the frames are over; returns (life before, sound before)"""
    ctl(h)
    jet_at(h, (x0, 0.0, RUN_Z), (0.0, 0.0, 1.0), speed, PS_GROUND)
    l0, s0 = life(h), snd(h)
    for f in range(frames):
        if hold:
            h.wf32(h.syms["gE64Plane"] + 0x1C, float(speed))
        yield 2
        if life(h)["planeHits"] > l0["planeHits"] and not any(m[0] == tag for m in marks):
            mark(tag)
        if stop is not None and stop(person(h, target)):
            break
    return l0, s0


def halt(h):
    """the jet stopped (speed 0) where it is"""
    for _ in range(20):
        h.wf32(h.syms["gE64Plane"] + 0x1C, 0.0)
        yield 2


CAR = (600.0, 0.0, 1200.0)


def car_obj(h):
    a = h.u32(h.syms["gE64PlaneCarLast"])
    if a == 0:
        return None
    return dict(a=a, pos=(h.f32(a + 0xA0), h.f32(a + 0xA4), h.f32(a + 0xA8)), wreck=h.s32(a + 0xFC))


def car_hits(h):
    b = h.syms["gE64PlaneCarHits"]
    return [h.s32(b + 4 * i) for i in range(3)]


def car_runs(h):
    b = h.syms["gE64Plane"]
    # (the jet's nose box reaches 570 ahead of its gear: put behind the car's tail with a gap)
    z0 = CAR[2] - 232.0 - 570.0 - 80.0
    # C1: a crawl (2.5 a frame, held): stopped at it, the car where it was
    ctl(h)
    jet_at(h, (CAR[0], 0.0, z0), (0.0, 0.0, 1.0), 2.5, PS_GROUND)
    k0 = car_hits(h)
    for _ in range(40):
        if h.f32(b + 0x1C) > 0.0:
            h.wf32(b + 0x1C, 2.5)
        yield 2
    c, k1, s = car_obj(h), car_hits(h), pst(h)
    res.check("C1: a crawl stops at a car", c is not None and k1[0] > k0[0] and abs(c["pos"][2] - CAR[2]) < 5 and s["pos"][2] < CAR[2] - 232.0 - 400.0,
              "stops %d -> %d car z %s jet z %.0f" % (k0[0], k1[0], c and round(c["pos"][2]), s["pos"][2]))
    # C2: a slow roll (10, coasting): it shoves the car, heard
    cz0 = c["pos"][2] if c else CAR[2]
    crashes0 = h.s32(b + 0x48)
    jet_at(h, (CAR[0], 0.0, cz0 - 232.0 - 570.0 - 30.0), (0.0, 0.0, 1.0), 10.0, PS_GROUND)
    for _ in range(30):
        yield 2
        if car_hits(h)[1] > k1[1] and not any(m[0] == "C2_shove" for m in marks):
            mark("C2_shove")
    c, k2 = car_obj(h), car_hits(h)
    res.check("C2: a slow roll shoves it", c is not None and k2[1] > k1[1] and c["pos"][2] > cz0 + 15 and c["wreck"] == 0,
              "shoves %d -> %d car z %.0f -> %s wreck %s" % (k1[1], k2[1], cz0, c and round(c["pos"][2]), c and c["wreck"]))
    yield from halt(h)
    # C3: fast (25, under the take-off run's fatal 30): the car is thrown, tumbling, the jet lives on; a crash heard
    cz0 = c["pos"][2] if c else CAR[2]
    cy0 = c["pos"][1] if c else 0.0
    jet_at(h, (CAR[0], 0.0, cz0 - 232.0 - 570.0 - 200.0), (0.0, 0.0, 1.0), 25.0, PS_GROUND)
    hi, flew = cy0, False
    for _ in range(40):
        yield 2
        if car_hits(h)[2] > k2[2] and not any(m[0] == "C3_throw" for m in marks):
            mark("C3_throw")
        c = car_obj(h)
        if c is not None and c["wreck"] == 1:
            flew = True
            hi = max(hi, c["pos"][1])
    for _ in range(60):
        c = car_obj(h)
        if c is None or c["wreck"] != 1:
            break
        yield 2
    c, k3, s = car_obj(h), car_hits(h), pst(h)
    h.screenshot(os.path.join(out, "C3_thrown.png"))
    res.check("C3: fast: the car is thrown (up, along), then lies as a wreck", c is not None and k3[2] > k2[2] and flew and hi > cy0 + 100
              and c["wreck"] == 2 and c["pos"][2] > cz0 + 300,
              "throws %d -> %d flew %s highest +%.0f wreck %s car z %.0f -> %s" % (k2[2], k3[2], flew, hi - cy0, c and c["wreck"], cz0, c and round(c["pos"][2])))
    res.check("C3: ... a crash heard, the jet rolls on", h.s32(b + 0x48) > crashes0 and s["mstate"] == MS_FLY,
              "crashes %d -> %d mstate %d" % (crashes0, h.s32(b + 0x48), s["mstate"]))
    yield from halt(h)
    # C4: in the air at a car's height (test bit 3: no explosion -- flown by Mario it is a crash: the jet blows up)
    cz0 = c["pos"][2] if c else CAR[2]
    h.w32(b + 0x68, 1 | 8)
    jet_at(h, (c["pos"][0] if c else CAR[0], 20.0, cz0 - 232.0 - 570.0 - 300.0), (0.0, 0.0, 1.0), 40.0, PS_AIR)
    for _ in range(25):
        yield 2
    k4 = car_hits(h)
    res.check("C4: in the air at a car's height: a hit (thrown; flown by Mario a crash)", k4[2] > k3[2], "throws %d -> %d" % (k3[2], k4[2]))
    h.w32(b + 0x68, 1)
    for _ in range(60):
        c = car_obj(h)
        if c is None or c["wreck"] != 1:
            break
        yield 2
    yield from halt(h)


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    yield from T.tap(h, H.L, 3, 30)
    for _ in range(60):
        if pst(h)["mstate"] == MS_FLY:
            break
        yield 2
    s = pst(h)
    res.check("L calls a jet (Mario in it)", s["mstate"] == MS_FLY, "mstate %d" % s["mstate"])
    ctl(h)
    jet_at(h, (0.0, 0.0, RUN_Z), (0.0, 0.0, 1.0), 0.0, PS_GROUND)
    yield 90                                   # (the people fill in round the jump)
    used = []

    # 1. fast, dead ahead
    p = pick(h, used)
    park_others(h, [p["k"]])
    place_person(h, p, 0.0, RUN_Z + 900.0)
    yield 2
    l0, s0 = yield from ground_run(h, "1_fast", p["k"], 0.0, 35.0, stop=lambda q: q["mode"] == P_DEAD)
    hop = 0.0
    for _ in range(8):
        hop = max(hop, person(h, p["k"])["hop"])
        yield 2
    q = person(h, p["k"])
    l1, s1 = life(h), snd(h)
    h.screenshot(os.path.join(out, "1_fast.png"))
    res.check("1: rolling fast: struck dead by the jet", q["mode"] == P_DEAD and l1["planeKills"] == l0["planeKills"] + 1,
              "mode %d planeKills %d -> %d" % (q["mode"], l0["planeKills"], l1["planeKills"]))
    res.check("1: thrown along its way (far)", q["z"] > RUN_Z + 900.0 + 250.0, "z %.0f (stood at %.0f)" % (q["z"], RUN_Z + 900))
    res.check("1: flung up into the air", hop > 40.0, "highest %.0f" % hop)
    res.check("1: the body hit is heard (+ their cry)", s1["impacts"] > s0["impacts"] and s1["cries"] > s0["cries"],
              "impacts %d -> %d cries %d -> %d ch %d" % (s0["impacts"], s1["impacts"], s0["cries"], s1["cries"], s1["ch"]))
    yield from halt(h)

    # 2. under the right wing (-x is the jet's right when its nose is +z: left = up x fwd = +x)
    p = pick(h, used)
    park_others(h, [p["k"]])
    place_person(h, p, -260.0, RUN_Z + 640.0)
    yield 2
    l0, s0 = yield from ground_run(h, "2_wing", p["k"], 0.0, 60.0, stop=lambda q: q["mode"] == P_DEAD)
    yield 12
    q = person(h, p["k"])
    h.screenshot(os.path.join(out, "2_wing.png"))
    res.check("2: the wing strikes too: dead", q["mode"] == P_DEAD and life(h)["planeKills"] == l0["planeKills"] + 1,
              "mode %d x %.0f planeKills %d -> %d" % (q["mode"], q["x"], l0["planeKills"], life(h)["planeKills"]))
    res.check("2: thrown off to the wing's side", q["x"] < -260.0 - 60.0, "x %.0f" % q["x"])
    yield from halt(h)

    # 3. a slow roll: knocked down, alive
    p = pick(h, used)
    park_others(h, [p["k"]])
    place_person(h, p, 0.0, RUN_Z + 640.0)
    yield 2
    l0, s0 = yield from ground_run(h, "3_slow", p["k"], 0.0, 8.0, hold=True, frames=40,
                                   stop=lambda q: q["mode"] in (P_DEAD, P_DOWN))
    q = person(h, p["k"])
    yield from halt(h)
    h.screenshot(os.path.join(out, "3_slow.png"))
    res.check("3: a slow roll knocks down, no kill", q["mode"] == P_DOWN and life(h)["planeKills"] == l0["planeKills"]
              and life(h)["kills"] == l0["kills"], "mode %d hp %d kills %d -> %d" % (q["mode"], q["hp"], l0["kills"], life(h)["kills"]))
    res.check("3: ... and is heard", snd(h)["impacts"] > s0["impacts"], "impacts %d -> %d" % (s0["impacts"], snd(h)["impacts"]))

    # 4. a crawl: pushed aside, standing
    p = pick(h, used)
    park_others(h, [p["k"]])
    place_person(h, p, 40.0, RUN_Z + 620.0)
    yield 2
    l0, s0 = yield from ground_run(h, "4_crawl", p["k"], 0.0, 2.5, hold=True, frames=50)
    q = person(h, p["k"])
    yield from halt(h)
    res.check("4: a crawl only pushes them aside", q["mode"] not in (P_DEAD, P_DOWN, P_HURT) and life(h)["planeHits"] == l0["planeHits"]
              and abs(q["x"] - 40.0) > 30.0, "mode %d x %.0f planeHits %d -> %d" % (q["mode"], q["x"], l0["planeHits"], life(h)["planeHits"]))

    # 5. a child dead ahead: never hit
    p = pick(h, used, kid=1) or pick(h, used)
    madeKid = p["kid"] == 0
    park_others(h, [p["k"]])
    place_person(h, p, 0.0, RUN_Z + 900.0, kid=1)
    yield 2
    l0, s0 = yield from ground_run(h, "5_kid", p["k"], 0.0, 35.0, frames=45)
    q = person(h, p["k"])
    h.screenshot(os.path.join(out, "5_kid.png"))
    res.check("5: a child is never hit by the jet", q["mode"] not in (P_DEAD, P_DOWN, P_HURT) and life(h)["planeHits"] == l0["planeHits"],
              "mode %d planeHits %d -> %d" % (q["mode"], l0["planeHits"], life(h)["planeHits"]))
    if madeKid:
        h.w8(q["a"], P_OFF)
    yield from halt(h)

    # 6. fast past someone 800 to the side: they run
    p = pick(h, used)
    park_others(h, [p["k"]])
    place_person(h, p, 800.0, RUN_Z + 500.0)
    yield 2
    l0, s0 = yield from ground_run(h, "6_flee", p["k"], 0.0, 50.0, frames=12)
    q = person(h, p["k"])
    res.check("6: a low, fast jet: they run (not struck)", q["mode"] == P_FLEE and life(h)["planeFlees"] > l0["planeFlees"]
              and life(h)["planeHits"] == l0["planeHits"],
              "mode %d flees %d -> %d hits %d -> %d" % (q["mode"], l0["planeFlees"], life(h)["planeFlees"], l0["planeHits"], life(h)["planeHits"]))
    yield from halt(h)

    # C. the cars (the test map's red car at (600, 0, 1200), nose +z): a crawl stops at it, a slow roll shoves it,
    # a fast one throws it (a crash heard), in the air at its height (test bit 3: no explosion) it is thrown too
    yield from car_runs(h)
    # 7. the crash's blast: a 40-degree dive from 420 up onto (0, C)
    a = math.radians(40)
    start = (0.0, 420.0, RUN_Z + 1500.0)
    C = start[2] + 420.0 / math.tan(a)
    near1, near2, downp, kidp, far = pick(h, used), pick(h, used), pick(h, used), pick(h, used), pick(h, used)
    park_others(h, [pp["k"] for pp in (near1, near2, downp, kidp, far)])
    plan = [(near1, 470.0, C + 260.0, None), (near2, -430.0, C + 420.0, None), (downp, 1300.0, C + 100.0, None),
            (kidp, -480.0, C - 200.0, 1), (far, 2600.0, C + 900.0, None)]
    for (pp, x, z, kid) in plan:
        place_person(h, pp, x, z, kid=kid)
    if QUIET7:
        park_others(h, [])
        yield 2
        for pp, _, _, _ in plan:
            if person(h, pp["k"])["mode"] != P_DEAD:
                h.w8(person(h, pp["k"])["a"], P_OFF)
    yield 2
    before = {pp["k"]: (x, z) for (pp, x, z, _) in plan}
    l0, s0 = life(h), snd(h)
    ctl(h)
    jet_at(h, start, (0.0, -math.sin(a), math.cos(a)), 120.0, PS_AIR)
    mark("7_dive")
    went = False
    for _ in range(40):
        yield 2
        if pst(h)["mstate"] == MS_BOOM:
            went = True
            break
    b = boom(h)
    res.check("7: the dive blows the jet up", went, "mstate %d" % pst(h)["mstate"])
    mark("7_boom")
    seen = set()
    for f in range(45):
        yield 2
        s = snd(h)
        if s["impacts"] > s0["impacts"] + len(seen):
            seen.add(s["impacts"])
            mark("7_kill%d" % len(seen))
        if f == 6:
            h.screenshot(os.path.join(out, "7_blast.png"))
        if f == 20:
            snap = {pp["k"]: person(h, pp["k"]) for (pp, _, _, _) in plan}   # (the bodies have come to rest; the
            # knocked down are still down: up and running after ~2.4 s)
    l1, s1 = life(h), snd(h)
    bx, bz = b["at"][0], b["at"][2]

    def dist(x, z):
        return math.hypot(x - bx, z - bz)
    for (pp, x, z, kid), name in zip([] if QUIET7 else plan, ["near 1", "near 2", "further out", "a child near it", "far out"]):
        q = snap[pp["k"]]
        d0, d1 = dist(x, z), dist(q["x"], q["z"])
        info = "mode %d d %.0f -> %.0f" % (q["mode"], d0, d1)
        if name.startswith("near"):
            res.check("7: %s: killed by the blast, thrown outwards" % name, q["mode"] == P_DEAD and d1 > d0 + 150.0, info)
        elif name == "further out":
            res.check("7: %s: knocked down (alive), outwards" % name, q["mode"] == P_DOWN and d1 > d0 + 60.0, info)
        elif name.startswith("a child"):
            res.check("7: %s: alive, running" % name, q["mode"] in (P_FLEE, P_WALK, P_STAND, P_DODGE), info)
        else:
            res.check("7: %s: runs" % name, q["mode"] == P_FLEE, info)
    if QUIET7:
        res.check("7: (control) nobody near the crash: no blast kills", l1["blastKills"] == l0["blastKills"],
                  "blastKills %d -> %d" % (l0["blastKills"], l1["blastKills"]))
    else:
        res.check("7: blast kills counted", l1["blastKills"] >= l0["blastKills"] + 2,
                  "blastKills %d -> %d downs %d -> %d" % (l0["blastKills"], l1["blastKills"], l0["blastDowns"], l1["blastDowns"]))
        res.check("7: the kills are heard under the boom (2 body hits, their cries)",
                  s1["impacts"] >= s0["impacts"] + 2 and s1["ch"] == 11 and s1["cries"] >= s0["cries"] + 2,
                  "impacts %d -> %d ch %d cries %d -> %d" % (s0["impacts"], s1["impacts"], s1["ch"], s0["cries"], s1["cries"]))
    s2 = snd(h)
    print("layer one-shots: %d with their note 3 frames on, %d started again (why %d)" % (s2["notes"], s2["retries"], s2["why"]))
    mark("end")
    for _ in range(30):
        yield 2


E.run(life_rom, script, save_dir=os.path.join(out, "save"), watchdog=60)

if RECORD and os.path.exists(RAW):
    import struct
    import wave
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    raw = open(RAW, "rb").read()
    raw = raw[:len(raw) - len(raw) % 4]
    with wave.open(os.path.join(out, "planekill.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(raw)
    n = len(raw) // 2
    smp = struct.unpack("<%dh" % n, raw)

    def seg(a, b):
        a, b = max(0, a), min(len(smp) // 2, b)
        x = [max(abs(smp[2 * i]), abs(smp[2 * i + 1])) / 32768.0 for i in range(a, b)]
        if not x:
            return 0.0, 0.0
        return max(x), math.sqrt(sum(v * v for v in x) / len(x))
    rep = []
    for (name, off) in marks:
        if name in ("end", "7_dive"):
            continue
        i = off // 4
        hp, hr = seg(i - int(0.05 * rate), i + int(0.35 * rate))
        bp, br = seg(i - int(0.6 * rate), i - int(0.1 * rate))
        if name == "7_boom":
            tp, tr = seg(i + int(0.3 * rate), i + int(1.8 * rate))
            rep.append(dict(hit="7_after_boom_0.3_1.8s", peak=round(tp, 3), rms=round(tr, 4)))
            print("audio the 1.5 s after the boom (the kills, their cries): peak %.3f rms %.4f" % (tp, tr))
        rep.append(dict(hit=name, at_s=round(i / rate, 2), peak=round(hp, 3), rms=round(hr, 4), before_peak=round(bp, 3),
                        before_rms=round(br, 4), rms_ratio=round(hr / br, 2) if br > 0 else None,
                        db=round(20 * math.log10(hr / br), 1) if br > 0 and hr > 0 else None))
        print("audio %-9s at %6.2f s: peak %.3f rms %.4f | before: peak %.3f rms %.4f | %+.1f dB" % (
            name, i / rate, hp, hr, bp, br, 20 * math.log10(hr / br) if br > 0 and hr > 0 else 0.0))
    json.dump(dict(rate=rate, marks=marks, hits=rep), open(os.path.join(out, "planekill_audio.json"), "w"), indent=1)
    os.remove(RAW)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
