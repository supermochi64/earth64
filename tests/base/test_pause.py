#!/usr/bin/env python3
"""The course pause panel (ingame_menu.c + e64_plane.c / e64_chars.c): every line in every state. On foot, in the
car, in the jet, in the water and in the air Mario pauses (START: the big map, Z: the panel), goes down to each line
and picks it (A; on a blocked CHARACTER also START), and the outcome must be that line's and only that line's:
CONTINUE and CAMERA change nothing, CALL A PLANE (only offered where L would call one) brings the jet, CHARACTER
opens the select screen on foot and is refused in a vehicle, EXIT COURSE leaves. After every pick the game runs a
few seconds with the usual buttons (Z to get out, A) and no jet may come unasked (A-010: closing the panel on the
car's CHARACTER line armed CALL A PLANE, line 4 on foot, and a jet came the moment he got out).
usage: test_pause.py ROM [OUTDIR]"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "pause")
os.makedirs(out, exist_ok=True)
res = E.Result("pause")
SPAWN = (0, 0, 1500)
CAR = (600, 0, 1200)
POOL = (-7500, -7500)
MS_NONE, MS_BOARD, MS_FLY = 0, 1, 2
CONT, EXIT, CAMERA, PLANE, CHARACTER = "CONTINUE", "EXIT COURSE", "CAMERA", "CALL A PLANE", "CHARACTER"
ACT_FLAG_SWIMMING, ACT_FLAG_INTANGIBLE, ACT_FLAG_AIR = 0x2000, 0x1000, 0x800


def pl(h, off):
    return h.s32(h.syms["gE64Plane"] + off)


def ch(h, off):
    return h.s32(h.syms["gE64Char"] + off)


def jets(h):
    return dict(summons=pl(h, 0x64), count=pl(h, 0x58), mstate=pl(h, 0x30))


def state_of(h):
    a = E.action(h)
    if a == E.ACT_E64_DRIVE:
        return "jet" if pl(h, 0x30) in (MS_BOARD, MS_FLY) else "car"
    if a & ACT_FLAG_SWIMMING:
        return "water"
    if a & ACT_FLAG_AIR:
        return "air"
    return "foot"


def lines_for(state):
    """the panel's lines in a state: CALL A PLANE only where L would call a jet (on foot; in the air there is no
    panel at all: SM64 shows it only for actions with PAUSE_EXIT)"""
    if state == "foot":
        return [CONT, EXIT, CAMERA, PLANE, CHARACTER]
    if state == "air":
        return []
    return [CONT, EXIT, CAMERA, CHARACTER]


# ---------------------------------------------------------------------------------------------- getting into a state
def settle(h, frames=600):
    for _ in range(frames):
        yield 2
        if E.play_mode(h) == 0 and (E.ready(h) or E.action(h) == E.ACT_E64_DRIVE or E.action(h) & ACT_FLAG_SWIMMING):
            break
    yield 10


def leave_vehicle(h):
    for _ in range(3):
        if E.action(h) != E.ACT_E64_DRIVE and pl(h, 0x30) == MS_NONE:
            return
        yield from T.tap(h, H.Z, 3, 70)
    yield 30


def to_foot(h):
    yield from leave_vehicle(h)
    m = h.syms["gMarioStates"]
    E.set_pos(h, *SPAWN)
    for off in (0x48, 0x4C, 0x50, 0x54):     # (still: no velocity)
        h.wf32(m + off, 0.0)
    h.w32(m + T.Mario.ACTION, 0x0C400201)   # ACT_IDLE
    yield 40
    yield from settle(h)


def to_car(h):
    if state_of(h) == "car":
        return
    yield from to_foot(h)
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)


def to_jet(h):
    if state_of(h) == "jet":
        return
    yield from to_foot(h)
    yield from T.tap(h, H.L, 3, 10)      # (the spawn's square is open: the jet comes on the spot)
    for _ in range(60):
        if pl(h, 0x30) == MS_FLY:
            break
        yield 2
    yield 20


def to_water(h):
    if state_of(h) == "water":
        return
    yield from to_foot(h)
    E.set_pos(h, POOL[0], 300, POOL[1])
    yield 30
    # (the pool is shallow: Mario wades; put him under the surface swimming, as in a deep lake)
    E.set_pos(h, POOL[0], 20, POOL[1])
    h.w32(h.syms["gMarioStates"] + T.Mario.ACTION, 0x380022C0)   # ACT_WATER_IDLE
    yield 20


def to_air(h):
    yield from to_foot(h)
    h.press(H.A)
    yield 4


ENTER = dict(foot=to_foot, car=to_car, jet=to_jet, water=to_water, air=to_air)


# ---------------------------------------------------------------------------------------------- the panel
def open_panel(h):
    yield from T.tap(h, H.START, 2, 16)
    yield from T.tap(h, H.Z, 2, 16)


def down(h, n):
    for _ in range(n):
        h.press(0, (0, -80))
        yield 5
        h.release()
        yield 8


def goto_line(h, k):
    """the cursor to line k (1 ..), a stick tap at a time, watching gMenuLineNum"""
    for _ in range(20):
        cur = h.u8(h.syms["gMenuLineNum"])
        if cur == k:
            return
        h.press(0, (0, -80 if cur < k else 80))
        yield 5
        h.release()
        yield 8


def unasked_jet(h, before, frames=150):
    """the game runs on with Z (out of a vehicle) and A: no jet may come"""
    yield from T.tap(h, H.Z, 3, 40)
    yield from T.tap(h, H.A, 3, 40)
    yield frames - 86
    return jets(h)["summons"] != before["summons"] or jets(h)["count"] > before["count"]


def a010(h):
    """the auditor's repro (A-010): in the car, the panel, the stick down to the last line (CHARACTER, dimmed), A, START
    to close, Z to get out: no jet may come"""
    yield from to_car(h)
    res.check("A-010: in the car", state_of(h) == "car", "action %x" % E.action(h))
    before = jets(h)
    yield from open_panel(h)
    yield from down(h, 6)
    yield from T.tap(h, H.A, 3, 10)
    yield from T.tap(h, H.START, 3, 20)
    yield from T.tap(h, H.Z, 3, 10)
    yield 120
    res.check("A-010: closing the car's panel on CHARACTER, then Z: no jet comes", jets(h)["summons"] == before["summons"]
              and jets(h)["count"] == before["count"] and pl(h, 0x30) == MS_NONE,
              "summons %d -> %d, jets %d -> %d, mstate %d" % (before["summons"], jets(h)["summons"], before["count"], jets(h)["count"], pl(h, 0x30)))
    h.screenshot(os.path.join(out, "a010_after_z.png"))


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    yield from a010(h)
    for state in ("foot", "car", "jet", "water", "air"):
        expect = lines_for(state)
        picks = [k for k in range(len(expect)) if expect[k] != EXIT] if expect else [0]
        for k in picks:
            what = expect[k] if expect else CONT
            yield from ENTER[state](h)
            got = state_of(h)
            res.check("%s: Mario is %s" % (state, state), got == state, "action %x mstate %d" % (E.action(h), pl(h, 0x30)))
            if got != state:
                continue
            before = jets(h)
            yield from open_panel(h)
            yield from down(h, 6)          # (the cursor stops at the last line: how many there are)
            last = h.u8(h.syms["gMenuLineNum"])
            if expect:
                res.check("%s: the panel has %d lines (%s)" % (state, len(expect), ", ".join(expect)), last == len(expect),
                          "the cursor stopped at line %d" % last)
            yield from goto_line(h, k + 1)
            if expect:
                res.check("%s: the cursor on line %d (%s)" % (state, k + 1, what), h.u8(h.syms["gMenuLineNum"]) == k + 1,
                          "line %d" % h.u8(h.syms["gMenuLineNum"]))
            h.screenshot(os.path.join(out, "%s_%d_%s.png" % (state, k + 1, what.replace(" ", "_").lower())))
            yield from T.tap(h, H.A, 3, 12)
            name = "%s, line %d %s" % (state, k + 1, what)
            if what == CHARACTER and state in ("car", "jet"):
                res.check(name + ": refused, the panel stays with a note", E.play_mode(h) == 2 and ch(h, 0x34) > 0 and ch(h, 0x10) == 0,
                          "mode %d note %d selecting %d" % (E.play_mode(h), ch(h, 0x34), ch(h, 0x10)))
                yield from T.tap(h, H.START, 3, 20)      # (closed on that line)
                res.check(name + ": START closes it, still in the %s" % state, E.play_mode(h) == 0 and state_of(h) == state,
                          "mode %d action %x" % (E.play_mode(h), E.action(h)))
            elif what == CHARACTER:
                for _ in range(120):
                    yield 1
                    if ch(h, 0x10):
                        break
                res.check(name + ": the select screen", ch(h, 0x10) != 0, "selecting %d" % ch(h, 0x10))
                yield 40
                yield from T.tap(h, H.B, 3, 10)          # (B: back as he was)
                for _ in range(900):
                    yield 1
                    if E.ready(h) and not ch(h, 0x10):
                        break
                yield 30
                res.check(name + ": B goes back into the level", E.in_level(h) and not ch(h, 0x10), "level %d mode %d" % (E.level(h), E.play_mode(h)))
                before = jets(h)
            elif what == PLANE:
                for _ in range(60):
                    yield 1
                    if pl(h, 0x30) == MS_FLY:
                        break
                res.check(name + ": the jet comes, Mario in it", jets(h)["summons"] == before["summons"] + 1 and pl(h, 0x30) == MS_FLY,
                          "summons %d -> %d mstate %d" % (before["summons"], jets(h)["summons"], pl(h, 0x30)))
                yield from leave_vehicle(h)
                continue
            else:   # CONTINUE, CAMERA
                yield 10
                res.check(name + ": the game goes on, nothing else", E.play_mode(h) == 0 and (state == "air" or state_of(h) == state),
                          "mode %d action %x" % (E.play_mode(h), E.action(h)))
            came = yield from unasked_jet(h, before)
            res.check(name + ": no jet comes unasked afterwards", not came,
                      "summons %d -> %d, jets %d -> %d" % (before["summons"], jets(h)["summons"], before["count"], jets(h)["count"]))
            h.screenshot(os.path.join(out, "%s_%d_after.png" % (state, k + 1)))
    # EXIT COURSE (last: it leaves the level)
    yield from to_foot(h)
    yield from open_panel(h)
    yield from goto_line(h, 2)
    yield from T.tap(h, H.A, 3, 10)
    left = False
    for _ in range(300):
        yield 1
        if not E.in_level(h):
            left = True
            break
    res.check("foot, line 2 EXIT COURSE: leaves the level", left, "level %d mode %d" % (E.level(h), E.play_mode(h)))


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
