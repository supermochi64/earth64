#!/usr/bin/env python3
"""Frame rate in ares (cycle-accurate CPU + RSP; the RDP's fill time is not modelled) at several views
of a generated ROM: the spawn looking four ways, then ground probes (out/roms/<name>.probes.json).
Boots like tests/base/ares_boot.py (no input: the logo, then straight into the map).

usage: ares_fps.py ROM [VIEWS [PROBES_JSON]]   (symbols: <rom>.elf next to the ROM; VIEWS default 8)
  E64_ARES_TOOLS: folder with ares_run.py + aresgdb.py (default tests/harness)
  E64_SOUND_STRESS=1: every Earth 64 sound voice playing at once in each view (E64Sound.testSolo bit 1: the
                      engine's two, the tyres, the horn, two ambience beds -- the audio's worst case)
  A seamless world (blob v4: probes.mjs finds no ground in it) takes its views from a probes file with "world": true
  and "ground": [{x, z, yaw}] in world units (tests/n64/emu/nyc_world_views.json): Mario is teleported there
  (gE64World.teleport) and put onto the floor; the spawn views are the spawn the game started at.
  Each view also reports the frame's parts (SM64's profiler + the base's tick counters, the mean of a few frames):
  logic / render (CPU ms), rsp, cull (cull_chunks), geo [sky, chunks, life, crash, objects], floor (find_floor
  calls a frame), life (e64_life update ms).
  E64_VARIANTS="name:SYM[+OFF][/W]=I,...;name2:..." measures every view once per variant (its int pokes -- W bytes,
  default 4 -- set for it, the old values back after; e.g. "base:;nolife:gE64GeoOff=2;noaudio:sAudioEnabled/1=0").  E64_VIEWS=0,4 measures only those views.
"""
import json
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom = sys.argv[1]
nviews = int(sys.argv[2]) if len(sys.argv) > 2 else 8
port = int(os.environ.get("E64_ARES_PORT", "9187"))
nm = os.environ.get("MIPS_NM", "mips64-elf-nm")
syms, BEHS = {}, {}
for line in subprocess.run([nm, rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
        if p[2].startswith("bhv"):
            BEHS.setdefault(int(p[0], 16) & 0xFFFFFF, p[2][3:])
probes = json.load(open(sys.argv[3] if len(sys.argv) > 3 else rom[:-4] + ".probes.json"))  # (another ROM's probes: the same views)
WORLD = bool(probes.get("world"))
VARIANTS = [("", [])]
if os.environ.get("E64_VARIANTS"):
    VARIANTS = []
    for part in os.environ["E64_VARIANTS"].split(";"):
        vn, _, pks = part.partition(":")
        pk = []
        for q in filter(None, pks.split(",")):
            n_, v_ = q.split("=")
            o_ = 0
            w_ = 4
            if "/" in n_:                # (SYM/1=I: a byte, SYM/2=I: a halfword)
                n_, w_ = n_.split("/")
                w_ = int(w_)
            if "+" in n_:
                n_, o_ = n_.split("+")
                o_ = int(o_, 0)
            pk.append((n_, o_, int(v_, 0), w_))
        VARIANTS.append((vn, pk))
ONLY = [int(x) for x in os.environ["E64_VIEWS"].split(",")] if os.environ.get("E64_VIEWS") else None
TICK_MS = 1000.0 / 46875000.0
FRAME = 0xC8  # sizeof(struct ProfilerFrameData)


def gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def poke(writes):
    def f(g):
        for a, data in writes:
            g.write(a, data)
    gdb(f)


def f32(g, a):
    return struct.unpack(">f", g.read(a, 4))[0]


def counters():
    def f(g):
        v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
        drawn = struct.unpack(">i", g.read(syms["gE64"] + 16, 4))[0]
        return v, t, drawn
    return gdb(f)


IDLES = (0x0C400201, 0x0C400202, 0x0C000203, 0x0C000204)  # ACT_IDLE, START_SLEEPING, SLEEPING, WAKING_UP


def awake(g):
    ms = syms["gMarioStates"]
    if struct.unpack(">I", g.read(ms + 0x0C, 4))[0] in IDLES:
        g.write(ms + 0x0C, struct.pack(">I", 0x0C400201))
        g.write(ms + 0x18, struct.pack(">HH", 0, 0))


def wait_awake(sec):
    """time.sleep that keeps Mario from falling asleep"""
    t_end = time.time() + sec
    while time.time() < t_end:
        time.sleep(min(1.0, max(0.0, t_end - time.time())))
        gdb(awake)


def notes_dump():
    """(E64_NOTES=1) the audio notes playing: bank, frequency, target / current volume, reverb"""
    def f(g):
        n = struct.unpack(">i", g.read(syms["gMaxSimultaneousNotes"], 4))[0]
        base = struct.unpack(">I", g.read(syms["gNotes"], 4))[0]
        raw = g.read(base, 0xC0 * n)
        on = []
        for k in range(n):
            b = raw[k * 0xC0:(k + 1) * 0xC0]
            if b[0] & 0x80:
                freq, = struct.unpack(">f", b[0x38:0x3C])
                tl, tr = struct.unpack(">HH", b[0x3C:0x40])
                cl, cr = struct.unpack(">hh", b[0x9C:0xA0])
                on.append("bank %d f %.2f vol %d/%d cur %d/%d rev %d" % (b[7], freq, tl, tr, cl, cr, b[0x40]))
        return n, on
    return gdb(f)


def prof_sample():
    """the last finished frame's parts (ms)"""
    def f(g):
        # (an idle Mario falls asleep after a few seconds and SM64 narrows the view to 30 degrees: fewer chunks, so
        # everything measured later looked cheaper -- kept at the start of his idle)
        awake(g)
        i1 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex1"], 2))[0]
        i2 = struct.unpack(">h", g.read(syms["gCurrentFrameIndex2"], 2))[0]
        base = syms["gProfilerFrameData"]
        game = struct.unpack(">5Q", g.read(base + (i1 ^ 1) * FRAME + 0x08, 40))
        gfx = struct.unpack(">3Q", g.read(base + (i2 ^ 1) * FRAME + 0x30, 24))
        ms = lambda a, b: (b - a) * TICK_MS if 0 < b - a < 46875 * 200 else None
        r = dict(logic=ms(game[0], game[1]), render=ms(game[1], game[2]), rsp=ms(gfx[0], gfx[1]), rdp=ms(gfx[0], gfx[2]))
        if "gE64CullTicks" in syms:
            ct = struct.unpack(">8I", g.read(syms["gE64CullTicks"], 32))
            r["cull"] = ct[0] * TICK_MS
            r["cullStream"] = ct[2] * TICK_MS
            r["cullLists"] = ct[3] * TICK_MS     # (the layer counts and lists)
            r["cullSets"] = ct[1] * TICK_MS      # (the chunk sets: groups, chunks, draw passes)
            r["cullDraw"] = ct[4] * TICK_MS      # (... of them the draw passes)
            r["groups"], r["chunkTests"], r["groupsWhole"] = ct[5], ct[6], ct[7]
            if "gE64CullN" in syms:
                cn = struct.unpack(">5I", g.read(syms["gE64CullN"], 20))
                r["looked"], r["inWhole"], r["pvsHidden"], r["drawn"] = cn[:4]
                r["chunkLoops"] = cn[4] * TICK_MS
            if "gE64SlotsCulled" in syms:
                r["slotsCulled"] = g.u32(syms["gE64SlotsCulled"])
        if "gE64GeoTicks" in syms:
            gt = struct.unpack(">8I", g.read(syms["gE64GeoTicks"], 32))
            for k, n in ((0, "sky"), (1, "chunks"), (2, "lifeGeo"), (4, "objects"), (6, "shadows")):
                r[n] = gt[k] * TICK_MS
            r["objsInView"] = gt[7]
        if "gE64FloorCalls" in syms:
            r["floorCalls"] = g.u32(syms["gE64FloorCalls"])
            r["floorTicks"] = g.u32(syms["gE64FloorTicks"])
        if "gE64Life" in syms:
            r["life"] = g.u32(syms["gE64Life"] + 0x20) * TICK_MS
        r["t"] = g.u32(syms["gGlobalTimer"])
        if "gE64CW" in syms:             # (the far pass: tiles, region box lists, skyline groups drawn)
            cw = syms["gE64CW"]
            r["farTiles"], r["farBoxes"], r["skyDrawn"] = g.u32(cw + 0x24), g.u32(cw + 0x34), g.u32(cw + 0x3C)
        if "gE64GeoObjs" in syms:        # (the objects in view: their behaviours, by name)
            ptrs = struct.unpack(">32I", g.read(syms["gE64GeoObjs"], 128))
            mo = g.u32(syms["gMarioObject"])
            seg = (g.u32(mo + 0x20C) - (syms["bhvMario"] & 0xFFFFFF)) if mo else 0
            r["objs"] = [BEHS.get((g.u32(a + 0x20C) - seg) & 0xFFFFFF, "?") for a in ptrs if a]
            # (each object's distance from the camera: gLakituState.pos; oPosX/Y/Z at 0xA0)
            cam = struct.unpack(">3f", g.read(syms["gLakituState"] + 0x8C, 12))
            r["objDist"] = []
            for a, nm_ in zip([a for a in ptrs if a], r["objs"]):
                if nm_ in ("E64Car", "E64Traffic", "YellowCoin", "RedCoin"):
                    o = struct.unpack(">3f", g.read(a + 0xA0, 12))
                    r["objDist"].append("%s@%d" % (nm_, round(sum((o[i] - cam[i]) ** 2 for i in range(3)) ** 0.5)))
        return r
    return gdb(f)


def prof_mean(samples):
    out = {}
    for k in samples[0]:
        if k in ("t", "floorCalls", "floorTicks", "objs", "objDist"):
            continue
        xs = [s[k] for s in samples if s.get(k) is not None]
        out[k] = round(sum(xs) / len(xs), 2) if xs else None
    # (find_floor: calls and ms per game frame between the first and the last sample)
    a, b = samples[0], samples[-1]
    if "objs" in b:
        from collections import Counter
        out["objs"] = dict(Counter(b["objs"]))
        out["objDist"] = b.get("objDist")
    if "floorCalls" in a and b["t"] > a["t"]:
        out["floorPerFrame"] = round((b["floorCalls"] - a["floorCalls"]) / (b["t"] - a["t"]), 1)
        out["floorMs"] = round((b["floorTicks"] - a["floorTicks"]) * TICK_MS / (b["t"] - a["t"]), 2)
    return out


def place(x, y, z, yaw):
    ms = syms["gMarioStates"]
    poke([(ms + 0x3C, struct.pack(">fff", x, y, z)), (ms + 0x48, struct.pack(">fff", 0, 0, 0)), (ms + 0x54, struct.pack(">f", 0)),
          (ms + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))]
         + ([(syms["gE64Sound"] + 0x4C, struct.pack(">i", 2))] if os.environ.get("E64_SOUND_STRESS") == "1" else []))


def teleport(x, z, yaw):
    """(a world) Mario to world units (x, z), high up; the base moves the frame and the camera along"""
    W, MS = syms["gE64World"], syms["gMarioStates"]
    poke([(W + 0x40, struct.pack(">fff", x, 30000.0, z)), (W + 0x3C, struct.pack(">i", 1)),
          (MS + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))])
    time.sleep(1.5)

    def onto(g):
        fl = f32(g, MS + 0x70)
        px, pz = f32(g, MS + 0x3C), f32(g, MS + 0x44)
        if fl > -30000:
            g.write(MS + 0x3C, struct.pack(">fff", px, fl + 2, pz))
        g.write(MS + 0x48, struct.pack(">fff", 0, 0, 0))
        g.write(MS + 0x54, struct.pack(">f", 0))
        g.write(MS + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000))
        return px, fl, pz
    return gdb(onto)


def set_pokes(pk, on):
    """the variant's values (on), or the values they replaced (off)"""
    if on:
        def keep(g):
            return [g.read(syms[n_] + o_, w_) for n_, o_, v_, w_ in pk]
        set_pokes.saved = gdb(keep)
        poke([(syms[n_] + o_, struct.pack({1: ">B", 2: ">H", 4: ">I"}[w_], v_ & ((1 << (8 * w_)) - 1))) for n_, o_, v_, w_ in pk])
    else:
        poke([(syms[n_] + o_, old) for (n_, o_, v_, w_), old in zip(pk, set_pokes.saved)])


m = ares_run.Ares(rom, port=port)
views = []
try:
    # (the base boots through its logo straight into the map: no input needed)
    for _ in range(120):
        time.sleep(0.5)
        level, act = gdb(lambda g: (struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0], g.u32(syms["gMarioStates"] + 0x0C)))
        if level == 9 and act:
            break
    time.sleep(4)
    if WORLD:
        # (the spawn as the game started there: frame units)
        sx, sy, sz = gdb(lambda g: (f32(g, syms["gMarioStates"] + 0x3C), f32(g, syms["gMarioStates"] + 0x40), f32(g, syms["gMarioStates"] + 0x44)))
        wcx, wcz = gdb(lambda g: (f32(g, syms["gE64World"] + 0xC), f32(g, syms["gE64World"] + 0x10)))
        spawn_w = (sx + wcx, sz + wcz)
    else:
        sx, sy, sz = probes["spawn"]
    spots = [("spawn", sx, sy, sz, yaw) for yaw in (0, 0x4000, 0x8000, 0xC000)]
    for gp in probes["ground"][: max(0, nviews - 4)]:
        spots.append(("ground", gp["x"], gp.get("y"), gp["z"], gp.get("yaw", (len(spots) * 0x3000) & 0xFFFF)))
    for k, (kind, x, y, z, yaw) in enumerate(spots[:nviews]):
        if ONLY is not None and k not in ONLY:
            continue
        if WORLD and kind == "ground":
            fx, fy, fz = teleport(x, z, yaw)
            wait_awake(6.0)  # (a teleport loads the whole window: settled before measuring)
            y = fy
        elif WORLD:
            # (back to the spawn region first when a ground view moved the frame)
            if k == 0 or spots[k - 1][0] == "ground":
                teleport(spawn_w[0], spawn_w[1], yaw)
                wait_awake(6.0)
            cx, cz = gdb(lambda g: (f32(g, syms["gE64World"] + 0xC), f32(g, syms["gE64World"] + 0x10)))
            place(spawn_w[0] - cx, sy + 2, spawn_w[1] - cz, yaw)
            wait_awake(2.5)
        else:
            place(x, y + 2, z, yaw)
            wait_awake(2.5)
        for vname, vpokes in VARIANTS:
            if vpokes:
                set_pokes(vpokes, True)
                wait_awake(1.5)
            v0, t0, _ = counters()
            samples = []
            for _ in range(8):
                time.sleep(0.5)
                samples.append(prof_sample())
            v1, t1, drawn = counters()
            fps = (t1 - t0) * 60.0 / max(1, v1 - v0)
            tag = "%d%s" % (k, ("_" + vname) if vname else "")
            m.shot(os.path.join(os.path.dirname(rom), "ares_%s_%s.png" % (os.path.basename(rom)[:-4], tag)))  # (the variant's own picture)
            if vpokes:
                set_pokes(vpokes, False)
            pr = prof_mean(samples)
            if os.environ.get("E64_NOTES") == "1":
                nmax, on = notes_dump()
                print("notes (max %d): %d playing" % (nmax, len(on)))
                for x in on:
                    print("   ", x)
            views.append(dict(view=k, variant=vname, pos=[round(x), round(y or 0), round(z)], yaw=yaw, fps=round(fps, 1), chunks=drawn, prof=pr))
            print("view %s fps %.1f chunks %d  logic %s render %s rsp %s cull %s geo chunks %s life %s/%s objs %s shadows %s floor %s/f %s ms %s" % (
                tag, fps, drawn, pr.get("logic"), pr.get("render"), pr.get("rsp"), pr.get("cull"), pr.get("chunks"), pr.get("life"),
                pr.get("lifeGeo"), pr.get("objects"), pr.get("shadows"), pr.get("floorPerFrame"), pr.get("floorMs"), pr.get("objs")), flush=True)
finally:
    m.close()
fps = [v["fps"] for v in views if not v["variant"]] or [v["fps"] for v in views]
print(json.dumps(dict(rom=os.path.basename(rom), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=views)))
