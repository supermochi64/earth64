# Playable characters: the runtime (lessons)

The contract and how it works: `docs/CHARACTERS.md` ("The runtime"). The models: `character-models.md`. This page is
what we learned the hard way building the swap, the select screen and their tests (December 2026).

## The swap

- **Patch Mario's loaded graph, don't load a second geo.** Every switch (caps, hands, eyes, LOD, metal), every
  animation and every move keeps working because only the `displayList` pointers (offset 0x14 in the 0x015 / 0x019 /
  0x01B nodes) change. Record the nodes once per graph root (the root moves between levels: re-record when
  `gLoadedGraphNodes[MODEL_MARIO]` changes) and keep Mario's own pointers so you can put him back.
- **The metal lists are the children >= 2 of the cap-effect switch** (`geo_switch_mario_cap_effect`); the order of the
  display-list nodes in a depth-first walk matches the decomp's `mario_geo` names, which is what `e64_charmap.h`
  lists. Two names in comments of `mario_geo` (`mario_left_forearm`, `mario_right_forearm`) are not real lists: a
  name list scraped from the geo file must be checked against the symbols.
- **Mario's graph has 544 list nodes** (all LODs and variants). A fixed record of 512 overflowed silently; it is 1600
  now, packed (u16 slot + u16 index), 6.4 KB of bss.
- **Test symbols must be unique.** A static `sRec` in e64_chars.c and another file's `sRec` gave the harness the wrong
  address (it takes the first ELF symbol of a name). Name everything a test reads `sE64Char*`.
- **One character in RAM, from the page cache.** The segment buffer is allocated in `e64_set_mario_pos` *before* the
  page cache is sized, so it only shrinks the cache (~37 KB), never the level pool. The select screen loads all three
  (+ stage + font) with `LOAD_RAW`, which is fine there: no map is loaded.
- **Segment 6 trick.** The data is linked at 0x06000000 with all three characters in one segment; to load one, DMA
  its slice and set segment 6 to `buffer - (sliceStart - segmentStart)`. No relocation needed.

## Units

- The modelkit exports `space: 'local'` in model units (decomp units, 4 x game units) already. The converter first
  multiplied by 4 again: the characters were four times Mario's size. 'local' = model units, 'char' = game units x 4.

## The select screen

- **Its own level script** (intro script -> logo -> select -> `e64_start_game`) is simpler than overlaying the map.
  Static `GraphNodeObject`s share one `mario_geo`; generated nodes between them re-patch the shared graph so each
  draws as its own character. Shadows of static objects read uninitialised state: skip them.
- **The camera**: a level without SM64's camera has `gCurrentArea->camera` NULL and the area's camera node
  dereferences it; a geo function sets its own `struct Camera` before the camera node runs.
- **`gAreaUpdateCounter`** must be bumped by the screen's update or the animations of static objects freeze.
- **Fonts above 64 KB break.** The HUD font bank stores u16 offsets: a 54 KB select font plus the rest wrapped and the
  'y' of "Play" was garbage. `build_hud_fonts.py` asserts a bank <= 64 KB now; cap height 34 keeps the select font
  at 54.5 KB.
- **Tests and demos boot without a pad.** Every old test expected the map after the logo. The screen starts the game
  on the saved character after 240 frames without input (only at power-on, not from the pause menu); the test
  libraries also press A on it (`pass_select`).

## The blob header

- The starting character is word `0xFC` of the blob header, which only exists in headers of version 3+ (the v2 header
  ends at 0x80). The web encoder forces v3 when a character other than Mario is chosen; the base checks the version
  before reading it (an old blob reads its first data word as a character otherwise).

## The voice

- `play_sound` (and `stop_sound`) is the one place every voice line goes through: filter there. Mario-only lines
  are dropped; the rest are remapped to the character's own slot (0x40 + slot).
- Each character has its own voice bank, loaded on demand by the audio thread into its own buffer, never the audio
  heap. The old approach, Mario's samples at a pitch, is gone. All of it is in voices.md.

## Play tests

- The harness counts VIs: SM64 reads the pad once per game frame (2 VIs), so press for >= 2 VIs. Long jump: run 40
  VIs (forward speed > 10), Z for one frame (the crouch slide), then Z + A. (0x2000 in the mupen pad word is L, not Z;
  Z is 0x20.)
- A test that presses A on the select screen must let go once the screen took it (`confirmed`): an A still held
  in the map is no jump (test_sound's "Mario's jump still sounds" failed on that), and the select screen only takes
  a fresh press (a game over during a held A does not pick for you).
- Pressing B next to a parked car gets in instead of punching: punch where nothing is near (the spawn).
- Measured 2026-12-07: mupen64plus HLE (`mupen_fps.py`, stephansplatz, 8 views) 30.0 mean / 30.0 min for all four;
  `chars_play.py` 30 at the spawn in four directions on stephansplatz, manhattan_midtown and hallstatt for all four.
  ares (`ares_fps.py`, stephansplatz, 4 views): Mario 29.9 mean / 29.8 min, Bario 29.8 / 29.4 (measured before the last model pass;
  ~1100 triangles a character).
