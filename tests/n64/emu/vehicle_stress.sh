#!/bin/bash
# The page cache under a vehicle's speed in the densest cities: generate each scene with this tree's base, then
# vehicle_stress.py (the car on the streets, the pause map, the low fast jet), once with the cache the base leaves and
# once for every cap in CAPS (bytes, the smallest cache that still keeps up). Writes OUT/<scene>.z64 + .elf + .gen.log,
# OUT/<scene>[_capN]/stress.json + shots, and OUT/summary.txt.
#   SM64_ROM="<Super Mario 64 (USA).z64>" tests/n64/emu/vehicle_stress.sh OUT [scene dirs...]
#   (default scenes: out/scenes/{manhattan_midtown,paris_opera,tokyo_shinjuku}; GEN=0 reuses the ROMs; CAPS="786432 655360")
cd "$(dirname "$0")/../../.."
OUT=${1:?usage: vehicle_stress.sh OUT [scene dirs...]}; shift
SCENES=("$@"); [ ${#SCENES[@]} -gt 0 ] || SCENES=(out/scenes/manhattan_midtown out/scenes/paris_opera out/scenes/tokyo_shinjuku)
ROM=${SM64_ROM:-${E64_ROM:?set E64_ROM to your Super Mario 64 (USA) ROM}}
PY=${PY:-python3}
mkdir -p "$OUT"
for sc in "${SCENES[@]}"; do
  n=$(basename "$sc")
  if [ "${GEN:-1}" = 1 ] || [ ! -f "$OUT/$n.z64" ]; then
    node tools/generate.mjs --scene "$sc" --rom "$ROM" --out "$OUT/$n.z64" --bps none > "$OUT/$n.gen.log" 2>&1 || { echo "$n: generate failed"; continue; }
    cp out/base/earth64-base.elf "$OUT/$n.elf"
  fi
  for cap in 0 ${CAPS:-}; do
    d=$OUT/$n; [ "$cap" = 0 ] || d=${d}_cap$cap
    timeout 1500 $PY tests/n64/emu/vehicle_stress.py "$OUT/$n.z64" "$d" --scene "$sc" --cap "$cap" > "$d.log" 2>&1
    echo "$n cap $cap: $(grep -E '^RESULT' "$d.log" || echo 'RESULT CRASH')"
  done
done | tee "$OUT/summary.txt"
