# The radar (minimap) and the pause screen's big map

Code: `web/js/n64/minimap.js` (the map painted at generation time), `base/src/earth64/e64_map.c` (the radar every frame,
the pause map), hooks in `base/patches/src__game__hud.c.patch` (`e64_map_hud()` after the car's HUD) and
`src__game__ingame_menu.c.patch` (the pause screen), the page-cache loan in `e64_level.c` (`e64_cache_borrow`). Tools:
`tools/mapimage.mjs` (the map of a scene as PNGs, no level build: ~5 s, for the look loop), `tests/world/map_shots.py`
(in-game shots, mupen GLideN64 / Glide64; the world suite's optional step `map`), `tests/world/ares_map.py` (ares
pictures + costs), `tests/base/test_map.py` (emulator test).

## What the player gets

- **Radar**, bottom left (compact since 2026-12-08, to take less space:
  centre 42,203, 52 x 40 px inside a 2 px frame, corners r 4.5, its box with the soft shadow x 14-73, y 181-228 on
  the HUD grid's left and bottom edges, hud.md; was centre 65,185, 84 x 64 inside 3 px; the blips at 0.72 of their
  old size, the arrow 0.6, the N kept inside the frame; same range, so ~177 units a pixel standing, and the same
  RAM: the recorded lists' buffers are unchanged and use less): the map turns with the camera
  (the camera's view is up, like GTA) or stays north up (R on the pause map toggles it); Mario a white arrow in the
  middle pointing where he (or his car) faces; an "N" badge on the frame where north is; blips: power stars (gold,
  collected ones grey; a pointer past the star when it is beyond the range, clamped to the edge along its true direction;
  a small up / down chevron when it is > 450 units above / below Mario), red coins, the drivable cars near by, the
  marker. The range is 4600 units half-width standing, easing out to 9800 at car speed (Mario's speed over ~0.5 s).
- **Pause map**: START opens it (instead of the old panel): full screen, header with the map's name and "★ n of m"
  (collected / stars in the map), footer with the controls, a legend, a scale bar (a round length in m / km), a compass, a
  cursor in the middle. Stick pans, C up / C down zoom (whole map x1, x2, x4, x8; it opens at x2 on Mario), A places a
  marker at the cursor (A on it removes it), B back to Mario, R radar mode, **Z the game's own pause panel** (CONTINUE /
  EXIT COURSE / camera, over the dimmed map; Z back), START back to the game. The marker shows on the radar and clears
  (with a chime) when Mario gets within 350 units. Street names (the biggest named streets, local script, text.js) from x2.

## The map image (minimap.js)

Painted from the scene and ground.js's material raster (`model.ground`, `model.scene` -- level.js exposes both), never the
photo: a dark slate theme (the blips and the light roads pop, it reads over the bright 3D world).
- ground: a class per texel (the most common material of its 4x4 / 3x3 samples), specks below ~6 of 25 texels taken by
  their neighbours (5 x 5 majority), class colours bilinear between texel centres -- calm areas, no photo noise. In towns
  (`region.urban`) dirt / scrub / rock / field patches become plain ground (they are leftovers between buildings).
- hill shading from the scene's own heights (`scene.ground.heights`, not `P.height`: that one has the lake beds dug in and
  shaded a ring round every pond), light from the north-west, only where the slope is > 6 % (DEM bumps in a flat city
  are noise), x0.7..1.18.
- water: deep blue, a lighter band within ~2 texels of the shore and a bright shore line (chamfer distance at the
  supersampled resolution).
- trees (`G.trees`) as soft dark dots; roads as ribbons: all casings first, then all fills (junctions merge), bridges
  after with a drop shadow; class colours and minimum widths in texels (motorway amber 3.0, primary cream 2.7, secondary
  2.4, tertiary 2.1, residential 1.8, service 1.3, pedestrian 1.5 with a thin casing, paths a dashed light line <= 1.1);
  railways (if any) a light line on a dark one.
- buildings: a drop shadow to the south-east (offset grows with the height), the block lighter when taller (worship
  buildings warm), a dark 0.3-texel edge; the level's border a thin light line; outside it a void colour.
- painted supersampled (level 0 at 4x4, level 1 at 3x3) and box-filtered; one palette for both levels: RGB555 histogram ->
  median cut to 256 + 3 k-means passes (a 300 m place has 180-400 distinct RGB555 colours).

Formats (FORMAT_NOTES M1): CI8 tiles of 32 x 32 texels, 31 new texels per tile (the shared edge texel means bilinear
filtering never sees a seam, the tiles clamp), 1 KB each. Level 0: the longer side in 8 tiles (248 texels: 1.21 m per
texel on a 300 m place, 121 units at 1:1 scale) in the RAM part, <= 64 KB + the 512-byte TLUT; level 1: twice the
texels, <= 256 KB, in the ROM. Labels: IA8 strips (white letters on a dark halo, 12 px em), <= 18, the most important
roads first (class, then length), anchored at the middle of the longest stretch. Generation: ~0.6-1 s per place.

## The fine level (big levels, worlds; 2026-12-07)

The radar showed ~110 units per pixel while Mario stands (R_WALK 4600 over RAD_HW 42 px; ~177 over the compact 26). In a world level 0 has ~300-480
units per texel: the radar magnified it 3-4x into blurry blocks, and the pause map at its last zoom step showed level 1
at ~5 px a texel. So when level 1 is coarser than 1.3 x 105 units, buildMap paints a **third level at 105 units per
texel** (2x2 supersampled, same palette; Manhattan mid 24 x 24 tiles = 576 KB ROM, +2 s generation) after the label
strips in ROM, map version 2 (FORMAT_NOTES M3).

- **Tile caches** (e64_map.c `struct TCache`): the radar's 40 tiles (40 KB, main pool before the page cache,
  `e64_map_cache_alloc`), the pause map's 112 tiles borrowed with level 1. `tc_get` reads a tile with one 1 KB
  `dma_read` within a per-frame budget (radar 6, pause 24), LRU, and never overwrites a slot used this frame or the last
  (SM64 builds frame N+1 while the RDP may still draw frame N's list). Prefetch: the ring just outside the radar.
- **Level choice**: the finest level whose texel is >= ~2/3 of a radar pixel (with hysteresis): fine on foot, level 1
  (from the cache, ROM) at car speed, level 0 otherwise. Tiles not in yet: level 0 is drawn under them for that frame
  (`radarMissing` counts those frames: 2 at boot, 0 while gliding across borders at 80 units a frame).
- Pause: zoomed past 1.25 px per level-1 texel the fine level is drawn, level 1 under missing tiles.
- **Paths on a fine level**: the dashed footway line (dash 2.2 texels) became stipple along every sidewalk at 1 m a
  texel: at < 4 m per dash it is a soft solid line (alpha 0.5).
- Cost: ares Manhattan mid 8 views 30.1 mean / 29.8 min fps (29.9 / 29.8 before). `tools/mapimage.mjs --world` previews
  the fine level (`l2mid.png`); tests/world/map_shots.py now has `pause_zoom_max` and reads radarLevel / tileLoads.

## The continuous world's map (2026-12-07)

A continuous world (docs/CONTINUOUS_WORLD.md) is 10 x 10 km around a 655 m core; the core's map covers only the core,
so outside it the radar was blank and the pause map a small square in the void. `web/js/n64/cwmap.js` (called by
tools/cworld.mjs, header 0x50) paints a map of the whole big grid in the same look from the fetched tiles' scenes
(water polygons + waterways, landcover parks / forest / pitches, plazas, roads by class, buildings, trees, hill shading
from the sampler's heights on the 1024-unit grid, the world border as void + edge line). Format: CONTINUOUS_WORLD.md
"Map block".

- **Levels**: a pyramid from 576 units a texel (5.76 m) up to >= 4096 (NYC 7x7, 14x14, 28x28, 56x56 tiles). Painted in
  blocks of 8 x 8 tiles with a 14-texel margin (the shore's distance field, shadows and wide strokes cross block edges
  without seams), supersampled 3x3 (4x4 for the coarse levels). Generalized by scale: roads from secondary up on the
  coarsest, from tertiary / residential on the next, all but paths on the finest; minimum widths x0.45..0.9.
- **Building edges and shadows only below 4 m a texel**: at 5-6 m a texel they made every block a speckle of dark
  edges, which the radar's 3-4x bilinear magnification turned into noise (and they cost 25 % of the ROM).
- **64 colours** (one TLUT for all levels): next to 256 nothing visible changes, the coded tiles get ~20 % smaller.
- **Size is the constraint**: Manhattan at 5 m a texel is ~3.8 M texels of real detail. MIO0 (SM64's decompress) got
  only 1.4x, per-tile deflate -9 ~2.1x (its dynamic tables cost ~15 % of a 1 KB tile). The block's own codec (E64Z:
  LZ77 inside a tile, static Huffman tables shared by all tiles, special distances 32 / 31 / 33 / 64 for the row above)
  matches deflate with a ~100-line decoder. Budget points measured (all levels, NYC): finest 512 / 64 colours 1.51 MB,
  576 1.27 MB (chosen), 640 1.06 MB; with building edges at 512 / 256 colours 2.26 MB.
- **Base** (e64_map.c): `cw_map_init` (from `e64_map_cache_alloc`) reads the head, the TLUT and builds two 2^11-entry
  decode tables (8 KB); the radar's 40-tile cache is shared with the core's fine level. A tile load = one 16-byte DMA
  for its index entry + one for the data + `z_decode` + `osWritebackDCache` (the RDP reads RAM); one-colour tiles are
  filled by the CPU. A coded load counts 2 of the frame's budget (radar 6, pause 24).
- **Drawing**: the continuous map first (its TLUT), then the core's tiles cut to the core's rectangle inset by one texel
  (the core map's border texels are void + edge line: cut, the continuous map shows there) with the core's TLUT. The
  radar skips the continuous map while its view is all inside the core; outside the core its range is 7000 / 12000
  units (walk / car) instead of 4600 / 9800 (less magnification of the coarser map). Missing tiles: the next coarser
  level is drawn under them. The pause map gets 6-8 zoom steps (whole area .. about the core's old x8, opening near the
  core's old x2) and the level with about a texel a pixel; the core's map is drawn once its texel is >= 0.5 px, its
  street names only then.
- **The page cache of a continuous world is small** (~390 KB in NYC after the map's ~50 KB): `e64_cache_borrow` needs
  size + 256 KB, so the core's level 1 (~280 KB) never fits there (it did not before either: `detailLoaded` -1). The
  pause map then borrows only a continuous-map tile cache (128 tiles, down to 48 if less fits); the core shows level 0.
- **Costs** (ares, NYC, 3 street spots outside the core): radar 0.54-0.59 ms CPU (`hudTicks`; the core's spawn 0.60),
  game CPU +0.5 ms, 29.9-30.1 fps radar on and off; pause map 5.2 ms (opening) / 6.9 ms (whole area) CPU, 30 fps.
- Tests: `tests/n64/cwmap_test.mjs` (codec round trip, layout, every tile decodes, colours), `tests/world/cw_map_shots.py`
  (mupen: radar at far spots + pause map zooms; exit 1 if the map block never draws), `tests/world/ares_cw_map.py`.
- Seen in the data: the NYC area has a ~1.4 x 1.6 km patch east of the East River (world x ~250k..390k, z ~30k..190k)
  with no roads or buildings in the fetched scene; the map shows plain ground there.

## The radar (e64_map.c)

- Drawn in the HUD's orthographic view with a 1/4 scale in the modelview: vertices in quarter pixels (the RDP's own
  precision), so the turning map never jitters. Textured quads (one per tile, CI8 + TLUT, bilinear, `G_CC_DECALRGB`,
  `G_RM_OPA_SURF`), cut to the radar's rectangle by **the RDP scissor** (`gDPSetScissor`, restored to SM64's after);
  the frame drawn over it is what rounds the corners (its inner rounded rectangle covers the scissor's square corners: the
  frame must be at least 0.414 x the corner radius wide).
- The fixed parts (soft shadow, void, inner darkening, frame, its light outer line) are recorded once into static display
  lists (b_flush writes into static vertex arrays while recording; `osWritebackDCache` after).
- Blips, Mario's arrow and the N are the HUD kit's vector icons (e64_hud.c `hud_map_icon`, below "Sharp icons"): the
  N in the counters' TITLE style, the rest recorded once and replayed under a matrix. (They were texture rectangles
  from a 64 x 16 RGBA32 atlas until 2026-12-09: "crisp" only at 320 x 240.)
- Objects are scanned every 4th frame from `gObjectPool` (bhvStar / bhvStarSpawnCoordinates (a transparent-star model =
  collected), bhvHiddenRedCoinStar counts towards the total, bhvRedCoin, bhvE64Car minus the one Mario drives).
- `gE64Map` (e64.h) is the state the tests read: radar frames, mode, range, the first star's blip on screen, the pause page,
  view, zoom, the marker, `hudTicks` / `pauseTicks` (CPU time, osGetCount), `hidden` (bit 0 off; bits 1.. leave parts out
  for cost attribution), `testPress` / `testStick` (ares has no pad over GDB: buttons pressed through the game's own
  controllers; the game never sets them).

## Sharp icons (2026-12-09)

Some elements of the minimap were very pixelated, the N for north most of all; all of them had to look sharper.
The blips, the marker, the chevrons and the N badge were **texture rectangles** from
a 64 x 16 atlas painted at the radar's size: GLideN64 and Glide64mk2 sample a texrect at the N64's 320 x 240 and blow
it up, so at 1280 x 960 each was a mosaic of 4 x 4 blocks (the N a 9 px grey coin with a 3.6 px blocky
"N"). The map tiles (filtered triangles), the arrow and the frame (triangles) were already drawn at the output
resolution.

- **Icons** (`hud_map_icon(id, x, y, k, ux, uy)`, `enum E64MapIcon` in e64_hud.h): the counters' look -- a soft shadow
  down-right, a dark outline (0A1430 / the coin's and star's own dark), lit from the top left, a glint. The star is
  hk_star's faceted star (3.5 px, the collected one grey and 0.82x), the red coin hk_coin_kind's (2 px + outline,
  12-gons; 0.66x when it sits on the edge beyond the range), the car a blue rounded body with windscreen and rear
  window turned the way the car faces (it was an upright box), the marker a lit magenta diamond with a white heart,
  Mario's arrow a dart with its left half lit and the right in shade (+ a shadow replayed 0.35 / 0.5 px down-right,
  so it stays down-right while the arrow turns), the chevrons white with an outline, the pointer past a far star a
  gold wedge under the star turned outwards.
- **Recorded once, replayed**: all nine are recorded at the first use at MI_REC = 4 x the radar's size about (0, 0)
  into one pool (155 commands, 306 vertices: `gE64MapIconUse`, bit 31 = one did not fit) and replayed with a matrix
  that turns (the icon's up -> (ux, uy) on screen), scales by k / 4 and moves: a replay is one `guMtxF2L` + 3
  commands of CPU (the atlas was made because building the blips' triangles every frame cost ~0.8 ms in ares; a
  replay builds none). The 4x recording gives the vertices 1/16 px precision: exact at
  1280 x 960. The pause map replays the same icons at 1.5x (the legend 1.15-1.4x).
- **The N**: `hud_text(E64F_SMALL, .., "N", &gHudTitle)` -- Fredoka Bold, white with the glyph's own outline and the
  soft shadow, cap 5.8 px, no plate (hud.md: no dark plates behind text), drawn *under* the blips; when a star blip
  sits where the N would be (the star north beyond the range, the usual case north up) the N slides along the edge
  out from under it (`n_clear`, 8.6 px apart). The pause map's compass N is the same letter (cap 7).
- **The frame**: its inner edge (over the map) gets a 0.35 px alpha ramp: no stair steps round the rounded corners at
  1280 x 960. The rest of the frame was already triangles with a soft outer line.
- **Order**: the static under-list, the tiles, the static over-list in the radar's own states (`st_*`), then
  `st_end()` and the kit's `hud_begin()` .. `hud_end()` for the N, the blips and the arrow (the kit pushes its own
  1/4 matrix: never nest the two).
- **Test**: test_map.py walks the radar's commands of the last frame (`gE64Map.dlStart` / `dlEnd`, following the lists
  they call) and fails on any texture rectangle or `G_TF_POINT`; it also checks the icon pool. test_glyphs.py knows
  e64_map.c (the N must be in SMALL).
- Cost: RAM the pool 6.4 KB - the atlas 4 KB (main pool 4,825,088 -> 4,824,320 bytes: 768 bytes); ROM 1.5 KB smaller
  (the atlas painter's code is gone).
- Not changed: the pause map's street names are still 1:1 IA8 texrects (point sampled: blocky at 1280 x 960), and
  its words are SM64's menu font.
- Review sheet: `tests/base/map_states.sh` (old base in out/base/old) -> out/tests/map_states/
  `1_old_vs_new.jpg` (1:1 GLideN64 / Glide64mk2 / native 2x), `2_zoom3x.jpg`, `3_pause.jpg`.

## The pause map

- `ingame_menu.c` `render_pause_screen`: OPENING calls `e64_pause_open()`; the COURSE state calls `e64_pause_map()`
  first: `E64_PAUSE_MAP` = only the map (break), `E64_PAUSE_MENU` = the vanilla panel drawn over it (the vanilla
  `shade_screen()` dims the map), `E64_PAUSE_RESUME` = START. The vanilla close path calls `e64_pause_close()`.
- While paused the world's chunks are not drawn (`e64_geo_chunks` returns nothing: the map covers the screen); after 5
  frames nothing in flight reads the page cache, so level 1 + the labels are DMA'd (one `dma_read`, ~256 KB) into the top
  of the cache: `e64_cache_borrow` drains the stream thread, drops the pages in that range and shrinks the cache;
  `e64_cache_return` on unpause (and the level's (re)load resets it). Zoomed in (> 1.25 px per level-0 texel) the big map
  draws level 1. Tiles are clipped to the screen on the CPU (axis-aligned: s / t adjusted), labels are 1:1 texrects
  (point sampled), greedy without overlaps.
- Text is SM64's menu font (`print_generic_string`), with the dialog charset's own symbols: ★ 0xFA, [A] 0x54, [B] 0x55,
  [C] 0x56, [Z] 0x57, [R] 0x58, ▲ 0x50, ▼ 0x51 (the slash 0xD0 draws nothing in the US font: "0 of 2").

## Costs (ares, Tokyo, the spawn's street view, measured 2026-11-30)

| | RSP ms | CPU ms (game thread) |
|---|---|---|
| radar off | 24.2 | 25.1 |
| radar on | 25.4 (+1.2) | 26.0 (+0.8; `hudTicks` 0.83 ms: tiles 0.42, the rest blips / arrow / scan) |
| pause map (x2, level 1) | 15.2 | 21.2 (`pauseTicks` ~8-10 ms: no world drawn) |

World suite (full tier, `E64_HUD=1`: tests/world/ares_prof.py keeps the HUD and the radar on at every camera; `E64_RADAR=0`
turns the radar off for A/B): Tokyo, Paris Opéra, Manhattan, Amsterdam, Zermatt, Mumbai, Rio Rocinha, Iowa -- all 7 cameras
30.0 fps in ares (min 29.9), mupen 30/30. Before the rounded rectangle the round CPU-clipped radar dropped Tokyo's street1,
roof and overview to 20 fps (CPU 35-37 ms).

After merging sky v2 + water (2026-11-30): the same 8 places 29.1-30.5 fps per camera in ares (sub-30 readings are the
measurement under load: RSP <= 29.5, CPU <= 31 ms); Manhattan A/B (radar on / off): street2 RSP 29.2 / 28.5, CPU 27.8 /
27.0; overview RSP 25.4 / 24.4, CPU 30.6 / 29.8 (29.9 / 30.1 fps). One Tokyo play_test part segfaulted (mupen, rc -11)
once; the rerun passed.

RAM: the RAM part +~66 KB (struct + TLUT + level 0), static: the icon pool 6.4 KB (e64_hud.c; was the atlas, 4 KB), frame
display lists ~6 KB, code ~14 KB. While
paused the page cache lends ~256-300 KB. ROM: + ~260-300 KB per level (level 1 + labels).

## Gotchas met

- **A round radar clipped on the CPU was too slow in ares**: Sutherland-Hodgman of each edge tile against a 48-gon cost
  ~11 ms (!) a frame at first (libm sqrtf per plane, `%` in the loop), 0.7 ms after a 20-gon with precomputed normals and
  only the planes near each outside corner -- still ~1.5 ms in all with the vertex-drawn rings and blips. The VR4300 in
  ares is slow at float-heavy C: per-frame float work must be tiny. The rounded rectangle + scissor + static frame +
  icon texrects brought the radar to ~0.8 ms.
- `disc()` once wrote 49 vertices into the 32-vertex batch: the game hung in GLideN64 on the first map frame (memory
  overwritten). Every primitive must fit a batch (fans of <= 24 segments).
- Bright palette in the radar looked like an IA16 TLUT at first: it was just Tokyo's skyscrapers (light = tall).
- Python: `x & 0x1FF == 0x178` is `x & (0x1FF == 0x178)`; `e64lib.play_mode` reads `sCurrPlayMode` (an s16) as a u8:
  always 0 (use `h.s16("sCurrPlayMode")`: 2 = paused).
- The menus' scissor starts at y 8 (BORDER_HEIGHT), and TVs crop more: the big map's words sit inside the title-safe area (x 20 .. 300, y 20 .. 216; header band to y 36, footer from y 200).
- The test blob (make_test_blob.py) is version 3 now (24-byte chunks, the 0x100 header) so the base tests have a map.

## Emulators

GLideN64, Glide64mk2 (mupen64plus) and ares all draw the radar and the pause map the same (out/look/minimap/: tokyo_gliden64,
tokyo_glide64, tokyo_ares). Nothing relies on framebuffer reads, depth tricks, LOD or unusual combiners: CI8 + TLUT
bilinear triangles, shaded XLU triangles (the kit's combine: shade x prim alpha, the same in both cycles), the kit's
IA8 glyphs, the scissor; on the pause map IA8 label texrects at 1:1. **Texture rectangles look right only at
320 x 240**: the plugins sample them at the N64's resolution, so anything small that must look sharp at 1280 x 960 is
triangles (hud.md's rule; it bit the radar's atlas, 2026-12-09).
