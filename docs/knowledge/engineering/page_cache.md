# The page cache under a vehicle's speed, and the honest RAM budget (Dec 2026)

Code: `e64_level.c` (the cache: `cache_alloc`, `e64_cache_borrow`; the test knob `gE64CacheCap`),
`base/tools/make_base.mjs` (the budget), `web/js/n64/index.js` `buildBlob` (the generator's rule), `base/limits.json`.
Measure: `tests/n64/emu/vehicle_stress.py` (+ `vehicle_stress.sh`: generate the cities, run each with the cache the
base leaves and with caps).

## How much RAM a level really has

The main pool runs from the end of the framebuffers' segment (`_framebuffersSegmentNoloadEnd`) to `0x80800000`: every
byte the engine segment grows (code, rodata, bss: the weapons, the people) comes out of it. Measured on every build
since (constant across cities and builds):

- before the blob loads the engine has taken `POOL_FIXED` = 637,552 bytes of the pool (`poolFreeBefore` = pool - that);
- the blob's RAM part, its collision pools and cell nodes = the generator's `ramUse`;
- after it the level takes `LEVEL_SPARE` = 415,256 .. 417,200 more (`CACHE_SPARE` 128 KB kept free, the level's
  objects and pools);
- the rest is the page cache (`gE64.cacheSize`).

So `cache = pool - 637,552 - ramUse - ~417,200`. The generator's rule is `ramUse + minPageCache <= ramBudget - ramMargin
(64 KB)`. `limits.json`'s `ramBudget` 4,650,000 had gone stale: it let Manhattan midtown (ramUse 3,105,024) through
with a "1 MB" cache, and the cache was 969 KB in master, 852 KB with the weapons. Now `make_base.mjs` works the budget
out of the built base: `ramBudget = pool - 637,552 - 417,200` (3,977,184 with the weapons, base.json `ramBudgetFrom`),
so it follows the engine's size by itself. A seamless world (blob version 4) keeps `worldRamBudget` 4,650,000 and
`worldMinPageCache` 1 MB: its RAM rule (`worldRamRule`) has not been measured against the pool yet.

## What the cache does under speed

`vehicle_stress.py`: the car carried along the city's roads at 80 units a frame (60 s), the pause map (the cache
lent, given back), the jet held low (1500 over the ground) and fast (~240) on a seeded wander (60 s), in mupen +
GLideN64. Per frame: the chunks not drawn because their page is not resident (all / within 4096 units), page loads,
VIs per game frame, the CPU's frame time.

Chunks missing a frame (car / jet), the cache the base leaves:

| city | master (969 K / 1000 K / 1254 K) | no weapons (958 / 995 / 1242) | weapons, glass HUD (852 / 888 / 1136) | weapons now (872 / 909 / 1156) |
|---|---|---|---|---|
| Manhattan midtown | 50.1 / 46.9 | 49.9 / 65.4 | 57.8 / 69.6 | 55.4 / 69.1 |
| Paris (Opera) | 42.9 / 29.6 | 42.8 / 50.0 | 48.4 / 55.0 | 47.5 / 53.8 |
| Tokyo (Shinjuku) | 24.9 / 30.7 | 25.2 / 54.6 | 30.9 / 59.1 | 29.4 / 58.3 |

Caps (weapons, glass HUD): Manhattan 786 K 60.4 / 73.7, 655 K 65.5 / 80.3, 524 K 70.4 / 86.4; Paris 786 K 53.4 / 59.7,
655 K 58.7 / 66.2, 524 K 64.2 / 72.1.

- **No cliff**: the misses grow smoothly as the cache shrinks (about +5 a frame per 130 KB in Manhattan). A cache
  smaller than the near working set would stick (`cache_alloc` dooms only pages farther than `FAR_PRIO`): not reached
  down to 524 KB.
- **fps / CPU**: the weapons cost none (no weapons 27.4 / 26.8 fps, 28.2 / 29.4 ms in Manhattan; with them the same).
  Master is faster (29.3 / 29.2 fps, 25.4 / 26.0 ms) and misses far fewer chunks on the jet: that gap is the branch's
  base (the townspeople merged), not the weapons -- compare `n` with `m`.
- **Holes**: the misses are visible (shots: buildings missing in the distance from the car); every build has them,
  master too (no build passes `vehicle_stress.py`'s strict gate: a near chunk missing more than 2 frames running).
- The pause map's borrow (`e64_cache_borrow`, ~270 KB) works in every city and build, the cache comes back whole.

## The rule now

`minPageCache` 786,432 for a level: with the 64 KB margin the generator guarantees >= 832 KB, what the densest city
(Manhattan midtown) runs with today, and no level is left with less (before, a level up to ramUse 3.54 M was let
through: a ~480 KB cache, the steep end of the curve above). Smaller cities get all the rest automatically (Tokyo:
1.16 MB). Next lever if the misses matter: not the jet's prefetch (it never gets room, below), not the minimum.

## Room a few pages a frame (A-007, 2026-12-08)

Manhattan midtown, the merged base with the weapons (cache 866 KB), `vehicle_stress.py` 60 s each (mupen):

| | chunks missing a frame | frames with a near one missing | longest run | page loads |
|---|---|---|---|---|
| jet, one doom a frame (as before; `gE64CullOff` 64) | 52.3 | 939 / 1800 | 34 | 3921 |
| jet, now | 42.6 | 763 / 1800 | 63 | 6263 |
| car, one doom a frame | 56.3 | 1800 / 1800 | 1800 | 1358 |
| car, now | 36.6 | 1800 / 1800 | 1800 | 2524 |

- **Why the jet's prefetch was not the lever**: from a low fast jet the visible chunks' pages alone overfill the cache,
  so the prefetched pages (asked for after the visible ones, `PREFETCH_BIAS`) never get room. A prefetch centred
  ahead along the flight path (30 frames, at most 4500 units) gave the same misses within noise (53.3 a frame): taken
  out again.
- **What held the loads back**: the stream thread sat idle (`pagesLoading` 0-1 at the holes) while near chunks
  waited. When the cache is full of pages drawn in the last 3 frames, `cache_alloc` dooms one farther page and the
  loader stopped for that frame (`break`): one page of room a frame. Now a near request (`prio < FAR_PRIO`) that finds
  no room goes on to the next one, which dooms another: up to `MAX_LOADING` a frame. Far requests stop at the first,
  as before. CPU +0.7 ms on the jet run, fps the same (30.0 / 28.9 vs 29.2 for the car).
- The longest jet run of frames with some near chunk missing grew (34 -> 63; not the same chunk), the number of such
  frames fell. Neither part passes the strict gate yet: the visible set of a 1:1 midtown from 18 m over the roofs at
  ~250 km/h does not fit in 866 KB. More room (RAM) or a lighter tier in flight is the next step.
- The misses are visible from the jet: buildings missing at the back of the view, and once a roof's water tower
  standing in the air with its building not loaded (`vehicle_stress.py`'s `jet_hole_N.png` shots).
- `vehicle_stress.py`: the held jet now has test bit 8 (a hit bounces). Since the crash work it blew up on the first
  tower and the jet part ended after 5 frames. `--poke SYM=VALUE,...` sets test knobs after boot (A/B). Pass it as two
  words: zsh does not split `${v:+--poke $v}`, and the poke was silently dropped.

## On foot in Manhattan midtown: coverage before detail (2026-12-08, the short draw distance)

The report: in master (4f583d9), nearly everything in front of Mario was gone at Midtown's spawn. The
same scene generated against three bases, Mario standing at the spawn facing N / E / S / W for 150 frames each
(chunks drawn, in mupen):

| base | cache | drawn | missing | near holes |
|---|---|---|---|---|
| pre-people (charmodels) | 987 KB | 23-31 | 26-66 | 0-22 |
| master 4f583d9 | 846 KB | 17-23 | 44-76 | 8-29 |
| now | 866 KB | 39-57 | 30-58 (11-22 of them near detail with its far version drawn) | 1-6 |

- **Not the flight LOD and not only the RAM.** Pre-people was already short there. The people and weapons cost ~140
  KB of cache and made it worse.
- **The view wants more than the cache holds**: 1.06-1.40 MB of pages from the spawn (`tests/world/page_working_set.mjs`), most
  of it the near ground's `h` tiles (350-565 KB: one 64 KB page per tile chunk since the near ground went 48x32 CI8,
  A-004) and the `g` tiles. CI4 `h` tiles (`--detail-json '{"hiFmt":"ci4"}'`) take 230-310 KB instead: that is a
  generator choice (the A-004 seam) and has not been made here.
- **Whoever came first stayed.** A far request (past `FAR_PRIO`) could never doom a page. A near one could only doom
  pages past `FAR_PRIO`, so once near detail filled the cache, the skyline never came in. At a standstill nothing
  loaded at all (`pagesLoading` 0), even with 250 KB free in fragments.
- **Now** (`e64_level.c`; `gE64CullOff` 128 brings back the old policy):
  - Any request may doom a drawn page more than 512 farther than itself, so a still camera ends up with the nearest
    pages that fit.
  - A page that some far chunk stands in for (its `altPage`: the `h` under a `g`, a `b` under its `bf`; bit set in
    `sDetail` when the level or a world region loads) is asked for `DETAIL_BIAS` (8000) farther than it is. The
    coverage gets the room first; while the detail waits, its far version is drawn.
  - The loader goes on after a request that found no room, up to `MAX_LOADING` attempts a frame.
- **`chunksMissingCovered`** (`gE64` + 72): missing chunks whose far version is drawn. `chunksMissingNear` no longer
  counts them, since they are not holes. The plane's speed cap brakes on holes only.
- In motion (`vehicle_stress.py`, Manhattan, holes = missing minus covered): car 56.0 -> 47.0 a frame, the most near
  holes in one frame 27 -> 14. Jet the same (77.1 -> 78.5 a frame; frames with a near hole 556 -> 549, the longest run
  33 -> 27).
- **Regression check**: `tests/base/test_spawn.py` in `run_all.sh`. It generates `out/scenes/manhattan_midtown` with
  the tree's base and checks the chunks drawn in the 4 directions against `tests/base/spawn_baseline.json` (85 % a
  direction, 90 % in all) and at most 10 near holes a direction. `--rebaseline` writes the baseline from the run.

## Flicker: places, coverage and hysteresis (2026-12-08, the Midtown flicker deep dive)

In the new Manhattan midtown ROM the drawing flickered badly. Code:
`e64_level.c` (places, the page classes, `victim_cost` / `cache_alloc`, the cache regions, `pvs_row`), `blob.js`
(`placeFars`, the places table at header 0x9C). Measure: `tests/n64/emu/flicker.py` + `flickerlib.py` (the flicker
detector), `tests/base/test_flicker.py` (run_all).

### The detector

The base publishes, every frame, a bit per chunk drawn (`gE64DrawnBits`) and a bit per chunk whose page was missing
(`gE64MissBits`; `gE64ChunkBitsFrame` = the frame they are complete for; a world's chunk i of slot s is bit s * 512 +
i). `flicker.py` reads them every game frame over scripted runs (still 10 s, orbit = turning in place 16 s, walk / run
= Mario carried along the streets at 8 / 32 units a frame, fast = the camera at a car's 80, car, jet; `--shots N`
saves frames + an mp4, `M64_RES=1280x960`) and counts what a viewer sees:

- **blinks**: a chunk drawn, gone for at most 30 frames, drawn again -- `page` (its page was missing meanwhile) or
  `cull` (LOD / fog / PVS / frustum); **seen** blinks = those whose chunk stayed well inside the view (80 % of the
  half angles) the whole time it was gone (the rest are frustum exits);
- **tier flips**: a place (far chunk + its near chunks) showing near -> far -> near (or back) within 30 frames while in
  view; **doubles**: a place's two tiers drawn in the same frame (z-fighting ground);
- **holes**: chunks missing with nothing standing in; **far set**: the far chunks drawn and how much that set churns;
- CPU: the game frame's ms (SM64's profiler), `cull_chunks`' split (`gE64CullTicks`, `gE64Prof`: prefetch, loader,
  places), the main pool's least free bytes.

### Diagnosis (master 001aebc, Manhattan midtown, mupen + GLideN64)

| run | blinks / s | holes / frame | ground drawn twice / frame |
|---|---|---|---|
| still | 0 | 38 | -- |
| orbit (turning in place) | 30.7 | 29 | 8.6 |
| walk | 20-75 | 22-44 | (233-4558 double frames) |
| fast | 34 | 14 | |

Causes, each seen in the series and the shots (`out/fl/before/*.mp4`):

1. **Cache thrash**: any request could doom a drawn page 512 farther than itself. Turning in place, the priorities of
   half the pages change every frame: pages were doomed and reloaded every few frames (the `page` blinks: chunks gone
   1-10 frames). With `DETAIL_BIAS` the far tiers and the detail fought for the same room.
2. **Per-chunk tier switches with stand-ins**: a near chunk with its page missing was replaced by its far chunk's
   `altPage` stand-in, chunk by chunk, so a ground tile showed g here and h there, and the `gf` far ground took an `h`
   page as its altPage and was drawn on top of `g` under the camera (the doubles: z-fighting).
3. **No hysteresis**: chunks switched tiers exactly at lodNear / lodFar; the camera's bob moved them back and forth.
4. **No coverage**: nothing guaranteed that the far tier of a place was in RAM before its detail went, so a doomed
   detail page left a hole for the frames until its stand-in came (the 29-38 holes a frame).

### The design

- **Places** (level blobs): a far chunk + the near chunks it stands for make a place (`blob.js placeFars` writes the
  pairing, header 0x9C: a u16 per chunk, its far chunk or 0xFFFF; name pairs h->g, g->gf, b->bf, bs->bsf, car->carf,
  w->wf, q->qf, fo->fof, else > 50 % overlap within the family; without the table the base pairs by overlap). A
  place shows exactly ONE tier: PL_FAR, PL_NEAR (all of its near chunks; nested: gf -> g -> h) or PL_OFF (its parent
  is far). It turns near inside lodNear only when every near page is in RAM, and back far only beyond lodNear +
  `PLACE_HYST` (1024) once its far page is in. No mix, no double, no hole.
- **Page classes**: COVER (a far tier, or something drawn far out with nothing coarser) is asked for at `COVER_K` (0.35)
  of its distance and never doomed while drawn; FB (detail with a far tier) may be doomed only when its places' far
  tier is in RAM (`page_fallback_ok`); NOFB (detail with nothing coarser: props) only for a request 3 x `DOOM_MARGIN`
  nearer.
- **Hysteresis on eviction**: a drawn page is doomed only for a visible request at least `DOOM_MARGIN` (2048) nearer,
  never within `MIN_RESIDENT` (45) frames of its load; a doomed page stays drawable until its room is taken
  (`DOOM_FRAMES` 90 un-dooms it); a page doomed for room is not asked for again for `COOL_FRAMES` (150) unless nearer
  than `COOL_NEAR`. A coverage request may take the room of any FB page whose fallback is in.
- **Hysteresis on LOD**: chunks without a place widen their limits by `LOD_HYST` (512) while drawn (last frame's bits);
  groups holding place members are culled only at lodFar + `PLACE_SLACK`.
- **Load order**: the view's requests before the prefetch's (`visWant`), nearest first, up to 2 x `MAX_LOADING` tries
  a frame, at most `MAX_SCANS` (6) window searches; a request that found no room waits `RETRY_FRAMES` (8) or until its
  doomed room is free (`sAllocWait`); windows = the cheapest run of neighbouring pages that may go.

### RAM: what the 8 MB hold, and what the cache got

The map (Manhattan midtown in a level, `out/fl/tools/poolmap.py`-style walk of the main pool's blocks):

| range | what | bytes |
|---|---|---|
| 0x80000400-0x80025C00 | z-buffer | 150 KB |
| 0x80025C00-0x8005C000 | **nothing** (SM64's layout with the Expansion Pak; checked unwritten from power-on through the select screen into a level) | 217 KB |
| 0x8005C000-0x800FA000 | buffers: gfx pools 205 KB, audio heap 200 KB, decompression 53 KB, the RSP's FIFO 124 KB | 632 KB |
| 0x800FA000-0x802DCCF4 | main code + data, engine | 1.9 MB |
| framebuffers | 3 x 150 KB | 450 KB |
| 0x8034D800-0x80800000 | main pool | 4.92 MB |

The pool in the level: SM64 segments 02 (HUD, 100 KB), 04 (group0 + Mario, 201 KB), 03 (common1 + fonts, 203 KB),
object pools ~80 KB, the blob's RAM part 1.16 MB (collision data 281 KB, map 66 KB, resident textures + DLs + life
428 KB, PVS 310 KB, chunk table 47 KB, page table 22 KB), the surfaces 1.29 MB (25,973 + 1000 for objects x 48 B), the
cell nodes 624 KB, the car paints ~70 KB, sPages + places 74 KB, then the cache, and `CACHE_SPARE` 128 KB that nothing
took (the stress runs' least free pool was exactly 131,088 bytes in every run: car, jet, walk, run).

The cache now has up to four regions (`CACHE_REGIONS`; a page never straddles two):

- the free 217 KB below the buffers segment (`gE64CullOff` 512 off);
- the level's **collision data** (281 KB in Midtown): read once by `load_area_terrain`, which runs after `cache_init`,
  so the region is locked until the area's terrain is that data and `gEnvironmentRegions` points at the manager's
  copy of the water boxes (`regions_unlock`, `collision_end` finds its end; special objects in it: not used);
  `gE64CullOff` 1024 off;
- the level's **PVS bits** (~300 KB): the rows are read from the ROM (`pvs_row`: the camera's row at once with a
  high-priority PI read, its 8 neighbours one a frame in the background, 16 slots); `gE64CullOff` 2048 off;
- the pool's rest, with `CACHE_SPARE` 16 KB instead of 128 KB.

Midtown's cache: 866 KB (master) -> 1.41 MB with the gap, the collision data and the small spare -> **1.75 MB** with
the PVS bits too (the camera waited for a PVS row 2-6 times in a 10 s run).

### Collision streaming: evaluated, not done (yet)

The next big lever is the 1.87 MB of collision (25,973 surfaces x 48 B + 70,990 cell nodes x 8 B, + 1000 surfaces and
7000 nodes of slack for the objects). Measured from Midtown's collision data (200 random spots, surfaces whose box
lies within R of the spot, horizontally):

| R | surfaces p50 / p95 / max | RAM p95 (surfaces + nodes) |
|---|---|---|
| 3072 | 918 / 1505 / 1719 | 142 KB |
| 4096 | 1496 / 2339 / 2596 | 205 KB |
| 6144 | 3392 / 4650 / 4841 | 359 KB |

So a window of 4096 around Mario, double-buffered while it moves, would hold the collision in ~0.4 MB instead of
1.87: ~1.4 MB more page cache (twice today's). It was not done in this pass, because it is not yet safe:

- everything that asks for a floor or a wall outside the window would find none: the parked and driving cars
  (`e64_car.c`, `e64_life.c` traffic), the people and birds that snap to the ground, coins and stars that settle,
  the camera's collision, the jet's terrain / crash checks at 250 km/h (it crosses 4096 units in ~20 frames), the
  map's and the plane's ground queries; each needs an audit or a window of its own;
- the window has to be rebuilt as Mario moves: reloading ~2300 surfaces costs ~3-5 ms of CPU in one frame (spread
  over frames it needs a region-sorted collision from the generator, as the worlds have);
- the seamless worlds (blob v4, `e64_world.c`) already do exactly this per region, with their objects tracked per
  window (`WORLD_MAX_WINDOW_OBJECTS`). The sound way for a big city is the world format's machinery applied to a
  level's collision (regions cut by the generator, loaded in `e64_world.c`'s blocks), not a second implementation.

Collision streaming also conflicts with handing the collision data's RAM to the cache (above): its source would have to
come from the ROM per region, which the region-sorted layout gives for free.

### Two more things the cache needed

- **Fragmentation**: with 1.4 MB the car still waited for 78 KB props pages while 150-300 KB sat idle in 1-28 KB
  pieces between drawn far tiles (`FLICKER_TRACE` dumps). Big pages (>= `BIG_PAGE`, 36 KB) now go to the cache's top,
  small ones fill from the bottom, and a small page takes a big one's room last (+24 cost): car near holes 1.2-2.0 ->
  0.8 a frame. Leading the prefetch along the focus's motion (24 frames) made the car worse (1.35): taken out again.
- **CPU** (mupen counts; the game frame must stay under 33.3 ms): the prefetch's scan of all 1399 pages took ~4-5 ms
  when done in one frame -- it is now spread over `PREFETCH_SPREAD` frames on the ground too (before only in flight);
  a request that found no room waits instead of searching again every frame (`retryAt`); `update_places` skips the
  member checks of places out of their band; the window search computes each page's cost once and finds windows with
  two pointers; `find_gap` skips searches no gap can satisfy (`sMaxGap`); groups of place members are culled at
  lodFar + `PLACE_SLACK` 2048 (6144 cost the jet ~3 ms of chunk tests).

### Results (Manhattan midtown, mupen + GLideN64, `flicker.py`)

| run | master: blinks / s, holes / frame, fps | now: blinks / s (seen), tier flips / s, holes / frame (near), fps |
|---|---|---|
| still | 0, 38, 30 | 0 (0), 0, 0 (0), 30 |
| orbit | 30.7, 29, 30 | 0.4 (0), 0, 0.9 (0.38), 30 |
| walk | 20-75, 22-44, 30 | 0.5 (0.2), 0, 0.01-0.4, 30 |
| run | 23-38, 22-25, 30 | 1.1 (0.6), 0, 0.45 (0.09), 30 |
| fast camera | 34, 14, 29.1 | 3.6 (0.6), 0.1, 1.1 (0.6), 28.1 |
| car | 45.5, 20.3 (near 4.8), 29.9 | 3.3, 0.6, 0.66 (0.48), 29.4 |
| jet (low) | 64, 42.4, 30.0 | 22 (0.7), 0.1, 2.2 (0.22), 26.6 |

- No ground is drawn twice any more (master: 233-4558 frames with a place's two tiers at once). The far set is drawn
  in every frame standing still (16 far chunks, churn 0) and on foot (17-22).
- The remaining blinks are `cull` ones: chunks leaving the frustum (the jet's 22 / s are 97 % frustum exits: "seen"
  0.7), LOD and PVS edges. Page blinks are 0-0.3 / s.
- **fps**: on foot and in the car as before (30 / 29.4). The jet is slower (26.6 vs 30 fps; CPU 30 vs 24 ms) because it
  now draws ~88 chunks a frame with the skyline (48 far chunks) where master drew 47 and missed 42 a frame; `cull_chunks`
  8 -> 15 ms (sets 4.8 -> 8.9, the loader ~4). The next CPU levers: the loader's pick loop over the want list, fewer
  places looked at per frame.
- `tests/base/test_flicker.py` (run_all): still / orbit / walk / run against `flicker.py`'s `LIMITS`.

### The 4 KB the temple merge cost, and the world's chunk bits

- After merging master (the temple, ac65b9a) the pool was 4 KB smaller (master: 4,925,440 -> 4,921,344): the
  temple's 2416 bytes of resident code lived in the main segment's padding before the 4 KB-aligned engine segment,
  and with this branch's code that padding was too small, so the engine and the framebuffers moved up a whole page.
  The linker script now aligns the engine and framebuffer segments to 256 bytes instead of 4 KB
  (`base/patches/sm64.ld.patch`, `ADDR_OR_ALIGN`; nothing maps them page by page): every segment wastes at most 255
  bytes, so resident code costs its own size and never a page, wherever the main segment happens to end (the padding
  trick is no longer needed: the temple's code costs its 2416 bytes on every branch). Merged pool 4,904,960 ->
  4,905,984 with the alignment. The rest of the 4 KB is real code (the temple's and this branch's), paid for many
  times over by the cache's new regions (+880 KB in Midtown).
- The drawn / missing bits (`gE64DrawnBits`, `sPrevDrawn`: the LOD hysteresis of chunks without a place) had 8192
  bits, a world's slot * 512 + index: draw slots 16-24 (9 of the 5x5 window's 25) had no bits, so their chunks had no
  LOD hysteresis at all (and the detector crashed on them). Now `E64_DRAW_SLOTS * E64_SLOT_BITS` (12,800; +1.7 KB) and
  a slot's chunks past its 512 stay out of the next slot's bits (`sSetLim`).

### Far ground skirts (the place borders)

A place on its coarse tier draws `gf_` ground (`farlod.js`): each far tile is meshed on its own at 4x the tolerance
with 450-unit cells, so on a slope its edges part from the neighbour's -- another far tile, or the near ground of a
place still on its near tier -- and the sky shows through the crack. Hallstatt's coarse edges leave the terrain by up to
~550 units (Midtown's by up to ~200). Each far tile's edge piece whose straight line leaves the terrain by 8 units or
more now hangs a skirt (`skirts()`: two triangles facing out, as deep as that error + the near mesh's tolerance + 4).
Facing out, a skirt is seen exactly where it is needed: from the neighbour's side, where this tile's edge is the higher
one; where it is the lower one the neighbour's edge hides the gap. Less than 8 units is under a pixel past the far
ground's 6144. Cost: Hallstatt 3354 skirt triangles (far ground 2145 -> 5499), Midtown 1052; the Hallstatt vista run
(`flicker.py --runs vista`, A/B with and without) 29.4 / 29.3 fps, CPU 25.25 / 25.21 ms: no measurable cost.

### Hallstatt and a 1:1 world (mupen + GLideN64)

Hallstatt (cache 2.22 MB):

| run | blinks / s (seen) | holes / frame | fps |
|---|---|---|---|
| still | 0 (0) | 0 | 30 |
| orbit | 1.35 (0) | 0.26 | 30 |
| walk | 1.4 (0) | 0.11 | 30 |
| run | 6.8 (1.9) | 0.26 | 30 |
| fast camera | 35 (3.6) | 1.22 | 29.4 |
| car | 40.6 (5.1) | 1.37 | 27.9 |
| vista (2500 up, turning) | 0.1 (0.05) | 0.48 | 29.4 |

The seen blinks are cull ones of hill chunks: with the PVS off (`FLICKER_NOPVS=1`) run drops to 0.1 seen / s and fast to
0.7, so they are the PVS's cell edges on the hills (occlusion: the chunk is behind the hill as the camera's cell
changes). The PVS is master's; only its rows now come from the ROM (the camera's own row synchronously, so it never
lags). Left as it is.

Manhattan midtown as a 1:1 world (`generate.mjs --world --mpu 0.01`, `out/fl/nycw.z64`):

| run | blinks / s (seen) | holes / frame (near) | fps |
|---|---|---|---|
| still | 0 (0) | 0 (0); far chunks 60 every frame | 30 |
| orbit | 5.4 (0.1) | 2.4 (0.6) | 29.8 |
| walk | 0.7 (0) | 0.34 (0.03) | 30 |
| run | 0.7 (0) | 1.19 (0.2) | 30 |
| fast camera | 3.0 (0) | 1.49 (0.9) | 29.3 |
| car | 7.7 (0) | 2.8 (0.64) | 28.8 |
| vista | 0.9 (0.2) | 0.59 (0.1) | 29.9 |

- Three detector fixes came out of the world: the runs follow the world's moving frame (`vehicle_stress.woff`: world =
  frame + (cx, cz); before, Mario was put a region off after a rebase and died), the chunk bits cover all 25 draw slots
  (above), and a blink counts as seen only if the chunk begins before the fog is whole (`sC.fogDepth`: past it the
  base culls it, and it would be drawn in the plain fog colour anyway -- 90 % of the world's orbit "seen" blinks were
  chunks 17-19k units out flickering across the fog's end as the camera turned).
- Open in the world: at car speed a ground chunk near the road waits 1-2 s for its page in most frames (world car:
  near holes 0.64 / frame, `vehicle_stress`'s near-wait check fails; the shots show the far ground covering them). A
  world has no places: its coverage is the per-chunk `altPage`. The next lever for worlds is the places' coverage
  layer per region (the generator's place table per region blob) and a prefetch along the car's way.

### Next levers not taken in this pass

- People / weapons / voices out of the pool while unused, finer near-ground pages, CI4 for distant `h` tiles (needs
  the A-004 border texels handled like `farlod.js` does): each a few hundred KB more cache; the measured holes are now
  rare enough that they were not needed for the targets.
- Collision streaming for big levels via the world format (above).
- The jet's CPU (cull_chunks 15 ms with the skyline): the loader's pick loop, fewer places tested a frame.

### Recordings

`out/fl/before/*_mupen1280.mp4` (master: still, orbit, run), `out/fl/after/{still,orbit,run,fast}.mp4`,
`out/fl/after_car/car.mp4`, `out/fl/after_jet/jet.mp4` (mupen + GLideN64 1280x960, `flicker.py --shots`),
`out/fl/v_hall*/vista.mp4` (Hallstatt with / without skirts). Not in the repo.
