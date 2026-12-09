#!/usr/bin/env python3
"""The Shoggoth World hack's compact HUD (sm64-master, branch shoggoth: src/game/shoggoth/hud_compact.c), the same
states as hud_states.py for the review sheet: standing (all shown), running (hidden), a coin picked up while running,
a red coin found, the power meter after a hit. Tokyo (level 40, the red-coin star's act).
usage: shoggoth_hud_states.py SHOGGOTH_ROM OUTDIR [--gfx gliden64]      (M64_ELF: its ELF, M64_RES as the harness)"""
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.environ.get("E64_HARNESS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
os.environ.setdefault("SDL_VIDEODRIVER", "offscreen")
from harness import Harness  # noqa: E402
import harness as H  # noqa: E402
import testlib as T  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
ok = [True]


def ms(h, off):
    return h.syms["gMarioStates"] + off


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))
    print("shot", name, flush=True)


def run_frames(h, n, stick=(0, 80)):
    for _ in range(n):
        h.press(0, stick)
        yield 1


def red_star(h):
    pool = h.syms["gObjectPool"]
    seg = h.syms["bhvHiddenRedCoinStar"]
    bhv = ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF
    for i in range(240):
        o = pool + 0x260 * i
        if h.u16(o + 0x74) & 1 and h.u32(o + 0x20C) == bhv:
            return o
    return None


def script(h):
    yield from T.boot_to_level(h, 40, act=3)
    h.w16(ms(h, 0xAE), 0x0880)
    yield 120
    shot(h, "stand")
    yield from run_frames(h, 40, (60, 60))
    shot(h, "run")
    h.w16(ms(h, 0xA8), h.s16(ms(h, 0xA8)) + 1)
    yield from run_frames(h, 14, (-60, 60))
    shot(h, "coin")
    yield from run_frames(h, 100, (-60, -60))
    rs = red_star(h)
    print("red star", hex(rs) if rs else None, flush=True)
    if rs is None:
        ok[0] = False
    else:
        h.w32(rs + 0xF4, h.s32(rs + 0xF4) + 1)
    h.w16(ms(h, 0xA8), h.s16(ms(h, 0xA8)) + 2)
    yield from run_frames(h, 14, (60, -60))
    shot(h, "red")
    h.release()
    yield 120
    shot(h, "stand_red")
    h.w16(ms(h, 0xAE), 0x0480)
    yield 12
    shot(h, "hit")
    yield 60
    shot(h, "hurt")


Harness(rom).run(script)
print("RESULT", "PASS" if ok[0] else "FAIL")
