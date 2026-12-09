# The continuous world

A seamless world (blob v4, docs/WORLD_STREAMING.md) can be the middle of a much bigger area: tens of km of a real
place you drive and fly across with no border. The baked world is the **core** (full detail: photo ground, textured
buildings, landmarks, life). Every region around it is a **compact record** in the ROM that the base turns into
display lists and collision at run time when the region comes into the windows. Beyond the 5x5 draw window the
**far layer** (pre-baked coarse tiles in a quadtree) draws the land to the horizon.

Code: `tools/fetch_world.mjs` (the area as a grid of scenes), `tools/cworld.mjs` + `web/js/n64/cworld.js` (the
compiler), `base/src/earth64/e64_cworld.{c,h}` (the runtime), hooks in `e64_world.c` (synthesized regions take the
same draw / collision slots as baked ones) and `e64_level.c` (`e64_geo_sky` draws the far layer after the sky;
`e64_stream_stop` unloads it).

## Making one

```
# 1. the area (tiles of ~2.5 km, ~1.25 m/px imagery; cached, a re-run is offline)
node tools/fetch_world.mjs --bbox S,W,N,E --out out/scenes/cw/NAME --jobs 2
# 2. the core: a region-aligned square (k x 81.92 m) with the same centre, e.g. 655.36 m = 8 x 8 regions
node tools/fetch_scene.mjs --bbox ... --out out/scenes/cw/NAME_core --scale real --pixels 4096
node tools/generate.mjs --scene out/scenes/cw/NAME_core --world --open-border --stats-json CORE.stats.json \
     --rom SM64.z64 --out CORE.z64 --bps none
# 3. the continuous world appended to the core ROM
node tools/cworld.mjs --world out/scenes/cw/NAME --core-scene out/scenes/cw/NAME_core --core-rom CORE.z64 \
     --core-stats CORE.stats.json --out OUT.z64
```

(Heavy steps: inside `flock /tmp/earth64-worldgen.lock` and a `systemd-run --user --scope --slice=earth64.slice` unit.)
(cworld.mjs needs more than node's default heap under a 3 GB unit: `node --max-old-space-size=2700 tools/cworld.mjs ...`.)

Known look gap at the core's edge (8 Dec 2026, shots out/worldtest/nyc_cw_border2): the core's ground is the composed
material ground (asphalt with markings, pavers, 0.28 m texels); the outer regions draw the 2x2 CI4 photo (about
0.6 m) with flat-shaded road strips, so at x/z = +-32768 a marked road turns into a plain grey strip (north, south) or
the photo with no visible road (east). Not a seam in the data: the two sides use different ground models. Closing it
needs textured outer roads / a composed ground for the first ring of outer regions.

`--open-border` makes the core without border walls and skirt; the outer regions continue its ground. Their heights
use the core's vertical mapping (`y = (alt - (coreBase + hmin)) * vscale + y0`, level.js stats `y0 / hmin / vscale`).

## ROM format (offsets from the blob's start, big-endian)

`E64World.reserved[0]` = offset of the `E64CWorld` header (0x60 bytes, e64_cworld.h). cworld.mjs also raises
`maxDrawBytes / maxColBytes / maxWindowSurfaces / maxWindowNodes / maxWindowObjects` to cover the synthesized regions,
sets `objectTotal`, `carVariants`, the border to the big grid, `imageSize` to the extension's end, and the header fog
to 999/1000 (the near pass is unfogged: the haze lives in the far layer).

- **Big grid**: `nx x nz` regions (8192 units), region (0, 0)'s min corner at `(x0, z0)`; the core's regions are at
  `(coreI .. coreI + core.nx - 1, coreJ ..)`.
- **Region table**: `E64CRegion[nz][nx]` (8 bytes: u32 rom, u16 size16, u16 objBase); rom 0 = nothing / core.
  The base DMAs single entries (a 64-entry cache).
- **Resident textures** (`res`, 16 KB, kept in RAM): RGBA16 32x32 at k*2048: glass, brick, concrete, plain facades
  (lightness-coded, 0.5 m a texel, tinted by the wall colour), major road, minor road; the tree (32x64) at 6.
- **Region record** (16-aligned): head 0xC0 = u16 flags (1 photo texture, 2 water), nBuild, nRoad, nTree, nObj,
  nWater, buildBytes, roadBytes; s16 h[81] (9x9 heights at 1024-unit steps from the min corner, region units);
  u8 water[8] (cell bits, row z / bit x); s16 waterY; pad. Then:
  - [flags & 1] 4 x (u16 tlut[16], u8 ci4[512]): the 2x2 quadrants' CI4 32x32 photo (31 texel steps per 4096 units).
  - s16 water boxes[nWater][6] (x0 z0 x1 z1 y type, region-local: the collision block's format).
  - E64Object[nObj] (12 bytes; world indices objBase..).
  - buildings, sorted by quadrant then style: u8 n (<= 24), u8 quad<<4|style, u16 wall, u16 roof (RGBA5551),
    s16 baseY, topY, s16 xz[n][2] (region-centre-local, signed area < 0), u8 roofTris[n-2][3], pad to 2.
  - roads: u8 n (<= 8), u8 class (0 major), u8 width/8, u8 flags (1 deck: s16 y[n] follow), s16 xz[n][2].
    Not-deck roads are decals on the ground (+3); decks are bridges (top, underside and collision).
  - trees: s16 x, z, u8 height/16, u8 kind.
- **Bounds** both sides compute the same way (e64_cworld.c `draw_need` / `e64_cw_col`, cworld.js `drawBytes` /
  `colBytes`): draw = 12*24 + 8*gfx + 16*vtx (+2176 with a texture); collision = 16 + ((6nv+3)&~3) + 8nt +
  12 nObj + 12 nWater. A region over the draw budget loses trees, then its smallest buildings, at compile time.
- **Far layer**: `E64FarTile[farCount]` (32 bytes), the `farRoots` roots first; level l's side is
  `farRootSize >> l`, the finest is 8x8 regions. A page is segment-0x0D data: u32 groundDL, u32 boxDL, [finest:
  u32 regionBoxes[64] at `boxes`], the display lists, vertices (tile-centre-local, unit = side/16384), 4 CI4 TLUT +
  texture quadrants. The base picks tiles by screen size (a parent stands in until all its visible children are in
  RAM), streams pages asynchronously into an LRU of fixed blocks (`farCacheKB`), draws them with its own projection
  (units of world/64) and haze (`haze`, `hazeNear`, `hazeFar`) and then clears the z-buffer for the scene. At the
  finest level the box lists of regions the near pass draws are left out.

## Life block (header 0x4C)

Street life for the synthesized regions (web/js/n64/cwlife.js, base e64_life.c `load_cw_block`; the core keeps its
own, blob header 0x94). At `E64CWorld.life` (blob offset, 16-aligned), offsets inside from this head:
- head 0x20: 'E64P', u16 version (1), u16 nx, nz (the big grid), u16 pad, u32 maxBytes (the biggest block expanded,
  a multiple of 16), u32 table (= 0x20), u16 maxPacked (the biggest packed block), u8 people, cars, flags (bit 0 no
  cars), folk, warmth (as E64Life), pad[5].
- table: u32 [nz][nx]: a region's packed block (2-aligned; 0 = none: the core's regions, regions without streets).
- packed block: u8 nPts, nWays, nSpots, pad; s16 pts[nPts][3] (x, z, y region-centre-local); u8 ways[nWays][4] (point
  a, point b, flags, lane (driving) or spread (walking) in units / 8); E64Spot[nSpots] (LF2). After the last block
  `maxPacked + 32` zero bytes (the base reads `maxPacked + 16` from the 16-aligned address before a block).
- The base expands a block into `E64LifeBlockHead + E64Way[] + E64Spot[]` (LF2) in a 3x3 slot like a core block; slot
  buffers are `max(core maxBytes, maxBytes)`. The window runs on the big grid; regions inside the core read the core's
  table. Way ends are exactly shared at junctions (also across regions); a way (<= 80 m) is in the block of the region
  its middle is in.
- Walking: sidewalk middles at half width + 1.75 m on streets (not service lanes, motorways, ramps, decks), split
  where they cross (corners, crosswalks), cut at buildings and water. Driving: centre lines, a lane each way at
  clamp(0.45 half width, 1.3 m, 2.6 m), one way in the middle on one-lane streets (< 4.8 m), none on service lanes;
  decks at their heights. Spots: chat places, pigeons, gulls over open water. docs/knowledge/engineering/life.md.
- Test: `node tests/n64/cwlife_test.mjs`; in game `tests/n64/emu/life_look.py ROM OUT x,z ...` (world units).

## Map block (header 0x50)

The radar and the pause map outside the core (web/js/n64/cwmap.js, base e64_map.c; design and lessons in
docs/knowledge/engineering/minimap.md "The continuous world's map"). `E64CWorld.map` = the block's offset from the blob's
start; all offsets inside are from the block's start, big-endian:

- 0x00 'E64W', u16 version 1, u16 levels; 0x08 u32 tlut (u16[256] RGBA5551); 0x0C f32 metersPerUnit; 0x10 s32 borderX,
  borderZ; 0x18 s32 coreX0, coreZ0, coreX1, coreZ1 (world units); 0x28 u32 tilesBytes; 0x2C u32 zTables (u8
  litLen[285], u8 distLen[28]); 0x30 levels[8] x 20 bytes: f32 upt, minX, minZ (texel 0's centre), u16 nx, nz, u32 index.
  Level 0 is the coarsest; each next one has twice the texels (NYC: 46, 23, 11.5, 5.76 m a texel).
- index: per tile, row-major, 8 bytes: u32 data, u16 bytes, u8 kind (0 raw CI8 1024 bytes, 1 coded, 2 one colour), u8
  colour. Tiles are minimap.js's: CI8 32 x 32, 31 new texels a tile; identical tiles are stored once.
- coded tiles ("E64Z"): LZ77 inside the tile + static canonical Huffman codes shared by the block (<= 11 bits, MSB
  first): litlen 0..255 a texel, 256 + k deflate's length codes; dist 0..7 = 1, 32, 31, 33, 2, 64, 3, 30, 8 + k deflate's
  distance codes up to 1024. As small as per-tile deflate -9 with a ~100-line decoder (SM64's MIO0 managed only 1.4x
  on the same tiles); 2.9x smaller than raw CI8 in the final NYC block.
- RAM: head + TLUT + decode tables ~9 KB and the radar's 40 KB tile cache (main pool, before the page cache); paused, up
  to 128 KB borrowed from the page cache.
- NYC 10 x 9.8 km: 4 levels, 4165 tiles (3655 stored, 494 one-colour), 64 colours, 1.27 MB ROM, 32 s of the compile.

## Skyline (every v4 world)

`E64World.reserved[1]` = offset of the skyline block (web/js/n64/skyline.js, written by blob.js for every v4 world):
'E64S', u16 version, u16 count, u32 hazeNear, u32 hazeFar, u8 haze[4] at 16, u32 size at 0x18; items at 0x20, 16
bytes each (s16 i, j region; s32 cx, cz world units; u32 dl, segment-0x0D offset into the block). It holds each
landmark's far tier (or mid tier) and the tallest buildings (hM >= 30 m, top 160) as prisms, vertices in units of 2
world units around the region centre. Resident in the main pool (<= 72 KB, counted in worldRamUse); drawn in the far
pass for every region the near pass does not draw, so landmarks and the skyline show out to the haze.

## Budgets (measured, NYC 10 x 9.8 km, 7 Dec 2026)

| what | measured |
|---|---|
| world | 122 x 120 regions = 10.0 x 9.8 km, core 8 x 8 (655 m) at (57, 56); 87 126 buildings, 30 780 road pieces |
| ROM | 63 MB (base 9 MB + core image 24.6 MB + extension 28.5 MB); limit 64 MB; core capped at 25 MB (8 Dec: CI8 near ground on every land tile, 0.28 m) |
| records | 16.2 MB (2x2 CI4 photo within 6 regions of the core, one 32x32 CI4 beyond); biggest 4848 B |
| far layer | 5 levels, 325 tiles, 11.2 MB; biggest page 77.7 KB; RAM cache 512 KB |
| window maxima | draw <= 56 832 B, collision <= 12 832 B a region; 9907 surfaces, 30 714 nodes, 50 objects |
| synthesis (mupen) | draw <= 4.3 ms, collision <= 2.9 ms (one region a frame); far pass 0.5 - 3.3 ms |
| synthesis (ares) | draw <= 7.6 ms, collision <= 3.6 ms; far pass 0.6 - 1.5 ms |
| frame rate (ares) | 30.0 fps in all 7 views (core 4 ways, 3 synthesized spots); drive at car speed 30.0 fps mean |
| drives (mupen) | 4.5 km twice + 2.4 km: 0 drops, never without floor, a rebase every ~65 frames |
| skyline | <= 72 KB RAM; 8 - 31 groups drawn in the views above |
| compiler | ~50 s for 10 x 10 km (cworld.mjs, cached area) |
| life block | 1142 KB: 57 603 walking + 24 528 driving ways, 11 035 spots, 9 678 blocks (<= 770 B packed, 1280 B in RAM) |

Tests: `tests/n64/cwmap_test.mjs` (the map block), `tests/world/cw_map_shots.py ROM OUT` (mupen: the radar at far spots, the
pause map), `tests/world/ares_cw_map.py ROM OUT` (ares: the radar's and the pause map's cost), `tests/n64/emu/cworld_drive.py ROM OUT [speed frames dir]` (mupen: floor, drops, synthesis time),
`tests/n64/emu/ares_cw_fps.py ROM` (ares: frame rate of standing views and a drive), `tests/n64/skyline_test.mjs`,
`tests/n64/emu/world_look_abs.py` (shots from far away without recentring).
