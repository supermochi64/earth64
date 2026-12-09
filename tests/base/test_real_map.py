#!/usr/bin/env python3
"""A generated map ROM (part C's blob) on the base: boots into it, Mario at the spawn, then drives the
nearest car for 8 s (steering gently), and walks about; reports what the level costs in RAM.
usage: test_real_map.py ROM [OUTDIR]"""
import math
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "real_" + os.path.basename(rom).split(".")[0])
os.makedirs(out, exist_ok=True)
res = E.Result("real map")

data = open(rom, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000) if data[a:a + 4] == b"E64L"), 0x01000000)  # (16 MB in ROMs before Dec 2026)
hdr = data[B:B + 0x80]
assert hdr[:4] == b"E64L", "no blob in this ROM"
total, chunk_tab, nchunks, col, nsurf, objs, nobj = struct.unpack(">IIIIIII", hdr[8:0x24])
sx, sy, sz, syaw = struct.unpack(">hhhh", hdr[0x24:0x2C])
death_y = struct.unpack(">h", hdr[0x3A:0x3C])[0]
name = hdr[0x60:0x80].split(b"\0")[0].decode()
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
cars = [o for o in objects if o[0] == 1]
print("map %r: blob %d bytes, %d chunks, %d surfaces, %d objects (%d cars), spawn %s" % (
    name, total, nchunks, nsurf, nobj, len(cars), (sx, sy, sz)), flush=True)


def script(h):
    yield from E.boot_to_map(h, out, res)
    yield 60
    x, y, z = E.pos(h)
    res.check("Mario at the spawn", math.hypot(x - sx, z - sz) < 200 and abs(y - sy) < 10, "%.0f %.0f %.0f" % (x, y, z))
    st = E.e64_state(h)
    print("e64", st, "surface pool %d, static %d, nodes %d" % (h.s32("sSurfacePoolSize"), h.s32("gNumStaticSurfaces"),
                                                             h.s32("gNumStaticSurfaceNodes")), flush=True)
    res.check("all collision triangles loaded", h.s32("gNumStaticSurfaces") >= nsurf, "%d of %d" % (h.s32("gNumStaticSurfaces"), nsurf))
    # look around: four directions
    for k in range(4):
        h.press(0, (80, 0))
        yield 14
        h.release()
        yield 30
        h.screenshot(os.path.join(out, "look_%d.png" % k))
    if cars:
        c = min(cars, key=lambda o: math.hypot(o[1] - sx, o[3] - sz))
        yaw = c[4] / 32768 * math.pi
        # the driver's door: car-local (172, 40) -> world
        dx = c[1] + 172 * math.cos(yaw) + 40 * math.sin(yaw)
        dz = c[3] - 172 * math.sin(yaw) + 40 * math.cos(yaw)
        E.set_pos(h, dx, c[2] + 50, dz)
        yield 40
        yield from T.tap(h, H.B, 3, 40)
        res.check("gets into a car", E.action(h) == E.ACT_E64_DRIVE, "action %x" % E.action(h))
        ys, crashes0 = [], E.car_state(h)["crashes"]
        for f in range(240):
            st = E.car_state(h)
            h.press(H.A if st["fwd"] < 50 else 0, (int(30 * math.sin(f / 40.0)), 0))
            yield 2
            ys.append(E.car_state(h)["pos"][1])
            if f == 120:
                h.screenshot(os.path.join(out, "drive.png"))
        st = E.car_state(h)
        print("drove: y %.0f..%.0f, crashes %d, at %s" % (min(ys), max(ys), st["crashes"] - crashes0, tuple(round(v) for v in st["pos"])), flush=True)
        res.check("the car stays above the death plane", min(ys) > death_y, "min y %.0f" % min(ys))
        h.press(H.B)
        yield 60
        h.release()
        yield from T.tap(h, H.Z, 3, 60)
        yield 30
        res.check("gets out", E.action(h) != E.ACT_E64_DRIVE, "action %x" % E.action(h))
    # walk about for 15 s: never below the death plane / out of the level
    E.set_pos(h, sx, sy + 20, sz)
    yield 30
    lowest = 1e9
    for f in range(450):
        h.press(H.A if f % 40 == 0 else 0, (int(70 * math.cos(f / 50.0)), int(70 * math.sin(f / 50.0))))
        yield 2
        lowest = min(lowest, E.pos(h)[1])
    h.release()
    yield 30
    res.check("walking about: never below the death plane, still in the level", lowest > death_y and E.in_level(h),
              "lowest y %.0f" % lowest)
    h.screenshot(os.path.join(out, "walk.png"))


E.run(rom, script, save_dir=os.path.join(out, "save"))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
