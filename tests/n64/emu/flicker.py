#!/usr/bin/env python3
"""The flicker detector (mupen64plus): per chunk, drawn / waiting for its page / which tier of its place, every game
frame over scripted runs, counted as the events a viewer sees as flicker (tests/n64/emu/flickerlib.py: blinks, tier
flips, double-drawn ground, holes, the far set's churn).

Runs (--runs, comma separated; default still,orbit,walk,run,fast,car,jet):
  still   the test camera at the spawn as the game's camera stands behind Mario, 10 s without moving
  orbit   the test camera circling the spawn at the same distance, a turn every 8 s (turning in place), 16 s
  walk    Mario carried along the city's streets at a walk (8 units a frame), the game's own camera, 10 s
  run     ... at a run (32 units a frame), 10 s
  fast    the test camera behind a point moving at a car's speed (80 units a frame) along the streets, 10 s
  car     Mario driving a car (vehicle_stress.py car_part: 80 units a frame), 10 s
  jet     the jet held low over the roofs (vehicle_stress.py jet_part), 10 s
  vista   the test camera 2500 units above the spawn looking out 9000 units at the far ground and the skyline,
          turning once in 16 s (the far tiers: their skirts, the place borders, the far set's churn)
  screen  the still camera without people / birds (gE64GeoOff 2) and its shots: the share of the pixels that change
          from frame to frame (a still view should not change)
--shots N   the first N frames of every run as PNGs (OUT/<run>/f0000.png ...) and OUT/<run>.mp4 (M64_RES=1280x960
            for big ones)
A world (blob v4) works too: the runs follow its moving frame (vehicle_stress.woff), its chunks are its 25 draw
slots' (slot * 512 + index).
--check     thresholds (LIMITS; run_all's test_flicker.py): still 0 blinks, 0 tier flips, 0 holes, far chunks
            present; orbit / walk / run few
--poke SYM=VAL,...  u32 test knobs after boot (A/B)
Environment: FLICKER_NPZ=1 also writes OUT/<run>.npz (the raw bit series, the chunks' boxes, kinds, places);
FLICKER_NOPVS=1 the PVS off (A/B); FLICKER_TRACE=1 OUT/<run>_trace.json (the missing chunks' page states each frame, the cache's contents every 30).
usage: flicker.py ROM OUT --scene out/scenes/NAME [--runs ...] [--seconds 10] [--shots 0] [--check] [--poke ...]
Writes OUT/flicker.json; prints a line per run and RESULT PASS / FAIL."""
import json
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vehicle_stress as VS  # noqa: E402  (parses --scene / --seconds / --poke from the same command line)
from e64lib import *  # noqa: E402,F401
import e64lib as E  # noqa: E402
import flickerlib as FL  # noqa: E402

args = list(VS.args)


def opt(name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return v
    return default


RUNS = opt("--runs", "still,orbit,walk,run,fast,car,jet").split(",")
SHOTS = int(opt("--shots", "0"))
CHECK = "--check" in args
ROM, OUT, SCENE = VS.ROM, VS.OUT, VS.SCENE
SECS = float(os.environ.get("FLICKER_SECONDS", "0")) or (VS.SECONDS if "--seconds" in sys.argv else 10.0)
N = int(SECS * 30)
res = dict(rom=os.path.basename(ROM), runs={}, parts={}, problems=[], done=False)
VS.res = res   # (the vehicle parts' problems land here)
VS.FRAMES = N


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


VS.problem = problem


def lakitu(h):
    b = h.syms["gLakituState"]
    return tuple(h.f32(b + 0x0C + 4 * i) for i in range(3)), tuple(h.f32(b + 4 * i) for i in range(3))


woff = VS.woff


def eye_now(h):
    """-> (eye, focus) of the camera this frame (the test camera's or the game's)"""
    d = h.syms["gE64DebugCam"]
    if h.u32(d) & 1:
        return tuple(h.f32(d + 4 + 4 * i) for i in range(3)), tuple(h.f32(d + 0x10 + 4 * i) for i in range(3))
    return lakitu(h)


class Shots:
    def __init__(self, h, name):
        self.h, self.n, self.dir, self.paths = h, 0, os.path.join(OUT, name), []
        if SHOTS:
            os.makedirs(self.dir, exist_ok=True)

    def frame(self):
        if self.n < SHOTS:
            p = os.path.join(self.dir, "f%04d.png" % self.n)
            self.h.screenshot(p)
            self.paths.append(p)
        self.n += 1

    def video(self):
        if self.paths and os.path.exists(self.paths[0]):
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", os.path.join(self.dir, "f%04d.png"),
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", self.dir + ".mp4"])


def recorder(h, name):
    rec = FL.Recorder(h, name)
    rec.cpu_fn = VS.cpu_ms
    return rec


def finish(name, rec, extra=None):
    r = rec.analyze()
    if os.environ.get("FLICKER_NPZ"):   # (the raw series for a closer look)
        import numpy as np
        c = rec.chunks
        np.savez_compressed(os.path.join(OUT, name + ".npz"), D=np.array(rec.D), M=np.array(rec.M), eye=np.array(rec.eye),
                            focus=np.array([f if f is not None else e for f, e in zip(rec.focus, rec.eye)]),
                            box=c.box, layer=c.layer, lodFar=c.lodFar, lodNear=c.lodNear, kind=c.kind, page=c.page,
                            farOf=c.farOf if c.farOf is not None else np.zeros(0, np.int32))
    r["cullMs"] = rec.cull_ms()
    r["cpuMs"] = round(sum(rec.cpu) / len(rec.cpu), 2) if rec.cpu else None
    r["cpuMax"] = round(max(rec.cpu), 2) if rec.cpu else None
    r["poolFreeMin"] = rec.poolFreeMin
    st = e64_state(rec.h)
    r["cacheSize"] = st.get("cacheSize")
    if "gE64Prof" in rec.h.syms:
        r["pvsWaits"] = rec.h.u32(rec.h.syms["gE64Prof"] + 24)   # (the PVS rows the camera waited for, since the level began)
    if rec.trace is not None:
        json.dump(rec.trace, open(os.path.join(OUT, name + "_trace.json"), "w"))
    if extra:
        r.update(extra)
    res["runs"][name] = r
    print(name, json.dumps({k: v for k, v in r.items() if k not in ("worstChunks",)}), flush=True)


class FlickerMeter(VS.Meter):
    """vehicle_stress's meter + the chunk bits"""

    def __init__(self, h, name):
        super().__init__(h, name)
        self.rec = recorder(h, name)
        self.shots = Shots(h, name)

    def frame(self, vis, where):
        super().frame(vis, where)
        self.rec.sample(*eye_now(self.h))
        self.shots.frame()

    def done(self):
        super().done()
        self.shots.video()
        finish(self.name, self.rec, dict(fps=self.r.get("fps"), pageLoads=self.r.get("pageLoads"), mbLoaded=self.r.get("mbLoaded")))


VS.Meter = FlickerMeter


def frame(h, last):
    return (yield from VS.game_frame(h, last))


def set_cam(h, eye, foc, bits=1 | 2 | 4):
    d = h.syms["gE64DebugCam"]
    h.w32(d, bits)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, eye[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, 45.0)


def cam_off(h):
    h.w32(h.syms["gE64DebugCam"], 0)


def cam_run(h, name, path_fn, frames, settle=90):
    """the test camera along path_fn(f) -> (eye, focus) for `frames` game frames (after `settle` on its first view)"""
    e, f = path_fn(0)
    set_cam(h, e, f)
    yield settle
    rec, shots = recorder(h, name), Shots(h, name)
    last = h.u32("gGlobalTimer")
    v0, t0, l0 = h.u32("gNumVblanks"), last, e64_state(h)["pageLoads"]
    for i in range(frames):
        e, f = path_fn(i)
        set_cam(h, e, f)
        last, _ = yield from frame(h, last)
        rec.sample(*eye_now(h))
        shots.frame()
    fps = round(60.0 * (h.u32("gGlobalTimer") - t0) / max(1, h.u32("gNumVblanks") - v0), 1)
    shots.video()
    finish(name, rec, dict(fps=fps, pageLoads=e64_state(h)["pageLoads"] - l0))
    return shots


def street_path(h, sign, length, seed=7):
    pos, adj = VS.road_graph(SCENE, sign)
    x, _, z = mario_pos(h)
    ox, oz = woff(h)
    x, z = x + ox, z + oz
    path = VS.route(pos, adj, (x, z), length, VS.blob_header(ROM)["extent"], seed=seed)
    cum = [0.0]
    for a, b in zip(path, path[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return path, cum


def mario_run(h, name, sign, speed, frames):
    """Mario carried along the streets at `speed` units a frame (put there every frame, facing the way: parked cars
    and people do not stop him) with the game's own camera following"""
    cam_off(h)
    path, cum = street_path(h, sign, speed * frames + 4000, seed=3)
    p0 = VS.along(path, cum, 0.0)
    ox, oz = woff(h)
    yield from teleport(h, p0[0] - ox, mario_pos(h)[1] + 200, p0[1] - oz, settle=60)
    rec, shots = recorder(h, name), Shots(h, name)
    last = h.u32("gGlobalTimer")
    v0, t0, l0 = h.u32("gNumVblanks"), last, e64_state(h)["pageLoads"]
    ms = h.syms["gMarioStates"]
    for i in range(frames):
        p, q = VS.along(path, cum, speed * i), VS.along(path, cum, speed * i + 300)
        y = floor_height(h)
        ox, oz = woff(h)   # (a world rebases its frame as he crosses regions)
        set_mario_pos(h, p[0] - ox, (y if y > -30000 else mario_pos(h)[1]) + 5, p[1] - oz)
        h.w16(ms + Mario.FACE_YAW, int(math.atan2(q[0] - p[0], q[1] - p[1]) / math.pi * 32768) & 0xFFFF)
        h.wf32(ms + Mario.FORWARD_VEL, float(speed))
        last, _ = yield from frame(h, last)
        rec.sample(*eye_now(h))
        shots.frame()
    fps = round(60.0 * (h.u32("gGlobalTimer") - t0) / max(1, h.u32("gNumVblanks") - v0), 1)
    shots.video()
    finish(name, rec, dict(fps=fps, unitsPerFrame=float(speed), pageLoads=e64_state(h)["pageLoads"] - l0))


def script(h):
    yield from boot(h)
    for sym, val in VS.POKES:
        h.w32(h.syms[sym], int(val, 0))
    if os.environ.get("FLICKER_NOPVS"):   # (A/B: the PVS off -- the test camera's skipKinds bit 31)
        h.w32(h.syms["gE64DebugCam"] + 0x20, h.u32(h.syms["gE64DebugCam"] + 0x20) | 0x80000000)
    yield 60
    hdr = VS.blob_header(ROM)
    sx, sy, sz = hdr["spawn"]
    sign = VS.scene_sign(h, SCENE) if SCENE else (1, 1)
    eye, foc = lakitu(h)
    back = math.hypot(eye[0] - foc[0], eye[2] - foc[2]) or 1000.0
    up = eye[1] - foc[1]
    yaw0 = math.atan2(foc[0] - eye[0], foc[2] - eye[2])
    res["camera"] = dict(back=round(back), up=round(up), yaw=round(math.degrees(yaw0)))
    F = (foc[0], foc[1], foc[2])

    def orbit_at(a):
        return (F[0] - math.sin(a) * back, F[1] + up, F[2] - math.cos(a) * back), F

    for run in RUNS:
        if run == "still":
            yield from cam_run(h, "still", lambda i: orbit_at(yaw0), N)
        elif run == "orbit":
            yield from cam_run(h, "orbit", lambda i: orbit_at(yaw0 + 2 * math.pi * i / 240.0), 2 * N)
        elif run == "vista":
            def vista(i):
                a = yaw0 + 2 * math.pi * i / (2 * N)
                return (F[0], F[1] + 2500, F[2]), (F[0] + math.sin(a) * 9000, F[1], F[2] + math.cos(a) * 9000)
            yield from cam_run(h, "vista", vista, 2 * N)
        elif run == "screen":
            gs = h.syms.get("gE64GeoOff")
            if gs:
                h.w32(gs, h.u32(gs) | 2)
            global SHOTS
            keep, SHOTS = SHOTS, max(SHOTS, 90)
            sh = yield from cam_run(h, "screen", lambda i: orbit_at(yaw0), 90)
            SHOTS = keep
            res["runs"]["screen"]["screen"] = FL.screen_flicker(sh.paths)
            print("screen", json.dumps(res["runs"]["screen"]["screen"]), flush=True)
            if gs:
                h.w32(gs, h.u32(gs) & ~2)
        elif run in ("walk", "run"):
            yield from mario_run(h, run, sign, 8 if run == "walk" else 32, N)
            ox, oz = woff(h)
            yield from teleport(h, sx - ox, sy + 100, sz - oz, settle=30)
        elif run == "fast":
            path, cum = street_path(h, sign, 80 * N + 3000, seed=5)
            gy = foc[1]

            def at(i):
                s = 80.0 * i
                p, q = VS.along(path, cum, s + 1500), VS.along(path, cum, s + 1900)
                dx, dz = q[0] - p[0], q[1] - p[1]
                n = math.hypot(dx, dz) or 1.0
                ox, oz = woff(h)
                f = (p[0] - ox, gy, p[1] - oz)
                return (f[0] - dx / n * back, gy + up, f[2] - dz / n * back), f
            yield from cam_run(h, "fast", at, N)
            cam_off(h)
        elif run == "car":
            cam_off(h)
            ox, oz = woff(h)
            yield from teleport(h, sx - ox, sy + 100, sz - oz, settle=30)
            yield from VS.car_part(h, sign)
            # (out of the car for the next run)
            yield from tap(h, VS.B_BTN, 4, 60)
        elif run == "jet":
            cam_off(h)
            yield from VS.jet_part(h)
    cam_off(h)
    res["done"] = True
    h.stop()


# thresholds (--check): what a viewer must not see
LIMITS = dict(still=dict(blinksPerSec=0.0, tierFlipsPerSec=0.0, holeFrames=0, maxNearHoles=0, farChurnPerFrame=0.0),
              orbit=dict(pageBlinksPerSec=0.5, seenBlinksPerSec=0.5, tierFlipsPerSec=0.5, nearHolesPerFrame=1.0),
              walk=dict(pageBlinksPerSec=0.5, seenBlinksPerSec=1.0, tierFlipsPerSec=0.3, nearHolesPerFrame=1.0),
              run=dict(pageBlinksPerSec=1.0, seenBlinksPerSec=1.5, tierFlipsPerSec=0.5, nearHolesPerFrame=1.0))
# (Manhattan midtown, Dec 2026, mupen: still 0 / 0 / 0; orbit 0 page blinks, 0 seen, 0.1 flips, 0.65 near holes; walk
#  0 / 0.2 / 0 / 0.43; run 0 / 0.6 / 0 / 0.52 -- before the rework: orbit 30.7 blinks/s, 29 holes, ground drawn twice)

if __name__ == "__main__":
    h = Harness(ROM)
    h.watchdog = 90
    h.on_stall = lambda hh: E.dump_state(hh)
    try:
        h.run(script)
    except Exception as e:  # noqa
        import traceback
        traceback.print_exc()
        problem("the script raised %r" % e)
    if not res["done"]:
        problem("the run did not reach its end (crash or hang at frame %d)" % h.frame)
    if CHECK:
        for run, lim in LIMITS.items():
            r = res["runs"].get(run)
            if r is None:
                continue
            for k, v in lim.items():
                if r.get(k, 0) > v:
                    problem("%s: %s %s > %s" % (run, k, r.get(k), v))
            if run == "still" and r["farDrawn"]["min"] == 0:
                problem("still: no far chunk drawn in some frame (the skyline dropped out)")
    json.dump(res, open(os.path.join(OUT, "flicker.json"), "w"), indent=1)
    print("RESULT", "PASS" if not res["problems"] else "FAIL")
    sys.exit(0 if not res["problems"] else 1)
