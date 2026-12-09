#!/usr/bin/env python3
"""The agents' look (life.md "FBI and Secret Service: the look"): not a test, shots for the eye. The test map's
townspeople in Washington's government district (make_test_blob.py --looks 2,8: FBI mostly; 2,9: the White House,
Secret Service mostly) lined up in front of Mario: facing the camera, turned away (the FBI letters on the back),
close up (the sunglasses, the shirt and tie), and turned sideways with the striking arm (Person.fightArm 0, 1 the
wind-up, 2 the strike) for the baton.
usage: agents_look.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else os.path.join(E.OUT, "tests", "agents_look")
os.makedirs(out, exist_ok=True)
res = E.Result("agents_look")
P_STAND = 2
GARB_FBI, GARB_SECRET = 10, 11
MS_POS, MS_FACE = 0x3C, 0x2E
# struct Person offsets (e64_life.c; MIPS alignment): garb 22, yaw 16, timer 18, x/y/z 24/28/32, offX/Z 56/60,
# gy/refY 104/108, ... extra[3] 168, flung 171, fightArm 172 (size 180)
O_FIGHTARM = 172


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    res.check("Person size 180 (fightArm at 172)", size == 180, "size %d" % size)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), garb=h.u8(a + 22)))
    return outp


def place(h, ps, spots, turn, arms=None):
    """ps on spots (d ahead of Mario, s to the side), turned `turn` from facing the camera; everyone else far away"""
    ms = h.syms["gMarioStates"]
    mx, mz = h.f32(ms + MS_POS), h.f32(ms + MS_POS + 8)
    yaw = h.s16(ms + MS_FACE) / 32768 * math.pi
    fx, fz, rx, rz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
    face = (h.s16(ms + MS_FACE) + 0x8000 + turn) & 0xFFFF
    for i, p in enumerate(ps):
        a = p["a"]
        if i < len(spots):
            d, s = spots[i]
        else:
            d, s = 6000 + 50 * i, 0
        h.w8(a, P_STAND)
        h.w8(a + 7, 0)
        h.w16(a + 16, face)
        h.w16(a + 18, 30000)
        h.wf32(a + 24, mx + fx * d + rx * s)
        h.wf32(a + 32, mz + fz * d + rz * s)
        h.wf32(a + 28, 0.0)
        for o in (56, 60, 104, 108):
            h.wf32(a + o, 0.0)
        h.w8(a + O_FIGHTARM, (arms[i] if arms and i < len(arms) else 0))


def make_script(g):
    def script(h):
        yield from E.boot_to_map(h, None, res)
        yield 60
        ps = people(h)
        agents = [p for p in ps if p["garb"] in (GARB_FBI, GARB_SECRET)]
        main = GARB_FBI if g == 8 else GARB_SECRET
        agents.sort(key=lambda p: p["garb"] != main)
        res.check("place %d: agents" % g, len(agents) >= 4, "%d agents of %d (%d FBI)" % (
            len(agents), len(ps), len([p for p in agents if p["garb"] == GARB_FBI])))
        rest = agents + [p for p in ps if p not in agents]
        # (Mario stands in the middle: the agents to his sides; they turn to face him by themselves, so their yaw is
        # written every frame)
        row = [(420, s) for s in (-105, 105, -215, 215, -325, 325)]
        two = [(250, -100), (250, 100)]
        for name, spots, turn, arms in (
                ("front", row, 0, None),
                ("back", row, 0x8000, None),
                ("close", two, 0, None),
                ("closeback", two, 0x8000, None),
                ("arms", [(300, -120), (300, 120)], 0x4000, [1, 2]),
                ("arms2", [(300, -120), (300, 120)], -0x4000, [1, 2]),
                ("arms_front", [(300, -120), (300, 120)], 0x2000, [1, 2])):
            for f in range(12):
                place(h, rest, spots, turn, arms)
                yield 1
            h.screenshot(os.path.join(out, "agents%d_%s.png" % (g, name)))
        yield 10
        res.check("place %d: runs on" % g, E.in_level(h), "")
    return script


if "--place" in sys.argv:
    g = int(sys.argv[sys.argv.index("--place") + 1])
    life_rom = os.path.join(out, "e64_agents%d.z64" % g)
    subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom, "--life", "--looks",
                           "2,%d" % g], stdout=subprocess.DEVNULL)
    E.run(life_rom, make_script(g), save_dir=os.path.join(out, "save%d" % g))
    os.remove(life_rom)
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
fails = []
for g in (8, 9):
    r = subprocess.run([sys.executable, os.path.abspath(__file__), rom, out, "--place", str(g)], capture_output=True, text=True)
    for line in r.stdout.splitlines():
        if line.startswith(("PASS", "FAIL")):
            print(line, flush=True)
    if r.returncode:
        fails.append(g)
        print(r.stdout[-1500:], r.stderr[-1500:])
print("RESULT", "FAIL" if fails else "PASS")
sys.exit(1 if fails else 0)
