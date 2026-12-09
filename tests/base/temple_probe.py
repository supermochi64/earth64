#!/usr/bin/env python3
"""Probe: a map ROM with the LSJ temple -> walk into the door -> the temple level's areas (screenshots each).
usage: temple_probe.py ROM OUTDIR [area...]"""
import math
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
res = E.Result("temple probe")
data = open(rom, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
hdr = data[B:B + 0x80]
total, chunk_tab, nchunks, col, nsurf, objs, nobj = struct.unpack(">IIIIIII", hdr[8:0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
print("door", door, flush=True)


def T_(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def script(h):
    yield from E.boot_to_map(h, out, res)
    yield 30
    _, dx, dy, dz, dyaw, dparam = door
    s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)
    k = dparam
    # 6 m out in front of the door
    E.set_pos(h, dx + s * 6 * k, dy + 50, dz + c * 6 * k)
    yield 40
    res.check("door object", T_(h, 0x10) >= 1, "doorState %d" % T_(h, 0x10))
    h.screenshot(os.path.join(out, "door_0.png"))
    # walk towards it
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 3 * k, dz - c * 3 * k, 60))
        yield 1
        if f == 40:
            h.screenshot(os.path.join(out, "door_1.png"))
        if f == 70:
            h.screenshot(os.path.join(out, "door_2.png"))
        if f % 20 == 0:
            print("f", f, "door", T_(h, 0x10), "%.2f" % T_(h, 0x14, "f32"), "mario %.0f %.0f %.0f" % E.pos(h), flush=True)
        if E.level(h) != E.LEVEL_BOB:
            break
    h.release()
    res.check("in the temple level", E.level(h) != E.LEVEL_BOB, "level %d" % E.level(h))
    for _ in range(400):
        yield 1
        if T_(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    yield 60
    res.check("temple on", T_(h, 0) == 1, "on %d area %d loadOk %d bytes %d ticks %d" % (
        T_(h, 0), T_(h, 4), T_(h, 8), T_(h, 0x0C), T_(h, 0x7C)))
    h.screenshot(os.path.join(out, "lodge_0.png"))
    print("mario", E.pos(h), "action %x" % E.action(h), flush=True)
    yield 30
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)


E.run(rom, script, save_dir=os.path.join(out, "save"))
