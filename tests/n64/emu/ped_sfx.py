#!/usr/bin/env python3
"""The open world's pedestrian kills, heard (docs/knowledge/engineering/sound.md "Pedestrian hits on the map"): a city
map (Manhattan midtown, its own music playing), townspeople put in front of Mario one scene at a time, and every way of
hurting them -- the fists (a jab, a jab that kills, the dive slam into two), the katana (a cut, the combo into three, the
running lunge, the Z+B dash through three, the air spin among three), the shotgun (a hit and a kill close and far, one
blast into three), the finishing blow on someone knocked down (the jab, the katana, the shotgun) and the car (a
slow bump, a fast run through three). The dumpaudio plugin records the emulated audio
(never E64_FAST); every frame's hits and kills (gE64Life) and the sound's log (gE64Sound) say when and what.

For each hit frame: the loudest 30 ms in the 30..400 ms after it (the audio runs ~100 ms behind the frame) and the RMS
there, against the 0.5 s before the frame (its RMS and its loudest 30 ms: the music under it). --solo mutes the music
(the effects alone): tests/base/test_ped_sfx.py runs both and sets each effect against the music under it.

   python3 tests/n64/emu/ped_sfx.py ROM OUT [--solo] [--scenes a,b,...] [--wavs]
   writes OUT/ped_audio.wav, OUT/events.json (hits, sounds, measurements), OUT/events.txt; --wavs: OUT/wav/<scene>.wav
Exit 0 and "RESULT PASS" when the run played every scene (the loudness checks are test_ped_sfx.py's)."""
import json
import math
import os
import struct
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--scenes"]
ROM, OUT = args[0], args[1]
SOLO = "--solo" in sys.argv
WAVS = "--wavs" in sys.argv
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_ped.raw")
os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
os.environ["DUMPAUDIO_FILE"] = RAW
os.environ.pop("E64_FAST", None)        # (E64_FAST skips the audio lists: nothing would be recorded)
if os.path.exists(RAW):
    os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

ALL = ["slam", "fist_hit", "fist_kill", "katana_cut", "katana_combo", "katana_lunge", "katana_dash", "katana_spin",
       "shotgun_kill_far", "shotgun_hit_close", "shotgun_kill_close", "shotgun_crowd", "shotgun_hit_far",
       "finish_jab", "finish_katana", "finish_shotgun", "car_bump", "car_kill"]
SCENES = sys.argv[sys.argv.index("--scenes") + 1].split(",") if "--scenes" in sys.argv else ALL
res = E.Result("ped sfx" + (" (solo)" if SOLO else ""))
P_STAND, P_HURT, P_FLEE, P_DEAD, P_DOWN = 2, 6, 7, 8, 9
EV = ["cut", "lunge", "spin", "dash", "sabre", "clash", "parry", "flesh", "kill", "gore", "fall", "scrape", "ring",
      "crack", "hurt", "draw", "cry", "punch", "thud"]

pos_at = {}             # gGlobalTimer -> bytes recorded so far
log = []                # the sound's log: (frame, ev, snd, voice, vol)
hits = []               # (frame, scene, new hits, new kills)
scene_at = {}           # scene -> (first byte, last byte) of the recording
counts = {}
cur = [None]
_seen = [0]
_life = [0, 0]


def L(h, off):
    return h.s32(h.syms["gE64Life"] + off)


def snd(h, off):
    return h.syms["gE64Sound"] + off


def tick(h):
    t = h.u32(h.syms["gGlobalTimer"])
    if t not in pos_at:
        pos_at[t] = os.path.getsize(RAW) if os.path.exists(RAW) else 0
    n = h.s32(snd(h, 0xB8))
    for i in range(max(_seen[0], n - 32), n):
        a = snd(h, 0xBC + 8 * (i & 31))
        log.append((h.u32(a), h.u8(a + 4), h.u8(a + 5), struct.unpack("b", bytes([h.u8(a + 6)]))[0], h.u8(a + 7)))
    _seen[0] = n
    hk = L(h, 0x88), L(h, 0x8C)
    if hk[0] != _life[0] or hk[1] != _life[1]:
        hits.append((t, cur[0], hk[0] - _life[0], hk[1] - _life[1]))
        _life[0], _life[1] = hk


def step(h, n=1):
    for _ in range(n):
        yield 1
        tick(h)


def tap(h, keys, hold, after, stick=(0, 0)):
    h.press(keys, stick)
    yield from step(h, hold)
    h.release()
    yield from step(h, after)


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    o = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            o.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32)))
    return o


def place(h, p, x, y, z, hp=3):
    """a person standing still at (x, y, z), full of life (test_punch.py's place, at any ground height)"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)                       # holdPose
    h.w16(a + 18, 30000)                 # timer: they stay
    h.wf32(a + 24, x)
    h.wf32(a + 28, y)
    h.wf32(a + 32, z)
    h.wf32(a + 104, y)                   # gy
    h.wf32(a + 108, y)                   # refY
    h.w8(a + 116, hp)
    h.w8(a + 117, 0)                     # hitCool
    h.w8(a + 118, 1)                     # noWay
    h.wf32(a + 124, 0.0)
    h.wf32(a + 128, 0.0)
    h.wf32(a + 56, 0.0)
    h.wf32(a + 60, 0.0)


STAGE = {}


def park_all(h):
    """everyone (but the dead) off the stage, 5000 away: beyond the panics' reach (1700), hardly heard, still kept (a
    person past 6500 is dropped and another spawns: the people would churn under the scenes)"""
    sx, sy, sz = STAGE["pos"]
    a = STAGE["yaw"] + math.pi / 2
    for i, p in enumerate(people(h)):
        if p["mode"] != P_DEAD:
            place(h, p, sx + math.sin(a) * (5000 + 60 * i), sy, sz + math.cos(a) * (5000 + 60 * i))


def victims(h, n):
    """n living adults (moved onto the stage by the caller)"""
    got = [p for p in people(h) if not p["kid"] and p["mode"] != P_DEAD][:n]
    return got


def face_yaw(h, yaw):
    yw = int(yaw * 0x8000 / math.pi) & 0xFFFF
    h.w16(h.syms["gMarioStates"] + T.Mario.FACE_YAW, yw)
    h.w16(h.syms["gMarioStates"] + 0x24, yw)


def stage_mario(h, back=0.0):
    """Mario at the stage (the spawn: open ground along its yaw), `back` units behind it, standing, facing along"""
    sx, sy, sz = STAGE["pos"]
    a = STAGE["yaw"]
    E.set_pos(h, sx - math.sin(a) * back, sy + 20, sz - math.cos(a) * back)
    h.wf32(h.syms["gMarioStates"] + 0x54, 0.0)       # forwardVel
    face_yaw(h, a)
    if (E.action(h) & 0xFFFFFFF0) == 0x0C400200 or E.action(h) == 0x0C000203:
        # (idle, dozing off or asleep -- a long scene in his idle time: he would not fire nor dive -- awake, idle afresh)
        ms = h.syms["gMarioStates"]
        h.w32(ms + 0x0C, 0x0C400201)
        h.w16(ms + 0x18, 0)
        h.w16(ms + 0x1A, 0)


def ahead(d, side=0.0, back=0.0):
    sx, sy, sz = STAGE["pos"]
    a = STAGE["yaw"]
    f = d - back
    return sx + math.sin(a) * f + math.cos(a) * side, sy, sz + math.cos(a) * f - math.sin(a) * side


def put(h, spots, hp, down=False):
    """the victims on the stage at spots (x, y, z), `down`: lying knocked down (P_DOWN, on the ground); -> indices"""
    ps = victims(h, len(spots))
    for p, (x, y, z) in zip(ps, spots):
        place(h, p, x, y, z, hp)
        if down:
            h.w8(p["a"], P_DOWN)
            h.w16(p["a"] + 120, 14)              # deadT: fallen (BODY_FALL 11), not getting up for a while
            h.w16(p["a"] + 164, 0x4000)          # lieTilt
    if len(ps) < len(spots):
        print("  only %d of %d people to put on the stage (%d alive)" % (len(ps), len(spots), len([p for p in people(h) if p["mode"] != P_DEAD])), flush=True)
    return [p["k"] for p in ps]


def select(h, w):
    for _ in range(4):
        if h.s32(h.syms["gE64Weapons"]) == w:
            break
        yield from tap(h, H.R_DPAD, 2, 3)
    yield from step(h, 24)


def quiet(h, n=60):
    """between scenes: everyone off the stage, the music alone for a while (the next hit's 0.5 s before is music)"""
    h.release()
    yield from step(h, 40)
    park_all(h)
    yield from step(h, n)


def scene(h, name):
    cur[0] = name
    a0 = pos_at[max(pos_at)]
    h0 = L(h, 0x88)
    print("scene %s (hits %d kills %d)" % (name, L(h, 0x88), L(h, 0x8C)), flush=True)
    yield from play(h, name)
    if L(h, 0x88) == h0:
        # (now and then a scene's people are not reached -- flinched aside, the dive short: once more)
        print("scene %s again: nobody hit" % name, flush=True)
        yield from quiet(h)
        yield from play(h, name)
    scene_at[name] = (a0, pos_at[max(pos_at)])
    yield from quiet(h)


def play(h, name):
    if name == "fist_hit":
        yield from select(h, 0)
        stage_mario(h)
        put(h, [ahead(95)], 3)
        yield from step(h, 20)
        yield from tap(h, H.B, 2, 40)
    elif name == "fist_kill":
        yield from select(h, 0)
        stage_mario(h)
        put(h, [ahead(95)], 1)
        yield from step(h, 20)
        yield from tap(h, H.B, 2, 60)
    elif name == "slam":
        # (test_punch.py C2's dive: Mario put into ACT_DIVE at 40 a frame, straight at two people)
        yield from select(h, 0)
        stage_mario(h)
        put(h, [ahead(170, -28), ahead(170, 28)], 1)
        yield from step(h, 20)
        ms, a = h.syms["gMarioStates"], STAGE["yaw"]
        h.wf32(ms + 0x54, 40.0)
        h.wf32(ms + 0x48, math.sin(a) * 40.0)
        h.wf32(ms + 0x4C, 8.0)
        h.wf32(ms + 0x50, math.cos(a) * 40.0)
        h.w32(ms + 0x0C, 0x0188088A)        # ACT_DIVE
        h.w16(ms + 0x18, 0)
        h.w16(ms + 0x1A, 0)
        yield from step(h, 70)
    elif name.startswith("finish"):
        # (the finishing blow on someone knocked down: the jab, the katana, the shotgun)
        w = {"finish_jab": 0, "finish_katana": 1, "finish_shotgun": 2}[name]
        yield from select(h, w)
        if w == 2:
            wb = h.syms["gE64Weapons"]
            h.w32(wb + 0x10, 8)
            h.w32(wb + 0x14, 0)
        stage_mario(h)
        put(h, [ahead((95, 140, 260)[w])], 1, down=True)
        yield from step(h, 6)
        yield from tap(h, H.B, 2, 70)
    elif name == "katana_cut":
        yield from select(h, 1)
        stage_mario(h)
        put(h, [ahead(140)], 30)
        yield from step(h, 20)
        yield from tap(h, H.B, 2, 60)
    elif name == "katana_combo":
        yield from select(h, 1)
        stage_mario(h)
        put(h, [ahead(130, -40), ahead(150, 30), ahead(170, 0)], 6)
        yield from step(h, 20)
        for _ in range(3):
            yield from tap(h, H.B, 2, 10)
        yield from step(h, 60)
    elif name == "katana_lunge":
        yield from select(h, 1)
        stage_mario(h, back=700)
        put(h, [ahead(0)], 3)
        yield from step(h, 10)
        x, y, z = ahead(0)
        for f in range(90):
            h.press(0, E.stick_to(h, x, z, 80))
            yield from step(h)
            mx, my, mz = E.pos(h)
            if h.f32(h.syms["gMarioStates"] + 0x54) > 24 and math.hypot(x - mx, z - mz) < 300:
                break
        yield from tap(h, H.B, 2, 60, E.stick_to(h, x, z, 80))
    elif name == "katana_dash":
        yield from select(h, 1)
        stage_mario(h)
        put(h, [ahead(200, -30), ahead(270, 30), ahead(340, 0)], 3)
        yield from step(h, 20)
        h.press(H.Z)
        yield from step(h, 6)
        h.press(H.Z | H.B)
        yield from step(h, 3)
        h.release()
        yield from step(h, 70)
    elif name == "katana_spin":
        yield from select(h, 1)
        stage_mario(h)
        put(h, [ahead(110), ahead(0, 110), ahead(0, -110)], 3)
        yield from step(h, 20)
        yield from tap(h, H.A, 3, 5)
        yield from tap(h, H.B, 2, 70)
    elif name.startswith("shotgun"):
        yield from select(h, 2)
        stage_mario(h)
        d = 900 if name.endswith("far") else 260
        wb = h.syms["gE64Weapons"]
        h.w32(wb + 0x10, 8)                 # (a full tube, not reloading: every scene fires)
        h.w32(wb + 0x14, 0)
        hp = 2 if "kill" in name or "crowd" in name else 40
        if name == "shotgun_crowd":
            put(h, [ahead(300, -45), ahead(300, 0), ahead(300, 45)], 2)
        else:
            put(h, [ahead(d)], hp)
        yield from step(h, 20)
        yield from tap(h, H.B, 2, 70)
    elif name.startswith("car"):
        car = STAGE.get("car")
        if car is None or E.action(h) != E.ACT_E64_DRIVE:
            res.check("%s: in the car" % name, False, "no car")
            return
        cb = h.syms["gE64Car"]
        # (the car back on its start, stopped: the people put ahead of its nose)
        for _ in range(60):
            h.press(H.B, (0, 0))
            yield from step(h)
            if abs(h.f32(cb + 0x1C)) < 1:
                break
        h.release()
        # (up to speed first -- a bump at ~10 a frame, a kill at ~40 -- then the people put just ahead of the nose:
        # too near to step aside)
        speed = 10 if name == "car_bump" else 40
        for _ in range(45):
            fv = h.f32(cb + 0x1C)
            h.press(H.A if fv < speed else (H.B if fv > speed + 2 else 0), (0, 0))
            yield from step(h)
        cx, cy, cz = h.f32(cb + 4), h.f32(cb + 8), h.f32(cb + 12)
        a = h.s16(cb + 0x24) / 32768 * math.pi
        fx, fz = math.sin(a), math.cos(a)
        ahead_n = 232 + (3 if name == "car_bump" else 6) * speed
        side = [0] if name == "car_bump" else [-55, 0, 55]
        put(h, [(cx + fx * ahead_n + fz * s, cy, cz + fz * ahead_n - fx * s) for s in side], 3)
        for _ in range(30):
            fv = h.f32(cb + 0x1C)
            h.press(H.A if fv < speed else (H.B if fv > speed + 2 else 0), (0, 0))
            yield from step(h)
        for _ in range(50):
            h.press(H.B, (0, 0))
            yield from step(h)
        h.release()
        yield from step(h, 30)


def get_in_car(h):
    data = open(ROM, "rb").read()
    B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000) if data[a:a + 4] == b"E64L"), None)
    objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
    objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
    sx, sy, sz = STAGE["pos"]
    cars = sorted([o for o in objects if o[0] == 1], key=lambda o: math.hypot(o[1] - sx, o[3] - sz))
    for c in cars[:4]:
        yaw = c[4] / 32768 * math.pi
        dx = c[1] + 172 * math.cos(yaw) + 40 * math.sin(yaw)
        dz = c[3] - 172 * math.sin(yaw) + 40 * math.cos(yaw)
        E.set_pos(h, dx, c[2] + 50, dz)
        yield from step(h, 40)
        yield from tap(h, H.B, 3, 40)
        if E.action(h) == E.ACT_E64_DRIVE:
            STAGE["car"] = c
            # (a clear run: the car's way ahead must be open for 1300 units -- else the next car)
            return
    print("no car to get into", flush=True)


def script(h):
    yield from E.boot_to_map(h)
    for _ in range(300):
        yield from step(h, 2)
        if L(h, 4) > 8:
            break
    res.check("the town has people", L(h, 4) > 8, "people %d" % L(h, 4))
    x, y, z = E.pos(h)
    STAGE["pos"] = (x, y, z)
    STAGE["yaw"] = h.s16(h.syms["gMarioStates"] + T.Mario.FACE_YAW) / 32768 * math.pi
    _life[0], _life[1] = L(h, 0x88), L(h, 0x8C)
    if SOLO:
        h.w32(snd(h, 0x4C), 1)      # (the level's music muted: the effects alone)
    park_all(h)
    yield from step(h, 90)
    for name in SCENES:
        if name.startswith("car") and "car" not in STAGE:
            yield from get_in_car(h)
            yield from step(h, 60)
        yield from scene(h, name)
    for k, off in (("sfx", 0x88), ("sfxRefused", 0x8C), ("punches", 0x50), ("cries", 0x58), ("cryRefused", 0x60),
                   ("oneShots", 0x38)):
        counts[k] = h.s32(snd(h, off))
    counts["evCount"] = {EV[i]: h.u16(snd(h, 0x98 + 2 * i)) for i in range(16)}
    counts["lifeHits"], counts["lifeKills"] = L(h, 0x88), L(h, 0x8C)


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=90)

# ---------------------------------------------------------------------------------------------------- the recording
rate = 32000
try:
    rate = int(open(RAW + ".rate").read().split()[-1])
except (OSError, ValueError, IndexError):
    pass
raw = open(RAW, "rb").read() if os.path.exists(RAW) else b""
raw = raw[:len(raw) - len(raw) % 4]
if os.path.exists(RAW):
    os.remove(RAW)
import numpy as np  # noqa: E402

x = np.frombuffer(raw, "<i2").reshape(-1, 2).astype(np.float64).mean(1) / 32768.0
st = min((v[0] for v in scene_at.values()), default=0) // 4
en = max((v[1] for v in scene_at.values()), default=len(raw)) // 4
with wave.open(os.path.join(OUT, "ped_audio.wav"), "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(raw[st * 4:en * 4])
if WAVS:
    os.makedirs(os.path.join(OUT, "wav"), exist_ok=True)
    for name, (b0, b1) in scene_at.items():
        with wave.open(os.path.join(OUT, "wav", name + ".wav"), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(raw[b0 - b0 % 4:b1 - b1 % 4])


def at(frame):
    if frame in pos_at:
        return pos_at[frame] // 4
    ks = [f for f in pos_at if f <= frame]
    return pos_at[max(ks)] // 4 if ks else 0


def db(p):
    return 10 * math.log10(p + 1e-12)


SW = int(0.03 * rate)
pw = np.convolve(x * x, np.ones(SW) / SW, mode="same") if len(x) else np.zeros(0)
LO, HI, PRE = int(0.03 * rate), int(0.40 * rate), int(0.5 * rate)
sounds = []
for fr, ev, sn, voice, vol in log:
    sounds.append(dict(frame=fr, event=EV[ev] if ev < len(EV) else "?%d" % ev, snd=sn, vol=round(vol / 255.0, 2)))
events = []
for fr, name, dh, dk in hits:
    i = at(fr)
    w = pw[i + LO:i + HI]
    pre = x[max(0, i - PRE):i]
    prep = pw[max(0, i - PRE):i]
    post = x[i + LO:i + HI]
    k = int(np.argmax(w)) if len(w) else 0
    e = dict(frame=fr, scene=name, hits=dh, kills=dk, rel=round((i - st) / rate, 3),
             peak_db=round(db(float(w[k])), 1) if len(w) else -120.0, onset_ms=round(1000.0 * (LO + k) / rate),
             rms_db=round(db(float(np.mean(post * post))) if len(post) else -120.0, 1),
             pre_rms_db=round(db(float(np.mean(pre * pre))) if len(pre) else -120.0, 1),
             pre_peak_db=round(db(float(np.max(prep))) if len(prep) else -120.0, 1),
             clipped=int(np.sum(np.abs(x[i:i + HI]) > 0.995)),
             sounds=sorted({s["event"] for s in sounds if fr <= s["frame"] <= fr + 2}),
             later=sorted({s["event"] for s in sounds if fr + 2 < s["frame"] <= fr + 24}))
    e["over_rms"] = round(e["peak_db"] - e["pre_rms_db"], 1)
    e["over_peak"] = round(e["peak_db"] - e["pre_peak_db"], 1)
    events.append(e)
json.dump(dict(events=events, sounds=sounds, counts=counts, rate=rate, solo=SOLO, start=st,
               scenes={k: [v[0] // 4 - st, v[1] // 4 - st] for k, v in scene_at.items()}),
          open(os.path.join(OUT, "events.json"), "w"), indent=1)
with open(os.path.join(OUT, "events.txt"), "w") as f:
    f.write("time(s)  scene               hits kills  peak dB  rms dB  pre rms  pre peak  over rms  over peak  clip  sounds | later\n")
    for e in events:
        f.write("%7.2f  %-18s %4d %5d  %7.1f %7.1f %8.1f %9.1f  %+8.1f  %+9.1f  %4d  %s | %s\n" % (
            e["rel"], e["scene"], e["hits"], e["kills"], e["peak_db"], e["rms_db"], e["pre_rms_db"], e["pre_peak_db"],
            e["over_rms"], e["over_peak"], e["clipped"], ",".join(e["sounds"]), ",".join(e["later"])))
print("counts", json.dumps(counts), flush=True)
seen = {e["scene"] for e in events if e["hits"] > 0}
for name in SCENES:
    res.check("scene %s: people hit" % name, name in seen, "")
seg = x[st:en]
print("recording: %.1f s, RMS %.1f dBFS, peak %.3f, %d clipped samples" % (len(seg) / rate, db(float(np.mean(seg * seg))) if len(seg) else -120,
                                                                         float(np.max(np.abs(seg))) if len(seg) else 0, int(np.sum(np.abs(seg) > 0.995))), flush=True)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
