#!/usr/bin/env python3
"""The townsfolk must move smoothly (e64_life.c): every person, every frame, while the camera sways like Lakitu's.

   python3 tests/n64/emu/life_jitter.py ROM OUT [x,z ...] [--frames N] [--shots]

For the spawn and each place (level units; world units in a seamless world) Mario is put there, the life fills in,
then for N frames (default 300) the camera sways behind Mario (+-70 units, the bob of a running camera) and every
person's position and drawn model (near / far) is read from RAM (gE64Life.peopleAt; an older base without it: the
`sPeople` symbol, the near/far model estimated from the camera distance and its fixed 1500-unit switch). It fails on
  - y jumps: a frame's |dy| over 14 units (a kerb is eased in) or a saw: 6+ up/down reversals of 2+ units in 60 frames
  - xz jumps: more than 40 units in a frame for the same person (not a respawn: those move 300+)
  - flicker: a person whose drawn model swaps near <-> far twice within 30 frames (watched in the crowd, and probed:
    the camera on the nearest person, its distance swaying +-90 units round the switch for 120 frames)
  - overlap: two people closer than 25 units for 10 frames running
Prints per place: people, the worst numbers, and RESULT PASS / FAIL. Writes OUT/jitter.json (+ shots with --shots)."""
import os
import sys
import json
import math
import struct
from e64lib import *

args = [a for a in sys.argv[1:]]
ROM, OUT = args[0], args[1]
FRAMES = int(args[args.index("--frames") + 1]) if "--frames" in args else 300
SHOTS = "--shots" in args
PLACES = []
skip = False
for a in args[2:]:
    if skip:
        skip = False
        continue
    if a == "--frames":
        skip = True
        continue
    if a.startswith("--"):
        continue
    PLACES.append(tuple(float(v) for v in a.split(",")))
os.makedirs(OUT, exist_ok=True)
with open(ROM, "rb") as f:
    f.seek(blob_rom_of(ROM))
    head = f.read(0x100)
WORLD = struct.unpack(">I", head[0x90:0x94])[0] != 0 and struct.unpack(">I", head[4:8])[0] >= 4
OLD_NEAR = 1500.0  # (the switch of bases before the people round: no hysteresis)


def put(h, x, z):
    """Mario to (x, z) (level or world units), standing; yields"""
    if WORLD:
        b = h.syms["gE64World"]
        h.wf32(b + 0x40, x); h.wf32(b + 0x44, 30000.0); h.wf32(b + 0x48, z); h.w32(b + 0x3C, 1)
        yield 3
        cx, cz = h.f32(b + 0xC), h.f32(b + 0x10)
        set_mario_pos(h, x - cx, 30000, z - cz)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x - cx, fl + 50, z - cz, settle=20)
    else:
        set_mario_pos(h, x, 30000, z)
        yield 2
        fl = floor_height(h)
        yield from teleport(h, x, fl + 50, z, settle=20)


def people_layout(h):
    b = h.syms["gE64Life"]
    at = h.u32(b + 0x78)
    if at == h.syms["sPeople"]:   # (bases since the people round export it; before, whatever followed the struct)
        return dict(at=at, size=h.u16(b + 0x7C), n=h.u16(b + 0x7E), lod=True)
    return dict(at=h.syms["sPeople"], size=104, n=18, lod=False)


def read_people(h, L):
    out = []
    for k in range(L["n"]):
        a = L["at"] + k * L["size"]
        mode = h.u8(a)
        out.append(dict(mode=mode, lod=h.u8(a + 10) if L["lod"] else None, x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32)))
    return out


def set_cam(h, cam, foc, fov=55.0):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 8)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, cam[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, fov)


res = dict(rom=os.path.basename(ROM), places=[])
fails = []


def script(h):
    yield from boot(h)
    ms = h.syms["gMarioStates"]
    LAY = None
    for n, pl in enumerate([None] + PLACES):
        if pl is not None:
            yield from put(h, pl[0], pl[1])
        yield 180
        if LAY is None:
            LAY = people_layout(h)
            print("layout", LAY, flush=True)
        mp = [h.f32(ms + 0x3C + 4 * k) for k in range(3)]
        yaw = h.s16(ms + 0x2E) / 32768.0 * math.pi
        fx, fz = math.sin(yaw), math.cos(yaw)
        # (look towards the crowd: the middle of the nearest few people, if any)
        P0 = sorted([p for p in read_people(h, LAY) if p["mode"] != 0], key=lambda p: math.hypot(p["x"] - mp[0], p["z"] - mp[2]))[:6]
        if P0:
            gx, gz = sum(p["x"] for p in P0) / len(P0) - mp[0], sum(p["z"] for p in P0) / len(P0) - mp[2]
            gl = math.hypot(gx, gz)
            if gl > 50:
                fx, fz = gx / gl, gz / gl
        drawn = []
        prev = None
        hist = [dict(dy=[], lods=[], near=0) for _ in range(LAY["n"])]
        worst = dict(dy=0.0, dxz=0.0, saw=0, flicker=0, overlap=0, lodSwaps=0, people=0, drawnNear=0)
        close = {}
        pc = []
        for t in range(FRAMES):
            # the camera behind Mario, swaying like a running camera's bob (back and forth, up and down)
            sway = 70.0 * math.sin(t * 2 * math.pi / 37.0)
            back = 700.0 + sway
            cam = (mp[0] - fx * back, mp[1] + 260 + 0.4 * sway, mp[2] - fz * back)
            set_cam(h, cam, (mp[0] + fx * 600, mp[1] + 90, mp[2] + fz * 600))
            yield 1
            drawn.append(h.s32(h.syms["gE64Life"] + 16))
            P = read_people(h, LAY)
            on = [k for k, p in enumerate(P) if p["mode"] not in (0, 8)]   # (8: a body, e64_life_hit_*: life_hits.py)
            pc.append(len(on))
            for k in on:
                p = P[k]
                if not LAY["lod"]:
                    # (the old base: near within 1500 of the camera, if it is drawn at all: roughly in view)
                    d = math.dist(cam, (p["x"], p["y"] + 90, p["z"]))
                    p["lod"] = 0 if d < OLD_NEAR else 1
                if p["lod"] in (0, 1):
                    hist[k]["lods"].append((t, p["lod"]))
                    if p["lod"] == 0:
                        hist[k]["near"] += 1
                if prev is not None and prev[k]["mode"] != 0:
                    q = prev[k]
                    dxz = math.hypot(p["x"] - q["x"], p["z"] - q["z"])
                    if dxz > 300:   # (a respawn: a new person in the slot)
                        hist[k] = dict(dy=[], lods=[], near=0)
                        continue
                    dy = p["y"] - q["y"]
                    hist[k]["dy"].append((t, dy))
                    worst["dy"] = max(worst["dy"], abs(dy))
                    worst["dxz"] = max(worst["dxz"], dxz)
                    if abs(dy) > 14:
                        fails.append("place %d frame %d person %d: y jumped %.1f" % (n, t, k, dy))
                    if dxz > 40:
                        fails.append("place %d frame %d person %d: moved %.1f in a frame" % (n, t, k, dxz))
            # overlaps
            for i in range(len(on)):
                for j in range(i + 1, len(on)):
                    a, b = P[on[i]], P[on[j]]
                    key = (on[i], on[j])
                    if math.hypot(a["x"] - b["x"], a["z"] - b["z"]) < 25 and abs(a["y"] - b["y"]) < 100:
                        close[key] = close.get(key, 0) + 1
                        if close[key] == 10:
                            worst["overlap"] += 1
                            fails.append("place %d frame %d: people %d and %d stand in each other" % (n, t, on[i], on[j]))
                    else:
                        close[key] = 0
            prev = P
        # saws and flicker per person
        for k, H in enumerate(hist):
            rev = []
            for (t0, a), (t1, b) in zip(H["dy"], H["dy"][1:]):
                if abs(a) >= 2 and abs(b) >= 2 and (a > 0) != (b > 0):
                    rev.append(t1)
            for i in range(len(rev)):
                c = sum(1 for r in rev[i:] if r - rev[i] < 60)
                worst["saw"] = max(worst["saw"], c)
                if c >= 6:
                    fails.append("place %d person %d: y saws up and down (%d reversals in 60 frames)" % (n, k, c))
                    break
            sw = [t for (t, l), (t2, l2) in zip(H["lods"], H["lods"][1:]) if l != l2]
            worst["lodSwaps"] += len(sw)
            for i in range(len(sw) - 1):
                if sw[i + 1] - sw[i] < 30:
                    worst["flicker"] += 1
                    fails.append("place %d person %d: the model flickers near/far (frames %d, %d)" % (n, k, sw[i], sw[i + 1]))
                    break
            worst["drawnNear"] += 1 if H["near"] > 0 else 0
        worst["people"] = round(sum(pc) / max(1, len(pc)), 1)
        worst["drawn"] = round(sum(drawn) / max(1, len(drawn)), 1)
        # the near/far switch probe: the camera on the nearest person, its distance swaying +-90 round the switch
        near = sorted([(math.hypot(p["x"] - mp[0], p["z"] - mp[2]), k) for k, p in enumerate(read_people(h, LAY)) if p["mode"] != 0])
        worst["probe"] = None
        if near:
            k = near[0][1]
            thresh = 1300.0 if LAY["lod"] else OLD_NEAR   # (e64_life.c PEOPLE_NEAR)
            lods = []
            for t in range(120):
                q = read_people(h, LAY)[k]
                if q["mode"] == 0:
                    break
                dist = thresh + 90.0 * math.sin(t * 2 * math.pi / 24.0)
                a = t * 0.004
                cam = (q["x"] + math.sin(a) * dist * 0.97, q["y"] + 90 + dist * 0.24, q["z"] + math.cos(a) * dist * 0.97)
                set_cam(h, cam, (q["x"], q["y"] + 90, q["z"]))
                yield 1
                q = read_people(h, LAY)[k]
                if LAY["lod"]:
                    l = q["lod"]
                else:
                    l = 0 if math.dist(cam, (q["x"], q["y"] + 90, q["z"])) < OLD_NEAR else 1
                if l in (0, 1):
                    lods.append((t, l))
            sw = [t for (t, l), (t2, l2) in zip(lods, lods[1:]) if l != l2]
            worst["probe"] = len(sw)
            if any(b_ - a_ < 30 for a_, b_ in zip(sw, sw[1:])):
                worst["flicker"] += 1
                fails.append("place %d: the probed person flickers near/far as the camera bobs (%d swaps in 120 frames)" % (n, len(sw)))
        print("place", n, pl, "mario", [round(v) for v in mp], {k: (round(v, 1) if isinstance(v, float) else v) for k, v in worst.items()}, flush=True)
        res["places"].append(dict(place=pl, mario=mp, **worst))
        if SHOTS:
            yield 2
            h.screenshot(os.path.join(OUT, "p%d_street.png" % n))
        h.w32(h.syms["gE64DebugCam"], 0)
    res["fails"] = fails[:60]
    with open(os.path.join(OUT, "jitter.json"), "w") as f:
        json.dump(res, f, indent=1)
    for x in fails[:30]:
        print("FAIL", x, flush=True)
    print("RESULT", "PASS" if not fails else "FAIL", len(fails), flush=True)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
