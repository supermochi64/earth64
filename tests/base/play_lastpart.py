#!/usr/bin/env python3
"""The temple's last part played like a player, for review: the stair, Moloch's pit, the fight, the collapse, THE SECRET
VIDEO TAPES, and the way back out onto the island -- with screenshots and (--record) the emulated audio.

   M64_RES=1280x960 M64_CPO=1 play_lastpart.py ROM OUT [--record] [--seed N] [--tries N]

A common player setup is mupen64plus with Glide64mk2 (the harness's default video plugin), the HLE RSP, CountPerOp=1 and
1280x960. A plain map ROM (out/roms/lsj.z64) or the 1:1 world ROM (--world, out/roms/play_lsjw.z64) both work.

How it gets there: Mario walks into the island's door and the lodge's entrance plays; then the debug warp to the stair
(gE64Temple.test bits 8-11, a shortcut: test_temple.py plays the lodge, the party and the wing). From the stair's
arrival on it uses the pad only: no health writes, no test bits, no teleports. The stair: the stick towards the arch.
The fight: play_moloch.py's average player (it acts on what it saw ~10 frames ago). The tapes: walked to and taken
(the star dance), then out through the island's door.

Writes OUT/*.png (the stages' shots), OUT/play_lastpart.json (the timeline, subtitles, hits, result) and with --record
OUT/lastpart.wav + OUT/lastpart_<stage>.wav. Exit 0 and "RESULT PASS" when it got all the way out with the tapes.
"""
import argparse
import json
import math
import os
import random
import struct
import sys
import wave
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ap = argparse.ArgumentParser()
ap.add_argument("rom")
ap.add_argument("out")
ap.add_argument("--record", action="store_true")
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--tries", type=int, default=2)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
RAW = os.path.join(a.out, "_lastpart.raw")
if a.record:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402
import play_moloch as P  # noqa: E402

res = E.Result("lastpart")
data = open(a.rom, "rb").read()
B = next((x for x in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[x:x + 4] == b"E64L"), None)
assert B is not None, "no blob in the ROM"
_, _, _, _, _, objs, nobj = struct.unpack(">IIIIIII", data[B + 8:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
WORLD = struct.unpack(">I", data[B + 0x90:B + 0x94])[0] & 0xFFFFFF
if WORLD:   # (the regions' objects in world units: test_temple.py)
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
door = next(o for o in objects if o[0] == 8)
_, dx, dy, dz, dyaw, k = door
ds, dc = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)
LEVEL_TEMPLE = 24
M = "gMarioStates"
log = dict(world=bool(WORLD), stages=[], subtitles=[], hits=[], tries=[], shots=[])
marks = []


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def frame(h):
    if not WORLD:
        return 0.0, 0.0
    w = h.syms["gE64World"]
    return h.f32(w + 0x0C), h.f32(w + 0x10)


def put_mario(h, x, y, z):
    if not WORLD:
        E.set_pos(h, x, y, z)
        return
    w = h.syms["gE64World"]
    h.wf32(w + 0x40, x)
    h.wf32(w + 0x44, y)
    h.wf32(w + 0x48, z)
    h.w32(w + 0x3C, 1)


def subtitle(h):
    p = h.u32(h.syms["sText"])
    if not p or not h.s32(h.syms["sText"] + 4):
        return ""
    txt = ""
    while len(txt) < 120 and h.u8(p + len(txt)):
        txt += chr(h.u8(p + len(txt)))
    return txt


seen = {"sub": ""}


def watch(h, stage):
    t = subtitle(h)
    if t and t != seen["sub"]:
        log["subtitles"].append([stage, h.u32(h.syms["gGlobalTimer"]), t])
        print("subtitle [%s] %s" % (stage, t), flush=True)
    seen["sub"] = t


def shot(h, name):
    h.screenshot(os.path.join(a.out, name + ".png"))
    log["shots"].append(name)


def mark(name):
    marks.append((name, os.path.getsize(RAW) if a.record and os.path.exists(RAW) else 0))


def area(h):
    return S(h, 0x04)


def wait_area(h, ar, frames=900):
    for _ in range(frames):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and area(h) == ar and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def script(h):
    sy = dict(h.syms)
    sy["_picks"] = {}
    seg = h.u32(sy["sSegmentTable"] + 4 * 0x13)
    for name, kind in (("bhvRecoveryHeart", "heart"), ("bhvYellowCoin", "coin"), ("bhvMovingYellowCoin", "coin"),
                       ("bhvSingleCoinGetsSpawned", "coin"), ("bhvMovingBlueCoin", "coin")):
        if name in sy:
            v = sy[name]
            sy["_picks"][(0x80000000 | (seg + (v & 0xFFFFFF))) if v >> 24 == 0x13 else v] = kind
    yield from E.boot_to_map(h)
    yield 30
    # ---- into the temple: in front of the island's door, walked in
    put_mario(h, dx + ds * 7 * k, dy + 200, dz + dc * 7 * k)
    yield 120
    for _ in range(600):
        cx, cz = frame(h)
        h.press(0, E.stick_to(h, dx - cx - ds * 4 * k, dz - cz - dc * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    for _ in range(500):
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break
    yield 40
    res.check("into the temple", E.level(h) == LEVEL_TEMPLE and area(h) == 1, "level %d area %d" % (E.level(h), area(h)))
    # ---- the stair (the debug warp: a shortcut; from its arrival on, the pad only)
    h.w32(sy["gE64Temple"] + 0x60, 4 << 8)
    yield from wait_area(h, 4)
    mark("stair")
    yield 20                    # (the warp's fade-in)
    shot(h, "a_stair_arrive")
    hp0 = h.s16(sy[M] + 0xAE)
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    f = 0
    for f in range(2400):
        watch(h, "stair")
        if area(h) != 4 or E.play_mode(h) != 0:
            break
        h.press(0, E.stick_to(h, gx, gz, 80))
        yield 1
        if f in (8, 90, 240, 420, 600):
            shot(h, "a_stair_%03d" % f)
    h.release()
    log["stages"].append(dict(stage="stair", frames=f, hp=h.s16(sy[M] + 0xAE)))
    res.check("down the stair to the arch by walking (under 80 s)", f < 2400, "%d frames" % f)
    yield from wait_area(h, 5)
    mark("pit")
    for _ in range(20):         # (the warp's fade-in; he walks on)
        h.press(0, E.stick_to(h, 0, -400, 60))
        yield 1
    h.release()
    shot(h, "b_pit_arrive")
    # ---- the pit: walk in, the awakening, the fight (play_moloch.py's average player)
    rng = random.Random(a.seed * 7919)
    won = False
    for tri in range(a.tries):
        player = P.Player("average", rng)
        buf = deque(maxlen=40)
        for _ in range(1800):
            watch(h, "pit")
            s = P.snapshot(h, sy)
            if s["phase"] >= P.B_INTRO:
                break
            keys, stick = player.pad.frame(math.atan2(0 - s["pos"][0], -400 - s["pos"][2]), 1.0, T.camera_yaw(h) or 0)
            h.press(keys, stick)
            yield 1
        h.release()
        f0 = h.u32(sy["gGlobalTimer"])
        for _ in range(2400):
            watch(h, "intro")
            yield 1
            n = h.u32(sy["gGlobalTimer"]) - f0
            if tri == 0 and n in (20, 60, 110, 160, 200, 260, 300):
                shot(h, "c_intro_%03d" % n)
            if S(h, 0x3C) >= P.B_P1:
                break
        if tri == 0:
            mark("fight")
        shot(h, "d_fight_start_%d" % tri)
        hits, last_hp, phase_seen, f = [], h.s16(sy[M] + 0xAE), {2}, 0
        stag_shots, result = 0, None
        for f in range(12000):
            watch(h, "fight")
            s = P.snapshot(h, sy)
            s["camyaw"] = T.camera_yaw(h) or 0
            buf.append(s)
            if s["hp"] < last_hp - 0x30:
                hits.append(dict(f=f, bact=P.ANAME[s["bact"]] if 0 <= s["bact"] < 13 else s["bact"], hp=s["hp"]))
            last_hp = s["hp"]
            if s["phase"] not in phase_seen and s["phase"] <= 4:
                phase_seen.add(s["phase"])
                shot(h, "e_phase%d_%d" % (s["phase"], tri))
            if s["stag"] and stag_shots < 3 and f % 20 == 10:
                shot(h, "e_stagger_%d_%d" % (tri, stag_shots))
                stag_shots += 1
            if f % 300 == 150:
                shot(h, "e_fight_%d_%04d" % (tri, f))
            if s["phase"] >= P.B_DYING:
                result = "win"
                break
            if s["act"] in P.DEATHS or s["hp"] <= 0xFF or s["mode"] != 0 or s["phase"] == P.B_ASLEEP:
                result = "loss"
                break
            keys, stick = player.act(buf, s)
            h.press(keys, stick)
            yield 1
        h.release()
        log["tries"].append(dict(result=result or "timeout", seconds=round(f / 30.0, 1), wedges=max(0, s["hp"]) >> 8,
                                 boss_hp=s["bhp"], hits=hits))
        print("try %d: %s in %.0f s, %d wedges left, %d hits taken" % (tri + 1, result, f / 30.0, max(0, s["hp"]) >> 8, len(hits)),
              flush=True)
        if result == "win":
            won = True
            break
        shot(h, "e_lost_%d" % tri)
        for _ in range(1800):
            yield 1
            if (S(h, 0x3C) == P.B_ASLEEP and h.s16(sy["sCurrPlayMode"]) == 0 and h.u32(sy[M] + 0x0C) not in P.DEATHS
                    and h.s16(sy[M] + 0xAE) > 0x800):
                break
        yield 60
    res.check("Moloch beaten by the average player within %d tries" % a.tries, won, str([t["result"] for t in log["tries"]]))
    if not won:
        return
    mark("collapse")
    f0 = h.u32(sy["gGlobalTimer"])
    for _ in range(420):
        watch(h, "collapse")
        yield 1
        n = h.u32(sy["gGlobalTimer"]) - f0
        if n in (10, 60, 120, 175, 200, 240, 290):
            shot(h, "f_collapse_%03d" % n)
        if S(h, 0x3C) >= 6:
            break
    res.check("the collapse ends: Moloch dead, the tapes out", S(h, 0x3C) == 6 and S(h, 0x58) == 1,
              "phase %d tapes %d" % (S(h, 0x3C), S(h, 0x58)))
    # ---- the tapes: walked to, taken
    mark("tapes")
    tx, tz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for f in range(900):
        watch(h, "tapes")
        if S(h, 0x58) == 2 or E.level(h) != LEVEL_TEMPLE:
            break
        x, y, z = E.pos(h)
        near = math.hypot(tx - x, tz - z) < 140
        h.press(H.A if near and f % 30 < 6 else 0, E.stick_to(h, tx, tz, 60))
        yield 1
    h.release()
    res.check("the tapes taken", S(h, 0x58) == 2, "tapes %d" % S(h, 0x58))
    for f in range(2400):
        watch(h, "dance")
        if E.level(h) == E.LEVEL_BOB and E.play_mode(h) == 0 and E.action(h) != 0:
            break
        if f in (30, 90, 150):
            shot(h, "g_tapes_%03d" % f)
        if f >= 400 and f % 20 == 0:
            h.press(H.A)
        elif f % 20 == 5:
            h.release()
        yield 1
    h.release()
    mark("island")
    res.check("back on the island", E.level(h) == E.LEVEL_BOB, "level %d" % E.level(h))
    for f in range(420):
        watch(h, "island")
        yield 1
        if f in (20, 120, 400):
            shot(h, "h_island_%03d" % f)
    flags = h.u8(sy["gSaveBuffer"] + 0x0C + 1)
    res.check("the tapes are saved (course 2, star 1)", flags & 1, "flags %x" % flags)
    mark("end")


E.run(a.rom, script, save_dir=os.path.join(a.out, "save"), watchdog=60)
log["marks"] = marks
json.dump(log, open(os.path.join(a.out, "play_lastpart.json"), "w"), indent=1)
if a.record and os.path.exists(RAW):
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    raw = open(RAW, "rb").read()

    def wav(path, b):
        b = b[:len(b) - len(b) % 4]
        with wave.open(path, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(b)
    wav(os.path.join(a.out, "lastpart.wav"), raw)
    for (name, x), (_, y) in zip(marks, marks[1:]):
        wav(os.path.join(a.out, "lastpart_%s.wav" % name), raw[x:y])
    os.remove(RAW)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
