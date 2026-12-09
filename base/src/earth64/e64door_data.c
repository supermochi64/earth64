/* Earth 64: the temple door's sliding leaves on the island (base/tools/temple/door.mjs -> temple/t_door.inc.c), the
   ROM segment "e64door" (sm64.ld.patch) linked at segment 0x0C: e64_temple_door_prepare loads it only for a map whose
   blob has the door. */
#include <ultra64.h>
#include "sm64.h"
#include "macros.h"
#include "types.h"

#include "temple/t_door.inc.c"
