#ifndef E64_H
#define E64_H

/**
 * Earth 64: the map level. The level itself (ground, buildings, collision, objects) is a data blob
 * the web tool writes into the ROM at E64_BLOB_ROM (docs/ARCHITECTURE.md, "LEVEL BLOB"); this base
 * ROM loads it into RAM as segment 0x0E when the level starts and draws, collides and populates it.
 *
 *   e64_level.c   the level script and geo layout (in LEVEL_BOB's slot), loading the blob, the chunk
 *                 renderer, sky and fog, water boxes, the object list, the death plane, the names
 *   e64_car.c     the drivable car (ported from the Shoggoth World hack's New York sportscar)
 *   e64_map.c     the radar (minimap) and the pause screen's big map
 */

#include <PR/ultratypes.h>
#include "types.h"

#define E64_BLOB_ROM        0x00A80000  // where the blob starts in the ROM (web/base/base.json; 10.5 MB since the temple QA + SFX room (Dec 9 2026, evening), 10 MB + 128 KB since the Moloch + party merge (Dec 9 2026), 10 MB since the voices + people merge, 9 MB / 8 MB earlier in Dec 2026, 16 MB before)
#define E64_BLOB_SEGMENT    0x0E
#define E64_VERSION         4           // the newest blob version this base reads (1-3 still work; 4: a seamless world)
#define E64_PAGE_SEGMENT    0x0D        // a streamed page's own addresses (set before each paged chunk)

// the object types of the blob's list
enum E64ObjectType {
    E64_OBJ_NONE = 0,
    E64_OBJ_CAR = 1,            // param: colour (0 red, 1 blue, 2 yellow, 3 green, 4 white, 5 black, 6 orange, 7 purple)
    E64_OBJ_YELLOW_COIN = 2,
    E64_OBJ_RED_COIN = 3,       // up to 8; their star appears at the E64_OBJ_RED_COIN_STAR (else above the spawn)
    E64_OBJ_STAR = 4,           // param: star index 0-6
    E64_OBJ_BLUE_COIN = 5,      // worth 5
    E64_OBJ_1UP = 6,
    E64_OBJ_RED_COIN_STAR = 7,  // param: star index -- where the red coins' star appears
};

#define E64_HEADER_PLACES 0x9C   // (v3, optional) seg addr of u16[chunkCount]: each chunk's far chunk (0xFFFF none)
struct E64Header {
    /*0x00*/ char magic[4];         // "E64L"
    /*0x04*/ u32 version;
    /*0x08*/ u32 totalSize;
    /*0x0C*/ u32 chunkTable;        // seg addr of struct E64Chunk[chunkCount]
    /*0x10*/ u32 chunkCount;
    /*0x14*/ u32 collision;         // seg addr of SM64 collision data (COL_INIT .. COL_END)
    /*0x18*/ u32 surfaceCount;
    /*0x1C*/ u32 objects;           // seg addr of struct E64Object[objectCount]
    /*0x20*/ u32 objectCount;
    /*0x24*/ s16 spawn[3];
    /*0x2A*/ s16 spawnYaw;
    /*0x2C*/ u8 sky[4];
    /*0x30*/ u8 fog[4];
    /*0x34*/ s16 fogNear, fogFar;
    /*0x38*/ s16 halfExtent;
    /*0x3A*/ s16 deathY;
    /*0x3C*/ u8 music;
    /*0x3D*/ u8 terrain;
    /*0x3E*/ u16 flags;
    /*0x40*/ u32 waterBoxes;        // seg addr of s16[6] boxes (x0, z0, x1, z1, y, type) or 0
    /*0x44*/ u32 waterBoxCount;
    /*0x48*/ u32 skybox;            // seg addr of a SKY2 descriptor (skybox.c, FORMAT_NOTES G3) or of u32[80] (SM64 RGBA16 tiles) or 0
    /*0x4C*/ u32 pageTable;         // v2: seg addr of struct E64Page[pageCount]
    /*0x50*/ u32 pageCount;
    /*0x54*/ u32 imageSize;         // v2: bytes in the ROM from the blob's start: the RAM part (totalSize) + the pages
    /*0x58*/ u32 maxPage;           // v2: the biggest page
    /*0x5C*/ s16 borderX, borderZ;  // the level border's half sizes (units): the base keeps Mario inside; 0 = off
    /*0x60*/ char name[32];
    // version 3 (header 0x100 bytes):
    /*0x80*/ u32 pvs;               // seg addr of struct E64Pvs or 0
    /*0x84*/ u32 scrolls;           // seg addr of struct E64Scroll[scrollCount] or 0 (moving textures: water)
    /*0x88*/ u32 scrollCount;
    /*0x8C*/ u32 map;               // seg addr of struct E64Map (the radar's and the pause screen's map) or 0
    // version 4:
    /*0x90*/ u32 world;             // seg addr of struct E64World (a seamless world, docs/WORLD_STREAMING.md) or 0
    // (version 3 and 4, optional: 0 in older blobs)
    /*0x94*/ u32 life;              // seg addr of struct E64Life (people, traffic, birds: e64_life.c) or 0
    /*0x98*/ u32 reserved3[26];      // [0] the parked planes (E64_HEADER_PLANES), [1] the places (E64_HEADER_PLACES)
};

/* v3: a moving texture (flowing water, waterfalls): `cmd` is a gsDPSetTileSize in the blob's RAM part (display lists
   call it after loading the texture); every frame the base sets its upper-left corner to frame x (ds, dt) / 256 texels,
   wrapped at (ws, wt) texels (the tile's wrap period). Only the first word changes (one aligned 32-bit store: the RDP
   never sees half an update); the lower-right corner does not matter for a wrapping tile. */
struct E64Scroll {
    u32 cmd;                        // seg addr (0x0E) of the Gfx
    s16 ds, dt;                     // 1/256 texel per frame
    u16 ws, wt;                     // wrap period, texels
};

/* v3: the level's map (web/js/n64/minimap.js; docs/knowledge/engineering/minimap.md): CI8 tiles of tile x tile texels,
   each starting `step` texels after the last (one texel overlap: bilinear filtering never sees a seam), one 256-colour
   RGBA16 TLUT. Texel k of a level is centred at minX + k * upt (z alike). Level 0 lives in the RAM part, level 1
   (twice the texels) and the label strips in the ROM after the pages (offsets from the blob's start). */
struct E64MapLevel {
    f32 upt;                        // units per texel
    f32 minX, minZ;                 // the centre of texel 0 (units)
    u16 nx, nz;                     // tiles
    u32 tiles;                      // level 0: seg addr (RAM part); level 1: ROM offset from the blob's start
};
struct E64Map {
    /*0x00*/ u16 version;           // 1, or 2 with `fine`
    /*0x02*/ u16 tile;              // 32
    /*0x04*/ u16 step;              // 31
    /*0x06*/ u16 flags;             // bit 0: street-name labels; bit 1: label x/z in steps of 4 units (worlds)
    /*0x08*/ f32 metersPerUnit;
    /*0x0C*/ s16 borderX, borderZ;  // the level's half sizes (units)
    /*0x10*/ struct E64MapLevel level[2];
    /*0x38*/ u32 tlut;              // seg addr of u16[256]
    /*0x3C*/ u32 labels;            // seg addr of struct E64MapLabel[labelCount]
    /*0x40*/ u32 labelCount;
    /*0x44*/ u32 pad;
    // version 2 (a big level, a world): a third level at about one texel per radar pixel, ROM tiles (offset from the
    // blob's start, after the label strips) that the radar and the zoomed pause map stream into small tile caches
    /*0x48*/ struct E64MapLevel fine;
    /*0x5C*/ u32 pad2;
};
/* a street name for the big map: an IA8 strip (w x h, w a multiple of 8) drawn upright, centred on (x, z) */
struct E64MapLabel {
    s16 x, z;
    u16 w, h;
    u8 rank, pad;
    u16 pad2;
    u32 rom;                        // ROM offset from the blob's start
};

/* v3: which chunks can be seen at all from each cell of a grid over the map (web/js/n64/pvs.js), in `levels`
   eye heights, followed by s16 eyeMax[levels][nx * nz] (level l's set holds for a camera no higher than this;
   -32768 = no set) and u8 bits[levels][nx * nz][bytesPerCell] (chunk i visible: bit i & 7 of byte i >> 3). The
   base takes the lowest level that holds; none: everything is drawn */
struct E64Pvs {
    s16 x0, z0;                     // the grid's corner (units)
    u16 cell;                       // cell size (units)
    u16 nx, nz;
    u16 bytesPerCell;
    u16 chunkCount;
    u16 levels;
};

struct E64Chunk {
    s16 minX, minZ, maxX, maxZ;
    s16 minY, maxY;
    u8 layer;
    u8 lodFar;                  // 0: always, else within lodFar * 256 units of the camera
    u8 lodNear;                 // 0: always, else only beyond lodNear * 256 units (the far version of something)
    u8 flags;
    u32 displayList;            // seg addr (0x0D: inside its page)
    // (version 2 only: the version 1 chunk is 20 bytes and ends here)
    u16 page;                   // 0: in the RAM part, else 1 + its index in the page table
    u16 altPage;                // lodNear chunks: the page of the near version; while it is not in RAM, lodNear is ignored
};
#define E64_CHUNK_SIZE_V1 20

/* a streamed page: display lists, vertices and own textures of a few chunks, DMA'd from the ROM into
   the page cache and drawn with segment 0x0D pointing at it */
struct E64Page {
    u32 offset;                 // from the blob's start (E64_BLOB_ROM + offset in the ROM), 16-aligned
    u32 size;                   // bytes, a multiple of 16
    s16 minX, minZ, maxX, maxZ; // where its chunks are
};

struct E64Object {
    u16 type;
    s16 x, y, z, yaw;
    u16 param;
};

/* v3 / v4 (header 0x94): the places' life (e64_life.c; docs/FORMAT_NOTES.md "Life"): paths and spots in blocks in
   the ROM, one for a level (level coordinates), one per region for a world (region-local, like its collision) */
struct E64Life {
    /*0x00*/ u16 version;           // 1
    /*0x02*/ u8 nx, nz;             // blocks: 1 x 1 for a level, the region grid for a world
    /*0x04*/ u32 maxBytes;          // the biggest block (a multiple of 16; the base keeps 1, a world 9, in RAM)
    /*0x08*/ u32 blocks;            // seg addr of u32[nz * nx][2]: ROM offset from the blob's start (16-aligned,
                                    //  0 = none), size in bytes
    /*0x0C*/ u8 people;             // townsfolk at most (0: the base's default)
    /*0x0D*/ u8 cars;               // driving cars at most (0: the default)
    /*0x0E*/ u8 birds;              // (reserved: 0)
    /*0x0F*/ u8 flags;              // bit 0 (E64_LIFE_NO_CARS): no driving cars
    /*0x10*/ u8 folk;               // the people's region (skin and hair mixes, life_model.py FOLKS; 0 mixed)
    /*0x11*/ u8 warmth;             // the climate: 0 temperate, 1 hot (shorts, dresses), 2 cold (coats)
    /*0x12*/ u8 garb;               // regional dress (e64_life.c GR_*: 1 Japan, 2 Alpine, 3 Gulf, 4 South Asia,
                                    //  5 Africa, 6 Scotland, 7 Pakistan/Afghanistan; 0 none)
    /*0x13*/ u8 pad;
    /*0x14*/ u32 reserved;
};
#define E64_LIFE_NO_CARS 1
struct E64LifeBlockHead {           // a block: this, E64Way[wayCount], E64Spot[spotCount], padding to 16
    u16 wayCount, spotCount;
    u32 pad[3];
};
struct E64Way {                     // a straight piece of street or path, 16 bytes
    s16 x0, z0, x1, z1;             // its ends (block coordinates); ways whose ends are within 72 units join
    s16 y0, y1;                     // the ground at its ends
    u8 flags;                       // e64_life.c WayFlags: 1 drive, 2 one way (0 -> 1), 4 sidewalk left, 8 sidewalk
                                    //  right, 16 walk the middle, 32 calm (a park, a pedestrian area)
    u8 lane;                        // the driving lane's offset right of the centre (units / 8)
    u8 side;                        // the sidewalks' offset from the centre (units / 8)
    u8 spread;                      // how far walkers stray from their line (units / 8)
};
struct E64Spot {                    // 8 bytes
    s16 x, y, z;                    // block coordinates; y the ground (water: its surface)
    u8 kind;                        // 1 a bench (sitters look along yaw), 2 pigeons, 3 water (gulls), 4 a chat place
    u8 yaw;                         // 256 = a full turn (SM64's yaw >> 8)
};
/* the life's state (read by the tests: keep the offsets) */
struct E64LifeState {
    /*0x00*/ s32 on;                // the blob has life data
    /*0x04*/ s32 people, cars, birds;  // alive last frame
    /*0x10*/ s32 drawn;             // people drawn last frame
    /*0x14*/ s32 ways;              // ways in the loaded blocks
    /*0x18*/ s32 blockLoads;
    /*0x1C*/ s32 carSpawns;
    /*0x20*/ u32 updateTicks;       // CPU time of the last update (osGetCount ticks)
    /*0x24*/ u32 bytes;             // RAM for the blocks
    /*0x28*/ s32 frames, fill, lastRecentres;
    /*0x34*/ f32 nearX, nearY, nearZ;  // the person nearest Mario (tests aim the camera there)
    /*0x40*/ s32 nearMode;          // ... what they do (1 walk, 2 stand, 3 sit, 4 chat, 5 step aside; 0 none)
    /*0x44*/ f32 lastX, lastZ;      // Mario last frame (a jump of 1500+: a teleport, fill the place again)
    /*0x4C*/ s32 dodges;            // people who stepped aside for Mario
    /*0x50*/ f32 carX, carY, carZ;  // the driving car nearest Mario (carMode 1 when there is one)
    /*0x5C*/ s32 carMode;
    /*0x60*/ f32 birdX, birdY, birdZ;  // the bird nearest Mario (birdMode: 1 on the ground, 2 flying, 3 circling)
    /*0x6C*/ s32 birdMode;
    /*0x70*/ f32 carSpeed;          // the nearest car's speed (units a frame)
    /*0x74*/ s32 nearYaw;           // the nearest person's facing (SM64 yaw: tests shoot them from the front)
    /*0x78*/ void *peopleAt;        // the people's array (struct Person in e64_life.c: tests/n64/emu/life_jitter.py)
    /*0x7C*/ u16 personSize, maxPeople;
    /*0x80*/ s32 apart;             // pairs that stepped apart (personal space)
    /*0x84*/ s32 lodSwaps;          // people whose drawn model changed (near <-> far) since the load
    /* hits (e64_life.h: weapons, Mario's punches) */
    /*0x88*/ s32 hits, kills;       // since the load
    /*0x90*/ s32 bodies;            // lying dead now (at most LIFE_MAX_BODIES, + one fading)
    /*0x94*/ s32 fleeing;           // running away now
    /*0x98*/ s32 blood;             // blood drops in the air / on the ground now
    /*0x9C*/ s32 req;               // a test's hit request (RAM poke), done next update: 1 e64_life_hit_sphere, 2 ..._ray
                                    // (5 e64_life_blast at reqP, 6 a looks census, 7 a person re-dressed: e64_life.c, test_immune.py)
    /*0xA0*/ f32 reqP[3];           // sphere: the centre / ray: the origin
    /*0xAC*/ f32 reqD[3];           // ray: the direction
    /*0xB8*/ f32 reqR, reqW;        // sphere: r / ray: range, width
    /*0xC0*/ s32 reqYaw, reqKind, reqResult;  // (reqResult: the call's return value, set when req goes back to 0)
    /*0xCC*/ f32 reqHit[3];         // ray: the hit point
    /* Mario's blows' feel (docs/knowledge/engineering/life.md "The punch") */
    /*0xD8*/ s32 blowsLanded;       // Mario's punches / kicks / dives that hit someone (each: the punch sound, the
                                    //  burst, the jolt, the hitstop)
    /*0xDC*/ s32 knockdowns;        // people knocked off their feet (P_DOWN: up again after ~1.6 s)
    /*0xE0*/ s32 cries;             // cries and screams the sound took (e64_sound_cry)
    /* Mario's jet (docs/knowledge/engineering/life.md "The plane"): run over / struck in the air, the crash's blast */
    /*0xE4*/ s32 planeHits, planeKills;   // people the jet struck (E64_HIT_PLANE), of them killed
    /*0xEC*/ s32 blastKills, blastDowns;  // the crash's blast: killed, knocked down
    /*0xF4*/ s32 planeFlees;        // people who ran from a low, fast jet (a fright each)
    /*0xF8*/ s32 impacts;           // the body-hit sounds played (e64_sound_impact)
    /*0xFC*/ s32 lastHitFrame;      // gE64Life.frames at the last plane hit or blast kill
    /* the agents (FBI, Secret Service: e64_life.c P_FIGHT, life.md "FBI and Secret Service") */
    /*0x100*/ s32 fightStarts;      // agents that took up the fight (each time one does)
    /*0x104*/ s32 fighting;         // agents in P_FIGHT now
    /*0x108*/ s32 strikers;         // ... of them closing in, winding up or striking now (at most FIGHT_STRIKERS)
    /*0x10C*/ s32 maxStrikers;      // the most at once so far
    /*0x110*/ s32 windups;          // wind-ups begun
    /*0x114*/ s32 swings;           // strikes swung (the whoosh)
    /*0x118*/ s32 marioHits;        // strikes that hurt Mario (a wedge each)
    /*0x11C*/ s32 marioMisses;      // strikes that missed him (out of reach, turned, or he was blinking)
    /*0x120*/ s32 agentKills;       // agents killed
    /*0x124*/ s32 minWindup;        // the shortest wind-up swung so far (frames; the telegraph)
    /*0x128*/ s32 blocks;           // katana cuts and punches an agent parried
};
extern struct E64LifeState gE64Life;
void e64_life_load(struct E64Header *h);    // (e64_load_blob: after the world, before the spawn list)
void e64_life_update(void);                 // (bhvE64Manager, every frame)
void e64_life_shift(f32 dx, f32 dz);        // (e64_world.c: the frame moved)
s32 e64_car_pick_paint(u32 r);              // (e64_car.c) a paint the level has prepared
#define oE64TrafficSpin OBJECT_FIELD_S32(0x1C) // a driving car's wheels (e64_car.c geo_e64_car_wheel)
#define oE64CarWreck OBJECT_FIELD_S32(0x1D)    // a car hit by the jet (e64_car.c): 1 thrown through the air, 2 a wreck at rest
/* (e64_car.c) the jet against the cars (parked and traffic; e64_plane.c plane_cars) */
s32 e64_car_list(struct Object **out, s32 max);         // the solid cars (not the driven one, not one in the air)
void e64_car_fling(struct Object *car, f32 vx, f32 vy, f32 vz, s16 spinYaw, s16 spinRoll);
void e64_car_shove(struct Object *car, f32 dx, f32 dz, s16 turn);
void e64_car_wreck_step(struct Object *car);            // (its behaviour: a frame of the flight)

/* v4: a seamless world (docs/WORLD_STREAMING.md, the contract with web/js/n64/blob.js; e64_world.c). The world is cut
   into regions of regionSize units; the game draws the 5x5 around the frame's centre region and keeps collision,
   objects and water for the 3x3, and moves the frame by a region when Mario leaves the centre one. */
struct E64World {
    /*0x00*/ u16 version;
    /*0x02*/ u16 regionSize;
    /*0x04*/ u8 nx, nz;
    /*0x06*/ u8 drawRadius;
    /*0x07*/ u8 colRadius;
    /*0x08*/ s32 x0, z0;
    /*0x10*/ s32 spawnX, spawnZ;
    /*0x18*/ u16 startI, startJ;
    /*0x1C*/ s32 borderX, borderZ;
    /*0x24*/ u16 maxChunks, maxPages;
    /*0x28*/ u32 maxDrawBytes;
    /*0x2C*/ u32 maxColBytes;
    /*0x30*/ u32 maxWindowSurfaces;
    /*0x34*/ u32 maxWindowNodes;
    /*0x38*/ u32 regions;           // seg addr of struct E64Region[nz][nx]
    /*0x3C*/ u16 maxWindowObjects;
    /*0x3E*/ u16 objectTotal;
    /*0x40*/ s32 redStarX, redStarZ;
    /*0x48*/ s16 redStarY;
    /*0x4A*/ u8 redCoins;
    /*0x4B*/ u8 redStarParam;
    /*0x4C*/ u8 carVariants;
    /*0x4D*/ u8 pad[3];
    /*0x50*/ u32 reserved[4];
};
struct E64Region {
    /*0x00*/ u32 draw;              // ROM offset from the blob's start, 0 = nothing to draw
    /*0x04*/ u32 drawSize;
    /*0x08*/ u32 col;               // ROM offset of the collision block, 0 = none
    /*0x0C*/ u32 colSize;
    /*0x10*/ u16 chunkCount, pageCount;
    /*0x14*/ u16 surfaceCount, objectCount;
    /*0x18*/ u32 cellNodes;
    /*0x1C*/ u16 objBase;
    /*0x1E*/ u16 pad;
};
/* the world PVS (E64World.reserved[2]; blob.js / pvs.js computeWorldPvs): its head, then u32 block[nz][nx] */
struct E64WPvs {
    u16 version, cell;              // (version 1)
    u8 n, levels, radius, pad;      // n x n cells per region; eye levels; the window's radius the rows cover
    u16 recMax, pad2;               // the largest record (bytes)
    u32 pad3;
};
struct E64RegionCol {               // the collision block's head
    u16 vertCount, waterCount;
    u32 triCount;
    u16 objectCount, pad;
    u32 pad2;
};

#define E64_DRAW_SLOTS 25           // the 5x5 draw window
#define E64_WORLD_MIN_CACHE 0x90000 // a world keeps at least this much page cache (576 KB; tools/cworld.mjs PAGE_FLOOR):
                                    // the far layer (e64_cw_far_alloc) gets only what is left over it
#define E64_COL_SLOTS  9            // the 3x3 collision window
#define E64_REBASE_SLACK 1024       // Mario leaves the centre region by this much before the frame moves

/* a draw slot: the region (i, j) it holds (-1 = none), its draw block in RAM (e64_world.c), its offset in the frame */
struct E64DrawSlot {
    s16 i, j;
    s16 wantI, wantJ;               // the region it is to hold once its pages in flight have landed
    s32 pending;                    // (then it is not drawn: e64_world.c swaps it a frame or two later)
    s32 dx, dz;                     // the region's place in the frame (units)
    struct E64Chunk *chunks;
    struct E64Page *pages;
    u16 chunkCount, pageCount;
    u8 *buf;
    void *groups;                   // (e64_level.c's chunk groups for it)
    u16 *groupIdx;
    u8 *drawBits;
    s32 groupCount;
};

// the world's state (read by the tests: keep the offsets)
struct E64WorldState {
    /*0x00*/ s32 on;                // a world blob is running
    /*0x04*/ s32 fi, fj;            // the frame's centre region
    /*0x0C*/ f32 cx, cz;            // ... its centre in world units: world = frame + (cx, cz)
    /*0x14*/ s32 rebases;           // frame moves by one region
    /*0x18*/ s32 recentres;         // full reloads (start, warps, teleports)
    /*0x1C*/ s32 colLoads;          // collision blocks loaded
    /*0x20*/ s32 drawLoads;         // draw blocks loaded
    /*0x24*/ s32 surfaces;          // world surfaces in the collision window
    /*0x28*/ s32 nodes;             // cell nodes they take
    /*0x2C*/ s32 objects;           // objects the world spawned that are alive
    /*0x30*/ s32 collected;         // objects collected (not spawned again)
    /*0x34*/ u32 lastTicks;         // osGetCount ticks of the last rebase / recentre
    /*0x38*/ u32 maxTicks;          // ... the most
    /*0x3C*/ s32 teleport;          // tests: 1 = put Mario at (tx, ty, tz) world units (the base clears it)
    /*0x40*/ f32 tx, ty, tz;
    /*0x4C*/ s32 dropped;           // surfaces / nodes / objects that did not fit (must stay 0)
    /*0x50*/ s32 blocksFree;        // free surface blocks
    /*0x54*/ u32 phase[8];          // the last move's cost by phase (ticks): unload, shift, load, grid, water, draw;
                                    //  [6] the grid's relink done, [7] the slowest region load after it (col_service)
};
struct Object;
extern struct E64WorldState gE64World;
extern struct E64DrawSlot gE64DrawSlots[E64_DRAW_SLOTS];
extern s32 gE64WorldMaxPages;       // page numbers: slot * gE64WorldMaxPages + local page (a power of two)

void e64_world_load(struct E64Header *h);   // (e64_load_blob, before ALLOC_LEVEL_POOL)
void e64_world_update(void);                // (update_objects, before clear_dynamic_surfaces)
void e64_world_manager_init(struct Object *manager);
s32 e64_world_red_left(void);               // red coins not collected yet (bhv_hidden_red_coin_star_init)
s32 e64_world_find_object(s32 type, struct E64Object *out, s32 *bi, s32 *bj); // (e64_load_blob) the first baked one
void e64_world_start_at(s32 bi, s32 bj);    // (e64_load_blob) the frame starts on that region (the temple door's)
void e64_world_drop_slot_pages(s32 slot, s32 drain); // (e64_level.c) the page cache forgets a draw slot's pages
s32 e64_world_slot_busy(s32 slot);           // (e64_level.c) a page of the slot is being DMA'd
const struct E64Region *e64_world_region(s32 i, s32 j); // (e64_level.c's world PVS) a baked region of the big grid
s32 e64_world_core_index(s32 i, s32 j);                 // ... its index in the region table, -1 none
f32 e64_fog_depth(void);                                // the eye depth where the fog is complete (last cull), 0 none
void e64_world_slot_loaded(s32 slot);       // (e64_level.c) chunk groups for a freshly loaded draw slot
void e64_camera_shift(f32 dx, f32 dz);      // (camera.c) every camera position moves by (dx, dz)
void e64_car_forget(struct Object *car);    // (e64_car.c) a despawned car leaves the car list
void e64_car_shift(f32 dx, f32 dz);

// what the level knows (read by the harness too: globals)
struct E64State {
    struct E64Header *header;   // in RAM (segment 0x0E), or the built-in fallback level
    s32 loaded;                 // 1 the ROM's blob, 2 the fallback (no blob / too big)
    u32 poolFreeBefore;         // main pool bytes free just before the blob was allocated
    u32 poolFreeAfter;          // ... after the blob, the objects, the surface pools (level running)
    s32 chunksDrawn;            // last frame
    s32 chunksCulled;
    s32 cars;
    // the page cache (streaming)
    u32 cacheSize;              // bytes
    u32 cacheUsed;
    s32 pagesResident;
    s32 chunksMissing;          // last frame: chunks that would be drawn but their page is not in RAM yet
    s32 pageLoads;              // pages DMA'd since the level started
    u32 bytesLoaded;
    s32 pagesLoading;
    s32 pagesDoomed;            // last frame: pages that make room for nearer ones (not drawn)
    s32 maxMissing;             // the most chunksMissing in one frame since the level started (after its first second)
    s32 chunksMissingNear;      // last frame: ... of them within E64_NEAR units of the camera (holes: no stand-in)
    s32 chunksHidden;           // last frame: chunks the PVS left out (v3)
    s32 chunksMissingCovered;   // last frame: missing chunks whose page is near detail a far version stands in for
                                // (not in chunksMissingNear: no hole; e64_level.c sDetail)
};
#define E64_NEAR 4096
extern struct E64State gE64;

/* the test tools' camera (e64_car.c; tests/world pokes it through the ELF symbol, the game never sets it):
   while `on` is set the camera sits at pos looking at focus (fov > 0 overrides the field of view); on bit 1
   hides Mario, bit 2 the HUD, bit 3 pulls the camera out of walls. skipKinds: chunks whose kind (E64Chunk.flags
   & 31, blob.js CHUNK_KINDS) has its bit set are not drawn (cost attribution in ares). */
struct E64DebugCam {
    s32 on;           // 0x00
    f32 pos[3];       // 0x04
    f32 focus[3];     // 0x10
    f32 fov;          // 0x1C
    u32 skipKinds;    // 0x20
    s32 clipRatio;    // 0x24 test override of the guard band (0 = the base's E64_CLIP_RATIO)
};
/* F3DEX2's guard band: SM64 sets FRUSTRATIO_1 (no guard band), so every triangle crossing a screen edge is
   clipped by the RSP, which costs many times a plain triangle; with a guard band only those crossing it (or
   the near plane) are. The RDP takes the wider coordinates (s11.2) fine. */
#define E64_CLIP_RATIO 3
/* gSPFogPosition(min, max): the RSP's fog multiplier is 128000 / (max - min) in an s16 -- under 4 apart it overflows
   (wraps negative) and everything drawn with G_FOG turns the fog colour */
#define E64_FOG_MIN_RANGE 4
extern struct E64DebugCam gE64DebugCam;

struct Camera;
struct MarioState;
struct GraphNode;

extern const LevelScript e64_level_entry[];
s32 e64_boot(s16 arg, s32 reg);
u8 *e64_map_name(void);

// the boot (e64_logo.c): the "EARTH 64" logo in the intro's splash, then straight into the map
extern const GeoLayout e64_logo_geo[];
extern const LevelScript e64_start_game[];
s32 e64_logo_update(s16 arg, s32 reg);

// the radar and the pause screen's big map (e64_map.c; read by the harness: keep the offsets)
struct E64MapState {
    /*0x00*/ s32 radarFrames;       // frames the radar was drawn
    /*0x04*/ s32 north;             // the radar's mode: 0 turns with the camera (the camera's view is up), 1 north up
    /*0x08*/ f32 radius;            // the radar's range (units)
    /*0x0C*/ s16 starX, starY;      // last frame: the first star's blip on screen (pixels, y down; 0 = none)
    /*0x10*/ s32 starRim;           // ... it sat on the rim (the star is beyond the radar's range)
    /*0x14*/ s32 page;              // pause: 0 not paused, 1 the big map, 2 the game's pause panel over it
    /*0x18*/ f32 viewX, viewZ;      // the big map's centre (the cursor), units
    /*0x20*/ f32 zoom;              // pixels per unit
    /*0x24*/ s32 zoomStep;          // 0 the whole map .. 3
    /*0x28*/ s32 detailLoaded;      // the big map's level 1 in RAM (1), not yet (0), no room (-1)
    /*0x2C*/ s32 waypoint;          // a marker is set
    /*0x30*/ f32 wayX, wayZ;
    /*0x38*/ s32 hidden;            // bit 0: the radar is off (bits 1-5 leave parts out: tests' cost attribution)
    /*0x3C*/ s32 mapFrames;         // frames the big map was drawn
    /*0x40*/ f32 fwdX, fwdZ;        // the radar's up direction (world)
    /*0x48*/ s32 pauseFrames;       // frames since the pause opened
    /*0x4C*/ s32 radarTiles;        // map tiles drawn by the radar (all frames)
    /*0x50*/ s32 level;             // the big map's level last frame
    /*0x54*/ s32 labelsDrawn;       // street names on the big map last frame
    /*0x58*/ u16 testPress;         // tests only (ares has no pad over GDB): buttons pressed once (the game never sets it)
    /*0x5A*/ s8 testStickX, testStickY; // tests only: the stick held while non-zero (the pause map)
    /*0x5C*/ u32 hudTicks;          // CPU time of the radar last frame (osGetCount ticks, 46.875 MHz)
    /*0x60*/ u32 pauseTicks;        // ... of the big map
    /*0x64*/ s32 radarLevel;        // the map level the radar drew last frame (2: the fine level)
    /*0x68*/ s32 tileLoads;         // fine / level 1 tiles read from ROM into the tile caches (all frames)
    /*0x6C*/ s32 radarMissing;      // frames the radar's level had tiles not yet in (level 0 drawn under them)
    /*0x70*/ s32 cwOn;              // a continuous world's map of the whole area is there (e64_map.c, cwmap.js)
    /*0x74*/ s32 cwLevel;           // its level drawn last frame (-1: none, the radar all inside the core)
    /*0x78*/ s32 cwLoads;           // its tiles decoded into the tile caches (all frames)
    /*0x7C*/ u32 dlStart, dlEnd;    // (tests) the radar's commands in the last frame's display list: test_map.py checks
                                    // that nothing in them is a texture rectangle or point sampled (sharp at 1280 x 960)
};
void e64_map_cache_alloc(void);     // (e64_level.c cache_init, before the page cache: the radar's tile cache)
void e64_map_test_input(void);
extern struct E64MapState gE64Map;
enum { E64_PAUSE_NONE, E64_PAUSE_MAP, E64_PAUSE_MENU, E64_PAUSE_RESUME };
void e64_map_hud(void);
void e64_map_level_init(void);
void e64_pause_open(void);
void e64_pause_close(void);
s32 e64_pause_map(void);
s32 e64_map_hides_world(void);
void *e64_cache_borrow(u32 size);   // (e64_level.c: the top of the page cache, while paused)
void e64_cache_return(void);

// the car (e64_car.c), called from the game's own code (mario.c, camera.c, hud.c)
#define ACT_E64_DRIVE  (0x178 | ACT_FLAG_RIDING_SHELL | ACT_FLAG_INVULNERABLE | ACT_FLAG_ATTACKING \
                        | ACT_FLAG_PAUSE_EXIT | ACT_FLAG_WATER_OR_TEXT) // (an automatic-group id vanilla doesn't use)
void e64_car_before_mario_step(struct MarioState *m);
s32 e64_car_drive(struct MarioState *m);
s32 e64_car_camera(struct Camera *c);
void e64_car_hud(void);
s32 e64_plane_cinematic(void);      // (e64_plane.c: the crash's cinematic -- the radar and the instruments off)
s32 e64_hud_driving(void);           // (e64_hud.c) the speedometer is up: the camera icon makes way
s32 e64_hud_counters(s32 flags);     // (e64_hud.c) the lives, coins and stars in the HUD kit's style
struct Object *e64_car_object(void); // the car being driven (or the last one)
void e64_car_level_init(void);
void e64_car_prepare_variants(const struct E64Object *objs, s32 count);
const struct E64Header *e64_header(void);

// behaviors (data/behavior_data.c via e64_behaviors.inc.c)
void bhv_e64_manager_init(void);
void bhv_e64_manager_loop(void);
void bhv_e64_car_init(void);
void bhv_e64_car_loop(void);
void bhv_e64_blue_coin_init(void);
void bhv_e64_blue_coin_loop(void);
extern const BehaviorScript bhvE64Manager[];
extern const BehaviorScript bhvE64Border[];
void bhv_e64_border_loop(void);
extern const BehaviorScript bhvE64Car[];
extern const BehaviorScript bhvE64BlueCoin[];
void bhv_e64_traffic_init(void);
void bhv_e64_traffic_loop(void);
extern const BehaviorScript bhvE64Traffic[];

#define MODEL_E64_CAR  0x16   // (a level-geometry model id: the map level loads nothing else there)

#endif
