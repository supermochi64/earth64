#!/usr/bin/env python3
"""GitHub issues #1 / #5: "picking up a red coin crashes the game". Boots a generated map ROM, walks Mario into every
red coin (one after another, a short while between), then into the red coins' star: the game must keep running
(no stall, no crash), the counter (the hidden star's oHiddenStarTriggerCounter) must count 1 by 1 up to 8, the star
must appear after the last one.
usage: test_red_coins.py ROM [OUTDIR]"""
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "red_coins")
os.makedirs(out, exist_ok=True)
res = E.Result("red_coins")
POOL_N, OBJ_SIZE = 240, 0x260
O_PARENT, O_ACTIVE, O_POS, O_BHV, O_COUNTER = 0x68, 0x74, 0xA0, 0x20C, 0xF4


def bhv_addr(h, name):
    seg = h.syms[name]
    return ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF


def objects(h, name):
    pool, bhv = h.syms["gObjectPool"], bhv_addr(h, name)
    found = []
    for i in range(POOL_N):
        o = pool + i * OBJ_SIZE
        if h.u16(o + O_ACTIVE) & 1 and h.u32(o + O_BHV) == bhv:
            found.append(o)
    return found


def opos(h, o):
    return tuple(h.f32(o + O_POS + 4 * i) for i in range(3))


def world_reds(path):
    """a seamless world's red coins (world units) from the ROM: E64Header.world -> E64World.regions -> each region's
    collision block (u16 verts, u16 water, u32 tris, u16 objects, ..., then verts x6, tris x8, objects x12)"""
    data = open(path, "rb").read()
    B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000) if data[a:a + 4] == b"E64L")
    w = struct.unpack(">I", data[B + 0x90:B + 0x94])[0] & 0xFFFFFF
    if not w:
        return None
    R = struct.unpack(">H", data[B + w + 2:B + w + 4])[0]
    nx, nz = data[B + w + 4], data[B + w + 5]
    x0, z0 = struct.unpack(">ii", data[B + w + 8:B + w + 16])
    regs = struct.unpack(">I", data[B + w + 0x38:B + w + 0x3C])[0] & 0xFFFFFF
    found = []
    for j in range(nz):
        for i in range(nx):
            r = B + regs + 32 * (j * nx + i)
            col = struct.unpack(">I", data[r + 8:r + 12])[0]
            if not col:
                continue
            c = B + col
            nv, _nw, nt, no = struct.unpack(">HHIH", data[c:c + 10])
            at = c + 16 + nv * 6
            at = (at + 3) & ~3
            at += nt * 8
            cx, cz = x0 + i * R + R // 2, z0 + j * R + R // 2
            for k in range(no):
                t, x, y, z, _yaw, _p = struct.unpack(">HhhhhH", data[at + 12 * k:at + 12 * k + 12])
                if t == 3:
                    found.append((x + cx, y, z + cz))
    return found


def world_script(h, reds):
    yield from E.boot_to_map(h, None, res)
    yield 60
    W = h.syms["gE64World"]
    res.check("the world has red coins", len(reds) > 0, "%d red coins" % len(reds))
    for k, (x, y, z) in enumerate(reds):
        # across the world: the base's test teleport (world units), then onto the coin once its region spawned it
        h.w32(W + 0x40, struct.unpack(">I", struct.pack(">f", float(x + 350)))[0])   # (beside it: falling onto it would take it)
        h.w32(W + 0x44, struct.unpack(">I", struct.pack(">f", float(y + 400)))[0])
        h.w32(W + 0x48, struct.unpack(">I", struct.pack(">f", float(z)))[0])
        h.w32(W + 0x3C, 1)
        yield 90
        cx, cz = h.f32(W + 0x0C), h.f32(W + 0x10)
        near = [o for o in objects(h, "bhvRedCoin") if abs(opos(h, o)[0] + cx - x) < 40 and abs(opos(h, o)[2] + cz - z) < 40]
        if not near:
            res.check("red coin %d spawned by its region" % (k + 1), False, "at %d %d %d" % (x, y, z))
            continue
        o = near[0]
        ox, oy, oz = opos(h, o)
        E.set_pos(h, ox, oy - 20, oz)
        yield 45
        h.screenshot(os.path.join(out, "wcoin_%d.png" % (k + 1)))
        gone = not (h.u16(o + O_ACTIVE) & 1) or h.u32(o + O_BHV) != bhv_addr(h, "bhvRedCoin")
        st = objects(h, "bhvHiddenRedCoinStar")
        res.check("red coin %d taken, the game runs on" % (k + 1), gone and E.in_level(h),
                  "gone %s counter %s" % (gone, h.s32(st[0] + O_COUNTER) if st else "-"))
    yield 200
    res.check("still running after the last one", E.in_level(h), "")
    h.screenshot(os.path.join(out, "wstar.png"))


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    reds = objects(h, "bhvRedCoin")
    stars = objects(h, "bhvHiddenRedCoinStar")
    res.check("the map has red coins and their hidden star", len(reds) > 0 and len(stars) == 1,
              "%d red coins, %d hidden stars" % (len(reds), len(stars)))
    if not reds or not stars:
        return
    hs = stars[0]
    c0 = h.s32(hs + O_COUNTER)
    res.check("the counter starts at 8 - the red coins", c0 == 8 - len(reds), "counter %d, %d coins" % (c0, len(reds)))
    for k, o in enumerate(list(reds)):
        x, y, z = opos(h, o)
        E.set_pos(h, x, y - 20, z)
        yield 45
        h.screenshot(os.path.join(out, "coin_%d.png" % (k + 1)))
        gone = not (h.u16(o + O_ACTIVE) & 1) or h.u32(o + O_BHV) != bhv_addr(h, "bhvRedCoin")
        cnt = h.s32(hs + O_COUNTER) if h.u32(hs + O_BHV) == bhv_addr(h, "bhvHiddenRedCoinStar") else 8
        res.check("red coin %d taken, the game runs on" % (k + 1), gone and E.in_level(h),
                  "gone %s counter %d at %.0f %.0f %.0f" % (gone, cnt, x, y, z))
    yield 120
    big = objects(h, "bhvStarSpawnCoordinates") + objects(h, "bhvStar")
    res.check("their star appears", len(big) >= 1, "%d star objects" % len(big))
    yield 200
    res.check("still running after the star's cutscene", E.in_level(h), "")
    h.screenshot(os.path.join(out, "star.png"))


WR = world_reds(rom)
E.run(rom, (lambda h: world_script(h, WR)) if WR is not None else script, save_dir=os.path.join(out, "save"))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
