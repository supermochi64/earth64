#!/usr/bin/env python3
"""The weapons (base/src/earth64/e64_weapons.c, docs/knowledge/engineering/weapons.md): the D-pad switch cycles fists ->
katana -> shotgun (and back with left), the HUD's weapon box shows the right weapon and shells under the stars without
overlapping anything; for every character (Mario, Dario, Trump, Elon): the katana's cut, combo, spin and dash, the
shotgun's blast (shells, the pump), the model in his hands; a stand-in townsperson (gE64Weapons.target: the test double
of the people's e64_life_hit_*) in front of him is hit by the cut and the blast, one behind a wall is not (the pellet
stops at the wall: the range it is tested to is the wall's distance); the tube empties and reloads; the weapon is put
away in the car, the plane and the water, and comes back on foot; the choice survives a game over.
Shots: OUTDIR/<char>_<weapon>_<what>.png (a side camera: gE64DebugCam with Mario and the HUD on).
usage: test_weapons.py ROM [OUTDIR] [--gfx gliden64] [--quick]"""
import math
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom = args[0]
out = args[1] if len(args) > 1 else os.path.join(E.OUT, "tests", "weapons")
os.makedirs(out, exist_ok=True)
QUICK = "--quick" in sys.argv
res = E.Result("weapons")
CHARS = ["mario", "dario", "trump", "elon"]
WEAPONS = ["fists", "katana", "shotgun"]
HUD_NAMES = ["", "lives", "coins", "stars", "power", "camera", "radar", "dial", "prompt", "ribbon", "alt", "attitude",
             "throttle", "stall", "dash", "timer", "keys", "sel_title", "sel_name", "sel_prompt", "gauges", "glass",
             "weapon", "aim", "boss", "textbox", "reds"]
SAFE = (12, 8, 308, 232)
CAR = (600, 0, 1200)
PLANE = (-3000, 0, 3500)
POOL = (-9000, -9000, -6000, -6000, 120)
WALL_SPOT = (-1900, -300)           # in front of the first building's south wall (z = -600), facing -z
ACT_SLASH, ACT_AIR_SPIN, ACT_DASH = 0x179, 0x17A, 0x17B


# ---------------------------------------------------------------------------------------------- state
def W(h, off):
    return h.syms["gE64Weapons"] + off


def ws(h):
    b = h.syms["gE64Weapons"]
    v = lambda o: h.s32(b + o)
    return dict(weapon=v(0), holster=v(4), switches=v(8), switchFrames=v(0xC), shells=v(0x10), reloading=v(0x14),
                shots=v(0x18), swings=v(0x1C), objHits=v(0x20), lifeCalls=v(0x24), lifeHits=v(0x28),
                lastRange=h.f32(b + 0x2C), aim=v(0x48), drawn=v(0x4C), ticks=h.u32(b + 0x50), maxTicks=h.u32(b + 0x54),
                drawTicks=h.u32(b + 0x58), sphereCalls=v(0x5C), punches=v(0x60), hudFrames=v(0x64), dashes=v(0x68),
                spins=v(0x6C))


def target(h, i, on, x=0.0, y=0.0, z=0.0, r=40.0, hh=170.0):
    t = W(h, 0x70 + 0x20 * i)
    h.w32(t, 1 if on else 0)
    for k, v in enumerate((x, y, z, r, hh)):
        h.wf32(t + 4 + 4 * k, float(v))
    h.w32(t + 0x18, 0)
    h.w32(t + 0x1C, 0)


def target_hits(h, i):
    t = W(h, 0x70 + 0x20 * i)
    return h.s32(t + 0x18), h.s32(t + 0x1C)


def ms(h, off):
    return h.syms["gMarioStates"] + off


def yaw(h):
    return h.s16(ms(h, T.Mario.FACE_YAW))


def set_yaw(h, y):
    h.w16(ms(h, T.Mario.FACE_YAW), y & 0xFFFF)
    h.w16(ms(h, 0x24), y & 0xFFFF)                  # (intendedYaw too)


def act_id(h):
    return E.action(h) & 0x1FF


def action_arg(h):
    return h.u32(ms(h, 0x1C))


def boxes(h):
    b = h.syms["gE64HudBoxes"] + 392
    n = h.s32(b + 4)
    o = []
    for i in range(min(n, 32)):
        e = b + 8 + 12 * i
        bid = h.s16(e)
        o.append((HUD_NAMES[bid] if 0 <= bid < len(HUD_NAMES) else str(bid), h.s16(e + 2), h.s16(e + 4), h.s16(e + 6), h.s16(e + 8)))
    return o


def box_of(h, name):
    for b in boxes(h):
        if b[0] == name:
            return b
    return None


def hud_problems(bx):
    p = []
    for i, a in enumerate(bx):
        if a[1] < SAFE[0] or a[2] < SAFE[1] or a[3] > SAFE[2] or a[4] > SAFE[3]:
            p.append("%s outside the safe area %s" % (a[0], a[1:]))
        for b in bx[i + 1:]:
            if a[0] != b[0] and a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4]:
                p.append("%s %s overlaps %s %s" % (a[0], a[1:], b[0], b[1:]))
    return p


def side_cam(h, dist=330.0, side=0x5000, height=150.0, look=90.0):
    """the test camera beside Mario, three quarters from the front on his right (the blade's and the gun's side)"""
    x, y, z = E.pos(h)
    a = (yaw(h) + side) * math.pi / 0x8000
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1)
    eye = (x + math.sin(a) * dist, y + height, z + math.cos(a) * dist)
    for i in range(3):
        h.wf32(d + 4 + 4 * i, float(eye[i]))
        h.wf32(d + 0x10 + 4 * i, float((x, y + look, z)[i]))
    h.wf32(d + 0x1C, 45.0)
    h.w32(d + 0x20, 0)


def cam_off(h):
    h.w32(h.syms["gE64DebugCam"], 0)


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))


# ---------------------------------------------------------------------------------------------- the gun in his hands
# (bug 2026-12-08, GLideN64: every fire / jump frame showed no gun and a black bar across the screen -- a pushed matrix
# in the appended flash list; weapons.md. Two guards: the gun as drawn stays in his hands, no dark streak in the shot.)
def _gun_bbox():
    import re
    src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "base", "src", "earth64", "model",
                            "weapons_model.inc.c")).read()
    pts = []
    for m in re.finditer(r"static const Vtx sg_sg_(?:body|pump)_dl_opaque_v\d+\[\] = \{(.*?)\};", src, re.S):
        pts += [tuple(int(v) for v in t) for t in re.findall(r"\{\{\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\}", m.group(1))]
    return [min(p[k] for p in pts) for k in range(3)], [max(p[k] for p in pts) for k in range(3)]


GUN_LO, GUN_HI = _gun_bbox()
HAND_REACH = 30.0                       # a wrist may be this far outside the gun's box (the fist is ~20 long)
SG_FRAMES = []                          # (char, what, frame, left, right): the frames the hands were checked


def gun_hands(h):
    """(left, right): each wrist's distance (view units) to the gun's box as drawn last frame; None if the gun was not
    drawn in his hands last frame"""
    b = W(h, 0)
    if h.u32(b + 0x144) + 3 < h.u32(h.syms["gGlobalTimer"]) or h.f32(b + 0x148) < 0.95:
        return None
    M = [[h.f32(b + 0xFC + 12 * r + 4 * c) for c in range(3)] for r in range(4)]
    out_ = []
    for k in range(2):
        p = [h.f32(b + 0x12C + 12 * k + 4 * c) - M[3][c] for c in range(3)]
        # local = p * inverse(the 3x3 rows): solve with the rows (axes may be scaled)
        a = [[M[r][c] for r in range(3)] for c in range(3)]      # columns: p = l0*row0 + l1*row1 + l2*row2
        det = lambda m: (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
                         + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
        d = det(a)
        if abs(d) < 1e-9:
            return None
        loc = []
        for j in range(3):
            aj = [[p[r] if c == j else a[r][c] for c in range(3)] for r in range(3)]
            loc.append(det(aj) / d)
        # the distance outside the box, back in view units (the axes' scale)
        sc = sum(math.sqrt(sum(M[r][c] ** 2 for c in range(3))) for r in range(3)) / 3
        dd = [max(GUN_LO[i] - loc[i], 0, loc[i] - GUN_HI[i]) for i in range(3)]
        out_.append(math.sqrt(sum(v * v for v in dd)) * sc)
    return tuple(out_)


def watch_hands(h, who, what, frames, tap=None, both=False):
    """step `frames` frames, checking the wrists against the gun's box each frame (the right always: it holds the
    grip; the left too when `both`: two-handed, aiming / firing); the worst (left, right) and how many frames had the
    gun in his hands"""
    worst, n = [0.0, 0.0], 0
    for f in range(frames):
        if tap is not None:
            tap(f)
        yield 1
        g = gun_hands(h)
        if g is None:
            continue
        n += 1
        for k in range(2):
            worst[k] = max(worst[k], g[k])
        SG_FRAMES.append((who, what, f, g[0], g[1]))
    res.check("%s: shotgun %s: %s on the gun every frame (within %d of its box)" % (who, what, "both wrists" if both else "his right wrist", HAND_REACH),
              n >= frames // 3 and (worst[0] if both else 0) <= HAND_REACH and worst[1] <= HAND_REACH,
              "frames %d/%d worst left %.1f right %.1f" % (n, frames, worst[0], worst[1]))


def dark_streak(path):
    """the largest run of near-black pixels inside the picture (its frame's black border left out): its span as a
    share of the picture's width / height, and the near-black share -- a screen-crossing bar is wide and long"""
    from PIL import Image
    im = Image.open(path).convert("L")
    w, h_ = im.size
    st = 4
    x0, y0, x1, y1 = int(w * 0.03), int(h_ * 0.05), int(w * 0.97), int(h_ * 0.94)
    px = im.load()
    gw, gh = (x1 - x0) // st, (y1 - y0) // st
    dark = [[px[x0 + i * st, y0 + j * st] < 10 for i in range(gw)] for j in range(gh)]
    seen = [[False] * gw for _ in range(gh)]
    span, total = 0.0, sum(map(sum, dark))
    for j in range(gh):
        for i in range(gw):
            if dark[j][i] and not seen[j][i]:
                stack, xs, ys = [(i, j)], [i, i], [j, j]
                seen[j][i] = True
                while stack:
                    a, b = stack.pop()
                    xs[0], xs[1], ys[0], ys[1] = min(xs[0], a), max(xs[1], a), min(ys[0], b), max(ys[1], b)
                    for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
                        u, v = a + da, b + db
                        if 0 <= u < gw and 0 <= v < gh and dark[v][u] and not seen[v][u]:
                            seen[v][u] = True
                            stack.append((u, v))
                span = max(span, max((xs[1] - xs[0]) / gw, (ys[1] - ys[0]) / gh))
    return span, total / float(gw * gh)


def no_streak(who, name):
    p = os.path.join(out, name + ".png")
    if not os.path.exists(p):
        return
    span, share = dark_streak(p)
    res.check("%s: no dark streak across the picture (%s)" % (who, name), span < 0.3,
              "largest near-black run spans %.0f%% of the picture, %.1f%% near-black" % (span * 100, share * 100))


# ---------------------------------------------------------------------------------------------- moves
def select(h, w):
    """the D-pad right until weapon w is out (and the draw is over)"""
    for _ in range(4):
        if ws(h)["weapon"] == w:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 24


def stand(h, frames=20):
    h.release()
    for _ in range(frames):
        yield 1
        if E.ready(h) and (E.action(h) & 0x1FF) in (0x001, 0x002, 0x00C, 0x00D, 0x00E):
            break
    yield 4


def ahead(h, d, side=0.0):
    x, y, z = E.pos(h)
    a = yaw(h) * math.pi / 0x8000
    return (x + math.sin(a) * d + math.cos(a) * side, y, z + math.cos(a) * d - math.sin(a) * side)


def katana_checks(h, c):
    who = CHARS[c]
    yield from stand(h)
    yield from select(h, 1)
    s0 = ws(h)
    side_cam(h)
    yield 30
    shot(h, "%s_katana_ready" % who)
    no_streak(who, "%s_katana_ready" % who)
    res.check("%s: the katana is drawn in his fist" % who, ws(h)["drawn"] > s0["drawn"], "drawn %d -> %d" % (s0["drawn"], ws(h)["drawn"]))
    # a cut: a stand-in in front of him is hit
    tx, ty, tz = ahead(h, 170)
    target(h, 0, True, tx, ty, tz)
    yield from T.tap(h, H.B, 2, 0)
    seen, mid = set(), False
    for f in range(30):
        yield 1
        seen.add(act_id(h))
        if f == 6 and not mid:
            shot(h, "%s_katana_slash" % who)
            no_streak(who, "%s_katana_slash" % who)
            mid = True
    s1 = ws(h)
    hits, kind = target_hits(h, 0)
    res.check("%s: B with the katana cuts (ACT_E64_SLASH)" % who, ACT_SLASH in seen and s1["swings"] > s0["swings"],
              "actions %s swings %d" % (sorted("%x" % a for a in seen), s1["swings"]))
    res.check("%s: the cut hits the townsperson in front (sphere, kind 1)" % who, hits > 0 and kind == 1 and s1["sphereCalls"] > s0["sphereCalls"],
              "hits %d kind %d sphereCalls %d" % (hits, kind, s1["sphereCalls"]))
    target(h, 0, False)
    yield from stand(h, 30)
    if QUICK and c > 0:
        return
    # the three-cut combo
    args = set()
    for i in range(14):
        if i % 4 == 0:
            h.press(H.B)
        else:
            h.release()
        yield 3
        if act_id(h) == ACT_SLASH:
            args.add(action_arg(h))
    h.release()
    for _ in range(30):
        yield 1
        if act_id(h) == ACT_SLASH:
            args.add(action_arg(h))
    res.check("%s: B B B: the three-cut combo" % who, {0, 1, 2} <= args, "cuts %s" % sorted(args))
    yield from stand(h, 30)
    # the spin slash in the air
    s0 = ws(h)
    side_cam(h, dist=420.0, height=200.0, look=180.0)
    yield 20
    yield from T.tap(h, H.A, 3, 5)
    seen = set()
    yield from T.tap(h, H.B, 2, 0)
    for f in range(16):
        yield 1
        seen.add(act_id(h))
        if f == 5:
            shot(h, "%s_katana_spin" % who)
            no_streak(who, "%s_katana_spin" % who)
    res.check("%s: B in the air: the spin slash" % who, ACT_AIR_SPIN in seen and ws(h)["spins"] > s0["spins"], str(sorted("%x" % a for a in seen)))
    yield from stand(h, 50)
    # the dash slash (Z + B)
    s0 = ws(h)
    side_cam(h, dist=650.0, side=0x4000, height=220.0)
    d = h.syms["gE64DebugCam"]
    fx, fy, fz = ahead(h, 320)
    h.wf32(d + 0x10, float(fx)), h.wf32(d + 0x14, float(fy + 90)), h.wf32(d + 0x18, float(fz))
    x0, y0, z0 = ahead(h, 320)
    a = (yaw(h) + 0x4000) * math.pi / 0x8000
    h.wf32(d + 4, float(x0 + math.sin(a) * 650)), h.wf32(d + 8, float(y0 + 220)), h.wf32(d + 12, float(z0 + math.cos(a) * 650))
    yield 20
    h.press(H.Z)
    yield 6
    h.press(H.Z | H.B)
    yield 3
    h.release()
    seen = set()
    for f in range(40):
        yield 1
        seen.add(act_id(h))
        if f == 9:
            shot(h, "%s_katana_dash" % who)
            no_streak(who, "%s_katana_dash" % who)
    res.check("%s: Z + B: the dash slash" % who, ACT_DASH in seen and ws(h)["dashes"] > s0["dashes"], str(sorted("%x" % a for a in seen)))
    yield from stand(h, 30)


def shotgun_checks(h, c):
    who = CHARS[c]
    yield from stand(h)
    yield from select(h, 2)
    s0 = ws(h)
    side_cam(h, side=-0x5000)               # (his right: the gun is carried low on that side)
    yield 30
    shot(h, "%s_shotgun_ready" % who)
    res.check("%s: the shotgun is in his hands" % who, ws(h)["drawn"] > s0["drawn"], "drawn %d -> %d" % (s0["drawn"], ws(h)["drawn"]))
    tx, ty, tz = ahead(h, 700)
    target(h, 0, True, tx, ty, tz)
    shells = ws(h)["shells"]
    yield from watch_hands(h, who, "ready", 6)
    h.press(H.B)
    yield 2
    h.release()
    yield 3                                 # (the shot shows the state ~3 frames late: the blast's kick and flash)
    shot(h, "%s_shotgun_fire" % who)
    no_streak(who, "%s_shotgun_fire" % who)
    yield from watch_hands(h, who, "fire", 6, both=True)
    shot(h, "%s_shotgun_pump" % who)
    no_streak(who, "%s_shotgun_pump" % who)
    yield from watch_hands(h, who, "pump", 24)
    s1 = ws(h)
    hits, kind = target_hits(h, 0)
    res.check("%s: B fires a blast (a shell gone)" % who, s1["shots"] == s0["shots"] + 1 and s1["shells"] == shells - 1,
              "shots %d -> %d shells %d -> %d" % (s0["shots"], s1["shots"], shells, s1["shells"]))
    res.check("%s: the pellets hit the townsperson 700 ahead (ray, kind 2)" % who, hits > 0 and kind == 2 and s1["lifeCalls"] >= s0["lifeCalls"] + 5,
              "hits %d kind %d lifeCalls %d -> %d" % (hits, kind, s0["lifeCalls"], s1["lifeCalls"]))
    target(h, 0, False)
    yield 6
    # aim mode (R): the gun up at his eye, a blast from there
    yield from T.tap(h, H.R, 2, 0)
    yield from watch_hands(h, who, "aim", 16, both=True)
    yield from watch_hands(h, who, "aim + fire", 12, tap=lambda f: h.press(H.B) if f < 2 else h.release(), both=True)
    yield from T.tap(h, H.R, 2, 0)
    yield 10
    # the reload (one shell left, empty it: it loads by itself)
    h.w32(W(h, 0x10), 1)
    yield from T.tap(h, H.B, 2, 0)
    yield from watch_hands(h, who, "reload", 60)
    if QUICK and c > 0:
        return
    # the shotgun jump: B in the air
    yield from stand(h, 40)
    y0 = E.pos(h)[1]
    side_cam(h, dist=520.0, side=-0x5000, height=120.0, look=250.0)
    yield 20
    yield from T.tap(h, H.A, 3, 3)
    yield from T.tap(h, H.B, 2, 0)
    top, worst, n = 0, [0.0, 0.0], 0
    for f in range(40):
        yield 1
        top = max(top, E.pos(h)[1] - y0)
        if f == 1:
            shot(h, "%s_shotgun_jump" % who)
        g = gun_hands(h)
        if g is not None:
            n += 1
            worst = [max(worst[k], g[k]) for k in range(2)]
            SG_FRAMES.append((who, "jump", f, g[0], g[1]))
    res.check("%s: the shotgun jump (a blast down in the air)" % who, top > 250, "%.0f up" % top)
    res.check("%s: shotgun jump: his right wrist on the gun every frame (within %d of its box)" % (who, HAND_REACH),
              n >= 10 and worst[1] <= HAND_REACH, "frames %d/40 worst left %.1f right %.1f" % (n, worst[0], worst[1]))
    no_streak(who, "%s_shotgun_jump" % who)
    yield from stand(h, 40)


# ---------------------------------------------------------------------------------------------- characters
def cst(h):
    b = h.syms["gE64Char"]
    return dict(current=h.s32(b), selecting=h.s32(b + 0x10), cursor=h.s32(b + 0x14), frames=h.s32(b + 0x20))


def to_char(h, c):
    """a game over -> the select screen -> character c"""
    h.w8(ms(h, 0xAD), 0)
    h.w16(ms(h, 0xAE), 0x00FF)
    for _ in range(900):
        yield 1
        s = cst(h)
        if s["selecting"] and s["frames"] > 20:
            break
    for _ in range(8):
        if cst(h)["cursor"] == c:
            break
        yield from T.tap(h, H.R_DPAD, 3, 8)
    yield 10
    yield from T.tap(h, H.A, 3, 4)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 30
    h.w8(ms(h, 0xAD), 4)


# ---------------------------------------------------------------------------------------------- the script
done = [False]


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 30
    s = ws(h)
    res.check("starts with the fists, a full tube", s["weapon"] == 0 and s["shells"] == 8 and s["holster"] == 0, str(s))
    shot(h, "hud_fists")
    wb = box_of(h, "weapon")
    stars = box_of(h, "stars")
    res.check("the weapon box is on the HUD (fists)", wb is not None, str(boxes(h)))
    if wb and stars:
        res.check("the weapon box sits under the stars, right edge on their margin",
                  wb[2] >= stars[4] and abs(wb[3] - stars[3]) <= 1, "weapon %s stars %s" % (wb[1:], stars[1:]))
        # (2026-12-08, the Shoggoth hack's grid: row 2 at y 26 under row 1 at y 12, the icon the glyph box's size)
        res.check("... in the grid's row 2 (y 26, 1-3 px under the star row), compact (the glyph box's size)",
                  abs(wb[2] - 26) <= 1 and 1 <= wb[2] - stars[4] <= 3 and wb[4] - wb[2] <= 14 and wb[3] - wb[1] <= 24,
                  "gap %d, %d x %d" % (wb[2] - stars[4], wb[3] - wb[1], wb[4] - wb[2]))

    # the switch: right cycles fists -> katana -> shotgun -> fists, left goes back
    order = []
    for i in range(3):
        yield from T.tap(h, H.R_DPAD, 2, 1)
        if i == 0:
            shot(h, "hud_switch_mid")
        yield 20
        order.append(ws(h)["weapon"])
        shot(h, "hud_%s" % WEAPONS[order[-1]])
        bx = boxes(h)
        p = hud_problems(bx)
        res.check("HUD with %s: the weapon box, no overlap, inside the safe area" % WEAPONS[order[-1]],
                  box_of(h, "weapon") is not None and not p, "; ".join(p[:3]) or str(box_of(h, "weapon")))
        cur = box_of(h, "weapon")
        if cur and stars:
            res.check("HUD with %s: right edge on the stars' margin, the same row" % WEAPONS[order[-1]],
                      abs(cur[3] - stars[3]) <= 2 and wb and abs((cur[2] + cur[4]) - (wb[2] + wb[4])) <= 3,
                      "weapon %s stars %s" % (cur[1:], stars[1:]))
        if order[-1] == 2:
            sg = cur
            res.check("HUD with the shotgun: the shells' counter left of the icon, compact", sg and wb and sg[1] < wb[1] - 6
                      and sg[3] - sg[1] <= 48 and sg[4] - sg[2] <= 22,
                      "shotgun box %s fists box %s" % (sg and sg[1:], wb and wb[1:]))
    res.check("D-pad right: fists -> katana -> shotgun -> fists", order == [1, 2, 0], str(order))
    back = []
    for i in range(3):
        yield from T.tap(h, H.L_DPAD, 2, 20)
        back.append(ws(h)["weapon"])
    res.check("D-pad left: fists -> shotgun -> katana -> fists", back == [2, 1, 0], str(back))
    res.check("six switches counted", ws(h)["switches"] == 6, str(ws(h)["switches"]))
    ticks = h.u32(W(h, 0x14C))
    res.check("the weapon box is cheap to draw live (< 0.5 ms; the vector icons drawn live took ~2)", 0 < ticks < 0.5 * 46875, "%.3f ms" % (ticks / 46875.0))

    # the fists: a punch goes out and hits a stand-in in front
    yield from stand(h)
    tx, ty, tz = ahead(h, 90)
    target(h, 1, True, tx, ty, tz)
    p0 = ws(h)["punches"]
    yield from T.tap(h, H.B, 3, 20)
    hits, kind = target_hits(h, 1)
    res.check("fists: the punch hits a townsperson in front (kind 3)", ws(h)["punches"] > p0 and hits > 0 and kind == 3,
              "punches %d hits %d kind %d" % (ws(h)["punches"], hits, kind))
    target(h, 1, False)
    yield 20

    # Mario: everything
    yield from katana_checks(h, 0)
    yield from shotgun_checks(h, 0)
    cam_off(h)

    # the wall: a stand-in behind the building's wall is not hit, one before it is
    yield from stand(h)
    E.set_pos(h, WALL_SPOT[0], 0.0, WALL_SPOT[1])
    set_yaw(h, 0x8000)
    yield 20
    yield from stand(h)
    set_yaw(h, 0x8000)
    yield 4
    x, y, z = E.pos(h)
    target(h, 0, True, x, y, z - 700)           # inside the building, 400 behind its wall
    s0 = ws(h)
    for _ in range(4):
        yield from T.tap(h, H.B, 2, 10)
        if ws(h)["shots"] > s0["shots"]:
            break
        yield 20
    s1 = ws(h)
    hits, _ = target_hits(h, 0)
    res.check("behind a wall: no hit (the pellets stop at it)", s1["shots"] == s0["shots"] + 1 and hits == 0 and s1["lifeHits"] == s0["lifeHits"],
              "shots %d -> %d hits %d lifeHits %d -> %d" % (s0["shots"], s1["shots"], hits, s0["lifeHits"], s1["lifeHits"]))
    res.check("... the people are tested only up to the wall (range ~300)", 200 < s1["lastRange"] < 450, "%.0f" % s1["lastRange"])
    side_cam(h, dist=500.0, side=0x3000, height=250.0, look=100.0)
    yield 2
    shot(h, "wall_holes")
    cam_off(h)
    target(h, 1, True, x, y, z - 150)           # before the wall
    yield 30
    yield from T.tap(h, H.B, 2, 10)
    hits0, _ = target_hits(h, 0)
    hits1, _ = target_hits(h, 1)
    res.check("before the wall: hit; behind it still not", hits1 > 0 and hits0 == 0, "front %d behind %d" % (hits1, hits0))
    target(h, 0, False)
    target(h, 1, False)

    # aim mode: R, the crosshair
    yield 30
    yield from T.tap(h, H.R, 2, 20)
    res.check("R: aim mode", ws(h)["aim"] == 1, str(ws(h)["aim"]))
    shot(h, "aim_mode")
    res.check("aim mode: the crosshair on the HUD, no overlap", box_of(h, "aim") is not None and not hud_problems(boxes(h)),
              str(boxes(h)))
    yield from T.tap(h, H.B, 2, 30)
    yield from T.tap(h, H.R, 2, 10)
    res.check("R again: aim mode off", ws(h)["aim"] == 0, str(ws(h)["aim"]))

    # the tube: empty it, the reload, full again
    yield from stand(h)
    seen0, seenReload = 99, False
    for _ in range(12):
        yield from T.tap(h, H.B, 2, 24)
        seen0 = min(seen0, ws(h)["shells"])
        seenReload |= ws(h)["reloading"] != 0
        if seen0 == 0:
            break
    shot(h, "hud_shotgun_empty")
    yield 12
    shot(h, "hud_shotgun_reloading")
    seenReload |= ws(h)["reloading"] != 0
    yield 90
    res.check("the tube empties, reloads by itself, full again", seen0 == 0 and seenReload and ws(h)["shells"] == 8,
              "least %d reloading %s now %d" % (seen0, seenReload, ws(h)["shells"]))

    # holstered in the car
    yield from E.walk_to(h, CAR[0] + 172, CAR[2] + 40, frames=400, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    s = ws(h)
    res.check("in the car: the weapon is put away (no box, B drives)", E.action(h) == E.ACT_E64_DRIVE and s["holster"] == 1
              and box_of(h, "weapon") is None, "action %x holster %d boxes %s" % (E.action(h), s["holster"], boxes(h)))
    shot(h, "car_holstered")
    d0 = ws(h)["drawn"]
    yield from T.tap(h, H.R_DPAD, 2, 10)
    res.check("in the car: no switching", ws(h)["weapon"] == 2, str(ws(h)["weapon"]))
    yield from T.tap(h, H.Z, 3, 60)
    yield 30
    s = ws(h)
    res.check("out of the car: the shotgun back in his hands", s["holster"] == 0 and s["drawn"] > d0 and box_of(h, "weapon") is not None,
              "holster %d drawn %d -> %d" % (s["holster"], d0, s["drawn"]))

    # holstered in the plane
    yield from E.walk_to(h, PLANE[0] + 700, PLANE[2] - 500, frames=900, radius=60, mag=80)
    yield from E.walk_to(h, PLANE[0] + 150, PLANE[2] - 200, frames=500, radius=40, mag=40)
    yield 10
    yield from T.tap(h, H.B, 3, 40)
    p = h.syms["gE64Plane"]
    for _ in range(40):
        if h.s32(p + 0x30) != 1:
            break
        yield 2
    s = ws(h)
    res.check("in the plane: the weapon is put away", h.s32(p + 0x30) != 0 and s["holster"] == 1 and box_of(h, "weapon") is None,
              "mstate %d holster %d" % (h.s32(p + 0x30), s["holster"]))
    shot(h, "plane_holstered")
    yield from T.tap(h, H.Z, 3, 90)          # out (stopped on the ground)
    s = ws(h)
    res.check("out of the plane: the weapon back", h.s32(p + 0x30) == 0 and s["holster"] == 0, "mstate %d holster %d" % (h.s32(p + 0x30), s["holster"]))

    # in the water: the pool raised over his head
    yield 30
    env = h.u32("gEnvironmentRegions")
    if env:
        ys = env + 2 + 10                       # box 0: count, id x0 z0 x1 z1 y
        y_old = h.s16(ys)
        h.w16(ys, 800)
        E.set_pos(h, (POOL[0] + POOL[2]) / 2, 0.0, (POOL[1] + POOL[3]) / 2)
        hold = 0
        for _ in range(120):
            yield 2
            if ws(h)["holster"] == 2:
                hold += 1
            if hold > 20:
                break
        s = ws(h)
        res.check("in the water: the weapon is put away (the box dimmed)", s["holster"] == 2 and (E.action(h) & 0x1C0) == 0x0C0,
                  "holster %d action %x" % (s["holster"], E.action(h)))
        shot(h, "water_holstered")
        d0 = ws(h)["drawn"]
        h.w16(ys, y_old)
        E.set_pos(h, 0.0, 300.0, 1500.0)
        yield 90
        s = ws(h)
        res.check("on foot again: it comes back (drawn again)", s["holster"] == 0 and s["switchFrames"] < 200 and s["drawn"] > d0 + 10,
                  "holster %d switchFrames %d drawn %d -> %d" % (s["holster"], s["switchFrames"], d0, s["drawn"]))
    else:
        res.check("in the water (no water regions in this map)", False)

    # Dario, Trump, Elon: the katana and the shotgun (the choice survives the game over)
    for c in (1, 2, 3):
        w = ws(h)["weapon"]
        yield from to_char(h, c)
        res.check("%s plays; the weapon is still the %s" % (CHARS[c], WEAPONS[w]), cst(h)["current"] == c and ws(h)["weapon"] == w,
                  "char %d weapon %d" % (cst(h)["current"], ws(h)["weapon"]))
        yield from katana_checks(h, c)
        yield from shotgun_checks(h, c)
        cam_off(h)
    s = ws(h)
    print("TICKS logic max %d (%.2f ms) draw last %d (%.2f ms)" % (s["maxTicks"], s["maxTicks"] / 46875.0, s["drawTicks"],
                                                                     s["drawTicks"] / 46875.0), flush=True)
    e = E.e64_state(h)
    print("RAM poolFreeBefore %d cacheSize %d" % (e["poolFreeBefore"], e["cacheSize"]), flush=True)
    done[0] = True


import shutil  # noqa: E402
shutil.rmtree(os.path.join(out, "save"), ignore_errors=True)
E.run(rom, script, save_dir=os.path.join(out, "save"))
res.check("the script ran to its end (no crash, no stall)", done[0])
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
