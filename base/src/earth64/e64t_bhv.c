/* Earth 64 temple overlay: the behavior scripts (their functions: e64t_main.c, e64t_props.c, e64t_foes.c,
   e64t_boss.c). The macros are behavior_data.c's (e64t_bhvmacros.h). */
#define OBJECT_FIELDS_INDEX_DIRECTLY
#include <ultra64.h>
#include "sm64.h"
#include "object_constants.h"
#include "game/object_list_processor.h"
#include "game/interaction.h"
#include "game/behavior_actions.h"
#include "game/object_helpers.h"
#include "engine/surface_load.h"
#include "e64t_bhvmacros.h"
#include "e64t.h"

extern const Collision t_altar_col[], t_panel_col[], t_wall_col[], t_brazier_col[], t_leaf_col[];

// one per area: the area's logic, the hooks (e64t_main.c)
const BehaviorScript bhvE64tManager[] = {
    BEGIN(OBJ_LIST_SPAWNER),
    CALL_NATIVE(bhv_e64t_manager_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_manager_loop),
    END_LOOP(),
};

// the lodge's altar: Mario pushes it east, the hole opens
const BehaviorScript bhvE64tAltar[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    LOAD_COLLISION_DATA(t_altar_col),
    SET_FLOAT(oCollisionDistance, 1500),
    SET_FLOAT(oDrawingDistance, 9000),
    SET_HOME(),
    CALL_NATIVE(bhv_e64t_altar_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_altar_loop),
        CALL_NATIVE(load_object_collision_model),
    END_LOOP(),
};

// the party's cracked panel: a ground pound smashes it
const BehaviorScript bhvE64tPanel[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    LOAD_COLLISION_DATA(t_panel_col),
    SET_FLOAT(oCollisionDistance, 1000),
    SET_FLOAT(oDrawingDistance, 9000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_panel_loop),
    END_LOOP(),
};

// a spinning thing (BPARAM1: 1 the light beams, 2 the mirror ball)
const BehaviorScript bhvE64tSpin[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 9000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_spin_loop),
    END_LOOP(),
};

// a CCTV camera: it pans after Mario, its LED blinks
const BehaviorScript bhvE64tCctv[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_ANGLE_TO_MARIO | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    SET_FLOAT(oDrawingDistance, 6000),
    SET_HOME(),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_cctv_loop),
    END_LOOP(),
};

// the hollow bookcase (BPARAM2: the warp node behind it)
const BehaviorScript bhvE64tWall[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    LOAD_COLLISION_DATA(t_wall_col),
    SET_FLOAT(oCollisionDistance, 1200),
    SET_FLOAT(oDrawingDistance, 9000),
    CALL_NATIVE(bhv_e64t_wall_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_wall_loop),
    END_LOOP(),
};

// a wall torch's flame (the stair)
const BehaviorScript bhvE64tTorch[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    BILLBOARD(),
    SET_FLOAT(oDrawingDistance, 5000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_torch_loop),
    END_LOOP(),
};

// a drop of water falling from the stair's vault
const BehaviorScript bhvE64tDrip[] = {
    BEGIN(OBJ_LIST_UNIMPORTANT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    BILLBOARD(),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_drip_loop),
    END_LOOP(),
};

// an agent (BPARAM1 0) or a cult guard (1)
const BehaviorScript bhvE64tFoe[] = {
    BEGIN(OBJ_LIST_GENACTOR),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_ANGLE_TO_MARIO | OBJ_FLAG_COMPUTE_DIST_TO_MARIO | OBJ_FLAG_SET_FACE_YAW_TO_MOVE_YAW)),
    SET_FLOAT(oDrawingDistance, 8000),
    SET_HOME(),
    CALL_NATIVE(bhv_e64t_foe_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_foe_loop),
    END_LOOP(),
};

// Moloch
const BehaviorScript bhvE64tBoss[] = {
    BEGIN(OBJ_LIST_GENACTOR),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_ANGLE_TO_MARIO | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    SET_FLOAT(oDrawingDistance, 20000),
    SET_HOME(),
    CALL_NATIVE(bhv_e64t_boss_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_boss_loop),
    END_LOOP(),
};

// a fireball / a column of fire (the boss's)
const BehaviorScript bhvE64tFire[] = {
    BEGIN(OBJ_LIST_GENACTOR),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    BILLBOARD(),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_fire_loop),
    END_LOOP(),
};

// a slam's shockwave ring
const BehaviorScript bhvE64tWave[] = {
    BEGIN(OBJ_LIST_GENACTOR),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_wave_loop),
    END_LOOP(),
};

// THE SECRET VIDEO TAPES (collected like a star)
const BehaviorScript bhvE64tTapes[] = {
    BEGIN(OBJ_LIST_LEVEL),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 20000),
    CALL_NATIVE(bhv_e64t_tapes_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_tapes_loop),
    END_LOOP(),
};

// a ritual brazier (its flames)
const BehaviorScript bhvE64tBrazier[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    LOAD_COLLISION_DATA(t_brazier_col),
    SET_FLOAT(oCollisionDistance, 600),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_brazier_loop),
        CALL_NATIVE(load_object_collision_model),
    END_LOOP(),
};

// a leaf of the lodge's entrance (BPARAM1: 0 the north one, 1 the south one): it swings with gE64Temple.doorOpen
const BehaviorScript bhvE64tLeaf[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    LOAD_COLLISION_DATA(t_leaf_col),
    SET_FLOAT(oCollisionDistance, 500),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_leaf_loop),
        CALL_NATIVE(load_object_collision_model),
    END_LOOP(),
};

// the stair's arch: through it, on (BPARAM2: the node)
const BehaviorScript bhvE64tArch[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_COMPUTE_DIST_TO_MARIO),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_arch_loop),
    END_LOOP(),
};

// the pit's hung things (BPARAM1: the swing in degrees, 0 still: the wall skeletons) -- e64t_gore.c
const BehaviorScript bhvE64tSway[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_sway_loop),
    END_LOOP(),
};

// a flesh mound: it swells with the heartbeat, drips
const BehaviorScript bhvE64tFlesh[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    // (no OBJ_FLAG_COMPUTE_DIST_TO_MARIO: with it cur_obj_update turns the node's rendering back on after the loop,
    // and the test bit that hides the lair's dressing missed the mounds)
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 20000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_flesh_loop),
    END_LOOP(),
};

// a chunk of blood (or a molten ember) in flight
const BehaviorScript bhvE64tGib[] = {
    BEGIN(OBJ_LIST_UNIMPORTANT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 6000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_gib_loop),
    END_LOOP(),
};

// a splat on the floor or a wall
const BehaviorScript bhvE64tSplat[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 6000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_splat_loop),
    END_LOOP(),
};

// a downed foe's pool, spreading
const BehaviorScript bhvE64tPool[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 6000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_pool_loop),
    END_LOOP(),
};

// the burst at a hit (a billboard: e64t_gore.c)
const BehaviorScript bhvE64tSpray[] = {
    BEGIN(OBJ_LIST_UNIMPORTANT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    SET_FLOAT(oDrawingDistance, 8000),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_spray_loop),
    END_LOOP(),
};

// a masked guest of the party (BPARAM1: which one, e64t_party.c sGuests), the host among them
const BehaviorScript bhvE64tGuest[] = {
    BEGIN(OBJ_LIST_GENACTOR),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_ANGLE_TO_MARIO | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    SET_FLOAT(oDrawingDistance, 8000),
    SET_HOME(),
    CALL_NATIVE(bhv_e64t_guest_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_guest_loop),
    END_LOOP(),
};

// the blade in the dance floor (after Mario's update: the pull holds his pose)
const BehaviorScript bhvE64tSword[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, (OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE | OBJ_FLAG_COMPUTE_DIST_TO_MARIO)),
    SET_FLOAT(oDrawingDistance, 8000),
    SET_HOME(),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64t_sword_loop),
    END_LOOP(),
};
