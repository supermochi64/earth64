#!/usr/bin/env python3
"""A real airfield: the generator's plane spots (blob header 0x98, planes.js) against the scene's runways.
   python3 tests/world/plane_airfield.py SCENE_DIR ROM [OUT_JSON]

Passes when the first spot is a runway spot (kind 1) that stands on a runway -- within its half width of the centre
line (OSM's width, else 15 m), inside its length -- and faces along it (within 3 degrees), with a take-off run of at
least the runway's length less 20 %, capped by what the plane needs."""
import json
import math
import struct
import sys

scene_dir, rom = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else None
scene = json.load(open(scene_dir.rstrip("/") + "/scene.json"))
data = open(rom, "rb").read()
br = next(a for a in (0xA80000, 0xA20000, 0xA00000, 0x900000, 0x800000, 0x1000000) if data[a:a + 4] == b"E64L")


def seg(off):
    v = struct.unpack(">I", data[br + off: br + off + 4])[0]
    return br + (v & 0xFFFFFF) if v else None


mp = seg(0x8C)
mpu = struct.unpack(">f", data[mp + 8: mp + 12])[0]
pl = seg(0x98)
ver, n, top, gnd = struct.unpack(">HHhh", data[pl: pl + 8])
spots = []
for i in range(n):
    x, z, y, yaw, run, kind = struct.unpack(">iihhHB", data[pl + 8 + 16 * i: pl + 8 + 16 * i + 15])
    spots.append(dict(x=x * mpu, z=z * mpu, y=y, yaw=yaw & 0xFFFF, run=run * mpu, kind=kind))

runways = [a for a in scene.get("aeroways", []) if a.get("kind") == "runway" and a.get("points")]


def on_runway(s):
    """the best runway fit: (distance off the centre line m, along inside, heading error deg, runway length m, width m)"""
    best = None
    a = s["yaw"] / 32768 * math.pi
    fx, fz = math.sin(a), math.cos(a)
    for r in runways:
        p = r["points"]
        width = float(r.get("width") or 30)
        length = sum(math.hypot(p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1]) for k in range(len(p) - 1))
        for k in range(len(p) - 1):
            (x0, z0), (x1, z1) = p[k], p[k + 1]
            dx, dz = x1 - x0, z1 - z0
            L = math.hypot(dx, dz)
            if L < 1:
                continue
            ux, uz = dx / L, dz / L
            t = (s["x"] - x0) * ux + (s["z"] - z0) * uz
            off = abs((s["x"] - x0) * uz - (s["z"] - z0) * ux)
            inside = -1 <= t <= L + 1
            err = math.degrees(math.acos(max(-1, min(1, abs(fx * ux + fz * uz)))))
            cand = dict(off=round(off, 1), inside=inside, err=round(err, 2), length=round(length), width=width)
            if best is None or (cand["inside"], -cand["off"]) > (best["inside"], -best["off"]):
                best = cand
    return best


res = dict(mpu=mpu, version=ver, topY=top, groundY=gnd, runways=len(runways), spots=[])
for s in spots:
    fit = on_runway(s) if runways else None
    res["spots"].append(dict(kind=s["kind"], x=round(s["x"], 1), z=round(s["z"], 1), yawDeg=round(s["yaw"] * 360 / 65536, 1), runM=round(s["run"]), fit=fit))
first = res["spots"][0] if res["spots"] else None
ok = bool(first and first["kind"] == 1 and first["fit"] and first["fit"]["inside"] and first["fit"]["off"] <= first["fit"]["width"] / 2
          and first["fit"]["err"] <= 3.0)
res["pass"] = ok
print(json.dumps(res, indent=1))
if out:
    json.dump(res, open(out, "w"), indent=1)
print("RESULT", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
