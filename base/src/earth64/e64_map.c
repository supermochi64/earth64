/**
 * Earth 64: the radar (a round minimap in the bottom-left corner, every frame) and the big map of the pause screen.
 * docs/knowledge/engineering/minimap.md has the design, the formats, the costs and the per-emulator gotchas.
 *
 * The map itself is painted at generation time (web/js/n64/minimap.js): CI8 tiles of 32 x 32 texels (1 texel
 * overlap) with one 256-colour TLUT; level 0 covers the level in <= 8 x 8 tiles and lives in the blob's RAM part,
 * level 1 has twice the texels and stays in the ROM until the game is paused (then it is DMA'd into a piece borrowed
 * from the page cache, while the world is not drawn).
 *
 * Drawing: textured triangles in the HUD's orthographic view (a 1/4 scale in the modelview, so the vertices are in
 * quarter pixels: the RDP's own precision, no jitter while the radar turns). The radar's tiles are clipped to its
 * circle on the CPU (an inscribed 48-gon, Sutherland-Hodgman), so it works the same in every emulator: no
 * framebuffer, depth or combiner tricks. Blips, the arrow, the rim are vertex-coloured triangles.
 */
#include <ultra64.h>

#include "sm64.h"
#include "behavior_data.h"
#include "model_ids.h"
#include "object_fields.h"
#include "audio/external.h"
#include "engine/math_util.h"
#include "engine/graph_node.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/ingame_menu.h"
#include "game/level_update.h"
#include "game/memory.h"
#include "game/object_list_processor.h"
#include "game/save_file.h"
#include "game/segment2.h"
#include "e64.h"
#include "e64_cworld.h"
#include "e64_hud.h"

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
extern u8 gDialogCharWidths[256];                    // (ingame_menu.c)

struct E64MapState gE64Map;

/* a seamless world (e64_world.c): the map is in world units, the game in the frame (world = frame + the frame's
   centre); its border is in E64World (the map's own s16 half sizes cannot hold it) */
static inline f32 wx(f32 x) {
    return gE64World.on ? x + gE64World.cx : x;
}
static inline f32 wz(f32 z) {
    return gE64World.on ? z + gE64World.cz : z;
}
static f32 border_x(const struct E64Map *map) {
    const struct E64Header *h = gE64.header;
    if (gE64World.on && h != NULL && h->world != 0) {
        return (f32) ((const struct E64World *) segmented_to_virtual((void *) h->world))->borderX;
    }
    return map->borderX;
}
static f32 border_z(const struct E64Map *map) {
    const struct E64Header *h = gE64.header;
    if (gE64World.on && h != NULL && h->world != 0) {
        return (f32) ((const struct E64World *) segmented_to_virtual((void *) h->world))->borderZ;
    }
    return map->borderZ;
}

#define CLAMP(v, lo, hi) ((v) < (lo) ? (lo) : (v) > (hi) ? (hi) : (v))

/* ------------------------------------------------------------------------------------ the look */

/* (Dec 2026: the minimap made smaller, to take less space: 62 % of its old size, its
   frame's outer edge on the compact HUD's grid, e64_hud.h: the left margin and the bottom edge; the same range of the
   world, so the same tiles) */
#define RAD_HW   26.0f      // the radar: a rounded rectangle, its half sizes and centre (screen pixels, y down)
#define RAD_HH   20.0f
#define RAD_RC   4.5f       // corner radius (inside the frame)
#define RAD_FW   2.0f       // the frame's width
#define RAD_CX   (HUD_LEFT_X + RAD_FW + RAD_HW)
#define RAD_CY   (HUD_BOTTOM_Y - 3.0f - RAD_FW - RAD_HH)   // (its soft shadow down to the bottom edge)
#define RAD_DIAG 1.27f      // sqrt(HW^2 + HH^2) / HW: the world radius that covers the rectangle
#define CN       48         // the circle's polygon
#define R_WALK   4600.0f    // radar range (units) standing / walking ...
#define R_FAST   9800.0f    // ... and at car speed
#define R_CW_WALK 7000.0f   // ... outside a continuous world's core (its map: 576 units a texel)
#define R_CW_FAST 12000.0f
#define BIG_TOP  36.0f      // the big map's header and footer bands: their words inside the title-safe area
#define BIG_BOT  200.0f     // (~10 % in from each edge: x 20 .. 300, y 20 .. 216; the menus' scissor is 8 .. 232)

static const u8 cVoid[3] = { 24, 30, 38 };
static const u8 cBlack[3] = { 0, 0, 0 };
static const u8 cWhite[3] = { 255, 255, 255 };
static const u8 cRim[3] = { 18, 20, 24 };
static const u8 cRimLight[3] = { 190, 198, 208 };
static const u8 cStar[3] = { 255, 212, 36 };
static const u8 cRed[3] = { 236, 44, 44 };
static const u8 cPanel[3] = { 12, 15, 20 };

/* ------------------------------------------------------------------------------------ triangles */

#define BMAXV 32
static Vtx sBV[BMAXV];
static u8 sBT[BMAXV * 2][3];
static s32 sBNV, sBNT;
static f32 sCos[CN], sSin[CN];
static s32 sTrigReady;

static void trig_init(void) {
    s32 k;
    if (sTrigReady) {
        return;
    }
    for (k = 0; k < CN; k++) {
        s16 a = (s16) (s32) (k * (65536 / CN));
        sCos[k] = coss(a);
        sSin[k] = sins(a);
    }
    sTrigReady = TRUE;
}

/* recording into a static display list (the radar's fixed parts, built once): its vertices go here */
static Vtx *sRecVtx;
static s32 sRecN, sRecMax;

static void b_flush(void) {
    Vtx *v;
    s32 i;
    if (sBNV == 0) {
        return;
    }
    if (sRecVtx != NULL) {
        v = sRecN + sBNV <= sRecMax ? sRecVtx + sRecN : NULL;
        sRecN += sBNV;
    } else {
        v = alloc_display_list(sizeof(Vtx) * sBNV);
    }
    if (v != NULL) {
        bcopy(sBV, v, sizeof(Vtx) * sBNV);
        gSPVertex(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(v), sBNV, 0);
        for (i = 0; i + 1 < sBNT; i += 2) {
            gSP2Triangles(gDisplayListHead++, sBT[i][0], sBT[i][1], sBT[i][2], 0, sBT[i + 1][0], sBT[i + 1][1], sBT[i + 1][2], 0);
        }
        if (i < sBNT) {
            gSP1Triangle(gDisplayListHead++, sBT[i][0], sBT[i][1], sBT[i][2], 0);
        }
    }
    sBNV = sBNT = 0;
}

/* room for nv vertices and nt triangles in this batch -> the first new vertex's index */
static s32 b_room(s32 nv, s32 nt) {
    if (sBNV + nv > BMAXV || sBNT + nt > BMAXV * 2) {
        b_flush();
    }
    return sBNV;
}

/* a vertex at screen pixel (x, y) (y down), texel (s, t), colour + alpha */
static void b_v(f32 x, f32 y, f32 s, f32 t, const u8 *c, s32 a) {
    Vtx *v = &sBV[sBNV++];
    v->v.ob[0] = (s16) (x * 4.0f + (x >= 0.0f ? 0.5f : -0.5f));
    v->v.ob[1] = (s16) ((SCREEN_HEIGHT - y) * 4.0f + 0.5f);
    v->v.ob[2] = 0;
    v->v.flag = 0;
    v->v.tc[0] = (s16) (s * 32.0f);
    v->v.tc[1] = (s16) (t * 32.0f);
    v->v.cn[0] = c[0];
    v->v.cn[1] = c[1];
    v->v.cn[2] = c[2];
    v->v.cn[3] = (u8) a;
}

static void b_t(s32 a, s32 b, s32 c) {
    sBT[sBNT][0] = a;
    sBT[sBNT][1] = b;
    sBT[sBNT][2] = c;
    sBNT++;
}

/* a convex polygon (fan from its first point) */
static void poly(const f32 *xy, s32 n, const u8 *c, s32 a) {
    s32 i, v0;
    if (n < 3 || n > BMAXV) {
        return;
    }
    v0 = b_room(n, n - 2);
    for (i = 0; i < n; i++) {
        b_v(xy[2 * i], xy[2 * i + 1], 0, 0, c, a);
    }
    for (i = 1; i + 1 < n; i++) {
        b_t(v0, v0 + i, v0 + i + 1);
    }
}

static void quad(f32 x0, f32 y0, f32 x1, f32 y1, const u8 *c, s32 a) {
    f32 xy[8];
    xy[0] = x0, xy[1] = y0, xy[2] = x1, xy[3] = y0, xy[4] = x1, xy[5] = y1, xy[6] = x0, xy[7] = y1;
    poly(xy, 4, c, a);
}

/* a quad with a vertical colour gradient (top colour / alpha, bottom colour / alpha) */
static void quad_v(f32 x0, f32 y0, f32 x1, f32 y1, const u8 *c0, s32 a0, const u8 *c1, s32 a1) {
    s32 v0 = b_room(4, 2);
    b_v(x0, y0, 0, 0, c0, a0);
    b_v(x1, y0, 0, 0, c0, a0);
    b_v(x1, y1, 0, 0, c1, a1);
    b_v(x0, y1, 0, 0, c1, a1);
    b_t(v0, v0 + 1, v0 + 2);
    b_t(v0, v0 + 2, v0 + 3);
}

/* a thick line */
static void line(f32 x0, f32 y0, f32 x1, f32 y1, f32 w, const u8 *c, s32 a) {
    f32 dx = x1 - x0, dy = y1 - y0, l = sqrtf(dx * dx + dy * dy), xy[8];
    if (l < 0.001f) {
        return;
    }
    dx *= 0.5f * w / l, dy *= 0.5f * w / l;
    xy[0] = x0 - dy, xy[1] = y0 + dx, xy[2] = x1 - dy, xy[3] = y1 + dx;
    xy[4] = x1 + dy, xy[5] = y1 - dx, xy[6] = x0 + dy, xy[7] = y0 - dx;
    poly(xy, 4, c, a);
}

/* a disc (n segments of the circle table: CN / step), as fans of <= 24 segments (a batch holds 32 vertices) */
static void disc(f32 cx, f32 cy, f32 r, const u8 *c, s32 a, s32 step) {
    s32 n = CN / step, k0, k, m, v0;
    for (k0 = 0; k0 < n; k0 += 24) {
        m = MIN(24, n - k0);
        v0 = b_room(m + 2, m);
        b_v(cx, cy, 0, 0, c, a);
        for (k = 0; k <= m; k++) {
            s32 kk = ((k0 + k) % n) * step;
            b_v(cx + r * sCos[kk], cy + r * sSin[kk], 0, 0, c, a);
        }
        for (k = 0; k < m; k++) {
            b_t(v0, v0 + 1 + k, v0 + 2 + k);
        }
    }
}

/* a ring from r0 (colour c0, alpha a0) to r1 (c1, a1): its quads in batches */
static void ring(f32 cx, f32 cy, f32 r0, f32 r1, const u8 *c0, s32 a0, const u8 *c1, s32 a1, s32 step) {
    s32 k, n = CN / step;
    for (k = 0; k < n; k++) {
        s32 k0 = k * step, k1 = ((k + 1) % n) * step, v0 = b_room(4, 2);
        b_v(cx + r0 * sCos[k0], cy + r0 * sSin[k0], 0, 0, c0, a0);
        b_v(cx + r1 * sCos[k0], cy + r1 * sSin[k0], 0, 0, c1, a1);
        b_v(cx + r1 * sCos[k1], cy + r1 * sSin[k1], 0, 0, c1, a1);
        b_v(cx + r0 * sCos[k1], cy + r0 * sSin[k1], 0, 0, c0, a0);
        b_t(v0, v0 + 1, v0 + 2);
        b_t(v0, v0 + 2, v0 + 3);
    }
}

/* ------------------------------------------------------------------------------------ render states */

static Mtx *sQuarter;

/* untextured, vertex colour + alpha, no depth (the modelview scale 1/4: vertices in quarter pixels) */
static void st_begin(void) {
    sQuarter = alloc_display_list(sizeof(Mtx));
    if (sQuarter != NULL) {
        guScale(sQuarter, 0.25f, 0.25f, 1.0f);
        gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(sQuarter), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    }
    gDPPipeSync(gDisplayListHead++);
    gDPSetCycleType(gDisplayListHead++, G_CYC_1CYCLE);
    gSPClearGeometryMode(gDisplayListHead++, G_LIGHTING | G_CULL_BOTH | G_ZBUFFER | G_FOG | G_TEXTURE_GEN | G_TEXTURE_GEN_LINEAR);
    gSPSetGeometryMode(gDisplayListHead++, G_SHADE | G_SHADING_SMOOTH);
    gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_NONE);
    gDPSetCombineMode(gDisplayListHead++, G_CC_SHADE, G_CC_SHADE);
    gDPSetRenderMode(gDisplayListHead++, G_RM_XLU_SURF, G_RM_XLU_SURF2);
}

static void st_shapes(void) {
    b_flush();
    gDPPipeSync(gDisplayListHead++);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_PERSP);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_BILERP);
    gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_NONE);
    gDPSetCombineMode(gDisplayListHead++, G_CC_SHADE, G_CC_SHADE);
    gDPSetRenderMode(gDisplayListHead++, G_RM_XLU_SURF, G_RM_XLU_SURF2);
}

/* the map's tiles: CI8 + the 256-colour TLUT, bilinear, opaque */
static void st_map(const struct E64Map *map) {
    b_flush();
    gDPPipeSync(gDisplayListHead++);
    gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
    gDPSetCombineMode(gDisplayListHead++, G_CC_DECALRGB, G_CC_DECALRGB);
    gDPSetRenderMode(gDisplayListHead++, G_RM_OPA_SURF, G_RM_OPA_SURF2);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_BILERP);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_PERSP);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_RGBA16);
    gDPLoadTLUT_pal256(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(segmented_to_virtual((void *) map->tlut)));
}

static void load_tile(const u8 *tex) {
    b_flush();
    gDPLoadTextureBlock(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(tex), G_IM_FMT_CI, G_IM_SIZ_8b, 32, 32, 0,
                        G_TX_CLAMP | G_TX_NOMIRROR, G_TX_CLAMP | G_TX_NOMIRROR, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
}

/* back to what the HUD / menus expect */
static void st_end(void) {
    b_flush();
    gDPPipeSync(gDisplayListHead++);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_NONE);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_BILERP);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_PERSP);
    gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetCombineMode(gDisplayListHead++, G_CC_SHADE, G_CC_SHADE);
    gDPSetRenderMode(gDisplayListHead++, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2);
    gSPSetGeometryMode(gDisplayListHead++, G_ZBUFFER | G_SHADE | G_SHADING_SMOOTH | G_CULL_BACK | G_LIGHTING);
    gDPSetEnvColor(gDisplayListHead++, 255, 255, 255, 255);
    if (sQuarter != NULL) {
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
        sQuarter = NULL;
    }
}

/* ------------------------------------------------------------------------------------ text (the menu font) */

/* ASCII -> the game's text, with a few symbols: '*' star, '/' slash, ':' colon, and the button glyphs
   \x01 [A], \x02 [B], \x03 [C], \x04 [Z], \x05 [R], \x06 up, \x07 down */
static void enc(u8 *dst, const char *src, s32 max) {
    s32 i;
    for (i = 0; i < max - 1 && src[i] != '\0'; i++) {
        char ch = src[i];
        u8 v = 0x9E;
        if (ch >= '0' && ch <= '9') v = ch - '0';
        else if (ch >= 'A' && ch <= 'Z') v = 0x0A + ch - 'A';
        else if (ch >= 'a' && ch <= 'z') v = 0x24 + ch - 'a';
        else if (ch == '\'') v = 0x3E;
        else if (ch == '.') v = 0x3F;
        else if (ch == ',') v = 0x6F;
        else if (ch == '-') v = 0x9F;
        else if (ch == '*') v = 0xFA;
        else if (ch == '/') v = 0xD0;
        else if (ch == ':') v = 0xE6;
        else if (ch == '!') v = 0xF2;
        else if (ch == '&') v = 0xE5;
        else if (ch >= 1 && ch <= 5) v = 0x54 + ch - 1;
        else if (ch == 6) v = 0x50;
        else if (ch == 7) v = 0x51;
        dst[i] = v;
    }
    dst[i] = 0xFF;
}

static s32 text_width(const u8 *s) {
    s32 w = 0;
    while (*s != 0xFF) {
        w += gDialogCharWidths[*s++];
    }
    return w;
}

/* text at (x, y) (screen pixels, y down = the text's top), with a 1 px shadow */
static void text_at(s32 x, s32 y, const u8 *s, const u8 *c, s32 a) {
    s32 yy = SCREEN_HEIGHT - y - 10;
    gDPSetEnvColor(gDisplayListHead++, 0, 0, 0, a * 3 / 4);
    print_generic_string(x + 1, yy - 1, s);
    gDPSetEnvColor(gDisplayListHead++, c[0], c[1], c[2], a);
    print_generic_string(x, yy, s);
}

static void texts_begin(void) {
    b_flush();
    gSPDisplayList(gDisplayListHead++, dl_ia_text_begin);
}

static void texts_end(void) {
    gSPDisplayList(gDisplayListHead++, dl_ia_text_end);
}

/* ------------------------------------------------------------------------------------ the map's data */

static const struct E64Map *map_get(void) {
    const struct E64Header *h = gE64.header;
    if (h == NULL || gE64.loaded != 1 || h->version < 3 || h->map == 0 || (h->map >> 24) != E64_BLOB_SEGMENT) {
        return NULL;
    }
    {
        const struct E64Map *m = segmented_to_virtual((void *) h->map);
        if ((m->version != 1 && m->version != 2) || m->tile != 32 || m->level[0].nx == 0 || m->level[0].nx > 16 || m->level[0].nz > 16) {
            return NULL;
        }
        return m;
    }
}

/* what is on the map: stars, red coins, cars (scanned from the object pool, once a frame) */
#define MAX_BLIPS 24
struct Blip {
    f32 x, y, z;
    s16 yaw;
    u8 kind;    // 0 star, 1 collected star, 2 red coin, 3 car
    u8 pad;
};
static struct Blip sBlips[MAX_BLIPS];
static s32 sBlipCount, sStarTotal;
static u32 sScanFrame = 0xFFFFFFFF;

static void scan_objects(void) {
    const BehaviorScript *bStar = segmented_to_virtual(bhvStar), *bStarSpawn = segmented_to_virtual(bhvStarSpawnCoordinates);
    const BehaviorScript *bRed = segmented_to_virtual(bhvRedCoin), *bCar = segmented_to_virtual(bhvE64Car);
    const BehaviorScript *bHidden = segmented_to_virtual(bhvHiddenRedCoinStar);
    struct GraphNode *ghost = gLoadedGraphNodes[MODEL_TRANSPARENT_STAR];
    s32 i, n = 0, stars = 0, red = 0;

    // (every 4th frame: the blips stand still -- the one car that moves is the one Mario drives, not a blip)
    if (sScanFrame != 0xFFFFFFFF && gGlobalTimer - sScanFrame < 4 && gGlobalTimer >= sScanFrame) {
        return;
    }
    sScanFrame = gGlobalTimer;
    for (i = 0; i < OBJECT_POOL_CAPACITY; i++) {
        struct Object *ob = &gObjectPool[i];
        s32 kind = -1;
        if (!(ob->activeFlags & ACTIVE_FLAG_ACTIVE)) {
            continue;
        }
        if (ob->behavior == bStar || ob->behavior == bStarSpawn) {
            kind = (ghost != NULL && ob->header.gfx.sharedChild == ghost) ? 1 : 0;
            stars++;
        } else if (ob->behavior == bHidden) {
            red = 1;
        } else if (ob->behavior == bRed) {
            kind = 2;
        } else if (ob->behavior == bCar) {
            kind = 3;
            if (gMarioState->action == ACT_E64_DRIVE && ob == e64_car_object()) {
                kind = -1; // (the car Mario drives is the arrow)
            }
        }
        if (kind >= 0 && n < MAX_BLIPS) {
            sBlips[n].x = wx(ob->oPosX), sBlips[n].y = ob->oPosY, sBlips[n].z = wz(ob->oPosZ);
            sBlips[n].yaw = ob->oFaceAngleYaw;
            sBlips[n].kind = kind;
            n++;
        }
    }
    sBlipCount = n;
    sStarTotal = stars + red;
}

/* ------------------------------------------------------------------------------------ icons

   The blips, Mario's arrow, the markers and the N are the HUD kit's vector icons (e64_hud.c hud_map_icon: recorded
   once, replayed moved / scaled / turned; the N in the counters' TITLE style): sharp at 1280 x 960 in every plugin.
   (Until 2026-12-09 the radar's were texture rectangles from a 64 x 16 RGBA32 atlas: the plugins sample those at
   320 x 240, so every blip and the N came out as 4 x 4 blocks.) */

#define N_CAP 5.8f          // the radar's N: its cap height (Fredoka Bold, SMALL)

/* a direction in the world (x, z) -> on the radar's screen (unit) */
static void radar_dir(f32 hx, f32 hz, f32 *ux, f32 *uy);

/* an upright N, centred on (x, y): white with a dark outline and a soft shadow (no plate: the HUD's rule) */
static void letter_n(f32 x, f32 y, f32 cap) {
    hud_text(E64F_SMALL, x, y - cap * 0.5f, cap, HUD_CENTER, "N", &gHudTitle);
}

/* ------------------------------------------------------------------------------------ the radar */

struct PV {
    f32 x, y, s, t;
};

static void emit_poly(const struct PV *p, s32 n) {
    s32 i, v0;
    if (n < 3) {
        return;
    }
    if (n > BMAXV) {
        n = BMAXV;
    }
    v0 = b_room(n, n - 2);
    for (i = 0; i < n; i++) {
        b_v(p[i].x, p[i].y, p[i].s, p[i].t, cWhite, 255);
    }
    for (i = 1; i + 1 < n; i++) {
        b_t(v0, v0 + i, v0 + i + 1);
    }
}

/* world (x, z) -> radar screen; fwd = the map's up direction, right = its right */
static f32 sMX, sMZ, sFX, sFZ, sRX, sRZ, sK;

static void dx_norm(f32 *x, f32 *y) {
    f32 l = sqrtf(*x * *x + *y * *y);
    if (l < 1e-4f) {
        *x = 0.0f, *y = -1.0f;
    } else {
        *x /= l, *y /= l;
    }
}

static void to_radar(f32 x, f32 z, f32 *sx, f32 *sy) {
    f32 dx = x - sMX, dz = z - sMZ;
    *sx = RAD_CX + sK * (dx * sRX + dz * sRZ);
    *sy = RAD_CY - sK * (dx * sFX + dz * sFZ);
}

/* The map's tiles as turned quads, cut to the radar's rectangle by the RDP's scissor (free, the same in every
   emulator); the frame drawn over it rounds the corners. (A round radar cut on the CPU cost ~1.1 ms a frame in ares:
   Sutherland-Hodgman against a 20-gon for every edge tile.) */
/* ------------------------------------------------------------------------------------ tile caches

   A map with a fine level (version 2: a big level, a world) keeps it in ROM; the radar reads the tiles around Mario
   into a small cache (allocated before the page cache), the pause map into one borrowed from the page cache. A slot
   a display list still reads (this frame's or the last one's: the RDP may be drawing it) is never overwritten. */
#define RADAR_CACHE 40
#define PAUSE_CACHE 112
#define TC_MAX 128          // (the slots a cache can have)
#define CW_PAUSE_CACHE 128  // the continuous world's tiles on the pause map
#define RADAR_LOADS 6       // tiles read from ROM a frame (1 KB each, ~0.15 ms; a coded one counts 2)
#define PAUSE_LOADS 24
struct TCache {
    u8 *mem;
    s32 n;
    s32 key[TC_MAX];        // (level << 16) | tile, -1 empty (levels 8.. the continuous world's)
    u32 used[TC_MAX];       // gGlobalTimer of its last use
};
static struct TCache sRC, sPC, sWC;

static void tc_reset(struct TCache *c, u8 *mem, s32 n) {
    s32 i;
    c->mem = mem;
    c->n = mem != NULL ? MIN(n, TC_MAX) : 0;
    for (i = 0; i < TC_MAX; i++) {
        c->key[i] = -1, c->used[i] = 0;
    }
}

static const struct E64MapLevel *map_level(const struct E64Map *map, s32 li) {
    return li == 2 ? &map->fine : &map->level[li];
}

/* ------------------------------------------------------------------------------------ the continuous world's map

   A continuous world (e64_cworld.c) carries a map of its whole area (web/js/n64/cwmap.js, header 0x50): levels of
   CI8 tiles (32 x 32, 31 new texels a tile like the core's) with one TLUT, every tile coded ("E64Z": LZ77 + static
   canonical Huffman codes shared by the block, decoded here with one 2^11 table per alphabet). The core keeps its own
   map; this one is drawn under it and everywhere outside it. */
#define CW_LEVELS 8
#define Z_BITS 11
#define Z_NLIT (256 + 29)
#define Z_NDIST (8 + 20)
struct CwLevel {
    f32 upt, minX, minZ;    // texel 0's centre (world units)
    u16 nx, nz;
    u32 index;              // block offset of the tiles' entries (8 bytes: u32 data, u16 bytes, u8 kind, u8 colour)
};
struct CwHead {
    char magic[4];          // 'E64W'
    u16 version, levels;    // 1; levels (0 the coarsest)
    u32 tlut;               // block offset of u16[256]
    f32 metersPerUnit;
    s32 borderX, borderZ;   // the world's half sizes
    s32 coreX0, coreZ0, coreX1, coreZ1; // the core's rectangle (world units)
    u32 tilesBytes, zTables;// the coded tiles' bytes; block offset of u8 litLen[Z_NLIT], distLen[Z_NDIST]
    struct CwLevel level[CW_LEVELS];
};
static struct CwHead sCwH;
static s32 sCwOn;           // the map block is there and in RAM
static u32 sCwRom;          // its ROM address
static u16 *sCwTlut, *sZLit, *sZDist;
static u8 *sCwStage;
static u8 sCwEntry[16] __attribute__((aligned(16)));
static const u8 sLExt[29] = { 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0 };
static const u16 sLBase[29] = { 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258 };
static const u8 sDSpec[8] = { 1, 32, 31, 33, 2, 64, 3, 30 };
static const u16 sDBase[20] = { 1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769 };
static const u8 sDExt[20] = { 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8 };

/* the decode table of an alphabet from its code lengths (canonical codes, MSB first): entry = symbol << 4 | length */
static void z_table(const u8 *len, s32 n, u16 *t) {
    s32 l, s, k;
    u32 c = 0;
    bzero(t, sizeof(u16) << Z_BITS);
    for (l = 1; l <= Z_BITS; l++) {
        for (s = 0; s < n; s++) {
            if (len[s] == l) {
                u32 a = c << (Z_BITS - l);
                for (k = 0; k < (1 << (Z_BITS - l)); k++) {
                    t[a + k] = (u16) ((s << 4) | l);
                }
                c++;
            }
        }
        c <<= 1;
    }
}

/* a coded tile (n bytes) -> 1024 texels */
static void z_decode(const u8 *p, u32 n, u8 *out) {
    const u8 *end = p + n;
    u8 *o = out, *oe = out + 1024;
    u32 acc = 0, e;
    s32 cnt = 0, s, len, d;
#define Z_NEED(k) while (cnt < (k)) { acc = (acc << 8) | (p < end ? *p : 0); p++; cnt += 8; }
#define Z_TAKE(k, v) { Z_NEED(k); cnt -= (k); (v) = acc >> cnt; acc &= (1u << cnt) - 1; }
    while (o < oe) {
        Z_NEED(Z_BITS);
        e = sZLit[acc >> (cnt - Z_BITS)];
        if ((e & 15) == 0) {
            break; // (not a code: a broken tile)
        }
        cnt -= e & 15, acc &= (1u << cnt) - 1, s = e >> 4;
        if (s < 256) {
            *o++ = (u8) s;
            continue;
        }
        s -= 256;
        len = sLBase[s];
        if (sLExt[s] != 0) {
            u32 x;
            Z_TAKE(sLExt[s], x);
            len += x;
        }
        Z_NEED(Z_BITS);
        e = sZDist[acc >> (cnt - Z_BITS)];
        if ((e & 15) == 0) {
            break;
        }
        cnt -= e & 15, acc &= (1u << cnt) - 1, s = e >> 4;
        if (s < 8) {
            d = sDSpec[s];
        } else {
            d = sDBase[s - 8];
            if (sDExt[s - 8] != 0) {
                u32 x;
                Z_TAKE(sDExt[s - 8], x);
                d += x;
            }
        }
        if (o - d < out || o + len > oe) {
            break;
        }
        while (len-- > 0) {
            *o = o[-d];
            o++;
        }
    }
#undef Z_NEED
#undef Z_TAKE
}

/* tile idx of continuous level lv into dst (1024 bytes, 16-aligned) */
static void cw_tile(u8 *dst, s32 lv, s32 idx) {
    u32 at = sCwRom + sCwH.level[lv].index + idx * 8, off, size;
    dma_read(sCwEntry, (u8 *) at, (u8 *) (at + 8));
    off = (sCwEntry[0] << 24) | (sCwEntry[1] << 16) | (sCwEntry[2] << 8) | sCwEntry[3];
    size = (sCwEntry[4] << 8) | sCwEntry[5];
    if (sCwEntry[6] == 2 || size == 0 || size > 1024) {
        u32 v = (sCwEntry[6] == 2 ? sCwEntry[7] : 0) * 0x01010101u, *q = (u32 *) dst;
        s32 k;
        for (k = 0; k < 256; k++) {
            q[k] = v;
        }
        osWritebackDCache(dst, 1024);
    } else if (sCwEntry[6] == 0) {
        dma_read(dst, (u8 *) (sCwRom + off), (u8 *) (sCwRom + off + 1024));
    } else {
        dma_read(sCwStage, (u8 *) (sCwRom + off), (u8 *) (sCwRom + off + size));
        z_decode(sCwStage, size, dst);
        osWritebackDCache(dst, 1024);
    }
    gE64Map.cwLoads++;
}

/* tile `idx` of level li (1 or 2: the core's ROM levels; 8 + k: the continuous world's level k): its texels in the
   cache, read now if the frame's budget allows, or NULL. draw FALSE: a prefetch (the slot counts as unused since two
   frames: the first to go again) */
static const u8 *tc_get(struct TCache *c, const struct E64Map *map, s32 li, s32 idx, s32 *budget, s32 draw) {
    s32 k = (li << 16) | idx, i, best = -1;
    u32 now = gGlobalTimer, age = 0;
    for (i = 0; i < c->n; i++) {
        if (c->key[i] == k) {
            if (draw) {
                c->used[i] = now;
            }
            return c->mem + i * 1024;
        }
    }
    if (*budget <= 0) {
        return NULL;
    }
    for (i = 0; i < c->n; i++) {
        if (c->key[i] < 0) {
            best = i;
            break;
        }
        if (now - c->used[i] >= 2 && now - c->used[i] > age) {
            age = now - c->used[i], best = i;
        }
    }
    if (best < 0) {
        return NULL;
    }
    if (li >= 8) {
        *budget -= 2;
        cw_tile(c->mem + best * 1024, li - 8, idx);
    } else {
        u32 rom = E64_BLOB_ROM + map_level(map, li)->tiles + idx * 1024;
        (*budget)--;
        dma_read(c->mem + best * 1024, (u8 *) rom, (u8 *) (rom + 1024));
    }
    c->key[best] = k;
    c->used[best] = draw ? now : now - 2;
    gE64Map.tileLoads++;
    return c->mem + best * 1024;
}

/* the continuous world's map block: its head, the TLUT and the decode tables into RAM (~9 KB) */
static void cw_map_init(void) {
    u32 off = e64_cw_block(0x50);
    u8 *lens;
    s32 k;
    sCwOn = FALSE;
    if (off == 0) {
        return;
    }
    sCwRom = E64_BLOB_ROM + off;
    dma_read((u8 *) &sCwH, (u8 *) sCwRom, (u8 *) (sCwRom + sizeof(sCwH)));
    if (sCwH.magic[0] != 'E' || sCwH.magic[1] != '6' || sCwH.magic[2] != '4' || sCwH.magic[3] != 'W' || sCwH.version != 1
        || sCwH.levels == 0 || sCwH.levels > CW_LEVELS) {
        return;
    }
    for (k = 0; k < sCwH.levels; k++) {
        if (sCwH.level[k].nx == 0 || sCwH.level[k].nz == 0 || sCwH.level[k].upt <= 0.0f) {
            return;
        }
    }
    sCwTlut = main_pool_alloc(512, MEMORY_POOL_LEFT);
    sZLit = main_pool_alloc(2 * (2 << Z_BITS) + 1024 + 512, MEMORY_POOL_LEFT);
    if (sCwTlut == NULL || sZLit == NULL) {
        return;
    }
    sZDist = sZLit + (1 << Z_BITS);
    sCwStage = (u8 *) (sZDist + (1 << Z_BITS));
    dma_read((u8 *) sCwTlut, (u8 *) (sCwRom + sCwH.tlut), (u8 *) (sCwRom + sCwH.tlut + 512));
    // (the lengths through the stage)
    lens = sCwStage;
    dma_read(lens, (u8 *) (sCwRom + sCwH.zTables), (u8 *) (sCwRom + sCwH.zTables + Z_NLIT + Z_NDIST));
    z_table(lens, Z_NLIT, sZLit);
    z_table(lens + Z_NLIT, Z_NDIST, sZDist);
    if (sRC.n == 0) {
        tc_reset(&sRC, main_pool_alloc(RADAR_CACHE * 1024, MEMORY_POOL_LEFT), RADAR_CACHE);
    }
    sCwOn = sRC.n != 0;
}

void e64_map_cache_alloc(void) {
    const struct E64Map *map = map_get();
    tc_reset(&sRC, NULL, 0);
    tc_reset(&sPC, NULL, 0);
    tc_reset(&sWC, NULL, 0);
    sCwOn = FALSE;
    if (map != NULL && map->version == 2 && map->fine.nx != 0) {
        tc_reset(&sRC, main_pool_alloc(RADAR_CACHE * 1024, MEMORY_POOL_LEFT), RADAR_CACHE);
    }
    if (map != NULL) {
        cw_map_init();
    }
    gE64Map.cwOn = sCwOn;
}

/* the core's rectangle, `inset` units in (its map's border texels are void and an edge line: the continuous world's
   map shows there) */
static s32 core_rect(f32 inset, f32 *r) {
    if (!sCwOn) {
        return FALSE;
    }
    r[0] = sCwH.coreX0 + inset, r[1] = sCwH.coreZ0 + inset, r[2] = sCwH.coreX1 - inset, r[3] = sCwH.coreZ1 - inset;
    return TRUE;
}

/* a level's grid, the core's or the continuous world's */
struct TL {
    f32 upt, minX, minZ;
    s32 nx, nz;
    s32 li;                 // 0, 1, 2 the core's; 8 + k the continuous world's level k
    const u8 *ram;          // level 0: its tiles in RAM
};
static void tl_core(const struct E64Map *map, s32 li, struct TL *L) {
    const struct E64MapLevel *m = map_level(map, li);
    L->upt = m->upt, L->minX = m->minX, L->minZ = m->minZ, L->nx = m->nx, L->nz = m->nz, L->li = li;
    L->ram = li == 0 ? segmented_to_virtual((void *) m->tiles) : NULL;
}
static void tl_cw(s32 lv, struct TL *L) {
    const struct CwLevel *m = &sCwH.level[lv];
    L->upt = m->upt, L->minX = m->minX, L->minZ = m->minZ, L->nx = m->nx, L->nz = m->nz, L->li = 8 + lv, L->ram = NULL;
}

/* a tile's world rectangle and texel range cut to clip (x0 z0 x1 z1, or NULL) -> FALSE when nothing is left */
static s32 tile_cut(const struct TL *L, s32 i, s32 j, const f32 *clip, f32 *w, f32 *st) {
    f32 span = 31.0f * L->upt;
    w[0] = L->minX + i * span, w[1] = L->minZ + j * span, w[2] = w[0] + span, w[3] = w[1] + span;
    st[0] = 0.0f, st[1] = 0.0f, st[2] = 31.0f, st[3] = 31.0f;
    if (clip != NULL) {
        f32 k = 31.0f / span;
        if (w[0] < clip[0]) st[0] = (clip[0] - w[0]) * k, w[0] = clip[0];
        if (w[1] < clip[1]) st[1] = (clip[1] - w[1]) * k, w[1] = clip[1];
        if (w[2] > clip[2]) st[2] = 31.0f - (w[2] - clip[2]) * k, w[2] = clip[2];
        if (w[3] > clip[3]) st[3] = 31.0f - (w[3] - clip[3]) * k, w[3] = clip[3];
        if (w[0] >= w[2] || w[1] >= w[3]) {
            return FALSE;
        }
    }
    return TRUE;
}

/* the radar's tiles of a level: pass 0 asks for them (loads within the budget, prefetches a ring around) -> the
   count still missing; pass 1 draws what is there (the core's level 0: all, from RAM). The core's levels are cut to
   its rectangle when the continuous world's map is under them. */
static s32 sRadarBudget;
static s32 radar_grid(const struct E64Map *map, const struct TL *L, f32 R, s32 pass) {
    f32 span = 31.0f * L->upt, Rb = R * RAD_DIAG, clip[4], w[4], st[4];
    s32 i0 = (s32) ((sMX - Rb - L->minX) / span), i1 = (s32) ((sMX + Rb - L->minX) / span);
    s32 j0 = (s32) ((sMZ - Rb - L->minZ) / span), j1 = (s32) ((sMZ + Rb - L->minZ) / span);
    s32 i, j, q, missing = 0, cut = L->li < 8 && core_rect(L->upt, clip);
    struct PV pa[4];

    i0 = MAX(i0, 0), j0 = MAX(j0, 0), i1 = MIN(i1, L->nx - 1), j1 = MIN(j1, L->nz - 1);
    for (j = j0; j <= j1; j++) {
        for (i = i0; i <= i1; i++) {
            f32 qx, qz, lo = 1e9f, hi = -1e9f, top = 1e9f, bot = -1e9f;
            const u8 *tex;
            if (!tile_cut(L, i, j, cut ? clip : NULL, w, st)) {
                continue;
            }
            qx = sMX < w[0] ? w[0] - sMX : sMX > w[2] ? sMX - w[2] : 0.0f;
            qz = sMZ < w[1] ? w[1] - sMZ : sMZ > w[3] ? sMZ - w[3] : 0.0f;
            if (qx * qx + qz * qz >= Rb * Rb) {
                continue;
            }
            to_radar(w[0], w[1], &pa[0].x, &pa[0].y), pa[0].s = st[0], pa[0].t = st[1];
            to_radar(w[2], w[1], &pa[1].x, &pa[1].y), pa[1].s = st[2], pa[1].t = st[1];
            to_radar(w[2], w[3], &pa[2].x, &pa[2].y), pa[2].s = st[2], pa[2].t = st[3];
            to_radar(w[0], w[3], &pa[3].x, &pa[3].y), pa[3].s = st[0], pa[3].t = st[3];
            for (q = 0; q < 4; q++) {
                lo = MIN(lo, pa[q].x), hi = MAX(hi, pa[q].x), top = MIN(top, pa[q].y), bot = MAX(bot, pa[q].y);
            }
            if (hi <= RAD_CX - RAD_HW || lo >= RAD_CX + RAD_HW || bot <= RAD_CY - RAD_HH || top >= RAD_CY + RAD_HH) {
                continue;
            }
            tex = L->ram != NULL ? L->ram + (j * L->nx + i) * 1024 : tc_get(&sRC, map, L->li, j * L->nx + i, &sRadarBudget, TRUE);
            if (tex == NULL) {
                missing++;
                continue;
            }
            if (pass == 1) {
                load_tile(tex);
                emit_poly(pa, 4);
                b_flush();
                gE64Map.radarTiles++;
            }
        }
    }
    // the ring just outside (where Mario goes next): read ahead with what is left of the budget
    if (pass == 0 && L->ram == NULL && missing == 0) {
        s32 a0 = MAX(i0 - 1, 0), a1 = MIN(i1 + 1, L->nx - 1), b0 = MAX(j0 - 1, 0), b1 = MIN(j1 + 1, L->nz - 1);
        for (j = b0; j <= b1 && sRadarBudget > 0; j++) {
            for (i = a0; i <= a1 && sRadarBudget > 0; i++) {
                if (i < i0 || i > i1 || j < j0 || j > j1) {
                    f32 x0 = L->minX + i * span, z0 = L->minZ + j * span;
                    f32 qx = sMX < x0 ? x0 - sMX : sMX > x0 + span ? sMX - x0 - span : 0.0f;
                    f32 qz = sMZ < z0 ? z0 - sMZ : sMZ > z0 + span ? sMZ - z0 - span : 0.0f;
                    if (qx * qx + qz * qz < sqr(Rb + span * 0.6f)) {
                        tc_get(&sRC, map, L->li, j * L->nx + i, &sRadarBudget, FALSE);
                    }
                }
            }
        }
    }
    return missing;
}

static s32 radar_level(const struct E64Map *map, s32 li, f32 R, s32 pass) {
    struct TL L;
    tl_core(map, li, &L);
    return radar_grid(map, &L, R, pass);
}

/* the TLUT of the map drawn next */
static void st_tlut(const void *tlut) {
    b_flush();
    gDPPipeSync(gDisplayListHead++);
    gDPLoadTLUT_pal256(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(tlut));
}

/* the radar outside (or at the edge of) the core: the continuous world's map, its finest level that is not much
   finer than a radar pixel (a coarser one under tiles not in yet) */
static void radar_cw(const struct E64Map *map, f32 R) {
    f32 upp = R / RAD_HW, Rb = R * RAD_DIAG, cr[4];
    s32 lv = sCwH.levels - 1;
    struct TL L, C;
    if (core_rect(map->level[0].upt, cr) && sMX - Rb > cr[0] && sMX + Rb < cr[2] && sMZ - Rb > cr[1] && sMZ + Rb < cr[3]) {
        gE64Map.cwLevel = -1;
        return; // (all inside the core)
    }
    while (lv > 0 && sCwH.level[lv].upt * 1.5f < upp) {
        lv--;
    }
    gE64Map.cwLevel = lv;
    st_tlut(sCwTlut);
    tl_cw(lv, &L);
    if (radar_grid(map, &L, R, 0) != 0 && lv > 0) {
        gE64Map.radarMissing++;
        tl_cw(lv - 1, &C);
        radar_grid(map, &C, R, 0);
        radar_grid(map, &C, R, 1);
    }
    radar_grid(map, &L, R, 1);
    st_tlut(segmented_to_virtual((void *) map->tlut));
}

static void radar_tiles(const struct E64Map *map, f32 R) {
    // the level: the finest whose texel is no smaller than ~2/3 of a radar pixel (a little hysteresis)
    f32 upp = R / RAD_HW;
    s32 li = 0, cur = gE64Map.radarLevel, missing = 0;
    if (sRC.n != 0 && map->version == 2 && map->fine.nx != 0) {
        if (map->fine.upt * (cur == 2 ? 1.6f : 1.4f) >= upp) {
            li = 2;
        } else if (map->level[1].upt * (cur >= 1 ? 1.6f : 1.4f) >= upp) {
            li = 1;
        }
    }
    gE64Map.radarLevel = li;
    sRadarBudget = RADAR_LOADS;
    st_map(map);
    gDPSetScissor(gDisplayListHead++, G_SC_NON_INTERLACE, (s32) (RAD_CX - RAD_HW), (s32) (RAD_CY - RAD_HH),
                  (s32) (RAD_CX + RAD_HW), (s32) (RAD_CY + RAD_HH));
    if (sCwOn) {
        radar_cw(map, R);
    }
    if (li != 0) {
        missing = radar_level(map, li, R, 0);
        if (missing != 0) {
            // (still reading: level 0 under the gaps for a frame or two)
            gE64Map.radarMissing++;
            radar_level(map, 0, R, 1);
        }
    }
    radar_level(map, li, R, 1);
    gDPPipeSync(gDisplayListHead++);
    gDPSetScissor(gDisplayListHead++, G_SC_NON_INTERLACE, 0, BORDER_HEIGHT, SCREEN_WIDTH, SCREEN_HEIGHT - BORDER_HEIGHT);
}

/* a point (dx, dy) from the radar's centre, kept `margin` inside its edge -> TRUE when it was beyond */
static s32 rect_clamp(f32 *dx, f32 *dy, f32 margin) {
    f32 t = 1.0f, ax = ABS(*dx), ay = ABS(*dy);
    if (ax > RAD_HW - margin) {
        t = MIN(t, (RAD_HW - margin) / ax);
    }
    if (ay > RAD_HH - margin) {
        t = MIN(t, (RAD_HH - margin) / ay);
    }
    *dx *= t, *dy *= t;
    return t < 1.0f;
}

/* a blip on the radar: clamped to the edge when beyond it (along its direction) -> TRUE when it was */
static s32 radar_pos(f32 x, f32 z, f32 margin, f32 *sx, f32 *sy) {
    f32 dx, dy;
    s32 out;
    to_radar(x, z, sx, sy);
    dx = *sx - RAD_CX, dy = *sy - RAD_CY;
    out = rect_clamp(&dx, &dy, margin);
    *sx = RAD_CX + dx, *sy = RAD_CY + dy;
    return out;
}

static void radar_dir(f32 hx, f32 hz, f32 *ux, f32 *uy) {
    f32 x = hx * sRX + hz * sRZ, y = -(hx * sFX + hz * sFZ), l = sqrtf(x * x + y * y);
    if (l < 1e-4f) {
        *ux = 0.0f, *uy = -1.0f;
        return;
    }
    *ux = x / l, *uy = y / l;
}

/* the N at (dx, dy) from the centre (on its edge line): a star blip there would hide it (both on the edge, north of
   Mario: the usual case in the north-up mode), so it slides along the edge out from under the star */
static void n_clear(f32 *dx, f32 *dy) {
    s32 i, top = ABS(*dy) > RAD_HH - 5.0f - 0.01f;
    f32 sx, sy, ex, ey, d, need = 8.6f;

    for (i = 0; i < sBlipCount; i++) {
        if (sBlips[i].kind > 1) {
            continue;
        }
        radar_pos(sBlips[i].x, sBlips[i].z, 4.5f, &sx, &sy);
        ex = *dx - (sx - RAD_CX), ey = *dy - (sy - RAD_CY);
        d = sqrtf(ex * ex + ey * ey);
        if (d < need) {
            // (along the edge: x on the top / bottom, y on the sides; away from the star, the other way at a corner)
            f32 lim = top ? RAD_HW - 5.0f : RAD_HH - 5.0f, *t = top ? dx : dy, across = top ? ey : ex;
            f32 along = sqrtf(MAX(0.0f, need * need - across * across)), base = *t - (top ? ex : ey);
            f32 to = base + ((top ? ex : ey) >= 0.0f ? along : -along);
            if (to > lim || to < -lim) {
                to = base + ((top ? ex : ey) >= 0.0f ? -along : along);
            }
            *t = CLAMP(to, -lim, lim);
        }
    }
}

/* the blips (inside hud_begin / hud_end): cars, red coins, the marker, the stars on top */
static void radar_blips(void) {
    s32 i, pass, firstStar = TRUE;
    f32 sx, sy, ux, uy;
    struct MarioState *m = gMarioState;

    gE64Map.starX = gE64Map.starY = 0;
    gE64Map.starRim = 0;
    for (pass = 0; pass < 4; pass++) {
        if (pass == 2) {
            if (gE64Map.waypoint) {
                radar_pos(gE64Map.wayX, gE64Map.wayZ, 4.5f, &sx, &sy);
                hud_map_icon(MI_WAY, sx, sy, 1.0f, 0.0f, -1.0f);
            }
            continue;
        }
        for (i = 0; i < sBlipCount; i++) {
            struct Blip *b = &sBlips[i];
            if ((pass == 0 && b->kind != 3) || (pass == 1 && b->kind != 2) || (pass == 3 && b->kind > 1)) {
                continue;
            }
            if (b->kind == 3) {
                if (!radar_pos(b->x, b->z, 3.0f, &sx, &sy)) {
                    // (cars only when near; turned the way they face)
                    radar_dir(sins(b->yaw), coss(b->yaw), &ux, &uy);
                    hud_map_icon(MI_CAR, sx, sy, 1.0f, ux, uy);
                }
            } else if (b->kind == 2) {
                // (red coins a little beyond the range sit on the edge, smaller; far ones are left out: no clutter)
                f32 dx = b->x - sMX, dz = b->z - sMZ;
                if (dx * dx + dz * dz < sqr(gE64Map.radius * 2.2f)) {
                    s32 rim = radar_pos(b->x, b->z, 2.2f, &sx, &sy);
                    hud_map_icon(MI_RED, sx, sy, rim ? 0.66f : 1.0f, 0.0f, -1.0f);
                }
            } else {
                s32 rim = radar_pos(b->x, b->z, 4.5f, &sx, &sy);
                f32 dy = b->y - m->pos[1];
                if (rim && b->kind == 0) {
                    // a star beyond the range: a wedge behind it, pointing out to where it is
                    ux = sx - RAD_CX, uy = sy - RAD_CY;
                    dx_norm(&ux, &uy);
                    hud_map_icon(MI_POINTER, sx + ux * 3.9f, sy + uy * 3.9f, 1.0f, ux, uy);
                }
                hud_map_icon(b->kind == 0 ? MI_STAR : MI_STAR_DONE, sx, sy, 1.0f, 0.0f, -1.0f);
                if (b->kind == 0 && (dy > 450.0f || dy < -450.0f)) {
                    // (above / below Mario: a chevron over / under it)
                    hud_map_icon(MI_CHEVRON, sx, dy > 0.0f ? sy - 5.6f : sy + 5.6f, 1.0f, 0.0f, dy > 0.0f ? -1.0f : 1.0f);
                }
                if (b->kind == 0 && firstStar) {
                    gE64Map.starX = (s16) sx, gE64Map.starY = (s16) sy, gE64Map.starRim = rim;
                    firstStar = FALSE;
                }
            }
        }
    }
}

/* the radar's fixed parts (they never move): recorded once into static display lists -- drawing their ~600 vertices
   every frame cost ~2.5 ms of CPU in ares. Under the map: the soft shadow and the void; over it: the darker inner
   edge, the rim and its light outer line. */
static Gfx sRadarUnder[96], sRadarOver[256];
static Vtx sRadarUnderV[160], sRadarOverV[512];
static s32 sRadarStatic;

/* a point of a rounded rectangle's outline (half sizes hw, hh, corner radius r): k of 4 * (RR_M + 1), clockwise from
   the top right corner (screen y down) */
#define RR_M 5
static void rr_point(s32 k, f32 hw, f32 hh, f32 r, f32 *x, f32 *y) {
    s32 c = k / (RR_M + 1), j = k % (RR_M + 1);
    s16 a = (s16) (s32) (c * 0x4000 + j * (0x4000 / RR_M) - 0x4000);
    f32 cx = (c == 0 || c == 1) ? hw - r : -(hw - r), cy = (c == 1 || c == 2) ? hh - r : -(hh - r);
    // (sins / coss: angle a from +x towards +y = down)
    *x = RAD_CX + cx + r * coss(a);
    *y = RAD_CY + cy + r * sins(a);
}

/* a band between two rounded rectangles around the radar's centre */
static void rr_ring(f32 hw0, f32 hh0, f32 r0, f32 hw1, f32 hh1, f32 r1, f32 ox, f32 oy, const u8 *c0, s32 a0, const u8 *c1, s32 a1) {
    s32 k, n = 4 * (RR_M + 1);
    for (k = 0; k < n; k++) {
        f32 xa, ya, xb, yb, xc, yc, xd, yd;
        s32 v0 = b_room(4, 2);
        rr_point(k, hw0, hh0, r0, &xa, &ya);
        rr_point(k, hw1, hh1, r1, &xb, &yb);
        rr_point((k + 1) % n, hw1, hh1, r1, &xc, &yc);
        rr_point((k + 1) % n, hw0, hh0, r0, &xd, &yd);
        b_v(xa + ox, ya + oy, 0, 0, c0, a0);
        b_v(xb + ox, yb + oy, 0, 0, c1, a1);
        b_v(xc + ox, yc + oy, 0, 0, c1, a1);
        b_v(xd + ox, yd + oy, 0, 0, c0, a0);
        b_t(v0, v0 + 1, v0 + 2);
        b_t(v0, v0 + 2, v0 + 3);
    }
}

static void record(Gfx *dl, Vtx *vtx, s32 maxV, s32 which) {
    Gfx *save = gDisplayListHead;
    gDisplayListHead = dl;
    sRecVtx = vtx, sRecN = 0, sRecMax = maxV;
    if (which == 0) {
        // a soft shadow down-right, the void under the map
        rr_ring(RAD_HW + RAD_FW, RAD_HH + RAD_FW, RAD_RC + RAD_FW, RAD_HW + RAD_FW + 2.2f, RAD_HH + RAD_FW + 2.2f, RAD_RC + RAD_FW + 2.2f,
                0.6f, 0.8f, cBlack, 120, cBlack, 0);
        quad(RAD_CX - RAD_HW, RAD_CY - RAD_HH, RAD_CX + RAD_HW, RAD_CY + RAD_HH, cVoid, 255);
    } else {
        // a darker inner edge, the frame (its inside rounds the map's corners), a light outer line
        rr_ring(RAD_HW - 4.0f, RAD_HH - 4.0f, MAX(1.0f, RAD_RC - 4.0f), RAD_HW, RAD_HH, RAD_RC, 0, 0, cBlack, 0, cBlack, 90);
        rr_ring(RAD_HW - 0.5f, RAD_HH - 0.5f, RAD_RC, RAD_HW + RAD_FW, RAD_HH + RAD_FW, RAD_RC + RAD_FW, 0, 0, cRim, 255, cRim, 255);
        // (its inner edge feathered over 0.35 px: no stair steps along the rounded corners at 1280 x 960)
        rr_ring(RAD_HW - 0.85f, RAD_HH - 0.85f, RAD_RC - 0.35f, RAD_HW - 0.5f, RAD_HH - 0.5f, RAD_RC, 0, 0, cRim, 0, cRim, 255);
        rr_ring(RAD_HW + RAD_FW, RAD_HH + RAD_FW, RAD_RC + RAD_FW, RAD_HW + RAD_FW + 0.6f, RAD_HH + RAD_FW + 0.6f, RAD_RC + RAD_FW + 0.6f,
                0, 0, cRimLight, 150, cRimLight, 40);
    }
    b_flush();
    gSPEndDisplayList(gDisplayListHead++);
    sRecVtx = NULL;
    gDisplayListHead = save;
}

static void radar_static_init(void) {
    if (sRadarStatic) {
        return;
    }
    b_flush();
    record(sRadarUnder, sRadarUnderV, ARRAY_COUNT(sRadarUnderV), 0);
    record(sRadarOver, sRadarOverV, ARRAY_COUNT(sRadarOverV), 1);
    osWritebackDCache(sRadarUnder, sizeof(sRadarUnder));
    osWritebackDCache(sRadarOver, sizeof(sRadarOver));
    osWritebackDCache(sRadarUnderV, sizeof(sRadarUnderV));
    osWritebackDCache(sRadarOverV, sizeof(sRadarOverV));
    sRadarStatic = TRUE;
}

static f32 sSpeed;
static f32 sLastPos[3];
static s32 sHaveLast;

static void map_hud(void);

void e64_map_hud(void) {
    u32 t0 = osGetCount();
    map_hud();
    gE64Map.hudTicks = osGetCount() - t0;
}

static void map_hud(void) {
    const struct E64Map *map = map_get();
    struct MarioState *m = gMarioState;
    f32 v, R, fx, fz, l, sx, sy, mx, my, nx, ny;

    if (map == NULL || m == NULL || m->marioObj == NULL || gE64Map.page != 0 || (gE64Map.hidden & 1)
        || e64_plane_cinematic()) {
        return;
    }
    trig_init();
    if (!(gE64Map.hidden & 16)) {
        scan_objects();
    }
    // the range: wider when moving fast (the car), eased
    v = sHaveLast ? sqrtf(sqr(wx(m->pos[0]) - sLastPos[0]) + sqr(wz(m->pos[2]) - sLastPos[2])) : 0.0f;
    vec3f_set(sLastPos, wx(m->pos[0]), m->pos[1], wz(m->pos[2]));
    sHaveLast = TRUE;
    if (v > 150.0f) {
        v = 0.0f; // (a respawn / warp)
    }
    sSpeed += (v - sSpeed) * 0.06f;
    R = R_WALK + (R_FAST - R_WALK) * CLAMP((sSpeed - 24.0f) / 56.0f, 0.0f, 1.0f);
    if (sCwOn && !(wx(m->pos[0]) > sCwH.coreX0 && wx(m->pos[0]) < sCwH.coreX1 && wz(m->pos[2]) > sCwH.coreZ0 && wz(m->pos[2]) < sCwH.coreZ1)) {
        // (outside the core: the continuous world's coarser map, a little more of it)
        R = R_CW_WALK + (R_CW_FAST - R_CW_WALK) * CLAMP((sSpeed - 24.0f) / 56.0f, 0.0f, 1.0f);
    }
    gE64Map.radius += (R - gE64Map.radius) * (gE64Map.radius > 1.0f ? 0.08f : 1.0f);
    R = gE64Map.radius;
    // the map's up: where the camera looks (or north)
    fx = gLakituState.focus[0] - gLakituState.pos[0];
    fz = gLakituState.focus[2] - gLakituState.pos[2];
    l = sqrtf(fx * fx + fz * fz);
    if (gE64Map.north || l < 1.0f) {
        fx = 0.0f, fz = -1.0f;
    } else {
        fx /= l, fz /= l;
    }
    sMX = wx(m->pos[0]), sMZ = wz(m->pos[2]);
    sFX = fx, sFZ = fz;
    sRX = -fz, sRZ = fx;
    sK = RAD_HW / R;
    gE64Map.fwdX = fx, gE64Map.fwdZ = fz;

    gE64Map.dlStart = (u32) gDisplayListHead;
    st_begin();
    // a soft drop shadow, the void under the map, the tiles, a darker inner edge, the rim
    // (gE64Map.hidden bits 1.. leave parts out: the tools' cost attribution)
    radar_static_init();
    gSPDisplayList(gDisplayListHead++, sRadarUnder);
    if (!(gE64Map.hidden & 2)) {
        radar_tiles(map, R);
    }
    st_shapes();
    gSPDisplayList(gDisplayListHead++, sRadarOver);
    st_end();
    // over it the HUD kit's vector icons: the blips, Mario's arrow, the N
    hud_begin();
    // north, inside the frame (under the blips: a star there matters more)
    to_radar(sMX, sMZ - 1000.0f, &nx, &ny);
    nx -= RAD_CX, ny -= RAD_CY, l = sqrtf(nx * nx + ny * ny);
    nx = nx / l * 200.0f, ny = ny / l * 200.0f;
    rect_clamp(&nx, &ny, 5.0f);
    n_clear(&nx, &ny);
    nx += RAD_CX, ny += RAD_CY;
    if (!(gE64Map.hidden & 32)) {
        letter_n(nx, ny, N_CAP);
    }
    if (!(gE64Map.hidden & 4)) {
        radar_blips();
    }
    if (!(gE64Map.hidden & 32)) {
        // Mario in the middle, facing where he (or his car) faces
        mx = sins(m->faceAngle[1]), my = coss(m->faceAngle[1]);
        if (m->action == ACT_E64_DRIVE && e64_car_object() != NULL) {
            mx = sins(e64_car_object()->oFaceAngleYaw), my = coss(e64_car_object()->oFaceAngleYaw);
        }
        radar_dir(mx, my, &sx, &sy);
        hud_map_icon(MI_ARROW_SHADOW, RAD_CX + 0.35f, RAD_CY + 0.5f, 1.0f, sx, sy);
        hud_map_icon(MI_ARROW, RAD_CX, RAD_CY, 1.0f, sx, sy);
    }
    hud_end();
    gE64Map.dlEnd = (u32) gDisplayListHead;
    if (gE64Map.hidden & 32) {
        return;
    }
    gE64Map.radarFrames++;
    {   // its box (tests/base/test_hud.py): the frame and its shadow (the N is inside it)
        f32 x0 = RAD_CX - RAD_HW - RAD_FW, y0 = RAD_CY - RAD_HH - RAD_FW;
        f32 x1 = RAD_CX + RAD_HW + RAD_FW + 2.8f, y1 = RAD_CY + RAD_HH + RAD_FW + 3.0f;   // (with the shadow)
        f32 nw = N_CAP * 0.5f + 1.0f;
        hud_box_add(HB_RADAR, MIN(x0, nx - nw), MIN(y0, ny - nw), MAX(x1, nx + nw), MAX(y1, ny + nw + 0.8f));
    }

    // the waypoint is reached
    if (gE64Map.waypoint && sqr(wx(m->pos[0]) - gE64Map.wayX) + sqr(wz(m->pos[2]) - gE64Map.wayZ) < 350.0f * 350.0f) {
        gE64Map.waypoint = FALSE;
        play_sound(SOUND_MENU_STAR_SOUND, gGlobalSoundSource);
    }
}

/* ------------------------------------------------------------------------------------ the pause map */

static u8 *sDetail;          // level 1 (+ the labels) in the borrowed piece of the page cache
static u32 sDetailSize;
static s32 sPauseBudget;
static f32 sZoomFit;
static s32 sZoomMax = 3, sZoomOpen = 1; // (a continuous world: more steps, from the whole area to its streets)
static f32 zoom_step(s32 k) {
    return sZoomFit * (f32) (1 << k);
}

void e64_map_level_init(void) {
    gE64Map.page = 0;
    gE64Map.hidden = 0;
    gE64Map.detailLoaded = 0;
    gE64Map.waypoint = 0;
    gE64Map.radius = 0.0f;
    sDetail = NULL;
    sHaveLast = FALSE;
    sSpeed = 0.0f;
    gE64Map.radarLevel = 0;
    gE64Map.cwLevel = -1;
    sCwOn = FALSE;
    tc_reset(&sRC, NULL, 0);
    tc_reset(&sPC, NULL, 0);
    tc_reset(&sWC, NULL, 0);
    sScanFrame = 0xFFFFFFFF;
    sBlipCount = 0;
}

void e64_pause_open(void) {
    const struct E64Map *map = map_get();
    struct MarioState *m = gMarioState;
    f32 W, H;
    if (map == NULL) {
        return;
    }
    gE64Map.page = 1;
    gE64Map.pauseFrames = 0;
    W = 2.0f * border_x(map), H = 2.0f * border_z(map);
    sZoomFit = MIN(300.0f / MAX(W, 1.0f), (BIG_BOT - BIG_TOP - 4.0f) / MAX(H, 1.0f));
    sZoomMax = 3, sZoomOpen = 1;
    if (sCwOn) {
        // the steps go on to about the core's own last one (its map at x8), it opens near its x2
        f32 core = MIN(300.0f / (f32) (sCwH.coreX1 - sCwH.coreX0), (BIG_BOT - BIG_TOP - 4.0f) / (f32) (sCwH.coreZ1 - sCwH.coreZ0));
        while (sZoomMax < 10 && zoom_step(sZoomMax) < core * 6.0f) {
            sZoomMax++;
        }
        while (sZoomOpen < sZoomMax && zoom_step(sZoomOpen) < core * 1.5f) {
            sZoomOpen++;
        }
    }
    gE64Map.zoomStep = sZoomOpen;
    gE64Map.zoom = zoom_step(sZoomOpen);
    gE64Map.viewX = wx(m->pos[0]), gE64Map.viewZ = wz(m->pos[2]);
}

void e64_pause_close(void) {
    if (gE64Map.page == 0) {
        return;
    }
    gE64Map.page = 0;
    gE64Map.hidden = 0;
    gE64Map.detailLoaded = 0;
    sDetail = NULL;
    tc_reset(&sPC, NULL, 0);
    tc_reset(&sWC, NULL, 0);
    e64_cache_return();
    sHaveLast = FALSE;
}

/* level 1 and the label strips into a piece of the page cache (the world has not been drawn for a few frames, so
   no display list in flight reads it) */
static void load_detail(const struct E64Map *map) {
    const struct E64MapLabel *lab = segmented_to_virtual((void *) map->labels);
    u32 start = map->level[1].tiles, end = start + map->level[1].nx * map->level[1].nz * 1024;
    s32 i;
    for (i = 0; i < (s32) map->labelCount; i++) {
        end = MAX(end, lab[i].rom + lab[i].w * lab[i].h);
    }
    sDetailSize = (end - start + 15) & ~15;
    sDetail = NULL;
    {
        // (and behind it the pause map's caches: the fine tiles, the continuous world's tiles)
        u32 fine = (map->version == 2 && map->fine.nx != 0) ? PAUSE_CACHE * 1024 : 0, cw = sCwOn ? CW_PAUSE_CACHE * 1024 : 0;
        if (fine + cw != 0) {
            sDetail = e64_cache_borrow(sDetailSize + fine + cw);
            if (sDetail == NULL && cw != 0 && fine != 0) {
                sDetail = e64_cache_borrow(sDetailSize + fine);
                cw = 0;
            }
            if (sDetail != NULL) {
                tc_reset(&sPC, fine != 0 ? sDetail + sDetailSize : NULL, PAUSE_CACHE);
                tc_reset(&sWC, cw != 0 ? sDetail + sDetailSize + fine : NULL, CW_PAUSE_CACHE);
            } else if (cw != 0) {
                // (a continuous world leaves a small page cache: then only the continuous map's tiles, as many as fit;
                // the core's level 0 stays the core's map)
                s32 n;
                for (n = CW_PAUSE_CACHE; n >= 48 && sWC.n == 0; n -= 16) {
                    u8 *mem = e64_cache_borrow(n * 1024);
                    if (mem != NULL) {
                        tc_reset(&sWC, mem, n);
                    }
                }
                gE64Map.detailLoaded = -1;
                return;
            }
        }
    }
    if (sDetail == NULL) {
        sDetail = e64_cache_borrow(sDetailSize);
    }
    if (sDetail != NULL) {
        dma_read(sDetail, (u8 *) (E64_BLOB_ROM + start), (u8 *) (E64_BLOB_ROM + start + sDetailSize));
        gE64Map.detailLoaded = 1;
    } else {
        gE64Map.detailLoaded = -1;
    }
}

/* the big map's view: world -> screen */
static f32 sVX, sVZ, sZ;
static void to_big(f32 x, f32 z, f32 *sx, f32 *sy) {
    *sx = 160.0f + (x - sVX) * sZ;
    *sy = (BIG_TOP + BIG_BOT) * 0.5f + (z - sVZ) * sZ;
}

/* a level's tiles on the big map (cut to the core's rectangle when the continuous world's map is under them);
   draw FALSE: only ask for the ROM levels' tiles -> the count not in yet */
static s32 big_grid(const struct E64Map *map, const struct TL *L, f32 y0c, f32 y1c, s32 draw) {
    const u8 *tiles = L->ram != NULL ? L->ram : sDetail;
    struct TCache *cache = L->li >= 8 ? (sWC.n != 0 ? &sWC : &sRC) : &sPC;
    s32 missing = 0, cut;
    f32 span = 31.0f * L->upt, wx0 = sVX - 160.0f / sZ, wx1 = sVX + 160.0f / sZ, clip[4], w[4], st[4];
    f32 cy = (BIG_TOP + BIG_BOT) * 0.5f, wz0 = sVZ - (cy - y0c) / sZ, wz1 = sVZ + (y1c - cy) / sZ;
    s32 i0 = MAX(0, (s32) ((wx0 - L->minX) / span)), i1 = MIN(L->nx - 1, (s32) ((wx1 - L->minX) / span));
    s32 j0 = MAX(0, (s32) ((wz0 - L->minZ) / span)), j1 = MIN(L->nz - 1, (s32) ((wz1 - L->minZ) / span));
    s32 i, j;
    struct PV p[4];

    if (wx1 < L->minX || wz1 < L->minZ) {
        return 0;
    }
    cut = L->li < 8 && core_rect(L->upt, clip);
    for (j = j0; j <= j1; j++) {
        for (i = i0; i <= i1; i++) {
            f32 x0, y0, x1, y1, s0, t0, s1, t1, k;
            const u8 *tex;
            if (!tile_cut(L, i, j, cut ? clip : NULL, w, st)) {
                continue;
            }
            to_big(w[0], w[1], &x0, &y0);
            to_big(w[2], w[3], &x1, &y1);
            if (x1 <= 0.0f || x0 >= SCREEN_WIDTH || y1 <= y0c || y0 >= y1c) {
                continue;
            }
            tex = (L->li == 2 || L->li >= 8) ? tc_get(cache, map, L->li, j * L->nx + i, &sPauseBudget, TRUE)
                                             : tiles + (j * L->nx + i) * 1024;
            if (tex == NULL) {
                missing++;
                continue;
            }
            if (!draw) {
                continue;
            }
            // clipped to the screen (no RSP clipping)
            s0 = st[0], t0 = st[1], s1 = st[2], t1 = st[3];
            k = (st[2] - st[0]) / (x1 - x0);
            if (x0 < 0.0f) { s0 += (0.0f - x0) * k; x0 = 0.0f; }
            if (x1 > SCREEN_WIDTH) { s1 -= (x1 - SCREEN_WIDTH) * k; x1 = SCREEN_WIDTH; }
            k = (st[3] - st[1]) / (y1 - y0);
            if (y0 < y0c) { t0 += (y0c - y0) * k; y0 = y0c; }
            if (y1 > y1c) { t1 -= (y1 - y1c) * k; y1 = y1c; }
            p[0].x = x0, p[0].y = y0, p[0].s = s0, p[0].t = t0;
            p[1].x = x1, p[1].y = y0, p[1].s = s1, p[1].t = t0;
            p[2].x = x1, p[2].y = y1, p[2].s = s1, p[2].t = t1;
            p[3].x = x0, p[3].y = y1, p[3].s = s0, p[3].t = t1;
            load_tile(tex);
            emit_poly(p, 4);
            b_flush();
        }
    }
    return missing;
}

static s32 big_tiles(const struct E64Map *map, s32 li, f32 y0c, f32 y1c, s32 draw) {
    struct TL L;
    tl_core(map, li, &L);
    if (draw) {
        st_map(map);
    }
    return big_grid(map, &L, y0c, y1c, draw);
}

/* the continuous world's map on the big map: the level with about a texel a pixel (a coarser one under the tiles not
   in yet) */
static void big_cw(const struct E64Map *map, f32 y0c, f32 y1c) {
    f32 upp = 1.0f / MAX(sZ, 1e-9f);
    s32 lv = sCwH.levels - 1;
    struct TL L, C;
    while (lv > 0 && sCwH.level[lv].upt < upp * 0.95f) {
        lv--;
    }
    gE64Map.cwLevel = lv;
    st_map(map);
    st_tlut(sCwTlut);
    tl_cw(lv, &L);
    if (big_grid(map, &L, y0c, y1c, FALSE) != 0 && lv > 0) {
        tl_cw(lv - 1, &C);
        big_grid(map, &C, y0c, y1c, TRUE);
    }
    big_grid(map, &L, y0c, y1c, TRUE);
}

/* the street names (IA8 strips, upright, 1:1): greedy, the most important first, never overlapping */
static void big_labels(const struct E64Map *map) {
    const struct E64MapLabel *lab = segmented_to_virtual((void *) map->labels);
    s16 box[24][4];
    s32 nb = 0, i, k;

    b_flush();
    gDPPipeSync(gDisplayListHead++);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_NONE);
    gDPSetCombineMode(gDisplayListHead++, G_CC_DECALRGBA, G_CC_DECALRGBA);
    gDPSetRenderMode(gDisplayListHead++, G_RM_XLU_SURF, G_RM_XLU_SURF2);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_POINT);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_NONE);
    for (i = 0; i < (s32) map->labelCount && nb < 24; i++) {
        const struct E64MapLabel *lb = &lab[i];
        f32 sx, sy;
        s32 x0, y0, ok = TRUE;
        if (map->flags & 2) {
            to_big(lb->x * 4.0f, lb->z * 4.0f, &sx, &sy); // (a world: positions in steps of 4 units)
        } else {
            to_big(lb->x, lb->z, &sx, &sy);
        }
        x0 = (s32) (sx - lb->w / 2), y0 = (s32) (sy - lb->h / 2);
        if (x0 < 4 || x0 + lb->w > SCREEN_WIDTH - 4 || y0 < BIG_TOP + 2 || y0 + lb->h > BIG_BOT - 2) {
            continue;
        }
        for (k = 0; k < nb && ok; k++) {
            if (x0 < box[k][2] + 6 && x0 + lb->w + 6 > box[k][0] && y0 < box[k][3] + 2 && y0 + lb->h + 2 > box[k][1]) {
                ok = FALSE;
            }
        }
        if (!ok) {
            continue;
        }
        box[nb][0] = x0, box[nb][1] = y0, box[nb][2] = x0 + lb->w, box[nb][3] = y0 + lb->h;
        nb++;
        gDPLoadTextureBlock(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(sDetail + (lb->rom - map->level[1].tiles)), G_IM_FMT_IA,
                            G_IM_SIZ_8b, lb->w, lb->h, 0, G_TX_CLAMP | G_TX_NOMIRROR, G_TX_CLAMP | G_TX_NOMIRROR,
                            G_TX_NOMASK, G_TX_NOMASK, G_TX_NOLOD, G_TX_NOLOD);
        gSPTextureRectangle(gDisplayListHead++, x0 << 2, y0 << 2, (x0 + lb->w) << 2, (y0 + lb->h) << 2, G_TX_RENDERTILE,
                            0, 0, 1 << 10, 1 << 10);
    }
    gDPPipeSync(gDisplayListHead++);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_BILERP);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_PERSP);
    gE64Map.labelsDrawn = nb;
}

#define BIG_K 1.5f          // the big map's icons: 1.5 x the radar's

/* the blips over the big map (inside hud_begin / hud_end) */
static void big_blips(void) {
    s32 i, pass;
    f32 sx, sy, hx, hy, l;
    struct MarioState *m = gMarioState;

    for (pass = 0; pass < 3; pass++) {
        for (i = 0; i < sBlipCount; i++) {
            struct Blip *b = &sBlips[i];
            if ((pass == 0 && b->kind != 3) || (pass == 1 && b->kind != 2) || (pass == 2 && b->kind > 1)) {
                continue;
            }
            to_big(b->x, b->z, &sx, &sy);
            if (sx < -8.0f || sx > SCREEN_WIDTH + 8 || sy < BIG_TOP - 8 || sy > BIG_BOT + 8) {
                continue;
            }
            if (b->kind == 3) {
                to_big(b->x + sins(b->yaw) * 100.0f, b->z + coss(b->yaw) * 100.0f, &hx, &hy);
                hx -= sx, hy -= sy, l = sqrtf(hx * hx + hy * hy);
                if (l > 0.0001f) {
                    hud_map_icon(MI_CAR, sx, sy, BIG_K * 0.85f, hx / l, hy / l);
                }
            } else if (b->kind == 2) {
                hud_map_icon(MI_RED, sx, sy, BIG_K, 0.0f, -1.0f);
            } else {
                hud_map_icon(b->kind == 0 ? MI_STAR : MI_STAR_DONE, sx, sy, BIG_K, 0.0f, -1.0f);
            }
        }
    }
    if (gE64Map.waypoint) {
        to_big(gE64Map.wayX, gE64Map.wayZ, &sx, &sy);
        hud_map_icon(MI_WAY, sx, sy, BIG_K, 0.0f, -1.0f);
    }
    to_big(wx(m->pos[0]), wz(m->pos[2]), &sx, &sy);
    hx = sins(m->faceAngle[1]), hy = coss(m->faceAngle[1]);
    if (m->action == ACT_E64_DRIVE && e64_car_object() != NULL) {
        hx = sins(e64_car_object()->oFaceAngleYaw), hy = coss(e64_car_object()->oFaceAngleYaw);
    }
    hud_map_icon(MI_ARROW_SHADOW, sx + 0.5f, sy + 0.7f, BIG_K, hx, hy);
    hud_map_icon(MI_ARROW, sx, sy, BIG_K, hx, hy);
}

/* the legend, the scale bar, the compass, the cursor (shapes; their words come after) */
static f32 sScaleLen;
static s32 sScaleM;

static void big_furniture(const struct E64Map *map) {
    f32 lx = 226.0f, ly = BIG_BOT - 66.0f, cy = (BIG_TOP + BIG_BOT) * 0.5f;
    static const s32 nice[] = { 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000 };
    s32 i;
    f32 mpp;

    // bands
    quad_v(0, 0, SCREEN_WIDTH, BIG_TOP, cPanel, 235, cPanel, 205);
    quad(0, BIG_TOP, SCREEN_WIDTH, BIG_TOP + 1.0f, cRimLight, 70);
    quad_v(0, BIG_BOT, SCREEN_WIDTH, SCREEN_HEIGHT, cPanel, 205, cPanel, 235);
    quad(0, BIG_BOT - 1.0f, SCREEN_WIDTH, BIG_BOT, cRimLight, 70);
    // the legend panel
    quad(lx - 6.0f, ly - 6.0f, SCREEN_WIDTH - 18.0f, BIG_BOT - 6.0f, cPanel, 170);
    // the scale bar: a round length that is ~50-90 px long
    mpp = map->metersPerUnit / MAX(sZ, 1e-6f);
    sScaleM = nice[0];
    for (i = 0; i < (s32) ARRAY_COUNT(nice); i++) {
        if (nice[i] / mpp <= 90.0f) {
            sScaleM = nice[i];
        }
    }
    sScaleLen = sScaleM / mpp;
    quad(20.0f, BIG_BOT - 12.0f, 22.0f + sScaleLen + 2.0f, BIG_BOT - 6.0f, cBlack, 150);
    quad(22.0f, BIG_BOT - 10.0f, 22.0f + sScaleLen, BIG_BOT - 8.0f, cWhite, 255);
    quad(22.0f, BIG_BOT - 14.0f, 23.5f, BIG_BOT - 8.0f, cWhite, 255);
    quad(22.0f + sScaleLen - 1.5f, BIG_BOT - 14.0f, 22.0f + sScaleLen, BIG_BOT - 8.0f, cWhite, 255);
    // the compass (top right, under the header)
    disc(SCREEN_WIDTH - 32.0f, BIG_TOP + 18.0f, 10.0f, cPanel, 190, 2);
    ring(SCREEN_WIDTH - 32.0f, BIG_TOP + 18.0f, 10.0f, 11.2f, cRimLight, 200, cRimLight, 200, 2);
    {
        f32 xy[6];
        xy[0] = SCREEN_WIDTH - 32.0f, xy[1] = BIG_TOP + 18.0f - 8.5f;
        xy[2] = SCREEN_WIDTH - 32.0f + 2.8f, xy[3] = BIG_TOP + 18.0f - 4.4f;
        xy[4] = SCREEN_WIDTH - 32.0f - 2.8f, xy[5] = BIG_TOP + 18.0f - 4.4f;
        poly(xy, 3, cRed, 255);
    }
    // the cursor (the view's centre): a ring with ticks
    ring(160.0f, cy, 5.0f, 6.4f, cWhite, 230, cWhite, 230, 2);
    ring(160.0f, cy, 6.4f, 7.6f, cBlack, 120, cBlack, 0, 2);
    line(160.0f, cy - 12.0f, 160.0f, cy - 8.0f, 1.3f, cWhite, 230);
    line(160.0f, cy + 8.0f, 160.0f, cy + 12.0f, 1.3f, cWhite, 230);
    line(148.0f, cy, 152.0f, cy, 1.3f, cWhite, 230);
    line(168.0f, cy, 172.0f, cy, 1.3f, cWhite, 230);
}

/* the legend's icons and the compass's N (inside hud_begin / hud_end) */
static void big_icons(void) {
    f32 x = 229.0f, y = BIG_BOT - 61.0f;

    hud_map_icon(MI_STAR, x, y, 1.3f, 0.0f, -1.0f);
    hud_map_icon(MI_RED, x, y + 12.0f, 1.4f, 0.0f, -1.0f);
    hud_map_icon(MI_CAR, x, y + 24.0f, 1.15f, 1.0f, 0.0f);
    hud_map_icon(MI_WAY, x, y + 36.0f, 1.25f, 0.0f, -1.0f);
    hud_map_icon(MI_ARROW_SHADOW, x + 0.45f, y + 48.6f, 1.3f, 0.0f, -1.0f);
    hud_map_icon(MI_ARROW, x, y + 48.0f, 1.3f, 0.0f, -1.0f);
    letter_n(SCREEN_WIDTH - 32.0f, BIG_TOP + 19.5f, 7.0f);
}

static void big_words(UNUSED const struct E64Map *map, s32 menu) {
    u8 buf[64];
    char tmp[40];
    s32 got, i, w, n;
    u8 *name = e64_map_name();
    static const char *legend[5] = { "Power Star", "Red Coin", "Car", "Marker", "Mario" };

    texts_begin();
    if (menu) {
        // (the game's own panel shows the name and the score)
        enc(buf, "\x04 Map", sizeof(buf));
        text_at(20, (s32) BIG_BOT + 6, buf, cWhite, 230);
        texts_end();
        return;
    }
    if (name != NULL) {
        text_at(20, 20, name, cWhite, 255);
    }
    // stars: collected / in this map
    got = 0;
    {
        u32 f = save_file_get_star_flags(gCurrSaveFileNum - 1, COURSE_NUM_TO_INDEX(gCurrCourseNum));
        for (i = 0; i < 7; i++) {
            got += (f >> i) & 1;
        }
    }
    n = MAX(sStarTotal, got);
    tmp[0] = '*', tmp[1] = ' ';
    i = 2;
    if (got >= 10) tmp[i++] = '0' + got / 10;
    tmp[i++] = '0' + got % 10;
    tmp[i++] = ' ', tmp[i++] = 'o', tmp[i++] = 'f', tmp[i++] = ' ';
    if (n >= 10) tmp[i++] = '0' + n / 10;
    tmp[i++] = '0' + n % 10;
    tmp[i] = '\0';
    enc(buf, tmp, sizeof(buf));
    w = text_width(buf);
    text_at(SCREEN_WIDTH - 20 - w, 20, buf, cStar, 255);
    {
        // the legend
        for (i = 0; i < 5; i++) {
            enc(buf, legend[i], sizeof(buf));
            text_at(236, (s32) (BIG_BOT - 66.0f) - 2 + i * 12, buf, cWhite, 235);
        }
        // the scale bar's length
        if (sScaleM >= 1000) {
            tmp[0] = '0' + sScaleM / 1000, tmp[1] = ' ', tmp[2] = 'k', tmp[3] = 'm', tmp[4] = '\0';
        } else {
            i = 0;
            if (sScaleM >= 100) tmp[i++] = '0' + sScaleM / 100;
            if (sScaleM >= 10) tmp[i++] = '0' + (sScaleM / 10) % 10;
            tmp[i++] = '0' + sScaleM % 10;
            tmp[i++] = ' ', tmp[i++] = 'm', tmp[i] = '\0';
        }
        enc(buf, tmp, sizeof(buf));
        text_at(26 + (s32) sScaleLen, (s32) BIG_BOT - 18, buf, cWhite, 255);
        // the controls
        enc(buf, "\x01 Mark  \x03\x06\x07 Zoom  \x02 Mario  \x04 Menu  \x05 Radar", sizeof(buf));
        text_at(20, (s32) BIG_BOT + 6, buf, cWhite, 230);
    }
    texts_end();
}

/* the test tools' input (e64.h testPress / testStick): pressed in the game's controllers, once */
void e64_map_test_input(void) {
    if (gE64Map.testPress != 0) {
        gPlayer1Controller->buttonPressed |= gE64Map.testPress;
        gPlayer3Controller->buttonPressed |= gE64Map.testPress;
        gE64Map.testPress = 0;
    }
    if (gE64Map.testStickX != 0 || gE64Map.testStickY != 0) {
        struct Controller *c = gPlayer3Controller;
        c->stickX = gE64Map.testStickX, c->stickY = gE64Map.testStickY;
        c->stickMag = sqrtf(c->stickX * c->stickX + c->stickY * c->stickY);
    }
}

/* The pause screen (ingame_menu.c render_pause_screen, course levels): the big map. Returns E64_PAUSE_MAP (the map
   page: nothing else to draw), E64_PAUSE_MENU (the map dimmed behind the game's own pause panel: the caller draws
   it) or E64_PAUSE_RESUME (START: back to the game). */
static s32 pause_map(void);

s32 e64_pause_map(void) {
    u32 t0 = osGetCount();
    s32 r = pause_map();
    gE64Map.pauseTicks = osGetCount() - t0;
    return r;
}

static s32 pause_map(void) {
    const struct E64Map *map = map_get();
    struct Controller *c = gPlayer3Controller;
    s32 li, menu, core;
    f32 target, sp;

    if (map == NULL || gE64Map.page == 0) {
        return E64_PAUSE_NONE;
    }
    trig_init();
    scan_objects();
    e64_map_test_input();
    gE64Map.pauseFrames++;
    // the world stops being drawn now; a few frames later nothing in flight reads the page cache: level 1 in
    if (gE64Map.pauseFrames >= 5 && gE64Map.detailLoaded == 0) {
        load_detail(map);
    }
    menu = gE64Map.page == 2;
    if (!menu) {
        // input: the stick pans, C up / down zoom, A places / removes the marker, B back to Mario, R the radar's mode
        sp = 6.0f / gE64Map.zoom;
        if (c->stickMag > 8.0f) {
            f32 k = (c->stickMag - 8.0f) / 56.0f;
            gE64Map.viewX += c->stickX / c->stickMag * k * k * sp * 1.4f + c->stickX / 64.0f * sp * 0.3f;
            gE64Map.viewZ -= c->stickY / c->stickMag * k * k * sp * 1.4f + c->stickY / 64.0f * sp * 0.3f;
        }
        if ((c->buttonPressed & U_CBUTTONS) && gE64Map.zoomStep < sZoomMax) {
            gE64Map.zoomStep++;
            play_sound(SOUND_MENU_CAMERA_ZOOM_IN, gGlobalSoundSource);
        }
        if ((c->buttonPressed & D_CBUTTONS) && gE64Map.zoomStep > 0) {
            gE64Map.zoomStep--;
            play_sound(SOUND_MENU_CAMERA_ZOOM_OUT, gGlobalSoundSource);
        }
        if (c->buttonPressed & A_BUTTON) {
            f32 d = gE64Map.waypoint ? sqrtf(sqr(gE64Map.wayX - gE64Map.viewX) + sqr(gE64Map.wayZ - gE64Map.viewZ)) * gE64Map.zoom : 1e9f;
            if (d < 8.0f) {
                gE64Map.waypoint = FALSE;
                play_sound(SOUND_MENU_CLICK_FILE_SELECT, gGlobalSoundSource);
            } else {
                gE64Map.waypoint = TRUE;
                gE64Map.wayX = gE64Map.viewX, gE64Map.wayZ = gE64Map.viewZ;
                play_sound(SOUND_MENU_STAR_SOUND, gGlobalSoundSource);
            }
        }
        if (c->buttonPressed & B_BUTTON) {
            gE64Map.viewX = wx(gMarioState->pos[0]), gE64Map.viewZ = wz(gMarioState->pos[2]);
            play_sound(SOUND_MENU_CHANGE_SELECT, gGlobalSoundSource);
        }
        if (c->buttonPressed & R_TRIG) {
            gE64Map.north = !gE64Map.north;
            play_sound(SOUND_MENU_CHANGE_SELECT, gGlobalSoundSource);
        }
    }
    target = zoom_step(gE64Map.zoomStep);
    gE64Map.zoom += (target - gE64Map.zoom) * 0.3f;
    {
        // the view never shows much beyond the level (the whole map: centred)
        f32 lx = MAX(0.0f, border_x(map) - 150.0f / gE64Map.zoom), lz = MAX(0.0f, border_z(map) - (BIG_BOT - BIG_TOP) * 0.45f / gE64Map.zoom);
        gE64Map.viewX = CLAMP(gE64Map.viewX, -lx, lx);
        gE64Map.viewZ = CLAMP(gE64Map.viewZ, -lz, lz);
    }
    sVX = gE64Map.viewX, sVZ = gE64Map.viewZ, sZ = gE64Map.zoom;

    st_begin();
    quad(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, cVoid, 255);
    sPauseBudget = PAUSE_LOADS;
    // a continuous world: its whole area under the core's map (which is left out while it is a few pixels big)
    core = !sCwOn || sZ * map->level[0].upt >= 0.5f;
    if (sCwOn) {
        big_cw(map, menu ? 0.0f : BIG_TOP, menu ? (f32) SCREEN_HEIGHT : BIG_BOT);
    }
    // the sharper level once it is in and the map is zoomed in
    li = (gE64Map.detailLoaded == 1 && sZ * map->level[0].upt > 1.25f) ? 1 : 0;
    // ... and the fine one (read tile by tile; level 1 under the tiles not in yet)
    if (core && li == 1 && sPC.n != 0 && sZ * map->level[1].upt > 1.25f) {
        f32 y0c = menu ? 0.0f : BIG_TOP, y1c = menu ? (f32) SCREEN_HEIGHT : BIG_BOT;
        if (big_tiles(map, 2, y0c, y1c, FALSE) != 0) {
            big_tiles(map, 1, y0c, y1c, TRUE);
        }
        li = 2;
    }
    if (core) {
        big_tiles(map, li, menu ? 0.0f : BIG_TOP, menu ? (f32) SCREEN_HEIGHT : BIG_BOT, TRUE);
    }
    if (!menu && core && gE64Map.detailLoaded == 1 && map->labelCount != 0 && gE64Map.zoomStep >= 1) {
        big_labels(map);
    }
    st_end();
    hud_begin();
    big_blips();
    hud_end();
    if (!menu) {
        st_begin();
        big_furniture(map);
        st_end();
        hud_begin();
        big_icons();
        hud_end();
    }
    big_words(map, menu);
    gE64Map.mapFrames++;
    gE64Map.level = li;

    // pages: Z between the map and the game's pause panel; START back to the game
    if (c->buttonPressed & Z_TRIG) {
        gE64Map.page = menu ? 1 : 2;
        play_sound(SOUND_MENU_CHANGE_SELECT, gGlobalSoundSource);
        return gE64Map.page == 2 ? E64_PAUSE_MENU : E64_PAUSE_MAP;
    }
    if (!menu && (c->buttonPressed & START_BUTTON)) {
        return E64_PAUSE_RESUME;
    }
    return menu ? E64_PAUSE_MENU : E64_PAUSE_MAP;
}

/* the world is not drawn while the big map covers the screen (e64_level.c's chunk renderer asks) */
s32 e64_map_hides_world(void) {
    return gE64Map.page != 0;
}
