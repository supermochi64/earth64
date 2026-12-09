# Seamless worlds (blob version 4)

A normal level fits in ±15000 units, so an area wider than about 300 m is shrunk until it fits. A **world** keeps
Mario at real size (0.01 m per unit) on areas up to about 1.6 km a side (5× the side of a real-size level):

- The compiler builds the whole scene once, in world units (origin = the rectangle's centre, up to ±80000).
- It then cuts the result into square **regions** of `R` units (8192 = 82 m) and writes each region with
  region-local coordinates.
- The game runs in a **frame** centred on one region. It draws the 5×5 regions around that region and keeps
  collision, objects and water for the 3×3 around it.
- When Mario leaves the centre region (plus 1024 units of slack), the frame moves by one region. Everything
  in RAM shifts by `R`, and one row of regions streams in.

This file is the contract between the compiler (`web/js/n64/blob.js`, world mode) and the base
(`base/src/earth64/e64_world.c`). It is binding for both sides.

## Coordinates

- **World units:** the compiler's unit space. x is east and z is south, with the origin at the scene centre;
  y is the same as in a normal level. Values are plain numbers (s32 in the data).
- **Region grid:** `nx × nz` regions, region `(i, j)` covering x ∈ [x0 + i·R, x0 + (i+1)·R) and
  z ∈ [z0 + j·R, z0 + (j+1)·R). The grid is centred: `x0 = -nx·R/2`, `z0 = -nz·R/2`. The region centre is
  `C(i, j) = (x0 + (i+½)·R, z0 + (j+½)·R)`.
- **Region-local:** `world − C(i, j)`.
  - Every coordinate stored for a region is region-local: chunk boxes, page boxes, vertices, collision
    vertices, objects and water boxes.
  - Geometry belongs to the region that holds its box centre: a chunk's box, or for a chunk split by its
    triangles and for collision, each triangle's own box (not its centroid: a long thin triangle's centroid sits
    near one end). It may overhang its region by up to **4096 units** and must fit s16. A triangle wider than
    8192 in x or z is cut at the middle of its longest side until it fits (T-junctions of at most half a unit).
  - The grid is sized from the border **and** all geometry (river water can run past the border).
- **Frame:** the game's coordinates. The frame centred on region `(fi, fj)` is `world − C(fi, fj)`.
  - Region `(i, j)` appears in the frame at the offset `((i−fi)·R, (j−fj)·R)`. All offsets are exact multiples
    of R, and R is a multiple of 1024 (the collision cell size), so a triangle's collision cells do not depend
    on the frame.
  - Draw window: `|i−fi| ≤ 2 && |j−fj| ≤ 2`. Collision window: `|i−fi| ≤ 1 && |j−fj| ≤ 1`. In the frame,
    collision stays within ±(1.5·R + 4096) = ±16384, the collision grid.
- **Start frame:** `(startI, startJ)`, the region holding the spawn. The header's s16 spawn is in the start
  frame.

## Blob layout

The blob is the same RAM part plus ROM pages as version 3, with these differences:

| header field | world blob |
|---|---|
| `version` (0x04) | **4** |
| `chunkTable`, `chunkCount`, `pageTable`, `pageCount` | 0 (chunks and pages belong to regions) |
| `collision` | the death plane only, two triangles at `deathY` covering frame ±16000. It is fixed in the frame and never shifts. |
| `objects`, `objectCount`, `waterBoxes`, `waterBoxCount` | 0 |
| `spawn`, `spawnYaw` | in the start frame |
| `borderX/Z` | 0 (the border is in `E64World`) |
| `pvs` | 0 (a world's own PVS is in `E64World.reserved[2]`, below) |
| `maxPage`, `imageSize`, sky, fog, scrolls, map, name | as in version 3 |
| **0x90** `world` | seg addr (0x0E) of `struct E64World` |

```c
struct E64World {               // in the RAM part, 8-aligned, 0x60 bytes
/*0x00*/ u16 version;           // 1
/*0x02*/ u16 regionSize;        // R (units), a multiple of 1024 (8192)
/*0x04*/ u8 nx, nz;             // regions across x / z (1..64)
/*0x06*/ u8 drawRadius;         // 2: the draw window is 5x5
/*0x07*/ u8 colRadius;          // 1: the collision window is 3x3
/*0x08*/ s32 x0, z0;            // world units of region (0,0)'s min corner
/*0x10*/ s32 spawnX, spawnZ;    // world units
/*0x18*/ u16 startI, startJ;    // the start frame's region
/*0x1C*/ s32 borderX, borderZ;  // the border's half sizes around world (0,0) (units; 0 = none)
/*0x24*/ u16 maxChunks, maxPages;  // the most in one region
/*0x28*/ u32 maxDrawBytes;      // the biggest draw block
/*0x2C*/ u32 maxColBytes;       // the biggest collision block
/*0x30*/ u32 maxWindowSurfaces; // the most surfaces in any collision window (3x3, also at the grid's edges)
/*0x34*/ u32 maxWindowNodes;    // the most cell nodes in any collision window
/*0x38*/ u32 regions;           // seg addr of struct E64Region[nz][nx] (row j, column i: [j * nx + i])
/*0x3C*/ u16 maxWindowObjects;  // the most objects in any collision window (<= 160; cars <= 16 per window:
                                //  the base registers 16 drivable cars at most)
/*0x3E*/ u16 objectTotal;       // objects in the whole world (each region's are objBase .. objBase+count-1)
/*0x40*/ s32 redStarX, redStarZ;  // world units: where the red coins' star appears
/*0x48*/ s16 redStarY;
/*0x4A*/ u8 redCoins;           // red coins in the world (0..8)
/*0x4B*/ u8 redStarParam;       // the star's index (bhvStar behaviour param byte 0)
/*0x4C*/ u8 carVariants;        // bit v set: some car in the world has colour v (param & 7); the base
                                //  prepares those paints at load
/*0x4D*/ u8 pad[3];
/*0x50*/ u32 reserved[4];       // [0] the far layer (v4far.js), [1] the skyline (skyline.js), [2] the world PVS
                                //  (pvs.js computeWorldPvs; ROM offset, 0 none), [3] 0
};

struct E64Region {              // 32 bytes
/*0x00*/ u32 draw;              // ROM offset from the blob's start (16-aligned), 0 = nothing to draw
/*0x04*/ u32 drawSize;          // bytes (a multiple of 16)
/*0x08*/ u32 col;               // ROM offset of the collision block (16-aligned), 0 = none
/*0x0C*/ u32 colSize;           // bytes (a multiple of 16)
/*0x10*/ u16 chunkCount, pageCount;
/*0x14*/ u16 surfaceCount, objectCount;
/*0x18*/ u32 cellNodes;         // its triangles' cell nodes (counted as blob.js encodeCollision counts them)
/*0x1C*/ u16 objBase;           // the world index of its first object
/*0x1E*/ u16 pad;
};
```

### Draw block (ROM, loaded into a RAM slot while the region is in the draw window)

```
struct E64Chunk chunks[chunkCount];   // 24 bytes each, as in v2. Boxes are region-local; page and altPage are
                                      // 1 + an index into this region's page list (0 = none). displayList is a
                                      // seg address: 0x0D inside its page, or 0x0E for the RAM part.
struct E64Page  pages[pageCount];     // 16 bytes each: offset from the blob's start (global), size, local xz box
(padding to 16)
```

The chunk order is the draw order within the region, as in v2.

Page contents are unchanged from v2. Display lists, vertices (region-local) and the page's own textures are
reached through segment 0x0D; resident textures and scroll lists through 0x0E.

### Collision block (ROM, loaded while the region is in the collision window)

```
u16 vertCount; u16 waterCount; u32 triCount; u16 objectCount; u16 pad; u32 pad2;   // 16 bytes
s16 verts[vertCount][3];              // region-local
(pad to 4)
struct { u16 v0, v1, v2; u16 type; } tris[triCount];   // SM64 surface types (no force types); floors with
                                                       // the highest vertex first, as encodeCollision writes them
struct E64Object objects[objectCount];                 // 12 bytes, x/z region-local, y absolute
s16 water[waterCount][6];             // x0 z0 x1 z1 y type, region-local; boxes are clipped to the region
                                      // (at most 16 per region: the base keeps 16)
(padding to 16)
```

There is no death plane in the regions; the header's collision holds it.

### World PVS (ROM, `E64World.reserved[2]`; pvs.js computeWorldPvs, base e64_level.c wpvs_row)

Per region, n x n cells (n = 8: 1024 units); a cell's record says which chunks of the regions within `radius` (2:
the draw window) can be seen from it, with the roofs and the terrain in the way (the level PVS's horizon test).

```
head (16):   u16 version (1), u16 cell, u8 n, u8 levels, u8 radius, u8 0, u16 recMax, u16 0, u32 0
             u32 block[nz][nx]       // ROM offsets from the blob's start, 0 = no sets in that region
block:       u16 recBytes, u16 records, u32 0, u16 index[n * n] (0xFFFF: no set there, everything is drawn),
             padding to 8, records[records] (recBytes each; equal records of a region are stored once)
record:      s16 eyeMax[levels]          // the set of level l holds for an eye up to this height (the cell's
                                         // lowest ground + 4.5 m / 9 m); higher: everything is drawn
             levels x row                // per neighbour region (dj, then di, -radius..radius, only regions of the
                                         // world): ceil(chunkCount / 8) bytes, bit c = its chunk c
             (padding to 8)
```

The base works the row offsets out from the region table's chunk counts and checks `recBytes` against them; a slot
whose region is not one of the world's own (a continuous world's synthesized ones) draws without a set.

## What the base does

- **Loading** (`e64_load_blob`): allocates the world's RAM from the main pool:
  - 25 draw slots (`maxDrawBytes` each)
  - per-slot page states and chunk groups
  - the surface block pool: blocks of 256 surfaces; `ceil(maxWindowSurfaces/256) + 9` blocks
  - its own cell nodes in blocks of 512: `ceil((maxWindowNodes + 2048) / 512) + 10` blocks (the death plane
    takes 2048), each node with a u16 list code
  - a collision staging buffer (`maxColBytes`)
  - the object bookkeeping and the collected bits

  The rest of the pool becomes the page cache, as before.
- **Slots:** region `(i, j)` uses draw slot `(i mod 5, j mod 5)` and collision slot `(i mod 3, j mod 3)`. When
  the window moves, a leaving region frees exactly the slot the entering one takes. The page cache's page
  number is `slot × maxPages + local page`, so the pages of regions that stay keep their state and their
  place in the cache.
- **Each frame**, at the start of `update_objects` (before `clear_dynamic_surfaces`):
  1. Track the objects it spawned. One whose `activeFlags` became 0 was collected; its bit is set and it is not
     spawned again.
  2. If Mario's frame x or z is beyond ±(R/2 + 1024), **rebase** by one region. If he is beyond 1.5·R (a warp,
     a test teleport, the first frame), do a full **recentre**.
  3. Rebase (one frame, ~0.2 ms in mupen64plus), in order:
     - the leaving regions: despawn their objects (not the car Mario drives); their surface and node blocks
       become **dying** (still linked in the grid; their node blocks wait in a chain for marking);
     - the world surfaces do **not** move now: each surface block (256 surfaces) adds the shift to what it
       **owes** (`gE64Pend[2 * block]`, x and z). SM64's floor, ceiling and wall searches (surface_collision.c),
       the camera's `is_behind_surface` and `collide_with_walls`, the shadows' floor plane
       (`find_floor_height_and_data`) and the car's ray add a surface's owed shift to their point
       (`e64_pend()` in surface_collision.h), so an owing surface answers exactly as if it had moved. The dying
       ones never pay (they are freed);
     - shift every object (pos, home, gfx pos, transform), Mario, the car, the camera and the water boxes;
     - move the grid's cell offset (`gCellOffX/Z`, SM64's cell lookups add it and wrap at 32 cells) by R/1024
       cells: the regions that stay keep every node where it is;
     - rebuild `gEnvironmentRegions`; the entering collision regions and draw slots are marked to load.
  4. On the frames after a rebase (`col_service`, one task a frame, ≤ 7 ms): mark the lists that hold dying
     nodes (8000 nodes a frame); unlink the dying nodes from the marked lists (6000 nodes looked at a frame) and
     free their blocks; build the entering regions one at a time, 300 triangles a frame (DMA, surfaces, nodes;
     the last step spawns the objects that were not collected and takes the water); then the kept regions'
     blocks pay what they owe (1800 surfaces a frame: vertices and `originOffset` in place). When nothing owes,
     `gE64PendBytes` is 0 and the searches skip the check. An entering region is at least ~3000 units from Mario.
     Draw slots swap two a frame, once none of their pages is in flight.
  5. A full recentre (the first frame, a warp, a teleport) frees everything, rebuilds the grid and loads both
     windows at once (~260-320 ms; a warp hides it). `rebuild_grid` pays every owed shift first: cells come from
     the vertices.
- **Drawing:** `cull_chunks` walks the 25 slots. For each slot it culls in region-local coordinates (the eye
  minus the slot's offset), with the same distance, fog and frustum tests and the per-slot chunk groups. A
  layer's display list switches regions with `gSPMatrix(translate(offset), MODELVIEW|MUL|PUSH)` … `gSPPopMatrix`.
- **Global coordinates:** the border, the map (radar, pause map, waypoints) and the red-coin star use world
  coordinates, which are the frame coordinates plus the frame centre `C(fi, fj)`.
- **Tests:** `gE64World` exports the frame (`fi`, `fj`, the centre in world units) and the counters (rebases,
  region loads, surfaces, objects). A test can request a teleport in world coordinates (`gE64World.teleport`).
  The base then recentres and places Mario.

## RAM rule (the compiler checks it; detail steps down until it holds)

```
totalSize                                     (the RAM part: header, E64World, region table, resident textures, sky, map, scrolls)
+ 25 * (maxDrawBytes + 24 * P + 3 * maxChunks + 3600)   (draw slots, page states, chunk groups;
                                              P = maxPages rounded up to a power of two)
+ 48 * (maxWindowSurfaces + 9 * 256)          (surface blocks)
+ 10 * (maxWindowNodes + 7680)                (cell node blocks + their list codes)
+ maxColBytes + 16 * maxWindowObjects + objectTotal / 8 + 4096
+ pvsRamBytes                                   (the world PVS: 4 records + the camera region's cell index, blob.js worldPvsRam)
+ minPageCache                                <= ramBudget
```

The ROM image (RAM part + every region's blocks + pages + the map's ROM part) must fit in `maxRomSize −
BLOB_ROM` (~53.5 MB: the blob starts at 10.5 MB (0xA80000) since 9 Dec 2026 evening, 10 MB + 128 KB (0xA20000) earlier that day, 10 MB since 8 Dec 2026 and mupen64plus opens nothing over 64 MB; 9 MB on 7 Dec, 8 MB in early Dec 2026 and 16 MB before).

Ground texture budget (index.js `groundTexBudget`): a world's coarse ground budget grows with its area (up to 16 MB),
but an `--open-border` core (continuous world, CONTINUOUS_WORLD.md) keeps the level budget and its image is capped
at `limits.coreMaxImage` (25 MB; NYC's 10 km extension is 28.5 MB on top of the 9 MB base), so core + extension stay under 64 MB (A-008: the core had grown to 63 MB). When the
image does not fit, the ground shrinks first by its share: coarser tiles, every land tile still near in CI8
(cutting the near budget alone dropped tiles or went CI4 and drew lines, A-004). world_test.mjs checks both.

## Seam check

`node tests/world/ground_seams.mjs ROM [--scene out/scenes/NAME [--mpu 0.01]] [--out DIR] [--json FILE]` runs the
ground display lists of every region in dlsim (near h_, coarse g_ and far gf_ tiers separately), samples the colour
2 units each side of every tile and region border in 600-unit windows and fails when the step across a line, minus
the step in the ground truth (`G.sampleTex`, with --scene), is over the limit (near 18, coarse 22, far 22); it also
compares the near and coarse tiers over 1200-unit squares. Calibration (LSJ 1:1, A-004): before the fix near 28 /
far 96 and 32 lines, after near 16 (a shore cliff), coarse 19.5, far 19 and 0 lines.
