#!/usr/bin/env python3
"""Earth 64's sound in the emulator (docs/knowledge/engineering/sound.md): the audio heap holds what it must and
the sounds really play.

   python3 tests/n64/emu/sound_check.py ROM [OUT]

- the sound player sequence (seq 0: every effect, 16 channels with Earth 64's six) and its 12 banks (00-0A and
  26_e64) sit in the audio heap's PERSISTENT pools (in a temporary pool the next music loads over them and every
  effect falls silent: the Shoggoth World hack's bug 2026-10-04), the notes and buffers fit their pool;
- standing in the city an ambience bed plays (a note on channel 13 or 14 with its envelope open);
- Mario jumps: the vanilla effects still sound (the action / voice banks' channels);
- in the nearest car: the engine's notes (channels 10, 11) open, the revs rise with the throttle, the tyres squeal
  in a drift, the horn sounds while C-up is held and stops after; getting out the engine stops;
- the sound's per-frame cost (E64Sound.ticks) stays small.
Writes OUT/result.json when OUT is given."""
import os
import sys
import json
import math
from e64lib import *

ROM = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
RESULTS = []
SFX_PLAYER = 2
SFX_BANKS = list(range(0x0B)) + [0x26]


def check(name, ok, info=""):
    RESULTS.append(dict(name=name, ok=bool(ok), info=info))
    print("%-4s %-62s %s" % ("PASS" if ok else "FAIL", name, info), flush=True)


def entries(h, sym):
    a = h.syms[sym]
    n = h.u32(a)
    pers = [(h.s32(a + 0x14 + 12 * i + 8), h.u32(a + 0x14 + 12 * i + 4)) for i in range(min(n, 32))]
    t = a + 0x194
    temp = [(h.s32(t + 0x14 + 12 * i + 8), h.u32(t + 0x14 + 12 * i + 4)) for i in range(2)]
    return pers, temp


def pool(h, sym):
    a = h.syms[sym]
    return h.u32(a + 4) - h.u32(a), h.u32(a + 8)


def loudness(h, chans_idx):
    """the loudest envelope (ADSR current, 0..32767) among the notes the sound player plays on these channels"""
    player = h.syms["gSequencePlayers"] + 0x140 * SFX_PLAYER
    chans = [h.u32(player + 0x2C + 4 * c) for c in chans_idx]
    notes, best = h.u32(h.syms["gNotes"]), 0
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        n = notes + 0xC0 * i
        layer = h.u32(n + 0x2C)
        if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) in chans:
            best = max(best, h.s16(n + 0x5A))
    return best


def snd(h):
    b = h.syms["gE64Sound"]
    return dict(rpm=h.f32(b), gear=h.s32(b + 4), engVol=h.f32(b + 12), squeal=h.f32(b + 0x14),
                bed=[h.f32(b + 0x18 + 4 * i) for i in range(5)], slots=[(h.u8(b + 0x2C + i) ^ 0x80) - 0x80 for i in range(2)],
                shots=h.s32(b + 0x38), ticks=h.u32(b + 0x48))


def get_in(h):
    gc = h.syms["gE64Car"]
    m = mario_pos(h)
    cars = objects(h, "bhvE64Car")
    cars.sort(key=lambda o: math.hypot(o["pos"][0] - m[0], o["pos"][2] - m[2]))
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
            yield from tap(h, B, 4, 4)
            for _ in range(60):
                yield 1
                if h.u32(gc) == c["addr"] and action(h) == 0x28830178:
                    return True
    return False


def script(h):
    yield from boot(h)
    yield 60
    sp, st = entries(h, "gSeqLoadedPool")
    bp, bt = entries(h, "gBankLoadedPool")
    check("the sound player (seq 0) in the persistent pool", 0 in [i for i, _ in sp],
          "persistent %s temporary %s" % (["%x:%d" % e for e in sp], ["%x:%d" % e for e in st]))
    missing = [b for b in SFX_BANKS if b not in [i for i, _ in bp]]
    check("its 12 banks (with 26_e64) persistent", not missing, "missing %s; persistent %s temporary %s" % (
        [hex(b) for b in missing], ["%x:%d" % e for e in bp], ["%x:%d" % e for e in bt]))
    used, size = pool(h, "gNotesAndBuffersPool")
    check("notes and buffers fit their pool", 0 < used <= size, "%d of %d, %d voices" % (
        used, size, h.s32(h.syms["gMaxSimultaneousNotes"])))
    # the ambience
    amb = 0
    for _ in range(90):
        yield 1
        amb = max(amb, loudness(h, (13, 14)))
    s = snd(h)
    check("an ambience bed plays in the city", amb > 3000 and max(s["slots"]) >= 0,
          "ADSR %d beds %s slots %s" % (amb, [round(v, 2) for v in s["bed"]], s["slots"]))
    # vanilla effects
    jump = 0
    for i in range(40):
        h.press(A if i < 4 else 0)
        yield 1
        jump = max(jump, loudness(h, (0, 2)))
    h.release()
    check("Mario's jump still sounds", jump > 10000, "ADSR %d" % jump)
    yield 30
    # the car
    if not (yield from get_in(h)):
        check("got into a car", False)
        return
    eng = 0
    for _ in range(50):
        yield 1
        eng = max(eng, loudness(h, (10, 11)))
    idle = snd(h)
    check("the engine starts (its notes open)", eng > 3000, "ADSR %d rpm %d" % (eng, idle["rpm"]))
    rpms, ticks = [], []
    for i in range(60):
        h.press(A)
        yield 1
        rpms.append(snd(h)["rpm"])
        ticks.append(snd(h)["ticks"])
    check("the revs rise with the throttle", max(rpms) > idle["rpm"] + 2500,
          "idle %d -> max %d, gear %d" % (idle["rpm"], max(rpms), snd(h)["gear"]))
    sq = 0
    for i in range(30):
        h.press(A | R, (80, 0))
        yield 1
        sq = max(sq, loudness(h, (12,)))
    h.release()
    check("the tyres squeal in a drift", sq > 3000, "ADSR %d squeal %.2f" % (sq, snd(h)["squeal"]))
    for i in range(30):
        h.press(B)
        yield 1
    horn = 0
    for i in range(20):
        h.press(U_CBUTTON)
        yield 1
        horn = max(horn, loudness(h, (15,)))
    h.release()
    for i in range(25):
        yield 1
    after = loudness(h, (15,))
    check("the horn sounds while held and stops", horn > 3000 and after < 1000, "held %d, after %d" % (horn, after))
    yield from tap(h, Z, 4, 80)
    left = loudness(h, (10, 11))
    check("out of the car the engine stops", left < 1000 and action(h) != 0x28830178, "ADSR %d" % left)
    mean = sum(ticks) / len(ticks)
    # Hallstatt in mupen (headless): mean ~12500 / max ~15500 ticks (267 / 331 us) on both the c2f4ad1 base and the
    # jet base (audit 2026-12-08): under 1 % of a 33 ms frame. The old 9375 limit came from a lighter scene.
    check("the sound's CPU time per frame is small", mean < 14000 and max(ticks) < 23440,
          "mean %d max %d ticks (%.0f / %.0f us)" % (mean, max(ticks), mean / 46.875, max(ticks) / 46.875))


h = Harness(ROM)
h.run(script, speed_limit=False)
h.stop()
if OUT:
    os.makedirs(OUT, exist_ok=True)
    json.dump(RESULTS, open(os.path.join(OUT, "result.json"), "w"), indent=1)
print("RESULT %d/%d passed" % (sum(r["ok"] for r in RESULTS), len(RESULTS)))
