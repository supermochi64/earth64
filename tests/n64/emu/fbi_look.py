#!/usr/bin/env python3
"""Mario sword-fighting FBI / Secret Service agents on a real Washington map (life.md "FBI and Secret Service"), in
normal play through the pad, filmed by a fixed spectator camera (gE64DebugCam) with the Capitol behind them, for
review sheets and the promo's planning; with --record the dumpaudio plugin records the fight's sound.

   python3 tests/n64/emu/fbi_look.py ROM OUT [--probe] [--record] [--spot DX,DZ] [--cam DX,DY,DZ] [--look UP,FOV]

ROM: a generated map of Washington's government district (node tools/generate.mjs --scene .../dc_us_capitol ...:
"dress 8"). The spot is the map's spawn moved by --spot (units; default east of the Capitol's east front, the dome to
the west), the camera --cam from Mario (default east of him, looking west over him at the dome).
  --probe: no fight, only views from a few spots (OUT/probe_*.png), to pick the spot.
The fight: the katana drawn (D-pad right), four agents of the place (plain adults dressed as agents when the map has
too few near) put in a ring round Mario and a tourist before him; Mario cuts the tourist (B), the agents take up the
fight; phase A: Mario stands still until two strikes have landed (the wind-up, the whoosh, the hit: for the sound),
phase B: a katana bot (walk at the nearest agent, cut when near) until they are dead. Frames: OUT/frames/*.png every
4 game frames, OUT/sheet.png (a contact sheet, 16 frames), OUT/frames.json, OUT/events.json (+ the audio's peaks with
--record: each event's loudest 30 ms in the 30..400 ms after it against the 0.5 s before; OUT/fbi_audio.wav).
Glide64mk2 + HLE RSP (the harness default), CountPerOp 1 (M64_CPO, a common player setup)."""
import json
import math
import os
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tests", "base"))
args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] not in ("--spot", "--cam", "--look")]
ROM, OUT = args[0], args[1]
PROBE = "--probe" in sys.argv
RECORD = "--record" in sys.argv
SOLO = "--solo" in sys.argv          # (with --record: the level's music muted, the effects alone)


def opt3(name, default):
    if name in sys.argv:
        return [float(v) for v in sys.argv[sys.argv.index(name) + 1].split(",")]
    return default


SPOT = opt3("--spot", [4500.0, -1500.0])
CAM = opt3("--cam", [650.0, 80.0, -260.0])
LOOK = opt3("--look", [290.0, 65.0])   # (the focus raised over the fight's middle: the dome in frame; the fov)
os.makedirs(os.path.join(OUT, "frames"), exist_ok=True)
os.environ.setdefault("M64_CPO", "1")
RAW = os.path.join(OUT, "_fbi.raw")
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)
    if os.path.exists(RAW):
        os.remove(RAW)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

P_STAND, P_FLEE, P_DEAD, P_DOWN, P_FIGHT = 2, 7, 8, 9, 10
G_FBI, G_SS = 10, 11
KATANA = 1
M_INV, M_FACE, M_POS, M_HEALTH, M_HURT = 0x26, 0x2E, 0x3C, 0xAE, 0xB2
EVK = ["windups", "swings", "marioHits", "blocks", "agentKills", "hits"]
meta, events, pos_at = [], [], {}


def life(h):
    b = h.syms["gE64Life"]
    v = lambda o: h.s32(b + o)
    return dict(hits=v(0x88), kills=v(0x8C), starts=v(0x100), fighting=v(0x104), strikers=v(0x108), windups=v(0x110),
                swings=v(0x114), marioHits=v(0x118), misses=v(0x11C), agentKills=v(0x120), blocks=v(0x128))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), garb=h.u8(a + 22), x=h.f32(a + 24),
                             y=h.f32(a + 28), z=h.f32(a + 32), arm=h.u8(a + 172)))
    return outp


def mario(h):
    ms = h.syms["gMarioStates"]
    return dict(x=h.f32(ms + M_POS), y=h.f32(ms + M_POS + 4), z=h.f32(ms + M_POS + 8), health=h.s16(ms + M_HEALTH),
                yaw=h.s16(ms + M_FACE))


def heal(h):
    ms = h.syms["gMarioStates"]
    h.w16(ms + M_HEALTH, 0x880)
    h.w8(ms + M_HURT, 0)


def place(h, p, x, y, z, hp=3):
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    h.w16(a + 18, 30000)
    for o, v in ((24, x), (28, y), (32, z), (104, y), (108, y), (124, 0.0), (128, 0.0), (56, 0.0), (60, 0.0)):
        h.wf32(a + o, v)
    h.w8(a + 116, hp)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)
    h.w8(a + 172, 0)


def dress_as(h, p, model):
    """p wears model's agent look (the map had too few agents near): garb, hair, outfit, body, colours, extra"""
    for o in (2, 3, 11, 22):
        h.w8(p["a"] + o, h.u8(model["a"] + o))
    for o in list(range(72, 102)) + [168, 169, 170]:
        h.w8(p["a"] + o, h.u8(model["a"] + o))


def spectator(h, cam=None, foc=None, fov=50.0):
    d = h.syms["gE64DebugCam"]
    if cam is None:
        h.w32(d, 0)
        return
    h.w32(d, 1 | 8)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, float(cam[k]))
        h.wf32(d + 0x10 + 4 * k, float(foc[k]))
    h.wf32(d + 0x1C, fov)


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            break
    if RECORD:
        pos_at[h.u32("gGlobalTimer")] = os.path.getsize(RAW) if os.path.exists(RAW) else 0


camc = [None]


def follow(h, focus):
    """the spectator camera: CAM from the fight's middle, easing after it"""
    c = (focus[0] + CAM[0], focus[1] + CAM[1], focus[2] + CAM[2])
    if camc[0] is None:
        camc[0] = list(c)
    camc[0] = [a + (b - a) * 0.06 for a, b in zip(camc[0], c)]
    spectator(h, camc[0], (focus[0], focus[1] + LOOK[0], focus[2]), LOOK[1])


def grab(h, n, phase, L0):
    path = os.path.join(OUT, "frames", "%s_%05d.png" % (phase, n))
    h.screenshot(path)
    L = life(h)
    meta.append(dict(file=os.path.basename(path), phase=phase, n=n, health=mario(h)["health"] >> 8,
                     **{k: L[k] - L0[k] for k in EVK}))


SND_EV = {"whoosh": 4, "clash": 5, "baton_up": 15}   # gE64Sound.evCount[E64_DUEL_SABRE / _CLASH / _DRAW]


def life_snd(h):
    L = life(h)
    b = h.syms["gE64Sound"]
    for k, i in SND_EV.items():
        L["snd_" + k] = h.u16(b + 0x98 + 2 * i)
    L["snd_punch"] = h.s32(b + 0x50)
    return L


def note_events(h, prev, phase):
    L = life_snd(h)
    for k in EVK + ["snd_" + k for k in SND_EV] + ["snd_punch"]:
        if L[k] > prev[k]:
            events.append(dict(frame=h.u32("gGlobalTimer"), what=k, n=L[k] - prev[k], phase=phase))
    return L


def script(h):
    yield from E.boot_to_map(h, None, None)
    yield 120
    m0 = mario(h)
    print("spawn", round(m0["x"]), round(m0["y"]), round(m0["z"]), "yaw", m0["yaw"], flush=True)
    if PROBE:
        for i, (dx, dz) in enumerate(((0, 0), (1500, -900), (3000, -1500), (4500, -1500), (1500, 1200), (3000, 0))):
            E.set_pos(h, m0["x"] + dx, m0["y"] + 400, m0["z"] + dz)
            yield 40
            m = mario(h)
            for j, cam in enumerate(((1150, 330, 420), (1600, 500, 0))):
                spectator(h, (m["x"] + cam[0], m["y"] + cam[1], m["z"] + cam[2]), (m["x"], m["y"] + 140, m["z"]))
                yield 8
                h.screenshot(os.path.join(OUT, "probe_%d_%d.png" % (i, j)))
            print("probe", i, dx, dz, "mario", round(m["x"]), round(m["y"]), round(m["z"]), "floor", E.floor_height(h), flush=True)
        spectator(h)
        return
    # the spot
    E.set_pos(h, m0["x"] + SPOT[0], m0["y"] + 300, m0["z"] + SPOT[1])
    yield 40
    # face west (the dome): the stick a moment
    for _ in range(8):
        h.press(0, T.stick_towards(h, mario(h)["x"] - 2000, mario(h)["z"], 30))
        yield 2
    h.release()
    yield 20
    b = h.syms["gE64Weapons"]
    for _ in range(4):
        if h.s32(b) == KATANA:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 30
    heal(h)
    m = mario(h)
    ps = [p for p in people(h) if not p["kid"] and p["mode"] not in (P_DEAD, P_DOWN)]
    agents = [p for p in ps if p["garb"] in (G_FBI, G_SS)]
    plain = [p for p in ps if p["garb"] not in (G_FBI, G_SS)]
    print("people", len(ps), "agents", len(agents), "FBI", sum(p["garb"] == G_FBI for p in agents), flush=True)
    agents.sort(key=lambda p: math.hypot(p["x"] - m["x"], p["z"] - m["z"]))
    agents = agents[:4]
    while len(agents) < 4 and len(plain) > 2 and agents:
        p = plain.pop()
        dress_as(h, p, agents[len(agents) % max(1, len(agents))])
        agents.append(p)
    if not agents or len(plain) < 1:
        print("RESULT FAIL: no agents / tourists on the map", flush=True)
        return
    tourist = plain[0]
    others = plain[1:3]
    yaw = m["yaw"] / 32768 * math.pi
    fx, fz = math.sin(yaw), math.cos(yaw)
    for i, p in enumerate(agents):
        a = 2 * math.pi * i / len(agents) + 0.5
        place(h, p, m["x"] + math.sin(a) * 520, m["y"], m["z"] + math.cos(a) * 520, hp=5)
    place(h, tourist, m["x"] + fx * 140, m["y"], m["z"] + fz * 140)
    for i, p in enumerate(others):
        place(h, p, m["x"] - fz * (650 + 120 * i), m["y"], m["z"] + fx * (650 + 120 * i))
    agent_k = [p["k"] for p in agents]
    yield 4
    if SOLO:
        h.w32(h.syms["gE64Sound"] + 0x4C, 1)
    L0 = life(h)
    prev = life_snd(h)
    n = 0
    follow(h, (m["x"], m["y"], m["z"]))
    # the provocation: Mario cuts the tourist
    for f in range(30):
        h.press(H.B if f < 2 else 0, (0, 0))
        yield from game_frame(h)
        prev = note_events(h, prev, "cut")
        follow(h, (m["x"], m["y"], m["z"]))
        if f % 2 == 0:
            grab(h, n, "A", L0)
        n += 1
    h.release()
    # phase A: he stands; two strikes land
    hits0 = life(h)["marioHits"]
    for f in range(600):
        yield from game_frame(h)
        prev = note_events(h, prev, "idle")
        mm = mario(h)
        live = [p for p in people(h) if p["k"] in agent_k and p["mode"] not in (0, P_DEAD)]
        cx = (mm["x"] + sum(p["x"] for p in live) / max(1, len(live))) / 2 if live else mm["x"]
        cz = (mm["z"] + sum(p["z"] for p in live) / max(1, len(live))) / 2 if live else mm["z"]
        follow(h, (cx, mm["y"], cz))
        if f % 4 == 0:
            grab(h, n, "A", L0)
        n += 1
        if life(h)["marioHits"] >= hits0 + 2 and f > 60:
            break
    yield from game_frame(h)
    heal(h)
    # phase B: the katana bot
    for f in range(1500):
        live = [p for p in people(h) if p["k"] in agent_k and p["mode"] not in (0, P_DEAD)]
        if not live:
            break
        mm = mario(h)
        near = min(live, key=lambda p: math.hypot(p["x"] - mm["x"], p["z"] - mm["z"]))
        d = math.hypot(near["x"] - mm["x"], near["z"] - mm["z"])
        stick = T.stick_towards(h, near["x"], near["z"], 80 if d > 170 else 30)
        h.press(H.B if d < 190 and (f % 4) < 2 else 0, stick)
        yield from game_frame(h)
        prev = note_events(h, prev, "fight")
        cx = (mm["x"] + sum(p["x"] for p in live) / len(live)) / 2
        cz = (mm["z"] + sum(p["z"] for p in live) / len(live)) / 2
        follow(h, (cx, mm["y"], cz))
        if f % 4 == 0:
            grab(h, n, "B", L0)
        n += 1
        if mario(h)["health"] < 0x200:
            heal(h)
    h.release()
    for f in range(60):
        yield from game_frame(h)
        prev = note_events(h, prev, "after")
        if f % 8 == 0:
            grab(h, n, "B", L0)
        n += 1
    L = life(h)
    print("fight: windups %d swings %d hits on Mario %d parries %d agents killed %d" % tuple(
        L[k] - L0[k] for k in ("windups", "swings", "marioHits", "blocks", "agentKills")), flush=True)
    spectator(h)


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=90)
json.dump(meta, open(os.path.join(OUT, "frames.json"), "w"), indent=0)

# ------------------------------------------------------------------------------------------------ the contact sheet
if meta:
    from PIL import Image, ImageDraw, ImageFont
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 14)
    except OSError:
        font = ImageFont.load_default()
    # 16 frames: the ones round the events first (a wind-up, a swing, a hit, a parry, a kill), then evenly spread
    pick = set()
    for i, mt in enumerate(meta):
        if i and any(mt[k] > meta[i - 1][k] for k in ("swings", "marioHits", "blocks", "agentKills")):
            pick.add(i)
    pick = sorted(pick)
    if len(pick) > 10:
        pick = [pick[int(j * len(pick) / 10)] for j in range(10)]
    rest = [int(j * (len(meta) - 1) / 15) for j in range(16)]
    for r in rest:
        if len(pick) >= 16:
            break
        if r not in pick:
            pick.append(r)
    pick = sorted(set(pick))[:16]
    w, hh, cols = 400, 300, 4
    img = Image.new("RGB", (cols * w, (len(pick) + cols - 1) // cols * (hh + 20)), (16, 16, 16))
    d = ImageDraw.Draw(img)
    for j, i in enumerate(pick):
        mt = meta[i]
        x, y = (j % cols) * w, (j // cols) * (hh + 20)
        img.paste(Image.open(os.path.join(OUT, "frames", mt["file"])).convert("RGB").resize((w - 4, hh)), (x + 2, y))
        d.text((x + 4, y + hh + 2), "%s f%d  health %d  swings %d hits %d parries %d kills %d" % (
            mt["phase"], mt["n"], mt["health"], mt["swings"], mt["marioHits"], mt["blocks"], mt["agentKills"]),
            fill=(230, 230, 120), font=font)
    img.save(os.path.join(OUT, "sheet.png"), optimize=True)
    print("sheet", os.path.join(OUT, "sheet.png"), flush=True)

# ------------------------------------------------------------------------------------------------ the recording
if RECORD and os.path.exists(RAW):
    import numpy as np
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    raw = open(RAW, "rb").read()
    raw = raw[:len(raw) - len(raw) % 4]
    os.remove(RAW)
    x = np.frombuffer(raw, "<i2").reshape(-1, 2).astype(np.float64).mean(1) / 32768.0
    st = (min(pos_at.values()) // 4) if pos_at else 0
    with wave.open(os.path.join(OUT, "fbi_audio.wav"), "wb") as wv:
        wv.setnchannels(2)
        wv.setsampwidth(2)
        wv.setframerate(rate)
        wv.writeframes(raw[st * 4:])

    def at(frame):
        ks = [f for f in pos_at if f <= frame]
        return pos_at[max(ks)] // 4 if ks else 0

    def db(p):
        return 10 * math.log10(p + 1e-12)
    SW = int(0.03 * rate)
    pw = np.convolve(x * x, np.ones(SW) / SW, mode="same")
    LO, HI, PRE = int(0.03 * rate), int(0.40 * rate), int(0.5 * rate)
    for e in events:
        i = at(e["frame"])
        wnd = pw[i + LO:i + HI]
        pre = x[max(0, i - PRE):i]
        k = int(np.argmax(wnd)) if len(wnd) else 0
        e["t"] = round((i - st) / rate, 3)
        e["peak_db"] = round(db(float(wnd[k])), 1) if len(wnd) else -120.0
        e["pre_rms_db"] = round(db(float(np.mean(pre * pre))), 1) if len(pre) else -120.0
        e["over_rms"] = round(e["peak_db"] - e["pre_rms_db"], 1)
        e["onset_ms"] = round(1000.0 * (LO + k) / rate)
    print("recording %.1f s, wav %s" % ((len(x) - st) / rate, os.path.join(OUT, "fbi_audio.wav")), flush=True)
json.dump(events, open(os.path.join(OUT, "events.json"), "w"), indent=1)
for e in events:
    print("event", json.dumps(e), flush=True)
print("RESULT PASS", flush=True)
