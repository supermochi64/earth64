#!/usr/bin/env python3
"""The compact HUD's states for the review sheet (hud_states_compose.py), on the test map: standing (all shown),
running (all hidden), a coin picked up while running (the coins alone), a red coin found (the red row), the shotgun
held while running (the weapon row alone), the power meter after a hit, the car standing (dial + counters + radar)
and driving, the jet in the chase view. Each state's shot goes to OUTDIR/<state>.png and its element boxes
(e64_hud.c gE64HudBoxes) to OUTDIR/boxes.json. Works on an older base too (no compact HUD: the same moves).
Resolution from M64_RES (the harness), the plugin from --gfx.
usage: hud_states.py ROM OUTDIR [--gfx gliden64]"""
import json
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
res = E.Result("hud_states")
NAMES = ["", "lives", "coins", "stars", "power", "camera", "radar", "dial", "prompt", "ribbon", "alt", "attitude",
         "throttle", "stall", "dash", "timer", "keys", "sel_title", "sel_name", "sel_prompt", "gauges", "glass",
         "weapon", "aim", "boss", "textbox", "reds"]
CAR = (600, 0, 1200)
PLANE = (-3000, 0, 3500)
BOXES = {}


def ms(h, off):
    return h.syms["gMarioStates"] + off


def boxes(h):
    if "gE64HudBoxes" not in h.syms:
        return []
    b = h.syms["gE64HudBoxes"] + 392
    n = h.s32(b + 4)
    o = []
    for i in range(min(n, 32)):
        e = b + 8 + 12 * i
        bid = h.s16(e)
        o.append([NAMES[bid] if 0 <= bid < len(NAMES) else str(bid), h.s16(e + 2), h.s16(e + 4), h.s16(e + 6), h.s16(e + 8)])
    return o


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))
    BOXES[name] = boxes(h)
    print("shot", name, BOXES[name], flush=True)


def run_frames(h, n, stick=(0, 80), buttons=0):
    for _ in range(n):
        h.press(buttons, stick)
        yield 1


def red_star(h):
    """the hidden red-coin star (its trigger counter: the red coins found)"""
    pool = h.syms["gObjectPool"]
    seg = h.syms["bhvHiddenRedCoinStar"]
    bhv = ((h.u32(h.syms["sSegmentTable"] + 4 * (seg >> 24)) + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF
    for i in range(240):
        o = pool + 0x260 * i
        if h.u16(o + 0x74) & 1 and h.u32(o + 0x20C) == bhv:
            return o
    return None


def script(h):
    yield from E.boot_to_map(h, None, res)
    h.w16(ms(h, 0xAE), 0x0880)
    yield 120
    shot(h, "stand")
    # running (a circle: he stays on the open ground near the spawn)
    yield from run_frames(h, 40, (60, 60))
    shot(h, "run")
    # a coin while running: the coins show alone
    h.w16(ms(h, 0xA8), h.s16(ms(h, 0xA8)) + 1)
    yield from run_frames(h, 14, (-60, 60))
    shot(h, "coin")
    yield from run_frames(h, 100, (-60, -60))
    # a red coin found (+2 coins, as a real one): the red row with them
    rs = red_star(h)
    res.check("the red-coin star", rs is not None)
    if rs is not None:
        h.w32(rs + 0xF4, h.s32(rs + 0xF4) + 1)       # (one of the map's red coins)
    h.w16(ms(h, 0xA8), h.s16(ms(h, 0xA8)) + 2)
    yield from run_frames(h, 14, (60, -60))
    shot(h, "red")
    yield from run_frames(h, 100, (60, 60))
    # the shotgun out, running: the weapon row stays
    h.release()
    yield 4
    yield from T.tap(h, H.R_DPAD, 2, 2)
    yield from T.tap(h, H.R_DPAD, 2, 20)
    yield from run_frames(h, 40, (-60, 60))
    shot(h, "weapon_run")
    h.release()
    yield 70
    shot(h, "weapon_stand")
    yield from T.tap(h, H.R_DPAD, 2, 30)      # back to the fists
    # the power meter after a hit (standing: everything shown)
    yield 60
    h.w16(ms(h, 0xAE), 0x0480)
    yield 12
    shot(h, "hit")
    yield 60
    shot(h, "hurt")
    h.w16(ms(h, 0xAE), 0x0880)
    yield 150
    # the car: standing in it (dial, counters, radar), then driving
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    shot(h, "car_prompt")
    yield from T.tap(h, H.B, 3, 40)
    yield 70
    shot(h, "car_stand")
    for f in range(30):
        h.press(H.A, (0, 0))
        yield 2
    shot(h, "drive")
    h.release()
    yield 90
    yield from T.tap(h, H.Z, 3, 60)          # out
    yield 60
    # the jet: chase view, the throttle up
    yield from E.walk_to(h, PLANE[0] + 700, PLANE[2] - 500, frames=900, radius=60, mag=80)
    yield from E.walk_to(h, PLANE[0] + 150, PLANE[2] - 200, frames=500, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    yield 30
    for f in range(40):
        h.press(H.A, (0, 0))
        yield 2
    shot(h, "fly")
    h.release()
    yield 60
    shot(h, "fly_idle")
    json.dump(BOXES, open(os.path.join(out, "boxes.json"), "w"), indent=1)


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
