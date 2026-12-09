#!/usr/bin/env python3
"""The people's regional dress (life.md "Looks"; Dec 9 2026: pedestrians that fit each country):
for each kind of place (e64.h E64Life.garb: 1 Japan, 2 Alpine, 3 Gulf, 4 South Asia, 5 Africa, 6 Scotland) the test
map's townspeople (make_test_blob.py --life --looks FOLK,GARB) are lined up in front of Mario, facing the camera:
  - some of the adults wear the place's dress (Person.garb, the right kinds for the place), no kid does;
  - a nowhere-in-particular place (garb 0) has nobody in regional dress;
  - the game runs on; a screenshot per place (OUTDIR/garb_N.png) for the eye;
  - a census of 3000 looks rolled there (gE64Life.req 6): the immune looks (life.md "The immune looks") only where they
    belong and in their share -- the Gulf's (3) women ~30% in an abaya, Israel's (10) men ~15% and New York's (11) ~3%
    in a black hat (or 1 in 4 a kippa), never a kid, never a woman in the hat or a man in the abaya, nobody else immune.
usage: test_garb.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else os.path.join(E.OUT, "tests", "garb")
os.makedirs(out, exist_ok=True)
res = E.Result("garb")
P_STAND, P_DEAD = 2, 8
# e64_life.c GARB_*: what each place's people may wear
KINDS = {0: set(), 1: {1}, 2: {2, 3}, 3: {4, 14}, 4: {5, 6}, 5: {7, 8}, 6: {9}, 10: {12, 13}, 11: {12, 13}}
NAMES = {0: "none", 1: "kimono", 2: "lederhosen", 3: "dirndl", 4: "thobe", 5: "sari", 6: "kurta", 7: "wax print",
         8: "wrapper", 9: "kilt", 12: "black hat", 13: "kippa", 14: "abaya"}
FOLK = {0: 0, 1: 4, 2: 1, 3: 7, 4: 5, 5: 8, 6: 1, 10: 11, 11: 2}
RARE = {10, 11}     # (the black hats are few: a crowd of 18 may have none; the census counts them)
# the immune looks' shares (e64_life.c IMMUNE_*): place -> (of whom, which looks, low, high percent)
IMMUNE = {3: ("women", (14,), 24, 36), 10: ("men", (12, 13), 11, 19), 11: ("men", (12, 13), 1.6, 4.6)}
MS_POS, MS_FACE = 0x3C, 0x2E


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), garb=h.u8(a + 22), immune=h.u8(a + 23)))
    return outp


def line_up(h, ps):
    """the people in two rows 520-700 in front of Mario, turned to the camera"""
    ms = h.syms["gMarioStates"]
    mx, mz = h.f32(ms + MS_POS), h.f32(ms + MS_POS + 8)
    yaw = h.s16(ms + MS_FACE) / 32768 * math.pi
    fx, fz, rx, rz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
    face = (h.s16(ms + MS_FACE) + 0x8000) & 0xFFFF
    for i, p in enumerate(ps[:14]):
        row, col = divmod(i, 7)
        d, s = 520 + 180 * row, (col - 3) * 95 + 45 * row
        a = p["a"]
        h.w8(a, P_STAND)
        h.w8(a + 7, 0)
        h.w16(a + 16, face)
        h.w16(a + 18, 30000)
        h.wf32(a + 24, mx + fx * d + rx * s)
        h.wf32(a + 32, mz + fz * d + rz * s)
        h.wf32(a + 28, 0.0)
        h.wf32(a + 56, 0.0)
        h.wf32(a + 60, 0.0)
        h.wf32(a + 104, 0.0)
        h.wf32(a + 108, 0.0)


def make_script(g):
    def script(h):
        yield from E.boot_to_map(h, None, res)
        yield 60
        ps = people(h)
        adults = [p for p in ps if not p["kid"]]
        dressed = [p for p in ps if p["garb"]]
        kinds = {p["garb"] for p in dressed}
        res.check("place %d: townspeople" % g, len(adults) >= 6, "%d people, %d adults" % (len(ps), len(adults)))
        if g:
            res.check("place %d: some adults in the place's dress" % g, (len(dressed) >= 1 or g in RARE) and kinds <= KINDS[g],
                      "%d of %d: %s" % (len(dressed), len(ps), ", ".join(sorted(NAMES.get(k, str(k)) for k in kinds))))
        else:
            res.check("place 0: nobody in regional dress", not dressed, "%d dressed" % len(dressed))
        res.check("place %d: no kid in regional dress" % g, not [p for p in dressed if p["kid"]], "")
        res.check("place %d: the immune are the immune looks" % g,
                  all(bool(p["immune"]) == (p["garb"] in (12, 13, 14)) for p in ps), "")
        # the census: 3000 looks rolled as this place rolls them
        b = h.syms["gE64Life"]
        h.w32(b + 0xC4, 3000)
        h.w32(b + 0x9C, 6)
        for _ in range(20):
            yield 1
            if h.s32(b + 0x9C) == 0:
                break
        men, women, kids = (h.f32(b + 0xA0 + 4 * i) for i in range(3))
        hats, kippas, abayas = (h.f32(b + 0xAC + 4 * i) for i in range(3))
        ikids, wrong, other = (h.f32(b + 0xCC + 4 * i) for i in range(3))
        info = "men %d women %d kids %d: hats %d kippas %d abayas %d (immune kids %d, mismatched %d, other dress %d)" % (
            men, women, kids, hats, kippas, abayas, ikids, wrong, other)
        res.check("place %d: census ran" % g, men + women + kids == 3000, info)
        res.check("place %d: census: never an immune kid, immune always one of the looks" % g, ikids == 0 and wrong == 0, info)
        if g in IMMUNE:
            who, looks, lo, hi = IMMUNE[g]
            n = sum((hats, kippas, abayas)[k - 12] for k in looks)
            share = 100.0 * n / max(1.0, men if who == "men" else women)
            res.check("place %d: census: %.1f%% of the %s in the immune look (%g-%g)" % (g, share, who, lo, hi),
                      lo <= share <= hi and hats + kippas + abayas == n, info)
            if g in (10, 11):
                res.check("place %d: census: about 1 in 4 a kippa" % g, 0.12 <= kippas / max(1.0, n) <= 0.40, info)
                res.check("place %d: census: no regional dress besides" % g, other == 0, info)
        else:
            res.check("place %d: census: no immune look here" % g, hats + kippas + abayas == 0, info)
        # the dressed first, then the rest
        line_up(h, dressed + [p for p in adults if not p["garb"]])
        yield 20
        h.screenshot(os.path.join(out, "garb_%d.png" % g))
        yield 30
        res.check("place %d: runs on" % g, E.in_level(h), "")
    return script


if "--place" in sys.argv:
    # (one place: the harness runs one emulator a process)
    g = int(sys.argv[sys.argv.index("--place") + 1])
    life_rom = os.path.join(out, "e64_test_garb%d.z64" % g)
    subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life", "--looks",
                           "%d,%d" % (FOLK[g], g)], stdout=subprocess.DEVNULL)
    E.run(life_rom, make_script(g), save_dir=os.path.join(out, "save%d" % g))
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
fails = []
for g in sorted(KINDS):
    r = subprocess.run([sys.executable, os.path.abspath(__file__), rom, out, "--place", str(g)], capture_output=True, text=True)
    for line in r.stdout.splitlines():
        if line.startswith(("PASS", "FAIL")):
            print(line, flush=True)
    if r.returncode:
        fails.append(g)
print("RESULT", "FAIL" if fails else "PASS")
sys.exit(1 if fails else 0)
