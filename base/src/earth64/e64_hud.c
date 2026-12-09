/**
 * Earth 64's HUD kit (e64_hud.h) and the HUD drawn with it: the speedometer, the prompts, the counters.
 *
 * Shapes are vertex-coloured triangles and text is textured quads, all at a quarter pixel under render_hud's ortho
 * matrix (hud_begin pushes a 1/4 modelview scale), batched 32 vertices a load. Glyphs are IA8
 * (tools/hud_fonts/build_hud_fonts.py): I the fill, A the glyph grown by its outline, so an outlined letter is one quad:
 * colour = lerp(outline, fill, I), alpha = A. A string is drawn a pass at a time (its shadow, then the letters), so
 * one letter's outline never covers its neighbour. After the Shoggoth World hack's HUD kit (hudkit.c there).
 *
 * The CPU's frame is tight in the city (~30 ms), so nothing is built twice: what does not change (the dial's glass,
 * bezel, track and ticks; the counters until a number changes) is recorded once into a display list of its own
 * (hud_rec_begin / hud_rec_end) and replayed; only the speed's arc, its tip and the figures are built each frame, from
 * tables. A whole widget fades by the primitive colour's alpha (shapes: shade alpha x prim alpha; text: its vertices)
 * and pops in by a matrix (hud_xform), so recorded parts fade and scale too (a text's shadow fades by its vertices:
 * recorded text has none).
 */
#include <ultra64.h>

#include "sm64.h"
#include "segment_symbols.h"
#include "engine/math_util.h"
#include "game/game_init.h"
#include "game/memory.h"
#include "game/level_update.h"
#include "game/ingame_menu.h"
#include "game/print.h"
#include "game/segment2.h"
#include "e64_hud.h"
#include "e64_chars.h"
#include "e64.h"
#include "behavior_data.h"
#include "game/object_list_processor.h"

extern s16 gMenuMode;

struct E64HudGlyph {
    u16 off;            // texels' offset in the font's bank
    u8 w, h;            // texels (w padded to 8)
    s16 x, y;           // ink left of the pen, ink top below the cap line (quarter texels)
    s16 adv;            // advance (quarter texels)
    u8 iw, pad;         // the outlined ink's width (texels; w is padded to 8)
};
struct E64HudFont {
    const u8 *bank;
    const struct E64HudGlyph *glyphs;
    const u8 *map;      // ASCII 32..126 -> glyph + 1
    u8 cap;             // texels to the cap height
};
#include "e64_hudfont.inc.h"

#ifndef ABS
#define ABS(x) ((x) < 0 ? -(x) : (x))
#endif
#ifndef CLAMP
#define CLAMP(x, lo, hi) ((x) < (lo) ? (lo) : (x) > (hi) ? (hi) : (x))
#endif

static const struct E64HudFont *sExtFont[E64F_MAX - E64F_COUNT];

void hud_font_register(s32 id, const void *font) {
    if (id >= E64F_COUNT && id < E64F_MAX) {
        sExtFont[id - E64F_COUNT] = font;
    }
}

static const struct E64HudFont *font_at(s32 id) {
    return id < E64F_COUNT ? &sHudFonts[id] : id < E64F_MAX ? sExtFont[id - E64F_COUNT] : NULL;
}

const struct HudStyle gHudWhite = { 0xFFFFFFFF, 0xDCE6F4FF, 0x0A0E18E8, 0x00000070, 0.6f, 0.9f, 0.0f, 0.0f };

u32 gE64HudPowerTicks;          // CPU time of the power meter last frame (osGetCount ticks)
u32 gE64HudTicks;               // CPU time of the driving HUD last frame (osGetCount ticks, 46.875 MHz)
u32 gE64HudCountTicks;          // ... and of the counters across the top
s32 gE64HudDemo;                // (the test tools: non-zero shows the dial at gE64HudDemoKmh; bit 1 the Z prompt too)
f32 gE64HudDemoKmh;
s32 gE64HudRecords;             // (tests) display lists recorded so far: the counters re-record only when they change

/* ------------------------------------------------------------------------------------ the batch */

#define HV 32
static Vtx sV[HV];
static u8 sT[HV * 2][3];
static s32 sNV, sNT;
static s8 sMode;                // 0 unknown, 1 shapes, 2 a glyph's shape in the shade's colour, 3 outlined glyphs, 4 a picture
static Mtx *sMtx;
static s32 sPushed;             // hud_xform's matrix is on the stack
static f32 sA = 1.0f;           // text's alpha (shapes fade by the prim colour)
static u8 sPrimA = 255;         // the prim colour's alpha last set
static Vtx *sRecV;              // recording: the vertices go here (static), else into the frame's display list
static s32 sRecN, sRecMax, sRecOver;
static Gfx *sRecStart;
static s32 sRecLen;             // the last recorded list's commands (without its end)
static s8 sRecNoBox;            // the recording keeps no box (the map's icons: not HUD elements of their own)

static void flush(void) {
    Vtx *v = NULL;
    s32 i;

    if (sNV == 0) {
        return;
    }
    if (sRecV != NULL) {
        if (sRecN + sNV <= sRecMax) {
            v = sRecV + sRecN;
            sRecN += sNV;
        } else {
            sRecOver = TRUE;
        }
    }
    if (v == NULL) {
        v = alloc_display_list(sizeof(Vtx) * sNV);
    }
    if (v != NULL) {
        bcopy(sV, v, sizeof(Vtx) * sNV);
        gSPVertex(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(v), sNV, 0);
        for (i = 0; i + 1 < sNT; i += 2) {
            gSP2Triangles(gDisplayListHead++, sT[i][0], sT[i][1], sT[i][2], 0, sT[i + 1][0], sT[i + 1][1], sT[i + 1][2], 0);
        }
        if (i < sNT) {
            gSP1Triangle(gDisplayListHead++, sT[i][0], sT[i][1], sT[i][2], 0);
        }
    }
    sNV = sNT = 0;
}

void hud_flush(void) {
    flush();
    sMode = 0;
}

static s32 room(s32 nv, s32 nt) {
    if (sNV + nv > HV || sNT + nt > HV * 2) {
        flush();
    }
    return sNV;
}

/* ------------------------------------------------------------------------------------ the boxes (tests) */

/* every HUD element's screen box, from the vertices it really emits (tests/base/test_hud.py reads them: no two may
   overlap, all inside the safe area). hud_box_begin(id) .. hud_box_end() around an element; a recorded list keeps the
   box its vertices had, so replaying it counts too; what is not drawn with the kit says its box (hud_box_add). */
struct E64HudBoxes gE64HudBoxes[2];
s32 gE64PowerMeterBottom;
static s32 sBoxId;                          // the element being drawn (0: none)
static f32 sBx0, sBy0, sBx1, sBy1;          // its box so far
static f32 sRx0, sRy0, sRx1, sRy1;          // the recording's box
static f32 sXo[2], sXs = 1.0f;              // hud_xform's scale about a point (the box scales with it)
#define REC_BOXES 160             // (every recorded list's box: the dial's, the digits', the icons', ...)
static struct { const Gfx *dl; f32 x0, y0, x1, y1; } sRecBox[REC_BOXES];
static s32 sRecBoxNext;

static void box_grow(f32 x0, f32 y0, f32 x1, f32 y1) {
    if (x0 < sBx0) {
        sBx0 = x0;
    }
    if (y0 < sBy0) {
        sBy0 = y0;
    }
    if (x1 > sBx1) {
        sBx1 = x1;
    }
    if (y1 > sBy1) {
        sBy1 = y1;
    }
}

// (a rect in the current hud_xform's frame into the element's box)
static void box_grow_x(f32 x0, f32 y0, f32 x1, f32 y1) {
    if (sXs != 1.0f) {
        x0 = sXo[0] + (x0 - sXo[0]) * sXs, y0 = sXo[1] + (y0 - sXo[1]) * sXs;
        x1 = sXo[0] + (x1 - sXo[0]) * sXs, y1 = sXo[1] + (y1 - sXo[1]) * sXs;
    }
    box_grow(x0, y0, x1, y1);
}

// a new frame: the last one's boxes are complete (also called by e64_hud_counters every frame: a frame that adds no
// box at all -- every counter faded out, the crash's cinematic -- must still close the last one)
static void box_frame(void) {
    struct E64HudBoxes *b = &gE64HudBoxes[0];

    if (b->frame != gGlobalTimer) {
        gE64HudBoxes[1] = *b;
        b->frame = gGlobalTimer;
        b->count = 0;
    }
}

void hud_box_add(s32 id, f32 x0, f32 y0, f32 x1, f32 y1) {
    struct E64HudBoxes *b = &gE64HudBoxes[0];
    struct E64HudBox *e;

    box_frame();
    if (x1 <= x0 || y1 <= y0 || b->count >= E64_HUD_BOXES) {
        return;
    }
    e = &b->b[b->count++];
    e->id = id;
    e->x0 = (s16) x0, e->y0 = (s16) y0;
    e->x1 = (s16) (x1 + 0.999f), e->y1 = (s16) (y1 + 0.999f);
}

void hud_box_begin(s32 id) {
    sBoxId = id;
    sBx0 = sBy0 = 9999.0f;
    sBx1 = sBy1 = -9999.0f;
}

void hud_box_end(void) {
    if (sBoxId != 0 && sBx1 > sBx0) {
        hud_box_add(sBoxId, sBx0, sBy0, sBx1, sBy1);
    }
    sBoxId = 0;
}

static void vert_box(f32 x, f32 y) {
    // (a recording keeps its box as drawn, before hud_xform's scale: its replays scale it themselves; the dial was
    // recorded while it popped in at 0.82 and its replays came out short)
    if (sRecV != NULL) {
        if (x < sRx0) {
            sRx0 = x;
        }
        if (y < sRy0) {
            sRy0 = y;
        }
        if (x > sRx1) {
            sRx1 = x;
        }
        if (y > sRy1) {
            sRy1 = y;
        }
    }
    if (sXs != 1.0f) {
        x = sXo[0] + (x - sXo[0]) * sXs;
        y = sXo[1] + (y - sXo[1]) * sXs;
    }
    if (sBoxId != 0) {
        box_grow(x, y, x, y);
    }
}

static s8 sNoBox;               // (text: its quads are padded to 8 texels; it says its ink's box itself)

static void vert(f32 x, f32 y, s32 s, s32 t, u32 c) {
    Vtx *v = &sV[sNV++];

    if (!sNoBox) {
        vert_box(x, y);
    }

    v->v.ob[0] = (s16) (s32) (x * 4.0f + 0.5f);
    v->v.ob[1] = (s16) (s32) ((SCREEN_HEIGHT - y) * 4.0f + 0.5f);
    v->v.ob[2] = 0;
    v->v.flag = 0;
    v->v.tc[0] = s;
    v->v.tc[1] = t;
    *(u32 *) v->v.cn = c;
}

static void tri(s32 a, s32 b, s32 c) {
    sT[sNT][0] = a;
    sT[sNT][1] = b;
    sT[sNT][2] = c;
    sNT++;
}

/* 1: shapes, colour = shade, alpha = shade x prim; 2: a glyph's outlined shape in the shade's colour (shadows);
   3: outlined glyphs, colour = lerp(env = the outline, shade = the fill, I), alpha = A x prim; 4: a full-colour
   picture, alpha x prim */
static void mode(s32 m) {
    if (sMode == m) {
        return;
    }
    flush();
    gDPPipeSync(gDisplayListHead++);
    if (m == 1) {
        gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
        gDPSetCombineLERP(gDisplayListHead++, 0, 0, 0, SHADE, SHADE, 0, PRIMITIVE, 0, 0, 0, 0, SHADE, SHADE, 0, PRIMITIVE, 0);
    } else if (m == 2) {
        gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        gDPSetCombineLERP(gDisplayListHead++, 0, 0, 0, SHADE, TEXEL0, 0, SHADE, 0, 0, 0, 0, SHADE, TEXEL0, 0, SHADE, 0);
    } else if (m == 4) {
        gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        gDPSetCombineLERP(gDisplayListHead++, 0, 0, 0, TEXEL0, TEXEL0, 0, PRIMITIVE, 0, 0, 0, 0, TEXEL0, TEXEL0, 0, PRIMITIVE, 0);
    } else {
        gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON);
        gDPSetCombineLERP(gDisplayListHead++, SHADE, ENVIRONMENT, TEXEL0, ENVIRONMENT, TEXEL0, 0, PRIMITIVE, 0,
                          SHADE, ENVIRONMENT, TEXEL0, ENVIRONMENT, TEXEL0, 0, PRIMITIVE, 0);
    }
    sMode = m;
}

void hud_begin(void) {
    sMtx = alloc_display_list(sizeof(Mtx));
    if (sMtx != NULL) {
        guScale(sMtx, 0.25f, 0.25f, 1.0f);
        gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(sMtx), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    }
    gDPPipeSync(gDisplayListHead++);
    gDPSetCycleType(gDisplayListHead++, G_CYC_1CYCLE);
    gSPClearGeometryMode(gDisplayListHead++, G_LIGHTING | G_CULL_BOTH | G_ZBUFFER | G_FOG | G_TEXTURE_GEN | G_TEXTURE_GEN_LINEAR);
    gSPSetGeometryMode(gDisplayListHead++, G_SHADE | G_SHADING_SMOOTH);
    gDPSetRenderMode(gDisplayListHead++, G_RM_XLU_SURF, G_RM_XLU_SURF2);
    gDPSetTextureFilter(gDisplayListHead++, G_TF_BILERP);
    gDPSetTexturePersp(gDisplayListHead++, G_TP_PERSP);
    gDPSetTextureLOD(gDisplayListHead++, G_TL_TILE);
    gDPSetTextureLUT(gDisplayListHead++, G_TT_NONE);
    gDPSetAlphaCompare(gDisplayListHead++, G_AC_NONE);
    gDPSetPrimColor(gDisplayListHead++, 0, 0, 255, 255, 255, 255);
    sMode = 0;
    sPushed = FALSE;
    sA = 1.0f, sPrimA = 255;
}

void hud_end(void) {
    flush();
    if (sPushed) {
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
        sPushed = FALSE;
    }
    gDPPipeSync(gDisplayListHead++);
    gSPTexture(gDisplayListHead++, 0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF);
    gDPSetCombineMode(gDisplayListHead++, G_CC_SHADE, G_CC_SHADE);
    gDPSetRenderMode(gDisplayListHead++, G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2);
    gSPSetGeometryMode(gDisplayListHead++, G_ZBUFFER | G_SHADE | G_SHADING_SMOOTH | G_CULL_BACK | G_LIGHTING);
    gDPSetEnvColor(gDisplayListHead++, 255, 255, 255, 255);
    if (sMtx != NULL) {
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
        sMtx = NULL;
    }
    sMode = 0;
}

/* a scale by s about the screen point (ox, oy) (a matrix: recorded parts scale too), everything's alpha x alpha */
void hud_xform(f32 ox, f32 oy, f32 s, f32 alpha) {
    u8 pa;

    flush();
    if (sPushed) {
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
        sPushed = FALSE;
    }
    if (s < 0.999f || s > 1.001f) {
        Mtx *m = alloc_display_list(sizeof(Mtx));
        if (m != NULL) {
            Mat4 f;
            f32 cx = ox * 4.0f, cy = (SCREEN_HEIGHT - oy) * 4.0f;
            mtxf_identity(f);
            f[0][0] = f[1][1] = s;
            f[3][0] = cx * (1.0f - s);
            f[3][1] = cy * (1.0f - s);
            guMtxF2L(f, m);
            gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
            sPushed = TRUE;
        }
    }
    sXo[0] = ox, sXo[1] = oy;
    sXs = (s < 0.999f || s > 1.001f) ? s : 1.0f;
    sA = CLAMP(alpha, 0.0f, 1.0f);
    pa = (u8) (s32) (sA * 255.0f + 0.5f);
    if (pa != sPrimA) {
        gDPSetPrimColor(gDisplayListHead++, 0, 0, 255, 255, 255, pa);
        sPrimA = pa;
    }
}

/* recording what does not change: begin, draw as usual (it is drawn this frame too), end -> it is copied into `dst`
   (with its vertices in `vtx`) to be replayed by hud_rec_play; FALSE if it did not fit (then it is just drawn) */
void hud_rec_begin(Vtx *vtx, s32 maxV) {
    flush();
    sMode = 0;
    sRx0 = sRy0 = 9999.0f, sRx1 = sRy1 = -9999.0f;
    sRecV = vtx, sRecN = 0, sRecMax = maxV, sRecOver = FALSE;
    sRecStart = gDisplayListHead;
}

/* (a piece recorded under the current mode: no mode commands in it, it is replayed under the same mode) */
static void hud_rec_begin_inline(Vtx *vtx, s32 maxV) {
    flush();
    sRx0 = sRy0 = 9999.0f, sRx1 = sRy1 = -9999.0f;
    sRecV = vtx, sRecN = 0, sRecMax = maxV, sRecOver = FALSE;
    sRecStart = gDisplayListHead;
}

s32 hud_rec_end(Gfx *dst, s32 maxG) {
    s32 n;

    flush();
    n = gDisplayListHead - sRecStart;
    if (sRecV != NULL) {
        osWritebackDCache(sRecV, sizeof(Vtx) * sRecN);
    }
    sRecV = NULL;
    if (sRecOver || n + 1 > maxG) {
        return FALSE;
    }
    bcopy(sRecStart, dst, n * sizeof(Gfx));
    sRecLen = n;
    if (!sRecNoBox) {   // (its box, for the replays)
        s32 i, k = -1;
        for (i = 0; i < REC_BOXES; i++) {
            if (sRecBox[i].dl == dst) {
                k = i;
            }
        }
        if (k < 0) {
            k = sRecBoxNext;
            sRecBoxNext = (sRecBoxNext + 1) % REC_BOXES;
        }
        sRecBox[k].dl = dst;
        sRecBox[k].x0 = sRx0, sRecBox[k].y0 = sRy0, sRecBox[k].x1 = sRx1, sRecBox[k].y1 = sRy1;
    }
    gSPEndDisplayList(dst + n);
    osWritebackDCache(dst, (n + 1) * sizeof(Gfx));
    gE64HudRecords++;
    return TRUE;
}

void hud_rec_play(Gfx *dl) {
    if (sBoxId != 0) {
        s32 i;
        for (i = 0; i < REC_BOXES; i++) {
            if (sRecBox[i].dl == dl) {
                f32 x0 = sRecBox[i].x0, y0 = sRecBox[i].y0, x1 = sRecBox[i].x1, y1 = sRecBox[i].y1;
                if (sXs != 1.0f) {
                    x0 = sXo[0] + (x0 - sXo[0]) * sXs, y0 = sXo[1] + (y0 - sXo[1]) * sXs;
                    x1 = sXo[0] + (x1 - sXo[0]) * sXs, y1 = sXo[1] + (y1 - sXo[1]) * sXs;
                }
                box_grow(x0, y0, x1, y1);
                break;
            }
        }
    }
    flush();
    gSPDisplayList(gDisplayListHead++, dl);
    sMode = 0;
}

/* ------------------------------------------------------------------------------------ colours */

u32 hud_mix(u32 a, u32 b, f32 t) {
    s32 k = (s32) (CLAMP(t, 0.0f, 1.0f) * 256.0f);
    u32 out = 0;
    s32 sh;

    for (sh = 24; sh >= 0; sh -= 8) {
        s32 ca = (a >> sh) & 0xFF, cb = (b >> sh) & 0xFF;
        out |= (u32) ((ca + (((cb - ca) * k) >> 8)) & 0xFF) << sh;
    }
    return out;
}

u32 hud_fade(u32 c, f32 a) {
    return (c & 0xFFFFFF00) | (u32) (s32) ((c & 0xFF) * CLAMP(a, 0.0f, 1.0f) + 0.5f);
}

/* ------------------------------------------------------------------------------------ shapes */

void hud_quad(f32 x0, f32 y0, f32 x1, f32 y1, f32 x2, f32 y2, f32 x3, f32 y3, u32 c0, u32 c1, u32 c2, u32 c3) {
    s32 v0;

    mode(1);
    v0 = room(4, 2);
    vert(x0, y0, 0, 0, c0);
    vert(x1, y1, 0, 0, c1);
    vert(x2, y2, 0, 0, c2);
    vert(x3, y3, 0, 0, c3);
    tri(v0, v0 + 1, v0 + 2);
    tri(v0, v0 + 2, v0 + 3);
}

void hud_rect(f32 x0, f32 y0, f32 x1, f32 y1, u32 top, u32 bottom) {
    hud_quad(x0, y0, x1, y0, x1, y1, x0, y1, top, top, bottom, bottom);
}

void hud_line(f32 x0, f32 y0, f32 x1, f32 y1, f32 w, u32 c0, u32 c1) {
    f32 dx = x1 - x0, dy = y1 - y0, d = sqrtf(dx * dx + dy * dy), nx, ny;

    if (d < 0.01f) {
        return;
    }
    nx = -dy / d * w * 0.5f, ny = dx / d * w * 0.5f;
    hud_quad(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, c0, c1, c1, c0);
}

void hud_disc(f32 cx, f32 cy, f32 rx, f32 ry, u32 centre, u32 rim) {
    f32 r = rx + ry;
    s32 n = r > 40.0f ? 40 : r > 12.0f ? 24 : r > 6.0f ? 16 : 10, k0, k, m, v0;

    mode(1);
    for (k0 = 0; k0 < n; k0 += 24) {
        m = MIN(24, n - k0);
        v0 = room(m + 2, m);
        vert(cx, cy, 0, 0, centre);
        for (k = 0; k <= m; k++) {
            s16 a = (s16) ((k0 + k) * 0x10000 / n);
            vert(cx + coss(a) * rx, cy - sins(a) * ry, 0, 0, rim);
        }
        for (k = 0; k < m; k++) {
            tri(v0, v0 + 1 + k, v0 + 2 + k);
        }
    }
}

/* the arc as strips of up to 15 quads (32 vertices a batch) */
static void arc(f32 cx, f32 cy, f32 r0, f32 r1, s32 a0, s32 a1, s32 segs, u32 cIn0, u32 cIn1, u32 cOut0, u32 cOut1) {
    s32 i0, i, m, v0;

    if (segs < 1) {
        segs = 1;
    }
    mode(1);
    for (i0 = 0; i0 < segs; i0 += 15) {
        m = MIN(15, segs - i0);
        v0 = room(2 * (m + 1), 2 * m);
        for (i = 0; i <= m; i++) {
            f32 t = (f32) (i0 + i) / segs;
            s16 a = (s16) (a0 + (s32) ((a1 - a0) * t));
            f32 c = coss(a), s = sins(a);
            vert(cx + c * r0, cy - s * r0, 0, 0, hud_mix(cIn0, cIn1, t));
            vert(cx + c * r1, cy - s * r1, 0, 0, hud_mix(cOut0, cOut1, t));
        }
        for (i = 0; i < m; i++) {
            s32 p = v0 + 2 * i;
            tri(p, p + 1, p + 3);
            tri(p, p + 3, p + 2);
        }
    }
}

void hud_arc(f32 cx, f32 cy, f32 r0, f32 r1, s32 a0, s32 a1, s32 segs, u32 c0, u32 c1) {
    arc(cx, cy, r0, r1, a0, a1, segs, c0, c1, c0, c1);
}

void hud_arc_rad(f32 cx, f32 cy, f32 r0, f32 r1, s32 a0, s32 a1, s32 segs, u32 cIn, u32 cOut) {
    arc(cx, cy, r0, r1, a0, a1, segs, cIn, cIn, cOut, cOut);
}

void hud_ring_lit(f32 cx, f32 cy, f32 r0, f32 r1, s32 segs, u32 lit, u32 dark) {
    s32 i0, i, m, v0;

    mode(1);
    for (i0 = 0; i0 < segs; i0 += 15) {
        m = MIN(15, segs - i0);
        v0 = room(2 * (m + 1), 2 * m);
        for (i = 0; i <= m; i++) {
            s16 a = (s16) ((i0 + i) * 0x10000 / segs);
            f32 c = coss(a), s = sins(a);
            // light from the top left (the angle's sine is up on the screen)
            u32 col = hud_mix(dark, lit, 0.5f + 0.5f * (-0.6f * c + 0.8f * s));
            vert(cx + c * r0, cy - s * r0, 0, 0, col);
            vert(cx + c * r1, cy - s * r1, 0, 0, col);
        }
        for (i = 0; i < m; i++) {
            s32 p = v0 + 2 * i;
            tri(p, p + 1, p + 3);
            tri(p, p + 3, p + 2);
        }
    }
}

/* ------------------------------------------------------------------------------------ text */

static const struct E64HudGlyph *glyph(const struct E64HudFont *f, char ch) {
    s32 i = (u8) ch;

    if (i >= 'a' && i <= 'z' && f->map[i - 32] == 0) {
        i -= 'a' - 'A';
    }
    if (i < 32 || i > 126 || f->map[i - 32] == 0) {
        return NULL;
    }
    return &f->glyphs[f->map[i - 32] - 1];
}

f32 hud_text_width(s32 font, f32 cap, const char *s, f32 track) {
    const struct E64HudFont *f = font_at(font);
    f32 k, w = 0;
    s32 n = 0;

    if (f == NULL) {
        return 0;
    }
    k = cap / f->cap * 0.25f;

    for (; *s != '\0'; s++, n++) {
        const struct E64HudGlyph *g = glyph(f, *s);
        w += (g != NULL ? g->adv : f->cap) * k + track;
    }
    return n > 0 ? w - track : 0;
}

static void text_pass(const struct E64HudFont *f, f32 x, f32 y, f32 k, const char *s, const struct HudStyle *st,
                      u32 top, u32 bottom, f32 dx, f32 dy) {
    f32 pen = x, capH = f->cap * 4 * k, inv = 1.0f / (f->cap * 4);

    top = hud_fade(top, sA), bottom = hud_fade(bottom, sA);
    for (; *s != '\0'; s++) {
        const struct E64HudGlyph *g = glyph(f, *s);
        f32 gx, gy, gw, gh, lean0, lean1;
        u32 c0, c1;
        s32 v0;

        if (g == NULL) {
            pen += f->cap * 4 * k + st->track;
            continue;
        }
        if (g->w > 0) {
            gx = pen + g->x * k + dx;
            gy = y + g->y * k + dy;
            gw = g->w * 4 * k;
            gh = g->h * 4 * k;
            lean0 = st->skew * (capH - g->y * k);
            lean1 = st->skew * (capH - g->y * k - gh);
            c0 = top == bottom ? top : hud_mix(top, bottom, g->y * inv);
            c1 = top == bottom ? top : hud_mix(top, bottom, (g->y + g->h * 4) * inv);
            flush();
            gDPLoadTextureBlock(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(f->bank + g->off), G_IM_FMT_IA, G_IM_SIZ_8b,
                                g->w, g->h, 0, G_TX_CLAMP, G_TX_CLAMP, G_TX_NOMASK, G_TX_NOMASK, G_TX_NOLOD, G_TX_NOLOD);
            v0 = room(4, 2);
            sNoBox = TRUE;
            vert(gx + lean0, gy, 0, 0, c0);
            vert(gx + gw + lean0, gy, g->w << 5, 0, c0);
            vert(gx + gw + lean1, gy + gh, g->w << 5, g->h << 5, c1);
            vert(gx + lean1, gy + gh, 0, g->h << 5, c1);
            sNoBox = FALSE;
            vert_box(gx + MIN(lean0, lean1), gy);
            vert_box(gx + g->iw * 4 * k + MAX(lean0, lean1), gy + gh);
            tri(v0, v0 + 1, v0 + 2);
            tri(v0, v0 + 2, v0 + 3);
            flush();
        }
        pen += g->adv * k + st->track;
    }
}

f32 hud_text(s32 font, f32 x, f32 y, f32 cap, s32 align, const char *s, const struct HudStyle *st) {
    const struct E64HudFont *f;
    f32 k, w;

    if (s == NULL || font < 0 || font >= E64F_MAX || font_at(font) == NULL) {
        return 0;
    }
    if (st == NULL) {
        st = &gHudWhite;
    }
    f = font_at(font);
    k = cap / f->cap * 0.25f;                       // pixels a quarter texel
    w = hud_text_width(font, cap, s, st->track);
    if (align == HUD_CENTER) {
        x -= w * 0.5f;
    } else if (align == HUD_RIGHT) {
        x -= w;
    }
    if (st->shadow != 0) {
        mode(2);
        text_pass(f, x, y, k, s, st, st->shadow, st->shadow, st->shadowDx, st->shadowDy);
    }
    mode(3);
    gDPSetEnvColor(gDisplayListHead++, st->outline >> 24, st->outline >> 16, st->outline >> 8, st->outline);
    text_pass(f, x, y, k, s, st, st->top, st->bottom, 0, 0);
    return w;
}

void hud_itoa(char *buf, s32 v) {
    char tmp[12];
    s32 n = 0;

    if (v < 0) {
        *buf++ = '-';
        v = -v;
    }
    do {
        tmp[n++] = '0' + v % 10;
        v /= 10;
    } while (v > 0);
    while (n > 0) {
        *buf++ = tmp[--n];
    }
    *buf = '\0';
}

/* ------------------------------------------------------------------------------------ buttons, prompts */

static s32 sPromptFont = E64F_UI;     // the prompts' font (E64DriveHud.promptFont)

void hud_button(f32 cx, f32 cy, f32 r, char button) {
    // face light, face dark, the letter's outline: the N64 pad's colours
    u32 c0 = 0x5AA8FFFF, c1 = 0x1E5AD8FF, ink = 0x0A2260F0;
    char key[2];
    struct HudStyle st = { 0xFFFFFFFF, 0xE4ECF8FF, 0, 0, 0, 0, 0, 0 };

    if (button == 'B') {
        c0 = 0x6EE07EFF, c1 = 0x1C9A3CFF, ink = 0x084018F0;
    } else if (button == 'Z' || button == 'R' || button == 'L') {
        c0 = 0xC8D0DCFF, c1 = 0x6C7484FF, ink = 0x20242EF0;
    } else if (button == 'S') {
        c0 = 0xFF7068FF, c1 = 0xC42020FF, ink = 0x500808F0;
    } else if (button == 'C') {
        c0 = 0xFFE860FF, c1 = 0xD8A010FF, ink = 0x503A00F0;
    }
    st.outline = ink;
    hud_disc(cx + 0.5f, cy + 1.1f, r + 1.6f, r + 1.6f, 0x00000070, 0x00000000);           // a soft shadow
    hud_disc(cx, cy, r + 0.8f, r + 0.8f, hud_mix(c1, 0x000000FF, 0.55f), hud_mix(c1, 0x000000FF, 0.55f));  // the rim
    hud_disc(cx, cy, r, r, c1, c1);                                                       // the cap's side
    hud_disc(cx, cy - r * 0.10f, r * 0.86f, r * 0.84f, c0, hud_mix(c0, c1, 0.45f));      // its domed face
    hud_disc(cx - r * 0.22f, cy - r * 0.46f, r * 0.42f, r * 0.24f, 0xFFFFFFA0, 0xFFFFFF00);  // a glint
    key[0] = button, key[1] = '\0';
    hud_text(sPromptFont, cx + 0.1f, cy - r * 0.57f, r * 1.14f, HUD_CENTER, key, &st);
}


void hud_prompt_font(s32 font) {
    sPromptFont = font;
}

void hud_prompt(f32 cx, f32 cy, char button, const char *label, f32 alpha) {
    static const struct HudStyle sLabel = { 0xFFFFFFFF, 0xDDE6F2FF, 0x0A0E18F0, 0x00000078, 0.7f, 1.0f, 0.35f, 0 };
    f32 cap = 6.6f, r = 5.6f, gap = 3.6f;
    f32 w = hud_text_width(sPromptFont, cap, label, sLabel.track);
    f32 x0 = cx - (2 * r + gap + w) * 0.5f;

    hud_xform(cx, cy, 0.92f + 0.08f * alpha, alpha);
    hud_button(x0 + r, cy, r, button);
    hud_text(sPromptFont, x0 + 2 * r + gap, cy - cap * 0.5f, cap, HUD_LEFT, label, &sLabel);
    hud_xform(0, 0, 1.0f, 1.0f);
}

/* ------------------------------------------------------------------------------------ the driving HUD */

// the speedometer: bottom right (SPD_CX, SPD_CY, SPD_GLASS: e64_hud.h; Dec 2026: two thirds of its old size, "smaller
// and less space taking", in the compact HUD's corner)
#define SPD_R      21.6f        // the speed track's outer radius ...
#define SPD_W      3.8f         // ... and its width
#define SPD_RIN    (SPD_R - SPD_W)
#define SPD_FIG    8.4f         // the speed's figures: TITLE at the counters' size
#define SPD_DIAL   120.0f       // km/h at the end of the dial
#define SPD_A0     0xA000       // the dial's 0: bottom left (225 degrees) ...
#define SPD_SWEEP  0xC000       // ... clockwise through 270 degrees to the bottom right
#define SPD_STEPS  48           // the speed's arc: a quad every 2.5 km/h
#define SPD_GEAR_Y (SPD_CY + 17.6f)
#define SPD_LED_Y  (SPD_CY - 10.4f)
#define SPD_LED_DX 3.0f
#define PROMPT_Y   (HUD_BOTTOM_Y - 8.5f)   // the prompts: bottom centre, their box's foot on the bottom edge (between the radar and the dial)

static f32 sDriveA;             // the dial's fade (0 hidden .. 1 shown)
static f32 sKmh;                // the shown speed (eased)
static f32 sRev;
static s32 sGear;
static f32 sShift;              // a flash round the gear as it changes (1 .. 0)
static s32 sBraking;
static f32 sPromptA;
static char sPromptKey;
static const char *sPromptLabel;
static f32 sTopKmh = 100.0f;
static f32 sDial = SPD_DIAL;    // km/h at the dial's end (the plane's is wider)
static s32 sPlaneDial;          // the plane's dial: no gear badge

/* the track's paint by the dial's fraction: cyan -> green -> yellow -> orange -> red */
static const f32 sStopAt[6] = { 0.0f, 0.34f, 0.58f, 0.74f, 0.86f, 1.0f };
static const u32 sStopC[6] = { 0x2AD8F0FF, 0x40EC96FF, 0xB4F048FF, 0xFFD43CFF, 0xFF8A30FF, 0xFF3C3CFF };
static const u32 sLed[5] = { 0x40EC96FF, 0x40EC96FF, 0xFFD43CFF, 0xFF8A30FF, 0xFF3C3CFF };

/* the arc's tables: each step's direction and paint */
static f32 sDialC[SPD_STEPS + 1], sDialS[SPD_STEPS + 1];
static u32 sDialPaint[SPD_STEPS + 1];
static s32 sDialReady;

static Gfx sDialGfx[720];
static Vtx sDialVtx[900];
static s32 sDialRecorded;

static u32 paint(f32 f) {
    s32 i;

    for (i = 0; i < 5; i++) {
        if (f <= sStopAt[i + 1]) {
            return hud_mix(sStopC[i], sStopC[i + 1], (f - sStopAt[i]) / (sStopAt[i + 1] - sStopAt[i]));
        }
    }
    return sStopC[5];
}

static s32 dial_angle(f32 f) {
    return SPD_A0 - (s32) (f * SPD_SWEEP);
}

static void tick_points(s32 i, f32 *x0, f32 *y0, f32 *x1, f32 *y1) {
    s16 a = (s16) dial_angle(i / 12.0f);
    f32 r1 = SPD_RIN - 1.1f, r0 = r1 - ((i & 1) ? 1.4f : 2.5f);

    *x0 = SPD_CX + coss(a) * r0, *y0 = SPD_CY - sins(a) * r0;
    *x1 = SPD_CX + coss(a) * r1, *y1 = SPD_CY - sins(a) * r1;
}

/* the dial's still parts (recorded once): a soft shadow, the tinted glass, a sheen across its top, the bezel lit from
   the top left, the unlit track and the red zone past the car's top speed, the ticks, the shift lights off, the gear's
   badge, the unit */
static void dial_still(void) {
    static const struct HudStyle sUnit = { 0xB4C2E0FF, 0xA0B0D4FF, 0x0A1430C0, 0, 0, 0, 0.3f, 0 };
    f32 topFrac = CLAMP(sTopKmh / sDial, 0.0f, 1.0f), x0, y0, x1, y1;
    s32 i;

    hud_arc_rad(SPD_CX + 0.6f, SPD_CY + 1.1f, SPD_GLASS, SPD_GLASS + 2.6f, 0, 0x10000, 40, 0x00000060, 0x00000000);
    hud_disc(SPD_CX, SPD_CY, SPD_GLASS, SPD_GLASS, 0x1C2A40D8, 0x080C18E6);
    hud_disc(SPD_CX, SPD_CY - 10.0f, 16.5f, 10.0f, 0xFFFFFF16, 0xFFFFFF00);
    hud_arc_rad(SPD_CX, SPD_CY, SPD_GLASS - 0.9f, SPD_GLASS, 0, 0x10000, 40, 0x00000000, 0x000000A0);
    hud_ring_lit(SPD_CX, SPD_CY, SPD_GLASS, SPD_OUT, 40, 0xD8E2F2FF, 0x2A3244FF);
    hud_arc(SPD_CX, SPD_CY, SPD_RIN, SPD_R, dial_angle(0.0f), dial_angle(topFrac), 30, 0x243048E0, 0x243048E0);
    hud_arc(SPD_CX, SPD_CY, SPD_RIN, SPD_R, dial_angle(topFrac), dial_angle(1.0f), 6, 0x5A1C28F0, 0x6E1C24F0);
    for (i = 0; i <= 12; i++) {
        u32 c = (i & 1) ? 0x5C6A8AB0 : 0x8E9CBCE0;
        tick_points(i, &x0, &y0, &x1, &y1);
        hud_line(x0, y0, x1, y1, (i & 1) ? 0.5f : 0.8f, c, c);
    }
    for (i = 0; i < 5; i++) {
        hud_disc(SPD_CX + (i - 2) * SPD_LED_DX, SPD_LED_Y, 1.0f, 1.0f, 0x34405AFF, 0x222A3CFF);
    }
    if (!sPlaneDial) {
        hud_disc(SPD_CX, SPD_GEAR_Y, 4.4f, 4.4f, 0x0E1626FF, 0x060A14FF);
        hud_ring_lit(SPD_CX, SPD_GEAR_Y, 4.4f, 5.1f, 24, 0xB8C4DAFF, 0x283040FF);
    }
    hud_text(E64F_SMALL, SPD_CX, SPD_CY + 3.2f, 4.2f, HUD_CENTER, "km/h", &sUnit);   // (4.2: legible at 320 x 240)
}

/* What moves is not built each frame either (a vertex built costs ~5 us of the CPU in the city: the memory, not the
   maths): the speed's arc, its bloom and the lit ticks are static vertices made once, a frame loads as many as the
   speed has lit; the lit shift lights, the figures and the gear are little recorded lists, replayed. */
static Vtx sFillV[(SPD_STEPS + 1) * 2], sGlowV[(SPD_STEPS + 1) * 2], sTickV[13 * 4];
static Gfx sLedGfx[5][48];
static Vtx sLedVtx[5][32];
static s32 sLedOk[5];
#define MINI_G 1400
#define MINI_V 400
static Gfx sMiniGfx[MINI_G];
static Vtx sMiniVtx[MINI_V];
static s32 sMiniG, sMiniV;
static Gfx *sDigitDL[6][10][2];  // (number length, place) slot, the figure, shadow / letter
static Gfx *sGearDL[5];          // R N 1 2 3

static void sv(Vtx *v, f32 x, f32 y, u32 c) {
    v->v.ob[0] = (s16) (s32) (x * 4.0f + 0.5f);
    v->v.ob[1] = (s16) (s32) ((SCREEN_HEIGHT - y) * 4.0f + 0.5f);
    v->v.ob[2] = 0;
    v->v.flag = 0;
    v->v.tc[0] = v->v.tc[1] = 0;
    *(u32 *) v->v.cn = c;
}

static void dial_tables(void) {
    s32 i;

    if (sDialReady) {
        return;
    }
    for (i = 0; i <= SPD_STEPS; i++) {
        s16 a = (s16) dial_angle((f32) i / SPD_STEPS);
        u32 col;
        sDialC[i] = coss(a);
        sDialS[i] = sins(a);
        sDialPaint[i] = col = paint((f32) i / SPD_STEPS);
        sv(&sFillV[2 * i], SPD_CX + sDialC[i] * SPD_RIN, SPD_CY - sDialS[i] * SPD_RIN, col);
        sv(&sFillV[2 * i + 1], SPD_CX + sDialC[i] * SPD_R, SPD_CY - sDialS[i] * SPD_R, col);
        sv(&sGlowV[2 * i], SPD_CX + sDialC[i] * SPD_R, SPD_CY - sDialS[i] * SPD_R, hud_fade(col, 0.45f));
        sv(&sGlowV[2 * i + 1], SPD_CX + sDialC[i] * (SPD_R + 1.8f), SPD_CY - sDialS[i] * (SPD_R + 1.8f), col & 0xFFFFFF00);
    }
    for (i = 0; i <= 12; i++) {
        f32 x0, y0, x1, y1, dx, dy, d, w = (i & 1) ? 0.25f : 0.4f;
        u32 c = (i & 1) ? 0xE0ECFFD0 : 0xFFFFFFFF;
        tick_points(i, &x0, &y0, &x1, &y1);
        dx = x1 - x0, dy = y1 - y0, d = sqrtf(dx * dx + dy * dy);
        dx = dx / d * w, dy = dy / d * w;
        sv(&sTickV[4 * i], x0 - dy, y0 + dx, c);
        sv(&sTickV[4 * i + 1], x1 - dy, y1 + dx, c);
        sv(&sTickV[4 * i + 2], x1 + dy, y1 - dx, c);
        sv(&sTickV[4 * i + 3], x0 + dy, y0 - dx, c);
    }
    osWritebackDCache(sFillV, sizeof(sFillV));
    osWritebackDCache(sGlowV, sizeof(sGlowV));
    osWritebackDCache(sTickV, sizeof(sTickV));
    sDialReady = TRUE;
}

/* the first n quads of a static strip (2 vertices a step) */
static void static_strip(Vtx *v, s32 n) {
    s32 i0, m, q;

    mode(1);
    flush();
    for (i0 = 0; i0 < n; i0 += 15) {
        m = MIN(15, n - i0);
        gSPVertex(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(v + 2 * i0), 2 * (m + 1), 0);
        for (q = 0; q < m; q++) {
            gSP2Triangles(gDisplayListHead++, 2 * q, 2 * q + 1, 2 * q + 3, 0, 2 * q, 2 * q + 3, 2 * q + 2, 0);
        }
    }
}

/* the strip's last, partial quad: from step n to the fraction f (r0 -> r1, the step's paint, alpha x a0 / a1) */
static void strip_end(s32 n, f32 f, f32 r0, f32 r1, f32 a0, f32 a1) {
    s16 a = (s16) dial_angle(f);
    f32 c = coss(a), s = sins(a);
    u32 col = paint(f), p = sDialPaint[n];
    s32 v0;

    mode(1);
    v0 = room(4, 2);
    vert(SPD_CX + sDialC[n] * r0, SPD_CY - sDialS[n] * r0, 0, 0, hud_fade(p, a0));
    vert(SPD_CX + sDialC[n] * r1, SPD_CY - sDialS[n] * r1, 0, 0, hud_fade(p, a1));
    vert(SPD_CX + c * r1, SPD_CY - s * r1, 0, 0, hud_fade(col, a1));
    vert(SPD_CX + c * r0, SPD_CY - s * r0, 0, 0, hud_fade(col, a0));
    tri(v0, v0 + 1, v0 + 2);
    tri(v0, v0 + 2, v0 + 3);
}

static void prim_alpha(u8 a) {
    if (a != sPrimA) {
        flush();
        gDPSetPrimColor(gDisplayListHead++, 0, 0, 255, 255, 255, a);
        sPrimA = a;
    }
}

/* a little recorded list from the pool (the current mode: none in it) -> the list, or NULL (then it was drawn live) */
static s32 sMiniV0;
static void mini_begin(void) {
    hud_rec_begin_inline(sMiniVtx + sMiniV, MINI_V - sMiniV);
    sMiniV0 = sMiniV;
}

static Gfx *mini_end(void) {
    Gfx *dl = sMiniGfx + sMiniG;
    s32 nv = sRecN;

    if (!hud_rec_end(dl, MINI_G - sMiniG)) {
        return NULL;
    }
    sMiniV = sMiniV0 + nv;
    sMiniG += sRecLen + 1;
    return dl;
}

static void speedometer(f32 e) {
    // (the Shoggoth hack's TITLE look, at the counters' size: e64_hud.c gHudTitle)
    static const struct HudStyle sDigits = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A1430F0, 0x00000060, 0.8f, 1.0f, 0.3f, 0 };
    f32 frac = CLAMP(sKmh / sDial, 0.0f, 1.0f), q = frac * SPD_STEPS;
    s32 aEnd = dial_angle(frac), i, n = (s32) q, kmh, len, place, pass;
    u8 ea = (u8) (s32) (e * 255.0f + 0.5f);
    char buf[8];
    u32 tip = sBraking ? 0xFF5A4AFF : 0xFFFFFFFF;
    struct HudStyle g = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A1430F0, 0, 0, 0, 0, 0 };

    dial_tables();
    hud_xform(SPD_CX, SPD_CY, 0.82f + 0.18f * e, e);
    if (sDialRecorded) {
        hud_rec_play(sDialGfx);
    } else {
        hud_rec_begin(sDialVtx, ARRAY_COUNT(sDialVtx));
        dial_still();
        sDialRecorded = hud_rec_end(sDialGfx, ARRAY_COUNT(sDialGfx));
    }
    // lit up to the speed, a bloom outside it, the tip: a bright notch and its glow
    if (frac > 0.004f) {
        static_strip(sGlowV, n);
        static_strip(sFillV, n);
        if (q - n > 0.02f) {
            strip_end(n, frac, SPD_R, SPD_R + 1.8f, 0.45f, 0.0f);
            strip_end(n, frac, SPD_RIN, SPD_R, 1.0f, 1.0f);
        }
        hud_arc(SPD_CX, SPD_CY, SPD_RIN - 2.0f, SPD_R + 2.0f, aEnd + 0x700, aEnd, 2, tip & 0xFFFFFF00, hud_fade(tip, 0.5f));
        hud_arc(SPD_CX, SPD_CY, SPD_RIN - 2.0f, SPD_R + 2.0f, aEnd, aEnd - 0x500, 2, hud_fade(tip, 0.5f), tip & 0xFFFFFF00);
        hud_line(SPD_CX + coss(aEnd) * (SPD_RIN - 1.7f), SPD_CY - sins(aEnd) * (SPD_RIN - 1.7f),
                 SPD_CX + coss(aEnd) * (SPD_R + 1.7f), SPD_CY - sins(aEnd) * (SPD_R + 1.7f), 1.0f, tip, tip);
    }
    // the ticks the speed has passed, lit (8 a load)
    for (n = 0; n <= 12 && n / 12.0f <= frac + 0.001f; n++) {
    }
    mode(1);
    flush();
    for (i = 0; i < n; i += 8) {
        s32 m = MIN(8, n - i), t;
        gSPVertex(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(sTickV + 4 * i), 4 * m, 0);
        for (t = 0; t < m; t++) {
            gSP2Triangles(gDisplayListHead++, 4 * t, 4 * t + 1, 4 * t + 2, 0, 4 * t, 4 * t + 2, 4 * t + 3, 0);
        }
    }
    // the shift lights: the revs through the gear (each lit light a recorded list, faded by the prim alpha)
    for (i = 0; i < 5; i++) {
        f32 on = CLAMP(sRev * 5.0f - i, 0.0f, 1.0f);
        if (on <= 0.0f) {
            continue;
        }
        prim_alpha((u8) (s32) (on * ea));
        if (sLedOk[i]) {
            hud_rec_play(sLedGfx[i]);
        } else {
            f32 x = SPD_CX + (i - 2) * SPD_LED_DX;
            hud_rec_begin(sLedVtx[i], ARRAY_COUNT(sLedVtx[i]));
            hud_disc(x, SPD_LED_Y, 2.1f, 2.1f, hud_fade(sLed[i], 0.45f), sLed[i] & 0xFFFFFF00);
            hud_disc(x, SPD_LED_Y, 1.0f, 1.0f, hud_mix(sLed[i], 0xFFFFFFFF, 0.55f), sLed[i]);
            sLedOk[i] = hud_rec_end(sLedGfx[i], ARRAY_COUNT(sLedGfx[i]));
        }
    }
    prim_alpha(ea);
    if (sShift > 0.0f) {
        hud_arc_rad(SPD_CX, SPD_GEAR_Y, 4.4f, 4.4f + 2.8f * (1.2f - sShift), 0, 0x10000, 24,
                    hud_fade(0xFFFFFFFF, 0.7f * sShift), 0xFFFFFF00);
    }
    // the speed (each figure in its place a recorded list; drawn live while the dial fades: a shadow fades by its
    // vertices), the gear in the dial's gap
    kmh = (s32) (sKmh + 0.5f);
    hud_itoa(buf, kmh);
    if (e < 1.0f) {
        hud_text(E64F_NUM, SPD_CX + 0.3f, SPD_CY - SPD_FIG * 0.62f, SPD_FIG, HUD_CENTER, buf, &sDigits);
    } else {
        const struct E64HudFont *f = &sHudFonts[E64F_NUM];
        f32 k = SPD_FIG / f->cap * 0.25f, adv = f->glyphs[f->map['0' - 32] - 1].adv * k + sDigits.track;
        len = kmh >= 100 ? 3 : kmh >= 10 ? 2 : 1;
        for (pass = 0; pass < 2; pass++) {
            if (pass == 0) {
                mode(2);
            } else {
                mode(3);
                gDPSetEnvColor(gDisplayListHead++, sDigits.outline >> 24, sDigits.outline >> 16, sDigits.outline >> 8,
                               sDigits.outline);
            }
            for (place = 0; place < len; place++) {
                s32 slot = len * (len - 1) / 2 + place, d = buf[place] - '0';
                Gfx **dl = &sDigitDL[slot][d][pass];
                if (*dl != NULL) {
                    flush();
                    gSPDisplayList(gDisplayListHead++, *dl);
                } else {
                    char one[2];
                    f32 x = SPD_CX + 0.3f - (len * adv - sDigits.track) * 0.5f + place * adv;
                    one[0] = buf[place], one[1] = '\0';
                    mini_begin();
                    if (pass == 0) {
                        text_pass(f, x, SPD_CY - SPD_FIG * 0.62f, k, one, &sDigits, sDigits.shadow, sDigits.shadow, sDigits.shadowDx,
                                  sDigits.shadowDy);
                    } else {
                        text_pass(f, x, SPD_CY - SPD_FIG * 0.62f, k, one, &sDigits, sDigits.top, sDigits.bottom, 0, 0);
                    }
                    *dl = mini_end();
                }
            }
        }
    }
    if (!sPlaneDial) {
        s32 gi = sGear < 0 ? 0 : sGear == 0 ? 1 : MIN(sGear, 3) + 1;
        char gear[2];
        gear[0] = "RN123"[gi], gear[1] = '\0';
        if (sGear < 0) {
            g.top = 0xFF8070FF, g.bottom = 0xFF4A3CFF;
        } else if (sGear == 0) {
            g.top = 0xC4CEE2FF, g.bottom = 0x9AA6C0FF;
        }
        mode(3);
        gDPSetEnvColor(gDisplayListHead++, g.outline >> 24, g.outline >> 16, g.outline >> 8, g.outline);
        if (sGearDL[gi] != NULL) {
            flush();
            gSPDisplayList(gDisplayListHead++, sGearDL[gi]);
        } else {
            const struct E64HudFont *f = &sHudFonts[E64F_SMALL];
            mini_begin();
            text_pass(f, SPD_CX + 0.15f - hud_text_width(E64F_SMALL, 5.2f, gear, 0) * 0.5f, SPD_GEAR_Y - 2.6f,
                      5.2f / f->cap * 0.25f, gear, &g, g.top, g.bottom, 0, 0);
            sGearDL[gi] = mini_end();
        }
    }
    hud_xform(0, 0, 1.0f, 1.0f);
}

/* the prompt: drawn while it fades (its shadow fades by its vertices), recorded once it is up, then replayed (the
   list the last frame did not use is the one recorded into: the RSP may still be reading the other) */
static Gfx sPromptGfx[2][300];
static Vtx sPromptVtx[2][200];
static const char *sPromptRec[2];
static char sPromptRecKey[2];
static f32 sPromptRecY[2];
static f32 sPromptY = PROMPT_Y;
static s32 sCockpitHud;         // the plane's cockpit panel is up (the camera icon makes way)
static s32 sPromptCur;

static void prompt(f32 a) {
    if (a < 1.0f) {
        hud_prompt(160.0f, sPromptY, sPromptKey, sPromptLabel, a);
    } else if (sPromptRec[sPromptCur] == sPromptLabel && sPromptRecKey[sPromptCur] == sPromptKey
               && sPromptRecY[sPromptCur] == sPromptY) {
        hud_rec_play(sPromptGfx[sPromptCur]);
    } else {
        s32 b = sPromptCur ^ 1;
        hud_rec_begin(sPromptVtx[b], ARRAY_COUNT(sPromptVtx[b]));
        hud_prompt(160.0f, sPromptY, sPromptKey, sPromptLabel, 1.0f);
        sPromptRec[b] = NULL;
        if (hud_rec_end(sPromptGfx[b], ARRAY_COUNT(sPromptGfx[b]))) {
            sPromptRec[b] = sPromptLabel, sPromptRecKey[b] = sPromptKey, sPromptRecY[b] = sPromptY;
            sPromptCur = b;
        }
    }
}

static f32 ease(f32 t) {
    t = CLAMP(t, 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

void e64_hud_drive(const struct E64DriveHud *d) {
    u32 t0 = osGetCount();
    struct E64DriveHud demo;
    f32 target;

    if (gE64HudDemo) {
        f32 k = ABS(gE64HudDemoKmh);
        demo = *d;
        demo.driving = TRUE;
        demo.kmh = gE64HudDemoKmh;
        demo.gear = gE64HudDemoKmh < 0.0f ? -1 : k < 1.0f ? 0 : k < 34.0f ? 1 : k < 67.0f ? 2 : 3;
        demo.rev = demo.gear == 1 ? k / 34.0f : demo.gear == 2 ? (k - 34.0f) / 33.0f : (k - 67.0f) / 36.0f;
        demo.rev = CLAMP(demo.rev, 0.0f, 1.0f);
        if (gE64HudDemo & 2) {
            demo.prompt = 'Z', demo.promptLabel = "Get out";
        }
        d = &demo;
    }
    target = d->driving ? 1.0f : 0.0f;
    // the dial fades in (and pops up a little) as he sits down, out as he gets out
    sDriveA += CLAMP(target - sDriveA, -1.0f / 8.0f, 1.0f / 10.0f);
    if (d->driving) {
        f32 k = ABS(d->kmh);
        sKmh += (k - sKmh) * 0.32f;           // the arc's ease: quick, but never a jump
        if (sDriveA <= 0.11f) {
            sKmh = 0.0f;
        }
        sRev += (d->rev - sRev) * 0.4f;
        if (d->gear != sGear && sDriveA >= 1.0f && d->gear != 0 && sGear != 0) {
            sShift = 1.0f;
        }
        sGear = d->gear;
        sBraking = d->braking;
        if (d->topKmh != sTopKmh || (d->dialKmh > 0.0f ? d->dialKmh : SPD_DIAL) != sDial || d->plane != sPlaneDial) {
            sTopKmh = d->topKmh;
            sDial = d->dialKmh > 0.0f ? d->dialKmh : SPD_DIAL;
            sPlaneDial = d->plane;
            sDialRecorded = FALSE;              // (the red zone moved: record the dial again)
        }
    }
    sShift = MAX(0.0f, sShift - 1.0f / 9.0f);
    // the prompt: fades in, out (keeping its last words while it fades)
    sCockpitHud = d->cockpit;
    if (d->cockpit) {
        sDriveA = 0.0f;     // (the panel's own instruments take over at once: no dial fading over them)
    }
    if (d->prompt != 0) {
        sPromptY = d->promptY > 0.0f ? d->promptY : PROMPT_Y;
        sPromptKey = d->prompt;
        sPromptLabel = d->promptLabel;
        sPromptFont = d->promptFont > 0 ? d->promptFont : E64F_UI;
        sPromptA = MIN(1.0f, sPromptA + 1.0f / 6.0f);
    } else {
        sPromptA = MAX(0.0f, sPromptA - 1.0f / 5.0f);
    }
    if (sDriveA <= 0.0f && sPromptA <= 0.0f) {
        gE64HudTicks = 0;
        return;
    }
    hud_begin();
    if (sDriveA > 0.0f) {
        hud_box_begin(HB_DIAL);
        speedometer(ease(sDriveA));
        hud_box_end();
    }
    if (sPromptA > 0.0f && sPromptLabel != NULL) {
        hud_box_begin(HB_PROMPT);
        prompt(ease(sPromptA));
        hud_box_end();
    }
    hud_end();
    gE64HudTicks = osGetCount() - t0;
}

s32 e64_hud_driving(void) {
    return sDriveA > 0.0f || sCockpitHud;
}

/* a painted picture in 32 x 32 RGBA32 tiles (4 KB: one texture load each; nx across, ny down, row by row; neighbours
   share a column / row of texels: base/tools/hud_icons/build_icons.py), its texel (0, 0) at (x, y), k pixels a texel:
   filtered textured triangles at the screen's full resolution, each tile from texel centre 0.5 to 31.5 (no seams).
   `shadow` (its alpha; 0: none) a darkened copy offset down right first: the star's drop shadow. */
void hud_picture_tiles(const u32 *tiles, s32 nx, s32 ny, f32 x, f32 y, f32 k, u32 shadow, const s16 *ink) {
    s32 pass, i, j, v0, id = sBoxId;
    f32 bx0 = sBx0, by0 = sBy0, bx1 = sBx1, by1 = sBy1;

    for (pass = (shadow & 0xFF) ? 0 : 1; pass < 2; pass++) {
        f32 ox = pass == 0 ? 0.8f : 0.0f, oy = pass == 0 ? 1.3f : 0.0f;
        u32 c = pass == 0 ? (shadow & 0xFFFFFF00) | (u32) (s32) ((shadow & 0xFF) * sA) : 0xFFFFFFFF;
        mode(pass == 0 ? 2 : 4);
        for (j = 0; j < ny; j++) {
            for (i = 0; i < nx; i++) {
                f32 x0 = x + ox + (31 * i + 0.5f) * k, y0 = y + oy + (31 * j + 0.5f) * k;
                f32 x1 = x0 + 31.0f * k, y1 = y0 + 31.0f * k;
                flush();
                gDPLoadTextureBlock(gDisplayListHead++, tiles + (j * nx + i) * 32 * 32, G_IM_FMT_RGBA, G_IM_SIZ_32b, 32, 32, 0,
                                    G_TX_CLAMP, G_TX_CLAMP, G_TX_NOMASK, G_TX_NOMASK, G_TX_NOLOD, G_TX_NOLOD);
                v0 = room(4, 2);
                vert(x0, y0, 16, 16, c);
                vert(x1, y0, 1008, 16, c);
                vert(x1, y1, 1008, 1008, c);
                vert(x0, y1, 16, 1008, c);
                tri(v0, v0 + 1, v0 + 2);
                tri(v0, v0 + 2, v0 + 3);
                flush();
            }
        }
    }
    if (ink != NULL && id != 0) {           // (the element's box: the ink and its shadow, not the see-through quads)
        sBx0 = bx0, sBy0 = by0, sBx1 = bx1, sBy1 = by1;
        box_grow_x(x + ink[0] * k, y + ink[1] * k, x + ink[2] * k + 0.8f, y + ink[3] * k + 1.3f);
    }
}

static void disc_n(f32 cx, f32 cy, f32 r, s32 n, u32 centre, u32 rim);
static void pie(f32 cx, f32 cy, f32 r, s32 a0, s32 a1, s32 segs, u32 cIn, u32 cOut);

/* ------------------------------------------------------------------------------------ the counters */

/* The compact context HUD (Dec 2026: aligned and compact): the
   Shoggoth World hack's hud_compact.c and its
   kit's TITLE runs (hudkit.c hk_title_run there), ported as they are --
   - one grid (e64_hud.h HUD_*): 12 px glyph cells, a 14 px margin, rows at 12 / 26 / 40 from the top: the lives and
     the coins stacked at the top left, the stars at the top right (the weapon under them, e64_weapons.c), the red
     coins found so far as a row of small coins under the coins;
   - a run is an icon in a 0.95-cell box, a small "x" and the figures, in TITLE (Fredoka Bold at 0.70 of the cell,
     white to E8ECF8, a 0A1430 outline baked into the glyphs, a soft shadow, tabular figures);
   - out of the way while Mario moves: all hidden while he runs, jumps, climbs or drives; everything fades in after
     1.5 s standing still (or in the pause), a counter that changes shows on its own for 3 s, 8-frame fades. */

/* the icons, drawn (the kit's hk_coin / hk_coin_kind / hk_star): a soft shadow, a dark outline, lit from the top left,
   a glint; (cx, cy) the centre, size across. 24-segment discs as the kit's. */
static void icon_round(f32 x0, f32 y0, f32 x1, f32 y1, f32 r, u32 top, u32 bottom) {
    f32 h = y1 - y0;
    u32 ct = hud_mix(top, bottom, r / h), cb = hud_mix(top, bottom, 1.0f - r / h);

    r = MIN(r, MIN((x1 - x0) / 2, h / 2));
    hud_rect(x0 + r, y0, x1 - r, y0 + r, top, ct);
    hud_rect(x0, y0 + r, x1, y1 - r, ct, cb);
    hud_rect(x0 + r, y1 - r, x1 - r, y1, cb, bottom);
    pie(x0 + r, y0 + r, r, 0x4000, 0x8000, 4, top, top);
    pie(x1 - r, y0 + r, r, 0, 0x4000, 4, top, top);
    pie(x0 + r, y1 - r, r, 0x8000, 0xC000, 4, bottom, bottom);
    pie(x1 - r, y1 - r, r, 0xC000, 0x10000, 4, bottom, bottom);
}

/* the coin in a palette: 0 gold, 1 red, 2 an empty slot (dark glass) */
static const u32 sCoinPal[3][7] = {
    { 0xE09010FF, 0xB86000FF, 0xFFE88AFF, 0xFFB828FF, 0xF8C040FF, 0xF0A820FF, 0xA05800FF },
    { 0xE02820FF, 0xA81010FF, 0xFFA898FF, 0xFF4838FF, 0xF83C30FF, 0xE02820FF, 0x900C0CFF },
    { 0x2A2E40C0, 0x1A1C2CC0, 0x3A4058C0, 0x2C3044C0, 0x30344AC0, 0x2A2E42C0, 0x1A1C2CC0 },
};

static void icon_coin_kind(f32 cx, f32 cy, f32 size, s32 kind) {
    const u32 *p = sCoinPal[kind];
    f32 R = size * 0.46f, w = R * 0.30f, h = R * 0.98f;

    disc_n(cx + size * 0.05f, cy + size * 0.07f, R + size * 0.06f, 24, 0x00000070, 0x00000040);
    disc_n(cx, cy, R + size * 0.07f, 24, kind == 1 ? 0x2A0404F0 : 0x3A1E00F0, kind == 1 ? 0x2A0404F0 : 0x3A1E00F0);
    disc_n(cx, cy, R, 24, p[0], p[1]);
    disc_n(cx - R * 0.10f, cy - R * 0.12f, R * 0.86f, 24, p[2], p[3]);
    disc_n(cx + R * 0.06f, cy + R * 0.06f, R * 0.72f, 24, p[4], p[5]);
    icon_round(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, w / 2, p[6], p[1]);
    if (kind != 2) {
        disc_n(cx - R * 0.42f, cy - R * 0.42f, R * 0.20f, 24, 0xFFFFFFD0, 0xFFFFFF00);
    }
}

static void icon_coin(f32 cx, f32 cy, f32 size) {
    f32 R = size * 0.46f, w = R * 0.30f, h = R * 0.98f;

    disc_n(cx + size * 0.05f, cy + size * 0.07f, R + size * 0.06f, 24, 0x00000070, 0x00000040);
    disc_n(cx, cy, R + size * 0.07f, 24, 0x3A1E00F0, 0x3A1E00F0);
    disc_n(cx, cy, R, 24, 0xE09010FF, 0xB86000FF);
    disc_n(cx - R * 0.10f, cy - R * 0.12f, R * 0.86f, 24, 0xFFE88AFF, 0xFFB828FF);
    disc_n(cx + R * 0.06f, cy + R * 0.06f, R * 0.72f, 24, 0xF8C040FF, 0xF0A820FF);
    icon_round(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, w / 2, 0xA05800FF, 0xC87808FF);
    icon_round(cx + w * 0.10f, cy - h / 2 + w * 0.25f, cx + w / 2, cy + h / 2 - w * 0.25f, w * 0.2f, 0xFFF0B000,
               0xFFF0B0D0);
    disc_n(cx - R * 0.42f, cy - R * 0.42f, R * 0.20f, 24, 0xFFFFFFD0, 0xFFFFFF00);
}

static void star_points(f32 cx, f32 cy, f32 R, f32 r, f32 *px, f32 *py) {
    s32 i;

    for (i = 0; i < 10; i++) {
        s16 a = (s16) (-0x4000 + i * 0x10000 / 10);
        f32 d = (i & 1) ? r : R;
        px[i] = cx + coss(a) * d;
        py[i] = cy + sins(a) * d;
    }
}

static void icon_star(f32 cx, f32 cy, f32 size) {
    f32 px[10], py[10], R = size * 0.5f, r = R * 0.47f;
    s32 i;

    star_points(cx + size * 0.05f, cy + size * 0.07f, R + size * 0.07f, r + size * 0.07f, px, py);   // the shadow
    for (i = 0; i < 10; i++) {
        s32 j = (i + 1) % 10;
        hud_quad(cx + size * 0.05f, cy + size * 0.07f, px[i], py[i], px[j], py[j], px[j], py[j], 0x00000070, 0x00000070,
                 0x00000070, 0x00000070);
    }
    star_points(cx, cy, R + size * 0.075f, r + size * 0.075f, px, py);                                // the outline
    for (i = 0; i < 10; i++) {
        s32 j = (i + 1) % 10;
        hud_quad(cx, cy, px[i], py[i], px[j], py[j], px[j], py[j], 0x3A1E00F0, 0x3A1E00F0, 0x3A1E00F0, 0x3A1E00F0);
    }
    star_points(cx, cy, R, r, px, py);
    for (i = 0; i < 10; i++) {
        s32 j = (i + 1) % 10;
        // the face's outward direction: square to its edge; lit from the top left
        f32 ex = px[j] - px[i], ey = py[j] - py[i], len = sqrtf(ex * ex + ey * ey);
        f32 nx = ey / len, ny = -ex / len, lit;
        u32 edge, apex;
        if (nx * (px[i] + px[j] - 2 * cx) + ny * (py[i] + py[j] - 2 * cy) < 0) {
            nx = -nx, ny = -ny;
        }
        lit = 0.5f + 0.5f * (-0.55f * nx - 0.83f * ny);
        edge = hud_mix(0xC86A00FF, 0xFFF28CFF, lit), apex = hud_mix(0xFFC830FF, 0xFFFCD8FF, lit);
        hud_quad(cx, cy, px[i], py[i], px[j], py[j], px[j], py[j], apex, edge, edge, edge);
    }
    disc_n(cx - R * 0.30f, cy - R * 0.36f, R * 0.16f, 24, 0xFFFFFFC0, 0xFFFFFF00);
}

/* The icons are recorded once (their ~150-200 vertices would cost ~1 ms a frame to build) about the point (0, 0) and
   replayed under a translation: the red-coin row is eight replays of two lists. Shapes fade by the prim colour, so a
   replay fades too. Inside a recording the translations come from a static pool (a frame's own memory is gone by the
   time the recording is replayed). */
enum { ICON_COIN, ICON_STAR, ICON_RED, ICON_SLOT, ICON_COUNT };
#define ICON_MTX 12                     // (a composite's translations: the coin, the star, the eight reds)
static Gfx sIconGfx[ICON_COUNT][130];      // (measured 2026-12-08: the coin 106 commands, 228 vertices)
static Vtx sIconVtx[ICON_COUNT][240];
static s8 sIconOk[ICON_COUNT];
static f32 sIconBox[ICON_COUNT][4];
static Mtx sIconMtx[2][ICON_MTX];
static Mtx *sIconPool;                  // recording: the translations come from here
static s32 sIconPoolN;

static void icon_shape(s32 kind) {
    switch (kind) {
        case ICON_COIN: icon_coin(0.0f, 0.0f, HUD_GLYPH * 0.74f); break;
        case ICON_STAR: icon_star(0.0f, 0.0f, HUD_GLYPH * 0.86f); break;
        case ICON_RED:  icon_coin_kind(0.0f, 0.0f, 10.0f, 1); break;
        default:        icon_coin_kind(0.0f, 0.0f, 10.0f, 2); break;
    }
}

static void icon_at(s32 kind, f32 cx, f32 cy) {
    Mtx *m;
    Mat4 f;

    if (!sIconOk[kind]) {
        // (recorded into the frame's list and copied out; then the frame's copy is dropped: it sits at (0, 0))
        Gfx *head = gDisplayListHead;
        s32 id = sBoxId;
        Vtx *recV = sRecV;
        s32 recN = sRecN, recMax = sRecMax, recOver = sRecOver;
        Gfx *recStart = sRecStart;
        f32 rx0 = sRx0, ry0 = sRy0, rx1 = sRx1, ry1 = sRy1;
        flush();
        sBoxId = 0;
        hud_rec_begin(sIconVtx[kind], ARRAY_COUNT(sIconVtx[kind]));
        icon_shape(kind);
        sIconOk[kind] = hud_rec_end(sIconGfx[kind], ARRAY_COUNT(sIconGfx[kind]));
        sIconBox[kind][0] = sRx0, sIconBox[kind][1] = sRy0, sIconBox[kind][2] = sRx1, sIconBox[kind][3] = sRy1;
        gDisplayListHead = head;
        sBoxId = id;
        sRecV = recV, sRecN = recN, sRecMax = recMax, sRecOver = recOver, sRecStart = recStart;
        sRx0 = rx0, sRy0 = ry0, sRx1 = rx1, sRy1 = ry1;
        sMode = 0;
        if (!sIconOk[kind]) {
            return;
        }
    }
    if (sIconPool != NULL) {
        if (sIconPoolN >= ICON_MTX) {
            return;
        }
        m = &sIconPool[sIconPoolN++];
    } else if ((m = alloc_display_list(sizeof(Mtx))) == NULL) {
        return;
    }
    mtxf_identity(f);
    f[3][0] = cx * 4.0f;
    f[3][1] = -cy * 4.0f;
    guMtxF2L(f, m);
    if (sIconPool != NULL) {
        osWritebackDCache(m, sizeof(Mtx));
    }
    flush();
    gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    gSPDisplayList(gDisplayListHead++, sIconGfx[kind]);
    gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
    sMode = 0;
    {   // its box, moved (into the element's and the recording's)
        f32 x0 = sIconBox[kind][0] + cx, y0 = sIconBox[kind][1] + cy, x1 = sIconBox[kind][2] + cx, y1 = sIconBox[kind][3] + cy;
        vert_box(x0, y0);
        vert_box(x1, y1);
    }
}

/* ------------------------------------------------------------------------------------ the map's icons */

/* The radar's and the pause map's blips, Mario's arrow, the markers (e64_map.c; 2026-12-09), made sharp:
   the N for north and the blips looked pixelated, as
   they were texture rectangles from a 64 x 16 atlas, which the plugins sample at 320 x 240 -- 4 x 4 blocks at
   1280 x 960. Now they are the counters' icons' language (a soft shadow, a dark outline, lit from the top left, a
   glint): vector shapes recorded once each at MI_REC times the radar's size about (0, 0) and replayed under a matrix
   that moves, scales (MI_REC: 1/16 px vertex precision) and turns them. A replay costs a matrix and three commands. */
#define MI_REC      4.0f
#define MI_GFX      164             // (measured 2026-12-09: 155 commands, 306 vertices for all nine; gE64MapIconUse)
#define MI_VTX      320
static Gfx sMiGfx[MI_GFX];
static Vtx sMiVtx[MI_VTX];
static s16 sMiAt[MI_COUNT];         // its list's first command in sMiGfx (-2: it did not fit)
static s32 sMiG, sMiV;
s32 gE64MapIconUse;                 // (tests) commands << 16 | vertices used; bit 31: one did not fit
static s8 sMiFailed;

static s32 sMiReady;

// a triangle with a colour per corner
static void tri3(f32 x0, f32 y0, f32 x1, f32 y1, f32 x2, f32 y2, u32 c0, u32 c1, u32 c2) {
    s32 v0;

    mode(1);
    v0 = room(3, 1);
    vert(x0, y0, 0, 0, c0);
    vert(x1, y1, 0, 0, c1);
    vert(x2, y2, 0, 0, c2);
    tri(v0, v0 + 1, v0 + 2);
}

// a fan from (cx, cy) round n points (a star-shaped polygon), centre colour -> rim colour
static void fan(f32 cx, f32 cy, const f32 *px, const f32 *py, s32 n, u32 centre, u32 rim) {
    s32 k, v0;

    mode(1);
    v0 = room(n + 1, n);
    vert(cx, cy, 0, 0, centre);
    for (k = 0; k < n; k++) {
        vert(px[k], py[k], 0, 0, rim);
    }
    for (k = 0; k < n; k++) {
        tri(v0, v0 + 1 + k, v0 + 1 + (k + 1) % n);
    }
}

// a rounded rectangle's outline as points (3 a corner), half sizes hw, hh, corner radius r, about (cx, cy)
static s32 rrect_points(f32 cx, f32 cy, f32 hw, f32 hh, f32 r, f32 *px, f32 *py) {
    s32 c, j, n = 0;

    for (c = 0; c < 4; c++) {
        f32 ox = (c == 0 || c == 3) ? hw - r : -(hw - r), oy = (c < 2) ? -(hh - r) : hh - r;
        for (j = 0; j < 3; j++) {
            s16 a = (s16) (s32) (c * 0x4000 + j * 0x2000);   // (from the right, counter-clockwise on screen)
            px[n] = cx + ox + r * coss(a);
            py[n] = cy + oy - r * sins(a);
            n++;
        }
    }
    return n;
}

static void mi_star(f32 s, s32 done) {
    f32 px[10], py[10], R = 3.5f * s, r = R * 0.47f, o = 0.62f * s;
    u32 dark = done ? 0x141A24F0 : 0x3A1E00F0;
    s32 i;

    star_points(0.32f * s, 0.46f * s, R + o, r + o, px, py);    // the soft shadow
    fan(0.32f * s, 0.46f * s, px, py, 10, 0x00000060, 0x00000060);
    star_points(0, 0, R + o, r + o, px, py);                    // the outline
    fan(0, 0, px, py, 10, dark, dark);
    star_points(0, 0, R, r, px, py);
    for (i = 0; i < 10; i++) {
        // (hk_star's facets: each lit by its outward normal, from the top left)
        s32 j = (i + 1) % 10;
        f32 ex = px[j] - px[i], ey = py[j] - py[i], len = sqrtf(ex * ex + ey * ey);
        f32 nx = ey / len, ny = -ex / len, lit;
        u32 edge, apex;
        if (nx * (px[i] + px[j]) + ny * (py[i] + py[j]) < 0) {
            nx = -nx, ny = -ny;
        }
        lit = 0.5f + 0.5f * (-0.55f * nx - 0.83f * ny);
        if (done) {
            edge = hud_mix(0x4E5662FF, 0xD8DEE6FF, lit), apex = hud_mix(0x9098A4FF, 0xF2F4F8FF, lit);
        } else {
            edge = hud_mix(0xC86A00FF, 0xFFF28CFF, lit), apex = hud_mix(0xFFC830FF, 0xFFFCD8FF, lit);
        }
        tri3(0, 0, px[i], py[i], px[j], py[j], apex, edge, edge);
    }
    if (!done) {
        disc_n(-R * 0.30f, -R * 0.36f, R * 0.17f, 8, 0xFFFFFFD0, 0xFFFFFF00);
    }
}

// hk_coin_kind's red coin, leaner (12-gons: 5 px across)
static void mi_red(f32 s) {
    const u32 *p = sCoinPal[1];
    f32 R = 2.0f * s, o = 0.5f * s, w = R * 0.30f, h = R * 0.98f;

    disc_n(0.3f * s, 0.42f * s, R + o, 12, 0x00000060, 0x00000040);
    disc_n(0, 0, R + o, 12, 0x2A0404F0, 0x2A0404F0);
    disc_n(0, 0, R, 12, p[0], p[1]);
    disc_n(-R * 0.10f, -R * 0.12f, R * 0.84f, 12, p[2], p[3]);
    disc_n(R * 0.06f, R * 0.06f, R * 0.68f, 12, p[4], p[5]);
    hud_rect(-w / 2, -h / 2, w / 2, h / 2, p[6], p[1]);
    disc_n(-R * 0.42f, -R * 0.42f, R * 0.22f, 8, 0xFFFFFFD0, 0xFFFFFF00);
}

// a car from above, its nose up: a dark outline, the body lit from the top left, the windscreen and the rear window
static void mi_car(f32 s) {
    f32 px[12], py[12], hw = 1.65f * s, hh = 2.7f * s, o = 0.55f * s;
    s32 n;

    n = rrect_points(0, 0, hw + o, hh + o, 1.0f * s + o, px, py);
    fan(0, 0, px, py, n, 0x0A1430F0, 0x0A1430F0);
    n = rrect_points(0, 0, hw, hh, 1.0f * s, px, py);
    fan(-0.4f * s, -0.6f * s, px, py, n, 0x8CC4FFFF, 0x2860D0FF);
    hud_quad(-hw * 0.78f, -hh * 0.42f, hw * 0.78f, -hh * 0.42f, hw * 0.70f, -hh * 0.10f, -hw * 0.70f, -hh * 0.10f,
             0xE4F2FFF0, 0xE4F2FFF0, 0x8CB8E8F0, 0x8CB8E8F0);
    hud_quad(-hw * 0.66f, hh * 0.52f, hw * 0.66f, hh * 0.52f, hw * 0.72f, hh * 0.72f, -hw * 0.72f, hh * 0.72f,
             0x6E9AD8F0, 0x6E9AD8F0, 0x14306CF0, 0x14306CF0);
}

// the marker: a magenta diamond with a dark outline and a white heart
static void mi_way(f32 s) {
    f32 px[4], py[4], W = 2.5f * s, H = 3.1f * s, o = 0.6f * s;

    px[0] = 0, py[0] = -H - o, px[1] = W + o * 0.8f, py[1] = 0, px[2] = 0, py[2] = H + o, px[3] = -W - o * 0.8f, py[3] = 0;
    fan(0.3f * s, 0.42f * s, px, py, 4, 0x00000060, 0x00000060);   // (the shadow: the outline's shape, moved)
    fan(0, 0, px, py, 4, 0x0A1430F0, 0x0A1430F0);
    px[0] = 0, py[0] = -H, px[1] = W, py[1] = 0, px[2] = 0, py[2] = H, px[3] = -W, py[3] = 0;
    tri3(0, 0, px[3], py[3], px[0], py[0], 0xFF70D8FF, 0xFFA8ECFF, 0xFFC8F4FF);
    tri3(0, 0, px[0], py[0], px[1], py[1], 0xF050C4FF, 0xFFC8F4FF, 0xE040B0FF);
    tri3(0, 0, px[1], py[1], px[2], py[2], 0xD83AAAFF, 0xC02890FF, 0x9C1874FF);
    tri3(0, 0, px[2], py[2], px[3], py[3], 0xE448B8FF, 0x9C1874FF, 0xE060C4FF);
    disc_n(0, 0, 0.85f * s, 10, 0xFFFFFFFF, 0xF4E8F4FF);
}

// Mario's arrow, pointing up: a dart, its left half lit, the right half in shade (a crease down the middle)
static const f32 sArrow[4][2] = { { 0.0f, -3.9f }, { 2.75f, 2.7f }, { 0.0f, 1.25f }, { -2.75f, 2.7f } };
static void mi_arrow(f32 s, s32 shadow) {
    f32 x[4], y[4], o = 0.68f;
    s32 k;

    // the outline: each point pushed out (the tip and the wings more: their angles are sharp)
    for (k = 0; k < 4; k++) {
        f32 g = k == 0 ? 1.9f : k == 2 ? 0.9f : 1.55f;
        f32 dx = sArrow[k][0], dy = sArrow[k][1] - 0.3f, l = sqrtf(dx * dx + dy * dy);
        x[k] = (sArrow[k][0] + dx / l * o * g) * s, y[k] = (sArrow[k][1] + dy / l * o * g) * s;
    }
    if (shadow) {
        tri3(x[0], y[0], x[1], y[1], x[2], y[2], 0x00000060, 0x00000060, 0x00000060);
        tri3(x[0], y[0], x[2], y[2], x[3], y[3], 0x00000060, 0x00000060, 0x00000060);
        return;
    }
    tri3(x[0], y[0], x[1], y[1], x[2], y[2], 0x0A1430F0, 0x0A1430F0, 0x0A1430F0);
    tri3(x[0], y[0], x[2], y[2], x[3], y[3], 0x0A1430F0, 0x0A1430F0, 0x0A1430F0);
    for (k = 0; k < 4; k++) {
        x[k] = sArrow[k][0] * s, y[k] = sArrow[k][1] * s;
    }
    tri3(x[0], y[0], x[2], y[2], x[3], y[3], 0xFFFFFFFF, 0xF2F4FAFF, 0xFFFFFFFF);    // lit
    tri3(x[0], y[0], x[1], y[1], x[2], y[2], 0xC4CCDCFF, 0x98A2B8FF, 0xB4BCCCFF);    // in shade
}

// a chevron pointing up (the star is above; turned: below): white, a dark outline
static void mi_chevron(f32 s) {
    f32 ax = -1.9f * s, ay = 0.95f * s, bx = 0, by = -0.95f * s, cx = 1.9f * s;

    hud_line(ax, ay, bx, by - 0.2f * s, 2.1f * s, 0x0A1430F0, 0x0A1430F0);
    hud_line(bx, by - 0.2f * s, cx, ay, 2.1f * s, 0x0A1430F0, 0x0A1430F0);
    hud_line(ax, ay, bx, by, 0.95f * s, 0xFFFFFFFF, 0xFFFFFFFF);
    hud_line(bx, by, cx, ay, 0.95f * s, 0xFFFFFFFF, 0xFFFFFFFF);
}

// the pointer past a star beyond the range: a gold wedge pointing up
static void mi_pointer(f32 s) {
    tri3(0, -1.75f * s, 2.35f * s, 1.45f * s, -2.35f * s, 1.45f * s, 0x3A1E00F0, 0x3A1E00F0, 0x3A1E00F0);
    tri3(0, -1.0f * s, 1.45f * s, 1.0f * s, -1.45f * s, 1.0f * s, 0xFFF4A0FF, 0xE08A10FF, 0xFFD040FF);
}

static void mi_shape(s32 id) {
    switch (id) {
        case MI_STAR:      mi_star(MI_REC, FALSE); break;
        case MI_STAR_DONE: mi_star(MI_REC * 0.82f, TRUE); break;
        case MI_RED:       mi_red(MI_REC); break;
        case MI_CAR:       mi_car(MI_REC); break;
        case MI_WAY:       mi_way(MI_REC); break;
        case MI_ARROW:     mi_arrow(MI_REC, FALSE); break;
        case MI_ARROW_SHADOW: mi_arrow(MI_REC, TRUE); break;
        case MI_CHEVRON:   mi_chevron(MI_REC); break;
        default:           mi_pointer(MI_REC); break;
    }
}

// record one (into the frame's list, copied out; the frame's copy is dropped again: it sits at (0, 0))
static void mi_record(s32 id) {
    Gfx *head = gDisplayListHead;
    s32 box = sBoxId, ok;

    flush();
    sBoxId = 0;
    hud_rec_begin(sMiVtx + sMiV, MI_VTX - sMiV);
    mi_shape(id);
    sRecNoBox = TRUE;
    ok = hud_rec_end(sMiGfx + sMiG, MI_GFX - sMiG);
    sRecNoBox = FALSE;
    gDisplayListHead = head;
    sBoxId = box;
    sMode = 0;
    if (ok) {
        sMiAt[id] = sMiG;
        sMiG += sRecLen + 1;
        sMiV += sRecN;
    } else {
        sMiAt[id] = -2;
        sMiFailed = TRUE;
    }
    gE64MapIconUse = (sMiFailed ? 0x80000000 : 0) | (sMiG << 16) | sMiV;
}

void hud_map_icon(s32 id, f32 x, f32 y, f32 k, f32 ux, f32 uy) {
    Mtx *m;
    Mat4 f;
    f32 s = k * (1.0f / MI_REC);

    if (id < 0 || id >= MI_COUNT) {
        return;
    }
    if (!sMiReady) {
        // (all of them at the first use: the pools' use is known from the first frame on)
        s32 i;
        for (i = 0; i < MI_COUNT; i++) {
            mi_record(i);
        }
        sMiReady = TRUE;
    }
    if (sMiAt[id] < 0 || (m = alloc_display_list(sizeof(Mtx))) == NULL) {
        return;
    }
    // vertices are at (4 x, 4 (240 - y)): turn and scale about the recorded centre (0, 960), then move to (x, y);
    // the icon's up (0, -1 on screen) goes to (ux, uy)
    mtxf_identity(f);
    f[0][0] = -uy * s, f[0][1] = -ux * s;
    f[1][0] = ux * s, f[1][1] = -uy * s;
    f[3][0] = x * 4.0f - 960.0f * f[1][0];
    f[3][1] = 960.0f - y * 4.0f - 960.0f * f[1][1];
    guMtxF2L(f, m);
    flush();
    gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
    gSPDisplayList(gDisplayListHead++, sMiGfx + sMiAt[id]);
    gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
    sMode = 0;
}

/* the lives' heads (2026-12-08), sharp, as in the Shoggoth World hack's HUD:
   one glossy 63 x 63 RGBA32 picture per character in 2 x 2 tiles (base/tools/hud_icons/build_heads.py: Mario's
   is the Shoggoth World hack's head, Dario's, Trump's and Elon's painted in its style), in the ROM only (segment
   e64icons, e64_chardata_hudheads.c). Only the current character's 16 KB are in RAM, DMA'd when he changes; drawn as
   filtered triangles at the screen's full resolution (hud_picture_tiles: a texture rectangle is sampled at 320x240).
   In the compact HUD at Shoggoth's head's size: its 64-texel head drawn 10 px square at the cell's top + 1, i.e. the
   ink 9.7 px tall, 1.16 px under the cell's top, 0.31 px right of the pen; no shadow (Shoggoth's has none). */
#include "model/hud_heads.inc.c"
DECLARE_SEGMENT(e64icons)
void dma_read(u8 *dest, u8 *srcStart, u8 *srcEnd); // (memory.c)
#define HEADS_VMA 0x0B000000        // (the e64icons segment's link address)
#define HEAD_INK_H (HUD_GLYPH * 62.0f / 64.0f * 10.0f / 12.0f)   // Shoggoth's head: 62 of 64 texels at 10 px
static ALIGNED16 u32 sHeadBuf[4 * 32 * 32];
static s32 sHeadLoaded = -1;

// who plays (E64CharId; Mario while another character's lists are still loading, as e64_char_icon says)
static s32 head_id(void) {
    s32 c = gE64Char.current;
    return (c > 0 && c < HEAD_COUNT && gE64Char.loaded == c) ? c : 0;
}

static void head_load(s32 id) {
    if (sHeadLoaded != id) {
        u32 off = (u32) e64HudHeads[id] - HEADS_VMA;
        dma_read((u8 *) sHeadBuf, _e64iconsSegmentRomStart + off, _e64iconsSegmentRomStart + off + sizeof(sHeadBuf));
        sHeadLoaded = id;
    }
}

// the head in the cell at (pen, row top): its ink's left 0.31 px right of the pen, its top 1.16 px under the row's
static void icon_head(s32 id, f32 pen, f32 y) {
    const s16 *ink = sHeadInk[id];
    f32 k = HEAD_INK_H / (ink[3] - ink[1]), cx = pen + 0.31f + 0.5f * (ink[2] - ink[0]) * k;
    f32 w = (ink[2] - ink[0]) * k;

    if (w > HUD_GLYPH * 0.9f) {     // (a wide head: no wider than the cell's box)
        k *= HUD_GLYPH * 0.9f / w;
        w = HUD_GLYPH * 0.9f;
        cx = pen + 0.31f + 0.5f * w;
    }
    head_load(id);
    hud_picture_tiles(sHeadBuf, 2, 2, cx - 0.5f * (ink[0] + ink[2]) * k,
                      y + 1.16f + 0.5f * HEAD_INK_H - 0.5f * (ink[1] + ink[3]) * k, k, 0, ink);
}

/* the TITLE run's style (hudkit.c sTitleStyle) and widths (hk_title_width): an icon takes 0.95 of the cell, a
   character its advance and the track */
const struct HudStyle gHudTitle = { 0xFFFFFFFF, 0xE8ECF8FF, 0x0A1430F0, 0x00000060, 0.8f, 1.0f, 0.3f, 0 };

f32 hud_title_width(const char *s, f32 cell) {
    f32 size = cell * 0.70f, w = 0;
    char one[2];

    one[1] = '\0';
    for (; *s != '\0'; s++) {
        one[0] = *s;
        w += hud_text_width(E64F_NUM, size, one, 0) + gHudTitle.track;
    }
    return w;
}

// the characters of a run in TITLE from pen, the cell's top at y -> the pen after them
f32 hud_title_text(const char *s, f32 pen, f32 y, f32 cell, const struct HudStyle *st) {
    f32 size = cell * 0.70f;
    char one[2];

    if (st == NULL) {
        st = &gHudTitle;
    }
    one[1] = '\0';
    for (; *s != '\0'; s++) {
        one[0] = *s;
        pen += hud_text(E64F_NUM, pen, y + (cell - size) / 2 - 0.5f, size, HUD_LEFT, one, st) + st->track;
    }
    return pen;
}

enum { E_LIVES, E_COINS, E_STARS, E_REDS, E_COUNT };
static const s16 sBoxOf[E_COUNT] = { HB_LIVES, HB_COINS, HB_STARS, HB_REDS };

// an icon, a small x and the count, its cell's top at y; `right`: x is where it ends
static void counter(s32 kind, s32 n, f32 x, f32 y, s32 right) {
    char buf[12];
    f32 w;

    buf[0] = 'x';
    hud_itoa(buf + 1, MAX(n, 0));
    w = HUD_GLYPH * 0.95f + hud_title_width(buf, HUD_GLYPH);
    if (right) {
        x -= w;
    }
    if (kind == ICON_COIN) {
        icon_at(ICON_COIN, x + HUD_GLYPH * 0.45f, y + HUD_GLYPH * 0.5f);
    } else if (kind == ICON_STAR) {
        icon_at(ICON_STAR, x + HUD_GLYPH * 0.45f, y + HUD_GLYPH * 0.53f);
    } else {
        icon_head(head_id(), x, y);
    }
    hud_title_text(buf, x + HUD_GLYPH * 0.95f, y, HUD_GLYPH, NULL);
}

/* the red coins found (the hidden red-coin star counts them): -1 when the level has none. SM64's star starts its count
   at 8 - the red coins in the level (it shows itself at 8): a level with fewer has fewer slots in the row. */
static struct Object *sRedStar;
static s32 sRedBase;            // the count when the star was found (no coin taken yet): 8 - the level's red coins

static s32 red_coins(void) {
    const BehaviorScript *bhv = segmented_to_virtual(bhvHiddenRedCoinStar);
    s32 i;

    if (sRedStar == NULL || !(sRedStar->activeFlags & ACTIVE_FLAG_ACTIVE) || sRedStar->behavior != bhv) {
        sRedStar = NULL;
        if ((gGlobalTimer & 15) == 0) {         // (looked for twice a second)
            for (i = 0; i < OBJECT_POOL_CAPACITY; i++) {
                if ((gObjectPool[i].activeFlags & ACTIVE_FLAG_ACTIVE) && gObjectPool[i].behavior == bhv) {
                    sRedStar = &gObjectPool[i];
                    sRedBase = CLAMP(sRedStar->oHiddenStarTriggerCounter, 0, 7);
                    break;
                }
            }
        }
    }
    return sRedStar == NULL ? -1 : sRedStar->oHiddenStarTriggerCounter;
}

static void red_row(s32 reds) {
    s32 i;

    for (i = 0; i < 8 - sRedBase; i++) {
        icon_at(i < reds ? ICON_RED : ICON_SLOT, HUD_MARGIN_X + 5.0f + i * 10.5f, HUD_ROW_3 + 5.5f);
    }
}

/* the fades (hud_compact.c): a counter that changed shows for 3 s, standing still 1.5 s (or the pause) brings all */
static s16 sShown[E_COUNT], sLast[E_COUNT], sAlpha[E_COUNT];
static s16 sIdle;
static s8 sPrimed;
static f32 sLastPos[3];
s32 gE64HudAll;                 // (e64_weapons.c, tests) everything is shown: standing still a while, or the pause
s32 gE64HudForce;               // (tests, the sheets) 1: always all shown, 2: always hidden

static s32 moving(void) {
    struct MarioState *m = gMarioState;
    u32 group;
    f32 dx, dy, dz;
    s32 vehicle;

    if (m == NULL || m->marioObj == NULL) {
        return FALSE;
    }
    group = m->action & ACT_GROUP_MASK;
    dx = m->pos[0] - sLastPos[0], dy = m->pos[1] - sLastPos[1], dz = m->pos[2] - sLastPos[2];
    vec3f_copy(sLastPos, m->pos);
    vehicle = m->action == ACT_E64_DRIVE;
    if (vehicle) {
        // (in the car or the plane: Mario sits; what moves is the vehicle under him)
        return dx * dx + dy * dy + dz * dz > 1.0f;
    }
    if (group == ACT_GROUP_STATIONARY && m->forwardVel < 2.0f && m->forwardVel > -2.0f) {
        return FALSE;
    }
    return group != ACT_GROUP_CUTSCENE;
}

/* the steady look (every counter fully shown or gone) is recorded when what it shows changes, into the list the last
   frame did not use (the RSP may still be reading that one), else replayed; while a counter fades it is drawn live
   (a text's shadow fades by its vertices) */
static Gfx sCountGfx[2][480];      // (measured: 346 commands with 999 coins, + the red row's 8 replays)
static Vtx sCountVtx[2][136];      // (112 used)
static s32 sCountKey[2][3] = { { -1, -1, -1 }, { -1, -1, -1 } }, sCountCur;
static struct E64HudBox sCountBox[2][E_COUNT];
static s32 sCountBoxN[2];

static void draw_counters(const s32 *values, s32 steady) {
    s32 i;

    for (i = 0; i < E_COUNT; i++) {
        if (sAlpha[i] <= 0) {
            continue;
        }
        if (!steady) {
            hud_xform(0, 0, 1.0f, sAlpha[i] / 255.0f);
        }
        hud_box_begin(sBoxOf[i]);
        switch (i) {
            case E_LIVES: counter(-1, values[i], HUD_MARGIN_X, HUD_ROW_1, FALSE); break;
            case E_COINS: counter(ICON_COIN, values[i], HUD_MARGIN_X, HUD_ROW_2, FALSE); break;
            case E_STARS: counter(ICON_STAR, values[i], SCREEN_WIDTH - HUD_MARGIN_X, HUD_ROW_1, TRUE); break;
            default:      red_row(values[i]); break;
        }
        hud_box_end();
    }
    if (!steady) {
        hud_xform(0, 0, 1.0f, 1.0f);
    }
}

s32 e64_hud_counters(s32 flags) {
    u32 t0 = osGetCount();
    s32 values[E_COUNT], want[E_COUNT], all, i, steady, key[3];

    box_frame();
    values[E_LIVES] = gHudDisplay.lives;
    values[E_COINS] = gHudDisplay.coins;
    values[E_STARS] = gHudDisplay.stars;
    values[E_REDS] = red_coins();
    values[E_REDS] = values[E_REDS] < 0 ? -1 : values[E_REDS] - sRedBase;    // (found in this level)
    if (!sPrimed) {
        for (i = 0; i < E_COUNT; i++) {
            sLast[i] = values[i];
        }
        if (gMarioState != NULL) {
            vec3f_copy(sLastPos, gMarioState->pos);
        }
        sPrimed = TRUE;
    }
    for (i = 0; i < E_COUNT; i++) {
        if (values[i] != sLast[i]) {
            sLast[i] = values[i];
            sShown[i] = HUD_CHANGE_FRAMES;
        } else if (sShown[i] > 0) {
            sShown[i]--;
        }
    }
    if (gHudFlash) {
        sShown[E_STARS] = HUD_CHANGE_FRAMES;            // (a star door's "not enough stars")
    }
    sIdle = moving() ? 0 : (sIdle < HUD_IDLE_FRAMES ? sIdle + 1 : HUD_IDLE_FRAMES);
    all = sIdle >= HUD_IDLE_FRAMES || gMenuMode != MENU_MODE_NONE;
    if (gE64HudForce) {
        all = gE64HudForce == 1;
    }
    gE64HudAll = all;
    want[E_LIVES] = (flags & HUD_DISPLAY_FLAG_LIVES) && (all || sShown[E_LIVES] > 0);
    want[E_COINS] = (flags & HUD_DISPLAY_FLAG_COIN_COUNT) && (all || sShown[E_COINS] > 0);
    want[E_STARS] = (flags & HUD_DISPLAY_FLAG_STAR_COUNT) && (all || sShown[E_STARS] > 0);
    want[E_REDS] = (flags & HUD_DISPLAY_FLAG_COIN_COUNT) && values[E_REDS] > 0 && values[E_REDS] < 8 - sRedBase
                   && gMenuMode == MENU_MODE_NONE
                   && (all || sShown[E_REDS] > 0 || sShown[E_COINS] > 0);
    if (gE64HudForce == 2) {
        want[E_LIVES] = want[E_COINS] = want[E_STARS] = want[E_REDS] = FALSE;
    }
    steady = TRUE;
    for (i = 0; i < E_COUNT; i++) {
        s32 target = want[i] ? 255 : 0;
        if (sAlpha[i] < target) {
            sAlpha[i] = MIN(target, sAlpha[i] + 255 / HUD_FADE);
        } else if (sAlpha[i] > target) {
            sAlpha[i] = MAX(target, sAlpha[i] - 255 / HUD_FADE);
        }
        if (sAlpha[i] != 0 && sAlpha[i] != 255) {
            steady = FALSE;
        }
    }
    if (gHudFlash == 1 && (gGlobalTimer & 8)) {
        sAlpha[E_STARS] = 0;                            // (the stars blink)
    }
    if (sAlpha[E_LIVES] + sAlpha[E_COINS] + sAlpha[E_STARS] + sAlpha[E_REDS] == 0) {
        gE64HudCountTicks = osGetCount() - t0;
        return TRUE;
    }
    hud_begin();
    if (!steady) {
        draw_counters(values, FALSE);
    } else {
        key[0] = (sAlpha[E_LIVES] != 0) | (sAlpha[E_COINS] != 0) << 1 | (sAlpha[E_STARS] != 0) << 2
                 | (sAlpha[E_REDS] != 0) << 3 | head_id() << 4 | (values[E_REDS] & 0xF) << 8 | (values[E_LIVES] & 0xFF) << 12
                 | (sRedBase & 7) << 20;
        key[1] = values[E_COINS];
        key[2] = values[E_STARS];
        if (key[0] == sCountKey[sCountCur][0] && key[1] == sCountKey[sCountCur][1] && key[2] == sCountKey[sCountCur][2]) {
            hud_rec_play(sCountGfx[sCountCur]);
            for (i = 0; i < sCountBoxN[sCountCur]; i++) {
                const struct E64HudBox *e = &sCountBox[sCountCur][i];
                hud_box_add(e->id, e->x0, e->y0, e->x1, e->y1);
            }
        } else {
            s32 b = sCountCur ^ 1, n0 = gE64HudBoxes[0].frame == gGlobalTimer ? gE64HudBoxes[0].count : 0;
            hud_rec_begin(sCountVtx[b], ARRAY_COUNT(sCountVtx[b]));
            sIconPool = sIconMtx[b], sIconPoolN = 0;
            draw_counters(values, TRUE);
            sIconPool = NULL;
            // (the boxes the counters just added, kept for the replays)
            sCountBoxN[b] = 0;
            for (i = n0; i < gE64HudBoxes[0].count && sCountBoxN[b] < E_COUNT; i++) {
                sCountBox[b][sCountBoxN[b]++] = gE64HudBoxes[0].b[i];
            }
            if (hud_rec_end(sCountGfx[b], ARRAY_COUNT(sCountGfx[b]))) {
                sCountKey[b][0] = key[0], sCountKey[b][1] = key[1], sCountKey[b][2] = key[2];
                sCountCur = b;
            } else {
                sCountKey[b][0] = -1;
            }
        }
    }
    hud_end();
    gE64HudCountTicks = osGetCount() - t0;
    return TRUE;
}

/* a new level: the counters start hidden, the red-coin star is looked for again */
void e64_hud_counters_reset(void) {
    s32 i;

    for (i = 0; i < E_COUNT; i++) {
        sShown[i] = 0;
        sAlpha[i] = 0;
    }
    sIdle = 0;
    sPrimed = FALSE;
    sRedStar = NULL;
}

/* ------------------------------------------------------------------------------------ the power meter */

/* The power meter (hud.c render_dl_power_meter; 2026-12-08), the meter that pops up in the middle,
   drawn as the Shoggoth World hack's meter (hudkit.c hk_power_meter there) -- a gold bezel lit
   from the top left with a notch at every wedge, eight wedges meeting in the middle like the stock meter's, lit from
   the centre out in the stock colours (blue at 7-8, green 5-6, yellow 3-4, red 1-2), the spent ones the same hue,
   dark; thin seams, a sheen, a small gold pin, POWER over it, a red pulse round it at 1-2. No heart (taken out
   there too). SM64's own pop-in, drop and slide (hud.c) move it.
   Cost: its ~420 vertices would take ~2 ms a frame to build, so it is three recorded lists, replayed under a
   translation to wherever hud.c has it: the back (shadow, outline, bezel, notches) and the front (seams, sheen, pin,
   label) once, the pie whenever the wedges change (ping-pong: the RSP may still read the other). Only the pulse is
   built live (at 1-2 wedges). */
#define PW_R        15.0f       // the pie's radius
#define PW_REF_X    160.0f      // where the lists are recorded (replayed moved from here)
#define PW_REF_Y    120.0f

static Gfx sPwBackG[184], sPwFrontG[208], sPwPieG[2][104];
static Vtx sPwBackV[224], sPwFrontV[128], sPwPieV[2][96];
static s8 sPwBackOk, sPwFrontOk;
static s32 sPwKey[2] = { -1, -1 }, sPwCur;

// a translation of everything after it by (dx, dy) pixels (a matrix: replayed lists move too); (0, 0): none
static void hud_shift(f32 dx, f32 dy) {
    flush();
    if (sPushed) {
        gSPPopMatrix(gDisplayListHead++, G_MTX_MODELVIEW);
        sPushed = FALSE;
    }
    sXs = 1.0f;
    if (dx != 0.0f || dy != 0.0f) {
        Mtx *m = alloc_display_list(sizeof(Mtx));
        if (m != NULL) {
            Mat4 f;
            mtxf_identity(f);
            f[3][0] = dx * 4.0f;
            f[3][1] = -dy * 4.0f;
            guMtxF2L(f, m);
            gSPMatrix(gDisplayListHead++, VIRTUAL_TO_PHYSICAL(m), G_MTX_MODELVIEW | G_MTX_MUL | G_MTX_PUSH);
            sPushed = TRUE;
        }
    }
}

// a disc of n segments (hud_disc picks its own)
static void disc_n(f32 cx, f32 cy, f32 r, s32 n, u32 centre, u32 rim) {
    s32 k0, k, m, v0;

    mode(1);
    for (k0 = 0; k0 < n; k0 += 24) {
        m = MIN(24, n - k0);
        v0 = room(m + 2, m);
        vert(cx, cy, 0, 0, centre);
        for (k = 0; k <= m; k++) {
            s16 a = (s16) ((k0 + k) * 0x10000 / n);
            vert(cx + coss(a) * r, cy - sins(a) * r, 0, 0, rim);
        }
        for (k = 0; k < m; k++) {
            tri(v0, v0 + 1 + k, v0 + 2 + k);
        }
    }
}

// a pie slice from angle a0 to a1 (SM64 angles), lit from the centre (cIn) out to the rim (cOut)
static void pie(f32 cx, f32 cy, f32 r, s32 a0, s32 a1, s32 segs, u32 cIn, u32 cOut) {
    s32 k0, k, m, v0;

    mode(1);
    for (k0 = 0; k0 < segs; k0 += 24) {
        m = MIN(24, segs - k0);
        v0 = room(m + 2, m);
        vert(cx, cy, 0, 0, cIn);
        for (k = 0; k <= m; k++) {
            s16 a = (s16) (a0 + (a1 - a0) * (k0 + k) / segs);
            vert(cx + coss(a) * r, cy - sins(a) * r, 0, 0, cOut);
        }
        for (k = 0; k < m; k++) {
            tri(v0, v0 + 1 + k, v0 + 2 + k);
        }
    }
}

static void pw_back(f32 cx, f32 cy) {
    const f32 r = PW_R;
    s32 i;

    disc_n(cx + 1.0f, cy + 1.6f, r + 6.5f, 24, 0x00000070, 0x00000000);              // the shadow
    hud_disc(cx, cy, r + 5.6f, r + 5.6f, 0x2A1404F0, 0x2A1404F0);                     // the outline
    hud_arc(cx, cy, r + 0.6f, r + 4.8f, 0x6000, 0xE000, 16, 0xFFF4B8FF, 0xA86418FF); // the gold bezel, lit from
    hud_arc(cx, cy, r + 0.6f, r + 4.8f, 0x6000, -0x2000, 16, 0xFFF4B8FF, 0xA86418FF); // the top left
    hud_arc_rad(cx, cy, r + 3.9f, r + 4.8f, 0x4800, 0x7800, 8, 0xFFFFFF00, 0xFFFFFFC0); // (its rim catching the light)
    for (i = 0; i < 8; i++) {                                                         // (a notch at each wedge)
        s16 a = (s16) (0x4000 - i * 0x2000);
        hud_line(cx + coss(a) * (r + 1.2f), cy - sins(a) * (r + 1.2f), cx + coss(a) * (r + 4.2f),
                 cy - sins(a) * (r + 4.2f), 0.7f, 0x5A3008B0, 0x5A3008B0);
    }
    disc_n(cx, cy, r + 0.7f, 24, 0x1A0C02FF, 0x1A0C02FF);                             // (the bezel's inner edge)
}

static void pw_pie(f32 cx, f32 cy, s32 wedges) {
    static const u32 sLit[4][2] = { { 0xC02018FF, 0xFF7058FF }, { 0xD09A00FF, 0xFFF078FF },
                                    { 0x14A034FF, 0x78FF88FF }, { 0x1858D8FF, 0x78D0FFFF } };
    static const u32 sDim[4][2] = { { 0x2A0808FF, 0x4A1410FF }, { 0x2E2404FF, 0x4A3C0CFF },
                                    { 0x06240EFF, 0x0E4020FF }, { 0x061636FF, 0x0E2C60FF } };
    s32 tier = wedges >= 7 ? 3 : wedges >= 5 ? 2 : wedges >= 3 ? 1 : 0;
    s32 split = 0x4000 - wedges * 0x2000;          // (the wedges fill clockwise from the top)

    if (wedges > 0) {
        pie(cx, cy, PW_R, 0x4000, split, 4 * wedges, sLit[tier][0], sLit[tier][1]);
        hud_arc_rad(cx, cy, PW_R - 2.0f, PW_R, 0x4000, split, 2 * wedges, 0xFFFFFF00, 0xFFFFFF48);   // (a bright rim)
    }
    if (wedges < 8) {
        pie(cx, cy, PW_R, split, 0x4000 - 0x10000, 4 * (8 - wedges), sDim[tier][0], sDim[tier][1]);
    }
}

static void pw_front(f32 cx, f32 cy) {
    static const struct HudStyle sLabel = { 0xFFFFFFFF, 0xFFE8B0FF, 0x301808F0, 0x00000070, 0.6f, 0.8f, 0.8f, 0 };
    const f32 r = PW_R;
    s32 i;

    for (i = 0; i < 8; i++) {                                                         // the seams
        s16 a = (s16) (0x4000 - i * 0x2000);
        hud_line(cx, cy, cx + coss(a) * r, cy - sins(a) * r, 0.8f, 0x10080290, 0x10080290);
    }
    hud_disc(cx - r * 0.28f, cy - r * 0.40f, r * 0.66f, r * 0.66f, 0xFFFFFF38, 0xFFFFFF00);   // the sheen
    disc_n(cx, cy, 2.6f, 12, 0x2A1404F0, 0x2A1404F0);                                     // the pin
    disc_n(cx - 0.3f, cy - 0.3f, 1.9f, 12, 0xFFF4C0FF, 0xC88A30FF);
    hud_text(E64F_UI, cx, cy - r - 14.0f, 6.5f, HUD_CENTER, "POWER", &sLabel);
}

/* the meter centred on (cx, cy) (screen pixels, y down), `wedges` 0..8 of health */
void e64_hud_power(f32 cx, f32 cy, s32 wedges) {
    u32 t0 = osGetCount();
    f32 dx = cx - PW_REF_X, dy = cy - PW_REF_Y, reach = PW_R + 6.5f;
    s32 b;

    wedges = CLAMP(wedges, 0, 8);
    hud_begin();
    if (wedges <= 2) {                                          // (low: a red pulse round it, built live)
        f32 k = 0.5f + 0.5f * sins((s16) (gGlobalTimer * 0x0C00));
        hud_arc_rad(cx, cy, PW_R + 5.0f, PW_R + 9.0f + 2.0f * k, 0, 0x10000, 32, 0xFF3020A0, 0xFF302000);
        reach = PW_R + 11.0f;
    }
    hud_shift(dx, dy);
    if (sPwBackOk) {
        hud_rec_play(sPwBackG);
    } else {
        hud_rec_begin(sPwBackV, ARRAY_COUNT(sPwBackV));
        pw_back(PW_REF_X, PW_REF_Y);
        sPwBackOk = hud_rec_end(sPwBackG, ARRAY_COUNT(sPwBackG));
    }
    if (sPwKey[sPwCur] == wedges) {
        hud_rec_play(sPwPieG[sPwCur]);
    } else {
        b = sPwCur ^ 1;
        hud_rec_begin(sPwPieV[b], ARRAY_COUNT(sPwPieV[b]));
        pw_pie(PW_REF_X, PW_REF_Y, wedges);
        if (hud_rec_end(sPwPieG[b], ARRAY_COUNT(sPwPieG[b]))) {
            sPwKey[b] = wedges;
            sPwCur = b;
        }
    }
    if (sPwFrontOk) {
        hud_rec_play(sPwFrontG);
    } else {
        hud_rec_begin(sPwFrontV, ARRAY_COUNT(sPwFrontV));
        pw_front(PW_REF_X, PW_REF_Y);
        sPwFrontOk = hud_rec_end(sPwFrontG, ARRAY_COUNT(sPwFrontG));
    }
    hud_shift(0.0f, 0.0f);
    hud_end();
    // its box (tests/base/test_hud.py): the bezel's outline (the pulse's glow at 1-2) and POWER over it; how far down
    // the top centre it reaches (the plane's compass makes way, e64_plane.c)
    hud_box_add(HB_POWER, cx - reach, cy - PW_R - 15.0f, cx + reach, cy + reach + 1.0f);
    gE64PowerMeterBottom = cy + reach + 1.0f > 0.0f ? (s32) (cy + reach + 1.0f) : 0;
    gE64HudPowerTicks = osGetCount() - t0;
}
