#!/usr/bin/env python3
"""Films the island door of the Little St. James temple (base/src/earth64/e64door_code.c, docs/knowledge/engineering/
temple.md "The island door"): Mario walks up to it, its leaves slide apart, he walks into the dark; then, from the
lodge, the pause menu's EXIT COURSE: he walks out of the dark through the open door and it slides shut behind him.
Every game frame and the emulated audio (the dumpaudio plugin, sample-exact) -> OUTDIR/door.mp4, the frames in
OUTDIR/in/ and OUTDIR/out/ (NNNNN.png, for door_sheet.py), OUTDIR/door.json (per frame: the leaves' state).

    python3 tests/base/door_film.py ROM OUTDIR [--gfx gliden64] [--no-video]     (resolution: M64_RES, e.g. 1280x960)
"""
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import wave

DUMP = os.environ.get("M64_DUMPAUDIO", "dumpaudio.so")
_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
VIDEO = "--no-video" not in sys.argv
if VIDEO:
    os.environ.setdefault("M64_AUDIO_PLUGIN", DUMP)
os.environ.pop("E64_FAST", None)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402
import ctypes as C  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
ROM, OUT = args[0], os.path.abspath(args[1])
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_dump.raw")
os.environ["DUMPAUDIO_FILE"] = RAW
res = E.Result("door_film")
LEVEL_TEMPLE = 24

# the door (blob object type 8; a plain map: the top-level list)
data = open(ROM, "rb").read()
B = next(a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L")
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
door = next(o for o in (struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12])
                        for i in range(nobj)) if o[0] == 8)
_, dx, dy, dz, dyaw, k = door
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def written(h):
    for p in h.plugins:
        try:
            f = p.dumpaudio_written
        except AttributeError:
            continue
        f.restype = C.c_longlong
        return f()
    return 0


segs = {"in": [], "out": []}     # per frame: (audio bytes written, doorState, doorOpen)


def film(h, seg):
    d = os.path.join(OUT, seg)
    h.screenshot(os.path.join(d, "%05d.png" % len(segs[seg])))
    segs[seg].append((written(h), S(h, 0x10), round(S(h, 0x14, "f32"), 3)))


def script(h):
    for d in ("in", "out"):
        shutil.rmtree(os.path.join(OUT, d), ignore_errors=True)
        os.makedirs(os.path.join(OUT, d))
    yield from E.boot_to_map(h, None, res)
    yield 30
    D = 1.3 * max(6 * k, 700)
    E.set_pos(h, dx + s * D, dy + 60, dz + c * D)
    yield 2
    h.w16(h.syms["gMarioStates"] + 0x2E, (dyaw + 0x8000) & 0xFFFF)
    yield 50
    # in: a beat on the shut door, then up the stair and through it
    for f in range(30):
        yield 1
        film(h, "in")
    for f in range(400):
        if S(h, 0x10) != 4:
            h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 64))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
        film(h, "in")
    h.release()
    res.check("in through the door", E.level(h) == LEVEL_TEMPLE, "level %d" % E.level(h))
    # the lodge, then EXIT COURSE
    for _ in range(900):
        yield 1
        # (in the lodge, its entrance cinematic over: its door shut behind him, Mario his own)
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1 and S(h, 0) == 1 and S(h, 0x10) == 8 and S(h, 0x5C) == 0 \
                and E.play_mode(h) == 0 and E.action(h) != 0:
            break
    yield 40
    yield from T.tap(h, H.START, 2, 16)
    yield from T.tap(h, H.Z, 2, 16)
    for _ in range(20):
        cur = h.u8(h.syms["gMenuLineNum"])
        if cur == 2:
            break
        h.press(0, (0, -80 if cur < 2 else 80))
        yield 5
        h.release()
        yield 8
    yield from T.tap(h, H.A, 2, 6)
    for f in range(900):
        yield 1
        if E.level(h) == E.LEVEL_BOB:
            film(h, "out")
            if E.play_mode(h) == 0 and E.action(h) != 0:
                break
    # out: he walks out, it shuts behind him, a beat on it
    after = None
    for f in range(400):
        yield 1
        film(h, "out")
        if after is None and S(h, 0x10) == 1 and S(h, 0xB0) == 0:
            after = f
        if after is not None and f > after + 30:
            break
    res.check("out through the door, shut behind him", S(h, 0x10) == 1, "doorState %d" % S(h, 0x10))


h = H.Harness(ROM)
h.run(script, speed_limit=False)
h.stop()
json.dump({k_: [list(r[1:]) for r in v] for k_, v in segs.items()}, open(os.path.join(OUT, "door.json"), "w"))
if VIDEO and os.path.exists(RAW):
    raw = open(RAW, "rb").read()
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    pcm, lst = b"", os.path.join(OUT, "_list.txt")
    with open(lst, "w") as fl:
        for seg in ("in", "out"):
            rows = segs[seg]
            if len(rows) < 2:
                continue
            a, b = rows[0][0] - rows[0][0] % 4, rows[-1][0] - rows[-1][0] % 4
            pcm += raw[a:b]
            fps = (len(rows) - 1) / ((b - a) / 4.0 / rate) if b > a else 30
            for i in range(len(rows) - 1):
                fl.write("file '%s'\nduration %.5f\n" % (os.path.join(OUT, seg, "%05d.png" % i), 1.0 / fps))
            print("%s: %d frames, %.2f s, %.2f fps" % (seg, len(rows), (b - a) / 4.0 / rate, fps), flush=True)
    wav = os.path.join(OUT, "door.wav")
    with wave.open(wav, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-i", wav,
                           "-vf", "format=yuv420p", "-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-b:a", "192k",
                           "-shortest", os.path.join(OUT, "door.mp4")])
    for p in (RAW, RAW + ".rate", lst):
        if os.path.exists(p):
            os.remove(p)
    print("wrote", os.path.join(OUT, "door.mp4"), flush=True)
print("RESULT", "PASS" if res.ok() else "FAIL", flush=True)
