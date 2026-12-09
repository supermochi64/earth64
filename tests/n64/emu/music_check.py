#!/usr/bin/env python3
"""The level's background music (web/js/n64/music.js): for one song, a copy of ROM with the level header's music
byte (0x3C) set to it, booted into the level:
  - the level's sequence player plays that song (seq 0 / the theme: SEQ_E64_THEME 0x23) and notes sound from it;
  - after SECS of game time it still plays (it loops: no jingle that ends);
  - the sound effects still work afterwards (Mario's jump; the sound player in the persistent pool), so the song's
    banks never pushed the sound player out (docs/knowledge/engineering/sound.md "Persistent pools").

   python3 tests/n64/emu/music_check.py ROM OUT SEQ [--secs 70] [--record]
   --record: also writes OUT/music_<seq>.wav (dumpaudio plugin; the run is slower)
Exit 0 and "RESULT PASS" when every check passes. tests/n64/emu/music_all.sh runs every song of the list."""
import os
import shutil
import sys
import wave

ROM, OUT, SEQ = sys.argv[1], sys.argv[2], int(sys.argv[3], 0)
SECS = float(sys.argv[sys.argv.index("--secs") + 1]) if "--secs" in sys.argv else 70.0
RECORD = "--record" in sys.argv
os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(OUT, "_music_%x.raw" % SEQ)
if RECORD:
    os.environ.setdefault("M64_AUDIO_PLUGIN", os.environ.get("M64_DUMPAUDIO", "dumpaudio.so"))
    os.environ["DUMPAUDIO_FILE"] = RAW
    os.environ.pop("E64_FAST", None)

# the ROM copy with this song (and its ELF beside it, for the symbols)
COPY = os.path.join(OUT, "music_%02x.z64" % SEQ)
shutil.copyfile(ROM, COPY)
if os.path.exists(ROM[:-4] + ".elf"):
    shutil.copyfile(ROM[:-4] + ".elf", COPY[:-4] + ".elf")
    os.environ["M64_ELF"] = COPY[:-4] + ".elf"
sys.argv[1] = COPY
from e64lib import *  # noqa: E402

with open(COPY, "r+b") as f:
    f.seek(blob_rom_of(COPY) + 0x3C)
    f.write(bytes([SEQ]))
EXPECT = 0x23 if SEQ == 0 else SEQ
LEVEL_PLAYER, SFX_PLAYER = 0, 2
RESULTS = []


def check(name, ok, info=""):
    RESULTS.append(bool(ok))
    print("%-4s %-60s %s" % ("PASS" if ok else "FAIL", name, info), flush=True)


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


def script(h):
    yield from boot(h)
    yield 30
    pl = player(h, LEVEL_PLAYER)
    check("the level plays seq 0x%02x" % EXPECT, pl["enabled"] and pl["seq"] == EXPECT,
          "enabled %s seq 0x%02x" % (pl["enabled"], pl["seq"]))
    loud, frames = 0, int(SECS * 30)
    late = 0
    for k in range(frames):
        yield 1
        if RECORD:   # (Mario kept awake: asleep, SM64 turns the music down)
            ms = h.syms["gMarioStates"]
            h.w16(ms + 0x18, 0)
            h.w16(ms + 0x1A, 0)
        if k % 10 == 0:
            v = loudness(h, [c for c in player(h, LEVEL_PLAYER)["chans"] if c])
            loud = max(loud, v)
            if k > frames - 300:
                late = max(late, v)
    pl = player(h, LEVEL_PLAYER)
    check("its notes sound", loud > 2000, "ADSR max %d" % loud)
    check("still playing after %d s (it loops)" % SECS, pl["enabled"] and pl["seq"] == EXPECT and late > 500,
          "enabled %s seq 0x%02x, ADSR in the last 10 s %d" % (pl["enabled"], pl["seq"], late))
    check("the sound player stays in the persistent pool", 0 in persistent_seqs(h), str(persistent_seqs(h)))
    jump = 0
    for i in range(40):
        h.press(A if i < 4 else 0)
        yield 1
        jump = max(jump, loudness(h, [c for c in player(h, SFX_PLAYER)["chans"][:3] if c]))
    h.release()
    check("Mario's jump still sounds", jump > 10000, "ADSR %d" % jump)


h = Harness(COPY)
h.run(script, speed_limit=False)
h.stop()
if RECORD and os.path.exists(RAW):
    data = open(RAW, "rb").read()
    rate = 32000
    try:
        rate = int(open(RAW + ".rate").read().split()[-1])
    except (OSError, ValueError, IndexError):
        pass
    data = data[:len(data) - len(data) % 4]
    with wave.open(os.path.join(OUT, "music_%02x.wav" % SEQ), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(data)
    os.remove(RAW)
    print("wrote", os.path.join(OUT, "music_%02x.wav" % SEQ), "%.1f s" % (len(data) / 4.0 / rate))
for p in (COPY, COPY[:-4] + ".elf"):
    if os.path.exists(p):
        os.remove(p)
print("RESULT", "PASS" if RESULTS and all(RESULTS) else "FAIL")
sys.exit(0 if RESULTS and all(RESULTS) else 1)
