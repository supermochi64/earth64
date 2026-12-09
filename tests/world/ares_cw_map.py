#!/usr/bin/env python3
"""The continuous world's radar and pause map in ares (cycle-accurate): what they cost. At street spots outside the
core (and the core's spawn) the game's fps, RSP ms, CPU ms and the radar's own CPU time with the radar on and off
(gE64Map.hidden), then the pause map (opening view, the whole area) with its CPU time and tile decodes.
   python3 tests/world/ares_cw_map.py ROM OUT [x,z ...]   (symbols: <rom>.elf next to the ROM; E64_ARES_PORT)
Writes OUT/ares_cw_<what>.png and OUT/ares_cw_map.json."""
import json
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

ROM, OUT = sys.argv[1], sys.argv[2]
SPOTS = [tuple(float(v) for v in a.split(",")) for a in sys.argv[3:] if "," in a] or \
    [(101988, -2348), (-89958, 50390), (2982, -117074)]
os.makedirs(OUT, exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9473"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, ROM[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8
START, CD = 0x1000, 0x0004
MAP, W, MS = syms["gE64Map"], syms["gE64World"], syms["gMarioStates"]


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


def sample():
    def f(g):
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        return g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"]), game, gfx, g.read(MAP, 0x7C)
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
    u32 = lambda x, o: struct.unpack(">I", x["map"][o:o + 4])[0]
    s32 = lambda x, o: struct.unpack(">i", x["map"][o:o + 4])[0]
    hud = [u32(x, 0x5C) * TICK_MS for x in xs]
    pz = [u32(x, 0x60) * TICK_MS for x in xs]
    return dict(fps=round(fps, 1), rsp=round(sum(rsp) / max(1, len(rsp)), 2), rspMax=round(rsp[-1], 2) if rsp else None,
                cpu=round(sum(cpu) / max(1, len(cpu)), 2), cpuMax=round(cpu[-1], 2) if cpu else None,
                radarMs=round(sum(hud) / len(hud), 3), radarMsMax=round(max(hud), 3), pauseMs=round(sum(pz) / len(pz), 3),
                cwLevel=s32(xs[-1], 0x74), cwLoads=s32(xs[-1], 0x78) - s32(s0, 0x78))


def put(x, z):
    poke([(W + 0x40, struct.pack(">fff", x, 30000.0, z)), (W + 0x3C, struct.pack(">i", 1))])
    time.sleep(2.0)
    def f(g):
        fl = struct.unpack(">f", g.read(MS + 0x70, 4))[0]
        px, pz = struct.unpack(">f", g.read(MS + 0x3C, 4))[0], struct.unpack(">f", g.read(MS + 0x44, 4))[0]
        if fl > -30000:
            g.write(MS + 0x3C, struct.pack(">fff", px, fl + 2, pz))
        g.write(MS + 0x48, struct.pack(">fff", 0, 0, 0))
        g.write(MS + 0x54, struct.pack(">f", 0))
    g_do(f)
    time.sleep(2.5)


res = {}
m = ares_run.Ares(ROM, port=port)
try:
    t0 = time.time()
    while time.time() - t0 < 120:
        time.sleep(0.5)
        try:
            lv, act = g_do(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(MS + 0x0C)))
        except Exception:  # noqa: BLE001
            continue
        if lv == 9 and act:
            break
    time.sleep(4)
    res["spawn_on"] = measure()
    for k, (x, z) in enumerate(SPOTS):
        put(x, z)
        res["spot%d_on" % k] = measure()
        m.shot(os.path.join(OUT, "ares_cw_spot%d.png" % k))
        poke([(MAP + 0x38, struct.pack(">i", 1))])
        time.sleep(1)
        res["spot%d_off" % k] = measure()
        poke([(MAP + 0x38, struct.pack(">i", 0))])
        time.sleep(1)
        print(k, res["spot%d_on" % k], res["spot%d_off" % k], flush=True)
    press(START)
    time.sleep(2.0)
    res["pause_open"] = measure()
    m.shot(os.path.join(OUT, "ares_cw_pause.png"))
    for _ in range(8):
        press(CD)
    time.sleep(2.0)
    res["pause_whole"] = measure()
    m.shot(os.path.join(OUT, "ares_cw_pause_whole.png"))
    press(START)
    time.sleep(2.0)
    res["after"] = measure()
finally:
    m.close()
json.dump(res, open(os.path.join(OUT, "ares_cw_map.json"), "w"), indent=1)
print(json.dumps(res))
