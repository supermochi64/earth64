#!/usr/bin/env python3
"""Re-batches the drivable car's full body (base/src/earth64/model/car_model.inc.c: e64_car_body_vtx[] and
e64_car_body_dl_opaque[]) in place: the same triangles, in the same winding and colours, but each vertex stored once
per batch of <= 32 and the batches grown greedily (next the triangle that needs the fewest new vertices). The model
as extracted loaded ~1030 vertices for 852 triangles (690 distinct); every vertex loaded costs the RSP ~0.6-1 us in
ares and 16 bytes in each paint's copy (e64_car.c make_variant_of). Idempotent; run after extract_car_model.py.

Usage: car_batch.py   (paths relative to base/)"""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "src", "earth64", "model", "car_model.inc.c")
text = open(SRC).read()

VTX = re.compile(r"\{\{\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\},\s*(\d+),\s*\{\s*(-?\d+),\s*(-?\d+)\},\s*\{(0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+)\}\}\}")
vm = re.search(r"^const Vtx e64_car_body_vtx\[\] = \{\n(.*?)^\};\n", text, re.S | re.M)
src_v = [tuple(int(x, 0) for x in t) for t in VTX.findall(vm.group(1))]
dm = re.search(r"^const Gfx e64_car_body_dl_opaque\[\] = \{\n(.*?)^\};\n", text, re.S | re.M)
dl = dm.group(1).splitlines()

# the triangles (vertex tuples), the commands before the first load and after the last triangle
buf = [None] * 32
tris, head, tail, seen_geo = [], [], [], False
for line in dl:
    v = re.search(r"gsSPVertex\(e64_car_body_vtx \+ (\d+), (\d+), (\d+)\)", line)
    t2 = re.search(r"gsSP2Triangles\((\d+), (\d+), (\d+), 0x0, (\d+), (\d+), (\d+), 0x0\)", line)
    t1 = re.search(r"gsSP1Triangle\((\d+), (\d+), (\d+), 0x0\)", line)
    if v:
        off, n, at = int(v.group(1)), int(v.group(2)), int(v.group(3))
        for k in range(n):
            buf[at + k] = src_v[off + k]
        seen_geo = True
        tail = []
    elif t2:
        a = [int(x) for x in t2.groups()]
        tris += [(buf[a[0]], buf[a[1]], buf[a[2]]), (buf[a[3]], buf[a[4]], buf[a[5]])]
        tail = []
    elif t1:
        a = [int(x) for x in t1.groups()]
        tris.append((buf[a[0]], buf[a[1]], buf[a[2]]))
        tail = []
    elif not seen_geo:
        head.append(line)
    else:
        tail.append(line)

ids, verts = {}, []
itris = []
for t in tris:
    r = []
    for v in t:
        if v not in ids:
            ids[v] = len(verts)
            verts.append(v)
        r.append(ids[v])
    itris.append(r)
batches, left = [], list(range(len(itris)))
while left:
    cur, cur_tris = {}, []
    while True:
        best, bn = None, 4
        for k in left:
            n = sum(1 for i in set(itris[k]) if i not in cur)
            if n < bn and len(cur) + n <= 32:
                best, bn = k, n
                if n == 0:
                    break
        if best is None:
            break
        left.remove(best)
        for i in itris[best]:
            if i not in cur:
                cur[i] = len(cur)
        cur_tris.append([cur[i] for i in itris[best]])
    batches.append((cur, cur_tris))

vl, dll, at = [], list(head), 0
for cur, bt in batches:
    order = sorted(cur, key=lambda i: cur[i])
    for i in order:
        x, y, z, f, s, t, r, g, b, a = verts[i]
        vl.append("    {{{%6d, %6d, %6d}, %d, {%6d, %6d}, {0x%02x, 0x%02x, 0x%02x, 0x%02x}}}," % (x, y, z, f, s, t, r, g, b, a))
    dll.append("    gsSPVertex(e64_car_body_vtx + %d, %d, 0)," % (at, len(cur)))
    at += len(cur)
    for k in range(0, len(bt), 2):
        if k + 1 < len(bt):
            dll.append("    gsSP2Triangles(%d, %d, %d, 0x0, %d, %d, %d, 0x0)," % (*bt[k], *bt[k + 1]))
        else:
            dll.append("    gsSP1Triangle(%d, %d, %d, 0x0)," % tuple(bt[k]))
dll += tail
text = text[:vm.start(1)] + "\n".join(vl) + "\n" + text[vm.end(1):]
dm = re.search(r"^const Gfx e64_car_body_dl_opaque\[\] = \{\n(.*?)^\};\n", text, re.S | re.M)
text = text[:dm.start(1)] + "\n".join(dll) + "\n" + text[dm.end(1):]
text = re.sub(r"#define E64_CAR_BODY_VTX_COUNT \d+", "#define E64_CAR_BODY_VTX_COUNT %d" % at, text)
open(SRC, "w").write(text)
print("car body: %d triangles, %d vertices loaded (%d distinct) in %d batches (was %d)" % (len(itris), at, len(verts), len(batches), len(src_v)))
