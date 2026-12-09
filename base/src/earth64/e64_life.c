/**
 * Earth 64's street life: townsfolk strolling the sidewalks, plazas and park paths, some sitting on benches or
 * chatting in pairs; cars driving the streets (stopping for Mario); pigeons that scatter when he runs through them;
 * gulls circling over the water.
 *
 * The generator writes the places' paths into the blob (header 0x94, struct E64Life: docs/FORMAT_NOTES.md "Life"):
 * blocks of ways (pieces of street with their sidewalks, footways, plazas) and spots (benches, flock places, water),
 * one block for a level, one per region in a seamless world (the 3x3 around the frame are kept, like the
 * collision). The base simulates a few agents near Mario only, spawning them out of his sight and dropping the far
 * ones:
 *   - people are not objects: one list draws them all (GEO_ASM in the level's geo layout), each a matrix and a few
 *     shared display lists (the body, posed limbs per animation frame, colours as primitive colours: model/
 *     life_model.inc.c, base/tools/life_model.py), boxes far away, a soft shadow up close;
 *   - driving cars are objects (bhvE64Traffic: the drivable car's model and collision, Mario can stand on them);
 *   - birds are drawn by the same list.
 * Nobody hurts Mario and nobody blocks him: people step aside (a little hop with the arms up when he runs into
 * them), cars wait for him. Blobs without the data (older ones) have no life.
 *
 * A continuous world (e64_cworld.c, docs/CONTINUOUS_WORLD.md "Life block") adds a block per synthesized region
 * (cwlife.js, E64CWorld.life at 0x4C): packed (shared points, 4-byte ways), expanded here on load into the same
 * E64LifeBlockHead + E64Way[] + E64Spot[] the core's blocks hold. The window runs on the big grid then; the core's
 * regions take their blocks from the core's table.
 */
#include <ultra64.h>

#include "sm64.h"
#include "behavior_data.h"
#include "geo_commands.h"
#include "object_fields.h"
#include "model_ids.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "audio/external.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/rendering_graph_node.h"
#include "e64.h"
#include "e64_cworld.h"
#include "e64_life.h"
#include "e64_plane.h"
#include "e64_sound.h"
#include "e64_weapons.h"

#define o gCurrentObject
#ifndef ALIGN16
#define ALIGN16(x) (((x) + 15) & ~15)
#endif
#define CLAMP(v, lo, hi) ((v) < (lo) ? (lo) : (v) > (hi) ? (hi) : (v))

extern const Collision e64_car_collision[];  // (e64_car.c: the drivable car's)

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)

#include "model/life_model.inc.c"

/* ------------------------------------------------------------------------------------ limits and tuning */

#define LIFE_MAX_PEOPLE   18       // the living (the most a level asks for)
#define LIFE_MAX_BODIES   5        // the dead lying about (one more fades out)
#define LIFE_PEOPLE       (LIFE_MAX_PEOPLE + LIFE_MAX_BODIES + 1)  // slots
#define LIFE_MAX_BLOOD    28       // blood drops in flight / on the ground
#define LIFE_MAX_BIRDS    18
#define LIFE_MAX_CARS     5
#define LIFE_SLOTS        9        // blocks kept: 1 for a level, the 3x3 collision window of a world
#define LIFE_MAX_BLOCK    0x10000  // a block bigger than this is ignored (bytes)

#define PEOPLE_NEAR       1300.0f  // the full model within this (units from the camera), the far one beyond ...
#define PEOPLE_LOD_GAP    200.0f   // ... with this much hysteresis either way (no flicker as the camera bobs)
#define PEOPLE_FACE       1100.0f  // the eyes within this (beyond they would be a pixel)
#define PEOPLE_DRAW       5200.0f  // not drawn beyond this
#define PEOPLE_KEEP       6500.0f  // dropped beyond this from Mario
#define PEOPLE_SPAWN_MIN  3000.0f  // new ones appear at least this far (or out of view) ...
#define PEOPLE_SPAWN_MAX  5600.0f  // ... and within this
#define SHADOW_DRAW       2200.0f
#define CAR_KEEP          9000.0f
#define CAR_SPAWN_MIN     3600.0f
#define CAR_SPAWN_MAX     7500.0f
#define BIRD_DRAW         4200.0f
#define LINK_DIST         40.0f    // ways whose ends are this close are joined (the generator makes them equal)

enum WayFlags {
    WAY_DRIVE = 1 << 0,     // cars drive it (both ways unless WAY_ONEWAY)
    WAY_ONEWAY = 1 << 1,    // ... only from (x0, z0) to (x1, z1)
    WAY_WALK_L = 1 << 2,    // a sidewalk on its left (looking from 0 to 1), `side` units * 8 from the centre
    WAY_WALK_R = 1 << 3,    // ... on its right
    WAY_WALK_C = 1 << 4,    // people walk on it (a footway, a pedestrian street, a plaza line), within `spread`
    WAY_CALM = 1 << 5,      // in a park / a pedestrian area: people dawdle, stop and look round
};
#define WAY_WALK (WAY_WALK_L | WAY_WALK_R | WAY_WALK_C)

enum SpotKinds { SPOT_NONE, SPOT_BENCH, SPOT_FLOCK, SPOT_WATER, SPOT_CHAT };

/* ------------------------------------------------------------------------------------ the blocks */

struct LifeSlot {
    s16 i, j;               // the region it holds (-1: none); a level: 0, 0
    s16 wantI, wantJ;       // the region it is to hold
    f32 dx, dz;             // the region's place in the frame
    u16 wayCount, spotCount;
    struct E64Way *ways;
    struct E64Spot *spots;
    u8 *buf;
    u32 spotTaken[4];       // spots in use (bit per spot, the first 128)
};

static const struct E64Life *sLife; // (the core's / the level's; NULL: none)
static const u32 *sTable;
static s32 sOn;                     // life data: the core's, the continuous world's or both

/* a continuous world's life head (cwlife.js; the header's E64CWorld.life is its blob offset) */
struct CwLifeHead {
    /*0x00*/ char magic[4];         // "E64P"
    /*0x04*/ u16 version;           // 1
    /*0x06*/ u16 nx, nz;            // the big grid
    /*0x0A*/ u16 pad;
    /*0x0C*/ u32 maxBytes;          // the biggest block expanded (a multiple of 16)
    /*0x10*/ u32 table;             // u32[nz][nx] from the head: a packed block's offset from the head (0 none)
    /*0x14*/ u16 maxPacked;         // the biggest packed block (bytes)
    /*0x16*/ u8 people, cars, flags, folk, warmth;
    /*0x1B*/ u8 garb;               // regional dress (GR_*)
    /*0x1C*/ u8 pad2[4];
};
static struct CwLifeHead sCwH __attribute__((aligned(16)));
static u32 sCwAt;                   // its blob offset (0: none)
static u8 *sCwBuf;                  // a packed block (DMA'd 16-aligned) / a table line
static s32 sCw;                     // a continuous world: the window runs on the big grid
static s32 sGridNX, sGridNZ;        // the grid the window runs on
static s32 sCoreI, sCoreJ, sCoreNX, sCoreNZ; // the core in it (the whole grid without a continuous world)
static u32 sSlotBytes;
static struct LifeSlot sSlots[LIFE_SLOTS];
static s32 sSlotCount;     // 0: no life in this blob
static s32 sWorld;
static s32 sRegion;           // a world's region size (units)
static s32 sSeenFi, sSeenFj, sSeenRecentres;
static u32 sRand = 0x2545F491;
static s32 sWantPeople, sWantCars;

struct E64LifeState gE64Life;

static u32 rnd(void) {
    sRand ^= sRand << 13;
    sRand ^= sRand >> 17;
    sRand ^= sRand << 5;
    return sRand;
}
static f32 rndf(void) {
    return (rnd() & 0xFFFF) / 65536.0f;
}

/* ------------------------------------------------------------------------------------ the agents */

enum PersonModes { P_OFF, P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD, P_DOWN,
                   P_FIGHT };  // (P_FIGHT: an agent closing in on Mario, circling him, striking: life.md "FBI and Secret Service")
enum LifeCol { LC_THIGH, LC_SHIN, LC_TOP, LC_SLEEVE, LC_FORE, LC_SKIN, LC_HAIR, LC_SHOE, LC_OVER, LC_ACC, LC_COUNT };
enum LifeOutfit { OUT_TEE, OUT_LONG, OUT_COAT, OUT_DRESS, OUT_SKIRT, OUT_SHORTS, OUT_COUNT,
                  OUT_ROBE = OUT_COUNT, OUT_BELL };  // (regional dress only: an ankle-long robe, the dirndl's skirt)
/* regional dress (Dec 9 2026: pedestrians that fit each country): the place's kind (the blob's
   E64Life.garb, life.js looksOf) and what a person wears (life_model.py makes the meshes and palettes) */
enum LifeGarbRegion { GR_NONE, GR_JAPAN, GR_ALPINE, GR_GULF, GR_SASIA, GR_AFRICA, GR_SCOTLAND, GR_KURTA,
                      GR_FEDERAL,     // Washington's Capitol, the Mall, the Federal Triangle: FBI agents (some Secret Service)
                      GR_WHITEHOUSE,  // the White House: Secret Service agents (some FBI)
                      GR_COUNT };
enum LifeGarb { GARB_NONE, GARB_KIMONO, GARB_LEDERHOSEN, GARB_DIRNDL, GARB_THOBE, GARB_SARI, GARB_KURTA, GARB_WAX,
                GARB_WRAPPER, GARB_KILT,
                GARB_FBI,       // a navy windbreaker with FBI in yellow on the back: an agent (they fight back)
                GARB_SECRET };  // a black suit, white shirt, dark tie, sunglasses, an earpiece: an agent (they fight back)
#define IS_AGENT(p) ((p)->garb == GARB_FBI || (p)->garb == GARB_SECRET)
#define AGENT_HP 5               // (an agent takes two katana cuts, three pellets, five punches; a car or the jet as anyone)
static const u8 sGarbShare[GR_COUNT] = { 0, 18, 30, 55, 42, 42, 16, 40, 40, 40 };  // (adults in it, percent)
/* the immune looks (Dec 9 2026): never hurt -- like children, no blow, shot, car, jet or blast touches them
   (Person.immune; they startle and run). Jerusalem's (the Israel box) and New York's (Manhattan, Brooklyn) men in a
   black coat, white shirt, a full beard and side locks, a black wide-brimmed hat or a kippa; the Gulf's women (GR_GULF)
   in a black abaya and niqab. (After the agents': GR_ISRAEL 10, GR_NYC 11 -- life.js looksOf -- and GARB 12-14) */
enum LifeImmuneRegion { GR_ISRAEL = GR_COUNT, GR_NYC, GR_LAST };
enum LifeImmuneGarb { GARB_BLACKHAT = GARB_SECRET + 1, GARB_KIPPA, GARB_ABAYA };
#define IMMUNE_MEN_ISRAEL 150   // (adult men in the place, per mille)
#define IMMUNE_MEN_NYC    30
#define IMMUNE_KIPPA      25    // (of them: the kippa and no hat)
#define IMMUNE_ABAYA      30    // (the Gulf's adult women, percent)
#define FOLK_LEVANT       11    // (life_model.py FOLKS: the men's skin and hair, also in New York)

struct Person {
    u8 mode, pose, hair, outfit;
    u8 acc, slot, back, holdPose;
    u8 kid, elder, lod, body;  // lod: what draw_person drew last (0 near, 1 far, 2 not drawn); body: torso shape
    u16 way;
    s8 dir;                 // +1: from end 0 to end 1
    s8 sideSign;            // walking a sidewalk: +1 on the way's right, -1 on its left, 0 the middle
    s16 yaw;
    s16 timer;
    s16 spot;               // (sitters / chatters: their spot, -1 none)
    u8 garb;                // GARB_*: regional dress (its extra part in `extra`)
    u8 immune;              // never hurt (as children): the immune looks (immune_looks)
    f32 x, y, z;
    f32 along;              // units from the way's start end (in its own direction)
    f32 lat;                // signed offset from the way's centre line (+ its right)
    f32 speed, phase;
    f32 scale;
    f32 offX, offZ;         // a step aside (dodging), back to 0 over time
    f32 hop, hopVel;        // a little jump (startled)
    u8 col[LC_COUNT][3];    // the parts' colours (enum LifeCol)
    f32 gy;                 // the ground under them (the floor found near refY; y follows it smoothly)
    f32 refY;               // the height their path / spot says (the floor query starts just above it)
    f32 wide;               // body width (x and z scale on top of `scale`)
    // hit, running, dead (e64_life_hit_*)
    u8 hp;                  // 3: a katana 3, a pellet 2, a punch 1
    u8 hitCool;             // frames a melee hit cannot land again (one punch is one hit)
    u8 noWay;               // running loose (no way to follow: off a bench, a plaza)
    u8 fade;                // a body fading out: 1..BODY_FADE
    s16 deadT;              // frames since they died (the fall, the pool spreading; the oldest body goes first)
    s16 fleeT;              // frames left running
    f32 kbX, kbZ;           // knocked back (units a frame, dying away)
    f32 walkSpeed;          // (their own speed, back after the running)
    f32 poolX, poolY, poolZ, poolS;  // the blood pool under a body (its centre, its floor, how far it has spread)
    f32 poolN[3];           // (the floor's normal there: the pool lies on it)
    s16 lieTilt;            // how far a body is turned over: 0x4000 flat on its back, more head down a slope
    u8 voice;               // whose voice they cry with (e64_sound_cry: 0, 1 a man's, 2, 3 a woman's)
    u8 said;                // SAID_*: what they have cried out this time (one scream a fright)
    u8 extra[3];            // regional dress: the obi's, the braces', the apron's, the pallu's, the sporran's colour
    u8 flung;               // thrown through the air by the jet or its blast: the slide dies away slower while aloft
    // agents (IS_AGENT) fighting Mario (P_FIGHT)
    u8 fightArm;            // the striking arm drawn: 0 none, 1 the wind-up (raised back), 2 the strike (swung through)
    u8 fightRole;           // FR_*: circling, closing in to strike, striking, backing off
    s16 fightT;             // frames in the role
    s16 fightCool;          // frames before this agent may strike again
    s16 circleYaw;          // where on the ring round Mario it keeps (circling)
};
#define SAID_SCREAM 1

enum BirdModes { B_OFF, B_GROUND, B_FLY, B_CIRCLE };

struct Bird {
    u8 mode, kind, pose, flock;
    s16 yaw, timer;
    f32 x, y, z;
    f32 vx, vy, vz;
    f32 gx;                 // ground: where it walks to (x, z); circling: the angle
    f32 gz;
    f32 cx, cz, radius;     // circling: the centre, the radius
    f32 floorY;
};

struct Flock {
    s8 on;
    u8 slot;
    u16 spot;
    s16 cooldown;
    f32 x, y, z;
    s32 scared;
};
#define LIFE_FLOCKS 3

struct Traffic {
    struct Object *obj;
    u8 slot;
    u16 way;
    s8 dir;
    s16 waited;             // frames stopped for something other than Mario
    s16 ghost;              // frames it ignores other cars (unsticking)
    f32 along, speed, cruise;
    f32 lane;               // offset to the right of travel
    f32 x, z;
    s16 yaw;
    s16 spin;
};

static struct Person sPeople[LIFE_PEOPLE];

struct Blood {
    u8 on, landed;
    s16 t;
    f32 x, y, z, vx, vy, vz, fy, size;
};
static struct Blood sBlood[LIFE_MAX_BLOOD];
static struct Bird sBirds[LIFE_MAX_BIRDS];
static struct Flock sFlocks[LIFE_FLOCKS];
static struct Traffic sCars[LIFE_MAX_CARS];

/* looks (the palettes and the regional mixes are in model/life_model.inc.c, from life_model.py): outfits per climate
   (temperate, hot, cold) and hair styles (with a skirt or a dress, otherwise), weights in percent */
static const u8 sOutfitW[3][OUT_COUNT] = { { 26, 30, 10, 10, 12, 12 }, { 42, 10, 0, 16, 12, 20 }, { 4, 32, 52, 2, 10, 0 } };
static const u8 sHairSkirtW[LIFE_HAIRS] = { 10, 35, 2, 18, 23, 8, 4 };
static const u8 sHairOtherW[LIFE_HAIRS] = { 40, 10, 7, 4, 8, 12, 19 };
static const u8 sAccW[3][LIFE_ACCS] = { { 48, 12, 14, 10, 8, 8 }, { 50, 12, 14, 10, 10, 4 }, { 44, 12, 14, 10, 8, 12 } };
static u8 sFolk, sWarmth, sGarbRegion;

/* Mario's blows (hits_this_frame, hit_person) */
#define STOP_VICTIMS 2
#define BLOW_VICTIMS 4
static struct Person *sBlowWho[BLOW_VICTIMS];   // the people this one blow (jab, hook, kick, dive) has struck: one blow
static s32 sBlowKey, sBlowAction;               // is one hit, and the next blow of a combo lands at once (no cooldown)
static struct Person *sStopWho[STOP_VICTIMS];   // the hitstop: the people struck hold still with Mario ...
static s16 sStopFrames;                         // ... for this many frames

/* ------------------------------------------------------------------------------------ loading */

/* (e64_load_blob, before the level pool; e64_cw_load has run) the blob's life data: the block buffers */
void e64_life_load(struct E64Header *h) {
    s32 n, k;
    const struct E64World *w = NULL;

    bzero(&gE64Life, sizeof(gE64Life));
    bzero(sSlots, sizeof(sSlots));
    bzero(sPeople, sizeof(sPeople));
    bzero(sStopWho, sizeof(sStopWho));
    bzero(sBlowWho, sizeof(sBlowWho));
    sStopFrames = 0;
    bzero(sBirds, sizeof(sBirds));
    bzero(sFlocks, sizeof(sFlocks));
    bzero(sCars, sizeof(sCars));
    sLife = NULL;
    sTable = NULL;
    sOn = FALSE;
    sSlotCount = 0;
    sCw = FALSE;
    sCwAt = 0;
    sCwBuf = NULL;
    sSeenFi = sSeenFj = -1000;
    sSeenRecentres = -1;
    if (h == NULL || h->version < 3) {
        return;
    }
    sWorld = h->version >= 4 && h->world != 0;
    if (sWorld) {
        w = segmented_to_virtual((void *) h->world);
    }
    sRegion = sWorld ? w->regionSize : 0;
    // the core's (a level's) life
    if (h->life != 0) {
        sLife = segmented_to_virtual((void *) h->life);
        if (sLife->version != 1 || sLife->maxBytes == 0 || sLife->maxBytes > LIFE_MAX_BLOCK || sLife->nx == 0
            || sLife->nz == 0 || (!sWorld && (sLife->nx != 1 || sLife->nz != 1))) {
            sLife = NULL;
        }
    }
    // a continuous world: the big grid, and the synthesized regions' life
    sGridNX = sLife != NULL ? sLife->nx : 1, sGridNZ = sLife != NULL ? sLife->nz : 1;
    sCoreI = sCoreJ = 0, sCoreNX = sGridNX, sCoreNZ = sGridNZ;
    if (sWorld) {
        s32 nx, nz, x0, z0, ci, cj;
        if (e64_cw_dims(&nx, &nz, &x0, &z0, &ci, &cj)) {
            sCw = TRUE;
            sGridNX = nx, sGridNZ = nz, sCoreI = ci, sCoreJ = cj, sCoreNX = w->nx, sCoreNZ = w->nz;
            sCwAt = e64_cw_block(0x4C);
            if (sCwAt != 0) {
                dma_read((u8 *) &sCwH, (u8 *) (E64_BLOB_ROM + sCwAt), (u8 *) (E64_BLOB_ROM + sCwAt + sizeof(sCwH)));
                if (sCwH.magic[0] != 'E' || sCwH.magic[1] != '6' || sCwH.magic[2] != '4' || sCwH.magic[3] != 'P'
                    || sCwH.version != 1 || sCwH.nx != nx || sCwH.nz != nz || sCwH.maxBytes < 16
                    || sCwH.maxBytes > LIFE_MAX_BLOCK || sCwH.maxPacked < 4 || sCwH.maxPacked > LIFE_MAX_BLOCK) {
                    sCwAt = 0;
                }
            }
        }
    }
    if (sLife == NULL && sCwAt == 0) {
        return;
    }
    if (sLife != NULL) {
        sFolk = sLife->folk < LIFE_FOLKS ? sLife->folk : 0;
        sWarmth = sLife->warmth < 3 ? sLife->warmth : 0;
        sGarbRegion = sLife->garb < GR_LAST ? sLife->garb : 0;
        sTable = segmented_to_virtual((void *) sLife->blocks);
    } else {
        sFolk = sCwH.folk < LIFE_FOLKS ? sCwH.folk : 0;
        sWarmth = sCwH.warmth < 3 ? sCwH.warmth : 0;
        sGarbRegion = sCwH.garb < GR_LAST ? sCwH.garb : 0;
    }
    sSlotBytes = sLife != NULL ? sLife->maxBytes : 16;
    if (sCwAt != 0) {
        sSlotBytes = MAX(sSlotBytes, sCwH.maxBytes);
        sCwBuf = main_pool_alloc(ALIGN16(sCwH.maxPacked) + 32, MEMORY_POOL_LEFT);
        if (sCwBuf == NULL) {
            sCwAt = 0;
            if (sLife == NULL) {
                return;
            }
        }
    }
    n = sWorld ? LIFE_SLOTS : 1;
    for (k = 0; k < n; k++) {
        sSlots[k].buf = main_pool_alloc(sSlotBytes, MEMORY_POOL_LEFT);
        if (sSlots[k].buf == NULL) {
            sLife = NULL;
            return;
        }
        sSlots[k].i = sSlots[k].j = sSlots[k].wantI = sSlots[k].wantJ = -1;
    }
    sSlotCount = n;
    {
        u8 people = sLife != NULL ? sLife->people : sCwH.people, cars = sLife != NULL ? sLife->cars : sCwH.cars;
        u8 flags = sLife != NULL ? sLife->flags : sCwH.flags;
        sWantPeople = people != 0 ? MIN(people, LIFE_MAX_PEOPLE) : 14;
        sWantCars = cars != 0 ? MIN(cars, LIFE_MAX_CARS) : 3;
        if (flags & E64_LIFE_NO_CARS) {
            sWantCars = 0;
        }
    }
    sOn = TRUE;
    gE64Life.on = TRUE;
    gE64Life.peopleAt = sPeople;
    gE64Life.personSize = sizeof(struct Person);
    gE64Life.maxPeople = LIFE_PEOPLE;
    gE64Life.bytes = n * sSlotBytes + (sCwBuf != NULL ? ALIGN16(sCwH.maxPacked) + 32 : 0);
}

/* a synthesized region's packed block (cwlife.js packBlock) into the slot's buffer as an ordinary block */
static void load_cw_block(struct LifeSlot *L, s32 i, s32 j) {
    u32 at = sCwH.table + (u32) (j * sGridNX + i) * 4, off, need;
    const u8 *p, *pts, *wb;
    struct E64Way *W;
    s32 np, nw, ns, k;

    dma_read(sCwBuf, (u8 *) (E64_BLOB_ROM + sCwAt + (at & ~15)), (u8 *) (E64_BLOB_ROM + sCwAt + (at & ~15) + 16));
    off = *(u32 *) (sCwBuf + (at & 15));
    if (off == 0) {
        return;
    }
    // (the block from the 16-aligned address before it: cwlife.js leaves room after the last one)
    dma_read(sCwBuf, (u8 *) (E64_BLOB_ROM + sCwAt + (off & ~15)),
             (u8 *) (E64_BLOB_ROM + sCwAt + (off & ~15) + ALIGN16(sCwH.maxPacked) + 16));
    p = sCwBuf + (off & 15);
    np = p[0], nw = p[1], ns = p[2];
    need = 16 + nw * sizeof(struct E64Way) + ns * sizeof(struct E64Spot);
    if ((u32) (4 + np * 6 + nw * 4 + ns * 8) > sCwH.maxPacked || need > sSlotBytes) {
        return;
    }
    pts = p + 4;
    wb = pts + np * 6;
    W = (struct E64Way *) (L->buf + 16);
    for (k = 0; k < nw; k++, wb += 4) {
        const s16 *a, *b;
        if (wb[0] >= np || wb[1] >= np) {
            return;
        }
        a = (const s16 *) (pts + wb[0] * 6), b = (const s16 *) (pts + wb[1] * 6);
        W[k].x0 = a[0], W[k].z0 = a[1], W[k].y0 = a[2];
        W[k].x1 = b[0], W[k].z1 = b[1], W[k].y1 = b[2];
        W[k].flags = wb[2];
        W[k].lane = (wb[2] & WAY_DRIVE) ? wb[3] : 0;
        W[k].side = 0;
        W[k].spread = (wb[2] & WAY_DRIVE) ? 0 : wb[3];
    }
    bcopy(wb, L->buf + 16 + nw * sizeof(struct E64Way), ns * sizeof(struct E64Spot));
    L->ways = W;
    L->spots = (struct E64Spot *) (L->buf + 16 + nw * sizeof(struct E64Way));
    L->wayCount = nw;
    L->spotCount = ns;
    gE64Life.blockLoads++;
}

static void load_slot(s32 s) {
    struct LifeSlot *L = &sSlots[s];
    s32 ci = L->wantI - sCoreI, cj = L->wantJ - sCoreJ, idx;
    u32 at, size;
    struct E64LifeBlockHead *bh = (struct E64LifeBlockHead *) L->buf;

    L->i = L->wantI, L->j = L->wantJ;
    L->wayCount = L->spotCount = 0;
    bzero(L->spotTaken, sizeof(L->spotTaken));
    if (ci < 0 || cj < 0 || ci >= sCoreNX || cj >= sCoreNZ) {
        // (outside the core: a synthesized region)
        if (sCwAt != 0) {
            load_cw_block(L, L->i, L->j);
        }
        return;
    }
    if (sLife == NULL || ci >= sLife->nx || cj >= sLife->nz) {
        return;
    }
    idx = cj * sLife->nx + ci;
    at = sTable[2 * idx], size = sTable[2 * idx + 1];
    if (at == 0 || size < 16 || size > sLife->maxBytes) {
        return;
    }
    dma_read(L->buf, (u8 *) (E64_BLOB_ROM + at), (u8 *) (E64_BLOB_ROM + at + size));
    if (16 + bh->wayCount * sizeof(struct E64Way) + bh->spotCount * sizeof(struct E64Spot) > size) {
        return;
    }
    L->ways = (struct E64Way *) (L->buf + 16);
    L->spots = (struct E64Spot *) (L->buf + 16 + bh->wayCount * sizeof(struct E64Way));
    L->wayCount = bh->wayCount;
    L->spotCount = bh->spotCount;
    gE64Life.blockLoads++;
}

static void drop_all(void);

/* which blocks: the level's one, or the world's 3x3 around the frame; one DMA a frame (all after a recentre) */
static void update_slots(void) {
    s32 s, loads = 0, i, j, fi = 0, fj = 0, full = FALSE;

    if (sWorld) {
        if (!gE64World.on) {
            return;
        }
        fi = gE64World.fi, fj = gE64World.fj;
        if (gE64World.recentres != sSeenRecentres) {
            // (a teleport, a warp, the first frame: everybody goes, every block reloads)
            sSeenRecentres = gE64World.recentres;
            drop_all();
            for (s = 0; s < LIFE_SLOTS; s++) {
                sSlots[s].i = sSlots[s].j = -1;
            }
            full = TRUE;
        }
        if (fi != sSeenFi || fj != sSeenFj || full) {
            sSeenFi = fi, sSeenFj = fj;
            for (j = fj - 1; j <= fj + 1; j++) {
                for (i = fi - 1; i <= fi + 1; i++) {
                    s32 ok = i >= 0 && j >= 0 && i < sGridNX && j < sGridNZ;
                    s = ((i + 3) % 3) + 3 * ((j + 3) % 3);
                    sSlots[s].wantI = ok ? i : -1;
                    sSlots[s].wantJ = ok ? j : -1;
                }
            }
        }
        for (s = 0; s < LIFE_SLOTS; s++) {
            struct LifeSlot *L = &sSlots[s];
            if (L->i != L->wantI || L->j != L->wantJ) {
                s32 k;
                // (anybody on the old block goes first: they are far away)
                for (k = 0; k < LIFE_PEOPLE; k++) {
                    if (sPeople[k].mode != P_OFF && sPeople[k].slot == s) {
                        sPeople[k].mode = P_OFF;
                    }
                }
                for (k = 0; k < LIFE_MAX_CARS; k++) {
                    if (sCars[k].obj != NULL && sCars[k].slot == s) {
                        obj_mark_for_deletion(sCars[k].obj);
                        sCars[k].obj = NULL;
                    }
                }
                for (k = 0; k < LIFE_FLOCKS; k++) {
                    if (sFlocks[k].on && sFlocks[k].slot == s) {
                        sFlocks[k].on = FALSE;
                    }
                }
                if (L->wantI < 0) {
                    L->i = L->j = -1;
                    L->wayCount = L->spotCount = 0;
                } else if (loads == 0 || full) {
                    load_slot(s);
                    loads++;
                }
            }
            L->dx = (f32) ((L->i - fi) * sRegion);
            L->dz = (f32) ((L->j - fj) * sRegion);
        }
    } else if (sSlots[0].i < 0) {
        sSlots[0].wantI = sSlots[0].wantJ = 0;
        load_slot(0);
        sSlots[0].dx = sSlots[0].dz = 0.0f;
    }
}

/* ------------------------------------------------------------------------------------ ways */

struct WayPts {
    f32 x0, z0, x1, z1, y0, y1;
    f32 ux, uz, len;
};

static void way_pts(s32 slot, s32 w, struct WayPts *p) {
    const struct LifeSlot *L = &sSlots[slot];
    const struct E64Way *W = &L->ways[w];

    p->x0 = W->x0 + L->dx, p->z0 = W->z0 + L->dz;
    p->x1 = W->x1 + L->dx, p->z1 = W->z1 + L->dz;
    p->y0 = W->y0, p->y1 = W->y1;
    p->ux = p->x1 - p->x0, p->uz = p->z1 - p->z0;
    p->len = sqrtf(p->ux * p->ux + p->uz * p->uz);
    if (p->len < 1.0f) {
        p->len = 1.0f;
    }
    p->ux /= p->len, p->uz /= p->len;
}

/* the point `along` units from end 0, `lat` units to the right (looking from 0 to 1) */
static void way_at(const struct WayPts *p, f32 along, f32 lat, f32 *x, f32 *y, f32 *z) {
    f32 t = along / p->len;
    t = CLAMP(t, 0.0f, 1.0f);
    // (right of (ux, uz) in SM64's x/z: (-uz, ux))
    *x = p->x0 + p->ux * along - p->uz * lat;
    *z = p->z0 + p->uz * along + p->ux * lat;
    *y = p->y0 + (p->y1 - p->y0) * t;
}

/* a way joined to the end (ex, ez) of the way (slot, w), with `need` flags: random, the way back only if there is
   nothing else. Returns its slot / index / direction, FALSE if none */
static s32 next_way(s32 slot, s32 w, f32 ex, f32 ez, u8 need, s32 forCar, s32 *outSlot, s32 *outWay, s32 *outDir,
                    f32 inUx, f32 inUz) {
    s32 s, k, n = 0, pick;
    s32 cs[12], cw[12], cd[12];
    f32 best = -2.0f;
    s32 straight = -1;

    for (s = 0; s < sSlotCount; s++) {
        const struct LifeSlot *L = &sSlots[s];
        f32 lx = ex - L->dx, lz = ez - L->dz;
        if (L->i < 0 || L->wayCount == 0) {
            continue;
        }
        for (k = 0; k < L->wayCount; k++) {
            const struct E64Way *W = &L->ways[k];
            s32 d;
            if (!(W->flags & need) || (s == slot && k == w)) {
                continue;
            }
            if (ABS(W->x0 - lx) < LINK_DIST && ABS(W->z0 - lz) < LINK_DIST) {
                d = 1;
            } else if (ABS(W->x1 - lx) < LINK_DIST && ABS(W->z1 - lz) < LINK_DIST) {
                d = -1;
                if (forCar && (W->flags & WAY_ONEWAY)) {
                    continue;
                }
            } else {
                continue;
            }
            if (n < 12) {
                cs[n] = s, cw[n] = k, cd[n] = d;
                if (forCar) {
                    // (cars: mostly straight on)
                    f32 ux = (f32) (W->x1 - W->x0) * d, uz = (f32) (W->z1 - W->z0) * d;
                    f32 l = sqrtf(ux * ux + uz * uz);
                    f32 c = l > 1.0f ? (ux * inUx + uz * inUz) / l : 0.0f;
                    if (c > best) {
                        best = c, straight = n;
                    }
                }
                n++;
            }
        }
    }
    if (n == 0) {
        return FALSE;
    }
    pick = rnd() % n;
    if (forCar && straight >= 0 && best > 0.7f && (rnd() & 3) != 0) {
        pick = straight;
    }
    *outSlot = cs[pick], *outWay = cw[pick], *outDir = cd[pick];
    return TRUE;
}

static f32 dist2_mario(f32 x, f32 z) {
    f32 dx = x - gMarioState->pos[0], dz = z - gMarioState->pos[2];
    return dx * dx + dz * dz;
}

/* in the camera's view (roughly: in front of it, within the field of view and a margin) */
static s32 in_view(f32 x, f32 y, f32 z) {
    f32 fx, fy, fz, dx, dy, dz, l, d;

    fx = gLakituState.curFocus[0] - gLakituState.curPos[0];
    fy = gLakituState.curFocus[1] - gLakituState.curPos[1];
    fz = gLakituState.curFocus[2] - gLakituState.curPos[2];
    l = sqrtf(fx * fx + fy * fy + fz * fz);
    if (l < 1.0f) {
        return TRUE;
    }
    dx = x - gLakituState.curPos[0], dy = y - gLakituState.curPos[1], dz = z - gLakituState.curPos[2];
    d = sqrtf(dx * dx + dy * dy + dz * dz);
    if (d < 1.0f) {
        return TRUE;
    }
    return (dx * fx + dy * fy + dz * fz) / (d * l) > 0.6f;
}

/* ------------------------------------------------------------------------------------ people */

/* k where r (0..99) falls in cumulative weights w[n] */
static s32 pick_cum(const u8 *w, s32 n, u32 r) {
    s32 k;
    r %= w[n - 1] ? w[n - 1] : 1;
    for (k = 0; k < n - 1 && r >= w[k]; k++) {
    }
    return k;
}

/* k by weights w[n] (not cumulative) */
static s32 pick_w(const u8 *w, s32 n) {
    s32 k, t = 0;
    u32 r;
    for (k = 0; k < n; k++) {
        t += w[k];
    }
    r = rnd() % (t ? t : 1);
    for (k = 0; k < n - 1; k++) {
        if (r < w[k]) {
            break;
        }
        r -= w[k];
    }
    return k;
}

static void set_col(struct Person *p, s32 part, const u8 *c) {
    p->col[part][0] = c[0], p->col[part][1] = c[1], p->col[part][2] = c[2];
}

#define RND_OF(table) (table)[rnd() % ARRAY_COUNT(table)]

static void set_extra(struct Person *p, const u8 *c) {
    p->extra[0] = c[0], p->extra[1] = c[1], p->extra[2] = c[2];
}

/* the immune looks (an adult man in Jerusalem or New York now and then, a woman in the Gulf): TRUE when the place's
   dress is decided here (dressed or not) */
static s32 immune_looks(struct Person *p) {
    static const u8 sSuit[3] = { 24, 24, 28 }, sShirt[3] = { 242, 242, 238 }, sBlack[3] = { 16, 16, 18 },
                    sAbayas[3][3] = { { 22, 20, 24 }, { 28, 26, 30 }, { 20, 21, 27 } };
    s32 man = p->voice < 2;
    const u8 *c;

    if (sGarbRegion == GR_GULF) {
        if (man) {
            return FALSE;  // (the thobe, by the place's share)
        }
        if ((rnd() % 100) >= IMMUNE_ABAYA) {
            return TRUE;
        }
        c = RND_OF(sAbayas);
        p->garb = GARB_ABAYA;
        p->outfit = OUT_ROBE;
        set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, c), set_col(p, LC_OVER, c);
        set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c), set_col(p, LC_HAIR, c);
        set_col(p, LC_SHOE, sBlack);
        p->hair = LIFE_HAIR_NIQAB;
    } else if (sGarbRegion == GR_ISRAEL || sGarbRegion == GR_NYC) {
        const u8 *skin;
        if (!man || (rnd() % 1000) >= (sGarbRegion == GR_ISRAEL ? IMMUNE_MEN_ISRAEL : IMMUNE_MEN_NYC)) {
            return TRUE;
        }
        p->garb = (rnd() % 100) < IMMUNE_KIPPA ? GARB_KIPPA : GARB_BLACKHAT;
        p->outfit = OUT_COAT;
        set_col(p, LC_TOP, sSuit), set_col(p, LC_SLEEVE, sSuit), set_col(p, LC_FORE, sSuit), set_col(p, LC_OVER, sSuit);
        set_col(p, LC_THIGH, sSuit), set_col(p, LC_SHIN, sSuit);
        set_col(p, LC_SHOE, sBlack);
        skin = sLifeSkins[pick_cum(sLifeFolkSkin[FOLK_LEVANT], 10, rnd() % 100)];
        set_col(p, LC_SKIN, skin);
        if (!p->elder) {
            set_col(p, LC_HAIR, sLifeHairs[pick_cum(sLifeFolkHair[FOLK_LEVANT], 6, rnd() % sLifeFolkHair[FOLK_LEVANT][5])]);
        }
        p->hair = LIFE_HAIR_SHORT;
        set_extra(p, sShirt);  // (the shirt's V; the beard and the locks are the hair's colour, the hat black)
    } else {
        return FALSE;
    }
    p->immune = TRUE;
    if (p->garb != GARB_ABAYA || (p->acc != LIFE_ACC_HANDBAG && p->acc != LIFE_ACC_SHOPPING)) {
        p->acc = LIFE_ACC_NONE;
    }
    return TRUE;
}

/* regional dress over the ordinary look (an adult now and then, by the place's share): what they wear, its colours,
   the hair or headwear that goes with it, the voice */
static void garb_looks(struct Person *p, const u8 *skin) {
    static const u8 sBlouse[3] = { 244, 242, 236 }, sPyjama[3] = { 240, 236, 224 }, sZori[2][3] = { { 236, 226, 200 }, { 60, 42, 30 } };
    s32 r = rnd() % 100, fem = r < 50;
    const u8 *c, *t;

    p->garb = GARB_NONE;
    p->immune = FALSE;
    if (p->kid || sGarbRegion == GR_NONE || immune_looks(p) || sGarbRegion >= GR_COUNT
        || (rnd() % 100) >= sGarbShare[sGarbRegion]) {
        return;
    }
    switch (sGarbRegion) {
        case GR_JAPAN:
            p->garb = GARB_KIMONO;
            fem = r < 62;
            break;
        case GR_ALPINE:
            p->garb = fem ? GARB_DIRNDL : GARB_LEDERHOSEN;
            break;
        case GR_GULF:
            p->garb = GARB_THOBE, fem = FALSE;
            break;
        case GR_SASIA:
            fem = r < 55;
            p->garb = fem ? GARB_SARI : GARB_KURTA;
            break;
        case GR_KURTA:
            p->garb = GARB_KURTA;
            break;
        case GR_AFRICA:
            p->garb = fem ? GARB_WRAPPER : GARB_WAX;
            break;
        case GR_SCOTLAND:
            p->garb = GARB_KILT, fem = FALSE;
            break;
        case GR_FEDERAL:
        case GR_WHITEHOUSE:
            // (FBI mostly at the Capitol and the Federal Triangle, the Secret Service at the White House)
            p->garb = (rnd() % 100) < (sGarbRegion == GR_FEDERAL ? 72 : 28) ? GARB_FBI : GARB_SECRET;
            fem = r < 22;
            break;
    }
    if (p->acc == LIFE_ACC_BACKPACK || p->acc == LIFE_ACC_SHOULDERBAG) {
        p->acc = LIFE_ACC_NONE;
    }
    p->voice = (fem ? 2 : 0) + (rnd() & 1);
    switch (p->garb) {
        case GARB_KIMONO:
            c = fem ? RND_OF(sLifeKimonosW) : RND_OF(sLifeKimonosM);
            do {
                t = RND_OF(sLifeObis);
            } while (t[0] == c[0] && t[1] == c[1]);
            p->outfit = OUT_ROBE;
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, c), set_col(p, LC_OVER, c);
            set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c);
            set_col(p, LC_SHOE, sZori[rnd() & 1]);
            set_extra(p, fem ? t : RND_OF(sLifeKimonosM));
            if (!p->elder) {
                p->hair = fem ? LIFE_HAIR_BUN : LIFE_HAIR_SHORT;
            }
            break;
        case GARB_LEDERHOSEN:
            c = RND_OF(sLifeLeders);
            t = RND_OF(sLifeShirtsAlp);
            p->outfit = OUT_SHORTS;
            set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, RND_OF(sLifeSocks));
            set_col(p, LC_TOP, t), set_col(p, LC_SLEEVE, t), set_col(p, LC_FORE, (rnd() & 1) ? t : skin), set_col(p, LC_OVER, t);
            set_col(p, LC_SHOE, RND_OF(sLifeLeders));
            set_extra(p, c);
            if ((rnd() % 100) < 60) {
                p->hair = LIFE_HAIR_TYROL;
                set_col(p, LC_HAIR, RND_OF(sLifeFelts));
            } else if (p->hair != LIFE_HAIR_BUZZ && !p->elder) {
                p->hair = LIFE_HAIR_SHORT;
            }
            break;
        case GARB_DIRNDL:
            c = RND_OF(sLifeBodices);
            p->outfit = OUT_BELL;
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, sBlouse), set_col(p, LC_FORE, skin);
            set_col(p, LC_OVER, (rnd() & 1) ? c : RND_OF(sLifeBodices));
            set_col(p, LC_THIGH, (rnd() % 3) ? skin : sBlouse), set_col(p, LC_SHIN, p->col[LC_THIGH]);
            set_col(p, LC_SHOE, sLifeShoes[0]);
            set_extra(p, RND_OF(sLifeAprons));
            if (!p->elder) {
                p->hair = (rnd() & 1) ? LIFE_HAIR_BUN : (rnd() & 1) ? LIFE_HAIR_LONG : LIFE_HAIR_PONYTAIL;
            }
            break;
        case GARB_THOBE:
            c = RND_OF(sLifeThobes);
            p->outfit = OUT_ROBE;
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, c), set_col(p, LC_OVER, c);
            set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c);
            set_col(p, LC_SHOE, (rnd() & 1) ? sLifeShoes[1] : sLifeShoes[0]);
            p->hair = LIFE_HAIR_GHUTRA;
            set_col(p, LC_HAIR, RND_OF(sLifeGhutras));
            break;
        case GARB_SARI:
            c = RND_OF(sLifeSaris);
            t = (rnd() & 1) ? c : RND_OF(sLifeSaris);
            p->outfit = OUT_ROBE;
            set_col(p, LC_OVER, c), set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c);
            set_col(p, LC_TOP, t), set_col(p, LC_SLEEVE, t), set_col(p, LC_FORE, skin);
            set_col(p, LC_SHOE, sLifeShoes[2]);
            set_extra(p, c);
            if (!p->elder) {
                p->hair = (rnd() & 1) ? LIFE_HAIR_BUN : (rnd() & 1) ? LIFE_HAIR_LONG : LIFE_HAIR_PONYTAIL;
            }
            break;
        case GARB_KURTA:
            c = fem ? RND_OF(sLifeSaris) : RND_OF(sLifeKurtas);
            p->outfit = OUT_COAT;
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, c), set_col(p, LC_OVER, c);
            t = fem ? c : sPyjama;
            set_col(p, LC_THIGH, t), set_col(p, LC_SHIN, t);
            set_col(p, LC_SHOE, sLifeShoes[1 + (rnd() & 1)]);
            if (!p->elder) {
                p->hair = fem ? ((rnd() & 1) ? LIFE_HAIR_LONG : LIFE_HAIR_PONYTAIL) : ((rnd() & 1) ? LIFE_HAIR_SHORT : LIFE_HAIR_BUZZ);
            }
            break;
        case GARB_WAX:
            c = RND_OF(sLifeWax);
            p->outfit = (rnd() & 1) ? OUT_TEE : OUT_LONG;
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, p->outfit == OUT_LONG ? c : skin), set_col(p, LC_OVER, c);
            if ((rnd() % 100) < 40) {
                set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c);  // (a matching suit)
            }
            if (p->hair != LIFE_HAIR_BUZZ && p->hair != LIFE_HAIR_HAT && !p->elder) {
                p->hair = (rnd() & 1) ? LIFE_HAIR_BUZZ : LIFE_HAIR_SHORT;
            }
            break;
        case GARB_WRAPPER:
            c = RND_OF(sLifeWax);
            t = (rnd() % 100) < 60 ? c : RND_OF(sLifeWax);
            p->outfit = OUT_ROBE;
            set_col(p, LC_OVER, c), set_col(p, LC_THIGH, c), set_col(p, LC_SHIN, c);
            set_col(p, LC_TOP, t), set_col(p, LC_SLEEVE, t), set_col(p, LC_FORE, skin);
            set_col(p, LC_SHOE, sLifeShoes[(rnd() & 1) ? 0 : 2]);
            if ((rnd() % 100) < 70) {
                p->hair = LIFE_HAIR_GELE;
                set_col(p, LC_HAIR, (rnd() % 100) < 70 ? c : RND_OF(sLifeWax));
            } else if (!p->elder) {
                p->hair = (rnd() & 1) ? LIFE_HAIR_CURLY : LIFE_HAIR_BUN;
            }
            break;
        case GARB_KILT:
            c = RND_OF(sLifeTartans);
            t = (rnd() & 1) ? sBlouse : sLifeJackets[rnd() % 2];
            p->outfit = OUT_SKIRT;
            set_col(p, LC_OVER, c);
            set_col(p, LC_TOP, t), set_col(p, LC_SLEEVE, t), set_col(p, LC_FORE, t);
            set_col(p, LC_THIGH, skin), set_col(p, LC_SHIN, RND_OF(sLifeSocks));
            set_col(p, LC_SHOE, sLifeShoes[0]);
            set_extra(p, RND_OF(sLifeSporrans));
            if (p->hair != LIFE_HAIR_BUZZ && !p->elder) {
                p->hair = LIFE_HAIR_SHORT;
            }
            break;
        case GARB_FBI: {
            static const u8 sNavy[3] = { 26, 32, 58 }, sSlacks[3] = { 34, 34, 40 }, sBlack[3] = { 22, 20, 20 },
                            sFbiYellow[3] = { 250, 206, 30 };
            p->outfit = OUT_LONG;
            set_col(p, LC_TOP, sNavy), set_col(p, LC_SLEEVE, sNavy), set_col(p, LC_FORE, sNavy), set_col(p, LC_OVER, sNavy);
            set_col(p, LC_THIGH, sSlacks), set_col(p, LC_SHIN, sSlacks);
            set_col(p, LC_SHOE, sBlack);
            set_extra(p, sFbiYellow);
            p->acc = LIFE_ACC_NONE;
            // (some in the navy cap; no buzz cut: the skin shows through its thin shell at a distance)
            p->hair = fem ? LIFE_HAIR_PONYTAIL : (rnd() % 100) < 40 ? LIFE_HAIR_HAT : LIFE_HAIR_SHORT;
            set_col(p, LC_HAIR, sNavy);
            break;
        }
        case GARB_SECRET: {
            static const u8 sSuit[3] = { 20, 20, 24 }, sBlack[3] = { 14, 14, 14 },
                            sTie[3] = { 30, 30, 40 };
            p->outfit = OUT_LONG;
            // (the jacket over the torso: the white shirt shows in its V, draw_person)
            set_col(p, LC_TOP, sSuit), set_col(p, LC_SLEEVE, sSuit), set_col(p, LC_FORE, sSuit), set_col(p, LC_OVER, sSuit);
            set_col(p, LC_THIGH, sSuit), set_col(p, LC_SHIN, sSuit);
            set_col(p, LC_SHOE, sBlack);
            set_extra(p, sTie);
            p->acc = LIFE_ACC_NONE;
            p->hair = fem ? LIFE_HAIR_BUN : LIFE_HAIR_SHORT;
            break;
        }
    }
    if (IS_AGENT(p)) {
        static const u8 sDarkHair[3] = { 30, 24, 20 };
        p->elder = FALSE;
        if (p->hair != LIFE_HAIR_HAT) {
            set_col(p, LC_HAIR, sDarkHair);
        }
        p->hp = 3;
    }
}

/* a person's look: the region's skin and hair, the climate's clothes, a kid or an elder now and then, something
   carried (life_model.py makes the palettes) */
static void person_looks(struct Person *p) {
    const u8 *skin, *hairc, *top, *bottom;
    s32 legsBare;

    p->kid = (rnd() % 9) == 0;
    p->elder = !p->kid && (rnd() % 7) == 0;
    skin = sLifeSkins[pick_cum(sLifeFolkSkin[sFolk], 10, rnd() % 100)];
    if (p->elder) {
        hairc = sLifeHairs[6 + ((rnd() % 5) < 2)];
    } else {
        hairc = sLifeHairs[pick_cum(sLifeFolkHair[sFolk], 6, rnd() % sLifeFolkHair[sFolk][5])];
    }
    p->outfit = pick_w(sOutfitW[sWarmth], OUT_COUNT);
    if (p->kid && p->outfit == OUT_COAT && sWarmth != 2) {
        p->outfit = OUT_TEE;
    }
    p->hair = pick_w((p->outfit == OUT_DRESS || p->outfit == OUT_SKIRT) ? sHairSkirtW : sHairOtherW, LIFE_HAIRS);
    // the voice: a woman's with a dress or a skirt, mostly with long hair, a bun or a ponytail; else a man's
    {
        s32 fem = p->outfit == OUT_DRESS || p->outfit == OUT_SKIRT
                  || ((p->hair == LIFE_HAIR_LONG || p->hair == LIFE_HAIR_BUN || p->hair == LIFE_HAIR_PONYTAIL) && (rnd() % 5) != 0);
        p->voice = (fem ? 2 : 0) + (rnd() & 1);
        p->said = 0;
    }
    if (p->elder && p->hair == LIFE_HAIR_CURLY) {
        p->hair = LIFE_HAIR_SHORT;
    }
    top = RND_OF(sLifeTops);
    bottom = RND_OF(sLifeBottoms);
    set_col(p, LC_THIGH, bottom);
    set_col(p, LC_SHIN, bottom);
    set_col(p, LC_TOP, top);
    set_col(p, LC_SLEEVE, top);
    set_col(p, LC_FORE, skin);
    set_col(p, LC_SKIN, skin);
    set_col(p, LC_HAIR, p->hair == LIFE_HAIR_HAT ? ((rnd() & 1) ? RND_OF(sLifeCoats) : RND_OF(sLifeJackets)) : hairc);
    set_col(p, LC_SHOE, RND_OF(sLifeShoes));
    set_col(p, LC_OVER, top);
    switch (p->outfit) {
        case OUT_LONG:
            if (rnd() & 1) {
                set_col(p, LC_FORE, top); // (a sweater)
            } else {
                const u8 *j = RND_OF(sLifeJackets);
                set_col(p, LC_TOP, j), set_col(p, LC_SLEEVE, j), set_col(p, LC_FORE, j);
            }
            break;
        case OUT_COAT: {
            const u8 *c = RND_OF(sLifeCoats);
            set_col(p, LC_TOP, c), set_col(p, LC_SLEEVE, c), set_col(p, LC_FORE, c), set_col(p, LC_OVER, c);
            break;
        }
        case OUT_DRESS:
        case OUT_SKIRT:
            if (p->outfit == OUT_SKIRT) {
                set_col(p, LC_OVER, RND_OF(sLifeSkirts));
            }
            legsBare = (rnd() % 100) >= (sWarmth == 2 ? 80u : sWarmth == 1 ? 15u : 35u);
            set_col(p, LC_THIGH, legsBare ? skin : RND_OF(sLifeTights));
            set_col(p, LC_SHIN, p->col[LC_THIGH]);
            break;
        case OUT_SHORTS:
            set_col(p, LC_SHIN, skin);
            break;
    }
    p->acc = pick_w(sAccW[sWarmth], LIFE_ACCS);
    if (p->kid) {
        p->acc = (rnd() % 5) < 2 ? LIFE_ACC_BACKPACK : LIFE_ACC_NONE;
    }
    garb_looks(p, skin);
    set_col(p, LC_ACC, p->acc == LIFE_ACC_UMBRELLA ? RND_OF(sLifeUmbrellas) : RND_OF(sLifeAccCols));
    // heights: adults around 1.0 (two dice: most near the middle), kids 0.58-0.72; build: regular, round or slim
    p->scale = p->kid ? 0.58f + rndf() * 0.14f : 0.9f + (rndf() + rndf()) * 0.1f;
    {
        u32 r = rnd() % 100;
        p->body = p->kid ? LIFE_TORSO_REGULAR : r < 50 ? LIFE_TORSO_REGULAR : r < 78 ? LIFE_TORSO_ROUND : LIFE_TORSO_SLIM;
    }
    p->wide = p->kid ? 1.0f : 0.94f + rndf() * 0.12f;
    p->lod = 2;
    p->hp = IS_AGENT(p) ? AGENT_HP : 3;
}

/* the floor under (x, z) near the height `ref` (a path's or a spot's: the generator's ground). Queried from just
   above it (a kerb or a step up), never from far above: a roof, a terrace or a bridge over the path is not where
   anybody walks. Outside the band: the fallback */
#define FLOOR_UP   80.0f
#define FLOOR_DOWN 200.0f
static f32 floor_at(f32 x, f32 ref, f32 z, f32 fallback) {
    struct Surface *floor;
    f32 fy = find_floor(x, ref + FLOOR_UP, z, &floor);
    if (floor == NULL || fy < ref - FLOOR_DOWN || fy > ref + FLOOR_UP) {
        return fallback;
    }
    return fy;
}

/* someone else within `r` of (x, z) (spawning: nobody appears inside anybody) */
static s32 crowded(f32 x, f32 z, f32 r) {
    s32 k;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        const struct Person *q = &sPeople[k];
        if (q->mode != P_OFF && (q->x - x) * (q->x - x) + (q->z - z) * (q->z - z) < r * r) {
            return TRUE;
        }
    }
    return FALSE;
}

/* a walker on (slot, way): which side, how far out */
static void person_on_way(struct Person *p, s32 slot, s32 way, s32 dir, s32 keepSide) {
    const struct E64Way *W = &sSlots[slot].ways[way];
    s32 travelRight = keepSide;   // (+1: the walker keeps to the right of where it goes)
    f32 jitter;

    p->slot = slot, p->way = way, p->dir = dir;
    jitter = (rndf() - 0.5f) * 2.0f * (f32) W->spread * 8.0f;
    if (W->flags & (WAY_WALK_L | WAY_WALK_R)) {
        s32 sign = travelRight * dir; // (+1: the way's right)
        if (sign == 0) {
            sign = (rnd() & 1) ? 1 : -1;
        }
        if (sign > 0 && !(W->flags & WAY_WALK_R)) {
            sign = -1;
        } else if (sign < 0 && !(W->flags & WAY_WALK_L)) {
            sign = 1;
        }
        p->sideSign = sign;
        p->lat = sign * ((f32) W->side * 8.0f + jitter * 0.5f);
    } else {
        p->sideSign = 0;
        p->lat = jitter;
    }
}

/* the living (the dead lie in their own slots) */
static s32 count_people(void) {
    s32 k, n = 0;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        n += sPeople[k].mode != P_OFF && sPeople[k].mode != P_DEAD;
    }
    return n;
}

static struct Person *free_person(void) {
    s32 k;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        if (sPeople[k].mode == P_OFF) {
            return &sPeople[k];
        }
    }
    return NULL;
}

/* a new walker somewhere on the loaded ways, away from Mario's eyes (anywhere at the start) */
static void spawn_walker(s32 anywhere) {
    struct Person *p = free_person();
    s32 tries, s, w;
    struct WayPts wp;
    f32 x, y, z, d2;

    if (p == NULL) {
        return;
    }
    for (tries = 0; tries < 6; tries++) {
        s = rnd() % sSlotCount;
        if (sSlots[s].i < 0 || sSlots[s].wayCount == 0) {
            continue;
        }
        w = rnd() % sSlots[s].wayCount;
        if (!(sSlots[s].ways[w].flags & WAY_WALK)) {
            continue;
        }
        way_pts(s, w, &wp);
        bzero(p, sizeof(*p));
        p->along = rndf() * wp.len;
        person_on_way(p, s, w, (rnd() & 1) ? 1 : -1, (rnd() & 1) ? 1 : -1);
        way_at(&wp, p->along, p->lat, &x, &y, &z);
        d2 = dist2_mario(x, z);
        if (d2 > PEOPLE_SPAWN_MAX * PEOPLE_SPAWN_MAX) {
            continue;
        }
        if (!anywhere && d2 < PEOPLE_SPAWN_MIN * PEOPLE_SPAWN_MIN && in_view(x, y + 100.0f, z)) {
            continue;
        }
        if (anywhere && d2 < 400.0f * 400.0f) {
            continue;
        }
        if (crowded(x, z, 110.0f)) {
            continue;
        }
        person_looks(p);
        p->x = x, p->z = z;
        p->refY = y;
        p->y = p->gy = floor_at(x, y, z, y);
        p->mode = P_WALK;
        p->speed = (2.6f + rndf() * 2.2f) * p->scale * (p->elder ? 0.72f : p->kid ? 1.15f : 1.0f);
        if (sSlots[s].ways[w].flags & WAY_CALM) {
            p->speed *= 0.8f;
        }
        p->phase = rndf();
        p->yaw = atan2s(wp.uz * p->dir, wp.ux * p->dir);
        p->spot = -1;
        p->timer = 60 + (rnd() % 400);
        return;
    }
}

/* someone sitting on a free bench, or two chatting on a plaza (out of Mario's eyes, or at the start) */
static void spawn_still(s32 anywhere) {
    s32 tries, s, k;

    for (tries = 0; tries < 3; tries++) {
        struct LifeSlot *L;
        struct E64Spot *sp;
        f32 x, z, d2;
        s = rnd() % sSlotCount;
        L = &sSlots[s];
        if (L->i < 0 || L->spotCount == 0) {
            continue;
        }
        k = rnd() % MIN(L->spotCount, 128);
        sp = &L->spots[k];
        if ((sp->kind != SPOT_BENCH && sp->kind != SPOT_CHAT) || (L->spotTaken[k >> 5] & (1u << (k & 31)))) {
            continue;
        }
        x = sp->x + L->dx, z = sp->z + L->dz;
        d2 = dist2_mario(x, z);
        if (d2 > PEOPLE_SPAWN_MAX * PEOPLE_SPAWN_MAX || d2 < 500.0f * 500.0f) {
            continue;
        }
        if (!anywhere && d2 < PEOPLE_SPAWN_MIN * PEOPLE_SPAWN_MIN && in_view(x, sp->y + 100.0f, z)) {
            continue;
        }
        if (crowded(x, z, 160.0f)) {
            continue;
        }
        if (sp->kind == SPOT_BENCH) {
            struct Person *p = free_person();
            s16 yaw = sp->yaw << 8;
            f32 off = (rnd() & 1) ? 32.0f : -32.0f;
            if (p == NULL) {
                return;
            }
            bzero(p, sizeof(*p));
            person_looks(p);
            if (p->kid) {
                p->kid = FALSE;
                p->scale = 0.95f; // (no children alone on benches)
            }
            p->mode = P_SIT;
            p->slot = s;
            p->spot = k;
            p->yaw = yaw;
            // (on the seat's back half: the bench's yaw is where a sitter looks)
            p->x = x + coss(yaw) * off - sins(yaw) * 8.0f;
            p->z = z - sins(yaw) * off - coss(yaw) * 8.0f;
            p->y = sp->y - LIFE_SIT_DROP * p->scale; // (the feet on the ground, the hips at the seat's height)
            p->gy = p->refY = p->y;
            p->pose = LIFE_POSE_SIT;
        } else {
            // two people facing each other, or three in a little ring
            s32 n = 2 + ((rnd() & 3) == 0), m;
            struct Person *ps[3];
            s16 base = rnd();
            f32 r = 52.0f + rndf() * 14.0f;
            for (m = 0; m < n; m++) {
                ps[m] = free_person();
                if (ps[m] == NULL) {
                    while (--m >= 0) {
                        ps[m]->mode = P_OFF;
                    }
                    return;
                }
                ps[m]->mode = P_CHAT; // (taken)
            }
            for (m = 0; m < n; m++) {
                struct Person *p = ps[m];
                s16 a = base + m * (0x10000 / n);
                bzero(p, sizeof(*p));
                person_looks(p);
                p->mode = P_CHAT;
                p->slot = s;
                p->spot = m == 0 ? k : -1;
                p->x = x + sins(a) * r;
                p->z = z + coss(a) * r;
                p->refY = sp->y;
                p->y = p->gy = floor_at(p->x, sp->y, p->z, sp->y);
                p->yaw = a + 0x8000;
                p->timer = rnd() % 90;
                p->pose = LIFE_POSE_STAND;
            }
        }
        L->spotTaken[k >> 5] |= 1u << (k & 31);
        return;
    }
}

static void release_spot(struct Person *p) {
    if (p->spot >= 0 && p->spot < 128 && p->slot < sSlotCount) {
        sSlots[p->slot].spotTaken[p->spot >> 5] &= ~(1u << (p->spot & 31));
    }
    p->spot = -1;
}

static s32 hit_person(struct Person *p, s32 kind, s16 dirYaw, f32 hx, f32 hy, f32 hz);
static f32 sCarHitSpeed;        // (E64_HIT_CAR: the car's speed, units a frame)
#define RUNOVER_KILL 12.0f      // faster than this the car kills (a slower bump knocks down)
#define RUNOVER_MIN  4.0f       // ... slower than this it only nudges (the dodge)
static f32 sPlaneHitSpeed;      // (E64_HIT_PLANE: the jet's speed, units a frame; the blast passes its own)
#define PLANE_KILL   12.0f      // the jet: faster than this it kills (as the car), slower knocks down ...
#define PLANE_MIN    4.0f       // ... slower than this it only pushes them aside (a crawl on the apron)

/* Mario (or his car) close: step aside, a hop when he runs right into them; never in his way for long. Driven at
   them, the car runs them over (Dec 9 2026): they try to jump aside, but a car aimed at someone hits. */
static void person_react(struct Person *p) {
    struct MarioState *m = gMarioState;
    f32 dx = p->x - m->pos[0], dz = p->z - m->pos[2], dy = p->y - m->pos[1];
    f32 d2 = dx * dx + dz * dz, d, threat, speed = ABS(m->forwardVel);
    s32 driving = m->action == ACT_E64_DRIVE;
    s32 inPlane = driving && e64_plane_aboard();   // (the jet: plane_life's hull does the hits, not the car's box)

    if (dy > 260.0f || dy < -200.0f || p->mode == P_DEAD || ((p->mode == P_HURT || p->mode == P_DOWN) && !driving)) {
        return;     // (hurt or down: a car can still run them over, below)
    }
    threat = driving ? 330.0f + speed * 6.0f : (speed > 20.0f ? 170.0f : 95.0f);
    if (d2 > threat * threat) {
        return;
    }
    d = sqrtf(d2);
    if (d < 1.0f) {
        dx = 1.0f, dz = 0.0f, d = 1.0f;
    }
    if (driving && !inPlane && speed > RUNOVER_MIN && !p->kid && !p->immune) {
        // the car's box (car_core.inc.c CAR_HALF_LEN 232 / CAR_HALF_W 106) swept along this frame's travel: under it
        s16 dirYaw = m->forwardVel >= 0.0f ? m->faceAngle[1] : (s16) (m->faceAngle[1] + 0x8000);
        f32 ux = sins(dirYaw), uz = coss(dirYaw);
        f32 fwd = dx * ux + dz * uz, lat = dx * uz - dz * ux, br = 24.0f * p->scale * p->wide;
        if (ABS(lat) < 106.0f + br && fwd > -232.0f && fwd < 232.0f + br + speed) {
            // (thrown along the car's way and a little off the side it was on)
            s16 throwYaw = dirYaw + (lat > 0.0f ? -0x0C00 : 0x0C00);
            sCarHitSpeed = speed;
            if (hit_person(p, E64_HIT_CAR, throwYaw, p->x - ux * br, p->y + 80.0f * p->scale, p->z - uz * br)) {
                set_camera_shake_from_hit(speed > RUNOVER_KILL ? SHAKE_MED_DAMAGE : SHAKE_SMALL_DAMAGE);
                // (the thud, the crunch, the fall: hit_person's e64_sound_ped)
                m->forwardVel *= 0.9f;   // (a thud: the car loses a little)
            }
            return;
        }
    }
    if (p->mode == P_HURT || p->mode == P_DOWN || p->mode == P_FIGHT) {
        return;     // (an agent fighting keeps its own distance: update_fight)
    }
    if (p->mode == P_SIT) {
        // (sitters stay put: a car never reaches a bench; Mario just gets a wave)
        return;
    }
    if (p->mode != P_DODGE && p->mode != P_FLEE) {
        gE64Life.dodges++;
        p->back = p->mode;
        p->mode = P_DODGE;
        p->timer = 26;
        if (driving || speed > 20.0f || d < 70.0f) {
            p->hopVel = 9.0f; // (startled: a hop with the arms up)
            p->holdPose = 22;
        }
    }
    {
        // away from Mario, sideways to where he is going if he is coming at them
        // (from a car only a desperate jump: 9 a frame -- someone dead ahead cannot clear it, someone beside it can;
        //  22 before Dec 9 2026 took everyone out of its way)
        f32 ax = dx / d, az = dz / d, push = 9.0f;
        f32 mx = sins(m->faceAngle[1]), mz = coss(m->faceAngle[1]);
        if (driving || speed > 8.0f) {
            f32 side = ax * mz - az * mx;
            f32 sx = side >= 0.0f ? mz : -mz, sz = side >= 0.0f ? -mx : mx;
            ax = ax * 0.5f + sx * 0.8f, az = az * 0.5f + sz * 0.8f;
        }
        p->offX += ax * push, p->offZ += az * push;
        p->yaw = approach_s16_symmetric(p->yaw, atan2s(-dz, -dx), 0x1800); // (they look at him)
    }
    // (Mario standing in them: a soft nudge out, never through a wall: his own step resolves those)
    if (!driving && d < 58.0f && p->hop <= 0.0f) {
        f32 k = (58.0f - d) * 0.35f;
        m->pos[0] -= dx / d * k, m->pos[2] -= dz / d * k;
    }
}

static void person_walk(struct Person *p) {
    struct WayPts wp;
    f32 tx, ty, tz, mx, mz, ml;

    way_pts(p->slot, p->way, &wp);
    p->along += p->speed * p->dir;
    if (p->along < 0.0f || p->along > wp.len) {
        // the end of this way: on to a joined one, or back
        f32 ex = p->dir > 0 ? wp.x1 : wp.x0, ez = p->dir > 0 ? wp.z1 : wp.z0;
        s32 ns, nw, nd, travelRight = p->sideSign * p->dir;
        if (next_way(p->slot, p->way, ex, ez, WAY_WALK, FALSE, &ns, &nw, &nd, wp.ux * p->dir, wp.uz * p->dir)) {
            person_on_way(p, ns, nw, nd, travelRight != 0 ? travelRight : ((rnd() & 1) ? 1 : -1));
            way_pts(ns, nw, &wp);
            p->along = nd > 0 ? 0.0f : wp.len;
        } else {
            // (a dead end: a look round, then back)
            p->dir = -p->dir;
            p->lat = -p->lat;
            p->sideSign = -p->sideSign;
            p->along = CLAMP(p->along, 0.0f, wp.len);
            p->mode = P_STAND;
            p->timer = 30 + rnd() % 60;
            return;
        }
    }
    way_at(&wp, p->along, p->lat, &tx, &ty, &tz);
    // ease towards the path point (corners and side changes round off)
    mx = (tx - p->x) * 0.2f, mz = (tz - p->z) * 0.2f;
    ml = sqrtf(mx * mx + mz * mz);
    if (ml > p->speed * 1.6f) {
        mx *= p->speed * 1.6f / ml, mz *= p->speed * 1.6f / ml;
    }
    p->x += mx, p->z += mz;
    if (ml > 0.3f) {
        p->yaw = approach_s16_symmetric(p->yaw, atan2s(mz, mx), 0x500);
    }
    p->phase += p->speed / (130.0f * p->scale);
    if (p->phase >= 1.0f) {
        p->phase -= 1.0f;
    }
    p->pose = (s32) (p->phase * (f32) LIFE_WALK_FRAMES);
    if (p->pose >= LIFE_WALK_FRAMES) {
        p->pose = 0;
    }
    // (now and then, in calm places, a stop to look round)
    if (--p->timer <= 0) {
        p->timer = 200 + rnd() % 500;
        if ((sSlots[p->slot].ways[p->way].flags & WAY_CALM) || (rnd() & 3) == 0) {
            p->mode = P_STAND;
            p->timer = 40 + rnd() % 90;
        }
    }
    p->refY = ty; // (the ground itself comes from the floor near it: update_person)
}

/* ------------------------------------------------------------------------------------ hits: hurt, run, dead */

#define BODY_FADE    40        // frames a body takes to fade out (the oldest, when there are too many)
#define BODY_FALL    11        // frames the fall takes (then a little bounce)
#define POOL_GROW    150       // frames the pool takes to spread
#define FLEE_KILL    1700.0f   // people within this of a killing run
#define FLEE_HIT     1300.0f   // ... of a hit
#define FLEE_SHOT    1500.0f   // ... of a gunshot (hit or not)
#define FLEE_SWING   420.0f    // ... of a sword swung at nobody
#define BODY_R       24.0f     // a body's radius (x scale x wide) for the hits ...
#define BODY_Y0      22.0f     // ... from this height ...
#define BODY_Y1      142.0f    // ... to this (x scale): the head's top

static f32 sBloodSize = 1.0f;   // (the jet's hits: bigger drops)

/* a burst of chunky blood drops at (x, y, z), thrown along yaw */
static void blood_burst(f32 x, f32 y, f32 z, s16 yaw, s32 n, f32 force) {
    s32 k, i;
    struct Surface *floor;
    f32 fy = find_floor(x, y + 60.0f, z, &floor);

    if (floor == NULL) {
        fy = y - 150.0f;
    }
    for (i = 0; i < n; i++) {
        struct Blood *b = NULL;
        s16 a = yaw + (s16) ((rnd() & 0x3FFF) - 0x2000);
        f32 f = force * (0.35f + 0.65f * rndf());
        for (k = 0; k < LIFE_MAX_BLOOD; k++) {
            if (!sBlood[k].on) {
                b = &sBlood[k];
                break;
            }
            if (b == NULL || sBlood[k].t > b->t) {
                b = &sBlood[k];   // (all in use: the oldest goes)
            }
        }
        b->on = TRUE, b->landed = FALSE, b->t = 0;
        b->x = x, b->y = y, b->z = z;
        b->vx = sins(a) * f + (rndf() - 0.5f) * 3.0f;
        b->vz = coss(a) * f + (rndf() - 0.5f) * 3.0f;
        b->vy = 3.0f + rndf() * 7.0f;
        b->fy = fy;
        b->size = (0.8f + rndf() * 0.8f) * sBloodSize;
    }
}

static void update_blood(void) {
    s32 k, n = 0;
    for (k = 0; k < LIFE_MAX_BLOOD; k++) {
        struct Blood *b = &sBlood[k];
        if (!b->on) {
            continue;
        }
        n++;
        b->t++;
        if (!b->landed) {
            b->vy -= 1.6f;
            b->x += b->vx, b->y += b->vy, b->z += b->vz;
            if (b->y <= b->fy + 1.0f) {
                b->y = b->fy + 1.0f;
                b->landed = TRUE;
                b->t = 0;
            } else if (b->t > 60) {
                b->on = FALSE;
            }
        } else if (b->t > 24) {
            b->on = FALSE;   // (a splash on the ground a moment, then gone: the pool stays)
        }
    }
    gE64Life.blood = n;
}

/* the nearest walking way to p (sitters, chatters: to run along), within 1500; FALSE if none */
static s32 attach_nearest_way(struct Person *p) {
    s32 s, w, bs = -1, bw = 0;
    f32 best = 1500.0f * 1500.0f, bt = 0.0f;
    struct WayPts wp;

    for (s = 0; s < sSlotCount; s++) {
        if (sSlots[s].i < 0) {
            continue;
        }
        for (w = 0; w < sSlots[s].wayCount; w++) {
            f32 t, dx, dz, d2;
            if (!(sSlots[s].ways[w].flags & WAY_WALK)) {
                continue;
            }
            way_pts(s, w, &wp);
            t = (p->x - wp.x0) * wp.ux + (p->z - wp.z0) * wp.uz;
            t = CLAMP(t, 0.0f, wp.len);
            dx = wp.x0 + wp.ux * t - p->x, dz = wp.z0 + wp.uz * t - p->z;
            d2 = dx * dx + dz * dz;
            if (d2 < best) {
                best = d2, bs = s, bw = w, bt = t;
            }
        }
    }
    if (bs < 0) {
        return FALSE;
    }
    p->slot = bs, p->way = bw, p->along = bt;
    p->lat = 0.0f, p->sideSign = 0;
    p->dir = 1;
    return TRUE;
}

/* p runs away from (ix, iz): along its way (a sidewalk keeps them out of the walls), the arms up at first */
static void start_fight(struct Person *p);
static void start_flee(struct Person *p, f32 ix, f32 iz) {
    s32 was = p->mode == P_DODGE ? p->back : p->mode;

    if (IS_AGENT(p)) {
        start_fight(p);     // (an agent does not run: it comes for Mario)
        return;
    }

    if (p->mode == P_FLEE) {
        if (p->fleeT < 120) {
            // (running a while already: a new fright -- another blow, a kill -- throws the arms up again, and they
            // may scream again)
            p->said &= ~SAID_SCREAM;
            p->holdPose = MAX(p->holdPose, 12);
        }
        p->fleeT = MAX(p->fleeT, 120);
        return;
    }
    if (p->mode == P_SIT) {
        p->refY = p->y + LIFE_SIT_DROP * p->scale;   // (off the bench: the ground)
        p->gy = p->refY;
    }
    release_spot(p);
    if (was == P_SIT || was == P_CHAT || p->noWay) {
        p->noWay = !attach_nearest_way(p);
    }
    if (!p->noWay) {
        struct WayPts wp;
        way_pts(p->slot, p->way, &wp);
        p->dir = (wp.ux * (p->x - ix) + wp.uz * (p->z - iz)) >= 0.0f ? 1 : -1;
    } else {
        p->yaw = atan2s(p->z - iz, p->x - ix);
        p->refY = p->gy;
    }
    if (p->walkSpeed == 0.0f) {
        p->walkSpeed = p->speed;
    }
    p->speed = (8.5f + rndf() * 3.0f) * p->scale * (p->elder ? 0.7f : 1.0f);
    p->mode = P_FLEE;
    p->said &= ~SAID_SCREAM;   // (a new fright: they may scream again)
    p->fleeT = 170 + rnd() % 110;
    p->timer = 30000;
    p->holdPose = 18 + rnd() % 14;   // (a scream with the arms up, then the run)
    p->hopVel = 5.0f;
}

/* everybody living within r of (x, z) runs (children too) */
static void panic(f32 x, f32 z, f32 r) {
    s32 k;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 dx = p->x - x, dz = p->z - z;
        if (p->mode == P_OFF || p->mode == P_DEAD || p->mode == P_HURT || p->mode == P_DOWN || dx * dx + dz * dz > r * r) {
            continue;
        }
        start_flee(p, x, z);
    }
}

/* too many bodies: the oldest (not yet fading) fades out */
static void body_budget(void) {
    s32 k, n = 0;
    struct Person *old = NULL;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        if (p->mode == P_DEAD && p->fade == 0) {
            n++;
            if (old == NULL || p->deadT > old->deadT) {
                old = p;
            }
        }
    }
    if (n > LIFE_MAX_BODIES && old != NULL) {
        old->fade = 1;
    }
}

static void kill_person(struct Person *p, s16 dirYaw, f32 push) {
    p->mode = P_DEAD;
    p->deadT = 0;
    p->fade = 0;
    p->fleeT = 0;
    // facing the blow, falling back along it (the head where the hit pushed)
    p->yaw = dirYaw + 0x8000 + (s16) ((rnd() & 0x1FFF) - 0x1000);
    p->pose = (rnd() & 1) ? LIFE_POSE_LIE0 : LIFE_POSE_LIE1;
    p->kbX = sins(dirYaw) * push * 1.2f, p->kbZ = coss(dirYaw) * push * 1.2f;
    p->hop = 0.0f, p->hopVel = 0.0f, p->holdPose = 0;
    p->offX = p->offZ = 0.0f;
    p->poolS = 0.0f;
    p->lieTilt = 0x4000;
    p->flung = 0;
    gE64Life.kills++;
    body_budget();
}

/* Mario's blow being tested now (hits_this_frame: BLOW_* -- the weapons' and the tests' calls are BLOW_NONE) */
enum { BLOW_NONE = -1, BLOW_JAB = E64_BLOW_JAB, BLOW_HOOK = E64_BLOW_HOOK, BLOW_KICK = E64_BLOW_KICK, BLOW_SLAM };
static s32 sBlow = BLOW_NONE;
static f32 sBlowAt[3];          // where the last blow met a body (the impact's burst)
static s32 sBlowHits;           // bodies that blow hit

#define DOWN_LIE   36           // knocked down: frames from the blow to getting up (the fall is BODY_FALL of them)
#define DOWN_RISE  12           // ... getting up
#define DOWN_DAZE  24           // ... standing dazed, a hand at the head; then they run

/* their voice: a cry (E64_CRY_*) where they are; kids (and the immune) have no voice of ours */
static s32 person_cry(struct Person *p, s32 cry) {
    if (p->kid || p->immune) {
        return FALSE;
    }
    if (e64_sound_cry(p->voice, cry, &p->x)) {
        gE64Life.cries++;
        return TRUE;
    }
    return FALSE;
}

/* knocked off their feet: backwards along the blow (the dead's fall), up again after a second, a hand to the head, then
   they run */
static void knock_down(struct Person *p, s16 dirYaw, f32 push) {
    if (p->mode != P_DOWN) {
        p->yaw = dirYaw + 0x8000 + (s16) ((rnd() & 0xFFF) - 0x800);
        p->pose = (rnd() & 1) ? LIFE_POSE_LIE0 : LIFE_POSE_LIE1;
        p->deadT = 0;
        p->lieTilt = 0x4000;
    } else {
        p->deadT = MIN(p->deadT, BODY_FALL);   // (struck again on the ground: they stay down)
    }
    p->mode = P_DOWN;
    p->kbX = sins(dirYaw) * push, p->kbZ = coss(dirYaw) * push;
    p->hop = 0.0f, p->hopVel = 0.0f, p->holdPose = 0;
    p->offX = p->offZ = 0.0f;
    p->flung = 0;
    gE64Life.knockdowns++;
}

/* one hit on p at (hx, hy, hz); TRUE if it landed */
/* ------------------------------------------------------------------------------------ the agents fight back */
/* FBI and Secret Service agents (IS_AGENT: Washington's government district, garb_looks) do not run from Mario: a blow,
   a kill or a shot near them (or on them) and they come for him (P_FIGHT). They keep a ring round him and take turns:
   at most FIGHT_STRIKERS close in at once, each winds up its baton over FIGHT_WIND frames (the telegraph: Mario can
   step out of reach or strike first, a hit on it breaks the swing), then swings: in reach and in front of it, Mario
   loses a wedge and is thrown back, blinking for FIGHT_INVINC frames (no strike starts on him while he blinks). They
   die as everyone does (hit_person). life.md "FBI and Secret Service". */
#define FIGHT_ALERT     2200.0f  // agents within this of a blow (or of Mario) take up the fight
#define FIGHT_LOSE      3400.0f  // ... and give it up beyond this from him
#define FIGHT_RING      310.0f   // circlers keep about this far from Mario
#define FIGHT_RING_CAR  900.0f   // ... from him in a car or the jet (no strikes then)
#define FIGHT_CLOSE     92.0f    // a striker stops this far (+ Mario's speed) and winds up
#define FIGHT_REACH     165.0f   // the baton's reach with the step into the swing (body to body)
#define FIGHT_WIND_AT   180.0f   // a striker this near Mario raises the baton
#define FIGHT_ARC       0x2400   // ... and its arc either side of the agent's facing
#define FIGHT_WIND      24       // the wind-up (frames): the telegraph
#define FIGHT_SWING     10       // the swing and its follow-through
#define FIGHT_STRIKERS  2        // at most this many close in / wind up / strike at once
#define FIGHT_GAP       22       // frames between two strikers setting off
#define FIGHT_INVINC    60       // Mario's blinking after a hit (no strike begins on him meanwhile)
#define FIGHT_NEAR      240.0f   // Mario this near a circler: it winds up at once (when a striker's turn is free)
enum FightRoles { FR_CIRCLE, FR_CLOSE, FR_WIND, FR_SWING, FR_BACK, FR_BLOCK };
static s16 sFightGap;            // frames before the next striker may set off
static s32 sStrikers;            // closing in, winding up or striking (this frame)

static s32 mario_fightable(void) {
    struct MarioState *m = gMarioState;
    return m->action != ACT_E64_DRIVE && m->health > 0xFF && sCurrPlayMode == 0;
}

static void start_fight(struct Person *p) {
    struct MarioState *m = gMarioState;
    if (p->mode == P_FIGHT || p->mode == P_OFF || p->mode == P_DEAD || p->mode == P_DOWN || p->mode == P_HURT) {
        return;
    }
    if (p->mode == P_SIT) {
        p->refY = p->y + LIFE_SIT_DROP * p->scale;   // (off the bench: the ground)
        p->gy = p->refY;
    }
    release_spot(p);
    if (p->walkSpeed == 0.0f) {
        p->walkSpeed = p->speed;
    }
    p->mode = P_FIGHT;
    p->noWay = TRUE;            // (loose: walls stop them; a way again when it is over)
    p->refY = p->gy;
    p->fightRole = FR_CIRCLE;
    p->fightT = 0;
    p->fightArm = 0;
    p->fightCool = 8 + rnd() % 30;
    p->circleYaw = atan2s(p->z - m->pos[2], p->x - m->pos[0]);
    p->holdPose = 0;
    p->hopVel = 4.0f;           // (a start: then they turn to him)
    if (p->hp < AGENT_HP && dist2_mario(p->x, p->z) < 320.0f * 320.0f) {
        p->fightCool = 0;       // (struck and he is still there: it hits back when a turn is free)
    }
    gE64Life.fightStarts++;
}

/* a blow, a kill or a shot at (x, z): the agents near it (or near Mario) come for him */
static void alert_agents(f32 x, f32 z) {
    struct MarioState *m = gMarioState;
    s32 k;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 dx = p->x - x, dz = p->z - z, ex = p->x - m->pos[0], ez = p->z - m->pos[2];
        if (!IS_AGENT(p) || p->mode == P_FIGHT || p->mode == P_OFF || p->mode == P_DEAD) {
            continue;
        }
        if (dx * dx + dz * dz < FIGHT_ALERT * FIGHT_ALERT || ex * ex + ez * ez < FIGHT_ALERT * FIGHT_ALERT) {
            start_fight(p);
        }
    }
}

/* an agent ready for him (circling, closing in, backing off; facing him) parries a katana cut or a punch with its
   baton most of the time: a clash, a step back, and it hits back. Its wind-up and swing leave it open (the telegraph
   is the opening), and a shot, a car or the jet always gets through */
#define FIGHT_BLOCK     72       // percent of the cuts / punches parried when ready
#define FIGHT_BLOCK_T   9        // frames the parry holds the baton up
static s32 agent_blocks(struct Person *p, s32 kind) {
    struct MarioState *m = gMarioState;
    s16 off;
    if (!IS_AGENT(p) || p->mode != P_FIGHT || (kind != E64_HIT_KATANA && kind != E64_HIT_PUNCH)
        || p->fightRole == FR_WIND || p->fightRole == FR_SWING || p->fightRole == FR_BLOCK) {
        return FALSE;
    }
    off = (s16) (atan2s(m->pos[2] - p->z, m->pos[0] - p->x) - p->yaw);
    if (ABS(off) > 0x3000 || (s32) (rnd() % 100) >= FIGHT_BLOCK) {
        return FALSE;
    }
    if (p->fightRole == FR_CLOSE) {
        sStrikers--;
    }
    p->fightRole = FR_BLOCK, p->fightT = 0, p->fightArm = 1;
    p->hitCool = 8;
    p->kbX = -sins(p->yaw) * 9.0f, p->kbZ = -coss(p->yaw) * 9.0f;   // (the cut's weight: a step back)
    p->hopVel = 3.0f;
    if (e64_sound_duel(E64_DUEL_CLASH, &p->x, kind == E64_HIT_KATANA ? 0.7f : 0.3f) < 0) {
        // (the one-shots' channel taken by this frame's cut or kill: the clash a moment later)
        e64_sound_duel_after(3, E64_DUEL_CLASH, &p->x, kind == E64_HIT_KATANA ? 0.7f : 0.3f);
    }
    set_camera_shake_from_hit(SHAKE_SMALL_DAMAGE);
    gE64Life.blocks++;
    return TRUE;
}

/* an agent's strike lands on Mario: a wedge, thrown back, blinking */
static s32 agent_hits_mario(struct Person *p) {
    struct MarioState *m = gMarioState;
    if (m->invincTimer > 0 || (m->action & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE)) || !mario_fightable()
        || m->action == ACT_WAITING_FOR_DIALOG) {
        return FALSE;
    }
    m->hurtCounter += 4;        // (one wedge)
    m->invincTimer = FIGHT_INVINC;
    m->faceAngle[1] = atan2s(p->z - m->pos[2], p->x - m->pos[0]);
    m->vel[1] = 18.0f;
    m->forwardVel = -24.0f;
    set_mario_action(m, ACT_BACKWARD_AIR_KB, 0);
    play_sound(SOUND_MARIO_ATTACKED, m->marioObj->header.gfx.cameraToObject);
    e64_sound_punch(E64_BLOW_HOOK);     // (the baton's thud on him)
    set_camera_shake_from_hit(SHAKE_SMALL_DAMAGE);
    gE64Life.marioHits++;
    return TRUE;
}

static s32 hit_person(struct Person *p, s32 kind, s16 dirYaw, f32 hx, f32 hy, f32 hz) {
    s32 dmg = kind == E64_HIT_KATANA ? 3 : kind == E64_HIT_SHOTGUN ? 2 : 1;
    f32 push = kind == E64_HIT_SHOTGUN ? 12.0f : kind == E64_HIT_KATANA ? 8.0f : 9.0f;
    s32 down = FALSE, k;

    if (kind == E64_HIT_CAR) {
        // run over: fast kills (thrown along, more the faster), slow knocks down
        dmg = sCarHitSpeed > RUNOVER_KILL ? 9 : 0;
        down = TRUE;
        push = MIN(32.0f, 10.0f + sCarHitSpeed * 0.45f);
    }
    if (kind == E64_HIT_PLANE) {
        // the jet (or its blast): fast kills, flung far (plane_life adds the flight), slow knocks down
        dmg = sPlaneHitSpeed > PLANE_KILL ? 9 : 0;
        down = TRUE;
        push = MIN(60.0f, 16.0f + sPlaneHitSpeed * 0.4f);
    }

    if (p->mode == P_OFF || p->mode == P_DEAD || (kind != E64_HIT_SHOTGUN && p->hitCool > 0)) {
        return FALSE;
    }
    if (p->kid || p->immune) {
        // (never hurt: a blow, a cut, a pellet or a blast passes them by; startled, they run on along it)
        if (p->mode != P_FLEE) {
            p->hopVel = 8.0f, p->holdPose = 18;
            start_flee(p, p->x - sins(dirYaw) * 100.0f, p->z - coss(dirYaw) * 100.0f);
        }
        return FALSE;
    }
    if (agent_blocks(p, kind)) {
        return FALSE;
    }
    if (kind == E64_HIT_PUNCH && sBlow != BLOW_NONE) {
        for (k = 0; k < BLOW_VICTIMS; k++) {
            if (sBlowWho[k] == p) {
                return FALSE;
            }
        }
        for (k = 0; k < BLOW_VICTIMS && sBlowWho[k] != NULL; k++) {
        }
        if (k < BLOW_VICTIMS) {
            sBlowWho[k] = p;
        }
    }
    if (kind == E64_HIT_PUNCH && sBlow != BLOW_NONE) {
        // Mario's own blows: a jab pushes (~30 units in all), the second punch more (~42); a kick or a dive (~75)
        // knocks them down
        static const f32 sPush[4] = { 8.0f, 11.0f, 19.0f, 21.0f };   // (a combo still reaches: jab, hook, kick)
        push = sPush[sBlow];
        down = sBlow >= BLOW_KICK;
        if (down && p->mode != P_DOWN) {
            // (a kick or a dive knocks someone standing DOWN -- the combo's kick on its third blow too -- it does
            // not kill; on someone already down it does)
            dmg = MIN(dmg, p->hp - 1);
        }
        sBlowAt[0] = hx, sBlowAt[1] = hy, sBlowAt[2] = hz;
        sBlowHits++;
        for (k = 0; k < STOP_VICTIMS; k++) {
            if (sStopWho[k] == NULL || sStopWho[k] == p) {
                sStopWho[k] = p;
                break;
            }
        }
    }
    p->hitCool = kind == E64_HIT_PUNCH ? (sBlow == BLOW_SLAM ? 24 : sBlow != BLOW_NONE ? 3 : 12) : 8;
    gE64Life.hits++;
    p->fightArm = 0;        // (an agent struck drops its swing: hurt, it comes back after the flinch)
    alert_agents(p->x, p->z);
    if (kind == E64_HIT_PLANE) {
        // (a big stylised burst: twice the drops, bigger, thrown hard; a knock-down a smaller one)
        sBloodSize = dmg > 0 ? 1.7f : 1.2f;
        blood_burst(hx, hy, hz, dirYaw, dmg > 0 ? 18 : 6, dmg > 0 ? 11.0f : 6.0f);
        sBloodSize = 1.0f;
    } else {
        blood_burst(hx, hy, hz, dirYaw, kind == E64_HIT_PUNCH ? 3 : kind == E64_HIT_KATANA || kind == E64_HIT_CAR ? 9 : 5,
                    kind == E64_HIT_SHOTGUN || kind == E64_HIT_CAR ? 7.0f : 5.0f);
    }
    if (p->mode == P_SIT) {
        p->refY = p->y + LIFE_SIT_DROP * p->scale;
        p->gy = p->refY;
    }
    release_spot(p);
    if (p->hp <= dmg) {
        p->hp = 0;
        gE64Life.agentKills += IS_AGENT(p);
        kill_person(p, dirYaw, push);
        e64_sound_ped(kind, 2, &p->x, sCarHitSpeed);
        person_cry(p, E64_CRY_DOWN);
        panic(p->x, p->z, FLEE_KILL);
        return TRUE;
    }
    p->hp -= dmg;
    if (p->mode == P_STAND || p->mode == P_CHAT || p->mode == P_SIT || p->mode == P_DODGE) {
        p->noWay = p->noWay || p->mode == P_CHAT || p->mode == P_SIT || (p->mode == P_DODGE && p->back != P_WALK && p->back != P_STAND);
    }
    if (p->walkSpeed == 0.0f) {
        p->walkSpeed = p->speed;
    }
    if (down || p->mode == P_DOWN) {
        knock_down(p, dirYaw, push);
        e64_sound_ped(kind, 1, &p->x, sCarHitSpeed);
        person_cry(p, E64_CRY_DOWN);
        panic(p->x, p->z, FLEE_HIT);
        return TRUE;
    }
    // a flinch: knocked back, the arms up, a little hop, a cry; then they run
    p->mode = P_HURT;
    p->timer = IS_AGENT(p) ? 10 : 16;      // (an agent shakes it off sooner)
    p->holdPose = 16;
    p->hopVel = 6.0f;
    p->kbX = sins(dirYaw) * push, p->kbZ = coss(dirYaw) * push;
    p->yaw = dirYaw + 0x8000;
    e64_sound_ped(kind, 0, &p->x, sCarHitSpeed);
    person_cry(p, kind != E64_HIT_PUNCH ? E64_CRY_AGH
                  : sBlow == BLOW_HOOK ? ((rnd() & 1) ? E64_CRY_AGH : E64_CRY_OW)
                  : ((rnd() % 3) == 0 ? E64_CRY_UGH : E64_CRY_OW));
    panic(p->x, p->z, FLEE_HIT);
    return TRUE;
}

/* the body a hit is tested against: a vertical segment (x, y0 .. y1, z) of radius r */
static void body_of(const struct Person *p, f32 *y0, f32 *y1, f32 *r) {
    *y0 = p->y + BODY_Y0 * p->scale;
    *y1 = p->y + (p->mode == P_SIT ? BODY_Y1 - 30.0f : BODY_Y1) * p->scale;
    *r = BODY_R * p->scale * p->wide;
}

s32 e64_life_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind) {
    s32 k, n = 0;

    if (!sOn) {
        return 0;
    }
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 y0, y1, br, cy, dx, dy, dz, d;
        if (p->mode == P_OFF || p->mode == P_DEAD) {
            continue;
        }
        body_of(p, &y0, &y1, &br);
        cy = CLAMP(y, y0, y1);
        dx = x - p->x, dy = y - cy, dz = z - p->z;
        d = sqrtf(dx * dx + dy * dy + dz * dz);
        if (d - br > r) {
            continue;
        }
        if (d < 1.0f) {
            dx = -sins(dirYaw), dz = -coss(dirYaw), dy = 0.0f, d = 1.0f;
        }
        // (the blood where the blow meets the body)
        n += hit_person(p, kind, dirYaw, p->x + dx / d * br, cy + dy / d * br, p->z + dz / d * br);
    }
    if (n == 0 && kind == E64_HIT_KATANA) {
        panic(x, z, FLEE_SWING);
    }
    return n;
}

s32 e64_life_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut) {
    s32 k;
    struct Person *best = NULL;
    f32 bt = range + 1.0f, by = 0.0f, l;

    if (!sOn) {
        return 0;
    }
    l = sqrtf(dx * dx + dy * dy + dz * dz);
    if (l < 1.0e-4f || range <= 0.0f) {
        return 0;
    }
    dx /= l, dy /= l, dz /= l;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 y0, y1, br, wx, wz, h2, t, py, ex, ey, ez, d2, R;
        if (p->mode == P_OFF || p->mode == P_DEAD || p->kid || p->immune) {
            continue;  // (the pellet passes the never-hurt by: it finds the next body)
        }
        body_of(p, &y0, &y1, &br);
        R = br + width;
        // the closest approach of the ray to the body's vertical segment: in xz first (the axis is vertical), then
        // the height there clamped to the segment, then t again for that height
        wx = p->x - ox, wz = p->z - oz;
        h2 = dx * dx + dz * dz;
        t = h2 > 1.0e-6f ? (wx * dx + wz * dz) / h2 : 0.0f;
        t = CLAMP(t, 0.0f, range);
        py = CLAMP(oy + dy * t, y0, y1);
        // (t for the clamped point: the ray's nearest to (p.x, py, p.z))
        t = wx * dx + (py - oy) * dy + wz * dz;
        t = CLAMP(t, 0.0f, range);
        py = CLAMP(oy + dy * t, y0, y1);
        ex = ox + dx * t - p->x, ey = oy + dy * t - py, ez = oz + dz * t - p->z;
        d2 = ex * ex + ey * ey + ez * ez;
        if (d2 > R * R) {
            continue;
        }
        // (where the ray enters the body: back from the nearest point by the chord)
        t -= sqrtf(MAX(0.0f, R * R - d2));
        t = MAX(t, 0.0f);
        if (t < bt) {
            bt = t, best = p, by = py;
        }
    }
    panic(ox, oz, FLEE_SHOT);
    if (best == NULL) {
        return 0;
    }
    if (hitOut != NULL) {
        hitOut[0] = ox + dx * bt, hitOut[1] = oy + dy * bt, hitOut[2] = oz + dz * bt;
    }
    return hit_person(best, kind, atan2s(dz, dx), ox + dx * bt, oy + dy * bt, oz + dz * bt);
}

/* ------------------------------------------------------------------------------------ Mario's jet (life.md "The plane") */

#define PLANE_REACH  780.0f    // the hull's farthest corner from its origin (the tail's fins, the wing tips; + a body)
#define PLANE_LOW    900.0f    // a jet lower than this over someone ...
#define PLANE_FAST   20.0f     // ... and faster than this (units a frame) frightens them ...
#define PLANE_FLEE   650.0f    // ... within this of its track (+ PLANE_FLEE_V x its speed): they run
#define PLANE_FLEE_V 6.0f
#define BLAST_KILL   950.0f    // the crash's blast: killed within this (the fireball's core) ...
#define BLAST_DOWN   1700.0f   // ... knocked off their feet within this (then they run) ...
#define BLAST_FLEE   4200.0f   // ... running from it within this
#define BLAST_SOUNDS 4         // the body hits a blast is heard with (staggered: one after another over a second)

/* the jet's hull (gE64PlaneHull: e64_plane_room.c, local x left, y up from the gear's ground, z the nose) against
   p's body, the boxes stretched forward by `sweep` (this frame's travel): TRUE if any part of it meets the body.
   *lx: where across the jet (+ its left), for the throw's side. */
static s32 plane_hull_hit(const struct Person *p, f32 sweep, f32 *lxOut) {
    const struct E64Plane *pl = &gE64Plane;
    f32 y0, y1, r;
    s32 i, b;

    body_of(p, &y0, &y1, &r);
    for (i = 0; i < 3; i++) {
        f32 d0 = p->x - pl->pos[0], d1 = y0 + (y1 - y0) * 0.5f * i - pl->pos[1], d2 = p->z - pl->pos[2];
        f32 lx = d0 * pl->left[0] + d1 * pl->left[1] + d2 * pl->left[2];
        f32 ly = d0 * pl->up[0] + d1 * pl->up[1] + d2 * pl->up[2];
        f32 lz = d0 * pl->fwd[0] + d1 * pl->fwd[1] + d2 * pl->fwd[2];
        for (b = 0; b < E64_HULL_BOXES; b++) {
            const f32 *box = gE64PlaneHull[b];
            if (ABS(lx) <= box[0] + r && ly >= box[1] - r - 20.0f && ly <= box[2] + r
                && lz >= box[3] - r && lz <= box[4] + r + sweep) {
                *lxOut = lx;
                return TRUE;
            }
        }
    }
    return FALSE;
}

/* a body struck: the throw (along the jet's way, off the side it was on -- far off it under a wing -- and up into
   the air: more the faster), the jolt, the sound (a heavy wet thud over the engine, and their cry) */
static void plane_strike(struct Person *p, f32 speed, f32 lx) {
    const struct E64Plane *pl = &gE64Plane;
    s16 way = atan2s(pl->dir[2], pl->dir[0]);
    s16 side = ABS(lx) > 150.0f ? 0x2400 : 0x0E00;
    s16 throwYaw = way + (lx > 0.0f ? side : -side);   // (+lx: on the jet's left -- thrown out to the left)
    s32 kill = speed > PLANE_KILL, wasDown = p->mode == P_DOWN;

    if (p->mode == P_DEAD || (!kill && wasDown)) {
        return;     // (a slow roll does not strike the one it knocked down again: they lie under it)
    }
    if (kill) {
        p->hitCool = 0;   // (a blow's cooldown does not save anyone from the jet)
    }
    sPlaneHitSpeed = speed;
    if (!hit_person(p, E64_HIT_PLANE, throwYaw, p->x, p->y + 80.0f * p->scale, p->z)) {
        return;
    }
    gE64Life.planeHits++;
    gE64Life.lastHitFrame = gE64Life.frames;
    if (kill) {
        f32 k = MIN(1.0f, (speed - PLANE_KILL) / 60.0f);
        gE64Life.planeKills++;
        p->hopVel = 14.0f + 12.0f * k;   // (up into the air: a tumble before they land)
        p->flung = 1;
        if (gE64Plane.mstate == MS_FLY) {
            set_camera_shake_from_hit(SHAKE_MED_DAMAGE);
        }
        e64_sound_impact(0.8f + 0.2f * k, p->voice, E64_CRY_DOWN, 0);
    } else {
        if (!wasDown && gE64Plane.mstate == MS_FLY) {
            set_camera_shake_from_hit(SHAKE_SMALL_DAMAGE);
        }
        e64_sound_impact(0.6f, p->voice, E64_CRY_DOWN, 0);
    }
    gE64Life.impacts++;
}

/* every frame (e64_life_update, before the people move): Mario's jet rolling or flying low hits the people in its
   way (its real hull: the nose, the fuselage, the wings, the tail), as the car does -- fast kills and flings them,
   a slow roll knocks them down, a crawl pushes them aside; children are never hit (they are pushed out of its way).
   A low, fast jet frightens everyone near its track: they run. The empty jet coasting on after a bail-out too. */
static void plane_life(void) {
    const struct E64Plane *pl = &gE64Plane;
    f32 speed = pl->speed, sweep, reach, fleeR;
    s32 k, hostile;

    if (pl->obj == NULL || pl->pstate == PS_PARKED || (pl->mstate != MS_FLY && pl->pstate != PS_COAST)
        || speed < 0.5f) {
        return;
    }
    sweep = speed + 4.0f;
    reach = PLANE_REACH + sweep;
    hostile = speed > PLANE_FAST;
    fleeR = PLANE_FLEE + speed * PLANE_FLEE_V;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 dx = p->x - pl->pos[0], dz = p->z - pl->pos[2], dy = pl->pos[1] - p->y, d2 = dx * dx + dz * dz, lx;

        if (p->mode == P_OFF || p->mode == P_DEAD) {
            continue;
        }
        if (d2 < reach * reach && dy < 450.0f && dy > -reach && plane_hull_hit(p, sweep, &lx)) {
            if (p->kid || p->immune || speed < PLANE_MIN) {
                // (a child or the immune -- never hit -- or a crawl: out of its way, sideways, with a startled hop)
                f32 s = lx > 0.0f ? 1.0f : -1.0f, push = (p->kid || p->immune) ? 14.0f + speed * 0.6f : 9.0f;
                p->offX += pl->left[0] * s * push, p->offZ += pl->left[2] * s * push;
                if (p->hop <= 0.0f) {
                    p->hopVel = 8.0f, p->holdPose = 18;
                }
                if ((p->kid || p->immune) && hostile && p->mode != P_FLEE && p->mode != P_HURT && p->mode != P_DOWN) {
                    start_flee(p, pl->pos[0], pl->pos[2]);
                    gE64Life.planeFlees++;
                }
                continue;
            }
            plane_strike(p, speed, lx);
            continue;
        }
        // a low, fast jet coming over: they run (only from its front half: the ones behind it see it go)
        if (hostile && dy < PLANE_LOW && d2 < fleeR * fleeR && p->mode != P_FLEE && p->mode != P_HURT
            && p->mode != P_DOWN && dx * pl->dir[0] + dz * pl->dir[2] > -350.0f) {
            start_flee(p, pl->pos[0], pl->pos[2]);
            gE64Life.planeFlees++;
        }
    }
}

/* the jet's crash (e64_plane_boom.c e64_boom_start): the people near the impact die, thrown outwards and up by the
   blast; further out they are knocked off their feet (then they run); further still they run. Children are never
   killed by it: knocked down at most, then they run. Every kill is heard: a heavy body hit each (the first few,
   one after another), and their cries. */
void e64_life_blast(f32 x, f32 y, f32 z) {
    s32 k, sounds = 0;

    if (!sOn) {
        return;
    }
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 dx = p->x - x, dz = p->z - z, dy = ABS(p->y + 60.0f * p->scale - y), d = sqrtf(dx * dx + dz * dz);
        s16 out = d > 1.0f ? atan2s(dz, dx) : (s16) (rnd() & 0xFFFF);
        f32 near;

        if (p->mode == P_OFF || p->mode == P_DEAD) {
            continue;
        }
        if (dy > 250.0f) {
            // (a crash high on a wall or a roof: the distance to it counts its height -- the street far below runs)
            d = sqrtf(d * d + (dy - 250.0f) * (dy - 250.0f));
        }
        if (d < BLAST_KILL && !p->kid && !p->immune) {
            near = 1.0f - d / BLAST_KILL;
            p->hitCool = 0;
            sPlaneHitSpeed = 99.0f;
            if (hit_person(p, E64_HIT_PLANE, out, p->x - sins(out) * 20.0f, p->y + 70.0f * p->scale, p->z - coss(out) * 20.0f)) {
                f32 push = 26.0f + 34.0f * near;
                p->kbX = sins(out) * push, p->kbZ = coss(out) * push;
                p->hopVel = 16.0f + 16.0f * near;
                p->flung = 1;
                gE64Life.blastKills++;
                gE64Life.lastHitFrame = gE64Life.frames;
                if (sounds < BLAST_SOUNDS) {
                    // (the blast's own crack first: then the bodies, one after another as they come down, from ~0.5 s on --
                    // earlier the boom's first burst masked them: the recording)
                    e64_sound_impact(1.0f - 0.08f * sounds, p->voice, E64_CRY_DOWN, 16 + sounds * 12);
                    gE64Life.impacts++;
                    sounds++;
                }
            }
        } else if (d < BLAST_DOWN) {
            near = 1.0f - (d - BLAST_KILL) / (BLAST_DOWN - BLAST_KILL);
            if (p->kid || p->immune) {
                near = MAX(near, 0.5f);
            }
            p->hitCool = 0;
            sPlaneHitSpeed = 8.0f;
            if (hit_person(p, E64_HIT_PLANE, out, p->x, p->y + 80.0f * p->scale, p->z)) {
                f32 push = 12.0f + 14.0f * near;
                p->kbX = sins(out) * push, p->kbZ = coss(out) * push;
                p->hopVel = 6.0f + 8.0f * near;
                p->flung = 1;
                gE64Life.blastDowns++;
            } else if ((p->kid || p->immune) && p->mode != P_FLEE) {
                // (children and the immune are never hit: they run)
                start_flee(p, x, z);
            }
        } else if (d < BLAST_FLEE && p->mode != P_FLEE && p->mode != P_HURT && p->mode != P_DOWN) {
            start_flee(p, x, z);
        }
    }
    sPlaneHitSpeed = 0.0f;
}


/* Mario's punches and kicks (the frames his attack is out: MARIO_PUNCHING / KICKING / TRIPPING, as the objects see
   them), his dive and slide kick into someone, and a test's request (gE64Life.req). A blow that lands: the punch's
   sound (jab, the second punch, a kick / dive), the impact's burst, the camera's jolt and the hitstop (e64_weapons.c) */
static void hits_this_frame(void) {
    struct MarioState *m = gMarioState;
    f32 fx = sins(m->faceAngle[1]), fz = coss(m->faceAngle[1]);

    sBlow = BLOW_NONE;
    if (m->action != sBlowAction) {
        sBlowWho[0] = sBlowWho[1] = sBlowWho[2] = sBlowWho[3] = NULL;
        sBlowAction = m->action;
    }
    if (m->flags & (MARIO_PUNCHING | MARIO_KICKING | MARIO_TRIPPING)) {
        // (the flags are from his last update, actionArg from its end: a B press in a punch's fast tail moves the
        // arg on in the same update -- 2 -> 3, 5 -> 6 -- so arg 3 is still the jab's tail, arg 6 with
        // MARIO_PUNCHING still the second punch's. The second punch is args 4..6.)
        sBlow = (m->flags & (MARIO_KICKING | MARIO_TRIPPING)) ? BLOW_KICK
                : (m->action == ACT_PUNCHING || m->action == ACT_MOVE_PUNCHING) && m->actionArg >= 4 && m->actionArg <= 6
                ? BLOW_HOOK : BLOW_JAB;
    } else if (((m->action == ACT_DIVE || m->action == ACT_DIVE_SLIDE) && ABS(m->forwardVel) >= 26.0f)
               || m->action == ACT_SLIDE_KICK || m->action == ACT_SLIDE_KICK_SLIDE) {
        sBlow = BLOW_SLAM;      // (his body: what SM64's objects take as a fast attack)
    }
    if (sBlow != BLOW_NONE) {
        // (a new blow: another stage of the combo -- jab, second punch, kick -- or another action)
        s32 key = sBlow, kills0 = gE64Life.kills;
        if (key != sBlowKey) {
            sBlowWho[0] = sBlowWho[1] = sBlowWho[2] = sBlowWho[3] = NULL;
        }
        sBlowKey = key;
        sBlowHits = 0;
        if (sBlow == BLOW_SLAM) {
            e64_life_hit_sphere(m->pos[0] + fx * 50.0f, m->pos[1] + 50.0f, m->pos[2] + fz * 50.0f, 55.0f, m->faceAngle[1], E64_HIT_PUNCH);
        } else if (sBlow == BLOW_KICK) {
            // (a kick reaches lower and further: a jump kick lands from above the shoulders too)
            e64_life_hit_sphere(m->pos[0] + fx * 90.0f, m->pos[1] + 40.0f, m->pos[2] + fz * 90.0f, 60.0f, m->faceAngle[1], E64_HIT_PUNCH);
        } else {
            e64_life_hit_sphere(m->pos[0] + fx * 78.0f, m->pos[1] + 70.0f, m->pos[2] + fz * 78.0f, 45.0f, m->faceAngle[1], E64_HIT_PUNCH);
        }
        if (sBlowHits > 0) {
            e64_sound_punch_kill(sBlow == BLOW_SLAM ? E64_BLOW_KICK : sBlow, gE64Life.kills != kills0);
            e64_weapons_fist_hit(sBlowAt[0], sBlowAt[1], sBlowAt[2], sBlow >= BLOW_KICK);
            sStopFrames = sBlow >= BLOW_KICK ? 4 : 3;
            gE64Life.blowsLanded++;
        }
        sBlow = BLOW_NONE;
    }
    if (gE64Life.req == 1) {
        gE64Life.reqResult = e64_life_hit_sphere(gE64Life.reqP[0], gE64Life.reqP[1], gE64Life.reqP[2], gE64Life.reqR,
                                                 (s16) gE64Life.reqYaw, gE64Life.reqKind);
        gE64Life.req = 0;
    } else if (gE64Life.req == 2) {
        gE64Life.reqResult = e64_life_hit_ray(gE64Life.reqP[0], gE64Life.reqP[1], gE64Life.reqP[2], gE64Life.reqD[0],
                                              gE64Life.reqD[1], gE64Life.reqD[2], gE64Life.reqR, gE64Life.reqW,
                                              gE64Life.reqKind, gE64Life.reqHit);
        gE64Life.req = 0;
    } else if (gE64Life.req == 5) {
        // (test_immune.py: the jet's crash blast at reqP, without a jet)
        e64_life_blast(gE64Life.reqP[0], gE64Life.reqP[1], gE64Life.reqP[2]);
        gE64Life.req = 0;
    } else if (gE64Life.req == 6) {
        // (test_immune.py: a census of reqKind looks rolled here: reqP men, women, kids; reqD black hats, kippas,
        // abayas; reqHit the immune kids, the immune of another look, the other regional dress; 7 below)
        static struct Person sCensus;
        s32 k;
        for (k = 0; k < 3; k++) {
            gE64Life.reqP[k] = gE64Life.reqD[k] = gE64Life.reqHit[k] = 0.0f;
        }
        for (k = 0; k < gE64Life.reqKind; k++) {
            struct Person *q = &sCensus;
            bzero(q, sizeof(*q));
            person_looks(q);
            gE64Life.reqP[q->kid ? 2 : q->voice < 2 ? 0 : 1] += 1.0f;
            if (q->garb == GARB_BLACKHAT || q->garb == GARB_KIPPA || q->garb == GARB_ABAYA) {
                gE64Life.reqD[q->garb - GARB_BLACKHAT] += 1.0f;
            } else if (q->garb != GARB_NONE) {
                gE64Life.reqHit[2] += 1.0f;
            }
            if (q->immune && q->kid) {
                gE64Life.reqHit[0] += 1.0f;
            }
            if (q->immune != (q->garb == GARB_BLACKHAT || q->garb == GARB_KIPPA || q->garb == GARB_ABAYA)) {
                gE64Life.reqHit[1] += 1.0f;
            }
        }
        gE64Life.req = 0;
    } else if (gE64Life.req == 7) {
        // (test_immune.py: person slot reqKind re-dressed until they wear GARB reqYaw, as the place would dress them;
        // reqResult: 1 done)
        struct Person *q = gE64Life.reqKind >= 0 && gE64Life.reqKind < LIFE_PEOPLE ? &sPeople[gE64Life.reqKind] : NULL;
        s32 k;
        gE64Life.reqResult = 0;
        for (k = 0; q != NULL && k < 2000 && !gE64Life.reqResult; k++) {
            person_looks(q);
            gE64Life.reqResult = q->garb == gE64Life.reqYaw;
        }
        gE64Life.req = 0;
    }
}

/* knocked back: slides, stopped by walls */
static void knockback(struct Person *p) {
    f32 yy;
    if (ABS(p->kbX) < 0.2f && ABS(p->kbZ) < 0.2f) {
        p->kbX = p->kbZ = 0.0f;
        return;
    }
    p->x += p->kbX, p->z += p->kbZ;
    yy = p->y;
    f32_find_wall_collision(&p->x, &yy, &p->z, 60.0f, 26.0f);
    if (p->flung && p->hop > 1.0f) {
        p->kbX *= 0.93f, p->kbZ *= 0.93f;   // (thrown by the jet: aloft, only the air slows them)
    } else {
        p->kbX *= 0.74f, p->kbZ *= 0.74f;
    }
}

/* a body: the fall (backwards, about the feet), the bounce, the pool spreading under the chest; the fade */
static void update_body(struct Person *p) {
    knockback(p);
    if (p->deadT < 30000) {
        p->deadT++;
    }
    if (p->deadT == BODY_FALL) {
        struct Surface *floor;
        f32 fy;
        p->hopVel = 4.0f;   // (hits the ground: a little bounce)
        // the pool: under the chest (the body lies from its feet back along -yaw, the chest ~100 up it)
        p->poolX = p->x - sins(p->yaw) * 98.0f * p->scale;
        p->poolZ = p->z - coss(p->yaw) * 98.0f * p->scale;
        fy = find_floor(p->poolX, p->y + 80.0f, p->poolZ, &floor);
        if (floor == NULL || fy < p->y - 150.0f || fy > p->y + 80.0f) {
            p->poolY = p->y, p->poolN[0] = 0.0f, p->poolN[1] = 1.0f, p->poolN[2] = 0.0f;
        } else {
            p->poolY = fy;
            p->poolN[0] = floor->normal.x, p->poolN[1] = floor->normal.y, p->poolN[2] = floor->normal.z;
        }
        // on a slope the body lies along it: turned further over when the chest is lower than the feet (the
        // pool, under the chest, is on the floor there), less when it is higher
        p->lieTilt = 0x4000 + atan2s(98.0f * p->scale, p->y - p->poolY);
    }
    if (p->deadT > BODY_FALL) {
        f32 g = (f32) (p->deadT - BODY_FALL) / (f32) POOL_GROW;
        g = MIN(g, 1.0f);
        p->poolS = (0.2f + 0.95f * (1.0f - (1.0f - g) * (1.0f - g))) * p->scale;
    }
    if (p->fade > 0 && ++p->fade > BODY_FADE) {
        p->mode = P_OFF;
    }
}

/* hurt: the flinch (knocked back, arms up), then they run */
static void update_hurt(struct Person *p) {
    knockback(p);
    p->pose = LIFE_POSE_STAND;
    if (--p->timer <= 0) {
        f32 ix = p->x - sins(p->yaw + 0x8000) * 100.0f, iz = p->z - coss(p->yaw + 0x8000) * 100.0f;
        p->mode = P_WALK;   // (start_flee takes it from here: from where the blow came)
        start_flee(p, ix, iz);
    }
}

/* knocked down: the fall (as the dead's), lying a moment, getting up, dazed with a hand at the head; then they run */
static void update_down(struct Person *p) {
    knockback(p);
    p->deadT++;
    if (p->deadT == BODY_FALL) {
        p->hopVel = 4.0f;   // (hits the ground: a little bounce)
    }
    if (p->deadT < DOWN_LIE + DOWN_RISE) {
        return;             // (the pose: the lie pose until up, draw_person tilts it)
    }
    p->pose = LIFE_POSE_HEAD;
    if (p->deadT == DOWN_LIE + DOWN_RISE + 6 && (rnd() & 1)) {
        person_cry(p, E64_CRY_UGH);   // (a groan as they find their feet)
    }
    if (p->deadT >= DOWN_LIE + DOWN_RISE + DOWN_DAZE) {
        f32 ix = p->x - sins(p->yaw) * 100.0f, iz = p->z - coss(p->yaw) * 100.0f;
        p->deadT = 0;
        p->mode = P_WALK;   // (start_flee takes it from here: away from where they faced -- the blow)
        start_flee(p, ix, iz);
        p->said |= SAID_SCREAM;     // (they have cried out already)
    }
}

/* running: along the way (person_walk at a run), or loose (no way near: straight away, walls stop them) */
static void update_flee(struct Person *p) {
    // a scream as they set off and in the first seconds of the run (fleeT counts down from 170-280): one a fright;
    // the sound lets one scream through at a time, so a crowd takes turns (a scream every 1-2.5 s)
    if ((p->holdPose > 0 || p->fleeT > 110) && !(p->said & SAID_SCREAM) && (rnd() & 7) == 0) {
        if (person_cry(p, (rnd() % 3) == 0 ? E64_CRY_HELP : E64_CRY_SCREAM)) {
            p->said |= SAID_SCREAM;
        }
    }
    if (p->noWay) {
        f32 yy = p->y;
        p->x += sins(p->yaw) * p->speed, p->z += coss(p->yaw) * p->speed;
        f32_find_wall_collision(&p->x, &yy, &p->z, 60.0f, 28.0f);
        p->phase += p->speed / (130.0f * p->scale);
        if (p->phase >= 1.0f) {
            p->phase -= 1.0f;
        }
        p->pose = MIN((s32) (p->phase * (f32) LIFE_WALK_FRAMES), LIFE_WALK_FRAMES - 1);
        p->refY = p->gy;
    } else {
        struct WayPts wp;
        f32 tx, ty, tz;
        person_walk(p);
        p->mode = P_FLEE;   // (a dead end turned them round: on they run)
        p->timer = 30000;
        // (on the way to the way from a bench or a plaza: walls stop them)
        way_pts(p->slot, p->way, &wp);
        way_at(&wp, p->along, p->lat, &tx, &ty, &tz);
        if ((tx - p->x) * (tx - p->x) + (tz - p->z) * (tz - p->z) > 60.0f * 60.0f) {
            f32 yy = p->y;
            f32_find_wall_collision(&p->x, &yy, &p->z, 60.0f, 28.0f);
        }
    }
    knockback(p);
    if (--p->fleeT <= 0) {
        // calm again: walking on (loose ones stand and look round, then go when nobody sees)
        p->speed = p->walkSpeed > 0.0f ? p->walkSpeed : p->speed * 0.3f;
        p->walkSpeed = 0.0f;
        p->mode = p->noWay ? P_STAND : P_WALK;
        p->timer = p->noWay ? 30000 : 200 + rnd() % 400;
    }
}

static void begin_wind(struct Person *p) {
    p->fightRole = FR_WIND, p->fightT = 0, p->fightArm = 1;
    p->pose = LIFE_POSE_STAND;
    gE64Life.windups++;
    e64_sound_duel(E64_DUEL_DRAW, &p->x, 0.8f);      // (the baton raised: a cue to hear)
}

/* an agent fighting: round Mario on the ring, or closing in, winding up, striking, backing off (FIGHT_* above) */
static void fight_step(struct Person *p, f32 tx, f32 tz, f32 speed) {
    f32 dx = tx - p->x, dz = tz - p->z, d = sqrtf(dx * dx + dz * dz), yy = p->y;
    if (d < 4.0f) {
        p->pose = LIFE_POSE_STAND;
        return;
    }
    speed = MIN(speed, d);
    p->x += dx / d * speed, p->z += dz / d * speed;
    f32_find_wall_collision(&p->x, &yy, &p->z, 60.0f, 28.0f);
    p->phase += speed / (130.0f * p->scale);
    if (p->phase >= 1.0f) {
        p->phase -= 1.0f;
    }
    p->pose = MIN((s32) (p->phase * (f32) LIFE_WALK_FRAMES), LIFE_WALK_FRAMES - 1);
}

static void end_fight(struct Person *p) {
    p->fightArm = 0;
    p->speed = p->walkSpeed > 0.0f ? p->walkSpeed : 2.0f * p->scale;
    p->walkSpeed = 0.0f;
    p->noWay = !attach_nearest_way(p);
    p->mode = p->noWay ? P_STAND : P_WALK;
    p->timer = p->noWay ? 30000 : 200 + rnd() % 400;
}

static void update_fight(struct Person *p, s32 idx) {
    struct MarioState *m = gMarioState;
    f32 dx = m->pos[0] - p->x, dz = m->pos[2] - p->z, d = sqrtf(dx * dx + dz * dz);
    s16 toMario = atan2s(dz, dx);
    s32 open = mario_fightable(), striker;
    f32 ring = open ? FIGHT_RING : FIGHT_RING_CAR, run = 9.5f * p->scale;

    knockback(p);
    p->refY = p->gy;
    if (d > FIGHT_LOSE || m->health <= 0xFF) {
        end_fight(p);
        return;
    }
    p->fightT++;
    if (p->fightCool > 0) {
        p->fightCool--;
    }
    striker = p->fightRole == FR_CLOSE || p->fightRole == FR_WIND || p->fightRole == FR_SWING;
    if (striker && !open && p->fightRole != FR_SWING) {
        p->fightRole = FR_BACK, p->fightT = 0, p->fightArm = 0, sStrikers--;
    }
    switch (p->fightRole) {
        case FR_CIRCLE:
        case FR_BACK:
            // (round him slowly, each its own way; spread out from the others by people_apart)
            p->circleYaw += (idx & 1) ? 0x60 : -0x60;
            fight_step(p, m->pos[0] + sins(p->circleYaw) * ring, m->pos[2] + coss(p->circleYaw) * ring,
                       p->fightRole == FR_BACK ? run : (ABS(d - ring) > 120.0f ? run : 3.5f * p->scale));
            p->yaw = approach_s16_symmetric(p->yaw, toMario, 0x900);
            if (p->fightRole == FR_BACK && (d > ring * 0.85f || p->fightT > 45)) {
                p->fightRole = FR_CIRCLE, p->fightT = 0;
            }
            if (p->fightRole == FR_CIRCLE && open && sStrikers < FIGHT_STRIKERS && m->invincTimer <= 0) {
                if (d < FIGHT_NEAR && p->fightCool < 30) {
                    // (he came to it: the baton up at once)
                    begin_wind(p);
                    sStrikers++;
                } else if (p->fightCool == 0 && sFightGap == 0 && d < 1400.0f) {
                    p->fightRole = FR_CLOSE, p->fightT = 0;
                    sStrikers++;
                    sFightGap = FIGHT_GAP;
                }
            }
            break;
        case FR_CLOSE:
            fight_step(p, m->pos[0] - sins(toMario) * FIGHT_CLOSE, m->pos[2] - coss(toMario) * FIGHT_CLOSE, run * 1.15f);
            p->yaw = approach_s16_symmetric(p->yaw, toMario, 0x1000);
            if (d < FIGHT_WIND_AT && m->invincTimer <= 0) {
                begin_wind(p);
            } else if (p->fightT > 150 || m->invincTimer > 0) {
                // (he got away, or he is blinking: back to the ring, another turn later)
                p->fightRole = FR_BACK, p->fightT = 0, p->fightCool = 30 + rnd() % 30;
                sStrikers--;
            }
            break;
        case FR_WIND:
            // the telegraph: the baton up and back, turning (slowly) after him, a shuffle closer
            p->pose = LIFE_POSE_STAND;
            p->yaw = approach_s16_symmetric(p->yaw, toMario, 0x380);
            if (d > FIGHT_CLOSE + 10.0f) {
                fight_step(p, m->pos[0], m->pos[2], 3.0f * p->scale);
                p->pose = LIFE_POSE_STAND;
            }
            if (p->fightT >= FIGHT_WIND) {
                s16 off = (s16) (toMario - p->yaw);
                p->fightRole = FR_SWING, p->fightT = 0, p->fightArm = 2;
                gE64Life.swings++;
                if (gE64Life.minWindup == 0 || FIGHT_WIND < gE64Life.minWindup) {
                    gE64Life.minWindup = FIGHT_WIND;
                }
                e64_sound_duel(E64_DUEL_SABRE, &p->x, 0.55f);    // (the whoosh)
                p->x += sins(p->yaw) * 24.0f, p->z += coss(p->yaw) * 24.0f;   // (a step into it)
                if (d < FIGHT_REACH && ABS(off) < FIGHT_ARC && ABS(m->pos[1] - p->y) < 160.0f
                    && agent_hits_mario(p)) {
                } else {
                    gE64Life.marioMisses++;
                }
            }
            break;
        case FR_BLOCK:
            // the parry: the baton up a moment, then the counter (a free turn) or back to the ring
            p->pose = LIFE_POSE_STAND;
            p->yaw = approach_s16_symmetric(p->yaw, toMario, 0x800);
            if (p->fightT >= FIGHT_BLOCK_T) {
                p->fightArm = 0;
                if (open && sStrikers < FIGHT_STRIKERS && d < FIGHT_WIND_AT + 60.0f && m->invincTimer <= 0) {
                    begin_wind(p);
                    sStrikers++;
                } else {
                    p->fightRole = FR_BACK, p->fightT = 0, p->fightCool = 20;
                }
            }
            break;
        case FR_SWING:
            p->pose = LIFE_POSE_STAND;
            if (p->fightT >= FIGHT_SWING) {
                p->fightRole = FR_BACK, p->fightT = 0, p->fightArm = 0;
                p->fightCool = 40 + rnd() % 40;
                sStrikers--;
            }
            break;
    }
}

static void update_person(struct Person *p, s32 idx) {
    f32 d2;

    d2 = dist2_mario(p->x, p->z);
    if (d2 > PEOPLE_KEEP * PEOPLE_KEEP) {
        release_spot(p);
        p->mode = P_OFF;
        return;
    }
    if (sStopFrames > 0 && (p == sStopWho[0] || p == sStopWho[1])) {
        return;             // (the hitstop: struck, they hold still with Mario for a few frames)
    }
    person_react(p);
    if (p->hitCool > 0) {
        p->hitCool--;
    }
    switch (p->mode) {
        case P_WALK:
            person_walk(p);
            break;
        case P_HURT:
            update_hurt(p);
            break;
        case P_FLEE:
            update_flee(p);
            break;
        case P_DEAD:
            update_body(p);
            break;
        case P_DOWN:
            update_down(p);
            break;
        case P_FIGHT:
            update_fight(p, idx);
            break;
        case P_STAND:
            p->pose = LIFE_POSE_STAND;
            if (--p->timer <= 0) {
                if (p->noWay) {
                    p->timer = 30000;   // (no way to walk on: they stay, until they are out of the way)
                } else {
                    p->mode = P_WALK;
                    p->timer = 200 + rnd() % 400;
                }
            } else if ((p->timer & 31) == 0) {
                p->yaw += (s16) ((rnd() & 0x3FFF) - 0x2000);
            }
            break;
        case P_CHAT:
            // gestures now and then, turns between the chatters
            if (--p->timer <= 0) {
                p->timer = 40 + rnd() % 120;
                p->pose = (rnd() % 3) == 0 ? LIFE_POSE_STAND : (rnd() & 1) ? LIFE_POSE_CHAT0 : LIFE_POSE_CHAT1;
            }
            break;
        case P_SIT:
            p->pose = LIFE_POSE_SIT;
            break;
        case P_DODGE:
            if (--p->timer <= 0) {
                p->mode = p->back == P_STAND ? P_WALK : p->back;
            }
            break;
    }
    // the step aside: applied, then fades (unless it would leave the floor)
    if (p->offX != 0.0f || p->offZ != 0.0f) {
        f32 nx = p->x + p->offX * 0.5f, nz = p->z + p->offZ * 0.5f;
        struct Surface *floor;
        f32 fy = find_floor(nx, p->y + 100.0f, nz, &floor);
        if (floor != NULL && ABS(fy - p->y) < 45.0f && floor->normal.y > 0.8f) {
            p->x = nx, p->z = nz;
        }
        p->offX *= 0.5f, p->offZ *= 0.5f;
        if (ABS(p->offX) < 0.3f && ABS(p->offZ) < 0.3f) {
            p->offX = p->offZ = 0.0f;
        }
    }
    if (p->hopVel != 0.0f || p->hop > 0.0f) {
        p->hop += p->hopVel;
        p->hopVel -= 2.0f;
        if (p->hop <= 0.0f) {
            p->hop = 0.0f, p->hopVel = 0.0f;
        }
    }
    if (p->holdPose > 0) {
        p->holdPose--;
    }
    // the ground: the floor near the path's height (now and then), y eases to it (a kerb, a step: no pop).
    // One source only -- before, y eased to the path's height every frame and snapped to the floor every fourth:
    // wherever the two differed (a slope's bulge, a terrace over the path) people sawed up and down
    if (p->mode != P_SIT) {
        f32 dy;
        // (walkers every fourth frame, staggered: 20 units of path at most between queries; runners and the
        // knocked back every other; a body once it has come to rest never)
        u32 every = (p->mode == P_FLEE || p->mode == P_FIGHT || p->mode == P_HURT || p->mode == P_DOWN || (p->mode == P_DEAD && p->deadT < 40)) ? 1 : 3;
        if (((gGlobalTimer + idx) & every) == 0 && (p->mode != P_DEAD || p->deadT < 40)) {
            p->gy = floor_at(p->x, p->refY, p->z, p->refY);
        }
        dy = (p->gy - p->y) * 0.4f;
        p->y += CLAMP(dy, -12.0f, 12.0f);
    }
}

/* personal space: two people closer than their shoulders step apart (walkers pass each other, nobody walks through
   a chat, a sitter's knees or a body: those stay put, the other one goes round) */
#define FIXED(p) ((p)->mode == P_SIT || (p)->mode == P_DEAD || (p)->mode == P_DOWN)
static void people_apart(void) {
    s32 i, k;
    for (i = 0; i < LIFE_PEOPLE; i++) {
        struct Person *a = &sPeople[i];
        f32 ax, az;
        if (a->mode == P_OFF) {
            continue;
        }
        // (a body: its middle, half a person from the feet towards the head)
        ax = a->mode == P_DEAD ? a->x - sins(a->yaw) * 60.0f * a->scale : a->x;
        az = a->mode == P_DEAD ? a->z - coss(a->yaw) * 60.0f * a->scale : a->z;
        for (k = i + 1; k < LIFE_PEOPLE; k++) {
            struct Person *b = &sPeople[k];
            f32 bx, bz, dx, dz, d2, r, d, push;
            if (b->mode == P_OFF || ABS(a->y - b->y) > 120.0f || (FIXED(a) && FIXED(b))) {
                continue;
            }
            bx = b->mode == P_DEAD ? b->x - sins(b->yaw) * 60.0f * b->scale : b->x;
            bz = b->mode == P_DEAD ? b->z - coss(b->yaw) * 60.0f * b->scale : b->z;
            dx = bx - ax, dz = bz - az, d2 = dx * dx + dz * dz;
            r = 40.0f * (a->scale * a->wide + b->scale * b->wide) + (a->mode == P_DEAD || b->mode == P_DEAD ? 45.0f : 0.0f);
            if (d2 >= r * r) {
                continue;
            }
            d = sqrtf(d2);
            if (d < 1.0f) {
                dx = 1.0f, dz = 0.0f, d = 1.0f;
            }
            push = (r - d) * 0.3f / d;
            gE64Life.apart++;
            if (!FIXED(a)) {
                a->offX -= dx * push * (FIXED(b) ? 2.0f : 1.0f), a->offZ -= dz * push * (FIXED(b) ? 2.0f : 1.0f);
            }
            if (!FIXED(b)) {
                b->offX += dx * push * (FIXED(a) ? 2.0f : 1.0f), b->offZ += dz * push * (FIXED(a) ? 2.0f : 1.0f);
            }
        }
    }
}
#undef FIXED

/* ------------------------------------------------------------------------------------ birds */

static struct Bird *free_bird(void) {
    s32 k;
    for (k = 0; k < LIFE_MAX_BIRDS; k++) {
        if (sBirds[k].mode == B_OFF) {
            return &sBirds[k];
        }
    }
    return NULL;
}

/* a flock of pigeons on a flock spot near Mario; gulls round the water */
/* a flock at spot k of slot s (pigeons on the ground or gulls over water) if it is a good moment: out of view (or the
   level's first fill, when Mario should find his plaza already busy) */
static void spawn_flock(s32 s, s32 k, s32 start, f32 reach) {
    s32 f, n, m;
    struct LifeSlot *L = &sSlots[s];
    struct E64Spot *sp;
    f32 x, z, d2;

    sp = &L->spots[k];
    if (sp->kind != SPOT_FLOCK && sp->kind != SPOT_WATER) {
        return;
    }
    x = sp->x + L->dx, z = sp->z + L->dz;
    d2 = dist2_mario(x, z);
    if (sp->kind == SPOT_FLOCK) {
        if (d2 > reach * reach || (!start && d2 < 600.0f * 600.0f) // (a fill: even at his feet; they fly up)
            || (!start && d2 < 2600.0f * 2600.0f && in_view(x, sp->y, z))) {
            return;
        }
    } else if (d2 > reach * reach * 1.9f) {
        return;
    }
    for (f = 0; f < LIFE_FLOCKS; f++) {
        if (sFlocks[f].on && sFlocks[f].slot == s && sFlocks[f].spot == k) {
            return;
        }
    }
    for (f = 0; f < LIFE_FLOCKS && sFlocks[f].on; f++) {
    }
    if (f == LIFE_FLOCKS) {
        return;
    }
    n = sp->kind == SPOT_FLOCK ? 4 + rnd() % 4 : 2 + rnd() % 2;
    sFlocks[f].on = TRUE;
    sFlocks[f].slot = s, sFlocks[f].spot = k;
    sFlocks[f].x = x, sFlocks[f].y = sp->y, sFlocks[f].z = z;
    sFlocks[f].scared = FALSE;
    for (m = 0; m < n; m++) {
        struct Bird *b = free_bird();
        if (b == NULL) {
            break;
        }
        bzero(b, sizeof(*b));
        b->flock = f;
        if (sp->kind == SPOT_FLOCK) {
            b->kind = 0;
            b->mode = B_GROUND;
            b->x = x + (rndf() - 0.5f) * 220.0f;
            b->z = z + (rndf() - 0.5f) * 220.0f;
            b->floorY = b->y = floor_at(b->x, sp->y, b->z, sp->y);
            b->gx = b->x, b->gz = b->z;
            b->yaw = rnd();
            b->timer = rnd() % 60;
        } else {
            b->kind = 1;
            b->mode = B_CIRCLE;
            b->cx = x, b->cz = z;
            b->radius = 500.0f + rndf() * 600.0f;
            b->gx = rndf() * 6.283f;
            b->floorY = sp->y + 650.0f + rndf() * 500.0f;
            b->vy = (rnd() & 1) ? 0.011f : -0.011f; // (the turning rate, radians a frame)
            b->x = b->cx + b->radius * sinf(b->gx);
            b->z = b->cz + b->radius * cosf(b->gx);
            b->y = b->floorY;
        }
    }
}

static void spawn_birds(s32 start) {
    s32 s, k, pass;

    if (start) {
        // the first fill: every spot in reach, the near ones first (the flocks run out)
        for (pass = 0; pass < 2; pass++) {
            for (s = 0; s < sSlotCount; s++) {
                for (k = 0; sSlots[s].i >= 0 && k < sSlots[s].spotCount; k++) {
                    spawn_flock(s, k, TRUE, pass == 0 ? 1800.0f : 3600.0f);
                }
            }
        }
        return;
    }
    s = rnd() % sSlotCount;
    if (sSlots[s].i < 0 || sSlots[s].spotCount == 0) {
        return;
    }
    spawn_flock(s, rnd() % sSlots[s].spotCount, FALSE, 3600.0f);
}

static void update_bird(struct Bird *b, s32 idx) {
    struct MarioState *m = gMarioState;
    struct Flock *F = &sFlocks[b->flock];
    f32 dx = b->x - m->pos[0], dz = b->z - m->pos[2], d2 = dx * dx + dz * dz;

    if (!F->on || d2 > 6200.0f * 6200.0f) {
        b->mode = B_OFF;
        return;
    }
    switch (b->mode) {
        case B_GROUND: {
            f32 speed = ABS(m->forwardVel), scare = (m->action == ACT_E64_DRIVE || speed > 18.0f) ? 520.0f : 260.0f;
            if (F->scared || (d2 < scare * scare && ABS(b->y - m->pos[1]) < 300.0f)) {
                // up and away, flapping
                f32 d = sqrtf(d2) + 1.0f, a = (rndf() - 0.5f) * 1.2f, ca = cosf(a), sa = sinf(a);
                f32 ux = dx / d, uz = dz / d, h = 11.0f + rndf() * 5.0f;
                F->scared = TRUE;
                b->mode = B_FLY;
                b->vx = (ux * ca - uz * sa) * h;
                b->vz = (ux * sa + uz * ca) * h;
                b->vy = 9.0f + rndf() * 5.0f;
                b->timer = 120 + rnd() % 60;
                b->yaw = atan2s(b->vz, b->vx);
                break;
            }
            // pecking and pottering about
            if (--b->timer <= 0) {
                b->timer = 20 + rnd() % 70;
                if (rnd() & 1) {
                    b->gx = F->x + (rndf() - 0.5f) * 260.0f;
                    b->gz = F->z + (rndf() - 0.5f) * 260.0f;
                }
            }
            {
                f32 gx = b->gx - b->x, gz = b->gz - b->z, gl = sqrtf(gx * gx + gz * gz);
                if (gl > 6.0f) {
                    b->x += gx / gl * 1.4f, b->z += gz / gl * 1.4f;
                    b->yaw = approach_s16_symmetric(b->yaw, atan2s(gz, gx), 0x1000);
                    b->pose = 0;
                    b->y = b->floorY + (((gGlobalTimer + idx * 3) >> 1) & 1) * 1.5f;
                } else {
                    b->pose = ((b->timer >> 3) & 1) ? 1 : 0;
                    b->y = b->floorY;
                }
            }
            if (((gGlobalTimer + idx) & 15) == 0) {
                b->floorY = floor_at(b->x, b->floorY, b->z, b->floorY);
            }
            break;
        }
        case B_FLY:
            b->x += b->vx, b->y += b->vy, b->z += b->vz;
            b->vy = MAX(b->vy - 0.25f, 2.0f);
            b->pose = 2 + ((gGlobalTimer + idx) >> 1 & 1);
            if (--b->timer <= 0) {
                b->mode = B_OFF;
            }
            break;
        case B_CIRCLE:
            b->gx += b->vy;
            b->x = b->cx + b->radius * sinf(b->gx);
            b->z = b->cz + b->radius * cosf(b->gx);
            b->y = b->floorY + 40.0f * sinf(b->gx * 3.0f + idx);
            b->yaw = b->vy > 0.0f ? atan2s(-sinf(b->gx), cosf(b->gx)) : atan2s(sinf(b->gx), -cosf(b->gx));
            // (a few beats now and then, gliding between)
            b->pose = (((gGlobalTimer + idx * 37) & 127) < 24) ? 1 + ((gGlobalTimer >> 2) & 1) : 0;
            break;
    }
}

static void update_flocks(void) {
    s32 f, k;
    f32 d2;

    for (f = 0; f < LIFE_FLOCKS; f++) {
        struct Flock *F = &sFlocks[f];
        s32 alive = 0;
        if (!F->on) {
            continue;
        }
        for (k = 0; k < LIFE_MAX_BIRDS; k++) {
            alive += sBirds[k].mode != B_OFF && sBirds[k].flock == f;
        }
        d2 = dist2_mario(F->x, F->z);
        if (alive == 0 || d2 > 6000.0f * 6000.0f || (d2 > 4000.0f * 4000.0f && !in_view(F->x, F->y, F->z))) {
            // (gone, or far behind: the slot is wanted where Mario is now)
            for (k = 0; k < LIFE_MAX_BIRDS; k++) {
                if (sBirds[k].flock == f) {
                    sBirds[k].mode = B_OFF;
                }
            }
            F->on = FALSE;
        }
    }
}

/* ------------------------------------------------------------------------------------ traffic */

#define CAR_HALF_LENGTH 250.0f
#define CAR_HALF_WIDTH  95.0f

static void car_place(struct Traffic *c) {
    struct WayPts wp;
    f32 x, y, z, nx, nz, ml;
    struct Object *obj = c->obj;
    s16 yaw;

    way_pts(c->slot, c->way, &wp);
    // the lane: to the right of travel (way right = +lat when going 0 -> 1)
    way_at(&wp, c->along, c->lane * c->dir, &x, &y, &z);
    // ease (corners round off; a lane change glides)
    nx = (x - c->x) * 0.3f, nz = (z - c->z) * 0.3f;
    ml = sqrtf(nx * nx + nz * nz);
    if (ml > c->speed * 1.3f + 1.0f) {
        nx *= (c->speed * 1.3f + 1.0f) / ml, nz *= (c->speed * 1.3f + 1.0f) / ml;
    }
    c->x += nx, c->z += nz;
    if (ml > 0.2f) {
        yaw = atan2s(nz, nx);
        c->yaw = approach_s16_symmetric(c->yaw, yaw, 0x300);
    }
    obj->oPosX = c->x, obj->oPosZ = c->z;
    obj->oPosY = floor_at(c->x, obj->oPosY, c->z, y);
    obj->oFaceAngleYaw = obj->oMoveAngleYaw = c->yaw;
    obj->oForwardVel = c->speed;
}

/* how far ahead (in its lane) the nearest thing it must stop for is */
static f32 car_clear_ahead(struct Traffic *c, s32 *forMario) {
    struct MarioState *m = gMarioState;
    f32 fx = sins(c->yaw), fz = coss(c->yaw), best = 1.0e9f, a, s;
    s32 k;

    *forMario = FALSE;
    // Mario (on foot or in his car)
    {
        f32 dx = m->pos[0] - c->x, dz = m->pos[2] - c->z;
        a = dx * fx + dz * fz;
        s = dx * fz - dz * fx;
        if (a > 0.0f && ABS(s) < CAR_HALF_WIDTH + 110.0f && ABS(m->pos[1] - c->obj->oPosY) < 400.0f) {
            best = a, *forMario = TRUE;
        }
    }
    // people crossing
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        f32 dx, dz;
        if (p->mode == P_OFF || p->mode == P_DEAD) {
            continue;   // (a body on the road: the cars drive on)
        }
        dx = p->x - c->x, dz = p->z - c->z;
        a = dx * fx + dz * fz;
        s = dx * fz - dz * fx;
        if (a > 0.0f && a < best && ABS(s) < CAR_HALF_WIDTH + 50.0f) {
            best = a;
        }
    }
    // the cars in front (not while unsticking)
    if (c->ghost <= 0) {
        for (k = 0; k < LIFE_MAX_CARS; k++) {
            struct Traffic *q = &sCars[k];
            f32 dx, dz;
            if (q == c || q->obj == NULL) {
                continue;
            }
            dx = q->x - c->x, dz = q->z - c->z;
            a = dx * fx + dz * fz;
            s = dx * fz - dz * fx;
            if (a > 0.0f && ABS(s) < CAR_HALF_WIDTH * 2.2f && a - 290.0f < best) {
                best = a - 290.0f;
                *forMario = FALSE;
            }
        }
    }
    return best;
}

static void update_car(struct Traffic *c) {
    struct WayPts wp;
    f32 clear, target, endLeft;
    s32 forMario;

    if (c->obj == NULL) {
        return;
    }
    if (c->obj->activeFlags == ACTIVE_FLAG_DEACTIVATED || dist2_mario(c->x, c->z) > CAR_KEEP * CAR_KEEP) {
        if (c->obj->activeFlags != ACTIVE_FLAG_DEACTIVATED) {
            obj_mark_for_deletion(c->obj);
        }
        c->obj = NULL;
        return;
    }
    if (c->obj->oE64CarWreck) {
        // hit by the jet (e64_car.c): off its way for good -- thrown, then a wreck where it lies (the others stop
        // behind it, then go round it: car_clear_ahead's ghosting)
        if (c->obj->oE64CarWreck == 1) {
            e64_car_wreck_step(c->obj);
        }
        c->x = c->obj->oPosX, c->z = c->obj->oPosZ, c->yaw = c->obj->oFaceAngleYaw;
        c->speed = 0.0f;
        return;
    }
    way_pts(c->slot, c->way, &wp);
    clear = car_clear_ahead(c, &forMario);
    // the speed: cruise, slower towards a bend (the end of the way), a stop before what is ahead
    target = c->cruise;
    endLeft = c->dir > 0 ? wp.len - c->along : c->along;
    if (endLeft < 500.0f) {
        target = MIN(target, 9.0f + endLeft * 0.03f);
    }
    if (clear < 1300.0f) {
        target = MIN(target, MAX(0.0f, (clear - 330.0f) * 0.045f));
    }
    if (target > c->speed) {
        c->speed = MIN(target, c->speed + 0.45f);
    } else {
        c->speed = MAX(target, c->speed - 1.6f);
    }
    // stuck behind another car (a jam at a junction): after a while ignore the cars, or go if out of sight
    if (c->speed < 0.5f && !forMario && clear < 1300.0f) {
        if (++c->waited > 150) {
            if (!in_view(c->x, c->obj->oPosY + 100.0f, c->z) || dist2_mario(c->x, c->z) > 5000.0f * 5000.0f) {
                obj_mark_for_deletion(c->obj);
                c->obj = NULL;
                return;
            }
            c->ghost = 90;
            c->waited = 0;
        }
    } else {
        c->waited = 0;
    }
    if (c->ghost > 0) {
        c->ghost--;
    }
    c->along += c->speed * c->dir;
    if (c->along < 0.0f || c->along > wp.len) {
        f32 ex = c->dir > 0 ? wp.x1 : wp.x0, ez = c->dir > 0 ? wp.z1 : wp.z0;
        s32 ns, nw, nd;
        if (next_way(c->slot, c->way, ex, ez, WAY_DRIVE, TRUE, &ns, &nw, &nd, wp.ux * c->dir, wp.uz * c->dir)) {
            c->slot = ns, c->way = nw, c->dir = nd;
            way_pts(ns, nw, &wp);
            c->along = nd > 0 ? 0.0f : wp.len;
            c->lane = (sSlots[ns].ways[nw].flags & WAY_ONEWAY) ? 0.0f : (f32) sSlots[ns].ways[nw].lane * 8.0f;
        } else {
            // a dead end: round it goes (the other lane)
            if (!(sSlots[c->slot].ways[c->way].flags & WAY_ONEWAY)) {
                c->dir = -c->dir;
                c->along = CLAMP(c->along, 0.0f, wp.len);
                c->speed = 2.0f;
            } else {
                obj_mark_for_deletion(c->obj);
                c->obj = NULL;
                return;
            }
        }
    }
    car_place(c);
    c->spin += (s16) (c->speed * 120.0f);
    c->obj->oE64TrafficSpin = c->spin;
}

static void spawn_car(void) {
    s32 k, s, w, tries;
    struct Traffic *c = NULL;
    struct WayPts wp;
    f32 x, y, z, d2;

    for (k = 0; k < LIFE_MAX_CARS; k++) {
        if (sCars[k].obj == NULL) {
            c = &sCars[k];
            break;
        }
    }
    if (c == NULL || k >= sWantCars) {
        return;
    }
    for (tries = 0; tries < 4; tries++) {
        const struct E64Way *W;
        s32 dir, q, clash = FALSE;
        f32 lane;
        s = rnd() % sSlotCount;
        if (sSlots[s].i < 0 || sSlots[s].wayCount == 0) {
            continue;
        }
        w = rnd() % sSlots[s].wayCount;
        W = &sSlots[s].ways[w];
        if (!(W->flags & WAY_DRIVE)) {
            continue;
        }
        way_pts(s, w, &wp);
        dir = (W->flags & WAY_ONEWAY) ? 1 : ((rnd() & 1) ? 1 : -1);
        lane = (W->flags & WAY_ONEWAY) ? 0.0f : W->lane * 8.0f;
        way_at(&wp, wp.len * 0.5f, lane * dir, &x, &y, &z);
        d2 = dist2_mario(x, z);
        if (d2 > CAR_SPAWN_MAX * CAR_SPAWN_MAX || d2 < CAR_SPAWN_MIN * CAR_SPAWN_MIN) {
            continue;
        }
        if (d2 < 5500.0f * 5500.0f && in_view(x, y + 100.0f, z)) {
            continue;
        }
        for (q = 0; q < LIFE_MAX_CARS; q++) {
            if (sCars[q].obj != NULL && (sCars[q].x - x) * (sCars[q].x - x) + (sCars[q].z - z) * (sCars[q].z - z) < 1200.0f * 1200.0f) {
                clash = TRUE;
            }
        }
        if (clash) {
            continue;
        }
        y = floor_at(x, y, z, y);
        c->obj = spawn_object_abs_with_rot(gMarioObject, 0, MODEL_E64_CAR, bhvE64Traffic, (s16) x, (s16) y, (s16) z, 0, 0, 0);
        if (c->obj == NULL) {
            return;
        }
        c->obj->oPosX = x, c->obj->oPosY = y, c->obj->oPosZ = z;
        c->obj->oBhvParams2ndByte = e64_car_pick_paint(rnd());
        c->slot = s, c->way = w, c->dir = dir;
        c->along = wp.len * 0.5f;
        c->lane = lane;
        c->x = x, c->z = z;
        c->yaw = atan2s(wp.uz * dir, wp.ux * dir);
        c->cruise = 16.0f + rndf() * 9.0f;
        c->speed = c->cruise * 0.6f;
        c->waited = c->ghost = 0;
        car_place(c);
        gE64Life.carSpawns++;
        return;
    }
}

void bhv_e64_traffic_init(void) {
    o->collisionData = segmented_to_virtual(e64_car_collision);
    o->oCollisionDistance = 1200.0f;
    o->oAnimState = 1;  // (lights on)
}

void bhv_e64_traffic_loop(void) {
    // (moved by e64_life_update; here only its collision, so Mario's step sees it where it is)
    vec3f_set(o->header.gfx.scale, 1.0f, 1.0f, 1.0f);
    if (o->oE64CarWreck != 1) {
        load_object_collision_model();      // (thrown by the jet: no solid in the air)
    }
}

/* ------------------------------------------------------------------------------------ the frame */

static void drop_all(void) {
    s32 k;

    for (k = 0; k < LIFE_PEOPLE; k++) {
        sPeople[k].mode = P_OFF;
    }
    for (k = 0; k < LIFE_MAX_BLOOD; k++) {
        sBlood[k].on = FALSE;
    }
    for (k = 0; k < LIFE_MAX_BIRDS; k++) {
        sBirds[k].mode = B_OFF;
    }
    for (k = 0; k < LIFE_FLOCKS; k++) {
        sFlocks[k].on = FALSE;
    }
    for (k = 0; k < LIFE_MAX_CARS; k++) {
        if (sCars[k].obj != NULL) {
            obj_mark_for_deletion(sCars[k].obj);
            sCars[k].obj = NULL;
        }
    }
    for (k = 0; k < LIFE_SLOTS; k++) {
        bzero(sSlots[k].spotTaken, sizeof(sSlots[k].spotTaken));
    }
}

/* (e64_world.c) the frame moved by (dx, dz): the agents with it (the cars are objects: moved there) */
void e64_life_shift(f32 dx, f32 dz) {
    s32 k;

    for (k = 0; k < LIFE_PEOPLE; k++) {
        sPeople[k].x -= dx, sPeople[k].z -= dz;
        sPeople[k].poolX -= dx, sPeople[k].poolZ -= dz;
    }
    for (k = 0; k < LIFE_MAX_BLOOD; k++) {
        sBlood[k].x -= dx, sBlood[k].z -= dz;
    }
    for (k = 0; k < LIFE_MAX_BIRDS; k++) {
        sBirds[k].x -= dx, sBirds[k].z -= dz;
        sBirds[k].gx -= sBirds[k].mode == B_GROUND ? dx : 0.0f;
        sBirds[k].gz -= sBirds[k].mode == B_GROUND ? dz : 0.0f;
        sBirds[k].cx -= dx, sBirds[k].cz -= dz;
    }
    for (k = 0; k < LIFE_FLOCKS; k++) {
        sFlocks[k].x -= dx, sFlocks[k].z -= dz;
    }
    for (k = 0; k < LIFE_MAX_CARS; k++) {
        sCars[k].x -= dx, sCars[k].z -= dz;
    }
}

/* (bhvE64Manager, every frame before Mario) */
void e64_life_update(void) {
    s32 k, n, start;
    u32 t0;

    if (!sOn || sSlotCount == 0 || gMarioState->marioObj == NULL) {
        return;
    }
    t0 = osGetCount();
    update_slots();
    start = gE64Life.frames < 4 || gE64Life.fill > 0;
    if (gE64Life.frames == 2 || (sWorld && gE64World.recentres != gE64Life.lastRecentres)
        || (!sWorld && dist2_mario(gE64Life.lastX, gE64Life.lastZ) > 1500.0f * 1500.0f)) {
        gE64Life.lastRecentres = gE64World.recentres;
        gE64Life.fill = 45; // (fill the place at once: the first frames, after a teleport)
    }
    gE64Life.frames++;
    gE64Life.lastX = gMarioState->pos[0], gE64Life.lastZ = gMarioState->pos[2];
    if (gE64Life.fill > 0) {
        gE64Life.fill--;
    }
    // new people, birds and cars: a few tries a frame
    n = count_people();
    if (n < sWantPeople) {
        if ((rnd() % 5) == 0) {
            spawn_still(start);
        } else {
            spawn_walker(start);
        }
    }
    if (start || (gGlobalTimer & 7) == 0) {
        spawn_birds(start);
    }
    if ((gGlobalTimer & 3) == 1 && !start) {
        spawn_car();
    }
    hits_this_frame();
    plane_life();
    // (the agents' turns: who is closing in, winding up or striking now)
    sStrikers = 0, gE64Life.fighting = 0;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        struct Person *p = &sPeople[k];
        if (p->mode == P_FIGHT) {
            gE64Life.fighting++;
            sStrikers += p->fightRole == FR_CLOSE || p->fightRole == FR_WIND || p->fightRole == FR_SWING;
        } else {
            p->fightArm = 0;
        }
    }
    if (sFightGap > 0) {
        sFightGap--;
    }
    for (k = 0; k < LIFE_PEOPLE; k++) {
        if (sPeople[k].mode != P_OFF) {
            update_person(&sPeople[k], k);
        }
    }
    gE64Life.strikers = sStrikers;
    gE64Life.maxStrikers = MAX(gE64Life.maxStrikers, sStrikers);
    if (sStopFrames > 0 && --sStopFrames == 0) {
        sStopWho[0] = sStopWho[1] = NULL;
    }
    people_apart();
    update_blood();
    gE64Life.bodies = gE64Life.fleeing = 0;
    for (k = 0; k < LIFE_PEOPLE; k++) {
        gE64Life.bodies += sPeople[k].mode == P_DEAD;
        gE64Life.fleeing += sPeople[k].mode == P_FLEE;
    }
    for (k = 0; k < LIFE_MAX_BIRDS; k++) {
        if (sBirds[k].mode != B_OFF) {
            update_bird(&sBirds[k], k);
        }
    }
    update_flocks();
    for (k = 0; k < LIFE_MAX_CARS; k++) {
        update_car(&sCars[k]);
    }
    gE64Life.people = count_people();
    {
        f32 best = 1.0e12f, d2;
        gE64Life.nearMode = 0;
        for (k = 0; k < LIFE_PEOPLE; k++) {
            struct Person *p = &sPeople[k];
            if (p->mode == P_OFF || (d2 = dist2_mario(p->x, p->z)) > best) {
                continue;
            }
            best = d2;
            gE64Life.nearX = p->x, gE64Life.nearY = p->y, gE64Life.nearZ = p->z;
            gE64Life.nearMode = p->mode;
            gE64Life.nearYaw = p->yaw;
        }
    }
    gE64Life.cars = 0;
    gE64Life.carMode = 0;
    {
        f32 best = 1.0e12f, d2;
        for (k = 0; k < LIFE_MAX_CARS; k++) {
            if (sCars[k].obj == NULL) {
                continue;
            }
            gE64Life.cars++;
            if ((d2 = dist2_mario(sCars[k].x, sCars[k].z)) < best) {
                best = d2;
                gE64Life.carX = sCars[k].x, gE64Life.carY = sCars[k].obj->oPosY, gE64Life.carZ = sCars[k].z;
                gE64Life.carSpeed = sCars[k].speed;
                gE64Life.carMode = 1;
            }
        }
    }
    gE64Life.birds = 0;
    gE64Life.birdMode = 0;
    {
        f32 best = 1.0e12f, d2;
        for (k = 0; k < LIFE_MAX_BIRDS; k++) {
            if (sBirds[k].mode == B_OFF) {
                continue;
            }
            gE64Life.birds++;
            if ((d2 = dist2_mario(sBirds[k].x, sBirds[k].z)) < best) {
                best = d2;
                gE64Life.birdX = sBirds[k].x, gE64Life.birdY = sBirds[k].y, gE64Life.birdZ = sBirds[k].z;
                gE64Life.birdMode = sBirds[k].mode;
            }
        }
    }
    gE64Life.ways = 0;
    for (k = 0; k < sSlotCount; k++) {
        gE64Life.ways += sSlots[k].i >= 0 ? sSlots[k].wayCount : 0;
    }
    gE64Life.updateTicks = osGetCount() - t0;
}

/* ------------------------------------------------------------------------------------ drawing */

static Gfx *life_mtx_w(Gfx *g, f32 x, f32 y, f32 z, s16 yaw, f32 s, f32 w) {
    Mtx *m = alloc_display_list(sizeof(Mtx));
    Mat4 f;
    f32 c = coss(yaw) * s * w, sn = sins(yaw) * s * w;

    if (m == NULL) {
        return NULL;
    }
    f[0][0] = c, f[0][1] = 0.0f, f[0][2] = -sn, f[0][3] = 0.0f;
    f[1][0] = 0.0f, f[1][1] = s, f[1][2] = 0.0f, f[1][3] = 0.0f;
    f[2][0] = sn, f[2][1] = 0.0f, f[2][2] = c, f[2][3] = 0.0f;
    f[3][0] = x, f[3][1] = y, f[3][2] = z, f[3][3] = 1.0f;
    mtxf_to_mtx(m, f);
    gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    return g;
}

#define life_mtx(g, x, y, z, yaw, s) life_mtx_w(g, x, y, z, yaw, s, 1.0f)
static u8 sPrimA = 255;   // (a body fading out: its alpha)
#define PRIM(g, c) gDPSetPrimColor((g)++, 0, 0, (c)[0], (c)[1], (c)[2], sPrimA)

/* a body falling back / lying: turned about its feet by `tilt` (0 standing .. 0x4000 on its back) after the yaw */
static Gfx *life_mtx_lie(Gfx *g, f32 x, f32 y, f32 z, s16 yaw, s16 tilt, f32 s, f32 w) {
    Mtx *m = alloc_display_list(sizeof(Mtx));
    Mat4 f;
    f32 c = coss(yaw), sn = sins(yaw), ct = coss(tilt), st = sins(tilt);

    if (m == NULL) {
        return NULL;
    }
    f[0][0] = c * s * w, f[0][1] = 0.0f, f[0][2] = -sn * s * w, f[0][3] = 0.0f;
    f[1][0] = -st * sn * s, f[1][1] = ct * s, f[1][2] = -st * c * s, f[1][3] = 0.0f;
    f[2][0] = ct * sn * s * w, f[2][1] = st * s * w, f[2][2] = ct * c * s * w, f[2][3] = 0.0f;
    f[3][0] = x, f[3][1] = y, f[3][2] = z, f[3][3] = 1.0f;
    mtxf_to_mtx(m, f);
    gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    return g;
}

/* a decal lying on a floor of normal n (the blood pool), turned by yaw in it, scaled by s */
static Gfx *life_mtx_floor(Gfx *g, f32 x, f32 y, f32 z, const f32 *n, s16 yaw, f32 s) {
    Mtx *m = alloc_display_list(sizeof(Mtx));
    Mat4 f;
    f32 az, l, bx, by, bz, c = coss(yaw), sn = sins(yaw);

    if (m == NULL) {
        return NULL;
    }
    // a: in the floor, across z (n x (0, 0, 1), normalised); b = a x n (in the floor, along z)
    az = 0.0f;
    l = sqrtf(n[1] * n[1] + n[0] * n[0]);
    {
        f32 axx = l > 1.0e-3f ? n[1] / l : 1.0f, axy = l > 1.0e-3f ? -n[0] / l : 0.0f;
        bx = axy * n[2] - az * n[1], by = az * n[0] - axx * n[2], bz = axx * n[1] - axy * n[0];
        // (turned by yaw within the floor)
        f[0][0] = (axx * c - bx * sn) * s, f[0][1] = (axy * c - by * sn) * s, f[0][2] = (az * c - bz * sn) * s;
        f[2][0] = (axx * sn + bx * c) * s, f[2][1] = (axy * sn + by * c) * s, f[2][2] = (az * sn + bz * c) * s;
    }
    f[1][0] = n[0] * s, f[1][1] = n[1] * s, f[1][2] = n[2] * s;
    f[0][3] = f[1][3] = f[2][3] = 0.0f;
    f[3][0] = x, f[3][1] = y, f[3][2] = z, f[3][3] = 1.0f;
    mtxf_to_mtx(m, f);
    gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    return g;
}

static f32 sCamX, sCamY, sCamZ, sFwdX, sFwdY, sFwdZ;

/* the camera-space depth (forward distance) and the plain distance; FALSE if it cannot be seen */
static s32 visible(f32 x, f32 y, f32 z, f32 range, f32 *dist) {
    f32 dx = x - sCamX, dy = y - sCamY, dz = z - sCamZ, fwd = dx * sFwdX + dy * sFwdY + dz * sFwdZ, d2;

    if (fwd < -250.0f) {
        return FALSE;
    }
    d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > range * range) {
        return FALSE;
    }
    // (a cone a bit wider than the widest field of view)
    if (fwd * fwd < d2 * 0.3f && d2 > 300.0f * 300.0f) {
        return FALSE;
    }
    *dist = sqrtf(d2);
    return TRUE;
}

/* a child's head: 1.22 times about the neck (a child is a small person with a big head) */
static Gfx *kid_head_mtx(Gfx *g) {
    Mtx *m = alloc_display_list(sizeof(Mtx));
    Mat4 f;
    const f32 k = LIFE_KID_HEAD;

    if (m == NULL) {
        return NULL;
    }
    bzero(f, sizeof(f));
    f[0][0] = f[1][1] = f[2][2] = k;
    f[3][1] = LIFE_NECK_Y * (1.0f - k);
    f[3][3] = 1.0f;
    mtxf_to_mtx(m, f);
    gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    return g;
}

static Gfx *draw_person(Gfx *g, struct Person *p, f32 dist) {
    static const u8 sWhite[3] = { 255, 255, 255 };
    s32 pose = p->pose, sit, over, lod, arms, dead = p->mode == P_DEAD, lying = dead || (p->mode == P_DOWN && p->deadT < DOWN_LIE + DOWN_RISE);
    const Gfx *armS, *armF, *armH;

    // the arms up (startled, hurt, screaming as they run: the legs keep running)
    arms = pose;
    if (p->holdPose > 0) {
        arms = p->mode == P_SIT ? LIFE_POSE_SIT : LIFE_POSE_CHEER;
        if (p->mode != P_FLEE) {
            pose = arms;
        }
    }
    // near or far, with hysteresis: a person at the edge does not swap models as the camera bobs
    lod = p->lod == 0 ? dist > PEOPLE_NEAR + PEOPLE_LOD_GAP : dist >= PEOPLE_NEAR - PEOPLE_LOD_GAP;
    if (p->lod != 2 && p->lod != lod) {
        gE64Life.lodSwaps++;
    }
    p->lod = lod;
    if (lying) {
        // falling back about the feet (faster and faster), then lying on the back, lifted by its depth (knocked down:
        // up again, the tilt back to standing over DOWN_RISE frames)
        f32 t = MIN((f32) p->deadT / (f32) BODY_FALL, 1.0f);
        s16 tilt = (s16) ((f32) (p->deadT >= BODY_FALL ? p->lieTilt : 0x4000) * t * t);
        if (!dead && p->deadT > DOWN_LIE) {
            f32 u = 1.0f - (f32) (p->deadT - DOWN_LIE) / (f32) DOWN_RISE;
            tilt = (s16) (0x4000 * u * u);
            pose = arms = u > 0.5f ? pose : LIFE_POSE_STAND;
        }
        g = life_mtx_lie(g, p->x, p->y + (LIFE_LIE_LIFT * sins(tilt) + p->hop) * p->scale, p->z, p->yaw, tilt, p->scale, p->wide);
    } else {
        // (every pose stands on its lowest shoe: walking, that is the bob)
        g = life_mtx_w(g, p->x, p->y + (sLifePoseLift[pose] + p->hop) * p->scale, p->z, p->yaw, p->scale, p->wide);
    }
    if (g == NULL) {
        return NULL;
    }
    if (lod == 0) {
        sit = pose == LIFE_POSE_SIT;
        over = p->outfit == OUT_COAT || p->outfit == OUT_DRESS || p->outfit == OUT_SKIRT || p->outfit >= OUT_ROBE;
        // legs and the trousers' top (sitting in a skirt, a dress or a coat: it lies over the thighs)
        PRIM(g, p->col[(sit && over) ? LC_OVER : LC_THIGH]);
        gSPDisplayList(g++, sLife_thigh[pose]);
        PRIM(g, p->col[LC_THIGH]);
        gSPDisplayList(g++, sLifeHips[p->body]);
        PRIM(g, p->col[LC_SHIN]);
        gSPDisplayList(g++, sLife_shin[pose]);
        PRIM(g, p->col[LC_SHOE]);
        gSPDisplayList(g++, sLife_shoe[pose]);
        // body
        PRIM(g, p->col[LC_TOP]);
        gSPDisplayList(g++, sLifeTorso[p->body]);
        if (over && !sit) {
            PRIM(g, p->col[LC_OVER]);
            gSPDisplayList(g++, p->outfit == OUT_COAT ? life_coat_dl : p->outfit == OUT_ROBE ? life_robe_dl
                                : p->outfit == OUT_BELL ? life_bell_dl : life_skirt_dl);
        }
        // regional dress: the obi, the braces, the apron, the pallu, the sporran (their own colour)
        if (p->garb != GARB_NONE) {
            const Gfx *x = NULL;
            switch (p->garb) {
                case GARB_KIMONO: x = sLifeObi[p->body]; break;
                case GARB_LEDERHOSEN: x = sLifeBraces[p->body]; break;
                case GARB_DIRNDL: x = sit ? NULL : life_apron_dl; break;
                case GARB_SARI: x = sLifePallu[p->body]; break;
                case GARB_KILT: x = sit ? NULL : life_sporran_dl; break;
                case GARB_BLACKHAT: case GARB_KIPPA: x = life_shirtv_dl; break;
            }
            if (x != NULL) {
                PRIM(g, p->extra);
                gSPDisplayList(g++, x);
            }
        }
        // agents: the jacket's skirt over the hips; the FBI letters (yellow) or the suit's white shirt V and its tie
        if (IS_AGENT(p)) {
            static const u8 sShirtV[3] = { 240, 240, 236 };
            if (!sit) {
                PRIM(g, p->col[LC_OVER]);
                gSPDisplayList(g++, sLifeJacket[p->body]);
            }
            if (p->garb == GARB_FBI) {
                PRIM(g, p->extra);
                gSPDisplayList(g++, sLifeFbi[p->body]);
            } else {
                PRIM(g, sShirtV);
                gSPDisplayList(g++, life_shirtv_dl);
                PRIM(g, p->extra);
                gSPDisplayList(g++, life_tie_dl);
            }
        }
        // arms (the right one holds an umbrella or carries a bag)
        armS = sLife_sleeve[arms][1], armF = sLife_fore[arms][1], armH = sLife_hand[arms][1];
        if (arms != LIFE_POSE_CHEER && !sit && !dead) {
            if (p->acc == LIFE_ACC_UMBRELLA) {
                armS = life_hold_sleeveR_dl, armF = life_hold_foreR_dl, armH = life_hold_handR_dl;
            } else if (p->acc == LIFE_ACC_HANDBAG || p->acc == LIFE_ACC_SHOPPING) {
                armS = life_carry_sleeveR_dl, armF = life_carry_foreR_dl, armH = life_carry_handR_dl;
            }
        }
        // an agent's striking arm with the baton: the wind-up over the shoulder, the strike swung through
        if (IS_AGENT(p) && p->fightArm != 0 && !sit && !lying) {
            static const u8 sBaton[3] = { 24, 24, 26 };
            const s32 strike = p->fightArm == 2;
            armS = strike ? life_strike_sleeveR_dl : life_wind_sleeveR_dl;
            armF = strike ? life_strike_foreR_dl : life_wind_foreR_dl;
            armH = strike ? life_strike_handR_dl : life_wind_handR_dl;
            PRIM(g, sBaton);
            gSPDisplayList(g++, strike ? life_baton_strike_dl : life_baton_wind_dl);
        }
        PRIM(g, p->col[LC_SLEEVE]);
        gSPDisplayList(g++, sLife_sleeve[arms][0]);
        gSPDisplayList(g++, armS);
        PRIM(g, p->col[LC_FORE]);
        gSPDisplayList(g++, sLife_fore[arms][0]);
        gSPDisplayList(g++, armF);
        // carried (a held bag or umbrella only where the arm holds it; the dead drop theirs, a bag on the back stays)
        if (p->acc != LIFE_ACC_NONE && (armS != sLife_sleeve[arms][1] || p->acc == LIFE_ACC_SHOULDERBAG || (p->acc == LIFE_ACC_BACKPACK && !dead))) {
            PRIM(g, p->col[LC_ACC]);
            gSPDisplayList(g++, sLifeAcc[p->acc]);
        }
        // mitten hands and the head (skin)
        PRIM(g, p->col[LC_SKIN]);
        gSPDisplayList(g++, sLife_hand[arms][0]);
        gSPDisplayList(g++, armH);
        if (p->kid) {
            g = kid_head_mtx(g);
            if (g == NULL) {
                return NULL;
            }
        }
        gSPDisplayList(g++, life_head_dl);
        PRIM(g, p->col[LC_HAIR]);
        gSPDisplayList(g++, sLifeHair[p->hair]);
        if (p->hair == LIFE_HAIR_GHUTRA) {
            static const u8 sAgal[3] = { 24, 22, 22 };
            PRIM(g, sAgal);
            gSPDisplayList(g++, life_agal_dl);
        }
        if (p->garb == GARB_BLACKHAT || p->garb == GARB_KIPPA) {
            // the beard and the side locks (the hair's colour), the black hat or the kippa
            static const u8 sHatBlack[3] = { 22, 22, 24 };
            gSPDisplayList(g++, life_beard_dl);
            PRIM(g, sHatBlack);
            gSPDisplayList(g++, p->garb == GARB_BLACKHAT ? life_homburg_dl : life_kippa_dl);
        }
        if (dist < PEOPLE_FACE) {
            // the eyes: vertex coloured (white, dark pupils; the dead: crosses), the prim white (agents alive: dark
            // sunglasses instead; the Secret Service's earpiece)
            PRIM(g, sWhite);
            gSPDisplayList(g++, dead && p->deadT > 3 ? life_face_dead_dl : IS_AGENT(p) ? life_shades_dl : life_face_dl);
            if (p->garb == GARB_SECRET) {
                gSPDisplayList(g++, life_earpiece_dl);
            }
        }
        if (p->kid) {
            gSPPopMatrix(g++, G_MTX_MODELVIEW);
        }
    } else {
        // far: the same person in a fifth of the triangles (no face), the legs in two strides
        s32 k = pose % 6;
        PRIM(g, p->col[LC_THIGH]);
        gSPDisplayList(g++, ((p->mode == P_WALK || p->mode == P_FLEE) && pose < LIFE_WALK_FRAMES && k >= 2 && k <= 4) ? life_far_legs1_dl : life_far_legs0_dl);
        PRIM(g, p->col[LC_TOP]);
        gSPDisplayList(g++, life_far_top_dl);
        PRIM(g, p->col[p->hair == LIFE_HAIR_NIQAB ? LC_HAIR : LC_SKIN]);  // (the niqab: covered)
        gSPDisplayList(g++, life_far_head_dl);
        PRIM(g, p->col[LC_HAIR]);
        gSPDisplayList(g++, life_far_hair_dl);
    }
    gSPPopMatrix(g++, G_MTX_MODELVIEW);
    return g;
}

/* the people and birds (GEO_ASM in the level's geo layout: LAYER_OPAQUE draws them, LAYER_TRANSPARENT_DECAL their
   shadows) */
Gfx *e64_geo_life(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    s32 layer = ((struct GraphNodeGenerated *) node)->parameter & 7;
    Gfx *dl, *g, *end;
    s32 k, n, maxCmds;
    f32 d, l;
    u8 white[3] = { 255, 255, 255 };

    if (callContext != GEO_CONTEXT_RENDER || !sOn || gCurGraphNodeCamera == NULL) {
        return NULL;
    }
    if (e64_map_hides_world()) {
        return NULL;
    }
    sCamX = gCurGraphNodeCamera->pos[0], sCamY = gCurGraphNodeCamera->pos[1], sCamZ = gCurGraphNodeCamera->pos[2];
    sFwdX = gCurGraphNodeCamera->focus[0] - sCamX;
    sFwdY = gCurGraphNodeCamera->focus[1] - sCamY;
    sFwdZ = gCurGraphNodeCamera->focus[2] - sCamZ;
    l = sqrtf(sFwdX * sFwdX + sFwdY * sFwdY + sFwdZ * sFwdZ);
    if (l < 1.0f) {
        return NULL;
    }
    sFwdX /= l, sFwdY /= l, sFwdZ /= l;
    node->flags = (node->flags & 0xFF) | (layer << 8);

    // (as many commands as this frame needs: a person ~46 (an agent ~54) + a fade's 6, a bird or a drop 4, a shadow
    // or a pool 5)
    for (k = 0, n = 0; k < LIFE_PEOPLE; k++) {
        n += sPeople[k].mode != P_OFF;
    }
    maxCmds = 24 + n * 62 + LIFE_MAX_BIRDS * 4 + LIFE_MAX_BLOOD * 4;
    dl = g = alloc_display_list(sizeof(Gfx) * maxCmds);
    if (dl == NULL) {
        return NULL;
    }
    end = dl + maxCmds - 8;
    gDPPipeSync(g++);
    if (layer == LAYER_TRANSPARENT_DECAL) {
        // soft round shadows under the people close by
        gSPTexture(g++, 0, 0, 0, G_TX_RENDERTILE, G_OFF);
        gDPSetCycleType(g++, G_CYC_1CYCLE);
        gDPSetRenderMode(g++, G_RM_AA_ZB_XLU_DECAL, G_RM_AA_ZB_XLU_DECAL2);
        gSPClearGeometryMode(g++, G_LIGHTING | G_FOG | G_CULL_BACK);
        // (the colour the vertices', the alpha theirs x the prim's: a pool fading with its body; a shadow is black)
        gDPSetCombineLERP(g++, 0, 0, 0, SHADE, SHADE, 0, PRIMITIVE, 0, 0, 0, 0, SHADE, SHADE, 0, PRIMITIVE, 0);
        gDPSetPrimColor(g++, 0, 0, 255, 255, 255, 255);
        // the blood pools under the bodies (decals: on the floor, no z-fighting), spreading
        for (k = 0; k < LIFE_PEOPLE && g < end - 6; k++) {
            struct Person *p = &sPeople[k];
            if (p->mode != P_DEAD || p->poolS <= 0.0f || !visible(p->poolX, p->poolY, p->poolZ, PEOPLE_DRAW, &d)) {
                continue;
            }
            gDPSetPrimColor(g++, 0, 0, 255, 255, 255, p->fade > 0 ? 255 - p->fade * 255 / (BODY_FADE + 1) : 255);
            g = life_mtx_floor(g, p->poolX, p->poolY + 1.0f, p->poolZ, p->poolN, (s16) (k * 0x2F00), p->poolS);
            if (g == NULL) {
                return NULL;
            }
            gSPDisplayList(g++, life_blood_pool_dl);
            gSPPopMatrix(g++, G_MTX_MODELVIEW);
        }
        gDPSetPrimColor(g++, 0, 0, 255, 255, 255, 255);
        for (k = 0; k < LIFE_PEOPLE && g < end; k++) {
            struct Person *p = &sPeople[k];
            if (p->mode == P_OFF || p->mode == P_DEAD || (p->mode == P_DOWN && p->deadT < DOWN_LIE + DOWN_RISE)
                || !visible(p->x, p->y, p->z, SHADOW_DRAW, &d)) {
                continue;
            }
            g = life_mtx(g, p->x, p->y + 1.5f, p->z, p->yaw, p->scale * (1.0f - MIN(p->hop, 30.0f) * 0.012f));
            if (g == NULL) {
                return NULL;
            }
            gSPDisplayList(g++, life_shadow_dl);
            gSPPopMatrix(g++, G_MTX_MODELVIEW);
        }
        gDPPipeSync(g++);
        gSPSetGeometryMode(g++, G_LIGHTING | G_CULL_BACK);
        gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
        gSPEndDisplayList(g++);
        return dl;
    }
    gSPTexture(g++, 0, 0, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetCycleType(g++, G_CYC_2CYCLE);
    gDPSetRenderMode(g++, G_RM_FOG_SHADE_A, G_RM_AA_ZB_OPA_SURF2);
    gSPClearGeometryMode(g++, G_LIGHTING | G_TEXTURE_GEN | G_TEXTURE_GEN_LINEAR);
    gSPSetGeometryMode(g++, G_FOG | G_SHADE | G_SHADING_SMOOTH | G_CULL_BACK | G_ZBUFFER);
    // (the alpha the prim's: 255, a fading body less)
    gDPSetCombineLERP(g++, PRIMITIVE, 0, SHADE, 0, 0, 0, 0, PRIMITIVE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED);
    gE64Life.drawn = 0;
    for (k = 0; k < LIFE_PEOPLE && g < end - 54; k++) {
        struct Person *p = &sPeople[k];
        s32 fading = p->mode == P_DEAD && p->fade > 0;
        // (from the jet the townsfolk's reach shrinks with the flight LOD, as the near tiers' do: A-007)
        if (p->mode == P_OFF || !visible(p->x, p->y + 90.0f, p->z, PEOPLE_DRAW * MIN(1.0f, MAX(0.5f, gE64View.lodK)), &d)) {
            if (p->mode != P_OFF) {
                p->lod = 2;
            }
            continue;
        }
        if (fading) {
            // (see-through as it goes: no z written, the alpha falling)
            gDPPipeSync(g++);
            gDPSetRenderMode(g++, G_RM_FOG_SHADE_A, G_RM_AA_ZB_XLU_SURF2);
            sPrimA = 255 - p->fade * 255 / (BODY_FADE + 1);
        }
        g = draw_person(g, p, d);
        if (g == NULL) {
            return NULL;
        }
        if (fading) {
            gDPPipeSync(g++);
            gDPSetRenderMode(g++, G_RM_FOG_SHADE_A, G_RM_AA_ZB_OPA_SURF2);
            sPrimA = 255;
        }
        gE64Life.drawn++;
    }
    sPrimA = 255;
    PRIM(g, white);
    // blood drops: chunky, tumbling; on the ground a flat splash that shrinks away
    for (k = 0; k < LIFE_MAX_BLOOD && g < end - 4; k++) {
        struct Blood *b = &sBlood[k];
        if (!b->on || !visible(b->x, b->y, b->z, SHADOW_DRAW, &d)) {
            continue;
        }
        if (b->landed) {
            f32 s = b->size * (1.0f - (f32) b->t / 26.0f);
            g = life_mtx_w(g, b->x, b->y, b->z, (s16) (k * 0x1700), s * 0.35f, 2.6f);
        } else {
            g = life_mtx(g, b->x, b->y, b->z, (s16) (b->t * 0x1100 + k * 0x2400), b->size);
        }
        if (g == NULL) {
            return NULL;
        }
        gSPDisplayList(g++, life_blood_chunk_dl);
        gSPPopMatrix(g++, G_MTX_MODELVIEW);
    }
    for (k = 0; k < LIFE_MAX_BIRDS && g < end - 4; k++) {
        struct Bird *b = &sBirds[k];
        if (b->mode == B_OFF || !visible(b->x, b->y, b->z, BIRD_DRAW + (b->kind ? 2500.0f : 0.0f), &d)) {
            continue;
        }
        g = life_mtx(g, b->x, b->y, b->z, b->yaw, 1.0f);
        if (g == NULL) {
            return NULL;
        }
        gSPDisplayList(g++, b->kind ? sLifeGull[b->pose % 3] : sLifePigeon[b->pose & 3]);
        gSPPopMatrix(g++, G_MTX_MODELVIEW);
    }
    gDPPipeSync(g++);
    gDPSetCycleType(g++, G_CYC_1CYCLE);
    gDPSetRenderMode(g++, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2);
    gSPClearGeometryMode(g++, G_FOG);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPSetGeometryMode(g++, G_LIGHTING);
    gSPEndDisplayList(g++);
    return dl;
}
