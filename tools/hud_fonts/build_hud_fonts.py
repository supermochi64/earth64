#!/usr/bin/env python3
"""Earth 64's HUD fonts: real typefaces for the driving HUD (base/src/earth64/e64_hud.c), in place of the stock
colourful SM64 HUD font.

    python3 tools/hud_fonts/build_hud_fonts.py        (needs Pillow + numpy; writes base/src/earth64/e64_hudfont.inc.h
                                                         and out/hud_fonts_preview.png)

Every glyph is rendered from an OFL font in this folder (OFL.txt) at CAP texels to its cap height, cropped to its ink
and stored as IA8: the fill's coverage in I (4 bits), the coverage of the glyph grown by OUTLINE texels in A (4 bits).
So an outlined letter is one textured quad: colour = lerp(outline, fill, I), alpha = A (e64_hud.c). The caps are
chosen for mupen64plus' 1280x960 (4 screen pixels a N64 pixel): ~1 texel a screen pixel at the size each font is
drawn, so the letters stay sharp there and smooth (bilinear, a little minified) at the N64's own 320x240.
Widths are padded to 8 texels (an 8-bit TMEM line). The texels live in the main segment (RAM), so keep the character
sets small: add a character to a font's string below when the HUD needs it, and re-run.

Port of the idea of the Shoggoth World hack's HUD kit (tools/shoggoth/hudkit_fonts.py there), cut down for Earth 64.
"""
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ROOT, "base", "src", "earth64", "e64_hudfont.inc.h")
PREVIEW = os.path.join(ROOT, "out", "hud_fonts_preview.png")
DIGITS = "0123456789"

# id, file, variation (variable fonts) or None, cap texels, characters, tabular figures
# (Dec 2026: the Shoggoth font for the HUD text): every HUD figure is the Shoggoth World hack's TITLE
# font -- Fredoka Bold, cap 36 texels, a 3-texel outline, tabular figures (tools/shoggoth/hudkit_fonts.py there); its
# lower case "x" is the counters' times sign. SMALL is the same face for the little labels (unit, gear, the plane's
# compass), its outline scaled to its cap (2 texels at 20).
FONTS = [
    ("NUM", "Fredoka.ttf", b"Bold", 36, DIGITS + "x", True),                    # TITLE: the counters, the speed, the altitude (~5-9 px)
    ("SMALL", "Fredoka.ttf", b"Bold", 20, "kmh/NR123", False),                  # the speedometer's unit and gear (~3.5-6 px)
    ("UI", "Fredoka.ttf", b"Bold", 30, " ABEOPRWZGetinou", False),     # prompts, button caps, the power meter's POWER (~6.5-8 px)
]
# the plane's HUD (base/src/earth64/e64_plane.c, in the engine segment: e64_planefont.inc.h), registered as E64F_EXT0/1
PLANE_OUT = os.path.join(ROOT, "base", "src", "earth64", "e64_planefont.inc.h")
PLANE_FONTS = [
    ("PUI", "Fredoka.ttf", b"Bold", 30, " ABGLNRSTZacdefhiklmnorstu", False),  # its prompts, the stall warning, "No room here", "Blocked ahead" (tests/base/test_glyphs.py checks every string)
    ("PSMALL", "Fredoka.ttf", b"Bold", 20, "NESWm", False),                   # the compass, the altitude's unit
]
# the character select screen's (base/src/earth64/e64_chars.c): a C file of its own linked into the ROM segment
# "e64chars" (sm64.ld.patch), loaded only while the select screen runs, so the set may be big; registered as E64F_EXT2
CHAR_OUT = os.path.join(ROOT, "base", "src", "earth64", "e64_chardata_font.c")
CHAR_FONTS = [
    ("CSEL", "Fredoka.ttf", b"Bold", 34, " ABCDEFGHIJKLMNOPQRSTUVWXYZabceklnoprsty", False),
]
# the temple easter egg's subtitles and boss plate (base/src/earth64/e64t_font.c: in the temple overlay, loaded only
# while the temple level runs; e64t_main.c registers them as E64F_EXT0 / EXT1 there, the plane's slots, which its
# level init takes back). Run: build_hud_fonts.py temple (only these). The subtitles are a modern game's: Arimo
# Regular (Arial's metrics; SIL OFL, Arimo-OFL.txt), white, sentence case, ~8.5 px caps at 320x240 -- 34 texels, so
# one texel a screen pixel at 1280x960. '~' is drawn as an em dash (the map is ASCII only)
TEMPLE_OUT = os.path.join(ROOT, "base", "src", "earth64", "e64t_font.c")
TEMPLE_FONTS = [
    ("TTITLE", "Fredoka.ttf", b"Bold", 34, " BCEHLMOST", False),    # the boss plate: its name and tab (MOLOCH, THE HOST)
    ("TSUB", "Arimo.ttf", b"Regular", 34,
     " ABDGILMNSTWYZabcdefghijklmnopqrstuvwxyz.,!?'-:~", False),       # (the capitals the lines use: 64 KB a font)
]
SUBST = {"~": "\u2014"}
CHAR_PRELUDE = """#include <ultra64.h>

struct E64HudGlyph {
    u16 off;
    u8 w, h;
    s16 x, y;
    s16 adv;
    u8 iw, pad;
};
struct E64HudFont {
    const u8 *bank;
    const struct E64HudGlyph *glyphs;
    const u8 *map;
    u8 cap;
};
"""
OUTLINE = 3          # texels the outline reaches out (at a cap of 30+; smaller caps: in proportion, Shoggoth's 3 at 36)


def outline_of(cap):
    return OUTLINE if cap >= 30 else max(1, round(OUTLINE * cap / 36))


def grow(a, r):
    """coverage grown by r texels (a round pen: the max over a disc of offsets, anti-aliased at its rim)"""
    out = a.copy()
    H, W = a.shape
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            d = (dx * dx + dy * dy) ** 0.5
            if d > r + 0.5 or (dx == 0 and dy == 0):
                continue
            k = min(1.0, r + 0.5 - d)
            sh = np.zeros_like(a)
            sh[max(0, dy):H + min(0, dy), max(0, dx):W + min(0, dx)] = a[max(0, -dy):H - max(0, dy), max(0, -dx):W - max(0, dx)]
            out = np.maximum(out, sh * k)
    return out


def load(fname, var, size):
    f = ImageFont.truetype(os.path.join(HERE, fname), size)
    if var:
        f.set_variation_by_name(var)
    return f


def render(spec):
    name, fname, var, cap, chars, tabular = spec
    probe = load(fname, var, 200)
    size = cap * 200 / -probe.getbbox("H", anchor="ls")[1]
    font = load(fname, var, int(round(size)))
    glyphs = []
    for ch in sorted(set(chars)):
        adv = font.getlength(ch)
        if ch == " ":
            glyphs.append([ch, None, None, 0, 0, adv])
            continue
        draw = SUBST.get(ch, ch)
        adv = font.getlength(draw)
        l, t, r, b = font.getbbox(draw, anchor="ls")
        ol = outline_of(cap)
        pad = 2 + ol
        w, h = r - l + 2 * pad, b - t + 2 * pad
        im = Image.new("L", (w, h), 0)
        ImageDraw.Draw(im).text((pad - l, pad - t), draw, font=font, fill=255, anchor="ls")
        fill = np.asarray(im, dtype=np.float32)
        shape = grow(fill, ol)
        ys, xs = np.nonzero(shape > 8)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        glyphs.append([ch, fill[y0:y1, x0:x1], shape[y0:y1, x0:x1], l - pad + x0, t - pad + y0 + cap, adv])
    if tabular:
        w = max(g[5] for g in glyphs if g[0] in DIGITS)
        for g in glyphs:
            if g[0] in DIGITS:
                g[3] += (w - g[5]) / 2
                g[5] = w
    return glyphs


def ia8(fill, shape):
    h, w = fill.shape
    pw = (w + 7) // 8 * 8
    f = np.zeros((h, pw)); f[:, :w] = fill
    a = np.zeros((h, pw)); a[:, :w] = shape
    i4 = np.clip(np.round(f * 15 / 255), 0, 15).astype(np.uint8)
    a4 = np.clip(np.round(a * 15 / 255), 0, 15).astype(np.uint8)
    return (i4 << 4 | a4).tobytes(), pw


def main():
    import sys
    if sys.argv[1:] == ["temple"]:
        build(TEMPLE_FONTS, TEMPLE_OUT, "e64t_fonts[2]", None, CHAR_PRELUDE, "")
        return
    build(FONTS, OUT, "sHudFonts[E64F_COUNT]", PREVIEW)
    build(PLANE_FONTS, PLANE_OUT, "sPlaneFonts[2]", None)
    build(CHAR_FONTS, CHAR_OUT, "e64_charfonts[1]", None, CHAR_PRELUDE, "")


def build(FONTS, OUT, TABLE, PREVIEW, prelude="", storage="static "):
    out = ["/* Generated by tools/hud_fonts/build_hud_fonts.py -- do not edit. Earth 64's HUD fonts (e64_hud.c), rendered",
           "   from OFL fonts (tools/hud_fonts/OFL.txt). Glyph: texels' offset in the font's bank, padded width, height,",
           "   ink left of the pen and ink top below the cap line (texels, x 1/4), advance (texels, x 1/4),",
           "   the outlined ink's width (texels: the padded width's real part, for the HUD's element boxes).",
           "   Texels IA8: I the fill, A the outlined shape. Map: ASCII 32..126 -> glyph + 1 (0: none). */", ""]
    if prelude:
        out.append(prelude)
    table, sheet_rows, total = [], [], 0
    for spec in FONTS:
        name, cap = spec[0], spec[3]
        glyphs = render(spec)
        bank, rows, cmap = bytearray(), [], [0] * 95
        for i, (ch, fill, shape, x0, y0, adv) in enumerate(glyphs):
            cmap[ord(ch) - 32] = i + 1
            if fill is None:
                rows.append("    { 0, 0, 0, 0, 0, %d, 0, 0 }," % round(adv * 4))
                continue
            data, pw = ia8(fill, shape)
            while len(bank) % 8:
                bank.append(0)
            rows.append("    { %d, %d, %d, %d, %d, %d, %d, 0 }, // '%s'" % (len(bank), pw, fill.shape[0], round(x0 * 4),
                                                                          round(y0 * 4), round(adv * 4), fill.shape[1], ch))
            bank += data
        while len(bank) % 16:
            bank.append(0)
        # (a glyph's offset is a u16: a font's texels must stay under 64 KB)
        assert len(bank) <= 0x10000, "font %s: %d bytes of texels, over the u16 offsets' 64 KB" % (name, len(bank))
        total += len(bank)
        out.append("static const struct E64HudGlyph sGlyphs%s[%d] = {" % (name, len(glyphs)))
        out += rows + ["};"]
        out.append("static const u8 sMap%s[95] = { %s };" % (name, ", ".join(str(v) for v in cmap)))
        out.append("static const u8 sBank%s[%d] __attribute__((aligned(16))) = {" % (name, len(bank)))
        for i in range(0, len(bank), 40):
            out.append("    " + ",".join("0x%02X" % v for v in bank[i:i + 40]) + ",")
        out += ["};", ""]
        table.append("    { sBank%s, sGlyphs%s, sMap%s, %d },   // %s: %s %s" % (name, name, name, cap, name, spec[1],
                                                                          (spec[2] or b"").decode()))
        print("%-6s %-22s cap %d: %2d glyphs, %5.1f KB" % (name, spec[1], cap, len(glyphs), len(bank) / 1024))
        sheet_rows.append((name, glyphs, cap))
    out += ["%sconst struct E64HudFont %s = {" % (storage, TABLE)] + table + ["};", ""]
    with open(OUT, "w") as f:
        f.write("\n".join(out))
    print("total %.1f KB -> %s" % (total / 1024, os.path.relpath(OUT, ROOT)))
    if PREVIEW is None:
        return
    # a preview: every glyph white on its dark outline
    sheet = Image.new("RGB", (1200, 90 * len(sheet_rows)), (60, 90, 130))
    for k, (name, glyphs, cap) in enumerate(sheet_rows):
        x, base = 10, 90 * k + 14 + cap
        ImageDraw.Draw(sheet).text((2, 90 * k + 2), name, fill=(255, 220, 80))
        for (ch, fill, shape, x0, y0, adv) in glyphs:
            if fill is not None:
                px, py = int(x + x0), int(base - cap + y0)
                sheet.paste((10, 14, 24), (px, py), Image.fromarray(shape.astype(np.uint8)))
                sheet.paste((255, 255, 255), (px, py), Image.fromarray(fill.astype(np.uint8)))
            x += int(adv) + 4
    os.makedirs(os.path.dirname(PREVIEW), exist_ok=True)
    sheet.save(PREVIEW)


if __name__ == "__main__":
    main()
