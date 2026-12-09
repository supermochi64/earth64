#!/usr/bin/env python3
"""The sound and music of the temple's last part (e64t_props.c's stair, e64t_boss.c's pit, fight, death and tapes), played
through on a map ROM with the lsj_temple door (out/roms/lsj.z64), every sound the game asks for checked to be heard.

The play: into the temple, a debug warp to the stair, walked down to the arch (stick), the pit before the fight, the
awakening, the whole fight through its three phases (gE64Temple.test bit 0: a stagger window lasts until he is hit;
Mario's health kept up -- this is not the difficulty test), every attack (slam + rings, breath, summoned columns, a
charge into the wall, phase III's fire rain), Mario's blows on the furnace (punch, jump kick, ground pound, the katana,
the shotgun), clangs on the closed bronze, Mario hurt, the furies, the final blow, the collapse, the victory, the tapes
rising and taken (the star dance), and the island after.

Every frame it reads SM64's sound request ring (audio/external.c sSoundRequests / sSoundRequestCount), which sound holds
each SFX bank's one channel (sCurrentSound, sSoundBanks) and the notes' gains (gNotes: targetVolLeft / Right, the
envelope, velocity, channel and distance volume all in): the music's (players 0 and 1) and each SFX bank channel's (the
sound player, player 2, channel = bank). A request is HEARD when its sound takes its bank's channel within a few frames,
holds it, and its notes' gain stands near the music's. That is independent of E64_FAST (the RSP's audio lists skipped:
the CPU's notes are the same), so the suite runs it headless.

Checks (RESULT PASS / FAIL):
  - every attack's tell: a sound at its wind-up, heard, >= 15 frames before it can hurt; its impact heard
  - every blow on Moloch heard (each weapon and the fists), the clang heard, his hurt roar heard, Mario's hurt heard
  - no SFX request dropped (never got its channel) or cut short in the fight
  - no silence > 1.5 s from the stair to the island (music or effects, envelopes in)
  - the stair's music on the stair and in the pit, the boss theme within a few frames of the roar, the final theme in
    phase III, the victory sting after the final blow, music on the island after
   python3 tests/n64/emu/temple_sfx.py ROM OUT [--record] [--mute music|sfx]
   --record: OUT/temple_sfx.wav (the dumpaudio plugin; never with E64_FAST) and OUT/moloch_fight.wav (the intro to the
   tapes); --mute: the music (players 0, 1) or the effects (player 2) at zero gain, for stems (same play, same frames)
Writes OUT/temple_sfx.json (events, requests, per-frame gains)."""
import json
import math
import os
import struct
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
ROM, OUT = sys.argv[1], sys.argv[2]
RECORD = "--record" in sys.argv
MUTE = sys.argv[sys.argv.index("--mute") + 1] if "--mute" in sys.argv else ""
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_temple_sfx.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

res = E.Result("temple sfx")
LEVEL_TEMPLE = 24
M = "gMarioStates"
BANKS = ["ACTION", "MOVING", "VOICE", "GENERAL", "ENV", "OBJ", "AIR", "MENU", "GENERAL2", "OBJ2"]
# sB (e64t_boss.c): action +4, timer +8, attacks +0x14
A_NAMES = ["WALK", "SLAM_UP", "SLAM_DOWN", "STAGGER", "BREATH_IN", "BREATH", "SUMMON", "CHARGE_PREP", "CHARGE", "STUN",
           "HIT", "ROAR", "FURY"]
ACT_HARD_BACKWARD_AIR_KB = 0x010208B3
TELL_MIN = 15           # frames: a tell's sound before the attack can hurt
SILENCE_MAX = 45        # frames (1.5 s)

# the sound names (include/sounds.h of the build tree when it is here; else bank:id)
NAMES = {}
_sh = os.path.join(E.OUT, "base", "sm64", "include", "sounds.h")
# (the names are what the checks match: without them every check fails -- the build writes the header)
assert os.path.exists(_sh), "no %s: the sounds' names (push it with the base)" % _sh
if os.path.exists(_sh):
    for ln in open(_sh):
        if ln.startswith("#define SOUND_") and "/* 0x" in ln:
            nm, v = ln.split()[1], int(ln.split("/* ")[1].split()[0], 16)
            NAMES.setdefault((v >> 28, (v >> 16) & 0xFF, (v >> 8) & 0xFF), nm[6:])
            NAMES.setdefault((v >> 28, (v >> 16) & 0xFF), nm[6:])


def sname(bits):
    b, i, p = bits >> 28 & 0xF, bits >> 16 & 0xFF, bits >> 8 & 0xFF
    return NAMES.get((b, i, p)) or NAMES.get((b, i)) or "%s_%02X" % (BANKS[b] if b < 10 else b, i)


data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
assert B is not None, "no blob in the ROM"
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
assert door is not None, "the ROM has no temple door (make it from out/scenes/special/little_st_james)"
_, dx, dy, dz, dyaw, k = door
s_, c_ = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def SB(h, off, kind="s32"):
    b = h.syms["sB"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def area(h):
    return S(h, 0x04)


def heal(h):
    h.w16(h.syms[M] + 0xAE, 0x880)


def awake(h):
    ms = h.syms[M]
    h.w16(ms + 0x18, 0)     # (asleep, SM64 turns the music down)
    h.w16(ms + 0x1A, 0)


def yaw_to(h, yaw):
    h.w16(h.syms[M] + 0x2E, int(yaw) & 0xFFFF)


def weapon(h):
    return h.s32(h.syms["gE64Weapons"])


# ------------------------------------------------------------------------------------------------ the per-frame audit
class Audit:
    def __init__(self):
        self.frame = 0          # audit frames (from the stair's arrival)
        self.prev = None
        self.reqs = []          # [frame, bits, srcKind, dist, label, source address]
        self.rows = []          # per frame: [label, music gain, [bank gain x10], [bank cur id x10 or -1], seq0, seq1, boss phase, action, timer]
        self.events = []        # [frame, name]
        self.label = ""
        self.sizes = []         # the dump's size per frame (--record)

    def event(self, name):
        self.events.append([self.frame, name])

    def tick(self, h):
        """one frame: the new requests, the channels, the gains"""
        cnt = h.u8(h.syms["sSoundRequestCount"])
        if self.prev is None:
            self.prev = cnt
        gs = h.syms["gGlobalSoundSource"]
        cam_mario = h.u32(h.syms[M] + 0x88)    # (marioObj)
        i = self.prev
        while i != cnt:
            a = h.syms["sSoundRequests"] + 8 * i
            bits, pos = h.u32(a), h.u32(a + 4)
            if pos == gs:
                kind, d = "global", 0.0
            else:
                kind = "obj"
                try:
                    x, y, z = h.f32(pos), h.f32(pos + 4), h.f32(pos + 8)
                    d = math.sqrt(x * x + y * y + z * z)
                except Exception:   # noqa (a pointer we cannot read)
                    d = -1.0
                if cam_mario and pos == cam_mario + 0x54:   # (Mario's header.gfx.cameraToObject)
                    kind = "mario"
            self.reqs.append([self.frame, bits, kind, round(d), self.label, pos])
            i = (i + 1) & 0xFF
        self.prev = cnt
        # each bank's channel: the sound on it (playing) and its notes' gain; the music's notes
        cur = []
        for b in range(10):
            idx = h.u8(h.syms["sCurrentSound"] + b)
            if idx == 0xFF:
                cur.append(-1)
                continue
            e = h.syms["sSoundBanks"] + (b * 40 + idx) * 0x1C
            bits, st = h.u32(e + 0x14), h.u8(e + 0x18)
            cur.append(((bits >> 16) & 0xFF) if st == 2 and bits else -1)
        P = h.syms["gSequencePlayers"]
        chan = {}
        for c in range(10):
            chan[h.u32(P + 0x140 * 2 + 0x2C + 4 * c)] = c
        music_ch = set(h.u32(P + 0x140 * p + 0x2C + 4 * c) for p in (0, 1) for c in range(16))
        notes = h.u32(h.syms["gNotes"])
        bank_g = [0] * 10
        msum = 0.0
        mmax = 0
        for n in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
            na = notes + 0xC0 * n
            if not h.u8(na) & 0x80:
                continue
            layer = h.u32(na + 0x2C)
            if not layer & 0x80000000:
                continue
            ch = h.u32(layer + 0x50)
            g = max(h.u16(na + 0x3C), h.u16(na + 0x3E))
            if ch in chan:
                bank_g[chan[ch]] = max(bank_g[chan[ch]], g)
            elif ch in music_ch:
                msum += g * g
                mmax = max(mmax, g)
        seq0 = h.u8(P + 5) if h.u8(P) & 0x80 else -1
        seq1 = h.u8(P + 0x140 + 5) if h.u8(P + 0x140) & 0x80 else -1
        self.rows.append([self.label, int(math.sqrt(msum)), mmax, bank_g, cur, seq0, seq1, S(h, 0x3C), SB(h, 4), SB(h, 8)])
        if RECORD:
            self.sizes.append(os.path.getsize(RAW) if os.path.exists(RAW) else 0)
        if MUTE:
            # (the stems: the other side's players at zero; written every frame, a new sequence starts at full)
            for p in ((0, 1) if MUTE == "music" else (2,)):
                h.wf32(P + 0x140 * p + 0x18, 0.0)
        self.frame += 1


AU = Audit()


def step(h, n=1):
    """n frames, audited"""
    for _ in range(n):
        yield 1
        AU.tick(h)


# ------------------------------------------------------------------------------------------------ the play
def wait_area(h, a, frames=900, audit=False):
    for _ in range(frames):
        awake(h)
        if audit:
            yield from step(h)
        else:
            yield 1
        if E.level(h) == LEVEL_TEMPLE and area(h) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def enter(h):
    E.set_pos(h, dx + s_ * 7 * k, dy + 30, dz + c_ * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s_ * 4 * k, dz - c_ * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    for f in range(500):
        awake(h)
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break
    yield 30


def stair(h):
    """the warp's arrival, then down the stair with the stick to the arch"""
    h.w32(h.syms["gE64Temple"] + 0x60, 4 << 8)
    for _ in range(300):        # (the warp: until the level reloads into the stair)
        yield 1
        if area(h) == 4 and S(h, 0x64) < 5:
            break
    AU.label = "stair"
    AU.event("stair")
    yield from wait_area(h, 4, audit=True)
    yield from step(h, 60)
    ax, az = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for f in range(2400):
        if area(h) != 4 or E.play_mode(h) != 0:
            break
        awake(h)
        h.press(0, E.stick_to(h, ax, az, 80))
        yield from step(h)
    h.release()
    AU.event("arch")
    AU.label = "warp"
    for _ in range(400):
        awake(h)
        yield from step(h)
        if E.level(h) == LEVEL_TEMPLE and area(h) == 5 and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    res.check("the stair walked down to the arch: the pit", area(h) == 5, "area %d" % area(h))


def pit_wait(h):
    AU.label = "pit"
    AU.event("pit")
    yield from step(h, 240)


def boss_pos(h):
    return S(h, 0x4C, "f32"), S(h, 0x50, "f32"), S(h, 0x54, "f32")


def select_weapon(h, w):
    for _ in range(4):
        if weapon(h) == w:
            break
        h.press(H.R_DPAD)
        yield from step(h, 2)
        h.release()
        yield from step(h, 3)
    yield from step(h, 24)


def knocked(h):
    return h.u32(h.syms[M] + 0xC) & 0x20000      # (ACT_FLAG_INVULNERABLE: a knockback)


def to_window(h, back):
    """Mario in front of the open furnace, `back` units out, facing it; out of any knockback first"""
    for _ in range(120):
        heal(h)
        bx, _, bz = boss_pos(h)
        wx, wz = S(h, 0x68, "f32"), S(h, 0x70, "f32")
        ddx, ddz = wx - bx, wz - bz
        dl = math.hypot(ddx, ddz) or 1
        E.set_pos(h, wx + ddx / dl * back, S(h, 0x50, "f32"), wz + ddz / dl * back)
        yaw_to(h, math.atan2(-ddx, -ddz) / math.pi * 32768)
        yield from step(h, 2)
        if not knocked(h) and (E.action(h) & 0x1C0) in (0x000, 0x040, 0x0C0) and not (E.action(h) & 0x800):
            break


def blow(h, kind):
    """one blow on the open furnace: punch, kick (a jump kick), pound (a ground pound from above), katana, shotgun"""
    hp0 = S(h, 0x40)
    want = {"punch": 0, "kick": 0, "pound": 0, "katana": 1, "shotgun": 2, "dive": 0}[kind]
    if weapon(h) != want:
        yield from select_weapon(h, want)
    if not S(h, 0x74):
        return False
    AU.event("blow_" + kind)
    if kind in ("punch", "katana"):
        yield from to_window(h, 90)
        h.press(H.B)
        yield from step(h, 2)
        h.release()
        yield from step(h, 16)
    elif kind == "shotgun":
        yield from to_window(h, 400)
        h.press(H.B)
        yield from step(h, 2)
        h.release()
        yield from step(h, 16)
    elif kind == "kick":
        yield from to_window(h, 120)
        h.press(H.A)
        yield from step(h, 6)
        h.press(H.A | H.B)
        yield from step(h, 3)
        h.release()
        yield from step(h, 20)
    elif kind == "pound":
        yield from to_window(h, 60)
        wx, wy, wz = S(h, 0x68, "f32"), S(h, 0x6C, "f32"), S(h, 0x70, "f32")
        bx, by, bz = boss_pos(h)
        E.set_pos(h, wx + (wx - bx) * 0.05, by + 420, wz + (wz - bz) * 0.05)
        yield from step(h, 3)
        h.press(H.Z)
        yield from step(h, 3)
        h.release()
        yield from step(h, 40)
    hit = S(h, 0x40) < hp0
    AU.event("blow_%s_%s" % (kind, "hit" if hit else "miss"))
    return hit


def keep_at(h, dist, f, jump=True):
    """walk to `dist` from the idol on his line to Mario; jump the rings now and then"""
    bx, _, bz = boss_pos(h)
    x, _, z = E.pos(h)
    d = math.hypot(bx - x, bz - z) or 1
    tx, tz = bx + (x - bx) / d * dist, bz + (z - bz) / d * dist
    r = math.hypot(tx, tz)
    if r > 1650:        # (inside the pit)
        tx, tz = tx * 1650 / r, tz * 1650 / r
    h.press(H.A if jump and (f % 45) < 6 else 0, E.stick_to(h, tx, tz, 70 if abs(d - dist) > 100 else 0))


def fight(h):
    """the whole fight. Phase I: a breath (far), a clang (a shotgun blast on the closed bronze), slams; windows katana, punch,
    kick. II: a summon, windows shotgun, ground pound. III: a charge into the wall, the fire rain, windows shotgun,
    punch, katana (the final blow)."""
    plan = {2: ["katana", "punch", "kick"], 3: ["shotgun", "pound"], 4: ["shotgun", "punch", "katana"]}
    seen = set()
    clanged = 0
    f = 0
    last_act = None
    while f < 9000:
        heal(h)
        awake(h)
        ph, act = S(h, 0x3C), SB(h, 4)
        if ph >= 5:
            break
        if act != last_act:
            AU.event("boss_%s" % (A_NAMES[act] if 0 <= act < len(A_NAMES) else act))
            seen.add((ph, act))
            last_act = act
        if S(h, 0x74):
            todo = plan.get(ph) or ["punch"]
            kind = todo.pop(0) if todo else "punch"
            if not (yield from blow(h, kind)):
                if not (yield from blow(h, "punch")):
                    yield from blow(h, "katana")
            f += 60
            continue
        # where to stand: phase I far till a breath was seen, then near for the slams (and one clang); II near (a
        # summon comes by itself); III far (a charge: from the wall's side) till it hit the wall once, then near
        if ph == 2:
            want = 1250 if (2, 5) not in seen else 560
        elif ph == 3:
            want = 600
        else:
            want = 1550 if (4, 9) not in seen else 600
        if ph == 2 and (2, 5) in seen and clanged == 0 and act == 0 and SB(h, 8) > 8:
            # the clang: a shotgun blast on the closed bronze while it walks (from out of its bulk's reach)
            clanged = 1
            if weapon(h) != 2:
                yield from select_weapon(h, 2)
            bx, _, bz = boss_pos(h)
            x, _, z = E.pos(h)
            d = math.hypot(bx - x, bz - z) or 1
            E.set_pos(h, bx + (x - bx) / d * 650, S(h, 0x50, "f32"), bz + (z - bz) / d * 650)
            yaw_to(h, math.atan2(bx - x, bz - z) / math.pi * 32768)
            yield from step(h, 2)
            AU.event("clang_try")
            h.press(H.B)
            yield from step(h, 2)
            h.release()
            yield from step(h, 20)
            f += 24
            continue
        keep_at(h, want, f, jump=ph != 4 or act not in (7, 8))
        yield from step(h)
        f += 1
    h.release()
    res.check("the fight played through all three phases to the final blow", S(h, 0x3C) >= 5,
              "phase %d hp %d after %d frames" % (S(h, 0x3C), S(h, 0x40), f))
    return seen


def pit(h):
    AU.label = "pit"
    h.w32(h.syms["gE64Temple"] + 0x60, 1)
    for f in range(400):
        awake(h)
        heal(h)
        h.press(0, E.stick_to(h, 0, -400, 60))
        yield from step(h)
        if S(h, 0x3C) >= 1:
            break
    h.release()
    AU.label = "intro"
    AU.event("intro")
    for f in range(600):
        awake(h)
        heal(h)
        yield from step(h)
        if S(h, 0x3C) >= 2:
            break
    AU.label = "fight"
    AU.event("fight")
    seen = yield from fight(h)
    AU.label = "dying"
    AU.event("final_blow")
    for f in range(400):
        heal(h)
        yield from step(h)
        if S(h, 0x58) >= 1 and f > 330:
            break
    AU.label = "tapes"
    AU.event("tapes")
    tx, tz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for f in range(600):
        if S(h, 0x58) == 2 or E.level(h) != LEVEL_TEMPLE:
            break
        heal(h)
        h.press(H.A if f % 40 == 30 else 0, E.stick_to(h, tx, tz, 40))
        yield from step(h)
    h.release()
    AU.event("tapes_taken")
    AU.label = "dance"
    for f in range(1900):
        if E.level(h) == E.LEVEL_BOB and E.play_mode(h) == 0 and E.action(h) != 0:
            break
        if f >= 400 and f % 20 == 0:
            h.press(H.A)
        elif f % 20 == 5:
            h.release()
        yield from step(h)
    h.release()
    AU.label = "island"
    AU.event("island")
    yield from step(h, 450)
    AU.event("end")
    return seen


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple", E.level(h) == LEVEL_TEMPLE and area(h) == 1, "level %d area %d" % (E.level(h), area(h)))
    yield from stair(h)
    yield from pit_wait(h)
    seen = yield from pit(h)
    AU.seen = sorted(seen)


h = E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)
SEQS = {}               # include/seq_ids.h (the build tree's): the music cues' sequence numbers
_sq = os.path.join(E.OUT, "base", "sm64", "include", "seq_ids.h")
if os.path.exists(_sq):
    for ln in open(_sq):
        ln = ln.strip()
        if ln.startswith("SEQ_") and "," in ln:
            SEQS[ln.split(",")[0]] = len(SEQS)
json.dump(dict(reqs=AU.reqs, rows=AU.rows, events=AU.events, sizes=AU.sizes, seen=getattr(AU, "seen", []),
               names={"%08x" % r[1]: sname(r[1]) for r in AU.reqs}, seqs=SEQS),
          open(os.path.join(OUT, "temple_sfx.json"), "w"))

if RECORD and os.path.exists(RAW):
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    raw = open(RAW, "rb").read()

    def wav(path, b):
        b = b[:len(b) - len(b) % 4]
        with wave.open(path, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(b)
    a0 = AU.sizes[0] if AU.sizes else 0
    wav(os.path.join(OUT, "temple_sfx.wav"), raw[a0:])
    ev = dict((n, f) for f, n in AU.events)
    if "intro" in ev and "tapes_taken" in ev and AU.sizes:
        wav(os.path.join(OUT, "moloch_fight.wav"), raw[AU.sizes[ev["intro"]]:AU.sizes[min(len(AU.sizes) - 1, ev["tapes_taken"] + 30)]])
    json.dump(dict(rate=rate, start=a0), open(os.path.join(OUT, "temple_sfx_wav.json"), "w"))
    os.remove(RAW)

sys.path.insert(0, HERE)
import temple_sfx_check as C  # noqa: E402
C.check(os.path.join(OUT, "temple_sfx.json"), res)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
