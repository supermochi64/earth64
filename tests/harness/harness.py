"""Automated playtest harness for the SM64 build.

Drives the mupen64plus core in-process via ctypes, feeds controller input
from a Python generator script, reads RDRAM and grabs screenshots.

A script is a generator taking the Harness; every `yield n` advances n VI
frames (60 per second; the game logic runs at 30).
"""
import ctypes as C
import os
import tempfile
import struct
import sys
import threading

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
M64 = os.environ.get("M64_BUNDLE", os.path.expanduser("~/.local/src/mupen64plus-bundle-linux64-2.6.0"))
SM64 = os.path.join(os.path.dirname(HERE), "sm64-master")
WORK = os.environ.get("M64_WORK", os.path.join(tempfile.gettempdir(), "m64work"))
SCREEN = tuple(int(v) for v in os.environ.get("M64_RES", "640x480").split("x"))
# glide64mk2 reads back black frames under the SDL Wayland backend
os.environ.setdefault("SDL_VIDEODRIVER", "x11")
# with the screen off/locked the compositor stops presenting and a vsynced swap blocks forever
os.environ.setdefault("vblank_mode", "0")

# N64 button bits (as in the mupen64plus BUTTONS union)
R_DPAD, L_DPAD, D_DPAD, U_DPAD = 0x1, 0x2, 0x4, 0x8
START, Z, B, A = 0x10, 0x20, 0x40, 0x80
R_CBUTTON, L_CBUTTON, D_CBUTTON, U_CBUTTON = 0x100, 0x200, 0x400, 0x800
R, L = 0x1000, 0x2000

DBGCB = C.CFUNCTYPE(None, C.c_void_p, C.c_int, C.c_char_p)
STATECB = C.CFUNCTYPE(None, C.c_void_p, C.c_int, C.c_int)
FRAMECB = C.CFUNCTYPE(None, C.c_uint)


def load_symbols(version="us"):
    import subprocess
    syms = {}
    elf = os.environ.get("M64_ELF") or os.path.join(SM64, "build", version, "sm64.%s.elf" % version)
    out = subprocess.run([os.environ.get("MIPS_NM", "mips64-elf-nm"), elf],
                         capture_output=True, text=True).stdout
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 3:
            try:
                syms.setdefault(parts[2], int(parts[0], 16))
            except ValueError:
                pass
    return syms


class Harness:
    def __init__(self, rom, verbose=False, save_dir=None):
        os.makedirs(WORK, exist_ok=True)
        self.verbose = verbose
        self.keys = 0
        self.stick = (0, 0)
        self.frame = 0
        self.log = []
        self.syms = load_symbols()
        self._dbg = DBGCB(self._on_debug)
        self._state = STATECB(lambda c, p, v: None)
        self._frame_cb = FRAMECB(self._on_frame)
        self.core = C.CDLL(os.path.join(M64, "libmupen64plus.so.2"), mode=C.RTLD_GLOBAL)
        cfg = os.path.join(WORK, "cfg")
        os.makedirs(cfg, exist_ok=True)
        r = self.core.CoreStartup(0x020001, cfg.encode(), M64.encode(), None, self._dbg, None, self._state)
        assert r == 0, "CoreStartup failed %d" % r
        self._configure(save_dir or os.path.join(WORK, "save"))
        with open(rom, "rb") as f:
            data = f.read()
        self._rom = C.create_string_buffer(data, len(data))
        r = self.core.CoreDoCommand(1, len(data), self._rom)  # ROM_OPEN
        assert r == 0, "ROM open failed %d" % r
        self.input = C.CDLL(os.path.join(HERE, "scriptinput.so"))
        self.plugins = []
        plugins = [(2, os.environ.get("M64_GFX", os.path.join(M64, "mupen64plus-video-glide64mk2.so")))]
        if os.environ.get("M64_AUDIO_PLUGIN"):          # (playthrough/dumpaudio: the emulated audio to a file)
            plugins.append((3, os.environ["M64_AUDIO_PLUGIN"]))
        elif os.environ.get("M64_AUDIO"):
            plugins.append((3, os.path.join(M64, "mupen64plus-audio-sdl.so")))
        for ptype, lib in plugins + [
                           (4, os.path.join(HERE, "scriptinput.so")),
                           (1, os.environ.get("M64_RSP", os.path.join(M64, "mupen64plus-rsp-hle.so")))]:
            h = C.CDLL(lib, mode=C.RTLD_LOCAL | 0x8)  # (DEEPBIND: GLideN64 has its own ConfigGetSharedDataFilepath)
            h.PluginStartup(C.c_void_p(self.core._handle), None, self._dbg)
            r = self.core.CoreAttachPlugin(ptype, C.c_void_p(h._handle))
            assert r == 0, "attach %s failed %d" % (lib, r)
            self.plugins.append(h)
        self.core.CoreDoCommand(15, 0, self._frame_cb)  # SET_FRAME_CALLBACK
        self.core.DebugMemGetPointer.restype = C.c_void_p
        self.rdram = None
        self.script = None
        self.wait = 0
        self.done = threading.Event()
        self.error = None
        self.watchdog = 8
        self.on_stall = None
        self.stalled = False
        self.in_callback = False
        # rom-perf: M64_LAGLOG=path appends one line per game frame that took more than 2 VIs
        self._lag_f = open(os.environ["M64_LAGLOG"], "a") if os.environ.get("M64_LAGLOG") else None
        self._lag_prev = None

    def _configure(self, save_dir):
        os.makedirs(save_dir, exist_ok=True)
        h = C.c_void_p()
        self.core.ConfigOpenSection(b"Core", C.byref(h))
        self.core.ConfigSetParameter(h, b"SaveSRAMPath", 4, C.c_char_p(save_dir.encode()))
        self.core.ConfigSetParameter(h, b"SaveStatePath", 4, C.c_char_p(os.path.join(WORK, "states").encode()))
        self.core.ConfigSetParameter(h, b"ScreenshotPath", 4, C.c_char_p(os.path.join(WORK, "shots").encode()))
        one = C.c_int(1)
        self.core.ConfigSetParameter(h, b"OnScreenDisplay", 2, C.byref(C.c_int(0)))
        if os.environ.get("M64_CPO"):          # CountPerOp: 1 = CPU overclock (Parallel Launcher default)
            self.core.ConfigSetParameter(h, b"CountPerOp", 1, C.byref(C.c_int(int(os.environ["M64_CPO"]))))
        if os.environ.get("M64_EMU"):          # 0 = pure interpreter (live PC, for the sampling profiler)
            self.core.ConfigSetParameter(h, b"R4300Emulator", 1, C.byref(C.c_int(int(os.environ["M64_EMU"]))))
        v = C.c_void_p()
        self.core.ConfigOpenSection(b"Video-General", C.byref(v))
        # (M64_RES=1280x960: a common play resolution -- texture shimmer in the distance shows there, bugs 2026-10-02)
        self.core.ConfigSetParameter(v, b"ScreenWidth", 1, C.byref(C.c_int(SCREEN[0])))
        self.core.ConfigSetParameter(v, b"ScreenHeight", 1, C.byref(C.c_int(SCREEN[1])))
        del one

    def _on_debug(self, ctx, level, msg):
        m = msg.decode(errors="replace")
        if self.verbose or level <= 1:
            print("[m64]", m, file=sys.stderr)

    # ---- frame loop ----
    def _on_frame(self, n):
        self.frame += 1
        self.in_callback = True
        try:
            if self.rdram is None:
                p = self.core.DebugMemGetPointer(1)
                if p:
                    self.rdram = (C.c_ubyte * 0x800000).from_address(p)
            self._push_keys()
            if self._lag_f is not None and self.rdram is not None:
                self._lag_check()
            if os.environ.get("M64_CAMJIT") and self.rdram is not None:
                self._camjit()
            if self.wait > 0:
                self.wait -= 1
                return
            if self.script is None:
                return
            nxt = next(self.script)
            self.wait = max(0, int(nxt or 1) - 1)
        except StopIteration:
            self.script = None
            self.stop()
        except Exception as e:  # noqa
            import traceback
            traceback.print_exc()
            self.error = e
            self.script = None
            self.stop()
        finally:
            self.in_callback = False

    def _camjit(self):
        """M64_CAMJIT=1: watch the camera's distance to Mario every frame; jumps of over 80 units a frame (with Mario
        moving under 60) are counted per level and printed as CAMJIT lines at the end (2026-10-07: the camera zoomed
        wildly in narrow places)."""
        import math as _m
        try:
            b, mm = self.syms["gLakituState"], self.syms["gMarioStates"]
            cam = (self.f32(b + 0x0C), self.f32(b + 0x10), self.f32(b + 0x14))
            mar = (self.f32(mm + 0x3C), self.f32(mm + 0x40), self.f32(mm + 0x44))
            lvl = self.s16(self.syms["gCurrLevelNum"])
        except Exception:  # noqa
            return
        d = _m.dist(cam, mar)
        st = getattr(self, "_cj", None)
        if st is None:
            st = self._cj = {"last": None, "jumps": {}, "where": {}}
            import atexit
            atexit.register(lambda: [print("CAMJIT level %d: %d jumps, e.g. at %s" % (l, n, st["where"][l][:5]))
                                     for l, n in sorted(st["jumps"].items())])
        if st["last"] is not None:
            ld, lm, ll = st["last"]
            if ll != lvl or _m.dist(mar, lm) > 200:
                st["quiet"] = 45                  # (a warp or a teleport: the camera catches up)
            if st.get("quiet", 0) > 0:
                st["quiet"] -= 1
            elif abs(d - ld) > 80 and _m.dist(mar, lm) < 60 and d < 3000 and ld < 3000:
                st["jumps"][lvl] = st["jumps"].get(lvl, 0) + 1
                hit = ()
                if "gShPullHit" in self.syms and self.f32(self.syms["gShPullHit"] + 12) > 0.5:
                    hit = tuple(int(self.f32(self.syms["gShPullHit"] + 4 * k)) for k in range(3))
                st["where"].setdefault(lvl, []).append((tuple(int(v) for v in mar), int(d - ld), hit))
        st["last"] = (d, mar, lvl)

    def _lag_check(self):
        v = self.u32("gNumVblanks")
        if self._lag_prev is not None and 2 < v - self._lag_prev < 30 and self.u8("sCurrPlayMode") == 0:
            base = self.syms["gMarioStates"]
            pos = tuple(int(self.f32(base + 0x3C + 4 * i)) for i in range(3))
            self._lag_f.write("%s frame %d vis %d level %d area %d mario %s act %x objs %d\n" % (
                os.path.basename(sys.argv[0]), self.frame, v - self._lag_prev, self.s16("gCurrLevelNum"),
                self.s16("gCurrAreaIndex"), pos, self.u32(base + 0xC), self.s32("gObjectCounter")))
            self._lag_f.flush()
        self._lag_prev = v

    def _push_keys(self):
        x, y = self.stick
        v = (self.keys & 0xFFFF) | ((x & 0xFF) << 16) | ((y & 0xFF) << 24)
        self.input.ScriptSetKeys(0, C.c_uint(v))

    def stop(self):
        self.core.CoreDoCommand(6, 0, None)  # STOP

    def run(self, script_fn, speed_limit=False):
        self.script = script_fn(self)
        lim = C.c_int(1 if speed_limit else 0)
        th = threading.Thread(target=self._exec, daemon=True)
        th.start()
        # speed limiter must be set once emulation runs
        import time
        time.sleep(0.5)
        self.core.CoreDoCommand(17, 5, C.byref(lim))  # CORE_STATE_SET SPEED_LIMITER
        last, stall = -1, 0
        while th.is_alive():
            th.join(1.0)
            if self.frame == last:
                stall += 1
                if stall >= self.watchdog:
                    print("WATCHDOG: no frames for %ds at frame %d" % (stall, self.frame), file=sys.stderr)
                    if self.on_stall:
                        try:
                            self.on_stall(self)
                        except Exception as e:  # noqa
                            print("on_stall failed:", e, file=sys.stderr)
                    self.stalled = True
                    self.stop()
                    th.join(5)
                    break
            else:
                last, stall = self.frame, 0
        if self._lag_f is not None and self.rdram is not None and "gShGfxPoolPeak" in self.syms:
            self._lag_f.write("%s gfx pool peak %d bytes, %d frames\n" % (os.path.basename(sys.argv[0]), self.s32("gShGfxPoolPeak"), self.frame))
            self._lag_f.flush()
        if self.error:
            raise self.error

    def _exec(self):
        self.core.CoreDoCommand(5, 0, None)  # EXECUTE (blocks)

    # ---- input helpers ----
    def press(self, keys=0, stick=(0, 0)):
        self.keys = keys
        self.stick = stick

    def release(self):
        self.keys = 0
        self.stick = (0, 0)

    # ---- memory ----
    def addr(self, a):
        if isinstance(a, str):
            a = self.syms[a]
        return a & 0x7FFFFF

    def u8(self, a):
        a = self.addr(a)
        return self.rdram[a ^ 3]

    def u16(self, a):
        a = self.addr(a)
        return self.u8(a) << 8 | self.u8(a + 1)

    def s16(self, a):
        v = self.u16(a)
        return v - 0x10000 if v & 0x8000 else v

    def u32(self, a):
        a = self.addr(a)
        return struct.unpack_from("<I", bytes(self.rdram[a:a + 4]))[0]

    def s32(self, a):
        v = self.u32(a)
        return v - (1 << 32) if v & 0x80000000 else v

    def f32(self, a):
        return struct.unpack(">f", struct.pack(">I", self.u32(a)))[0]

    def w8(self, a, v):
        a = self.addr(a)
        self.rdram[a ^ 3] = v & 0xFF

    def w16(self, a, v):
        a = self.addr(a)
        self.w8(a, v >> 8)
        self.w8(a + 1, v)

    def w32(self, a, v):
        a = self.addr(a)
        struct.pack_into("<I", self.rdram, a, v & 0xFFFFFFFF)

    def wf32(self, a, v):
        self.w32(a, struct.unpack(">I", struct.pack(">f", v))[0])

    # ---- screenshots ----
    def screenshot(self, path):
        w, h = SCREEN
        buf = (C.c_ubyte * (w * h * 3))()
        r = self.core.CoreDoCommand(18, 0, buf)  # READ_SCREEN
        img = Image.frombuffer("RGB", (w, h), bytes(buf), "raw", "RGB", 0, -1)
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        img.save(path)
        return r

    def savestate(self, path):
        self.core.CoreDoCommand(11, 1, C.c_char_p(path.encode()))  # STATE_SAVE, m64p format

    def loadstate(self, path):
        self.core.CoreDoCommand(10, 0, C.c_char_p(path.encode()))  # STATE_LOAD


# ---- game-specific helpers (gMarioStates etc.) ----
class Mario:
    """Offsets into struct MarioState (see include/types.h)."""
    ACTION = 0x0C
    POS = 0x3C
    VEL = 0x48
    FORWARD_VEL = 0x54
    FACE_YAW = 0x2E
    HEALTH = 0xAE
    NUM_COINS = 0xA8
    NUM_STARS = 0xAA
    NUM_LIVES = 0xAD


def mario_pos(h):
    base = h.syms["gMarioStates"]
    return tuple(h.f32(base + Mario.POS + 4 * i) for i in range(3))


def set_mario_pos(h, x, y, z):
    base = h.syms["gMarioStates"]
    for i, v in enumerate((x, y, z)):
        h.wf32(base + Mario.POS + 4 * i, v)
