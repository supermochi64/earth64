/**
 * Earth 64 temple overlay: the rooms, props and actors (generated: base/tools/temple/build.mjs -> temple/t_*.inc.c),
 * the areas' geo layouts and the temple level's script. Five areas, one level (LEVEL_WF's slot):
 *   1 the lodge   2 the party   3 the surveillance wing   4 the stair   5 Moloch's pit
 * The ways on are warp nodes: 0xF3 (WARP_FLOOR: the altar's hole, the smashed dance floor) and 0x0C (the secret
 * wall's passage, the stair's arch); 0x0A is each area's arrival, 0x0B its arrival after a death (the level reloads,
 * level_update.c), WARP_NODE_SUCCESS (the tapes) goes back out to the island's door.
 */
#include <ultra64.h>
#include "sm64.h"
#include "behavior_data.h"
#include "geo_commands.h"
#include "level_commands.h"
#include "model_ids.h"
#include "seq_ids.h"
#include "segment_symbols.h"
#include "surface_terrains.h"
#include "game/level_update.h"
#include "game/camera.h"
#include "game/screen_transition.h"
#include "game/paintings.h"
#include "game/envfx_snow.h"
#include "game/level_geo.h"
#include "game/skybox.h"
#include "levels/scripts.h"
#include "actors/common0.h"
#include "actors/common1.h"
#include "make_const_nonconst.h"
#include "e64t.h"
#include "temple/t_layout.h"

#include "temple/t_lodge.inc.c"
#include "temple/t_party.inc.c"
#include "temple/t_wing.inc.c"
#include "temple/t_stair.inc.c"
#include "temple/t_pit.inc.c"
#include "temple/t_altar.inc.c"
#include "temple/t_panel.inc.c"
#include "temple/t_ball.inc.c"
#include "temple/t_beams.inc.c"
#include "temple/t_cctv.inc.c"
#include "temple/t_wall.inc.c"
#include "temple/t_wave.inc.c"
#include "temple/t_tapes.inc.c"
#include "temple/t_brazier.inc.c"
#include "temple/t_leaf.inc.c"
#include "temple/t_skelwall.inc.c"
#include "temple/t_skelwall_horns.inc.c"
#include "temple/t_skelwall_helm.inc.c"
#include "temple/t_gibbet.inc.c"
#include "temple/t_hanger.inc.c"
#include "temple/t_flesh.inc.c"
#include "temple/t_gib.inc.c"
#include "temple/t_ember.inc.c"
#include "temple/t_splat.inc.c"
#include "temple/t_wsplat.inc.c"
#include "temple/t_pool.inc.c"
#include "temple/t_msplat.inc.c"
#include "temple/t_spray.inc.c"
#include "temple/t_mspray.inc.c"
#include "temple/t_agent.inc.c"
#include "temple/t_guard.inc.c"
#include "temple/t_moloch.inc.c"
#include "temple/t_guest.inc.c"
#include "temple/t_sword.inc.c"
#include "temple/t_panelw.inc.c"

Gfx *e64t_geo_room(s32 callContext, struct GraphNode *node, UNUSED void *context);

/* an area's geo layout: a background colour, the camera, the room's lists (its layers fragment), the objects */
#define ROOM_GEO(name, bg, near, far, mode, layers)                                                            \
    const GeoLayout name[] = {                                                                              \
        GEO_NODE_SCREEN_AREA(10, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2, SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2), \
        GEO_OPEN_NODE(),                                                                                    \
            GEO_ZBUFFER(0),                                                                                 \
            GEO_OPEN_NODE(),                                                                                \
                GEO_NODE_ORTHO(100),                                                                        \
                GEO_OPEN_NODE(),                                                                            \
                    GEO_BACKGROUND_COLOR(bg),                                                               \
                GEO_CLOSE_NODE(),                                                                           \
            GEO_CLOSE_NODE(),                                                                               \
            GEO_ZBUFFER(1),                                                                                 \
            GEO_OPEN_NODE(),                                                                                \
                GEO_CAMERA_FRUSTUM_WITH_FUNC(45, near, far, geo_camera_fov),                                \
                GEO_OPEN_NODE(),                                                                            \
                    GEO_CAMERA(mode, 0, 2000, 6000, 0, 0, 0, geo_camera_main),                              \
                    GEO_OPEN_NODE(),                                                                        \
                        GEO_ASM(0, e64t_geo_room),                                                          \
                        GEO_BRANCH(1, layers),                                                              \
                        GEO_RENDER_OBJ(),                                                                   \
                        GEO_ASM(ENVFX_MODE_NONE, geo_envfx_main),                                           \
                    GEO_CLOSE_NODE(),                                                                       \
                GEO_CLOSE_NODE(),                                                                           \
            GEO_CLOSE_NODE(),                                                                               \
        GEO_CLOSE_NODE(),                                                                                   \
        GEO_END(),                                                                                          \
    }

ROOM_GEO(e64t_lodge_geo, 0x0001, 50, 8000, CAMERA_MODE_CLOSE, t_lodge_layers);
ROOM_GEO(e64t_party_geo, 0x0001, 50, 8000, CAMERA_MODE_CLOSE, t_party_layers);
ROOM_GEO(e64t_wing_geo, 0x0001, 50, 8000, CAMERA_MODE_CLOSE, t_wing_layers);
ROOM_GEO(e64t_stair_geo, 0x0001, 50, 9000, CAMERA_MODE_CLOSE, t_stair_layers);
ROOM_GEO(e64t_pit_geo, 0x2841, 50, 12000, CAMERA_MODE_FREE_ROAM, t_pit_layers);

/* where things stand (units). The rooms' anchors come from the models (t_layout.h); the rest is placed here. */
const struct TArea gTAreas[6] = {
    { 0, 0, 0, 0, 0 },
    { T_LODGE_ENTRY_X, T_LODGE_ENTRY_Y, T_LODGE_ENTRY_Z, T_LODGE_ENTRY_YAW, -250 },
    { T_PARTY_ENTRY_X, T_PARTY_ENTRY_Y, T_PARTY_ENTRY_Z, T_PARTY_ENTRY_YAW, -300 },
    { T_WING_ENTRY_X, T_WING_ENTRY_Y, T_WING_ENTRY_Z, T_WING_ENTRY_YAW, 0 },
    { T_STAIR_ENTRY_X, T_STAIR_ENTRY_Y, T_STAIR_ENTRY_Z, T_STAIR_ENTRY_YAW, 0 },
    { T_PIT_ENTRY_X, T_PIT_ENTRY_Y, T_PIT_ENTRY_Z, T_PIT_ENTRY_YAW, 0 },
};

#define YAW_DEG(v) ((s16) ((v) * 180 / 0x8000))   // (OBJECT's angles are degrees)
#define ARRIVE(area, bhvArrive, dy)                                                                               \
    OBJECT(MODEL_NONE, T_##area##_ENTRY_X, T_##area##_ENTRY_Y + (dy), T_##area##_ENTRY_Z, 0,                       \
           YAW_DEG(T_##area##_ENTRY_YAW), 0, BPARAM2(WARP_NODE_0A), bhvArrive),                                   \
    /* (0x0B, after a death: a falling death exit -- a life lost, the health refilled, as vanilla's. An airborne  \
       warp kept the dead Mario's 0xFF health: he died again on landing, for ever) */                              \
    OBJECT(MODEL_NONE, T_##area##_ENTRY_X, T_##area##_ENTRY_Y + 200, T_##area##_ENTRY_Z, 0,                        \
           YAW_DEG(T_##area##_ENTRY_YAW), 0, BPARAM2(WARP_NODE_0B), bhvDeathWarp)
#define NODES(areaIdx)                                                                                            \
    WARP_NODE(WARP_NODE_0A, LEVEL_WF, areaIdx, WARP_NODE_0A, WARP_NO_CHECKPOINT),                                 \
    WARP_NODE(WARP_NODE_0B, LEVEL_WF, areaIdx, WARP_NODE_0B, WARP_NO_CHECKPOINT),                                 \
    WARP_NODE(WARP_NODE_DEATH, LEVEL_WF, areaIdx, WARP_NODE_0B, WARP_NO_CHECKPOINT),                              \
    WARP_NODE(WARP_NODE_SUCCESS, LEVEL_BOB, 1, E64_TEMPLE_NODE_BACK, WARP_NO_CHECKPOINT),                         \
    /* (tests: 0x21-0x25 straight to an area's arrival, e64t_main.c's manager) */                                 \
    WARP_NODE(0x21, LEVEL_WF, 1, WARP_NODE_0A, WARP_NO_CHECKPOINT), WARP_NODE(0x22, LEVEL_WF, 2, WARP_NODE_0A, WARP_NO_CHECKPOINT), \
    WARP_NODE(0x23, LEVEL_WF, 3, WARP_NODE_0A, WARP_NO_CHECKPOINT), WARP_NODE(0x24, LEVEL_WF, 4, WARP_NODE_0A, WARP_NO_CHECKPOINT), \
    WARP_NODE(0x25, LEVEL_WF, 5, WARP_NODE_0A, WARP_NO_CHECKPOINT)

const LevelScript e64t_script[] = {
    LOAD_MIO0(/*seg*/ 0x0B, _effect_mio0SegmentRomStart, _effect_mio0SegmentRomEnd),
    LOAD_MIO0(/*seg*/ 0x08, _common0_mio0SegmentRomStart, _common0_mio0SegmentRomEnd),
    LOAD_RAW(/*seg*/ 0x0F, _common0_geoSegmentRomStart, _common0_geoSegmentRomEnd),
    ALLOC_LEVEL_POOL(),
    MARIO(/*model*/ MODEL_MARIO, /*bhvParam*/ BPARAM4(0x01), /*bhv*/ bhvMario),
    JUMP_LINK(script_func_global_1),
    LOAD_MODEL_FROM_GEO(MODEL_T_ALTAR, t_altar_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_PANEL, t_panel_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_BALL, t_ball_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_BEAMS, t_beams_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_CCTV, t_cctv_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_WALL, t_wall_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_AGENT, t_agent_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_GUARD, t_guard_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_MOLOCH, t_moloch_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_WAVE, t_wave_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_TAPES, t_tapes_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_BRAZIER, t_brazier_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_LEAF, t_leaf_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SKEL0, t_skelwall_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SKEL1, t_skelwall_horns_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SKEL2, t_skelwall_helm_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_GIBBET, t_gibbet_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_HANGER, t_hanger_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_FLESH, t_flesh_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_GIB, t_gib_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_EMBER, t_ember_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SPLAT, t_splat_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_WSPLAT, t_wsplat_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_POOL, t_pool_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_MSPLAT, t_msplat_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SPRAY, t_spray_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_MSPRAY, t_mspray_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_GUEST, t_guest_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_SWORD, t_sword_geo),
    LOAD_MODEL_FROM_GEO(MODEL_T_PANELW, t_panelw_geo),

    // 1: the lodge -- push the altar east, drop into the hole under it
    AREA(/*index*/ 1, e64t_lodge_geo),
        ARRIVE(LODGE, bhvInstantActiveWarp, 0),
        OBJECT(MODEL_NONE, 0, 0, 0, 0, 0, 0, BPARAM1(T_AREA_LODGE), bhvE64tManager),
        OBJECT(MODEL_T_ALTAR, T_LODGE_ALTAR_X, T_LODGE_ALTAR_Y, T_LODGE_ALTAR_Z, 0, 0, 0, 0, bhvE64tAltar),
        OBJECT(MODEL_T_LEAF, T_LODGE_DOOR_X, T_LODGE_DOOR_Y, T_LODGE_DOOR_Z - 110, 0, 0, 0, BPARAM1(0), bhvE64tLeaf),
        OBJECT(MODEL_T_LEAF, T_LODGE_DOOR_X, T_LODGE_DOOR_Y, T_LODGE_DOOR_Z + 110, 0, 180, 0, BPARAM1(1), bhvE64tLeaf),
        NODES(1),
        WARP_NODE(WARP_NODE_WARP_FLOOR, LEVEL_WF, 2, WARP_NODE_0A, WARP_NO_CHECKPOINT),
        TERRAIN(t_lodge_col),
        SET_BACKGROUND_MUSIC(/*settingsPreset*/ 0x0000, /*seq*/ SEQ_E64_LODGE),   // tools/music/lodge.mjs
        TERRAIN_TYPE(TERRAIN_STONE),
    END_AREA(),

    // 2: the party -- the masquerade: the masked couples, the blade in the floor, the duel and the host (e64t_party.c);
    // won, the dance floor cracks: ground-pound the panel, fall through. (The guests are placed by e64t_party.c.)
    AREA(/*index*/ 2, e64t_party_geo),
        ARRIVE(PARTY, bhvAirborneWarp, 0),
        OBJECT(MODEL_NONE, 0, 0, 0, 0, 0, 0, BPARAM1(T_AREA_PARTY), bhvE64tManager),
        OBJECT(MODEL_T_PANELW, T_PARTY_PANEL_X, T_PARTY_PANEL_Y, T_PARTY_PANEL_Z, 0, 0, 0, 0, bhvE64tPanel),
        OBJECT(MODEL_T_SWORD, T_PARTY_PANEL_X, T_PARTY_PANEL_Y, T_PARTY_PANEL_Z, 0, 20, 0, 0, bhvE64tSword),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(0), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(1), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(2), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(3), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(4), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(5), bhvE64tGuest),
        OBJECT(MODEL_T_GUEST, 0, 0, 0, 0, 0, 0, BPARAM1(6), bhvE64tGuest),
        OBJECT(MODEL_T_BALL, T_PARTY_BALL_X, T_PARTY_BALL_Y, T_PARTY_BALL_Z, 0, 0, 0, BPARAM1(2), bhvE64tSpin),
        OBJECT(MODEL_T_BEAMS, T_PARTY_BALL_X, T_PARTY_BALL_Y + 250, T_PARTY_BALL_Z, 0, 0, 0, BPARAM1(1), bhvE64tSpin),
        NODES(2),
        WARP_NODE(WARP_NODE_WARP_FLOOR, LEVEL_WF, 3, WARP_NODE_0A, WARP_NO_CHECKPOINT),
        TERRAIN(t_party_col),
        SET_BACKGROUND_MUSIC(/*settingsPreset*/ 0x0000, /*seq*/ SEQ_E64_PARTY),   // tools/music/party.mjs: the club's, from the first frame (stopped on the host's line, e64t_party.c)
        TERRAIN_TYPE(TERRAIN_STONE),
    END_AREA(),

    // 3: the surveillance wing -- the agents and the guards, then the hollow bookcase at the corridor's end
    AREA(/*index*/ 3, e64t_wing_geo),
        ARRIVE(WING, bhvAirborneWarp, 0),
        OBJECT(MODEL_NONE, 0, 0, 0, 0, 0, 0, BPARAM1(T_AREA_WING), bhvE64tManager),
        OBJECT(MODEL_T_WALL, T_WING_WALL_X, T_WING_WALL_Y, T_WING_WALL_Z, 0, YAW_DEG(T_WING_WALL_YAW), 0, BPARAM2(0x0C), bhvE64tWall),
        OBJECT(MODEL_T_AGENT, T_WING_FOE1_X, T_WING_FOE1_Y, T_WING_FOE1_Z, 0, YAW_DEG(T_WING_FOE1_YAW), 0, BPARAM1(0), bhvE64tFoe),
        OBJECT(MODEL_T_GUARD, T_WING_FOE2_X, T_WING_FOE2_Y, T_WING_FOE2_Z, 0, YAW_DEG(T_WING_FOE2_YAW), 0, BPARAM1(1), bhvE64tFoe),
        OBJECT(MODEL_T_AGENT, T_WING_FOE3_X, T_WING_FOE3_Y, T_WING_FOE3_Z, 0, YAW_DEG(T_WING_FOE3_YAW), 0, BPARAM1(0), bhvE64tFoe),
        OBJECT(MODEL_T_GUARD, T_WING_FOE4_X, T_WING_FOE4_Y, T_WING_FOE4_Z, 0, YAW_DEG(T_WING_FOE4_YAW), 0, BPARAM1(1), bhvE64tFoe),
        OBJECT(MODEL_T_AGENT, T_WING_FOE5_X, T_WING_FOE5_Y, T_WING_FOE5_Z, 0, YAW_DEG(T_WING_FOE5_YAW), 0, BPARAM1(0), bhvE64tFoe),
        OBJECT(MODEL_T_GUARD, T_WING_FOE6_X, T_WING_FOE6_Y, T_WING_FOE6_Z, 0, YAW_DEG(T_WING_FOE6_YAW), 0, BPARAM1(1), bhvE64tFoe),
        OBJECT(MODEL_T_CCTV, T_WING_CAM1_X, T_WING_CAM1_Y, T_WING_CAM1_Z, 0, YAW_DEG(T_WING_CAM1_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM2_X, T_WING_CAM2_Y, T_WING_CAM2_Z, 0, YAW_DEG(T_WING_CAM2_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM3_X, T_WING_CAM3_Y, T_WING_CAM3_Z, 0, YAW_DEG(T_WING_CAM3_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM4_X, T_WING_CAM4_Y, T_WING_CAM4_Z, 0, YAW_DEG(T_WING_CAM4_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM5_X, T_WING_CAM5_Y, T_WING_CAM5_Z, 0, YAW_DEG(T_WING_CAM5_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM6_X, T_WING_CAM6_Y, T_WING_CAM6_Z, 0, YAW_DEG(T_WING_CAM6_YAW), 0, 0, bhvE64tCctv),
        OBJECT(MODEL_T_CCTV, T_WING_CAM7_X, T_WING_CAM7_Y, T_WING_CAM7_Z, 0, YAW_DEG(T_WING_CAM7_YAW), 0, 0, bhvE64tCctv),
        NODES(3),
        WARP_NODE(0x0C, LEVEL_WF, 4, WARP_NODE_0A, WARP_NO_CHECKPOINT),
        TERRAIN(t_wing_col),
        SET_BACKGROUND_MUSIC(/*settingsPreset*/ 0x0000, /*seq*/ SEQ_E64_WING),    // tools/music/wing.mjs
        TERRAIN_TYPE(TERRAIN_STONE),
    END_AREA(),

    // 4: the stair -- down and down, to the red arch
    AREA(/*index*/ 4, e64t_stair_geo),
        ARRIVE(STAIR, bhvInstantActiveWarp, 0),
        OBJECT(MODEL_NONE, 0, 0, 0, 0, 0, 0, BPARAM1(T_AREA_STAIR), bhvE64tManager),
        OBJECT(MODEL_NONE, T_STAIR_ARCH_X, T_STAIR_ARCH_Y, T_STAIR_ARCH_Z, 0, 0, 0, BPARAM2(0x0C), bhvE64tArch),
        NODES(4),
        WARP_NODE(0x0C, LEVEL_WF, 5, WARP_NODE_0A, WARP_NO_CHECKPOINT),
        TERRAIN(t_stair_col),
        SET_BACKGROUND_MUSIC(/*settingsPreset*/ 0x0000, /*seq*/ SEQ_E64_STAIR),   // tools/music/stair.mjs
        TERRAIN_TYPE(TERRAIN_STONE),
    END_AREA(),

    // 5: Moloch's pit -- the idol wakes; the tapes
    AREA(/*index*/ 5, e64t_pit_geo),
        ARRIVE(PIT, bhvInstantActiveWarp, 0),
        OBJECT(MODEL_NONE, 0, 0, 0, 0, 0, 0, BPARAM1(T_AREA_PIT), bhvE64tManager),
        OBJECT(MODEL_T_MOLOCH, T_PIT_BOSS_X, T_PIT_BOSS_Y, T_PIT_BOSS_Z, 0, YAW_DEG(T_PIT_BOSS_YAW), 0, 0, bhvE64tBoss),
        OBJECT(MODEL_T_BRAZIER, T_PIT_BRAZIER1_X, T_PIT_BRAZIER1_Y, T_PIT_BRAZIER1_Z, 0, 0, 0, 0, bhvE64tBrazier),
        OBJECT(MODEL_T_BRAZIER, T_PIT_BRAZIER2_X, T_PIT_BRAZIER2_Y, T_PIT_BRAZIER2_Z, 0, 0, 0, 0, bhvE64tBrazier),
        OBJECT(MODEL_T_BRAZIER, T_PIT_BRAZIER3_X, T_PIT_BRAZIER3_Y, T_PIT_BRAZIER3_Z, 0, 0, 0, 0, bhvE64tBrazier),
        OBJECT(MODEL_T_BRAZIER, T_PIT_BRAZIER4_X, T_PIT_BRAZIER4_Y, T_PIT_BRAZIER4_Z, 0, 0, 0, 0, bhvE64tBrazier),
        // the demon lair (e64t_gore.c, gore.mjs): skeletons shackled to the wall, the flesh mounds, cages and the hung
        OBJECT(MODEL_T_SKEL0, T_PIT_SKEL1_X, T_PIT_SKEL1_Y, T_PIT_SKEL1_Z, 0, YAW_DEG(T_PIT_SKEL1_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_SKEL2, T_PIT_SKEL2_X, T_PIT_SKEL2_Y, T_PIT_SKEL2_Z, 0, YAW_DEG(T_PIT_SKEL2_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_SKEL1, T_PIT_SKEL3_X, T_PIT_SKEL3_Y, T_PIT_SKEL3_Z, 0, YAW_DEG(T_PIT_SKEL3_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_SKEL0, T_PIT_SKEL4_X, T_PIT_SKEL4_Y, T_PIT_SKEL4_Z, 0, YAW_DEG(T_PIT_SKEL4_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_SKEL2, T_PIT_SKEL5_X, T_PIT_SKEL5_Y, T_PIT_SKEL5_Z, 0, YAW_DEG(T_PIT_SKEL5_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_SKEL1, T_PIT_SKEL6_X, T_PIT_SKEL6_Y, T_PIT_SKEL6_Z, 0, YAW_DEG(T_PIT_SKEL6_YAW), 0, BPARAM1(0) | BPARAM2(17), bhvE64tSway),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH1_X, T_PIT_FLESH1_Y, T_PIT_FLESH1_Z, 0, YAW_DEG(T_PIT_FLESH1_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH2_X, T_PIT_FLESH2_Y, T_PIT_FLESH2_Z, 0, YAW_DEG(T_PIT_FLESH2_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH3_X, T_PIT_FLESH3_Y, T_PIT_FLESH3_Z, 0, YAW_DEG(T_PIT_FLESH3_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH4_X, T_PIT_FLESH4_Y, T_PIT_FLESH4_Z, 0, YAW_DEG(T_PIT_FLESH4_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH5_X, T_PIT_FLESH5_Y, T_PIT_FLESH5_Z, 0, YAW_DEG(T_PIT_FLESH5_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_FLESH, T_PIT_FLESH6_X, T_PIT_FLESH6_Y, T_PIT_FLESH6_Z, 0, YAW_DEG(T_PIT_FLESH6_YAW), 0, BPARAM2(17), bhvE64tFlesh),
        OBJECT(MODEL_T_GIBBET, T_PIT_HANG1_X, T_PIT_HANG1_Y, T_PIT_HANG1_Z, 0, YAW_DEG(T_PIT_HANG1_YAW), 0, BPARAM1(3) | BPARAM2(15), bhvE64tSway),
        OBJECT(MODEL_T_HANGER, T_PIT_HANG2_X, T_PIT_HANG2_Y, T_PIT_HANG2_Z, 0, YAW_DEG(T_PIT_HANG2_YAW), 0, BPARAM1(4) | BPARAM2(15), bhvE64tSway),
        OBJECT(MODEL_T_HANGER, T_PIT_HANG3_X, T_PIT_HANG3_Y, T_PIT_HANG3_Z, 0, YAW_DEG(T_PIT_HANG3_YAW), 0, BPARAM1(4) | BPARAM2(15), bhvE64tSway),
        OBJECT(MODEL_T_GIBBET, T_PIT_HANG4_X, T_PIT_HANG4_Y, T_PIT_HANG4_Z, 0, YAW_DEG(T_PIT_HANG4_YAW), 0, BPARAM1(3) | BPARAM2(15), bhvE64tSway),
        NODES(5),
        TERRAIN(t_pit_col),
        SET_BACKGROUND_MUSIC(/*settingsPreset*/ 0x0000, /*seq*/ SEQ_E64_STAIR),   // (the stair's music goes on; the fight has its own: e64t_boss.c)
        TERRAIN_TYPE(TERRAIN_STONE),
    END_AREA(),

    FREE_LEVEL_POOL(),
    MARIO_POS(/*area*/ 1, /*yaw*/ 90, /*pos*/ T_LODGE_ENTRY_X, T_LODGE_ENTRY_Y, T_LODGE_ENTRY_Z),
    CALL(/*arg*/ 0, /*func*/ e64_temple_ready),
    JUMP(e64_temple_tail),
};

/* the tapes stand in for the star (Mario's star dance holds them up): the level's model, swapped in at its init */
struct GraphNode *e64t_tapes_node(void) {
    return gLoadedGraphNodes[MODEL_T_TAPES];
}
