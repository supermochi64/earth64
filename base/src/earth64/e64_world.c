/**
 * Earth 64: seamless worlds (blob version 4; docs/WORLD_STREAMING.md is the contract with web/js/n64/blob.js).
 *
 * The world is cut into square regions of R units. The game runs in a frame centred on one region (fi, fj):
 * world = frame + C(fi, fj). It draws the 5x5 regions around it (draw slots, drawn by e64_level.c's cull_chunks)
 * and keeps collision, objects and water for the 3x3 (collision slots, here). When Mario leaves the centre region
 * by more than E64_REBASE_SLACK the frame moves by one region: every world surface, object, Mario, the car and the
 * camera shift by R, the regions that left are dropped and the ones that came are loaded. Region (i, j) always uses
 * draw slot (i mod 5, j mod 5) and collision slot (i mod 3, j mod 3): a leaving region frees the slot the entering
 * one takes, and the pages of the regions that stay keep their place in the page cache.
 *
 * Collision: the regions' surfaces live in blocks of 256 (stable addresses while the region stays: Mario's floor
 * pointer and the like stay valid; they are shifted in place), their cell nodes in blocks of 512 of our own. The
 * cell grid wraps around: SM64's cell lookups add gCellOffX/Z (surface_load.c), and a rebase moves that offset by
 * R / 1024 cells, so the regions that stay keep every node where it is. A rebase therefore only shifts coordinates;
 * the regions that left stay linked ("dying": shifted with the rest, so they are where they really are and
 * harmless) until col_service has unlinked them a few hundred cells a frame, and then the regions that came are
 * built a few hundred triangles a frame. SM64's surface pool holds only the header's death plane (fixed in the
 * frame, in every cell) and the objects' dynamic surfaces.
 */
#include <ultra64.h>

#include "sm64.h"
#include "behavior_data.h"
#include "model_ids.h"
#include "surface_terrains.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "e64.h"
#include "e64_cworld.h"
#include "e64_weapons.h"
#include "e64_temple.h"

#define E64_ALIGN16(x) (((x) + 15) & ~15)
#define BLOCK 256                   // surfaces per block
#define WATER_PER_REGION 16
#define NO_BLOCK -1
#define CLAMP(v, lo, hi) ((v) < (lo) ? (lo) : (v) > (hi) ? (hi) : (v))

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
extern struct Surface *sSurfacePool;              // (surface_load.c: the header's death plane, then dynamic ones)

struct E64WorldState gE64World;
struct E64DrawSlot gE64DrawSlots[E64_DRAW_SLOTS];
s32 gE64WorldMaxPages;

static const struct E64World *sW;
static const struct E64Region *sRegions;
static s32 sR;
static s32 sStarted;
// the grid the frame moves on: the world's own, or a continuous world's big grid around it (e64_cworld.c)
static s32 sNX, sNZ, sX0, sZ0, sCoreI, sCoreJ, sCW;
static u32 sPendFrame[E64_DRAW_SLOTS]; // the frame a draw slot stopped being drawn (a synthesized one waits 3)
static u32 sMoveT0;

// collision slots
struct ColSlot {
    s16 i, j;                       // -1: empty
    s16 wantI, wantJ;               // pending: the region it loads on later frames (after a rebase)
    s8 pending;                     // waiting for col_service
    s8 loading;                     // being built from the staged block (sLd)
    s16 firstBlock, lastBlock;      // its surface blocks
    s16 firstNB, lastNB;            // its node blocks
    s16 waterCount;
    s32 surfaces;
    s16 water[WATER_PER_REGION][6]; // frame coordinates
};
static struct ColSlot sCol[E64_COL_SLOTS];

// surface blocks
static struct Surface *sBlocks;
static s16 *sBlockNext;
static u16 *sBlockUsed;
static s32 sBlockCount;
static s16 sFreeBlock;
static s32 *sPend;                  // per block the shift (x, z) it still owes since a rebase (gE64Pend)
static s32 sPendNext;               // the next block shift_service looks at

// cell nodes, in blocks of NBLOCK; a block's owner: a collision slot, NB_STATIC (the death plane) or NB_DYING
#define NBLOCK 512
#define NB_FREE -1
#define NB_STATIC 9
#define NB_DYING 10
#define NUM_LISTS (NUM_CELLS * NUM_CELLS * 3)
static struct SurfaceNode *sNodes;
static u16 *sNodeCode;              // per node its list: (cell z * NUM_CELLS + cell x) * 3 + list (wrapped cells)
static s16 *sNBNext;
static u16 *sNBUsed;
static s8 *sNBOwner;
static s32 sNBCount, sNodesUsed;
static s16 sFreeNB, sStaticFirstNB, sStaticLastNB;

// the regions that left with a rebase: their surface and node blocks until they are unlinked; sMarkNB: dying node
// blocks whose lists are not marked yet (col_service marks them, then cleans)
static s16 sDyingFirst = NO_BLOCK, sDyingNB = NO_BLOCK, sMarkNB = NO_BLOCK;
static u32 sDirty[NUM_LISTS / 32];  // the lists that hold dying nodes
static s32 sDirtyNext = -1;         // the next list to clean (-1: nothing dying)

// the collision block's staging buffer
static u8 *sStage;
static u32 sStageSize;

// the objects the world spawned
struct Tracked {
    struct Object *obj;
    u16 idx;                        // the world object index (collected bits)
    s8 slot;                        // collision slot, -1: an orphan (a car driven out of its region)
    u8 type;
};
static struct Tracked *sTracked;
static s32 sTrackedCount, sTrackedCap;
static u8 *sCollected;
static s32 sRedCollected;

// gEnvironmentRegions: count, then (id x0 z0 x1 z1 y) per box
static s16 *sEnv;
#define ENV_CAP (E64_COL_SLOTS * WATER_PER_REGION)

static inline s32 imod(s32 a, s32 m) {
    a %= m;
    return a < 0 ? a + m : a;
}

/* a baked region (the core's, in big-grid indices) */
static inline const struct E64Region *region_at(s32 i, s32 j) {
    i -= sCoreI, j -= sCoreJ;
    if (sW == NULL || i < 0 || j < 0 || i >= sW->nx || j >= sW->nz) {
        return NULL;
    }
    return &sRegions[j * sW->nx + i];
}

/* (e64_level.c's world PVS) a baked region of the big grid: its entry in the region table / its index there, or
   NULL / -1 (outside the world's own regions: a continuous world's synthesized ones have no PVS) */
const struct E64Region *e64_world_region(s32 i, s32 j) {
    return region_at(i, j);
}

s32 e64_world_core_index(s32 i, s32 j) {
    i -= sCoreI, j -= sCoreJ;
    if (sW == NULL || i < 0 || j < 0 || i >= sW->nx || j >= sW->nz) {
        return -1;
    }
    return j * sW->nx + i;
}

/* a region is there: baked, or synthesized (a continuous world) */
static inline s32 region_exists(s32 i, s32 j) {
    if (i < 0 || j < 0 || i >= sNX || j >= sNZ) {
        return FALSE;
    }
    return region_at(i, j) != NULL || (sCW && e64_cw_has(i, j));
}

static inline s32 col_slot(s32 i, s32 j) {
    return imod(j, 3) * 3 + imod(i, 3);
}

static inline s32 draw_slot(s32 i, s32 j) {
    return imod(j, 5) * 5 + imod(i, 5);
}

static void frame_centre(s32 fi, s32 fj, f32 *cx, f32 *cz) {
    *cx = (f32) (sX0 + fi * sR + sR / 2);
    *cz = (f32) (sZ0 + fj * sR + sR / 2);
}

/* ------------------------------------------------------------------------------------ loading the world */

/* (e64_load_blob, before ALLOC_LEVEL_POOL: everything the world needs comes from the main pool here; what is left
   after the level has loaded becomes the page cache) */
void e64_world_load(struct E64Header *h) {
    s32 s, p, n;
    u32 drawBytes;

    bzero(&gE64World, sizeof(gE64World));
    sW = segmented_to_virtual((void *) h->world);
    sRegions = segmented_to_virtual((void *) sW->regions);
    sR = sW->regionSize;
    sStarted = FALSE;
    sNX = sW->nx, sNZ = sW->nz, sX0 = sW->x0, sZ0 = sW->z0, sCoreI = sCoreJ = 0;
    sCW = e64_cw_load(sW) && e64_cw_dims(&sNX, &sNZ, &sX0, &sZ0, &sCoreI, &sCoreJ);
    sTrackedCount = 0;
    sRedCollected = 0;

    // page numbers: slot * P + local page (P a power of two)
    for (p = 1; p < sW->maxPages; p <<= 1) {
    }
    gE64WorldMaxPages = p;

    drawBytes = E64_ALIGN16(sW->maxDrawBytes);
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        d->i = d->j = -1;
        d->dx = d->dz = 0;
        d->chunks = NULL;
        d->pages = NULL;
        d->chunkCount = d->pageCount = 0;
        d->pending = FALSE;
        d->buf = drawBytes != 0 ? main_pool_alloc(drawBytes, MEMORY_POOL_LEFT) : NULL;
        if (drawBytes != 0 && d->buf == NULL) {
            gE64World.dropped++;
        }
    }
    for (s = 0; s < E64_COL_SLOTS; s++) {
        sCol[s].i = sCol[s].j = -1;
        sCol[s].firstBlock = sCol[s].lastBlock = NO_BLOCK;
        sCol[s].firstNB = sCol[s].lastNB = NO_BLOCK;
        sCol[s].surfaces = 0;
        sCol[s].waterCount = 0;
        sCol[s].pending = sCol[s].loading = FALSE;
    }

    // surface blocks: the most any 3x3 window holds, + one partly used block per region, + spare
    sBlockCount = (s32) ((sW->maxWindowSurfaces + BLOCK - 1) / BLOCK) + E64_COL_SLOTS + 2;
    sBlocks = main_pool_alloc(sizeof(struct Surface) * BLOCK * sBlockCount, MEMORY_POOL_LEFT);
    sBlockNext = main_pool_alloc(E64_ALIGN16(sizeof(s16) * sBlockCount), MEMORY_POOL_LEFT);
    sBlockUsed = main_pool_alloc(E64_ALIGN16(sizeof(u16) * sBlockCount), MEMORY_POOL_LEFT);
    sPend = main_pool_alloc(E64_ALIGN16(2 * sizeof(s32) * sBlockCount), MEMORY_POOL_LEFT);
    if (sBlocks == NULL || sBlockNext == NULL || sBlockUsed == NULL || sPend == NULL) {
        sBlockCount = 0;
        gE64World.dropped++;
    }
    sFreeBlock = NO_BLOCK;
    for (n = sBlockCount - 1; n >= 0; n--) {
        sBlockNext[n] = sFreeBlock;
        sBlockUsed[n] = 0;
        sPend[2 * n] = sPend[2 * n + 1] = 0;
        sFreeBlock = n;
    }
    gE64World.blocksFree = sBlockCount;
    gE64PendLo = (u8 *) sBlocks, gE64Pend = sPend, gE64PendBytes = 0, sPendNext = 0;

    // node blocks: the most any 3x3 window holds + the death plane (2 x 1024 cells), + a partly used block per
    // slot and the death plane's
    sNBCount = (s32) ((sW->maxWindowNodes + 2048 + NBLOCK - 1) / NBLOCK) + E64_COL_SLOTS + 1;
    sNodes = main_pool_alloc(sizeof(struct SurfaceNode) * NBLOCK * sNBCount, MEMORY_POOL_LEFT);
    sNodeCode = main_pool_alloc(sizeof(u16) * NBLOCK * sNBCount, MEMORY_POOL_LEFT);
    sNBNext = main_pool_alloc(E64_ALIGN16(sizeof(s16) * sNBCount), MEMORY_POOL_LEFT);
    sNBUsed = main_pool_alloc(E64_ALIGN16(sizeof(u16) * sNBCount), MEMORY_POOL_LEFT);
    sNBOwner = main_pool_alloc(E64_ALIGN16(sNBCount), MEMORY_POOL_LEFT);
    if (sNodes == NULL || sNodeCode == NULL || sNBNext == NULL || sNBUsed == NULL || sNBOwner == NULL) {
        sNBCount = 0;
        gE64World.dropped++;
    }
    sFreeNB = NO_BLOCK;
    for (n = sNBCount - 1; n >= 0; n--) {
        sNBNext[n] = sFreeNB;
        sNBUsed[n] = 0;
        sNBOwner[n] = NB_FREE;
        sFreeNB = n;
    }
    sStaticFirstNB = sStaticLastNB = NO_BLOCK;
    sNodesUsed = 0;
    sDyingFirst = sDyingNB = sMarkNB = NO_BLOCK;
    sDirtyNext = -1;
    gCellOffX = gCellOffZ = 0;

    sStageSize = E64_ALIGN16(sW->maxColBytes);
    sStage = sStageSize != 0 ? main_pool_alloc(sStageSize, MEMORY_POOL_LEFT) : NULL;

    sTrackedCap = sW->maxWindowObjects + 32;
    sTracked = main_pool_alloc(E64_ALIGN16(sizeof(struct Tracked) * sTrackedCap), MEMORY_POOL_LEFT);
    if (sTracked == NULL) {
        sTrackedCap = 0;
    }
    n = E64_ALIGN16(sW->objectTotal / 8 + 1);
    sCollected = main_pool_alloc(n, MEMORY_POOL_LEFT);
    if (sCollected != NULL) {
        bzero(sCollected, n);
    }
    sEnv = main_pool_alloc(E64_ALIGN16(sizeof(s16) * (1 + 6 * ENV_CAP)), MEMORY_POOL_LEFT);
    if (sEnv != NULL) {
        sEnv[0] = 0;
    }

    gE64World.on = TRUE;
    gE64World.fi = sW->startI + sCoreI;
    gE64World.fj = sW->startJ + sCoreJ;
    frame_centre(gE64World.fi, gE64World.fj, &gE64World.cx, &gE64World.cz);
}

/* (e64_load_blob, after e64_world_load) the first baked object of a type -> TRUE: *out as its region keeps it (x z
   from the region's centre) and that region (big-grid indices). A few small DMAs into the staging buffer, only for
   the regions that have objects */
s32 e64_world_find_object(s32 type, struct E64Object *out, s32 *bi, s32 *bj) {
    s32 i, j, k;

    if (sW == NULL || sStage == NULL || sStageSize < 256) {
        return FALSE;
    }
    for (j = 0; j < sW->nz; j++) {
        for (i = 0; i < sW->nx; i++) {
            const struct E64Region *r = &sRegions[j * sW->nx + i];
            const struct E64RegionCol *hd = (const struct E64RegionCol *) sStage;
            u32 at, end;
            if (r->objectCount == 0 || r->col == 0 || r->colSize < sizeof(struct E64RegionCol)) {
                continue;
            }
            dma_read(sStage, (u8 *) (E64_BLOB_ROM + r->col), (u8 *) (E64_BLOB_ROM + r->col + 16));
            at = r->col + sizeof(struct E64RegionCol) + ((6 * hd->vertCount + 3) & ~3) + 8 * hd->triCount;
            end = at + sizeof(struct E64Object) * hd->objectCount;
            if (end > r->col + r->colSize) {
                continue; // (a damaged block)
            }
            while (at < end) {
                // (a chunk from an 8-aligned ROM address; the objects sit 4-aligned in the block)
                u32 a0 = at & ~7, n = MIN(end - a0, 240), skip = at - a0;
                s32 count = (s32) ((n - skip) / sizeof(struct E64Object));
                const struct E64Object *obs = (const struct E64Object *) (sStage + skip);
                dma_read(sStage, (u8 *) (E64_BLOB_ROM + a0), (u8 *) (E64_BLOB_ROM + a0 + n));
                for (k = 0; k < count; k++) {
                    if (obs[k].type == type) {
                        *out = obs[k];
                        *bi = i + sCoreI, *bj = j + sCoreJ;
                        return TRUE;
                    }
                }
                at += count * sizeof(struct E64Object);
            }
        }
    }
    return FALSE;
}

/* (e64_load_blob, after e64_world_load) the frame starts on another region than the world's start (big-grid
   indices: the temple door's, when Mario comes back out of it) */
void e64_world_start_at(s32 bi, s32 bj) {
    if (sW == NULL || bi < 0 || bj < 0 || bi >= sNX || bj >= sNZ) {
        return;
    }
    gE64World.fi = bi, gE64World.fj = bj;
    frame_centre(bi, bj, &gE64World.cx, &gE64World.cz);
}

void e64_world_manager_init(UNUSED struct Object *manager) {
    gEnvironmentRegions = sEnv;
}

s32 e64_world_red_left(void) {
    s32 left = (sW != NULL ? sW->redCoins : 0) - sRedCollected;
    return left < 0 ? 0 : left;
}

/* ------------------------------------------------------------------------------------ collision */

/* a node of a block chain (a new block when the last is full) -> its index, -1 when none is left */
static s32 node_new(s16 *first, s16 *last, s32 owner) {
    s16 b = *last;
    if (b == NO_BLOCK || sNBUsed[b] >= NBLOCK) {
        s16 nb = sFreeNB;
        if (nb == NO_BLOCK) {
            return -1;
        }
        sFreeNB = sNBNext[nb];
        sNBNext[nb] = NO_BLOCK;
        sNBUsed[nb] = 0;
        sNBOwner[nb] = owner;
        if (b == NO_BLOCK) {
            *first = nb;
        } else {
            sNBNext[b] = nb;
        }
        *last = b = nb;
    }
    sNodesUsed++;
    return b * NBLOCK + sNBUsed[b]++;
}

static void free_node_chain(s16 b) {
    while (b != NO_BLOCK) {
        s16 next = sNBNext[b];
        sNodesUsed -= sNBUsed[b];
        sNBNext[b] = sFreeNB;
        sNBUsed[b] = 0;
        sNBOwner[b] = NB_FREE;
        sFreeNB = b;
        b = next;
    }
}

static void free_surface_chain(s16 b) {
    while (b != NO_BLOCK) {
        s16 next = sBlockNext[b];
        sBlockNext[b] = sFreeBlock;
        sBlockUsed[b] = 0;
        sPend[2 * b] = sPend[2 * b + 1] = 0;
        sFreeBlock = b;
        gE64World.blocksFree++;
        b = next;
    }
}

extern u32 gE64StaticGen; // (surface_collision.c: find_floor's memo, bumped on every change to the static grid)

/* the cells a surface touches, as surface_load.c's lower_cell_index / upper_cell_index count them (50 units of
   margin), with shifts instead of divisions (CELL_SIZE 1024), wrapped by the frame's cell offset */
static void grid_add(struct Surface *s, s16 *first, s16 *last, s32 owner) {
    s32 minX = s->vertex1[0], maxX = minX, minZ = s->vertex1[2], maxZ = minZ, x0, x1, z0, z1, cx, cz, list;
    struct SurfaceNode *part = &gStaticSurfacePartition[0][0][0];

    gE64StaticGen++; // (find_floor's memo: the static grid changes)

    if (s->vertex2[0] < minX) minX = s->vertex2[0];
    if (s->vertex2[0] > maxX) maxX = s->vertex2[0];
    if (s->vertex3[0] < minX) minX = s->vertex3[0];
    if (s->vertex3[0] > maxX) maxX = s->vertex3[0];
    if (s->vertex2[2] < minZ) minZ = s->vertex2[2];
    if (s->vertex2[2] > maxZ) maxZ = s->vertex2[2];
    if (s->vertex3[2] < minZ) minZ = s->vertex3[2];
    if (s->vertex3[2] > maxZ) maxZ = s->vertex3[2];
    minX += LEVEL_BOUNDARY_MAX, maxX += LEVEL_BOUNDARY_MAX, minZ += LEVEL_BOUNDARY_MAX, maxZ += LEVEL_BOUNDARY_MAX;
    if (minX < 0) minX = 0;
    if (maxX < 0) maxX = 0;
    if (minZ < 0) minZ = 0;
    if (maxZ < 0) maxZ = 0;
    x0 = (minX >> 10) - ((minX & 1023) < 50);
    z0 = (minZ >> 10) - ((minZ & 1023) < 50);
    x1 = (maxX >> 10) + ((maxX & 1023) > 1024 - 50);
    z1 = (maxZ >> 10) + ((maxZ & 1023) > 1024 - 50);
    if (x0 < 0) x0 = 0;
    if (z0 < 0) z0 = 0;
    if (x1 > NUM_CELLS_INDEX) x1 = NUM_CELLS_INDEX;
    if (z1 > NUM_CELLS_INDEX) z1 = NUM_CELLS_INDEX;
    list = s->normal.y > 0.01f ? SPATIAL_PARTITION_FLOORS
           : s->normal.y < -0.01f ? SPATIAL_PARTITION_CEILS : SPATIAL_PARTITION_WALLS;
    for (cz = z0; cz <= z1; cz++) {
        s32 row = ((cz + gCellOffZ) & NUM_CELLS_INDEX) * NUM_CELLS;
        for (cx = x0; cx <= x1; cx++) {
            s32 n = node_new(first, last, owner), code;
            if (n < 0) {
                gE64World.dropped++;
                return;
            }
            code = (row + ((cx + gCellOffX) & NUM_CELLS_INDEX)) * 3 + list;
            sNodes[n].surface = s;
            sNodes[n].next = part[code].next;
            part[code].next = &sNodes[n];
            sNodeCode[n] = code;
        }
    }
}

static void grid_clear(void) {
    s32 k;
    struct SurfaceNode *part = &gStaticSurfacePartition[0][0][0];
    gE64StaticGen++;
    for (k = 0; k < NUM_LISTS; k++) {
        part[k].next = NULL;
    }
}

/* the dying node blocks waiting in sMarkNB: their lists are marked for clean_dying, a block at a time until about
   `budget` nodes were marked; each marked block joins sDyingNB (cleaning then starts over from the first list) */
static void mark_dying(s32 budget) {
    while (sMarkNB != NO_BLOCK && budget > 0) {
        s16 b = sMarkNB;
        const u16 *code = &sNodeCode[b * NBLOCK];
        s32 k;
        for (k = 0; k < sNBUsed[b]; k++) {
            sDirty[code[k] >> 5] |= 1u << (code[k] & 31);
        }
        budget -= sNBUsed[b] + 32;
        sMarkNB = sNBNext[b];
        sNBNext[b] = sDyingNB;
        sDyingNB = b;
        sDirtyNext = 0;
    }
}

/* unlink dying nodes from the marked lists until about `budget` nodes were looked at -> TRUE when all are clean
   (the dying blocks are then free) */
static s32 clean_dying(s32 budget) {
    struct SurfaceNode *part = &gStaticSurfacePartition[0][0][0];
    u32 total = (u32) (sNBCount * NBLOCK);

    while (sDirtyNext >= 0 && sDirtyNext < NUM_LISTS && budget > 0) {
        u32 bits = sDirty[sDirtyNext >> 5];
        if (bits == 0) {
            sDirtyNext = (sDirtyNext | 31) + 1;
            continue;
        }
        if (bits & (1u << (sDirtyNext & 31))) {
            struct SurfaceNode *prev = &part[sDirtyNext], *node;
            sDirty[sDirtyNext >> 5] = bits & ~(1u << (sDirtyNext & 31));
            for (node = prev->next; node != NULL; node = node->next, budget--) {
                u32 idx = (u32) (node - sNodes);
                if (idx < total && sNBOwner[idx / NBLOCK] == NB_DYING) {
                    prev->next = node->next;
                    gE64StaticGen++;
                } else {
                    prev = node;
                }
            }
        }
        sDirtyNext++;
    }
    if (sDirtyNext >= NUM_LISTS) {
        free_node_chain(sDyingNB);
        free_surface_chain(sDyingFirst);
        sDyingNB = sDyingFirst = NO_BLOCK;
        sDirtyNext = -1;
    }
    return sDirtyNext < 0;
}

static void shift_block(s32 b);

/* everything from scratch (a full move): the death plane and every loaded region (nothing is dying) */
static void rebuild_grid(void) {
    s32 s, k;

    for (k = 0; k < sBlockCount; k++) {
        if (sPend[2 * k] != 0 || sPend[2 * k + 1] != 0) {
            shift_block(k); // (the cells come from the vertices: they must be where the surfaces really are)
        }
    }
    grid_clear();
    free_node_chain(sStaticFirstNB);
    sStaticFirstNB = sStaticLastNB = NO_BLOCK;
    for (k = 0; k < gNumStaticSurfaces; k++) {
        grid_add(&sSurfacePool[k], &sStaticFirstNB, &sStaticLastNB, NB_STATIC);
    }
    for (s = 0; s < E64_COL_SLOTS; s++) {
        struct ColSlot *cs = &sCol[s];
        s32 b;
        free_node_chain(cs->firstNB);
        cs->firstNB = cs->lastNB = NO_BLOCK;
        for (b = cs->firstBlock; b != NO_BLOCK; b = sBlockNext[b]) {
            struct Surface *base = &sBlocks[b * BLOCK];
            for (k = 0; k < sBlockUsed[b]; k++) {
                grid_add(&base[k], &cs->firstNB, &cs->lastNB, s);
            }
        }
    }
}

static void count_stats(void) {
    s32 s, n = 0;
    for (s = 0; s < E64_COL_SLOTS; s++) {
        n += sCol[s].surfaces;
    }
    gE64World.surfaces = n;
    gE64World.nodes = sNodesUsed;
    gE64World.objects = sTrackedCount;
}

static s32 no_cam_collision(s32 type) {
    switch (type) {
        case SURFACE_NO_CAM_COLLISION:
        case SURFACE_NO_CAM_COLLISION_77:
        case SURFACE_NO_CAM_COL_VERY_SLIPPERY:
        case SURFACE_SWITCH:
            return SURFACE_FLAG_NO_CAM_COLLISION;
    }
    return 0;
}

/* a surface of a collision slot (its block list grows by one block when the last is full) */
static struct Surface *slot_surface(struct ColSlot *cs) {
    s16 *last = &cs->lastBlock;
    s16 b = *last;
    if (b == NO_BLOCK || sBlockUsed[b] >= BLOCK) {
        s16 nb = sFreeBlock;
        if (nb == NO_BLOCK) {
            return NULL;
        }
        sFreeBlock = sBlockNext[nb];
        sBlockNext[nb] = NO_BLOCK;
        sBlockUsed[nb] = 0;
        sPend[2 * nb] = sPend[2 * nb + 1] = 0;
        gE64World.blocksFree--;
        if (b == NO_BLOCK) {
            cs->firstBlock = nb;
        } else {
            sBlockNext[b] = nb;
        }
        *last = b = nb;
    }
    return &sBlocks[b * BLOCK + sBlockUsed[b]++];
}

/* the surface's plane from its (frame) vertices, as read_surface_data makes it -> FALSE when degenerate */
static s32 surface_plane(struct Surface *s) {
    s32 x1 = s->vertex1[0], y1 = s->vertex1[1], z1 = s->vertex1[2];
    s32 x2 = s->vertex2[0], y2 = s->vertex2[1], z2 = s->vertex2[2];
    s32 x3 = s->vertex3[0], y3 = s->vertex3[1], z3 = s->vertex3[2];
    f32 nx = (y2 - y1) * (z3 - z2) - (z2 - z1) * (y3 - y2);
    f32 ny = (z2 - z1) * (x3 - x2) - (x2 - x1) * (z3 - z2);
    f32 nz = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2);
    f32 mag = nx * nx + ny * ny + nz * nz;

    __asm__("sqrt.s %0, %1" : "=f"(mag) : "f"(mag)); // (the FPU's own: libm's sqrtf is a call)

    if (mag < 0.0001f) {
        return FALSE;
    }
    mag = 1.0f / mag;
    s->normal.x = nx * mag;
    s->normal.y = ny * mag;
    s->normal.z = nz * mag;
    s->originOffset = -(s->normal.x * x1 + s->normal.y * y1 + s->normal.z * z1);
    return TRUE;
}

/* ------------------------------------------------------------------------------------ objects */

static s32 collected(s32 idx) {
    return sCollected != NULL && idx < sW->objectTotal && (sCollected[idx >> 3] & (1 << (idx & 7)));
}

static void set_collected(s32 idx, s32 on) {
    if (sCollected == NULL || idx >= sW->objectTotal) {
        return;
    }
    if (on) {
        sCollected[idx >> 3] |= 1 << (idx & 7);
    } else {
        sCollected[idx >> 3] &= ~(1 << (idx & 7));
    }
}

static void untrack(s32 k) {
    sTracked[k] = sTracked[--sTrackedCount];
}

static void despawn(s32 k) {
    struct Object *obj = sTracked[k].obj;
    if (sTracked[k].type == E64_OBJ_CAR) {
        e64_car_forget(obj);
    }
    obj_mark_for_deletion(obj);
    untrack(k);
}

static void spawn_object_of(const struct E64Object *ob, s32 idx, s32 slot, s32 dx, s32 dz) {
    u32 model, arg = 0;
    const BehaviorScript *bhv;
    struct Object *obj;
    u32 p = ob->param;

    if (sTrackedCount >= sTrackedCap || gMarioObject == NULL) {
        gE64World.dropped++;
        return;
    }
    switch (ob->type) {
        case E64_OBJ_CAR:
            model = MODEL_E64_CAR, bhv = bhvE64Car, arg = (p & 0xFF) << 16;
            break;
        case E64_OBJ_YELLOW_COIN:
            model = MODEL_YELLOW_COIN, bhv = bhvYellowCoin;
            break;
        case E64_OBJ_RED_COIN:
            model = MODEL_RED_COIN, bhv = bhvRedCoin;
            break;
        case E64_OBJ_STAR:
            model = MODEL_STAR, bhv = bhvStar, arg = (p & 0xFF) << 24;
            break;
        case E64_OBJ_BLUE_COIN:
            model = MODEL_BLUE_COIN, bhv = bhvE64BlueCoin;
            break;
        case E64_OBJ_1UP:
            model = MODEL_1UP, bhv = bhv1Up;
            break;
        case E64_OBJ_TEMPLE_DOOR:
            model = MODEL_E64_TEMPLE_DOOR, bhv = bhvE64TempleDoor, arg = p & 0xFFFF;    // (its scale: units per metre)
            break;
        default:
            return; // (the red coins' star is E64World.redStar*)
    }
    obj = spawn_object_abs_with_rot(gMarioObject, 0, model, bhv, ob->x + dx, ob->y, ob->z + dz, 0, ob->yaw, 0);
    if (obj == NULL) {
        gE64World.dropped++;
        return;
    }
    obj->parentObj = obj;
    obj->oBhvParams = arg;
    obj->oBhvParams2ndByte = (arg >> 16) & 0xFF;
    obj->oHomeX = obj->oPosX, obj->oHomeY = obj->oPosY, obj->oHomeZ = obj->oPosZ;
    sTracked[sTrackedCount].obj = obj;
    sTracked[sTrackedCount].idx = idx;
    sTracked[sTrackedCount].slot = slot;
    sTracked[sTrackedCount].type = ob->type;
    sTrackedCount++;
}

/* objects whose activeFlags went to 0 since the last frame were collected (unload_deactivated_objects freed them
   at the end of the last update_objects; nothing has spawned into their place yet) */
static void poll_tracked(void) {
    s32 k;
    for (k = sTrackedCount - 1; k >= 0; k--) {
        if (sTracked[k].obj->activeFlags == ACTIVE_FLAG_DEACTIVATED) {
            if (sTracked[k].type != E64_OBJ_CAR) {
                set_collected(sTracked[k].idx, TRUE);
                gE64World.collected++;
                if (sTracked[k].type == E64_OBJ_RED_COIN) {
                    sRedCollected++;
                }
            }
            untrack(k);
        }
    }
}

static s32 car_driven(struct Object *obj) {
    return e64_car_object() == obj && gMarioState->action == ACT_E64_DRIVE;
}

/* ------------------------------------------------------------------------------------ the collision slots */

/* the slot's objects go (not the car Mario drives); its blocks are freed (now) or become dying (a rebase: they
   stay linked until col_service has unlinked them) */
static void unload_col(s32 s, s32 dying) {
    struct ColSlot *cs = &sCol[s];
    s32 k;

    for (k = sTrackedCount - 1; k >= 0; k--) {
        if (sTracked[k].slot != s) {
            continue;
        }
        if (sTracked[k].type == E64_OBJ_CAR && car_driven(sTracked[k].obj)) {
            // Mario drives it out of its region: it stays (an orphan) and is not spawned again meanwhile
            sTracked[k].slot = -1;
            set_collected(sTracked[k].idx, TRUE);
            continue;
        }
        despawn(k);
    }
    if (dying) {
        if (cs->lastBlock != NO_BLOCK) {
            sBlockNext[cs->lastBlock] = sDyingFirst;
            sDyingFirst = cs->firstBlock;
        }
        if (cs->lastNB != NO_BLOCK) {
            s16 b;
            for (b = cs->firstNB; b != NO_BLOCK; b = sNBNext[b]) {
                sNBOwner[b] = NB_DYING; // (still linked; col_service marks their lists, then unlinks them)
            }
            sNBNext[cs->lastNB] = sMarkNB;
            sMarkNB = cs->firstNB;
        }
    } else {
        free_surface_chain(cs->firstBlock);
        free_node_chain(cs->firstNB);
    }
    cs->firstBlock = cs->lastBlock = NO_BLOCK;
    cs->firstNB = cs->lastNB = NO_BLOCK;
    cs->surfaces = 0;
    cs->waterCount = 0;
    cs->loading = FALSE;
    cs->i = cs->j = -1;
}

// the region being built (one at a time: it is in sStage)
static struct {
    s32 slot, next, nv, nt, no, nw, dx, dz, objBase;
    const s16 *verts;
    const u16 *tris;
    const struct E64Object *objs;
    const s16 *water;
    const struct E64Region *r;
} sLd;

/* DMA the region's collision block and start building it in slot s */
static void load_begin(s32 s, s32 i, s32 j) {
    const struct E64Region *r = region_at(i, j);
    struct ColSlot *cs = &sCol[s];
    const struct E64RegionCol *hd;
    u32 size;

    cs->i = i, cs->j = j;
    cs->firstBlock = cs->lastBlock = NO_BLOCK;
    cs->firstNB = cs->lastNB = NO_BLOCK;
    cs->surfaces = 0;
    cs->waterCount = 0;
    cs->loading = FALSE;
    sLd.objBase = r != NULL ? r->objBase : 0;
    if (r == NULL && sCW && sStage != NULL) {
        // a synthesized region: its collision block is made from its record (e64_cworld.c)
        u16 ob = 0;
        size = e64_cw_col(i, j, sStage, sStageSize, &ob);
        if (size == 0) {
            return;
        }
        sLd.objBase = ob;
    } else if (r == NULL || r->col == 0 || r->colSize == 0 || sStage == NULL) {
        return;
    } else {
        size = MIN(r->colSize, sStageSize);
        dma_read(sStage, (u8 *) (E64_BLOB_ROM + r->col), (u8 *) (E64_BLOB_ROM + r->col + size));
    }
    gE64World.colLoads++;
    hd = (const struct E64RegionCol *) sStage;
    sLd.nv = hd->vertCount, sLd.nt = hd->triCount, sLd.no = hd->objectCount, sLd.nw = hd->waterCount;
    sLd.verts = (const s16 *) (sStage + sizeof(struct E64RegionCol));
    sLd.tris = (const u16 *) ((u8 *) sLd.verts + ((6 * sLd.nv + 3) & ~3));
    sLd.objs = (const struct E64Object *) (sLd.tris + 4 * sLd.nt);
    sLd.water = (const s16 *) (sLd.objs + sLd.no);
    if ((u8 *) (sLd.water + 6 * sLd.nw) > sStage + size) {
        gE64World.dropped++; // (a damaged block)
        return;
    }
    sLd.slot = s, sLd.next = 0, sLd.r = r;
    sLd.dx = (i - gE64World.fi) * sR, sLd.dz = (j - gE64World.fj) * sR;
    cs->loading = TRUE;
}

/* up to `budget` more triangles (surfaces + their nodes); the last step adds the water and the objects -> TRUE
   when the region is complete */
static s32 load_step(s32 budget) {
    struct ColSlot *cs = &sCol[sLd.slot];
    s32 k, end = MIN(sLd.nt, sLd.next + budget), flags, s = sLd.slot;

    for (k = sLd.next; k < end; k++) {
        const u16 *t = sLd.tris + 4 * k;
        const s16 *a, *b, *c;
        struct Surface *sf;
        s32 type = t[3];
        if (t[0] >= sLd.nv || t[1] >= sLd.nv || t[2] >= sLd.nv) {
            continue;
        }
        sf = slot_surface(cs);
        if (sf == NULL) {
            gE64World.dropped++;
            k = sLd.nt;
            break;
        }
        a = sLd.verts + 3 * t[0], b = sLd.verts + 3 * t[1], c = sLd.verts + 3 * t[2];
        sf->vertex1[0] = a[0] + sLd.dx, sf->vertex1[1] = a[1], sf->vertex1[2] = a[2] + sLd.dz;
        sf->vertex2[0] = b[0] + sLd.dx, sf->vertex2[1] = b[1], sf->vertex2[2] = b[2] + sLd.dz;
        sf->vertex3[0] = c[0] + sLd.dx, sf->vertex3[1] = c[1], sf->vertex3[2] = c[2] + sLd.dz;
        if (!surface_plane(sf)) {
            sBlockUsed[cs->lastBlock]--; // (degenerate: the slot is taken back)
            continue;
        }
        sf->lowerY = MIN(a[1], MIN(b[1], c[1])) - 5;
        sf->upperY = MAX(a[1], MAX(b[1], c[1])) + 5;
        sf->type = type;
        sf->force = 0;
        sf->room = 0;
        sf->object = NULL;
        flags = no_cam_collision(type);
        if (sf->normal.y <= 0.01f && sf->normal.y >= -0.01f && (sf->normal.x < -0.707f || sf->normal.x > 0.707f)) {
            flags |= SURFACE_FLAG_X_PROJECTION;
        }
        sf->flags = flags;
        cs->surfaces++;
        grid_add(sf, &cs->firstNB, &cs->lastNB, s);
    }
    sLd.next = k;
    if (sLd.next < sLd.nt) {
        return FALSE;
    }

    for (k = 0; k < sLd.nw && k < WATER_PER_REGION; k++) {
        const s16 *w = sLd.water + 6 * k;
        s16 *o = cs->water[cs->waterCount++];
        o[0] = w[5];
        o[1] = MIN(w[0], w[2]) + sLd.dx;
        o[2] = MIN(w[1], w[3]) + sLd.dz;
        o[3] = MAX(w[0], w[2]) + sLd.dx;
        o[4] = MAX(w[1], w[3]) + sLd.dz;
        o[5] = w[4];
    }
    for (k = 0; k < sLd.no; k++) {
        s32 idx = sLd.objBase + k;
        if (!collected(idx)) {
            spawn_object_of(&sLd.objs[k], idx, s, sLd.dx, sLd.dz);
        }
    }
    cs->loading = FALSE;
    return TRUE;
}

static void load_col(s32 s, s32 i, s32 j) {
    load_begin(s, i, j);
    if (sCol[s].loading) {
        load_step(0x7FFFFFFF);
    }
}

static void rebuild_water(void) {
    s32 s, k, n = 0;
    if (sEnv == NULL) {
        return;
    }
    for (s = 0; s < E64_COL_SLOTS; s++) {
        for (k = 0; k < sCol[s].waterCount && n < ENV_CAP; k++, n++) {
            s16 *w = sEnv + 1 + 6 * n;
            const s16 *b = sCol[s].water[k];
            w[0] = (b[0] == 1 ? 50 : 0) + (n % 50); // type 1: toxic gas (ids 50+), else water
            w[1] = b[1], w[2] = b[2], w[3] = b[3], w[4] = b[4], w[5] = b[5];
        }
    }
    sEnv[0] = n;
    gEnvironmentRegions = sEnv;
}

/* ------------------------------------------------------------------------------------ the draw slots */

static void load_draw(s32 s, s32 i, s32 j) {
    struct E64DrawSlot *d = &gE64DrawSlots[s];
    const struct E64Region *r = region_at(i, j);
    u32 size;

    d->i = i, d->j = j;
    d->chunks = NULL, d->pages = NULL;
    d->chunkCount = d->pageCount = 0;
    d->groupCount = 0;
    if (r == NULL && sCW && d->buf != NULL) {
        // a synthesized region: display lists made from its record into the slot (e64_cworld.c)
        e64_cw_draw(d, i, j, E64_ALIGN16(sW->maxDrawBytes));
        gE64World.drawLoads++;
        if (d->chunkCount > 0) {
            e64_world_slot_loaded(s);
        }
        return;
    }
    if (r == NULL || r->draw == 0 || r->drawSize == 0 || d->buf == NULL) {
        return;
    }
    size = MIN(r->drawSize, E64_ALIGN16(sW->maxDrawBytes));
    dma_read(d->buf, (u8 *) (E64_BLOB_ROM + r->draw), (u8 *) (E64_BLOB_ROM + r->draw + size));
    gE64World.drawLoads++;
    d->chunkCount = MIN(r->chunkCount, sW->maxChunks);
    d->pageCount = MIN(r->pageCount, gE64WorldMaxPages);
    d->chunks = (struct E64Chunk *) d->buf;
    d->pages = (struct E64Page *) (d->buf + sizeof(struct E64Chunk) * r->chunkCount);
    if ((u8 *) (d->pages + d->pageCount) > d->buf + size) {
        d->chunkCount = d->pageCount = 0; // (a damaged block)
        gE64World.dropped++;
        return;
    }
    e64_world_slot_loaded(s);
}

/* the draw slots waiting for their new region: swapped when none of their pages is in flight (now = drain first) */
static void service_slots(s32 now) {
    s32 s, n = 0;
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        if (!d->pending || (!now && e64_world_slot_busy(s))) {
            continue;
        }
        if (sCW && gGlobalTimer - sPendFrame[s] < 3 && (d->i >= 0 || d->chunkCount > 0)) {
            // (its old display lists may still be read by the frames in flight: they live in the slot itself)
            continue;
        }
        if (!now && ++n > 2) {
            break; // (two a frame: a rebase's five spread over the next frames)
        }
        e64_world_drop_slot_pages(s, now);
        d->pending = FALSE;
        if (d->wantI < 0) {
            d->i = d->j = -1;
            d->chunkCount = d->pageCount = 0;
        } else {
            load_draw(s, d->wantI, d->wantJ);
        }
        d->dx = (d->i - gE64World.fi) * sR;
        d->dz = (d->j - gE64World.fj) * sR;
    }
}

/* ------------------------------------------------------------------------------------ moving the frame */

/* a block's surfaces pay the shift they owe (in place: their addresses stay, floor pointers stay valid) */
static void shift_block(s32 b) {
    s32 k, px = sPend[2 * b], pz = sPend[2 * b + 1];
    struct Surface *base = &sBlocks[b * BLOCK];
    f32 fx = px, fz = pz;
    for (k = 0; k < sBlockUsed[b]; k++) {
        struct Surface *sf = &base[k];
        sf->vertex1[0] -= px, sf->vertex2[0] -= px, sf->vertex3[0] -= px;
        sf->vertex1[2] -= pz, sf->vertex2[2] -= pz, sf->vertex3[2] -= pz;
        sf->originOffset += sf->normal.x * fx + sf->normal.z * fz;
    }
    sPend[2 * b] = sPend[2 * b + 1] = 0;
}

/* the live regions' blocks that still owe a shift, up to `budget` surfaces (the dying ones never pay: they are
   freed) -> TRUE when one was shifted */
static s32 shift_service(s32 budget) {
    s32 s, b, did = FALSE, owed = 0;
    for (s = 0; s < E64_COL_SLOTS; s++) {
        for (b = sCol[s].firstBlock; b != NO_BLOCK; b = sBlockNext[b]) {
            if (sPend[2 * b] == 0 && sPend[2 * b + 1] == 0) {
                continue;
            }
            if (budget > 0) {
                budget -= sBlockUsed[b] + 16;
                shift_block(b);
                did = TRUE;
            } else {
                owed++;
            }
        }
    }
    if (owed == 0 && sDyingFirst == NO_BLOCK) {
        gE64PendBytes = 0; // (nothing owes: the queries' fast path)
    }
    return did;
}

static void shift_world(f32 sx, f32 sz) {
    s32 s, k, b;
    struct MarioState *m = gMarioState;

    // world surfaces: not moved now (~13000 of them took 12-20 ms); each block owes the shift, the collision queries
    // add it to their point (surface_collision.h e64_pend) and shift_service pays it off later, the dying ones too
    // (still linked until cleaned: they answer where they really are)
    for (s = 0; s <= E64_COL_SLOTS; s++) {
        s32 ix = (s32) sx, iz = (s32) sz;
        for (b = s < E64_COL_SLOTS ? sCol[s].firstBlock : sDyingFirst; b != NO_BLOCK; b = sBlockNext[b]) {
            sPend[2 * b] += ix, sPend[2 * b + 1] += iz;
            gE64PendBytes = (u32) (sizeof(struct Surface) * BLOCK * sBlockCount);
        }
        if (s == E64_COL_SLOTS) {
            break;
        }
        for (k = 0; k < sCol[s].waterCount; k++) {
            sCol[s].water[k][1] -= (s32) sx, sCol[s].water[k][3] -= (s32) sx;
            sCol[s].water[k][2] -= (s32) sz, sCol[s].water[k][4] -= (s32) sz;
        }
    }
    // every object (Mario's too)
    for (k = 0; k < OBJECT_POOL_CAPACITY; k++) {
        struct Object *obj = &gObjectPool[k];
        if (obj->activeFlags == ACTIVE_FLAG_DEACTIVATED) {
            continue;
        }
        obj->oPosX -= sx, obj->oPosZ -= sz;
        obj->oHomeX -= sx, obj->oHomeZ -= sz;
        obj->header.gfx.pos[0] -= sx, obj->header.gfx.pos[2] -= sz;
        obj->transform[3][0] -= sx, obj->transform[3][2] -= sz;
    }
    m->pos[0] -= sx, m->pos[2] -= sz;
    e64_car_shift(sx, sz);
    e64_life_shift(sx, sz);
    e64_weapons_shift(sx, sz);
    e64_camera_shift(sx, sz);
    if (gE64DebugCam.on) {
        gE64DebugCam.pos[0] -= sx, gE64DebugCam.pos[2] -= sz;
        gE64DebugCam.focus[0] -= sx, gE64DebugCam.focus[2] -= sz;
    }
}

/* after a rebase, a little each frame: first the dying regions are unlinked (their blocks come back), then the
   waiting regions are built, one at a time */
#define CLEAN_BUDGET 6000           // nodes looked at a frame
#define LOAD_BUDGET 300             // triangles built a frame
#define MARK_BUDGET 8000            // dying nodes whose lists are marked a frame
#define SHIFT_BUDGET 1800           // surfaces that pay their owed shift a frame

static void col_service(void) {
    s32 s;
    u32 t = osGetCount();

    if (sMarkNB != NO_BLOCK) {
        mark_dying(MARK_BUDGET);
        t = osGetCount() - t;
        if (t > gE64World.phase[6]) {
            gE64World.phase[6] = t;
        }
        return;
    }
    if (sDirtyNext >= 0) {
        clean_dying(CLEAN_BUDGET);
        t = osGetCount() - t;
        if (t > gE64World.phase[6]) {
            gE64World.phase[6] = t; // (the slowest since the last move)
        }
        return;
    }
    if (!sCol[sLd.slot].loading) {
        for (s = 0; s < E64_COL_SLOTS && !sCol[s].pending; s++) {
        }
        if (s == E64_COL_SLOTS) {
            // (nothing to build: the shifts the live regions still owe)
            if (gE64PendBytes != 0 && shift_service(SHIFT_BUDGET)) {
                t = osGetCount() - t;
                if (t > gE64World.phase[7]) {
                    gE64World.phase[7] = t;
                }
            }
            return;
        }
        sCol[s].pending = FALSE;
        load_begin(s, sCol[s].wantI, sCol[s].wantJ);
        if (!sCol[s].loading) {
            return; // (nothing to build)
        }
    }
    if (load_step(LOAD_BUDGET)) {
        rebuild_water();
    }
    count_stats();
    t = osGetCount() - t;
    if (t > gE64World.phase[7]) {
        gE64World.phase[7] = t;
    }
}

/* the frame onto region (nfi, nfj). A rebase (full FALSE, one region over) only shifts: the grid's cell offset
   moves with the frame, what left becomes dying, what came waits for col_service. A full move (the first frame, a
   warp, a test teleport) drops everything and loads the windows now. */
static void move_frame(s32 nfi, s32 nfj, s32 full) {
    s32 s, di, dj, oldFi = gE64World.fi, oldFj = gE64World.fj;
    u32 t0 = osGetCount();

    sMoveT0 = t0;
    gE64World.phase[6] = gE64World.phase[7] = 0;
    nfi = CLAMP(nfi, 0, sNX - 1);
    nfj = CLAMP(nfj, 0, sNZ - 1);
    // 1. collision regions that leave the 3x3, and one half built (it starts again); the waiting ones are marked
    //    again below
    if (full) {
        free_node_chain(sDyingNB);
        free_node_chain(sMarkNB);
        free_surface_chain(sDyingFirst);
        sDyingNB = sDyingFirst = sMarkNB = NO_BLOCK;
        sDirtyNext = -1;
        bzero(sDirty, sizeof(sDirty));
    }
    for (s = 0; s < E64_COL_SLOTS; s++) {
        sCol[s].pending = FALSE;
        if (sCol[s].i >= 0
            && (full || sCol[s].loading || ABS(sCol[s].i - nfi) > 1 || ABS(sCol[s].j - nfj) > 1)) {
            unload_col(s, !full);
        }
    }
    gE64World.phase[0] = osGetCount() - t0;
    // 2. everything in RAM into the new frame; the grid's cells move with it
    if (nfi != oldFi || nfj != oldFj) {
        shift_world((f32) ((nfi - oldFi) * sR), (f32) ((nfj - oldFj) * sR));
        gE64StaticGen++; // (find_floor's memo: frame units name other places now)
        gCellOffX = (gCellOffX + (nfi - oldFi) * (sR >> 10)) & NUM_CELLS_INDEX;
        gCellOffZ = (gCellOffZ + (nfj - oldFj) * (sR >> 10)) & NUM_CELLS_INDEX;
    }
    gE64World.fi = nfi, gE64World.fj = nfj;
    frame_centre(nfi, nfj, &gE64World.cx, &gE64World.cz);
    gE64World.phase[1] = osGetCount() - t0;
    // 3. collision regions that came
    if (full) {
        rebuild_grid(); // (the death plane: nothing else is loaded now)
    }
    for (dj = -1; dj <= 1; dj++) {
        for (di = -1; di <= 1; di++) {
            s32 i = nfi + di, j = nfj + dj;
            if (!region_exists(i, j)) {
                continue;
            }
            s = col_slot(i, j);
            if (sCol[s].i != i || sCol[s].j != j) {
                if (full) {
                    load_col(s, i, j);
                } else {
                    // (at least 3000 units from Mario: col_service builds it over the next frames)
                    sCol[s].wantI = i, sCol[s].wantJ = j, sCol[s].pending = TRUE;
                }
            }
        }
    }
    gE64World.phase[2] = osGetCount() - t0;
    gE64World.phase[3] = osGetCount() - t0;
    rebuild_water();
    count_stats();
    gE64World.phase[4] = osGetCount() - t0;
    // 4. the draw window: a slot whose region changes swaps once its pages in flight have landed (waiting for the
    //    whole stream here cost ~100 ms a rebase); a full move drains and swaps everything now
    for (dj = -2; dj <= 2; dj++) {
        for (di = -2; di <= 2; di++) {
            s32 i = nfi + di, j = nfj + dj;
            struct E64DrawSlot *d;
            if (!region_exists(i, j)) {
                continue;
            }
            d = &gE64DrawSlots[draw_slot(i, j)];
            if (full || d->i != i || d->j != j) {
                if (!d->pending) {
                    sPendFrame[draw_slot(i, j)] = gGlobalTimer;
                }
                d->wantI = i, d->wantJ = j, d->pending = TRUE;
            }
        }
    }
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        if (d->i >= 0 && (ABS(d->i - nfi) > 2 || ABS(d->j - nfj) > 2) && !d->pending) {
            // (a region left the window and nothing in the grid takes its slot: the grid's edge)
            sPendFrame[s] = gGlobalTimer;
            d->wantI = d->wantJ = -1, d->pending = TRUE;
        }
    }
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        // (every slot's place in the new frame; one still pending keeps its old region, not drawn)
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        d->dx = (d->i - nfi) * sR;
        d->dz = (d->j - nfj) * sR;
    }
    if (full) {
        service_slots(TRUE);
    }
    gE64World.phase[5] = osGetCount() - t0;
    gE64World.objects = sTrackedCount;
    gE64World.lastTicks = osGetCount() - t0;
    if (gE64World.lastTicks > gE64World.maxTicks) {
        gE64World.maxTicks = gE64World.lastTicks;
    }
}

static void spawn_red_star(void) {
    struct Object *star;
    if (sW->redCoins == 0 || gMarioObject == NULL) {
        return;
    }
    star = spawn_object_abs_with_rot(gMarioObject, 0, MODEL_NONE, bhvHiddenRedCoinStar, 0, 0, 0, 0, 0, 0);
    if (star == NULL) {
        return;
    }
    star->parentObj = star;
    star->oPosX = (f32) sW->redStarX - gE64World.cx;
    star->oPosY = sW->redStarY;
    star->oPosZ = (f32) sW->redStarZ - gE64World.cz;
    star->oHomeX = star->oPosX, star->oHomeY = star->oPosY, star->oHomeZ = star->oPosZ;
    star->oBhvParams = (u32) sW->redStarParam << 24;
}

/* once a frame, at the start of update_objects (before clear_dynamic_surfaces) */
void e64_world_update(void) {
    struct MarioState *m = gMarioState;
    f32 half, far, x, z;
    s32 k, moved = FALSE;

    if (!gE64World.on || sW == NULL) {
        return;
    }
    poll_tracked();
    if (!sStarted) {
        // the first frame: the start frame's windows (Mario spawned in it)
        sStarted = TRUE;
        move_frame(gE64World.fi, gE64World.fj, TRUE); // (the start region, or e64_world_start_at's)
        gE64World.recentres++;
        spawn_red_star(); // (after the region objects' spawn: its init counts e64_world_red_left)
        return;
    }
    if (gE64World.teleport) {
        // tests: world units -> this frame (far away: the recentre below follows)
        gE64World.teleport = 0;
        // (the camera comes along: left behind, it would sit tens of thousands of units from the new frame and its
        //  view matrix would overflow the fixed point -- guMtxF2L traps on hardware and in ares)
        e64_camera_shift(m->pos[0] - (gE64World.tx - gE64World.cx), m->pos[2] - (gE64World.tz - gE64World.cz));
        m->pos[0] = gE64World.tx - gE64World.cx;
        m->pos[1] = gE64World.ty;
        m->pos[2] = gE64World.tz - gE64World.cz;
        vec3f_set(m->vel, 0.0f, 0.0f, 0.0f);
        m->forwardVel = 0.0f;
        if (m->marioObj != NULL) {
            m->marioObj->oPosX = m->pos[0], m->marioObj->oPosY = m->pos[1], m->marioObj->oPosZ = m->pos[2];
            vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
        }
        if (m->action != ACT_E64_DRIVE) {
            set_mario_action(m, ACT_FREEFALL, 0);
        }
    }
    x = m->pos[0], z = m->pos[2];
    half = sR * 0.5f + E64_REBASE_SLACK;
    far = sR * 1.5f;
    if (x > far || x < -far || z > far || z < -far) {
        // a warp or a teleport: straight onto Mario's region
        s32 ni = (s32) ((x + gE64World.cx - sX0) / sR), nj = (s32) ((z + gE64World.cz - sZ0) / sR);
        if (x + gE64World.cx < sX0) {
            ni = -1;
        }
        if (z + gE64World.cz < sZ0) {
            nj = -1;
        }
        move_frame(ni, nj, TRUE);
        gE64World.recentres++;
        moved = TRUE;
    } else if (x > half || x < -half || z > half || z < -half) {
        s32 di = x > half ? 1 : x < -half ? -1 : 0, dj = z > half ? 1 : z < -half ? -1 : 0;
        s32 ni = CLAMP(gE64World.fi + di, 0, sNX - 1), nj = CLAMP(gE64World.fj + dj, 0, sNZ - 1);
        if (ni != gE64World.fi || nj != gE64World.fj) {
            move_frame(ni, nj, FALSE);
            gE64World.rebases++;
            moved = TRUE;
        }
    }
    if (!moved) {
        col_service();
        service_slots(FALSE);
    }
    // orphans (cars driven out of their region): gone once parked outside the collision window
    for (k = sTrackedCount - 1; k >= 0; k--) {
        struct Object *obj = sTracked[k].obj;
        if (sTracked[k].slot >= 0 || car_driven(obj)) {
            continue;
        }
        if (obj->oPosX > far + 2048.0f || obj->oPosX < -far - 2048.0f || obj->oPosZ > far + 2048.0f
            || obj->oPosZ < -far - 2048.0f) {
            set_collected(sTracked[k].idx, FALSE); // (back at its spot once its region loads again)
            despawn(k);
        }
    }
    gE64World.objects = sTrackedCount;
}
