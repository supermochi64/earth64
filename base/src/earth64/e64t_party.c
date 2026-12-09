/**
 * Earth 64 temple overlay: the party's masquerade (area 2). A club in full swing -- its house track (SEQ_E64_PARTY,
 * tools/music/party.mjs, the area's music from the first frame), the disco lights turning slowly -- three masked
 * couples kissing on the dance floor, their host on the stage. Mario drops in from the lodge's hole: they stop, turn,
 * stare; the music stops dead on the host's line ("You have seen too much..."), the guests draw their sabres and ring
 * the floor in silence. A blade stands in the middle of the dance floor: Mario pulls it (B) -- the fight's music hits
 * on the pull and the lights go wild. The duel: the first couple, then the other two, then the host (a boss bar, a leap that
 * shakes the floor, his rage at half his life). One attack at a time in the room, each told (the blade raised and held,
 * a glint) and followed by an opening where Mario cuts freely; they parry now and then on guard (answered by a told
 * cut), blade meets blade when Mario cuts into their swing (a clash: both thrown back, the guest staggered and open),
 * cuts from behind are never parried, the fourth cut in a row on a guard is. When one of a couple falls, the other
 * kneels by the body, then comes on reckless. The fallen drop coins (power back before the next wave).
 * Won: the music resolves, the lights calm, the dance floor cracks -- then the hollow panel takes a ground pound
 * (e64t_props.c bhv_e64t_panel_loop) and Mario falls on to the wing.
 *
 * The guests: jointed rigs (e64t_rig.c, masque.mjs) with a sabre in the fist and one in the sheath (the pose's `hide`
 * bits) and their costumes (the pose's costume: the head drawn, the colours). Mario's katana (e64_weapons.c) hits them
 * through the temple's hit registry; the weapon is locked to it for the duel (the D-pad faked / stripped before the
 * weapons' step). Tests: gTParty (e64t.h), gE64Temple.test bit 13 (the guests never strike), bit 14 (no intro).
 */
#pragma GCC optimize("Os")     // (the duel's logic: small beats fast here -- the ROM below BLOB_ROM is shared)
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "model_ids.h"
#include "seq_ids.h"
#include "engine/math_util.h"
#include "engine/surface_collision.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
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
#include "e64_weapons.h"
#include "e64_sound.h"
#include "e64t.h"
#define o gCurrentObject
#include "temple/t_layout.h"

struct TParty gTParty;

#define DEG(d) ((s16) ((d) * 182.044f))
#define CLAMPV(v, a, b) MIN(MAX((v), (a)), (b))
#define SWORD_X ((f32) T_PARTY_PANEL_X)
#define SWORD_Z ((f32) T_PARTY_PANEL_Z)
#define GUESTS 7
#define HOST 6
#define TEST_PEACE (1 << 13)        // gE64Temple.test: the guests never strike
#define TEST_NOINTRO (1 << 14)      // ... straight to the blade in the floor
#define TEST_HIDE (1 << 16)         // ... the guests not drawn (ares_temple_fps.py: the room's own cost)
#define TEST_FIGHT (1 << 15)        // ... straight into the duel (the blade pulled: tests/n64/emu/ares_temple_fps.py)
#define TEST_LINEUP (1 << 20)       // ... the costume line-up: all in a row on guard, yaw (test >> 24) x 256 (party_costumes.py)
#define PULL_LEN 44                 // the pull's frames (the blade out at the end)
#define PULL_MUSIC (PULL_LEN - 3)  // the fight's music asked for here: its first hit sounds with the blade (1-7 frames)
#define PULL_HEAVE 32               // ... the heave: up out of the brace, the blade coming with his fists
#define HILT_Y 73.0f                // the floor blade's right-hand grip over its origin, by the guard (masque.mjs buildSword: grip 0.67-0.91 m)
#define PULL_TILT 0xA00             // ... and leans 14 deg away from him about the grip as he braces (e64_weapons.c sKtPullPoses)
#define SWORD_SINK 14.0f            // ... the blade stands that deep in the floor: the guard at his knees, the grip where his braced fists close
#define BEAT 11.842f                // the fight's 152 bpm in frames (tools/music/party_fight.mjs)
#define HOST_HP 8                   // (10 before the retune: "the fight against the host is far too difficult", 2026-12-09)
#define GUEST_HP 3                  // (3)
/* The duel's tuning (2026-12-09; game frames at 30 fps; before -> after in docs/knowledge/engineering/temple.md "The
   duel's tuning"). One attack at a time in the whole room: a fighter winding up, striking, leaping or open after its
   swing is "busy" (attackers()) and no other may begin; each attack is told by the blade raised and held over the head
   with a glint, and answered by an opening where Mario cuts freely (no parries); no attack begins on a Mario knocked
   down or still blinking. */
#define WIND_GUEST 22               // a guest's wind-up, the first couple (17)
#define WIND_GUEST2 20              // ... the second wave (15)
#define WIND_HOST 22                // the host's (15)
#define WIND_HOST_RAGED 20          // ... after his rage (12)
#define WIND_RECKLESS 0             // a guest whose partner fell winds up this much quicker (5): no more (reckless:
                                    // no parries, shorter cool-downs)
#define WIND_ANSWER 20              // the answer to a parry, after the parry's 9 frames (8-9: "at once")
#define WIND_CHAIN 18               // the host's second cut in a chain (7-9), only when the first missed
#define WIND_RAISE 10               // the blade is up after this many frames of the wind-up, then held: the tell
#define TELL_AT 8                   // the glint, from the wind-up's start (8 frames before the strike)
#define RECOVER_GUEST 48            // after its swing a guest is open: no parry, no attack (26, parried from 10 on)
#define RECOVER_HOST 54             // (18)
#define RECOVER_HOST_RAGED 46
#define SLAM_OPEN 60                // the host after his slam (44)
#define SLAM_OPEN_RAGED 50          // (34)
#define LEAP_CROUCH 24              // the leap's crouch, his eyes on Mario: he lands where Mario stood at the take-off (10)
#define LEAP_ODDS 150               // a leap: 1 in this many frames when he may (70)
#define LEAP_ODDS_RAGED 90          // (40)
#define LEAP_FAR 75                 // ... and for sure once Mario has kept out of his reach (520) this long
#define HOST_CHASE 45               // ... or outran his approach this long (the chase given up: the leap is next)
#define ATTACK_GAP 20               // frames after one fighter's attack and its opening before the next may begin
                                    // (18 from the last wind-up's start, 8 for a reckless one; two at once in wave 1)
#define STAGGER_LEN 24              // a clash: the guest staggered and open
#define CLASH_EARLY 2               // a clash: Mario's cut in the wind-up's last 2 frames or the swing's first 2 (5 / 4)
#define PARRY_GUEST 0.35f           // a cut on guard parried: the first couple (0.35), the second (0.45),
#define PARRY_GUEST2 0.4f           // the host (0.5, raged 0.35); never in an opening. A guest hit once parried the
#define PARRY_HOST 0.45f            // next cut for sure before; now only after POISE cuts in a row on its guard
#define PARRY_HOST_RAGED 0.4f
#define POISE 3
#define MARIO_INVINC 45             // after a hit Mario blinks (36) ...
#define MARIO_GRACE 30              // ... and has this much of it left when he is back on his feet after a knock-back
#define LOOT_AT 40                  // a fallen guest's coins come out (140): to heal before the next wave
#define LOOT_COINS 3                // (2)
#define WAVE_BEAT 90                // between the couples' waves (45): time for the coins
#define HOST_BEAT 150               // the last couple down -> the host's leap off his stage at HOST_ENTRANCE (at once)
#define HOST_ENTRANCE 70            // (the entrance cinematic's length)
#define RAGE_LEN 100                // the host's rage: a cinematic (his laugh, the line, the blade levelled at Mario)
#define INTRO_DROP 100              // the intro: Mario kept up out of the picture this long (the couples alone; the
                                    // warp's fade hides its first ~60 frames)

// the guests' places at the start: three couples kissing on the dance floor, the host on the stage
struct GuestDef {
    s16 x, z, yaw;
    u8 wave, partner, kind;         // kind 0 leads the kiss, 1 follows, 2 the host
    u8 costume;                     // masque.mjs COSTUMES (the model: e64t_rooms.c)
};
static const struct GuestDef sDefs[GUESTS] = {
    { -303, 330, 0x4000, 0, 1, 0, 3 },      // the brawler (harness, wrestler's mask) and the lady in the bodysuit
    { -257, 330, -0x4000, 0, 0, 1, 5 },
    { 300, 257, 0x0000, 1, 3, 0, 0 },       // the teal latex helmet and the gas mask
    { 300, 303, -0x8000, 1, 2, 1, 1 },
    { 17, -380, 0x4000, 1, 5, 0, 4 },       // the dog-snout mask and the studded hood
    { 63, -380, -0x4000, 1, 4, 1, 2 },
    { 0, -830, 0x0000, 2, HOST, 2, 6 },     // the host in the horse head
};
static const char *const sGrief[3] = { "No! My love!", "Look at me! Wake up!", "No... no, no, no!" };

enum {
    G_KISS, G_TURN, G_STAND, G_DRAW, G_RING, G_CIRCLE, G_WINDUP, G_STRIKE, G_RECOVER, G_BLOCK, G_STAGGER, G_HURT,
    G_GRIEF, G_DOWN, G_LEAP, G_SLAM, G_RAGE
};

// each guest's own state beside its object's fields
static struct GuestRT {
    struct Object *obj;
    struct TPose want;              // this frame's pose: the rig's eases to it
    s16 turnAt;                     // the intro: the frame its head turns to Mario
    s16 cool;                       // frames before it may attack again
    s16 blockRow;                   // Mario's cuts it parried in a row
    s16 combo;                      // the host's cuts left in his chain
    s16 windup;                     // this attack's wind-up
    s16 strafeT;
    s16 intentT;                    // frames left to reach him once it has the right to attack
    s16 griefT;
    s8 strafe;                      // the circling's way round (+1 / -1)
    u8 intent;                      // it has the right to attack: closing in
    u8 riposte;                     // the next attack answers a parry (no right needed)
    u8 rage;                        // its partner fell: reckless
    u8 hitMario;                    // this strike hit him
    u8 grieved;
    s16 hitRow;                     // cuts landed on its guard in a row (the fourth is parried: no stunlock by mashing)
    s16 openT;                      // frames left open after its own attack: no parry, no attack (busy for the others)
    s16 farT;                       // the host: frames Mario has kept out of his reach (he leaps after LEAP_FAR)
    u8 leapNext;                    // the host: Mario outran his approach -- his next attack is the leap
    s16 lastHit;                    // gTFrame of the last cut it took (one a frame: the dash cuts along a path)
    f32 snap;                       // how fast the pose eases (1: at once)
} sG[GUESTS];

static struct {
    struct Object *sword, *panel;
    s32 landed;                     // the intro: the frame Mario touched down (-1: in the air)
    s32 retry;                      // back after a death: the short intro
    s32 beat;                       // between waves: frames left
    s32 lastAttack;                 // gTFrame an attack began (the next waits a little)
    s32 prompt;                     // gTFrame the pull's prompt was last shown
    s32 knock;                      // Mario thrown back next frame (a clash)
    s32 rageAt;                     // the host's rage began (the lights' red)
    s32 flash;                      // the lights' white flash (frames)
    f32 ringR;                      // the ring's radius before the pull (it closes in)
    s16 knockYaw;
    s16 pullYaw;
    f32 pullOX, pullOZ, shakeX, shakeZ, hiltY;             // the pull: Mario's step from where he began, so his right fist is on the hilt
    s8 camSide;                     // the host's close shots: which side of his face the eye is on
    u8 hostShown, raged, linesDone;
} sP;

/* ------------------------------------------------------------------------------------ helpers */

/* the fight's sounds (e64_sound.c e64_sound_duel: our samples, base/tools/synth_duel.py; in the temple a pool of six
   voices that follow their guest): a guest's voice is one of the townspeople's (the lady a woman's, the men two men's,
   each guest pitched a little its own way; the host a man's well down) */
static const u8 sVoicePitch[GUESTS] = { 96, 104, 108, 92, 100, 112, 68 };
static u8 sThud[GUESTS];            // the body's fall sounded (G_DOWN: once, when it lands)

static void guest_cry_after(s32 frames, struct Object *g, s32 i, s32 cry) {
    s32 voice = sDefs[i].costume == 5 ? 2 + (i & 1) : i == HOST ? 1 : (i & 1);
    e64_sound_cry_after(frames, voice, cry, &g->oPosX, sVoicePitch[i] * 0.01f);
}
#define guest_cry(g, i, cry) guest_cry_after(0, g, i, cry)

static f32 blood_k(void) {
    return MIN(gE64KtBlood, 4) * 0.25f;      // (the katana's blood: the cuts get wetter)
}

static f32 dist2(f32 ax, f32 az, f32 bx, f32 bz) {
    f32 dx = ax - bx, dz = az - bz;
    return sqrtf(dx * dx + dz * dz);
}

static s32 live(s32 i) {
    struct Object *g = sG[i].obj;
    return g != NULL && (g->activeFlags & ACTIVE_FLAG_ACTIVE) && g->oAction != G_DOWN;
}

static void go(struct Object *g, s32 action) {
    g->oAction = action;
    g->oTimer = 0;
}

static void phase(s32 p) {
    gTParty.phase = p;
    gTParty.timer = 0;
}

/* a guest's cut on Mario: thrown back, hurt (the host's harder) */
static void hurt_mario(s32 wedges, f32 fromX, f32 fromZ, s32 hard) {
    struct MarioState *m = gMarioState;
    if (m->invincTimer > 0 || (m->action & (ACT_FLAG_INTANGIBLE | ACT_FLAG_INVULNERABLE))
        || m->action == ACT_WAITING_FOR_DIALOG || sCurrPlayMode != 0) {
        return;
    }
    m->hurtCounter += 4 * wedges;
    gTParty.wedges += wedges;
    m->invincTimer = MARIO_INVINC;
    m->faceAngle[1] = atan2s(fromZ - m->pos[2], fromX - m->pos[0]);
    m->vel[1] = hard ? 30.0f : 22.0f;
    m->forwardVel = hard ? -34.0f : -26.0f;
    set_mario_action(m, hard ? ACT_HARD_BACKWARD_AIR_KB : ACT_BACKWARD_AIR_KB, 0);
    play_sound(SOUND_MARIO_ATTACKED, m->marioObj->header.gfx.cameraToObject);
    e64_sound_reserve(0.3f, 15);                    // (SM64's sounds here: the pool's limiter keeps room for them)
    e64_sound_duel(E64_DUEL_HURT, NULL, 0.0f);      // (the sabre's cut on him)
    t_shake(0.5f);
    gTParty.hitsOnMario++;
}

/* Mario thrown back (a cut, a clash): no attack may begin on him until he is up and his blinking is over */
static s32 knocked(struct MarioState *m) {
    u32 a = m->action;
    return a == ACT_BACKWARD_AIR_KB || a == ACT_HARD_BACKWARD_AIR_KB || a == ACT_BACKWARD_GROUND_KB
        || a == ACT_HARD_BACKWARD_GROUND_KB || a == ACT_SOFT_BACKWARD_GROUND_KB;
}

static s32 mario_open(void) {
    struct MarioState *m = gMarioState;
    return m->invincTimer <= 0 && !knocked(m) && m->health > 0xFF;
}

static void sparkle(f32 x, f32 y, f32 z) {
    struct Object *s = spawn_object(gMarioObject, MODEL_SPARKLES, bhvCoinSparkles);
    if (s != NULL) {
        s->oPosX = x, s->oPosY = y, s->oPosZ = z;
    }
}

/* the blade's tip, roughly, in the pose's phases (for glints and sparks) */
static void blade_at(struct Object *g, f32 up, f32 fwd, f32 *x, f32 *y, f32 *z) {
    f32 sc = g->oTKind == 2 ? 1.12f : 1.0f;
    *x = g->oPosX + sins(g->oFaceAngleYaw) * fwd * sc - coss(g->oFaceAngleYaw) * 25.0f;
    *y = g->oPosY + up * sc;
    *z = g->oPosZ + coss(g->oFaceAngleYaw) * fwd * sc + sins(g->oFaceAngleYaw) * 25.0f;
}

/* the host's close shots (his rage, his end): the eye in front of him, `ang` degrees round from where he faces, on the
   side of him with more room (never against a curtain or a wall), pulled in until it is inside the room */
static const s16 sTables[4][2] = { { -620, -320 }, { 620, -360 }, { 580, 440 }, { -540, 240 } };   // (party.mjs)
static f32 room_room(f32 x, f32 z) {
    f32 mg = MIN(1230.0f - ABS(x), 920.0f - ABS(z));
    s32 i;
    for (i = 0; i < 4; i++) {           // (nor in a high table and its stools)
        mg = MIN(mg, dist2(x, z, sTables[i][0], sTables[i][1]) - 140.0f);
    }
    return MIN(mg, 1000.0f - x);        // (not behind the bar's counter)
}
static f32 host_cam_dist(struct Object *h, s32 side, f32 ang, f32 dist) {
    s16 y = (s16) (h->oFaceAngleYaw + (s16) (side * ang * 182.044f));
    s32 k;
    for (k = 0; k < 6 && room_room(h->oPosX + sins(y) * dist, h->oPosZ + coss(y) * dist) < 40.0f; k++) {
        dist *= 0.82f;
    }
    return dist;
}
static void host_cam_side(struct Object *h, f32 ang, f32 dist) {
    s32 s;
    f32 best = -1e9f;
    for (s = -1; s <= 1; s += 2) {
        s16 y = (s16) (h->oFaceAngleYaw + (s16) (s * ang * 182.044f));
        f32 mg = room_room(h->oPosX + sins(y) * dist, h->oPosZ + coss(y) * dist);
        if (mg > best + 30.0f) {
            best = mg, sP.camSide = s;
        }
    }
}
/* eye `dist` out at `ang` degrees (sP.camSide's way) and `ey` high; focus `fwd` in front of him, `fy` high */
static void host_cam(struct Object *h, f32 ang, f32 dist, f32 ey, f32 fwd, f32 fy, s32 frames) {
    s16 y = (s16) (h->oFaceAngleYaw + (s16) (sP.camSide * ang * 182.044f));
    f32 d = host_cam_dist(h, sP.camSide, ang, dist);
    t_cam(h->oPosX + sins(y) * d, ey, h->oPosZ + coss(y) * d, h->oPosX + sins(h->oFaceAngleYaw) * fwd, fy,
          h->oPosZ + coss(h->oFaceAngleYaw) * fwd, frames);
}

/* ------------------------------------------------------------------------------------ poses */

static void arms_guard(struct TPose *p, f32 k) {
    // en garde: the sabre forward from the right fist, the free arm raised behind (a fencer's), side-on
    p->r[J_RARM][0] = DEG(-55 * k);
    p->r[J_RARM][2] = DEG(10 * k);
    p->r[J_RFORE][0] = DEG(-10 - 30 * k);
    p->r[J_LARM][0] = DEG(-20 * k);
    p->r[J_LARM][2] = DEG(-8 - 50 * k);
    p->r[J_LFORE][0] = DEG(-10 - 90 * k);
    p->r[J_TORSO][1] = DEG(20 * k);
    p->r[J_HEAD][1] = DEG(-16 * k);
}

static void pose_guard(struct TPose *p, s32 t) {
    t_pose_rest(p);
    arms_guard(p, 1.0f);
    p->r[J_LLEG][0] = DEG(14);
    p->r[J_RLEG][0] = DEG(-22);
    p->r[J_RSHIN][0] = DEG(24);
    p->r[J_LSHIN][0] = DEG(18);
    p->r[J_TORSO][0] = DEG(4 + 2 * sins((s16) (t * 0x400)));
    p->lift = -7.0f;
}

static void pose_kiss(struct TPose *p, s32 kind, s32 t) {
    f32 gaze = sins((s16) (t * 0x90)) > 0.6f ? 1.0f : 0.0f;     // now and then they draw back a little to look
    t_pose_rest(p);
    p->r[J_TORSO][0] = DEG(9 - 4 * gaze);
    p->r[J_TORSO][2] = DEG(3 * sins((s16) (t * 0x180)));       // a slow sway, a dance on the spot
    p->r[J_HEAD][0] = DEG(12 - 10 * gaze);
    p->r[J_HEAD][2] = DEG(kind == 0 ? 12 : -10);
    if (kind == 0) {
        // his arms round her waist
        p->r[J_LARM][0] = DEG(-50);
        p->r[J_LARM][2] = DEG(32);
        p->r[J_LFORE][0] = DEG(-55);
        p->r[J_RARM][0] = DEG(-50);
        p->r[J_RARM][2] = DEG(-32);
        p->r[J_RFORE][0] = DEG(-55);
    } else {
        // hers on his shoulders, up on her toes
        p->r[J_LARM][0] = DEG(-112);
        p->r[J_LARM][2] = DEG(22);
        p->r[J_LFORE][0] = DEG(-38);
        p->r[J_RARM][0] = DEG(-112);
        p->r[J_RARM][2] = DEG(-22);
        p->r[J_RFORE][0] = DEG(-38);
        p->r[J_LSHIN][0] = DEG(18);
        p->lift = 3.0f;
    }
}

static void pose_windup(struct TPose *p, f32 k) {
    // the sabre raised over the head, leaning back, the free hand aimed at him
    t_pose_rest(p);
    p->r[J_RARM][0] = DEG(-55 - 115 * k);
    p->r[J_RARM][2] = DEG(10 + 10 * k);
    p->r[J_RFORE][0] = DEG(-40 + 10 * k);
    p->r[J_LARM][0] = DEG(-20 - 60 * k);
    p->r[J_LARM][2] = DEG(-58 + 40 * k);
    p->r[J_LFORE][0] = DEG(-100 + 85 * k);
    p->r[J_TORSO][0] = DEG(4 - 14 * k);
    p->r[J_TORSO][1] = DEG(20 + 14 * k);
    p->r[J_HEAD][1] = DEG(-16 - 10 * k);
    p->r[J_LLEG][0] = DEG(14 + 6 * k);
    p->r[J_RLEG][0] = DEG(-22 - 6 * k);
    p->r[J_RSHIN][0] = DEG(24 + 10 * k);
    p->lift = -7.0f - 6.0f * k;
}

static void pose_strike(struct TPose *p, f32 k) {
    // down and through, a long step in
    t_pose_rest(p);
    p->r[J_RARM][0] = DEG(-170 + 175 * k);
    p->r[J_RARM][2] = DEG(20 - 30 * k);
    p->r[J_RFORE][0] = DEG(-30 + 25 * k);
    p->r[J_LARM][0] = DEG(-80 + 100 * k);
    p->r[J_LARM][2] = DEG(-18 - 40 * k);
    p->r[J_LFORE][0] = DEG(-15 - 30 * k);
    p->r[J_TORSO][0] = DEG(-10 + 34 * k);
    p->r[J_TORSO][1] = DEG(34 - 50 * k);
    p->r[J_HEAD][0] = DEG(-12 * k);
    p->r[J_LLEG][0] = DEG(26);
    p->r[J_RLEG][0] = DEG(-38);
    p->r[J_RSHIN][0] = DEG(30);
    p->r[J_LSHIN][0] = DEG(10);
    p->lift = -16.0f;
}

static void pose_block(struct TPose *p) {
    // a high parry: the blade up across the face, leaning away
    t_pose_rest(p);
    p->r[J_RARM][0] = DEG(-118);
    p->r[J_RARM][2] = DEG(-30);
    p->r[J_RFORE][0] = DEG(-70);
    p->r[J_LARM][0] = DEG(-10);
    p->r[J_LARM][2] = DEG(-60);
    p->r[J_LFORE][0] = DEG(-90);
    p->r[J_TORSO][0] = DEG(-14);
    p->r[J_TORSO][1] = DEG(-10);
    p->r[J_HEAD][0] = DEG(-10);
    p->r[J_LLEG][0] = DEG(24);
    p->r[J_RLEG][0] = DEG(-10);
    p->r[J_LSHIN][0] = DEG(20);
    p->lift = -8.0f;
}

/* the host levels his sabre at Mario and glares down it (the rage's second half; TEST_LINEUP pose 7). The sabre sits
   across the fist (masque.mjs sabre: forward, a little up, with the arm hanging), so arm + forearm pitch alone points it
   up as the fist rises: the arm comes up to the side instead (a roll about the forward axis keeps it forward), the
   elbow bent so the point comes in on the line he looks along. v >= 0: the line-up's candidates (party_costumes.py
   PARTY_LEVEL=1), one per guest */
static void pose_level(struct TPose *p, s32 v) {
    static const s16 sV[7][5] = {      // the arm (x, y, z), the forearm (x, its twist y)
        { -120, -60, 0, -10, 120 }, { -150, -60, 0, 0, 120 }, { -150, -30, -15, 0, 150 }, { -150, -90, 15, 0, 90 },
        { -135, -60, 0, 0, 120 }, { -150, -120, 30, 0, 60 }, { -150, -60, 0, 0, 120 },
    };
    const s16 *a = sV[v < 0 ? 1 : v % 7];
    p->r[J_RARM][0] = DEG(a[0]);
    p->r[J_RARM][1] = DEG(a[1]);
    p->r[J_RARM][2] = DEG(a[2]);
    p->r[J_RFORE][0] = DEG(a[3]);
    p->r[J_RFORE][1] = DEG(a[4]);
    p->r[J_LARM][0] = DEG(-30);
    p->r[J_LARM][2] = DEG(30);
    p->r[J_LFORE][0] = DEG(-70);
    p->r[J_TORSO][0] = DEG(12);
    p->r[J_HEAD][0] = DEG(-4);
    p->lift = -8.0f;
}

static void pose_kneel(struct TPose *p, f32 k, s32 t) {
    // down on one knee, bowed, the arms reaching to the ground (grief; the host beaten)
    t_pose_rest(p);
    p->r[J_LLEG][0] = DEG(-85 * k);
    p->r[J_LSHIN][0] = DEG(85 * k);
    p->r[J_RLEG][0] = DEG(8 * k);
    p->r[J_RSHIN][0] = DEG(96 * k);
    p->r[J_TORSO][0] = DEG(26 * k + 3 * sins((s16) (t * 0x500)) * k);    // (the shoulders shake)
    p->r[J_HEAD][0] = DEG(24 * k);
    p->r[J_RARM][0] = DEG(-38 * k);
    p->r[J_LARM][0] = DEG(-44 * k);
    p->r[J_RFORE][0] = DEG(-20 * k);
    p->r[J_LFORE][0] = DEG(-16 * k);
    p->lift = -44.0f * k;
}

/* ------------------------------------------------------------------------------------ hits on a guest */

static void guest_fall(struct Object *g, s32 i) {
    s32 q = sDefs[i].partner;
    go(g, G_DOWN);
    g->oForwardVel = i == HOST ? -6.0f : -16.0f;
    g->oVelY = i == HOST ? 0.0f : 20.0f;
    gTParty.kills++;
    if (gTParty.left > 0) {
        gTParty.left--;
    }
    // the felling blow: the heavy cut, the blood, the death cry (the host's last cry comes as he goes down, finale)
    if (i == HOST) {
        e64_sound_reserve(0.9f, 24);    // (the finale's BIG_POUND comes on top of his: room for it first)
    }
    if (e64_sound_duel(E64_DUEL_KILL, &g->oPosX, 0.0f) < 0) {
        play_sound(SOUND_OBJ_DYING_ENEMY1, g->header.gfx.cameraToObject);
    }
    e64_sound_duel_after(2, E64_DUEL_GORE, &g->oPosX, 0.6f + 0.4f * blood_k());     // (the spatter after the cut)
    guest_cry_after(4, g, i, i == HOST ? E64_CRY_AGH : E64_CRY_DOWN);
    sThud[i] = i == HOST;           // (the host's fall: the finale's)
    t_blood_burst(g, TRUE);
    if (gE64Temple.lastHitKind != E64_HIT_PUNCH) {
        gE64Temple.weaponKills++;
    }
    // the other of the couple: grief, then fury
    if (i != HOST && q != i && live(q) && !sG[q].grieved) {
        sG[q].grieved = TRUE;
        sG[q].rage = TRUE;
        sG[q].intent = FALSE;
        go(sG[q].obj, G_GRIEF);
        guest_cry_after(10, sG[q].obj, q, E64_CRY_SCREAM);      // (the partner's scream, after the death cry)
        gTParty.griefs++;
        sP.flash = 8;
        if (sDefs[i].wave == 0 || sP.linesDone < 3) {
            t_text(sGrief[i / 2 % 3], 70);
            sP.linesDone++;
        }
    }
    if (i == HOST) {
        gTParty.hostHp = 0;
        gTParty.hold = 16;          // the last blow holds
        phase(T_P_FINALE);
    }
}

static void clash(struct Object *g, s32 i) {
    struct MarioState *m = gMarioState;
    f32 x = (g->oPosX + m->pos[0]) * 0.5f, z = (g->oPosZ + m->pos[2]) * 0.5f;
    gTParty.clashes++;
    gTParty.hold = 8;
    sP.flash = 5;
    sG[i].intent = FALSE;
    sG[i].cool = 40;
    sG[i].openT = STAGGER_LEN;
    go(g, G_STAGGER);
    g->oForwardVel = -22.0f;
    g->oMoveAngleYaw = g->oAngleToMario;
    sP.knock = 1;
    sP.knockYaw = g->oAngleToMario + 0x8000;
    if (e64_sound_duel(E64_DUEL_CLASH, NULL, 0.0f) < 0) {
        play_sound(SOUND_GENERAL_CLAM_SHELL1, g->header.gfx.cameraToObject);
        play_sound(SOUND_GENERAL_METAL_POUND, g->header.gfx.cameraToObject);
    }
    sparkle(x, m->pos[1] + 120.0f, z);
    sparkle(x, m->pos[1] + 100.0f, z);
    t_shake(1.0f);
}

static s32 guest_hit(struct Object *g, s32 kind, UNUSED s32 dmg) {
    s32 i = g->oTAux, a = g->oAction;
    s16 face = (s16) (g->oAngleToMario - g->oFaceAngleYaw);
    f32 chance;
    if (i < 0 || i >= GUESTS || sG[i].obj != g) {
        return 0;       // (a registry slot outlives its guest: the object's slot taken by a coin, a sparkle)
    }
    if (gTParty.phase != T_P_FIGHT || a == G_DOWN || sG[i].lastHit == gTFrame || (g->oTKind == 2 && !sP.hostShown)) {
        return 0;
    }
    if (a == G_RING && sDefs[i].wave != gTParty.wave) {
        // (the next wave watching from the ring is not in the fight: a cut swept past their way once pulled one in --
        //  hurt or parrying, it came out circling and attacking beside the wave in the fight)
        return 0;
    }
    if (a == G_RAGE || (a == G_HURT && g->oTimer < 5)) {
        sG[i].lastHit = gTFrame;
        return 1;
    }
    // blade meets blade: cut into its swing (a timed answer: the wind-up's last frames, the swing's first)
    if ((a == G_WINDUP && g->oTimer >= sG[i].windup - CLASH_EARLY) || (a == G_STRIKE && g->oTimer <= 1)) {
        sG[i].lastHit = gTFrame;
        clash(g, i);
        return 1;
    }
    // a cut into the raised blade before that is turned aside and the wind-up goes on (the tell is the cue to get
    // out, not to cut: mashing into it takes the blow). Before 2026-12-09 it landed and broke the wind-up.
    if (a == G_WINDUP) {
        sG[i].lastHit = gTFrame;
        gTParty.blocks++;
        // Mario's cut turned aside by the raised blade: the parry's steel, lighter (counted with the parries)
        if (e64_sound_duel(E64_DUEL_PARRY, &g->oPosX, 0.4f) < 0) {
            play_sound(SOUND_GENERAL_CLAM_SHELL1, g->header.gfx.cameraToObject);
        }
        {
            f32 x, y, z;
            blade_at(g, 250.0f, -20.0f, &x, &y, &z);
            sparkle(x, y, z);
        }
        sP.knock = 2;
        sP.knockYaw = g->oAngleToMario + 0x8000;
        return 1;
    }
    // a parry: facing him, on guard (circling, not winding up), not three in a row, not reckless, never while open
    // after its own attack (the reward for waiting); before 2026-12-09 a guest hit once parried the next cut for sure
    // and answered at once (an 8-frame wind-up): a combo of 2-3 cuts always ended in a hit on Mario
    chance = g->oTKind == 2 ? (sP.raged ? PARRY_HOST_RAGED : PARRY_HOST) : (sDefs[i].wave == 0 ? PARRY_GUEST : PARRY_GUEST2);
    if (gTFrame - sG[i].lastHit > 45) {
        sG[i].hitRow = 0;
    }
    if (sG[i].rage) {
        chance = 0.0f;
    }
    if (a == G_BLOCK) {
        chance = 1.0f;      // (the blade already up: a cut into a parry is parried)
    }
    if (sG[i].hitRow >= POISE) {
        chance = 1.0f;      // (POISE cuts landed on its guard in a row: the next is parried -- mashing does not pin it)
        face = 0;
    }
    if (sG[i].openT > 0) {
        chance = 0.0f;
    }
    sG[i].lastHit = gTFrame;
    if ((a == G_CIRCLE || a == G_BLOCK || a == G_HURT || a == G_RING) && ABS(face) < 0x3800
        && (sG[i].blockRow < 2 || chance >= 1.0f) && random_float() < chance) {
        sG[i].blockRow++;
        sG[i].hitRow = 0;
        gTParty.blocks++;
        if (a != G_BLOCK) {
            go(g, G_BLOCK);     // (a cut into the parry does not hold it there: its answer comes on time)
        }
        g->oForwardVel = -10.0f;
        g->oMoveAngleYaw = g->oAngleToMario;
        g->oFaceAngleYaw = g->oAngleToMario;
        sG[i].riposte = TRUE;
        if (e64_sound_duel(E64_DUEL_PARRY, &g->oPosX, 0.0f) < 0) {
            play_sound(SOUND_GENERAL_CLAM_SHELL1, g->header.gfx.cameraToObject);
        }
        {
            f32 x, y, z;
            blade_at(g, 170.0f, 40.0f, &x, &y, &z);
            sparkle(x, y, z);
        }
        sP.knock = 2;
        sP.knockYaw = g->oAngleToMario + 0x8000;
        return 1;
    }
    // a cut lands
    sG[i].blockRow = 0;
    if (sG[i].openT <= 0) {
        sG[i].hitRow++;
    }
    g->oTHp -= kind == E64_HIT_KATANA ? 1 : 1;
    t_pose(g)->flash = 10;
    g->oMoveAngleYaw = g->oAngleToMario;
    if (sG[i].intent) {
        sG[i].intent = FALSE;
    }
    if (i == HOST) {
        gTParty.hostHp = MAX(0, g->oTHp);
    }
    if (g->oTHp <= 0) {
        guest_fall(g, i);
        return 1;
    }
    // a cut lands: flesh (wetter with the blade's blood), the spatter, a cry of pain (the host's low)
    e64_sound_duel(E64_DUEL_FLESH, &g->oPosX, blood_k());
    e64_sound_duel_after(2, E64_DUEL_GORE, &g->oPosX, 0.25f + 0.5f * blood_k());
    guest_cry_after(3, g, i, E64_CRY_OW + (s32) (random_float() * 2.99f));
    t_blood_burst(g, FALSE);
    go(g, G_HURT);
    g->oForwardVel = i == HOST ? -8.0f : -12.0f;     // (-12 / -22: thrown out of reach of the next cut)
    g->oVelY = i == HOST ? 0.0f : 10.0f;
    sG[i].cool = MAX(sG[i].cool, 20);
    if (i == HOST && !sP.raged && g->oTHp <= HOST_HP / 2) {
        sP.raged = TRUE;
        go(g, G_RAGE);
    }
    return 1;
}

/* ------------------------------------------------------------------------------------ a guest */

void bhv_e64t_guest_init(void) {
    s32 i = (o->oBhvParams >> 24) & 0xFF;
    const struct GuestDef *d = &sDefs[MIN(i, GUESTS - 1)];
    struct TPose *p;
    i = MIN(i, GUESTS - 1);
    bzero(&sG[i], sizeof(sG[i]));
    sThud[i] = FALSE;
    sG[i].obj = o;
    sG[i].strafe = (i & 1) ? 1 : -1;
    sG[i].snap = 0.35f;
    o->oTAux = i;
    o->oTKind = d->kind;
    o->oTHp = d->kind == 2 ? HOST_HP : GUEST_HP;
    o->oPosX = o->oHomeX = d->x;
    o->oPosZ = o->oHomeZ = d->z;
    o->oPosY = o->oHomeY = d->kind == 2 ? 70.0f : 0.0f;
    o->oFaceAngleYaw = o->oMoveAngleYaw = d->yaw;
    o->oGravity = -4.0f;
    o->oFriction = 0.9f;
    o->oBuoyancy = 1.3f;
    o->oWallHitboxRadius = 50.0f;
    o->hitboxRadius = d->kind == 2 ? 60.0f : 50.0f;
    o->hitboxHeight = d->kind == 2 ? 200.0f : 180.0f;
    o->oTPhase = random_float();
    cur_obj_become_intangible();    // (no SM64 contact: their cuts and Mario's body are handled here)
    t_rig_alloc(o);
    p = t_pose(o);
    p->costume = d->costume;
    if (d->kind == 2) {
        obj_scale(o, 1.12f);        // (the host: a head taller)
    }
    p->hide = 1;                    // the sabre in its sheath
    if (gTParty.phase != T_P_INTRO || sP.retry) {
        // (no intro, or back after a death: swords out, in their ring)
        p->hide = 2;
        go(o, d->kind == 2 ? G_STAND : G_RING);
        pose_guard(p, 0);
    } else if (d->kind == 2) {
        go(o, G_STAND);
    } else {
        go(o, G_KISS);
        pose_kiss(p, d->kind, i * 37);
    }
    sG[i].want = *p;
    t_hit_register(o, guest_hit);
}

/* the ring round the blade before the pull (and the next wave's watching place): each its own slot */
static void ring_spot(s32 i, f32 r, f32 *x, f32 *z) {
    s16 a = (s16) (i * 0x2AAA + 0x1555 + gTFrame * 24);
    *x = SWORD_X + sins(a) * r;
    *z = SWORD_Z + coss(a) * r;
}

/* walk to (x, z) facing `face`; -> TRUE when there */
static s32 walk_to(struct Object *g, f32 x, f32 z, f32 speed, s16 face) {
    f32 d = dist2(g->oPosX, g->oPosZ, x, z);
    if (d < 20.0f) {
        g->oForwardVel = approach_f32(g->oForwardVel, 0.0f, 2.0f, 2.0f);
        g->oFaceAngleYaw = approach_s16_symmetric(g->oFaceAngleYaw, face, 0x600);
        return TRUE;
    }
    g->oMoveAngleYaw = atan2s(z - g->oPosZ, x - g->oPosX);
    g->oForwardVel = approach_f32(g->oForwardVel, MIN(speed, d * 0.25f), 1.5f, 2.0f);
    g->oFaceAngleYaw = approach_s16_symmetric(g->oFaceAngleYaw, d > 150.0f ? g->oMoveAngleYaw : face, 0x500);
    return FALSE;
}

/* the fighters busy with an attack: closing in for it, winding up, striking, leaping, or open after it (at most one) */
static s32 attackers(void) {
    s32 i, n = 0;
    for (i = 0; i < GUESTS; i++) {
        struct Object *g = sG[i].obj;
        if (live(i) && (sG[i].intent || sG[i].openT > 0 || g->oAction == G_WINDUP || g->oAction == G_STRIKE
                        || g->oAction == G_LEAP || (g->oAction == G_SLAM && sP.hostShown))) {
            n++;
        }
    }
    return n;
}

/* a fighter's opening after its swing */
static s32 recover_len(s32 i) {
    return i == HOST ? (sP.raged ? RECOVER_HOST_RAGED : RECOVER_HOST) : RECOVER_GUEST;
}

/* may a new attack begin now: nobody else busy, a breath after the last one, Mario on his feet and not blinking */
static s32 may_attack(void) {
    return attackers() == 0 && gTFrame - sP.lastAttack > ATTACK_GAP && mario_open();
}

static void start_windup(struct Object *g, s32 i, s32 len) {
    go(g, G_WINDUP);
    sG[i].windup = len;
    sG[i].intent = FALSE;
    sG[i].hitMario = FALSE;
    sP.lastAttack = gTFrame;
}

/* circling him with the blade up: strafing round at its distance, closing in when it has the right to attack */
static void circle(struct Object *g, s32 i) {
    struct MarioState *m = gMarioState;
    s32 host = i == HOST, j;
    f32 want = sG[i].intent ? 150.0f : (host ? 300.0f : 270.0f + (i & 3) * 18.0f);
    f32 d = g->oDistanceToMario, rad, tan, vx, vz;
    s16 to = g->oAngleToMario;

    g->oFaceAngleYaw = approach_s16_symmetric(g->oFaceAngleYaw, to, 0x700);
    if (--sG[i].strafeT <= 0) {
        sG[i].strafeT = 45 + (random_u16() % 70);
        if (random_u16() & 1) {
            sG[i].strafe = -sG[i].strafe;
        }
    }
    rad = MIN(MAX((d - want) * 0.1f, -9.0f), sG[i].intent ? 20.0f + 3.0f * sG[i].rage : 12.0f);
    tan = sG[i].intent ? 0.0f : sG[i].strafe * (host ? 4.0f : 6.0f);
    vx = sins(to) * rad + sins(to + 0x4000) * tan;
    vz = coss(to) * rad + coss(to + 0x4000) * tan;
    // apart from the others
    for (j = 0; j < GUESTS; j++) {
        struct Object *h = sG[j].obj;
        f32 dd;
        if (j == i || !live(j)) {
            continue;
        }
        dd = dist2(g->oPosX, g->oPosZ, h->oPosX, h->oPosZ);
        if (dd < 150.0f && dd > 1.0f) {
            vx += (g->oPosX - h->oPosX) / dd * (150.0f - dd) * 0.08f;
            vz += (g->oPosZ - h->oPosZ) / dd * (150.0f - dd) * 0.08f;
        }
    }
    g->oMoveAngleYaw = atan2s(vz, vx);
    g->oForwardVel = approach_f32(g->oForwardVel, sqrtf(vx * vx + vz * vz), 2.0f, 3.0f);
    // up on to the stage after him (a hop when a wall stops it and he is above)
    if ((g->oMoveFlags & OBJ_MOVE_HIT_WALL) && m->pos[1] > g->oPosY + 40.0f && (g->oMoveFlags & OBJ_MOVE_ON_GROUND)) {
        g->oVelY = 34.0f;
    }
    if (sG[i].cool > 0) {
        sG[i].cool--;
    }
    if (gE64Temple.test & TEST_PEACE) {
        sG[i].intent = FALSE;
        sG[i].riposte = FALSE;
        return;
    }
    // the right to attack: one in the whole room at a time, a moment between them
    if (sG[i].leapNext && d < 250.0f) {
        sG[i].leapNext = FALSE;     // (he came back in reach: a cut, not a leap)
    }
    if (!sG[i].intent && !sG[i].leapNext && sG[i].cool <= 0 && sG[i].openT <= 0 && may_attack() && d < 520.0f) {
        sG[i].intent = TRUE;
        sG[i].intentT = host ? HOST_CHASE : 90;     // (it gives up if it cannot reach him in time)
    }
    if (sG[i].intent && --sG[i].intentT <= 0) {
        sG[i].intent = FALSE;
        sG[i].cool = 20;
        if (host) {
            sG[i].cool = 0;
            sG[i].leapNext = TRUE;      // (he could not catch him: he leaps after him instead -- no walking him down)
        }
    }
    if (sG[i].intent && !mario_open()) {
        sG[i].intent = FALSE;       // (he was knocked down meanwhile: no blow on a downed Mario)
        sG[i].cool = 20;
    }
    if (sG[i].intent && d < (host ? 230.0f : 215.0f) && ABS(m->pos[1] - g->oPosY) < 150.0f) {
        s32 w = host ? (sP.raged ? WIND_HOST_RAGED : WIND_HOST) : (sDefs[i].wave == 0 ? WIND_GUEST : WIND_GUEST2);
        start_windup(g, i, w - (sG[i].rage ? WIND_RECKLESS : 0));
        if (host) {
            sG[i].combo = sP.raged ? 1 : 0;     // (1 / 2: a chained cut came at once)
        }
    }
    // the host's leap: from afar, over the floor, a slam where he lands (the ring of force harmless: see G_SLAM)
    sG[i].farT = d > 520.0f ? sG[i].farT + 1 : 0;
    if (host && sG[i].cool <= 0 && sG[i].openT <= 0 && d > (sG[i].leapNext ? 250.0f : 380.0f) && d < 1400.0f
        && ((random_u16() % (sP.raged ? LEAP_ODDS_RAGED : LEAP_ODDS)) == 0 || sG[i].farT > LEAP_FAR || sG[i].leapNext)
        && may_attack()) {
        sG[i].farT = 0;
        sG[i].leapNext = FALSE;
        go(g, G_LEAP);
        sG[i].hitMario = FALSE;
        sP.lastAttack = gTFrame;
    }
}

static void strike_check(struct Object *g, s32 i) {
    struct MarioState *m = gMarioState;
    f32 reach = i == HOST ? 220.0f : 200.0f;
    s16 off = (s16) (g->oAngleToMario - g->oFaceAngleYaw);
    if (sG[i].hitMario || g->oDistanceToMario > reach || ABS(off) > DEG(62) || ABS(m->pos[1] - g->oPosY) > 140.0f) {
        return;
    }
    sG[i].hitMario = TRUE;
    hurt_mario(1, g->oPosX, g->oPosZ, FALSE);     // (the host's: 2 wedges and a hard knock-back before)
}

static void guest_pose(struct Object *g, s32 i) {
    struct TPose *w = &sG[i].want;
    s32 a = g->oAction, t = g->oTimer;
    f32 k;
    sG[i].snap = 0.35f;
    switch (a) {
        case G_KISS:
            pose_kiss(w, g->oTKind, t + i * 37);
            break;
        case G_TURN:
        case G_STAND:
            t_pose_rest(w);
            w->r[J_HEAD][1] = (s16) g->oTF0;
            w->r[J_TORSO][0] = DEG(2 * sins((s16) (t * 0x200)));     // breathing
            if (!(t_pose(g)->hide & 1)) {
                arms_guard(w, 0.6f);
                w->r[J_HEAD][1] += DEG(-10);
            }
            if (i == HOST && gTParty.phase == T_P_INTRO) {
                // the host: his hand comes up to point at the intruder, then at the blade in the floor
                s32 lt = gTParty.timer - (sP.landed + 120);
                if (lt > 60 && lt < 150) {
                    w->r[J_LARM][0] = DEG(-80);
                    w->r[J_LARM][2] = DEG(-10);
                    w->r[J_LFORE][0] = DEG(-5);
                } else if (lt > 160 && lt < 250) {
                    w->r[J_RARM][0] = DEG(-60);
                    w->r[J_RFORE][0] = DEG(-5);
                    w->r[J_TORSO][0] = DEG(8);
                }
            }
            break;
        case G_DRAW:
            t_pose_rest(w);
            k = MIN(1.0f, t / 8.0f);
            if (t < 8) {
                w->r[J_RARM][0] = DEG(-30 * k);
                w->r[J_RARM][2] = DEG(-45 * k);
                w->r[J_RFORE][0] = DEG(-60 * k);
            } else {
                arms_guard(w, MIN(1.0f, (t - 8) / 8.0f));
                w->r[J_RARM][0] += DEG(-50 * (1.0f - MIN(1.0f, (t - 8) / 8.0f)));
            }
            w->r[J_HEAD][1] = (s16) g->oTF0;
            break;
        case G_RING:
        case G_CIRCLE:
            g->oTPhase += ABS(g->oForwardVel) * 0.0075f;
            if (g->oTPhase > 1.0f) {
                g->oTPhase -= 1.0f;
            }
            if (ABS(g->oForwardVel) > 2.0f) {
                t_pose_walk(w, g->oTPhase, MIN(1.0f, ABS(g->oForwardVel) / 16.0f));
                arms_guard(w, 1.0f);
                w->lift -= 6.0f;
            } else {
                pose_guard(w, gTFrame + i * 11);
            }
            if (gTParty.phase == T_P_PULL && gTParty.timer >= PULL_LEN && gTParty.timer < PULL_LEN + 34) {
                // the blade out of the floor: they raise theirs (a salute before the dance)
                s32 st = gTParty.timer - PULL_LEN - (i % 6) * 3;
                if (st > 0 && st < 22) {
                    w->r[J_RARM][0] = DEG(-150);
                    w->r[J_RFORE][0] = DEG(-10);
                    w->r[J_TORSO][1] = 0;
                }
            }
            break;
        case G_WINDUP:
            pose_windup(w, MIN(1.0f, (f32) t / WIND_RAISE));    // (raised, then held up: the tell)
            break;
        case G_STRIKE:
            pose_strike(w, MIN(1.0f, t / 3.0f));
            sG[i].snap = 1.0f;
            break;
        case G_RECOVER:
            pose_strike(w, 1.0f);
            if (t > recover_len(i) - 12) {      // (the blade down most of the opening: 8 frames before)
                pose_guard(w, t);
                sG[i].snap = 0.15f;
            }
            break;
        case G_BLOCK:
            pose_block(w);
            sG[i].snap = 0.6f;
            break;
        case G_STAGGER:
            t_pose_hurt(w, MIN(1.0f, t / 24.0f) * 0.6f);
            w->r[J_RARM][0] = DEG(-140);
            w->r[J_RFORE][0] = DEG(-20);
            sG[i].snap = 0.6f;
            break;
        case G_HURT:
            t_pose_hurt(w, MIN(1.0f, t / 18.0f));
            sG[i].snap = 0.6f;
            break;
        case G_GRIEF:
            if (g->oForwardVel > 3.0f) {
                g->oTPhase += g->oForwardVel * 0.0075f;
                if (g->oTPhase > 1.0f) {
                    g->oTPhase -= 1.0f;
                }
                t_pose_walk(w, g->oTPhase, MIN(1.0f, g->oForwardVel / 16.0f));
            } else {
                pose_kneel(w, 1.0f, t);
            }
            break;
        case G_DOWN:
            t_pose_down(w, MIN(1.0f, t / 14.0f));
            sG[i].snap = 0.5f;
            break;
        case G_LEAP: {
            f32 cr = sP.hostShown ? LEAP_CROUCH : 10.0f;
            if (t < cr) {
                pose_windup(w, MIN(1.0f, t / 10.0f));
                w->lift = -30.0f * MIN(1.0f, t / 10.0f);
            } else {
                pose_windup(w, 1.0f);
                w->r[J_LLEG][0] = DEG(-40);
                w->r[J_RLEG][0] = DEG(20);
                w->r[J_LSHIN][0] = DEG(70);
            }
            break;
        }
        case G_SLAM:
            pose_strike(w, 1.0f);
            w->lift = -40.0f * MAX(0.0f, 1.0f - t / 30.0f) - 16.0f;
            sG[i].snap = t < 2 ? 1.0f : 0.2f;
            break;
        case G_RAGE:
            // his rage: the head thrown back in a laugh, both arms up, the sabre high; then he levels it at Mario and
            // glares down the blade, leaning in
            pose_guard(w, t);
            if (t < 44) {
                f32 shake = sins((s16) (t * 0x1C00)) * 3.0f;
                w->r[J_RARM][0] = DEG(-165);
                w->r[J_RARM][2] = DEG(-12);
                w->r[J_LARM][0] = DEG(-150);
                w->r[J_LARM][2] = DEG(25);
                w->r[J_TORSO][0] = DEG(-10 + shake);
                w->r[J_HEAD][0] = DEG(-18 + shake * 2.0f);     // (back in the laugh, the horse's face still to the eye)
            } else {
                pose_level(w, -1);
                sG[i].snap = t < 50 ? 0.5f : 0.35f;
            }
            break;
    }
    if (i == HOST && gTParty.phase == T_P_FINALE) {
        // beaten: he staggers, sinks to his knees, the sabre falls; then he goes down
        s32 ft = gTParty.timer;
        if (ft < 20) {
            t_pose_hurt(w, ft / 20.0f * 0.5f);
        } else if (ft < 118) {
            // on his knees: his head comes up to Mario (the line), a hand reaching a little toward him; then it sinks
            f32 up = MIN(1.0f, MAX(0.0f, (ft - 46) / 14.0f)) * (1.0f - MIN(1.0f, MAX(0.0f, (ft - 88) / 22.0f)));
            pose_kneel(w, MIN(1.0f, (ft - 20) / 25.0f), ft);
            w->r[J_TORSO][0] = DEG(16 - 8 * up);
            w->r[J_HEAD][0] = DEG(24 - 46 * up);
            if (ft > 52 && ft < 100) {
                w->r[J_LARM][0] = DEG(-55 * up);
                w->r[J_LFORE][0] = DEG(-20 * up);
            }
            sG[i].snap = 0.12f;
        } else {
            t_pose_down(w, MIN(1.0f, (ft - 118) / 18.0f));
            sG[i].snap = 0.25f;
        }
        if (ft < 20) {
            sG[i].snap = 0.25f;
        }
    }
}

/* the rig's pose eases to the wanted one (angles the short way round) */
static void ease_pose(struct Object *g, s32 i) {
    struct TPose *p = t_pose(g), *w = &sG[i].want;
    f32 k = sG[i].snap;
    s32 j, c;
    for (j = 0; j < J_COUNT; j++) {
        for (c = 0; c < 3; c++) {
            p->r[j][c] += (s16) ((s16) (w->r[j][c] - p->r[j][c]) * k);
        }
    }
    p->lift += (w->lift - p->lift) * k;
}

void bhv_e64t_guest_loop(void) {
    struct MarioState *m = gMarioState;
    s32 i = o->oTAux, a = o->oAction, t = o->oTimer;
    struct TPose *p = t_pose(o);
    s16 to = o->oAngleToMario;

    if (gE64Temple.test & TEST_LINEUP) {
        o->oPosX = (f32) (-330 + i * 110), o->oPosY = 0.0f, o->oPosZ = 250.0f;
        o->oFaceAngleYaw = o->oMoveAngleYaw = (s16) (((u32) gE64Temple.test >> 24) << 8);
        o->oForwardVel = 0.0f;
        switch (((u32) gE64Temple.test >> 21) & 7) {   // (the pose: bits 21-23)
            case 1: pose_windup(p, 1.0f); break;
            case 2: pose_strike(p, 1.0f); break;
            case 3: pose_block(p); break;
            case 4: t_pose_walk(p, 0.12f + 0.1f * (f32) i, 1.0f); break;
            case 5: pose_kiss(p, i & 1, 0); break;
            case 6: pose_kneel(p, 1.0f, 0); break;
            case 7: pose_guard(p, 0); pose_level(p, i); break;
            default: pose_guard(p, 0); break;
        }
        p->hide = 2;
        cur_obj_unhide();
        return;
    }
    if (a != G_DOWN) {
        t_hit_register(o, guest_hit);
    }
    if (gTParty.hold > 0 && (a != G_DOWN || i == HOST)) {
        // hitstop: frozen mid-move
        o->oTimer--;
        return;
    }
    cur_obj_update_floor_and_walls();
    if (sG[i].openT > 0 && --sG[i].openT == 0) {
        sP.lastAttack = gTFrame;    // (the next attack's gap counts from the end of this one's opening)
    }
    switch (a) {
        case G_KISS:
            o->oForwardVel = 0.0f;
            break;
        case G_TURN:
            // the head first, then the body, a step back from the partner
            o->oTF0 = (f32) approach_s16_symmetric((s16) o->oTF0, CLAMPV((s16) (to - o->oFaceAngleYaw), -DEG(75), DEG(75)), 0x500);
            if (t > 12) {
                o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, to, 0x300);
                o->oTF0 = (f32) (s16) ((s16) o->oTF0 * 0.9f);
            }
            if (t > 6 && t < 22 && i != HOST) {
                o->oMoveAngleYaw = sDefs[i].yaw + 0x8000;
                o->oForwardVel = 3.0f;
            } else {
                o->oForwardVel = 0.0f;
            }
            if (t > 40) {
                go(o, G_STAND);
            }
            break;
        case G_STAND:
            o->oForwardVel = 0.0f;
            o->oTF0 = (f32) approach_s16_symmetric((s16) o->oTF0, CLAMPV((s16) (to - o->oFaceAngleYaw), -DEG(60), DEG(60)), 0x300);
            o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, to, 0x180);
            break;
        case G_DRAW:
            o->oForwardVel = 0.0f;
            o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, to, 0x300);
            if (t == 8) {
                p->hide = 2;     // the sabre out of its sheath, in the fist
                sG[i].want.hide = 2;
                if (e64_sound_duel(E64_DUEL_DRAW, &o->oPosX, 0.0f) < 0) {
                    cur_obj_play_sound_2(SOUND_GENERAL_SWISH_AIR);
                }
            }
            if (t == 14) {
                f32 x, y, z;
                blade_at(o, 150.0f, 70.0f, &x, &y, &z);
                sparkle(x, y, z);
            }
            if (t > 18) {
                go(o, i == HOST ? G_STAND : G_RING);
            }
            break;
        case G_RING: {
            f32 x, z, r = gTParty.phase == T_P_FIGHT ? 640.0f : sP.ringR;
            ring_spot(i, r, &x, &z);
            walk_to(o, x, z, 9.0f, to);
            if (gTParty.phase == T_P_FIGHT && sDefs[i].wave == gTParty.wave && sP.beat <= 0) {
                go(o, G_CIRCLE);
                sG[i].cool = 15 + i * 12;
            }
            break;
        }
        case G_CIRCLE:
            if (sG[i].riposte && !(gE64Temple.test & TEST_PEACE)) {
                if (o->oDistanceToMario >= 300.0f) {
                    sG[i].riposte = FALSE;
                } else if (may_attack()) {
                    sG[i].riposte = FALSE;
                    start_windup(o, i, WIND_ANSWER);    // the answer to a parry: a full, told wind-up (was 8-9 frames)
                    break;
                }
            }
            circle(o, i);
            break;
        case G_WINDUP:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 6.0f, 6.0f);     // (planted for the tell: it slid ~80 in)
            o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, to, 0x400);
            if (t == TELL_AT) {
                // the tell: the blade glints, up over his head (held there till the strike)
                f32 x, y, z;
                blade_at(o, 250.0f, -20.0f, &x, &y, &z);
                sparkle(x, y, z);
                cur_obj_play_sound_2(SOUND_GENERAL_SHORT_STAR);
                e64_sound_reserve(0.15f, 10);
            }
            if (t >= sG[i].windup) {
                go(o, G_STRIKE);
                gTParty.strikes++;
                o->oMoveAngleYaw = o->oFaceAngleYaw;
                if (e64_sound_duel(E64_DUEL_SABRE, &o->oPosX, i == HOST ? 1.0f : 0.0f) < 0) {
                    cur_obj_play_sound_2(SOUND_GENERAL_SWISH_AIR);
                }
            }
            break;
        case G_STRIKE:
            o->oForwardVel = t < 3 ? (i == HOST ? 24.0f : 22.0f) : 4.0f;     // (30 / 26)
            if (t >= 1 && t <= 4) {
                strike_check(o, i);
            }
            if (t >= 5) {
                if (i == HOST && sG[i].combo > 0 && !sG[i].hitMario) {
                    sG[i].combo--;
                    start_windup(o, i, WIND_CHAIN);     // the chain: a second told cut when the first missed
                    // SFX: the host's chained second cut begins (a short grunt / blade scrape: the tell's sound)
                } else {
                    go(o, G_RECOVER);
                    sG[i].openT = recover_len(i);       // open: Mario cuts freely
                }
            }
            break;
        case G_RECOVER:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 2.0f, 2.0f);
            if (t >= recover_len(i)) {
                sG[i].cool = (sG[i].rage ? 20 : 30) + (random_u16() % 30);     // (8 / 20 + 0-24)
                go(o, G_CIRCLE);
            }
            break;
        case G_BLOCK:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 2.0f, 2.0f);
            if (t >= 9) {
                if (sG[i].riposte && !(gE64Temple.test & TEST_PEACE) && o->oDistanceToMario < 300.0f && may_attack()) {
                    sG[i].riposte = FALSE;
                    start_windup(o, i, WIND_ANSWER);    // (straight from the parry, the blade still up)
                } else {
                    go(o, G_CIRCLE);
                }
            }
            break;
        case G_STAGGER:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 2.0f, 2.0f);
            if (t >= 24) {
                go(o, G_CIRCLE);
            }
            break;
        case G_HURT:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 1.5f, 1.5f);
            if (t >= (i == HOST ? 12 : 14)) {
                go(o, G_CIRCLE);
            }
            break;
        case G_GRIEF: {
            // to the body, down on one knee beside it; then up, reckless
            struct Object *body = sG[sDefs[i].partner].obj;
            f32 bx = body != NULL ? body->oPosX : o->oPosX, bz = body != NULL ? body->oPosZ : o->oPosZ;
            f32 d = dist2(o->oPosX, o->oPosZ, bx, bz);
            if (t < 50 && d > 90.0f && sG[i].griefT++ < 120) {
                o->oMoveAngleYaw = atan2s(bz - o->oPosZ, bx - o->oPosX);
                o->oFaceAngleYaw = o->oMoveAngleYaw;
                o->oForwardVel = approach_f32(o->oForwardVel, 14.0f, 2.0f, 2.0f);
                o->oTimer = MIN(t, 1);     // (the kneeling's count starts when it gets there)
            } else {
                o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 3.0f, 3.0f);
                o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, atan2s(bz - o->oPosZ, bx - o->oPosX), 0x300);
            }
            if (t >= 56) {
                go(o, G_CIRCLE);
                sG[i].cool = 0;
                sP.flash = 6;
                if (e64_sound_duel(E64_DUEL_SABRE, &o->oPosX, 0.5f) < 0) {
                    cur_obj_play_sound_2(SOUND_GENERAL_SWISH_AIR);
                }
                t_shake(0.0f);
            }
            break;
        }
        case G_DOWN:
            o->oForwardVel = approach_f32(o->oForwardVel, 0.0f, 1.0f, 1.0f);
            if (t == 2) {
                p->hide = 3;    // (the sabre dropped)
                sG[i].want.hide = 3;
                cur_obj_play_sound_2(SOUND_ACTION_METAL_STEP);
                e64_sound_reserve(0.2f, 8);
            }
            if (!sThud[i] && t >= 3 && ((o->oMoveFlags & OBJ_MOVE_LANDED) || t >= 18)) {
                sThud[i] = TRUE;    // (the body hits the dance floor)
                e64_sound_duel(E64_DUEL_FALL, &o->oPosX, 0.75f);
            }
            if (t == 16) {
                t_blood_pool(o);
            }
            if (t == LOOT_AT && i != HOST) {
                // (the fallen stay where they fell, in their pools, to the end: the coins come out of them -- soon, to
                //  heal before the next wave or the host)
                o->oNumLootCoins = LOOT_COINS;
                obj_spawn_loot_yellow_coins(o, LOOT_COINS, 20.0f);
                cur_obj_play_sound_2(SOUND_OBJ_ENEMY_DEATH_LOW);
                e64_sound_reserve(0.3f, 15);
            }
            if (t == 140 && i != HOST) {
                p->body = 1;    // (drawn as their far version from now on (e64t_geo_lod), still -- what the duel leaves)
            }
            break;
        case G_LEAP:
            // crouch (his eyes on Mario: the tell), then up and over to where he stands
            if (t == 0 && sP.hostShown) {
                f32 x, y, z;
                blade_at(o, 250.0f, -20.0f, &x, &y, &z);
                sparkle(x, y, z);       // (the glint of a wind-up)
                // SFX: the host's leap wind-up begins (the crouch: a tell before the KING_BOBOMB_JUMP take-off)
            }
            if (t < (sP.hostShown ? LEAP_CROUCH : 10)) {
                o->oForwardVel = 0.0f;
                o->oFaceAngleYaw = approach_s16_symmetric(o->oFaceAngleYaw, to, 0x800);
            } else if (t == (sP.hostShown ? LEAP_CROUCH : 10)) {
                f32 d = gTParty.phase == T_P_FIGHT && !sP.hostShown ? dist2(o->oPosX, o->oPosZ, SWORD_X, SWORD_Z - 150.0f)
                                                                     : o->oDistanceToMario;
                if (gTParty.phase == T_P_FIGHT && !sP.hostShown) {
                    o->oMoveAngleYaw = atan2s(SWORD_Z - 150.0f - o->oPosZ, SWORD_X - o->oPosX);
                } else {
                    o->oMoveAngleYaw = to;
                }
                o->oFaceAngleYaw = o->oMoveAngleYaw;
                o->oVelY = 46.0f;
                o->oForwardVel = MIN(d / 23.0f, 40.0f);
                cur_obj_play_sound_2(SOUND_OBJ_KING_BOBOMB_JUMP);
                e64_sound_reserve(0.3f, 12);
            } else if (t > (sP.hostShown ? LEAP_CROUCH : 10) + 2 && (o->oMoveFlags & OBJ_MOVE_LANDED)) {
                go(o, G_SLAM);
                o->oForwardVel = 0.0f;
            }
            break;
        case G_SLAM:
            if (t == 0) {
                struct Object *w;
                // the slam: a body's weight on the dance floor and the tiles cracking under it (ours, under the
                // limiter: SM64's THWOMP + BIG_POUND on top of the music and the laugh clipped the mixer hard)
                if (e64_sound_duel(E64_DUEL_FALL, &o->oPosX, 1.0f) >= 0) {
                    e64_sound_duel(E64_DUEL_CRACK, &o->oPosX, 0.3f);
                } else {
                    cur_obj_play_sound_2(SOUND_OBJ_THWOMP);
                    play_sound(SOUND_GENERAL_BIG_POUND, o->header.gfx.cameraToObject);
                }
                t_shake(2.0f);
                sP.flash = 6;
                w = spawn_object_abs_with_rot(o, 0, MODEL_T_WAVE, bhvE64tWave, (s16) o->oPosX, (s16) o->oPosY + 5,
                                              (s16) o->oPosZ, 0, 0, 0);
                if (w != NULL) {
                    w->oTF1 = 15.0f;
                    w->oAction = 1;     // (the ring of force is a sight, no harm: it hurt 2 wedges wherever Mario stood
                                        //  on the floor unless he jumped it -- the pit's wave, e64t_boss.c)
                }
                if (sP.hostShown && o->oDistanceToMario < 150.0f) {
                    hurt_mario(1, o->oPosX, o->oPosZ, TRUE);    // (2 wedges within 170 before)
                }
                if (sP.hostShown) {
                    sG[i].openT = sP.raged ? SLAM_OPEN_RAGED : SLAM_OPEN;     // open: he gets up slowly
                }
            }
            if (t >= (sP.hostShown ? (sP.raged ? SLAM_OPEN_RAGED : SLAM_OPEN) : 30)) {
                sG[i].cool = 40;
                go(o, sP.hostShown ? G_CIRCLE : G_STAND);
            }
            break;
        case G_RAGE:
            // a cinematic: the lights go red, he throws his head back and laughs, arms up (low, at his front: the
            // whole of him against the red lights); then close on his face as he levels the blade at Mario
            o->oForwardVel = 0.0f;
            if (t == 0) {
                sP.rageAt = gTFrame;
                gTParty.lights = 2;
                sP.flash = 8;
                o->oFaceAngleYaw = o->oMoveAngleYaw = to;
                play_sound(SOUND_OBJ_BOWSER_INTRO_LAUGH, gGlobalSoundSource);
                e64_sound_reserve(0.5f, 50);
                guest_cry(o, i, E64_CRY_DOWN);      // (his roar under the laugh)
                t_shake(1.0f);
                t_letterbox(TRUE);
                t_hold_mario(TRUE);
                // (low and wide off his front, Mario out of the way at the frame's side: the whole of him laughing)
                host_cam_side(o, 56.0f, 420.0f);
                host_cam(o, 58.0f, 440.0f, 110.0f, 20.0f, 180.0f, 0);
                host_cam(o, 52.0f, 380.0f, 125.0f, 20.0f, 186.0f, 44);
            }
            if (t == 10) {
                t_text("You dance well. But this is my floor.", 100);
            }
            if (t == 44) {
                // (the blade comes down at Mario: close on the horse's face, three-quarters, at its eye -- from his
                //  left, the free arm's side: the sabre arm raised on the far side, never across his face; +1 = his
                //  left, the eye toward his local +x)
                if (e64_sound_duel(E64_DUEL_SABRE, &o->oPosX, 1.0f) < 0) {
                    cur_obj_play_sound_2(SOUND_GENERAL_SWISH_AIR);
                }
                sP.flash = 4;
                sP.camSide = 1;
                host_cam(o, 40.0f, 270.0f, 188.0f, 40.0f, 182.0f, 0);
                host_cam(o, 34.0f, 225.0f, 192.0f, 44.0f, 186.0f, RAGE_LEN - 44);
            }
            if (t == 70) {
                play_sound(SOUND_OBJ_BOWSER_INTRO_LAUGH, gGlobalSoundSource);
                e64_sound_reserve(0.5f, 50);
            }
            if (t >= RAGE_LEN) {
                t_cam_release();
                t_letterbox(FALSE);
                t_hold_mario(FALSE);
                sG[i].cool = 45;        // (12: he struck as the picture came back)
                sP.lastAttack = gTFrame;
                go(o, G_CIRCLE);
            }
            break;
    }
    // (careful of ledges, but down off the stage after Mario when he is below: one left on its edge once circled there
    //  for ever, out of reach of him on the floor and he of it)
    cur_obj_move_standard(m->pos[1] < o->oPosY - 30.0f && a == G_CIRCLE ? 78 : -78);
    // (the room's edges: never out of it, never through the bar)
    o->oPosX = CLAMPV(o->oPosX, -1180.0f, 1030.0f);     // (the bar's counter from x 1045: never behind it)
    o->oPosZ = CLAMPV(o->oPosZ, -980.0f, 980.0f);
    guest_pose(o, i);
    ease_pose(o, i);
    // (the hit flash: e64t_rig.c reads p->flash. No blink: cur_obj_update turns GRAPH_RENDER_ACTIVE back on after
    //  the behaviour for an object with OBJ_FLAG_COMPUTE_DIST_TO_MARIO and not ACTIVE_FROM_AFAR -- a blink written
    //  here never showed, and the fight was reviewed without one)
    if (p->flash > 0) {
        p->flash--;
    }
    if (gE64Temple.test & TEST_HIDE) {
        // (tests: the guests not drawn -- ACTIVE_FROM_AFAR, so cur_obj_update leaves the flag as set here)
        o->oFlags |= OBJ_FLAG_ACTIVE_FROM_AFAR;
        o->header.gfx.node.flags &= ~GRAPH_RENDER_ACTIVE;
    } else if (o->oFlags & OBJ_FLAG_ACTIVE_FROM_AFAR) {
        o->oFlags &= ~OBJ_FLAG_ACTIVE_FROM_AFAR;
        o->header.gfx.node.flags |= GRAPH_RENDER_ACTIVE;
    }
    (void) m;
}

/* ------------------------------------------------------------------------------------ the blade in the floor */

void bhv_e64t_sword_loop(void) {
    struct MarioState *m = gMarioState;
    s32 t = gTParty.timer;
    sP.sword = o;
    if (gTParty.phase == T_P_PULL && t < PULL_LEN) {
        // Mario hauls at it, both fists closed round the grip (e64_weapons.c gE64KtPull, sKtPullPoses: braced bent over
        // the hilt, then heaving it up as he straightens -- Shoggoth's katana.c pull: his fists measured where they are
        // drawn). His right fist's grip point (gE64KtFist) is measured each frame; he steps so it is on the blade's axis
        // (at most 60 from where he began) and the blade's height follows his fists: the grip stays in his hands.
        // The brace (to 10), the strain (tugs, him and the blade shaking together, to PULL_HEAVE), the heave.
        f32 ht = t < PULL_HEAVE ? 0.0f : (f32) (t - PULL_HEAVE) / (PULL_LEN - PULL_HEAVE - 2);
        f32 sx = 0.0f, sz = 0.0f, rest = o->oHomeY - SWORD_SINK + HILT_Y;
        s16 tilt, yaw;
        if (t == 0) {
            sP.hiltY = rest;
        }
        if (ht > 1.0f) {
            ht = 1.0f;
        }
        gE64KtPullT = t < 10 ? 0.0f : t < PULL_HEAVE ? 0.12f + 0.12f * sins((t - 10) * 0x1400) : 0.24f + 0.76f * ht * (2.0f - ht);
        set_mario_animation(m, KT_PULL_ANIM);
        set_anim_to_frame(m, KT_PULL_FRAME);
        if (t > 10 && t < PULL_HEAVE) {
            // the struggle: it won't come (him and the blade shaking as one)
            sx = (random_float() - 0.5f) * 3.0f, sz = (random_float() - 0.5f) * 3.0f;
            o->oFaceAngleRoll = (s16) ((random_float() - 0.5f) * 0x200);
        } else {
            o->oFaceAngleRoll = 0;
        }
        if (t >= 1 && gE64KtFistFrame >= (s32) gGlobalTimer - 2) {
            // (the fist was drawn with last frame's shake: taken off, so the step follows the pose, not the jitter)
            f32 dx = o->oHomeX - (gE64KtFist[0][0] - sP.shakeX), dz = o->oHomeZ - (gE64KtFist[0][2] - sP.shakeZ), d, lo, hi;
            sP.pullOX += dx * 0.5f;
            sP.pullOZ += dz * 0.5f;
            d = sqrtf(sP.pullOX * sP.pullOX + sP.pullOZ * sP.pullOZ);
            if (d > 60.0f) {
                sP.pullOX *= 60.0f / d, sP.pullOZ *= 60.0f / d;
            }
            lo = rest - 10.0f, hi = rest + (t >= PULL_HEAVE ? 90.0f : 6.0f);
            sP.hiltY += (CLAMPV(gE64KtFist[0][1], lo, hi) - sP.hiltY) * (t >= PULL_HEAVE ? 0.8f : 0.5f);
        }
        // the blade leans away from him about its grip (the fists' pose has it so): its point well out from his belly,
        // straightening as it comes up
        tilt = (s16) (PULL_TILT * (t < 10 ? t / 10.0f : 1.0f - ht));
        yaw = atan2s(m->pos[2] - o->oHomeZ, m->pos[0] - o->oHomeX);
        o->oFaceAngleYaw = yaw;
        o->oFaceAnglePitch = tilt;
        sP.shakeX = sx, sP.shakeZ = sz;
        o->oPosX = o->oHomeX + sx - sins(yaw) * sins(tilt) * HILT_Y;
        o->oPosY = sP.hiltY - coss(tilt) * HILT_Y;
        o->oPosZ = o->oHomeZ + sz - coss(yaw) * sins(tilt) * HILT_Y;
        m->marioObj->header.gfx.pos[0] = m->pos[0] + sx;
        m->marioObj->header.gfx.pos[1] = m->pos[1] + (t < PULL_HEAVE ? 0.0f : 6.0f * ht);
        m->marioObj->header.gfx.pos[2] = m->pos[2] + sz;
        if (t == 0 || t == 20 || t == PULL_HEAVE) {
            play_sound(t == PULL_HEAVE ? SOUND_MARIO_HOOHOO : SOUND_MARIO_UH2, m->marioObj->header.gfx.cameraToObject);
            e64_sound_reserve(0.3f, 15);
        }
        return;
    }
    o->oFaceAngleRoll = 0;
    if (gTParty.phase == T_P_PULL && gE64Weapons.weapon != E64W_KATANA) {
        // (out of the floor, still in his fists, until the katana is his weapon and drawn there: no frame without it)
        cur_obj_unhide();
    } else if (gTParty.phase >= T_P_PULL) {
        cur_obj_hide();
    } else {
        cur_obj_unhide();
        o->oPosX = o->oHomeX, o->oPosZ = o->oHomeZ;
        o->oPosY = o->oHomeY - SWORD_SINK;
        o->oFaceAngleYaw = o->oMoveAngleYaw;
        o->oFaceAnglePitch = 0;
    }
}

/* ------------------------------------------------------------------------------------ Mario's step */

void t_party_mario(struct MarioState *m) {
    s32 i, want = -1, w = gE64Weapons.weapon;
    u16 *bp = gPlayer1Controller != NULL ? &gPlayer1Controller->buttonPressed : NULL;

    // the weapon: fists till the pull, the katana for the duel (the D-pad faked or taken away before the weapons see it)
    if (gTParty.phase < T_P_PULL) {
        want = E64W_FISTS;
    } else if (gTParty.phase <= T_P_FINALE && (gTParty.phase != T_P_PULL || gTParty.timer >= PULL_LEN)) {
        want = E64W_KATANA;
    } else if (gTParty.phase == T_P_PULL) {
        want = -2;      // (no switching while he pulls)
    } else if (gTParty.phase == T_P_OPEN && gTParty.timer < 40) {
        want = E64W_FISTS;      // (the duel over: the fists again, as he came in -- then his own choice)
    }
    if (bp != NULL && want != -1) {
        *bp &= ~(L_JPAD | R_JPAD);
        if (want >= 0 && w != want && !ACT_E64_WEAPON_IS(m->action)) {
            *bp |= ((w + 1) % E64W_COUNT == want) ? R_JPAD : L_JPAD;
        }
    }
    // the intro: he hangs at the hole out of the picture while the couples dance, then drops in
    if (gTParty.phase == T_P_INTRO && gTParty.timer < INTRO_DROP && !sP.retry && (m->action & ACT_FLAG_AIR)) {
        m->pos[1] = (f32) T_PARTY_ENTRY_Y;
        m->vel[1] = 0.0f;
    }
    // the pull: at the blade, B
    if (gTParty.phase == T_P_WAIT && !(m->action & ACT_FLAG_AIR) && m->action != ACT_WAITING_FOR_DIALOG
        && dist2(m->pos[0], m->pos[2], SWORD_X, SWORD_Z) < 150.0f && (m->input & INPUT_B_PRESSED)) {
        m->input &= ~INPUT_B_PRESSED;
        sP.pullYaw = atan2s(SWORD_Z - m->pos[2], SWORD_X - m->pos[0]);
        sP.pullOX = sP.pullOZ = sP.shakeX = sP.shakeZ = 0.0f;
        gE64KtPullT = 0.0f;
        gE64KtPull = TRUE;
        phase(T_P_PULL);
        t_text("", 1);      // (the hint off: the pull is his answer)
        t_hold_mario(TRUE);
        set_mario_action(m, ACT_WAITING_FOR_DIALOG, 0);
    }
    if (gE64KtPull && (gTParty.phase != T_P_PULL || gTParty.timer >= PULL_LEN)) {
        gE64KtPull = FALSE;     // (out: the katana's own poses from here, KP_RAISE as it is drawn)
    }
    if (gTParty.phase == T_P_PULL && gTParty.timer < PULL_LEN) {
        m->pos[0] = SWORD_X - sins(sP.pullYaw) * 70.0f + sP.pullOX;
        m->pos[2] = SWORD_Z - coss(sP.pullYaw) * 70.0f + sP.pullOZ;
        m->faceAngle[1] = sP.pullYaw;
        m->forwardVel = 0.0f;
        m->input &= ~(INPUT_B_PRESSED | INPUT_A_PRESSED | INPUT_Z_PRESSED);
    }
    // a clash throws him back (next frame: not from inside his cut)
    if (sP.knock && m->action != ACT_WAITING_FOR_DIALOG && !(m->action & ACT_FLAG_AIR) && m->health > 0xFF) {
        m->faceAngle[1] = sP.knockYaw + 0x8000;
        if (sP.knock == 1) {
            set_mario_action(m, ACT_SOFT_BACKWARD_GROUND_KB, 0);
            m->forwardVel = -26.0f;
        } else {
            // a parry, a cut turned aside: his combo ends there (the buffered cuts dropped) -- he is free to get out of
            // the answer at once (before, the chained cuts held him rooted through the riposte)
            if (m->action == ACT_E64_SLASH) {
                set_mario_action(m, ACT_IDLE, 0);
            }
            m->forwardVel = -16.0f;
        }
    }
    sP.knock = 0;
    // back on his feet after a knock-back he still blinks a moment (no blow on him as he gets up)
    if (gTParty.phase == T_P_FIGHT && knocked(m) && m->invincTimer < MARIO_GRACE) {
        m->invincTimer = MARIO_GRACE;
    }
    // the guests' bodies: he does not pass through them
    for (i = 0; i < GUESTS; i++) {
        struct Object *g = sG[i].obj;
        f32 dx, dz, d, r;
        if (!live(i) || ABS(m->pos[1] - g->oPosY) > 150.0f) {
            continue;
        }
        dx = m->pos[0] - g->oPosX, dz = m->pos[2] - g->oPosZ;
        d = sqrtf(dx * dx + dz * dz);
        r = i == HOST ? 70.0f : 58.0f;
        if (d < r && d > 0.5f) {
            m->pos[0] = g->oPosX + dx / d * r;
            m->pos[2] = g->oPosZ + dz / d * r;
        }
    }
}

/* ------------------------------------------------------------------------------------ the music */

/* The club's music is the area's own (e64t_rooms.c SET_BACKGROUND_MUSIC: SEQ_E64_PARTY): every way in -- the
   altar's hole, a death's reload -- fades the music before it out (level_trigger_warp's fadeout_music: no music
   current), so the arrival's set_background_music starts it on the first frame. It stops dead on the host's line
   (stop_background_music: its queue entry out, a ~5 frame fade to nothing) and the room waits in silence till the
   pull's hit (play_music, the fight's). Once a load. */
static void club_drop(void) {
    if (gTParty.dropAt == 0) {
        gTParty.dropAt = gTFrame;
        stop_background_music(SEQ_E64_PARTY);
    }
}

/* ------------------------------------------------------------------------------------ the lights */

#define DYN(name) extern Gfx name[] __attribute__((weak))
DYN(t_party_dyn_floor);
DYN(t_party_dyn_ring);
DYN(t_party_dyn_sign);
DYN(t_party_dyn_neon);
DYN(t_party_dyn_neon2);
DYN(t_party_dyn_beam);
DYN(t_party_dyn_lattice);
DYN(t_party_dyn_wash);
DYN(t_panelw_dyn_floor);
DYN(t_panel_dyn_panel);
DYN(t_panel_dyn_glow);

static void dyn(Gfx *g, s32 r, s32 gg, s32 b, s32 a) {
    if (g != NULL) {
        r = CLAMPV(r, 0, 255), gg = CLAMPV(gg, 0, 255), b = CLAMPV(b, 0, 255);
        ((volatile u32 *) ((uintptr_t) g | 0xA0000000))[1]
            = ((u32) r << 24) | ((u32) gg << 16) | ((u32) b << 8) | (u32) (a & 0xFF);
    }
}

static const u8 sHues[6][3] = {
    { 255, 40, 200 }, { 40, 220, 255 }, { 255, 230, 40 }, { 150, 60, 255 }, { 40, 255, 120 }, { 255, 90, 40 },
};

static void hue(s32 h, s32 *r, s32 *g, s32 *b) {
    h = ((h % 192) + 192) % 192;
    if (h < 64) *r = 255, *g = 40, *b = 160 + h;
    else if (h < 128) *r = 255 - (h - 64) * 3, *g = 40, *b = 255;
    else *r = 63 + (h - 128) * 3, *g = 40 + (h - 128), *b = 255 - (h - 128);
}

/* (each frame, the room's GEO_ASM) calm and slow before the duel and dim after it; wild on the fight's beat (a colour
   a beat on the floor and the walls, the lattice flashing, the ring and the cones pulsing: bright and dark, never
   white-black full screen); red in the host's rage */
void t_party_dyn(s32 t) {
    s32 r, g, b, k, mode = gTParty.lights;
    f32 since = (f32) (gTFrame - gTParty.musicAt), beat, slow = 1.0f - (f32) (t % 60) / 60.0f;
    s32 n;
    {
        // the broken floor's light from below: a slow breath, brighter as the floor bursts (the hint: down here)
        f32 g = 0.78f + 0.22f * sins((s16) (t * 0x260));
        dyn(t_panel_dyn_glow, 255 * g, 255 * g, 255 * g, (s32) (160 + 95 * g));
    }
    if (mode == 0 || mode == 3) {
        f32 dim = mode == 3 ? 0.62f : 0.8f;
        hue(t / 4, &r, &g, &b);
        dyn(t_party_dyn_neon, r * dim, g * dim, b * dim, 255);
        dyn(t_party_dyn_neon2, b * dim, g * dim, r * dim, 255);
        dyn(t_party_dyn_ring, (130 + 60 * slow) * dim, (50 + 40 * slow) * dim, 230 * dim, 255);
        dyn(t_party_dyn_sign, 255 * dim, (120 + 60 * slow) * dim, 230 * dim, 255);
        dyn(t_party_dyn_beam, 255, 220, 255, (s32) (70 + 50 * slow * dim));
        k = (s32) (217 * dim + 25 * slow);
        dyn(t_party_dyn_floor, k, k * 0.92f, k, 255);
        dyn(t_panelw_dyn_floor, k, k * 0.92f, k, 255);
        dyn(t_panel_dyn_panel, k, k * 0.85f, k, 255);
        dyn(t_party_dyn_lattice, 255 * dim + 20, 255 * dim + 20, 255 * dim + 20, 255);
        dyn(t_party_dyn_wash, 255 * dim + 30, 255 * dim + 30, 255 * dim + 30, 255);
        return;
    }
    // the beat: from when the music hit
    n = (s32) (since / BEAT);
    beat = 1.0f - (since - n * BEAT) / BEAT;
    beat = beat * beat;
    if (sP.flash > 0) {
        beat = 1.0f;
    }
    if (mode == 2) {
        // the host's rage: red, harder
        f32 kk = 0.45f + 0.55f * beat;
        dyn(t_party_dyn_neon, 255, 30 + 120 * (n & 1), 30, 255);
        dyn(t_party_dyn_neon2, 255, 60, 60 + 100 * !(n & 1), 255);
        dyn(t_party_dyn_ring, 255, 40 + 200 * beat, 40 + 160 * beat, 255);
        dyn(t_party_dyn_sign, 255, 40, 40, (n & 3) == 3 ? 120 : 255);
        dyn(t_party_dyn_beam, 255, 60, 40, (s32) (100 + 150 * beat));
        dyn(t_party_dyn_floor, 255 * kk, 50 * kk, 40 * kk, 255);
        dyn(t_panelw_dyn_floor, 255 * kk, 50 * kk, 40 * kk, 255);
        dyn(t_party_dyn_lattice, 255, 80 + 175 * beat, 60 + 150 * beat, 255);
        dyn(t_party_dyn_wash, 230 * (0.6f + 0.4f * beat), 60, 60, 255);
        return;
    }
    {
        const u8 *c0 = sHues[n % 6], *c1 = sHues[(n + 2) % 6], *c2 = sHues[(n + 4) % 6];
        f32 kk = 0.55f + 0.45f * beat;
        hue(t * 6, &r, &g, &b);
        dyn(t_party_dyn_neon, r, g, b, 255);
        dyn(t_party_dyn_neon2, b, g, r, 255);
        dyn(t_party_dyn_ring, c1[0] + (255 - c1[0]) * beat, c1[1] + (255 - c1[1]) * beat, c1[2] + (255 - c1[2]) * beat, 255);
        dyn(t_party_dyn_sign, 255, 120 + 120 * beat, 230, (n & 3) == 3 ? 140 : 255);
        dyn(t_party_dyn_beam, c2[0], c2[1], c2[2], (s32) (110 + 145 * beat));
        dyn(t_party_dyn_floor, (c0[0] * 0.5f + 128) * kk, (c0[1] * 0.5f + 128) * kk, (c0[2] * 0.5f + 128) * kk, 255);
        dyn(t_panelw_dyn_floor, (c0[0] * 0.5f + 128) * kk, (c0[1] * 0.5f + 128) * kk, (c0[2] * 0.5f + 128) * kk, 255);
        dyn(t_party_dyn_lattice, (n & 1) ? 255 : c1[0], (n & 1) ? 255 : c1[1], (n & 1) ? 255 : c1[2], 255);
        dyn(t_party_dyn_wash, c1[0] * (0.45f + 0.3f * beat) + 90, c1[1] * (0.45f + 0.3f * beat) + 90,
            c1[2] * (0.45f + 0.3f * beat) + 90, 255);
    }
}

/* ------------------------------------------------------------------------------------ the area's logic */

static void intro_cam(s32 shot, s32 frames) {
    struct MarioState *m = gMarioState;
    struct Object *h = sG[HOST].obj;
    f32 hx = h != NULL ? h->oPosX : 0.0f, hz = h != NULL ? h->oPosZ : -830.0f;
    switch (shot) {
        case 0:     // the first couple kissing, side on, pushing in
            t_cam(-190.0f, 150.0f, 640.0f, -280.0f, 160.0f, 330.0f, 0);
            t_cam(-218.0f, 162.0f, 560.0f, -280.0f, 165.0f, 330.0f, frames);
            break;
        case 1:     // behind Mario as he drops in, well back: he lands at the left, the couples and the stage beyond
            t_cam(m->pos[0] - 600.0f, 320.0f, m->pos[2] + 330.0f, -80.0f, 110.0f, 60.0f, 0);
            t_cam(m->pos[0] - 540.0f, 290.0f, m->pos[2] + 300.0f, -100.0f, 120.0f, 40.0f, frames);
            break;
        case 2:     // the masks turned on him: from beside him, the first couple staring back
            t_cam(-680.0f, 150.0f, 520.0f, -280.0f, 165.0f, 330.0f, 0);
            t_cam(-640.0f, 158.0f, 500.0f, -280.0f, 168.0f, 330.0f, frames);
            break;
        case 3: {   // the host: low, in front of him (where he faces: at Mario), pushing in on the mask
            s16 y = h != NULL ? h->oFaceAngleYaw : 0;
            f32 fx = sins(y), fz = coss(y);
            t_cam(hx + fx * 330.0f + fz * 50.0f, 190.0f, hz + fz * 330.0f - fx * 50.0f, hx, 236.0f, hz, 0);
            t_cam(hx + fx * 245.0f + fz * 30.0f, 212.0f, hz + fz * 245.0f - fx * 30.0f, hx, 248.0f, hz, frames);
            break;
        }
        case 4:     // the blade in the floor, low; the host behind it on his stage
            t_cam(SWORD_X + 110.0f, 40.0f, SWORD_Z + 300.0f, SWORD_X, 95.0f, SWORD_Z - 200.0f, 0);
            t_cam(SWORD_X + 80.0f, 48.0f, SWORD_Z + 250.0f, SWORD_X, 100.0f, SWORD_Z - 200.0f, frames);
            break;
    }
}

static void intro(void) {
    struct MarioState *m = gMarioState;
    s32 t = gTParty.timer, i, lt;

    if (t == 0) {
        t_letterbox(TRUE);
        t_hold_mario(TRUE);
        intro_cam(sP.retry ? 3 : 0, sP.retry ? 90 : INTRO_DROP);
    }
    if (t == INTRO_DROP && !sP.retry) {
        intro_cam(1, 80);       // (he drops into the picture)
    }
    if (sP.landed < 0 && !(m->action & ACT_FLAG_AIR) && t > 2) {
        sP.landed = t;
        for (i = 0; i < GUESTS; i++) {
            sG[i].turnAt = t + 8 + (i == HOST ? 30 : (i / 2) * 9 + (i & 1) * 4);
        }
    }
    if (sP.landed < 0) {
        if (t > INTRO_DROP + 80) {
            sP.landed = t;      // (never touched down?)
        }
        return;
    }
    lt = t - sP.landed;
    if (sP.retry) {
        if (lt == 4) {
            t_text("Back again? Then dance.", 80);
            club_drop();
        }
        if (lt >= 90) {
            t_cam_release();
            t_letterbox(FALSE);
            t_hold_mario(FALSE);
            phase(T_P_WAIT);
        }
        return;
    }
    // the ripple: they notice him, one after another
    for (i = 0; i < GUESTS; i++) {
        if (t == sG[i].turnAt && live(i)) {
            go(sG[i].obj, G_TURN);
            if (i == 0 || i == 3) {
                play_sound(SOUND_GENERAL_QUIET_POUND2, gGlobalSoundSource);
            }
        }
    }
    if (lt == 75) {
        intro_cam(2, 45);
    }
    if (lt == 120) {
        intro_cam(3, 140);
    }
    if (lt == 126) {
        t_text("You have seen too much. Now we have to erase your existence.", 130);
        club_drop();            // (the club's music cut dead on his first word)
    }
    if (lt == 262) {
        intro_cam(4, 110);
    }
    if (lt == 268) {
        t_text("Take up the blade. Die with honour.", 100);
    }
    // they draw, a ripple of blades
    for (i = 0; i < GUESTS; i++) {
        if (lt == 276 + i * 5 && live(i)) {
            go(sG[i].obj, G_DRAW);
        }
    }
    if (lt >= 372) {
        t_cam_release();
        t_letterbox(FALSE);
        t_hold_mario(FALSE);
        phase(T_P_WAIT);
    }
}

static void pull(void) {
    struct MarioState *m = gMarioState;
    s32 t = gTParty.timer;
    f32 px = -coss(sP.pullYaw), pz = sins(sP.pullYaw);      // (across his line to the blade)
    f32 mx = (m->pos[0] + SWORD_X) * 0.5f, mz = (m->pos[2] + SWORD_Z) * 0.5f;
    if (t == 0) {
        t_letterbox(TRUE);
        t_cam(mx + px * 340.0f + sins(sP.pullYaw) * 60.0f, 60.0f, mz + pz * 340.0f + coss(sP.pullYaw) * 60.0f, mx, 90.0f, mz, 0);
        t_cam(mx + px * 250.0f + sins(sP.pullYaw) * 40.0f, 70.0f, mz + pz * 250.0f + coss(sP.pullYaw) * 40.0f, mx, 95.0f, mz, PULL_LEN);
        play_sound(SOUND_MARIO_HRMM, m->marioObj->header.gfx.cameraToObject);
        e64_sound_reserve(0.3f, 15);
    }
    if (t == 14 || t == 26 || t == 36) {
        play_sound(SOUND_GENERAL_QUIET_POUND2, gGlobalSoundSource);
        e64_sound_reserve(0.3f, 12);
        t_shake(0.0f);
        sP.flash = 2;
    }
    if (t == 22) {
        play_sound(SOUND_MARIO_UH2, m->marioObj->header.gfx.cameraToObject);
        e64_sound_reserve(0.3f, 15);
    }
    // the blade grinding in the floor as he heaves (a held loop, swelling with each tug), then its ring coming free
    if (t >= 6 && t < PULL_HEAVE) {
        f32 tug = t < 10 ? (t - 6) * 0.25f : sins((s16) ((t - 10) * 0x1400));
        tug = tug < 0.0f ? -tug : tug;
        e64_sound_duel_hold(E64_DUEL_SCRAPE, 0.35f + 0.5f * tug, 0.86f + 0.2f * tug);
    }
    if (t == PULL_HEAVE) {
        e64_sound_duel_hold(E64_DUEL_SCRAPE, 0.0f, 1.0f);
        e64_sound_duel(E64_DUEL_RING, NULL, 0.0f);
    }
    if (t == PULL_MUSIC) {
        play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_E64_PARTY_FIGHT), 0);
        gTParty.musicAt = gTFrame + (PULL_LEN - PULL_MUSIC);
    }
    if (t == PULL_LEN) {
        // out: the music hits, the lights go wild, the camera whips back off him
        gTParty.pulledAt = gTFrame;
        gTParty.lights = 1;
        sP.flash = 6;
        t_hold_mario(FALSE);
        set_mario_action(m, ACT_IDLE, 0);
        play_sound(SOUND_MARIO_HERE_WE_GO, m->marioObj->header.gfx.cameraToObject);
        play_sound(SOUND_GENERAL_SHORT_STAR, gGlobalSoundSource);
        e64_sound_reserve(0.45f, 20);
        sparkle(SWORD_X, 110.0f, SWORD_Z);
        sparkle(m->pos[0], m->pos[1] + 150.0f, m->pos[2]);
        t_shake(2.0f);
        t_cam(m->pos[0] - sins(sP.pullYaw) * 900.0f + px * 300.0f, 420.0f, m->pos[2] - coss(sP.pullYaw) * 900.0f + pz * 300.0f,
              m->pos[0], 110.0f, m->pos[2], 16);
        t_letterbox(FALSE);
    }
    if (t == PULL_LEN + 40) {
        t_cam_release();
        phase(T_P_FIGHT);
        gTParty.wave = 0;
        sP.beat = 0;
    }
}

static void wave_logic(void) {
    s32 i, n = 0;
    for (i = 0; i < GUESTS; i++) {
        if (live(i) && sDefs[i].wave == gTParty.wave) {
            n++;
        }
    }
    if (sP.beat > 0) {
        sP.beat--;
        return;
    }
    if (n > 0 || gTParty.wave >= 2) {
        return;
    }
    gTParty.wave++;
    sP.beat = gTParty.wave == 1 ? WAVE_BEAT : HOST_BEAT;     // (a breath for the coins; the host's entrance at its end)
    if (gTParty.wave == 1) {
        t_text("All of you, together! Now!", 70);
    }
}

static void host_entrance(void) {
    struct Object *h = sG[HOST].obj;
    if (gTParty.wave != 2 || sP.hostShown || h == NULL) {
        return;
    }
    if (sP.beat == HOST_ENTRANCE) {
        // the host comes down off his stage
        go(h, G_LEAP);
        t_letterbox(TRUE);
        t_hold_mario(TRUE);
        t_cam(SWORD_X + 520.0f, 260.0f, SWORD_Z + 420.0f, SWORD_X, 140.0f, SWORD_Z - 300.0f, 30);
    }
    if (sP.beat == 40) {
        t_text("So be it. I will lead this dance myself.", 90);
    }
    if (sP.beat <= 1) {
        sP.hostShown = TRUE;
        gTParty.hostHp = HOST_HP;
        t_cam_release();
        t_letterbox(FALSE);
        t_hold_mario(FALSE);
        go(h, G_CIRCLE);
        sG[HOST].cool = 30;
    }
}

static void finale(void) {
    struct MarioState *m = gMarioState;
    struct Object *h = sG[HOST].obj;
    s32 t = gTParty.timer;
    f32 hx = h != NULL ? h->oPosX : 0.0f, hz = h != NULL ? h->oPosZ : 0.0f;
    if (t == 0) {
        t_letterbox(TRUE);
        t_hold_mario(TRUE);
        fadeout_level_music(90);
        play_sound(SOUND_GENERAL_BIG_POUND, gGlobalSoundSource);
        e64_sound_reserve(0.6f, 20);
        t_shake(2.0f);
        sP.flash = 10;
        if (h != NULL) {
            // (off the high tables and their stools, both of them, under the cut: he goes down on the open floor)
            f32 px = 0.0f, pz = 0.0f;
            s32 i;
            for (i = 0; i < 4; i++) {
                f32 dx = hx - sTables[i][0], dz = hz - sTables[i][1], d = sqrtf(dx * dx + dz * dz);
                if (d < 360.0f && d > 1.0f) {     // (he falls his length back: the stools stand 1 m out)
                    px += dx / d * (360.0f - d), pz += dz / d * (360.0f - d);
                }
            }
            // (... and off the walls, the curtains and the bar's stools: room round him for the eye)
            for (i = 0; i < 10 && room_room(hx + px, hz + pz) < 340.0f; i++) {
                f32 d = sqrtf((hx + px) * (hx + px) + (hz + pz) * (hz + pz));
                if (d < 1.0f) {
                    break;
                }
                px -= (hx + px) / d * 40.0f, pz -= (hz + pz) / d * 40.0f;
            }
            h->oPosX = hx = hx + px, h->oPosZ = hz = hz + pz;
            m->pos[0] += px, m->pos[2] += pz;
            vec3f_copy(m->marioObj->header.gfx.pos, m->pos);
            // (he turns to face Mario, Mario him: the last blow side on, both in the picture, a little from the host's
            //  front -- his face, never his back and cape)
            h->oFaceAngleYaw = h->oMoveAngleYaw = atan2s(m->pos[2] - hz, m->pos[0] - hx);
            m->faceAngle[1] = h->oFaceAngleYaw + 0x8000;
            host_cam_side(h, 70.0f, 420.0f);
            host_cam(h, 72.0f, 430.0f, 120.0f, 90.0f, 125.0f, 0);
            host_cam(h, 66.0f, 380.0f, 112.0f, 80.0f, 118.0f, 44);
        }
    }
    if (t == 40 && h != NULL) {
        // close on his face as he kneels: he looks up at Mario, then his head goes down
        // (wide enough of Mario's line that he is never the foreground: the horse's face three-quarters, his shoulders)
        host_cam_side(h, 58.0f, 250.0f);
        host_cam(h, 62.0f, 270.0f, 138.0f, 30.0f, 148.0f, 0);
        host_cam(h, 56.0f, 225.0f, 142.0f, 30.0f, 144.0f, 70);
        t_boss_bar(-1, HOST_HP, "THE HOST");     // (his bar goes with his fall: no plate over his last words)
    }
    if (t == 110 && h != NULL) {
        // he goes down: from above, the host on the dance floor, Mario standing over him, the lights calming
        host_cam(h, 80.0f, 300.0f, 330.0f, 40.0f, 30.0f, 0);
        host_cam(h, 86.0f, 340.0f, 390.0f, 40.0f, 20.0f, 64);
    }
    if (t == 44) {
        play_sound(SOUND_ACTION_METAL_STEP, gGlobalSoundSource);   // the sabre on the floor
        e64_sound_reserve(0.2f, 8);
        if (h != NULL) {
            e64_sound_duel(E64_DUEL_PARRY, &h->oPosX, 0.0f);
        }
        if (h != NULL) {
            t_pose(h)->hide = 3;
            sG[HOST].want.hide = 3;
        }
    }
    if (t == 50) {
        t_text("So this is how the dance ends...", 90);
    }
    if (t == 100) {
        gTParty.lights = 3;     // the lights calm
    }
    if (t == 122) {
        // he goes down: his last cry, his body on the floor
        if (h != NULL) {
            guest_cry(h, HOST, E64_CRY_DOWN);
            e64_sound_duel(E64_DUEL_FALL, &h->oPosX, 1.0f);
        } else {
            play_sound(SOUND_OBJ_DYING_ENEMY1, gGlobalSoundSource);
        }
    }
    if (t == 130) {
        stop_background_music(SEQ_E64_PARTY_FIGHT);
        play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_EVENT_CUTSCENE_VICTORY), 0);
    }
    if (t == 172 && h != NULL) {
        t_pose(h)->body = 1;    // (he stays where he fell, the far version once the eye has left him)
    }
    // the floor gives: three blows from below, the crack spreading out from the middle of the dance floor, then it
    // bursts -- shards sunk round a hole, the fissures running on, light rising out of it (props.mjs buildPanel)
    if (t == 172) {
        // (from high on the dance floor's edge, looking down on the middle: the whole star of cracks in the picture)
        t_cam(SWORD_X + 420.0f, 640.0f, SWORD_Z + 560.0f, SWORD_X, -30.0f, SWORD_Z + 20.0f, 0);
        t_cam(SWORD_X + 330.0f, 560.0f, SWORD_Z + 450.0f, SWORD_X, -30.0f, SWORD_Z + 10.0f, 128);
    }
    if ((t == 182 || t == 197 || t == 212) && sP.panel != NULL) {
        struct Object *prev = o;
        gTParty.crack = 1;
        sP.panel->header.gfx.sharedChild = gLoadedGraphNodes[MODEL_T_PANEL];
        obj_scale(sP.panel, t == 182 ? 0.35f : t == 197 ? 0.65f : 1.0f);
        o = sP.panel;
        spawn_triangle_break_particles(t == 212 ? 12 : 5, MODEL_DIRT_ANIMATION, t == 212 ? 0.45f : 0.3f, 3);
        o = prev;
        play_sound(t == 212 ? SOUND_GENERAL_WALL_EXPLOSION : SOUND_GENERAL_QUIET_POUND2, gGlobalSoundSource);
        e64_sound_reserve(t == 212 ? 0.6f : 0.3f, t == 212 ? 30 : 12);
        e64_sound_duel(E64_DUEL_CRACK, NULL, t == 182 ? 0.35f : t == 197 ? 0.65f : 1.0f);
        t_shake(t == 212 ? 2.0f : 1.0f);
        sP.flash = t == 212 ? 6 : 2;
    }
    if (t == 228) {
        t_text("Something gave way under the dance floor.", 100);
    }
    if (t >= 300) {
        t_cam_release();
        t_letterbox(FALSE);
        t_hold_mario(FALSE);
        phase(T_P_OPEN);
    }
    (void) m;
}

void t_party_update(void) {
    struct MarioState *m = gMarioState;
    s32 t, i;
    f32 best = 1e9f;

    if (gE64Temple.frames == 1) {
        // the area starts: the club's music playing (the area's), the couples dancing
        bzero(&sP, sizeof(sP));
        gE64KtPull = FALSE;
        bzero(sG, sizeof(sG));      // (the guests' inits come after this, in their own list)
        sP.landed = -1;
        sP.ringR = 600.0f;
        sP.retry = sWarpDest.nodeId == WARP_NODE_0B;
        {
            f32 d;
            sP.panel = cur_obj_find_nearest_object_with_behavior(bhvE64tPanel, &d);
        }
        bzero(&gTParty, sizeof(gTParty));
        gTParty.spin = 1.0f;
        gTParty.left = GUESTS;
        gTParty.hostHp = HOST_HP;
        phase((gE64Temple.test & TEST_NOINTRO) ? T_P_WAIT : T_P_INTRO);
        if (gE64Temple.test & TEST_FIGHT) {
            phase(T_P_FIGHT);
            gTParty.pulledAt = gTParty.musicAt = gTFrame;
            gTParty.lights = 1;
            play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_E64_PARTY_FIGHT), 0);
        }
    }
    t = gTParty.timer;
    if (gTParty.hold > 0) {
        gTParty.hold--;
    }
    if (sP.flash > 0) {
        sP.flash--;
    }
    switch (gTParty.phase) {
        case T_P_INTRO:
            intro();
            break;
        case T_P_WAIT:
            club_drop();        // (no intro: gE64Temple.test bit 14)
            sP.ringR = MAX(380.0f, sP.ringR - 0.5f);
            if (dist2(m->pos[0], m->pos[2], SWORD_X, SWORD_Z) < 320.0f && gTFrame - sP.prompt > 240) {
                sP.prompt = gTFrame;
                t_text("Stand at the sword and press B.", 110);
            } else if (t == 0) {
                sP.prompt = gTFrame;
                t_text("Stand at the sword and press B.", 110);
            }
            break;
        case T_P_PULL:
            pull();
            break;
        case T_P_FIGHT:
            wave_logic();
            host_entrance();
            break;
        case T_P_FINALE:
            finale();
            break;
        case T_P_OPEN:
            if (t == 150) {
                stop_background_music(SEQ_EVENT_CUTSCENE_VICTORY);
                play_music(SEQ_PLAYER_LEVEL, SEQUENCE_ARGS(4, SEQ_E64_PARTY), 0);
            }
            break;
    }
    // the boss's plate
    if (sP.hostShown && gTParty.phase == T_P_FIGHT) {
        // (not over his rage's close shots)
        t_boss_bar(sG[HOST].obj != NULL && sG[HOST].obj->oAction == G_RAGE ? -1 : gTParty.hostHp, HOST_HP, "THE HOST");
    }
    // the lights' speed
    {
        f32 want = gTParty.lights == 1 ? 4.0f : gTParty.lights == 2 ? 6.0f : gTParty.lights == 3 ? 0.5f : 1.0f;
        gTParty.spin += (want - gTParty.spin) * 0.06f;
    }
    // (tests: the nearest guest standing, where the wing's tests look)
    gTParty.attackers = attackers();
    for (i = 0; i < GUESTS; i++) {
        struct Object *g = sG[i].obj;
        f32 d;
        if (!live(i) || (gTParty.phase == T_P_FIGHT && sDefs[i].wave != gTParty.wave)) {
            continue;
        }
        d = dist2(m->pos[0], m->pos[2], g->oPosX, g->oPosZ);
        if (d < best) {
            best = d;
            gE64Temple.enemyX = g->oPosX, gE64Temple.enemyY = g->oPosY, gE64Temple.enemyZ = g->oPosZ;
        }
    }
    if (best > 1e8f) {
        gE64Temple.enemyX = gE64Temple.enemyY = gE64Temple.enemyZ = 0.0f;
    }
    gTParty.timer++;
}
