/**
 * Earth 64's weapons (e64_weapons.h; docs/knowledge/engineering/weapons.md): fists, the katana and the shotgun, cycled
 * with the D-pad like a weapon wheel, for every character (they all move on Mario's skeleton).
 *
 * Ported from the Shoggoth World hack by way of Studio 64's engine port (engine/src/studio/katana.c + shotgun.c there):
 *   - the shotgun (Shoggoth World's New York hood, after Dorrieal's "Shotgun Mario 64"): five hitscan pellets in a
 *     choked pattern, walls take bullet holes, smoke, sparks and chips, the pump racks between blasts, the recoil, the
 *     shotgun jump, the over-the-shoulder aim mode with its crosshair; the arms posed by inverse-kinematics tables
 *     (Shoggoth's tools/shoggoth/sg_poses.py) over whatever his legs do, the gun slung on his back while his hands are
 *     busy. New here: a tube of 8 shells that reloads itself (the HUD shows it), the collision walk through a seamless
 *     world's wrapped grid and its pending shifts (surface_collision.h e64_pend).
 *   - the katana (Shoggoth World's Tokyo maid cafe): the three-cut combo, the lunge, the dash slash (the cuts land at
 *     the blade's click), the aerial spin slash, hit-stop, crescents (electric blue / pink / gold), sparks, glints; the
 *     arms from Shoggoth's tools/shoggoth/katana_poses.py tables. Left out: the cafe's fighters, the duel, the blade in
 *     the floor, the manga words.
 *   - both hit the townspeople through the people's contract (e64_life_hit_sphere / e64_life_hit_ray, e64_life.c) and
 *     SM64's objects the way they did in Studio 64 (enemies take a slide kick's hit, bob-ombs go off, boxes break,
 *     armour sparks); a pellet stops at the first wall, floor or car, and only the townspeople before it are tested.
 *
 * Lives in the engine segment (sm64.ld.patch), like the plane and the life: the 1 MB main segment is full. Every byte
 * here comes out of the page cache (the main pool starts after the engine segment), and a smaller cache shows as
 * buildings popping in while driving (tests/n64/emu/vehicle_stress.py): compiled for size, no static HUD recording.
 */
#pragma GCC optimize("Os")
#include <ultra64.h>

#include "sm64.h"
#include "segment_symbols.h"
#include "types.h"
#include "macros.h"
#include "behavior_data.h"
#include "object_constants.h"
#include "object_fields.h"
#include "audio/external.h"
#include "engine/behavior_script.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/area.h"
#include "game/behavior_actions.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/hud.h"
#include "game/interaction.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/mario_step.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/rendering_graph_node.h"
#include "game/spawn_sound.h"
#include "mario_animation_ids.h"
#include "e64.h"
#include "e64_sound.h"
#include "e64_hud.h"
#include "e64_plane.h"
#include "e64_weapons.h"
#include "e64_temple.h"

void obj_spawn_yellow_coins(struct Object *obj, s8 nCoins);   // (obj_behaviors.c)
extern u16 *gCurrAnimAttribute;                                // (rendering_graph_node.c: the part being drawn)

#define DEG(x)      ((s16) ((x) * 65536.0f / 360.0f))
#define W_CLAMP(x, lo, hi) ((x) < (lo) ? (lo) : (x) > (hi) ? (hi) : (x))
#define W_ABS(x)    ((x) < 0 ? -(x) : (x))

struct E64WeaponState gE64Weapons;
s32 gE64WeaponsDraw;

static s32 sWeapon = E64W_FISTS;     // the selection survives a level restart (a new level, the pause's character)
static s32 sWhPrev = E64W_FISTS;     // the weapon before the last switch (the HUD's slide)
static s32 sLevelFrames;
static s32 sPrevPunch;               // the fists: last frame's blow flags, the blow's action
static u32 sPrevPunchAction;
static u32 sPrevPunchArg;

static f32 w_randf(void) {
    return random_float();
}

static f32 w_rand_s(void) {
    return random_float() * 2.0f - 1.0f;
}

static void w_dir(Vec3f dir, s16 pitch, s16 yaw) {
    dir[0] = sins(yaw) * coss(pitch);
    dir[1] = sins(pitch);
    dir[2] = coss(yaw) * coss(pitch);
}

static void w_copy_mat(Mat4 dst, Mat4 src) {
    s32 r, c;

    for (r = 0; r < 4; r++) {
        for (c = 0; c < 4; c++) {
            dst[r][c] = src[r][c];
        }
    }
}

// Which of Mario's animated parts is being drawn (0 = root), or -1 if it isn't Mario.
static s32 w_mario_joint(void) {
    struct GraphNodeObject *gfx = gCurGraphNodeObject;
    u16 *base;

    if (gMarioObject == NULL || gfx != &gMarioObject->header.gfx || gfx->animInfo.curAnim == NULL
        || gCurrAnimAttribute == NULL) {
        return -1;
    }
    base = segmented_to_virtual((void *) gfx->animInfo.curAnim->index);
    return (s32) (gCurrAnimAttribute - base) / 6 - 2;
}

/* ===================================================================================== the collision ray
   A ray through the collision cells it crosses (a 2D grid walk), the first surface it meets front-on. The grid of a
   seamless world wraps (gCellOffX/Z, e64_world.c) and its surfaces may still owe a shift (e64_pend): the ray's origin
   is moved by that shift for those, as find_floor moves its point. */

static s32 w_in_triangle(struct Surface *s, f32 px, f32 py, f32 pz) {
    f32 n0 = s->normal.x, n1 = s->normal.y, n2 = s->normal.z;
    f32 ax = s->vertex1[0], ay = s->vertex1[1], az = s->vertex1[2];
    f32 bx = s->vertex2[0], by = s->vertex2[1], bz = s->vertex2[2];
    f32 cx = s->vertex3[0], cy = s->vertex3[1], cz = s->vertex3[2];
    f32 ex, ey, ez, qx, qy, qz;

    ex = bx - ax; ey = by - ay; ez = bz - az; qx = px - ax; qy = py - ay; qz = pz - az;
    if ((ey * qz - ez * qy) * n0 + (ez * qx - ex * qz) * n1 + (ex * qy - ey * qx) * n2 < -1.0f) {
        return FALSE;
    }
    ex = cx - bx; ey = cy - by; ez = cz - bz; qx = px - bx; qy = py - by; qz = pz - bz;
    if ((ey * qz - ez * qy) * n0 + (ez * qx - ex * qz) * n1 + (ex * qy - ey * qx) * n2 < -1.0f) {
        return FALSE;
    }
    ex = ax - cx; ey = ay - cy; ez = az - cz; qx = px - cx; qy = py - cy; qz = pz - cz;
    if ((ey * qz - ez * qy) * n0 + (ez * qx - ex * qz) * n1 + (ex * qy - ey * qx) * n2 < -1.0f) {
        return FALSE;
    }
    return TRUE;
}

/* Several rays at once (a blast's five pellets): each ray's cells are gathered first (a 2D grid walk), then every cell
   is visited once, nearest first, and its lists walked once for all the rays still looking in it -- in a city a cell's
   lists are long, and the pellets cross nearly the same cells, so five rays cost little more than one. */
#define W_RAYS  5
#define W_CELLS 48
struct WRayCell {
    s16 cx, cz;
    f32 t0, y0, y1;             // the nearest entry of any ray, the heights the rays span in it
    u8 mask;                    // the rays through it
};
static struct WRayCell sRayCells[W_CELLS];
static s32 sRayCellCount;
static f32 sRayBest[W_RAYS];
static struct Surface *sRayHit[W_RAYS];

static void w_ray_cell_add(s32 cx, s32 cz, s32 k, f32 t0, f32 y0, f32 y1) {
    struct WRayCell *c;
    s32 i;

    for (i = 0; i < sRayCellCount; i++) {
        c = &sRayCells[i];
        if (c->cx == cx && c->cz == cz) {
            c->mask |= 1 << k;
            c->t0 = MIN(c->t0, t0);
            c->y0 = MIN(c->y0, y0);
            c->y1 = MAX(c->y1, y1);
            return;
        }
    }
    if (sRayCellCount < W_CELLS) {
        c = &sRayCells[sRayCellCount++];
        c->cx = cx, c->cz = cz, c->t0 = t0, c->y0 = y0, c->y1 = y1, c->mask = 1 << k;
    }
}

// the cells ray k crosses within maxDist (inside the grid)
static void w_ray_cells(Vec3f o, Vec3f d, f32 maxDist, s32 k) {
    f32 fx = o[0] + LEVEL_BOUNDARY_MAX, fz = o[2] + LEVEL_BOUNDARY_MAX;
    s32 cx, cz, stepX, stepZ, i;
    f32 tMaxX, tMaxZ, tDeltaX, tDeltaZ, t0, t1, y0, y1;

    cx = (s32) (fx / CELL_SIZE) - (fx < 0.0f);
    cz = (s32) (fz / CELL_SIZE) - (fz < 0.0f);
    stepX = d[0] >= 0.0f ? 1 : -1;
    stepZ = d[2] >= 0.0f ? 1 : -1;
    if (W_ABS(d[0]) < 0.0001f) {
        tMaxX = tDeltaX = 1.0e9f;
    } else {
        tDeltaX = CELL_SIZE / W_ABS(d[0]);
        tMaxX = ((stepX > 0 ? (cx + 1) * CELL_SIZE : cx * CELL_SIZE) - fx) / d[0];
    }
    if (W_ABS(d[2]) < 0.0001f) {
        tMaxZ = tDeltaZ = 1.0e9f;
    } else {
        tDeltaZ = CELL_SIZE / W_ABS(d[2]);
        tMaxZ = ((stepZ > 0 ? (cz + 1) * CELL_SIZE : cz * CELL_SIZE) - fz) / d[2];
    }
    t0 = 0.0f;
    for (i = 0; i < 64 && t0 < maxDist; i++) {
        t1 = MIN(MIN(tMaxX, tMaxZ), maxDist);
        if (cx >= 0 && cx < NUM_CELLS && cz >= 0 && cz < NUM_CELLS) {
            y0 = o[1] + d[1] * t0;
            y1 = o[1] + d[1] * t1;
            w_ray_cell_add(cx, cz, k, t0, MIN(y0, y1), MAX(y0, y1));
        } else if ((stepX > 0 && cx >= NUM_CELLS) || (stepX < 0 && cx < 0) || (stepZ > 0 && cz >= NUM_CELLS)
                   || (stepZ < 0 && cz < 0)) {
            break;                          // (left the grid for good)
        }
        t0 = t1;
        if (tMaxX < tMaxZ) {
            cx += stepX;
            tMaxX += tDeltaX;
        } else {
            cz += stepZ;
            tMaxZ += tDeltaZ;
        }
    }
}

static void w_ray_list(struct SurfaceNode *node, Vec3f o, Vec3f *d, s32 mask, f32 yLo, f32 yHi, struct Object *ignore) {
    struct Surface *s;
    const s32 *pend;
    f32 denom, t, ox, oz;
    s32 k;

    for (; node != NULL; node = node->next) {
        s = node->surface;
        if (s->upperY < yLo || s->lowerY > yHi || (s->object != NULL && s->object == ignore)) {
            continue;
        }
        ox = o[0], oz = o[2];
        if ((pend = e64_pend(s)) != NULL) {
            ox += pend[0], oz += pend[1];
        }
        for (k = 0; k < W_RAYS; k++) {
            if (!(mask & (1 << k))) {
                continue;
            }
            denom = s->normal.x * d[k][0] + s->normal.y * d[k][1] + s->normal.z * d[k][2];
            if (denom > -0.0001f) {         // back faces (and edge-on) don't stop shots
                continue;
            }
            t = -(s->normal.x * ox + s->normal.y * o[1] + s->normal.z * oz + s->originOffset) / denom;
            if (t < 0.0f || t >= sRayBest[k]) {
                continue;
            }
            if (w_in_triangle(s, ox + d[k][0] * t, o[1] + d[k][1] * t, oz + d[k][2] * t)) {
                sRayBest[k] = t;
                sRayHit[k] = s;
            }
        }
    }
}

// n rays (unit d[k]) from o: each one's distance to the first surface it meets front-on (maxDist if none) in dist[k],
// the surface in hit[k]
static void w_raycast_n(Vec3f o, Vec3f *d, s32 n, f32 maxDist, f32 *dist, struct Surface **hit, struct Object *ignore) {
    s32 i, j, k, mask, ix, iz, up = TRUE, down = TRUE;
    f32 far;

    sRayCellCount = 0;
    for (k = 0; k < n; k++) {
        sRayBest[k] = maxDist;
        sRayHit[k] = NULL;
        w_ray_cells(o, d[k], maxDist, k);
        up &= d[k][1] >= 0.1f;              // (all going up: no floor worth its long list; all down: no ceiling)
        down &= d[k][1] <= -0.1f;
    }
    for (i = 1; i < sRayCellCount; i++) {   // nearest first
        struct WRayCell c = sRayCells[i];
        for (j = i - 1; j >= 0 && sRayCells[j].t0 > c.t0; j--) {
            sRayCells[j + 1] = sRayCells[j];
        }
        sRayCells[j + 1] = c;
    }
    for (i = 0; i < sRayCellCount; i++) {
        struct WRayCell *c = &sRayCells[i];
        for (k = 0, mask = 0, far = 0.0f; k < n; k++) {
            if ((c->mask & (1 << k)) && sRayBest[k] > c->t0) {
                mask |= 1 << k;
            }
            far = MAX(far, sRayBest[k]);
        }
        if (far <= c->t0) {
            break;                          // every ray has met something nearer than this cell
        }
        if (mask == 0) {
            continue;
        }
        ix = (c->cx + gCellOffX) & NUM_CELLS_INDEX;
        iz = (c->cz + gCellOffZ) & NUM_CELLS_INDEX;
        w_ray_list(gStaticSurfacePartition[iz][ix][SPATIAL_PARTITION_WALLS].next, o, d, mask, c->y0, c->y1, ignore);
        w_ray_list(gDynamicSurfacePartition[iz][ix][SPATIAL_PARTITION_WALLS].next, o, d, mask, c->y0, c->y1, ignore);
        if (!up) {
            w_ray_list(gStaticSurfacePartition[iz][ix][SPATIAL_PARTITION_FLOORS].next, o, d, mask, c->y0, c->y1, ignore);
            w_ray_list(gDynamicSurfacePartition[iz][ix][SPATIAL_PARTITION_FLOORS].next, o, d, mask, c->y0, c->y1, ignore);
        }
        if (!down) {
            w_ray_list(gStaticSurfacePartition[iz][ix][SPATIAL_PARTITION_CEILS].next, o, d, mask, c->y0, c->y1, ignore);
            w_ray_list(gDynamicSurfacePartition[iz][ix][SPATIAL_PARTITION_CEILS].next, o, d, mask, c->y0, c->y1, ignore);
        }
    }
    for (k = 0; k < n; k++) {
        dist[k] = sRayBest[k];
        hit[k] = sRayHit[k];
    }
}

// one ray: the distance to the first surface along d (unit) from o, maxDist if none; the surface in *hitSurf
static f32 w_raycast(Vec3f o, Vec3f d, f32 maxDist, struct Surface **hitSurf, struct Object *ignore) {
    Vec3f dd[1];
    f32 dist;

    vec3f_copy(dd[0], d);
    w_raycast_n(o, dd, 1, maxDist, &dist, hitSurf, ignore);
    return dist;
}

// ray (unit d) against an axis-aligned ellipsoid (radii r, h, r): the entry distance, or -1
static f32 w_ray_ellipsoid(Vec3f o, Vec3f d, Vec3f c, f32 r, f32 h) {
    f32 ox = (o[0] - c[0]) / r, oy = (o[1] - c[1]) / h, oz = (o[2] - c[2]) / r;
    f32 dx = d[0] / r, dy = d[1] / h, dz = d[2] / r;
    f32 a = dx * dx + dy * dy + dz * dz;
    f32 b = ox * dx + oy * dy + oz * dz;
    f32 cc = ox * ox + oy * oy + oz * oz - 1.0f;
    f32 disc = b * b - a * cc;
    f32 t;

    if (disc < 0.0f) {
        return -1.0f;
    }
    disc = sqrtf(disc);
    t = (-b - disc) / a;
    if (t < 0.0f) {
        t = (-b + disc) / a;
        return t < 0.0f ? -1.0f : 0.0f;
    }
    return t;
}

/* ===================================================================================== the townspeople
   Every hit on a person goes through here: the people's code (e64_life.c) and the tests' stand-ins. */

// the stand-ins (tests only: gE64Weapons.target)
static s32 w_targets_sphere(f32 x, f32 y, f32 z, f32 r, s32 kind) {
    s32 i, n = 0;

    for (i = 0; i < E64W_TARGETS; i++) {
        struct E64WeaponTarget *t = &gE64Weapons.target[i];
        f32 dx = t->x - x, dz = t->z - z, dy = 0.0f, d;

        if (!t->on) {
            continue;
        }
        if (y < t->y) {
            dy = t->y - y;
        } else if (y > t->y + t->h) {
            dy = y - (t->y + t->h);
        }
        d = sqrtf(dx * dx + dz * dz) - t->r;
        if (d < 0.0f) {
            d = 0.0f;
        }
        if (d * d + dy * dy <= r * r) {
            t->hits++;
            t->kind = kind;
            n++;
        }
    }
    return n;
}

static s32 w_targets_ray(Vec3f o, Vec3f d, f32 range, f32 width, s32 kind, f32 *hitOut) {
    s32 i, best = -1;
    f32 bestT = range;

    for (i = 0; i < E64W_TARGETS; i++) {
        struct E64WeaponTarget *t = &gE64Weapons.target[i];
        Vec3f c;
        f32 tt;

        if (!t->on) {
            continue;
        }
        vec3f_set(c, t->x, t->y + t->h * 0.5f, t->z);
        tt = w_ray_ellipsoid(o, d, c, t->r + width, t->h * 0.5f + width);
        if (tt >= 0.0f && tt < bestT) {
            bestT = tt;
            best = i;
        }
    }
    if (best < 0) {
        return 0;
    }
    gE64Weapons.target[best].hits++;
    gE64Weapons.target[best].kind = kind;
    if (hitOut != NULL) {
        hitOut[0] = o[0] + d[0] * bestT, hitOut[1] = o[1] + d[1] * bestT, hitOut[2] = o[2] + d[2] * bestT;
    }
    return 1;
}

static s32 sWTempleHits;     // the last w_hit_sphere's hits on the temple's foes (no blood: sparks)

static s32 w_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 yaw, s32 kind) {
    s32 n = e64_life_hit_sphere(x, y, z, r, yaw, kind) + w_targets_sphere(x, y, z, r, kind);

    // (the temple easter egg's agents, guards and idol: e64_temple.h; 0 outside the temple)
    sWTempleHits = e64_temple_hit_sphere(x, y, z, r, yaw, kind);
    n += sWTempleHits;

    gE64Weapons.lifeCalls++;
    gE64Weapons.sphereCalls++;
    gE64Weapons.lifeHits += n;
    return n;
}

/* -> 1: a person (or a stand-in) took it, 2: one of the temple's foes did (sparks, not blood), 0: nothing */
static s32 w_hit_ray(Vec3f o, Vec3f d, f32 range, f32 width, s32 kind, f32 *hitOut) {
    f32 h1[3], ht[3];
    s32 n, temple = 0;

    // the temple's foes first (e64_temple.h, the same contract): the people only before the one it hit
    if (e64_temple_hit_ray(o[0], o[1], o[2], d[0], d[1], d[2], range, width, kind, ht)) {
        f32 dx = ht[0] - o[0], dy = ht[1] - o[1], dz = ht[2] - o[2];
        temple = 1;
        range = MIN(range, sqrtf(dx * dx + dy * dy + dz * dz));
        if (hitOut != NULL) {
            hitOut[0] = ht[0], hitOut[1] = ht[1], hitOut[2] = ht[2];
        }
    }
    n = e64_life_hit_ray(o[0], o[1], o[2], d[0], d[1], d[2], range, width, kind, temple ? h1 : hitOut);
    if (n > 0 && temple && hitOut != NULL) {
        hitOut[0] = h1[0], hitOut[1] = h1[1], hitOut[2] = h1[2];
    }

    if (n > 0 && hitOut != NULL) {
        // (a stand-in nearer than the person hit takes the pellet instead)
        f32 dx = hitOut[0] - o[0], dy = hitOut[1] - o[1], dz = hitOut[2] - o[2];
        range = MIN(range, sqrtf(dx * dx + dy * dy + dz * dz));
    }
    if (w_targets_ray(o, d, range, width, kind, h1)) {
        if (hitOut != NULL) {
            hitOut[0] = h1[0], hitOut[1] = h1[1], hitOut[2] = h1[2];
        }
        n = 1;
    }
    gE64Weapons.lifeCalls++;
    gE64Weapons.lifeHits += n;
    gE64Weapons.lastRange = range;
    return n > 0 ? 1 : temple ? 2 : 0;
}

/* ===================================================================================== what a hit does to objects
   (Studio 64's generalisation of Shoggoth World's: SM64's enemies react the way their own code expects a hit; the
   map's own objects -- cars, the plane, coins -- are not shot: the cars are surfaces, the pellets spark off them) */
enum { WR_NONE, WR_ATTACK, WR_ARMOUR, WR_BOBOMB, WR_BOX };

static s32 w_is(struct Object *obj, const BehaviorScript *bhv) {
    return obj->behavior == segmented_to_virtual(bhv);
}

static s32 w_react_kind(struct Object *obj) {
    if (obj == gMarioObject || obj->activeFlags == ACTIVE_FLAG_DEACTIVATED || obj->oIntangibleTimer != 0) {
        return WR_NONE;
    }
    if (obj->hitboxRadius <= 0.0f || obj->hitboxHeight <= 0.0f) {
        return WR_NONE;
    }
    if (e64_temple_owns(obj)) {
        return WR_NONE;     // (the temple's foes and idol take the weapons through e64_temple_hit_*)
    }
    if (w_is(obj, bhvBobomb)) {
        return obj->oHeldState == HELD_FREE ? WR_BOBOMB : WR_NONE;
    }
    if (w_is(obj, bhvBreakableBoxSmall) || w_is(obj, bhvJumpingBox)) {
        return obj->oHeldState == HELD_FREE ? WR_BOX : WR_NONE;
    }
    if (w_is(obj, bhvBowser) || w_is(obj, bhvHeaveHo) || w_is(obj, bhvKingBobomb) || w_is(obj, bhvChuckya)) {
        return WR_ARMOUR;
    }
    switch (obj->oInteractType) {
        case INTERACT_BOUNCE_TOP:
        case INTERACT_BOUNCE_TOP2:
        case INTERACT_HIT_FROM_BELOW:
        case INTERACT_KOOPA:
        case INTERACT_BULLY:
        case INTERACT_BREAKABLE:
        case INTERACT_MR_BLIZZARD:
        case INTERACT_CLAM_OR_BUBBA:
        case INTERACT_UNKNOWN_08:
            return WR_ATTACK;
        case INTERACT_DAMAGE:
        case INTERACT_SHOCK:
            return (obj->hitboxRadius >= 60.0f && obj->hitboxHeight >= 60.0f) ? WR_ARMOUR : WR_NONE;
    }
    return WR_NONE;
}

#define W_AS(obj, code) do { struct Object *wSaved_ = gCurrentObject; gCurrentObject = (obj); code; gCurrentObject = wSaved_; } while (0)

static void w_react(struct Object *obj, s32 kind) {
    switch (kind) {
        case WR_ATTACK:
            obj->oInteractStatus |= INT_STATUS_INTERACTED | INT_STATUS_WAS_ATTACKED | ATTACK_FAST_ATTACK;
            break;
        case WR_BOBOMB:
            obj->oAction = BOBOMB_ACT_EXPLODE;
            obj->oTimer = 0;
            break;
        case WR_BOX:
            W_AS(obj, {
                spawn_mist_particles();
                spawn_triangle_break_particles(20, 138, 0.7f, 3);
                obj_spawn_yellow_coins(obj, 3);
                create_sound_spawner(SOUND_GENERAL_BREAK_BOX);
            });
            obj->activeFlags = ACTIVE_FLAG_DEACTIVATED;
            break;
    }
    gE64Weapons.objHits++;
}

static const u8 sObjLists[] = { OBJ_LIST_PUSHABLE, OBJ_LIST_GENACTOR, OBJ_LIST_DESTRUCTIVE, OBJ_LIST_LEVEL,
                                OBJ_LIST_DEFAULT, OBJ_LIST_SURFACE, OBJ_LIST_POLELIKE };

/* ===================================================================================== the shotgun
   (Shotgun Mario 64 v1.0.5's numbers, as in Shoggoth World) */
#define SG_COOLDOWN        26
#define SG_PUMP_START      15
#define SG_PUMP_FRAMES     10
#define SG_RANGE           5461.0f
#define SG_CHOKE           0.00375f
#define SG_TOLERANCE       111.0f
#define SG_MAX_OBJS        8
#define SG_SHOT_HEIGHT     100.0f
#define SG_AIR_BOOST       54.0f
#define SG_AIR_BOOST_SLOW  36.0f
#define SG_AIR_BOOST_ADD   10.0f
#define SG_AIM_TURN_MAX    1100
#define SG_AIM_TURN_ACCEL  183
#define SG_AIM_PITCH_MIN   (-9102)
#define SG_AIM_PITCH_MAX   10922
#define SG_AIM_SIDE        75.0f
#define SG_AIM_DIST        620.0f
#define SG_AIM_DIST_PITCH  800.0f
#define SG_MUZZLE_X        78.0f
#define SG_MUZZLE_Y        8.8f
#define SG_PUMP_TRAVEL     12.0f
#define SG_PEOPLE_WIDTH    22.0f       // a pellet hits a townsperson this far beside his body
#define SG_RELOAD_EVERY    7           // frames a shell takes to go in
#define SG_RELOAD_IDLE     40          // frames without firing before a half-empty tube is topped up

static const s16 sSgPattern[4][2] = { { 4915, 2730 }, { 4915, -2730 }, { -1274, 5461 }, { -1274, -5461 } };

static u8 sSgAim, sSgAirShotUsed;
static s8 sSgTimer, sSgAirShot, sSgFlash;
static s16 sSgIdle, sSgReloadT;
static s16 sSgAimYaw, sSgAimPitch, sSgCamYaw, sSgCamPitch, sSgTurnSpeed;
static f32 sSgCamY;
static f32 sSgArmWeight, sSgAimWeight;
static Mat4 sSgGunNow;
static Mat4 sSgTorsoView, sSgView;
static Vec3f sSgDrawnAt;
static u8 sSgDrawn;
static f32 sSgWAim, sSgWDown, sSgKick, sSgPump, sSgTwist;

#define SG_J0      2
#define SG_JOINTS 10
enum { SG_POSE_HOLD, SG_POSE_AIM, SG_POSE_DOWN, SG_POSE_PUMP, SG_POSE_KICK, SG_POSES };
enum { SG_GUN_HOLD, SG_GUN_AIM, SG_GUN_DOWN, SG_GUN_KICK, SG_GUN_SLUNG, SG_GUN_PLACES };
#define SG_KEEP   0x7FFF
#define SG_AIM_TWIST DEG(-28)
// solved by Shoggoth World's tools/shoggoth/sg_poses.py: the fists on the grip and under the pump; the gun's place
static const s16 sSgPoses[SG_POSES][SG_JOINTS][3] = {
    { // HOLD
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { DEG(180), DEG(180), DEG(92) }, { DEG(34), DEG(-15), DEG(-78) }, { 0, 0, DEG(-61) }, { DEG(2), DEG(31), DEG(-75) },
    },
    { // AIM
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { DEG(180), DEG(180), DEG(92) }, { DEG(39), DEG(18), DEG(-162) }, { 0, 0, DEG(-10) }, { DEG(-42), DEG(20), DEG(-40) },
        { DEG(180), DEG(180), DEG(92) }, { DEG(-50), DEG(40), DEG(-136) }, { 0, 0, DEG(-107) }, { DEG(16), DEG(-18), DEG(-89) },
    },
    { // DOWN
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { DEG(180), DEG(180), DEG(92) }, { DEG(33), DEG(36), DEG(-117) }, { 0, 0, DEG(0) }, { DEG(-33), DEG(5), DEG(-17) },
        { DEG(180), DEG(180), DEG(92) }, { DEG(-62), DEG(27), DEG(-125) }, { 0, 0, DEG(-97) }, { DEG(33), DEG(-7), DEG(-77) },
    },
    { // PUMP
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { DEG(180), DEG(180), DEG(92) }, { DEG(62), DEG(16), DEG(-149) }, { 0, 0, DEG(-31) }, { DEG(-50), DEG(26), DEG(-59) },
        { DEG(180), DEG(180), DEG(92) }, { DEG(-50), DEG(40), DEG(-136) }, { 0, 0, DEG(-107) }, { DEG(16), DEG(-18), DEG(-89) },
    },
    { // KICK
        { SG_KEEP, SG_KEEP, SG_KEEP }, { SG_KEEP, SG_KEEP, SG_KEEP },
        { DEG(180), DEG(180), DEG(92) }, { DEG(25), DEG(27), DEG(-163) }, { 0, 0, DEG(-27) }, { DEG(-75), DEG(-3), DEG(-56) },
        { DEG(180), DEG(180), DEG(92) }, { DEG(-41), DEG(42), DEG(-144) }, { 0, 0, DEG(-123) }, { DEG(20), DEG(-15), DEG(-99) },
    },
};
static const f32 sSgGunPlace[SG_GUN_PLACES][4][3] = {
    { { 3.9995f, -0.0619f, 0.0001f }, { -0.0619f, -3.9995f, -0.0004f }, { 0.0001f, 0.0004f, -4.0000f }, { -29.8112f, 28.7953f, -114.9985f } },
    { { 1.0277f, 3.4131f, 1.8152f }, { 3.8657f, -0.9074f, -0.4825f }, { 0.0001f, 1.8782f, -3.5316f }, { 47.5112f, 33.8569f, -46.6151f } },
    { { -3.3619f, 2.1589f, 0.1905f }, { 2.1638f, 3.3233f, 0.5235f }, { 0.1242f, 0.5430f, -3.9610f }, { 36.1434f, 30.1106f, -30.9969f } },
    { { 2.4010f, 2.8246f, 1.5023f }, { 3.1993f, -2.1198f, -1.1273f }, { 0.0001f, 1.8782f, -3.5316f }, { 59.5397f, 16.9355f, -55.6141f } },
    { { 3.0493f, -2.5079f, 0.6421f }, { 0.3050f, 1.3333f, 3.7589f }, { -2.5708f, -2.8165f, 1.2076f }, { -4.6187f, -60.5795f, 15.9943f } },
};

// ---------------------------------------------------------------------------------------- the shotgun's effects
enum { SG_FX_SMOKE, SG_FX_SPARK, SG_FX_PIECE, SG_FX_FLASH, SG_FX_KINDS };
struct SgPart {
    Vec3f pos, vel;
    f32 size, floorY;
    s16 life, maxLife;
    s16 rx, ry;
    u8 kind, r, g, b;
};
#define SG_MAX_PARTS  64
#define SG_MAX_DECALS 32
static struct SgPart sSgParts[SG_MAX_PARTS];
static s16 sSgKindCount[SG_FX_KINDS];
static s16 sSgPartCount, sSgDecalCount;
struct SgDecal {
    Mat4 m;
    struct Object *obj;
    Vec3f objPos;
    u8 alive;
};
static struct SgDecal sSgDecals[SG_MAX_DECALS];
static s16 sSgDecalNext;

static struct SgPart *sg_part(s32 kind) {
    static const s16 caps[SG_FX_KINDS] = { 20, 24, 28, 4 };
    s32 i;

    if (sSgKindCount[kind] >= caps[kind]) {
        return NULL;
    }
    for (i = 0; i < SG_MAX_PARTS; i++) {
        if (sSgParts[i].life <= 0) {
            sSgParts[i].kind = kind;
            sSgParts[i].rx = sSgParts[i].ry = 0;
            sSgParts[i].floorY = -32000.0f;
            sSgParts[i].r = sSgParts[i].g = sSgParts[i].b = 160;
            sSgKindCount[kind]++;
            gE64WeaponsDraw = TRUE;
            return &sSgParts[i];
        }
    }
    return NULL;
}

static void sg_smoke(Vec3f pos, f32 size, s32 life) {
    struct SgPart *p = sg_part(SG_FX_SMOKE);

    if (p != NULL) {
        vec3f_copy(p->pos, pos);
        vec3f_set(p->vel, w_rand_s() * 0.8f, 1.2f + w_randf(), w_rand_s() * 0.8f);
        p->size = size;
        p->life = p->maxLife = life;
        p->r = p->g = p->b = 150 + (u8) (w_randf() * 60.0f);
    }
}

static void sg_spark(Vec3f pos, f32 size) {
    struct SgPart *p = sg_part(SG_FX_SPARK);

    if (p != NULL) {
        vec3f_copy(p->pos, pos);
        vec3f_set(p->vel, w_rand_s() * 9.0f, w_randf() * 10.0f, w_rand_s() * 9.0f);
        p->size = size;
        p->life = p->maxLife = 5 + (s16) (w_randf() * 5.0f);
    }
}

static void sg_flash(Vec3f pos) {
    struct SgPart *p = sg_part(SG_FX_FLASH);

    if (p != NULL) {
        vec3f_copy(p->pos, pos);
        vec3f_set(p->vel, 0.0f, 0.0f, 0.0f);
        p->size = 55.0f + w_randf() * 25.0f;
        p->life = p->maxLife = 2;
    }
}

// a chip of wall (grey) or a drop of blood (red): a tumbling wedge that bounces on the floor
static void sg_piece(Vec3f pos, Vec3f vel, u32 rgb, f32 floorY) {
    struct SgPart *p = sg_part(SG_FX_PIECE);
    f32 k = 0.6f + w_randf() * 0.4f;

    if (p != NULL) {
        vec3f_copy(p->pos, pos);
        p->vel[0] = vel[0] + w_randf() * 20.0f - 10.0f;
        p->vel[1] = vel[1] + w_randf() * 40.0f - 20.0f;
        p->vel[2] = vel[2] + w_randf() * 20.0f - 10.0f;
        p->size = 0.45f + w_randf() * 0.5f;
        p->life = p->maxLife = 30 + (s16) (w_randf() * 12.0f);
        p->rx = random_u16();
        p->ry = random_u16();
        p->r = (u8) (((rgb >> 16) & 0xFF) * k), p->g = (u8) (((rgb >> 8) & 0xFF) * k), p->b = (u8) ((rgb & 0xFF) * k);
        p->floorY = floorY;
    }
}

// a bullet hole: a quad lying on the surface, lifted off it a hair (decal z mode does the rest)
static void sg_decal(Vec3f pos, struct Surface *s) {
    struct SgDecal *dc = &sSgDecals[sSgDecalNext];
    Vec3f x, y, z;
    f32 size = (9.0f + w_randf() * 5.0f) / 16.0f;
    s16 roll = random_u16();
    Mat4 *m = &dc->m;

    sSgDecalNext = (sSgDecalNext + 1) % SG_MAX_DECALS;
    dc->obj = s->object;
    if (s->object != NULL) {
        vec3f_set(dc->objPos, s->object->oPosX, s->object->oPosY, s->object->oPosZ);
    }
    vec3f_set(z, s->normal.x, s->normal.y, s->normal.z);
    if (W_ABS(z[1]) > 0.9f) {
        vec3f_set(x, coss(roll), 0.0f, sins(roll));
    } else {
        vec3f_set(x, z[2], 0.0f, -z[0]);
    }
    vec3f_normalize(x);
    vec3f_cross(y, z, x);
    vec3f_normalize(y);
    vec3f_cross(x, y, z);
    (*m)[0][0] = x[0] * size; (*m)[0][1] = x[1] * size; (*m)[0][2] = x[2] * size; (*m)[0][3] = 0.0f;
    (*m)[1][0] = y[0] * size; (*m)[1][1] = y[1] * size; (*m)[1][2] = y[2] * size; (*m)[1][3] = 0.0f;
    (*m)[2][0] = z[0] * size; (*m)[2][1] = z[1] * size; (*m)[2][2] = z[2] * size; (*m)[2][3] = 0.0f;
    (*m)[3][0] = pos[0] + z[0] * 1.5f; (*m)[3][1] = pos[1] + z[1] * 1.5f; (*m)[3][2] = pos[2] + z[2] * 1.5f;
    (*m)[3][3] = 1.0f;
    dc->alive = TRUE;
    gE64WeaponsDraw = TRUE;
}

// what one pellet does to the wall (floor, ceiling) it hits; a car (or anything that moves) only sparks
static void sg_impact(Vec3f hit, struct Surface *s) {
    struct Surface *floor;
    Vec3f p, v;
    s32 i, solid = s->object == NULL;
    f32 floorY;

    if (solid) {
        // (one floor lookup for the chips: in a city find_floor walks long lists)
        floorY = s->normal.y > 0.7f ? hit[1] : find_floor(hit[0], hit[1] + 50.0f, hit[2], &floor);
        sg_decal(hit, s);
        vec3f_set(p, hit[0] + s->normal.x * 30.0f, hit[1] + s->normal.y * 30.0f, hit[2] + s->normal.z * 30.0f);
        sg_smoke(p, 22.0f + w_randf() * 12.0f, 16 + (s32) (w_randf() * 8.0f));
        vec3f_set(v, s->normal.x * 20.0f, s->normal.y * 35.0f, s->normal.z * 20.0f);
        for (i = 0; i < 2; i++) {
            vec3f_set(p, hit[0] + s->normal.x * 6.0f, hit[1] + s->normal.y * 6.0f, hit[2] + s->normal.z * 6.0f);
            sg_piece(p, v, 0x9A9690, floorY);
        }
    }
    for (i = 0; i < (solid ? 2 : 4); i++) {
        vec3f_set(p, hit[0] + s->normal.x * 8.0f + w_rand_s() * 12.0f, hit[1] + s->normal.y * 8.0f + w_rand_s() * 12.0f,
                  hit[2] + s->normal.z * 8.0f + w_rand_s() * 12.0f);
        sg_spark(p, 6.0f + w_randf() * 12.0f);
    }
}

// a townsperson hit at p, the blow travelling along dir: blood flies on
static void w_blood(Vec3f p, Vec3f dir, s32 n) {
    struct Surface *floor;
    Vec3f v;
    s32 i;
    f32 floorY = find_floor(p[0], p[1] + 50.0f, p[2], &floor);

    vec3f_set(v, dir[0] * 14.0f, 8.0f + dir[1] * 14.0f, dir[2] * 14.0f);
    for (i = 0; i < n; i++) {
        sg_piece(p, v, 0xB4100C, floorY);
    }
}

static void sg_obj_sparks(struct Object *obj, s32 count) {
    f32 r = obj->hitboxRadius, h = obj->hitboxHeight;
    Vec3f p;
    s32 i;

    for (i = 0; i < count; i++) {
        vec3f_set(p, obj->oPosX + w_rand_s() * r * 0.6f, obj->oPosY - obj->hitboxDownOffset + w_randf() * h,
                  obj->oPosZ + w_rand_s() * r * 0.6f);
        sg_spark(p, 8.0f + w_randf() * 10.0f);
    }
    vec3f_set(p, obj->oPosX, obj->oPosY - obj->hitboxDownOffset + h * 0.5f, obj->oPosZ);
    sg_smoke(p, 30.0f, 18);
}

static void sg_update_effects(void) {
    struct SgPart *p;
    s32 i, n = 0;

    for (i = 0; i < SG_MAX_PARTS; i++) {
        p = &sSgParts[i];
        if (p->life <= 0) {
            continue;
        }
        n++;
        p->pos[0] += p->vel[0];
        p->pos[1] += p->vel[1];
        p->pos[2] += p->vel[2];
        switch (p->kind) {
            case SG_FX_SMOKE:
                p->vel[0] *= 0.92f;
                p->vel[2] *= 0.92f;
                p->size *= 1.045f;
                break;
            case SG_FX_SPARK:
                p->vel[1] -= 2.0f;
                break;
            case SG_FX_PIECE:
                p->vel[1] -= 3.0f;
                p->rx += 0x1400;
                p->ry += 0x0D00;
                if (p->pos[1] < p->floorY) {
                    p->pos[1] = p->floorY;
                    p->vel[1] *= -0.35f;
                    p->vel[0] *= 0.5f;
                    p->vel[2] *= 0.5f;
                }
                break;
        }
        if (--p->life <= 0) {
            sSgKindCount[p->kind]--;
        }
    }
    sSgPartCount = n;
    n = 0;
    for (i = 0; i < SG_MAX_DECALS; i++) {
        struct SgDecal *dc = &sSgDecals[i];
        if (dc->alive && dc->obj != NULL
            && (dc->obj->activeFlags == ACTIVE_FLAG_DEACTIVATED || dc->obj->oPosX != dc->objPos[0]
                || dc->obj->oPosY != dc->objPos[1] || dc->obj->oPosZ != dc->objPos[2])) {
            dc->alive = FALSE;
        }
        n += dc->alive;
    }
    sSgDecalCount = n;
}

/* ===================================================================================== the katana
   (Shoggoth World's numbers) */
#define KT_KEEP     0x7FFF
#define KT_J0       4                // the posed joints: 4..11 (the shoulders, arms, forearms, hands)
#define KT_JOINTS   8
#define KT_RHAND    11               // his right fist (the blade's frame)

struct KtPoseDef {
    s16 twist, lean;
    s16 j[KT_JOINTS][3];
};
#include "model/katana_poses.h"

/* the spin slash's pose (in place of katana_poses.h's KP_SPIN, arms straight out like a T over the twirl): over
   MARIO_ANIM_DOUBLE_JUMP_RISE (upright, the knees bent a little under him: the ground pound's tuck drew the knees up
   in front of the face, review 2026-12-08), the torso turned 35 deg into the spin and leaning in 10, the
   sword arm out at shoulder height with the blade trailing the turn, the left fist tucked at his chest. Solved with
   Shoggoth's tools/shoggoth/katana_poses.py on that body (anim 0x50 frame 5): pose(grip (-34, 0, 4), blade
   (-0.9, 0.05, -0.45), edge (0, 0.2, 1), twist 35, lean 10, one hand) and the left fist at (-14, -18, 16) from its
   shoulder along (-0.8, 0.1, 0.5). */
#define KT_SPIN_ANIM MARIO_ANIM_DOUBLE_JUMP_RISE
static const struct KtPoseDef sKtSpinPose = { DEG(35), DEG(10), {
    { DEG(180), DEG(180), DEG(92) },
    { DEG(140), DEG(41), DEG(-203) },
    { 0, 0, DEG(-88) },
    { DEG(-47), DEG(-6), DEG(-38) },
    { DEG(180), DEG(180), DEG(92) },
    { DEG(-153), DEG(138), DEG(-174) },
    { 0, 0, DEG(-35) },
    { DEG(-23), DEG(78), DEG(10) } } };

enum KtCut { KT_CUT_NONE, KT_CUT_1, KT_CUT_2, KT_CUT_3, KT_CUT_SPIN, KT_CUT_DASH, KT_CUT_LUNGE };
struct KtAttack {
    u8 active, kind;
    u16 id;
    f32 x, y, z, reach;
    s16 yaw, halfArc;
};
static struct KtAttack sKtAttack;
static u16 sKtAttackId;
static s16 sKtHitstop;
static u8 sKtBuffered, sKtAirSpinUsed;
static s16 sKtSpin;
static struct KtPoseDef sKtNow;
static f32 sKtWeight;
s32 gE64KtPull;
s32 gE64KtBlood;
f32 gE64KtPullT;
/* the pull's two poses (in place of katana_poses.h's KP_PULL: that one, over grab-heavy's last frame, leant him back
   with his face to the ceiling and a leg forward over the blade -- review 2026-12-09). Both over
   MARIO_ANIM_PICK_UP_LIGHT_OBJ frame 10 (KT_PULL_ANIM: square on his feet, the knees bent), solved with Shoggoth's
   tools/shoggoth/katana_poses.py, the left fist on the grip 12 over the right:
   the brace, bent over the hilt -- pose(grip (12, -12, 36), blade (0, -0.97, 0.24), lean 55): the right fist 59 up,
   40 before him, the blade running down and away from him (e64t_party.c tilts the floor blade 14 deg about its grip);
   the heave, straightening up with it -- pose(grip (12, 0, 30), lean 10): 71 up, 22 before him.
   (Angles past +-180 written wrapped: DEG() of -210 folds to -32768 -- GCC saturates an out-of-range float -> s16 --
   and that threw his left fist 16 under the grip.) */
static const struct KtPoseDef sKtPullPoses[2] = {
    { DEG(0), DEG(55), {
        { DEG(180), DEG(180), DEG(92) },
        { DEG(-44), DEG(40), DEG(149) },
        { 0, 0, DEG(0) },
        { DEG(-38), DEG(-1), DEG(-18) },
        { DEG(180), DEG(180), DEG(92) },
        { DEG(-88), DEG(-25), DEG(173) },
        { 0, 0, DEG(0) },
        { DEG(-4), DEG(35), DEG(20) } } },
    { DEG(0), DEG(10), {
        { DEG(180), DEG(180), DEG(92) },
        { DEG(-83), DEG(39), DEG(163) },
        { 0, 0, DEG(0) },
        { DEG(-24), DEG(-23), DEG(-5) },
        { DEG(180), DEG(180), DEG(92) },
        { DEG(-124), DEG(-5), DEG(165) },
        { 0, 0, DEG(-74) },
        { DEG(40), DEG(-25), DEG(59) } } },
};
f32 gE64KtFist[2][3];
s32 gE64KtFistFrame = -1;
#define KT_FIST_X 38.0f              // (Shoggoth's katana_poses.py FIST_GRIP: the fist's middle, hand units -- the
#define KT_FIST_Y 8.0f               //  blade's grip runs through it along the fist's local +z)
#define KT_FIST_Z 8.0f
static s32 sKtDrawn;                 // the blade was drawn in his fist last frame
#define KT_DASH_STEPS 8
static Vec3f sKtDashPath[KT_DASH_STEPS];
static s32 sKtDashN;
static s16 sKtDashYaw;
static s32 sKtDashHits, sKtDashTemple;

struct KtCutDef {
    s32 anim;
    s8 windup, swing, recover;
    f32 lunge;
    s16 a0, a1, tiltRoll, tiltPitch;
    f32 reach;
    s16 halfArc;
    u32 voice;
};
static const struct KtCutDef sKtCuts[] = {
    // cut 1: right to left, level
    { MARIO_ANIM_FIRST_PUNCH, 3, 4, 9, 16.0f, DEG(-120), DEG(120), DEG(0), DEG(0), 250.0f, DEG(110), SOUND_MARIO_PUNCH_YAH },
    // cut 2: rising, low left to high right
    { MARIO_ANIM_SECOND_PUNCH, 3, 4, 9, 18.0f, DEG(120), DEG(-110), DEG(-40), DEG(0), 250.0f, DEG(110), SOUND_MARIO_PUNCH_WAH },
    // cut 3: the overhead cleave
    { MARIO_ANIM_HEAVY_THROW, 5, 4, 14, 30.0f, DEG(-170), DEG(10), DEG(90), DEG(0), 280.0f, DEG(60), SOUND_MARIO_PUNCH_HOO },
    // the running lunge: cut 1's sweep with a big step
    { MARIO_ANIM_FIRST_PUNCH_FAST, 2, 4, 10, 38.0f, DEG(-120), DEG(120), DEG(0), DEG(0), 260.0f, DEG(110), SOUND_MARIO_PUNCH_YAH },
};

// ---------------------------------------------------------------------------------------- the katana's effects
enum { FX_SPARK, FX_GLINT, FX_STREAK, FX_KINDS };
struct KtPart {
    Vec3f pos, vel;
    f32 size;
    s16 life, maxLife;
    s16 rot, rotVel;
    u8 kind, r, g, b;
};
#define KT_MAX_PARTS 48
static struct KtPart sKtParts[KT_MAX_PARTS];
static s16 sKtPartCount;

struct KtTrail {
    Vec3f origin;
    s16 yaw, roll, pitch, a0, a1;
    f32 progress;
    s16 fade;
    f32 r0, r1;
    u8 live, color;
};
#define KT_TRAILS 4
#define KT_TRAIL_FADE 9
static struct KtTrail sKtTrails[KT_TRAILS];
static s16 sKtTrailNext;
static struct KtTrail *sKtTrailNow;

static struct KtPart *kt_part(s32 kind) {
    s32 i, oldest = 0;

    gE64WeaponsDraw = TRUE;
    for (i = 0; i < KT_MAX_PARTS; i++) {
        if (sKtParts[i].life <= 0) {
            sKtParts[i].kind = kind;
            return &sKtParts[i];
        }
        if (sKtParts[i].life < sKtParts[oldest].life) {
            oldest = i;
        }
    }
    sKtParts[oldest].kind = kind;
    return &sKtParts[oldest];
}

static void kt_fx_sparks(f32 x, f32 y, f32 z, s32 count, u32 rgb) {
    struct KtPart *p;
    s32 i;

    for (i = 0; i < count; i++) {
        p = kt_part(FX_SPARK);
        vec3f_set(p->pos, x, y, z);
        vec3f_set(p->vel, w_rand_s() * 22.0f, w_rand_s() * 18.0f + 8.0f, w_rand_s() * 22.0f);
        p->size = 10.0f + w_randf() * 14.0f;
        p->life = p->maxLife = 8 + (random_u16() % 8);
        p->r = rgb >> 16, p->g = rgb >> 8, p->b = rgb;
    }
    p = kt_part(FX_GLINT);                // a big bright flash in the middle
    vec3f_set(p->pos, x, y, z);
    vec3f_set(p->vel, 0, 0, 0);
    p->size = 90.0f;
    p->life = p->maxLife = 6;
    p->rot = random_u16();
    p->rotVel = 0x800;
    p->r = p->g = p->b = 255;
}

static void kt_fx_glint(f32 x, f32 y, f32 z) {
    struct KtPart *p = kt_part(FX_GLINT);

    vec3f_set(p->pos, x, y, z);
    vec3f_set(p->vel, 0, 0, 0);
    p->size = 70.0f;
    p->life = p->maxLife = 12;
    p->rot = random_u16();
    p->rotVel = 0x600;
    p->r = 255, p->g = 255, p->b = 230;
}

static void kt_fx_streak(Vec3f from, Vec3f to) {
    struct KtPart *p = kt_part(FX_STREAK);

    vec3f_copy(p->pos, from);
    vec3f_copy(p->vel, to);          // (a streak keeps its other end here)
    p->size = 60.0f;
    p->life = p->maxLife = 14;
}

static void kt_fx_update(void) {
    struct KtPart *p;
    s32 i, n = 0;

    for (i = 0; i < KT_MAX_PARTS; i++) {
        p = &sKtParts[i];
        if (p->life <= 0) {
            continue;
        }
        p->life--;
        n++;
        if (p->kind == FX_STREAK) {
            continue;
        }
        p->pos[0] += p->vel[0];
        p->pos[1] += p->vel[1];
        p->pos[2] += p->vel[2];
        p->rot += p->rotVel;
        if (p->kind == FX_SPARK) {
            p->vel[1] -= 2.5f;
            p->vel[0] *= 0.86f;
            p->vel[2] *= 0.86f;
        }
    }
    sKtPartCount = n;
    for (i = 0; i < KT_TRAILS; i++) {
        struct KtTrail *t = &sKtTrails[i];
        if (t->live && t != sKtTrailNow && ++t->fade >= KT_TRAIL_FADE) {
            t->live = FALSE;
        }
    }
}

static void kt_trail_start(struct MarioState *m, s16 a0, s16 a1, s16 roll, s16 pitch, u8 color) {
    struct KtTrail *t = &sKtTrails[sKtTrailNext];

    sKtTrailNext = (sKtTrailNext + 1) % KT_TRAILS;
    vec3f_set(t->origin, m->pos[0], m->pos[1] + 80.0f, m->pos[2]);
    t->yaw = m->faceAngle[1];
    t->roll = roll;
    t->pitch = pitch;
    t->a0 = a0;
    t->a1 = a1;
    t->progress = 0.0f;
    t->fade = 0;
    t->r0 = 40.0f;
    t->r1 = 250.0f;
    t->live = TRUE;
    t->color = color;
    sKtTrailNow = t;
    gE64WeaponsDraw = TRUE;
}

static void kt_trail_end(void) {
    sKtTrailNow = NULL;
}

// ---------------------------------------------------------------------------------------- the cuts
static void kt_attack_begin(s32 kind, f32 reach, s16 halfArc) {
    sKtAttack.id = ++sKtAttackId;
    sKtAttack.kind = kind;
    sKtAttack.reach = reach;
    sKtAttack.halfArc = halfArc;
    sKtAttack.active = FALSE;
    gE64Weapons.swings++;
}

static void kt_attack_live(struct MarioState *m) {
    sKtAttack.active = TRUE;
    sKtAttack.x = m->pos[0];
    sKtAttack.y = m->pos[1] + 80.0f;
    sKtAttack.z = m->pos[2];
    sKtAttack.yaw = m->faceAngle[1];
}

static s32 kt_attack_hits(struct Object *obj, f32 radius, f32 height) {
    f32 dx = obj->oPosX - sKtAttack.x, dz = obj->oPosZ - sKtAttack.z, dy = sKtAttack.y - obj->oPosY, d;
    s16 ang;

    if (!sKtAttack.active) {
        return FALSE;
    }
    d = sqrtf(dx * dx + dz * dz);
    if (d > sKtAttack.reach + radius || dy < -80.0f || dy > height + 80.0f) {
        return FALSE;
    }
    if (sKtAttack.halfArc >= 0x7F00 || d < 60.0f) {
        return TRUE;
    }
    ang = atan2s(dz, dx) - sKtAttack.yaw;
    return abs_angle_diff(ang, 0) <= sKtAttack.halfArc + (s16) (radius / MAX(d, 1.0f) * 10430.0f);
}

// a cut landed (on an object or townspeople at x, y, z): the impact
static void kt_on_hit(f32 x, f32 y, f32 z, s32 people) {
    struct MarioState *m = gMarioState;

    sKtHitstop = people ? 5 : 4;
    kt_fx_sparks(x, y, z, people ? 6 : 10, people ? 0xFF3020 : 0xFFE6A0);
    if (people) {
        Vec3f p, dir;
        vec3f_set(p, x, y, z);
        vec3f_set(dir, sins(m->faceAngle[1]), 0.2f, coss(m->faceAngle[1]));
        w_blood(p, dir, 6);
    }
    set_camera_shake_from_hit(SHAKE_ATTACK);
    set_fov_shake(0x100, 0x30, 0x8000);
    // the blow's sound: on a body our cut into flesh and its spatter (the townspeople); the temple's duel sounds its
    // own (a parry, a clash, flesh, a kill: gE64SoundHitFrame); anything else SM64's
    if (gE64SoundHitFrame == gGlobalTimer) {
        return;
    }
    if (people && e64_sound_duel(E64_DUEL_FLESH, NULL, MIN(gE64KtBlood, 4) * 0.25f) >= 0) {
        e64_sound_duel(E64_DUEL_GORE, NULL, 0.5f);
        return;
    }
    // (one sound: two in the same bank and frame, the second replaces the first -- the bounce used to swallow the hit)
    play_sound(SOUND_ACTION_HIT_3, m->marioObj->header.gfx.cameraToObject);
}

/* a fist landing on a townsperson (e64_life.c hits_this_frame): a white burst where it met the body (a flash and a few
   sparks), the camera's jolt, and the hitstop -- Mario holds his pose for a few frames (e64_weapons_fist_hitstop) while
   the one struck holds too (e64_life.c) */
static s16 sFistStop;
static void kt_freeze_anim(struct MarioState *m);

void e64_weapons_fist_hit(f32 x, f32 y, f32 z, s32 heavy) {
    struct KtPart *p;
    s32 i;

    for (i = 0; i < (heavy ? 7 : 5); i++) {
        p = kt_part(FX_SPARK);
        vec3f_set(p->pos, x, y, z);
        vec3f_set(p->vel, w_rand_s() * 16.0f, w_rand_s() * 12.0f + 6.0f, w_rand_s() * 16.0f);
        p->size = 8.0f + w_randf() * 10.0f;
        p->life = p->maxLife = 5 + (random_u16() % 5);
        p->r = p->g = p->b = 255;
    }
    p = kt_part(FX_GLINT);
    vec3f_set(p->pos, x, y, z);
    vec3f_set(p->vel, 0, 0, 0);
    p->size = heavy ? 85.0f : 65.0f;
    p->life = p->maxLife = 5;
    p->rot = random_u16();
    p->rotVel = 0x900;
    p->r = p->g = p->b = 255;
    set_camera_shake_from_hit(SHAKE_ATTACK);
    if (heavy) {
        set_fov_shake(0x100, 0x30, 0x8000);
    }
    sFistStop = heavy ? 4 : 3;
    gE64Weapons.fistHits++;
}

s32 e64_weapons_fist_hitstop(struct MarioState *m) {
    if (sFistStop <= 0 || m->marioObj == NULL) {
        return FALSE;
    }
    sFistStop--;
    kt_freeze_anim(m);
    gE64Weapons.fistStopFrames++;
    return TRUE;
}

#define KT_STRUCK 16
static struct { struct Object *obj; u16 id; } sKtStruck[KT_STRUCK];
static s32 sKtStruckNext;

static void kt_strike_objects(void) {
    struct ObjectNode *head;
    struct Object *obj;
    s32 li, i, kind, seen;

    if (!sKtAttack.active || sKtAttack.kind == KT_CUT_DASH) {
        return;
    }
    for (li = 0; li < (s32) sizeof(sObjLists); li++) {
        head = &gObjectLists[sObjLists[li]];
        for (obj = (struct Object *) head->next; obj != (struct Object *) head; obj = (struct Object *) obj->header.next) {
            if ((kind = w_react_kind(obj)) == WR_NONE || !kt_attack_hits(obj, obj->hitboxRadius, obj->hitboxHeight)) {
                continue;
            }
            for (i = 0, seen = FALSE; i < KT_STRUCK; i++) {
                seen |= sKtStruck[i].obj == obj && sKtStruck[i].id == sKtAttack.id;
            }
            if (seen) {
                continue;
            }
            sKtStruck[sKtStruckNext].obj = obj;
            sKtStruck[sKtStruckNext].id = sKtAttack.id;
            sKtStruckNext = (sKtStruckNext + 1) % KT_STRUCK;
            w_react(obj, kind);
            if (kind == WR_ARMOUR) {
                kt_fx_sparks(obj->oPosX, obj->oPosY + obj->hitboxHeight * 0.5f, obj->oPosZ, 10, 0xFFE6A0);
                play_sound(SOUND_GENERAL_CLAM_SHELL1, obj->header.gfx.cameraToObject);
                sKtHitstop = MAX(sKtHitstop, 3);
            } else {
                kt_on_hit(obj->oPosX, obj->oPosY + 110.0f, obj->oPosZ, FALSE);
            }
        }
    }
}

// the townspeople a cut reaches: a sphere over the arc in front of him (all round for the spin)
static void kt_strike_people(struct MarioState *m, f32 reach, s32 allRound) {
    f32 cx = m->pos[0], cz = m->pos[2], r = reach;
    s32 n;

    if (!allRound) {
        cx += sins(m->faceAngle[1]) * reach * 0.45f;
        cz += coss(m->faceAngle[1]) * reach * 0.45f;
        r = reach * 0.62f;
    }
    n = w_hit_sphere(cx, m->pos[1] + 80.0f, cz, r, m->faceAngle[1], 1);
    if (n > 0) {
        kt_on_hit(m->pos[0] + sins(m->faceAngle[1]) * 110.0f, m->pos[1] + 90.0f, m->pos[2] + coss(m->faceAngle[1]) * 110.0f,
                  n > sWTempleHits);    // (the temple's foes spark, no blood)
    }
}

static void kt_freeze_anim(struct MarioState *m) {
    struct AnimInfo *a = &m->marioObj->header.gfx.animInfo;

    if (a->animAccel == 0) {
        a->animFrame--;
    } else {
        a->animFrameAccelAssist -= a->animAccel;
        a->animFrame = (s16) (a->animFrameAccelAssist >> 16);
    }
}

static s32 kt_ground_move(struct MarioState *m, f32 decel) {
    m->forwardVel = approach_f32(m->forwardVel, 0.0f, decel, decel);
    mario_set_forward_vel(m, m->forwardVel);
    if (perform_ground_step(m) == GROUND_STEP_LEFT_GROUND) {
        set_mario_action(m, ACT_FREEFALL, 0);
        return TRUE;
    }
    return FALSE;
}

static s32 act_kt_slash(struct MarioState *m) {
    const struct KtCutDef *c = &sKtCuts[m->actionArg];
    s32 t = m->actionTimer, swingEnd = c->windup + c->swing;

    if (sKtHitstop > 0) {
        kt_freeze_anim(m);
        return FALSE;
    }
    if (t == 0) {
        set_mario_animation(m, c->anim);
        m->forwardVel = c->lunge;
        sKtBuffered = FALSE;
        kt_attack_begin(m->actionArg == 3 ? KT_CUT_LUNGE : KT_CUT_1 + m->actionArg, c->reach, c->halfArc);
    }
    if (t == c->windup) {
        play_mario_sound(m, SOUND_ACTION_SIDE_FLIP_UNK, c->voice);
        // the blade through the air: the combo's light cuts, its heavy third, the lunge (SM64's swish without ours)
        if (e64_sound_duel(m->actionArg == 3 ? E64_DUEL_LUNGE : E64_DUEL_CUT, NULL, m->actionArg == 2 ? 1.0f : 0.0f) < 0) {
            play_sound(SOUND_GENERAL_SWISH_AIR, m->marioObj->header.gfx.cameraToObject);
        }
        kt_trail_start(m, c->a0, c->a1, c->tiltRoll, c->tiltPitch, 0);
    }
    if (t >= c->windup && t < swingEnd) {
        if (sKtTrailNow != NULL) {
            sKtTrailNow->progress = (f32) (t - c->windup + 1) / c->swing;
            vec3f_set(sKtTrailNow->origin, m->pos[0], m->pos[1] + 80.0f, m->pos[2]);
        }
        kt_attack_live(m);
        if (t == c->windup + c->swing / 2) {
            kt_strike_people(m, c->reach, FALSE);     // (once a cut, mid-swing)
        }
    } else {
        sKtAttack.active = FALSE;
        if (t == swingEnd) {
            kt_trail_end();
        }
    }
    if (kt_ground_move(m, m->actionArg == 2 ? 4.0f : 3.0f)) {
        sKtAttack.active = FALSE;
        kt_trail_end();
        return TRUE;
    }
    if (t < c->windup && (m->input & INPUT_NONZERO_ANALOG)) {
        m->faceAngle[1] = approach_s16_symmetric(m->faceAngle[1], m->intendedYaw, 0x1800);
    }
    if (t >= swingEnd + 1 && sKtBuffered && m->actionArg < 2) {
        return set_mario_action(m, ACT_E64_SLASH, m->actionArg + 1);
    }
    if (t >= swingEnd + c->recover) {
        return set_mario_action(m, ACT_IDLE, 0);
    }
    if (t >= swingEnd + 3 && (m->input & INPUT_A_PRESSED)) {
        return set_mario_action(m, ACT_JUMP, 0);
    }
    m->actionTimer++;
    return FALSE;
}

static s8 sKtSpinSfx;     // the spin's whoosh is ours (both turns): no SM64 twirl on the second

static s32 act_kt_air_spin(struct MarioState *m) {
    s32 t = m->actionTimer, step;

    if (sKtHitstop > 0) {
        kt_freeze_anim(m);
        m->marioObj->header.gfx.angle[1] = m->faceAngle[1] + sKtSpin;
        return FALSE;
    }
    if (t == 0) {
        set_mario_animation(m, KT_SPIN_ANIM);
        m->vel[1] = MAX(m->vel[1], 22.0f);
        sKtSpin = 0;
        sKtAirSpinUsed = TRUE;
        gE64Weapons.spins++;
        play_mario_sound(m, SOUND_ACTION_SPIN, SOUND_MARIO_YAHOO);
        sKtSpinSfx = e64_sound_duel(E64_DUEL_SPIN, NULL, 0.0f) >= 0;    // (two turns in the one sample)
        kt_attack_begin(KT_CUT_SPIN, 270.0f, 0x7FFF);
        kt_trail_start(m, 0, DEG(359), 0, 0, 1);
    }
    if (t < 14) {
        sKtSpin += 0x1250;
        if (sKtTrailNow != NULL) {
            sKtTrailNow->a0 = sKtSpin - DEG(300);
            sKtTrailNow->a1 = sKtSpin;
            sKtTrailNow->progress = 1.0f;
            vec3f_set(sKtTrailNow->origin, m->pos[0], m->pos[1] + 70.0f, m->pos[2]);
            sKtTrailNow->yaw = m->faceAngle[1];
        }
        kt_attack_live(m);
        if (t == 3 || t == 10) {
            kt_strike_people(m, 270.0f, TRUE);       // (one cut a turn)
        }
        if (t == 7) {
            if (!sKtSpinSfx) {
                play_sound(SOUND_ACTION_TWIRL, m->marioObj->header.gfx.cameraToObject);
            }
            sKtAttack.id = ++sKtAttackId;         // (the second turn cuts again)
        }
        m->vel[1] = MAX(m->vel[1] - 1.2f, -8.0f);
    } else {
        sKtAttack.active = FALSE;
        kt_trail_end();
        sKtSpin = approach_s16_symmetric(sKtSpin, 0, 0x2000);
        m->vel[1] -= 4.0f;
    }
    m->forwardVel *= 0.96f;
    mario_set_forward_vel(m, m->forwardVel);
    step = perform_air_step(m, 0);
    m->marioObj->header.gfx.angle[1] = m->faceAngle[1] + sKtSpin;
    if (step == AIR_STEP_LANDED) {
        sKtAttack.active = FALSE;
        kt_trail_end();
        sKtSpin = 0;
        return set_mario_action(m, ACT_FREEFALL_LAND, 0);
    }
    if (step == AIR_STEP_HIT_WALL) {
        mario_set_forward_vel(m, 0.0f);
    }
    m->actionTimer++;
    return FALSE;
}

static s32 act_kt_dash(struct MarioState *m) {
    s32 t = m->actionTimer, i;
    Vec3f from, to;

    if (sKtHitstop > 0 && t > 12) {
        kt_freeze_anim(m);
        return FALSE;
    }
    if (t == 0) {
        set_mario_animation(m, MARIO_ANIM_START_CROUCHING);
        m->forwardVel = 0.0f;
        sKtDashN = 0;
        sKtDashHits = sKtDashTemple = 0;
        gE64Weapons.dashes++;
        kt_attack_begin(KT_CUT_DASH, 170.0f, 0x7FFF);
        play_sound(SOUND_GENERAL_SWISH_WATER, m->marioObj->header.gfx.cameraToObject);
        if (m->input & INPUT_NONZERO_ANALOG) {
            m->faceAngle[1] = m->intendedYaw;
        }
        sKtDashYaw = m->faceAngle[1];
    }
    if (t < 6) {
        m->forwardVel = 0.0f;                      // the draw stance: a breath
        if (t == 4) {
            kt_fx_glint(m->pos[0] + sins(m->faceAngle[1] + 0x3000) * 40.0f, m->pos[1] + 60.0f,
                        m->pos[2] + coss(m->faceAngle[1] + 0x3000) * 40.0f);
        }
    } else if (t < 12) {
        if (t == 6) {                              // through them: ~650 units in six frames
            set_mario_animation(m, MARIO_ANIM_RUNNING);
            play_mario_sound(m, SOUND_ACTION_SIDE_FLIP_UNK, SOUND_MARIO_HOOHOO);
            e64_sound_duel(E64_DUEL_DASH, NULL, 0.0f);     // (the rush through them)
            m->forwardVel = 110.0f;
        }
        vec3f_copy(from, m->pos);
        from[1] += 70.0f;
        kt_attack_live(m);
        if (kt_ground_move(m, 0.0f)) {
            sKtAttack.active = FALSE;
            return TRUE;
        }
        if (sKtDashN < KT_DASH_STEPS) {
            vec3f_copy(sKtDashPath[sKtDashN++], m->pos);
        }
        vec3f_copy(to, m->pos);
        to[1] += 70.0f;
        kt_fx_streak(from, to);
        m->actionTimer++;
        return FALSE;
    } else {
        sKtAttack.active = FALSE;
        if (t == 12) {
            set_mario_animation(m, MARIO_ANIM_STOP_SKID);
            m->forwardVel = 30.0f;
        }
        if (t == 22) {
            // the click: the blade back in its place, and every cut lands at once
            play_sound(SOUND_GENERAL_BIG_CLOCK, m->marioObj->header.gfx.cameraToObject);
            for (i = 0; i < sKtDashN; i++) {
                sKtDashHits += w_hit_sphere(sKtDashPath[i][0], sKtDashPath[i][1] + 80.0f, sKtDashPath[i][2], 170.0f,
                                            sKtDashYaw, 1);
                sKtDashTemple += sWTempleHits;
            }
            if (sKtDashHits > 0) {
                kt_on_hit(m->pos[0] - sins(sKtDashYaw) * 200.0f, m->pos[1] + 90.0f, m->pos[2] - coss(sKtDashYaw) * 200.0f,
                          sKtDashHits > sKtDashTemple);
            }
        }
    }
    if (kt_ground_move(m, 4.0f)) {
        return TRUE;
    }
    if (t >= 32) {
        return set_mario_action(m, ACT_IDLE, 0);
    }
    m->actionTimer++;
    return FALSE;
}

s32 e64_weapons_action(struct MarioState *m) {
    switch (m->action) {
        case ACT_E64_SLASH:    return act_kt_slash(m);
        case ACT_E64_AIR_SPIN: return act_kt_air_spin(m);
        case ACT_E64_DASH:     return act_kt_dash(m);
    }
    return set_mario_action(m, ACT_IDLE, 0);
}

static s32 kt_ground_ready(u32 a) {
    return a == ACT_IDLE || a == ACT_WALKING || a == ACT_BRAKING || a == ACT_DECELERATING || a == ACT_PANTING
           || a == ACT_START_CROUCHING || a == ACT_CROUCHING || a == ACT_STOP_CROUCHING || a == ACT_TURNING_AROUND
           || a == ACT_FINISH_TURNING_AROUND || a == ACT_JUMP_LAND_STOP || a == ACT_FREEFALL_LAND_STOP
           || a == ACT_DOUBLE_JUMP_LAND_STOP || a == ACT_SIDE_FLIP_LAND_STOP || a == ACT_JUMP_LAND
           || a == ACT_FREEFALL_LAND || a == ACT_DOUBLE_JUMP_LAND || a == ACT_START_CRAWLING || a == ACT_CRAWLING
           || a == ACT_STOP_CRAWLING;
}

static s32 kt_air_ready(u32 a) {
    return a == ACT_JUMP || a == ACT_DOUBLE_JUMP || a == ACT_TRIPLE_JUMP || a == ACT_FREEFALL || a == ACT_SIDE_FLIP
           || a == ACT_BACKFLIP || a == ACT_LONG_JUMP || a == ACT_WALL_KICK_AIR || a == ACT_TOP_OF_POLE_JUMP
           || a == ACT_WATER_JUMP;
}

static void kt_input(struct MarioState *m) {
    u32 a = m->action;

    if (!(a & ACT_FLAG_AIR)) {
        sKtAirSpinUsed = FALSE;
    }
    if (!(m->input & INPUT_B_PRESSED) || gE64Weapons.switchFrames < 4) {
        return;
    }
    if (a == ACT_E64_SLASH) {
        sKtBuffered = TRUE;
        m->input &= ~INPUT_B_PRESSED;
        return;
    }
    if (kt_air_ready(a)) {
        m->input &= ~INPUT_B_PRESSED;
        if (!sKtAirSpinUsed) {
            set_mario_action(m, ACT_E64_AIR_SPIN, 0);
        }
        return;
    }
    if (kt_ground_ready(a)) {
        m->input &= ~INPUT_B_PRESSED;
        if (m->input & INPUT_Z_DOWN) {
            set_mario_action(m, ACT_E64_DASH, 0);
        } else if (m->forwardVel > 22.0f) {
            set_mario_action(m, ACT_E64_SLASH, 3);
        } else {
            if (m->input & INPUT_NONZERO_ANALOG) {
                m->faceAngle[1] = m->intendedYaw;
            }
            set_mario_action(m, ACT_E64_SLASH, 0);
        }
    }
}

/* ===================================================================================== the shotgun: firing */
static s32 sg_muzzle_for(s32 place, Vec3f out) {
    Vec3f t;
    Mat4 m;
    s32 c;

    if (!sSgDrawn) {
        return FALSE;
    }
    for (c = 0; c < 3; c++) {
        t[c] = SG_MUZZLE_X * sSgGunPlace[place][0][c] + SG_MUZZLE_Y * sSgGunPlace[place][1][c] + sSgGunPlace[place][3][c];
    }
    for (c = 0; c < 3; c++) {
        m[3][c] = t[0] * sSgTorsoView[0][c] + t[1] * sSgTorsoView[1][c] + t[2] * sSgTorsoView[2][c] + sSgTorsoView[3][c];
    }
    get_pos_from_transform_mtx(out, m, sSgView);
    for (c = 0; c < 3; c++) {
        out[c] += gMarioState->pos[c] - sSgDrawnAt[c];
    }
    return TRUE;
}

// the objects in the blast's path (up to SG_MAX_OBJS); walls in between block it
static s32 sg_hit_objects(Vec3f o, Vec3f dir, Vec3f pellets[5], f32 wallDist, s32 *armour) {
    struct ObjectNode *head;
    struct Object *obj, *last = NULL;
    struct Surface *s;
    Vec3f c, toC;
    f32 r, h, dist, tol;
    s32 li, k, n, kind, hits = 0;

    *armour = 0;
    for (li = 0; li < (s32) sizeof(sObjLists); li++) {
        head = &gObjectLists[sObjLists[li]];
        for (obj = (struct Object *) head->next; obj != (struct Object *) head; obj = (struct Object *) obj->header.next) {
            if (hits >= SG_MAX_OBJS) {
                return hits;
            }
            if ((kind = w_react_kind(obj)) == WR_NONE) {
                continue;
            }
            r = obj->hitboxRadius;
            h = obj->hitboxHeight * 0.5f;
            vec3f_set(c, obj->oPosX, obj->oPosY - obj->hitboxDownOffset + h, obj->oPosZ);
            vec3f_set(toC, c[0] - o[0], c[1] - o[1], c[2] - o[2]);
            dist = sqrtf(toC[0] * toC[0] + toC[1] * toC[1] + toC[2] * toC[2]);
            if (dist > SG_RANGE + r || dist - r > wallDist + 40.0f
                || toC[0] * dir[0] + toC[1] * dir[1] + toC[2] * dir[2] < -r) {
                continue;
            }
            tol = MIN(dist, SG_TOLERANCE);
            for (k = 0, n = 0; k < 5; k++) {
                n += w_ray_ellipsoid(o, pellets[k], c, r + 12.0f, h + 12.0f) >= 0.0f;
            }
            if (n == 0 && w_ray_ellipsoid(o, dir, c, r + tol, h + tol) < 0.0f) {
                continue;
            }
            vec3f_normalize(toC);
            w_raycast(o, toC, MAX(dist - r * 0.7f, 1.0f), &s, obj);
            if (s != NULL) {
                continue;
            }
            w_react(obj, kind);
            sg_obj_sparks(obj, kind == WR_ARMOUR ? 6 : 3);
            *armour += kind == WR_ARMOUR;
            last = obj;
            hits++;
        }
    }
    if (last != NULL) {
        play_sound(hits > *armour ? SOUND_ACTION_HIT_2 : SOUND_ACTION_METAL_BONK, last->header.gfx.cameraToObject);
    }
    return hits;
}

// one blast from o (pitch / yaw): five pellets, where they land, the townspeople and objects they hit
static void sg_blast(Vec3f o, s16 pitch, s16 yaw, s32 place) {
    Vec3f dir, pellets[5], hit, p;
    struct Surface *s, *surfs[5];
    f32 d0, d, div, ph[3], dists[5];
    s32 i, k, armour, people = 0, metal = 0;

    gE64Weapons.shots++;
    sSgFlash = 3;
    sSgIdle = 0;
    w_dir(dir, pitch, yaw);
    vec3f_copy(pellets[0], dir);
    for (i = 0; i < 3; i++) {
        gE64Weapons.lastFrom[i] = o[i];
        gE64Weapons.lastDir[i] = dir[i];
    }
    play_sound(SOUND_OBJ_POUNDING_CANNON, gMarioState->marioObj->header.gfx.cameraToObject);
    set_camera_shake_from_hit(SHAKE_ATTACK);
    if (!sg_muzzle_for(place, p)) {
        vec3f_set(p, o[0] + dir[0] * 80.0f, o[1] + dir[1] * 80.0f, o[2] + dir[2] * 80.0f);
    }
    sg_flash(p);
    p[0] += dir[0] * 25.0f, p[1] += dir[1] * 25.0f, p[2] += dir[2] * 25.0f;
    sg_smoke(p, 30.0f, 14);

    d0 = w_raycast(o, dir, SG_RANGE, &s, NULL);
    div = MAX(d0 * SG_CHOKE, 3.0f);         // (the choke: the spread narrows with the distance to the wall)
    for (i = 1; i < 5; i++) {
        w_dir(pellets[i], pitch + (s16) (sSgPattern[i - 1][0] / div), yaw + (s16) (sSgPattern[i - 1][1] / div));
    }
    dists[0] = d0, surfs[0] = s;
    w_raycast_n(o, &pellets[1], 4, SG_RANGE, &dists[1], &surfs[1], NULL);
    for (i = 0; i < 5; i++) {
        d = dists[i];
        s = surfs[i];
        // a townsperson before the wall takes the pellet; else the wall does
        if ((k = w_hit_ray(o, pellets[i], d, SG_PEOPLE_WIDTH, 2, ph)) != 0) {
            people++;
            vec3f_set(p, ph[0], ph[1], ph[2]);
            if (k == 1) {
                w_blood(p, pellets[i], 2);
            } else {
                sg_spark(p, 10.0f + w_randf() * 10.0f);   // (the temple's foes: sparks off them)
            }
        } else if (s != NULL) {
            vec3f_set(hit, o[0] + pellets[i][0] * d, o[1] + pellets[i][1] * d, o[2] + pellets[i][2] * d);
            sg_impact(hit, s);
            metal += s->object != NULL;
        }
    }
    sg_hit_objects(o, dir, pellets, d0, &armour);
    if (people > 0) {
        play_sound(SOUND_ACTION_HIT_2, gMarioState->marioObj->header.gfx.cameraToObject);
    } else if (metal > 0) {
        play_sound(SOUND_ACTION_METAL_BONK, gMarioState->marioObj->header.gfx.cameraToObject);
    }
}

static s32 sg_can_fire_ground(struct MarioState *m) {
    u32 a = m->action, group = a & ACT_GROUP_MASK;

    if (group != ACT_GROUP_STATIONARY && group != ACT_GROUP_MOVING) {
        return FALSE;
    }
    if (a & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE | ACT_FLAG_SHORT_HITBOX | ACT_FLAG_RIDING_SHELL
             | ACT_FLAG_SWIMMING | ACT_FLAG_HANGING | ACT_FLAG_ON_POLE)) {
        return FALSE;
    }
    if (a == ACT_SLEEPING || a == ACT_START_SLEEPING || a == ACT_WAKING_UP || a == ACT_SHOCKWAVE_BOUNCE
        || a == ACT_BURNING_GROUND || a == ACT_QUICKSAND_JUMP_LAND) {
        return FALSE;
    }
    return m->heldObj == NULL;
}

static s32 sg_can_fire_air(struct MarioState *m) {
    u32 a = m->action;

    if ((a & ACT_GROUP_MASK) != ACT_GROUP_AIRBORNE) {
        return FALSE;
    }
    if (a & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE | ACT_FLAG_HANGING | ACT_FLAG_ON_POLE | ACT_FLAG_SWIMMING)) {
        return FALSE;
    }
    if (a == ACT_GROUND_POUND || a == ACT_AIR_HIT_WALL || a == ACT_LAVA_BOOST || a == ACT_BURNING_JUMP
        || a == ACT_BURNING_FALL || a == ACT_FLYING || a == ACT_VERTICAL_WIND || a == ACT_GETTING_BLOWN
        || a == ACT_SHOT_FROM_CANNON || a == ACT_THROWN_FORWARD || a == ACT_THROWN_BACKWARD) {
        return FALSE;
    }
    return m->heldObj == NULL;
}

// aim mode: the shot leaves his chest toward what the camera's centre ray meets
static void sg_aim_shot(struct MarioState *m, Vec3f from, s16 *pitch, s16 *yaw) {
    struct Surface *s;
    Vec3f camDir, target, focus;
    f32 d;

    vec3f_set(focus, m->pos[0] - coss(sSgCamYaw + 0x8000) * SG_AIM_SIDE, sSgCamY,
              m->pos[2] + sins(sSgCamYaw + 0x8000) * SG_AIM_SIDE);
    w_dir(camDir, -sSgCamPitch, sSgCamYaw + 0x8000);
    d = w_raycast(focus, camDir, SG_RANGE, &s, NULL);
    vec3f_set(target, focus[0] + camDir[0] * d, focus[1] + camDir[1] * d, focus[2] + camDir[2] * d);
    vec3f_get_dist_and_angle(from, target, &d, pitch, yaw);
}

static void sg_fire_ground(struct MarioState *m) {
    Vec3f o;
    s16 pitch, yaw;
    f32 d;

    vec3f_set(o, m->pos[0], m->pos[1] + SG_SHOT_HEIGHT, m->pos[2]);
    if (sSgAim) {
        sg_aim_shot(m, o, &pitch, &yaw);
    } else if (m->action == ACT_FIRST_PERSON) {
        vec3f_get_dist_and_angle(gLakituState.pos, gLakituState.focus, &d, &pitch, &yaw);
    } else {
        pitch = m->faceAngle[0];
        yaw = m->faceAngle[1];
    }
    sSgTimer = SG_COOLDOWN;
    gE64Weapons.shells--;
    sg_blast(o, pitch, yaw, SG_GUN_KICK);
}

static void sg_fire_air(struct MarioState *m) {
    Vec3f o;
    f32 boost = (m->action == ACT_LONG_JUMP || m->action == ACT_SLIDE_KICK) ? SG_AIR_BOOST_SLOW : SG_AIR_BOOST;

    vec3f_set(o, m->pos[0] + sins(m->faceAngle[1]) * 100.0f, m->pos[1] + SG_SHOT_HEIGHT,
              m->pos[2] + coss(m->faceAngle[1]) * 100.0f);
    if (m->vel[1] < boost) {
        m->vel[1] = boost;
    } else {
        m->vel[1] += SG_AIR_BOOST_ADD;
    }
    m->flags &= ~MARIO_UNKNOWN_08;          // no jump cut: letting go of A doesn't eat the boost
    sSgAirShotUsed = TRUE;
    sSgAirShot = 12;
    sSgTimer = SG_COOLDOWN;
    gE64Weapons.shells--;
    sg_blast(o, -0x4000, m->faceAngle[1], SG_GUN_DOWN);
}

static void sg_input(struct MarioState *m) {
    u16 down = gPlayer1Controller->buttonDown, pressed = gPlayer1Controller->buttonPressed;
    s32 bPress = (m->input & INPUT_B_PRESSED) != 0;
    s32 trigger = bPress || ((down & B_BUTTON) && sSgTimer == 0 && sSgIdle < 2);

    m->input &= ~INPUT_B_PRESSED;           // B is the trigger now: no punches, kicks or dives
    if (pressed & R_TRIG) {
        sSgAim ^= 1;
        if (sSgAim) {
            sSgAimYaw = sSgCamYaw = m->faceAngle[1] + 0x8000;
            sSgAimPitch = sSgCamPitch = 0x0800;
            sSgCamY = m->pos[1] + 230.0f;
            play_sound(SOUND_MENU_CAMERA_ZOOM_IN, gGlobalSoundSource);
        } else {
            play_sound(SOUND_MENU_CAMERA_ZOOM_OUT, gGlobalSoundSource);
        }
    }
    if (!(m->action & ACT_FLAG_AIR)) {
        sSgAirShotUsed = FALSE;
    }
    if (gE64Weapons.switchFrames < 16 || !trigger) {
        return;
    }
    if (gE64Weapons.shells <= 0) {
        if (bPress) {
            play_sound(SOUND_GENERAL_DOOR_INSERT_KEY, m->marioObj->header.gfx.cameraToObject);   // (a dry click)
        }
        return;
    }
    if (sg_can_fire_air(m)) {
        if (bPress && !sSgAirShotUsed && sSgTimer == 0) {
            gE64Weapons.reloading = FALSE;
            sg_fire_air(m);
        }
    } else if (sg_can_fire_ground(m) && sSgTimer == 0) {
        gE64Weapons.reloading = FALSE;
        sg_fire_ground(m);
    }
}

// the tube: empty -> reload; half empty and idle a moment -> topped up; a shell every SG_RELOAD_EVERY frames
static void sg_reload(struct MarioState *m) {
    if (sSgTimer == 0 && sSgIdle < 0x7FFF) {
        sSgIdle++;
    }
    if (!gE64Weapons.reloading) {
        if (gE64Weapons.shells < E64W_SHELLS && sSgTimer == 0
            && (gE64Weapons.shells <= 0 || sSgIdle >= SG_RELOAD_IDLE)) {
            gE64Weapons.reloading = TRUE;
            sSgReloadT = 0;
        }
        return;
    }
    if (++sSgReloadT >= SG_RELOAD_EVERY) {
        sSgReloadT = 0;
        gE64Weapons.shells++;
        play_sound(SOUND_GENERAL_DOOR_INSERT_KEY, m->marioObj->header.gfx.cameraToObject);
        if (gE64Weapons.shells >= E64W_SHELLS) {
            gE64Weapons.shells = E64W_SHELLS;
            gE64Weapons.reloading = FALSE;  // (no rack of the pump after it: that would hold the next shot)
        }
    }
}

// ---------------------------------------------------------------------------------------- the shotgun's camera
s32 e64_weapons_camera(struct Camera *c) {
    struct MarioState *m = gMarioState;
    struct Surface *s;
    Vec3f focus, back;
    f32 goalY, dist, maxDist;
    u16 down;

    if (!sSgAim || sWeapon != E64W_SHOTGUN || gE64Weapons.holster != E64W_OUT || m == NULL || m->marioObj == NULL
        || gPlayer1Controller == NULL) {
        return FALSE;
    }
    down = gPlayer1Controller->buttonDown;
    if (down & (L_CBUTTONS | R_CBUTTONS | U_CBUTTONS | D_CBUTTONS)) {
        sSgTurnSpeed = approach_s16_symmetric(sSgTurnSpeed, SG_AIM_TURN_MAX, SG_AIM_TURN_ACCEL);
    } else {
        sSgTurnSpeed = 0;
    }
    if (down & L_CBUTTONS) {
        sSgAimYaw += sSgTurnSpeed;
    }
    if (down & R_CBUTTONS) {
        sSgAimYaw -= sSgTurnSpeed;
    }
    if (down & U_CBUTTONS) {
        sSgAimPitch -= sSgTurnSpeed / 2;
    }
    if (down & D_CBUTTONS) {
        sSgAimPitch += sSgTurnSpeed / 2;
    }
    sSgAimPitch = W_CLAMP(sSgAimPitch, SG_AIM_PITCH_MIN, SG_AIM_PITCH_MAX);
    sSgCamYaw += (s16) (sSgAimYaw - sSgCamYaw) / 3;
    sSgCamPitch += (s16) (sSgAimPitch - sSgCamPitch) / 3;
    goalY = m->floorHeight + 230.0f;
    if (m->pos[1] + 150.0f > goalY) {
        goalY = m->pos[1] + 150.0f;
    }
    sSgCamY += (goalY - sSgCamY) * 0.35f;
    vec3f_set(focus, m->pos[0] - coss(sSgCamYaw + 0x8000) * SG_AIM_SIDE, sSgCamY,
              m->pos[2] + sins(sSgCamYaw + 0x8000) * SG_AIM_SIDE);
    maxDist = MAX(SG_AIM_DIST + SG_AIM_DIST_PITCH * sins(sSgCamPitch), 240.0f);
    w_dir(back, sSgCamPitch, sSgCamYaw);
    dist = w_raycast(focus, back, maxDist, &s, NULL);
    if (s != NULL) {
        dist = MAX(dist - 40.0f, 60.0f);
    }
    vec3f_copy(c->focus, focus);
    vec3f_set(c->pos, focus[0] + back[0] * dist, focus[1] + back[1] * dist, focus[2] + back[2] * dist);
    c->yaw = sSgCamYaw;
    return TRUE;
}

/* ===================================================================================== the arms */
static s32 w_arms_free(struct MarioState *m) {
    u32 a = m->action, group = a & ACT_GROUP_MASK;

    if (ACT_E64_WEAPON_IS(a)) {
        return TRUE;
    }
    if (group != ACT_GROUP_STATIONARY && group != ACT_GROUP_MOVING && group != ACT_GROUP_AIRBORNE) {
        return FALSE;
    }
    if (a & (ACT_FLAG_HANGING | ACT_FLAG_ON_POLE | ACT_FLAG_SWIMMING | ACT_FLAG_INTANGIBLE)) {
        return FALSE;
    }
    if (m->heldObj != NULL) {
        return FALSE;
    }
    return a != ACT_SLEEPING && a != ACT_START_SLEEPING && a != ACT_LEDGE_GRAB && a != ACT_LEDGE_CLIMB_SLOW_1
           && a != ACT_LEDGE_CLIMB_SLOW_2 && a != ACT_LEDGE_CLIMB_FAST && a != ACT_LEDGE_CLIMB_DOWN;
}

static s16 w_lerp_angle(s16 from, s16 to, f32 w) {
    return from + (s16) ((s16) (to - from) * w);
}

static f32 sg_pump_offset(void) {
    s32 f;

    if (gE64Weapons.reloading) {           // (loading: the left hand works at the tube's mouth)
        return (sSgReloadT < SG_RELOAD_EVERY / 2 ? sSgReloadT : SG_RELOAD_EVERY - sSgReloadT) * (SG_PUMP_TRAVEL * 0.25f);
    }
    if (sSgTimer > SG_PUMP_START || sSgTimer <= SG_PUMP_START - SG_PUMP_FRAMES) {
        return 0.0f;
    }
    f = SG_PUMP_START - sSgTimer;
    return (f < SG_PUMP_FRAMES / 2 ? f + 1 : SG_PUMP_FRAMES - f) * (SG_PUMP_TRAVEL / (SG_PUMP_FRAMES / 2));
}

static void sg_lerp_place(Mat4 m, s32 place, f32 w) {
    s32 r, c;

    for (r = 0; r < 4; r++) {
        for (c = 0; c < 3; c++) {
            m[r][c] += (sSgGunPlace[place][r][c] - m[r][c]) * w;
        }
    }
}

static void sg_update_pose(struct MarioState *m) {
    f32 armGoal = (sWeapon == E64W_SHOTGUN && gE64Weapons.holster == E64W_OUT && w_arms_free(m)) ? 1.0f : 0.0f;
    f32 aimGoal = (sSgAim || sSgTimer > 0) ? 1.0f : 0.0f;
    f32 downGoal = sSgAirShot > 0 ? 1.0f : 0.0f, scale;
    Vec3f x, y, z;
    s32 r, c;

    // (the draw: the gun comes off his back once the switch's first frames are over)
    if (gE64Weapons.switchFrames < 3) {
        armGoal = 0.0f;
    }
    sSgArmWeight += (armGoal - sSgArmWeight) * 0.35f;
    if (sSgArmWeight < 0.01f) {
        sSgArmWeight = 0.0f;
    }
    sSgAimWeight += (aimGoal - sSgAimWeight) * (aimGoal > sSgAimWeight ? 0.6f : 0.2f);
    sSgWAim = sSgAimWeight;
    sSgWDown += (downGoal - sSgWDown) * (downGoal > sSgWDown ? 0.7f : 0.25f);
    sSgKick = sSgTimer > SG_COOLDOWN - 7 ? (sSgTimer - (SG_COOLDOWN - 7)) / 7.0f : 0.0f;
    sSgKick *= 1.0f - sSgWDown;
    sSgPump = sg_pump_offset() / SG_PUMP_TRAVEL * (1.0f - sSgWDown);
    sSgTwist = sSgWAim * (1.0f - sSgWDown) * sSgArmWeight;
    for (r = 0; r < 4; r++) {
        for (c = 0; c < 3; c++) {
            sSgGunNow[r][c] = sSgGunPlace[SG_GUN_HOLD][r][c];
        }
        sSgGunNow[r][3] = r == 3 ? 1.0f : 0.0f;
    }
    sg_lerp_place(sSgGunNow, SG_GUN_AIM, sSgWAim);
    sg_lerp_place(sSgGunNow, SG_GUN_DOWN, sSgWDown);
    sg_lerp_place(sSgGunNow, SG_GUN_KICK, sSgKick);
    for (r = 0; r < 4; r++) {
        for (c = 0; c < 3; c++) {
            sSgGunNow[r][c] = sSgGunPlace[SG_GUN_SLUNG][r][c] + (sSgGunNow[r][c] - sSgGunPlace[SG_GUN_SLUNG][r][c]) * sSgArmWeight;
        }
    }
    scale = sqrtf(sSgGunPlace[0][0][0] * sSgGunPlace[0][0][0] + sSgGunPlace[0][0][1] * sSgGunPlace[0][0][1]
                  + sSgGunPlace[0][0][2] * sSgGunPlace[0][0][2]);
    vec3f_set(x, sSgGunNow[0][0], sSgGunNow[0][1], sSgGunNow[0][2]);
    vec3f_set(y, sSgGunNow[1][0], sSgGunNow[1][1], sSgGunNow[1][2]);
    vec3f_normalize(x);
    vec3f_cross(z, x, y);
    vec3f_normalize(z);
    vec3f_cross(y, z, x);
    for (c = 0; c < 3; c++) {
        sSgGunNow[0][c] = x[c] * scale;
        sSgGunNow[1][c] = y[c] * scale;
        sSgGunNow[2][c] = z[c] * scale;
    }
}

static s16 sg_pose_angle(s32 pose, s32 j, s32 k, s16 anim) {
    s16 v = sSgPoses[pose][j][k];

    return v == SG_KEEP ? anim : v;
}

static void kt_pose_lerp(struct KtPoseDef *out, const struct KtPoseDef *a, const struct KtPoseDef *b, f32 t) {
    s32 j, k;

    out->twist = a->twist + (s16) ((s16) (b->twist - a->twist) * t);
    out->lean = a->lean + (s16) ((s16) (b->lean - a->lean) * t);
    for (j = 0; j < KT_JOINTS; j++) {
        for (k = 0; k < 3; k++) {
            if (a->j[j][k] == KT_KEEP || b->j[j][k] == KT_KEEP) {
                out->j[j][k] = (t < 0.5f) ? a->j[j][k] : b->j[j][k];
            } else {
                out->j[j][k] = a->j[j][k] + (s16) ((s16) (b->j[j][k] - a->j[j][k]) * t);
            }
        }
    }
}

static f32 kt_goal_pose(struct MarioState *m, struct KtPoseDef *goal) {
    u32 a = m->action;
    s32 t = m->actionTimer, i, tr;
    const struct KtCutDef *c;
    f32 p;

    if (gE64KtPull) {                       // both fists on a hilt in the floor (the temple's pull)
        kt_pose_lerp(goal, &sKtPullPoses[0], &sKtPullPoses[1], W_CLAMP(gE64KtPullT, 0.0f, 1.0f));
        return 1.0f;
    }
    switch (a) {
        case ACT_E64_SLASH:
            c = &sKtCuts[m->actionArg];
            tr = m->actionArg == 3 ? 0 : m->actionArg;
            if (t < c->windup) {
                *goal = sKtTracks[tr][0];
                return 0.6f;
            }
            p = W_CLAMP((f32) (t - c->windup + 1) / c->swing, 0.0f, 1.0f) * (KT_TRACK_LEN - 1);
            i = W_CLAMP((s32) p, 0, KT_TRACK_LEN - 2);
            kt_pose_lerp(goal, &sKtTracks[tr][i], &sKtTracks[tr][i + 1], p - i);
            return t < c->windup + c->swing ? 1.0f : 0.25f;
        case ACT_E64_AIR_SPIN:
            *goal = sKtSpinPose;
            return 0.7f;
        case ACT_E64_DASH:
            *goal = sKtPoses[t < 12 ? KP_DASH_A : KP_DASH_B];
            return t < 12 ? 0.6f : 0.35f;
    }
    if (gE64Weapons.switchFrames < 10) {   // the draw: the blade raised, then down to the guard
        *goal = sKtPoses[KP_RAISE];
        return 0.5f;
    }
    if (a == ACT_IDLE || a == ACT_START_CROUCHING || a == ACT_CROUCHING) {
        *goal = sKtPoses[KP_READY];
        return 0.25f;
    }
    *goal = sKtPoses[KP_HOLD];
    return 0.3f;
}

static void kt_update_pose(struct MarioState *m) {
    struct KtPoseDef goal;
    f32 rate, want = gE64KtPull || (sWeapon == E64W_KATANA && gE64Weapons.holster == E64W_OUT && w_arms_free(m)) ? 1.0f : 0.0f;

    rate = kt_goal_pose(m, &goal);
    if (sKtWeight <= 0.01f) {
        sKtNow = goal;
    } else {
        kt_pose_lerp(&sKtNow, &sKtNow, &goal, rate);
    }
    sKtWeight += (want - sKtWeight) * 0.35f;
    if (sKtWeight < 0.01f) {
        sKtWeight = 0.0f;
    }
}

void e64_weapons_anim_part(s16 *rot) {
    s32 joint, j, k;
    s16 t, v;

    if (sSgArmWeight <= 0.0f && sKtWeight <= 0.0f) {
        return;
    }
    joint = w_mario_joint();
    if (joint < 2 || joint > 11) {
        return;
    }
    if (sSgArmWeight > 0.0f) {
        j = joint - SG_J0;
        if (j < 2) {                        // aiming, his torso turns (left shoulder forward), his head back
            rot[0] += (s16) ((j == 0 ? SG_AIM_TWIST : -SG_AIM_TWIST) * sSgTwist);
        } else {
            for (k = 0; k < 3; k++) {
                t = sg_pose_angle(SG_POSE_HOLD, j, k, rot[k]);
                t = w_lerp_angle(t, sg_pose_angle(SG_POSE_AIM, j, k, rot[k]), sSgWAim);
                t = w_lerp_angle(t, sg_pose_angle(SG_POSE_DOWN, j, k, rot[k]), sSgWDown);
                t = w_lerp_angle(t, sg_pose_angle(SG_POSE_KICK, j, k, rot[k]), sSgKick);
                if (j < 6) {                // the left arm racks the pump
                    t = w_lerp_angle(t, sg_pose_angle(SG_POSE_PUMP, j, k, rot[k]), sSgPump);
                }
                rot[k] = w_lerp_angle(rot[k], t, sSgArmWeight);
            }
        }
    }
    if (sKtWeight > 0.0f) {
        if (joint == 2) {                   // the torso: the twist and the lean
            rot[0] += (s16) (sKtNow.twist * sKtWeight);
            rot[2] += (s16) (sKtNow.lean * sKtWeight);
        } else if (joint == 3) {            // the head looks where he's going
            rot[0] -= (s16) (sKtNow.twist * sKtWeight * 0.6f);
        } else if ((j = joint - KT_J0) >= 0 && j < KT_JOINTS) {
            for (k = 0; k < 3; k++) {
                v = sKtNow.j[j][k];
                if (v != KT_KEEP) {
                    rot[k] = w_lerp_angle(rot[k], v, sKtWeight);
                }
            }
        }
    }
}

/* ===================================================================================== drawing */
#include "model/weapons_model.inc.c"
#include "model/katana_blood.inc.c"

static const Vtx sQuad[] = {
    { { { -16, -16, 0 }, 0, { 0, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 16, -16, 0 }, 0, { 1024, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 16, 16, 0 }, 0, { 1024, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { -16, 16, 0 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
};
static const Vtx sFlashVtx[] = {
    { { { 0, -10, 0 }, 0, { 0, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 40, -10, 0 }, 0, { 1024, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 40, 10, 0 }, 0, { 1024, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 0, 10, 0 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 0, 0, -10 }, 0, { 0, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 40, 0, -10 }, 0, { 1024, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 40, 0, 10 }, 0, { 1024, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 0, 0, 10 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 4, -14, -14 }, 0, { 0, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 4, -14, 14 }, 0, { 1024, 1024 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 4, 14, 14 }, 0, { 1024, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 4, 14, -14 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
};
static const Vtx sChipVtx[] = {
    { { { -4, -3, -4 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
    { { { 4, -3, -4 }, 0, { 0, 0 }, { 0xb8, 0xb8, 0xb8, 0xff } } },
    { { { 0, -3, 5 }, 0, { 0, 0 }, { 0xd8, 0xd8, 0xd8, 0xff } } },
    { { { 0, 4, 0 }, 0, { 0, 0 }, { 0xff, 0xff, 0xff, 0xff } } },
};
static const Gfx sQuadTris[] = {
    gsSPVertex(sQuad, 4, 0),
    gsSP2Triangles(0, 1, 2, 0x0, 0, 2, 3, 0x0),
    gsSPEndDisplayList(),
};
static const Gfx sChipTris[] = {
    gsSPVertex(sChipVtx, 4, 0),
    gsSP2Triangles(0, 2, 1, 0x0, 0, 1, 3, 0x0),
    gsSP2Triangles(1, 2, 3, 0x0, 2, 0, 3, 0x0),
    gsSPEndDisplayList(),
};

// a billboard (or a tumbling chip) at a world position, turned by rot about the view axis, into view space
static Mtx *w_billboard(Mat4 view, Vec3f pos, f32 scale, s16 rot, s16 rx, s16 ry, s32 tumble) {
    Mtx *mtx = alloc_display_list(sizeof(Mtx));
    Mat4 m;
    f32 x = pos[0], y = pos[1], z = pos[2];

    if (mtx == NULL) {
        return NULL;
    }
    if (tumble) {
        Mat4 obj;
        Vec3s r;
        s32 i;

        vec3s_set(r, rx, ry, 0);
        mtxf_rotate_zxy_and_translate(obj, pos, r);
        for (i = 0; i < 3; i++) {
            obj[i][0] *= scale, obj[i][1] *= scale, obj[i][2] *= scale;
        }
        mtxf_mul(m, obj, view);
    } else {
        f32 cs = coss(rot) * scale, sn = sins(rot) * scale;
        mtxf_identity(m);
        m[0][0] = cs, m[0][1] = sn, m[1][0] = -sn, m[1][1] = cs, m[2][2] = scale;
        m[3][0] = x * view[0][0] + y * view[1][0] + z * view[2][0] + view[3][0];
        m[3][1] = x * view[0][1] + y * view[1][1] + z * view[2][1] + view[3][1];
        m[3][2] = x * view[0][2] + y * view[1][2] + z * view[2][2] + view[3][2];
    }
    mtxf_to_mtx(mtx, m);
    return mtx;
}

// the gun (opaque) and its flash (translucent), in torso space: torsoMtx is his torso as drawn
static void sg_draw_gun(Mat4 *torsoMtx) {
    Gfx *dl, *g;
    Mtx *m;
    Mat4 gun, world, tmp;
    s32 r;

    w_copy_mat(gun, sSgGunNow);
    w_copy_mat(sSgTorsoView, *torsoMtx);
    w_copy_mat(sSgView, *gCurGraphNodeCamera->matrixPtr);
    vec3f_copy(sSgDrawnAt, gMarioState->pos);
    sSgDrawn = TRUE;
    // (every matrix here is loaded whole, never pushed / multiplied / popped: a pushed matrix in a list appended to
    // the layers drew the flash as a screen-wide black bar and lost the gun in GLideN64 -- docs weapons.md)
    g = dl = alloc_display_list(6 * sizeof(Gfx));
    m = alloc_display_list(2 * sizeof(Mtx));
    if (dl == NULL || m == NULL) {
        return;
    }
    mtxf_mul(world, gun, *torsoMtx);
    mtxf_to_mtx(&m[0], world);
    for (r = 0; r < 4; r++) {               // (the tests: the gun stays in his hands, test_weapons.py)
        vec3f_copy(gE64Weapons.gunView[r], world[r]);
    }
    gE64Weapons.gunFrame = gGlobalTimer;
    gE64Weapons.armWeight = sSgArmWeight;
    gSPMatrix(g++, &m[0], G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
    gSPDisplayList(g++, sg_sg_body_dl_opaque);
    mtxf_identity(tmp);
    tmp[3][0] = -sg_pump_offset();
    mtxf_mul(world, tmp, gun);
    mtxf_mul(tmp, world, *torsoMtx);
    mtxf_to_mtx(&m[1], tmp);
    gSPMatrix(g++, &m[1], G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
    gSPDisplayList(g++, sg_sg_pump_dl_opaque);
    gSPEndDisplayList(g);
    e64_geo_append(dl, LAYER_OPAQUE);
    if (sSgArmWeight > 0.5f) {
        gE64Weapons.drawn++;
    }
    if (sSgFlash <= 0) {
        return;
    }
    g = dl = alloc_display_list(24 * sizeof(Gfx));
    m = alloc_display_list(sizeof(Mtx));
    if (dl == NULL || m == NULL) {
        return;
    }
    {
        Vec3f t, sc;
        Vec3s r;
        f32 s = 0.8f + w_randf() * 0.7f;

        vec3f_set(t, SG_MUZZLE_X, SG_MUZZLE_Y, 0.0f);
        vec3s_set(r, random_u16(), 0, 0);
        mtxf_rotate_zxy_and_translate(tmp, t, r);
        vec3f_set(sc, s * (sSgFlash + 1) * 0.5f, s, s);
        mtxf_scale_vec3f(world, tmp, sc);
        mtxf_mul(tmp, world, gun);
        mtxf_mul(world, tmp, *torsoMtx);
        mtxf_to_mtx(m, world);
    }
    gSPMatrix(g++, m, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
    gDPPipeSync(g++);
    gSPClearGeometryMode(g++, G_LIGHTING | G_CULL_BACK | G_FOG);
    gDPSetRenderMode(g++, G_RM_ZB_XLU_SURF, G_RM_ZB_XLU_SURF2);
    gDPSetCombineLERP(g++, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0);
    gDPSetPrimColor(g++, 0, 0, 255, 230, 140, 255);
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
    gDPLoadTextureBlock(g++, sg_tex_sg_star, G_IM_FMT_IA, G_IM_SIZ_8b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
    gSPVertex(g++, sFlashVtx, 12, 0);
    gSP2Triangles(g++, 0, 1, 2, 0x0, 0, 2, 3, 0x0);
    gSP2Triangles(g++, 4, 5, 6, 0x0, 4, 6, 7, 0x0);
    gSP2Triangles(g++, 8, 9, 10, 0x0, 8, 10, 11, 0x0);
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPPipeSync(g++);
    gSPSetGeometryMode(g++, G_LIGHTING | G_CULL_BACK);
    gDPSetRenderMode(g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPEndDisplayList(g);
    e64_geo_append(dl, LAYER_TRANSPARENT);
}

enum { SG_WORLD_OPA, SG_WORLD_DECAL, SG_WORLD_XLU };

static void sg_draw_world(s32 which) {
    Mat4 *view = gCurGraphNodeCamera->matrixPtr;
    Gfx *dl, *g;
    Mtx *pm;
    struct SgPart *p;
    s32 i, n;
    f32 k;

    n = which == SG_WORLD_DECAL ? sSgDecalCount
        : which == SG_WORLD_OPA ? sSgKindCount[SG_FX_PIECE] : sSgKindCount[SG_FX_SMOKE] + sSgKindCount[SG_FX_SPARK] + sSgKindCount[SG_FX_FLASH];
    if (n <= 0) {
        return;
    }
    g = dl = alloc_display_list((40 + n * 4) * sizeof(Gfx));
    if (dl == NULL) {
        return;
    }
    gDPPipeSync(g++);
    gSPClearGeometryMode(g++, G_LIGHTING | G_FOG);
    if (which == SG_WORLD_DECAL) {
        gDPSetRenderMode(g++, G_RM_AA_ZB_XLU_DECAL, G_RM_AA_ZB_XLU_DECAL2);
        gDPSetCombineLERP(g++, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0);
        gDPSetPrimColor(g++, 0, 0, 255, 255, 255, 255);
        gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        gDPLoadTextureBlock(g++, sg_tex_sg_hole, G_IM_FMT_IA, G_IM_SIZ_8b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
        for (i = 0; i < SG_MAX_DECALS; i++) {
            if (sSgDecals[i].alive && (pm = alloc_display_list(sizeof(Mtx))) != NULL) {
                Mat4 dv;
                mtxf_mul(dv, sSgDecals[i].m, *view);
                mtxf_to_mtx(pm, dv);
                gSPMatrix(g++, pm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
                gSPDisplayList(g++, sQuadTris);
            }
        }
        gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
        gDPPipeSync(g++);
    } else if (which == SG_WORLD_OPA) {
        gDPSetCombineLERP(g++, SHADE, 0, PRIMITIVE, 0, 0, 0, 0, SHADE, SHADE, 0, PRIMITIVE, 0, 0, 0, 0, SHADE);
        for (i = 0; i < SG_MAX_PARTS; i++) {
            p = &sSgParts[i];
            if (p->life > 0 && p->kind == SG_FX_PIECE && (pm = w_billboard(*view, p->pos, p->size, 0, p->rx, p->ry, TRUE)) != NULL) {
                gDPSetPrimColor(g++, 0, 0, p->r, p->g, p->b, 255);
                gSPMatrix(g++, pm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
                gSPDisplayList(g++, sChipTris);
            }
        }
        gDPPipeSync(g++);
    } else {
        gDPSetRenderMode(g++, G_RM_ZB_XLU_SURF, G_RM_ZB_XLU_SURF2);
        gDPSetCombineLERP(g++, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0);
        gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        if (sSgKindCount[SG_FX_SMOKE] > 0) {
            gDPLoadTextureBlock(g++, sg_tex_sg_smoke, G_IM_FMT_IA, G_IM_SIZ_16b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
            for (i = 0; i < SG_MAX_PARTS; i++) {
                p = &sSgParts[i];
                if (p->life > 0 && p->kind == SG_FX_SMOKE && (pm = w_billboard(*view, p->pos, p->size / 16.0f, 0, 0, 0, FALSE)) != NULL) {
                    k = (f32) p->life / p->maxLife;
                    gDPSetPrimColor(g++, 0, 0, p->r, p->g, p->b, (u8) (170.0f * k));
                    gSPMatrix(g++, pm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
                    gSPDisplayList(g++, sQuadTris);
                }
            }
        }
        if (sSgKindCount[SG_FX_SPARK] + sSgKindCount[SG_FX_FLASH] > 0) {
            gDPPipeSync(g++);
            gDPLoadTextureBlock(g++, sg_tex_sg_star, G_IM_FMT_IA, G_IM_SIZ_8b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
            for (i = 0; i < SG_MAX_PARTS; i++) {
                p = &sSgParts[i];
                if (p->life > 0 && (p->kind == SG_FX_SPARK || p->kind == SG_FX_FLASH)
                    && (pm = w_billboard(*view, p->pos, p->size / 16.0f, 0, 0, 0, FALSE)) != NULL) {
                    k = (f32) p->life / p->maxLife;
                    if (p->kind == SG_FX_FLASH) {
                        gDPSetPrimColor(g++, 0, 0, 255, 236, 170, 255);
                    } else {
                        gDPSetPrimColor(g++, 0, 0, 255, 200 + (u8) (55.0f * k), 90 + (u8) (140.0f * k), 255);
                    }
                    gSPMatrix(g++, pm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
                    gSPDisplayList(g++, sQuadTris);
                }
            }
        }
        gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
        gDPPipeSync(g++);
        gDPSetRenderMode(g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    }
    gSPSetGeometryMode(g++, G_LIGHTING);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPEndDisplayList(g);
    e64_geo_append(dl, which == SG_WORLD_OPA ? LAYER_OPAQUE : which == SG_WORLD_DECAL ? LAYER_TRANSPARENT_DECAL : LAYER_TRANSPARENT);
}

// a crescent: the arc from the blade's head back along what it swept (the hilt's end clear, a coloured glow, the
// white-hot path of the tip), fading toward the tail and as it dies
#define KT_ARC_SEG 16
static Gfx *kt_draw_trail(Gfx *g, struct KtTrail *t) {
    static const f32 rings[3] = { 0.0f, 0.72f, 1.0f };
    Vtx *v = alloc_display_list((KT_ARC_SEG + 1) * 3 * sizeof(Vtx)), *vv;
    Mat4 basis;
    Vec3s rot;
    s32 i, ri, n = KT_ARC_SEG, q, base, cnt;
    f32 k, span, back, ang, sa, ca, rad, px, pz, fade;
    s16 head;
    u8 cr, cg, cb;

    if (v == NULL) {
        return g;
    }
    vec3s_set(rot, t->pitch, t->yaw, t->roll);
    mtxf_rotate_zxy_and_translate(basis, t->origin, rot);
    span = (f32) (s16) (t->a1 - t->a0);
    if (t->a1 == DEG(359)) {
        span = 65000.0f;
    }
    head = t->a0 + (s16) (span * MIN(t->progress, 1.0f));
    k = 1.0f - (f32) t->fade / KT_TRAIL_FADE;
    switch (t->color) {
        case 1:  cr = 255, cg = 60, cb = 170; break;      // the spin: hot pink
        case 2:  cr = 255, cg = 170, cb = 40;  break;     // the dash: gold
        default: cr = 30, cg = 150, cb = 255; break;      // a cut: electric blue
    }
    for (i = 0; i <= n; i++) {
        back = (f32) i / n;
        ang = (f32) head - span * MIN(t->progress, 1.0f) * back;
        sa = sins((s16) (s32) ang);
        ca = coss((s16) (s32) ang);
        fade = k * (1.0f - back) * (1.0f - 0.4f * back);
        for (ri = 0; ri < 3; ri++) {
            rad = t->r0 + (t->r1 - t->r0) * rings[ri];
            px = sa * rad;
            pz = ca * rad;
            vv = &v[i * 3 + ri];
            vv->v.ob[0] = (s16) (px * basis[0][0] + pz * basis[2][0] + basis[3][0]);
            vv->v.ob[1] = (s16) (px * basis[0][1] + pz * basis[2][1] + basis[3][1]);
            vv->v.ob[2] = (s16) (px * basis[0][2] + pz * basis[2][2] + basis[3][2]);
            vv->v.flag = 0;
            vv->v.tc[0] = (s16) (back * 31 * 32);
            vv->v.tc[1] = (s16) (rings[ri] * 31 * 32);
            if (ri == 2) {
                vv->v.cn[0] = 255, vv->v.cn[1] = 255, vv->v.cn[2] = 255;
                vv->v.cn[3] = (u8) (255.0f * fade);
            } else {
                vv->v.cn[0] = cr, vv->v.cn[1] = cg, vv->v.cn[2] = cb;
                vv->v.cn[3] = ri == 1 ? (u8) (240.0f * fade) : 0;
            }
        }
    }
    for (base = 0; base < n; base += 4) {
        cnt = MIN(4, n - base);
        gSPVertex(g++, &v[base * 3], (cnt + 1) * 3, 0);
        for (q = 0; q < cnt; q++) {
            gSP2Triangles(g++, q * 3 + 0, q * 3 + 1, q * 3 + 4, 0x0, q * 3 + 0, q * 3 + 4, q * 3 + 3, 0x0);
            gSP2Triangles(g++, q * 3 + 1, q * 3 + 2, q * 3 + 5, 0x0, q * 3 + 1, q * 3 + 5, q * 3 + 4, 0x0);
        }
    }
    return g;
}

// a speed line from a to b (world), turned to face the camera, w wide
static Gfx *kt_draw_ribbon(Gfx *g, Vec3f a, Vec3f b, f32 w, u8 alpha) {
    Vtx *v = alloc_display_list(4 * sizeof(Vtx));
    Vec3f d, c, side;
    f32 l;
    s32 i;

    if (v == NULL) {
        return g;
    }
    for (i = 0; i < 3; i++) {
        d[i] = b[i] - a[i];
        c[i] = gLakituState.pos[i] - (a[i] + b[i]) / 2;
    }
    vec3f_cross(side, d, c);
    l = sqrtf(side[0] * side[0] + side[1] * side[1] + side[2] * side[2]);
    if (l < 1.0f) {
        return g;
    }
    for (i = 0; i < 3; i++) {
        side[i] *= w / 2 / l;
    }
    for (i = 0; i < 4; i++) {
        f32 *p = (i == 0 || i == 3) ? a : b;
        f32 sg = (i < 2) ? -1.0f : 1.0f;

        v[i].v.ob[0] = (s16) (p[0] + side[0] * sg);
        v[i].v.ob[1] = (s16) (p[1] + side[1] * sg);
        v[i].v.ob[2] = (s16) (p[2] + side[2] * sg);
        v[i].v.flag = 0;
        v[i].v.tc[0] = (i == 0 || i == 3) ? 31 * 32 : 0;
        v[i].v.tc[1] = (i < 2) ? 0 : 31 * 32;
        v[i].v.cn[0] = 255, v[i].v.cn[1] = 240, v[i].v.cn[2] = 200;
        v[i].v.cn[3] = alpha;
    }
    gSPVertex(g++, v, 4, 0);
    gSP2Triangles(g++, 0, 1, 2, 0x0, 0, 2, 3, 0x0);
    return g;
}

static void kt_draw_world(void) {
    Mat4 *view = gCurGraphNodeCamera->matrixPtr;
    Gfx *dl, *g;
    Mtx *vm, *pm;
    struct KtPart *p;
    s32 i, trails = 0;
    f32 k;

    for (i = 0; i < KT_TRAILS; i++) {
        trails += sKtTrails[i].live;
    }
    for (i = 0; i < KT_MAX_PARTS; i++) {
        trails += sKtParts[i].life > 0 && sKtParts[i].kind == FX_STREAK;
    }
    if (sKtPartCount == 0 && trails == 0) {
        return;
    }
    g = dl = alloc_display_list((60 + sKtPartCount * 6 + trails * 40) * sizeof(Gfx));
    vm = alloc_display_list(sizeof(Mtx));
    if (dl == NULL || vm == NULL) {
        return;
    }
    mtxf_to_mtx(vm, *view);
    gDPPipeSync(g++);
    gSPClearGeometryMode(g++, G_LIGHTING | G_CULL_BACK | G_FOG);
    gDPSetRenderMode(g++, G_RM_ZB_XLU_SURF, G_RM_ZB_XLU_SURF2);
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
    if (trails > 0) {
        gSPMatrix(g++, vm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
        gDPSetCombineLERP(g++, TEXEL0, 0, SHADE, 0, TEXEL0, 0, SHADE, 0, TEXEL0, 0, SHADE, 0, TEXEL0, 0, SHADE, 0);
        gDPLoadTextureBlock(g++, kt_tex_slash, G_IM_FMT_IA, G_IM_SIZ_8b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5,
                            G_TX_NOLOD, G_TX_NOLOD);
        for (i = 0; i < KT_TRAILS; i++) {
            if (sKtTrails[i].live) {
                g = kt_draw_trail(g, &sKtTrails[i]);
            }
        }
        for (i = 0; i < KT_MAX_PARTS; i++) {
            p = &sKtParts[i];
            if (p->life > 0 && p->kind == FX_STREAK) {
                g = kt_draw_ribbon(g, p->pos, p->vel, 90.0f * p->life / p->maxLife, (u8) (230 * p->life / p->maxLife));
            }
        }
    }
    gDPPipeSync(g++);
    gDPSetCombineLERP(g++, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0);
    gDPLoadTextureBlock(g++, kt_tex_sparkle, G_IM_FMT_IA, G_IM_SIZ_8b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5,
                        G_TX_NOLOD, G_TX_NOLOD);
    for (i = 0; i < KT_MAX_PARTS; i++) {
        p = &sKtParts[i];
        if (p->life <= 0 || p->kind == FX_STREAK) {
            continue;
        }
        k = (f32) p->life / p->maxLife;
        pm = w_billboard(*view, p->pos, p->size / 32.0f * (p->kind == FX_GLINT ? (0.4f + 0.6f * sins(k * 0x8000)) : k),
                         p->rot, 0, 0, FALSE);
        if (pm == NULL) {
            continue;
        }
        gDPSetPrimColor(g++, 0, 0, p->r, p->g, p->b, (u8) (255.0f * MIN(1.0f, k * 2.0f)));
        gSPMatrix(g++, pm, G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
        gSPDisplayList(g++, sQuadTris);
    }
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPPipeSync(g++);
    gSPSetGeometryMode(g++, G_LIGHTING | G_CULL_BACK);
    gDPSetRenderMode(g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPEndDisplayList(g);
    e64_geo_append(dl, LAYER_TRANSPARENT);
}

static s32 sDrawFrame = -1;

/* Called for every animated part of Mario once its matrix is known: the gun on his torso, the blade in his right
   fist; the world effects (holes, smoke, sparks, chips, blood, crescents) once a frame from his root. */
void e64_weapons_part_drawn(Mat4 *mtx) {
    s32 joint;
    u32 t0;

    if (gCurGraphNodeCamera == NULL || (joint = w_mario_joint()) < 0) {
        return;
    }
    t0 = osGetCount();
    if (joint == 0 && sDrawFrame != (s32) gGlobalTimer) {
        sDrawFrame = (s32) gGlobalTimer;
        gE64Weapons.drawTicks = 0;
        sKtDrawn = FALSE;
        sg_draw_world(SG_WORLD_OPA);
        sg_draw_world(SG_WORLD_DECAL);
        sg_draw_world(SG_WORLD_XLU);
        kt_draw_world();
    } else if (joint == SG_J0) {
        if (sWeapon == E64W_SHOTGUN && gE64Weapons.holster != E64W_IN_VEHICLE) {
            sg_draw_gun(mtx);
        }
    } else if (joint == 7 || joint == KT_RHAND) {
        vec3f_copy(gE64Weapons.handView[joint == KT_RHAND], (*mtx)[3]);
        if (gE64KtPull) {
            // (the fist's grip point in the world, as drawn: the pull brings the hilt to it)
            Mat4 at;
            s32 r, c;
            for (r = 0; r < 4; r++) {
                for (c = 0; c < 4; c++) {
                    at[r][c] = (*mtx)[r][c];
                }
            }
            for (c = 0; c < 3; c++) {
                at[3][c] = KT_FIST_X * (*mtx)[0][c] + KT_FIST_Y * (*mtx)[1][c] + KT_FIST_Z * (*mtx)[2][c] + (*mtx)[3][c];
            }
            get_pos_from_transform_mtx(gE64KtFist[joint == KT_RHAND ? 0 : 1], at, *gCurGraphNodeCamera->matrixPtr);
            gE64KtFistFrame = gGlobalTimer;
        }
    }
    if (joint == KT_RHAND) {
        Gfx *dl;
        if (sWeapon == E64W_KATANA && gE64Weapons.holster == E64W_OUT && sKtWeight >= 0.5f
            && (dl = alloc_display_list(2 * sizeof(Gfx))) != NULL) {
            gSPDisplayList(&dl[0], kt_katana_mario_dl);
            gSPEndDisplayList(&dl[1]);
            e64_geo_append(dl, LAYER_OPAQUE);
            if (gE64KtBlood > 0 && (dl = alloc_display_list(2 * sizeof(Gfx))) != NULL) {
                // the blood on the blade (katana_blood.inc.c: it runs further up it with each level)
                gSPDisplayList(&dl[0], kt_blood_dl[MIN(gE64KtBlood, 4)]);
                gSPEndDisplayList(&dl[1]);
                e64_geo_append(dl, LAYER_OPAQUE);
            }
            sKtDrawn = TRUE;
            gE64Weapons.drawn++;
        }
    }
    gE64Weapons.drawTicks += osGetCount() - t0;
}

/* ===================================================================================== the switch, the holster */
static s32 w_holster_reason(struct MarioState *m) {
    u32 a = m->action;

    if (a == ACT_E64_DRIVE || gE64Plane.mstate != MS_NONE || (a & ACT_FLAG_RIDING_SHELL)) {
        return E64W_IN_VEHICLE;
    }
    if ((a & ACT_GROUP_MASK) == ACT_GROUP_SUBMERGED || (a & (ACT_FLAG_SWIMMING | ACT_FLAG_METAL_WATER))) {
        return E64W_IN_WATER;
    }
    return E64W_OUT;
}

// the weapon comes out (a switch, or back on foot): its draw animation and sound
static void w_draw_weapon(struct MarioState *m) {
    gE64Weapons.switchFrames = 0;
    sSgAim = FALSE;
    if (sWeapon == E64W_SHOTGUN) {
        sSgTimer = MAX(sSgTimer, SG_PUMP_START + 3);   // (the pump racks as it comes up: the sounds come with it)
        sSgArmWeight = MIN(sSgArmWeight, 0.2f);
    } else if (sWeapon == E64W_KATANA) {
        play_sound(SOUND_GENERAL_SWISH_AIR, m->marioObj->header.gfx.cameraToObject);
    } else {
        play_sound(SOUND_ACTION_SPIN, m->marioObj->header.gfx.cameraToObject);
    }
}

static void w_switch(struct MarioState *m, s32 dir) {
    if (ACT_E64_WEAPON_IS(m->action)) {
        return;                             // (not in the middle of a cut)
    }
    sWhPrev = sWeapon;
    sWeapon = (sWeapon + dir + E64W_COUNT) % E64W_COUNT;
    gE64Weapons.weapon = sWeapon;
    gE64Weapons.switches++;
    sKtAttack.active = FALSE;
    gE64Weapons.reloading = FALSE;
    play_sound(SOUND_MENU_CHANGE_SELECT, gGlobalSoundSource);
    if (gE64Weapons.holster == E64W_OUT) {
        w_draw_weapon(m);
    } else {
        gE64Weapons.switchFrames = 0;
    }
}

// the fists: a punch or kick that goes out (counted; the tests' stand-ins in front of him are hit)
static void w_fists(struct MarioState *m) {
    s32 blow = m->flags & (MARIO_PUNCHING | MARIO_KICKING | MARIO_TRIPPING);

    if (blow && (!sPrevPunch || m->action != sPrevPunchAction || m->actionArg != sPrevPunchArg)) {
        f32 ahead = (blow & MARIO_KICKING) ? 80.0f : 70.0f;
        // (the people's code sees his punches and kicks itself, e64_life.c: only the tests' stand-ins are hit here)
        s32 n = w_targets_sphere(m->pos[0] + sins(m->faceAngle[1]) * ahead, m->pos[1] + ((blow & MARIO_PUNCHING) ? 80.0f : 50.0f),
                                 m->pos[2] + coss(m->faceAngle[1]) * ahead, 90.0f, 3);
        gE64Weapons.punches++;
        if (n > 0) {
            Vec3f p, dir;
            vec3f_set(p, m->pos[0] + sins(m->faceAngle[1]) * 90.0f, m->pos[1] + 80.0f, m->pos[2] + coss(m->faceAngle[1]) * 90.0f);
            vec3f_set(dir, sins(m->faceAngle[1]), 0.3f, coss(m->faceAngle[1]));
            w_blood(p, dir, 2);
            play_sound(SOUND_ACTION_HIT_2, m->marioObj->header.gfx.cameraToObject);
        }
    }
    sPrevPunch = blow;
    sPrevPunchAction = m->action;
    sPrevPunchArg = m->actionArg;
}

void e64_weapons_before_step(struct MarioState *m) {
    u16 pressed;
    u32 t0 = osGetCount();

    if (gPlayer1Controller == NULL || m->marioObj == NULL) {
        return;
    }
    pressed = gPlayer1Controller->buttonPressed;
    gE64Weapons.holster = w_holster_reason(m);
    if (gE64Weapons.autoFire > 0) {          // (tests: a weapon, firing / slashing without a pad)
        s32 w = (gE64Weapons.autoFire - 1) % E64W_COUNT;
        if (w != sWeapon) {
            sWhPrev = sWeapon;
            sWeapon = gE64Weapons.weapon = w;
            w_draw_weapon(m);
        }
        if ((gGlobalTimer & 3) == 0) {
            m->input |= INPUT_B_PRESSED;
        }
    }
    if (gE64Weapons.holster != E64W_IN_VEHICLE && m->action != ACT_E64_DRIVE) {
        if (pressed & R_JPAD) {
            w_switch(m, 1);
        } else if (pressed & L_JPAD) {
            w_switch(m, -1);
        }
    }
    if (gE64Weapons.holster == E64W_OUT && m->action != ACT_E64_DRIVE) {
        if (sWeapon == E64W_SHOTGUN) {
            sg_input(m);
        } else if (sWeapon == E64W_KATANA) {
            kt_input(m);
        }
    }
    gE64Weapons.ticks = osGetCount() - t0;
}

void e64_weapons_after_step(struct MarioState *m) {
    static s32 sWasOut = TRUE;
    u32 t0 = osGetCount();
    s32 out;

    if (m->marioObj == NULL) {
        return;
    }
    sLevelFrames++;
    gE64Weapons.holster = w_holster_reason(m);
    out = gE64Weapons.holster == E64W_OUT;
    if (out && !sWasOut && sWeapon != E64W_FISTS) {
        sWhPrev = sWeapon;
        w_draw_weapon(m);                   // back on foot: it comes out again
    }
    if (!out) {
        sSgAim = FALSE;
        gE64Weapons.reloading = FALSE;
    }
    sWasOut = out;
    if (gE64Weapons.switchFrames < 0x7FFF) {
        gE64Weapons.switchFrames++;
    }
    if (sKtHitstop > 0) {
        sKtHitstop--;
    }
    // the shotgun
    if (sSgTimer == SG_PUMP_START) {
        play_sound(SOUND_GENERAL_DOOR_TURN_KEY, m->marioObj->header.gfx.cameraToObject);
    } else if (sSgTimer == SG_PUMP_START - SG_PUMP_FRAMES / 2) {
        play_sound(SOUND_GENERAL_DOOR_INSERT_KEY, m->marioObj->header.gfx.cameraToObject);
    }
    if (sSgTimer > 0) {
        sSgTimer--;
    }
    if (sSgFlash > 0) {
        sSgFlash--;
    }
    if (sSgAirShot > 0) {
        sSgAirShot--;
    }
    if (sWeapon == E64W_SHOTGUN && out) {
        sg_reload(m);
        if (sSgAim && (m->action & ACT_GROUP_MASK) == ACT_GROUP_STATIONARY
            && !(m->action & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE))) {
            m->faceAngle[1] = approach_s16_symmetric(m->faceAngle[1], (s16) (sSgCamYaw + 0x8000), 0x1800);
            m->marioObj->header.gfx.angle[1] = m->faceAngle[1];
        }
    }
    if (sWeapon == E64W_SHOTGUN || sSgArmWeight > 0.0f) {
        sg_update_pose(m);
    }
    // the katana
    if (sWeapon == E64W_KATANA || sKtWeight > 0.0f || gE64KtPull) {
        kt_update_pose(m);
        if (gE64KtPull) {
            sKtWeight = 1.0f;               // (on the hilt from the first frame: no arms easing in through it)
        }
    }
    if (!ACT_E64_WEAPON_IS(m->action)) {
        sKtAttack.active = FALSE;
        if (sKtTrailNow != NULL) {
            kt_trail_end();
        }
    } else {
        kt_strike_objects();
    }
    if ((sWeapon == E64W_SHOTGUN && sSgArmWeight > 0.3f) || (sWeapon == E64W_KATANA && sKtWeight > 0.3f)) {
        m->marioBodyState->handState = MARIO_HAND_FISTS;   // (the grip, whatever his hands were doing)
    }
    // the fists (also with a weapon: a kick is a kick)
    w_fists(m);
    // the effects
    if (sSgPartCount > 0 || sSgDecalCount > 0 || sSgKindCount[SG_FX_FLASH] > 0 || sSgKindCount[SG_FX_PIECE] > 0
        || sSgKindCount[SG_FX_SPARK] > 0 || sSgKindCount[SG_FX_SMOKE] > 0) {
        sg_update_effects();
    }
    kt_fx_update();
    gE64WeaponsDraw = sWeapon != E64W_FISTS || sSgArmWeight > 0.0f || sKtWeight > 0.0f || gE64KtPull || sSgPartCount > 0
                      || sSgDecalCount > 0 || sKtPartCount > 0 || sKtTrails[0].live || sKtTrails[1].live
                      || sKtTrails[2].live || sKtTrails[3].live;
    gE64Weapons.aim = sSgAim;
    gE64Weapons.weapon = sWeapon;
    gE64Weapons.ticks += osGetCount() - t0;
    if (gE64Weapons.ticks > gE64Weapons.maxTicks && sLevelFrames > 30) {
        gE64Weapons.maxTicks = gE64Weapons.ticks;
    }
}

void e64_weapons_level_init(void) {
    gE64KtPull = FALSE;
    gE64KtBlood = 0;
    gE64KtPullT = 0.0f;
    s32 i;

    for (i = 0; i < SG_MAX_PARTS; i++) {
        sSgParts[i].life = 0;
    }
    for (i = 0; i < SG_FX_KINDS; i++) {
        sSgKindCount[i] = 0;
    }
    for (i = 0; i < SG_MAX_DECALS; i++) {
        sSgDecals[i].alive = FALSE;
    }
    for (i = 0; i < KT_MAX_PARTS; i++) {
        sKtParts[i].life = 0;
    }
    for (i = 0; i < KT_TRAILS; i++) {
        sKtTrails[i].live = FALSE;
    }
    for (i = 0; i < KT_STRUCK; i++) {
        sKtStruck[i].obj = NULL;
    }
    sSgDecalNext = sSgPartCount = sSgDecalCount = sKtPartCount = 0;
    sKtTrailNow = NULL;
    sKtAttack.active = FALSE;
    sKtHitstop = 0;
    sFistStop = 0;
    sKtWeight = sSgArmWeight = sSgAimWeight = sSgWDown = 0.0f;
    sSgTimer = sSgFlash = sSgAirShot = 0;
    sSgAim = sSgAirShotUsed = sSgDrawn = FALSE;
    sLevelFrames = 0;
    sPrevPunch = 0;
    i = sWeapon;
    {
        s32 autoFire = gE64Weapons.autoFire;
        bzero(&gE64Weapons, sizeof(gE64Weapons));
        gE64Weapons.autoFire = autoFire;
    }
    gE64Weapons.weapon = sWeapon = i;
    gE64Weapons.shells = E64W_SHELLS;
    gE64Weapons.switchFrames = 100;
    gE64WeaponsDraw = sWeapon != E64W_FISTS;
}

// a seamless world moved its frame (e64_world.c): everything kept in world positions moves by (-dx, -dz)
void e64_weapons_shift(f32 dx, f32 dz) {
    s32 i;

    for (i = 0; i < SG_MAX_PARTS; i++) {
        sSgParts[i].pos[0] -= dx, sSgParts[i].pos[2] -= dz;
    }
    for (i = 0; i < SG_MAX_DECALS; i++) {
        if (sSgDecals[i].alive) {
            sSgDecals[i].m[3][0] -= dx, sSgDecals[i].m[3][2] -= dz;
            sSgDecals[i].objPos[0] -= dx, sSgDecals[i].objPos[2] -= dz;
        }
    }
    for (i = 0; i < KT_MAX_PARTS; i++) {
        sKtParts[i].pos[0] -= dx, sKtParts[i].pos[2] -= dz;
        if (sKtParts[i].kind == FX_STREAK) {
            sKtParts[i].vel[0] -= dx, sKtParts[i].vel[2] -= dz;
        }
    }
    for (i = 0; i < KT_TRAILS; i++) {
        sKtTrails[i].origin[0] -= dx, sKtTrails[i].origin[2] -= dz;
    }
    for (i = 0; i < KT_DASH_STEPS; i++) {
        sKtDashPath[i][0] -= dx, sKtDashPath[i][2] -= dz;
    }
    sSgDrawnAt[0] -= dx, sSgDrawnAt[2] -= dz;
}

/* ===================================================================================== the HUD
   A second row under the stars, in the top row's language (e64_hud.c's counters: drawn icons with a dark outline and
   a drop shadow, the kit's figures): the weapon's icon about the star's size, its ink's right edge on the stars' 17 px
   margin, the shotgun's shells as a counter to its left (red when low or loading). A switch slides the old icon out to
   the left and pops the new one in. The icons are painted pictures (RGBA32 tiles from ROM, below); without them the
   vector icons, recorded while they do not change like the counters (drawn live their round shapes cost ~2 ms). */
/* (Dec 2026: the compact HUD, e64_hud.c's grid) the right column's second row: the weapon's icon at the glyph box's
   size and, for the shotgun, "x" and its shells in the counters' TITLE run, right-aligned on the stars' edge. It fades
   with the counters (in after 1.5 s standing still, a change shows it 3 s), except that it stays while a weapon
   other than the fists is held. */
#define WH_CY   (HUD_ROW_2 + HUD_GLYPH * 0.5f)   // the row's middle (the coins' row on the left)
#define WH_SLIDE 9                               // frames of the switch's pop

static const struct HudStyle sAmmoLow = { 0xFFB0A0FF, 0xFF6050FF, 0x300406F0, 0x00000060, 0.8f, 1.0f, 0.3f, 0 };

// a stroke with a dark outline (pass 0) and the fill (pass 1)
static void wh_stroke(s32 pass, f32 x0, f32 y0, f32 x1, f32 y1, f32 w, u32 c0, u32 c1) {
    if (pass == 0) {
        hud_line(x0 + 0.5f, y0 + 0.9f, x1 + 0.5f, y1 + 0.9f, w + 2.6f, 0x00000060, 0x00000060);
        hud_line(x0, y0, x1, y1, w + 1.8f, 0x0A0E18F0, 0x0A0E18F0);
    } else {
        hud_line(x0, y0, x1, y1, w, c0, c1);
    }
}

static void wh_blob(s32 pass, f32 cx, f32 cy, f32 r, u32 centre, u32 rim) {
    if (pass == 0) {
        hud_disc(cx + 0.5f, cy + 0.9f, r + 1.3f, r + 1.3f, 0x00000060, 0x00000000);
        hud_disc(cx, cy, r + 0.9f, r + 0.9f, 0x0A0E18F0, 0x0A0E18F0);
    } else {
        hud_disc(cx, cy, r, r, centre, rim);
    }
}

// a white glove's fist (SM64's), knuckles to the right
static void wh_fist(f32 cx, f32 cy, f32 s) {
    s32 pass, i;

    for (pass = 0; pass < 2; pass++) {
        wh_blob(pass, cx - 0.05f * s, cy + 0.04f * s, 0.27f * s, 0xFFFFFFFF, 0xC8CCD8FF);      // the back of the hand
        for (i = 0; i < 4; i++) {                                                              // the curled fingers
            wh_blob(pass, cx + 0.20f * s, cy - 0.20f * s + i * 0.125f * s, 0.085f * s, 0xFFFFFFFF, 0xD0D4E0FF);
        }
        wh_blob(pass, cx + 0.02f * s, cy + 0.24f * s, 0.10f * s, 0xF4F6FAFF, 0xC0C4D0FF);      // the thumb across them
        wh_stroke(pass, cx - 0.30f * s, cy + 0.08f * s, cx - 0.42f * s, cy + 0.20f * s, 0.20f * s, 0xE8ECF4FF, 0xB8BCC8FF); // the cuff
    }
    hud_disc(cx - 0.14f * s, cy - 0.08f * s, 0.10f * s, 0.07f * s, 0xFFFFFFB0, 0xFFFFFF00);    // a glint
}

// the katana, hilt bottom left, tip top right
static void wh_katana(f32 cx, f32 cy, f32 s) {
    f32 hx0 = cx - 0.42f * s, hy0 = cy + 0.40f * s, gx = cx - 0.17f * s, gy = cy + 0.15f * s;
    f32 tx = cx + 0.42f * s, ty = cy - 0.40f * s;
    s32 pass, i;

    for (pass = 0; pass < 2; pass++) {
        wh_stroke(pass, gx, gy, tx - 0.06f * s, ty + 0.03f * s, 0.10f * s, 0xC8D0DCFF, 0xF4F8FFFF);  // the blade
        wh_stroke(pass, tx - 0.06f * s, ty + 0.03f * s, tx, ty - 0.01f * s, 0.05f * s, 0xF4F8FFFF, 0xFFFFFFFF);  // the tip
        wh_stroke(pass, hx0, hy0, gx, gy, 0.12f * s, 0x3A1420FF, 0x5A1C2CFF);                     // the grip
        wh_blob(pass, gx, gy, 0.09f * s, 0xF0C850FF, 0x9A6A10FF);                                 // the guard
    }
    hud_line(gx + 0.04f * s, gy - 0.06f * s, tx - 0.06f * s, ty - 0.02f * s, 0.025f * s, 0xFFFFFFFF, 0xFFFFFFC0);  // the edge's shine
    for (i = 0; i < 3; i++) {                                                                      // the wrap's diamonds
        f32 k = 0.2f + i * 0.28f, x = hx0 + (gx - hx0) * k, y = hy0 + (gy - hy0) * k;
        hud_disc(x, y, 0.035f * s, 0.035f * s, 0xE8D8C0FF, 0xB8A890FF);
    }
}

// the pump gun, muzzle to the right
static void wh_shotgun(f32 cx, f32 cy, f32 s) {
    f32 y = cy - 0.06f * s;
    s32 pass;

    for (pass = 0; pass < 2; pass++) {
        wh_stroke(pass, cx - 0.48f * s, cy + 0.22f * s, cx - 0.16f * s, y + 0.06f * s, 0.15f * s, 0x6A3A18FF, 0x8E5226FF);   // the stock
        wh_stroke(pass, cx - 0.18f * s, y + 0.04f * s, cx + 0.02f * s, y + 0.04f * s, 0.15f * s, 0x2A2E38FF, 0x3C4250FF);   // the receiver
        wh_stroke(pass, cx - 0.02f * s, y - 0.02f * s, cx + 0.48f * s, y - 0.02f * s, 0.07f * s, 0x4A5060FF, 0x6A7284FF);   // the barrel
        wh_stroke(pass, cx - 0.02f * s, y + 0.07f * s, cx + 0.40f * s, y + 0.07f * s, 0.06f * s, 0x3A3E4AFF, 0x50566AFF);   // the tube
        wh_stroke(pass, cx + 0.10f * s, y + 0.08f * s, cx + 0.30f * s, y + 0.08f * s, 0.12f * s, 0x8A4E22FF, 0xA86230FF);   // the pump
        wh_stroke(pass, cx - 0.10f * s, y + 0.12f * s, cx - 0.06f * s, y + 0.22f * s, 0.05f * s, 0x2A2E38FF, 0x2A2E38FF);   // the trigger guard
    }
    hud_line(cx + 0.0f * s, y - 0.045f * s, cx + 0.46f * s, y - 0.045f * s, 0.02f * s, 0xC8D4E8C0, 0xC8D4E860);         // a shine on the barrel
}

// the painted icons (base/tools/hud_icons: painted pictures -> build_icons.py: RGBA32 tiles in the ROM segment
// e64icons), each scaled so its ink is the glyph box's height (and no wider than its slot), centred on (cx, cy). Only
// the current weapon's is in RAM (16 KB), DMA'd from ROM when it is first drawn. WH_ICON_ART 0: the vector ones above.
struct WhArt {
    const u32 *tiles;           // (in the e64icons segment: its link address, 0x0B000000 + the offset)
    s16 nx, ny;
    s16 ink[4];
};
#include "model/hud_weapon_icons.inc.c"

#define WH_ICON_H (HUD_GLYPH * 0.86f)            // the star's size
#if WH_ICON_ART
DECLARE_SEGMENT(e64icons)
void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
#define WH_ICONS_VMA 0x0B000000
static const f32 sWhMaxW[E64W_COUNT] = { 12.0f, 12.0f, 21.0f };
static ALIGNED16 u32 sWhIconBuf[WH_ICON_TILES * 32 * 32];
static s32 sWhIconLoaded = -1;

static f32 wh_art_scale(s32 w) {
    const struct WhArt *a = &sWhArt[w];
    f32 kh = WH_ICON_H / (a->ink[3] - a->ink[1]), kw = sWhMaxW[w] / (a->ink[2] - a->ink[0]);
    return MIN(kh, kw);
}

// the weapon's icon into the buffer (~3 ms of PI DMA, once a switch: drawn while no older picture is on screen)
static void wh_icon_load(s32 w) {
    if (sWhIconLoaded != w) {
        u32 off = (u32) sWhArt[w].tiles - WH_ICONS_VMA;
        dma_read((u8 *) sWhIconBuf, _e64iconsSegmentRomStart + off, _e64iconsSegmentRomStart + off + sizeof(sWhIconBuf));
        sWhIconLoaded = w;
    }
}
#endif

static void wh_icon(s32 w, f32 cx, f32 cy, f32 s) {
#if WH_ICON_ART
    const struct WhArt *a = &sWhArt[w];
    f32 k = wh_art_scale(w);
    (void) s;
    if (sWhIconLoaded == w) {
        hud_picture_tiles(sWhIconBuf, a->nx, a->ny, cx - 0.5f * (a->ink[0] + a->ink[2]) * k,
                          cy - 0.5f * (a->ink[1] + a->ink[3]) * k, k, 0, a->ink);
    }
    return;
#endif
    switch (w) {
        case E64W_KATANA:  wh_katana(cx, cy, s);  break;
        case E64W_SHOTGUN: wh_shotgun(cx, cy, s); break;
        default:           wh_fist(cx, cy, s);    break;
    }
}

// each vector icon's size and its ink's reach right of its centre (with the outline)
static const f32 sWhSize[E64W_COUNT] = { 11.5f, 11.0f, 13.5f };
#if !WH_ICON_ART
static const f32 sWhReach[E64W_COUNT] = { 0.285f, 0.43f, 0.48f };
#define WH_OUTLINE 0.9f
#endif

// half the icon's ink width (px)
static f32 wh_halfw(s32 w) {
#if WH_ICON_ART
    return 0.5f * (sWhArt[w].ink[2] - sWhArt[w].ink[0]) * wh_art_scale(w);
#else
    return sWhReach[w] * sWhSize[w] + WH_OUTLINE;
#endif
}

/* the row's layout: the icon's centre and the count's text ("x8", the shotgun's; else none) -> the text's pen */
static f32 wh_layout(s32 w, s32 shells, char *buf, f32 *cx) {
    f32 iw = 2.0f * wh_halfw(w), tw = 0.0f, x;

    buf[0] = '\0';
    if (w == E64W_SHOTGUN) {
        buf[0] = 'x';
        hud_itoa(buf + 1, shells);
        tw = hud_title_width(buf, HUD_GLYPH);
    }
    // (as a counter's run: the icon, 0.8 px, the text ending on the right edge; alone: its ink on the edge)
    x = buf[0] != '\0' ? HUD_RIGHT_X - tw - 0.8f - iw : HUD_RIGHT_X - 0.6f - iw;
    *cx = x + 0.5f * iw;
    return x + iw + 0.8f;
}

static void wh_draw(s32 w, s32 shells, s32 low, f32 slide, f32 alpha) {
    char buf[8], pbuf[8];
    f32 cx, pcx, pen = wh_layout(w, shells, buf, &cx), s = sWhSize[w];

    hud_box_begin(HB_WEAPON);
#if WH_ICON_ART
    if (slide < 0.45f && sWhPrev != w && sWhIconLoaded == sWhPrev) {
        // the switch: the old icon (its picture still in the buffer) slides out to the left and fades ...
        f32 k = slide / 0.45f;
        wh_layout(sWhPrev, shells, pbuf, &pcx);
        pcx -= 8.0f * k;
        hud_xform(pcx, WH_CY, 1.0f - 0.4f * k, (1.0f - k) * alpha);
        wh_icon(sWhPrev, pcx, WH_CY, 0.0f);
    } else if (slide < 1.0f) {
        // ... then (gone: its picture no longer on screen) the new one is loaded and pops in, big, then settles
        f32 t = sWhPrev != w ? MAX(0.0f, (slide - 0.45f) / 0.55f) : slide, e = t * t * (3.0f - 2.0f * t);
        wh_icon_load(w);
        hud_xform(cx, WH_CY, 1.0f + 0.3f * (1.0f - e), MIN(1.0f, 0.3f + t * 1.5f) * alpha);
        wh_icon(w, cx, WH_CY, s);
    } else {
        wh_icon_load(w);
        hud_xform(0, 0, 1.0f, alpha);
        wh_icon(w, cx, WH_CY, s);
    }
#else
    hud_xform(0, 0, 1.0f, alpha);
    wh_icon(w, cx, WH_CY, s);
    (void) slide, (void) pbuf, (void) pcx;
#endif
    if (buf[0] != '\0') {
        // (loading: the figures blink red / white)
        hud_xform(0, 0, 1.0f, alpha);
        hud_title_text(buf, pen, HUD_ROW_2, HUD_GLYPH, low && !(gE64Weapons.reloading && (gGlobalTimer & 8)) ? &sAmmoLow : NULL);
    }
    hud_xform(0, 0, 1.0f, 1.0f);
    hud_box_end();
}

/* the row's fade: as the counters' (e64_hud.c), plus "always while a weapon is out" */
static s16 sWhAlpha, sWhShown, sWhLastKey = -1;

void e64_weapons_hud(void) {
    struct MarioState *m = gMarioState;
    f32 slide, alpha;
    s32 low, key, want;
    u32 t0;

    if (m == NULL || m->marioObj == NULL || gE64Weapons.holster == E64W_IN_VEHICLE || gCurrLevelNum != LEVEL_BOB
        || !(gHudDisplay.flags & HUD_DISPLAY_FLAG_STAR_COUNT) || e64_hud_driving()) {
        sWhAlpha = 0;
        return;
    }
    gE64Weapons.hudFrames++;
    key = sWeapon | (gE64Weapons.shells & 0xFF) << 4;
    if (key != sWhLastKey) {
        if (sWhLastKey >= 0) {
            sWhShown = HUD_CHANGE_FRAMES;
        }
        sWhLastKey = key;
    } else if (sWhShown > 0) {
        sWhShown--;
    }
    want = (gE64HudAll || sWhShown > 0 || sWeapon != E64W_FISTS) && gE64HudForce != 2;
    sWhAlpha = want ? MIN(255, sWhAlpha + 255 / HUD_FADE) : MAX(0, sWhAlpha - 255 / HUD_FADE);
    hud_begin();
    // the shotgun's crosshair in aim mode (the Shotgun Mario 64 reticle: four ticks, a dot)
    if (sSgAim && sWeapon == E64W_SHOTGUN) {
        f32 cx = SCREEN_WIDTH / 2, cy = SCREEN_HEIGHT / 2;
        u32 tick = sSgTimer > 0 ? 0x9AA0AAFF : 0xFFFFFFFF;
        s32 pass;
        hud_box_begin(HB_AIM);
        for (pass = 0; pass < 2; pass++) {
            wh_stroke(pass, cx, cy - 11.0f, cx, cy - 5.0f, 1.2f, tick, tick);
            wh_stroke(pass, cx, cy + 5.0f, cx, cy + 11.0f, 1.2f, tick, tick);
            wh_stroke(pass, cx - 11.0f, cy, cx - 5.0f, cy, 1.2f, tick, tick);
            wh_stroke(pass, cx + 5.0f, cy, cx + 11.0f, cy, 1.2f, tick, tick);
            wh_blob(pass, cx, cy, 0.9f, tick, tick);
        }
        hud_box_end();
    }
    slide = MIN(1.0f, gE64Weapons.switchFrames / (f32) WH_SLIDE);
    low = gE64Weapons.shells <= 2 || gE64Weapons.reloading;   // (low or loading: red; loading blinks white)
    t0 = osGetCount();
    alpha = sWhAlpha / 255.0f * (gE64Weapons.holster == E64W_IN_WATER ? 0.45f : 1.0f);   // (put away: dimmed)
    if (sWhAlpha > 0) {
        // (the pictures: a few textured quads and three letters, drawn live)
        wh_draw(sWeapon, gE64Weapons.shells, low, slide, alpha);
    }
    gE64Weapons.hudTicks = osGetCount() - t0;
    hud_end();
}
