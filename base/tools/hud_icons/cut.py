"""Keys the picked painted pictures (art/<pick>.png, flat #00FF00 ground) into clean RGBA icons: soft key + green
despill, cropped to the ink, 4 px pad. Writes fist.png, katana.png, shotgun.png (full-res keyed) for the texture step.

    python3 base/tools/hud_icons/cut.py
"""
import os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PICKS = {"fist": "fist_2", "katana": "katana_2", "shotgun": "shotgun_2"}


def key(im):
    a = np.asarray(im.convert("RGB")).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    gness = g - np.maximum(r, b)                      # how green a pixel is
    alpha = np.clip(1.0 - (gness - 40.0) / 120.0, 0, 1)  # <40: opaque, >160: gone
    g2 = np.minimum(g, np.maximum(r, b) + 10)         # despill the fringe
    out = np.dstack([r, np.where(gness > 0, g2, g), b, alpha * 255]).clip(0, 255).astype(np.uint8)
    img = Image.fromarray(out, "RGBA")
    bb = img.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    img = img.crop(bb)
    pad = Image.new("RGBA", (img.width + 8, img.height + 8), (0, 0, 0, 0))
    pad.paste(img, (4, 4))
    return pad


if __name__ == "__main__":
    for name, pick in PICKS.items():
        k = key(Image.open(os.path.join(HERE, "art", pick + ".png")))
        k.save(os.path.join(HERE, name + ".png"))
        print(name, pick, k.size)
