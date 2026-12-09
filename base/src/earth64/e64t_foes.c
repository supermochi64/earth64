/**
 * Earth 64 temple overlay: the surveillance wing's foes -- suited agents (BPARAM1 0: quick, they punch) and masked
 * cult guards (1: slower, a long staff swung over the head). Goomba rules for Mario's blows (a stomp, a punch, a kick,
 * a ground pound: INTERACT_BOUNCE_TOP), plus the weapons' hits (e64_temple_hit_*). Every attack is telegraphed: they
 * stop and wind up first. Down for good, they leave coins in a puff.
 */
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "model_ids.h"
#include "engine/math_util.h"
#include "game/camera.h"
#include "game/interaction.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/object_helpers.h"
#include "game/spawn_sound.h"
#include "engine/behavior_script.h"
#include "game/object_list_processor.h"
#include "game/obj_behaviors.h"
#include "game/behavior_actions.h"
#include "audio/external.h"
#include "e64t.h"
#include "temple/t_layout.h"
#define o gCurrentObject

enum { F_IDLE, F_CHASE, F_WINDUP, F_STRIKE, F_RECOVER, F_HURT, F_DOWN };

struct FoeKind {
    s16 hp, windup, strikeFrames, recover;
    f32 speed, reach, lunge;
};
static const struct FoeKind sKinds[2] = {
    // (windups 20 / 26: with a player's ~10 frames to see it and a few more to move, 14 (10 after 4 kills) left no
    // time at all -- an average player lost 4 tries of 5 once the strike's 2 really applied, tqa_play.py)
    { 2, 20, 8, 22, 15.0f, 230.0f, 32.0f },     // the agent
    { 3, 26, 10, 30, 11.0f, 300.0f, 22.0f },    // the cult guard
};

static struct ObjectHitbox sFoeHitbox = {
    /* interactType: */ INTERACT_BOUNCE_TOP,
    /* downOffset: */ 0,
    /* damageOrCoinValue: */ 1,
    /* health: */ 0,
    /* numLootCoins: */ 0,
    /* radius: */ 70,
    /* height: */ 180,
    /* hurtboxRadius: */ 60,
    /* hurtboxHeight: */ 170,
};

#define sDown gE64Temple.wingDown     // (below: the foes kept down over a death; bit 31 = died in here)
static s32 foe_slot(struct Object *obj);

static void foe_damage(struct Object *obj, s32 dmg) {
    struct Object *prev = o;
    if (obj->oAction == F_DOWN || (obj->oAction == F_HURT && obj->oTimer < 6)) {
        return;
    }
    o = obj;
    o->oTHp -= dmg;
    o->oMoveAngleYaw = o->oAngleToMario;
    cur_obj_play_sound_2(SOUND_ACTION_HIT_3);
    if (t_pose(o) != NULL) {
        t_pose(o)->flash = 12;      // (the hit blink: foe_blink)
    }
    t_blood_burst(o, o->oTHp <= 0 || dmg >= 2);     // (blood, not sparks: e64t_gore.c)
    if (o->oTHp <= 0) {
        o->oAction = F_DOWN;
        o->oForwardVel = -18.0f;
        o->oVelY = 24.0f;
        cur_obj_play_sound_2(SOUND_OBJ_DYING_ENEMY1);
        cur_obj_become_intangible();
        if (gE64Temple.enemiesLeft > 0) {
            gE64Temple.enemiesLeft--;
        }
        gE64Temple.kills++;
        if (gE64Temple.area == T_AREA_WING && foe_slot(o) >= 0) {
            sDown |= 1u << foe_slot(o);
        }
    } else {
        o->oAction = F_HURT;
        o->oForwardVel = -26.0f;
        o->oVelY = 18.0f;
    }
    o->oTimer = 0;
    o = prev;
}

static s32 foe_hit(struct Object *obj, s32 kind, s32 dmg) {
    if (obj->oAction == F_DOWN) {
        return 0;
    }
    foe_damage(obj, dmg);
    if (obj->oAction == F_DOWN && kind != E64_HIT_PUNCH) {
        gE64Temple.weaponKills++;
    }
    return 1;
}

/* The attack token: one foe at a time winds up and strikes, the others hold just out of reach till it is done (they
 * still chase, and still hurt on contact). Without it two or three tells overlapped in the corridor and a player with
 * normal reactions (10 frames) lost 3-4 tries out of 5 (tests/base/tqa_play.py, 2026-12-09 QA). */
static struct Object *sToken;
static s32 sTokenAt;            // (gTFrame from which the next foe may take it: a breath between attacks)

static s32 token_free(void) {
    if (sToken == o) {
        return TRUE;
    }
    if (sToken != NULL && (!(sToken->activeFlags & ACTIVE_FLAG_ACTIVE) || !obj_has_behavior(sToken, bhvE64tFoe)
                           || (sToken->oAction != F_WINDUP && sToken->oAction != F_STRIKE))) {
        sToken = NULL;
        sTokenAt = gTFrame + 20;
    }
    return sToken == NULL && gTFrame >= sTokenAt;
}

/* Mario still at the wing's door (its entrance, or back there after a death): the foes let him look first -- up to
 * 20 s, or till he steps in. (A player who just died is not set on again the moment he lands.) */
static s32 at_door(struct MarioState *m) {
    return gE64Temple.area == T_AREA_WING && gE64Temple.frames < 30 * 20
           && ABS(m->pos[0] - T_WING_ENTRY_X) < 250.0f && ABS(m->pos[2] - T_WING_ENTRY_Z) < 250.0f;
}

/* A death in the wing keeps the foes already down: the second try is against the ones left, not all six again (an
 * average player who died with one foe standing faced six -- tqa_play.py). sDown (gE64Temple.wingDown: a death reloads
 * the level, and the overlay's statics with it): a bit per anchor (T_WING_FOE1..6),
 * kept over the room's reload after a death (his health ran out in here), cleared on a fresh entrance and when the
 * bookcase opens. */
#define WING_DIED (1u << 31)       // (Mario's health ran out in here: SM64 takes the life only in the death exit, after the reload)
static const s16 sFoeAt[6][2] = {
    { T_WING_FOE1_X, T_WING_FOE1_Z }, { T_WING_FOE2_X, T_WING_FOE2_Z }, { T_WING_FOE3_X, T_WING_FOE3_Z },
    { T_WING_FOE4_X, T_WING_FOE4_Z }, { T_WING_FOE5_X, T_WING_FOE5_Z }, { T_WING_FOE6_X, T_WING_FOE6_Z },
};

void t_wing_enter(void) {
    if (!(sDown & WING_DIED)) {
        sDown = 0;
    }
    sDown &= ~WING_DIED;
}

void t_wing_cleared(void) {
    sDown = 0;
}

static s32 foe_slot(struct Object *obj) {
    s32 i;
    for (i = 0; i < 6; i++) {
        if (ABS(obj->oHomeX - sFoeAt[i][0]) < 5.0f && ABS(obj->oHomeZ - sFoeAt[i][1]) < 5.0f) {
            return i;
        }
    }
    return -1;
}

void bhv_e64t_foe_init(void) {
    s32 kind = (o->oBhvParams >> 24) & 1;
    o->oTKind = kind;
    o->oTHp = sKinds[kind].hp;
    sToken = NULL;     // (a room (re)load: no stale holder from the last one)
    sTokenAt = 0;
    o->oGravity = -4.0f;
    o->oFriction = 0.9f;
    o->oBuoyancy = 1.3f;
    o->oWallHitboxRadius = 60.0f;
    o->oTPhase = random_float();
    o->oAction = F_IDLE;
    o->oHomeX = o->oPosX, o->oHomeZ = o->oPosZ;
    if (gE64Temple.area == T_AREA_WING && foe_slot(o) >= 0 && (sDown & (1u << foe_slot(o)))) {
        o->oAction = F_DOWN;        // (beaten before the death: gone)
        o->oTHp = 0;
        cur_obj_become_intangible();
        obj_mark_for_deletion(o);
        return;
    }
    t_rig_alloc(o);
    t_hit_register(o, foe_hit);
    gE64Temple.enemiesLeft++;
}

static void foe_pose(void) {
    struct TPose *p = t_pose(o);
    const struct FoeKind *k = &sKinds[o->oTKind];
    f32 t;
    switch (o->oAction) {
        case F_IDLE:
            t_pose_rest(p);
            p->r[J_HEAD][1] = (s16) (0x1000 * sins((s16) (o->oTimer * 0x180)));
            p->r[J_TORSO][0] = (s16) (0x100 * sins((s16) (o->oTimer * 0x300)));
            break;
        case F_CHASE:
            o->oTPhase += ABS(o->oForwardVel) * 0.0075f;
            if (o->oTPhase > 1.0f) {
                o->oTPhase -= 1.0f;
            }
            t_pose_walk(p, o->oTPhase, MIN(1.0f, ABS(o->oForwardVel) / 14.0f));
            break;
        case F_WINDUP:
            t = 0.4f * MIN(1.0f, (f32) o->oTimer / k->windup);
            if (o->oTKind == 0) t_pose_punch(p, t, o->oTAux & 1);
            else t_pose_swing(p, t * (0.55f / 0.4f));
            break;
        case F_STRIKE:
            t = 0.4f + 0.2f * MIN(1.0f, (f32) o->oTimer / k->strikeFrames);
            if (o->oTKind == 0) t_pose_punch(p, t, o->oTAux & 1);
            else t_pose_swing(p, 0.55f + (t - 0.4f) * (0.15f / 0.2f));
            break;
        case F_RECOVER:
            t = 0.6f + 0.4f * MIN(1.0f, (f32) o->oTimer / k->recover);
            if (o->oTKind == 0) t_pose_punch(p, t, o->oTAux & 1);
            else t_pose_swing(p, 0.7f + (t - 0.6f) * (0.3f / 0.4f));
            break;
        case F_HURT:
            t_pose_hurt(p, MIN(1.0f, o->oTimer / 20.0f));
            break;
        case F_DOWN:
            t_pose_down(p, MIN(1.0f, o->oTimer / 14.0f));
            break;
    }
}

void bhv_e64t_foe_loop(void) {
    struct MarioState *m = gMarioState;
    const struct FoeKind *k = &sKinds[o->oTKind];
    f32 dist = o->oDistanceToMario, dy = m->pos[1] - o->oPosY;

    if (gE64Temple.area == T_AREA_WING && gMarioState->health < 0x100) {
        sDown |= WING_DIED;
    }
    if (o->oAction != F_DOWN) {
        t_hit_register(o, foe_hit);     // (every frame: the manager's init clears the registry, whichever runs first)
    }

    cur_obj_update_floor_and_walls();
    switch (o->oAction) {
        case F_IDLE:
            o->oForwardVel = 0.0f;
            if (((dist < 1500.0f && ABS(dy) < 300.0f) || o->oTimer > 30 * 30) && !at_door(m)) {
                o->oAction = F_CHASE;
                cur_obj_play_sound_2(SOUND_OBJ_GOOMBA_ALERT);
                if (o->oTKind == 1) {
                    cur_obj_play_sound_2(SOUND_OBJ_UKIKI_CHATTER_SHORT);
                }
            }
            break;
        case F_CHASE:
            o->oMoveAngleYaw = approach_s16_symmetric(o->oMoveAngleYaw, o->oAngleToMario, 0x500);
            o->oForwardVel = approach_f32(o->oForwardVel, k->speed, 1.5f, 1.5f);
            if (!token_free()) {
                if (dist < k->reach + 90.0f) {
                    // (wait your turn: hold off, a step back when he comes in close -- a waiting foe parked at his
                    // shoulder also stood between him and the camera, test_temple.py's framing check)
                    o->oForwardVel = approach_f32(o->oForwardVel, dist < k->reach ? -7.0f : 0.0f, 3.0f, 3.0f);
                }
            } else if (dist < k->reach && ABS(dy) < 200.0f
                && ABS((s16) (o->oAngleToMario - o->oMoveAngleYaw)) < 0x1800) {
                sToken = o;
                o->oAction = F_WINDUP;
                o->oTAux++;
                // (the tell is heard too, not only seen: a foe off screen behind him winds up silently otherwise)
                cur_obj_play_sound_2(o->oTKind == 0 ? SOUND_ACTION_THROW : SOUND_ACTION_SPIN);   // (not GENERAL_SHORT_STAR: it ducks the music)
            }
            if (dist > 2600.0f) {
                o->oForwardVel = 0.0f;
            }
            break;
        case F_WINDUP:
            // the tell: stop, turn to him, wind up
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 3.0f, 3.0f);
            o->oMoveAngleYaw = approach_s16_symmetric(o->oMoveAngleYaw, o->oAngleToMario, 0x300);
            if (o->oTimer >= k->windup) {    // (no quicker tells after 4 kills any more: see sKinds)
                o->oAction = F_STRIKE;
                cur_obj_play_sound_2(SOUND_GENERAL_SWISH_AIR);
            }
            break;
        case F_STRIKE:
            o->oForwardVel = k->lunge;
            if (o->oTimer >= k->strikeFrames) {
                o->oAction = F_RECOVER;
            }
            break;
        case F_RECOVER:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 3.0f, 3.0f);
            if (o->oTimer >= k->recover) {
                o->oAction = F_CHASE;
            }
            break;
        case F_HURT:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 1.5f, 1.5f);
            if (o->oTimer >= 22) {
                o->oAction = F_CHASE;
            }
            break;
        case F_DOWN:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 1.0f, 1.0f);
            if (o->oTimer == 16) {
                t_blood_pool(o);    // (flat on the ground by now: a dark pool spreads under it)
            }
            if (o->oTimer == 45) {
                spawn_mist_particles_variable(0, 0, 90.0f);
                o->oNumLootCoins = 2;     // (the loot counts down from this: unset, no coin ever came out)
                obj_spawn_loot_yellow_coins(o, 2, 20.0f);
                cur_obj_play_sound_2(SOUND_OBJ_ENEMY_DEATH_LOW);
                t_rig_free(o);
                obj_mark_for_deletion(o);
                return;
            }
            break;
    }
    cur_obj_move_standard(-78);
    foe_pose();
    // the hit blink (SM64's: shown every other frame while it lasts)
    if (t_pose(o) != NULL && t_pose(o)->flash > 0) {
        t_pose(o)->flash--;
        if (t_pose(o)->flash & 2) {
            o->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
        } else {
            o->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
        }
    } else {
        o->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
    }

    // Mario's blows (and his contact: knocked back, hurt -- more by a strike)
    if (o->oAction != F_DOWN) {
        // (only the blow hurts -- the agent's punch 1, the guard's staff 2; bumping a foe is a shove: that contact was 28
        // of an average player's 35 hurts, tqa_play.py, against the rule that every attack is telegraphed. The agent's
        // punch at 2 cost an average player 4 tries of 5: its lunge outruns a step back.)
        sFoeHitbox.damageOrCoinValue = o->oAction == F_STRIKE ? (o->oTKind == 0 ? 1 : 2) : 0;
        sFoeHitbox.radius = o->oAction == F_STRIKE ? (o->oTKind == 0 ? 110 : 150) : 70;
        obj_set_hitbox(o, &sFoeHitbox);
        // (obj_set_hitbox copies the damage only on its first call, OBJ_FLAG_30: the strike's 2 never took, every touch
        // was the idle frame's 1. Set it here every frame.)
        o->oDamageOrCoinValue = sFoeHitbox.damageOrCoinValue;
        if (o->oInteractStatus & INT_STATUS_INTERACTED) {
            if (o->oInteractStatus & INT_STATUS_WAS_ATTACKED) {
                u32 attack = o->oInteractStatus & INT_STATUS_ATTACK_MASK;
                foe_damage(o, attack == ATTACK_GROUND_POUND_OR_TWIRL ? 2 : 1);
            }
            o->oInteractStatus = 0;
        }
    }
}
