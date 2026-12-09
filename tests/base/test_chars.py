#!/usr/bin/env python3
"""Who plays (docs/CHARACTERS.md, base/src/earth64/e64_chars.c): power on -> the logo -> the character select
screen (shot) -> pick each of the four in turn and check the right lists are in Mario's graph (segment 6 holds the
character's bytes, the recorded nodes point into it; Mario: his own), the head on the HUD, the moves (walk, jump,
punch); the choice is saved: a new power-on (a new emulator process) starts the select screen on it; the pause
menu's CHARACTER goes to the select screen and back to the same spot.
usage: test_chars.py ROM [OUTDIR] [--reboot]"""
import math
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else os.path.join(E.OUT, "tests", "chars")
os.makedirs(out, exist_ok=True)
save = os.path.join(out, "save")
NAMES = ["mario", "dario", "trump", "elon"]
res = E.Result("chars")


def st(h):
    b = h.syms["gE64Char"]
    v = [h.s32(b + 4 * i) for i in range(12)]
    return dict(current=v[0], loaded=v[1], patched=v[2], bufBytes=v[3] & 0xFFFFFFFF, selecting=v[4], cursor=v[5],
                saved=v[6], returning=v[7], frames=v[8], confirmed=v[9], startChar=v[10], selPool=v[11] & 0xFFFFFFFF)


def node_dls(h, n=8):
    """the lists the recorded nodes of Mario's graph point at (n of them, spread over the record)"""
    rec, root, count = h.syms["sE64CharRec"], h.u32("sE64CharRecRoot"), h.s32("sE64CharRecCount")
    step = max(1, count // n)
    return [h.u32((root + 4 * h.u16(rec + 4 * i)) & 0x7FFFFF) for i in range(0, count, step)][:n]


def wait_select(h, frames=900):
    for _ in range(frames):
        yield 1
        if st(h)["selecting"] and st(h)["frames"] > 20:
            return True
    return False


def anim_value(h, anim, chan, frame):
    """one value of an animation's channel (its index/values pointers are physical on this screen)"""
    ix, vals = h.u32(anim + 0x10) | 0x80000000, h.u32(anim + 0x0C) | 0x80000000
    n, o = h.u16(ix + 4 * chan), h.u16(ix + 4 * chan + 2)
    return h.s16(vals + 2 * (o + min(frame, n - 1)))


def peace_facing(h, target):
    """chosen with A: the peace sign faces the camera (Dec 2026: towards the player, not to the
    right side). The credits' animation turns the body (channel 6) ~87 degrees; object yaw + that turn must point
    at the camera (within 25 degrees) once the spin is over; shots during it."""
    obj = h.syms["sE64SelObj"] + 0x60 * target
    shots, worst = 0, None
    for _ in range(70):
        yield 1
        frame = h.s16(obj + 0x40)
        if frame >= 92 and shots == 0 or frame >= 106 and shots == 1:
            h.screenshot(os.path.join(out, "peace_%s_%d.png" % (NAMES[target], shots)))
            shots += 1
        if frame >= 106:
            cam = h.syms["sE64SelCamPos"]
            cx, cz = h.f32(cam), h.f32(cam + 8)
            ox, oz = h.f32(obj + 0x20), h.f32(obj + 0x28)
            want = math.atan2(cx - ox, cz - oz)
            face = (h.s16(obj + 0x1C) + anim_value(h, h.u32(obj + 0x3C), 6, frame)) * math.pi / 32768.0
            d = abs((face - want + math.pi) % (2 * math.pi) - math.pi) * 180.0 / math.pi
            worst = d if worst is None else max(worst, d)
        if shots == 2 and frame >= 110:
            break
    res.check("%s: the peace sign faces the camera" % NAMES[target], worst is not None and worst < 25.0,
              "off by %s degrees" % ("%.1f" % worst if worst is not None else "?"))


def pick(h, target):
    """on the select screen: right until the cursor is on target, then A; -> in the map"""
    for _ in range(8):
        if st(h)["cursor"] == target:
            break
        yield from T.tap(h, H.R_DPAD, 3, 8)
    yield 20
    h.screenshot(os.path.join(out, "select_%s.png" % NAMES[target]))
    yield from T.tap(h, H.A, 3, 4)
    yield from peace_facing(h, target)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 20


def moves(h, c):
    """a walk, a jump and a punch with this character (no crash, Mario's actions as always)"""
    x0, y0, z0 = E.pos(h)
    h.press(0, (0, 80))
    yield 30
    x1, y1, z1 = E.pos(h)
    h.screenshot(os.path.join(out, "play_%s_walk.png" % NAMES[c]))
    h.release()
    yield 10
    yield from T.tap(h, H.A, 3, 1)
    top = 0
    for _ in range(25):
        yield 1
        top = max(top, E.pos(h)[1] - y0)
    h.screenshot(os.path.join(out, "play_%s_jump.png" % NAMES[c]))
    yield 30
    yield from T.tap(h, H.B, 3, 3)
    punch = E.action(h)
    yield 30
    res.check("%s: walks" % NAMES[c], abs(z1 - z0) + abs(x1 - x0) > 150, "moved %.0f" % (abs(z1 - z0) + abs(x1 - x0)))
    res.check("%s: jumps" % NAMES[c], top > 100, "%.0f up" % top)
    res.check("%s: punches" % NAMES[c], punch in (0x00800380, 0x00800457, 0x0080045F) or (punch & 0x00800000) != 0,
              "action %x" % punch)


def check_char(h, c):
    s = st(h)
    dls = node_dls(h)
    res.check("%s: the character plays" % NAMES[c], s["current"] == c and E.in_level(h), str(s))
    res.check("%s: the choice is saved" % NAMES[c], s["saved"] == c + 1, "saved %d" % s["saved"])
    if c == 0:
        res.check("mario: his own lists (segment 4), no buffer", all(d >> 24 == 0x04 for d in dls) and s["bufBytes"] == 0
                  and s["loaded"] == -1, " ".join("%08x" % d for d in dls))
    else:
        res.check("%s: Mario's graph draws the character's lists (segment 6)" % NAMES[c],
                  s["loaded"] == c and all(d >> 24 == 0x06 for d in dls) and s["patched"] > 200,
                  "loaded %d nodes %d %s" % (s["loaded"], s["patched"], " ".join("%08x" % d for d in dls[:4])))
        res.check("%s: one character's bytes in RAM (<= 80 KB)" % NAMES[c], 0 < s["bufBytes"] <= 80 * 1024, "%d" % s["bufBytes"])
    e = E.e64_state(h)
    print("RAM %s: poolFreeBefore %d cacheSize %d buf %d" % (NAMES[c], e["poolFreeBefore"], e["cacheSize"], s["bufBytes"]), flush=True)
    return e


def game_over(h):
    """no lives left and a death: the game over -> the logo -> the select screen"""
    h.w8(h.syms["gMarioStates"] + 0xAD, 0)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x00FF)
    for _ in range(600):
        yield 1
        if st(h)["selecting"]:
            break


def script(h):
    ok = yield from wait_select(h)
    res.check("power on -> the logo -> the select screen", ok and E.level(h) == E.LEVEL_INTRO, str(st(h)))
    s = st(h)
    res.check("a fresh save starts on the generator's character (Mario)", s["cursor"] == s["startChar"] == 0, str(s))
    res.check("the select screen loads its data (pool)", 0 < s["selPool"] < 400 * 1024, "%d bytes" % s["selPool"])
    yield 30
    h.screenshot(os.path.join(out, "select_screen.png"))
    ram = {}
    # Dario, Trump, Elon, then Mario again: each through a game over (the logo, the select screen)
    for i, c in enumerate([1, 2, 3, 0]):
        if i > 0:
            yield from game_over(h)
            ok = yield from wait_select(h)
            res.check("%s: game over -> the select screen, on the last choice" % NAMES[c], ok and st(h)["cursor"] == [1, 2, 3, 0][i - 1],
                      str(st(h)))
        yield from pick(h, c)
        ram[c] = check_char(h, c)
        h.screenshot(os.path.join(out, "play_%s.png" % NAMES[c]))
        yield from moves(h, c)
    if 0 in ram and 1 in ram:
        d = ram[0]["cacheSize"] - ram[1]["cacheSize"]
        same = ram[0]["poolFreeBefore"] == ram[1]["poolFreeBefore"]
        if ram[0]["cacheSize"] == 0 and ram[1]["cacheSize"] == 0:
            # (a map without pages: no page cache at all; the buffer comes out of the pool the level leaves free)
            res.check("a character's buffer comes out of the free pool only (no page cache on this map)", same,
                      "poolFreeBefore %d / %d" % (ram[0]["poolFreeBefore"], ram[1]["poolFreeBefore"]))
        else:
            print("RAM: a character costs the page cache %d bytes" % d, flush=True)
            res.check("a character's buffer comes out of the page cache only", 0 < d <= 80 * 1024 and same, "%d" % d)

    # Dario again, then the pause menu's CHARACTER: Elon, back at the same spot
    yield from game_over(h)
    yield from wait_select(h)
    yield from pick(h, 1)
    h.press(0, (60, 60))
    yield 40
    h.release()
    yield 30
    spot = E.pos(h)
    lives0 = h.u8(h.syms["gMarioStates"] + 0xAD)
    yield from T.tap(h, H.START, 3, 20)     # pause: the big map
    yield from T.tap(h, H.Z, 3, 20)         # the game's own panel
    for _ in range(6):                      # down to the last line: CHARACTER
        h.press(0, (0, -80))
        yield 5
        h.release()
        yield 8
    h.screenshot(os.path.join(out, "pause_character.png"))
    yield from T.tap(h, H.A, 3, 10)
    ok = yield from wait_select(h)
    res.check("pause CHARACTER -> the select screen (no logo)", ok and st(h)["returning"] == 1 and st(h)["cursor"] == 1, str(st(h)))
    h.screenshot(os.path.join(out, "select_from_pause.png"))
    yield from pick(h, 3)
    yield 20
    p = E.pos(h)
    d = ((p[0] - spot[0]) ** 2 + (p[2] - spot[2]) ** 2) ** 0.5
    res.check("back at the same spot as Elon", st(h)["current"] == 3 and d < 120 and E.in_level(h),
              "spot %s now %s (%.0f)" % (tuple(int(v) for v in spot), tuple(int(v) for v in p), d))
    res.check("the lives kept", h.u8(h.syms["gMarioStates"] + 0xAD) == lives0, "%d" % h.u8(h.syms["gMarioStates"] + 0xAD))
    h.screenshot(os.path.join(out, "back_at_spot_elon.png"))


def script_reboot(h):
    ok = yield from wait_select(h)
    s = st(h)
    res.check("reboot: the select screen starts on the saved character (Elon)", ok and s["saved"] == 4 and s["cursor"] == 3, str(s))
    yield from T.tap(h, H.A, 3, 4)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 20
    check_char(h, 3)


if "--reboot" in sys.argv:
    E.run(rom, script_reboot, save_dir=save)
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)

import shutil
shutil.rmtree(save, ignore_errors=True)
E.run(rom, script, save_dir=save)
import subprocess
r = subprocess.run([sys.executable, __file__, rom, out, "--reboot"], capture_output=True, text=True)
print("\n".join(l for l in r.stdout.splitlines() if l.startswith(("PASS", "FAIL", "RAM"))), flush=True)
res.check("reboot: the choice persists", r.returncode == 0)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
