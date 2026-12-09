#!/usr/bin/env python3
"""Translucent effects stay translucent in a world (bugs A-002 / A-005): on land Mario's shadow, a coin and the sparkles
of a coin picked up; at sea the swim wake, the wake beside the jet parked on the water (drawn after its glass in the
same layer), the jet flying low and its shadow on the water. For each, the frame's display list is
walked (dlstate.py: the render state at the effect's first triangle) and must be

  - shadows, the wake, smoke, the jet's glass / flame: blended (FORCE_BL) -- the bug drew the wake as a white
    rectangle and the jet's shadow on water as a solid black disc;
  - coins and sparkles (LAYER_ALPHA, as in vanilla): cut out by their alpha (the layer's TEX_EDGE: coverage x alpha),
    alpha-tested or blended -- never plain opaque;
  - and no list called from the root list may hand another render mode / cycle type to the next one (the root cause:
    SM64 sets a layer's mode once, before its first list).

The state is the game's, so it holds in every plugin; the shots (OUT/*.png) are the picture in the plugin run
(M64_GFX: default Glide64mk2; M64_RES=1280x960 is the usual play resolution).
usage: blend_world.py WORLD_ROM OUT [SEA_X SEA_Z]   (a world with land at the spawn and open sea at SEA_X, SEA_Z;
       default the LSJ world's tp2 27034, 27034)  -> RESULT PASS / FAIL, OUT/blend.json"""
import json
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e64lib import *  # noqa
import e64lib as E
import dlstate
import testlib as T

ROM, OUT = sys.argv[1], sys.argv[2]
SEA = (float(sys.argv[3]), float(sys.argv[4])) if len(sys.argv) > 4 else (27034.0, 27034.0)
os.makedirs(OUT, exist_ok=True)
GROUPS = ("water_wave_seg4_dl", "dl_shadow_begin", "coin_seg3_dl", "sparkles", "smoke_seg4_dl", "e64_plane_glass",
          "e64_plane_flame")
BLENDED = ("water_wave_seg4_dl", "dl_shadow_begin", "smoke_seg4_dl", "e64_plane_glass", "e64_plane_flame")
CVG_ALPHA = 0x3000                       # (CVG_X_ALPHA | ALPHA_CVG_SEL: TEX_EDGE's cut-out by the texel's alpha)
res = dict(rom=os.path.basename(ROM), plugin=os.path.basename(os.environ.get("M64_GFX", "glide64mk2")), seen={}, bad=[],
           leaks=[], frames=0)


def walk(h, groups, nm, phase):
    task = h.u32("gGfxSPTask")
    w = dlstate.walk(h, h.u32(task + 0x30), lambda a: a in groups)
    res["frames"] += 1
    for d in w.draws:
        g = groups[d["at"]]
        key = "%s/%s" % (phase, g)
        res["seen"][key] = res["seen"].get(key, 0) + 1
        ok = d["blend"] if g in BLENDED else (d["blend"] or d["ac"] != 0 or d["rm"] & CVG_ALPHA == CVG_ALPHA)
        if not ok:
            res["bad"].append(dict(phase=phase, what=g, cycle=d["cycle"], rm="%08x" % d["rm"], ac=d["ac"], ol=nm(d["src"]["ol"])))
    for l in w.leaks:
        res["leaks"].append(dict(phase=phase, dl=nm(l["dl"]), before=str(l["before"]), after=str(l["after"]), next=nm(l["next"])))


def tp(h, x, y, z):
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, float(x)); h.wf32(b + 0x44, float(y)); h.wf32(b + 0x48, float(z))
    h.w32(b + 0x3C, 1)


def script(h):
    groups = {v: next(g for g in GROUPS if n.startswith(g)) for n, v in h.syms.items() if any(n.startswith(g) for g in GROUPS)}
    # (a geo node's list is called by its physical address: the engine's 0x80... symbols are matched by that too)
    groups.update({v & 0x1FFFFFFF: g for v, g in list(groups.items()) if v >> 24 == 0x80})
    nm = dlstate.namer(h)
    yield from E.boot(h)
    yield 60
    ms = h.syms["gMarioStates"]
    # land: Mario's shadow, a coin put in front of him (the nearest yellow coin, moved)
    mx, my, mz = mario_pos(h)
    yaw = h.s16(ms + Mario.FACE_YAW) * 3.14159265 / 32768.0
    coins = T.objects(h, "bhvYellowCoin")
    if coins:
        c = min(coins, key=lambda o: (o["pos"][0] - mx) ** 2 + (o["pos"][2] - mz) ** 2)["addr"]
        # (beside the camera's line to Mario, 250 in front of him and to the side, at his chest)
        cx, cz = mx + 250 * math.sin(yaw) + 120 * math.cos(yaw), mz + 250 * math.cos(yaw) - 120 * math.sin(yaw)
        for k in range(3):
            h.wf32(c + 0xA0, cx); h.wf32(c + 0xA4, my + 90); h.wf32(c + 0xA8, cz)
            yield 2
            walk(h, groups, nm, "land")
        h.screenshot(os.path.join(OUT, "1_land.png"))
        # pick it up: the sparkles
        h.wf32(c + 0xA0, mx); h.wf32(c + 0xA4, my + 60); h.wf32(c + 0xA8, mz)
        for k in range(8):
            yield 1
            walk(h, groups, nm, "pickup")
            if k == 2:
                h.screenshot(os.path.join(OUT, "2_sparkles.png"))
    else:
        res["bad"].append(dict(phase="land", what="no yellow coin in the window"))
        for k in range(3):
            yield 2
            walk(h, groups, nm, "land")
    # the sea: swim (the wake)
    tp(h, SEA[0], 300.0, SEA[1])
    for _ in range(200):
        yield 2
    for k in range(40):
        h.press(0, (0, 60) if k % 2 else (0, 70))
        yield 3
    for k in range(4):
        h.press(0, (0, 70))
        yield 2
        walk(h, groups, nm, "swim")
    h.screenshot(os.path.join(OUT, "3_swim.png"))
    h.release()
    # the jet on the water, Mario out of it and swimming by (the wake drawn after its glass: bug A-005's picture)
    pb, ms = h.syms["gE64Plane"], h.syms["gMarioStates"]
    sea = mario_pos(h)[1]

    def ctl(test, buttons=0):
        h.w32(pb + 0x68, test); h.w8(pb + 0x6C, 0); h.w8(pb + 0x6D, 0); h.w16(pb + 0x6E, buttons)

    def drop_to(y):             # (out of the water: summoning is for Mario on foot or in the air)
        x, _, z = mario_pos(h)
        set_mario_pos(h, x, y, z)
        for i in range(3):
            h.wf32(ms + Mario.VEL + 4 * i, 0.0)
        h.w32(ms + Mario.ACTION, 0x0100088C)     # ACT_FREEFALL
    drop_to(sea + 160)
    yield 1
    ctl(3)                      # on + summon: low over the water it comes on the water
    yield 40
    ctl(1, 0x2000)              # Z: out
    yield 6
    ctl(0)
    yield 60
    # (out on its wing: into the water beside it, then afloat)
    jx, jz = h.f32(pb + 0x04), h.f32(pb + 0x0C)
    lx, lz = h.f32(pb + 0x98), h.f32(pb + 0xA0)
    wl = h.s16(ms + 0x76)
    drop_to(wl + 40)
    x, y, z = mario_pos(h)
    set_mario_pos(h, jx + lx * 520, wl + 40, jz + lz * 520)
    yield 60
    for k in range(70):         # (strokes at the surface, the stick let go: he stays up; ahead of the wing)
        h.press(0x80 if k % 6 < 2 else 0, (0, 0))
        yield 2
        if k >= 60:
            walk(h, groups, nm, "byjet")
    h.screenshot(os.path.join(OUT, "4_by_the_jet.png"))
    h.release()
    # the jet flying low over the sea: its shadow on the water, its glass and flame
    drop_to(mario_pos(h)[1] + 700)
    yield 1
    ctl(3)                      # (the summoned one comes again)
    yield 20
    ctl(1)
    for k in range(10):
        yield 3
        walk(h, groups, nm, "jet")
        if k == 3:
            h.screenshot(os.path.join(OUT, "5_jet.png"))
    h.stop()


h = Harness(ROM)
h.watchdog = 180
h.run(script)

want = ["land/dl_shadow_begin", "land/coin_seg3_dl", "pickup/sparkles", "swim/water_wave_seg4_dl", "byjet/e64_plane_glass",
        "byjet/water_wave_seg4_dl", "jet/e64_plane_glass", "jet/dl_shadow_begin"]
ok = True
for k in want:
    n = res["seen"].get(k, 0)
    print("%s %s drawn (%d draws)" % ("PASS" if n else "FAIL", k, n))
    ok &= n > 0
print("%s every translucent effect blended, coins / sparkles cut out %s" % ("FAIL" if res["bad"] else "PASS", res["bad"][:6]))
print("%s no list hands another render mode / cycle type to the next (%d frames) %s" % ("FAIL" if res["leaks"] else "PASS", res["frames"], res["leaks"][:4]))
ok &= not res["bad"] and not res["leaks"]
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "blend.json"), "w"), indent=1)
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
