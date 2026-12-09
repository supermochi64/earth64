#!/usr/bin/env python3
"""The plane's frame rate in ares (cycle-accurate CPU + RSP, like tests/n64/emu/ares_fps.py): a plane is summoned over
the spawn (E64Plane.test bit 1, Mario put 1500 units up), then flown through the plane's test inputs over GDB --
cruise ahead, a banked turn, a climb, low over the roofs, the cockpit view -- and the game frames a second measured
in each (4 s of emulated time each), with SM64's profiler at the start and the end of each (the last frame's logic,
render and RSP ms; e64_level.c's chunk culling).

usage: ares_plane_fps.py ROM [OUT_JSON] [--off MASK] [--held] [--skip MASK] [--poke NAME=F] [--pokei NAME[+OFF]=I] [--pcs N]   (symbols: <rom>.elf next to the ROM)
  --skip: gE64DebugCam.skipKinds (chunk kinds not drawn, bit = kind & 31: the cost of a kind by difference)
  --held: instead of the flight, fixed views for an A/B between bases (the flown jet is somewhere else each run):
          the jet held (E64Plane.test bit 2) over the spawn at 4 headings and 2 heights, banked, and in the cockpit
  --off: e64_plane.c's gE64PlaneOff test switches for an A/B (1 the flown jet not drawn, 2 no plane HUD, 4 no look-ahead)
  E64_ARES_TOOLS: folder with ares_run.py + aresgdb.py (default tests/harness)"""
import json
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

OFF = int(sys.argv[sys.argv.index("--off") + 1], 0) if "--off" in sys.argv else 0
if "--off" in sys.argv:
    del sys.argv[sys.argv.index("--off"):sys.argv.index("--off") + 2]
SKIP = int(sys.argv[sys.argv.index("--skip") + 1], 0) if "--skip" in sys.argv else 0
if "--skip" in sys.argv:
    del sys.argv[sys.argv.index("--skip"):sys.argv.index("--skip") + 2]
# --poke NAME=FLOAT (repeatable): a float variable of the base set after the boot (tuning without a rebuild)
POKES = []
while "--poke" in sys.argv:
    i = sys.argv.index("--poke")
    n_, v_ = sys.argv[i + 1].split("=")
    POKES.append((n_, float(v_)))
    del sys.argv[i:i + 2]
# --pokei NAME[+OFF]=INT (repeatable): a 32-bit integer of the base set after the boot (e.g. gE64Map+0x38=1: no radar)
IPOKES = []
while "--pokei" in sys.argv:
    i = sys.argv.index("--pokei")
    n_, v_ = sys.argv[i + 1].split("=")
    o_ = 0
    if "+" in n_:
        n_, o_ = n_.split("+")
        o_ = int(o_, 0)
    IPOKES.append((n_, o_, int(v_, 0)))
    del sys.argv[i:i + 2]
# --pcs N: in each held view, N samples of the CPU's PC (pause, read the registers, go on): where the time goes, by
# function (the game thread and the others alike; the idle loop shows as osRecvMesg/__osDispatchThread)
PCS = int(sys.argv[sys.argv.index("--pcs") + 1]) if "--pcs" in sys.argv else 0
if "--pcs" in sys.argv:
    del sys.argv[sys.argv.index("--pcs"):sys.argv.index("--pcs") + 2]
# E64_VARIANTS="name:NAME[+OFF]=I,...;name2:..." (held views): each view measured once per variant, its int pokes set
# for it and back to 0 after (e.g. "base:;nosky:gE64GeoOff=1"); the views are then named view/variant
VARIANTS = [("", [])]
if os.environ.get("E64_VARIANTS"):
    VARIANTS = []
    for part in os.environ["E64_VARIANTS"].split(";"):
        vn, _, pks = part.partition(":")
        pk = []
        for q in filter(None, pks.split(",")):
            n_, v_ = q.split("=")
            o_ = 0
            if "+" in n_:
                n_, o_ = n_.split("+")
                o_ = int(o_, 0)
            pk.append((n_, o_, int(v_, 0)))
        VARIANTS.append((vn, pk))
HELD = "--held" in sys.argv
if HELD:
    sys.argv.remove("--held")
# (name, heading from north in degrees, height over the spawn, bank in degrees, cockpit)
HELD_VIEWS = [("n_1200", 0, 1200, 0, 0), ("e_1200", 90, 1200, 0, 0), ("s_1200", 180, 1200, 0, 0), ("w_1200", 270, 1200, 0, 0),
              ("n_3500", 0, 3500, 0, 0), ("s_3500", 180, 3500, 0, 0), ("e_bank", 90, 2000, 35, 0), ("n_cockpit", 0, 2000, 0, 1),
              ("s_cockpit", 180, 2000, 0, 1)]
if os.environ.get("E64_VIEWS"):          # (a subset of the held views: E64_VIEWS=n_1200,s_cockpit)
    HELD_VIEWS = [v for v in HELD_VIEWS if v[0] in os.environ["E64_VIEWS"].split(",")]
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".plane_fps.json"
port = int(os.environ.get("E64_ARES_PORT", "9189"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms = {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
PB = syms["gE64Plane"]
BEHS = {a & 0xFFFFFF: n for n, a in syms.items() if n.startswith("bhv") and (a >> 24) == 0x13}
FUNCS = sorted((a, n) for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines()
               for p in [line.split()] if len(p) == 3 and p[1] in "Tt" for a, n in [(int(p[0], 16) & 0xFFFFFFFF, p[2])])


def func_of(pc):
    import bisect
    i = bisect.bisect_right(FUNCS, (pc, "\uffff")) - 1
    return FUNCS[i][1] if i >= 0 else "?"


PCLINE = os.environ.get("E64_PCLINE", "")   # (a function's samples by source line too: E64_PCLINE=cull_set)
PCRAW = []


def pc_lines():
    """the samples inside E64_PCLINE's function, by source line (mips64-elf-addr2line)"""
    import collections
    if not PCRAW:
        return []
    a2l = nm.replace("-nm", "-addr2line")
    r = subprocess.run([a2l, "-e", rom[:-4] + ".elf"] + ["%x" % pc for pc in PCRAW], capture_output=True, text=True)
    lines = collections.Counter(os.path.basename(l.split(" ")[0]) for l in r.stdout.splitlines())
    if all(k.endswith(":?") for k in lines):
        # (no line info: the addresses themselves, in 32-byte buckets -- objdump -d shows what is there)
        lines = collections.Counter("%08x" % (pc & ~31) for pc in PCRAW)
    PCRAW.clear()
    return lines.most_common(30)


def pc_samples(n):
    import collections
    import random
    hits = collections.Counter()
    for _ in range(n):
        g = aresgdb.Gdb(port)
        g.pause()
        try:
            r = g.cmd("g").decode()
            w = 16 if len(r) >= 38 * 16 else 8
            if len(r) >= 38 * w:          # (a stop reply instead of the registers now and then: skipped)
                pc = int(r[37 * w:38 * w], 16) & 0xFFFFFFFF
                hits[func_of(pc)] += 1
                if PCLINE and func_of(pc) == PCLINE:
                    PCRAW.append(pc)
        finally:
            g.detach()
        time.sleep(random.uniform(0.01, 0.05))
    return hits.most_common(25)
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8                             # (SM64's profiler: one ProfilerFrameData)


def gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def ctl(sx=0, sy=0, buttons=0, test=9):   # (test bit 8: a hit bounces, no explosion -- a measurement, not a crash test)
    gdb(lambda g: g.write(PB + 0x68, struct.pack(">ibbH", test, sx, sy, buttons)))


def counters():
    def f(g):
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        drawn = struct.unpack(">i", g.read(syms["gE64"] + 16, 4))[0]
        spd, = struct.unpack(">f", g.read(PB + 0x1C, 4))
        agl, = struct.unpack(">f", g.read(PB + 0x34, 4))
        ms, = struct.unpack(">i", g.read(PB + 0x30, 4))
        hud = (g.u32(syms["gE64HudTicks"]) + g.u32(syms["gE64PlaneHudTicks"])) / 46.875
        # the last finished frame: the game thread's logic and render (geo) ms, the RSP's, the chunks' culling
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        ms_ = lambda a, b: round((b - a) * TICK_MS, 1) if 0 < b - a < 46875 * 200 else None
        prof = dict(logic=ms_(game[0], game[1]), render=ms_(game[1], game[2]), rsp=ms_(gfx[0], gfx[1]),
                    cull=round(g.u32(syms["gE64CullTicks"]) * TICK_MS, 1))
        ct = struct.unpack(">8I", g.read(syms["gE64CullTicks"], 32))
        # (the culling's parts: setup, the sets, the streaming, the draw-list part of the sets ms; groups, chunks tested)
        prof["cullp"] = [round(ct[i] * TICK_MS, 2) for i in (3, 1, 2, 4)] + [ct[5], ct[6], ct[7]]
        if "gE64CullN" in syms:          # (chunks looked at, of them in whole groups, hidden by the PVS, drawn)
            cn = struct.unpack(">5I", g.read(syms["gE64CullN"], 20))
            prof["cullp"] += list(cn[:4]) + [round(cn[4] * TICK_MS, 2)]
        if "gE64GeoObjs" in syms:        # (the objects in view: their behaviours, by name)
            ptrs = struct.unpack(">32I", g.read(syms["gE64GeoObjs"], 128))
            # (behaviours are segment 0x13 addresses in the ELF, virtual ones in the objects: Mario's gives the base)
            mo = g.u32(syms["gMarioObject"])
            seg = (g.u32(mo + 0x20C) - (syms["bhvMario"] & 0xFFFFFF)) if mo else 0
            names = []
            for a in ptrs:
                if a:
                    bh = struct.unpack(">I", g.read(a + 0x20C, 4))[0]
                    names.append(BEHS.get((bh - seg) & 0xFFFFFF, hex(bh)))
            prof["objs"] = names
        if "gE64FloorCalls" in syms:     # (find_floor: calls and ticks so far)
            prof["floor"] = [g.u32(syms["gE64FloorCalls"]), g.u32(syms["gE64FloorTicks"])]
        if "gLakituState" in syms:       # (the camera: curFocus, curPos -- for tests/world/cam_cost.mjs)
            lk = struct.unpack(">6f", g.read(syms["gLakituState"], 24))
            prof["cam"] = dict(focus=[round(x) for x in lk[:3]], pos=[round(x) for x in lk[3:]])
            if "gE64View" in syms:       # (the flight view: height, fog k, fog near / far, lodDrop, near / far, fog, lodK)
                vw = struct.unpack(">5fHHhhf", g.read(syms["gE64View"], 32))
                prof["cam"].update(h=round(vw[0]), fogK=round(vw[1], 3), lodDrop=round(vw[4]), lodK=round(vw[9], 3),
                                   near=vw[5], far=vw[6], fogN=vw[7], fogF=vw[8])
        if "gE64GeoTicks" in syms:       # (the geo walk ms: sky, chunks, life, crash, objects, sky start -> objects end, shadows; objects in view)
            gt = struct.unpack(">8I", g.read(syms["gE64GeoTicks"], 32))
            prof["geo"] = [round(x * TICK_MS, 2) for x in gt[:7]] + [gt[7]]
        if "gE64PlaneTicks" in syms:     # (the plane's parts: act, look-ahead, camera, -, view, before Mario's step)
            pt = struct.unpack(">6I", g.read(syms["gE64PlaneTicks"], 24))
            prof["plane"] = [round(x * TICK_MS, 2) for x in pt[:3] + pt[4:]]
            prof["phud"] = round(g.u32(syms["gE64PlaneHudTicks"]) * TICK_MS, 2)
            prof["dash"] = round(g.u32(syms["gE64PlaneDashTicks"]) * TICK_MS, 2)
            prof["life"] = round(g.u32(syms["gE64Life"] + 0x20) * TICK_MS, 2)
            if "gE64PlaneDashRec" in syms:
                prof["dashRec"] = g.u32(syms["gE64PlaneDashRec"])
        return v, t, drawn, spd, agl, (ms, hud, prof)
    return gdb(f)


m = ares_run.Ares(rom, port=port)
views = []
try:
    for _ in range(120):
        time.sleep(0.5)
        level, act = gdb(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        if level == 9 and act:
            break
    time.sleep(4)
    if OFF:
        gdb(lambda g: g.write(syms["gE64PlaneOff"], struct.pack(">I", OFF)))
    for n_, v_ in POKES:
        gdb(lambda g: g.write(syms[n_], struct.pack(">f", v_)))
    for n_, o_, v_ in IPOKES:
        gdb(lambda g: g.write(syms[n_] + o_, struct.pack(">i", v_)))
    if SKIP:
        gdb(lambda g: g.write(syms["gE64DebugCam"] + 0x20, struct.pack(">I", SKIP)))
    ms = syms["gMarioStates"]
    def up(g):
        x, y, z = struct.unpack(">fff", g.read(ms + 0x3C, 12))
        g.write(ms + 0x3C, struct.pack(">fff", x, y + 1500, z))
    gdb(up)
    ctl(test=11)                         # summon (in the air: flying at once)
    time.sleep(1.0)
    def measure_view(name, spd_name=None):
            v0, t0, _, _, _, (_, _, p0) = counters()
            # (the profiler holds one frame: 8 of them over the 3 s, averaged -- one frame's RSP varies by +-5 ms)
            ps = [p0]
            for _ in range(7):
                time.sleep(0.36)
                ps.append(counters()[5][2])
            v1, t1, drawn, spd, agl, (mst, hud, p1) = counters()
            ps.append(p1)
            fps = (t1 - t0) * 60.0 / max(1, v1 - v0)
            avg = {k: round(sum(q[k] for q in ps if q.get(k) is not None) / max(1, sum(1 for q in ps if q.get(k) is not None)), 1)
                   for k in ("logic", "render", "rsp", "cull", "phud", "life")}
            if "floor" in p0 and "floor" in p1 and t1 > t0:   # (per game frame: find_floor calls, ms)
                avg["floor"] = [round((p1["floor"][0] - p0["floor"][0]) / (t1 - t0), 1),
                                round(((p1["floor"][1] - p0["floor"][1]) & 0xFFFFFFFF) * TICK_MS / (t1 - t0), 2)]
            if all("geo" in q for q in ps):
                avg["geo"] = [round(sum(q["geo"][i] for q in ps) / len(ps), 2) for i in range(len(ps[0]["geo"]))]
            m.shot(os.path.join(os.path.dirname(out), "held_%s.png" % name.replace("/", "-")))
            views.append(dict(view=name, fps=round(fps, 1), chunks=drawn, speed=round(spd, 1), agl=round(agl), mstate=mst, hudUs=round(hud), prof=[p0, p1], avg=avg))
            if PCS:
                views[-1]["pcs"] = pc_samples(PCS)
                if PCLINE:
                    views[-1]["pcline"] = pc_lines()
                    print("  ", PCLINE, views[-1]["pcline"], flush=True)
            print("%-8s fps %.1f chunks %d speed %.1f agl %.0f hud %.0f us  %s / %s" % (name, fps, drawn, spd, agl, hud, p0, p1), flush=True)
    if HELD:
        # the same views every run: the jet held over the spawn (E64Plane.test bit 2) at fixed headings, heights, banks
        import math
        sx_, sy_, sz_ = struct.unpack(">fff", gdb(lambda g: g.read(ms + 0x3C, 12)))
        sy_ -= 1500
        for name, hdg, alt, bank, cockpit in HELD_VIEWS:
            a, b = math.radians(hdg), math.radians(bank)
            fwd = (math.sin(a), 0.0, math.cos(a))
            left0 = (math.cos(a), 0.0, -math.sin(a))
            up_ = (left0[0] * math.sin(b), math.cos(b), left0[2] * math.sin(b))
            left = (up_[1] * fwd[2] - up_[2] * fwd[1], up_[2] * fwd[0] - up_[0] * fwd[2], up_[0] * fwd[1] - up_[1] * fwd[0])
            ctl(test=9)
            time.sleep(0.2)

            def put(g):
                g.write(PB + 0x04, struct.pack(">3f", sx_, sy_ + alt, sz_))
                g.write(PB + 0x10, struct.pack(">3f", *fwd))
                g.write(PB + 0x1C, struct.pack(">f", 110.0))
                g.write(PB + 0x74, struct.pack(">i", 1 if cockpit else 0))
                g.write(PB + 0x80, struct.pack(">9f", *fwd, *up_, *left))
                g.write(PB + 0x68, struct.pack(">ibbH", 1 | 4 | 8, 0, 0, 0))
            gdb(put)
            time.sleep(3.0)
            for vname, vpokes in VARIANTS:
                if vpokes:
                    def setp(g, pk=vpokes):
                        for n_, o_, v_ in pk:
                            g.write(syms[n_] + o_, struct.pack(">i", v_))
                    gdb(setp)
                    time.sleep(1.5)
                measure_view(name + (("/" + vname) if vname else ""), spd_name=name)
                if vpokes:
                    def unsetp(g, pk=vpokes):
                        for n_, o_, v_ in pk:
                            g.write(syms[n_] + o_, struct.pack(">i", 0))
                    gdb(unsetp)
        raise SystemExit

    plan = [("cruise", 0, 0, 0x8000, 3.0), ("bank", 50, 0, 0, 2.0), ("turn", 50, -10, 0, 0.0),
            ("climb", 0, -40, 0, 2.0), ("level", 0, 0, 0, 2.0), ("low", 0, 30, 0, 3.0), ("cockpit", 0, 0, 0x0008, 0.3)]
    for name, sx, sy, btn, settle in plan:
        ctl(sx, sy, btn)
        time.sleep(settle)
        if name == "cockpit":
            ctl(0, 0, 0)
            time.sleep(1.5)
        v0, t0, _, _, _, (_, _, p0) = counters()
        time.sleep(4)
        v1, t1, drawn, spd, agl, (mst, hud, p1) = counters()
        fps = (t1 - t0) * 60.0 / max(1, v1 - v0)
        m.shot(os.path.join(os.path.dirname(out), "ares_plane_%s.png" % name))
        views.append(dict(view=name, fps=round(fps, 1), chunks=drawn, speed=round(spd, 1), agl=round(agl), mstate=mst, hudUs=round(hud), prof=[p0, p1]))
        print("%-8s fps %.1f chunks %d speed %.1f agl %.0f hud %.0f us  %s / %s" % (name, fps, drawn, spd, agl, hud, p0, p1), flush=True)
        if name == "low":
            ctl(0, -20, 0)
            time.sleep(2)
except SystemExit:
    pass
finally:
    m.close()
fps = [v["fps"] for v in views]
r = dict(rom=os.path.basename(rom), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=views)
json.dump(r, open(out, "w"), indent=1)
print(json.dumps(r))
