#!/usr/bin/env bash
# The weapons' contact sheets at 1280x960 in both video plugins (Glide64mk2, GLideN64): test_weapons.py's shots ->
# out/tests/weapons_sheet_<gfx>/ and out/tests/weapons_sheet_<gfx>.jpg.   usage: tests/base/weapons_sheets.sh [BASE_ROM]
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(dirname "$(dirname "$HERE")")/out
BASE=${1:-$OUT/base/earth64-base.z64}
PY=${PY:-python3}
export M64_ELF=${M64_ELF:-$OUT/base/earth64-base.elf} M64_RES=1280x960
mkdir -p "$OUT/roms" "$OUT/tests"
$PY "$HERE/make_test_blob.py" "$BASE" "$OUT/roms/e64_test.z64" >/dev/null || exit 1
for gfx in glide64mk2 gliden64; do
  (
    export M64_WORK=$OUT/m64work/wsheet_$gfx
    timeout 1200 $PY "$HERE/test_weapons.py" "$OUT/roms/e64_test.z64" "$OUT/tests/weapons_sheet_$gfx" --gfx $gfx > "$OUT/tests/weapons_sheet_$gfx.log" 2>&1
    echo "$gfx: $(grep -E '^RESULT' "$OUT/tests/weapons_sheet_$gfx.log" || echo 'RESULT CRASH')"
    # the townspeople (a generated town, if there is one: out/roms/manhattan.z64 on the same base)
    if [ -f "${E64_TOWN:-$OUT/roms/manhattan.z64}" ]; then
      timeout 900 $PY "$HERE/weapons_people.py" "${E64_TOWN:-$OUT/roms/manhattan.z64}" "$OUT/tests/weapons_people_$gfx" --gfx $gfx > "$OUT/tests/weapons_people_$gfx.log" 2>&1
      echo "$gfx town: $(grep -E '^RESULT' "$OUT/tests/weapons_people_$gfx.log" || echo 'RESULT CRASH')"
    fi
    $PY "$HERE/weapons_sheet.py" "$OUT/tests/weapons_sheet_$gfx" "$OUT/tests/weapons_sheet_$gfx.jpg" "Earth 64 weapons - $gfx - 1280x960" "$OUT/tests/weapons_people_$gfx"
  ) &
done
wait
