#!/usr/bin/env python3
"""The temple's lodge and surveillance wing played as a player does (docs/knowledge/engineering/temple.md "QA: the
lodge and the ward"): from the island's door through the lodge (the entrance, push the altar, the hole), the party's
way out (only its exit: the party is fast-forwarded to its open floor), the ward's fight with an average player and
its bookcase, to the stair's first seconds. No healing, no teleports after the door, no test bits in the lodge or the
ward. Every sound the game asks for is logged (sSoundRequests), the level's music sampled, the foes' actions and
Mario's health followed frame by frame.

The average player (PLAYER=avg, the default) reacts 10 game frames late to what he sees (the foes' states are read
from 10 frames ago), never frame-perfect: he walks at the nearest foe, starts punching from 200 units, and when a
foe winds up within reach he runs straight away from it until it recovers, then goes in again. PLAYER=masher never
dodges: he walks in and mashes B. Both should win the ward on the first or second try.

   python3 tests/base/tqa_play.py ROM OUT [--record]
   --record: the emulated audio (dumpaudio) -> OUT/tqa_<area>.wav per area (never with E64_FAST)
   TQA_SEED=n: the player's randomness (his punch rhythm and reaction jitter)
Exit 0 and "RESULT PASS" when every check passes. OUT/tqa_log.json: the sounds, the music, the fight's timeline."""
import json
import math
import os
import random
import struct
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROM, OUT = sys.argv[1], sys.argv[2]
RECORD = "--record" in sys.argv
PLAYER = os.environ.get("PLAYER", "avg")
SEED = int(os.environ.get("TQA_SEED", "1"))
REACT = int(os.environ.get("TQA_REACT", "10"))      # game frames between what happens and the player's answer
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_tqa.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

rnd = random.Random(SEED)
res = E.Result("tqa %s" % PLAYER)
LEVEL_TEMPLE = 24
A_LODGE, A_PARTY, A_WING, A_STAIR = 1, 2, 3, 4
AREA_NAME = {1: "lodge", 2: "party", 3: "wing", 4: "stair", 5: "pit"}

# ---- the door (the blob's object type 8; a world ROM keeps it in its regions)
data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
WORLD = struct.unpack(">I", data[B + 0x90:B + 0x94])[0] & 0xFFFFFF
if WORLD:
    W = B + WORLD
    R, = struct.unpack(">H", data[W + 2:W + 4])
    nx, nz = data[W + 4], data[W + 5]
    x0, z0 = struct.unpack(">ii", data[W + 8:W + 16])
    regs = B + (struct.unpack(">I", data[W + 0x38:W + 0x3C])[0] & 0xFFFFFF)
    objects = []
    for j in range(nz):
        for i in range(nx):
            col, colSize = struct.unpack(">II", data[regs + 32 * (j * nx + i) + 8:regs + 32 * (j * nx + i) + 16])
            if not col or not colSize:
                continue
            nv, nw, nt, no = struct.unpack(">HHIH", data[B + col:B + col + 10])
            at = B + col + 16 + ((6 * nv + 3) & ~3) + 8 * nt
            for q in range(no):
                t, x, y, z, yaw, prm = struct.unpack(">HhhhhH", data[at + 12 * q:at + 12 * q + 12])
                objects.append((t, int(x0 + (i + 0.5) * R) + x, y, int(z0 + (j + 0.5) * R) + z, yaw, prm))
door = next((o for o in objects if o[0] == 8), None)
assert door is not None, "no temple door in this ROM (generate it from out/scenes/special/little_st_james)"
_, dx, dy, dz, dyaw, k = door
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)

# ---- the sounds' names (include/sounds.h: bank and id)
SND = {}
for ln in open(os.path.join(E.OUT, "base", "sm64", "include", "sounds.h")):
    p = ln.split()
    if len(p) >= 4 and p[0] == "#define" and p[1].startswith("SOUND_") and p[2] == "/*" and p[3].startswith("0x"):
        v = int(p[3], 16)
        SND.setdefault((v >> 28, (v >> 16) & 0xFF), p[1][6:])
SEQ = {}
for ln in open(os.path.join(E.OUT, "base", "sm64", "include", "seq_ids.h")):
    ln = ln.strip()
    if ln.startswith("SEQ_") and "," in ln:
        SEQ[len(SEQ)] = ln.split(",")[0]


def sname(bits):
    bank, sid = bits >> 28 & 0xF, (bits >> 16) & 0xFF
    if (bank, sid) in SND:
        return SND[(bank, sid)]
    if bank in (0, 1) and (bank, sid & 0xF0) in SND:      # (the terrain sounds: id + the floor's terrain)
        return SND[(bank, sid & 0xF0)] + "+%d" % (sid & 0xF)
    return "0x%08x" % (bits & 0xFFFFFFFF)


# ---- the game's state
def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def area(h):
    return S(h, 0x04) if E.level(h) == LEVEL_TEMPLE else 0


def frame(h):
    if not WORLD:
        return 0.0, 0.0
    w = h.syms["gE64World"]
    return h.f32(w + 0x0C), h.f32(w + 0x10)


def put_mario(h, x, y, z):
    if not WORLD:
        E.set_pos(h, x, y, z)
        return
    w = h.syms["gE64World"]
    h.wf32(w + 0x40, x)
    h.wf32(w + 0x44, y)
    h.wf32(w + 0x48, z)
    h.w32(w + 0x3C, 1)


MS = None


def health(h):
    return h.u16(h.syms["gMarioStates"] + 0xAE)


def lives(h):
    return h.s8(h.syms["gMarioStates"] + 0xAD) if hasattr(h, "s8") else struct.unpack("b", bytes([h.u8(h.syms["gMarioStates"] + 0xAD)]))[0]


def gtimer(h):
    return h.u32(h.syms["gGlobalTimer"])


def seq_player(h, i):
    p = h.syms["gSequencePlayers"] + 0x140 * i
    return dict(enabled=bool(h.u8(p) & 0x80), seq=h.u8(p + 5), chans=[h.u32(p + 0x2C + 4 * q) for q in range(16)])


def loudness(h, chans):
    notes, best = h.u32(h.syms["gNotes"]), 0
    chans = set(ch for ch in chans if ch)
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        n = notes + 0xC0 * i
        layer = h.u32(n + 0x2C)
        if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) in chans:
            best = max(best, h.s16(n + 0x5A))
    return best


FOE_F = ["idle", "chase", "windup", "strike", "recover", "hurt", "down"]


def foes(h):
    """the ward's foes: addr -> (action, timer, x, y, z, hp, kind, forwardVel)"""
    bhv = h.syms["bhvE64tFoe"]
    out = {}
    for i in range(T.N_OBJS):
        o = h.syms["gObjectPool"] + i * T.OBJ_SIZE
        if not (h.s16(o + 0x74) & 1) or h.u32(o + 0x20C) != bhv:
            continue
        out[o] = (h.s32(o + 0x14C), h.s32(o + 0x154), h.f32(o + 0xA0), h.f32(o + 0xA4), h.f32(o + 0xA8),
                  h.s32(o + 0xF8), h.s32(o + 0xFC), h.f32(o + 0xB8))
    return out


def bedroom_gore(h):
    """splats and pools lying in the ward's bedrooms (|z| > 310, the beds' side of the corridor): there must be none
    (the content rule: no blood on the ward beds -- e64t_gore.c bedroom())"""
    bh = (h.syms["bhvE64tSplat"], h.syms["bhvE64tPool"])
    out = []
    for i in range(T.N_OBJS):
        o = h.syms["gObjectPool"] + i * T.OBJ_SIZE
        if not (h.s16(o + 0x74) & 1) or h.u32(o + 0x20C) not in bh:
            continue
        x, y, z = h.f32(o + 0xA0), h.f32(o + 0xA4), h.f32(o + 0xA8)
        if abs(z) > 310.0:
            out.append((round(x), round(y), round(z)))
    return out


def subtitle(h):
    """the overlay's subtitle now (sText in e64t_main.c is static: read through the symbol table when it is there)"""
    a = h.syms.get("sText")
    if a is None:
        return None
    sp, frames = h.u32(a), h.s32(a + 4)
    if not frames or not sp:
        return None
    b = bytearray()
    for i in range(120):
        ch = h.u8(sp + i)
        if ch == 0:
            break
        b.append(ch)
    return b.decode("latin-1")


# ---- the log: every game frame (the harness calls back per VI)
LOG = dict(sounds=[], music=[], health=[], foe=[], text=[], area=[], shots=[], marks=[], notes=[], trace=[])
st = dict(t=-1, req=None, area=0, hp=None, foes={}, text=None, hist=[], afr=0)


def note(msg):
    print(msg, flush=True)
    LOG["notes"].append(msg)


def tick(h):
    """once per callback; does the work once per game frame"""
    t = gtimer(h)
    if t == st["t"]:
        return False
    st["t"] = t
    a = area(h)
    if a != st["area"]:
        st["area"], st["afr"] = a, t
        LOG["area"].append((t, a))
        mark(AREA_NAME.get(a, "map"))
        note("t%d area -> %s" % (t, AREA_NAME.get(a, "map %d" % E.level(h))))
    # the sound requests since last frame (a ring of 256)
    n = h.u8(h.syms["sSoundRequestCount"])
    if st["req"] is None or ((n - st["req"]) & 0xFF) > 96:
        st["req"] = n       # (the first frame, or the ring was reset: sound_reset on a level change zeroes the count)
    while st["req"] != n:
        bits = h.u32(h.syms["sSoundRequests"] + 8 * st["req"])
        LOG["sounds"].append((t, a, sname(bits) + ("" if bits >> 28 else "@%08x" % (bits & 0xFFFFFFFF))))
        st["req"] = (st["req"] + 1) & 0xFF
    # the music (every 10 frames)
    if t % 10 == 0:
        pl = seq_player(h, 0)
        LOG["music"].append((t, a, SEQ.get(pl["seq"], pl["seq"]) if pl["enabled"] else None,
                             loudness(h, pl["chans"]) if pl["enabled"] else 0,
                             int(E.play_mode(h) == 0 and health(h) >= 0x100 and (a == 0 or S(h, 0x64) > 45))))
    x, y, z = E.pos(h)
    LOG["trace"].append((t, a, round(x), round(y), round(z), "%x" % E.action(h), health(h) >> 8))
    hp = health(h)
    if hp != st["hp"]:
        if st["hp"] is not None and (hp >> 8) < (st["hp"] >> 8):
            LOG["health"].append((t, a, st["hp"], hp, "%x" % E.action(h)))
        st["hp"] = hp
    tx = subtitle(h)
    if tx != st["text"]:
        st["text"] = tx
        if tx:
            LOG["text"].append((t, a, tx))
            note("t%d text: %s" % (t, tx))
    if a == A_WING:
        fs = foes(h)
        for addr, f in fs.items():
            old = st["foes"].get(addr)
            if old is None or old[0] != f[0]:
                LOG["foe"].append((t, addr, FOE_F[f[0]] if 0 <= f[0] < 7 else f[0], round(f[2]), round(f[4]), f[5]))
        st["foes"] = fs
        st["hist"].append((t, fs, E.pos(h)))
        if len(st["hist"]) > 60:
            st["hist"].pop(0)
    return True


def mark(name):
    LOG["marks"].append((name, os.path.getsize(RAW) if RECORD and os.path.exists(RAW) else 0, st["t"]))


def frames(h, n, fn=None):
    """n game frames (fn(h) each one: the player's hands)"""
    done = 0
    while done < n:
        if tick(h):
            done += 1
            if fn is not None and fn(h) is False:
                return
        yield 1


def shot(h, name):
    p = os.path.join(OUT, name + ".png")
    h.screenshot(p)
    LOG["shots"].append((st["t"], name))


def sounds_in(a, t0=0, t1=1 << 30):
    return [sn for (t, aa, sn) in LOG["sounds"] if aa == a and t0 <= t <= t1]


def stick_to(h, tx, tz, mag=80):
    return E.stick_to(h, tx, tz, mag)


# ---------------------------------------------------------------------------------------------------- the stages
def st_door(h):
    D = 1.3 * max(6 * k, 700)
    put_mario(h, dx + s * D, dy + (200 if WORLD else 60), dz + c * D)
    yield from frames(h, 2)
    h.w16(h.syms["gMarioStates"] + 0x2E, (dyaw + 0x8000) & 0xFFFF)
    yield from frames(h, 75 if WORLD else 40)
    shot(h, "a1_door")
    for f in range(900):
        if area(h) == A_LODGE:
            break
        cx, cz = frame(h)
        if S(h, 0x10) != 4:
            h.press(0, stick_to(h, dx - cx - s * 4 * k, dz - cz - c * 4 * k, 64))
        yield from frames(h, 1)
    h.release()
    res.check("in through the island's door", area(h) == A_LODGE, "area %d level %d" % (area(h), E.level(h)))


def st_lodge(h):
    t0 = st["t"]
    # the entrance plays by itself; the player waits for his control back (the letterbox gone)
    seen = set()
    for f in range(900):
        yield from frames(h, 1)
        ds = S(h, 0x10)
        if ds == 5 and S(h, 0x14, "f32") > 0.5 and "open" not in seen:
            seen.add("open")
            shot(h, "b1_lodge_door_open")
        if ds == 6 and "walk" not in seen and st["t"] - t0 > 70:
            seen.add("walk")
            shot(h, "b2_lodge_walk_in")
        if ds == 8 and S(h, 0x5C) == 0 and E.play_mode(h) == 0:
            break
    tc = st["t"]
    yield from frames(h, 10)
    shot(h, "b3_lodge_control")
    snd = sounds_in(A_LODGE, t0, tc)
    res.check("lodge entrance: the door's opening and its shutting are heard",
              any("OPEN" in x and "DOOR" in x for x in snd) and any("CLOSE" in x or "POUND" in x for x in snd), ", ".join(snd))
    # what does the room tell him? (a hint, before he has done anything)
    tips = [x for (t, a, x) in LOG["text"] if a == A_LODGE]
    for _ in range(4 * 30):
        yield from frames(h, 1)
        tips = [x for (t, a, x) in LOG["text"] if a == A_LODGE]
        if tips:
            break
    res.check("lodge: the room says what to do within 4 s of the entrance (a subtitle hint)", bool(tips), "; ".join(tips))
    # the player looks round, then goes for the altar in the middle: he walks to its west side and pushes east. A
    # first try from the side he came in (west) is the natural one; he also tries the north face once (a wrong one),
    # to see what the game answers
    yield from walk_to(h, 0, -230, 240)
    yield from walk_to(h, 0, -230, 90, radius=15)     # (square in front of the face: from the corner SM64 sees no wall)
    tn = st["t"]
    yield from push(h, 0, 1, 45)      # (south, against the north face)
    tips_n = [x for (t, a, x) in LOG["text"] if a == A_LODGE and t >= tn]
    res.check("lodge: pushing the altar the wrong way gets an answer (sound or subtitle)",
              bool(tips_n) or any("PUSH" in x for x in sounds_in(A_LODGE, tn)), "; ".join(tips_n))
    yield from walk_to(h, -250, -230, 120)
    yield from walk_to(h, -250, 0, 120)
    yield from walk_to(h, -150, 0, 120, radius=30)
    tp = st["t"]
    pushed = 0
    for f in range(400):
        if f == 40:
            shot(h, "b4_lodge_push")
        yield from push(h, 1, 0, 1)
        if S(h, 0x28, "f32") >= 100 and pushed == 0:
            pushed = st["t"]
        if pushed and st["t"] - pushed > REACT + 15:     # (he sees the hole, lets go)
            break
    h.release()
    snd = sounds_in(A_LODGE, tp)
    res.check("lodge: the altar slides east under a push", S(h, 0x28, "f32") >= 100, "%.0f units in %d frames" % (S(h, 0x28, "f32"), st["t"] - tp))
    res.check("lodge: the push scrapes (a sound while the altar moves)", any("PUSH" in x or "SLIDE" in x for x in snd), ", ".join(sorted(set(snd))))
    res.check("lodge: the hole's opening is announced (jingle or subtitle)", any("PUZZLE" in x or "SOLVE" in x for x in snd)
              or any(t >= tp for (t, a, x) in LOG["text"] if a == A_LODGE), "")
    yield from frames(h, 20)
    shot(h, "b5_lodge_hole")
    # into the hole: where the altar stood
    tf = st["t"]
    for f in range(400):
        if area(h) != A_LODGE:
            break
        x, y, z = E.pos(h)
        h.press(0, stick_to(h, -30, 0, 50))
        yield from frames(h, 1)
        if f == 20:
            shot(h, "b6_lodge_falling")
    h.release()
    snd = sounds_in(A_LODGE, tf)
    res.check("lodge: Mario drops through the hole into the next room", area(h) == A_PARTY or E.play_mode(h) != 0, "area %d" % area(h))
    note("lodge fall sounds: %s" % ", ".join(snd))
    fall = [x for x in sounds_in(A_LODGE, tp) if "PUSH" not in x]     # (from the push: at its stop he may drop at once)
    res.check("lodge: the fall down the shaft is voiced (Mario's yell)", any("WAAAOOOW" in x for x in fall), ", ".join(fall))
    grabs = [tr for tr in LOG["trace"] if tr[1] == A_LODGE and tr[0] >= tp and int(tr[5], 16) in (0x0800034B, 0x54C, 0x54D, 0x54E, 0x54F)]
    res.check("lodge: no ledge grab on the shaft's rim or the altar's face on the way down", not grabs, str(grabs[:3]))
    early = [tr for tr in LOG["trace"] if tr[1] == A_LODGE and tp <= tr[0] < (pushed or 1 << 30) and tr[3] < -30]
    res.check("lodge: no fall before the hole is announced (he stands on the lid while pushing)", not early, str(early[:3]))


def walk_to(h, tx, tz, n=300, radius=60, mag=80):
    for f in range(n):
        x, y, z = E.pos(h)
        if math.hypot(tx - x, tz - z) < radius:
            break
        h.press(0, stick_to(h, tx, tz, mag if math.hypot(tx - x, tz - z) > 200 else 40))
        yield from frames(h, 1)
    h.release()
    yield from frames(h, 3)


def push(h, ux, uz, n):
    """hold the stick along (ux, uz) for n game frames"""
    x, y, z = E.pos(h)
    for f in range(n):
        x, y, z = E.pos(h)
        h.press(0, stick_to(h, x + ux * 1000, z + uz * 1000, 80))
        yield from frames(h, 1)


def st_party_exit(h):
    """the party has its own tests: fast-forwarded to its open floor (TEST_NOINTRO set before the drop, the phase
    written), then played as a player would: walk to the cracked panel, jump, ground-pound it"""
    for f in range(600):
        yield from frames(h, 1)
        if area(h) == A_PARTY and E.play_mode(h) == 0 and h.s32(h.syms["gTParty"]) >= 1:
            break
    yield from frames(h, 30)
    tp = h.syms["gTParty"]
    h.w32(tp + 0x20, 1)          # crack
    h.w32(tp + 0x04, 0)
    h.w32(tp, 5)                 # T_P_OPEN
    yield from frames(h, 60)
    h.w32(h.syms["gE64Temple"] + 0x60, 0)    # (no test bits from here on)
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    yield from walk_to(h, gx + 200, gz + 200, 300)
    yield from walk_to(h, gx, gz, 200, radius=30)
    shot(h, "c1_party_panel")
    t0 = st["t"]
    for attempt in range(4):
        h.press(H.A)
        yield from frames(h, 6)
        h.release()
        yield from frames(h, 6)
        h.press(H.Z)
        yield from frames(h, 3)
        h.release()
        yield from frames(h, 30)
        if S(h, 0x2C) or area(h) != A_PARTY:
            break
    for f in range(300):
        if area(h) == A_WING:
            break
        yield from frames(h, 1)
    snd = sounds_in(A_PARTY, t0)
    note("party exit sounds: %s" % ", ".join(snd))
    res.check("party exit: the ground pound smashes the panel with a sound", S(h, 0x2C) == 1 and any("BREAK" in x or "EXPLOSION" in x for x in snd), "")
    res.check("party exit: down into the ward", area(h) == A_WING, "area %d" % area(h))


def perceived(t):
    """the foes as the player sees them: REACT frames ago (+-2 of jitter)"""
    want = t - REACT - rnd.randint(-2, 2)
    best = None
    for (tt, fs, mp) in st["hist"]:
        if tt <= want:
            best = fs
    return best or {}


def st_ward(h):
    t0 = st["t"]
    lives0 = lives(h)
    shot(h, "d0_ward_arrive")
    yield from frames(h, 45)
    shot(h, "d1_ward")
    fight = dict(deaths=0, t0=st["t"], evades=0, interrupts=0, shots=set(), punch=0, mode="go", lastfr=S(h, 0x64))
    REACH = {0: 230.0, 1: 300.0}     # (e64t_foes.c sKinds: where a foe starts its wind-up)

    def hands(hh):
        t = st["t"]
        if area(hh) != A_WING:
            return False
        fr = S(hh, 0x64)
        if fr < fight["lastfr"]:
            # (the room reloaded: a death)
            fight["deaths"] += 1
            note("t%d ward: Mario died, try %d" % (t, fight["deaths"] + 1))
        fight["lastfr"] = fr
        if fight["deaths"] >= 4 or (S(hh, 0x30) == 0 and fr > 30):
            return False
        if E.play_mode(hh) != 0 or health(hh) < 0x100 or fr < 40:
            hh.release()
            return
        x, y, z = E.pos(hh)
        live = {a: f for a, f in st["foes"].items() if f[0] != 6 and f[5] > 0}
        if not live:
            hh.release()
            return
        ta = min(live, key=lambda a: math.hypot(live[a][2] - x, live[a][4] - z))
        tgt = live[ta]
        d = math.hypot(tgt[2] - x, tgt[4] - z)
        threat = None
        if PLAYER == "avg" and t >= fight.get("commit", 0):
            # what he saw REACT frames ago: a foe winding up, with him inside its reach (once it strikes it is too late
            # to start running: a person keeps doing what he was doing)
            for a, f in perceived(t).items():
                if f[0] == 2 and a in live and math.hypot(f[2] - x, f[4] - z) < REACH[f[6]] + 20:
                    threat = (a, f)
                    break
        if threat is not None:
            a, f = threat
            dt = math.hypot(f[2] - x, f[4] - z)
            fight["evading"] = fight.get("evading", 0) + 1 if fight["mode"] == "evade" else 0
            if fight["evading"] > 18:
                # (he does not run for ever: after ~half a second he turns and fights for a second)
                fight["commit"] = t + 30
                fight["evading"] = 0
                threat = None
        if threat is not None:
            a, f = threat
            dt = math.hypot(f[2] - x, f[4] - z)
            if dt < 160:
                # close enough to hit it first: he punches into the wind-up
                ta, tgt, d = a, live[a], math.hypot(live[a][2] - x, live[a][4] - z)
                if fight["mode"] != "interrupt":
                    fight["interrupts"] += 1
                fight["mode"] = "interrupt"
            else:
                # back off, straight away from it (the corridor's walls slide him along)
                ax, az = x - f[2], z - f[4]
                n = math.hypot(ax, az) or 1
                hh.press(0, stick_to(hh, x + ax / n * 1000, z + az / n * 1000, 80))
                if fight["mode"] != "evade":
                    fight["evades"] += 1
                    if "evade" not in fight["shots"]:
                        fight["shots"].add("evade")
                        shot(hh, "d3_ward_windup")
                fight["mode"] = "evade"
                return
        else:
            fight["mode"] = "go"
        # (stuck walking into a wall -- a bedroom's, after backing off into it: a person walks out to the corridor)
        hist = fight.setdefault("pos", [])
        hist.append((t, x, z))
        del hist[:-40]
        xc = round(x / 1100.0) * 1100.0       # (the bedrooms' doorways: x -1100, 0, 1100, 300 wide -- wing.mjs)
        out = (xc, z) if abs(x - xc) > 80 else (xc, 0.0)
        if abs(z) > 300 and abs(tgt[4]) < 300 and not (abs(x - tgt[2]) < 150 and abs(z - tgt[4]) < 150):
            # (he is in a bedroom, his foe out in the hall -- a partition between them: out through the doorway first,
            # as a person would; walking straight at it he pushed the wall for ever, the foe on its other side)
            hh.press(0, stick_to(hh, out[0], out[1], 80))
            return
        if t < fight.get("unstick", 0):
            if fight.get("ustuck", 0) % 2 and abs(z) > 250:
                hh.press(0, stick_to(hh, out[0], out[1], 80))
            else:       # (every other time: a few steps some other way, round the bed or the table in the way)
                hh.press(0, stick_to(hh, x + 1000 * math.cos(fight["udir"]), z + 1000 * math.sin(fight["udir"]), 80))
            return
        if d > 180 and len(hist) == 40 and math.hypot(hist[0][1] - x, hist[0][2] - z) < 25:
            fight["ustuck"] = fight.get("ustuck", 0) + 1
            fight["udir"] = rnd.uniform(0, 2 * math.pi)
            fight["unstick"] = t + (45 if fight["ustuck"] % 2 else 20)
            del hist[:]
            return
        if d > 180:
            hh.press(0, stick_to(hh, tgt[2], tgt[4], 80))
            return
        # in range: face it and punch, a press every 6-9 frames (not frame-perfect)
        fight["punch"] -= 1
        stick = stick_to(hh, tgt[2], tgt[4], 30 if d > 110 else 10)
        if fight["punch"] <= 0:
            hh.press(H.B, stick)
            fight["punch"] = rnd.randint(6, 9)
            if "punch" not in fight["shots"]:
                fight["shots"].add("punch")
                shot(hh, "d2_ward_punch")
        else:
            hh.press(0, stick)

    yield from frames(h, 30 * 300, hands)
    h.release()
    dmg = [x for x in LOG["health"] if x[1] == A_WING and x[0] >= t0]
    wedges = round(sum(max(0, a - b) for (_, _, a, b, _) in dmg) / 256.0, 1)     # (lost, the coins' refills not netted)
    tries = fight["deaths"] + 1
    LOG["ward"] = dict(tries=tries, deaths=fight["deaths"], wedges=wedges, evades=fight["evades"], interrupts=fight["interrupts"],
                       secs=round((st["t"] - fight["t0"]) / 30.0, 1), lives=(lives0, lives(h)))
    note("ward fight (%s): %s" % (PLAYER, LOG["ward"]))
    res.check("ward: the %s player beats the foes within 2 tries" % PLAYER, S(h, 0x30) == 0 and tries <= 2,
              "tries %d, wedges lost %d, %.0f s, left %d" % (tries, wedges, LOG["ward"]["secs"], S(h, 0x30)))
    if S(h, 0x30) != 0:
        return
    snd = sounds_in(A_WING, t0)
    gore = bedroom_gore(h)
    res.check("ward: no blood in the bedrooms or on the beds (splats/pools at |z| > 310)", not gore, str(gore[:6]))
    for what, keys in (("a foe spots Mario", ("GOOMBA_ALERT",)), ("a foe's windup (the cue to dodge)", ("ACTION_THROW", "ACTION_SPIN")),
                       ("a foe's strike", ("SWISH",)),
                       ("a blow lands on a foe", ("HIT",)), ("a foe goes down", ("DYING", "ENEMY_DEATH")),
                       ("Mario is hurt", ("ATTACKED", "OOOF", "HAHA", "ON_FIRE")), ("a coin", ("COIN",))):
        res.check("ward: %s is heard" % what, any(any(kk in x for kk in keys) for x in snd), "")
    # the bookcase: the last one down shows it; he walks there and punches it
    for _ in range(140):
        yield from frames(h, 1)
    shot(h, "d4_ward_after")
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")      # (the overlay's goal: 120 in front of the bookcase)
    wall = [o for o in range(T.N_OBJS) if h.u32(h.syms["gObjectPool"] + o * T.OBJ_SIZE + 0x20C) == h.syms["bhvE64tWall"]]
    wo = h.syms["gObjectPool"] + wall[0] * T.OBJ_SIZE if wall else None
    wx, wz = (h.f32(wo + 0xA0), h.f32(wo + 0xA8)) if wo else (gx, gz)
    ux, uz = gx - wx, gz - wz
    ul = math.hypot(ux, uz) or 1.0
    ux, uz = ux / ul, uz / ul           # (out of its front)
    tb = st["t"]
    for f in range(20):
        if S(h, 0x38):
            break
        # a player walks up to it and punches: in front, about an arm's length off its face
        for _ in range(120):      # (out of a bedroom first, through its doorway)
            x, y, z = E.pos(h)
            if abs(z) <= 250:
                break
            xc = round(x / 1100.0) * 1100.0
            h.press(0, stick_to(h, xc, z, 70) if abs(x - xc) > 80 else stick_to(h, xc, 0, 70))
            yield from frames(h, 1)
        yield from walk_to(h, wx + ux * 110, wz + uz * 110, 300, radius=25)
        h.press(H.B, stick_to(h, wx, wz, 20))
        yield from frames(h, 3)
        h.release()
        yield from frames(h, 12)
    res.check("ward: the bookcase breaks under his punches", S(h, 0x38) == 1, "hits %d" % S(h, 0x34))
    yield from frames(h, 40)
    shot(h, "d5_ward_passage")
    snd = sounds_in(A_WING, tb)
    note("bookcase sounds: %s" % ", ".join(snd))
    for f in range(400):
        if area(h) == A_STAIR:
            break
        h.press(0, stick_to(h, wx + 300, wz, 70))
        yield from frames(h, 1)
    h.release()
    res.check("ward: through the passage to the stair", area(h) == A_STAIR, "area %d" % area(h))


def st_stair_entry(h):
    yield from frames(h, 40)
    shot(h, "e1_stair_arrive")
    yield from frames(h, 140)
    shot(h, "e2_stair")
    yield from frames(h, 60)


def check_music():
    for a, want in ((A_LODGE, "SEQ_E64_LODGE"), (A_WING, "SEQ_E64_WING"), (A_STAIR, "SEQ_E64_STAIR")):
        rows = [r for r in LOG["music"] if r[1] == a]
        if not rows:
            continue
        t0 = rows[0][0]
        late = [r for r in rows if r[0] - t0 > 45 and r[4]]     # (in play: not a warp's fade, a death, a reload)
        ok = [r for r in late if r[2] == want]
        silent, run, worst = 0, 0, 0
        for r in late:
            run = run + 10 if r[3] < 300 else 0
            worst = max(worst, run)
        res.check("music: %s plays %s" % (AREA_NAME[a], want), late and len(ok) >= 0.9 * len(late),
                  "%d of %d samples, seqs %s" % (len(ok), len(late), sorted(set(str(r[2]) for r in late))))
        res.check("music: no dead silence over 3 s in the %s" % AREA_NAME[a], worst <= 90, "longest quiet %d frames" % worst)


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    mark("map")
    yield from st_door(h)
    if os.environ.get("TQA_ONLY") == "ward":
        # (debugging the ward alone: the debug warp to its arrival -- not a verdict run)
        yield from frames(h, 200)
        h.w32(h.syms["gE64Temple"] + 0x60, 3 << 8)
        for _ in range(900):
            yield from frames(h, 1)
            if area(h) == A_WING and E.play_mode(h) == 0:
                break
        yield from st_ward(h)
        if area(h) == A_STAIR:
            yield from st_stair_entry(h)
        mark("end")
        check_music()
        return
    yield from st_lodge(h)
    h.w32(h.syms["gE64Temple"] + 0x60, (1 << 14) | (1 << 13))   # (the party: straight to the blade, the guests peaceful)
    yield from st_party_exit(h)
    if area(h) == A_WING:
        yield from st_ward(h)
    if area(h) == A_STAIR:
        yield from st_stair_entry(h)
    mark("end")
    check_music()


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)
json.dump(LOG, open(os.path.join(OUT, "tqa_log.json"), "w"), indent=0)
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
    ms = LOG["marks"]
    for (name, a, _), (_, b, _) in zip(ms, ms[1:]):
        if name in ("lodge", "party", "wing", "stair") and b > a:
            wav(os.path.join(OUT, "tqa_%s.wav" % name), raw[a:b])
            print("wrote", os.path.join(OUT, "tqa_%s.wav" % name), "%.1f s" % ((b - a) / 4.0 / rate))
    os.remove(RAW)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
