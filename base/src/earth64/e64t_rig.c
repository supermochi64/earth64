/**
 * Earth 64 temple overlay: jointed actors without animation data. A rig's geo layout (base/tools/temple/build.mjs
 * writes it from the model's joints) has, for every joint, GEO_ASM(joint, e64t_geo_joint) followed by the joint's
 * GEO_ROTATION_NODE: the asm writes this frame's angles of the object being drawn (its TPose) into that node, as
 * vanilla's geo_mario_head_rotation does. The root's height comes from e64t_geo_lift (its translation node).
 * Poses are procedural (walk cycles, punches, swings, hurt, down): SM64's feel without animation tables.
 */
#include <ultra64.h>
#include "sm64.h"
#include "engine/graph_node.h"
#include "engine/math_util.h"
#include "game/rendering_graph_node.h"
#include "game/object_helpers.h"
#include "game/camera.h"
#include "game/memory.h"
#include "e64t.h"
#define o gCurrentObject

struct TPose gTPoses[T_RIGS];
static struct Object *sRigOwner[T_RIGS];

s32 t_rig_alloc(struct Object *obj) {
    s32 i;
    for (i = 0; i < T_RIGS; i++) {
        if (sRigOwner[i] == NULL || !(sRigOwner[i]->activeFlags & ACTIVE_FLAG_ACTIVE)) {
            sRigOwner[i] = obj;
            bzero(&gTPoses[i], sizeof(gTPoses[i]));
            obj->oTSlot = i;
            return i;
        }
    }
    obj->oTSlot = -1;
    return -1;
}

void t_rig_free(struct Object *obj) {
    if (obj->oTSlot >= 0 && obj->oTSlot < T_RIGS && sRigOwner[obj->oTSlot] == obj) {
        sRigOwner[obj->oTSlot] = NULL;
    }
}

struct TPose *t_pose(struct Object *obj) {
    static struct TPose sNone;
    if (obj->oTSlot >= 0 && obj->oTSlot < T_RIGS && sRigOwner[obj->oTSlot] == obj) {
        return &gTPoses[obj->oTSlot];
    }
    bzero(&sNone, sizeof(sNone));
    return &sNone;
}

static struct TPose *drawn_pose(void) {
    struct Object *obj = (struct Object *) gCurGraphNodeObject;
    if (obj == NULL) {
        return NULL;
    }
    return t_pose(obj);
}

/* GEO_ASM(joint, e64t_geo_joint) + GEO_ROTATION_NODE: the joint's angles */
Gfx *e64t_geo_joint(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNodeRotation *rot = (struct GraphNodeRotation *) node->next;
        struct TPose *p = drawn_pose();
        s32 j = gen->parameter;
        if (p != NULL && j >= 0 && j < J_COUNT && rot != NULL) {
            rot->rotation[0] = p->r[j][0];
            rot->rotation[1] = p->r[j][1];
            rot->rotation[2] = p->r[j][2];
        }
    }
    return NULL;
}

/* GEO_ASM(joint, e64t_geo_joint_tr) + the joint's GEO_TRANSLATE_ROTATE (a `lean` rig, build.mjs): one matrix a joint */
Gfx *e64t_geo_joint_tr(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNodeTranslationRotation *tr = (struct GraphNodeTranslationRotation *) node->next;
        struct TPose *p = drawn_pose();
        s32 j = gen->parameter;
        if (p != NULL && j >= 0 && j < J_COUNT && tr != NULL) {
            tr->rotation[0] = p->r[j][0];
            tr->rotation[1] = p->r[j][1];
            tr->rotation[2] = p->r[j][2];
        }
    }
    return NULL;
}

/* GEO_ASM(base height, e64t_geo_lift) + the root's GEO_TRANSLATE_NODE: the hips' height (a crouch, sitting) */
Gfx *e64t_geo_lift(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNodeTranslation *tr = (struct GraphNodeTranslation *) node->next;
        struct TPose *p = drawn_pose();
        if (p != NULL && tr != NULL) {
            tr->translation[1] = (s16) ((s16) gen->parameter + p->lift);
        }
    }
    return NULL;
}

Gfx *e64t_geo_flash(UNUSED s32 callContext, UNUSED struct GraphNode *node, UNUSED void *context) {
    return NULL;
}

/* GEO_ASM(k, e64t_geo_show) + a GEO_SCALE node over a switched part (a sabre in the fist, one in its sheath): the
   branch is drawn unless bit k of the pose's `hide` is set */
Gfx *e64t_geo_show(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNode *branch = node->next;
        struct TPose *p = drawn_pose();
        if (branch != NULL) {
            if (p != NULL && (p->hide & (1 << gen->parameter))) {
                branch->flags &= ~GRAPH_RENDER_ACTIVE;
            } else {
                branch->flags |= GRAPH_RENDER_ACTIVE;
            }
        }
    }
    return NULL;
}

/* GEO_ASM(k, e64t_geo_tint), where a costumed rig's drawing order enters part group k (0 upper, 1 lower, 2 straps): the
   costume's colours for its `grad` materials (kit.mjs: ENV + (PRIM - ENV) x shade -- latex, skin, denim) */
Gfx *e64t_geo_tint(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct TPose *p = drawn_pose();
        const u8 *c;
        Gfx *dl = alloc_display_list(3 * sizeof(Gfx)), *g = dl;
        if (dl == NULL || p == NULL) {
            return NULL;
        }
        c = t_costume_pal[p->costume][gen->parameter];
        gDPSetPrimColor(g++, 0, 0, c[0], c[1], c[2], 255);
        gDPSetEnvColor(g++, c[3], c[4], c[5], 255);
        gSPEndDisplayList(g);
        gen->fnNode.node.flags = (gen->fnNode.node.flags & 0xFF) | (LAYER_OPAQUE << 8);
        return dl;
    }
    return NULL;
}

/* GEO_ASM(mask, e64t_geo_costume) + a GEO_SCALE node over a costume's part (its mask, its helmet): drawn when the
   pose's costume is in the mask */
Gfx *e64t_geo_costume(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNode *branch = node->next;
        struct TPose *p = drawn_pose();
        if (branch != NULL) {
            if (p != NULL && ((gen->parameter >> p->costume) & 1)) {
                branch->flags |= GRAPH_RENDER_ACTIVE;
            } else {
                branch->flags &= ~GRAPH_RENDER_ACTIVE;
            }
        }
    }
    return NULL;
}

/* GEO_ASM(at, e64t_geo_lod) before a rig's two GEO_RENDER_RANGE trees (build.mjs: the near fighter, the far one past
   `at`): a fallen fighter left lying where it fell (the pose's `body`) is the far one at any distance -- the shared
   nodes' ranges set for each rig as it is drawn */
Gfx *e64t_geo_lod(s32 callContext, struct GraphNode *node, UNUSED void *context) {
    if (callContext == GEO_CONTEXT_RENDER) {
        struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
        struct GraphNodeLevelOfDetail *nearR = (struct GraphNodeLevelOfDetail *) node->next;
        struct GraphNodeLevelOfDetail *farR = nearR != NULL ? (struct GraphNodeLevelOfDetail *) nearR->node.next : NULL;
        struct TPose *p = drawn_pose();
        s32 body = p != NULL && p->body;
        if (farR != NULL && nearR->node.type == GRAPH_NODE_TYPE_LEVEL_OF_DETAIL
            && farR->node.type == GRAPH_NODE_TYPE_LEVEL_OF_DETAIL) {
            nearR->maxDistance = body ? -32768 : (s16) gen->parameter;
            farR->minDistance = body ? -32768 : (s16) gen->parameter;
        }
    }
    return NULL;
}

/* ------------------------------------------------------------------------------------ poses
   Angles: x = pitch (+ tips the joint's -y end forward to +z for the limbs as built: hanging down), y = yaw,
   z = roll (+ swings a hanging limb out to -x). Limbs hang down (-y) from their joints in the model. */

#define DEG(d) ((s16) ((d) * 182.044f))

void t_pose_rest(struct TPose *p) {
    s32 j;
    for (j = 0; j < J_COUNT; j++) {
        p->r[j][0] = p->r[j][1] = p->r[j][2] = 0;
    }
    p->lift = 0.0f;
    // arms a little out from the body, elbows soft
    p->r[J_LARM][2] = DEG(-8);
    p->r[J_RARM][2] = DEG(8);
    p->r[J_LFORE][0] = DEG(-10);
    p->r[J_RFORE][0] = DEG(-10);
}

/* a walk / run cycle: phase in turns, amount 0..1 (0 stands, 1 runs) */
void t_pose_walk(struct TPose *p, f32 phase, f32 amount) {
    s16 a = (s16) (phase * 65536.0f);
    f32 s = sins(a), c = coss(a);
    f32 legs = 32.0f * amount, arms = 28.0f * amount;

    t_pose_rest(p);
    p->r[J_LLEG][0] = DEG(-legs * s);
    p->r[J_RLEG][0] = DEG(legs * s);
    // the knee bends on the way forward
    p->r[J_LSHIN][0] = DEG(legs * 1.1f * MAX(0.0f, c));
    p->r[J_RSHIN][0] = DEG(legs * 1.1f * MAX(0.0f, -c));
    p->r[J_LARM][0] = DEG(arms * s);
    p->r[J_RARM][0] = DEG(-arms * s);
    p->r[J_LFORE][0] = DEG(-20 - 25 * amount);
    p->r[J_RFORE][0] = DEG(-20 - 25 * amount);
    p->r[J_TORSO][0] = DEG(6 * amount);
    p->r[J_TORSO][1] = DEG(6 * amount * s);
    p->lift = -12.0f * amount * ABS(c);
}

/* a punch: t 0..1 (wind-up to 0.4, the blow to 0.6, back) */
void t_pose_punch(struct TPose *p, f32 t, s32 right) {
    s32 arm = right ? J_RARM : J_LARM, fore = right ? J_RFORE : J_LFORE;
    f32 k;
    t_pose_rest(p);
    if (t < 0.4f) {
        k = t / 0.4f;
        p->r[arm][0] = DEG(30 * k);
        p->r[fore][0] = DEG(-110 * k);
        p->r[J_TORSO][1] = DEG((right ? 25 : -25) * k);
    } else if (t < 0.6f) {
        k = (t - 0.4f) / 0.2f;
        p->r[arm][0] = DEG(30 - 120 * k);
        p->r[fore][0] = DEG(-110 + 105 * k);
        p->r[J_TORSO][1] = DEG((right ? 25 : -25) * (1.0f - 2.0f * k));
        p->r[J_TORSO][0] = DEG(12 * k);
    } else {
        k = 1.0f - (t - 0.6f) / 0.4f;
        p->r[arm][0] = DEG(-90 * k);
        p->r[fore][0] = DEG(-5 * k - 10);
        p->r[J_TORSO][1] = DEG((right ? -25 : 25) * k);
        p->r[J_TORSO][0] = DEG(12 * k);
    }
    p->r[J_LLEG][0] = DEG(-15);
    p->r[J_RLEG][0] = DEG(15);
}

/* a two-handed swing over the head and down (the cult guards' staff, Moloch's slam): t 0..1 */
void t_pose_swing(struct TPose *p, f32 t) {
    f32 a;
    t_pose_rest(p);
    if (t < 0.55f) {
        a = -170.0f * (t / 0.55f);                       // up over the head
    } else if (t < 0.7f) {
        a = -170.0f + 200.0f * ((t - 0.55f) / 0.15f);    // the blow
    } else {
        a = 30.0f * (1.0f - (t - 0.7f) / 0.3f);
    }
    p->r[J_LARM][0] = p->r[J_RARM][0] = DEG(a);
    p->r[J_LARM][2] = DEG(-15);
    p->r[J_RARM][2] = DEG(15);
    p->r[J_LFORE][0] = p->r[J_RFORE][0] = DEG(-20);
    p->r[J_TORSO][0] = DEG(t < 0.55f ? -12.0f * (t / 0.55f) : 20.0f * (t < 0.7f ? 1.0f : 1.0f - (t - 0.7f) / 0.3f));
    p->r[J_LLEG][0] = DEG(-12);
    p->r[J_RLEG][0] = DEG(12);
}

/* hit: thrown back, arms up (t 0..1 fades out) */
void t_pose_hurt(struct TPose *p, f32 t) {
    f32 k = 1.0f - t;
    t_pose_rest(p);
    p->r[J_TORSO][0] = DEG(-28 * k);
    p->r[J_HEAD][0] = DEG(-20 * k);
    p->r[J_LARM][0] = DEG(-60 * k);
    p->r[J_RARM][0] = DEG(-50 * k);
    p->r[J_LARM][2] = DEG(-40 * k);
    p->r[J_RARM][2] = DEG(40 * k);
    p->r[J_LLEG][0] = DEG(-20 * k);
    p->r[J_RSHIN][0] = DEG(30 * k);
}

/* knocked flat on the back: t 0..1 (the root tips over, the limbs splay) */
void t_pose_down(struct TPose *p, f32 t) {
    t_pose_rest(p);
    p->r[J_ROOT][0] = DEG(-88 * t);
    p->lift = -80.0f * t;
    p->r[J_LARM][2] = DEG(-70 * t);
    p->r[J_RARM][2] = DEG(70 * t);
    p->r[J_LLEG][2] = DEG(-15 * t);
    p->r[J_RLEG][2] = DEG(15 * t);
    p->r[J_HEAD][1] = DEG(30 * t);
}
