/**
 * Earth 64: the continuous world (docs/CONTINUOUS_WORLD.md; e64_cworld.h). Regions outside the baked core are
 * synthesized at run time from compact records: display lists into the draw slot's buffer, collision into the
 * staging buffer (as a collision block, which e64_world.c then builds a few hundred triangles a frame). The far
 * layer draws pre-baked coarse tiles (a quadtree, streamed from the ROM) before the scene, with its own projection,
 * and then clears the z-buffer, so the world reaches the horizon.
 *
 * Record layout (all big-endian, region-local units; cworld.js writes it):
 *   E64CRec head (0xC0), [4 x (u16 tlut[16], u8 ci4[512])], s16 water[nWater][6], E64Object objs[nObj],
 *   buildings: u8 n, u8 (quadrant << 4 | style), u16 wall, u16 roof (RGBA5551), s16 baseY, s16 topY,
 *              s16 xz[n][2] (outward normal of edge p->q is (-dz, dx)), u8 roofTris[n - 2][3], padded to 2
 *   roads:     u8 n (<= 16), u8 class, u8 width / 8, u8 flags (1: a deck, s16 y[n] follow), s16 xz[n][2]
 *   trees:     s16 x, z; u8 height / 16; u8 kind
 */
#include <ultra64.h>

#include "sm64.h"
#include "surface_terrains.h"
#include "engine/math_util.h"
#include "game/area.h"
#include "game/camera.h"
#include "game/game_init.h"
#include "game/memory.h"
#include "e64.h"
#include "e64_cworld.h"
#include "e64_plane.h"

#define ALIGN16(x) (((x) + 15) & ~15)
#define ALIGN2(x) (((x) + 1) & ~1)
#define BSIZE(n) ALIGN2(10 + 4 * (n) + 3 * ((n) - 2))

void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
extern struct CameraFOVStatus sFOVState;          // (camera.c)

struct E64CWState gE64CW;

static struct E64CWorld sH __attribute__((aligned(16)));
static s32 sOn;
static s32 sR;                      // region size (units)
static u8 *sRec;                    // a region's record (one at a time)
static u32 sRecSize;
static u16 *sRes;                   // the resident textures
static s32 sFog;                    // the near pass fogs (the header's fog is set)

static inline u16 rd16(const u8 *p) {
    return (u16) ((p[0] << 8) | p[1]);
}
static inline s16 rds16(const u8 *p) {
    return (s16) ((p[0] << 8) | p[1]);
}

/* ------------------------------------------------------------------------------------ the region table */

#define TAB_CACHE 64
static struct {
    s32 key;
    struct E64CRegion e;
} sTab[TAB_CACHE];
static u8 sTabBuf[32] __attribute__((aligned(16)));

static s32 entry(s32 i, s32 j, struct E64CRegion *out) {
    s32 key, k;
    u32 at;
    if (!sOn || i < 0 || j < 0 || i >= sH.nx || j >= sH.nz) {
        return FALSE;
    }
    key = j * sH.nx + i;
    k = key & (TAB_CACHE - 1);
    if (sTab[k].key != key + 1) {
        at = sH.table + (u32) key * sizeof(struct E64CRegion);
        dma_read(sTabBuf, (u8 *) (E64_BLOB_ROM + (at & ~15)), (u8 *) (E64_BLOB_ROM + (at & ~15) + 16));
        bcopy(sTabBuf + (at & 15), &sTab[k].e, sizeof(struct E64CRegion));
        sTab[k].key = key + 1;
    }
    *out = sTab[k].e;
    return out->rom != 0 && out->size16 != 0;
}

/* the region's record into sRec -> its size, 0: none */
static u32 load_rec(s32 i, s32 j, u16 *objBase) {
    struct E64CRegion e;
    u32 size;
    if (!entry(i, j, &e) || sRec == NULL) {
        return 0;
    }
    size = (u32) e.size16 * 16;
    if (size > sRecSize) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return 0;
    }
    dma_read(sRec, (u8 *) (E64_BLOB_ROM + e.rom), (u8 *) (E64_BLOB_ROM + e.rom + size));
    if (objBase != NULL) {
        *objBase = e.objBase;
    }
    return size;
}

/* ------------------------------------------------------------------------------------ loading */

static void far_init(void);
static struct E64FarTile *sFar;
static struct E64FarTile *sFarTab; // (the far layer's tile table, loaded: sFar once its cache is in RAM too)

static void sky_load(const struct E64World *w);

s32 e64_cw_load(const struct E64World *w) {
    struct E64Header *hd = gE64.header;
    s32 k;

    sOn = FALSE;
    bzero(&gE64CW, sizeof(gE64CW));
    sRec = NULL, sRes = NULL;
    sFar = sFarTab = NULL; // (far_init: a far layer's table; e64_cw_far_alloc its cache)
    sky_load(w);
    if (w == NULL || w->reserved[0] == 0) {
        return FALSE;
    }
    dma_read((u8 *) &sH, (u8 *) (E64_BLOB_ROM + w->reserved[0]), (u8 *) (E64_BLOB_ROM + w->reserved[0] + sizeof(sH)));
    if (sH.magic[0] != 'E' || sH.magic[1] != '6' || sH.magic[2] != '4' || sH.magic[3] != 'C' || sH.version != 1
        || sH.nx == 0 || sH.nz == 0) {
        return FALSE;
    }
    sR = w->regionSize;
    if (sH.table == 0) {
        // far only (v4far.js): a seamless world's own far layer -- no synthesized regions, the world's grid
        sFog = FALSE;
        far_init();
        return FALSE;
    }
    for (k = 0; k < TAB_CACHE; k++) {
        sTab[k].key = 0;
    }
    sRecSize = (u32) sH.recMax16 * 16;
    sRec = main_pool_alloc(ALIGN16(sRecSize), MEMORY_POOL_LEFT);
    if (sH.resSize != 0) {
        sRes = main_pool_alloc(ALIGN16(sH.resSize), MEMORY_POOL_LEFT);
        if (sRes != NULL) {
            dma_read((u8 *) sRes, (u8 *) (E64_BLOB_ROM + sH.res), (u8 *) (E64_BLOB_ROM + sH.res + sH.resSize));
        }
    }
    if (sRec == NULL || sRes == NULL) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return FALSE;
    }
    sFog = hd != NULL && hd->fogFar > hd->fogNear && hd->fogFar < 1000;
    sOn = TRUE;
    gE64CW.on = TRUE;
    far_init();
    return TRUE;
}

static void far_drain(void);
static u8 *sSky;

void e64_cw_unload(void) {
    far_drain();
    sFarTab = NULL;
    sOn = FALSE;
    gE64CW.on = FALSE;
    sSky = NULL;
}

s32 e64_cw_dims(s32 *nx, s32 *nz, s32 *x0, s32 *z0, s32 *coreI, s32 *coreJ) {
    if (!sOn) {
        return FALSE;
    }
    *nx = sH.nx, *nz = sH.nz, *x0 = sH.x0, *z0 = sH.z0, *coreI = sH.coreI, *coreJ = sH.coreJ;
    return TRUE;
}

u32 e64_cw_block(s32 slot) {
    if (!sOn || slot < 0x4C || slot > 0x5C || (slot & 3)) {
        return 0;
    }
    return *(u32 *) ((u8 *) &sH + slot);
}

s32 e64_cw_has(s32 i, s32 j) {
    struct E64CRegion e;
    return entry(i, j, &e);
}

/* ------------------------------------------------------------------------------------ the record */

struct Parsed {
    const struct E64CRec *h;
    const u8 *tex;                  // 4 x (tlut, ci4), or one (flags bit 2), or NULL
    u32 texBytes;
    const s16 *water;
    const u8 *objs;
    const u8 *build, *road, *tree;
};

static s32 parse(u32 size, struct Parsed *p) {
    const u8 *q = sRec + E64_CW_REC_HEAD;
    p->h = (const struct E64CRec *) sRec;
    p->tex = NULL, p->texBytes = 0;
    if (p->h->flags & 1) {
        p->tex = q;
        p->texBytes = (p->h->flags & 4) ? E64_CW_QTEX : 4 * E64_CW_QTEX;
        q += p->texBytes;
    }
    p->water = (const s16 *) q;
    q += 12 * p->h->nWater;
    p->objs = q;
    q += sizeof(struct E64Object) * p->h->nObj;
    p->build = q;
    q += p->h->buildBytes;
    p->road = q;
    q += p->h->roadBytes;
    p->tree = q;
    q += 6 * p->h->nTree;
    return q <= sRec + size;
}

/* the ground's height at a region-local point (the mesh's own triangles) */
static f32 terrain_y(const s16 *h, f32 x, f32 z) {
    f32 cell = (f32) (sR >> 3), fx = (x + sR * 0.5f) / cell, fz = (z + sR * 0.5f) / cell, tx, tz, a, b, c, d;
    s32 ci, ri;
    fx = fx < 0.0f ? 0.0f : fx > 8.0f ? 8.0f : fx;
    fz = fz < 0.0f ? 0.0f : fz > 8.0f ? 8.0f : fz;
    ci = (s32) fx, ri = (s32) fz;
    if (ci > 7) ci = 7;
    if (ri > 7) ri = 7;
    tx = fx - ci, tz = fz - ri;
    a = h[ri * 9 + ci], b = h[ri * 9 + ci + 1], c = h[(ri + 1) * 9 + ci], d = h[(ri + 1) * 9 + ci + 1];
    if (tx >= tz) {
        return a + (b - a) * tx + (d - b) * tz;
    }
    return a + (d - c) * tx + (c - a) * tz;
}

static inline f32 fsqrt(f32 v) {
    f32 r;
    __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(v));
    return r;
}

/* ------------------------------------------------------------------------------------ display lists */

// the bound the compiler uses too (web/js/n64/cworld.js drawBytes): Gfx commands per element
#define G_HEAD 14                   // a chunk's material set-up
#define G_END 9                     // ... and the state it leaves
#define G_TEXLOAD 18                // a texture (+ its TLUT)
#define MAX_CHUNKS 12

static const u32 sRM1[8] = { G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_DECAL, G_RM_AA_ZB_OPA_INTER,
                             G_RM_AA_ZB_TEX_EDGE, G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_DECAL, G_RM_AA_ZB_XLU_INTER };
static const u32 sRM2[8] = { G_RM_AA_ZB_OPA_SURF2, G_RM_AA_ZB_OPA_SURF2, G_RM_AA_ZB_OPA_DECAL2, G_RM_AA_ZB_OPA_INTER2,
                             G_RM_AA_ZB_TEX_EDGE2, G_RM_AA_ZB_XLU_SURF2, G_RM_AA_ZB_XLU_DECAL2, G_RM_AA_ZB_XLU_INTER2 };

enum { CC_TEX, CC_TEXA, CC_SHADE, CC_SHADE_PA };

static Gfx *combine(Gfx *g, s32 cc) {
    if (sFog) {
        switch (cc) {
            case CC_TEX: gDPSetCombineLERP(g++, TEXEL0, 0, SHADE, 0, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED); break;
            case CC_TEXA: gDPSetCombineLERP(g++, TEXEL0, 0, SHADE, 0, 0, 0, 0, TEXEL0, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED); break;
            case CC_SHADE: gDPSetCombineLERP(g++, 0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED); break;
            default: gDPSetCombineLERP(g++, 0, 0, 0, SHADE, 0, 0, 0, PRIMITIVE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED); break;
        }
    } else {
        switch (cc) {
            case CC_TEX: gDPSetCombineLERP(g++, TEXEL0, 0, SHADE, 0, 0, 0, 0, SHADE, TEXEL0, 0, SHADE, 0, 0, 0, 0, SHADE); break;
            case CC_TEXA: gDPSetCombineLERP(g++, TEXEL0, 0, SHADE, 0, 0, 0, 0, TEXEL0, TEXEL0, 0, SHADE, 0, 0, 0, 0, TEXEL0); break;
            case CC_SHADE: gDPSetCombineLERP(g++, 0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, SHADE); break;
            default: gDPSetCombineLERP(g++, 0, 0, 0, SHADE, 0, 0, 0, PRIMITIVE, 0, 0, 0, SHADE, 0, 0, 0, PRIMITIVE); break;
        }
    }
    return g;
}

#define OWNED_GEOM (G_ZBUFFER | G_SHADE | G_SHADING_SMOOTH | G_CULL_BOTH | G_FOG | G_LIGHTING | G_TEXTURE_GEN \
                    | G_TEXTURE_GEN_LINEAR)
#define DEFAULT_GEOM (G_ZBUFFER | G_SHADE | G_SHADING_SMOOTH | G_CULL_BACK | G_LIGHTING)

static Gfx *mat_begin(Gfx *g, s32 layer, s32 cull, s32 cc) {
    gDPPipeSync(g++);
    gSPGeometryMode(g++, OWNED_GEOM, G_ZBUFFER | G_SHADE | G_SHADING_SMOOTH | (cull ? G_CULL_BACK : 0) | (sFog ? G_FOG : 0));
    if (sFog) {
        gDPSetCycleType(g++, G_CYC_2CYCLE);
        gDPSetRenderMode(g++, G_RM_FOG_SHADE_A, sRM2[layer]);
    } else {
        gDPSetCycleType(g++, G_CYC_1CYCLE);
        gDPSetRenderMode(g++, sRM1[layer], sRM2[layer]);
    }
    gDPSetTextureFilter(g++, G_TF_BILERP);
    gDPSetTexturePersp(g++, G_TP_PERSP);
    g = combine(g, cc);
    return g;
}

static Gfx *mat_end(Gfx *g, s32 layer) {
    gDPPipeSync(g++);
    gDPSetTextureLUT(g++, G_TT_NONE);
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetCombineMode(g++, G_CC_SHADE, G_CC_SHADE);
    gSPGeometryMode(g++, OWNED_GEOM, DEFAULT_GEOM);
    gDPSetCycleType(g++, G_CYC_1CYCLE);
    gDPSetRenderMode(g++, sRM1[layer], sRM2[layer]);
    gSPEndDisplayList(g++);
    return g;
}

/* a resident RGBA16 texture (wrapping; the tree clamps) */
static Gfx *load_res(Gfx *g, s32 k) {
    void *t = (u8 *) sRes + k * 2048;
    gDPPipeSync(g++);
    gDPSetTextureLUT(g++, G_TT_NONE);
    if (k == E64_CW_TEX_TREE) {
        gDPLoadTextureBlock(g++, VIRTUAL_TO_PHYSICAL(t), G_IM_FMT_RGBA, G_IM_SIZ_16b, 32, 64, 0, G_TX_CLAMP,
                            G_TX_CLAMP, 5, 6, G_TX_NOLOD, G_TX_NOLOD);
    } else {
        gDPLoadTextureBlock(g++, VIRTUAL_TO_PHYSICAL(t), G_IM_FMT_RGBA, G_IM_SIZ_16b, 32, 32, 0, G_TX_WRAP | G_TX_NOMIRROR,
                            G_TX_WRAP | G_TX_NOMIRROR, 5, 5, G_TX_NOLOD, G_TX_NOLOD);
    }
    gSPTexture(g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
    return g;
}

static inline void vset(Vtx *v, s32 x, s32 y, s32 z, s32 s, s32 t, u32 c) {
    v->v.ob[0] = x, v->v.ob[1] = y, v->v.ob[2] = z;
    v->v.flag = 0;
    v->v.tc[0] = s, v->v.tc[1] = t;
    v->v.cn[0] = c >> 24, v->v.cn[1] = c >> 16, v->v.cn[2] = c >> 8, v->v.cn[3] = c;
}

/* RGBA5551 -> RGBA8888 scaled by k/256 */
static inline u32 col_of(u16 c, s32 k) {
    s32 r = (((c >> 11) & 31) * 33 >> 2) * k >> 8, gg = (((c >> 6) & 31) * 33 >> 2) * k >> 8,
        b = (((c >> 1) & 31) * 33 >> 2) * k >> 8;
    if (r > 255) r = 255;
    if (gg > 255) gg = 255;
    if (b > 255) b = 255;
    return (r << 24) | (gg << 16) | (b << 8) | 255;
}

/* the sun: light of a wall facing (nx, nz) -> 0..256 */
static inline s32 wall_light(f32 nx, f32 nz) {
    f32 d = nx * -0.55f + nz * 0.83f; // (from the south-west)
    return 196 + (s32) (d > 0.0f ? d * 60.0f : d * 56.0f);
}

/* the draw bytes the record needs (cworld.js drawBytes computes the same bound) */
static u32 draw_need(const struct Parsed *p, u32 *gfxOut, u32 *vtxOut) {
    const struct E64CRec *h = p->h;
    const u8 *q = p->build;
    u32 gfx = MAX_CHUNKS * (G_HEAD + G_END), vtx = 0;
    s32 k;
    gfx += 4 * (G_TEXLOAD + 1 + 8);
    vtx += 4 * 25;
    for (k = 0; k < h->nBuild; k++) {
        s32 n = q[0];
        vtx += 5 * n;
        gfx += G_TEXLOAD + 2 * n + 8;
        q += BSIZE(n);
    }
    q = p->road;
    for (k = 0; k < h->nRoad; k++) {
        s32 n = q[0], deck = q[3] & 1;
        vtx += 4 * n; // (a deck: top and underside; on the ground: the road and its sidewalks)
        gfx += G_TEXLOAD + 4 * n + 4;
        q += 4 + 4 * n + (deck ? 2 * n : 0);
    }
    gfx += 4 * (G_TEXLOAD + 4); // (the roofs' photo, a quadrant each)
    vtx += 8 * h->nTree;
    gfx += 3 * h->nTree + G_TEXLOAD;
    vtx += 4 * 64;
    gfx += 2 * 64 + 4;
    *gfxOut = gfx, *vtxOut = vtx;
    return MAX_CHUNKS * sizeof(struct E64Chunk) + 8 * gfx + 16 * vtx + p->texBytes;
}

struct Out {
    Gfx *g, *gEnd;
    Vtx *v, *vEnd;
    struct E64Chunk *chunks;
    s32 nChunks;
    Gfx *dl;                        // the open chunk's list
};

static void chunk_open(struct Out *o, s32 layer, s32 cull, s32 cc) {
    o->dl = o->g;
    o->g = mat_begin(o->g, layer, cull, cc);
}

static void chunk_close(struct Out *o, s32 layer, s32 x0, s32 z0, s32 x1, s32 z1, s32 y0, s32 y1, s32 lodFar) {
    struct E64Chunk *c;
    o->g = mat_end(o->g, layer);
    if (o->nChunks >= MAX_CHUNKS || x1 < x0) {
        if (x1 >= x0) {
            gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        }
        return;
    }
    c = &o->chunks[o->nChunks++];
    c->minX = x0, c->minZ = z0, c->maxX = x1, c->maxZ = z1;
    c->minY = y0, c->maxY = y1;
    c->layer = layer;
    c->lodFar = lodFar;
    c->lodNear = 0;
    c->flags = 0;
    c->displayList = VIRTUAL_TO_PHYSICAL(o->dl);
    c->page = 0;
    c->altPage = 0;
}

/* vertices: room for n more (NULL: none left, the element is left out) */
static Vtx *vtx_take(struct Out *o, s32 n) {
    Vtx *v = o->v;
    if (o->v + n > o->vEnd) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return NULL;
    }
    o->v += n;
    return v;
}

static void draw_ground(struct Out *o, const struct Parsed *p, const u8 *tex) {
    const s16 *h = p->h->h;
    s32 q, r, c, half = sR >> 1, cell = sR >> 3, one = (p->h->flags & 4) != 0;
    s32 y0 = 32767, y1 = -32768;
    for (r = 0; r < 81; r++) {
        y0 = MIN(y0, h[r]);
        y1 = MAX(y1, h[r]);
    }
    for (q = 0; q < 4; q++) {
        s32 qx = q & 1, qz = q >> 1;
        Vtx *v = vtx_take(o, 25), *w;
        if (v == NULL) {
            return;
        }
        chunk_open(o, 1, TRUE, tex != NULL ? CC_TEX : CC_SHADE);
        if (tex != NULL) {
            const u8 *t = tex + (one ? 0 : q * E64_CW_QTEX);
            gDPSetTextureLUT(o->g++, G_TT_RGBA16);
            gDPLoadTLUT_pal16(o->g++, 0, VIRTUAL_TO_PHYSICAL(t));
            gDPLoadTextureBlock_4b(o->g++, VIRTUAL_TO_PHYSICAL(t + 32), G_IM_FMT_CI, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP,
                                   5, 5, G_TX_NOLOD, G_TX_NOLOD);
            gSPTexture(o->g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        }
        w = v;
        for (r = 0; r <= 4; r++) {
            for (c = 0; c <= 4; c++) {
                s32 gc = qx * 4 + c, gr = qz * 4 + r;
                // (31 texel steps over the quadrant: its edge texels are its neighbours' too)
                vset(w++, gc * cell - half, h[gr * 9 + gc], gr * cell - half, one ? (gc * 31 * 32) / 8 : (c * 31 * 32) / 4,
                     one ? (gr * 31 * 32) / 8 : (r * 31 * 32) / 4,
                     tex != NULL ? 0xFFFFFFFF : 0x707A60FF);
            }
        }
        gSPVertex(o->g++, VIRTUAL_TO_PHYSICAL(v), 25, 0);
        for (r = 0; r < 4; r++) {
            for (c = 0; c < 4; c++) {
                s32 a = r * 5 + c, b = a + 1, cc = a + 5, d = a + 6;
                gSP2Triangles(o->g++, a, cc, d, 0, a, d, b, 0);
            }
        }
        chunk_close(o, 1, qx * 4 * cell - half, qz * 4 * cell - half, (qx + 1) * 4 * cell - half,
                    (qz + 1) * 4 * cell - half, y0, y1, 0);
    }
}

static void flush_quads(struct Out *o, Vtx *batch, s32 bn) {
    s32 e;
    if (bn <= 0) {
        return;
    }
    gSPVertex(o->g++, VIRTUAL_TO_PHYSICAL(batch), bn, 0);
    for (e = 0; e < bn; e += 4) {
        gSP2Triangles(o->g++, e, e + 1, e + 2, 0, e, e + 2, e + 3, 0);
    }
}

/* the buildings of one quadrant (sorted by quadrant, then style in the record): walls first (textured), then roofs
   (shade only) -> the next building */
static inline u32 ao_of(u32 c, s32 k) {
    s32 r = ((c >> 24) & 255) * k >> 8, g = ((c >> 16) & 255) * k >> 8, b = ((c >> 8) & 255) * k >> 8;
    return (MIN(r, 255) << 24) | (MIN(g, 255) << 16) | (MIN(b, 255) << 8) | 255;
}

static const u8 *draw_buildings(struct Out *o, const u8 *q, s32 count, s32 *done, s32 quad, const u8 *tex, s32 one) {
    const u8 *b;
    s32 k, k0 = *done, k1, style = -1, x0 = 32767, z0 = 32767, x1 = -32768, z1 = -32768, y0 = 32767, y1 = -32768;
    Vtx *batch = NULL;
    s32 bn = 0;

    for (k1 = k0, b = q; k1 < count && (b[1] >> 4) == quad; k1++) {
        b += BSIZE(b[0]);
    }
    if (k1 == k0) {
        return q;
    }
    chunk_open(o, 1, TRUE, CC_TEX);
    for (k = k0, b = q; k < k1; k++, b += BSIZE(b[0])) {
        s32 n = b[0], st = b[1] & 15, e, by = rds16(b + 6), ty = rds16(b + 8), tv, tint, tall;
        u16 wall = rd16(b + 2);
        const u8 *xz = b + 10;
        tv = (ty - by) * 32 / 50; // (0.5 m a texel)
        if (tv > 32767) tv = 32767;
        // (each building its own shade of its colour: +-9 %, from its first corner)
        tint = 233 + ((rds16(xz) * 7 + rds16(xz + 2) * 13) & 47);
        tall = ty - by > 3000;
        if (st != style) {
            flush_quads(o, batch, bn);
            bn = 0;
            o->g = load_res(o->g, st < 4 ? st : E64_CW_TEX_PLAIN);
            style = st;
        }
        for (e = 0; e < n; e++) {
            s32 e2 = e + 1 == n ? 0 : e + 1;
            s32 ax = rds16(xz + 4 * e), az = rds16(xz + 4 * e + 2), bx = rds16(xz + 4 * e2), bz = rds16(xz + 4 * e2 + 2);
            f32 dx = bx - ax, dz = bz - az, len = fsqrt(dx * dx + dz * dz);
            s32 tu;
            u32 c;
            Vtx *v;
            if (len < 1.0f) {
                continue;
            }
            if (bn + 4 > 32) {
                flush_quads(o, batch, bn);
                bn = 0;
            }
            v = vtx_take(o, 4);
            if (v == NULL) {
                break;
            }
            if (bn == 0) {
                batch = v;
            }
            c = col_of(wall, wall_light(-dz / len, dx / len) * tint >> 8);
            tu = (s32) (len * (32.0f / 50.0f));
            if (tu > 32767) tu = 32767;
            // (the outward normal is (-dz, dx): p_bottom, q_bottom, q_top, p_top faces out)
            // (ambient occlusion: the foot darker, the street's shadow; the top catches the sky)
            vset(&v[0], ax, by, az, 0, tv, ao_of(c, 150));
            vset(&v[1], bx, by, bz, tu, tv, ao_of(c, 150));
            vset(&v[2], bx, ty, bz, tu, 0, ao_of(c, tall ? 268 : 256));
            vset(&v[3], ax, ty, az, 0, 0, ao_of(c, tall ? 268 : 256));
            bn += 4;
            x0 = MIN(x0, MIN(ax, bx)), x1 = MAX(x1, MAX(ax, bx));
            z0 = MIN(z0, MIN(az, bz)), z1 = MAX(z1, MAX(az, bz));
        }
        y0 = MIN(y0, by), y1 = MAX(y1, ty);
    }
    flush_quads(o, batch, bn);
    // roofs: the region's photo over them (it was taken from above: the roofs are in it), else their colour
    gDPPipeSync(o->g++);
    if (tex != NULL) {
        const u8 *t = tex + (one ? 0 : quad * E64_CW_QTEX);
        gDPSetTextureLUT(o->g++, G_TT_RGBA16);
        gDPLoadTLUT_pal16(o->g++, 0, VIRTUAL_TO_PHYSICAL(t));
        gDPLoadTextureBlock_4b(o->g++, VIRTUAL_TO_PHYSICAL(t + 32), G_IM_FMT_CI, 32, 32, 0, G_TX_CLAMP, G_TX_CLAMP,
                               5, 5, G_TX_NOLOD, G_TX_NOLOD);
        gSPTexture(o->g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        o->g = combine(o->g, CC_TEX);
    } else {
        gSPTexture(o->g++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
        o->g = combine(o->g, CC_SHADE);
    }
    for (k = k0, b = q; k < k1; k++, b += BSIZE(b[0])) {
        s32 n = b[0], e, ty = rds16(b + 8);
        // (towers: their roof is not where the photo shows it -- the camera saw them leaning: their own colour)
        s32 photo = tex != NULL && ty - rds16(b + 6) < 4000;
        u32 c = photo ? 0xF4F4F4FF : col_of(rd16(b + 4), 236);
        // (the photo's texel grid: the quadrant's 4 cells or the region's 8 over 31 texels, as the ground's)
        s32 span = (one ? 8 : 4) * (sR >> 3), ox = one ? -(sR >> 1) : (quad & 1 ? 0 : -(sR >> 1)),
            oz = one ? -(sR >> 1) : (quad & 2 ? 0 : -(sR >> 1));
        const u8 *xz = b + 10, *tri = b + 10 + 4 * n;
        Vtx *v;
        if (n < 3 || n > 32 || (v = vtx_take(o, n)) == NULL) {
            continue;
        }
        if (tex != NULL) {
            gDPPipeSync(o->g++);
            o->g = combine(o->g, photo ? CC_TEX : CC_SHADE);
        }
        for (e = 0; e < n; e++) {
            s32 x = rds16(xz + 4 * e), z = rds16(xz + 4 * e + 2), ts = (x - ox) * (31 * 32) / span,
                tt = (z - oz) * (31 * 32) / span;
            vset(&v[e], x, ty, z, MAX(MIN(ts, 32767), -32768), MAX(MIN(tt, 32767), -32768), c);
        }
        gSPVertex(o->g++, VIRTUAL_TO_PHYSICAL(v), n, 0);
        for (e = 0; e + 1 < n - 2; e += 2) {
            gSP2Triangles(o->g++, tri[3 * e], tri[3 * e + 1], tri[3 * e + 2], 0, tri[3 * e + 3], tri[3 * e + 4],
                          tri[3 * e + 5], 0);
        }
        if (e < n - 2) {
            gSP1Triangle(o->g++, tri[3 * e], tri[3 * e + 1], tri[3 * e + 2], 0);
        }
    }
    chunk_close(o, 1, x0, z0, x1, z1, y0, y1, 0);
    *done = k1;
    return b;
}

/* a road's strip (left / right per point, mitred): on the ground (decal) or a deck (its own heights, both faces) */
static s32 road_strip(Vtx *v, const u8 *r, const s16 *h, s32 deck, s32 under, s32 walk) {
    s32 n = r[0], cls = r[1], k, half = r[2] * 4 + walk;
    const u8 *xz = r + 4, *ys = r + 4 + 4 * n;
    f32 acc = 0.0f;
    u32 c = walk ? 0xE4E2DCFF : deck ? (under ? 0x606060FF : 0xE0E0E0FF) : (cls == 0 ? 0xF0F0F0FF : 0xE8E8E8FF);
    for (k = 0; k < n; k++) {
        s32 ka = k > 0 ? k - 1 : k, kb = k + 1 < n ? k + 1 : k;
        f32 px = rds16(xz + 4 * k), pz = rds16(xz + 4 * k + 2);
        f32 dx = rds16(xz + 4 * kb) - rds16(xz + 4 * ka), dz = rds16(xz + 4 * kb + 2) - rds16(xz + 4 * ka + 2);
        f32 len = fsqrt(dx * dx + dz * dz), nx, nz, m = 1.0f, y;
        if (len < 0.5f) {
            dx = 1.0f, dz = 0.0f, len = 1.0f;
        }
        nx = -dz / len, nz = dx / len;
        if (k > 0 && k + 1 < n) {
            // (the miter: the segment's own normal against the average)
            f32 sx = rds16(xz + 4 * k) - rds16(xz + 4 * ka), sz = rds16(xz + 4 * k + 2) - rds16(xz + 4 * ka + 2);
            f32 sl = fsqrt(sx * sx + sz * sz);
            if (sl > 0.5f) {
                f32 dot = (-sz / sl) * nx + (sx / sl) * nz;
                m = dot > 0.5f ? 1.0f / dot : 2.0f;
            }
            acc += sl;
        } else if (k > 0) {
            f32 sx = px - rds16(xz + 4 * ka), sz = pz - rds16(xz + 4 * ka + 2);
            acc += fsqrt(sx * sx + sz * sz);
        }
        y = deck ? (f32) rds16(ys + 2 * k) - (under ? 60.0f : 0.0f) : terrain_y(h, px, pz) + (walk ? 2.0f : 3.0f);
        {
            // (the road: 32 texels along = 25 units x 32; the sidewalk: its slabs square, 32 texels = 4 m across)
            s32 t = (s32) (acc * (walk ? (32.0f * 32.0f / 400.0f) : (32.0f / 25.0f))) & 0x7FFF;
            s32 lx = (s32) (px - nx * half * m), lz = (s32) (pz - nz * half * m);
            s32 rx = (s32) (px + nx * half * m), rz = (s32) (pz + nz * half * m);
            vset(&v[2 * k], lx, (s32) y, lz, 0, t, c);
            vset(&v[2 * k + 1], rx, (s32) y, rz, walk ? (half * 2 * 32 * 32 / 400) & 0x7FFF : 32 * 32, t, c);
        }
    }
    return n;
}

static void draw_roads(struct Out *o, const struct Parsed *p, s32 decks) {
    const u8 *r;
    s32 k, cls = -1, any = FALSE, x0 = 32767, z0 = 32767, x1 = -32768, z1 = -32768, y0 = 32767, y1 = -32768, pass;
    // (pass 0: the sidewalks, 3.5 m each side, under the roads -- ground roads, worlds with the texture; pass 1: roads)
    for (pass = decks || sH.resSize < E64_CW_TEX_COUNT * 2048 || (gE64CW.dbg & 2) ? 1 : 0; pass < 2; pass++)
    for (k = 0, r = p->road; k < p->h->nRoad; k++, r += 4 + 4 * r[0] + ((r[3] & 1) ? 2 * r[0] : 0)) {
        s32 n = r[0], deck = r[3] & 1, e, side;
        if (deck != decks || n < 2 || n > 16) {
            continue;
        }
        if (!any) {
            chunk_open(o, decks ? 1 : 2, TRUE, CC_TEX);
            any = TRUE;
        }
        if ((pass == 0 ? 9 : r[1]) != cls) {
            cls = pass == 0 ? 9 : r[1];
            o->g = load_res(o->g, pass == 0 ? E64_CW_TEX_SIDEWALK : cls == 0 ? E64_CW_TEX_ROAD_MAJOR : E64_CW_TEX_ROAD_MINOR);
        }
        for (side = 0; side <= decks; side++) {
            Vtx *v = vtx_take(o, 2 * n);
            if (v == NULL) {
                break;
            }
            road_strip(v, r, p->h->h, deck, side, pass == 0 ? 350 : 0);
            for (e = 0; e < 2 * n; e++) {
                x0 = MIN(x0, v[e].v.ob[0]), x1 = MAX(x1, v[e].v.ob[0]);
                z0 = MIN(z0, v[e].v.ob[2]), z1 = MAX(z1, v[e].v.ob[2]);
                y0 = MIN(y0, v[e].v.ob[1]), y1 = MAX(y1, v[e].v.ob[1]);
            }
            gSPVertex(o->g++, VIRTUAL_TO_PHYSICAL(v), 2 * n, 0);
            for (e = 0; e + 1 < n; e++) {
                s32 L = 2 * e, R = 2 * e + 1, L2 = 2 * e + 2, R2 = 2 * e + 3;
                if (side == 0) {
                    gSP2Triangles(o->g++, L, R2, L2, 0, L, R, R2, 0);
                } else {
                    gSP2Triangles(o->g++, L, L2, R2, 0, L, R2, R, 0);
                }
            }
        }
    }
    if (any) {
        chunk_close(o, decks ? 1 : 2, x0, z0, x1, z1, y0 - 4, y1 + 4, 0);
    }
}

static void draw_trees(struct Out *o, const struct Parsed *p) {
    const u8 *t = p->tree;
    s32 k, bn = 0, x0 = 32767, z0 = 32767, x1 = -32768, z1 = -32768, y0 = 32767, y1 = -32768;
    Vtx *batch = NULL;
    if (p->h->nTree == 0) {
        return;
    }
    chunk_open(o, 4, FALSE, CC_TEXA);
    o->g = load_res(o->g, E64_CW_TEX_TREE);
    for (k = 0; k < p->h->nTree; k++, t += 6) {
        s32 x = rds16(t), z = rds16(t + 2), ht = t[4] * 16, w = ht * 3 / 10, kind = t[5];
        s32 y = (s32) terrain_y(p->h->h, x, z) - 20;
        u32 c = kind & 1 ? 0xD8E8C8FF : 0xF0F0E0FF;
        Vtx *v;
        if (bn + 8 > 32) {
            flush_quads(o, batch, bn);
            bn = 0;
        }
        v = vtx_take(o, 8);
        if (v == NULL) {
            break;
        }
        if (bn == 0) {
            batch = v;
        }
        vset(&v[0], x - w, y, z, 0, 64 * 32, c);
        vset(&v[1], x + w, y, z, 32 * 32, 64 * 32, c);
        vset(&v[2], x + w, y + ht, z, 32 * 32, 0, c);
        vset(&v[3], x - w, y + ht, z, 0, 0, c);
        vset(&v[4], x, y, z - w, 0, 64 * 32, c);
        vset(&v[5], x, y, z + w, 32 * 32, 64 * 32, c);
        vset(&v[6], x, y + ht, z + w, 32 * 32, 0, c);
        vset(&v[7], x, y + ht, z - w, 0, 0, c);
        bn += 8;
        x0 = MIN(x0, x - w), x1 = MAX(x1, x + w), z0 = MIN(z0, z - w), z1 = MAX(z1, z + w);
        y0 = MIN(y0, y), y1 = MAX(y1, y + ht);
    }
    flush_quads(o, batch, bn);
    chunk_close(o, 4, x0, z0, x1, z1, y0, y1, 48); // (trees within 48 x 256 units)
}

static void draw_water(struct Out *o, const struct Parsed *p) {
    const struct E64CRec *h = p->h;
    s32 r, c, bn = 0, any = FALSE, half = sR >> 1, cell = sR >> 3, y = h->waterY;
    Vtx *batch = NULL;
    if (!(h->flags & 2)) {
        return;
    }
    for (r = 0; r < 8; r++) {
        for (c = 0; c < 8;) {
            s32 c1;
            Vtx *v;
            if (!(h->water[r] & (1 << c))) {
                c++;
                continue;
            }
            for (c1 = c; c1 < 8 && (h->water[r] & (1 << c1)); c1++) {
            }
            if (!any) {
                chunk_open(o, 5, TRUE, CC_SHADE_PA);
                gDPSetPrimColor(o->g++, 0, 0, 255, 255, 255, 150);
                any = TRUE;
            }
            if (bn + 4 > 32) {
                flush_quads(o, batch, bn);
                bn = 0;
            }
            v = vtx_take(o, 4);
            if (v == NULL) {
                break;
            }
            if (bn == 0) {
                batch = v;
            }
            // (up: a, c', d, b as the ground's cells)
            vset(&v[0], c * cell - half, y, r * cell - half, 0, 0, 0x30506AFF);
            vset(&v[1], c * cell - half, y, (r + 1) * cell - half, 0, 0, 0x30506AFF);
            vset(&v[2], c1 * cell - half, y, (r + 1) * cell - half, 0, 0, 0x30506AFF);
            vset(&v[3], c1 * cell - half, y, r * cell - half, 0, 0, 0x30506AFF);
            bn += 4;
            c = c1;
        }
    }
    if (any) {
        flush_quads(o, batch, bn);
        chunk_close(o, 5, -half, -half, half, half, y - 4, y + 4, 0);
    }
}

void e64_cw_draw(struct E64DrawSlot *d, s32 i, s32 j, u32 bufSize) {
    struct Parsed p;
    struct Out o;
    u32 size, need, gfx, vtx, t0 = osGetCount();
    u8 *tex = NULL;
    const u8 *b;
    s32 quad, done;

    d->chunks = NULL, d->pages = NULL;
    d->chunkCount = d->pageCount = 0;
    size = load_rec(i, j, NULL);
    if (size == 0 || !parse(size, &p) || d->buf == NULL) {
        return;
    }
    need = draw_need(&p, &gfx, &vtx);
    if (need > bufSize) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__; // (the compiler keeps every region within maxDrawBytes)
        return;
    }
    // [chunks][gfx][vtx][ground textures]
    o.chunks = (struct E64Chunk *) d->buf;
    o.nChunks = 0;
    o.g = (Gfx *) (d->buf + MAX_CHUNKS * sizeof(struct E64Chunk));
    o.gEnd = o.g + gfx;
    o.v = (Vtx *) o.gEnd;
    o.vEnd = o.v + vtx;
    if (p.tex != NULL) {
        tex = (u8 *) o.vEnd;
        bcopy(p.tex, tex, p.texBytes);
    }
    draw_ground(&o, &p, tex);
    b = p.build;
    done = 0;
    for (quad = 0; quad < 4 && done < p.h->nBuild; quad++) {
        b = draw_buildings(&o, b, p.h->nBuild, &done, quad, tex, (p.h->flags & 4) != 0);
    }
    draw_roads(&o, &p, FALSE);
    draw_roads(&o, &p, TRUE);
    draw_trees(&o, &p);
    draw_water(&o, &p);
    if (o.g > o.gEnd) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__; // (would be a bug in draw_need: it wrote over the vertices)
        o.nChunks = 0;
    }
    osWritebackDCache(d->buf, need);
    d->chunks = o.chunks;
    d->chunkCount = o.nChunks;
    gE64CW.synthDraws++;
    if (need > gE64CW.drawBytesMax) {
        gE64CW.drawBytesMax = need;
    }
    gE64CW.drawTicks = osGetCount() - t0;
    if (gE64CW.drawTicks > gE64CW.drawMax) {
        gE64CW.drawMax = gE64CW.drawTicks;
    }
}

/* ------------------------------------------------------------------------------------ collision */

/* (into the collision block format: verts, then tris; floors with their highest vertex first) */
struct ColOut {
    s16 *v;
    u16 *t;
    s32 nv, nt, maxV, maxT;
};

static s32 col_vert(struct ColOut *c, s32 x, s32 y, s32 z) {
    if (c->nv >= c->maxV) {
        return -1;
    }
    c->v[3 * c->nv] = x, c->v[3 * c->nv + 1] = y, c->v[3 * c->nv + 2] = z;
    return c->nv++;
}

static void col_tri(struct ColOut *c, s32 a, s32 b, s32 d, s32 floor) {
    u16 *t;
    if (a < 0 || b < 0 || d < 0 || c->nt >= c->maxT) {
        return;
    }
    if (floor) {
        // (rotate: the highest first, the winding kept)
        s32 ya = c->v[3 * a + 1], yb = c->v[3 * b + 1], yd = c->v[3 * d + 1], s;
        if (yb > ya && yb >= yd) {
            s = a, a = b, b = d, d = s;
        } else if (yd > ya && yd > yb) {
            s = d, d = b, b = a, a = s;
        }
    }
    t = c->t + 4 * c->nt++;
    t[0] = a, t[1] = b, t[2] = d, t[3] = SURFACE_DEFAULT;
}

u32 e64_cw_col(s32 i, s32 j, u8 *stage, u32 stageSize, u16 *objBase) {
    struct Parsed p;
    struct ColOut c;
    struct E64RegionCol *hd = (struct E64RegionCol *) stage;
    u32 size, need, t0 = osGetCount();
    s32 nv, nt, k, r, cc, half = sR >> 1, cell = sR >> 3;
    const u8 *b;
    u8 *q;

    size = load_rec(i, j, objBase);
    if (size == 0 || !parse(size, &p) || stage == NULL) {
        return 0;
    }
    // the counts (cworld.js colBytes the same)
    nv = 81, nt = 128;
    for (k = 0, b = p.build; k < p.h->nBuild; k++, b += BSIZE(b[0])) {
        nv += 2 * b[0], nt += 3 * b[0] - 2;
    }
    for (k = 0, b = p.road; k < p.h->nRoad; k++, b += 4 + 4 * b[0] + ((b[3] & 1) ? 2 * b[0] : 0)) {
        if (b[3] & 1) {
            nv += 2 * b[0], nt += 2 * (b[0] - 1);
        }
    }
    need = 16 + ((6 * nv + 3) & ~3) + 8 * nt + sizeof(struct E64Object) * p.h->nObj + 12 * p.h->nWater;
    if (need > stageSize) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return 0;
    }
    c.v = (s16 *) (stage + 16);
    c.t = (u16 *) ((u8 *) c.v + ((6 * nv + 3) & ~3));
    c.nv = 0, c.nt = 0, c.maxV = nv, c.maxT = nt;
    // the ground
    for (r = 0; r <= 8; r++) {
        for (cc = 0; cc <= 8; cc++) {
            col_vert(&c, cc * cell - half, p.h->h[r * 9 + cc], r * cell - half);
        }
    }
    for (r = 0; r < 8; r++) {
        for (cc = 0; cc < 8; cc++) {
            s32 a = r * 9 + cc;
            col_tri(&c, a, a + 9, a + 10, TRUE);
            col_tri(&c, a, a + 10, a + 1, TRUE);
        }
    }
    // the buildings: walls and roofs
    for (k = 0, b = p.build; k < p.h->nBuild; k++, b += BSIZE(b[0])) {
        s32 n = b[0], e, v0 = c.nv, by = rds16(b + 6), ty = rds16(b + 8);
        const u8 *xz = b + 10, *tri = b + 10 + 4 * n;
        for (e = 0; e < n; e++) {
            col_vert(&c, rds16(xz + 4 * e), by, rds16(xz + 4 * e + 2));
        }
        for (e = 0; e < n; e++) {
            col_vert(&c, rds16(xz + 4 * e), ty, rds16(xz + 4 * e + 2));
        }
        for (e = 0; e < n; e++) {
            s32 e2 = e + 1 == n ? 0 : e + 1;
            col_tri(&c, v0 + e, v0 + e2, v0 + n + e2, FALSE);
            col_tri(&c, v0 + e, v0 + n + e2, v0 + n + e, FALSE);
        }
        for (e = 0; e < n - 2; e++) {
            col_tri(&c, v0 + n + tri[3 * e], v0 + n + tri[3 * e + 1], v0 + n + tri[3 * e + 2], TRUE);
        }
    }
    // the decks
    for (k = 0, b = p.road; k < p.h->nRoad; k++, b += 4 + 4 * b[0] + ((b[3] & 1) ? 2 * b[0] : 0)) {
        Vtx tmp[32];
        s32 n = b[0], e, v0;
        if (!(b[3] & 1) || n < 2 || n > 16) {
            continue;
        }
        road_strip(tmp, b, p.h->h, TRUE, FALSE, 0);
        v0 = c.nv;
        for (e = 0; e < 2 * n; e++) {
            col_vert(&c, tmp[e].v.ob[0], tmp[e].v.ob[1], tmp[e].v.ob[2]);
        }
        for (e = 0; e + 1 < n; e++) {
            s32 L = v0 + 2 * e, R = L + 1, L2 = L + 2, R2 = L + 3;
            col_tri(&c, L, R2, L2, TRUE);
            col_tri(&c, L, R, R2, TRUE);
        }
    }
    q = (u8 *) (c.t + 4 * c.nt);
    bcopy(p.objs, q, sizeof(struct E64Object) * p.h->nObj);
    q += sizeof(struct E64Object) * p.h->nObj;
    bcopy(p.water, q, 12 * p.h->nWater);
    // (the vertices were reserved for nv: the triangle list starts where the block parser expects it)
    hd->vertCount = nv;
    hd->waterCount = p.h->nWater;
    hd->triCount = c.nt;
    hd->objectCount = p.h->nObj;
    hd->pad = 0;
    hd->pad2 = 0;
    // (unused vertex slots, if any: harmless zeros)
    for (k = c.nv; k < nv; k++) {
        c.v[3 * k] = c.v[3 * k + 1] = c.v[3 * k + 2] = 0;
    }
    gE64CW.synthCols++;
    gE64CW.colTicks = osGetCount() - t0;
    if (gE64CW.colTicks > gE64CW.colMax) {
        gE64CW.colMax = gE64CW.colTicks;
    }
    return need;
}

/* ------------------------------------------------------------------------------------ the far layer */

#define FAR_SEG 0x0D
#define E64_SKY_UNIT 2               // skyline vertices: units of 2 world units (skyline.js SKY_UNIT)
#define FAR_S 64.0f                 // the far pass runs in units of 64 world units (clip coordinates stay small)
#define FAR_NEAR 1200.0f            // world units
#define FAR_K 1.25f                 // a tile splits into its children when the eye is nearer than K x its side
#define FAR_BOX_REGIONS 8           // the finest level's boxes drawn within this many regions of the eye
#define FAR_MAX_DRAW 96
#define FAR_KEEP 3
#define FAR_INFLIGHT 2

struct FarBlock {
    s16 tile;                       // -1: free
    u8 state;                       // 0 free, 1 loading, 2 ready
    u8 big;                         // a finest page's block (else a coarse page's: they are much smaller)
    u32 lastUsed;
    u32 off, cap;                   // in sFarMem
};

static s16 *sFarBlockOf;            // per tile: its block, -1
static struct FarBlock *sBlocks;
static u8 *sFarMem;
static s32 sFarBlocks;
static u32 sFarBlockSize;
static OSMesgQueue sFarQueue;
static OSMesg sFarMsg[FAR_INFLIGHT];
static OSIoMesg sFarIo[FAR_INFLIGHT];
static s32 sFarIoBlock[FAR_INFLIGHT];
static s32 sFarInFlight;
static s16 sFarDraw[FAR_MAX_DRAW];
static s32 sFarDrawN;
static s16 sFarWant[32];
static f32 sFarWantD[32];
static s32 sFarWantN;
static u32 sFarFrame;

static u32 sFarMaxFine, sFarMaxCoarse;

/* (e64_cw_load) the far layer's tile table; its page cache comes later (e64_cw_far_alloc: what the pool can spare
   once the rest of the level has its RAM). sFar stays NULL until then */
static void far_init(void) {
    s32 k;
    sFar = sFarTab = NULL, sFarBlocks = 0, sFarInFlight = 0, sFarMem = NULL;
    sFarMaxFine = sFarMaxCoarse = 16;
    if (sH.far == 0 || sH.farCount == 0 || sH.farMax16 == 0) {
        return;
    }
    sFarTab = main_pool_alloc(ALIGN16(sizeof(struct E64FarTile) * sH.farCount), MEMORY_POOL_LEFT);
    sFarBlockOf = main_pool_alloc(ALIGN16(sizeof(s16) * sH.farCount), MEMORY_POOL_LEFT);
    if (sFarTab == NULL || sFarBlockOf == NULL) {
        sFarTab = NULL;
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return;
    }
    dma_read((u8 *) sFarTab, (u8 *) (E64_BLOB_ROM + sH.far),
             (u8 *) (E64_BLOB_ROM + sH.far + sizeof(struct E64FarTile) * sH.farCount));
    // two block sizes: the finest pages (the regions' boxes) are several times the coarse ones; a cache of blocks
    // all the biggest page's size held too few of them for a whole frontier of tiles (the walk stayed coarse)
    for (k = 0; k < sH.farCount; k++) {
        u32 b = sFarTab[k].size16 * 16u;
        if (sFarTab[k].boxes != 0) {
            sFarMaxFine = MAX(sFarMaxFine, b);
        } else {
            sFarMaxCoarse = MAX(sFarMaxCoarse, b);
        }
    }
    for (k = 0; k < sH.farCount; k++) {
        sFarBlockOf[k] = -1;
    }
    gE64CW.farWant = (u32) sH.farCacheKB * 1024;
}

/* (e64_level.c cache_init, a world: after every other allocation of the level, before the page cache takes the
   rest of the pool) the far layer's page cache: the header's size (cworld --far-cache-kb, 512 KB) or, when the pool
   cannot spare that and still leave `keep` bytes, as much as it can -- down to no far layer at all (the skyline
   still draws). Dec 2026: the 512 KB were taken at e64_cw_load, before the level's own allocations; a 10 km NYC
   world then left the pool short and hung at boot */
void e64_cw_far_alloc(u32 keep) {
    s32 k, bytes, spare, nBig, nSmall, minBytes;
    u32 at;
    sFar = NULL, sFarBlocks = 0, sFarMem = NULL;
    gE64CW.farCache = 0;
    if (sFarTab == NULL) {
        return;
    }
    bytes = (s32) sH.farCacheKB * 1024;
    spare = (s32) main_pool_available() - (s32) keep - 0x1000;
    if (bytes > spare) {
        bytes = spare;
    }
    // (the least that works: one block for a finest page and a few coarse ones)
    minBytes = (s32) sFarMaxFine + 6 * (s32) sFarMaxCoarse;
    if (bytes < minBytes) {
        gE64CW.dropWhere = __LINE__;
        return;
    }
    nBig = MAX(MIN((s32) (bytes * 3 / 5) / (s32) sFarMaxFine, 12), 1);
    nSmall = MIN((s32) (bytes - nBig * (s32) sFarMaxFine) / (s32) sFarMaxCoarse, 160 - nBig);
    sFarBlockSize = MAX(sFarMaxFine, sFarMaxCoarse);
    sFarBlocks = nBig + nSmall;
    sBlocks = main_pool_alloc(ALIGN16(sizeof(struct FarBlock) * sFarBlocks), MEMORY_POOL_LEFT);
    sFarMem = sBlocks != NULL ? main_pool_alloc(ALIGN16(nBig * sFarMaxFine + nSmall * sFarMaxCoarse), MEMORY_POOL_LEFT)
                              : NULL;
    if (sBlocks == NULL || sFarMem == NULL) {
        sFarBlocks = 0, sFarMem = NULL;
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return;
    }
    for (k = 0; k < sH.farCount; k++) {
        sFarBlockOf[k] = -1;
    }
    for (k = 0, at = 0; k < sFarBlocks; k++) {
        sBlocks[k].tile = -1, sBlocks[k].state = 0, sBlocks[k].lastUsed = 0;
        sBlocks[k].big = k < nBig;
        sBlocks[k].off = at, sBlocks[k].cap = k < nBig ? sFarMaxFine : sFarMaxCoarse;
        at += sBlocks[k].cap;
    }
    for (k = 0; k < FAR_INFLIGHT; k++) {
        sFarIoBlock[k] = -1;
    }
    osCreateMesgQueue(&sFarQueue, sFarMsg, FAR_INFLIGHT);
    gE64CW.farCache = at;
    sFar = sFarTab;
}

static void far_poll(void) {
    OSMesg msg;
    while (sFarInFlight > 0 && osRecvMesg(&sFarQueue, &msg, OS_MESG_NOBLOCK) != -1) {
        s32 k;
        for (k = 0; k < FAR_INFLIGHT; k++) {
            if ((OSIoMesg *) msg == &sFarIo[k] && sFarIoBlock[k] >= 0) {
                sBlocks[sFarIoBlock[k]].state = 2;
                sFarIoBlock[k] = -1;
            }
        }
        sFarInFlight--;
    }
}

/* (the level ends: no far page may still be landing in the pool) */
static void far_drain(void) {
    OSMesg msg;
    if (sFar == NULL) {
        return;
    }
    while (sFarInFlight > 0) {
        osRecvMesg(&sFarQueue, &msg, OS_MESG_BLOCK);
        sFarInFlight--;
    }
    sFar = NULL;
}

/* ------------------------------------------------------------------------------------ the skyline */
/* (every v4 world: E64World.reserved[1], skyline.js) landmarks and the tallest buildings, resident, drawn in the far
   pass for the regions the near pass does not draw */
struct E64SkyItem {
    s16 i, j;
    s32 cx, cz;
    u32 dl;
};
static s32 sSkyCount, sSkyHazeNear, sSkyHazeFar, sSkyX0, sSkyZ0;
static u8 sSkyHaze[4];
/* each group's box (its vertices, SKY_UNIT units from (cx, 0, cz): min x y z, max x y z), read from its display
   list at load; min > max: not known, never culled. Dec 2026: Midtown 1:1 drew every skyline group in front of the
   eye -- ~1.6 ms of the RSP in the street views, most of them off screen */
#define SKY_BOX_MAX 384
static s16 sSkyBox[SKY_BOX_MAX][6];

static void sky_boxes(u32 size) {
    const struct E64SkyItem *it = (const struct E64SkyItem *) (sSky + 0x20);
    s32 k, n, i;
    for (k = 0; k < sSkyCount && k < SKY_BOX_MAX; k++, it++) {
        s16 *b = sSkyBox[k];
        const u32 *c = (const u32 *) (sSky + it->dl);
        b[0] = b[1] = b[2] = 32767;
        b[3] = b[4] = b[5] = -32768;
        if (it->dl < 0x20 || it->dl >= size) {
            continue;
        }
        for (n = 0; n < 4096 && (const u8 *) (c + 2) <= sSky + size; n++, c += 2) {
            u32 op = c[0] >> 24;
            if (op == G_ENDDL) {
                break;
            }
            if (op == G_VTX) {
                s32 cnt = (c[0] >> 12) & 0xFF;
                u32 off = c[1] & 0x00FFFFFF;
                const Vtx_t *v = (const Vtx_t *) (sSky + off);
                if ((c[1] >> 24) != FAR_SEG || off + cnt * sizeof(Vtx) > size) {
                    b[0] = 32767, b[3] = -32768; // (not this block's: not known)
                    break;
                }
                for (i = 0; i < cnt; i++) {
                    b[0] = MIN(b[0], v[i].ob[0]), b[3] = MAX(b[3], v[i].ob[0]);
                    b[1] = MIN(b[1], v[i].ob[1]), b[4] = MAX(b[4], v[i].ob[1]);
                    b[2] = MIN(b[2], v[i].ob[2]), b[5] = MAX(b[5], v[i].ob[2]);
                }
            }
        }
        if (n == 4096) {
            b[0] = 32767, b[3] = -32768;
        }
    }
}

static void sky_load(const struct E64World *w) {
    u8 head[32] __attribute__((aligned(16)));
    u32 size;
    sSky = NULL, sSkyCount = 0;
    if (w == NULL || w->reserved[1] == 0) {
        return;
    }
    dma_read(head, (u8 *) (E64_BLOB_ROM + w->reserved[1]), (u8 *) (E64_BLOB_ROM + w->reserved[1] + 32));
    size = (head[0x18] << 24) | (head[0x19] << 16) | (head[0x1A] << 8) | head[0x1B];
    if (head[0] != 'E' || head[1] != '6' || head[2] != '4' || head[3] != 'S' || size < 32 || size > 0x40000) {
        return;
    }
    sSky = main_pool_alloc(ALIGN16(size), MEMORY_POOL_LEFT);
    if (sSky == NULL) {
        gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
        return;
    }
    dma_read(sSky, (u8 *) (E64_BLOB_ROM + w->reserved[1]), (u8 *) (E64_BLOB_ROM + w->reserved[1] + ALIGN16(size)));
    sSkyCount = (head[6] << 8) | head[7];
    sSkyHazeNear = *(s32 *) (head + 8), sSkyHazeFar = *(s32 *) (head + 12);
    sSkyHaze[0] = head[16], sSkyHaze[1] = head[17], sSkyHaze[2] = head[18], sSkyHaze[3] = 255;
    sSkyX0 = w->x0, sSkyZ0 = w->z0;
    sR = w->regionSize;
    gE64CW.skyItems = sSkyCount;
    sky_boxes(size);
}

/* the tile's page is in RAM (marked used) */
static s32 far_ready(s32 t) {
    s32 b = sFarBlockOf[t];
    if (b < 0 || sBlocks[b].state != 2) {
        return FALSE;
    }
    sBlocks[b].lastUsed = sFarFrame;
    return TRUE;
}

static void far_want(s32 t, f32 d) {
    s32 k;
    if (sFarBlockOf[t] >= 0) {
        return;
    }
    for (k = 0; k < sFarWantN; k++) {
        if (sFarWant[k] == t) {
            return;
        }
    }
    if (sFarWantN < 32) {
        sFarWant[sFarWantN] = t, sFarWantD[sFarWantN] = d;
        sFarWantN++;
    }
}

static void far_issue(void) {
    while (sFarInFlight < FAR_INFLIGHT && sFarWantN > 0) {
        s32 best = 0, k, t, b = -1, slot;
        u32 oldest = 0xFFFFFFFF;
        const struct E64FarTile *ft;
        for (k = 1; k < sFarWantN; k++) {
            if (sFarWantD[k] < sFarWantD[best]) {
                best = k;
            }
        }
        t = sFarWant[best];
        sFarWant[best] = sFarWant[--sFarWantN], sFarWantD[best] = sFarWantD[sFarWantN];
        ft = &sFar[t];
        if (ft->size16 * 16u > sFarBlockSize) {
            gE64CW.dropped++, gE64CW.dropWhere = __LINE__;
            continue;
        }
        // (a block of its class: a free one, else the least recently used; a coarse page may take a big block)
        {
            s32 pass, want = ft->boxes != 0;
            for (pass = 0; pass < 2 && b < 0; pass++) {
                for (k = 0; k < sFarBlocks; k++) {
                    if (sBlocks[k].cap < ft->size16 * 16u || (pass == 0 && sBlocks[k].big != want)) {
                        continue;
                    }
                    if (sBlocks[k].state == 0) {
                        b = k;
                        break;
                    }
                    if (sBlocks[k].state == 2 && sBlocks[k].lastUsed + FAR_KEEP <= sFarFrame
                        && sBlocks[k].lastUsed < oldest) {
                        oldest = sBlocks[k].lastUsed, b = k;
                    }
                }
            }
        }
        if (b < 0) {
            return;
        }
        if (sBlocks[b].tile >= 0) {
            sFarBlockOf[sBlocks[b].tile] = -1;
        }
        for (slot = 0; slot < FAR_INFLIGHT && sFarIoBlock[slot] >= 0; slot++) {
        }
        if (slot == FAR_INFLIGHT) {
            return;
        }
        sBlocks[b].tile = t, sBlocks[b].state = 1, sBlocks[b].lastUsed = sFarFrame;
        sFarBlockOf[t] = b;
        sFarIoBlock[slot] = b;
        osInvalDCache(sFarMem + sBlocks[b].off, ft->size16 * 16);
        osPiStartDma(&sFarIo[slot], OS_MESG_PRI_NORMAL, OS_READ, E64_BLOB_ROM + ft->rom, sFarMem + sBlocks[b].off,
                     ft->size16 * 16, &sFarQueue);
        sFarInFlight++;
        gE64CW.farLoads++;
    }
}

// the camera this frame (world units)
static f32 sEye[3], sFwd[3], sRight[3], sUp[3], sTanV, sTanH;

static f32 tile_side(s32 level) {
    return (f32) (sH.farRootSize >> level);
}

/* the tile's distance from the eye (3D, its box) and whether it is in view */
static s32 tile_view(const struct E64FarTile *t, f32 *dist) {
    f32 side = tile_side(t->level), x0 = sH.farX0 + t->i * side, z0 = sH.farZ0 + t->j * side;
    f32 qx, qy, qz, cx, cy, cz, dx, dy, dz, r, z, x, y, hy;
    qx = sEye[0] < x0 ? x0 - sEye[0] : sEye[0] > x0 + side ? sEye[0] - x0 - side : 0.0f;
    qy = sEye[1] < t->minY ? t->minY - sEye[1] : sEye[1] > t->maxY ? sEye[1] - t->maxY : 0.0f;
    qz = sEye[2] < z0 ? z0 - sEye[2] : sEye[2] > z0 + side ? sEye[2] - z0 - side : 0.0f;
    *dist = fsqrt(qx * qx + qy * qy + qz * qz);
    hy = (t->maxY - t->minY) * 0.5f;
    cx = x0 + side * 0.5f, cy = t->minY + hy, cz = z0 + side * 0.5f;
    r = fsqrt(side * side * 0.5f + hy * hy);
    dx = cx - sEye[0], dy = cy - sEye[1], dz = cz - sEye[2];
    z = dx * sFwd[0] + dy * sFwd[1] + dz * sFwd[2];
    if (z < -r) {
        return FALSE;
    }
    x = dx * sRight[0] + dz * sRight[2];
    y = dx * sUp[0] + dy * sUp[1] + dz * sUp[2];
    return !(ABS(x) - r * 1.3f > z * sTanH || ABS(y) - r * 1.3f > z * sTanV);
}

/* a box (centre c, half sizes e: world units from the eye) wholly outside a side of the view (the far pass's
   frustum with its margin; with a roll the box is never out) */
static s32 box_outside(const f32 c[3], const f32 e[3]) {
    s32 p, a;
    if (ABS(gLakituState.roll) > 0x100) {
        return FALSE;
    }
    for (p = 0; p < 4; p++) {
        const f32 *side = p < 2 ? sRight : sUp;
        f32 t = p < 2 ? sTanH : sTanV, sg = (p & 1) ? 1.0f : -1.0f, d = 0.0f, r = 0.0f;
        for (a = 0; a < 3; a++) {
            f32 n = sFwd[a] * t + sg * side[a];
            d += n * c[a];
            r += ABS(n) * e[a];
        }
        if (d + r < 0.0f) {
            return TRUE;
        }
    }
    return FALSE;
}

/* a skyline group (its box from sky_boxes) out of view */
static s32 sky_outside(s32 k, f32 dx, f32 dz) {
    const s16 *b;
    f32 c[3], e[3];
    if (k >= SKY_BOX_MAX || (gE64CW.dbg & 16)) {
        return FALSE;
    }
    b = sSkyBox[k];
    if (b[0] > b[3]) {
        return FALSE;
    }
    c[0] = dx + (b[0] + b[3]) * (0.5f * E64_SKY_UNIT), e[0] = (b[3] - b[0]) * (0.5f * E64_SKY_UNIT) + 64.0f;
    c[1] = (b[1] + b[4]) * (0.5f * E64_SKY_UNIT) - sEye[1], e[1] = (b[4] - b[1]) * (0.5f * E64_SKY_UNIT) + 64.0f;
    c[2] = dz + (b[2] + b[5]) * (0.5f * E64_SKY_UNIT), e[2] = (b[5] - b[2]) * (0.5f * E64_SKY_UNIT) + 64.0f;
    return box_outside(c, e);
}

/* choose the tiles to draw (a quadtree walk) -> TRUE: t (or its children) drawn */
static s32 far_select(s32 t, s32 depth) {
    const struct E64FarTile *ft = &sFar[t];
    f32 d;
    s32 k, split;
    if (ft->rom == 0 || !tile_view(ft, &d)) {
        return TRUE; // (nothing to draw is drawn)
    }
    split = ft->level + 1 < sH.farLevels && d < FAR_K * tile_side(ft->level);
    for (k = 0; k < 4 && split; k++) {
        if (ft->child[k] == 0) {
            split = FALSE;
        }
    }
    if (split && depth < 8) {
        // the children when all of them are in RAM (else this one stands in, and they are asked for)
        s32 ready = TRUE;
        for (k = 0; k < 4; k++) {
            s32 c = ft->child[k];
            f32 cd;
            if (sFar[c].rom != 0 && tile_view(&sFar[c], &cd) && !far_ready(c)) {
                far_want(c, cd);
                ready = FALSE;
            }
        }
        // (the parent only checked, not marked used: else every ancestor holds a block and the children never fit)
        if (ready || sFarBlockOf[t] < 0 || sBlocks[sFarBlockOf[t]].state != 2) {
            for (k = 0; k < 4; k++) {
                far_select(ft->child[k], depth + 1);
            }
            return TRUE;
        }
    }
    if (!far_ready(t)) {
        far_want(t, d);
        gE64CW.farMissing++;
        return FALSE;
    }
    if (sFarDrawN < FAR_MAX_DRAW) {
        sFarDraw[sFarDrawN++] = t;
    }
    return TRUE;
}

/* a region of the finest level is drawn by the near pass (its boxes are left out here) */
static s32 near_has(s32 gi, s32 gj) {
    s32 s, fi = gE64World.fi, fj = gE64World.fj;
    if (ABS(gi - fi) > 2 || ABS(gj - fj) > 2) {
        return FALSE;
    }
    for (s = 0; s < E64_DRAW_SLOTS; s++) {
        struct E64DrawSlot *d = &gE64DrawSlots[s];
        if (d->i == gi && d->j == gj && !d->pending && d->chunkCount > 0) {
            return TRUE;
        }
    }
    return FALSE;
}

/* The far pass's near plane (world units). Everything nearer than the nearest region the near pass leaves undrawn
   (outside the 5 x 5 window, or a slot not loaded / empty) and nearer than the depth where the near pass's fog is
   complete (beyond it chunks are not drawn) is drawn over by the near pass after the z clear: no need to draw it
   here. A point of the view at eye depth z is at most z x sqrt(1 + tanH^2 + tanV^2) (< 1.3 z) from the eye. Dec 2026:
   the finest far tile under the eye (8 x 8 regions, the window in it) cost ~1.5 ms of the RSP in Midtown 1:1's
   street views. gE64CW.dbg 32: off (FAR_NEAR). */
static f32 far_near_dist(void) {
    s32 gi, gj, fi = gE64World.fi, fj = gE64World.fj;
    f32 d = e64_fog_depth(), x0, z0, qx, qz, q;
    if (d <= 0.0f || sR <= 0 || (gE64CW.dbg & 32)) {
        return FAR_NEAR;
    }
    for (gj = fj - 3; gj <= fj + 3; gj++) {
        for (gi = fi - 3; gi <= fi + 3; gi++) {
            if (ABS(gi - fi) <= 2 && ABS(gj - fj) <= 2 && near_has(gi, gj)) {
                continue;
            }
            x0 = (f32) sH.x0 + (f32) gi * sR, z0 = (f32) sH.z0 + (f32) gj * sR;
            qx = sEye[0] < x0 ? x0 - sEye[0] : sEye[0] > x0 + sR ? sEye[0] - x0 - sR : 0.0f;
            qz = sEye[2] < z0 ? z0 - sEye[2] : sEye[2] > z0 + sR ? sEye[2] - z0 - sR : 0.0f;
            q = fsqrt(qx * qx + qz * qz);
            if (q < d) {
                d = q;
            }
        }
    }
    d = d / 1.3f - 256.0f;
    return d > FAR_NEAR ? d : FAR_NEAR;
}

void *e64_cw_far(void) {
    Gfx *dl, *g;
    Mtx *proj;
    Mat4 view, tm, res;
    Vec3f from, to;
    u16 norm;
    f32 fov, len, nearS = FAR_NEAR / FAR_S, farS;
    s32 hazeNear, hazeFar;
    s32 k, r, n;
    u32 t0 = osGetCount();

    if (gE64.header == NULL || !gE64World.on || (sFar == NULL && sSky == NULL)) {
        return NULL;
    }
    sFarFrame = gGlobalTimer;
    if (sFar != NULL) {
        far_poll();
    }
    // the camera (as the sky sees it), world units
    {
        // (the test camera, when on, is the one the scene is drawn from)
        f32 *cp = gE64DebugCam.on ? gE64DebugCam.pos : gLakituState.pos, *cf = gE64DebugCam.on ? gE64DebugCam.focus
                                                                                             : gLakituState.focus;
        sEye[0] = cp[0] + gE64World.cx, sEye[1] = cp[1], sEye[2] = cp[2] + gE64World.cz;
        sFwd[0] = cf[0] - cp[0], sFwd[1] = cf[1] - cp[1], sFwd[2] = cf[2] - cp[2];
    }
    len = fsqrt(sFwd[0] * sFwd[0] + sFwd[1] * sFwd[1] + sFwd[2] * sFwd[2]);
    if (len < 0.001f) {
        return NULL;
    }
    sFwd[0] /= len, sFwd[1] /= len, sFwd[2] /= len;
    sRight[0] = -sFwd[2], sRight[1] = 0.0f, sRight[2] = sFwd[0];
    len = fsqrt(sRight[0] * sRight[0] + sRight[2] * sRight[2]);
    if (len < 0.001f) {
        sRight[0] = 1.0f, sRight[2] = 0.0f;
    } else {
        sRight[0] /= len, sRight[2] /= len;
    }
    sUp[0] = sRight[1] * sFwd[2] - sRight[2] * sFwd[1];
    sUp[1] = sRight[2] * sFwd[0] - sRight[0] * sFwd[2];
    sUp[2] = sRight[0] * sFwd[1] - sRight[1] * sFwd[0];
    fov = sFOVState.fov > 1.0f ? sFOVState.fov : 45.0f;
    {
        s16 half = (s16) (fov * (65536.0f / 360.0f) * 0.5f) + 0x200;
        sTanV = sins(half) / coss(half);
        sTanH = sTanV * (4.0f / 3.0f);
    }
    // the tiles
    sFarDrawN = 0;
    sFarWantN = 0;
    gE64CW.farMissing = 0;
    if (sFar != NULL) {
        for (r = 0; r < sH.farRoots; r++) {
            far_select(r, 0);
        }
        far_issue();
    }
    gE64CW.farTiles = sFarDrawN;
    gE64CW.farBoxes = 0;
    gE64CW.skyDrawn = 0;
    if (sFarDrawN == 0 && sSkyCount == 0) {
        gE64CW.farTicks = osGetCount() - t0;
        return NULL;
    }
    // the list: projection, haze, each tile under its matrix, the skyline, the z-buffer cleared for the scene
    n = 44 + sFarDrawN * 8 + sSkyCount * 4;
    for (k = 0; k < sFarDrawN; k++) {
        if (sFar[sFarDraw[k]].boxes != 0) {
            n += 64;
        }
    }
    dl = g = alloc_display_list(sizeof(Gfx) * n);
    proj = alloc_display_list(sizeof(Mtx));
    if (dl == NULL || proj == NULL) {
        return NULL;
    }
    hazeNear = sFar != NULL ? sH.hazeNear : sSkyHazeNear;
    hazeFar = sFar != NULL ? sH.hazeFar : sSkyHazeFar;
    if (!sOn && sFar != NULL) {
        // (a seamless world's own far layer: its haze is the near pass's fog -- the window's edge and the far
        //  ground beyond it meet in the same haze; high up the view widens it and the far layer reaches on, x2..6)
        if (gE64View.fogFarU > gE64View.fogNearU && gE64View.fogNearU > 0.0f) {
            hazeNear = (s32) gE64View.fogNearU, hazeFar = (s32) gE64View.fogFarU;
        }
        if (gE64View.k > 1.0f) {
            hazeFar = hazeNear + (s32) ((hazeFar - hazeNear) * MIN(1.0f + (gE64View.k - 1.0f) * 2.0f, 6.0f));
        }
    } else if (gE64View.k > 1.0f) {
        // (high up, the plane's view widens the fog: the haze starts as much farther, so the city stays readable)
        hazeNear = (s32) (hazeNear * MIN(gE64View.k, 4.0f));
        hazeFar = (s32) (hazeFar * MIN(1.0f + (gE64View.k - 1.0f) * 0.5f, 2.0f));
        if (hazeFar < hazeNear * 2) {
            hazeFar = hazeNear * 2;
        }
    }
    farS = (f32) hazeFar / FAR_S + 2000.0f;
    nearS = far_near_dist() / FAR_S;
    if (nearS > farS * 0.5f) {
        nearS = farS * 0.5f;
    }
    guPerspective(proj, &norm, fov, 4.0f / 3.0f, nearS, farS, 1.0f);
    gSPPerspNormalize(g++, norm);
    if (!(gE64CW.dbg & 64)) {
        // the guard band (e64.h E64_CLIP_RATIO): this list runs before the near pass's fog_setup sets it, under
        // init_rsp's FRUSTRATIO_1 -- every far tile triangle and skyline tower crossing a screen edge was clipped
        s32 cr = gE64DebugCam.clipRatio > 0 ? gE64DebugCam.clipRatio : E64_CLIP_RATIO;
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RNX, cr);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RNY, cr);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RPX, (u16) -cr);
        gMoveWd(g++, G_MW_CLIP, G_MWO_CLIP_RPY, (u16) -cr);
    }
    gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(proj), G_MTX_PROJECTION | G_MTX_LOAD | G_MTX_NOPUSH);
    {
        // the haze: depth fog from hazeNear to hazeFar (world units) in this projection's NDC
        f32 A = (farS + nearS) / (farS - nearS), B = 2.0f * farS * nearS / (farS - nearS);
        f32 dn = (f32) hazeNear / FAR_S, df = (f32) hazeFar / FAR_S;
        s32 fn = (s32) ((A - B / dn + 1.0f) * 500.0f), ff = (s32) ((A - B / df + 1.0f) * 500.0f);
        if (fn < 0) fn = 0;
        if (ff > 1000) ff = 1000;
        // (at least E64_FOG_MIN_RANGE apart: 1 apart overflowed the RSP's fog multiplier -- all the fog colour)
        if (fn > ff - E64_FOG_MIN_RANGE) fn = ff - E64_FOG_MIN_RANGE;
        if (fn < 0) fn = 0, ff = MAX(ff, E64_FOG_MIN_RANGE);
        if (sFar != NULL) {
            gDPSetFogColor(g++, sH.haze[0], sH.haze[1], sH.haze[2], 255);
        } else {
            gDPSetFogColor(g++, sSkyHaze[0], sSkyHaze[1], sSkyHaze[2], 255);
        }
        gSPFogPosition(g++, fn, ff);
    }
    from[0] = from[1] = from[2] = 0.0f;
    to[0] = sFwd[0] * 100.0f, to[1] = sFwd[1] * 100.0f, to[2] = sFwd[2] * 100.0f;
    mtxf_lookat(view, from, to, gLakituState.roll);
    for (k = 0; k < ((gE64CW.dbg & 1) ? 0 : sFarDrawN); k++) {
        const struct E64FarTile *ft = &sFar[sFarDraw[k]];
        f32 side = tile_side(ft->level), unit = side / 16384.0f, s = unit / FAR_S;
        u8 *page = sFarMem + sBlocks[sFarBlockOf[sFarDraw[k]]].off;
        const u32 *head = (const u32 *) page;
        Mtx *m = alloc_display_list(sizeof(Mtx));
        if (m == NULL) {
            break;
        }
        mtxf_identity(tm);
        tm[0][0] = tm[1][1] = tm[2][2] = s;
        tm[3][0] = (sH.farX0 + (ft->i + 0.5f) * side - sEye[0]) / FAR_S;
        tm[3][1] = -sEye[1] / FAR_S;
        tm[3][2] = (sH.farZ0 + (ft->j + 0.5f) * side - sEye[2]) / FAR_S;
        mtxf_mul(res, tm, view);
        mtxf_to_mtx(m, res);
        gSPSegment(g++, FAR_SEG, VIRTUAL_TO_PHYSICAL(page));
        gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
        if (head[0] != 0) {
            gSPDisplayList(g++, (FAR_SEG << 24) | head[0]);
        }
        if (head[1] != 0) {
            gSPDisplayList(g++, (FAR_SEG << 24) | head[1]);
        }
        if (ft->boxes != 0 && !(gE64CW.dbg & 8)) {
            // the finest level: the box lists of the regions the near pass does not draw
            const u32 *rb = (const u32 *) (page + ft->boxes);
            s32 gi0 = (s32) ((sH.farX0 + ft->i * side - sH.x0) / sR), gj0 = (s32) ((sH.farZ0 + ft->j * side - sH.z0) / sR);
            s32 rr, cc;
            for (rr = 0; rr < 8; rr++) {
                for (cc = 0; cc < 8; cc++) {
                    // (the boxes within FAR_BOX_REGIONS of the eye: past that the photo carries the town -- the RSP's
                    //  share of a frame stays small)
                    f32 bx = sH.farX0 + ft->i * side + (cc + 0.5f) * sR - sEye[0];
                    f32 bz = sH.farZ0 + ft->j * side + (rr + 0.5f) * sR - sEye[2];
                    if (bx * bx + bz * bz > (f32) (FAR_BOX_REGIONS * FAR_BOX_REGIONS) * sR * sR) {
                        continue;
                    }
                    // (cworld.js regionBoxes: inside the region, from the ground - 200 to at most the tile's top;
                    //  out of view: left out, gE64CW.dbg 16 off)
                    f32 bc[3], be[3];
                    bc[0] = bx, bc[1] = (ft->minY - 200 + ft->maxY) * 0.5f - sEye[1], bc[2] = bz;
                    be[0] = be[2] = sR * 0.5f + 64.0f, be[1] = (ft->maxY - ft->minY + 200) * 0.5f + 64.0f;
                    if (!(gE64CW.dbg & 16) && box_outside(bc, be)) {
                        continue;
                    }
                    if (rb[rr * 8 + cc] != 0 && !near_has(gi0 + cc, gj0 + rr)) {
                        gSPDisplayList(g++, (FAR_SEG << 24) | rb[rr * 8 + cc]);
                        gE64CW.farBoxes++;
                    }
                }
            }
        }
    }
    // the skyline: the regions the near pass does not draw
    if (sSky != NULL && !(gE64CW.dbg & 4)) {
        const struct E64SkyItem *it = (const struct E64SkyItem *) (sSky + 0x20);
        s32 di = sOn ? sH.coreI : 0, dj = sOn ? sH.coreJ : 0;
        f32 s = (f32) E64_SKY_UNIT / FAR_S;
        gSPSegment(g++, FAR_SEG, VIRTUAL_TO_PHYSICAL(sSky));
        for (k = 0; k < sSkyCount; k++, it++) {
            Mtx *m;
            f32 dx = it->cx - sEye[0], dz = it->cz - sEye[2];
            if (near_has(it->i + di, it->j + dj)) {
                continue;
            }
            // (behind the camera by more than a region: not drawn)
            if (dx * sFwd[0] + dz * sFwd[2] < -(f32) sR * 1.5f || sky_outside(k, dx, dz)) {
                continue;
            }
            m = alloc_display_list(sizeof(Mtx));
            if (m == NULL) {
                break;
            }
            mtxf_identity(tm);
            tm[0][0] = tm[1][1] = tm[2][2] = s;
            tm[3][0] = dx / FAR_S;
            tm[3][1] = -sEye[1] / FAR_S;
            tm[3][2] = dz / FAR_S;
            mtxf_mul(res, tm, view);
            mtxf_to_mtx(m, res);
            gSPMatrix(g++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_LOAD | G_MTX_NOPUSH);
            gSPDisplayList(g++, (FAR_SEG << 24) | it->dl);
            gE64CW.skyDrawn++;
        }
    }
    gSPSegment(g++, FAR_SEG, VIRTUAL_TO_PHYSICAL(get_segment_base_addr(FAR_SEG)));
    // the scene draws over all of it: a fresh z-buffer
    gDPPipeSync(g++);
    gDPSetRenderMode(g++, G_RM_NOOP, G_RM_NOOP2);
    gDPSetCycleType(g++, G_CYC_FILL);
    gDPSetColorImage(g++, G_IM_FMT_RGBA, G_IM_SIZ_16b, SCREEN_WIDTH, gPhysicalZBuffer);
    gDPSetFillColor(g++, GPACK_ZDZ(G_MAXFBZ, 0) << 16 | GPACK_ZDZ(G_MAXFBZ, 0));
    gDPFillRectangle(g++, 0, BORDER_HEIGHT, SCREEN_WIDTH - 1, SCREEN_HEIGHT - 1 - BORDER_HEIGHT);
    gDPPipeSync(g++);
    gDPSetColorImage(g++, G_IM_FMT_RGBA, G_IM_SIZ_16b, SCREEN_WIDTH, gPhysicalFramebuffers[sRenderingFramebuffer]);
    gDPSetCycleType(g++, G_CYC_1CYCLE);
    gSPEndDisplayList(g++);
    gE64CW.farTicks = osGetCount() - t0;
    return dl;
}
