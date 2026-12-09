# Characters: Mario, Dario, Trump, Elon

The offline game (the generated ROM) lets the player choose who to play: **Mario** (vanilla: his model comes from the
user's own ROM at patch time, nothing of it is shipped) or one of our own models, **Dario**, **Trump** and **Elon**.
Every character uses Mario's skeleton and Mario's animations, so every move, the cars and the plane work unchanged.

| id | index | name in the HUD | model source |
|---|---|---|---|
| `mario` | 0 | MARIO | the user's ROM (vanilla `mario_geo`) |
| `dario` | 1 | DARIO | `tools/chars/models/dario.mjs` |
| `trump` | 2 | TRUMP | `tools/chars/models/trump.mjs` |
| `elon`  | 3 | ELON  | `tools/chars/models/elon.mjs` |

Who owns what (two branches):
- **CHARSYS** (branch `chars`): this contract, the converter `tools/chars/build.mjs`, the shared modelling kit
  `tools/chars/kit.mjs`, the previews, the base (runtime swap, select screen, HUD icon, save, pause menu, voice), the
  web option, the tests. First real model: `dario.mjs` (a port of the online game's hero).
- **CHARMODELS** (branch `charmodels`): `tools/chars/models/trump.mjs`, `tools/chars/models/elon.mjs`, and later
  improvements to `dario.mjs`. Please touch nothing else without saying so here (append to "Notes between the
  branches" at the end); CHARSYS merges `charmodels` into `chars`.

## The model contract: `tools/chars/models/<id>.mjs`

A model is a plain ES module (Node 22, no dependencies, deterministic: no Math.random without a seed) that exports:

```js
export const meta = {
  id: 'dario',
  name: 'DARIO',            // shown in the select screen and the pause menu: A-Z and space, <= 10 letters
  voice: { pitch: 1.0 },    // unused since the own voice banks (see "The voice"; docs/knowledge/engineering/voices.md)
};
export function build({ lod = 0 } = {}) {   // -> { dls: { <decomp DL name>: Mesh | Mesh[] | null } }
  return { dls: { mario_torso: [sweater, belly], mario_butt: [trousersTop], /* ... */ } };
}
```

`meta.lods: 3` (optional) says build() takes `{ lod }`: 0 = high (Mario's high-poly body: always used while he
stands still, and within 600 units), 1 = medium (600-1600 units while moving: most of the play), 2 = low (beyond
1600). The converter calls build({ lod: 1 }) / build({ lod: 2 }) and uses those meshes for the `mario_medium_poly_*` /
`mario_low_poly_*` lists. Without `lods`, every LOD draws the high-poly meshes. Return the *same* mesh objects for
parts that do not change with the LOD (face decals, glasses): they are emitted once.

### Keys: the decomp's display-list names

Mario's geo (`actors/mario/geo.inc.c` in the decomp, `mario_geo_body`) has 20 animated parts. Each key below is the
name of the display list vanilla draws there. A model supplies a mesh (or a list of meshes) per key.

| part (index) | joint offset from parent (model units) | keys |
|---|---|---|
| root (0) | - | (none) |
| butt (1) | 0,0,0 from root | `mario_butt` (hips, seat, top of the trousers) |
| torso (2) | 68,0,0 from butt | `mario_torso` |
| head (3) | 87,0,0 from torso | `mario_cap_on_eyes_<state>`, `mario_cap_off_eyes_<state>`, `mario_cap_wings` |
| l_shoulder (4) | 67,-10,79 from torso | (none) |
| l_arm (5) | 0,0,0 | `mario_left_arm` |
| l_forearm (6) | 65,0,0 | `mario_left_forearm_shared_dl` |
| l_hand (7) | 60,0,0 | `mario_left_hand_closed` (fist), `mario_left_hand_open` |
| r_shoulder (8) | 68,-10,-79 from torso | (none) |
| r_arm (9) | 0,0,0 | `mario_right_arm` |
| r_forearm (10) | 65,0,0 | `mario_right_forearm_shared_dl` |
| r_hand (11) | 60,0,0 | `mario_right_hand_closed`, `mario_right_hand_open`, `mario_right_hand_peace`, `mario_right_hand_cap` (holding the cap), `mario_right_hand_cap_wings` |
| l_hip (12) | 13,-8,42 from butt | (none) |
| l_thigh (13) | 0,0,0 | `mario_left_thigh` |
| l_leg (14) | 89,0,0 | `mario_left_leg_shared_dl` |
| l_foot (15) | 67,0,0 | `mario_left_foot` |
| r_hip (16) | 13,-8,-42 from butt | (none) |
| r_thigh (17) | 0,0,0 | `mario_right_thigh` |
| r_leg (18) | 89,0,0 | `mario_right_leg_shared_dl` |
| r_foot (19) | 67,0,0 | `mario_right_foot` |

Eye states (`<state>`): `front` (open), `half_closed`, `closed`, `right`, `left`, `up`, `down` (vanilla never shows
these four), `dead` (X eyes when he dies / is dazed). The base's switch picks them exactly as for Mario (blinking:
front, half, closed, half).

**Cap on / cap off** is SM64's own switch: "cap on" is the character's normal look. A character without a cap gives
its hair in `mario_cap_on_*` and may leave `mario_cap_off_*` out (they fall back to the cap-on heads).

**Fallbacks** (the converter applies them; a key that is missing or `undefined` falls back, `null` means "draw nothing"):
- `mario_cap_off_eyes_X` -> `mario_cap_on_eyes_X`
- eyes `right|left|up|down` -> `front`; `dead` -> `closed` -> `front`; `half_closed` -> `closed` -> `front`
- `mario_right_hand_peace`, `mario_right_hand_cap` -> `mario_right_hand_open` -> `mario_right_hand_closed`;
  `mario_left_hand_open` -> `mario_left_hand_closed`
- `mario_cap_wings`, `mario_right_hand_cap_wings` -> nothing (wing cap flight works, there are just no wings)
- the medium / low LODs (`mario_medium_poly_*`, `mario_low_poly_*`, same suffixes) -> the high-poly key. A model may
  give them for speed, it does not have to.
- metal (metal cap) -> generated: the same geometry with Mario's environment-mapped metal texture (read from the
  user's ROM at run time, not shipped); vanish cap -> the same display lists, faded by SM64's own env alpha.

Required keys: `mario_butt`, `mario_torso`, `mario_cap_on_eyes_front`, both arms, forearms, `*_hand_closed`, thighs,
legs, feet. Everything else falls back.

### Mesh

```js
{
  part: 'torso',            // optional check: the part the key belongs to (see the table); the converter warns on a mismatch
  space: 'char',            // 'char' (default): character space, A-pose (below); 'local': the part's own frame
                            // (game units, x along the bone from the joint: handy for hands, see dario.mjs)
  positions: [x, y, z, ...],
  indices: [a, b, c, ...],  // triangles, counter-clockwise seen from outside (back faces are culled)
  color: [r, g, b],         // 0..255 for the whole mesh, or
  colors: [r, g, b, ...],   // per vertex: a triangle takes the colour of its vertices (they should agree; mixed -> mean)
  normals: [x, y, z, ...],  // optional; else computed (smooth within `smooth` degrees, default 60, per colour)
  smooth: 60,
  uvs: [u, v, ...],         // optional with `texture`, 0..1 (wrap allowed)
  texture: { name: 'face', width: 32, height: 32, rgba: Uint8Array },  // optional; <= 32x32; same object = loaded once
}
```

The same mesh object may appear under several keys (a head under all eye states, with a separate small eyes mesh per
state): the converter emits it once and calls it from each key.

### Character space and the A-pose

Model in **character space**: game units (Mario is 154 tall; 1 unit ~ 1 cm), **y up, the character faces +z, its
left hand is +x, the feet stand on y = 0**, in the pose of SM64's `MARIO_ANIM_A_POSE` (frame 0). The converter moves
every mesh into its part's frame with the inverse of that pose. Joint positions in that pose (game units, rounded):

| joint | x, y, z | the bone points (A-pose) |
|---|---|---|
| root / butt (hips) | 0, 47, 0 | butt / torso / head: +y (up) |
| torso (waist) | 0, 64, 0 | |
| head (neck) | 0, 86, 0 | the face looks +z |
| l_arm (shoulder) | 20, 81, -2 | down and out: (0.68, -0.65, -0.34) |
| l_forearm (elbow) | 31, 70, -8 | (0.65, -0.76, 0.02) |
| l_hand (wrist) | 41, 59, -7 | (0.64, -0.65, 0.42) |
| r_arm / r_forearm / r_hand | mirrored: -20,81,-2 / -31,71,-8 / -42,60,-9 | |
| l_thigh (hip) | 11, 51, -2 | down |
| l_leg (knee) | 10, 28, 0 | down |
| l_foot (ankle) | 10, 12, -1 | forward-down (0.01, -0.35, 0.94) |
| r_thigh / r_leg / r_foot | mirrored: -10,51,-2 / -10,28,0 / -10,12,-1 | |

Vanilla Mario's head top is at y ~ 154, his hands are big (fist ~ 25 units across), his feet long (~ 40). A new
character may have other proportions inside the parts, but the joints are fixed (the animations move them): a longer
arm than Mario's leaves a gap, a shorter one overlaps. **Rigid parts**: every vertex belongs to one part; joints are
hidden SM64-style by overlapping, rounded ends (a sleeve over the elbow ball, a trouser leg over the knee).

`tools/chars/mario_ref.mjs` (dev only: it reads the decomp from `$E64_DECOMP`, never ship its output) has the
skeleton, the animation loader and `pose(anim, frame)` for previews.

### Look rules (hard rules)

- SM64 era: low poly, Gouraud shading from vertex normals under SM64's light (`Lights1`: the base lights each colour
  like Mario's materials, ambient = half the colour), **no textures for shading, no modern effects**. Colours are
  materials: keep each part to a few flat colours (<= 8 distinct per key; each colour change costs two commands).
- Faces: eyes, brows, mouth, glasses as small geometry (decals lifted ~0.3 units off the head) or one small texture
  (<= 32x32, CI4 or RGBA16) on the face.
- Our own geometry only. No Nintendo art, no traced Mario meshes.

### Budgets (per character)

- High-poly set (one of each key, the head with one eye state): aim for <= 1300 triangles (Mario: 935; Dario
  v1: ~1500). Medium <= 900, low <= 600. Each extra eye state should be a small mesh, not another head.
- All of the character's data (vertices, display lists, lights, textures, the HUD icon) <= 72 KB (`build.mjs`
  prints it): it is loaded into one buffer of the main pool while that character plays (the select screen holds
  all three).
- Vertices are 16 bytes; the converter batches <= 32 per load (F3DEX2's cache).

### Checking a model

```sh
node tools/chars/build.mjs dario            # validate + convert: prints triangles / bytes per key, warnings
node tools/chars/preview.mjs dario out/chars/preview_dario.png   # software previews: A-pose, idle, run, jump, punch, face
node tools/chars/preview.mjs mario ...      # the same views of vanilla Mario from the decomp (local comparison only)
```

The in-game contact sheets come from the emulator: `tests/chars/sheet.py` -> `out/chars/sheet_<id>.png`.
The thumb check: `node tests/chars/hands_test.mjs` compares every hand list (closed, open, peace, cap; left and right)
with vanilla Mario's in the hand bone's frame and fails when a thumb is on the wrong side (score corr(x, y) + side *
corr(y, z): Mario's lists all > 0; in the A-pose the bone's -y is forwards, the thumb's side with the palms towards
the body). `node tools/chars/hands_sheet.mjs` draws the hand close-ups next to Mario (local only: Mario's lists).
The shoe check: `node tests/chars/shoes_test.mjs` fails when a sole reads as a detached plate: the sole (the shoe's lowest colour) may stick out of the upper's outline by at most 3 % + 1 unit, its top
ring must lie on the upper (gap <= 1.5) and it must stand on the ground. `shoe2()` (modelkit/body.mjs) builds one closed
shoe: a dome upper whose widest ring meets the sole, a sole wall with a slight flare and a flat tread.
`FEET=1 tests/chars/sheet.py ROM id` takes the in-game foot close-ups; `FEET=1 node tools/chars/hands_sheet.mjs` the
software ones (local only).

## Sources for the models

- **Dario**: after the hero of a companion web game (a procedural mesh; `DARIO`: chubby, big head, dense dark-brown curls, thin dark rectangular glasses,
  warm smile, light stubble, navy crew-neck sweater over a pale-blue collar, dark chinos, white sneakers). The N64 port here is `tools/chars/models/dario.mjs` on the shared
  kit `tools/chars/kit.mjs`.
- **Trump**, **Elon**: CHARMODELS (caricatures, SM64 style).

## The runtime (base)

Code: `base/src/earth64/e64_chars.{c,h}` (engine segment), the generated data `e64_chardata_{dario,trump,elon,stage,
font}.c` + `e64_charmap.h` (from `tools/chars/build.mjs`; the font from `tools/hud_fonts/build_hud_fonts.py`), patches
`levels__intro__script.c`, `src__game__ingame_menu.c`, `src__game__level_update.c`, `src__game__save_file.c`,
`src__game__hud.c`, `src__audio__external.c`, `sm64.ld`. After changing a model: `node tools/chars/build.mjs` (all),
then rebuild the base (`flock /tmp/earth64-base.lock base/build.sh`) and commit `web/base/`.

**The data.** `build.mjs` turns each model's `build()` into C: one Gfx list per Mario list name of `e64_charmap.h`
(`E64_CHAR_NDL` = 122 names in the decomp's `mario_geo` order: every LOD, cap/hand/eye variant, normal and metal; a
name the model doesn't give falls back as described under "Keys"), vertices with baked Gouraud normals, 32x32 RGBA16
eye textures, the 32x32 and 16x16 HUD heads, `struct E64CharData` (name, voice pitch x 1000, `normal[]`, `metal[]`,
`icon`, `icon16`). The metal lists are the same triangles with Mario's metal material (`gE64MetalMat`, copied at run
time from `mario_metal_butt` in the user's ROM up to its first `G_DL`: nothing of Mario is in our ROM). All of it is linked
into one ROM segment `e64chars` at virtual 0x06000000 (`sm64.ld` patch): the select stage, the select font, then
Dario, Trump, Elon, each bracketed by `_e64Char<X>Start/End` symbols.

**In a level: one character in RAM.** `e64_set_mario_pos` calls `e64_char_level_load()` before the page cache is
sized: Mario = nothing to do (his own lists, no buffer). Otherwise the character's slice of `e64chars` (~35-38 KB) is
DMAed into a main-pool buffer and segment 6 is pointed at `buffer - (sliceStart - segmentStart)`, so the segmented
pointers inside the data resolve. Then Mario's own loaded graph (`gLoadedGraphNodes[MODEL_MARIO]`) is walked once:
every display-list node (animated parts 0x019, display lists 0x01B, translation-rotation 0x015) is recorded as
(offset from the root in words, list index, metal flag: under the cap-effect switch's children >= 2) in
`sE64CharRec` (544 nodes); its pointer is replaced with the character's list. The animations, the switches (caps,
hands, eyes, LODs), every move, the car and the plane stay Mario's. The buffer comes out of the page cache, not the
level pool: the pool before the cache is the same for every character (4,603,280 bytes free on stephansplatz), the
cache is ~37 KB smaller (Mario 4,067,104; Dario 4,029,360; Trump 4,028,736; Elon 4,031,728).

**The select screen** (`e64_char_select_script`, a level script of its own, run from the intro script after the logo
and after a game over -> logo): loads Mario's group 0 + `mario_geo` (the user's ROM), the whole `e64chars` segment
(`LOAD_RAW` 6), the stage list (a round platform, SM64 vertex lighting), four static `GraphNodeObject`s sharing
Mario's geo. Generated nodes between them re-patch the shared graph for each one (Mario, Dario, Trump, Elon left to
right) and set his body state (eyes, hands). Idle animation for all, the chosen one waves (or peace sign) on A with
"Here we go". The camera eases to the cursor; left/right (stick or D-pad) moves, A picks, the name in the HUD font
(Fredoka Bold, `E64F_EXT2`, loaded with the screen). Select pool ~33 KB, freed when the level loads. At power-on the
screen starts on the saved character (or the generator's starting one); with no input for 240 frames it starts the
game on it (so demos and tests without a pad still boot into the map).

**The save.** `gSaveBuffer.menuData[0].filler[0]` = character + 1 (0 = never chosen: the generator's starting
character). Written on A. **The generator's starting character**: blob header word `0xFC` (headers of version 3+;
`tools/generate.mjs --character dario|trump|elon`, the web page's "Character" option, default Mario); it only picks
where the cursor starts until the player chooses.

**The pause menu**: the game's own panel (Z in the big map) gets a CHARACTER line (the last: line 4, or 5 when the
CALL A PLANE line is there). It remembers the spot (position, or the world coordinates in the continuous world), yaw,
lives, coins and health and goes to the select screen without the logo (B there goes back with no change); the level
then starts at the remembered spot. In the car or the plane the line is dimmed and refused with a note ("GET OUT
FIRST"); START closes the panel on it with nothing done. The panel's lines come from one table
(`e64_pause_lines` in ingame_menu.c) that both the drawing and the choosing read, so a line's action keys on what the
line is, never on its number (A-010: a fixed "line 4 = CALL A PLANE" called a jet when the car's panel closed on its
line 4, CHARACTER). `tests/base/test_pause.py` picks every line in every state (foot, car, jet, water, air).

**The HUD head**: the lives counter and the camera HUD use `e64_char_icon()` (32x32 / 16x16 RGBA16 from the data);
Mario keeps his own glyph.

**The voice**: Mario keeps his own. Dario, Trump and Elon each have their own voice bank: 36 short lines, one per
slot of Mario's voice (a grunt on the jumps, "Tremendous!" / "To Mars!" / "Exponential!" on the triple jump, "Yeah...
okay!" as Elon's here-we-go, "Sad! Very sad." as Trump's death). They are impressions made by design (a TTS voice
designed from a text description of the vocal traits, then DSP), never a clone of a real voice. The bank loads into an
8 KB buffer when the character is picked, outside the audio heap. `e64_char_filter_sound` remaps each vanilla voice
id to the character's slot (0x40 + slot) and drops the Mario-only lines: the "It's-a me, Mario!" coin -> a plain
coin; "Okey dokey", "Hello" and "Press start to play" stay silent. How it is made, the research per voice, and the
engine side: docs/knowledge/engineering/voices.md. `meta.voice.pitch` is no longer used (it pitched Mario's
samples before the own banks).

**Tests**: `tests/base/test_chars.py` (the select screen, each character's lists in the graph, RAM, moves, the save
across a power cycle, pause CHARACTER back to the spot), `tests/n64/emu/chars_rom.py` (a generated ROM with another
starting character), `tests/n64/emu/chars_play.py` (one character on a generated map: idle, walk, run, jump, triple
and long jump, punch, ledge grab, swim, the car, the frame rate, shots).

## Notes between the branches

- 2026-12-07 CHARSYS: contract v1 written. The kit (`tools/chars/kit.mjs`) and the preview tool follow within the
  next hour; until then a model can be written against the contract above and checked with `build.mjs` once it lands.
- 2026-12-07 CHARMODELS: Dario, Trump and Elon are in `tools/chars/models/{dario,trump,elon}.mjs`. The CHARMODELS `dario.mjs`
  replaced the v1 from `079f593` when `chars` was merged into `charmodels`; keep this one when merging `charmodels`. The models are
  built with a separate kit, `tools/chars/modelkit/` (bind pose, primitives, eye patches, hair shells; previews and the
  joint-gap check live in `modelkit/preview/sheet.mjs`), not with `tools/chars/kit.mjs`. Each model exports `meta`,
  `build()` (the contract: high-poly keys only, `space: 'local'`, no `lods`) and `character()` (the kit object, for
  the previews). Eye textures are 32x32 (superseded below: they are decals now, `combine: 'decal'`).
  Only `eyes_front`, `half_closed`, `closed` and `dead` are given; the rest fall back. Budget: Dario 1099, Trump 1091, Elon ~950 triangles, 33-37 KB each.
- 2026-12-07 CHARMODELS (after merging `e289418`): in-game check done (`tests/chars/sheet.py` -> out/chars/sheet_<id>.png,
  a CHARMODELS script; `test_chars.py` passes except "a character's buffer comes out of the page cache only" (cacheSize 0 in
  the base test map), a CHARSYS item). Two CHARMODELS fixes touch CHARSYS files and are kept when merging:
  (1) the meshes were 4x too big (exported in decomp units; the contract is game units) - fixed in the modelkit, no change
  to the converter; (2) `tools/chars/build.mjs` now honours `texture.combine: 'decal'` (a LERP combiner: texel over
  the lit material by texel alpha, alpha from ENVIRONMENT) and `tools/chars/preview.mjs` draws it the same way. The
  eyes need it: a white patch with an opaque modulated texture shows a darker square in strong light (the shade
  clamps at 1). `web/base/` is not committed on this branch (rebuild it from the CHARSYS tree). Final counts: Dario 1099, Trump 1099,
  Elon 946 triangles; 34-37 KB each.

- 2026-12-07 CHARMODELS (quality pass): all three reworked (concept sheets steered
  the likeness): Elon swept tufted top, longer square-jawed face, heavy brows, smirk; Trump golden wave with strands
  and highlights, side hair combed back in one volume, open friendly eyes, pursed mouth, suit lapels and shoulders;
  Dario round glasses with a square rim section (read from the side), deeper curls with light / mid / dark, warmer face
  with cheeks. All: bigger eyes, clear nose and mouth, ears with an inner bowl, mitts with a thumb, shoes with soles,
  collars and hems. `meta.lods: 3` on all three. Default-pose triangles lod 0 / 1 / 2: Dario 1681 / 1497 / 1071,
  Trump 1549 / 1321 / 986, Elon 1443 / 1251 / 916; bytes in RAM 72 / 70 / 64 KB (all LODs, test_chars <= 80 KB).
  Kit changes for everyone: `blob()` mirrors its quad diagonals on the -x half (symmetric models come out symmetric),
  `hairShell2` / `hairTufts` in body.mjs. Checked on a generated hallstatt (water + ledges) with `chars_play.py`
  (swim, ledge grab, jumps, car, fps) for all three; gap check over all of Mario's animations max 6 px a view.
- 2026-12-07 CHARMODELS (likeness pass): Trump's hair rebuilt as a tall swoop above a visible forehead (no brim),
  a slanted wave rising to his left, lighter top; narrower friendly eyes, fuller jowls, the tie past the belt (its tip
  on the hips part). Elon: broader longer face, square chin, M-shaped receding hairline with a front quiff, short
  sides, wide lopsided grin, softer brows. Dario: bigger, looser curls. Default-pose triangles lod 0: Dario 1681,
  Trump 1471, Elon 1389; RAM 72 / 67 / 63 KB. `hairShell2` has an `offset(d)` option (non-radial volume).
- 2026-12-08 CHARMODELS (release fix): new hands for all three (capsule thumb and fingers, three-finger open mitt,
  chunky peace V; every hand state), Trump's tie tip no longer stands off the hips. RAM per character: Dario 76 KB,
  Trump 72 KB, Elon 67 KB (<= 80 KB).
