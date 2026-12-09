#!/usr/bin/env python3
"""The HUD sheet from hud_sheets.sh's shots (out/tests/hud_sheet/<run>/): the lives' heads beside the coins and stars
for every character (GLideN64 and Glide64mk2 at 1280x960, 1:1), old vs new, the power meter at 8 / 4 / 1 (the pulse
at two moments) and as it pops up, the native 320x240 picture, the coins close up, their turn, an in-game shot.
usage: hud_sheet_compose.py SHOTS_DIR OUT.jpg"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

src, dst = sys.argv[1], sys.argv[2]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT = os.path.join(ROOT, "tools", "hud_fonts", "Fredoka.ttf")
CHARS = ["mario", "dario", "trump", "elon"]
BG = (24, 26, 32)
W = 1720


def font(size):
    try:
        f = ImageFont.truetype(FONT, size)
        f.set_variation_by_name("Bold")
        return f
    except Exception:  # noqa: BLE001
        return ImageFont.load_default()


F1, F2 = font(30), font(20)


def img(run, name):
    p = os.path.join(src, run, name + ".png")
    return Image.open(p).convert("RGB") if os.path.exists(p) else None


rows = []        # (image, label) stacked


def section(title):
    im = Image.new("RGB", (W, 52), BG)
    ImageDraw.Draw(im).text((16, 10), title, font=F1, fill=(255, 220, 120))
    rows.append(im)


def strip(parts, gap=12, h=None):
    """parts: [(image, label)] side by side, labels over them"""
    parts = [(p, l) for p, l in parts if p is not None]
    if not parts:
        return
    hh = max(p.height for p, _ in parts) if h is None else h
    im = Image.new("RGB", (W, hh + 30), BG)
    d = ImageDraw.Draw(im)
    x = 16
    for p, label in parts:
        im.paste(p, (x, 28))
        d.text((x, 4), label, font=F2, fill=(225, 228, 235))
        x += p.width + gap
    rows.append(im)


def top(run, who):
    """the top row at 1280x960, 1:1: the lives and coins (left), the stars and the weapon (right)"""
    s = img(run, "top_" + who)
    if s is None:
        return None
    a, b = s.crop((40, 36, 520, 150)), s.crop((1040, 36, 1250, 150))
    out = Image.new("RGB", (a.width + 14 + b.width, a.height), BG)
    out.paste(a, (0, 0))
    out.paste(b, (a.width + 14, 0))
    return out


section("Lives heads beside the coin and star - new, 1280x960, 1:1 (left GLideN64, right Glide64mk2)")
for c in CHARS:
    strip([(top("new_gliden64", c), c.capitalize() + " - GLideN64"), (top("new_glide64", c), c.capitalize() + " - Glide64mk2")])

section("Old (master) vs new - GLideN64 1280x960, 1:1")
for c in CHARS:
    strip([(top("old_gliden64", c), c.capitalize() + " - old"), (top("new_gliden64", c), c.capitalize() + " - new")])


def meter(run, name):
    s = img(run, name)
    return s.crop((470, 20, 810, 380)) if s is not None else None


section("Power meter - 1280x960, 1:1: full (8), half (4), 1 (red pulse, two moments), popping up after a hit")
for run, label in (("new_gliden64", "GLideN64"), ("new_glide64", "Glide64mk2")):
    strip([(meter(run, "meter_full_mario"), "8 - " + label), (meter(run, "meter_half_mario"), "4 - " + label),
           (meter(run, "meter_one_a_mario"), "1 (pulse) - " + label), (meter(run, "meter_one_b_mario"), "1 (pulse) - " + label)])
strip([(meter("old_gliden64", "meter_half_mario"), "old (stock) 4 - GLideN64"),
       (meter("new_gliden64", "meter_half_mario"), "new 4 - GLideN64"),
       (meter("new_gliden64", "meter_pop_mario"), "new, popping up after a hit"),
       (meter("old_gliden64", "meter_pop_mario"), "old, popping up after a hit")])

section("Native 320x240 (Glide64mk2), shown 2x nearest")
nat = []
for c in CHARS:
    s = img("new_native", "top_" + c)
    if s is not None:
        nat.append((s.crop((0, 0, 320, 50)).resize((640, 100), Image.NEAREST), c.capitalize()))
strip(nat[:2])
strip(nat[2:])
nm = [(img("new_native", n + "_mario"), n) for n in ("meter_full", "meter_half", "meter_one_a")]
strip([(s.crop((100, 0, 220, 90)).resize((240, 180), Image.NEAREST), "meter " + n.split("_")[1]) for s, n in nm if s is not None]
      + [(img("new_native", "coins_0").resize((480, 360), Image.NEAREST) if img("new_native", "coins_0") else None,
          "in game, 320x240")])

section("Coins (Shoggoth's: Kaze Emanuar's Peach's Fury frames) - GLideN64 1280x960")
c0 = img("new_gliden64", "coins_0")
if c0 is not None:
    strip([(c0.crop((330, 420, 930, 670)), "a red and a yellow coin, 1:1"),
           (c0.resize((640, 480), Image.LANCZOS), "in game (shown half size)")])
    strip([(img("new_gliden64", "coins_%d" % k).crop((330, 420, 930, 670)).resize((270, 113), Image.LANCZOS),
            "frame +%d" % k) for k in range(6) if img("new_gliden64", "coins_%d" % k) is not None], gap=8)
oc = img("old_gliden64", "coins_0")
if oc is not None:
    strip([(oc.crop((330, 420, 930, 670)), "old (stock) coins, 1:1"), (c0.crop((330, 420, 930, 670)) if c0 else None, "new, 1:1")])

H = sum(r.height for r in rows)
sheet = Image.new("RGB", (W, H), BG)
y = 0
for r in rows:
    sheet.paste(r, (0, y))
    y += r.height
sheet.save(dst, quality=92)
print("wrote", dst, sheet.size)
