/* Earth 64: room for a called jet (L, D-pad up, the pause panel's CALL A PLANE).

   The jet only comes where its whole hull fits: no level surface (walls, roofs, ceilings, the ground rising into it)
   and no solid object (cars, parked jets) may cut its boxes. The search tries Mario's spot first (his facing, then
   the other headings), then rings of spots around him up to 800 units (the nearest first, each in his sight), and if
   nothing on the ground fits (old towns' lanes are narrower than its wings) the sky over the roofs around him: the
   jet comes in flying there with a clear stretch ahead, as when he calls it in the air. A few spots a frame: a budget
   of tested triangles, so the search never stalls the game. Nothing fits even in the sky (a cave, a hall): the
   caller says "No room here".

   The hull: boxes over plane_model.inc.c's mesh (local: x across, y up from the ground under the wheels, z to the
   nose), the gear's lowest 25 units left out (the wheels stand on the ground, a gentle slope may lift it a little).
   tests/n64/emu/jet_room.py checks the placed jets against the collision in RAM with its own triangle test. */

#include <ultra64.h>

#include "sm64.h"
#include "object_fields.h"
#include "surface_terrains.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/level_update.h"
#include "game/object_list_processor.h"
#include "e64.h"
#include "e64_plane.h"

/* {x half width, y0, y1, z0, z1}: the gear and belly, the fuselage, the tail skid, the nose, the fins, the wings,
   the tailplanes */
const f32 gE64PlaneHull[E64_HULL_BOXES][5] = {
    { 200.0f, 25.0f, 110.0f, -170.0f, 20.0f },
    { 160.0f, 70.0f, 275.0f, -360.0f, 330.0f },
    { 50.0f, 25.0f, 110.0f, -330.0f, -250.0f },
    { 55.0f, 25.0f, 215.0f, 330.0f, 570.0f },
    { 100.0f, 90.0f, 370.0f, -420.0f, -200.0f },
    { 340.0f, 90.0f, 180.0f, -300.0f, 40.0f },
    { 200.0f, 95.0f, 210.0f, -480.0f, -350.0f },
};
#define MARGIN 24.0f            // around the boxes (not below)
#define REACH 700.0f            // the hull's radius with the margin
#define HULL_Y0 25.0f
#define HULL_Y1 (370.0f + MARGIN)
#define MAX_TRIS 320            // a spot's triangles near enough to matter (more: the spot is too cramped anyway)
#define BUDGET 2600             // work a frame (surfaces looked at + triangles tested)
#define NO_GROUND -30000.0f

static const s16 sRingR[] = { 0, 260, 520, 800 };      // (further: he would be put far from where he called)
#define RINGS ((s32) (sizeof(sRingR) / sizeof(sRingR[0])))

static f32 sTri[MAX_TRIS][9];   // the spot's triangles, world (pending shifts paid)
static s32 sTris;

static struct {
    s32 on, air, ring, slot, yawK, yawN, haveSpot, sky, skyK;
    f32 mx, my, mz, mfloor;     // Mario at the call
    f32 airY;                   // in the air: the jet's height (under his seat)
    f32 skyY;                   // the sky's lowest height for the jet (over the roofs around)
    s16 face;
    f32 px, py, pz;             // the spot being tried, its ground
    struct Object *ignore;      // the called jet itself (it may come from here)
    f32 outX, outY, outZ;
    s16 outYaw;
    s32 work;
} sR;

/* ------------------------------------------------------------------------------------ a triangle and a box */

static s32 axis_apart(f32 p0, f32 p1, f32 p2, f32 r) {
    f32 lo = MIN(p0, MIN(p1, p2)), hi = MAX(p0, MAX(p1, p2));
    return lo > r || hi < -r;
}

/* the triangle (centred on the box) against the box of half sizes h: TRUE if they overlap (separating axes) */
static s32 tri_box(const f32 *a, const f32 *b, const f32 *c, const f32 *h) {
    f32 e[3][3], n[3], d, r;
    const f32 *v[3];
    s32 i, k;

    v[0] = a, v[1] = b, v[2] = c;
    for (k = 0; k < 3; k++) {
        if (axis_apart(a[k], b[k], c[k], h[k])) {
            return FALSE;
        }
    }
    for (k = 0; k < 3; k++) {
        e[0][k] = b[k] - a[k], e[1][k] = c[k] - b[k], e[2][k] = a[k] - c[k];
    }
    // the edges x the box's axes
    for (i = 0; i < 3; i++) {
        f32 ex = e[i][0], ey = e[i][1], ez = e[i][2];
        // x axis: (0, -ez, ey)
        r = h[1] * ABS(ez) + h[2] * ABS(ey);
        if (axis_apart(-ez * v[0][1] + ey * v[0][2], -ez * v[1][1] + ey * v[1][2], -ez * v[2][1] + ey * v[2][2], r)) {
            return FALSE;
        }
        // y axis: (ez, 0, -ex)
        r = h[0] * ABS(ez) + h[2] * ABS(ex);
        if (axis_apart(ez * v[0][0] - ex * v[0][2], ez * v[1][0] - ex * v[1][2], ez * v[2][0] - ex * v[2][2], r)) {
            return FALSE;
        }
        // z axis: (-ey, ex, 0)
        r = h[0] * ABS(ey) + h[1] * ABS(ex);
        if (axis_apart(-ey * v[0][0] + ex * v[0][1], -ey * v[1][0] + ex * v[1][1], -ey * v[2][0] + ex * v[2][1], r)) {
            return FALSE;
        }
    }
    // the triangle's plane
    n[0] = e[0][1] * e[1][2] - e[0][2] * e[1][1];
    n[1] = e[0][2] * e[1][0] - e[0][0] * e[1][2];
    n[2] = e[0][0] * e[1][1] - e[0][1] * e[1][0];
    d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
    r = h[0] * ABS(n[0]) + h[1] * ABS(n[1]) + h[2] * ABS(n[2]);
    return d <= r && d >= -r;
}

/* ------------------------------------------------------------------------------------ the ground */

/* the ground at (x, z) under y, cars and jets not counted (what they stand on is), or the water's surface */
f32 e64_room_ground(f32 x, f32 y, f32 z, s32 *water) {
    struct Surface *floor;
    f32 fy = find_floor(x, y, z, &floor), wy;
    s32 i;

    for (i = 0; i < 4 && floor != NULL && floor->object != NULL; i++) {
        fy = find_floor(x, fy - 100.0f, z, &floor);
    }
    *water = FALSE;
    if (floor == NULL || floor->object != NULL || floor->type == SURFACE_DEATH_PLANE) {
        return NO_GROUND;
    }
    wy = find_water_level(x, z);
    if (wy > fy + 5.0f && wy < y + 400.0f) {
        *water = TRUE;
        return wy;
    }
    return fy;
}

/* ------------------------------------------------------------------------------------ a spot's triangles */

static s32 add_tri(f32 ax, f32 ay, f32 az, f32 bx, f32 by, f32 bz, f32 cx, f32 cy, f32 cz) {
    f32 *t;
    if (sTris >= MAX_TRIS) {
        return FALSE;
    }
    t = sTri[sTris++];
    t[0] = ax, t[1] = ay, t[2] = az, t[3] = bx, t[4] = by, t[5] = bz, t[6] = cx, t[7] = cy, t[8] = cz;
    return TRUE;
}

static s32 near_xz(f32 x0, f32 x1, f32 z0, f32 z1, f32 x, f32 z) {
    return x1 >= x - REACH && x0 <= x + REACH && z1 >= z - REACH && z0 <= z + REACH;
}

/* every level triangle and solid object's triangle near the spot (x, y, z) at the hull's heights; FALSE: too many */
static s32 gather(f32 x, f32 y, f32 z) {
    s32 cx0, cx1, cz0, cz1, cx, cz, k;
    struct SurfaceNode *node;
    struct ObjectNode *head = &gObjectLists[OBJ_LIST_SURFACE], *on;
    f32 ylo = y + HULL_Y0, yhi = y + HULL_Y1;

    sTris = 0;
    cx0 = MAX(0, ((s32) (x - REACH) + LEVEL_BOUNDARY_MAX) / CELL_SIZE);
    cx1 = MIN(NUM_CELLS_INDEX, ((s32) (x + REACH) + LEVEL_BOUNDARY_MAX) / CELL_SIZE);
    cz0 = MAX(0, ((s32) (z - REACH) + LEVEL_BOUNDARY_MAX) / CELL_SIZE);
    cz1 = MIN(NUM_CELLS_INDEX, ((s32) (z + REACH) + LEVEL_BOUNDARY_MAX) / CELL_SIZE);
    for (cz = cz0; cz <= cz1; cz++) {
        for (cx = cx0; cx <= cx1; cx++) {
            for (k = 0; k < 3; k++) {
                node = gStaticSurfacePartition[(cz + gCellOffZ) & NUM_CELLS_INDEX][(cx + gCellOffX) & NUM_CELLS_INDEX][k].next;
                for (; node != NULL; node = node->next) {
                    struct Surface *s = node->surface;
                    const s32 *pend;
                    f32 px = 0.0f, pz = 0.0f, x0, x1, z0, z1;
                    sR.work++;
                    if (s->upperY < ylo || s->lowerY > yhi) {
                        continue;
                    }
                    if ((pend = e64_pend(s)) != NULL) {     // (a world surface still owing a rebase: where it is)
                        px = (f32) pend[0], pz = (f32) pend[1];
                    }
                    x0 = MIN(s->vertex1[0], MIN(s->vertex2[0], s->vertex3[0])) - px;
                    x1 = MAX(s->vertex1[0], MAX(s->vertex2[0], s->vertex3[0])) - px;
                    z0 = MIN(s->vertex1[2], MIN(s->vertex2[2], s->vertex3[2])) - pz;
                    z1 = MAX(s->vertex1[2], MAX(s->vertex2[2], s->vertex3[2])) - pz;
                    if (!near_xz(x0, x1, z0, z1, x, z)) {
                        continue;
                    }
                    if (!add_tri(s->vertex1[0] - px, s->vertex1[1], s->vertex1[2] - pz,
                                 s->vertex2[0] - px, s->vertex2[1], s->vertex2[2] - pz,
                                 s->vertex3[0] - px, s->vertex3[1], s->vertex3[2] - pz)) {
                        return FALSE;
                    }
                }
            }
        }
    }
    // the solid objects (cars, parked jets): their own collision, posed (loaded or not)
    for (on = head->next; on != head; on = on->next) {
        struct Object *obj = (struct Object *) on;
        const Collision *data;
        static f32 vtx[96][3];
        Mat4 mtx;
        Vec3f pos;
        Vec3s ang;
        s32 n, i, type, count, step;
        if (obj == sR.ignore || !(obj->activeFlags & ACTIVE_FLAG_ACTIVE) || obj->collisionData == NULL
            || ABS(obj->oPosX - x) > REACH + 800.0f || ABS(obj->oPosZ - z) > REACH + 800.0f
            || obj->oPosY > yhi + 50.0f || obj->oPosY < ylo - 900.0f) {
            continue;
        }
        sR.work += 8;
        data = obj->collisionData;
        if (*data++ != TERRAIN_LOAD_VERTICES) {
            continue;
        }
        n = *data++;
        pos[0] = obj->oPosX, pos[1] = obj->oPosY, pos[2] = obj->oPosZ;
        ang[0] = obj->oFaceAnglePitch, ang[1] = obj->oFaceAngleYaw, ang[2] = obj->oFaceAngleRoll;
        mtxf_rotate_zxy_and_translate(mtx, pos, ang);
        for (i = 0; i < n; i++, data += 3) {
            f32 vx = data[0] * obj->header.gfx.scale[0], vy = data[1] * obj->header.gfx.scale[1];
            f32 vz = data[2] * obj->header.gfx.scale[2];
            if (i < 96) {
                for (k = 0; k < 3; k++) {
                    vtx[i][k] = vx * mtx[0][k] + vy * mtx[1][k] + vz * mtx[2][k] + mtx[3][k];
                }
            }
        }
        if (n > 96) {
            return FALSE;       // (no such object: count it as in the way)
        }
        while ((type = *data++) != TERRAIN_LOAD_CONTINUE && type != TERRAIN_LOAD_END) {    // (types run past 0x40)
            count = *data++;
            step = (type == SURFACE_0004 || type == SURFACE_FLOWING_WATER || type == SURFACE_DEEP_MOVING_QUICKSAND
                    || type == SURFACE_SHALLOW_MOVING_QUICKSAND || type == SURFACE_MOVING_QUICKSAND
                    || type == SURFACE_HORIZONTAL_WIND || type == SURFACE_INSTANT_MOVING_QUICKSAND) ? 4 : 3;
            for (i = 0; i < count; i++, data += step) {
                const f32 *a = vtx[data[0]], *b = vtx[data[1]], *c = vtx[data[2]];
                if (MAX(a[1], MAX(b[1], c[1])) < ylo || MIN(a[1], MIN(b[1], c[1])) > yhi) {
                    continue;
                }
                if (!add_tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])) {
                    return FALSE;
                }
            }
        }
    }
    return TRUE;
}

/* the gathered triangles against the hull at (x, y, z) heading yaw: TRUE if none cuts it */
static s32 hull_clear(f32 x, f32 y, f32 z, s16 yaw) {
    f32 sn = sins(yaw), cs = coss(yaw);
    s32 i, b, k;

    for (i = 0; i < sTris; i++) {
        const f32 *t = sTri[i];
        f32 l[3][3], lo[3], hi[3];
        sR.work++;
        for (k = 0; k < 3; k++) {       // to the hull's frame (x across, y up from the ground, z to the nose)
            f32 dx = t[3 * k] - x, dz = t[3 * k + 2] - z;
            l[k][0] = dx * cs - dz * sn;
            l[k][1] = t[3 * k + 1] - y;
            l[k][2] = dx * sn + dz * cs;
        }
        for (k = 0; k < 3; k++) {
            lo[k] = MIN(l[0][k], MIN(l[1][k], l[2][k]));
            hi[k] = MAX(l[0][k], MAX(l[1][k], l[2][k]));
        }
        if (lo[0] > 340.0f + MARGIN || hi[0] < -340.0f - MARGIN || lo[1] > HULL_Y1 || hi[1] < HULL_Y0
            || lo[2] > 570.0f + MARGIN || hi[2] < -480.0f - MARGIN) {
            continue;
        }
        for (b = 0; b < E64_HULL_BOXES; b++) {
            const f32 *box = gE64PlaneHull[b];
            f32 c[3], h[3], a[3], bb[3], cc[3];
            h[0] = box[0] + MARGIN;
            h[1] = (box[2] + MARGIN - box[1]) * 0.5f, c[1] = (box[2] + MARGIN + box[1]) * 0.5f;
            h[2] = (box[4] - box[3]) * 0.5f + MARGIN, c[2] = (box[4] + box[3]) * 0.5f;
            c[0] = 0.0f;
            for (k = 0; k < 3; k++) {
                a[k] = l[0][k] - c[k], bb[k] = l[1][k] - c[k], cc[k] = l[2][k] - c[k];
            }
            if (tri_box(a, bb, cc, h)) {
                return FALSE;
            }
        }
    }
    return TRUE;
}

/* the wheels on something: the main gear's and the nose gear's ground not far below (no wheel over a drop) */
static s32 gear_down(f32 x, f32 y, f32 z, s16 yaw) {
    static const f32 wheels[3][2] = { { 0.0f, 390.0f }, { 170.0f, -80.0f }, { -170.0f, -80.0f } };
    f32 sn = sins(yaw), cs = coss(yaw);
    s32 i, water;

    for (i = 0; i < 3; i++) {
        f32 wx = x + wheels[i][0] * cs + wheels[i][1] * sn, wz = z - wheels[i][0] * sn + wheels[i][1] * cs;
        f32 gy = e64_room_ground(wx, y + 60.0f, wz, &water);
        sR.work += 40;
        if (gy < y - 70.0f) {
            return FALSE;
        }
    }
    return TRUE;
}

/* ------------------------------------------------------------------------------------ the search */

/* starts looking for room around Mario (air: only where he is, the jet then flies) */
void e64_room_begin(struct MarioState *m, struct Object *ignore, s32 air, f32 airY) {
    bzero(&sR, sizeof(sR));
    sR.on = TRUE;
    sR.air = air;
    sR.airY = airY;
    sR.mx = m->pos[0], sR.my = m->pos[1], sR.mz = m->pos[2];
    sR.mfloor = m->floorHeight;
    sR.face = m->faceAngle[1];
    sR.ignore = ignore;
}

/* a spot of the rings (slot k of ring r: the nearest to his facing first, then alternately right / left) */
static s32 ring_slots(s32 r) {
    return r == 0 ? 1 : (s32) (sRingR[r] * 6.2832f / 260.0f);
}

static void spot_of(s32 r, s32 k, f32 *x, f32 *z) {
    s32 j = (k + 1) / 2;
    s16 a = sR.face + (s16) ((k & 1 ? j : -j) * (65536 / ring_slots(r)));
    *x = sR.mx + sins(a) * sRingR[r];
    *z = sR.mz + coss(a) * sRingR[r];
}

/* the k-th heading tried at a spot: Mario's facing, then 22.5 degree steps alternately (all round at his own spot
   and in the sky, the half towards his facing elsewhere: the jet is nearly as long behind as in front) */
static s16 yaw_of(s32 k) {
    s32 j = (k + 1) / 2;
    return sR.face + (s16) ((k & 1 ? j : -j) * 0x1000);
}

/* the sky over him: the highest thing (roofs, trees' floors, the slope) within the jet's reach around */
static f32 sky_top(void) {
    static const s16 ring[2] = { 380, 700 };
    f32 top = MAX(sR.my, sR.mfloor), from = MIN(sR.my + 6000.0f, 32000.0f);
    s32 r, k;

    for (r = -1; r < 2; r++) {
        for (k = 0; k < (r < 0 ? 1 : 8); k++) {
            struct Surface *f;
            f32 px = sR.mx, pz = sR.mz, fy;
            if (r >= 0) {
                px += sins(k * 0x2000) * ring[r], pz += coss(k * 0x2000) * ring[r];
            }
            fy = find_floor(px, from, pz, &f);
            if (f != NULL) {
                top = MAX(top, fy);
            }
            top = MAX(top, find_water_level(px, pz));
        }
    }
    return top;
}

/* a little more of the search: 1 found on the ground (*x .. *yaw: the jet there, standing), 2 found in the sky (the
   jet there, flying: nowhere on the ground fits, it came in over the roofs), -1 none anywhere, 0 not yet */
s32 e64_room_step(f32 *x, f32 *y, f32 *z, s16 *yaw) {
    s32 water;

    if (!sR.on) {
        return -1;
    }
    sR.work = 0;
    while (sR.work < BUDGET) {
        if (!sR.haveSpot) {
            f32 sx = sR.mx, sz = sR.mz, gy;
            if (sR.sky) {
                // the sky: over the highest thing around, higher again if even that is in the way
                if (sR.skyK >= 3) {
                    sR.on = FALSE;
                    return -1;
                }
                sR.work += 200;
                gy = sR.skyY + 360.0f * sR.skyK++;
            } else if (sR.ring >= (sR.air ? 1 : RINGS)) {
                sR.sky = TRUE;
                sR.work += 500;
                sR.skyY = MAX(sky_top() + 140.0f, sR.air ? sR.airY : sR.my + 400.0f);
                continue;
            } else if (sR.slot >= ring_slots(sR.ring)) {
                sR.ring++, sR.slot = 0;
                continue;
            } else {
                spot_of(sR.ring, sR.slot++, &sx, &sz);
                sR.work += 60;
                if (sR.air) {
                    gy = sR.airY;
                } else {
                    gy = e64_room_ground(sx, sR.ring == 0 ? sR.my + 60.0f : MAX(sR.my, sR.mfloor) + 300.0f, sz, &water);
                    if (gy <= NO_GROUND + 1.0f || ABS(gy - sR.mfloor) > 300.0f) {
                        continue;
                    }
                    if (sR.ring > 0) {      // he can get there: nothing in the way at the cockpit's height
                        Vec3f from, to;
                        from[0] = sR.mx, from[1] = sR.mfloor + 120.0f, from[2] = sR.mz;
                        to[0] = sx, to[1] = gy + 120.0f, to[2] = sz;
                        sR.work += 300;
                        if (e64_ray_clear_distance(from, to) < sqrtf((sx - sR.mx) * (sx - sR.mx) + (sz - sR.mz) * (sz - sR.mz)) - 5.0f) {
                            continue;
                        }
                    }
                }
            }
            if (!gather(sx, gy, sz)) {
                continue;
            }
            sR.px = sx, sR.py = gy, sR.pz = sz;
            sR.haveSpot = TRUE;
            sR.yawK = 0;
            sR.yawN = (sR.ring == 0 || sR.sky) ? 16 : 9;
        }
        if (sR.yawK >= sR.yawN) {
            sR.haveSpot = FALSE;
            continue;
        }
        {
            s16 a = yaw_of(sR.yawK++);
            s32 flying = sR.air || sR.sky;
            if (!hull_clear(sR.px, sR.py, sR.pz, a)) {
                continue;
            }
            if (!flying && !gear_down(sR.px, sR.py, sR.pz, a)) {
                continue;
            }
            if (flying) {   // flying off: a clear stretch ahead (nothing to hit in its first second)
                Vec3f from, to;
                from[0] = sR.px, from[1] = sR.py + 150.0f, from[2] = sR.pz;
                to[0] = sR.px + sins(a) * 2400.0f, to[1] = from[1], to[2] = sR.pz + coss(a) * 2400.0f;
                sR.work += 300;
                if (e64_ray_clear_distance(from, to) < 2395.0f) {
                    continue;
                }
            }
            *x = sR.px, *y = sR.py, *z = sR.pz, *yaw = a;
            sR.on = FALSE;
            return flying ? 2 : 1;
        }
    }
    return 0;
}

s32 e64_room_searching(void) {
    return sR.on;
}

void e64_room_cancel(void) {
    sR.on = FALSE;
}
