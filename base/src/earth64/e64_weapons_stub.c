/**
 * Stand-ins for the townspeople's hit functions (the people's code, e64_life.c, brings the real ones: theirs win at
 * link time). Kept in a file of their own: a weak function in the caller's file could be inlined by the compiler.
 */
#include <ultra64.h>
#include "e64_weapons.h"

__attribute__((weak)) s32 e64_life_hit_sphere(UNUSED f32 x, UNUSED f32 y, UNUSED f32 z, UNUSED f32 r,
                                              UNUSED s16 dirYaw, UNUSED s32 kind) {
    return 0;
}

__attribute__((weak)) s32 e64_life_hit_ray(UNUSED f32 ox, UNUSED f32 oy, UNUSED f32 oz, UNUSED f32 dx,
                                           UNUSED f32 dy, UNUSED f32 dz, UNUSED f32 range, UNUSED f32 width,
                                           UNUSED s32 kind, UNUSED f32 *hitOut) {
    return 0;
}
