#!/usr/bin/env python3
"""The radar (minimap) and the pause screen's big map in-game, for judging the look and catching breakage: radar shots
at the spawn, walking, near a star and far from it, in a car (zoomed out), then the pause map (opening view, zoomed
in, the whole map, a marker placed with A, the game's own pause panel over it with Z) and the radar with the marker.
   python3 tests/world/map_shots.py ROM OUT [--gfx gliden64|glide64] [--quick]
Writes OUT/<n>_<what>.png (full frames), OUT/radar_<n>.png (2x crops of the radar), OUT/map_sheet.jpg and
OUT/map_shots.json (the base's gE64Map state per shot)."""
import os
import sys
import json
import math

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "n64", "emu"))
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
GFX = arg("--gfx", "gliden64")
_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if GFX == "gliden64" and os.path.exists(_gl):
    os.environ["M64_GFX"] = _gl
elif GFX == "glide64":
    os.environ.pop("M64_GFX", None)
from e64lib import *  # noqa: E402,F403
import harness as HH  # noqa: E402

ROM, OUT = sys.argv[1], sys.argv[2]
QUICK = "--quick" in sys.argv
os.makedirs(OUT, exist_ok=True)
hdr = blob_header(ROM)
stars = [o for o in hdr["objects"] if o["type"] == 4]
cars = [o for o in hdr["objects"] if o["type"] == 1]
sp = hdr["spawn"]
shots = []


def mapstate(h):
    b = h.syms["gE64Map"]
    return dict(radarFrames=h.s32(b), north=h.s32(b + 4), radius=round(h.f32(b + 8)), starX=h.s16(b + 0xC), starY=h.s16(b + 0xE),
                starRim=h.s32(b + 0x10), page=h.s32(b + 0x14), view=(round(h.f32(b + 0x18)), round(h.f32(b + 0x1C))),
                zoom=h.f32(b + 0x20), zoomStep=h.s32(b + 0x24), detail=h.s32(b + 0x28), waypoint=h.s32(b + 0x2C),
                way=(round(h.f32(b + 0x30)), round(h.f32(b + 0x34))), mapFrames=h.s32(b + 0x3C),
                fwd=(round(h.f32(b + 0x40), 3), round(h.f32(b + 0x44), 3)), level=h.s32(b + 0x50), labels=h.s32(b + 0x54),
                radarLevel=h.s32(b + 0x64), tileLoads=h.s32(b + 0x68), radarMissing=h.s32(b + 0x6C))


def shot(h, name, radar=True):
    p = os.path.join(OUT, "%02d_%s.png" % (len(shots), name))
    h.screenshot(p)
    x, y, z = (h.f32(h.syms["gMarioStates"] + Mario.POS + 4 * i) for i in range(3))
    shots.append(dict(name=name, png=os.path.basename(p), radar=radar, mario=(round(x), round(y), round(z)), **mapstate(h)))


def hold(h, keys, frames, stick=(0, 0)):
    for _ in range(frames):
        h.press(keys, stick)
        yield 1
    h.release()
    yield 2


def script(h):
    yield from boot(h)
    yield 40
    shot(h, "spawn")
    # walking off in the direction the camera looks
    yield from hold(h, 0, 50, (0, 80))
    yield 10
    shot(h, "walk")
    if stars:
        s = stars[0]
        # 3000 units from the star (inside the range) and 14000 (on the rim)
        for d, nm in ((3000, "star_near"), (14000, "star_far")):
            a = math.atan2(sp[0] - s["x"], sp[2] - s["z"])
            x = max(-14000, min(14000, s["x"] + math.sin(a) * d))
            z = max(-14000, min(14000, s["z"] + math.cos(a) * d))
            yield from teleport(h, x, s["y"] + 2000, z, settle=60)
            yield 30
            shot(h, nm)
    if cars and not QUICK:
        c = cars[0]
        yaw = c["yaw"] / 32768.0 * math.pi
        fx, fz = math.sin(yaw), math.cos(yaw)
        rx, rz = -fz, fx
        # a door (either side): put down 450 units out from it, walk up to it, B
        for side in (1, -1):
            dx, dz = c["x"] - side * rx * 172 + fx * 40, c["z"] - side * rz * 172 + fz * 40
            yield from teleport(h, dx - side * rx * 450, c["y"] + 60, dz - side * rz * 450, settle=60)
            for _ in range(200):
                x, z = h.f32(h.syms["gMarioStates"] + Mario.POS), h.f32(h.syms["gMarioStates"] + Mario.POS + 8)
                if math.hypot(dx - x, dz - z) < 40:
                    break
                h.press(0, stick_towards(h, dx, dz, 40))
                yield 2
            h.release()
            yield 10
            yield from tap(h, HH.B, 3, 30)
            if (h.u32(h.syms["gMarioStates"] + Mario.ACTION) & 0x1FF) == 0x178:
                break
        if (h.u32(h.syms["gMarioStates"] + Mario.ACTION) & 0x1FF) == 0x178:
            yield from hold(h, HH.A, 110)
            shot(h, "drive")
            yield from hold(h, HH.B, 60)
            yield from tap(h, HH.Z, 3, 40)
    # the pause map
    # (the far-star drops can hurt him: full health, standing, else START does not pause a dying Mario)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
    yield from teleport(h, sp[0], sp[1] + 30, sp[2], settle=60)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
    yield 30
    yield from tap(h, HH.START, 3, 30)
    shot(h, "pause_open", radar=False)
    yield from tap(h, HH.U_CBUTTON, 3, 20)
    shot(h, "pause_zoom_in", radar=False)
    if not QUICK:
        # all the way in (the fine level of a big map), then back
        yield from tap(h, HH.U_CBUTTON, 3, 6)
        yield from tap(h, HH.U_CBUTTON, 3, 30)
        shot(h, "pause_zoom_max", radar=False)
        yield from tap(h, HH.D_CBUTTON, 3, 6)
        yield from tap(h, HH.D_CBUTTON, 3, 20)
    yield from tap(h, HH.D_CBUTTON, 3, 6)
    yield from tap(h, HH.D_CBUTTON, 3, 20)
    shot(h, "pause_whole", radar=False)
    yield from tap(h, HH.U_CBUTTON, 3, 10)
    yield from hold(h, 0, 25, (60, 40))
    yield from tap(h, HH.A, 3, 20)
    shot(h, "pause_marker", radar=False)
    yield from tap(h, HH.Z, 3, 20)
    shot(h, "pause_menu", radar=False)
    yield from tap(h, HH.Z, 3, 15)
    yield from tap(h, HH.START, 3, 40)
    shot(h, "after_marker")
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
json.dump(dict(shots=shots, stars=stars[:3], spawn=sp), open(os.path.join(OUT, "map_shots.json"), "w"), indent=1)

from PIL import Image, ImageDraw  # noqa: E402
tiles, crops = [], []
for s in shots:
    p = os.path.join(OUT, s["png"])
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert("RGB")
    W, H = im.size
    t = im.resize((320, 240))
    ImageDraw.Draw(t).text((4, 4), s["name"], fill=(255, 255, 0))
    tiles.append(t)
    if s["radar"]:
        k = W / 320.0
        c = im.crop((int(16 * k), int(142 * k), int(114 * k), int(228 * k))).resize((196, 172))
        c.save(os.path.join(OUT, "radar_%s.png" % s["name"]))
        crops.append((s["name"], c))
if tiles:
    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * 320, rows * 240 + (200 if crops else 0)), (40, 40, 40))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % cols) * 320, (i // cols) * 240))
    for i, (nm, c) in enumerate(crops[:6]):
        sheet.paste(c, (i * 200, rows * 240 + 8))
    sheet.save(os.path.join(OUT, "map_sheet.jpg"), quality=90)
print(json.dumps([(s["name"], s["page"], s["starX"], s["starY"], s["starRim"], s["detail"], s["level"], s["labels"]) for s in shots]))
