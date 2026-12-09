#!/usr/bin/env python3
"""Project64's two traps (docs/knowledge/engineering/emulator-compat.md, Project64; GitHub #1, #5, #6):

  1. Self-loops in the code (red coin "Fatal Error: Stopping emulation", #1 #5). Project64 3.0.1 and 4.0 compile a
     whole function the first time it runs; when that function holds a branch to itself (GCC writes `bnez v0, .` /
     `b .` for loops it proves endless, e.g. the decomp's build_synthetic_wave with sampleCount 0) its recompiler can
     stop in SyncRegState (advanced block linking, the default). Static check: no branch-to-self in any executable
     section of the base ELF except the vanilla game's own idle/fatal loops (allowlist below, each one tried in
     Project64), and none at all in build_synthetic_wave.
  2. 4 MB of RDRAM (black screen, #6): the ROM needs the Expansion Pak. Booted with 4 MB (mupen64plus
     DisableExtraMem), e64_rampak.c must put its text page into framebuffer 0 and stop: osMemSize 4 MB, the page's
     yellow title and white lines are in RDRAM, the game never started (gGlobalTimer 0), and it stays like that.
usage: test_pj64.py ROM [OUTDIR]   (M64_ELF: the base ELF)"""
import os
import struct
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
import harness as H  # noqa: E402  (e64lib put it on the path)

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(E.OUT, "tests", "pj64")
os.makedirs(out, exist_ok=True)
res = E.Result("pj64")
ELF = os.environ.get("M64_ELF", os.path.join(E.OUT, "base", "earth64-base.elf"))

# the vanilla game's endless loops (idle thread, "out of objects", goddard's exits, ...): Project64 3.0.1 compiles
# them without trouble (thread1_idle from the boot on, anim_and_audio_for_walk as soon as Mario walks)
ALLOW = {"thread1_idle", "turn_off_audio", "anim_and_audio_for_walk", "allocate_object", "gd_exit", "func_801A4808",
         "Unknown801A5344", "func_801A520C"}


def elf_self_loops(path):
    """(function, address, word) of every branch to itself inside a function (the ELF's STT_FUNC symbols with a size:
    C code; the data and the RSP microcode the sections also hold are not looked at)"""
    d = open(path, "rb").read()
    assert d[:4] == b"\x7fELF" and d[4] == 1 and d[5] == 2, "a 32-bit big-endian ELF"
    shoff, = struct.unpack_from(">I", d, 0x20)
    shentsize, shnum = struct.unpack_from(">HH", d, 0x2E)
    secs = [struct.unpack_from(">IIIIIIIIII", d, shoff + i * shentsize) for i in range(shnum)]
    hits, seen = [], set()
    for s in secs:
        if s[1] != 2:  # SHT_SYMTAB
            continue
        strtab = secs[s[6]]
        for k in range(s[5] // 16):
            name, value, size, info, other, shndx = struct.unpack_from(">IIIBBH", d, s[4] + k * 16)
            if info & 0xF != 2 or size == 0 or shndx == 0 or shndx >= len(secs) or (shndx, value) in seen:
                continue  # (STT_FUNC with a size, once)
            seen.add((shndx, value))
            sec = secs[shndx]
            if sec[1] != 1 or not sec[2] & 4:  # SHT_PROGBITS + SHF_EXECINSTR
                continue
            fn = d[strtab[4] + name:d.index(b"\0", strtab[4] + name)].decode(errors="replace")
            off = sec[4] + value - sec[3]
            for i in range(0, size - 3, 4):
                w, = struct.unpack_from(">I", d, off + i)
                op, rs, rt, imm = w >> 26, (w >> 21) & 31, (w >> 16) & 31, w & 0xFFFF
                if imm != 0xFFFF:
                    continue
                # beq/bne/blez/bgtz (+likely), REGIMM bltz/bgez (+al, likely), bc1f/bc1t (+likely)
                if op in (4, 5, 6, 7, 20, 21, 22, 23) or (op == 1 and rt in (0, 1, 2, 3, 16, 17, 18, 19)) \
                        or (op == 17 and rs == 8):
                    hits.append((fn, value + i, w))
    return hits


hits = elf_self_loops(ELF)
bad = [(f, a, w) for f, a, w in hits if f not in ALLOW]
for f, a, w in hits:
    print("self-loop %08x %08x in %s%s" % (a, w, f, "" if (f, a, w) in bad else " (allowed)"), flush=True)
res.check("no self-loop branches outside the vanilla idle/fatal loops (Project64 recompiler)", not bad,
          ", ".join("%s@%08x" % (f, a) for f, a, _ in bad))
res.check("build_synthetic_wave has no self-loop (the red coin jingle)", not any(f == "build_synthetic_wave" for f, _, _ in hits))

# ---- 4 MB ----
_configure = H.Harness._configure


def configure_4mb(self, save_dir):
    _configure(self, save_dir)
    import ctypes as C
    h = C.c_void_p()
    self.core.ConfigOpenSection(b"Core", C.byref(h))
    self.core.ConfigSetParameter(h, b"DisableExtraMem", 3, C.byref(C.c_int(1)))  # M64TYPE_BOOL


H.Harness._configure = configure_4mb


def rgba16(r, g, b):
    return ((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | 1


YELLOW, WHITE = rgba16(255, 220, 80), rgba16(240, 240, 240)


def count(h, fb, rows, color):
    n = 0
    for y in rows:
        row = bytes(h.rdram[(fb & 0x7FFFFF) + y * 640:(fb & 0x7FFFFF) + y * 640 + 640])
        # (RDRAM is word-swapped in the harness: two u16 per little-endian u32)
        for x in range(0, 640, 4):
            w, = struct.unpack_from("<I", row, x)
            n += (w >> 16 == color) + (w & 0xFFFF == color)
    return n


def boot_4mb():
    """the page renders no display list, so there are no frames to step the harness by: the core runs on its own
    for a few seconds (no speed limit) and the RDRAM is read from outside"""
    import ctypes as C
    import threading
    import time
    h = H.Harness(rom, save_dir=os.path.join(out, "save"))
    th = threading.Thread(target=h._exec, daemon=True)
    th.start()
    time.sleep(0.5)
    h.core.CoreDoCommand(17, 5, C.byref(C.c_int(0)))  # CORE_STATE_SET SPEED_LIMITER off
    time.sleep(5)
    h.core.DebugMemGetPointer.restype = C.c_void_p
    h.rdram = (C.c_ubyte * 0x400000).from_address(h.core.DebugMemGetPointer(1))  # M64P_DBG_PTR_RDRAM
    mem = h.u32(0x80000318)
    res.check("the emulator gives 4 MB (osMemSize)", mem == 0x400000, hex(mem))
    fb = h.syms["gFramebuffers"]
    ny, nw = count(h, fb, range(20, 54), YELLOW), count(h, fb, range(56, 230), WHITE)
    print("page pixels: yellow %d white %d" % (ny, nw), flush=True)
    res.check("the page's title is drawn (framebuffer 0)", ny > 800, str(ny))
    res.check("the page's instructions are drawn", nw > 2500, str(nw))
    res.check("the game did not start (gGlobalTimer 0)", h.u32("gGlobalTimer") == 0, str(h.u32("gGlobalTimer")))
    time.sleep(2)
    res.check("it stays on the page", count(h, fb, range(20, 54), YELLOW) == ny and h.u32("gGlobalTimer") == 0)
    res.check("the core still runs (no crash)", th.is_alive())
    h.stop()
    th.join(10)


boot_4mb()
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
