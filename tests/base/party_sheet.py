#!/usr/bin/env python3
"""The party duel's review sheet: test_temple.py's party shots (TEMPLE_SHEET=1, GLideN64 1280x960) laid out with their captions.

   python3 tests/base/party_sheet.py SHOTS_DIR OUT.jpg"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS, OUT = sys.argv[1], sys.argv[2]
PANELS = [
    ("3_party_intro_kiss", "the club: the masked couples kiss"),
    ("3_party_intro_turn", "they stop and turn"),
    ("3_party_intro_stare", "they stare at Mario"),
    ("3_party_intro_line", "the music stops: \"You have seen too much...\""),
    ("3_party_intro_draw", "they draw their sabres"),
    ("3_party_pull", "the pull: the music hits"),
    ("3_party_drawn", "the blade out, the lights go wild"),
    ("3_party_fight_wave0", "the first couple"),
    ("3_party_fight_grief", "a partner kneels by the fallen"),
    ("3_party_fight_host", "the host: boss bar"),
    ("3_party_rage_a", "the host enraged: he laughs (red lights)"),
    ("3_party_rage_b", "\"You dance well. But this is my floor.\""),
    ("3_party_rage_c", "... close on the horse's face, the blade up"),
    ("3_party_rage_d", "... he glares at Mario down the blade"),
    ("3_party_fin_008", "the last blow"),
    ("3_party_fin_030", "he sinks to his knees"),
    ("3_party_fin_075", "\"So this is how the dance ends...\""),
    ("3_party_fin_096", "his head goes down"),
    ("3_party_fin_150", "he lies on his dance floor, in his pool"),
    ("3_party_fin_190", "the floor gives: the fallen lie where they fell"),
    ("3_party_fin_205", "... spreading"),
    ("3_party_fin_218", "it bursts"),
    ("3_party_fin_260", "the broken dance floor: light from below"),
    ("3_party_floor", "the way down (ground pound)"),
]
COLS, W, Hh = 4, 640, 480
font = os.path.join(HERE, "..", "..", "tools", "hud_fonts", "Arimo.ttf")
f1, f2 = ImageFont.truetype(font, 26), ImageFont.truetype(font, 20)
panels = [(n, c) for n, c in PANELS if os.path.exists(os.path.join(SHOTS, n + ".png"))]
rows = (len(panels) + COLS - 1) // COLS
sheet = Image.new("RGB", (10 + COLS * (W + 10), 56 + rows * (Hh + 36)), (18, 12, 24))
d = ImageDraw.Draw(sheet)
d.text((10, 14), "Earth 64: the party's duel v2 -- the host's rage and his end close, the broken dance floor (in game, "
       "GLideN64 1280x960)", font=f1, fill=(240, 230, 250))
for i, (n, cap) in enumerate(panels):
    x, y = 10 + (i % COLS) * (W + 10), 56 + (i // COLS) * (Hh + 36)
    d.text((x + 2, y + 4), cap, font=f2, fill=(255, 210, 120))
    sheet.paste(Image.open(os.path.join(SHOTS, n + ".png")).convert("RGB").resize((W, Hh)), (x, y + 32))
sheet.save(OUT, quality=88)
print("wrote", OUT, len(panels), "panels")
