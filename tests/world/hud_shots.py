#!/usr/bin/env python3
"""The driving HUD (docs/knowledge/engineering/hud.md) in-game: the "B Get in" prompt at a door, the dial fading in,
then held at several speeds (the car pinned in place: launch, 50, 80, 97 units a frame, braking, reverse), stopped
("Z Get out"), getting out.
   M64_RES=1280x960 python3 tests/world/hud_shots.py ROM OUT [--gfx gliden64]
Writes OUT/<n>_<what>.png, OUT/speedo_*.png (the dial, 3x), OUT/top_*.png, OUT/prompt_*.png, OUT/sheet.jpg."""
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
import harness as HH  # noqa

ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
shots = []
info = {}


def act(h):
    return h.u32(h.syms["gMarioStates"] + Mario.ACTION)


def shot(h, name):
    p = os.path.join(OUT, "%02d_%s.png" % (len(shots), name))
    h.screenshot(p)
    gc = h.syms["gE64Car"]
    shots.append(dict(name=name, png=os.path.basename(p), speed=round(h.f32(gc + 0x1C), 1), act=hex(act(h))))


def hold(h, keys, frames, stick=(0, 0)):
    for _ in range(frames):
        h.press(keys, stick)
        yield 1
    h.release()


PIN = []


def force(h, v, frames, keys=0):
    gc = h.syms["gE64Car"]
    if not PIN:
        PIN.append([h.f32(gc + 4 + 4 * i) for i in range(3)])
    for _ in range(frames):
        for i in range(3):
            h.wf32(gc + 4 + 4 * i, PIN[0][i])
        h.wf32(gc + 0x1C, v)
        h.press(keys, (0, 0))
        yield 1
    h.release()


def script(h):
    yield from boot(h)
    yield 20
    objs = objects(h, "bhvE64Car")
    m = mario_pos(h)
    objs.sort(key=lambda o: math.hypot(o["pos"][0] - m[0], o["pos"][2] - m[2]))
    if not objs:
        print("no car")
        h.stop()
        return
    shot(h, "walk")
    gc = h.syms["gE64Car"]
    ok = False
    for c in objs[:4]:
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
            for _ in range(30):
                yield 1
            if h.s32(gc + 0x9C) != 0:
                shot(h, "prompt_in")
                yield from tap(h, HH.B, 4, 2)
                for f in range(60):
                    yield 1
                    if f % 6 == 5 and f < 50:
                        shot(h, "enter%02d" % f)
                if act(h) & 0x1FF == 0x178:
                    ok = True
                    break
        if ok:
            break
    if not ok:
        print("could not get in")
        h.stop()
        return
    yield 20
    shot(h, "idle")
    yield from hold(h, HH.A, 12)
    shot(h, "launch")
    yield from force(h, 50.0, 30, HH.A)
    shot(h, "mid")
    yield from force(h, 80.0, 30, HH.A)
    shot(h, "fast")
    yield from force(h, 97.0, 40, HH.A)
    shot(h, "top")
    yield from force(h, 30.0, 6, HH.B)
    shot(h, "braking")
    yield from force(h, 0.0, 10)
    yield from force(h, -30.0, 40, HH.B)
    shot(h, "reverse")
    yield from force(h, 0.0, 30)
    yield 30
    shot(h, "stopped")
    yield from tap(h, HH.Z, 3, 6)
    shot(h, "exit")
    yield 60
    shot(h, "out")
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
json.dump(shots, open(os.path.join(OUT, "shots.json"), "w"), indent=1)
from PIL import Image, ImageDraw  # noqa
tiles, crops = [], []
for s in shots:
    p = os.path.join(OUT, s["png"])
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert("RGB")
    W, H = im.size
    k = W / 320.0
    t = im.resize((320, 240))
    ImageDraw.Draw(t).text((4, 4), "%s %s" % (s["name"], s["speed"]), fill=(255, 255, 0))
    tiles.append(t)
    c = im.crop((int(200 * k), int(130 * k), int(320 * k), int(240 * k))).resize((360, 330))
    c.save(os.path.join(OUT, "speedo_%s.png" % s["name"]))
    crops.append(c)
    im.crop((0, 0, W, int(40 * k))).save(os.path.join(OUT, "top_%s.png" % s["name"]))
    im.crop((int(100 * k), int(186 * k), int(220 * k), int(224 * k))).save(os.path.join(OUT, "prompt_%s.png" % s["name"]))
cols = 4
rows = (len(tiles) + cols - 1) // cols
sheet = Image.new("RGB", (cols * 320, rows * 240), (40, 40, 40))
for i, t in enumerate(tiles):
    sheet.paste(t, ((i % cols) * 320, (i // cols) * 240))
sheet.save(os.path.join(OUT, "sheet.jpg"), quality=90)
print(json.dumps(shots))
