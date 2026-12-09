#!/usr/bin/env python3
"""ares: fps with a crowd in view. The living townsfolk are put in a block 300-1300 units in front of Mario (standing,
held there), optionally 4 of them killed (bodies + pools, new base only); fps over 4 s. usage: ares_crowd.py ROM [kill]"""
import os, sys, struct, subprocess, time, math
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "harness"))
import ares_run, aresgdb
rom = sys.argv[1]
kill = len(sys.argv) > 2
port = 9188
syms = {}
for line in subprocess.run([os.environ.get("MIPS_NM", "mips64-elf-nm"), rom[:-4] + ".elf"], capture_output=True, text=True).stdout.splitlines():
    p = line.split()
    if len(p) == 3:
        syms.setdefault(p[2], int(p[0], 16) & 0xFFFFFFFF)
def gdb():
    g = aresgdb.Gdb(port); g.pause(); return g
def f32(g, a): return struct.unpack(">f", g.read(a, 4))[0]
m = ares_run.Ares(rom, port=port)
try:
    for _ in range(120):
        time.sleep(0.5)
        g = gdb()
        lv = struct.unpack(">h", g.read(syms["gCurrLevelNum"], 2))[0]; act = g.u32(syms["gMarioStates"] + 0x0C); g.detach()
        if lv == 9 and act:
            break
    time.sleep(6)
    L = syms["gE64Life"]
    def crowd():
        g = gdb()
        at = g.u32(L + 0x78)
        if at == syms["sPeople"]:
            size, n, new = struct.unpack(">HH", g.read(L + 0x7C, 4)) + (True,)
        else:
            at, size, n, new = syms["sPeople"], 104, 18, False
        ms = syms["gMarioStates"]
        mx, my, mz = f32(g, ms + 0x3C), f32(g, ms + 0x40), f32(g, ms + 0x44)
        fy = f32(g, ms + 0x70)
        yaw = struct.unpack(">h", g.read(ms + 0x2E, 2))[0] / 32768.0 * math.pi
        fx, fz, sx, sz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
        k2 = 0
        for k in range(n):
            a = at + k * size
            if g.read(a, 1)[0] in (0, 8):
                continue
            d = 300 + (k2 // 4) * 220; s = ((k2 % 4) - 1.5) * 170
            x, z = mx + fx * d + sx * s, mz + fz * d + sz * s
            w = [(a + 24, struct.pack(">fff", x, fy, z)), (a, bytes([2]))]
            if new:
                w += [(a + 18, struct.pack(">h", 30000)), (a + 104, struct.pack(">ff", fy, fy)), (a + 118, bytes([1]))]
            for addr, data in w:
                g.write(addr, data)
            k2 += 1
        g.detach()
        return k2, new
    placed, new = crowd()
    time.sleep(1.0)
    if kill and new:
        for i in range(4):
            g = gdb()
            at, size = g.u32(L + 0x78), struct.unpack(">H", g.read(L + 0x7C, 2))[0]
            for k in range(24):
                a = at + k * size
                if g.read(a, 1)[0] == 2 and g.read(a + 8, 1)[0] == 0:
                    x, y, z = f32(g, a + 24), f32(g, a + 28), f32(g, a + 32)
                    g.write(L + 0xA0, struct.pack(">fff", x, y + 90, z)); g.write(L + 0xB8, struct.pack(">f", 30.0))
                    g.write(L + 0xC0, struct.pack(">ii", 0, 1)); g.write(L + 0x9C, struct.pack(">i", 1))
                    break
            g.detach(); time.sleep(0.4)
        time.sleep(1.5)
        crowd()   # (the runners back in the block)
        time.sleep(0.5)
    g = gdb(); v0, t0 = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"]); g.detach()
    time.sleep(4)
    g = gdb(); v1, t1 = g.u32(syms["gNumVblanks"]), g.u32(syms["gGlobalTimer"])
    drawn = struct.unpack(">i", g.read(L + 0x10, 4))[0]; ticks = g.u32(L + 0x20)
    bodies = struct.unpack(">i", g.read(L + 0x90, 4))[0] if new else 0
    g.detach()
    m.shot(rom[:-4] + ("_crowd_kill.png" if kill else "_crowd.png"))
    print("CROWD", os.path.basename(rom), "placed", placed, "drawn", drawn, "bodies", bodies, "fps %.1f" % ((t1 - t0) * 60.0 / max(1, v1 - v0)), "lifeTicks", ticks, flush=True)
finally:
    m.close()
