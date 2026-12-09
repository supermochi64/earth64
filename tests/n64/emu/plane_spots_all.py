#!/usr/bin/env python3
"""Every plane spot of a level ROM takes off cleanly (bug A-013): plane_spot_takeoff.py once per spot (a run of its own:
boards, full throttle, the assisted take-off along the spot's heading, 150 frames of climb-out with no hit).
   python3 tests/n64/emu/plane_spots_all.py ROM OUT
Writes OUT/spots.json ({ spots: [{ idx, kind, x, z, yaw, run, pass, problems, runUsed, hits, climbOut }], ok }) and
prints one JSON line; exit 1 when a spot fails. The world suite runs it for every place (world.py, step "spots").
Honours E64_HEADLESS / E64_FAST (the suite sets both: a spot is ~3 s then)."""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)

# the spots straight from the ROM (no emulator needed for the count)
import struct  # noqa: E402


def blob_rom_of(rom_path):
    import e64lib
    return e64lib.blob_rom_of(rom_path)


def spots(rom):
    data = open(rom, "rb").read()
    br = blob_rom_of(rom)
    seg = struct.unpack(">I", data[br + 0x98: br + 0x9C])[0]
    if seg == 0:
        return []
    o = br + (seg & 0xFFFFFF)
    _, n = struct.unpack(">HH", data[o: o + 4])
    out = []
    for i in range(n):
        x, z, y, yaw, run, kind = struct.unpack(">iihhHB", data[o + 8 + 16 * i: o + 8 + 16 * i + 15])
        out.append(dict(idx=i, x=x, z=z, y=y, yaw=yaw & 0xFFFF, run=run, kind=kind))
    return out


res = dict(spots=spots(ROM))
for s in res["spots"]:
    d = os.path.join(OUT, "spot%d" % s["idx"])
    if os.path.exists(os.path.join(d, "takeoff.json")):
        os.remove(os.path.join(d, "takeoff.json"))      # (a crashed run must not pass on an old result)
    r = subprocess.run([sys.executable, os.path.join(HERE, "plane_spot_takeoff.py"), ROM, d, str(s["idx"])],
                       capture_output=True, text=True, timeout=600)
    try:
        t = json.load(open(os.path.join(d, "takeoff.json")))
    except (OSError, ValueError):
        t = dict(problems=["no result: " + (r.stderr or r.stdout)[-300:]])
    s.update({"pass": not t.get("problems") and r.returncode == 0, "problems": t.get("problems"), "runUsed": t.get("runUsed"),
              "hits": t.get("hitsAfterLiftoff"), "climbOut": t.get("climbOut")})
# (no spot at all passes: planes.js parks none where no take-off is safe -- L calls a jet; the report notes it)
res["ok"] = all(s["pass"] for s in res["spots"])
res["none"] = not res["spots"]
json.dump(res, open(os.path.join(OUT, "spots.json"), "w"), indent=1)
print(json.dumps(dict(ok=res["ok"], none=res["none"], spots=[(s["idx"], s["kind"], s["pass"], s.get("runUsed"), s.get("hits")) for s in res["spots"]])))
sys.exit(0 if res["ok"] else 1)
