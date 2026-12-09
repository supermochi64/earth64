#!/usr/bin/env python3
"""Look shots in a seamless world from the test camera (gE64DebugCam), in world units:
   python3 tests/n64/emu/world_look.py ROM OUT 'name:camX,camY,camZ:focusX,focusY,focusZ[:fov]' ...
   Y values are relative to the floor under the camera (camY) / under the focus point (focusY).
Mario is teleported under the camera (so the windows load there); each shot waits until no chunk is missing."""
import os
import sys
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
SHOTS = [a.split(":") for a in sys.argv[3:]]
os.makedirs(OUT, exist_ok=True)


def script(h):
    yield from boot(h)
    b = h.syms["gE64World"]
    d = h.syms["gE64DebugCam"]
    for sh in SHOTS:
        name, cam, foc = sh[0], [float(v) for v in sh[1].split(",")], [float(v) for v in sh[2].split(",")]
        fov = float(sh[3]) if len(sh) > 3 else 45.0
        h.wf32(b + 0x40, cam[0]); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, cam[2]); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        fl = floor_height(h)
        set_mario_pos(h, cam[0] - cx, fl + 100, cam[2] - cz)
        yield 20
        # the floor under the focus point: Mario there for a frame
        set_mario_pos(h, foc[0] - cx, 30000, foc[2] - cz)
        yield 1
        ffl = floor_height(h)
        set_mario_pos(h, cam[0] - cx, fl + 100, cam[2] - cz)
        h.w32(d, 1)
        for k, v in enumerate((cam[0] - cx, fl + cam[1], cam[2] - cz)):
            h.wf32(d + 4 + 4 * k, v)
        for k, v in enumerate((foc[0] - cx, ffl + foc[1], foc[2] - cz)):
            h.wf32(d + 0x10 + 4 * k, v)
        h.wf32(d + 0x1C, fov)
        h.w32(d + 0x20, int(os.environ.get("E64_SKIP", "0"), 0))  # skipKinds (blob.js CHUNK_KINDS bits), for A/B shots
        for _ in range(300):
            yield 1
            if e64_state(h)["chunksMissing"] == 0:
                break
        yield 10
        h.screenshot(os.path.join(OUT, name + ".png"))
        print(name, "floor", round(fl), "focus floor", round(ffl), "missing", e64_state(h)["chunksMissing"], flush=True)
        h.w32(d, 0)
        h.w32(d + 0x20, 0)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
