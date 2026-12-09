/* Earth 64's street life (e64_life.c): what other parts of the base call. docs/FORMAT_NOTES.md "Life". */
#ifndef E64_LIFE_H
#define E64_LIFE_H

#include <PR/ultratypes.h>

/* what hit a townsperson (the blow's weight: a katana kills at once, a shotgun pellet takes two thirds, a punch or a
   kick a third; children are never hit, they run) */
enum { E64_HIT_KATANA = 1, E64_HIT_SHOTGUN = 2, E64_HIT_PUNCH = 3, E64_HIT_CAR = 4,   // (CAR: run over by Mario's car)
       E64_HIT_PLANE = 5 };   // (PLANE: struck by Mario's jet or thrown by its crash's blast -- e64_life.c only: the
                              //  weapons never pass it, the temple's hit API never sees it)

/* a melee hit: every townsperson whose body is within r of (x, y, z) is hit; dirYaw = the blow's direction (SM64
   yaw: the way the hit pushes them). Returns how many were hit. Level units (the frame Mario is in). */
s32 e64_life_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind);

/* a shot along a ray (one pellet): the first townsperson whose body the ray passes within `width` of, up to `range`,
   is hit. Returns 1 if one was hit (writes the hit point to hitOut[0..2] when not NULL). (dx, dy, dz) need not be
   unit length. Walls are the caller's: pass the distance to the wall the pellet stops at as `range`. Every call
   (a hit or not) frightens the people near the shooter: gunfire. */
s32 e64_life_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut);

/* the jet's crash at (x, y, z) (e64_plane_boom.c e64_boom_start): the people near it die, thrown outwards; further
   out they are knocked down, further still they run (docs/knowledge/engineering/life.md "The plane") */
void e64_life_blast(f32 x, f32 y, f32 z);

#endif
