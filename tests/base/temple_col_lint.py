#!/usr/bin/env python3
"""Offline collision lint for two temple rooms, the lodge (area 1) and the surveillance wing (area 3): no emulator,
the generated C read as text. Catches "fall out of the world", "holes in the floor", "walk through a wall" and
"floating / sunk props" with SM64's own surface rules:

  a triangle is a floor when its normal y > 0.01, a ceiling when < -0.01, else a wall; a floor's height at (x, z)
  is the plane's, the point inside its xz projection (edges inclusive, find_floor's test); a wall reaches 5 units
  past its top and bottom and pushes Mario out along its normal when he is within 50 units of its plane -- so a
  wall facing away from where Mario can stand pulls him through it.

Inputs (all generated): base/src/earth64/temple/t_lodge.inc.c, t_wing.inc.c (t_*_col), t_layout.h (the anchors),
base/src/earth64/e64t_rooms.c (the areas' objects), the designs' bounds from base/tools/temple/lodge.mjs, wing.mjs.

Checks, per room:
  1 floor     a 25-unit grid over the design's footprint: every sample has a floor, none more than 300 below 0,
              except in the lodge's altar hole, which must have NO floor near 0 and a floor far below it
  2 contain   flood fill from the entry (walking: up 100 a step; jumping: up 250), a step blocked by a wall in the
              body's band (feet +30..+150) or a ceiling < 160 over the floor; reachable samples must stay in the
              design (+40) and never reach an edge with no floor at all
  3 walls     rays from the design rectangles' centre lines in four directions hit a wall before leaving the
              design (+2 m); and no wall faces away from reachable floor (walk-through)
  4 anchors   T_LODGE_* / T_WING_* and the areas' objects: on a floor (within 5), the entry over one (its drop
              reported), the CCTV cameras within 60 of a wall, the altar over the hole with floor round it
  5 tris      degenerate / duplicate / double-sided triangles, near-threshold normals, ceilings at floor level

usage: temple_col_lint.py [--verbose]     prints PASS/FAIL lines and "RESULT PASS|FAIL"; exit 0 on PASS
"""
import json
import math
import os
import re
import sys
from collections import defaultdict, deque

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEMPLE = os.path.join(ROOT, "base", "src", "earth64", "temple")
TOOLS = os.path.join(ROOT, "base", "tools", "temple")
ROOMS_C = os.path.join(ROOT, "base", "src", "earth64", "e64t_rooms.c")
VERBOSE = "--verbose" in sys.argv

STEP = 25.0            # the sampling grid
OFF = 12.5             # (grid points between the 25-unit lines the geometry sits on)
WALL_BUF = 5.0         # SM64's SURFACE_VERTICAL_BUFFER: walls reach 5 past their ends
BAND = (30.0, 60.0, 100.0, 150.0)   # body heights over the feet where walls stop a step
# where Mario cannot stand: a wall this near at feet + band (SM64 pushes him to 24 at +30, to 50 at +60; less slack
# for the grid's 25-unit steps, so a gap narrower than ~70 stays shut and a 30-unit riser does not stop the flood)
STAND = ((30.0, 12.0), (60.0, 35.0), (100.0, 35.0), (150.0, 35.0))
PUSH = 50.0            # SM64's wall radius at y + 60
MARIO_H = 160.0        # the ceiling clearance he needs
DEEP = -300.0          # a floor lower than this is a fall out of the room
MARGIN_LEAK = 40.0     # reachable samples must stay this close to the design
MARGIN_RAY = 200.0     # rays must hit a wall within the design + 2 m
UNITS = 100.0          # 1 m


class Result:
    def __init__(self):
        self.checks = []

    def check(self, what, ok, detail=""):
        self.checks.append(bool(ok))
        print("%s %s %s" % ("PASS" if ok else "FAIL", what, detail), flush=True)
        return ok

    def info(self, what, detail):
        print("INFO %s %s" % (what, detail), flush=True)

    def ok(self):
        return all(self.checks)


res = Result()


# ---------------------------------------------------------------------------------------------------- parsing
def parse_col(path, name):
    """(verts, tris): tris = [(i0, i1, i2, type)] in file order. Macros or raw numbers."""
    txt = open(path).read()
    m = re.search(r"Collision\s+%s\s*\[\s*\]\s*=\s*\{(.*?)\};" % re.escape(name), txt, re.S)
    if not m:
        raise SystemExit("no %s in %s" % (name, path))
    body = re.sub(r"/\*.*?\*/|//[^\n]*", "", m.group(1), flags=re.S)
    toks = re.findall(r"(COL_\w+)\s*\(([^)]*)\)", body)
    if toks:
        verts, tris, ttype = [], [], None
        for mac, args in toks:
            a = [int(x, 0) for x in args.replace(" ", "").split(",") if x]
            if mac == "COL_VERTEX":
                verts.append(tuple(a))
            elif mac == "COL_TRI_INIT":
                ttype = a[0]
            elif mac in ("COL_TRI", "COL_TRI_SPECIAL"):
                tris.append((a[0], a[1], a[2], ttype))
            elif mac in ("COL_TRI_STOP", "COL_END", "COL_SPECIAL_INIT", "COL_WATER_BOX_INIT"):
                if mac != "COL_TRI_STOP":
                    break
        return verts, tris
    # raw numbers: TERRAIN_LOAD_VERTICES (0x0040), n, xyz..., then per type: type, n, tris..., 0x0041 stop
    nums = [int(x, 0) for x in re.findall(r"-?(?:0x[0-9a-fA-F]+|\d+)", body)]
    k = 0
    if nums[k] != 0x40:
        raise SystemExit("unknown collision format in %s" % path)
    n = nums[k + 1]
    k += 2
    verts = [tuple(nums[k + 3 * i:k + 3 * i + 3]) for i in range(n)]
    k += 3 * n
    tris = []
    while k < len(nums) and nums[k] not in (0x41, 0x42, 0x43, 0x44):
        t, cnt = nums[k], nums[k + 1]
        k += 2
        per = 4 if t in (0x04, 0x0E, 0x24, 0x25, 0x27, 0x2C, 0x2D) else 3
        for i in range(cnt):
            a = nums[k:k + 3]
            tris.append((a[0], a[1], a[2], t))
            k += per
    return verts, tris


def parse_layout():
    vals = {}
    for m in re.finditer(r"#define\s+(T_\w+)\s+(-?(?:0x[0-9a-fA-F]+|\d+))", open(os.path.join(TEMPLE, "t_layout.h")).read()):
        vals[m.group(1)] = int(m.group(2), 0)
    return vals


def js_const(path, name):
    txt = open(path).read()
    m = re.search(r"export\s+const\s+%s\s*=\s*(\{.*?\});" % name, txt)
    s = re.sub(r"([{,]\s*)([A-Za-z_]\w*)\s*:", r'\1"\2":', m.group(1))
    return json.loads(s)


def split_args(s):
    out, depth, cur = [], 0, ""
    for ch in s:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    out.append(cur.strip())
    return out


def area_objects(index, layout):
    """The OBJECT()s of AREA(index) in e64t_rooms.c: [(model, (x, y, z), behaviour)], positions evaluated."""
    txt = open(ROOMS_C).read()
    m = re.search(r"AREA\(\s*/\*index\*/\s*%d\s*,(.*?)END_AREA\(\)" % index, txt, re.S)
    objs = []
    if not m:
        return objs
    for om in re.finditer(r"\bOBJECT\((.*?)\),?\s*(?://[^\n]*)?\n", m.group(1), re.S):
        a = split_args(om.group(1))
        if len(a) < 9:
            continue

        def ev(e):
            e2 = re.sub(r"\bT_\w+\b", lambda mm: str(layout[mm.group(0)]), e)
            if not re.fullmatch(r"[-+*/() 0-9x]+", e2):
                return None
            return eval(e2, {"__builtins__": {}})
        p = tuple(ev(x) for x in a[1:4])
        if None in p:
            continue
        objs.append((a[0], p, a[8]))
    return objs


# ---------------------------------------------------------------------------------------------------- geometry
class Surf:
    __slots__ = ("i", "v", "n", "d", "kind", "ymin", "ymax", "type", "idx")


def make_surfs(verts, tris):
    surfs, degenerate = [], []
    for k, (a, b, c, t) in enumerate(tris):
        v1, v2, v3 = verts[a], verts[b], verts[c]
        # (surface_load.c: n = (v2 - v1) x (v3 - v2))
        nx = (v2[1] - v1[1]) * (v3[2] - v2[2]) - (v2[2] - v1[2]) * (v3[1] - v2[1])
        ny = (v2[2] - v1[2]) * (v3[0] - v2[0]) - (v2[0] - v1[0]) * (v3[2] - v2[2])
        nz = (v2[0] - v1[0]) * (v3[1] - v2[1]) - (v2[1] - v1[1]) * (v3[0] - v2[0])
        mag = math.sqrt(nx * nx + ny * ny + nz * nz)
        if mag < 1.0:   # (|n| = twice the area: < 0.5 unit^2 is a sliver; SM64 itself drops |n| < 0.0001)
            degenerate.append(k)
            if mag < 0.0001:
                continue
        s = Surf()
        s.i, s.v, s.type, s.idx = (a, b, c), (v1, v2, v3), t, k
        s.n = (nx / mag, ny / mag, nz / mag)
        s.d = -(s.n[0] * v1[0] + s.n[1] * v1[1] + s.n[2] * v1[2])
        s.kind = "floor" if s.n[1] > 0.01 else "ceil" if s.n[1] < -0.01 else "wall"
        s.ymin, s.ymax = min(v1[1], v2[1], v3[1]), max(v1[1], v2[1], v3[1])
        surfs.append(s)
    return surfs, degenerate


def in_floor(s, x, z):
    (x1, _, z1), (x2, _, z2), (x3, _, z3) = s.v
    e = -1e-6
    return ((z1 - z) * (x2 - x1) - (x1 - x) * (z2 - z1) >= e and (z2 - z) * (x3 - x2) - (x2 - x) * (z3 - z2) >= e
            and (z3 - z) * (x1 - x3) - (x3 - x) * (z1 - z3) >= e)


def in_ceil(s, x, z):
    (x1, _, z1), (x2, _, z2), (x3, _, z3) = s.v
    e = 1e-6
    return ((z1 - z) * (x2 - x1) - (x1 - x) * (z2 - z1) <= e and (z2 - z) * (x3 - x2) - (x2 - x) * (z3 - z2) <= e
            and (z3 - z) * (x1 - x3) - (x3 - x) * (z1 - z3) <= e)


def plane_y(s, x, z):
    return -(s.n[0] * x + s.n[2] * z + s.d) / s.n[1]


def seg_dist(px, pz, a, b):
    ax, az = a
    bx, bz = b
    dx, dz = bx - ax, bz - az
    L2 = dx * dx + dz * dz
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / L2))
    qx, qz = ax + dx * t, az + dz * t
    return math.hypot(px - qx, pz - qz)


def seg_inside(px, pz, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    L2 = dx * dx + dz * dz
    if L2 == 0:
        return False
    t = ((px - a[0]) * dx + (pz - a[1]) * dz) / L2
    return 0.0 < t < 1.0


def seg_cross(p, q, a, b):
    """t in [0, 1] along p->q where it meets segment a-b (touching counts), or None."""
    rx, rz = q[0] - p[0], q[1] - p[1]
    sx, sz = b[0] - a[0], b[1] - a[1]
    den = rx * sz - rz * sx
    if abs(den) < 1e-9:
        return None
    qpx, qpz = a[0] - p[0], a[1] - p[1]
    t = (qpx * sz - qpz * sx) / den
    u = (qpx * rz - qpz * rx) / den
    if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
        return t
    return None


class Col:
    """A room's static collision with the queries the checks need (spatial hashes, cached wall slices)."""
    CELL = 100.0

    def __init__(self, verts, tris):
        self.verts, self.tris = verts, tris
        self.surfs, self.degenerate = make_surfs(verts, tris)
        self.floors = [s for s in self.surfs if s.kind == "floor"]
        self.ceils = [s for s in self.surfs if s.kind == "ceil"]
        self.walls = [s for s in self.surfs if s.kind == "wall"]
        self.fh, self.ch = self._hash(self.floors), self._hash(self.ceils)
        self.slices = {}
        self.floor_cache = {}

    def _cells(self, x0, z0, x1, z1):
        C = self.CELL
        for i in range(int(math.floor(x0 / C)), int(math.floor(x1 / C)) + 1):
            for j in range(int(math.floor(z0 / C)), int(math.floor(z1 / C)) + 1):
                yield (i, j)

    def _hash(self, ss):
        h = defaultdict(list)
        for s in ss:
            xs, zs = [v[0] for v in s.v], [v[2] for v in s.v]
            for c in self._cells(min(xs), min(zs), max(xs), max(zs)):
                h[c].append(s)
        return h

    def floors_at(self, x, z):
        """every floor height at (x, z), high to low"""
        key = (x, z)
        r = self.floor_cache.get(key)
        if r is None:
            c = (int(math.floor(x / self.CELL)), int(math.floor(z / self.CELL)))
            r = sorted({round(plane_y(s, x, z), 2) for s in self.fh.get(c, ()) if in_floor(s, x, z)}, reverse=True)
            self.floor_cache[key] = r
        return r

    def floor_below(self, x, z, cap):
        for y in self.floors_at(x, z):
            if y <= cap + 1e-6:
                return y
        return None

    def ceil_above(self, x, z, y):
        c = (int(math.floor(x / self.CELL)), int(math.floor(z / self.CELL)))
        best = None
        for s in self.ch.get(c, ()):
            if in_ceil(s, x, z):
                h = plane_y(s, x, z)
                if h > y + 1e-6 and (best is None or h < best):
                    best = h
        return best

    def slice_at(self, h):
        """the walls cut at height h: [(a, b, surf)] in xz, hashed by cell"""
        h = round(h, 2)
        r = self.slices.get(h)
        if r is not None:
            return r
        segs = []
        for s in self.walls:
            if h < s.ymin - WALL_BUF or h > s.ymax + WALL_BUF:
                continue
            hh = min(max(h, s.ymin), s.ymax)
            pts = []
            for k in range(3):
                p, q = s.v[k], s.v[(k + 1) % 3]
                if p[1] == q[1]:
                    if p[1] == hh:
                        pts += [(p[0], p[2]), (q[0], q[2])]
                    continue
                t = (hh - p[1]) / (q[1] - p[1])
                if -1e-9 <= t <= 1 + 1e-9:
                    pts.append((p[0] + (q[0] - p[0]) * t, p[2] + (q[2] - p[2]) * t))
            if len(pts) < 2:
                continue
            a, b, best = pts[0], pts[0], -1
            for i in range(len(pts)):
                for j in range(i + 1, len(pts)):
                    d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2
                    if d > best:
                        a, b, best = pts[i], pts[j], d
            segs.append((a, b, s))
        grid = defaultdict(list)
        for g in segs:
            (ax, az), (bx, bz) = g[0], g[1]
            for c in self._cells(min(ax, bx) - PUSH - 10, min(az, bz) - PUSH - 10, max(ax, bx) + PUSH + 10, max(az, bz) + PUSH + 10):
                grid[c].append(g)
        r = (segs, grid)
        self.slices[h] = r
        return r

    def near_walls(self, h, x, z):
        return self.slice_at(h)[1].get((int(math.floor(x / self.CELL)), int(math.floor(z / self.CELL))), ())

    def wall_dist(self, h, x, z):
        d = 1e9
        for a, b, _ in self.near_walls(h, x, z):
            d = min(d, seg_dist(x, z, a, b))
        return d

    def blocked(self, h, p, q):
        done = set()
        for g in list(self.near_walls(h, *p)) + list(self.near_walls(h, *q)):
            if id(g) in done:
                continue
            done.add(id(g))
            if seg_cross(p, q, g[0], g[1]) is not None:
                return True
        return False

    def ray(self, h, p, d, L):
        """distance along unit direction d from p to the first wall at height h (None: none within L)"""
        q = (p[0] + d[0] * L, p[1] + d[1] * L)
        best = None
        for a, b, _ in self.slice_at(h)[0]:
            t = seg_cross(p, q, a, b)
            if t is not None and t * L > 1e-6 and (best is None or t * L < best):
                best = t * L
        return best


# ---------------------------------------------------------------------------------------------------- the rooms
class Room:
    def __init__(self, name, colfile, colname, rects, hole, entry, area):
        self.name, self.rects, self.hole, self.entry, self.area = name, rects, hole, entry, area
        verts, tris = parse_col(os.path.join(TEMPLE, colfile), colname)
        self.col = Col(verts, tris)

    def inside(self, x, z, m=0.0):
        return any(r[0] - m < x < r[2] + m and r[1] - m < z < r[3] + m for r in self.rects)

    def in_hole(self, x, z):
        return self.hole is not None and abs(x) < self.hole and abs(z) < self.hole

    def bbox(self, m=0.0):
        return (min(r[0] for r in self.rects) - m, min(r[1] for r in self.rects) - m,
                max(r[2] for r in self.rects) + m, max(r[3] for r in self.rects) + m)

    def grid(self, m=0.0):
        x0, z0, x1, z1 = self.bbox(m)
        i0, i1 = int(math.floor((x0 - OFF) / STEP)), int(math.ceil((x1 - OFF) / STEP))
        j0, j1 = int(math.floor((z0 - OFF) / STEP)), int(math.ceil((z1 - OFF) / STEP))
        return i0, i1, j0, j1


def gx(i):
    return i * STEP + OFF


def clusters(points):
    """8-connected clusters of grid points (i, j, ...) -> [(count, x0, z0, x1, z1, sample)]"""
    pts = {(p[0], p[1]): p for p in points}
    seen, out = set(), []
    for k in pts:
        if k in seen:
            continue
        comp, dq = [], deque([k])
        seen.add(k)
        while dq:
            c = dq.popleft()
            comp.append(pts[c])
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    n = (c[0] + di, c[1] + dj)
                    if n in pts and n not in seen:
                        seen.add(n)
                        dq.append(n)
        xs, zs = [gx(p[0]) for p in comp], [gx(p[1]) for p in comp]
        out.append((len(comp), min(xs), min(zs), max(xs), max(zs), comp[0]))
    out.sort(key=lambda c: -c[0])
    return out


def fmt_clusters(cl, extra=None, n=6):
    parts = []
    for c in cl[:n]:
        s = "%d at x %.0f..%.0f z %.0f..%.0f" % (c[0], c[1], c[3], c[2], c[4])
        if extra:
            s += " " + extra(c[5])
        parts.append(s)
    if len(cl) > n:
        parts.append("(+%d more)" % (len(cl) - n))
    return "; ".join(parts)


# ---- 1 floor coverage
def check_floor(R):
    C = R.col
    i0, i1, j0, j1 = R.grid()
    holes, deep, hole_bad, hole_ok, n = [], [], [], 0, 0
    for i in range(i0, i1 + 1):
        for j in range(j0, j1 + 1):
            x, z = gx(i), gx(j)
            if not R.inside(x, z):
                continue
            n += 1
            y = C.floor_below(x, z, 400)
            if R.in_hole(x, z):
                if y is None or y > -150:
                    hole_bad.append((i, j, y))
                else:
                    hole_ok += 1
                continue
            if y is None:
                holes.append((i, j))
            elif y < DEEP:
                deep.append((i, j, y))
    res.check("%s floor coverage" % R.name, not holes,
              "%d samples, %d without any floor%s" % (n, len(holes), (": " + fmt_clusters(clusters(holes))) if holes else ""))
    res.check("%s floor depth" % R.name, not deep,
              "%d samples with a floor below %d%s" % (len(deep), DEEP, (": " + fmt_clusters(clusters(deep), lambda p: "y %.0f" % p[2])) if deep else ""))
    if R.hole is not None:
        res.check("%s hole has a floor far below and none near 0" % R.name, not hole_bad and hole_ok > 0,
                  "%d samples ok, %d bad%s" % (hole_ok, len(hole_bad), (": " + fmt_clusters(clusters(hole_bad), lambda p: "y %s" % p[2])) if hole_bad else ""))


# ---- 2 containment (flood fill)
def flood(R, step_up):
    C = R.col
    i0, i1, j0, j1 = R.grid(400)
    ex, ey, ez = R.entry
    si, sj = int(round((ex - OFF) / STEP)), int(round((ez - OFF) / STEP))
    sy = C.floor_below(gx(si), gx(sj), ey + 5)
    if sy is None:
        return None, [], []
    start = (si, sj, sy)
    seen, dq = {start}, deque([start])
    nofloor = set()
    while dq:
        i, j, ha = dq.popleft()
        pa = (gx(i), gx(j))
        for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            # (one grid step; when that lands too near a wall -- the edge of a bed, a desk -- a hop of 2 or 3 steps
            # over it: the stand test's radius is wider than the grid)
            for k in (1, 2, 3):
                ni, nj = i + di * k, j + dj * k
                if not (i0 <= ni <= i1 and j0 <= nj <= j1):
                    if k == 1:
                        nofloor.add((ni, nj, ha))   # (left the sampled region: a leak by any measure)
                    break
                pb = (gx(ni), gx(nj))
                hb = C.floor_below(pb[0], pb[1], ha + step_up)
                base = ha if hb is None else max(ha, hb)
                if any(C.blocked(base + b, pa, pb) for b in BAND):
                    break
                if hb is None:
                    if k == 1:
                        nofloor.add((ni, nj, ha))
                    break
                # (a fall -- into the altar's shaft -- lands wherever the walls push him: no stand test)
                if hb >= ha - 100 and any(C.wall_dist(hb + b, pb[0], pb[1]) < r for b, r in STAND):
                    continue
                ce = C.ceil_above(pb[0], pb[1], hb)
                if ce is not None and ce - hb < MARIO_H:
                    continue
                node = (ni, nj, hb)
                if node not in seen:
                    seen.add(node)
                    dq.append(node)
                break
    return seen, sorted(nofloor), start


def check_contain(R):
    out = {}
    for label, up in (("walk", 100.0), ("jump", 250.0)):
        seen, nofloor, start = flood(R, up)
        if seen is None:
            res.check("%s contain %s" % (R.name, label), False, "no floor under the entry %s" % (R.entry,))
            continue
        leaks = [p for p in seen if not R.inside(gx(p[0]), gx(p[1]), MARGIN_LEAK)]
        fell = [p for p in seen if p[2] < DEEP and not R.in_hole(gx(p[0]), gx(p[1]))]
        inhole = [p for p in seen if R.in_hole(gx(p[0]), gx(p[1]))]
        tops = sorted({round(p[2]) for p in seen})
        res.check("%s contain %s leaks" % (R.name, label), not leaks,
                  "%d reachable samples (floors %s) from (%.0f, %.0f, %.0f), %d outside the design%s"
                  % (len(seen), ",".join(str(t) for t in tops[:12]) + ("..." if len(tops) > 12 else ""),
                     gx(start[0]), start[2], gx(start[1]), len(leaks),
                     (": " + fmt_clusters(clusters(leaks), lambda p: "y %.0f" % p[2])) if leaks else ""))
        res.check("%s contain %s no-floor edges" % (R.name, label), not nofloor,
                  "%d reachable edges onto no floor%s" % (len(nofloor), (": " + fmt_clusters(clusters(nofloor), lambda p: "from y %.0f" % p[2])) if nofloor else ""))
        res.check("%s contain %s deep falls" % (R.name, label), not fell,
                  "%d reachable samples below %d outside the hole%s; %d in the hole"
                  % (len(fell), DEEP, (": " + fmt_clusters(clusters(fell))) if fell else "", len(inhole)))
        out[label] = seen
    return out.get("walk")


# ---- 3 walls: closed boundary, facing
def check_walls(R, reach):
    C = R.col
    gaps = []
    for (x0, z0, x1, z1) in R.rects:
        xc, zc = (x0 + x1) / 2, (z0 + z1) / 2
        origins = []
        x = x0 + OFF
        while x < x1:
            origins += [((x, zc), (0, 1)), ((x, zc), (0, -1))]
            x += STEP
        z = z0 + OFF
        while z < z1:
            origins += [((xc, z), (1, 0)), ((xc, z), (-1, 0))]
            z += STEP
        bx0, bz0, bx1, bz1 = R.bbox(MARGIN_RAY)
        L = max(bx1 - bx0, bz1 - bz0)
        for (p, d) in origins:
            # (the room's floor there, a step or a dais, not a shelf's top)
            fy = C.floor_below(p[0], p[1], 100)
            if fy is None:
                continue
            for b in (50.0, 150.0):
                t = C.ray(fy + b, p, d, L)
                lim = t if t is not None else L
                # the ray must stay inside the design (+2 m) up to the wall it hits
                k, out_at = 0.0, None
                while k <= lim:
                    qx, qz = p[0] + d[0] * k, p[1] + d[1] * k
                    if not R.inside(qx, qz, MARGIN_RAY):
                        out_at = (qx, qz)
                        break
                    k += STEP
                if t is None or out_at is not None:
                    gaps.append((p, d, fy + b, out_at))
    seen = set()
    rows = []
    for p, d, h, o in gaps:
        key = (d, round(p[0] if d[0] == 0 else p[1], -2), round(h))
        if key in seen:
            continue
        seen.add(key)
        rows.append("from (%.0f, %.0f) dir (%d, %d) at y %.0f leaves the design at %s" % (p[0], p[1], d[0], d[1], h, "(%.0f, %.0f)" % o if o else "never hits a wall"))
    res.check("%s walls closed" % R.name, not gaps, "%d rays escape%s" % (len(gaps), (": " + "; ".join(rows[:8])) if rows else ""))

    # facing: a wall within 50 of a reachable sample must face it (it pushes Mario to its front side)
    if not reach:
        return
    front, back = defaultdict(int), defaultdict(list)
    for (i, j, h) in reach:
        x, z = gx(i), gx(j)
        for b, rr in ((30.0, 24.0), (60.0, PUSH)):
            y = h + b
            for a, bb, s in C.near_walls(y, x, z):
                # (SM64 tests the point's projection inside the triangle: past the wall's end it does not count)
                if seg_dist(x, z, a, bb) > rr or not seg_inside(x, z, a, bb):
                    continue
                off = s.n[0] * x + s.n[1] * y + s.n[2] * z + s.d
                if off >= 0:
                    front[s.idx] += 1
                else:
                    back[s.idx].append((i, j, h))
    bad = [k for k in back if front.get(k, 0) == 0]
    bad_pts = [p for k in bad for p in back[k]]
    detail = "%d wall tris face away from reachable floor" % len(bad)
    if bad:
        descr = []
        for k in bad[:8]:
            s = next(s for s in C.walls if s.idx == k)
            xs, zs = [v[0] for v in s.v], [v[2] for v in s.v]
            descr.append("tri %d x %d..%d z %d..%d y %d..%d n (%.2f, %.2f) [%d samples behind]" % (
                k, min(xs), max(xs), min(zs), max(zs), s.ymin, s.ymax, s.n[0], s.n[2], len(back[k])))
        detail += ": " + "; ".join(descr) + ("; (+%d more)" % (len(bad) - 8) if len(bad) > 8 else "")
    both = [k for k in back if front.get(k, 0) > 0]
    res.check("%s walls face the room (no walk-through)" % R.name, not bad, detail)
    if both and VERBOSE:
        res.info("%s walls reachable from both sides" % R.name, "%d tris (thin walls)" % len(both))
    return bad_pts


# ---- 4 anchors and objects
def check_anchors(R, layout, prefix):
    C = R.col
    names = sorted({k[len(prefix):-2] for k in layout if k.startswith(prefix) and k.endswith("_X")})
    anchors = {n: (layout[prefix + n + "_X"], layout[prefix + n + "_Y"], layout[prefix + n + "_Z"]) for n in names}
    for n, (x, y, z) in anchors.items():
        what = "%s anchor %s (%d, %d, %d)" % (R.name, n, x, y, z)
        if n.startswith("CAM"):
            d = C.wall_dist(y, x, z)
            res.check(what + " wall-mounted", d <= 60, "%.0f from the nearest wall at y %d" % (d, y))
            continue
        if n == "ENTRY":
            fy = C.floor_below(x, z, y + 5)
            res.check(what + " over a floor", fy is not None and y - fy < 1150,
                      "floor %s, drop %s" % (fy, None if fy is None else "%.0f" % (y - fy)))
            continue
        if R.in_hole(x, z):
            # (the altar / the hole stand over the intended opening: the floor round it, the floor far below it)
            ring = [C.floor_below(x + sx * (R.hole + 13), z + sz * (R.hole + 13), y + 5) for sx in (-1, 0, 1) for sz in (-1, 0, 1) if sx or sz]
            below = C.floor_below(x, z, y + 5)
            ok = all(r is not None and abs(r - y) <= 5 for r in ring) and below is not None and below < DEEP
            res.check(what + " over the hole", ok, "floor round it %s, below it %s" % (sorted(set(ring), key=str), below))
            continue
        fy = C.floor_below(x, z, y + 5)
        res.check(what + " on the floor", fy is not None and abs(fy - y) <= 5,
                  "floor %s (%s)" % (fy, "ok" if fy is not None and abs(fy - y) <= 5 else
                                     "no floor" if fy is None else ("floating %.0f" % (y - fy) if y > fy else "sunk %.0f" % (fy - y))))
    # the area's other objects (not at an anchor)
    at = set(anchors.values())
    for model, (x, y, z), bhv in area_objects(R.area, layout):
        if model == "MODEL_NONE" or (x, y, z) in at:
            continue
        what = "%s object %s (%d, %d, %d)" % (R.name, model, x, y, z)
        if "Cctv" in bhv:
            d = C.wall_dist(y, x, z)
            res.check(what + " wall-mounted", d <= 60, "%.0f from the nearest wall" % d)
            continue
        fy = C.floor_below(x, z, y + 5)
        res.check(what + " on the floor", fy is not None and abs(fy - y) <= 5, "floor %s" % fy)


# ---- 5 triangle hygiene
def check_tris(R):
    C = R.col
    seen, dup, two = {}, 0, 0
    for k, (a, b, c, t) in enumerate(C.tris):
        rot = min((a, b, c), (b, c, a), (c, a, b))
        rev = min((a, c, b), (c, b, a), (b, a, c))
        if rot in seen:
            dup += 1
        elif rev in seen:
            two += 1
        seen[rot] = k
    near = [s for s in C.surfs if 0.01 < abs(s.n[1]) < 0.1]
    tilt = [s for s in C.surfs if 0 < abs(s.n[1]) <= 0.01]
    # a ceiling with less than Mario's height over the floor under it, or with none under it: a flipped floor
    flipped = []
    for s in C.ceils:
        cx = sum(v[0] for v in s.v) / 3
        cz = sum(v[2] for v in s.v) / 3
        cy = plane_y(s, cx, cz)
        if not R.inside(cx, cz):
            continue
        fy = C.floor_below(cx, cz, cy - 1)
        if fy is None or cy - fy < 20:
            flipped.append((s.idx, round(cx), round(cy), round(cz)))
    nf, nw, nc = len(C.floors), len(C.walls), len(C.ceils)
    res.check("%s tris clean" % R.name, not C.degenerate and dup == 0,
              "%d tris (%d floors, %d walls, %d ceilings), %d degenerate, %d duplicate, %d double-sided pairs"
              % (len(C.tris), nf, nw, nc, len(C.degenerate), dup, two))
    res.check("%s no flipped floors" % R.name, not flipped,
              "%d ceilings with no floor under them%s" % (len(flipped), (": " + ", ".join("tri %d at (%d, %d, %d)" % f for f in flipped[:8])) if flipped else ""))
    res.check("%s normals off the thresholds" % R.name, not near,
              "%d floors/ceilings steeper than 84 deg (|ny| 0.01..0.1), %d walls tilted under 0.6 deg%s"
              % (len(near), len(tilt), (": " + ", ".join("tri %d ny %.3f" % (s.idx, s.n[1]) for s in near[:8])) if near else ""))


# ---------------------------------------------------------------------------------------------------- main
def main():
    layout = parse_layout()
    U = UNITS
    L = js_const(os.path.join(TOOLS, "lodge.mjs"), "LODGE")
    D = js_const(os.path.join(TOOLS, "lodge.mjs"), "DOOR")
    W = js_const(os.path.join(TOOLS, "wing.mjs"), "WING")
    lodge_rects = [(L["x0"] * U, L["z0"] * U, L["x1"] * U, L["z1"] * U),
                   ((L["x0"] - D["nook"]) * U, (D["z0"] - 0.4) * U, L["x0"] * U, (D["z1"] + 0.4) * U)]   # the daylight nook
    zNb = W["z0"] - 0.2   # (wing.mjs: the north partition is 0.2 m thick)
    wing_rects = [(W["x0"] * U, W["z0"] * U, W["x1"] * U, W["z1"] * U),
                  (W["x1"] * U, -W["passW"] * U, (W["x1"] + W["pass"]) * U, W["passW"] * U)]
    for xc in W["rooms"]:
        wing_rects.append(((xc - W["roomW"] / 2) * U, (zNb - W["roomD"]) * U, (xc + W["roomW"] / 2) * U, zNb * U))
        wing_rects.append(((xc - W["door"]) * U, zNb * U, (xc + W["door"]) * U, W["z0"] * U))
    rooms = [
        (Room("lodge", "t_lodge.inc.c", "t_lodge_col", lodge_rects, L["hole"] * U,
              (layout["T_LODGE_ENTRY_X"], layout["T_LODGE_ENTRY_Y"], layout["T_LODGE_ENTRY_Z"]), 1), "T_LODGE_"),
        (Room("wing", "t_wing.inc.c", "t_wing_col", wing_rects, None,
              (layout["T_WING_ENTRY_X"], layout["T_WING_ENTRY_Y"], layout["T_WING_ENTRY_Z"]), 3), "T_WING_"),
    ]
    for R, prefix in rooms:
        print("---- %s: %d vertices, %d triangles" % (R.name, len(R.col.verts), len(R.col.tris)), flush=True)
        check_floor(R)
        reach = check_contain(R)
        check_walls(R, reach)
        check_anchors(R, layout, prefix)
        check_tris(R)
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
    return 0 if res.ok() else 1


if __name__ == "__main__":
    sys.exit(main())
