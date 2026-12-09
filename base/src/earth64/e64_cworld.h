#ifndef E64_CWORLD_H
#define E64_CWORLD_H

/**
 * Earth 64: the continuous world (docs/CONTINUOUS_WORLD.md, the contract with tools/cworld.mjs and
 * web/js/n64/cworld.js). A seamless world (blob v4, e64_world.c) whose E64World.reserved[0] points at an E64CWorld
 * header is the middle (the "core": the baked regions) of a much bigger grid of regions. Every region outside the
 * core is a compact record in the ROM (heights, a small photo texture, building footprints, roads, trees, water,
 * objects) that this module turns into display lists (into the region's draw slot) and collision (into the staging
 * buffer, in the collision block format e64_world.c builds from) when the region comes into the windows. Beyond the
 * draw window the far layer (pre-baked, coarse, quadtree LOD tiles streamed from the ROM) draws the rest of the world
 * to the horizon, before the scene, with its own projection.
 */

#include <PR/ultratypes.h>
#include "types.h"

struct E64CWorld {                  // ROM (E64World.reserved[0] = its offset from the blob's start), 0x60 bytes
    /*0x00*/ char magic[4];         // "E64C"
    /*0x04*/ u16 version;           // 1
    /*0x06*/ u16 nx, nz;            // the big grid (regions)
    /*0x0A*/ s16 coreI, coreJ;      // the core's region (0, 0) in the big grid
    /*0x0E*/ u16 recMax16;          // the biggest region record / 16
    /*0x10*/ s32 x0, z0;            // world units of big region (0, 0)'s min corner
    /*0x18*/ u32 table;             // ROM offset of struct E64CRegion[nz][nx]
    /*0x1C*/ u32 res, resSize;      // ROM offset / bytes of the resident textures (E64_CW_TEX_*)
    /*0x24*/ u32 far;               // ROM offset of struct E64FarTile[farCount] (0: no far layer)
    /*0x28*/ u16 farCount, farRoots;// tiles; the first farRoots are the roots (the coarsest level), row by row
    /*0x2C*/ u16 farRootsX, farMax16;// roots across x; the biggest far page / 16
    /*0x30*/ s32 farX0, farZ0;      // world units of root tile (0, 0)'s min corner
    /*0x38*/ u32 farRootSize;       // a root tile's side (units); level l's side is farRootSize >> l
    /*0x3C*/ u8 farLevels;          // levels (0 = roots .. farLevels - 1 = the finest, 8 regions a side)
    /*0x3D*/ u8 farScale;           // far vertices are in units of (1 << farScale) world units
    /*0x3E*/ u16 farCacheKB;        // RAM for the far tiles (KB)
    /*0x40*/ u8 haze[4];            // the far layer's haze colour (the horizon)
    /*0x44*/ s32 hazeNear, hazeFar; // world units: haze starts / is complete
    /*0x4C*/ u32 life;              // street life for the synthesized regions (cwlife.js; 0: none), blob offset
    /*0x50*/ u32 map;               // the radar / pause map of the whole area (cwmap.js; 0: none), blob offset
    /*0x54*/ u32 reserved[3];
};

struct E64CRegion {                 // 8 bytes
    u32 rom;                        // ROM offset of its record (16-aligned), 0 = nothing (or a core region)
    u16 size16;                     // record bytes / 16
    u16 objBase;                    // the world index of its first object (collected bits)
};

/* a far tile: a page (16-aligned in the ROM) holding its display lists; children are tile indices (0 = none) */
struct E64FarTile {                 // 32 bytes
    u32 rom;                        // ROM offset of its page, 0 = empty
    u16 size16;                     // page bytes / 16
    u8 level, flags;
    s16 i, j;                       // its place on its level's grid
    s16 minY, maxY;                 // world units
    u16 child[4];                   // (NW, NE, SW, SE), 0 = none
    u32 boxes;                      // byte offset in its page of u32 regionBoxes[64] (level farLevels-1: the
                                    //  8x8 regions' box lists, 0 = none), 0 = none
    u32 pad;
};

/* the region record's head (ROM, 16-aligned) */
struct E64CRec {
    /*0x00*/ u16 flags;             // bit 0: a photo texture; bit 1: water cells; bit 2: one texture for the region
                                    //  (32 x 32 over all of it) instead of the 2 x 2 quadrants' own
    /*0x02*/ u16 nBuild, nRoad, nTree, nObj, nWater;
    /*0x0C*/ u16 buildBytes, roadBytes;
    /*0x10*/ s16 h[81];             // 9 x 9 heights (row z, then x; 1024-unit cells from the region's min corner)
    /*0xB2*/ u8 water[8];           // water cells: row z, bit x
    /*0xBA*/ s16 waterY;
    /*0xBC*/ u16 pad[2];
    /*0xC0*/                        // [flags & 1] 4 x (u16 tlut[16]; u8 ci4[32 * 32 / 2]) (the 2 x 2 quadrants)
                                    // then s16 water boxes[nWater][6], struct E64Object objs[nObj], buildings,
                                    // roads, trees (docs/CONTINUOUS_WORLD.md)
};
#define E64_CW_REC_HEAD 0xC0
#define E64_CW_QTEX (32 + 512)

// the resident textures: RGBA16 32 x 32 at k * 2048 (the tree: 32 x 64 at E64_CW_TEX_TREE * 2048)
enum { E64_CW_TEX_GLASS, E64_CW_TEX_BRICK, E64_CW_TEX_CONCRETE, E64_CW_TEX_PLAIN, E64_CW_TEX_ROAD_MAJOR,
       E64_CW_TEX_ROAD_MINOR, E64_CW_TEX_TREE, E64_CW_TEX_SIDEWALK = 8, E64_CW_TEX_COUNT = 9 };
// (worlds made before the sidewalk have 8: no sidewalks drawn then, resSize says which)

struct E64CWState {                 // (read by the tests: keep the offsets)
    /*0x00*/ s32 on;
    /*0x04*/ s32 synthDraws;        // regions synthesized for drawing
    /*0x08*/ s32 synthCols;         // ... for collision
    /*0x0C*/ u32 drawTicks, drawMax;// the last / slowest draw synthesis (osGetCount ticks)
    /*0x14*/ u32 colTicks, colMax;
    /*0x1C*/ s32 dropped;           // elements that did not fit (must stay 0)
    /*0x20*/ u32 drawBytesMax;      // the most bytes a draw slot took
    /*0x24*/ s32 farTiles;          // far tiles drawn last frame
    /*0x28*/ s32 farMissing;        // ... wanted but not in RAM yet
    /*0x2C*/ s32 farLoads;          // far pages read
    /*0x30*/ u32 farTicks;          // CPU time of the far layer last frame
    /*0x34*/ s32 farBoxes;          // region box lists drawn last frame
    /*0x38*/ s32 skyItems;          // skyline groups in RAM (every v4 world with one)
    /*0x3C*/ s32 skyDrawn;          // ... drawn last frame
    /*0x40*/ s32 dropWhere;         // (the source line of the last drop: debugging)
    /*0x44*/ u32 dbg;               // (tests: 1 no far tiles, 2 no sidewalks, 4 no skyline, 8 no far boxes, 16 no view cull of skyline + far boxes, 32 far near plane at FAR_NEAR, 64 far pass without the guard band)
    /*0x48*/ u32 farCache;          // the far layer's page cache in RAM (bytes; 0: none, e64_cw_far_alloc)
    /*0x4C*/ u32 farWant;           // ... the size the world asked for (header farCacheKB)
};
extern struct E64CWState gE64CW;

struct E64World;
struct E64DrawSlot;
s32 e64_cw_load(const struct E64World *w);          // (e64_world_load) -> TRUE: a continuous world
s32 e64_cw_dims(s32 *nx, s32 *nz, s32 *x0, s32 *z0, s32 *coreI, s32 *coreJ);
s32 e64_cw_has(s32 i, s32 j);                       // a synthesized region is there
u32 e64_cw_block(s32 slot);                          // the header's u32 at slot (0x4C life, 0x50 map): a blob offset, 0
void e64_cw_draw(struct E64DrawSlot *d, s32 i, s32 j, u32 bufSize);
u32 e64_cw_col(s32 i, s32 j, u8 *stage, u32 stageSize, u16 *objBase);
void *e64_cw_far(void);                             // (e64_geo_sky) the far layer's display list, NULL: none
void e64_cw_unload(void);
void e64_cw_far_alloc(u32 keep);                    // (e64_level.c cache_init, a world) the far cache: what the pool spares

#endif
