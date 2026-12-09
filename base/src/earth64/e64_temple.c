/**
 * Earth 64: the temple under the Little St. James landmark -- the resident part (engine segment, sm64.ld.patch).
 * docs/knowledge/landmarks/lsj_temple_easter_egg.md (the design), docs/knowledge/engineering/temple.md (how).
 *
 *   - the door on the island: a map whose blob has an E64_OBJ_TEMPLE_DOOR loads the segment "e64door" (the sliding
 *     leaves and their code: e64door_code.c) and spawns bhvE64TempleDoor in the landmark's arch: Mario walking in
 *     through it warps (node 0x0D) to the temple level, LEVEL_WF's slot (levels/wf/script.c jumps here). A map
 *     without it pays nothing
 *   - the temple level's entry: it unpacks the overlay (e64t_*.c: the rooms, objects, boss) into the main pool's
 *     top at E64_TEMPLE_OVL and jumps to its script; the tail clears the hooks before the level goes
 *   - the hooks the game's code calls (camera.c, hud.c, mario.c) and the weapons' hit functions: no-ops unless the
 *     overlay is in and filled gE64TempleHooks
 */
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "geo_commands.h"
#include "level_commands.h"
#include "model_ids.h"
#include "engine/math_util.h"
#include "engine/graph_node.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/decompress.h"
#include "game/level_update.h"
#include "game/mario.h"
#include "game/memory.h"
#include "game/object_helpers.h"
#include "game/spawn_sound.h"
#include "engine/behavior_script.h"
#include "game/object_list_processor.h"
#include "audio/external.h"
#include "levels/scripts.h"
#include "e64.h"
#include "e64_chars.h"
#include "e64_hud.h"
#define o gCurrentObject
#define E64_ALIGN16(v) (((v) + 0xF) & ~0xF)
void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
#include "e64_temple.h"
#include "e64_door.h"

extern u8 _e64templeSegmentRomStart[], _e64templeSegmentRomEnd[];
struct MainPoolBlock;
extern struct MainPoolBlock *sPoolListHeadL, *sPoolListHeadR;   // (memory.c)

struct E64TempleState gE64Temple;
struct E64TempleHooks gE64TempleHooks;

#define E64T_MAGIC 0x45363454   // "E64T": base/build.sh packed the overlay (then: comp size, raw size, 0, MIO0)

/* ------------------------------------------------------------------------------------ the hooks */

s32 e64_temple_active(void) {
    return gE64Temple.on && gCurrLevelNum == E64_LEVEL_TEMPLE;
}

static s32 door_camera(struct Camera *c);
static void door_walk(struct MarioState *m);

s32 e64_temple_camera(struct Camera *c) {
    if (!e64_temple_active()) {
        return door_camera(c);   // (the island's door: going in, coming out)
    }
    return gE64TempleHooks.camera != NULL && gE64TempleHooks.camera(c);
}

/* (camera.c, while a cutscene runs) the star dance with the tapes: the overlay's close framing */
s32 e64_temple_dance_camera(struct Camera *c) {
    return e64_temple_active() && gE64TempleHooks.dance != NULL && gE64TempleHooks.dance(c);
}

void e64_temple_hud(void) {
    if (e64_temple_active() && gE64TempleHooks.hud != NULL) {
        gE64TempleHooks.hud();
    }
}

void e64_temple_before_mario_step(struct MarioState *m) {
    if (!e64_temple_active()) {
        door_walk(m);
    } else if (gE64TempleHooks.marioBefore != NULL) {
        gE64TempleHooks.marioBefore(m);
    }
}

/* the weapons (katana, shotgun) and Mario's own blows: the temple's enemies and the boss take them. kind: E64_HIT_*.
   The return: how many were hit (0 none). Outside the temple: 0 (the map's own people: e64_life_hit_*). */
s32 e64_temple_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind) {
    if (!e64_temple_active() || gE64TempleHooks.hitSphere == NULL) {
        return 0;
    }
    return gE64TempleHooks.hitSphere(x, y, z, r, dirYaw, kind);
}

s32 e64_temple_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut) {
    if (!e64_temple_active() || gE64TempleHooks.hitRay == NULL) {
        return 0;
    }
    return gE64TempleHooks.hitRay(ox, oy, oz, dx, dy, dz, range, width, kind, hitOut);
}

s32 e64_temple_owns(struct Object *obj) {
    if (!e64_temple_active() || gE64TempleHooks.owns == NULL) {
        return 0;
    }
    return gE64TempleHooks.owns(obj);
}

/* ------------------------------------------------------------------------------------ the overlay */

static u32 sHead[4] __attribute__((aligned(16)));

/* CALL right after INIT_LEVEL: the overlay unpacked to E64_TEMPLE_OVL (the pool's right side from there to its top
   is the overlay's: CLEAR_LEVEL's pop gives it back) -> 1, or 0 (no room: the entry script goes back out) */
s32 e64_temple_load(UNUSED s16 arg, UNUSED s32 reg) {
    u8 *rom = _e64templeSegmentRomStart;
    u8 *dest = (u8 *) E64_TEMPLE_OVL;
    u8 *top = (u8 *) sPoolListHeadR;
    u32 raw, comp, t0 = osGetCount();
    s32 packed;
    u8 *got;

    bzero(&gE64TempleHooks, sizeof(gE64TempleHooks));
    gE64Temple.on = FALSE;
    gE64Temple.loadOk = -1;
    dma_read((u8 *) sHead, rom, rom + 16);
    packed = sHead[0] == E64T_MAGIC;
    raw = packed ? sHead[2] : (u32) (_e64templeSegmentRomEnd - rom);
    comp = packed ? sHead[1] : 0;
    if (top < dest + E64_ALIGN16(raw) || (u8 *) sPoolListHeadL + 16 > dest) {
        return 0;
    }
    got = main_pool_alloc(top - dest, MEMORY_POOL_RIGHT);
    if (got != dest) {
        if (got != NULL) {
            main_pool_free(got);
        }
        return 0;
    }
    if (packed) {
        u8 *tmp = main_pool_alloc(E64_ALIGN16(comp) + 16, MEMORY_POOL_LEFT);
        if (tmp == NULL) {
            main_pool_free(dest);
            return 0;
        }
        dma_read(tmp, rom + 16, rom + 16 + E64_ALIGN16(comp));
        decompress(tmp, dest);
        main_pool_free(tmp);
    } else {
        dma_read(dest, rom, rom + E64_ALIGN16(raw));
    }
    osWritebackDCacheAll();
    osInvalICache(dest, raw);
    osInvalDCache(dest, raw);
    gE64Temple.loadOk = 1;
    gE64Temple.ovlBytes = raw;
    gE64Temple.loadTicks = osGetCount() - t0;
    gE64Temple.timesEntered++;
    return 1;
}

/* (the entry script, when the overlay could not come in) straight back out at the door */
static s32 e64_temple_fail(UNUSED s16 arg, UNUSED s32 reg) {
    gE64Door.out = TRUE;
    sWarpDest.type = 1;     // WARP_TYPE_CHANGE_LEVEL (level_update.c)
    sWarpDest.levelNum = LEVEL_BOB;
    sWarpDest.areaIdx = 1;
    sWarpDest.nodeId = E64_TEMPLE_NODE_BACK;
    sWarpDest.arg = 0;
    return LEVEL_BOB;
}

static struct GraphNode *sStarModel;

/* (the overlay's script, after FREE_LEVEL_POOL) the map's state lets go, who plays gets Mario's graph; the overlay
   fills the hooks itself (its manager objects) */
s32 e64_temple_ready(UNUSED s16 arg, s32 reg) {
    gE64Door.walk = 0;
    gE64Door.cam = 0;
    e64_level_detach();
    e64_char_level_load();
    gE64Temple.on = TRUE;
    return reg;
}

/* (the tail, after the level's loop: reg is where the game goes next) the hooks out before the overlay goes */
s32 e64_temple_unload(UNUSED s16 arg, s32 reg) {
    hud_font_register(E64F_EXT0, NULL);   // (the overlay's fonts go with it; the plane's level init takes the slots back)
    hud_font_register(E64F_EXT1, NULL);
    bzero(&gE64TempleHooks, sizeof(gE64TempleHooks));
    gE64Temple.on = FALSE;
    if (gE64Temple.cine == 2 && gE64HudForce == 2) {
        gE64HudForce = 0;     // (the counters hidden by a cinematic: e64t_main.c t_letterbox)
    }
    gE64Temple.cine = 0;
    gE64Door.out = sWarpDest.nodeId == E64_TEMPLE_NODE_BACK;   // (out through the island's door: e64_door_init)
    if (sStarModel != NULL) {
        gLoadedGraphNodes[MODEL_STAR] = sStarModel;   // (the tapes stood in for the star: e64t_main.c)
        sStarModel = NULL;
    }
    return reg;
}

/* (the overlay) the star's model swapped for the tapes while the temple runs; the tail puts it back */
void e64_temple_swap_star(struct GraphNode *tapes) {
    if (sStarModel == NULL) {
        sStarModel = gLoadedGraphNodes[MODEL_STAR];
    }
    gLoadedGraphNodes[MODEL_STAR] = tapes;
}

const LevelScript e64_temple_tail[] = {
    CALL(/*arg*/ 0, /*func*/ lvl_init_or_update),
    CALL_LOOP(/*arg*/ 1, /*func*/ lvl_init_or_update),
    CALL(/*arg*/ 0, /*func*/ e64_temple_unload),
    CLEAR_LEVEL(),
    SLEEP_BEFORE_EXIT(/*frames*/ 1),
    EXIT(),
};

const LevelScript e64_temple_entry[] = {
    INIT_LEVEL(),
    CALL(/*arg*/ 0, /*func*/ e64_temple_load),
    JUMP_IF(/*op*/ OP_EQ, /*arg*/ 1, e64t_script),
    CALL(/*arg*/ 0, /*func*/ e64_temple_fail),
    CLEAR_LEVEL(),
    SLEEP_BEFORE_EXIT(/*frames*/ 1),
    EXIT(),
};

/* ------------------------------------------------------------------------------------ the door on the island */

// Two bronze leaves in the landmark's arch that slide apart as Mario comes up; he walks in through them, and back out
// of the dark, and they slide shut behind him (docs/knowledge/engineering/temple.md "The island door"). Their model
// and their logic are the segment "e64door" (e64door_code.c, e64door_data.c: base/tools/temple/door.mjs), loaded only
// by a map with the door. Resident here: its state, the load, the leaves' geo and the calls into the segment.
extern u8 _e64doorSegmentRomStart[], _e64doorSegmentRomEnd[];
extern Gfx t_door_l_dl_1[], t_door_r_dl_1[];
struct E64Door gE64Door;

// (a function of the segment where the pool put it: its link address is 0x0C000000 + its offset)
#define DOOR_FN(f) ((__typeof__(&(f))) (gE64Door.buf + ((u32) &(f) - 0x0C000000)))

/* (e64_load_blob, before ALLOC_LEVEL_POOL, every map) a map with the door: its segment from the ROM */
void e64_temple_door_prepare(s32 door) {
    u32 size = E64_ALIGN16(_e64doorSegmentRomEnd - _e64doorSegmentRomStart);
    u8 *buf = door ? main_pool_alloc(size, MEMORY_POOL_LEFT) : NULL;

    gE64Door.buf = buf;
    gE64Door.walk = 0;
    gE64Door.cam = 0;
    if (buf != NULL) {
        dma_read(buf, _e64doorSegmentRomStart, _e64doorSegmentRomStart + size);
        osInvalICache(buf, size);   // (code: another map's may have been here)
        set_segment_base_addr(E64_DOOR_SEG, buf);
    }
}

/* (the leaves' geo) the next node's translation: the leaf slid aside by doorOpen */
Gfx *e64_temple_geo_leaf(s32 ctx, struct GraphNode *node, UNUSED void *mtx) {
    if (ctx == GEO_CONTEXT_RENDER) {
        s16 d = (s16) (gE64Temple.doorOpen * E64_DOOR_TRAVEL);
        ((struct GraphNodeTranslation *) node->next)->translation[0] = ((struct GraphNodeGenerated *) node)->parameter ? d : -d;
    }
    return NULL;
}

const GeoLayout e64_temple_door_geo[] = {
    GEO_CULLING_RADIUS(800),
    GEO_OPEN_NODE(),
        GEO_ASM(0, e64_temple_geo_leaf),
        GEO_TRANSLATE_NODE_WITH_DL(LAYER_OPAQUE, 0, 0, 0, t_door_l_dl_1),
        GEO_ASM(1, e64_temple_geo_leaf),
        GEO_TRANSLATE_NODE_WITH_DL(LAYER_OPAQUE, 0, 0, 0, t_door_r_dl_1),
    GEO_CLOSE_NODE(),
    GEO_END(),
};

void bhv_e64_temple_door_init(void) {
    if (gE64Door.buf == NULL) {
        o->header.gfx.sharedChild = NULL;   // (no room for the segment: no leaves, the doorway warps: the loop)
        o->oBhvParams = E64_TEMPLE_NODE_DOOR << 16;
        return;
    }
    DOOR_FN(e64_door_init)();
}

void bhv_e64_temple_door_loop(void) {
    if (gE64Door.buf != NULL) {
        DOOR_FN(e64_door_loop)();
    } else if (gMarioObject != NULL && dist_between_objects(o, gMarioObject) < 160.0f && sCurrPlayMode == 0) {
        level_trigger_warp(gMarioState, WARP_OP_WARP_DOOR);
    }
}

static s32 door_camera(struct Camera *c) {
    return gE64Door.buf != NULL && gE64Door.cam > 0 && DOOR_FN(e64_door_camera)(c);
}

static void door_walk(struct MarioState *m) {
    if (gE64Door.buf != NULL && gE64Door.walk) {
        DOOR_FN(e64_door_walk)(m);
    }
}
