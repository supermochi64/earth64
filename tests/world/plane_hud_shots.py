#!/usr/bin/env python3
"""The plane's HUD (e64_plane.c, docs/knowledge/engineering/plane.md) in-game: a plane summoned in the air over the
spawn, then held in attitudes and speeds -- level cruise, a bank either way, a climb, a dive, slow with the stall
warning, the cockpit view, the "Bail out" prompt -- and on the ground with "Get out".
   M64_RES=1280x960 python3 tests/world/plane_hud_shots.py ROM OUT [--gfx gliden64]
Writes OUT/<n>_<what>.png, OUT/hud_<what>.png (the dial, the ribbon and the ball, 2x) and OUT/sheet.jpg."""
import os
import sys
import json
import math

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tests", "n64", "emu"))
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
GFX = arg("--gfx", "default")
_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if GFX == "gliden64":
    os.environ["M64_GFX"] = _gl
from e64lib import *  # noqa

ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
shots = []
A, B, Z, CUP = 0x8000, 0x4000, 0x2000, 0x0008


def pl(h, off, kind="f32"):
    return getattr(h, kind)(h.syms["gE64Plane"] + off)


def ctl(h, sx=0, sy=0, buttons=0, on=True, summon=False):
    b = h.syms["gE64Plane"]
    h.w32(b + 0x68, (1 if on else 0) | (2 if summon else 0))
    h.w8(b + 0x6C, sx & 0xFF)
    h.w8(b + 0x6D, sy & 0xFF)
    h.w16(b + 0x6E, buttons)


def shot(h, name):
    p = os.path.join(OUT, "%02d_%s.png" % (len(shots), name))
    h.screenshot(p)
    shots.append(dict(name=name, png=os.path.basename(p), speed=round(pl(h, 0x1C), 1), kmh=round(pl(h, 0xAC)),
                      alt=round(pl(h, 0xB0), 1), stall=pl(h, 0x50, "s32")))


def fly(h, frames, sx=0, sy=0, buttons=0, speed=None):
    for _ in range(frames):
        ctl(h, sx, sy, buttons)
        if speed is not None:
            h.wf32(h.syms["gE64Plane"] + 0x1C, speed)
        yield 2


def script(h):
    yield from boot(h)
    yield 20
    m = mario_pos(h)
    yield from teleport(h, m[0], m[1] + 2500, m[2], settle=2)
    ctl(h, summon=True)
    yield 6
    yield from fly(h, 60, buttons=A)
    yield from fly(h, 60)
    shot(h, "cruise")
    yield from fly(h, 25, sx=55)
    shot(h, "bank_right")
    yield from fly(h, 45, sx=-55)
    shot(h, "bank_left")
    yield from fly(h, 40)
    yield from fly(h, 30, sy=-55)
    shot(h, "climb")
    yield from fly(h, 50, sy=55)
    shot(h, "dive")
    yield from fly(h, 40)
    # slow: the stall horn and the red word (assist off: the plane's own feel)
    ctl(h, 0, 0, 0x0010)        # R: assist off
    yield 4
    yield from fly(h, 40, buttons=B, speed=None)
    yield from fly(h, 50, sy=-30, speed=None)
    for f in range(30):
        yield from fly(h, 1, sy=-10, speed=max(10.0, pl(h, 0x1C) - 2.0))
        if pl(h, 0x50, "s32"):
            break
    yield from fly(h, 3, sy=-10)
    shot(h, "stall")
    ctl(h, 0, 0, 0x0010)        # R: assist on again
    yield 4
    yield from fly(h, 40, buttons=A)
    yield from fly(h, 60, buttons=A)
    yield from fly(h, 3, buttons=Z)     # (a step is 2 game frames: 6 of the 10 a bail-out needs)
    ctl(h)                       # (Z let go first: a screenshot may take frames, and 10 held bail out)
    shot(h, "bail_prompt")
    yield from fly(h, 4)            # (let go before the bail-out: 10 frames)
    ctl(h, 0, 0, CUP)
    yield 4
    yield from fly(h, 40)
    shot(h, "cockpit")
    ctl(h, 0, 0, CUP)
    yield 4
    yield from fly(h, 30, buttons=B)
    for _ in range(700):
        yield from fly(h, 1, sy=35)
        if pl(h, 0x2C, "s32") == 1:
            break
    yield from fly(h, 200, buttons=B)
    yield from fly(h, 20)
    shot(h, "ground_get_out")
    ctl(h, on=False)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
json.dump(shots, open(os.path.join(OUT, "shots.json"), "w"), indent=1)
from PIL import Image  # noqa
tiles = []
for s in shots:
    p = os.path.join(OUT, s["png"])
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert("RGB")
    W, H = im.size
    k = W / 320.0
    # the HUD's parts at 2x: the right column (ball, altitude, throttle, dial) and the compass ribbon
    im.crop((int(200 * k), int(100 * k), int(320 * k), int(232 * k))).resize((int(240 * k), int(264 * k))).save(os.path.join(OUT, "hud_%s_dial.png" % s["name"]))
    im.crop((int(96 * k), int(24 * k), int(224 * k), int(62 * k))).resize((int(256 * k), int(76 * k))).save(os.path.join(OUT, "hud_%s_ribbon.png" % s["name"]))
    tiles.append(im.resize((640, 480)))
if tiles:
    cols = 3
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new("RGB", (640 * cols, 480 * rows))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % cols) * 640, (i // cols) * 480))
    sheet.save(os.path.join(OUT, "sheet.jpg"), quality=88)
print(json.dumps(shots))
