#!/usr/bin/env python3
"""The weapons' contact sheet from test_weapons.py's shots: a row per character (katana ready / cut / spin / dash,
shotgun ready / blast / pump / jump), then the HUD (each weapon, the switch, empty, reloading, aim) and the holsters.
usage: weapons_sheet.py SHOTS_DIR OUT.jpg [TITLE] [PEOPLE_SHOTS_DIR (weapons_people.py's: a row of the townspeople)]"""
import os
import sys
from PIL import Image, ImageDraw

src, dst = sys.argv[1], sys.argv[2]
title = sys.argv[3] if len(sys.argv) > 3 else ""
people = sys.argv[4] if len(sys.argv) > 4 else None
CHARS = ["mario", "dario", "trump", "elon"]
COLS = ["katana_ready", "katana_slash", "katana_spin", "katana_dash", "shotgun_ready", "shotgun_fire", "shotgun_pump", "shotgun_jump"]
rows = [[("%s_%s" % (c, k), "%s %s" % (c, k.replace("_", " "))) for k in COLS] for c in CHARS]
rows.append([(n, n.replace("_", " ")) for n in ("hud_fists", "hud_switch_mid", "hud_katana", "hud_shotgun", "hud_shotgun_empty",
                                                 "hud_shotgun_reloading", "aim_mode", "wall_holes")])
rows.append([(n, n.replace("_", " ")) for n in ("car_holstered", "plane_holstered", "water_holstered")])
if people and os.path.isdir(people):
    shots = sorted(f[:-4] for f in os.listdir(people) if f.endswith(".png"))
    rows.append([(os.path.abspath(os.path.join(people, n)), "town: " + n[3:].replace("_", " ")) for n in shots[:8]])
TW, TH, LAB = 400, 300, 18
sheet = Image.new("RGB", (TW * 8, (TH + LAB) * len(rows) + (30 if title else 0)), (24, 26, 32))
d = ImageDraw.Draw(sheet)
y0 = 0
if title:
    d.text((8, 8), title, fill=(255, 255, 255))
    y0 = 30
for r, row in enumerate(rows):
    for c, (name, label) in enumerate(row):
        p = name + ".png" if os.path.isabs(name) else os.path.join(src, name + ".png")
        x, y = c * TW, y0 + r * (TH + LAB)
        if os.path.exists(p):
            sheet.paste(Image.open(p).convert("RGB").resize((TW, TH), Image.LANCZOS), (x, y + LAB))
        d.text((x + 4, y + 3), label, fill=(230, 230, 230))
sheet.save(dst, quality=88)
print("wrote", dst, sheet.size)

# the split views for review (WEAPONS_VIEWS=DIR): the katana's columns, the shotgun's, then the HUD / holster /
# town rows -- DIR/weapons_view_{1_katana,2_shotgun,3_hud_holster_town}.png
views = os.environ.get("WEAPONS_VIEWS")
if views:
    def grid(rws, path):
        img = Image.new("RGB", (TW * max(len(r) for r in rws), (TH + LAB) * len(rws)), (24, 26, 32))
        dd = ImageDraw.Draw(img)
        for r, row in enumerate(rws):
            for c, (name, label) in enumerate(row):
                p = name + ".png" if os.path.isabs(name) else os.path.join(src, name + ".png")
                if os.path.exists(p):
                    img.paste(Image.open(p).convert("RGB").resize((TW, TH), Image.LANCZOS), (c * TW, r * (TH + LAB) + LAB))
                dd.text((c * TW + 4, r * (TH + LAB) + 3), label, fill=(230, 230, 230))
        img.save(path)
        print("wrote", path, img.size)
    grid([r[:4] for r in rows[:4]], os.path.join(views, "weapons_view_1_katana.png"))
    grid([r[4:] for r in rows[:4]], os.path.join(views, "weapons_view_2_shotgun.png"))
    grid(rows[4:], os.path.join(views, "weapons_view_3_hud_holster_town.png"))
