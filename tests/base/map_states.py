#!/usr/bin/env python3
"""The radar's states for the minimap review sheet (map_states_compose.py), on the test map: standing at the spawn
north up and turned with the camera (the red coins, the cars, the star beyond the range: its pointer), near the star
(raised: its "above" chevron), in the car driving, in the jet, and the pause map (its blips and legend). Each
state's shot goes to OUTDIR/<state>.png, the radar's state to OUTDIR/states.json. Works on an older base too.
Resolution from M64_RES (the harness), the plugin from --gfx.
usage: map_states.py ROM OUTDIR [--gfx gliden64]"""
import json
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
res = E.Result("map_states")
CAR = (600, 0, 1200)
PLANE = (-3000, 0, 3500)
STATES = {}


def mapstate(h):
    b = h.syms["gE64Map"]
    return dict(north=h.s32(b + 4), radius=round(h.f32(b + 8)), starX=h.s16(b + 0xC), starY=h.s16(b + 0xE),
                starRim=h.s32(b + 0x10), fwd=(round(h.f32(b + 0x40), 3), round(h.f32(b + 0x44), 3)),
                iconUse=h.s32("gE64MapIconUse") if "gE64MapIconUse" in h.syms else None)


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))
    STATES[name] = mapstate(h)
    print("shot", name, STATES[name], flush=True)


def star_obj(h):
    pool = h.syms["gObjectPool"]
    seg = h.syms["bhvStar"]
    bhv = ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF
    for i in range(240):
        o = pool + 0x260 * i
        if h.u16(o + 0x74) & 1 and h.u32(o + 0x20C) == bhv:
            return o
    return None


def script(h):
    yield from E.boot_to_map(h, None, res)
    if "gE64HudForce" in h.syms:
        h.w32(h.syms["gE64HudForce"], 2)        # (the counters out of the way)
    m = h.syms["gE64Map"]
    h.w32(m + 4, 1)                             # north up
    yield 90
    shot(h, "north")
    h.w32(m + 4, 0)                             # turned with the camera: run east a while, the camera swings round
    for _ in range(36):
        h.press(0, (80, 30))
        yield 1
    h.release()
    yield 60
    shot(h, "turned")
    # near the star, raised: the chevron over it
    so = star_obj(h)
    res.check("the star", so is not None)
    if so is not None:
        h.wf32(so + 0xA4, 1100.0)                # oPosY
    E.set_pos(h, 900, 0, -900)
    yield 70
    shot(h, "star_above")
    if so is not None:
        h.wf32(so + 0xA4, 300.0)
    E.set_pos(h, 0, 0, 1500)
    yield 60
    # the car: driving
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    yield 60
    for _ in range(30):
        h.press(H.A, (20, 0))
        yield 2
    shot(h, "car")
    h.release()
    yield 90
    yield from T.tap(h, H.Z, 3, 60)
    yield 60
    # the jet
    yield from E.walk_to(h, PLANE[0] + 700, PLANE[2] - 500, frames=900, radius=60, mag=80)
    yield from E.walk_to(h, PLANE[0] + 150, PLANE[2] - 200, frames=500, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    yield 30
    for _ in range(40):
        h.press(H.A, (0, 0))
        yield 2
    shot(h, "jet")
    h.release()
    yield 30
    # the pause map, one step in
    yield from T.tap(h, H.START, 3, 30)
    yield from T.tap(h, H.U_CBUTTON, 3, 40)
    shot(h, "pause")
    json.dump(STATES, open(os.path.join(out, "states.json"), "w"), indent=1)


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
