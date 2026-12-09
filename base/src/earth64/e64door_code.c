/* Earth 64: the temple's door on the island -- its logic, in its own segment "e64door" (sm64.ld.patch: with the
 * leaves' display lists, loaded into the pool only by a map with the door: e64_temple_door_prepare). Every map's pool
 * would pay for resident code; this costs only the door's map.
 *
 * Two bronze leaves in the landmark's arch (tools/landmarks/models/lsj_temple.mjs: the doorway, a dark way in behind
 * it) slide apart into the wall as Mario comes up, like the Shoggoth hack's sliding doors: eased (they speed up and
 * brake: heavy; quicker the smaller the map's scale makes them), a stone grind while they move, a thud when they stop.
 * Through the open door Mario walks into the dark (the door's warp, node 0x0D); coming back out (node 0x0C) he walks out
 * of the dark through the open door and it slides shut behind him. The door's camera frames both.
 *
 * POSITION-INDEPENDENT: it runs wherever the pool put the segment, so (base/build.sh checks the object's relocations)
 *   - no static or global data of its own: the state is resident (gE64Door, gE64Temple);
 *   - no call to a function of this file (static helpers are always_inline), no switch (jump tables);
 *   - float constants through K(): built from an immediate (lui + mtc1: their low 16 bits zero, e.g. 0.296875 for
 *     0.3), not loaded from .rodata.cst4 as GCC does.
 * Calls into the resident game (jal) and its globals (lui/addiu) are absolute and fine.
 */
#pragma GCC optimize("Os", "no-jump-tables")
#include <ultra64.h>
#include "sm64.h"
#include "engine/math_util.h"
#include "game/camera.h"
#include "game/level_update.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/spawn_sound.h"
#include "audio/external.h"
#include "e64_temple.h"
#include "e64_door.h"
#define o gCurrentObject
#define INLINE static inline __attribute__((always_inline))
// a float constant from an immediate (lui: its low 16 bits zero) -- GCC would load it from .rodata
#define K(x) door_k(x)
INLINE f32 door_k(f32 x) {
    union { f32 f; u32 u; } c = { x };
    f32 r;
    __asm__("mtc1 %1, %0" : "=f"(r) : "r"(c.u));
    return r;
}

// the door frame, metres (door.mjs DOOR; lx across, lz out of the facade)
#define DOOR_HALF_W   K(1.796875f)     // (1.8: the grand door 3.6 m wide, 6.8 m to the crown, three steps up a landing)
#define DOOR_RECESS   K(0.296875f)     // (0.3) the leaves' face, in from the facade
#define DOOR_DEEP     K(5.5f)          // the dark way in (the vestibule's 3 m, then 2.5 m behind its black end)

/* a point in the door's frame (lx, lz metres; h units up) */
INLINE void door_point(f32 *v, f32 lx, f32 lz, f32 h) {
    f32 k = K(100.0f) * gE64Door.scale, sn = sins(gE64Temple.doorYaw), cs = coss(gE64Temple.doorYaw);
    v[0] = gE64Temple.doorX + (lx * cs + lz * sn) * k;
    v[1] = gE64Temple.doorY + h;
    v[2] = gE64Temple.doorZ + (lz * cs - lx * sn) * k;
}

void e64_door_init(void) {
    s32 param = o->oBhvParams & 0xFFFF;

    if (param == 0) {
        param = 100;
    }
    gE64Door.scale = (f32) param / K(100.0f);
    o->oBhvParams = E64_TEMPLE_NODE_DOOR << 16;   // (level_trigger_warp reads the node from here)
    obj_scale(o, gE64Door.scale);
    gE64Temple.doorState = 1;
    gE64Temple.doorOpen = 0.0f;
    gE64Temple.doorYaw = o->oFaceAngleYaw;
    gE64Door.vel = 0.0f;
    gE64Door.walk = 0;
    gE64Door.cam = 0;
    gE64Door.hold = 0;
    if (gE64Door.out) {
        // out of the temple: Mario stands in the dark behind the open door (e64_load_blob's node 0x0C); out he walks
        gE64Door.out = FALSE;
        gE64Temple.doorState = 9;
        gE64Temple.doorOpen = K(1.0f);
        gE64Door.cam = 1;
    }
}

void e64_door_loop(void) {
    struct MarioState *m = gMarioState;
    f32 k = K(100.0f) * gE64Door.scale, x = m->pos[0] - o->oPosX, z = m->pos[2] - o->oPosZ;
    f32 sn = sins(o->oFaceAngleYaw), cs = coss(o->oFaceAngleYaw);
    f32 lx = (x * cs - z * sn) / k, lz = (x * sn + z * cs) / k, dy = m->pos[1] - o->oPosY;
    f32 r = K(50.0f) / k, e = gE64Temple.doorOpen, v = gE64Door.vel, target, reach = MAX(K(6.0f) * k, K(700.0f));
    f32 a = K(1.0f) / (K(420.0f) * sqrtf(gE64Door.scale));
    f32 alx = ABS(lx);
    s16 face = (s16) (m->faceAngle[1] - (o->oFaceAngleYaw + 0x8000));
    s32 st = gE64Temple.doorState, wants;
    s32 near = lz > -DOOR_RECESS && alx < K(4.0f) && x * x + z * z < reach * reach && ABS(dy) < K(300.0f);
    s32 fits = alx * k + K(30.0f) <= e * K(174.0f) * gE64Door.scale;  // (the gap: his middle, his shoulders)

    // (a seamless world moves everything when its frame moves: the tests and the camera read where the door is now)
    gE64Temple.doorX = o->oPosX, gE64Temple.doorY = o->oPosY, gE64Temple.doorZ = o->oPosZ;
    if (sCurrPlayMode != 0) {
        return;
    }
    // Mario wants in: near it and facing it (or right in front of it); a while without, it shuts
    wants = near && (ABS(face) < 0x3000 || lz < K(1.0f));
    gE64Door.away = wants ? 0 : MIN(gE64Door.away + 1, 100);
    target = gE64Door.away < 20 ? K(1.0f) : 0.0f;
    if (st == 4) {
        // in he goes (the warp's fade): walked along the axis into the dark
        target = K(1.0f);
        gE64Door.walkYaw = atan2s(o->oPosZ - cs * (DOOR_DEEP + K(1.0f)) * k - m->pos[2],
                                  o->oPosX - sn * (DOOR_DEEP + K(1.0f)) * k - m->pos[0]);
    } else if (st == 9) {
        // out of the dark: walked out through the open door; clear of the leaves, they shut behind him
        target = K(1.0f);
        gE64Door.walk = o->oTimer > 10 ? 2 : 0;
        gE64Door.walkYaw = o->oFaceAngleYaw;
        if (lz > r - DOOR_RECESS + K(0.1484375f)) {
            st = 10;
            target = 0.0f;
        }
    } else if (st == 10) {
        // (after the way out) shutting behind him while he walks on to the landing's edge
        target = 0.0f;
        if (gE64Door.walk && lz > r + K(1.0f)) {
            gE64Door.walk = 0;
        }
        if (e <= 0.0f && v == 0.0f) {
            st = 1;
            gE64Door.hold = 12;
        } else if (!gE64Door.walk && ABS(face) < 0x3000) {
            st = 2;     // (he turns back to it: it opens again)
            gE64Door.hold = 1;
        }
    } else {
        // 1 shut, 2 moving, 3 open: in through it when it is open wide enough for him
        st = e >= K(1.0f) ? 3 : (target > 0.0f || e > 0.0f) ? 2 : 1;
        // (the door's camera glides in as the leaves start to part, and lets go when he turns away; it keeps behind
        //  him on the way up, then settles on the door: the landing's palms and the stair's tree out of its picture)
        if (wants && st > 1) {
            if (gE64Door.cam == 0) {
                gE64Door.cam = 2;
            }
            gE64Door.hold = 0;
        } else if (gE64Door.cam > 0 && gE64Door.hold == 0) {
            gE64Door.hold = 1;
        }
        if (fits && lz < r * K(0.5f) - DOOR_RECESS && alx < DOOR_HALF_W && !(m->action & ACT_FLAG_AIR)) {
            st = 4;
            gE64Door.walk = 1;
            gE64Door.hold = 0;
            gE64Door.cam = MAX(gE64Door.cam, 2);
            m->usedObj = o;
            level_trigger_warp(m, WARP_OP_WARP_DOOR);
        }
    }
    // the slide: speeding up and braking, reversible midway
    if (e != target || v != 0.0f) {
        f32 dir = target > e ? K(1.0f) : -K(1.0f), left = (target - e) * dir;
        if (v == 0.0f && left > K(0.19921875f)) {
            cur_obj_play_sound_2(dir > 0.0f ? SOUND_GENERAL_STAR_DOOR_OPEN : SOUND_GENERAL_STAR_DOOR_CLOSE);
        }
        cur_obj_play_sound_1(SOUND_ENV_METAL_BOX_PUSH);
        v += (v * dir > 0.0f && v * v > K(2.0f) * a * left) ? -dir * a : dir * a;
        v = MIN(MAX(v, -K(24.0f) * a), K(24.0f) * a);
        e += v;
        if ((e - target) * dir >= 0.0f) {
            e = target;
            cur_obj_play_sound_2(e > K(0.5f) ? SOUND_GENERAL_QUIET_POUND1 : SOUND_GENERAL_CLOSE_IRON_DOOR);
            v = 0.0f;
        }
    }
    // not open wide enough for him: the leaves stop him (a wall at their face)
    if ((st < 4 || st == 10) && !fits && lz < r - DOOR_RECESS && lz > -K(0.890625f) && alx < DOOR_HALF_W) {
        f32 p = (r - DOOR_RECESS - lz) * k;
        m->pos[0] += sn * p, m->pos[2] += cs * p;
        vec3f_copy(&m->marioObj->oPosX, m->pos);
        vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
    }
    if (gE64Door.hold > 0 && --gE64Door.hold == 0) {
        gE64Door.cam = 0;   // (a beat on the shut door, then the player's camera again)
    }
    gE64Temple.doorState = st;
    gE64Temple.doorOpen = e;
    gE64Temple.doorCam = gE64Door.cam;
    gE64Door.vel = v;
}

/* (camera.c through e64_temple_camera) going in and coming out: the eye out in front, a little to the side and up,
   looking into the doorway and at Mario. It glides there (Lakitu's own easing on top); on the way out it is put there
   at once (in the fade) */
s32 e64_door_camera(struct Camera *c) {
    struct MarioState *m = gMarioState;
    f32 k = K(100.0f) * gE64Door.scale, d = MAX(K(13.0f) * k, K(600.0f)), h = MAX(K(1.59375f) * k, K(140.0f)), eye[3], foc[3];
    s32 i;

    if (gE64Door.cam <= 0) {
        return FALSE;
    }
    // (behind him while he is still on his way: the eye backs off with him)
    d = MAX(d, ((m->pos[0] - gE64Temple.doorX) * sins(gE64Temple.doorYaw) + (m->pos[2] - gE64Temple.doorZ) * coss(gE64Temple.doorYaw))
                   + K(0.4453125f) * d);
    door_point(eye, K(0.296875f) * d / k, K(0.953125f) * d / k, h + MAX(K(2.375f) * k, K(110.0f)));
    door_point(foc, 0.0f, -K(0.3984375f), K(2.875f) * k);
    for (i = 0; i < 3; i++) {
        foc[i] = (foc[i] + m->pos[i] + (i == 1 ? K(80.0f) : 0.0f)) * K(0.5f);
        if (gE64Door.cam == 1) {
            c->pos[i] = gLakituState.curPos[i] = gLakituState.goalPos[i] = gLakituState.pos[i] = eye[i];
            c->focus[i] = gLakituState.curFocus[i] = gLakituState.goalFocus[i] = gLakituState.focus[i] = foc[i];
        } else {
            c->pos[i] += (eye[i] - c->pos[i]) * K(0.099609375f);
            c->focus[i] += (foc[i] - c->focus[i]) * K(0.19921875f);
        }
    }
    c->yaw = c->nextYaw = atan2s(c->pos[2] - c->focus[2], c->pos[0] - c->focus[0]);
    gE64Door.cam++;
    return TRUE;
}

/* (mario.c before his step, through e64_temple_before_mario_step) the door walks him in / out: the stick pushed along
   its axis; no jumps, punches or crouches */
void e64_door_walk(struct MarioState *m) {
    if (gE64Door.walk) {
        m->input = (m->input & ~(INPUT_UNKNOWN_5 | INPUT_A_PRESSED | INPUT_A_DOWN | INPUT_B_PRESSED | INPUT_Z_PRESSED
                                 | INPUT_Z_DOWN)) | INPUT_NONZERO_ANALOG;
        m->intendedMag = K(14.0f);
        m->intendedYaw = gE64Door.walkYaw;
    }
}
