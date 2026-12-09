#!/usr/bin/env python3
"""The weapons against the real townspeople (e64_life.c) in a generated town: the katana's cut kills the person in
front of Mario at once, two shotgun blasts from 400 units kill another, a person behind Mario is not hit by a blast;
the bodies lie bleeding (gE64Life.bodies, blood). Mario is put in front of the person nearest him (gE64Life.near*).
Shots: OUT/<n>_<what>.png from a test camera beside him.
usage: weapons_people.py ROM OUT     (M64_ELF: the base's ELF; M64_RES / --gfx gliden64 as test_weapons.py)"""
import math
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
res = E.Result("weapons_people")
done = [False]
n_shot = [0]


def life(h):
    b = h.syms["gE64Life"]
    return dict(people=h.s32(b + 4), near=(h.f32(b + 0x34), h.f32(b + 0x38), h.f32(b + 0x3C)), nearMode=h.s32(b + 0x40),
                nearYaw=h.s32(b + 0x74), hits=h.s32(b + 0x88), kills=h.s32(b + 0x8C), bodies=h.s32(b + 0x90),
                fleeing=h.s32(b + 0x94), blood=h.s32(b + 0x98))


def ws(h, off):
    return h.s32(h.syms["gE64Weapons"] + off)


def shot(h, what):
    n_shot[0] += 1
    h.screenshot(os.path.join(out, "%02d_%s.png" % (n_shot[0], what)))


def cam(h, eye, focus):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1)
    for i in range(3):
        h.wf32(d + 4 + 4 * i, float(eye[i]))
        h.wf32(d + 0x10 + 4 * i, float(focus[i]))
    h.wf32(d + 0x1C, 45.0)
    h.w32(d + 0x20, 0)


def face(h, x, y, z, tx, tz):
    """Mario at (x, y, z) facing (tx, tz)"""
    E.set_pos(h, x, y + 30, z)
    yaw = int(math.atan2(tx - x, tz - z) * 0x8000 / math.pi) & 0xFFFF
    h.w16(h.syms["gMarioStates"] + T.Mario.FACE_YAW, yaw)
    h.w16(h.syms["gMarioStates"] + 0x24, yaw)


def select(h, w):
    for _ in range(4):
        if ws(h, 0) == w:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 24


def approach(h, dist):
    """Mario `dist` in front of the person nearest him, facing them; -> their position"""
    L = life(h)
    px, py, pz = L["near"]
    a = L["nearYaw"] * math.pi / 0x8000
    mx, mz = px + math.sin(a) * dist, pz + math.cos(a) * dist
    face(h, mx, py, mz, px, pz)
    yield 2
    face(h, mx, py, mz, px, pz)
    return px, py, pz, mx, mz


def find_other(h, body, x, y, z):
    """Mario put down around (x, z) until the person nearest him is a living adult standing or walking well away from
    the body (a sitting one is lower than the blast's height; children are never hit)"""
    for r in (900, 1400, 1900, 2400, 2900):
        for k in range(8):
            a = k * math.pi / 4
            E.set_pos(h, x + math.sin(a) * r, y + 60, z + math.cos(a) * r)
            yield 40
            L = life(h)
            nx, ny, nz = L["near"]
            if L["nearMode"] in (1, 2, 4) and math.hypot(nx - body[0], nz - body[1]) > 400 and abs(ny - E.pos(h)[1]) < 80:
                return True
    return False


def side_view(h, px, py, pz, mx, mz):
    dx, dz = px - mx, pz - mz
    l = math.hypot(dx, dz) or 1.0
    cx, cz = (px + mx) / 2, (pz + mz) / 2
    cam(h, (cx - dz / l * 420, py + 220, cz + dx / l * 420), (cx, py + 60, cz))


def script(h):
    yield from E.boot_to_map(h, None, res)
    for _ in range(300):
        yield 2
        if life(h)["people"] > 4 and life(h)["nearMode"] != 0:
            break
    L0 = life(h)
    res.check("the town has people", L0["people"] > 4, str(L0))

    # the katana: one cut kills the person in front
    yield from select(h, 1)
    px, py, pz, mx, mz = yield from approach(h, 150)
    side_view(h, px, py, pz, mx, mz)
    yield 4
    L1 = life(h)
    yield from T.tap(h, H.B, 2, 0)
    for f in range(16):
        yield 1
        if f == 7:
            shot(h, "katana_cut")
    yield 40
    L2 = life(h)
    res.check("katana: the cut kills the person in front", L2["kills"] > L1["kills"] and L2["hits"] > L1["hits"],
              "hits %d -> %d kills %d -> %d" % (L1["hits"], L2["hits"], L1["kills"], L2["kills"]))
    yield 60
    shot(h, "katana_body")
    res.check("katana: the body lies on the ground", life(h)["bodies"] >= 1, str(life(h)))
    body = (px, pz)

    # the shotgun: two blasts from 400 kill another (a pellet takes two thirds)
    yield from select(h, 2)
    yield from find_other(h, body, mx, py, mz)
    px, py, pz, mx, mz = yield from approach(h, 400)
    side_view(h, px, py, pz, mx, mz)
    yield 4
    L1 = life(h)
    for i in range(2):
        px2, py2, pz2 = life(h)["near"]
        face(h, mx, py, mz, px2, pz2)
        yield 2
        yield from T.tap(h, H.B, 2, 3)
        if i == 0:
            shot(h, "shotgun_blast")
        yield 30
    L2 = life(h)
    res.check("shotgun: blasts from 400 kill a person", L2["kills"] > L1["kills"], "hits %d -> %d kills %d -> %d shots %d" % (
        L1["hits"], L2["hits"], L1["kills"], L2["kills"], ws(h, 0x18)))
    yield 60
    shot(h, "shotgun_body")

    # a person behind Mario: a blast the other way does not hit them
    yield from find_other(h, body, mx, py, mz)
    px, py, pz, mx, mz = yield from approach(h, 300)
    face(h, mx, py, mz, 2 * mx - px, 2 * mz - pz)          # his back to them
    yield 4
    L1 = life(h)
    yield from T.tap(h, H.B, 2, 20)
    L2 = life(h)
    res.check("shotgun: nobody behind him is hit", L2["hits"] == L1["hits"], "hits %d -> %d" % (L1["hits"], L2["hits"]))
    h.w32(h.syms["gE64DebugCam"], 0)
    done[0] = True


import shutil  # noqa: E402
shutil.rmtree(os.path.join(out, "save"), ignore_errors=True)
E.run(rom, script, save_dir=os.path.join(out, "save"))
res.check("the script ran to its end", done[0])
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
