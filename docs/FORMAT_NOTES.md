
## B (geodata) -> C: SCENE details and fixtures

**Fixture scenes** (written by `node tools/fetch_scene.mjs`, load with
`import { loadScene } from '../web/js/platform_node.js'; const scene = await loadScene('out/scenes/<name>')`):
- `out/scenes/stephansplatz` - Vienna old town, 320 x 256 m, dense, cathedral with many building:parts (spire 138 m)
- `out/scenes/manhattan_midtown` - Rockefeller Center block, 355 x 355 m, towers up to ~260 m
- `out/scenes/hallstatt` - hilly lakeside village, 400 x 400 m, relief ~240 m, 400 trees, lake
- `out/scenes/hamburg_speicherstadt` - harbour / canals, 400 x 400 m, water areas
Files: `scene.json` (everything except the two arrays), `heights.bin` (Float32 LE, (gw+1)*(gh+1)),
`ground.png` (RGBA, north up, exactly the bbox). Downloads are cached in out/cache, so re-running is offline.

**Winding.** Outer rings are CCW seen from above (north up, x right, z down on screen). Numerically
`signedArea = 0.5 * sum(x_i*z_{i+1} - x_{i+1}*z_i) < 0` for outlines, `> 0` for holes. Rings are open
(last != first). Walking an outline a -> b, the outside is on the right; outward wall normal = (-dz, 0, dx)
normalised with (dx, dz) = b - a. Helpers: `web/js/geo/polygon.js` (signedArea, makeOuter, makeHole).

**Heights grid.** Vertex (c, r) is at x = -w/2 + c*w/gw, z = -h/2 + r*h/gh, index r*(gw+1)+c. Min height = 0.
`HeightGrid.sample()` in elevation.js interpolates on triangles split along the NW-SE diagonal
((c,r)-(c+1,r+1)); if C splits quads the same way, spawn/car y and building bases match the mesh exactly.
Cell size = max(2 m, side/128). C may decimate.

**Buildings (additive fields).** `base` = lowest ground along the outline minus 0.25 m (walls start here, so
they never float on slopes); `height` = metres from `base` to the very top (roof ridge included);
`roofHeight` = part of `height` that is roof (0 for flat); `roofShape` = OSM roof:shape ("flat", "gabled",
"hipped", ...; "hipped" is guessed when only roof:height is tagged); `minHeight` = metres above `base` where
the walls start (building:part min_height / canopies `building=roof`; 0 normally) - a solid block from `base`
is an acceptable simplification; `groundMean` = flattened ground height inside the footprint; `heightSource`
("osm-height" | "osm-levels" | "default"), `kind`, `name`. Overlapping parts are normal (tower on podium).
Ground vertices inside a footprint are flattened to `groundMean`.

**Roads (additive).** `drivable` (car roads), `bridge` (ground under bridges is NOT flattened), `layer`, `name`.
Tunnels / building passages are dropped. Roads are already visible in the ground image; the heights grid is
flattened across each road's width and smoothed along it.

**Water.** `level` = surface height (m, same frame as heights); the ground under water is dug 1.5 m below
`level`. Roof pools / covered basins are excluded. Sea coastline is not generated yet (scene.meta.notes says so).

**Yaw.** `spawn.yaw` and `carSpots[].yaw` are radians in SM64's convention: facing (sin yaw, cos yaw) in (x, z),
so yaw 0 faces +z (south). Convert with `Math.round(yaw * 0x10000 / (2 * Math.PI)) & 0xFFFF`.
`spawn.y` / `carSpots[].y` = ground height there (m). `spawn.source` says how it was found.

**Extra top-level fields.** `plazas` (pedestrian areas, used for the spawn), `meta` (imagery zoom / source,
elevation, OSM stats, attribution strings, `notes` for the user). C can ignore them.

**generateRom opts from the page:** `{ name, music (SEQ id from web/js/n64/music.js, 0 = the Earth 64 theme), cars (bool), coins (bool: coins + star), env: { name, music } }`
(`env` duplicates name/music because web/js/n64/index.js reads `opts.env`; `coins` is not consumed by C yet).
The page sets `scene.metersPerUnit` from the user's scale choice and empties `carSpots` when cars are off.
onProgress may be called with `{ fraction, message }` (preferred), `(fraction, message)` or a string.
`stats.warnings` (array of strings) is shown to the user if present.

## C (level compiler) notes
- C1 E64Chunk is **20 bytes** (the listed fields: 6 x s16, u8, u8, u16, u32 -> 20; ARCHITECTURE.md says 16).
  C writes exactly `struct E64Chunk` of base/src/earth64/e64.h (u32 displayList at offset 16).
- C2 Display-list state: every chunk DL sets its whole state (geometry mode, cycle type, render mode of its
  layer, combiner, texture filter/persp, TLUT, fog) and ends by restoring what SM64's own DLs expect:
  G_CC_SHADE, geometry ZBUFFER|SHADE|SHADING_SMOOTH|CULL_BACK|LIGHTING, 1-cycle, the layer's 1-cycle render
  mode (G_RM_AA_ZB_OPA_SURF / TEX_EDGE / XLU_SURF), TLUT none, texture off. Fog: when the header fog colour
  alpha is non-zero the chunk DLs draw with G_FOG + 2-cycle G_RM_FOG_SHADE_A and gSPFogPosition(fogNear,
  fogFar) themselves (the base only needs the clear colour from sky[]). Vertex colours, no lighting.
- C3 Collision data: COL_INIT, vertices, surface groups (type 0 default + SURFACE_DEATH_PLANE 0x0A at
  header.deathY), COL_TRI_STOP, then **COL_WATER_BOX_INIT (0x44) with the same boxes as header.waterBoxes**
  (<= 20, ids 0..19), COL_END. So the stock load_area_terrain() sets the water up; the header copy is for
  anything else the base wants. Invisible border walls (facing inward) close the level at +-halfExtent.
- C4 Objects: C emits types 1,2,3,4,6 and always one 7 (E64_OBJ_RED_COIN_STAR, star index 1) with exactly 8 red coins (without a 7 the base put the red coin star marker over the spawn, right on Mario).
  Object y = the floor height + offset (coins +40..60, star +160 above a roof); cars at floor height.
- C5 (for B) web/js/geo/scene_io.js roundDeep() also rounds metersPerUnit (0.01333 -> 0.013): harmless to C
  (it uses the value in the file consistently) but changes the level scale by 2.5 %; probably exclude it.

## A (base ROM) notes
- A1 `web/base/base.json` has the real limits (from base/limits.json, measured on the emulator): the blob and
  the collision share one RAM budget: `totalSize + 48*surfaceCount + 8*cellNodes <= ramBudget` (4.85 MB;
  cellNodes = sum over triangles of the 1024-unit cells their x/z ranges touch, +-50 units). maxBlobSize
  3.6 MB and maxSurfaces 30000 are each safe with a moderate other one. Over budget the base does not crash:
  it drops triangles from the collision (and falls back to a plain plane when the blob itself does not fit).
- A2 E64Chunk is 20 bytes (as C1 says; e64.h is the reference). Every layer 0-7 is drawn (the master
  list's render mode of that layer is set before each chunk DL; a DL may override it, as C2 does). The base
  also puts gDPSetFogColor(header fog) + gSPFogPosition(fogNear, fogFar) in front of each layer's chunk list,
  so chunk DLs may skip their own fog commands (C2's are harmless). Frustum: fov 45, near 100, far 32000.
- A3 Object types: 1 car (param & 7 = paint: 0 red, 1 blue, 2 yellow, 3 green, 4 white, 5 black, 6 orange,
  7 purple; y is snapped to the floor under it), 2 yellow coin, 3 red coin (max 8, its star index = param of
  the 7 if present, else of the first red coin), 4 power star (param = star index 0..6), 5 blue coin (worth 5),
  6 1-up, 7 red-coin star position (param = star index; without it the star appears 400 above the spawn).
  Up to ~200 objects (the game's object pool is 240 incl. Mario and effects).
- A4 Water: the header's waterBoxes become the game's water regions (box type 1 = toxic gas); C3's
  COL_WATER_BOX copy in the collision is harmless (same boxes). deathY: Mario below it dies (on top of C's
  SURFACE_DEATH_PLANE, which vanilla handles too).
- A5 Flow: power on -> the EARTH 64 logo with the map's name under it (START skips it) -> the map with save file A,
  no input needed (no Mario head, no file select; docs/knowledge/engineering/boot-and-logo.md) (LEVEL_BOB slot, course 1: the pause menu shows header.name as the
  course name and "FIND THE POWER STARS"); a star (saved to EEPROM at once), a death (falls in from 600
  above the spawn, minus a life) and EXIT COURSE all reload the map at the spawn (spin arrival from 600 above);
  a game over goes through the logo back into the map with 4 lives.
- A6 A ROM without a blob (the bare base) boots into a built-in 8000x8000 plane ("NO MAP IN THIS ROM").
- C6 (for B) water levels: hamburg_speicherstadt's canal polygons have level 7.08 / 6.62 m (DEM street height), so
  the canal surface floats ~0.7 m over the street at the spawn. C now lowers any water level that is not at least
  0.25 m below the 3rd percentile (water cannot stand above dry land next to it) of the ground just outside its outline (other water excluded) or above any non-bridge road point within 8 m of it, and logs it, but
  a level from the connected river / sea (1.5 m there) would be right. C also digs every lake bed down to
  ~650 units under the level (sloped from the shore) so Mario can swim; B's 1.5 m dig is fine as it is.
- C7 Bridges: C builds a deck for every `bridge` road (not steps): the photo on top (ground tile textures),
  collision floors, at least 1.2 m over the water under it, +4 units over the ground at its ends; no railings.
- C8 Star: the power star goes on the highest roof Mario can reach (jumps <= 450 units from the ground or from a
  roof within 260 units, chained), red coins on other reachable roofs / lake beds / open ground. The tallest
  roofs of real cities (towers, spires) are usually not reachable, so they do not get the star.

## G (ground / environment) notes
- G1 **Shared light: `web/js/n64/light.js`.** `const L = makeLight(scene)` (level.js makes one per level and puts it in
  the model as `model.light`). `L.sun` = unit vector towards the sun (x east, y up, z south; golden hour: 38 degrees up
  in the south-west, north-west in the southern hemisphere); `L.shade(normal, { ao, shadow })` -> [r, g, b]
  multipliers 0..1 (warm key + cool sky ambient; flat ground in the sun = ~[1.0, 0.96, 0.90], in shadow ~[0.56, 0.59,
  0.68]); `L.shadowOffset(h)` -> [dx, dz] where a point h above the ground casts its shadow; `L.sky`, `L.fog`.
  Buildings should light walls/roofs with `L.shade` so walls and the baked ground shadows agree (buildings.js still
  has its own SUN constant: please switch to `model.light` / `makeLight(scene)`).
- G2 **Ground tiles are now 48x32 CI8 ('ci8s') with one shared 256-colour palette per ground chunk** (`gp_<chunk>`,
  a texture entry with `fmt: 'tlut'`), and a 32x16 CI8 detail texture in tile 1 right after the tile (TMEM
  1536..2047). A material may carry `pal` (palette label; else `<tex>_pal`), `detail` (texture label; its indices
  are palette entries 240..255), `detailShift` (tile 1 coordinates x 2^shift), `detailSL`, `detailTL` (where the
  pattern starts in this tile, so it runs on across tile borders: detail.js `detailOrigin`). Roof faces that use
  the ground tiles (`tileMat(t)`) get all of that for free. Palette entries 240..255 of every ground palette are the
  detail greys (detail.js) -- do not reuse them. The detail combiner (gbi.js `TEX_DETAIL_FOG`: TEXEL0 + (TEXEL1 -
  ENV) * TEXEL0_ALPHA, then * SHADE) needs 2-cycle mode, i.e. fog on (on by default); without fog the tiles draw as
  plain TEX_SHADE. Texels whose palette colour has alpha 1 get the detail (the tile's dominant material family),
  the others (roofs, other materials) stay smooth. HLE plugins that do not know the combiner (Glide64) show the tiles
  without the detail; ares / GLideN64 / parallel show it. blob.js: a non-power-of-two clamped width gets mask 0.
- G3 **Sky: header 0x48 `u32 skybox`** = seg addr of a **SKY2 descriptor** (sky v2, 2026-11-30), or of SM64's 80-address
  list (32x32 RGBA16, the old format, still drawn by SM64's own code), or 0 (a fill-rectangle gradient). SKY2:
  `u32 'SKY2' (0x534B5932); u8 cols, rows, tw, th; u8 fmt (1 = CI8 + RGBA16 TLUT), elTop (deg, 120), elRow (deg, 30),
  strips; u32 tlut (256 u16); u32 tiles[cols * rows]` (row-major from the top-left). sky.js makes 8 x 8 tiles of
  64 x 32 CI8 texels, one 256-colour TLUT for all: tile (c, r) covers compass c * 45 .. (c + 1) * 45 degrees
  (clockwise from north) and elevation 120 - 30 r .. 90 - 30 r, its first / last texel exactly on the borders
  (shared with the neighbour: no bilinear seam). Rows above 90 degrees hold the sky behind the zenith. The base
  (base/patches/src__game__skybox.c.patch, `e64_sky2_display_list`) draws it as texture rectangles placed with the
  camera's real field of view (`sFOVState.fov`): horizontally `f cos(pitch)` px per radian, vertically through
  `tan()` per 10-degree strip, so the panorama's horizon lies on the world's horizon. Identical tiles stored once.
  The default sky is computed (sky.js + skyland.js, docs/knowledge/engineering/sky.md); `generate.mjs --sky
  clear_day|golden_hour` still takes a library image. Debug: `node tests/n64/sky_debug.mjs SCENE OUT.png --views`,
  `tests/n64/sky_sheet.mjs` + `sky_montage.py`.
- G3b **Scene `horizon`** (geo/horizon.js, optional): the world around the area for the sky -- a polar raster of 512
  compass directions x ~214 distances (40 m .. 60 km, x1.035) of terrain height (m above sea, NaN = none; AWS terrain
  z12 to 10 km, z11 to 24 km, z9 beyond) and satellite colour (z12 to 6 km, z9 beyond). On disk: scene.json `horizon`
  = { v, az, rings, dist[], base, hasColor, zooms, file } + `horizon.bin` (elev float32 LE, then RGB u8). Fetched by
  buildScene alongside the rest (never fatal, 30 s deadline); `node tools/fetch_horizon.mjs SCENE_DIR...` adds it to
  scenes fetched before. Without it skyland.js invents a stand-in from the scene and the climate.

- G4 **Library loading**: `web/js/n64/library.js` `loadLibrary()` (async; Node: files + PNG decoder, browser: fetch +
  canvas) is called by `generateRom` when `opts.library` is undefined and passed to `compileLevel({ library })`
  (sync). `lib.image(name)` gives any manifest texture decoded (RGBA, stored size) -- the buildings code can use the
  same object for facades/roofs (`model`-independent). `E64_TEXLIB=<dir>` points Node at another library folder.
- G5 **Trees** come from ground.js (`G.trees`: OSM + trees found in the photo, never on carriageways/roofs, biggest
  first, at most 160) so the baked tree shadows match the models; vegetation.js builds them (crown colour from the
  photo; kinds broadleaf / conifer (Alps, needleleaved) / umbrella pine (Mediterranean) / palm (lat < 30)).
  **Props** (props.js): lamps along drivable roads with sidewalks, benches along pedestrian streets; collision kind
  'prop' (poles: 4 walls; bench: a box). Chunks: `t_*` trees (lodFar 22), `p_*` props (lodFar 14).
- G6 **Near ground (v3).** level.js `detail.groundHi` = `'lod'` (default) | `'only'` (tests) | `'off'`: every coarse
  tile with land in it (water-only tiles only with `detail.hiWater`; `detail.hiAll: false` = the old rule, >= 12 %
  pavements / plazas / cobbles / grass / markings) is cut into F x F sub-tiles, each a 48x32 CI8 texture with its own
  256 colours (`ht_<i>_<j>_<a>_<b>`; `detail.hiFmt: 'ci4'` = 64x32 CI4, 16 colours, error-limited dither unless
  `detail.hiDither: false`). Every land tile and CI8 since A-004: a hi tile next to a coarse one, or 16 colours per
  sub-tile, drew a hard line along tile borders. Over `detail.hiBytes` (30 MB) the tiles go CI4 (own 16 colours,
  dithered) and only past that the tiles most worth it come first; a world whose image does not fit gets coarser
  tiles instead (index.js), so the near ground stays CI8 and whole. F = 2 by default (texels ~0.06-0.08 m along x, 0.08-0.11 m along z on the
  fixtures): at most `detail.hiTileBytes` (6200) of near texture per coarse tile, because the near pages must stream
  in time at car speed (stream_stress.sh hamburg: 0.6 % of frames with a near chunk waiting, longest 2; 64x48 or F = 3
  failed it). Other tiles reuse their coarse texture in the near chunk. Near chunks
  `h_<chunk>` have lodFar = `detail.hiLod` (default 8 = 2048 units), the coarse `g_<chunk>` chunks lodNear = the same
  (A9). Bridge decks moved to `gb_*`, the edge skirt to `gs_*` (always drawn). The texels come from `G.sampleTex(x, z,
  texelM)` (ground.js): the lit, photo-tinted flat albedo (bilinear on the 0.15 m raster) times the material's pattern
  (pattern.js: granite slabs, pavers, cobble fans, setts, sampietrini, herringbone clinker, NYC squares, asphalt with
  seams/patches/cracks, grass, gravel..., per region style central/paris/rome/north/us/alpine), laid in a per-texel frame
  (u along the road segment / the plaza's longest edge); road markings are sharpened at fine texels.
- G7 **View.** model.view = { viewDistance 20000, fogNear at 45 % (was 30 % before sky v2), fogFar at 84 % } (detail.viewDistance / fogStart);
  generate.mjs `--view N` still overrides the distance. Light presets (light.js): **`afternoon` default** (44 degrees,
  south-west, bright blue-white ambient), `golden`, `noon`; `generate.mjs --light <preset>`; the sky is computed
  for the place (G3; until sky v2 it was the library's `clear_day` with a painted skyline).
- G8 **Collision mesh vs display tiles.** The terrain is meshed on `meshTiles` (K x K display tiles each, K from
  `detail.meshTileUnits`, default 1600 units); the display tiles get the mesh triangles clipped to them (same planes,
  vertices rounded), the near sub-tiles are clipped again. Collision (`kind 'ground'`) = the mesh triangles only, so
  finer textures never add surfaces. model.meshTiles is exported; run_tests checks every drawn ground vertex lies on the
  collision surface (within 1 unit). Ground queries (spawn, objects, props) probe meshTiles.
- G9 **Street geometry** (street.js; kerbs share the props' chunks `p_*` (lodFar 10, one material), `pw_*` fountain water):
  raised granite kerbs along carriageway edges (13 units at 1:1, top = floor, face below Mario's wall checks), bollards
  at pedestrian-zone mouths, traffic lights on main-road junctions (mast arms in America), parked cars on wide streets
  (solid boxes), planters + one fountain on the biggest plaza, bus shelters on main roads, bushes along lawn edges.
  Collision kinds `kerb`, `prop`, `car`. Spawn and car spots are kept clear.
- G10 **Water edges.** quays.js: town ground within 12 m of the water is lifted (wraps `P.height` before meshing, at most
  2.5 m) to the street level behind it; a granite wall stands 0.7 m out in the water with a coping (floor) back to the
  land, wet band + algae below; steps out of the water every 22 m (each <= 26 units). Collision kind `quay`. prep.js:
  the lake bed is dug only inside the outline (the bilinear distance raster used to dig ~1 raster cell outside it).
  Bridge decks are extended along the road until they reach land, and short runs of plain roads over water get decks.
  Water surfaces are cut into a 1200-unit grid: a foam-light rim at the shore, darker deep water, slow reflection patches.
- G11 **Trees**: near chunks `t_*` (lodFar 16) have multi-lump crowns (4-6 jittered icosahedra) with a 64x64 CI4 leaf
  texture; far chunks `tf_*` (lodNear 16) the single-crown model, so trees no longer vanish in the distance.
- G12 **Perf knobs** (detail / generate.mjs): `--view N`, `--light`, `--ground-hi off|lod|only`, `--hi-lod`, `--hi-texel`,
  `--no-quays`, `--no-street`, `--street-skip kerbs,cars,lights,...`, `--no-lamps`, `--prop-lod`, `--water-grid`. ares cost is
  dominated by the number of chunks / triangles inside the view (no occlusion): terrainTris stays 12000. Up to 320 trees.
- G13 **SCENE additions (geo):** `scene.landcover = [{ id, kind, outline, holes }]` (kinds: farmland, paddy, orchard,
  vineyard, farmyard, meadow, grass, park, pitch, cemetery, playground, scrub, heath, sand, beach, rock, scree, glacier, wetland,
  forest, quarry, construction, track, railway, residential, urban, industrial, campus, parking) from the vector tiles'
  `landcover` + `landuse` layers (Overpass: landuse / natural ways), at most 600; `roads[].surface` = paved | unpaved | gravel |
  sand | sett (tiles' `surface`); `meta.elevation.base` = absolute altitude (m) of height 0. Before cleaning, DEM samples on
  building footprints (+2 m) that stand > 1.5 m above the Laplace-filled open ground around them are lowered (surface models).
  Old scenes without these fields still work (no landcover, altitude 0).
- G14 **Climate (climate.js):** `climateOf(scene)` -> biome (rainforest, savanna, desert, steppe, mediterranean, temperate, boreal,
  tundra, alpine, ice) from latitude + altitude (lapse rate), desert-belt / Mediterranean priors and the photo's vegetation /
  bare-ground / snow fractions; `country` style key (jp kr cn tw hk sea sasia mena afr eu uk nordic ru us ca latam au nz ocean;
  coarse boxes) with `driveLeft`, `street` (centre-line colour, crosswalk style, tactile strips, poles + wires, vending machines,
  kerb height, sidewalk pattern style, lamp style), `palette` (ground / foliage colours), `veg` (tree-kind weights), `sky` (haze).
  `regionOf(scene)` (ground.js) now carries `climate`, `biome`, `country`, `driveLeft`, `us`, `urban` and is cached per scene.
  photofix.js `balancedImage(scene)` (de-hazed, white-balanced photo, cached) and `balancedSampler(scene)` (one shared
  summed-area sampler) -- ground, vegetation, water, prep.js (so photo roofs too) and climate use them.
- G15 **Natural ground (ground.js):** new MATs ROCK 20, SNOW 21, FIELD 22, SCRUB 23, DRYGRASS 24, WETLAND 25, FOREST 26, SCREE 27,
  BEACH 28, TACTILE 29 (`NATURAL` set): coloured from the biome palette + the photo at ~1 m (hue fully, brightness half),
  patterns in pattern.js (rock plates + height strata, scree, snow, crop rows along the field's long edge, scrub bushes,
  straw, wetland pools, forest litter, beach ripples, tactile studs, a `grit` for leftover photo) and world-space macro
  variation (no visible repeats). Classification: landcover first, then slope (> 40 deg rock, > 30 scree, natural ground only),
  snow (cold places), photo colour; leftover town ground becomes asphalt / concrete / lawn / dirt (no smeared photo up close);
  unpaved roads are dirt / sand / gravel without sidewalks; sea shores get beaches (sandy photo) or rock. Country sidewalk /
  plaza / cobble styles (jp, kr, cn, sea, sasia, mena, afr, latam (calcada on plazas / promenades), au, ru, uk, ...).
  Markings: yellow centre lines (double on main roads) where the country uses them, ladder crosswalks in the US, stop lines on
  the approaching lane by driving side. `G.forest` (forest masses, 2.5 m cells), `G.materialTexels(mat, w, h, m)`,
  `G.meanBuildingH`.
- G16 **New level parts:** forest.js (`fo_*` chunks: one lumpy canopy over closed forests, collision kind `forest` -- steep
  edges are walls, the top a floor), dressing.js (`dt_*` grass tufts, LAYER_ALPHA, lodFar `detail.tuftLod` 6; boulders in `p_*`,
  collision kind `rock` for those >= 0.6 m), cars.js (textured parked cars per country mix, 64x32 RGBA16 per type + paint,
  collision kind `car`: the body up to the bonnet + the cabin up to the roof; they face the traffic of their side),
  island.js (open sea: a sandbank island with palms, the spawn on it), street.js poles + overhead wires, vending machines
  (Japan), East-Asian horizontal signal heads, mast arms by country, kerb height by country. Sea water (prep.js lake
  `sea`): per-vertex colour from the photo / depth (turquoise shallows, deep blue), surf bands + the photo's white water,
  finer cells near the shore, alpha 226; the shore distance ignores the level border and seams between sea pieces.
  Bridge decks wear their own paving (`deck_<mat>` textures) instead of the ground tile of the water below.
- G17 **Light / sky per climate:** with the default preset, light.js `climateLight(lat, biome)` sets the sun's elevation from the
  latitude (mid-afternoon in late spring: ~60 deg in the tropics, ~16 deg on Svalbard), azimuth (west in the tropics), key /
  ambient / sky colours per biome; sky.js hazes the horizon per climate and `drawBackdrop` puts the right thing beyond the
  level's edge per direction: nothing where the border is sea, else a low far city (towns), mountain ranges (relief, alpine,
  ice), mesas (desert), hills (tundra) or a forest edge (countryside). `detail.climateLight = false` restores the old light.

## Art (texture library) notes
- T1 Library = `web/assets/textures/manifest.json` + PNGs. Every PNG is
  stored at exactly its `n64` size and already reduced to that format (CI4 16 colours / CI8 256 on the RGBA5551
  grid, 1-bit alpha for sprites, IA4 for markings), so the compiler converts 1:1 without resampling. Each texture also
  has `bytes` (texels + TLUT).
- T2 Facade tiles: u = one bay (`bay` m), v = one storey (`storey` m for upper, `groundStorey` m for ground), v=0 at
  the TOP of the storey, all 64x64 CI4. Upper tiles repeat in u and v; ground tiles repeat in u. Cornice strips are
  64x16 CI4 = one bay x 0.75 m, placed directly under the roof edge (or the parapet top). `tint: true` styles are
  neutral light (wall luminance ~0.8): multiply by one of `colors` (or a photo-derived colour) in the vertex colour;
  `tint: false` styles are coloured, their `colors` are near-white variations for per-building variety.
- T3 Extra manifest sections beyond LOOK.md (additive): `props` (lamps, bench, awnings, signs: CI4 alpha, clamp,
  `sizeM` [w,h]), `markings` (IA4 white + 1-bit alpha decals: crosswalk, lane dashed/solid/double, stop; tint with prim/
  vertex colour, e.g. yellow), `sprites[*].widthM`, `roofs[*].color` (average, for far LOD / flat roofs),
  `ground[*].detail` names an I4 32x32 detail map (detail_grain/grass/stone) for an optional 2-cycle multiply.
- T4 Skybox format (sky.js renders it): `sky/<name>.png` is a 1024x256 RGB 360-degree
  cylinder panorama: u = azimuth 0..1 (seamless wrap, 0 = north, increasing towards east), v = 0 top (about +70
  degrees elevation) .. 1 bottom (the horizon, about -5 degrees). ROM form: `n64` = CI8 256x64 with ONE shared TLUT,
  drawn as 8 strips of 32x64 (each 2 KB, fits TMEM) on a cylinder around the camera (16.5 KB per sky); above the top
  edge fill with `zenith`, below the horizon with `fog`. `fog` = horizon colour (use as fog + clear colour),
  `sun` = direction (x east, y up, z south) for the baked light.

## Buildings notes
- B1 Light: buildings use the shared `model.light` (light.js `makeLight(scene)`, G1): level.js passes it as
  `ctx.light`; walls / roofs / trims are lit with `L.shade(n, { ao, shadow })` (sun shadows from other buildings:
  `heightRaster(blds, P).sun(x, y, z)` in buildings.js, marching towards `L.sun`; usable for the ground too).
- B2 Textures: the shared library (library.js, G4) is wrapped once per library object by texlib.js `wrapLibrary(lib)`
  (`lib.texture(name)` -> the manifest PNG packed 1:1 as CI4 / CI8 / RGBA16; every texture is stored once per blob,
  keyed by its name; names the manifest lacks -- `facade/plinth_stone`, `detail/hvac` -- are procedural placeholders,
  facadetex.js). CI4 is supported end to end (texture.js pack/unpack, blob.js `gsDPLoadTLUT_pal16` + 4-bit
  LoadBlock next to the shared ground palettes, dlsim sampling); CI with `alpha: true` -> last palette entry clear.
- B3 level.js hooks (marked `[buildings hook]`): the buildings block calls `buildBuildings(blds, P, ctx)`; trims
  (cornices, parapets, eave undersides, rooftop boxes) go into `bd_*` chunks drawn within `detail.buildingDetailLod`
  (x256 units, default 18); `detailFor` default `buildingSimplifyM` is 0.8 m; footprint rings are cut to <= 40
  corners. Flat roofs no longer use the ground tiles: low ones (< 24 m) get their own photo crop (CI4 32x32 / 64x64,
  `detail.photoRoofBytes`, default 56 KB, biggest roofs first), the rest the library's roof materials.
  index.js `buildBlob`: when cutting the texture budget no longer shrinks the blob / RAM (the ground's texel size has
  a floor), the geometry level steps up instead of failing after 14 identical attempts.
- B4 Building collision kinds (tests only, all SM64 surface type 0): `wall` (outward facade walls, <= 900 wide),
  `roof` (floors, starting exactly on the wall tops), `firewall` / `gable` (walls above the eave), `parapet` (walls
  facing the roof), `box` (rooftop boxes). Roofs are floors of any slope up to the inset ridge (pitched 27-48 degrees,
  mansard 62): Mario stands on gentle ones and slides on steep ones.
- B5 New modules: `landmarks.js` (spires / domes / belfries / amphitheatres / skyscraper crowns,
  masts, NYC water towers; `glazedRoof` = a landmark's colourful tile roof as a chevron texture in the photo's colours),
  `fdetail.js` (shop awnings + signs, balconies), `roofdetail.js` (dormers, chimneys), `photoroof.js` (the photo on flat
  roofs as 64x64 CI4 tiles at up to the photo's resolution, budget `detail.photoRoofBytes`), `ltex.js` (procedural
  CI4 textures registered with texlib.js: `lm/*`, `d/*`). New roof kinds `spire` / `dome` (`b.lmFaces`, roofY / roofFaces /
  roofSpot handle them; roofSpot gives clearance 0 there, so no stars on spires/domes). `b.obstacles` = rooftop things
  roofSpot keeps away from. New collision kinds: `buttress`, `awning`, `balcony`, `dormer`, `chimney` (only on roofs
  Mario can reach: eave < 26 m; balconies below 14 m). Street-facing test for shopfronts/balconies: the outer ring with
  no building 4..14 m in front (heightRaster `at`).
- B6 level.js [buildings hook]: `ctx.material(name, { alpha: true })` = LAYER_ALPHA + TEX_SHADE_TA, double-sided
  (chunks `ba_*` / `bda_*`); `ctx.plainMaterial()` = untextured SHADE_PA. Facade tiles may be drawn with a mirrored S
  wrap (cms 1): the manifest's `facades[<style>].mirror = { <upper tex>: <tex>_m }` (the left half
  of the bay at 64x64 CI4 = twice the horizontal texel density). dlsim.js samples cms/cmt mirror now (preview only).
- B7 Lighting: buildings.js `wallLight` adds a warm street bounce (strongest low on the wall, less in sun) and a gentle
  darkening towards the street on top of light.js `shade` (light.js itself unchanged).
- B8 Fixture `out/scenes/paris_opera` (Place de l'Opéra, 345 m, tools/fetch_scene.mjs --bbox 48.8696,2.3290,48.8727,2.3337).

## Engine notes (streaming, v3)
- A7 **Blob version 2: streaming.** The blob is a RAM part followed by PAGES in the ROM. RAM part (copied into
  RAM as segment 0x0E, `totalSize` bytes): header, chunk table, page table, collision, objects, water boxes,
  the sky, and the textures shared by >= 3 pages (blob.js decides, up to what RAM allows). A page (16-aligned,
  `E64Page { u32 offset (from the blob's start), u32 size, s16 minX, minZ, maxX, maxZ }`, header 0x4C pageTable,
  0x50 pageCount, 0x54 imageSize = RAM part + all pages, 0x58 maxPage) holds the display lists, vertices and own
  textures of the chunks of one 2400-unit map cell with the same lodFar/lodNear (~96 KB at most; textures used by
  1-2 pages are copied into each). Its own addresses are segment **0x0D** (offset in the page); it may also
  point into 0x0E. The chunk table entry is **24 bytes** in v2: `..., u8 layer, u8 lodFar, u8 lodNear, u8 flags,
  u32 displayList, u16 page (0 = in the RAM part, else 1 + page index), u16 altPage`. The base keeps an LRU page
  cache (everything left of the main pool after the level loaded: ~3.3 MB with a city's collision), loads pages
  by DMA in a stream thread (16 KB pieces, up to 8 pages in flight, nearest first; the pages nearest the camera's
  focus are prefetched, up to 40 % of the cache), sets 0x0D before each paged chunk and restores it after each
  layer. Far requests (> 6000 units) only use the upper 55 % of the cache, so near pages always find room. A chunk
  whose page is not in RAM yet is skipped that frame (`gE64.chunksMissing`, `chunksMissingNear` within 4096);
  when the cache is full of drawn pages, the farthest is dropped for a nearer one. Version 1 blobs (20-byte
  chunks, no pages) still work. What a view costs in the cache is the pages of its chunks: keep the hi-res
  content near (lodFar) and far versions coarse (lodNear), and the collision lean (its RAM is the cache's).
- A11 Tools for this: `tests/n64/emu/mupen_fps.py` / `fps_all.sh` (game fps in mupen64plus Glide64 + GLideN64 and
  ares at 8 views per fixture), `tests/n64/emu/stream_stress.sh` (Mario carried across the map at car speed with
  the normal and with 4x ground texels; near chunks may not wait for their page). `generate.mjs --tex-scale K`.
  base.json `maxSurfaces` is 60000 (the RAM rule is what limits the collision now).
- A12 HUD: the base adds its own glyphs for the HUD font's missing letters (V, J, Q, X, Z) and '/', so print_text
  can show "KM/H" (base/tools/hud_glyphs.py -> base/src/earth64/e64_glyphs.h).
- A8 **The new RAM rule** (base.json `ramBudget`, `minPageCache`, `maxRomSize`): `totalSize + 48 * surfaceCount +
  8 * cellNodes + minPageCache (1 MB) <= ramBudget (4.65 MB)` (Dec 2026: ramBudget is worked out from the built base,
  pool - 1,054,752, and a level's minPageCache is 768 KB; worlds keep 4.65 MB / 1 MB: engineering/page_cache.md); the image must end inside the 64 MB ROM
  (`BLOB_ROM + imageSize <= maxRomSize`), and no page may be bigger than the cache. Textures and geometry no longer
  count against RAM: look modules register textures as before (model.textures, `ctx.tex/texData`), the packer
  decides where they live. index.js `buildBlob` steps detail down only for collision/RAM-part/ROM overflows (it
  first moves shared textures out of RAM into the pages). `opts.maxTriangles` is no longer a default cap.
- A9 **lodNear** (G6): a chunk with `lodNear != 0` is skipped while the horizontal camera-to-box distance is
  `< lodNear * 256` (the lodFar test reversed); model chunks carry `c.lodNear` (level.js), blob.js writes it.
  blob.js fills `altPage` with the page of the matching near chunks (same layer, lodFar <= this lodNear, most
  overlap): while that page is not in RAM yet, the far chunk stays drawn inside lodNear, so there is no hole.
  encodeBlob takes view defaults from `model.view` ({ viewDistance, fogNear, fogFar }, G7); explicit env wins.
- A10 Tools: `parseHeader` (dlsim.js) reads both versions (`h.chunks[i].page/altPage/lodNear`, `h.pages`,
  `h.pageOf(chunk)`); `runDisplayList(blob, dl, { page, residentSize })` resolves 0x0D into the page. `blob.bytes` /
  `--blob` files are the whole image (RAM part + pages); the ROM holds it at BLOB_ROM.
- B9 **World architecture model.** `worldregion.js` `placeOf(scene)` -> { iso, culture, religion,
  climate, overlays, photo stats, density, urban, leftTraffic } from an offline country grid (`data/countries.js`,
  Natural Earth 1:50m admin-0, public domain, 0.2 deg RLE, 60 KB; built by `tools/arch/countries.py`) -- usable by
  anyone (nature / streets may want culture + climate too). `archfamily.js`: per building a **role** (tower, slab,
  urban, narrow, house, tiny, shed, industrial, farm from height, footprint, elongation, attached block size, local
  density) and the culture's **family** mix per role, roof habit (pitched probability, materials, angle, gable vs hip;
  corrected by the photo: roof colour and a visible ridge = sun/shade halves), detail habits (`b.arch`: AC units,
  water tanks black/blue/white, solar heaters, dishes, crenels, Dutch gables, blade signs). France, the German-speaking
  countries, the Mediterranean, NYC/Chicago keep the original city mixes for ordinary urban buildings (regression
  fixtures). New per-building fields: `b.role, b.culture, b.place, b.arch, b.worship, b.roofAngle, b.gableWanted,
  b.overhang, b.shape, b.localCover`.
- B10 Textures (31 world facade families: jp_machiya, jp_house, jp_mansion, jp_commercial,
  cn_residential, kr_apartment, hk_tenement, sea_shophouse, tropical_concrete, south_asia, colonial_arcade,
  arab_apartment, adobe_riad, mudbrick, gulf_modern, africa_concrete, informal, favela, latin_colonial, modern_white,
  soviet_panel, nordic_wood, nordic_tin, dutch_canal, british_terrace, us_commercial, barn, mosque_stone, thai_temple,
  east_temple, orthodox; roofs kawara, tin_grey, tin_rust, tin_red, tin_green, thai_glazed, lead, asphalt_shingle,
  concrete_flat, mud_flat), marked `facades[*].world = true` in manifest.json; a style without its own ground-storey
  tile derives one from its upper tile.
- B11 Geometry (`worlddetail.js`, `landmarks.js`): string courses + corner quoins on traditional styles, per-storey
  balcony slabs on apartment slabs (collision below 14 m), AC boxes, blade signs, rooftop tanks (collision when the roof
  is reachable) / solar heaters / dishes, adobe crenels, Dutch stepped / neck gables, round raised parts (OSM
  building:part with min_height) -> domes everywhere (lead in Islamic places, gilded onions in Orthodox ones), tiny
  slender towers in Islamic places -> minarets (pencil spire + gallery + finial; tiny tall parts >= 3 m2 are kept),
  the building holding such domes takes the culture's worship facade; East-Asian temples (big standalone hall, dark
  tile roof: kawara, deep eaves) and Thai temples (glazed orange/green photo roof: steep gable, lower roof tier, chofa).
- B12 Data side: OpenFreeMap tiles carry no building types, so places of worship can only be
  found by shape. The OpenMapTiles `poi` layer has `class=place_of_worship`; setting `kind: 'place_of_worship'` on the
  building whose footprint holds such a POI would let bstyle.js give every mosque / temple / church its form (the
  classifier already handles that kind).

## World / QA / data / perf notes
- W1 **World suite** (docs/WORLD_QA.md): `tests/world/run.sh` builds, shoots, tests and times every WORLD.md place;
  contact sheets out/world/sheets/<id>.jpg, out/world/index.jpg, out/world/report.md/json.
- W2 **Test camera** `gE64DebugCam` (base e64.h: on, pos[3], focus[3], fov, skipKinds): tools only, the game never
  sets it. `skipKinds` leaves chunk kinds out (cost attribution in ares, tests/world/ares_prof.py --skip).
- W3 **Chunk kind** in `E64Chunk.flags & 31` (blob.js `CHUNK_KINDS`: the level.js chunk name prefix: g, h, gs, gb, b,
  bs, bd, bt, ba, bda, p, pw, tf, tfa, t, w, q, l, sky; 0 = other). New chunk name prefixes: add them to the list
  (append only). generate.mjs `--blob X.blob` also writes `X.chunks.json` (chunk sources in table order).
- W4 **ML building footprints** (geo/overture.js): Overture Maps buildings PMTiles (ODbL; OSM + Microsoft + Google +
  Esri footprints), read by HTTP range requests from the public S3 bucket (CORS `*`, no backend); the newest release
  is looked up each time (bucket listing, else the STAC catalogue: releases are deleted after ~60 days). scene.js
  fetches it alongside the map tiles (deadline 25 s, never fatal; `options.mlBuildings: false` turns it off, offline
  fixtures with `overpassJson` skip it). features.js adds ML footprints only where no OSM building covers > 15 %;
  untagged ones get `building:levels` from their size (< 45 m2: 1, < 140: 2, < 500: 3, else 4) and a SCENE field
  `source: 'ml:google' | 'ml:microsoft' | ...`; an ML footprint's height/levels go to an untagged OSM building it
  overlaps > 50 %. `meta.osm.mlIn / mlAdded / mlHeights` count them. Node cache: the Range header is part of the key.
- W5 **Performance (ares)**, measured with tests/world/ares_prof.py (RSP ms per view from SM64's profiler, chunk
  kinds skipped one by one): F3DEX2 costs ~4-6 us per triangle, so a 30 fps frame holds ~5000 triangles in all.
  * **Guard band**: SM64 sets `FRUSTRATIO_1` (no guard band: every triangle crossing a screen edge is clipped by
    the RSP); the base now sets `E64_CLIP_RATIO` 3 at the start of every chunk layer (e64_level.c). ~ -7 ms in
    street views. Checked in GLideN64, Glide64mk2, ares.
  * **Car LOD**: the drivable car (~800 triangles with wheels/lights) is drawn beyond `E64_CAR_LOD` (2600 units)
    by a 162-triangle far model (base/tools/car_lod.py -> model/car_lod.inc.c, painted like the near one). Six cars
    in view cost ~10 ms before.
  * **Far ground** (web/js/n64/farlod.js, called by index.js after compileLevel; `opts.farGround: false` or
    generate.mjs `--no-far-ground` / `--far-ground <units>` to change): beyond 6144 units each g_ chunk is
    replaced by `gf_<same>` -- the terrain re-meshed with 2x the tolerance and 300-unit cells, textured by 2x2 ground
    tiles merged into one (same CI8 size, the chunk's shared palette, no detail texture). g_ chunks get lodFar 24,
    gf_ lodNear 24 over the same box (altPage = the g_ page). Ground triangles in view ~ -55 %, texture loads -40 %.
    Note: a change to the g_ tiles' format (not 'ci8s' with `pal`) just turns it off; new ground chunk
    kinds are not touched.
- W6 **Antimeridian**: proj.js normBBox keeps a box across 180 degrees as one range (east may go past 180),
  toLocal takes longitudes the short way round, tile x indices wrap (imagery, elevation, vector tiles, Overture).
- W7 **Land cover** (SCENE, optional): `scene.landcover: [{ cls, outline, holes }]` (local metres, clipped to the
  area) with `cls` one of forest, shrub, grass, crop, barren, urban, wetland, mangrove, moss, snow -- ESA WorldCover
  (CC BY 4.0) polygons from Overture's base theme PMTiles (zoom 13, coarse: a few polygons per area; every place on
  Earth has it, the sea none). For biome / ground decisions where OSM says nothing. `options.landcover: false`
  turns the fetch off. (The same base.pmtiles also has OSM trees, street lamps, benches ... as points
  (`land` / `infrastructure` layers) on a CDN: a faster source than Overpass if needed.)
- W8 **PVS / blob version 3** (web/js/n64/pvs.js, blob.js, base e64_level.c): the header grows to 0x100 bytes with
  `0x80 u32 pvs` (seg addr of `E64Pvs { s16 x0, z0; u16 cell, nx, nz, bytesPerCell, chunkCount, levels }`, then
  `s16 eyeMax[levels][nx*nz]`, `u8 bits[levels][nx*nz][bytesPerCell]`). For every 1200-unit cell the generator marks
  the chunks visible from 3x3 spots at two eye heights (4.5 / 9 m over the cell's lowest ground; buildings' roofs
  eroded by 1 m and the terrain 1 m down are the occluders; horizon maps of 256 rays). The base takes the lowest
  level whose eyeMax is above the camera and skips the chunks not in it (`gE64.chunksHidden`); above all levels
  (roofs, flying) it draws everything as before. Tokyo street views: 88-112 -> 29-54 chunks, RSP 25-29 -> 15-19 ms,
  pixel-identical shots (A/B with skipKinds bit 31). ~3 s of generation. `opts.pvs: false` / generate.mjs
  `--no-pvs` builds a version 2 blob. base.json blobVersions [1, 2, 3].

## Signs and names notes
- S1 **SCENE names (additive, optional; old scenes simply get no real names).** `web/js/geo/pois.js`, from the
  OpenMapTiles vector tiles (layers `poi`, `transportation_name`, `housenumber`), from Overpass when that is the source,
  and from Overture Maps places (theme places, CDLA-Permissive-2.0) only where OSM has < 25 named POIs (the tiles are
  several MB; deadline 12 s, never fatal; `options.places: false` turns it off):
  * `scene.pois: [{ x, z (m), name?, latin?, names?: { <lang>: text }, type, group, src: 'osm'|'overture', rank?, religion?, cuisine? }]`
    -- street-level only (no `level` != 0, no indoor), names as OSM has them (first value of `a;b`, bidi marks
    stripped, <= 64 characters), `type` = the OSM value (shop / amenity ... = OpenMapTiles subclass), `group` = the
    OpenMapTiles class; at most 900, named and important (rank) first.
  * `roads[].name` (local script), `roads[].nameLatin`, `roads[].names` -- a road takes the name of the
    transportation_name line running along it (half its samples within 4 m + half its width).
  * `scene.addresses: [{ x, z, n }]` -- house numbers as written (<= 600).
  * `meta.osm.pois / poisOverture / roadsNamed / addresses` count them. A building holding a place_of_worship POI gets
    `kind: 'place_of_worship'` (+ `religion`) when it had none (B12).
  * `node tools/scene_names.mjs --scene DIR [--out DIR]` adds all this to a scene fetched before (nothing else changes).
- S2 **Sign engine** (`web/js/n64/signs.js`, `text.js`, `culture.js`; docs/knowledge/engineering/signs.md, text-engine.md).
  `prepareSigns(scene)` (async: culture file + fonts, called by generateRom / generate.mjs, `opts.signs: null` or
  `--no-signs` turns signs off) -> `compileLevel(scene, { signs })`. buildings.js calls `ctx.signEdge(b, edge, f)` for
  each drawn ground-floor wall of the outer ring and `ctx.signEmit(b, E)` after a building's walls; `b.realSigns`
  makes fdetail.js / worlddetail.js leave out their letterless sign boards. `ground.js` junctions now carry `roads`
  (indices into G.roads).
- S3 **Chunk kinds** appended to blob.js CHUNK_KINDS: `sg` (shop fascias, blade signs, wall plates, house numbers:
  building detail class 'sign', lodFar `detail.signLod` 14 = 36 m), `sga` (their alpha variant, unused so far), `sn`
  (sign poles: street names, STOP; `sna` cut-out STOP faces in the alpha layer). Sign textures are `sg/<kind><hash>`
  CI4 placeholders (texlib registerPlaceholder), <= 4096 texels.
- S4 **Culture files**: the engine reads `languages`, `regions` (bbox + languages + bilingual), `bilingual`, `streetSign`
  (bg, fg, border, mount -- free text: the first of wall / pole words wins --, houseNumber bg / fg), `traffic.stop`,
  `shops` (density, blade, neon, colors), `vocab`, `shopNames`, `streetNames`. Used when present (not in schema v1):
  `traffic.stopShape` ('octagon' | 'triangle_down'), `regions[].scripts` (the script of a region-only language, same
  order as its `languages`), region-level `vocab` (its words first), `streetSign` / `shops` / `traffic` / `shopNames` /
  `streetNames` (override the country's: Quebec, Kelantan, the Indian states; `cultureForRegion`). Regions match by bbox
  only (no admin1 lookup yet). Half-1 extensions read too: `regions[].stop` (North Cyprus DUR), `traffic.stopSecond`
  (a second STOP line), `numerals` (house numbers in eastern-arabic / persian / bengali / devanagari / khmer / burmese
  digits; `mixed` keeps 0-9 on the plates), `streetSign.size` [w, h] m (plate size, clamped 0.5-1.6 x 0.15-0.6), and every
  second-language word set `vocab*` (vocab_cy, vocabTifinagh, vocabArabic ...: words matched to the sign languages by
  script). Not used yet: `streetSign.font`, `variants`, `byType`, `numbered` (plate templates such as the Paris
  arrondissement line), `shopNamesTranslit`. The text engine never changes letter case (Turkish İ/ı stay as written).
  `tests/n64/culture_stubs/` (stubs, `E64_CULTURE_STUBS=1`) is empty now that every country has real data.
- S5 generate.mjs `--signs-json FILE` writes the placed signs (centre, normal, kind, ground, units) + the lint; the world
  suite's gen step writes `out/world/<id>/signs.json`, and the optional step `signs` (`--steps gen,shots,signs`) takes
  close-ups of a spread of them: `out/world/<id>/signshots/signs_sheet.jpg` (tests/world/sign_shots.py).

## Props notes (culture prop kit)
- P1 **Prop kit** (propkit.js, propmodels.js, propatlas.js; docs/knowledge/engineering/props.md): `generateRom` awaits
  `preparePropKit(scene)` (the culture file, like `prepareSigns`) and passes it as `compileLevel({ propkit })`; `null`
  turns it off (generate.mjs `--no-propkit`, `detail.noPropKit`). It runs after street.js and the signs: it avoids their
  objects (street.js output, props.js lamps via `lampSpots`, sign poles and sign boxes) and must stay last of the street
  furniture. Chunks `pk_` (lodFar 14), `pk_n` (8), `pka_` (11, cut-outs); kinds `pk`, `pka` appended to CHUNK_KINDS.
  Materials `pk_o`, `pk_a`, `pk_w` (one 64x32 RGBA16 texture each). Collision kind `prop`.
- P2 **Painted kerbs**: level.js sets `S.kerbPaint` before `buildStreet`; street.js then emits a share of the kerb runs as
  kind `kerbpaint` with s along the run (texture `pk_kerb`, wraps in s). Same triangles as before.
- P3 `model.propkit = { plan, lint }`; `generateRom` returns `propkit` (placed props and spans in units) and
  generate.mjs `--props-json` writes it; the world suite's optional step `props` (tests/world/prop_shots.py) shoots
  close-ups into out/world/<id>/propshots/props_sheet.jpg. `lint` must be empty (tests/n64/propkit_test.mjs).
- P4 level.js records the trees it built (`builtTrees`: x, z, crown radius) for whitewashed trunks.
- W9 **Far LODs**: far versions beyond `30 x 256` units (level.js `detail.buildingFarLod`, `waterFarLod`,
  `forestFarLod`; 0 = off): `bf_` / `bsf_` (buildings: one facade band; buildings.js `ctx.farLod`, `ctx.tri(..., lodPart)`),
  `wf_` (water fans), `qf_` (quays: `buildQuays(..., { far: true })`), `fof_` (canopy at a quarter of the triangles);
  far ground merges 4 x 4 tiles (farlod.js `merge`). New chunk kinds appended: bm, bma, bf, bsf, wf, qf, fof. New look code:
  a facade band added to a building's `bands` is near-only unless it is the middle storeys' band; things emitted
  outside the wall bands (roofs, extras) go to both versions. blob.js: G_CULLDL box tests in front of blocks of a
  chunk's triangles (`env.cullBlocks`), and every piece of a split chunk keeps the chunk's box (distance hand-over).
  Collision floors crossing the level border are cut at it instead of dropped. Cost model: docs/knowledge/engineering/perf.md.
- W10 **Water (rivers, canals, streams)**: SCENE gains `waterways` (OSM waterway lines, drawn downstream:
  `{ id, points, kind: river|stream|canal|ditch|drain|brook, width, name?, intermittent? }`) and `waterPoints`
  (`{ x, z, kind: waterfall|weir|dam|lock_gate|rapids, height? }`), from the vector tiles' `waterway` layer or the small
  Overpass query beside them (width tags); old scenes: `node tools/add_waterways.mjs DIR...` (adds only these two).
  C: level wide lines become water areas (prep.js channels), the rest carved streams with sloped ribbon surfaces
  (rivers.js, water.js); big rivers / lakes filling the level are no longer "sea"; town water gets quays everywhere.
  Blob header v3 `scrolls` (0x84, seg addr of `struct E64Scroll[]`) / `scrollCount` (0x88): moving textures, the base
  advances the tile corner of each listed gsDPSetTileSize every frame (an older base ignores them: static water).
  Water boxes: up to 40 in the header (the base reads 40), the collision's COL_WATER_BOX list keeps the first 20 (the
  stock loader's array holds 20). Chunk kind `qd` appended (quay furniture + boats, near only). New materials use the
  `WATER` combiner, `env`, `lodFrac`, `scroll`, `shift1` (blob.js). docs/knowledge/engineering/water.md.

## Map notes (radar + pause map)
- M1 **The level's map (blob v3 header `0x8C u32 map`; 0x84/0x88 are the water's scrolls)**, web/js/n64/minimap.js `buildMap(scene, P, G, { T })` (index.js
  `buildBlob` calls it once per scene and puts it in `model.map`; `opts.map: false` / generate.mjs `--no-map` turn it off).
  `struct E64Map` (base e64.h, 0x48 bytes) in the RAM part: version 1, tile 32, step 31 (one texel overlap), flags (bit 0
  labels; bit 1 label x/z in steps of 4 units, set in worlds), metersPerUnit (f32), border half sizes, two levels `{ f32 upt, minX, minZ (the centre of texel 0, units); u16 nx,
  nz (tiles); u32 tiles }`, a 256-colour RGBA16 TLUT, `labels` + `labelCount` (`struct E64MapLabel`, 16 bytes: s16 x, z;
  u16 w, h; u8 rank; ...; u32 rom). Level 0 (<= 8 x 8 CI8 tiles of 32 x 32, <= 64 KB) is in the RAM part (segmented
  address); level 1 (twice the texels, <= 16 x 16 tiles, <= 256 KB) and the label strips (IA8, width a multiple of 8) follow
  the pages in the ROM image (offsets from the blob's start; `imageSize` includes them). Tiles are row-major, each 1024
  bytes, tile (i, j) = texels (31 i .. 31 i + 31, 31 j .. 31 j + 31). A map needs the 0x100 header: blob.js writes version
  3 whenever there is a map (PVS or not; pvs 0 is fine). Costs ~66 KB of the RAM budget (counted in `totalSize`).
- M3 **Map version 2: a fine level (big levels, worlds)**. When level 1 is coarser than 1.3 x 105 units per texel,
  buildMap paints a third level at 105 units per texel (about one texel per radar pixel while Mario stands; painted 2x2
  supersampled, the same palette). `struct E64Map` grows to 0x60 bytes (`MAP_HEADER`): `0x48 struct E64MapLevel fine`
  (its `tiles` a ROM offset from the blob's start), 0x5C pad; `version` is 2 then (1 otherwise, and the header is still
  0x60 bytes: the base reads `fine` only when the version is 2). Its tiles follow the label strips in the ROM part
  (16-aligned), so level 1 + the strips stay one range for the pause map. The base streams the fine tiles (and level 1's
  for the radar at car speed) into tile caches: the radar's 40 KB is allocated before the page cache (counted in a world's
  `worldRamUse` as `mapCache`, `map.cacheBytes`), the pause map's 112 KB is borrowed from the page cache with level 1.
  A base older than this rejects a version-2 map (no radar): base and generator ship together.
- M2 Old bases ignore 0x8C (reserved). A v3 blob without pages but with a map still gets a page cache (the pause map borrows
  from it). The bare test map (tests/base/make_test_blob.py) is version 3 with a map now.

## Landmarks notes (landmark system)
- L1 **Precomputed landmark models** (docs/knowledge/engineering/landmarks.md): `tools/landmarks/models/<id>.mjs` ->
  `node tools/landmarks/build.mjs` -> `web/assets/landmarks/<id>.e64lm` + `index.json` (manifest: id, version, file,
  bytes, lat/lon, bbox {south, west, north, east}, triangles). `lmasset.js prepareLandmarks(scene)` fetches only the
  entries whose bbox touches the rectangle; generateRom does it like the sign fonts (`opts.landmarks`: an array of
  decoded assets; `null` = none; generate.mjs `--no-landmarks`).
- L2 **Placement** (`lmplace.js applyLandmarks`, called by index.js buildBlob once per scene): the scene handed to
  compileLevel has the replaced buildings removed, proxy buildings added (`lmProxy: <id>`, `roofed`: buildings.js skips
  them; ground.js uses them for the baked shadows and, if roofed, the roof mask; the map draws them), the heights
  flattened under the footprint, trees / car spots off the solids, the spawn moved off (`spawn.source:
  'landmark-moved'`), `lmTallest` (prep.js's vertical range), `landmarks` (summary). compileLevel's `landmarks` option
  = the placements.
- L3 **Chunks** `lm_ / lmm_ / lmf_ / lmi_` + `a` / `x` (alpha / translucent): CHUNK_KINDS 40-51 (appended). Collision
  kinds `lm_<kind>`. The ROM result / generate.mjs `--landmarks-json` lists the placements (units) with the suite's
  cameras; tests/world/landmark_shots.py shoots them; world.py step `landmarks` (in the full tier; places.json
  `landmarks: [ids]` must all be placed).
- L4 **Research list**: model ids are the ids of docs/knowledge/landmarks/landmarks.json; build.mjs copies tier /
  category / city / country / heightM / fits1to1 into the manifest entries and lints the SPEC against the record
  (`--todo` lists the records without a model). Too-tall models are scaled down uniformly at placement
  (placement `s`, a generation warning).

## Life notes (people, traffic, birds: Dec 2026)
- LF1 **Header 0x94 `u32 life`** (blob v3 and v4; 0 = no life) = seg addr of `struct E64Life` in the RAM part (e64.h,
  0x18 bytes): `u16 version (1), u8 nx, nz, u32 maxBytes, u32 blocks, u8 people, u8 cars, u8 birds, u8 flags, u8 folk, u8
  warmth, u16 pad, u32 reserved`. `folk` (0x10): the people's region, their skin and hair mixes (base/tools/life_model.py
  FOLKS: 0 mixed, 1 europe, 2 north america, 3 latin america, 4 east asia, 5 south asia, 6 southeast asia, 7 middle east,
  8 africa, 9 oceania; life.js from climate.js's country); `warmth` (0x11): 0 temperate, 1 hot (shorts, dresses, fewer
  umbrellas), 2 cold (coats, tights). Both were reserved (0) before: old blobs get the mixed, temperate look. `blocks` = seg addr of `u32 [nz * nx][2]`: per block its ROM offset from the blob's start (16-aligned,
  0 = none) and size. A level has one block (`nx = nz = 1`, level coordinates); a world one per region (the region
  grid's `nx, nz`, region-local coordinates like its collision block, index `j * nx + i`). `people` / `cars`: caps (0 =
  the base's defaults, 14 and 3); `flags` bit 0: no driving cars. The blocks follow everything else in the ROM image
  (after the map's ROM part); `imageSize` includes them. Old blobs: v1/v2 headers are 0x80 bytes (the base reads 0x94
  only from v3 on), and v3/v4 blobs older than the life block have 0 there (reserved3): no life, nothing else changes. A blob
  with life is always given a v3 header (blob.js), which old bases read fine (they ignore 0x94).
- LF2 **A block**: `struct E64LifeBlockHead { u16 wayCount, spotCount; u32 pad[3]; }` (16 bytes), `struct E64Way
  [wayCount]` (16 bytes: `s16 x0, z0, x1, z1, y0, y1; u8 flags, lane, side, spread`), `struct E64Spot [spotCount]`
  (8 bytes: `s16 x, y, z; u8 kind, yaw`), padding to 16. Way flags: 1 drive (both ways, a lane `lane * 8` units right
  of the centre line), 2 one way (0 -> 1), 4 / 8 sidewalk on the left / right at `side * 8` units (the base supports
  them; life.js writes separate walking lines instead), 16 walk the line itself (strays up to `spread * 8` units), 32
  calm (parks, pedestrian areas, plazas: people dawdle). **Ways join where their ends are equal** (the base joins
  ends within 40 units, compared in the frame, so ends in neighbouring regions join too): life.js makes every
  junction an exact shared point (OSM vertices for the driving lines, snapped tees and connectors for walking).
  **Heights**: `y0` / `y1` and a spot's `y` are the *ground* (life.js `groundY`): the base looks for the floor from
  80 units above the path's height down to 200 below it (e64_life.c `floor_at`) and people stand on what it finds; a
  floor more than 80 above the path (a roof, a terrace, a landmark's top) is never taken. **Placement** (life.js, since
  the crowd update): walking ways, benches, chat and pigeon places only in built-up places (`townMask`: within 60 m
  at least 6 buildings and 40 m of public street -- residential, living_street, unclassified, tertiary .. trunk,
  pedestrian; service lanes, tracks and paths alone are no town), never over a raised floor (a collision floor
  0.4 m - max(2.2 m, 140 units) above the ground: roofs, terraces, landmark platforms, benches), never in a building
  or a landmark footprint; benches and chat places at least max(2.5 m, 180 units) apart. `checkLife` checks a result
  against all of it (level.js logs `warning: life check: ...`).
  Spot kinds: 1 bench (a sitter looks along `yaw`, SM64 yaw >> 8; the bench's middle), 2 pigeons, 3 water (its
  surface `y`: gulls circle above), 4 a chat place. A level block holds at most 3600 ways (`LIFE_LEVEL_WAYS`), a region
  1400, spots 255; the base ignores blocks over 64 KB.
- LF3 **RAM**: the base allocates `maxBytes` (a level) or `9 * maxBytes` (a world: the 3x3 around the frame, DMA'd as
  the frame moves) from the main pool at load, before the page cache. blob.js counts it: a level's `ramUse` +
  `maxBytes`, a world's `worldRamUse` + `9 * lifeMaxBytes`.
- LF4 **The base** (e64_life.c): people and birds are not objects (one GEO_ASM list per layer: LAYER_OPAQUE the bodies,
  LAYER_TRANSPARENT_DECAL the shadows); driving cars are objects (`bhvE64Traffic`, the drivable car's model, paint
  from the paints the level prepared, wheels turned by `oE64TrafficSpin`, Mario can stand on them) at most
  `LIFE_MAX_CARS` (5). Worlds: people, birds and cars shift with the frame (`e64_life_shift` from shift_world); a recentre drops them
  all. `gE64Life` (e64.h `struct E64LifeState`) exports the counters for tests (tests/n64/emu/life_look.py) and, since
  the crowd update, `peopleAt` / `personSize` / `maxPeople` (0x78: the people's array, tests/n64/emu/life_jitter.py
  reads x/y/z at 24/28/32, mode at 0, the drawn model `lod` at 10: 0 near, 1 far, 2 not drawn), `apart` (0x80, pairs
  that stepped apart) and `lodSwaps` (0x84). The life code
  (e64_life.o) links into the engine segment (sm64.ld.patch, beside e64_plane / e64_cworld), outside the 1 MB main
  segment IPL3 copies.
- LF5 **Hits** (`base/src/earth64/e64_life.h`, the weapons call it; level units, Mario's frame):
  `s32 e64_life_hit_sphere(x, y, z, r, s16 dirYaw, s32 kind)` hits every townsperson whose body (a vertical segment 22
  to 142 x scale, radius 24 x scale x wide) is within r; returns how many. `s32 e64_life_hit_ray(ox, oy, oz, dx, dy,
  dz, range, width, kind, f32 *hitOut)` hits the first body the ray passes within width of, up to range (d need not
  be unit; walls are the caller's: range = the distance to the wall); returns 1 and writes the entry point to hitOut.
  `E64_HIT_KATANA` 1 (kills), `E64_HIT_SHOTGUN` 2 (a pellet: two thirds of a life), `E64_HIT_PUNCH` 3 (a third; the
  life finds Mario's own punches and kicks itself from `MARIO_PUNCHING | KICKING | TRIPPING`, 12-frame cooldown per
  person, so a second call for the same punch does nothing). Children are never hit. Every ray call frightens the
  people within 1500 of the shooter. Struct Person is 168 bytes since (mode 6 hurt, 7 running, 8 dead), the array
  24 slots (18 living, 5 bodies, 1 fading). gE64Life 0x88..0xD8: hits, kills, bodies, fleeing, blood, and a test
  hook `req` (1 sphere, 2 ray: reqP 0xA0, reqD 0xAC, reqR 0xB8, reqW 0xBC, reqYaw 0xC0, reqKind 0xC4 -> reqResult
  0xC8, reqHit 0xCC; tests/n64/emu/life_hits.py).
