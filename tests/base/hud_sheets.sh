#!/usr/bin/env bash
# The HUD sheet's shots (hud_sheet.py): the new base in GLideN64 and Glide64mk2 at 1280x960 and Glide64mk2 at the native
# 320x240, the old base (OLD_ROM / OLD_ELF, e.g. master's out/base) in GLideN64 at 1280x960 -> out/tests/hud_sheet/<run>/;
# then hud_sheet_compose.py makes the sheet.   usage: tests/base/hud_sheets.sh [OLD_ROM OLD_ELF]
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(dirname "$(dirname "$HERE")")/out
PY=${PY:-python3}
OLD_ROM=${1:-$OUT/base/old/earth64-base.z64}
OLD_ELF=${2:-$OUT/base/old/earth64-base.elf}
mkdir -p "$OUT/roms" "$OUT/tests/hud_sheet"
$PY "$HERE/make_test_blob.py" "$OUT/base/earth64-base.z64" "$OUT/roms/e64_hs_new.z64" >/dev/null || exit 1
[ -f "$OLD_ROM" ] && $PY "$HERE/make_test_blob.py" "$OLD_ROM" "$OUT/roms/e64_hs_old.z64" >/dev/null
run() {   # name rom elf res gfx
  M64_ELF=$3 M64_RES=$4 M64_WORK=$OUT/m64work/hs_$1 timeout 1500 $PY "$HERE/hud_sheet.py" "$2" "$OUT/tests/hud_sheet/$1" --gfx $5 \
    > "$OUT/tests/hud_sheet/$1.log" 2>&1
  echo "$1: $(grep -E '^RESULT' "$OUT/tests/hud_sheet/$1.log" || echo 'RESULT CRASH')"
}
# (E64_PAR=1: one emulator at a time, for a small machine; else three at once)
BG='&'; [ "${E64_PAR:-3}" = 1 ] && BG=''
eval run new_gliden64 "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 1280x960 gliden64 $BG
eval run new_glide64 "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 1280x960 glide64mk2 $BG
eval run new_native "$OUT/roms/e64_hs_new.z64" "$OUT/base/earth64-base.elf" 320x240 glide64mk2 $BG
wait
[ -f "$OUT/roms/e64_hs_old.z64" ] && run old_gliden64 "$OUT/roms/e64_hs_old.z64" "$OLD_ELF" 1280x960 gliden64
