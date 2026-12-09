#!/usr/bin/env python3
"""The temple's review sheet from a TEMPLE_SHEET=1 run of test_temple.py (GLideN64, M64_RES=1280x960):
  row 1  Moloch's pit, the demon lair: wide, the shackled skeletons, a gibbet / hung skeleton, a flesh mound + its pool
  row 2  blood: foes hit in the wing (bursts), the splatter they leave, Moloch's molten blood
  row 3  the wing after its fight: the corridor's floor, the bedrooms (beds clean)
  row 4  subtitles: an area name, a hint, the tapes reward, one over the boss plate
usage: temple_sheet.py SHOTS_DIR OUT.jpg [ROWS_JSON]
  ROWS_JSON: [[["shot name", "label"], ...], ...] to pick other shots; a subtitle may be named "sub:<text start>"
  (looked up in SHOTS_DIR/subtitles.json)"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

src, dst = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "..", "..", "tools", "hud_fonts", "Arimo.ttf")
ROWS = [
    [("s_pit_wide", "the pit: wide"), ("s_pit_skel", "skeletons shackled to the wall"),
     ("s_pit_gibbet", "a gibbet cage, hung skeletons"), ("s_pit_flesh", "a flesh mound, its blood pool")],
    [("s_wing_hit_0_b", "a foe hit: blood burst"), ("s_wing_hit_1_b", "a foe hit: blood burst"),
     ("4_wing_shotgun_done", "splatter: floor, wall, pools"), ("s_pit_molten_0_b", "Moloch hit: molten blood")],
    [("s_wing_hall_w", "the wing after the fight"), ("s_wing_room1n", "a bedroom: the bed clean"),
     ("s_wing_coins", "a downed foe's coins"), ("s_pit_molten_1_c", "molten splats glowing on the floor")],
    [("sub:The surveillance", "subtitle: an area name"), ("sub:The floor sounds", "subtitle: a hint"),
     ("sub:You found", "subtitle: the tapes reward"), ("sub:Moloch is enraged", "subtitle over the boss plate")],
]
if len(sys.argv) > 3:
    ROWS = json.load(open(sys.argv[3]))
subs = {}
if os.path.exists(os.path.join(src, "subtitles.json")):
    subs = json.load(open(os.path.join(src, "subtitles.json")))


def find(name):
    if name.startswith("sub:"):
        name = next((k for k, t in sorted(subs.items()) if t.startswith(name[4:])), None)
        if name is None:
            return None
    p = os.path.join(src, name + ".png")
    return p if os.path.exists(p) else None


TW, TH, LAB, PAD = 640, 480, 30, 6
cols = max(len(r) for r in ROWS)
W, Hh = cols * (TW + PAD) + PAD, len(ROWS) * (TH + LAB + PAD) + PAD + 44
sheet = Image.new("RGB", (W, Hh), (18, 18, 22))
d = ImageDraw.Draw(sheet)
f1 = ImageFont.truetype(FONT, 22)
f0 = ImageFont.truetype(FONT, 18)
d.text((PAD + 4, 10), os.environ.get("SHEET_TITLE", "Earth 64: the LSJ temple -- the lair, the blood, the subtitles") + " (in game, GLideN64 1280x960)",
       font=f1, fill=(240, 240, 240))
missing = []
for r, row in enumerate(ROWS):
    for c, (name, label) in enumerate(row):
        x, y = PAD + c * (TW + PAD), 44 + PAD + r * (TH + LAB + PAD)
        p = find(name)
        if p:
            sheet.paste(Image.open(p).convert("RGB").resize((TW, TH), Image.LANCZOS), (x, y + LAB))
        else:
            missing.append(name)
            d.rectangle((x, y + LAB, x + TW - 1, y + LAB + TH - 1), outline=(120, 40, 40))
        d.text((x + 2, y + 5), label, font=f0, fill=(225, 225, 225))
sheet.save(dst, quality=90)
print("wrote", dst, sheet.size, "missing:", missing)
