#!/usr/bin/env python3
"""The coins' review sheet: Earth 64's coins (yellow, red, blue) beside the source frames and Shoggoth's.

   python3 tests/base/coins_sheet_compose.py COINS_DIR SHOGGOTH_DIR SOURCE_FRAMES_DIR OUT.jpg

COINS_DIR: tests/base/coins_sheets.sh's output (new_gliden64/, new_glide64/, new_native/: close_00.png,
phase_00..15.png with every coin forced to that frame (gE64CoinForce), ingame.png). SHOGGOTH_DIR: the same shots from
the Shoggoth ROM (phase_KK shows its frame KK + 1). SOURCE_FRAMES_DIR: sm64-master actors/coin (coin_turn_00..15)."""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

COINS, SHOG, SRC, OUT = sys.argv[1:5]
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "..", "..", "tools", "hud_fonts", "Fredoka.ttf")
BG, FG, DIM = (24, 24, 30), (240, 240, 240), (170, 170, 180)
CELL, LABEL_W, PAD = 110, 190, 16

# the coins' boxes in the 1280 x 960 shots (x, y, w, h): close_00 / phase_00 is the close-up, phase_01..15 the wider
# view (coins_sheet.py moves the camera back for the turn)
E64_BOX = {"yellow": (960, 400, 300, 300), "red": (490, 400, 300, 300), "blue": (10, 300, 360, 360)}
E64_FAR = {"yellow": (697, 417, 260, 260), "red": (323, 403, 260, 260), "blue": (125, 311, 140, 140)}
SHOG_BOX = {"yellow": (370, 470, 220, 220), "red": (690, 470, 220, 220)}


def font(size):
    try:
        f = ImageFont.truetype(FONT, size)
        f.set_variation_by_name("Bold")
        return f
    except (OSError, ValueError):
        return ImageFont.load_default()


def crop(path, box, size):
    x, y, w, h = box
    return Image.open(path).convert("RGB").crop((x, y, x + w, y + h)).resize((size, size), Image.LANCZOS)


def source(k, size):
    im = Image.open(os.path.join(SRC, "coin_turn_%02d.ia8.png" % k)).convert("RGBA")
    bg = Image.new("RGBA", im.size, (32, 64, 32, 255))
    return Image.alpha_composite(bg, im).convert("RGB").resize((size, size), Image.LANCZOS)


rows = []      # (label, image)

# 1: the three coins 1:1
g = os.path.join(COINS, "new_gliden64")
rows.append(("Earth 64 coins, 1:1 (GLideN64 1280x960)",
             Image.open(os.path.join(g, "close_00.png")).convert("RGB").crop((0, 300, 1280, 720))))

# 2: one turn, every frame
turn_rows = [("source frame", lambda k: source(k, CELL))]
turn_rows += [("Shoggoth %s" % c, (lambda c: lambda k: crop(os.path.join(SHOG, "phase_%02d.png" % ((k - 1) % 16)),
                                                            SHOG_BOX[c], CELL))(c)) for c in ("yellow", "red")]
turn_rows += [("Earth 64 %s" % c, (lambda c: lambda k: crop(os.path.join(g, "phase_%02d.png" % k),
                                                            (E64_FAR if k else E64_BOX)[c], CELL))(c)) for c in ("yellow", "red", "blue")]
grid = Image.new("RGB", (LABEL_W + 16 * CELL, len(turn_rows) * (CELL + 6) + 28), BG)
d = ImageDraw.Draw(grid)
for k in range(16):
    d.text((LABEL_W + k * CELL + CELL // 2 - 8, 4), "%d" % k, font=font(18), fill=DIM)
for r, (name, get) in enumerate(turn_rows):
    y = 28 + r * (CELL + 6)
    d.text((8, y + CELL // 2 - 12), name, font=font(20), fill=FG)
    for k in range(16):
        grid.paste(get(k), (LABEL_W + k * CELL, y))
rows.append(("One turn: all 16 frames (every coin forced to the frame), source vs Shoggoth vs Earth 64", grid))

# 3: in game, Earth 64 and Shoggoth (half size)
ig = Image.new("RGB", (1280 + PAD, 480), BG)
ig.paste(Image.open(os.path.join(g, "ingame.png")).convert("RGB").resize((640, 480), Image.LANCZOS), (0, 0))
ig.paste(Image.open(os.path.join(SHOG, "ingame.png")).convert("RGB").resize((640, 480), Image.LANCZOS), (640 + PAD, 0))
rows.append(("In game, half size: Earth 64 (left), Shoggoth (right)", ig))

# 4: the other plugin and the native picture
other = Image.new("RGB", (1280 + PAD, 420), BG)
gl = os.path.join(COINS, "new_glide64", "close_00.png")
if os.path.exists(gl):
    other.paste(Image.open(gl).convert("RGB").crop((0, 300, 1280, 720)).resize((640, 210), Image.LANCZOS), (0, 0))
nat = os.path.join(COINS, "new_native", "close_00.png")
if os.path.exists(nat):
    im = Image.open(nat).convert("RGB")
    other.paste(im.resize((im.width * 2, im.height * 2), Image.NEAREST).crop((0, 0, 640, 420)), (640 + PAD, 0))
rows.append(("Glide64mk2 1280x960 (left, half size); native 320x240 shown 2x nearest (right)", other))

W = max(im.width for _, im in rows) + 2 * PAD
H = sum(im.height + 44 for _, im in rows) + PAD
sheet = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(sheet)
y = PAD
for label, im in rows:
    d.text((PAD, y), label, font=font(26), fill=(255, 210, 80))
    y += 38
    sheet.paste(im, (PAD, y))
    y += im.height + 6
sheet.save(OUT, quality=90)
print("wrote", OUT, sheet.size)
