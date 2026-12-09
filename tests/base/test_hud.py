#!/usr/bin/env python3
"""The HUD's layout (docs/knowledge/engineering/hud.md): in every state the elements' screen boxes (from the vertices
they really emit, e64_hud.c gE64HudBoxes; the radar, the power meter and the camera icon say theirs) keep 2 px of air
between them (the counters' own stack: 1 px, as in the Shoggoth hack) and stay inside the safe area; they sit on the
grid (left edge 14, the right and bottom edges shared, rows 12 / 26 / 40) within 1 px; the counters' icons never move
as the numbers change; the fades (the Shoggoth hack's: hidden while moving, all in after 1.5 s still, a changed counter
alone). The layout checks run with every counter forced on (gE64HudForce 1: the worst case).
States: on foot; lives / coins / stars at 0, 9, 10, 99, 100+ (999 coins); the power meter (hurt) and as it pops up
(a hit); in the car (with the meter too); the plane, chase view and cockpit (with the meter too); the pause screen
(the big map, the game's panel); CHARACTER blocked in the car; the select screen (each character); the game over.
Each state's shot goes to OUTDIR/<n>_<state>.png.
usage: test_hud.py ROM [OUTDIR]"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "hud")
os.makedirs(out, exist_ok=True)
res = E.Result("hud")
NAMES = ["", "lives", "coins", "stars", "power", "camera", "radar", "dial", "prompt", "ribbon", "alt", "attitude",
         "throttle", "stall", "dash", "timer", "keys", "sel_title", "sel_name", "sel_prompt", "gauges", "glass",
         "weapon", "aim", "boss", "textbox", "reds", "subtitle"]
SAFE = (12, 8, 308, 232)            # x0 y0 x1 y1: the TV's safe area of the 320 x 240 picture
BACKGROUND = {"dash"}
STACK = {"lives", "coins", "reds", "stars", "weapon"}   # (the counters' grid: rows 14 px apart, 1 px of air is theirs)
GAP = 2                             # px of air between any two other elements               # (the cockpit's panel, full width: its instruments and the lever have boxes of their own)
CAR = (600, 0, 1200)
PLANE = (-3000, 0, 3500)
M = None
shot_n = [0]
problems = {}                       # state -> first problem


def boxes(h):
    """the last complete frame's boxes: [(name, x0, y0, x1, y1)]"""
    b = h.syms["gE64HudBoxes"] + 392       # gE64HudBoxes[1]
    n = h.s32(b + 4)
    outl = []
    for i in range(min(n, 32)):
        e = b + 8 + 12 * i
        bid = h.s16(e)
        outl.append((NAMES[bid] if 0 <= bid < len(NAMES) else str(bid), h.s16(e + 2), h.s16(e + 4), h.s16(e + 6), h.s16(e + 8)))
    return outl


def frame_problems(bx):
    p = []
    for i, a in enumerate(bx):
        if a[0] not in BACKGROUND and (a[1] < SAFE[0] or a[2] < SAFE[1] or a[3] > SAFE[2] or a[4] > SAFE[3]):
            p.append("%s outside the safe area %s" % (a[0], a[1:]))
        for b in bx[i + 1:]:
            if a[0] == b[0] or a[0] in BACKGROUND or b[0] in BACKGROUND:
                continue
            need = 1 if a[0] in STACK and b[0] in STACK else GAP
            air = max(b[1] - a[3], a[1] - b[3], b[2] - a[4], a[2] - b[4])
            if air < need:
                p.append("%s %s %s %s %s (%d px of air, %d wanted)" % (a[0], a[1:], "overlaps" if air < 0 else "too close to",
                                                                  b[0], b[1:], air, need))
    return p


def grid(h, state, right_tol=1):
    """the shared edges and rows line up within 1 px (e64_hud.h: HUD_LEFT_X / HUD_RIGHT_X / HUD_ROW_* / HUD_BOTTOM_Y).
    (the boxes are the ink's: a right-aligned count ending in a 1 ends 2 px short of one ending in a 0 -- tabular
    figures, as in the Shoggoth hack -- so a state with such a count says so with right_tol)"""
    bx = {b[0]: b for b in boxes(h)}
    probs = []

    def line(what, vals, tol=1):
        vals = [(n, v) for n, v in vals if n in bx or n in ("grid", "left", "right")]
        if len(vals) > 1 and max(v for n, v in vals) - min(v for n, v in vals) > tol:
            probs.append("%s %s" % (what, vals))
    line("left edge", [(n, bx[n][1]) for n in ("lives", "coins", "reds", "radar") if n in bx] + [("grid", 14)])
    line("right edge", [(n, bx[n][3]) for n in ("stars", "weapon", "dial") if n in bx], right_tol)
    # (the cockpit's prompt sits over its dash, not on the bottom row)
    line("bottom edge", [(n, bx[n][4]) for n in ("radar", "dial", "prompt") if n in bx and not (n == "prompt" and "dash" in bx)]
         + [("grid", 228)])
    line("row 1", [(n, bx[n][2]) for n in ("lives", "stars") if n in bx] + [("grid", 12)])
    line("row 2", [(n, bx[n][2]) for n in ("coins", "weapon") if n in bx] + [("grid", 26)])
    line("row 3", [(n, bx[n][2]) for n in ("reds",) if n in bx] + [("grid", 40)])
    if "stars" in bx:
        line("right margin = left margin", [("left", 14), ("right", 320 - bx["stars"][3] + 2)])
    res.check("%s: on the grid (edges and rows within 1 px)" % state, not probs, "; ".join(probs))


def watch(h, state, frames=20, need=None, shot=True, every=1):
    """sample the boxes for `frames` frames; record the state's problems; a shot at the end"""
    seen, probs = set(), []
    for _ in range(frames):
        yield every
        bx = boxes(h)
        seen |= {b[0] for b in bx}
        for p in frame_problems(bx):
            if p not in probs:
                probs.append(p)
    if shot:
        shot_n[0] += 1
        h.screenshot(os.path.join(out, "%02d_%s.png" % (shot_n[0], state.replace(" ", "_").replace("/", "-"))))
    missing = [n for n in (need or []) if n not in seen]
    res.check("%s: no overlap, inside the safe area" % state, not probs, "; ".join(probs[:4]))
    if need:
        res.check("%s: shows %s" % (state, " ".join(need)), not missing, "missing %s, seen %s" % (missing, sorted(seen)))
    # no camera (Lakitu) icon on the HUD at all (Dec 2026)
    res.check("%s: no camera icon" % state, "camera" not in seen, "seen %s" % sorted(seen))
    if not state.startswith(("pause", "select")):
        grid(h, state, 2 if "1 shell" in state else 1)
    print("  boxes %s: %s" % (state, boxes(h)), flush=True)
    return seen


def margins(h, state):
    """the top row is balanced: the stars (right-aligned) end as far from the right edge as the lives' head starts from
    the left (the Shoggoth hack's 14 px; the figures' outline runs 2 px past the pen), for every number width"""
    lv, st = box_of(h, "lives"), box_of(h, "stars")
    if lv is None or st is None:
        return
    left, right = lv[1], 320 - st[3] + 2
    res.check("%s: the top row's left and right margins match" % state, abs(left - right) <= 1 and left == 14,
              "left %d right %d" % (left, right))


def heads(h, state):
    """the lives' head (e64_hud.c, 2026-12-08: the Shoggoth hack's style, every character's): its ink the star's size
    and on the star's line, a picture of the current character (its 16 KB DMA'd from the ROM: sHeadLoaded)"""
    lv, st = box_of(h, "lives"), box_of(h, "stars")
    if lv is None or st is None:
        return
    # (the lives' box runs on over the number; its height is the head's: the figures are shorter)
    hh, sh = lv[4] - lv[2], st[4] - st[2]
    res.check("%s: the head is the star's size (%d / %d px tall)" % (state, hh, sh), 11 <= hh <= 15 and abs(hh - sh) <= 2,
              "lives %s stars %s" % (lv[1:], st[1:]))
    res.check("%s: the head sits on the star's line" % state, abs((lv[2] + lv[4]) - (st[2] + st[4])) <= 3,
              "lives %s stars %s" % (lv[1:], st[1:]))
    us = h.u32("gE64HudCountTicks") / 46.875
    res.check("%s: the counters are replayed (< 0.3 ms of CPU)" % state, us < 300, "%.0f us" % us)
    c = h.s32(h.syms["gE64Char"])
    res.check("%s: the head is the character's (loaded %d, playing %d)" % (state, h.s32("sHeadLoaded"), c),
              h.s32("sHeadLoaded") == c, "")


def power_meter(h, state):
    """the Shoggoth hack's meter (e64_hud.c e64_hud_power): at the top, x 140 (its place in the hack: clear of the
    counters' rows), compact, cheap (recorded lists)"""
    pb = box_of(h, "power")
    if pb is None:
        res.check("%s: the power meter's box" % state, False, "no box")
        return
    cx, w = (pb[1] + pb[3]) / 2.0, pb[3] - pb[1]
    res.check("%s: the meter at the top, x 140, <= 54 px wide" % state, abs(cx - 140) <= 1.5 and w <= 54 and pb[2] >= 8,
              "box %s" % (pb[1:],))
    us = h.u32("gE64HudPowerTicks") / 46.875
    res.check("%s: the meter costs < 0.3 ms of CPU (replayed)" % state, us < 300, "%.0f us" % us)


def coins_turn(h, state):
    """the coins' turn (e64_coin.c): drawn this frame or the last (the test map's coins are in view), the buffer drawn
    holds one of the 16 frames (DMA'd from the ROM into a ring of three)"""
    t, g = h.u32("sCoinTimer"), h.u32("gGlobalTimer")
    cur = h.u8("sCoinCur")
    has = h.u8(h.syms["sCoinHas"] + cur) if cur < 3 else 255
    res.check("%s: the coins' turn is drawn (frame %d in buffer %d, timer %d / %d)" % (state, has, cur, t, g),
              (g - t) & 0xFFFFFFFF <= 2 and has < 16, "")


def compact(h, state):
    """(2026-12-08: smaller, less space) the radar and the speedometer ~60-70 % of their old size (radar 92 x 74,
    dial 76 px), the jet's instruments likewise"""
    lim = {"radar": (62, 50), "dial": (54, 54), "attitude": (30, 30), "alt": (24, 14), "throttle": (8, 50), "ribbon": (80, 24)}
    big = []
    for b in boxes(h):
        if b[0] in lim and (b[3] - b[1] > lim[b[0]][0] or b[4] - b[2] > lim[b[0]][1]):
            big.append("%s %dx%d" % (b[0], b[3] - b[1], b[4] - b[2]))
    res.check("%s: compact instruments" % state, not big, "; ".join(big))


def ms(h, off):
    return h.syms["gMarioStates"] + off


def set_counts(h, lives, coins, stars):
    h.w8(ms(h, 0xAD), lives)
    h.w16(ms(h, 0xA8), coins)
    h.w16(ms(h, 0xAA), stars)
    hd = h.syms["gHudDisplay"]
    h.w16(hd + 2, coins)                    # (the HUD counts the coins up one a frame: there at once)


def box_of(h, name):
    for b in boxes(h):
        if b[0] == name:
            return b
    return None


def names(h):
    return {b[0] for b in boxes(h)}


def fades(h):
    """the Shoggoth hack's fades (e64_hud.c e64_hud_counters): standing still 1.5 s brings every counter in, running
    hides them, a changed counter shows alone (3 s), the weapon row stays while a weapon is out"""
    h.w32("gE64HudForce", 0)
    yield 60
    res.check("fades: standing still: lives, coins, stars shown", {"lives", "coins", "stars"} <= names(h), str(sorted(names(h))))
    yield from run(h, 40, (60, 60))
    shown = names(h) & {"lives", "coins", "stars", "reds", "weapon"}
    res.check("fades: running: the counters gone", not shown, str(sorted(shown)))
    h.w16(ms(h, 0xA8), h.s16(ms(h, 0xA8)) + 1)
    h.w16(h.syms["gHudDisplay"] + 2, h.s16(ms(h, 0xA8)))
    yield from run(h, 14, (-60, 60))
    shown = names(h) & {"lives", "coins", "stars", "reds", "weapon"}
    res.check("fades: a coin while running: the coins alone", shown == {"coins"}, str(sorted(shown)))
    yield from run(h, 110, (-60, -60))
    shown = names(h) & {"lives", "coins", "stars", "reds", "weapon"}
    res.check("fades: 3 s on, still running: gone again", not shown, str(sorted(shown)))
    h.release()
    yield 4
    yield from T.tap(h, H.R_DPAD, 2, 2)      # the katana out, running: its row stays
    yield from run(h, 40, (60, -60))
    shown = names(h) & {"lives", "coins", "stars", "reds", "weapon"}
    res.check("fades: a weapon out while running: its row alone", shown == {"weapon"}, str(sorted(shown)))
    h.release()
    for _ in range(2):
        yield from T.tap(h, H.R_DPAD, 2, 20)  # (round to the fists)
    yield 60
    h.w32("gE64HudForce", 1)                  # (the rest: the worst case, every counter shown)
    yield 2


def run(h, n, stick):
    for _ in range(n):
        h.press(0, stick)
        yield 1


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 40
    coins_turn(h, "on foot")
    yield from fades(h)
    yield from watch(h, "on foot", 30, need=["lives", "coins", "stars", "radar", "weapon"])
    margins(h, "on foot")
    heads(h, "on foot")

    # the weapon box under the stars (e64_weapons.c): each weapon, the switch's slide, the shotgun's shells, aim mode
    ws = h.syms["gE64Weapons"]
    for w, name in ((1, "katana"), (2, "shotgun")):
        yield from T.tap(h, H.R_DPAD, 2, 2)
        yield from watch(h, "switching to the %s" % name, 6, need=["weapon"], shot=(w == 1))
        yield from watch(h, "weapon: %s" % name, 20, need=["weapon", "lives", "coins", "stars"])
        margins(h, "weapon: %s" % name)
        wb, sb = box_of(h, "weapon"), box_of(h, "stars")
        res.check("weapon: %s: the box under the stars, on their right margin" % name,
                  wb and sb and wb[2] >= sb[4] and abs(wb[3] - sb[3]) <= 1 and h.s32(ws) == w,
                  "weapon %s stars %s selected %d" % (wb and wb[1:], sb and sb[1:], h.s32(ws)))
        # (2026-12-08: as in the Shoggoth hack) the grid's second row: the icon the glyph's size, the shells a
        # counter in the counters' font beside it
        res.check("weapon: %s: compact, in row 2 (y 26), <= 14 px tall" % name,
                  wb and abs(wb[2] - 26) <= 1 and wb[4] - wb[2] <= 14 and wb[3] - wb[1] <= (40 if w == 2 else 24),
                  "weapon %s stars %s" % (wb and wb[1:], sb and sb[1:]))
    h.w32(ws + 0x10, 1)                     # one shell left (the figures turn red)
    yield from watch(h, "weapon: shotgun, 1 shell", 10, need=["weapon"])
    yield from T.tap(h, H.R, 2, 10)
    yield from watch(h, "weapon: shotgun, aim mode", 20, need=["weapon", "aim"])
    yield from T.tap(h, H.R, 2, 10)
    yield from T.tap(h, H.R_DPAD, 2, 30)    # back to the fists
    res.check("weapon: back to the fists", h.s32(ws) == 0, str(h.s32(ws)))

    # the counters with every width of number: the icons stay, the numbers grow to the right only
    first = {}
    for lives, coins, stars in ((4, 0, 0), (9, 9, 9), (10, 10, 10), (99, 99, 99), (100, 100, 100), (1, 999, 120)):
        set_counts(h, lives, coins, stars)
        yield 8
        yield from watch(h, "counts %d %d %d" % (lives, coins, stars), 8, need=["lives", "coins", "stars"],
                         shot=(lives, coins) in ((4, 0), (99, 99), (1, 999)))
        for n in ("lives", "coins"):
            b = box_of(h, n)
            if b is not None:
                first.setdefault(n, b)
                if b[1] != first[n][1]:
                    res.check("%s: the icon stays put (%d %d %d)" % (n, lives, coins, stars), False, "x0 %d, was %d" % (b[1], first[n][1]))
        margins(h, "counts %d %d %d" % (lives, coins, stars))
    res.check("the lives' and coins' icons never move as the numbers change", True)
    set_counts(h, 4, 0, 0)
    yield 10

    # the power meter: hurt (it stays), then a hit (it pops up at the centre, larger, and settles)
    h.w16(ms(h, 0xAE), 0x0580)
    yield from watch(h, "power meter (hurt)", 60, need=["power", "lives", "coins", "stars"])
    power_meter(h, "power meter (hurt)")
    h.w16(ms(h, 0xAE), 0x0180)              # one wedge: the red pulse round it (built live)
    yield from watch(h, "power meter (1, the pulse)", 30, need=["power"])
    pb = box_of(h, "power")
    res.check("power meter (1): the pulse's box, still clear of the counters", pb is not None and pb[3] - pb[1] <= 54,
              str(pb))
    h.w16(ms(h, 0xAE), 0x0880)
    yield 150                               # (it hides at full health)
    h.w16(ms(h, 0xAE), 0x0480)              # a hit: emphasized
    yield from watch(h, "power meter (a hit)", 50, need=["power"])
    h.w16(ms(h, 0xAE), 0x0880)
    yield 150

    # the car (and the meter in it)
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=300, radius=40, mag=40)
    yield 10
    yield from watch(h, "by the car (prompt)", 10, need=["prompt"])
    yield from T.tap(h, H.B, 3, 40)
    res.check("in the car", E.action(h) == E.ACT_E64_DRIVE, "action %x" % E.action(h))
    for f in range(30):
        h.press(H.A, (0, 0))
        yield 2
    h.release()
    yield from watch(h, "driving", 30, need=["dial", "radar", "lives", "coins", "stars"])
    compact(h, "driving")
    h.w16(ms(h, 0xAE), 0x0580)
    yield from watch(h, "driving, power meter", 40, need=["dial", "power"])

    # pause in the car: the big map, the panel; CHARACTER is not for now
    yield from T.tap(h, H.START, 3, 20)
    yield from watch(h, "pause: the big map (car)", 10)
    yield from T.tap(h, H.Z, 3, 20)
    for _ in range(6):
        h.press(0, (0, -80))
        yield 5
        h.release()
        yield 8
    yield from T.tap(h, H.A, 3, 10)
    c = h.syms["gE64Char"]
    yield from watch(h, "pause: CHARACTER in the car (blocked)", 10)
    res.check("pause CHARACTER in the car: not taken, a note says why", h.s32(c + 0x34) > 0 and h.s32(c + 0x10) == 0
              and h.s16("sCurrPlayMode") == 2, "note %d selecting %d mode %d" % (h.s32(c + 0x34), h.s32(c + 0x10), h.s16("sCurrPlayMode")))
    yield from T.tap(h, H.START, 3, 30)
    res.check("... and the game goes on in the car", E.action(h) == E.ACT_E64_DRIVE and h.s16("sCurrPlayMode") == 0,
              "action %x mode %d" % (E.action(h), h.s16("sCurrPlayMode")))
    h.w16(ms(h, 0xAE), 0x0880)
    yield from T.tap(h, H.Z, 3, 60)          # out
    yield 60

    # the plane: chase view, cockpit, with the meter (round its nose: the car ends up north of it, and walking straight
    # in he stuck at the nose cone; this passed only while the A-010 bug brought a jet as he got out of the car)
    yield from E.walk_to(h, PLANE[0] + 700, PLANE[2] - 500, frames=900, radius=60, mag=80)
    yield from E.walk_to(h, PLANE[0] + 150, PLANE[2] - 200, frames=500, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    p = h.syms["gE64Plane"]
    for _ in range(40):
        if h.s32(p + 0x30) != 1:             # (MS_BOARD)
            break
        yield 2
    res.check("in the plane", E.action(h) == E.ACT_E64_DRIVE and h.s32(p + 0x30) == 2, "action %x mstate %d" % (E.action(h), h.s32(p + 0x30)))
    yield 30
    yield from watch(h, "plane, chase view", 30, need=["ribbon", "dial", "attitude", "alt"])
    rb, cb, sb = box_of(h, "ribbon"), box_of(h, "coins"), box_of(h, "stars")
    res.check("plane, chase view: air beside the compass (>= 4 px to the counters)",
              rb and cb and sb and rb[1] - cb[3] >= 4 and sb[1] - rb[3] >= 4,
              "coins %s ribbon %s stars %s" % (cb and cb[1:], rb and rb[1:], sb and sb[1:]))
    compact(h, "plane, chase view")
    h.w16(ms(h, 0xAE), 0x0580)
    yield from watch(h, "plane, chase view, power meter", 40, need=["ribbon", "power"])
    h.w32(p + 0x74, 1)
    yield from watch(h, "plane, cockpit, power meter", 30, need=["ribbon", "dash", "gauges", "glass", "power"])   # (A-012: the heading beside the meter)
    h.w16(ms(h, 0xAE), 0x0880)
    yield 150
    yield from watch(h, "plane, cockpit", 20, need=["ribbon", "dash", "gauges", "glass", "prompt"])
    h.w32(p + 0x74, 0)
    yield 20

    # pause on foot: the panel shows CHARACTER for real (the select screen, each character, back)
    yield from T.tap(h, H.Z, 3, 60)
    yield 60
    # the game over: the death, the logo, the select screen (each character on it)
    h.w8(ms(h, 0xAD), 0)
    h.w16(ms(h, 0xAE), 0x00FF)
    seen_select = False
    for i in range(900):
        yield 1
        if h.s32(c + 0x10) and h.s32(c + 0x20) > 20:
            seen_select = True
            break
        if i % 30 == 0:
            for prob in frame_problems(boxes(h)):
                res.check("the game over: %s" % prob, False)
    res.check("the game over -> the select screen", seen_select)
    for k in range(4):
        yield from watch(h, "select screen: %s" % ["mario", "dario", "trump", "elon"][h.s32(c + 0x14)], 12,
                         need=["sel_title", "sel_name", "sel_prompt"])
        yield from T.tap(h, H.R_DPAD, 3, 25)
    yield from T.tap(h, H.R_DPAD, 3, 25)    # (Dario: another head in the lives counter)
    yield from T.tap(h, H.A, 3, 4)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 40
    yield from watch(h, "on foot as %s" % ["mario", "dario", "trump", "elon"][h.s32(c)], 20, need=["lives", "coins", "stars"])
    margins(h, "on foot as %s" % ["mario", "dario", "trump", "elon"][h.s32(c)])
    heads(h, "on foot as %s" % ["mario", "dario", "trump", "elon"][h.s32(c)])
    h.w16(ms(h, 0xAE), 0x0580)
    yield from watch(h, "power meter as %s" % ["mario", "dario", "trump", "elon"][h.s32(c)], 40, need=["power", "lives"])


E.run(rom, script)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
