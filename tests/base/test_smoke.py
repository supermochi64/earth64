#!/usr/bin/env python3
"""Translucent objects stay translucent (bug A-002): the car's tyre smoke (MODEL_SMOKE / bhvWhitePuffSmoke, drawn in
LAYER_TRANSPARENT) came out as opaque squares with a black frame because a list drawn before it in the same layer
(the parked plane's glass) returned with G_RM_AA_ZB_OPA_SURF. SM64 sets a layer's render mode only once, before its
first list, so every list must hand the layer's mode back.

1. The render state: in the frames below, tests/n64/emu/dlstate.py walks the frame's display list. No list called
   from the root list (objects, the map's chunks, life) may return with another render mode or cycle type than it
   was called with when the next list inherits it, and the smoke's triangles must be drawn blended (FORCE_BL, one
   cycle). States: the parked plane and the car's wheelspin smoke in one view; the jet flying (glass, flame).
2. The picture: wheelspin puffs moved into the sky over the parked plane (the plane's glass drawn before them, as in
   the bug) against the same view without them -- blended white smoke only brightens the sky; the bug's black frames
   darken it.
usage: test_smoke.py ROM [OUTDIR]   (the test map: red car at (600, 0, 1200), plane parked at (-3000, 0, 3500))"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T
sys.path.insert(0, os.path.join(E.ROOT, "tests", "n64", "emu"))
import dlstate  # noqa: E402
from PIL import Image  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "smoke")
os.makedirs(out, exist_ok=True)
res = E.Result("smoke")
CAR = (600, 0, 1200)
PLANE = (-3000, 0, 3500)
SMOKE_DL = ("smoke_seg4_dl_040216A0", "smoke_seg4_dl_04021718", "smoke_seg4_dl_04021730", "smoke_seg4_dl_04021748",
            "smoke_seg4_dl_04021760", "smoke_seg4_dl_04021778", "smoke_seg4_dl_04021790", "smoke_seg4_dl_040217A8")


def puffs(h):
    return [o["addr"] for o in T.objects(h, "bhvWhitePuffSmoke")]


def cam(h, eye, focus, on=1 | 2 | 4):
    d = h.syms["gE64DebugCam"]
    h.w32(d, on)                                   # on, Mario hidden, no HUD
    for i in range(3):
        h.wf32(d + 4 + 4 * i, float(eye[i]))
        h.wf32(d + 0x10 + 4 * i, float(focus[i]))
    h.wf32(d + 0x1C, 45.0)
    h.w32(d + 0x20, 0)


def check_frame(h, nm, smoke_addrs, tag, stats):
    task = h.u32("gGfxSPTask")
    w = dlstate.walk(h, h.u32(task + 0x30), lambda a: a in smoke_addrs)
    for l in w.leaks:
        stats["leaks"].add("%s: %s -> %s %08x (then %s)" % (nm(l["dl"]), l["before"][0], l["after"][0], l["after"][1], nm(l["next"])))
    for d in w.draws:
        stats["smoke"] += 1
        if not (d["blend"] and d["cycle"] == "1CYCLE"):
            stats["bad"].append("%s: %s rm %08x (render mode set by %s)" % (tag, d["cycle"], d["rm"], nm(d["src"]["ol"])))
    stats["frames"] += 1


def lum(p):
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def script(h):
    nm = dlstate.namer(h)
    smoke_addrs = {h.syms[s] for s in SMOKE_DL if s in h.syms}
    res.check("the smoke model's lists are known", len(smoke_addrs) == len(SMOKE_DL), "%d of %d" % (len(smoke_addrs), len(SMOKE_DL)))
    yield from E.boot_to_map(h, None, None)
    stats = dict(leaks=set(), smoke=0, bad=[], frames=0)
    # into the car, wheelspin from a standstill (A held): puffs at the rear tyres
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    res.check("in the car", E.action(h) == E.ACT_E64_DRIVE, "action %x" % E.action(h))
    for f in range(24):
        h.press(H.A)
        yield 1
        if f >= 6:
            check_frame(h, nm, smoke_addrs, "car (game camera)", stats)
    # the parked plane and the puffs in one view: the camera off the plane's nose (+x) and up, looking back at it and
    # into the sky; the puffs kept in the sky above it (the car's new puffs are behind the camera)
    eye = (PLANE[0] + 1500, 260, PLANE[2] + 300)
    focus = (PLANE[0], 900, PLANE[2])
    fx, fy, fz = (focus[i] - eye[i] for i in range(3))
    l = math.sqrt(fx * fx + fy * fy + fz * fz)
    fx, fy, fz = fx / l, fy / l, fz / l
    rl = math.hypot(fx, fz)
    rx, rz = -fz / rl, fx / rl                      # (right, level)
    spots = []
    for k in range(6):
        a = (k - 2.5) * 260.0
        dist = 900.0 + 120 * (k % 2)
        spots.append((eye[0] + fx * dist + rx * a, eye[1] + fy * dist + 330 + 60 * (k % 3), eye[2] + fz * dist + rz * a))
    shot_a = shot_b = None
    n_moved = 0
    # (the car held where it is, rolling slowly: A keeps the wheels spinning -- car_core.inc.c makes puffs while A is
    # held at 0 < fwdSpeed < 18)
    cb = h.syms["gE64Car"]
    hold = [h.f32(cb + 4 + 4 * i) for i in range(3)]

    def pin_car():
        for i in range(3):
            h.wf32(cb + 4 + 4 * i, hold[i])
        h.wf32(cb + 0x10, 0.0)
        h.wf32(cb + 0x18, 0.0)
        h.wf32(cb + 0x1C, 5.0)
    for f in range(30):
        h.press(H.A)
        pin_car()
        cam(h, eye, focus)
        ps = puffs(h)
        if f < 20:
            for i, o in enumerate(ps[:len(spots)]):
                for j in range(3):
                    h.wf32(o + 0xA0 + 4 * j, spots[i][j])
            n_moved = max(n_moved, min(len(ps), len(spots)))
        else:
            for o in ps:                            # (away: the same view without them)
                h.wf32(o + 0xA4, -20000.0)
        yield 1
        if f >= 4:
            check_frame(h, nm, smoke_addrs, "parked plane + puffs", stats)
        if f == 16:
            shot_a = os.path.join(out, "1_puffs.png")
            h.screenshot(shot_a)
        if f == 26:
            shot_b = os.path.join(out, "2_sky.png")
            h.screenshot(shot_b)
    h.release()
    # the jet flying: L summons it (Mario in it), the chase camera (glass, flame) -- no leaks
    h.w32(h.syms["gE64DebugCam"], 0)
    yield from T.tap(h, H.B, 3, 10)
    for _ in range(60):
        h.press(H.B)
        yield 2
    h.release()
    yield from T.tap(h, H.Z, 3, 60)
    yield from T.tap(h, H.L, 3, 40)
    pb = h.syms["gE64Plane"]
    for f in range(40):
        h.w32(pb + 0x68, 1)
        h.w16(pb + 0x6E, 0x8000)
        yield 1
        if f >= 20:
            check_frame(h, nm, smoke_addrs, "jet flying", stats)
    h.w32(pb + 0x68, 0)
    # results
    res.check("the frames were walked", stats["frames"] >= 60, "%d frames" % stats["frames"])
    res.check("no list leaves another render mode / cycle type to the next list", not stats["leaks"], "; ".join(sorted(stats["leaks"]))[:600])
    res.check("smoke drawn (puffs moved into view: %d)" % n_moved, stats["smoke"] >= 10 and n_moved >= 2, "%d smoke draws" % stats["smoke"])
    res.check("every smoke triangle blended in one cycle", not stats["bad"], "; ".join(stats["bad"][:4]))
    if shot_a and shot_b and os.path.exists(shot_a) and os.path.exists(shot_b):
        a, b = Image.open(shot_a).convert("RGB"), Image.open(shot_b).convert("RGB")
        pa, pbx = a.load(), b.load()
        changed = darker = 0
        for y in range(0, a.height, 2):
            for x in range(0, a.width, 2):
                p, q = pa[x, y], pbx[x, y]
                if max(abs(p[0] - q[0]), abs(p[1] - q[1]), abs(p[2] - q[2])) > 16:
                    changed += 1
                    if lum(p) < lum(q) - 40:
                        darker += 1
        share = darker / max(1, changed)
        res.check("the puffs show over the sky", changed >= 150, "%d changed pixels (every 2nd)" % changed)
        res.check("blended: the puffs do not darken the sky (no black frames)", share < 0.03, "%d of %d changed pixels darker (%.1f %%)" % (darker, changed, 100 * share))
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
    h.stop()


E.run(rom, script, watchdog=60)
