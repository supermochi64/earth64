#!/usr/bin/env python3
"""The party's costume line-up (e64t_party.c TEST_LINEUP, masque.mjs COSTUMES) in the game: the six fighters and the
host in a row on the dance floor, on guard, the overlay's camera held on them -- from the front, at 3/4, and close on
the masks. Then a sheet: OUT/costumes.jpg.

   M64_RES=1280x960 M64_GFX=.../mupen64plus-video-GLideN64.so python3 tests/base/party_costumes.py ROM OUT

ROM: the LSJ map ROM (tests/base/gencache.py out/scenes/special/little_st_james ...), as test_temple.py."""
import math
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
import e64lib as E  # noqa: E402
from e64lib import H  # noqa: E402

res = E.Result("party costumes")
LEVEL_TEMPLE = 24
NAMES = ["the brawler: harness, wrestler's mask", "the lady: glossy bodysuit, red straps", "teal latex, faceless helmet",
         "black latex, gas mask", "harness, dog-snout mask, jeans", "plum latex, studded hood", "the host: horse head, gold, cape"]

data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
_, dx, dy, dz, dyaw, k = next(o for o in objects if o[0] == 8)
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off):
    return h.s32(h.syms["gE64Temple"] + off)


def cam_at(h, eye, focus):
    a = h.syms["sCam"]
    h.w32(a, 1)
    h.w32(a + 4, 0)
    h.w32(a + 8, 0)
    for off, v in ((0x0C, eye), (0x18, focus), (0x24, eye), (0x30, focus), (0x3C, eye), (0x48, focus)):
        for i in range(3):
            h.wf32(a + off + 4 * i, float(v[i]))


def hold(h):
    ms = h.syms["gMarioStates"]
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)
    h.w16(ms + 0xAE, 0x880)
    E.set_pos(h, 1250, 0, -850)     # (out of the pictures)


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    for f in range(900):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1 and S(h, 0x5C) == 0 and S(h, 0x10) == 8:
            break
    res.check("in the lodge", E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1, "area %d" % S(h, 0x04))
    base = (1 << 20) | (1 << 14) | (1 << 13)
    h.w32(h.syms["gE64Temple"] + 0x60, (2 << 8) | base)
    for f in range(600):
        yield 1
        if S(h, 0x04) == 2 and S(h, 0) == 1 and E.play_mode(h) == 0:
            break
    res.check("in the party", S(h, 0x04) == 2, "area %d" % S(h, 0x04))
    WIDE = ((0, 150, 1080), (0, 100, 250))
    for name, yaw, pose, eye, focus in SHOTS:
        h.w32(h.syms["gE64Temple"] + 0x60, base | (yaw << 24) | (pose << 21))
        for f in range(40):
            hold(h)
            cam_at(h, eye, focus)
            yield 1
        h.screenshot(os.path.join(OUT, "lineup_%s.png" % name))
        print("shot", name, flush=True)


# (name, yaw / 256, pose (e64t_party.c TEST_LINEUP: 0 guard, 1 wind-up, 2 strike, 3 block, 4 walk, 5 kiss, 6 kneel),
#  eye, focus)
W_EYE, W_AT = (0, 140, 1000), (0, 100, 250)
SHOTS = [
    ("front", 0x00, 0, W_EYE, W_AT), ("three_quarter", 0x20, 0, W_EYE, W_AT), ("side", 0x40, 0, W_EYE, W_AT),
    ("back", 0x80, 0, W_EYE, W_AT), ("low", 0x10, 0, (0, 30, 860), (0, 120, 250)), ("high", 0xE0, 0, (0, 520, 860), (0, 60, 250)),
    ("masks_left", 0x00, 0, (-180, 185, 600), (-180, 170, 250)), ("masks_right", 0x00, 0, (180, 185, 600), (180, 170, 250)),
    ("masks_34", 0x20, 0, (-120, 190, 680), (-40, 170, 250)),
    ("windup", 0x18, 1, W_EYE, W_AT), ("strike", 0x18, 2, W_EYE, W_AT), ("block", 0x18, 3, W_EYE, W_AT),
    ("walk", 0x30, 4, W_EYE, W_AT), ("kiss", 0x40, 5, W_EYE, W_AT), ("kneel", 0x18, 6, W_EYE, W_AT),
    ("host_close", 0x14, 0, (300, 200, 520), (330, 180, 250)),
    ("windup_close", 0x30, 1, (-110, 200, 600), (-110, 150, 250)), ("strike_close", 0xD0, 2, (110, 170, 600), (110, 120, 250)),
    ("kneel_close", 0x20, 6, (0, 130, 600), (0, 70, 250)), ("walk_close", 0x40, 4, (-60, 140, 620), (-60, 100, 250)),
]

if os.environ.get("PARTY_LEVEL"):
    # (the host's levelled sabre, e64t_party.c pose_level: pose 7, a candidate per guest -- side on and from the front)
    SHOTS = [("level_side", 0x40, 7, W_EYE, W_AT), ("level_front", 0x00, 7, W_EYE, W_AT),
             ("level_34", 0x20, 7, W_EYE, W_AT)]


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)

# the sheet: the wide shots, the masks close, each fighter named
try:
    from PIL import Image, ImageDraw, ImageFont
    FONT = os.path.join(HERE, "..", "..", "tools", "hud_fonts", "Arimo.ttf")
    f1 = ImageFont.truetype(FONT, 26)
    f2 = ImageFont.truetype(FONT, 17)
    shots = [(n, n.replace("_", " ")) for n, *_ in SHOTS]
    COLS, W, Hh = 4, 640, 480
    ROWS = (len(shots) + COLS - 1) // COLS
    sheet = Image.new("RGB", (W * COLS + 10 * (COLS + 1), 70 + (Hh + 40) * ROWS + 90), (18, 12, 24))
    d = ImageDraw.Draw(sheet)
    d.text((14, 16), "Earth 64: the party's fighters (in game, GLideN64 %s)" % os.environ.get("M64_RES", "640x480"), font=f1, fill=(240, 230, 250))
    for i, (n, label) in enumerate(shots):
        p = os.path.join(OUT, "lineup_%s.png" % n)
        if not os.path.exists(p):
            continue
        x, y = 10 + (i % COLS) * (W + 10), 70 + (i // COLS) * (Hh + 40)
        sheet.paste(Image.open(p).convert("RGB").resize((W, Hh)), (x, y + 30))
        d.text((x + 4, y + 4), label, font=f1, fill=(255, 210, 120))
    y = 70 + (Hh + 40) * ROWS + 8
    d.text((14, y), "left to right: " + " | ".join("%d %s" % (i + 1, n) for i, n in enumerate(NAMES[:4])), font=f2, fill=(220, 220, 230))
    d.text((14, y + 26), "               " + " | ".join("%d %s" % (i + 5, n) for i, n in enumerate(NAMES[4:])), font=f2, fill=(220, 220, 230))
    sheet.save(os.path.join(OUT, "costumes.jpg"), quality=88)
    print("wrote", os.path.join(OUT, "costumes.jpg"))
except ImportError:
    print("(no PIL: no sheet)")
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
