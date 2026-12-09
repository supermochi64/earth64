#!/usr/bin/env python3
"""The island door's review sheet from door_film.py's runs (one per video plugin): the way in and the way out, eight
moments each, picked from door.json (the leaves' state per frame), a row per plugin.

    python3 tests/base/door_sheet.py OUT.jpg NAME=DIR [NAME=DIR ...]     (e.g. GLideN64=out/tests/door_sheet/gliden64)
"""
import json
import os
import sys

from PIL import Image, ImageDraw

W, H = 400, 300


def first(rows, cond, start=0):
    return next((i for i in range(start, len(rows)) if cond(rows[i])), None)


def moments(d):
    j = json.load(open(os.path.join(d, "door.json")))
    a, b = j["in"], j["out"]          # [doorState, doorOpen]
    o = first(a, lambda r: r[1] > 0) or 0
    go = first(a, lambda r: r[0] == 4) or len(a) - 1
    ins = [("shut", 0), ("parting", o + 4), ("opening", first(a, lambda r: r[1] >= 0.4) or o),
           ("open", first(a, lambda r: r[1] >= 0.999) or o), ("at the door", max(go - 6, 0)), ("in", go),
           ("into the dark", min(go + 6, len(a) - 1)), ("fade", min(go + 12, len(a) - 1))]
    s9 = first(b, lambda r: r[0] == 9) or 0
    s10 = first(b, lambda r: r[0] == 10) or s9
    s1 = first(b, lambda r: r[0] == 1, s10) or len(b) - 1
    outs = [("fade in", s9 + 6), ("in the dark", s9 + 14), ("walks out", max(s10 - 6, s9)), ("clear: shutting", s10),
            ("closing", first(b, lambda r: r[1] <= 0.6, s10) or s10), ("closing", first(b, lambda r: r[1] <= 0.25, s10) or s10),
            ("shut", s1), ("after", len(b) - 1)]
    return [("in", n, min(i, len(a) - 1), a) for n, i in ins], [("out", n, min(i, len(b) - 1), b) for n, i in outs]


def row(d, picks, title):
    im = Image.new("RGB", (W * len(picks), H + 22), (16, 16, 20))
    dr = ImageDraw.Draw(im)
    for k, (seg, name, i, rows) in enumerate(picks):
        p = os.path.join(d, seg, "%05d.png" % i)
        if os.path.exists(p):
            im.paste(Image.open(p).convert("RGB").resize((W, H), Image.LANCZOS), (k * W, 22))
        dr.text((k * W + 6, 5), "%s %s: f%d, state %d, open %.2f" % (title if k == 0 else "", name, i, rows[i][0], rows[i][1]),
                fill=(235, 235, 235))
    return im


out = sys.argv[1]
runs = [a.split("=", 1) for a in sys.argv[2:]]
rows = []
for seg in (0, 1):
    for name, d in runs:
        rows.append(row(d, moments(d)[seg], "%s %s" % (name, "IN" if seg == 0 else "OUT")))
sheet = Image.new("RGB", (rows[0].width, sum(r.height for r in rows)), (0, 0, 0))
y = 0
for r in rows:
    sheet.paste(r, (0, y))
    y += r.height
sheet.save(out, quality=88)
print("wrote", out, sheet.size)
