#!/usr/bin/env python3
"""Every text the HUD draws has its letters in the font it is drawn with.

The HUD fonts carry only the characters their texts need (tools/hud_fonts/build_hud_fonts.py), and a missing one is
drawn as nothing: the jet's "Blocked ahead" came out as "Blo e ahead" (Dec 2026: c, d and k were not in the plane's
font). This reads the generated fonts (the glyph comments in the .inc.h / .c files) and checks the string and char
literals each source file hands to a font:
  - prompts (promptLabel = "..", sPrompt = "..", prompt = 'X', sPromptKey = 'X') in the prompt font of that file;
  - hud_text(FONT, ..., "literal", ...) in FONT; hud_title_text("literal", ...) (the TITLE style) in NUM;
  - the figures each font prints (2026-12-08, the Shoggoth hack's TITLE counters): NUM 0-9 and the counters' x,
    SMALL the gear and km/h, the jet's PSMALL its compass points and the metres' m.
No emulator needed.   python3 tests/base/test_glyphs.py [ROM OUT]   (the arguments, from run_all.sh, are ignored)
Exit 0 and "RESULT PASS" when every text is covered."""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "base", "src", "earth64")


def fonts(path):
    """{font id: set of characters} from a generated font file's glyph tables"""
    text = open(os.path.join(SRC, path)).read()
    out = {}
    for m in re.finditer(r"sGlyphs(\w+)\[\d+\] = \{(.*?)\n\};", text, re.S):
        chars = set(re.findall(r"// '(.)'", m.group(2)))
        if re.search(r"\{ 0, 0, 0, 0, 0, \d+(, 0, 0)? \},", m.group(2)):
            chars.add(" ")      # (the space: an empty glyph, only an advance)
        out[m.group(1)] = chars
    return out


F = {}
F.update(fonts("e64_hudfont.inc.h"))
F.update(fonts("e64_planefont.inc.h"))
F.update(fonts("e64_chardata_font.c"))

# file -> (the prompt font, {the font macro used in hud_text calls: font id})
FILES = {
    "e64_plane.c": ("PUI", {"F_UI": "PUI", "F_SMALL": "PSMALL", "E64F_NUM": "NUM"}),
    "e64_car.c": ("UI", {"E64F_UI": "UI", "E64F_SMALL": "SMALL", "E64F_NUM": "NUM"}),
    "e64_hud.c": ("UI", {"E64F_UI": "UI", "E64F_SMALL": "SMALL", "E64F_NUM": "NUM"}),
    "e64_chars.c": ("CSEL", {"E64F_EXT2": "CSEL"}),
    "e64_weapons.c": (None, {"E64F_UI": "UI", "E64F_SMALL": "SMALL", "E64F_NUM": "NUM"}),
    "e64_map.c": (None, {"E64F_UI": "UI", "E64F_SMALL": "SMALL", "E64F_NUM": "NUM"}),   # (the radar's N)
}

results = []


def check(name, ok, info=""):
    results.append(bool(ok))
    print("%-4s %-70s %s" % ("PASS" if ok else "FAIL", name, info), flush=True)


check("the fonts were read", all(k in F for k in ("UI", "SMALL", "NUM", "PUI", "PSMALL", "CSEL")), sorted(F))
for fname, (pfont, macros) in FILES.items():
    path = os.path.join(SRC, fname)
    if not os.path.exists(path):
        continue
    src = re.sub(r"//[^\n]*", "", open(path).read())
    texts = []
    if pfont:
        for m in re.finditer(r"\b(?:promptLabel|sPrompt)\s*=\s*(?:[^;\"]*\?\s*)?\"([^\"]*)\"(?:\s*:\s*\"([^\"]*)\")?", src):
            texts += [(pfont, t) for t in m.groups() if t]
        for m in re.finditer(r"\b(?:prompt|sPromptKey)\s*=\s*'(.)'", src):
            texts.append((pfont, m.group(1)))
    for m in re.finditer(r"\bhud_text\(\s*(\w+)\s*,[^;]*?\"([^\"]*)\"", src):
        if m.group(1) in macros:
            texts.append((macros[m.group(1)], m.group(2)))
    for m in re.finditer(r"\bhud_title_text\(\s*\"([^\"]*)\"", src):
        texts.append(("NUM", m.group(1)))
    for font, t in texts:
        missing = sorted(set(t) - F.get(font, set()))
        check("%s: \"%s\" in font %s" % (fname, t, font), not missing, "missing %s" % "".join(missing) if missing else "")

# the figures (printed numbers: no literal to read)
for font, need, what in (("NUM", "0123456789x", "the counters' figures and x"), ("SMALL", "RN123km/h", "the gear and km/h"),
                         ("PSMALL", "NESWm", "the compass points, the metres"), ("NUM", "0123456789", "the heading, the speed")):
    missing = sorted(set(need) - F.get(font, set()))
    check("font %s has %s" % (font, what), not missing, "missing %s" % "".join(missing) if missing else "")

# the temple overlay (e64t_*.c): its subtitles (t_text("..")) in TSUB, the boss plate (t_boss_bar(.., "NAME"),
# hud_text(T_FONT_TITLE, .., "..")) in TTITLE -- e64t_font.c (build_hud_fonts.py temple)
TF = fonts("e64t_font.c")
check("the temple's fonts were read", all(k in TF for k in ("TTITLE", "TSUB")), sorted(TF))
for fname in sorted(os.listdir(SRC)):
    if not (fname.startswith("e64t_") and fname.endswith(".c")) or fname == "e64t_font.c":
        continue
    src = re.sub(r"//[^\n]*", "", open(os.path.join(SRC, fname)).read())
    texts = [("TSUB", m.group(1)) for m in re.finditer(r"\bt_text\(\s*\"([^\"]*)\"", src)]
    texts += [("TTITLE", m.group(1)) for m in re.finditer(r"\bt_boss_bar\([^;]*?\"([^\"]*)\"", src)]
    texts += [({"T_FONT_TITLE": "TTITLE", "T_FONT_SUB": "TSUB"}[m.group(1)], m.group(2))
              for m in re.finditer(r"\bhud_text\(\s*(T_FONT_TITLE|T_FONT_SUB)\s*,[^;]*?\"([^\"]*)\"", src)]
    for font, t in texts:
        missing = sorted(set(t) - TF.get(font, set()))
        check("%s: \"%s\" in font %s" % (fname, t, font), not missing, "missing %s" % "".join(missing) if missing else "")

print("RESULT", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if results and all(results) else 1)
