#!/usr/bin/env python3
"""Where the frame time goes, in ares (cycle-accurate CPU + RSP; the RDP's fill time is not modelled), at the world
suite's fixed cameras (tests/world/cams.py): per view the game fps, the RSP graphics time (SM64's profiler:
tasks queued -> RSP complete, ms), the CPU time of the game thread (logic, graph + display lists, total) and the
chunks drawn. Boots like tests/n64/emu/ares_fps.py.

usage: ares_prof.py ROM VIEWS_JSON [OUT_JSON] [--skip g,h,b,...] [--views street0,overview] [--clip N]
  --skip: also measure each view with each of these chunk kinds left out (blob.js CHUNK_KINDS; gE64DebugCam.skipKinds):
          the RSP time a kind costs = baseline - without it
  (symbols: <rom>.elf next to the ROM; E64_ARES_PORT; E64_SHOTS=DIR also saves ares' picture of every view)"""
import json
import math
import os
import re
import struct
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402
import cams  # noqa: E402


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

argv = sys.argv[1:]
opt = {}
for k in ("--skip", "--views", "--clip"):
    if k in argv:
        i = argv.index(k)
        opt[k] = argv[i + 1].split(",")
        del argv[i:i + 2]
rom, views = argv[0], json.load(open(argv[1]))
out = argv[2] if len(argv) > 2 else None
# blob.js CHUNK_KINDS (read from the source: one list)
KINDS = json.loads(re.search(r"CHUNK_KINDS = (\[[^\]]*\])", open(os.path.join(HERE, "../../web/js/n64/blob.js")).read()).group(1).replace("'", '"'))
port = int(os.environ.get("E64_ARES_PORT", "9371"))


def port_free(p):
    import socket
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", p))
        return True
    except OSError:
        return False
    finally:
        s.close()


# (another suite's ares may hold the port: take the next free one)
while not port_free(port):
    port += 1
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
with open(rom, "rb") as f:
    f.seek(_blob_at(f))
    head = f.read(0x80)
extent = struct.unpack(">h", head[0x38:0x3A])[0]
CAMS = [c for c in cams.plan(views, extent) if "--views" not in opt or c["name"] in opt["--views"]]
TICK_MS = 1000.0 / 46875000.0 * 1  # osGetTime ticks (46.875 MHz)
FRAME = 0xC8  # sizeof(struct ProfilerFrameData)


class AresDied(Exception):
    """the GDB connection broke (ares crashed or reset it): restart ares and measure the view again"""


GDB_ERRORS = (ConnectionError, OSError, RuntimeError, TimeoutError)
m = None  # the running ares (ares_run.Ares)


def gdb():
    """a GDB connection to our ares; a dead or reset connection -> AresDied (after a couple of retries while ares
    still runs: a reset right after the previous client detached is transient)"""
    for attempt in range(3):
        if m is not None and m.proc.poll() is not None:
            raise AresDied("ares exited with %s" % m.proc.returncode)
        try:
            return aresgdb.Gdb(port)
        except GDB_ERRORS as e:  # noqa: PERF203
            err = e
            time.sleep(0.5)
    raise AresDied("GDB: %r" % err)


def poke(writes):
    try:
        g = gdb()
        g.pause()
        for a, data in writes:
            g.write(a, data)
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e


def place(x, y, z, yaw):
    ms = syms["gMarioStates"]
    # (no action write: forcing ACT_FREEFALL left the game logic at 70-85 ms a frame in some views -- the fixed fov
    # of the test camera is what keeps a sleeping Mario from narrowing the view)
    poke([(ms + 0x3C, struct.pack(">fff", x, y, z)), (ms + 0x48, struct.pack(">fff", 0, 0, 0)), (ms + 0x54, struct.pack(">f", 0)),
          (ms + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))])


CLIP = int(opt["--clip"][0]) if "--clip" in opt else 0  # the guard band override (gE64DebugCam.clipRatio)


# E64_HUD=1: the HUD (and the radar, e64_map.c) stays on at every camera; E64_RADAR=0: the radar off (A/B: its cost)
HUD_ON = os.environ.get("E64_HUD") == "1"
RADAR_OFF = os.environ.get("E64_RADAR") == "0"


def set_cam(c, skip=0):
    # (fov 45 = the game's default, fixed: Mario idle for long falls asleep and the game narrows the view to 30)
    on = c["on"] & ~4 if HUD_ON else c["on"]
    w = [(syms["gE64DebugCam"], struct.pack(">I7fIi", on, *c["pos"], *c["focus"], 45.0, skip, CLIP))]
    if "gE64Map" in syms:
        w.append((syms["gE64Map"] + 0x38, struct.pack(">i", 1 if RADAR_OFF else 0)))
    poke(w)


def sample():
    """One snapshot: the last complete frame's profiler times + counters."""
    try:
        g = gdb()
        g.pause()
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        st = struct.unpack(">18i", g.read(syms["gE64"], 72))  # struct E64State (base e64.h)
        drawn, missing, hidden, culled, resident, doomed = st[4], st[10], st[17], st[5], st[9], st[14]
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e
    ms = lambda a, b: (b - a) * TICK_MS if b > a else None
    # (game: thread5 start, level script done, before the display lists = the CPU's own work ends (then it waits for
    # the RSP), after, end; cpu = start -> before the display lists)
    return dict(v=v, t=t, drawn=drawn, missing=missing, hidden=hidden, culled=culled, resident=resident, doomed=doomed, rsp=ms(gfx[0], gfx[1]), logic=ms(game[0], game[1]), render=ms(game[1], game[2]), cpu=ms(game[0], game[2]))


def stats(xs):
    xs = sorted(x for x in xs if x is not None and x < 200)
    if not xs:
        return None
    return dict(mean=round(sum(xs) / len(xs), 2), max=round(xs[-1], 2))


def in_level():
    g = gdb()
    g.pause()
    level = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]
    act = g.u32(syms["gMarioStates"] + 0x0C)
    g.detach()
    return level == 9 and act


def boot():
    """start ares and get into the map level"""
    global m
    m = ares_run.Ares(rom, port=port)
    # (by the game's own clock, not by wall time: ares runs slower under load; a fixed 8 s + 4 s per try cost
    # ~20 s a place on an idle machine)
    t0 = time.time()
    while time.time() - t0 < 60:
        time.sleep(0.25)
        try:
            if game_timer() >= 60:
                break
        except AresDied:
            if m.proc.poll() is not None:
                raise
    print("ares: running after %.1f s (game frame %d)" % (time.time() - t0, game_timer()), flush=True)
    # the base boots through its logo straight into the map with save file A: no input (~105 game frames)
    t, w = game_timer(), time.time()
    while game_timer() - t < 600 and time.time() - w < 90:
        time.sleep(0.25)
        if in_level():
            print("ares: in the level after %.1f s" % (time.time() - t0), flush=True)
            wait_frames(45)
            return
    raise SystemExit("ares: the map level never started")


def game_timer():
    try:
        g = gdb()
        g.pause()
        t = g.u32(syms["gGlobalTimer"])
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e
    return t


def wait_frames(n, timeout=30.0):
    t0, w0 = game_timer(), time.time()
    while game_timer() - t0 < n and time.time() - w0 < timeout:
        time.sleep(0.2)


def shutdown():
    global m
    if m is not None:
        tail = [l for l in m.lines[-5:] if l.strip()]
        rc = m.proc.poll()
        m.close()
        m = None
        return rc, tail
    return None, []


def lakitu():
    """(game frame, the camera's pos + focus as the game draws with them: gLakituState.pos / focus)"""
    try:
        g = gdb()
        g.pause()
        t = g.u32(syms["gGlobalTimer"])
        f = struct.unpack(">6f", g.read(syms["gLakituState"] + 0x80, 24))
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e
    return t, f[3:], f[:3]


def streaming():
    """(chunks missing, pages loading) right now: struct E64State"""
    try:
        g = gdb()
        g.pause()
        st = struct.unpack(">18i", g.read(syms["gE64"], 72))
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e
    return st[10], st[13]


# a view is settled after `frames` game frames, or sooner -- but never before SETTLE_MIN -- once the camera stands
# still where it was put and the page cache holds the view (nothing missing or loading, twice in a row): the RSP
# time is then the steady one (E64_ARES_SETTLE_MIN=90: always the full 90 frames, as before)
SETTLE_MIN = int(os.environ.get("E64_ARES_SETTLE_MIN", "30"))


def settle_on(c, frames, timeout=40.0):
    """wait for `frames` game frames (not wall time: ares runs slower under load) and for the camera to stand
    still where it was put (the test camera can be pulled out of walls: then just still)"""
    t0, last, _ = lakitu()
    w0 = time.time()
    calm = 0
    while time.time() - w0 < timeout:
        time.sleep(0.25)
        t, pos, focus = lakitu()
        still = max(abs(a - b) for a, b in zip(pos, last)) < 1.0
        there = (c["on"] & 8) or max(abs(a - b) for a, b in zip(pos, c["pos"])) < 2.0
        last = pos
        if t - t0 >= frames and still and there:
            return [round(v, 1) for v in pos]
        if t - t0 >= SETTLE_MIN and still and there:
            missing, loading = streaming()
            calm = calm + 1 if missing == 0 and loading == 0 else 0
            if calm >= 2:
                return [round(v, 1) for v in pos]
    print("   (camera still moving after %.0f s: %s, wanted %s)" % (timeout, [round(v) for v in last], [round(v) for v in c["pos"]]), flush=True)
    return [round(v, 1) for v in last]


def measure(c, skip=0, settle=90, n=12):
    set_cam(c, skip)
    cam_at = settle_on(c, settle)
    s0 = sample()
    snaps = []
    for _ in range(n):
        time.sleep(0.3)
        snaps.append(sample())
    s1 = snaps[-1]
    fps = (s1["t"] - s0["t"]) * 60.0 / max(1, s1["v"] - s0["v"])
    return dict(fps=round(fps, 1), chunks=s1["drawn"], missing=max(s["missing"] for s in snaps), hidden=s1["hidden"], culled=s1["culled"],
                pages=s1["resident"], doomed=max(s["doomed"] for s in snaps), rsp=stats(s["rsp"] for s in snaps), cpu=stats(s["cpu"] for s in snaps),
                logic=stats(s["logic"] for s in snaps), render=stats(s["render"] for s in snaps), camAt=cam_at)


def mario_xz():
    try:
        g = gdb()
        g.pause()
        p = struct.unpack(">fff", g.read(syms["gMarioStates"] + 0x3C, 12))
        g.detach()
    except GDB_ERRORS as e:
        raise AresDied("GDB: %r" % e) from e
    return p[0], p[2]


def view(c):
    x, y, z, yaw = c["mario"]
    # Mario must really be there: a position write that did not take (seen once in a while in the suite) left him at
    # the last view, and the test camera's pull-in (bit 3) then raycasts from the new camera to him across the level:
    # the game logic at 85 ms a frame (10 fps) -- a test artefact, not the level (Stephansplatz street1, Iowa street2)
    for attempt in range(4):
        place(x, y + 20, z, yaw)
        wait_frames(3)
        mx, mz = mario_xz()
        if math.hypot(mx - x, mz - z) < 400:
            break
        print("   (Mario not at %s: at %d, %d; placing again)" % (c["name"], mx, mz), flush=True)
    r = dict(view=c["name"], cam=dict(pos=c["pos"], focus=c["focus"]), **measure(c))
    if os.environ.get("E64_SHOTS"):
        os.makedirs(os.environ["E64_SHOTS"], exist_ok=True)
        try:
            m.shot(os.path.join(os.environ["E64_SHOTS"], c["name"] + ".png"))
        except GDB_ERRORS as e:
            raise AresDied("GDB: %r" % e) from e
    print("%-9s fps %5.1f  rsp %s  cpu %s (logic %s, render %s)  chunks %d missing %d hidden %d culled %d pages %d doomed %d  cam %s" % (r["view"], r["fps"], r["rsp"], r["cpu"], r["logic"], r["render"], r["chunks"], r["missing"], r["hidden"], r["culled"], r["pages"], r["doomed"], r["camAt"]), flush=True)
    if "--skip" in opt:
        r["skip"] = {}
        for k in opt["--skip"]:
            q = measure(c, 0xFFFFFFFF if k == "all" else 0x80000000 if k == "nopvs" else sum(1 << (KINDS.index(x) & 31) for x in k.split("+")), settle=45, n=8)  # (a+b: several kinds at once)
            r["skip"][k] = dict(rsp=q["rsp"], cpu=q["cpu"], saves=round(r["rsp"]["mean"] - q["rsp"]["mean"], 2) if q["rsp"] and r["rsp"] else None)
            print("   without %-4s rsp %s (saves %s ms)" % (k, q["rsp"], r["skip"][k]["saves"]), flush=True)
        set_cam(c, 0)
    return r


# every view in turn; when ares dies or resets the GDB connection (seen under load: ConnectionResetError), start it
# again and measure that view again (up to RESTARTS times in all)
RESTARTS = int(os.environ.get("E64_ARES_RESTARTS", "3"))
res = []
restarts = 0
try:
    i = 0
    while i < len(CAMS):
        try:
            if m is None:
                boot()
            res.append(view(CAMS[i]))
            i += 1
        except AresDied as e:
            rc, tail = shutdown()
            restarts += 1
            print("ares lost at view %s (%s; exit %s; last output %s): restart %d of %d" % (CAMS[i]["name"], e, rc, tail, restarts, RESTARTS), flush=True)
            if restarts > RESTARTS:
                raise SystemExit("ares: gave up after %d restarts" % RESTARTS)
            time.sleep(2)
finally:
    shutdown()
fps = [r["fps"] for r in res]
summary = dict(rom=os.path.basename(rom), restarts=restarts, mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=res)
if out:
    json.dump(summary, open(out, "w"), indent=1)
print(json.dumps(summary))
