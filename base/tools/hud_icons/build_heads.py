#!/usr/bin/env python3
"""The lives counter's heads (e64_hud.c counters): the picked pictures in heads/art (generated offline; Mario's is the
Shoggoth World hack's head, ported as is) -> 63 x 63 RGBA32 pictures in 2 x 2 tiles of 32 x 32 (neighbours share a
column / row: e64_hud.c hud_picture_tiles draws each from texel centre 0.5 to 31.5, no seams):

  base/src/earth64/e64_chardata_hudheads.c   the texels, ROM only (sm64.ld segment e64icons, after the weapon icons):
                                             4 heads x 16 KB in E64CharId order; the game DMAs only the current one
  base/src/earth64/model/hud_heads.inc.c     each head's ink box (texels), included by e64_hud.c

Keying as the Shoggoth head's (tools/shoggoth/hud_icons.py there): the flat green out (or the picture's own alpha), the green
spill made neutral, specks dropped (only the head's own blob stays), cropped to the ink, centred, scaled down on
premultiplied colour (no dark or green halo), a 2-texel dark outline grown round it like the coin's and the star's,
then the edge colour bled into the clear texels (bilinear filtering pulls no black in).

    python3 base/tools/hud_icons/build_heads.py [preview.png]
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from build_icons import bleed  # noqa: E402

ART = os.path.join(HERE, "heads", "art")
SRC = os.path.join(HERE, "..", "..", "src", "earth64")
OUT_DATA = os.path.join(SRC, "e64_chardata_hudheads.c")
OUT_INC = os.path.join(SRC, "model", "hud_heads.inc.c")
# E64CharId order (e64_chars.h): the picture each head is cut from (heads/art/<pick>.png)
PICKS = [("mario", "mario"), ("dario", "dario_1"), ("trump", "trump_1"), ("elon", "elon_2")]
N, T, STEP = 63, 32, 31          # the picture's texels a side (2 tiles of 32 sharing one column), a tile, its step
MARGIN = 3                       # clear texels round the ink before the outline grows into them
OUTLINE = (42, 20, 4)            # the outline's colour (hudkit.c's coin / star outline)


def key(path):
    """-> float RGBA (straight alpha 0..1): the picture's own alpha, else the flat green keyed out"""
    im = Image.open(path)
    a = np.asarray(im.convert("RGBA")).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    if im.mode == "RGBA" and (a[..., 3] < 8).mean() > 0.05:
        alpha = np.clip(a[..., 3] / 250.0, 0, 1)
    else:
        spill = g - np.maximum(r, b)
        alpha = np.clip(1.0 - (spill - 40.0) / 120.0, 0.0, 1.0)
    g = np.where(g > np.maximum(r, b) + 12.0, np.maximum(r, b) + 12.0, g)      # (green spill made neutral)
    # only the head's own blob: specks of noise round it go
    lab, n = ndimage.label(ndimage.binary_dilation(alpha > 0.3, iterations=3))
    if n > 1:
        sizes = ndimage.sum(np.ones_like(alpha), lab, range(1, n + 1))
        alpha = np.where(lab == 1 + int(np.argmax(sizes)), alpha, 0.0)
    return np.dstack([r, g, b, alpha * 255.0]).clip(0, 255).astype(np.uint8)


def fit(rgba):
    a = rgba[..., 3]
    ys, xs = np.nonzero(a > 24)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    side = max(x1 - x0, y1 - y0)
    sq = np.zeros((side, side, 4), np.float32)
    ox, oy = (side - (x1 - x0)) // 2, (side - (y1 - y0)) // 2
    sq[oy:oy + y1 - y0, ox:ox + x1 - x0] = rgba[y0:y1, x0:x1]
    sq[..., :3] *= sq[..., 3:4] / 255.0                                     # premultiplied: no halo
    inner = N - 2 * MARGIN
    small = np.stack([np.asarray(Image.fromarray(sq[..., c].clip(0, 255).astype(np.uint8)).resize(
        (inner, inner), Image.LANCZOS), np.float32) for c in range(4)], -1)
    out = np.zeros((N, N, 4), np.float32)
    out[MARGIN:MARGIN + inner, MARGIN:MARGIN + inner] = small.clip(0, 255)
    return out                                                              # premultiplied, 0..255


def outline(pre):
    """a dark outline 2 texels wide round the ink, under it (premultiplied in, straight float 0..1 out)"""
    a = Image.fromarray(pre[..., 3].astype(np.uint8))
    grown = np.asarray(a.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255.0
    fa = pre[..., 3] / 255.0
    col = pre[..., :3] / 255.0 + (1.0 - fa)[..., None] * grown[..., None] * (np.array(OUTLINE, np.float32) / 255.0)
    al = fa + (1.0 - fa) * grown
    rgb = np.where(al[..., None] > 1e-3, col / np.maximum(al[..., None], 1e-3), 0.0)
    return np.dstack([np.clip(rgb, 0, 1), np.clip(al, 0, 1)])


def head(path):
    img = outline(fit(key(path)))
    al = img[..., 3]
    img[..., :3] = bleed(img[..., :3], al > 0.25)
    ys, xs = np.nonzero(al > 0.25)
    return img, (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)


def tiles(img):
    q = np.round(np.clip(img, 0, 1) * 255).astype(np.uint32)
    out = []
    for j in range(2):
        for i in range(2):
            t = np.zeros((T, T, 4), np.uint32)
            part = q[STEP * j:STEP * j + T, STEP * i:STEP * i + T]
            t[:part.shape[0], :part.shape[1]] = part
            out.append(((t[..., 0] << 24) | (t[..., 1] << 16) | (t[..., 2] << 8) | t[..., 3]).flatten())
    return out


def main():
    preview = sys.argv[1] if len(sys.argv) > 1 else None
    gen = "// Generated by base/tools/hud_icons/build_heads.py from heads/art (%s) -- do not edit.\n" % \
        ", ".join(p for _, p in PICKS)
    data = [gen + "// The lives counter's heads (e64_hud.c): 63 x 63 RGBA32 in 2 x 2 tiles of 32 x 32, E64CharId order,"
            " in ROM only\n// (sm64.ld segment e64icons): the game DMAs the current character's 16 KB into a buffer.",
            "#include <ultra64.h>", "#include \"macros.h\"", "",
            "ALIGNED16 const u32 e64HudHeads[%d][4][32 * 32] = {" % len(PICKS)]
    inc = [gen + "// (included by e64_hud.c: the heads' tiles are in ROM, e64_chardata_hudheads.c)",
           "extern const u32 e64HudHeads[%d][4][32 * 32];" % len(PICKS),
           "#define HEAD_COUNT %d" % len(PICKS),
           "// each head's ink box in texels: x0, y0, x1, y1 (the outline included)",
           "static const s16 sHeadInk[HEAD_COUNT][4] = {"]
    prev = []
    for cid, pick in PICKS:
        img, ink = head(os.path.join(ART, pick + ".png"))
        data.append("    {   // %s (%s)" % (cid, pick))
        for t in tiles(img):
            data.append("        {")
            for i in range(0, len(t), 8):
                data.append("            " + ", ".join("0x%08X" % x for x in t[i:i + 8]) + ",")
            data.append("        },")
        data.append("    },")
        inc.append("    { %d, %d, %d, %d },   // %s" % (ink + (cid,)))
        prev.append(img)
        print("%s (%s): ink %s" % (cid, pick, ink))
    data.append("};")
    inc.append("};")
    open(OUT_DATA, "w").write("\n".join(data) + "\n")
    open(OUT_INC, "w").write("\n".join(inc) + "\n")
    print("wrote", os.path.normpath(OUT_DATA), os.path.normpath(OUT_INC))
    if preview:     # each head over a mid grey and a sky blue, 4x nearest (the texels) and at 20 px (the HUD's size)
        sheet = Image.new("RGB", (len(prev) * 280, 300), (40, 44, 52))
        for i, p in enumerate(prev):
            im = Image.fromarray(np.round(p * 255).astype(np.uint8), "RGBA")
            for k, bg in enumerate([(120, 124, 132), (110, 170, 230)]):
                tile = Image.new("RGB", (126, 126), bg)
                big = im.resize((126, 126), Image.NEAREST)
                tile.paste(big, (0, 0), big)
                sheet.paste(tile, (i * 280 + k * 136, 8))
                t2 = Image.new("RGB", (40, 40), bg)
                sm = im.resize((20, 20), Image.BILINEAR)
                t2.paste(sm, (10, 10), sm)
                sheet.paste(t2, (i * 280 + k * 136, 150))
        sheet.save(preview)


if __name__ == "__main__":
    main()
