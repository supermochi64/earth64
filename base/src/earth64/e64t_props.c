/**
 * Earth 64 temple overlay: the areas' things -- the lodge's altar, the party's panel and lights, the wing's cameras
 * and its hollow bookcase, the stair's torches, drips and rumbles, its arch, the pit's braziers, the tapes -- and
 * the rooms' animated colours (prim colour commands of the generated lists, written through KSEG1).
 */
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "model_ids.h"
#include "seq_ids.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/interaction.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/obj_behaviors.h"
#include "game/sound_init.h"
#include "game/spawn_sound.h"
#include "game/behavior_actions.h"
#include "engine/surface_load.h"
#include "surface_terrains.h"
#include "engine/behavior_script.h"
#include "audio/external.h"
#include "e64_sound.h"
#include "e64t.h"
#define o gCurrentObject
#define CLAMP_F(v, a, b) MIN(MAX((v), (a)), (b))
#include "temple/t_layout.h"

// the generated lists' animated colours and scrolls (weak: a room without one leaves it 0)
#define DYN(name) extern Gfx name[] __attribute__((weak))
DYN(t_panel_dyn_panel);
DYN(t_cctv_dyn_led);
DYN(t_brazier_dyn_coals);
DYN(t_moloch_dyn_furnace);
DYN(t_moloch_dyn_maw);
DYN(t_party_dyn_neon);
DYN(t_party_dyn_neon2);
DYN(t_party_dyn_ring);
DYN(t_party_dyn_sign);
DYN(t_party_dyn_beam);
DYN(t_wing_dyn_screen);
DYN(t_wing_dyn_tube);
DYN(t_wing_scr_scan);
DYN(t_wing_dyn_tube2);
DYN(t_wing_scr_static);
DYN(t_stair_dyn_torch);
DYN(t_stair_dyn_glow);
DYN(t_pit_dyn_lava);
DYN(t_pit_dyn_rune);
DYN(t_pit_scr_lava);
DYN(t_lodge_dyn_flame);
DYN(t_flesh_dyn_pulse);
DYN(t_flesh_dyn_veins);

static void dyn_prim(Gfx *g, s32 r, s32 gg, s32 b, s32 a) {
    if (g != NULL) {
        ((volatile u32 *) ((uintptr_t) g | 0xA0000000))[1]
            = ((u32) (r & 0xFF) << 24) | ((u32) (gg & 0xFF) << 16) | ((u32) (b & 0xFF) << 8) | (u32) (a & 0xFF);
    }
}

/* a scrolling tile: its upper-left corner (1/4 texels) */
static void dyn_scroll(Gfx *g, s32 uls, s32 ult) {
    if (g != NULL) {
        ((volatile u32 *) ((uintptr_t) g | 0xA0000000))[0]
            = (0xF2u << 24) | ((u32) (uls & 0xFFF) << 12) | (u32) (ult & 0xFFF);
    }
}

static f32 wave01(s32 t, s32 period) {
    return 0.5f + 0.5f * sins((s16) ((t % period) * 65536 / period));
}

/* (each frame, from the room's GEO_ASM) */
void t_props_dyn(void) {
    s32 t = gTFrame, k;
    switch (gE64Temple.area) {
        case T_AREA_LODGE:
            k = 200 + (s32) (55.0f * wave01(t * 7 + (t >> 2) * 3, 23));
            dyn_prim(t_lodge_dyn_flame, 255, k, k / 3, 255);
            break;
        case T_AREA_PARTY:
            t_party_dyn(t);     // (e64t_party.c: the disco lights follow the duel)
            break;
        case T_AREA_WING:
            // the monitors' flicker and their rolling scan lines, the tubes' hum, the cameras' LEDs
            k = 170 + (s32) (40 * wave01(t * 13, 31)) + ((t * 7919) % 23);
            dyn_prim(t_wing_dyn_screen, k * 3 / 4, k, k * 3 / 4, 255);
            dyn_prim(t_wing_dyn_tube, 220 + (t % 97 == 0 ? -120 : 0), 255, 230, 255);
            {
                // two tubes on the blink: steady a while, then a burst of stutters (a hash of the time, so it repeats)
                u32 hsh = (u32) (t / 3) * 2654435761u;
                s32 burst = ((t / 90) * 7 % 5) < 2 && (t % 90) < 30;
                k = burst ? ((hsh >> 27) & 1 ? 250 : 40) : ((hsh >> 24) % 61 == 0 ? 90 : 240);
                dyn_prim(t_wing_dyn_tube2, k * 7 / 8, k, k * 9 / 10, 255);
            }
            dyn_scroll(t_wing_scr_scan, 0, (t * 6) & 0xFFF);
            // the snow jumps about the texture every frame
            dyn_scroll(t_wing_scr_static, ((u32) t * 2246822519u >> 20) & 0x7C, ((u32) t * 3266489917u >> 20) & 0x7C);
            dyn_prim(t_cctv_dyn_led, (t % 40) < 20 ? 255 : 60, 20, 10, 255);
            break;
        case T_AREA_STAIR:
            k = 200 + (s32) (55.0f * wave01(t * 5 + (t >> 1), 17));
            dyn_prim(t_stair_dyn_torch, 255, k * 3 / 4, k / 4, 255);
            dyn_prim(t_stair_dyn_glow, 255, 60 + (s32) (40 * wave01(t, 90)), 20, 255);
            break;
        case T_AREA_PIT:
            // (the lava's and the runes' colours: e64t_boss.c fx_frame -- the fight's light and the circle's glow)
            dyn_scroll(t_pit_scr_lava, (t * 2) & 0xFFF, (t * 3) & 0xFFF);
            dyn_prim(t_brazier_dyn_coals, 255, 140 + (s32) (80 * wave01(t * 11, 37)), 60, 255);
            {
                // the flesh's heartbeat: it flushes bright and wet on the beat, the veins flare
                f32 h = t_heartbeat(t);
                dyn_prim(t_flesh_dyn_pulse, 210 + (s32) (45 * h), 175 + (s32) (40 * h), 185 + (s32) (40 * h), 255);
                dyn_prim(t_flesh_dyn_veins, 170 + (s32) (85 * h), 25 + (s32) (90 * h), 20 + (s32) (40 * h), 255);
            }
            break;
    }
}

/* the boss's furnace and maw (e64t_boss.c drives them) */
void t_dyn_boss(s32 furnace, s32 maw) {
    dyn_prim(t_moloch_dyn_furnace, 255, MIN(255, furnace), MIN(255, furnace / 3), 255);
    dyn_prim(t_moloch_dyn_maw, 255, MIN(255, maw), MIN(255, maw / 4), 255);
}

/* ------------------------------------------------------------------------------------ the lodge */

#define ALTAR_OPEN   100.0f   // pushed this far, Mario fits through the hole (1.5 m) beside it
#define ALTAR_MAX    150.0f   // (Mario, pushing, stands ~45 behind its west face: at 150 still over the shaft when the
                              //  lid goes -- at 240 he ended past the hole's east rim and only teetered there)

/* the shaft's lid while the altar is pushed: an invisible floor over the hole, riding on the altar's west side (from its
   west face 1.6 m out). Without it Mario, pushing, followed the altar into the strip of the hole it bared and fell in at
   ~55 units, long before the shaft is "open" (100): no jingle, no line, a bonk on the shaft's edge (tqa_play.py). It
   goes when the push is done: the floor gives under him and he drops in, the way the line promises */
static const Collision sAltarLid[] = {
    COL_INIT(),
    COL_VERTEX_INIT(4),
    COL_VERTEX(-245, 0, -80),
    COL_VERTEX(-85, 0, 80),
    COL_VERTEX(-85, 0, -80),
    COL_VERTEX(-245, 0, 80),
    COL_TRI_INIT(SURFACE_DEFAULT, 2),
    COL_TRI(0, 1, 2),
    COL_TRI(1, 0, 3),
    COL_TRI_STOP(),
    COL_END(),
};

/* (each frame, the behaviour's own collision call after this) */
static void altar_lid(void) {
    const void *own = o->collisionData;
    o->collisionData = (void *) sAltarLid;
    load_object_collision_model();
    o->collisionData = (void *) own;
}

void bhv_e64t_altar_init(void) {
    o->oTF0 = 0.0f;
    o->oTF1 = 0.0f;
    o->oTAux = 0;
    gE64Temple.altarPushed = 0.0f;
    gE64Temple.goalX = o->oPosX, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ;
}

void bhv_e64t_altar_loop(void) {
    struct MarioState *m = gMarioState;
    // (pushing: against its west face -- its own wall, or its corner, where SM64 reports no wall at all)
    f32 rx = m->pos[0] - (o->oPosX - 85.0f), rz = m->pos[2] - o->oPosZ;
    s32 wrong = FALSE;
    s32 pushing = (m->flags & MARIO_UNKNOWN_31) && !(m->action & ACT_FLAG_AIR)
                  && ((m->wall != NULL && m->wall->object == o) || (rx > -70.0f && rx < 10.0f && ABS(rz) < 120.0f))
                  && ABS(m->pos[1] - o->oPosY) < 100.0f;

    if (pushing) {
        s16 d = (s16) (m->faceAngle[1] - 0x4000);
        if (ABS(d) < 0x2000 && o->oTF0 < ALTAR_MAX) {
            // east, the way the scrape marks on the pavement go
            o->oPosX += 4.0f;
            o->oTF0 += 4.0f;
            cur_obj_play_sound_1(SOUND_ENV_METAL_BOX_PUSH);
            if ((gTFrame & 7) == 0) {
                m->particleFlags |= PARTICLE_DUST;
            }
            if (o->oTF0 >= ALTAR_OPEN && o->oTAux == 0) {
                o->oTAux = 1;
                play_puzzle_jingle();
                t_text("A hidden shaft. Something lies beneath the lodge...", 110);
            }
            o->oTimer = 0;      // (frames since the last push step: the lid waits for him to stop)
        } else if (o->oTAux == 0) {
            wrong = TRUE;       // (against a face, not facing east: the north / south / east faces all land here)
        }
    }
    if (wrong) {
        // (pushed from the north, the south or the east face: it does not move -- say so, and where to look; before,
        // only the west face ever answered, the others were a silent wall)
        if (gTFrame - o->oTF1 > 75.0f || o->oTF1 == 0.0f) {
            o->oTF1 = (f32) gTFrame;
            cur_obj_play_sound_2(SOUND_GENERAL_QUIET_POUND1);
            t_text("It won't budge this way. The scrape marks run east...", 90);
        }
    }
    gE64Temple.altarPushed = o->oTF0;
    // the lid: there until the shaft is open and he has stopped pushing a moment (or the altar is at its stop)
    if (o->oTAux < 2) {
        if (o->oTAux == 1 && (o->oTimer > 12 || o->oTF0 >= ALTAR_MAX)) {
            o->oTAux = 2;
            cur_obj_play_sound_2(SOUND_GENERAL_QUIET_POUND1);
        } else {
            altar_lid();
        }
    }
}

/* the lodge's entrance (its leaves: MODEL_T_LEAF on the 'door' anchor): arriving from the island, the camera inside
   on the shut double door; it swings open on the daylight, Mario walks in, it shuts behind him with a boom.
   gE64Temple.doorState 5 opening, 6 walking in, 7 closing, 8 shut; doorOpen 0..1 */
#define LODGE_OPEN_FRAMES   30
#define LODGE_SHUT_FRAMES   22
static s32 sDoorT;
static s32 sWalkIn;

void bhv_e64t_leaf_loop(void) {
    f32 t = gE64Temple.doorOpen, e = t * t * (3.0f - 2.0f * t);
    s16 turn = (s16) (e * 0x3A00);
    o->oFaceAngleYaw = (o->oBhvParams >> 24) == 0 ? turn : (s16) (0x8000 - turn);
    o->oMoveAngleYaw = o->oFaceAngleYaw;
}

void t_lodge_update(void) {
    struct MarioState *m = gMarioState;
    f32 dx = T_LODGE_DOOR_X, dz = T_LODGE_DOOR_Z;

    if (gE64Temple.frames <= 1 && sWarpDest.nodeId == WARP_NODE_0B) {
        // (back after a death: no entrance again, the doors stay shut)
        gE64Temple.doorState = 8;
        gE64Temple.doorOpen = 0.0f;
        sDoorT = -1;
        sWalkIn = FALSE;
    } else if (gE64Temple.frames <= 1) {
        gE64Temple.doorState = 5;
        gE64Temple.doorOpen = 0.0f;
        sDoorT = 0;
        sWalkIn = FALSE;
        t_letterbox(TRUE);
        t_hold_mario(TRUE);
        t_cam(dx + 720.0f, 240.0f, dz - 220.0f, dx - 40.0f, 150.0f, dz, 0);   // from the north: Boaz stays out of the shot
    }
    switch (gE64Temple.doorState) {
        case 5: // a beat on the shut door, then it swings open on the daylight
            sDoorT++;
            if (sDoorT == 16) {
                play_sound(SOUND_GENERAL_OPEN_WOOD_DOOR, gGlobalSoundSource);
            }
            if (sDoorT > 16) {
                gE64Temple.doorOpen = MIN(1.0f, gE64Temple.doorOpen + 1.0f / LODGE_OPEN_FRAMES);
            }
            if (sDoorT >= 16 + LODGE_OPEN_FRAMES + 8) {
                gE64Temple.doorState = 6;
                sDoorT = 0;
                t_hold_mario(FALSE);
                sWalkIn = TRUE;
                t_cam(dx + 780.0f, 220.0f, dz - 200.0f, dx + 120.0f, 130.0f, dz, 60);
            }
            break;
        case 6: // in he walks (t_mario_before pushes the stick), past the leaves
            sDoorT++;
            if (m->pos[0] > dx + 230.0f || sDoorT > 150) {
                sWalkIn = FALSE;
                gE64Temple.doorState = 7;
                sDoorT = 0;
                t_hold_mario(TRUE);
            }
            break;
        case 7: // they swing shut behind him
            sDoorT++;
            gE64Temple.doorOpen = MAX(0.0f, gE64Temple.doorOpen - 1.0f / LODGE_SHUT_FRAMES);
            if (gE64Temple.doorOpen <= 0.0f) {
                play_sound(SOUND_GENERAL_CLOSE_WOOD_DOOR, gGlobalSoundSource);
                play_sound(SOUND_GENERAL_BIG_POUND, gGlobalSoundSource);
                t_shake(1.0f);
                gE64Temple.doorState = 8;
                sDoorT = 0;
            }
            break;
        case 8: // a beat, then he is free
            if (sDoorT >= 0 && ++sDoorT == 18) {
                t_hold_mario(FALSE);
                t_letterbox(FALSE);
                t_cam_release();
                sDoorT = -1;
                // (what to do here: the room said nothing before -- tqa_play.py's "a hint within 4 s")
                t_text("A lodge. The altar has scraped the floor before... push it.", 150);
            }
            break;
    }
}

/* ------------------------------------------------------------------------------------ the party */

void bhv_e64t_panel_loop(void) {
    struct MarioState *m = gMarioState;
    if (o->oAction == 0) {
        load_object_collision_model();
        gE64Temple.goalX = o->oPosX, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ;
        if (!gTParty.crack) {
            // (whole till the duel is won: e64t_party.c cracks it)
        } else if (o->header.gfx.sharedChild != gLoadedGraphNodes[MODEL_T_PANEL]) {
            // (cracked from outside the finale: a test, a return to the room)
            o->header.gfx.sharedChild = gLoadedGraphNodes[MODEL_T_PANEL];
        } else if (m->floor != NULL && m->floor->object == o) {
            if (m->action == ACT_GROUND_POUND_LAND) {
                o->oAction = 1;
                cur_obj_play_sound_2(SOUND_GENERAL_BREAK_BOX);
                play_sound(SOUND_GENERAL_WALL_EXPLOSION, gGlobalSoundSource);
                e64_sound_reserve(0.6f, 30);
                e64_sound_duel(E64_DUEL_CRACK, NULL, 1.0f);    // (the floor bursts under him: our crack, the hollow below)
                spawn_triangle_break_particles(24, MODEL_DIRT_ANIMATION, 2.5f, 3);
                t_shake(1.0f);
                cur_obj_hide();
                gE64Temple.floorBroken = 1;
                // Mario drops through (the floor under the panel is a hole). A ground pound on the panel's edge (a
                // jump from a walk lands off-centre) left his middle over the room's floor at the hole's rim: he
                // teetered there, the way down open beside him (tqa_play.py). So he is drawn in over the hole.
                m->pos[0] = o->oPosX + CLAMP_F(m->pos[0] - o->oPosX, -25.0f, 25.0f);
                m->pos[2] = o->oPosZ + CLAMP_F(m->pos[2] - o->oPosZ, -25.0f, 25.0f);
                mario_set_forward_vel(m, 0.0f);
                set_mario_action(m, ACT_FREEFALL, 0);
            } else if (o->oTimer > 30 && o->oTAux == 0 && !(m->action & ACT_FLAG_AIR)) {
                o->oTAux = 1;
                t_text("The floor sounds hollow. Ground pound it: Z in the air.", 120);
            }
        }
    }
}

void bhv_e64t_spin_loop(void) {
    s32 kind = (o->oBhvParams >> 24) & 0xFF;
    o->oFaceAngleYaw += (s16) ((kind == 1 ? 320.0f : 192.0f) * gTParty.spin);   // (the duel spins them up)
}

/* ------------------------------------------------------------------------------------ the wing */

void bhv_e64t_cctv_loop(void) {
    // it turns to follow Mario while he is in its arc (70 degrees either side of where it is mounted to look) and
    // in range, eased; otherwise it sweeps slowly back and forth, each camera at its own phase
    s16 want = o->oAngleToMario, off;
    if (o->oTimer == 0) {
        o->oTAux = o->oFaceAngleYaw;   // (its home direction)
    }
    off = (s16) (want - o->oTAux);
    if (o->oDistanceToMario < 2200.0f && ABS(off) < 0x3200) {
        s16 d = (s16) (want - o->oFaceAngleYaw);
        o->oFaceAngleYaw += d / 6 + (d > 0 ? 0x20 : d < 0 ? -0x20 : 0);
    } else {
        s16 goal = o->oTAux + (s16) (0x1800 * sins((s16) (gTFrame * 0x100 + (s32) (o->oPosX * 8.0f))));
        o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, goal, 0x180);
    }
}

static struct ObjectHitbox sWallHitbox = {
    /* interactType: */ INTERACT_BREAKABLE,
    /* downOffset: */ 0,
    /* damageOrCoinValue: */ 0,
    /* health: */ 1,
    /* numLootCoins: */ 0,
    /* radius: */ 190,
    /* height: */ 300,
    /* hurtboxRadius: */ 190,
    /* hurtboxHeight: */ 300,
};

void bhv_e64t_wall_init(void) {
    o->oTHp = 3;
    gE64Temple.wallHits = 0;
    gE64Temple.wallOpen = 0;
}

void bhv_e64t_wall_loop(void) {
    struct MarioState *m = gMarioState;
    f32 lx, lz, dx = m->pos[0] - o->oPosX, dz = m->pos[2] - o->oPosZ;
    f32 s = sins(o->oFaceAngleYaw), c = coss(o->oFaceAngleYaw);

    lx = dx * c - dz * s;
    lz = dx * s + dz * c;      // out of its front
    gE64Temple.goalX = o->oPosX + s * 120.0f, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ + c * 120.0f;
    if (o->oAction == 0) {
        load_object_collision_model();
        obj_set_hitbox(o, &sWallHitbox);
        // (the hitbox at its front face, where Mario's blows land)
        o->oPosX += s * 40.0f, o->oPosZ += c * 40.0f;
        if (o->oInteractStatus & INT_STATUS_WAS_ATTACKED) {
            gE64Temple.wallHits++;
            if (gE64Temple.enemiesLeft > 0) {
                cur_obj_play_sound_2(SOUND_GENERAL_QUIET_POUND1);
                t_text("It's hollow... but the guards are still about.", 90);
            } else {
                o->oTHp--;
                t_shake(0.5f);
                cur_obj_play_sound_2(SOUND_GENERAL_BREAK_BOX);
                spawn_triangle_break_particles(8, MODEL_DIRT_ANIMATION, 1.5f, 0);
                if (o->oTHp <= 0) {
                    o->oAction = 1;
                    gE64Temple.wallOpen = 1;
                    t_wing_cleared();
                    play_sound(SOUND_GENERAL_WALL_EXPLOSION, gGlobalSoundSource);
                    spawn_triangle_break_particles(30, MODEL_DIRT_ANIMATION, 3.0f, 0);
                    spawn_mist_particles_variable(0, 0, 200.0f);
                    t_shake(3.0f);
                    cur_obj_hide();
                    cur_obj_become_intangible();
                    play_puzzle_jingle();
                    t_text("A secret passage. Stairs lead down into the dark...", 110);
                }
            }
        }
        o->oPosX -= s * 40.0f, o->oPosZ -= c * 40.0f;
        o->oInteractStatus = 0;
    } else if (o->oAction == 1) {
        // through the opening, on
        if (lz < -60.0f && ABS(lx) < 160.0f && ABS(m->pos[1] - o->oPosY) < 300.0f && sCurrPlayMode == 0) {
            o->oAction = 2;
            m->usedObj = o;
            level_trigger_warp(m, WARP_OP_WARP_DOOR);
        }
    }
}

void t_wing_update(void) {
    struct MarioState *m = gMarioState;
    struct ObjectNode *head = &gObjectLists[OBJ_LIST_GENACTOR];
    struct Object *obj, *wall;
    const BehaviorScript *foe = segmented_to_virtual(bhvE64tFoe);
    f32 best = 1e9f;
    s32 t = gE64Temple.frames;

    s32 standing = 0;

    if (t == 1) {
        gE64Temple.kills = 0;
    }
    // the nearest foe standing (tests, the camera); and how many stand. (enemiesLeft was only ever counted up by the
    // foes' inits and down by their deaths: after a death in here the room reloads, six new foes counted on top of the
    // ones left -- it never reached 0 again, the bookcase stayed shut for good: a soft-lock. tqa_play.py)
    for (obj = (struct Object *) head->next; obj != (struct Object *) head; obj = (struct Object *) obj->header.next) {
        if (obj->behavior == foe && obj->activeFlags != ACTIVE_FLAG_DEACTIVATED && obj->oTHp > 0) {
            f32 d = t_dist_mario(obj);
            standing++;
            if (d < best) {
                best = d;
                gE64Temple.enemyX = obj->oPosX, gE64Temple.enemyY = obj->oPosY, gE64Temple.enemyZ = obj->oPosZ;
            }
        }
    }
    gE64Temple.enemiesLeft = standing;
    if (t == 2) {
        t_text("The surveillance wing. Agents and masked guards ~ take them down.", 130);
    }
    // the last one down: a look at the hollow bookcase at the hall's end
    switch (gCurrentObject->oSubAction) {
        case 0:
            if (t > 10 && gE64Temple.enemiesLeft == 0) {
                gCurrentObject->oSubAction = 1;
                gCurrentObject->oTimer = 0;
            }
            break;
        case 1:
            if (gCurrentObject->oTimer == 20) {
                wall = cur_obj_nearest_object_with_behavior(bhvE64tWall);
                if (wall != NULL) {
                    f32 s = sins(wall->oFaceAngleYaw), c = coss(wall->oFaceAngleYaw);
                    t_hold_mario(TRUE);
                    t_letterbox(TRUE);
                    t_cam(wall->oPosX + s * 700.0f + c * 250.0f, wall->oPosY + 260.0f, wall->oPosZ + c * 700.0f - s * 250.0f,
                          wall->oPosX, wall->oPosY + 150.0f, wall->oPosZ, 40);
                    play_puzzle_jingle();
                    t_text("All quiet. That bookcase at the end of the hall... it's hollow!", 110);
                }
            }
            if (gCurrentObject->oTimer == 120) {
                t_cam_release();
                t_letterbox(FALSE);
                t_hold_mario(FALSE);
                gCurrentObject->oSubAction = 2;
            }
            break;
    }
    (void) m;
}

/* ------------------------------------------------------------------------------------ the stair */

#define TORCHES 10
static const s16 sTorch[TORCHES][3] = {
    { T_STAIR_TORCH1_X, T_STAIR_TORCH1_Y, T_STAIR_TORCH1_Z }, { T_STAIR_TORCH2_X, T_STAIR_TORCH2_Y, T_STAIR_TORCH2_Z },
    { T_STAIR_TORCH3_X, T_STAIR_TORCH3_Y, T_STAIR_TORCH3_Z }, { T_STAIR_TORCH4_X, T_STAIR_TORCH4_Y, T_STAIR_TORCH4_Z },
    { T_STAIR_TORCH5_X, T_STAIR_TORCH5_Y, T_STAIR_TORCH5_Z }, { T_STAIR_TORCH6_X, T_STAIR_TORCH6_Y, T_STAIR_TORCH6_Z },
    { T_STAIR_TORCH7_X, T_STAIR_TORCH7_Y, T_STAIR_TORCH7_Z }, { T_STAIR_TORCH8_X, T_STAIR_TORCH8_Y, T_STAIR_TORCH8_Z },
    { T_STAIR_TORCH9_X, T_STAIR_TORCH9_Y, T_STAIR_TORCH9_Z }, { T_STAIR_TORCH10_X, T_STAIR_TORCH10_Y, T_STAIR_TORCH10_Z },
};

void bhv_e64t_torch_loop(void) {
    f32 f = 1.0f + 0.12f * sins((s16) (gTFrame * 0x1300 + o->oTAux)) + 0.06f * sins((s16) (gTFrame * 0x2F00));
    cur_obj_scale(o->oTF0 * f);
    o->oAnimState = (gTFrame >> 1) & 7;
}

void bhv_e64t_drip_loop(void) {
    struct Surface *floor;
    f32 fy;
    o->oVelY -= 3.0f;
    o->oPosY += o->oVelY;
    fy = find_floor(o->oPosX, o->oPosY + 50.0f, o->oPosZ, &floor);
    if (o->oPosY <= fy) {
        // (silent: SOUND_OBJ_DIVING_IN_WATER here was a splash every ~1.5 s over the stair's music, a
        // distracting repeat; the music has its own far drips)
        obj_mark_for_deletion(o);
    } else if (o->oTimer > 120) {
        obj_mark_for_deletion(o);
    }
}

static f32 sFarBelow[3] = { 0.0f, -3000.0f, 0.0f };   // (camera space: the sounds' source)

void t_stair_update(void) {
    struct MarioState *m = gMarioState;
    s32 t = gE64Temple.frames, i;

    if (t == 1) {
        for (i = 0; i < TORCHES; i++) {
            struct Object *f = spawn_object_abs_with_rot(gCurrentObject, 0, MODEL_RED_FLAME, bhvE64tTorch, sTorch[i][0],
                                                         sTorch[i][1], sTorch[i][2], 0, 0, 0);
            if (f != NULL) {
                f->oTF0 = 2.0f;
                f->oTAux = i * 0x2345;
            }
        }
        t_text("The stair. Down, down, down...", 100);
    }
    // drips from the vault near Mario, now and then
    if ((t % 37) == 0 || (t % 53) == 0) {
        struct Object *d = spawn_object_abs_with_rot(gCurrentObject, 0, MODEL_WHITE_PARTICLE_SMALL, bhvE64tDrip,
                                                     (s16) (m->pos[0] + (random_float() - 0.5f) * 500.0f),
                                                     (s16) (m->pos[1] + 380.0f),
                                                     (s16) (m->pos[2] + (random_float() - 0.6f) * 900.0f), 0, 0, 0);
        if (d != NULL) {
            obj_scale(d, 0.6f);
        }
    }
    // a rumble deep below, every so often. (From a source far under the camera, so SM64's distance falloff turns
    // it down: at the camera itself the pound + roar stacked on the music clipped the mix every 14 s.)
    if ((t % 420) == 200) {
        t_shake(0.0f);
        play_sound(SOUND_GENERAL_QUIET_POUND2, sFarBelow);
    }
    if ((t % 420) == 210) {
        play_sound(SOUND_OBJ2_BOWSER_ROAR, sFarBelow);  // (far below: something stirs)
    }
}

void bhv_e64t_arch_loop(void) {
    struct MarioState *m = gMarioState;
    f32 dx = m->pos[0] - o->oPosX, dz = m->pos[2] - o->oPosZ;
    gE64Temple.goalX = o->oPosX, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ;
    if (o->oAction == 0 && dx * dx + dz * dz < 220.0f * 220.0f && ABS(m->pos[1] - o->oPosY) < 300.0f
        && sCurrPlayMode == 0) {
        o->oAction = 1;
        m->usedObj = o;
        level_trigger_warp(m, WARP_OP_WARP_DOOR);
    }
}

/* ------------------------------------------------------------------------------------ the pit's braziers, the tapes */

void bhv_e64t_brazier_loop(void) {
    struct MarioState *m = gMarioState;
    // (Mario set alight by its flames -- vanilla bhvFlame: a full burn, 2-3.5 wedges for touching scenery in the fight
    //  -- burns as briefly as Moloch's own fire, e64t_boss.c BURN_START)
    if ((m->action == ACT_BURNING_GROUND || m->action == ACT_BURNING_JUMP || m->action == ACT_BURNING_FALL)
        && m->marioObj->oMarioBurnTimer < 100 && t_dist_mario(o) < 300.0f) {
        m->marioObj->oMarioBurnTimer = 100;
    }
    if (o->oTimer == 0) {
        s32 k;
        for (k = 0; k < 3; k++) {
            struct Object *f = spawn_object_abs_with_rot(o, 0, MODEL_RED_FLAME, bhvFlame,
                                                         (s16) (o->oPosX + 22.0f * sins(k * 0x5555)),
                                                         (s16) (o->oPosY + 125.0f),
                                                         (s16) (o->oPosZ + 22.0f * coss(k * 0x5555)), 0, 0, 0);
            if (f != NULL) {
                obj_scale(f, 4.0f - k * 0.6f);
            }
        }
    }
}

static struct ObjectHitbox sTapesHitbox = {
    /* interactType: */ INTERACT_STAR_OR_KEY,
    /* downOffset: */ 0,
    /* damageOrCoinValue: */ 0,
    /* health: */ 0,
    /* numLootCoins: */ 0,
    /* radius: */ 90,
    /* height: */ 90,
    /* hurtboxRadius: */ 0,
    /* hurtboxHeight: */ 0,
};

void bhv_e64t_tapes_init(void) {
    o->oBhvParams = 0;   // (star index 0 of the course: the temple's one star)
    o->oHomeY = o->oPosY;
    gE64Temple.tapes = 1;
    gE64Temple.goalX = o->oPosX, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ;
}

void bhv_e64t_tapes_loop(void) {
    // it rises out of the ritual circle spinning fast in a shower of sparkles, slows, then turns and bobs like a
    // star until Mario takes it
    if (o->oTimer < 60) {
        f32 k = o->oTimer / 60.0f;
        o->oPosY = o->oHomeY + 80.0f * (1.0f - (1.0f - k) * (1.0f - k));
        o->oFaceAngleYaw += (s16) (0x1000 - 0xA00 * k);
        if ((o->oTimer & 1) == 0) {
            spawn_object(o, MODEL_SPARKLES, bhvSparkleSpawn);
        }
    } else {
        o->oFaceAngleYaw += 0x500;
        o->oPosY = o->oHomeY + 80.0f + 10.0f * sins((s16) (o->oTimer * 0x400));
        if ((o->oTimer % 6) == 0) {
            spawn_object(o, MODEL_SPARKLES, bhvSparkleSpawn);
        }
        obj_set_hitbox(o, &sTapesHitbox);
        gE64Temple.goalX = o->oPosX, gE64Temple.goalY = o->oPosY, gE64Temple.goalZ = o->oPosZ;
    }
    if (o->oInteractStatus & INT_STATUS_INTERACTED) {
        obj_mark_for_deletion(o);
        o->oInteractStatus = 0;
    }
}

/* the ways down (the lodge's shaft once the altar's lid is gone, the party's once the panel is smashed) are drops, not
   ledges: SM64 grabbed their rims -- a slow walk into the lodge's shaft climbed down and hung there, and after the
   panel's ground pound he caught the shaft's edge on the way down and hung over the void until Z (tqa_play.py, the
   party exit: 300 frames on the rim). A ledge action at an open shaft's rim lets go: he drops into its middle. */
static void shaft_no_ledge(struct MarioState *m) {
    f32 half, cx = 0.0f, cz = 0.0f, rx, rz;
    u32 a = m->action;
    if (gE64Temple.area == T_AREA_LODGE && gE64Temple.altarPushed >= ALTAR_OPEN && (a & ACT_FLAG_AIR)
        && m->pos[1] < 20.0f && ABS(m->pos[2] - T_LODGE_HOLE_Z) < 75.0f) {
        // (falling into the shaft: keep him off the altar's west face -- at its stop the face stands over the hole's east
        // rim, and his 50-unit wall check found it and ledge-grabbed him back up onto the altar)
        f32 face = T_LODGE_ALTAR_X + gE64Temple.altarPushed - 85.0f - 55.0f;
        if (m->pos[0] > face && m->pos[0] < face + 80.0f) {
            m->pos[0] = face;
        }
        if (m->pos[0] > face - 60.0f && m->vel[1] <= 0.0f) {
            // (and no carry east: walking off the lid he still had his walk's speed, and the same frame's air step
            // reached the face)
            mario_set_forward_vel(m, 0.0f);
        }
    }
    if (a != ACT_LEDGE_GRAB && a != ACT_LEDGE_CLIMB_DOWN && a != ACT_LEDGE_CLIMB_SLOW_1 && a != ACT_LEDGE_CLIMB_SLOW_2
        && a != ACT_LEDGE_CLIMB_FAST) {
        return;
    }
    if (gE64Temple.area == T_AREA_LODGE && gE64Temple.altarPushed >= ALTAR_OPEN) {
        half = 75.0f, cx = T_LODGE_HOLE_X, cz = T_LODGE_HOLE_Z;
    } else if (gE64Temple.area == T_AREA_PARTY && gE64Temple.floorBroken) {
        half = 80.0f, cx = T_PARTY_PANEL_X, cz = T_PARTY_PANEL_Z;
    } else {
        return;
    }
    rx = m->pos[0] - cx, rz = m->pos[2] - cz;
    if (ABS(rx) > half + 70.0f || ABS(rz) > half + 70.0f || m->pos[1] < -60.0f || m->pos[1] > 130.0f) {   // (130: the altar's top, 100, grabbed from the shaft)
        return;
    }
    m->pos[0] = cx + CLAMP_F(rx, -20.0f, gE64Temple.area == T_AREA_LODGE ? 0.0f : 20.0f);  // (lodge: the altar is east)
    m->pos[2] = cz + CLAMP_F(rz, -20.0f, 20.0f);
    m->pos[1] = -40.0f;
    m->vel[1] = 0.0f;
    mario_set_forward_vel(m, 0.0f);
    set_mario_action(m, ACT_FREEFALL, 0);
}

/* Mario's own step (e64_temple.c via the hooks): the tapes' text while he holds them up */
void t_mario_before(struct MarioState *m) {
    shaft_no_ledge(m);
    if (gE64Temple.area == T_AREA_PARTY) {
        t_party_mario(m);
    }
    if (sWalkIn && gE64Temple.area == T_AREA_LODGE) {
        // (the entrance: he walks in on his own, east, at a walk)
        m->intendedMag = 14.0f;
        m->intendedYaw = 0x4000;
        m->input |= INPUT_NONZERO_ANALOG;
        m->input &= ~(INPUT_UNKNOWN_5 | INPUT_A_PRESSED | INPUT_B_PRESSED | INPUT_Z_PRESSED | INPUT_Z_DOWN);  // (5: "no stick")
    }
    if (gE64Temple.tapes == 1 && (m->action == ACT_STAR_DANCE_EXIT || m->action == ACT_STAR_DANCE_NO_EXIT
                                  || m->action == ACT_STAR_DANCE_WATER)) {
        gE64Temple.tapes = 2;
        t_text("You found the secret video tapes. Now get them out of here.", 170);
    }
}
