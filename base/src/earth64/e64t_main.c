/**
 * Earth 64 temple overlay: the areas' manager (one per area, BPARAM1 the area), the hooks into the game
 * (e64_temple.h E64TempleHooks: camera, HUD, Mario's step, the weapons' hits), cinematics (a held Mario, letterbox,
 * an eased camera, shakes), text boxes, the boss's life bar, the rooms' animated colours.
 */
#include <ultra64.h>
#include "sm64.h"
#include "seq_ids.h"
#include "engine/math_util.h"
#include "engine/graph_node.h"
#include "game/rendering_graph_node.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/object_helpers.h"
#include "game/object_list_processor.h"
#include "game/sound_init.h"
#include "audio/external.h"
#include "e64_hud.h"
#include "e64t.h"
#include "e64.h"
#define o gCurrentObject
#include "temple/t_layout.h"

void e64_temple_swap_star(struct GraphNode *tapes);
struct GraphNode *e64t_tapes_node(void);

s32 gTFrame;

/* ------------------------------------------------------------------------------------ cinematics */

static struct {
    s32 on, frames, total;
    Vec3f e0, f0, e1, f1;   // from, to
    Vec3f eye, focus;       // now
} sCam;
static s32 sLetterbox;      // 0..20: the bars' height animates
static s32 sLetterOn;
static s32 sHeld;

void t_cam(f32 ex, f32 ey, f32 ez, f32 fx, f32 fy, f32 fz, s32 frames) {
    if (!sCam.on || frames <= 0) {
        vec3f_set(sCam.eye, ex, ey, ez);
        vec3f_set(sCam.focus, fx, fy, fz);
        if (!sCam.on && frames > 0) {
            // (from where the game's camera is now)
            vec3f_copy(sCam.eye, gLakituState.pos);
            vec3f_copy(sCam.focus, gLakituState.focus);
        }
    }
    vec3f_copy(sCam.e0, sCam.eye);
    vec3f_copy(sCam.f0, sCam.focus);
    vec3f_set(sCam.e1, ex, ey, ez);
    vec3f_set(sCam.f1, fx, fy, fz);
    sCam.frames = 0;
    sCam.total = frames;
    sCam.on = TRUE;
}

void t_cam_release(void) {
    sCam.on = FALSE;
}

void t_letterbox(s32 on) {
    // (the counters slide away under the bars, as in SM64's cutscenes: cine 2 marks "hidden by us", so the area init and
    // the unload give them back even after a death; a test's own gE64HudForce is left alone)
    if (on && gE64HudForce == 0) {
        gE64HudForce = 2;
        gE64Temple.cine = 2;
    } else if (on) {
        gE64Temple.cine = gE64Temple.cine == 2 ? 2 : 1;
    } else {
        if (gE64Temple.cine == 2 && gE64HudForce == 2) {
            gE64HudForce = 0;
        }
        gE64Temple.cine = 0;
    }
    sLetterOn = on;
}

void t_shake(f32 amount) {
    if (amount >= 3.0f) {
        set_environmental_camera_shake(SHAKE_ENV_EXPLOSION);
    } else if (amount >= 2.0f) {
        set_environmental_camera_shake(SHAKE_ENV_BOWSER_JUMP);
    } else if (amount >= 1.0f) {
        set_environmental_camera_shake(SHAKE_ENV_BOWSER_THROW_BOUNCE);
    } else {
        set_environmental_camera_shake(SHAKE_ENV_FALLING_BITS_PLAT);
    }
}

void t_hold_mario(s32 on) {
    struct MarioState *m = gMarioState;
    if (on && !sHeld) {
        if (!(m->action & ACT_FLAG_AIR) && m->action != ACT_WAITING_FOR_DIALOG) {
            set_mario_action(m, ACT_WAITING_FOR_DIALOG, 0);
        }
        sHeld = TRUE;
    } else if (!on && sHeld) {
        if (m->action == ACT_WAITING_FOR_DIALOG) {
            set_mario_action(m, ACT_IDLE, 0);
        }
        sHeld = FALSE;
    }
}

static f32 ease(f32 t) {
    return t * t * (3.0f - 2.0f * t);
}

/* the rooms' play camera (lodge, party, wing): SM64's indoor feel but wide -- well back and a little high, behind
   Mario, easing round to where he runs; C left / right turn it 45 degrees. It stays inside the box of the room part
   Mario is in (its walls never come between), sliding along a wall and rising when it is pinned against one. */
struct TCamBox { s16 x0, z0, x1, z1, y1; };
static const struct TCamBox sLodgeBoxes[] = { { -1120, -720, 1120, 720, 820 } };
static const struct TCamBox sPartyBoxes[] = { { -1280, -960, 1280, 960, 730 } };
static const struct TCamBox sWingBoxes[] = {
    { -1940, -130, 1940, 130, 350 },     // (the corridor: the eye kept near its middle, clear of the furniture)
    { -1340, -690, -860, -330, 300 }, { -240, -690, 240, -330, 300 }, { 860, -690, 1340, -330, 300 },
    { -1340, 330, -860, 690, 300 }, { -240, 330, 240, 690, 300 }, { 860, 330, 1340, 690, 300 },
};
static struct {
    s32 area, on;
    s16 yaw, goal;
    Vec3f eye, focus;
    f32 lift;
    s32 hold;
} sRoom;

/* keep a point (Mario's middle) in the picture: in tangent units of the view (the picture's edges: 0.552 across,
   0.414 up and down at SM64's 45 degree fov), the focus turned toward it until it is inside maxX / maxY */
void t_cam_keep(f32 *eye, f32 *focus, f32 px, f32 py, f32 pz, f32 maxX, f32 maxY) {
    s32 i, k;
    for (i = 0; i < 16; i++) {
        f32 fx = focus[0] - eye[0], fy = focus[1] - eye[1], fz = focus[2] - eye[2];
        f32 wx = px - eye[0], wy = py - eye[1], wz = pz - eye[2];
        f32 fl = sqrtf(fx * fx + fy * fy + fz * fz), hl, rx, rz, ux, uy, uz, z;
        if (fl < 1.0f) {
            return;
        }
        fx /= fl, fy /= fl, fz /= fl;
        hl = sqrtf(fx * fx + fz * fz);
        if (hl < 0.01f) {
            hl = 0.01f;
        }
        rx = -fz / hl, rz = fx / hl;                        // right = forward x up
        ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;    // up' = right x forward
        z = wx * fx + wy * fy + wz * fz;
        if (z > 60.0f && ABS((wx * rx + wz * rz) / z) < maxX && ABS((wx * ux + wy * uy + wz * uz) / z) < maxY) {
            return;
        }
        for (k = 0; k < 3; k++) {
            focus[k] += ((k == 0 ? px : k == 1 ? py : pz) - focus[k]) * 0.25f;
        }
    }
}

#define CAM_NEAR 340.0f    // (the wing's eye: never closer to Mario than this, across the floor)
#define FOE_SHOULDER 170.0f  // (the HUMAN rig, unscaled: shoulders 1.5 m, a narrow head above)

/* the wing's fights: a foe body (standing or going down) between the eye and Mario, both the line to his middle and
   the one to his cap under its shoulders (it hides all of him: a foe right behind him as he punches another). The
   camera then rises (room_cam's lift) and looks over it. (Orbiting round him, a lock on the foe or bringing the eye
   in past it were all tried: in the 2.6 m corridor each put the eye against a wall, behind a side room's console or
   into Mario's face) */
static s32 wing_hidden(struct MarioState *m) {
    struct ObjectNode *head = &gObjectLists[OBJ_LIST_GENACTOR];
    const BehaviorScript *foe = segmented_to_virtual(bhvE64tFoe);
    struct Object *obj;
    f32 ex = sRoom.eye[0], ey = sRoom.eye[1], ez = sRoom.eye[2];
    f32 sx = m->pos[0] - ex, sz = m->pos[2] - ez, sl = sx * sx + sz * sz, len;
    if (sl < 1.0f) {
        return FALSE;
    }
    len = sqrtf(sl);
    for (obj = (struct Object *) head->next; obj != (struct Object *) head; obj = (struct Object *) obj->header.next) {
        f32 ox, oz, t, top;
        if (obj->behavior != foe || obj->activeFlags == ACTIVE_FLAG_DEACTIVATED
            || (obj->header.gfx.node.flags & GRAPH_RENDER_INVISIBLE)) {
            continue;
        }
        ox = obj->oPosX - ex, oz = obj->oPosZ - ez;
        t = (ox * sx + oz * sz) / sl;
        top = obj->oPosY + FOE_SHOULDER;
        if (t > 0.0f && t * len < len - 40.0f && ABS(ox * sz - oz * sx) / len < 80.0f
            && ey + (m->pos[1] + 80.0f - ey) * t < top && ey + (m->pos[1] + 150.0f - ey) * t < top) {
            return TRUE;
        }
    }
    return FALSE;
}

/* the stair (stair.mjs: a straight vaulted flight down -z, walls at x +-300, from the top landing's back wall z 2550 over
   the steps z 1500..-1400, 700 down, to the bottom landing and the arch at z -1920): the eye on the flight's middle
   line, up the stair behind Mario, under the vault. SM64's own close camera lagged round him on the bottom landing and
   sat against the wall behind a rib's pilaster -- Mario hidden behind it, the near plane cutting the wall black */
#define STAIR_BACK 760.0f
static f32 stair_floor(f32 z) {
    return z >= 1500.0f ? 0.0f : z <= -1400.0f ? -700.0f : -700.0f * (1500.0f - z) / 2900.0f;
}

static s32 stair_cam(struct Camera *c) {
    struct MarioState *m = gMarioState;
    Vec3f eye, focus;
    s32 i;
    f32 ez = MIN(m->pos[2] + STAIR_BACK, 2450.0f);
    vec3f_set(eye, m->pos[0] * 0.3f, stair_floor(ez) + 250.0f, ez);
    // (the focus on Mario, led down the flight: the way on, the arch's glow, in the picture's upper half)
    vec3f_set(focus, m->pos[0] * 0.6f, m->pos[1] + 90.0f, m->pos[2] - 260.0f);
    if (!sRoom.on || sRoom.area != gE64Temple.area || gE64Temple.frames < 6) {
        sRoom.on = TRUE;
        sRoom.area = gE64Temple.area;
        vec3f_copy(sRoom.eye, eye);
        vec3f_copy(sRoom.focus, focus);
    }
    for (i = 0; i < 3; i++) {
        sRoom.eye[i] += (eye[i] - sRoom.eye[i]) * 0.2f;
        sRoom.focus[i] += (focus[i] - sRoom.focus[i]) * 0.35f;
    }
    t_cam_keep(sRoom.eye, sRoom.focus, m->pos[0], m->pos[1] + 80.0f, m->pos[2], 0.40f, 0.26f);
    vec3f_copy(c->pos, sRoom.eye);
    vec3f_copy(c->focus, sRoom.focus);
    return TRUE;
}

static s32 room_cam(struct Camera *c) {
    struct MarioState *m = gMarioState;
    const struct TCamBox *boxes, *b = NULL;
    s32 n, i, k;
    f32 dist, high, best = 1e9f, ex, ey, ez, back;
    Vec3f eye, focus;

    if (gE64Temple.area == T_AREA_STAIR && m->marioObj != NULL) {
        return stair_cam(c);
    }
    switch (gE64Temple.area) {
        case T_AREA_LODGE: boxes = sLodgeBoxes, n = 1, dist = 1050.0f, high = 520.0f; break;
        case T_AREA_PARTY: boxes = sPartyBoxes, n = 1, dist = 1150.0f, high = 500.0f; break;
        case T_AREA_WING: boxes = sWingBoxes, n = 7, dist = 820.0f, high = 260.0f; break;
        default: sRoom.on = FALSE; return FALSE;
    }
    if (m->marioObj == NULL) {
        return FALSE;
    }
    // the box Mario is in (or the nearest)
    for (i = 0; i < n; i++) {
        f32 dx = MAX(0.0f, MAX(boxes[i].x0 - m->pos[0], m->pos[0] - boxes[i].x1));
        f32 dz = MAX(0.0f, MAX(boxes[i].z0 - m->pos[2], m->pos[2] - boxes[i].z1));
        if (dx + dz < best) {
            best = dx + dz, b = &boxes[i];
        }
    }
    if (!sRoom.on || sRoom.area != gE64Temple.area || gE64Temple.frames < 6) {
        // (a new area: placed at once, no easing from the last room's camera)
        sRoom.on = TRUE;
        sRoom.area = gE64Temple.area;
        sRoom.yaw = sRoom.goal = m->faceAngle[1];
        k = -1;
    } else {
        k = 0;
    }
    if (gPlayer1Controller->buttonPressed & L_CBUTTONS) {
        sRoom.goal -= 0x2000;
        play_sound(SOUND_MENU_CAMERA_TURN, gGlobalSoundSource);
    }
    if (gPlayer1Controller->buttonPressed & R_CBUTTONS) {
        sRoom.goal += 0x2000;
        play_sound(SOUND_MENU_CAMERA_TURN, gGlobalSoundSource);
    }
    if (m->forwardVel > 8.0f && !(m->action & ACT_FLAG_AIR)) {
        // (ease the goal round behind a running Mario, slowly: the stick stays camera-relative)
        s16 d = (s16) (m->faceAngle[1] - sRoom.goal);
        if (ABS(d) < 0x6000) {
            sRoom.goal += d / 48;
        }
    } else if ((m->flags & MARIO_UNKNOWN_31) && !(m->action & ACT_FLAG_AIR)) {
        // (pushing -- the lodge's altar: round behind him, faster. The eye had stayed where his walk left it, on the
        // altar's far side, and the altar hid him the whole push: tqa_play.py's b4_lodge_push)
        s16 d = (s16) (m->faceAngle[1] - sRoom.goal);
        sRoom.goal += d / 10;
    }
    {
        s16 d = (s16) (sRoom.goal - sRoom.yaw);
        sRoom.yaw += d / 6;
    }
    vec3f_set(focus, m->pos[0], m->pos[1] + 130.0f, m->pos[2]);
    ex = m->pos[0] - sins(sRoom.yaw) * dist;
    ez = m->pos[2] - coss(sRoom.yaw) * dist;
    ex = MIN(MAX(ex, b->x0), b->x1);
    ez = MIN(MAX(ez, b->z0), b->z1);
    // clamped in close (Mario in a doorway, outside his box: the eye on its edge right in front of him, his cap out
    // of the top): slid along the box, x then z, till it is CAM_NEAR from him
    {
        f32 dx = ex - m->pos[0], dz = ez - m->pos[2], need;
        if (gE64Temple.area == T_AREA_WING && dx * dx + dz * dz < CAM_NEAR * CAM_NEAR) {
            need = sqrtf(MAX(0.0f, CAM_NEAR * CAM_NEAR - dz * dz));
            ex = m->pos[0] + ((ABS(dx) > 1.0f ? dx : -sins(sRoom.yaw)) >= 0.0f ? need : -need);
            ex = MIN(MAX(ex, b->x0), b->x1);
            dx = ex - m->pos[0];
            if (dx * dx + dz * dz < CAM_NEAR * CAM_NEAR) {
                need = sqrtf(MAX(0.0f, CAM_NEAR * CAM_NEAR - dx * dx));
                ez = m->pos[2] + ((ABS(dz) > 1.0f ? dz : -coss(sRoom.yaw)) >= 0.0f ? need : -need);
                ez = MIN(MAX(ez, b->z0), b->z1);
            }
        }
    }
    // pinned against a wall (the eye closer than it wants): up a little, and the focus led ahead of Mario so
    // the camera still looks out into the room over him, never straight down on his cap
    back = sqrtf((ex - m->pos[0]) * (ex - m->pos[0]) + (ez - m->pos[2]) * (ez - m->pos[2]));
    ey = m->pos[1] + high + MAX(0.0f, dist - back) * 0.2f;
    if (k < 0) {
        sRoom.lift = 0.0f, sRoom.hold = 0;
    } else if (gE64Temple.area == T_AREA_WING && wing_hidden(m)) {
        sRoom.lift = MIN(sRoom.lift + 12.0f, 140.0f);
        sRoom.hold = 45;                            // (stays up a while: down at once it would hide him again)
    } else if (sRoom.hold > 0) {
        sRoom.hold--;
    } else {
        sRoom.lift = MAX(sRoom.lift - 3.0f, 0.0f);
    }
    ey = MIN(ey + sRoom.lift, b->y1);
    if (back < 500.0f) {
        f32 lead = (500.0f - back) * 1.2f;
        focus[0] += sins(sRoom.yaw) * lead;
        focus[2] += coss(sRoom.yaw) * lead;
    }
    vec3f_set(eye, ex, ey, ez);
    if (k < 0) {
        vec3f_copy(sRoom.eye, eye);
        vec3f_copy(sRoom.focus, focus);
    }
    for (i = 0; i < 3; i++) {
        sRoom.eye[i] += (eye[i] - sRoom.eye[i]) * 0.22f;
        sRoom.focus[i] += (focus[i] - sRoom.focus[i]) * 0.4f;
    }
    // (whatever the box and the lead did: Mario stays in the picture -- in a fight above all)
    t_cam_keep(sRoom.eye, sRoom.focus, m->pos[0], m->pos[1] + 80.0f, m->pos[2], 0.40f, 0.26f);
    // (... and all of him: his feet and his cap, when the eye is close)
    t_cam_keep(sRoom.eye, sRoom.focus, m->pos[0], m->pos[1], m->pos[2], 0.45f, 0.33f);
    t_cam_keep(sRoom.eye, sRoom.focus, m->pos[0], m->pos[1] + 160.0f, m->pos[2], 0.45f, 0.33f);
    vec3f_copy(c->pos, sRoom.eye);
    vec3f_copy(c->focus, sRoom.focus);
    return TRUE;
}

static s32 t_camera(struct Camera *c) {
    struct MarioState *m = gMarioState;
    if (gE64Temple.tapes == 2 && (m->action == ACT_STAR_DANCE_EXIT || m->action == ACT_STAR_DANCE_NO_EXIT
                                  || m->action == ACT_STAR_DANCE_WATER)) {
        // Mario holds the tapes up: close in front of him, a little to the side and below his head (SM64's star-get
        // distance), the tapes over him in the frame
        s16 yaw = m->faceAngle[1] + 0x1800;
        if (gE64Temple.area == T_AREA_PIT) {
            // (in the pit: the side of him with no brazier near the eye -- one 2-4 m from it drew its dark bowl as a
            //  black blob over the picture's corner and the HUD's counters)
            static const s16 sBraz[4][2] = { { T_PIT_BRAZIER1_X, T_PIT_BRAZIER1_Z }, { T_PIT_BRAZIER2_X, T_PIT_BRAZIER2_Z },
                                             { T_PIT_BRAZIER3_X, T_PIT_BRAZIER3_Z }, { T_PIT_BRAZIER4_X, T_PIT_BRAZIER4_Z } };
            static const s16 sTry[4] = { 0x1800, -0x1800, 0x3000, -0x3000 };
            f32 best = -1.0f;
            s32 i, j;
            for (i = 0; i < 4; i++) {
                s16 y = m->faceAngle[1] + sTry[i];
                f32 ex = m->pos[0] + sins(y) * 600.0f, ez = m->pos[2] + coss(y) * 600.0f, near = 1e9f;
                for (j = 0; j < 4; j++) {
                    f32 dx = ex - sBraz[j][0], dz = ez - sBraz[j][1];
                    near = MIN(near, dx * dx + dz * dz);
                }
                if (i == 0 && near > 450.0f * 450.0f) {
                    break;      // (the usual side is clear)
                }
                if (near > best) {
                    best = near, yaw = y;
                }
            }
        }
        vec3f_set(c->pos, m->pos[0] + sins(yaw) * 600.0f, m->pos[1] + 120.0f, m->pos[2] + coss(yaw) * 600.0f);
        vec3f_set(c->focus, m->pos[0], m->pos[1] + 80.0f, m->pos[2]);
        sCam.on = FALSE;
    } else if (sCam.on) {
        f32 t = sCam.total > 0 ? (f32) sCam.frames / sCam.total : 1.0f;
        s32 i;
        if (t > 1.0f) {
            t = 1.0f;
        }
        t = ease(t);
        for (i = 0; i < 3; i++) {
            sCam.eye[i] = sCam.e0[i] + (sCam.e1[i] - sCam.e0[i]) * t;
            sCam.focus[i] = sCam.f0[i] + (sCam.f1[i] - sCam.f0[i]) * t;
        }
        if (sCam.frames < sCam.total) {
            sCam.frames++;
        }
        vec3f_copy(c->pos, sCam.eye);
        vec3f_copy(c->focus, sCam.focus);
        // (the room camera takes over from here when the cinematic lets go: no cut)
        vec3f_copy(sRoom.eye, sCam.eye);
        vec3f_copy(sRoom.focus, sCam.focus);
        sRoom.yaw = sRoom.goal = calculate_yaw(sCam.focus, sCam.eye) + 0x8000;
        sRoom.area = gE64Temple.area;
        sRoom.on = TRUE;
    } else if (gE64Temple.area == T_AREA_PIT && t_pit_camera(c)) {
        // (the boss fight's camera placed it)
    } else if (room_cam(c)) {
        // (a room's play camera)
    } else {
        return FALSE;
    }
    gLakituState.posHSpeed = gLakituState.posVSpeed = 1.0f;
    gLakituState.focHSpeed = gLakituState.focVSpeed = 1.0f;
    c->yaw = calculate_yaw(c->focus, c->pos);
    c->nextYaw = c->yaw;
    return TRUE;
}

/* ------------------------------------------------------------------------------------ the HUD */

#define T_FONT_TITLE E64F_EXT0       // e64t_font.c (registered by the manager's init): Fredoka Bold, the boss plate
#define T_FONT_SUB   E64F_EXT1       // Arimo Regular: the subtitles
struct E64HudGlyph;
struct E64HudFont {     // (as e64_hud.c's: e64t_font.c, tools/hud_fonts/build_hud_fonts.py temple)
    const u8 *bank;
    const struct E64HudGlyph *glyphs;
    const u8 *map;
    u8 cap;
};
extern const struct E64HudFont e64t_fonts[2];

/* the subtitles: a modern game's -- one or two short lines of small white sans text centred near the bottom, no box,
   a soft dark outline and drop shadow for the light rooms */
static const struct HudStyle sSubStyle = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A143090, 0x00000060, 0.5f, 0.75f, 0.0f, 0.0f };   // (gHudTitle's family: its fill, its navy outline but soft, a soft shadow)
#define SUB_CAP 8.5f            // cap height (px of 240: ~4.5 % -- 34 texels at 1280x960)
#define SUB_BASE 211.0f         // the last line's baseline (88 % down)
#define SUB_LEAD 13.0f          // line to line
#define SUB_W 280.0f            // wider than this: two lines

static struct {
    const char *s;
    s32 frames, shown, split;   // split: the second line's first character (0: one line)
    char a[96];                 // (the first line, when split)
} sText;

static const char *sResumeS;     // (a line the plane's refusal cut in on: it comes back for what it had left)
static s32 sResumeLeft;

void t_text(const char *s, s32 frames) {
    sResumeS = NULL;
    sText.s = s;
    sText.frames = frames;
    sText.shown = 0;
    sText.split = 0;
}

static const char sNoPlane[] = "No plane in here.";

static struct {
    s32 hp, maxHp, shown;
    f32 trail;              // the damage's trailing bar (eases down to hp)
    s32 flash;
    const char *name;
} sBar;

void t_boss_bar(s32 hp, s32 maxHp, const char *name) {
    if (hp < sBar.hp && sBar.hp > 0) {
        sBar.flash = 10;
    }
    if (sBar.maxHp == 0 || hp > sBar.hp) {
        sBar.trail = (f32) hp;
    }
    sBar.hp = hp;
    sBar.maxHp = maxHp;
    sBar.name = name;
}

/* a slanted plate (the Shoggoth hack's HUD look): leaning `slant` pixels to the right at the top */
static void para(f32 x0, f32 y0, f32 x1, f32 y1, f32 slant, u32 top, u32 bottom) {
    hud_quad(x0 + slant, y0, x1 + slant, y0, x1, y1, x0, y1, top, top, bottom, bottom);
}

/* the boss's plate, bottom centre (clear of the power meter, which drops in at the top centre when Mario is hurt;
   the Shoggoth hack's fight plate: a dark slanted plate, a red tab, the name in white, the life as slanted red
   segments, a red rule under it); hits flash the lost segments white and a pale trail eases down behind them. A subtitle
   shows above it meanwhile (hud_subtitle) */
static void hud_bar(void) {
    f32 a = MIN(1.0f, sBar.shown / 16.0f);
    f32 x0 = 74.0f, x1 = 246.0f, y0 = 196.0f, y1 = 226.0f;   // (its rule's bottom on the compact HUD's bottom edge, 228)
    f32 sx0 = x0 + 46.0f, sx1 = x1 - 10.0f, sy0 = y0 + 19.0f, sy1 = y0 + 25.0f;
    f32 w = (sx1 - sx0) / sBar.maxHp;
    s32 i;
    static const struct HudStyle tabStyle = { 0xFFFFFFFF, 0xFFD8D0FF, 0x400008FF, 0, 0.0f, 0.0f, 0.6f, 0.15f };
    static const struct HudStyle nameStyle = { 0xFFFFFFFF, 0xFFC8A0FF, 0x200400FF, 0x000000A0, 1.0f, 1.0f, 0.8f, 0.15f };

    if (sBar.trail > sBar.hp) {
        sBar.trail -= 0.06f;
    }
    hud_xform(160.0f, (y0 + y1) * 0.5f, 0.85f + 0.15f * a, a);
    para(x0, y0, x1, y1, 5.0f, 0x14141CE8, 0x08080CE8);
    para(x0, y0, x0 + 38.0f, y1, 5.0f, 0xE83038FF, 0xA81820FF);
    hud_text(T_FONT_TITLE, x0 + 21.5f, y0 + 10.0f, 8.0f, HUD_CENTER, "BOSS", &tabStyle);
    hud_text(T_FONT_TITLE, sx1 + 3.0f, y0 + 3.0f, 12.0f, HUD_RIGHT, sBar.name, &nameStyle);
    for (i = 0; i < sBar.maxHp; i++) {
        f32 cx0 = sx0 + i * w, cx1 = sx0 + (i + 1) * w - 2.0f;
        u32 top, bottom;
        if (i < sBar.hp) {
            if (sBar.flash > 0 && (sBar.flash & 2)) {
                top = bottom = 0xFFFFFFFF;
            } else {
                top = 0xFF5048FF, bottom = 0xB01018FF;
            }
        } else if (i < (s32) (sBar.trail + 0.999f)) {
            top = 0xFFE8C0FF, bottom = 0xE0A060FF;
        } else {
            top = 0x302830FF, bottom = 0x201820FF;
        }
        para(cx0, sy0, cx1, sy1, 1.5f, top, bottom);
    }
    hud_rect(x0, y1, x1, y1 + 1.0f, 0xE8303880, 0xE8303880);
    hud_xform(0.0f, 0.0f, 1.0f, 1.0f);
    hud_box_add(HB_BOSS, x0, y0, x1 + 5.0f, y1 + 1.0f);
    if (sBar.flash > 0) {
        sBar.flash--;
    }
}

/* a long line breaks once (two lines at most): after a sentence when both lines fit, else at the space nearest its
   middle */
static void sub_wrap(void) {
    s32 n = 0, i, best = 0, sent = 0;
    while (sText.s[n] != '\0') {
        n++;
    }
    if (n >= (s32) sizeof(sText.a) || hud_text_width(T_FONT_SUB, SUB_CAP, sText.s, 0.0f) <= SUB_W) {
        sText.split = -1;
        return;
    }
    for (i = 1; i < n - 1; i++) {
        if (sText.s[i] != ' ') {
            continue;
        }
        if (best == 0 || ABS(i - n / 2) < ABS(best - n / 2)) {
            best = i;
        }
        if (sText.s[i - 1] == '.' || sText.s[i - 1] == '!' || sText.s[i - 1] == '?') {
            s32 k;
            for (k = 0; k < i; k++) {
                sText.a[k] = sText.s[k];
            }
            sText.a[i] = '\0';
            if (hud_text_width(T_FONT_SUB, SUB_CAP, sText.a, 0.0f) <= SUB_W
                && hud_text_width(T_FONT_SUB, SUB_CAP, sText.s + i + 1, 0.0f) <= SUB_W
                && (sent == 0 || ABS(i - n / 2) < ABS(sent - n / 2))) {
                sent = i;
            }
        }
    }
    if (sent != 0) {
        best = sent;
    }
    if (best == 0) {
        sText.split = -1;
        return;
    }
    for (i = 0; i < best; i++) {
        sText.a[i] = sText.s[i];
    }
    sText.a[best] = '\0';
    sText.split = best + 1;
}

/* the subtitle: fades in and out quickly; above the boss plate while it shows */
static void hud_subtitle(s32 plate) {
    f32 a = MIN(1.0f, MIN(sText.shown, sText.frames - sText.shown) / 6.0f);
    f32 base = plate ? 190.0f : SUB_BASE, top;
    if (sText.split == 0) {
        sub_wrap();
    }
    hud_xform(160.0f, base, 1.0f, a);
    hud_box_begin(HB_SUBTITLE);     // (its box in the HUD's table, from the glyphs it draws: test_hud / test_temple's no-overlap)
    if (sText.split > 0) {
        top = base - SUB_LEAD - SUB_CAP;
        hud_text(T_FONT_SUB, 160.0f, top, SUB_CAP, HUD_CENTER, sText.a, &sSubStyle);
        hud_text(T_FONT_SUB, 160.0f, base - SUB_CAP, SUB_CAP, HUD_CENTER, sText.s + sText.split, &sSubStyle);
    } else {
        top = base - SUB_CAP;
        hud_text(T_FONT_SUB, 160.0f, top, SUB_CAP, HUD_CENTER, sText.s, &sSubStyle);
    }
    hud_box_end();
    hud_xform(0.0f, 0.0f, 1.0f, 1.0f);
}

static void t_hud(void) {
    s32 plate;
    hud_begin();
    if (sLetterOn && sLetterbox < 22) {
        sLetterbox += 2;
    } else if (!sLetterOn && sLetterbox > 0) {
        sLetterbox -= 2;
    }
    if (gE64Temple.area == T_AREA_PIT) {
        t_pit_hud();    // (the fight's darkness at the edges, the final blow's flash: under the bars, the plate, the text)
    }
    if (sLetterbox > 0) {
        hud_rect(0.0f, 0.0f, SCREEN_WIDTH, sLetterbox, 0x000000FF, 0x000000FF);
        hud_rect(0.0f, SCREEN_HEIGHT - sLetterbox, SCREEN_WIDTH, SCREEN_HEIGHT, 0x000000FF, 0x000000FF);
    }
    plate = sBar.maxHp > 0 && sBar.hp >= 0 && (sBar.hp > 0 || sBar.trail > 0.0f);
    if (plate) {
        sBar.shown++;
        hud_bar();
    } else {
        sBar.shown = 0;
    }
    if (sText.frames > 0) {
        sText.shown++;
        hud_subtitle(plate);
        if (sText.shown >= sText.frames) {
            sText.frames = 0;
            if (sResumeS != NULL) {
                const char *r = sResumeS;
                t_text(r, sResumeLeft);
            }
        }
    }
    hud_end();
}

/* ------------------------------------------------------------------------------------ hits */

#define HIT_SLOTS 16
static struct {
    struct Object *obj;
    s32 (*fn)(struct Object *obj, s32 kind, s32 dmg);
} sHit[HIT_SLOTS];

s32 t_hit_register(struct Object *obj, s32 (*fn)(struct Object *obj, s32 kind, s32 dmg)) {
    s32 i;
    for (i = 0; i < HIT_SLOTS; i++) {
        if (sHit[i].obj == NULL || !(sHit[i].obj->activeFlags & ACTIVE_FLAG_ACTIVE) || sHit[i].obj == obj) {
            sHit[i].obj = obj;
            sHit[i].fn = fn;
            return i;
        }
    }
    return -1;
}

static s32 hit_damage(s32 kind) {
    switch (kind) {
        case E64_HIT_KATANA: return 2;
        case E64_HIT_SHOTGUN: return 1;     // (per blast: a hit foe flinches past the other pellets)
        default: return 1;
    }
}

/* a sphere (a blade's sweep, a blast): every registered target whose hitbox it touches */
s32 t_hit_sphere(f32 x, f32 y, f32 z, f32 r, UNUSED s16 dirYaw, s32 kind) {
    s32 i, n = 0;
    for (i = 0; i < HIT_SLOTS; i++) {
        struct Object *obj = sHit[i].obj;
        f32 dx, dy, dz, rr;
        if (obj == NULL || !(obj->activeFlags & ACTIVE_FLAG_ACTIVE) || sHit[i].fn == NULL) {
            continue;
        }
        dx = obj->oPosX - x;
        dz = obj->oPosZ - z;
        dy = (obj->oPosY + obj->hitboxHeight * 0.5f) - y;
        rr = r + obj->hitboxRadius;
        if (dx * dx + dz * dz < rr * rr && ABS(dy) < r + obj->hitboxHeight * 0.5f) {
            gE64Temple.lastHitKind = kind;
            n += sHit[i].fn(obj, kind, hit_damage(kind)) != 0;
        }
    }
    return n;
}

/* a ray (a shot): the nearest target it passes within `width` of, up to range -> 1 (*hitOut: the distance) */
s32 t_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut) {
    s32 i, best = -1;
    f32 bestT = range, len = sqrtf(dx * dx + dy * dy + dz * dz);
    if (len < 0.001f) {
        return 0;
    }
    dx /= len, dy /= len, dz /= len;
    for (i = 0; i < HIT_SLOTS; i++) {
        struct Object *obj = sHit[i].obj;
        f32 px, py, pz, t, qx, qy, qz, d2, rr;
        if (obj == NULL || !(obj->activeFlags & ACTIVE_FLAG_ACTIVE) || sHit[i].fn == NULL) {
            continue;
        }
        px = obj->oPosX - ox;
        py = obj->oPosY + obj->hitboxHeight * 0.5f - oy;
        pz = obj->oPosZ - oz;
        t = px * dx + py * dy + pz * dz;
        if (t < 0.0f || t > bestT) {
            continue;
        }
        qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t;
        d2 = qx * qx + qz * qz;
        rr = obj->hitboxRadius + width;
        if (d2 < rr * rr && ABS(qy) < obj->hitboxHeight * 0.5f + width) {
            best = i;
            bestT = t;
        }
    }
    if (best < 0) {
        return 0;
    }
    if (hitOut != NULL) {
        hitOut[0] = ox + dx * bestT, hitOut[1] = oy + dy * bestT, hitOut[2] = oz + dz * bestT;
    }
    gE64Temple.lastHitKind = kind;
    return sHit[best].fn(sHit[best].obj, kind, hit_damage(kind)) != 0;
}

/* one of ours (a registered hit target) */
s32 t_hit_owns(struct Object *obj) {
    s32 i;
    for (i = 0; i < HIT_SLOTS; i++) {
        if (sHit[i].obj == obj && (obj->activeFlags & ACTIVE_FLAG_ACTIVE)) {
            return 1;
        }
    }
    return 0;
}

f32 t_dist_mario(struct Object *obj) {
    struct MarioState *m = gMarioState;
    f32 dx = m->pos[0] - obj->oPosX, dy = m->pos[1] - obj->oPosY, dz = m->pos[2] - obj->oPosZ;
    return sqrtf(dx * dx + dy * dy + dz * dz);
}

/* ------------------------------------------------------------------------------------ the manager */

static void t_mario_before_hook(struct MarioState *m) {
    if (sHeld && m->action != ACT_WAITING_FOR_DIALOG && !(m->action & ACT_FLAG_AIR) && m->health > 0xFF) {
        set_mario_action(m, ACT_WAITING_FOR_DIALOG, 0);
    }
    // L / D-pad up call a plane on the map only (e64_plane.c can_call): in here, say so
    if ((m->controller->buttonPressed & (L_TRIG | U_JPAD)) && !sHeld && sCurrPlayMode == 0
        && !sLetterOn && !sCam.on) {
        // (over any line but a cinematic's: L answered with only a buzz while the lodge's hint showed; the line
        // cut in on comes back afterwards for what it had left)
        const char *r = (sText.frames > 0 && sText.s != sNoPlane) ? sText.s : sResumeS;
        s32 left = (sText.frames > 0 && sText.s != sNoPlane) ? sText.frames - sText.shown : sResumeLeft;
        t_text(sNoPlane, 60);
        if (r != NULL && left > 20) {
            sResumeS = r, sResumeLeft = left;
        }
        play_sound(SOUND_MENU_CAMERA_BUZZ, gGlobalSoundSource);
    }
    t_mario_before(m);
}

/* (camera.c, while a cutscene runs) the tapes' star dance: framed close (t_camera's first case) */
static s32 t_dance_camera(struct Camera *c) {
    u32 a = gMarioState->action;
    if (gE64Temple.tapes != 2 || (a != ACT_STAR_DANCE_EXIT && a != ACT_STAR_DANCE_NO_EXIT && a != ACT_STAR_DANCE_WATER)) {
        return FALSE;
    }
    return t_camera(c);
}

void t_set_hooks(void) {
    gE64TempleHooks.camera = t_camera;
    gE64TempleHooks.hud = t_hud;
    gE64TempleHooks.marioBefore = t_mario_before_hook;
    gE64TempleHooks.hitSphere = t_hit_sphere;
    gE64TempleHooks.hitRay = t_hit_ray;
    gE64TempleHooks.owns = t_hit_owns;
    gE64TempleHooks.dance = t_dance_camera;
}

void bhv_e64t_manager_init(void) {
    s32 area = (o->oBhvParams >> 24) & 0xFF;

    gE64Temple.area = area;
    gE64Temple.frames = 0;
    gTFrame = 0;
    if (area == T_AREA_WING) {
        t_wing_enter();     // (before the foes' inits: the manager is the room's first object)
    } else {
        t_wing_cleared();   // (any other room: the next wing entrance is a fresh one)
    }
    bzero(&sCam, sizeof(sCam));
    bzero(&sText, sizeof(sText));
    bzero(&sBar, sizeof(sBar));
    bzero(sHit, sizeof(sHit));
    t_gore_reset();
    sLetterbox = 0;
    sLetterOn = FALSE;
    sHeld = FALSE;
    t_letterbox(FALSE);
    t_set_hooks();
    sRoom.on = FALSE;
    hud_font_register(T_FONT_TITLE, &e64t_fonts[0]);
    hud_font_register(T_FONT_SUB, &e64t_fonts[1]);
    if (area == T_AREA_PIT) {
        e64_temple_swap_star(e64t_tapes_node());   // (the star dance holds the tapes up)
    }
    o->oAction = 0;
}

void bhv_e64t_manager_loop(void) {
    struct MarioState *m = gMarioState;
    s32 area = gE64Temple.area;
    u32 t0 = osGetCount();

    gE64Temple.frames++;
    gTFrame++;
    switch (area) {
        case T_AREA_LODGE: t_lodge_update(); break;
        case T_AREA_PARTY: t_party_update(); break;
        case T_AREA_WING: t_wing_update(); break;
        case T_AREA_STAIR: t_stair_update(); break;
        case T_AREA_PIT: t_pit_update(); break;
    }
    // the way down: the altar's hole, the smashed dance floor
    if (gTAreas[area].fallY != 0 && o->oAction == 0 && m->pos[1] < gTAreas[area].fallY && sCurrPlayMode == 0) {
        o->oAction = 1;
        // (the drop was silent: the shaft is only 2.5-3 m to the warp, too short for SM64's own falling yell)
        play_sound(SOUND_MARIO_WAAAOOOW, m->marioObj->header.gfx.cameraToObject);
        level_trigger_warp(m, WARP_OP_WARP_FLOOR);
    }
    // (tests, tests/n64/emu/ares_temple_fps.py: gE64Temple.test bits 8-11 = an area to go to, by its debug node)
    if ((gE64Temple.test & 0xF00) && o->oAction == 0 && sCurrPlayMode == 0) {
        o->oAction = 1;
        o->oBhvParams = (area << 24) | ((0x20 + ((gE64Temple.test >> 8) & 0xF)) << 16);
        gE64Temple.test &= ~0xF00;
        m->usedObj = o;
        level_trigger_warp(m, WARP_OP_WARP_DOOR);
    }
    gE64Temple.cpuTicks = osGetCount() - t0;
}

/* ------------------------------------------------------------------------------------ the rooms' animation */

/* GEO_ASM at the top of each area's room: the animated colours (written into their prim colour commands) */
/* ... and F3DEX2's guard band. SM64's init_rsp sets FRUSTRATIO_1 every frame: every triangle crossing a screen edge
   is clipped by the RSP, many times the cost of a plain one, and inside a room nearly every wall, ceiling and floor
   triangle near the camera crosses an edge. The world's levels set E64_CLIP_RATIO (e64_level.c fog_setup); the
   temple's rooms now do too (in the master list's first layer, before everything the area draws).
   (gE64DebugCam.clipRatio overrides it for A/B measurements, as in the world.) */
extern const s16 t_party_cull[][4] __attribute__((weak));

/* A room cut into parts (build.mjs: `t_<room>_cull`, a bounding sphere per list in the layers' order): the parts wholly
   outside the view are switched off for this frame. The RSP pays for every vertex of a list it is given, on screen
   or not (perf.md's cost model), so the half of the room behind the camera was costing as much as the half in front.
   (gE64DebugCam.skipKinds bit k: list k never drawn -- tests/n64/emu/ares_temple_fps.py's cost attribution) */
static void room_cull(struct GraphNode *node, Mat4 *mtx, const s16 (*cull)[4]) {
    struct GraphNode *n = node->next;
    f32 fov = gCurGraphNodeCamFrustum != NULL ? gCurGraphNodeCamFrustum->fov : 45.0f;
    f32 ty = sins((s16) (fov * 91.022f)) / coss((s16) (fov * 91.022f)), tx = ty * (4.0f / 3.0f);
    s32 k;
    for (k = 0; n != NULL && n != node && n->type == GRAPH_NODE_TYPE_DISPLAY_LIST && cull[k][3] > 0; k++, n = n->next) {
        f32 x = cull[k][0], y = cull[k][1], z = cull[k][2], r = cull[k][3];
        f32 vx = x * (*mtx)[0][0] + y * (*mtx)[1][0] + z * (*mtx)[2][0] + (*mtx)[3][0];
        f32 vy = x * (*mtx)[0][1] + y * (*mtx)[1][1] + z * (*mtx)[2][1] + (*mtx)[3][1];
        f32 vz = x * (*mtx)[0][2] + y * (*mtx)[1][2] + z * (*mtx)[2][2] + (*mtx)[3][2];
        s32 on = vz < r && ABS(vx) < -vz * tx + r * 1.25f && ABS(vy) < -vz * ty + r * 1.25f;
        if ((gE64DebugCam.skipKinds >> 31) & 1) {
            on = TRUE;      // (bit 31: no culling, A/B)
        }
        if (k < 31 && (gE64DebugCam.skipKinds >> k) & 1) {
            on = FALSE;
        }
        if (on) {
            n->flags |= GRAPH_RENDER_ACTIVE;
        } else {
            n->flags &= ~GRAPH_RENDER_ACTIVE;
        }
    }
}

Gfx *e64t_geo_room(s32 callContext, struct GraphNode *node, void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        s32 r = gE64DebugCam.clipRatio > 0 ? gE64DebugCam.clipRatio : E64_CLIP_RATIO;
        Gfx *dl = alloc_display_list(5 * sizeof(Gfx)), *g = dl;
        t_props_dyn();
        if (gE64Temple.area == T_AREA_PARTY && t_party_cull != NULL) {
            room_cull(node, (Mat4 *) context, t_party_cull);
        }
        if (dl == NULL) {
            return NULL;
        }
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RNX, r);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RNY, r);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RPX, (u16) -r);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RPY, (u16) -r);
        gSPEndDisplayList(g);
        gen->fnNode.node.flags = (gen->fnNode.node.flags & 0xFF) | (LAYER_FORCE << 8);
        return dl;
    }
    return NULL;
}
