#!/usr/bin/env python3
"""Listen to the characters' own voices in the game (docs/knowledge/engineering/voices.md): for Mario, Dario, Trump
and Elon in turn (picked on the select screen through a game over, as test_voices.py does) the sound player plays
their voice lines in the order a player hears them -- a jump sequence (single, double, triple jump, twirl, punches,
ground pound), a star (here we go, yahoo, haha), getting hurt (attacked, oof, fire, falling, drowning) and a death
(dying, game over) -- and the emulated audio is written as WAVs (mupen64plus with the dumpaudio plugin; the level's
music silenced, gE64Sound.testSolo). Every line goes through play_sound and the character filter like in play
(gE64SoundTest), so what plays is what the game plays.

    python3 tests/base/voice_demo.py ROM [OUTDIR]     (default out/look/voices)
Writes OUTDIR/<char>_<scene>.wav and OUTDIR/<char>_all.wav (16-bit stereo at the game's rate). Never E64_FAST."""
import json
import os
import sys
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
DUMP = os.environ.get("M64_DUMPAUDIO", "dumpaudio.so")
os.environ.setdefault("M64_AUDIO_PLUGIN", DUMP)
os.environ.pop("E64_FAST", None)
import ctypes as C  # noqa: E402
import e64lib as E  # noqa: E402
import test_voices as V  # noqa: E402  (its pick, game_over and st)

rom = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "look", "voices")
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_dump.raw")
os.environ["DUMPAUDIO_FILE"] = RAW
SPEC = json.load(open(os.path.join(E.ROOT, "base", "tools", "voices", "lines.json")))
SLOT = {s["name"]: s for s in SPEC["slots"]}
SCENES = {
    "jumps": ["jump1", "jump2", "jump3", "hoohoo", "yahoo", "waha", "yippee", "twirl", "punch1", "punch2", "punch3",
              "groundpound", "wah2", "uh", "hrmm"],
    "star": ["herewego", "yahoo", "haha"],
    "hurt": ["attacked", "ooof", "eeuh", "onfire", "whoa", "waaaooow", "doh", "mamamia", "drowning", "pant", "cough",
             "uh2"],
    "death": ["dying", "gameover"],
    "sleep": ["tired", "yawn", "snore1", "snore2", "snore3"],
}
NAMES = ["mario", "dario", "trump", "elon"]


def written(h):
    for p in h.plugins:
        try:
            f = p.dumpaudio_written
        except AttributeError:
            continue
        f.restype = C.c_longlong
        return f()
    return 0


def bits(i):
    return 0x24000000 | (i << 16) | 0xFF81


def line(h, name, marks):
    s = SLOT[name]
    marks.append((name, written(h)))
    h.w32(h.syms["gE64SoundTest"], bits(s["ids"][0]))
    yield int(30 * (s["max"] * 1.2 + 0.35)) + 1


def script(h):
    for _ in range(900):
        yield 1
        if V.st(h)["selecting"] and V.st(h)["frames"] > 20:
            break
    h.recs = []
    for i, c in enumerate([0, 1, 2, 3]):
        if i > 0:
            yield from V.game_over(h)
        yield from V.pick(h, c)
        if "gE64Sound" in h.syms:
            h.w32(h.syms["gE64Sound"] + 0x4C, 1)    # the level's music off
        yield 60
        for scene, names in SCENES.items():
            marks = []
            for n in names:
                yield from line(h, n, marks)
            marks.append(("end", written(h)))
            h.recs.append((NAMES[c], scene, marks))
            yield 20
        h.w32(h.syms["gE64Sound"] + 0x4C, 0)


def save(h):
    data = open(RAW, "rb").read()
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    per = {}
    for ch, scene, marks in h.recs:
        a, b = marks[0][1], marks[-1][1]
        a -= a % 4
        b -= b % 4
        chunk = data[a:b]
        per.setdefault(ch, []).append(chunk + b"\0" * (4 * rate // 2))
        p = os.path.join(OUT, "%s_%s.wav" % (ch, scene))
        with wave.open(p, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(chunk)
        print("wrote", p, "%.1f s" % (len(chunk) / 4.0 / rate), " ".join(n for n, _ in marks[:-1]), flush=True)
    for ch, chunks in per.items():
        with wave.open(os.path.join(OUT, "%s_all.wav" % ch), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(b"".join(chunks))
    os.remove(RAW)


import shutil  # noqa: E402
save_dir = os.path.join(OUT, "_save")
shutil.rmtree(save_dir, ignore_errors=True)
h = E.run(rom, script, save_dir=save_dir)
save(h)
shutil.rmtree(save_dir, ignore_errors=True)
