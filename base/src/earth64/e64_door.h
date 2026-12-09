#ifndef E64_DOOR_H
#define E64_DOOR_H

/**
 * Earth 64: the temple's door on the island (docs/knowledge/engineering/temple.md "The island door"). Its logic lives
 * in the door's own segment "e64door" (e64door_code.c, with the leaves' display lists: loaded into the pool only by a
 * map with the door) as position-independent code: it is run where the pool put it, so it may hold no static data and
 * no internal absolute reference (base/build.sh checks the object's relocations). Its state is resident: gE64Door.
 */
#include <PR/ultratypes.h>
#include "types.h"

struct E64Door {
    u8 *buf;            // the segment in RAM (NULL: this map has no door)
    f32 scale;          // units per metre / 100
    f32 vel;            // the leaves' speed (doorOpen per frame)
    s16 walkYaw;        // where the door walks Mario
    s16 cam;            // the door's camera frames it (frames since it took over; 0 the player's)
    s16 hold;           // frames on the shut door before the player's camera again
    s16 away;           // frames Mario has not wanted in
    s8 walk;            // the door walks Mario (1 in, 2 out)
    s8 out;             // coming back out of the temple: the next door starts open, Mario in the dark behind it
};
extern struct E64Door gE64Door;

struct Camera;
struct MarioState;
// (e64door_code.c: called through gE64Door.buf by e64_temple.c's trampolines)
void e64_door_init(void);
void e64_door_loop(void);
s32 e64_door_camera(struct Camera *c);
void e64_door_walk(struct MarioState *m);

#define E64_DOOR_SEG        0x0C
#define E64_DOOR_TRAVEL     174     // each leaf's slide, units at 1:1 (base/tools/temple/door.mjs DOOR.travel)

#endif
