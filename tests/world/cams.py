"""The world suite's fixed camera set, shared by tests/world/shots.py (mupen screenshots) and
tests/world/ares_prof.py (ares timing), computed from tests/world/views.mjs spots:
  street0..3  Mario on a street facing along it, the camera 7.5 m behind and 3.3 m up (pulled out of walls)
  up          from the pavement at street0 looking up the facades (Mario hidden)
  roof        Mario on a typical roof, the camera behind looking at the level's centre
  overview    from the south-west, about 45 degrees down onto the centre (Mario at the spawn, hidden)
Each: dict(name, mario=(x, y, z, yaw) or None, on=gE64DebugCam bits, pos, focus)."""
import math


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

HIDE_MARIO, HIDE_HUD, UNWALL = 2, 4, 8


def dirv(yaw):
    a = yaw / 65536 * 2 * math.pi
    return math.sin(a), math.cos(a)


def plan(views, extent):
    sp = next(v for v in views if v["name"] == "spawn")
    streets = [v for v in views if v["name"].startswith("street")][:4]
    while len(streets) < 4:
        k = len(streets)
        streets.append(dict(name="spawn%d" % k, x=sp["x"], y=sp["y"], z=sp["z"], yaw=(sp["yaw"] + 0x4000 * k) & 0xFFFF))
    roofs = [v for v in views if v["name"].startswith("roof")]
    out = []
    for i, v in enumerate(streets):
        fx, fz = dirv(v["yaw"])
        out.append(dict(name="street%d" % i, mario=(v["x"], v["y"], v["z"], v["yaw"]), on=1 | HIDE_HUD | UNWALL,
                        pos=(v["x"] - fx * 750, v["y"] + 330, v["z"] - fz * 750), focus=(v["x"] + fx * 900, v["y"] + 220, v["z"] + fz * 900)))
    v = streets[0]
    fx, fz = dirv(v["yaw"])
    out.append(dict(name="up", mario=(v["x"], v["y"], v["z"], v["yaw"]), on=1 | HIDE_MARIO | HIDE_HUD,
                    pos=(v["x"] - fx * 100, v["y"] + 160, v["z"] - fz * 100), focus=(v["x"] + fx * 700, v["y"] + 1300, v["z"] + fz * 700)))
    if roofs:
        r = roofs[0]
        fx, fz = dirv(r["yaw"])
        out.append(dict(name="roof", mario=(r["x"], r["y"], r["z"], r["yaw"]), on=1 | HIDE_HUD | UNWALL,
                        pos=(r["x"] - fx * 900, r["y"] + 500, r["z"] - fz * 900), focus=(r["x"] + fx * 1500, r["y"] - 100, r["z"] + fz * 1500)))
    else:
        fx, fz = dirv(sp["yaw"])
        out.append(dict(name="roof", mario=(sp["x"], sp["y"], sp["z"], sp["yaw"]), on=1 | HIDE_MARIO | HIDE_HUD,
                        pos=(sp["x"], sp["y"] + 1200, sp["z"]), focus=(sp["x"] + fx * 3000, sp["y"], sp["z"] + fz * 3000)))
    # explicit cameras (landmark views: tests/world/world.py's landmarks step adds them, lm_<id>_<view>)
    for v in views:
        if "cam" in v:
            m = v.get("mario") or (sp["x"], sp["y"], sp["z"])
            out.append(dict(name=v["name"], mario=(m[0], m[1], m[2], 0), on=1 | HIDE_HUD | (HIDE_MARIO if v.get("hide") else 0), pos=tuple(v["cam"]), focus=tuple(v["focus"])))
    e = extent * 0.4
    out.append(dict(name="overview", mario=(sp["x"], sp["y"], sp["z"], sp["yaw"]), on=1 | HIDE_MARIO | HIDE_HUD,
                    pos=(-e, sp["y"] + e, e), focus=(0, sp["y"], 0)))
    return out


if __name__ == "__main__":
    # python3 tests/world/cams.py VIEWS_JSON ROM  -> the camera list as JSON
    import json
    import struct
    import sys
    with open(sys.argv[2], "rb") as f:
        f.seek(_blob_at(f))
        ext = struct.unpack(">h", f.read(0x3A)[0x38:0x3A])[0]
    print(json.dumps(plan(json.load(open(sys.argv[1])), ext)))
