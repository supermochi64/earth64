#!/usr/bin/env python3
"""The radar and the pause map of a continuous world (docs/CONTINUOUS_WORLD.md "Map block") in-game (mupen): Mario put
down at far spots (world units, outside the core), a radar shot at each, then the pause map at its opening zoom, the
whole area and all the way in.
   python3 tests/world/cw_map_shots.py ROM OUT [x,z ...]   (default spots: three streets of the NYC test world + the core)
Writes OUT/<n>_<what>.png, OUT/radar_<what>.png (2x crops), OUT/cw_map_sheet.jpg and OUT/cw_map_shots.json (gE64Map per
shot: cwOn, cwLevel, cwLoads, radarMissing). Exit 1 when the map block is missing or the radar never drew it."""
import os
import sys
import json

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "n64", "emu"))
_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if os.path.exists(_gl) and "--glide64" not in sys.argv:
    os.environ["M64_GFX"] = _gl
from e64lib import *  # noqa: E402,F403
import harness as HH  # noqa: E402

ROM, OUT = sys.argv[1], sys.argv[2]
SPOTS = [tuple(float(v) for v in a.split(",")) for a in sys.argv[3:] if "," in a] or \
    [(101988, -2348), (-89958, 50390), (2982, -117074), (0, 0)]
os.makedirs(OUT, exist_ok=True)
shots = []


def mapstate(h):
    b = h.syms["gE64Map"]
    return dict(radarFrames=h.s32(b), radius=round(h.f32(b + 8)), page=h.s32(b + 0x14), zoom=h.f32(b + 0x20),
                zoomStep=h.s32(b + 0x24), detail=h.s32(b + 0x28), radarTiles=h.s32(b + 0x4C), level=h.s32(b + 0x50),
                tileLoads=h.s32(b + 0x68), radarMissing=h.s32(b + 0x6C), cwOn=h.s32(b + 0x70), cwLevel=h.s32(b + 0x74),
                cwLoads=h.s32(b + 0x78), cache=e64_state(h)["cacheSize"], hudMs=round(h.u32(b + 0x5C) / 46875.0, 3), pauseMs=round(h.u32(b + 0x60) / 46875.0, 3))


def shot(h, name, radar=True):
    p = os.path.join(OUT, "%02d_%s.png" % (len(shots), name))
    h.screenshot(p)
    w = h.syms["gE64World"]
    x, z = (h.f32(h.syms["gMarioStates"] + Mario.POS + 4 * i) for i in (0, 2))
    shots.append(dict(name=name, png=os.path.basename(p), radar=radar, mario=(round(x + h.f32(w + 0xC)), round(z + h.f32(w + 0x10))), **mapstate(h)))
    print(name, json.dumps(shots[-1]), flush=True)


def script(h):
    yield from boot(h)
    yield 40
    w = h.syms["gE64World"]
    for (x, z) in SPOTS:
        h.wf32(w + 0x40, x); h.wf32(w + 0x44, 30000.0); h.wf32(w + 0x48, z); h.w32(w + 0x3C, 1)
        yield 3
        cx, cz = h.f32(w + 0xC), h.f32(w + 0x10)
        fl = floor_height(h)
        set_mario_pos(h, x - cx, fl + 60, z - cz)
        for _ in range(120):
            yield 1
            if e64_state(h)["chunksMissing"] == 0:
                break
        yield 40
        shot(h, "radar_%d_%d" % (x, z))
    # the pause map (at the first spot)
    x, z = SPOTS[0]
    h.wf32(w + 0x40, x); h.wf32(w + 0x44, 30000.0); h.wf32(w + 0x48, z); h.w32(w + 0x3C, 1)
    yield 3
    set_mario_pos(h, x - h.f32(w + 0xC), floor_height(h) + 60, z - h.f32(w + 0x10))
    yield 60
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
    yield from tap(h, HH.START, 3, 40)
    shot(h, "pause_open", radar=False)
    for _ in range(10):
        yield from tap(h, HH.D_CBUTTON, 3, 4)
    yield 40
    shot(h, "pause_whole", radar=False)
    yield from tap(h, HH.U_CBUTTON, 3, 30)
    shot(h, "pause_x2", radar=False)
    yield from tap(h, HH.U_CBUTTON, 3, 4)
    yield from tap(h, HH.U_CBUTTON, 3, 30)
    shot(h, "pause_x8", radar=False)
    for _ in range(10):
        yield from tap(h, HH.U_CBUTTON, 3, 4)
    yield 40
    shot(h, "pause_max", radar=False)
    # back to the core: the core's own map zoomed in
    yield from tap(h, HH.START, 3, 30)
    h.wf32(w + 0x40, 0.0); h.wf32(w + 0x44, 30000.0); h.wf32(w + 0x48, 0.0); h.w32(w + 0x3C, 1)
    yield 3
    set_mario_pos(h, -h.f32(w + 0xC), floor_height(h) + 60, -h.f32(w + 0x10))
    yield 60
    yield from tap(h, HH.START, 3, 40)
    shot(h, "pause_core", radar=False)
    yield from tap(h, HH.START, 3, 30)
    h.stop()


h = Harness(ROM)
h.watchdog = 160
h.on_stall = dump_state
h.run(script)
json.dump(dict(shots=shots), open(os.path.join(OUT, "cw_map_shots.json"), "w"), indent=1)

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
        crops.append(c)
if tiles:
    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * 320, rows * 240 + (180 if crops else 0)), (40, 40, 40))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % cols) * 320, (i // cols) * 240))
    for i, c in enumerate(crops[:6]):
        sheet.paste(c, (i * 200, rows * 240 + 4))
    sheet.save(os.path.join(OUT, "cw_map_sheet.jpg"), quality=90)
radar = [s for s in shots if s["radar"]]
ok = bool(radar) and all(s["cwOn"] for s in shots) and any(s["cwLevel"] >= 0 and s["cwLoads"] > 0 for s in radar)
print("cw map", "OK" if ok else "FAILED")
sys.exit(0 if ok else 1)
