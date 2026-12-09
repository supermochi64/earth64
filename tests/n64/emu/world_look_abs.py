"""Far look shots in a seamless / continuous world, Y from the camera floor (world_look.py measures the focus floor by putting
   Mario there, which recentres a far world): python3 tests/n64/emu/world_look_abs.py ROM OUT 'name:camX,camY,camZ:focX,focY,focZ[:fov]'
   (world units; both Y relative to the floor under the camera). Prints gE64CW (far tiles, skyline groups drawn) per shot."""
import os, sys
from e64lib import *
ROM, OUT = sys.argv[1], sys.argv[2]
SHOTS = [a.split(":") for a in sys.argv[3:]]
os.makedirs(OUT, exist_ok=True)
def script(h):
    yield from boot(h)
    b = h.syms["gE64World"]; d = h.syms["gE64DebugCam"]; c = h.syms["gE64CW"]
    for sh in SHOTS:
        name, cam, foc = sh[0], [float(v) for v in sh[1].split(",")], [float(v) for v in sh[2].split(",")]
        fov = float(sh[3]) if len(sh) > 3 else 45.0
        h.wf32(b + 0x40, cam[0]); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, cam[2]); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        fl = floor_height(h)
        set_mario_pos(h, cam[0] - cx, fl + 100, cam[2] - cz)
        yield 30
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        fl = floor_height(h)
        if fl < -20000:
            fl = 0.0
        h.w32(d, 7)
        for k, v in enumerate((cam[0] - cx, fl + cam[1], cam[2] - cz)): h.wf32(d + 4 + 4 * k, v)
        for k, v in enumerate((foc[0] - cx, fl + foc[1], foc[2] - cz)): h.wf32(d + 0x10 + 4 * k, v)
        h.wf32(d + 0x1C, fov)
        for _ in range(300):
            yield 1
            if e64_state(h)["chunksMissing"] == 0:
                break
        yield 20
        h.screenshot(os.path.join(OUT, name + ".png"))
        print(name, "floor", round(fl), "CW", [h.u32(c + 4 * k) for k in range(16)], "fi", h.u32(b + 4), h.u32(b + 8), flush=True)
        h.w32(d, 0)
    h.stop()
h = Harness(ROM); h.watchdog = 160; h.on_stall = dump_state; h.run(script)
