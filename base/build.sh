#!/usr/bin/env bash
# Builds the Earth 64 base ROM from the SM64 decompilation and writes web/base/earth64-base.bps
# (a patch against the Super Mario 64 (USA) ROM) and web/base/base.json.
#
#   E64_ROM=/path/to/sm64.us.z64 base/build.sh
#
# Environment:
#   E64_ROM      the Super Mario 64 (USA) ROM, z64 (sha1 9bef1128717f958171a4afac3ed78ee2bb4e86ce): the
#                decompilation extracts its assets from it; nothing of it lands in this repository
#   E64_DECOMP   a pristine n64decomp/sm64 tree at 9921382a (else the tarball is downloaded)
#   E64_MIPS     the folder with mips64-elf-gcc & co. (else they must be on PATH). The canonical toolchain
#                (base/README.md) is libdragon's: GCC 16.2.0 + binutils 2.45; another one builds a working
#                ROM but not the committed web/base/earth64-base.bps byte for byte (the build warns)
#   E64_WORK     work folder (default out/base: the tree, the build, the ROM)
#   JOBS         make -j (default 6)
#
# What it does: copies the pristine decomp into $E64_WORK/sm64 (a git repo whose first commit is
# the pristine tree), applies base/patches/*.patch (the decomp files Earth 64 changes) and copies
# base/src/earth64/ (Earth 64's own code) into src/earth64/, builds with GCC
# (VERSION=us GRUCODE=f3dex2, the Expansion Pak), then pads the ROM to BLOB_ROM and makes the patch.
# Re-running it rebuilds only what changed.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")
WORK=${E64_WORK:-$ROOT/out/base}
JOBS=${JOBS:-6}
COMMIT=9921382a68bb0c865e5e45eb594d9c64db59b1af
TARBALL_SHA256=513e114fe66c4b2e0d13b8ce840722c0a29702c28771b54a8b7a8cc01cf6593f
USA_SHA1=9bef1128717f958171a4afac3ed78ee2bb4e86ce

say() { printf '\033[1m[base]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[base] %s\033[0m\n' "$*" >&2; exit 1; }

[ -n "${E64_ROM:-}" ] && [ -f "$E64_ROM" ] || die "set E64_ROM to your Super Mario 64 (USA) .z64"
[ "$(sha1sum "$E64_ROM" | cut -d' ' -f1)" = "$USA_SHA1" ] || die "E64_ROM is not the Super Mario 64 (USA) z64 ROM"
if [ -n "${E64_MIPS:-}" ]; then export PATH="$E64_MIPS:$PATH"; fi
command -v mips64-elf-gcc >/dev/null || die "no mips64-elf-gcc (set E64_MIPS to its bin folder)"

# ---- the toolchain: recorded in base.json (base/tools/toolchain.mjs); one that differs from the committed
# base.json's is a loud warning: the bps is reproducible byte for byte only with the same compiler/assembler/linker
E64_TOOLCHAIN=$(node "$HERE/tools/toolchain.mjs")
export E64_TOOLCHAIN
# (against the committed base.json, not one a local build has rewritten)
TC_REF=$(mktemp)
git -C "$ROOT" show HEAD:web/base/base.json > "$TC_REF" 2>/dev/null || cp "$ROOT/web/base/base.json" "$TC_REF" 2>/dev/null || true
TC_DIFF=$(node "$HERE/tools/toolchain.mjs" --compare "$TC_REF")
rm -f "$TC_REF"
warn_toolchain() {
  [ -n "$TC_DIFF" ] || return 0
  printf '\033[1;31m%s\033[0m\n' "[base] ==========================================================================" \
    "[base] WARNING: not the toolchain the committed web/base/base.json was built with:" >&2
  printf '%s\n' "$TC_DIFF" | while read -r l; do printf '\033[1;31m[base]   %s\033[0m\n' "$l" >&2; done
  printf '\033[1;31m%s\033[0m\n' "[base] The ROM works, but web/base/earth64-base.bps will not match a canonical build byte" \
    "[base] for byte. Build with the canonical toolchain (base/README.md) before committing web/base." \
    "[base] ==========================================================================" >&2
}
warn_toolchain
mkdir -p "$WORK"

# ---- the pristine decomp ---------------------------------------------------------------------
PRISTINE=$WORK/pristine
if [ ! -f "$PRISTINE/.e64-pristine" ]; then
  rm -rf "$PRISTINE"
  if [ -n "${E64_DECOMP:-}" ]; then
    say "copying the decomp from $E64_DECOMP"
    mkdir -p "$PRISTINE" && cp -a "$E64_DECOMP"/. "$PRISTINE"/
    rm -rf "$PRISTINE/.git" "$PRISTINE/build" "$PRISTINE"/baserom.*.z64
  else
    say "downloading the decomp ($COMMIT)"
    mkdir -p "$WORK/download"
    TGZ=$WORK/download/sm64-$COMMIT.tar.gz
    [ -f "$TGZ" ] || curl -fL -o "$TGZ" "https://codeload.github.com/n64decomp/sm64/tar.gz/$COMMIT"
    [ "$(sha256sum "$TGZ" | cut -d' ' -f1)" = "$TARBALL_SHA256" ] || die "the decomp download is damaged"
    mkdir -p "$PRISTINE" && tar -xzf "$TGZ" -C "$PRISTINE" --strip-components=1
  fi
  touch "$PRISTINE/.e64-pristine"
fi

# ---- the work tree: pristine + patches + our sources -------------------------------------------
TREE=$WORK/sm64
GIT="git -C $TREE -c user.name=earth64 -c user.email=earth64@localhost"
if [ ! -d "$TREE/.git" ]; then
  say "making the work tree"
  rm -rf "$TREE" && mkdir -p "$TREE" && cp -a "$PRISTINE"/. "$TREE"/ && rm -f "$TREE/.e64-pristine"
  $GIT init -q && $GIT add -A && $GIT commit -qm "n64decomp/sm64 $COMMIT (pristine)"
fi
BASE=$($GIT rev-list --max-parents=0 HEAD)
# every file a patch touches goes back to pristine first, then the patches; files that end up the
# same as before keep their time stamps (make rebuilds only what changed)
STAGE=$WORK/stage
rm -rf "$STAGE" && mkdir -p "$STAGE"
for p in "$HERE"/patches/*.patch; do
  for f in $(grep '^+++ b/' "$p" | sed 's#^+++ b/##'); do
    mkdir -p "$STAGE/$(dirname "$f")"
    cp "$PRISTINE/$f" "$STAGE/$f"
  done
done
for p in "$HERE"/patches/*.patch; do
  patch -s -p1 -d "$STAGE" --no-backup-if-mismatch < "$p" || die "patch failed: $(basename "$p")"
done
# files patched before but not any more: back to pristine
for f in $($GIT diff --name-only "$BASE" -- . ':!src/earth64' ':!baserom.us.z64' 2>/dev/null); do
  [ -f "$STAGE/$f" ] || { mkdir -p "$STAGE/$(dirname "$f")"; cp "$PRISTINE/$f" "$STAGE/$f"; }
done
(cd "$STAGE" && find . -type f) | while read -r f; do
  cmp -s "$STAGE/$f" "$TREE/$f" || cp "$STAGE/$f" "$TREE/$f"
done
mkdir -p "$TREE/src/earth64"
rsync -rc --delete "$HERE/src/earth64/" "$TREE/src/earth64/"
# Earth 64's own sound bank and samples (synthesised: base/tools/synth_sounds.py), new files beside the decomp's
mkdir -p "$TREE/sound/samples/sfx_e64"
rsync -rc --delete "$HERE/sound/samples/sfx_e64/" "$TREE/sound/samples/sfx_e64/"
rsync -c "$HERE/sound/sound_banks/26_e64.json" "$TREE/sound/sound_banks/26_e64.json"
# the characters' voices (base/tools/voices/make_voices.py): a bank + samples each, and the voice channel's entries
mkdir -p "$TREE/sound/samples/sfx_e64_voices"
rsync -rc --delete "$HERE/sound/samples/sfx_e64_voices/" "$TREE/sound/samples/sfx_e64_voices/"
rsync -c "$HERE"/sound/sound_banks/2[789]_e64_voice_*.json "$TREE/sound/sound_banks/"
# (a bank whose file was renamed in the source must go, or the old one is built in as well)
for f in "$TREE"/sound/sound_banks/2[789]_e64_voice_*.json; do
  [ -e "$HERE/sound/sound_banks/${f##*/}" ] || rm -f "$f"
done
# (an included file is no make dependency of the sequence: touch the sequence when the include changed)
if ! cmp -s "$HERE/sound/sequences/e64_voices.inc" "$TREE/sound/sequences/e64_voices.inc"; then
  cp "$HERE/sound/sequences/e64_voices.inc" "$TREE/sound/sequences/e64_voices.inc"
  touch "$TREE/sound/sequences/00_sound_player.s"
fi
# Earth 64's own songs (tools/music/*.mjs -> base/sound/sequences/*.m64; sound/sequences.json lists their banks)
rsync -c "$HERE"/sound/sequences/*.m64 "$TREE/sound/sequences/"
cp "$E64_ROM" "$TREE/baserom.us.z64"

# ---- build -------------------------------------------------------------------------------------
if [ ! -x "$TREE/tools/armips" ]; then
  say "building the decomp's tools"
  make -C "$TREE/tools" -j"$JOBS" > "$WORK/tools.log" 2>&1 || { tail -20 "$WORK/tools.log"; die "the tools did not build (log: $WORK/tools.log)"; }
fi
say "building the ROM (make -j$JOBS)"
make -C "$TREE" -j"$JOBS" VERSION=us COMPILER=gcc GRUCODE=f3dex2 COMPARE=0 CROSS=mips64-elf- > "$WORK/build.log" 2>&1 \
  || { grep -n "error" "$WORK/build.log" | head -20; die "the ROM did not build (log: $WORK/build.log)"; }
ELF=$TREE/build/us/sm64.us.elf
ROM=$TREE/build/us/sm64.us.z64
mips64-elf-nm "$ELF" > "$WORK/symbols.txt"
MAINEND=$(grep ' _mainSegmentRomEnd$' "$WORK/symbols.txt" | cut -d' ' -f1)
[ $((16#$MAINEND)) -lt $((0x100000)) ] || die "the main segment is over 1 MB (IPL3 copies only that much)"
# the island door's code runs wherever the pool put its segment (e64door_code.c): no data of its own, and nothing
# that points into itself (a relocation against one of its own symbols or sections: a jump table, a float constant
# from .rodata.cst4 ($LC), a call of its own)
DOOR_O=$TREE/build/us/src/earth64/e64door_code.o
if [ -f "$DOOR_O" ]; then
  OWN=" $(mips64-elf-readelf -sW "$DOOR_O" | awk '$7 != "UND" && $7 != "Ndx" && NF >= 8 { print $8 }' | tr '\n' ' ') "
  BAD=$(mips64-elf-readelf -rW "$DOOR_O" | awk -v own="$OWN" '/^Relocation section/ { live = $3 !~ /pdr|debug|mdebug/ } live && /^ *[0-9a-f]+ +[0-9a-f]+ +R_MIPS/ { if ($5 == "" || $5 ~ /^[.$]/ || index(own, " " $5 " ") || $3 == "R_MIPS_26") print $3, $5 }' | sort -u)
  [ -z "$BAD" ] || die "e64door_code.o is not position-independent (relocations: $(echo $BAD))"
  DATA=$(mips64-elf-readelf -SW "$DOOR_O" | sed -n 's/^ *\[ *[0-9]*\] *//p' | awk '$1 ~ /^\.(data|rodata|bss|sdata|sbss|lit)/ && $5 != "000000" { print $1 }')
  [ -z "$DATA" ] || die "e64door_code.o has data of its own ($(echo $DATA)): it must keep its state in gE64Door"
fi
cp "$ROM" "$WORK/earth64-base.z64"
# the temple overlay (sm64.ld's last segment): MIO0-packed in the copy (base/tools/pack_overlay.mjs); the
# decomp's own ROM stays raw, so make's up-to-date check is not fooled
if grep -q ' _e64templeSegmentRomStart$' "$WORK/symbols.txt"; then
  node "$HERE/tools/pack_overlay.mjs" "$WORK/earth64-base.z64" "$WORK/symbols.txt" "$TREE/tools/sm64tools"
fi
cp "$ELF" "$WORK/earth64-base.elf"

# ---- the patch and its description ------------------------------------------------------------
say "making the patch"
node "$HERE/tools/make_base.mjs" "$E64_ROM" "$WORK/earth64-base.z64" "$WORK/symbols.txt" "$ROOT/web/base"
warn_toolchain
say "done: web/base/earth64-base.bps, web/base/base.json (ROM $WORK/earth64-base.z64, ELF $WORK/earth64-base.elf)"
