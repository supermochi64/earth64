#!/usr/bin/env python3
"""The boot (docs/knowledge/engineering/boot-and-logo.md): power on -> the EARTH 64 logo (zoom-in, hold, zoom-out,
shot at each) -> the map level with no input at all, save file A; START skips the logo; a game over goes back
through the logo into the map (no Mario head, no file select) with the lives refilled.
usage: test_logo.py ROM [OUTDIR]"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "logo")
os.makedirs(out, exist_ok=True)
res = E.Result("logo")
SHOTS = {8: "logo_1_zoom_in.png", 50: "logo_2_hold.png", 92: "logo_3_zoom_out.png"}


def colours(path):
    """counts of the logo's toy colours in the upper (EARTH) and lower (64) part of a screenshot"""
    from PIL import Image
    im = Image.open(path).convert("RGB")
    w, h = im.size
    px = im.load()
    c = dict(red=0, yellow=0, green=0, blue=0, low_green=0, low_blue=0)
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            r, g, b = px[x, y]
            top = y < h * 0.52
            if r > 170 and g < 90 and b < 90 and top:
                c["red"] += 1
            elif r > 170 and g > 140 and b < 80 and top:
                c["yellow"] += 1
            elif g > 120 and r < 110 and b < 110:
                c["green" if top else "low_green"] += 1
            elif b > 170 and r < 110 and g > 80:
                c["blue" if top else "low_blue"] += 1
    return c


def logo_then_level(h, shots, max_frames=600):
    """-> (first logo frame seen at game frame, frames until in the level, highest logo frame)"""
    t0, logo_at, top = h.u32("gGlobalTimer"), None, 0
    for i in range(max_frames):
        yield 1
        E.pass_select(h)
        lf = h.s16("sLogoFrame")
        if E.level(h) == E.LEVEL_INTRO and lf > 0:
            if logo_at is None:
                logo_at = i
            top = max(top, lf)
            if shots and lf in SHOTS and not os.path.exists(os.path.join(out, SHOTS[lf])):
                h.screenshot(os.path.join(out, SHOTS[lf]))
        if E.ready(h):
            return logo_at, h.u32("gGlobalTimer") - t0, top
    return logo_at, None, top


def script(h):
    for f in SHOTS.values():
        if os.path.exists(os.path.join(out, f)):
            os.remove(os.path.join(out, f))
    logo_at, frames, top = yield from logo_then_level(h, True)
    res.check("the logo shows at power-on", logo_at is not None and logo_at < 40, "first logo frame at %s" % logo_at)
    res.check("the logo plays to its zoom-out", top >= E.LOGO_OUT, "logo frame %d" % top)
    # (the character select screen in between: e64lib.pass_select presses A on it)
    res.check("then the select screen, then the map level", frames is not None and frames < 400, "%s game frames" % frames)
    res.check("save file A", h.s16("gCurrSaveFileNum") == 1, str(h.s16("gCurrSaveFileNum")))
    res.check("Mario stands in the map", E.in_level(h) and (E.action(h) & 0x1C0) == 0, "%x" % E.action(h))
    hold = os.path.join(out, SHOTS[50])
    if os.path.exists(hold):
        c = colours(hold)
        print("logo colours", c, flush=True)
        res.check("logo: red, yellow, green, blue letters", min(c["red"], c["yellow"], c["green"], c["blue"]) > 400, str(c))
        res.check("logo: the 64 is land and ocean", c["low_green"] > 600 and c["low_blue"] > 600, str(c))
    yield 30
    h.screenshot(os.path.join(out, "logo_4_level.png"))

    # a game over (no lives left) -> the logo again -> the map, lives refilled
    lives = h.u8(h.syms["gMarioStates"] + 0xAD)
    h.w8(h.syms["gMarioStates"] + 0xAD, 0)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x00FF)
    seen_logo, seen_menu = False, False
    for i in range(1200):
        yield 1
        E.pass_select(h)
        if h.s16("sLogoFrame") > 0:   # (gCurrLevelNum stays the map's during it)
            seen_logo = True
        if h.u32("gCurrDemoInput") != 0:
            seen_menu = True
        if seen_logo and E.ready(h):
            break
    yield 30
    res.check("game over -> the logo -> the map", seen_logo and E.in_level(h), "level %d" % E.level(h))
    res.check("lives refilled after the game over", h.u8(h.syms["gMarioStates"] + 0xAD) == 4,
              "%d (before %d)" % (h.u8(h.syms["gMarioStates"] + 0xAD), lives))
    res.check("no demo started", not seen_menu)


if "--skip" not in sys.argv:
    E.run(rom, script, save_dir=os.path.join(out, "save"))
    # START skips the logo: a new power-on, in a process of its own (one emulator per process)
    import subprocess
    r = subprocess.run([sys.executable, __file__, rom, out, "--skip"], capture_output=True, text=True)
    print("\n".join(l for l in r.stdout.splitlines() if l.startswith(("PASS", "FAIL"))), flush=True)
    res.check("START skip run", r.returncode == 0)
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)

res2 = E.Result("logo_skip")


def script2(h):
    for _ in range(300):
        yield 1
        E.pass_select(h)
        if E.level(h) == E.LEVEL_INTRO and h.s16("sLogoFrame") >= 12:
            break
    yield from T.tap(h, H.START, 3, 1)
    logo_at, frames, top = yield from logo_then_level(h, False)
    res2.check("START skips the logo", frames is not None and frames < 220, "%s game frames to the map (the select screen between)" % frames)
    res2.check("not paused in the map after the skip", E.play_mode(h) == 0 and E.in_level(h), "play mode %d" % E.play_mode(h))


E.run(rom, script2, save_dir=os.path.join(out, "save2"))
sys.exit(0 if res2.ok() else 1)
