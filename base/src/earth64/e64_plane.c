/**
 * Earth 64's plane (e64_plane.h; docs/knowledge/engineering/plane.md): a VTOL attack jet (base/tools/plane_model.mjs) to fly over
 * the map. Arcade with weight: speed is energy (climbing costs it, diving gives it), the nose leads and the flight path
 * follows, below the stall speed the wings give up and the nose drops. Assisted controls (on by default) hold the bank
 * and the climb to what the stick asks, never stall, and flare by themselves near the ground, so anyone can fly;
 * R switches to the plane's own feel (free rolls and loops).
 *
 *   A / B      throttle up / down (B also brakes on the ground)    stick      pitch (push: nose down) and roll
 *   C-left/right  rudder (on the ground: steering)                C-up       chase / cockpit view   C-down  look back
 *   R          assisted controls on / off                         Z          get out (stopped); hold in the air: bail out
 *   L or D-pad up (on foot, anywhere, even mid-jump): a plane comes to you
 *
 * Parked planes stand where the generator found room (blob header 0x98, struct E64Planes); B by the cockpit gets in.
 * Landing on the ground, a roof or water is safe if gentle; flown by Mario anything harder, any wall, a bridge's
 * underside blows it up (no bouncing, no being thrown off: Dec 9 2026). The assist only steers clear hands off.
 * Bailing out is a sky dive that ends in a belly slide (no fall damage). The plane runs on the car's hooks (e64_car.c),
 * Mario's action is the car's (ACT_E64_DRIVE), and this file lives in the engine segment (sm64.ld), not the main one.
 */
#include <ultra64.h>

#include "sm64.h"
#include "behavior_data.h"
#include "geo_commands.h"
#include "object_fields.h"
#include "model_ids.h"
#include "object_constants.h"
#include "surface_terrains.h"
#include "audio/external.h"
#include "engine/behavior_script.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "engine/surface_load.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/interaction.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/memory.h"
#include "game/shadow.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/rendering_graph_node.h"
#include "game/spawn_sound.h"
#include "e64.h"
#include "e64_hud.h"
#include "e64_sound.h"
#include "e64_plane.h"

#define o gCurrentObject

#ifndef CLAMP
#define CLAMP(x, lo, hi) ((x) < (lo) ? (lo) : (x) > (hi) ? (hi) : (x))
#endif

struct E64Plane gE64Plane;
u32 gE64PlaneHudTicks;           // CPU time of the plane's own HUD last frame (osGetCount ticks; the dial: gE64HudTicks)
u32 gE64PlaneDashTicks;          // ... and of the cockpit's panel
u32 gE64PlaneTicks[6];           // CPU time last frame (osGetCount ticks): the flying action, its look-ahead probes, the
                                 // chase camera, (unused), the view's update, before Mario's step
u32 gE64PlaneOff;                // test switches (ares A/B): 1 the flown jet not drawn, 2 no plane HUD, 4 no look-ahead, 8 the pilot (Mario) not drawn
extern struct CameraFOVStatus sFOVState; // (camera.c)

/* the model (base/tools/plane_model.mjs) and the plane's HUD fonts (tools/hud_fonts/build_hud_fonts.py) */
struct E64HudGlyph {
    u16 off;
    u8 w, h;
    s16 x, y;
    s16 adv;
    u8 iw, pad;     // (e64_hud.c's: the outlined ink's width)
};
struct E64HudFont {
    const u8 *bank;
    const struct E64HudGlyph *glyphs;
    const u8 *map;
    u8 cap;
};
#include "model/plane_model.inc.c"
#include "e64_planefont.inc.h"
#define F_UI    E64F_EXT0
#define F_SMALL E64F_EXT1

/* ------------------------------------------------------------------------------------ tuning (units a frame, 30 fps;
   at real scale a unit is 1 cm: 50 units a frame = 54 km/h) */
#define V_STALL      46.0f      // below this the wings give up
#define V_ROTATE     54.0f      // the nose comes up on the take-off run
#define V_NE        250.0f      // the fastest in a dive (a jet: was 178 for the prop plane)
#define V_LEVEL     196.0f      // full throttle, level (was 136)
#define THRUST        0.95f     // full throttle's push (drag = THRUST / V_LEVEL^2 * v^2; was 0.62)
#define G_PATH        1.0f      // climbing costs speed, diving gives it: this x sin(climb angle)
#define SINK_MAX     30.0f      // stalled: how fast it falls
#define ROLL_RATE    0x2C0      // manual: at full stick, a frame
#define PITCH_RATE   0x170
#define YAW_RATE     0x90       // the rudder
#define TURN_RATE    0x180      // a bank's turn (x sin bank; was 0x150)
#define ASSIST_BANK  0x2400     // assisted: the most bank (50 degrees) ...
#define ASSIST_CLIMB 0x1555     // ... the steepest climb / dive (30 degrees; was 27)
#define LAND_VY      17.0f      // the hardest touch-down that is still a landing (units a frame down)
#define SEAT_Y       100.0f     // Mario's seat over the plane's origin
#define SEAT_Z       4.0f
#define MAX_PLANES   6
#define MAX_SPOTS    8
#define E64_PLANE_WORLD_CAP 250.0f  // in a world: the top speed (units a frame) while the streaming keeps up (no limit at the jet's own V_NE: plane.md)
#define CEIL_ABS     28000.0f   // the highest y at all (the camera's matrices are s15.16: |eye| < 32768)
#define FAR_DESPAWN  19000.0f   // a parked plane this far from Mario goes (it comes back at its spot)

static struct Object *sPlanes[MAX_PLANES];
static struct {
    f32 x, z, y;                // world units (v4) / level units
    s16 yaw;
    u16 run;
    u8 kind;
    struct Object *obj;
} sSpot[MAX_SPOTS];
static s32 sSpotCount;
static f32 sHomeY;              // the ground at the start: the altitude's zero
static f32 sMaxAgl;             // the ceiling over the ground (1.5 x the tallest building, >= 150 m)
static f32 sMpu = 0.01f;        // metres a unit (the map's)
static f32 sScale = 1.0f;       // the speeds' scale (shrunk levels fly slower in units)
static f32 sRefY;               // the ground the ceiling follows (eased)
static f32 sViewTarget;         // the camera's height over the ground (the plane's camera sets it; 0 on foot)
static f32 sTopY;               // the tallest building's top (blob v2; else the start's ground)
static s32 sClimbOut;           // hands off after a take-off: climbing out over the roofs (bug A-013)
static f32 sCapK = 1.0f;        // the streaming's brake (1: none)

// what the controls did this frame (the parts' deflection, the HUD, the sound)
static f32 sPitchIn, sRollIn, sYawIn;
static s16 sElev, sRud, sAil, sNoz;           // the parts' deflections, the lift nozzles' angle down
static f32 sSpool, sFlame;                    // the engine's spool (0 off .. 1), the afterburner flame's length
static s32 sGearUp;
static s32 sZHeld, sPromptTimer, sThrottleHint, sBoardTimer, sNoFloor;
static const char *sPrompt;
static char sPromptKey;
static Vec3f sSafe, sEnter, sCamPos, sCamFocus, sCamDir;
static s32 sCamInit, sLookBack;
static f32 sVy, sChirp;
static s32 sPauseSummon;           // frames the pause panel's CALL A PLANE still waits (a few: then it is forgotten)
static s32 sNoRoom;                // frames the call's "No room here" still shows
static u16 sPrevTest;

/* ------------------------------------------------------------------------------------ vectors */

static f32 v3_dot(const f32 *a, const f32 *b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

static void v3_norm(f32 *a) {
    f32 l = sqrtf(v3_dot(a, a));
    if (l > 1e-6f) {
        a[0] /= l, a[1] /= l, a[2] /= l;
    }
}

static void v3_cross(f32 *out, const f32 *a, const f32 *b) {
    f32 x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
    out[0] = x, out[1] = y, out[2] = z;
}

/* turn a towards b by angle (a, b unit and at right angles): a' = a cos + b sin, b' = b cos - a sin */
static void rot2(f32 *a, f32 *b, s16 ang) {
    f32 c = coss(ang), s = sins(ang), k;
    s32 i;
    for (i = 0; i < 3; i++) {
        k = a[i];
        a[i] = k * c + b[i] * s;
        b[i] = b[i] * c - k * s;
    }
}

/* about the world's up by ang (SM64 yaw: + turns left, towards +x from +z) */
static void rot_world_y(f32 *v, s16 ang) {
    f32 c = coss(ang), s = sins(ang), x = v[0], z = v[2];
    v[0] = x * c + z * s;
    v[2] = z * c - x * s;
}

static void basis_fix(void) {
    struct E64Plane *p = &gE64Plane;
    v3_norm(p->fwd);
    v3_cross(p->left, p->up, p->fwd);
    v3_norm(p->left);
    v3_cross(p->up, p->fwd, p->left);
}

static void basis_from_yaw(s16 yaw, s16 pitchUp) {
    struct E64Plane *p = &gE64Plane;
    p->fwd[0] = sins(yaw) * coss(pitchUp), p->fwd[1] = sins(pitchUp), p->fwd[2] = coss(yaw) * coss(pitchUp);
    p->up[0] = 0.0f, p->up[1] = 1.0f, p->up[2] = 0.0f;
    basis_fix();
}

/* local (x left, y up, z nose) -> world */
static void to_world(f32 lx, f32 ly, f32 lz, f32 *out) {
    struct E64Plane *p = &gE64Plane;
    s32 i;
    for (i = 0; i < 3; i++) {
        out[i] = p->pos[i] + p->left[i] * lx + p->up[i] * ly + p->fwd[i] * lz;
    }
}

/* the renderer's angles (mtxf_rotate_zxy_and_translate: pitch + = nose down) from the axes */
static void angles_from_basis(void) {
    struct E64Plane *p = &gE64Plane;
    f32 h = sqrtf(p->fwd[0] * p->fwd[0] + p->fwd[2] * p->fwd[2]);
    p->pitch = atan2s(h, -p->fwd[1]);
    p->yaw = h > 0.001f ? atan2s(p->fwd[2], p->fwd[0]) : atan2s(-p->up[2] * p->fwd[1], -p->up[0] * p->fwd[1]);
    p->roll = atan2s(p->up[1], p->left[1]);
}

static s16 bank_of(void) {      // + = the right wing down
    return atan2s(gE64Plane.up[1], gE64Plane.left[1]);
}

static s16 climb_of(void) {     // + = nose up
    f32 h = sqrtf(gE64Plane.fwd[0] * gE64Plane.fwd[0] + gE64Plane.fwd[2] * gE64Plane.fwd[2]);
    return atan2s(h, gE64Plane.fwd[1]);
}

/* ------------------------------------------------------------------------------------ the ground */

/* the ground (or water) under (x, z) from y: its height, NULL-safe; *water if the water's surface is above the floor */
static f32 ground_at(f32 x, f32 y, f32 z, s32 *water, struct Surface **floorOut) {
    struct Surface *floor;
    f32 fy = find_floor(x, y, z, &floor), wy;

    *water = FALSE;
    if (floorOut != NULL) {
        *floorOut = floor;
    }
    if (floor == NULL || floor->type == SURFACE_DEATH_PLANE) {
        fy = -32000.0f;
    }
    wy = find_water_level(x, z);
    if (wy > fy + 5.0f && wy < y + 400.0f) {
        *water = TRUE;
        return wy;
    }
    return fy;
}

/* where the world's border is (frame units: x0 .. x1); FALSE: none */
static s32 border_box(f32 *x0, f32 *z0, f32 *x1, f32 *z1) {
    f32 bx = 0.0f, bz = 0.0f, ox = 0.0f, oz = 0.0f;

    if (gE64World.on && gE64.header != NULL && gE64.header->world != 0) {
        const struct E64World *w = segmented_to_virtual((void *) gE64.header->world);
        bx = (f32) w->borderX, bz = (f32) w->borderZ, ox = gE64World.cx, oz = gE64World.cz;
    } else if (gE64.header != NULL) {
        bx = gE64.header->borderX, bz = gE64.header->borderZ;
        if (bx <= 0 || bz <= 0) {
            bx = bz = gE64.header->halfExtent - 900.0f;     // (no border: the level's own size)
        }
    }
    if (bx <= 0.0f || bz <= 0.0f) {
        return FALSE;
    }
    *x0 = -bx - ox, *x1 = bx - ox, *z0 = -bz - oz, *z1 = bz - oz;
    return TRUE;
}

/* ------------------------------------------------------------------------------------ the effects */

static void puff(f32 x, f32 y, f32 z, const BehaviorScript *bhv, s32 model) {
    struct Object *p = spawn_object(gMarioObject, model, bhv);
    if (p != NULL) {
        p->oPosX = x, p->oPosY = y, p->oPosZ = z;
    }
}

static s32 sFatal, sFatalKind;  // (a fatal hit this step: below)

static void crash_fx(f32 strength, f32 *at) {
    gE64Plane.crashes++;
    e64_sound_car_event(E64_CAR_EV_CRASH, strength);
    if (strength > 45.0f && gE64Plane.obj != NULL) {
        play_sound(SOUND_GENERAL_BIG_POUND, gE64Plane.obj->header.gfx.cameraToObject);
    }
    if (gE64Plane.mstate == MS_FLY) {
        set_camera_shake_from_hit(strength > 45.0f ? SHAKE_LARGE_DAMAGE : SHAKE_SMALL_DAMAGE);
    }
    if (sFatal) {
        // (it blows up this step: the boom draws all of it -- SM64's hit stars and triangles left lying in its fire
        // were black blobs along the bottom of the fireball, Dec 9 2026)
        return;
    }
    puff(at[0], at[1], at[2], bhvTriangleParticleSpawner, MODEL_NONE);
    if (strength > 30.0f) {
        puff(at[0], at[1], at[2], bhvHorStarParticleSpawner, MODEL_NONE);
    }
}

/* a fatal hit (plane_walls, touch_down, while Mario flies it): the jet blows up after this step (boom_begin) */
static f32 sFatalAt[3], sFatalN[3], sFatalVel[3], sFatalStr;
#define WALL_FATAL   6.0f       // the speed into a wall that is fatal (units a frame; x sScale): ~2 degrees at full speed --
                                // a jet crashes into buildings and is never thrown off them (Dec 9 2026; was 40)
#define WALL_FATAL_GROUND 30.0f // ... rolling on the ground (a hit on the take-off run; slow taxiing only stops; was 60)
#define GROUND_FATAL 34.0f      // the sink rate into the ground or a roof that is fatal (twice a landing's; x sScale)
#define DIVE_FATAL   (-0x1800)  // a dive steeper than 34 degrees into it ...
#define BANK_FATAL   0x3000     // ... or on a wing (67 degrees), sinking, fast

static s32 fatal_ok(void) {
    return gE64Plane.mstate == MS_FLY && !(gE64Plane.test & 8) && !sFatal;
}

static void fatal(const f32 *at, f32 nx, f32 ny, f32 nz, s32 kind, f32 strength) {
    struct E64Plane *p = &gE64Plane;
    s32 i;
    sFatal = TRUE;
    vec3f_copy(sFatalAt, at);
    sFatalN[0] = nx, sFatalN[1] = ny, sFatalN[2] = nz;
    for (i = 0; i < 3; i++) {
        sFatalVel[i] = p->dir[i] * p->speed;
    }
    sFatalKind = kind;
    sFatalStr = strength;
}

/* ------------------------------------------------------------------------------------ the flight */

struct Input {
    f32 sx, sy;                 // the stick (-1 .. 1; sy + = pushed forward)
    u16 down, pressed;
    s32 manned;
};

/* walls at the nose, the tail and the wing tips: pushes out; a hard hit throws the plane off the wall */
static void plane_walls(void) {
    static const f32 pts[5][4] = {
        { 0.0f, 150.0f, 470.0f, 60.0f }, { 0.0f, 170.0f, -400.0f, 55.0f }, { 300.0f, 150.0f, -200.0f, 40.0f },
        { -300.0f, 150.0f, -200.0f, 40.0f }, { 0.0f, 150.0f, -20.0f, 100.0f },
    };
    struct E64Plane *p = &gE64Plane;
    struct WallCollisionData wc;
    f32 bestD = 0.0f, nx = 0.0f, nz = 0.0f, at[3], w[3], hit[3];
    s32 i;

    for (i = 0; i < 5; i++) {
        f32 dx, dz, d;
        to_world(pts[i][0], pts[i][1], pts[i][2], w);
        wc.x = w[0], wc.y = w[1], wc.z = w[2];
        wc.offsetY = 0.0f;
        wc.radius = pts[i][3];
        if (find_wall_collisions(&wc) == 0) {
            continue;
        }
        dx = wc.x - w[0], dz = wc.z - w[2];
        d = dx * dx + dz * dz;
        if (d < 0.01f) {
            continue;
        }
        p->pos[0] += dx, p->pos[2] += dz;
        if (d > bestD) {
            bestD = d;
            d = sqrtf(d);
            nx = dx / d, nz = dz / d;
            vec3f_copy(at, w);
            // (the wall's face: the probe projected onto the first wall's plane -- two triangles along a seam push it
            // out twice, so not the pushed point less the radius)
            {
                struct Surface *sf = wc.walls[0];
                f32 off = sf->normal.x * w[0] + sf->normal.y * w[1] + sf->normal.z * w[2] + sf->originOffset;
                hit[0] = w[0] - sf->normal.x * off, hit[1] = w[1], hit[2] = w[2] - sf->normal.z * off;
            }
        }
    }
    if (bestD > 0.0f) {
        // the speed into the wall: a hard one throws the path off it (mirrored), a graze only scrapes
        f32 into = -(p->dir[0] * nx + p->dir[2] * nz) * p->speed;
        if (fatal_ok() && into > WALL_FATAL * sScale && (p->pstate == PS_AIR || into > WALL_FATAL_GROUND * sScale)) {
            fatal(hit, nx, 0.0f, nz, 1, into);
        } else if (into > 14.0f) {
            f32 k = p->dir[0] * nx + p->dir[2] * nz;
            s16 turn;
            p->dir[0] -= 1.6f * k * nx, p->dir[2] -= 1.6f * k * nz;
            v3_norm(p->dir);
            turn = atan2s(p->dir[2], p->dir[0]) - atan2s(p->fwd[2], p->fwd[0]);
            rot_world_y(p->fwd, turn), rot_world_y(p->up, turn), rot_world_y(p->left, turn);
            p->speed *= 0.55f;
            crash_fx(into, at);
        } else {
            p->speed *= 0.985f;
        }
    }
}

/* the cars (parked, the traffic; e64_car.c): the hull's boxes against each car's box (its body: 212 x 464 x 86).
   Rolling: a crawl stops at it, a slow roll shoves it (a thud), a fast one throws it, tumbling (a crash; faster than
   a hit on the take-off run may be, flown by Mario: the jet blows up too). In the air at a car's height: a crash.
   (Dec 9 2026: the jet passed through them -- the walls' probes are at 150 up, the cars are 86 tall.) */
#define CAR_HW   106.0f
#define CAR_HL   232.0f
#define CAR_H    86.0f
#define CARS_STOP  4.0f         // slower than this: stopped by it
#define CARS_FLING 18.0f        // faster than this: it is thrown (between: shoved)
s32 gE64PlaneCarHits[3];        // (tests) stops, shoves, throws
struct Object *gE64PlaneCarLast;  // (tests) the car hit last
static s32 sCarThud;
static u32 sCarRnd = 0x2545F491;
static f32 srand1f(void) {      // (-1 .. 1; its own: the game's random sequence stays as it was)
    sCarRnd = sCarRnd * 1664525u + 1013904223u;
    return (f32) (sCarRnd >> 16) / 32768.0f - 1.0f;
}

/* the overlap of the box (half widths hx, hz round the centre (0, cz), axis-aligned) and the car (centre (x, z), its
   axes u (along) and v (across), local); 0: apart. *ox, *oz: the push to take the car out (the least) */
static f32 box_car(f32 hx, f32 cz, f32 hz, f32 x, f32 z, f32 ux, f32 uz, f32 *ox, f32 *oz) {
    f32 ax[4][2], best = 1e9f;
    s32 i;
    ax[0][0] = 1.0f, ax[0][1] = 0.0f;
    ax[1][0] = 0.0f, ax[1][1] = 1.0f;
    ax[2][0] = ux, ax[2][1] = uz;
    ax[3][0] = uz, ax[3][1] = -ux;
    z -= cz;
    for (i = 0; i < 4; i++) {
        f32 a = ax[i][0], b = ax[i][1];
        f32 rb = hx * ABS(a) + hz * ABS(b);
        f32 rc = CAR_HL * ABS(a * ux + b * uz) + CAR_HW * ABS(a * uz - b * ux);
        f32 c = x * a + z * b, o = rb + rc - ABS(c);
        if (o <= 0.0f) {
            return 0.0f;
        }
        if (o < best) {
            best = o;
            *ox = (c >= 0.0f ? a : -a) * o, *oz = (c >= 0.0f ? b : -b) * o;
        }
    }
    return best;
}

static void plane_cars(void) {
    struct E64Plane *p = &gE64Plane;
    struct Object *cars[24];
    s32 n, i, k;

    if (sCarThud > 0) {
        sCarThud--;
    }
    if (p->obj == NULL || p->pstate == PS_PARKED || (p->mstate != MS_FLY && p->pstate != PS_COAST) || sFatal) {
        return;
    }
    n = e64_car_list(cars, 24);
    for (i = 0; i < n; i++) {
        struct Object *c = cars[i];
        f32 r[3], lx, ly, lz, cf[3], ux, uz, ox = 0.0f, oz = 0.0f, o = 0.0f, wx, wz, sp = p->speed, at[3];
        if (sqr(c->oPosX - p->pos[0]) + sqr(c->oPosZ - p->pos[2]) > 1000.0f * 1000.0f || ABS(c->oPosY - p->pos[1]) > 600.0f) {
            continue;
        }
        r[0] = c->oPosX - p->pos[0], r[1] = c->oPosY - p->pos[1], r[2] = c->oPosZ - p->pos[2];
        lx = v3_dot(r, p->left), ly = v3_dot(r, p->up), lz = v3_dot(r, p->fwd);
        cf[0] = sins(c->oFaceAngleYaw), cf[1] = 0.0f, cf[2] = coss(c->oFaceAngleYaw);
        ux = v3_dot(cf, p->left), uz = v3_dot(cf, p->fwd);
        {
            f32 l = sqrtf(ux * ux + uz * uz);
            if (l < 0.01f) {
                continue;
            }
            ux /= l, uz /= l;
        }
        for (k = 0; k < E64_HULL_BOXES; k++) {
            const f32 *b = gE64PlaneHull[k];
            f32 tx, tz, t;
            if (ly + CAR_H < b[1] || ly > b[2]) {
                continue;
            }
            t = box_car(b[0], (b[3] + b[4]) * 0.5f, (b[4] - b[3]) * 0.5f, lx, lz, ux, uz, &tx, &tz);
            if (t > o) {
                o = t, ox = tx, oz = tz;
            }
        }
        if (o <= 0.0f) {
            continue;
        }
        // the push (local x left, z nose) in the world
        wx = p->left[0] * ox + p->fwd[0] * oz, wz = p->left[2] * ox + p->fwd[2] * oz;
        at[0] = c->oPosX, at[1] = c->oPosY + 60.0f, at[2] = c->oPosZ;
        gE64PlaneCarLast = c;
        if (p->pstate == PS_AIR || sp >= CARS_FLING * sScale) {
            // thrown: along the jet's way, up, tumbling
            f32 side = srand1f();
            e64_car_fling(c, p->dir[0] * sp * 0.9f + p->left[0] * side * 8.0f, 18.0f + sp * 0.5f,
                          p->dir[2] * sp * 0.9f + p->left[2] * side * 8.0f, (s16) (side * 0x900),
                          (s16) ((side < 0.0f ? -1 : 1) * (0x600 + (s32) (sp * 40.0f))));
            gE64PlaneCarHits[2]++;
            crash_fx(MIN(90.0f, 30.0f + sp), at);
            if (fatal_ok() && (p->pstate == PS_AIR || sp > WALL_FATAL_GROUND * sScale)) {
                // flown by Mario: a crash (in the air at a car's height, or rolling too fast to take it)
                fatal(at, -p->dir[0], 0.0f, -p->dir[2], 0, MIN(90.0f, sp));
            } else {
                p->speed *= 0.7f;
            }
        } else if (sp >= CARS_STOP * sScale) {
            // shoved: the car moved out of the hull's way (along the push), turned a little; the jet slowed
            e64_car_shove(c, wx * 1.05f, wz * 1.05f, (s16) (srand1f() * 0x180));
            p->speed *= 0.82f;
            gE64PlaneCarHits[1]++;
            if (sCarThud == 0) {
                sCarThud = 12;
                e64_sound_car_event(E64_CAR_EV_CRASH, 45.0f + sp * 2.0f);
                if (p->mstate == MS_FLY) {
                    set_camera_shake_from_hit(SHAKE_SMALL_DAMAGE);
                }
            }
        } else {
            // a crawl: stopped by it (the jet backed out of it)
            p->pos[0] -= wx, p->pos[2] -= wz;
            p->speed = 0.0f;
            gE64PlaneCarHits[0]++;
            if (sCarThud == 0) {
                sCarThud = 20;
                e64_sound_car_event(E64_CAR_EV_CRASH, 12.0f);
            }
        }
    }
}

static void touch_down(f32 vy, f32 gnd, s32 water) {
    struct E64Plane *p = &gE64Plane;
    s16 bank = bank_of(), climb = climb_of();
    f32 at[3];

    to_world(0.0f, 0.0f, 0.0f, at);
    p->pos[1] = gnd;
    if (fatal_ok() && (vy < -MAX(LAND_VY * 1.6f, GROUND_FATAL * sScale)
                       || (climb < DIVE_FATAL && p->speed > 60.0f * sScale)
                       || (ABS(bank) > BANK_FATAL && p->speed > 50.0f * sScale && vy < -4.0f * sScale))) {
        // into the ground (or a roof, or the water) far too hard: it blows up (plane_act)
        at[1] = gnd;
        fatal(at, 0.0f, 1.0f, 0.0f, water ? 2 : 0, -vy + p->speed * 0.3f);
        return;
    }
    if ((vy < -LAND_VY || ABS(bank) > 0x1900 || climb < -0x0C00) && p->speed > 22.0f) {
        if (fatal_ok()) {
            // flown by Mario: anything that is not a landing is a crash (no bouncing off the floor)
            at[1] = gnd;
            fatal(at, 0.0f, 1.0f, 0.0f, water ? 2 : 0, -vy + p->speed * 0.3f);
            return;
        }
        // (the empty jet, test bit 3) too hard, too steep or on a wing: a bounce (the plane is set level, it loses half its speed)
        basis_from_yaw(atan2s(p->fwd[2], p->fwd[0]), 0x0500);
        p->dir[0] = p->fwd[0], p->dir[2] = p->fwd[2];
        p->dir[1] = 0.22f;
        v3_norm(p->dir);
        p->speed *= 0.5f;
        p->sink = 0.0f;
        p->pos[1] = gnd + 4.0f;
        p->bounces++;
        crash_fx(MIN(90.0f, 20.0f - vy * 1.6f), at);
        return;
    }
    if (p->airFrames > 20) {
        p->landings++;
    }
    sClimbOut = FALSE;
    p->pstate = p->mstate == MS_FLY ? PS_GROUND : PS_COAST;
    p->sink = 0.0f;
    basis_from_yaw(atan2s(p->fwd[2], p->fwd[0]), 0);
    p->dir[0] = p->fwd[0], p->dir[1] = 0.0f, p->dir[2] = p->fwd[2];
    if (water) {
        puff(at[0], at[1], at[2], bhvMistCircParticleSpawner, MODEL_NONE);
        p->speed *= 0.8f;
    }
    sChirp = CLAMP(-vy / 10.0f, 0.3f, 1.0f);
    e64_sound_car_event(E64_CAR_EV_LAND, 18.0f - vy * 2.0f);
}

/* the assist's look-ahead: what stands along the flight path (roofs, hills) from 6 to 90 frames ahead, two probes a
   frame in turn (find_floor from above the ceiling: the top of whatever is there), and two to each side (35 degrees
   off, 25 and 50 frames out). Something higher than the ground under the plane that the path would not clear by
   AVOID_MARGIN: the nose comes up to clear it (the stick's own climb wins if steeper); if the climb needed is steeper
   than 22 degrees (a tower: no plane outclimbs it in time), or the plane is slow and it is near, it also banks hard
   towards the lower side, early (a 50-degree bank turns 90 degrees in ~2 s). The pilot can still fly
   into a wall with the assist off (R). */
#define AVOID_N       7
#define AVOID_S       4
#define AVOID_MARGIN  320.0f
#define AVOID_BANK    0x3000    // the bank turning away (67 degrees)
#define AVOID_TURN_CLIMB 0x0900 // ... and the climb meanwhile (12 degrees)
#define AVOID_TOP     (CEIL_ABS + 2000.0f)
static const u8 sAvoidT[AVOID_N] = { 6, 12, 20, 30, 44, 64, 90 };
static const u8 sAvoidST[AVOID_S] = { 25, 50, 25, 50 };
static f32 sAvoidY[AVOID_N + AVOID_S];   // the tops found (ahead, then right 25 / 50, left 25 / 50)
static f32 sAvoidNear[3][3];             // the nearest three ahead: on the path and under either wing tip
static s32 sAvoidK, sAvoidSide, sAvoidHold, sBorderRot;
static s16 sAvoidClimb;
s32 gE64PlaneAvoids;               // frames the assist steered clear (tests)

static f32 top_at(f32 x, f32 z) {
    struct Surface *floor;
    f32 y = find_floor(x, AVOID_TOP, z, &floor);
    return floor != NULL ? y : -40000.0f;
}

static void avoid_probe(s32 i, f32 hx, f32 hz, f32 sp) {
    struct E64Plane *p = &gE64Plane;
    f32 d;
    if (i < 3) {
        // (the near ones: in turn on the path and 360 units either side, the wings' reach; the highest counts)
        s32 l = (s32) (gGlobalTimer / 3) % 3;
        f32 off = l == 0 ? 0.0f : l == 1 ? 360.0f : -360.0f;
        d = MAX(250.0f, sp * sAvoidT[i]);
        sAvoidNear[i][l] = top_at(p->pos[0] + hx * d + hz * off, p->pos[2] + hz * d - hx * off);
        sAvoidY[i] = MAX(sAvoidNear[i][0], MAX(sAvoidNear[i][1], sAvoidNear[i][2]));
    } else if (i < AVOID_N) {
        d = MAX(250.0f, sp * sAvoidT[i]);
        sAvoidY[i] = top_at(p->pos[0] + hx * d, p->pos[2] + hz * d);
    } else {
        s32 k = i - AVOID_N;
        f32 c = coss(0x1900), s = sins(0x1900) * (k < 2 ? 1.0f : -1.0f);
        d = MAX(500.0f, sp * sAvoidST[k]);
        sAvoidY[i] = top_at(p->pos[0] + (hx * c - hz * s) * d, p->pos[2] + (hz * c + hx * s) * d);
    }
}

/* which way to turn (+1 right, -1 left, 0 either): the side whose roofs and slopes stand less above the plane, scanned
   wide (30 to 120 degrees off the heading, a short and a long way out: the turn's circle); beyond the border counts
   as a wall. Once a turn: 16 probes (bug A-013: the hard bank went the short way, into a mountainside). */
static s32 pick_side(f32 hx, f32 hz, f32 sp) {
    // rays 30 - 120 degrees off (a turn's circle out), and the far end of the turn's own arc (radius ~18 x speed,
    // measured): the U-turn and on straight back -- planes.js checks a spot's climb-out turn on that arc (bug A-013)
    static const s16 ang[4] = { 0x1555, 0x2AAB, 0x4000, 0x5555 };
    struct E64Plane *p = &gE64Plane;
    f32 over[2] = { 0.0f, 0.0f }, x0, z0, x1, z1, r = MAX(700.0f, sp * 18.0f);
    s32 box = border_box(&x0, &z0, &x1, &z1), side, i, k;

    for (side = 0; side < 2; side++) {
        f32 sg = side == 0 ? 1.0f : -1.0f;
        for (i = 0; i < 4 + 3; i++) {
            for (k = 1; k <= (i < 4 ? 2 : 1); k++) {
                f32 x, z, y;
                if (i < 4) {
                    f32 c = coss(ang[i]), s = sins(ang[i]) * sg, d = MAX(700.0f * k, sp * 20.0f * k);
                    x = p->pos[0] + (hx * c - hz * s) * d, z = p->pos[2] + (hz * c + hx * s) * d;
                } else {
                    // (150 degrees round, 180, and one radius on back)
                    f32 f = i == 4 ? 0.5f * r : i == 5 ? 0.0f : -r, l = (i == 4 ? 1.866f : 2.0f) * r * sg;
                    x = p->pos[0] + hx * f - hz * l, z = p->pos[2] + hz * f + hx * l;
                }
                y = box && (x < x0 || x > x1 || z < z0 || z > z1) ? p->pos[1] + 3000.0f : top_at(x, z);
                over[side] += MAX(0.0f, y + AVOID_MARGIN - p->pos[1]);
            }
        }
    }
    return over[0] < over[1] - 100.0f ? 1 : over[1] < over[0] - 100.0f ? -1 : 0;
}

static void avoid(s16 *wantClimb, s16 *wantBank) {
    struct E64Plane *p = &gE64Plane;
    f32 hx = p->dir[0], hz = p->dir[2], hl = sqrtf(hx * hx + hz * hz), sp, need = -1.0f, right, left, fast;
    s32 i, nearHit = FALSE;
    s16 climb = 0;

    if (hl < 0.2f || p->agl < 60.0f) {
        return;
    }
    hx /= hl, hz /= hl;
    sp = MAX(p->speed, 30.0f * sScale) * hl;
    // two probes a frame: one of the nearest three (each every third frame: they matter most), one of the rest
    avoid_probe((s32) (gGlobalTimer % 3), hx, hz, sp);
    avoid_probe(3 + sAvoidK, hx, hz, sp);
    sAvoidK = (sAvoidK + 1) % (AVOID_N - 3 + AVOID_S);
    // the climb that clears everything ahead
    for (i = 0; i < AVOID_N; i++) {
        f32 y = sAvoidY[i], t = sAvoidT[i], dist = MAX(250.0f, sp * t);
        if (y > p->groundY + 250.0f && y + AVOID_MARGIN > p->pos[1] + p->dir[1] * p->speed * t) {
            s16 a = atan2s(dist, y + AVOID_MARGIN - p->pos[1]);
            // (the nearer, the less time to climb: the angle needed grows as the time to turn the nose up runs out)
            if (t <= 20.0f) {
                a = (s16) MIN(0x3000, a + (s32) ((20.0f - t) * 0x80));
            }
            climb = MAX(climb, a);
            need = MAX(need, y + AVOID_MARGIN - p->pos[1]);
            nearHit = nearHit || t <= 30.0f;
        }
    }
    if (need < 0.0f) {
        // (a narrow thing may slip between the probes for a frame or two: the last steering holds a moment)
        if (sAvoidHold > 0) {
            sAvoidHold--;
            *wantClimb = MAX(*wantClimb, sAvoidSide != 0 ? (s16) MIN(sAvoidClimb, AVOID_TURN_CLIMB) : sAvoidClimb);
            if (sAvoidSide != 0) {
                *wantBank = (s16) (sAvoidSide * AVOID_BANK);
            }
            return;
        }
        sAvoidSide = 0;
        return;
    }
    gE64PlaneAvoids++;
    sAvoidHold = 12;
    // (slow: only a gentle climb, the speed is the wings' life)
    sAvoidClimb = (s16) MIN(climb + 0x0200, p->speed < (V_STALL + 10.0f) * sScale ? 0x0600 : 0x1C00);
    *wantClimb = MAX(*wantClimb, sAvoidClimb);
    // just off the ground, slow or low (bug A-013): no hard bank -- a 67-degree bank at take-off speed sinks and turns
    // into whatever stands beside the run; straight ahead, as steep as the open throttle allows
    if (p->airFrames < 120 && (p->speed < (V_STALL + 35.0f) * sScale || p->agl < 600.0f)) {
        sAvoidSide = 0;
        if (p->throttle > 0.6f) {
            sAvoidClimb = (s16) MAX(sAvoidClimb, MIN(climb + 0x0200, 0x1000));
            *wantClimb = MAX(*wantClimb, sAvoidClimb);
        }
        return;
    }
    // too steep to clear in time (or too slow to climb): round it, towards the lower side
    // (fast: the jet out-climbs more -- up to 31 degrees -- before it turns, and climbs more in the turn)
    fast = CLAMP((p->speed / sScale - 70.0f) / 50.0f, 0.0f, 1.0f);
    if (climb > (s16) (0x1000 + fast * 0x0600) || (nearHit && p->speed < (V_STALL + 20.0f) * sScale)) {
        if (sAvoidSide == 0) {
            sAvoidSide = pick_side(hx, hz, sp);
            if (sAvoidSide == 0) {
                right = MAX(sAvoidY[AVOID_N], sAvoidY[AVOID_N + 1]);
                left = MAX(sAvoidY[AVOID_N + 2], sAvoidY[AVOID_N + 3]);
                sAvoidSide = right < left ? 1 : -1;
            }
        }
        // (turning away: a steep bank, only a little climb -- the speed is the turn)
        *wantBank = (s16) (sAvoidSide * AVOID_BANK);
        *wantClimb = MIN(*wantClimb, (s16) MAX(MIN(sAvoidClimb, (s16) (AVOID_TURN_CLIMB + fast * 0x0700)), (s16) (sPitchIn * ASSIST_CLIMB)));
    } else {
        sAvoidSide = 0;
    }
}

/* the assisted take-off run's look-ahead (bug A-013): along the run, from 400 units out to 3000 (scaled) past where it
   lifts off, one probe a frame in turn. Something on the run higher than the wheels take, or past the lift-off higher
   than the climb-out clears (1 in RUN_CLIMB, calibrated from measured take-offs: plane.md): the run is broken off
   (braked to a stop; steer clear, then full throttle again). Only on a take-off run (> 20 units a frame). */
#define RUN_PROBES 6
#define RUN_CLIMB  4.5f
static f32 sRunY[RUN_PROBES];
static s16 sRunYaw[RUN_PROBES];
static s32 sRunAbort;

static s32 run_blocked(void) {
    struct E64Plane *p = &gE64Plane;
    f32 hl = sqrtf(p->fwd[0] * p->fwd[0] + p->fwd[2] * p->fwd[2]), vl = (V_ROTATE + 8.0f) * sScale;
    f32 lift = MAX(0.0f, vl * vl - p->speed * p->speed) / (1.8f * sScale), far = lift + 3000.0f * sScale;
    s32 i, k = (s32) (gGlobalTimer % RUN_PROBES);
    s16 yaw;

    if (p->speed < (sRunAbort ? 12.0f : 20.0f) * sScale || hl < 0.2f || (!sRunAbort && p->throttle <= 0.5f)) {
        sRunAbort = FALSE;
        for (i = 0; i < RUN_PROBES; i++) {
            sRunY[i] = -40000.0f;
        }
        return FALSE;
    }
    if (sRunAbort) {
        return TRUE;
    }
    yaw = atan2s(p->fwd[2], p->fwd[0]);
    {
        f32 d = 400.0f + (far - 400.0f) * k / (RUN_PROBES - 1);
        sRunY[k] = top_at(p->pos[0] + p->fwd[0] / hl * d, p->pos[2] + p->fwd[2] / hl * d);
        sRunYaw[k] = yaw;
    }
    for (i = 0; i < RUN_PROBES; i++) {
        // (the wheels take a slope of 1 in 8; past the lift-off the climb-out; a probe from before a turn of the
        // nose does not count)
        f32 d = 400.0f + (far - 400.0f) * i / (RUN_PROBES - 1);
        f32 clear = 150.0f + MIN(d, lift) * 0.12f + MAX(0.0f, d - lift) / RUN_CLIMB;
        if (sRunY[i] > p->pos[1] + clear && ABS((s16) (sRunYaw[i] - yaw)) < 0x0400) {
            sRunAbort = TRUE;
            return TRUE;
        }
    }
    return FALSE;
}

/* one frame of flight (manned or not): the controls, the attitude, the speed, the path, the ground, walls, limits */
static void plane_step(const struct Input *in) {
    struct E64Plane *p = &gE64Plane;
    f32 eff, lift, drag, top, gnd, vy, rud = 0.0f, x0, z0, x1, z1;
    s32 water, ground = p->pstate == PS_GROUND || (p->pstate == PS_COAST && p->agl < 2.0f && p->dir[1] <= 0.01f);
    s16 bank, climb, pitchRate = 0, rollRate = 0, yawRate = 0;
    struct Surface *floor;

    // ---- the throttle and the stick
    if (in->manned) {
        if (in->down & A_BUTTON) {
            p->throttle = MIN(1.0f, p->throttle + 1.0f / 40.0f);
        }
        if (in->down & B_BUTTON) {
            p->throttle = MAX(0.0f, p->throttle - 1.0f / 25.0f);
        }
        rud = (in->down & R_CBUTTONS) ? 1.0f : (in->down & L_CBUTTONS) ? -1.0f : 0.0f;
    } else {
        p->throttle = MAX(0.0f, p->throttle - 1.0f / 60.0f);
    }
    sRollIn = in->sx;
    sPitchIn = -in->sy;     // pulled back: nose up
    sYawIn = rud;
    eff = CLAMP(p->speed / V_STALL, 0.2f, 1.25f);
    bank = bank_of();
    climb = climb_of();

    if (ground) {
        // ---- on the wheels (or floating): steer, roll, brake, the nose comes up past the rotation speed
        f32 roll = 0.012f + (p->agl < 0.0f ? 0.0f : 0.0f), brake = 0.0f;
        s16 steer;
        gnd = ground_at(p->pos[0], p->pos[1] + 120.0f, p->pos[2], &water, &floor);
        if (water) {
            roll = 0.03f + p->speed * 0.004f;
        }
        if (in->manned && (in->down & B_BUTTON)) {
            brake = 2.2f;       // (firm: from a 110 km/h touch-down to a stop in ~2 s; bug A-011)
        }
        // assisted: a take-off run towards something the climb-out would not clear is broken off (bug A-013)
        if (!p->assist || !in->manned) {
            sRunAbort = FALSE;
        } else if (run_blocked()) {
            brake = 2.2f;
            p->throttle = MIN(p->throttle, 0.3f);
            sPromptTimer = 30, sPrompt = "Blocked ahead", sPromptKey = 'B';
        }
        p->speed += THRUST * sScale * p->throttle - THRUST / (V_LEVEL * V_LEVEL * sScale) * p->speed * p->speed;
        p->speed -= roll * sScale + brake * sScale;
        if (!in->manned && p->speed < 40.0f * sScale) {
            p->speed -= 0.6f * sScale;
        }
        p->speed = MAX(0.0f, p->speed);
        steer = (s16) (-(in->sx + rud) * (p->speed < 25.0f * sScale ? 0x260 : 0x130));
        if (p->speed < 0.5f) {
            steer = (s16) (steer * 0.4f);
        }
        rot_world_y(p->fwd, steer), rot_world_y(p->up, steer), rot_world_y(p->left, steer);
        // the take-off: past the rotation speed, pulling back (assisted: by itself, but only on a take-off run -- the
        // throttle open, not braking: after a landing the rolling-out jet stays down, bug A-011)
        if (p->speed > V_ROTATE * sScale && in->manned && !(in->down & B_BUTTON)
            && (sPitchIn > 0.25f || (p->assist && p->throttle > 0.5f && p->speed > (V_ROTATE + 8.0f) * sScale)) && !sRunAbort) {
            p->pstate = PS_AIR;
            p->takeoffs++;
            sClimbOut = TRUE;
            p->airFrames = 0;
            basis_from_yaw(atan2s(p->fwd[2], p->fwd[0]), 0x0700);
            vec3f_copy(p->dir, p->fwd);
            p->dir[1] = 0.05f;
            v3_norm(p->dir);
            p->pos[1] += 6.0f;
        } else {
            basis_from_yaw(atan2s(p->fwd[2], p->fwd[0]), p->speed > V_ROTATE * sScale * 0.85f && sPitchIn > 0.25f ? 0x0300 : 0);
            p->dir[0] = p->fwd[0], p->dir[1] = 0.0f, p->dir[2] = p->fwd[2];
            v3_norm(p->dir);
            p->pos[0] += p->dir[0] * p->speed;
            p->pos[2] += p->dir[2] * p->speed;
            gnd = ground_at(p->pos[0], p->pos[1] + 120.0f, p->pos[2], &water, &floor);
            if (gnd < p->pos[1] - 40.0f) {
                // off the edge (a roof, a quay): flying now, if fast enough, else falling
                p->pstate = p->mstate == MS_FLY ? PS_AIR : PS_COAST;
                p->airFrames = 0;
            } else if (gnd > p->pos[1] + 70.0f) {
                // a step too high for the wheels: stopped by it (fast, flown by Mario: a crash)
                if (fatal_ok() && p->speed > WALL_FATAL_GROUND * sScale) {
                    f32 at[3];
                    to_world(0.0f, 60.0f, 300.0f, at);
                    fatal(at, -p->dir[0], 0.0f, -p->dir[2], 1, p->speed);
                }
                p->pos[0] -= p->dir[0] * p->speed;
                p->pos[2] -= p->dir[2] * p->speed;
                if (p->speed > 14.0f * sScale) {
                    f32 at[3];
                    to_world(0.0f, 60.0f, 300.0f, at);
                    crash_fx(p->speed, at);
                }
                p->speed = 0.0f;
            } else {
                p->pos[1] = gnd;
                if (water && p->speed > 30.0f && (gGlobalTimer & 3) == 0) {
                    f32 at[3];
                    to_world(0.0f, 0.0f, -100.0f, at);
                    puff(at[0], at[1], at[2], bhvMistCircParticleSpawner, MODEL_NONE);
                }
            }
        }
        p->sink = 0.0f;
        sVy = 0.0f;
    } else {
        // ---- in the air: the attitude by the controls (assisted: towards a bank and a climb), the turn by the bank
        if (p->assist || !in->manned) {
            s16 wantBank = (s16) (in->sx * ASSIST_BANK), wantClimb = (s16) (sPitchIn * ASSIST_CLIMB);
            if (p->speed < (V_STALL + 8.0f) * sScale) {
                wantClimb = MIN(wantClimb, (s16) -0x0400);       // never a stall: the nose down to keep flying
            }
            if (p->agl < 700.0f && sPitchIn <= 0.0f && (sPitchIn > -0.5f || !in->manned)) {
                // near the ground, the stick at most half pushed: a flare (the assisted landing; pushed harder: a dive, into the ground) (the sink limited to a gentle touch-down)
                f32 want = -10.0f - p->agl * 0.03f;
                if (p->dir[1] * p->speed < want) {
                    wantClimb = MAX(wantClimb, (s16) (atan2s(p->speed, want) + 0x0300));
                }
            }
            if (p->airFrames < 75 && p->agl < 450.0f && sPitchIn >= 0.0f && in->manned) {
                wantClimb = MAX(wantClimb, (s16) 0x0700);       // the initial climb after the take-off
            }
            // the climb-out (bug A-013): hands off after a take-off, on up over the tallest roof (10 degrees, 20 once
            // fast); the stick pushed or turned ends it, so does the height
            if (sClimbOut && in->manned) {
                f32 target = MIN(sTopY + 600.0f, p->ceilY - 1500.0f);
                if (sPitchIn < -0.2f || ABS(in->sx) > 0.3f || p->pos[1] > target) {
                    sClimbOut = FALSE;
                } else {
                    f32 fast = CLAMP((p->speed / sScale - (V_STALL + 15.0f)) / 30.0f, 0.0f, 1.0f);
                    wantClimb = MAX(wantClimb, (s16) (0x0700 + fast * 0x0700));
                }
            }
            if (in->manned && ABS(in->sx) < 0.15f && ABS(sPitchIn) < 0.15f) {
                // (only hands off: steered at a building, the jet hits it -- never repelled)
                if (!(gE64PlaneOff & 4)) {
                    u32 t0 = osGetCount();
                    avoid(&wantClimb, &wantBank);              // buildings and hills ahead: over them or round them
                    gE64PlaneTicks[1] = osGetCount() - t0;
                }
            }
            if (!in->manned) {
                wantClimb = (s16) -0x0900;                      // empty: a gentle spiral down
                wantBank = (s16) 0x0C00;
            }
            rollRate = (s16) CLAMP((s16) (wantBank - bank) * 0.14f, -0x380, 0x380);
            pitchRate = (s16) (CLAMP((s16) (wantClimb - climb) * 0.12f, -0x200, 0x200) * MIN(eff, 1.0f));
            if (ABS(bank) > 0x5000) {
                rollRate = (s16) (bank > 0 ? -0x380 : 0x380);   // (upside down after manual flying: roll back)
            }
        } else {
            rollRate = (s16) (in->sx * ROLL_RATE * MIN(eff, 1.0f));
            pitchRate = (s16) (sPitchIn * PITCH_RATE * eff);
        }
        yawRate = (s16) (-rud * YAW_RATE * MIN(eff, 1.0f));
        // stalled: the nose drops, the controls go soft
        if (p->speed < V_STALL * sScale) {
            f32 k = (V_STALL * sScale - p->speed) / (V_STALL * sScale);
            pitchRate -= (s16) (0x60 + 0x120 * k);
            rollRate += (s16) (sins(gGlobalTimer * 0x900) * 0x30 * k);
        }
        // the height ceiling (the fog hides the ground beyond it): the nose is pushed down near it
        if (p->pos[1] > p->ceilY - 1500.0f && climb > -0x0800) {
            pitchRate -= (s16) (0x100 * CLAMP((p->pos[1] - (p->ceilY - 1500.0f)) / 1500.0f, 0.0f, 1.0f));
        }
        rot2(p->left, p->up, rollRate);    // roll right: the left wing rises
        rot2(p->fwd, p->up, pitchRate);    // nose up
        rot2(p->left, p->fwd, yawRate);    // rudder right: the nose to the right
        {
            // the banked turn (coordinated: the whole plane turns about the world's up)
            s16 turn = (s16) (-TURN_RATE * (p->left[1]) * MIN(eff, 1.0f));
            rot_world_y(p->fwd, turn), rot_world_y(p->up, turn), rot_world_y(p->left, turn);
        }
        basis_fix();
        // the speed: thrust - drag - the climb's cost; past the streaming's cap, braked
        drag = THRUST / (V_LEVEL * V_LEVEL * sScale) * p->speed * p->speed;
        p->speed += THRUST * sScale * p->throttle - drag - G_PATH * sScale * p->fwd[1];
        p->speed -= ABS(p->left[1]) * 0.05f * sScale;            // a hard bank bleeds a little
        top = MIN(V_NE * sScale, p->cap);
        if (p->speed > top) {
            p->speed += (top - p->speed) * 0.08f;
            p->capFrames++;
        }
        p->speed = MAX(4.0f, p->speed);
        // the path follows the nose (a little late: weight), the missing lift makes it sink
        lift = CLAMP(p->speed * p->speed / (V_STALL * V_STALL * sScale * sScale), 0.0f, 1.0f);
        p->sink += ((1.0f - lift) * SINK_MAX * sScale - p->sink) * 0.07f;
        {
            s32 i;
            for (i = 0; i < 3; i++) {
                p->dir[i] += (p->fwd[i] - p->dir[i]) * 0.22f;
            }
            v3_norm(p->dir);
        }
        vy = p->dir[1] * p->speed - p->sink;
        p->pos[0] += p->dir[0] * p->speed;
        p->pos[2] += p->dir[2] * p->speed;
        p->pos[1] += vy;
        sVy = vy;
        p->airFrames++;
        // the ground (or a roof, or water) under the wheels
        gnd = ground_at(p->pos[0], p->pos[1] + 150.0f, p->pos[2], &water, &floor);
        if (p->pos[1] <= gnd + 1.0f) {
            touch_down(vy, gnd, water);
        }
        // a ceiling over the plane (a bridge's underside, an overhang)
        {
            struct Surface *ceil;
            f32 cy = find_ceil(p->pos[0], p->pos[1] + 80.0f, p->pos[2], &ceil);
            if (ceil != NULL && cy < p->pos[1] + 200.0f) {
                f32 at[3];
                if (fatal_ok() && p->speed > 22.0f) {
                    // flown into a bridge's underside or an overhang: a crash, not a push down
                    to_world(0.0f, 200.0f, 0.0f, at);
                    at[1] = cy;
                    fatal(at, 0.0f, -1.0f, 0.0f, 1, p->speed);
                }
                p->pos[1] = cy - 200.0f;
                if (p->dir[1] > 0.0f) {
                    p->dir[1] = -0.1f;
                    v3_norm(p->dir);
                    to_world(0.0f, 200.0f, 0.0f, at);
                    crash_fx(20.0f + p->speed * 0.3f, at);
                    p->speed *= 0.7f;
                }
            }
        }
        if (p->pos[1] > p->ceilY) {
            p->pos[1] = p->ceilY;
            if (p->dir[1] > 0.0f) {
                p->dir[1] *= 0.5f;
                v3_norm(p->dir);
            }
        }
    }
    plane_walls();
    plane_cars();
    // the border: a soft wall that turns the plane back in
    if (border_box(&x0, &z0, &x1, &z1)) {
        // (the faster, the earlier: a fast jet's turn needs room -- at full speed it ground along the edge, bug A-013)
        f32 m = MAX(2500.0f, p->speed * 45.0f), push = 0.0f, ix = 0.0f, iz = 0.0f;
        if (p->pos[0] < x0 + m) { ix = 1.0f, push = MAX(push, (x0 + m - p->pos[0]) / m); }
        if (p->pos[0] > x1 - m) { ix = -1.0f, push = MAX(push, (p->pos[0] - (x1 - m)) / m); }
        if (p->pos[2] < z0 + m) { iz = 1.0f, push = MAX(push, (z0 + m - p->pos[2]) / m); }
        if (p->pos[2] > z1 - m) { iz = -1.0f, push = MAX(push, (p->pos[2] - (z1 - m)) / m); }
        if (push > 0.0f && p->dir[0] * ix + p->dir[2] * iz < 0.3f) {
            s16 want = atan2s(iz, ix), have = atan2s(p->fwd[2], p->fwd[0]), d = (s16) (want - have), turn;
            // (which way round: in the air towards the open side -- not the short way into a slope, bug A-013 --
            // chosen once a turn; else the short way)
            if (sBorderRot == 0) {
                f32 hl = sqrtf(p->dir[0] * p->dir[0] + p->dir[2] * p->dir[2]);
                s32 side = p->pstate == PS_AIR && hl > 0.2f ? pick_side(p->dir[0] / hl, p->dir[2] / hl, MAX(p->speed, 30.0f * sScale)) : 0;
                sBorderRot = side != 0 ? -side : d >= 0 ? 1 : -1;
            }
            turn = (s16) (sBorderRot * MIN(0x300, (f32) (u16) (sBorderRot > 0 ? d : (s16) -d) * 0.06f * MIN(push * 2.0f, 1.0f)));
            rot_world_y(p->fwd, turn), rot_world_y(p->up, turn), rot_world_y(p->left, turn), rot_world_y(p->dir, turn);
        } else {
            sBorderRot = 0;
        }
        p->pos[0] = CLAMP(p->pos[0], x0 + 200.0f, x1 - 200.0f);
        p->pos[2] = CLAMP(p->pos[2], z0 + 200.0f, z1 - 200.0f);
    }
    // the map under the plane: with no floor at all (off the collision) it goes back where it was fine
    find_floor(p->pos[0], p->pos[1] + 200.0f, p->pos[2], &floor);
    if (floor == NULL) {
        vec3f_copy(p->pos, sSafe);
        rot_world_y(p->fwd, 0x8000), rot_world_y(p->up, 0x8000), rot_world_y(p->left, 0x8000), rot_world_y(p->dir, 0x8000);
        sNoFloor++;
    } else {
        vec3f_copy(sSafe, p->pos);
    }
    gnd = ground_at(p->pos[0], p->pos[1] + 150.0f, p->pos[2], &water, NULL);
    p->agl = p->pos[1] - gnd;
    p->groundY = gnd;
    // the ceiling follows the ground under the plane, slowly (so roofs do not make it jump)
    if (gnd > -30000.0f) {
        sRefY += (MAX(gnd, sHomeY) - sRefY) * 0.01f;
    }
    p->ceilY = MIN(CEIL_ABS, sRefY + sMaxAgl);
    p->stall = p->pstate == PS_AIR && p->speed < (V_STALL + 3.0f) * sScale && p->mstate == MS_FLY;
    p->maxSpeed = MAX(p->maxSpeed, p->speed);
    angles_from_basis();
    // the parts: the tailplanes, the rudders, the ailerons follow the controls
    sElev = (s16) approach_s16_symmetric(sElev, (s16) (sPitchIn * 0x1800), 0x400);
    sRud = (s16) approach_s16_symmetric(sRud, (s16) (sYawIn * 0x1800 + (ground ? in->sx * 0x1000 : 0)), 0x400);
    sAil = (s16) approach_s16_symmetric(sAil, (s16) (sRollIn * 0x1400), 0x400);
    // the lift nozzles swivel down when slow (visual only: the flight model is the same), the gear goes up after
    // the take-off and comes down for a landing
    {
        s32 want = 0;
        if (ground) {
            want = p->speed < 30.0f * sScale ? 0x2C00 : 0x1000;
        } else if (p->mstate == MS_FLY) {
            want = (s32) (0x4000 * CLAMP((120.0f * sScale - p->speed) / (60.0f * sScale), 0.0f, 1.0f));
        }
        sNoz = (s16) approach_s16_symmetric(sNoz, (s16) want, 0x180);
        if (ground) {
            sGearUp = FALSE;
        } else if (p->airFrames > 20 && p->agl > 320.0f && sVy > -12.0f) {
            sGearUp = TRUE;
        } else if (p->agl < 260.0f && (sVy < -2.0f || p->speed < (V_STALL + 20.0f) * sScale)) {
            sGearUp = FALSE;
        }
    }
}

static void plane_sync_object(void) {
    struct Object *obj = gE64Plane.obj;
    struct E64Plane *p = &gE64Plane;

    if (obj == NULL) {
        return;
    }
    obj->oPosX = p->pos[0], obj->oPosY = p->pos[1], obj->oPosZ = p->pos[2];
    obj->oFaceAngleYaw = obj->oMoveAngleYaw = p->yaw;
    obj->oFaceAnglePitch = p->pitch;
    obj->oFaceAngleRoll = p->roll;
    vec3f_copy(obj->header.gfx.pos, p->pos);
    vec3s_set(obj->header.gfx.angle, p->pitch, p->yaw, p->roll);
}

static void plane_from_object(struct Object *obj) {
    struct E64Plane *p = &gE64Plane;

    p->obj = obj;
    p->pos[0] = obj->oPosX, p->pos[1] = obj->oPosY, p->pos[2] = obj->oPosZ;
    basis_from_yaw(obj->oFaceAngleYaw, 0);
    vec3f_copy(p->dir, p->fwd);
    p->speed = 0.0f;
    p->sink = 0.0f;
    vec3f_copy(sSafe, p->pos);
    angles_from_basis();
}

/* the engine: its spool (the glow in the nozzle) and the afterburner flame's length, by the throttle */
static void engine_tick(void) {
    struct E64Plane *p = &gE64Plane;
    f32 want = 0.0f, flame = 0.0f;

    if (p->mstate == MS_FLY || p->mstate == MS_BOARD) {
        want = p->mstate == MS_FLY ? 0.35f + 0.65f * p->throttle : 0.2f;
        if (p->mstate == MS_FLY && p->throttle > 0.05f) {
            flame = 0.25f + 0.55f * p->throttle + (p->throttle > 0.85f ? 0.6f * (p->throttle - 0.85f) / 0.15f : 0.0f);
        }
    }
    sSpool += CLAMP(want - sSpool, -0.02f, 0.03f);
    sFlame += (flame - sFlame) * (flame > sFlame ? 0.25f : 0.15f);
}

/* ------------------------------------------------------------------------------------ Mario in it */

static void mario_seat(struct MarioState *m) {
    f32 s[3];
    to_world(0.0f, SEAT_Y, SEAT_Z, s);
    vec3f_copy(m->pos, s);
    vec3f_copy(m->marioObj->header.gfx.pos, s);
    vec3s_set(m->marioObj->header.gfx.angle, gE64Plane.pitch, gE64Plane.yaw, gE64Plane.roll);
    m->faceAngle[0] = 0;
    m->faceAngle[1] = gE64Plane.yaw;
    m->faceAngle[2] = 0;
}

static void read_input(struct MarioState *m, struct Input *in) {
    struct E64Plane *p = &gE64Plane;

    if (p->test & 1) {
        in->sx = p->testStickX / 64.0f;
        in->sy = p->testStickY / 64.0f;
        in->down = p->testButtons;
        in->pressed = p->testButtons & ~sPrevTest;
        sPrevTest = p->testButtons;
    } else {
        in->sx = m->controller->stickX / 64.0f;
        in->sy = m->controller->stickY / 64.0f;
        in->down = m->controller->buttonDown;
        in->pressed = m->controller->buttonPressed;
    }
    in->sx = CLAMP(in->sx, -1.0f, 1.0f);
    in->sy = CLAMP(in->sy, -1.0f, 1.0f);
    in->manned = TRUE;
}

static void plane_release(s32 toAir) {
    struct E64Plane *p = &gE64Plane;
    struct MarioState *m = gMarioState;

    if (p->obj != NULL) {
        p->obj->oAction = 0;
    }
    p->pstate = toAir ? PS_COAST : (p->pstate == PS_AIR ? PS_COAST : (p->speed > 1.0f ? PS_COAST : PS_PARKED));
    m->marioObj->hitboxRadius = 37.0f;
    m->marioObj->hitboxDownOffset = 0.0f;
    m->marioObj->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
    gLakituState.keyDanceRoll = 0;
    p->view = 0;
}

static void board(struct MarioState *m, struct Object *plane, s32 seated) {
    struct E64Plane *p = &gE64Plane;

    if (p->obj != NULL && p->obj != plane && p->pstate != PS_PARKED) {
        // (another plane still coasting: it stops where it is)
        p->obj->oAction = 0;
    }
    plane_from_object(plane);
    plane->oAction = 1;
    p->pstate = PS_GROUND;
    p->mstate = seated ? MS_FLY : MS_BOARD;
    p->throttle = 0.0f;
    p->airFrames = 0;
    vec3f_copy(sEnter, m->pos);
    sCamInit = FALSE;
    sBoardTimer = 0;
    sThrottleHint = 90;
    mario_drop_held_object(m);
    set_mario_action(m, ACT_E64_DRIVE, 0);
    m->actionTimer = 0;
    play_sound(SOUND_MARIO_HOOHOO, m->marioObj->header.gfx.cameraToObject);
    e64_sound_plane_event(E64_PLANE_EV_START);
}

/* out on the ground: beside the cockpit (ahead of the wing's root), behind the tail, in front of the nose. (Beside
   the cockpit was 150 out: 38 from the fuselage's side, inside Mario's wall radius, so his hop out caught its top edge
   in a ledge grab; 190 leaves 78) */
static s32 get_out(struct MarioState *m) {
    static const f32 spots[4][2] = { { 190.0f, 90.0f }, { -190.0f, 90.0f }, { 0.0f, -480.0f }, { 0.0f, 440.0f } };
    struct E64Plane *p = &gE64Plane;
    struct Surface *floor;
    f32 w[3], fy;
    s32 k;

    m->input &= ~(INPUT_Z_PRESSED | INPUT_Z_DOWN);
    e64_sound_plane_event(E64_PLANE_EV_STOP);
    plane_release(FALSE);
    p->pstate = PS_PARKED;
    p->mstate = MS_NONE;
    p->speed = 0.0f;
    for (k = 0; k < 4; k++) {
        to_world(spots[k][0], 0.0f, spots[k][1], w);
        fy = find_floor(w[0], p->pos[1] + 300.0f, w[2], &floor);
        if (floor != NULL && fy > p->pos[1] - 300.0f && fy < p->pos[1] + 200.0f) {
            break;
        }
    }
    if (k == 4) {
        to_world(0.0f, 0.0f, 0.0f, w);
        fy = p->pos[1] + 250.0f;
    }
    m->pos[0] = w[0], m->pos[1] = MAX(fy, p->pos[1]) + 60.0f, m->pos[2] = w[2];
    m->peakHeight = m->pos[1];
    m->vel[1] = 24.0f;
    mario_set_forward_vel(m, 3.0f);
    vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
    play_sound(SOUND_ACTION_TERRAIN_JUMP, m->marioObj->header.gfx.cameraToObject);
    return set_mario_action(m, ACT_FREEFALL, 0);
}

/* the sky dive after bailing out: head first, steerable; near the ground a dive into a belly slide (no fall damage) */
static s32 skydive(struct MarioState *m, const struct Input *in) {
    s32 water;
    f32 gnd = ground_at(m->pos[0], m->pos[1] + 100.0f, m->pos[2], &water, NULL);
    s16 camYaw = gLakituState.yaw ? atan2s(sCamFocus[2] - sCamPos[2], sCamFocus[0] - sCamPos[0]) : m->faceAngle[1];

    m->peakHeight = m->pos[1];
    m->vel[1] = MAX(-58.0f, m->vel[1] - 2.6f);
    if (in->sx != 0.0f || in->sy != 0.0f) {
        // the stick moves him over the ground (relative to the camera)
        s16 a = camYaw + atan2s(-in->sy, in->sx);
        f32 k = sqrtf(in->sx * in->sx + in->sy * in->sy);
        m->vel[0] += sins(a) * 1.4f * k;
        m->vel[2] += coss(a) * 1.4f * k;
    }
    m->vel[0] *= 0.985f, m->vel[2] *= 0.985f;
    m->pos[0] += m->vel[0], m->pos[1] += m->vel[1], m->pos[2] += m->vel[2];
    m->forwardVel = sqrtf(m->vel[0] * m->vel[0] + m->vel[2] * m->vel[2]);
    if (m->forwardVel > 2.0f) {
        m->faceAngle[1] = approach_s16_symmetric(m->faceAngle[1], atan2s(m->vel[2], m->vel[0]), 0x500);
    }
    set_mario_animation(m, MARIO_ANIM_DIVE);
    vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
    vec3s_set(m->marioObj->header.gfx.angle, 0x1800, m->faceAngle[1], 0);
    if (m->pos[1] - gnd < 380.0f + MAX(0.0f, -m->vel[1] * 3.0f) || m->pos[1] < gnd) {
        // the ground: dive (vanilla's: he lands on his belly and slides), from here on he is the game's again
        gE64Plane.mstate = MS_NONE;
        m->marioObj->hitboxRadius = 37.0f;
        m->marioObj->hitboxDownOffset = 0.0f;
        gLakituState.keyDanceRoll = 0;
        m->pos[1] = MAX(m->pos[1], gnd + 20.0f);
        m->vel[1] = MAX(m->vel[1], -30.0f);
        m->peakHeight = m->pos[1];
        mario_set_forward_vel(m, MIN(48.0f, m->forwardVel + 8.0f));
        return set_mario_action(m, water ? ACT_FREEFALL : ACT_DIVE, 0);
    }
    return FALSE;
}

s32 e64_plane_aboard(void) {
    return gE64Plane.mstate != MS_NONE;
}

/* ACT_E64_DRIVE while Mario is the plane's */
static s32 plane_act(struct MarioState *m);

/* tests (E64Plane.test bit 2): the flown jet held as it was when the bit went on -- position, axes, speed -- so a view
   is the same every frame (ares A/B measurements: tests/n64/emu/ares_plane_fps.py --held) */
static f32 sHold[16];
static s32 sHeld;
static void plane_hold(void) {
    struct E64Plane *p = &gE64Plane;
    if (!(p->test & 4)) {
        sHeld = FALSE;
        return;
    }
    if (!sHeld) {
        vec3f_copy(sHold, p->pos), vec3f_copy(sHold + 3, p->dir), vec3f_copy(sHold + 6, p->fwd);
        vec3f_copy(sHold + 9, p->up), vec3f_copy(sHold + 12, p->left), sHold[15] = p->speed;
        sHeld = TRUE;
    }
    vec3f_copy(p->pos, sHold), vec3f_copy(p->dir, sHold + 3), vec3f_copy(p->fwd, sHold + 6);
    vec3f_copy(p->up, sHold + 9), vec3f_copy(p->left, sHold + 12), p->speed = sHold[15];
}

/* the jet blew up (a fatal hit this step): it is gone, Mario with it (hidden at the impact, out of reach), the
   explosion and its camera take over (e64_plane_boom.c); BOOM_DEATH frames on SM64's death warp runs (a life lost) */
#define BOOM_DEATH 84
static void untrack(struct Object *obj);
static s32 boom_begin(struct MarioState *m) {
    struct E64Plane *p = &gE64Plane;
    f32 gnd = sFatalAt[1];
    s32 water;

    sFatal = FALSE;
    if (sFatalKind == 1) {
        // (a wall: the ground in front of it, under the impact -- where the pieces fall and the wreck burns)
        gnd = ground_at(sFatalAt[0] + sFatalN[0] * 250.0f, sFatalAt[1] + 150.0f, sFatalAt[2] + sFatalN[2] * 250.0f, &water, NULL);
        if (gnd < -30000.0f || gnd > sFatalAt[1]) {
            gnd = sFatalAt[1];
        }
    }
    p->crashes++;
    p->booms++;
    p->mstate = MS_BOOM;
    p->speed = 0.0f, p->throttle = 0.0f, p->stall = FALSE, p->view = 0;
    sZHeld = 0, sLookBack = FALSE;
    if (p->obj != NULL) {
        struct Object *obj = p->obj;
        obj->oAction = 0;
        untrack(obj);               // (p->obj NULL, parked; its spot gets a new one later)
        obj_mark_for_deletion(obj);
    }
    m->marioObj->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
    m->marioObj->hitboxRadius = 37.0f;
    m->marioObj->hitboxDownOffset = 0.0f;
    m->pos[0] = sFatalAt[0] + sFatalN[0] * 120.0f, m->pos[1] = gnd, m->pos[2] = sFatalAt[2] + sFatalN[2] * 120.0f;
    vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
    vec3f_set(m->vel, 0.0f, 0.0f, 0.0f);
    m->forwardVel = 0.0f, m->slideVelX = m->slideVelZ = 0.0f;
    m->invincTimer = 0x7FFF;
    gLakituState.keyDanceRoll = 0;
    e64_boom_start(sFatalAt, sFatalVel, gnd, sFatalN, sFatalKind, sFatalStr);
    return FALSE;
}

static s32 boom_act(struct MarioState *m) {
    e64_boom_tick();
    m->peakHeight = m->pos[1];
    m->invincTimer = MAX(m->invincTimer, 30);
    vec3f_set(m->vel, 0.0f, 0.0f, 0.0f);
    m->marioObj->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
    if (gE64Boom.frames >= BOOM_DEATH && (gE64Boom.deathAt == 0 || gE64Boom.frames > gE64Boom.deathAt + 150)) {
        // (again later only if no warp came of it: another one was already under way)
        gE64Boom.deathAt = gE64Boom.frames;
        level_trigger_warp(m, WARP_OP_DEATH);
    }
    return FALSE;
}

s32 e64_plane_act(struct MarioState *m) {
    u32 t0 = osGetCount();
    s32 r = plane_act(m);
    gE64PlaneTicks[0] = osGetCount() - t0;
    return r;
}

static s32 plane_act(struct MarioState *m) {
    struct E64Plane *p = &gE64Plane;
    struct Input in;

    read_input(m, &in);
    m->peakHeight = m->pos[1];
    m->quicksandDepth = 0.0f;
    m->wall = NULL;
    if (p->mstate == MS_SKYDIVE) {
        return skydive(m, &in);
    }
    if (p->mstate == MS_BOOM) {
        return boom_act(m);
    }
    if (p->obj == NULL) {
        p->mstate = MS_NONE;
        return set_mario_action(m, ACT_FREEFALL, 0);
    }
    m->marioObj->hitboxRadius = 220.0f;
    m->marioObj->hitboxDownOffset = 80.0f;
    if (p->mstate == MS_BOARD) {
        // the hop in: an arc from where he stood to the seat
        f32 t = m->actionTimer / 16.0f, s[3];
        to_world(0.0f, SEAT_Y, SEAT_Z, s);
        m->pos[0] = sEnter[0] + (s[0] - sEnter[0]) * t;
        m->pos[2] = sEnter[2] + (s[2] - sEnter[2]) * t;
        m->pos[1] = sEnter[1] + (s[1] - sEnter[1]) * t + sins((s16) (t * 0x8000)) * 160.0f;
        m->faceAngle[1] = approach_s16_symmetric(m->faceAngle[1], p->yaw, 0x1800);
        set_mario_animation(m, t < 0.6f ? MARIO_ANIM_SINGLE_JUMP : MARIO_ANIM_SLIDING_ON_BOTTOM_WITH_LIGHT_OBJ);
        vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
        vec3s_set(m->marioObj->header.gfx.angle, 0, m->faceAngle[1], 0);
        if (++m->actionTimer > 16) {
            p->mstate = MS_FLY;
        }
        plane_sync_object();
        return FALSE;
    }
    // ---- flying (or rolling)
    if (in.pressed & R_TRIG) {
        p->assist ^= 1;
        sPromptTimer = 50;
        sPrompt = p->assist ? "Assist on" : "Assist off";
        sPromptKey = 'R';
    }
    if (in.pressed & U_CBUTTONS) {
        p->view ^= 1;
        if (!p->view) {
            m->marioObj->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
        }
    }
    sLookBack = (in.down & D_CBUTTONS) != 0;
    plane_step(&in);
    if (sFatal) {
        return boom_begin(m);
    }
    plane_hold();
    plane_sync_object();
    mario_seat(m);
    set_mario_animation(m, MARIO_ANIM_SLIDING_ON_BOTTOM_WITH_LIGHT_OBJ);
    m->marioBodyState->headAngle[1] = approach_s16_symmetric(m->marioBodyState->headAngle[1], (s16) (-sRollIn * 0x1800), 0x400);
    m->marioBodyState->headAngle[0] = 0;
    m->vel[0] = p->dir[0] * p->speed, m->vel[1] = sVy, m->vel[2] = p->dir[2] * p->speed;
    m->forwardVel = p->speed;
    m->slideVelX = m->vel[0], m->slideVelZ = m->vel[2];
    if (p->view || (gE64PlaneOff & 8)) {
        m->marioObj->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
    }
    // Z: out once stopped on the ground; held in the air: bail out
    sZHeld = (in.down & Z_TRIG) ? sZHeld + 1 : 0;
    if (p->pstate == PS_GROUND && p->speed < 6.0f && (in.pressed & Z_TRIG)) {
        return get_out(m);
    }
    if (p->pstate == PS_AIR && sZHeld >= 10) {
        // bail out: the plane flies on by itself (it glides down and lands somewhere), Mario dives
        sZHeld = 0;
        e64_sound_plane_event(E64_PLANE_EV_STOP);
        plane_release(TRUE);
        p->mstate = MS_SKYDIVE;
        m->vel[0] = p->dir[0] * p->speed * 0.5f;
        m->vel[2] = p->dir[2] * p->speed * 0.5f;
        m->vel[1] = 26.0f;
        m->pos[1] += 140.0f;
        play_sound(SOUND_MARIO_YAHOO, m->marioObj->header.gfx.cameraToObject);
        return FALSE;
    }
    if (in.manned) {
        e64_sound_plane(p->throttle, p->speed / sScale, (p->pstate == PS_GROUND ? E64_PLANE_GROUND : 0)
                                                         | (p->stall ? E64_PLANE_STALL : 0) | (sChirp > 0.0f ? E64_PLANE_CHIRP : 0));
        sChirp = MAX(0.0f, sChirp - 0.2f);
    }
    return FALSE;
}

/* ------------------------------------------------------------------------------------ spots, summoning, boarding */

static void track(struct Object *obj) {
    s32 i;
    for (i = 0; i < MAX_PLANES; i++) {
        if (sPlanes[i] == NULL) {
            sPlanes[i] = obj;
            gE64Plane.count++;
            return;
        }
    }
}

static void untrack(struct Object *obj) {
    s32 i;
    for (i = 0; i < MAX_PLANES; i++) {
        if (sPlanes[i] == obj) {
            sPlanes[i] = NULL;
            gE64Plane.count--;
        }
    }
    for (i = 0; i < sSpotCount; i++) {
        if (sSpot[i].obj == obj) {
            sSpot[i].obj = NULL;
        }
    }
    if (gE64Plane.obj == obj) {
        gE64Plane.obj = NULL;
        gE64Plane.pstate = PS_PARKED;
    }
}

static struct Object *spawn_plane(f32 x, f32 y, f32 z, s16 yaw, s32 tag) {
    struct Object *obj;

    if (gMarioObject == NULL || gE64Plane.count >= MAX_PLANES) {
        return NULL;
    }
    obj = spawn_object_abs_with_rot(gMarioObject, 0, MODEL_E64_PLANE, bhvE64Plane, (s16) x, (s16) y, (s16) z, 0, yaw, 0);
    if (obj != NULL) {
        obj->oPosX = x, obj->oPosY = y, obj->oPosZ = z;
        obj->oHomeX = x, obj->oHomeY = y, obj->oHomeZ = z;
        obj->oBhvParams2ndByte = tag;
        obj->oFaceAngleYaw = obj->oMoveAngleYaw = yaw;
    }
    return obj;
}

static void spots_tick(struct MarioState *m) {
    f32 cx = gE64World.on ? gE64World.cx : 0.0f, cz = gE64World.on ? gE64World.cz : 0.0f;
    s32 i;

    if ((gGlobalTimer & 7) != 0) {
        return;
    }
    for (i = 0; i < sSpotCount; i++) {
        f32 fx = sSpot[i].x - cx, fz = sSpot[i].z - cz, d2;
        struct Surface *floor;
        f32 fy;
        if (sSpot[i].obj != NULL) {
            continue;
        }
        d2 = sqr(fx - m->pos[0]) + sqr(fz - m->pos[2]);
        if (d2 > sqr(FAR_DESPAWN - 3000.0f) || ABS(fx) > 15000.0f || ABS(fz) > 15000.0f) {
            continue;
        }
        fy = find_floor(fx, sSpot[i].y + 400.0f, fz, &floor);
        if (floor == NULL || floor->type == SURFACE_DEATH_PLANE) {
            continue;   // (its collision is not in yet)
        }
        // (a spot on the water floats on it: a deep lake's bed is far below -- that spot never came, bug A-013)
        if (sSpot[i].kind == 6 && find_water_level(fx, fz) > fy + 5.0f && ABS(find_water_level(fx, fz) - sSpot[i].y) < 200.0f) {
            fy = find_water_level(fx, fz);
        }
        if (ABS(fy - sSpot[i].y) > 600.0f) {
            continue;
        }
        sSpot[i].obj = spawn_plane(fx, fy, fz, sSpot[i].yaw, i + 1);
    }
}

/* L (or D-pad up): a plane, here and now -- under him in the air (flying), beside him on the ground (he is in).
   Only where its whole hull fits (e64_plane_room.c: walls, roofs, cars, other jets): his spot first, turned if need
   be, else the nearest clear stretch he can see, else flying in over the roofs; nowhere: "No room here", a buzz */
static struct Object *called_plane(void) {
    struct Object *obj = NULL;
    s32 i;
    for (i = 0; i < MAX_PLANES; i++) {
        if (sPlanes[i] != NULL && sPlanes[i]->oBhvParams2ndByte == 0) {
            obj = sPlanes[i];       // the called one comes again
        }
    }
    return obj;
}

/* Mario can call a jet now (on foot or in the air: not swimming, not holding something, not in a cutscene); the
   pause panel offers CALL A PLANE on the same terms. Only on the map (LEVEL_BOB): inside the temple's rooms
   (LEVEL_WF) the model slot MODEL_E64_PLANE is the lodge's altar -- a call there flew a desk (the temple says
   "No plane in here.") */
static s32 can_call(const struct MarioState *m) {
    u32 group = m->action & ACT_GROUP_MASK;
    return gCurrLevelNum == LEVEL_BOB && m->heldObj == NULL && !(m->action & (ACT_FLAG_SWIMMING | ACT_FLAG_INTANGIBLE)) && group != ACT_GROUP_CUTSCENE
           && group != ACT_GROUP_AUTOMATIC;
}

static void summon(struct MarioState *m) {
    struct E64Plane *p = &gE64Plane;
    s32 water;   // (a hop is not the air: high over the ground only)
    f32 gnd = ground_at(m->pos[0], m->pos[1] + 50.0f, m->pos[2], &water, NULL);

    e64_room_begin(m, called_plane(), m->pos[1] - gnd > 400.0f, m->pos[1] - SEAT_Y);
    p->room = 1;
    p->roomFrames = 0;
    sNoRoom = 0;
}

/* the search's answer: the jet there (he is in), or the message */
static void summon_step(struct MarioState *m) {
    struct E64Plane *p = &gE64Plane;
    struct Object *obj;
    f32 x, y, z;
    s16 yaw;
    s32 r = e64_room_step(&x, &y, &z, &yaw);

    p->roomFrames++;
    if (r == 0) {
        return;
    }
    if (r < 0) {
        p->room = 3;
        sNoRoom = 75;
        play_sound(SOUND_MENU_CAMERA_BUZZ, gGlobalSoundSource);
        return;
    }
    obj = called_plane();
    if (obj == NULL) {
        obj = spawn_plane(x, y, z, yaw, 0);
    }
    if (obj == NULL) {
        p->room = 3;
        return;
    }
    p->room = r == 2 ? 4 : 2;
    p->roomPos[0] = x, p->roomPos[1] = y, p->roomPos[2] = z, p->roomYaw = (u16) yaw;
    obj->oPosX = x, obj->oPosY = y, obj->oPosZ = z;
    obj->oFaceAngleYaw = obj->oMoveAngleYaw = yaw;
    p->summons++;
    puff(m->pos[0], m->pos[1], m->pos[2], bhvMistCircParticleSpawner, MODEL_NONE);
    if (sqr(x - m->pos[0]) + sqr(z - m->pos[2]) > sqr(150.0f)) {
        puff(x, y + SEAT_Y, z, bhvMistCircParticleSpawner, MODEL_NONE);
    }
    board(m, obj, TRUE);
    if (r == 2) {           // (in the air, or come in over the roofs: flying)
        p->pstate = PS_AIR;
        p->speed = 92.0f * sScale;
        p->throttle = 0.7f;
        p->airFrames = 30;
        vec3f_copy(p->dir, p->fwd);
    }
}

static void before_mario_step(struct MarioState *m);

void e64_plane_before_mario_step(struct MarioState *m) {
    u32 t0 = osGetCount();
    before_mario_step(m);
    gE64PlaneTicks[5] = osGetCount() - t0;
}

static void before_mario_step(struct MarioState *m) {
    struct E64Plane *p = &gE64Plane;
    u32 group = m->action & ACT_GROUP_MASK;
    u16 pressed = m->controller->buttonPressed;
    s32 i;

    spots_tick(m);
    engine_tick();
    if (sPromptTimer > 0) {
        sPromptTimer--;
    }
    if (sThrottleHint > 0 && (p->throttle > 0.3f || p->mstate != MS_FLY)) {
        sThrottleHint = 0;
    } else if (sThrottleHint > 0) {
        sThrottleHint--;
    }
    p->hudFrames += 0;
    if (sPauseSummon > 0 && --sPauseSummon == 0) {
        // (it could not come in time: forgotten)
    }
    if (sNoRoom > 0) {
        sNoRoom--;
    }
    if (p->mstate != MS_NONE || m->action == ACT_E64_DRIVE) {
        e64_room_cancel();
        return;
    }
    // summoning: L or D-pad up, on foot, anywhere (not swimming, not holding something, not in a cutscene)
    if (can_call(m)) {
        if (e64_room_searching()) {
            summon_step(m);         // (looking for room: a little more each frame)
            if (p->mstate != MS_NONE) {
                return;
            }
        } else if ((pressed & (L_TRIG | U_JPAD)) || (p->test & 2) || sPauseSummon) {
            p->test &= ~2;
            sPauseSummon = FALSE;
            summon(m);
            summon_step(m);         // (Mario's own spot is usually free: then he is in at once)
            if (p->mstate != MS_NONE) {
                return;
            }
        }
    } else if (e64_room_searching()) {
        e64_room_cancel();          // (he can no longer take it: swimming, grabbing, a cutscene)
        p->room = 0;
    }
    // B by a parked plane's cockpit: in
    sBoardTimer = 0;
    // (on foot, or swimming at the surface: a plane on the water is boarded from it)
    if (m->heldObj != NULL || (m->action & ACT_FLAG_AIR)
        || (group != ACT_GROUP_STATIONARY && group != ACT_GROUP_MOVING
            && !(group == ACT_GROUP_SUBMERGED && m->pos[1] > m->waterLevel - 250.0f))) {
        return;
    }
    for (i = 0; i < MAX_PLANES; i++) {
        struct Object *pl = sPlanes[i];
        f32 dx, dz, along, side;
        if (pl == NULL || pl->oAction != 0 || !(pl->activeFlags & ACTIVE_FLAG_ACTIVE)
            || (pl == p->obj && p->pstate != PS_PARKED)) {
            continue;
        }
        dx = m->pos[0] - pl->oPosX, dz = m->pos[2] - pl->oPosZ;
        if (ABS(dx) > 600.0f || ABS(dz) > 600.0f) {
            continue;
        }
        along = dx * sins(pl->oFaceAngleYaw) + dz * coss(pl->oFaceAngleYaw);
        side = dx * coss(pl->oFaceAngleYaw) - dz * sins(pl->oFaceAngleYaw);
        if (ABS(side) < 330.0f && along > -200.0f && along < 220.0f
            && m->pos[1] > pl->oPosY - (group == ACT_GROUP_SUBMERGED ? 220.0f : 60.0f) && m->pos[1] < pl->oPosY + 200.0f) {
            sBoardTimer = 1;
            if (m->input & INPUT_B_PRESSED) {
                m->input &= ~INPUT_B_PRESSED;
                board(m, pl, FALSE);
            }
            return;
        }
    }
}

/* the pause panel's CALL A PLANE (ingame_menu.c): offered only when L would call one now (on foot in an Earth 64
   level: not driving or flying, not swimming, not holding something, not in a cutscene). Chosen, the call starts as
   the game runs again (a few frames' grace: the game is paused, so nothing has changed by then; it never waits for
   a later chance, so no jet comes as a surprise afterwards) */
s32 e64_plane_pause_can(void) {
    const struct MarioState *m = gMarioState;
    return gE64.header != NULL && m != NULL && gE64Plane.mstate == MS_NONE && m->action != ACT_E64_DRIVE && can_call(m);
}

void e64_plane_pause_summon(void) {
    sPauseSummon = 3;
}

/* ------------------------------------------------------------------------------------ the camera */

static s32 plane_camera(struct Camera *cam);

s32 e64_plane_camera(struct Camera *cam) {
    u32 t0 = osGetCount();
    s32 r = plane_camera(cam);
    gE64PlaneTicks[2] = osGetCount() - t0;
    return r;
}

static s32 plane_camera(struct Camera *cam) {
    struct E64Plane *p = &gE64Plane;
    struct MarioState *m = gMarioState;
    f32 eye[3], pos[3], focus[3], dist, height, len, clear, d[3], hi, hi2;
    s32 i;
    s16 roll = 0;

    if (p->mstate == MS_NONE || m->action != ACT_E64_DRIVE) {
        gLakituState.keyDanceRoll = 0;
        sViewTarget = 0.0f;
        return FALSE;
    }
    if (!sCamInit) {
        sCamInit = TRUE;
        vec3f_copy(sCamPos, gLakituState.curPos);
        vec3f_copy(sCamFocus, gLakituState.curFocus);
        sCamDir[0] = sins(p->yaw), sCamDir[1] = 0.0f, sCamDir[2] = coss(p->yaw);
    }
    if (p->mstate == MS_BOOM) {
        // the explosion's cinematic camera (a cut, then a slow orbit pulling back and up)
        e64_boom_camera(sCamPos, sCamFocus, &sFOVState.fov);
        gLakituState.keyDanceRoll = 0;
        goto place;
    }
    if (p->mstate == MS_FLY && p->pstate == PS_AIR && fatal_ok() && p->speed > 20.0f * sScale) {
        // flying into a wall, ~20 frames ahead (a ray along the path from the nose): the camera out in front of the
        // wall shows the tower, the jet flying into it, the hit and the boom (e64_plane_boom.c, the wall camera; the
        // user, Dec 9 2026: "make it clear that the plane crashes into the tower and explodes")
        f32 nose[3], end[3], look = MAX(900.0f, p->speed * 20.0f), hitD;
        to_world(0.0f, 150.0f, 470.0f, nose);
        for (i = 0; i < 3; i++) {
            end[i] = nose[i] + p->dir[i] * look;
        }
        hitD = e64_ray_clear_distance(nose, end);
        if (hitD < look && gE64RaySurf != NULL && ABS(gE64RaySurf->normal.y) < 0.7f
            && -(p->dir[0] * gE64RaySurf->normal.x + p->dir[2] * gE64RaySurf->normal.z) * p->speed > WALL_FATAL * sScale * 2.0f) {
            f32 at[3], n[3];
            for (i = 0; i < 3; i++) {
                at[i] = nose[i] + p->dir[i] * hitD;
            }
            n[0] = gE64RaySurf->normal.x, n[1] = 0.0f, n[2] = gE64RaySurf->normal.z;
            e64_boom_precam(at, n, p->pos, p->dir, sCamPos, sCamFocus, &sFOVState.fov);
            gLakituState.keyDanceRoll = 0;
            goto place;
        }
        if (gE64Boom.precam != 0) {
            e64_boom_precam_off();
        }
    }
    if (p->mstate == MS_SKYDIVE) {
        // behind and above the diver
        f32 k = 0.06f;
        focus[0] = m->pos[0], focus[1] = m->pos[1] + 60.0f, focus[2] = m->pos[2];
        pos[0] = m->pos[0] - sins(m->faceAngle[1]) * 700.0f;
        pos[1] = m->pos[1] + 420.0f;
        pos[2] = m->pos[2] - coss(m->faceAngle[1]) * 700.0f;
        for (i = 0; i < 3; i++) {
            sCamPos[i] += (pos[i] - sCamPos[i]) * k;
            sCamPos[i] += m->vel[i] * 0.98f;
            sCamFocus[i] = focus[i];
        }
        sCamPos[1] = MAX(sCamPos[1], m->pos[1] + 120.0f);
        gLakituState.keyDanceRoll = 0;
    } else if (p->view && p->mstate == MS_FLY && !sLookBack) {
        // the cockpit: the pilot's eyes, the horizon rolls with the plane
        to_world(0.0f, 254.0f, 30.0f, sCamPos);
        to_world(0.0f, 166.0f, 900.0f, sCamFocus);    // (a little down: the nose shows over the panel)
        roll = p->roll;
        gLakituState.keyDanceRoll = -roll;
        sFOVState.fov = 62.0f;
        goto place;
    } else {
        // the chase: behind the flight path, lagging, pulled back with speed; the horizon tilts with half the bank
        f32 sp = p->speed;
        for (i = 0; i < 3; i++) {
            sCamDir[i] += ((p->mstate == MS_BOARD ? p->fwd[i] : p->dir[i] * 0.7f + p->fwd[i] * 0.3f) - sCamDir[i]) * 0.09f;
        }
        v3_norm(sCamDir);
        dist = 1150.0f + sp * 3.2f;          // (the jet is ~1000 long: a little further back than the prop plane's 980 + 4 v)
        height = 320.0f + sp * 0.5f;
        // high up: from higher behind, looking down at the city below (~50 degrees from 250 m up: the streamed
        // city around the plane fills the lower screen, the far layer's skyline the upper edge)
        hi = CLAMP((gE64View.h - 3000.0f) / 22000.0f, 0.0f, 1.0f);
        hi = hi * hi * (3.0f - 2.0f * hi);
        height += dist * 0.9f * hi;
        // higher still (250 -> 350 m): more from above (~75 degrees down), the plane in the middle and the streamed
        // city around it (~200 m, beyond it the far layer) filling the screen
        hi2 = CLAMP((gE64View.h - 24000.0f) / 10000.0f, 0.0f, 1.0f);
        hi2 = hi2 * hi2 * (3.0f - 2.0f * hi2);
        height += dist * 0.6f * hi2;
        dist *= 1.0f - 0.4f * hi2;
        if (sLookBack) {
            for (i = 0; i < 3; i++) {
                d[i] = -sCamDir[i];
            }
        } else {
            vec3f_copy(d, sCamDir);
        }
        pos[0] = p->pos[0] - d[0] * dist;
        pos[1] = p->pos[1] - d[1] * dist * 0.7f + height;
        pos[2] = p->pos[2] - d[2] * dist;
        focus[0] = p->pos[0] + d[0] * 400.0f * (1.0f - hi2);
        focus[1] = p->pos[1] + 150.0f + d[1] * 300.0f - 900.0f * hi;
        focus[2] = p->pos[2] + d[2] * 400.0f * (1.0f - hi2);
        for (i = 0; i < 3; i++) {
            sCamPos[i] += (pos[i] - sCamPos[i]) * (sLookBack ? 0.5f : 0.22f);
            sCamFocus[i] += (focus[i] - sCamFocus[i]) * 0.4f;
        }
        roll = (s16) (p->pstate == PS_AIR ? p->roll * 0.45f : 0);
        gLakituState.keyDanceRoll = (s16) (gLakituState.keyDanceRoll + (s16) (-roll - gLakituState.keyDanceRoll) * 0.2f);
        sFOVState.fov = 50.0f + MIN(p->speed, 200.0f) * 0.06f;
    }
    // never under the ground, never inside a wall: pulled in towards the plane
    {
        struct Surface *floor;
        f32 fy = find_floor(sCamPos[0], sCamPos[1] + 200.0f, sCamPos[2], &floor);
        if (floor != NULL && sCamPos[1] < fy + 90.0f) {
            sCamPos[1] = fy + 90.0f;
        }
    }
    eye[0] = p->mstate == MS_SKYDIVE ? m->pos[0] : p->pos[0];
    eye[1] = (p->mstate == MS_SKYDIVE ? m->pos[1] : p->pos[1]) + 200.0f;
    eye[2] = p->mstate == MS_SKYDIVE ? m->pos[2] : p->pos[2];
    d[0] = sCamPos[0] - eye[0], d[1] = sCamPos[1] - eye[1], d[2] = sCamPos[2] - eye[2];
    len = sqrtf(v3_dot(d, d));
    if (len > 1.0f) {
        clear = e64_ray_clear_distance(eye, sCamPos);
        if (clear < len) {
            clear = MAX(200.0f, clear - 80.0f);
            for (i = 0; i < 3; i++) {
                sCamPos[i] = eye[i] + d[i] / len * clear;
            }
        }
    }
place:
    // the view's reach follows the camera's height over the ground (view_update)
    sViewTarget = MAX(0.0f, sCamPos[1] - (p->mstate == MS_SKYDIVE ? MAX(m->floorHeight, sHomeY) : sRefY));
    vec3f_copy(cam->pos, sCamPos);
    vec3f_copy(cam->focus, sCamFocus);
    cam->yaw = cam->nextYaw = atan2s(sCamPos[2] - sCamFocus[2], sCamPos[0] - sCamFocus[0]);
    gLakituState.posHSpeed = gLakituState.posVSpeed = 1.0f;
    gLakituState.focHSpeed = gLakituState.focVSpeed = 1.0f;
    return TRUE;
}

/* ------------------------------------------------------------------------------------ the HUD */

/* (Dec 2026: the HUD elements when driving and flying made smaller, taking less space: the compact
   HUD's grid, e64_hud.h) the ribbon in the top row's band at the centre (the counters keep the corners), the ball
   over the speedometer in the right column, the altitude left of the ball, the throttle left of the dial */
#define RIB_X      160.0f       // the compass ribbon: top centre, between the counters (under the power meter when it shows)
#define RIB_UP     11.0f        // its box: this far over the tick line ...
#define RIB_DOWN   11.5f        // ... and under it (the heading's figures)
#define RIB_Y      (HUD_ROW_1 + RIB_UP)
#define RIB_HALF   38.0f
#define RIB_CHASE_DY 0.0f       // (the chase view's ribbon: in the top row as well)
#define RIB_PX     1.0f         // pixels a degree
#define AI_X       (SPD_CX)     // the attitude ball over the speed dial
#define AI_R       11.0f
#define AI_Y       (SPD_CY - SPD_OUT - 4.0f - AI_R - 3.2f)
#define THR_X      (SPD_CX - SPD_OUT - 6.0f)   // the throttle's bar, left of the dial (clear of its bezel)
#define THR_Y0     (SPD_CY - SPD_OUT + 4.0f)
#define THR_Y1     (SPD_CY + SPD_OUT - 1.0f)

static Gfx sRibGfx[900];
static Vtx sRibVtx[420];
static s32 sRibOk;
static Gfx sAiGfx[260];
static Vtx sAiVtx[200];
static s32 sAiOk;
static f32 sHudA, sShownAlt, sShownVario;
static f32 sRibA = 1.0f;        // the ribbon's own fade (the cockpit, the meter up)
static f32 sRibDy;              // the ribbon moved down under the power meter (hud.c gE64PowerMeterBottom), eased
static f32 sRibDx;              // ... the cockpit: moved right, beside the meter (no room under it: the head-up glass)
#define RIB_SIDE_DX 70.0f       // (centre 230, a narrower window: clear of the meter's box (x 113-167), in the safe area)
#define RIB_SIDE_HALF 30.0f

static void ribbon_still(void) {
    static const struct HudStyle sTick = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A1430E0, 0, 0, 0, 0.2f, 0 };
    static const struct HudStyle sCard = { 0xFFE680FF, 0xFFC840FF, 0x0A1430F0, 0, 0, 0, 0.3f, 0 };
    s32 a;
    char buf[4];

    for (a = -60; a <= 420; a += 10) {
        f32 x = RIB_X + a * RIB_PX;
        s32 major = (a % 30) == 0;
        hud_line(x, RIB_Y - (major ? 3.2f : 1.8f), x, RIB_Y + 0.4f, major ? 0.9f : 0.6f, major ? 0xFFFFFFF0 : 0xE0ECFFC0,
                 major ? 0xFFFFFFF0 : 0xE0ECFFC0);
        if (major) {
            s32 h = ((a % 360) + 360) % 360;
            if (h % 90 == 0) {
                buf[0] = "NESW"[h / 90], buf[1] = '\0';
                hud_text(F_SMALL, x, RIB_Y - 9.8f, 5.4f, HUD_CENTER, buf, &sCard);
            } else {
                hud_itoa(buf, h / 10);
                hud_text(E64F_NUM, x, RIB_Y - 9.2f, 4.8f, HUD_CENTER, buf, &sTick);   // (4.8: legible at 320 x 240)
            }
        }
    }
    hud_line(RIB_X - RIB_HALF, RIB_Y + 0.8f, RIB_X + RIB_HALF, RIB_Y + 0.8f, 0.6f, 0xFFFFFF00, 0xFFFFFF00);
}

static void ai_still(void) {
    s32 a;
    hud_arc_rad(AI_X + 0.5f, AI_Y + 0.9f, AI_R, AI_R + 2.4f, 0, 0x10000, 32, 0x00000060, 0x00000000);
    hud_ring_lit(AI_X, AI_Y, AI_R, AI_R + 1.2f, 32, 0xD8E2F2FF, 0x2A3244FF);
    // the bank scale over the top: 0, 30, 60 degrees either way
    for (a = -2; a <= 2; a++) {
        s16 ang = (s16) (0x4000 + a * 0x1555);
        f32 c = coss(ang), s = sins(ang);
        hud_line(AI_X + c * (AI_R - 2.2f), AI_Y - s * (AI_R - 2.2f), AI_X + c * (AI_R - 0.4f), AI_Y - s * (AI_R - 0.4f),
                 a == 0 ? 0.8f : 0.6f, 0xFFFFFFD0, 0xFFFFFFD0);
    }
    // the plane's symbol: yellow wings and a dot
    hud_line(AI_X - 6.8f, AI_Y, AI_X - 2.6f, AI_Y, 1.4f, 0x201000E0, 0x201000E0);
    hud_line(AI_X + 2.6f, AI_Y, AI_X + 6.8f, AI_Y, 1.4f, 0x201000E0, 0x201000E0);
    hud_line(AI_X - 6.8f, AI_Y - 0.25f, AI_X - 2.6f, AI_Y - 0.25f, 0.85f, 0xFFD840FF, 0xFFD840FF);
    hud_line(AI_X + 2.6f, AI_Y - 0.25f, AI_X + 6.8f, AI_Y - 0.25f, 0.85f, 0xFFD840FF, 0xFFD840FF);
    hud_disc(AI_X, AI_Y, 0.9f, 0.9f, 0xFFD840FF, 0xFFB020FF);
    // the throttle's track
    hud_rect(THR_X - 2.0f, THR_Y0 - 0.5f, THR_X + 2.0f, THR_Y1 + 0.5f, 0x0A0E18A0, 0x0A0E18A0);
    hud_rect(THR_X - 1.4f, THR_Y0, THR_X + 1.4f, THR_Y1, 0x2A3550E0, 0x1A2238E0);
}

/* the ball's sky and ground: the circle cut by the horizon (pitch moves it, bank turns it) */
static void ai_ball(f32 AX, f32 AY, f32 AR) {
    struct E64Plane *p = &gE64Plane;
    f32 bank = bank_of() * (1.0f / 0x8000) * 3.14159f, nx = -sinf(bank), ny = -cosf(bank);
    f32 off = CLAMP(climb_of() * (360.0f / 65536.0f) * (AR / 40.0f), -AR * 0.95f, AR * 0.95f);
    f32 lx = AX - nx * off, ly = AY - ny * off;     // a point on the horizon (pitch up: it moves down)
    f32 px[24], py[24], qx[24], qy[24], sx = 0, sy = 0, gx = 0, gy = 0;
    s32 n = 20, k, ns = 0, ng = 0;
    f32 prevD = 0.0f;

    for (k = 0; k <= n; k++) {
        s16 a = (s16) (k * 0x10000 / n);
        f32 x = AX + coss(a) * (AR - 0.6f), y = AY - sins(a) * (AR - 0.6f);
        f32 dd = (x - lx) * nx + (y - ly) * ny;
        if (k > 0 && (dd > 0.0f) != (prevD > 0.0f)) {
            // the horizon crosses this edge: its point goes into both
            f32 t = prevD / (prevD - dd), ex = px[0], ey = py[0];
            s16 a0 = (s16) ((k - 1) * 0x10000 / n);
            f32 x0 = AX + coss(a0) * (AR - 0.6f), y0 = AY - sins(a0) * (AR - 0.6f);
            ex = x0 + (x - x0) * t, ey = y0 + (y - y0) * t;
            if (ns < 23) { px[ns] = ex, py[ns] = ey, ns++; }
            if (ng < 23) { qx[ng] = ex, qy[ng] = ey, ng++; }
        }
        if (k < n) {
            if (dd > 0.0f) {
                if (ns < 23) { px[ns] = x, py[ns] = y, ns++; }
            } else if (ng < 23) {
                qx[ng] = x, qy[ng] = y, ng++;
            }
        }
        prevD = dd;
    }
    {
        u32 skyRim[24], gndRim[24];
        for (k = 0; k < ns; k++) {
            sx += px[k] / ns, sy += py[k] / ns;
            skyRim[k] = hud_mix(0x5AA8F0E8, 0x2C64C8E8, CLAMP((py[k] - (AY - AR)) / (2 * AR), 0.0f, 1.0f));
        }
        for (k = 0; k < ng; k++) {
            gx += qx[k] / ng, gy += qy[k] / ng;
            gndRim[k] = 0x6A4A2AE8;
        }
        if (ns >= 3) {
            for (k = 0; k < ns; k++) {
                s32 k2 = (k + 1) % ns;
                hud_quad(sx, sy, px[k], py[k], px[k2], py[k2], sx, sy, 0x4A90E0E8, skyRim[k], skyRim[k2], 0x4A90E0E8);
            }
        }
        if (ng >= 3) {
            for (k = 0; k < ng; k++) {
                s32 k2 = (k + 1) % ng;
                hud_quad(gx, gy, qx[k], qy[k], qx[k2], qy[k2], gx, gy, 0x8A6A40E8, gndRim[k], gndRim[k2], 0x8A6A40E8);
            }
        }
    }
    // the horizon line and two pitch marks (10 degrees up and down), turned with the bank
    {
        f32 tx = -ny, ty = nx, w;
        hud_line(lx - tx * (AR - 1.0f), ly - ty * (AR - 1.0f), lx + tx * (AR - 1.0f), ly + ty * (AR - 1.0f), 0.75f,
                 0xFFFFFFE0, 0xFFFFFFE0);
        for (k = -1; k <= 1; k += 2) {
            f32 mx = lx + nx * k * (AR / 4.0f), my = ly + ny * k * (AR / 4.0f);
            if ((mx - AX) * (mx - AX) + (my - AY) * (my - AY) > (AR - 2.0f) * (AR - 2.0f)) {
                continue;
            }
            w = 2.8f;
            hud_line(mx - tx * w, my - ty * w, mx + tx * w, my + ty * w, 0.5f, 0xFFFFFFB0, 0xFFFFFFB0);
        }
    }
    (void) p;
}

static void ai_live(void) {
    ai_ball(AI_X, AI_Y, AI_R);
}

/* ------------------------------------------------------------------------------------ the cockpit's dashboard */

/* In the cockpit view the lower screen is the instrument panel, drawn as a picture over the world (it moves with the
   camera, so it is still on screen; the panel's still part is recorded once a level): a grey coaming over a dark
   panel, four round instruments in chrome bezels (airspeed, attitude, altimeter, climb), the throttle lever, the
   centre stick leaning with the stick. Over it the head-up display (a green pitch ladder and flight path marker on
   the combiner glass) and the jet's nose with its anti-glare panel. The
   generic flight HUD's dial, ball and figures stand down meanwhile (the compass ribbon and the prompts stay). */
#define DASH_Y   177.0f         // the coaming's top at the middle (it falls away to the sides)
#define DG_Y     205.0f         // the instruments' centres
#define DG_R     15.0f
#define DASH_CX  171.0f         // the stick's boot (the radar takes the panel's left end)
#define THL_X    284.0f         // the throttle's slot
#define THL_Y0   192.0f
#define THL_Y1   222.0f
static const f32 sDashX[4] = { 133.0f, 171.0f, 209.0f, 247.0f };   // airspeed, attitude, altimeter, climb (clear of the radar)
static Gfx sDashGfx[2600];      // (the still panel recorded once: too small and it is built again every frame, ~15 ms of
static Vtx sDashVtx[2600];      //  CPU in ares -- bug A-007; gE64PlaneDashRec has the size it took)
static s32 sDashOk;
s32 gE64PlaneDashRec;           // (tests) the panel's recording: its display list commands (0: did not fit)
static f32 sDashKmhMax;

static f32 dash_top(f32 x) {
    f32 u = (x - 160.0f) / 160.0f;
    return DASH_Y + 13.0f * u * u;
}

static s32 cockpit_on(void) {
    return gE64Plane.view && gE64Plane.mstate == MS_FLY && !sLookBack && gMarioState->action == ACT_E64_DRIVE;
}

/* a dial's angle (SM64 units, 0 right, counter-clockwise) for 0..1 over its 270-degree scale (0 lower left) */
static s16 dial_a(f32 t) {
    return (s16) ((225.0f - 270.0f * CLAMP(t, -0.02f, 1.02f)) * (65536.0f / 360.0f));
}

static void dial_tick(f32 cx, f32 cy, s16 a, f32 r0, f32 r1, f32 w, u32 c) {
    f32 co = coss(a), si = sins(a);
    hud_line(cx + co * r0, cy - si * r0, cx + co * r1, cy - si * r1, w, c, c);
}

/* a needle: tapered, white with a red tip, its shadow under it, a hub */
static void needle(f32 cx, f32 cy, s16 a, f32 r, f32 w, u32 c) {
    f32 dx = coss(a), dy = -sins(a), nx = -dy, ny = dx, k;
    for (k = 1.0f; k >= 0.0f; k -= 1.0f) {
        f32 ox = k * 0.7f, oy = k * 1.1f;
        u32 cc = k > 0.0f ? 0x00000070 : c, ct = k > 0.0f ? 0x00000070 : 0xFF5030FF;
        hud_quad(cx - dx * 3.0f - nx * w + ox, cy - dy * 3.0f - ny * w + oy, cx + dx * r - nx * 0.25f + ox,
                 cy + dy * r - ny * 0.25f + oy, cx + dx * r + nx * 0.25f + ox, cy + dy * r + ny * 0.25f + oy,
                 cx - dx * 3.0f + nx * w + ox, cy - dy * 3.0f + ny * w + oy, cc, ct, ct, cc);
    }
    hud_disc(cx, cy, 1.6f, 1.6f, 0x9AA0ACFF, 0x30343CFF);
}

/* the still part: the panel, the coaming, the bezels and faces, the scales and their figures, the throttle's slot */
static void dash_still(void) {
    s32 i, j;
    f32 x;

    // the panel: dark, a little lighter at the top; under it a shadow line; the grey coaming over its edge
    for (x = 0.0f; x < 320.0f; x += 20.0f) {
        f32 y0 = dash_top(x), y1 = dash_top(x + 20.0f);
        hud_quad(x, y0 + 3.0f, x + 20.0f, y1 + 3.0f, x + 20.0f, 240.0f, x, 240.0f, 0x30333CFF, 0x30333CFF, 0x121318FF,
                 0x121318FF);
        hud_quad(x, y0 - 1.5f, x + 20.0f, y1 - 1.5f, x + 20.0f, y1 + 3.5f, x, y0 + 3.5f, 0x5A6068FF, 0x5A6068FF,
                 0x24282EFF, 0x24282EFF);
        hud_quad(x, y0 + 3.5f, x + 20.0f, y1 + 3.5f, x + 20.0f, y1 + 5.5f, x, y0 + 5.5f, 0x00000090, 0x00000090,
                 0x00000000, 0x00000000);
    }
    // the instruments: a shadow, a chrome bezel lit from the top left, a black face
    for (i = 0; i < 4; i++) {
        f32 cx = sDashX[i];
        hud_arc_rad(cx + 0.8f, DG_Y + 1.4f, DG_R, DG_R + 3.0f, 0, 0x10000, 24, 0x00000080, 0x00000000);
        hud_ring_lit(cx, DG_Y, DG_R - 2.0f, DG_R, 24, 0xF2F4F8FF, 0x40444EFF);
        hud_ring_lit(cx, DG_Y, DG_R - 2.6f, DG_R - 2.0f, 24, 0x1A1C22FF, 0x9098A4FF);
        if (i != 1) {
            hud_disc(cx, DG_Y, DG_R - 2.6f, DG_R - 2.6f, 0x2C3038FF, 0x0E1014FF);
        }
        // the screws
        for (j = 0; j < 4; j++) {
            s16 a = (s16) (0x2000 + j * 0x4000);
            hud_disc(cx + coss(a) * (DG_R + 2.6f), DG_Y - sins(a) * (DG_R + 2.6f), 0.9f, 0.9f, 0x8A909CFF, 0x2A2E36FF);
        }
    }
    // airspeed: 0 .. the dial's top; green from the stall to the level speed, yellow to the dive limit, a red line
    {
        f32 cx = sDashX[0], kv = 30.0f * 3.6f * sMpu * sScale, top = sDashKmhMax;
        s16 aS = dial_a(V_STALL * kv / top), aL = dial_a(V_LEVEL * kv / top), aN = dial_a(V_NE * kv / top);
        hud_arc(cx, DG_Y, DG_R - 5.0f, DG_R - 3.6f, aL, aS, 10, 0x30D060FF, 0x30D060FF);
        hud_arc(cx, DG_Y, DG_R - 5.0f, DG_R - 3.6f, aN, aL, 6, 0xF0C020FF, 0xF0C020FF);
        dial_tick(cx, DG_Y, aN, DG_R - 6.0f, DG_R - 3.0f, 1.0f, 0xFF3020FF);
        for (j = 0; j <= 10; j++) {
            s16 a = dial_a(j / 10.0f);
            dial_tick(cx, DG_Y, a, (j & 1) ? DG_R - 4.4f : DG_R - 6.2f, DG_R - 3.0f, (j & 1) ? 0.5f : 0.8f, 0xF0F0F0FF);
        }
    }
    // altimeter: 0 .. 9 round the dial (hundreds of metres: the long needle; the short one: thousands)
    {
        f32 cx = sDashX[2];
        for (j = 0; j < 50; j++) {
            s16 a = (s16) (0x4000 - j * 0x10000 / 50);
            if (j % 5 == 0) {
                dial_tick(cx, DG_Y, a, DG_R - 5.4f, DG_R - 3.0f, 0.8f, 0xF0F0F0FF);
            } else if (j & 1) {
                dial_tick(cx, DG_Y, a, DG_R - 4.0f, DG_R - 3.0f, 0.4f, 0xC0C4CCFF);
            }
        }
    }
    // climb: 0 at nine o'clock, up clockwise, down anticlockwise, 10 m/s either way
    {
        f32 cx = sDashX[3];
        for (j = -10; j <= 10; j++) {
            s16 a = (s16) (0x8000 - j * (0x7800 / 10));
            if (j % 5 == 0) {
                dial_tick(cx, DG_Y, a, DG_R - 6.0f, DG_R - 3.0f, 0.8f, 0xF0F0F0FF);
            } else {
                dial_tick(cx, DG_Y, a, DG_R - 4.2f, DG_R - 3.0f, 0.4f, 0xC0C4CCFF);
            }
        }
    }
    // the climb's halves: green up, amber down (thin arcs inside the scale)
    hud_arc(sDashX[3], DG_Y, DG_R - 4.6f, DG_R - 3.8f, 0x0800, 0x8000, 12, 0x40D080FF, 0x40D080FF);
    hud_arc(sDashX[3], DG_Y, DG_R - 4.6f, DG_R - 3.8f, -0x8000, -0x0800, 12, 0xF09040FF, 0xF09040FF);
    // the throttle's slot
    hud_rect(THL_X - 3.0f, THL_Y0 - 1.0f, THL_X + 3.0f, THL_Y1 + 1.0f, 0x5A5E68FF, 0x2A2C34FF);
    hud_rect(THL_X - 1.4f, THL_Y0, THL_X + 1.4f, THL_Y1, 0x050608FF, 0x101216FF);
}

/* the centre stick: a boot out of the floor, the stick leaning with the stick input, the grip with its buttons */
static void dash_stick(void) {
    f32 bx = DASH_CX, by = 240.0f, tx = bx + sRollIn * 9.0f, ty = 214.0f + sPitchIn * 4.0f;
    hud_disc(bx, by - 1.0f, 12.0f, 5.0f, 0x2A2C32FF, 0x101216FF);
    hud_quad(bx - 3.0f, by, bx + 3.0f, by, tx + 2.0f, ty + 6.0f, tx - 2.0f, ty + 6.0f, 0x3A3E46FF, 0x22242AFF,
             0x5A5E68FF, 0x6A6E78FF);
    // the grip (rubber), the trigger guard, the red button on its top
    hud_quad(tx - 4.5f, ty + 7.0f, tx + 4.5f, ty + 7.0f, tx + 3.5f, ty - 8.0f, tx - 3.5f, ty - 8.0f, 0x14151AFF, 0x34363EFF,
             0x44464EFF, 0x18191EFF);
    hud_disc(tx, ty - 8.0f, 3.6f, 2.2f, 0x34363EFF, 0x14151AFF);
    hud_disc(tx + 0.8f, ty - 9.0f, 1.3f, 1.0f, 0xF04A4CFF, 0x9A1418FF);
    hud_quad(tx + 3.5f, ty - 2.0f, tx + 6.0f, ty - 1.0f, tx + 5.5f, ty + 3.0f, tx + 3.5f, ty + 2.0f, 0x50525AFF, 0x50525AFF,
             0x24262CFF, 0x24262CFF);
}

/* the live part: the needles, the ball, the lever, the stick */
static void dash_live(void) {
    struct E64Plane *p = &gE64Plane;
    f32 alt = MAX(0.0f, sShownAlt), vs = sShownVario * 30.0f * sMpu;
    s16 a;
    s32 i;

    needle(sDashX[0], DG_Y, dial_a(p->kmh / sDashKmhMax), DG_R - 3.4f, 1.0f, 0xF4F4F4FF);
    ai_ball(sDashX[1], DG_Y, DG_R - 2.6f);
    for (i = -2; i <= 2; i++) {      // (the bank scale over it)
        dial_tick(sDashX[1], DG_Y, (s16) (0x4000 + i * 0x1555), DG_R - 5.0f, DG_R - 2.8f, i == 0 ? 1.0f : 0.6f, 0xFFFFFFE0);
    }
    hud_line(sDashX[1] - 7.0f, DG_Y + 0.5f, sDashX[1] - 2.5f, DG_Y + 0.5f, 1.3f, 0xFFD840FF, 0xFFD840FF);
    hud_line(sDashX[1] + 2.5f, DG_Y + 0.5f, sDashX[1] + 7.0f, DG_Y + 0.5f, 1.3f, 0xFFD840FF, 0xFFD840FF);
    hud_disc(sDashX[1], DG_Y + 0.5f, 1.0f, 1.0f, 0xFFD840FF, 0xFFB020FF);
    a = (s16) (0x4000 - (s32) (alt * (65536.0f / 1000.0f)));
    needle(sDashX[2], DG_Y, (s16) (0x4000 - (s32) (alt * (65536.0f / 10000.0f))), DG_R - 8.0f, 1.4f, 0xE0E4ECFF);
    needle(sDashX[2], DG_Y, a, DG_R - 3.4f, 0.9f, 0xF4F4F4FF);
    needle(sDashX[3], DG_Y, (s16) (0x8000 - (s32) (CLAMP(vs, -10.5f, 10.5f) * (0x7800 / 10))), DG_R - 3.4f, 1.0f,
           0xF4F4F4FF);
    // the throttle's knob
    {
        f32 y = THL_Y1 - (THL_Y1 - THL_Y0) * CLAMP(p->throttle, 0.0f, 1.0f);
        hud_rect(THL_X - 1.0f, y, THL_X + 1.0f, THL_Y1, 0x40EC96FF, 0x20784CFF);
        hud_disc(THL_X + 0.4f, y + 0.6f, 4.2f, 3.4f, 0x00000070, 0x00000000);
        hud_disc(THL_X, y, 3.8f, 3.0f, 0x404248FF, 0x0C0C10FF);
        hud_disc(THL_X - 0.8f, y - 0.8f, 1.4f, 1.0f, 0x9A9EA8FF, 0x404248FF);
    }
    dash_stick();
}

/* the head-up display over the coaming: a faint green glass on two posts, a boresight cross, the horizon and a
   pitch ladder rolling with the jet, the flight path marker where the jet is going (by the climb) */
#define HUD_CX  160.0f
#define HUD_CY  97.6f          // the boresight: the nose's direction (the view looks 5.8 degrees under it)
#define HUD_W   40.0f
#define HUD_H   32.0f
#define HUD_K   3.87f          // pixels a degree (the cockpit's FOV 62: 120 pixels for 31 degrees): conformal
static void dash_hud(void) {
    struct E64Plane *p = &gE64Plane;
    f32 r = -p->roll * (3.14159265f / 32768.0f), co = cosf(r), si = sinf(r);
    f32 pitchDeg = climb_of() * (180.0f / 32768.0f), k = HUD_K;
    f32 fpm = (p->speed > 1.0f ? sVy / p->speed : 0.0f) * 57.3f;   // the path's climb (degrees)
    s32 j;
    const u32 G = 0x60FF80E0, G2 = 0x60FF8090;

    // the combiner glass and its posts
    hud_quad(HUD_CX - HUD_W, HUD_CY - HUD_H, HUD_CX + HUD_W, HUD_CY - HUD_H, HUD_CX + HUD_W + 1.0f, HUD_CY + HUD_H,
             HUD_CX - HUD_W - 1.0f, HUD_CY + HUD_H, 0x40FF8010, 0x40FF8010, 0x40FF8020, 0x40FF8020);
    hud_line(HUD_CX - HUD_W - 4.0f, DASH_Y, HUD_CX - HUD_W - 1.0f, HUD_CY + HUD_H, 1.4f, 0x30343CFF, 0x50545CFF);
    hud_line(HUD_CX + HUD_W + 4.0f, DASH_Y, HUD_CX + HUD_W + 1.0f, HUD_CY + HUD_H, 1.4f, 0x30343CFF, 0x50545CFF);
    hud_line(HUD_CX - HUD_W, HUD_CY - HUD_H, HUD_CX + HUD_W, HUD_CY - HUD_H, 0.6f, 0x40FF8030, 0x40FF8030);
    // the horizon and the ladder (every 10 degrees), clipped to the glass by their offset
    for (j = -3; j <= 3; j++) {
        f32 off = (pitchDeg - j * 10.0f) * k, hw = j == 0 ? 34.0f : 12.0f, gap = j == 0 ? 6.0f : 4.0f;
        f32 cx = HUD_CX - si * off, cy = HUD_CY + co * off;
        if (ABS(off) > HUD_H - 4.0f) {
            continue;
        }
        hud_line(cx - co * hw, cy - si * hw, cx - co * gap, cy - si * gap, 0.8f, j < 0 ? G2 : G, j < 0 ? G2 : G);
        hud_line(cx + co * gap, cy + si * gap, cx + co * hw, cy + si * hw, 0.8f, j < 0 ? G2 : G, j < 0 ? G2 : G);
    }
    // the boresight (the nose): a small W
    hud_line(HUD_CX - 7.0f, HUD_CY - 1.0f, HUD_CX - 3.0f, HUD_CY + 2.0f, 0.8f, G, G);
    hud_line(HUD_CX - 3.0f, HUD_CY + 2.0f, HUD_CX, HUD_CY - 0.5f, 0.8f, G, G);
    hud_line(HUD_CX, HUD_CY - 0.5f, HUD_CX + 3.0f, HUD_CY + 2.0f, 0.8f, G, G);
    hud_line(HUD_CX + 3.0f, HUD_CY + 2.0f, HUD_CX + 7.0f, HUD_CY - 1.0f, 0.8f, G, G);
    // the flight path marker: a ring with wings and a fin, where the path points (relative to the nose)
    {
        f32 fy = HUD_CY + CLAMP((pitchDeg - fpm) * k, -HUD_H + 6.0f, HUD_H - 6.0f);
        hud_arc_rad(HUD_CX, fy, 2.6f, 3.4f, 0, 0x10000, 12, G, G);
        hud_line(HUD_CX - 9.0f, fy, HUD_CX - 3.4f, fy, 0.8f, G, G);
        hud_line(HUD_CX + 3.4f, fy, HUD_CX + 9.0f, fy, 0.8f, G, G);
        hud_line(HUD_CX, fy - 3.4f, HUD_CX, fy - 6.5f, 0.8f, G, G);
    }
}

static void dash_draw(void) {
    // (the boxes, tests/base/test_hud.py: the panel is the background; its instruments and the lever are not)
    hud_box_add(HB_GAUGES, sDashX[0] - DG_R - 4.0f, DG_Y - DG_R - 4.0f, sDashX[3] + DG_R + 4.0f, DG_Y + DG_R + 4.0f);
    hud_box_add(HB_THROTTLE, THL_X - 5.0f, THL_Y0 - 5.0f, THL_X + 5.0f, THL_Y1 + 2.0f);
    hud_box_add(HB_GLASS, HUD_CX - HUD_W - 5.0f, HUD_CY - HUD_H, HUD_CX + HUD_W + 5.0f, HUD_CY + HUD_H);
    dash_hud();
    if (sDashOk) {
        hud_rec_play(sDashGfx);
    } else {
        Gfx *g0;
        hud_rec_begin(sDashVtx, ARRAY_COUNT(sDashVtx));
        g0 = gDisplayListHead;
        dash_still();
        sDashOk = hud_rec_end(sDashGfx, ARRAY_COUNT(sDashGfx));
        gE64PlaneDashRec = sDashOk ? (s32) (gDisplayListHead - g0) : 0;
    }
    dash_live();
}

static void plane_hud_draw(f32 e) {
    // (the Shoggoth hack's TITLE look: white to E8ECF8, a 0A1430 outline, a soft shadow; e64_hud.c gHudTitle)
    static const struct HudStyle sUnit = { 0xC8D2E8FF, 0xB4C0DCFF, 0x0A1430E0, 0x00000050, 0.5f, 0.6f, 0.3f, 0 };
    static const struct HudStyle sHdg = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A1430F0, 0x00000060, 0.6f, 0.8f, 0.3f, 0 };
    static const struct HudStyle sStall = { 0xFF6050FF, 0xE02020FF, 0x300406F0, 0x00000060, 0.8f, 1.0f, 0.5f, 0 };
    struct E64Plane *p = &gE64Plane;
    f32 hdg = 180.0f - (u16) atan2s(p->dir[2], p->dir[0]) * (360.0f / 65536.0f), alt;
    char buf[12];
    Mtx *mtx;
    s32 ck = cockpit_on();
    f32 ry, rx, rh;

    while (hdg < 0.0f) {
        hdg += 360.0f;
    }
    while (hdg >= 360.0f) {
        hdg -= 360.0f;
    }
    hud_xform(0, 0, 1.0f, e);
    // ---- the compass ribbon: recorded once, slid under a scissor by the heading; under the power meter when it shows
    // (the cockpit: the head-up glass is right under it, no room: it moves right, beside the meter -- health does not
    // refill in the jet, so a pilot hurt before boarding would have no heading the whole flight: bug A-012)
    {
        // (the chase view: 4 px lower, air under the coin counter; the cockpit: as high as it goes, over the glass)
        f32 base = ck ? 0.0f : RIB_CHASE_DY;
        f32 want = base + (gE64PowerMeterBottom > 0 && !ck ? MAX(0.0f, gE64PowerMeterBottom + 3.0f - (RIB_Y + base - RIB_UP)) : 0.0f);
        sRibDy = want > sRibDy || ck ? want : sRibDy + CLAMP(want - sRibDy, -3.0f, 0.0f); // (out of the way at once, back slowly)
        want = gE64PowerMeterBottom > 0 && ck ? RIB_SIDE_DX : 0.0f;
        sRibDx = want > sRibDx ? want : sRibDx + CLAMP(want - sRibDx, -4.0f, 0.0f);    // (aside at once, back slowly)
        sRibA = MIN(1.0f, sRibA + 0.2f);
    }
    ry = RIB_Y + sRibDy;
    rx = RIB_X + sRibDx;
    rh = RIB_HALF + (RIB_SIDE_HALF - RIB_HALF) * (sRibDx / RIB_SIDE_DX);
    if (sRibA <= 0.0f) {
        goto ribbon_done;
    }
    hud_xform(0, 0, 1.0f, e * sRibA);
    hud_box_add(HB_RIBBON, rx - rh, ry - RIB_UP, rx + rh, ry + RIB_DOWN);
    hud_flush();
    gDPPipeSync(gDisplayListHead++);
    gDPSetScissor(gDisplayListHead++, G_SC_NON_INTERLACE, (s32) (rx - rh), (s32) (ry - RIB_UP),
                  (s32) (rx + rh), (s32) (ry + 2.0f));
    mtx = alloc_display_list(sizeof(Mtx));
    if (mtx != NULL) {
        guTranslate(mtx, (sRibDx - hdg * RIB_PX) * 4.0f, -sRibDy * 4.0f, 0.0f);
        gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(mtx), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
        if (sRibOk) {
            hud_rec_play(sRibGfx);
        } else {
            hud_rec_begin(sRibVtx, ARRAY_COUNT(sRibVtx));
            ribbon_still();
            sRibOk = hud_rec_end(sRibGfx, ARRAY_COUNT(sRibGfx));
        }
        hud_flush();
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
    }
    gDPPipeSync(gDisplayListHead++);
    gDPSetScissor(gDisplayListHead++, G_SC_NON_INTERLACE, 0, BORDER_HEIGHT, SCREEN_WIDTH, SCREEN_HEIGHT - BORDER_HEIGHT);
    // the caret and the heading's figures under it
    hud_quad(rx - 2.4f, ry + 4.4f, rx, ry + 0.9f, rx + 2.4f, ry + 4.4f, rx, ry + 4.4f,
             0xFFD840FF, 0xFFE890FF, 0xFFD840FF, 0xFFD840FF);
    hud_itoa(buf, ((s32) (hdg + 0.5f)) % 360);
    if (buf[1] == '\0') {
        buf[3] = '\0', buf[2] = buf[0], buf[1] = '0', buf[0] = '0';
    } else if (buf[2] == '\0') {
        buf[3] = '\0', buf[2] = buf[1], buf[1] = buf[0], buf[0] = '0';
    }
    hud_text(E64F_NUM, rx + 0.3f, ry + 5.0f, 6.0f, HUD_CENTER, buf, &sHdg);
    hud_xform(0, 0, 1.0f, e);
ribbon_done:
    // ---- the attitude ball (and the throttle's track): recorded rim, live sky and ground (the cockpit: its panel)
    if (!ck) {
        hud_box_add(HB_ATTITUDE, AI_X - AI_R - 1.2f, AI_Y - AI_R - 1.2f, AI_X + AI_R + 2.9f, AI_Y + AI_R + 3.3f);
        ai_live();
        if (sAiOk) {
            hud_rec_play(sAiGfx);
        } else {
            hud_rec_begin(sAiVtx, ARRAY_COUNT(sAiVtx));
            ai_still();
            sAiOk = hud_rec_end(sAiGfx, ARRAY_COUNT(sAiGfx));
        }
        // ---- the throttle: a lit bar, green to amber
        hud_box_add(HB_THROTTLE, THR_X - 2.4f, THR_Y0 - 0.8f, THR_X + 2.4f, THR_Y1 + 0.8f);
        {
            f32 t = CLAMP(p->throttle, 0.0f, 1.0f), y = THR_Y1 - (THR_Y1 - THR_Y0) * t;
            u32 top = hud_mix(0x40EC96FF, 0xFFB030FF, t);
            if (t > 0.01f) {
                hud_rect(THR_X - 1.4f, y, THR_X + 1.4f, THR_Y1, top, 0x40EC96FF);
                hud_rect(THR_X - 2.4f, y - 0.6f, THR_X + 2.4f, y + 0.6f, 0xFFFFFFFF, 0xDCE6F4FF);
            }
        }
    }
    // ---- the altitude (metres over the start's ground) and the climb
    alt = p->pstate == PS_GROUND ? 0.0f : MAX(0.0f, (p->pos[1] - sHomeY) * sMpu);
    sShownAlt += (alt - sShownAlt) * 0.35f;
    sShownVario += (sVy - sShownVario) * 0.2f;
    p->altM = sShownAlt;
    hud_itoa(buf, (s32) (sShownAlt + (sShownAlt < 0.0f ? -0.5f : 0.5f)));
    if (!ck) {
        // (the number and "m" only: no climb/sink arrow beside it, Dec 2026)
        hud_box_begin(HB_ALT);
        // (TITLE at the counters' size, its cell centred on the ball; the unit after it, on its baseline)
        hud_title_text(buf, AI_X - AI_R - 5.5f - hud_title_width(buf, HUD_GLYPH) - 5.4f, AI_Y - HUD_GLYPH * 0.5f,
                       HUD_GLYPH, NULL);
        hud_text(F_SMALL, AI_X - AI_R - 5.5f - 4.4f, AI_Y + 0.1f, 4.2f, HUD_LEFT, "m", &sUnit);   // (4.2: legible at 320 x 240)
        hud_box_end();
    }
    // ---- the stall warning: a red word that pulses
    if (p->stall && (gGlobalTimer & 4)) {
        hud_box_begin(HB_STALL);
        hud_text(F_UI, 160.0f, 146.0f, 8.0f, HUD_CENTER, "STALL", &sStall);
        hud_box_end();
    }
    hud_xform(0, 0, 1.0f, 1.0f);
}

s32 e64_plane_hud(void) {
    struct E64Plane *p = &gE64Plane;
    struct E64DriveHud d;
    s32 flying = (p->mstate == MS_FLY || p->mstate == MS_BOARD) && gMarioState->action == ACT_E64_DRIVE;

    if (p->mstate == MS_BOOM) {
        sHudA = 0.0f;           // (the crash's cinematic: no instruments, no prompts -- e64_plane_cinematic)
        return TRUE;
    }
    bzero(&d, sizeof(d));
    d.promptFont = F_UI;
    if (!flying && sBoardTimer && p->mstate == MS_NONE) {
        d.prompt = 'B', d.promptLabel = "Get in";
        p->hudFrames++;
    } else if (!flying && sNoRoom > 0 && p->mstate == MS_NONE) {
        d.prompt = 'L', d.promptLabel = "No room here";    // (the call found no place the jet fits)
    }
    sHudA += CLAMP((flying ? 1.0f : 0.0f) - sHudA, -1.0f / 8.0f, 1.0f / 10.0f);
    if (!flying && sHudA <= 0.0f) {
        if (d.prompt == 0) {
            return FALSE;       // the car's HUD (its own prompts)
        }
        e64_hud_drive(&d);
        return TRUE;
    }
    if (flying) {
        p->kmh = p->speed * 30.0f * 3.6f * sMpu;
        d.driving = TRUE;
        d.kmh = p->kmh;
        d.dialKmh = 300.0f;
        d.topKmh = V_LEVEL * sScale * 30.0f * 3.6f * sMpu;
        d.rev = p->throttle;
        d.plane = TRUE;
        d.braking = p->pstate == PS_GROUND && (gMarioState->controller->buttonDown & B_BUTTON);
        if (sPromptTimer > 0 && sPrompt != NULL) {
            d.prompt = sPromptKey, d.promptLabel = sPrompt;
        } else if (sThrottleHint > 0) {
            d.prompt = 'A', d.promptLabel = "Throttle";
        } else if (p->pstate == PS_GROUND && p->speed < 6.0f && p->mstate == MS_FLY) {
            d.prompt = 'Z', d.promptLabel = "Get out";
        } else if (p->pstate == PS_AIR && sZHeld > 0) {
            d.prompt = 'Z', d.promptLabel = "Bail out";
        }
        p->hudFrames++;
    }
    if (flying && cockpit_on()) {
        d.promptY = DASH_Y - 21.0f;     // (over the coaming, not on the instruments)
        d.cockpit = TRUE;
        // the cockpit: the panel under everything else (the dial makes way for its instruments)
        u32 t0 = osGetCount();
        d.driving = FALSE;
        hud_begin();
        hud_box_begin(HB_DASH);
        dash_draw();
        hud_box_end();
        hud_end();
        gE64PlaneDashTicks = osGetCount() - t0;
    }
    e64_hud_drive(&d);
    if (sHudA > 0.0f && !(gE64PlaneOff & 2)) {
        u32 t0 = osGetCount();
        hud_begin();
        plane_hud_draw(sHudA * sHudA * (3.0f - 2.0f * sHudA));
        hud_end();
        gE64PlaneHudTicks = osGetCount() - t0;
    }
    return TRUE;
}

/* the crash's cinematic runs (from the impact until the respawn): the HUD keeps only the lives, coins and stars */
s32 e64_plane_cinematic(void) {
    return gE64Plane.mstate == MS_BOOM;
}

/* ------------------------------------------------------------------------------------ the level */

void e64_plane_level_init(void) {
    const struct E64Header *h = gE64.header;
    s32 i;
    f32 groundRef;

    bzero(&gE64Plane, sizeof(gE64Plane));
    e64_boom_reset();
    sFatal = FALSE;
    gE64Plane.assist = TRUE;
    gE64Plane.cap = V_NE;
    for (i = 0; i < MAX_PLANES; i++) {
        sPlanes[i] = NULL;
    }
    sSpotCount = 0;
    sCapK = 1.0f;
    sViewTarget = 0.0f;
    gE64View.h = 0.0f;
    sDashOk = FALSE;
    sRibOk = sAiOk = FALSE;
    hud_font_register(F_UI, &sPlaneFonts[0]);
    hud_font_register(F_SMALL, &sPlaneFonts[1]);
    if (h == NULL) {
        return;
    }
    sHomeY = sRefY = h->spawn[1];
    sTopY = groundRef = sHomeY;
    // the metres a unit (the map knows), and how far the view reaches (the fog): the ceiling's height
    sMpu = 0.01f;
    if (h->version >= 3 && h->map != 0) {
        const struct E64Map *mp = segmented_to_virtual((void *) h->map);
        if (mp->metersPerUnit > 0.001f && mp->metersPerUnit < 2.0f) {
            sMpu = mp->metersPerUnit;
        }
    }
    sScale = CLAMP(0.01f / sMpu, 0.35f, 1.0f);
    // the airspeed dial's top: past the dive limit, in fifties of km/h
    sDashKmhMax = 50.0f * (s32) (V_NE * sScale * 30.0f * 3.6f * sMpu * 1.2f / 50.0f + 1.0f);
    gE64Plane.cap = V_NE * sScale;

    // the parked planes' places (header 0x98)
    if (h->version >= 3) {
        u32 seg = *(const u32 *) ((const u8 *) h + E64_HEADER_PLANES);
        if (seg != 0 && (seg >> 24) == E64_BLOB_SEGMENT) {
            const struct E64Planes *pl = segmented_to_virtual((void *) seg);
            if (pl->version == 1 || pl->version == 2) {
                if (pl->version >= 2 && pl->topY > pl->groundY) {
                    sTopY = pl->topY, groundRef = pl->groundY;
                }
                for (i = 0; i < pl->count && sSpotCount < MAX_SPOTS; i++) {
                    sSpot[sSpotCount].x = pl->spot[i].x;
                    sSpot[sSpotCount].z = pl->spot[i].z;
                    sSpot[sSpotCount].y = pl->spot[i].y;
                    sSpot[sSpotCount].yaw = pl->spot[i].yaw;
                    sSpot[sSpotCount].run = pl->spot[i].run;
                    sSpot[sSpotCount].kind = pl->spot[i].kind;
                    sSpot[sSpotCount].obj = NULL;
                    sSpotCount++;
                }
            }
        }
    }
    gE64Plane.spots = sSpotCount;
    // the ceiling: half as high again as the tallest building over its ground, at least 150 m (and the view
    // reaches the ground from there: view_update)
    sMaxAgl = MIN(MAX(150.0f / sMpu, 1.5f * (sTopY - groundRef)), 45000.0f);
    gE64Plane.ceilY = MIN(CEIL_ABS, sHomeY + sMaxAgl);
}

void e64_plane_shift(f32 dx, f32 dz) {
    gE64Plane.pos[0] -= dx, gE64Plane.pos[2] -= dz;
    sSafe[0] -= dx, sSafe[2] -= dz;
    sEnter[0] -= dx, sEnter[2] -= dz;
    sCamPos[0] -= dx, sCamPos[2] -= dz;
    sCamFocus[0] -= dx, sCamFocus[2] -= dz;
    sFatalAt[0] -= dx, sFatalAt[2] -= dz;
    e64_boom_shift(dx, dz);
}

/* ------------------------------------------------------------------------------------ the view from high up */

struct E64View gE64View = { 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 100, 32000, 990, 1000, 1.0f };

#define VIEW_ZN      100.0f     // the level's own frustum (e64_level.c's GEO_CAMERA_FRUSTUM) ...
#define VIEW_ZF      32000.0f
#define VIEW_FAR_MAX 65000.0f   // ... and how far it may reach (a u16: rendering_graph_node.c)
#define VIEW_DF_MAX  56000.0f   // the fog's full distance at most (inside the far plane)

/* fog position (0..1000, gSPFogPosition) <-> eye depth, for a frustum's near / far */
static f32 fog_depth(s32 v, f32 zn, f32 zf) {
    f32 A = (zf + zn) / (zf - zn), B = 2.0f * zf * zn / (zf - zn), nd = (v - 500) / 500.0f;
    return A - nd > 1e-6f ? B / (A - nd) : zf;
}
static s32 fog_position(f32 d, f32 zn, f32 zf) {
    f32 A = (zf + zn) / (zf - zn), B = 2.0f * zf * zn / (zf - zn);
    return (s32) (500.0f * (A - B / MAX(d, zn + 1.0f) + 1.0f) + 0.5f);
}

/* once a frame (the frustum's func, before anything is drawn): the camera's height -> the fog, near and far.
   On the ground the fog is complete at df (about the draw window's reach R). High up, the window is seen from above:
   the fog starts only past its farthest point (sqrt(h^2 + (0.9 R)^2): the whole window in sight, clear) and is
   complete 1.6 x further (what lies beyond the window is the far layer's, e64_cworld.c). Fog positions are linear in
   1 / distance, so a late fog start squeezes the fog range: near grows until the range is as wide as the ground's (a
   narrow fog range overflows the RSP's fog multiplier: everything turns the fog colour), at most VIEW_ZN_MAX. */
f32 sLodDropK = 0.85f;        // the distance limits from this share of the height lower (tests may poke it)
f32 sFlyFogK = 1.0f;          // in flight: the fog's distances x this (1: as on the ground; ares_plane_fps.py --poke)
/* the flight LOD (bug A-007): from the air the near tiers' switch distances shrink -- the next tier takes over
   closer (near trees -> mid cards -> impostors, facades -> far boxes, fine ground -> coarse, props and dressing
   sooner gone); a near / far pair shares its switch value, so no gap and no double draw. Eased in with the camera's
   height (smoothstep LODK_H0 .. LODK_H1 units over the ground), so climbing moves the switch line out gradually, like
   flying along; the far tiers' outer limits (the window's reach, the horizon) do not change. */
f32 sLodK = 0.5f;               // the factor at LODK_H1 and above (tests may poke it: 1 = off)
f32 sLodH0 = 150.0f, sLodH1 = 1200.0f;  // (variables: ares_plane_fps.py --poke tunes them; were 400 / 2400: at the
                                         //  chase view over the roofs, ~1200 up, the factor was still 0.82 -- A-007)
#define LODK_H0 sLodH0
#define LODK_H1 sLodH1
#define VIEW_ZN_MAX  450.0f     // (the chase camera is ~1000 behind the plane: its wings stay in front of near;
#define VIEW_ZN_HIGH 1250.0f    //  from 350 m up it is ~3000 above it: near may be further, the fog range wider)
static void view_update(void) {
    const struct E64Header *hd = gE64.header;
    struct E64View *v = &gE64View;
    s32 fn = hd != NULL ? hd->fogNear : 990, ff = hd != NULL ? hd->fogFar : 1000, w0;
    f32 dn, df, dnN, dfN, t, zn, zf, inv;

    if (ff <= fn || ff > 1000) {
        fn = 990, ff = 1000;
    }
    v->h += (sViewTarget - v->h) * (sViewTarget > v->h ? 0.08f : 0.05f);
    dn = fog_depth(fn, VIEW_ZN, VIEW_ZF), df = fog_depth(ff, VIEW_ZN, VIEW_ZF);
    if (v->h >= 60.0f && ff < 1000 && sFlyFogK < 1.0f) {
        // (the flight's view distance: the fog's start and end x sFlyFogK, eased in over the first 600 units of height)
        f32 k = 1.0f - (1.0f - sFlyFogK) * CLAMP((v->h - 60.0f) / 600.0f, 0.0f, 1.0f);
        dn *= k, df *= k;
    }
    if (v->h < 60.0f || ff >= 1000) {
        // on the ground (or no fog): the blob's view
        v->k = 1.0f, v->lodDrop = 0.0f, v->lodK = 1.0f;
        v->near = (u16) VIEW_ZN, v->far = (u16) VIEW_ZF;
        v->fogN = (s16) fn, v->fogF = (s16) ff;
        v->fogNearU = dn, v->fogFarU = df;
        return;
    }
    t = MIN(1.0f, v->h / 8000.0f);
    dnN = dn + (sqrtf(sqr(v->h) + sqr(0.9f * df)) - dn) * t;
    dfN = MIN(MAX(df, dnN * (1.0f + 0.6f * t + (df / dn - 1.0f) * (1.0f - t))), VIEW_DF_MAX);
    dnN = MIN(dnN, dfN * 0.85f);
    w0 = MAX(4, ff - fn);
    inv = 1.0f / dnN - 1.0f / dfN;
    zn = CLAMP(w0 / (1000.0f * inv) * 1.05f, VIEW_ZN,
               cockpit_on() ? VIEW_ZN_MAX : VIEW_ZN_MAX + (VIEW_ZN_HIGH - VIEW_ZN_MAX) * CLAMP((v->h - 24000.0f) / 10000.0f, 0.0f, 1.0f));
    zf = CLAMP(dfN * 1.15f, VIEW_ZF, VIEW_FAR_MAX);
    v->k = dfN / df;
    v->fogFarU = dfN, v->fogNearU = dnN;
    v->near = (u16) zn, v->far = (u16) zf;
    v->fogF = (s16) MIN(1000, fog_position(dfN, zn, zf));
    v->fogN = (s16) MIN(fog_position(dnN, zn, zf), v->fogF - w0);
    // the distance limits (the chunks' LOD, the view distance) as from near the ground under the camera: the
    // streamed window is drawn as far out as on foot (its edge is the far layer's, e64_cworld.c)
    v->lodDrop = sLodDropK * v->h;
    t = CLAMP((v->h - LODK_H0) / (LODK_H1 - LODK_H0), 0.0f, 1.0f);
    v->lodK = 1.0f - (1.0f - sLodK) * t * t * (3.0f - 2.0f * t);
}

Gfx *geo_e64_view(s32 callContext, struct GraphNode *node, void *context) {
    Gfx *ret = geo_camera_fov(callContext, node, context);
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodePerspective *fr = (struct GraphNodePerspective *) node;
        u32 t0 = osGetCount();
        view_update();
        gE64PlaneTicks[4] = osGetCount() - t0;
        fr->near = (s16) gE64View.near;
        fr->far = (s16) gE64View.far;       // (read back as a u16)
    }
    return ret;
}

void e64_view_fog(s32 *n, s32 *f) {
    if (gE64View.h >= 60.0f && *f < 1000 && *f > *n) {
        *n = gE64View.fogN, *f = gE64View.fogF;
    }
}

/* the streaming's limit: in a world, chunks near the camera that should be drawn but are not in yet brake the plane */
static void cap_tick(void) {
    struct E64Plane *p = &gE64Plane;

    if (!gE64World.on) {
        p->cap = V_NE * sScale;
        return;
    }
    if (gE64.chunksMissingNear > 3) {
        sCapK = MAX(0.62f, sCapK - 0.02f);
    } else {
        sCapK = MIN(1.0f, sCapK + 0.004f);
    }
    p->cap = MIN(V_NE * sScale, E64_PLANE_WORLD_CAP * sCapK);    // (units a frame: what the streaming takes, whatever the scale)
}

/* ------------------------------------------------------------------------------------ the object */

void bhv_e64_plane_init(void) {
    struct Surface *floor;
    f32 y;
    s32 water;

    o->collisionData = segmented_to_virtual(e64_plane_collision);
    o->oAction = 0;
    o->oCollisionDistance = 1100.0f;
    // (on the ground, a roof or the water: a spot on a river floats)
    y = ground_at(o->oPosX, o->oPosY + 300.0f, o->oPosZ, &water, &floor);
    if (water || (floor != NULL && floor->type != SURFACE_DEATH_PLANE)) {
        o->oPosY = o->oHomeY = y;
    }
    track(o);
}

static u32 sPlaneOffWas;

void bhv_e64_plane_loop(void) {
    struct E64Plane *p = &gE64Plane;
    struct MarioState *m = gMarioState;
    f32 d2;

    if (o == p->obj) {
        // (the timing switch "hide the flown jet": touched only when it changes, so the flag stays the game's otherwise)
        if ((gE64PlaneOff ^ sPlaneOffWas) & 1) {
            sPlaneOffWas = gE64PlaneOff;
            if (gE64PlaneOff & 1) {
                o->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
            } else {
                o->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
            }
        }
        cap_tick();
        if ((p->mstate == MS_FLY || p->mstate == MS_BOARD) && m->action != ACT_E64_DRIVE) {
            // the pilot is gone some other way (a warp, a death): the plane flies on by itself
            e64_sound_plane_event(E64_PLANE_EV_STOP);
            plane_release(TRUE);
            p->mstate = MS_NONE;
        }
        if (p->mstate == MS_NONE || p->mstate == MS_SKYDIVE) {
            if (p->pstate == PS_COAST || p->pstate == PS_AIR) {
                struct Input in;
                bzero(&in, sizeof(in));
                p->pstate = p->pstate == PS_AIR ? PS_COAST : p->pstate;
                plane_step(&in);
                if (p->agl < 2.0f && p->speed < 1.0f) {
                    p->pstate = PS_PARKED;
                }
                plane_sync_object();
                // (out of the collision window: it goes, and comes back at its spot)
                if (ABS(p->pos[0]) > 15000.0f || ABS(p->pos[2]) > 15000.0f) {
                    untrack(o);
                    obj_mark_for_deletion(o);
                    return;
                }
                return;
            }
        } else {
            return;     // flown: Mario's action moves it
        }
    }
    // parked: solid (Mario can climb onto the wing); far away it goes back to its spot
    d2 = sqr(o->oPosX - m->pos[0]) + sqr(o->oPosZ - m->pos[2]);
    if (d2 > sqr(FAR_DESPAWN) || ABS(o->oPosX) > 15500.0f || ABS(o->oPosZ) > 15500.0f) {
        untrack(o);
        obj_mark_for_deletion(o);
        return;
    }
    load_object_collision_model();
}

/* ------------------------------------------------------------------------------------ the geo layout */

/* the moving parts: the rotation node after each GEO_ASM takes the flown jet's deflections (others: neutral) */
Gfx *geo_e64_plane_part(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNodeRotation *rot = (struct GraphNodeRotation *) node->next;
        s32 mine = (struct Object *) gCurGraphNodeObject == gE64Plane.obj && gE64Plane.obj != NULL;
        rot->rotation[0] = rot->rotation[1] = rot->rotation[2] = 0;
        if (!mine) {
            return NULL;
        }
        switch (gen->parameter) {
            case 0: rot->rotation[0] = (s16) (sElev * 0.6f - sAil * 0.3f); break;   // the left tailplane (pitch + roll)
            case 1: rot->rotation[0] = (s16) (sElev * 0.6f + sAil * 0.3f); break;   // the right one
            case 2: case 3: rot->rotation[1] = sRud; break;                         // the rudders
            case 4: rot->rotation[0] = -sAil; break;                                // the left aileron
            case 5: rot->rotation[0] = sAil; break;                                 // the right one
            case 6: case 7: rot->rotation[0] = (s16) -sNoz; break;                  // the lift nozzles (down when slow)
        }
    }
    return NULL;
}

/* the gear (down on the ground, up in flight), the nozzle's glow (the engine running), the canopy (not from inside),
   the afterburner flame (its length by the throttle, a flicker) */
static s32 sGearFar;    // (geo_e64_plane_lod) this parked jet's gear is left out (far, Mario flying)

Gfx *geo_e64_plane_show(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        s32 mine = (struct Object *) gCurGraphNodeObject == gE64Plane.obj && gE64Plane.obj != NULL;
        struct E64Plane *p = &gE64Plane;
        switch (gen->parameter) {
            case 0:
                node->flags = (node->flags & 0xFF) | (LAYER_OPAQUE << 8);
                if (!mine && sGearFar) {
                    return NULL;
                }
                return mine && sGearUp && p->pstate != PS_GROUND && p->pstate != PS_PARKED ? NULL : (Gfx *) e64_plane_gear_dl;
            case 1:
                node->flags = (node->flags & 0xFF) | (LAYER_OPAQUE << 8);
                return (Gfx *) (mine && sSpool > 0.25f ? e64_plane_glow_dl : e64_plane_cold_dl);
            case 2:
                node->flags = (node->flags & 0xFF) | (LAYER_TRANSPARENT << 8);
                return mine && p->view && p->mstate == MS_FLY && !sLookBack ? NULL : (Gfx *) e64_plane_glass_dl;
            case 4:
                node->flags = (node->flags & 0xFF) | (LAYER_OPAQUE << 8);
                return mine && p->view && p->mstate == MS_FLY && !sLookBack ? NULL : (Gfx *) e64_plane_frame_dl;
            case 3: {
                Gfx *dl, *g;
                Mtx *mx;
                f32 len, w;
                if (!mine || sFlame < 0.05f) {
                    return NULL;
                }
                dl = alloc_display_list(4 * sizeof(Gfx) + sizeof(Mtx));
                if (dl == NULL) {
                    return NULL;
                }
                mx = (Mtx *) (dl + 4);
                len = sFlame * (0.9f + 0.2f * random_float());
                w = 0.6f + 0.4f * MIN(sFlame, 1.0f);
                guScale(mx, w, w, len);
                g = dl;
                gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(mx), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
                gSPDisplayList(g++, e64_plane_flame_dl);
                gSPPopMatrix(g++, G_MTX_MODELVIEW);
                gSPEndDisplayList(g);
                node->flags = (node->flags & 0xFF) | (LAYER_TRANSPARENT << 8);
                return dl;
            }
        }
    }
    return NULL;
}

/* (rendering_graph_node.c geo_process_shadow, A-007) a shadow costs 2-11 floor queries a frame (~6 ms of the CPU's
   frame over a town in flight): in flight a small object's is left out farther from the camera than 40 x its
   shadow's size (a coin's 50 units: 2000 away, a few pixels); the pilot's and the jet's stay; on foot and in the car
   nothing changes. gE64GeoOff bit 8: the rule off (tests) */
s32 e64_shadow_skip(struct GraphNodeObject *obj, const f32 *pos, f32 size) {
    struct E64Plane *p = &gE64Plane;
    f32 dx, dy, dz, r;
    extern u32 gE64GeoOff;

    if (p->mstate != MS_FLY || (gE64GeoOff & 8)) {
        return FALSE;
    }
    if ((gMarioState->marioObj != NULL && obj == &gMarioState->marioObj->header.gfx)
        || (p->obj != NULL && obj == &p->obj->header.gfx)) {
        return FALSE;   // (the pilot's is the one under the jet in low flight: the jet's own fades out 600 up)
    }
    dx = pos[0] - gLakituState.pos[0], dy = pos[1] - gLakituState.pos[1], dz = pos[2] - gLakituState.pos[2];
    r = size * 40.0f;
    return dx * dx + dy * dy + dz * dz > r * r;
}

/* (rendering_graph_node.c geo_process_shadow) in flight the pilot's shadow -- the one under the jet low down -- is a
   4-vertex circle on the floor's plane (2 floor queries) instead of the player's 9 vertices each on its own floor (11:
   ~1.5-3 ms of the CPU's frame in ares); gE64GeoOff bit 8: the player's as before (tests) */
s8 e64_shadow_type(struct GraphNodeObject *obj, s8 type) {
    extern u32 gE64GeoOff;
    if (type == SHADOW_CIRCLE_PLAYER && gE64Plane.mstate == MS_FLY && !(gE64GeoOff & 8) && gMarioState->marioObj != NULL
        && obj == &gMarioState->marioObj->header.gfx) {
        return SHADOW_CIRCLE_4_VERTS;
    }
    return type;
}

/* the middle model from this far (A-007: the chase view's jet ~1300 instead of ~1640 triangles; the far model's intakes,
   fins and stores on the hero model's fuselage and wings) -- the boarding camera (700 back) still sees the hero */
#define E64_PLANE_MID_RANGE 950
#define GEO_TRANSLATE_NODE_V(layer, xyz) GEO_TRANSLATE_NODE(layer, xyz)   // (the hinges' x, y, z expanded first)
#define PART(n, dl) GEO_OPEN_NODE(), GEO_ASM(n, geo_e64_plane_part), GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, 0), \
                    GEO_OPEN_NODE(), GEO_DISPLAY_LIST(LAYER_OPAQUE, dl), GEO_CLOSE_NODE(), GEO_CLOSE_NODE()

/* (the first node under the shadow) the three models' ranges for this jet: the flown one as the layout says; a parked
   one while Mario flies (A-007: seen from the chase view two parked jets in the middle model were ~3 ms of the RSP)
   the far model from E64_PLANE_PARKED_FAR, its gear left out from E64_PLANE_PARKED_GEAR (sGearFar) */
#define E64_PLANE_PARKED_FAR  1400
#define E64_PLANE_PARKED_GEAR 4500
Gfx *geo_e64_plane_lod(s32 callContext, struct GraphNode *node, Mat4 *mtx) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeLevelOfDetail *hero = (struct GraphNodeLevelOfDetail *) node->next;
        struct GraphNodeLevelOfDetail *mid = hero != NULL ? (struct GraphNodeLevelOfDetail *) hero->node.next : NULL;
        struct GraphNodeLevelOfDetail *far = mid != NULL ? (struct GraphNodeLevelOfDetail *) mid->node.next : NULL;
        s32 parked = (struct Object *) gCurGraphNodeObject != gE64Plane.obj && gE64Plane.mstate == MS_FLY;
        s16 d = parked ? E64_PLANE_PARKED_FAR : 2800;
        if (far != NULL && hero->node.type == GRAPH_NODE_TYPE_LEVEL_OF_DETAIL && mid->node.type == GRAPH_NODE_TYPE_LEVEL_OF_DETAIL
            && far->node.type == GRAPH_NODE_TYPE_LEVEL_OF_DETAIL) {
            mid->maxDistance = d;
            far->minDistance = d;
        }
        sGearFar = parked && mtx != NULL && -(*mtx)[3][2] > E64_PLANE_PARKED_GEAR; // (its depth in the view)
    }
    return NULL;
}

const GeoLayout e64_plane_geo[] = {
    GEO_CULLING_RADIUS(1400),
    GEO_OPEN_NODE(),
        GEO_SHADOW(SHADOW_CIRCLE_9_VERTS, 0x78, 700),
        GEO_OPEN_NODE(),
            GEO_ASM(0, geo_e64_plane_lod),
            GEO_RENDER_RANGE(-2048, E64_PLANE_MID_RANGE),   // (the hero model: parked, boarding, the cockpit)
            GEO_OPEN_NODE(),
                GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_plane_body_dl),
                GEO_ASM(0, geo_e64_plane_show),
                GEO_ASM(1, geo_e64_plane_show),
                GEO_ASM(2, geo_e64_plane_show),
                GEO_ASM(4, geo_e64_plane_show),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_STAB_PIVOT),
                PART(0, e64_plane_stab_l_dl),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_STAB_PIVOT),
                PART(1, e64_plane_stab_r_dl),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, E64_PLANE_RUD_X, E64_PLANE_RUD_Y, E64_PLANE_RUD_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, -E64_PLANE_FIN_CANT),
                    PART(2, e64_plane_rud_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, -E64_PLANE_RUD_X, E64_PLANE_RUD_Y, E64_PLANE_RUD_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, E64_PLANE_FIN_CANT),
                    PART(3, e64_plane_rud_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, E64_PLANE_AIL_X, E64_PLANE_AIL_Y, E64_PLANE_AIL_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, -E64_PLANE_ANHEDRAL),
                    PART(4, e64_plane_ail_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, -E64_PLANE_AIL_X, E64_PLANE_AIL_Y, E64_PLANE_AIL_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, E64_PLANE_ANHEDRAL),
                    PART(5, e64_plane_ail_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_NOZF),
                PART(6, e64_plane_nozf_dl),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_NOZR),
                PART(7, e64_plane_nozr_dl),
                GEO_TRANSLATE_NODE_V(LAYER_TRANSPARENT, E64_PLANE_FLAME),
                GEO_OPEN_NODE(),
                    GEO_ASM(3, geo_e64_plane_show),
                GEO_CLOSE_NODE(),
            GEO_CLOSE_NODE(),
            GEO_RENDER_RANGE(E64_PLANE_MID_RANGE, 2800),   // (the chase view, 1150+ behind: the middle model; high up ~3000: the far one)
            GEO_OPEN_NODE(),
                GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_plane_mid_dl),
                GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_plane_mid2_dl),
                GEO_ASM(0, geo_e64_plane_show),
                GEO_ASM(1, geo_e64_plane_show),
                GEO_ASM(2, geo_e64_plane_show),
                GEO_ASM(4, geo_e64_plane_show),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_STAB_PIVOT),
                PART(0, e64_plane_stab_l_dl),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_STAB_PIVOT),
                PART(1, e64_plane_stab_r_dl),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, E64_PLANE_RUD_X, E64_PLANE_RUD_Y, E64_PLANE_RUD_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, -E64_PLANE_FIN_CANT),
                    PART(2, e64_plane_rud_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, -E64_PLANE_RUD_X, E64_PLANE_RUD_Y, E64_PLANE_RUD_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, E64_PLANE_FIN_CANT),
                    PART(3, e64_plane_rud_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, E64_PLANE_AIL_X, E64_PLANE_AIL_Y, E64_PLANE_AIL_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, -E64_PLANE_ANHEDRAL),
                    PART(4, e64_plane_ail_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE(LAYER_OPAQUE, -E64_PLANE_AIL_X, E64_PLANE_AIL_Y, E64_PLANE_AIL_Z),
                GEO_OPEN_NODE(),
                    GEO_ROTATION_NODE(LAYER_OPAQUE, 0, 0, E64_PLANE_ANHEDRAL),
                    PART(5, e64_plane_ail_dl),
                GEO_CLOSE_NODE(),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_NOZF),
                PART(6, e64_plane_nozf_dl),
                GEO_TRANSLATE_NODE_V(LAYER_OPAQUE, E64_PLANE_NOZR),
                PART(7, e64_plane_nozr_dl),
                GEO_TRANSLATE_NODE_V(LAYER_TRANSPARENT, E64_PLANE_FLAME),
                GEO_OPEN_NODE(),
                    GEO_ASM(3, geo_e64_plane_show),
                GEO_CLOSE_NODE(),
            GEO_CLOSE_NODE(),
            GEO_RENDER_RANGE(2800, 32767),
            GEO_OPEN_NODE(),
                GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_plane_lod_dl),
                GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_plane_frame_dl),
                GEO_DISPLAY_LIST(LAYER_TRANSPARENT, e64_plane_glass_dl),
                GEO_ASM(0, geo_e64_plane_show),
                GEO_ASM(1, geo_e64_plane_show),
                GEO_TRANSLATE_NODE_V(LAYER_TRANSPARENT, E64_PLANE_FLAME),
                GEO_OPEN_NODE(),
                    GEO_ASM(3, geo_e64_plane_show),
                GEO_CLOSE_NODE(),
            GEO_CLOSE_NODE(),
        GEO_CLOSE_NODE(),
    GEO_CLOSE_NODE(),
    GEO_END(),
};
