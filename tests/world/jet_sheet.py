#!/usr/bin/env python3
"""The jet's contact sheet: tests/world/jet_shots.py's shots of the new jet in a grid, the old plane's beside them.
   python3 tests/world/jet_sheet.py NEW_DIR OLD_DIR OUT.png [--title TEXT]"""
import json
import os
import sys

from PIL import Image, ImageDraw

new, old, out = sys.argv[1], sys.argv[2], sys.argv[3]
title = sys.argv[sys.argv.index("--title") + 1] if "--title" in sys.argv else "the jet (left 3 columns) and the old plane (right column)"
TW, TH = 480, 360
LABEL = {
    "parked_front34": "parked, 3/4 front", "parked_side": "parked, side", "parked_top": "parked, top",
    "parked_rear_exhaust": "rear, engine run up", "parked_front_low": "parked, front low", "takeoff": "take-off",
    "climb_out": "climb-out (chase)", "chase_cruise": "flying, chase view", "bank": "banking", "cockpit": "cockpit view",
    "afterburner": "afterburner", "flying_front34": "flying, 3/4 front", "low_over_city": "low over the city", "controls": "stick right + back (controls)",
}


def load(d):
    j = json.load(open(os.path.join(d, "shots.json")))
    return [(s["name"], os.path.join(d, s["png"])) for s in j["shots"] if os.path.exists(os.path.join(d, s["png"]))]


def tile(path, label, tag):
    im = Image.open(path).convert("RGB").resize((TW, TH), Image.LANCZOS)
    dr = ImageDraw.Draw(im)
    dr.rectangle((0, 0, TW, 18), fill=(0, 0, 0))
    dr.text((6, 3), "%s  %s" % (tag, label), fill=(255, 230, 90))
    return im


N = load(new)
O = dict(load(old))
pick_old = ["parked_front34", "parked_side", "chase_cruise", "bank", "cockpit"]
cols = 4
rows = max((len(N) + 2) // 3, len(pick_old))
sheet = Image.new("RGB", (cols * TW + 12, rows * TH + 30), (24, 24, 28))
ImageDraw.Draw(sheet).text((8, 8), title, fill=(255, 255, 255))
for i, (name, p) in enumerate(N):
    sheet.paste(tile(p, LABEL.get(name, name), "JET"), ((i % 3) * TW, 30 + (i // 3) * TH))
for r, name in enumerate(pick_old):
    if name in O:
        sheet.paste(tile(O[name], LABEL.get(name, name), "OLD"), (3 * TW + 12, 30 + r * TH))
sheet.save(out)
print(out, sheet.size)
