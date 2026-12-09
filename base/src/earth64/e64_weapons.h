#ifndef E64_WEAPONS_H
#define E64_WEAPONS_H

/**
 * Earth 64's weapons (e64_weapons.c, docs/knowledge/engineering/weapons.md): fists, the katana and the shotgun, cycled
 * with the D-pad (left / right) like a weapon wheel, for every character (they all use Mario's skeleton: the blade rides
 * the right fist's bone, the gun the torso's, the arms are posed over any animation). Ported from the Shoggoth World
 * hack (the katana: Tokyo's maid cafe; the shotgun: New York's hood), by way of Studio 64's engine port.
 *
 *   D-pad right / left   next / previous weapon (fists -> katana -> shotgun -> fists)
 *   fists                SM64's own punches and kicks (they hit townspeople too)
 *   katana   B           the three-cut combo; running: a lunge; Z + B: the dash slash; in the air: the spin slash
 *   shotgun  B           fire (hold: automatic, one blast every 26 frames); in the air: the shotgun jump
 *            R           aim mode (over the shoulder, C buttons aim, a crosshair)
 *
 * The weapon is holstered by itself in a car, the plane and the water, and comes back on foot. The townspeople are
 * hit through e64_life_hit_sphere / e64_life_hit_ray (the people's code, e64_life.c; weak stand-ins in
 * e64_weapons_stub.c until it has them).
 */

#include <PR/ultratypes.h>
#include "types.h"

enum E64WeaponId { E64W_FISTS, E64W_KATANA, E64W_SHOTGUN, E64W_COUNT };
enum E64WeaponHolster { E64W_OUT, E64W_IN_VEHICLE, E64W_IN_WATER };

/* the katana's moves: Mario actions (automatic-group ids vanilla doesn't use; 0x178 is the car's ACT_E64_DRIVE).
   mario.c hands them to e64_weapons_action. */
#define ACT_E64_SLASH     (0x179 | ACT_FLAG_STATIONARY | ACT_FLAG_ATTACKING)
#define ACT_E64_AIR_SPIN  (0x17A | ACT_FLAG_AIR | ACT_FLAG_ATTACKING | ACT_FLAG_ALLOW_VERTICAL_WIND_ACTION)
#define ACT_E64_DASH      (0x17B | ACT_FLAG_MOVING | ACT_FLAG_ATTACKING | ACT_FLAG_INVULNERABLE)
#define ACT_E64_WEAPON_IS(a) (((a) & 0x1FF) >= 0x179 && ((a) & 0x1FF) <= 0x17B)

#define E64W_SHELLS 8               // the shotgun's tube (the reserve is endless: it reloads by itself)
#define E64W_TARGETS 4              // test targets (tests only: stand-in townspeople, see below)

/* a stand-in townsperson for the tests (an upright body: a cylinder of radius r from y to y + h); the weapons test
   it the way they test the real ones, so a test can check aim, range and walls without the people's code */
struct E64WeaponTarget {
    /*0x00*/ s32 on;
    /*0x04*/ f32 x, y, z, r, h;
    /*0x18*/ s32 hits;              // times hit
    /*0x1C*/ s32 kind;              // the last hit's kind (1 katana, 2 shotgun, 3 punch)
};

/* the weapons' state (read by the tests: keep the offsets) */
struct E64WeaponState {
    /*0x00*/ s32 weapon;            // selected (enum E64WeaponId)
    /*0x04*/ s32 holster;           // enum E64WeaponHolster: why it is put away now
    /*0x08*/ s32 switches;          // switches made
    /*0x0C*/ s32 switchFrames;      // frames since the last switch / draw (the HUD's slide, the draw animation)
    /*0x10*/ s32 shells;            // in the shotgun's tube
    /*0x14*/ s32 reloading;         // shells are going in
    /*0x18*/ s32 shots;             // blasts fired
    /*0x1C*/ s32 swings;            // katana cuts made
    /*0x20*/ s32 objHits;           // objects hit (blasts and cuts)
    /*0x24*/ s32 lifeCalls;         // e64_life_hit_sphere / _ray calls
    /*0x28*/ s32 lifeHits;          // townspeople they reported hit
    /*0x2C*/ f32 lastRange;         // the last pellet's ray: how far it could reach (the wall in its way)
    /*0x30*/ f32 lastFrom[3];       // the last blast's origin and direction
    /*0x3C*/ f32 lastDir[3];
    /*0x48*/ s32 aim;               // aim mode
    /*0x4C*/ s32 drawn;             // frames the weapon's model was drawn in his hands
    /*0x50*/ u32 ticks;             // CPU time of the last frame's weapon logic (osGetCount ticks, 46.875 MHz)
    /*0x54*/ u32 maxTicks;          // ... the most since the level started
    /*0x58*/ u32 drawTicks;         // CPU time of the last frame's weapon drawing
    /*0x5C*/ s32 sphereCalls;       // e64_life_hit_sphere calls (the katana's and the fists')
    /*0x60*/ s32 punches;           // fist / kick blows that went out
    /*0x64*/ s32 hudFrames;         // frames the weapon box was on the HUD
    /*0x68*/ s32 dashes, spins;     // dash slashes and spin slashes made
    /*0x70*/ struct E64WeaponTarget target[E64W_TARGETS];
    /*0xF0*/ s32 autoFire;          // tests (frame time in ares): 1 + a weapon: that weapon, B pressed by itself every 4th frame
    /*0xF4*/ s32 hudRecs;           // the weapon box recorded (e64_hud.c hud_rec_*: replayed while nothing changes)
    /*0xF8*/ s32 hudRecFails;       // ... a recording that did not fit its buffers (then it is drawn live)
    /*0xFC*/ f32 gunView[4][3];     // the gun as last drawn, in view space: its x, y, z axes (scaled) and origin
    /*0x12C*/ f32 handView[2][3];   // his hands as last drawn (joints 7 and 11: the wrists), in view space
    /*0x144*/ u32 gunFrame;         // gGlobalTimer when the gun was last drawn
    /*0x148*/ f32 armWeight;        // how much his arms hold the gun (0: slung on his back, 1: in his hands)
    /*0x14C*/ u32 hudTicks;         // CPU time of the last frame's weapon box (osGetCount ticks)
    /*0x150*/ s32 fistHits;         // Mario's blows that landed on a townsperson (e64_weapons_fist_hit)
    /*0x154*/ s32 fistStopFrames;   // frames Mario was held by their hitstop
};
extern struct E64WeaponState gE64Weapons;
extern s32 gE64WeaponsDraw;         // anything of the weapons to draw (rendering_graph_node.c checks this first)
// a blade pulled out of the floor (the temple's party, e64t_party.c): while gE64KtPull is set his arms take the
// pull poses (both fists on a hilt: braced over it -> heaving it up by gE64KtPullT, over KT_PULL_ANIM) whatever weapon
// he has, and his fists' grip points are measured where they are drawn (world units, gE64KtFistFrame = gGlobalTimer)
extern s32 gE64KtPull;
extern s32 gE64KtBlood;              // 0 a clean blade .. 4 blood far up it (the temple: each bloody katana hit; a new level cleans it)
extern f32 gE64KtPullT;               // 0 braced over the hilt .. 1 heaving it up (e64_weapons.c sKtPullPoses)
#define KT_PULL_ANIM MARIO_ANIM_PICK_UP_LIGHT_OBJ
#define KT_PULL_FRAME 10
extern f32 gE64KtFist[2][3];        // [0] the right fist's grip point, [1] the left's
extern s32 gE64KtFistFrame;

struct MarioState;
struct Camera;

// hooks the game calls
void e64_weapons_level_init(void);                  // (e64_car_level_init) a level starts
void e64_weapons_before_step(struct MarioState *m); // (mario.c, after the car's: B at a door still gets in)
s32 e64_weapons_action(struct MarioState *m);       // (mario.c) ACT_E64_SLASH / AIR_SPIN / DASH
void e64_weapons_after_step(struct MarioState *m);  // (mario.c, after the action loop)
s32 e64_weapons_camera(struct Camera *c);           // (camera.c) the shotgun's aim camera
void e64_weapons_hud(void);                         // (hud.c) the weapon box, the crosshair
void e64_weapons_anim_part(s16 *rotation);          // (rendering_graph_node.c) the arms' pose over the animation
void e64_weapons_part_drawn(Mat4 *mtx);             // (rendering_graph_node.c) a part's matrix: the gun, the blade
void e64_weapons_shift(f32 dx, f32 dz);             // (e64_world.c) a seamless world moved its frame
void e64_geo_append(void *displayList, s16 layer);  // (rendering_graph_node.c) a list into the master list
// a fist or a foot landed on a townsperson at (x, y, z) (e64_life.c): the impact's white burst, the camera's jolt and
// a few frames of hitstop (heavy: a kick or a dive, a frame more and the view's punch)
void e64_weapons_fist_hit(f32 x, f32 y, f32 z, s32 heavy);
s32 e64_weapons_fist_hitstop(struct MarioState *m);  // (mario.c, before the action loop) TRUE: Mario holds this frame

/* the townspeople (e64_life.c, the people's code): the weapons call these. A kind is 1 katana, 2 shotgun, 3 punch
   (e64_life.h E64_HIT_*; 4 the car and 5 the jet are e64_life.c's own, never a weapon's). */
s32 e64_life_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind);
s32 e64_life_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut);

#endif
