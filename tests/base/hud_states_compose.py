#!/usr/bin/env python3
"""The compact HUD's review sheets from hud_states.sh's shots (DIR = out/tests/hud_states):
  1_shoggoth_vs_earth64.jpg  the Shoggoth hack and Earth 64 side by side (GLideN64 1280x960) in the same states, and
                             the top rows 1:1
  2_old_vs_new.jpg           Earth 64 before (master) and after: weapon, car, driving, flying (GLideN64)
  3_plugins.jpg              every state in Glide64mk2 at 1280x960 and at the native 320x240 (2x, nearest)
  4_grid.jpg                 every element's box (gE64HudBoxes, boxes.json) as thin outlines over the shots, the
                             grid's lines (x 14 / 306, rows 12 / 26 / 40, bottom 228) dotted
usage: hud_states_compose.py DIR"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

D = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT = os.path.join(ROOT, "tools", "hud_fonts", "Fredoka.ttf")
BG = (24, 26, 32)
STATES = ["stand", "run", "coin", "red", "weapon_run", "weapon_stand", "hit", "hurt", "car_prompt", "car_stand", "drive",
          "fly", "fly_idle"]
LABEL = {"stand": "standing (all in after 1.5 s)", "run": "running (all hidden)", "coin": "a coin while running (coins alone)",
         "red": "a red coin found (coins + red row)", "stand_red": "standing, a red coin found",
         "weapon_run": "shotgun out, running (its row alone)", "weapon_stand": "shotgun, standing",
         "hit": "a hit (the meter pops up)", "hurt": "the meter after a hit", "car_prompt": "by the car (prompt)",
         "car_stand": "in the car, standing", "drive": "driving", "fly": "flying (throttle up)", "fly_idle": "flying"}


def font(size):
    try:
        f = ImageFont.truetype(FONT, size)
        f.set_variation_by_name("Bold")
        return f
    except Exception:  # noqa: BLE001
        return ImageFont.load_default()


F1, F2, F3 = font(34), font(22), font(15)


def shot(run, name):
    p = os.path.join(D, run, name + ".png")
    return Image.open(p).convert("RGB") if os.path.exists(p) else None


def tile(im, w, h, nearest=False):
    if im is None:
        t = Image.new("RGB", (w, h), (60, 20, 20))
        ImageDraw.Draw(t).text((20, 20), "missing", font=F2, fill=(255, 200, 200))
        return t
    return im.resize((w, h), Image.NEAREST if nearest else Image.LANCZOS)


def sheet(path, title, rows, cols, w, h, cap=36):
    """rows: [(row label, [(column label, image or None)])]"""
    W = 20 + cols * (w + 20)
    H = 70 + sum(cap + h + 24 for _ in rows)
    out = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(out)
    d.text((20, 16), title, font=F1, fill=(255, 255, 255))
    y = 70
    for label, cells in rows:
        d.text((20, y), label, font=F2, fill=(255, 220, 120))
        for i, (cl, im) in enumerate(cells):
            x = 20 + i * (w + 20)
            if cl:
                d.text((x + w - d.textlength(cl, font=F2), y), cl, font=F2, fill=(170, 190, 220))
            out.paste(im, (x, y + cap))
        y += cap + h + 24
    out.save(path, quality=92)
    print("sheet", path, out.size)


# 1. the Shoggoth hack vs Earth 64
pairs = [("stand", "stand"), ("run", "run"), ("coin", "coin"), ("red", "red"), ("stand_red", "weapon_stand"),
         ("hit", "hit"), ("hurt", "hurt")]
rows = [("%s  |  %s" % (LABEL[a], LABEL[b]) if a != b else LABEL[a],
         [("Shoggoth World", tile(shot("shog_gliden64", a), 800, 600)), ("Earth 64 (new)", tile(shot("new_gliden64", b), 800, 600))])
        for a, b in pairs]
# the top rows 1:1 (1280 px wide: the picture's top 60 lines of 240)
for a, b in (("stand", "stand"), ("stand_red", "weapon_stand"), ("hurt", "hurt")):
    sa, sb = shot("shog_gliden64", a), shot("new_gliden64", b)
    strip = Image.new("RGB", (1620, 488), BG)
    if sa:
        strip.paste(sa.crop((0, 0, 1280, 240)), (0, 0))
    if sb:
        strip.paste(sb.crop((0, 0, 1280, 240)), (0, 248))
    rows.append(("1:1 top rows: %s (above: Shoggoth, below: Earth 64)" % LABEL[a], [("", strip)]))
# (mixed tile sizes: the strips span both columns)
W, H = 800, 600
out_rows = []
for label, cells in rows:
    out_rows.append((label, cells))
Wd = 20 + 2 * (W + 20)
Ht = 70 + sum(36 + (c[0][1].size[1]) + 24 for _, c in out_rows)
im1 = Image.new("RGB", (Wd, Ht), BG)
d = ImageDraw.Draw(im1)
d.text((20, 16), "The compact HUD: the Shoggoth hack (left) vs Earth 64 (right), GLideN64 1280x960", font=F1, fill=(255, 255, 255))
y = 70
for label, cells in out_rows:
    d.text((20, y), label, font=F2, fill=(255, 220, 120))
    for i, (cl, t) in enumerate(cells):
        x = 20 + i * (W + 20)
        if cl:
            d.text((x + t.size[0] - d.textlength(cl, font=F2), y), cl, font=F2, fill=(170, 190, 220))
        im1.paste(t, (x, y + 36))
    y += 36 + cells[0][1].size[1] + 24
im1.save(os.path.join(D, "1_shoggoth_vs_earth64.jpg"), quality=92)
print("sheet", os.path.join(D, "1_shoggoth_vs_earth64.jpg"), im1.size)

# 2. old vs new
sheet(os.path.join(D, "2_old_vs_new.jpg"), "Earth 64 before (master, left) and after (right), GLideN64 1280x960",
      [(LABEL[s], [("before", tile(shot("old_gliden64", s), 800, 600)), ("after", tile(shot("new_gliden64", s), 800, 600))])
       for s in ("stand", "weapon_stand", "weapon_run", "hurt", "car_stand", "drive", "fly", "fly_idle")], 2, 800, 600)

# 3. the plugins and the native resolution
rows = []
for i in range(0, len(STATES), 3):
    rows.append((" / ".join(LABEL[s] for s in STATES[i:i + 3]) + "  -- Glide64mk2 1280x960",
                 [("", tile(shot("new_glide64", s), 640, 480)) for s in STATES[i:i + 3]]))
for i in range(0, len(STATES), 3):
    rows.append((" / ".join(LABEL[s] for s in STATES[i:i + 3]) + "  -- native 320x240 (2x)",
                 [("", tile(shot("new_native", s), 640, 480, nearest=True)) for s in STATES[i:i + 3]]))
sheet(os.path.join(D, "3_plugins.jpg"), "Earth 64: Glide64mk2 at 1280x960 and the native 320x240 (Glide64mk2, 2x nearest)",
      rows, 3, 640, 480)

# 4. the boxes and the grid
bj = os.path.join(D, "new_gliden64", "boxes.json")
boxes = json.load(open(bj)) if os.path.exists(bj) else {}
COL = {"lives": (255, 80, 80), "coins": (255, 200, 40), "stars": (255, 255, 120), "reds": (255, 60, 160),
       "weapon": (80, 220, 255), "power": (120, 255, 120), "radar": (200, 120, 255), "dial": (80, 160, 255),
       "prompt": (255, 255, 255), "ribbon": (255, 150, 60), "alt": (150, 255, 220), "attitude": (255, 120, 220),
       "throttle": (180, 255, 80), "stall": (255, 0, 0), "boss": (255, 0, 0), "textbox": (200, 200, 200)}
rows = []
cells = []
for s in STATES:
    im = shot("new_gliden64", s)
    if im is None:
        continue
    im = im.resize((1280, 960))
    d = ImageDraw.Draw(im)
    for gx in (14, 306):
        for yy in range(0, 960, 8):
            d.line([(gx * 4, yy), (gx * 4, yy + 3)], fill=(0, 255, 255))
    for gy in (12, 26, 40, 228):
        for xx in range(0, 1280, 8):
            d.line([(xx, gy * 4), (xx + 3, gy * 4)], fill=(0, 255, 255))
    for n, x0, y0, x1, y1 in boxes.get(s, []):
        c = COL.get(n, (255, 255, 255))
        d.rectangle([x0 * 4, y0 * 4, x1 * 4 - 1, y1 * 4 - 1], outline=c, width=2)
        d.text((x0 * 4 + 3, y1 * 4 + 1 if y1 < 200 else y0 * 4 - 16), n, font=F3, fill=c)
    cells.append((s, im.resize((800, 600), Image.LANCZOS)))
for i in range(0, len(cells), 2):
    rows.append((" / ".join(LABEL[c[0]] for c in cells[i:i + 2]), [("", c[1]) for c in cells[i:i + 2]]))
sheet(os.path.join(D, "4_grid.jpg"), "Earth 64: each element's box (e64_hud.c gE64HudBoxes) and the grid (dotted: x 14 / 306, "
      "y 12 / 26 / 40 / 228)", rows, 2, 800, 600)
