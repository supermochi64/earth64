#!/usr/bin/env python3
"""The immune looks in a real generated place (life.md "The immune looks"): close-ups and crowd views of the black
hats / kippas (Jerusalem, New York) and the abayas (the Gulf) among the townspeople, in normal play (the harness's
video plugin: Glide64mk2, a common player setup), and a contact sheet.

   python3 tests/n64/emu/immune_look.py ROM OUT [--secs 60] [--max 4] [--dress GARB]

Mario stands at the spawn; every second the people are read (gE64Life +0x78) and each one in an immune look not shot
yet gets a close-up from the front (2.6 m), one from the side and a crowd view (from 9 m, higher), with the debug
camera (gE64DebugCam; Mario hidden). When nobody in the look is about, Mario is moved to the next spot along the
people's ways (the farthest person's place) so new people come. --dress GARB (12 black hat, 13 kippa, 14 abaya): first
two adults are re-dressed in the look as the place would dress them (gE64Life.req 7; captions say "re-dressed") -- a
rare look need not wait for its dice. OUT/sheet.png: all the shots with captions."""
import math
import os
import sys
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
SECS = int(sys.argv[sys.argv.index("--secs") + 1]) if "--secs" in sys.argv else 60
MAX = int(sys.argv[sys.argv.index("--max") + 1]) if "--max" in sys.argv else 4
DRESS = int(sys.argv[sys.argv.index("--dress") + 1]) if "--dress" in sys.argv else 0
os.makedirs(OUT, exist_ok=True)
LOOKS = {12: "black hat", 13: "kippa", 14: "abaya"}
shots = []


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        m = h.u8(a)
        if m and m != 8:
            outp.append(dict(k=k, mode=m, garb=h.u8(a + 22), immune=h.u8(a + 23), yaw=h.s16(a + 16),
                             x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32)))
    return outp


def shot(h, name, cam, foc, fov, caption):
    d = h.syms["gE64DebugCam"]
    h.w32(d, 1 | 2 | 8)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, cam[k])
        h.wf32(d + 0x10 + 4 * k, foc[k])
    h.wf32(d + 0x1C, fov)
    for _ in range(60):
        yield 1
        if e64_state(h)["chunksMissing"] == 0:
            break
    yield 3
    path = os.path.join(OUT, name + ".png")
    h.screenshot(path)
    shots.append((path, caption))
    h.w32(d, 0)


def script(h):
    yield from boot(h)
    yield 200
    done, count = set(), {}
    ms = h.syms["gMarioStates"]
    dressed = set()
    if DRESS:
        lb = h.syms["gE64Life"]
        for p in [p for p in people(h) if p["mode"] in (1, 2, 4)][:2]:
            h.w32(lb + 0xC4, p["k"])
            h.w32(lb + 0xC0, DRESS)
            h.w32(lb + 0x9C, 7)
            yield 2
            dressed.add(p["k"])
    for sec in range(SECS):
        yield 30
        ps = people(h)
        im = [p for p in ps if p["garb"] in LOOKS and (p["k"], p["garb"]) not in done and count.get(p["garb"], 0) < MAX]
        lb = h.syms["gE64Life"]
        print("t %d s: life on %d people %d ways %d, read %d, immune %d (%s)" % (sec, h.s32(lb), h.s32(lb + 4), h.s32(lb + 20), len(ps), sum(p["immune"] for p in ps),
                                                     ", ".join(LOOKS.get(p["garb"], "?") for p in ps if p["immune"])), flush=True)
        for p in im[:2]:
            done.add((p["k"], p["garb"]))
            count[p["garb"]] = count.get(p["garb"], 0) + 1
            tag = "%s_%d" % (LOOKS[p["garb"]].replace(" ", ""), count[p["garb"]])
            q = [r for r in people(h) if r["k"] == p["k"]][0]
            px, py, pz = q["x"], q["y"], q["z"]
            for view, turn, dist, up, fov in (("front", 0.3, 300, 125, 40.0), ("side", 1.45, 300, 120, 40.0),
                                              ("crowd", 0.6, 900, 330, 50.0)):
                q = [r for r in people(h) if r["k"] == p["k"]]
                if q:
                    px, py, pz, yaw = q[0]["x"], q[0]["y"], q[0]["z"], q[0]["yaw"]
                else:
                    yaw = p["yaw"]
                a = yaw / 32768.0 * math.pi + turn
                cam = (px + math.sin(a) * dist, py + up, pz + math.cos(a) * dist)
                yield from shot(h, "%s_%s" % (tag, view), cam, (px, py + (95 if view != "crowd" else 70), pz), fov,
                                "%s %d %s%s" % (LOOKS[p["garb"]], count[p["garb"]], view, " (re-dressed)" if p["k"] in dressed else ""))
        if not im and sec % 4 == 3 and ps:
            # (nobody new in the looks: Mario to someone far off, so new people come round him)
            mx, mz = h.f32(ms + 0x3C), h.f32(ms + 0x44)
            far = max(ps, key=lambda r: (r["x"] - mx) ** 2 + (r["z"] - mz) ** 2)
            set_mario_pos(h, far["x"] + 60, far["y"] + 40, far["z"])
            yield 60
        if all(count.get(g, 0) >= MAX for g in LOOKS if g in {p["garb"] for p in ps} | set(count)) and len(count) and sec > 20:
            break
    print("shots", len(shots), "counts", {LOOKS[g]: n for g, n in count.items()}, flush=True)
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.run(script)
if shots:
    from PIL import Image, ImageDraw
    W, Hh, cols = 320, 240, 3
    rows = (len(shots) + cols - 1) // cols
    sheet = Image.new("RGB", (W * cols, (Hh + 16) * rows), (20, 20, 24))
    dr = ImageDraw.Draw(sheet)
    for i, (path, cap) in enumerate(shots):
        im = Image.open(path).convert("RGB").resize((W, Hh))
        x, y = (i % cols) * W, (i // cols) * (Hh + 16)
        sheet.paste(im, (x, y + 16))
        dr.text((x + 4, y + 2), cap, fill=(240, 240, 240))
    sheet.save(os.path.join(OUT, "sheet.png"))
    print("sheet", os.path.join(OUT, "sheet.png"))
