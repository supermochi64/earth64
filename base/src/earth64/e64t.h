#ifndef E64T_H
#define E64T_H
/**
 * Earth 64: the temple overlay's own header (e64t_*.c: linked at E64_TEMPLE_OVL, loaded only by the temple level).
 *   e64t_rooms.c   the rooms' and props' display lists (base/tools/temple/build.mjs -> temple/t_*.inc.c), their geo
 *                  layouts, the level script (five areas)
 *   e64t_bhv.c     the behavior scripts
 *   e64t_main.c    the manager (one per area), hooks, cinematics, the HUD (text boxes, letterbox, the boss's bar)
 *   e64t_rig.c     the jointed actors (agents, cult guards, Moloch): poses written into GEO rotation nodes
 *   e64t_props.c   the altar, the dance floor's panel, lights, CCTV, the secret wall, torches, drips, the tapes
 *   e64t_foes.c    the agents and the cult guards
 *   e64t_boss.c    Moloch
 *   e64t_gore.c    the pit's skeletons and flesh, the fights' blood
 *   e64t_party.c   the party's masquerade: the masked couples, the sword in the floor, the duel, the host
 */
#include <PR/ultratypes.h>
#include "types.h"
#include "e64_temple.h"

#define T_AREA_LODGE 1
#define T_AREA_PARTY 2
#define T_AREA_WING  3
#define T_AREA_STAIR 4
#define T_AREA_PIT   5

// object-specific fields the temple's objects use (0x1B-0x22 are free for a behavior's own)
#define oTSlot      OBJECT_FIELD_S32(0x1B)    // a rig's slot (e64t_rig.c)
#define oTHp        OBJECT_FIELD_S32(0x1C)
#define oTKind      OBJECT_FIELD_S32(0x1D)
#define oTPhase     OBJECT_FIELD_F32(0x1E)    // a walk cycle's phase
#define oTAux       OBJECT_FIELD_S32(0x1F)
#define oTF0        OBJECT_FIELD_F32(0x20)
#define oTF1        OBJECT_FIELD_F32(0x21)
#define oTF2        OBJECT_FIELD_F32(0x22)

/* ---- e64t_rig.c: a jointed actor's pose (SM64 angles), read by its geo layout's GEO_ASM(joint) nodes */
enum {
    J_ROOT, J_TORSO, J_HEAD, J_LARM, J_LFORE, J_RARM, J_RFORE, J_LLEG, J_LSHIN, J_RLEG, J_RSHIN, J_JAW, J_COUNT
};
struct TPose {
    s16 r[J_COUNT][3];      // pitch (x), yaw (y), roll (z) of each joint
    f32 lift;               // the root's height over the feet (units, model scale)
    u8 glow;                // 0..255: an emissive part's strength (the furnace, the LED)
    u8 flash;               // a hit's white flash (frames left)
    u8 hide;                // the rig's switched parts hidden (bit k: its GEO_ASM(k, e64t_geo_show) branch)
    u8 costume;             // the party's costumes: the head drawn (e64t_geo_costume), the colours (e64t_geo_tint)
    u8 body;                // a fallen fighter left lying: drawn as its far version at any distance (e64t_geo_lod)
};
#define T_RIGS 16
extern struct TPose gTPoses[T_RIGS];
s32 t_rig_alloc(struct Object *obj);            // -> its slot (oTSlot), -1 none
void t_rig_free(struct Object *obj);
struct TPose *t_pose(struct Object *obj);
Gfx *e64t_geo_joint(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_joint_tr(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_lift(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_flash(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_show(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_tint(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_costume(s32 callContext, struct GraphNode *node, UNUSED void *context);
Gfx *e64t_geo_lod(s32 callContext, struct GraphNode *node, UNUSED void *context);
extern const u8 t_costume_pal[][3][6];   // (t_guest.inc.c: per costume and part group PRIM (lit), ENV (dark))
// poses
void t_pose_rest(struct TPose *p);
void t_pose_walk(struct TPose *p, f32 phase, f32 amount);
void t_pose_punch(struct TPose *p, f32 t, s32 right);
void t_pose_swing(struct TPose *p, f32 t);      // a staff over the head and down
void t_pose_hurt(struct TPose *p, f32 t);
void t_pose_down(struct TPose *p, f32 t);       // knocked flat (t 0..1)

/* ---- e64t_main.c */
struct TArea {
    s16 entryX, entryY, entryZ, entryYaw;      // where Mario comes in (units, SM64 yaw)
    s16 fallY;                                 // below this: the way down (0: none)
};
extern const struct TArea gTAreas[6];
void t_set_hooks(void);
void t_text(const char *s, s32 frames);     // a subtitle at the bottom (one or two lines; ~ = an em dash)
void t_letterbox(s32 on);
// a cinematic camera: eye and focus eased to over `frames` (0: cut); held while t_cine_hold
void t_cam(f32 ex, f32 ey, f32 ez, f32 fx, f32 fy, f32 fz, s32 frames);
void t_cam_release(void);
void t_cam_keep(f32 *eye, f32 *focus, f32 px, f32 py, f32 pz, f32 maxX, f32 maxY);  // the point kept in the picture
void t_shake(f32 amount);                       // camera shake (decays), on top of either camera
void t_hold_mario(s32 on);                      // Mario frozen (cinematics)
void t_boss_bar(s32 hp, s32 maxHp, const char *name);   // shown while hp > 0 (-1 hides)
f32 t_dist_mario(struct Object *obj);
extern s32 gTFrame;
s32 t_hit_register(struct Object *obj, s32 (*hit)(struct Object *obj, s32 kind, s32 dmg));
// the weapons' API (e64_temple.h e64_temple_hit_*) and Mario's own blows
s32 t_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind);
s32 t_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut);
s32 t_hit_owns(struct Object *obj);

/* ---- e64t_props.c, e64t_foes.c, e64t_boss.c: the areas' own logic (the manager calls them) */
void t_lodge_update(void);
void t_party_update(void);
void t_party_mario(struct MarioState *m);       // (t_mario_before) the pull, the weapon lock, the guests' bodies
void t_party_dyn(s32 t);                        // (t_props_dyn) the disco lights: calm, wild, red, after
void t_wing_update(void);
void t_wing_enter(void);     /* (e64t_foes.c: a death keeps the foes already down) */
void t_wing_cleared(void);
void t_stair_update(void);
void t_pit_update(void);
void t_pit_hud(void);
s32 t_pit_camera(struct Camera *c);
void t_mario_before(struct MarioState *m);
void t_props_dyn(void);                         // the rooms' animated colours (each frame, the manager)

// behavior functions
void bhv_e64t_manager_init(void);
void bhv_e64t_manager_loop(void);
void bhv_e64t_altar_init(void);
void bhv_e64t_altar_loop(void);
void bhv_e64t_panel_loop(void);
void bhv_e64t_spin_loop(void);
void bhv_e64t_cctv_loop(void);
void bhv_e64t_wall_init(void);
void bhv_e64t_wall_loop(void);
void bhv_e64t_torch_loop(void);
void bhv_e64t_drip_loop(void);
void bhv_e64t_foe_init(void);
void bhv_e64t_foe_loop(void);
void bhv_e64t_boss_init(void);
void bhv_e64t_boss_loop(void);
void bhv_e64t_fire_loop(void);
void bhv_e64t_wave_loop(void);
void bhv_e64t_tapes_init(void);
void bhv_e64t_tapes_loop(void);
void bhv_e64t_brazier_loop(void);
void bhv_e64t_arch_loop(void);
void bhv_e64t_leaf_loop(void);
void bhv_e64t_sway_loop(void);
void bhv_e64t_flesh_loop(void);
void bhv_e64t_gib_loop(void);
void bhv_e64t_splat_loop(void);
void bhv_e64t_pool_loop(void);
void bhv_e64t_spray_loop(void);
void bhv_e64t_guest_init(void);
void bhv_e64t_guest_loop(void);
void bhv_e64t_sword_loop(void);

/* ---- e64t_party.c: the masquerade's state (tests/base/test_temple.py reads it by its symbol: keep the offsets) */
struct TParty {
    /*0x00*/ s32 phase;         // T_P_* below
    /*0x04*/ s32 timer;         // frames in the phase
    /*0x08*/ s32 wave;          // 0 the first couple, 1 the two couples, 2 the host
    /*0x0C*/ s32 left;          // guests still standing
    /*0x10*/ s32 kills;
    /*0x14*/ s32 hostHp;
    /*0x18*/ s32 pulledAt;      // gTFrame the blade came out of the floor (0: not yet)
    /*0x1C*/ s32 musicAt;       // gTFrame the fight's music was started
    /*0x20*/ s32 crack;         // the dance floor cracked (the way down is open)
    /*0x24*/ s32 blocks;        // Mario's cuts a guest parried
    /*0x28*/ s32 clashes;       // blade met blade
    /*0x2C*/ s32 strikes;       // the guests' cuts made
    /*0x30*/ s32 hitsOnMario;   // ... that hit him
    /*0x34*/ s32 lights;        // 0 calm, 1 wild, 2 red (the host's rage), 3 after
    /*0x38*/ s32 attackers;     // guests winding up or striking now
    /*0x3C*/ s32 hold;          // hitstop frames left (the guests freeze)
    /*0x40*/ f32 spin;          // the mirror ball's and the beams' speed
    /*0x44*/ s32 griefs;        // guests who knelt by their fallen partner
    /*0x48*/ s32 wedges;        // the power their cuts took from Mario (wedges)
    /*0x4C*/ s32 dropAt;        // gTFrame the club's music stopped (the host's line; 0: still playing)
};
enum { T_P_INTRO, T_P_WAIT, T_P_PULL, T_P_FIGHT, T_P_FINALE, T_P_OPEN };
extern struct TParty gTParty;

/* ---- e64t_gore.c: the lair's dressing, the fights' blood */
f32 t_heartbeat(s32 t);                          // the flesh's pulse, 0..1
void t_blood_burst(struct Object *foe, s32 big); // a hit foe bleeds (away from Mario; splats on the ground, a wall)
void t_blood_pool(struct Object *foe);           // a downed foe's spreading pool
void t_blood_molten(f32 x, f32 y, f32 z, s16 yaw);  // Moloch's furnace hit
void t_gore_reset(void);

extern const BehaviorScript bhvE64tManager[], bhvE64tAltar[], bhvE64tPanel[], bhvE64tSpin[], bhvE64tCctv[],
    bhvE64tWall[], bhvE64tTorch[], bhvE64tDrip[], bhvE64tFoe[], bhvE64tBoss[], bhvE64tFire[], bhvE64tWave[],
    bhvE64tTapes[], bhvE64tBrazier[], bhvE64tArch[], bhvE64tLeaf[], bhvE64tSway[], bhvE64tFlesh[], bhvE64tGib[],
    bhvE64tSplat[], bhvE64tPool[], bhvE64tSpray[], bhvE64tGuest[], bhvE64tSword[];

// models (level model ids of the temple level)
enum {
    MODEL_T_ALTAR = 0x17, MODEL_T_PANEL, MODEL_T_BALL, MODEL_T_CCTV, MODEL_T_WALL, MODEL_T_AGENT, MODEL_T_GUARD,
    MODEL_T_MOLOCH, MODEL_T_WAVE, MODEL_T_TAPES, MODEL_T_BRAZIER, MODEL_T_BEAMS, MODEL_T_LEAF,
    MODEL_T_SKEL0, MODEL_T_SKEL1, MODEL_T_SKEL2, MODEL_T_GIBBET, MODEL_T_HANGER, MODEL_T_FLESH, MODEL_T_GIB,
    MODEL_T_EMBER, MODEL_T_SPLAT, MODEL_T_WSPLAT, MODEL_T_POOL, MODEL_T_MSPLAT, MODEL_T_SPRAY, MODEL_T_MSPRAY
};
// the party's fighters (fixed ids: clear of the list above as it grows): one model, seven costumes
#define MODEL_T_GUEST   0x3A
#define MODEL_T_SWORD   0x3D
#define MODEL_T_PANELW  0x3E

#endif
