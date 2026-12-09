#!/usr/bin/env python3
"""The draw distance on foot in the densest city (the regression of 2026-12-08: Manhattan midtown at the spawn drew
17-23 chunks, an empty plaza and no skyline -- the page cache held whatever came first and the view wants more than
it holds). Generates out/scenes/manhattan_midtown with this tree's base (tools/generate.mjs), stands Mario at the
spawn facing the four directions (150 frames each: the streaming settles) and checks the chunks drawn against
tests/base/spawn_baseline.json: no direction may draw less than 85 % of its baseline, nor all four together less
than 90 %, and no direction may miss more than 10 chunks near Mario that have no stand-in. --rebaseline writes the baseline from this run (after a change that rightly draws less; say why in the
commit).
usage: test_spawn.py ROM [OUTDIR] [--rebaseline]   (ROM: ignored, the test makes its own; E64_ROM: the USA ROM)"""
import json
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
import gencache
from e64lib import T

args = [a for a in sys.argv[1:] if not a.startswith("--")]
REBASE = "--rebaseline" in sys.argv
out = args[1] if len(args) > 1 else os.path.join(E.OUT, "tests", "spawn")
os.makedirs(out, exist_ok=True)
res = E.Result("spawn")
SCENE = os.path.join(E.OUT, "scenes", "manhattan_midtown")
BASELINE = os.path.join(E.HERE, "spawn_baseline.json")
USA = os.environ["E64_ROM"]
rom = os.path.join(E.OUT, "roms", "spawn_midtown.z64")
counts = {}


def script(h):
    yield from E.boot_to_map(h)
    b = h.syms["gE64"]
    hdr = h.u32(b)   # (the blob header in RAM: spawn x, y, z s16 at 0x24)
    sx, sy, sz = (h.s16(hdr + 0x24 + 2 * i) for i in range(3))
    for k, yaw in enumerate((0, 0x4000, 0x8000, 0xC000)):
        E.set_pos(h, sx, sy, sz)
        h.w16(h.syms["gMarioStates"] + T.Mario.FACE_YAW, yaw)
        yield 150
        st = E.e64_state(h)
        counts["dir%d" % k] = dict(drawn=st["chunksDrawn"], missing=st["chunksMissing"], near=st["chunksMissingNear"],
                                   cacheUsed=st["cacheUsed"], cacheSize=st["cacheSize"])
        h.screenshot(os.path.join(out, "spawn_dir%d.png" % k))
    h.stop()


if not os.path.isdir(SCENE):
    res.check("the scene is there (out/scenes/manhattan_midtown)", False, SCENE)
else:
    os.makedirs(os.path.dirname(rom), exist_ok=True)
    # (tools/generate.mjs --bps none --quiet; tests/base/gencache.py: once per distinct generator / base / scene)
    gen_ok, gen_err = gencache.rom(SCENE, rom, USA)
    if res.check("the city generates", gen_ok and os.path.exists(rom), gen_err):
        E.run(rom, script, watchdog=60)
        print("spawn", json.dumps(counts), flush=True)
        drawn = [counts.get("dir%d" % k, {}).get("drawn", 0) for k in range(4)]
        if REBASE:
            json.dump(dict(manhattan_midtown=dict(drawn=drawn, counts=counts)), open(BASELINE, "w"), indent=1)
            print("baseline written", BASELINE, drawn, flush=True)
        base = json.load(open(BASELINE))["manhattan_midtown"]["drawn"] if os.path.exists(BASELINE) else None
        if res.check("a baseline (tests/base/spawn_baseline.json)", base is not None, BASELINE):
            for k in range(4):
                res.check("direction %d draws at least 85 %% of its baseline" % k, drawn[k] >= 0.85 * base[k],
                          "%d (baseline %d), missing %d, near %d" % (drawn[k], base[k], counts["dir%d" % k]["missing"], counts["dir%d" % k]["near"]))
            res.check("all four together at least 90 % of the baseline", sum(drawn) >= 0.9 * sum(base), "%d (baseline %d)" % (sum(drawn), sum(base)))
            near = [counts["dir%d" % k]["near"] for k in range(4)]
            res.check("few holes near Mario (chunks within 4096 with no far version standing in, at most 10 a direction)",
                      max(near) <= 10, str(near))
print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
