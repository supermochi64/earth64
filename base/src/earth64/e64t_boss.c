/**
 * Earth 64 temple overlay: Moloch, the bronze idol of the pit (docs/knowledge/landmarks/lsj_temple_easter_egg.md).
 *
 *   asleep   seated on its throne; Mario walks in -> the intro: the camera swings round to it, the eyes kindle,
 *            the bronze cracks, it stands up (framed whole), roars, speaks ("Looks like a new sacrifice arrived."),
 *            looks down at Mario from on high, and the camera eases back behind him (a second try after a death:
 *            a short version, "Back for more, little sacrifice?")
 *   phase I  (15..11) arm slams with a shockwave ring to jump; fire-breath sweeps
 *   phase II (10..6)  + summoned fire columns under Mario (a glowing mark first); two rings; quicker tells
 *   phase III (5..1)  + charges across the pit (into the wall: stunned long), three rings, a double sweep, the floor
 *            erupting round Mario; quickest; the final music
 *   each phase is darker (the pit's vertex light scaled down: t_fx) and the ritual circle in the middle glows hotter
 *   and throbs faster, lighting the floor round it; a phase change is a fury (a roar, the light dropping, the music
 *   ducked and swelling back)
 *   the final blow: a long hitstop, a white flash, silence; it staggers, bursts, kneels, crumbles while the light
 *   comes back; THE SECRET VIDEO TAPES rise from the ritual circle
 *
 * It takes damage only while staggered (after a slam, after a charge into the wall): kneeling, its furnace belly
 * low and open -- punch / kick / dive / ground pound it (2, 3 for a ground pound or a dive), the weapons too
 * (e64_temple_hit_*: katana 2, shotgun 1). A hit: hitstop, a flash of the furnace, a roar, the stagger ends.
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
#include "game/spawn_sound.h"
#include "engine/behavior_script.h"
#include "game/object_list_processor.h"
#include "game/obj_behaviors.h"
#include "game/behavior_actions.h"
#include "game/sound_init.h"
#include "audio/external.h"
#include "e64_hud.h"
#include "e64_weapons.h"
#include "e64t.h"
#define o gCurrentObject
#include "temple/t_layout.h"

void t_dyn_boss(s32 furnace, s32 maw);

#define BOSS_HP     15
#define HP_P2       10          // phase II from here down
#define HP_P3       5           // phase III
#define BS          1.35f       // the model's scale (models.mjs moloch scale): its reach and heights
#define ARENA_R     1750.0f     // the boss keeps inside this (units from the pit's centre)
#define WALL_R      1850.0f     // a charge that reaches this hits the wall

/* fairness (2026-12-09 QA: tests/base/play_moloch.py, an average player's bot, must win the first try with more than
   half its health; temple.md "Difficulty"). Every hit 1-2 wedges, a soft knock-back and a grace after it */
#define HURT_RING   1           // wedges: a shockwave ring (was 2)
#define HURT_SLAM   2           // the fists' impact (was 3)
#define HURT_CHARGE 2           // (was 3)
#define HURT_BULK   1           // walking into it (was 2)
#define HURT_GRACE  60          // frames Mario blinks after a hit (was 40, under a hard knock-back of ~110 frames)
#define BURN_START  100         // its fire's burn starts this far into SM64's 160 (oMarioBurnTimer): ~1 wedge, not 2.5-4.5
#define CHARGE_R    (220.0f * BS)   // a charge hits within this of its middle (was 300 x BS)
#define BULK_R      (200.0f * BS)   // touching it (was 240 x BS)
#define SLAM_R      230.0f      // the fists' impact hurts within this (was 320: 833 units out from its middle, cornered at
                                //  8 m there was no way out); the ring from it is the thing to jump

enum { B_ASLEEP, B_INTRO, B_P1, B_P2, B_P3, B_DYING, B_DEAD };   // gE64Temple.bossPhase
enum {
    A_WALK, A_SLAM_UP, A_SLAM_DOWN, A_STAGGER, A_BREATH_IN, A_BREATH, A_SUMMON, A_CHARGE_PREP, A_CHARGE, A_STUN,
    A_HIT, A_ROAR, A_FURY
};

/* the phases' knobs (I, II, III): the fight gets quicker, denser and darker */
static const struct {
    f32 tell;       // the tells' length (x frames)
    f32 light;      // the pit's light (1: the lair's own baked light)
    f32 glow;       // the ritual circle's glow (0..1)
    s16 pulse;      // its throb's period (frames)
    s16 window;     // a slam's stagger window (frames; the charge's stun: + 40)
    s8 rings;       // a slam's shockwave rings
    s8 columns;     // a summon's fire columns
    s8 sweeps;      // a breath's sweeps (2: there and back)
    s8 every;       // a breath's fireball every this many frames
    s16 rain;       // the floor erupts round Mario every this many frames (0: never)
} sPh[3] = {
    { 1.00f, 0.82f, 0.36f, 64, 95, 1, 0, 1, 3, 0 },
    { 0.80f, 0.58f, 0.66f, 40, 76, 2, 4, 1, 2, 0 },
    { 0.64f, 0.36f, 1.00f, 26, 60, 3, 5, 2, 3, 90 },
};

static struct {
    struct Object *obj;
    s32 action, timer, freeze, nextAttack, attacks;
    f32 kneel;          // 0 standing .. 1 kneeling (the weak point low)
    f32 stand;          // 0 seated .. 1 standing
    f32 jaw;            // 0 shut .. 1 wide
    f32 armsUp;         // the slam's raise 0..1
    s16 breathYaw;      // the fire's sweep
    s32 furnace, flash;
    f32 camEye[3];
    s32 camInit;
    f32 camBack;            // the fight camera's distance behind Mario (grows until the idol fits)
    s32 enraged;
    s32 retry;          // a second try (Mario came back after a death): the short intro
    s32 combo;          // phase III: a missed charge charges again, a stagger he did not use turns into a breath
    s32 rainAt;         // the next eruption (gTFrame)
} sB;

/* the idol's sounds (docs/knowledge/engineering/sound.md, "Moloch's pit audio QA"): it fights 1900-2900 units from the
   camera, where SM64's distance loss put its sounds 7 dB down, under the music, and behind nearer sounds in their
   banks (one channel each) -- so they come from sNear (where it stands, pulled in to SND_NEAR from the camera: the pan
   kept, -2 dB instead of -7; at full volume they clipped) and go first in their banks. Its roars and its hurt sound
   outrank each other's leftovers: a request from the same source with a lower priority than the sound still on its
   bank is dropped (the hurt roar never sounded under KING_BOBOMB_DAMAGE). The inhale (the breath's tell, a quiet
   sample) ducks the music while it sounds */
#define SND_NEAR    1200.0f
static Vec3f sNear;
#define FIRST(s)    ((s) | SOUND_NO_PRIORITY_LOSS)
#define SND_ROAR    FIRST(SOUND_ARG_LOAD(SOUND_BANK_OBJ2, 0x04, 0x60, SOUND_DISCRETE))     // OBJ2_BOWSER_ROAR
#define SND_DAMAGE  FIRST(SOUND_ARG_LOAD(SOUND_BANK_OBJ2, 0x42, 0x60, SOUND_DISCRETE))     // OBJ2_KING_BOBOMB_DAMAGE
#define SND_INHALE  FIRST(SOUND_ARG_LOAD(SOUND_BANK_OBJ, 0x08, 0x80, SOUND_LOWER_BACKGROUND_MUSIC | SOUND_DISCRETE))
/* its booms (a slam's impact, a charge into the wall) in GENERAL2: in GENERAL they held the bank's one channel 40-52
   frames just as the window opened, and the katana's swing (GENERAL_SWISH_AIR) was dropped -- a silent cut */
#define SND_BOOM    FIRST(SOUND_GENERAL2_BOBOMB_EXPLOSION)
#define SND_EXPLODE SOUND_ARG_LOAD(SOUND_BANK_GENERAL2, 0x60, 0x80, SOUND_DISCRETE)   // GENERAL2_BOWSER_EXPLODE, over a boom
/* a fire's mark (a column's, the rain's: the eruption's tell) first in OBJ: a rain mark lit on the frame of a charge's
   crash lost the bank to the THWOMP and was never heard (its eruption 21 frames later came unannounced) */
#define SND_MARK    FIRST(SOUND_ARG_LOAD(SOUND_BANK_OBJ, 0x55, 0xB0, SOUND_DISCRETE))      // OBJ_FLAME_BLOWN

#define PH (gE64Temple.bossPhase >= B_P3 ? 2 : gE64Temple.bossPhase == B_P2 ? 1 : 0)

/* ------------------------------------------------------------------------------------ helpers */

static f32 tell(void) {   // the tells' length by phase: quicker as it weakens
    return sPh[PH].tell;
}

static void hurt_mario(s32 wedges, f32 fromX, f32 fromZ) {
    struct MarioState *m = gMarioState;
    // (not while he is still knocked back or burning: no hit stacked on the last one)
    if (m->invincTimer > 0 || (m->action & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE)) || m->action == ACT_WAITING_FOR_DIALOG
        || sCurrPlayMode != 0) {
        return;
    }
    m->hurtCounter += 4 * wedges;
    m->invincTimer = HURT_GRACE;
    m->faceAngle[1] = atan2s(fromZ - m->pos[2], fromX - m->pos[0]);
    m->vel[1] = 28.0f;
    m->forwardVel = -30.0f;
    set_mario_action(m, ACT_BACKWARD_AIR_KB, 0);    // (soft: the hard one kept him on his back ~3.5 s)
    play_sound(SOUND_MARIO_ATTACKED, m->marioObj->header.gfx.cameraToObject);
    t_shake(0.5f);
}

static f32 dist2d(f32 ax, f32 az, f32 bx, f32 bz) {
    f32 dx = ax - bx, dz = az - bz;
    return sqrtf(dx * dx + dz * dz);
}

/* the furnace door (the weak point), from the pose: high in its chest standing, low and forward kneeling */
static void weak_point(f32 *x, f32 *y, f32 *z) {
    struct Object *b = sB.obj;
    f32 fwd = BS * (95.0f + 120.0f * sB.kneel), h = BS * (390.0f - 230.0f * sB.kneel - 130.0f * (1.0f - sB.stand));
    *x = b->oPosX + sins(b->oFaceAngleYaw) * fwd;
    *y = b->oPosY + h;
    *z = b->oPosZ + coss(b->oFaceAngleYaw) * fwd;
}

/* a fire (bhvE64tFire): kind 0 a breath's fireball (vx, vz), 1 a summoned column under Mario, 2 a burst (no harm) */
static struct Object *spawn_fire(s32 kind, f32 x, f32 y, f32 z, f32 vx, f32 vy, f32 vz) {
    struct Object *f = spawn_object_abs_with_rot(sB.obj, 0, kind == 2 ? MODEL_EXPLOSION : MODEL_RED_FLAME, bhvE64tFire,
                                                 (s16) x, (s16) y, (s16) z, 0, 0, 0);
    if (f != NULL) {
        f->oTKind = kind;
        f->oVelX = vx, f->oVelY = vy, f->oVelZ = vz;
        f->oTF0 = y;
    }
    return f;
}

static struct ObjectHitbox sFireHitbox = {
    /* interactType: */ INTERACT_FLAME,
    /* downOffset: */ 0,
    /* damageOrCoinValue: */ 2,
    /* health: */ 0,
    /* numLootCoins: */ 0,
    /* radius: */ 60,
    /* height: */ 90,
    /* hurtboxRadius: */ 50,
    /* hurtboxHeight: */ 80,
};

/* its hit box in units, not times the sprite's scale (obj_set_hitbox multiplies: a pillar at scale 8 burnt Mario
   960 units out while its flame was drawn 200 wide, a landed fireball 224 out of 80) */
static void fire_hitbox(f32 r, f32 h, f32 down) {
    obj_set_hitbox(o, &sFireHitbox);
    o->hitboxRadius = r, o->hitboxHeight = h, o->hitboxDownOffset = down;
}

void bhv_e64t_fire_loop(void) {
    struct Surface *floor;
    f32 fy;
    o->oAnimState = (o->oTimer >> 1) & 7;
    switch (o->oTKind) {
        case 0: // a fireball of the breath: flies, drops, burns on the ground a while
            if (o->oAction == 0) {
                o->oPosX += o->oVelX, o->oPosY += o->oVelY, o->oPosZ += o->oVelZ;
                o->oVelY -= 1.2f;
                obj_scale(o, 3.2f);
                fy = find_floor(o->oPosX, o->oPosY + 100.0f, o->oPosZ, &floor);
                if (o->oPosY <= fy) {
                    o->oPosY = fy;
                    o->oAction = 1;
                    o->oTimer = 0;
                }
            } else {
                obj_scale(o, 3.0f * (1.0f - o->oTimer / 70.0f) + 0.2f);
                if (o->oTimer > 70) {
                    obj_mark_for_deletion(o);
                }
            }
            fire_hitbox(o->oAction == 0 ? 70.0f : 22.0f * o->header.gfx.scale[0], o->oAction == 0 ? 140.0f : 45.0f * o->header.gfx.scale[0],
                        o->oAction == 0 ? 70.0f : 0.0f);
            break;
        case 1: // a summoned column: a small flickering mark (the tell), then a roaring pillar
            if (o->oTimer < (s32) (34 * tell())) {
                obj_scale(o, 1.2f + 0.4f * sins((s16) (o->oTimer * 0x1800)));
                if (o->oTimer == 0) {
                    cur_obj_play_sound_2(SND_MARK);
                }
                cur_obj_become_intangible();
            } else if (o->oTimer < (s32) (34 * tell()) + 42) {
                f32 k = MIN(1.0f, (o->oTimer - 34 * tell()) / 6.0f);
                obj_scale(o, 2.0f + 6.0f * k);
                if (o->oTimer < (s32) (34 * tell()) + 24) {    // (a continuous sound: asked for every frame it sounds)
                    cur_obj_play_sound_2(SOUND_AIR_BOWSER_SPIT_FIRE);
                }
                cur_obj_become_tangible();
                fire_hitbox(22.0f * o->header.gfx.scale[0], 260.0f, 0.0f);
            } else {
                obj_mark_for_deletion(o);
            }
            break;
        case 2: // a burst on the dying idol (no harm)
            obj_scale(o, 1.0f + o->oTimer * 0.12f);
            o->oAnimState = o->oTimer >> 1;
            if (o->oTimer > 16) {
                obj_mark_for_deletion(o);
            }
            break;
    }
    if (o->oInteractStatus & INT_STATUS_INTERACTED) {
        // (it set Mario alight: a short burn, then a moment's grace)
        gMarioState->marioObj->oMarioBurnTimer = BURN_START;
        gMarioState->invincTimer = MAX(gMarioState->invincTimer, 45);
    }
    o->oInteractStatus = 0;
}

/* a slam's shockwave: a ring running out from the impact; Mario on the ground where it passes is hurt (jump it) */
void bhv_e64t_wave_loop(void) {
    struct MarioState *m = gMarioState;
    f32 r = 60.0f + o->oTimer * o->oTF1, d;
    obj_scale_xyz(o, r / 100.0f, 1.0f + 0.3f * sins((s16) (o->oTimer * 0x1000)), r / 100.0f);
    d = dist2d(m->pos[0], m->pos[2], o->oPosX, o->oPosZ);
    if (o->oAction == 0 && d > r - 70.0f && d < r + 40.0f && m->pos[1] < o->oPosY + 55.0f) {
        o->oAction = 1;
        hurt_mario(HURT_RING, o->oPosX, o->oPosZ);
    }
    if (r > 2400.0f) {
        obj_mark_for_deletion(o);
    }
}

/* ------------------------------------------------------------------------------------ the pit's light, the circle */

/* The fight darkens the pit phase by phase and the ritual circle in its middle glows hotter. The rooms are lit by
   their baked vertex colours (no fog, no lights), so the light is those colours scaled: every vertex of the pit, the
   lair's dressing and (half as much) the idol, from a copy of the baked colours taken when the pit comes in (the
   overlay's own .bss: a death reloads the level and unpacks the overlay again). A change of light is written in
   sweeps of FX_CHUNK vertices a frame (CPU ~1 ms; nothing for the RSP). The emissive materials (white vertices: the
   lava, the runes, the embers, the furnace) are left alone. The floor round the circle gets the circle's glow added
   every frame (sGlow*), throbbing quicker each phase. The arrays are found by walking the models' display lists. */
extern Gfx t_pit_dl_1[], t_pit_dyn_rune[], t_pit_dyn_lava[];
extern Gfx t_skelwall_dl_1[], t_skelwall_dl_4[], t_skelwall_far_dl_4[], t_skelwall_helm_dl_1[], t_skelwall_helm_dl_4[],
    t_skelwall_helm_far_dl_4[], t_skelwall_horns_dl_1[], t_skelwall_horns_dl_4[], t_skelwall_horns_far_dl_4[],
    t_flesh_dl_1[], t_flesh_far_dl_4[], t_gibbet_dl_1[], t_gibbet_dl_4[], t_gibbet_far_dl_4[], t_hanger_dl_1[],
    t_hanger_dl_4[], t_hanger_far_dl_4[], t_brazier_dl_1[], t_moloch_m_pelvis_dl_1[], t_moloch_m_torso_dl_1[],
    t_moloch_m_head_dl_1[], t_moloch_m_jaw_dl_1[], t_moloch_m_uarm_l_dl_1[], t_moloch_m_farm_l_dl_1[],
    t_moloch_m_thigh_l_dl_1[], t_moloch_m_shin_l_dl_1[], t_moloch_m_uarm_r_dl_1[], t_moloch_m_farm_r_dl_1[],
    t_moloch_m_thigh_r_dl_1[], t_moloch_m_shin_r_dl_1[];

enum { FXK_ROOM, FXK_DRESS, FXK_IDOL };     // the room and the idol keep their white (emissive) vertices
static Gfx *const sFxLists[] = {
    t_pit_dl_1,
    t_skelwall_dl_1, t_skelwall_dl_4, t_skelwall_far_dl_4, t_skelwall_helm_dl_1, t_skelwall_helm_dl_4,
    t_skelwall_helm_far_dl_4, t_skelwall_horns_dl_1, t_skelwall_horns_dl_4, t_skelwall_horns_far_dl_4, t_flesh_dl_1,
    t_flesh_far_dl_4, t_gibbet_dl_1, t_gibbet_dl_4, t_gibbet_far_dl_4, t_hanger_dl_1, t_hanger_dl_4, t_hanger_far_dl_4,
    t_brazier_dl_1,
    t_moloch_m_pelvis_dl_1, t_moloch_m_torso_dl_1, t_moloch_m_head_dl_1, t_moloch_m_jaw_dl_1, t_moloch_m_uarm_l_dl_1,
    t_moloch_m_farm_l_dl_1, t_moloch_m_thigh_l_dl_1, t_moloch_m_shin_l_dl_1, t_moloch_m_uarm_r_dl_1,
    t_moloch_m_farm_r_dl_1, t_moloch_m_thigh_r_dl_1, t_moloch_m_shin_r_dl_1,
};
#define FX_ROOM_LISTS 1
#define FX_DRESS_LISTS 19           // (the lists before the idol's)
#define FX_MAXV 17400
#define FX_SPANS 24
#define FX_GLOW 900
#define FX_CHUNK 4500
#define GLOW_R0 640.0f              // the floor's glow: full inside this, none past GLOW_R1
#define GLOW_R1 1180.0f

/* the copies live past the overlay's image, in the pool's top it owns while the temple runs (e64_temple_load takes
   [0x80600000, RAM's end)): not in its .bss -- 70 KB of zeros cost ~8 KB of ROM even packed */
extern u8 _e64templeSegmentEnd[];
static u32 *sFxOrig;                // the baked colours (rgba), FX_MAXV
static u16 *sGlowIdx;               // the floor's vertices round the circle (into the room's span) ...
static u8 *sGlowW;                  // ... and how much of the glow each gets (0..255), FX_GLOW each
static struct { u32 lo, hi; s32 kind, at; } sSpan[FX_SPANS];   // vertex arrays: [lo, hi) addresses, at = sFxOrig index
static struct {
    s32 spans, verts, glows, saved;
    f32 light, lightGoal, applied;  // the pit's light (1: baked), where it eases to, what the last sweep wrote
    s32 sweep;                      // the running sweep's next vertex (-1: none)
    f32 sweepLight;
    f32 glow, glowGoal, flare;      // the circle: its glow, where it eases to, a flash on top (decays)
    f32 pulse;                      // the throb now (0..1)
    s32 white;                      // the final blow's white flash (frames left)
    f32 flames;                     // the braziers' flames' size now (x their own)
} sFx;

static void fx_span(Gfx *dl, s32 kind) {
    Gfx *g = segmented_to_virtual(dl);
    u32 lo = 0xFFFFFFFF, hi = 0;
    s32 i, k;
    for (i = 0; i < 60000; i++, g++) {
        u32 w0 = g->words.w0, op = w0 >> 24;
        if (op == G_ENDDL) {
            break;
        }
        if (op == G_VTX) {
            u32 a = g->words.w1, n = (w0 >> 12) & 0xFF;
            if (a < 0x80000000) {
                a = (u32) (uintptr_t) segmented_to_virtual((void *) (uintptr_t) a);
            }
            lo = MIN(lo, a);
            hi = MAX(hi, a + n * sizeof(Vtx));
        }
    }
    if (hi <= lo) {
        return;
    }
    for (k = 0; k < sFx.spans; k++) {   // (the same array: one span)
        if (sSpan[k].kind == kind && lo <= sSpan[k].hi && hi >= sSpan[k].lo) {
            sSpan[k].lo = MIN(lo, sSpan[k].lo), sSpan[k].hi = MAX(hi, sSpan[k].hi);
            return;
        }
    }
    if (sFx.spans < FX_SPANS) {
        sSpan[sFx.spans].lo = lo, sSpan[sFx.spans].hi = hi, sSpan[sFx.spans].kind = kind;
        sFx.spans++;
    }
}

static void fx_put(Vtx *v, u32 c, s32 k) {     // the colour c scaled by k / 256 (uncached: the RSP reads RAM)
    u32 r = ((c >> 24) * k) >> 8, g = (((c >> 16) & 0xFF) * k) >> 8, b = (((c >> 8) & 0xFF) * k) >> 8;
    *(volatile u32 *) ((uintptr_t) &v->v.cn[0] | 0xA0000000) = (r << 24) | (g << 16) | (b << 8) | (c & 0xFF);
}

/* (the pit comes in) the arrays found and their colours copied, once per overlay load; then the baked light back */
static void fx_init(void) {
    s32 i, k, n;
    if (!sFx.saved) {
        sFxOrig = (u32 *) (((uintptr_t) _e64templeSegmentEnd + 15) & ~15);
        sGlowIdx = (u16 *) (sFxOrig + FX_MAXV);
        sGlowW = (u8 *) (sGlowIdx + FX_GLOW);
        if ((uintptr_t) (sGlowW + FX_GLOW) > 0x80800000) {
            return;     // (no room: the light stays as baked)
        }
        sFx.spans = 0;
        for (i = 0; i < (s32) ARRAY_COUNT(sFxLists); i++) {
            fx_span(sFxLists[i], i < FX_ROOM_LISTS ? FXK_ROOM : i < FX_DRESS_LISTS ? FXK_DRESS : FXK_IDOL);
        }
        n = 0;
        for (k = 0; k < sFx.spans; k++) {
            s32 cnt = (sSpan[k].hi - sSpan[k].lo) / sizeof(Vtx);
            Vtx *v = (Vtx *) (uintptr_t) sSpan[k].lo;
            if (n + cnt > FX_MAXV) {
                sSpan[k].hi = sSpan[k].lo + (FX_MAXV - n) * sizeof(Vtx);
                cnt = FX_MAXV - n;
            }
            sSpan[k].at = n;
            for (i = 0; i < cnt; i++) {
                sFxOrig[n + i] = *(u32 *) &v[i].v.cn[0];
            }
            n += cnt;
            if (sSpan[k].kind == FXK_ROOM) {
                // the floor round the circle: its glow's vertices
                for (i = 0; i < cnt && sFx.glows < FX_GLOW; i++) {
                    f32 x = v[i].v.ob[0] - T_PIT_CENTRE_X, z = v[i].v.ob[2] - T_PIT_CENTRE_Z, r = sqrtf(x * x + z * z);
                    if (r < GLOW_R1 && v[i].v.ob[1] < T_PIT_CENTRE_Y + 120 && (sFxOrig[n - cnt + i] & 0xFFFFFF00) != 0xFFFFFF00) {
                        sGlowIdx[sFx.glows] = i;
                        sGlowW[sFx.glows] = (u8) (255.0f * MIN(1.0f, (GLOW_R1 - r) / (GLOW_R1 - GLOW_R0)));
                        sFx.glows++;
                    }
                }
            }
        }
        sFx.verts = n;
        sFx.saved = TRUE;
    }
    sFx.light = sFx.lightGoal = 1.0f;
    sFx.applied = 0.0f;         // (a sweep at 1: the baked light back, whatever an earlier visit left)
    sFx.sweep = -1;
    sFx.glow = sFx.glowGoal = 0.12f;
    sFx.flare = 0.0f;
    sFx.white = 0;
    sFx.flames = 1.0f;
}

/* the braziers' flames gutter as the light goes (their scale, x the change since the last time) */
static void fx_flames(f32 want) {
    struct ObjectNode *head = &gObjectLists[OBJ_LIST_LEVEL];
    const BehaviorScript *flame = segmented_to_virtual(bhvFlame);
    struct Object *obj;
    f32 k = want / sFx.flames;
    for (obj = (struct Object *) head->next; obj != (struct Object *) head; obj = (struct Object *) obj->header.next) {
        if (obj->behavior == flame && obj->activeFlags != ACTIVE_FLAG_DEACTIVATED) {
            obj_scale(obj, obj->header.gfx.scale[1] * k);
        }
    }
    sFx.flames = want;
}

static void fx_prim(Gfx *g, s32 r, s32 gg, s32 b) {
    ((volatile u32 *) ((uintptr_t) g | 0xA0000000))[1]
        = ((u32) MIN(255, r) << 24) | ((u32) MIN(255, gg) << 16) | ((u32) MIN(255, b) << 8) | 0xFF;
}

/* each frame (the boss's loop, before its hitstop): the light eased, swept, the circle's throb and the floor's glow */
static void fx_frame(void) {
    s32 t = gTFrame, per = sPh[PH].pulse, i, k, left;
    f32 ph, in;
    if (!sFx.saved) {
        return;
    }
    sFx.light = approach_f32(sFx.light, sFx.lightGoal, 0.006f, 0.004f);
    sFx.glow = approach_f32(sFx.glow, sFx.glowGoal, 0.012f, 0.008f);
    sFx.flare *= 0.9f;
    if (gE64Temple.bossPhase < B_P1 || gE64Temple.bossPhase > B_P3) {
        per = 90;
    }
    ph = (f32) (t % per) / per;
    if (PH == 2 && gE64Temple.bossPhase <= B_P3) {
        // (phase III: a racing heartbeat, lub-dub)
        sFx.pulse = MAX(0.0f, MAX(1.0f - ABS(ph - 0.08f) / 0.1f, 0.75f * (1.0f - ABS(ph - 0.36f) / 0.1f)));
    } else {
        sFx.pulse = 0.5f + 0.5f * sins((s16) (ph * 65536.0f));
    }
    in = sFx.glow * (0.5f + 0.5f * sFx.pulse) + sFx.flare;
    // the runes and the seven-pointed star: dull red, then orange, then white hot at the peaks
    fx_prim(t_pit_dyn_rune, 100 + (s32) (155.0f * MIN(1.0f, in * 1.4f)), 12 + (s32) (200.0f * in * in),
            6 + (s32) (110.0f * in * in * in));
    {
        // the lava's light dims with the rest, but less (the pit burns on)
        f32 lk = 0.55f + 0.45f * sFx.light, w = 0.5f + 0.5f * sins((s16) ((t * 3 % 70) * 65536 / 70));
        s32 kk = (s32) ((180.0f + 75.0f * w) * lk);
        fx_prim(t_pit_dyn_lava, (s32) (255 * (0.75f + 0.25f * lk)), kk / 2, kk / 6);
    }
    // a sweep: the light written over all the arrays, FX_CHUNK vertices a frame
    if (sFx.sweep < 0 && ABS(sFx.light - sFx.applied) > 0.012f) {
        sFx.sweep = 0;
        sFx.sweepLight = sFx.light;
    }
    if (sFx.sweep >= 0) {
        left = FX_CHUNK;
        for (k = 0; k < sFx.spans && left > 0; k++) {
            s32 cnt = (sSpan[k].hi - sSpan[k].lo) / sizeof(Vtx), at = sSpan[k].at, kind = sSpan[k].kind;
            Vtx *v = (Vtx *) (uintptr_t) sSpan[k].lo;
            s32 lk = (s32) (256.0f * (kind == FXK_IDOL ? 1.0f - 0.5f * (1.0f - sFx.sweepLight) : sFx.sweepLight));
            if (sFx.sweep >= at + cnt) {
                continue;
            }
            for (i = sFx.sweep - at; i < cnt && left > 0; i++, left--) {
                u32 c = sFxOrig[at + i];
                if (kind == FXK_DRESS || (c & 0xFFFFFF00) != 0xFFFFFF00) {
                    fx_put(&v[i], c, lk);
                }
            }
            sFx.sweep = at + i;
        }
        if (sFx.sweep >= sFx.verts) {
            sFx.sweep = -1;
            sFx.applied = sFx.sweepLight;
        }
    }
    // the floor round the circle: lit by it (the baked colour at the light now, plus the glow in red-orange)
    if (sFx.spans > 0 && sSpan[0].kind == FXK_ROOM) {
        Vtx *v = (Vtx *) (uintptr_t) sSpan[0].lo;
        s32 lk = (s32) (256.0f * (sFx.sweep >= 0 ? sFx.sweepLight : sFx.applied > 0.0f ? sFx.applied : 1.0f));
        // (red-hot, not lit: the glow adds red and takes green / blue away, else the tan floor turns peach)
        s32 gr = (s32) (240.0f * MIN(1.3f, in)), gg = (s32) (34.0f * in * in), gb = (s32) (4.0f * in);
        s32 cool = (s32) (190.0f * MIN(1.0f, in));
        for (k = 0; k < sFx.glows; k++) {
            u32 c = sFxOrig[sGlowIdx[k]], w = sGlowW[k];
            s32 lgb = lk - ((lk * ((cool * (s32) w) >> 8)) >> 8);
            s32 r = ((((c >> 24) & 0xFF) * lk) >> 8) + ((gr * (s32) w) >> 8);
            s32 g = ((((c >> 16) & 0xFF) * lgb) >> 8) + ((gg * (s32) w) >> 8);
            s32 b = ((((c >> 8) & 0xFF) * lgb) >> 8) + ((gb * (s32) w) >> 8);
            *(volatile u32 *) ((uintptr_t) &v[sGlowIdx[k]].v.cn[0] | 0xA0000000)
                = ((u32) MIN(255, r) << 24) | ((u32) MIN(255, g) << 16) | ((u32) MIN(255, b) << 8) | (c & 0xFF);
        }
    }
    if ((t & 7) == 0 && ABS(sFx.flames - (0.5f + 0.5f * sFx.light)) > 0.02f) {
        fx_flames(0.5f + 0.5f * sFx.light);
    }
    if (sFx.white > 0) {
        sFx.white--;
    }
}

/* the HUD under the plate and the subtitles (e64t_main.c t_hud): the darkness closing in at the picture's edges, the
   final blow's white flash */
void t_pit_hud(void) {
    if (!sFx.saved) {
        return;
    }
    f32 a = MIN(0.72f, (1.0f - sFx.light) * 1.1f + (PH == 2 && gE64Temple.bossPhase <= B_P3 ? 0.08f * sFx.pulse : 0.0f));
    if (a > 0.02f) {
        u32 dk = (u32) (a * 255.0f), c0 = 0x00000000 | dk, c1 = 0x00000000;
        f32 w = 74.0f, hh = 60.0f;
        hud_quad(0, 0, SCREEN_WIDTH, 0, SCREEN_WIDTH, hh, 0, hh, c0, c0, c1, c1);
        hud_quad(0, SCREEN_HEIGHT - hh, SCREEN_WIDTH, SCREEN_HEIGHT - hh, SCREEN_WIDTH, SCREEN_HEIGHT, 0, SCREEN_HEIGHT,
                 c1, c1, c0, c0);
        hud_quad(0, 0, w, 0, w, SCREEN_HEIGHT, 0, SCREEN_HEIGHT, c0, c1, c1, c0);
        hud_quad(SCREEN_WIDTH - w, 0, SCREEN_WIDTH, 0, SCREEN_WIDTH, SCREEN_HEIGHT, SCREEN_WIDTH - w, SCREEN_HEIGHT,
                 c1, c0, c0, c1);
    }
    if (sFx.white > 0) {
        u32 wa = (u32) (MIN(1.0f, sFx.white / 10.0f) * 230.0f);
        hud_rect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, 0xFFF0E000 | wa, 0xFFF0E000 | wa);
    }
}

/* ------------------------------------------------------------------------------------ taking hits */

static void boss_take(s32 dmg) {
    struct Object *b = sB.obj;
    gE64Temple.bossHp -= dmg;
    gE64Temple.hits++;
    sB.freeze = 7;                              // hitstop
    sB.flash = 18;
    t_shake(2.0f);
    play_sound(gE64Temple.bossHp > 0 ? SND_DAMAGE : SND_ROAR, sNear);  // (the last: its death roar)
    play_sound(FIRST(SOUND_ACTION_HIT), sNear);
    {
        // the furnace bleeds: molten embers and dark blood thrown out of the wound (e64t_gore.c)
        f32 wx, wy, wz;
        weak_point(&wx, &wy, &wz);
        t_blood_molten(wx, wy, wz, b->oFaceAngleYaw);
    }
    if (gE64Temple.bossHp <= 0) {
        // the final blow: everything stops (a long hitstop, Mario held where he lands), a white flash, the music cut
        // dead under the blast, the circle flaring white hot -- then the collapse
        gE64Temple.bossHp = 0;
        gE64Temple.bossPhase = B_DYING;
        sB.action = A_HIT;
        sB.timer = -1;      // (the loop's count brings it to 0: dying() starts at its frame 0)
        sB.freeze = 26;
        sFx.white = 14;
        sFx.flare = 1.6f;
        sFx.glowGoal = 0.0f;
        fadeout_level_music(4);
        play_sound(SND_EXPLODE, gGlobalSoundSource);
        t_shake(3.0f);
        t_hold_mario(TRUE);
        return;
    }
    {
        // (a coin flies out of the wound to its side, out of the next slam's lane: a wedge back)
        s16 cy = b->oFaceAngleYaw + ((gE64Temple.hits & 1) ? 0x3000 : -0x3000);
        struct Object *c = spawn_object_abs_with_rot(b, 0, MODEL_YELLOW_COIN, bhvSingleCoinGetsSpawned,
                                                     (s16) (b->oPosX + sins(cy) * 620.0f), (s16) b->oPosY,
                                                     (s16) (b->oPosZ + coss(cy) * 620.0f), 0, 0, 0);
        if (c != NULL) {
            c->oCoinBaseVelY = 10.0f;
        }
    }
    // a hit ends the stagger: it rises roaring
    sB.action = A_HIT;
    sB.timer = 0;
    gE64Temple.staggered = 0;
}

/* the weapons (e64_temple_hit_*): the katana 2, a shotgun blast 1, only on the open furnace (while it kneels); the
   bronze otherwise takes them with a clang and sparks (and stops the pellets) */
static s32 sClangAt;
static s32 boss_hit(struct Object *obj, s32 kind, UNUSED s32 dmg) {
    if (gE64Temple.bossPhase < B_P1 || gE64Temple.bossPhase > B_P3 || sB.freeze > 0) {
        return gE64Temple.bossPhase >= B_P1 && gE64Temple.bossPhase <= B_P3;
    }
    if (!gE64Temple.staggered) {
        if (gTFrame - sClangAt > 6) {
            sClangAt = gTFrame;
            play_sound(FIRST(SOUND_GENERAL_METAL_POUND), sNear);  // (METAL_BONK: quiet, lost to the blade's)
            spawn_object(obj, MODEL_SPARKLES, bhvCoinSparkles);
        }
        return 1;
    }
    gE64Temple.weaponHits++;
    boss_take(kind == E64_HIT_KATANA ? 2 : 1);
    return 1;
}

/* Mario's blows on the furnace while it kneels */
static void mario_blows(void) {
    struct MarioState *m = gMarioState;
    f32 wx, wy, wz, dx, dy, dz;
    if (!gE64Temple.staggered || !(m->action & ACT_FLAG_ATTACKING) || ACT_E64_WEAPON_IS(m->action)) {
        return;     // (the katana's cuts land through e64_temple_hit_sphere: boss_hit)
    }
    weak_point(&wx, &wy, &wz);
    dx = m->pos[0] - wx, dy = m->pos[1] + 80.0f - wy, dz = m->pos[2] - wz;
    if (dx * dx + dy * dy + dz * dz < 230.0f * 230.0f) {
        s32 heavy = m->action == ACT_GROUND_POUND || m->action == ACT_DIVE || m->action == ACT_GROUND_POUND_LAND;
        boss_take(heavy ? 3 : 2);
        // Mario bounces off the hot bronze
        m->faceAngle[1] = atan2s(wz - m->pos[2], wx - m->pos[0]);
        m->vel[1] = 40.0f;
        m->forwardVel = -30.0f;
        set_mario_action(m, ACT_BACKWARD_AIR_KB, 0);
        m->invincTimer = 30;
    }
}

/* ------------------------------------------------------------------------------------ the pose */

static void boss_pose(void) {
    struct TPose *p = t_pose(sB.obj);
    s32 t = sB.timer;
    f32 st = sB.stand, kn = sB.kneel, au = sB.armsUp;
    s16 d;

    t_pose_rest(p);
    // seated (st 0): hips low, thighs forward, shins down, hands on the knees; standing (st 1): upright
    p->lift = -125.0f * (1.0f - st) - 110.0f * kn;
    p->r[J_LLEG][0] = p->r[J_RLEG][0] = (s16) (-0x4000 * (1.0f - st) - 0x2A00 * kn);
    p->r[J_LSHIN][0] = p->r[J_RSHIN][0] = (s16) (0x4000 * (1.0f - st) + 0x4800 * kn);
    p->r[J_TORSO][0] = (s16) (0x400 * (1.0f - st) + 0x1C00 * kn);
    // the arms: seated, offered forward; the slam raises them over the head; kneeling, the fists on the ground
    p->r[J_LARM][0] = p->r[J_RARM][0] = (s16) (-0x3000 * (1.0f - st) - 0x7000 * au - 0x2000 * kn);
    // (out from the sides: turned in, the forearms sank into the belly and the hands into the thighs; over the head
    // they come in a little)
    p->r[J_LARM][2] = (s16) (0x900 - 0x1000 * au);
    p->r[J_RARM][2] = (s16) (-0x900 + 0x1000 * au);
    p->r[J_LFORE][0] = p->r[J_RFORE][0] = (s16) (-0x1000 * (1.0f - st) - 0x800 * au);
    p->r[J_JAW][0] = (s16) (0x1800 * sB.jaw);
    p->r[J_HEAD][0] = (s16) (-0x600 * sB.jaw + 0x800 * kn);
    if (sB.action == A_WALK && st > 0.9f) {
        // a heavy stride
        f32 ph = (t % 48) / 48.0f;
        d = (s16) (0x1200 * sins((s16) (ph * 65536)));
        p->r[J_LLEG][0] += -d, p->r[J_RLEG][0] += d;
        p->r[J_LSHIN][0] += (s16) (0x1400 * MAX(0.0f, coss((s16) (ph * 65536))));
        p->r[J_RSHIN][0] += (s16) (0x1400 * MAX(0.0f, -coss((s16) (ph * 65536))));
        p->r[J_LARM][0] += d / 2, p->r[J_RARM][0] -= d / 2;
        p->r[J_TORSO][1] = d / 3;
    }
    if (sB.action == A_BREATH || sB.action == A_BREATH_IN) {
        p->r[J_HEAD][1] = (s16) (sB.breathYaw - sB.obj->oFaceAngleYaw);
    }
    if (sB.action == A_CHARGE || sB.action == A_CHARGE_PREP) {
        p->r[J_TORSO][0] += 0x1400;
        p->r[J_HEAD][0] += 0x1000;   // horns first
    }
}

/* ------------------------------------------------------------------------------------ the fight */

static void face_mario(s16 rate) {
    struct Object *b = sB.obj;
    b->oFaceAngleYaw = approach_s16_symmetric(b->oFaceAngleYaw, b->oAngleToMario, rate);
    b->oMoveAngleYaw = b->oFaceAngleYaw;
}

static void step_sound(void) {
    if ((sB.timer % 24) == 12) {
        play_sound(FIRST(SOUND_OBJ_BOWSER_WALK), sNear);
        t_shake(0.0f);
    }
}

static void start_breath(void) {
    sB.action = A_BREATH_IN;
    sB.timer = 0;
    play_sound(SND_INHALE, sNear);
}

static void start_charge(void) {
    sB.action = A_CHARGE_PREP;
    sB.timer = 0;
    play_sound(SND_ROAR, sNear);
}

/* the next attack. I: slams (near) and breaths (far); II: + a summon every fourth; III: slam, charge, summon, a
   breath there and back, charge -- a far Mario is charged */
static void pick_attack(void) {
    s32 ph = gE64Temple.bossPhase, r;
    f32 d = sB.obj->oDistanceToMario;
    sB.attacks++;
    sB.timer = 0;
    if (ph >= B_P3) {
        r = sB.attacks % 5;
        if (r == 1 || r == 4 || d > 1500.0f) {
            start_charge();
        } else if (r == 2) {
            sB.action = A_SUMMON;
        } else if (r == 0 || d < 800.0f) {
            sB.action = A_SLAM_UP;
        } else {
            start_breath();
        }
        return;
    }
    r = sB.attacks % 4;
    if (ph >= B_P2 && r == 2) {
        sB.action = A_SUMMON;
    } else if (r == 0 || d < 900.0f) {
        sB.action = A_SLAM_UP;
    } else {
        start_breath();
    }
}

/* phase II (enraged) or III (the last fury: its own music, tools/music/moloch.mjs): a fury first (A_FURY) -- it rears
   up roaring, the circle flares, the light drops a step, the music ducks and swells back (III: it stops dead, two
   heartbeats of silence, then the final theme) */
static void next_phase(s32 phase) {
    struct Object *b = sB.obj;
    gE64Temple.bossPhase = phase;
    if (phase == B_P2) {
        t_text("Moloch is enraged. The light is dying!", 80);
        seq_player_lower_volume(SEQ_PLAYER_LEVEL, 12, 30);
    } else {
        t_text("Moloch's last fury. It charges ~ make it hit the wall!", 90);
        fadeout_level_music(10);
    }
    sFx.lightGoal = sPh[PH].light;
    sFx.glowGoal = sPh[PH].glow;
    sB.action = A_FURY;
    sB.timer = -1;
    sB.combo = 0;
    sB.rainAt = gTFrame + 150;
    // (a heart at Mario's height: at 300 he had to jump into it, a frame of a spin; walking through it heals)
    spawn_object_abs_with_rot(b, 0, MODEL_HEART, bhvRecoveryHeart, 0, 70, 600, 0, 0, 0);
}

static void fight(void) {
    struct Object *b = sB.obj;
    struct MarioState *m = gMarioState;
    f32 k = tell(), dx, dz, r;
    s32 t = sB.timer;

    gE64Temple.staggered = sB.action == A_STAGGER || sB.action == A_STUN;
    switch (sB.action) {
        case A_WALK:
            sB.kneel = approach_f32(sB.kneel, 0.0f, 0.06f, 0.06f);
            sB.armsUp = approach_f32(sB.armsUp, 0.0f, 0.08f, 0.08f);
            sB.jaw = approach_f32(sB.jaw, 0.0f, 0.1f, 0.1f);
            face_mario(0x280);
            if (b->oDistanceToMario > 700.0f) {
                b->oForwardVel = approach_f32(b->oForwardVel, 9.0f / k, 1.0f, 1.0f);
                step_sound();
            } else {
                b->oForwardVel = approach_f32(b->oForwardVel, 0.0f, 1.0f, 1.0f);
            }
            if (t > (s32) ((PH == 2 ? 40 : 50) * k)) {
                b->oForwardVel = 0.0f;
                pick_attack();
            }
            break;

        case A_SLAM_UP: // the tell: both arms up over the head, a growl
            if (t < (s32) (20 * k)) {
                face_mario(0x200);      // (then it is committed: the last ~0.4 s a step aside clears the fists)
            }
            sB.armsUp = MIN(1.0f, t / (30.0f * k));
            sB.jaw = 0.3f * sB.armsUp;
            if (t == 1) {
                play_sound(FIRST(SOUND_OBJ_KING_BOBOMB), sNear);
            }
            if (t >= (s32) (32 * k)) {
                sB.action = A_SLAM_DOWN;
                sB.timer = 0;
            }
            break;

        case A_SLAM_DOWN: // down they come: the impact, the ring
            sB.armsUp = MAX(0.0f, 1.0f - t / 5.0f);
            sB.kneel = MIN(1.0f, t / 5.0f);
            if (t == 5) {
                f32 ix = b->oPosX + sins(b->oFaceAngleYaw) * 380.0f * BS, iz = b->oPosZ + coss(b->oFaceAngleYaw) * 380.0f * BS;
                struct Object *w = spawn_object_abs_with_rot(b, 0, MODEL_T_WAVE, bhvE64tWave, (s16) ix, (s16) b->oPosY + 5,
                                                             (s16) iz, 0, 0, 0);
                if (w != NULL) {
                    w->oTF1 = 26.0f;    // (every phase: was 26 / tell, 40.6 in III -- seen 10 frames late it was on him)
                }
                {
                    // (II: two rings, the second slower -- jump twice; III: a third, slower: three jumps, each its
                    //  own beat)
                    static const f32 speed[3] = { 26.0f, 17.0f, 11.5f };
                    s32 n;
                    for (n = 1; n < sPh[PH].rings; n++) {
                        w = spawn_object_abs_with_rot(b, 0, MODEL_T_WAVE, bhvE64tWave, (s16) ix, (s16) b->oPosY + 5, (s16) iz, 0, 0, 0);
                        if (w != NULL) {
                            w->oTF1 = speed[n];
                        }
                    }
                }
                sFx.flare = MIN(1.4f, sFx.flare + 0.55f);      // (the circle flares with each blow)
                play_sound(FIRST(SOUND_OBJ_THWOMP), sNear);
                play_sound(SND_BOOM, sNear);
                t_shake(3.0f);
                spawn_fire(2, ix, b->oPosY + 40.0f, iz, 0, 0, 0);
                // standing on it: hurt
                if (dist2d(m->pos[0], m->pos[2], ix, iz) < SLAM_R && m->pos[1] < b->oPosY + 200.0f) {
                    hurt_mario(HURT_SLAM, ix, iz);
                }
            }
            if (t >= 8) {
                sB.action = A_STAGGER;
                sB.timer = 0;
            }
            break;

        case A_STAGGER: // fists stuck in the floor, the furnace low and open: the window
        case A_STUN:
            sB.kneel = 1.0f;
            sB.armsUp = 0.0f;
            sB.furnace = 255;
            if (t == 14 && sB.action == A_STAGGER) {    // (the fists stuck: after the THWOMP, which held its bank)
                play_sound(FIRST(SOUND_OBJ_BOWSER_TAIL_PICKUP), sNear);
            }
            if (t >= sPh[PH].window + (sB.action == A_STUN ? 40 : 0) && !(gE64Temple.test & 1)) {
                sB.action = A_ROAR;
                sB.timer = 0;
            }
            break;

        case A_HIT: // hit in the furnace: a flinch, a roar, up again
            sB.kneel = approach_f32(sB.kneel, 0.0f, 0.04f, 0.04f);
            sB.jaw = t < 30 ? 1.0f : approach_f32(sB.jaw, 0.0f, 0.1f, 0.1f);
            if (t == 2) {
                play_sound(SND_ROAR, sNear);
            }
            if (t >= 40) {
                sB.action = A_WALK;
                sB.timer = 0;
                // the next phase?
                if (gE64Temple.bossPhase == B_P1 && gE64Temple.bossHp <= HP_P2) {
                    next_phase(B_P2);
                } else if (gE64Temple.bossPhase == B_P2 && gE64Temple.bossHp <= HP_P3) {
                    next_phase(B_P3);
                }
            }
            break;

        case A_ROAR: // up from the stagger, unhurt
            sB.kneel = approach_f32(sB.kneel, 0.0f, 0.05f, 0.05f);
            sB.jaw = t < 25 ? 1.0f : 0.0f;
            if (t == 3) {
                play_sound(SND_ROAR, sNear);
                t_shake(1.0f);
            }
            if (t >= 30) {
                sB.action = A_WALK;
                sB.timer = 0;
                if (PH == 2) {
                    start_breath();     // (III: no breather -- straight into the fire)
                }
            }
            break;

        case A_FURY: { // a phase's start: it rears up roaring, arms high; the circle flares, the light drops
            sB.kneel = approach_f32(sB.kneel, 0.0f, 0.08f, 0.08f);
            sB.armsUp = t < 40 ? MIN(1.0f, t / 8.0f) * 0.9f : approach_f32(sB.armsUp, 0.0f, 0.08f, 0.08f);
            sB.jaw = t < 42 ? 1.0f : approach_f32(sB.jaw, 0.0f, 0.1f, 0.1f);
            face_mario(0x200);
            if (t == 1) {
                play_sound(SND_ROAR, sNear);
                play_sound(SND_BOOM, gGlobalSoundSource);  // (GENERAL2, like the slam's: in GENERAL a katana swing or
                                                           //  the clang still on the bank dropped it)
                t_shake(3.0f);
                sFx.flare = 1.4f;
            }
            if (gE64Temple.bossPhase == B_P3 && (t == 16 || t == 30)) {
                // (the silence: two heartbeats in it)
                play_sound(SOUND_GENERAL_QUIET_POUND2, gGlobalSoundSource);
                t_shake(0.0f);
                sFx.flare = MIN(1.4f, sFx.flare + 0.6f);
            }
            if (t == 44) {
                if (gE64Temple.bossPhase == B_P3) {
                    play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_E64_MOLOCH_FINAL), 0);
                    play_sound(SND_ROAR, sNear);
                    t_shake(2.0f);
                } else {
                    seq_player_unlower_volume(SEQ_PLAYER_LEVEL, 45);
                }
            }
            if (t >= 56) {
                sB.action = A_WALK;
                sB.timer = 0;
            }
            break;
        }

        case A_BREATH_IN: // the tell: head back, the maw glowing brighter
            face_mario(0x300);
            sB.jaw = MIN(1.0f, t / (25.0f * k)) * 0.6f;
            sB.breathYaw = b->oFaceAngleYaw - 0x2800;
            if (t >= (s32) (30 * k)) {
                sB.action = A_BREATH;
                sB.timer = 0;
            }
            break;

        case A_BREATH: { // the sweep: fireballs fanning out across the pit, side to side (III: there and back)
            s32 len = (s32) (60 * k), sw = t / len, u = t % len;
            f32 hx, hy, hz;
            sB.jaw = 1.0f;
            sB.breathYaw = b->oFaceAngleYaw - 0x2800 + (s16) (0x5000 * ((sw & 1) ? len - u : u) / len);
            if ((t % sPh[PH].every) == 0) {
                hx = b->oPosX + sins(sB.breathYaw) * 220.0f * BS;
                hy = b->oPosY + 560.0f * BS;
                hz = b->oPosZ + coss(sB.breathYaw) * 220.0f * BS;
                spawn_fire(0, hx, hy, hz, sins(sB.breathYaw) * 42.0f, 4.0f, coss(sB.breathYaw) * 42.0f);
            }
            play_sound(FIRST(SOUND_AIR_BOWSER_SPIT_FIRE), sNear);   // (continuous: every frame)
            if (t >= len * sPh[PH].sweeps) {
                sB.action = A_WALK;
                sB.timer = 0;
            }
            break;
        }

        case A_SUMMON: { // arms raised: fire columns where Mario stands (and where he runs)
            sB.armsUp = MIN(1.0f, t / 15.0f) * 0.8f;
            sB.jaw = 0.5f;
            if (t == 1) {
                play_sound(SND_ROAR, sNear);
            }
            if (t >= 12 && (t - 12) % 16 == 0 && (t - 12) / 16 < sPh[PH].columns) {
                f32 lead = ((t - 12) / 16 + 1) * 5.0f;
                spawn_fire(1, m->pos[0] + m->vel[0] * lead, b->oPosY, m->pos[2] + m->vel[2] * lead, 0, 0, 0);
            }
            if (t >= 12 + 16 * sPh[PH].columns + 20) {
                sB.action = A_WALK;
                sB.timer = 0;
            }
            break;
        }

        case A_CHARGE_PREP: // the tell: head down, horns at Mario, it paws the floor twice
            face_mario(0x400);
            if (t == 8 || t == 26) {
                play_sound(FIRST(SOUND_OBJ_BOWSER_WALK), sNear);
                t_shake(0.0f);
            }
            if (t >= (s32) (40 * k)) {
                sB.action = A_CHARGE;
                sB.timer = 0;
                play_sound(SND_ROAR, sNear);
            }
            break;

        case A_CHARGE: // across the pit: into Mario (hurt) or into the wall (stunned: the long window)
            b->oForwardVel = MIN(62.0f, b->oForwardVel + 6.0f);
            face_mario(t < 8 ? 0x80 : 0);     // (aimed by the tell: was 0x180 for 10 frames, it followed a sidestep)
            step_sound();
            if ((t % 24) == 0) {    // (the run: twice the walk's steps)
                play_sound(FIRST(SOUND_OBJ_BOWSER_WALK), sNear);
            }
            if (b->oDistanceToMario < CHARGE_R && ABS(m->pos[1] - b->oPosY) < 400.0f * BS) {
                hurt_mario(HURT_CHARGE, b->oPosX, b->oPosZ);
            }
            r = sqrtf(b->oPosX * b->oPosX + (b->oPosZ - T_PIT_CENTRE_Z) * (b->oPosZ - T_PIT_CENTRE_Z));
            if (r > WALL_R - 80.0f) {
                b->oForwardVel = 0.0f;
                sB.action = A_STUN;
                sB.timer = 0;
                play_sound(SND_BOOM, sNear);
                play_sound(FIRST(SOUND_OBJ_THWOMP), sNear);
                t_shake(3.0f);
                spawn_triangle_break_particles(20, MODEL_DIRT_ANIMATION, 3.0f, 0);
                sFx.flare = MIN(1.4f, sFx.flare + 0.5f);
                sB.combo = 0;
            } else if (t > 70) {
                b->oForwardVel = 0.0f;
                sB.action = A_WALK;
                sB.timer = 0;
                if (PH == 2 && !sB.combo) {
                    sB.combo = 1;       // (III: missed -- it wheels round and charges again at once)
                    start_charge();
                } else {
                    sB.combo = 0;
                }
            }
            break;
    }
    if (sB.action != A_CHARGE && sB.action != A_WALK) {
        b->oForwardVel = approach_f32(b->oForwardVel, 0.0f, 2.0f, 2.0f);
    }
    // move, kept inside the pit
    b->oPosX += sins(b->oMoveAngleYaw) * b->oForwardVel;
    b->oPosZ += coss(b->oMoveAngleYaw) * b->oForwardVel;
    dx = b->oPosX, dz = b->oPosZ - T_PIT_CENTRE_Z;
    r = sqrtf(dx * dx + dz * dz);
    if (r > ARENA_R && sB.action != A_CHARGE) {
        b->oPosX = dx * ARENA_R / r;
        b->oPosZ = T_PIT_CENTRE_Z + dz * ARENA_R / r;
    }
    // III: the floor erupts round Mario (a glowing mark first), not while the furnace is open nor in a fury, and not
    // the moment it shuts (he is at the furnace, punching: was a mark under him as it rose)
    if (gE64Temple.staggered || sB.action == A_HIT || sB.action == A_FURY || sB.action == A_ROAR || sB.action == A_SUMMON) {
        sB.rainAt = MAX(sB.rainAt, gTFrame + 40);
    } else if (sPh[PH].rain > 0 && gTFrame >= sB.rainAt) {
        f32 a = random_float() * 65536.0f, rr = 90.0f + random_float() * 260.0f;
        f32 px = m->pos[0] + m->vel[0] * 9.0f + sins((s16) a) * rr, pz = m->pos[2] + m->vel[2] * 9.0f + coss((s16) a) * rr;
        f32 pr = sqrtf(px * px + (pz - T_PIT_CENTRE_Z) * (pz - T_PIT_CENTRE_Z));
        if (pr > ARENA_R) {
            px *= ARENA_R / pr, pz = T_PIT_CENTRE_Z + (pz - T_PIT_CENTRE_Z) * ARENA_R / pr;
        }
        spawn_fire(1, px, b->oPosY, pz, 0, 0, 0);
        sB.rainAt = gTFrame + sPh[PH].rain + (s32) (random_u16() % 24);
    }
    // its bulk: touching it hurts (not while it kneels, is hit, rises or rears up: then he may be close)
    if (!gE64Temple.staggered && sB.action != A_HIT && sB.action != A_ROAR && sB.action != A_FURY && b->oDistanceToMario < BULK_R
        && m->pos[1] < b->oPosY + 600.0f * BS) {
        hurt_mario(HURT_BULK, b->oPosX, b->oPosZ);
    }
    mario_blows();
}

/* ------------------------------------------------------------------------------------ intro and death */

/* the intro's beats (frames). A second try (Mario back after a death) is shorter: no kindling, a quicker rise */
#define IN_RISE (sB.retry ? 24 : 70)
#define IN_ROAR (IN_RISE + (sB.retry ? 50 : 84))
#define IN_SAY  (IN_ROAR + 24)
#define IN_LOOK (IN_SAY + (sB.retry ? 46 : 60))
#define IN_BACK (IN_LOOK + (sB.retry ? 30 : 44))
#define IN_END  (IN_BACK + 34)

static void pit_cam_eye(f32 *e);
static void pit_cam_focus(const f32 *eye, f32 *focus);

/* a shot of the idol: `fwd` out in front of it, `side` to its left (+) or right, `up` over its feet, looking at its
   middle `lookUp` high. Every shot of the intro is in the pit's open middle (the idol sits at its back on its throne,
   facing the way in): never in a wall, a pillar or the throne */
static void intro_cam(f32 fwd, f32 side, f32 up, f32 lookUp, s32 frames) {
    struct Object *b = sB.obj;
    f32 fx = sins(b->oFaceAngleYaw), fz = coss(b->oFaceAngleYaw);
    t_cam(b->oPosX + fx * fwd + fz * side, b->oPosY + up, b->oPosZ + fz * fwd - fx * side,
          b->oPosX, b->oPosY + lookUp, b->oPosZ, frames);
}

/* SM64's boss intros: the camera swings round to the idol wherever Mario was looking, frames it whole as it stands
   up, goes in close on the roar and the line, looks down at Mario from on high, then eases back behind him to
   the exact place the fight's camera starts from (no cut) */
static void intro(void) {
    struct Object *b = sB.obj;
    struct MarioState *m = gMarioState;
    s32 t = sB.timer;
    if (t == 0) {
        t_hold_mario(TRUE);
        t_letterbox(TRUE);
        fadeout_level_music(sB.retry ? 30 : 60);
        if (sB.retry) {
            intro_cam(1900.0f, -560.0f, 170.0f, 330.0f, 22);
        } else {
            intro_cam(1450.0f, 420.0f, 250.0f, 470.0f, 40);   // (low on its face, from in front)
        }
    }
    // Mario turns to it (held, his facing is free) -- and stays out of its reach
    m->faceAngle[1] = approach_s16_symmetric(m->faceAngle[1], atan2s(b->oPosZ - m->pos[2], b->oPosX - m->pos[0]), 0x900);
    sB.furnace = MIN(255, t * (sB.retry ? 10 : 4));
    sFx.glowGoal = MIN(sPh[0].glow, 0.12f + t * 0.003f);
    if (!sB.retry && (t == 30 || t == 50)) {
        play_sound(SOUND_GENERAL_QUIET_POUND2, gGlobalSoundSource);
        t_shake(0.0f);
        sFx.flare += 0.35f;
    }
    if (t == IN_RISE - 10) {  // the bronze cracks
        play_sound(SOUND_GENERAL_WALL_EXPLOSION, gGlobalSoundSource);
        spawn_triangle_break_particles(16, MODEL_DIRT_ANIMATION, 2.0f, 0);
        t_shake(1.0f);
    }
    if (t >= IN_RISE && t < IN_ROAR) {   // it rises: the whole idol in the picture, the camera craning up with it
        f32 k = (f32) (t - IN_RISE) / (IN_ROAR - IN_RISE);
        sB.stand = k * k * (3.0f - 2.0f * k);
        if ((t - IN_RISE) % 20 == 0) {
            play_sound(FIRST(SOUND_OBJ_BOWSER_WALK), sNear);
            t_shake(1.0f);
        }
        if (t == IN_RISE) {
            if (!sB.retry) {
                intro_cam(1900.0f, -560.0f, 170.0f, 330.0f, 0);
            }
            intro_cam(2200.0f, -650.0f, 470.0f, 700.0f, IN_ROAR - IN_RISE);
        }
    }
    if (t == IN_ROAR) {     // the roar: the boss theme's two intro bars start with it (tools/music/moloch.mjs)
        sB.stand = 1.0f;
        play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_E64_MOLOCH), 0);
        play_sound(SOUND_OBJ2_BOWSER_ROAR, gGlobalSoundSource);
        t_shake(3.0f);
        sFx.lightGoal = sPh[0].light;
        sFx.glowGoal = sPh[0].glow;
        sFx.flare = 1.2f;
        // (low, close, looking up at the roaring head)
        intro_cam(950.0f, 250.0f, 300.0f, 820.0f, 12);
    }
    if (t == IN_SAY) {      // it speaks (Bowser's intro laugh under it), the camera pushing in on the face
        t_text(sB.retry ? "Back for more, little sacrifice?" : "Looks like a new sacrifice arrived.", sB.retry ? 70 : 84);
        play_sound(FIRST(SOUND_OBJ_BOWSER_LAUGH), sNear);     // (INTRO_LAUGH: 2.3 s late, the theme ducked)
        intro_cam(760.0f, 190.0f, 430.0f, 800.0f, IN_LOOK - IN_SAY);
    }
    if (t >= IN_ROAR && t < IN_ROAR + 22) {
        sB.jaw = 1.0f;
    } else if (t >= IN_SAY && t < IN_LOOK - 6) {
        sB.jaw = 0.18f + 0.32f * ABS(sins((s16) ((t - IN_SAY) * 0x1500)));     // (the words)
    } else {
        sB.jaw = approach_f32(sB.jaw, 0.0f, 0.1f, 0.1f);
    }
    if (t == IN_LOOK) {     // a cut to its look down at the new sacrifice, high from its side of the circle, closing in
        f32 fx = sins(b->oFaceAngleYaw), fz = coss(b->oFaceAngleYaw);
        f32 side = ((m->pos[0] - b->oPosX) * fz - (m->pos[2] - b->oPosZ) * fx >= 0.0f ? -1.0f : 1.0f);
        t_cam(b->oPosX + fx * 620.0f + fz * side * 260.0f, b->oPosY + 1100.0f, b->oPosZ + fz * 620.0f - fx * side * 260.0f,
              m->pos[0], m->pos[1] + 70.0f, m->pos[2], 0);
        t_cam(b->oPosX + fx * 980.0f + fz * side * 320.0f, b->oPosY + 900.0f, b->oPosZ + fz * 980.0f - fx * side * 320.0f,
              m->pos[0], m->pos[1] + 70.0f, m->pos[2], IN_BACK - IN_LOOK);
    }
    if (t == IN_BACK) {     // and back behind Mario: eased to where the fight's camera will stand
        f32 e[3], f[3];
        s32 i;
        for (i = 0; i < 40; i++) {      // (its distance settled first: the idol's horns in the picture, no drift after)
            pit_cam_eye(e);
            pit_cam_focus(e, f);
        }
        pit_cam_eye(e);
        vec3f_copy(sB.camEye, e);
        sB.camInit = TRUE;
        pit_cam_focus(e, f);
        t_cam(e[0], e[1], e[2], f[0], f[1], f[2], IN_END - IN_BACK);
        t_letterbox(FALSE);
    }
    if (t == IN_END) {
        t_cam_release();
        t_hold_mario(FALSE);
        gE64Temple.bossPhase = B_P1;
        gE64Temple.bossHp = BOSS_HP;
        sB.action = A_WALK;
        sB.timer = 0;
        sB.rainAt = gTFrame + 300;
    }
}

/* the collapse is framed from the cavern's open side (the idol may have ended the fight by a wall): on the line from
   the idol to the pit's centre, well back and a little to one side, looking at its chest */
static s16 sDeathYaw;   // (dying: it turns to face the cavern's middle as it falls, so the camera sees its face)

static void collapse_cam(s32 frames) {
    static const s16 sTurn[] = { 0, 0x2400, -0x2400, 0x4000, -0x4000 };
    struct Object *b = sB.obj;
    f32 dx = 0.0f, dz = 0.0f, dist = 1650.0f, ex, ez, px, pz, sx, sz, u, len;
    s32 i;
    // its face, crumbling: from in front of it, or turned off to a side when the front is in the rock (after a charge
    // into the wall it kneels facing the wall); the cavern's centre side (its back) only when no side has room
    for (i = 0; i < 2 * (s32) ARRAY_COUNT(sTurn); i++) {     // (1650 away, then 1250)
        s16 yaw = sDeathYaw + sTurn[i % ARRAY_COUNT(sTurn)];
        f32 cx, cz;
        dist = i < (s32) ARRAY_COUNT(sTurn) ? 1650.0f : 1250.0f;
        cx = b->oPosX + sins(yaw) * dist - coss(yaw) * 450.0f - T_PIT_CENTRE_X;
        cz = b->oPosZ + coss(yaw) * dist + sins(yaw) * 450.0f - T_PIT_CENTRE_Z;
        if (cx * cx + cz * cz < 2050.0f * 2050.0f) {
            dx = sins(yaw), dz = coss(yaw);
            break;
        }
    }
    if (i == 2 * (s32) ARRAY_COUNT(sTurn)) {
        dist = 1650.0f;
        dx = T_PIT_CENTRE_X - b->oPosX, dz = T_PIT_CENTRE_Z - b->oPosZ;
        len = sqrtf(dx * dx + dz * dz);
        dx /= MAX(len, 1.0f), dz /= MAX(len, 1.0f);
    }
    ex = b->oPosX + dx * dist - dz * 450.0f, ez = b->oPosZ + dz * dist + dx * 450.0f;
    // (an ease whose straight path runs through its body would fly through it: cut instead, under the final blow's
    // white flash)
    px = gLakituState.pos[0], pz = gLakituState.pos[2], sx = ex - px, sz = ez - pz;
    u = (sx * sx + sz * sz) > 1.0f ? ((b->oPosX - px) * sx + (b->oPosZ - pz) * sz) / (sx * sx + sz * sz) : 0.0f;
    u = MIN(1.0f, MAX(0.0f, u));
    px += sx * u - b->oPosX, pz += sz * u - b->oPosZ;
    if (px * px + pz * pz < (520.0f * BS) * (520.0f * BS)) {
        t_cam_release();
        frames = 0;
        sFx.white = MAX(sFx.white, 8);
    }
    t_cam(ex, b->oPosY + 330.0f, ez, b->oPosX, b->oPosY + 430.0f * BS, b->oPosZ, frames);
}

/* the reward: a close-up on the tapes rising out of the ritual circle, Mario behind them */
static void tapes_cam(f32 dist, f32 high, s32 frames) {
    struct MarioState *m = gMarioState;
    f32 dx = m->pos[0] - T_PIT_CENTRE_X, dz = m->pos[2] - T_PIT_CENTRE_Z, len = sqrtf(dx * dx + dz * dz);
    if (len < 50.0f) {
        dx = 0.0f, dz = 1.0f;
    } else {
        dx /= len, dz /= len;
    }
    // (the camera on the far side of the circle from Mario, turned a little off the line)
    t_cam(T_PIT_CENTRE_X - dx * dist + dz * dist * 0.35f, high, T_PIT_CENTRE_Z - dz * dist - dx * dist * 0.35f,
          T_PIT_CENTRE_X, 95.0f, T_PIT_CENTRE_Z, frames);
}

static void dying(void) {
    struct Object *b = sB.obj;
    s32 t = sB.timer;
    if (t == 0) {
        f32 cx = b->oPosX + sins(b->oFaceAngleYaw) * 1650.0f - T_PIT_CENTRE_X;
        f32 cz = b->oPosZ + coss(b->oFaceAngleYaw) * 1650.0f - T_PIT_CENTRE_Z;
        // (facing a wall -- after a charge into it --: it reels round to the cavern's middle)
        sDeathYaw = cx * cx + cz * cz < 2050.0f * 2050.0f ? (s16) b->oFaceAngleYaw
                  : atan2s(T_PIT_CENTRE_Z - b->oPosZ, T_PIT_CENTRE_X - b->oPosX);
        t_hold_mario(TRUE);
        t_letterbox(TRUE);
        fadeout_level_music(80);
        collapse_cam(30);
        play_sound(SND_ROAR, sNear);
    }
    b->oFaceAngleYaw = approach_s16_symmetric((s16) b->oFaceAngleYaw, sDeathYaw, 0x480);
    b->oMoveAngleYaw = b->oFaceAngleYaw;
    sB.jaw = t < 60 ? 1.0f : 0.3f;
    sB.furnace = (t & 4) ? 255 : 60;
    // bursts over its body, it sinks to its knees
    if (t > 10 && t < 110 && (t % 9) == 0) {
        spawn_fire(2, b->oPosX + (random_float() - 0.5f) * 400.0f, b->oPosY + 150.0f + random_float() * 500.0f,
                   b->oPosZ + (random_float() - 0.5f) * 400.0f, 0, 0, 0);
        t_shake(1.0f);
    }
    if (t > 10 && t < 106 && (t % 9) < 6) {    // (each burst's blast: a continuous sound, asked for while it sounds)
        play_sound(SOUND_GENERAL_EXPLOSION6, gGlobalSoundSource);
    }
    sB.kneel = MIN(1.0f, t / 80.0f);
    if (t == 110) {
        sFx.lightGoal = 1.0f;   // (the light comes back as it crumbles)
        play_sound(SOUND_OBJ_BOWSER_DEFEATED, gGlobalSoundSource);
        play_sound(SOUND_GENERAL_WALL_EXPLOSION, gGlobalSoundSource);
        t_shake(3.0f);
    }
    if (t >= 110 && t < 170) {  // it crumbles into the floor
        f32 k = (t - 110) / 60.0f;
        b->oPosY = b->oHomeY - 500.0f * k * k;
        obj_scale(b, 1.0f - 0.25f * k);
        if ((t % 6) == 0) {
            spawn_triangle_break_particles(6, MODEL_DIRT_ANIMATION, 3.0f, 0);
        }
    }
    if (t == 170) {
        cur_obj_hide();     // (sunk under the floor by now; no mist: Glide64 drew the 400-wide puff as a white band)
        {   // (the fight's leftover recovery hearts go: nothing floats over the reward)
            struct Object *heart;
            f32 d;
            s32 n;
            for (n = 0; n < 4 && (heart = cur_obj_find_nearest_object_with_behavior(bhvRecoveryHeart, &d)) != NULL; n++) {
                obj_mark_for_deletion(heart);
            }
        }
        // the circle glows, the tapes come up out of it: cut close, then push in slowly
        tapes_cam(560.0f, 380.0f, 0);
        sFx.glowGoal = 0.5f;    // (the circle wakes for the tapes)
        sFx.flare = 1.0f;
        spawn_object_abs_with_rot(b, 0, MODEL_T_TAPES, bhvE64tTapes, T_PIT_CENTRE_X, 20, T_PIT_CENTRE_Z, 0, 0, 0);
        play_sound(SOUND_GENERAL2_STAR_APPEARS, gGlobalSoundSource);
        play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_EVENT_CUTSCENE_VICTORY), 0);
    }
    if (t == 172) {
        tapes_cam(190.0f, 300.0f, 70);
    }
    if (t == 215) {
        play_sound(SOUND_GENERAL2_RIGHT_ANSWER, gGlobalSoundSource);
        t_text("The secret video tapes rise from the ritual circle!", 110);
    }
    if (t == 300) {
        t_cam_release();
        t_letterbox(FALSE);
        t_hold_mario(FALSE);
        gE64Temple.bossPhase = B_DEAD;
        t_boss_bar(-1, BOSS_HP, "MOLOCH");
    }
}

/* ------------------------------------------------------------------------------------ the object */

void bhv_e64t_boss_init(void) {
    bzero(&sB, sizeof(sB));
    sB.obj = o;
    sB.retry = sWarpDest.nodeId == WARP_NODE_0B;    // (back after a death: the short intro)
    fx_init();
    o->oHomeY = o->oPosY;
    t_rig_alloc(o);
    t_hit_register(o, boss_hit);
    o->hitboxRadius = 260.0f * BS;
    o->hitboxHeight = 700.0f * BS;
    gE64Temple.bossPhase = B_ASLEEP;
    gE64Temple.bossHp = BOSS_HP;
    gE64Temple.hits = 0;
}

void bhv_e64t_boss_loop(void) {
    struct MarioState *m = gMarioState;
    f32 wx, wy, wz;

    t_hit_register(o, boss_hit);    // (every frame: the manager's init clears the registry, whichever runs first)
    {   // (its sounds' source: where it stands, pulled in to SND_NEAR)
        f32 *c = o->header.gfx.cameraToObject, d = sqrtf(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]);
        f32 k = d > SND_NEAR ? SND_NEAR / d : 1.0f;
        sNear[0] = c[0] * k, sNear[1] = c[1] * k, sNear[2] = c[2] * k;
    }
    fx_frame();                     // (the light and the circle: through the hitstops too)

    if (gE64Temple.test & 0x4000) {
        // (tests/base/moloch_model.py: a held pose -- the test writes sB's stand / kneel / armsUp / jaw / action /
        // timer and the idol's place; no fight)
        boss_pose();
        t_dyn_boss(sB.furnace, sB.jaw > 0.2f ? 255 : 150);
        return;
    }
    if (sB.freeze > 0) {
        // hitstop: the idol (and its pose) hold still a few frames
        sB.freeze--;
        t_dyn_boss(255, 255);
        return;
    }
    switch (gE64Temple.bossPhase) {
        case B_ASLEEP:
            sB.stand = 0.0f;
            sB.furnace = 50 + (s32) (random_u16() % 24);
            if (m->pos[2] < o->oPosZ + 1500.0f && gE64Temple.frames > 20) {
                gE64Temple.bossPhase = B_INTRO;
                sB.timer = -1;  // (the loop's count brings it to 0: intro() starts at its frame 0)
            }
            break;
        case B_INTRO:
            intro();
            break;
        case B_P1:
        case B_P2:
        case B_P3:
            // (tests/n64/emu/temple_music.py: gE64Temple.test bit 1 -- straight to the last phase)
            if ((gE64Temple.test & 2) && gE64Temple.bossPhase < B_P3) {
                gE64Temple.test &= ~2;
                gE64Temple.bossHp = MIN(gE64Temple.bossHp, HP_P3);
                next_phase(B_P3);
            }
            // (the furnace burns hot and flickers: a slow breath plus a quick random flutter)
            sB.furnace = gE64Temple.staggered ? 255
                       : MIN(255, 165 + (s32) (45 * sins((s16) (gTFrame * 0x700))) + (s32) (random_u16() % 40));
            fight();
            t_boss_bar(gE64Temple.bossHp, BOSS_HP, "MOLOCH");
            break;
        case B_DYING:
            dying();
            t_boss_bar(0, BOSS_HP, "MOLOCH");
            break;
    }
    sB.timer++;
    if (sB.flash > 0) {
        sB.flash--;
    }
    boss_pose();
    t_dyn_boss(sB.flash > 0 && (sB.flash & 2) ? 255 : sB.furnace,
               sB.jaw > 0.2f ? 255 : 120 + (s32) (60 * sins((s16) (gTFrame * 0x600))));
    gE64Temple.bossAction = sB.action;
    gE64Temple.bossTimer = sB.timer;
    gE64Temple.bossX = o->oPosX, gE64Temple.bossY = o->oPosY, gE64Temple.bossZ = o->oPosZ;
    weak_point(&wx, &wy, &wz);
    gE64Temple.weakX = wx, gE64Temple.weakY = wy, gE64Temple.weakZ = wz;
    if (gE64Temple.bossPhase <= B_P3) {
        gE64Temple.goalX = wx, gE64Temple.goalY = wy, gE64Temple.goalZ = wz;
    }
}

/* ------------------------------------------------------------------------------------ the pit */

void t_pit_update(void) {
    if (gE64Temple.frames == 2) {
        t_text("Moloch's pit. The air reeks of smoke and old bones...", 110);
    }
}


/* the fight's camera (SM64's Bowser fights): behind Mario on the line from the idol. Mario's middle sits a little
   under the picture's middle (his feet in the lower third, floor in front of him), the idol stands over him; the
   camera backs off until the idol's horns fit under the top edge, and comes back in when there is room */
#define PIT_MARIO_DROP  0.12f      // Mario's middle under the picture's middle (tangent units; the edge is 0.414)
#define PIT_TOP_MAX     0.40f      // the idol's head: under this
#define PIT_TOP_ROOM    0.30f      // ... and when it is under this, the camera comes back in
#define PIT_CAM_R       2150.0f    // the eye stays this far in from the pit's middle (the wall 2400, its pillars)
/* where the fight's eye wants to be now: behind Mario on the line from the idol, camBack out (slid round the
   cavern's ring near the wall, kept out of the throne) */
static void pit_cam_eye(f32 *e) {
    struct MarioState *m = gMarioState;
    struct Object *b = sB.obj;
    f32 dx, dz, len, ex, ey, ez, r;
    dx = m->pos[0] - b->oPosX;
    dz = m->pos[2] - b->oPosZ;
    len = sqrtf(dx * dx + dz * dz);
    if (len < 1.0f) {
        dx = 0.0f, dz = 1.0f, len = 1.0f;
    }
    dx /= len, dz /= len;
    if (sB.camBack < 700.0f) {
        sB.camBack = 1100.0f;
    }
    ex = m->pos[0] + dx * sB.camBack;
    ey = m->pos[1] + 280.0f + sB.camBack * 0.12f;
    ez = m->pos[2] + dz * sB.camBack;
    // (inside the cavern: an eye beyond the ring slides round it, still camBack from Mario -- never in on top of him
    //  when he is at the wall)
    r = sqrtf(ex * ex + (ez - T_PIT_CENTRE_Z) * (ez - T_PIT_CENTRE_Z));
    if (r > PIT_CAM_R) {
        f32 cx = m->pos[0] - T_PIT_CENTRE_X, cz = m->pos[2] - T_PIT_CENTRE_Z, d = sqrtf(cx * cx + cz * cz);
        f32 a, hh, px, pz, qx, qz;
        if (d > 1.0f) {
            a = (PIT_CAM_R * PIT_CAM_R - sB.camBack * sB.camBack + d * d) / (2.0f * d);
            hh = PIT_CAM_R * PIT_CAM_R - a * a;
            hh = hh > 0.0f ? sqrtf(hh) : 0.0f;
            cx /= d, cz /= d;
            px = T_PIT_CENTRE_X + cx * a - cz * hh, pz = T_PIT_CENTRE_Z + cz * a + cx * hh;
            qx = T_PIT_CENTRE_X + cx * a + cz * hh, qz = T_PIT_CENTRE_Z + cz * a - cx * hh;
            if ((px - ex) * (px - ex) + (pz - ez) * (pz - ez) < (qx - ex) * (qx - ex) + (qz - ez) * (qz - ez)) {
                ex = px, ez = pz;
            } else {
                ex = qx, ez = qz;
            }
        } else {
            ex = ex * PIT_CAM_R / r;
            ez = T_PIT_CENTRE_Z + (ez - T_PIT_CENTRE_Z) * PIT_CAM_R / r;
        }
    }
    // (not in the throne's tall back: beside it)
    if (ABS(ex - T_PIT_CENTRE_X) < 520.0f && ez < T_PIT_CENTRE_Z - 1350.0f) {
        ex = T_PIT_CENTRE_X + (m->pos[0] >= T_PIT_CENTRE_X ? 520.0f : -520.0f);
    }
    e[0] = ex, e[1] = ey, e[2] = ez;
}

/* the aim from an eye (so Mario is framed even while it eases): the yaw at Mario, a quarter of the way to the idol;
   the pitch puts Mario's middle PIT_MARIO_DROP under the middle. The idol's top (its horns) against the top edge
   backs the camera off / brings it in for the next frames */
static void pit_cam_focus(const f32 *eye, f32 *focus) {
    struct MarioState *m = gMarioState;
    struct Object *b = sB.obj;
    f32 mx, my, mz, hx, hz, hd, top, tb;
    s16 yaw, pitch, aM, aB;
    mx = m->pos[0], my = m->pos[1] + 80.0f, mz = m->pos[2];
    hx = mx + (b->oPosX - mx) * 0.25f - eye[0];
    hz = mz + (b->oPosZ - mz) * 0.25f - eye[2];
    yaw = atan2s(hz, hx);
    hd = sqrtf((mx - eye[0]) * (mx - eye[0]) + (mz - eye[2]) * (mz - eye[2]));
    aM = atan2s(hd, eye[1] - my);               // (down to Mario's middle)
    pitch = aM - atan2s(1.0f, PIT_MARIO_DROP);  // (looking that much less down)
    top = b->oPosY + (gE64Temple.staggered ? 640.0f : 820.0f) * BS;     // (the head; the horns' tips may go)
    hd = sqrtf((b->oPosX - eye[0]) * (b->oPosX - eye[0]) + (b->oPosZ - eye[2]) * (b->oPosZ - eye[2]));
    aB = atan2s(MAX(hd - 200.0f * BS, 100.0f), top - eye[1]);  // (up to it; its near edge)
    tb = sins((s16) (aB + pitch)) / MAX(coss((s16) (aB + pitch)), 0.05f);
    if (tb > PIT_TOP_MAX && sB.camBack >= 1800.0f) {
        // (backed off all the way and the idol still too tall -- it stands far off at its throne: look up at it, Mario
        // going no lower than 0.15 under the middle, above the boss plate)
        pitch = MAX((s16) (aM - atan2s(1.0f, 0.15f)), (s16) (atan2s(1.0f, PIT_TOP_MAX) - aB));
    }
    if (tb > PIT_TOP_MAX && sB.camBack < 1800.0f) {
        sB.camBack += 30.0f;
    } else if (tb < PIT_TOP_ROOM && sB.camBack > 800.0f) {
        sB.camBack -= 8.0f;
    }
    focus[0] = eye[0] + sins(yaw) * coss(pitch) * 600.0f;
    focus[1] = eye[1] - sins(pitch) * 600.0f;
    focus[2] = eye[2] + coss(yaw) * coss(pitch) * 600.0f;
    t_cam_keep((f32 *) eye, focus, mx, my, mz, 0.40f, 0.26f);
}

s32 t_pit_camera(struct Camera *c) {
    struct Object *b = sB.obj;
    f32 e[3], f[3];
    // (on through the final blow's hitstop, until the collapse's own shot takes over: with B_DYING out of it SM64's
    //  Lakitu came back for those 26 frames, wherever it had drifted -- inside the kneeling idol's body)
    if (b == NULL || gE64Temple.bossPhase < B_P1 || gE64Temple.bossPhase > B_DYING) {
        return FALSE;
    }
    pit_cam_eye(e);
    if (!sB.camInit) {
        vec3f_copy(sB.camEye, e);
        sB.camInit = TRUE;
    }
    sB.camEye[0] += (e[0] - sB.camEye[0]) * 0.12f;
    sB.camEye[1] += (e[1] - sB.camEye[1]) * 0.12f;
    sB.camEye[2] += (e[2] - sB.camEye[2]) * 0.12f;
    pit_cam_focus(sB.camEye, f);
    vec3f_copy(c->pos, sB.camEye);
    vec3f_copy(c->focus, f);
    return TRUE;
}
