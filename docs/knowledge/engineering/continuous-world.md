# Continuous world and skyline: lessons (Dec 2026)

Contract: docs/CONTINUOUS_WORLD.md. Code: web/js/n64/cworld.js, tools/cworld.mjs, web/js/n64/skyline.js,
base/src/earth64/e64_cworld.{c,h}.

## Budgets: what the ROM really holds
- Baking the whole area at core detail does not fit. A 655 m core (8x8 regions, 4096 px photo) takes **53 MB** of image
  at the default texture budget. Ground textures (`h`/`g` kinds) are ~45 of those MB. A core has to be generated with
  `--limits-json '{"maxRomSize": BLOB_ROM + N}'` so the generator shrinks its texture budget to N.
- Synthesized regions, measured on NYC 10x10 km (14 576 regions, 87 k buildings, 31 k road pieces):
  - Records were 38.4 MB with the 2x2 CI4 photo quadrants (2176 B a region, 31.7 MB of the total).
  - Without the photo they are about 460 B a region (6.7 MB).
  - One 32x32 CI4 a region (flags bit 2, 2.6 m a texel) costs 544 B a region, which comes to about 15 MB for 10x10 km.
  - Use the fine 2x2 only within `fineRadius` regions of the core.
- The far layer (5 levels, 325 tiles) was 16 MB with 12 boxes a region in the finest pages (133 KB the biggest page).
  Capping it at 6 boxes a region halves it.
- The compiler takes ~150 s for 10x10 km, nearly all of it ground textures (3x3 photo samples a texel). Fetching takes
  ~14 min (16 tiles, 2 jobs) and is cached.

## Base ROM space
- Adding e64_cworld.c (22 KB of code) pushed the main segment past 1 MB. It now lives in the engine segment next to
  e64_plane (sm64.ld.patch: `EXCLUDE_FILE(*e64_plane*.o *e64_cworld.o)`).
- After that move the base ROM still passed 8 MB. On 7 Dec 2026 BLOB_ROM moved from 0x800000 to **0x900000**. These
  changed with it:
  - e64.h E64_BLOB_ROM, base/tools/make_base.mjs and base.json.
  - The blob finders, which now look at 10, 9, 8 and 16 MB (10 MB since 8 Dec 2026, voices + people): dlsim.js blobOffset, e64lib.py blob_rom_of, ares_look.py, chars_rom.py, cams.py, ares_prof.py, plane_airfield.py, test_real_map.py
    and browser_world.mjs.
  - ROMs generated before the move have their blob at 8 MB, so they cannot just get the new base spliced in. Generate
    them again.
- On 8 Dec 2026 the character voices (~565 KB ADPCM) and the people merge pushed the base past 9 MB: BLOB_ROM moved to **0xA00000** (same list as above, plus chars_rom.py, cams.py, ares_prof.py, plane_airfield.py, test_real_map.py). NYC 1:1 core + extension is then ~63.1 MB of the 64 MB; the generator caps the image at maxRomSize - BLOB_ROM.
- On 9 Dec 2026 the Moloch v2 + party-duel temple overlay overflowed 10 MB (+64 KB): BLOB_ROM moved by only **128 KB to 0xA20000** (NYC 1:1 has under 1 MB to spare in the 64 MB, so no whole-MB jump). Same list plus the temple tests' finders (test_temple*, temple_probe, temple_music, door_film, moloch_model, party_costumes, ares_temple_fps); every finder keeps the old offsets so older ROMs still open.
- On 9 Dec 2026 (evening) BLOB_ROM moved by 384 KB to **0xA80000**: room (~430 KB) for the temple QA, party music and fight SFX work (only ~52 KB were left). NYC 1:1 keeps ~0.4 MB in the 64 MB (the generator caps the image at maxRomSize - BLOB_ROM). Same finder list; 0xA80000 first, the old offsets kept.

## Skyline (every v4 world)
- The near pass draws only the windows. Without help, a landmark 1 km away (Juche Tower from Kim Il Sung Square)
  is invisible.
- blob.js now appends a skyline block for every world (`E64World.reserved[1]`). It holds:
  - each landmark's far tier (or its mid tier), vertex colours with the texture's mean colour folded in;
  - the tallest buildings (hM >= 30 m, top 160) as prisms of their footprints, simplified to 10 points or fewer.
- Items are grouped by region, one matrix a region. A group is not drawn while its region is in a loaded, non-pending
  draw slot, nor when its box (read from its display list's vertices when the block loads, e64_cworld.c
  `sky_boxes`) is outside the view's sides (Dec 2026; `gE64CW.dbg` 16 turns the test off).
- The far pass's projection starts at the nearest region the near pass leaves undrawn / the near pass's complete-fog
  depth (/ 1.3), not at 12 m: what is nearer is overdrawn after the z clear anyway (`far_near_dist`, dbg 32 off).
- The block costs RAM: the main pool, counted in worldRamUse. The budget is 72 KB, and the least important items drop
  until the block fits.
- The far pass runs for any world with a skyline, even without a far layer. Its haze then comes from the skyline
  header: 0.45 x view distance to max(3 x view, 16 regions).
- Verified on Pyongyang (mpu 0.03), looking from the square (x -12000) and from 41 000 units west: the tower and the
  city's tall blocks show through the haze where the old ROM showed sky.

## Testing pitfalls
- tests/n64/emu/world_look.py puts Mario at the focus point for a frame to measure its floor. Far away, that recentres
  the world on the focus, so the shot is taken in the wrong frame. For far views use absolute-Y shots that keep Mario
  under the camera (tests/n64/emu/world_look_abs.py).
- Splice the base into a ROM together with its ELF. A parallel build may rewrite out/base between the copy of the ROM
  and the copy of the ELF, and then the symbols (gE64CW and the rest) read garbage.

## The jet's invisible body outside the core: an overflowed fog (9 Dec 2026)
- Symptom: outside the core only the jet's canopy and afterburner flame drew (GLideN64, hardware; Glide64mk2 hides
  it). The body was there, all the haze colour against the haze.
- Cause: a world's header fog is "none" = (999, 1000). e64_level.c fog_setup emitted gSPFogPosition(999, 1000):
  the multiplier 128000 / (max - min) = 128000 does not fit its s16 (-3072): every G_FOG list after it is the fog
  colour. Synthesized regions draw without G_FOG, so the ground looked fine; inside the core the paged chunk lists
  set their own (sane) fog last, and the jet inherited that by luck. The far pass's own clamp (fn + 1, or 999 / 1000)
  had the same overflow: the far land was all haze in GLideN64.
- Fix: fog positions at least E64_FOG_MIN_RANGE (4) apart (e64.h), in fog_setup and the far pass.
  tests/n64/emu/cw_jet_look.py flies the jet out of the core and checks the fog its lists see (jet_fogtrace.py).
- Rule: any list drawn with G_FOG inherits the last fog position; never emit one under 4 apart.

## ares freezes are CPU traps (FPE in guMtxF2L)
- Symptom: gGlobalTimer stops, VIs go on. The game thread is in state 1 (stopped by the fault handler). Read
  gGameLoopThread's context over the ares gdb stub: pc at context+0x11C (thread+0x13C), cause at +0x120. Cause
  exccode 15 = floating point exception; FPCSR cause bit 17 (unimplemented operation) = cvt.w.s out of range.
- guMtxF2L converts with cvt.w.s: any matrix element past +-32767 (s15.16) traps on hardware and in ares.
  mupen just writes garbage, so mupen runs never show it.
- Two cases met: (1) objects past 32000 view units when the far plane is raised (rendering_graph_node.c patch now
  skips them); (2) a test teleport across the world left the camera behind -- after the full rebase it sat ~46 000
  units from the frame origin and geo_process_camera's lookat matrix overflowed. The teleport now moves the camera
  along (e64_camera_shift in e64_world.c). Any future warp must do the same.
- Probe script pattern: boot, teleport, then pause and dump the thread context; map pc / ra to symbols with nm -n.

## Later lessons (looks, far cache, v4 far)
- **A cache of equal blocks deadlocks a quadtree.** Blocks all the size of the biggest page meant 512 KB held 5 of
  them. Every ancestor was marked used while its children loaded, so no frontier of children ever fit, and the
  walk stayed on the 2 coarsest tiles with farMissing 0. The look: blurry ground and 160 m slabs.
  - The fix: two block classes, and parents checked without being marked.
  - Watch `farTiles` / `farLoads` in gE64CW: a handful of tiles and few loads from 300 m up means the walk is stuck.
- **Coarse box tiles read as slabs from the air.** A 20 m town is the photo's job; keep boxes for tower clusters only.
- **Roofs from the aerial photo** are cheap (the region texture is already in RAM) and read well on low buildings.
  On towers they look like static, because the camera saw them leaning: use the roof colour there.
- **ares fps after a teleport** includes the whole window loading. Settle about 6 s before measuring. Views still
  differ by where the camera points (26-30 fps); the drive is the honest number.
- **The ROM is full** (61-63 MB of 64 with life 1.1 MB and map 1.3 MB). Finer far ground (4x4-region finest tiles)
  would cost about 3 MB more.

## Washington, D.C. (Dec 2026, branch dc): a 4.3 km core
- The area: 10 x 10 km round the Mall (S 38.844767, W -77.085448, N 38.935233, E -76.970052; 4 x 4 tiles).
- The core: 4342 x 2294 m, the Lincoln Memorial to past the Capitol and the White House to the Jefferson Memorial
  (S 38.879669, W -77.0527716, N 38.900331, E -77.0027284; `fetch_scene.mjs --scale real --pixels 8192`, 0.53 m
  imagery). It is ~23 times NYC's 655 m core: 2916 buildings, 6738 roads, 93 water bodies.
- Recipe (on a machine with plenty of RAM; the generate needs `--max-old-space-size=20000`, ~5 GB resident):
  ```
  node --max-old-space-size=20000 tools/generate.mjs --scene out/scenes/cw/dc_core --world --open-border \
       --stats-json out/roms/dc_core.stats.json --rom SM64.z64 --out out/roms/dc_core.z64 --bps none
  node --max-old-space-size=8000 tools/cworld.mjs --world out/scenes/cw/dc10 --core-scene out/scenes/cw/dc_core \
       --core-rom out/roms/dc_core.z64 --core-stats out/roms/dc_core.stats.json --out out/roms/dc.z64
  ```
- The spawn is set by hand in the core's scene.json (`spawn: { x: -1800, z: 75, yaw: 1.5708, source: 'manual' }`:
  metres in the core's frame, yaw in radians with facing = (sin yaw, cos yaw), so 1.5708 faces east): Mario stands
  on the Lincoln Memorial's plaza at the head of the Reflecting Pool, looking down the Mall at the Monument with
  the Capitol behind it.
- What a big core costs, and the fixes it needed:
  - The ground stage alone takes ~3 min (8703 x 4598 texels of 0.5 m, 36 685 trees found in the photo).
  - The planes' run search (planes.js) asks the ground height thousands of times; `deckAt` walked every bridge deck
    on each call: > 30 min. Decks are now in a 4096-unit grid with bounding boxes (level.js).
  - The ground grid's resolution is capped (`capRes = sqrt(w * h / 40e6)`, level.js).
  - Small compact water (under 60 m both ways and no canal / dock by name) is a fountain, not town water: no quay
    walls, flights of steps and ladders round the White House's North Lawn fountain (prep.js).
  - A stray 12 m OSM "lake" under the Capitol's west stairs was taken out of the scene by hand.
- **The DC core does not fit the 25 MB core image at full detail (Dec 9 2026).** Attempt 0 (tex-scale 1): 80 MB;
  tex-scale 0.3: 75 MB with the world PVS, 67 MB without. Where it goes (index.js now logs it when over: chunk kind
  geometry + textures, the textures counted once per page piece, i.e. as stored):
  `b 8.2+17.4 MB, bf 3.7+6.3, h 1.8+7.1, gf 1.6+5.9, bd 3.0+4.1, g 1.1+5.4, p 5.8+0, ta 2.6+2.0; region blocks 4.4;
  world PVS 8.0 MB`. So the buildings' facade textures copied into each page (~28 MB) and the ground (~18 MB) are
  the bulk, not the ground texture budget the fit loop cuts first (cutting it 1 -> 0.3 saved only 5 MB).
- The world PVS (master, nycperf) takes ~23 min in this core and was recomputed by every failing attempt; the fit
  loop now skips it on attempts already over the image (E64_WORLD_PVS_LAST=1 from the start). On a shared, busy box
  an attempt takes 35-40 min, so a 3x overshoot cannot be stepped down one level at a time in an afternoon.
- What would make a 4 km core fit properly (next update): textures shared across pages instead of a copy per page
  (a texture-only page set the pieces of a region reference), or a smaller core (the Mall's 4.3 x 1.2 km strip, the
  White House and the Jefferson Memorial as their own placements in cworld's synthesized ring).

## Main pool at boot (Dec 9 2026, release blocker: the 10 km NYC world hung at boot)
- Cause: the extension's 25 draw slots. cworld's default draw budget (56 KB) puts `maxDraw` at 57 328 B against the
  core's 4448 B, so the slots alone grow by 25 x 52 880 = **1.32 MB**. On top of that `e64_cw_load` took the far
  layer's 512 KB cache *before* the level's own allocations (life, spawns, the level pool, surface pools, map). The
  pool was then short and the boot hung at the level load (frame ~190 after power-on, the emulator stopped producing
  frames). It hung on the promo's 17:48 base and on master alike: no single recent base change did it (master's pool
  only shrank ~13-18 KB that day); the world was simply over the pool. The promo's `--draw-budget 40000` worked
  because it saved 25 x 17 KB = 430 KB.
- Measured on that world with the fix: before the blob the pool has 4 141 520 B free; after everything but the caches
  only ~662 KB are left with maxDraw 57 328 (the page cache then got 646 KB, the far layer nothing).
- Fix in the base: `e64_cw_far_alloc` (e64_cworld.c), called from `cache_init` after every other allocation, sizes
  the far cache to min(farCacheKB, pool - E64_WORLD_MIN_CACHE (576 KB) - spare); below one finest page + 6 coarse
  pages there is no far layer (the skyline still draws). `gE64CW.farCache` / `farWant` (0x48 / 0x4C) report it.
  Unchecked allocations guarded: `world_alloc_groups` (the slot then draws ungrouped / is skipped), `sSpawns`.
- Fix in the generator: tools/cworld.mjs estimates the pool left for the caches (core ramUse from its stats + what
  the extension adds, `CAL` calibrated on this measurement) and, when the far cache + a 576 KB page floor + 32 KB do
  not fit, builds again with a draw budget lowered to fit (each KB of draw budget = 25 KB of RAM). NYC 10 km: 56 KB ->
  36 KB: page cache 802 KB, far cache 311 KB (whole blocks of the 512 KB asked, as before the fix). An explicit `--draw-budget` is kept (with a warning when short).
- Test: `tests/base/test_cw_boot.py` (suite `cw_boot`, full tier): the stored NYC world images (box
  `fast/gencache/cw_nyc10_{d56,fit}.cwtail`, *not* `.tail`: gencache.py evicts those) spliced onto this base, booted
  by `tests/n64/emu/cw_boot.py`; FAIL on a hang, a stopped timer, a page cache under 576 KB, drops, or (fit) no far layer loading.
