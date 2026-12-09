#!/bin/bash
# The emulator-compatibility matrix: the play ROMs in every plugin set people play N64 hacks with.
#   mupen64plus HLE + GLideN64      (Project64 4, RMG, RetroArch mupen64plus-next HLE, simple64's HLE option)
#   mupen64plus HLE + Glide64mk2    (older Project64 / mupen setups; a common player setup)
#   mupen64plus HLE + Rice          (the oldest default plugin)
#   mupen64plus LLE (parallel-rsp) + angrylion-plus  (the exact RDP: same output as parallel-RDP in
#                                   simple64 / RMG / Parallel Launcher / RetroArch; the accurate class)
#   mupen64plus HLE + GLideN64 + CountPerOp 1 (Parallel Launcher's default CPU timing)
# (ares, the cycle-accurate RSP, runs locally: tests/n64/emu/ares_temple_fps.py, ares_fps.py.)
# Each config: the temple tour on the world ROM (mupen_temple_fps.py) and the New York views (mupen_fps.py).
#
#   tests/n64/emu/compat_matrix.sh [LSJW_ROM] [NYC_ROM] [CONFIG...]
#   env: E64_PLUGDIR (folder with the extra plugins: angrylion, parallel-rsp), M64_BUNDLE (mupen64plus bundle),
#        GLIDEN64 (its .so), OUT (default out/tests/compat)
# Results: OUT/<config>_{temple,nyc}.json + shots; tests/n64/emu/compat_sheet.py OUT -> the review sheet + table.
cd "$(dirname "$0")/../../.."
LSJW=${1:-out/roms/play_lsjw.z64}
NYC=${2:-out/roms/play_nyc.z64}
shift 2 2>/dev/null
CONFIGS=${*:-gliden64 glide64mk2 rice angrylion_lle gliden64_cpo1}
PY=${PY:-python3}
OUT=${OUT:-out/tests/compat}
mkdir -p "$OUT"
BUNDLE=${M64_BUNDLE:-$HOME/.local/src/mupen64plus-bundle-linux64-2.6.0}
PLUG=${E64_PLUGDIR:-$HOME/.local/src/n64plugins}
GLIDEN64=${GLIDEN64:-$(ls "$PLUG"/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so 2>/dev/null | head -1)}
ANGRY=$(ls "$PLUG"/angrylion-rdp-plus/build/mupen64plus-video-angrylion-plus.so "$PLUG"/mupen64plus-video-angrylion-plus.so 2>/dev/null | head -1)
PRSP=$(ls "$PLUG"/parallel-rsp-mupen/build/mupen64plus-rsp-parallel.so "$PLUG"/mupen64plus-rsp-parallel.so 2>/dev/null | head -1)
[ -f "${NYC%.z64}.probes.json" ] || node tests/n64/emu/probes.mjs "$NYC" > "${NYC%.z64}.probes.json"
export M64_ELF=${M64_ELF:-$PWD/out/base/earth64-base.elf}

for c in $CONFIGS; do
  unset M64_GFX M64_RSP M64_CPO
  case $c in
    gliden64) export M64_GFX=$GLIDEN64 ;;
    glide64mk2) export M64_GFX=$BUNDLE/mupen64plus-video-glide64mk2.so ;;
    rice) export M64_GFX=$BUNDLE/mupen64plus-video-rice.so ;;
    angrylion_lle) export M64_GFX=$ANGRY M64_RSP=$PRSP ;;
    gliden64_cpo1) export M64_GFX=$GLIDEN64 M64_CPO=1 ;;
    *) echo "unknown config $c"; continue ;;
  esac
  export M64_WORK=$PWD/out/m64work/compat_$c E64_SHOTS=$PWD/$OUT
  rm -rf "$M64_WORK"; mkdir -p "$M64_WORK"
  echo "== $c (gfx $(basename "${M64_GFX:-?}") rsp $(basename "${M64_RSP:-hle}") cpo ${M64_CPO:-default})"
  timeout 1200 $PY tests/n64/emu/mupen_temple_fps.py "$LSJW" "$OUT/${c}_temple.json" 2>"$OUT/${c}_temple.err" | tail -n 30
  (cd tests/n64/emu && timeout 900 $PY mupen_fps.py "../../../$NYC" 8 2>"../../../$OUT/${c}_nyc.err" | tee "../../../$OUT/${c}_nyc.log" | tail -n 9)
  tail -n 1 "$OUT/${c}_nyc.log" > "$OUT/${c}_nyc.json"
  for f in "$OUT"/mupen_*_[0-9].png; do [ -f "$f" ] && mv "$f" "$OUT/${c}_nyc_$(basename "$f" | sed 's/.*_//')"; done
done
