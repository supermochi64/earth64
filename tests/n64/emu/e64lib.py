"""Earth 64 emulator test helpers on top of the m64 harness (mupen64plus in-process).

Set M64_HARNESS to the harness directory (default tests/harness) and M64_ELF to the base
ROM's ELF (default out/base/earth64-base.elf) so symbols resolve.
"""
import os
import sys
import math
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.environ.get("M64_HARNESS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
# the ELF of the base the ROM was built from: <rom>.elf next to the ROM (tests/n64/emu/mkrom.sh copies it)
_rom_arg = next((a for a in sys.argv[1:] if a.endswith(".z64")), None)
if _rom_arg and os.path.exists(_rom_arg[:-4] + ".elf"):
    os.environ.setdefault("M64_ELF", _rom_arg[:-4] + ".elf")
os.environ.setdefault("M64_ELF", os.path.join(ROOT, "out", "base", "earth64-base.elf"))
os.environ.setdefault("SDL_VIDEODRIVER", "offscreen")
# E64_FAST=1 (the world suite): a work dir of our own whose config skips the audio lists and GLideN64's copies back
# to RDRAM (tests/n64/emu/e64_mupen.cfg; neither changes what the game does or what a shot shows), and E64_HEADLESS=1
# the null video plugin (tests/n64/emu/nullvideo.so: nothing drawn, ~2x faster; screenshots are skipped).
# Off by default: other users of the shared harness keep its behaviour.
NULL_VIDEO = os.path.join(HERE, "nullvideo.so")
if os.environ.get("E64_HEADLESS") == "1":
    if not os.path.exists(NULL_VIDEO) or os.path.getmtime(NULL_VIDEO) < os.path.getmtime(NULL_VIDEO[:-3] + ".c"):
        import subprocess
        subprocess.run(["sh", os.path.join(HERE, "build_nullvideo.sh")], check=True)
    os.environ["M64_GFX"] = NULL_VIDEO
if os.environ.get("E64_FAST") == "1":
    # (E64_FAST_WORK: a work folder of the caller's own -- for tests run side by side, each with
    # its own EEPROM folder; default the one the world suite shares)
    _work = os.environ.get("E64_FAST_WORK") or os.path.join(ROOT, "out", "m64work_fast")
    os.makedirs(os.path.join(_work, "cfg"), exist_ok=True)
    _cfg = os.path.join(_work, "cfg", "mupen64plus.cfg")
    _src = os.path.join(HERE, "e64_mupen.cfg")
    if not os.path.exists(_cfg) or open(_cfg).read() != open(_src).read():
        _tmp = _cfg + ".%d" % os.getpid()
        open(_tmp, "w").write(open(_src).read())
        os.replace(_tmp, _cfg)
    os.environ["M64_WORK"] = _work

from testlib import *  # noqa: E402,F401
import testlib  # noqa: E402

HEADLESS = os.path.basename(os.environ.get("M64_GFX", "")) == "nullvideo.so"
if HEADLESS:
    testlib.Harness.screenshot = lambda self, path: None

LEVEL_E64 = 9  # LEVEL_BOB's slot
NO_FLOOR = -31000  # find_floor gives FLOOR_LOWER_LIMIT (-32000 in the base since Dec 2026, -11000 before) when there is none; ground may sit at -28000


def blob_rom_of(rom_path):
    """where the level blob starts in a ROM file: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    with open(rom_path, "rb") as f:
        for at in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000):
            f.seek(at)
            if f.read(4) == b"E64L":
                return at
    return 0x00800000


def blob_header(rom_path, blob_rom=None):
    """The level header + chunk table + objects, parsed from the ROM file."""
    if blob_rom is None:
        blob_rom = blob_rom_of(rom_path)
    with open(rom_path, "rb") as f:
        f.seek(blob_rom)
        head = f.read(0x80)
        assert head[:4] == b"E64L", "no blob in the ROM"
        total = struct.unpack(">I", head[8:12])[0]
        f.seek(blob_rom)
        blob = f.read(total)
    u32 = lambda o: struct.unpack(">I", blob[o:o + 4])[0]
    s16 = lambda o: struct.unpack(">h", blob[o:o + 2])[0]
    h = dict(spawn=(s16(0x24), s16(0x26), s16(0x28)), yaw=s16(0x2A), extent=s16(0x38), deathY=s16(0x3A))
    objs = []
    o = u32(0x1C) & 0xFFFFFF
    for i in range(u32(0x20)):
        q = o + i * 12
        t, x, y, z, yaw, p = struct.unpack(">HhhhhH", blob[q:q + 12])
        objs.append(dict(type=t, x=x, y=y, z=z, yaw=yaw, param=p))
    h["objects"] = objs
    chunks = []
    o = u32(0x0C) & 0xFFFFFF
    stride = 24 if u32(4) >= 2 else 20  # (blob version 2: + page, altPage)
    for i in range(u32(0x10)):
        q = o + i * stride
        x0, z0, x1, z1, y0, y1 = struct.unpack(">hhhhhh", blob[q:q + 12])
        chunks.append(dict(x0=x0, z0=z0, x1=x1, z1=z1, y0=y0, y1=y1, layer=blob[q + 12], lod=blob[q + 13]))
    h["chunks"] = chunks
    return h


def e64_state(h):
    b = h.syms["gE64"]
    return dict(header=h.u32(b), loaded=h.s32(b + 4), poolFreeBefore=h.u32(b + 8), poolFreeAfter=h.u32(b + 12),
                chunksDrawn=h.s32(b + 16), chunksCulled=h.s32(b + 20), cars=h.s32(b + 24),
                cacheSize=h.u32(b + 28), cacheUsed=h.u32(b + 32), pagesResident=h.s32(b + 36), chunksMissing=h.s32(b + 40),
                pageLoads=h.s32(b + 44), bytesLoaded=h.u32(b + 48), pagesLoading=h.s32(b + 52), pagesDoomed=h.s32(b + 56),
                maxMissing=h.s32(b + 60), chunksMissingNear=h.s32(b + 64), chunksHidden=h.s32(b + 68),
                chunksMissingCovered=h.s32(b + 72))


def boot(h, max_frames=3000):
    """Power-on -> the EARTH 64 logo -> the map level by itself (no input: the base goes straight into the map with
    save file A, docs/knowledge/engineering/boot-and-logo.md) until Mario stands in it."""
    for _ in range(max_frames):
        yield 1
        # the character select screen (e64_chars.c): A after a moment (else it starts by itself after 240 idle frames)
        # (and let go once it took the press: an A still held in the map is no jump)
        if "gE64Char" in h.syms and h.s32(h.syms["gE64Char"] + 0x10):
            f = h.s32(h.syms["gE64Char"] + 0x20)
            h.keys = 0x80 if 14 <= f <= 16 and not h.s32(h.syms["gE64Char"] + 0x24) else 0
        if h.s16("gCurrLevelNum") == LEVEL_E64 and h.s16("sCurrPlayMode") == 0 and h.u32(h.syms["gMarioStates"] + Mario.ACTION) != 0:
            break
    for _ in range(60):
        yield 1
        if mario_ready(h):
            break
    yield 30


def teleport(h, x, y, z, yaw=None, settle=40):
    set_mario_pos(h, x, y, z)
    if yaw is not None:
        h.w16(h.syms["gMarioStates"] + Mario.FACE_YAW, yaw & 0xFFFF)
    # reset velocities so he lands where he was put
    for i in range(3):
        h.wf32(h.syms["gMarioStates"] + Mario.VEL + 4 * i, 0.0)
    h.wf32(h.syms["gMarioStates"] + Mario.FORWARD_VEL, 0.0)
    # and the action: put mid-slide (e.g. after a steep-slope probe) he would keep sliding after landing
    # (only actions of SM64's "moving" group, which all slides belong to; the car and others are left alone)
    ACT_FREEFALL, ACT_GROUP_MASK, ACT_GROUP_MOVING = 0x0100088C, 0x1C0, 0x040
    if h.u32(h.syms["gMarioStates"] + Mario.ACTION) & ACT_GROUP_MASK == ACT_GROUP_MOVING:
        h.w32(h.syms["gMarioStates"] + Mario.ACTION, ACT_FREEFALL)
    yield settle


def floor_height(h):
    """Mario's floor height (struct MarioState.floorHeight at 0x70)."""
    return h.f32(h.syms["gMarioStates"] + 0x70)


def fps(h, frames=120):
    """Game frames per second over `frames` VIs (SM64 runs at 30 when it keeps up)."""
    t0, v0 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
    yield frames
    t1, v1 = h.u32("gGlobalTimer"), h.u32("gNumVblanks")
    h._fps = 60.0 * (t1 - t0) / max(1, v1 - v0)
