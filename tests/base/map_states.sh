#!/usr/bin/env bash
# The minimap's review sheet (2026-12-09, the sharp radar): map_states.py's states on the new base and the old one
# (OLD_ROM / OLD_ELF: master's out/base) in GLideN64 and Glide64mk2 at 1280x960 and Glide64mk2 at the native 320x240
# -> out/tests/map_states/<run>/; then map_states_compose.py makes the sheets.
#   usage: tests/base/map_states.sh [OLD_ROM OLD_ELF]      (E64_PAR=1: one emulator at a time; default 3)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(dirname "$(dirname "$HERE")")/out
PY=${PY:-python3}
OLD_ROM=${1:-$OUT/base/old/earth64-base.z64}
OLD_ELF=${2:-$OUT/base/old/earth64-base.elf}
D=$OUT/tests/map_states
mkdir -p "$OUT/roms" "$D"
$PY "$HERE/make_test_blob.py" "$OUT/base/earth64-base.z64" "$OUT/roms/e64_ms_new.z64" >/dev/null || exit 1
$PY "$HERE/make_test_blob.py" "$OLD_ROM" "$OUT/roms/e64_ms_old.z64" >/dev/null || exit 1
run() {   # name rom elf res gfx
  M64_ELF=$3 M64_RES=$4 M64_WORK=$OUT/m64work/mst_$1 systemd-run --user --scope --slice=earth64.slice -p MemoryMax=3G -q -- \
    timeout 1500 $PY "$HERE/map_states.py" "$2" "$D/$1" --gfx $5 > "$D/$1.log" 2>&1
  echo "$1: $(grep -E '^RESULT' "$D/$1.log" || echo 'RESULT CRASH')"
}
N=0
go() {
  run "$@" &
  N=$((N + 1))
  if [ $N -ge "${E64_PAR:-3}" ]; then wait -n; N=$((N - 1)); fi
}
NEW=$OUT/roms/e64_ms_new.z64 OLD=$OUT/roms/e64_ms_old.z64 NELF=$OUT/base/earth64-base.elf
go new_gliden64 "$NEW" "$NELF" 1280x960 gliden64
go new_glide64 "$NEW" "$NELF" 1280x960 glide64mk2
go new_native "$NEW" "$NELF" 320x240 glide64mk2
go old_gliden64 "$OLD" "$OLD_ELF" 1280x960 gliden64
go old_glide64 "$OLD" "$OLD_ELF" 1280x960 glide64mk2
go old_native "$OLD" "$OLD_ELF" 320x240 glide64mk2
wait
$PY "$HERE/map_states_compose.py" "$D"
