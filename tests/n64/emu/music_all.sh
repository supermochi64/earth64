#!/usr/bin/env bash
# Every song of the level's Music list (web/js/n64/music.js) through tests/n64/emu/music_check.py.
#   tests/n64/emu/music_all.sh ROM OUT [--secs 70]      (E64_PAR emulators at a time, default 2)
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$(dirname "$(dirname "$HERE")")")
ROM=$1 OUT=$2; shift 2
PY=${PY:-python3}
mkdir -p "$OUT"
rm -f "$OUT"/music_*.log
seqs=$(cd "$ROOT" && node -e "import('./web/js/n64/music.js').then((m) => console.log(m.MUSIC.map((x) => x.seq).join(' ')))")
pids=()
for s in $seqs; do
  ( $PY "$HERE/music_check.py" "$ROM" "$OUT" "$s" "$@" > "$OUT/music_$s.log" 2>&1
    echo "seq $(printf 0x%02x "$s"): $(grep -E '^RESULT' "$OUT/music_$s.log" || echo 'RESULT CRASH') $(grep -E '^FAIL' "$OUT/music_$s.log" | head -2 | tr '\n' ' ')" ) &
  pids+=($!)
  if [ ${#pids[@]} -ge ${E64_PAR:-2} ]; then wait "${pids[0]}"; pids=("${pids[@]:1}"); fi
done
wait
! grep -L '^RESULT PASS' "$OUT"/music_*.log | grep -q .
