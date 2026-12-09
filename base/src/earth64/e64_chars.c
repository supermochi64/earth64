/**
 * Earth 64: who the player plays (docs/CHARACTERS.md, e64_chars.h). Mario, or Dario, Trump or Elon: our own models
 * on Mario's skeleton, drawn by Mario's own graph (gLoadedGraphNodes[MODEL_MARIO]) with their display lists put in
 * its nodes. Every switch (eyes, hands, cap, metal, vanish, LOD), every animation and every move stays Mario's.
 *
 *   the swap        e64_char_level_load (e64_set_mario_pos, before the page cache takes the rest of the pool): the
 *                   character's bytes (one object of the ROM segment "e64chars", sm64.ld.patch) DMA'd into a main pool
 *                   buffer, segment 6 pointed at it, then each recorded node of Mario's graph gets the character's
 *                   list for the Mario list it had (e64_charmap.h; metal ones in the cap-effect switch's metal cases)
 *   the select      e64_char_select_script (after the logo; the pause menu's CHARACTER comes straight here): the
 *                   four on a little stage, the chosen one waving, the camera easing over; left/right, A (B back to
 *                   the game when it came from the pause menu). The whole e64chars segment is loaded meanwhile.
 *   the save        the choice is a byte of the save's menu data (save_file.c e64_save_*_character)
 *   the HUD         e64_char_icon: the character's head for the lives (e64_hud.c) and the Mario cam (hud.c)
 *   the voice       e64_char_filter_sound: the others speak their own lines (e64_voice.c)
 */
#include <ultra64.h>

#include "sm64.h"
#include "geo_commands.h"
#include "level_commands.h"
#include "model_ids.h"
#include "seq_ids.h"
#include "segment_symbols.h"
#include "mario_animation_ids.h"
#include "mario_geo_switch_case_ids.h"
#include "actors/group0.h"
#include "audio/external.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/ingame_menu.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/geo_misc.h"
#include "game/mario_misc.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/save_file.h"
#include "e64.h"
#include "e64_hud.h"
#include "e64_plane.h"
#define E64_CHARMAP_TABLE
#include "e64_chars.h"
#include "e64_voice.h"

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)

DECLARE_SEGMENT(e64chars)
extern u8 _e64CharDarioStart[], _e64CharDarioEnd[], _e64CharTrumpStart[], _e64CharTrumpEnd[];
extern u8 _e64CharElonStart[], _e64CharElonEnd[];

struct E64CharState gE64Char = { 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
Gfx gE64MetalMat[24];

static const struct {
    u8 *start, *end;
    const struct E64CharData *data;     // (segmented: in the e64chars segment)
} sChars[E64_CHAR_COUNT] = {
    { NULL, NULL, NULL },
    { _e64CharDarioStart, _e64CharDarioEnd, &e64_char_dario },
    { _e64CharTrumpStart, _e64CharTrumpEnd, &e64_char_trump },
    { _e64CharElonStart, _e64CharElonEnd, &e64_char_elon },
};

#define CHAR_SEG_BASE ((u8 *) 0x06000000)
#define E64_ALIGN16(x) (((x) + 15) & ~15)

/* ------------------------------------------------------------------------------------ the choice */

static s32 sInit;

/* once: the save's choice, else the generator's starting character (the blob header's last word, 0xFC: web/js/n64/
   blob.js writes it into version 3+ headers) */
static void char_init(void) {
    static u32 sBuf[4] __attribute__((aligned(16)));

    if (sInit) {
        return;
    }
    sInit = TRUE;
    gE64Char.startChar = 0;
    dma_read((u8 *) sBuf, (u8 *) E64_BLOB_ROM, (u8 *) E64_BLOB_ROM + 16);
    if (sBuf[0] == 0x4536344C && sBuf[1] >= 3) { // "E64L", a 0x100-byte header (version 3 and 4)
        dma_read((u8 *) sBuf, (u8 *) E64_BLOB_ROM + 0xF0, (u8 *) E64_BLOB_ROM + 0x100);
        if (sBuf[3] < E64_CHAR_COUNT) {
            gE64Char.startChar = sBuf[3];
        }
    }
    gE64Char.saved = e64_save_get_character();
    gE64Char.current = gE64Char.saved >= 1 && gE64Char.saved <= E64_CHAR_COUNT ? gE64Char.saved - 1 : gE64Char.startChar;
}

static const struct E64CharData *char_data(s32 c) {
    if (c <= E64_CHAR_MARIO || c >= E64_CHAR_COUNT || sChars[c].end <= sChars[c].start) {
        return NULL;
    }
    return segmented_to_virtual(sChars[c].data);
}

/* ------------------------------------------------------------------------------------ Mario's graph */

/* the nodes of Mario's graph that draw one of his lists (~1000: GEO_BRANCH repeats the body in every cap-effect case
   and LOD): where the list pointer is (words from the graph's root node), which list (e64_charmap.h) and whether the
   node is in a metal case of the cap-effect switch (bit 15). (tests/base/test_chars.py reads them) */
#define MAX_REC 1600
struct E64CharRec {
    u16 slot;
    u16 idx;
};
struct E64CharRec sE64CharRec[MAX_REC];
s32 sE64CharRecCount;
struct GraphNode *sE64CharRecRoot;
#define sRec sE64CharRec
#define sRecCount sE64CharRecCount
#define sRecRoot sE64CharRecRoot
#define REC_SLOT(i) ((void **) ((u32 *) sRecRoot + sRec[i].slot))
static s32 sPatched = -1;           // the character the recorded nodes draw now

static s32 mario_dl_index(const void *dl) {
    s32 i;

    for (i = 0; i < E64_CHAR_NDL; i++) {
        if (sE64MarioDls[i] == dl) {
            return i;
        }
    }
    return -1;
}

static void rec_list(struct GraphNode *first, s32 metal);

static void rec_node(struct GraphNode *n, s32 metal) {
    s32 t = n->type;

    if (t == GRAPH_NODE_TYPE_DISPLAY_LIST || t == GRAPH_NODE_TYPE_ANIMATED_PART || t == GRAPH_NODE_TYPE_TRANSLATION_ROTATION) {
        // (all three keep the list right after the GraphNode)
        void **slot = &((struct GraphNodeDisplayList *) n)->displayList;
        s32 i = *slot != NULL ? mario_dl_index(*slot) : -1;
        s32 w = (u32 *) slot - (u32 *) sRecRoot;
        if (i >= 0 && sRecCount < MAX_REC && w >= 0 && w < 0x10000) {
            sRec[sRecCount].slot = w;
            sRec[sRecCount].idx = i | (metal ? 0x8000 : 0);
            sRecCount++;
        }
    }
    if (n->children == NULL) {
        return;
    }
    if (t == GRAPH_NODE_TYPE_SWITCH_CASE && ((struct FnGraphNode *) n)->func == (GraphNodeFunc) geo_switch_mario_cap_effect) {
        // its cases: 0 normal, 1 vanish, 2 metal, 3 metal + vanish
        struct GraphNode *c = n->children;
        s32 k = 0;
        do {
            rec_node(c, metal || k >= 2);
            c = c->next;
            k++;
        } while (c != n->children);
    } else {
        rec_list(n->children, metal);
    }
}

static void rec_list(struct GraphNode *first, s32 metal) {
    struct GraphNode *n = first;

    do {
        rec_node(n, metal);
        n = n->next;
    } while (n != first);
}

/* the graph's nodes, recorded once per graph (a fresh one is all Mario's; the record stays right for it) */
static void rec_graph(struct GraphNode *root) {
    if (root == sRecRoot && sRecCount > 0) {
        return;
    }
    sRecRoot = root;
    sRecCount = 0;
    sPatched = E64_CHAR_MARIO;
    if (root != NULL) {
        rec_node(root, FALSE);
    }
    gE64Char.patchedNodes = sRecCount;
}

/* every recorded node to character c's lists (Mario: his own; a list the character does not have: nothing) */
static void patch_graph(s32 c) {
    const struct E64CharData *d = char_data(c);
    s32 i;

    for (i = 0; i < sRecCount; i++) {
        s32 idx = sRec[i].idx & 0x7FFF;
        const Gfx *dl = sE64MarioDls[idx];
        if (d != NULL) {
            dl = (sRec[i].idx & 0x8000) ? d->metal[idx] : d->normal[idx];
        }
        *REC_SLOT(i) = (void *) dl;
    }
    sPatched = d != NULL ? c : E64_CHAR_MARIO;
}

/* Mario's metal material: the commands of his mario_metal_butt before its geometry (the texture is the user's ROM's) */
static void build_metal(void) {
    const Gfx *src = segmented_to_virtual((void *) mario_metal_butt);
    s32 i;

    for (i = 0; i < (s32) ARRAY_COUNT(gE64MetalMat) - 1; i++) {
        if ((src[i].words.w0 >> 24) == G_DL || (src[i].words.w0 >> 24) == G_ENDDL) {
            break;
        }
        gE64MetalMat[i] = src[i];
    }
    gSPEndDisplayList(&gE64MetalMat[i]);
}

/* ------------------------------------------------------------------------------------ the level */

static struct {
    f32 x, y, z;                    // world units (a world: frame + (cx, cz))
    s16 yaw;
    s16 lives, coins, health;
    s32 world;
} sRet;
static s32 sRetFrames;

void e64_char_level_load(void) {
    s32 c;
    const struct E64CharData *d;

    char_init();
    gE64Char.loaded = -1;
    gE64Char.bufBytes = 0;
    gE64Char.selecting = FALSE;
    rec_graph(gLoadedGraphNodes[MODEL_MARIO]);
    c = gE64Char.current;
    d = char_data(c);
    if (d != NULL) {
        u32 off = sChars[c].start - CHAR_SEG_BASE, size = sChars[c].end - sChars[c].start;
        u8 *buf = main_pool_alloc(E64_ALIGN16(size), MEMORY_POOL_LEFT);
        if (buf != NULL) {
            dma_read(buf, _e64charsSegmentRomStart + off, _e64charsSegmentRomStart + off + E64_ALIGN16(size));
            set_segment_base_addr(E64_CHAR_SEGMENT, buf - off);
            gE64Char.loaded = c;
            gE64Char.bufBytes = E64_ALIGN16(size);
            build_metal();
        }
    }
    patch_graph(gE64Char.loaded >= 0 ? gE64Char.loaded : E64_CHAR_MARIO);

    // back from the pause menu's CHARACTER: Mario starts where he was (a world: e64_char_level_tick teleports him)
    sRetFrames = 0;
    if (gE64Char.returning && !sRet.world && gMarioSpawnInfo != NULL) {
        vec3s_set(gMarioSpawnInfo->startPos, (s16) sRet.x, (s16) sRet.y, (s16) sRet.z);
        vec3s_set(gMarioSpawnInfo->startAngle, 0, sRet.yaw, 0);
    }
}

void e64_char_level_tick(void) {
    struct MarioState *m = gMarioState;

    if (!gE64Char.returning || m->marioObj == NULL) {
        return;
    }
    if (sRetFrames++ < 1) {
        return;
    }
    gE64Char.returning = FALSE;
    m->numLives = sRet.lives;
    m->numCoins = sRet.coins;
    gHudDisplay.coins = sRet.coins;
    if (sRet.health > 0xFF) {
        m->health = sRet.health;
    }
    if (sRet.world && gE64World.on) {
        gE64World.tx = sRet.x, gE64World.ty = sRet.y, gE64World.tz = sRet.z;
        gE64World.teleport = 1;
    }
    m->faceAngle[1] = sRet.yaw;
    m->marioObj->header.gfx.angle[1] = sRet.yaw;
}

const u16 *e64_char_icon(s32 small) {
    const struct E64CharData *d;

    if (gE64Char.loaded != gE64Char.current || (d = char_data(gE64Char.current)) == NULL) {
        return NULL;
    }
    return small ? d->icon16 : d->icon;
}

s32 e64_char_pause_ok(void) {
    // (the level starts him on foot: in the car or the plane he would lose it; ingame_menu.c dims the line and says
    // "GET OUT FIRST" when it is picked anyway)
    const struct MarioState *m = gMarioState;
    return m != NULL && m->action != ACT_E64_DRIVE && !(m->action & ACT_FLAG_RIDING_SHELL);
}

void e64_char_pause_pick(void) {
    struct MarioState *m = gMarioState;

    if (!e64_char_pause_ok()) {
        return;
    }

    sRet.world = gE64World.on;
    sRet.x = m->pos[0] + (sRet.world ? gE64World.cx : 0.0f);
    sRet.y = m->pos[1];
    sRet.z = m->pos[2] + (sRet.world ? gE64World.cz : 0.0f);
    sRet.yaw = m->faceAngle[1];
    sRet.lives = m->numLives;
    sRet.coins = m->numCoins;
    sRet.health = m->health;
    gE64Char.returning = TRUE;
    fade_into_special_warp(-8, 0); // (levels/scripts.c: -8 is the splash screen, which comes straight here)
}

/* ------------------------------------------------------------------------------------ the voice */

u32 e64_char_filter_sound(u32 bits) {
    u32 bank = (bits & SOUNDARGS_MASK_BANK) >> SOUNDARGS_SHIFT_BANK;
    u32 id = (bits & SOUNDARGS_MASK_SOUNDID) >> SOUNDARGS_SHIFT_SOUNDID;
    u32 own;

    if (gE64Char.current == E64_CHAR_MARIO) {
        return bits;
    }
    if (bits == SOUND_MENU_COIN_ITS_A_ME_MARIO) {
        return SOUND_GENERAL_COIN; // (the logo's coin without the line)
    }
    if (bank != SOUND_BANK_VOICE) {
        return bits;
    }
    // the character's own voice (e64_voice.c): every line Mario has, in their words
    if (e64_voice_bank_for(gE64Char.current) >= 0 && (own = e64_voice_remap(bits)) != bits) {
        return own;
    }
    switch (id) {
        case 0x21:                                  // okey dokey
        case 0x32:                                  // hello
        case 0x33:                                  // press start to play
        case 0x28:                                  // (Peach)
            return 0;
    }
    if (id >= 0x38 && id < 0x40) {                  // (Peach)
        return 0;
    }
    return bits;
}

/* ------------------------------------------------------------------------------------ the select screen */

static const s16 sSpotX[E64_CHAR_COUNT] = { -330, -110, 110, 330 };
#define STAGE_TOP 60.0f

static struct GraphNode *sHolder;
struct GraphNodeObject sE64SelObj[E64_CHAR_COUNT];     // (tests: gE64Char.camHold, the contact sheets)
#define sSelObj sE64SelObj
static struct GraphNodeGenerated sSelGen[E64_CHAR_COUNT];
static struct MarioBodyState sSavedBody;
static struct DmaHandlerList sIdleList, sActList;
static struct Animation *sIdleAnim, *sActAnim;
static s32 sActId;
static struct Camera sSelCam;
Vec3f sE64SelCamPos, sE64SelCamFocus;
#define sCamPos sE64SelCamPos
#define sCamFocus sE64SelCamFocus
static f32 sStep[E64_CHAR_COUNT];   // how far each stands forward (the chosen one steps out)
static f32 sPop;                    // the name's pop when the cursor moves
static s32 sStickHeld, sExitTimer, sConfirmFrame, sWaveHold, sTouched;
#define SELECT_IDLE_START 240       // frames with no input at all at boot: on with the highlighted one (headless tools)
static struct {
    const u8 *bank;
    const void *glyphs;
    const u8 *map;
    u8 cap;
} sSelFont;

/* GEO_ASM in the camera's subtree: the node the characters hang from */
Gfx *e64_char_sel_holder(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_CREATE) {
        sHolder = node;
    }
    return NULL;
}

/* before each character: the graph to its lists, the body state it is drawn in */
static Gfx *sel_char_node(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    s32 k = ((struct GraphNodeGenerated *) node)->parameter;
    struct MarioBodyState *b = &gBodyStates[0];

    if (callContext != GEO_CONTEXT_RENDER) {
        return NULL;
    }
    patch_graph(k);
    b->action = ACT_IDLE;   // (stationary: the high-poly body)
    b->capState = MARIO_HAS_DEFAULT_CAP_ON;
    b->eyeState = MARIO_EYES_BLINK;
    b->handState = MARIO_HAND_FISTS;
    b->modelState = 0;
    b->wingFlutter = FALSE;
    b->punchState = 0;
    b->grabPos = GRAB_POS_NULL;
    vec3s_set(b->torsoAngle, 0, 0, 0);
    vec3s_set(b->headAngle, 0, 0, 0);
    if (k == gE64Char.cursor) {
        b->handState = sActId == MARIO_ANIM_CREDITS_PEACE_SIGN
                           ? (sSelObj[k].animInfo.animFrame >= 98 ? MARIO_HAND_PEACE_SIGN : MARIO_HAND_OPEN)
                           : MARIO_HAND_RIGHT_OPEN;
    }
    return NULL;
}

static struct Animation *sel_load_anim(struct DmaHandlerList *list, s32 id) {
    struct Animation *a = list->bufTarget;

    if (load_patchable_table(list, id)) {
        a->values = (void *) VIRTUAL_TO_PHYSICAL((u8 *) a + (uintptr_t) a->values);
        a->index = (void *) VIRTUAL_TO_PHYSICAL((u8 *) a + (uintptr_t) a->index);
    }
    return a;
}

static void sel_set_anim(s32 k, struct Animation *a, s32 frame) {
    struct AnimInfo *ai = &sSelObj[k].animInfo;

    ai->curAnim = a;
    ai->animID = a == sIdleAnim ? 1 : 2;
    ai->animAccel = 0;
    ai->animYTrans = 189;   // (Mario's: gMarioState->unkB0)
    ai->animFrame = MIN(frame, a->loopEnd - 1);
    ai->animTimer = 0;
}

/* one value of an animation's channel at a frame (the lists' pointers are physical: sel_load_anim) */
static s16 sel_anim_value(struct Animation *a, s32 chan, s32 frame) {
    const u16 *ix = (const u16 *) PHYSICAL_TO_VIRTUAL(a->index);
    const s16 *v = (const s16 *) PHYSICAL_TO_VIRTUAL(a->values);
    s32 n = ix[2 * chan], o = ix[2 * chan + 1];
    return v[o + MIN(frame, n - 1)];
}

/* The peace sign (MARIO_ANIM_CREDITS_PEACE_SIGN) is the ending credits' pose for a camera at Mario's side: the body
 * (channel 6, the hips' turn under the root's quarter turn) spins once and ends ~87 degrees round, so on this screen,
 * the camera in front, he showed the sign to the right; he should face the player with the
 * sign. The chosen one is turned back by the body's final turn while it plays: the spin stays, the sign faces the
 * camera. (test_chars.py checks the facing: object yaw + body turn within 25 degrees of the camera.) */
#define PEACE_BODY_CHAN 6
s16 gE64PeaceTurn;      // (the counter-turn in use, for the test)
static s16 sel_peace_turn(void) {
    if (sActId != MARIO_ANIM_CREDITS_PEACE_SIGN) {
        return 0;
    }
    return -sel_anim_value(sActAnim, PEACE_BODY_CHAN, sActAnim->loopEnd - 1);
}

/* the chosen one's animation: wave (or, chosen with A, the peace sign) */
static void sel_act(s32 id, s32 frame) {
    sActId = id;
    sActAnim = sel_load_anim(&sActList, id);
    sel_set_anim(gE64Char.cursor, sActAnim, sActAnim->startFrame + frame);
}

s32 e64_char_select_init(UNUSED s16 arg, s32 reg) {
    struct GraphNode *root = gLoadedGraphNodes[MODEL_MARIO];
    s32 k;

    char_init();
    gE64Char.selecting = TRUE;
    gE64Char.selectFrames = 0;
    gE64Char.confirmed = FALSE;
    gE64Char.loaded = 99;           // (all four: the whole segment)
    gE64Char.cursor = gE64Char.returning ? gE64Char.current
                      : gE64Char.saved >= 1 && gE64Char.saved <= E64_CHAR_COUNT ? gE64Char.saved - 1 : gE64Char.startChar;
    sExitTimer = 0;
    sConfirmFrame = 0;
    sStickHeld = TRUE;
    sTouched = FALSE;
    sPop = 0.0f;
    sSavedBody = gBodyStates[0];
    gMarioStates[0].heldObj = NULL;
    sRecRoot = NULL;
    rec_graph(root);
    gE64Char.selPoolUsed = main_pool_available();

    // the font (its pointers made virtual)
    {
        const u8 **f = segmented_to_virtual((void *) e64_charfonts);
        sSelFont.bank = segmented_to_virtual((void *) f[0]);
        sSelFont.glyphs = segmented_to_virtual((void *) f[1]);
        sSelFont.map = segmented_to_virtual((void *) f[2]);
        sSelFont.cap = ((const u8 *) f)[12];
        hud_font_register(E64F_EXT2, &sSelFont);
    }
    // the animations: Mario's table, buffers of our own (one for the idle, one for the chosen one's)
    sIdleList = gMarioAnimsBuf;
    sActList = gMarioAnimsBuf;
    sIdleList.currentAddr = sActList.currentAddr = NULL;
    sIdleList.bufTarget = main_pool_alloc(0x4000, MEMORY_POOL_LEFT);
    sActList.bufTarget = main_pool_alloc(0x4000, MEMORY_POOL_LEFT);
    if (sHolder == NULL || root == NULL || root->children == NULL || sIdleList.bufTarget == NULL || sActList.bufTarget == NULL) {
        gE64Char.selPoolUsed = 0;
        return reg;
    }
    sIdleAnim = sel_load_anim(&sIdleList, MARIO_ANIM_IDLE_HEAD_CENTER);

    for (k = 0; k < E64_CHAR_COUNT; k++) {
        Vec3f pos = { sSpotX[k], STAGE_TOP, 0.0f }, scale = { 1.0f, 1.0f, 1.0f };
        Vec3s angle = { 0, 0, 0 };
        init_graph_node_generated(NULL, &sSelGen[k], (GraphNodeFunc) sel_char_node, k);
        // (the shared child: the scale node under mario_geo's shadow -- no shadow here, there is no floor to cast on)
        init_graph_node_object(NULL, &sSelObj[k], root->children, pos, angle, scale);
        sSelObj[k].areaIndex = 1;
        sSelObj[k].activeAreaIndex = 1;
        sel_set_anim(k, sIdleAnim, sIdleAnim->startFrame + k * 13);
        sStep[k] = 0.0f;
        geo_add_child(sHolder, &sSelGen[k].fnNode.node);
        geo_add_child(sHolder, &sSelObj[k].node);
    }
    sel_act(MARIO_ANIM_CREDITS_WAVING, 0);
    sCamPos[0] = sSpotX[gE64Char.cursor] * 0.25f, sCamPos[1] = 215.0f, sCamPos[2] = 820.0f;
    sCamFocus[0] = sSpotX[gE64Char.cursor] * 0.18f, sCamFocus[1] = 125.0f, sCamFocus[2] = 0.0f;
    gE64Char.selPoolUsed -= main_pool_available();
    return reg;
}

static void sel_move(s32 dir) {
    s32 old = gE64Char.cursor;

    gE64Char.cursor = (old + dir + E64_CHAR_COUNT) % E64_CHAR_COUNT;
    sel_set_anim(old, sIdleAnim, sIdleAnim->startFrame + old * 13);
    sel_act(MARIO_ANIM_CREDITS_WAVING, 0);
    sPop = 1.0f;
    play_sound(SOUND_MENU_CHANGE_SELECT, gGlobalSoundSource);
}

/* CALL_LOOP: 1 when the choice is made (A) or, from the pause menu, given up (B) */
s32 e64_char_select_update(UNUSED s16 arg, UNUSED s32 reg) {
    struct Controller *pad = gPlayer1Controller;
    s32 k, cur = gE64Char.cursor;

    gAreaUpdateCounter++;   // (the animations and the blinking run on it; the intro does not count it)
    gE64Char.selectFrames++;
    if (sHolder == NULL || sIdleAnim == NULL) {
        return 1;           // (nothing to show: on with the current character)
    }
    if (sExitTimer > 0) {
        return --sExitTimer == 0;
    }
    if (pad->buttonDown != 0 || pad->stickX < -20 || pad->stickX > 20) {
        sTouched = TRUE;
    }
    if (gE64Char.selectFrames > 12) {
        s32 dir = 0;
        if (pad->buttonPressed & (L_JPAD | L_CBUTTONS)) {
            dir = -1;
        } else if (pad->buttonPressed & (R_JPAD | R_CBUTTONS)) {
            dir = 1;
        } else if (pad->stickX < -40 || pad->stickX > 40) {
            if (!sStickHeld) {
                dir = pad->stickX < 0 ? -1 : 1;
            }
            sStickHeld = TRUE;
        } else if (pad->stickX > -20 && pad->stickX < 20) {
            sStickHeld = FALSE;
        }
        if (dir != 0) {
            sel_move(dir);
            cur = gE64Char.cursor;
        } else if ((pad->buttonPressed & (A_BUTTON | START_BUTTON))
                   || (!sTouched && !gE64Char.returning && gE64Char.selectFrames >= SELECT_IDLE_START)) {
            gE64Char.confirmed = TRUE;
            gE64Char.current = cur;     // (the voice below in its pitch)
            sel_act(MARIO_ANIM_CREDITS_PEACE_SIGN, 86);
            play_sound(SOUND_MENU_STAR_SOUND, gGlobalSoundSource);
            sConfirmFrame = gE64Char.selectFrames;
            sExitTimer = 46;
        } else if ((pad->buttonPressed & B_BUTTON) && gE64Char.returning) {
            gE64Char.cursor = gE64Char.current;
            play_sound(SOUND_MENU_CLICK_FILE_SELECT, gGlobalSoundSource);
            sExitTimer = 4;
        }
    }
    if (sConfirmFrame != 0 && gE64Char.selectFrames == sConfirmFrame + 4) {
        play_sound(SOUND_MARIO_HERE_WE_GO, gGlobalSoundSource);
    }
    // the chosen one waves on and on (the wave does not loop by itself: again after a breath)
    {
        struct AnimInfo *ai = &sSelObj[cur].animInfo;
        if (sActId == MARIO_ANIM_CREDITS_WAVING && ai->animFrame >= sActAnim->loopEnd - 1) {
            if (++sWaveHold > 20) {
                sWaveHold = 0;
                sel_act(MARIO_ANIM_CREDITS_WAVING, 0);
            }
        }
    }
    // the others idle, turned a little towards the chosen one; it steps forward
    for (k = 0; k < E64_CHAR_COUNT && !gE64Char.camHold; k++) {
        f32 dx = sCamPos[0] - sSelObj[k].pos[0], dz = sCamPos[2] - sSelObj[k].pos[2];
        s16 want = atan2s(dz, dx);
        if (k != cur) {
            want += k < cur ? 0x900 : -0x900;
        }
        if (k == cur && sActId == MARIO_ANIM_CREDITS_PEACE_SIGN) {
            gE64PeaceTurn = sel_peace_turn();
            sSelObj[k].angle[1] = want + gE64PeaceTurn;   // (at once: the pose itself snaps round with the sign)
        } else {
            sSelObj[k].angle[1] = approach_s16_symmetric(sSelObj[k].angle[1], want, 0x500);
        }
        sStep[k] += ((k == cur ? 46.0f : 0.0f) - sStep[k]) * 0.18f;
        sSelObj[k].pos[2] = sStep[k];
        if (k != cur && sSelObj[k].animInfo.curAnim == sIdleAnim
            && sSelObj[k].animInfo.animFrame >= sIdleAnim->loopEnd - 1) {
            sel_set_anim(k, sIdleAnim, sIdleAnim->startFrame);
        }
    }
    // the camera eases over to the chosen one (and a little closer)
    if (!gE64Char.camHold) {
        f32 tx = sSpotX[cur] * 0.25f, fx = sSpotX[cur] * 0.18f;
        sCamPos[0] += (tx - sCamPos[0]) * 0.12f;
        sCamFocus[0] += (fx - sCamFocus[0]) * 0.12f;
        sCamPos[2] += ((gE64Char.confirmed ? 700.0f : 820.0f) - sCamPos[2]) * 0.08f;
    }
    sPop *= 0.8f;
    return 0;
}

s32 e64_char_select_end(UNUSED s16 arg, s32 reg) {
    if (gE64Char.confirmed) {
        gE64Char.current = gE64Char.cursor;
        if (gE64Char.saved != gE64Char.current + 1) {
            e64_save_set_character(gE64Char.current + 1);
            gE64Char.saved = gE64Char.current + 1;
        }
    }
    gBodyStates[0] = sSavedBody;
    gE64Char.selecting = FALSE;
    gE64Char.loaded = -1;   // (the segment goes with the level: CLEAR_LEVEL)
    sHolder = NULL;
    sRecRoot = NULL;
    sRecCount = 0;
    hud_font_register(E64F_EXT2, NULL);
    return reg;
}

/* the camera node: where it is, where it looks (and a Camera for Mario's head node to read) */
Gfx *e64_char_sel_camera(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    struct GraphNodeCamera *cam = (struct GraphNodeCamera *) node;

    cam->config.camera = &sSelCam;
    if (callContext == GEO_CONTEXT_RENDER) {
        vec3f_copy(cam->pos, sCamPos);
        vec3f_copy(cam->focus, sCamFocus);
    }
    return NULL;
}

static u16 rgba16(s32 r, s32 g, s32 b) {
    return ((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | 1;
}

/* the backdrop: a deep blue curtain of light, brighter behind the stage */
Gfx *e64_char_sel_sky(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    static const u8 sTop[3] = { 8, 12, 40 }, sMid[3] = { 40, 70, 150 }, sLow[3] = { 18, 26, 70 };
    Gfx *dl, *g;
    s32 k;

    if (callContext != GEO_CONTEXT_RENDER) {
        return NULL;
    }
    dl = g = alloc_display_list(sizeof(Gfx) * (6 + 2 * 40));
    if (dl == NULL) {
        return NULL;
    }
    gDPPipeSync(g++);
    gDPSetCycleType(g++, G_CYC_FILL);
    gDPSetRenderMode(g++, G_RM_NOOP, G_RM_NOOP2);
    for (k = 0; k < 40; k++) {
        // top -> mid (60 %) -> low
        f32 t = k / 39.0f;
        const u8 *a = t < 0.6f ? sTop : sMid, *b = t < 0.6f ? sMid : sLow;
        f32 u = t < 0.6f ? t / 0.6f : (t - 0.6f) / 0.4f;
        u16 c = rgba16(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
        gDPSetFillColor(g++, (c << 16) | c);
        gDPFillRectangle(g++, 0, SCREEN_HEIGHT * k / 40, SCREEN_WIDTH - 1, SCREEN_HEIGHT * (k + 1) / 40 - 1);
    }
    gDPPipeSync(g++);
    gDPSetCycleType(g++, G_CYC_1CYCLE);
    gSPEndDisplayList(g++);
    node->flags = (node->flags & 0xFF) | (LAYER_FORCE << 8);
    return dl;
}

/* a glowing ring on the chosen one's spot (world units, under the camera) */
Gfx *e64_char_sel_spot(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    Gfx *dl, *g;
    Vtx *v;
    s32 i, n = 24;
    f32 cx, cz, pulse;

    if (callContext != GEO_CONTEXT_RENDER || sHolder == NULL) {
        return NULL;
    }
    node->flags = (node->flags & 0xFF) | (LAYER_TRANSPARENT << 8);
    v = alloc_display_list(sizeof(Vtx) * 2 * n);
    dl = g = alloc_display_list(sizeof(Gfx) * (8 + 2 * n));
    if (v == NULL || dl == NULL) {
        return NULL;
    }
    cx = sSpotX[gE64Char.cursor];
    cz = sStep[gE64Char.cursor];
    pulse = 0.5f + 0.5f * sins((s16) (gAreaUpdateCounter * 0x500));
    for (i = 0; i < n; i++) {
        s16 a = i * 0x10000 / n;
        f32 r0 = 70.0f + 6.0f * pulse, r1 = 96.0f + 10.0f * pulse;
        Vtx *p = &v[2 * i];
        make_vertex(p, 0, cx + sins(a) * r0, STAGE_TOP + 2, cz + coss(a) * r0, 0, 0, 255, 236, 120, 200);
        make_vertex(p, 1, cx + sins(a) * r1, STAGE_TOP + 2, cz + coss(a) * r1, 0, 0, 255, 200, 60, 0);
    }
    gDPPipeSync(g++);
    gSPClearGeometryMode(g++, G_LIGHTING | G_CULL_BACK);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    for (i = 0; i < n; i += 8) {
        // 8 segments a batch: 16 + 2 vertices
        s32 j, m = MIN(8, n - i);
        gSPVertex(g++, VIRTUAL_TO_PHYSICAL(&v[2 * i]), 2 * m, 0);
        gSPVertex(g++, VIRTUAL_TO_PHYSICAL(&v[2 * ((i + m) % n)]), 2, 2 * m);
        for (j = 0; j < m; j++) {
            gSP2Triangles(g++, 2 * j, 2 * j + 1, 2 * j + 3, 0, 2 * j, 2 * j + 3, 2 * j + 2, 0);
        }
    }
    gDPPipeSync(g++);
    gSPSetGeometryMode(g++, G_LIGHTING | G_CULL_BACK);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPEndDisplayList(g++);
    return dl;
}

/* the words (the HUD kit's font, in the game's own style): title, the chosen one's name between arrows, prompts */
Gfx *e64_char_sel_text(s32 callContext, UNUSED struct GraphNode *node, UNUSED void *context) {
    static const struct HudStyle sTitle = { 0xFFFFFFFF, 0xBFD8FFFF, 0x0A1440F0, 0x00000080, 0.6f, 0.9f, 0.6f, 0 };
    static const struct HudStyle sName = { 0xFFF6B0FF, 0xFFB428FF, 0x3A1400F0, 0x000000A0, 0.8f, 1.2f, 0.8f, 0 };
    const struct E64CharData *d;
    char name[16];
    f32 w, ny = 178.0f, nc = 22.0f, ax, wob;
    s32 i, cur = gE64Char.cursor;

    if (callContext != GEO_CONTEXT_RENDER || sHolder == NULL || sSelFont.bank == NULL) {
        return NULL;
    }
    d = char_data(cur);
    if (d != NULL) {
        for (i = 0; i < 12 && d->name[i] != '\0'; i++) {
            name[i] = d->name[i];
        }
        name[i] = '\0';
    } else {
        name[0] = 'M', name[1] = 'A', name[2] = 'R', name[3] = 'I', name[4] = 'O', name[5] = '\0';
    }
    create_dl_ortho_matrix();
    hud_begin();
    hud_box_begin(HB_SEL_TITLE);
    hud_text(E64F_EXT2, SCREEN_WIDTH / 2, 14.0f, 11.0f, HUD_CENTER, "CHOOSE YOUR CHARACTER", &sTitle);
    hud_box_end();
    hud_box_begin(HB_SEL_NAME);
    hud_xform(SCREEN_WIDTH / 2, ny + nc * 0.5f, 1.0f + 0.22f * sPop, 1.0f);
    w = hud_text(E64F_EXT2, SCREEN_WIDTH / 2, ny, nc, HUD_CENTER, name, &sName);
    hud_xform(0, 0, 1.0f, 1.0f);
    // the arrows, nudging outwards
    wob = 2.0f * sins((s16) (gAreaUpdateCounter * 0x700));
    for (i = -1; i <= 1; i += 2) {
        f32 cy = ny + nc * 0.5f, s = 7.0f;
        ax = SCREEN_WIDTH / 2 + i * (w * 0.5f + 16.0f + wob);
        hud_quad(ax + i * s * 1.25f, cy, ax - i * s * 0.55f, cy - s * 1.1f, ax - i * s * 0.55f, cy + s * 1.1f,
                 ax - i * s * 0.55f, cy + s * 1.1f, 0x2A1000E0, 0x2A1000E0, 0x2A1000E0, 0x2A1000E0);
        s = 5.2f;
        hud_quad(ax + i * s * 1.25f, cy, ax - i * s * 0.55f, cy - s * 1.1f, ax - i * s * 0.55f, cy + s * 1.1f,
                 ax - i * s * 0.55f, cy + s * 1.1f, 0xFFF2A0FF, 0xFFB428FF, 0xFFB428FF, 0xFFB428FF);
    }
    hud_box_end();
    hud_prompt_font(E64F_EXT2);
    hud_box_begin(HB_SEL_PROMPT);
    hud_prompt(SCREEN_WIDTH - 56.0f, 220.0f, 'A', "Play", 1.0f);
    hud_box_end();
    if (gE64Char.returning) {
        hud_box_begin(HB_SEL_PROMPT);
        hud_prompt(56.0f, 220.0f, 'B', "Back", 1.0f);
        hud_box_end();
    }
    hud_prompt_font(E64F_UI);
    hud_end();
    return NULL;
}

const GeoLayout e64_char_select_geo[] = {
    GEO_NODE_SCREEN_AREA(10, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2),
    GEO_OPEN_NODE(),
        GEO_ZBUFFER(0),
        GEO_OPEN_NODE(),
            GEO_NODE_ORTHO(100),
            GEO_OPEN_NODE(),
                GEO_BACKGROUND(0, e64_char_sel_sky),
            GEO_CLOSE_NODE(),
        GEO_CLOSE_NODE(),
        GEO_ZBUFFER(1),
        GEO_OPEN_NODE(),
            GEO_CAMERA_FRUSTUM(45, 100, 8000),
            GEO_OPEN_NODE(),
                GEO_CAMERA(0, 0, 215, 820, 0, 125, 0, e64_char_sel_camera),
                GEO_OPEN_NODE(),
                    GEO_DISPLAY_LIST(LAYER_OPAQUE, e64_char_stage_dl),
                    GEO_ASM(0, e64_char_sel_spot),
                    GEO_ASM(0, e64_char_sel_holder),
                GEO_CLOSE_NODE(),
            GEO_CLOSE_NODE(),
        GEO_CLOSE_NODE(),
        GEO_ZBUFFER(0),
        GEO_OPEN_NODE(),
            GEO_ASM(0, e64_char_sel_text),
        GEO_CLOSE_NODE(),
    GEO_CLOSE_NODE(),
    GEO_END(),
};

/* the level script: after the logo (levels/intro/script.c), and straight from the pause menu's CHARACTER */
const LevelScript e64_char_select_script[] = {
    INIT_LEVEL(),
    LOAD_MIO0(/*seg*/ 0x04, _group0_mio0SegmentRomStart, _group0_mio0SegmentRomEnd),
    LOAD_RAW (/*seg*/ 0x17, _group0_geoSegmentRomStart, _group0_geoSegmentRomEnd),
    LOAD_RAW (/*seg*/ E64_CHAR_SEGMENT, _e64charsSegmentRomStart, _e64charsSegmentRomEnd),
    ALLOC_LEVEL_POOL(),
    LOAD_MODEL_FROM_GEO(MODEL_MARIO, mario_geo),
    AREA(/*index*/ 1, e64_char_select_geo),
    END_AREA(),
    FREE_LEVEL_POOL(),
    CALL(/*arg*/ 0, /*func*/ e64_char_select_init),
    LOAD_AREA(/*area*/ 1),
    SET_MENU_MUSIC(/*seq*/ SEQ_MENU_FILE_SELECT),
    TRANSITION(/*transType*/ WARP_TRANSITION_FADE_FROM_COLOR, /*time*/ 16, /*color*/ 0x00, 0x00, 0x00),
    CALL_LOOP(/*arg*/ 0, /*func*/ e64_char_select_update),
    STOP_MUSIC(/*fadeOutTime*/ 0x00BE),
    TRANSITION(/*transType*/ WARP_TRANSITION_FADE_INTO_COLOR, /*time*/ 16, /*color*/ 0x00, 0x00, 0x00),
    SLEEP(/*frames*/ 16),
    CALL(/*arg*/ 0, /*func*/ e64_char_select_end),
    CMD2A(/*unk2*/ 1),
    CLEAR_LEVEL(),
    SLEEP(/*frames*/ 2),
    JUMP(e64_start_game),
};

/* levels/intro/script.c, first thing of the splash screen: 1 = straight to the select screen (the pause menu's
   CHARACTER), 0 = the logo first */
s32 e64_char_boot_check(UNUSED s16 arg, UNUSED s32 reg) {
    char_init();
    return gE64Char.returning ? 1 : 0;
}
