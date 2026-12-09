#!/usr/bin/env bash
# The compact HUD's review sheet (2026-12-08, the Shoggoth hack's HUD): hud_states.py's states on the new base in
# GLideN64 and Glide64mk2 at 1280x960 and Glide64mk2 at the native 320x240, the old base (OLD_ROM / OLD_ELF, master's
# out/base) in GLideN64, the Shoggoth hack (SHOG_ROM / SHOG_ELF: sm64-master's build/us) in both plugins
# -> out/tests/hud_states/<run>/; then hud_states_compose.py makes the sheets.
#   usage: tests/base/hud_states.sh [OLD_ROM OLD_ELF [SHOG_ROM SHOG_ELF]]      (E64_PAR=1: one emulator at a time)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(dirname "$(dirname "$HERE")")/out
PY=${PY:-python3}
OLD_ROM=${1:-$OUT/base/old/earth64-base.z64}
OLD_ELF=${2:-$OUT/base/old/earth64-base.elf}
SHOG_ROM=${3:-$OUT/base/shog/shoggoth.z64}
SHOG_ELF=${4:-$OUT/base/shog/shoggoth.elf}
D=$OUT/tests/hud_states
mkdir -p "$OUT/roms" "$D"
$PY "$HERE/make_test_blob.py" "$OUT/base/earth64-base.z64" "$OUT/roms/e64_hs_new.z64" >/dev/null || exit 1
[ -f "$OLD_ROM" ] && $PY "$HERE/make_test_blob.py" "$OLD_ROM" "$OUT/roms/e64_hs_old.z64" >/dev/null
run() {   # name script rom elf res gfx
  M64_ELF=$4 M64_RES=$5 M64_WORK=$OUT/m64work/hst_$1 systemd-run --user --scope --slice=earth64.slice -p MemoryMax=3G -q -- \
    timeout 1500 $PY "$HERE/$2" "$3" "$D/$1" --gfx $6 > "$D/$1.log" 2>&1
  echo "$1: $(grep -E '^RESULT' "$D/$1.log" || echo 'RESULT CRASH')"
}
N=0
go() {
  run "$@" &
  N=$((N + 1))
  if [ $N -ge "${E64_PAR:-3}" ]; then wait -n; N=$((N - 1)); fi
}
go new_gliden64 hud_states.py "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 1280x960 gliden64
go new_glide64 hud_states.py "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 1280x960 glide64mk2
go new_native hud_states.py "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 320x240 glide64mk2
[ -f "$OUT/roms/e64_hs_old.z64" ] && go old_gliden64 hud_states.py "$OUT/roms/e64_hs_old.z64" "$OLD_ELF" 1280x960 gliden64
if [ -f "$SHOG_ROM" ]; then
  go shog_gliden64 shoggoth_hud_states.py "$SHOG_ROM" "$SHOG_ELF" 1280x960 gliden64
  go shog_glide64 shoggoth_hud_states.py "$SHOG_ROM" "$SHOG_ELF" 1280x960 glide64mk2
fi
wait
$PY "$HERE/hud_states_compose.py" "$D"
