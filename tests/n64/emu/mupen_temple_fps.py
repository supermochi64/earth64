#!/usr/bin/env python3
"""The temple tour of ares_temple_fps.py in mupen64plus with any plugin set: the emulator-compatibility matrix
(tests/n64/emu/compat_matrix.sh) runs it with every video / RSP plugin. Boots a ROM with the lsj_temple door
(out/roms/lsj.z64 or the world ROM), samples the spawn looking four ways, warps in through the door's own warp,
visits each area (gE64Temple.test bits 8-11: e64t_main.c's debug warp), then wakes Moloch and samples the fight.

Per view: game fps (game frames per 60 VIs: the emulated N64's own rate, 30 = keeps up), host VI/s (unthrottled:
>= 60 means this PC plays it at full speed), a screenshot.

usage: mupen_temple_fps.py ROM [OUT_JSON]
  M64_GFX / M64_RSP: the plugins (default Glide64mk2 + HLE); M64_CPO=1: CountPerOp 1 (Parallel Launcher);
  M64_ELF: the symbols (default out/base/earth64-base.elf); shots next to OUT_JSON.
Prints one JSON line at the end: { rom, plugin, rsp, mean, min, hostMin, stalled, views: [...] }.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from harness import Harness  # noqa: E402

rom = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".mupen_temple.json"
shots = os.path.dirname(os.path.abspath(out_json))
os.makedirs(shots, exist_ok=True)
tag = os.path.basename(out_json)[:-5]
plugin = os.path.basename(os.environ.get("M64_GFX", "glide64mk2")).replace("mupen64plus-video-", "").replace(".so", "")
rsp = os.path.basename(os.environ.get("M64_RSP", "hle")).replace("mupen64plus-rsp-", "").replace(".so", "")
views = []
notes = []

TOUR = ((1, [("lodge_in", -1040, 0, -500, 0x4000), ("lodge_back", 900, 0, 0, 0xC000)]),
        (2, [("party_in", -800, 0, 500, 0x4000), ("party_mid", 0, 0, -300, 0x0000)]),
        (3, [("wing_in", -1700, 0, 0, 0x4000), ("wing_mid", 0, 0, 0, 0x4000)]),
        (4, [("stair_top", 0, 0, 1700, 0x8000), ("stair_low", 0, -700, -1600, 0x0000)]),
        (5, [("pit_in", 0, 0, 2000, 0x8000), ("pit_mid", 0, 0, 600, 0x8000)]))


def sample(h, name, secs_vis=180):
    t0, v0, w0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks"), time.time()
    yield secs_vis // 2
    t1, v1, w1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks"), time.time()
    game = 60.0 * (t1 - t0) / max(1, v1 - v0)
    host = (v1 - v0) / max(1e-6, w1 - w0)
    k = len(views)
    shot = "%s_%02d_%s.png" % (tag, k, name)
    h.screenshot(os.path.join(shots, shot))
    views.append(dict(view=k, name=name, fps=round(game, 1), host=round(host, 1), shot=shot))
    print("%-12s game %.1f fps, host %.0f VI/s" % (name, game, host), flush=True)


def T(h):
    return h.syms["gE64Temple"]


def area(h):
    return h.s32(T(h) + 4) if h.s32(T(h)) == 1 else 0


def wait_area(h, a, frames=900):
    for _ in range(frames // 10):
        if area(h) == a:
            return True
        yield 10
    return False


def script(h):
    yield from E.boot(h)
    MS = h.syms["gMarioStates"]
    x, y, z = (h.f32(MS + 0x3C + 4 * i) for i in range(3))
    for k, yaw in enumerate((0, 0x4000, 0x8000, 0xC000)):
        yield from E.teleport(h, x, y + 2, z, yaw, settle=60)
        yield from sample(h, "spawn%d" % k)
    # in through the door's warp (bhv_e64_temple_door_loop: WARP_OP_WARP_DOOR from node 0x0D)
    h.w32(T(h) + 0x10, 4)
    h.w16(h.syms["sSourceWarpNodeId"], 0x0D)
    h.w16(h.syms["sDelayedWarpTimer"], 1)
    h.w16(h.syms["sDelayedWarpOp"], 3)
    ok = yield from wait_area(h, 1)
    if not ok:
        notes.append("did not get into the temple")
        h.stop()
        return
    yield 90
    for a, spots in TOUR:
        if a != 1:
            h.w32(T(h) + 0x60, a << 8)
            ok = yield from wait_area(h, a)
            if not ok:
                notes.append("did not reach area %d" % a)
                continue
            yield 90
        for name, sx, sy, sz, yaw in spots:
            yield from E.teleport(h, sx, sy + 2, sz, yaw, settle=75)
            yield from sample(h, name)
    # the fight: Mario close to the idol wakes it, then three places while it attacks (health kept full)
    yield from E.teleport(h, 0, 2, 0, 0x8000, settle=30)
    for _ in range(60):
        if h.s32(T(h) + 0x3C) >= 2:
            break
        yield 10
    for k, (fx, fz, yaw) in enumerate(((0, 300, 0x8000), (500, -400, 0xC000), (-600, -800, 0x4000))):
        h.w16(MS + 0xAE, 0x880)
        yield from E.teleport(h, fx, 2, fz, yaw, settle=45)
        yield from sample(h, "fight%d" % k)
    h.stop()


h = Harness(rom)
h.watchdog = 90
h.on_stall = getattr(E, "dump_state", None)
try:
    h.run(script)
except Exception as e:  # noqa: BLE001  (a crash is a result too)
    notes.append("error: %r" % (e,))
fps = [v["fps"] for v in views]
res = dict(rom=os.path.basename(rom), plugin=plugin, rsp=rsp, cpo=os.environ.get("M64_CPO", ""),
           mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0,
           hostMin=min(v["host"] for v in views) if views else 0, stalled=bool(getattr(h, "stalled", False)),
           notes=notes, views=views)
json.dump(res, open(out_json, "w"), indent=1)
print(json.dumps(res))
