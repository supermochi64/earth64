#!/usr/bin/env python3
"""The radar and the pause screen's big map in ares (cycle-accurate RSP + RDP): pictures and what they cost.
ares has no pad over GDB, so the buttons go through the base's test input (e64.h gE64Map.testPress / testStick).
   python3 tests/world/ares_map.py ROM OUT        (symbols: <rom>.elf next to the ROM; E64_ARES_PORT)
Writes OUT/ares_<what>.png and OUT/ares_map.json: per step the game fps, RSP ms (SM64's profiler), CPU ms, and the
radar's cost (the same view with the radar off: gE64Map.hidden)."""
import json
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9471"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, ROM[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
with open(ROM, "rb") as f:
    f.seek(_blob_at(f))
    head = f.read(0x80)
spawn = struct.unpack(">hhh", head[0x24:0x2A])
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8
A, B, Z, START, R, CU, CD = 0x8000, 0x4000, 0x2000, 0x1000, 0x0010, 0x0008, 0x0004
MAP = syms["gE64Map"]


def g_do(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def poke(writes):
    g_do(lambda g: [g.write(a, d) for a, d in writes])


def press(buttons):
    poke([(MAP + 0x58, struct.pack(">H", buttons))])
    time.sleep(0.6)


def stick(x, y):
    poke([(MAP + 0x5A, struct.pack(">bb", x, y))])


def sample():
    def f(g):
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        return g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"]), game, gfx, g.read(MAP, 0x64)
    v, t, game, gfx, st = g_do(f)
    ms = lambda a, b: (b - a) * TICK_MS if b > a else None
    return dict(v=v, t=t, rsp=ms(gfx[0], gfx[1]), cpu=ms(game[0], game[2]), map=st)


def measure(n=10):
    s0 = sample()
    xs = []
    for _ in range(n):
        time.sleep(0.3)
        xs.append(sample())
    rsp = sorted(x["rsp"] for x in xs if x["rsp"])
    cpu = sorted(x["cpu"] for x in xs if x["cpu"])
    fps = (xs[-1]["t"] - s0["t"]) * 60.0 / max(1, xs[-1]["v"] - s0["v"])
    hud = [struct.unpack(">I", x["map"][0x5C:0x60])[0] * TICK_MS for x in xs]
    pz = [struct.unpack(">I", x["map"][0x60:0x64])[0] * TICK_MS for x in xs]
    return dict(fps=round(fps, 1), rsp=round(sum(rsp) / max(1, len(rsp)), 2), rspMax=round(rsp[-1], 2) if rsp else None,
                cpu=round(sum(cpu) / max(1, len(cpu)), 2), radarMs=round(sum(hud) / len(hud), 3), pauseMs=round(sum(pz) / len(pz), 3))


def mapstate():
    st = sample()["map"]
    page, = struct.unpack(">i", st[0x14:0x18])
    det, = struct.unpack(">i", st[0x28:0x2C])
    way, = struct.unpack(">i", st[0x2C:0x30])
    lvl, = struct.unpack(">i", st[0x50:0x54])
    return dict(page=page, detail=det, waypoint=way, level=lvl, radarFrames=struct.unpack(">i", st[0:4])[0])


res = {}
m = ares_run.Ares(ROM, port=port)
try:
    t0 = time.time()
    while time.time() - t0 < 120:
        time.sleep(0.5)
        try:
            lv, act = g_do(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        except Exception:  # noqa: BLE001
            continue
        if lv == 9 and act:
            break
    time.sleep(4)
    # the radar at the spawn: on / off
    res["radar_on"] = measure()
    m.shot(os.path.join(OUT, "ares_radar.png"))
    for mask in [int(v) for v in os.environ.get("E64_PARTS", "1").split(",")]:
        poke([(MAP + 0x38, struct.pack(">i", mask))])
        time.sleep(1)
        res["radar_off" if mask == 1 else "radar_mask%d" % mask] = measure()
    poke([(MAP + 0x38, struct.pack(">i", 0))])
    time.sleep(1)
    # the pause map
    press(START)
    time.sleep(1.5)
    res["pause_state"] = mapstate()
    res["pause"] = measure()
    m.shot(os.path.join(OUT, "ares_pause.png"))
    press(CU)
    time.sleep(1.2)
    res["pause_zoom"] = measure()
    m.shot(os.path.join(OUT, "ares_pause_zoom.png"))
    stick(50, 30)
    time.sleep(1.0)
    stick(0, 0)
    press(A)
    time.sleep(0.8)
    res["marker_state"] = mapstate()
    m.shot(os.path.join(OUT, "ares_pause_marker.png"))
    press(CD)
    press(CD)
    time.sleep(1.2)
    m.shot(os.path.join(OUT, "ares_pause_whole.png"))
    press(Z)
    time.sleep(1.0)
    res["menu_state"] = mapstate()
    m.shot(os.path.join(OUT, "ares_pause_menu.png"))
    press(START)
    time.sleep(2.0)
    res["after_state"] = mapstate()
    res["after"] = measure()
    m.shot(os.path.join(OUT, "ares_after.png"))
finally:
    m.close()
json.dump(res, open(os.path.join(OUT, "ares_map.json"), "w"), indent=1)
print(json.dumps(res))
