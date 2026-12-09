#!/usr/bin/env python3
"""The Little St. James temple easter egg (base/src/earth64/e64_temple.c, e64t_*.c), played through on a map ROM
with the lsj_temple landmark: the door's leaves slide open, Mario walks in; the lodge (push the altar east, drop into the
hole), the party (ground-pound the cracked panel), the surveillance wing (beat the agents and the cult guards,
smash the hollow bookcase), the stair (down to the arch), Moloch's pit (the intro, the fight to the end -- the test
keeps Mario's health up and uses the stagger-window test bit, every hit is a real punch on the furnace), the
tapes (collected like a star: saved), out of the dark through the open door, which slides shut behind him. Screenshots of each area + frame-rate samples.

A seamless world ROM (--world, blob v4: out/roms/lsjw.z64, the 1:1 world) works too: the door comes from its regions'
objects (world units), Mario is put in front of it with the world's teleport, and every position is compared in the
current frame (world - gE64World.cx/cz). TEMPLE_QUICK=1: only the door, the lodge and the pause menu's EXIT COURSE
(back outside the door) -- the outside half without playing the temple through.

usage: test_temple.py [ROM] [OUTDIR]   (ROM default out/roms/lsj.z64: tools/generate.mjs --scene out/scenes/lsj)
"""
import json
import math
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

STOP = os.environ.get("TEMPLE_STOP", "")
rom = sys.argv[1] if len(sys.argv) > 1 else os.path.join(E.OUT, "roms", "lsj.z64")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "temple")
os.makedirs(out, exist_ok=True)
res = E.Result("temple")
data = open(rom, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
assert B is not None, "no blob in the ROM"
hdr = data[B:B + 0x80]
_, _, _, _, _, objs, nobj = struct.unpack(">IIIIIII", hdr[8:0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
WORLD = struct.unpack(">I", data[B + 0x90:B + 0x94])[0] & 0xFFFFFF   # (a seamless world: E64World)
if WORLD:
    # the regions' objects (base/src/earth64/e64.h E64Region / E64RegionCol), in world units
    W = B + WORLD
    R, = struct.unpack(">H", data[W + 2:W + 4])
    nx, nz = data[W + 4], data[W + 5]
    x0, z0 = struct.unpack(">ii", data[W + 8:W + 16])
    regs = B + (struct.unpack(">I", data[W + 0x38:W + 0x3C])[0] & 0xFFFFFF)
    objects = []
    for j in range(nz):
        for i in range(nx):
            col, colSize = struct.unpack(">II", data[regs + 32 * (j * nx + i) + 8:regs + 32 * (j * nx + i) + 16])
            if not col or not colSize:
                continue
            nv, nw, nt, no = struct.unpack(">HHIH", data[B + col:B + col + 10])
            at = B + col + 16 + ((6 * nv + 3) & ~3) + 8 * nt
            for q in range(no):
                t, x, y, z, yaw, prm = struct.unpack(">HhhhhH", data[at + 12 * q:at + 12 * q + 12])
                objects.append((t, int(x0 + (i + 0.5) * R) + x, y, int(z0 + (j + 0.5) * R) + z, yaw, prm))
door = next((o for o in objects if o[0] == 8), None)
_, dx, dy, dz, dyaw, k = door or (0, 0, 0, 0, 0, 100)
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)
res.check("the blob has the temple door (object type 8)", door is not None, str(door))
if door is None:
    print("RESULT FAIL")
    sys.exit(1)

LEVEL_TEMPLE = 24          # LEVEL_WF
A_LODGE, A_PARTY, A_WING, A_STAIR, A_PIT = 1, 2, 3, 4, 5
fps = {}


def frame(h):
    """world units -> the current frame: (cx, cz) to subtract (a plain map: 0 0)"""
    if not WORLD:
        return 0.0, 0.0
    w = h.syms["gE64World"]
    return h.f32(w + 0x0C), h.f32(w + 0x10)


def door_at(h):
    """the door's threshold in the current frame"""
    cx, cz = frame(h)
    return dx - cx, dz - cz


def put_mario(h, x, y, z):
    """Mario to (x y z) world units (a world: its teleport, then the frame follows him and his regions load)"""
    if not WORLD:
        E.set_pos(h, x, y, z)
        return
    w = h.syms["gE64World"]
    h.wf32(w + 0x40, x)
    h.wf32(w + 0x44, y)
    h.wf32(w + 0x48, z)
    h.w32(w + 0x3C, 1)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def heal(h):
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)


def yaw_to(h, yaw):
    h.w16(h.syms["gMarioStates"] + 0x2E, yaw & 0xFFFF)


def area(h):
    return S(h, 0x04)


def wait_area(h, a, frames=600):
    for _ in range(frames):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and area(h) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    yield 30


def measure(h, name, frames=90):
    """frames per second: game frames over vertical blanks (60 Hz) while Mario turns about"""
    t0, v0 = h.u32(h.syms["gGlobalTimer"]), h.u32(h.syms["gNumVblanks"])
    for f in range(frames):
        h.press(0, (70, 0) if f < frames // 2 else (-70, 0))
        yield 1
    h.release()
    t1, v1 = h.u32(h.syms["gGlobalTimer"]), h.u32(h.syms["gNumVblanks"])
    fps[name] = round(60.0 * (t1 - t0) / max(1, v1 - v0), 1)
    print("fps %s %.1f (cpu ticks %d)" % (name, fps[name], S(h, 0xA0)), flush=True)


# --- the framing and the HUD layout (the fights: Mario always in the picture, no HUD box over another)
HUD_NAMES = ["", "lives", "coins", "stars", "power", "camera", "radar", "dial", "prompt", "ribbon", "alt", "attitude",
             "throttle", "stall", "dash", "timer", "keys", "sel_title", "sel_name", "sel_prompt", "gauges", "glass",
             "weapon", "aim", "boss", "textbox", "reds", "subtitle"]
HUD_STACK = {"lives", "coins", "reds", "stars", "weapon"}   # (test_hud.py: the counters' grid keeps 1 px, the rest 2)
frame_log = {}      # stage -> [samples, bad, worst text]
hud_log = {}        # stage -> [samples with the boss plate, overlaps]


def mario_view(h):
    """Mario in the picture (his object's view-space position, gMarioObject->header.gfx.cameraToObject, at SM64's
    45 degree fov, 4:3): (x of his feet, y of his feet, y of his head) as fractions of the picture, None if behind"""
    ob = h.u32(h.syms["gMarioObject"])
    x, y, z = (h.f32(ob + 0x54 + 4 * i) for i in range(3))
    if z > -50:
        return None
    return (0.5 + x / -z / 0.552 * 0.5, 0.5 - y / -z / 0.414 * 0.5, 0.5 - (y + 150) / -z / 0.414 * 0.5)


def foe_between(h):
    """a foe's body (standing or going down, drawn) on the line from the camera's eye to Mario: he is hidden behind it"""
    bhv = h.syms.get("bhvE64tFoe")
    if bhv is None:
        return False
    L = h.syms["gLakituState"]
    ex, ey, ez = h.f32(L + 0x8C), h.f32(L + 0x90), h.f32(L + 0x94)
    mx, my, mz = E.pos(h)
    sx, sz = mx - ex, mz - ez
    sl = math.hypot(sx, sz)
    if sl < 1:
        return False
    for i in range(T.N_OBJS):
        o = h.syms["gObjectPool"] + i * T.OBJ_SIZE
        if not (h.s16(o + 0x74) & 1) or h.u32(o + 0x20C) != bhv or h.s16(o + 0x02) & 0x10:
            continue
        ox, oz = h.f32(o + 0xA0) - ex, h.f32(o + 0xA8) - ez
        t = (ox * sx + oz * sz) / (sl * sl)
        # (its body: 0.35 m to either side, shoulders 1.5 m up, a narrow head to 1.8 m -- the HUMAN rig, unscaled; the
        #  line beside it, or over its shoulders past the head, does not hide him. Hidden = the lines to his middle
        #  AND to his cap both run into its body: a foe right behind him may cover his legs, as in SM64, not his cap)
        fy = h.f32(o + 0xA4) + 160
        if 0 < t and t * sl < sl - 60 and abs(ox * sz - oz * sx) / sl < 60 and ey + (my + 80 - ey) * t < fy and ey + (my + 150 - ey) * t < fy:
            return "behind a foe %.0f from him, the eye %.0f from him, %.0f up" % ((1 - t) * sl, sl, ey - my)
    return False


def check_frame(h, stage, low=0.81, occlusion=False):
    """one sample: Mario wholly in the picture, his feet above `low` (the boss plate is at 198 / 240: a few pixels to
    spare); with `occlusion`, no foe's body between the eye and him"""
    v = mario_view(h)
    log = frame_log.setdefault(stage, [0, 0, ""])
    log[0] += 1
    hidden = occlusion and foe_between(h)
    if v is None or hidden or not (0.04 < v[0] < 0.96 and v[1] < low and v[2] > 0.03):
        log[1] += 1
        if not log[2]:
            log[2] = "first bad: %s%s" % (None if v is None else "x %.2f feet %.2f head %.2f" % v, " (%s)" % hidden if hidden else "")
        if os.environ.get("TEMPLE_DEBUG"):
            L = h.syms["gLakituState"]
            mx, my, mz = E.pos(h)
            ex, ey, ez = (h.f32(L + 0x8C + 4 * i) for i in range(3))
            print("BAD %s %s mario %.0f %.0f %.0f eye %.0f %.0f %.0f (%.0f out, %.0f up) %s" % (
                stage, None if v is None else "x %.2f feet %.2f head %.2f" % v, mx, my, mz, ex, ey, ez,
                math.hypot(ex - mx, ez - mz), ey - my, hidden or ""), flush=True)


def hud_boxes(h):
    b = h.syms["gE64HudBoxes"] + 392       # gE64HudBoxes[1]: the last complete frame
    out = []
    for i in range(min(h.s32(b + 4), 32)):
        e = b + 8 + 12 * i
        bid = h.s16(e)
        out.append((HUD_NAMES[bid] if 0 <= bid < len(HUD_NAMES) else str(bid), h.s16(e + 2), h.s16(e + 4), h.s16(e + 6), h.s16(e + 8)))
    return out


def check_hud(h, stage):
    bx = hud_boxes(h)
    log = hud_log.setdefault(stage, [0, []])
    if any(b[0] == "boss" for b in bx):
        log[0] += 1
    for i, a in enumerate(bx):
        for b in bx[i + 1:]:
            air = max(b[1] - a[3], a[1] - b[3], b[2] - a[4], a[2] - b[4])
            if a[0] != b[0] and air < (1 if a[0] in HUD_STACK and b[0] in HUD_STACK else 2):
                if len(log[1]) < 3:
                    log[1].append("%s %s over %s %s (%d px of air)" % (a[0], a[1:], b[0], b[1:], air))


sub_log = {"frames": 0, "shots": [], "bad": [], "seen": set(), "run": 0, "texts": {}}


def sub_check(h):
    """every frame: the subtitle (no box: a line or two of text near the bottom) inside the safe area, over no other
    HUD box; a shot of each one once it has faded in (the sheet's subtitle row)"""
    if E.level(h) != LEVEL_TEMPLE:
        sub_log["run"] = 0
        return
    bx = hud_boxes(h)
    sb = next((b for b in bx if b[0] == "subtitle"), None)
    if sb is None:
        sub_log["run"] = 0
        return
    sub_log["frames"] += 1
    sub_log["run"] += 1
    if not (8 <= sb[1] and sb[3] <= 312 and 150 <= sb[2] and sb[4] <= 232) and len(sub_log["bad"]) < 3:
        sub_log["bad"].append("outside the safe area %s" % (sb[1:],))
    for b in bx:
        air = max(b[1] - sb[3], sb[1] - b[3], b[2] - sb[4], sb[2] - b[4])
        if b[0] != "subtitle" and air < 2 and len(sub_log["bad"]) < 3:     # (the 2 px rule, test_hud.py's GAP)
            sub_log["bad"].append("subtitle %s over %s %s (%d px of air)" % (sb[1:], b[0], b[1:], air))
    key = (area(h), sb[1], sb[3], sb[2])
    if sub_log["run"] == 14 and key not in sub_log["seen"] and len(sub_log["shots"]) < 16:
        sub_log["seen"].add(key)
        name = "sub_%d_%02d" % (area(h), len(sub_log["shots"]))
        shot(h, name)
        sub_log["shots"].append(name)
        # (its text, for the sheet: sText.s, e64t_main.c)
        p, txt = h.u32(h.syms["sText"]), ""
        while p and len(txt) < 120 and h.u8(p + len(txt)):
            txt += chr(h.u8(p + len(txt)))
        sub_log["texts"][name] = txt


def sub_watch(h, gen):
    """forwards a stage's frames one at a time, checking the subtitle after each"""
    for n in gen:
        for _ in range(max(1, n or 1)):
            yield 1
            sub_check(h)


def door_watchers(h):
    """the island door's watchers (their behavior script is in the main segment, not segment 0x13: T.objects does
    not name it)"""
    bhv, base, n = h.syms["bhvE64TempleDoor"], h.syms["gObjectPool"], 0
    for i in range(T.N_OBJS):
        o = base + i * T.OBJ_SIZE
        if h.s16(o + 0x74) & 1 and h.u32(o + 0x20C) == bhv:
            n += 1
    return n


def project(h, p):
    """a world point (in the current frame) -> screen fractions (x right, y down; SM64's 45 deg fov, 4:3), or None"""
    L = h.syms["gLakituState"]
    foc = [h.f32(L + 0x80 + 4 * i) for i in range(3)]
    pos = [h.f32(L + 0x8C + 4 * i) for i in range(3)]
    f = [foc[i] - pos[i] for i in range(3)]
    n = math.sqrt(sum(v * v for v in f)) or 1
    f = [v / n for v in f]
    r = [-f[2], 0.0, f[0]]                      # forward x up(0,1,0): right on screen
    n = math.hypot(r[0], r[2]) or 1
    r = [r[0] / n, 0.0, r[2] / n]
    u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
    d = [p[i] - pos[i] for i in range(3)]
    z = sum(d[i] * f[i] for i in range(3))
    if z <= 1:
        return None
    return (0.5 + sum(d[i] * r[i] for i in range(3)) / (z * 0.552) / 2,
            0.5 - sum(d[i] * u[i] for i in range(3)) / (z * 0.414) / 2)


def door_paint(h, path, lx=-0.9, up=2.55):
    """the shut door's leaves, seen in a screenshot: the mean colour round the projection of a point on them (lx m
    across, up m high, on their face 0.3 m in the recess: the left leaf's lapis panel). Lapis (#22468a) is blue; the
    vestibule behind the open doorway is near black"""
    from PIL import Image
    X, Y, Z = S(h, 0x18, "f32"), S(h, 0x1C, "f32"), S(h, 0x20, "f32")
    v = project(h, (X + (lx * c - 0.3 * s) * k, Y + up * k, Z + (-lx * s - 0.3 * c) * k))
    if v is None or not (0.05 < v[0] < 0.95 and 0.05 < v[1] < 0.95):
        return None
    im = Image.open(path).convert("RGB")
    cx, cy = int(v[0] * im.width), int(v[1] * im.height)
    px = [im.getpixel((x, y)) for x in range(cx - 6, cx + 7, 2) for y in range(cy - 6, cy + 7, 2)]
    return tuple(sum(q[i] for q in px) / len(px) for i in range(3)), v


# --- the island door's sliding leaves (e64door_code.c): Mario in the door's frame, and never inside a leaf
LEAF_FACE, LEAF_BACK, LEAF_TRAVEL, HALF_W = -0.195, -0.52, 1.74, 1.8   # (door.mjs: the sun's face, the back, the slide)
DOOR_SEQ = os.environ.get("TEMPLE_DOORSEQ")   # a folder: every frame of the way in and out (door_sheet.py: video, sheet)


def door_local(h):
    """Mario in the door's frame, metres: (across, out of the facade)"""
    X, Z = S(h, 0x18, "f32"), S(h, 0x20, "f32")
    x, y, z = E.pos(h)
    return ((x - X) * c - (z - Z) * s) / k, ((x - X) * s + (z - Z) * c) / k


def leaf_clip(h):
    """Mario's body (25 units round his middle) inside a leaf (its slab, from its inner edge, slid aside by doorOpen,
    to the jamb): None, or what"""
    e, (lx, lz), rb = S(h, 0x14, "f32"), door_local(h), 25.0 / k
    if lz + rb > LEAF_BACK and lz - rb < LEAF_FACE and abs(lx) + rb > e * LEAF_TRAVEL and abs(lx) - rb < HALF_W:
        return "lx %.2f lz %.2f open %.2f" % (lx, lz, e)
    return None


def door_seq(h, tag, n):
    if DOOR_SEQ:
        os.makedirs(DOOR_SEQ, exist_ok=True)
        h.screenshot(os.path.join(DOOR_SEQ, "%s_%03d.png" % (tag, n)))


def shot_seen(h, name, tries=10):
    """an art shot with Mario drawn in it: a Mario just hit blinks (invincTimer: hidden every other frame), and the foe
    beside him may hit him again -- retake until his cap's red shows round where he projects"""
    from PIL import Image
    path = os.path.join(out, name + ".png")
    for _ in range(tries):
        h.w16(h.syms["gMarioStates"] + 0x26, 0)
        yield 1
        h.screenshot(path)
        v = mario_view(h)
        if v is None:
            continue
        im = Image.open(path).convert("RGB")
        x0, x1 = int(max(0, v[0] - 0.08) * im.width), int(min(1, v[0] + 0.08) * im.width)
        y0, y1 = int(max(0, v[2] - 0.05) * im.height), int(min(1, v[1]) * im.height)
        red = sum(1 for x in range(x0, x1, 4) for y in range(y0, y1, 4)
                  if (lambda p: p[0] > 150 and p[1] < 70 and p[2] < 70)(im.getpixel((x, y))))
        if red >= 6:
            return


def shot(h, name):
    h.screenshot(os.path.join(out, name + ".png"))


# TEMPLE_SHEET=1: the review sheet's extra shots (tests/base/temple_sheet.py puts them together): the lair from set
# camera spots, foes bleeding, Moloch's molten blood up close, the wing after its fight. The overlay's cinematic camera
# (e64t_main.c sCam: on, frames, total, from eye / focus, to eye / focus, now eye / focus) is held on a spot
SHEET = bool(os.environ.get("TEMPLE_SHEET"))


def cam_at(h, eye, focus):
    a = h.syms["sCam"]
    h.w32(a, 1)
    h.w32(a + 4, 0)
    h.w32(a + 8, 0)
    for off, v in ((0x0C, eye), (0x18, focus), (0x24, eye), (0x30, focus), (0x3C, eye), (0x48, focus)):
        for i in range(3):
            h.wf32(a + off + 4 * i, float(v[i]))


def cam_free(h):
    h.w32(h.syms["sCam"], 0)


def gibs(h):
    return h.s32(h.syms["sGibs"])


def tap_watch(h, hold, after, name, cam=None, extra=0, took=None):
    """T.tap(B) frame by frame: when the hit's blood appears (sGibs goes up), shots 1 and 4 frames later (the spray
    open) as NAME_a / _b, and one at the end (NAME_c, with `extra` frames more: the splats)"""
    g0, at = gibs(h), None
    h.press(H.B)
    for k in range(hold + after + extra):
        if k == hold:
            h.release()
        if cam:
            cam_at(h, *cam)
        yield 1
        if at is None and gibs(h) > g0:
            at = k
        if at is not None and k == at + 1:
            shot(h, name + "_a")
        if at is not None and k == at + 4:
            shot(h, name + "_b")
            if took is not None:
                took.append(1)
    if at is not None and extra:
        shot(h, name + "_c")


def sheet_spots(h, prefix, spots, settle=8):
    for name, eye, focus in spots:
        for _ in range(settle):
            cam_at(h, eye, focus)
            yield 1
        shot(h, "%s_%s" % (prefix, name))
    cam_free(h)
    yield 4


def walk(h, tx, tz, frames=400, radius=60, buttons=0, cond=None):
    for _ in range(frames):
        x, y, z = E.pos(h)
        if math.hypot(tx - x, tz - z) < radius or (cond and cond()):
            break
        h.press(buttons, E.stick_to(h, tx, tz, 80))
        yield 1
    h.release()


def settle_at(h, tx, tz, radius=30):
    """walk there, then creep (Mario slides on when he stops from a run)"""
    for mag, r in ((80, 200), (40, 80), (24, radius), (18, radius)):
        for f in range(300):
            x, y, z = E.pos(h)
            if math.hypot(tx - x, tz - z) < r:
                break
            h.press(0, E.stick_to(h, tx, tz, mag))
            yield 1
        h.release()
        yield 20


def st_door(h):
    # far enough out that it does not open yet (it opens within max(6 m, 700 units) as he comes up facing it)
    D = 1.3 * max(6 * k, 700)
    put_mario(h, dx + s * D, dy + (200 if WORLD else 60), dz + c * D)
    yield 2
    yaw_to(h, dyaw + 0x8000)
    yield 60 if not WORLD else 150
    res.check("the door is shut", S(h, 0x10) == 1 and S(h, 0x14, "f32") == 0.0,
              "doorState %d open %.2f" % (S(h, 0x10), S(h, 0x14, "f32")))
    if WORLD:
        fx, fz = door_at(h)
        res.check("the door stands at its spot in the frame", math.hypot(S(h, 0x18, "f32") - fx, S(h, 0x20, "f32") - fz) < 2,
                  "door %.0f %.0f, expected %.0f %.0f (frame %d %d)" % (S(h, 0x18, "f32"), S(h, 0x20, "f32"), fx, fz,
                                                                     h.s32(h.syms["gE64World"] + 4), h.s32(h.syms["gE64World"] + 8)))
    # (the player's camera behind Mario, looking at the door; the leaves' colour: back_outside, from the door's camera)
    shot(h, "1_door_shut")
    # he walks up: the leaves slide apart as he comes, he walks through them (never into them, never stopped) and in
    log, clips, stuck, went, last, n = [], [], 0, False, None, 0
    shots = {"1_door_opening": lambda e, st: e >= 0.4, "1_door_open": lambda e, st: e >= 0.999,
             "1_door_in": lambda e, st: st == 4}
    for f in range(400):
        fx, fz = door_at(h)
        if S(h, 0x10) != 4:
            h.press(0, E.stick_to(h, fx - s * 4 * k, fz - c * 4 * k, 64))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
        p = E.pos(h)
        e, st, (lx, lz) = S(h, 0x14, "f32"), S(h, 0x10), door_local(h)
        log.append((f, round(lz, 2), round(e, 3), st))
        door_seq(h, "in", n)
        n += 1
        cl = leaf_clip(h)
        if cl:
            clips.append("f%d %s" % (f, cl))
        if st != 4 and f > 10 and last is not None and math.hypot(p[0] - last[0], p[2] - last[2]) < 1.5:
            stuck += 1
        last = p
        went |= st == 4
        for name, cond in list(shots.items()):
            if cond(e, st):
                shot(h, name)
                del shots[name]
    h.release()
    opening = [r for r in log if 0 < r[2] < 1]
    first = next((r for r in log if r[2] > 0), None)
    steps = [log[i + 1][2] - log[i][2] for i in range(len(log) - 1)]
    print("door in: lz/open/state per frame", log[::3], flush=True)
    res.check("the leaves start to open while he is still on his way (more than 2 m out)",
              first is not None and first[1] > 2.0, "first open at %s" % (first,))
    res.check("they slide open over time, never back while he comes, no jump (15+ frames, <= 0.1 a frame)",
              len(opening) >= 15 and steps and min(steps) >= 0 and max(steps) <= 0.1,
              "%d frames between, steps %.3f..%.3f" % (len(opening), min(steps or [0]), max(steps or [0])))
    res.check("he is never inside a leaf", not clips, "; ".join(clips[:4]))
    res.check("he walks on without being stopped", stuck == 0, "%d frames stuck" % stuck)
    res.check("through the open door he goes in", went and E.level(h) == LEVEL_TEMPLE,
              "doorState %d level %d" % (S(h, 0x10), E.level(h)))


def st_lodge(h):
    yield from wait_area(h, A_LODGE)
    res.check("the lodge: the overlay is in", S(h, 0) == 1 and area(h) == A_LODGE and S(h, 0x08) == 1,
              "on %d area %d loadOk %d, %d bytes unpacked in %.1f ms" % (S(h, 0), area(h), S(h, 0x08), S(h, 0x0C),
                                                                          S(h, 0x7C) / 46875.0))
    # the entrance, inside: the double door swings open on the daylight, Mario walks in, it shuts behind him
    states, peak, shots = set(), 0.0, set()
    for f in range(400):
        st, op = S(h, 0x10), S(h, 0x14, "f32")
        states.add(st)
        peak = max(peak, op)
        if st == 5 and op > 0.5 and "open" not in shots:
            shots.add("open")
            shot(h, "2_lodge_door_opening")
        if st == 6 and "walk" not in shots and S(h, 0x14, "f32") >= 1.0:
            for _ in range(25):
                yield 1
            shots.add("walk")
            shot(h, "2_lodge_walk_in")
        if st == 8 and "shut" not in shots:
            shots.add("shut")
            shot(h, "2_lodge_door_shut")
        if st == 8 and S(h, 0x5C) == 0:
            break
        yield 1
    x, y, z = E.pos(h)
    res.check("the lodge's door swings open, Mario walks in, it shuts behind him",
              {5, 6, 7, 8} <= states and peak >= 0.99 and S(h, 0x14, "f32") == 0.0 and S(h, 0x5C) == 0,
              "states %s, opened %.2f, now %.2f, cinematic %d, Mario at %.0f %.0f" % (sorted(states), peak,
                                                                                      S(h, 0x14, "f32"), S(h, 0x5C), x, z))
    shot(h, "2_lodge")
    yield from measure(h, "lodge")
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")     # the altar
    E.set_pos(h, gx - 180, 0, gz)
    yaw_to(h, 0x4000)
    shot(h, "2_lodge_set")
    yield 20
    for f in range(400):
        h.press(0, E.stick_to(h, gx + 3000, gz, 80))
        yield 1
        if S(h, 0x28, "f32") >= 170 or area(h) != A_LODGE:
            break
        if f == 30:
            shot(h, "2_lodge_push")
            wa = h.u32(h.syms["gMarioStates"] + 0x60)
            if wa:
                print("wall verts", [h.s16(wa + 0xA + 2 * i) for i in range(9)], "obj %x" % h.u32(wa + 0x2C), flush=True)
        if f % 10 == 0:
            ms = h.syms["gMarioStates"]
            print("push f%d mario %.0f %.0f %.0f act %x flags %x wall %x fyaw %x altar %.0f imag %.1f iyaw %x fvel %.1f cyaw %x" % (f, *E.pos(h), E.action(h), h.u32(ms + 4), h.u32(ms + 0x60), h.u16(ms + 0x2E), S(h, 0x28, "f32"), h.f32(ms + 0x20), h.u16(ms + 0x24), h.f32(ms + 0x54), h.u16(h.u32("gCamera") + 2)), flush=True)
    h.release()
    res.check("the altar is pushed east (the hole opens)", S(h, 0x28, "f32") >= 100 or area(h) == A_PARTY, "%.0f units" % S(h, 0x28, "f32"))
    yield 60
    shot(h, "2_lodge_hole")
    yield from walk(h, gx, gz, 200, 20, cond=lambda: E.level(h) != LEVEL_TEMPLE or area(h) != A_LODGE)


# --- the party's masquerade (e64t_party.c gTParty, e64t.h: phase timer wave left kills hostHp pulledAt musicAt crack
# blocks clashes strikes hitsOnMario lights attackers hold spin griefs wedges dropAt)
P_INTRO, P_WAIT, P_PULL, P_FIGHT, P_FINALE, P_OPEN = range(6)
SEQ = {}
for _ln in open(os.path.join(E.OUT, "base", "sm64", "include", "seq_ids.h")):
    _ln = _ln.strip()
    if _ln.startswith("SEQ_") and "," in _ln:
        SEQ[_ln.split(",")[0]] = len(SEQ)


def P(h, off):
    return h.s32(h.syms["gTParty"] + off)


def level_music(h):
    """the level's sequence player: (enabled, seq, the loudest note's envelope on its channels)"""
    p = h.syms["gSequencePlayers"]
    en, seq = bool(h.u8(p) & 0x80), h.u8(p + 5)
    chans = [h.u32(p + 0x2C + 4 * c) for c in range(16)]
    notes, best = h.u32(h.syms["gNotes"]), 0
    if en:
        for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
            n = notes + 0xC0 * i
            layer = h.u32(n + 0x2C)
            if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) in chans:
                best = max(best, h.s16(n + 0x5A))
    return en, seq, best


PULLLOOK = os.environ.get("TEMPLE_PULLLOOK")


def pull_look(h, name, walk=False):
    """the sword pull / the carried katana from Mario's side and from in front of him, the camera re-aimed at him each
    frame and the shot 3 frames on (the picture lags the game's camera by a frame or two), with where his right fist's
    grip point is (e64_weapons.c gE64KtFist) against the blade's axis at 0,0"""
    def views():
        mx, my, mz = E.pos(h)
        yaw = h.s16(h.syms["gMarioStates"] + 0x2E) / 32768.0 * math.pi
        fx, fz, rx, rz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
        return {"side": ((mx + rx * 230 + fx * 40, my + 75, mz + rz * 230 + fz * 40), (mx + fx * 20, my + 65, mz + fz * 20)),
                "front": ((mx + fx * 250 - rx * 70, my + 105, mz + fz * 250 - rz * 70), (mx, my + 70, mz))}
    for view in ("side", "front"):
        for _ in range(3):
            cam_at(h, *views()[view])
            if walk:
                mx, my, mz = E.pos(h)
                h.press(0, E.stick_to(h, mx * 0.9 + 60, mz * 0.9 + 400, 36))
            yield 1
        shot(h, "pl_%s_%s" % (name, view))
    mx, my, mz = E.pos(h)
    fa = h.syms["gE64KtFist"]
    fist = [h.f32(fa + 4 * i) for i in range(6)]
    print("pull_look %-14s t %3d mario %7.1f %6.1f %7.1f yaw %6d  R fist %7.1f %6.1f %7.1f (off axis %5.1f)  L fist %7.1f %6.1f %7.1f  frame %d gt %d"
          % (name, P(h, 4), mx, my, mz, h.s16(h.syms["gMarioStates"] + 0x2E), fist[0], fist[1], fist[2],
             math.hypot(fist[0], fist[2]), fist[3], fist[4], fist[5], h.s32(h.syms["gE64KtFistFrame"]),
             h.u32(h.syms["gGlobalTimer"])), flush=True)


def party_shot(h, name):
    if SHEET:
        shot(h, "party_" + name)


def st_party(h):
    for _ in range(600):     # (no settling wait: the intro starts at once)
        yield 1
        if E.level(h) == LEVEL_TEMPLE and area(h) == A_PARTY and S(h, 0) == 1:
            break
    res.check("down the hole: the party", area(h) == A_PARTY, "area %d" % area(h))
    shot(h, "3_party")
    # the intro: the club's music (SEQ_E64_PARTY) -- the couples kiss, Mario drops in, they stop and turn -- dead on the
    # host's line (gTParty.dropAt); they draw in silence
    club, hush, seen, said = 0, 0, set(), []
    for f in range(900):
        heal(h)
        yield 1
        en, seq, lv = level_music(h)
        drop = P(h, 0x4C)
        if drop == 0 and en and seq == SEQ["SEQ_E64_PARTY"]:
            club = max(club, lv)
        elif drop and h.u32(h.syms["gTFrame"]) - drop >= 15:
            hush = max(hush, lv)
        ph, t = P(h, 0), P(h, 4)
        if ph != P_INTRO:
            break
        if f == 0:
            print("party intro: the test sees it from its frame %d" % t, flush=True)
        for st, name in ((75, "kiss"), (156, "turn"), (214, "stare"), (306, "line"), (416, "draw")):
            if t >= st and t < st + 20 and name not in seen:   # (the warp's fade: seen from ~63)
                seen.add(name)
                shot(h, "3_party_intro_%s" % name)
    res.check("the party's club music plays from the entry, then stops on the host's line (silent from 15 frames on)",
              club > 2000 and P(h, 0x4C) != 0 and hush < 300, "club ADSR max %d, dropAt %d, after it %d" % (club, P(h, 0x4C), hush))
    res.check("the intro ends with the blade waiting (phase WAIT)", P(h, 0) == P_WAIT, "phase %d t %d" % (P(h, 0), P(h, 4)))
    shot(h, "3_party_ring")
    yield from measure(h, "party")
    # the way down is shut before the fight: a ground pound beside the blade does nothing
    yield from settle_at(h, 40, 40)
    yield from T.tap(h, H.A, 3, 12)
    yield from T.tap(h, H.Z, 3, 2)
    yield 40
    res.check("the dance floor is whole before the fight (a ground pound does nothing)",
              S(h, 0x2C) == 0 and P(h, 0x20) == 0 and area(h) == A_PARTY, "floorBroken %d crack %d area %d" % (S(h, 0x2C), P(h, 0x20), area(h)))
    # the pull: at the blade, B -- the fight's music starts with it
    yield from settle_at(h, 0, 110, 40)
    x, y, z = E.pos(h)
    yaw_to(h, int(math.atan2(0 - x, 0 - z) / math.pi * 32768))
    yield 2
    en0, seq0, loud0 = level_music(h)
    h.press(H.B)
    yield 2
    h.release()
    onset = None
    pulled = None
    for f in range(140):
        heal(h)
        yield 1
        if P(h, 0) == P_PULL and P(h, 4) == 20:
            shot(h, "3_party_pull")
        if PULLLOOK and P(h, 0) == P_PULL and P(h, 4) in (2, 10, 18, 26, 34, 40, 48):
            yield from pull_look(h, "pull_%02d" % P(h, 4))
        if pulled is None and P(h, 0x18):
            pulled = h.u32(h.syms["gTFrame"])
            yield 6
            shot(h, "3_party_drawn")
        en, seq, lv = level_music(h)
        if onset is None and en and seq == SEQ["SEQ_E64_PARTY_FIGHT"] and lv > 2000:
            onset = h.u32(h.syms["gTFrame"])
        if P(h, 0) == P_FIGHT:
            break
    en, seq, lv = level_music(h)
    res.check("B at the blade pulls it (the pull, then the fight)", P(h, 0x18) != 0 and P(h, 0) == P_FIGHT,
              "phase %d pulledAt %d" % (P(h, 0), P(h, 0x18)))
    res.check("the fight's music starts on the pull (silent before, SEQ_E64_PARTY_FIGHT after, its first notes within 8 frames of the blade)",
              loud0 < 300 and en and seq == SEQ["SEQ_E64_PARTY_FIGHT"] and onset is not None and pulled is not None and abs(onset - pulled) <= 8,
              "before: loud %d; after: enabled %s seq 0x%02x; first notes at frame %s, blade out at %s" % (loud0, en, seq, onset, pulled))
    res.check("the katana is in his hand for the duel", weapon(h) == 1, "weapon %d" % weapon(h))
    if PULLLOOK:
        # (TEMPLE_PULLLOOK: the katana carried -- standing, then walking a circle, each from the side and the front;
        #  the guests kept off him meanwhile, test bit 13)
        tb = h.syms["gE64Temple"] + 0x60
        test0 = h.u32(tb)
        h.w32(tb, test0 | (1 << 13))
        yield 20
        yield from pull_look(h, "hold_stand")
        yield from walk(h, -300, -250, 60, 80)
        for k in (0, 1, 2):
            heal(h)
            yield from pull_look(h, "hold_walk%d" % k, walk=True)
            yield 3 + 2 * k
        h.release()
        # (the blood on the blade, e64_weapons.c gE64KtBlood: levels 1, 2 and 4 forced, standing)
        for lv in (1, 2, 4):
            h.w32(h.syms["gE64KtBlood"], lv)
            yield 4
            yield from pull_look(h, "blood%d" % lv)
        h.w32(h.syms["gE64KtBlood"], 0)
        cam_free(h)
        h.w32(tb, test0)
    res.check("the disco lights go wild with the music", P(h, 0x34) == 1, "lights %d" % P(h, 0x34))
    # the duel: real katana cuts on the nearest guest standing (Mario kept alive: the test checks the fight's flow)
    shots = set()
    t0, v0, grief, rage = None, None, None, None
    for f in range(12000):
        heal(h)
        ph = P(h, 0)
        if ph != P_FIGHT:
            break
        if P(h, 8) == 1 and t0 is None:
            t0, v0 = h.u32(h.syms["gGlobalTimer"]), h.u32(h.syms["gNumVblanks"])
        if t0 is not None and "fps" not in shots and h.u32(h.syms["gGlobalTimer"]) - t0 >= 150:
            shots.add("fps")
            t1, v1 = h.u32(h.syms["gGlobalTimer"]), h.u32(h.syms["gNumVblanks"])
            fps["party_fight"] = round(60.0 * (t1 - t0) / max(1, v1 - v0), 1)
            print("fps party_fight %.1f" % fps["party_fight"], flush=True)
        ex, ez = S(h, 0x80, "f32"), S(h, 0x88, "f32")
        x, y, z = E.pos(h)
        d = math.hypot(ex - x, ez - z)
        if ex == 0 and ez == 0:
            yield 1
            continue
        if d > 190:
            h.press(0, E.stick_to(h, ex, ez, 80))
            yield 1
        else:
            h.release()
            yaw_to(h, int(math.atan2(ex - x, ez - z) / math.pi * 32768))
            yield 1
            yield from T.tap(h, H.B, 2, 5)
        if grief is None and P(h, 0x44) > 0:
            grief = f
        if SHEET and rage is None and P(h, 0x34) == 2:
            # (the review sheet: the host's rage cinematic, wide and close -- frame by frame, hands off: he is held)
            rage = f
            h.release()
            for k in range(100):
                heal(h)
                yield 1
                for kk, name in ((24, "a"), (40, "b"), (66, "c"), (92, "d")):
                    if k == kk:
                        shot(h, "3_party_rage_" + name)
        if grief is not None and f >= grief + 25 and "grief" not in shots:
            shots.add("grief")
            shot(h, "3_party_fight_grief")
        for key, cond in (("wave0", P(h, 8) == 0 and P(h, 0x38) > 0), ("wave1", P(h, 8) == 1 and P(h, 0x38) >= 1),
                          ("host", P(h, 8) == 2 and P(h, 0x14) < 8), ("rage", P(h, 0x34) == 2)):
            if cond and key not in shots:
                shots.add(key)
                shot(h, "3_party_fight_" + key)
        if f % 300 == 0:
            print("duel f%d wave %d left %d kills %d host %d blocks %d clashes %d strikes %d hits on Mario %d" % (
                f, P(h, 8), P(h, 0xC), P(h, 0x10), P(h, 0x14), P(h, 0x24), P(h, 0x28), P(h, 0x2C), P(h, 0x30)), flush=True)
    h.release()
    res.check("the duel is won: the couples, then the host (boss bar to 0)",
              P(h, 0) in (P_FINALE, P_OPEN) and P(h, 0x10) == 7 and P(h, 0x14) == 0,
              "phase %d wave %d kills %d host hp %d; blocks %d clashes %d strikes %d hits on Mario %d (%d wedges, kept alive)" % (
                  P(h, 0), P(h, 8), P(h, 0x10), P(h, 0x14), P(h, 0x24), P(h, 0x28), P(h, 0x2C), P(h, 0x30), P(h, 0x48)))
    res.check("the guests fight back: they parried and struck", P(h, 0x24) > 0 and P(h, 0x2C) > 0,
              "blocks %d strikes %d" % (P(h, 0x24), P(h, 0x2C)))
    res.check("a partner knelt by the fallen one", P(h, 0x44) > 0, "griefs %d" % P(h, 0x44))
    res.check("the dance floor stays whole until the host falls", P(h, 0x20) == 0 or P(h, 0) == P_OPEN or P(h, 4) > 200,
              "crack %d phase %d t %d" % (P(h, 0x20), P(h, 0), P(h, 4)))
    # the end: the music resolves, the lights calm, then the crack
    for f in range(400):
        heal(h)
        yield 1
        if P(h, 0) == P_FINALE and P(h, 4) == 60:
            shot(h, "3_party_end")
        if SHEET and P(h, 0) == P_FINALE and P(h, 4) in (8, 30, 75, 96, 120, 150, 190, 205, 218, 260, 290):
            shot(h, "3_party_fin_%03d" % P(h, 4))
        if P(h, 0) == P_FINALE and P(h, 4) == 235:
            shot(h, "3_party_crack")
        if P(h, 0) == P_OPEN:
            break
    res.check("won: the lights calm, the dance floor cracks open", P(h, 0) == P_OPEN and P(h, 0x20) == 1 and P(h, 0x34) == 3,
              "phase %d crack %d lights %d" % (P(h, 0), P(h, 0x20), P(h, 0x34)))
    px, pz = S(h, 0x90, "f32"), S(h, 0x98, "f32")     # the panel
    yield from settle_at(h, px, pz)
    shot(h, "3_party_floor")
    ms = h.syms["gMarioStates"]
    print("panel at %.0f %.0f, mario %.0f %.0f %.0f act %x floor %x" % (px, pz, *E.pos(h), E.action(h), h.u32(ms + 0x68)), flush=True)
    yield from T.tap(h, H.A, 3, 12)
    yield from T.tap(h, H.Z, 3, 2)
    for f in range(120):
        yield 1
        if f % 10 == 0:
            print("gp f%d mario %.0f %.0f %.0f act %x floor %x" % (f, *E.pos(h), E.action(h), h.u32(ms + 0x68)), flush=True)
        if S(h, 0x2C) or area(h) != A_PARTY:
            break
    res.check("a ground pound smashes the cracked panel", S(h, 0x2C) == 1 or area(h) == A_WING)


def weapon(h):
    return h.s32(h.syms["gE64Weapons"])


def select_weapon(h, w):
    """the D-pad right until weapon w (0 fists, 1 katana, 2 shotgun) is out, the draw over"""
    for _ in range(4):
        if weapon(h) == w:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 24


def wing_weapon_kill(h, w, standoff, name):
    """walk to `standoff` from the nearest foe standing, face it, use weapon w (B) until it goes down"""
    k0, wk0 = S(h, 0x8C), S(h, 0xA4 + 4)
    yield from select_weapon(h, w)
    res.check("the %s is out" % name, weapon(h) == w, "weapon %d" % weapon(h))
    for f in range(1500):
        heal(h)
        if S(h, 0x8C) > k0:
            break
        ex, ez = S(h, 0x80, "f32"), S(h, 0x88, "f32")
        x, y, z = E.pos(h)
        d = math.hypot(ex - x, ez - z)
        if d > standoff + 60 or (f % 200) == 199:
            if (f % 200) == 199:
                # (stuck behind furniture: stepped round, in the corridor's middle)
                E.set_pos(h, ex + (standoff if x > ex else -standoff), 0, 0)
                yield 5
                continue
            h.press(0, E.stick_to(h, ex, ez, 80))
            yield 1
        else:
            h.release()
            yaw_to(h, int(math.atan2(ex - x, ez - z) / math.pi * 32768))
            yield 2
            check_frame(h, "wing", 0.92, occlusion=True)
            if f % 40 < 20 and name == "shotgun":
                shot(h, "4_wing_%s" % name)
            yield from T.tap(h, H.B, 2, 14 if w == 2 else 6)
    h.release()
    res.check("an enemy beaten with the %s" % name, S(h, 0x8C) > k0 and S(h, 0xA8) > wk0,
              "kills %d -> %d, weapon kills %d, last hit kind %d" % (k0, S(h, 0x8C), S(h, 0xA8), S(h, 0xAC)))
    check_frame(h, "wing", 0.92, occlusion=True)
    yield from shot_seen(h, "4_wing_%s_done" % name)


def st_wing(h):
    yield from wait_area(h, A_WING)
    res.check("through the floor: the surveillance wing", area(h) == A_WING, "area %d" % area(h))
    yield 60
    shot(h, "4_wing")
    cam = h.u32("gCamera")
    print("wing cam focus %.0f %.0f %.0f pos %.0f %.0f %.0f mario %.0f %.0f %.0f" % (
        h.f32(cam + 4), h.f32(cam + 8), h.f32(cam + 12), h.f32(cam + 16), h.f32(cam + 20), h.f32(cam + 24), *E.pos(h)), flush=True)
    if os.environ.get("TEMPLE_PROBE"):
        return
    yield from measure(h, "wing")
    res.check("down from the party's duel with his fists again", weapon(h) == 0, "weapon %d" % weapon(h))
    n0 = S(h, 0x30)
    res.check("the wing's enemies are there", n0 >= 6, "%d" % n0)
    # the weapons (e64_weapons.c through e64_temple_hit_*): one foe cut down with the katana up close, one shot
    # down with the shotgun from across the corridor; the rest with the fists
    yield from wing_weapon_kill(h, 1, 120, "katana")
    k1 = S(h, 0xA8)
    yield from wing_weapon_kill(h, 2, 450, "shotgun")
    res.check("the shotgun's kill is its own (the weapon kills went up again)", S(h, 0xA8) > k1 and S(h, 0xAC) == 2,
              "weapon kills %d -> %d, last kind %d" % (k1, S(h, 0xA8), S(h, 0xAC)))
    yield from select_weapon(h, 0)
    wing_hits, coins_shot, kills0, coins_seen = [0, -999], [0], S(h, 0x8C), [0]
    best, since, tele = 1e9, 0, -999
    for f in range(9000):
        heal(h)
        if f % 8 == 0 and S(h, 0x8C) > kills0 and coins_seen[0] == 0:
            # (a spawned coin's init switches it to bhvYellowCoin: bhv_spawned_coin_init)
            coins_seen[0] = len([c for c in T.objects(h) if c["bhv"] in ("bhvSingleCoinGetsSpawned", "bhvYellowCoin")])
        if S(h, 0x30) == 0:
            break
        ex, ez = S(h, 0x80, "f32"), S(h, 0x88, "f32")
        x, y, z = E.pos(h)
        d = math.hypot(ex - x, ez - z)
        if d < best - 20:
            best, since = d, 0
        since += 1
        if since > 90 and d > 160:
            # (stuck behind a bed or a cabinet: the test steps round it -- the blows stay real)
            E.set_pos(h, ex + (60 if x > ex else -60), 0, ez + (-120 if ez > 0 else 120))
            best, since, tele = 1e9, 0, f
            yield 5
            continue
        if d > 160:
            h.press(0, E.stick_to(h, ex, ez, 80))
            yield 1
            if d < 600 and f % 10 == 0 and f - tele > 40:
                check_frame(h, "wing", 0.92, occlusion=True)    # (closing in on it)
        else:
            # face it, punch (a three-hit combo)
            h.press(0, E.stick_to(h, ex, ez, 20))
            yield 2
            if f - tele > 40:
                check_frame(h, "wing", 0.92, occlusion=True)
            if SHEET and wing_hits[0] < 4 and f - wing_hits[1] > 60:
                took = []
                yield from tap_watch(h, 2, 4, "s_wing_hit_%d" % wing_hits[0], extra=6, took=took)
                if took:
                    wing_hits[0], wing_hits[1] = wing_hits[0] + 1, f
            else:
                yield from T.tap(h, H.B, 2, 4)
            gt = h.u32(h.syms["gGlobalTimer"])
            if SHEET and S(h, 0x8C) > kills0 and coins_shot[0] == 0:
                coins_shot[0] = gt + 49     # (a downed foe's coins: oTimer 45 of its fall)
                coins_shot.append((ex, ez))
            if SHEET and coins_shot[0] > 0 and gt >= coins_shot[0]:
                cx2, cz2 = coins_shot[1]
                coins = [c for c in T.objects(h) if c["bhv"] in ("bhvSingleCoinGetsSpawned", "bhvYellowCoin")]
                print("sheet: a downed foe's coins", [tuple(round(v) for v in c["pos"]) for c in coins], flush=True)
                if coins:
                    cx2, cy2, cz2 = coins[0]["pos"]
                for _ in range(3):
                    cam_at(h, (cx2 + 300, 300, cz2 * 0.3), (cx2, 80, cz2))
                    yield 1
                shot(h, "s_wing_coins")
                cam_free(h)
                coins_shot[0] = -1
        if f == 600:
            shot(h, "4_wing_fight")
    h.release()
    res.check("a downed foe drops its coins (oNumLootCoins set: obj_spawn_loot_yellow_coins counts down from it)",
              coins_seen[0] >= 1, "most coins out at once %d" % coins_seen[0])
    res.check("the agents and the cult guards are beaten", S(h, 0x30) == 0, "left %d, kills %d" % (S(h, 0x30), S(h, 0x8C)))
    # (the test's own teleports -- stepping round furniture -- are skipped for 40 frames: the camera eases after them)
    fl = frame_log.get("wing", [0, 0, ""])
    res.check("the wing's camera keeps Mario in the picture in the fights, never behind a foe", fl[0] >= 20 and fl[1] == 0,
              "%d samples, %d bad %s" % tuple(fl))
    for _ in range(260):    # (the cinematic toward the bookcase)
        heal(h)
        yield 1
    shot(h, "4_wing_bookcase")
    if SHEET:
        # the wing after the fight: the corridor's floor both ways from high up, then each bedroom (its bed clean)
        spots = [("hall_w", (1700, 340, 0), (-600, 0, 0)), ("hall_e", (-1700, 340, 0), (600, 0, 0))]
        for xc in (-1100, 0, 1100):
            for sz in (-1, 1):
                spots.append(("room%d%s" % (xc // 1100 + 1, "n" if sz < 0 else "s"), (xc + 200, 300, sz * 340),
                              (xc - 90, 40, sz * 640)))
        yield from sheet_spots(h, "s_wing", spots)
    wx, wz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for f in range(1500):
        heal(h)
        if S(h, 0x38) or area(h) != A_WING:
            break
        x, y, z = E.pos(h)
        if abs(z) > 250:
            # (left in a bedroom by the fight -- a foe's shove: out through its doorway first (rooms at x -1100, 0, 1100,
            # doorways 300 wide: wing.mjs), the straight line is a wall)
            xc = round(x / 1100.0) * 1100.0
            h.press(0, E.stick_to(h, xc, z, 70) if abs(x - xc) > 80 else E.stick_to(h, xc, 0, 70))
            yield 1
        elif math.hypot(wx - 160 - x, wz - z) > 50:
            h.press(0, E.stick_to(h, wx - 160, wz, 70))
            yield 1
        else:
            yaw_to(h, 0x4000)
            yield 2
            yield from T.tap(h, H.B, 2, 10)
    res.check("the hollow bookcase is smashed open", S(h, 0x38) == 1, "hits %d" % S(h, 0x34))
    yield 30
    shot(h, "4_wing_passage")
    yield from walk(h, wx + 250, wz, 300, 40, cond=lambda: area(h) != A_WING or E.play_mode(h) != 0)


def st_stair(h):
    yield from wait_area(h, A_STAIR)
    res.check("through the secret door: the stair", area(h) == A_STAIR, "area %d" % area(h))
    shot(h, "5_stair")
    yield from measure(h, "stair")
    ax, ay, az = S(h, 0x90, "f32"), S(h, 0x94, "f32"), S(h, 0x98, "f32")
    # (the stair's camera, e64t_main.c stair_cam: SM64's close camera hid Mario behind a rib's pilaster on the bottom
    #  landing and cut the wall black -- the eye must stay inside the vault, away from the walls, Mario in the picture)
    L = h.syms["gLakituState"]
    walls = []
    for f in range(1500):
        if area(h) != A_STAIR or E.play_mode(h) != 0:
            break
        # (down the middle, as a player steers: measure() left him against a wall, and straight at the arch from there
        #  he walked into a rib's pilaster head-on and stood)
        mx_, _, mz_ = E.pos(h)
        h.press(0, E.stick_to(h, ax, az, 80) if abs(mx_) < 120 else E.stick_to(h, 0, mz_ - 250, 80))
        yield 1
        if f > 8 and f % 3 == 0:
            check_frame(h, "stair")
            ex, ey, ez = (h.f32(L + 0x8C + 4 * i) for i in range(3))
            fl = 0 if ez >= 1500 else -700 if ez <= -1400 else -700 * (1500 - ez) / 2900
            if not (abs(ex) < 200 and fl + 60 < ey < fl + 320) and not walls:
                walls.append("f%d eye %.0f %.0f %.0f" % (f, ex, ey, ez))
        if f in (20, 60, 120):
            shot(h, "5_stair_down_%d" % f)
            print("stair f%d mario %.0f %.0f %.0f action %x" % ((f, *E.pos(h)) + (E.action(h),)), flush=True)
    h.release()
    fl = frame_log.get("stair", [0, 0, ""])
    res.check("the stair's camera keeps Mario in the picture", fl[0] > 20 and fl[1] == 0, "%d samples, %d bad %s" % tuple(fl))
    res.check("the stair's camera stays inside the vault, off the walls and their pilasters", not walls, "; ".join(walls))


def st_pit(h):
    yield from wait_area(h, A_PIT)
    res.check("down the stair: Moloch's pit", area(h) == A_PIT, "area %d" % area(h))
    shot(h, "6_pit")
    yield from measure(h, "pit")
    if SHEET:
        yield from sheet_spots(h, "s_pit", [
            ("wide", (0, 1500, 2300), (0, 250, -900)),
            ("wide2", (1600, 1100, 1600), (-700, 300, -700)),
            ("skel", (1800, 700, 260), (2393, 560, 0)),
            ("skel2", (-1180, 700, 1180), (-1646, 560, 1646)),
            ("skel3", (-1600, 700, 160), (-2276, 560, 0)),
            ("gibbet", (-930, 860, -1380), (-1256, 760, -1879)),
            ("hang", (1680, 840, 300), (2217, 760, 441)),
            ("flesh", (-1250, 380, 700), (-2125, 120, 880)),
            ("flesh2", (1300, 330, -500), (2125, 80, -880)),
        ], settle=12)
    h.w32(h.syms["gE64Temple"] + 0x60, 1)    # (test: a stagger window lasts until he is hit)
    for f in range(400):
        heal(h)
        # (it wakes when he is within 15 m of it, e64t_boss.c B_ASLEEP: z < idol z + 1500 = -100 -- walk past that
        #  line; aimed at the middle (0, 0) he stopped short of it in TEMPLE_SHEET runs, where he starts from rest)
        h.press(0, E.stick_to(h, 0, -400, 60))
        yield 1
        if S(h, 0x3C) >= 1:
            break
    h.release()
    res.check("the idol awakens (the intro)", S(h, 0x3C) == 1, "phase %d at %.0f %.0f %.0f" % ((S(h, 0x3C),) + E.pos(h)))
    for f in range(800):
        heal(h)
        yield 1
        if f in (40, 110, 160, 210, 290):
            shot(h, "6_pit_intro_%d" % f)
        if S(h, 0x3C) >= 2:
            break
    res.check("the fight begins (phase I, full health)", S(h, 0x3C) == 2 and S(h, 0x40) == 15, "phase %d hp %d" % (S(h, 0x3C), S(h, 0x40)))
    yield from measure(h, "pit_fight", 60)
    phases, shots, windows, weapon_hits = set(), 0, 0, []
    molten = [0]
    for f in range(12000):
        heal(h)
        ph = S(h, 0x3C)
        phases.add(ph)
        if ph >= 5:
            break
        bx, bz = S(h, 0x4C, "f32"), S(h, 0x54, "f32")
        if S(h, 0x74):
            # the window: the furnace door -- the first with the katana up close, the second with the shotgun from
            # 4 m, the rest punched
            wx, wy, wz = S(h, 0x68, "f32"), S(h, 0x6C, "f32"), S(h, 0x70, "f32")
            ddx, ddz = wx - bx, wz - bz
            dl = math.hypot(ddx, ddz) or 1
            wh = S(h, 0xA4)
            use = 1 if windows == 0 else 2 if windows == 1 else 0
            if weapon(h) != use:
                yield from select_weapon(h, use)
                if not S(h, 0x74):
                    continue
            back = 400 if use == 2 else 90
            for _ in range(90):
                # (still knocked back from the last blow: the B press would be lost)
                E.set_pos(h, wx + ddx / dl * back, 0, wz + ddz / dl * back)
                yaw_to(h, int(math.atan2(-ddx, -ddz) / math.pi * 32768))
                yield 2
                if not (h.u32(h.syms["gMarioStates"] + 0xC) & 0x20000):
                    break
            check_frame(h, "pit")
            check_hud(h, "pit")
            if use:
                shot(h, "6_pit_%s" % ("katana" if use == 1 else "shotgun"))
            elif shots < 3:
                shot(h, "6_pit_hit_%d" % shots)
                shots += 1
            hp0 = S(h, 0x40)
            if SHEET and molten[0] < 3:
                # (the sheet: the furnace up close through the blow -- the molten spray, the chunks, the splats)
                fx, fy, fz = S(h, 0x68, "f32"), S(h, 0x6C, "f32"), S(h, 0x70, "f32")
                dl2 = math.hypot(fx - bx, fz - bz) or 1
                ux, uz = (fx - bx) / dl2, (fz - bz) / dl2
                eye = (fx + ux * 800 - uz * 450, fy + 80, fz + uz * 800 + ux * 450)
                foc = (fx + ux * 250, fy - 180, fz + uz * 250)
                yield from tap_watch(h, 2, 16, "s_pit_molten_%d" % molten[0], (eye, foc), extra=24)
                cam_free(h)
                yield 20
                molten[0] += 1
            else:
                yield from T.tap(h, H.B, 2, 16)
            if use:
                yield 6
                shot(h, "6_pit_%s_hit" % ("katana" if use == 1 else "shotgun"))
                check_frame(h, "pit")
                check_hud(h, "pit")
                weapon_hits.append((use, hp0, S(h, 0x40), S(h, 0xA4), S(h, 0xAC)))
            windows += 1
        else:
            # keep close to him (he slams near, breathes fire far), jump the rings
            x, y, z = E.pos(h)
            d = math.hypot(bx - x, bz - z)
            tgt = (bx + (x - bx) / max(d, 1) * 700, bz + (z - bz) / max(d, 1) * 700)
            h.press(H.A if (f % 45) < 8 else 0, E.stick_to(h, tgt[0], tgt[1], 60 if abs(d - 700) > 80 else 0))
            yield 1
            if f % 3 == 0:
                check_frame(h, "pit")
                check_hud(h, "pit")
        if f % 150 == 75 and f < 3000:
            shot(h, "6_pit_fight_%02d" % (f // 150))
    h.release()
    res.check("Moloch takes the katana (2) on the furnace", any(u == 1 and a - b == 2 and k == 1 for u, a, b, n, k in weapon_hits),
              str(weapon_hits))
    res.check("Moloch takes the shotgun (1) on the furnace, from 4 m", any(u == 2 and a - b == 1 and k == 2 for u, a, b, n, k in weapon_hits),
              str(weapon_hits))
    res.check("all three phases fought", {2, 3, 4} <= phases, str(sorted(phases)))
    fl, hl = frame_log.get("pit", [0, 0, ""]), hud_log.get("pit", [0, []])
    res.check("the fight camera keeps Mario in the picture, his feet above the boss plate", fl[0] > 100 and fl[1] == 0,
              "%d samples, %d bad %s" % tuple(fl))
    res.check("no HUD box over another in the fight, 2 px of air (the power meter, the boss plate, the text box, the counters)",
              hl[0] > 50 and not hl[1], "%d samples with the plate; %s" % (hl[0], hl[1]))
    res.check("Moloch is beaten", S(h, 0x3C) >= 5 and S(h, 0x40) == 0, "phase %d hp %d hits %d" % (S(h, 0x3C), S(h, 0x40), S(h, 0x78)))
    for f in range(300):
        heal(h)
        yield 1
        if f in (40, 100, 190, 230, 270):
            shot(h, "6_pit_collapse_%d" % f)


def st_tapes(h):
    res.check("THE SECRET VIDEO TAPES appear", S(h, 0x58) >= 1, "tapes %d" % S(h, 0x58))
    tx, tz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for f in range(600):
        if S(h, 0x58) == 2 or E.level(h) != LEVEL_TEMPLE:
            break
        h.press(H.A if f % 40 == 30 else 0, E.stick_to(h, tx, tz, 40))
        yield 1
    h.release()
    res.check("the tapes are collected", S(h, 0x58) == 2, "tapes %d" % S(h, 0x58))
    # (the star dance, then out at the island's door: caught on its first frame there, for back_outside's walk out;
    #  A for any text box after a while)
    for f in range(1900):
        if E.level(h) == E.LEVEL_BOB and E.play_mode(h) == 0 and E.action(h) != 0:
            break
        if f == 90 and E.level(h) == LEVEL_TEMPLE:
            shot(h, "7_tapes")
        if f >= 400 and f % 20 == 0:
            h.press(H.A)
        elif f % 20 == 5:
            h.release()
        yield 1
    h.release()
    yield from back_outside(h, "8_back_outside")
    flags = h.u8(h.syms["gSaveBuffer"] + 0x0C + 1)  # (file A, courseStars[COURSE_WF - 1]: the star bits)
    res.check("the tapes are saved (course 2, star 1)", flags & 1, "flags %x" % flags)


def back_outside(h, name):
    """out of the temple: Mario in the dark behind the open door; he walks out, it slides shut behind him"""
    x, y, z = E.pos(h)
    fx, fz = door_at(h)
    res.check("back on the island at the door", E.level(h) == E.LEVEL_BOB and math.hypot(x - fx, z - fz) < 6 * k,
              "level %d at %.0f %.0f (door %.0f %.0f in the frame)" % (E.level(h), x, z, fx, fz))
    res.check("the temple let go", S(h, 0) == 0, "on %d" % S(h, 0))
    lx, lz = door_local(h)
    res.check("he comes out of the dark behind the open door", S(h, 0x10) in (9, 10) and S(h, 0x14, "f32") > 0.99 and lz < LEAF_BACK,
              "doorState %d open %.2f lz %.2f" % (S(h, 0x10), S(h, 0x14, "f32"), lz))
    log, clips, unseen, n, paint = [], [], 0, 0, {}
    shots = {name + "_a": lambda e, st, lz: lz > -0.2, name + "_b": lambda e, st, lz: st == 10 and e <= 0.5,
             name + "_c": lambda e, st, lz: st == 1}
    for f in range(400):
        yield 1
        e, st, (lx, lz) = S(h, 0x14, "f32"), S(h, 0x10), door_local(h)
        log.append((f, round(lz, 2), round(e, 3), st))
        door_seq(h, "out", n)
        n += 1
        cl = leaf_clip(h)
        if cl:
            clips.append("f%d %s" % (f, cl))
        v = mario_view(h)
        if S(h, 0xB0) > 0 and (v is None or not (0.04 < v[0] < 0.96 and 0.04 < v[2] and v[1] < 0.98)):
            unseen += 1
        for nm, cond in list(shots.items()):
            if cond(e, st, lz):
                shot(h, nm)
                paint[nm[-1]] = [q for q in (door_paint(h, os.path.join(out, nm + ".png"), lx, 5.6) for lx in (-1.4, 1.4)) if q]
                del shots[nm]
        if st == 1 and S(h, 0xB0) == 0:
            break
    print("door out: lz/open/state per frame", log[::3], flush=True)
    shut = next((r for r in log if r[3] == 10), None)
    closing = [r for r in log if r[3] == 10 and 0 < r[2] < 1]
    res.check("it starts to shut only once he is out of the leaves' way", shut is not None and shut[1] > LEAF_FACE,
              "first closing frame %s" % (shut,))
    res.check("it slides shut behind him over time (15+ frames)", len(closing) >= 15, "%d frames" % len(closing))
    res.check("he is never inside a leaf on the way out", not clips, "; ".join(clips[:4]))
    res.check("the door's camera keeps him in the picture", unseen == 0, "%d frames out of the picture" % unseen)
    # (the leaves' top panels, over his head: the dark way in while it is open, the lapis leaves once it is shut;
    #  either side will do -- the power meter may cover the other)
    rgb = lambda qs: ", ".join("rgb %s at %.2f %.2f" % (tuple(int(v) for v in q[0]), q[1][0], q[1][1]) for q in qs or [])
    po, ps = paint.get("a"), paint.get("c")
    res.check("open, the doorway is dark; shut, the leaves' lapis panels stand in it",
              po and ps and any(max(q[0]) < 50 for q in po) and any(q[0][2] > 40 and q[0][2] > q[0][0] * 1.3 for q in ps),
              "open %s; shut %s" % (rgb(po), rgb(ps)))
    lx, lz = door_local(h)
    res.check("the door is there again, shut, Mario in front of it, the player's camera back",
              S(h, 0x10) == 1 and S(h, 0x14, "f32") == 0.0 and lz > 0.3 and S(h, 0xB0) == 0,
              "doorState %d open %.2f lz %.2f cam %d" % (S(h, 0x10), S(h, 0x14, "f32"), lz, S(h, 0xB0)))
    if WORLD:
        res.check("the world streams on (nothing dropped)", h.s32(h.syms["gE64World"] + 0x4C) == 0,
                  "dropped %d" % h.s32(h.syms["gE64World"] + 0x4C))
    yield 10
    shot(h, name)


def st_exit(h):
    """(TEMPLE_QUICK) the pause menu's EXIT COURSE in the temple: out at the door"""
    yield 30
    yield from T.tap(h, H.START, 2, 16)
    yield from T.tap(h, H.Z, 2, 16)
    for _ in range(20):
        cur = h.u8(h.syms["gMenuLineNum"])
        if cur == 2:
            break
        h.press(0, (0, -80 if cur < 2 else 80))
        yield 5
        h.release()
        yield 8
    yield from T.tap(h, H.A, 2, 10)
    for f in range(900):
        yield 1
        if E.level(h) == E.LEVEL_BOB and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    yield from back_outside(h, "8_exit_outside")


def st_stream(h):
    """(a world, TEMPLE_QUICK) the door's region leaves the collision window and comes back: the door's watcher goes,
    then comes back once (never twice)"""
    doors = lambda: door_watchers(h)
    res.check("the door's watcher", doors() == 1, "%d" % doors())
    W = B + WORLD
    sx, sz = struct.unpack(">ii", data[W + 0x10:W + 0x18])     # (the world's spawn: regions away from the door)
    put_mario(h, sx, 6000, sz)
    for _ in range(200):
        heal(h)
        yield 1
    res.check("away from it, the door's watcher is gone", doors() == 0,
              "%d, frame %d %d" % (doors(), h.s32(h.syms["gE64World"] + 4), h.s32(h.syms["gE64World"] + 8)))
    put_mario(h, dx + s * 7 * k, dy + 200, dz + c * 7 * k)
    for _ in range(150):
        heal(h)
        yield 1
    fx, fz = door_at(h)
    res.check("back at it, the door is there again, shut, once",
              S(h, 0x10) == 1 and doors() == 1 and math.hypot(S(h, 0x18, "f32") - fx, S(h, 0x20, "f32") - fz) < 2,
              "doorState %d, %d watchers, door %.0f %.0f (expected %.0f %.0f)" % (S(h, 0x10), doors(), S(h, 0x18, "f32"),
                                                                              S(h, 0x20, "f32"), fx, fz))
    shot(h, "9_door_again")


STAGES = [("door", st_door), ("lodge", st_lodge), ("party", st_party), ("wing", st_wing), ("stair", st_stair), ("pit", st_pit), ("tapes", st_tapes)]
if os.environ.get("TEMPLE_QUICK"):
    STAGES = [("door", st_door), ("lodge", st_lodge), ("exit", st_exit)] + ([("stream", st_stream)] if WORLD else [])
FROM = os.environ.get("TEMPLE_FROM", "")      # (debugging: start at a stage from its savestate, out/temple/states)
STATES = os.path.join(E.OUT, "temple", "states")


def script(h):
    yield from E.boot_to_map(h, out, res)
    yield 30
    started = not FROM
    for name, fn in STAGES:
        if not started:
            if name != FROM:
                continue
            h.loadstate(os.path.join(STATES, name + ".st"))
            yield 30
            started = True
        elif name not in ("door", "tapes", "exit", "stream"):
            os.makedirs(STATES, exist_ok=True)
            h.savestate(os.path.join(STATES, name + ".st"))
        yield from sub_watch(h, fn(h))
        if name == STOP:
            break
    if not os.environ.get("TEMPLE_QUICK") and not FROM and not STOP:
        res.check("subtitles: %d frames shown (%d shots), inside the safe area, over no HUD box" % (
            sub_log["frames"], len(sub_log["shots"])), sub_log["frames"] > 200 and not sub_log["bad"], "; ".join(sub_log["bad"]))
    json.dump(fps, open(os.path.join(out, "fps.json"), "w"), indent=1)
    json.dump(sub_log["texts"], open(os.path.join(out, "subtitles.json"), "w"), indent=1)
    print("fps", fps, flush=True)
    print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)


E.run(rom, script, save_dir=os.path.join(out, "save"), watchdog=60)
