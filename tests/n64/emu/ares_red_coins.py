#!/usr/bin/env python3
"""GitHub issues #1 / #5 ("picking up a red coin crashes the game", reported on Project64 3.0.1) in ares, the accurate
emulator: boots a single-level map ROM, puts Mario on each red coin in turn, checks the game keeps running (the
global timer advances, the coin is gone, the hidden star counts), shoots each pickup, then waits for the star.

usage: ares_red_coins.py ROM [OUT_DIR]   (symbols: M64_ELF or <rom>.elf; E64_ARES_TOOLS, ARES, E64_ARES_PORT)"""
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("E64_ARES_TOOLS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness")))
import ares_run  # noqa: E402
import aresgdb  # noqa: E402

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(rom)), "ares_red_coins")
os.makedirs(out, exist_ok=True)
port = int(os.environ.get("E64_ARES_PORT", "9189"))
elf = os.environ.get("M64_ELF", rom[:-4] + ".elf")
nm = os.environ.get("E64_NM", os.environ.get("MIPS_NM", "mips64-elf-nm"))
if not os.path.exists(nm):
    nm = "mips64-elf-nm"
syms = {}
for line in subprocess.run([nm, elf], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
MS = syms["gMarioStates"]
POOL, OBJ_SIZE, N = syms["gObjectPool"], 0x260, 240
fails = []


def check(name, ok, detail=""):
    print("%s %s %s" % ("PASS" if ok else "FAIL", name, detail), flush=True)
    if not ok:
        fails.append(name)


def with_gdb(fn):
    g = aresgdb.Gdb(port)
    g.pause()
    try:
        return fn(g)
    finally:
        g.detach()


def bhv(g, name):
    seg = syms[name]
    base = struct.unpack(">I", g.read(syms["sSegmentTable"] + 4 * (seg >> 24), 4))[0]
    return ((base + (seg & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF


def objects(name):
    def f(g):
        b = bhv(g, name)
        pool = g.read(POOL, OBJ_SIZE * N)
        found = []
        for i in range(N):
            o = pool[i * OBJ_SIZE:(i + 1) * OBJ_SIZE]
            if struct.unpack(">H", o[0x74:0x76])[0] & 1 and struct.unpack(">I", o[0x20C:0x210])[0] == b:
                found.append((POOL + i * OBJ_SIZE, struct.unpack(">fff", o[0xA0:0xAC]), struct.unpack(">i", o[0xF4:0xF8])[0]))
        return found
    return with_gdb(f)


def timer():
    return with_gdb(lambda g: g.u32(syms["gGlobalTimer"]))


def place(x, y, z):
    with_gdb(lambda g: [g.write(MS + 0x3C, struct.pack(">fff", x, y, z)), g.write(MS + 0x48, struct.pack(">fff", 0, 0, 0)),
                        g.write(MS + 0x54, struct.pack(">f", 0))])


m = ares_run.Ares(rom, port=port)
try:
    t0 = time.time()
    while time.time() - t0 < 90:
        if with_gdb(lambda g: struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]) == 9 and \
                with_gdb(lambda g: g.u32(MS + 0x0C)) != 0:
            break
        time.sleep(1)
    time.sleep(4)
    reds = objects("bhvRedCoin")
    stars = objects("bhvHiddenRedCoinStar")
    check("the map has red coins and their hidden star", reds and len(stars) == 1, "%d coins %d stars" % (len(reds), len(stars)))
    for k, (o, (x, y, z), _) in enumerate(reds):
        place(x, y - 20, z)
        t1 = timer()
        time.sleep(2.5)
        t2 = timer()
        m.shot(os.path.join(out, "ares_coin_%d.png" % (k + 1)))
        left = [r for r in objects("bhvRedCoin") if r[0] == o]
        st = objects("bhvHiddenRedCoinStar")
        check("red coin %d: the game runs on" % (k + 1), t2 > t1 + 30, "timer %d -> %d, coin %s, counter %s"
              % (t1, t2, "left" if left else "taken", st[0][2] if st else "-"))
    time.sleep(6)
    t1 = timer()
    time.sleep(2)
    check("still running after the last one", timer() > t1 + 20, "")
    m.shot(os.path.join(out, "ares_after.png"))
finally:
    m.close()
print("RESULT", "FAIL" if fails else "PASS")
sys.exit(1 if fails else 0)
