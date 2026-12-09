#!/usr/bin/env python3
"""The minimap's review sheets from map_states.sh's shots (DIR = out/tests/map_states):
  1_old_vs_new.jpg   every state, the radar 1:1 at 1280x960 in GLideN64 and Glide64mk2 and at the native 320x240
                     (2x, nearest): before (master) and after, side by side
  2_zoom3x.jpg       the same crops 3x (nearest): old GLideN64, new GLideN64, new Glide64mk2 -- every edge visible
  3_pause.jpg        the pause map: old and new (GLideN64, Glide64mk2), the whole screen at half size and the legend /
                     the compass 1:1
usage: map_states_compose.py DIR"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

D = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT = os.path.join(ROOT, "tools", "hud_fonts", "Fredoka.ttf")
BG = (24, 26, 32)
STATES = ["north", "turned", "star_above", "car", "jet"]
LABEL = {"north": "on foot, north up\n(star beyond the range)", "turned": "on foot, turned with the camera",
         "star_above": "near the star,\nraised (chevron)", "car": "driving (wider range)", "jet": "in the jet"}
BOX = (10, 176, 78, 232)        # the radar with its shadow and some air, in 320 x 240 pixels


def font(size):
    try:
        f = ImageFont.truetype(FONT, size)
        f.set_variation_by_name("Bold")
        return f
    except Exception:  # noqa: BLE001
        return ImageFont.load_default()


F1, F2, F3 = font(34), font(22), font(16)


def load(run, state):
    p = os.path.join(D, run, state + ".png")
    return Image.open(p).convert("RGB") if os.path.exists(p) else None


def crop(im, box=BOX, native2x=False):
    if im is None:
        return None
    k = im.size[0] / 320.0
    c = im.crop(tuple(int(v * k) for v in box))
    if native2x:
        c = c.resize((c.size[0] * 2, c.size[1] * 2), Image.NEAREST)
    return c


def sheet(title, cols, rows, cell, make, out, note=""):
    cw, ch = cell
    pad, top, left = 14, 110, 330
    W = left + len(cols) * (cw + pad) + pad
    H = top + len(rows) * (ch + pad) + pad + 30
    S = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(S)
    d.text((pad, 14), title, font=F1, fill=(240, 240, 250))
    if note:
        d.text((pad, 58), note, font=F3, fill=(170, 176, 190))
    for j, c in enumerate(cols):
        d.text((left + j * (cw + pad) + 4, top - 30), c, font=F3, fill=(220, 224, 236))
    for i, r in enumerate(rows):
        y = top + i * (ch + pad)
        d.text((pad, y + 6), LABEL.get(r, r), font=F3, fill=(220, 224, 236))
        for j in range(len(cols)):
            im = make(r, j)
            if im is not None:
                x = left + j * (cw + pad)
                S.paste(im, (x + (cw - im.size[0]) // 2, y + (ch - im.size[1]) // 2))
    S.save(os.path.join(D, out), quality=92)
    print("wrote", os.path.join(D, out), S.size)


# 1: 1:1
RUNS1 = [("old_gliden64", False), ("new_gliden64", False), ("old_glide64", False), ("new_glide64", False),
         ("old_native", True), ("new_native", True)]
sheet("Minimap: old vs new, 1:1", ["GLideN64 1280 old", "GLideN64 1280 NEW", "Glide64mk2 1280 old",
                                   "Glide64mk2 1280 NEW", "native 320 old (2x)", "native 320 NEW (2x)"],
      STATES, (272, 224), lambda r, j: crop(load(RUNS1[j][0], r), native2x=RUNS1[j][1]), "1_old_vs_new.jpg",
      "the radar 59 x 47 px at the bottom left: the blips, the N, the arrow were 320x240 texture rectangles; now vector "
      "icons + the TITLE font, the frame's inner edge feathered")

# 2: 3x
RUNS2 = ["old_gliden64", "new_gliden64", "new_glide64"]


def zoom(r, j):
    c = crop(load(RUNS2[j], r))
    return None if c is None else c.resize((c.size[0] * 3, c.size[1] * 3), Image.NEAREST)


sheet("Minimap 3x (nearest) of the 1280x960 shots", ["old GLideN64", "NEW GLideN64", "NEW Glide64mk2"], STATES,
      (816, 672), zoom, "2_zoom3x.jpg")

# 3: the pause map
RUNS3 = ["old_gliden64", "new_gliden64", "old_glide64", "new_glide64"]


def pause(r, j):
    im = load(RUNS3[j % 4], "pause")
    if im is None:
        return None
    if r == "whole":
        return im.resize((im.size[0] // 2, im.size[1] // 2), Image.LANCZOS)
    k = im.size[0] / 320.0
    a = im.crop(tuple(int(v * k) for v in (214, 128, 306, 196)))      # the legend
    b = im.crop(tuple(int(v * k) for v in (272, 38, 304, 72)))        # the compass
    c = im.crop(tuple(int(v * k) for v in (130, 90, 190, 150)))       # Mario under the cursor
    o = Image.new("RGB", (a.size[0] + b.size[0] + c.size[0] + 20, max(a.size[1], b.size[1], c.size[1])), BG)
    o.paste(a, (0, 0))
    o.paste(b, (a.size[0] + 10, 0))
    o.paste(c, (a.size[0] + b.size[0] + 20, 0))
    return o


LABEL.update({"whole": "the pause map (half size)", "parts": "legend, compass, Mario 1:1"})
sheet("Pause map: old vs new", ["GLideN64 old", "GLideN64 NEW", "Glide64mk2 old", "Glide64mk2 NEW"], ["whole", "parts"],
      (780, 480), pause, "3_pause.jpg")
