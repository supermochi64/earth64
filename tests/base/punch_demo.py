#!/usr/bin/env python3
"""Records Mario punching townspeople (docs/knowledge/engineering/sound.md "The punch"): the emulated audio
(mupen64plus + the dumpaudio plugin, sample-exact; never E64_FAST) and every game frame, muxed into an MP4.

    python3 tests/base/punch_demo.py ROM OUTDIR [--solo] [--name NAME]

The scene: six bystanders brought round him, then people put in front of him one after the other (the nearest adults, at his feet's height): a full combo
(jab, hook, kick: the kick knocks them down, they get up dazed and run), a dive into the next one (down), the last
punch on a third, beaten already (dead), then the street screaming and running. --solo: the level's music off (E64Sound.testSolo bit 0):
Earth 64's sounds alone. Writes OUTDIR/NAME.wav, NAME.mp4 (NAME: punch_solo / punch_mix), NAME.json (the moments)."""
import json
import math
import os
import shutil
import subprocess
import sys
import wave

DUMP = os.environ.get("M64_DUMPAUDIO", "dumpaudio.so")
os.environ.setdefault("M64_AUDIO_PLUGIN", DUMP)
os.environ.pop("E64_FAST", None)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402
import ctypes as C  # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith("--")]
ROM, OUT = args[0], args[1]
SOLO = "--solo" in sys.argv
NAME = sys.argv[sys.argv.index("--name") + 1] if "--name" in sys.argv else ("punch_solo" if SOLO else "punch_mix")
os.makedirs(OUT, exist_ok=True)
FR = os.path.join(OUT, "_frames_" + NAME)
shutil.rmtree(FR, ignore_errors=True)
os.makedirs(FR)
RAW = os.path.join(OUT, "_dump_%s.raw" % NAME)
os.environ["DUMPAUDIO_FILE"] = RAW
P_STAND, P_DEAD, P_DOWN = 2, 8, 9
ACT_DIVE = 0x0188088A


def written(h):
    for p in h.plugins:
        try:
            f = p.dumpaudio_written
        except AttributeError:
            continue
        f.restype = C.c_longlong
        return f()
    return 0


shots, marks = [], []


def frames(h, n, keys=0, stick=(0, 0), hold=None):
    for i in range(n):
        h.press(keys if hold is None or i < hold else 0, stick)
        yield 1
        p = os.path.join(FR, "%05d.png" % len(shots))
        h.screenshot(p)
        shots.append(written(h))
        if DEBUG and len(shots) % 3 == 0:
            debug(h)
    h.release()


DEBUG = os.environ.get("PUNCH_DEBUG")
WATCH = []


def debug(h):
    """(PUNCH_DEBUG=1) the counters and the people struck, every third frame"""
    L, S = h.syms["gE64Life"], h.syms["gE64Sound"]
    vs = ["%d:m%d hp%d" % (p["k"], p["mode"], h.u8(p["a"] + 116)) for p in people(h) if p["k"] in WATCH]
    print("f%-4d hits %d kills %d downs %d cries %d screams %d refused %d fleeing %d  %s" % (
        len(shots), h.s32(L + 0x88), h.s32(L + 0x8C), h.s32(L + 0xDC), h.s32(S + 0x58), h.s32(S + 0x5C),
        h.s32(S + 0x60), h.s32(L + 0x94), " ".join(vs)), flush=True)


def mark(h, what):
    marks.append((what, written(h)))
    print("  %-12s %.2f s" % (what, written(h) / 4 / 32000.0), flush=True)


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    out = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            out.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32)))
    return out


def place(h, p, x, y, z):
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    h.w16(a + 18, 30000)
    for off, v in ((24, x), (28, y), (32, z), (104, y), (108, y), (124, 0.0), (128, 0.0), (56, 0.0), (60, 0.0)):
        h.wf32(a + off, v)
    h.w8(a + 116, 3)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)


def nearest(h, used):
    x, y, z = E.pos(h)
    c = [p for p in people(h) if not p["kid"] and p["mode"] not in (P_DEAD, P_DOWN) and p["k"] not in used]
    c.sort(key=lambda p: math.hypot(p["x"] - x, p["z"] - z))
    return c[0] if c else None


def side_on(h):
    """Mario turned to the screen's right (a little towards the camera): the one he hits is seen from the side, not
    hidden behind him"""
    L = h.syms["gLakituState"]
    fx, fz = h.f32(L + 0) - h.f32(L + 0x0C), h.f32(L + 8) - h.f32(L + 0x14)
    n = math.hypot(fx, fz) or 1.0
    fx, fz = fx / n, fz / n
    dx, dz = -fz * 0.88 - fx * 0.35, fx * 0.88 - fz * 0.35
    yaw = int(round(math.atan2(dx, dz) / math.pi * 32768.0)) & 0xFFFF
    h.w16(h.syms["gMarioStates"] + T.Mario.FACE_YAW, yaw)


def victim(h, used, dist):
    """the nearest adult, put `dist` in front of Mario (facing him)"""
    p = nearest(h, used)
    if p is None:
        return None
    side_on(h)
    x, y, z = E.pos(h)
    yaw = h.s16(h.syms["gMarioStates"] + T.Mario.FACE_YAW) / 32768.0 * math.pi
    place(h, p, x + math.sin(yaw) * dist, y, z + math.cos(yaw) * dist)
    used.add(p["k"])
    WATCH.append(p["k"])
    return p


def script(h):
    yield from E.boot_to_map(h)
    if SOLO:
        h.w32(h.syms["gE64Sound"] + 0x4C, 1)
    yield 90
    used = set()
    # a few bystanders standing round (the spot's own people, brought near): they see it, run and scream
    x0, y0, z0 = E.pos(h)
    for k in range(6):
        q = nearest(h, used)
        if q is None:
            break
        a = 2 * math.pi * (k + 0.5) / 6
        r = 420.0 + 90.0 * (k % 3)
        place(h, q, x0 + math.sin(a) * r, y0, z0 + math.cos(a) * r)
        used.add(q["k"])
    yield 20
    mark(h, "start")
    yield from frames(h, 40)
    # a full combo: jab, hook, kick
    victim(h, used, 100.0)
    yield from frames(h, 20)
    mark(h, "combo")
    for k in range(3):
        yield from frames(h, 9, H.B, hold=2)
    yield from frames(h, 75)
    # a dive into the next one
    victim(h, used, 330.0)
    yield from frames(h, 20)
    mark(h, "dive")
    ms = h.syms["gMarioStates"]
    yaw = h.s16(ms + T.Mario.FACE_YAW) / 32768.0 * math.pi
    h.wf32(ms + 0x54, 40.0)
    h.wf32(ms + 0x48, math.sin(yaw) * 40.0)
    h.wf32(ms + 0x4C, 10.0)
    h.wf32(ms + 0x50, math.cos(yaw) * 40.0)
    h.w32(ms + 0x0C, ACT_DIVE)
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)
    yield from frames(h, 70)
    # a third, beaten already (hp 1): the last punch kills -- the long cry, the street screaming
    p = victim(h, used, 95.0)
    h.w8(p["a"] + 116, 1)
    yield from frames(h, 20)
    mark(h, "punches")
    yield from frames(h, 40, H.B, hold=2)
    mark(h, "crowd")
    yield from frames(h, 150)
    mark(h, "end")


h = H.Harness(ROM)
h.run(script, speed_limit=False)
h.stop()
data = open(RAW, "rb").read()
rate = 32000
try:
    rate = int(open(RAW + ".rate").read().split()[-1])
except (OSError, ValueError, IndexError):
    pass
a, b = marks[0][1], marks[-1][1]
a -= a % 4
b -= b % 4
wav = os.path.join(OUT, NAME + ".wav")
with wave.open(wav, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(data[a:b])
os.remove(RAW)
if os.path.exists(RAW + ".rate"):
    os.remove(RAW + ".rate")
# the video: the frames shot from the first mark, at the rate the audio says they came
idx = [i for i, t in enumerate(shots) if a <= t <= b]
secs = (b - a) / 4.0 / rate
fps = len(idx) / secs if secs > 0 else 30
lst = os.path.join(FR, "list.txt")
with open(lst, "w") as f:
    for i in idx:
        f.write("file '%05d.png'\nduration %.5f\n" % (i, 1.0 / fps))
subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-i", wav,
                       "-vf", "scale=640:480:flags=neighbor,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-c:a", "aac",
                       "-b:a", "192k", "-shortest", os.path.join(OUT, NAME + ".mp4")])
json.dump(dict(rate=rate, fps=fps, marks=[(n, (t - a) / 4.0 / rate) for n, t in marks]), open(os.path.join(OUT, NAME + ".json"), "w"))
shutil.rmtree(FR, ignore_errors=True)
print("wrote", wav, "%.1f s" % secs, "and", NAME + ".mp4", "%d frames at %.2f fps" % (len(idx), fps), flush=True)
