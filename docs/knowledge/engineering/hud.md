# The HUD kit and the driving HUD

`base/src/earth64/e64_hud.c` / `.h` (Dec 2026): Earth 64's own HUD drawing, after the Shoggoth World hack's HUD kit
(hudkit.c there), cut down and made cheap. It draws:

- **the speedometer** (bottom right, the radar's mirror image: centre (281.5, 201), glass radius 23 -- 35 before the
  compact HUD of 2026-12-08): tinted glass, a
  bezel lit from the top left, a 270° track that lights cyan → green → yellow → orange → red up to the speed with a
  soft bloom and a bright tip (red while braking), a dim red zone past the car's top speed, ticks every 10 km/h (lit
  as the speed passes them), five shift lights for the revs through the gear, the figures in the counters' TITLE style
  (Fredoka Bold, below), "km/h",
  and the gear (R / N / 1 / 2 / 3, as car_effects shifts at 32 and 62 units a frame) in a badge in the dial's gap with
  a flash on each shift. The shown speed eases (0.32 a frame). It fades in and pops up (scale 0.82 → 1) as Mario sits
  down, fades out as he gets out.
- **the prompts** (bottom centre, on the bottom edge: y 213-228, cap 6.6 px): a drawn N64 button cap (B green, Z grey, A blue, C yellow, Start red; rim,
  domed face, glint) and a Fredoka word: "B Get in" at a door, "Z Get out" just after getting in and whenever the car
  stands still ~1 s. They fade in and out.
- **the counters** (lives, coins top left, stars top right, the red coins' row; the Shoggoth hack's compact HUD,
  below), replacing the stock colourful HUD font. hud.c: `if (!e64_hud_counters(flags)) { stock counters }`.
- **the power meter** (the Shoggoth World hack's, below), drawn by the kit in place of the stock textures.
- the camera icon (Lakitu / the head + C arrows) is gone from the HUD for good (Dec 2026): hud.c no longer calls `render_hud_camera_status`; test_hud.py fails if a `camera` box ever shows. The camera modes (R, pause CAMERA) still work.

`e64_car.c e64_car_hud()` only fills a `struct E64DriveHud` (speed, gear, revs, braking, prompt) and calls
`e64_hud_drive()`.

## Rules the look follows

- No dark boxes or plates behind text: contrast comes from an outline hugging each glyph and a drop shadow. A tinted
  glass dial is fine.
- Real fonts, never the stock SM64 HUD font.
- No texture rectangles for pictures: the plugins sample texrects at 320×240. Everything is triangles at a quarter
  pixel (vertices in 1/4 px under a pushed 0.25 modelview scale), so it is sharp at mupen's 1280×960 and in
  GLideN64, and still smooth at 320×240.
  The radar's blips and N broke this rule until 2026-12-09 (an atlas of texrects: 4 x 4 blocks at 1280×960, a
  visibly pixelated N); now they are the kit's `hud_map_icon` (minimap.md "Sharp icons"), and test_map.py fails on
  any texrect or point filter in the radar's display list.

## Fonts

`tools/hud_fonts/build_hud_fonts.py` renders Fredoka Bold (and Kanit for what is left of it; OFL, `tools/hud_fonts/OFL.txt`) into
`base/src/earth64/e64_hudfont.inc.h` (generated, ~39 KB of the main segment): IA8 glyphs, I = the fill, A = the glyph
grown by 3 texels (the outline), so an outlined letter is one quad: colour = lerp(env = outline, shade = fill, I).
Cap heights ≈ 1 texel per screen pixel at 1280×960 (NUM 36, SMALL 20, UI 30; since 2026-12-08 NUM, SMALL and the
plane's PSMALL are Fredoka Bold, NUM with tabular figures: every figure the advance of the widest, as hudkit does).
Each glyph row carries its ink width (`iw`): the boxes the tests read hug the ink, not the 8-texel padding. Character sets are kept minimal
(the main segment must stay < 1 MB): add a character to the font's string and re-run when the HUD needs it.
Always load a glyph as IA8 (GLideN64 caches a texture by address: the same texels read as I8 elsewhere come back
wrong).

**Fonts from other code (Dec 2026, the plane).** The main segment has no room for more glyphs, so a feature brings its
own: `build_hud_fonts.py` also writes `e64_planefont.inc.h` (PUI = Fredoka for the plane's prompts and "STALL", PSMALL
= Kanit for the compass letters and the "m"), included by `e64_plane.c` in the engine segment, and registered at
level start with `hud_font_register(E64F_EXT0 / EXT1, &font)`; `hud_text` takes those ids like the built-in ones.
`E64DriveHud.promptFont` picks the prompt's font, `.plane` / `.dialKmh` turn the dial into the plane's (no gear
badge, the LEDs show the throttle, 300 km/h scale). The prompt cache keys on the label's pointer, not the font: give
each label its own string.

## Cost (the lesson): never build geometry per frame

The city frame is ~30 ms of CPU, so every millisecond counts. In ares a vertex built on the CPU costs ~5 µs (the
memory traffic of writing it and its commands into the display list arena, not the maths). The first version built
everything each frame: dial ~7–9 ms, counters 2.4 ms → 20 fps. Now:

- What never changes is recorded once into a display list of its own and replayed (`hud_rec_begin/end/play`: the
  commands go into the frame's list as usual and are then copied out, vertices into a static buffer, written back
  from the D-cache): the dial's glass/bezel/track/ticks/unit, each lit shift light.
- What changes rarely is recorded when it changes, **ping-pong** into the list the last frame did not use (the RSP may
  still be reading the other): the counters (keyed by lives/coins/stars), the prompt (once fully faded in).
- What moves uses static vertices built once: the speed arc and its bloom (48 steps; a frame loads the first n
  steps' vertices and only builds the last partial quad), the lit ticks. Each figure of the speed in each place
  (6 places × 10 figures × shadow/letter) and each gear letter is a little recorded list, made the first time it
  shows.
- Fades go through the prim colour's alpha (shapes: shade α × prim α; letters: texel α × prim α), and the pop by a
  matrix, so recorded parts fade and scale too. A text's shadow takes its alpha from its vertices, so text with a
  shadow is drawn live while fading (≈ 10 frames).

Result (ares, Manhattan mid5, 8 views): dial + prompt at 100 km/h ≈ 0.4 ms, counters ≈ 0.04 ms (replay), the radar
for comparison ≈ 1.0–1.2 ms; 30 fps everywhere (mean 30.0, min 29.5; the old base 29.9 / 29.4).
Measure: `gE64HudTicks` (dial + prompt), `gE64HudCountTicks` (counters) in osGetCount ticks (46.875 MHz);
`gE64HudDemo = 1` (+2: with the Z prompt) shows the dial at `gE64HudDemoKmh` without a car (tests, ares).

## The layout: the Shoggoth hack's compact grid (tests/base/test_hud.py)

The goal (2026-12-08): the HUD elements aligned like the Shoggoth hack's so they take up less space, the Shoggoth
font for the HUD text and the same look, a smaller minimap, smaller instruments when driving and flying, everything
neatly aligned with no overlaps. The hack's `src/game/shoggoth/hud_compact.c` + `hudkit.c` (sm64-master, branch shoggoth) are ported as
they are; the vehicles' instruments follow the same grid.

**The grid** (e64_hud.h; screen pixels of the 320 x 240 picture):

| line | value | on it |
|---|---|---|
| left edge | x 14 (`HUD_LEFT_X`) | the lives' head, the coin, the first red coin (its outline 1 px out, as in the hack), the radar's frame |
| right edge | x 306 (`HUD_RIGHT_X`; the figures' outline ends at 308) | the stars' count, the weapon row, the speedometer's glass shadow |
| row 1 | y 12 (`HUD_ROW_1`, a 12 px cell) | lives (left), stars (right); the jet's compass ribbon between them (x 122-198) |
| row 2 | y 26 (`HUD_ROW_2`) | coins (left), the weapon: icon + shells (right) |
| row 3 | y 40 (`HUD_ROW_3`) | the red coins' row (once the first is found: one disc per red coin, 10.5 px apart) |
| top centre | x 140 (the hack's) | the power meter (box x 118-162, y 10-63 at rest; drops lower when hit) |
| bottom edge | y 228 (`HUD_BOTTOM_Y`) | the radar (box 14-73 x 181-228), the speedometer (255-308 x 176-228), the prompts (y 213-228, centred) |
| bottom right, over the dial | x 244-296, y 146-176 | the jet: attitude ball (r 11), altitude figures left of it, the throttle bar left of the dial |
| centre | y 146 | STALL (cap 8) |
| bottom centre | y 196-227 | the temple's boss plate; its text box y 172-226 (never both at once) |

Sizes against the old layout: the radar 92 x 74 → 59 x 47 (half sizes 26 x 20, frame 2, its icons at 0.72), the dial
76 → 53 px, the cap of a prompt 10 → 6.6, the attitude ball r 17 → 11, the counters' cell 17 → 12 px.

**The counters** (`e64_hud_counters`): a 12 px cell; the icon in a 0.95-cell box, then "x" and the count in **TITLE**
(hudkit's: Fredoka Bold at 0.70 of the cell, fill white → E8ECF8 top to bottom, outline 0A1430, soft shadow 0.8 px
down, tabular figures), pen = x + 0.95 cell. The coin and the star are hudkit's `hk_coin` / `hk_star` (radial gold
disc with a rim and a slot; a five-point star with a bevel), recorded once each about (0, 0) and replayed under a
translation (`icon_at`; ~150-230 vertices each would cost ~1 ms a frame to build). Earth 64 keeps its painted heads,
at the hack's slot size (ink ~12 px). The red row: hudkit's red coin for the found, a dark slot for the rest; the
number of slots is the level's red coins (the hidden red-coin star's trigger counter starts at 8 - count).

**The fades** (hud_compact.c's, exactly): moving (any action but standing still, or the vehicle moving) hides every
counter; standing still 1.5 s (45 frames) or the pause brings all of them in; a counter whose value changed shows on
its own for 3 s (90 frames) even while running; each fade takes 8 frames. The weapon row (e64_weapons.c) fades with
them but stays while a weapon other than the fists is out. `gE64HudAll` says "all shown" (the weapon row reads it);
`gE64HudForce` 1 / 2 pins them all on / off (tests, sheets).

**The cost**: the steady look is one composite list (lives + coins + stars + reds, keyed by the values and what is
shown) recorded ping-pong and replayed; while a counter fades it is drawn live (a text's shadow fades by its
vertices). Static RAM 2026-12-08: the composite 2 x (480 Gfx + 136 Vtx), the four icons 4 x (130 Gfx + 240 Vtx), 12
translation matrices x 2, the recorded boxes' ring 160 -- the pool is 11.5 KB smaller than master's (4835072 vs
4846592 bytes), the fonts 8.9 KB smaller (NUM 17.4 KB, SMALL 5.2 KB, PSMALL 3.1 KB). Measured uses (999 coins, the
car, the jet): composite 346 / 112, coin 106 / 228, star 51 / 146.

**The weapon row** (e64_weapons.c `e64_weapons_hud`): the weapon's painted icon at the glyph box's height, right on
the right edge in row 2, the shotgun's shells as "x8" in TITLE to its left (red below 2), the whole row sliding when
the weapon changes; none in a vehicle; drawn live (it changes too often to record).

**The vehicles**: the speedometer's figures and gear in TITLE; the jet's ribbon in the top row between the counters
(drops under the power meter while it shows, 3 px of air: `gE64PowerMeterBottom`; in the cockpit it slides right),
the attitude ball over the dial (2 px of air), the altitude in TITLE left of the ball, the throttle bar left of the
dial, STALL small at the centre. The cockpit keeps its full-width panel (background in the test).

**The test** (`tests/base/test_hud.py`): every element registers its screen box each frame (`gE64HudBoxes`, e64_hud.h:
the kit's elements from the vertices they really emit, ink-tight -- `hud_box_begin` / `hud_box_end`; a recorded list
remembers its box for the replays, the raw coordinates, not those of a pop-in scale -- the others say theirs with
`hud_box_add`: the radar with its shadow, the power meter, the ribbon's scissor, the boss plate, the text box).
It first checks the fades (standing: all in; running: none; a coin while running: the coins alone; a weapon out while
running: its row alone), then forces every counter on (the worst case) and walks the states (on foot, each weapon,
counts 0 / 9 / 10 / 99 / 100 / 999, hurt, a hit, by the car, driving, driving hurt, the pause map and panel, the plane
chase and cockpit with and without the meter, the game over, the select screen, another character). It fails when
two elements have less than **2 px of air** (the counters' own stack: 1 px, the hack's rows are 14 px apart for a
13 px head), anything leaves the safe area (x 12-308, y 8-232), a shared edge or row is off by more than **1 px**
(the shotgun with 1 shell gets 2: a right-aligned count ending in a 1 ends 2 px short of one ending in a 0, tabular
ink), the radar or the instruments grow past their compact sizes. test_temple.py applies the same 2 px rule to the
fights (the boss plate, the text box, the meter, the counters). test_map.py knows the radar's new centre (42, 203),
half sizes 26 x 20 and blip margin 4.5. test_glyphs.py checks hud_title_text's literals in NUM and the figures each
font must have. A new HUD element must get a box, or the tests cannot see it.

**Pause CHARACTER** in the car or the plane is dimmed; A on it buzzes and says GET OUT FIRST.

**The review sheet**: `tests/base/hud_states.sh` (3 emulators at once; `E64_PAR=1`: one at a time) runs `hud_states.py` (the
states: stand, run, coin, red, weapon_run, weapon_stand, hit, hurt, car_prompt, car_stand, drive, fly, fly_idle, with
their boxes in boxes.json) on the new base in GLideN64 / Glide64mk2 at 1280x960 and the native 320x240, on the old
base, and `shoggoth_hud_states.py` on the Shoggoth hack (Tokyo, the red coins' act; ROM + ELF in out/base/shog), then
`hud_states_compose.py` makes `out/tests/hud_states/1_shoggoth_vs_earth64.jpg` (side by side + the top rows 1:1),
`2_old_vs_new.jpg`, `3_plugins.jpg`, `4_grid.jpg` (the boxes and the grid lines over the shots).

Lessons:
- A box from the padded glyph quads overstated text by 2 px each side; the ink width per glyph (`iw`) fixed it. Align
  by ink in tests, by the pen in code (as the hack does).
- A list recorded while popping in (scale 0.82) remembered a shrunken box; record the raw coordinates, transform at
  replay.
- Recorded lists cannot point at the frame's own memory (alloc_display_list): a translation inside a recorded
  composite comes from a static pool.
- The hidden red-coin star's counter does not start at 0: slots = 8 - its start value, found = value - start.

## The Shoggoth look: lives heads, power meter, coins (2026-12-08)

Sharper HUD elements for the life counter (Mario's head and the other heads) and for the power meter that pops up
in the middle, after the Shoggoth World hack (sm64-master, branch
shoggoth) is the same author's own, so its art and code are ported as they are.

- **Lives heads**: one glossy 63 x 63 RGBA32 picture per character (2 x 2 tiles of 32 sharing a seam row/column,
  `hud_picture_tiles`), the ink the star's height (12-13 px in the compact grid; 17 before), its left edge on the
  left margin, no shadow (the hack's).
  Mario's is Shoggoth's head (`tools/shoggoth/hud_icon_art/mario_head.png` there); Dario's, Trump's and Elon's were
  painted with two references, Shoggoth's head (the style) and a 512 px render of the character's in-game
  head (`tools/chars/preview.mjs` posed at yaw 35: the likeness), generated offline (two variants each);
  `build_heads.py` keys them (real alpha, or flat green keyed like Shoggoth's), drops specks (largest
  blob only), scales on premultiplied colour, grows Shoggoth's 2-texel dark outline and bleeds the edge colour into
  the clear texels. The four heads live in the ROM (segment `e64icons`, `e64_chardata_hudheads.c`, 64 KB); only the
  current character's 16 KB are in RAM (`sHeadBuf`, DMA'd when he changes). The old 32 x 32 / 16 x 16 RGBA16 icons in
  the characters' data (`e64_char_icon`) are no longer drawn by the HUD.
- **Power meter** (`e64_hud_power`, called by hud.c `render_dl_power_meter`; SM64's pop-in, drop and slide still move
  it): Shoggoth's `hk_power_meter` -- gold bezel lit from the top left with a notch per wedge, eight wedges lit from the
  centre out in the stock colours (blue 7-8, green 5-6, yellow 3-4, red 1-2), the spent ones the same hue dark, seams,
  a sheen, a small gold pin, POWER (Fredoka, the UI font got E O P R W), a red pulse round it at 1-2. **No heart**
  (dropped in Shoggoth too). ~420 vertices would cost ~2 ms a frame to build, so it is three recorded lists
  replayed under a translation matrix (`hud_shift`): back and front once, the pie per wedge count (ping-pong); only
  the pulse is built live. It registers its own box (HB_POWER) and `gE64PowerMeterBottom`. The stock meter's
  textures are gone from common1 (`actors__common1.c.patch`: 24 KB of the pool).
- **Coins** (the Shoggoth hack's nicer normal and red coins): Shoggoth's 3D turn,
  i.e. Kaze Emanuar's 16 pre-rendered 64 x 64 IA8 frames from Peach's Fury (credited in README.md; copied byte-exact
  from Shoggoth's `actors/coin/coin_turn_*.ia8.png` into `base/tools/coins/`), played in order, one a frame,
  unmirrored, tinted by the prim colour (yellow FFCC00, red FF4040, blue 6080FF), G_LIGHTING cleared before the
  vertices (Shoggoth's lesson: else the colours wash out). Shoggoth keeps all 16 frames resident (64 KB); here they
  stay in the ROM (`e64_chardata_coins.c`, segment `e64icons`) and **every coin shows the same frame**, DMA'd into a
  ring of three 4 KB buffers (`e64_coin.c`): this frame's, the one the RDP may still read from the last frame, and the
  next one fetched asynchronously (osPiStartDma) while the frame is built. Every coin geo (yellow / red / blue, with
  and without a shadow) is one `GEO_ASM(colour, geo_e64_coin)` (`actors__coin__geo.inc.c.patch`), so every spawn
  (map, world, loot, red-coin stars, the temple's foes) gets it. The frame follows `gAreaUpdateCounter` (still in the
  pause). The stock coin textures stay (the course-complete screen draws them).
- **Coin colour** (on the v1 sheet the red looked washed out, salmon pink, the yellow lemony): the frames are bright grey metal
  (face texels 196-237 of 255), so Shoggoth's tint (TEXEL0 x PRIM + grey SHADE) comes out pastel, in Shoggoth too.
  Now `build_coins.py` squares the intensity at build time (contrast: the bevel and star show) and the draw maps the
  texel onto a ramp, ENV (shadow) -> PRIM (lit): yellow FFD830 / 582400, red FF3020 / 480004, blue 80A8FF / 000850;
  env back to white after. The same equation in **both** combiner cycles. Two traps found on the way (each plugin
  showed one): a 2-cycle combine squaring TEXEL0 in the RDP drew **white** coins in Glide64mk2 (no such combine in
  its table); a pass-through second cycle (0,0,0,COMBINED) drew **no** coins in GLideN64 (it reads cycle 2 in 1-cycle
  mode). Rule: for custom combines, set both cycles alike and check every plugin before showing anyone.
- Coins sheet: `tests/base/coins_sheets.sh` (3 runs at once, `E64_PAR=1`: one; `gE64CoinForce` pins every coin to one frame),
  then `tests/base/coins_sheet_compose.py out/tests/coins SHOGGOTH_SHOTS sm64-master/actors/coin OUT.jpg` (source
  frames vs Shoggoth vs Earth 64 for all 16 frames, both plugins, native). The frame shots 1-15 are framed wider than
  frame 0 (two crop box sets). coins_v2 is the accepted version (2026-12-08).
- Sheet (that review): `tests/base/hud_sheets.sh` then `tests/base/hud_sheet_compose.py out/tests/hud_sheet SHEET.jpg`;
  for the compact HUD see `hud_states.sh` above. test_hud.py checks the head's size and line, the loaded head, the
  meter's box and cost (< 0.3 ms replayed), the pulse's box, the coins' shared frame.
