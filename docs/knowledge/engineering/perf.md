# Performance: what the RSP pays for, and the LODs that keep elevated views at 30 fps

Yardsticks: mupen64plus + GLideN64 (HLE) is at 30 fps everywhere in the world suite; **ares** (cycle-accurate RSP)
is the hard one. Its numbers come from `tests/world/ares_prof.py` (RSP ms of the frame's graphics task, per suite
camera). A 30 fps frame needs the RSP under ~31-32 ms (the CPU's ~20-25 ms runs in parallel).

## The cost model (fitted on ares, Nov 2026)

Measured by A/B ROMs of the same place (only one thing changed) and per-kind skips:

| item | ~cost in ares | notes |
|---|---|---|
| triangle drawn (on screen, front-facing) | 4 us | setup of edges, shade, texture, z |
| triangle sent but rejected / back-facing | ~0 | clip codes are already there: almost free |
| vertex (G_VTX, with fog) | 0.6-1 us | the same whether its triangles are drawn or not |
| one G_VTX command | ~5-8 us | DMA set-up: many small batches are expensive |
| texture load (LoadBlock + syncs) | 5-9 us | the bytes hardly matter (a quarter of the texels: no change) |
| fog (2-cycle + fog in the vertices) | ~8 % | `--no-fog` on Stephansplatz: 39.5 -> 36.2 ms |

So what an elevated view costs is **vertices, G_VTX commands, texture loads and drawn triangles**; triangles that
are off screen or face away cost only through their vertices. Walls are 2 vertices per triangle (every quad has its
own corners: per-face light, texture seams), the ground ~1.5.

Things that did *not* help, measured:
- A bigger guard band (`--clip 6`): no change; ratio 1 is much worse (SM64's default: every edge-crossing triangle is
  clipped).
- Quarter-size far ground textures: no change (bytes are not the cost).
- A G_CULLDL box test in front of every small ground tile (texture load inside): **worse** (+4 ms Bergen roof): the 8
  box vertices and the extra G_VTX per tile cost more than the loads it saves. The box test only pays for blocks of
  16-48 triangles (blob.js cullBlocks: -2 ms on Stephansplatz roof/overview, -0.3..-2 ms in streets).

## The LODs (all beyond 30 x 256 = 7680 units unless said; near versions get lodFar, far ones lodNear)

- **Far ground** (farlod.js `gf_`, from 6144): 4 x 4 near tiles per far tile (was 2 x 2): a sixteenth of the loads.
  A/B shots: a few dozen pixels differ.
- **Buildings** (`bf_` / `bsf_`, buildings.js lodPart + level.js): the facade's storey bands (plinth, lower
  storeys, ground floor, piano nobile, attic) become one band of the middle storeys' texture; roofs, fire walls,
  landmarks, churches and belfries are the same as near. About half the wall triangles and vertices.
- **Water** (`wf_`): each chunk piece of a lake triangle as one fan (no 1200-unit colour grid, no surf bands).
- **Quays** (`qf_`): one quad per wall piece, one ramp per flight of steps, no collision.
- **Forest canopy** (`fof_`): the canopy rebuilt with a quarter of the triangle budget.
- **Blocks** (blob.js `cullBlocks`): a material's triangles in a chunk split k-d into blocks of <= 48 triangles,
  each behind an 8-corner G_CULLDL box test in a called display list (the chunk is culled on the CPU as one sphere).

Results (ares RSP ms, roof / overview, before -> after this round): see the table in the round's commit /
docs/WORLD_QA.md report; e.g. Sydney overview 56.7 -> ~35, Stephansplatz roof 41.8 -> ~36.

## Gotchas found on the way

- **Pieces of one chunk must keep the chunk's box.** blob.js cuts big chunks into pieces to fit pages; with each
  piece's own (smaller) box the base's lodFar/lodNear tests handed near over to far at different distances per
  piece: a hole in the road (seen as fog colour in A/B shots once pieces got split differently). Now every piece of
  a chunk carries the chunk's whole box. Master had 25 split chunks per place that could show this.
- **ares_prof was noisy by +-10 ms** at the same camera: an idle Mario falls asleep and SM64 narrows the field of
  view to 30 degrees (fewer chunks); and a fixed 3 s settle was not enough under load. Now: fov fixed at 45 in the
  test camera (no forced action: ACT_FREEFALL pokes made the game logic 70-85 ms), settle = 90 game frames and the camera standing still where it was
  put. The skip runs (`--skip`) are only comparable when the page cache holds the view (check `missing`).
- Chunk kinds are a 5-bit field (skip mask bit 31 = PVS): CHUNK_KINDS has room for 31; this round added bm, bma,
  bf, bsf, wf, qf, fof (append only; ares_prof reads the list from blob.js).

## Triangle headroom for signs and props

Budget: what is left below ~31 ms of RSP. Each drawn sign quad (2 triangles, 4 vertices, one G_VTX per 8 signs if
batched by material) costs ~13 us; a new texture per sign another ~7 us. Batch signs of a chunk into one material
(an atlas) or the loads dominate.

## 2026-11-29: elevated views to 30 fps (ares)

Measured with ares_prof (`--skip` per kind), cam_cost.mjs `--table --ms` (per kind ~ms estimate) and a PC sampler over
GDB (pause, read the `g` registers, map PC to the ELF symbols).

| change | where | effect |
|---|---|---|
| fog cull: no chunk wholly beyond the depth where the fog is complete (fogFar -> NDC -> eye depth with the frustum's near / far; 16351 units for 986/997) | base cull_chunks | -8..-15 % RSP in roof / overview views; Rome, Hamburg, Stephansplatz, Rocinha to 29.4+ |
| cull_chunks: LOD distance tests before the sphere, `sqrt.s` instead of libm `sqrtf` (a call with an errno branch) | base | the loop was ~half the CPU frame with no PVS (overview): -4 ms CPU everywhere; Zermatt overview 20 -> 30 fps (it was CPU-bound, render 27 ms) |
| LOD distance in 3D (vertical gap to the chunk's box too) | base, fps_model, cam_cost | from a roof / mountain the street below is far: the near ground's 7 cm texels (h: 4 loads + 4 TLUTs per tile) were drawn under every elevated camera. Bergen overview 30.0 -> 19.7 ms, roof -2 ms |
| far roofs untextured (their polygon in the texture's mean colour x the near vertex colour) | buildings.js roofLod | roofs were ~60 % of bf (Hallstatt): no loads, no texture-range cells; -1.5..-2.5 ms |
| far ground at 4x the terrain tolerance (min cell 450) | farlod.js | mountains: ~-1 ms Hallstatt |
| building far LOD from 26 x 256 (66 m, was 77) | level.js | ~-1 ms in roof / street views with many buildings; the fog starts at ~58 m |

Before -> after (ares fps min of the place): Hallstatt 22.5 -> 29.9, Bergen 23.4 -> 30.0, Zermatt 19.9/25 -> 30.0,
Sydney 25.2 -> 29.9, Rocinha 25.8 -> 30.0, Stephansplatz 27.2 -> 30.0, Rome 29.0 -> 29.8+, Hamburg 28.8 -> 29.9.

What did *not* help much / was not taken: hiLod 7 (only the roof view), a darker fog (would cut more by the fog cull but
changes the look), a far-far untextured facade tier (facades lose their windows at 80-100 m, visible in overviews).

Gotchas:
- "CPU 86 ms" (Iowa street2, Stephansplatz street1 at 9.9 fps) was a test artefact: once in a while the position
  write that puts Mario at the next view did not take, and the test camera's wall pull-in (on bit 3) then raycast from
  the new camera to Mario across the whole level: logic 85 ms. Reproduced exactly (camera at street1, Mario at
  street0: 10.1 fps, logic 85.8). ares_prof now checks Mario's position after placing him and places him again.
- A free-falling Mario costs nothing special (logic 7-8 ms while falling from 1500 units in Stephansplatz).

## 2026-11-30: the cull loop per chunk (Zermatt overview CPU-bound again)

After the vegetation, cars and props merges Zermatt's overview fell to 24.7 fps in ares with the RSP at 15.5 ms: the
CPU (32.4 ms) was the limit. Measured by A/B ROMs of the same place (generate.mjs `--detail-json`, ares_prof CPU):

| variant | chunks | CPU ms (overview) |
|---|---|---|
| all | 1667 | 31.4 |
| no trees | 1535 | 31.0 |
| no props | 1387 | 30.0 |
| no trees, no dressing | 1406 | 30.2 |

About **5 us of CPU per chunk per frame** in cull_chunks, drawn or not (the chunk table walk: 24-byte entries, box,
LOD and sphere tests, mostly cache misses). Two fixes:
- **Group cull** (base e64_level.c `build_chunk_groups`): at level load the chunks are sorted by (4096-unit cell,
  lodFar, lodNear); each group gets one box. Per frame a group wholly beyond its lodFar, behind the camera, beyond
  the fog or outside the frustum culls all its chunks with one test; the rest are tested one by one as before and
  marked in a bit set, and a pass over the bits draws them **in chunk order** (draw order inside a layer unchanged).
  Zermatt overview CPU 31.4 -> 28.9 ms (27.0 -> 29.9 fps), street0 21.8 -> 21.5. Memory: 2 bytes per chunk + 1536 x
  32-byte groups. No blob format change.
- **Fewer chunks per tree tier** (vegetation): all tree parts in the alpha layer (trunks, cores: fully opaque texels,
  so the alpha compare keeps them solid), one chunk per tier and cell instead of two; far impostors in 2 x 2 cells.

## Fit loop, groves, far canopy (2026-12-02, full world suite)

- **Detail retries that change nothing.** detailFor's building knobs (simplify x5, min area x8, max buildings /6)
  are all at their caps by buildings level 6: levels 7 and 8 rebuilt the identical level (~30 s each in a big
  city). Tokyo Skytree (2250 buildings) needed 12 attempts and timed out at 600 s under the suite's load. Now:
  buildings stop at 6, a resident-texture cut that moved nothing steps the detail down instead, and more than
  20 % over the RAM budget takes two steps at once: 356 s -> 218 s alone, the same final detail (4/6).
- **"does not fit" lines carry the detail level** (`detail terrain/buildings`), and validateBlob's errors name
  the chunk kind (`chunk 901 (fof): ...`) -- the kind points straight at the generator.
- **s10.5 in the far forest canopy.** forest.js gave over-range triangles their own uv origin, but a far-grid
  triangle down a steep slope (Corcovado) spans > 1024 texels by itself: its leaves are squeezed to fit (far
  LOD, nobody sees the texel density).
- **Stacked trees.** OSM street-tree surveys (NYC) plus the photo's crowns piled 3-4 deep: ground.js now keeps
  crowns apart (centres >= 0.55 x the radius sum), and a tree with touching neighbours gets fewer leaf cards
  (vegetation.js X.cardK from level.js `crowd`).
- **Open: camera inside a crown.** Brooklyn Bridge street1 (Mario under a big park oak, the camera in its
  crown, Manhattan across the river with nothing hidden by the PVS) stays at ~23 fps in ares. Measured: no trees
  29.9 fps (30.4 ms RSP, the view alone is near the limit); cards x0.1 only 24.2; near/mid LOD radius no change;
  crowns not overlapping at all 26.8. The cost is the crown right at the camera (screen-filling alpha cards),
  not the number of triangles -- a fix needs a camera / crown rule, not a tree budget.

## 2026-12-07: the plane high up, and the near pass's CPU (ares, Midtown 1:1 world)

Details and the per-altitude table: plane.md "Frame rate high up". What applies beyond the plane:

- **cull_chunks was ~13 ms of CPU on the ground** in a world (25 draw slots, ~2100 chunks, ~1800 pages), measured
  with osGetCount spans (`gE64CullTicks`): 3.4 ms only to count the chunks per layer (a walk over every slot's chunk
  table each frame, cache misses at 24-byte stride), 1.5-2 ms in the prefetch's walk over every page box. Both now come
  from per-slot data made when the region arrives (`slot_info`): 13.3 -> 8.7 ms, ground CPU 28.0 -> 26.2 ms.
- **The cost model holds high up**: what the RSP pays for is the window's far tiers (bf, gf) once the camera sees all
  of it. Per-kind skips (bf, b, gf, lmm) at 150 / 250 / 400 m: bf 7 / 10 / 18 ms, gf ~3 / 5 / 10 ms. Non-chunk RSP is
  13.4 ms on the ground, 15-18 ms in the plane (the plane model 2.1 ms, Mario 1.3, the radar ~0).
- **Sphere vs box frustum tests**: a box test (p-vertex on 4 planes) after the sphere culled 15-20 % more chunks at
  altitude, all of them off screen: the RSP time did not move (their CULLDL blocks and off-screen triangles were
  nearly free already), the CPU rose 1.3-5 ms (VR4300 FPU latency: ~2-3 us per extra test in ares). Not taken.
- **Measuring in motion**: `ares_plane_high.py` flies on and sleeps in wall time, so the places measured move with
  the host's load; for A/B hold the plane over one spot (re-place it every ~0.45 s in world units: frame units move
  at a rebase) and switch the code paths at run time (`gE64CullOff`). Fast GDB reconnects (every 0.25 s) sometimes
  killed ares; ~2 a second was fine.
- PC sampling through ares' GDB stub is biased (it stops at the recompiler's block boundaries): the prefetch loop
  looked like ~8 ms (measured 1.5-2), the layer count walk looked small (measured 3.4 ms). Time spans settle it.

## 2026-12-09: the dense Manhattan street views (ares, Midtown 1:1 world)

The NYC world ROM (`generate.mjs --scene out/scenes/manhattan_midtown --world --mpu 0.01`) ran at ~20 fps at the
spawn in ares. Views: `tests/n64/emu/nyc_world_views.json` (the spawn looking 4 ways + 4 street views, teleported in
world units); `tests/n64/emu/ares_fps.py` world mode reads the profiler, the cull / floor counters and the objects in
view, and switches code paths at run time (`E64_VARIANTS="name:SYM[+OFF][/W]=I,..."`). A/B runs: keep a copy of each base build, splice the same NYC
blob onto each and measure.

Where the time went (before): **CPU 34-37 ms at the spawn** (render 25-28: the cull 10-12, objects 10-12 of which
shadows 6-8 -- each shadow's find_floor calls scan whole unsorted cell lists, 45-77 floors per 1024 cell, ~100 us a
call in ares); the street views were RSP-bound (36-41 ms).

Result (ares on a loaded desktop, the 8 views): **21.7 / 19.8 fps mean / min before -> 29.6 / 28.5 after**
(per view: emulator-compat.md). GLideN64 stays at 30.0 / 30.0; the temple tour is unchanged.

| change | where | effect |
|---|---|---|
| find_floor memo: a 128-entry hash of (x, y, z) -> floor + height for static surfaces, valid while `gE64StaticGen` is unchanged (bumped by every static surface add / clear, world grid add / clear / dying node unlinked, and every rebase shift) | surface_collision.c / surface_load.c patches, e64_world.c | shadows, Mario and objects ask the same points every frame: spawn CPU 35 -> 27 ms |
| shadow trig: cosf / sinf of the tilt and the down angle only when their inputs change (bit-identical) | shadow.c patch | ~0.5-1 ms CPU |
| draw slots culled whole by their box (behind the eye, beyond the fog, outside a side) before their ~30 group tests | e64_level.c `slot_outside` (`gE64CullOff` 4096 off) | cull 11 -> 9 ms CPU |
| **world PVS** (v4 worlds): per region 8 x 8 cells, which chunks of the 5 x 5 window each can see (the level PVS's horizon test over the roofs and terrain, pvs.js computeWorldPvs; ROM format in WORLD_STREAMING.md) | pvs.js, blob.js, e64_level.c `wpvs_row` (`gE64CullOff` 8192 off) | 30 % of the window's chunks seen on average; drawn chunks 113-122 -> 53-93; RSP -2..-7 ms; 387 KB ROM, 2.6 KB RAM, ~15 s of generation |
| far pass: each skyline group's box (read from its display list's vertices at load) and each far region box list (its region, ground to the tile's top) tested against the view's sides before drawing | e64_cworld.c `sky_boxes` / `box_outside` (`gE64CW.dbg` 16 off) | street views -1..-1.6 ms RSP (5 of 8-9 groups and box lists are out of view) |
| far pass near plane: what is nearer than the nearest region the near pass leaves undrawn (outside the window, a slot not loaded or empty) and than the near pass's complete-fog depth, / 1.3 (a view point at depth z lies within 1.3 z), is drawn over after the z clear anyway: the far projection starts there | e64_cworld.c `far_near_dist` (`gE64CW.dbg` 32 off) | the far tile's ground triangles under the window are rejected instead of drawn |
| far pass guard band: the far list sets E64_CLIP_RATIO itself -- it runs in the background node before the near pass's fog_setup, under init_rsp's FRUSTRATIO_1, so every far tile triangle and skyline tower crossing a screen edge was clipped by the RSP | e64_cworld.c `e64_cw_far` (`gE64CW.dbg` 64 off) | views 4 / 6 (along a street, the skyline at its end): RSP -2.5..-4 ms, 26-27 -> 29-30 fps; with it the far pass's skyline + box lists cost ~0 (all off: no change) |
| car mid model 14-26 m: quadric edge collapse of the full car (body + standing wheels, 1172 -> 560 triangles; the 12-triangle parts -- seats, the windscreen frame, mirrors, bumpers -- kept whole; colour steps > 36 and open edges held by extra planes), painted faces in their own list so a paint copies only those (~4 KB a paint) | base/tools/car_mid.py -> model/car_mid.inc.c, e64_car.c (`gE64CarMid`) | the full car at 15-26 m cost ~1-2 ms; check renders `car_mid.py --check PREFIX [--blue]` |
| the full car body re-batched (same triangles, greedy batches): 1030 -> 969 vertices loaded | base/tools/car_batch.py | lossless, ~0.05 ms a near car, 1 KB a paint |

Measuring traps found:
- **An idle Mario falls asleep** after ~10 s and SM64 narrows the view to 30 degrees: views measured later in a run
  looked cheaper (variant runs "showed" 8 ms savings from tiny kinds). ares_fps now keeps him at the start of his idle
  (`awake`) in every wait and sample.
- ares_fps took the variant's screenshot after restoring the pokes: it now shoots before.
- Fast GDB reconnects under load still reset ares now and then (`ConnectionResetError`): rerun.
- **The order of the views matters**: each teleport leaves the window streaming; a view measured after another one sees
  other slots loaded (slotsCulled 10 vs 15, drawn chunks 24-94 for the same camera). Only compare runs over the same
  view list (ares_ab.sh with the same E64_VIEWS); variants alternate inside one run (base, X, base2, X2).
- With the box shared (load 30-40) one run of a view scatters by +-1.5 ms RSP: repeat and compare means.
- `rdp` (RDP_COMPLETE - queued) equals `rsp` to 0.02 ms in ares: the time is the RSP's (geometry), not fill. The SM64
  panorama (texture rectangles) cost only ~0.5 ms in the street views (a plain gradient instead: -0.5); cutting it
  under the street's horizon was tried and dropped (not worth the code).

What is left (measured per part with run-time switches, after this round):
- **audio ~4.5 ms** of the gfx task's time in every view: the level music plays 11-13 notes (bank 37/38, reverb on),
  two audio tasks per 30 fps frame interrupt the graphics task. Two notes sit at volume 1/1 and 1/256 (inaudible).
- **the far pass**: ~0 after the guard band (skyline and far box lists off: no change in views 4 / 6). Its ~3 ms
  in the street views was RSP clipping: the far list ran before fog_setup under init_rsp's FRUSTRATIO_1.
  Tried and dropped: a world PVS "ring" (per cell, which regions just outside the window it can see; the others'
  skyline groups and box lists made no-ops after the cull: 58 % of the ring seen, +3 KB ROM). In the borderline
  views every far draw left after the view cull was a seen one (5 of 5), so it saved nothing measurable.
- visible chunks ~21 ms spread over every kind (h 3-4, b + parked cars 3-5, bf 2-6, gf ~3, pk ~0-4, ground g 2).
- a full car within 14 m ~1.5-2.5 ms each (the one Mario walks past).
