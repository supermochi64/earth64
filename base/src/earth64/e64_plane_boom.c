/**
 * The jet's crash (e64_plane.h, docs/knowledge/engineering/plane.md "The crash"): a flown jet that hits the ground, a
 * roof or a wall hard blows up. SM64's own textures (the flame's 8 frames, the burn smoke's puff, in the
 * always-loaded segments 3 and 4: found through their display lists, nothing copied) make a big layered fireball:
 *   a white-hot round glow as the core (a shaded disc) and a screen flash, ~20 fire balls rolling up (the burn smoke's billows
 *   tinted by age: white-hot yellow, orange, red, then dark -- the fire turning into the smoke), black smoke
 *   billowing up and lingering, sparks, tumbling jet pieces (some trailing fire and smoke), burning wreckage on the
 *   ground and a scorch mark (on the ground, or on the wall it hit).
 * The effect runs on its own clock: the first ~0.8 s at half speed (the slow motion), then normal. The camera cuts to
 * a dramatic angle (side on to the approach, the side that is clear), pulls back and up in a slow orbit, holds on
 * the fireball; then SM64's death warp runs (a life lost, the respawn or the game over). Everything is drawn by three
 * GEO_ASM nodes in the level's area geo (opaque: the pieces; opaque decal: the scorch, under the fire; transparent:
 * the rest), one display
 * list each, the quads batched by texture (at most BOOM_PARTS of them, ~2 ms of RSP at the peak).
 */
#include <ultra64.h>

#include "sm64.h"
#include "geo_commands.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/level_update.h"
#include "game/memory.h"
#include "game/rendering_graph_node.h"
#include "e64.h"
#include "e64_sound.h"
#include "e64_plane.h"
#include "e64_life.h"

#ifndef CLAMP
#define CLAMP(x, lo, hi) ((x) < (lo) ? (lo) : (x) > (hi) ? (hi) : (x))
#endif

struct E64Boom gE64Boom;

/* SM64's effect textures, through the display lists that set them (actors/flame, burn_smoke) */
extern const Gfx flame_seg3_dl_0301B3B0[], flame_seg3_dl_0301B3C8[], flame_seg3_dl_0301B3E0[], flame_seg3_dl_0301B3F8[],
    flame_seg3_dl_0301B410[], flame_seg3_dl_0301B428[], flame_seg3_dl_0301B440[], flame_seg3_dl_0301B458[];
extern const Gfx burn_smoke_seg4_dl_04022070[];

#define T_FLAME  0              // 0..7 the flame's frames (IA16 32x32)
#define T_SMOKE  8              // the burn smoke's puff (IA16 32x32)
#define T_NONE   9              // untextured
#define T_COUNT  10
static const Gfx *const sTexDl[T_COUNT - 1] = {
    flame_seg3_dl_0301B3B0, flame_seg3_dl_0301B3C8, flame_seg3_dl_0301B3E0, flame_seg3_dl_0301B3F8,
    flame_seg3_dl_0301B410, flame_seg3_dl_0301B428, flame_seg3_dl_0301B440, flame_seg3_dl_0301B458,
    burn_smoke_seg4_dl_04022070,
};
static u32 sTex[T_COUNT];       // their segmented addresses (0: not found -- drawn untextured)

/* the parts */
enum { K_OFF, K_CORE, K_FIRE, K_SMOKE, K_SPARK, K_PIECE, K_FLAME, K_PUFF };
struct Part {
    u8 kind, var;
    s16 spin;                   // pieces: tumble a frame (angle units)
    f32 age, life;              // effect time
    f32 x, y, z, vx, vy, vz;    // relative to the impact
    f32 size, grow;             // half size, and the factor it grows to over its life
    u16 rot, rot2;
};
#define BOOM_PARTS 160
#define BOOM_GFX_RESERVE 14336   // (bytes of the display-list pool each of its lists leaves for the rest of the frame)
static struct Part sPart[BOOM_PARTS];
static f32 sClock, sDt;         // the effect's time (frames at normal speed), this frame's step
static f32 sAt[3];              // the impact (world units)
static f32 sGround;             // the ground under it (relative y)
static f32 sNrm[3];             // the surface hit (up for the ground)
static f32 sAway[3];            // horizontal, from the impact back along the approach
static f32 sSmokeT, sFireT, sTrailT;
static u32 sRand = 0xB00F1234;
static s32 sFlames;             // the burning wreckage is out
static f32 sCamA, sCamD0, sCamH0;  // the cinematic camera: its angle round the impact, start distance, height
static f32 sShake;
static f32 sBig = 1.0f;         // the fire's and smoke's scale (a crash into a wall: bigger -- a tower's facade bursts)
static s32 sWallCam, sPreOn;    // (the wall camera, below: on for this crash; picked ahead of the hit)
static f32 sWcRel[3];           // the wall camera, relative to the impact
static f32 sPreAt[3], sPreN[3]; // the wall ahead the pre-impact camera was picked for
static s32 sTexOk;

static f32 frand(void) {        // (its own: the game's random sequence stays as it was)
    sRand = sRand * 1664525 + 1013904223;
    return (f32) (sRand >> 8) * (1.0f / 16777216.0f);
}
static f32 srand1(void) {
    return frand() * 2.0f - 1.0f;
}

static void find_textures(void) {
    s32 t, i;
    sTexOk = TRUE;
    for (t = 0; t < T_COUNT - 1; t++) {
        const Gfx *g = segmented_to_virtual((void *) sTexDl[t]);
        sTex[t] = 0;
        for (i = 0; i < 12; i++) {
            if ((g[i].words.w0 >> 24) == G_SETTIMG) {
                sTex[t] = g[i].words.w1;
                break;
            }
        }
        if (sTex[t] == 0 || (sTex[t] >> 24) != (t == T_SMOKE ? 0x04 : 0x03)) {
            sTex[t] = 0;
            sTexOk = FALSE;
        }
    }
    sTex[T_NONE] = 0;
}

static struct Part *part_new(s32 kind) {
    s32 i;
    for (i = 0; i < BOOM_PARTS; i++) {
        if (sPart[i].kind == K_OFF) {
            bzero(&sPart[i], sizeof(sPart[i]));
            sPart[i].kind = (u8) kind;
            return &sPart[i];
        }
    }
    return NULL;
}

/* a fire ball: around (x, y, z), flying out at sp, up at up */
static void fire_ball(f32 x, f32 y, f32 z, f32 r, f32 sp, f32 up, f32 size, f32 life) {
    struct Part *q = part_new(K_FIRE);
    f32 a, b;
    if (q == NULL) {
        return;
    }
    a = frand() * 6.2832f, b = frand();
    q->x = x + sinf(a) * r * b, q->y = y + frand() * r * 0.5f, q->z = z + cosf(a) * r * b;
    q->vx = sinf(a) * sp * (0.4f + frand()), q->vz = cosf(a) * sp * (0.4f + frand());
    q->vy = up * (0.6f + 0.8f * frand());
    q->size = size * sBig * (0.75f + 0.5f * frand());
    q->grow = 1.8f + 0.8f * frand();
    q->life = life * (0.8f + 0.4f * frand());
    q->rot = (u16) (frand() * 4.0f);     // (which way the texture is mirrored)
}

static void smoke_puff(f32 x, f32 y, f32 z, f32 size, f32 life, s32 dark) {
    struct Part *q = part_new(dark ? K_SMOKE : K_PUFF);
    if (q == NULL) {
        return;
    }
    q->x = x + srand1() * size * 0.4f, q->y = y, q->z = z + srand1() * size * 0.4f;
    q->vx = srand1() * 2.0f + 1.2f, q->vz = srand1() * 2.0f + 0.6f;   // (a little wind)
    q->vy = dark ? 13.0f + 6.0f * frand() : 3.0f + 2.0f * frand();
    q->size = size * sBig * (0.8f + 0.4f * frand());
    q->grow = dark ? 2.2f + 0.8f * frand() : 2.2f;
    q->life = life * (0.85f + 0.3f * frand());
    q->rot = (u16) (frand() * 4.0f);
    q->var = (u8) (frand() * 3.0f);
}

void e64_boom_reset(void) {
    sPreOn = FALSE;
    bzero(&gE64Boom, sizeof(gE64Boom));
    bzero(sPart, sizeof(sPart));
    sClock = 0.0f;
}

static void boom_clear(void) {
    s32 n = gE64Boom.count, pre = gE64Boom.precam, preOn = sPreOn;
    e64_boom_reset();
    sPreOn = preOn;
    gE64Boom.count = n;
    gE64Boom.precam = pre;
}

void e64_boom_shift(f32 dx, f32 dz) {
    sAt[0] -= dx, sAt[2] -= dz;
    gE64Boom.at[0] = sAt[0], gE64Boom.at[2] = sAt[2];
    sPreAt[0] -= dx, sPreAt[2] -= dz;
}

s32 e64_boom_active(void) {
    return gE64Boom.frames;
}

/* ------------------------------------------------------------------------------------ the wall camera */

/* A crash into a wall (a tower's facade high up, a house front) is seen from out in front of the wall, off to the side
   the jet came from: the facade fills one side of the picture, the sky or the street the other, the impact in the
   middle, so it is clear that the jet crashes into the tower and explodes (Dec 9 2026: the orbit close
   round the fireball showed only fire against the sky). The spot is picked as the jet is about to hit (e64_plane.c
   plane_camera: a ray along its path finds the wall ~20 frames ahead) so the last moments of the flight are seen from
   it, the jet flying into the wall, and the boom keeps it (no cut). */
#define WCAM_D      4800.0f     // the camera's distance from the impact (~57 m)
#define WCAM_MIN    1700.0f     // ... at least (a narrow street: as far as is clear)

/* the spot for a wall hit at at (world), normal nrm (horizontal), the jet going dir: sWcRel */
static void wall_cam_pick(const f32 *at, const f32 *nrm, const f32 *dir) {
    // (angles off the wall's normal, the approach's side first)
    static const s16 tryA[7] = { 0x1200, 0x1C00, 0x0800, 0x2800, 0x3400, 0x0000, 0x4000 };
    f32 l = sqrtf(nrm[0] * nrm[0] + nrm[2] * nrm[2]), nx, nz, tx, tz, side, best = -1.0f, from[3], pos[3], gnd, h;
    s32 i, k;
    struct Surface *fl;

    nx = l > 0.01f ? nrm[0] / l : 0.0f, nz = l > 0.01f ? nrm[2] / l : 1.0f;
    tx = -nz, tz = nx;
    // (the jet came from this side of the normal: the camera there sees it fly in)
    side = -(dir[0] * tx + dir[2] * tz) >= 0.0f ? 1.0f : -1.0f;
    from[0] = at[0] + nx * 260.0f, from[1] = at[1] + 120.0f, from[2] = at[2] + nz * 260.0f;
    gnd = find_floor(from[0], from[1] + 100.0f, from[2], &fl);
    // (below the impact, looking up at it and the tower over it -- the facade behind the fire; never under the street)
    h = -0.15f * WCAM_D;
    if (fl != NULL && at[1] + h < gnd + 260.0f) {
        h = gnd + 260.0f - at[1];
    }
    for (k = 0; k < 2; k++) {
        f32 sd = k == 0 ? side : -side;
        for (i = 0; i < 7; i++) {
            f32 c = sins(tryA[i]), n = coss(tryA[i]), len, clear, d[3];
            d[0] = (nx * n + tx * c * sd) * WCAM_D, d[1] = h, d[2] = (nz * n + tz * c * sd) * WCAM_D;
            pos[0] = at[0] + d[0], pos[1] = at[1] + d[1], pos[2] = at[2] + d[2];
            len = sqrtf(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
            clear = e64_ray_clear_distance(from, pos);
            // (the approach's side counts a little more: the jet seen flying in)
            if (clear * (k == 0 ? 1.15f : 1.0f) > best + 1.0f) {
                f32 use = clear >= len * 0.97f ? 1.0f : MAX(WCAM_MIN, clear - 200.0f) / len;
                best = clear * (k == 0 ? 1.15f : 1.0f);
                sWcRel[0] = d[0] * use, sWcRel[1] = d[1] * use, sWcRel[2] = d[2] * use;
            }
            if (clear >= len * 0.97f) {
                return;
            }
        }
    }
}

/* (e64_plane.c) the jet is about to fly into a wall at at: the camera out in front of it, on the jet, the hit coming */
void e64_boom_precam(const f32 *at, const f32 *nrm, const f32 *jet, const f32 *dir, f32 *pos, f32 *focus, f32 *fov) {
    f32 dx = at[0] - sPreAt[0], dz = at[2] - sPreAt[2], k, dj;
    s32 i;

    if (!sPreOn || dx * dx + dz * dz > 900.0f * 900.0f || ABS(at[1] - sPreAt[1]) > 900.0f) {
        // (a new wall ahead, or the first frame: the spot, once)
        vec3f_copy(sPreAt, at);
        vec3f_copy(sPreN, nrm);
        wall_cam_pick(at, nrm, dir);
        sPreOn = TRUE;
        gE64Boom.precam = 0;
    }
    gE64Boom.precam++;
    for (i = 0; i < 3; i++) {
        pos[i] = sPreAt[i] + sWcRel[i];
    }
    // the focus between the jet and the impact: the jet coming in, the wall waiting (the nearer, the more the wall)
    dj = sqrtf(sqr(jet[0] - sPreAt[0]) + sqr(jet[1] - sPreAt[1]) + sqr(jet[2] - sPreAt[2]));
    k = CLAMP(dj / 2400.0f, 0.0f, 1.0f) * 0.55f;
    for (i = 0; i < 3; i++) {
        focus[i] = sPreAt[i] + (jet[i] - sPreAt[i]) * k;
    }
    focus[1] += 150.0f;
    *fov = 56.0f;
}

void e64_boom_precam_off(void) {
    sPreOn = FALSE;
    gE64Boom.precam = 0;
}

/* it goes off: at (world), the jet's velocity, the ground under it (world y), the surface's normal, kind (0 ground /
   roof, 1 wall, 2 water) */
void e64_boom_start(const f32 *at, const f32 *vel, f32 groundY, const f32 *nrm, s32 kind, f32 strength) {
    f32 h, sp;
    s32 i;

    boom_clear();
    if (!sTexOk) {
        find_textures();
    }
    vec3f_copy(sAt, at);
    vec3f_copy(sNrm, nrm);
    sBig = kind == 1 && ABS(nrm[1]) < 0.7f ? 1.4f : 1.0f;
    sGround = MIN(0.0f, groundY - at[1]);
    gE64Boom.frames = 1;
    gE64Boom.count++;
    vec3f_copy(gE64Boom.at, at);
    gE64Boom.kind = kind;
    gE64Boom.strength = strength;
    // back along the approach (horizontal)
    h = sqrtf(vel[0] * vel[0] + vel[2] * vel[2]);
    if (h > 0.5f) {
        sAway[0] = -vel[0] / h, sAway[2] = -vel[2] / h;
    } else {
        sAway[0] = 0.0f, sAway[2] = 1.0f;
    }
    sAway[1] = 0.0f;
    sp = MIN(h, 120.0f);
    // the core: a white-hot ball (two layers), the first fire balls all at once, more over the next frames
    for (i = 0; i < 2; i++) {
        struct Part *q = part_new(K_CORE);
        if (q != NULL) {
            q->y = 120.0f;
            q->size = (300.0f - 90.0f * i) * sBig;
            q->grow = 2.4f + 0.4f * i;
            q->life = 13.0f + 3.0f * i;
            q->rot = (u16) i;
        }
    }
    for (i = 0; i < 12; i++) {
        fire_ball(nrm[0] * 120.0f, 80.0f, nrm[2] * 120.0f, 420.0f, 16.0f, 7.0f, 400.0f, 30.0f);
    }
    // sparks: fast, upwards and out (off a wall: out of it)
    for (i = 0; i < 28; i++) {
        struct Part *q = part_new(K_SPARK);
        f32 a = frand() * 6.2832f, s = 28.0f + 52.0f * frand();
        if (q == NULL) {
            break;
        }
        q->y = 60.0f;
        q->vx = sinf(a) * s * 0.8f + nrm[0] * s * 0.6f + sAway[0] * sp * 0.15f;
        q->vz = cosf(a) * s * 0.8f + nrm[2] * s * 0.6f + sAway[2] * sp * 0.15f;
        q->vy = 14.0f + 42.0f * frand();
        q->life = 16.0f + 16.0f * frand();
        q->size = 9.0f + 6.0f * frand();
    }
    // the jet's pieces: tumbling, some burning (var 1: trails fire and smoke)
    for (i = 0; i < 18; i++) {
        struct Part *q = part_new(K_PIECE);
        f32 a = frand() * 6.2832f, s = 12.0f + 30.0f * frand();
        if (q == NULL) {
            break;
        }
        q->y = 80.0f;
        q->vx = sinf(a) * s + nrm[0] * 14.0f - sAway[0] * sp * 0.1f;
        q->vz = cosf(a) * s + nrm[2] * 14.0f - sAway[2] * sp * 0.1f;
        q->vy = 22.0f + 34.0f * frand();
        q->size = 34.0f + 60.0f * frand() * frand();
        q->grow = 0.4f + 0.6f * frand();          // (its aspect)
        q->spin = (s16) (0x300 + frand() * 0xC00) * (frand() < 0.5f ? -1 : 1);
        q->rot = (u16) (frand() * 65536.0f), q->rot2 = (u16) (frand() * 65536.0f);
        q->life = 1e6f;
        q->var = (u8) (i < 6 ? 1 : (i % 3 == 0 ? 2 : 0));
    }
    if (kind == 1 && ABS(nrm[1]) < 0.7f) {
        // into a wall: it is the wall that bursts -- a second, bigger fireball blooming out of the facade, the wall's own
        // debris (concrete, glass) blown out and raining down its face, a shower of big sparks off it (seen from the
        // wall camera ~50 m out: SM64-scale sparks were specks)
        f32 l = sqrtf(nrm[0] * nrm[0] + nrm[2] * nrm[2]), nx, nz, tx, tz;
        nx = l > 0.01f ? nrm[0] / l : 0.0f, nz = l > 0.01f ? nrm[2] / l : 1.0f;
        tx = -nz, tz = nx;
        for (i = 0; i < 8; i++) {
            f32 u = srand1();
            fire_ball(nx * 160.0f + tx * u * 380.0f, 40.0f + 260.0f * frand(), nz * 160.0f + tz * u * 380.0f, 160.0f,
                      12.0f, 4.0f, 520.0f, 34.0f);
        }
        for (i = 0; i < 18; i++) {
            struct Part *q = part_new(K_PIECE);
            f32 u = srand1(), s = 8.0f + 22.0f * frand();
            if (q == NULL) {
                break;
            }
            q->x = nx * 40.0f + tx * u * 320.0f, q->y = srand1() * 220.0f, q->z = nz * 40.0f + tz * u * 320.0f;
            q->vx = nx * s + tx * u * 9.0f, q->vz = nz * s + tz * u * 9.0f;
            q->vy = -4.0f + 22.0f * frand();
            q->size = 22.0f + 46.0f * frand() * frand();
            q->grow = 0.5f + 0.5f * frand();
            q->spin = (s16) (0x400 + frand() * 0xC00) * (frand() < 0.5f ? -1 : 1);
            q->rot = (u16) (frand() * 65536.0f), q->rot2 = (u16) (frand() * 65536.0f);
            q->life = 1e6f;
            q->var = (u8) (i % 3 == 0 ? 4 : 3);         // (glass, concrete)
        }
        for (i = 0; i < 26; i++) {
            struct Part *q = part_new(K_SPARK);
            f32 u = srand1(), s = 20.0f + 46.0f * frand();
            if (q == NULL) {
                break;
            }
            q->x = nx * 60.0f + tx * u * 200.0f, q->y = 60.0f + srand1() * 120.0f, q->z = nz * 60.0f + tz * u * 200.0f;
            q->vx = nx * s * (0.5f + 0.6f * frand()) + tx * srand1() * s * 0.8f;
            q->vz = nz * s * (0.5f + 0.6f * frand()) + tz * srand1() * s * 0.8f;
            q->vy = -10.0f + 40.0f * frand();
            q->life = 22.0f + 22.0f * frand();
            q->size = 22.0f + 16.0f * frand();
        }
    }
    sSmokeT = 4.0f, sFireT = 1.0f, sTrailT = 0.0f, sFlames = FALSE;
    sShake = 1.0f;
    sWallCam = kind == 1 && ABS(nrm[1]) < 0.7f;
    gE64Boom.wallCam = sWallCam;
    if (sWallCam) {
        // into a wall: seen from out in front of it (the spot the camera already had as the jet flew in, if it did)
        f32 dx = at[0] - sPreAt[0], dz = at[2] - sPreAt[2];
        f32 dir[3];
        if (!sPreOn || dx * dx + dz * dz > 900.0f * 900.0f || ABS(at[1] - sPreAt[1]) > 900.0f) {
            dir[0] = -sAway[0], dir[1] = 0.0f, dir[2] = -sAway[2];
            wall_cam_pick(at, nrm, dir);
        }
        sPreOn = FALSE;
    } else
    // the camera: a cut to the side of the approach (45-100 degrees off it), the clearer side (one ray test per candidate, once)
    {
        // (side on: a cut that reads as one -- never the approach's own view, which the player just had)
        static const s16 tryA[8] = { 0x4800, -0x4800, 0x3400, -0x3400, 0x6000, -0x6000, 0x2400, -0x2400 };
        f32 best = -1.0f, focus[3], pos[3];
        sCamD0 = 2100.0f, sCamH0 = 650.0f;
        focus[0] = at[0], focus[1] = at[1] + 300.0f, focus[2] = at[2];
        sCamA = 0.0f;
        for (i = 0; i < 8; i++) {
            s16 a = (s16) (atan2s(sAway[2], sAway[0]) + tryA[i]);
            f32 len = sqrtf(sCamD0 * sCamD0 + sCamH0 * sCamH0), c;
            pos[0] = at[0] + sins(a) * sCamD0, pos[1] = at[1] + sCamH0, pos[2] = at[2] + coss(a) * sCamD0;
            c = e64_ray_clear_distance(focus, pos);
            if (c > best + 300.0f) {
                best = c, sCamA = a;
            }
            if (c >= len * 0.95f) {
                break;
            }
        }
    }
    sPreOn = FALSE;
    // the sound: our boom (crack, deep thump, rumble, roar, crackle, the debris' rattle) and the fire's roar
    // (SM64's bomb blasts layered on top clipped the mix: the recording measured it)
    e64_sound_plane_event(E64_PLANE_EV_BOOM);
    // the townspeople: dead near it (thrown outwards), knocked down further out, running further still
    // (life.md "The plane"; their body hits and cries are heard over the boom: e64_sound_impact)
    e64_life_blast(at[0], at[1], at[2]);
}

/* a frame of it */
void e64_boom_tick(void) {
    u32 t0 = osGetCount();
    s32 i, f, wall;
    f32 dt;

    if (gE64Boom.frames == 0) {
        return;
    }
    f = gE64Boom.frames++;
    // the slow motion: half speed for the first 24 frames, back to normal by 36
    dt = f < 24 ? 0.5f : f < 36 ? 0.5f + 0.5f * (f - 24) / 12.0f : 1.0f;
    sDt = dt;
    sClock += dt;
    sShake = MAX(0.0f, 1.0f - f / 26.0f);
    // more fire for the first moments (rolling up), smoke all along, the wreck's fires once the pieces are down
    if (sClock < 16.0f) {
        sFireT -= dt;
        if (sFireT <= 0.0f) {
            sFireT += 1.2f;
            fire_ball(srand1() * 200.0f, 160.0f + sClock * 22.0f, srand1() * 200.0f, 380.0f, 8.0f, 11.0f,
                      340.0f - sClock * 8.0f, 30.0f);
        }
    }
    sSmokeT -= dt;
    if (sSmokeT <= 0.0f && sClock < 150.0f) {
        sSmokeT += sClock < 40.0f ? 2.2f : 4.5f;
        smoke_puff(srand1() * 160.0f, 260.0f + MIN(sClock, 30.0f) * 26.0f, srand1() * 160.0f,
                   sClock < 40.0f ? 330.0f : 270.0f, 120.0f, TRUE);
    }
    if (!sFlames && sClock > 14.0f && gE64Boom.kind != 2) {
        sFlames = TRUE;
        for (i = 0; i < 6; i++) {
            struct Part *q = part_new(K_FLAME);
            f32 a = frand() * 6.2832f, r = 80.0f + 360.0f * frand();
            if (q == NULL) {
                break;
            }
            q->x = sinf(a) * r + sNrm[0] * 220.0f, q->z = cosf(a) * r + sNrm[2] * 220.0f;
            q->y = sGround;
            q->size = 130.0f + 110.0f * frand();
            q->life = 1e6f;
            q->var = (u8) (frand() * 8.0f);
            q->grow = 0.0f;                     // (grows in: 0 -> 1)
        }
    }
    sTrailT -= dt;
    wall = gE64Boom.kind == 1 && ABS(sNrm[1]) < 0.7f;
    for (i = 0; i < BOOM_PARTS; i++) {
        struct Part *q = &sPart[i];
        if (q->kind == K_OFF) {
            continue;
        }
        q->age += dt;
        if (q->age >= q->life) {
            q->kind = K_OFF;
            continue;
        }
        if (wall && (q->kind == K_FIRE || q->kind == K_SMOKE || q->kind == K_PUFF)) {
            // against the wall it hit: never into it -- what is behind its face comes out in front, what rolls at it
            // spreads along it (the fireball hugs the wall, rounded out of it)
            f32 dn = q->x * sNrm[0] + q->z * sNrm[2], vn = q->vx * sNrm[0] + q->vz * sNrm[2];
            if (dn < 0.0f) {
                q->x -= 2.0f * dn * sNrm[0], q->z -= 2.0f * dn * sNrm[2];
                dn = -dn;
            }
            if (vn < 0.0f && dn < q->size * 0.6f) {
                f32 tx = -sNrm[2], tz = sNrm[0], vt = q->vx * tx + q->vz * tz;
                vt += (vt < 0.0f ? vn : -vn) * 0.7f;     // (the push into it turned along it)
                q->vx = tx * vt - vn * 0.2f * sNrm[0], q->vz = tz * vt - vn * 0.2f * sNrm[2];
            }
        }
        switch (q->kind) {
            case K_FIRE:
                q->vx *= 1.0f - 0.08f * dt, q->vz *= 1.0f - 0.08f * dt;
                q->vy += 0.25f * dt;
                break;
            case K_SMOKE:
            case K_PUFF:
                q->vy *= 1.0f - 0.012f * dt;
                q->vx += 0.04f * dt;                  // (the drift)
                break;
            case K_SPARK:
                q->vy -= 2.3f * dt;
                q->vx *= 1.0f - 0.02f * dt, q->vz *= 1.0f - 0.02f * dt;
                break;
            case K_PIECE:
                if (q->y > sGround + 8.0f || q->vy > 0.0f) {
                    q->vy -= 2.4f * dt;
                    q->rot += (u16) (q->spin * dt), q->rot2 += (u16) (q->spin * 0.6f * dt);
                    if (q->var == 1 && sTrailT <= 0.0f) {
                        // (a burning piece: a trail of fire, then smoke)
                        if (q->age < 30.0f) {
                            fire_ball(q->x, q->y, q->z, 10.0f, 1.0f, 2.0f, 110.0f, 12.0f);
                        } else {
                            smoke_puff(q->x, q->y, q->z, 120.0f, 40.0f, TRUE);
                        }
                    }
                } else {
                    // down: it lies (one small bounce first)
                    q->y = sGround + 8.0f;
                    if (q->vy < -6.0f) {
                        q->vy = -q->vy * 0.25f;
                        q->vx *= 0.5f, q->vz *= 0.5f;
                    } else {
                        q->vy = 0.0f, q->vx *= 0.7f, q->vz *= 0.7f;
                        q->rot2 = (u16) (q->rot2 & 0x8000) | 0x4000;   // (flat on the ground)
                    }
                }
                break;
            case K_FLAME:
                q->grow = MIN(1.0f, q->grow + 0.05f * dt);
                break;
        }
        q->x += q->vx * dt, q->y += q->vy * dt, q->z += q->vz * dt;
    }
    if (sTrailT <= 0.0f) {
        sTrailT += 3.0f;
    }
    gE64Boom.ticks = osGetCount() - t0;
}

/* the cinematic camera: a cut back along the approach, then a slow orbit pulling back and up, held on the fireball */
void e64_boom_camera(f32 *pos, f32 *focus, f32 *fov) {
    f32 f = (f32) gE64Boom.frames, k = CLAMP(f / 90.0f, 0.0f, 1.0f), e = k * (2.0f - k), d, h, len, c;
    s16 a = (s16) (sCamA + f * 48.0f);
    s32 i;

    if (sWallCam) {
        // the wall camera: held out in front of the wall, drifting back a little; on the facade where it burns, then on
        // the fire and smoke climbing it
        f32 back = 1.0f + 0.14f * e, l;
        f32 nx = sNrm[0], nz = sNrm[2];
        l = sqrtf(nx * nx + nz * nz);
        nx = l > 0.01f ? nx / l : 0.0f, nz = l > 0.01f ? nz / l : 1.0f;
        pos[0] = sAt[0] + sWcRel[0] * back, pos[1] = sAt[1] + sWcRel[1] * back + 260.0f * e, pos[2] = sAt[2] + sWcRel[2] * back;
        focus[0] = sAt[0] + nx * 280.0f, focus[1] = sAt[1] + 150.0f + 650.0f * e, focus[2] = sAt[2] + nz * 280.0f;
        if (sShake > 0.0f) {
            // (the shake before the wall test: never shaken into a wall beside a narrow street)
            pos[0] += srand1() * 60.0f * sShake;
            pos[1] += srand1() * 50.0f * sShake;
            focus[1] += srand1() * 40.0f * sShake;
        }
        len = sqrtf(sqr(pos[0] - focus[0]) + sqr(pos[1] - focus[1]) + sqr(pos[2] - focus[2]));
        c = e64_ray_clear_distance(focus, pos);
        if (c < len && len > 1.0f) {
            c = MAX(600.0f, c - 150.0f);
            for (i = 0; i < 3; i++) {
                pos[i] = focus[i] + (pos[i] - focus[i]) / len * c;
            }
        }
        *fov = 56.0f - 4.0f * e;
        return;
    }

    d = sCamD0 + 900.0f * e;
    h = sCamH0 + 650.0f * e;
    focus[0] = sAt[0], focus[1] = sAt[1] + 300.0f + 700.0f * e, focus[2] = sAt[2];
    pos[0] = sAt[0] + sins(a) * d, pos[1] = sAt[1] + h, pos[2] = sAt[2] + coss(a) * d;
    // never in a wall: pulled in
    len = sqrtf(sqr(pos[0] - focus[0]) + sqr(pos[1] - focus[1]) + sqr(pos[2] - focus[2]));
    c = e64_ray_clear_distance(focus, pos);
    if (c < len && len > 1.0f) {
        c = MAX(400.0f, c - 100.0f);
        for (i = 0; i < 3; i++) {
            pos[i] = focus[i] + (pos[i] - focus[i]) / len * c;
        }
    }
    // the blast's shake
    if (sShake > 0.0f) {
        pos[0] += srand1() * 90.0f * sShake;
        pos[1] += srand1() * 70.0f * sShake;
        focus[1] += srand1() * 50.0f * sShake;
    }
    *fov = 50.0f - 6.0f * e;
}

/* ------------------------------------------------------------------------------------ drawing */

struct Batch {
    Gfx *g, *end;
    Vtx *v, *vEnd;
    s32 n;                      // vertices in the current load
    Vtx *v0;
};

static void batch_flush(struct Batch *b) {
    s32 i;
    if (b->n == 0) {
        return;
    }
    gSPVertex(b->g++, VIRTUAL_TO_PHYSICAL(b->v0), b->n, 0);
    for (i = 0; i < b->n; i += 4) {
        gSP2Triangles(b->g++, i, i + 1, i + 2, 0, i, i + 2, i + 3, 0);
    }
    b->v0 = b->v;
    b->n = 0;
}

static void vtx(Vtx *v, f32 x, f32 y, f32 z, s16 s, s16 t, u8 r, u8 g, u8 bl, u8 a) {
    v->v.ob[0] = (s16) CLAMP(x, -32000.0f, 32000.0f);
    v->v.ob[1] = (s16) CLAMP(y, -32000.0f, 32000.0f);
    v->v.ob[2] = (s16) CLAMP(z, -32000.0f, 32000.0f);
    v->v.flag = 0;
    v->v.tc[0] = s, v->v.tc[1] = t;
    v->v.cn[0] = r, v->v.cn[1] = g, v->v.cn[2] = bl, v->v.cn[3] = a;
}

static f32 sR[3], sU[3], sF[3], sE[3];   // the camera's right, up, forward; its eye (relative)
static s32 sPull;               // (draw_xlu: the billboards slid in front of the ground and the wall hit, quad())

/* how far along its ray from the eye a billboard's corner must slide (1: not at all) to be in front of the ground
   under the impact and of the wall it hit */
#define PULL_GROUND 44.0f       // (the kerbs, a sidewalk: a little over the ground under it)
#define PULL_WALL   36.0f
static f32 pull_t(const f32 *v) {
    f32 t = 1.0f, d, de;
    if (sE[1] > sGround + PULL_GROUND + 1.0f && v[1] < sGround + PULL_GROUND) {
        t = MIN(t, (sE[1] - (sGround + PULL_GROUND)) / (sE[1] - v[1]));
    }
    if (gE64Boom.kind == 1 && ABS(sNrm[1]) < 0.7f) {
        de = sE[0] * sNrm[0] + sE[2] * sNrm[2];
        d = v[0] * sNrm[0] + v[2] * sNrm[2];
        if (de > PULL_WALL + 1.0f && d < PULL_WALL) {
            t = MIN(t, (de - PULL_WALL) / (de - d));
        }
    }
    return t;
}

/* a quad: centre c, half axes ax, ay (relative units); mirror bit 0 / 1 flips s / t */
static s32 quad(struct Batch *b, const f32 *c, const f32 *ax, const f32 *ay, s32 mirror, u8 r, u8 g, u8 bl, u8 a) {
    s16 s0 = (mirror & 1) ? 992 : 0, s1 = (mirror & 1) ? 0 : 992, t0 = (mirror & 2) ? 992 : 0, t1 = (mirror & 2) ? 0 : 992;
    if (b->v + 4 > b->vEnd || b->g + 8 > b->end) {
        return FALSE;
    }
    if (b->n + 4 > 32) {
        batch_flush(b);
    }
    {
        // (the fire and the smoke: the whole billboard slid towards the eye along the rays until all of it is in front
        // of the street and of the wall it hit -- on the screen exactly the same, only nearer, so the z-buffer never
        // cuts it straight along them: the flat bottom edge. One factor for its four corners: it stays flat, its
        // texture unwarped. Never into the near plane.)
        static const s8 sg[4][2] = { { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } };
        f32 p[4][3], t = 1.0f, l;
        s32 k, j;
        for (k = 0; k < 4; k++) {
            for (j = 0; j < 3; j++) {
                p[k][j] = c[j] + ax[j] * sg[k][0] + ay[j] * sg[k][1];
            }
            if (sPull) {
                t = MIN(t, pull_t(p[k]));
            }
        }
        if (t < 1.0f) {
            // (its depth: it faces the view, all of it at its centre's)
            l = (c[0] - sE[0]) * sF[0] + (c[1] - sE[1]) * sF[1] + (c[2] - sE[2]) * sF[2];
            if (l > 1.0f) {
                t = MAX(t, MIN(1.0f, (gE64View.near + 60.0f) / l));
            }
            for (k = 0; k < 4; k++) {
                for (j = 0; j < 3; j++) {
                    p[k][j] = sE[j] + (p[k][j] - sE[j]) * t;
                }
            }
        }
        for (k = 0; k < 4; k++) {
            vtx(b->v++, p[k][0], p[k][1], p[k][2], (k == 0 || k == 3) ? s0 : s1, k < 2 ? t1 : t0, r, g, bl, a);
        }
    }
    b->n += 4;
    gE64Boom.quads++;
    return TRUE;
}

/* the core: a 12-sided disc in the plane of ax, ay -- its centre col[0], a ring at half the radius col[1], the rim
   col[2] (Gouraud between: a round glow) */
#define CORE_SEG 12
static void core_disc(struct Batch *b, const f32 *c, const f32 *ax, const f32 *ay, s32 a0, u8 col[3][4]) {
    s32 i, j;
    for (i = 0; i < CORE_SEG; i++) {
        s16 aa = (s16) (a0 + i * 0x10000 / CORE_SEG), ab = (s16) (a0 + (i + 1) * 0x10000 / CORE_SEG);
        f32 p[4][3];
        static const f32 r[2] = { 0.5f, 1.0f };
        for (j = 0; j < 3; j++) {
            p[0][j] = c[j] + (ax[j] * coss(aa) + ay[j] * sins(aa)) * r[0];
            p[1][j] = c[j] + (ax[j] * coss(ab) + ay[j] * sins(ab)) * r[0];
            p[2][j] = c[j] + (ax[j] * coss(aa) + ay[j] * sins(aa)) * r[1];
            p[3][j] = c[j] + (ax[j] * coss(ab) + ay[j] * sins(ab)) * r[1];
        }
        if (b->v + 8 > b->vEnd || b->g + 12 > b->end) {
            return;
        }
        if (b->n + 8 > 32) {
            batch_flush(b);
        }
        // (the inner fan's triangle as a quad with its last corner on the first: the second triangle is empty)
        vtx(b->v++, c[0], c[1], c[2], 0, 0, col[0][0], col[0][1], col[0][2], col[0][3]);
        vtx(b->v++, p[0][0], p[0][1], p[0][2], 0, 0, col[1][0], col[1][1], col[1][2], col[1][3]);
        vtx(b->v++, p[1][0], p[1][1], p[1][2], 0, 0, col[1][0], col[1][1], col[1][2], col[1][3]);
        vtx(b->v++, c[0], c[1], c[2], 0, 0, col[0][0], col[0][1], col[0][2], col[0][3]);
        // (the outer ring's quad)
        vtx(b->v++, p[0][0], p[0][1], p[0][2], 0, 0, col[1][0], col[1][1], col[1][2], col[1][3]);
        vtx(b->v++, p[2][0], p[2][1], p[2][2], 0, 0, col[2][0], col[2][1], col[2][2], col[2][3]);
        vtx(b->v++, p[3][0], p[3][1], p[3][2], 0, 0, col[2][0], col[2][1], col[2][2], col[2][3]);
        vtx(b->v++, p[1][0], p[1][1], p[1][2], 0, 0, col[1][0], col[1][1], col[1][2], col[1][3]);
        b->n += 8;
    }
    gE64Boom.quads++;
}

static void tex_load(struct Batch *b, s32 t) {
    batch_flush(b);
    gDPPipeSync(b->g++);
    if (t == T_NONE || sTex[t] == 0) {
        gSPTexture(b->g++, 0, 0, 0, G_TX_RENDERTILE, G_OFF);
        return;
    }
    gSPTexture(b->g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
    gDPLoadTextureBlock(b->g++, sTex[t], G_IM_FMT_IA, G_IM_SIZ_16b, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP, 5, 5,
                        G_TX_NOLOD, G_TX_NOLOD);
}

/* a billboard's centre, pulled towards the eye by most of its size (so it is not cut by the ground or the roof it
   stands in: the z-buffer would slice it along them) */
static void bill_at(f32 *c, const struct Part *q, f32 s) {
    f32 d[3], l, k;
    d[0] = sE[0] - q->x, d[1] = sE[1] - q->y, d[2] = sE[2] - q->z;
    l = sqrtf(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    k = l > 1.0f ? MIN(s * 0.8f, l * 0.5f) / l : 0.0f;
    c[0] = q->x + d[0] * k, c[1] = q->y + d[1] * k, c[2] = q->z + d[2] * k;
    // (and mostly out of the ground: it rises from it -- quad() slides what is still under the street in front of it)
    c[1] = MAX(c[1], sGround + s * 0.3f);
}

/* a billboard's half axes, turned by a in the view's plane (the puffs at all angles: their overlap never lines up
   into a square) */
static void bill_axes(f32 *ax, f32 *ay, f32 s, s16 a) {
    f32 c = coss(a) * s, n = sins(a) * s;
    s32 j;
    for (j = 0; j < 3; j++) {
        ax[j] = sR[j] * c + sU[j] * n;
        ay[j] = sU[j] * c - sR[j] * n;
    }
}

static u8 u8c(f32 x) {
    return (u8) CLAMP(x, 0.0f, 255.0f);
}

/* the transparent layer: fire, smoke, sparks, flames, the flash */
static void draw_xlu(struct Batch *b) {
    s32 i, t;
    f32 c[3], ax[3], ay[3];

    gSPClearGeometryMode(b->g++, G_LIGHTING | G_FOG | G_CULL_BOTH | G_TEXTURE_GEN);
    gSPSetGeometryMode(b->g++, G_SHADE | G_SHADING_SMOOTH | G_ZBUFFER);
    gDPSetCycleType(b->g++, G_CYC_1CYCLE);
    gDPSetRenderMode(b->g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    gDPSetTextureFilter(b->g++, G_TF_BILERP);
    sPull = TRUE;
    // smoke first (behind the fire): IA puff x the shade's grey, alpha by both
    tex_load(b, T_SMOKE);
    gDPSetCombineMode(b->g++, G_CC_MODULATEIA, G_CC_MODULATEIA);
    for (i = 0; i < BOOM_PARTS; i++) {
        struct Part *q = &sPart[i];
        f32 k, s, a, grey;
        if (q->kind != K_SMOKE && q->kind != K_PUFF) {
            continue;
        }
        k = q->age / q->life;
        s = q->size * (1.0f + (q->grow - 1.0f) * (1.0f - (1.0f - k) * (1.0f - k)));
        a = (k < 0.08f ? k / 0.08f : k > 0.55f ? (1.0f - k) / 0.45f : 1.0f) * (q->kind == K_SMOKE ? 185.0f : 150.0f);
        // (fresh smoke over the fire is lit from below: brown-orange, then grey-black)
        grey = q->kind == K_SMOKE ? 40.0f + 16.0f * q->var : 76.0f;
        bill_at(c, q, s);
        bill_axes(ax, ay, s, (s16) (i * 0x2D41 + (i & 1 ? 1 : -1) * (s32) (q->age * 60.0f)));
        quad(b, c, ax, ay, q->rot, u8c(grey + 90.0f * MAX(0.0f, 1.0f - k * 5.0f)), u8c(grey + 40.0f * MAX(0.0f, 1.0f - k * 5.0f)),
             u8c(grey), u8c(a));
    }
    // the burning wreckage: flames standing on the ground (upright billboards), yellow to orange
    // (every state change after the pending quads went out: they would draw with it)
    batch_flush(b);
    gDPSetCombineMode(b->g++, G_CC_MODULATEIA, G_CC_MODULATEIA);
    for (t = T_FLAME; t < T_FLAME + 8; t++) {
        s32 loaded = FALSE;
        for (i = 0; i < BOOM_PARTS; i++) {
            struct Part *q = &sPart[i];
            f32 hr[3], l;
            if (q->kind != K_FLAME || T_FLAME + ((q->var + gE64Boom.frames / 2) & 7) != t) {
                continue;
            }
            if (!loaded) {
                tex_load(b, t);
                loaded = TRUE;
            }
            l = sqrtf(sR[0] * sR[0] + sR[2] * sR[2]);
            hr[0] = l > 0.01f ? sR[0] / l : 1.0f, hr[1] = 0.0f, hr[2] = l > 0.01f ? sR[2] / l : 0.0f;
            c[0] = q->x, c[1] = q->y + q->size * 1.3f * q->grow, c[2] = q->z;
            ax[0] = hr[0] * q->size, ax[1] = 0.0f, ax[2] = hr[2] * q->size;
            ay[0] = 0.0f, ay[1] = q->size * 1.3f * q->grow * (0.9f + 0.2f * frand()), ay[2] = 0.0f;
            quad(b, c, ax, ay, i & 1, 255, (u8) (150 + 26 * (i & 3)), (u8) (40 + 16 * (i & 3)), 235);
        }
    }
    // the fire balls: the burn smoke's billows tinted by their age (the colour x the shade) -- white-hot yellow, orange,
    // red, then dark: the fire turns into the smoke. One texture, one batch.
    batch_flush(b);
    tex_load(b, T_SMOKE);
    gDPSetCombineMode(b->g++, G_CC_MODULATEIA, G_CC_MODULATEIA);
    for (i = 0; i < BOOM_PARTS; i++) {
        // (the end of it is smoke: a sooty brown going grey -- was a dark red-brown to the end, a murky brown blob)
        static const u8 ramp[5][3] = { { 255, 236, 120 }, { 255, 166, 44 }, { 228, 92, 26 }, { 96, 58, 44 }, { 62, 60, 60 } };
        static const f32 at[5] = { 0.0f, 0.1f, 0.36f, 0.56f, 1.0f };
        struct Part *q = &sPart[i];
        f32 k, s, al, u;
        s32 j;
        if (q->kind != K_FIRE) {
            continue;
        }
        k = q->age / q->life;
        for (j = 0; j < 3 && k > at[j + 1]; j++) {
        }
        u = (k - at[j]) / (at[j + 1] - at[j]);
        u = CLAMP(u, 0.0f, 1.0f);
        s = q->size * (1.0f + (q->grow - 1.0f) * (1.0f - (1.0f - k) * (1.0f - k)));
        al = (k > 0.6f ? (1.0f - k) / 0.4f : 1.0f) * (k > 0.45f ? 245.0f - 70.0f * MIN(1.0f, (k - 0.45f) / 0.15f) : 245.0f);
        bill_at(c, q, s);
        bill_axes(ax, ay, s, (s16) (i * 0x2D41 + (i & 1 ? 1 : -1) * (s32) (q->age * 90.0f)));
        quad(b, c, ax, ay, q->rot, u8c(ramp[j][0] + (ramp[j + 1][0] - ramp[j][0]) * u),
             u8c(ramp[j][1] + (ramp[j + 1][1] - ramp[j][1]) * u), u8c(ramp[j][2] + (ramp[j + 1][2] - ramp[j][2]) * u), u8c(al));
    }
    // the core: the blast's light -- a round glow, white-hot in the middle, yellow, then orange fading out at the rim
    // (a 12-sided disc, shaded, untextured: SM64's explosion's 1-bit alpha came out a blocky square at this size), and
    // no depth test: the light of it, so the roof or the wall it sits in never cuts it straight
    tex_load(b, T_NONE);
    gDPSetRenderMode(b->g++, G_RM_AA_XLU_SURF, G_RM_AA_XLU_SURF2);
    gDPSetCombineMode(b->g++, G_CC_SHADE, G_CC_SHADE);
    for (i = 0; i < BOOM_PARTS; i++) {
        struct Part *q = &sPart[i];
        f32 k, s, al;
        u8 col[3][4];
        if (q->kind != K_CORE) {
            continue;
        }
        k = q->age / q->life;
        s = q->size * (1.0f + (q->grow - 1.0f) * (1.0f - (1.0f - k) * (1.0f - k)));
        al = (k > 0.4f ? (1.0f - k) / 0.6f : 1.0f) * 255.0f;
        bill_at(c, q, s * 0.8f);
        ax[0] = sR[0] * s, ax[1] = sR[1] * s, ax[2] = sR[2] * s;
        ay[0] = sU[0] * s, ay[1] = sU[1] * s, ay[2] = sU[2] * s;
        col[0][0] = 255, col[0][1] = u8c(255.0f - 30.0f * k), col[0][2] = u8c(240.0f - 140.0f * k), col[0][3] = u8c(al);
        col[1][0] = 255, col[1][1] = u8c(226.0f - 60.0f * k), col[1][2] = u8c(120.0f - 80.0f * k), col[1][3] = u8c(al * 0.85f);
        col[2][0] = 255, col[2][1] = u8c(140.0f - 40.0f * k), col[2][2] = 30, col[2][3] = 0;
        core_disc(b, c, ax, ay, q->rot * 0x1555, col);
    }
    batch_flush(b);
    gDPPipeSync(b->g++);
    gDPSetRenderMode(b->g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    // sparks: streaks along their flight, untextured, a hot head and a fading tail
    tex_load(b, T_NONE);
    gDPSetCombineMode(b->g++, G_CC_SHADE, G_CC_SHADE);
    for (i = 0; i < BOOM_PARTS; i++) {
        struct Part *q = &sPart[i];
        f32 k, v, l, side[3], dir[3], w;
        if (q->kind != K_SPARK) {
            continue;
        }
        k = q->age / q->life;
        v = sqrtf(q->vx * q->vx + q->vy * q->vy + q->vz * q->vz);
        if (v < 0.1f) {
            continue;
        }
        dir[0] = q->vx / v, dir[1] = q->vy / v, dir[2] = q->vz / v;
        // (across the streak: perpendicular to it and to the view)
        side[0] = dir[1] * sF[2] - dir[2] * sF[1];
        side[1] = dir[2] * sF[0] - dir[0] * sF[2];
        side[2] = dir[0] * sF[1] - dir[1] * sF[0];
        l = sqrtf(side[0] * side[0] + side[1] * side[1] + side[2] * side[2]);
        if (l < 0.01f) {
            continue;
        }
        w = q->size * (1.0f - 0.5f * k);
        side[0] *= w / l, side[1] *= w / l, side[2] *= w / l;
        l = MIN(v * 2.2f, 220.0f) * 0.5f;
        c[0] = q->x - dir[0] * l, c[1] = q->y - dir[1] * l, c[2] = q->z - dir[2] * l;
        dir[0] *= l, dir[1] *= l, dir[2] *= l;
        quad(b, c, side, dir, 0, 255, u8c(240.0f - 150.0f * k), u8c(150.0f - 140.0f * k), u8c(255.0f * (1.0f - k * k)));
    }
    sPull = FALSE;
    // the flash: a full-screen white sheet, no depth test (it fades in 8 frames)
    if (gE64Boom.frames < 9) {
        f32 a = 1.0f - (gE64Boom.frames - 1) / 8.0f, d = MAX(300.0f, gE64View.near * 1.3f + 60.0f);
        batch_flush(b);
        gDPPipeSync(b->g++);
        gDPSetRenderMode(b->g++, G_RM_XLU_SURF, G_RM_XLU_SURF2);
        c[0] = sE[0] + sF[0] * d, c[1] = sE[1] + sF[1] * d, c[2] = sE[2] + sF[2] * d;
        ax[0] = sR[0] * d * 2.0f, ax[1] = sR[1] * d * 2.0f, ax[2] = sR[2] * d * 2.0f;
        ay[0] = sU[0] * d * 1.6f, ay[1] = sU[1] * d * 1.6f, ay[2] = sU[2] * d * 1.6f;
        quad(b, c, ax, ay, 0, 255, 250, 225, u8c(a * a * 235.0f));
    }
    batch_flush(b);
    gDPPipeSync(b->g++);
    gDPSetRenderMode(b->g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
}

/* the opaque layer: the jet's pieces (flat plates, tumbling; grey, olive, charred) */
static void draw_opa(struct Batch *b) {
    static const u8 col[5][3] = { { 104, 110, 116 }, { 34, 32, 30 }, { 92, 96, 70 }, { 170, 164, 152 }, { 120, 170, 200 } };
    s32 i;

    gSPClearGeometryMode(b->g++, G_LIGHTING | G_FOG | G_CULL_BOTH | G_TEXTURE_GEN);
    gSPSetGeometryMode(b->g++, G_SHADE | G_SHADING_SMOOTH | G_ZBUFFER);
    gDPSetCycleType(b->g++, G_CYC_1CYCLE);
    gDPSetRenderMode(b->g++, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2);
    tex_load(b, T_NONE);
    gDPSetCombineMode(b->g++, G_CC_SHADE, G_CC_SHADE);
    for (i = 0; i < BOOM_PARTS; i++) {
        struct Part *q = &sPart[i];
        f32 c[3], ax[3], ay[3], ca, sa, cb, sb, lit;
        const u8 *k;
        if (q->kind != K_PIECE) {
            continue;
        }
        ca = coss(q->rot), sa = sins(q->rot), cb = coss(q->rot2), sb = sins(q->rot2);
        // (a plate turned by two angles: its axes)
        ax[0] = ca * q->size, ax[1] = 0.0f, ax[2] = -sa * q->size;
        ay[0] = sa * sb * q->size * q->grow, ay[1] = cb * q->size * q->grow, ay[2] = ca * sb * q->size * q->grow;
        c[0] = q->x, c[1] = q->y, c[2] = q->z;
        k = col[q->var >= 3 ? q->var : q->var == 1 ? 1 : (i % 3)];
        lit = 0.65f + 0.35f * ABS(cb);            // (a little shading by its tilt)
        quad(b, c, ax, ay, 0, u8c(k[0] * lit), u8c(k[1] * lit), u8c(k[2] * lit), 255);
    }
    batch_flush(b);
    gDPPipeSync(b->g++);
}

/* the opaque decal layer (drawn before the transparent one: the fire over it): the scorch (a soft black round on the ground, or on the wall it hit) */
static void draw_decal(struct Batch *b) {
    f32 c[3], ax[3], ay[3], r = 950.0f * MIN(1.0f, sClock / 8.0f), a = MIN(1.0f, sClock / 6.0f) * 225.0f;

    if (gE64Boom.kind == 2) {
        return;
    }
    gSPClearGeometryMode(b->g++, G_LIGHTING | G_FOG | G_CULL_BOTH | G_TEXTURE_GEN);
    gSPSetGeometryMode(b->g++, G_SHADE | G_SHADING_SMOOTH | G_ZBUFFER);
    gDPSetCycleType(b->g++, G_CYC_1CYCLE);
    gDPSetRenderMode(b->g++, G_RM_AA_ZB_XLU_DECAL, G_RM_AA_ZB_XLU_DECAL2);
    tex_load(b, T_SMOKE);
    gDPSetCombineMode(b->g++, G_CC_MODULATEIA, G_CC_MODULATEIA);
    if (gE64Boom.kind == 1 && ABS(sNrm[1]) < 0.7f) {
        // on the wall: in its plane, round the impact
        f32 l = sqrtf(sNrm[0] * sNrm[0] + sNrm[2] * sNrm[2]);
        f32 tx = l > 0.01f ? -sNrm[2] / l : 1.0f, tz = l > 0.01f ? sNrm[0] / l : 0.0f;
        c[0] = sNrm[0] * 6.0f, c[1] = 0.0f, c[2] = sNrm[2] * 6.0f;
        ax[0] = tx * r * 0.8f, ax[1] = 0.0f, ax[2] = tz * r * 0.8f;
        ay[0] = 0.0f, ay[1] = r * 0.8f, ay[2] = 0.0f;
        // (the breach glows first -- orange-hot where the jet went in, under the fire -- then it is a black scorch)
        {
            f32 g = CLAMP(1.0f - (sClock - 10.0f) / 50.0f, 0.0f, 1.0f);
            quad(b, c, ax, ay, 0, u8c(8.0f + 247.0f * g), u8c(6.0f + 120.0f * g), u8c(5.0f + 30.0f * g), u8c(a));
        }
    }
    // on the ground under it (the wreck burns there)
    c[0] = sNrm[0] * 220.0f, c[1] = sGround + 2.0f, c[2] = sNrm[2] * 220.0f;
    ax[0] = r, ax[1] = 0.0f, ax[2] = 0.0f;
    ay[0] = 0.0f, ay[1] = 0.0f, ay[2] = r;
    quad(b, c, ax, ay, 1, 8, 6, 5, u8c(a));
    batch_flush(b);
    gDPPipeSync(b->g++);
}

Gfx *geo_e64_boom(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    s32 layer = ((struct GraphNodeGenerated *) node)->parameter & 7, i, cmds = 0, verts = 0;
    struct Batch b;
    Gfx *dl;
    Mtx *m;
    f32 l;

    if (callContext != GEO_CONTEXT_RENDER || gE64Boom.frames == 0 || gCurGraphNodeCamera == NULL) {
        return NULL;
    }
    node->flags = (node->flags & 0xFF) | (layer << 8);
    if (layer == LAYER_OPAQUE) {
        gE64Boom.quads = 0;
    }
    // the camera (relative to the impact)
    for (i = 0; i < 3; i++) {
        sE[i] = gCurGraphNodeCamera->pos[i] - sAt[i];
        sF[i] = gCurGraphNodeCamera->focus[i] - gCurGraphNodeCamera->pos[i];
    }
    l = sqrtf(sF[0] * sF[0] + sF[1] * sF[1] + sF[2] * sF[2]);
    if (l < 0.01f) {
        return NULL;
    }
    sF[0] /= l, sF[1] /= l, sF[2] /= l;
    sR[0] = -sF[2], sR[1] = 0.0f, sR[2] = sF[0];
    l = sqrtf(sR[0] * sR[0] + sR[2] * sR[2]);
    if (l < 0.01f) {
        sR[0] = 1.0f, sR[2] = 0.0f;
    } else {
        sR[0] /= l, sR[2] /= l;
    }
    sU[0] = sR[1] * sF[2] - sR[2] * sF[1];
    sU[1] = sR[2] * sF[0] - sR[0] * sF[2];
    sU[2] = sR[0] * sF[1] - sR[1] * sF[0];
    // (the room: this layer's parts -- the opaque one only the jet's pieces, the decal one only the scorch -- plus the
    // flash; was every part in each of the three lists)
    for (i = 0; i < BOOM_PARTS; i++) {
        s32 k = sPart[i].kind;
        if (k != K_OFF && (layer == LAYER_OPAQUE ? k == K_PIECE : layer == LAYER_OPAQUE_DECAL ? FALSE : k != K_PIECE)) {
            verts += k == K_CORE ? CORE_SEG * 8 : 4;     // (a core is a disc)
        }
    }
    verts = MIN(verts, BOOM_PARTS * 4 + 2 * CORE_SEG * 8) + 8;
    {
        // never the whole display-list pool: the nodes drawn after this one (the world's, the people's, the HUD) need
        // their matrices and lists, and the engine writes a matrix into a failed allocation (a crash at address 0: a
        // street-level boom among Manhattan's towers and its dead, Dec 9 2026). Fewer quads when the pool is short.
        s32 room = (s32) (gGfxPoolEnd - (u8 *) gDisplayListHead) - BOOM_GFX_RESERVE
                   - (s32) (sizeof(Mtx) + sizeof(Gfx) * (40 + T_COUNT * 10));
        s32 most = room / (s32) (sizeof(Vtx) + sizeof(Gfx) / 2);
        if (most < 24) {
            gE64Boom.starved++;
            return NULL;
        }
        if (verts > most) {
            verts = most;
            gE64Boom.starved++;
        }
    }
    cmds = 40 + verts / 4 * 2 + T_COUNT * 10;
    dl = alloc_display_list(sizeof(Gfx) * cmds + sizeof(Vtx) * verts + sizeof(Mtx));
    if (dl == NULL) {
        return NULL;
    }
    m = (Mtx *) (dl + cmds);
    b.v = b.v0 = (Vtx *) (m + 1);
    b.vEnd = b.v + verts;
    b.g = dl;
    b.end = dl + cmds - 6;
    b.n = 0;
    guTranslate(m, sAt[0], sAt[1], sAt[2]);
    gDPPipeSync(b.g++);
    gSPMatrix(b.g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    if (layer == LAYER_OPAQUE) {
        draw_opa(&b);
    } else if (layer == LAYER_OPAQUE_DECAL) {
        draw_decal(&b);
    } else {
        draw_xlu(&b);
    }
    gSPPopMatrix(b.g++, G_MTX_MODELVIEW);
    // (the layer's own render mode back for the lists after this one: rendering_graph_node.c sets it once a layer)
    gDPPipeSync(b.g++);
    gDPSetCycleType(b.g++, G_CYC_1CYCLE);
    if (layer == LAYER_OPAQUE) {
        gDPSetRenderMode(b.g++, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2);
    } else if (layer == LAYER_OPAQUE_DECAL) {
        gDPSetRenderMode(b.g++, G_RM_AA_ZB_OPA_DECAL, G_RM_AA_ZB_OPA_DECAL2);
    } else {
        gDPSetRenderMode(b.g++, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2);
    }
    gSPTexture(b.g++, 0, 0, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetCombineMode(b.g++, G_CC_SHADE, G_CC_SHADE);
    gSPSetGeometryMode(b.g++, G_LIGHTING | G_CULL_BACK);
    gSPEndDisplayList(b.g++);
    gE64Boom.gfxFree = (s32) (gGfxPoolEnd - (u8 *) gDisplayListHead);
    return dl;
}
