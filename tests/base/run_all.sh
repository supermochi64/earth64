#!/usr/bin/env bash
# Builds the test map ROM from the base ROM and runs the base ROM's emulator tests.
#   tests/base/run_all.sh [BASE_ROM] [tests...]     (default: out/base/earth64-base.z64, all tests)
# Environment: PY (a python with Pillow, for the harness), E64_HARNESS, M64_ELF (see e64lib.py).
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$(dirname "$HERE")")
OUT=$ROOT/out
BASE=${1:-$OUT/base/earth64-base.z64}
shift || true
TESTS=${*:-logo boot moves car flow objects bounds map sound music plane crash chars voices hud smoke pause weapons spawn flicker glyphs punch runover planekill garb fbi immune pj64 geo_rigs}
PY=${PY:-python3}
export M64_ELF=${M64_ELF:-$OUT/base/earth64-base.elf}
mkdir -p "$OUT/roms" "$OUT/tests"
$PY "$HERE/make_test_blob.py" "$BASE" "$OUT/roms/e64_test.z64" --blob "$OUT/roms/e64_test.bin" --json "$OUT/roms/e64_test.json" || exit 1
fail=0
pids=()
for t in $TESTS; do
  (
    export M64_WORK=$OUT/m64work/$t
    systemd-run --user --scope --slice=earth64.slice -p MemoryMax=3G -q -- \
      timeout 900 $PY "$HERE/test_$t.py" "$OUT/roms/e64_test.z64" "$OUT/tests/$t" > "$OUT/tests/$t.log" 2>&1
    echo "$t: $(grep -E '^RESULT' "$OUT/tests/$t.log" || echo 'RESULT CRASH')"
  ) &
  pids+=($!)
  # (two emulators at a time; E64_PAR=1: one)
  if [ ${#pids[@]} -ge ${E64_PAR:-2} ]; then wait "${pids[0]}"; pids=("${pids[@]:1}"); fi
done
wait
grep -h -E '^(PASS|FAIL)' "$OUT"/tests/*.log | sort | uniq -c | sort -rn | head -80
grep -l 'RESULT FAIL\|Traceback' "$OUT"/tests/*.log && fail=1
exit $fail
