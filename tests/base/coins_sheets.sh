#!/usr/bin/env bash
# The coins sheet's shots (coins_sheet.py): GLideN64 and Glide64mk2 at 1280x960, Glide64mk2 at the native 320x240
# -> out/tests/coins/<run>/; then coins_sheet_compose.py makes the sheet.   usage: tests/base/coins_sheets.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(dirname "$(dirname "$HERE")")/out
PY=${PY:-python3}
mkdir -p "$OUT/roms" "$OUT/tests/coins"
$PY "$HERE/make_test_blob.py" "$OUT/base/earth64-base.z64" "$OUT/roms/e64_cs.z64" >/dev/null || exit 1
run() {   # name res gfx
  M64_ELF=$OUT/base/earth64-base.elf M64_RES=$2 M64_WORK=$OUT/m64work/cs_$1 timeout 900 $PY "$HERE/coins_sheet.py" \
    "$OUT/roms/e64_cs.z64" "$OUT/tests/coins/$1" --gfx $3 > "$OUT/tests/coins/$1.log" 2>&1
  echo "$1: $(grep -E '^RESULT' "$OUT/tests/coins/$1.log" || echo 'RESULT CRASH')"
}
# (E64_PAR=1: one emulator at a time, for a small machine; else three at once)
BG='&'; [ "${E64_PAR:-3}" = 1 ] && BG=''
eval run new_gliden64 1280x960 gliden64 $BG
eval run new_glide64 1280x960 glide64mk2 $BG
eval run new_native 320x240 glide64mk2 $BG
wait
