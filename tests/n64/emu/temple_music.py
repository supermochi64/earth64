#!/usr/bin/env python3
"""The temple's music (tools/music/lodge.mjs, party.mjs, wing.mjs, stair.mjs, moloch.mjs), played in the temple
itself on a map ROM with the lsj_temple door (tools/generate.mjs --scene out/scenes/lsj):
  - in each area (the debug warps, gE64Temple.test bits 8-11) the level's sequence player plays that area's own
    sequence, and its notes sound;
  - the party (e64t_party.c), entered the normal way (the lodge's altar pushed, down its hole): its club music
    (SEQ_E64_PARTY, party.mjs) plays from the first frames, with notes sounding, through the couples' kissing and the
    stares; it stops dead on the host's line (gTParty.dropAt, the line on the screen that frame) and the room stays
    silent until Mario pulls the blade; the fight's music (party_fight.mjs) hits within a few frames of the blade;
    a death in the duel reloads the party: the club again, dead on "Back again?", the hit on the next pull;
  - it is still playing after SECS (it loops: no jingle that ends);
  - the sound effects still sound beside it: Mario's jump and punch (the sound player stays in the persistent pool);
  - the pit: the stair's music goes on until the idol wakes; the boss theme starts at its roar; the final phase
    (gE64Temple.test bit 1: straight to phase III, the same code path as the fight's) switches to the final theme.

   python3 tests/n64/emu/temple_music.py ROM OUT [--secs 65] [--areas lodge,party,wing,stair,pit] [--record]
   --record: also OUT/temple_music.wav (the dumpaudio plugin) and OUT/temple_<area>.wav cut per area
             (temple_party.wav: the entry -> the club -> the host's line -> the pull -> 3 s of the hit), and the party's
             output measured: the club, the silence after the drop and the hit by their RMS;
             temple_party_retry.wav: a death in the duel, the reload, "Back again?", the next pull
Exit 0 and "RESULT PASS" when every check passes."""
import json
import math
import os
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
ROM, OUT = sys.argv[1], sys.argv[2]
SECS = float(sys.argv[sys.argv.index("--secs") + 1]) if "--secs" in sys.argv else 65.0
AREAS = (sys.argv[sys.argv.index("--areas") + 1] if "--areas" in sys.argv else "lodge,party,wing,stair,pit").split(",")
RECORD = "--record" in sys.argv
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_temple_music.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

res = E.Result("temple music")
SEQ_IDS = {}            # include/seq_ids.h, read from the decomp tree the ROM was built from
for ln in open(os.path.join(E.OUT, "base", "sm64", "include", "seq_ids.h")):
    ln = ln.strip()
    if ln.startswith("SEQ_") and "," in ln:
        SEQ_IDS[ln.split(",")[0]] = len(SEQ_IDS) + 1   # (SEQ_SOUND_PLAYER is 0: counted below)
SEQ_IDS = {k: v - 1 for k, v in SEQ_IDS.items()}
assert SEQ_IDS.get("SEQ_SOUND_PLAYER") == 0, "seq_ids.h not parsed"
AREA = {"lodge": (1, "SEQ_E64_LODGE"), "party": (2, "SEQ_E64_PARTY"), "wing": (3, "SEQ_E64_WING"),
        "stair": (4, "SEQ_E64_STAIR"), "pit": (5, "SEQ_E64_STAIR")}
LEVEL_TEMPLE = 24
LEVEL_PLAYER, SFX_PLAYER = 0, 2
marks = []              # (name, byte offset in RAW) -- the cut points of the per-area WAVs
points = {}             # the party's moments: name -> byte offset in RAW (its output's RMS, --record)
timeline = []           # (area, second, seq, loudness)

data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
import struct  # noqa: E402
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
assert door is not None, "the ROM has no temple door (make it from out/scenes/special/little_st_james)"
_, dx, dy, dz, dyaw, k = door
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def player(h, i):
    p = h.syms["gSequencePlayers"] + 0x140 * i
    return dict(enabled=bool(h.u8(p) & 0x80), seq=h.u8(p + 5), chans=[h.u32(p + 0x2C + 4 * c) for c in range(16)])


def loudness(h, chans):
    """the loudest envelope (ADSR current, 0..32767) among the notes playing on these channels"""
    notes, best = h.u32(h.syms["gNotes"]), 0
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        n = notes + 0xC0 * i
        layer = h.u32(n + 0x2C)
        if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) in chans:
            best = max(best, h.s16(n + 0x5A))
    return best


def persistent_seqs(h):
    a = h.syms["gSeqLoadedPool"]
    return [h.s32(a + 0x14 + 12 * i + 8) for i in range(min(h.u32(a), 32))]


def awake(h):
    """Mario kept awake and healthy (asleep, SM64 turns the music down)"""
    ms = h.syms["gMarioStates"]
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)
    h.w16(ms + 0xAE, 0x880)


def raw_at():
    return os.path.getsize(RAW) if RECORD and os.path.exists(RAW) else 0


def mark(name):
    marks.append((name, raw_at()))


def listen(h, name, seq_name, secs):
    """SECS of the level player: its sequence, its loudness; returns (loudest, loudest in the last 10 s)"""
    want = SEQ_IDS[seq_name]
    loud, late, wrong = 0, 0, None
    frames = int(secs * 30)
    for f in range(frames):
        awake(h)
        yield 1
        if f % 10 == 0:
            pl = player(h, LEVEL_PLAYER)
            v = loudness(h, [ch for ch in pl["chans"] if ch]) if pl["enabled"] else 0
            timeline.append((name, round(f / 30.0, 2), pl["seq"], v))
            if pl["seq"] != want and wrong is None and f > 60:
                wrong = "seq 0x%02x at %.1f s" % (pl["seq"], f / 30.0)
            loud = max(loud, v)
            if f > frames - 300:
                late = max(late, v)
    pl = player(h, LEVEL_PLAYER)
    res.check("%s: the level plays %s (0x%02x)" % (name, seq_name, want), pl["enabled"] and pl["seq"] == want and wrong is None,
              "enabled %s seq 0x%02x %s" % (pl["enabled"], pl["seq"], wrong or ""))
    res.check("%s: its notes sound" % name, loud > 2000, "ADSR max %d" % loud)
    if secs >= 30:
        res.check("%s: still playing after %d s (it loops)" % (name, secs), late > 500, "ADSR in the last 10 s %d" % late)
    return loud, late


def sfx(h, name):
    """Mario's jump and punch (the party: the katana's cut) still sound beside the music (the sound player's channels)"""
    jump = punch = 0
    for i in range(40):
        awake(h)
        h.press(H.A if i < 4 else 0)
        yield 1
        jump = max(jump, loudness(h, [ch for ch in player(h, SFX_PLAYER)["chans"] if ch]))
    h.release()
    yield 30
    for i in range(30):
        if i == 0:
            awake(h)    # (not during the cut: awake() zeroes the action timer, and the katana's swish waits for its windup)
        h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
        h.press(H.B if i < 3 else 0)
        yield 1
        punch = max(punch, loudness(h, [ch for ch in player(h, SFX_PLAYER)["chans"] if ch]))
    h.release()
    res.check("%s: Mario's jump and punch still sound" % name, jump > 10000 and punch > 10000, "ADSR jump %d punch %d" % (jump, punch))
    res.check("%s: the sound player stays in the persistent pool" % name, 0 in persistent_seqs(h), str(persistent_seqs(h)))


def wait_area(h, a, frames=600):
    for _ in range(frames):
        awake(h)
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def enter(h):
    """into the temple: Mario walks into the shut door (test_temple.py st_door)"""
    E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    # (the lodge's entrance cinematic: the door opens, Mario walks in, it shuts)
    for f in range(400):
        awake(h)
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple", E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1, "level %d area %d" % (E.level(h), S(h, 0x04)))
    for name in AREAS:
        a, seq_name = AREA[name]
        if name == "party" and S(h, 0x04) == 1:
            yield from down_the_hole(h)     # (the normal way in: the lodge's altar)
        elif S(h, 0x04) != a:
            # (the debug warp to the area's arrival: the same node the altar's hole lands on)
            h.w32(h.syms["gE64Temple"] + 0x60, a << 8)
            yield from (arrive(h, a) if name == "party" else wait_area(h, a))
        res.check("%s: arrived" % name, S(h, 0x04) == a, "area %d" % S(h, 0x04))
        if name == "pit":
            yield from pit(h)
            continue
        if name == "party":
            yield from party(h)
            continue
        mark(name)
        yield from listen(h, name, seq_name, SECS)
        yield from sfx(h, name)
    mark("end")


club_seen = {}          # the party's arrival: its first frame (gTFrame) and the club's first notes, watched every frame


def watch_club(h):
    if E.level(h) != LEVEL_TEMPLE or S(h, 0x04) != 2 or S(h, 0x64) < 1:
        return
    tf = h.u32(h.syms["gTFrame"])
    club_seen.setdefault("first", tf - (S(h, 0x64) - 1))
    pl = player(h, LEVEL_PLAYER)
    if "onset" not in club_seen and pl["enabled"] and pl["seq"] == SEQ_IDS["SEQ_E64_PARTY"] \
            and loudness(h, [ch for ch in pl["chans"] if ch]) > 2000:
        club_seen["onset"] = tf


def arrive(h, a, frames=600):
    """till the area's first frame (no awake(): the party's intro holds Mario itself)"""
    for _ in range(frames):
        yield 1
        watch_club(h)
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == a and S(h, 0) == 1:
            break


def down_the_hole(h):
    """the lodge's way down, as a player takes it (test_temple.py st_lodge): push the altar east, walk into its hole"""
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    E.set_pos(h, gx - 180, 0, gz)
    h.w16(h.syms["gMarioStates"] + 0x2E, 0x4000)
    yield 20
    for f in range(400):
        h.press(0, E.stick_to(h, gx + 3000, gz, 80))
        yield 1
        watch_club(h)
        if S(h, 0x28, "f32") >= 170 or S(h, 0x04) != 1:
            break
    h.release()
    res.check("party: the lodge's altar pushed (the way down)", S(h, 0x28, "f32") >= 100 or S(h, 0x04) == 2, "%.0f units" % S(h, 0x28, "f32"))
    for _ in range(60):
        yield 1
        watch_club(h)
    for f in range(400):
        x, y, z = E.pos(h)
        if E.level(h) != LEVEL_TEMPLE or S(h, 0x04) != 1:
            break
        h.press(0, E.stick_to(h, gx, gz, 80) if math.hypot(gx - x, gz - z) > 20 else (0, 0))
        yield 1
        watch_club(h)
    h.release()
    yield from arrive(h, 2)


def subtitle(h):
    """the overlay's subtitle on the screen now (e64t_main.c sText.s)"""
    p = h.u32(h.syms["sText"])
    if not 0x80000000 <= p < 0x80800000:
        return ""
    b = bytearray()
    while len(b) < 80 and h.u8(p + len(b)):
        b.append(h.u8(p + len(b)))
    return b.decode("latin-1")


def party(h):
    """the masquerade (e64t_party.c): the club's music (party.mjs) from the first frames through the kissing and the
    stares; dead on the host's line; silence while Mario walks to the blade; the fight's music (party_fight.mjs) with
    the pull, its first hit within a few frames of the blade coming out"""
    P = h.syms["gTParty"]
    club = SEQ_IDS["SEQ_E64_PARTY"]
    tb = h.syms["gE64Temple"] + 0x60
    h.w32(tb, h.u32(tb) | (1 << 13))        # (the guests never strike: the fight's 65 s with Mario alive)
    mark("party")
    points["entry"] = raw_at()
    watch_club(h)
    t_entry = club_seen.get("first")        # (the area's first frame)
    onset, drop, line, drop_phase = club_seen.get("onset"), None, None, None
    club_loud, club_wrong, after = 0, None, 0
    for f in range(1200):
        h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
        yield 1
        tf = h.u32(h.syms["gTFrame"])
        pl = player(h, LEVEL_PLAYER)
        v = loudness(h, [ch for ch in pl["chans"] if ch]) if pl["enabled"] else 0
        d = h.s32(P + 0x4C)
        if f % 10 == 0:
            timeline.append(("party (the club)", round(f / 30.0, 2), pl["seq"], v))
        if d == 0:
            if onset is None and pl["enabled"] and pl["seq"] == club and v > 2000:
                onset = tf
            if onset is not None:
                club_loud = max(club_loud, v)
                if (not pl["enabled"] or pl["seq"] != club) and club_wrong is None:
                    club_wrong = "enabled %s seq 0x%02x at %d frames" % (pl["enabled"], pl["seq"], tf - t_entry)
        elif drop is None:
            drop, line = d, subtitle(h)
            drop_phase = h.s32(P)
            points["drop"] = raw_at()
        elif tf - drop >= 15:
            after = max(after, v)
        if h.s32(P) != 0 and drop is not None and tf - drop > 40:
            break       # (the intro over: the blade waits)
    res.check("party: the club's music (SEQ_E64_PARTY 0x%02x) starts with the entry (first notes within 45 frames of the area's first)" % club,
              onset is not None and t_entry is not None and onset - t_entry <= 45,
              "first notes %s frames after the area's first" % (None if onset is None or t_entry is None else onset - t_entry))
    res.check("party: it plays, notes sounding, till the host's line", onset is not None and club_wrong is None and club_loud > 2000,
              "ADSR max %d, %s" % (club_loud, club_wrong or "the level player on it throughout"))
    res.check("party: it stops on the host's line, in the intro", drop is not None and drop_phase == 0 and line.startswith("You have seen too much"),
              "dropAt %s, phase %s, the line on screen: %r" % (drop, drop_phase, line))
    # the intro's end: Mario let go, the blade waits; silence till the pull
    for f in range(60):
        h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
        yield 1
        pl = player(h, LEVEL_PLAYER)
        after = max(after, loudness(h, [ch for ch in pl["chans"] if ch]) if pl["enabled"] else 0)
    E.set_pos(h, 0, 0, 100)
    h.w16(h.syms["gMarioStates"] + 0x2E, 0x8000)
    for f in range(20):
        yield 1
        pl = player(h, LEVEL_PLAYER)
        after = max(after, loudness(h, [ch for ch in pl["chans"] if ch]) if pl["enabled"] else 0)
    res.check("party: silent from the host's line to the pull (no level notes from 15 frames on)", after < 300 and h.s32(P) == 1,
              "loudest %d, phase %d" % (after, h.s32(P)))
    h.press(H.B)
    yield 2
    h.release()
    onset, out_at = None, None
    for f in range(200):
        awake(h)
        yield 1
        tf = h.u32(h.syms["gTFrame"])
        if out_at is None and h.s32(P + 0x18):
            out_at = h.s32(P + 0x18)
            points["pull"] = raw_at()
        pl = player(h, LEVEL_PLAYER)
        if onset is None and pl["enabled"] and pl["seq"] == SEQ_IDS["SEQ_E64_PARTY_FIGHT"] and loudness(h, [ch for ch in pl["chans"] if ch]) > 2000:
            onset = tf
        if out_at is not None and tf - out_at >= 90:
            break       # (3 s of the hit in temple_party.wav)
    res.check("party: the fight's music hits with the pulled blade (within 4 frames)",
              onset is not None and out_at is not None and abs(onset - out_at) <= 4, "first notes at frame %s, blade out at %s" % (onset, out_at))
    points["fight"] = raw_at()
    mark("party_fight")
    yield from listen(h, "party (the fight)", "SEQ_E64_PARTY_FIGHT", SECS)
    yield from sfx(h, "party")
    yield from party_retry(h)


def party_retry(h):
    """a death in the duel reloads the party (node 0x0B): the club's music again from the reload, dead on the host's
    "Back again?", silence, the fight's music on the next pull"""
    P = h.syms["gTParty"]
    club_seen.clear()
    mark("party_retry")
    h.w16(h.syms["gMarioStates"] + 0xAE, 0xFF)     # (dead: the level reloads at the party's 0x0B)
    for f in range(600):
        yield 1
        if E.level(h) != LEVEL_TEMPLE or S(h, 0x64) < 5:
            break
    for f in range(600):
        yield 1
        watch_club(h)
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 2 and S(h, 0) == 1 and S(h, 0x64) > 5:
            break
    drop, line, club_loud, after = None, None, 0, 0
    for f in range(600):
        h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)
        yield 1
        watch_club(h)
        pl = player(h, LEVEL_PLAYER)
        v = loudness(h, [ch for ch in pl["chans"] if ch]) if pl["enabled"] else 0
        d = h.s32(P + 0x4C)
        if d == 0 and pl["seq"] == SEQ_IDS["SEQ_E64_PARTY"]:
            club_loud = max(club_loud, v)
        elif d and drop is None:
            drop, line = d, subtitle(h)
        elif d and h.u32(h.syms["gTFrame"]) - d >= 15:
            after = max(after, v)
        if h.s32(P) == 1 and drop is not None and h.u32(h.syms["gTFrame"]) - drop > 40:
            break
    first, onset = club_seen.get("first"), club_seen.get("onset")
    res.check("party, after a death: the club's music again from the reload (first notes within 45 frames)",
              first is not None and onset is not None and onset - first <= 45 and club_loud > 2000,
              "first notes %s frames after the area's first, ADSR max %d" % (None if first is None or onset is None else onset - first, club_loud))
    res.check("party, after a death: it stops on the host's \"Back again?\", silence after it",
              drop is not None and (line or "").startswith("Back again") and after < 300 and h.s32(P) == 1,
              "dropAt %s, the line %r, loudest after %d, phase %d" % (drop, line, after, h.s32(P)))
    E.set_pos(h, 0, 0, 100)
    h.w16(h.syms["gMarioStates"] + 0x2E, 0x8000)
    yield 20
    h.press(H.B)
    yield 2
    h.release()
    onset, out_at = None, None
    for f in range(200):
        awake(h)
        yield 1
        tf = h.u32(h.syms["gTFrame"])
        if out_at is None and h.s32(P + 0x18):
            out_at = h.s32(P + 0x18)
        pl = player(h, LEVEL_PLAYER)
        if onset is None and pl["enabled"] and pl["seq"] == SEQ_IDS["SEQ_E64_PARTY_FIGHT"] and loudness(h, [ch for ch in pl["chans"] if ch]) > 2000:
            onset = tf
        if out_at is not None and tf - out_at >= 60:
            break
    res.check("party, after a death: the fight's music hits with the next pull (within 4 frames)",
              onset is not None and out_at is not None and abs(onset - out_at) <= 4, "first notes at frame %s, blade out at %s" % (onset, out_at))


def pit(h):
    """the stair's music goes on in the pit; the idol wakes (Mario walks up), its roar starts the boss theme; then the
    final phase's theme"""
    mark("pit_wait")
    yield from listen(h, "pit (before the fight)", "SEQ_E64_STAIR", 8)
    h.w32(h.syms["gE64Temple"] + 0x60, 1)    # (a stagger window lasts until hit: the fight stays calm-ish)
    E.set_pos(h, 0, 0, -600)                   # (the idol stands at z -1600 and wakes when Mario is closer than 1500)
    for f in range(200):
        awake(h)
        yield 1
        if S(h, 0x3C) >= 1:
            break
    res.check("pit: the idol wakes", S(h, 0x3C) >= 1, "phase %d" % S(h, 0x3C))
    mark("pit_intro")
    roar = None
    for f in range(460):
        awake(h)
        yield 1
        if roar is None and player(h, LEVEL_PLAYER)["seq"] == SEQ_IDS["SEQ_E64_MOLOCH"] and player(h, LEVEL_PLAYER)["enabled"]:
            roar = f
        if S(h, 0x3C) >= 2:
            break
    res.check("pit: the boss theme starts with the idol's roar (intro frame 154)", roar is not None and 140 <= roar <= 175,
              "boss seq from intro frame %s" % roar)
    mark("pit_fight")
    yield from listen(h, "pit (the fight)", "SEQ_E64_MOLOCH", SECS)
    yield from sfx(h, "pit")
    h.w32(h.syms["gE64Temple"] + 0x60, 1 | 2)   # (test: straight to phase III)
    yield 70                                    # (its fury: a silence, two heartbeats, then the last theme at 44)
    res.check("pit: phase III", S(h, 0x3C) == 4, "phase %d" % S(h, 0x3C))
    mark("pit_final")
    yield from listen(h, "pit (the last phase)", "SEQ_E64_MOLOCH_FINAL", SECS)


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)
json.dump(dict(marks=marks, timeline=timeline), open(os.path.join(OUT, "temple_music.json"), "w"))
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
    wav(os.path.join(OUT, "temple_music.wav"), raw)
    if {"entry", "drop", "pull", "fight"} <= set(points):
        import array

        def rms(a, b):
            a, b = a - a % 4, b - b % 4
            x = array.array("h", raw[a:b])
            if sys.byteorder == "big":
                x.byteswap()
            return math.sqrt(sum(v * v for v in x) / max(1, len(x)))
        sec = 4 * rate
        club = rms(points["entry"] + sec, points["drop"])
        hush = rms(points["drop"] + sec // 2, min(points["drop"] + 4 * sec, points["pull"]))
        hit = rms(points["pull"], points["fight"])
        print("party output RMS: club %.0f, after the host's line %.0f, the hit %.0f" % (club, hush, hit))
        res.check("party (output): the club's music is heard (RMS from 1 s in to the host's line)", club > 400, "RMS %.0f" % club)
        res.check("party (output): it drops on the host's line (RMS 0.5-4 s after, under a fifth of the club's)", hush < club / 5, "RMS %.0f vs %.0f" % (hush, club))
        res.check("party (output): the fight's music is heard after the pull", hit > 400, "RMS %.0f" % hit)
    for (name, a), (_, b) in zip(marks, marks[1:]):
        wav(os.path.join(OUT, "temple_%s.wav" % name), raw[a:b])
        print("wrote", os.path.join(OUT, "temple_%s.wav" % name), "%.1f s" % ((b - a) / 4.0 / rate))
    os.remove(RAW)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
