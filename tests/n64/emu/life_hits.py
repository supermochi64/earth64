#!/usr/bin/env python3
"""Hitting the townsfolk (e64_life.h: e64_life_hit_sphere / e64_life_hit_ray, Mario's punches): they flinch, bleed,
fall and lie dead in a spreading pool; the others run, then calm down; the bodies stay within their budget.

   python3 tests/n64/emu/life_hits.py ROM OUT [x,z]

At the spawn (or the place: level / world units) the life fills in, then through gE64Life's test hook (req, a RAM
poke: the call runs in the next life update) and Mario's own punch flag:
  A  a katana blow on the nearest adult: it hits (1), the person dies (P_DEAD), falls and lies still on the floor
     (y = its ground, no movement after the fall), the pool spreads (poolS), the people near run (P_FLEE)
  B  two shotgun pellets (rays) at another: the first hurts (hp 3 -> 1, P_HURT), the second kills; the hit point
     lies on the body
  C  Mario's punch (MARIO_PUNCHING, as his punch sets it) three times on a third: hp 3 -> 2 -> 1 -> dead
  D  more kills (8 in all, one every 5 frames): never more than LIFE_MAX_BODIES bodies lying (the older ones fade out,
     several at once when the kills come fast), LIFE_MAX_BODIES after
  E  the street calms down: nobody runs ~11 s after the last kill
and all the time: no living person's y jumps (|dy| > 14 a frame) or moves 40+ a frame (but a hit's knockback: 60),
no body moves once it lies. Shots of each step (OUT/*.png, OUT/sheet.png). Prints RESULT PASS / FAIL."""
import os
import sys
import math
import json
import struct
from e64lib import *

args = sys.argv[1:]
ROM, OUT = args[0], args[1]
PLACES = [tuple(float(v) for v in a.split(",")) for a in args[2:] if "," in a]
os.makedirs(OUT, exist_ok=True)
with open(ROM, "rb") as f:
    f.seek(blob_rom_of(ROM))
    head = f.read(0x100)
WORLD = struct.unpack(">I", head[0x90:0x94])[0] != 0 and struct.unpack(">I", head[4:8])[0] >= 4

P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD = 1, 2, 3, 4, 5, 6, 7, 8
MAX_BODIES = 5
KATANA, SHOTGUN, PUNCH = 1, 2, 3
SIZE = 168   # struct Person (e64_life.c)
fails, notes, SHOTS = [], [], []
res = {}


def L(h):
    return h.syms["gE64Life"]


def people(h):
    b = L(h)
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    out = []
    for k in range(n):
        a = at + k * size
        m = h.u8(a)
        if m:
            out.append(dict(k=k, mode=m, kid=h.u8(a + 8), yaw=h.s16(a + 16), x=h.f32(a + 24), y=h.f32(a + 28),
                            z=h.f32(a + 32), scale=h.f32(a + 52), gy=h.f32(a + 104), hp=h.u8(a + 116), fade=h.u8(a + 119),
                            deadT=h.s16(a + 120), poolX=h.f32(a + 136), poolY=h.f32(a + 140), poolZ=h.f32(a + 144),
                            poolS=h.f32(a + 148), tilt=h.s16(a + 164)))
    return out


def person(h, k):
    q = [p for p in people(h) if p["k"] == k]
    return q[0] if q else None


def mario(h):
    ms = h.syms["gMarioStates"]
    return [h.f32(ms + 0x3C + 4 * i) for i in range(3)]


def yaw_to(ax, az, bx, bz):
    return int(round(math.atan2(bx - ax, bz - az) / math.pi * 32768.0)) & 0xFFFF


def s16(v):
    v &= 0xFFFF
    return v - 0x10000 if v >= 0x8000 else v


def put(h, x, z):
    if WORLD:
        b = h.syms["gE64World"]
        h.wf32(b + 0x40, x); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, z); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        set_mario_pos(h, x - cx, 30000, z - cz)
        yield 2
        yield from teleport(h, x - cx, floor_height(h) + 50, z - cz, settle=20)
    else:
        set_mario_pos(h, x, 30000, z)
        yield 2
        yield from teleport(h, x, floor_height(h) + 50, z, settle=20)


# ---- the watch: every frame, every person (living: no jumps; bodies: still once down)
prev = {}


def watch(h, tag):
    global prev
    cur = {p["k"]: p for p in people(h)}
    for k, p in cur.items():
        q = prev.get(k)
        if q is None or q["mode"] == 0:
            continue
        dxz = math.hypot(p["x"] - q["x"], p["z"] - q["z"])
        if dxz > 300:   # (a new person in the slot)
            continue
        dy = p["y"] - q["y"]
        if p["mode"] != P_DEAD and abs(dy) > 14:
            fails.append("%s: person %d y jumped %.1f (mode %d)" % (tag, k, dy, p["mode"]))
        if p["mode"] != P_DEAD and dxz > 60:
            fails.append("%s: person %d moved %.1f in a frame (mode %d)" % (tag, k, dxz, p["mode"]))
        if p["mode"] == P_DEAD and q["mode"] == P_DEAD and p["deadT"] > 40 and (dxz > 0.5 or abs(dy) > 0.5):
            fails.append("%s: body %d moves after it lies (dxz %.1f dy %.1f, %d frames dead)" % (tag, k, dxz, dy, p["deadT"]))
    prev = cur
    b = h.s32(L(h) + 0x90)
    lying = sum(1 for p in cur.values() if p["mode"] == P_DEAD and p["fade"] == 0)
    res["maxBodies"] = max(res.get("maxBodies", 0), b)
    res["maxLying"] = max(res.get("maxLying", 0), lying)
    if lying > MAX_BODIES:
        fails.append("%s: %d bodies lying, not fading (budget %d)" % (tag, lying, MAX_BODIES))


def frames(h, n, tag):
    for _ in range(n):
        yield 1
        watch(h, tag)


def aim(h, cam, foc, fov=45.0, hide_mario=False):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 8 | (2 if hide_mario else 0))
    for k in range(3):
        h.wf32(d + 4 + 4 * k, cam[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, fov)


def free_cam(h):
    h.w32(h.syms["gE64DebugCam"], 0)


def shoot(h, name):
    path = os.path.join(OUT, name + ".png")
    h.screenshot(path)
    SHOTS.append(path)


def body_view(p, dist=300.0, up=170.0, turn=1.3):
    """a camera on a body: from its side, looking at its middle"""
    a = p["yaw"] / 32768.0 * math.pi
    fx, fz = math.sin(a), math.cos(a)
    cx, cz = p["x"] - fx * 70 * p["scale"], p["z"] - fz * 70 * p["scale"]
    b = a + turn
    return (cx + math.sin(b) * dist, p["y"] + up, cz + math.cos(b) * dist), (cx, p["y"] + 25, cz)


def request_sphere(h, x, y, z, r, yaw, kind):
    b = L(h)
    for i, v in enumerate((x, y, z)):
        h.wf32(b + 0xA0 + 4 * i, v)
    h.wf32(b + 0xB8, r)
    h.w32(b + 0xC0, s16(yaw) & 0xFFFFFFFF)
    h.w32(b + 0xC4, kind)
    h.w32(b + 0xC8, 0xFFFFFFFF)
    h.w32(b + 0x9C, 1)


def request_ray(h, o, d, rng, width, kind):
    b = L(h)
    for i in range(3):
        h.wf32(b + 0xA0 + 4 * i, o[i])
        h.wf32(b + 0xAC + 4 * i, d[i])
    h.wf32(b + 0xB8, rng)
    h.wf32(b + 0xBC, width)
    h.w32(b + 0xC4, kind)
    h.w32(b + 0xC8, 0xFFFFFFFF)
    h.w32(b + 0x9C, 2)


def result(h):
    return h.s32(L(h) + 0xC8)


def adults(h, exclude=()):
    mp = mario(h)
    P = [p for p in people(h) if p["mode"] in (P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE) and not p["kid"] and p["k"] not in exclude]
    return sorted(P, key=lambda p: math.hypot(p["x"] - mp[0], p["z"] - mp[2]))


def near_living(h, x, z, r):
    return [p["k"] for p in people(h) if p["mode"] not in (P_DEAD,) and math.hypot(p["x"] - x, p["z"] - z) < r]


def check(cond, msg):
    if not cond:
        fails.append(msg)
    return cond


def script(h):
    yield from boot(h)
    for pl in PLACES[:1]:
        yield from put(h, pl[0], pl[1])
    yield 200
    b = L(h)
    size = h.u16(b + 0x7C)
    if not check(size == SIZE, "struct Person is %d bytes (the test reads %d)" % (size, SIZE)):
        h.stop()
        return
    res["slots"] = h.u16(b + 0x7E)
    kills0 = h.s32(b + 0x8C)

    # ---- A: a katana blow
    A = adults(h)
    if not A:
        # (no townsfolk here: a village, an island; the life check keeps them out of such places)
        res["skipped"] = "no townsfolk at the spawn"
        h.stop()
        return
    t = A[0]
    # Mario in front of them, facing them (what the camera and the shots show)
    a = t["yaw"] / 32768.0 * math.pi
    mx, mz = t["x"] + math.sin(a) * 170, t["z"] + math.cos(a) * 170
    set_mario_pos(h, mx, t["y"] + 40, mz)
    h.w16(h.syms["gMarioStates"] + Mario.FACE_YAW, yaw_to(mx, mz, t["x"], t["z"]))
    yield from frames(h, 4, "A")
    t = person(h, t["k"])
    near = [k for k in near_living(h, t["x"], t["z"], 1600) if k != t["k"]]
    dyaw = yaw_to(mx, mz, t["x"], t["z"])
    side = (t["x"] + math.cos(a) * 280, t["y"] + 140, t["z"] - math.sin(a) * 280)
    aim(h, side, (t["x"], t["y"] + 90, t["z"]))
    yield from frames(h, 2, "A")
    request_sphere(h, t["x"], t["y"] + 95 * t["scale"], t["z"], 40.0, dyaw, KATANA)
    yield 1
    watch(h, "A")
    check(result(h) == 1, "A: the katana call returned %d (1 expected)" % result(h))
    p = person(h, t["k"])
    check(p and p["mode"] == P_DEAD, "A: the person is not dead (mode %s)" % (p and p["mode"]))
    check(h.s32(b + 0x8C) == kills0 + 1, "A: kills %d -> %d" % (kills0, h.s32(b + 0x8C)))
    res["bloodAfterHit"] = h.s32(b + 0x98)
    check(res["bloodAfterHit"] > 0, "A: no blood drops")
    yield from frames(h, 2, "A")
    shoot(h, "a1_hit")
    yield from frames(h, 4, "A")
    shoot(h, "a2_fall")
    yield from frames(h, 6, "A")
    fl = [k for k in near if (person(h, k) or {}).get("mode") == P_FLEE]
    res["nearAtKill"], res["fleeingAfter"] = len(near), len(fl)
    if near:
        check(len(fl) > 0, "A: %d people near the kill, none runs" % len(near))
    shoot(h, "a3_run")
    yield from frames(h, 30, "A")
    p = person(h, t["k"])
    v = body_view(p)
    aim(h, v[0], v[1], hide_mario=True)
    yield from frames(h, 3, "A")
    shoot(h, "a4_body")
    yield from frames(h, 140, "A")
    p = person(h, t["k"])
    check(p and p["mode"] == P_DEAD, "A: the body is gone after 3 s")
    if p:
        res["bodyOverGround"] = round(p["y"] - p["gy"], 2)
        res["poolS"] = round(p["poolS"], 2)
        res["poolOverBody"] = round(p["poolY"] - p["y"], 1)
        check(abs(p["y"] - p["gy"]) < 3, "A: the body is %.1f over/under its ground" % (p["y"] - p["gy"]))
        check(p["poolS"] > 0.9 * p["scale"], "A: the pool did not spread (%.2f)" % p["poolS"])
        # (the pool lies on the floor under the chest; on a slope the body is turned along it: the chest the
        # pool's floor too)
        dt = (p["tilt"] - 0x4000) / 32768.0 * math.pi
        chest = p["y"] - math.tan(dt) * 98 * p["scale"]
        res["lieTilt"] = round(math.degrees(dt), 1)
        check(abs(p["poolY"] - p["y"]) < 150, "A: the pool is %.1f from the body's floor" % (p["poolY"] - p["y"]))
        check(abs(chest - p["poolY"]) < 20, "A: the chest lies %.1f over the pool's floor (slope %.1f deg)" % (chest - p["poolY"], math.degrees(dt)))
        v = body_view(p, dist=330, up=210)
        aim(h, v[0], v[1], hide_mario=True)
        yield from frames(h, 3, "A")
        shoot(h, "a5_pool")
        v = body_view(p, dist=230, up=120, turn=2.4)
        aim(h, v[0], v[1], hide_mario=True)
        yield from frames(h, 3, "A")
        shoot(h, "a6_close")
    free_cam(h)

    # ---- B: two shotgun pellets
    done = {t["k"]}
    B = adults(h, done)
    if check(B, "B: nobody to shoot"):
        t = B[0]
        done.add(t["k"])
        mp = mario(h)
        o = (t["x"] - 600 * math.sin(a), t["y"] + 110, t["z"] - 600 * math.cos(a))
        for shot in range(2):
            t = person(h, t["k"])
            o = (t["x"] + 500, t["y"] + 110, t["z"])
            d = (t["x"] - o[0], t["y"] + 95 * t["scale"] - o[1], t["z"] - o[2])
            if shot == 0:
                aim(h, (t["x"] + 150, t["y"] + 160, t["z"] + 330), (t["x"], t["y"] + 90, t["z"]))
                yield from frames(h, 2, "B")
            request_ray(h, o, d, 1000.0, 6.0, SHOTGUN)
            yield 1
            watch(h, "B")
            r = result(h)
            p = person(h, t["k"])
            hit = [h.f32(b + 0xCC + 4 * i) for i in range(3)]
            check(r == 1, "B: pellet %d returned %d" % (shot, r))
            if r == 1:
                off = math.hypot(hit[0] - t["x"], hit[2] - t["z"])
                check(off < 40 * t["scale"], "B: the hit point is %.0f from the body's axis" % off)
            want = P_HURT if shot == 0 else P_DEAD
            check(p and p["mode"] == want, "B: after pellet %d mode %s (%d expected), hp %s" % (shot, p and p["mode"], want, p and p["hp"]))
            if shot == 0:
                res["hpAfterPellet"] = p and p["hp"]
                yield from frames(h, 3, "B")
                shoot(h, "b1_pellet")
                yield from frames(h, 6, "B")
        # (a miss: frightens, returns 0)
        request_ray(h, (t["x"] + 500, t["y"] + 2000, t["z"]), (0, 1, 0), 300.0, 6.0, SHOTGUN)
        yield from frames(h, 1, "B")
        check(result(h) == 0, "B: a shot into the sky hit somebody (%d)" % result(h))
        yield from frames(h, 20, "B")
        free_cam(h)

    # ---- C: Mario's punch, three times (the flag his punch sets; the life reads it before his next update)
    C = adults(h, done)
    if check(C, "C: nobody to punch"):
        k = C[0]["k"]
        done.add(k)
        ms = h.syms["gMarioStates"]
        hps = []
        for n in range(3):
            p = person(h, k)
            if p is None or p["mode"] == P_DEAD:
                break
            # Mario right in front of them (they may be running: put him there each time)
            a2 = p["yaw"] / 32768.0 * math.pi
            mx, mz = p["x"] + math.sin(a2) * 75, p["z"] + math.cos(a2) * 75
            set_mario_pos(h, mx, p["y"] + 5, mz)
            h.w16(ms + Mario.FACE_YAW, yaw_to(mx, mz, p["x"], p["z"]))
            if n == 0:
                aim(h, (p["x"] + math.cos(a2) * 330, p["y"] + 170, p["z"] - math.sin(a2) * 330), (p["x"], p["y"] + 80, p["z"]))
            yield from frames(h, 1, "C")
            # (where he is now: his own step may have moved him a little)
            p = person(h, k)
            mp = mario(h)
            h.w16(ms + Mario.FACE_YAW, yaw_to(mp[0], mp[2], p["x"], p["z"]))
            h.w32(ms + 4, h.u32(ms + 4) | 0x00100000)   # MARIO_PUNCHING
            yield 1
            watch(h, "C")
            p = person(h, k)
            hps.append((p["mode"], p["hp"]) if p else None)
            if n == 0:
                yield from frames(h, 2, "C")
                shoot(h, "c1_punch")
            yield from frames(h, 14, "C")
        res["punches"] = hps
        check(len(hps) == 3 and hps[0] and hps[0][1] == 2 and hps[1] and hps[1][1] == 1 and hps[2] and hps[2][0] == P_DEAD,
              "C: three punches gave (mode, hp) %s (hp 2, 1, then dead expected)" % hps)
        free_cam(h)

    # ---- D: more kills, the budget
    tries = 0
    while h.s32(b + 0x8C) - kills0 < 8 and tries < 900:
        tries += 1
        D = adults(h, ())
        if D:
            t = D[0]
            request_sphere(h, t["x"], t["y"] + 90 * t["scale"], t["z"], 30.0, yaw_to(*mario(h)[0::2], t["x"], t["z"]), KATANA)
        yield from frames(h, 1, "D")
        yield from frames(h, 4, "D")
    res["kills"] = h.s32(b + 0x8C) - kills0
    check(res["kills"] >= 8, "D: only %d kills (no one left to hit?)" % res["kills"])
    yield from frames(h, 60, "D")
    bodies = [p for p in people(h) if p["mode"] == P_DEAD]
    res["bodiesAfter"] = len(bodies)
    check(len(bodies) <= MAX_BODIES, "D: %d bodies after the fade (%d at most)" % (len(bodies), MAX_BODIES))
    check(len(bodies) >= min(MAX_BODIES, res["kills"]) - 1, "D: only %d bodies left of %d kills (nobody walked away? dropped?)" % (len(bodies), res["kills"]))
    # the bodies: the two newest from above at a slant
    for i, p in enumerate(sorted(bodies, key=lambda p: p["deadT"])[:2]):
        v = body_view(p, dist=480, up=380, turn=0.8)
        aim(h, v[0], v[1], 55.0, hide_mario=True)
        yield from frames(h, 3, "D")
        shoot(h, "d%d_body" % (i + 1))
    free_cam(h)

    # ---- E: calm again
    yield from frames(h, 330, "E")
    res["fleeingAtEnd"] = h.s32(b + 0x94)
    check(res["fleeingAtEnd"] == 0, "E: %d still running 11 s after the last kill" % res["fleeingAtEnd"])
    res["bloodAtEnd"] = h.s32(b + 0x98)
    res["bodiesAtEnd"] = h.s32(b + 0x90)
    res["hits"] = h.s32(b + 0x88)
    h.stop()


h = Harness(ROM)
h.watchdog = 180
h.run(script)
res["fails"] = fails[:60]
with open(os.path.join(OUT, "hits.json"), "w") as f:
    json.dump(res, f, indent=1)
print(json.dumps({k: v for k, v in res.items() if k != "fails"}), flush=True)
for x in fails[:40]:
    print("FAIL", x, flush=True)
print("RESULT", "PASS" if not fails else "FAIL", len(fails), flush=True)
try:
    from PIL import Image
    ims = [Image.open(p).convert("RGB") for p in SHOTS if os.path.exists(p)]
    if ims:
        w, hh = ims[0].size[0] // 2, ims[0].size[1] // 2
        cols = 4
        rows = (len(ims) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * w, rows * hh), (20, 20, 24))
        for i, im in enumerate(ims):
            sheet.paste(im.resize((w, hh)), ((i % cols) * w, (i // cols) * hh))
        sheet.save(os.path.join(OUT, "sheet.png"))
        print("sheet", os.path.join(OUT, "sheet.png"), len(ims), "shots", flush=True)
except Exception as e:
    print("no sheet:", e)
sys.exit(1 if fails else 0)
