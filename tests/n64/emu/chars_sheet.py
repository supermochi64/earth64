#!/usr/bin/env python3
"""Contact sheets of the characters from chars_play.py's shots (docs/CHARACTERS.md): per character idle front / side /
back, walk, run, jump, punch, the face close-up (select screen), the HUD head (the icon at 4x and the HUD's corner
in the game), the triple / long jump, the ledge grab, the car; and one of the select screen (each character chosen).
   python3 tests/n64/emu/chars_sheet.py [PLAYDIR=out/chars/play] [SCENE=stephansplatz] [OUT=out/chars]
-> OUT/sheet_<id>.png, OUT/sheet_select.png"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..", "..")
play = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "out", "chars", "play")
scene = sys.argv[2] if len(sys.argv) > 2 else "stephansplatz"
out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, "out", "chars")
CHARS = ["mario", "dario", "trump", "elon"]
TW, TH = 320, 240
font = ImageFont.truetype(os.path.join(ROOT, "tools", "hud_fonts", "Fredoka.ttf"), 18)
big = ImageFont.truetype(os.path.join(ROOT, "tools", "hud_fonts", "Fredoka.ttf"), 30)


def tile(path, crop=None):
    if not os.path.exists(path):
        im = Image.new("RGB", (TW, TH), (40, 40, 40))
        ImageDraw.Draw(im).text((10, 110), "(no shot)", fill=(200, 200, 200), font=font)
        return im
    im = Image.open(path).convert("RGB")
    if crop:
        im = im.crop(crop).resize((TW, TH), Image.NEAREST)
    return im.resize((TW, TH), Image.LANCZOS)


def hud_head(c, d):
    """the icon (32x32 RGBA16 from the build) at 4x next to the HUD's corner in the game"""
    im = Image.new("RGB", (TW, TH), (24, 24, 32))
    icon = os.path.join(out, "icon_%s.png" % c)
    if os.path.exists(icon):
        ic = Image.open(icon).convert("RGBA").resize((128, 128), Image.NEAREST)
        im.paste(ic, (10, 56), ic)
    else:
        ImageDraw.Draw(im).text((14, 110), "Mario's own\nglyph", fill=(220, 220, 220), font=font)
    hud = os.path.join(d, "hud.png")
    if os.path.exists(hud):
        corner = Image.open(hud).convert("RGB").crop((20, 8, 120, 58)).resize((160, 80), Image.NEAREST)
        im.paste(corner, (150, 80))
    return im


def sheet(c):
    d = os.path.join(play, "%s_%s" % (scene, c))
    cells = [("idle front", tile(os.path.join(d, "front.png"))), ("idle side", tile(os.path.join(d, "side.png"))),
             ("idle back", tile(os.path.join(d, "back.png"))), ("face close-up", tile(os.path.join(d, "face.png"))),
             ("walk", tile(os.path.join(d, "walk.png"))), ("run", tile(os.path.join(d, "run.png"))),
             ("jump", tile(os.path.join(d, "jump.png"))), ("punch", tile(os.path.join(d, "punch.png"))),
             ("triple jump", tile(os.path.join(d, "triple.png"))), ("long jump", tile(os.path.join(d, "long_jump.png"))),
             ("ledge grab", tile(os.path.join(d, "ledge.png"))), ("HUD head", hud_head(c, d)),
             ("car", tile(os.path.join(d, "car.png"))), ("select", tile(os.path.join(d, "select.png"))),
             ("select close", tile(os.path.join(d, "select_close.png")))]
    # (swimming from another map of the same run when this one has no water)
    import glob
    swims = [os.path.join(d, "swim.png")] + sorted(glob.glob(os.path.join(play, "*_%s" % c, "swim.png")))
    swim = next((p for p in swims if os.path.exists(p)), None)
    if swim:
        cells.append(("swim (%s)" % os.path.basename(os.path.dirname(swim)).rsplit("_", 1)[0], tile(swim)))
    cols, rows = 4, (len(cells) + 3) // 4
    W = Image.new("RGB", (cols * TW, 44 + rows * (TH + 22)), (16, 16, 20))
    dr = ImageDraw.Draw(W)
    dr.text((10, 4), "%s  (%s)" % (c.upper(), scene), fill=(255, 220, 90), font=big)
    for i, (label, im) in enumerate(cells):
        x, y = (i % cols) * TW, 44 + (i // cols) * (TH + 22)
        W.paste(im, (x, y + 22))
        dr.text((x + 6, y + 1), label, fill=(230, 230, 230), font=font)
    p = os.path.join(out, "sheet_%s.png" % c)
    W.save(p)
    return p


def select_sheet():
    cells = []
    for c in CHARS:
        d = os.path.join(play, "%s_%s" % (scene, c))
        cells.append(("cursor on %s" % c, tile(os.path.join(d, "select.png"))))
    for c in CHARS:
        d = os.path.join(play, "%s_%s" % (scene, c))
        cells.append(("%s close" % c, tile(os.path.join(d, "select_close.png"))))
    W = Image.new("RGB", (4 * TW, 44 + 2 * (TH + 22)), (16, 16, 20))
    dr = ImageDraw.Draw(W)
    dr.text((10, 4), "CHARACTER SELECT", fill=(255, 220, 90), font=big)
    for i, (label, im) in enumerate(cells):
        x, y = (i % 4) * TW, 44 + (i // 4) * (TH + 22)
        W.paste(im, (x, y + 22))
        dr.text((x + 6, y + 1), label, fill=(230, 230, 230), font=font)
    p = os.path.join(out, "sheet_select.png")
    W.save(p)
    return p


if __name__ == "__main__":
    for c in CHARS:
        print(sheet(c))
    print(select_sheet())
