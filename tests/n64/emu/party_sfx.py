#!/usr/bin/env python3
"""The party duel's sound (docs/knowledge/engineering/sound.md "The party duel"), played and recorded in the temple on a
map ROM with the lsj_temple door: Mario pulls the blade from the dance floor and fights the masked guests with every
cut the katana has (the combo, the running lunge, the air spin, the Z+B dash), the guests strike back, parry, clash,
fall; then the floor cracks and a ground pound breaks it. The dumpaudio plugin records the emulated audio (never
E64_FAST), and gE64Sound's log says what each event played and when.

Checks:
  - every fight event the game counted got its sound: each cut and swing, every parry, clash, cut that landed, kill,
    sabre strike, hit on Mario; the scrape and ring of the pull, the falls, the gore, the cracks (gE64Sound.evCount
    against gTParty's counters, and the log's samples are the event's own);
  - the recording has a transient at each logged sound (--solo: the music muted, the effects alone): its loudest 30 ms
    in the 30..300 ms after the frame (the audio runs ~108 ms behind) at least 6 dB over the 150 ms before, or loud;
  - with the music (default): the strikes stand over the music -- the impacts' loudest 30 ms against the music bed
    (30 ms windows with no event near). tests/base/test_temple_sfx.py also sets the two recordings side by side: each
    strike's effect (solo) against the music playing under it (mix minus solo).

   python3 tests/n64/emu/party_sfx.py ROM OUT [--solo] [--frames N]
   writes OUT/duel_audio.wav (from the pull to the fall through the floor), OUT/events.json, OUT/events.txt;
   --intro: the party's intro alone (the guests draw: seven sabres sounded, heard), OUT/intro_audio.wav
   Every run fails on clipping: either side at >= 0.995 of full scale from the party's entry on.
Exit 0 and "RESULT PASS" when every check passes."""
import json
import math
import os
import struct
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
ROM, OUT = sys.argv[1], sys.argv[2]
SOLO = "--solo" in sys.argv
INTRO = "--intro" in sys.argv   # (the party's intro alone: the guests' sabres drawn; no duel)
MAXF = int(sys.argv[sys.argv.index("--frames") + 1]) if "--frames" in sys.argv else 6000
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_duel.raw")
os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
os.environ["DUMPAUDIO_FILE"] = RAW
os.environ.pop("E64_FAST", None)        # (E64_FAST skips the audio lists: nothing would be recorded)
if os.path.exists(RAW):
    os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

res = E.Result("party sfx" + (" (solo)" if SOLO else ""))
LEVEL_TEMPLE = 24
P_INTRO, P_WAIT, P_PULL, P_FIGHT, P_FINALE, P_OPEN = range(6)
EV = ["cut", "lunge", "spin", "dash", "sabre", "clash", "parry", "flesh", "kill", "gore", "fall", "scrape", "ring",
      "crack", "hurt", "draw"]
SND = ["cut_light", "cut_heavy", "spin", "clash", "parry", "flesh", "flesh_heavy", "gore", "fall", "scrape", "ring",
       "cut_light_b", "cut_heavy_b", "clash_b", "flesh_b", "flesh_heavy_b", "gore_b", "crack"]
DUEL0 = 51          # E64_SND_DUEL (e64_sound.h): after the engine .. the townspeople's 24 cries
PEOPLE0 = 27
CRIES = ["ow", "ugh", "agh", "down", "scream", "help"]
VOICES = ["man_a", "man_b", "woman_a", "woman_b"]
# each event's samples (e64_sound.c sDuel)
OWN = {"cut": {"cut_light", "cut_light_b", "cut_heavy", "cut_heavy_b"}, "lunge": {"cut_heavy", "cut_heavy_b"},
       "spin": {"spin"}, "dash": {"spin"}, "sabre": {"cut_heavy", "cut_heavy_b"}, "clash": {"clash", "clash_b"},
       "parry": {"parry"}, "flesh": {"flesh", "flesh_b"}, "kill": {"flesh_heavy", "flesh_heavy_b"},
       "gore": {"gore", "gore_b"}, "fall": {"fall"}, "scrape": {"scrape"}, "ring": {"ring"}, "crack": {"crack"},
       "hurt": {"flesh", "flesh_b"}, "draw": {"ring"}}

data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
assert door is not None, "the ROM has no temple door (make it from out/scenes/special/little_st_james)"
_, dx, dy, dz, dyaw, k = door
k = k or 100
s_, c_ = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)

pos_at = {}             # gGlobalTimer -> bytes recorded so far (the event's place in the recording)
log = []                # (frame, event, sample, voice, vol)
counts = {}
marks = {}


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def P(h, off):
    return h.s32(h.syms["gTParty"] + off)


def snd(h, off):
    return h.syms["gE64Sound"] + off


def heal(h):
    # (health only: writing the action's state / timer every frame -- temple_music.py's awake() -- holds every katana
    #  cut at its frame 0, and no cut ever swings)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x880)


_seen = [0]


levels = {}


def tick(h):
    """one frame's bookkeeping: where the recording is, the sound log's new entries"""
    t = h.u32(h.syms["gGlobalTimer"])
    if t not in pos_at:
        pos_at[t] = os.path.getsize(RAW) if os.path.exists(RAW) else 0
    n = h.s32(snd(h, 0xB8))
    for i in range(max(_seen[0], n - 32), n):
        a = snd(h, 0xBC + 8 * (i & 31))
        log.append((h.u32(a), h.u8(a + 4), h.u8(a + 5), struct.unpack("b", bytes([h.u8(a + 6)]))[0], h.u8(a + 7)))
    _seen[0] = n
    for i in range(max(0, n - 24), n):     # (each start's note level, written 3 frames on: e64_sound.c pool_watch)
        levels[i] = h.u8(snd(h, 0x1C4 + (i & 31)))


def step(h, n=1):
    for _ in range(n):
        heal(h)
        yield 1
        tick(h)


def yaw_to(h, yaw):
    h.w16(h.syms["gMarioStates"] + 0x2E, yaw & 0xFFFF)


def enter(h):
    """into the temple: Mario walks into the shut door (test_temple.py st_door)"""
    E.set_pos(h, dx + s_ * 7 * k, dy + 30, dz + c_ * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s_ * 4 * k, dz - c_ * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    for _ in range(600):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1 and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def tap(h, keys, hold, after, stick=(0, 0)):
    h.press(keys, stick)
    yield from step(h, hold)
    h.release()
    yield from step(h, after)


def fight(h):
    """the duel: the nearest guest standing, each engagement a different cut"""
    moves = ["combo", "combo", "lunge", "spin", "combo", "dash", "combo", "spin", "lunge", "combo"]
    mi = 0
    kills, since = -1, 0
    for f in range(MAXF):
        if P(h, 0) != P_FIGHT:
            return
        since += 1
        if P(h, 0x10) != kills:
            kills, since = P(h, 0x10), 0
            print("duel f%d kills %d host %d blocks %d clashes %d strikes %d hits on Mario %d sounds %d" % (
                f, kills, P(h, 0x14), P(h, 0x24), P(h, 0x28), P(h, 0x2C), P(h, 0x30), h.s32(snd(h, 0x88))), flush=True)
        if since > 2500:
            print("duel: no kill in 2500 steps, giving up", flush=True)
            return
        ex, ez = S(h, 0x80, "f32"), S(h, 0x88, "f32")
        x, y, z = E.pos(h)
        d = math.hypot(ex - x, ez - z)
        if ex == 0 and ez == 0:
            yield from step(h)
            continue
        mv = moves[mi % len(moves)]
        face = int(math.atan2(ex - x, ez - z) / math.pi * 32768)
        if mv == "lunge":
            # (the lunge: B while running, forward speed over 22 -- a run-up of ~20 game frames: away first, then in)
            for _ in range(30):
                x, y, z = E.pos(h)
                h.press(0, E.stick_to(h, 2 * x - ex, 2 * z - ez, 80))
                yield from step(h)
            for n in range(90):
                x, y, z = E.pos(h)
                ex, ez = S(h, 0x80, "f32"), S(h, 0x88, "f32")
                h.press(0, E.stick_to(h, ex, ez, 80))
                yield from step(h)
                fv = h.f32(h.syms["gMarioStates"] + 0x54)
                if fv > 24 and math.hypot(ex - x, ez - z) < 300:
                    break
            yield from tap(h, H.B, 2, 24, E.stick_to(h, ex, ez, 80))
            mi += 1
            continue
        if d > 190:
            h.press(0, E.stick_to(h, ex, ez, 80))
            yield from step(h)
            continue
        h.release()
        yaw_to(h, face)
        yield from step(h)
        if mv == "combo":
            for _ in range(3):
                yield from tap(h, H.B, 2, 5)
            yield from step(h, 10)
        elif mv == "spin":
            yield from tap(h, H.A, 3, 5)
            yield from tap(h, H.B, 2, 30)
        elif mv == "dash":
            h.press(H.Z)
            yield from step(h, 2)
            h.press(H.Z | H.B)
            yield from step(h, 2)
            h.release()
            yield from step(h, 40)
        mi += 1


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple", E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1, "level %d area %d" % (E.level(h), S(h, 0x04)))
    # (the party; the duel's runs skip its intro -- the blade waits -- the --intro run plays it: the sabres drawn)
    h.w32(h.syms["gE64Temple"] + 0x60, (2 << 8) | (0 if INTRO else 1 << 14))
    for _ in range(600):
        yield 1
        if S(h, 0x04) == 2 and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    res.check("the party", S(h, 0x04) == 2, "area %d" % S(h, 0x04))
    if SOLO:
        h.w32(snd(h, 0x4C), 1)      # (the level's music muted: the effects alone)
    marks["party"] = pos_at[max(pos_at)] if pos_at else 0
    # the intro, to the blade waiting: the host's line, the guests drawing (a ripple of blades)
    for _ in range(900):
        yield from step(h)
        if P(h, 0) == P_WAIT:
            break
    res.check("the intro played to the blade waiting (phase WAIT)", P(h, 0) == P_WAIT, "phase %d t %d" % (P(h, 0), P(h, 4)))
    yield from step(h, 60)
    if INTRO:
        marks["pull"] = marks["party"]
        marks["end"] = pos_at[max(pos_at)]
        read_counts(h)
        return
    # the pull: at the blade, B
    E.set_pos(h, 0, 0, 100)
    yaw_to(h, 0x8000)
    yield from step(h, 20)
    marks["pull"] = pos_at[max(pos_at)]
    h.press(H.B)
    yield from step(h, 2)
    h.release()
    for _ in range(200):
        yield from step(h)
        if P(h, 0) == P_FIGHT and P(h, 4) > 30:
            break
    res.check("the blade pulled: the duel", P(h, 0) == P_FIGHT, "phase %d" % P(h, 0))
    yield from fight(h)
    h.release()
    res.check("the duel won (all seven down)", P(h, 0) in (P_FINALE, P_OPEN) and P(h, 0x10) == 7,
              "phase %d kills %d host %d" % (P(h, 0), P(h, 0x10), P(h, 0x14)))
    for _ in range(420):
        yield from step(h)
        if P(h, 0) == P_OPEN:
            break
    res.check("the floor cracked", P(h, 0x20) == 1, "crack %d" % P(h, 0x20))
    px, pz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    for _ in range(300):
        x, y, z = E.pos(h)
        if math.hypot(px - x, pz - z) < 40:
            break
        h.press(0, E.stick_to(h, px, pz, 40 if math.hypot(px - x, pz - z) < 150 else 80))
        yield from step(h)
    h.release()
    yield from step(h, 20)
    yield from tap(h, H.A, 3, 12)
    yield from tap(h, H.Z, 3, 2)
    for _ in range(60):
        yield from step(h)
        if S(h, 0x2C) or S(h, 0x04) != 2:
            break
    yield from step(h, 30)
    marks["end"] = pos_at[max(pos_at)]
    read_counts(h)


def read_counts(h):
    for name, off in (("blocks", 0x24), ("clashes", 0x28), ("strikes", 0x2C), ("hitsOnMario", 0x30), ("kills", 0x10), ("griefs", 0x44)):
        counts[name] = P(h, off)
    counts["evCount"] = {EV[i]: h.u16(snd(h, 0x98 + 2 * i)) for i in range(16)}
    counts["sfx"], counts["refused"], counts["poolMax"] = h.s32(snd(h, 0x88)), h.s32(snd(h, 0x8C)), h.s32(snd(h, 0x94))
    counts["cries"], counts["cryRefused"] = h.s32(snd(h, 0x58)), h.s32(snd(h, 0x60))
    counts["retries"], counts["retryWhy"] = h.s32(snd(h, 0x1BC)), h.s32(snd(h, 0x1C0))
    counts["limited"] = h.s32(snd(h, 0x20C))


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=90)

# ---------------------------------------------------------------------------------------------------- the recording
rate = 32000
try:
    rate = int(open(RAW + ".rate").read().split()[-1])
except (OSError, ValueError, IndexError):
    pass
raw = open(RAW, "rb").read() if os.path.exists(RAW) else b""
a0, a1 = marks.get("pull", 0), marks.get("end", len(raw))
a0 -= a0 % 4
a1 -= a1 % 4
with wave.open(os.path.join(OUT, "intro_audio.wav" if INTRO else "duel_audio.wav"), "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(raw[a0:a1])
if os.path.exists(RAW):
    os.remove(RAW)
import numpy as np  # noqa: E402

x = np.frombuffer(raw[:len(raw) - len(raw) % 4], "<i2").reshape(-1, 2).astype(np.float64).mean(1) / 32768.0


def name_of(sn):
    if sn >= DUEL0:
        return SND[sn - DUEL0] if sn - DUEL0 < len(SND) else "?%d" % sn
    if sn >= PEOPLE0:
        return "cry_%s_%s" % (VOICES[(sn - PEOPLE0) // 6], CRIES[(sn - PEOPLE0) % 6])
    return "snd%d" % sn


def rms_db(a):
    return 20 * math.log10(math.sqrt(float(np.mean(a * a))) + 1e-9) if len(a) else -180.0


def at(frame):
    """the sample index of a game frame's sound (the recording's size when the frame ended)"""
    if frame in pos_at:
        return pos_at[frame] // 4
    ks = [f for f in pos_at if f <= frame]
    return pos_at[max(ks)] // 4 if ks else 0


events = []
for li, (fr, ev, sn, voice, vol) in enumerate(log):
    evn = EV[ev] if ev < len(EV) else "cry"
    events.append(dict(frame=fr, event=evn, sample=name_of(sn), voice=voice, vol=round(vol / 255.0, 2), at=at(fr),
                       level=levels.get(li, -1)))
# The game logs a sound in the frame it starts it; the audio thread renders it ~100 ms later (measured: 108 ms median
# from the logged frame's end to the onset, the dump's buffering included). So each event is measured in the window
# 30..300 ms after its frame: its loudest 30 ms (short-term power) against the 150 ms before the frame.
SW = int(0.03 * rate)
pw = np.convolve(x * x, np.ones(SW) / SW, mode="same") if len(x) else np.zeros(0)
LO, HI = int(0.03 * rate), int(0.30 * rate)
evs = sorted(events, key=lambda e: e["at"])
starts = [e["at"] for e in evs]
quiet_ok, n_checked, misses = 0, 0, []
for e in evs:
    i = e["at"]
    pre = x[max(0, i - int(0.15 * rate)):i + int(0.02 * rate)]
    w = pw[i + LO:i + HI]
    k = int(np.argmax(w)) if len(w) else 0
    e["peak_db"] = round(10 * math.log10(float(w[k]) + 1e-12), 1) if len(w) else -120.0
    e["onset_ms"] = round(1000.0 * (LO + k) / rate)
    e["pre_db"] = round(rms_db(pre), 1)
    e["rel"] = round((i - a0 // 4) / rate, 3)
    # isolated: nothing else started in the 150 ms before it (its window is its own)
    e["isolated"] = not any(0 < i - s < int(0.15 * rate) for s in starts)
    if e["event"] in ("scrape", "draw"):
        continue
    n_checked += 1
    ok = (e["peak_db"] >= e["pre_db"] + 6.0) or e["peak_db"] > -22.0 or (not e["isolated"] and e["peak_db"] > -28.0)
    if ok:
        quiet_ok += 1
    else:
        misses.append(e)
json.dump(dict(events=events, counts=counts, rate=rate, solo=SOLO), open(os.path.join(OUT, "events.json"), "w"), indent=1)
with open(os.path.join(OUT, "events.txt"), "w") as f:
    f.write("time(s)  event   sample                     vol  peak dB  pre dB  note  (peak: the loudest 30 ms, 30-300 ms after; note: its target volume 3 frames on)\n")
    for e in evs:
        f.write("%7.2f  %-7s %-26s %.2f %6.1f %6.1f %4d%s\n" % (e["rel"], e["event"], e["sample"], e["vol"], e["peak_db"], e["pre_db"], e["level"],
                                                            "" if e["isolated"] else "  (overlaps)"))

# ---------------------------------------------------------------------------------------------------- the checks
ec = counts.get("evCount", {})
print("counts", json.dumps(counts), flush=True)
if INTRO:
    res.check("every guest's sabre drawn sounded (seven, a ripple of blades)", ec.get("draw", 0) == 7, "draws %d" % ec.get("draw", 0))
    dr = [e for e in evs if e["event"] == "draw"]
    res.check("each draw is heard (its loudest 30 ms over -40 dBFS; the ripple's first out of the silence, +6 dB)",
              len(dr) == 7 and all(e["peak_db"] > -40.0 for e in dr) and dr[0]["peak_db"] > dr[0]["pre_db"] + 6.0,
              str([(e["rel"], e["peak_db"], e["pre_db"]) for e in dr]))
if not INTRO:
    for name in ("cut", "sabre", "flesh", "kill", "gore", "fall", "scrape", "ring", "crack", "parry", "hurt"):
        res.check("event '%s' sounded" % name, ec.get(name, 0) > 0, "count %d" % ec.get(name, 0))
    for name in ("lunge", "spin", "dash"):
        res.check("Mario's %s sounded" % name, ec.get(name, 0) > 0, "count %d" % ec.get(name, 0))
    res.check("every parry sounded", ec.get("parry", 0) >= counts.get("blocks", 0) + 0 and counts.get("blocks", 0) > 0,
              "parries %d, sounds %d" % (counts.get("blocks", 0), ec.get("parry", 0)))
    res.check("every clash sounded", ec.get("clash", 0) == counts.get("clashes", -1), "clashes %d, sounds %d" % (counts.get("clashes", -1), ec.get("clash", 0)))
    res.check("every kill sounded (and its fall)", ec.get("kill", 0) == counts.get("kills", -1) and ec.get("fall", 0) >= counts.get("kills", 99),
              "kills %d, kill sounds %d, falls %d" % (counts.get("kills", -1), ec.get("kill", 0), ec.get("fall", 0)))
    res.check("every sabre strike sounded", ec.get("sabre", 0) >= counts.get("strikes", 1), "strikes %d, sounds %d" % (counts.get("strikes", -1), ec.get("sabre", 0)))
    res.check("every hit on Mario sounded", ec.get("hurt", 0) == counts.get("hitsOnMario", -1),
              "hits %d, sounds %d" % (counts.get("hitsOnMario", -1), ec.get("hurt", 0)))
    res.check("the crack sounded thrice + the panel's burst", ec.get("crack", 0) >= 4, "cracks %d" % ec.get("crack", 0))
    res.check("(nearly) every pool start made its note at once (the watchdog's restarts <= 1 %)",
              counts.get("retries", 0) <= max(2, counts.get("sfx", 0) // 100), "retries %d (last why %d)" % (counts.get("retries", 0), counts.get("retryWhy", 0)))
    # (the note's target volume per side is (velocity x pan volume) & 0x7F00 in the US mixer: no clamp, a channel volume
    #  over ~1.05 wraps it to nearly nothing. A full-volume start reads ~100-250 here; a wrapped one anything, often ~0)
    mute = [(e["frame"], e["event"], e["voice"], e["level"]) for e in events
            if e["voice"] >= 0 and e["vol"] >= 0.3 and e["event"] != "scrape" and 0 <= e["level"] < 3]
    res.check("every start made a sounding note (its target volume 3 frames on, not wrapped)", not mute, str(mute[:8]))
    wrong = [e for e in events if e["event"] in OWN and e["sample"] not in OWN[e["event"]]]
    res.check("each event played its own samples", not wrong, str(wrong[:3]))
    for ev in ("cut", "flesh", "gore", "kill", "clash", "sabre"):
        used = {e["sample"] for e in events if e["event"] == ev}
        if ec.get(ev, 0) >= 4 and len(OWN[ev]) > 1:
            res.check("'%s' varies its samples" % ev, len(used) >= 2, str(sorted(used)))
    res.check("the guests cry out (cries in the pool)", counts.get("cries", 0) >= counts.get("kills", 99), "cries %d" % counts.get("cries", 0))
    res.check("the recording has a transient at (nearly) every sound",
              n_checked > 20 and quiet_ok >= 0.9 * n_checked, "%d of %d; misses %s" % (quiet_ok, n_checked,
              [(m["rel"], m["event"], m["peak_db"], m["pre_db"]) for m in misses[:8]]))
seg = x[a0 // 4:a1 // 4]
# clipping: either side at (nearly) full scale, anywhere from the party's entry to the end (the mixer saturates)
st = np.abs(np.frombuffer(raw[:len(raw) - len(raw) % 4], "<i2").reshape(-1, 2).astype(np.float64) / 32768.0)
p0 = marks.get("party", a0) // 4
hot = np.where(st[p0:a1 // 4].max(1) >= 0.995)[0] + p0
clip = int(len(hot))
bursts = []
for i in hot:
    if bursts and i - bursts[-1][1] < int(0.05 * rate):
        bursts[-1][1] = i
        bursts[-1][2] += 1
    else:
        bursts.append([i, i, 1])
for b in bursts[:12]:
    t = (b[0] - a0 // 4) / rate
    near = ["%s %+.2f" % (e["event"], e["rel"] - t) for e in evs if -0.5 < e["rel"] - t < 0.05]
    print("  clip at %.2f s (from the pull): %d samples; sounds started before it: %s" % (t, b[2], ", ".join(near) or "none of ours"))
res.check("no clipping from the party's entry to the end (either side >= 0.995 of full scale)", clip == 0,
          "%d samples in %d bursts" % (clip, len(bursts)))
print("duel: %.1f s, RMS %.1f dBFS, peak %.3f, %d clipped samples" % (len(seg) / rate, rms_db(seg), float(np.max(np.abs(seg))) if len(seg) else 0, clip))
if not SOLO and not INTRO and len(seg):
    # the music bed: the 30 ms short-term power 0.5 s or more from any of our sounds (the music undocked)
    imp = [e for e in evs if e["event"] in ("flesh", "kill", "clash", "parry", "hurt", "crack")]
    bed = [10 * math.log10(float(pw[i]) + 1e-12) for i in range(a0 // 4, a1 // 4 - SW, SW)
           if all(abs(i - s) > int(0.5 * rate) for s in starts)]
    bed_db = float(np.median(bed)) if bed else -60.0
    over = [e["peak_db"] - bed_db for e in imp]
    print("music bed %.1f dBFS (%d windows); impacts' loudest 30 ms over it: median %+.1f dB, min %+.1f" % (
        bed_db, len(bed), float(np.median(over)) if over else 0, min(over) if over else 0))
    res.check("the strikes stand over the music (impacts' median >= +8 dB over the bed)",
              len(over) > 5 and float(np.median(over)) >= 8.0, "median %+.1f dB over %.1f" % (float(np.median(over)) if over else 0, bed_db))
    res.check("no strike is buried (each impact >= +3 dB over the bed)", over and min(over) >= 3.0, "min %+.1f" % (min(over) if over else 0))
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
