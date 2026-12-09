#!/usr/bin/env python3
"""Compose rendered tiles (meta.json: {"rows": [[{"file", "label"}, ...], ...]}) into one labelled contact sheet."""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

meta_file, out_file, title = sys.argv[1], sys.argv[2], sys.argv[3]
meta = json.load(open(meta_file))
base = os.path.dirname(meta_file)
rows = [[Image.open(os.path.join(base, t["file"])).convert("RGB") for t in r] for r in meta["rows"]]
labels = [[t.get("label", "") for t in r] for r in meta["rows"]]
pad, lab_h, title_h = 6, 18, 30
W = max(sum(im.width for im in r) + pad * (len(r) + 1) for r in rows)
H = title_h + sum(max(im.height for im in r) + lab_h + pad for r in rows) + pad
sheet = Image.new("RGB", (W, H), (28, 30, 36))
d = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("DejaVuSans.ttf", 13)
    tfont = ImageFont.truetype("DejaVuSans-Bold.ttf", 17)
except OSError:
    font = tfont = ImageFont.load_default()
d.text((pad, 6), title, fill=(240, 240, 240), font=tfont)
y = title_h
for r, labs in zip(rows, labels):
    x = pad
    for im, lab in zip(r, labs):
        sheet.paste(im, (x, y))
        d.text((x + 2, y + im.height + 2), lab, fill=(210, 210, 210), font=font)
        x += im.width + pad
    y += max(im.height for im in r) + lab_h + pad
sheet.save(out_file)
