/**
 * Earth 64 temple overlay: the demon lair's living dressing and the fights' blood (docs/knowledge/engineering/
 * temple.md "The lair", "Blood"). Models: base/tools/temple/gore.mjs.
 *   - the pit's hung skeletons and cages swing a little about their chain's top (bhvE64tSway, BPARAM1 the swing in
 *     degrees, 0: still -- the wall skeletons); the flesh mounds swell with a slow heartbeat and drip (bhvE64tFlesh)
 *   - blood: a hit foe sprays chunks of blood away from Mario (t_blood_burst); some of them leave a splat where they
 *     land -- only on the ground (the floor the foe stands on: never a bed or a table), a splat on the nearest wall
 *     behind it (a room wall: tall); a downed foe leaves a dark pool spreading under it (t_blood_pool). Moloch's
 *     furnace sprays molten embers and dark blood (t_blood_molten). Live chunks, splats and pools are capped: the
 *     oldest go first.
 * Combat aftermath only: nothing is placed beforehand.
 */
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/behavior_script.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/level_update.h"
#include "audio/external.h"
#include "e64t.h"
#include "e64_weapons.h"
#include "e64_life.h"
#define o gCurrentObject

#define GIB_MAX     28          // chunks in flight
#define SPLAT_MAX   26          // floor and wall splats
#define POOL_MAX    9

static s32 sGibs;               // chunks alive
static struct Object *sSplat[SPLAT_MAX], *sPool[POOL_MAX];
static s32 sSplatAt, sPoolAt, sStamp;

/* a heartbeat (lub-dub every 1.6 s): 0..1 */
f32 t_heartbeat(s32 t) {
    s32 k = t % 48;
    f32 a = k < 8 ? 1.0f - ABS(k - 3) / 5.0f : 0.0f;
    f32 b = k >= 10 && k < 18 ? 0.7f * (1.0f - ABS(k - 13) / 5.0f) : 0.0f;
    return MAX(0.0f, MAX(a, b));
}

/* a decal into a ring of the newest: the oldest one goes (unless the area unloaded it already) */
static void ring_put(struct Object **ring, s32 n, s32 *at, struct Object *obj, const BehaviorScript *bhv) {
    struct Object *old = ring[*at];
    if (old != NULL && (old->activeFlags & ACTIVE_FLAG_ACTIVE) && old->behavior == segmented_to_virtual(bhv)
        && old->oTAux == (s32) (*at + 1) * 0x10000 + (old->oTAux & 0xFFFF)) {
        obj_mark_for_deletion(old);
    }
    obj->oTAux = (*at + 1) * 0x10000 + (++sStamp & 0xFFFF);
    ring[*at] = obj;
    *at = (*at + 1) % n;
}

/* ------------------------------------------------------------------------------------ the lair */

/* (gE64Temple.test bit 12: the lair's dressing hidden -- ares_temple_fps.py measures what it costs) */
static void decor_shown(void) {
    if (gE64Temple.test & 0x1000) {
        o->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
    } else {
        o->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
    }
}

void bhv_e64t_sway_loop(void) {
    s32 amp = ((o->oBhvParams >> 24) & 0xFF) * 0x10000 / 360;
    decor_shown();
    if (o->oTimer == 0) {
        o->oTPhase = random_float() * 6.28f;
        if ((o->oBhvParams >> 16) & 0xFF) {
            obj_scale(o, ((o->oBhvParams >> 16) & 0xFF) / 10.0f);     // (BPARAM2: the drawn scale x 10)
        }
    }
    if (amp > 0) {
        f32 t = o->oTimer * 0.045f + o->oTPhase;
        o->oFaceAnglePitch = (s16) (amp * sinf(t));
        o->oFaceAngleRoll = (s16) (amp * 0.6f * sinf(t * 0.73f + 1.0f));
        o->oFaceAngleYaw = o->oMoveAngleYaw + (s16) (amp * 0.5f * sinf(t * 0.41f));
    }
}

void bhv_e64t_flesh_loop(void) {
    f32 h;
    f32 s = ((o->oBhvParams >> 16) & 0xFF) / 10.0f;     // (BPARAM2: the drawn scale x 10, gore.mjs FLESH_S)
    decor_shown();
    if (o->oTimer == 0) {
        struct Surface *fl;
        o->oTF0 = (f32) (random_u16() % 48);
        // the pool's floor under its lip, once: its drips fall straight down onto it (no find_floor a frame each)
        o->oTF1 = find_floor(o->oPosX + 50.0f * s * sins(o->oFaceAngleYaw), o->oPosY + 200.0f,
                             o->oPosZ + 50.0f * s * coss(o->oFaceAngleYaw), &fl);
    }
    // swollen on the beat (each mound a little behind the last: the pulse runs round the ring)
    h = t_heartbeat(gTFrame + (s32) o->oTF0);
    obj_scale_xyz(o, s * (1.0f + 0.025f * h), s * (1.0f + 0.045f * h), s * (1.0f + 0.025f * h));
    // a drop from its lip into the pool now and then (near Mario only)
    if ((gTFrame + (s32) o->oTF0 * 7) % 37 == 0 && sGibs < GIB_MAX && gMarioObject != NULL
        && dist_between_objects(o, gMarioObject) < 3500.0f) {
        f32 lx = (random_float() - 0.5f) * 140.0f * s, lz = 50.0f * s;
        struct Object *g = spawn_object(o, MODEL_T_GIB, bhvE64tGib);
        g->oPosX = o->oPosX + lx * coss(o->oFaceAngleYaw) + lz * sins(o->oFaceAngleYaw);
        g->oPosZ = o->oPosZ - lx * sins(o->oFaceAngleYaw) + lz * coss(o->oFaceAngleYaw);
        g->oPosY = o->oPosY + 60.0f * s;
        g->oVelX = g->oVelZ = 0.0f;
        g->oVelY = 0.0f;
        g->oTF2 = -100000.0f;           // (no splat: it drips into the pool)
        g->oTF0 = o->oTF1;              // (... whose floor is known)
        obj_scale(g, 0.7f);
        sGibs++;
    }
}

/* ------------------------------------------------------------------------------------ blood */

/* the ward's bedrooms take no blood at all (content limit: nothing on or round the beds; the corridor is |z| < 3 m,
   the bedrooms open off it beyond): a splat or a pool that would land past the corridor's walls is left out. A foe
   felled on a bed's top, or a wall splat on a bedroom wall behind a bed, could otherwise put it there. */
static s32 bedroom(f32 z) {
    return gE64Temple.area == T_AREA_WING && ABS(z) > 310.0f;   // (the corridor's walls are at 3 m: a splat on them is at 2.99)
}

static void put_splat(f32 x, f32 y, f32 z, s32 molten) {
    struct Object *s = spawn_object(gMarioObject, molten ? MODEL_T_MSPLAT : MODEL_T_SPLAT, bhvE64tSplat);
    s->oPosX = x, s->oPosY = y, s->oPosZ = z;
    s->oFaceAngleYaw = random_u16();
    s->oFaceAnglePitch = s->oFaceAngleRoll = 0;
    s->oTKind = molten;     // (molten: it glows, then cools to a dark crust)
    s->oTF0 = molten ? 1.4f + random_float() * 1.0f : 0.6f + random_float() * 0.6f;
    s->oTF1 = s->oTF0;
    obj_scale(s, s->oTF0);
    ring_put(sSplat, SPLAT_MAX, &sSplatAt, s, bhvE64tSplat);
}

void bhv_e64t_gib_loop(void) {
    struct Surface *floor;
    f32 fy;
    o->oPosX += o->oVelX;
    o->oPosY += o->oVelY;
    o->oPosZ += o->oVelZ;
    o->oVelY -= 3.2f;
    o->oFaceAnglePitch += 0x1800;
    o->oFaceAngleRoll += 0x1100;
    if (o->oTF2 == -100000.0f) {        // (a drip: straight down onto a floor its mound found once)
        if (o->oPosY <= o->oTF0 || o->oTimer > 60) {
            sGibs--;
            obj_mark_for_deletion(o);
        }
        return;
    }
    fy = find_floor(o->oPosX, o->oPosY + 40.0f, o->oPosZ, &floor);
    if (floor == NULL || o->oTimer > 60) {
        sGibs--;
        obj_mark_for_deletion(o);
        return;
    }
    if (o->oPosY <= fy) {
        // landed: a splat if it carries one and the floor is the ground (the floor its foe stood on), flat
        if (o->oTKind && ABS(fy - o->oTF2) < 12.0f && floor->normal.y > 0.95f && !bedroom(o->oPosZ)) {
            put_splat(o->oPosX, fy, o->oPosZ, o->oTKind == 2);
        }
        sGibs--;
        obj_mark_for_deletion(o);
    }
}

/* splats: they pop out to their size and stay (a molten one glows for 4 s, then has cooled to a crust); a pool
   spreads */
void bhv_e64t_splat_loop(void) {
    if (o->oTimer < 6) {
        obj_scale(o, o->oTF1 * (0.4f + 0.1f * o->oTimer));
    }
    if (o->oTKind == 1 && o->oTimer == 120) {
        cur_obj_set_model(MODEL_T_SPLAT);
        o->oTKind = 0;
    }
}

void bhv_e64t_pool_loop(void) {
    f32 t = MIN(1.0f, o->oTimer / 110.0f);
    obj_scale_xyz(o, o->oTF0 * (0.25f + 0.75f * sqrtf(t)), 1.0f, o->oTF0 * (0.2f + 0.8f * sqrtf(t)));
}

/* the burst at the moment of a hit: a billboard that pops open over 5 frames and shuts again by frame 10 */
void bhv_e64t_spray_loop(void) {
    s32 t = o->oTimer;
    f32 k = t < 5 ? 0.45f + 0.14f * t : 1.15f - 0.25f * (t - 5);
    if (t >= 10) {
        obj_mark_for_deletion(o);
        return;
    }
    obj_scale(o, o->oTF0 * MAX(0.05f, k));
    o->oPosY += o->oVelY;
}

static void spray(f32 x, f32 y, f32 z, s32 molten, f32 size) {
    struct Object *s = spawn_object(gMarioObject, molten ? MODEL_T_MSPRAY : MODEL_T_SPRAY, bhvE64tSpray);
    s->oPosX = x, s->oPosY = y, s->oPosZ = z;
    s->oVelY = molten ? 0.0f : -1.5f;
    s->oTF0 = size;
    obj_scale(s, size * 0.45f);
}

/* a burst of n chunks from (x y z), thrown towards yaw (a cone), a share of them making splats on the ground at
   groundY; molten: half of them glowing embers */
static void burst(f32 x, f32 y, f32 z, s16 yaw, s32 n, f32 groundY, s32 molten, f32 speed) {
    s32 i;
    for (i = 0; i < n && sGibs < GIB_MAX; i++) {
        s16 a = yaw + (s16) ((random_float() - 0.5f) * 0x5000);
        f32 v = speed * (0.45f + 0.7f * random_float());
        struct Object *g = spawn_object(gMarioObject, molten && (i & 1) ? MODEL_T_EMBER : MODEL_T_GIB, bhvE64tGib);
        g->oPosX = x, g->oPosY = y, g->oPosZ = z;
        g->oVelX = v * sins(a);
        g->oVelZ = v * coss(a);
        g->oVelY = 8.0f + random_float() * 16.0f;
        g->oTF2 = groundY;
        g->oTKind = (i % 3) == 0 ? (molten ? 2 : 1) : 0;    // (2: a molten splat where it lands)
        g->oFaceAngleYaw = random_u16();
        // (the fight's eye is 15-45 m away: the molten chunks are big enough to read there)
        obj_scale(g, molten ? 2.2f + random_float() * 1.6f : 1.2f + random_float() * 1.2f);
        sGibs++;
    }
}

/* the wall behind the hit: spheres marched away from Mario; a room wall (tall: not a bed's headboard or a desk) takes
   a splat at the height of the hit */
static void wall_splat(f32 x, f32 y, f32 z, s16 yaw) {
    struct WallCollisionData w;
    s32 k;
    for (k = 1; k <= 8; k++) {
        w.x = x + sins(yaw) * 70.0f * k;
        w.y = y;
        w.z = z + coss(yaw) * 70.0f * k;
        w.offsetY = 0.0f;
        w.radius = 60.0f;
        if (find_wall_collisions(&w) > 0) {
            s32 i;
            for (i = 0; i < w.numWalls; i++) {
                struct Surface *s = w.walls[i];
                f32 nx = s->normal.x, ny = s->normal.y, nz = s->normal.z, d;
                struct Object *b;
                if (s->upperY - s->lowerY < 250 || y < s->lowerY + 40 || y > s->upperY - 40 || ABS(ny) > 0.2f
                    || nx * sins(yaw) + nz * coss(yaw) > -0.3f || bedroom(z)) {
                    continue;
                }
                // onto its plane, a hair in front
                d = nx * w.x + ny * w.y + nz * w.z + s->originOffset;
                if (bedroom(w.z - nz * (d - 1.0f))) {
                    continue;
                }
                b = spawn_object(gMarioObject, MODEL_T_WSPLAT, bhvE64tSplat);
                b->oPosX = w.x - nx * (d - 1.0f);
                b->oPosY = y;
                b->oPosZ = w.z - nz * (d - 1.0f);
                b->oFaceAngleYaw = atan2s(nz, nx);
                b->oFaceAnglePitch = 0;
                b->oFaceAngleRoll = (s16) ((random_float() - 0.5f) * 0x1800);
                b->oTF0 = b->oTF1 = 0.8f + random_float() * 0.5f;
                obj_scale(b, b->oTF0);
                ring_put(sSplat, SPLAT_MAX, &sSplatAt, b, bhvE64tSplat);
                return;
            }
        }
    }
}

/* a splat on the ground (only) a little behind a hit foe, thrown away from Mario */
static void floor_splat(struct Object *foe, s16 away, f32 size) {
    struct Surface *floor;
    f32 d = 50.0f + random_float() * 70.0f * size;
    f32 x = foe->oPosX + sins(away) * d, z = foe->oPosZ + coss(away) * d;
    f32 fy = find_floor(x, foe->oPosY + 50.0f, z, &floor);
    if (floor == NULL || floor->normal.y < 0.95f || ABS(fy - foe->oFloorHeight) > 12.0f || bedroom(z)) {
        return;
    }
    put_splat(x, fy, z, FALSE);
    sSplat[(sSplatAt + SPLAT_MAX - 1) % SPLAT_MAX]->oTF1 *= size;
}

/* a hit foe bleeds: chunks away from Mario, a splat on the wall behind (a hard hit or the last) */
void t_blood_burst(struct Object *foe, s32 big) {
    s16 away = foe->oAngleToMario + 0x8000;
    spray(foe->oPosX + sins(away) * 30.0f, foe->oPosY + 115.0f, foe->oPosZ + coss(away) * 30.0f, FALSE, big ? 1.5f : 1.1f);
    burst(foe->oPosX, foe->oPosY + 110.0f, foe->oPosZ, away, big ? 12 : 7, foe->oFloorHeight, FALSE, big ? 22.0f : 16.0f);
    if (big || (random_u16() & 1)) {
        wall_splat(foe->oPosX, foe->oPosY + 90.0f + random_float() * 50.0f, foe->oPosZ, away);
    }
    // (and on the floor behind the hit at once, a big one for the blow that fells: the dance floor takes it)
    floor_splat(foe, away, big ? 1.6f : 1.0f);
    if (big) {
        floor_splat(foe, away + 0x2000, 1.1f);
    }
    // the katana that drew it is bloodier (e64_weapons.c: the blood runs further up the blade, 4 levels)
    if (gE64Temple.lastHitKind == E64_HIT_KATANA && gE64KtBlood < 4) {
        gE64KtBlood++;
    }
}

/* a downed foe's pool (on the ground only) */
void t_blood_pool(struct Object *foe) {
    struct Surface *floor;
    f32 fy = find_floor(foe->oPosX, foe->oPosY + 50.0f, foe->oPosZ, &floor);
    struct Object *p;
    if (floor == NULL || floor->normal.y < 0.95f || ABS(fy - foe->oPosY) > 20.0f || bedroom(foe->oPosZ)
        || (gE64Temple.area == T_AREA_WING && fy > 10.0f)) {    // (and in the ward only on the floor itself: never a bed's top)
        return;
    }
    p = spawn_object(gMarioObject, MODEL_T_POOL, bhvE64tPool);
    p->oPosX = foe->oPosX, p->oPosY = fy, p->oPosZ = foe->oPosZ;
    p->oFaceAngleYaw = random_u16();
    p->oFaceAnglePitch = p->oFaceAngleRoll = 0;
    p->oTF0 = 2.4f + random_float() * 0.7f;     // (a wide dark pool: the duel's dead lie in them)
    obj_scale_xyz(p, p->oTF0 * 0.25f, 1.0f, p->oTF0 * 0.2f);
    ring_put(sPool, POOL_MAX, &sPoolAt, p, bhvE64tPool);
}

/* Moloch's furnace hit: molten embers and dark blood, thrown out towards Mario's side */
void t_blood_molten(f32 x, f32 y, f32 z, s16 yaw) {
    spray(x + sins(yaw) * 60.0f, y, z + coss(yaw) * 60.0f, TRUE, 3.2f);
    burst(x, y, z, yaw, 18, 0.0f, TRUE, 26.0f);
}

/* (the area's start: no stale pointers -- its objects were unloaded) */
void t_gore_reset(void) {
    s32 i;
    sGibs = 0;
    for (i = 0; i < SPLAT_MAX; i++) {
        sSplat[i] = NULL;
    }
    for (i = 0; i < POOL_MAX; i++) {
        sPool[i] = NULL;
    }
}
