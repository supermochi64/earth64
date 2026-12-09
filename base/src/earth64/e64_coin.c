/**
 * The coins' 3D turn (2026-12-08, normal and red coins alike):
 * the Shoggoth World hack's coins, which play Kaze Emanuar's 16 pre-rendered frames of a turning coin from
 * Peach's Fury (64 x 64 IA8, base/tools/coins/build_coins.py), all 16 in order and unmirrored -- face, edge, back --
 * one a frame, tinted by the primitive colour (yellow, red, blue) with a little light from above in the shade.
 *
 * RAM: the 16 frames are 64 KB, so they stay in the ROM (segment e64icons, e64_chardata_coins.c) and every coin shows
 * the same frame, which is DMA'd into a ring of three 4 KB buffers: the frame drawn now, the one the RDP may still be
 * drawing from the last frame, and the next one, fetched in the background while this frame is built (PI DMA of 4 KB
 * takes ~0.8 ms; nobody waits for it unless the coins come back after a while out of sight).
 *
 * actors/coin/geo.inc.c (base patch): every coin geo layout (yellow, red, blue, with and without a shadow) is one
 * GEO_ASM(colour, geo_e64_coin) instead of the stock switch over 4 two-sided frames.
 */
#include <ultra64.h>

#include "sm64.h"
#include "segment_symbols.h"
#include "types.h"
#include "macros.h"
#include "engine/graph_node.h"
#include "game/game_init.h"
#include "game/memory.h"
#include "game/rendering_graph_node.h"

DECLARE_SEGMENT(e64icons)
extern const u8 e64CoinFrames[16][64 * 64];      // (e64_chardata_coins.c: in ROM only)
#define COIN_VMA 0x0B000000                      // (the e64icons segment's link address)
#define COIN_BUFS 3

static ALIGNED16 u8 sCoinBuf[COIN_BUFS][64 * 64];
static s8 sCoinHas[COIN_BUFS] = { -1, -1, -1 };  // the frame in each buffer (-1 none)
static s8 sCoinCur = 0, sCoinPrev = -1;          // the buffer drawn this frame, last frame's
static s8 sCoinFetch = -1;                       // the buffer a DMA is filling (-1 none)
static u32 sCoinTimer = 0xFFFFFFFF;              // gGlobalTimer of the frame sCoinCur is for
static OSIoMesg sCoinIo;
static OSMesgQueue sCoinQ;
static OSMesg sCoinMsg;
static s8 sCoinInit;
s8 gE64CoinForce = -1;                           // (tests: every coin shows this frame, -1 the turn)

// the frame's quad: the old sizes (yellow 64, red 70, blue 100 across) scaled by 64/58, the coin's share of its frame
static const Vtx sCoinVtx[3][4] = {
    { {{{ -35,  0, 0 }, 0, { -16, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}}, {{{ 35,  0, 0 }, 0, { 2032, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}},
      {{{  35, 70, 0 }, 0, { 2032, -16 }, { 0x30, 0x30, 0x30, 0xFF }}}, {{{ -35, 70, 0 }, 0, { -16, -16 }, { 0x30, 0x30, 0x30, 0xFF }}} },
    { {{{ -38,  0, 0 }, 0, { -16, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}}, {{{ 38,  0, 0 }, 0, { 2032, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}},
      {{{  38, 77, 0 }, 0, { 2032, -16 }, { 0x30, 0x30, 0x30, 0xFF }}}, {{{ -38, 77, 0 }, 0, { -16, -16 }, { 0x30, 0x30, 0x30, 0xFF }}} },
    { {{{ -55,   0, 0 }, 0, { -16, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}}, {{{ 55,   0, 0 }, 0, { 2032, 2032 }, { 0x00, 0x00, 0x00, 0xFF }}},
      {{{  55, 110, 0 }, 0, { 2032, -16 }, { 0x30, 0x30, 0x30, 0xFF }}}, {{{ -55, 110, 0 }, 0, { -16, -16 }, { 0x30, 0x30, 0x30, 0xFF }}} },
};

/* The draw (2026-12-08: a rich gold and a strong red, not pastel): the
 * frames are bright grey metal, so Shoggoth's tint (TEXEL0 x PRIM + a grey SHADE) leaves them pastel. Instead the
 * texel (its intensity squared at build time: base/tools/coins/build_coins.py) maps onto the colour's ramp, ENV (deep
 * shadow) -> PRIM (lit metal): rich gold, strong red, the dark parts dark. Alpha is the texel's. The same equation in
 * both cycles, as Shoggoth's (no cycle type or render mode of its own). Traps, both seen on the coins sheet: a 2-cycle
 * combine that squared the texel in the RDP drew white coins in Glide64mk2 (it knows no such combine); a pass-through
 * second cycle (0,0,0,COMBINED) drew no coins at all in GLideN64 (it reads the second cycle in 1-cycle mode). */
static const Gfx sCoinDraw[] = {
    gsDPSetCombineLERP(PRIMITIVE, ENVIRONMENT, TEXEL0, ENVIRONMENT, 0, 0, 0, TEXEL0, PRIMITIVE, ENVIRONMENT, TEXEL0,
                       ENVIRONMENT, 0, 0, 0, TEXEL0),
    gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON),
    gsDPTileSync(),
    gsDPSetTile(G_IM_FMT_IA, G_IM_SIZ_8b, 8, 0, G_TX_LOADTILE, 0, G_TX_CLAMP | G_TX_NOMIRROR, 6, G_TX_NOLOD,
                G_TX_CLAMP | G_TX_NOMIRROR, 6, G_TX_NOLOD),
    gsDPLoadSync(),
    gsDPLoadTile(G_TX_LOADTILE, 0, 0, 252, 252),
    gsDPPipeSync(),
    gsDPSetTile(G_IM_FMT_IA, G_IM_SIZ_8b, 8, 0, G_TX_RENDERTILE, 0, G_TX_CLAMP | G_TX_NOMIRROR, 6, G_TX_NOLOD,
                G_TX_CLAMP | G_TX_NOMIRROR, 6, G_TX_NOLOD),
    gsDPSetTileSize(G_TX_RENDERTILE, 0, 0, 252, 252),
    gsSP2Triangles(0, 1, 2, 0x0, 0, 2, 3, 0x0),
    gsSPTexture(0x0001, 0x0001, 0, G_TX_RENDERTILE, G_OFF),
    gsDPPipeSync(),
    gsDPSetEnvColor(255, 255, 255, 255),        // (the env colour back to white: later lists may lean on it)
    gsDPSetCombineMode(G_CC_SHADE, G_CC_SHADE),
    gsSPSetGeometryMode(G_LIGHTING | G_CULL_BACK),
    gsSPEndDisplayList(),
};

// each colour's ramp (ENV the shadow, PRIM the lit metal), no lighting (before the vertices: their colours are no
// normals), the quad, the draw
#define COIN_LIST(name, vtx, pr, pg, pb, er, eg, eb)                                                             \
    static const Gfx name[] = {                                                                                  \
        gsDPSetPrimColor(0, 0, pr, pg, pb, 255),                                                                 \
        gsDPSetEnvColor(er, eg, eb, 255),                                                                        \
        gsSPClearGeometryMode(G_LIGHTING | G_CULL_BACK),                                                         \
        gsSPVertex(vtx, 4, 0),                                                                                   \
        gsSPBranchList(sCoinDraw),                                                                               \
    };
COIN_LIST(sCoinYellow, sCoinVtx[0], 0xFF, 0xD8, 0x30, 0x58, 0x24, 0x00)
COIN_LIST(sCoinRed, sCoinVtx[1], 0xFF, 0x30, 0x20, 0x48, 0x00, 0x04)
COIN_LIST(sCoinBlue, sCoinVtx[2], 0x80, 0xA8, 0xFF, 0x00, 0x08, 0x50)
static const Gfx *const sCoinColour[3] = { sCoinYellow, sCoinRed, sCoinBlue };

// the head of each colour's list per buffer: the frame's texels, then the colour's list (built once)
static Gfx sCoinHead[COIN_BUFS][3][3];

static void coin_init(void) {
    s32 b, c;

    osCreateMesgQueue(&sCoinQ, &sCoinMsg, 1);
    for (b = 0; b < COIN_BUFS; b++) {
        for (c = 0; c < 3; c++) {
            Gfx *g = sCoinHead[b][c];
            gDPPipeSync(g++);
            gDPSetTextureImage(g++, G_IM_FMT_IA, G_IM_SIZ_8b, 64, VIRTUAL_TO_PHYSICAL(sCoinBuf[b]));
            gSPBranchList(g++, VIRTUAL_TO_PHYSICAL(sCoinColour[c]));
        }
    }
    osWritebackDCache(sCoinHead, sizeof(sCoinHead));
    sCoinInit = TRUE;
}

static void coin_wait(void) {
    if (sCoinFetch >= 0) {
        osRecvMesg(&sCoinQ, NULL, OS_MESG_BLOCK);
        sCoinFetch = -1;
    }
}

static void coin_start(s32 b, s32 frame) {
    u32 off = (u32) e64CoinFrames[frame] - COIN_VMA;

    coin_wait();
    osInvalDCache(sCoinBuf[b], sizeof(sCoinBuf[b]));
    osPiStartDma(&sCoinIo, OS_MESG_PRI_NORMAL, OS_READ, (u32) _e64iconsSegmentRomStart + off, sCoinBuf[b],
                 sizeof(sCoinBuf[b]), &sCoinQ);
    sCoinHas[b] = frame;
    sCoinFetch = b;
}

// this frame's buffer (the first coin drawn in a frame picks it and fetches the next one)
static s32 coin_frame_buf(void) {
    s32 frame = gE64CoinForce >= 0 ? gE64CoinForce & 15 : gAreaUpdateCounter & 15, b, spare;

    if (sCoinTimer == gGlobalTimer) {
        return sCoinCur;
    }
    if (!sCoinInit) {
        coin_init();
    }
    // (last frame's buffer, if a frame was drawn just before, is the RDP's: kept as it is)
    sCoinPrev = sCoinTimer + 1 == gGlobalTimer ? sCoinCur : -1;
    sCoinTimer = gGlobalTimer;
    for (b = 0; b < COIN_BUFS; b++) {
        if (sCoinHas[b] == frame) {
            break;
        }
    }
    if (b == COIN_BUFS) {           // (not fetched: the coins were out of sight or paused) -> now, and wait
        for (b = 0; b < COIN_BUFS && b == sCoinPrev; b++) {
        }
        coin_start(b, frame);
    }
    if (b == sCoinFetch) {
        coin_wait();
    }
    sCoinCur = b;
    // the next frame into the buffer that is neither this one nor the RDP's
    for (spare = 0; spare < COIN_BUFS && (spare == b || spare == sCoinPrev); spare++) {
    }
    if (sCoinHas[spare] != ((frame + 1) & 15)) {
        coin_start(spare, (frame + 1) & 15);
    }
    return b;
}

/* GEO_ASM(colour, geo_e64_coin) in the coins' geo layouts: 0 yellow, 1 red, 2 blue */
Gfx *geo_e64_coin(s32 callContext, struct GraphNode *node, UNUSED Mat4 *mtx) {
    struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;

    if (callContext == GEO_CONTEXT_RENDER) {
        node->flags = (node->flags & 0xFF) | (LAYER_ALPHA << 8);
        return sCoinHead[coin_frame_buf()][gen->parameter <= 2 ? gen->parameter : 0];
    }
    return NULL;
}
