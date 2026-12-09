#!/usr/bin/env python3
"""Shots for the coins sheet (coins_sheet_compose.py): a yellow, a red and a blue coin side by side between Mario and the
camera, face on (close-up); every one of the 16 turn frames (gE64CoinForce, e64_coin.c), yellow and red; the turn as
it plays (8 frames in a row); an in-game view with the coins at their places. Resolution from M64_RES (the harness).
usage: coins_sheet.py ROM OUTDIR [--gfx gliden64]"""
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
res = E.Result("coins_sheet")
MODEL_BLUE_COIN = 0x76


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))


def objects(h, bhv_name):
    """the active objects running a behavior (gObjectPool)"""
    pool = h.syms["gObjectPool"]
    seg = h.syms[bhv_name]
    bhv = ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF
    return [pool + 0x260 * i for i in range(240) if h.u16(pool + 0x260 * i + 0x74) & 1
            and h.u32(pool + 0x260 * i + 0x20C) == bhv]


def place(h, objs, toward=0.45, spread=75.0, up=110.0):
    """the coins in a row across the screen, `toward` of the way from Mario to the camera"""
    m = E.pos(h)
    L = h.syms["gLakituState"]
    c = (h.f32(L + 0x0C), h.f32(L + 0x10), h.f32(L + 0x14))
    dx, dz = c[0] - m[0], c[2] - m[2]
    d = (dx * dx + dz * dz) ** 0.5 or 1.0
    px, pz = -dz / d, dx / d
    bx, bz = m[0] + dx * toward, m[2] + dz * toward
    n = len(objs)
    for i, o in enumerate(objs):
        s = (i - (n - 1) / 2.0) * spread
        h.wf32(o + 0xA0, bx + px * s)
        h.wf32(o + 0xA4, m[1] + up)
        h.wf32(o + 0xA8, bz + pz * s)


def force(h, k):
    h.w8(h.syms["gE64CoinForce"], k & 0xFF)


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 60
    shot(h, "ingame")                                    # (the map's own coins, where they are)
    ys, rs = objects(h, "bhvYellowCoin"), objects(h, "bhvRedCoin")
    res.check("coins found", len(ys) >= 2 and len(rs) >= 1, "yellow %d red %d" % (len(ys), len(rs)))
    if len(ys) < 2 or not rs:
        return
    blue = h.u32(h.u32(h.syms["gLoadedGraphNodes"]) + 4 * MODEL_BLUE_COIN)   # (a pointer to the table)
    res.check("the blue coin's model is loaded", 0x80000000 <= blue < 0x80800000, hex(blue))
    if 0x80000000 <= blue < 0x80800000:
        h.w32(ys[1] + 0x14, blue)                       # (a yellow coin shown as a blue one: header.gfx.sharedChild)
    row = [ys[0], rs[0], ys[1]]
    place(h, row, 0.45, 150.0)
    for k in (0, 2):
        force(h, k)
        yield 4
        place(h, row, 0.45, 150.0)
        yield 2
        shot(h, "close_%02d" % k)
    place(h, row[:2], 0.45, 120.0)
    h.wf32(row[2] + 0xA4, -20000.0)
    for k in range(16):
        force(h, k)
        yield 3
        shot(h, "phase_%02d" % k)
    force(h, -1)
    yield 2
    for k in range(8):
        shot(h, "turn_%d" % k)
        yield 1
    t0 = h.u16(h.syms["gAreaUpdateCounter"])
    yield 30
    res.check("the turn plays (one frame a game frame)", h.u16(h.syms["gAreaUpdateCounter"]) - t0 & 0xFFFF >= 14,
              "%d game frames in 30" % ((h.u16(h.syms["gAreaUpdateCounter"]) - t0) & 0xFFFF))


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
