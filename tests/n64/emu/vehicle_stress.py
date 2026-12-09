#!/usr/bin/env python3
"""The page cache under a vehicle's speed in a generated city (mupen64plus): Mario gets into the nearest car and is
driven along the city's own streets (a seeded walk over the scene's drivable roads, the car carried at SPEED units a
frame for SECONDS), gets out, opens the pause map (it borrows the top of the cache), then the jet is summoned and
flown low over the roofs (held by the plane's test bit and moved along a seeded path of waypoints at the jet's top
speed, ~1500 units over whatever is below) for SECONDS. Both paths are the same every run (A/B between bases).

Every game frame: the chunks that would be drawn but wait for their page (gE64.chunksMissing, chunksMissingNear:
within 4096 units of the camera = a hole / pop-in), the pages loaded, the cache used, the VIs the frame took.
--cap BYTES holds the page cache to at most that much (gE64CacheCap, a test-only knob of the base; bases without it
ignore it): the smallest cache that still keeps up.

usage: vehicle_stress.py ROM OUT --scene out/scenes/NAME [--cap BYTES] [--seconds 60] [--car-speed 80] [--parts car,pause,jet]
       [--poke SYM=VALUE,...]  (A/B: u32 test knobs set after boot, e.g. gE64CullOff=64)
Writes OUT/stress.json and shots OUT/<part>_NN.png (+ OUT/<part>_hole_N.png: the first frames with a near chunk missing).
Prints RESULT PASS / FAIL: no crash or hang; in each part a near chunk waits at most MAX_STREAK (2) frames in a row
and in at most 1 % of the frames; the pause map got its cache."""
import bisect
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e64lib import *  # noqa: E402,F401
import e64lib as E  # noqa: E402

args = sys.argv[1:]


def opt(name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return v
    return default


SCENE = opt("--scene")
CAP = int(opt("--cap", "0"), 0)
SECONDS = float(opt("--seconds", "60"))
CAR_SPEED = float(opt("--car-speed", "80"))
PARTS = opt("--parts", "car,pause,jet").split(",")
POKES = [kv.split("=") for kv in opt("--poke", "").split(",") if kv]   # A/B: SYM=VALUE,... (u32s written after boot)
ROM, OUT = args[0], args[1]
os.makedirs(OUT, exist_ok=True)
FRAMES = int(SECONDS * 30)
MAX_STREAK, MAX_SHARE = 2, 0.01
B_BTN, Z_BTN, START = 0x40, 0x20, 0x10   # (the harness's bits)
MS_FLY = 2
res = dict(rom=os.path.basename(ROM), cap=CAP, parts={}, problems=[], done=False)


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


def game_frame(h, last):
    """one game frame (wait until gGlobalTimer moves) -> (timer, VIs it took)"""
    v0 = h.u32("gNumVblanks")
    for _ in range(12):
        yield 1
        t = h.u32("gGlobalTimer")
        if t != last:
            return t, h.u32("gNumVblanks") - v0
    return h.u32("gGlobalTimer"), h.u32("gNumVblanks") - v0


def cpu_ms(h):
    """the last whole game frame's CPU time (logic + render: SM64's profiler, osGetCount ticks at 46.875 MHz)"""
    if "gProfilerFrameData" not in h.syms:
        return None
    i1 = h.s16(h.syms["gCurrentFrameIndex1"])
    b = h.syms["gProfilerFrameData"] + (i1 ^ 1) * 0xC8 + 0x08
    t0, t2 = h.u32(b + 4), h.u32(b + 2 * 8 + 4)    # (u64 entries: the low words)
    d = (t2 - t0) & 0xFFFFFFFF
    return d / 46875.0 if 0 < d < 46875 * 200 else None


class Meter:
    """the streaming's counters over a part"""

    def __init__(self, h, name):
        self.name, self.h = name, h
        s = e64_state(h)
        self.loads0, self.bytes0 = s["pageLoads"], s["bytesLoaded"]
        self.t0, self.v0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
        self.r = dict(frames=0, nearFrames=0, longestNear=0, anyFrames=0, maxMissing=0, missingChunkFrames=0, maxNear=0,
                      maxCacheUsed=0, maxDoomed=0, slowFrames=0, maxVis=0, holes=[])
        self.streak = 0

    def frame(self, vis, where):
        h, r = self.h, self.r
        s = e64_state(h)
        r["frames"] += 1
        r["cacheSize"] = s["cacheSize"]
        r["maxCacheUsed"] = max(r["maxCacheUsed"], s["cacheUsed"])
        r["maxDoomed"] = max(r["maxDoomed"], s["pagesDoomed"])
        r["maxMissing"] = max(r["maxMissing"], s["chunksMissing"])
        r["missingChunkFrames"] += s["chunksMissing"]
        r["coveredChunkFrames"] = r.get("coveredChunkFrames", 0) + s.get("chunksMissingCovered", 0)   # (far version drawn)
        r["anyFrames"] += s["chunksMissing"] > 0
        r["maxVis"] = max(r["maxVis"], vis)
        r["slowFrames"] += vis > 2
        if "sPoolFreeSpace" in h.syms:   # (the main pool's free bytes: what CACHE_SPARE left, its low-water mark)
            free = h.u32(h.syms["sPoolFreeSpace"])
            r["poolFreeMin"] = min(r.get("poolFreeMin", free), free)
        cpu = cpu_ms(h)
        if cpu is not None:
            r["cpuSum"] = r.get("cpuSum", 0.0) + cpu
            r["cpuN"] = r.get("cpuN", 0) + 1
            r["cpuMax"] = max(r.get("cpuMax", 0.0), cpu)
        if s["chunksMissingNear"] > 0:
            r["nearFrames"] += 1
            r["maxNear"] = max(r["maxNear"], s["chunksMissingNear"])
            self.streak += 1
            r["longestNear"] = max(r["longestNear"], self.streak)
            if len(r["holes"]) < 3 and self.streak == 1:
                r["holes"].append(dict(frame=r["frames"], near=s["chunksMissingNear"], all=s["chunksMissing"], at=[round(v) for v in where],
                                       cacheUsed=s["cacheUsed"], loading=s["pagesLoading"], doomed=s["pagesDoomed"]))
                h.screenshot(os.path.join(OUT, "%s_hole_%d.png" % (self.name, len(r["holes"]))))
        else:
            self.streak = 0
        if r["frames"] % 300 == 1:
            h.screenshot(os.path.join(OUT, "%s_%02d.png" % (self.name, r["frames"] // 300)))

    def done(self):
        h, r = self.h, self.r
        s = e64_state(h)
        r["pageLoads"] = s["pageLoads"] - self.loads0
        r["mbLoaded"] = round(((s["bytesLoaded"] - self.bytes0) & 0xFFFFFFFF) / 1048576.0, 1)
        r["fps"] = round(60.0 * (h.u32("gGlobalTimer") - self.t0) / max(1, h.u32("gNumVblanks") - self.v0), 1)
        r["nearShare"] = round(r["nearFrames"] / max(1, r["frames"]), 4)
        r["cpuMs"] = round(r.pop("cpuSum", 0.0) / max(1, r.pop("cpuN", 0)), 2)
        r["cpuMax"] = round(r.get("cpuMax", 0.0), 2)
        r["ok"] = r["longestNear"] <= MAX_STREAK and r["nearShare"] <= MAX_SHARE
        res["parts"][self.name] = r
        print(self.name, json.dumps(r), flush=True)
        if not r["ok"]:
            problem("%s: a near chunk waited %d frames in a row, in %.1f %% of the frames" % (self.name, r["longestNear"], 100 * r["nearShare"]))


# ---- the streets: the scene's drivable roads in game units
def road_graph(scene_dir, sign):
    """the drivable roads (ground level) as a graph in game units, split where two roads cross (OSM ways often cross
    without a shared point: Manhattan's streets run the whole map in one segment)"""
    sc = json.load(open(os.path.join(scene_dir, "scene.json")))
    U = 1.0 / sc["metersPerUnit"]
    segs = []
    for r in sc["roads"]:
        if not r.get("drivable", True) or r.get("bridge") or r.get("layer", 0) != 0:
            continue
        pts = [(p[0] * U * sign[0], p[1] * U * sign[1]) for p in r["points"]]
        segs += [(a, b) for a, b in zip(pts, pts[1:]) if a != b]
    cuts = [[0.0, 1.0] for _ in segs]
    for i, (a, b) in enumerate(segs):
        for j in range(i + 1, len(segs)):
            c, d = segs[j]
            rx, rz, sx, sz = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
            den = rx * sz - rz * sx
            if abs(den) < 1e-9:
                continue
            t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den
            u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den
            if -1e-6 <= t <= 1 + 1e-6 and -1e-6 <= u <= 1 + 1e-6:
                cuts[i].append(t)
                cuts[j].append(u)
    key = lambda p: (round(p[0] / 40), round(p[1] / 40))   # (40 units: points closer than that are one node)
    pos, adj = {}, {}
    for (a, b), ts in zip(segs, cuts):
        ts = sorted(set(min(1.0, max(0.0, t)) for t in ts))
        pts = [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for t in ts]
        for p, q in zip(pts, pts[1:]):
            kp, kq = key(p), key(q)
            if kp == kq:
                continue
            pos.setdefault(kp, p)
            pos.setdefault(kq, q)
            adj.setdefault(kp, set()).add(kq)
            adj.setdefault(kq, set()).add(kp)
    return pos, adj


def scene_sign(h, scene_dir):
    """the scene's metres -> game units (x, z signs), from where Mario stands at the spawn"""
    sc = json.load(open(os.path.join(scene_dir, "scene.json")))
    U = 1.0 / sc["metersPerUnit"]
    x, _, z = mario_pos(h)
    sx, sz = sc["spawn"]["x"] * U, sc["spawn"]["z"] * U
    best = min(((a, b) for a in (1, -1) for b in (1, -1)), key=lambda s: math.hypot(x - s[0] * sx, z - s[1] * sz))
    res["sceneSign"] = best
    res["spawnError"] = round(math.hypot(x - best[0] * sx, z - best[1] * sz))
    return best


def route(pos, adj, start, length, ext, seed=7):
    """a seeded walk over the road graph from the node nearest `start` that covers the streets: at each junction the
    street driven least so far (no U-turns but at dead ends; ties: straight on, else a seeded pick), >= length units"""
    rnd = random.Random(seed)
    inside = lambda k: abs(pos[k][0]) < ext * 0.97 and abs(pos[k][1]) < ext * 0.97
    # (the biggest connected part of the network: OSM ways that end short of a crossing leave islands)
    comp, best = {}, []
    for k0 in sorted(pos):
        if k0 in comp or not inside(k0):
            continue
        part, todo = [], [k0]
        comp[k0] = k0
        while todo:
            k = todo.pop()
            part.append(k)
            for q in adj[k]:
                if q not in comp and inside(q):
                    comp[q] = k0
                    todo.append(q)
        if len(part) > len(best):
            best = part
    cur = min(best, key=lambda k: math.hypot(pos[k][0] - start[0], pos[k][1] - start[1]))
    prev, path, total, used = None, [pos[cur]], 0.0, {}
    while total < length and len(path) < 100000:
        nxt = [k for k in adj[cur] if k != prev and inside(k)]
        if not nxt:
            nxt = [prev] if prev is not None else list(adj[cur])

        def cost(k):
            straight = 0.0
            if prev is not None:
                hx, hz = pos[cur][0] - pos[prev][0], pos[cur][1] - pos[prev][1]
                ox, oz = pos[k][0] - pos[cur][0], pos[k][1] - pos[cur][1]
                straight = -(hx * ox + hz * oz) / ((math.hypot(hx, hz) * math.hypot(ox, oz)) or 1)
            return (used.get(frozenset((cur, k)), 0), round(straight, 1), rnd.random())
        k = min(sorted(nxt), key=cost)
        used[frozenset((cur, k))] = used.get(frozenset((cur, k)), 0) + 1
        total += math.hypot(pos[k][0] - pos[cur][0], pos[k][1] - pos[cur][1])
        prev, cur = cur, k
        path.append(pos[cur])
    return path


def along(path, cum, s):
    """the point at arc length s on the polyline"""
    i = max(0, min(len(cum) - 2, bisect.bisect_left(cum, s) - 1))
    seg = cum[i + 1] - cum[i] or 1.0
    t = max(0.0, min(1.0, (s - cum[i]) / seg))
    return (path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t)


def get_in_car(h):
    cars = objects(h, "bhvE64Car")
    m = mario_pos(h)
    cars.sort(key=lambda o: math.hypot(o["pos"][0] - m[0], o["pos"][2] - m[2]))
    gc = h.syms["gE64Car"]
    for c in cars[:4]:
        cp = c["pos"]
        yaw = h.s32(c["addr"] + 0xD4) / 65536.0 * 2 * math.pi
        for side in (1, -1):
            sx, sz = cp[0] + side * math.cos(yaw) * 172 * 1.6, cp[2] - side * math.sin(yaw) * 172 * 1.6
            yield from teleport(h, sx, cp[1] + 100, sz, settle=40)
            for _ in range(45):
                h.press(0, stick_towards(h, cp[0], cp[2], 40))
                yield 1
                if h.s32(gc + 0x9C) != 0:
                    break
            h.release()
            yield 4
            yield from tap(h, B_BTN, 4, 60)
            if h.u32(gc) == c["addr"] and action(h) & 0x1FF == 0x178:
                return True
    return False


def woff(h):
    """a world's frame offset (world = frame + (cx, cz): the scene's coordinates are the world's), else (0, 0)"""
    b = h.syms.get("gE64World")
    if b and h.s32(b):
        return h.f32(b + 0xC), h.f32(b + 0x10)
    return 0.0, 0.0


def car_part(h, sign):
    if not SCENE:
        problem("car: no --scene (the streets)")
        return
    ok = yield from get_in_car(h)
    res["carBoarded"] = ok
    if not ok:
        problem("car: Mario did not get into a car")
        return
    hdr = blob_header(ROM)
    pos, adj = road_graph(SCENE, sign)
    gc = h.syms["gE64Car"]
    ox, oz = woff(h)   # (a world: the route in the world's coordinates, the car in the frame's)
    start = (h.f32(gc + 4) + ox, h.f32(gc + 12) + oz)
    path = route(pos, adj, start, CAR_SPEED * (FRAMES + 60) + 2000, hdr["extent"])
    cum = [0.0]
    for a, b in zip(path, path[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    res["carRoute"] = dict(nodes=len(path), length=round(cum[-1]), roads=len(pos))
    # (on the route's start, a second to settle)
    p0 = along(path, cum, 0.0)
    h.wf32(gc + 4, p0[0] - ox); h.wf32(gc + 12, p0[1] - oz); h.wf32(gc + 8, h.f32(gc + 8) + 300)
    yield 45
    meter = Meter(h, "car")
    last, s, crashes0 = h.u32("gGlobalTimer"), 0.0, h.s32(gc + 0x6C)
    out_of_car = 0
    for f in range(FRAMES):
        p = along(path, cum, s)
        q = along(path, cum, s + 400)
        dx, dz = q[0] - p[0], q[1] - p[1]
        n = math.hypot(dx, dz) or 1.0
        ox, oz = woff(h)
        h.wf32(gc + 4, p[0] - ox); h.wf32(gc + 12, p[1] - oz)
        h.wf32(gc + 0x10, dx / n * CAR_SPEED); h.wf32(gc + 0x18, dz / n * CAR_SPEED)
        h.wf32(gc + 0x1C, CAR_SPEED)
        h.w16(gc + 0x24, int(math.atan2(dx, dz) / math.pi * 32768) & 0xFFFF)
        last, vis = yield from game_frame(h, last)
        meter.frame(vis, (p[0] - ox, h.f32(gc + 8), p[1] - oz))
        if action(h) & 0x1FF != 0x178:
            out_of_car += 1
        s += CAR_SPEED
    meter.r["crashes"] = h.s32(gc + 0x6C) - crashes0
    meter.r["outOfCarFrames"] = out_of_car
    meter.done()
    if out_of_car:
        problem("car: Mario was out of the car in %d frames" % out_of_car)
    # out (Z), on his feet
    for k in range(3):
        h.wf32(gc + 0x10, 0.0); h.wf32(gc + 0x18, 0.0); h.wf32(gc + 0x1C, 0.0)
        yield 20
        yield from tap(h, Z_BTN, 4, 50)
        if action(h) & 0x1FF != 0x178:
            break
    yield 60


def pause_part(h):
    """the pause map borrows the top of the page cache for its sharper level (e64_cache_borrow: needs 256 KB spare)"""
    c0 = e64_state(h)["cacheSize"]
    yield from tap(h, START, 4, 90)
    c1 = e64_state(h)["cacheSize"]
    h.screenshot(os.path.join(OUT, "pause_map.png"))
    yield from tap(h, START, 4, 60)
    c2 = e64_state(h)["cacheSize"]
    r = dict(cache=c0, paused=c1, borrowed=c0 - c1, after=c2)
    res["parts"]["pause"] = r
    print("pause", json.dumps(r), flush=True)
    if c1 >= c0:
        problem("pause: the map did not get its cache (cache %d while paused, %d before)" % (c1, c0))
    if c2 != c0:
        problem("pause: the cache did not come back whole (%d, was %d)" % (c2, c0))


def jet_part(h):
    hdr = blob_header(ROM)
    ext = hdr["extent"]
    pb = h.syms["gE64Plane"]
    x, y, z = mario_pos(h)
    yield from teleport(h, x, y + 1500, z, settle=2)
    h.w32(pb + 0x68, 1 | 2)
    yield 10
    h.w32(pb + 0x68, 1)
    for _ in range(60):
        yield 1
        if h.s32(pb + 0x30) == MS_FLY:
            break
    if h.s32(pb + 0x30) != MS_FLY:
        problem("jet: the summoned jet did not take Mario")
        return
    cap = h.f32(pb + 0x60)
    speed = max(60.0, min(cap, 250.0) * 0.95)
    mpu = json.load(open(os.path.join(SCENE, "scene.json")))["metersPerUnit"] if SCENE else 0.01
    res["jetSpeed"] = dict(cap=round(cap, 1), flown=round(speed, 1), kmh=round(speed * 30 * 3.6 * mpu))
    hold = h.syms.get("sHold")
    if hold is None:
        problem("jet: no sHold symbol (the plane's hold)")
        return
    rnd = random.Random(11)
    px, pz = h.f32(pb + 4), h.f32(pb + 12)
    py = h.f32(pb + 8)
    hdg = math.atan2(-px, -pz)
    LOW = 1500.0
    wps = [(rnd.uniform(-0.85, 0.85) * ext, rnd.uniform(-0.85, 0.85) * ext) for _ in range(200)]
    wi = 0
    h.w32(pb + 0x68, 1 | 4 | 8)   # (held on the path; 8: a wall it grazes bounces, no explosion ends the run)
    yield 2
    meter = Meter(h, "jet")
    last = h.u32("gGlobalTimer")
    TURN = math.radians(2.5)
    for f in range(FRAMES):
        tx, tz = wps[wi]
        if math.hypot(tx - px, tz - pz) < 2500:
            wi = (wi + 1) % len(wps)
            tx, tz = wps[wi]
        want = math.atan2(tx - px, tz - pz)
        d = (want - hdg + math.pi) % (2 * math.pi) - math.pi
        hdg += max(-TURN, min(TURN, d))
        fx, fz = math.sin(hdg), math.cos(hdg)
        px, pz = px + fx * speed, pz + fz * speed
        gy = h.f32(pb + 0x38)
        target = gy + LOW
        py = target if target > py else py - min(25.0, py - target)
        vals = [px, py, pz, fx, 0.0, fz, fx, 0.0, fz, 0.0, 1.0, 0.0, fz, 0.0, -fx, speed]
        for k, v in enumerate(vals):
            h.wf32(hold + 4 * k, v)
        last, vis = yield from game_frame(h, last)
        meter.frame(vis, (px, py, pz))
        if h.s32(pb + 0x30) != MS_FLY:
            problem("jet: not flying any more at frame %d" % f)
            break
    meter.r["agl"] = round(h.f32(pb + 0x34))
    for sym, val in POKES:
        meter.r[sym] = h.u32(h.syms[sym])
    meter.done()
    h.w32(pb + 0x68, 0)


def script(h):
    if CAP and "gE64CacheCap" in h.syms:
        h.w32(h.syms["gE64CacheCap"], CAP)
    elif CAP:
        problem("--cap: this base has no gE64CacheCap")
    yield from boot(h)
    for sym, val in POKES:
        h.w32(h.syms[sym], int(val, 0))
        print("poke", sym, hex(h.syms[sym]), "=", h.u32(h.syms[sym]), flush=True)
    yield 60
    st = e64_state(h)
    res["ram"] = dict(poolFreeBefore=st["poolFreeBefore"], poolFreeAfter=st["poolFreeAfter"], cacheSize=st["cacheSize"])
    print("RAM", res["ram"], flush=True)
    sign = scene_sign(h, SCENE) if SCENE else (1, 1)
    print("scene sign", sign, "spawn error", res.get("spawnError"), flush=True)
    for part in PARTS:
        if part == "car":
            yield from car_part(h, sign)
        elif part == "pause":
            yield from pause_part(h)
        elif part == "jet":
            yield from jet_part(h)
    res["done"] = True
    h.stop()


if __name__ == "__main__":   # (tests/n64/emu/flicker.py imports the parts)
    h = Harness(ROM)
    h.watchdog = 60
    h.on_stall = lambda hh: E.dump_state(hh)
    try:
        h.run(script)
    except Exception as e:  # noqa
        problem("the script raised %r" % e)
    if not res["done"]:
        problem("the run did not reach its end (crash or hang at frame %d)" % h.frame)
    json.dump(res, open(os.path.join(OUT, "stress.json"), "w"), indent=1)
    print("RESULT", "PASS" if not res["problems"] else "FAIL")
    sys.exit(0 if not res["problems"] else 1)
