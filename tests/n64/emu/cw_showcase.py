#!/usr/bin/env python3
"""Showcase shots + frame rate in a continuous world (mupen64plus; M64_GFX picks the plugin, M64_RES the size):
   python3 tests/n64/emu/cw_showcase.py ROM OUT VIEWS.json
VIEWS.json: [{"name", "cam": [x, dy, z], "focus": [x, dy, z], "fov": 45, "mario": [x, z, yaw] (optional)}, ...] in
world units; dy over the floor under the camera / the focus (as world_look.py). Mario stands at "mario" (else under
the camera, hidden); the test camera holds the view, the shot waits until no chunk is missing, then the game's own
frame rate is measured over 4 s (game frames per 60 VIs: 30 = keeps up). Writes OUT/<name>.png and OUT/showcase.json."""
import json
import os
import sys
import time
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
VIEWS = json.load(open(sys.argv[3]))
os.makedirs(OUT, exist_ok=True)
res = []


def script(h):
    yield from boot(h)
    b, d, ms = h.syms["gE64World"], h.syms["gE64DebugCam"], h.syms["gMarioStates"]
    for v in VIEWS:
        cam, foc, fov = v["cam"], v["focus"], float(v.get("fov", 45))
        mx, mz, yaw = v.get("mario", [cam[0], cam[2], 0])
        # (the windows load round Mario's spot: recentre there)
        h.wf32(b + 0x40, mx); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, mz); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        floors = []
        for (x, z) in ((cam[0], cam[2]), (foc[0], foc[2]), (mx, mz)):
            set_mario_pos(h, x - cx, 30000, z - cz)
            yield 1
            floors.append(floor_height(h))
        yield from teleport(h, mx - cx, floors[2] + 2, mz - cz, yaw=yaw, settle=20)
        h.w32(d, 1 | (0 if "mario" in v else 2))
        for k, q in enumerate((cam[0] - cx, floors[0] + cam[1], cam[2] - cz)):
            h.wf32(d + 4 + 4 * k, q)
        for k, q in enumerate((foc[0] - cx, floors[1] + foc[1], foc[2] - cz)):
            h.wf32(d + 0x10 + 4 * k, q)
        h.wf32(d + 0x1C, fov)
        h.w32(d + 0x20, 0)
        for _ in range(300):
            yield 1
            if e64_state(h)["chunksMissing"] == 0:
                break
        yield 30
        h.screenshot(os.path.join(OUT, v["name"] + ".png"))
        t0, v0, w0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks"), time.time()
        yield 240
        t1, v1, w1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks"), time.time()
        st = e64_state(h)
        r = dict(name=v["name"], fps=round(60.0 * (t1 - t0) / max(1, v1 - v0), 1), host=round((v1 - v0) / max(1e-6, w1 - w0), 1),
                 chunks=st["chunksDrawn"], missing=st["chunksMissing"], floor=round(floors[0]))
        res.append(r)
        print(json.dumps(r), flush=True)
        h.w32(d, 0)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
json.dump(res, open(os.path.join(OUT, "showcase.json"), "w"), indent=1)
fps = [r["fps"] for r in res]
print(json.dumps(dict(rom=os.path.basename(ROM), plugin=os.path.basename(os.environ.get("M64_GFX", "glide64mk2")), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0)))
