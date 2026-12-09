#!/usr/bin/env python3
"""Seamless worlds: a rebase leaves the surfaces where they were and each surface block owes its shift
(docs/WORLD_STREAMING.md, surface_collision.h e64_pend). This checks that a block that still owes answers exactly as
a shifted one: right after a rebase Mario is put on a grid of points (on the roofs from high up, and low on the
ground) and his floor, ceiling and wall push (his move in x/z) are read; once every block has paid, the same points again. Both
passes must agree, and some probes of the first pass must have hit a block that still owed.
   python3 tests/n64/emu/world_pend.py out/roms/<world>.z64 out/worldtest/<name>"""
import os
import sys
import json
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
res = dict(problems=[])
SURF = 0x30  # sizeof(struct Surface)
BLOCK = 256


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


def ws(h):
    b = h.syms["gE64World"]
    return dict(fi=h.s32(b + 4), fj=h.s32(b + 8), cx=h.f32(b + 0xC), cz=h.f32(b + 0x10), rebases=h.s32(b + 0x14))


def owes(h, surf):
    """the block of a world surface still owes its shift"""
    lo, nbytes = h.u32(h.syms["gE64PendLo"]), h.u32(h.syms["gE64PendBytes"])
    if surf == 0 or nbytes == 0 or not (lo <= surf < lo + nbytes):
        return False
    b = (surf - lo) // (SURF * BLOCK)
    pend = h.u32(h.syms["gE64Pend"])
    return h.s32(pend + 8 * b) != 0 or h.s32(pend + 8 * b + 4) != 0


def probe(h, pts, hold=False):
    """hold: col_service kept cleaning (sDirtyNext 0): nothing is built and no block pays its shift meanwhile"""
    out = []
    ms = h.syms["gMarioStates"]
    for (x, y, z) in pts:
        set_mario_pos(h, x, y, z)
        for i in range(3):
            h.wf32(ms + Mario.VEL + 4 * i, 0.0)
        h.wf32(ms + Mario.FORWARD_VEL, 0.0)
        if hold:
            h.w32(h.syms["sDirtyNext"], 0)
        yield 1
        p = mario_pos(h)
        fl, wall, ceil = h.u32(ms + 0x68), h.u32(ms + 0x60), h.u32(ms + 0x64)
        # (a wall push shows as a move in x/z: his velocity was 0. m->wall itself is no measure: an air step keeps
        # only its last quarter step's wall, and not at all when the upper check misses and the lower one hits)
        out.append(dict(at=[x, y, z], floor=round(floor_height(h), 1), ceil=round(h.f32(ms + 0x6C), 1),
                        x=round(p[0], 1), z=round(p[2], 1), pushed=abs(p[0] - x) > 0.5 or abs(p[2] - z) > 0.5,
                        owed=owes(h, fl) or owes(h, wall) or owes(h, ceil)))
    return out


def script(h):
    yield from boot(h)
    yield 30
    ground = floor_height(h)
    # glide east until one rebase
    s0 = ws(h)
    for f in range(400):
        x, y, z = mario_pos(h)
        set_mario_pos(h, x + 80, 9000, z)
        yield 1
        if ws(h)["rebases"] != s0["rebases"]:
            break
    s = ws(h)
    pend0 = h.u32(h.syms["gE64PendBytes"])
    res["rebase"] = dict(region=[s["fi"], s["fj"]], pendBytes=pend0)
    if pend0 == 0:
        problem("after the rebase nothing owes a shift (gE64PendBytes 0)")
    # the grid: the frame's middle region and into the kept neighbours, high (roofs) and low (streets, walls,
    # ceilings); not east of x 2600: the column that comes in there is held unloaded, and its big triangles (assigned
    # to a region by their box centre) reach up to 4096 units over the border
    pts = []
    for dz in (-4800, -2400, 0, 2400, 4800):
        for dx in (-4800, -2400, 0, 1300, 2600):
            pts.append((dx + 37, 9000, dz + 53))
            pts.append((dx + 37, ground + 120, dz + 53))
    # and two dense lines low down: some land within a wall's radius (pushes)
    for zl in (53, 1517):
        for x in range(-4000, 2600, 60):
            pts.append((x + 11, ground + 60, zl))
    first = yield from probe(h, pts, hold=True)
    # wait until every block has paid (the loads first, then the shifts)
    for f in range(900):
        yield 1
        if h.u32(h.syms["gE64PendBytes"]) == 0:
            break
    res["paidAfterFrames"] = f
    if h.u32(h.syms["gE64PendBytes"]) != 0:
        problem("the shifts were not paid off in 900 frames")
    if ws(h)["rebases"] != s["rebases"]:
        problem("another rebase happened during the check")
    second = yield from probe(h, pts)
    owed = sum(1 for a in first if a["owed"])
    diff = []
    for a, b in zip(first, second):
        if abs(a["floor"] - b["floor"]) > 0.5 or abs(a["ceil"] - b["ceil"]) > 0.5 or abs(a["x"] - b["x"]) > 0.5 \
                or abs(a["z"] - b["z"]) > 0.5:
            diff.append(dict(owedPass=a, paidPass=b))
    res.update(probes=len(pts), owedProbes=owed, walls=sum(1 for b in second if b["pushed"]), differ=diff)
    print("probes", len(pts), "hit an owing block", owed, "walls", res["walls"], "differ", len(diff),
          "paid after", res["paidAfterFrames"], "frames", flush=True)
    for d in diff[:5]:
        print("  ", d, flush=True)
    if res["walls"] < 5:
        problem("only %d probes were pushed by a wall" % res["walls"])
    if owed < 10:
        problem("only %d probes hit a block that still owed" % owed)
    if diff:
        problem("%d probes differ between a block that owes and one that paid" % len(diff))
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
json.dump(res, open(os.path.join(OUT, "result.json"), "w"), indent=1)
print("problems:", len(res["problems"]), flush=True)
