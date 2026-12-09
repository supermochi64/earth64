#!/usr/bin/env python3
"""A sheet of the townsfolk in the emulator (e64_life.c): street-level views of the crowd and close-ups.

   python3 tests/n64/emu/people_sheet.py ROM OUT [x,z ...] [--close N]

For the spawn and each place (level units; world units in a seamless world): Mario is put there, the life fills
in; then two street views at eye height towards the nearest people (one wide, one closer), and close-ups of the N
nearest people (default 6) from the front a little to the side and from the side, Mario hidden. Every shot is kept
(OUT/p<place>_*.png) and OUT/sheet.png puts them together (rows: street, street close, then the close-ups)."""
import os
import sys
import math
import struct
from e64lib import *

args = sys.argv[1:]
ROM, OUT = args[0], args[1]
NCLOSE = int(args[args.index("--close") + 1]) if "--close" in args else 6
PLACES = [tuple(float(v) for v in a.split(",")) for a in args[2:] if "," in a]
os.makedirs(OUT, exist_ok=True)
with open(ROM, "rb") as f:
    f.seek(blob_rom_of(ROM))
    head = f.read(0x100)
WORLD = struct.unpack(">I", head[0x90:0x94])[0] != 0 and struct.unpack(">I", head[4:8])[0] >= 4
SHOTS = []


def put(h, x, z):
    if WORLD:
        b = h.syms["gE64World"]
        h.wf32(b + 0x40, x); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, z); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        set_mario_pos(h, x - cx, 30000, z - cz)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x - cx, fl + 50, z - cz, settle=20)
    else:
        set_mario_pos(h, x, 30000, z)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x, fl + 50, z, settle=20)


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    if at != h.syms.get("sPeople"):
        at, size, n = h.syms["sPeople"], 104, 18
    out = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            out.append(dict(k=k, mode=h.u8(a), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32), yaw=h.s16(a + 16), scale=h.f32(a + 52)))
    return out


def aim(h, cam, foc, fov, hide_mario):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 8 | (2 if hide_mario else 0))
    for k in range(3):
        h.wf32(d + 4 + 4 * k, cam[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, fov)


def person(h, k):
    q = [x for x in people(h) if x["k"] == k]
    return q[0] if q else None


def shot(h, name, cam, foc=None, fov=50.0, hide_mario=False):
    """cam, foc: points, or cam a function () -> (cam, foc) or None, called every frame (a camera that follows a
    walking person)"""
    d = h.syms["gE64DebugCam"]
    follow = callable(cam)
    for t in range(123):
        if follow:
            v = cam()
            if v is None:
                return
            aim(h, v[0], v[1], fov, hide_mario)
        elif t == 0:
            aim(h, cam, foc, fov, hide_mario)
        yield 1
        if t >= 3 and e64_state(h)["chunksMissing"] == 0:
            break
    path = os.path.join(OUT, name + ".png")
    h.screenshot(path)
    SHOTS.append(path)
    h.w32(d, 0)


def script(h):
    yield from boot(h)
    ms = h.syms["gMarioStates"]
    for n, pl in enumerate([None] + PLACES):
        if pl is not None:
            yield from put(h, pl[0], pl[1])
        yield 200
        mp = [h.f32(ms + 0x3C + 4 * k) for k in range(3)]
        P = sorted(people(h), key=lambda p: math.hypot(p["x"] - mp[0], p["z"] - mp[2]))
        print("place", n, "mario", [round(v) for v in mp], "people", len(P), [(p["k"], p["mode"], round(math.hypot(p["x"] - mp[0], p["z"] - mp[2]))) for p in P], flush=True)
        if not P:
            yield from shot(h, "p%d_street" % n, (mp[0], mp[1] + 150, mp[2]), (mp[0] + 1000, mp[1] + 120, mp[2]), 60.0)
            continue
        near = P[:6]
        gx, gz = sum(p["x"] for p in near) / len(near), sum(p["z"] for p in near) / len(near)
        gy = sum(p["y"] for p in near) / len(near)
        dx, dz = gx - mp[0], gz - mp[2]
        dl = math.hypot(dx, dz) or 1.0
        dx, dz = dx / dl, dz / dl
        # street level: from behind Mario towards the crowd (eye height), then halfway there
        yield from shot(h, "p%d_street" % n, (mp[0] - dx * 300, mp[1] + 160, mp[2] - dz * 300), (gx, gy + 110, gz), 60.0)
        mx, mz = mp[0] + dx * dl * 0.5, mp[2] + dz * dl * 0.5
        yield from shot(h, "p%d_street2" % n, (mx - dx * 250, gy + 150, mz - dz * 250), (gx, gy + 100, gz), 55.0, hide_mario=True)
        # close-ups: Mario to 450 units behind the person on its way (the life keeps it, the chunks load), then a
        # camera that follows it: from the front along its way (a street, a path: clear) and three-quarters
        for i, p in enumerate(P[:NCLOSE]):
            q = person(h, p["k"])
            if not q:
                continue
            a = q["yaw"] / 32768.0 * math.pi
            cx, cz = (h.f32(h.syms["gE64World"] + 0xC), h.f32(h.syms["gE64World"] + 0x10)) if WORLD else (0.0, 0.0)
            yield from put(h, q["x"] - math.sin(a) * 450 + cx, q["z"] - math.cos(a) * 450 + cz)
            yield 20
            for tag, turn, dist in (("front", 0.12, 250), ("side", 0.75, 270)):
                def follow(k=p["k"], turn=turn, dist=dist):
                    q = person(h, k)
                    if not q:
                        return None
                    a = q["yaw"] / 32768.0 * math.pi + turn
                    s = max(0.6, q["scale"])
                    return ((q["x"] + math.sin(a) * dist * s, q["y"] + 115 * s, q["z"] + math.cos(a) * dist * s), (q["x"], q["y"] + 88 * s, q["z"]))
                yield from shot(h, "p%d_c%d_%s" % (n, i, tag), follow, fov=40.0, hide_mario=True)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)

# the sheet: every shot at half size, rows of four
try:
    from PIL import Image
    ims = [Image.open(p).convert("RGB") for p in SHOTS if os.path.exists(p)]
    if ims:
        w, hh = ims[0].size[0] // 2, ims[0].size[1] // 2
        cols = 4
        rows = (len(ims) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * w, rows * hh), (20, 20, 24))
        for i, im in enumerate(ims):
            sheet.paste(im.resize((w, hh)), ((i % cols) * w, (i // cols) * hh))
        sheet.save(os.path.join(OUT, "sheet.png"))
        print("sheet", os.path.join(OUT, "sheet.png"), len(ims), "shots", flush=True)
except Exception as e:  # (no Pillow: the single shots are there)
    print("no sheet:", e)
