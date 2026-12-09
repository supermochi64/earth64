/**
 * Earth 64: the map level, in LEVEL_BOB's slot (levels/bob/script.c jumps here).
 *
 * At level load the blob the web tool wrote at E64_BLOB_ROM is copied into RAM as segment 0x0E
 * (header -> totalSize). Its collision becomes the area's terrain (the surface pools are sized from
 * it: surface_load.c), its chunk table is drawn by a GEO_ASM renderer with frustum and distance
 * culling, its objects become the area's spawn list, its water boxes the area's water. Without a blob
 * (the bare base ROM) a small built-in plane is loaded instead, so the ROM always boots.
 */
#include <ultra64.h>

#include "sm64.h"
#include "behavior_data.h"
#include "geo_commands.h"
#include "level_commands.h"
#include "model_ids.h"
#include "seq_ids.h"
#include "surface_terrains.h"
#include "segment_symbols.h"
#include "engine/geo_layout.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/interaction.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/rendering_graph_node.h"
#include "game/save_file.h"
#include "game/segment2.h"
#include "game/skybox.h"
#include "buffers/zbuffer.h"
#include "e64.h"
#include "e64_plane.h"
#include "e64_hud.h"
#include "e64_cworld.h"
#include "e64_chars.h"
#include "e64_temple.h"

#define o gCurrentObject
#define E64_ALIGN16(x) (((x) + 15) & ~15)
#define E64_ALIGN8(x) (((x) + 7) & ~7)

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
extern struct CameraFOVStatus sFOVState; // (camera.c)

struct E64State gE64;
/* tests only (the game never sets it): the page cache held to at most this many bytes (0: all the pool leaves).
   tests/n64/emu/vehicle_stress.py pokes it at power-on to find the smallest cache that still keeps up. */
u32 gE64CacheCap;

/* ------------------------------------------------------------------------------------ the fallback */

/* A plain 8000 x 8000 plane, for a ROM without a level blob: the base ROM boots into it. Laid out
   exactly like a blob (segment 0x0E addresses), so the rest of the code needs no special case. */
struct E64Fallback {
    struct E64Header header;
    struct E64Chunk chunk;
    Vtx vtx[4];
    Gfx dl[8];
    s16 col[24];
};
#define FB(field) (0x0E000000 + __builtin_offsetof(struct E64Fallback, field))
#define FB_HALF 4000
static const struct E64Fallback sFallback __attribute__((aligned(16))) = {
    { { 'E', '6', '4', 'L' }, E64_VERSION, sizeof(struct E64Fallback), FB(chunk), 1, FB(col), 2, 0, 0,
      { 0, 0, 0 }, 0, { 120, 170, 230, 255 }, { 200, 220, 240, 255 }, 980, 1000, FB_HALF + 100, -2000,
      0, TERRAIN_GRASS, 0, 0, 0, 0, 0, 0, 0, 0, FB_HALF, FB_HALF, "NO MAP IN THIS ROM" },
    { -FB_HALF, -FB_HALF, FB_HALF, FB_HALF, 0, 0, LAYER_OPAQUE, 0, 0, 0, FB(dl), 0, 0 },
    {
        { { { -FB_HALF, 0, -FB_HALF }, 0, { 0, 0 }, { 0x70, 0x90, 0x60, 0xFF } } },
        { { { -FB_HALF, 0, FB_HALF }, 0, { 0, 0 }, { 0x60, 0x80, 0x50, 0xFF } } },
        { { { FB_HALF, 0, FB_HALF }, 0, { 0, 0 }, { 0x70, 0x90, 0x60, 0xFF } } },
        { { { FB_HALF, 0, -FB_HALF }, 0, { 0, 0 }, { 0x80, 0xA0, 0x70, 0xFF } } },
    },
    {
        gsDPPipeSync(),
        gsSPClearGeometryMode(G_LIGHTING),
        gsDPSetCombineMode(G_CC_SHADE, G_CC_SHADE),
        gsSPVertex((Vtx *) FB(vtx), 4, 0),
        gsSP2Triangles(0, 1, 2, 0x0, 0, 2, 3, 0x0),
        gsSPSetGeometryMode(G_LIGHTING),
        gsSPEndDisplayList(),
    },
    {
        TERRAIN_LOAD_VERTICES, 4,
        -FB_HALF, 0, -FB_HALF, -FB_HALF, 0, FB_HALF, FB_HALF, 0, FB_HALF, FB_HALF, 0, -FB_HALF,
        SURFACE_DEFAULT, 2, 0, 1, 2, 0, 2, 3,
        TERRAIN_LOAD_END,
    },
};

/* ------------------------------------------------------------------------------------ names */

/* ASCII to the game's text encoding (text/us: 0-9, A-Z, a-z, a few signs) */
static void to_sm64_text(u8 *dst, const char *src, s32 max) {
    s32 i;

    for (i = 0; i < max - 1 && src[i] != '\0'; i++) {
        char ch = src[i];
        u8 v = 0x9E; // space
        if (ch >= '0' && ch <= '9') v = ch - '0';
        else if (ch >= 'A' && ch <= 'Z') v = 0x0A + ch - 'A';
        else if (ch >= 'a' && ch <= 'z') v = 0x24 + ch - 'a';
        else if (ch == '\'') v = 0x3E;
        else if (ch == '.') v = 0x3F;
        else if (ch == ',') v = 0x6F;
        else if (ch == '-') v = 0x9F;
        else if (ch == '!') v = 0xF2;
        else if (ch == '?') v = 0xF4;
        else if (ch == '&') v = 0xE5;
        dst[i] = v;
    }
    dst[i] = 0xFF;
}

static u8 sCourseName[3 + 32 + 1];
static u8 sActName[24];
static u8 sTempleName[3 + 12];  // (e64_boot: the temple's course name and act)
static u8 sTempleAct[24];
static u8 sHeaderBuf[0x80] __attribute__((aligned(16)));

/* the header, straight from the ROM (or the fallback's) */
static const struct E64Header *rom_header(void) {
    dma_read(sHeaderBuf, (u8 *) E64_BLOB_ROM, (u8 *) E64_BLOB_ROM + sizeof(sHeaderBuf));
    if (sHeaderBuf[0] == 'E' && sHeaderBuf[1] == '6' && sHeaderBuf[2] == '4' && sHeaderBuf[3] == 'L') {
        return (const struct E64Header *) sHeaderBuf;
    }
    return &sFallback.header;
}

/* Earth 64's own HUD glyphs for what SM64's HUD font lacks (V, J, Q, X, Z and '/': the car's "KM/H"),
   put into the HUD font's empty slots (print.c maps 'A'-'Z' to 10-35 and '/' to 55) */
#include "e64_glyphs.h"

static void install_glyphs(void) {
    u8 **lut = segmented_to_virtual(main_hud_lut);
    lut['J' - 55] = (u8 *) sE64GlyphJ;
    lut['Q' - 55] = (u8 *) sE64GlyphQ;
    lut['V' - 55] = (u8 *) sE64GlyphV;
    lut['X' - 55] = (u8 *) sE64GlyphX;
    lut['Z' - 55] = (u8 *) sE64GlyphZ;
    lut[55] = (u8 *) sE64GlyphSLASH;
}

/* At boot (the logo's splash script and e64_start_game, e64_logo.c): the map's name as course 1's, for the
   logo's subtitle and the pause menu; its acts all "FIND THE POWER STARS". */
s32 e64_boot(UNUSED s16 arg, s32 reg) {
    const struct E64Header *h = rom_header();
    void **courses = segmented_to_virtual(seg2_course_name_table);
    void **acts = segmented_to_virtual(seg2_act_name_table);
    char name[33];
    s32 i;

    for (i = 0; i < 32; i++) {
        name[i] = h->name[i];
    }
    name[32] = '\0';
    sCourseName[0] = 0x9E;
    sCourseName[1] = 0x01;
    sCourseName[2] = 0x9E;
    to_sm64_text(sCourseName + 3, name[0] != '\0' ? name : "EARTH 64", 33);
    to_sm64_text(sActName, "FIND THE POWER STARS", sizeof(sActName));
    install_glyphs();
    courses[COURSE_NUM_TO_INDEX(COURSE_BOB)] = sCourseName;
    for (i = 0; i < 6; i++) {
        acts[COURSE_NUM_TO_INDEX(COURSE_BOB) * 6 + i] = sActName;
    }
    // the temple under the Little St. James landmark (e64_temple.h: LEVEL_WF's slot, course 2)
    sTempleName[0] = 0x9E;
    sTempleName[1] = 0x02;
    sTempleName[2] = 0x9E;
    to_sm64_text(sTempleName + 3, "THE TEMPLE", sizeof(sTempleName) - 3);
    to_sm64_text(sTempleAct, "THE SECRET VIDEO TAPES", sizeof(sTempleAct));
    courses[COURSE_NUM_TO_INDEX(E64_TEMPLE_COURSE)] = sTempleName;
    for (i = 0; i < 6; i++) {
        acts[COURSE_NUM_TO_INDEX(E64_TEMPLE_COURSE) * 6 + i] = sTempleAct;
    }
    return reg;
}

/* the map's name in the game's text encoding (after e64_boot), for the logo's subtitle */
u8 *e64_map_name(void) {
    return sCourseName[0] == 0x9E ? sCourseName + 3 : NULL;
}

const struct E64Header *e64_header(void) {
    return gE64.header;
}

/* ------------------------------------------------------------------------------------ loading */

#define MAX_SPAWNS 512
static struct SpawnInfo *sSpawns;
static s32 sSpawnCount;
static s16 *sWater;

/* reserve what the rest of the level needs after the blob (the level pool's models and graph
   nodes, the surface pools: checked again by the pools themselves) */
#define LEVEL_RESERVE 0x60000

static void add_spawn(s32 model, const BehaviorScript *bhv, s32 x, s32 y, s32 z, s16 yaw, u32 arg) {
    struct SpawnInfo *s;

    if (sSpawnCount >= MAX_SPAWNS || sSpawns == NULL) {
        return;
    }
    s = &sSpawns[sSpawnCount++];
    s->startPos[0] = x;
    s->startPos[1] = y;
    s->startPos[2] = z;
    s->startAngle[0] = 0;
    s->startAngle[1] = yaw;
    s->startAngle[2] = 0;
    s->areaIndex = 1;
    s->activeAreaIndex = 1;
    s->behaviorArg = arg;
    s->behaviorScript = (void *) bhv;
    s->model = (struct GraphNode *) (uintptr_t) model; // (the graph node once the models are loaded)
    s->next = NULL;
}

/* chunk groups for cull_chunks: the chunks sorted by (4096-unit cell, lodFar, lodNear), one box per group. A group
   wholly beyond its lodFar, behind the camera, beyond the fog or outside the frustum culls all its chunks with one
   test, and one wholly within its distance limits and the view passes them all (no tests of their own: from the plane
   most of the window is in view); the base culled every chunk every frame (~5 us each in ares: 1700 chunks made
   Zermatt's overview CPU-bound).
   The draw order stays the chunk order (a visible bit per chunk, then one pass over the bits). */
struct E64Group {
    f32 cx, cy, cz, r;
    s16 minX, minY, minZ, maxX, maxY, maxZ;
    u16 first, count;
    u8 lodFar, lodNear, pad[2];
};
static struct E64Group *sGroups;
static u16 *sGroupIdx;
static u8 *sDrawBits;
static s32 sGroupCount;
static u32 sGroupsGen, sCountGen = 0xFFFFFFFF;   // (a level loaded; the level's layer counts made for)
static u8 *sCountBase;
static s32 sCountN = -1;
#define E64_MAX_GROUPS 1536
#define E64_SLOT_GROUPS 96          // per world draw slot (a region is 2x2 group cells)

static s32 chunk_group_key(const struct E64Chunk *c) {
    s32 cx = (((s32) c->minX + c->maxX) / 2 + 16384) >> 12, cz = (((s32) c->minZ + c->maxZ) / 2 + 16384) >> 12;
    cx = cx < 0 ? 0 : cx > 7 ? 7 : cx;
    cz = cz < 0 ? 0 : cz > 7 ? 7 : cz;
    return ((cz * 8 + cx) << 16) | (c->lodFar << 8) | c->lodNear;
}

/* the groups of n chunks (base, stride) -> how many, or -1 when more than cap (then they are culled one by one) */
static s32 build_groups(const u8 *base, s32 stride, s32 n, struct E64Group *groups, s32 cap, u16 *idx, u8 *bits) {
    s32 i, j, gap, g, k0 = 0;

    if (n <= 0 || n > 0xFFFF || groups == NULL || idx == NULL || bits == NULL) {
        return -1;
    }
    for (i = 0; i < (n + 7) / 8; i++) {
        bits[i] = 0;
    }
    for (i = 0; i < n; i++) {
        idx[i] = i;
    }
    // shell sort by key, then by index (the members keep the chunk order)
    for (gap = n / 2; gap > 0; gap /= 2) {
        for (i = gap; i < n; i++) {
            u16 v = idx[i];
            s32 kv = chunk_group_key((const struct E64Chunk *) (base + v * stride));
            for (j = i; j >= gap; j -= gap) {
                u16 w = idx[j - gap];
                s32 kw = chunk_group_key((const struct E64Chunk *) (base + w * stride));
                if (kw < kv || (kw == kv && w < v)) {
                    break;
                }
                idx[j] = w;
            }
            idx[j] = v;
        }
    }
    g = -1;
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = (const struct E64Chunk *) (base + idx[i] * stride);
        s32 k = chunk_group_key(c);
        if (g < 0 || k != k0) {
            if (++g >= cap) {
                return -1;
            }
            k0 = k;
            groups[g].first = i, groups[g].count = 0, groups[g].lodFar = c->lodFar, groups[g].lodNear = c->lodNear;
            groups[g].minX = c->minX, groups[g].minY = c->minY, groups[g].minZ = c->minZ;
            groups[g].maxX = c->maxX, groups[g].maxY = c->maxY, groups[g].maxZ = c->maxZ;
        }
        groups[g].count++;
        groups[g].minX = MIN(groups[g].minX, c->minX), groups[g].minY = MIN(groups[g].minY, c->minY);
        groups[g].minZ = MIN(groups[g].minZ, c->minZ), groups[g].maxX = MAX(groups[g].maxX, c->maxX);
        groups[g].maxY = MAX(groups[g].maxY, c->maxY), groups[g].maxZ = MAX(groups[g].maxZ, c->maxZ);
    }
    for (i = 0; i <= g; i++) {
        struct E64Group *G = &groups[i];
        f32 ex = (G->maxX - G->minX) * 0.5f, ey = (G->maxY - G->minY) * 0.5f, ez = (G->maxZ - G->minZ) * 0.5f;
        G->cx = G->minX + ex, G->cy = G->minY + ey, G->cz = G->minZ + ez;
        G->r = sqrtf(ex * ex + ey * ey + ez * ez);
    }
    return g + 1;
}

static void build_chunk_groups(struct E64Header *h) {
    u8 *base = segmented_to_virtual((void *) h->chunkTable);
    s32 stride = h->version >= 2 ? (s32) sizeof(struct E64Chunk) : E64_CHUNK_SIZE_V1;
    s32 n = h->chunkCount;

    sGroups = NULL, sGroupIdx = NULL, sDrawBits = NULL, sGroupCount = 0;
    if (n <= 0 || n > 0xFFFF) {
        return;
    }
    sGroupIdx = main_pool_alloc(E64_ALIGN16(n * sizeof(u16)), MEMORY_POOL_LEFT);
    sDrawBits = main_pool_alloc(E64_ALIGN16((n + 7) / 8), MEMORY_POOL_LEFT);
    sGroups = main_pool_alloc(sizeof(struct E64Group) * E64_MAX_GROUPS, MEMORY_POOL_LEFT);
    if (sGroupIdx == NULL || sDrawBits == NULL || sGroups == NULL) {
        sGroups = NULL;
        return;
    }
    sGroupCount = build_groups(base, stride, n, sGroups, E64_MAX_GROUPS, sGroupIdx, sDrawBits);
    if (sGroupCount < 0) {
        sGroups = NULL; // (too many: cull chunk by chunk)
        sGroupCount = 0;
    }
}

/* (tests: A/B in ares) bits turn the near pass's refinements off: 1 the tier switches from the real eye up high,
   2 the groups wholly in view and range passed whole, 4 the prefetch's slot skip, 8 the per-slot (and the level's) layer counts kept; 16 a
   banked view culled by a widened unturned frustum instead of the turned one; 32 the prefetch's scan in one frame (not
   spread over PREFETCH_SPREAD; before Dec 2026 on the ground), 256 no places (each chunk switches tiers by its own distance, the
   far one standing in while its altPage is not in RAM: before Dec 2026), 512 the page cache without the free RAM
   below the buffers segment, 1024 ... without the level's collision data once loaded, 2048 the
   PVS kept whole in RAM (not its rows read from the ROM) and its bits not in the cache (all read when a level loads), 4096 no
   draw slot culled whole by its box (slot_outside), 8192 no world PVS (wpvs_row). (64 / 128, the cache policies before Dec
   2026: gone) */
s32 gE64CullOff;
/* (tests) the last frame's cull_chunks in osGetCount ticks: [0] all, [1] the chunk sets, [2] stream_update, [3] the
   layer counts and lists, [4] the sets' draw passes; counts: [5] groups tested, [6] chunks tested one by one, [7] groups
   passed whole */
u32 gE64CullTicks[8];
/* (tests) the page cache's last frame: ticks of [0] the prefetch, [1] the loader, [2] update_places; counts: [3] requests
   the loader tried, [4] window searches (cache_alloc), [5] requests left over; [6] the PVS rows the camera waited for
   since the level began (pvs_row) */
u32 gE64Prof[7];
/* (tests) the last frame's counts: [0] chunks looked at in the groups' loops, [1] of them in groups passed whole,
   [2] hidden by the PVS, [3] drawn; [4] the chunk loops' ticks (the rest of the sets' time: the group tests) */
u32 gE64CullN[5];
static u32 sCW[9];  // (this frame's counts as they grow: [0..3] gE64CullTicks[4..7], [4..7] gE64CullN -- published whole
                    //  at the end of cull_chunks, so a test reading mid-frame sees the last complete frame's)

/* per draw slot, made when its region arrives: the chunks per layer (cull_chunks sizes its lists from them instead of
   walking every chunk table each frame) and the box of its pages (the prefetch skips slots far from the focus).
   Valid while the slot's chunks / chunkCount are the ones they were made for. */
static struct {
    struct E64Chunk *chunks;
    u16 chunkCount, pageCount;
    u16 layer[8];
    s16 minX, minZ, maxX, maxZ;
    f32 box[6];             // the box of all its chunks (slot units: min x, y, z, max x, y, z); box[0] > box[3]: none
} sSlotInfo[E64_DRAW_SLOTS];
u32 gE64SlotsCulled;        // (tests) the last frame's draw slots culled whole (slot_outside)

/* the pages' classes (PG_COVER / PG_FB / PG_NOFB, page cache below) where there are no places (a world): COVER holds
   a far tier or something drawn far out, FB a page some far chunk stands in for (its altPage), the rest NOFB. A
   level's places set them again (places_build). */
struct PageState;
static struct PageState *sPages;
static s32 sPageCount;
static s32 sPageShiftForDetail;   // (a world's page shift while its classes are kept, else 0)
static void mark_detail(const u8 *chunks, s32 stride, s32 n, s32 pageBase, s32 pageCount);
static void places_reset(void);
static void places_alloc(const struct E64Header *h);
static void places_build(const struct E64Header *h);
static s32 sPlaceCount;
static void slot_info(s32 slot) {
    struct E64DrawSlot *d = &gE64DrawSlots[slot];
    s32 i;
    sSlotInfo[slot].chunks = d->chunks;
    sSlotInfo[slot].chunkCount = d->chunkCount;
    sSlotInfo[slot].pageCount = d->pageCount;
    for (i = 0; i < 8; i++) {
        sSlotInfo[slot].layer[i] = 0;
    }
    for (i = 0; i < d->chunkCount; i++) {
        sSlotInfo[slot].layer[d->chunks[i].layer & 7]++;
    }
    {
        // the box of all its chunks (cull_chunks: a slot wholly outside the view is not walked group by group)
        f32 *b = sSlotInfo[slot].box;
        b[0] = b[1] = b[2] = 1.0e9f;
        b[3] = b[4] = b[5] = -1.0e9f;
        for (i = 0; i < d->chunkCount; i++) {
            const struct E64Chunk *c = &d->chunks[i];
            b[0] = MIN(b[0], c->minX), b[1] = MIN(b[1], c->minY), b[2] = MIN(b[2], c->minZ);
            b[3] = MAX(b[3], c->maxX), b[4] = MAX(b[4], c->maxY), b[5] = MAX(b[5], c->maxZ);
        }
    }
    sSlotInfo[slot].minX = sSlotInfo[slot].minZ = 0x7FFF;
    sSlotInfo[slot].maxX = sSlotInfo[slot].maxZ = -0x8000;
    for (i = 0; i < d->pageCount && d->pages != NULL; i++) {
        sSlotInfo[slot].minX = MIN(sSlotInfo[slot].minX, d->pages[i].minX);
        sSlotInfo[slot].minZ = MIN(sSlotInfo[slot].minZ, d->pages[i].minZ);
        sSlotInfo[slot].maxX = MAX(sSlotInfo[slot].maxX, d->pages[i].maxX);
        sSlotInfo[slot].maxZ = MAX(sSlotInfo[slot].maxZ, d->pages[i].maxZ);
    }
    if (sPages != NULL && sPageShiftForDetail > 0 && d->chunks != NULL) {
        // (a world: the slot's pages are slot << shift + the region's own; their classes for the region now in it)
        mark_detail((const u8 *) d->chunks, sizeof(struct E64Chunk), d->chunkCount, slot << sPageShiftForDetail,
                    MIN(d->pageCount, 1 << sPageShiftForDetail));
    }
}

/* (e64_world.c) a draw slot got a new region: its chunk groups */
void e64_world_slot_loaded(s32 slot) {
    struct E64DrawSlot *d = &gE64DrawSlots[slot];
    if (d->groups == NULL || d->groupIdx == NULL || d->drawBits == NULL) {
        d->groupCount = 0; // (world_alloc_groups found no RAM: the slot draws its chunks ungrouped)
        slot_info(slot);
        return;
    }
    d->groupCount = build_groups((const u8 *) d->chunks, sizeof(struct E64Chunk), d->chunkCount,
                                 (struct E64Group *) d->groups, E64_SLOT_GROUPS, d->groupIdx, d->drawBits);
    slot_info(slot);
}

/* the world's per-slot chunk groups (before e64_world_load's allocations) */
static void world_alloc_groups(const struct E64World *w) {
    s32 s, n = MAX(1, w->maxChunks);
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        d->groups = main_pool_alloc(sizeof(struct E64Group) * E64_SLOT_GROUPS, MEMORY_POOL_LEFT);
        d->groupIdx = main_pool_alloc(E64_ALIGN16(n * sizeof(u16)), MEMORY_POOL_LEFT);
        d->drawBits = main_pool_alloc(E64_ALIGN16((n + 7) / 8), MEMORY_POOL_LEFT);
        if (d->groups == NULL || d->groupIdx == NULL || d->drawBits == NULL) {
            d->groups = NULL, d->groupIdx = NULL, d->drawBits = NULL;
        }
        d->groupCount = 0;
    }
}

/* CALL before ALLOC_LEVEL_POOL: the blob into RAM as segment 0x0E, and what is made from it */
s32 e64_load_blob(UNUSED s16 arg, s32 reg) {
    const struct E64Header *rom = rom_header();
    struct E64Header *h;
    const struct E64Object *objs;
    s32 i, redCoins = 0, redStar = -1, redStarIndex = -1, door = -1;
    s32 worldDoor = FALSE, doorI, doorJ;
    struct E64Object wdoor;
    u32 size = rom->totalSize;

    gE64.poolFreeBefore = main_pool_available();
    gE64.loaded = 2;
    h = (struct E64Header *) &sFallback;
    if (rom != &sFallback.header && rom->version >= 1 && rom->version <= E64_VERSION && size >= sizeof(struct E64Header)
        && size + LEVEL_RESERVE < gE64.poolFreeBefore) {
        void *blob = main_pool_alloc(E64_ALIGN16(size), MEMORY_POOL_LEFT);
        if (blob != NULL) {
            dma_read(blob, (u8 *) E64_BLOB_ROM, (u8 *) E64_BLOB_ROM + E64_ALIGN16(size));
            h = blob;
            gE64.loaded = 1;
        }
    }
    gE64.header = h;
    set_segment_base_addr(E64_BLOB_SEGMENT, (void *) h);
    build_chunk_groups(h);
    sGroupsGen++;     // (cull_chunks counts the level's chunks per layer again)

    objs = segmented_to_virtual((void *) h->objects);
    e64_car_level_init();
    gE64World.on = FALSE;
    if (h->version >= 4 && h->world != 0) {
        // a seamless world (e64_world.c): its regions bring the chunks, collision, objects and water
        const struct E64World *w = segmented_to_virtual((void *) h->world);
        struct E64Object variants[8];
        s32 nv = 0;
        world_alloc_groups(w);
        e64_world_load(h);
        // the temple's door (e64_temple.c) is one of its regions' objects: it spawns with that region; coming back
        // out of the temple (node 0x0C) the frame starts on the door's region
        if (e64_world_find_object(E64_OBJ_TEMPLE_DOOR, &wdoor, &doorI, &doorJ)) {
            worldDoor = TRUE;
            if (sWarpDest.nodeId == E64_TEMPLE_NODE_BACK) {
                e64_world_start_at(doorI, doorJ);
            }
        }
        for (i = 1; i < 8; i++) {
            if (w->carVariants & (1 << i)) {
                bzero(&variants[nv], sizeof(variants[nv]));
                variants[nv].type = E64_OBJ_CAR;
                variants[nv].param = i;
                nv++;
            }
        }
        if (nv != 0) {
            e64_car_prepare_variants(variants, nv);
        }
    } else if (h->objectCount != 0) {
        e64_car_prepare_variants(objs, h->objectCount);
    }
    e64_life_load(h); // (people, traffic, birds: e64_life.c)

    // the spawn list: the arrival point, the manager, then the blob's objects
    sSpawns = main_pool_alloc(sizeof(struct SpawnInfo) * MAX_SPAWNS, MEMORY_POOL_LEFT);
    sSpawnCount = 0;
    add_spawn(MODEL_NONE, bhvSpinAirborneWarp, h->spawn[0], h->spawn[1] + 600, h->spawn[2], h->spawnYaw,
              WARP_NODE_0A << 16);
    // (after a death: Mario falls in from above, loses a life and gets his health back, as vanilla's
    //  death exits do)
    add_spawn(MODEL_NONE, bhvDeathWarp, h->spawn[0], h->spawn[1] + 600, h->spawn[2], h->spawnYaw,
              WARP_NODE_0B << 16);
    add_spawn(MODEL_NONE, bhvE64Manager, h->spawn[0], h->spawn[1], h->spawn[2], 0, 0);
    add_spawn(MODEL_NONE, bhvE64Border, h->spawn[0], h->spawn[1], h->spawn[2], 0, 0);
    for (i = 0; i < (s32) h->objectCount; i++) {
        const struct E64Object *ob = &objs[i];
        u32 p = ob->param;
        switch (ob->type) {
            case E64_OBJ_CAR:
                add_spawn(MODEL_E64_CAR, bhvE64Car, ob->x, ob->y, ob->z, ob->yaw, (p & 0xFF) << 16);
                gE64.cars++;
                break;
            case E64_OBJ_YELLOW_COIN:
                add_spawn(MODEL_YELLOW_COIN, bhvYellowCoin, ob->x, ob->y, ob->z, ob->yaw, 0);
                break;
            case E64_OBJ_RED_COIN:
                if (redCoins < 8) {
                    add_spawn(MODEL_RED_COIN, bhvRedCoin, ob->x, ob->y, ob->z, ob->yaw, 0);
                    redCoins++;
                    if (redStarIndex < 0) {
                        redStarIndex = p & 7;
                    }
                }
                break;
            case E64_OBJ_STAR:
                add_spawn(MODEL_STAR, bhvStar, ob->x, ob->y, ob->z, ob->yaw, (p & 0xFF) << 24);
                break;
            case E64_OBJ_BLUE_COIN:
                add_spawn(MODEL_BLUE_COIN, bhvE64BlueCoin, ob->x, ob->y, ob->z, ob->yaw, 0);
                break;
            case E64_OBJ_1UP:
                add_spawn(MODEL_1UP, bhv1Up, ob->x, ob->y, ob->z, ob->yaw, 0);
                break;
            case E64_OBJ_RED_COIN_STAR:
                redStar = i;
                break;
            case E64_OBJ_TEMPLE_DOOR:
                door = i;
                break;
        }
    }
    // the temple's door (e64_temple.c): its leaves' segment, it, and where Mario comes back out (in the dark behind
    // the open door, 3.25 m in and clear of the vestibule's black end, facing out: he walks out through it; else at
    // the spawn)
    e64_temple_door_prepare(worldDoor || door >= 0);
    if (worldDoor) {
        // (a seamless world: in the door region's frame, as it is when Mario comes back out; the door itself comes
        //  with its region, e64_world.c)
        f32 out = -3.25f * (f32) wdoor.param - 60.0f;
        add_spawn(MODEL_NONE, bhvInstantActiveWarp, wdoor.x + (s32) (sins(wdoor.yaw) * out), wdoor.y + 20,
                  wdoor.z + (s32) (coss(wdoor.yaw) * out), wdoor.yaw, E64_TEMPLE_NODE_BACK << 16);
    } else if (door >= 0) {
        const struct E64Object *ob = &objs[door];
        f32 out = -3.25f * (f32) ob->param - 60.0f;
        add_spawn(MODEL_E64_TEMPLE_DOOR, bhvE64TempleDoor, ob->x, ob->y, ob->z, ob->yaw, ob->param);
        add_spawn(MODEL_NONE, bhvInstantActiveWarp, ob->x + (s32) (sins(ob->yaw) * out), ob->y + 20,
                  ob->z + (s32) (coss(ob->yaw) * out), ob->yaw, E64_TEMPLE_NODE_BACK << 16);
    } else {
        add_spawn(MODEL_NONE, bhvSpinAirborneWarp, h->spawn[0], h->spawn[1] + 600, h->spawn[2], h->spawnYaw,
                  E64_TEMPLE_NODE_BACK << 16);
    }
    if (redCoins > 0) {
        // where their star appears (above the spawn without a marker)
        if (redStar >= 0) {
            add_spawn(MODEL_NONE, bhvHiddenRedCoinStar, objs[redStar].x, objs[redStar].y, objs[redStar].z, 0,
                      (objs[redStar].param & 0xFF) << 24);
        } else {
            add_spawn(MODEL_NONE, bhvHiddenRedCoinStar, h->spawn[0], h->spawn[1] + 400, h->spawn[2], 0,
                      (redStarIndex & 0xFF) << 24);
        }
    }

    // the water boxes, as the game keeps them (gEnvironmentRegions: count, then id x0 z0 x1 z1 y)
    sWater = NULL;
    if (h->waterBoxes != 0 && h->waterBoxCount != 0) {
        const s16 *boxes = segmented_to_virtual((void *) h->waterBoxes);
        s32 n = MIN((s32) h->waterBoxCount, 40);
        sWater = main_pool_alloc(sizeof(s16) * (1 + 6 * n), MEMORY_POOL_LEFT);
        sWater[0] = n;
        for (i = 0; i < n; i++) {
            const s16 *b = boxes + 6 * i;
            s16 *w = sWater + 1 + 6 * i;
            w[0] = (b[5] == 1 ? 50 : 0) + i;  // type 1: toxic gas (ids 50+), else water
            w[1] = MIN(b[0], b[2]);
            w[2] = MIN(b[1], b[3]);
            w[3] = MAX(b[0], b[2]);
            w[4] = MAX(b[1], b[3]);
            w[5] = b[4];
        }
    }
    return reg;
}

/* (the temple level, e64_temple.c) the map's state lets go: nothing of the map runs down there (the header is the
   fallback's: no map, no radar, no chunks; no world, no cars, no plane, no life, no water) */
void e64_level_detach(void) {
    gE64.header = (struct E64Header *) &sFallback;
    set_segment_base_addr(E64_BLOB_SEGMENT, (void *) &sFallback);
    gE64World.on = FALSE;
    e64_car_level_init();
    e64_life_load(gE64.header);
    sWater = NULL;
    sSpawns = NULL;
    sSpawnCount = 0;
}

/* CALL inside AREA (models loaded): the terrain, the music, the spawn list */
s32 e64_setup_area(UNUSED s16 arg, s32 reg) {
    struct E64Header *h = gE64.header;
    struct Area *a = &gAreas[1];
    s32 i;

    a->terrainData = segmented_to_virtual((void *) h->collision);
    a->terrainType = h->terrain;
    a->musicParam = 0;
    // the level's music: the header's SEQ id (the page's Music choice: any SM64 song), 0 or an unknown id: the
    // Earth 64 theme (seq 0x23, tools/music/theme.mjs)
    a->musicParam2 = h->music != 0 && h->music < SEQ_COUNT ? h->music : SEQ_E64_THEME;
    for (i = 0; i < sSpawnCount; i++) {
        struct SpawnInfo *s = &sSpawns[i];
        s->model = gLoadedGraphNodes[(uintptr_t) s->model];
        s->next = a->objectSpawnInfos;
        a->objectSpawnInfos = s;
    }
    return reg;
}

static void cache_init(void);

/* CALL after MARIO_POS: Mario starts at the map's spawn */
s32 e64_set_mario_pos(UNUSED s16 arg, s32 reg) {
    struct E64Header *h = gE64.header;

    vec3s_set(gMarioSpawnInfo->startPos, h->spawn[0], h->spawn[1], h->spawn[2]);
    vec3s_set(gMarioSpawnInfo->startAngle, 0, h->spawnYaw, 0);
    // who plays (e64_chars.c): Mario's graph gets the character's lists, its bytes a buffer before the page cache
    e64_char_level_load();
    // the level is loaded (FREE_LEVEL_POOL was before): what is left of the main pool is the page cache
    cache_init();
    return reg;
}

/* ------------------------------------------------------------------------------------ the manager */

void bhv_e64_manager_init(void) {
    gEnvironmentRegions = sWater;
    if (gE64World.on) {
        e64_world_manager_init(o);
    }
    gE64.poolFreeAfter = main_pool_available();
}

void bhv_e64_manager_loop(void) {
    struct MarioState *m = gMarioState;

    e64_map_test_input(); // (tests only: e64.h gE64Map.testPress)
    e64_life_update();
    e64_char_level_tick(); // (back from the pause menu's CHARACTER: the spot, the lives, the coins)

    // below the death plane: lost
    if (m->action != 0 && m->pos[1] < gE64.header->deathY && !(m->action & ACT_FLAG_INTANGIBLE)) {
        level_trigger_warp(m, WARP_OP_DEATH);
    }
}

void bhv_e64_border_loop(void) {
    struct MarioState *m = gMarioState;

    // the level border: the invisible border walls stop him, but an acute corner between a building wall
    // and the border can squeeze him through (SM64 pushes out of each wall separately); so after his step
    // (this object updates after the player's list) his centre is kept a body radius inside the
    // rectangle. Only ever acts at the very edge.
    // (a world: its border is around world (0,0), the frame's centre is (cx, cz) there)
    f32 bx = 0.0f, bz = 0.0f, ox = 0.0f, oz = 0.0f;
    if (gE64World.on && gE64.header != NULL && gE64.header->world != 0) {
        const struct E64World *w = segmented_to_virtual((void *) gE64.header->world);
        bx = (f32) w->borderX, bz = (f32) w->borderZ, ox = gE64World.cx, oz = gE64World.cz;
    } else if (gE64.header != NULL) {
        bx = gE64.header->borderX, bz = gE64.header->borderZ;
    }
    if (bx > 0.0f && m->marioObj != NULL) {
        f32 lx = bx - 50.0f, lz = bz - 50.0f;
        s32 moved = FALSE;
        if (m->pos[0] + ox > lx) { m->pos[0] = lx - ox; moved = TRUE; }
        if (m->pos[0] + ox < -lx) { m->pos[0] = -lx - ox; moved = TRUE; }
        if (m->pos[2] + oz > lz) { m->pos[2] = lz - oz; moved = TRUE; }
        if (m->pos[2] + oz < -lz) { m->pos[2] = -lz - oz; moved = TRUE; }
        if (moved) {
            // on a steep slope rising towards the inside the step inwards would leave him under the floor
            // (he then fell through it: Shanghai's river bank by the border); back onto it
            struct Surface *floor;
            f32 fy = find_floor(m->pos[0], m->pos[1] + 300.0f, m->pos[2], &floor);
            if (floor != NULL && fy > m->pos[1] && fy - m->pos[1] < 300.0f) {
                m->pos[1] = fy;
                m->marioObj->oPosY = fy;
                m->marioObj->header.gfx.pos[1] = fy;
            }
            m->marioObj->oPosX = m->pos[0];
            m->marioObj->oPosZ = m->pos[2];
            m->marioObj->header.gfx.pos[0] = m->pos[0];
            m->marioObj->header.gfx.pos[2] = m->pos[2];
        }
    }
}

/* blue coins: worth 5, otherwise a yellow coin */
static struct ObjectHitbox sE64BlueCoinHitbox = {
    /* interactType:      */ INTERACT_COIN,
    /* downOffset:        */ 0,
    /* damageOrCoinValue: */ 5,
    /* health:            */ 0,
    /* numLootCoins:      */ 0,
    /* radius:            */ 120,
    /* height:            */ 64,
    /* hurtboxRadius:     */ 0,
    /* hurtboxHeight:     */ 0,
};

void bhv_e64_blue_coin_init(void) {
    obj_set_hitbox(o, &sE64BlueCoinHitbox);
}

void bhv_e64_blue_coin_loop(void) {
    if (o->oInteractStatus & INT_STATUS_INTERACTED) {
        spawn_object(o, MODEL_SPARKLES, bhvCoinSparkles);
        obj_mark_for_deletion(o);
        return;
    }
    o->oAnimState++;
}

/* ------------------------------------------------------------------------------------ the page cache */

/* Blob version 2 streams: a chunk with a page number has its display list, vertices and own textures
   in that page (ROM only). Before it is drawn the page must be in the page cache, a big block of RAM
   taken after the level has loaded; segment 0x0D points at it while the chunk's list runs.
   - A stream thread DMAs requested pages in 16 KB pieces (the audio's own DMAs get the PI in between).
   - Each frame the culling asks for the pages of the visible chunks (and, prefetching, of every page
     near the camera), nearest first, a few at a time.
   - Room is made by evicting pages not drawn for 3 frames (the RDP may still read the last two frames'
     lists): first those nobody wants any more (least recently used), then wanted ones farther away
     than the request. When the cache is full of drawn pages, the farthest one is "doomed" (not drawn
     from now on) and evicted three frames later: near pages always win.
   - A chunk whose page is not in RAM is not drawn that frame (chunksMissing), it never waits. */

#define PAGE_ABSENT  0
#define PAGE_LOADING 1
#define PAGE_READY   2
#define MAX_RESIDENT 1024
#define MAX_WANT     1024
#define MAX_LOADING  8            // pages requested at once (keeps the queue short: priorities stay fresh)
#define PIECE        0x4000       // DMA piece
#define KEEP_FRAMES  3            // a page drawn this recently may still be read by the RDP
#define BIG_PAGE     0x9000       // pages this big go to the cache's top (find_gap)
#define RETRY_FRAMES 8            // no page may make room for a request: its next search after this many frames
#define PREFETCH     5000.0f      // pages this near the camera's focus are loaded even when not in view
#define PREFETCH_BIAS 1000.0f     // ... after the visible ones as near
#define CACHE_SPARE  0x4000       // main pool left free (nothing takes any while a level plays: the stress runs
                                  // least free was all of the old 128 KB spare, Dec 2026)
#define PREFETCH_SHARE 0.4f      // the prefetched pages' share of the cache, at most
#define PREFETCH_SPREAD 4         // the frames one scan of the pages for the prefetch is spread over (~4 ms a frame in
                                  // mupen over Manhattan midtown's 1399 pages when done in one)
/* The page cache's rules against flicker (Dec 2026, docs/knowledge/engineering/page_cache.md "Flicker"):
   - a page's class: COVER (the far tier of a place, or something drawn far out with no coarser version: it is what
     stands between the view and a hole) is asked for at COVER_K of its distance, so it loads first, and is never
     doomed for another page; FB (only near versions of places whose far tier can take over) may be doomed; NOFB
     (nearer things with nothing coarser: props, details) only for a request DOOM_MARGIN x 3 nearer;
   - a drawn page is doomed only for a request from the view DOOM_MARGIN nearer (a COVER request: any FB page),
     after MIN_RESIDENT frames in RAM, and (FB) only while its places' far tier is in RAM: the place shows that tier
     the next frame, no hole;
   - room is made as one window of neighbouring pages (the cache is not compacted: freeing scattered pages
     never makes a gap), the cheapest window: free and unwanted pages first, then pages already on their way out,
     then the farthest doomable ones; a doomed page left in RAM 90 frames is drawn again. */
#define PG_FB        0
#define PG_NOFB      1
#define PG_COVER     2
#define COVER_K      0.35f
#define DOOM_MARGIN  2048.0f
#define MIN_RESIDENT 45
#define DOOM_FRAMES  90
#define COOL_FRAMES  150          // a doomed page's places stay on their far tier this long (no near / far / near)
#define COOL_NEAR    1536.0f
#define MAX_SCANS    6            // window searches a frame (each is O(resident pages): ~0.6 ms in mupen in the jet)

struct PageState {
    u32 addr;          // offset in the cache (valid when not PAGE_ABSENT)
    u32 lastUsed;      // frame it was last drawn
    u32 lastWanted;    // frame it was last visible or near
    u32 doomFrame;     // != 0: not drawn any more (making room for nearer pages) since that frame
    u32 readyFrame;    // frame its load was asked for (MIN_RESIDENT counts from it)
    u32 coolUntil;     // doomed for room: not asked for again before this frame (unless nearer than COOL_NEAR)
    u32 retryAt;       // no room for it last time: the loader looks for some again from this frame
    f32 prio;          // distance (smaller = more important), from lastWanted's frame
    u8 state;
    u8 wantQueued;     // in this frame's want list
    u8 visWant;        // wanted by a chunk in view this frame (only such requests may doom drawn pages)
    u8 cls;            // PG_FB / PG_NOFB / PG_COVER
};

static const struct E64Page *sPageTable;
static s32 sWorldPages;            // a world: page number = draw slot * gE64WorldMaxPages + the region's own page
static s32 sPageShift;             // (log2 gE64WorldMaxPages)

/* page p's table entry (a world's are in its draw slots) */
static inline const struct E64Page *PG(s32 p) {
    if (sWorldPages) {
        return &gE64DrawSlots[p >> sPageShift].pages[p & ((1 << sPageShift) - 1)];
    }
    return &sPageTable[p];
}
/* The cache: offsets [0, sCacheSize) over up to CACHE_REGIONS pieces of RAM, in this order (docs/knowledge/engineering/
   page_cache.md "RAM"):
   - the RAM between the z-buffer and the buffers segment that nothing uses (0x80025C00..0x8005C000, 217 KB: SM64's
     layout leaves it free with the Expansion Pak; checked untouched from power-on through the select screen into a
     level; gE64CullOff 512: not used),
   - a level's collision data in the blob's RAM part (~280 KB in Manhattan midtown): read once, when the area's terrain
     loads (load_area_terrain, after cache_init), so it is locked until then (gE64CullOff 1024: not used),
   - a level's PVS bits in the blob's RAM part (~300 KB in Manhattan midtown): the rows the camera needs are read from
     the ROM instead (pvs_row; gE64CullOff 2048: the PVS stays in RAM),
   - the rest of the main pool from sCache on (the last region: the pause map borrows its top).
   A page never straddles two regions, and none lies in a locked one. */
extern u8 _buffersSegmentNoloadStart[];
static void mark_detail(const u8 *chunks, s32 stride, s32 n, s32 pageBase, s32 pageCount) {
    s32 i;
    if (sPages == NULL || pageBase + pageCount > sPageCount) {
        return;
    }
    for (i = 0; i < pageCount; i++) {
        sPages[pageBase + i].cls = PG_NOFB;
    }
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = (const struct E64Chunk *) (chunks + i * stride);
        if (c->page != 0 && c->page <= pageCount && (c->lodNear != 0 || c->lodFar == 0 || c->lodFar >= 30)) {
            sPages[pageBase + c->page - 1].cls = PG_COVER;
        }
    }
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = (const struct E64Chunk *) (chunks + i * stride);
        if (c->lodNear != 0 && c->altPage != 0 && c->altPage <= pageCount && sPages[pageBase + c->altPage - 1].cls != PG_COVER) {
            sPages[pageBase + c->altPage - 1].cls = PG_FB;
        }
    }
}

#define CACHE_REGIONS 4
static u8 *sCache;                       // (the pool part: the last region)
static u32 sCacheSize;                   // all regions' bytes (= sRegAt[sRegCount])
static u8 *sRegPtr[CACHE_REGIONS];
static u32 sRegAt[CACHE_REGIONS + 1];    // region k: offsets [sRegAt[k], sRegAt[k + 1])
static s32 sRegCount;
static u32 sRegLocked;                   // (bit k: region k may not be used yet)
static u32 sMaxGap = 0xFFFFFFFF;         // (no gap is bigger: find_gap's last failed search; reset when room is made)
static const void *sColData;             // (the collision region's data: unlocked once the area's terrain is it)
static inline s32 region_of(u32 off) {
    s32 k = 0;
    while (k + 1 < sRegCount && off >= sRegAt[k + 1]) {
        k++;
    }
    return k;
}
static inline u8 *cache_ptr(u32 off) {
    s32 k = region_of(off);
    return sRegPtr[k] + (off - sRegAt[k]);
}
static void region_add(u8 *lo, u8 *hi, s32 locked) {
    lo = (u8 *) E64_ALIGN16((u32) lo);
    hi = (u8 *) ((u32) hi & ~15);
    if (sRegCount < CACHE_REGIONS && hi > lo + 0x8000) {
        sRegPtr[sRegCount] = lo;
        sRegAt[sRegCount + 1] = sRegAt[sRegCount] + (u32) (hi - lo);
        if (locked) {
            sRegLocked |= 1 << sRegCount;
        }
        sRegCount++;
        sCacheSize = sRegAt[sRegCount];
    }
}
static void regions_reset(void) {
    sMaxGap = 0xFFFFFFFF;
    sCache = NULL;
    sCacheSize = 0;
    sRegCount = 0;
    sRegAt[0] = 0;
    sRegLocked = 0;
    sColData = NULL;
}
static u16 sRes[MAX_RESIDENT];   // the pages in the cache, by address
static s32 sResCount;
static u16 sWant[MAX_WANT];
static s32 sWantCount;
static u32 sFrame;
static u32 sFirstFrame;

static u32 sBorrowed;          // bytes the pause map borrowed from the cache's top

// the stream thread
static OSThread sStreamThread;
static u64 sStreamStack[0x200];
static OSMesgQueue sReqQueue, sDoneQueue, sPieceQueue;
static OSMesg sReqBuf[16], sDoneBuf[16], sPieceBuf[1];
static OSIoMesg sPieceIo;
static s32 sStreamStarted;
static volatile u32 sReqDst[16];  // (per request slot: RAM address, ROM address, size)
static volatile u32 sReqSrc[16];
static volatile u32 sReqLen[16];
static s32 sReqSlot;

static void stream_thread(UNUSED void *arg) {
    OSMesg msg;

    for (;;) {
        s32 slot;
        u32 dst, src, len;
        osRecvMesg(&sReqQueue, &msg, OS_MESG_BLOCK);
        slot = ((u32) msg >> 16) & 15;
        dst = sReqDst[slot], src = sReqSrc[slot], len = sReqLen[slot];
        osInvalDCache((void *) dst, len);
        while (len != 0) {
            u32 n = len > PIECE ? PIECE : len;
            osPiStartDma(&sPieceIo, OS_MESG_PRI_NORMAL, OS_READ, src, (void *) dst, n, &sPieceQueue);
            osRecvMesg(&sPieceQueue, NULL, OS_MESG_BLOCK);
            src += n, dst += n, len -= n;
        }
        osSendMesg(&sDoneQueue, msg, OS_MESG_BLOCK); // (the page number in the low bits)
    }
}

static void stream_start(void) {
    if (sStreamStarted) {
        return;
    }
    osCreateMesgQueue(&sReqQueue, sReqBuf, ARRAY_COUNT(sReqBuf));
    osCreateMesgQueue(&sDoneQueue, sDoneBuf, ARRAY_COUNT(sDoneBuf));
    osCreateMesgQueue(&sPieceQueue, sPieceBuf, ARRAY_COUNT(sPieceBuf));
    osCreateThread(&sStreamThread, 7, stream_thread, NULL, sStreamStack + ARRAY_COUNT(sStreamStack), 15);
    osStartThread(&sStreamThread);
    sStreamStarted = TRUE;
}

static void page_done(OSMesg msg) {
    s32 p = (u32) msg & 0xFFFF;
    if (sPages != NULL && p < sPageCount && sPages[p].state == PAGE_LOADING) {
        sPages[p].state = PAGE_READY;
    }
    gE64.pagesLoading--;
}

/* all requests done (before the cache's memory goes back to the pool) */
static void stream_drain(void) {
    OSMesg msg;
    while (gE64.pagesLoading > 0) {
        osRecvMesg(&sDoneQueue, &msg, OS_MESG_BLOCK);
        page_done(msg);
    }
}

/* ------------------------------------------------------------------------------------ the PVS's rows from the ROM

   A level's PVS (pvs.js: per eye height level and 1200-unit cell, a bit per chunk) is ~300 KB in a dense city, and one
   row of it is needed at a time. Its header and eye heights stay in RAM, the rows are read from the ROM into PVS_ROWS
   slots: the camera's own row at once (a high-priority read: it waits for at most the piece of a page in flight), its
   cell's 8 neighbours at its height one by one in the background, so crossing into a cell finds its row there. */
#define PVS_ROWS 16
static u8 *sPvsBuf;                 // PVS_ROWS x sPvsStride
static s32 sPvsKey[PVS_ROWS];       // level * cells + cell, -1 none
static u32 sPvsUsed[PVS_ROWS];
static u32 sPvsStride, sPvsRom;     // a slot's bytes; the ROM address of the first row
static const struct E64Pvs *sPvs;   // (NULL: the PVS is not streamed)
static s32 sPvsPend = -1;           // the slot of the background read in flight
static OSIoMesg sPvsIo, sPvsNowIo;
static OSMesgQueue sPvsQueue, sPvsNowQueue;
static OSMesg sPvsMsg[1], sPvsNowMsg[1];

static void pvs_reset(void) {
    s32 i;
    if (sPvsPend >= 0) {
        osRecvMesg(&sPvsQueue, NULL, OS_MESG_BLOCK); // (no DMA may still write there)
        sPvsPend = -1;
    }
    sPvs = NULL;
    for (i = 0; i < PVS_ROWS; i++) {
        sPvsKey[i] = -1;
    }
}

static void pvs_queues(void);

/* the level's PVS rows stream (cache_init: before the cache takes the pool) -> the bits' RAM, for the cache */
static s32 pvs_stream_init(const struct E64Header *h, u8 **lo, u8 **hi) {
    const struct E64Pvs *p;
    u32 cells, bits;
    pvs_reset();
    if ((gE64CullOff & 2048) || h->version < 3 || h->pvs == 0 || gE64.loaded != 1) {
        return FALSE;
    }
    p = segmented_to_virtual((void *) h->pvs);
    cells = p->nx * p->nz;
    *lo = (u8 *) ((const s16 *) (p + 1) + p->levels * cells);
    bits = p->levels * cells * p->bytesPerCell;
    *hi = *lo + bits;
    if (p->bytesPerCell == 0 || bits < 0x10000 || *hi > (u8 *) h + h->totalSize) {
        return FALSE;
    }
    sPvsStride = E64_ALIGN16(p->bytesPerCell + 8);
    sPvsBuf = main_pool_alloc(PVS_ROWS * sPvsStride, MEMORY_POOL_LEFT);
    if (sPvsBuf == NULL) {
        return FALSE;
    }
    pvs_queues();
    sPvsRom = E64_BLOB_ROM + (u32) (*lo - (u8 *) h);
    sPvs = p;
    return TRUE;
}

/* (a row's read: from an even ROM address into the slot, the row at the returned offset) */
static u32 pvs_read(s32 slot, s32 key, OSIoMesg *io, OSMesgQueue *q, s32 pri) {
    u32 rom = sPvsRom + (u32) key * sPvs->bytesPerCell, at = rom & ~7u, off = rom - at;
    u8 *dst = sPvsBuf + slot * sPvsStride;
    osInvalDCache(dst, sPvsStride);
    osPiStartDma(io, pri, OS_READ, at, dst, E64_ALIGN16(off + sPvs->bytesPerCell), q);
    sPvsKey[slot] = key;
    return off;
}

/* the row of cell (ci, cj) at eye height level l -> its bits (read now if it is not here) */
static const u8 *pvs_row(s32 l, s32 ci, s32 cj) {
    s32 cells = sPvs->nx * sPvs->nz, key = l * cells + cj * sPvs->nx + ci, i, slot = -1, k;
    u32 oldest = 0xFFFFFFFF;
    if (sPvsPend >= 0 && osRecvMesg(&sPvsQueue, NULL, OS_MESG_NOBLOCK) != -1) {
        sPvsPend = -1; // (the background read is in)
    }
    for (i = 0; i < PVS_ROWS; i++) {
        if (sPvsKey[i] == key) {
            if (i == sPvsPend) {
                osRecvMesg(&sPvsQueue, NULL, OS_MESG_BLOCK); // (asked for in the background: wait for it)
                sPvsPend = -1;
            }
            slot = i;
            break;
        }
    }
    if (slot < 0) {
        for (i = 0; i < PVS_ROWS; i++) {
            if (i != sPvsPend && sPvsUsed[i] < oldest) {
                oldest = sPvsUsed[i], slot = i;
            }
        }
        pvs_read(slot, key, &sPvsNowIo, &sPvsNowQueue, OS_MESG_PRI_HIGH);
        osRecvMesg(&sPvsNowQueue, NULL, OS_MESG_BLOCK);
        gE64Prof[6]++;
    }
    sPvsUsed[slot] = sFrame;
    // (one neighbour a frame in the background: the first of the 8 around that is not here)
    if (sPvsPend < 0) {
        for (k = 0; k < 9; k++) {
            s32 ni = ci + k % 3 - 1, nj = cj + k / 3 - 1, nk = l * cells + nj * sPvs->nx + ni, have = FALSE, s2 = -1;
            if (k == 4 || ni < 0 || nj < 0 || ni >= sPvs->nx || nj >= sPvs->nz) {
                continue;
            }
            oldest = 0xFFFFFFFF;
            for (i = 0; i < PVS_ROWS; i++) {
                have |= sPvsKey[i] == nk;
                if (i != slot && sPvsUsed[i] < oldest) {
                    oldest = sPvsUsed[i], s2 = i;
                }
            }
            if (!have && s2 >= 0) {
                pvs_read(s2, nk, &sPvsIo, &sPvsQueue, OS_MESG_PRI_NORMAL);
                sPvsUsed[s2] = sFrame; // (not the next one taken)
                sPvsPend = s2;
                break;
            }
        }
    }
    return sPvsBuf + slot * sPvsStride + ((sPvsRom + (u32) key * sPvs->bytesPerCell) & 7u);
}

/* ------------------------------------------------------------------------------------ the world PVS (v4 worlds)

   blob.js / pvs.js computeWorldPvs (E64World.reserved[2]): per region, n x n cells; a cell's record holds its eye
   levels' heights and per level a row of bits over the chunks of the regions within `radius` of the cell's region
   (dj, then di; ceil(chunkCount / 8) bytes each, only the world's own regions). The camera region's cell index is
   read when the camera enters a region, a record when the camera enters its cell (a high-priority read: ~1 KB, the
   camera crosses a cell -- 10 m at 1:1 -- every second or so); WPVS_RECS of them stay. gE64CullOff 8192: off.
   Dec 2026: Midtown 1:1 street views 24-26 -> ~30 fps in ares (most of the window is behind the next facades). */
#define WPVS_RECS 4
#define WPVS_MAX_N 16
#define WPVS_MAX_RAD 2
#define WPVS_SIDE (2 * WPVS_MAX_RAD + 1)
static struct E64WPvs sWp;          // (version 0: none)
static u32 sWpRom;                  // the head's ROM address
static u8 *sWpBuf, *sWpHead, *sWpTmp; // the records; the camera region's block head + cell index; 16 bytes
static const u16 *sWpIndex;         // (in sWpHead) the camera region's records per cell
static u32 sWpStride;
static s32 sWpRegion = -1;          // the core region whose head is in sWpHead (-1 none)
static s32 sWpI, sWpJ;              // ... its place in the big grid
static u32 sWpBlock;                // its block's ROM address (0: no sets there)
static u32 sWpRecBytes, sWpRowBytes;
static s32 sWpKey[WPVS_RECS];       // region << 16 | record, -1 none
static u32 sWpUsed[WPVS_RECS];
static s16 sWpOff[WPVS_SIDE * WPVS_SIDE]; // a neighbour's bytes in a row, -1 none
s32 gE64WPvsReads;                  // (tests) records read

static void wpvs_reset(void) {
    s32 i;
    sWp.version = 0;
    sWpRegion = -1;
    for (i = 0; i < WPVS_RECS; i++) {
        sWpKey[i] = -1;
    }
}

/* (a synchronous high-priority read of len bytes at rom into dst (cap bytes) -> where they landed) */
static const u8 *wpvs_read(u8 *dst, u32 cap, u32 rom, u32 len) {
    u32 at = rom & ~7u, off = rom - at, n = E64_ALIGN16(off + len);
    if (n > cap) {
        return NULL;
    }
    osInvalDCache(dst, n);
    osPiStartDma(&sPvsNowIo, OS_MESG_PRI_HIGH, OS_READ, at, dst, n, &sPvsNowQueue);
    osRecvMesg(&sPvsNowQueue, NULL, OS_MESG_BLOCK);
    gE64Prof[6]++;
    return dst + off;
}

static void pvs_queues(void) {
    static s32 queues;
    if (!queues) {
        osCreateMesgQueue(&sPvsQueue, sPvsMsg, 1);
        osCreateMesgQueue(&sPvsNowQueue, sPvsNowMsg, 1);
        queues = TRUE;
    }
}

/* (cache_init, a world: before the cache takes the pool) the world's PVS head and its buffers */
static void wpvs_init(const struct E64Header *h) {
    const struct E64World *w;
    static u8 head[48] __attribute__((aligned(16)));
    const struct E64WPvs *p;
    wpvs_reset();
    if ((gE64CullOff & 8192) || h->version < 4 || h->world == 0) {
        return;
    }
    w = segmented_to_virtual((void *) h->world);
    if (w->reserved[2] == 0) {
        return;
    }
    pvs_queues();
    sWpRom = E64_BLOB_ROM + w->reserved[2];
    p = (const struct E64WPvs *) wpvs_read(head, sizeof(head), sWpRom, sizeof(struct E64WPvs));
    if (p == NULL || p->version != 1 || p->n == 0 || p->n > WPVS_MAX_N || p->levels == 0 || p->levels > 4
        || p->radius > WPVS_MAX_RAD || p->recMax == 0 || p->recMax > 8192 || (u32) p->cell * p->n != w->regionSize) {
        return;
    }
    sWpStride = E64_ALIGN16(p->recMax + 8);
    sWpBuf = main_pool_alloc(WPVS_RECS * sWpStride + E64_ALIGN16(8 + 2 * p->n * p->n + 8) + 16, MEMORY_POOL_LEFT);
    if (sWpBuf == NULL) {
        return;
    }
    sWpHead = sWpBuf + WPVS_RECS * sWpStride;
    sWpTmp = sWpHead + E64_ALIGN16(8 + 2 * p->n * p->n + 8);
    sWp = *p;
}

/* the end of SM64 collision data (COL_INIT .. COL_END) at d, before `limit` -> NULL when it holds something whose
   length it cannot tell (special objects) or does not end there */
static u8 *collision_end(u8 *d0, u8 *limit) {
    s16 *d = (s16 *) d0;
    while ((u8 *) (d + 2) <= limit) {
        s32 t = *d++, n;
        if (t == TERRAIN_LOAD_CONTINUE) {
            continue;
        }
        if (t == TERRAIN_LOAD_END) {
            return (u8 *) d;
        }
        n = *d++;
        if (n < 0) {
            return NULL;
        }
        if (t == TERRAIN_LOAD_VERTICES) {
            d += 3 * n;
        } else if (t == TERRAIN_LOAD_ENVIRONMENT) {
            d += 6 * n;
        } else if (TERRAIN_LOAD_IS_SURFACE_TYPE_LOW(t) || TERRAIN_LOAD_IS_SURFACE_TYPE_HIGH(t)) {
            s32 force = t == SURFACE_0004 || t == SURFACE_FLOWING_WATER || t == SURFACE_DEEP_MOVING_QUICKSAND
                        || t == SURFACE_SHALLOW_MOVING_QUICKSAND || t == SURFACE_MOVING_QUICKSAND
                        || t == SURFACE_HORIZONTAL_WIND || t == SURFACE_INSTANT_MOVING_QUICKSAND;
            d += (3 + force) * n;
        } else {
            return NULL; // (special objects: their records' lengths depend on presets)
        }
    }
    return NULL;
}

/* the collision region: free once the area's terrain was made from it (load_area_terrain runs after cache_init; the
   water boxes it points gEnvironmentRegions at are replaced by the manager's copy, sWater, before any page loads) */
static void regions_unlock(void) {
    if (sRegLocked == 0 || sColData == NULL || gCurrentArea == NULL || gCurrentArea->terrainData != sColData
        || gNumStaticSurfaces <= 0) {
        return;
    }
    if (gEnvironmentRegions != NULL && gEnvironmentRegions != sWater) {
        return; // (still the water boxes in the collision data: the manager's copy comes with its first update)
    }
    sRegLocked = 0;
    sMaxGap = 0xFFFFFFFF;
}

/* after the level is loaded: the rest of the main pool becomes the page cache */
static void cache_init(void) {
    const struct E64Header *h = gE64.header;
    s32 avail;

    stream_drain();
    sPages = NULL;
    sPageCount = 0;
    sPageShiftForDetail = 0;
    places_reset();
    pvs_reset();
    wpvs_reset();
    regions_reset();
    sResCount = 0;
    sBorrowed = 0;
    gE64Prof[6] = 0;
    e64_map_level_init();
    e64_hud_counters_reset(); // (the compact HUD starts hidden)
    e64_map_cache_alloc(); // (a fine map level: the radar's tile cache, before the page cache takes the rest)
    gE64.cacheSize = gE64.cacheUsed = 0;
    gE64.pagesResident = gE64.pageLoads = gE64.pagesLoading = gE64.maxMissing = 0;
    gE64.bytesLoaded = 0;
    // (no pages but a map: a cache all the same, for the pause screen's sharper map level, e64_map.c)
    sWorldPages = FALSE;
    if (gE64World.on) {
        // a world: every draw slot's pages (e64_world.c loads the slots)
        sWorldPages = TRUE;
        for (sPageShift = 0; (1 << sPageShift) < gE64WorldMaxPages; sPageShift++) {
        }
        stream_start();
        sPageTable = NULL;
        sPageCount = MIN(E64_DRAW_SLOTS << sPageShift, 0xFFFF);
    } else {
        if (h->version < 2 || ((h->pageCount == 0 || h->pageTable == 0) && !(h->version >= 3 && h->map != 0))) {
            return;
        }
        stream_start();
        sPageTable = segmented_to_virtual((void *) h->pageTable);
        sPageCount = h->pageTable != 0 ? MIN((s32) h->pageCount, 0xFFFF) : 0;
    }
    sPages = main_pool_alloc(sizeof(struct PageState) * MAX(sPageCount, 1), MEMORY_POOL_LEFT);
    if (sPages == NULL) {
        sPageCount = 0;
        return;
    }
    bzero(sPages, sizeof(struct PageState) * sPageCount);
    sPageShiftForDetail = 0;
    if (sWorldPages) {
        s32 s;
        sPageShiftForDetail = sPageShift;
        for (s = 0; s < E64_DRAW_SLOTS; s++) {
            slot_info(s);
        }
        wpvs_init(h); // (its buffers: before the cache takes the pool)
    } else if (h->version >= 2 && h->chunkTable != 0) {
        mark_detail(segmented_to_virtual((void *) h->chunkTable), sizeof(struct E64Chunk), h->chunkCount, 0, sPageCount);
    }
    // the places (a level's near / far tiers, below) before the cache takes the rest of the pool
    if (!sWorldPages && h->version >= 2 && h->chunkTable != 0) {
        places_alloc(h);
    }
    // the cache: the free RAM below the buffers segment, a level's collision data once loaded, the pool's rest
    if (!(gE64CullOff & 512)) {
        region_add((u8 *) gZBuffer + sizeof(gZBuffer), _buffersSegmentNoloadStart, FALSE);
    }
    if (!(gE64CullOff & 1024) && !sWorldPages && gE64CacheCap == 0 && gE64.loaded == 1 && h->collision != 0) {
        u8 *c0 = segmented_to_virtual((void *) h->collision);
        u8 *c1 = collision_end(c0, (u8 *) h + h->totalSize);
        if (c1 != NULL) {
            sColData = c0;
            region_add(c0, c1, TRUE);
        }
    }
    if (!sWorldPages && gE64CacheCap == 0) {
        u8 *lo, *hi;
        if (pvs_stream_init(h, &lo, &hi)) {
            region_add(lo, hi, FALSE);
        }
    }
    if (sWorldPages) {
        // a continuous world's far layer: its cache now, from what the level left (a 10 km world's 512 KB taken
        // earlier hung the boot), keeping the page cache its minimum
        e64_cw_far_alloc(E64_WORLD_MIN_CACHE + CACHE_SPARE);
    }
    avail = (s32) main_pool_available() - CACHE_SPARE;
    if (gE64CacheCap != 0 && avail + (s32) sCacheSize > (s32) gE64CacheCap) {
        avail = (s32) gE64CacheCap - (s32) sCacheSize;
    }
    if (avail > 0x10000 && sRegCount < CACHE_REGIONS) {
        sCache = main_pool_alloc(avail & ~15, MEMORY_POOL_LEFT);
        if (sCache != NULL) {
            region_add(sCache, sCache + (avail & ~15), FALSE);
        }
    }
    if (sCache == NULL) {
        regions_reset();
    }
    gE64.cacheSize = sCacheSize;
    if (sCache != NULL && !sWorldPages && sPlaceCount > 0) {
        places_build(h); // (the cache's bytes are its scratch: nothing is loaded yet)
    }
    sFirstFrame = gGlobalTimer;
}

/* (CALL after the level's loop, before CLEAR_LEVEL: no DMA may still write into the cache) */
s32 e64_stream_stop(UNUSED s16 arg, s32 reg) {
    stream_drain();
    e64_cw_unload(); // (the continuous world's far pages: no DMA in flight)
    gE64World.on = FALSE; // (no world updates outside the level)
    gCellOffX = gCellOffZ = 0; // (the next level's grid is not wrapped)
    gE64PendBytes = 0;         // (and no world surface owes a shift)
    sWorldPages = FALSE;
    sBorrowed = 0;
    e64_map_level_init();
    sPages = NULL;
    sPageCount = 0;
    places_reset();
    pvs_reset();
    wpvs_reset();
    regions_reset();
    sResCount = 0;
    return reg;
}

static void res_remove(s32 k) {
    s32 p = sRes[k], i;
    sPages[p].state = PAGE_ABSENT;
    sPages[p].doomFrame = 0;
    gE64.cacheUsed -= PG(p)->size;
    sMaxGap = 0xFFFFFFFF;
    for (i = k; i < sResCount - 1; i++) {
        sRes[i] = sRes[i + 1];
    }
    sResCount--;
}

static void stream_poll(void);

/* (e64_world.c) a draw slot gets another region: its pages leave the cache (after the DMAs in flight: one may be
   writing one of them) and their states start afresh */
void e64_world_drop_slot_pages(s32 slot, s32 drain) {
    s32 i, p0, p1;

    if (!sWorldPages || sPages == NULL) {
        return;
    }
    p0 = slot << sPageShift, p1 = (slot + 1) << sPageShift;
    if (drain) {
        stream_drain();
    } else {
        stream_poll();
    }
    for (i = sResCount - 1; i >= 0; i--) {
        if (sRes[i] >= p0 && sRes[i] < p1) {
            res_remove(i);
        }
    }
    for (i = 0; i < sWantCount; i++) {
        if (sWant[i] >= p0 && sWant[i] < p1) {
            sWant[i--] = sWant[--sWantCount];
        }
    }
    bzero(&sPages[p0], sizeof(struct PageState) * (p1 - p0));
}

/* (e64_world.c) a page of the slot is still being DMA'd: its region cannot be swapped yet */
s32 e64_world_slot_busy(s32 slot) {
    s32 p, p0, p1;
    if (!sWorldPages || sPages == NULL) {
        return FALSE;
    }
    stream_poll();
    p0 = slot << sPageShift, p1 = (slot + 1) << sPageShift;
    for (p = p0; p < p1; p++) {
        if (sPages[p].state == PAGE_LOADING) {
            return TRUE;
        }
    }
    return FALSE;
}

/* The pause screen's big map borrows the top of the cache for its sharper map level (e64_map.c): only while the
   world is not drawn (paused, for a few frames already, so no display list in flight reads a page there). The pages
   there are dropped, the cache is smaller until e64_cache_return. */
void *e64_cache_borrow(u32 size) {
    s32 i;
    size = E64_ALIGN16(size);
    if (sBorrowed != 0) {
        return sBorrowed >= size ? sCache + (sCacheSize - sRegAt[sRegCount - 1]) : NULL;
    }
    if (sCache == NULL || size + 0x40000 > sCacheSize - sRegAt[sRegCount - 1]) {
        return NULL;
    }
    stream_drain(); // (no DMA may still write there)
    for (i = sResCount - 1; i >= 0; i--) {
        s32 p = sRes[i];
        if (sPages[p].addr + PG(p)->size > sCacheSize - size) {
            res_remove(i);
        }
    }
    sCacheSize -= size;
    sRegAt[sRegCount] = sCacheSize;
    sBorrowed = size;
    gE64.cacheSize = sCacheSize;
    return sCache + (sCacheSize - sRegAt[sRegCount - 1]);
}

void e64_cache_return(void) {
    if (sBorrowed != 0 && sCache != NULL) {
        sCacheSize += sBorrowed;
        sRegAt[sRegCount] = sCacheSize;
        sMaxGap = 0xFFFFFFFF;
        gE64.cacheSize = sCacheSize;
    }
    sBorrowed = 0;
}

/* a gap of `size` bytes in the cache (never across a regions' border nor in a locked region) -> its offset and the
   sRes position, or -1. The small pages fill the cache from the bottom, the big ones (BIG_PAGE) from the top: the holes
   a small page leaves are not where a big one needs a run (Dec 2026: a car's 78 KB props page found no window among
   the idle 6-28 KB far tiles, page_cache.md) */
static s32 find_gap(u32 size, s32 *at) {
    s32 i, top = size >= BIG_PAGE, found = -1;
    u32 start = 0, most = 0;
    if (size > sMaxGap) {
        return -1;
    }
    for (i = 0; i <= sResCount; i++) {
        u32 end = i < sResCount ? sPages[sRes[i]].addr : sCacheSize, s0 = start;
        // (the gap's part in each region it spans)
        while (s0 < end) {
            s32 k = region_of(s0);
            u32 e = MIN(end, sRegAt[k + 1]);
            if (!(sRegLocked & (1 << k)) && e > s0 && e - s0 > most) {
                most = e - s0;
            }
            if (!(sRegLocked & (1 << k)) && e >= s0 + size) {
                *at = i;
                if (!top) {
                    return (s32) s0;
                }
                found = (s32) ((e - size) & ~15); // (the last fit, at its end)
            }
            s0 = sRegAt[k + 1];
        }
        if (i < sResCount) {
            start = MAX(start, sPages[sRes[i]].addr + PG(sRes[i])->size);
        }
    }
    if (found < 0) {
        sMaxGap = most;
    }
    return found;
}

/* the page is in RAM and may be drawn: not doomed (or doomed so long ago that nobody took its room) */
static inline s32 page_ok(s32 p) {
    const struct PageState *ps = &sPages[p];
    return ps->state == PAGE_READY && (ps->doomFrame == 0 || sFrame - ps->doomFrame >= DOOM_FRAMES);
}

static s32 page_fallback_ok(s32 p);
static s32 sScans;   // (window searches this frame)

/* what freeing resident page k (sRes index) for a request (prio, from the view: mayDoom) costs: -1 it may not go,
   0..: the lower the better. *act: 0 free now, 1 on its way out already (wait), 2 to be doomed */
static s32 victim_cost(s32 k, f32 prio, s32 mayDoom, s32 cover, s32 *act) {
    s32 p = sRes[k];
    struct PageState *q = &sPages[p];
    s32 used = q->lastUsed + KEEP_FRAMES > sFrame;
    f32 margin;

    if (q->state != PAGE_READY) {
        return -1;
    }
    if (q->doomFrame != 0) {
        *act = used ? 1 : 0;
        return 0;
    }
    if (q->lastWanted + KEEP_FRAMES <= sFrame) {
        // not wanted: the coarse tiers and the recently wanted ones last
        *act = used ? 1 : 0;
        return 2 + (q->cls == PG_COVER ? 8 : 0) + (sFrame - q->lastWanted < 60 ? 4 : 0);
    }
    if (!mayDoom) {
        return -1;
    }
    if (!used) {
        // wanted but not drawn (prefetched, a near place's far chunk kept as its fallback, its members out of view):
        // nothing on screen changes when it goes -- for a nearer one (one loaded MIN_RESIDENT ago: clearly nearer),
        // or for the coverage
        if ((q->prio <= prio && !(cover && q->cls != PG_COVER))
            || (sFrame - q->readyFrame < MIN_RESIDENT && q->prio <= prio + DOOM_MARGIN)) {
            return -1;
        }
        *act = 0;
        return 16 + (q->cls == PG_COVER ? 16 : 0);
    }
    if (sFrame - q->readyFrame < MIN_RESIDENT) {
        return -1;
    }
    if (q->cls == PG_COVER) {
        return -1;
    }
    // (a COVER page from the view takes the room of any page whose places can show their far tier instead: the
    //  coverage comes first, at any distance)
    margin = q->cls == PG_NOFB ? 3.0f * DOOM_MARGIN : DOOM_MARGIN;
    if ((!(cover && q->cls == PG_FB) && q->prio <= prio + margin) || (q->cls == PG_FB && !page_fallback_ok(p))) {
        return -1;
    }
    *act = 2;
    return 64 + (q->prio < 16384.0f ? (s32) ((16384.0f - q->prio) * (1.0f / 256.0f)) : 0);
}

/* room for page p (priority prio; mayDoom: asked for by a chunk in view) -> TRUE when it has an address. Without a
   gap: the cheapest window of neighbouring pages that may go (victim_cost) -- freed now when all of it may go now,
   else what must be doomed is doomed and the request waits a few frames for its room */
static s16 sVCost[MAX_RESIDENT];   // (cache_alloc's scan: each resident page's victim_cost, its act)
static u8 sVAct[MAX_RESIDENT];       // (act | region << 2)
static s32 sAllocWait;   // (cache_alloc's FALSE: the frames until a new search may find room, 0 one was not made)

static s32 cache_alloc(s32 p, f32 prio, s32 mayDoom) {
    u32 size = PG(p)->size;
    s32 i, j, at, addr, best = -1, bestJ = -1, bestCost = 0x7FFFFFFF, bestAct = 0;

    sAllocWait = 0;
    if (size > sCacheSize || sResCount >= MAX_RESIDENT) {
        sAllocWait = 30;
        return FALSE;
    }
    for (;;) {
        addr = find_gap(size, &at);
        if (addr >= 0) {
            for (i = sResCount; i > at; i--) {
                sRes[i] = sRes[i - 1];
            }
            sRes[at] = p;
            sResCount++;
            sPages[p].addr = addr;
            sPages[p].readyFrame = sFrame;
            gE64.cacheUsed += size;
            return TRUE;
        }
        if (best >= 0 || sScans >= MAX_SCANS) {
            return FALSE;
        }
        sScans++;
        // each resident page's cost once (victim_cost looks at its places: the windows overlap)
        for (j = 0; j < sResCount; j++) {
            s32 a = 0, c = victim_cost(j, prio, mayDoom, sPages[p].cls == PG_COVER, &a);
            if (c >= 0 && size < BIG_PAGE && PG(sRes[j])->size >= BIG_PAGE) {
                c += 24; // (a small page takes a big one's room last: the big ones' runs stay whole)
            }
            sVCost[j] = (s16) MIN(c, 0x7FFF);
            sVAct[j] = (u8) a | (region_of(sPages[sRes[j]].addr) << 2);
        }
        // windows: from the end of page i - 1 (or a region's start) over pages i..j, the fewest pages that make room
        // (two pointers: as i moves up, so does the smallest j that fits)
        {
            s32 cost = 0, n1 = 0, n2 = 0;
            u32 regEnd = 0;
            j = -1;
            for (i = 0; i < sResCount;) {
                u32 start, end;
                s32 fit = FALSE;
                if (sVCost[i] < 0) {
                    i++, j = -1;
                    continue;
                }
                if (j < i) {
                    regEnd = sRegAt[(sVAct[i] >> 2) + 1];
                    j = i, cost = sVCost[i], n1 = (sVAct[i] & 3) == 1, n2 = (sVAct[i] & 3) == 2;
                }
                start = i == 0 ? 0 : sPages[sRes[i - 1]].addr + PG(sRes[i - 1])->size;
                start = MAX(start, sRegAt[sVAct[i] >> 2]); // (the region page i is in)
                for (;;) {
                    end = MIN(j + 1 < sResCount ? sPages[sRes[j + 1]].addr : sCacheSize, regEnd);
                    if (end >= start + size) {
                        fit = TRUE;
                        break;
                    }
                    if (end == regEnd || j + 1 >= sResCount || sVCost[j + 1] < 0) {
                        break; // (blocked: no window from i..j's pages reaches past here)
                    }
                    j++;
                    cost += sVCost[j], n1 += (sVAct[j] & 3) == 1, n2 += (sVAct[j] & 3) == 2;
                }
                if (!fit) {
                    i = j + 1, j = -1;
                    continue;
                }
                if (cost < bestCost || (cost == bestCost && size >= BIG_PAGE)) { // (big: the highest of equals)
                    best = i, bestJ = j, bestCost = cost, bestAct = n2 > 0 ? 2 : n1 > 0 ? 1 : 0;
                }
                cost -= sVCost[i], n1 -= (sVAct[i] & 3) == 1, n2 -= (sVAct[i] & 3) == 2;
                i++;
            }
        }
        if (best < 0) {
            sAllocWait = RETRY_FRAMES; // (nothing may go for it now: the pages age, the priorities change)
            return FALSE;
        }
        if (bestAct == 0) {
            for (j = bestJ; j >= best; j--) {
                struct PageState *q = &sPages[sRes[j]];
                if (q->lastWanted + KEEP_FRAMES > sFrame) {
                    q->coolUntil = sFrame + COOL_FRAMES; // (still wanted: not asked for again at once)
                }
                res_remove(j);
            }
            continue; // (the gap is there now)
        }
        if (bestAct == 2) {
            for (j = best; j <= bestJ; j++) {
                struct PageState *q = &sPages[sRes[j]];
                if (q->doomFrame == 0 && q->lastWanted + KEEP_FRAMES > sFrame) {
                    q->doomFrame = sFrame; // (its places show their far tier from the next frame; it goes once undrawn)
                    q->coolUntil = sFrame + COOL_FRAMES;
                }
            }
        }
        sAllocWait = bestAct == 2 ? KEEP_FRAMES + 1 : 1; // (the room is there once the doomed ones are undrawn)
        return FALSE;
    }
}

/* the FPU's own square root (libm's sqrtf is a call with an errno branch: ~1500 calls a frame in cull_chunks) */
static inline f32 e64_sqrtf(f32 v) {
    f32 r;
    __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(v));
    return r;
}

/* page p is wanted this frame at distance prio (vis: by a chunk in view -- only those may doom drawn pages) */
static void want_page(s32 p, f32 prio, s32 vis) {
    struct PageState *ps = &sPages[p];

    if (ps->cls == PG_COVER) {
        prio *= COVER_K;
    }
    if (ps->lastWanted != sFrame) {
        ps->lastWanted = sFrame;
        ps->prio = prio;
        ps->wantQueued = FALSE;
        ps->visWant = vis;
    } else {
        if (prio < ps->prio) {
            ps->prio = prio;
        }
        ps->visWant |= vis;
    }
    if (ps->state == PAGE_ABSENT && !ps->wantQueued && sWantCount < MAX_WANT
        && (ps->coolUntil <= sFrame || ps->prio < COOL_NEAR || ps->coolUntil > sFrame + COOL_FRAMES)) {
        ps->wantQueued = TRUE;
        sWant[sWantCount++] = p;
    }
}

/* the page is in RAM and may be drawn (and is marked drawn) */
static s32 page_ready(s32 p) {
    struct PageState *ps = &sPages[p];
    if (!page_ok(p)) {
        return FALSE;
    }
    ps->doomFrame = 0; // (doomed DOOM_FRAMES ago and still here: the pressure is gone)
    ps->lastUsed = sFrame;
    return TRUE;
}

/* ---------------------------------------------------------------------- places: one tier of a place at a time

   A level's far chunks (a chunk with lodNear: gf the far ground, g the mid ground, bf the far facades, ...) and the
   chunks they stand for (lodFar = its lodNear, same layer and family, the boxes overlapping by more than half the
   smaller: g for gf; the near ground h for g, cut into pieces on several pages; b for bf) make a place. A place shows
   exactly one tier: its far chunk (PL_FAR) or all of its near chunks (PL_NEAR) -- never both (the same ground drawn
   two or three times z-fought, Dec 2026: gf took an h page as its altPage and was drawn on top of g under the
   camera), never a mix with holes where a piece's page is missing. It turns near inside the far chunk's lodNear once
   every near chunk's page is in RAM, and back to far past lodNear + PLACE_HYST once the far chunk's page is (no
   flips at the switch distance as the camera turns round Mario); a place whose far chunk is the near chunk of a place
   still far shows nothing of its own (PL_OFF: g / h under a far gf). Made when the level loads, from the chunk table
   (any blob; worlds keep the altPage stand-in). gE64CullOff 256: off (the old per-chunk switches). */
#define NO_PLACE 0xFFFF
#define PL_FAR  0
#define PL_NEAR 1
#define PL_OFF  2
#define PLACE_HYST 1024.0f
#define PLACE_SLACK 2048.0f       // a group of near chunks is culled this far past its lodFar only (its place decides: near
                                  // until PLACE_HYST past; 6144 cost the jet ~3 ms of chunk tests, Dec 2026)
#define LOD_HYST 512.0f           // a chunk with no place drawn last frame: its limits this much wider
#define FALLBACK_BIAS 3000.0f     // a near place's far chunk stays asked for (its fallback), after the rest
struct Place {
    u16 far, parent;   // the far chunk; the place it is a near chunk of (NO_PLACE: none)
    u16 at, n;         // its near chunks: sPlMem[at .. at + n)
    u8 state, want, pad[2]; // want: 1 its near chunks' pages, 2 its far chunk's page (leaving its band without it)
};
static struct Place *sPlace;
static u16 *sAsNear, *sAsFar, *sPlMem, *sPgAt, *sPgCh;
static const u8 *sPlBase;
static s32 sPlN;
#define PCH(i) ((const struct E64Chunk *) (sPlBase + (i) * sizeof(struct E64Chunk)))

static void places_reset(void) {
    sPlace = NULL;
    sPlaceCount = 0;
    sAsNear = sAsFar = sPlMem = sPgAt = sPgCh = NULL;
    sPlBase = NULL;
    sPlN = 0;
}

/* chunk kinds (blob.js CHUNK_KINDS) whose tiers make places: ground g / h / gf, facades b / bf, small buildings
   bs / bsf, water w / wf, quays q / qf, foliage fo / fof, cars car / carf, trees t / tf / tfa / ta. (Landmarks keep
   blob.js's own chain rule.) */
static s32 kind_family(s32 k) {
    switch (k) {
        case 1: case 2: case 20: return 1;
        case 5: case 32: return 2;
        case 6: case 33: return 3;
        case 16: case 34: return 4;
        case 17: case 35: return 5;
        case 21: case 36: return 6;
        case 37: case 38: return 7;
        case 13: case 14: case 15: case 23: return 8;
    }
    return 0;
}

static void places_alloc(const struct E64Header *h) {
    s32 n = h->chunkCount, i, far = 0;
    const u8 *base = segmented_to_virtual((void *) h->chunkTable);

    places_reset();
    if ((gE64CullOff & 256) || n <= 0 || n >= NO_PLACE || sPageCount <= 0) {
        return;
    }
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = (const struct E64Chunk *) (base + i * sizeof(struct E64Chunk));
        far += c->lodNear != 0 && kind_family(c->flags & 63) != 0;
    }
    if (far == 0) {
        return;
    }
    sPlace = main_pool_alloc(sizeof(struct Place) * far, MEMORY_POOL_LEFT);
    sAsNear = main_pool_alloc(E64_ALIGN16(sizeof(u16) * n), MEMORY_POOL_LEFT);
    sAsFar = main_pool_alloc(E64_ALIGN16(sizeof(u16) * n), MEMORY_POOL_LEFT);
    sPlMem = main_pool_alloc(E64_ALIGN16(sizeof(u16) * n), MEMORY_POOL_LEFT);
    sPgAt = main_pool_alloc(E64_ALIGN16(sizeof(u16) * (sPageCount + 1)), MEMORY_POOL_LEFT);
    sPgCh = main_pool_alloc(E64_ALIGN16(sizeof(u16) * n), MEMORY_POOL_LEFT);
    if (sPlace == NULL || sAsNear == NULL || sAsFar == NULL || sPlMem == NULL || sPgAt == NULL || sPgCh == NULL) {
        places_reset();
        return;
    }
    sPlBase = base;
    sPlN = n;
    sPlaceCount = far;
}

/* how much of the smaller of two chunks' ground plans the other covers (0..1) */
static f32 plan_overlap(const struct E64Chunk *a, const struct E64Chunk *b) {
    f32 ix = (f32) (MIN(a->maxX, b->maxX) - MAX(a->minX, b->minX)), iz = (f32) (MIN(a->maxZ, b->maxZ) - MAX(a->minZ, b->minZ));
    f32 aa = (f32) (a->maxX - a->minX) * (f32) (a->maxZ - a->minZ), ab = (f32) (b->maxX - b->minX) * (f32) (b->maxZ - b->minZ);
    if (ix <= 0.0f || iz <= 0.0f) {
        return 0.0f;
    }
    return ix * iz / MAX(1.0f, MIN(aa, ab));
}

static void place_try(s32 k, s32 q, f32 *best) {
    const struct E64Chunk *F = PCH(sPlace[k].far), *c = PCH(q);
    f32 r;
    if (q == sPlace[k].far || c->lodFar != F->lodNear || c->layer != F->layer
        || kind_family(c->flags & 63) != kind_family(F->flags & 63)) {
        return;
    }
    r = plan_overlap(F, c);
    if (r > 0.5f && r > best[q]) {
        best[q] = r;
        sAsNear[q] = k;
    }
}

/* the places from the chunk table (once the cache exists: its first bytes are the scratch) */
static void places_build(const struct E64Header *h) {
    s32 n = sPlN, i, j, k, m, cnt = 0;
    const u16 *tab;
    f32 *best = (f32 *) sCache;
    u16 *fill = (u16 *) (best + n);

    if (sPlace == NULL || sRegCount == 0
        || (u32) n * sizeof(f32) + sPageCount * sizeof(u16) > sCacheSize - sRegAt[sRegCount - 1]) {
        places_reset();
        return;
    }
    for (i = 0; i < n; i++) {
        sAsNear[i] = sAsFar[i] = NO_PLACE;
        best[i] = 0.0f;
    }
    // the far chunks, the coarsest first (a place's parent comes before it)
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = PCH(i);
        if (c->lodNear != 0 && kind_family(c->flags & 63) != 0 && cnt < sPlaceCount) {
            for (j = cnt; j > 0 && PCH(sPlace[j - 1].far)->lodNear < c->lodNear; j--) {
                sPlace[j] = sPlace[j - 1];
            }
            bzero(&sPlace[j], sizeof(struct Place));
            sPlace[j].far = i;
            cnt++;
        }
    }
    sPlaceCount = cnt;
    tab = h->version >= 3 && h->reserved3[1] != 0 ? segmented_to_virtual((void *) h->reserved3[1]) : NULL;
    if (tab != NULL) {
        // the generator's table (blob.js placeFars: the far chunk of the same cell): exact
        for (k = 0; k < cnt; k++) {
            sAsFar[sPlace[k].far] = k;
        }
        for (i = 0; i < n; i++) {
            if (tab[i] < n && sAsFar[tab[i]] != NO_PLACE && i != tab[i]) {
                sAsNear[i] = sAsFar[tab[i]];
            }
        }
        for (i = 0; i < n; i++) {
            sAsFar[i] = NO_PLACE;
        }
    }
    // (else) each near chunk to the far chunk that covers most of it (the groups narrow the search: same lodFar)
    for (k = 0; k < cnt && tab == NULL; k++) {
        const struct E64Chunk *F = PCH(sPlace[k].far);
        if (sGroups != NULL) {
            for (j = 0; j < sGroupCount; j++) {
                const struct E64Group *G = &sGroups[j];
                if (G->lodFar != F->lodNear || G->maxX <= F->minX || G->minX >= F->maxX || G->maxZ <= F->minZ || G->minZ >= F->maxZ) {
                    continue;
                }
                for (m = G->first; m < G->first + G->count; m++) {
                    place_try(k, sGroupIdx[m], best);
                }
            }
        } else {
            for (m = 0; m < n; m++) {
                place_try(k, m, best);
            }
        }
    }
    // the near chunks' lists (in chunk order)
    for (k = 0; k < cnt; k++) {
        sPlace[k].n = 0;
    }
    for (i = 0; i < n; i++) {
        if (sAsNear[i] != NO_PLACE) {
            sPlace[sAsNear[i]].n++;
        }
    }
    for (k = 0, m = 0; k < cnt; k++) {
        sPlace[k].at = m;
        m += sPlace[k].n;
        if (sPlace[k].n > 0) {
            sAsFar[sPlace[k].far] = k;
        }
        sPlace[k].n = 0;
    }
    for (i = 0; i < n; i++) {
        if (sAsNear[i] != NO_PLACE) {
            struct Place *P = &sPlace[sAsNear[i]];
            sPlMem[P->at + P->n++] = i;
        }
    }
    for (k = 0; k < cnt; k++) {
        u16 pp = sAsNear[sPlace[k].far];
        sPlace[k].parent = pp != NO_PLACE && sPlace[pp].n > 0 ? pp : NO_PLACE;
        sPlace[k].state = PL_FAR;
    }
    // the pages' chunks, and the pages' classes: COVER a root place's far chunk or something drawn far out with no
    // coarser version, FB only near chunks of places, NOFB the rest (the strictest of its chunks)
    for (i = 0; i <= sPageCount; i++) {
        sPgAt[i] = 0;
    }
    for (i = 0; i < n; i++) {
        s32 pg = PCH(i)->page;
        if (pg != 0 && pg <= sPageCount) {
            sPgAt[pg]++;
        }
    }
    for (i = 1; i <= sPageCount; i++) {
        sPgAt[i] += sPgAt[i - 1];
    }
    for (i = 0; i < sPageCount; i++) {
        sPages[i].cls = PG_FB;
        fill[i] = 0;
    }
    for (i = 0; i < n; i++) {
        const struct E64Chunk *c = PCH(i);
        s32 pg = c->page - 1, cls;
        if (c->page == 0 || c->page > sPageCount) {
            continue;
        }
        sPgCh[sPgAt[pg] + fill[pg]++] = i;
        if (sAsNear[i] != NO_PLACE && sPlace[sAsNear[i]].n > 0) {
            cls = PG_FB;
        } else if ((sAsFar[i] != NO_PLACE && sPlace[sAsFar[i]].parent == NO_PLACE) || c->lodNear != 0 || c->lodFar == 0 || c->lodFar >= 30) {
            cls = PG_COVER;
        } else {
            cls = PG_NOFB;
        }
        sPages[pg].cls = MAX(sPages[pg].cls, cls);
    }
    // the groups with near chunks of places (their lodFar is the place's to decide: culled only far past it)
    for (j = 0; sGroups != NULL && j < sGroupCount; j++) {
        struct E64Group *G = &sGroups[j];
        G->pad[0] = 0;
        for (m = G->first; m < G->first + G->count; m++) {
            if (sAsNear[sGroupIdx[m]] != NO_PLACE) {
                G->pad[0] = 1;
                break;
            }
        }
    }
    bzero(best, n * sizeof(f32) + sPageCount * sizeof(u16));
}

/* a near chunk of a place is shown: its page is in RAM, or it is the far chunk of a place that shows its near ones */
static inline s32 member_ok(s32 m) {
    const struct E64Chunk *c = PCH(m);
    return c->page == 0 || c->page > sPageCount || page_ok(c->page - 1)
        || (sAsFar[m] != NO_PLACE && sPlace[sAsFar[m]].state == PL_NEAR);
}

/* (cache_alloc) a FB page may be doomed: every place it is a near chunk of has its far chunk in RAM */
static s32 page_fallback_ok(s32 p) {
    s32 k;
    if (sPlaceCount == 0 || sPgAt == NULL) {
        return TRUE; // (a world: some far chunk stands in for it, its altPage)
    }
    for (k = sPgAt[p]; k < sPgAt[p + 1]; k++) {
        s32 c = sPgCh[k];
        const struct E64Chunk *F;
        if (sAsNear[c] == NO_PLACE) {
            return FALSE;
        }
        F = PCH(sPlace[sAsNear[c]].far);
        if (F->page != 0 && F->page <= sPageCount && !page_ok(F->page - 1)) {
            return FALSE;
        }
    }
    return TRUE;
}

static void stream_poll(void) {
    OSMesg msg;
    while (osRecvMesg(&sDoneQueue, &msg, OS_MESG_NOBLOCK) != -1) {
        page_done(msg);
    }
}

/* once a frame, after culling: new loads out (most important first: the nearest, the coarse tiers at COVER_K) */
static void stream_update(const Vec3f focus) {
    s32 i, k;
    u32 tp0 = osGetCount();

    regions_unlock();
    sScans = 0;
    // prefetch: the pages nearest the camera's focus, as many as fit in PREFETCH_SHARE of the cache. In flight the
    // scan of every page is spread over PREFETCH_SPREAD frames (A-007: ~1.5 ms a frame over a town in ares): each
    // frame scans its share into the list being built, the last complete list is the one asked for
    {
        static u16 near[64], nearA[64];
        static f32 nearD[64], nearDA[64];
        static s32 nn = 0, nnA = 0, scanAt = 0;
        s32 j, i0, i1, spread = !(gE64CullOff & 32);
        u32 bytes = 0;
        s32 slot = 0, slotEnd = 0;
        f32 fx = focus[0], fz = focus[2];
        if (!spread || scanAt >= sPageCount) {
            scanAt = 0, nn = 0;
        }
        if (!spread) {
            nnA = 0;
        }
        i0 = scanAt;
        i1 = spread ? MIN(sPageCount, i0 + (sPageCount + PREFETCH_SPREAD - 1) / PREFETCH_SPREAD) : sPageCount;
        for (i = i0; i < i1; i++) {
            const struct E64Page *pg;
            f32 qx, qz, d;
            if (sWorldPages) {
                // (a world: only the slots' real pages, the focus in the region's own coordinates)
                if (i >= slotEnd) {
                    slot = i >> sPageShift;
                    if (slot >= E64_DRAW_SLOTS) {
                        break;
                    }
                    slotEnd = (slot + 1) << sPageShift;
                    fx = focus[0] - gE64DrawSlots[slot].dx, fz = focus[2] - gE64DrawSlots[slot].dz;
                    // (a slot whose pages all lie farther than PREFETCH from the focus: none of them can qualify)
                    if (!(gE64CullOff & 4) && sSlotInfo[slot].chunks == gE64DrawSlots[slot].chunks
                        && sSlotInfo[slot].pageCount == gE64DrawSlots[slot].pageCount
                        && (fx < sSlotInfo[slot].minX - PREFETCH || fx > sSlotInfo[slot].maxX + PREFETCH
                            || fz < sSlotInfo[slot].minZ - PREFETCH || fz > sSlotInfo[slot].maxZ + PREFETCH)) {
                        i = slotEnd - 1;
                        continue;
                    }
                }
                if ((i & ((1 << sPageShift) - 1)) >= gE64DrawSlots[slot].pageCount || gE64DrawSlots[slot].pending) {
                    i = slotEnd - 1;
                    continue;
                }
            }
            pg = PG(i);
            qx = fx < pg->minX ? pg->minX - fx : fx > pg->maxX ? fx - pg->maxX : 0.0f;
            qz = fz < pg->minZ ? pg->minZ - fz : fz > pg->maxZ ? fz - pg->maxZ : 0.0f;
            if (qx >= PREFETCH || qz >= PREFETCH) {
                continue;
            }
            d = e64_sqrtf(qx * qx + qz * qz);
            if (d >= PREFETCH || (nn == 64 && d >= nearD[63])) {
                continue;
            }
            // (sorted insert)
            j = nn < 64 ? nn++ : 63;
            while (j > 0 && nearD[j - 1] > d) {
                near[j] = near[j - 1];
                nearD[j] = nearD[j - 1];
                j--;
            }
            near[j] = i;
            nearD[j] = d;
        }
        scanAt = i1;
        if (scanAt >= sPageCount) {
            // (the scan complete: its list is the one asked for until the next one is)
            for (j = 0; j < nn; j++) {
                nearA[j] = near[j], nearDA[j] = nearD[j];
            }
            nnA = nn;
        }
        for (j = 0; j < nnA; j++) {
            // (a list up to PREFETCH_SPREAD frames old: a world's slot may have changed its region since)
            if (nearA[j] >= sPageCount || (sWorldPages && ((nearA[j] & ((1 << sPageShift) - 1))
                                                           >= gE64DrawSlots[nearA[j] >> sPageShift].pageCount
                                                           || gE64DrawSlots[nearA[j] >> sPageShift].pending))) {
                continue;
            }
            bytes += PG(nearA[j])->size;
            if (j > 0 && bytes > (u32) (sCacheSize * PREFETCH_SHARE)) {
                break;
            }
            want_page(nearA[j], nearDA[j] + PREFETCH_BIAS, FALSE);
        }
    }
    gE64Prof[0] = osGetCount() - tp0;
    tp0 = osGetCount();
    gE64Prof[3] = 0;
    // (the view's requests before the prefetch's, each the nearest first; up to 2 x MAX_LOADING tries a frame)
    for (k = 0; k < 2 * MAX_LOADING && gE64.pagesLoading < MAX_LOADING && sWantCount > 0; k++) {
        s32 best = 0, p;
        for (i = 0; i < sWantCount; i++) {
            const struct PageState *a = &sPages[sWant[i]], *b = &sPages[sWant[best]];
            if (a->retryAt > sFrame) {
                continue;   // (no room for it a moment ago: the others first)
            }
            if (b->retryAt > sFrame || a->visWant > b->visWant || (a->visWant == b->visWant && a->prio < b->prio)) {
                best = i;
            }
        }
        if (sPages[sWant[best]].retryAt > sFrame) {
            break;
        }
        p = sWant[best];
        gE64Prof[3]++;
        sWant[best] = sWant[--sWantCount];
        if (!cache_alloc(p, sPages[p].prio, sPages[p].visWant)) {
            // (no room yet: cache_alloc made some on the way if it could; the next request may still fit a gap)
            sPages[p].retryAt = sFrame + sAllocWait;
            continue;
        }
        sPages[p].state = PAGE_LOADING;
        sReqDst[sReqSlot] = (u32) cache_ptr(sPages[p].addr);
        sReqSrc[sReqSlot] = E64_BLOB_ROM + PG(p)->offset;
        sReqLen[sReqSlot] = PG(p)->size;
        osSendMesg(&sReqQueue, (OSMesg) ((sReqSlot << 16) | p), OS_MESG_BLOCK);
        sReqSlot = (sReqSlot + 1) & 15;
        gE64.pagesLoading++;
        gE64.pageLoads++;
        gE64.bytesLoaded += PG(p)->size;
    }
    gE64Prof[1] = osGetCount() - tp0;
    gE64Prof[4] = sScans;
    gE64Prof[5] = sWantCount;
    for (i = 0; i < sWantCount; i++) {
        sPages[sWant[i]].wantQueued = FALSE;
    }
    sWantCount = 0;
    gE64.pagesResident = sResCount;
    gE64.pagesDoomed = 0;
    for (i = 0; i < sResCount; i++) {
        if (sPages[sRes[i]].doomFrame != 0) {
            gE64.pagesDoomed++;
        }
    }
}

/* ------------------------------------------------------------------------------------ drawing */

static Gfx *sLayerDL[8];
static u32 sCullFrame = 0xFFFFFFFF;

static void fog_setup(Gfx **g) {
    struct E64Header *h = gE64.header;
    s32 n = h->fogNear, f = h->fogFar;

    if (f <= n || f > 1000) {
        n = 990;
        f = 1000;
    }
    e64_view_fog(&n, &f); // (the plane high up: the fog reaches further, e64_plane.c)
    // (at least 4 apart: gSPFogPosition's multiplier is 128000 / (f - n) in an s16. The "no fog" header of a world
    //  (999, 1000) gave 128000 -> -3072 and everything drawn with G_FOG after this -- the jet outside a continuous
    //  world's core, where no chunk list sets its own fog -- came out the fog colour: only its canopy and flame showed)
    n = MIN(n, f - E64_FOG_MIN_RANGE);
    s32 r = gE64DebugCam.clipRatio > 0 ? gE64DebugCam.clipRatio : E64_CLIP_RATIO;

    gMoveWd((*g)++, G_MW_CLIP, G_MWO_CLIP_RNX, r);
    gMoveWd((*g)++, G_MW_CLIP, G_MWO_CLIP_RNY, r);
    gMoveWd((*g)++, G_MW_CLIP, G_MWO_CLIP_RPX, (u16) -r);
    gMoveWd((*g)++, G_MW_CLIP, G_MWO_CLIP_RPY, (u16) -r);
    gDPSetFogColor((*g)++, h->fog[0], h->fog[1], h->fog[2], 255);
    gSPFogPosition((*g)++, n, f);
}

/* Up high (the plane: gE64View.lodDrop > 0) the chunks' distance limits are measured from an eye lodDrop lower down,
   so the window is drawn as far out as on foot. That lowered eye also kept the near tiers (full facades, the near
   ground's fine texels, props, street dressing) under a plane 150-400 m up, where they are a few pixels across. Limits
   up to E64_LOD_TRUE x 256 units are measured from the real eye instead, as on foot: a near / far pair shares its
   switch distance, so both sides use the same eye (no gap, no double draw); the far tiers' outer limits (79) and the
   longer single tiers (water, quays, far trees, landmarks: 30+) keep the lowered eye. On the ground lodDrop is 0 and
   nothing changes. (b / bf switch at 26, g / gf at 24, h / g at 8; props 8-14, dressing 18.) */
#define E64_LOD_TRUE 26
/* a distance limit in units: the near / far switches (<= E64_LOD_TRUE) x the flight LOD's factor (e64_plane.c
   view_update: 1 on the ground) */
#define LOD_LIM(v, lk) ((v) * 256.0f * ((v) <= E64_LOD_TRUE ? (lk) : 1.0f))

/* Which chunks the camera sees (once a frame), as one display list per layer: a bounding sphere per
   chunk against the view frustum, and the chunk's own distance limits. A paged chunk is drawn when its
   page is in RAM (segment 0x0D set to it first), else its page is asked for. A world (e64_world.c) is 25 chunk sets,
   one per draw slot, each in its region's own coordinates: culled with the eye moved into them, drawn under a
   translation to the region's place in the frame (pushed onto the modelview matrix, popped when the set changes). */
struct CullCtx {
    Vec3f eye, fwd, right, up;
    f32 tanV, tanH, kV, kH, fogDepth;
    Gfx *g[8];
    s32 lastPage[8];                // the page segment 0x0D points at (page number + 1), per layer list
    s32 curMtx[8];                  // the draw slot whose translation is pushed in the layer list, -1 none
    Mtx *mtx[E64_DRAW_SLOTS];       // (this frame's translations, made when first needed)
    s32 paged, missing, missingNear, missingCovered;
};
static struct CullCtx sC;

/* (e64_cworld.c, the far pass's near plane) the eye depth where the fog is complete, as the last cull used it; 0 none */
f32 e64_fog_depth(void) {
    return sC.fogDepth;
}

/* one visible chunk into its layer's list: its region's translation, its page (streamed) and its display list.
   pageBase: the set's first page number; pageCount: its pages; slot: its draw slot (-1: no translation) */
/* the chunks drawn and the chunks missing (their page not in RAM) last frame, a bit per chunk: a level's chunk index,
   a world's slot * 512 + its index in the slot. The chunks without a place widen their distance limits by LOD_HYST
   while drawn (sPrevDrawn: last frame's); the flicker detector reads them (tests/n64/emu/flicker.py). Written while
   cull_chunks runs; gE64ChunkBitsFrame is 0 meanwhile and the frame's number once they are whole. */
#define E64_SLOT_BITS 512                                  // (a world region's chunks: its draw slot's share)
#define E64_CHUNK_BITS (E64_DRAW_SLOTS * E64_SLOT_BITS)   // (12800: every draw slot of a world; a level's first 12800)
u8 gE64DrawnBits[E64_CHUNK_BITS / 8], gE64MissBits[E64_CHUNK_BITS / 8];
static u8 sPrevDrawn[E64_CHUNK_BITS / 8];
u32 gE64ChunkBitsFrame;
static u8 *sSetBase;
static s32 sSetStride, sSetOff, sSetLim;
static inline void chunk_bit(u8 *bits, const struct E64Chunk *c) {
    s32 i = (s32) (((const u8 *) c - sSetBase) / sSetStride) + sSetOff;
    if (i >= sSetOff && i < sSetLim) {
        bits[i >> 3] |= 1 << (i & 7);
    }
}

/* a near place in view: its near chunks' pages stay wanted (theirs, or their own near places' if those are near) */
static void want_place(const struct Place *P, f32 d, s32 depth) {
    s32 k;
    for (k = 0; k < P->n; k++) {
        s32 m = sPlMem[P->at + k];
        const struct E64Chunk *c = PCH(m);
        if (sAsFar[m] != NO_PLACE && sPlace[sAsFar[m]].state == PL_NEAR && depth < 3) {
            want_place(&sPlace[sAsFar[m]], d, depth + 1);
        } else if (c->page != 0 && c->page <= sPageCount) {
            want_page(c->page - 1, d, FALSE);
        }
    }
}

static void draw_chunk(struct E64Chunk *c, s32 idx, s32 layer, f32 d2, s32 pageBase, s32 pageCount, s32 slot) {
    s32 page = sC.paged ? c->page : 0, want;
    Gfx **g = sC.g;

    // a place's tier (a level): a near chunk only while its place is near, a far chunk only while it is far
    if (sPlaceCount > 0 && slot < 0 && idx < sPlN) {
        u16 pn = sAsNear[idx], pf = sAsFar[idx];
        if (pn != NO_PLACE && sPlace[pn].state != PL_NEAR) {
            return;
        }
        if (pf != NO_PLACE) {
            struct Place *P = &sPlace[pf];
            f32 d = e64_sqrtf(d2);
            if (P->want & 1) {
                // (in its band and not all in yet: its near chunks' pages, as near as the place)
                s32 k;
                for (k = 0; k < P->n; k++) {
                    const struct E64Chunk *m = PCH(sPlMem[P->at + k]);
                    if (m->page != 0 && m->page <= sPageCount && !page_ok(m->page - 1)) {
                        want_page(m->page - 1, d, TRUE);
                        sC.missingCovered++;
                    }
                }
                P->want &= ~1;
            }
            if (P->state != PL_FAR) {
                // (near: the far chunk stays in RAM as the fallback, urgently when the place is past its band; and
                //  all of its near chunks, those out of view too -- one evicted would turn the whole place far)
                if (P->state == PL_NEAR) {
                    if (page != 0 && page <= pageCount) {
                        want_page(pageBase + page - 1, (P->want & 2) ? d : d + FALLBACK_BIAS, FALSE);
                    }
                    want_place(P, d, 0);
                }
                return;
            }
        }
    }
    if (page != 0) {
        s32 gp;
        if (page > pageCount) {
            return;
        }
        gp = pageBase + page - 1;
        want_page(gp, e64_sqrtf(d2), TRUE);
        if (!page_ready(gp)) {
            chunk_bit(gE64MissBits, c);
            sC.missing++;
            if (sPlaceCount == 0 && sPages[gp].cls == PG_FB) {
                sC.missingCovered++;     // (its far version is drawn meanwhile)
            } else if (d2 < (f32) E64_NEAR * E64_NEAR) {
                sC.missingNear++;
            }
            return;
        }
        if (sC.lastPage[layer] != gp + 1) {
            gSPSegment(g[layer]++, E64_PAGE_SEGMENT, VIRTUAL_TO_PHYSICAL(cache_ptr(sPages[gp].addr)));
            sC.lastPage[layer] = gp + 1;
        }
    }
    chunk_bit(gE64DrawnBits, c);
    want = (slot >= 0 && (gE64DrawSlots[slot].dx != 0 || gE64DrawSlots[slot].dz != 0)) ? slot : -1;
    if (sC.curMtx[layer] != want) {
        if (sC.curMtx[layer] >= 0) {
            gSPPopMatrix(g[layer]++, G_MTX_MODELVIEW);
        }
        sC.curMtx[layer] = -1;
        if (want >= 0) {
            if (sC.mtx[want] == NULL) {
                sC.mtx[want] = alloc_display_list(sizeof(Mtx));
                if (sC.mtx[want] != NULL) {
                    guTranslate(sC.mtx[want], (f32) gE64DrawSlots[want].dx, 0.0f, (f32) gE64DrawSlots[want].dz);
                }
            }
            if (sC.mtx[want] == NULL) {
                return;
            }
            gSPMatrix(g[layer]++, VIRTUAL_TO_PHYSICAL(sC.mtx[want]), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
            sC.curMtx[layer] = want;
        }
    }
    gSPDisplayList(g[layer]++, c->displayList);
    gE64.chunksDrawn++;
    sCW[7]++;
}

/* the distance from the eye to a chunk's box, squared (3D) */
static inline f32 box_d2(const struct E64Chunk *c, const Vec3f eye) {
    f32 qx = eye[0] < c->minX ? c->minX - eye[0] : eye[0] > c->maxX ? eye[0] - c->maxX : 0.0f;
    f32 qy = eye[1] < c->minY ? c->minY - eye[1] : eye[1] > c->maxY ? eye[1] - c->maxY : 0.0f;
    f32 qz = eye[2] < c->minZ ? c->minZ - eye[2] : eye[2] > c->maxZ ? eye[2] - c->maxZ : 0.0f;
    return qx * qx + qy * qy + qz * qz;
}

/* the places' tiers for this frame (the coarsest places first: a place under a far one is off) */
static void update_places(const Vec3f eye, const Vec3f leye, s32 trueEye, f32 lk) {
    s32 k, j;
    for (k = 0; k < sPlaceCount; k++) {
        struct Place *P = &sPlace[k];
        const struct E64Chunk *F;
        const f32 *le;
        f32 d, lim;
        s32 prev = P->state, nearOk = TRUE, farOk, inBand;
        P->want = 0;
        if (P->n == 0) {
            continue;
        }
        if (P->parent != NO_PLACE && sPlace[P->parent].state != PL_NEAR) {
            P->state = PL_OFF;
            continue;
        }
        F = PCH(P->far);
        le = trueEye && F->lodNear <= E64_LOD_TRUE ? eye : leye;
        d = box_d2(F, le);
        lim = LOD_LIM(F->lodNear, lk);
        farOk = F->page == 0 || F->page > sPageCount || page_ok(F->page - 1);
        lim += prev == PL_NEAR ? PLACE_HYST : 0.0f;
        inBand = d < lim * lim;
        if (!inBand && farOk) {
            P->state = PL_FAR; // (out of its band with its far tier in: the near chunks need not be looked at)
            continue;
        }
        for (j = 0; j < P->n && nearOk; j++) {
            nearOk = member_ok(sPlMem[P->at + j]);
        }
        P->state = nearOk && (inBand || !farOk) ? PL_NEAR : PL_FAR;
        if (P->state == PL_FAR && inBand) {
            P->want |= 1;
        }
        if (P->state == PL_NEAR && !inBand && !farOk) {
            P->want |= 2;
        }
    }
}

/* one chunk set: n chunks at base (stride), their groups (NULL: none), the PVS bits (NULL: none), its pages
   (pageBase, pageCount), its draw slot (-1: the level's own set) and the slot's place in the frame */
static void cull_set(u8 *base, s32 stride, s32 n, struct E64Group *groups, s32 groupCount, u16 *groupIdx,
                     u8 *drawBits, const u8 *pvsBits, s32 pageBase, s32 pageCount, s32 slot, f32 ox, f32 oz) {
    Vec3f eye, leye;
    s32 gi, gn = groups != NULL ? groupCount : 1, i, layer, trueEye, placed;
    f32 lk;
    u32 tDraw, tLoop;
    const f32 *fwd = sC.fwd, *right = sC.right, *up = sC.up;
    f32 tanV = sC.tanV, tanH = sC.tanH, kV = sC.kV, kH = sC.kH, fogDepth = sC.fogDepth;

    sSetBase = base, sSetStride = stride, sSetOff = slot >= 0 ? slot * E64_SLOT_BITS : 0;
    sSetLim = slot >= 0 ? sSetOff + E64_SLOT_BITS : E64_CHUNK_BITS;
    eye[0] = sC.eye[0] - ox, eye[1] = sC.eye[1], eye[2] = sC.eye[2] - oz;
    // (the distance limits as seen from lower down while the plane is high up: e64_plane.c's view; the switches to a
    // cheaper tier and the short draw distances of small things from the real eye: E64_LOD_TRUE)
    leye[0] = eye[0], leye[1] = eye[1] - gE64View.lodDrop, leye[2] = eye[2];
    trueEye = gE64View.lodDrop > 0.0f && !(gE64CullOff & 1);
    lk = gE64View.lodK > 0.1f && gE64View.lodK < 1.0f ? gE64View.lodK : 1.0f;
    placed = sPlaceCount > 0 && slot < 0 && (u8 *) sPlBase == base && n == sPlN;
    if (placed) {
        u32 tq = osGetCount();
        update_places(eye, leye, trueEye, lk);
        gE64Prof[2] = osGetCount() - tq;
    }
    for (gi = 0; gi < gn; gi++) {
        s32 m, m0 = 0, m1 = n, inside = FALSE;
        if (groups != NULL) {
            struct E64Group *G = &groups[gi];
            f32 qx, qy, qz, dx, dy, dz, z, x, y;
            m0 = G->first, m1 = G->first + G->count;
            sCW[1]++;
            // the whole group: beyond its lodFar, behind the camera / beyond the fog, outside the frustum
            if (G->lodFar != 0) {
                f32 far = LOD_LIM(G->lodFar, lk) + (placed && G->pad[0] ? PLACE_SLACK : LOD_HYST);
                const f32 *le = trueEye && G->lodFar <= E64_LOD_TRUE ? eye : leye;
                qx = le[0] < G->minX ? G->minX - le[0] : le[0] > G->maxX ? le[0] - G->maxX : 0.0f;
                qy = le[1] < G->minY ? G->minY - le[1] : le[1] > G->maxY ? le[1] - G->maxY : 0.0f;
                qz = le[2] < G->minZ ? G->minZ - le[2] : le[2] > G->maxZ ? le[2] - G->maxZ : 0.0f;
                if (qx * qx + qy * qy + qz * qz > far * far) {
                    gE64.chunksCulled += G->count;
                    continue;
                }
            }
            dx = G->cx - eye[0], dy = G->cy - eye[1], dz = G->cz - eye[2];
            z = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
            x = dx * right[0] + dy * right[1] + dz * right[2];
            y = dx * up[0] + dy * up[1] + dz * up[2];
            if (z < -G->r || (fogDepth > 0.0f && z - G->r > fogDepth)
                || ABS(x) - G->r * kH > z * tanH || ABS(y) - G->r * kV > z * tanV) {
                gE64.chunksCulled += G->count;
                continue;
            }
            // the whole group in view (its sphere in front, inside the fog and every side) and within its limits
            // (its farthest corner inside lodFar, its nearest outside lodNear): every chunk of it is drawn
            if (!(gE64CullOff & 2) && z > G->r && (fogDepth <= 0.0f || z + G->r < fogDepth)
                && ABS(x) + G->r * kH <= z * tanH && ABS(y) + G->r * kV <= z * tanV) {
                inside = TRUE;
                if (G->lodFar != 0) {
                    f32 far = LOD_LIM(G->lodFar, lk);
                    const f32 *le = trueEye && G->lodFar <= E64_LOD_TRUE ? eye : leye;
                    qx = MAX(ABS(le[0] - G->minX), ABS(le[0] - G->maxX));
                    qy = MAX(ABS(le[1] - G->minY), ABS(le[1] - G->maxY));
                    qz = MAX(ABS(le[2] - G->minZ), ABS(le[2] - G->maxZ));
                    inside = qx * qx + qy * qy + qz * qz <= far * far;
                }
                if (inside && G->lodNear != 0) {
                    f32 near = LOD_LIM(G->lodNear, lk);
                    const f32 *le = trueEye && G->lodNear <= E64_LOD_TRUE ? eye : leye;
                    qx = le[0] < G->minX ? G->minX - le[0] : le[0] > G->maxX ? le[0] - G->maxX : 0.0f;
                    qy = le[1] < G->minY ? G->minY - le[1] : le[1] > G->maxY ? le[1] - G->maxY : 0.0f;
                    qz = le[2] < G->minZ ? G->minZ - le[2] : le[2] > G->maxZ ? le[2] - G->maxZ : 0.0f;
                    inside = qx * qx + qy * qy + qz * qz >= near * near;
                }
                sCW[3] += inside;
            }
        }
        tLoop = osGetCount();
        for (m = m0; m < m1; m++) {
            struct E64Chunk *c;
            f32 ex, ey, ez, dx, dy, dz, r, z, x, y, d2, d2t, hy;
            u16 pn, pf;

            i = groups != NULL ? groupIdx[m] : m;
            sCW[4]++;
            if (pvsBits != NULL && !(pvsBits[i >> 3] & (1 << (i & 7)))) {
                sCW[6]++;
                gE64.chunksHidden++;
                continue;
            }
            if (inside) {
                // (the chunk itself is not read here: the draw pass reads it once, and checks its layer's list and
                // the test camera's kinds there -- A-007: a cache miss a chunk saved)
                sCW[5]++;
                drawBits[i >> 3] |= 1 << (i & 7);
                continue;
            }
            c = (struct E64Chunk *) (base + i * stride);
            layer = c->layer & 7;
            if (sC.g[layer] == NULL || (gE64DebugCam.skipKinds & (1u << (c->flags & 31)))) {
                continue;
            }
            sCW[2]++;
            // the distance limits first (no square root: about half the chunks are the near or far version of
            // something and leave here); the distance from the camera to the chunk's box, in 3D
            d2 = box_d2(c, leye);
            d2t = trueEye && ((c->lodFar != 0 && c->lodFar <= E64_LOD_TRUE) || (c->lodNear != 0 && c->lodNear <= E64_LOD_TRUE))
                      ? box_d2(c, eye) : d2;
            {
                // (a chunk of a place: its place decides; else drawn last frame: the limits LOD_HYST wider)
                s32 b = sSetOff + i, on = b < sSetLim && (sPrevDrawn[b >> 3] & (1 << (b & 7)));
                pn = placed ? sAsNear[i] : NO_PLACE, pf = placed ? sAsFar[i] : NO_PLACE;
                hy = on ? LOD_HYST : 0.0f;
            }
            if (c->lodFar != 0 && pn == NO_PLACE) {
                f32 far = LOD_LIM(c->lodFar, lk) + hy;
                if ((c->lodFar <= E64_LOD_TRUE ? d2t : d2) > far * far) {
                    gE64.chunksCulled++;
                    continue;
                }
            }
            if (c->lodNear != 0 && pf == NO_PLACE) {
                f32 near = MAX(0.0f, LOD_LIM(c->lodNear, lk) - hy);
                // (the near version stands in only once its page is in RAM)
                if ((c->lodNear <= E64_LOD_TRUE ? d2t : d2) < near * near
                    && !(sC.paged && c->altPage != 0 && c->altPage <= pageCount
                         && sPages[pageBase + c->altPage - 1].state != PAGE_READY)) {
                    gE64.chunksCulled++;
                    continue;
                }
            }
            ex = (c->maxX - c->minX) * 0.5f, ey = (c->maxY - c->minY) * 0.5f, ez = (c->maxZ - c->minZ) * 0.5f;
            dx = c->minX + ex - eye[0], dy = c->minY + ey - eye[1], dz = c->minZ + ez - eye[2];
            r = e64_sqrtf(ex * ex + ey * ey + ez * ez);
            z = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
            if (z < -r || (fogDepth > 0.0f && z - r > fogDepth)) {
                gE64.chunksCulled++;
                continue;
            }
            x = dx * right[0] + dy * right[1] + dz * right[2];
            y = dx * up[0] + dy * up[1] + dz * up[2];
            if (ABS(x) - r * kH > z * tanH || ABS(y) - r * kV > z * tanV) {
                gE64.chunksCulled++;
                continue;
            }
            if (groups == NULL) {
                draw_chunk(c, i, layer, d2, pageBase, pageCount, slot);
            } else {
                drawBits[i >> 3] |= 1 << (i & 7);
            }
        }
        sCW[8] += osGetCount() - tLoop;
    }
    // (in chunk order, as before the groups: the draw order inside a layer is the blob's)
    tDraw = osGetCount();
    if (groups != NULL) {
        for (i = 0; i < n; i += 8) {
            s32 b = drawBits[i >> 3], k;
            if (b == 0) {
                continue;
            }
            drawBits[i >> 3] = 0;
            for (k = 0; k < 8; k++) {
                if (b & (1 << k)) {
                    struct E64Chunk *c = (struct E64Chunk *) (base + (i + k) * stride);
                    if (sC.g[c->layer & 7] != NULL && !(gE64DebugCam.skipKinds & (1u << (c->flags & 31)))) {
                        draw_chunk(c, i + k, c->layer & 7, box_d2(c, eye), pageBase, pageCount, slot);
                    }
                }
            }
        }
    }
    sCW[0] += osGetCount() - tDraw;
}

/* the camera's row of the world PVS at its eye level, or NULL (no set there: everything is drawn) */
static const u8 *wpvs_row(void) {
    const struct E64World *w = segmented_to_virtual((void *) gE64.header->world);
    f32 R = (f32) w->regionSize, v;
    s32 ri, rj, core, ci, cj, n = sWp.n, rad = sWp.radius, i, slot = -1, key, l;
    u32 oldest = 0xFFFFFFFF;
    const u8 *rec;
    u16 recIdx;

    // the camera's region (frame units: region (fi, fj)'s centre is the frame's origin) and its cell there
    v = (sC.eye[0] + R * 0.5f) / R;
    ri = (s32) v;
    ri -= v < (f32) ri;
    v = (sC.eye[2] + R * 0.5f) / R;
    rj = (s32) v;
    rj -= v < (f32) rj;
    ri += gE64World.fi, rj += gE64World.fj;
    core = e64_world_core_index(ri, rj);
    if (core < 0) {
        return NULL;
    }
    ci = (s32) ((sC.eye[0] - (f32) ((ri - gE64World.fi) * w->regionSize) + R * 0.5f) / (f32) sWp.cell);
    cj = (s32) ((sC.eye[2] - (f32) ((rj - gE64World.fj) * w->regionSize) + R * 0.5f) / (f32) sWp.cell);
    ci = MAX(0, MIN(ci, n - 1)), cj = MAX(0, MIN(cj, n - 1));
    if (core != sWpRegion) {
        const u8 *b;
        s32 di, dj, off = 0;
        sWpRegion = core, sWpI = ri, sWpJ = rj;
        sWpBlock = 0;
        sWpIndex = NULL;
        b = wpvs_read(sWpTmp, 16, sWpRom + 16 + 4 * core, 4);
        if (b == NULL || (((u32) b[0] << 24) | ((u32) b[1] << 16) | ((u32) b[2] << 8) | b[3]) == 0) {
            return NULL;
        }
        sWpBlock = E64_BLOB_ROM + (((u32) b[0] << 24) | ((u32) b[1] << 16) | ((u32) b[2] << 8) | b[3]);
        b = wpvs_read(sWpHead, E64_ALIGN16(8 + 2 * n * n + 8), sWpBlock, 8 + 2 * n * n);
        if (b == NULL) {
            sWpBlock = 0;
            return NULL;
        }
        sWpRecBytes = ((const u16 *) b)[0];
        sWpIndex = (const u16 *) (b + 8);
        // the neighbours' bytes in a row: from the region table, as the generator laid them out
        for (i = 0; i < WPVS_SIDE * WPVS_SIDE; i++) {
            sWpOff[i] = -1;
        }
        for (dj = -rad; dj <= rad; dj++) {
            for (di = -rad; di <= rad; di++) {
                const struct E64Region *q = e64_world_region(ri + di, rj + dj);
                if (q != NULL) {
                    sWpOff[(dj + WPVS_MAX_RAD) * WPVS_SIDE + di + WPVS_MAX_RAD] = off;
                    off += (q->chunkCount + 7) >> 3;
                }
            }
        }
        sWpRowBytes = off;
        if (sWpRecBytes == 0 || sWpRecBytes > sWp.recMax || sWpRecBytes != ((2 * sWp.levels + sWp.levels * off + 7) & ~7u)) {
            sWpBlock = 0; // (a block that does not match the region table: no sets)
            return NULL;
        }
    }
    if (sWpBlock == 0 || sWpIndex == NULL) {
        return NULL;
    }
    recIdx = sWpIndex[cj * n + ci];
    if (recIdx == 0xFFFF) {
        return NULL;
    }
    key = (core << 16) | recIdx;
    for (i = 0; i < WPVS_RECS; i++) {
        if (sWpKey[i] == key) {
            slot = i;
            break;
        }
    }
    if (slot >= 0) {
        rec = sWpBuf + slot * sWpStride + ((sWpBlock + E64_ALIGN8(8 + 2 * n * n) + recIdx * sWpRecBytes) & 7u);
    } else {
        for (i = 0; i < WPVS_RECS; i++) {
            if (sWpUsed[i] < oldest) {
                oldest = sWpUsed[i], slot = i;
            }
        }
        rec = wpvs_read(sWpBuf + slot * sWpStride, sWpStride, sWpBlock + E64_ALIGN8(8 + 2 * n * n) + recIdx * sWpRecBytes,
                        sWpRecBytes);
        sWpKey[slot] = rec != NULL ? key : -1;
        gE64WPvsReads++;
        if (rec == NULL) {
            return NULL;
        }
    }
    sWpUsed[slot] = sFrame;
    for (l = 0; l < sWp.levels; l++) {
        s16 eyeMax = (s16) (((u16) rec[2 * l] << 8) | rec[2 * l + 1]);
        if (sC.eye[1] <= (f32) eyeMax) {
            return rec + 2 * sWp.levels + l * sWpRowBytes;
        }
    }
    return NULL;
}

/* (a draw slot) its bits in the camera's row, or NULL */
static const u8 *wpvs_slot(const u8 *row, const struct E64DrawSlot *d) {
    s32 di = d->i - sWpI, dj = d->j - sWpJ, o;
    const struct E64Region *q;
    if (row == NULL || ABS(di) > sWp.radius || ABS(dj) > sWp.radius) {
        return NULL;
    }
    o = sWpOff[(dj + WPVS_MAX_RAD) * WPVS_SIDE + di + WPVS_MAX_RAD];
    q = e64_world_region(d->i, d->j);
    if (o < 0 || q == NULL || q->chunkCount != d->chunkCount) {
        return NULL;
    }
    return row + o;
}

/* a draw slot's box wholly behind the eye, beyond the complete fog or outside one side of the view (the same frustum
   and margin as the groups' and chunks' sphere tests, but planes against the box): then no chunk of it could be seen,
   and its ~30 group tests are skipped (Dec 2026: 813 group tests a frame in Midtown 1:1, ~4-5 ms of the CPU in ares;
   the slots behind the camera are about half). gE64CullOff 4096: off. */
static s32 slot_outside(const f32 *b, f32 ox, f32 oz) {
    f32 e[3], lo[3], hi[3], n[3];
    s32 k, p;

    e[0] = sC.eye[0] - ox, e[1] = sC.eye[1], e[2] = sC.eye[2] - oz;
    for (k = 0; k < 3; k++) {
        lo[k] = b[k] - e[k], hi[k] = b[k + 3] - e[k];
    }
    if (lo[0] > hi[0]) {
        return FALSE;
    }
    // (the most a box reaches along n: sum of the larger of n.lo, n.hi per axis; the least: the smaller)
#define BOX_MAX(n) (MAX((n)[0] * lo[0], (n)[0] * hi[0]) + MAX((n)[1] * lo[1], (n)[1] * hi[1]) + MAX((n)[2] * lo[2], (n)[2] * hi[2]))
#define BOX_MIN(n) (MIN((n)[0] * lo[0], (n)[0] * hi[0]) + MIN((n)[1] * lo[1], (n)[1] * hi[1]) + MIN((n)[2] * lo[2], (n)[2] * hi[2]))
    if (BOX_MAX(sC.fwd) < 0.0f || (sC.fogDepth > 0.0f && BOX_MIN(sC.fwd) > sC.fogDepth)) {
        return TRUE;
    }
    for (p = 0; p < 4; p++) {
        // the sides: x = z tanH (right, left), y = z tanV (top, bottom); outside where n . (point - eye) > 0
        const f32 *a = p < 2 ? sC.right : sC.up;
        f32 t = p < 2 ? sC.tanH : sC.tanV, sg = (p & 1) ? -1.0f : 1.0f;
        for (k = 0; k < 3; k++) {
            n[k] = sg * a[k] - t * sC.fwd[k];
        }
        if (BOX_MIN(n) > 0.0f) {
            return TRUE;
        }
    }
#undef BOX_MAX
#undef BOX_MIN
    return FALSE;
}

static void cull_chunks(void) {
    struct E64Header *h = gE64.header;
    u8 *chunkBase = segmented_to_virtual((void *) h->chunkTable);
    s32 stride = h->version >= 2 ? (s32) sizeof(struct E64Chunk) : E64_CHUNK_SIZE_V1;
    s32 world = sWorldPages && gE64World.on;
    Vec3f focus;
    f32 len;
    s32 n = world ? 0 : (s32) h->chunkCount, i, s, layer, count[8], slotsCulled = 0;
    s16 half;
    const u8 *pvsBits;
    u32 t0 = osGetCount(), t1, t2;

    sFrame = gGlobalTimer;
    sC.paged = (h->version >= 2 && sPageCount > 0) || world;
    if (sC.paged) {
        stream_poll(); // (pages loaded since the last frame are drawn now)
    }
    vec3f_copy(sC.eye, gCurGraphNodeCamera->pos);
    vec3f_copy(focus, gCurGraphNodeCamera->focus);
    sC.fwd[0] = gCurGraphNodeCamera->focus[0] - sC.eye[0];
    sC.fwd[1] = gCurGraphNodeCamera->focus[1] - sC.eye[1];
    sC.fwd[2] = gCurGraphNodeCamera->focus[2] - sC.eye[2];
    len = sqrtf(sC.fwd[0] * sC.fwd[0] + sC.fwd[1] * sC.fwd[1] + sC.fwd[2] * sC.fwd[2]);
    if (len < 0.001f) {
        sC.fwd[0] = 0.0f, sC.fwd[1] = 0.0f, sC.fwd[2] = -1.0f;
    } else {
        sC.fwd[0] /= len, sC.fwd[1] /= len, sC.fwd[2] /= len;
    }
    // right = fwd x (0,1,0); up = right x fwd
    sC.right[0] = -sC.fwd[2];
    sC.right[1] = 0.0f;
    sC.right[2] = sC.fwd[0];
    len = sqrtf(sC.right[0] * sC.right[0] + sC.right[2] * sC.right[2]);
    if (len < 0.001f) {
        sC.right[0] = 1.0f, sC.right[2] = 0.0f;
    } else {
        sC.right[0] /= len, sC.right[2] /= len;
    }
    sC.up[0] = sC.right[1] * sC.fwd[2] - sC.right[2] * sC.fwd[1];
    sC.up[1] = sC.right[2] * sC.fwd[0] - sC.right[0] * sC.fwd[2];
    sC.up[2] = sC.right[0] * sC.fwd[1] - sC.right[1] * sC.fwd[0];
    {
        // a rolled screen (the plane's bank: gLakituState.keyDanceRoll -> rollScreen, rendering_graph_node.c turns the
        // projection by it: x' = x cos - y sin, y' = x sin + y cos): the frustum's sides turn with it (unturned, the
        // corners of a banked view lost what stood there)
        s16 roll = gCurGraphNodeCamera->rollScreen;
        if (roll != 0 && !(gE64CullOff & 16)) {
            f32 c = coss(roll), sn = sins(roll);
            for (i = 0; i < 3; i++) {
                f32 r = sC.right[i], u = sC.up[i];
                sC.right[i] = c * r - sn * u;
                sC.up[i] = sn * r + c * u;
            }
        }
    }
    half = (s16) (gCurGraphNodeCamFrustum->fov * (65536.0f / 360.0f) * 0.5f) + 0x200; // (a little margin)
    sC.tanV = sins(half) / coss(half);
    sC.tanH = sC.tanV * (4.0f / 3.0f);
    if (gCurGraphNodeCamera->rollScreen != 0 && (gE64CullOff & 16)) {
        // (tests: the unturned frustum widened to hold the turned screen -- a superset, to check the turn against)
        f32 c = ABS(coss(gCurGraphNodeCamera->rollScreen)), sn = ABS(sins(gCurGraphNodeCamera->rollScreen));
        f32 th = sC.tanH, tv = sC.tanV;
        sC.tanH = th * c + tv * sn;
        sC.tanV = th * sn + tv * c;
    }
    sC.kV = sqrtf(1.0f + sC.tanV * sC.tanV);
    sC.kH = sqrtf(1.0f + sC.tanH * sC.tanH);
    // the depth where the fog is complete (gSPFogPosition max -> NDC z = (max - 500) / 500 -> eye depth with the
    // frustum's near / far): a chunk wholly beyond it would be drawn in the plain fog colour, so it is not drawn
    // (saves 8-15 % of the RSP in elevated views: docs/knowledge/engineering/perf.md)
    sC.fogDepth = 0.0f;
    {
        s32 fn = h->fogNear, ff = h->fogFar;
        f32 zn = gCurGraphNodeCamFrustum->near, zf = (u16) gCurGraphNodeCamFrustum->far; // (u16: e64_plane.c's view)
        e64_view_fog(&fn, &ff);
        if (ff > fn && ff < 1000 && zf > zn && zn > 0.0f) {
            f32 A = (zf + zn) / (zf - zn), B = 2.0f * zf * zn / (zf - zn), nd = (ff - 500) / 500.0f;
            if (A - nd > 1e-5f) {
                sC.fogDepth = B / (A - nd);
            }
        }
    }

    for (layer = 0; layer < 8; layer++) {
        count[layer] = 0;
        sC.lastPage[layer] = -1;
        sC.curMtx[layer] = -1;
    }
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        sC.mtx[s] = NULL;
    }
    if (world) {
        for (s = 0; s < E64_DRAW_SLOTS; s++) {
            struct E64DrawSlot *d = &gE64DrawSlots[s];
            if (d->chunkCount == 0) {
                continue;
            }
            // (made when the region arrived; again if the slot changed some other way)
            if ((gE64CullOff & 8) || sSlotInfo[s].chunks != d->chunks || sSlotInfo[s].chunkCount != d->chunkCount
                || sSlotInfo[s].pageCount != d->pageCount) {
                slot_info(s);
            }
            for (layer = 0; layer < 8; layer++) {
                count[layer] += sSlotInfo[s].layer[layer];
            }
        }
    } else {
        // (the level's chunks per layer: counted once -- every chunk read each frame was ~1 ms in ares, A-007)
        static s32 sCount[8];
        if (sCountGen != sGroupsGen || chunkBase != sCountBase || n != sCountN || (gE64CullOff & 8)) {
            for (layer = 0; layer < 8; layer++) {
                sCount[layer] = 0;
            }
            for (i = 0; i < n; i++) {
                sCount[((struct E64Chunk *) (chunkBase + i * stride))->layer & 7]++;
            }
            sCountBase = chunkBase, sCountN = n, sCountGen = sGroupsGen;
        }
        for (layer = 0; layer < 8; layer++) {
            count[layer] += sCount[layer];
        }
    }
    for (layer = 0; layer < 8; layer++) {
        sLayerDL[layer] = NULL;
        sC.g[layer] = NULL;
        if (count[layer] != 0) {
            // (2 per chunk: page segment + list; a world: + push / pop per region change)
            sLayerDL[layer] = sC.g[layer] = alloc_display_list(sizeof(Gfx) * (2 * count[layer] + 9 + (world ? 2 * E64_DRAW_SLOTS + 2 : 0)));
            if (sC.g[layer] != NULL) {
                fog_setup(&sC.g[layer]);
            }
        }
    }
    gE64.chunksDrawn = gE64.chunksCulled = gE64.chunksHidden = 0;
    sC.missing = sC.missingNear = sC.missingCovered = 0;
    t1 = osGetCount();
    gE64CullTicks[3] = t1 - t0;
    gE64ChunkBitsFrame = 0;
    bcopy(gE64DrawnBits, sPrevDrawn, sizeof(sPrevDrawn));
    bzero(gE64DrawnBits, sizeof(gE64DrawnBits));
    bzero(gE64MissBits, sizeof(gE64MissBits));
    for (i = 0; i < 9; i++) {
        sCW[i] = 0;
    }
    if (world) {
        // the camera cell's row of the world PVS (test camera skipKinds bit 31 or gE64CullOff 8192: off)
        const u8 *row = sWp.version != 0 && !(gE64CullOff & 8192) && !(gE64DebugCam.skipKinds & 0x80000000u) ? wpvs_row() : NULL;
        // (slot by slot: the translation changes at most once per slot in each layer's list)
        for (s = 0; s < E64_DRAW_SLOTS; s++) {
            struct E64DrawSlot *d = &gE64DrawSlots[s];
            if (d->i < 0 || d->chunkCount == 0 || d->pending || d->drawBits == NULL) {
                continue;
            }
            if (!(gE64CullOff & 4096) && sSlotInfo[s].chunks == d->chunks && sSlotInfo[s].chunkCount == d->chunkCount
                && slot_outside(sSlotInfo[s].box, (f32) d->dx, (f32) d->dz)) {
                gE64.chunksCulled += d->chunkCount;
                slotsCulled++;
                continue;
            }
            cull_set((u8 *) d->chunks, sizeof(struct E64Chunk), d->chunkCount,
                     d->groupCount > 0 ? (struct E64Group *) d->groups : NULL, d->groupCount, d->groupIdx, d->drawBits,
                     wpvs_slot(row, d), s << sPageShift, d->pageCount, s, (f32) d->dx, (f32) d->dz);
        }
    } else {
        // the PVS of the camera's cell (v3; test camera skipKinds bit 31 turns it off)
        pvsBits = NULL;
        if (h->version >= 3 && h->pvs != 0 && !(gE64DebugCam.skipKinds & 0x80000000u)) {
            const struct E64Pvs *p = segmented_to_virtual((void *) h->pvs);
            f32 *eye = sC.eye;
            s32 ci = (s32) ((eye[0] - p->x0) / p->cell), cj = (s32) ((eye[2] - p->z0) / p->cell);
            if (eye[0] >= p->x0 && eye[2] >= p->z0 && ci < p->nx && cj < p->nz && p->chunkCount == n) {
                const s16 *eyeMax = (const s16 *) (p + 1);
                s32 cells = p->nx * p->nz, l;
                for (l = 0; l < p->levels; l++) {
                    if (eye[1] <= eyeMax[l * cells + cj * p->nx + ci]) {
                        pvsBits = sPvs == p ? pvs_row(l, ci, cj)
                                            : (const u8 *) (eyeMax + p->levels * cells) + (l * cells + cj * p->nx + ci) * p->bytesPerCell;
                        break;
                    }
                }
            }
        }
        cull_set(chunkBase, stride, n, sGroups, sGroupCount, sGroupIdx, sDrawBits, pvsBits, 0, sPageCount, -1, 0.0f, 0.0f);
    }
    for (layer = 0; layer < 8; layer++) {
        if (sC.g[layer] != NULL) {
            if (sC.curMtx[layer] >= 0) {
                gSPPopMatrix(sC.g[layer]++, G_MTX_MODELVIEW);
            }
            if (sC.lastPage[layer] >= 0) {
                gSPSegment(sC.g[layer]++, E64_PAGE_SEGMENT, VIRTUAL_TO_PHYSICAL(get_segment_base_addr(E64_PAGE_SEGMENT)));
            }
            gSPEndDisplayList(sC.g[layer]++);
        }
    }
    gE64ChunkBitsFrame = sFrame;
    gE64.chunksMissing = sC.missing;
    gE64.chunksMissingNear = sC.missingNear;
    gE64.chunksMissingCovered = sC.missingCovered;
    t2 = osGetCount();
    gE64CullTicks[1] = t2 - t1;
    if (sC.paged) {
        stream_update(focus);
        if (sFrame - sFirstFrame > 30 && sC.missing > gE64.maxMissing) {
            gE64.maxMissing = sC.missing;
        }
    }
    gE64CullTicks[2] = osGetCount() - t2;
    gE64CullTicks[0] = osGetCount() - t0;
    for (i = 0; i < 4; i++) {
        gE64CullTicks[4 + i] = sCW[i];
        gE64CullN[i] = sCW[4 + i];
    }
    gE64CullN[4] = sCW[8];
    gE64SlotsCulled = slotsCulled;
}

/* the moving textures (header v3 scrolls): each gsDPSetTileSize's corner advanced to this frame's offset */
static void update_scrolls(void) {
    struct E64Header *h = gE64.header;
    struct E64Scroll *sc;
    s32 i, n;

    if (h->version < 3 || h->scrolls == 0 || (h->scrolls >> 24) != E64_BLOB_SEGMENT) {
        return;
    }
    sc = segmented_to_virtual((void *) h->scrolls);
    n = MIN((s32) h->scrollCount, 64);
    for (i = 0; i < n; i++, sc++) {
        u32 *w = segmented_to_virtual((void *) sc->cmd);
        s32 ps = sc->ws * 256, pt = sc->wt * 256; // the period in 1/256 texels
        s32 fs = 0, ft = 0;
        if (ps > 0) {
            fs = ((s32) ((u32) gGlobalTimer % (u32) ps) * (s32) sc->ds) % ps;
        }
        if (pt > 0) {
            ft = ((s32) ((u32) gGlobalTimer % (u32) pt) * (s32) sc->dt) % pt;
        }
        if (fs < 0) {
            fs += ps;
        }
        if (ft < 0) {
            ft += pt;
        }
        // (10.2 fixed point: 1/256 texel -> 1/4 texel)
        *w = (G_SETTILESIZE << 24) | (((fs >> 6) & 0xFFF) << 12) | ((ft >> 6) & 0xFFF);
    }
}

Gfx *e64_geo_life(s32 callContext, struct GraphNode *node, Mat4 *mtx); // (e64_life.c: people and birds)
Gfx *geo_e64_boom(s32 callContext, struct GraphNode *node, Mat4 *mtx);  // (e64_plane_boom.c: the jet's crash)

/* (tests) the last frame's geo walk in osGetCount ticks: [0] the sky, [1] the chunks (culling + lists, all layers),
   [2] people and birds, [3] the crash, [4] the objects (Mario, the jet, cars, coins...), [5] the sky's start to the
   objects' end, [6] the shadows (rendering_graph_node.c), [7] (a count) the objects in view. Published when the next frame's sky starts
   (ares_plane_fps.py "geo"). */
u32 gE64GeoTicks[8];
u32 gE64GeoOff;     // (tests, ares A/B) 1 no sky, 2 no people and birds, 4 no shadows, 8 e64_shadow_skip off,
                    // 16 no objects but Mario and the jet
static u32 sGeoT[8], sGeoT0, sObjT0;

void e64_geo_tick(s32 i, u32 t) {
    sGeoT[i] += t;
}

/* (rendering_graph_node.c geo_process_object, an object in view) counts it (gE64GeoTicks[7]); tests: gE64GeoOff 16
   leaves out every object but Mario and the jet */
struct Object *gE64GeoObjs[32];     // (tests) the objects in view last frame (the first 32)
static struct Object *sGeoObjs[32];
s32 e64_geo_obj_skip(struct Object *obj) {
    if (sGeoT[7] < 32) {
        sGeoObjs[sGeoT[7]] = obj;
    }
    sGeoT[7]++;
    return (gE64GeoOff & 16) && obj != gMarioState->marioObj && obj != gE64Plane.obj;
}

/* GEO_ASM(0, e64_geo_mark): param 0 before the objects, 1 after them */
Gfx *e64_geo_mark(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    if (callContext == GEO_CONTEXT_RENDER) {
        u32 t = osGetCount();
        if (((struct GraphNodeGenerated *) node)->parameter == 0) {
            sObjT0 = t;
        } else {
            sGeoT[4] = t - sObjT0;
            sGeoT[5] = t - sGeoT0;
        }
    }
    return NULL;
}

static Gfx *geo_life_timed(s32 callContext, struct GraphNode *node, Mat4 *mtx) {
    u32 t = osGetCount();
    Gfx *dl = (gE64GeoOff & 2) ? NULL : e64_geo_life(callContext, node, mtx);
    sGeoT[2] += osGetCount() - t;
    return dl;
}

static Gfx *geo_boom_timed(s32 callContext, struct GraphNode *node, Mat4 *mtx) {
    u32 t = osGetCount();
    Gfx *dl = geo_e64_boom(callContext, node, mtx);
    sGeoT[3] += osGetCount() - t;
    return dl;
}

static Gfx *geo_chunks(s32 callContext, struct GraphNode *node, Mat4 *mtx);

/* GEO_ASM(layer, e64_geo_chunks): the visible chunks of one render layer */
Gfx *e64_geo_chunks(s32 callContext, struct GraphNode *node, Mat4 *mtx) {
    u32 t = osGetCount();
    Gfx *dl = geo_chunks(callContext, node, mtx);
    sGeoT[1] += osGetCount() - t;
    return dl;
}

static Gfx *geo_chunks(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    s32 layer = ((struct GraphNodeGenerated *) node)->parameter & 7;

    if (callContext != GEO_CONTEXT_RENDER || gE64.header == NULL) {
        return NULL;
    }
    // (the pause screen's big map covers the whole screen: no world under it)
    if (e64_map_hides_world()) {
        return NULL;
    }
    if (sCullFrame != gGlobalTimer) {
        sCullFrame = gGlobalTimer;
        cull_chunks();
        update_scrolls();
    }
    node->flags = (node->flags & 0xFF) | (layer << 8);
    return sLayerDL[layer];
}

static u16 rgba16(s32 r, s32 g, s32 b) {
    return GPACK_RGBA5551(r, g, b, 1);
}

/* The sky: the sky colour overhead fading into the fog colour at the horizon (where the horizon is
   on screen follows the camera's pitch). Fill rectangles, so it costs next to nothing. */
static Gfx *geo_sky(s32 callContext, struct GraphNode *node);

Gfx *e64_geo_sky(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    u32 t = osGetCount();
    Gfx *dl;
    s32 i;
    if (callContext == GEO_CONTEXT_RENDER) {
        for (i = 0; i < 32; i++) {
            gE64GeoObjs[i] = i < (s32) sGeoT[7] ? sGeoObjs[i] : NULL;
        }
        for (i = 0; i < 8; i++) {
            gE64GeoTicks[i] = sGeoT[i];
            sGeoT[i] = 0;
        }
        sGeoT0 = t;
    }
    dl = (gE64GeoOff & 1) && callContext == GEO_CONTEXT_RENDER ? NULL : geo_sky(callContext, node);
    sGeoT[0] += osGetCount() - t;
    return dl;
}

static Gfx *geo_sky(s32 callContext, struct GraphNode *node) {
    struct E64Header *h = gE64.header;
    Gfx *dl, *g;
    f32 fy, len, tanV, horizon;
    s32 y, y0, y1, k, band = 72, rows = 12;
    s16 half;

    if (callContext != GEO_CONTEXT_RENDER || h == NULL) {
        return NULL;
    }
    // a real sky (SM64's skybox renderer, tiles from the blob)
    if (h->skybox != 0 && (h->skybox >> 24) == E64_BLOB_SEGMENT) {
        gSkyboxOverride = segmented_to_virtual((void *) h->skybox);
        dl = create_skybox_facing_camera(0, 0, 90.0f, gLakituState.pos[0], gLakituState.pos[1], gLakituState.pos[2],
                                         gLakituState.focus[0], gLakituState.focus[1], gLakituState.focus[2]);
        gSkyboxOverride = NULL;
        if (dl != NULL) {
            // (the continuous world's far layer: the land to the horizon, under the sky)
            Gfx *far = e64_map_hides_world() ? NULL : e64_cw_far();
            if (far != NULL && (g = alloc_display_list(sizeof(Gfx) * 3)) != NULL) {
                gSPDisplayList(&g[0], dl);
                gSPDisplayList(&g[1], far);
                gSPEndDisplayList(&g[2]);
                dl = g;
            }
            node->flags = (node->flags & 0xFF) | (LAYER_FORCE << 8);
            return dl;
        }
    }
    dl = g = alloc_display_list(sizeof(Gfx) * (9 + 2 * (rows + 2)));
    if (dl == NULL) {
        return NULL;
    }
    // the horizon's height on screen
    fy = gLakituState.focus[1] - gLakituState.pos[1];
    len = sqrtf(sqr(gLakituState.focus[0] - gLakituState.pos[0]) + sqr(gLakituState.focus[2] - gLakituState.pos[2]));
    // (drawn before the camera node: the field of view is the camera's, as geo_camera_fov sets it)
    half = (s16) ((sFOVState.fov > 1.0f ? sFOVState.fov : 45.0f) * (65536.0f / 360.0f) * 0.5f);
    tanV = sins(half) / coss(half);
    horizon = SCREEN_HEIGHT / 2 + (len > 1.0f ? (fy / len) / tanV : 0.0f) * (SCREEN_HEIGHT / 2);
    y1 = (s32) horizon;

    gDPPipeSync(g++);
    gDPSetCycleType(g++, G_CYC_FILL);
    gDPSetRenderMode(g++, G_RM_NOOP, G_RM_NOOP2);
    // overhead
    y0 = y1 - band;
    if (y0 > BORDER_HEIGHT) {
        gDPSetFillColor(g++, (rgba16(h->sky[0], h->sky[1], h->sky[2]) << 16) | rgba16(h->sky[0], h->sky[1], h->sky[2]));
        gDPFillRectangle(g++, 0, BORDER_HEIGHT, SCREEN_WIDTH - 1, MIN(y0, SCREEN_HEIGHT - BORDER_HEIGHT) - 1);
    }
    // the band to the horizon
    for (k = 0; k < rows; k++) {
        s32 r = h->sky[0] + (h->fog[0] - h->sky[0]) * (k + 1) / rows;
        s32 gg = h->sky[1] + (h->fog[1] - h->sky[1]) * (k + 1) / rows;
        s32 b = h->sky[2] + (h->fog[2] - h->sky[2]) * (k + 1) / rows;
        s32 a = y0 + band * k / rows, z = y0 + band * (k + 1) / rows;
        u16 c = rgba16(r, gg, b);
        a = MAX(a, BORDER_HEIGHT);
        z = MIN(z, SCREEN_HEIGHT - BORDER_HEIGHT);
        if (z <= a) {
            continue;
        }
        gDPSetFillColor(g++, (c << 16) | c);
        gDPFillRectangle(g++, 0, a, SCREEN_WIDTH - 1, z - 1);
    }
    // below the horizon
    y = MAX(y1, BORDER_HEIGHT);
    if (y < SCREEN_HEIGHT - BORDER_HEIGHT) {
        u16 c = rgba16(h->fog[0], h->fog[1], h->fog[2]);
        gDPSetFillColor(g++, (c << 16) | c);
        gDPFillRectangle(g++, 0, y, SCREEN_WIDTH - 1, SCREEN_HEIGHT - BORDER_HEIGHT - 1);
    }
    gDPPipeSync(g++);
    gDPSetCycleType(g++, G_CYC_1CYCLE);
    {
        Gfx *far = e64_map_hides_world() ? NULL : e64_cw_far();
        if (far != NULL) {
            gSPDisplayList(g++, far);
        }
    }
    gSPEndDisplayList(g++);
    node->flags = (node->flags & 0xFF) | (LAYER_FORCE << 8);
    return dl;
}

const GeoLayout e64_area_geo[] = {
    GEO_NODE_SCREEN_AREA(10, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2),
    GEO_OPEN_NODE(),
        GEO_ZBUFFER(0),
        GEO_OPEN_NODE(),
            GEO_NODE_ORTHO(100),
            GEO_OPEN_NODE(),
                GEO_BACKGROUND(0, e64_geo_sky),
            GEO_CLOSE_NODE(),
        GEO_CLOSE_NODE(),
        GEO_ZBUFFER(1),
        GEO_OPEN_NODE(),
            GEO_CAMERA_FRUSTUM_WITH_FUNC(45, 100, 32000, geo_e64_view), // (geo_camera_fov + the plane's near / far)
            GEO_OPEN_NODE(),
                GEO_CAMERA(CAMERA_MODE_FREE_ROAM, 0, 2000, 6000, 0, 0, 0, geo_camera_main),
                GEO_OPEN_NODE(),
                    GEO_ASM(LAYER_FORCE, e64_geo_chunks),
                    GEO_ASM(LAYER_OPAQUE, e64_geo_chunks),
                    GEO_ASM(LAYER_OPAQUE_DECAL, e64_geo_chunks),
                    GEO_ASM(LAYER_OPAQUE_INTER, e64_geo_chunks),
                    GEO_ASM(LAYER_ALPHA, e64_geo_chunks),
                    GEO_ASM(LAYER_TRANSPARENT, e64_geo_chunks),
                    GEO_ASM(LAYER_TRANSPARENT_DECAL, e64_geo_chunks),
                    GEO_ASM(LAYER_TRANSPARENT_INTER, e64_geo_chunks),
                    GEO_ASM(LAYER_OPAQUE, geo_life_timed),
                    GEO_ASM(LAYER_TRANSPARENT_DECAL, geo_life_timed),
                    GEO_ASM(LAYER_OPAQUE, geo_boom_timed),
                    GEO_ASM(LAYER_OPAQUE_DECAL, geo_boom_timed),
                    GEO_ASM(LAYER_TRANSPARENT, geo_boom_timed),
                    GEO_ASM(0, e64_geo_mark),
                    GEO_RENDER_OBJ(),
                    GEO_ASM(1, e64_geo_mark),
                GEO_CLOSE_NODE(),
            GEO_CLOSE_NODE(),
        GEO_CLOSE_NODE(),
    GEO_CLOSE_NODE(),
    GEO_END(),
};

/* ------------------------------------------------------------------------------------ the level script */

extern const GeoLayout e64_car_geo[];

const LevelScript e64_level_entry[] = {
    INIT_LEVEL(),
    CALL(/*arg*/ 0, /*func*/ e64_load_blob),
    ALLOC_LEVEL_POOL(),
    MARIO(/*model*/ MODEL_MARIO, /*bhvParam*/ BPARAM4(0x01), /*bhv*/ bhvMario),
    LOAD_MODEL_FROM_GEO(MODEL_E64_CAR, e64_car_geo),
    LOAD_MODEL_FROM_GEO(MODEL_E64_PLANE, e64_plane_geo),   // (e64_plane.h)
    LOAD_MODEL_FROM_GEO(MODEL_E64_TEMPLE_DOOR, e64_temple_door_geo),   // (e64_temple.h: segment e64door, a map with the door)

    AREA(/*index*/ 1, e64_area_geo),
        WARP_NODE(/*id*/ WARP_NODE_0A,      /*destLevel*/ LEVEL_BOB, /*destArea*/ 1, /*destNode*/ WARP_NODE_0A, /*flags*/ WARP_NO_CHECKPOINT),
        WARP_NODE(/*id*/ WARP_NODE_SUCCESS, /*destLevel*/ LEVEL_BOB, /*destArea*/ 1, /*destNode*/ WARP_NODE_0A, /*flags*/ WARP_NO_CHECKPOINT),
        WARP_NODE(/*id*/ WARP_NODE_0B,      /*destLevel*/ LEVEL_BOB, /*destArea*/ 1, /*destNode*/ WARP_NODE_0B, /*flags*/ WARP_NO_CHECKPOINT),
        WARP_NODE(/*id*/ WARP_NODE_DEATH,   /*destLevel*/ LEVEL_BOB, /*destArea*/ 1, /*destNode*/ WARP_NODE_0B, /*flags*/ WARP_NO_CHECKPOINT),
        // the temple (e64_temple.h): its door in, and back out in front of it
        WARP_NODE(/*id*/ E64_TEMPLE_NODE_BACK, /*destLevel*/ LEVEL_BOB, /*destArea*/ 1, /*destNode*/ E64_TEMPLE_NODE_BACK, /*flags*/ WARP_NO_CHECKPOINT),
        WARP_NODE(/*id*/ E64_TEMPLE_NODE_DOOR, /*destLevel*/ E64_LEVEL_TEMPLE, /*destArea*/ 1, /*destNode*/ WARP_NODE_0A, /*flags*/ WARP_NO_CHECKPOINT),
        CALL(/*arg*/ 0, /*func*/ e64_setup_area),
    END_AREA(),

    FREE_LEVEL_POOL(),
    MARIO_POS(/*area*/ 1, /*yaw*/ 0, /*pos*/ 0, 0, 0),
    CALL(/*arg*/ 0, /*func*/ e64_set_mario_pos),
    CALL(/*arg*/ 0, /*func*/ lvl_init_or_update),
    CALL_LOOP(/*arg*/ 1, /*func*/ lvl_init_or_update),
    CALL(/*arg*/ 0, /*func*/ e64_stream_stop),
    CLEAR_LEVEL(),
    SLEEP_BEFORE_EXIT(/*frames*/ 1),
    EXIT(),
};
