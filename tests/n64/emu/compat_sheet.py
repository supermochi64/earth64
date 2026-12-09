#!/usr/bin/env python3
"""The emulator-compatibility review sheet + table from tests/n64/emu/compat_matrix.sh's output.

   python3 tests/n64/emu/compat_sheet.py OUT_DIR [SHEET.jpg]

Columns: the configs (gliden64, glide64mk2, rice, gliden64_cpo1, angrylion_lle, + ares_* if present), rows: a
choice of views (spawn, lodge, party, wing, stair, pit, the fight, New York). Each cell: the shot, game fps / host VI/s.
Prints a markdown table: per config the temple and New York mean / min game fps, the slowest host speed, stalls."""
import glob
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1]
SHEET = sys.argv[2] if len(sys.argv) > 2 else os.path.join(OUT, "compat_sheet.jpg")
ORDER = ["gliden64", "glide64mk2", "rice", "gliden64_cpo1", "angrylion_lle", "ares"]
LABEL = {"gliden64": "GLideN64 (HLE)", "glide64mk2": "Glide64mk2 (HLE)", "rice": "Rice (HLE)",
         "gliden64_cpo1": "GLideN64, CountPerOp 1", "angrylion_lle": "angrylion + parallel-RSP (LLE)",
         "ares": "ares (accurate RSP + parallel-RDP)"}
ARES_NAME = {"spawn0": "door", "fight1": "pit_fight1"}   # (ares_temple_fps.py: LSJ ROM, starts at the door)
ROWS = ["spawn0", "lodge_in", "party_mid", "wing_mid", "stair_low", "pit_mid", "fight1", "nyc0", "nyc5"]
CW, CH, LW = 320, 240, 120
FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "tools", "hud_fonts", "Fredoka.ttf")


def font(n):
    try:
        return ImageFont.truetype(FONT, n)
    except OSError:
        return ImageFont.load_default()


def load(path):
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        return None


configs = [c for c in ORDER if os.path.exists(os.path.join(OUT, c + "_temple.json")) or os.path.exists(os.path.join(OUT, c + "_nyc.json"))]
data = {c: (load(os.path.join(OUT, c + "_temple.json")), load(os.path.join(OUT, c + "_nyc.json"))) for c in configs}

print("| emulator setup | temple mean / min fps | New York mean / min fps | slowest host speed (VI/s, 60 = real time) | problems |")
print("|---|---|---|---|---|")
for c in configs:
    t, n = data[c]
    probs = []
    if t is None:
        probs.append("temple: no result")
    else:
        probs += t.get("notes", [])
        if t.get("stalled"):
            probs.append("temple: emulator stalled")
    if n is None:
        probs.append("NYC: no result")
    hosts = [x["hostMin"] for x in (t, n) if x and x.get("hostMin")]
    print("| %s | %s | %s | %s | %s |" % (LABEL[c], "%.1f / %.1f" % (t["mean"], t["min"]) if t and t.get("views") else "-",
                                          "%.1f / %.1f" % (n["mean"], n["min"]) if n and n.get("views") else "-",
                                          "%.0f" % min(hosts) if hosts else "-", "; ".join(probs) or "none"))


def cell(c, row):
    t, n = data[c]
    if row.startswith("nyc"):
        k = int(row[3:])
        p = os.path.join(OUT, "%s_nyc_%d.png" % (c, k))
        v = n["views"][k] if n and len(n.get("views", [])) > k else None
    else:
        name = ARES_NAME.get(row, row) if c == "ares" else row
        v = next((x for x in (t or {}).get("views", []) if x["name"] == name), None)
        if v and c == "ares":
            v = dict(v, host=0, shot="ares_temple_%02d_%s.png" % (v["view"], name))
        p = os.path.join(OUT, v["shot"]) if v else ""
    im = Image.open(p).convert("RGB").resize((CW, CH), Image.LANCZOS) if p and os.path.exists(p) else Image.new("RGB", (CW, CH), (60, 0, 0))
    return im, (("%.1f fps · %d VI/s" % (v["fps"], v["host"]) if v.get("host") else "%.1f fps" % v["fps"]) if v else "missing")


W, H = LW + CW * len(configs), 40 + (CH + 26) * len(ROWS)
sheet = Image.new("RGB", (W, H), (22, 22, 28))
d = ImageDraw.Draw(sheet)
for j, c in enumerate(configs):
    d.text((LW + j * CW + 6, 10), LABEL[c], font=font(18), fill=(255, 210, 80))
for i, row in enumerate(ROWS):
    y = 40 + i * (CH + 26)
    d.text((6, y + CH // 2 - 10), row, font=font(18), fill=(230, 230, 230))
    for j, c in enumerate(configs):
        im, txt = cell(c, row)
        sheet.paste(im, (LW + j * CW, y))
        bad = txt == "missing" or float(txt.split()[0]) < 29.0 if txt != "missing" else True
        d.text((LW + j * CW + 6, y + CH + 3), txt, font=font(16), fill=(255, 110, 110) if bad else (180, 230, 180))
sheet.save(SHEET, quality=88)
print("wrote", SHEET, sheet.size)
