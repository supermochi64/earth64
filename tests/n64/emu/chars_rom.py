#!/usr/bin/env python3
"""A generated ROM with another starting character (docs/CHARACTERS.md): the blob header's word 0xFC (version 3+
headers; what `tools/generate.mjs --character` writes) set in a copy, the boot checksum fixed, the ELF copied along.
   python3 tests/n64/emu/chars_rom.py out/roms/<name>.z64 dario [OUT.z64]   (default out/roms/<name>_dario.z64)"""
import os
import shutil
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.join(HERE, "..", "..", "base"))
from n64rom import fix_crc  # noqa: E402

CHARS = ["mario", "dario", "trump", "elon"]


def blob_rom_of(path):
    with open(path, "rb") as f:
        for at in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000):
            f.seek(at)
            if f.read(4) == b"E64L":
                return at
    return 0x00A80000


def make(src, char, dst=None):
    c = CHARS.index(char)
    dst = dst or "%s_%s.z64" % (src[:-4], char)
    rom = bytearray(open(src, "rb").read())
    at = blob_rom_of(src)
    assert rom[at:at + 4] == b"E64L", "no blob in the ROM"
    version = struct.unpack(">I", rom[at + 4:at + 8])[0]
    assert version >= 3, "a version %d blob has no 0x100-byte header (generate with --character instead)" % version
    rom[at + 0xFC:at + 0x100] = struct.pack(">I", c)
    fix_crc(rom)
    open(dst, "wb").write(rom)
    for ext in (".elf", ".probes.json"):
        if os.path.exists(src[:-4] + ext):
            shutil.copy(src[:-4] + ext, dst[:-4] + ext)
    return dst


if __name__ == "__main__":
    print(make(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None))
