#!/usr/bin/env python3
"""A-004 probe: world_walk's east + south walk with the stream's state every 20 frames, then Mario stands still; shots
after 0 / 30 / 120 / 300 frames with the missing-chunk count (is the seam streaming lag or in the data?).
   python3 tests/n64/emu/seam_probe.py ROM OUT"""
import os, sys
from e64lib import *
ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
def ws(h): b = h.syms["gE64World"]; return dict(fi=h.s32(b + 4), fj=h.s32(b + 8), cx=h.f32(b + 0xC), cz=h.f32(b + 0x10))
def line(h, tag):
    st = e64_state(h); x, y, z = mario_pos(h)
    print(tag, "miss", st["chunksMissing"], "near", st["chunksMissingNear"], "loading", st["pagesLoading"], "res", st["pagesResident"],
          "doomed", st["pagesDoomed"], "cache %d/%d KB" % (st["cacheUsed"] >> 10, st["cacheSize"] >> 10), "loads", st["pageLoads"],
          "MB %.2f" % (st["bytesLoaded"] / 1e6), "mario", round(x), round(z), flush=True)
def run(h, dx, dz, frames, tag):
    for f in range(frames):
        x, y, z = mario_pos(h)
        h.press(0, stick_towards(h, x + dx * 100000, z + dz * 100000, mag=127))
        yield 1
        if f % 20 == 0:
            line(h, "%s %3d" % (tag, f))
    h.release()
def script(h):
    yield from boot(h); yield 30
    yield from run(h, 1, 0, 420, "E"); yield from run(h, 0, 1, 420, "S")
    if os.environ.get("SKIP"):
        # the same moment with the ground tiers left out one by one (kind bits: g 1, h 2, gf 20)
        dc = h.syms["gE64DebugCam"]
        for tag, mask in (("all", 0), ("no_g", 1 << 1), ("no_h", 1 << 2), ("no_gf", 1 << 20), ("all2", 0)):
            h.w32(dc + 0x20, mask)
            yield 1
            line(h, tag)
            h.screenshot(os.path.join(OUT, "skip_%s.png" % tag))
        h.w32(dc + 0x20, 0)
    t = 0
    for wait in (0, 30, 120, 300):
        yield max(1, wait - t); t = wait
        line(h, "wait %d" % wait)
        h.screenshot(os.path.join(OUT, "wait_%03d.png" % wait))
    h.stop()
h = Harness(ROM)
h.watchdog = 120
h.run(script)
