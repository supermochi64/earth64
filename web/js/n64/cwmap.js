// The map of a continuous world (docs/CONTINUOUS_WORLD.md "Map block", docs/knowledge/engineering/minimap.md): the
// radar and the pause map outside the core. The core keeps its own detailed map (minimap.js, in its blob); this block
// covers the whole big grid in the same look (minimap.js's dark slate theme, class colours, road ribbons, water with a
// lighter shore, parks, buildings with a drop shadow), painted from the fetched tiles' scenes.
//
//   buildCwMap(ctx) -> Uint8Array  (tools/cworld.mjs: appended to the extension, header 0x50 = its blob offset)
//
// A few levels (a pyramid, each twice the texels of the one before): CI8 tiles of 32 x 32 texels (31 new texels a
// tile, like minimap.js), one TLUT (64 colours) for all; every tile coded (E64Z below), identical tiles stored once,
// one-colour tiles stored as just that colour. The base streams them into small tile caches (e64_map.c).
//
// Block (offsets from the block's start, big-endian):
//   0x00 'E64W'  u16 version 1, u16 levels
//   0x08 u32 tlut (u16[256] RGBA5551)            0x0C f32 metersPerUnit
//   0x10 s32 borderX, borderZ (the world's half sizes, units)
//   0x18 s32 coreX0, coreZ0, coreX1, coreZ1 (the core's rectangle, world units)
//   0x28 u32 tilesBytes, u32 zTables (u8 litLen[ZNLIT], u8 distLen[ZNDIST]: the E64Z codes)
//   0x30 levels[8] x 20 bytes: f32 upt, f32 minX, f32 minZ (texel 0's centre, world units), u16 nx, nz, u32 index
//        (level 0 the coarsest)
//   index: per tile (row-major) 8 bytes: u32 data offset, u16 bytes, u8 kind (0 raw 1024 bytes, 1 E64Z, 2 one colour),
//          u8 colour (kind 2)
// Plain ES module, no DOM.
import { C, Canvas, distanceIn, roadStyle, mix, clamp01, makePalette, MAP_TILE, MAP_STEP } from './minimap.js';

export const CWMAP_HEAD = 0xD0;
export const CWMAP_VERSION = 1;
const TILE_BYTES = MAP_TILE * MAP_TILE;

// ---- the tile codec ("E64Z"): LZ77 inside a tile + static canonical Huffman codes shared by every tile of the block
// (a tile is too small to carry its own tables: deflate's dynamic header alone is ~15 % of a compressed tile here).
// Symbols: litlen 0..255 a texel (palette index), 256 + k a match length (deflate's length codes 3..258 + extra bits);
// dist 0..7 the distances a 32-texel-wide image repeats most (1, 32, 31, 33, 2, 64, 3, 30), 8 + k deflate's distance
// codes 1..1024 + extra bits. Codes MSB first, at most ZMAXLEN bits (the base decodes with one 2^ZMAXLEN table each).
export const ZMAXLEN = 11;
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DSPEC = [1, 32, 31, 33, 2, 64, 3, 30];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8];
export const ZNLIT = 256 + LBASE.length, ZNDIST = DSPEC.length + DBASE.length;
const lcode = (l) => { let k = LBASE.length - 1; while (LBASE[k] > l) k--; return k; };
const dcodeRange = (d) => { let k = DBASE.length - 1; while (DBASE[k] > d) k--; return k; };

// LZ77 candidates at every position of a tile: [len, dist] pairs (the longest per distance class, a few)
function matchesAt(src) {
  const n = src.length, out = new Array(n);
  const head = new Int32Array(1 << 12).fill(-1), prev = new Int32Array(n).fill(-1);
  const h3 = (i) => ((src[i] * 1009) ^ (src[i + 1] * 31) ^ src[i + 2]) & 4095;
  for (let i = 0; i < n; i++) {
    const c = [];
    if (i + 3 <= n) {
      const maxL = Math.min(258, n - i);
      const tryD = (d) => { if (d > i) return 0; let l = 0; while (l < maxL && src[i - d + l] === src[i + l]) l++; return l; };
      for (const d of DSPEC) { const l = tryD(d); if (l >= 3) c.push([l, d]); }
      let best = 0;
      for (let p = head[h3(i)], tries = 0; p >= 0 && tries < 48; p = prev[p], tries++) {
        const d = i - p, l = tryD(d);
        if (l > best && l >= 3) { best = l; c.push([l, d]); }
      }
      const h = h3(i); prev[i] = head[h]; head[h] = i;
    }
    out[i] = c;
  }
  return out;
}
const distSym = (d) => { const s = DSPEC.indexOf(d); return s >= 0 ? s : DSPEC.length + dcodeRange(d); };
const distExtra = (d) => (DSPEC.indexOf(d) >= 0 ? 0 : DEXT[dcodeRange(d)]);

// the cheapest parse of a tile for the given code lengths (bits; null: a plain estimate) -> tokens
function parse(src, cands, litLen, distLen) {
  const n = src.length, cost = new Float64Array(n + 1).fill(Infinity), from = new Array(n + 1);
  cost[0] = 0;
  const lc = (s) => (litLen ? litLen[s] || 20 : s < 256 ? 7 : 4);
  const dc = (s) => (distLen ? distLen[s] || 20 : s < DSPEC.length ? 2 : 6);
  for (let i = 0; i < n; i++) {
    if (cost[i] === Infinity) continue;
    const c0 = cost[i] + lc(src[i]);
    if (c0 < cost[i + 1]) { cost[i + 1] = c0; from[i + 1] = [i, 0, 0]; }
    for (const [L, d] of cands[i]) {
      const ds = distSym(d), dbits = dc(ds) + distExtra(d);
      // every length up to L (the shorter ones may end on a better place)
      for (let l = 3; l <= L; l++) {
        const k = lcode(l), c = cost[i] + lc(256 + k) + LEXT[k] + dbits;
        if (c < cost[i + l]) { cost[i + l] = c; from[i + l] = [i, l, d]; }
      }
    }
  }
  const toks = [];
  for (let i = n; i > 0;) { const [p, l, d] = from[i]; toks.push(l ? [l, d] : [-1, src[p]]); i = p; }
  return toks.reverse();
}

// code lengths (<= maxLen) from frequencies
function huffLengths(freq, maxLen) {
  let f = freq.map((v) => v);
  for (;;) {
    const nodes = [];
    f.forEach((v, s) => { if (v > 0) nodes.push({ w: v, s }); });
    const len = new Array(freq.length).fill(0);
    if (nodes.length === 1) { len[nodes[0].s] = 1; return len; }
    if (!nodes.length) return len;
    const heap = nodes.map((n) => ({ w: n.w, leaves: [n.s] }));
    while (heap.length > 1) {
      heap.sort((a, b) => a.w - b.w);
      const a = heap.shift(), b = heap.shift();
      for (const s of a.leaves) len[s]++;
      for (const s of b.leaves) len[s]++;
      heap.push({ w: a.w + b.w, leaves: [...a.leaves, ...b.leaves] });
    }
    if (Math.max(...len) <= maxLen) return len;
    f = f.map((v) => (v > 0 ? (v >> 1) + 1 : 0));
  }
}
// canonical codes (MSB first) from lengths
function canon(len) {
  const code = new Array(len.length).fill(0);
  let c = 0;
  for (let l = 1; l <= 15; l++) {
    for (let s = 0; s < len.length; s++) if (len[s] === l) code[s] = c++;
    c <<= 1;
  }
  return code;
}

class Bits {
  constructor() { this.b = []; this.acc = 0; this.n = 0; }
  put(v, n) { for (let k = n - 1; k >= 0; k--) { this.acc = (this.acc << 1) | ((v >> k) & 1); if (++this.n === 8) { this.b.push(this.acc); this.acc = 0; this.n = 0; } } }
  done() { if (this.n) this.b.push(this.acc << (8 - this.n)); return Uint8Array.from(this.b); }
}

// tiles (Uint8Array(1024) each) -> { litLen, distLen, streams[] }
export function zEncode(tiles, { passes = 2 } = {}) {
  const cands = tiles.map((t) => matchesAt(t));
  let litLen = null, distLen = null, toks;
  for (let pass = 0; pass <= passes; pass++) {
    toks = tiles.map((t, k) => parse(t, cands[k], litLen, distLen));
    const lf = new Array(ZNLIT).fill(0), df = new Array(ZNDIST).fill(0);
    for (const ts of toks) for (const [l, v] of ts) { if (l < 0) lf[v]++; else { lf[256 + lcode(l)]++; df[distSym(v)]++; } }
    litLen = huffLengths(lf, ZMAXLEN); distLen = huffLengths(df, ZMAXLEN);
  }
  const lcodes = canon(litLen), dcodes = canon(distLen);
  const streams = toks.map((ts) => {
    const B = new Bits();
    for (const [l, v] of ts) {
      if (l < 0) { B.put(lcodes[v], litLen[v]); continue; }
      const k = lcode(l);
      B.put(lcodes[256 + k], litLen[256 + k]);
      if (LEXT[k]) B.put(l - LBASE[k], LEXT[k]);
      const ds = distSym(v);
      B.put(dcodes[ds], distLen[ds]);
      if (ds >= DSPEC.length) { const r = ds - DSPEC.length; if (DEXT[r]) B.put(v - DBASE[r], DEXT[r]); }
    }
    return B.done();
  });
  return { litLen, distLen, streams };
}

// the base's decoder, in JS (tests): one table of 2^ZMAXLEN entries per alphabet
export function zTables(litLen, distLen) {
  const mk = (len) => {
    const code = canon(len), t = new Uint16Array(1 << ZMAXLEN);
    len.forEach((l, s) => { if (!l) return; const a = code[s] << (ZMAXLEN - l); for (let k = 0; k < 1 << (ZMAXLEN - l); k++) t[a + k] = (s << 4) | l; });
    return t;
  };
  return { lit: mk(litLen), dist: mk(distLen) };
}
export function zDecode(buf, T, n = TILE_BYTES) {
  const out = new Uint8Array(n);
  let pos = 0, acc = 0, cnt = 0, o = 0;
  const need = (k) => { while (cnt < k) { acc = ((acc << 8) | (pos < buf.length ? buf[pos] : 0)) >>> 0; pos++; cnt += 8; } };
  const peek = (k) => { need(k); return (acc >>> (cnt - k)) & ((1 << k) - 1); };
  const take = (k) => { const v = peek(k); cnt -= k; acc &= (1 << cnt) - 1; return v; };
  const sym = (t) => { const e = t[peek(ZMAXLEN)]; cnt -= e & 15; acc &= (1 << cnt) - 1; return e >> 4; };
  while (o < n) {
    const s = sym(T.lit);
    if (s < 256) { out[o++] = s; continue; }
    const k = s - 256, l = LBASE[k] + (LEXT[k] ? take(LEXT[k]) : 0);
    const ds = sym(T.dist);
    const d = ds < DSPEC.length ? DSPEC[ds] : DBASE[ds - DSPEC.length] + (DEXT[ds - DSPEC.length] ? take(DEXT[ds - DSPEC.length]) : 0);
    for (let m = 0; m < l; m++, o++) out[o] = out[o - d];
  }
  return out;
}
// the tables as the base reads them: u16 count + u8 lengths (litlen then dist) and the decode constants
export { LBASE, LEXT, DSPEC, DBASE, DEXT };

// ---- the features of the fetched tiles, in world units ------------------------------------------------------------
const GREEN = [
  [/^(forest|wood)$/, 'forest'],
  [/^(pitch|golf_course|lawn|flowerbed|playground)$/, 'lawn'],
  [/^(park|grass|garden|village_green|recreation_ground|cemetery|meadow|allotments|nature_reserve)$/, 'park'],
  [/^(scrub|heath)$/, 'scrub'],
  [/^(farmland|orchard|vineyard)$/, 'field'],
  [/^(sand|beach)$/, 'sand'],
  [/^(wetland|marsh)$/, 'wetland'],
  [/^(railway)$/, 'rail'],
  [/^(bare_rock|rock|scree)$/, 'rock'],
];
const bboxOf = (pts) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of pts) { if (p[0] < a) a = p[0]; if (p[1] < b) b = p[1]; if (p[0] > c) c = p[0]; if (p[1] > d) d = p[1]; } return [a, b, c, d]; };

function gather(ctx) {
  const { tiles, sampler } = ctx;
  const F = { water: [], green: [], plaza: [], ways: [], roads: [], rails: [], blds: [], trees: [] };
  for (const t of tiles) {
    const s = t.scene;
    const W = (p) => sampler.toCore(t, p[0], p[1]);
    const rings = (o) => [o.outline.map(W), ...(o.holes || []).filter((h) => h && h.length >= 3).map((h) => h.map(W))];
    for (const w of s.water || []) if (w.outline && w.outline.length >= 3) { const r = rings(w); F.water.push({ rings: r, bb: bboxOf(r[0]) }); }
    for (const w of s.waterways || []) if (w.points && w.points.length >= 2) { const p = w.points.map(W); F.ways.push({ pts: p, w: (w.width || 3) * 100, bb: bboxOf(p) }); }
    for (const lc of s.landcover || []) {
      if (!lc.outline || lc.outline.length < 3) continue;
      const k = String(lc.kind || lc.cls || '');
      const g = GREEN.find(([re]) => re.test(k));
      if (!g) continue;
      const r = rings(lc);
      const bb = bboxOf(r[0]);
      F.green.push({ rings: r, c: C[g[1]], bb, area: (bb[2] - bb[0]) * (bb[3] - bb[1]) });
    }
    for (const p of s.plazas || []) if (p.outline && p.outline.length >= 3) { const r = rings(p); F.plaza.push({ rings: r, bb: bboxOf(r[0]) }); }
    for (const r of s.roads || []) {
      if (!r.points || r.points.length < 2) continue;
      if (/^(rail|light_rail|tram|subway|narrow_gauge)$/.test(r.kind || '')) { const p = r.points.map(W); F.rails.push({ pts: p, bb: bboxOf(p) }); continue; }
      const st = roadStyle(r.kind);
      if (!st) continue;
      const p = r.points.map(W);
      F.roads.push({ pts: p, st, kind: r.kind, w: (r.width || 4) * 100, bridge: !!r.bridge, bb: bboxOf(p) });
    }
    for (const b of s.buildings || []) {
      if (!b.outline || b.outline.length < 3) continue;
      const r = rings(b);
      F.blds.push({ rings: r, h: b.height || 8, worship: /church|cathedral|chapel|religious|temple|mosque|synagogue|basilica|monastery|shrine|place_of_worship/.test(`${b.kind || ''} ${b.name || ''}`), bb: bboxOf(r[0]) });
    }
    for (const tr of s.trees || []) { const [x, z] = W([tr.x, tr.z]); F.trees.push({ x, z, r: (tr.radius || 2.5) * 100 }); }
  }
  F.green.sort((a, b) => b.area - a.area);
  F.blds.sort((a, b) => a.h - b.h);
  return F;
}

// hill shading on the region-cell grid (1024 units): light from the north-west, only real relief (minimap.js)
function shadeGrid(ctx) {
  const { NX, NZ, X0, Z0, CELL, sampler } = ctx;
  const gx = NX * 8 + 1, gz = NZ * 8 + 1;
  const alt = new Float32Array(gx * gz);
  for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) alt[j * gx + i] = sampler.alt(X0 + i * CELL, Z0 + j * CELL) * 100;
  const shade = new Float32Array(gx * gz).fill(1);
  const Lx = -0.55, Lz = -0.55, Ly = 0.63;
  let any = 0;
  for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) {
    const a = (ii, jj) => alt[Math.max(0, Math.min(gz - 1, jj)) * gx + Math.max(0, Math.min(gx - 1, ii))];
    const dx = (a(i + 1, j) - a(i - 1, j)) / (2 * CELL), dz = (a(i, j + 1) - a(i, j - 1)) / (2 * CELL);
    const l = Math.hypot(dx, 1, dz), d = (-dx * Lx + Ly - dz * Lz) / l;
    const wgt = clamp01((Math.hypot(dx, dz) - 0.06) / 0.14);
    const s = Math.max(0.7, Math.min(1.18, 1 + (d - Ly) * 1.1 * wgt));
    shade[j * gx + i] = s;
    if (Math.abs(s - 1) > 0.02) any++;
  }
  return { at: (x, z) => {
    const fx = Math.max(0, Math.min(gx - 1.001, (x - X0) / CELL)), fz = Math.max(0, Math.min(gz - 1.001, (z - Z0) / CELL));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    return (shade[j * gx + i] * (1 - u) + shade[j * gx + i + 1] * u) * (1 - v) + (shade[(j + 1) * gx + i] * (1 - u) + shade[(j + 1) * gx + i + 1] * u) * v;
  }, any };
}

const hit = (bb, x0, z0, x1, z1) => bb[2] >= x0 && bb[0] <= x1 && bb[3] >= z0 && bb[1] <= z1;

// one block of a level (bt x bt tiles from tile (tx0, tz0)) painted -> RGB of its texels (+ a margin, cut by the caller)
function paintBlock(L, tx0, tz0, ntx, ntz, F, env) {
  const M = 14;                                  // margin texels (the shore's distance, shadows, wide strokes)
  const upt = L.upt, ss = L.ss;
  const tw = ntx * MAP_STEP + 1 + 2 * M, th = ntz * MAP_STEP + 1 + 2 * M;
  const minX = L.minX + (tx0 * MAP_STEP - M) * upt, minZ = L.minZ + (tz0 * MAP_STEP - M) * upt;
  const cv = new Canvas(tw, th, ss, minX, minZ, upt);
  const Wd = cv.w, Hd = cv.h, N = Wd * Hd, pxT = ss, pxU = ss / upt;
  const x0 = minX - upt, z0 = minZ - upt, x1 = minX + tw * upt, z1 = minZ + th * upt;
  // (building edges and shadows only where a texel is a few metres: coarser, they are noise on the magnified radar)
  const fine = upt <= 700, coarse = upt >= 1500, crisp = upt < 400;
  // ground
  for (let p = 0; p < N; p++) { cv.rgb[3 * p] = C.land[0]; cv.rgb[3 * p + 1] = C.land[1]; cv.rgb[3 * p + 2] = C.land[2]; }
  for (const g of F.green) if (hit(g.bb, x0, z0, x1, z1)) cv.fill(g.rings, (p) => cv.set(p, g.c));
  for (const g of F.plaza) if (hit(g.bb, x0, z0, x1, z1)) cv.fill(g.rings, (p) => cv.set(p, C.plaza));
  if (env.shade.any) {
    for (let j = 0; j < Hd; j++) {
      const z = cv.z(j);
      for (let i = 0; i < Wd; i++) {
        const s = env.shade.at(cv.x(i), z);
        if (s !== 1) { const o = (j * Wd + i) * 3; cv.rgb[o] *= s; cv.rgb[o + 1] *= s; cv.rgb[o + 2] *= s; }
      }
    }
  }
  // water: deep in the middle, a lighter band along the shore, a bright line right at it
  const wm = new Uint8Array(N);
  for (const w of F.water) if (hit(w.bb, x0, z0, x1, z1)) cv.fill(w.rings, (p) => { wm[p] = 1; });
  for (const w of F.ways) if (hit(w.bb, x0 - w.w, z0 - w.w, x1 + w.w, z1 + w.w)) cv.stroke(w.pts, Math.max(w.w * pxU, 0.5 * pxT), (p) => { wm[p] = 1; });
  {
    const d = distanceIn(wm, Wd, Hd, 12 * pxT);
    for (let p = 0; p < N; p++) {
      if (!wm[p]) continue;
      const t = d[p] / pxT;
      let c = mix(C.water, C.waterDeep, clamp01((t - 2) / 8));
      if (t < 2.2) c = mix(C.shore, c, clamp01((t - 0.6) / 1.6));
      if (t < 0.55) c = C.shoreLine;
      cv.set(p, c);
    }
  }
  // trees: soft darker dots (the fine levels)
  if (fine) {
    for (const t of F.trees) {
      if (t.x < x0 || t.x > x1 || t.z < z0 || t.z > z1) continue;
      const r = Math.max(0.45 * pxT, t.r * pxU * 0.8), ci = cv.pi(t.x), cj = cv.pj(t.z);
      for (let j = Math.max(0, Math.floor(cj - r)); j <= Math.min(Hd - 1, Math.ceil(cj + r)); j++) for (let i = Math.max(0, Math.floor(ci - r)); i <= Math.min(Wd - 1, Math.ceil(ci + r)); i++) {
        const p = j * Wd + i, dd = Math.hypot(i - ci, j - cj);
        if (dd > r || wm[p]) continue;
        cv.set(p, C.treeDot, 0.55 * clamp01((r - dd) / Math.max(1, r * 0.5)) + 0.25);
      }
    }
  }
  // roads (a level shows the classes its scale can hold): casings first, then the fills; bridges on top
  const zMin = upt >= 3000 ? 4 : upt >= 1500 ? 3 : upt >= 800 ? 2 : 0.5;
  const kMin = upt >= 3000 ? 0.45 : upt >= 1500 ? 0.55 : upt >= 800 ? 0.7 : 0.9;
  const sel = F.roads.filter((o) => o.st.z >= zMin && hit(o.bb, x0 - 3 * upt, z0 - 3 * upt, x1 + 3 * upt, z1 + 3 * upt));
  const wPx = (o) => Math.max(o.w * pxU, o.st.min * kMin * pxT);
  for (const tier of [sel.filter((o) => !o.bridge), sel.filter((o) => o.bridge)]) {
    tier.sort((a, b) => a.st.z - b.st.z);
    for (const o of tier) {
      const cas = o.st.casing * (coarse ? 0.6 : 1);
      if (o.bridge && !coarse) cv.stroke(o.pts, wPx(o) + 2 * (cas + 0.9) * pxT, (p) => cv.set(p, [0, 0, 0], 0.3));
      if (cas > 0 || o.bridge) cv.stroke(o.pts, wPx(o) + 2 * Math.max(cas, coarse ? 0.3 : 0.45) * pxT, (p) => cv.set(p, C.casing));
    }
    for (const o of tier) cv.stroke(o.pts, wPx(o), (p) => cv.set(p, o.st.fill));
  }
  for (const r of F.rails) {
    if (!hit(r.bb, x0, z0, x1, z1) || coarse) continue;
    cv.stroke(r.pts, 1.6 * pxT, (p) => cv.set(p, C.casing));
    cv.stroke(r.pts, 0.7 * pxT, (p) => cv.set(p, C.railLine));
  }
  // buildings: a drop shadow to the south-east, the block (lighter when taller), a dark edge
  const blds = F.blds.filter((b) => hit(b.bb, x0 - 3 * upt, z0 - 3 * upt, x1, z1));
  if (crisp) {
    const sh = new Uint8Array(N);
    for (const b of blds) {
      const off = Math.min(2.6, 0.55 + b.h / 45) * upt;
      cv.fill(b.rings.map((r) => r.map(([x, z]) => [x + off * 0.8, z + off])), (p) => { sh[p] = 1; });
    }
    for (let p = 0; p < N; p++) if (sh[p]) { const o = p * 3; cv.rgb[o] *= 0.6; cv.rgb[o + 1] *= 0.6; cv.rgb[o + 2] *= 0.62; }
  }
  for (const b of blds) {
    const c = b.worship ? C.bldWorship : mix(C.bldLow, C.bldHigh, Math.pow(clamp01((b.h - 6) / 70), 0.7));
    cv.fill(b.rings, (p) => cv.set(p, c));
    if (crisp) for (const ring of b.rings) cv.stroke([...ring, ring[0]], Math.max(1, 0.32 * pxT), (p) => cv.set(p, C.bldEdge, 0.7));
  }
  // the world's edge: void beyond it, a thin light line on it
  {
    const bx = env.border[0], bz = env.border[1], lw = 0.5 * pxT;
    for (let j = 0; j < Hd; j++) {
      const z = cv.z(j);
      for (let i = 0; i < Wd; i++) {
        const x = cv.x(i);
        const dx = Math.abs(Math.abs(x) - bx) * pxU, dz = Math.abs(Math.abs(z) - bz) * pxU;
        if (Math.abs(x) > bx || Math.abs(z) > bz) cv.set(j * Wd + i, C.void);
        if ((dx < lw && Math.abs(z) <= bz + lw / pxU) || (dz < lw && Math.abs(x) <= bx + lw / pxU)) cv.set(j * Wd + i, C.edge, 0.8);
      }
    }
  }
  return { rgb: cv.down(), tw, M };
}

// the levels: from `coarse` units a texel down to `finest`, halving
export function cwLevels(ctx, opts = {}) {
  const { finest = 576, coarsest = 4096 } = opts;
  const { NX, NZ, X0, Z0, R } = ctx;
  const W = NX * R, H = NZ * R, cx = X0 + W / 2, cz = Z0 + H / 2;
  const out = [], upts = [];
  for (let upt = finest; ; upt *= 2) { upts.unshift(upt); if (upt >= coarsest || upts.length === 8) break; }
  for (const upt of upts) {
    const nx = Math.ceil(W / (MAP_STEP * upt) - 1e-6), nz = Math.ceil(H / (MAP_STEP * upt) - 1e-6);
    out.push({ upt, ss: upt >= 2000 ? 4 : (opts.ss || 3), nx, nz, tw: nx * MAP_STEP + 1, th: nz * MAP_STEP + 1, minX: cx - (nx * MAP_STEP * upt) / 2, minZ: cz - (nz * MAP_STEP * upt) / 2 });
  }
  return out;
}

export function buildCwMap(ctx, opts = {}) {
  const t0 = Date.now();
  const log = ctx.log || (() => {});
  const { NX, NZ, X0, Z0, R, core } = ctx;
  const border = [Math.min(-X0, X0 + NX * R) - 2048, Math.min(-Z0, Z0 + NZ * R) - 2048];
  const F = gather(ctx);
  const shade = shadeGrid(ctx);
  const env = { border, shade };
  const levels = cwLevels(ctx, opts);
  for (const L of levels) {
    L.rgb = new Uint8Array(L.tw * L.th * 3);
    const BT = 8;
    for (let bz = 0; bz < L.nz; bz += BT) for (let bx = 0; bx < L.nx; bx += BT) {
      const ntx = Math.min(BT, L.nx - bx), ntz = Math.min(BT, L.nz - bz);
      const { rgb, tw, M } = paintBlock(L, bx, bz, ntx, ntz, F, env);
      for (let y = 0; y <= ntz * MAP_STEP; y++) {
        const src = ((y + M) * tw + M) * 3, dst = ((bz * MAP_STEP + y) * L.tw + bx * MAP_STEP) * 3;
        L.rgb.set(rgb.subarray(src, src + (ntx * MAP_STEP + 1) * 3), dst);
      }
    }
    log(`cwmap: level ${(L.upt / 100).toFixed(1)} m/texel ${L.nx} x ${L.nz} tiles painted (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  const { pal, lookup, colors } = makePalette(levels.map((L) => L.rgb), opts.colors || 64);
  const tlut = new Uint8Array(512);
  pal.forEach((c, i) => { const v = (c[0] << 11) | (c[1] << 6) | (c[2] << 1) | 1; tlut[2 * i] = v >> 8; tlut[2 * i + 1] = v & 255; });
  // tiles -> CI8; one-colour tiles are just their colour, repeats stored once, the rest coded (E64Z)
  const uniq = [], seen = new Map();
  let uniTiles = 0, dupTiles = 0, nTiles = 0;
  for (const L of levels) {
    L.index = [];
    const idx = new Uint8Array(L.tw * L.th);
    for (let p = 0; p < idx.length; p++) idx[p] = lookup(L.rgb[3 * p], L.rgb[3 * p + 1], L.rgb[3 * p + 2]);
    L.idx = idx;
    for (let ty = 0; ty < L.nz; ty++) for (let tx = 0; tx < L.nx; tx++) {
      const t = new Uint8Array(TILE_BYTES);
      for (let y = 0; y < MAP_TILE; y++) for (let x = 0; x < MAP_TILE; x++) t[y * MAP_TILE + x] = idx[(ty * MAP_STEP + y) * L.tw + tx * MAP_STEP + x];
      nTiles++;
      if (t.every((v) => v === t[0])) { L.index.push({ kind: 2, colour: t[0] }); uniTiles++; continue; }
      const key = Buffer.from(t).toString('latin1');
      if (seen.has(key)) { L.index.push(seen.get(key)); dupTiles++; continue; }
      const e = { kind: 1, colour: 0, tile: t, at: -1 };
      uniq.push(e);
      seen.set(key, e);
      L.index.push(e);
    }
  }
  const z = zEncode(uniq.map((e) => e.tile));
  let rawTiles = 0;
  uniq.forEach((e, k) => { e.bytes = z.streams[k]; if (e.bytes.length >= TILE_BYTES) { e.bytes = e.tile; e.kind = 0; rawTiles++; } });
  // the block
  const tlutAt = CWMAP_HEAD, zAt = tlutAt + 512, indexAt = (zAt + ZNLIT + ZNDIST + 15) & ~15;
  let o = indexAt;
  for (const L of levels) { L.indexAt = o; o += 8 * L.index.length; }
  o = (o + 15) & ~15;
  const dataAt = o;
  for (const e of uniq) { e.at = o; o += (e.bytes.length + 3) & ~3; }
  const out = new Uint8Array((o + 15) & ~15);
  const dv = new DataView(out.buffer);
  out.set([0x45, 0x36, 0x34, 0x57]); // 'E64W'
  dv.setUint16(4, CWMAP_VERSION); dv.setUint16(6, levels.length);
  dv.setUint32(8, tlutAt); dv.setFloat32(12, 0.01);
  dv.setInt32(0x10, border[0]); dv.setInt32(0x14, border[1]);
  const cw = core.world;
  dv.setInt32(0x18, cw.x0); dv.setInt32(0x1C, cw.z0); dv.setInt32(0x20, cw.x0 + cw.nx * R); dv.setInt32(0x24, cw.z0 + cw.nz * R);
  dv.setUint32(0x28, o - dataAt); dv.setUint32(0x2C, zAt);
  levels.forEach((L, k) => {
    const a = 0x30 + 20 * k;
    dv.setFloat32(a, L.upt); dv.setFloat32(a + 4, L.minX); dv.setFloat32(a + 8, L.minZ);
    dv.setUint16(a + 12, L.nx); dv.setUint16(a + 14, L.nz); dv.setUint32(a + 16, L.indexAt);
  });
  out.set(tlut, tlutAt);
  out.set(z.litLen, zAt); out.set(z.distLen, zAt + ZNLIT);
  for (const L of levels) L.index.forEach((e, k) => {
    const a = L.indexAt + 8 * k;
    if (e.kind === 2) { out[a + 6] = 2; out[a + 7] = e.colour; return; }
    dv.setUint32(a, e.at); dv.setUint16(a + 4, e.bytes.length); out[a + 6] = e.kind;
  });
  for (const e of uniq) out.set(e.bytes, e.at);
  const stats = { levels: levels.map((L) => `${(L.upt / 100).toFixed(2)} m ${L.nx}x${L.nz}`), tiles: nTiles, stored: uniq.length, uniform: uniTiles, dup: dupTiles, raw: rawTiles, colors, bytes: out.length, seconds: (Date.now() - t0) / 1000 };
  log(`cwmap: ${stats.levels.join(', ')}; ${nTiles} tiles: ${uniq.length} stored (${uniTiles} one-colour, ${dupTiles} repeats), ${colors} colours -> ${opts.colors || 64}, ${(out.length / 1024).toFixed(0)} KB (${stats.seconds.toFixed(0)} s)`);
  if (opts.keep) return { bytes: out, levels, pal, stats };
  return out;
}
