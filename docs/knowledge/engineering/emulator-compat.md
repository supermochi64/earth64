# Emulator compatibility matrix

The play ROMs in the plugin sets people actually play N64 hacks with. Run it before a release, after perf work
and after anything touching rendering or timing.

```
# N64ENV = where your mupen64plus build, its plugins and ares live
E64_PLUGDIR=$N64ENV/plugins/extra \
  GLIDEN64=$N64ENV/plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so \
  bash tests/n64/emu/compat_matrix.sh out/roms/play_lsjw.z64 out/roms/play_nyc.z64
# ares (headless on an Xvfb display :99, see the gotchas):
export E64_ARES_TOOLS=$N64ENV/ares/tools ARES=$N64ENV/ares/ares ARES_DISPLAY=:99 \
  E64_ARES_PORT=9461 M64_ELF=$PWD/out/base/earth64-base.elf
python3 tests/n64/emu/ares_temple_fps.py out/roms/lsj.z64 out/tests/compat/ares_temple.json
ln -sf ../base/earth64-base.elf out/roms/play_nyc.elf
python3 tests/n64/emu/ares_fps.py out/roms/play_nyc.z64 8 | tail -n 1 > out/tests/compat/ares_nyc.json
python3 tests/n64/emu/compat_sheet.py out/tests/compat      # table on stdout + compat_sheet.jpg
```

Configs (compat_matrix.sh): `gliden64` (Project64 4, RMG, RetroArch mupen64plus-next HLE), `glide64mk2` (older
PJ64/mupen), `rice` (oldest default), `gliden64_cpo1` (CountPerOp 1 = Parallel Launcher's CPU timing),
`angrylion_lle` (exact RDP + parallel-RSP), plus ares (cycle-accurate RSP + parallel-RDP: the accurate class --
simple64, Parallel Launcher's LLE mode, real hardware).

Tours: `mupen_temple_fps.py` (world ROM: spawn x4, warp in, lodge/party/wing/stair/pit, Moloch fight) and
`mupen_fps.py` (New York: spawn x4 + ground probes). Game fps = game frames per 60 VIs (the emulated N64's own rate);
host VI/s = unthrottled speed of the test machine (>= 60 = real time; noisy on a shared machine).

## Results 2026-12-09 (master 9613aba, play_lsjw / play_nyc)

| setup | temple mean / min | New York mean / min | slowest host VI/s |
|---|---|---|---|
| GLideN64 (HLE) | 30.0 / 30.0 | 29.9 / 29.3 | 130 |
| Glide64mk2 (HLE) | 30.0 / 30.0 | 29.9 / 29.3 | 117 |
| Rice (HLE) | 30.0 / 30.0 | 29.9 / 29.3 | 129 |
| GLideN64, CountPerOp 1 | 30.0 / 30.0 | 30.0 / 30.0 | 133 |
| ares (accurate) | 29.8 / 28.9 | 25.0 / 19.8 | - |
| Project64 3.0.1 / 4.0 (Wine, GLideN64) | runs; see Project64 below | - | - |

- All four HLE plugins and ares draw the same picture (no missing geometry, HUD or effects). Rice draws the
  outdoor sky/ground flatter (no detail texture): cosmetic, legacy plugin.
- The weak spot is the dense Manhattan street view in accurate emulation: ~20 fps at the spawn (ares), CPU-bound.
  Not new: 2026-11-28 ares measured the same view at 19.5-25 (out/roms/manhattan_midtown.fps_ares.json).
  HLE emulators run it at 30.
- ares on a desktop with a discrete GPU measures HIGHER than ares on a laptop for the same ROM (temple door 30 vs 20, wing 29 vs 25):
  parallel-RDP waits on the GPU; the laptop's GPU is the bottleneck there. Judge ares fps on the desktop.

## Results 2026-12-09 after the New York performance work (play_nyc regenerated)

The world PVS, the far pass's view culls, near plane and guard band, the car mid model, find_floor memo and slot cull
(details and A/B numbers: perf.md, "2026-12-09"). ares on a desktop, same 8 views (`ares_fps.py ... 8`):

| ROM | spawn N / E / S / W | W 49th E | W 50th E | W 50th W | W 49th W | mean / min |
|---|---|---|---|---|---|---|
| before (master base, old play_nyc) | 19.8 / 20.1 / 19.8 / 20.2 | 23.5 | 25.4 | 24.4 | 20.3 | 21.7 / 19.8 |
| before, paired run | 23.5 / 21.4 / 20.4 / 21.3 | 24.1 | 25.4 | 23.7 | 20.0 | 22.5 / 20.0 |
| after the second step (no far guard band yet) | 30.3 / 29.5 / 29.6 / 30.0 | 26.2 | 29.4 | 26.5 | 29.6 | 28.9 / 26.2 |
| after (final base, play_nyc with the world PVS) | 29.8 / 30.0 / 29.6 / 29.6 | 29.8 | 30.2 | 29.2 | 28.5 | 29.6 / 28.5 |
| after, second run | 30.0 / 29.7 / 30.0 / 30.2 | 29.8 | 28.1 | 29.7 | 30.1 | 29.7 / 28.1 |

- The machine was loaded (load average 30-60) during all of these; a quiet one measures 1-3 fps higher on the street
  views. All 8 views hold >= 28 in both runs; RSP 28-34 ms, of which audio ~4.7 ms.
- GLideN64 (mupen, desktop) on the after ROM: 30.0 / 30.0 (host >= 124 VI/s, cache ~1.5 MB). HLE stays at 30.
- Temple tour (ares, `lsj.z64`): unchanged before / after (door, lodge 30; the party and fights as before).
- Same picture before and after in ares (sheet: out/tests/nycperf/nyc_before_after.jpg; camera yaw differs a
  little between runs, so pedestrians, pigeons and Mario's pose differ).

## Gotchas

- angrylion-plus in the ctypes harness (tests: `harness.py`) never delivers a frame callback: the ORIGINAL SM64 ROM
  stalls at frame 0-1 too, with parallel-RSP or HLE RSP. A harness limitation, not the game; ares covers the
  accurate RDP class (it uses parallel-RDP).
- `ares_temple_fps.py` needs the single-level LSJ ROM (out/roms/lsj.z64: it finds the door in the blob's object
  list); the world ROM has no flat object list (StopIteration).
- `ares_fps.py` reads symbols from `<rom>.elf` next to the ROM (ignores M64_ELF): symlink the base ELF.
- `tests/harness/ares_run.py` starts a private headless compositor (kwin_wayland). On a machine without it, a copy
  of ares_run.py that draws on an existing X display (`ARES_DISPLAY=:99`, an Xvfb) does the job: point
  `E64_ARES_TOOLS` at that copy's folder. The ares binary and its Database folder sit in `$N64ENV/ares`.
- A one-off `ConnectionResetError` from the ares GDB link happens under heavy host load: rerun.
- mupen_fps.py runs from tests/n64/emu: give it an absolute `E64_SHOTS`.

## Project64 (2026-12-09; GitHub #1, #5, #6)

The Windows emulator most players use. It runs headless on Linux under Wine, from the official zips
(pj64-emu.com, sha256 checked: 3.0.1-5664 = the public release, Dev-4.0.0-6807 = the 4.0 nightly):

```
tests/n64/emu/pj64_run.sh out/roms/x.z64 out/tests/pj64run          # 3.0.1, 60 s, a shot every 5 s
tests/n64/emu/pj64_run.sh --ver 4 --secs 90 --keys "40:x:400 45:Up+x:800" \
  --set "31150EFE-CDB91719-C:45|CpuType|1" out/roms/x.z64 out/tests/pj64run4                # 4.0, jumps, ROM setting
```

Exit 3 + `pj64_error.png` when Project64 opens its "Error" window. `--mem 4` gives an unknown ROM 4 MB, `--gfx
pj64video|jabo` the other video plugins, `--debugger` turns a recompiler stop into "Break point found at FILE LINE".
A ROM's own settings are a section `[CRC1-CRC2-C:45]` (header words 0x10/0x14) in Config/Project64.cfg: `CpuType=1`
(interpreter), `Linking=0` (advanced block linking off), `RDRAM Size=4194304|8388608`. Keys go through
Project64-Input's keyboard: x = A, c = B, z = Z, Return = START, arrows = stick.

| Project64 | release ROM (fedb77bb) | fixed base (3e498b76) |
|---|---|---|
| 3.0.1 defaults (8 MB, recompiler, GLideN64 / Project64-Video / Jabo) | boots, plays; first red coin: "Fatal Error: Stopping emulation" | boots, all 8 red coins, the star |
| 4.0 Dev-6807 defaults | same Fatal Error | boots, red coins |
| 3.0.1, Memory size 4 MB (GLideN64, Project64-Video) | silent black screen | text page: "EARTH 64 NEEDS 8 MB RAM", the menu path |

**Red coin crash (#1, #5).** x86RecompilerOps.cpp SyncRegState (block linking) has no case for a register state
CONST_32_SIGN; its `default:` stops the emulation ("Fatal Error: Stopping emulation", line 9537 in 3.0.1). Project64
compiles a whole function the first time it runs. GCC had compiled the decomp's build_synthetic_wave repeat loop
with self-loops (`bnez v0, .` / `b .`) for the impossible sampleCount == 0 case, and compiling that function
triggered the stop. In the US sound bank, synthetic-wave instrument 128 is used only by the two red coin jingles, so
the game dies on the first red coin. Fix: base/patches/src__audio__playback.c.patch (one plain copy loop).
tests/base/test_pj64.py fails on any new branch-to-self outside the vanilla idle/fatal loops (thread1_idle,
anim_and_audio_for_walk, ... each one runs fine in 3.0.1). Workaround for ROMs built before the fix, in 3.0.1:
Options > Settings > ROM Settings: untick "Advanced Block Linking" (tested: `Linking=0`, the red stack collected, no
stop). In the 4.0 nightly, `Linking=0` and `CpuType=1` in the ROM's section did not take effect in our runs: the same
stop, now at x86RecompilerOps.cpp 8973 (SyncRegState's default again). There, only a ROM built on the fixed base helps.

**Black screen (#6).** With "Memory Size" 4 MB (a ROM setting, or an old version's default) every write above
0x80400000 is lost, and the game hung without a word. The base now checks osMemSize first (e64_rampak.c: a CPU-drawn
text page in framebuffer 0, which lies below 4 MB). test_pj64.py boots it with mupen64plus DisableExtraMem. Project64
3.0.1 gives an unknown ROM 8 MB. Project64 also writes the size to 0x80000318.

Wine on a headless Linux machine (each one was a hang; pj64_run.sh does all of it):
- An /etc/hosts that is a 300k-line block list: Wine's dnsapi parses it forever (wineboot never ends). Every Wine process
  runs in `unshare --user --map-root-user --mount` with a 3-line hosts file bind-mounted over /etc/hosts, then an
  inner `unshare --user --map-user=UID` (a plain --map-current-user loses the mount capability on exec).
- No sound device: the audio plugin blocks the CPU thread in AiLenChanged (a black window at 0 % CPU), also with the
  original game. `ALSA_CONFIG_PATH` points the default pcm at the null plugin. The same thing can cause "black
  screen" reports from players whose audio output is gone.
- No window manager, so the window never gets the focus: `[Settings] Auto Sleep=0`. The first-run language dialog is
  skipped with `Current Language=English` plus a graphics plugin set in the cfg.
- Kill by PID only (shared box): every process whose environment holds the prefix's WINEPREFIX. Killing only
  wineserver leaves ~150 service processes behind. A pgrep -f pattern can match your own ssh shell.
- A private Xvfb :97 (:99 is Chrome's and ares').
