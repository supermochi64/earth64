#!/usr/bin/env python3
"""In-game contact sheets of the playable characters (docs/CHARACTERS.md): power on -> the select screen -> pick the
character -> the test tools' camera (gE64DebugCam) around him: front, 3/4, side, back, the face; then moves (walk,
run, jump, punch, long jump, backflip, ground pound) shot from the side. One emulator run per character.
-> out/chars/sheet_<id>.png (+ the single shots in out/chars/game/<id>/)
usage: sheet.py ROM [id ...]   (ids: mario dario trump elon; default all but mario)"""
import math
import os
import sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "base"))
import e64lib as E
from e64lib import H, T
from PIL import Image, ImageDraw

NAMES = ["mario", "dario", "trump", "elon"]
rom = sys.argv[1]
ids = [a for a in sys.argv[2:]] or ["dario", "trump", "elon"]
OUT = os.path.join(E.OUT, "chars")
# HANDS=1: only the hand close-ups -> out/chars/hands_<id>[_<tag>].png (HANDS_TAG)
HANDS = os.environ.get("HANDS") == "1"
# FEET=1: only the shoe close-ups (low cameras: idle around, walk, run, jump) -> out/chars/feet_<id>.png
FEET = os.environ.get("FEET") == "1"


def st(h):
    b = h.syms["gE64Char"]
    return dict(current=h.s32(b), selecting=h.s32(b + 16), cursor=h.s32(b + 20), frames=h.s32(b + 32))


def cam(h, az, dist, height, focus_h, fov=0.0):
    """pin the camera around Mario: az degrees from his facing (0 = in front of him), hud off"""
    x, y, z = E.pos(h)
    f = h.s16(h.syms["gMarioStates"] + 0x2E) / 65536 * 2 * math.pi
    a = f + math.radians(az)
    b = h.syms["gE64DebugCam"]
    for i, v in enumerate((x + math.sin(a) * dist, y + height, z + math.cos(a) * dist)):
        h.wf32(b + 4 + 4 * i, v)
    for i, v in enumerate((x, y + focus_h, z)):
        h.wf32(b + 0x10 + 4 * i, v)
    h.wf32(b + 0x1C, fov)
    h.w32(b, 1 | 4)


def make_script(c, shots, folder):
    def shoot(h, label, az=60, dist=400, height=110, focus_h=75, follow=2):
        for _ in range(follow):
            cam(h, az, dist, height, focus_h)
            yield 1
        cam(h, az, dist, height, focus_h)
        yield 1
        p = os.path.join(folder, label.replace(" ", "_") + ".png")
        h.screenshot(p)
        shots.append((label, p))

    def reset(h, frames=25):
        h.release()
        E.set_pos(h, *start)
        T.set_yaw(h, 0)
        yield from T.settle(h, frames)

    def stick_fwd(h, mag):
        x, y, z = E.pos(h)
        return E.stick_to(h, x, z + 2000, mag)

    start = []

    def script(h):
        for _ in range(900):
            yield 1
            if st(h)["selecting"] and st(h)["frames"] > 20:
                break
        for _ in range(8):
            if st(h)["cursor"] == c:
                break
            yield from T.tap(h, H.R_DPAD, 3, 8)
        if HANDS:
            # the select screen: the chosen one opens his hands, then makes the peace sign (e64_chars.c)
            for k, wait in enumerate((70, 40, 40)):
                yield wait
                p = os.path.join(folder, "select_%d.png" % k)
                h.screenshot(p)
                shots.append(("select %d" % k, p))
        yield 20
        yield from T.tap(h, H.A, 3, 4)
        for _ in range(600):
            yield 1
            if E.ready(h):
                break
        yield 30
        start.extend(E.pos(h))
        yield from reset(h, 40)
        if FEET:
            # shoe close-ups: low cameras around the idle feet, then walking, running and jumping from the side
            for label, az, hh in (("feet front", 0, 30), ("feet left", 90, 30), ("feet right", -90, 30), ("feet back", 180, 30),
                                  ("feet low 3-4", 40, 8), ("feet high 3-4", -40, 70)):
                yield from shoot(h, label, az=az, dist=170, height=hh, focus_h=12, follow=4)
            yield from reset(h)
            for _ in range(14):
                h.press(0, stick_fwd(h, 30))
                cam(h, 80, 220, 25, 14)
                yield 1
            yield from shoot(h, "feet walk", az=80, dist=220, height=25, focus_h=14)
            yield from reset(h)
            for _ in range(24):
                h.press(0, stick_fwd(h, 80))
                cam(h, 80, 240, 25, 14)
                yield 1
            yield from shoot(h, "feet run", az=80, dist=240, height=25, focus_h=14)
            h.press(H.A, stick_fwd(h, 80))
            for _ in range(9):
                cam(h, 80, 260, 30, 40)
                yield 1
            yield from shoot(h, "feet jump", az=80, dist=260, height=30, focus_h=40)
            h.release()
            return
        if HANDS:
            # hand close-ups from outside the body: the idle fists from the front, 3/4 and the side of each hand,
            # the back, then the punch from both sides (az: degrees from his facing; + = his left)
            yield from shoot(h, "hands front", az=0, dist=230, height=60, focus_h=52, follow=6)
            yield from shoot(h, "left 3-4", az=35, dist=210, height=60, focus_h=52, follow=4)
            yield from shoot(h, "right 3-4", az=-35, dist=210, height=60, focus_h=52, follow=4)
            yield from shoot(h, "left side", az=90, dist=210, height=60, focus_h=52, follow=4)
            yield from shoot(h, "right side", az=-90, dist=210, height=60, focus_h=52, follow=4)
            yield from shoot(h, "hands back", az=180, dist=230, height=60, focus_h=52, follow=4)
            h.press(H.B)
            yield 3
            h.release()
            yield from shoot(h, "punch close", az=35, dist=260, height=85, focus_h=80, follow=1)
            yield 20
            yield from T.tap(h, H.B, 3, 1)
            yield from shoot(h, "punch 2 close", az=-35, dist=260, height=85, focus_h=80, follow=2)
            return
        for label, az in (("front", 0), ("3/4", 40), ("side", 90), ("back", 180), ("3/4 back", -140)):
            yield from shoot(h, label, az=az, dist=300, height=50, focus_h=75, follow=6)
        yield from shoot(h, "face", az=20, dist=150, height=118, focus_h=118, follow=6)
        yield from shoot(h, "face side", az=70, dist=160, height=118, focus_h=115, follow=6)
        # moves, from the side
        yield from reset(h)
        cam(h, 70, 400, 110, 75)
        for _ in range(14):
            h.press(0, stick_fwd(h, 30))
            cam(h, 70, 400, 110, 75)
            yield 1
        yield from shoot(h, "walk", az=70)
        yield from reset(h)
        for _ in range(24):
            h.press(0, stick_fwd(h, 80))
            cam(h, 70, 400, 110, 75)
            yield 1
        yield from shoot(h, "run", az=70)
        h.press(H.A, stick_fwd(h, 80))
        for _ in range(9):
            cam(h, 70, 400, 110, 75)
            yield 1
        yield from shoot(h, "jump", az=70)
        yield from reset(h)
        h.press(H.B)
        yield 3
        h.release()
        yield from shoot(h, "punch", az=50, follow=1)
        yield 20
        yield from T.tap(h, H.B, 3, 1)
        yield from shoot(h, "kick", az=50, follow=4)
        yield from reset(h)
        for _ in range(22):
            h.press(0, stick_fwd(h, 80))
            yield 1
        h.press(H.Z, stick_fwd(h, 80))
        yield 2
        h.press(H.Z | H.A, stick_fwd(h, 80))
        for _ in range(8):
            cam(h, 80, 480, 110, 75)
            yield 1
        yield from shoot(h, "long jump", az=80, dist=480)
        yield from reset(h)
        h.press(H.Z)
        yield 6
        h.press(H.Z | H.A)
        for _ in range(10):
            cam(h, 80, 460, 160, 140)
            yield 1
        yield from shoot(h, "backflip", az=80, dist=460, height=160, focus_h=140)
        yield from reset(h)
        h.press(H.A)
        yield 14
        h.press(H.Z)
        for _ in range(6):
            cam(h, 60, 460, 150, 160)
            yield 1
        yield from shoot(h, "ground pound", az=60, dist=460, height=150, focus_h=160)
        h.release()
    return script


def compose(shots, path, title):
    W, Hh, cols = 320, 240, 6
    rows = (len(shots) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * W, rows * (Hh + 18) + 24), (28, 30, 36))
    d = ImageDraw.Draw(sheet)
    d.text((6, 5), title, fill=(255, 255, 255))
    for i, (label, p) in enumerate(shots):
        im = Image.open(p).convert("RGB").resize((W, Hh))
        x, y = (i % cols) * W, 24 + (i // cols) * (Hh + 18)
        sheet.paste(im, (x, y))
        d.text((x + 4, y + Hh + 3), label, fill=(220, 220, 220))
    sheet.save(path)


ok = True
for cid in ids:
    c = NAMES.index(cid)
    tag = os.environ.get("HANDS_TAG", "")
    folder = os.path.join(OUT, "game", cid + ("_hands" + tag if HANDS else "_feet" + tag if FEET else ""))
    os.makedirs(folder, exist_ok=True)
    shots = []
    E.run(rom, make_script(c, shots, folder), save_dir=os.path.join(folder, "save"))
    out = os.path.join(OUT, ("%s_%s%s.png" % ("hands" if HANDS else "feet", cid, "_" + tag if tag else "")) if HANDS or FEET else "sheet_%s.png" % cid)
    if shots:
        compose(shots, out, "%s %sin the game (emulator)" % (cid.upper(), "hands " + tag + " " if HANDS else ""))
        print("%s: %d shots -> %s" % (cid, len(shots), out), flush=True)
    else:
        ok = False
        print("%s: no shots" % cid, flush=True)
sys.exit(0 if ok else 1)
