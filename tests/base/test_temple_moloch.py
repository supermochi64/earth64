#!/usr/bin/env python3
"""Moloch's pit, the deaths, the plane (base/src/earth64/e64t_boss.c, e64t_rooms.c, e64t_main.c, e64_plane.c), on a map
ROM with the lsj_temple landmark (out/roms/lsj.z64, as test_temple.py):

  - the plane: L, D-pad up and the test's summon bit call no jet inside the temple (the map's MODEL_E64_PLANE slot is the
    lodge's altar there: a "desk" flew); a subtitle "No plane in here." instead
  - a death in every room (lodge, party, wing, stair, pit): back at the room's entrance after a falling death exit, a
    life less, the health refilled, and no second death (the bug: the 0x0B arrival kept the dead Mario's 0xFF health,
    he died again on landing, for ever)
  - the awakening with Mario turned away: the camera swings round to the idol (its forward within ANGLE_OK of the idol
    from the swing's end to the look at Mario), frames it whole while it stands up, the line "Looks like a new
    sacrifice arrived." is said, and the camera eases back to the fight's (no cut: the eye moves < CUT a frame)
  - after a death in the pit: the idol asleep on its throne again, its life full, the short intro ("Back for more,
    little sacrifice?")
  - the escalation: the phases' knobs (sPh) quicker / denser / darker, and in the game the pit's light (sFx.light),
    a room vertex's colour and the circle's glow (the rune colour) phase by phase; the final blow's flash
  - game over still works: no lives left, a death in the temple ends in the game over (the temple lets go)

TEMPLE_SHEET=1 (GLideN64, M64_RES=1280x960) adds the review sheet's shots (m_*.png; tests/base/temple_sheet.py).
usage: test_temple_moloch.py [ROM] [OUTDIR]
"""
import json
import math
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1] if len(sys.argv) > 1 else os.path.join(E.OUT, "roms", "lsj.z64")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "temple_moloch")
os.makedirs(out, exist_ok=True)
res = E.Result("temple_moloch")
data = open(rom, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
assert B is not None, "no blob in the ROM"
hdr = data[B:B + 0x80]
_, _, _, _, _, objs, nobj = struct.unpack(">IIIIIII", hdr[8:0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
res.check("the blob has the temple door (a plain map ROM, not a world)", door is not None, str(door))
if door is None:
    print("RESULT FAIL")
    sys.exit(1)
_, dx, dy, dz, dyaw, k = door
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)
SHEET = bool(os.environ.get("TEMPLE_SHEET"))

LEVEL_TEMPLE = 24
AREAS = {1: "lodge", 2: "party", 3: "wing", 4: "stair", 5: "pit"}
BOSS_HP = 15
ANGLE_OK = 22.0     # degrees: the camera's forward to the idol's middle while it is framed
CUT = 160.0         # units a game frame: more is a cut
M = "gMarioStates"
ACT_FALLING_DEATH_EXIT, ACT_DEATH_EXIT_LAND = 0x0000192A, 0x00020467
DEATHS = {0x00021311, 0x00021312, 0x00021313, 0x00021314, 0x00021315, 0x00021316, 0x00021317, 0x300032C7, 0x300032C4}
U_JPAD = 0x0008     # (the harness's pad bits: mupen's BUTTONS)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def FX(h, off, kind="f32"):
    b = h.syms["sFx"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def SB(h, off, kind="s32"):
    b = h.syms["sB"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def area(h):
    return S(h, 0x04)


def heal(h):
    h.w16(h.syms[M] + 0xAE, 0x880)


def health(h):
    return h.s16(h.syms[M] + 0xAE)


def lives(h):
    return struct.unpack(">b", bytes([h.u8(h.syms[M] + 0xAD)]))[0]


def yaw_to(h, yaw):
    h.w16(h.syms[M] + 0x2E, yaw & 0xFFFF)


def subtitle(h):
    p, txt = h.u32(h.syms["sText"]), ""
    if not p or not h.s32(h.syms["sText"] + 4):
        return ""
    while len(txt) < 120 and h.u8(p + len(txt)):
        txt += chr(h.u8(p + len(txt)))
    return txt


def lakitu(h):
    L = h.syms["gLakituState"]
    return [h.f32(L + 0x8C + 4 * i) for i in range(3)], [h.f32(L + 0x80 + 4 * i) for i in range(3)]


def look_angle(h, p):
    """degrees between the camera's forward and the direction to the point p"""
    eye, foc = lakitu(h)
    f = [foc[i] - eye[i] for i in range(3)]
    d = [p[i] - eye[i] for i in range(3)]
    nf, nd = math.sqrt(sum(v * v for v in f)) or 1, math.sqrt(sum(v * v for v in d)) or 1
    return math.degrees(math.acos(max(-1.0, min(1.0, sum(f[i] * d[i] for i in range(3)) / nf / nd))))


def project(h, p):
    """a point -> screen fractions (x right, y down; 45 deg fov, 4:3), or None behind"""
    eye, foc = lakitu(h)
    f = [foc[i] - eye[i] for i in range(3)]
    n = math.sqrt(sum(v * v for v in f)) or 1
    f = [v / n for v in f]
    r = [-f[2], 0.0, f[0]]
    n = math.hypot(r[0], r[2]) or 1
    r = [r[0] / n, 0.0, r[2] / n]
    u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
    d = [p[i] - eye[i] for i in range(3)]
    z = sum(d[i] * f[i] for i in range(3))
    if z <= 1:
        return None
    return (0.5 + sum(d[i] * r[i] for i in range(3)) / (z * 0.552) / 2, 0.5 - sum(d[i] * u[i] for i in range(3)) / (z * 0.414) / 2)


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))


def wait_area(h, a, frames=900):
    for _ in range(frames):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and area(h) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    yield 30


def enter(h):
    """into the temple: Mario walks into the shut door (test_temple.py st_door), the lodge's entrance plays"""
    E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    for f in range(500):
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break
    yield 40


def warp(h, a):
    if area(h) != a:
        h.w32(h.syms["gE64Temple"] + 0x60, a << 8)
        yield from wait_area(h, a)


def planes(h):
    bhv, base, n = h.syms["bhvE64Plane"], h.syms["gObjectPool"], 0
    for i in range(T.N_OBJS):
        o = base + i * T.OBJ_SIZE
        if h.s16(o + 0x74) & 1 and h.u32(o + 0x20C) == bhv:
            n += 1
    return n


def st_plane(h):
    """L, D-pad up, the test's summon bit: no jet in here; the subtitle says so"""
    P = h.syms["gE64Plane"]
    n0, x0 = planes(h), E.pos(h)
    seen = set()
    for keys in (H.L, U_JPAD):              # (L, then D-pad up)
        h.press(keys)
        for _ in range(4):
            yield 1
            seen.add(subtitle(h))
        h.release()
        for f in range(30):
            yield 1
            seen.add(subtitle(h))
            if f == 24 and keys == H.L:
                shot(h, "m_plane_refused")
    h.w32(P + 0x68, h.s32(P + 0x68) | 2)    # (test: summon now)
    for _ in range(30):
        yield 1
    x1 = E.pos(h)
    res.check("no plane can be called inside the temple (L, D-pad up, the summon bit): no jet object, Mario on foot",
              planes(h) == n0 == 0 and h.s32(P + 0x30) == 0 and h.s32(P + 0x64) == 0 and math.dist(x0, x1) < 50,
              "planes %d -> %d, mstate %d, summons %d, Mario moved %.0f" % (n0, planes(h), h.s32(P + 0x30), h.s32(P + 0x64), math.dist(x0, x1)))
    res.check("the refusal's subtitle: 'No plane in here.'", "No plane in here." in seen, str(sorted(seen)))
    h.w32(P + 0x68, h.s32(P + 0x68) & ~2)


def die_here(h, name):
    """Mario dies where he stands: back at the room's entrance, a life less, his health back, no second death"""
    for _ in range(200):     # (standing on the ground first: a death needs a stationary or moving action)
        heal(h)
        yield 1
        if (E.action(h) & 0x1C0) in (0x000, 0x040) and not (E.action(h) & 0x800):
            break
    a, l0 = area(h), lives(h)
    h.w16(h.syms[M] + 0xAE, 0xFF)
    died = reloaded = False
    f0 = S(h, 0x64)
    acts = []
    for f in range(900):
        yield 1
        act = E.action(h)
        if act in DEATHS:
            died = True
        if died and not reloaded and S(h, 0x64) < f0:
            reloaded = True
            break
        f0 = max(f0, S(h, 0x64))
    falls, best = 0, 0
    for f in range(450):
        yield 2
        act = E.action(h)
        acts.append(act)
        if act in DEATHS or E.play_mode(h) != 0:
            falls += 1
        best = max(best, health(h))     # (the wing's foes may hit him after the refill: the top counts)
    x, y, z = E.pos(h)
    res.check("%s: a death reloads the room" % name, died and reloaded and area(h) == a and E.level(h) == LEVEL_TEMPLE,
              "died %s reloaded %s area %d level %d" % (died, reloaded, area(h), E.level(h)))
    res.check("%s: back with full health, a life less, and alive 15 s later (no death loop)" % name,
              best == 0x880 and health(h) >= 0x100 and lives(h) == l0 - 1 and falls == 0 and E.play_mode(h) == 0
              and (ACT_FALLING_DEATH_EXIT in acts[:30] or ACT_DEATH_EXIT_LAND in acts[:40]),
              "health %x (top %x) lives %d -> %d, deaths/fades after %d, action %x" % (health(h), best, l0, lives(h), falls, E.action(h)))
    return x, y, z


def boss(h):
    return S(h, 0x4C, "f32"), S(h, 0x50, "f32"), S(h, 0x54, "f32")


def intro_watch(h, name, retry):
    """the intro, frame by frame: the camera on the idol, the idol whole while it stands, the line, the hand back"""
    bx, by, bz = boss(h)
    ang, whole, lines, eyes, frames = [], [], set(), [], 0
    after = 0
    for f in range(900):
        yield 2
        t = SB(h, 8)
        ph = S(h, 0x3C)
        if ph != 1 and ph < 2:
            continue
        if ph == 1:
            frames += 1
        eye, _ = lakitu(h)
        eyes.append((t, eye, ph))
        lines.add(subtitle(h))
        # (the idol's feet to its head: the nearest of its middle points to where the camera looks)
        ang.append((t, min(look_angle(h, (bx, by + hgt, bz)) for hgt in (300, 520, 800))))
        stand = SB(h, 28, "f32")
        if 0.2 < stand < 0.98:
            feet, top = project(h, (bx, by + 20, bz)), project(h, (bx, by + 1120, bz))
            whole.append((feet, top))
        if SHEET and ph == 1:
            beats = ((40, "b"), (110, "d"), (150, "e")) if retry else \
                ((4, "a"), (24, "a2"), (40, "b"), (110, "c"), (166, "d"), (196, "e"), (250, "f"), (264, "f2"), (296, "g"), (312, "g2"))
            for when, tag in beats:
                if t in (when, when + 1):     # (a sample every 2 game frames)
                    shot(h, "m_%s_%s" % (name, tag))
        if ph >= 2:
            heal(h)
            after += 1
            if after > 24:
                break
    return ang, whole, lines, eyes, frames


def check_intro(h, name, retry, ang, whole, lines, eyes, frames):
    # the beats (e64t_boss.c IN_*)
    rise = 24 if retry else 70
    roar = rise + (50 if retry else 84)
    say = roar + 24
    look = say + (46 if retry else 60)
    back = look + (30 if retry else 44)
    end = back + 34
    start = 24 if retry else 42
    on = [a for (t, a), e in zip(ang, eyes) if start <= t < look and e[2] == 1]
    first = ang[0][1] if ang else -1
    res.check("%s: the camera looks at the idol from the swing's end to the look at Mario (within %d deg)" % (name, ANGLE_OK),
              len(on) > 40 and max(on) < ANGLE_OK,
              "%d frames, worst %.1f deg, at its start %.1f deg" % (len(on), max(on) if on else -1, first))
    ok = [w for w in whole if w[0] and w[1] and 0.0 < w[1][1] < w[0][1] < 1.0 and 0.05 < w[0][0] < 0.95]
    res.check("%s: the whole idol in the picture while it stands up (feet and horns)" % name,
              len(whole) > (10 if retry else 20) and len(ok) == len(whole), "%d of %d frames" % (len(ok), len(whole)))
    want = "Back for more, little sacrifice?" if retry else "Looks like a new sacrifice arrived."
    res.check("%s: Moloch says \"%s\"" % (name, want), want in lines, str(sorted(l for l in lines if l)))
    json.dump([(t, [round(v) for v in e], ph) for t, e, ph in eyes], open(os.path.join(out, "eyes_%s.json" % name.replace(" ", "_")), "w"))
    jumps = [math.dist(eyes[i][1], eyes[i - 1][1]) / 2 for i in range(1, len(eyes)) if eyes[i][2] >= 2 or eyes[i][0] > back]
    res.check("%s: the camera eases back to the fight's, no cut (eye < %d a frame)" % (name, CUT),
              len(jumps) > 15 and max(jumps) < CUT, "max %.0f over %d frames" % (max(jumps) if jumps else -1, len(jumps)))
    return end


def sample(h):
    """the light (sFx), the circle's rune colour, a room vertex's colour"""
    rune = h.u32(h.syms["t_pit_dyn_rune"] + 4)
    return dict(light=FX(h, 16), glow=FX(h, 36), pulse=FX(h, 48), rune=((rune >> 24) & 0xFF, (rune >> 16) & 0xFF, (rune >> 8) & 0xFF))


def room_vertex(h):
    """a baked room vertex away from the circle's glow (sSpan[0], the pit's own): its red baked and now"""
    lo = h.u32(h.syms["sSpan"])
    orig = h.u32(h.syms["sFxOrig"])
    for i in range(0, 3000, 7):
        o = h.u32(orig + 4 * i)
        x, z = h.s16(lo + 16 * i), h.s16(lo + 16 * i + 4)
        if (o & 0xFFFFFF00) != 0xFFFFFF00 and (o >> 24) > 60 and math.hypot(x, z) > 1400:
            now = h.u32(lo + 16 * i + 12)
            return (o >> 24) & 0xFF, (now >> 24) & 0xFF
    return None


def force_phase(h, hp):
    """the next phase by the fight's own path: hit (A_HIT, its end) with the life at the phase's line"""
    h.w32(h.syms["gE64Temple"] + 0x40, hp)
    h.w32(h.syms["sB"] + 4, 10)     # A_HIT
    h.w32(h.syms["sB"] + 8, 40)


def fight_frames(h, n, shots=()):
    """the fight goes on (Mario healed, keeping 7 m off the idol, jumping its rings)"""
    for f in range(n):
        heal(h)
        bx, _, bz = boss(h)
        x, y, z = E.pos(h)
        d = math.hypot(bx - x, bz - z)
        tgt = (bx + (x - bx) / max(d, 1) * 700, bz + (z - bz) / max(d, 1) * 700)
        h.press(H.A if (f % 45) < 8 else 0, E.stick_to(h, tgt[0], tgt[1], 60 if abs(d - 700) > 80 else 0))
        yield 2
        for when, name in shots:
            if f == when:
                shot(h, name)
    h.release()


def hit_furnace(h):
    """wait for the furnace to open (test bit 0: it stays open until hit), then punch it"""
    for f in range(1500):
        heal(h)
        if S(h, 0x74):
            break
        yield from fight_frames(h, 1)
    bx, _, bz = boss(h)
    wx, wy, wz = S(h, 0x68, "f32"), S(h, 0x6C, "f32"), S(h, 0x70, "f32")
    ddx, ddz = wx - bx, wz - bz
    dl = math.hypot(ddx, ddz) or 1
    for _ in range(90):
        E.set_pos(h, wx + ddx / dl * 90, 0, wz + ddz / dl * 90)
        yaw_to(h, int(math.atan2(-ddx, -ddz) / math.pi * 32768))
        heal(h)
        yield 2
        if not (h.u32(h.syms[M] + 0xC) & 0x20000):
            break
    yield from T.tap(h, H.B, 2, 2)


def st_pit(h):
    yield from warp(h, 5)
    res.check("the pit", area(h) == 5, "area %d" % area(h))
    yield 60
    # Mario turned away from the idol (it sits at z -1600): he walks in, stops just outside its wake distance, the
    # player turns the camera round (C-right) and Mario round, then steps back toward it
    E.set_pos(h, 260, 0, 700)
    yield from E.walk_to(h, 260, 120, frames=120, radius=60)
    for _ in range(20):
        h.press(0, (0, 0))
        yield 2
    h.release()
    for _ in range(10):
        if look_angle(h, (boss(h)[0], boss(h)[1] + 520, boss(h)[2])) > 140:
            break
        yield from T.tap(h, H.R_CBUTTON, 2, 20)
    yaw_to(h, 0)
    yield 10
    print("  (before the wake: phase %d, the camera %.0f deg off the idol)"
          % (S(h, 0x3C), look_angle(h, (boss(h)[0], boss(h)[1] + 520, boss(h)[2]))))
    h.w32(h.syms["gE64Temple"] + 0x60, 1)     # (test: a stagger window lasts until hit)
    E.set_pos(h, 260, 0, -130)
    yaw_to(h, 0)
    yield 2
    first = look_angle(h, (boss(h)[0], boss(h)[1] + 520, boss(h)[2]))
    res.check("the awakening starts with the camera turned away from the idol (the case reported)", first > 90, "%.0f deg" % first)
    ang, whole, lines, eyes, frames = yield from intro_watch(h, "intro", False)
    check_intro(h, "the awakening", False, ang, whole, lines, eyes, frames)
    res.check("the fight begins (phase I, full life %d)" % BOSS_HP, S(h, 0x3C) == 2 and S(h, 0x40) == BOSS_HP,
              "phase %d hp %d" % (S(h, 0x3C), S(h, 0x40)))
    yield from fight_frames(h, 90, ((89, "m_p1"),))
    p1 = sample(h)
    v1 = room_vertex(h)
    # a death in the fight: back at the pit's entrance, the idol asleep, its life full
    x, y, z = yield from die_here(h, "the pit (in the fight)")
    shot(h, "m_respawn")
    res.check("the pit: after the death the idol sleeps on its throne again, its life full, Mario at the entrance",
              S(h, 0x3C) == 0 and S(h, 0x40) == BOSS_HP and z > 1500 and SB(h, 76) == 1,
              "phase %d hp %d, Mario at %.0f %.0f %.0f, retry %d" % (S(h, 0x3C), S(h, 0x40), x, y, z, SB(h, 76)))
    res.check("the pit: the light is the lair's own again", abs(FX(h, 16) - 1.0) < 0.01 and FX(h, 24) > 0.99,
              "light %.2f applied %.2f" % (FX(h, 16), FX(h, 24)))
    # the short intro
    h.w32(h.syms["gE64Temple"] + 0x60, 1)
    E.set_pos(h, -200, 0, -130)
    yaw_to(h, 0x8000)
    ang, whole, lines, eyes, frames = yield from intro_watch(h, "retry", True)
    check_intro(h, "the second try", True, ang, whole, lines, eyes, frames)
    res.check("the second try's intro is short", frames < 230, "%d game frames" % frames)
    yield from fight_frames(h, 60)
    p1 = sample(h)
    v1 = room_vertex(h)
    # phase II, phase III (the fight's own path), the escalation sampled after each fury
    force_phase(h, 10)
    yield from fight_frames(h, 150, ((20, "m_p2_fury"), (149, "m_p2")))
    p2, v2 = sample(h), room_vertex(h)
    force_phase(h, 5)
    yield from fight_frames(h, 170, ((24, "m_p3_fury"), (169, "m_p3")))
    p3, v3 = sample(h), room_vertex(h)
    if SHEET:   # (III at a throb's peak)
        for f in range(40):
            heal(h)
            yield 2
            if FX(h, 48) > 0.95:
                shot(h, "m_p3_peak")
                break
    print("escalation", p1, v1, p2, v2, p3, v3, flush=True)
    res.check("phases II and III reached by the fight's own path", S(h, 0x3C) == 4, "phase %d" % S(h, 0x3C))
    res.check("the pit gets darker phase by phase (sFx.light, a room vertex's red)",
              p1["light"] > p2["light"] + 0.15 > p3["light"] + 0.3 and v1 and v2 and v3 and v1[1] > v2[1] > v3[1],
              "light %.2f %.2f %.2f, vertex %s %s %s" % (p1["light"], p2["light"], p3["light"], v1, v2, v3))
    res.check("the circle glows hotter phase by phase (its glow)", p1["glow"] + 0.2 < p2["glow"] < p3["glow"] - 0.2,
              "glow %.2f %.2f %.2f" % (p1["glow"], p2["glow"], p3["glow"]))
    # the phases' knobs: quicker tells, shorter windows, more rings / columns / sweeps, faster throb, darker
    ph = h.syms["sPh"]
    knobs = []
    for i in range(3):
        b = ph + 24 * i
        knobs.append(dict(tell=h.f32(b), light=h.f32(b + 4), glow=h.f32(b + 8), pulse=h.s16(b + 12), window=h.s16(b + 14),
                          rings=h.u8(b + 16), columns=h.u8(b + 17), sweeps=h.u8(b + 18), rain=h.s16(b + 20)))
    a, b2, c3 = knobs
    res.check("the phases' knobs escalate (tells, windows, throb quicker; rings, columns, sweeps more; darker; III's eruptions)",
              a["tell"] > b2["tell"] > c3["tell"] and a["window"] > b2["window"] > c3["window"] and a["pulse"] > b2["pulse"] > c3["pulse"]
              and a["rings"] < b2["rings"] < c3["rings"] and a["columns"] < b2["columns"] < c3["columns"] and c3["sweeps"] > a["sweeps"]
              and a["light"] > b2["light"] > c3["light"] and a["glow"] < b2["glow"] < c3["glow"] and c3["rain"] > 0 == a["rain"],
              json.dumps(knobs))
    # the final blow: the flash, the hitstop, the light back by the tapes
    h.w32(h.syms["gE64Temple"] + 0x40, 1)
    yield from hit_furnace(h)
    white, freeze = 0, 0
    inside, eye0 = [], lakitu(h)[0]
    for f in range(12):
        yield 2
        white = max(white, FX(h, 52, "s32"))
        freeze = max(freeze, SB(h, 12))
        # (the hitstop's camera: still the fight's, never SM64's Lakitu back inside the kneeling idol)
        e = lakitu(h)[0]
        bx, by, bz = boss(h)
        if math.hypot(e[0] - bx, e[2] - bz) < 420 or math.dist(e, eye0) > CUT * 2:
            inside.append("f%d eye %s (%.0f from the idol, %.0f from the last)" % (f, [round(v) for v in e], math.hypot(e[0] - bx, e[2] - bz), math.dist(e, eye0)))
        eye0 = e
        if f == 2:
            shot(h, "m_final_flash")
            print("  (the final blow: Moloch at %.0f %.0f yaw %d, the eye at %s)" % (boss(h)[0], boss(h)[2],
                  h.s16(h.u32(h.syms["sB"]) + 0xD6) if h.u32(h.syms["sB"]) else -1, [round(v) for v in lakitu(h)[0]]))
    res.check("the final blow: Moloch falls, a white flash and a long hitstop", S(h, 0x3C) >= 5 and white > 0 and freeze > 12,
              "phase %d, flash %d, freeze %d" % (S(h, 0x3C), white, freeze))
    res.check("the final blow's hitstop keeps the fight's camera (no cut, not inside the idol)", not inside, "; ".join(inside[:3]))
    for f in range(330):
        heal(h)
        yield 2
        if f in (30, 120):
            shot(h, "m_dying_%d" % f)
    res.check("after the collapse the light is back and the tapes are out", FX(h, 16) > 0.97 and S(h, 0x58) >= 1,
              "light %.2f tapes %d" % (FX(h, 16), S(h, 0x58)))
    shot(h, "m_tapes")


def st_gameover(h):
    """no lives left: a death in the temple is the game over, the temple lets go"""
    yield from warp(h, 3)
    for _ in range(60):
        heal(h)
        yield 1
    h.w8(h.syms[M] + 0xAD, 0)
    h.w16(h.syms[M] + 0xAE, 0xFF)
    levels = set()
    for f in range(1500):
        yield 2
        levels.add(E.level(h))
        if E.level(h) != LEVEL_TEMPLE and S(h, 0) == 0 and f > 200:
            break
    for _ in range(120):
        yield 2
    res.check("game over still works: the temple lets go, the game goes on (the game over screen)",
              E.level(h) != LEVEL_TEMPLE and S(h, 0) == 0, "level %d (levels seen %s), temple on %d" % (E.level(h), sorted(levels), S(h, 0)))


def st_brazier(h):
    """a brazier's flames (vanilla bhvFlame) burn Mario briefly, like Moloch's fire: about a wedge, not SM64's full burn
    (2-3.5 wedges for brushing the pit's scenery). Before the idol wakes: the brazier at (-800, 600) is short of its
    line (z < -100)"""
    yield from warp(h, 5)
    for _ in range(40):
        heal(h)
        yield 1
    E.set_pos(h, -800, 400, 600)        # (dropped onto the bowl, into its flames)
    hp0, low, burnt = health(h), health(h), False
    for f in range(240):
        yield 1
        low = min(low, health(h))
        burnt = burnt or E.action(h) in (0x010208B4, 0x010208B5, 0x00020449)
        if f == 40 and not burnt:
            E.set_pos(h, -800, 400, 600)
    lost = (hp0 - low) / 256.0
    res.check("a brazier's flames burn Mario briefly (at most 1.5 wedges)", burnt and lost <= 1.5,
              "burnt %s, lost %.2f wedges" % (burnt, lost))
    heal(h)
    yield from warp(h, 4)


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple, the lodge", E.level(h) == LEVEL_TEMPLE and area(h) == 1, "level %d area %d" % (E.level(h), area(h)))
    h.w8(h.syms[M] + 0xAD, 9)     # (lives for the five deaths)
    yield from st_plane(h)
    for a in (1, 2, 3, 4):
        yield from warp(h, a)
        yield from die_here(h, AREAS[a])
    yield from st_brazier(h)
    yield from st_pit(h)
    yield from st_gameover(h)
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)


E.run(rom, script, save_dir=os.path.join(out, "save"), watchdog=60)
