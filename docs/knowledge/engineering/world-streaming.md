# Seamless worlds: the compiler side (blob version 4)

The contract is docs/WORLD_STREAMING.md. This page holds the practical lessons from building the encoder
(`web/js/n64/blob.js` encodeWorldBlob), the validator (`dlsim.js` validateWorld) and the step-down in `index.js`.

## How to build one

- `node tools/generate.mjs --scene out/scenes/<name> --world [--mpu 0.01] [--region-size 8192] --rom <SM64> --out out/...`
  sets `scene.world = true` and `metersPerUnit = 0.01` and prints the `world` stats line.
  - Run it inside `systemd-run --user --scope --slice=earth64.slice -p MemoryMax=14G -q node --max-old-space-size=12000`.
  - A Node process in the default background shell runs at SCHED_IDLE on a busy machine (4 % CPU); in the scope it gets a full core.
- Test: `node tests/n64/world_test.mjs` (a 400 m synthetic world, 5 x 5 regions; about 5 minutes).
  It decodes the blob without blob.js and recomputes the window maxima, cell nodes and RAM rule.

## The encoder reuses the level encoder

- encodeBlob's steps are shared functions: `buildPieces` (with an `ox, oz` shift: vertices are made region-local
  *before* quantising), `makePages`, `chooseResident`, `pieceEmitter`, `setAltPages`, `emitScrollsAndSky`.
  The refactor left version 2/3 blobs byte-identical (sha1 of the synthetic level with and without PVS, and unstreamed).
- Everything per region runs on that region's chunks only. So page numbers, altPages and the landmark LOD stand-ins
  are region-local by construction. A stand-in in another region is simply not found (altPage 0), which the contract allows.
- Resident textures are chosen over all regions' pages at once. The RAM room for them comes from the world RAM rule
  (`worldRamUse`) with everything except the textures already known.

## What does not fit a region, and what to do with it

- Region centres are integers (R is even and `x0 = -nx * R / 2`), so collision rounding commutes with the shift.
  Floors, welding and dedup work as in encodeCollision.
- Most level.js chunks are cells of the 2400-unit chunk grid. Buildings, landmarks, water and far ground stay within
  about 3000 units, so assigning by the chunk's box centre is enough for almost everything.
- Not enough on Manhattan:
  - A few chunks of long block buildings (`bd_b_*`) reach more than 4096 units past the region that holds their centre.
  - Single triangles are longer than a region: parapets along a whole block, and landmark collision walls (`lm_wall`)
    over 8000 units long.
- The fix:
  1. A chunk that reaches too far is split by its triangles.
  2. Each triangle goes to the region of its own **box centre**. Using the centroid failed: the long thin parapet
     triangle has its centroid near one end.
  3. A triangle wider than 2 x 4096 in x or z is cut at the middle of its longest side until it fits (`splitWide`).
     Texture coordinates and colours are linear, so the cut is exact. It leaves a T-junction of at most half a unit
     against the neighbour that shares the cut side.
  - 8192 is the right limit: a box centred inside its region reaches at most half its width past the region.
- **The grid is sized from the geometry, not only the border.** Manhattan's river water runs about 6000 units past
  the border towards the horizon. A grid sized from `model.border` alone left that water chunk outside every region.
  The grid now covers the border and every drawn or solid box up to 4096 short of its edge.
- Anything still too far throws an error whose `oversized` lists every offender. More than 64 x 64 regions also throws.
- **The far-scenery ring:** a world has no chunk ring beyond its border. The landscape beyond is painted into the sky
  panorama (skyland.js), which does not depend on the frame. The border skirt (`gs_` chunks) and the border walls are
  ordinary geometry in the edge regions.

## Objects, water, map

- No 200-object cap. Per 3 x 3 window there are at most 160 objects (coins, then blue coins, then 1-ups are thinned
  from the fullest region of the worst window) and at most 16 cars.
- At most 8 red coins in the world.
- The red coins' star (type 7) is not a region object: it goes into E64World (redStarX/Z/Y, param).
- Water boxes are clipped to every region they touch, with at most 16 per region. First, neighbouring boxes of the
  same level and type that share a whole edge are merged; then the smallest are dropped with a warning.
- The map (minimap.js) covers the whole world in world units, with float positions. Its s16 fields are a problem:
  - `E64Map.borderX/Z` are clamped to 32767; the base takes the border from E64World.
  - `E64MapLabel.x/z` are also s16. Worlds store them in steps of 4 units (E64Map flags bit 1, read by the base's
    big map), so every label fits (it used to leave 5 out on Manhattan 750 m, 11 on 1.2 km).
- `halfExtent` (0x38, the car's clamp) is set to 16000, the frame's collision reach.
- Header `flags` bit 0 (has water) is set when any region has water.

## Sizes (Manhattan, real scale)

See the table below. The **48 MB image limit binds, not RAM**:

- A world's RAM use is about 2 MB out of 3.5 MB: 25 small draw blocks, plus a 3 x 3 window of collision that is about
  as big as one normal level.
- The image is mostly ground textures. The near-ground CI4 sub-tiles alone were 23.5 MB on the 750 m scene.
- `buildBlob` scales the ground texture budget with the area, up to `opts.worldTexBudget` (16 MB). It then steps down
  on the image limit as usual (texBudget × ~0.6, plus one detail bump per attempt).
  - Each attempt costs about 2 minutes on the 750 m scene.
  - When the image is over, the bump goes to building detail. That costs triangles without saving much image, so
    lowering the texture and near-ground budgets first would save an attempt.
- `levelHalfExtent`, s16 heights: real scale keeps y in s16 too. The Empire State Building (443 m = 44300 units) is
  still scaled to 73 % by lmplace. Worlds do not lift that limit.

| scene | regions | compile | attempts | detail reached | image | RAM use (rule) | max window surfaces / nodes | max chunks / pages per region |
|---|---|---|---|---|---|---|---|---|
| Manhattan 760 m | 10 x 10 | 440 s | 3 | buildings 2 | 47.5 MB | ~1.98 MB of 3.6 MB | 10083 / 31244 | 112 / 82 |
| Manhattan 1.2 km | 15 x 16 (water past the border) | 825 s | 4 | buildings 3 | 45.0 MB | ~1.73 MB of 3.6 MB | 6891 / 19524 | 109 / 76 |

- These were measured on a loaded machine, in the earth64 scope.
- The first attempts were 74.8 MB (760 m) and 97.1 MB (1.2 km).
- Where the ground ended: 0.28 m per texel (near ground 0.14 m) on the 760 m scene, 0.60 m (near ground 0.30 m) on the 1.2 km scene.
  Both started at 0.20 m and 0.31 m.
- RAM use counts the node term as 10 × (nodes + 7680) (node blocks of 512, the death plane's 2048 nodes).

## The runtime side: making a rebase cheap (base/src/earth64/e64_world.c, Dec 2026)

Measured with `tests/n64/emu/world_walk.py` (glide phases: Mario carried 80 units a frame high over the city;
`gE64World.phase[]` holds each part's ticks). Times are mupen64plus counts (46875 ticks per ms) on manhattan_mid
(760 m, ~7700 surfaces and ~27000 cell nodes in the 3x3 window).

| version | the rebase frame |
|---|---|
| rebuild the whole cell grid, load the 3 entering regions, swap the 5 draw slots (drain the stream) | ~110-120 ms |
| draw slots swapped lazily, once none of their pages is in flight (no drain) | ~100 ms |
| kept regions' nodes relinked from stored cell codes instead of recomputed from their surfaces | ~100 ms (relink alone 26 ms) |
| entering regions loaded one per frame afterwards | ~37 ms (+ 20-26 ms on 3 later frames) |
| wrap-around grid + dying regions + 300 triangles a frame | ~10-15 ms (+ ≤ 4 ms cleaning, ≤ 7 ms building per later frame) |
| **+ surfaces owe the shift (paid later), dying lists marked later** | **~0.1-0.3 ms** (later frames unchanged: ≤ 4.4 ms marking/cleaning, ≤ 7 ms building) |

- The cost is the cell grid, not the DMA (a collision block's DMA is ~1 ms). Every node touched costs: the grid has
  3.5 nodes per surface.
- **Wrap-around grid:** SM64's lookups already `& NUM_CELLS_INDEX`; adding `gCellOffX/Z` (surface_load.c,
  surface_collision.c, the car's ray in e64_car.c) and moving it by R/1024 = 8 cells per rebase makes every kept
  node stay valid. Nothing is relinked.
- **Dying regions:** the leaving regions' nodes stay linked for a few frames. They are shifted with everything else,
  so they sit at their true place in the new frame. A lookup only finds a surface whose x/z it is inside, so these
  extra, real surfaces do no harm, even where their wrapped cells alias the far side of the grid. Shifting them
  too is essential: unshifted they would be ghosts one region off, inside the kept area.
  `col_service` then unlinks them from the lists their node codes marked.
- **Owed shifts (Dec 2026):** at 10-20 ms the rest of the rebase frame was moving ~13000 surfaces (12-15 ms on
  manhattan_mid3, 3 cache lines each) and marking the dying lists (~4.7 ms). Now each 256-surface block keeps the
  shift it owes and every reader adds it to its query point instead: SM64's three list searches
  (surface_collision.c), `is_behind_surface` and `collide_with_walls` (camera.c), the shadow plane in
  `find_floor_height_and_data`, the car's ray (e64_car.c). A floor's height and a wall's push only depend on the
  point relative to the plane, so the answers are exact. `col_service` pays the debts after the loads (1800
  surfaces a frame); dying blocks never pay. The marking moved to `col_service` too (8000 nodes a frame).
  - Gotcha: vanilla's wall search reads `data->x/z` once before the loop, so pushes do not change later walls'
    tests ("Wall Overlaps"). The per-surface correction must start from that copy, not re-read `data->x`.
  - Gotcha for tests: `m->wall` is no measure of wall pushes. An air step keeps only its last quarter step's wall,
    and none when the upper check (y+150) misses but the lower one hits (the ledge-grab branch returns early).
    Compare Mario's x/z move instead.
  - `tests/n64/emu/world_pend.py`: probes 276 points right after a rebase, with `col_service` held (it writes
    `sDirtyNext = 0` every frame, so the service keeps cleaning and nobody pays), then again once all is paid.
    mid3: 270/270 probes hit an owing block, 8 wall pushes, 0 differ; the 1.2 km world: 270/270, 20 pushes, 0.
    Keep the probes west of x 2600: the held entering column's big triangles reach 4096 units over the border.
  - Other direct vertex readers in the decomp (envfx snow/bubbles) use their own arrays, not surfaces. A new
    reader of `surf->vertex*` or `originOffset` with a world position must add `e64_pend(surf)`.
- New regions build only after the dying blocks are free, so the RAM rule needs no room for both. Node blocks of
  512 with an owner byte let the cleaner tell a dying node by its index (`node - sNodes`).
- Check that it is right: after a rebase, the window's node count equals a full rebuild's of the same window
  (25940 both on manhattan_mid region (5,5)).
- Test gotcha: e64lib takes the symbols from `<rom without .z64>.elf`. A stale `mid.elf` next to a re-spliced
  `mid.z64` gives garbage symbol reads that look like a crash. Copy the base ELF to that exact name.

## Runtime tests

- `tests/n64/emu/world_walk.py ROM OUT [--shots]`: boot, stick runs, glides across many borders (each rebase's
  phase costs), teleports to the corners. Checks world-position continuity, floors, `dropped == 0`.
- `tests/n64/emu/world_play.py ROM OUT`: gameplay across borders. A collected coin stays gone after its region
  reloads. A car carried over two borders stays the one Mario drives (it becomes an orphan when its region leaves)
  and is still parked there after he gets out. A death warp brings the world back at the start frame.
- `tests/n64/emu/world_pend.py ROM OUT`: owing surface blocks answer like shifted ones (floors, ceilings, wall
  pushes on a probe grid right after a rebase, then again once all is paid).
- To test a new base against an existing world ROM without recompiling, splice it in: pad
  `out/base/earth64-base.z64` to the ROM's blob start (8 MB now; older ROMs 16 MB), append the old ROM's blob, and copy the ELF to `<rom>.elf`.
- Compile cost (manhattan_mid, 760 m, Node): peak RSS ~2.7 GB, so a browser tab should hold it. Retrying on the
  48 MB image limit by cutting only the ground texture budget by the excess (index.js, worlds) instead of also
  lowering building detail: 2 attempts / 185 s at full detail (41 MB), was 3 attempts / 300 s at buildings 1.

## Vertical room (Dec 2026)

- `FLOOR_LOWER_LIMIT` is -32000 (was -11000) and prep.js lets the ground sink from y -1000 down to
  `GROUND_LOWEST` -28000 when relief + the tallest structure need it (`TOP_Y` 31500, so landmarks get
  `LM_ROOM` = 59500 units = 595 m at real scale). The Empire State Building is now full size at 0.01 m/unit
  (44320 units; the ground sank to -15425); it was 72 %.
- Every "no floor" test must use `NO_FLOOR` -31000 (e64lib): a real floor can lie at -28000. `deathY` is clamped
  to -30500; the car's `floor_at` returns `FLOOR_LOWER_LIMIT`.

## Ground sharpness of big worlds (Dec 2026)

- The photo was the first limit: `planImagery`'s 400-tile cap dropped a 1.2 km area to zoom 18 (0.45 m native,
  resampled to 0.29 m). Worlds now ask for up to 8192 px at ~0.18 m and `maxTiles` 1200 (app.js;
  `fetch_scene.mjs --max-tiles`), so 1.2-1.6 km stay at zoom 19.
- The ROM is the second: at 1.2 km the image wants ~97 MB at full detail against 56 MB. Geometry is ~60 % of it
  (546k triangles, 975k vertices); the ground ~20 MB (coarse CI8 tiles + their palettes + the 64x32 CI4 near
  layer at half the coarse texel). Compressing pages would need CPU decompression on every page arrival, too
  slow for smooth frames, so the ground budget is spent better instead:
  - the coarse tile count counts only tiles not wholly under buildings (level.js `visibleTiles`, summed-area
    table of the building raster): hidden tiles never reached a page, but the texel size assumed they did;
  - a far-ground group of one tile (world tiles are bigger than a 2400-unit chunk) reuses the tile's own
    texture instead of a blurred copy, and the near and far ground chunk share a page (`pageBand`), so it is
    stored once;
  - the world step-down cuts the ground budget by the excess over the textures really in pages
    (`pagedTexBytes`), not all textures made.
- Build cost at 1.2 km: ~14 min and ~4.5 GB peak RSS for 4 attempts in Node.

## ROM size (Dec 2026)

- mupen64plus (the core of RMG, RetroArch's mupen64plus-next and many frontends) opens a 64 MB ROM and refuses a
  65 MB one ("ROM open failed 4"), so 64 MB is the real ceiling.
- The base ROM uses only ~7.6 MB, so the blob now starts at 8 MB (`E64_BLOB_ROM`, make_base.mjs `BLOB_ROM`): a level
  image may be 56 MB instead of 48. Tools and tests find the blob at 8 MB or 16 MB (dlsim.js `blobOffset`,
  e64lib `blob_rom_of`), so older ROMs still read. If the base ever grows past 8 MB, make_base.mjs stops with an error.

## Building a world in the browser (Dec 2026)

Test: `tests/geo/browser_world.mjs` (headless Chrome, run it in the earth64 scope). It sets the Midtown bbox
(manhattan_mid, 760 x 755 m), picks Real 1:1, drops the ROM and generates. Then it checks the download, the "E64L"
magic (at 0x800000, or 0x1000000 on older bases) and version 4, the main thread's longest stall, and page errors.
It writes `out/page_test_world/result.json`. Then run `world_walk.py` on the ROM, with the base ELF copied to
`<rom>.elf`.

- **It works end to end.** The browser-made ROM passes world_walk with 0 problems (boot, stick walks, glides over
  8 rebases, teleports to the corners).
- **Time:** 212 s on the main thread with the 16 MB-blob base (compile ~204 s, Node ~185 s). In the worker it took
  288 s with the 8 MB-blob base: compile 261 s, with z20 imagery, a 51.9 MB level, and a busy machine.
  The browser is not much slower than Node.
- **Memory:** the renderer process peaked at ~2.1-2.8 GB RSS, the same order as Node's 2.7 GB.
  - The page heap sampled through CDP is useless while the compile blocks the main thread: it only answers between
    tasks, so it read 682 MB.
  - Sample the renderer's `/proc/<pid>/status` VmRSS instead. Chrome forks renderers from its zygote, so find them
    through the ppid in `/proc/*/stat`. `/proc/<pid>/task/<pid>/children` misses them.
- **The compile runs in a module Web Worker** (`web/js/n64/worker.js`, wired in `generate_stub.js`).
  - On the main thread, the page froze for ~200 s and the progress line stayed on "Checking the ROM" for 140 s.
    A real user would get Chrome's "Page unresponsive" dialog.
  - In the worker, the longest main-thread stall is 1-4 s (the imagery step and the result hand-off).
  - The compiler is DOM-free and fetches its assets relative to `import.meta.url`, so it runs there unchanged.
    The scene clones into the worker without trouble.
  - **Gotcha:** `res.stats` holds a function (a height sampler), so the result would not clone back. The worker drops
    functions from stats; only `{ rom, bps, stats }` crosses, and the ROM/BPS buffers are transferred.
  - `?worker=0` (and `browser_world.mjs --no-worker`) compiles on the main thread.
    A worker that cannot start or take the data also falls back to the main thread.
- **OOM gotcha on this machine:** earth64.slice itself is capped at ~9 GB, and every scope in it shares that cap.
  A browser build running beside a Node world build (`--max-old-space-size=12000`) was OOM-killed at 2.1 GB of its
  own. Run them one after the other.
