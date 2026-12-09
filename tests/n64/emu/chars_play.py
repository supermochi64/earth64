#!/usr/bin/env python3
"""Plays a generated ROM as one character (docs/CHARACTERS.md; the ROM's starting character: chars_rom.py) and checks
SM64's moves with the character's model in Mario's graph: idle, walk, run, jump, triple jump, long jump, punch, ledge
grab (at a kick wall's top), swim (a probe's water, when the map has one), getting into the car; shots of each, the
face close-up from the select screen (gE64Char.camHold), front / side / back views; the frame rate at the spawn.
   python3 tests/n64/emu/chars_play.py out/roms/<name>_<char>.z64 OUTDIR     (probes: <rom>.probes.json)
Prints one JSON line at the end; OUTDIR/result.json the same. A fresh save each run (M64 save dir in OUTDIR)."""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e64lib import *  # noqa: E402,F401,F403
import e64lib as E  # noqa: E402

rom, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
probes = json.load(open(rom[:-4] + ".probes.json"))
CHARS = ["mario", "dario", "trump", "elon"]
SPOTS = [-330, -110, 110, 330]
ACT = dict(IDLE=0x0C400201, WALKING=0x04000440, JUMP=0x03000880, DOUBLE_JUMP=0x03000881, TRIPLE_JUMP=0x01000882,
           LONG_JUMP=0x03000888, PUNCHING=0x00800380, MOVE_PUNCHING=0x00800457, LEDGE_GRAB=0x0800034B, FREEFALL=0x0100088C)
LANDS = {0x04000470, 0x04000472, 0x0C000232, 0x0C000231, 0x04000471}
res = dict(rom=os.path.basename(rom), checks={}, shots=[])


def check(name, ok, detail=""):
    res["checks"][name] = dict(ok=bool(ok), detail=str(detail))
    print("%s %s %s" % ("PASS" if ok else "FAIL", name, detail), flush=True)


def cs(h, off):
    return h.s32(h.syms["gE64Char"] + off)


def act(h):
    return h.u32(h.syms["gMarioStates"] + Mario.ACTION)


def mpos(h):
    b = h.syms["gMarioStates"] + Mario.POS
    return [h.f32(b + 4 * i) for i in range(3)]


def fwd(h):
    return h.f32(h.syms["gMarioStates"] + Mario.FORWARD_VEL)


def shot(h, name):
    p = os.path.join(out, name + ".png")
    h.screenshot(p)
    res["shots"].append(name)


def set_yaw(h, yaw):
    h.w16(h.syms["gMarioStates"] + 0x2E, yaw & 0xFFFF)   # faceAngle[1]


def cam_yaw(h):
    """the yaw from Mario to the camera (gLakituState.curPos)"""
    b = h.syms["gLakituState"]
    cx, cz = h.f32(b + 0x0C), h.f32(b + 0x14)
    x, _, z = mpos(h)
    return int(math.atan2(cx - x, cz - z) / (2 * math.pi) * 65536) & 0xFFFF


def wf3(h, sym, v):
    for i in range(3):
        h.wf32(h.syms[sym] + 4 * i, v[i])


def select_face(h):
    """on the select screen: the camera close on the chosen one's face (camHold), a shot, then A"""
    for _ in range(900):
        yield 1
        if cs(h, 0x10) and cs(h, 0x20) > 40:
            break
    c = cs(h, 0x14)
    res["char"] = CHARS[c]
    shot(h, "select")
    h.w32(h.syms["gE64Char"] + 0x30, 1)
    obj = h.syms["sE64SelObj"] + c * 0x60      # (sizeof(struct GraphNodeObject))
    ox, oy, oz = (h.f32(obj + 0x20 + 4 * i) for i in range(3))
    for k in range(4):                          # all of them look at the camera
        h.w16(h.syms["sE64SelObj"] + k * 0x60 + 0x1C, 0)     # angle[1]
    for _ in range(30):
        wf3(h, "sE64SelCamFocus", (ox, oy + 132, oz))
        wf3(h, "sE64SelCamPos", (ox, oy + 140, oz + 175))
        yield 1
    shot(h, "face")
    for _ in range(4):
        wf3(h, "sE64SelCamFocus", (ox, oy + 80, oz))
        wf3(h, "sE64SelCamPos", (ox + 120, oy + 120, oz + 330))
        yield 6
    shot(h, "select_close")
    h.w32(h.syms["gE64Char"] + 0x30, 0)
    yield 4
    h.keys = 0x80
    yield 3
    h.keys = 0
    for _ in range(600):
        yield 1
        if h.s16("gCurrLevelNum") == LEVEL_E64 and h.s16("sCurrPlayMode") == 0 and act(h) != 0 and mario_ready(h):
            break
    yield 40


def at_spawn(h):
    sx, sy, sz = probes["spawn"]
    yield from E.teleport(h, sx, sy + 2, sz, None, settle=40)


def views(h):
    yield from at_spawn(h)
    yaw = cam_yaw(h)
    for name, d in (("front", 0), ("side", 0x4000), ("back", 0x8000)):
        set_yaw(h, yaw + d)
        yield 20
        shot(h, name)
    check("idle", act(h) == ACT["IDLE"], hex(act(h)))
    shot(h, "hud")


def walk_run_jump_punch(h):
    yield from at_spawn(h)
    p0 = mpos(h)
    h.press(0, (0, 32))
    seen = set()
    for i in range(30):
        yield 1
        seen.add(act(h))
        if i == 20:
            shot(h, "walk")
    p1 = mpos(h)
    check("walk", ACT["WALKING"] in seen and math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 60,
          "%.0f units" % math.hypot(p1[0] - p0[0], p1[2] - p0[2]))
    # (a run-up of 30 frames; a wall or a steep slope ahead (Hallstatt's spawn): the next of four directions)
    for k, stick in enumerate(((0, 80), (80, 0), (-80, 0), (0, -80))):
        if k > 0:
            h.release()
            yield from at_spawn(h)
        h.press(0, stick)
        top = 0
        for i in range(30):
            yield 1
            top = max(top, fwd(h))
            if i == 24:
                shot(h, "run")
        if top > 25:
            break
    check("run", top > 25, "forward speed %.1f" % top)
    y0 = mpos(h)[1]
    h.press(0x80, stick)
    yield 3
    h.press(0, stick)
    hi = 0
    for i in range(14):
        yield 1
        hi = max(hi, mpos(h)[1] - y0)
        if i == 7:
            shot(h, "jump")
    check("jump", hi > 80, "%.0f up" % hi)
    h.release()
    yield from at_spawn(h)          # (B by a car gets in: the punch where he stands at the spawn)
    for _ in range(60):
        yield 1
        if act(h) == ACT["IDLE"]:
            break
    h.press(0x40)
    yield 3
    h.release()
    a = act(h)
    yield 2
    shot(h, "punch")
    check("punch", a in (ACT["PUNCHING"], ACT["MOVE_PUNCHING"]), hex(a))
    yield 30


def triple_long(h):
    """runs from the spawn (and the ground probes, if a wall is in the way) in four directions"""
    spots = [tuple(probes["spawn"])] + [(g["x"], g["y"], g["z"]) for g in probes.get("ground", [])[:5]]
    got_triple = got_long = False
    for (x, y, z) in spots:
        for yaw in (0, 0x4000, 0x8000, 0xC000):
            if got_triple and got_long:
                break
            yield from E.teleport(h, x, y + 2, z, yaw, settle=30)
            if not got_triple:
                h.press(0, (0, 80))
                yield 20
                seen, presses = set(), 0
                for i in range(110):
                    a = act(h)
                    seen.add(a)
                    if presses == 0 or (a in LANDS and presses < 3):
                        h.press(0x80, (0, 80))
                        presses += 1
                        yield 2
                        h.press(0, (0, 80))
                        continue
                    if a == ACT["TRIPLE_JUMP"] and "triple" not in res["shots"]:
                        yield 6
                        shot(h, "triple")
                    yield 1
                h.release()
                got_triple = ACT["TRIPLE_JUMP"] in seen
                yield 40
                yield from E.teleport(h, x, y + 2, z, yaw, settle=30)
            if not got_long:
                h.press(0, (0, 80))
                yield 40                            # (VIs: up to speed, > 10 for the long jump)
                h.press(0x20, (0, 80))              # Z: the crouch slide
                yield 2
                h.press(0x20 | 0x80, (0, 80))       # Z + A
                yield 4
                h.press(0, (0, 80))
                seen = set()
                for i in range(30):
                    seen.add(act(h))
                    if i == 8 and act(h) == ACT["LONG_JUMP"]:
                        shot(h, "long_jump")
                    yield 1
                h.release()
                got_long = ACT["LONG_JUMP"] in seen
                yield 40
    check("triple jump", got_triple)
    check("long jump", got_long)


def ledge(h):
    for k in probes.get("kick", [])[:8]:
        nx, nz = k["nx"], k["nz"]
        yield from E.teleport(h, k["wallX"] + nx * 45, k["yTop"] - 130, k["wallZ"] + nz * 45, k["yaw"], settle=1)
        h.w32(h.syms["gMarioStates"] + Mario.ACTION, ACT["FREEFALL"])
        h.wf32(h.syms["gMarioStates"] + Mario.FORWARD_VEL, 12.0)
        seen = set()
        for i in range(40):
            yield 1
            seen.add(act(h))
            if act(h) == ACT["LEDGE_GRAB"]:
                yield 10
                shot(h, "ledge")
                check("ledge grab", True, "at %s" % ((k["wallX"], k["wallZ"]),))
                yield from E.teleport(h, *probes["spawn"], None, settle=20)
                return
    check("ledge grab", False, "no grab at %d kick walls" % len(probes.get("kick", [])))


def swim(h):
    sw = probes.get("swim", [])
    if not sw:
        res["checks"]["swim"] = dict(ok=None, detail="no water in this map")
        print("SKIP swim (no water)", flush=True)
        return
    s = sw[0]
    yield from E.teleport(h, s["x"], s["water"] + 150, s["z"], None, settle=1)
    groups = set()
    for i in range(90):
        yield 1
        groups.add(act(h) & 0x1C0)
        if i == 70:
            h.press(0x80)
        if i == 74:
            h.release()
    shot(h, "swim")
    check("swim", 0x0C0 in groups, "action groups %s" % sorted(groups))


def car(h):
    c = probes.get("car")
    if not c:
        res["checks"]["car"] = dict(ok=None, detail="no car")
        return
    ok = False
    for d in (150, 220, 300):
        for ang in (0, 0x4000, 0x8000, 0xC000):
            a = (c["yaw"] + ang) / 65536 * 2 * math.pi
            x, z = c["x"] + math.sin(a) * d, c["z"] + math.cos(a) * d
            yield from E.teleport(h, x, c["y"] + 50, z, None, settle=30)
            h.press(0x40)
            yield 3
            h.release()
            for _ in range(40):
                yield 1
                if act(h) & 0x1FF == 0x178:
                    ok = True
                    break
            if ok:
                break
        if ok:
            break
    yield 30
    shot(h, "car")
    check("enter the car", ok, hex(act(h)))


def frame_rate(h):
    yield from at_spawn(h)
    sx, sy, sz = probes["spawn"]
    rates = []
    for yaw in (0, 0x4000, 0x8000, 0xC000):
        yield from E.teleport(h, sx, sy + 2, sz, yaw, settle=60)
        t0, v0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
        yield 180
        t1, v1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
        rates.append(round(60.0 * (t1 - t0) / max(1, v1 - v0), 1))
    res["fps"] = rates
    print("fps", rates, flush=True)


def script(h):
    yield from select_face(h)
    s = [cs(h, 4 * i) for i in range(4)]
    res["state"] = dict(current=s[0], loaded=s[1], patched=s[2], bufBytes=s[3] & 0xFFFFFFFF)
    check("the character plays", CHARS[s[0]] == res.get("char") and (s[0] == 0 or s[1] == s[0]), str(res["state"]))
    res["ram"] = E.e64_state(h)
    yield from views(h)
    yield from walk_run_jump_punch(h)
    yield from triple_long(h)
    yield from ledge(h)
    yield from swim(h)
    yield from car(h)
    yield from frame_rate(h)


import shutil  # noqa: E402
shutil.rmtree(os.path.join(out, "save"), ignore_errors=True)
h = Harness(rom, save_dir=os.path.join(out, "save"))
h.watchdog = 60
h.run(script)
res["ok"] = all(c["ok"] is not False for c in res["checks"].values())
json.dump(res, open(os.path.join(out, "result.json"), "w"), indent=1)
print(json.dumps(dict(rom=res["rom"], char=res.get("char"), ok=res["ok"], fps=res.get("fps"),
                      failed=[k for k, c in res["checks"].items() if c["ok"] is False])))
