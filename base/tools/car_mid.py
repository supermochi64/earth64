#!/usr/bin/env python3
"""The drivable car's mid model (performance): base/src/earth64/model/car_model.inc.c's body (+ the four wheels where
the geo layout puts them, standing still) simplified by quadric edge collapse (Garland-Heckbert: area-weighted face
planes per vertex, open borders and colour borders -- paint against trim, glass, lights -- held by extra planes, no
collapse that flips a face) -> base/src/earth64/model/car_mid.inc.c with e64_car_mid_vtx[] / e64_car_mid_dl[]. The
car's geo layout draws it between E64_CAR_MID and E64_CAR_LOD units from the camera (e64_car.c): there the full
model's ~1170 triangles cost ~1.5-2 ms of the RSP each in ares (Midtown 1:1 street views, Dec 2026). Each face keeps
its own corner colours (the model's light is baked per face).

Usage: car_mid.py [TARGET_TRIANGLES] [--check OUT_PREFIX]   (paths relative to base/; re-run when car_model.inc.c
changes). --check writes PPM renders of the full and the mid model side by side (320 x 240, 45 degrees, 12-26 m)."""
import heapq
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "src", "earth64", "model", "car_model.inc.c")
OUT = os.path.join(HERE, "..", "src", "earth64", "model", "car_mid.inc.c")
args = [a for k, a in enumerate(sys.argv[1:]) if not a.startswith("--") and (k == 0 or sys.argv[k] != "--check")]
TARGET = int(args[0]) if args else 560
SMALL_PART = 24          # (triangles: a part this small is kept as it is)
HARD_COL = 36            # (a colour step this big between two faces is a border: lights, trim, panel lines)
CHECK = sys.argv[sys.argv.index("--check") + 1] if "--check" in sys.argv else None
text = open(SRC).read()

VTX = re.compile(r"\{\{\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\},\s*\d+,\s*\{\s*(-?\d+),\s*(-?\d+)\},\s*\{(0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+)\}\}\}")


def vtx_array(name):
    m = re.search(r"Vtx " + name + r"\[\] = \{\n(.*?)^\};", text, re.S | re.M)
    return [(int(a), int(b), int(c), int(r, 16), int(g, 16), int(bb, 16)) for a, b, c, _, _, r, g, bb, _ in VTX.findall(m.group(1))]


def dl_tris(name, arrays):
    """Triangles of a display list as vertex tuples (follows gsSPVertex loads)."""
    m = re.search(r"Gfx " + name + r"\[\] = \{\n(.*?)^\};", text, re.S | re.M)
    buf = [None] * 32
    tris = []
    for line in m.group(1).splitlines():
        v = re.search(r"gsSPVertex\((\w+) \+ (\d+), (\d+), (\d+)\)", line) or re.search(r"gsSPVertex\((\w+), (\d+), (\d+)\)", line)
        if v:
            if len(v.groups()) == 4:
                arr, off, n, at = v.group(1), int(v.group(2)), int(v.group(3)), int(v.group(4))
            else:
                arr, off, n, at = v.group(1), 0, int(v.group(2)), int(v.group(3))
            src = arrays.setdefault(arr, vtx_array(arr))
            for k in range(n):
                buf[at + k] = src[off + k]
            continue
        t2 = re.search(r"gsSP2Triangles\((\d+), (\d+), (\d+), 0x0, (\d+), (\d+), (\d+), 0x0\)", line)
        if t2:
            a = [int(x) for x in t2.groups()]
            tris.append((buf[a[0]], buf[a[1]], buf[a[2]]))
            tris.append((buf[a[3]], buf[a[4]], buf[a[5]]))
            continue
        t1 = re.search(r"gsSP1Triangle\((\d+), (\d+), (\d+), 0x0\)", line)
        if t1:
            a = [int(x) for x in t1.groups()]
            tris.append((buf[a[0]], buf[a[1]], buf[a[2]]))
    return tris


arrays = {}
body = dl_tris("e64_car_body_dl_opaque", arrays)
wheel = dl_tris("e64_car_wheel_dl_opaque", arrays)
WHEELS = ((88, 36, 140, False), (-88, 36, 140, True), (88, 36, -150, False), (-88, 36, -150, True))
tris = list(body)
for tx, ty, tz, flip in WHEELS:
    for t in wheel:
        tris.append(tuple(((-x if flip else x) + tx, y + ty, (-z if flip else z) + tz, r, g, b) for x, y, z, r, g, b in t))
n_in = len(tris)

# ---------------------------------------------------------------- the mesh: positions welded, corner colours per face
pos, pid = [], {}
faces = []          # [ [v0, v1, v2], [c0, c1, c2] ]
for t in tris:
    ids = []
    for v in t:
        k = v[:3]
        if k not in pid:
            pid[k] = len(pos)
            pos.append([float(k[0]), float(k[1]), float(k[2])])
        ids.append(pid[k])
    if len(set(ids)) == 3:
        faces.append([ids, [v[3:] for v in t]])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def normal(ids):
    n = cross(sub(pos[ids[1]], pos[ids[0]]), sub(pos[ids[2]], pos[ids[0]]))
    l = math.sqrt(dot(n, n))
    return (n[0] / l, n[1] / l, n[2] / l, l) if l > 1e-9 else (0.0, 0.0, 0.0, 0.0)


def plane_q(n, p, w):
    a, b, c = n
    d = -dot(n, p)
    v = (a, b, c, d)
    return [w * v[i] * v[j] for i in range(4) for j in range(4)]


def addq(q, r):
    for i in range(16):
        q[i] += r[i]


def qerr(q, p):
    v = (p[0], p[1], p[2], 1.0)
    return sum(q[i * 4 + j] * v[i] * v[j] for i in range(4) for j in range(4))


def paint(c):
    r, g, b = c
    return r > g + 40 and r > b + 40 and abs(g - b) < 24


def fcol(f):
    c = f[1]
    return tuple(sum(x[k] for x in c) / 3 for k in range(3))


Q = [[0.0] * 16 for _ in pos]
vf = [set() for _ in pos]
for fi, f in enumerate(faces):
    n = normal(f[0])
    for v in f[0]:
        vf[v].add(fi)
    if n[3] == 0.0:
        continue
    q = plane_q(n[:3], pos[f[0][0]], n[3] * 0.5)
    for v in f[0]:
        addq(Q[v], q)
# borders: open edges and colour edges (paint / not paint, or far apart) get a plane through the edge, across the face
edges = {}
for fi, f in enumerate(faces):
    for k in range(3):
        a, b = f[0][k], f[0][(k + 1) % 3]
        edges.setdefault((min(a, b), max(a, b)), []).append(fi)
BORDER_W = 40.0
for (a, b), fs in edges.items():
    hard = len(fs) == 1
    if len(fs) == 2:
        c0, c1 = fcol(faces[fs[0]]), fcol(faces[fs[1]])
        hard = paint(c0) != paint(c1) or max(abs(c0[k] - c1[k]) for k in range(3)) > HARD_COL
    if not hard:
        continue
    e = sub(pos[b], pos[a])
    el = math.sqrt(dot(e, e))
    for fi in fs:
        n = normal(faces[fi][0])
        if n[3] == 0.0 or el == 0.0:
            continue
        m = cross(e, n[:3])
        ml = math.sqrt(dot(m, m))
        if ml < 1e-9:
            continue
        q = plane_q((m[0] / ml, m[1] / ml, m[2] / ml), pos[a], BORDER_W * el * el)
        addq(Q[a], q)
        addq(Q[b], q)

# the small parts (boxes of 12 triangles: seats, the windscreen's frame, mirrors, bumpers, exhausts) stay whole:
# collapsed they vanish (a frame bar is thin, cheap for the quadrics)
par = list(range(len(pos)))


def root(x):
    while par[x] != x:
        par[x] = par[par[x]]
        x = par[x]
    return x


for ids, _ in faces:
    for v in ids[1:]:
        par[root(v)] = root(ids[0])
comp_faces = {}
for ids, _ in faces:
    comp_faces[root(ids[0])] = comp_faces.get(root(ids[0]), 0) + 1
locked = [comp_faces[root(v)] <= SMALL_PART for v in range(len(pos))]

# ---------------------------------------------------------------- collapses
alive = [True] * len(faces)
gen = [0] * len(pos)
dead_v = [False] * len(pos)


def candidates(a, b):
    q = [Q[a][i] + Q[b][i] for i in range(16)]
    best = None
    for p in (pos[a], pos[b], [(pos[a][k] + pos[b][k]) / 2 for k in range(3)]):
        e = qerr(q, p)
        if best is None or e < best[0]:
            best = (e, p)
    return best


def flips(a, b, p):
    """moving a and b to p flips (or squashes) a face that stays"""
    for v in (a, b):
        for fi in vf[v]:
            if not alive[fi]:
                continue
            ids = faces[fi][0]
            if a in ids and b in ids:
                continue
            n0 = normal(ids)
            if n0[3] == 0.0:
                continue
            old = pos[v]
            pos[v] = p
            n1 = normal(ids)
            pos[v] = old
            if n1[3] == 0.0 or dot(n0[:3], n1[:3]) < 0.3:
                return True
    return False


heap = []


def push(a, b):
    e, p = candidates(a, b)
    heapq.heappush(heap, (e, a, b, gen[a], gen[b], p))


for (a, b) in edges:
    if not locked[a] and not locked[b]:
        push(a, b)
count = len(faces)
while count > TARGET and heap:
    e, a, b, ga, gb, p = heapq.heappop(heap)
    if dead_v[a] or dead_v[b] or gen[a] != ga or gen[b] != gb:
        continue
    if flips(a, b, p):
        continue
    # b into a
    pos[a] = list(p)
    addq(Q[a], Q[b])
    dead_v[b] = True
    for fi in list(vf[b]):
        if not alive[fi]:
            continue
        ids = faces[fi][0]
        if a in ids:
            alive[fi] = False
            count -= 1
            for v in ids:
                vf[v].discard(fi)
            continue
        ids[ids.index(b)] = a
        vf[a].add(fi)
    vf[b] = set()
    gen[a] += 1
    nb = set()
    for fi in vf[a]:
        for v in faces[fi][0]:
            if v != a:
                nb.add(v)
    for v in nb:
        if not locked[v]:
            push(min(a, v), max(a, v))

out_faces = [f for k, f in enumerate(faces) if alive[k]]

# ---------------------------------------------------------------- the display list (batches of <= 32 vertices)
# corner colours at one place within COL_TOL of each other become one vertex (their mean): fewer to load
COL_TOL = 10
groups = {}         # position -> [[sum r g b, n, members]]
corner_col = {}
for fi, (ids, cols) in enumerate(out_faces):
    for k, (v, c) in enumerate(zip(ids, cols)):
        gl = groups.setdefault(v, [])
        for gr in gl:
            m = [gr[0][j] / gr[1] for j in range(3)]
            if max(abs(m[j] - c[j]) for j in range(3)) <= COL_TOL:
                gr[0] = [gr[0][j] + c[j] for j in range(3)]
                gr[1] += 1
                gr[2].append((fi, k))
                break
        else:
            gl.append([list(c), 1, [(fi, k)]])
for v, gl in groups.items():
    for gr in gl:
        for fk in gr[2]:
            corner_col[fk] = tuple(round(gr[0][j] / gr[1]) for j in range(3))
verts, vid = [], {}
out_tris = []
for fi, (ids, cols) in enumerate(out_faces):
    t = []
    for k, v in enumerate(ids):
        c = corner_col[(fi, k)]
        key = (round(pos[v][0]), round(pos[v][1]), round(pos[v][2])) + tuple(c)
        if key not in vid:
            vid[key] = len(verts)
            verts.append(key)
        t.append(vid[key])
    out_tris.append(t)
# batches of <= 32 vertices, grown greedily: next the triangle that needs the fewest new vertices
def make_batches(idx):
    batches, left = [], list(idx)
    while left:
        cur, cur_tris = {}, []
        while True:
            best, bn = None, 4
            for k in left:
                n = sum(1 for i in set(out_tris[k]) if i not in cur)
                if n < bn and len(cur) + n <= 32:
                    best, bn = k, n
                    if n == 0:
                        break
            if best is None:
                break
            left.remove(best)
            for i in out_tris[best]:
                if i not in cur:
                    cur[i] = len(cur)
            cur_tris.append([cur[i] for i in out_tris[best]])
        batches.append((cur, cur_tris))
    return batches


def is_paint(v):
    r, g, b = verts[v][3:]
    return r > g + 40 and r > b + 40 and abs(g - b) < 24


# two lists: the faces with a paint-coloured corner (their vertices copied and recoloured per paint at run time,
# e64_car.c make_variant_of) and the rest (shared by every paint: no copy)
paint_tris = [k for k, t in enumerate(out_tris) if any(is_paint(v) for v in t)]
rest_tris = [k for k, t in enumerate(out_tris) if not any(is_paint(v) for v in t)]
lines = ["// Earth 64: the car's mid model (made by base/tools/car_mid.py from car_model.inc.c -- do not edit):",
         "// %d triangles stand in for %d between E64_CAR_MID and E64_CAR_LOD (quadric edge collapse): e64_car_mid_dl the"
         % (len(out_tris), n_in),
         "// painted faces (copied per paint), e64_car_mid_rest_dl the others.", ""]
total = 0
for name, idx in (("e64_car_mid", paint_tris), ("e64_car_mid_rest", rest_tris)):
    batches = make_batches(idx)
    lines.append("const Vtx %s_vtx[] = {" % name)
    for cur, _ in batches:
        for i in sorted(cur, key=lambda i: cur[i]):
            x, y, z, r, g, b = verts[i]
            lines.append("    {{{%6d, %6d, %6d}, 0, {0, 0}, {0x%02x, 0x%02x, 0x%02x, 0xff}}}," % (x, y, z, r, g, b))
    lines += ["};", "", "const Gfx %s_dl[] = {" % name,
              "    gsDPPipeSync(),",
              "    gsDPSetCycleType(G_CYC_2CYCLE),",
              "    gsDPSetRenderMode(G_RM_FOG_SHADE_A, G_RM_AA_ZB_OPA_SURF2),",
              "    gsSPSetGeometryMode(G_FOG),",
              "    gsSPClearGeometryMode(G_LIGHTING),",
              "    gsDPSetCombineLERP(0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED),"]
    at = 0
    for cur, bt in batches:
        lines.append("    gsSPVertex(%s_vtx + %d, %d, 0)," % (name, at, len(cur)))
        at += len(cur)
        for k in range(0, len(bt), 2):
            a = bt[k]
            if k + 1 < len(bt):
                b = bt[k + 1]
                lines.append("    gsSP2Triangles(%d, %d, %d, 0x0, %d, %d, %d, 0x0)," % (*a, *b))
            else:
                lines.append("    gsSP1Triangle(%d, %d, %d, 0x0)," % tuple(a))
    lines += ["    gsDPPipeSync(),", "    gsDPSetCycleType(G_CYC_1CYCLE),", "    gsDPSetRenderMode(G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2),",
              "    gsSPClearGeometryMode(G_FOG),", "    gsDPSetCombineMode(G_CC_SHADE, G_CC_SHADE),", "    gsSPSetGeometryMode(G_LIGHTING),",
              "    gsSPEndDisplayList(),", "};", ""]
    print("%s: %d triangles, %d vertices, %d batches" % (name, len(idx), at, len(batches)))
    total += at
open(OUT, "w").write("\n".join(lines))
print("mid car: %d -> %d triangles, %d vertices" % (n_in, len(out_tris), total))

# ---------------------------------------------------------------- --check: renders of both (software, z-buffer)
if CHECK:
    W, H = 320, 240

    def render(tl, dist, yaw, pitch=0.12):
        img = [[(140, 150, 165)] * W for _ in range(H)]
        zb = [[1e30] * W for _ in range(H)]
        f = (H / 2) / math.tan(math.radians(22.5))
        cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
        eye = (sy * cp * dist, 60 + sp * dist, cy * cp * dist)

        def proj(p):
            x, y, z = p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]
            # camera looks at (0, 60, 0)
            x, z = x * cy - z * sy, x * sy + z * cy
            y, z = y * cp + z * sp, -y * sp + z * cp
            z = -z
            return (W / 2 + x * f / z, H / 2 - y * f / z, z) if z > 1 else None
        for t in tl:
            ps = [proj(v[:3]) for v in t]
            if None in ps:
                continue
            (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = ps
            area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
            if area >= 0:      # (back faces: the N64's G_CULL_BACK)
                continue
            for yy in range(max(0, int(min(y0, y1, y2))), min(H, int(max(y0, y1, y2)) + 1)):
                for xx in range(max(0, int(min(x0, x1, x2))), min(W, int(max(x0, x1, x2)) + 1)):
                    px, py = xx + 0.5, yy + 0.5
                    w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area
                    w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area
                    w2 = 1 - w0 - w1
                    if w0 < 0 or w1 < 0 or w2 < 0:
                        continue
                    z = w0 * z0 + w1 * z1 + w2 * z2
                    if z < zb[yy][xx]:
                        zb[yy][xx] = z
                        img[yy][xx] = tuple(int(w0 * t[0][3 + k] + w1 * t[1][3 + k] + w2 * t[2][3 + k]) for k in range(3))
        return img
    def blue(tl):
        """the blue paint as e64_car.c make_variant_of makes it"""
        out = []
        for t in tl:
            vs = []
            for x, y, z, r, g, b in t:
                if r > g + 40 and r > b + 40 and g - b < 24 and b - g < 24:
                    k = (r - g) * 256 // (214 - 18)
                    h = r - 214 * k // 256
                    r, g, b = (max(0, min(255, c * k // 256 + h)) for c in (24, 74, 210))
                vs.append((x, y, z, r, g, b))
            out.append(tuple(vs))
        return out
    mid_tl = [tuple(tuple(verts[vi]) for vi in t) for t in out_tris]
    if "--blue" in sys.argv:
        tris, mid_tl = blue(tris), blue(mid_tl)
    for dist in (1200, 1800, 2500):
        for yaw in (0.6, 2.2, 3.14, 4.0):
            a, b = render(tris, dist, yaw), render(mid_tl, dist, yaw)
            fn = "%s_%d_%d.ppm" % (CHECK, dist, int(yaw * 10))
            with open(fn, "wb") as fo:
                fo.write(b"P6 %d %d 255\n" % (2 * W, H))
                for y in range(H):
                    fo.write(bytes(c for px in a[y] + b[y] for c in px))
    print("renders:", CHECK + "_*.ppm")
