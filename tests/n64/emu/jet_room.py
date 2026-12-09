#!/usr/bin/env python3
"""A-006: the called jet only comes where it fits. Mario is put at open and tight spots of a map (the auditor's five:
the spawn, three ground probes, beside the parked car; then alleys, under a roof, by and on the car, steep slopes,
water edges) and calls the jet with L (one spot through the pause panel's CALL A PLANE). Each call must either bring
the jet (Mario in it) with nothing cutting it, or say "No room here" (gE64Plane.room 3) and bring nothing.

The check is the test's own, not the ROM's: the jet's real mesh (plane_model.inc.c, the wheels' lowest 25 units left
out) is cut into 20-unit cubes, placed at the jet's pose, and every collision triangle in RAM near it (the level's,
pending world shifts paid, and the objects' loaded ones: cars, other jets; the jet's own left out) is tested against
every cube (separating axes). Shots: top and side views of each call.
   python3 tests/n64/emu/jet_room.py ROM OUT [--old]      (--old: a ROM from before the fix, for the before shots)
Writes OUT/jet_room.json; exit 0 when every call is clean."""
import json
import math
import os
import re
import struct
import sys

import numpy as np

from e64lib import *  # noqa
import e64lib as E  # noqa

ROM, OUT = sys.argv[1], sys.argv[2]
OLD = "--old" in sys.argv
os.makedirs(OUT, exist_ok=True)
probes = json.load(open(ROM[:-4] + ".probes.json"))
SEAT_Y = 100.0
L_BTN, Z_BTN = 0x2000, 0x20
MS_NONE = 0

# ---------------------------------------------------------------------------------------------- the spots
spots = [("spawn", tuple(probes["spawn"]), None)]
for k, g in enumerate(probes.get("ground", [])[:3]):
    spots.append(("ground%d" % k, (g["x"], g["y"], g["z"]), None))
car = probes.get("car")
if car:
    spots.append(("beside_car", (car["x"] + 250, car["y"], car["z"]), None))
if os.path.basename(ROM).startswith("hallstatt"):
    # tight spots in Hallstatt (from its collision: lanes 240-330 wide between houses, under a roof, slopes of
    # 27 degrees, the lake's edge)
    spots += [
        ("alley_a", (4055, -840, 5231), 0x0000),
        ("alley_b", (7617, -656, -3639), 0x4000),
        ("alley_c", (7657, -698, -2473), 0x4000),
        ("under_roof", (probes["roofs"][0]["x"], probes["roofs"][0]["below"], probes["roofs"][0]["z"]), None),
        ("car_front", (car["x"] + 300 * math.sin(car["yaw"] / 32768 * math.pi), car["y"],
                       car["z"] + 300 * math.cos(car["yaw"] / 32768 * math.pi)), None),
        ("on_car", (car["x"], car["y"] + 250, car["z"]), None),
        ("slope_a", (3897, -103, 4298), 0x0000),
        ("slope_b", (5895, 91, -3813), 0x6000),
        ("water_edge_a", (1672, -788, 7177), 0x0000),
        ("water_edge_b", (6605, -790, 3897), 0x4000),
        ("pause_call", (6991, -627, -4738), None),
    ]

# ---------------------------------------------------------------------------------------------- the jet's mesh as cubes
CUBE = 20.0


def jet_points():
    """points over the jet's drawn surfaces (local: x across, y up from the wheels' ground, z nose), parked: the body,
    the gear, the canopy, and the moving parts at their hinges (both ways of their cant: either may be the drawn one)"""
    src = open(os.path.join(E.ROOT, "base", "src", "earth64", "model", "plane_model.inc.c")).read()
    defs = {m.group(1): [float(v.rstrip("f")) for v in m.group(2).split(",")]
            for m in re.finditer(r"#define (E64_PLANE_\w+) ([-\d., f]+)\n", src)}
    arrays = {m.group(1): [tuple(map(int, v)) for v in re.findall(r"\{\{\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\s*\}", m.group(2))]
              for m in re.finditer(r"Vtx\s+(\w+)\[\]\s*=\s*\{(.*?)\n\};", src, re.S)}
    dls = {m.group(1): m.group(2) for m in re.finditer(r"const Gfx (\w+)\[\]\s*=\s*\{(.*?)\n\};", src, re.S)}

    def tris_of(name):
        buf, out = [None] * 64, []
        for m in re.finditer(r"gsSPVertex\(\s*(\w+)(?:\s*\+\s*(\d+))?\s*,\s*(\d+)\s*,\s*(\d+)\s*\)|gsSP2Triangles\(([^)]*)\)|gsSP1Triangle\(([^)]*)\)|gsSPDisplayList\(\s*(\w+)\s*\)", dls[name]):
            if m.group(7):
                out += tris_of(m.group(7)) if m.group(7) in dls else []
            elif m.group(1):
                arr = arrays[m.group(1)]
                off, n, at = int(m.group(2) or 0), int(m.group(3)), int(m.group(4))
                buf[at:at + n] = arr[off:off + n]
            else:
                idx = [int(t, 0) for t in (m.group(5) or m.group(6)).split(",")]
                for t in ([idx[0:3], idx[4:7]] if m.group(5) else [idx[0:3]]):
                    out.append(np.array([buf[i] for i in t], float))
        return out

    def place(tris, at, cant=0.0):
        res = []
        for sgn in ((1, -1) if cant else (1,)):
            c, s_ = math.cos(math.radians(cant * sgn)), math.sin(math.radians(cant * sgn))
            rot = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1]])
            res += [t @ rot.T + np.array(at) for t in tris]
        return res

    d = defs
    tris = tris_of("e64_plane_body_dl") + tris_of("e64_plane_gear_dl") + tris_of("e64_plane_frame_dl") + tris_of("e64_plane_glass_dl")
    tris += place(tris_of("e64_plane_stab_l_dl"), d["E64_PLANE_STAB_PIVOT"]) + place(tris_of("e64_plane_stab_r_dl"), d["E64_PLANE_STAB_PIVOT"])
    for sx in (1, -1):
        tris += place(tris_of("e64_plane_rud_dl"), (sx * d["E64_PLANE_RUD_X"][0], d["E64_PLANE_RUD_Y"][0], d["E64_PLANE_RUD_Z"][0]), d["E64_PLANE_FIN_CANT"][0])
        tris += place(tris_of("e64_plane_ail_dl"), (sx * d["E64_PLANE_AIL_X"][0], d["E64_PLANE_AIL_Y"][0], d["E64_PLANE_AIL_Z"][0]), d["E64_PLANE_ANHEDRAL"][0])
    tris += place(tris_of("e64_plane_nozf_dl"), d["E64_PLANE_NOZF"]) + place(tris_of("e64_plane_nozr_dl"), d["E64_PLANE_NOZR"])
    pts = []
    for a, b, c in tris:
        n = int(max(np.linalg.norm(b - a), np.linalg.norm(c - a), np.linalg.norm(c - b)) / 8) + 1
        for i in range(n + 1):
            for j in range(n + 1 - i):
                pts.append(a + (b - a) * i / n + (c - a) * j / n)
    return np.array(pts)


def jet_cubes():
    pts = jet_points()
    pts = pts[pts[:, 1] >= 25.0]
    cells = np.unique(np.floor(pts / CUBE).astype(int), axis=0)
    lo, hi = cells * CUBE, (cells + 1) * CUBE
    lo[:, 1] = np.maximum(lo[:, 1], 25.0)       # (the wheels' lowest 25 units stand on the ground)
    return lo, hi


CUBE_LO, CUBE_HI = jet_cubes()


# ---------------------------------------------------------------------------------------------- RAM
class Mem:
    def __init__(self, h):
        self.b = bytes(h.rdram)
        self.syms = h.syms

    def u32(self, a):
        a &= 0x7FFFFF
        return struct.unpack_from("<I", self.b, a)[0]

    def s32(self, a):
        v = self.u32(a)
        return v - (1 << 32) if v & 0x80000000 else v

    def s16(self, a):
        a &= 0x7FFFFF
        v = self.b[a ^ 3] << 8 | self.b[(a + 1) ^ 3]
        return v - 0x10000 if v & 0x8000 else v

    def f32(self, a):
        return struct.unpack(">f", struct.pack(">I", self.u32(a)))[0]


def surfaces_near(mem, x, z, r, skip_obj):
    """every collision triangle (static and objects') in the cells around (x, z): world vertices"""
    s = mem.syms
    offx, offz = mem.s32(s["gCellOffX"]), mem.s32(s["gCellOffZ"])
    lo, nbytes, pend = mem.u32(s["gE64PendLo"]), mem.u32(s["gE64PendBytes"]), mem.u32(s["gE64Pend"])
    seen, tris = set(), []
    for part in ("gStaticSurfacePartition", "gDynamicSurfacePartition"):
        base = s[part]
        for cz in range(max(0, int((z - r + 16384) // 1024)), min(31, int((z + r + 16384) // 1024)) + 1):
            for cx in range(max(0, int((x - r + 16384) // 1024)), min(31, int((x + r + 16384) // 1024)) + 1):
                for k in range(3):
                    cell = base + ((((cz + offz) & 31) * 32 + ((cx + offx) & 31)) * 3 + k) * 8
                    node = mem.u32(cell)
                    guard = 0
                    while node and guard < 20000:
                        guard += 1
                        surf = mem.u32(node + 4)
                        node = mem.u32(node)
                        if surf in seen:
                            continue
                        seen.add(surf)
                        if mem.u32(surf + 0x2C) == skip_obj and skip_obj:
                            continue
                        v = [[mem.s16(surf + o + 2 * i) for i in range(3)] for o in (0x0A, 0x10, 0x16)]
                        px = pz = 0
                        if (surf - lo) & 0xFFFFFFFF < nbytes:
                            blk = ((surf - lo) & 0xFFFFFFFF) // (0x30 * 256)
                            px, pz = mem.s32(pend + 8 * blk), mem.s32(pend + 8 * blk + 4)
                        tris.append((np.array([[p[0] - px, p[1], p[2] - pz] for p in v], float), mem.u32(surf + 0x2C)))
    return tris


def tri_box(t, c, h):
    """separating axes: triangle t (3x3) against the axis-aligned box (centre c, half sizes h)"""
    v = t - c
    for k in range(3):
        if v[:, k].min() > h[k] or v[:, k].max() < -h[k]:
            return False
    e = [v[1] - v[0], v[2] - v[1], v[0] - v[2]]
    n = np.cross(e[0], e[1])
    if abs(np.dot(n, v[0])) > np.dot(np.abs(n), h):
        return False
    for ed in e:
        for ax in np.eye(3):
            a = np.cross(ed, ax)
            if not a.any():
                continue
            p = v @ a
            if p.min() > np.dot(np.abs(a), h) or p.max() < -np.dot(np.abs(a), h):
                return False
    return True


def overlaps(mem, pose, skip_obj):
    """the triangles cutting the jet at pose (x, y, z, yaw) -> list of (triangle centre, object)"""
    x, y, z, yaw = pose
    a = yaw / 32768.0 * math.pi
    sn, cs = math.sin(a), math.cos(a)
    hits = []
    jlo, jhi = CUBE_LO.min(axis=0), CUBE_HI.max(axis=0)
    for t, obj in surfaces_near(mem, x, z, 800, skip_obj):
        d = t - np.array([x, y, z])
        loc = np.stack([d[:, 0] * cs - d[:, 2] * sn, d[:, 1], d[:, 0] * sn + d[:, 2] * cs], axis=1)
        lo, hi = loc.min(axis=0), loc.max(axis=0)
        if (lo > jhi).any() or (hi < jlo).any():
            continue
        sel = np.all((CUBE_HI >= lo) & (CUBE_LO <= hi), axis=1)
        for clo, chi in zip(CUBE_LO[sel], CUBE_HI[sel]):
            if tri_box(loc, (clo + chi) / 2, (chi - clo) / 2):
                hits.append((tuple(int(q) for q in t.mean(axis=0)), obj))
                break
    return hits


# ---------------------------------------------------------------------------------------------- the run
def pl(h, off, kind="s32"):
    return getattr(h, kind)(h.syms["gE64Plane"] + off)


def pin(h, at, eye_off, fov=45.0):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1)
    for i in range(3):
        h.wf32(d + 4 + 4 * i, at[i] + eye_off[i])
        h.wf32(d + 0x10 + 4 * i, at[i] + (120 if i == 1 else 0))
    h.wf32(d + 0x1C, fov)
    h.w32(d + 0x20, 0)


def unpin(h):
    h.w32(h.syms["gE64DebugCam"], 0)


results = []


def get_out(h):
    """Z: out on the ground, or a bail-out in the air (then the dive to its end)"""
    if pl(h, 0x30) != MS_NONE:
        h.press(Z_BTN)
        yield 20
        h.release()
    for _ in range(900):
        if pl(h, 0x30) == MS_NONE and E.mario_ready(h):
            break
        yield 2
    yield 20


def script(h):
    yield from E.boot(h)
    yield 30
    for name, (x, y, z), yaw in spots:
        yield from get_out(h)
        yield from E.teleport(h, x, y + 2, z, yaw, settle=70)
        for _ in range(90):
            if E.mario_ready(h):
                break
            yield 2
        m = h.syms["gMarioStates"]
        floor = h.u32(m + 0x68)
        ny = h.f32(floor + 0x20) if floor else 0.0
        mx, my, mz = mario_pos(h)
        summons0 = pl(h, 0x64)
        if name == "pause_call" and "sPauseSummon" in h.syms:
            h.w32(h.syms["sPauseSummon"], 90)      # (what e64_plane_pause_summon does when CALL A PLANE is chosen)
            yield 2
        else:
            h.press(L_BTN)
            yield 3
            h.release()
        frames, mem0, room = 0, None, 0
        for frames in range(150):
            yield 1
            if OLD:
                if pl(h, 0x64) != summons0 and frames > 20:
                    room = 2
                    break
            elif pl(h, 0xB4) in (2, 3, 4):
                room = pl(h, 0xB4)
                mem0 = Mem(h)           # (the collision as it was when the jet was put there)
                break
        obj = pl(h, 0x00, "u32")
        place = None
        if room in (2, 4) and not OLD:
            place = (pl(h, 0xBC, "f32"), pl(h, 0xC0, "f32"), pl(h, 0xC4, "f32"), pl(h, 0xC8) & 0xFFFF)
        if room == 4:               # flying on: the shots at once, where it came in
            pin(h, place[:3], (0, 2600, 1))
            yield 2
            h.screenshot(os.path.join(OUT, "%s_top.png" % name))
            a = place[3] / 32768.0 * math.pi + math.radians(150)
            pin(h, place[:3], (math.sin(a) * 1400, 450, math.cos(a) * 1400))
            yield 2
            h.screenshot(os.path.join(OUT, "%s_side.png" % name))
            unpin(h)
        yield 20
        rec = dict(name=name, at=[round(mx), round(my), round(mz)], floorNY=round(ny, 3), room=room,
                   searchFrames=None if OLD else pl(h, 0xB8), summons=pl(h, 0x64) - summons0, mstate=pl(h, 0x30))
        names = {v & 0xFFFFFF: k for k, v in h.syms.items() if k.startswith("bhv")}
        what = lambda o: "level" if not o else "%s at %d %d %d" % (names.get(h.u32(o + 0x20C) & 0xFFFFFF, hex(h.u32(o + 0x20C))), h.f32(o + 0xA0), h.f32(o + 0xA4), h.f32(o + 0xA8))
        hits = []
        if place is not None:       # where it was put, against the collision then
            hits += overlaps(mem0, place, obj)
        if room == 2:               # on the ground: it stands there; again with everything loaded around it now
            pose = (h.f32(obj + 0xA0), h.f32(obj + 0xA4), h.f32(obj + 0xA8), h.s32(obj + 0xD4) & 0xFFFF)
            hits += overlaps(Mem(h), pose, obj)
            place = place or pose
        if place is not None:
            rec.update(jet=[round(place[0]), round(place[1]), round(place[2]), place[3]], hits=len(hits),
                       hitAt=[dict(at=c, object=what(o)) for c, o in hits[:8]],
                       moved=round(math.hypot(place[0] - mx, place[2] - mz)), up=round(place[1] - my))
            at = place[:3] if room == 2 else mario_pos(h)
        else:
            rec.update(jet=None, hits=0)
            at = (mx, my, mz)
        if room == 4:
            results.append(rec)
            print(json.dumps(rec), flush=True)
            continue
        pin(h, at, (0, 2600, 1))
        yield 25
        h.screenshot(os.path.join(OUT, "%s_top.png" % name))
        a = (place[3] if place else h.s16(m + 0x2E)) / 32768.0 * math.pi + math.radians(150)
        pin(h, at, (math.sin(a) * 1000, 330, math.cos(a) * 1000))
        yield 25
        h.screenshot(os.path.join(OUT, "%s_side.png" % name))
        unpin(h)
        results.append(rec)
        print(json.dumps(rec), flush=True)
        yield 10


h = Harness(ROM)
h.watchdog = 60
h.run(script)
unpin_problems = []
for r in results:
    if r["room"] in (2, 4) and (r["hits"] or r["mstate"] == MS_NONE):
        unpin_problems.append("%s: the jet came but %d triangles cut it (mstate %d)" % (r["name"], r["hits"], r["mstate"]))
    if r["room"] not in (2, 3, 4):
        unpin_problems.append("%s: no answer to the call (room %d)" % (r["name"], r["room"]))
    if r["room"] == 3 and r["summons"]:
        unpin_problems.append("%s: no room, yet a jet came" % r["name"])
json.dump(dict(rom=os.path.basename(ROM), old=OLD, calls=results, problems=unpin_problems),
          open(os.path.join(OUT, "jet_room.json"), "w"), indent=1)
for p in unpin_problems:
    print("FAIL", p)
print("calls %d: the jet came on the ground %d, flying in over the roofs %d, no room %d" % (len(results), sum(r["room"] == 2 for r in results), sum(r["room"] == 4 for r in results), sum(r["room"] == 3 for r in results)))
print("RESULT", "PASS" if not unpin_problems and len(results) == len(spots) else "FAIL")
sys.exit(0 if not unpin_problems and len(results) == len(spots) else 1)
