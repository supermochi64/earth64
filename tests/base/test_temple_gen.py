#!/usr/bin/env python3
"""The generator's side of the temple easter egg: a map with the lsj_temple landmark gets exactly one temple door
(blob object type 8: on the facade, facing out of it, param = units per metre) and the doorway in the landmark's
near model; the same map without the landmark (--no-landmarks) gets none; no other
landmark model has a door spot.

A seamless world (--world, blob v4) keeps the door among its regions' objects (region-relative, world units): the
1:1 world (--mpu 0.01) has exactly one, in the region the landmark stands in, facing north, param ~100.

usage: test_temple_gen.py [SCENE [WORLD_ROM]]   (default out/scenes/lsj; the world case reads WORLD_ROM, e.g.
       out/roms/lsjw.z64, or generates SCENE --world --mpu 0.01 itself: see docs/knowledge/engineering/temple.md)
"""
import glob
import math
import os
import struct
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E

ROOT = os.path.dirname(E.OUT)
scene = sys.argv[1] if len(sys.argv) > 1 else os.path.join(E.OUT, "scenes", "lsj")
usa = os.environ["E64_ROM"]
res = E.Result("temple generator")
tmp = os.path.join(E.OUT, "tests", "temple_gen")
os.makedirs(tmp, exist_ok=True)


def objects_of(rom):
    data = open(rom, "rb").read()
    B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
    objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
    return [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]


def world_objects_of(rom):
    """a world blob's objects: (type, world x, y, world z, yaw, param, region i, region j) -- or None (no world)"""
    data = open(rom, "rb").read()
    B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
    wseg = struct.unpack(">I", data[B + 0x90:B + 0x94])[0]
    if not wseg:
        return None
    W = B + (wseg & 0xFFFFFF)
    R, = struct.unpack(">H", data[W + 2:W + 4])
    nx, nz = data[W + 4], data[W + 5]
    x0, z0 = struct.unpack(">ii", data[W + 8:W + 16])
    regs = B + (struct.unpack(">I", data[W + 0x38:W + 0x3C])[0] & 0xFFFFFF)
    out = []
    for j in range(nz):
        for i in range(nx):
            e = regs + 32 * (j * nx + i)
            col, colSize = struct.unpack(">II", data[e + 8:e + 16])
            if not col or not colSize:
                continue
            c = B + col
            nv, nw, nt, no = struct.unpack(">HHIH", data[c:c + 10])
            at = c + 16 + ((6 * nv + 3) & ~3) + 8 * nt
            cx, cz = x0 + (i + 0.5) * R, z0 + (j + 0.5) * R
            for k in range(no):
                t, x, y, z, yaw, prm = struct.unpack(">HhhhhH", data[at + 12 * k:at + 12 * k + 12])
                out.append((t, cx + x, y, cz + z, yaw, prm, i, j))
    return out


def gen(name, *extra):
    out = os.path.join(tmp, name + ".z64")
    r = subprocess.run(["node", os.path.join(ROOT, "tools", "generate.mjs"), "--scene", scene, "--rom", usa, "--out", out,
                        "--bps", "none", "--quiet", *extra], cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout[-2000:], r.stderr[-2000:])
    return objects_of(out)


with_lm = gen("with")
without = gen("without", "--no-landmarks")
doors = [o for o in with_lm if o[0] == 8]
res.check("the map with the landmark has one temple door", len(doors) == 1, str(doors))
if doors:
    _, x, y, z, yaw, k = doors[0]
    res.check("the door faces north, out of the facade (the landmark's bearing is ~1 deg)", abs(abs(yaw) - 0x8000) < 0x400, "yaw %d" % yaw)
    res.check("param = units per metre", 10 <= k <= 200, str(k))
res.check("the map without the landmark has no door", not any(o[0] == 8 for o in without), str([o for o in without if o[0] == 8]))
others = [p for p in glob.glob(os.path.join(ROOT, "tools", "landmarks", "models", "*.mjs"))
          if "spot('door'" in open(p).read() and not p.endswith("lsj_temple.mjs")]
res.check("no other landmark has a door spot", not others, str(others))

# the seamless world (1:1): the door among the regions' objects
if len(sys.argv) > 2:
    wobjs = world_objects_of(sys.argv[2])
else:
    gen("world", "--world", "--mpu", "0.01")
    wobjs = world_objects_of(os.path.join(tmp, "world.z64"))
res.check("the world ROM is a seamless world", wobjs is not None)
wdoors = [o for o in (wobjs or []) if o[0] == 8]
res.check("the world has one temple door", len(wdoors) == 1, str(wdoors))
if wdoors:
    _, x, y, z, yaw, k, i, j = wdoors[0]
    data = open(sys.argv[2] if len(sys.argv) > 2 else os.path.join(tmp, "world.z64"), "rb").read()
    B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
    W = B + (struct.unpack(">I", data[B + 0x90:B + 0x94])[0] & 0xFFFFFF)
    R, = struct.unpack(">H", data[W + 2:W + 4])
    x0, z0 = struct.unpack(">ii", data[W + 8:W + 16])
    res.check("the world's door sits in its own region", x0 + i * R <= x < x0 + (i + 1) * R and z0 + j * R <= z < z0 + (j + 1) * R,
              "door %d %d, region %d,%d (R %d)" % (x, z, i, j, R))
    res.check("the world's door faces north", abs(abs(yaw) - 0x8000) < 0x400, "yaw %d" % yaw)
    res.check("the world's door param ~100 units per metre (1:1)", 90 <= k <= 110, str(k))
    print("  world door: %d %d %d yaw %d param %d, region %d,%d" % (x, y, z, yaw, k, i, j))
print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
