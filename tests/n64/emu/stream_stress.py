#!/usr/bin/env python3
"""Streaming stress test (mupen64plus): a level with far more texture data than RAM (stream_stress.sh builds
hamburg_speicherstadt with 4x the ground texels: ~16 MB of pages for a ~2 MB page cache) and Mario carried
across the whole map at car speed in a serpentine, the camera following, then spinning in place.

Checks: no crash / hang (the harness watchdog), the page cache works (pages loaded, cache used <= size),
chunks within E64_NEAR (4096 units) of the camera waiting for their page (gE64.chunksMissingNear) never for more than
MAX_STREAK frames in a row while moving at speed (far ones may wait when the cache is full: nearest first), and the game frame rate.

usage: stream_stress.py ROM OUT_DIR [SPEED units per frame, default 90] [MAX_STREAK frames, default 2] [MAX_WAIT_SHARE, default 0.01]
(MAX_WAIT_SHARE: the share of frames in which some near chunk may wait at all)
Prints RESULT PASS / FAIL and writes OUT_DIR/stress.json.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from harness import Harness  # noqa: E402

rom, out = sys.argv[1], sys.argv[2]
speed = float(sys.argv[3]) if len(sys.argv) > 3 else 90.0
MAX_STREAK = int(sys.argv[4]) if len(sys.argv) > 4 else 2           # game frames a near chunk may wait for its page
MAX_WAIT_SHARE = float(sys.argv[5]) if len(sys.argv) > 5 else 0.01  # frames in which some near chunk waits
os.makedirs(out, exist_ok=True)
hdr = E.blob_header(rom)
ext = hdr["extent"]
res = dict(frames=0, missingAny=0, missingFrames=0, longestStreak=0, maxMissing=0, pageLoads=0, cacheSize=0, maxCacheUsed=0, fps=[], crashed=True)
checks = []


def check(what, ok, detail=""):
    checks.append((what, bool(ok), detail))
    print("%s %s %s" % ("PASS" if ok else "FAIL", what, detail), flush=True)


def path():
    """A serpentine over the map (rows 2400 apart), then back along the middle."""
    m = ext * 0.85
    z = -m
    row = 0
    pts = []
    while z <= m:
        xs = (-m, m) if row % 2 == 0 else (m, -m)
        pts += [(xs[0], z), (xs[1], z)]
        z += 2400
        row += 1
    pts += [(m, 0), (-m, 0)]
    return pts


def script(h):
    yield from E.boot(h)
    pts = path()
    x, _, z = E.mario_pos(h)
    x, z = pts[0]
    yield from E.teleport(h, x, 3000, z, 0, settle=150)     # (the first view loads in, like the level start)
    streak = 0
    t0, v0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
    last_t = t0
    shot = 0
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        d = math.hypot(bx - ax, bz - az)
        n = max(1, int(d / speed))
        yaw = int(math.atan2(bx - ax, bz - az) / (2 * math.pi) * 65536) & 0xFFFF
        for i in range(n):
            px, pz = ax + (bx - ax) * i / n, az + (bz - az) * i / n
            fy = E.floor_height(h)
            E.set_mario_pos(h, px, max(fy, E.NO_FLOOR) + 400, pz)
            h.w16(h.syms["gMarioStates"] + E.Mario.FACE_YAW, yaw)
            for k in range(3):
                h.wf32(h.syms["gMarioStates"] + E.Mario.VEL + 4 * k, 0.0)
            # (one game frame per step: wait until the game timer moves)
            for _ in range(4):
                yield 1
                if h.u32("gGlobalTimer") != last_t:
                    break
            last_t = h.u32("gGlobalTimer")
            st = E.e64_state(h)
            res["frames"] += 1
            res["maxMissing"] = max(res["maxMissing"], st["chunksMissing"])
            res["maxCacheUsed"] = max(res["maxCacheUsed"], st["cacheUsed"])
            res["cacheSize"] = st["cacheSize"]
            res["pageLoads"] = st["pageLoads"]
            res["missingAny"] += st["chunksMissing"] > 0
            if st["chunksMissingNear"] > 0 and os.environ.get("STRESS_DEBUG"):
                print("near wait f%d pos %d %d floor %d: near %d all %d loading %d resident %d used %d doomed %d loads %d" % (
                    res["frames"], px, pz, fy, st["chunksMissingNear"], st["chunksMissing"], st["pagesLoading"], st["pagesResident"],
                    st["cacheUsed"], st["pagesDoomed"], st["pageLoads"]), flush=True)
            if st["chunksMissingNear"] > 0:
                res["missingFrames"] += 1
                streak += 1
                res["longestStreak"] = max(res["longestStreak"], streak)
            else:
                streak = 0
            if res["frames"] % 150 == 0:
                h.screenshot(os.path.join(out, "fly_%02d.png" % shot))
                shot += 1
    t1, v1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
    res["fps"].append(round(60.0 * (t1 - t0) / max(1, v1 - v0), 1))
    # spin in place (the camera turns: pages behind come back)
    for k in range(16):
        h.w16(h.syms["gMarioStates"] + E.Mario.FACE_YAW, (k * 0x1000) & 0xFFFF)
        yield 10
    res["crashed"] = False
    h.stop()


h = Harness(rom)
h.watchdog = 60
h.on_stall = lambda hh: E.dump_state(hh)
h.run(script)
check("no crash or hang", not res["crashed"] and not h.error, str(h.error or ""))
check("pages streamed", res["pageLoads"] > 50 and 0 < res["maxCacheUsed"] <= res["cacheSize"],
      "%d loads, cache %d / %d" % (res["pageLoads"], res["maxCacheUsed"], res["cacheSize"]))
check("no chunk near the camera waits for its page more than %d frames (and in <= %.0f %% of the frames)" % (MAX_STREAK, MAX_WAIT_SHARE * 100),
      res["longestStreak"] <= MAX_STREAK and res["missingFrames"] <= MAX_WAIT_SHARE * max(1, res["frames"]),
      "longest %d frames, %d of %d frames with a near chunk waiting; far: %d frames with some chunk waiting (max %d chunks)"
      % (res["longestStreak"], res["missingFrames"], res["frames"], res["missingAny"], res["maxMissing"]))
check("frame rate while streaming", res["fps"] and min(res["fps"]) >= 28, str(res["fps"]))
res["checks"] = checks
json.dump(res, open(os.path.join(out, "stress.json"), "w"), indent=1)
print("RESULT", "PASS" if all(c[1] for c in checks) else "FAIL")
