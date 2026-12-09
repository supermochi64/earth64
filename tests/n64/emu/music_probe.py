#!/usr/bin/env python3
"""Why a song doesn't start: the level player's state and the sequence/bank pools for a few seconds after the level
loads with music SEQ.   python3 tests/n64/emu/music_probe.py ROM OUT SEQ"""
import os, shutil, sys
ROM, OUT, SEQ = sys.argv[1], sys.argv[2], int(sys.argv[3], 0)
os.makedirs(OUT, exist_ok=True)
COPY = os.path.join(OUT, "probe_%02x.z64" % SEQ)
shutil.copyfile(ROM, COPY); shutil.copyfile(ROM[:-4] + ".elf", COPY[:-4] + ".elf"); os.environ["M64_ELF"] = COPY[:-4] + ".elf"
sys.argv[1] = COPY
from e64lib import *  # noqa
with open(COPY, "r+b") as f:
    f.seek(blob_rom_of(COPY) + 0x3C); f.write(bytes([SEQ]))
def pool(h, sym):
    a = h.syms[sym]
    pers = [(h.s32(a + 0x14 + 12 * i + 8), h.u32(a + 0x14 + 12 * i + 4)) for i in range(min(h.u32(a), 32))]
    t = a + 0x194
    temp = [(h.s32(t + 0x14 + 12 * i + 8), h.u32(t + 0x14 + 12 * i + 4)) for i in range(2)]
    return ["%x:%d" % e for e in pers], ["%x:%d" % e for e in temp]
def script(h):
    yield from boot(h)
    for k in range(8):
        p = h.syms["gSequencePlayers"]
        print("t+%d  flags %02x state %d seq %02x  seqs %s  banks %s" % (k * 15, h.u8(p), h.u8(p + 2), h.u8(p + 5), pool(h, "gSeqLoadedPool"), pool(h, "gBankLoadedPool")), flush=True)
        yield 15
h = Harness(COPY); h.run(script, speed_limit=False); h.stop()
