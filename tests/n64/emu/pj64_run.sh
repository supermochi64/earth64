#!/usr/bin/env bash
# Project64 (Windows) headless under Wine on Linux: boots a ROM, screenshots, optional key presses, reports
# Project64's error dialogs. GitHub #1 / #5 / #6; docs/knowledge/engineering/emulator-compat.md (Project64).
#
#   tests/n64/emu/pj64_run.sh [options] ROM OUTDIR
#     --ver 301|4          Project64 3.0.1 (the public release, default) or the 4.0 nightly (Dev-4.0.0-6807)
#     --secs N             how long to run (default 60)
#     --every S            a screenshot every S seconds (default 5): OUTDIR/pj64_<T>.png
#     --gfx NAME           gliden64 (default; what the first-run dialog picks) | pj64video | jabo
#     --mem 4|8            the memory size Project64 gives a ROM it does not know (its default: 8 MB)
#     --set "Sec|Key|Val"  any other Project64.cfg setting for this run (repeatable)
#     --keys "T:KEY:MS ..." key presses T seconds after the start (Project64-Input's keyboard: x = A, c = B, z = Z,
#                          Return = START, the arrows = the stick; "T:Up+x:MS" holds both)
#     --debugger           Project64's debugger on: a recompiler stop then says "Break point found at FILE LINE"
#     --keep               leave Project64 running on the display afterwards (DISPLAY=$PJ64_DISPLAY)
#   Prints "ERROR DIALOG at T s" (and keeps OUTDIR/pj64_error.png) when Project64 opens its "Error" window (e.g.
#   "Fatal Error: Stopping emulation"); exit 3 then, else 0.
# e.g.  tests/n64/emu/pj64_run.sh out/roms/x.z64 out/tests/pj64run
#
# Environment: PJ64_HOME (the install, default ~/.cache/earth64/pj64), PJ64_DISPLAY (:97, a private Xvfb: :99 is
# Chrome's and ares'), PJ64_XVFB (the Xvfb binary).
# Set up on the first run (or when missing): the official zips from pj64-emu.com (sha256 checked), a Wine prefix, a
# config that skips the first-run dialog. What it takes to run Project64 headless (each was a hang):
#   - an /etc/hosts that is a 300k-line block list: Wine's dnsapi parses it forever (wineboot never ends) -> every
#     Wine process runs in a user+mount namespace with a 3-line hosts file bound over /etc/hosts;
#   - no sound device: Project64's audio plugin blocks the CPU thread in AiLenChanged (a black window, 0 % CPU) ->
#     ALSA_CONFIG_PATH points ALSA's default device at the null plugin (nothing is played);
#   - no window manager, the window never gets the focus: "Auto Sleep" (pause when inactive) off;
#   - kill by PID only (the machine may be shared): every process whose environment names this prefix.
set -uo pipefail
VER=301 SECS=60 EVERY=5 GFX=gliden64 MEM="" KEYS="" DEBUGGER=0 KEEP=0 SETS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --ver) VER=$2; shift 2 ;;
    --secs) SECS=$2; shift 2 ;;
    --every) EVERY=$2; shift 2 ;;
    --gfx) GFX=$2; shift 2 ;;
    --mem) MEM=$2; shift 2 ;;
    --set) SETS+=("$2"); shift 2 ;;
    --keys) KEYS=$2; shift 2 ;;
    --debugger) DEBUGGER=1; shift ;;
    --keep) KEEP=1; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) break ;;
  esac
done
[ $# -ge 2 ] || { sed -n '2,20p' "$0"; exit 2; }
ROM=$(readlink -f "$1"); OUT=$2
mkdir -p "$OUT"; OUT=$(readlink -f "$OUT")
HERE=$(cd "$(dirname "$0")" && pwd)
export PJ=${PJ64_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/earth64/pj64}
DISP=${PJ64_DISPLAY:-:97}
XVFB=${PJ64_XVFB:-$(command -v Xvfb || echo Xvfb)}
say() { printf '[pj64] %s\n' "$*"; }
mkdir -p "$PJ/dl" "$PJ/roms"

# ---- the install ------------------------------------------------------------------------------------------------
declare -A URL=([301]=https://www.pj64-emu.com/file/project64-3-0-1-5664-2df3434/
                [4]=https://www.pj64-emu.com/file/project64-win32-dev-4-0-0-6807-777fbdf/)
declare -A SHA=([301]=f8be471f105e844e32589d21f3c1ee466d5ff4d93b8b7aff69e1badf511faf7f
                [4]=b9d7b64d904f7e71db83b7bdfbe6696c241808693ec07ebcfb3bab999eab8922)
[ -n "${URL[$VER]:-}" ] || { say "unknown --ver $VER (301 or 4)"; exit 2; }
APP=$PJ/app$VER
if [ ! -f "$APP/Project64.exe" ]; then
  Z=$PJ/dl/pj64_$VER.zip
  [ -f "$Z" ] || { say "downloading Project64 $VER"; curl -sfL -A "Mozilla/5.0" -o "$Z" "${URL[$VER]}" || exit 4; }
  echo "${SHA[$VER]}  $Z" | sha256sum -c --quiet || { say "checksum mismatch: $Z"; exit 4; }
  mkdir -p "$APP" && (cd "$APP" && bsdtar xf "$Z") || exit 4
fi
printf '127.0.0.1 localhost\n::1 localhost\n' > "$PJ/hosts"
printf '</usr/share/alsa/alsa.conf>\npcm.!default { type null }\nctl.!default { type hw card 0 }\n' > "$PJ/asound_null.conf"
export DISPLAY=$DISP WINEPREFIX=$PJ/prefix WINEDEBUG=${WINEDEBUG:--all} WINEDLLOVERRIDES="mscoree=;mshtml=;winemenubuilder.exe=d"
export ALSA_CONFIG_PATH=$PJ/asound_null.conf
# (a command in the namespace with the small hosts file, as the caller's uid again)
inns() { unshare --user --map-root-user --mount bash -c "mount --bind '$PJ/hosts' /etc/hosts && exec unshare --user --map-user=$(id -u) --map-group=$(id -g) -- \"\$@\"" _ "$@"; }
ours() { for p in $(pgrep -u "$(id -u)"); do grep -qz "WINEPREFIX=$PJ/prefix" /proc/$p/environ 2>/dev/null && echo $p; done; }
stop_all() {
  local p; p=$(ours); [ -z "$p" ] && return
  kill $p 2>/dev/null; sleep 2
  p=$(ours); [ -n "$p" ] && kill -9 $p 2>/dev/null; sleep 0.5
}
if ! xdpyinfo -display "$DISP" >/dev/null 2>&1 && ! [ -S /tmp/.X11-unix/X${DISP#:} ]; then
  nohup "$XVFB" "$DISP" -screen 0 1280x960x24 -nolisten tcp > "$PJ/xvfb.log" 2>&1 &
  sleep 1
fi
stop_all
if [ ! -f "$PJ/prefix/system.reg" ]; then
  say "making the Wine prefix"
  inns bash -c 'timeout 300 wineboot -i && wineserver -w' > "$PJ/wineboot.log" 2>&1 || { say "wineboot failed ($PJ/wineboot.log)"; exit 4; }
fi

# ---- the config ---------------------------------------------------------------------------------------------------
CFG=$APP/Config/Project64.cfg
case $GFX in
  gliden64) G='GFX\GLideN64\GLideN64.dll' ;;
  pj64video) G='GFX\Project64-Video.dll' ;;
  jabo) G='GFX\Jabo_Direct3D8.dll' ;;
  *) say "unknown --gfx $GFX"; exit 2 ;;
esac
# (the run's own settings go back to Project64's defaults first: only the ones below differ)
python3 "$HERE/pj64/cfgset.py" "$CFG" "Settings|Current Language|English" "Settings|Auto Sleep|0" \
  "Plugin|Graphics Dll|$G" "Plugin|Graphics Dll Default|$G" "Defaults|RDRAM Size|-" \
  "Debugger|Debugger|$DEBUGGER" "Debugger|Record Recompiler Asm|-"
[ -n "$MEM" ] && python3 "$HERE/pj64/cfgset.py" "$CFG" "Defaults|RDRAM Size|$((MEM * 1048576))"
[ ${#SETS[@]} -gt 0 ] && python3 "$HERE/pj64/cfgset.py" "$CFG" "${SETS[@]}"
# (Project64 keeps a ROM's own settings under its CRC: a fresh copy of the ROM each run, the same name)
cp "$ROM" "$PJ/roms/cur.z64"

# ---- the run ------------------------------------------------------------------------------------------------------
rm -f "$OUT"/pj64_*.png
say "Project64 $VER, $GFX${MEM:+, ${MEM} MB}: $(basename "$ROM") for $SECS s"
setsid bash -c "$(declare -f inns); inns wine '$APP/Project64.exe' 'Z:$PJ/roms/cur.z64'" > "$OUT/pj64_wine.log" 2>&1 < /dev/null &
# the key presses (after a click into the window for the focus)
if [ -n "$KEYS" ]; then
  ( sleep 3; python3 "$HERE/pj64/xin.py" click 640 500
    for k in $KEYS; do
      IFS=: read -r t name ms <<< "$k"
      ( sleep "$t"; if [[ $name == *+* ]]; then python3 "$HERE/pj64/xin.py" hold "${name//+/ }" "${ms:-100}";
        else python3 "$HERE/pj64/xin.py" key "$name" "${ms:-100}"; fi ) &
    done; wait ) &
fi
rc=0
for ((t = 1; t <= SECS; t++)); do
  sleep 1
  [ $((t % EVERY)) = 0 ] && import -display "$DISP" -window root "$OUT/pj64_$t.png" 2>/dev/null
  if [ $rc = 0 ] && xwininfo -display "$DISP" -root -tree 2>/dev/null | grep -q '"Error": ("project64.exe"'; then
    sleep 0.5; import -display "$DISP" -window root "$OUT/pj64_error.png" 2>/dev/null
    say "ERROR DIALOG at $t s ($OUT/pj64_error.png)"; rc=3
  fi
done
[ $KEEP = 1 ] || stop_all
say "done: $OUT (exit $rc)"
exit $rc
