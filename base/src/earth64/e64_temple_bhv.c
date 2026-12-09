/* Earth 64: the temple door's behavior script (e64_temple.c), here and not in the behavior segment: the main
   segment's padding before the engine segment holds it with the rest of the temple's resident part, so the pool (the
   segment is loaded into it) does not lose its bytes. The macros are behavior_data.c's (e64t_bhvmacros.h). */
#define OBJECT_FIELDS_INDEX_DIRECTLY
#include <ultra64.h>
#include "sm64.h"
#include "object_constants.h"
#include "game/object_list_processor.h"
#include "game/object_helpers.h"
#include "e64t_bhvmacros.h"
#include "e64_temple.h"

// the Little St. James temple's door: its two sliding leaves in the landmark's arch (Mario walks up: they open; in)
const BehaviorScript bhvE64TempleDoor[] = {
    BEGIN(OBJ_LIST_DEFAULT),
    OR_INT(oFlags, OBJ_FLAG_UPDATE_GFX_POS_AND_ANGLE),
    CALL_NATIVE(bhv_e64_temple_door_init),
    BEGIN_LOOP(),
        CALL_NATIVE(bhv_e64_temple_door_loop),
    END_LOOP(),
};
