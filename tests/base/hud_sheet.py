#!/usr/bin/env python3
"""Shots for the HUD sheet (hud_sheet_compose.py): each character's top row (the lives' head beside the coins and
stars), the power meter at 8 / 4 / 1 wedges (the pulse at two moments), the coins close up (a yellow and a red one in
front of Mario) and a few frames of their turn. Resolution from M64_RES (the harness), the plugin from --gfx.
usage: hud_sheet.py ROM OUTDIR [--gfx gliden64] [--chars N]     (N characters: 1 Mario only, 4 all)"""
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] not in ("--gfx", "--chars")]
rom, out = args[0], args[1]
NCH = int(sys.argv[sys.argv.index("--chars") + 1]) if "--chars" in sys.argv else 4
os.makedirs(out, exist_ok=True)
res = E.Result("hud_sheet")
NAMES = ["mario", "dario", "trump", "elon"]


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))


def ms(h, off):
    return h.syms["gMarioStates"] + off


def objects(h, bhv_name):
    """the active objects running a behavior (gObjectPool)"""
    pool = h.syms["gObjectPool"]
    seg = h.syms[bhv_name]
    bhv = ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF
    return [pool + 0x260 * i for i in range(240) if h.u16(pool + 0x260 * i + 0x74) & 1
            and h.u32(pool + 0x260 * i + 0x20C) == bhv]


def char_cur(h):
    return h.s32(h.syms["gE64Char"])


def wait_select(h, frames=900):
    b = h.syms["gE64Char"]
    for _ in range(frames):
        yield 1
        if h.s32(b + 0x10) and h.s32(b + 0x20) > 20:
            return


def pick(h, target):
    b = h.syms["gE64Char"]
    for _ in range(8):
        if h.s32(b + 0x14) == target:
            break
        yield from T.tap(h, H.R_DPAD, 3, 8)
    yield 20
    yield from T.tap(h, H.A, 3, 4)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 40


def game_over(h):
    h.w8(ms(h, 0xAD), 0)
    h.w16(ms(h, 0xAE), 0x00FF)
    yield from wait_select(h)


def top_row(h, who):
    h.w16(ms(h, 0xAE), 0x0880)
    h.w8(ms(h, 0xAD), 4)
    yield 150                                # (the meter hides at full health)
    shot(h, "top_%s" % who)


def meter(h, who):
    h.w16(ms(h, 0xAE), 0x0880)
    yield 150
    h.w16(ms(h, 0xAE), 0x0480)               # 4 wedges: it pops up at the centre, then settles
    yield 12
    shot(h, "meter_pop_%s" % who)
    yield 90
    shot(h, "meter_half_%s" % who)
    h.w16(ms(h, 0xAE), 0x0180)               # 1 wedge: the red pulse
    yield 30
    shot(h, "meter_one_a_%s" % who)
    yield 5
    shot(h, "meter_one_b_%s" % who)
    h.w16(ms(h, 0xAE), 0x0780)               # 7, then healed to 8: it shows 8 a moment before it hides
    yield 60
    h.w16(ms(h, 0xAE), 0x0880)
    yield 6
    shot(h, "meter_full_%s" % who)
    yield 150


def coins(h):
    """a yellow and a red coin between Mario and the camera, side by side; then a few frames of the turn"""
    yield 30
    ys, rs = objects(h, "bhvYellowCoin"), objects(h, "bhvRedCoin")
    res.check("coins found", len(ys) > 0 and len(rs) > 0, "yellow %d red %d" % (len(ys), len(rs)))
    m = E.pos(h)
    L = h.syms["gLakituState"]
    c = (h.f32(L + 0x0C), h.f32(L + 0x10), h.f32(L + 0x14))
    dx, dz = c[0] - m[0], c[2] - m[2]
    d = (dx * dx + dz * dz) ** 0.5 or 1.0
    px, pz = -dz / d, dx / d                    # (sideways on the screen)
    bx, bz = m[0] + dx * 0.45, m[2] + dz * 0.45
    if ys and rs:
        for o, side in ((ys[0], -1.0), (rs[0], 1.0)):
            h.wf32(o + 0xA0, bx + px * 60.0 * side)
            h.wf32(o + 0xA4, m[1] + 110.0)
            h.wf32(o + 0xA8, bz + pz * 60.0 * side)
    yield 4
    for k in range(6):
        shot(h, "coins_%d" % k)
        yield 1


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 40
    yield from top_row(h, "mario")
    yield from meter(h, "mario")
    yield from coins(h)
    for c in range(1, NCH):
        yield from game_over(h)
        yield from pick(h, c)
        res.check("%s plays" % NAMES[c], char_cur(h) == c, str(char_cur(h)))
        yield from top_row(h, NAMES[c])
        h.w16(ms(h, 0xAE), 0x0480)
        yield 100
        shot(h, "meter_half_%s" % NAMES[c])


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
