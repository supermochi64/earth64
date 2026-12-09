// Earth 64's behaviors (included at the end of data/behavior_data.c: segment 0x13).
// The functions are in src/earth64/e64_level.c and e64_car.c.
#include "earth64/e64.h"
#include "earth64/e64_plane.h"

// the level manager: water boxes, the death plane
// the level border clamp: in OBJ_LIST_DEFAULT, so it runs after Mario's own update in the same frame
const BehaviorScript bhvE64Border[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_border_loop),
    END_LOOP(),
};

const BehaviorScript bhvE64Manager[] = {
    BEGIN(OBJ_LIST_SPAWNER),
    CALL_NATIVE(bhv_e64_manager_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_manager_loop),
    END_LOOP(),
};

// a drivable car (BPARAM2: its paint)
const BehaviorScript bhvE64Car[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_COMPUTE_ANGLE_TO_MARIO | OBJ_FLAG_COMPUTE_DIST_TO_MARIO | OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE)),
    SET_HOME(),
    SET_FLOAT(oDrawingDistance, 20000),
    CALL_NATIVE(bhv_e64_car_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_car_loop),
    END_LOOP(),
};

// a plane (e64_plane.c): parked at the generator's spots or summoned; flown, Mario's action moves it
const BehaviorScript bhvE64Plane[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_COMPUTE_DIST_TO_MARIO | OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE)),
    SET_HOME(),
    SET_FLOAT(oDrawingDistance, 30000),
    CALL_NATIVE(bhv_e64_plane_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_plane_loop),
    END_LOOP(),
};

// a blue coin standing in the map (worth 5)
const BehaviorScript bhvE64BlueCoin[] = {
    BEGIN(OBJ_LIST_LEVEL),
    BILLBOARD(),
    OR_INT(oFlags, (OBJ_FLAG_COMPUTE_DIST_TO_MARIO | OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE)),
    CALL_NATIVE(bhv_e64_blue_coin_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_blue_coin_loop),
    END_LOOP(),
};

// a car driving the streets (e64_life.c moves it; Mario can stand on it, it stops for him)
const BehaviorScript bhvE64Traffic[] = {
    BEGIN(OBJ_LIST_SURFACE),
    OR_INT(oFlags, (OBJ_FLAG_COMPUTE_DIST_TO_MARIO | OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE)),
    SET_FLOAT(oDrawingDistance, 20000),
    CALL_NATIVE(bhv_e64_traffic_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_traffic_loop),
    END_LOOP(),
};

