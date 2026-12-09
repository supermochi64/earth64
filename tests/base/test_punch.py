#!/usr/bin/env python3
"""Mario's punches on the townspeople (docs/knowledge/engineering/life.md "The punch", sound.md "The punch",
voices.md "The townspeople"): the test map with people (make_test_blob.py --life), a person put in front of Mario.
  A  a punch at nobody: no punch sound, no hitstop
  B  a jab lands: our punch sample (bank 26_e64's punch_jab) sounds on channel 15, the person cries out in their
     own voice (a pain cry, one of the four voices' samples) on a voice channel, Mario holds 3 frames (hitstop) and
     the one hit holds too, then the knockback; the white burst and the camera's jolt (fistHits)
  B3 the real combo, B mashed: jab, second punch, kick each land once (their three sounds) and the kick knocks a
     fresh adult down (hp 1 left: a knock-down blow never kills someone standing)
  C  the combo's kick on a fresh person knocks them down (P_DOWN, a long cry), they get up and run (P_FLEE) with hp left
  D  the last punch on someone hurt kills them: the long cry
  E  positional: a cry to the camera's right pans right, to its left pans left; a far one is quieter
  F  the fleeing crowd's screams: never two at once, a cooldown between them, two voices at most
  G  Mario's own voice and his jump still sound; seq 0 and its banks stay in the persistent pools
Shots: OUTDIR/*.png. usage: test_punch.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "punch")
os.makedirs(out, exist_ok=True)
res = E.Result("punch")
HERE = os.path.dirname(os.path.abspath(__file__))
SFX = 2
CH_FX, CH_V = 15, (10, 11)
BANK = 0x26
SND_PUNCH, SND_PEOPLE, CRIES = 24, 27, 6
OW, UGH, AGH, DOWN, SCREAM, HELP = range(6)
P_STAND, P_HURT, P_FLEE, P_DEAD, P_DOWN = 2, 6, 7, 8, 9
SIZE = 168
ACT_PUNCHING, ACT_DIVE = 0x00800380, 0x0188088A

# (the life ROM: this ROM's base with the test map and its townspeople)
life_rom = os.path.join(out, "e64_test_life.z64")
subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life"],
                      stdout=subprocess.DEVNULL)


# ---------------------------------------------------------------------------------------------- state
def snd(h):
    b = h.syms["gE64Sound"]
    return dict(punches=h.s32(b + 0x50), lastPunch=h.s32(b + 0x54), cries=h.s32(b + 0x58), screams=h.s32(b + 0x5C),
                refused=h.s32(b + 0x60), lastCry=h.s32(b + 0x64), maxVoices=h.s32(b + 0x68),
                vsnd=[h.u8(b + 0x6C) - (256 if h.u8(b + 0x6C) > 127 else 0), h.u8(b + 0x6D) - (256 if h.u8(b + 0x6D) > 127 else 0)],
                vvol=[h.f32(b + 0x74), h.f32(b + 0x78)], vpan=[h.f32(b + 0x7C), h.f32(b + 0x80)])


def life(h):
    b = h.syms["gE64Life"]
    return dict(hits=h.s32(b + 0x88), kills=h.s32(b + 0x8C), fleeing=h.s32(b + 0x94), blows=h.s32(b + 0xD8),
                downs=h.s32(b + 0xDC), cries=h.s32(b + 0xE0))


def weap(h):
    b = h.syms["gE64Weapons"]
    return dict(punches=h.s32(b + 0x60), fistHits=h.s32(b + 0x150), stops=h.s32(b + 0x154))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28),
                             z=h.f32(a + 32), hp=h.u8(a + 116), voice=h.u8(a + 166)))
    return outp


def person(h, k):
    return [p for p in people(h) if p["k"] == k][0]


def place(h, p, x, z, hp=3):
    """a person standing still at (x, z), facing Mario, full of life (or hp)"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)                       # holdPose
    h.w16(a + 18, 30000)                 # timer: they stay
    h.wf32(a + 24, x)
    h.wf32(a + 32, z)
    h.wf32(a + 28, 0.0)
    h.wf32(a + 104, 0.0)                 # gy
    h.wf32(a + 108, 0.0)                 # refY
    h.w8(a + 116, hp)
    h.w8(a + 117, 0)                     # hitCool
    h.w8(a + 118, 1)                     # noWay: no path to wander off on
    h.wf32(a + 124, 0.0)
    h.wf32(a + 128, 0.0)
    h.wf32(a + 56, 0.0)
    h.wf32(a + 60, 0.0)


def park_others(h, keep):
    """everyone else far off to the side (out of the punches' way)"""
    for i, p in enumerate(people(h)):
        if p["k"] not in keep and p["mode"] not in (P_DEAD,):
            place(h, p, -2500.0 - 150 * i, -2500.0)


def notes(h, ch):
    """the enabled notes on a sound-player channel: (bankId, sound ptr, ADSR current)"""
    player = h.syms["gSequencePlayers"] + 0x140 * SFX
    chan = h.u32(player + 0x2C + 4 * ch)
    ns, got = h.u32(h.syms["gNotes"]), []
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        n = ns + 0xC0 * i
        layer = h.u32(n + 0x2C)
        if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) == chan:
            got.append((h.u8(n + 7), h.u32(n + 0x24), h.s16(n + 0x5A)))
    return got


def inst_sound(h, i):
    ctl = h.u32(h.syms["gCtlEntries"]) + 12 * BANK
    return h.u32(h.u32(ctl + 4) + 4 * i) + 0x10      # &inst->normalNotesSound


def pools(h, sym):
    a = h.syms[sym]
    n = h.u32(a)
    return [h.s32(a + 0x14 + 12 * i + 8) for i in range(min(n, 32))]


def mario_xz(h):
    x, y, z = E.pos(h)
    return x, y, z


def face(h, yaw):
    h.w16(h.syms["gMarioStates"] + T.Mario.FACE_YAW, yaw & 0xFFFF)
    h.w16(h.syms["gMarioStates"] + 0x24, yaw & 0xFFFF)


def watch(h, frames, chans, want=None):
    """frames: per frame the notes on chans; -> {ch: set((bank, sound))}, loudest ADSR per ch"""
    seen = {c: set() for c in chans}
    loud = {c: 0 for c in chans}
    for _ in range(frames):
        yield 1
        for c in chans:
            for b, s, a in notes(h, c):
                seen[c].add((b, s))
                loud[c] = max(loud[c], a)
    return seen, loud


def fresh(h, exclude=()):
    """an adult, living, not dead / down, not in exclude"""
    for p in people(h):
        if not p["kid"] and p["mode"] not in (P_DEAD, P_DOWN) and p["k"] not in exclude:
            return p
    return None


# ---------------------------------------------------------------------------------------------- the script
def script(h):
    yield from E.boot_to_map(h)
    yield 60
    ps = [p for p in people(h) if not p["kid"]]
    res.check("the test map has townspeople (an adult or more)", len(ps) >= 3, "%d people, %d adults" % (len(people(h)), len(ps)))
    if len(ps) < 3:
        return
    voices = sorted(set(p["voice"] for p in people(h)))
    res.check("their voices are the four (0..3)", all(0 <= v < 4 for v in voices), str(voices))
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)                      # (facing -z: the camera behind him, +x on screen right)
    yield 4

    # A: a punch at nobody
    park_others(h, ())
    yield 3
    s0, w0 = snd(h), weap(h)
    seen, loud = yield from watch(h, 0, [CH_FX])
    yield from T.tap(h, H.B, 3, 0)
    seen, loud = yield from watch(h, 24, [CH_FX])
    punch_snds = {inst_sound(h, SND_PUNCH + i) for i in range(3)}
    s1, w1 = snd(h), weap(h)
    res.check("A: a punch at nobody: no punch sound, no hitstop",
              w1["punches"] > w0["punches"] and s1["punches"] == s0["punches"] and w1["stops"] == w0["stops"]
              and not any((BANK, x) in seen[CH_FX] for x in punch_snds),
              "punches out %d, sounds %d, stops %d" % (w1["punches"] - w0["punches"], s1["punches"] - s0["punches"], w1["stops"] - w0["stops"]))
    yield 30

    # B: a jab on someone
    t = fresh(h)
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)
    park_others(h, (t["k"],))
    place(h, t, mx, mz - 110.0)
    yield 3
    s0, l0, w0 = snd(h), life(h), weap(h)
    anim = h.syms["gMarioStates"] + 0x88
    h.press(H.B)
    hit_frame, xs, first_cry = None, [], None
    for f in range(30):
        yield 1
        if f == 2:
            h.release()
        p = person(h, t["k"])
        xs.append((p["x"], p["z"]))
        s = snd(h)
        if first_cry is None and s["cries"] > s0["cries"]:
            first_cry = s["lastCry"]
        if hit_frame is None and life(h)["blows"] > l0["blows"]:
            hit_frame = f
            h.screenshot(os.path.join(out, "B_jab_hit.png"))
    l1, w1, s1 = life(h), weap(h), snd(h)
    p = person(h, t["k"])
    res.check("B: the jab lands (a hit, a blow, hp 3 -> 2, hurt)", l1["hits"] == l0["hits"] + 1 and l1["blows"] == l0["blows"] + 1
              and p["hp"] == 2 and p["mode"] in (P_HURT, P_FLEE), "hits +%d blows +%d hp %d mode %d" %
              (l1["hits"] - l0["hits"], l1["blows"] - l0["blows"], p["hp"], p["mode"]))
    res.check("B: the punch sound (jab) played", s1["punches"] == s0["punches"] + 1 and s1["lastPunch"] == SND_PUNCH + 0,
              "punch sounds +%d last %d" % (s1["punches"] - s0["punches"], s1["lastPunch"]))
    res.check("B: hitstop: Mario held 3 frames, the burst and the jolt", w1["stops"] - w0["stops"] == 3 and w1["fistHits"] == w0["fistHits"] + 1,
              "stops %d fistHits +%d" % (w1["stops"] - w0["stops"], w1["fistHits"] - w0["fistHits"]))
    if hit_frame is not None and hit_frame + 4 < len(xs):
        x0, z0 = xs[hit_frame]
        held = all(math.hypot(x - x0, z - z0) < 0.01 for x, z in xs[hit_frame:hit_frame + 3])
        moved = math.hypot(xs[-1][0] - x0, xs[-1][1] - z0)
        res.check("B: the one hit holds still through the hitstop, then is knocked back (40+ units)", held and moved > 40,
                  "held %s, then %.0f units" % (held, moved))
    cry = (first_cry if first_cry is not None else -100) - SND_PEOPLE
    res.check("B: they cry out in their own voice (a pain cry)", s1["cries"] > s0["cries"] and cry // CRIES == t["voice"]
              and cry % CRIES in (OW, UGH, AGH), "cries +%d last voice %d cry %d (theirs %d)" %
              (s1["cries"] - s0["cries"], cry // CRIES, cry % CRIES, t["voice"]))
    yield 40

    # B2: the sounds themselves (the notes the player opens): the punch on 15, a cry on 10 / 11
    t = fresh(h, (t["k"],))
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)
    park_others(h, (t["k"],))
    place(h, t, mx, mz - 110.0)
    yield 3
    s0 = snd(h)
    h.press(H.B)
    seen = {c: set() for c in (CH_FX,) + CH_V}
    loud = {c: 0 for c in seen}
    for f in range(20):
        yield 1
        if f == 2:
            h.release()
        for c in seen:
            for b, sp, a in notes(h, c):
                seen[c].add((b, sp))
                loud[c] = max(loud[c], a)
    s1 = snd(h)
    want = (BANK, inst_sound(h, SND_PUNCH + 0))
    res.check("B2: channel 15 plays our punch_jab sample, and it sounds", want in seen[CH_FX] and loud[CH_FX] > 6000,
              "%s ADSR %d" % (sorted("%x:%08x" % v for v in seen[CH_FX]), loud[CH_FX]))
    cry_snd = (BANK, inst_sound(h, s1["lastCry"])) if s1["cries"] > s0["cries"] else None
    vs = seen[CH_V[0]] | seen[CH_V[1]]
    res.check("B2: a voice channel plays the cry's sample, and it sounds", cry_snd in vs and max(loud[c] for c in CH_V) > 6000,
              "cry %s seen %s ADSR %d" % (cry_snd and "%x:%08x" % cry_snd, sorted("%x:%08x" % v for v in vs), max(loud[c] for c in CH_V)))
    yield 60

    # B3: the real combo, B mashed (jab, second punch, kick): every blow lands once -- no cooldown eats the second
    # punch, the hitstop keeps the combo's input windows -- and the kick knocks them down (a fresh adult, hp 3: the
    # third blow knocks down, it does not kill)
    # (three rhythms: a B press in a punch's fast tail moves actionArg on before the next frame -- the tail of the
    # second punch once counted as a blow of its own and killed them before the kick)
    for period in (9, 6, 12):     # (B pressed every `period` frames for 40 frames)
        t = fresh(h, (t["k"],))
        mx, my, mz = mario_xz(h)
        face(h, 0x8000)
        park_others(h, (t["k"],))
        place(h, t, mx, mz - 100.0, hp=3)
        yield 3
        l0, s0 = life(h), snd(h)
        blows, last = [], None
        for f in range(60):
            h.press(H.B if f % period < 2 and f < 40 else 0)      # (mashed: SM64 drops a press before the fast tail)
            yield 1
            s = snd(h)
            if s["punches"] != (last or s0)["punches"]:
                blows.append(s["lastPunch"] - SND_PUNCH)
            last = s
        h.release()
        l1, p = life(h), person(h, t["k"])
        res.check("B3: B every %d frames: the combo lands all three blows, one hit each (jab, punch, kick), and knocks "
                  "them down" % period,
                  l1["blows"] - l0["blows"] == 3 and l1["hits"] - l0["hits"] == 3 and blows == [0, 1, 2]
                  and p["mode"] == P_DOWN and p["hp"] == 1, "blows +%d hits +%d sounds %s mode %d hp %d" %
                  (l1["blows"] - l0["blows"], l1["hits"] - l0["hits"], blows, p["mode"], p["hp"]))
        yield 150

    # C: a jump kick knocks someone down; they get up and run
    t = fresh(h, ())
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)
    park_others(h, (t["k"],))
    place(h, t, mx, mz - 115.0)
    yield 3
    l0, s0 = life(h), snd(h)
    # (the combo's third blow: a kick -- poked straight in: ACT_PUNCHING at its kick, actionArg 6. A jump kick from
    # standing goes over a person's head: Mario's feet are 190 up when it lands)
    ms = h.syms["gMarioStates"]
    acts = []
    h.w32(ms + 0x0C, ACT_PUNCHING)
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)
    h.w32(ms + 0x1C, 6)
    modes, down_cry = [], False
    for f in range(150):
        yield 1
        if f < 12:
            acts.append("%x" % (E.action(h) & 0x1FF))
            if os.environ.get("PUNCH_DEBUG"):
                pp = person(h, t["k"])
                print("dbg f%d act %x arg %d flags %08x mario %s person %.0f %.0f %.0f mode %d" % (f, E.action(h), h.u32(ms + 0x1C),
                      h.u32(ms + 4), ["%.0f" % v for v in E.pos(h)], pp["x"], pp["y"], pp["z"], pp["mode"]))
        p = person(h, t["k"])
        modes.append(p["mode"])
        s = snd(h)
        down_cry |= s["cries"] > s0["cries"] and (s["lastCry"] - SND_PEOPLE) == t["voice"] * CRIES + DOWN
        if f == 20:
            h.screenshot(os.path.join(out, "C_down.png"))
        if f == 62:
            h.screenshot(os.path.join(out, "C_dazed.png"))
    l1, s1 = life(h), snd(h)
    p = person(h, t["k"])
    down_frames = sum(1 for m in modes if m == P_DOWN)
    res.check("C: the combo's kick knocks them down (P_DOWN, the kick's sound, the long cry)",
              l1["downs"] == l0["downs"] + 1 and P_DOWN in modes and s1["lastPunch"] == SND_PUNCH + 2 and down_cry,
              "downs +%d last punch %d cries +%d (actions %s)" % (l1["downs"] - l0["downs"], s1["lastPunch"], s1["cries"] - s0["cries"], " ".join(sorted(set(acts)))))
    res.check("C: up again after ~1.5-3 s, then running, still alive", 40 <= down_frames <= 90 and P_FLEE in modes[down_frames:]
              and p["hp"] == 2, "down %d frames, then %s, hp %d" % (down_frames, sorted(set(modes[down_frames:])), p["hp"]))
    yield 20

    # C2: a dive into someone knocks them down too
    t = fresh(h, ())
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)
    park_others(h, (t["k"],))
    place(h, t, mx, mz - 260.0)
    yield 3
    l0, s0 = life(h), snd(h)
    h.wf32(ms + 0x54, 40.0)                       # forwardVel
    h.wf32(ms + 0x4C, 8.0)                        # vel y
    h.wf32(ms + 0x48, 0.0)
    h.wf32(ms + 0x50, -40.0)                      # vel z (facing -z)
    h.w32(ms + 0x0C, ACT_DIVE)
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)
    modes = []
    for f in range(40):
        yield 1
        modes.append(person(h, t["k"])["mode"])
    l1, s1 = life(h), snd(h)
    res.check("C2: a dive into someone knocks them down (the kick's sound)", l1["downs"] == l0["downs"] + 1 and P_DOWN in modes
              and s1["lastPunch"] == SND_PUNCH + 2, "downs +%d modes %s last punch %d" % (l1["downs"] - l0["downs"], sorted(set(modes)), s1["lastPunch"]))
    yield 120

    # D: the last punch kills: the long cry
    t = fresh(h, ())
    mx, my, mz = mario_xz(h)
    face(h, 0x8000)
    park_others(h, (t["k"],))
    place(h, t, mx, mz - 110.0, hp=1)
    yield 3
    l0, s0 = life(h), snd(h)
    yield from T.tap(h, H.B, 3, 20)
    l1, s1 = life(h), snd(h)
    res.check("D: a punch on the last hp kills (P_DEAD) with the long cry", l1["kills"] == l0["kills"] + 1
              and person(h, t["k"])["mode"] == P_DEAD and (s1["lastCry"] - SND_PEOPLE) % CRIES in (DOWN, SCREAM, HELP),
              "kills +%d mode %d last cry %d" % (l1["kills"] - l0["kills"], person(h, t["k"])["mode"], (s1["lastCry"] - SND_PEOPLE) % CRIES))
    h.screenshot(os.path.join(out, "D_dead.png"))
    yield 200                           # (the crowd calms down, the voices end)

    # E: positional (the test hook's punch: no blow of Mario's, a cry all the same)
    pans = {}
    for side, dx in (("right", 380.0), ("left", -380.0), ("far", 0.0)):
        t = fresh(h, ())
        if t is None:
            break
        mx, my, mz = mario_xz(h)
        park_others(h, (t["k"],))
        x, z = mx + dx, (mz - 2400.0 if side == "far" else mz - 60.0)
        place(h, t, x, z)
        yield 100
        b = h.syms["gE64Life"]
        for i, v in enumerate((x, 80.0, z)):
            h.wf32(b + 0xA0 + 4 * i, v)
        h.wf32(b + 0xB8, 60.0)
        h.w32(b + 0xC0, 0)
        h.w32(b + 0xC4, 3)
        s0 = snd(h)
        h.w32(b + 0x9C, 1)
        yield 3
        s1 = snd(h)
        k = [i for i in range(2) if s1["vsnd"][i] >= 0 and s1["vsnd"][i] == s1["lastCry"]]
        pans[side] = (s1["vpan"][k[0]], s1["vvol"][k[0]]) if k and s1["cries"] > s0["cries"] else None
        yield 10
    ok = all(pans.get(k) for k in ("right", "left", "far"))
    res.check("E: positional: right pans right, left pans left, the far one quieter",
              ok and pans["right"][0] > 0.6 and pans["left"][0] < 0.4 and pans["far"][1] < 0.6 * max(pans["right"][1], pans["left"][1]),
              " ".join("%s pan %.2f vol %.2f" % (k, v[0], v[1]) if v else "%s none" % k for k, v in pans.items()))
    yield 200

    # F: a crowd running: screams one at a time, a cooldown, two voices at most
    s0 = snd(h)
    mx, my, mz = mario_xz(h)
    for i, p in enumerate([p for p in people(h) if p["mode"] != P_DEAD][:8]):
        place(h, p, mx - 400 + 110 * i, mz - 500.0)
    yield 3
    b = h.syms["gE64Life"]
    for i, v in enumerate((mx, 3000.0, mz - 300.0)):           # (a shot into the sky beside them: they run)
        h.wf32(b + 0xA0 + 4 * i, v)
    for i, v in enumerate((0.0, 1.0, 0.0)):
        h.wf32(b + 0xAC + 4 * i, v)
    h.wf32(b + 0xB8, 100.0)
    h.wf32(b + 0xBC, 5.0)
    h.w32(b + 0xC4, 2)
    h.w32(b + 0x9C, 2)
    starts, two_screams, prev = [], 0, snd(h)
    for f in range(240):
        yield 1
        s = snd(h)
        if s["screams"] > prev["screams"]:
            starts.append(f)
        scream_ch = sum(1 for v in s["vsnd"] if v >= 0 and (v - SND_PEOPLE) % CRIES in (SCREAM, HELP))
        two_screams += scream_ch > 1
        prev = s
        if f == 30:
            h.screenshot(os.path.join(out, "F_crowd.png"))
    s1 = snd(h)
    gaps = [b - a for a, b in zip(starts, starts[1:])]
    res.check("F: the crowd screams (1+), never two screams at once, 36+ frames between", len(starts) >= 1 and two_screams == 0
              and all(g >= 36 for g in gaps), "screams at %s, two at once %d frames, refused %d" % (starts, two_screams, s1["refused"] - s0["refused"]))
    res.check("F: two voices at most", s1["maxVoices"] <= 2, str(s1["maxVoices"]))
    yield 120

    # G: Mario's own voice and jump still sound; the sound player and its banks are persistent
    seen = {0: set(), 2: set()}
    loud = {0: 0, 2: 0}
    h.press(H.A)
    for f in range(16):
        yield 1
        if f == 3:
            h.release()
        for c in (0, 2):
            for bb, sp, a in notes(h, c):
                seen[c].add((bb, sp))
                loud[c] = max(loud[c], a)
    res.check("G: Mario's jump: his voice (bank 8/10) and the jump's sound play", loud[2] > 6000 and loud[0] > 3000
              and all(bb in (8, 10) for bb, _ in seen[2]), "voice %s ADSR %d, action ch ADSR %d" %
              (sorted("%x" % bb for bb, _ in seen[2]), loud[2], loud[0]))
    sp, bp = pools(h, "gSeqLoadedPool"), pools(h, "gBankLoadedPool")
    res.check("G: seq 0 and its 12 banks persistent (26_e64 with the punches and the cries)",
              0 in sp and all(b in bp for b in list(range(11)) + [0x26]), "seq %s banks %s" % (sp, ["%x" % b for b in bp]))


if __name__ == "__main__":
    import shutil
    save = os.path.join(out, "save")
    shutil.rmtree(save, ignore_errors=True)
    E.run(life_rom, script, save_dir=save)
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
