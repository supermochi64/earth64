#!/usr/bin/env python3
"""Map ROMs for the tests (tools/generate.mjs), cached by the content of everything the generator reads.

tools/generate.mjs is deterministic: the same generator code (web/js, tools/*.mjs), assets (web/assets), scene, USA ROM,
arguments and base numbers give the same level blob byte for byte. A generated ROM is the base (web/base's patch on
the USA ROM) + the blob at BLOB_ROM + the boot CRC (web/js/n64/index.js generateRom), and the blob depends on the base
only through base.json's numbers (the RAM budget, limits, BLOB_ROM), never through the code. So the cache keeps the blob
part of the ROM (BLOB_ROM to the end), keyed without the patch, and puts it on the current base
(an optional splice step, 0.2 s): a base edit that leaves the RAM budget alone skips the 40-80 s of generation.
The budget is the main pool's size: it moves in 256-byte steps with the main + engine segments' size (the temple
overlay is not in them), and Manhattan midtown and Little St. James both depend on it (midtown's first attempt does
not fit and cuts the resident textures by the excess; Little St. James's resident textures are limited by it), so a
change of the budget regenerates them. test_spawn and test_flicker both make Manhattan midtown, the temple tests Little St. James; concurrent
callers with the same key wait for the first one (a lock per key) instead of generating twice.

   gencache.rom(scene, out_rom, usa)                       -> (ok, message)
   python3 tests/base/gencache.py SCENE OUT_ROM [--usa ROM] [-- extra generate.mjs args]

Environment: E64_GENCACHE  the cache folder (default out/gencache; several checkouts may share one),
                           "off": always generate (the old way)
             E64_GENCACHE_KEEP  how many blobs the folder keeps (default 8, the least recently used go)
The key leaves out base.json's fields that come from the patch bytes (version, baseRomSha1, patchSize, patchCrc32,
toolchain, symbols): the generator reads none of them (index.js generateRom reads BLOB_ROM, blobVersions, maxRomSize,
maxSurfaces, minPageCache, ramBudget, worldMinPageCache, worldRamBudget). Should it ever read the base's symbols or
code, drop them from BASE_SKIP.
"""
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DEFAULT_ARGS = ["--bps", "none", "--quiet"]
INPUT_DIRS = ["web/js", "web/assets"]
BASE_SKIP = {"version", "baseRomSha1", "patchSize", "patchCrc32", "toolchain", "symbols"}   # (from the patch bytes)
SPLICE = os.path.join(ROOT, "tools", "devloop", "splice_blob.mjs")


def _files(top):
    for d, dirs, files in os.walk(top):
        dirs[:] = sorted(x for x in dirs if x not in ("node_modules", "__pycache__", ".git"))
        for f in sorted(files):
            yield os.path.join(d, f)


def key(scene, usa, args):
    h = hashlib.sha256()
    h.update(b"e64gen1\0")
    node = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip()
    h.update(("node %s\0args %s\0" % (node, " ".join(args))).encode())
    paths = [p for d in INPUT_DIRS for p in _files(os.path.join(ROOT, d))]
    paths += sorted(os.path.join(ROOT, "tools", f) for f in os.listdir(os.path.join(ROOT, "tools")) if f.endswith((".mjs", ".js")))
    for p in paths:
        h.update(os.path.relpath(p, ROOT).encode() + b"\0")
        with open(p, "rb") as f:
            h.update(hashlib.sha256(f.read()).digest())
    for p in _files(scene):
        h.update(b"scene/" + os.path.relpath(p, scene).encode() + b"\0")
        with open(p, "rb") as f:
            h.update(hashlib.sha256(f.read()).digest())
    with open(usa, "rb") as f:
        h.update(hashlib.sha1(f.read()).digest())
    info = json.load(open(os.path.join(base_dir(args), "base.json")))
    h.update(json.dumps({k: v for k, v in info.items() if k not in BASE_SKIP}, sort_keys=True).encode())
    return h.hexdigest()[:24]


def base_dir(args):
    return args[args.index("--base-dir") + 1] if "--base-dir" in args else os.path.join(ROOT, "web", "base")


def _generate(scene, out_rom, usa, args):
    os.makedirs(os.path.dirname(os.path.abspath(out_rom)), exist_ok=True)
    g = subprocess.run(["node", os.path.join(ROOT, "tools", "generate.mjs"), "--scene", scene, "--rom", usa, "--out", out_rom] + args,
                       cwd=ROOT, capture_output=True, text=True)
    return g.returncode == 0 and os.path.exists(out_rom), (g.stderr or "")[-300:]


def _evict(folder, keep):
    roms = sorted((os.path.getmtime(os.path.join(folder, f)), f) for f in os.listdir(folder) if f.endswith(".tail"))
    for _, f in roms[:max(0, len(roms) - keep)]:
        for p in (f, f + ".stderr"):
            try:
                os.remove(os.path.join(folder, p))
            except OSError:
                pass


def rom(scene, out_rom, usa, args=None):
    """out_rom = generate.mjs --scene SCENE (args); from the cache when the same inputs were generated before"""
    args = list(DEFAULT_ARGS if args is None else args)
    folder = os.environ.get("E64_GENCACHE", os.path.join(ROOT, "out", "gencache"))
    if folder == "off":
        return _generate(scene, out_rom, usa, args)
    os.makedirs(folder, exist_ok=True)
    k = key(scene, usa, args)
    cached = os.path.join(folder, "%s.%s.tail" % (os.path.basename(os.path.normpath(scene)), k))
    bdir = base_dir(args)
    at = int(json.load(open(os.path.join(bdir, "base.json"))).get("BLOB_ROM", 0x01000000))
    os.makedirs(os.path.dirname(os.path.abspath(out_rom)), exist_ok=True)
    tmp = out_rom + ".%d.tmp" % os.getpid()
    with open(cached + ".lock", "w") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)        # (a second caller with the same key waits here for the first)
        made = False
        if os.path.exists(cached) and os.path.exists(SPLICE):
            t0 = time.time()
            r = subprocess.run(["node", SPLICE, usa, os.path.join(bdir, "earth64-base.bps"), os.path.join(bdir, "base.json"), cached, tmp],
                               cwd=ROOT, capture_output=True, text=True)
            if r.returncode == 0 and os.path.exists(tmp):
                os.utime(cached)
                made = True
                print("gencache: %s from the cached blob in %.1f s" % (os.path.basename(cached), time.time() - t0), file=sys.stderr, flush=True)
            else:
                print("gencache: splice failed (%s): generating" % r.stderr.strip()[-200:], file=sys.stderr, flush=True)
        if not made:
            t0 = time.time()
            ok, msg = _generate(scene, tmp, usa, args)
            if not ok:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                return False, msg
            with open(tmp, "rb") as f:
                f.seek(at)
                tail = f.read()
            with open(cached + ".stderr", "w") as f:   # (what generate.mjs said: given back with every copy)
                f.write(msg)
            with open(cached + ".%d" % os.getpid(), "wb") as f:
                f.write(tail)
            os.replace(cached + ".%d" % os.getpid(), cached)
            print("gencache: generated %s in %.1f s" % (os.path.basename(cached), time.time() - t0), file=sys.stderr, flush=True)
        os.replace(tmp, out_rom)
        try:
            msg = open(cached + ".stderr").read()
        except OSError:
            msg = ""
    _evict(folder, int(os.environ.get("E64_GENCACHE_KEEP", "8")))
    return True, msg


if __name__ == "__main__":
    a = sys.argv[1:]
    extra = None
    if "--" in a:
        extra, a = a[a.index("--") + 1:], a[:a.index("--")]
    usa = os.environ["E64_ROM"]
    if "--usa" in a:
        usa = a[a.index("--usa") + 1]
        a = [x for x in a if x not in ("--usa", usa)]
    ok, msg = rom(a[0], a[1], usa, extra)
    print(("ok " + a[1]) if ok else ("FAILED: " + msg))
    sys.exit(0 if ok else 1)
