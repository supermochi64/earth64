#ifndef E64_PLANE_H
#define E64_PLANE_H

/**
 * Earth 64's plane (e64_plane.c, docs/knowledge/engineering/plane.md): a VTOL attack jet (grey, a bubble canopy, missiles; was a toy-coloured sport plane until Dec 2026) Mario flies
 * over the map. Parked ones stand where the generator found room to take off (blob header 0x98: struct E64Planes,
 * airfields first, else parks, open fields, the widest straight road); L (or D-pad up) summons one anywhere, in the
 * air too. It rides on the car's hooks (mario.c, camera.c, hud.c call e64_car_*, which hand over to the plane while
 * Mario flies) and lives in the engine segment (sm64.ld: e64_plane*.o), not the 1 MB main segment.
 */

#include <PR/ultratypes.h>
#include "types.h"

/* blob v3/v4 header 0x98 (seg addr, 0 = none): where planes stand. Level coordinates (v3) or world units (v4). */
struct E64PlaneSpot {
    s32 x, z;
    s16 y, yaw;                 // the ground; the nose's heading (SM64 yaw: 0 = +z)
    u16 run;                    // clear take-off run ahead of the nose (units)
    u8 kind;                    // 1 a runway, 2 a taxiway / apron, 3 a park or field, 4 a road, 5 the spawn's surroundings
    u8 pad;
};
struct E64Planes {
    u16 version;                // 1, 2: + topY, groundY
    u16 count;
    s16 topY;                   // v2: the tallest building's top (units; the ceiling: 1.5 x its height, >= 150 m)
    s16 groundY;                // v2: the ground it stands on (the city's usual ground)
    struct E64PlaneSpot spot[1];  // [count]
};
#define E64_HEADER_PLANES 0x98

// the plane's state (read and poked by the tests: keep the offsets)
struct E64Plane {
    /*0x00*/ struct Object *obj;    // the plane flown (or the last one, coasting / parked)
    /*0x04*/ f32 pos[3];
    /*0x10*/ f32 dir[3];            // the flight path's direction (unit)
    /*0x1C*/ f32 speed;             // airspeed, units a frame
    /*0x20*/ f32 throttle;          // 0 .. 1
    /*0x24*/ s16 yaw, pitch, roll;  // the body's angles as the renderer takes them (pitch + = nose down)
    /*0x2A*/ s16 pad0;
    /*0x2C*/ s32 pstate;            // the plane: PS_PARKED, PS_GROUND, PS_AIR, PS_COAST
    /*0x30*/ s32 mstate;            // Mario: MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE
    /*0x34*/ f32 agl;               // height over the ground (or water) below (units)
    /*0x38*/ f32 groundY;
    /*0x3C*/ f32 sink;              // the lift lacking (units a frame down)
    /*0x40*/ s32 takeoffs, landings, crashes, bounces;
    /*0x50*/ s32 stall;             // stall warning on
    /*0x54*/ s32 hudFrames;
    /*0x58*/ s32 count;             // plane objects alive
    /*0x5C*/ s32 assist;            // assisted controls (on by default)
    /*0x60*/ f32 cap;               // top speed allowed now (the streaming's limit, units a frame)
    /*0x64*/ s32 summons;
    /*0x68*/ s32 test;              // tests: bit 0 use testStick / testButtons instead of the pad, bit 1 summon now,
                                    // bit 2 hold the flown jet where it is (position, axes, speed), bit 3 no
                                    // explosions (a fatal hit bounces off as a hard one: the assist's A/B runs)
    /*0x6C*/ s8 testStickX, testStickY;
    /*0x6E*/ u16 testButtons;
    /*0x70*/ f32 ceilY;             // the height ceiling here (units)
    /*0x74*/ s32 view;              // 0 chase, 1 cockpit
    /*0x78*/ s32 airFrames;
    /*0x7C*/ f32 maxSpeed;          // the fastest so far (units a frame)
    /*0x80*/ f32 fwd[3], up[3], left[3]; // the body's axes
    /*0xA4*/ s32 spots;             // plane spots in the blob
    /*0xA8*/ s32 capFrames;         // frames the streaming limit held the speed down
    /*0xAC*/ f32 kmh, altM;         // what the HUD shows
    /*0xB4*/ s32 room;              // the last call (e64_plane_room.c): 1 looking for room, 2 the jet came on the
                                    // ground, 3 no room anywhere, 4 it came flying (over the roofs or in the air)
    /*0xB8*/ s32 roomFrames;        // ... the frames the search took
    /*0xBC*/ f32 roomPos[3];        // ... where the jet was put
    /*0xC8*/ s32 roomYaw;
    /*0xCC*/ s32 booms;             // the flown jet blew up (this level)
};
enum { PS_PARKED, PS_GROUND, PS_AIR, PS_COAST };
enum { MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE, MS_BOOM };   // (MS_BOOM: the jet blew up with him, the death follows)
extern struct E64Plane gE64Plane;

/* the jet's crash (e64_plane_boom.c, plane.md "The crash"): a fatal hit (the ground or a roof too steep or too fast,
   a wall too hard) blows it up -- the fireball, the cinematic camera, then SM64's death warp (read by the tests: keep
   the offsets) */
struct E64Boom {
    /*0x00*/ s32 frames;            // frames since it went off (0: none going)
    /*0x04*/ s32 count;             // explosions since the level began
    /*0x08*/ f32 at[3];             // where (world units)
    /*0x14*/ s32 kind;              // 0 the ground or a roof, 1 a wall, 2 water
    /*0x18*/ f32 strength;          // the speed into what it hit (units a frame)
    /*0x1C*/ s32 quads;             // quads drawn last frame
    /*0x20*/ u32 ticks;             // its tick's CPU time last frame (osGetCount)
    /*0x24*/ s32 gfxFree;           // the display list pool left after its last list (bytes)
    /*0x28*/ s32 deathAt;           // the frame the death warp went (0: not yet)
    /*0x2C*/ s32 starved;           // its lists cut short (or left out) to keep BOOM_GFX_RESERVE of the pool free
    /*0x30*/ s32 precam;            // frames the camera showed the jet flying into the wall before the hit (this crash)
    /*0x34*/ s32 wallCam;           // the crash into a wall seen from out in front of it (the tower and the hit)
};
extern struct E64Boom gE64Boom;
void e64_boom_reset(void);                       // (the level's start)
void e64_boom_shift(f32 dx, f32 dz);             // (a world rebase)
s32 e64_boom_active(void);
void e64_boom_start(const f32 *at, const f32 *vel, f32 groundY, const f32 *nrm, s32 kind, f32 strength);
void e64_boom_tick(void);
void e64_boom_camera(f32 *pos, f32 *focus, f32 *fov);
void e64_boom_precam(const f32 *at, const f32 *nrm, const f32 *jet, const f32 *dir, f32 *pos, f32 *focus, f32 *fov);
void e64_boom_precam_off(void);                  // (the jet flying into a wall: the camera shows the tower and the hit)

#define MODEL_E64_PLANE 0x17
extern const GeoLayout e64_plane_geo[];
extern const BehaviorScript bhvE64Plane[];
void bhv_e64_plane_init(void);
void bhv_e64_plane_loop(void);

struct MarioState;
struct Camera;
void e64_plane_level_init(void);                 // (e64_car_level_init)
void e64_plane_before_mario_step(struct MarioState *m); // (e64_car_before_mario_step) spots, summoning, boarding
s32 e64_plane_aboard(void);                      // Mario is the plane's (boarding, flying, skydiving)
s32 e64_plane_act(struct MarioState *m);         // (e64_car_drive) his action meanwhile
s32 e64_plane_camera(struct Camera *c);          // (e64_car_camera)
s32 e64_plane_hud(void);                         // (e64_car_hud) TRUE: the plane drew the HUD
void e64_plane_shift(f32 dx, f32 dz);            // (e64_car_shift) a world rebase
s32 e64_plane_pause_can(void);                   // (ingame_menu.c) the pause panel offers CALL A PLANE
void e64_plane_pause_summon(void);               // ... chosen
f32 e64_ray_clear_distance(Vec3f from, Vec3f to); // (e64_car.c)
extern struct Surface *gE64RaySurf;            // (... the surface it stopped at, NULL: clear)

/* room for a called jet (e64_plane_room.c): its hull's boxes, the search around Mario (a budget a frame) */
#define E64_HULL_BOXES 7
extern const f32 gE64PlaneHull[E64_HULL_BOXES][5];  // {x half width, y0, y1, z0, z1} (local, y from the ground)
void e64_room_begin(struct MarioState *m, struct Object *ignore, s32 air, f32 airY);
s32 e64_room_step(f32 *x, f32 *y, f32 *z, s16 *yaw);   // 1 ground, 2 sky (flying), -1 no room, 0 still looking
s32 e64_room_searching(void);
void e64_room_cancel(void);
f32 e64_room_ground(f32 x, f32 y, f32 z, s32 *water); // the ground under y (cars, jets not counted) or water

/* The view from high up (e64_plane.c). While Mario flies, the camera's height over the ground (h, eased) widens the
   view: the fog's distances grow (horizontally the same reach as on the ground, plus h), the frustum's near / far
   grow with them (far up to 65000: a u16, rendering_graph_node.c halves the clip coordinates past 32767), and the
   chunks' distance limits are measured from lodDrop lower down. e64_level.c's frustum func is geo_e64_view, its
   fog_setup and fog cull take e64_view_fog(). On the ground everything is as the blob says (k 1, lodDrop 0).
   A far layer (e64_cworld.c) may read fogNearU / fogFarU (eye distances, units) and k to fit its haze to it. */
struct E64View {
    f32 h;                      // the camera's height over the ground (units, eased; 0 on foot)
    f32 k;                      // the fog distances' factor (1 on the ground)
    f32 fogNearU, fogFarU;      // the fog's start / full distances now (eye depth, units)
    f32 lodDrop;                // the chunks' distance limits: the eye this much lower
    u16 near, far;              // the frustum now
    s16 fogN, fogF;             // gSPFogPosition's values for it
    f32 lodK;                   // the chunks' near / far switch distances (<= E64_LOD_TRUE) x this (1 on the ground)
};
extern struct E64View gE64View;
struct GraphNode;
Gfx *geo_e64_view(s32 callContext, struct GraphNode *node, void *context); // (e64_level.c's GEO_CAMERA_FRUSTUM)
void e64_view_fog(s32 *n, s32 *f);              // the level's fog positions -> the ones for the view now

#endif
