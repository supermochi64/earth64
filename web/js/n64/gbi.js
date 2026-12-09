// F3DEX2 display list commands as the decomp's gbi.h macros compile them (GRUCODE=f3dex2).

export const G = {
  ZBUFFER: 0x1, SHADE: 0x4, CULL_FRONT: 0x200, CULL_BACK: 0x400, CULL_BOTH: 0x600, FOG: 0x10000,
  LIGHTING: 0x20000, TEXTURE_GEN: 0x40000, TEXTURE_GEN_LINEAR: 0x80000, SHADING_SMOOTH: 0x200000,
  CLIPPING: 0x800000,
};
export const FMT = { RGBA: 0, YUV: 1, CI: 2, IA: 3, I: 4 };
export const SIZ = { b4: 0, b8: 1, b16: 2, b32: 3 };
export const TX = { WRAP: 0, MIRROR: 1, CLAMP: 2, LOADTILE: 7, RENDERTILE: 0 };
export const LAYER = { OPAQUE: 1, OPAQUE_DECAL: 2, ALPHA: 4, TRANSPARENT: 5 };

// opcodes (F3DEX2)
export const OP = {
  VTX: 0x01, TRI1: 0x05, TRI2: 0x06, TEXTURE: 0xD7, GEOMETRYMODE: 0xD9, MOVEWORD: 0xDB, DL: 0xDE,
  ENDDL: 0xDF, SETOTHERMODE_L: 0xE2, SETOTHERMODE_H: 0xE3, RDPLOADSYNC: 0xE6, RDPPIPESYNC: 0xE7,
  RDPTILESYNC: 0xE8, LOADTLUT: 0xF0, SETTILESIZE: 0xF2, LOADBLOCK: 0xF3, LOADTILE: 0xF4,
  SETTILE: 0xF5, SETPRIMCOLOR: 0xFA, SETENVCOLOR: 0xFB, SETCOMBINE: 0xFC, SETTIMG: 0xFD,
  SETFOGCOLOR: 0xF8, SETBLENDCOLOR: 0xF9,
};

// Combine modes (packed like gsDPSetCombineMode / gsDPSetCombineLERP)
const CC = {
  // color: a b c d    alpha: a b c d
  COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, ONE: 6, NOISE: 7, ZERO_A: 7,
  CENTER: 6, SCALE: 6, COMBINED_ALPHA: 7, TEXEL0_ALPHA: 8, SHADE_ALPHA: 11, PRIM_ALPHA: 10, ENV_ALPHA: 12,
  ZERO_C: 15, ZERO_B: 15, ZERO_D: 7, LOD_FRACTION: 13,
};
// gsDPSetCombineLERP(a0,b0,c0,d0, Aa0,Ab0,Ac0,Ad0, a1,b1,c1,d1, Aa1,Ab1,Ac1,Ad1)
// arguments use the symbolic names of gbi.h (strings), mapped per slot.
const SLOT = {
  a: { COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, ONE: 6, NOISE: 7, '0': 15 },
  b: { COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, CENTER: 6, K4: 7, '0': 15 },
  c: { COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, SCALE: 6, COMBINED_ALPHA: 7,
       TEXEL0_ALPHA: 8, TEXEL1_ALPHA: 9, PRIMITIVE_ALPHA: 10, SHADE_ALPHA: 11, ENV_ALPHA: 12, LOD_FRACTION: 13,
       PRIM_LOD_FRAC: 14, K5: 15, '0': 31 },
  d: { COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, ONE: 6, '0': 7 },
  Aa: { COMBINED: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, ONE: 6, '0': 7 },
  Ac: { LOD_FRACTION: 0, TEXEL0: 1, TEXEL1: 2, PRIMITIVE: 3, SHADE: 4, ENVIRONMENT: 5, PRIM_LOD_FRAC: 6, '0': 7 },
};
SLOT.Ab = SLOT.Aa; SLOT.Ad = SLOT.Aa;

export function combineLERP(c0, a0, c1, a1) {
  const [a0c, b0c, c0c, d0c] = c0.map((x, i) => SLOT['abcd'[i]][x]);
  const [Aa0, Ab0, Ac0, Ad0] = a0.map((x, i) => SLOT[['Aa', 'Ab', 'Ac', 'Ad'][i]][x]);
  const [a1c, b1c, c1c, d1c] = c1.map((x, i) => SLOT['abcd'[i]][x]);
  const [Aa1, Ab1, Ac1, Ad1] = a1.map((x, i) => SLOT[['Aa', 'Ab', 'Ac', 'Ad'][i]][x]);
  for (const v of [a0c, b0c, c0c, d0c, Aa0, Ab0, Ac0, Ad0, a1c, b1c, c1c, d1c, Aa1, Ab1, Ac1, Ad1]) {
    if (v === undefined) throw new Error('bad combiner input');
  }
  const w0 = (OP.SETCOMBINE << 24) | ((a0c & 0xF) << 20) | ((c0c & 0x1F) << 15) | ((Aa0 & 7) << 12) | ((Ac0 & 7) << 9)
    | ((a1c & 0xF) << 5) | (c1c & 0x1F);
  const w1 = ((b0c & 0xF) << 28) | ((b1c & 0xF) << 24) | ((Aa1 & 7) << 21) | ((Ac1 & 7) << 18) | ((d0c & 7) << 15)
    | ((Ab0 & 7) << 12) | ((Ad0 & 7) << 9) | ((d1c & 7) << 6) | ((Ab1 & 7) << 3) | (Ad1 & 7);
  return [w0 >>> 0, w1 >>> 0];
}

// the combiner modes this compiler uses; *_FOG variants: 2-cycle, the second cycle passes on.
const PASS = [['0', '0', '0', 'COMBINED'], ['0', '0', '0', 'COMBINED']];
export const COMBINE = {
  // texture * shade, opaque
  TEX_SHADE: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'SHADE'], ['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'SHADE']),
  TEX_SHADE_FOG: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'SHADE'], ...PASS),
  // texture * shade, alpha from the texture (cutouts)
  TEX_SHADE_TA: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'TEXEL0'], ['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'TEXEL0']),
  TEX_SHADE_TA_FOG: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'TEXEL0'], ...PASS),
  // texture * shade, alpha from the primitive colour (textured water)
  TEX_SHADE_PA: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'PRIMITIVE'], ['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'PRIMITIVE']),
  TEX_SHADE_PA_FOG: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['0', '0', '0', 'PRIMITIVE'], ...PASS),
  // texture * shade, alpha = texture alpha * primitive alpha (soft contact shadows: bilinear-filtered cut-outs)
  TEX_SHADE_TPA: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['TEXEL0', '0', 'PRIMITIVE', '0'], ['TEXEL0', '0', 'SHADE', '0'], ['TEXEL0', '0', 'PRIMITIVE', '0']),
  TEX_SHADE_TPA_FOG: combineLERP(['TEXEL0', '0', 'SHADE', '0'], ['TEXEL0', '0', 'PRIMITIVE', '0'], ...PASS),
  // shade colour, alpha from the primitive colour (water)
  SHADE_PA: combineLERP(['0', '0', '0', 'SHADE'], ['0', '0', '0', 'PRIMITIVE'], ['0', '0', '0', 'SHADE'], ['0', '0', '0', 'PRIMITIVE']),
  SHADE_PA_FOG: combineLERP(['0', '0', '0', 'SHADE'], ['0', '0', '0', 'PRIMITIVE'], ...PASS),
  // texture * primitive colour (the shade's colour unused: e.g. far roofs that share their vertices with walls)
  TEX_PRIM_FOG: combineLERP(['TEXEL0', '0', 'PRIMITIVE', '0'], ['0', '0', '0', 'PRIMITIVE'], ...PASS),
  // ground with a detail texture (2-cycle): cycle 1 = TEXEL0 + (TEXEL1 - ENV) * TEXEL0_ALPHA (the tile's
  // texels with alpha get the fine detail pattern of tile 1, signed around the env grey), cycle 2 = * SHADE
  TEX_DETAIL_FOG: combineLERP(['TEXEL1', 'ENVIRONMENT', 'TEXEL0_ALPHA', 'TEXEL0'], ['0', '0', '0', 'SHADE'], ['COMBINED', '0', 'SHADE', '0'], ['0', '0', '0', 'COMBINED']),
  TEX_DETAIL_2CYC: combineLERP(['TEXEL1', 'ENVIRONMENT', 'TEXEL0_ALPHA', 'TEXEL0'], ['0', '0', '0', 'SHADE'], ['COMBINED', '0', 'SHADE', '0'], ['0', '0', '0', 'COMBINED']),
  // water (2-cycle): cycle 1 = the two ripple layers (tile 0 and tile 1: the same texels, scrolled and scaled apart) mixed
  // half and half (PRIM_LOD_FRAC 128), cycle 2 = SHADE + (that - ENV) * PRIMITIVE: the vertex colour is the water's
  // colour, the ripples brighten / darken it around the env grey, tinted by the prim colour (the sky's reflection);
  // alpha = the prim alpha (shade alpha is the fog's)
  WATER_FOG: combineLERP(['TEXEL1', 'TEXEL0', 'PRIM_LOD_FRAC', 'TEXEL0'], ['0', '0', '0', 'PRIMITIVE'], ['COMBINED', 'ENVIRONMENT', 'PRIMITIVE', 'SHADE'], ['0', '0', '0', 'COMBINED']),
  // (without fog, 1-cycle: one layer)
  WATER: combineLERP(['TEXEL0', 'ENVIRONMENT', 'PRIMITIVE', 'SHADE'], ['0', '0', '0', 'PRIMITIVE'], ['TEXEL0', 'ENVIRONMENT', 'PRIMITIVE', 'SHADE'], ['0', '0', '0', 'PRIMITIVE']),
  // G_CC_SHADE, G_CC_SHADE (the state every display list leaves behind)
  SHADE: [0xFCFFFFFF, 0xFFFE793C],
};

// the game's render modes per layer (rendering_graph_node.c, z-buffered): [cycle 1, cycle 2]
export const RENDER_MODES = {
  1: [0x00442078, 0x00112078], // G_RM_AA_ZB_OPA_SURF
  2: [0x00442D58, 0x00112D58], // G_RM_AA_ZB_OPA_DECAL
  4: [0x00443078, 0x00113078], // G_RM_AA_ZB_TEX_EDGE
  5: [0x004049D8, 0x001049D8], // G_RM_AA_ZB_XLU_SURF
};
export const RM_FOG_SHADE_A = 0xC8000000;

export class DL {
  constructor(seg) { this.s = seg; }
  w(w0, w1) { this.s.u32(w0).u32(w1); return this; }
  pipeSync() { return this.w(0xE7000000, 0); }
  loadSync() { return this.w(0xE6000000, 0); }
  tileSync() { return this.w(0xE8000000, 0); }
  end() { return this.w(0xDF000000, 0); }
  // gsSPDisplayList(label): call a display list (it returns here at its end)
  call(label) { this.s.u32(0xDE000000).ref(label); return this; }
  // gsSPCullDisplayList(v0, vn): end the current display list when the loaded vertices v0..vn are all outside
  // one side of the screen
  cullDl(v0, vn) { return this.w((0x03000000 | ((v0 * 2) & 0xFFFF)) >>> 0, (vn * 2) & 0xFFFF); }
  // gsSPGeometryMode(clear, set)
  geometryMode(clear, set) { return this.w((0xD9000000 | (~clear & 0xFFFFFF)) >>> 0, set >>> 0); }
  // gsSPTexture(s, t, level, tile, on)
  texture(sc, tc, level, tile, on) {
    return this.w((0xD7000000 | ((level & 7) << 11) | ((tile & 7) << 8) | ((on ? 1 : 0) << 1)) >>> 0, ((sc & 0xFFFF) << 16 | (tc & 0xFFFF)) >>> 0);
  }
  // gsDPSetPrimColor(0, lodfrac, r, g, b, a): lodfrac is the combiner's PRIM_LOD_FRAC (0..255)
  primColor(r, g, b, a, lodfrac = 0) { return this.w((0xFA000000 | (lodfrac & 0xFF)) >>> 0, ((r << 24) | (g << 16) | (b << 8) | a) >>> 0); }
  envColor(r, g, b, a) { return this.w(0xFB000000, ((r << 24) | (g << 16) | (b << 8) | a) >>> 0); }
  fogColor(r, g, b, a = 255) { return this.w(0xF8000000, ((r << 24) | (g << 16) | (b << 8) | a) >>> 0); }
  combine([w0, w1]) { return this.w(w0, w1); }
  // gsSPFogPosition(min, max)
  fogPosition(min, max) {
    const fm = Math.round(128000 / (max - min)), fo = Math.round(((500 - min) * 256) / (max - min));
    return this.w(0xDB080000, ((fm & 0xFFFF) << 16 | (fo & 0xFFFF)) >>> 0);
  }
  // gsDPSetCycleType
  cycleType(two) { return this.w(0xE3000A01, two ? 0x00100000 : 0); }
  // gsDPSetTextureLUT(G_TT_RGBA16 / G_TT_NONE)
  textureLut(on) { return this.w(0xE3001001, on ? 0x8000 : 0); }
  // gsDPSetTextureFilter(G_TF_BILERP)
  textureFilterBilerp() { return this.w(0xE3001201, 0x2000); }
  // gsDPSetTexturePersp(G_TP_PERSP)
  texturePersp() { return this.w(0xE3000C00, 0x80000); }
  renderMode(c0, c1) { return this.w(0xE200001C, (c0 | c1) >>> 0); }
  // gsSPVertex(seg addr, n, v0)
  vertex(label, start, n, v0 = 0) {
    if (n < 1 || n > 32 || v0 + n > 32) throw new Error(`gsSPVertex n=${n} v0=${v0}`);
    this.s.u32((0x01000000 | ((n & 0xFF) << 12) | (((v0 + n) & 0x7F) << 1)) >>> 0).ref(label, start * 16);
    return this;
  }
  tri1(a, b, c) { return this.w((0x05000000 | (a * 2 << 16) | (b * 2 << 8) | (c * 2)) >>> 0, 0); }
  tri2(a, b, c, d, e, f) {
    return this.w((0x06000000 | (a * 2 << 16) | (b * 2 << 8) | (c * 2)) >>> 0, ((d * 2 << 16) | (e * 2 << 8) | (f * 2)) >>> 0);
  }
  setTile(fmt, siz, line, tmem, tile, pal, cmt, maskt, shiftt, cms, masks, shifts) {
    return this.w((0xF5000000 | ((fmt & 7) << 21) | ((siz & 3) << 19) | ((line & 0x1FF) << 9) | (tmem & 0x1FF)) >>> 0,
      (((tile & 7) << 24) | ((pal & 0xF) << 20) | ((cmt & 3) << 18) | ((maskt & 0xF) << 14) | ((shiftt & 0xF) << 10)
        | ((cms & 3) << 8) | ((masks & 0xF) << 4) | (shifts & 0xF)) >>> 0);
  }
  setTImg(fmt, siz, width, label) {
    this.s.u32((0xFD000000 | ((fmt & 7) << 21) | ((siz & 3) << 19) | ((width - 1) & 0xFFF)) >>> 0).ref(label);
    return this;
  }
  setTileSize(tile, uls, ult, lrs, lrt) {
    return this.w((0xF2000000 | ((uls & 0xFFF) << 12) | (ult & 0xFFF)) >>> 0, (((tile & 7) << 24) | ((lrs & 0xFFF) << 12) | (lrt & 0xFFF)) >>> 0);
  }
  loadBlock(tile, uls, ult, lrs, dxt) {
    return this.w((0xF3000000 | ((uls & 0xFFF) << 12) | (ult & 0xFFF)) >>> 0, (((tile & 7) << 24) | ((lrs & 0xFFF) << 12) | (dxt & 0xFFF)) >>> 0);
  }
  // gsDPLoadTextureBlock(timg, fmt, siz, w, h, pal, cms, cmt, masks, maskt, shifts, shiftt)
  // for 8/16/32-bit textures; 4-bit ones use loadTextureBlock4b.
  loadTextureBlock(label, fmt, siz, w, h, pal, cms, cmt, masks, maskt) {
    const bytesPer = [0.5, 1, 2, 4][siz];
    const loadSiz = siz === SIZ.b4 ? SIZ.b16 : (siz === SIZ.b8 ? SIZ.b16 : siz);
    // G_IM_SIZ_xx_LOAD_BLOCK: 8-bit loads as 16-bit (half the texel count), 16 as 16, 32 as 32
    const loadTexels = siz === SIZ.b8 ? (w * h + 1) >> 1 : (siz === SIZ.b4 ? (w * h + 3) >> 2 : w * h);
    const bytesPerLine = w * bytesPer;
    const wordsPerLine = Math.max(1, bytesPerLine / 8);
    const dxt = Math.floor(((1 << 11) + wordsPerLine - 1) / wordsPerLine);
    if (loadTexels - 1 > 2047) throw new Error('texture too big for one LoadBlock');
    this.setTImg(fmt, loadSiz, 1, label);
    this.setTile(fmt, loadSiz, 0, 0, TX.LOADTILE, 0, cmt, maskt, 0, cms, masks, 0);
    this.loadSync();
    this.loadBlock(TX.LOADTILE, 0, 0, loadTexels - 1, dxt);
    this.pipeSync();
    const line = Math.ceil(bytesPerLine / 8);
    this.setTile(fmt, siz, line, 0, TX.RENDERTILE, pal, cmt, maskt, 0, cms, masks, 0);
    this.setTileSize(TX.RENDERTILE, 0, 0, (w - 1) << 2, (h - 1) << 2);
    return this;
  }
  // an 8-bit texture of w x h texels loaded at TMEM word `tmem` and described as render tile `tile`
  // (wrapping, scaled up by 2^shift: the detail texture of the ground tiles)
  loadTile8(label, fmt, w, h, tmem, tile, shift) {
    const texels = (w * h + 1) >> 1, wordsPerLine = Math.max(1, w / 8);
    const dxt = Math.floor(((1 << 11) + wordsPerLine - 1) / wordsPerLine);
    this.setTImg(fmt, SIZ.b16, 1, label);
    this.setTile(fmt, SIZ.b16, 0, tmem, TX.LOADTILE, 0, 0, 0, 0, 0, 0, 0);
    this.loadSync();
    this.loadBlock(TX.LOADTILE, 0, 0, texels - 1, dxt);
    this.pipeSync();
    const sh = shift > 0 ? 16 - shift : 0;
    this.setTile(fmt, SIZ.b8, Math.ceil(w / 8), tmem, tile, 0, TX.WRAP, log2(h), sh, TX.WRAP, log2(w), sh);
    return this;
  }
  // gsDPLoadTLUT_pal256 (count 256) or pal16 (count 16, at palette slot pal)
  loadTlut(label, count, pal = 0) {
    this.setTImg(FMT.RGBA, SIZ.b16, 1, label);
    this.tileSync();
    this.setTile(0, 0, 0, 256 + pal * 16, TX.LOADTILE, 0, 0, 0, 0, 0, 0, 0);
    this.loadSync();
    this.w(0xF0000000, ((TX.LOADTILE << 24) | ((count - 1) << 14)) >>> 0);
    this.pipeSync();
    return this;
  }
}

export const log2 = (n) => Math.round(Math.log2(n));
