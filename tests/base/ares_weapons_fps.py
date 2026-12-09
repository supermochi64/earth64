#!/usr/bin/env python3
"""What the weapons cost a frame, in ares (cycle-accurate CPU + RSP), in a generated city: Mario at the spawn, a fixed
camera behind him over the street; the same view measured with the fists, the katana slashing and the shotgun firing
(gE64Weapons.autoFire: the weapon picked and B pressed by itself every 4th frame), each for a few seconds: the game's
fps, the RSP graphics ms, the CPU ms (logic / render), the weapons' own logic and drawing (osGetCount ticks) and the
pool left free (gE64.poolFreeBefore / cacheSize). Boots and samples like tests/world/ares_prof.py.

usage: ares_weapons_fps.py ROM [OUT_JSON]     (symbols: <rom>.elf next to the ROM; E64_SHOTS=DIR: ares' pictures)"""
import json
import math
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else None
port = int(os.environ.get("E64_ARES_PORT", "9391"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8
m = None


def gdb():
    return aresgdb.Gdb(port)


def rd(addr, n):
    g = gdb()
    g.pause()
    d = g.read(addr, n)
    g.detach()
    return d


def poke(writes):
    g = gdb()
    g.pause()
    for a, data in writes:
        g.write(a, data)
    g.detach()


def u32(a):
    return struct.unpack(">I", rd(a, 4))[0]


def game_timer():
    return u32(syms["gGlobalTimer"])


def wait_frames(n, timeout=60.0):
    t0, w0 = game_timer(), time.time()
    while game_timer() - t0 < n and time.time() - w0 < timeout:
        time.sleep(0.2)


def sample():
    g = gdb()
    g.pause()
    i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
    i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
    base = syms["gProfilerFrameData"]
    game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
    gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
    v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
    w = struct.unpack(">5I", g.read(syms["gE64Weapons"] + 0x48, 20))   # aim drawn ticks maxTicks drawTicks
    cnt = struct.unpack(">3i", g.read(syms["gE64Weapons"] + 0x18, 12))  # shots swings objHits
    act = g.u32(syms["gMarioStates"] + 0x0C)
    g.detach()
    ms = lambda a, b: (b - a) * TICK_MS if b > a else None
    return dict(v=v, t=t, rsp=ms(gfx[0], gfx[1]), logic=ms(game[0], game[1]), render=ms(game[1], game[2]),
                cpu=ms(game[0], game[2]), wlogic=w[2] * TICK_MS, wmax=w[3] * TICK_MS, wdraw=w[4] * TICK_MS,
                shots=cnt[0], swings=cnt[1], act=act)


def stats(xs):
    xs = sorted(x for x in xs if x is not None and x < 200)
    return dict(mean=round(sum(xs) / len(xs), 2), max=round(xs[-1], 2)) if xs else None


def measure(name, auto, n=24):
    poke([(syms["gE64Weapons"] + 0xF0, struct.pack(">i", auto))])
    wait_frames(60)
    poke([(syms["gE64Weapons"] + 0x54, struct.pack(">I", 0))])      # maxTicks: the worst frame of this state
    s0 = sample()
    snaps = []
    for _ in range(n):
        time.sleep(0.35)
        snaps.append(sample())
    s1 = snaps[-1]
    fps = (s1["t"] - s0["t"]) * 60.0 / max(1, s1["v"] - s0["v"])
    fr = [60.0 * (b["t"] - a["t"]) / max(1, b["v"] - a["v"]) for a, b in zip([s0] + snaps[:-1], snaps)]
    r = dict(state=name, fps=round(fps, 1), fpsMin=round(min(fr), 1), rsp=stats(s["rsp"] for s in snaps), cpu=stats(s["cpu"] for s in snaps),
             logic=stats(s["logic"] for s in snaps), render=stats(s["render"] for s in snaps),
             weaponsLogic=stats(s["wlogic"] for s in snaps), weaponsDraw=stats(s["wdraw"] for s in snaps),
             weaponsWorstFrame=round(s1["wmax"], 2), shots=s1["shots"] - s0["shots"], swings=s1["swings"] - s0["swings"])
    if os.environ.get("E64_SHOTS"):
        os.makedirs(os.environ["E64_SHOTS"], exist_ok=True)
        m.shot(os.path.join(os.environ["E64_SHOTS"], "ares_%s.png" % name))
    print("%-8s fps %5.1f (min %4.1f)  rsp %s  cpu %s (logic %s render %s)  weapons logic %s (worst frame %.2f) draw %s  shots %d cuts %d" % (
        name, r["fps"], r["fpsMin"], r["rsp"], r["cpu"], r["logic"], r["render"], r["weaponsLogic"], r["weaponsWorstFrame"], r["weaponsDraw"], r["shots"], r["swings"]), flush=True)
    return r


try:
    m = ares_run.Ares(rom, port=port)
    t0 = time.time()
    while time.time() - t0 < 90:
        time.sleep(0.5)
        try:
            g = gdb()
            g.pause()
            lv = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
            act = g.u32(syms["gMarioStates"] + 0x0C)
            g.detach()
            if lv == 9 and act:
                break
        except (ConnectionError, OSError, RuntimeError, TimeoutError):
            pass
    print("ares: in the level after %.1f s" % (time.time() - t0), flush=True)
    wait_frames(120)
    # the view: behind Mario, over his shoulder down the street he faces
    p = struct.unpack(">fff", rd(syms["gMarioStates"] + 0x3C, 12))
    yaw = struct.unpack(">h", rd(syms["gMarioStates"] + 0x2E, 2))[0] * math.pi / 0x8000
    eye = (p[0] - math.sin(yaw) * 500, p[1] + 260, p[2] - math.cos(yaw) * 500)
    foc = (p[0] + math.sin(yaw) * 600, p[1] + 120, p[2] + math.cos(yaw) * 600)
    poke([(syms["gE64DebugCam"], struct.pack(">I7fIi", 1, *eye, *foc, 45.0, 0, 0))])
    wait_frames(90)
    e = struct.unpack(">18i", rd(syms["gE64"], 72))
    ram = dict(poolFreeBefore=e[2], poolFreeAfter=e[3], cacheSize=e[7], chunksDrawn=e[4])
    print("RAM", ram, flush=True)
    res = [measure("fists", 0), measure("katana", 2), measure("shotgun", 3), measure("fists2", 1)]
    summary = dict(rom=os.path.basename(rom), ram=ram, states=res)
    if out:
        json.dump(summary, open(out, "w"), indent=1)
    print(json.dumps(summary))
finally:
    if m is not None:
        m.close()
