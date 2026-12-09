#!/usr/bin/env python3
"""A close-up row of the weapon box under the stars (e64_weapons.c, the HUD): the fists, the katana, the shotgun (a full
tube), low ammo, reloading (both blink phases), mid-switch -- each the top right corner of a 1280x960 frame, side by side.
usage: weapons_hud_row.py ROM OUT.png [--gfx gliden64]"""
import os
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
if "--gfx" in sys.argv and sys.argv[sys.argv.index("--gfx") + 1] == "gliden64":
    os.environ["M64_GFX"] = _gl
os.environ.setdefault("M64_RES", "1280x960")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] != "--gfx"]
rom, dst = args[0], args[1]
tmp = os.path.splitext(dst)[0] + "_frames"
os.makedirs(tmp, exist_ok=True)
res = E.Result("weapons_hud_row")
CROP = (880, 0, 1280, 260)                  # (the top right corner at 1280x960: the stars and the weapon box)
shots = []


def W(h, off):
    return h.syms["gE64Weapons"] + off


def snap(h, label):
    p = os.path.join(tmp, "%02d.png" % len(shots))
    h.screenshot(p)
    shots.append((p, label))


def select(h, w):
    for _ in range(4):
        if h.s32(W(h, 0)) == w:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 30


def script(h):
    yield from E.boot_to_map(h, None, res)
    yield 40
    snap(h, "fists")
    yield from select(h, 1)
    snap(h, "katana")
    yield from select(h, 2)
    snap(h, "shotgun (8)")
    h.w32(W(h, 0x10), 2)
    yield 6
    snap(h, "low ammo (2)")
    # reloading: empty it, it loads by itself (the figures blink red)
    h.w32(W(h, 0x10), 1)
    yield from T.tap(h, H.B, 2, 0)
    got = set()
    for _ in range(120):
        yield 1
        if h.s32(W(h, 0x14)):
            ph = (h.u32(h.syms["gGlobalTimer"]) - 3) & 8   # (the screenshot lags ~3 frames)
            if ph not in got and h.s32(W(h, 0x10)) >= 1:
                got.add(ph)
                snap(h, "reloading (blink %s)" % ("dim" if ph else "lit"))
        if len(got) == 2:
            break
    yield 90
    # mid-switch: shotgun -> fists, a few frames into the slide
    yield from T.tap(h, H.R_DPAD, 2, 0)
    yield 2
    snap(h, "switch: slide")
    yield 5
    snap(h, "switch: pop")
    res.check("all the states shot", len(shots) >= 8, str(len(shots)))


E.run(rom, script)
TW, TH = CROP[2] - CROP[0], CROP[3] - CROP[1]
sheet = Image.new("RGB", (TW * len(shots), TH + 22), (24, 26, 32))
d = ImageDraw.Draw(sheet)
for i, (p, label) in enumerate(shots):
    sheet.paste(Image.open(p).convert("RGB").crop(CROP), (i * TW, 22))
    d.text((i * TW + 6, 5), label, fill=(235, 235, 235))
sheet.save(dst)
print("wrote", dst, sheet.size)
