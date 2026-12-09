#!/usr/bin/env python3
"""A quick software render of the jet's model (base/tools/plane_model.mjs --json), to judge the shape between builds:
vertex colours x the panel texture, z-buffered, the translucent lists blended over, the moving parts placed by their
hinges (neutral) as e64_plane.c's geo layout does. Not the N64 (no fog, no AA): only for the look of the mesh.
   node base/tools/plane_model.mjs --json out/jet/jet.json
   python3 base/tools/jet_preview.py out/jet/jet.json out/jet/preview.png [--flame 1] [--old OLD_JSON]"""
import json
import math
import sys

import numpy as np
from PIL import Image, ImageDraw

src = json.load(open(sys.argv[1]))
OUT = sys.argv[2]
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
FLAME = float(arg("--flame", "1"))
NOZ = float(arg("--noz", "0"))          # lift nozzles: degrees down
W, H = [int(v) for v in arg("--size", "480x360").split("x")]
tex = np.array(src["tex"], dtype=np.float32).reshape(32, 32) / 15.0
hg = src["hinges"]


def rz(p, deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.stack([p[..., 0] * c - p[..., 1] * s, p[..., 0] * s + p[..., 1] * c, p[..., 2]], -1)


def rx(p, deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.stack([p[..., 0], p[..., 1] * c - p[..., 2] * s, p[..., 1] * s + p[..., 2] * c], -1)


def place(part, v):
    """the geo layout's nodes: local part coordinates -> the model's"""
    v = np.asarray(v, dtype=np.float32)
    if part in ("stab_l", "stab_r"):
        return v + hg["STAB"]
    if part == "rud":
        out = []
        for side in (1, -1):
            out.append(rz(v, -side * hg["CANT"]) + [side * hg["RUD"][0], hg["RUD"][1], hg["RUD"][2]])
        return out
    if part == "ail":
        return [rz(v, -side * hg["ANH"]) * [1, 1, 1] + [side * hg["AIL"][0], hg["AIL"][1], hg["AIL"][2]] for side in (1, -1)]
    if part == "nozf":
        return rx(v, NOZ) + hg["NOZ_F"]
    if part == "nozr":
        return rx(v, NOZ) + hg["NOZ_R"]
    if part == "flame":
        return v * [1, 1, FLAME] + hg["FLAME"]
    return v


SKIP = {"lod", "cold", "mid", "mid2"}
if "--mid" in sys.argv:             # (the chase view's model: mid + mid2 for the body, gear up)
    SKIP = {"lod", "cold", "body", "gear"}
tris = []
for t in src["tris"]:
    part = t["part"].replace("e64_plane_", "").replace("_dl", "")
    if part in SKIP or (part == "flame" and FLAME <= 0):
        continue
    if "--lod" in sys.argv and part not in ("lod", "gear", "glass"):
        continue
    pl = place(part, t["v"])
    for v in (pl if isinstance(pl, list) else [pl]):
        tris.append((v, np.array(t["c"], dtype=np.float32), np.array(t["uv"], dtype=np.float32), t["xlu"], t["tex"]))
if "--lod" in sys.argv:
    for t in src["tris"]:
        if t["part"] == "e64_plane_lod_dl":
            tris.append((np.array(t["v"], dtype=np.float32), np.array(t["c"], dtype=np.float32), np.array(t["uv"], dtype=np.float32), False, False))


def look(eye, at, fov=40):
    eye, at = np.array(eye, float), np.array(at, float)
    f = at - eye
    f /= np.linalg.norm(f)
    r = np.cross(f, [0, 1, 0])
    r /= np.linalg.norm(r)
    u = np.cross(r, f)
    return eye, r, u, f, 1.0 / math.tan(math.radians(fov) / 2)


def render(cam, bg=(150, 180, 210)):
    eye, r, u, f, k = cam
    img = np.zeros((H, W, 3), np.float32)
    img[:] = bg
    zb = np.full((H, W), np.inf, np.float32)
    xl = []

    def proj(v):
        d = v - eye
        x, y, z = d @ r, d @ u, d @ f
        return np.stack([W / 2 + x / z * k * H / 2, H / 2 - y / z * k * H / 2, z], -1)

    def raster(t, blend):
        v, c, uv, _, tx = t
        p = proj(v)
        if np.any(p[:, 2] < 10):
            return
        x0, x1 = int(max(0, np.floor(p[:, 0].min()))), int(min(W - 1, np.ceil(p[:, 0].max())))
        y0, y1 = int(max(0, np.floor(p[:, 1].min()))), int(min(H - 1, np.ceil(p[:, 1].max())))
        if x0 > x1 or y0 > y1:
            return
        ys, xs = np.mgrid[y0:y1 + 1, x0:x1 + 1].astype(np.float32) + 0.5
        (ax, ay), (bx, by), (cx, cy) = p[0, :2], p[1, :2], p[2, :2]
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-9:
            return
        w0 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
        w1 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
        w2 = 1 - w0 - w1
        m = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
        if not blend and den > 0:      # (back faces: the N64 culls the clockwise side; here y is down)
            return
        if not m.any():
            return
        iz = w0 / p[0, 2] + w1 / p[1, 2] + w2 / p[2, 2]
        z = 1 / iz
        sub = zb[y0:y1 + 1, x0:x1 + 1]
        m &= z < sub
        if not m.any():
            return
        pw = np.stack([w0 / p[0, 2], w1 / p[1, 2], w2 / p[2, 2]], -1) * z[..., None]
        col = pw @ c
        if tx:
            st = pw @ uv
            ti = tex[np.floor(st[..., 1]).astype(int) % 32, np.floor(st[..., 0]).astype(int) % 32]
            col[..., :3] *= ti[..., None]
        dst = img[y0:y1 + 1, x0:x1 + 1]
        if blend:
            a = (col[..., 3:4] / 255.0)
            dst[m] = dst[m] * (1 - a[m]) + col[..., :3][m] * a[m]
        else:
            dst[m] = col[..., :3][m]
            sub[m] = z[m]

    for t in tris:
        if t[3]:
            xl.append(t)
        else:
            raster(t, False)
    xl.sort(key=lambda t: -np.linalg.norm(t[0].mean(0) - eye))
    for t in xl:
        raster(t, True)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


C = [0, 150, 40]
views = [
    ("front 3/4", look([1050, 420, 1150], C)), ("side", look([1700, 170, 40], C, 38)), ("top", look([0, 1900, -60], [0, 150, -40], 40)),
    ("rear 3/4", look([-900, 380, -1250], C)), ("front low", look([-500, 60, 1300], C)), ("chase", look([0, 520, -1500], [0, 180, 200], 44)),
]
if "--views" in sys.argv:
    want = arg("--views", "").split(",")
    views = [v for v in views if v[0].split()[0] in want]
tiles = []
for name, cam in views:
    im = render(cam)
    ImageDraw.Draw(im).text((6, 6), name, fill=(255, 255, 0))
    tiles.append(im)
cols = 3
sheet = Image.new("RGB", (W * cols, H * ((len(tiles) + cols - 1) // cols)))
for i, t in enumerate(tiles):
    sheet.paste(t, ((i % cols) * W, (i // cols) * H))
sheet.save(OUT)
print(OUT, len(tris), "triangles drawn")
