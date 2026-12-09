#!/usr/bin/env python3
"""Frame rate of the temple easter egg's rooms in ares (cycle-accurate CPU + RSP; the RDP's fill time is not
modelled), like ares_fps.py: boots a map ROM with the lsj_temple door (no input), pokes Mario into the open doorway,
then visits each area (gE64Temple.test bits 8-11: e64t_main.c's debug warp) and samples game frames over vertical
blanks at a few places and headings; in the party also during the masquerade's duel (test bit 15), in the pit also
during the fight (the idol woken, Mario near it).

usage: ares_temple_fps.py ROM [OUT_JSON]   (symbols: the ELF from M64_ELF or <rom>.elf; shots next to OUT_JSON)
  E64_ARES_TOOLS: folder with ares_run.py + aresgdb.py (default tests/harness)
"""
import json
import math
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else rom[:-4] + ".temple_fps.json"
shots = os.path.dirname(os.path.abspath(out_json))
port = int(os.environ.get("E64_ARES_PORT", "9189"))
elf = os.environ.get("M64_ELF", rom[:-4] + ".elf")
nm = os.environ.get("E64_NM", os.environ.get("MIPS_NM", "mips64-elf-nm"))
if not os.path.exists(nm):
    nm = "mips64-elf-nm"
syms = {}
for line in subprocess.run([nm, elf], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
data = open(rom, "rb").read()
B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next(o for o in objects if o[0] == 8)
T = syms["gE64Temple"]
MS = syms["gMarioStates"]


FUNCS = sorted((a, n) for line in subprocess.run([nm, elf], capture_output=True, text=True).stdout.splitlines()
               for q in [line.split()] if len(q) == 3 and q[1] in "Tt" for a, n in [(int(q[0], 16) & 0xFFFFFFFF, q[2])])
PCS = int(os.environ.get("E64_ARES_PCS", "0") or 0)    # (N samples of the CPU's PC in each view: where the time goes)


def func_of(pc):
    import bisect
    i = bisect.bisect_right(FUNCS, (pc, "\uffff")) - 1
    return FUNCS[i][1] if i >= 0 else "?"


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
            if len(r) >= 38 * w:
                hits[func_of(int(r[37 * w:38 * w], 16) & 0xFFFFFFFF)] += 1
        finally:
            g.detach()
        time.sleep(random.uniform(0.01, 0.05))
    return hits.most_common(22)


def gdb():
    g = aresgdb.Gdb(port)
    g.pause()
    return g


def rd(fmt, addr):
    g = gdb()
    v = struct.unpack(fmt, g.read(addr, struct.calcsize(fmt)))
    g.detach()
    return v if len(v) > 1 else v[0]


def poke(writes):
    g = gdb()
    for a, b in writes:
        g.write(a, b)
    g.detach()


def place(x, y, z, yaw):
    poke([(MS + 0x3C, struct.pack(">fff", x, y, z)), (MS + 0x48, struct.pack(">fff", 0, 0, 0)), (MS + 0x54, struct.pack(">f", 0)),
          (MS + 0x2E, struct.pack(">h", ((yaw + 0x8000) & 0xFFFF) - 0x8000)), (MS + 0xAE, struct.pack(">h", 0x880))])


def counters():
    g = gdb()
    v, t = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
    ticks = struct.unpack(">I", g.read(T + 0xA0, 4))[0]
    g.detach()
    return v, t, ticks


def wait_for(cond, seconds):
    t0 = time.time()
    while time.time() - t0 < seconds:
        if cond():
            return True
        time.sleep(0.5)
    return False


def area():
    return rd(">i", T + 4) if rd(">i", T) == 1 else 0


views = []


def prof():
    """(E64_PROF=1) the vanilla profiler's last frames, ms: logic, geo, display lists, thread 5 total, RSP, audio"""
    acc, n = [0.0] * 6, 0
    for _ in range(int(os.environ.get("E64_PROF_READS", "8"))):
        g = gdb()
        raw = g.read(syms["gProfilerFrameData"], 2 * 0xC8)
        g.detach()
        for f in range(2):
            b = raw[0xC8 * f:0xC8 * (f + 1)]
            ns = struct.unpack(">h", b[0:2])[0]
            gt = struct.unpack(">5Q", b[8:0x30])
            gx = struct.unpack(">3Q", b[0x30:0x48])
            st = struct.unpack(">8Q", b[0x48:0x88])
            v = [gt[1] - gt[0], gt[2] - gt[1], gt[3] - gt[2], gt[4] - gt[0], gx[1] - gx[0],
                 sum(st[2 * i + 1] - st[2 * i] for i in range(min(4, ns // 2)))]
            if all(0 <= x < 46875 * 100 for x in v) and gt[4]:
                acc = [a + x / 46875.0 for a, x in zip(acc, v)]
                n += 1
        time.sleep(0.3)
    return [round(a / max(1, n), 2) for a in acc]


def sample(m, name, x, y, z, yaw, settle=2.5, secs=4.0, keep=False):
    if not keep:
        place(x, y, z, yaw)
    time.sleep(settle)
    v0, t0, _ = counters()
    time.sleep(secs)
    v1, t1, ticks = counters()
    if os.environ.get("E64_PROF") and "gProfilerFrameData" in syms:
        print("%-12s prof logic/geo/dl/t5/rsp/audio ms %s" % (name, prof()), flush=True)
    fps = (t1 - t0) * 60.0 / max(1, v1 - v0)
    k = len(views)
    m.shot(os.path.join(shots, "ares_temple_%02d_%s.png" % (k, name)))
    views.append(dict(view=k, name=name, pos=[round(x), round(y), round(z)], yaw=yaw, fps=round(fps, 1), cpuTicks=ticks))
    if name.startswith("party_fight"):
        # (Mario's action and health after the window: knocked down, dying, the warp's fade -- not the room's cost)
        act, hp = rd(">I", MS + 0x0C), rd(">h", MS + 0xAE)
        print("%-12s fps %.1f  (mario action %08x hp %d)" % (name, fps, act, hp), flush=True)
    else:
        print("%-12s fps %.1f" % (name, fps), flush=True)
    if PCS and name.startswith("party"):
        print("  pcs", pc_samples(PCS), flush=True)


m = ares_run.Ares(rom, port=port)
try:
    wait_for(lambda: rd(">h", syms["gCurrLevelNum"]) == 9 and rd(">I", MS + 0x0C) != 0, 90)
    time.sleep(4)
    # into the open doorway: the door's own loop takes him in
    _, dx, dy, dz, dyaw, k = door
    s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)
    place(dx + s * 7 * k, dy + 20, dz + c * 7 * k, (dyaw + 0x8000) & 0xFFFF)
    time.sleep(3)
    sample(m, "door", dx + s * 7 * k, dy + 20, dz + c * 7 * k, (dyaw + 0x8000) & 0xFFFF, keep=True)
    # (the shut door takes him in when he walks into it -- no pad here: the door's warp itself, as
    # bhv_e64_temple_door_loop's level_trigger_warp sets it up: WARP_OP_WARP_DOOR from node 0x0D)
    poke([(T + 0x10, struct.pack(">i", 4)), (syms["sSourceWarpNodeId"], struct.pack(">h", 0x0D)),
          (syms["sDelayedWarpTimer"], struct.pack(">h", 1)), (syms["sDelayedWarpOp"], struct.pack(">h", 3))])
    if not wait_for(lambda: area() == 1, 30):
        raise SystemExit("did not get into the temple")
    time.sleep(3)
    # the lodge: by the entry, looking east down the room; from the throne's end back west; up on the side
    sample(m, "lodge_in", -1040, 0, -500, 0x4000)
    sample(m, "lodge_back", 900, 0, 0, 0xC000)
    sample(m, "lodge_side", 0, 0, 600, 0x8000)
    for a, spots in ((2, [("party_in", -800, 0, 500, 0x4000), ("party_mid", 0, 0, -300, 0x0000), ("party_stage", 0, 0, 500, 0x8000)]),
                     (3, [("wing_in", -1700, 0, 0, 0x4000), ("wing_mid", 0, 0, 0, 0x4000), ("wing_end", 1500, 0, 0, 0xC000)]),
                     (4, [("stair_top", 0, 0, 1700, 0x8000), ("stair_mid", 0, -350, 0, 0x8000), ("stair_low", 0, -700, -1600, 0x0000)]),
                     (5, [("pit_in", 0, 0, 2000, 0x8000), ("pit_mid", 0, 0, 600, 0x8000), ("pit_side", 1200, 0, -400, 0xC000)])):
        if os.environ.get("E64_ARES_AREAS") and str(a) not in os.environ["E64_ARES_AREAS"].split(","):
            continue    # (E64_ARES_AREAS=2: only the party, ...)
        poke([(T + 0x60, struct.pack(">i", a << 8))])
        if not wait_for(lambda: area() == a, 30):
            print("did not reach area", a, flush=True)
            continue
        time.sleep(3)
        for sp in spots:
            sample(m, *sp)
        if a == 2 and "gTParty" in syms:
            # the masquerade's duel (e64t_party.c, gE64Temple.test bit 15: straight into it): all seven masked rigs
            # in the picture, the first couple at him, the wild lights; Mario among them
            # (in again from the lodge: a warp to the area Mario is in only moves him, its objects stay)
            poke([(T + 0x60, struct.pack(">i", 1 << 8))])
            wait_for(lambda: area() == 1, 30)
            time.sleep(2)
            poke([(T + 0x60, struct.pack(">i", (2 << 8) | (1 << 15)))])
            if wait_for(lambda: area() == 2 and rd(">i", syms["gTParty"]) == 3, 30):
                for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (-500, 200, 0x4000), (300, -300, 0xE000))):
                    sample(m, "party_fight%d" % k2, x, 0, z, yaw, settle=1.5)
                    for rep in range(int(os.environ.get("E64_ARES_REPEAT", "0") or 0)):
                        sample(m, "party_fight%d_%d" % (k2, rep + 1), x, 0, z, yaw, settle=0.3, keep=True)
                # (the same views with the guests not drawn, bit 16: what the fighters cost)
                poke([(T + 0x60, struct.pack(">i", (2 << 8) | (1 << 15) | (1 << 16)))])
                for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (-500, 200, 0x4000), (300, -300, 0xE000))):
                    sample(m, "party_bare%d" % k2, x, 0, z, yaw, settle=1.5)
                if os.environ.get("E64_ARES_PARTS") and "gE64DebugCam" in syms:
                    # (the room's cost by part: the bare views with one of the room's lists left out at a time
                    #  (gE64DebugCam.skipKinds bit k: e64t_main.c room_cull), all of them, and the culling off)
                    DC = syms["gE64DebugCam"]
                    views2 = [(0, 300, 0x8000), (-500, 200, 0x4000), (300, -300, 0xE000)]
                    want = [int(v) for v in os.environ.get("E64_ARES_PARTS").split(",")] if os.environ["E64_ARES_PARTS"] != "1" else [1]
                    for vk in want:
                        x, z, yaw = views2[vk]
                        for name, mask in [("cull_off", 1 << 31), ("all", 0xFFFFF)] + [("skip%02d" % k, 1 << k) for k in range(20)]:
                            poke([(DC + 0x20, struct.pack(">I", mask))])
                            sample(m, "v%d_%s" % (vk, name), x, 0, z, yaw, settle=1.2, secs=3.0)
                    poke([(DC + 0x20, struct.pack(">I", 0))])
                if os.environ.get("E64_ARES_FIX") and "sCam" in syms and "gE64DebugCam" in syms:
                    # (a held eye: each view's game camera frozen through the overlay's cinematic camera (e64t_main.c
                    #  sCam), the guests kept off Mario (bit 13); then the same picture without the room, without the
                    #  guests (bit 16), and without each group of the room's lists (gE64DebugCam.skipKinds): what costs)
                    DC, SC = syms["gE64DebugCam"], syms["sCam"]
                    groups = [("all", 0), ("noroom", 0xFFFFF), ("floor", 0x3), ("walls", 0xF8), ("stage", 0xF00),
                              ("dj", 0x1000), ("bar", 0x6000), ("tables", 0x8000), ("ceil", 0xF0000)]
                    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (-500, 200, 0x4000), (300, -300, 0xE000))):
                        poke([(T + 0x60, struct.pack(">i", (1 << 15) | (1 << 13)))])
                        place(x, 0, z, yaw)
                        time.sleep(2.0)
                        g = gdb()
                        lk = struct.unpack(">6f", g.read(syms["gLakituState"], 24))
                        g.detach()
                        foc, eye = lk[0:3], lk[3:6]
                        w = [(SC, struct.pack(">iii", 1, 0, 0))]
                        for off, v in ((0x0C, eye), (0x18, foc), (0x24, eye), (0x30, foc), (0x3C, eye), (0x48, foc)):
                            w.append((SC + off, struct.pack(">3f", *v)))
                        poke(w)
                        for name, mask in groups + [("noguest", -1)]:
                            poke([(DC + 0x20, struct.pack(">I", max(0, mask))),
                                  (T + 0x60, struct.pack(">i", (1 << 15) | (1 << 13) | ((1 << 16) if mask < 0 else 0)))])
                            sample(m, "fix%d_%s" % (k2, name), x, 0, z, yaw, settle=1.0, secs=3.0, keep=True)
                        poke([(DC + 0x20, struct.pack(">I", 0)), (SC, struct.pack(">i", 0))])
                if os.environ.get("E64_ARES_CLIPAB") and "gE64DebugCam" in syms:
                    # (A/B: the same views with SM64's own guard band, FRUSTRATIO_1 -- the rooms' E64_CLIP_RATIO off)
                    poke([(syms["gE64DebugCam"] + 0x24, struct.pack(">i", 1)), (T + 0x60, struct.pack(">i", (2 << 8) | (1 << 15)))])
                    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (-500, 200, 0x4000), (300, -300, 0xE000))):
                        sample(m, "party_clip1_%d" % k2, x, 0, z, yaw, settle=1.5)
                    poke([(syms["gE64DebugCam"] + 0x24, struct.pack(">i", 0))])
            poke([(T + 0x60, struct.pack(">i", 0))])
    if os.environ.get("E64_ARES_AREAS") and "5" not in os.environ["E64_ARES_AREAS"].split(","):
        raise SystemExit(0)     # (the pit's fight below needs the pit: E64_ARES_AREAS without 5 ends here)
    # the fight: wake the idol (Mario walks in close), then Mario near it while it attacks
    place(0, 0, 0, 0x8000)
    wait_for(lambda: rd(">i", T + 0x3C) >= 2, 30)      # (the intro: ~10.5 s)
    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (500, -400, 0xC000), (-600, -800, 0x4000))):
        sample(m, "pit_fight%d" % k2, x, 0, z, yaw, settle=1.5)
    # ... and the same without the lair's dressing (skeletons, cages, flesh: gE64Temple.test bit 12), its cost
    poke([(T + 0x60, struct.pack(">i", 0x1000))])
    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (500, -400, 0xC000), (-600, -800, 0x4000))):
        sample(m, "pit_bare%d" % k2, x, 0, z, yaw, settle=1.5)
    poke([(T + 0x60, struct.pack(">i", 0))])
    # (and with it again: the boss's state drifts as the fight runs on -- fight / bare / fight brackets it)
    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (500, -400, 0xC000), (-600, -800, 0x4000))):
        sample(m, "pit_again%d" % k2, x, 0, z, yaw, settle=1.5)
    # the last phase (gE64Temple.test bit 1): the darkest pit, the circle's heartbeat glow, double sweeps, fire rain;
    # sampled at once (the light still easing down: the colour sweeps run) and again after
    poke([(T + 0x60, struct.pack(">i", 2))])
    wait_for(lambda: rd(">i", T + 0x3C) >= 4, 10)
    for k2, (x, z, yaw) in enumerate(((0, 300, 0x8000), (500, -400, 0xC000), (-600, -800, 0x4000))):
        sample(m, "pit_p3_%d" % k2, x, 0, z, yaw, settle=0.5)
finally:
    m.close()
fps = [v["fps"] for v in views]
res = dict(rom=os.path.basename(rom), mean=round(sum(fps) / max(1, len(fps)), 1), min=min(fps) if fps else 0, views=views)
json.dump(res, open(out_json, "w"), indent=1)
print(json.dumps(res))
