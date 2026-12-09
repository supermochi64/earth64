// The continuous world (docs/CONTINUOUS_WORLD.md): a big area around a baked world (the "core") as compact
// region records the base synthesizes at run time (base/src/earth64/e64_cworld.c), plus the far layer's quadtree
// pages. This file is the compiler side of that contract; tools/cworld.mjs drives it.
//
//   const cw = buildContinuous({ tiles, core, log });  -> { bytes (the extension, offsets from its own start), patch }
//
// tiles: [{ scene, image: {width, height, data}, heights: Float32Array }] (tools/fetch_world.mjs's grid)
// core:  { frame (makeFrame of the core scene's bbox), world (the core blob's E64World fields), regions (its
//          E64Region list), base, hmin, y0, vscale, ... } -- everything in the core's world units (0.01 m).

import { makeFrame } from '../geo/proj.js';
import { Segment } from './seg.js';
import { DL, G, COMBINE, RENDER_MODES, RM_FOG_SHADE_A, FMT, SIZ, TX } from './gbi.js';
import { quantize } from './texture.js';
import { cellNodesOf } from './blob.js';

export const CW_VERSION = 1;
export const R = 8192;
const CELL = R / 8;
const REC_HEAD = 0xC0;
const QTEX = 32 + 512;
// the base's draw bound (e64_cworld.c draw_need): keep in step
const G_HEAD = 14, G_END = 9, G_TEXLOAD = 18, MAX_CHUNKS = 12;
export const RES_BYTES = 9 * 2048; // (8: the sidewalk, e64_cworld.h E64_CW_TEX_SIDEWALK)
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);
const DRIVE = new Set([...MAJOR, 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road', 'busway']);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const s16 = (v) => clamp(Math.round(v), -32768, 32767);
const rgba5551 = ([r, g, b]) => (((clamp(Math.round(r), 0, 255) >> 3) << 11) | ((clamp(Math.round(g), 0, 255) >> 3) << 6) | ((clamp(Math.round(b), 0, 255) >> 3) << 1) | 1);
function hash(a, b = 0) { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

// ------------------------------------------------------------------ geometry helpers
function area2(ring) { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; }
function pip(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function simplify(ring, tol) {
  // Douglas-Peucker on a closed ring (split at the farthest pair)
  if (ring.length <= 4) return ring;
  const dp = (pts) => {
    if (pts.length <= 2) return pts;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    let best = -1, bi = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((pts[i][0] - a[0]) * dz - (pts[i][1] - a[1]) * dx) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best <= tol) return [a, b];
    const l = dp(pts.slice(0, bi + 1)), r = dp(pts.slice(bi));
    return [...l.slice(0, -1), ...r];
  };
  let far = 0, fi = 0;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > far) { far = d; fi = i; } }
  const a = dp(ring.slice(0, fi + 1)), b = dp([...ring.slice(fi), ring[0]]);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
// ear clipping (ring with negative area2 in x/z: the base's orientation) -> index triples
function triangulate(ring) {
  const n = ring.length, idx = [...Array(n).keys()], out = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 4 * n * n) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = ring[i0], b = ring[i1], c = ring[i2];
      if (cross(a, b, c) >= 0) continue; // (reflex in this orientation)
      let inside = false;
      for (const m of idx) {
        if (m === i0 || m === i1 || m === i2) continue;
        const p = ring[m];
        if (cross(a, b, p) < 0 && cross(b, c, p) < 0 && cross(c, a, p) < 0) { inside = true; break; }
      }
      if (inside) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) break;
  }
  // (the last three, or a degenerate leftover fanned: always n - 2 triangles, the record's layout counts on it)
  while (idx.length >= 3) { out.push([idx[0], idx[1], idx[2]]); idx.splice(1, 1); }
  if (out.length !== n - 2) throw new Error(`triangulate: ${out.length} triangles for ${n} points`);
  return out;
}

// ------------------------------------------------------------------ the world's samplers (core units)
export function makeSampler(tiles, coreFrame, bbox) {
  const nx = Math.max(...tiles.map((t) => t.i)) + 1, nz = Math.max(...tiles.map((t) => t.j)) + 1;
  const grid = [];
  for (const t of tiles) {
    t.frame = makeFrame(t.scene.bbox);
    t.base = t.scene.meta.elevation.base;
    const g = t.scene.ground;
    t.gw = g.gw; t.gh = g.gh;
    grid[t.j * nx + t.i] = t;
  }
  const { south: S, west: W, north: N, east: E } = bbox;
  const at = (xu, zu) => {
    const [lon, lat] = coreFrame.toLonLat(xu / 100, zu / 100);
    const i = clamp(Math.floor(((lon - W) / (E - W)) * nx), 0, nx - 1), j = clamp(Math.floor(((N - lat) / (N - S)) * nz), 0, nz - 1);
    const t = grid[j * nx + i];
    const [lx, lz] = t.frame.toLocal(lon, lat);
    return { t, lx, lz, inside: lon >= W && lon <= E && lat >= S && lat <= N };
  };
  const alt = (xu, zu) => {
    const { t, lx, lz } = at(xu, zu);
    const w = t.scene.sizeMeters.w, h = t.scene.sizeMeters.h, gw = t.gw, gh = t.gh, H = t.heights;
    let fc = ((lx + w / 2) / w) * gw, fr = ((lz + h / 2) / h) * gh;
    fc = clamp(fc, 0, gw); fr = clamp(fr, 0, gh);
    const c0 = Math.min(gw - 1, Math.floor(fc)), r0 = Math.min(gh - 1, Math.floor(fr)), tx = fc - c0, tz = fr - r0, Wd = gw + 1;
    const a = H[r0 * Wd + c0], b = H[r0 * Wd + c0 + 1], c = H[(r0 + 1) * Wd + c0], d = H[(r0 + 1) * Wd + c0 + 1];
    return t.base + (tx >= tz ? a + (b - a) * tx + (d - b) * tz : a + (d - c) * tx + (c - a) * tz);
  };
  const photo = (xu, zu) => {
    const { t, lx, lz } = at(xu, zu);
    const img = t.image, w = t.scene.sizeMeters.w, h = t.scene.sizeMeters.h;
    const px = clamp(((lx + w / 2) / w) * img.width - 0.5, 0, img.width - 1.001), py = clamp(((lz + h / 2) / h) * img.height - 0.5, 0, img.height - 1.001);
    const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0, d = img.data, Wd = img.width;
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const a = d[(y0 * Wd + x0) * 4 + c], b = d[(y0 * Wd + x0 + 1) * 4 + c], e = d[((y0 + 1) * Wd + x0) * 4 + c], f = d[((y0 + 1) * Wd + x0 + 1) * 4 + c];
      out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy;
    }
    return out;
  };
  // a tile-local point (metres) -> core units
  const toCore = (t, x, z) => { const [lon, lat] = t.frame.toLonLat(x, z); const [cx, cz] = coreFrame.toLocal(lon, lat); return [cx * 100, cz * 100]; };
  const valid = (xu, zu) => at(xu, zu).inside;
  return { alt, photo, toCore, valid };
}

// ------------------------------------------------------------------ resident textures (RGBA16; e64_cworld.h order)
function rgba16(r, g, b, a = 255) { return (((clamp(r, 0, 255) >> 3) << 11) | ((clamp(g, 0, 255) >> 3) << 6) | ((clamp(b, 0, 255) >> 3) << 1) | (a >= 128 ? 1 : 0)); }
export function residentTextures() {
  const out = new Uint8Array(RES_BYTES), dv = new DataView(out.buffer);
  const put = (k, x, y, c, w = 32) => dv.setUint16(k * 2048 + (y * w + x) * 2, c);
  // facades: lightness-coded (the vertex colour is the wall's colour); 32 texels = 16 m (0.5 m a texel)
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const n = hash(x, y) * 10 - 5;
    // 0 glass tower: 4 m floors, 2 m mullions, bluish glass with sky reflections
    { const mull = x % 4 === 0 || y % 8 === 0; const sky = 150 + ((y * 5 + x) % 23) + n; put(0, x, y, mull ? rgba16(200, 205, 210) : rgba16(sky * 0.62, sky * 0.78, sky * 0.95)); }
    // 1 brick: windows 2 x 3 texels in a 4 x 6 (2 m x 3 m) grid, sills
    { const wx = x % 4, wy = y % 6; const win = wx >= 1 && wx <= 2 && wy >= 1 && wy <= 3; const sill = wx >= 1 && wx <= 2 && wy === 4; put(1, x, y, win ? rgba16(60 + n, 66 + n, 78 + n) : sill ? rgba16(235, 230, 220) : rgba16(215 + n, 205 + n, 195 + n)); }
    // 2 concrete office: ribbon windows (two of every 7 rows) between light bands
    { const wy = y % 8; const win = wy >= 2 && wy <= 4 && x % 8 !== 0; put(2, x, y, win ? rgba16(70 + n, 82 + n, 96 + n) : rgba16(225 + n, 225 + n, 220 + n)); }
    // 3 plain: small windows, plaster
    { const wx = x % 6, wy = y % 7; const win = wx >= 2 && wx <= 3 && wy >= 2 && wy <= 4; put(3, x, y, win ? rgba16(80 + n, 85 + n, 95 + n) : rgba16(232 + n, 228 + n, 220 + n)); }
    // 4 major road: 32 texels across the width, 32 along = 8 m; edge lines, a dashed centre line
    { const a = 92 + n * 1.5; let c = rgba16(a, a, a + 3);
      if (x === 1 || x === 30) c = rgba16(225, 225, 215);
      if ((x === 15 || x === 16) && y < 18) c = rgba16(230, 200, 60);
      put(4, x, y, c); }
    // 5 minor road: plain asphalt, worn edges
    { const a = 100 + n * 1.5 + (x < 2 || x > 29 ? 18 : 0); put(5, x, y, rgba16(a, a, a + 2)); }
  }
  // 8 sidewalk: 1 m concrete slabs (8 texels), joints, a kerb stone along the road side (s = 0 is the outer edge)
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const n = hash(x + 77, y) * 12 - 6 + (hash(x >> 3, y >> 3) - 0.5) * 14;
    let a = 188 + n;
    if (x % 8 === 0 || y % 8 === 0) a -= 26;
    put(8, x, y, rgba16(a, a - 3, a - 8));
  }
  // 6-7 the tree (32 x 64): a round crown on a trunk, alpha cut-out
  for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
    const cx = x - 15.5, cy = y - 22, rr = Math.hypot(cx * 1.0, cy * 0.78);
    const edge = 15 + 2.5 * Math.sin(Math.atan2(cy, cx) * 7 + 1) + hash(x >> 1, y >> 1) * 1.5;
    let c = 0;
    if (rr < edge) {
      const lit = 0.55 + 0.45 * clamp((-cx * 0.5 - cy * 0.8) / 18 + 0.5, 0, 1) - hash(x, y + 99) * 0.18;
      c = rgba16(60 * lit, 120 * lit, 50 * lit, 255);
    } else if (Math.abs(cx) < 1.6 && y > 30) c = rgba16(95, 75, 55, 255);
    dv.setUint16(6 * 2048 + (y * 32 + x) * 2, c);
  }
  return out;
}

// ------------------------------------------------------------------ the record
function texQuadrants(sampler, x0, z0, one = false) {
  // 2 x 2 quadrants of 32 x 32 texels, 31 steps over 4 cells each (edge texels shared with the neighbours); one:
  // a single 32 x 32 over the whole region (flags bit 2)
  const out = [];
  for (let q = 0; q < (one ? 1 : 4); q++) {
    const qx = x0 + (q & 1) * 4 * CELL, qz = z0 + (q >> 1) * 4 * CELL, step = ((one ? 8 : 4) * CELL) / 31;
    const tex = new Float32Array(32 * 32 * 3);
    for (let r = 0; r < 32; r++) for (let c = 0; c < 32; c++) {
      // (3 x 3 samples over the texel's footprint)
      let acc = [0, 0, 0];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const p = sampler.photo(qx + c * step + a * step / 3, qz + r * step + b * step / 3);
        acc[0] += p[0]; acc[1] += p[1]; acc[2] += p[2];
      }
      tex.set([acc[0] / 9, acc[1] / 9, acc[2] / 9], (r * 32 + c) * 3);
    }
    const { palette, index } = quantize(tex, 32 * 32, 16);
    const b = new Uint8Array(QTEX), dv = new DataView(b.buffer);
    for (let k = 0; k < 16; k++) dv.setUint16(2 * k, palette[k] || 1);
    for (let k = 0; k < 512; k++) b[32 + k] = ((index[2 * k] & 15) << 4) | (index[2 * k + 1] & 15);
    out.push(b);
  }
  return out;
}

// the base's terrain_y on the record's 9 x 9 heights (region-local units)
function terrainY(h, x, z) {
  let fx = (x + R / 2) / CELL, fz = (z + R / 2) / CELL;
  fx = clamp(fx, 0, 8); fz = clamp(fz, 0, 8);
  const ci = Math.min(7, Math.floor(fx)), ri = Math.min(7, Math.floor(fz)), tx = fx - ci, tz = fz - ri;
  const a = h[ri * 9 + ci], b = h[ri * 9 + ci + 1], c = h[(ri + 1) * 9 + ci], d = h[(ri + 1) * 9 + ci + 1];
  return tx >= tz ? a + (b - a) * tx + (d - b) * tz : a + (d - c) * tx + (c - a) * tz;
}

export function drawBytes(reg) {
  let gfx = MAX_CHUNKS * (G_HEAD + G_END) + 4 * (G_TEXLOAD + 1 + 8), vtx = 100;
  for (const b of reg.buildings) { const n = b.pts.length; vtx += 5 * n; gfx += G_TEXLOAD + 2 * n + 8; }
  // (every road 4 n: a deck's top and underside, a ground road and its sidewalks); the roofs' photo loads
  for (const r of reg.roads) { const n = r.pts.length; vtx += 4 * n; gfx += G_TEXLOAD + 4 * n + 4; }
  gfx += 4 * (G_TEXLOAD + 4);
  vtx += 8 * reg.trees.length; gfx += 3 * reg.trees.length + G_TEXLOAD;
  vtx += 256; gfx += 2 * 64 + 4;
  return MAX_CHUNKS * 24 + 8 * gfx + 16 * vtx + (reg.tex ? reg.tex.length * QTEX : 0);
}

function collisionOf(reg) {
  // the triangles e64_cw_col makes (region-local), for the counts and cell nodes
  const tris = [];
  const h = reg.h, V = (c, r) => [c * CELL - R / 2, h[r * 9 + c], r * CELL - R / 2];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { tris.push([V(c, r), V(c, r + 1), V(c + 1, r + 1)], [V(c, r), V(c + 1, r + 1), V(c + 1, r)]); }
  for (const b of reg.buildings) {
    const n = b.pts.length;
    for (let e = 0; e < n; e++) {
      const p = b.pts[e], q = b.pts[(e + 1) % n];
      tris.push([[p[0], b.by, p[1]], [q[0], b.by, q[1]], [q[0], b.ty, q[1]]], [[p[0], b.by, p[1]], [q[0], b.ty, q[1]], [p[0], b.ty, p[1]]]);
    }
    for (const t of b.tris) tris.push(t.map((k) => [b.pts[k][0], b.ty, b.pts[k][1]]));
  }
  for (const r of reg.roads) {
    if (!r.ys) continue;
    const hw = r.width / 2;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const p = r.pts[k], q = r.pts[k + 1], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1, nx = -dz / L * hw * 1.4, nz = dx / L * hw * 1.4;
      tris.push([[p[0] - nx, r.ys[k], p[1] - nz], [q[0] + nx, r.ys[k + 1], q[1] + nz], [q[0] - nx, r.ys[k + 1], q[1] - nz]], [[p[0] - nx, r.ys[k], p[1] - nz], [p[0] + nx, r.ys[k], p[1] + nz], [q[0] + nx, r.ys[k + 1], q[1] + nz]]);
    }
  }
  return tris;
}

function encodeRecord(reg) {
  const s = new Segment(0, 8192);
  const nb = reg.buildings.length, nr = reg.roads.length, nt = reg.trees.length, no = reg.objects.length, nw = reg.waterBoxes.length;
  // sections first (their sizes go in the head)
  const bs = new Segment(0, 4096);
  for (const b of reg.buildings) {
    const n = b.pts.length;
    bs.u8(n).u8((b.quad << 4) | b.style).u16(b.wall).u16(b.roof).s16(b.by).s16(b.ty);
    for (const p of b.pts) bs.s16(p[0]).s16(p[1]);
    if (b.tris.length !== n - 2) throw new Error('building roof: not n - 2 triangles');
    for (const t of b.tris) bs.u8(t[0]).u8(t[1]).u8(t[2]);
    bs.align(2);
  }
  const rs = new Segment(0, 2048);
  for (const r of reg.roads) {
    rs.u8(r.pts.length).u8(r.cls).u8(clamp(Math.round(r.width / 8), 1, 255)).u8(r.ys ? 1 : 0);
    for (const p of r.pts) rs.s16(p[0]).s16(p[1]);
    if (r.ys) for (const y of r.ys) rs.s16(y);
  }
  const bb = bs.done(), rb = rs.done();
  if (bb.length > 65535 || rb.length > 65535) throw new Error('region record section over 64 KB');
  s.u16((reg.tex ? 1 : 0) | (reg.waterMask.some((m) => m) ? 2 : 0) | (reg.tex && reg.tex.length === 1 ? 4 : 0)).u16(nb).u16(nr).u16(nt).u16(no).u16(nw).u16(bb.length).u16(rb.length);
  for (const v of reg.h) s.s16(v);
  for (const m of reg.waterMask) s.u8(m);
  s.s16(reg.waterY).u16(0).u16(0);
  if (s.n !== REC_HEAD) throw new Error('record head ' + s.n);
  if (reg.tex) for (const q of reg.tex) s.bytes(q);
  for (const w of reg.waterBoxes) for (const v of w) s.s16(v);
  for (const o of reg.objects) s.u16(o.type).s16(o.x).s16(o.y).s16(o.z).s16(o.yaw).u16(o.param);
  s.bytes(bb).bytes(rb);
  for (const t of reg.trees) s.s16(t.x).s16(t.z).u8(t.h).u8(t.kind);
  s.align(16);
  return s.done();
}

// the base's reading of a record (e64_cworld.c parse + draw_need), for the compiler's self-check: -> its draw bytes
export function readRecord(rec) {
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const flags = dv.getUint16(0), nB = dv.getUint16(2), nR = dv.getUint16(4), nT = dv.getUint16(6), nO = dv.getUint16(8), nW = dv.getUint16(10);
  const bb = dv.getUint16(12), rb = dv.getUint16(14);
  const texB = flags & 1 ? (flags & 4 ? QTEX : 4 * QTEX) : 0;
  let q = REC_HEAD + texB + 12 * nW + 12 * nO;
  const b0 = q;
  let gfx = MAX_CHUNKS * (G_HEAD + G_END) + 4 * (G_TEXLOAD + 1 + 8), vtx = 100;
  for (let k = 0; k < nB; k++) { const n = rec[q]; vtx += 5 * n; gfx += G_TEXLOAD + 2 * n + 8; q += (10 + 4 * n + 3 * (n - 2) + 1) & ~1; }
  if (q - b0 !== bb) throw new Error(`record: buildings ${q - b0} bytes, the head says ${bb}`);
  const r0 = q;
  for (let k = 0; k < nR; k++) { const n = rec[q], deck = rec[q + 3] & 1; vtx += 4 * n; gfx += G_TEXLOAD + 4 * n + 4; q += 4 + 4 * n + (deck ? 2 * n : 0); }
  gfx += 4 * (G_TEXLOAD + 4);
  if (q - r0 !== rb) throw new Error(`record: roads ${q - r0} bytes, the head says ${rb}`);
  if (q + 6 * nT > rec.length) throw new Error('record: shorter than its trees');
  vtx += 8 * nT; gfx += 3 * nT + G_TEXLOAD; vtx += 256; gfx += 2 * 64 + 4;
  return MAX_CHUNKS * 24 + 8 * gfx + 16 * vtx + texB;
}

// ------------------------------------------------------------------ rasters (1024-unit cells over the big grid)
function rasterize(polys, gx0, gz0, nx, nz, cell, onCell) {
  // even-odd scanline fill of rings (outline + holes) at cell centres
  for (const poly of polys) {
    const rings = poly.rings;
    let minZ = Infinity, maxZ = -Infinity;
    for (const r of rings) for (const p of r) { minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const r0 = clamp(Math.floor((minZ - gz0) / cell), 0, nz - 1), r1 = clamp(Math.ceil((maxZ - gz0) / cell), 0, nz - 1);
    for (let row = r0; row <= r1; row++) {
      const z = gz0 + (row + 0.5) * cell, xs = [];
      for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i], b = ring[j];
        if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = clamp(Math.ceil((xs[k] - gx0) / cell - 0.5), 0, nx), c1 = clamp(Math.floor((xs[k + 1] - gx0) / cell - 0.5), -1, nx - 1);
        for (let c = c0; c <= c1; c++) onCell(row * nx + c, poly);
      }
    }
  }
}

// ------------------------------------------------------------------ the far layer
const FAR_FINEST = 8 * R;          // the finest far tile: 8 x 8 regions

function farPage(tile, ctx) {
  // ground: 8 x 8 cells, 4 CI4 quadrants (31 steps each); boxes: per region (finest) or the tile's tall ones
  const { side, x0, z0, level, finest } = tile;
  const unit = side / 16384;
  const seg = new Segment(0x0D, 16384);
  const d = new DL(seg);
  seg.u32(0).u32(0);
  if (finest) seg.zeros(256);
  const hdr = { ground: 0, boxes: 0, region: new Array(64).fill(0) };
  const H = [];
  for (let r = 0; r <= 8; r++) for (let c = 0; c <= 8; c++) H.push(ctx.farY(x0 + (c * side) / 8, z0 + (r * side) / 8));
  let minY = Math.min(...H), maxY = Math.max(...H);
  const valid = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) valid.push(ctx.sampler.valid(x0 + ((c + 0.5) * side) / 8, z0 + ((r + 0.5) * side) / 8));
  if (!valid.some(Boolean)) return null;
  // textures
  const quads = [];
  for (let q = 0; q < 4; q++) {
    const qx = x0 + (q & 1) * side / 2, qz = z0 + (q >> 1) * side / 2, step = side / 2 / 31;
    const tex = new Float32Array(32 * 32 * 3);
    for (let r = 0; r < 32; r++) for (let c = 0; c < 32; c++) {
      const acc = [0, 0, 0];
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const p = ctx.sampler.photo(qx + c * step + (a * step) / 5, qz + r * step + (b * step) / 5); acc[0] += p[0]; acc[1] += p[1]; acc[2] += p[2]; }
      tex.set([acc[0] / 25, acc[1] / 25, acc[2] / 25], (r * 32 + c) * 3);
    }
    quads.push(quantize(tex, 1024, 16));
  }
  const toU = (v) => s16(v / unit);
  // the ground list
  seg.align(8).label('ground');
  hdr.ground = seg.n;
  d.pipeSync();
  d.geometryMode(0xFFFFFF & ~0, G.ZBUFFER | G.SHADE | G.SHADING_SMOOTH | G.CULL_BACK | G.FOG);
  d.cycleType(true);
  d.renderMode(RM_FOG_SHADE_A, RENDER_MODES[1][1]);
  d.textureFilterBilerp();
  d.texturePersp();
  d.combine(COMBINE.TEX_SHADE_FOG);
  d.textureLut(true);
  for (let q = 0; q < 4; q++) {
    if (!valid.some((v, i) => v && (i >> 5) === (q >> 1) && ((i & 7) >> 2) === (q & 1))) continue;
    d.pipeSync();
    d.loadTlut(`pal${q}`, 16);
    d.loadTextureBlock(`tex${q}`, FMT.CI, SIZ.b4, 32, 32, 0, TX.CLAMP, TX.CLAMP, 5, 5);
    d.texture(0xFFFF, 0xFFFF, 0, 0, true);
    d.vertex(`v${q}`, 0, 25, 0);
    const tris = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      const gr = (q >> 1) * 4 + r, gc = (q & 1) * 4 + c;
      if (!valid[gr * 8 + gc]) continue;
      const a = r * 5 + c, b = a + 1, cc = a + 5, dd = a + 6;
      tris.push([a, cc, dd], [a, dd, b]);
    }
    for (let k = 0; k < tris.length; k += 2) {
      if (k + 1 < tris.length) d.tri2(...tris[k], ...tris[k + 1]); else d.tri1(...tris[k]);
    }
  }
  const endList = () => {
    d.pipeSync(); d.textureLut(false); d.texture(0xFFFF, 0xFFFF, 0, 0, false); d.combine(COMBINE.SHADE);
    d.geometryMode(0xFFFFFF, G.ZBUFFER | G.SHADE | G.SHADING_SMOOTH | G.CULL_BACK | G.LIGHTING); d.cycleType(false);
    d.renderMode(RENDER_MODES[1][0], RENDER_MODES[1][1]); d.end();
  };
  endList();
  // boxes
  const boxList = (boxes, name) => {
    if (!boxes.length) return 0;
    seg.align(8).label(name);
    const at = seg.n;
    d.pipeSync();
    d.geometryMode(0xFFFFFF, G.ZBUFFER | G.SHADE | G.SHADING_SMOOTH | G.CULL_BACK | G.FOG);
    d.cycleType(true);
    d.renderMode(RM_FOG_SHADE_A, RENDER_MODES[1][1]);
    d.primColor(238, 238, 238, 255);
    // (sorted by the photo quadrant under them: the roofs show the photo -- taken from above, the roofs are in it;
    //  the walls their shade, the roof's vertices shared with them: roofs take the primitive colour)
    for (const b of boxes) b.q = ((b.x0 + b.x1) / 2 >= x0 + side / 2 ? 1 : 0) + ((b.z0 + b.z1) / 2 >= z0 + side / 2 ? 2 : 0);
    boxes.sort((a, b) => a.q - b.q);
    let lq = -1;
    for (let k = 0; k < boxes.length; k += 4) {
      const n = Math.min(4, boxes.length - k);
      if (boxes[k].q !== lq) {
        lq = boxes[k].q;
        d.pipeSync(); d.textureLut(true); d.loadTlut(`pal${lq}`, 16);
        d.loadTextureBlock(`tex${lq}`, FMT.CI, SIZ.b4, 32, 32, 0, TX.CLAMP, TX.CLAMP, 5, 5);
        d.texture(0xFFFF, 0xFFFF, 0, 0, true);
      }
      d.vertex(`${name}_v`, k * 8, n * 8, 0);
      d.pipeSync(); d.combine(COMBINE.SHADE_PA_FOG);
      for (let m = 0; m < n; m++) {
        const o = m * 8; // 0-3 bottom (x0z0, x1z0, x1z1, x0z1), 4-7 top
        // walls: outward faces; z-min side faces -z: (0, 4, 5, 1) ...
        d.tri2(o + 0, o + 4, o + 5, o + 0, o + 5, o + 1); // north (-z)
        d.tri2(o + 1, o + 5, o + 6, o + 1, o + 6, o + 2); // east (+x)
        d.tri2(o + 2, o + 6, o + 7, o + 2, o + 7, o + 3); // south (+z)
        d.tri2(o + 3, o + 7, o + 4, o + 3, o + 4, o + 0); // west (-x)
      }
      d.pipeSync(); d.combine(COMBINE.TEX_PRIM_FOG);
      for (let m = 0; m < n; m += 2) {
        const o = m * 8;
        if (m + 1 < n) d.tri2(o + 4, o + 7, o + 6, o + 4, o + 6, o + 5).tri2(o + 12, o + 15, o + 14, o + 12, o + 14, o + 13);
        else d.tri2(o + 4, o + 7, o + 6, o + 4, o + 6, o + 5); // roof
      }
    }
    endList();
    ctx.boxVerts.push({ name, boxes });
    return at;
  };
  ctx.boxVerts = [];
  const lx = (x) => toU(x - (x0 + side / 2)), lz = (z) => toU(z - (z0 + side / 2));
  if (finest) {
    for (let k = 0; k < 64; k++) {
      const gi = Math.round((x0 - ctx.X0) / R) + (k & 7), gj = Math.round((z0 - ctx.Z0) / R) + (k >> 3);
      const boxes = ctx.regionBoxes(gi, gj);
      for (const b of boxes) maxY = Math.max(maxY, b.top);
      hdr.region[k] = boxList(boxes, `rb${k}`);
    }
  } else {
    const boxes = ctx.tileBoxes(x0, z0, side);
    for (const b of boxes) maxY = Math.max(maxY, b.top);
    hdr.boxes = boxList(boxes, 'tb');
  }
  // data: vertices, palettes, textures
  for (let q = 0; q < 4; q++) {
    seg.align(16).label(`v${q}`);
    for (let r = 0; r <= 4; r++) for (let c = 0; c <= 4; c++) {
      const gc = (q & 1) * 4 + c, gr = (q >> 1) * 4 + r;
      const x = x0 + (gc * side) / 8, z = z0 + (gr * side) / 8;
      seg.s16(lx(x)).s16(s16(H[gr * 9 + gc] / unit)).s16(lz(z)).u16(0).s16((c * 31 * 32) / 4).s16((r * 31 * 32) / 4).u8(255).u8(255).u8(255).u8(255);
    }
  }
  for (const { name, boxes } of ctx.boxVerts) {
    seg.align(16).label(`${name}_v`);
    for (const b of boxes) {
      const yb = s16(b.base / unit), yt = s16(b.top / unit);
      const cb = b.color.map((v) => clamp(Math.round(v * 0.55), 0, 255)), ct = b.color.map((v) => clamp(Math.round(v * 1.0), 0, 255));
      const corners = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]];
      // (s, t: the photo quadrant's texels, 31 steps over side / 2, as the ground's vertices)
      const qx0 = x0 + (b.q & 1) * side / 2, qz0 = z0 + (b.q >> 1) * side / 2, st = (v, o) => s16(((v - o) / (side / 2)) * 31 * 32);
      for (const [y, c] of [[yb, cb], [yt, ct]]) for (const [x, z] of corners) seg.s16(lx(x)).s16(y).s16(lz(z)).u16(0).s16(st(x, qx0)).s16(st(z, qz0)).u8(c[0]).u8(c[1]).u8(c[2]).u8(255);
    }
  }
  for (let q = 0; q < 4; q++) {
    seg.align(16).label(`pal${q}`);
    for (let k = 0; k < 16; k++) seg.u16(quads[q].palette[k] || 1);
    seg.align(16).label(`tex${q}`);
    const ix = quads[q].index;
    for (let k = 0; k < 512; k++) seg.u8(((ix[2 * k] & 15) << 4) | (ix[2 * k + 1] & 15));
  }
  seg.align(16);
  const bytes = seg.done();
  const dv = new DataView(bytes.buffer);
  dv.setUint32(0, hdr.ground); dv.setUint32(4, hdr.boxes);
  if (finest) for (let k = 0; k < 64; k++) dv.setUint32(8 + 4 * k, hdr.region[k]);
  return { bytes, minY, maxY };
}

// ------------------------------------------------------------------ the whole thing
export function buildContinuous({ tiles, worldBBox, core, log = () => {}, opts = {} }) {
  const t0 = Date.now();
  const sampler = makeSampler(tiles, core.frame, worldBBox);
  const cw = core.world;
  if (cw.regionSize !== R) throw new Error('continuous world: region size must be 8192');
  const Y = (a) => (a - core.ref) * core.vscale + core.y0;
  // the big grid around the core, inside the fetched area
  const [wx0, wz0] = core.frame.toLocal(worldBBox.west, worldBBox.north).map((v) => v * 100);
  const [wx1, wz1] = core.frame.toLocal(worldBBox.east, worldBBox.south).map((v) => v * 100);
  const coreX0 = cw.x0, coreZ0 = cw.z0, coreX1 = cw.x0 + cw.nx * R, coreZ1 = cw.z0 + cw.nz * R;
  const ci = Math.floor((coreX0 - wx0) / R), cj = Math.floor((coreZ0 - wz0) / R);
  const ce = Math.floor((wx1 - coreX1) / R), cs = Math.floor((wz1 - coreZ1) / R);
  const lim = opts.maxRegions ?? 255;
  const coreI = Math.min(ci, lim), coreJ = Math.min(cj, lim);
  const NX = coreI + cw.nx + Math.min(ce, lim), NZ = coreJ + cw.nz + Math.min(cs, lim);
  const X0 = coreX0 - coreI * R, Z0 = coreZ0 - coreJ * R;
  log(`continuous world: ${NX} x ${NZ} regions (${(NX * R / 100000).toFixed(2)} x ${(NZ * R / 100000).toFixed(2)} km), core ${cw.nx} x ${cw.nz} at (${coreI}, ${coreJ})`);
  const inCore = (x, z) => x >= coreX0 && x < coreX1 && z >= coreZ0 && z < coreZ1;
  const regions = new Array(NX * NZ);
  const isCore = (i, j) => i >= coreI && i < coreI + cw.nx && j >= coreJ && j < coreJ + cw.nz;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    regions[j * NX + i] = isCore(i, j) ? null : { i, j, x0: X0 + i * R, z0: Z0 + j * R, cx: X0 + (i + 0.5) * R, cz: Z0 + (j + 0.5) * R, buildings: [], roads: [], trees: [], objects: [], waterBoxes: [], waterMask: new Array(8).fill(0), waterY: -32000 };
  }
  const regionAt = (x, z) => { const i = Math.floor((x - X0) / R), j = Math.floor((z - Z0) / R); return i >= 0 && j >= 0 && i < NX && j < NZ ? regions[j * NX + i] : null; };

  // ---- water and tree rasters (1024-unit cells)
  const GX = NX * 8, GZ = NZ * 8;
  const waterLevel = new Float32Array(GX * GZ).fill(NaN);
  const treeCell = new Uint8Array(GX * GZ);
  const waterPolys = [], treePolys = [];
  for (const t of tiles) {
    for (const w of t.scene.water || []) {
      if (!w.outline || w.outline.length < 3) continue;
      waterPolys.push({ rings: [w.outline, ...(w.holes || [])].map((r) => r.map(([x, z]) => sampler.toCore(t, x, z))), level: w.level + t.base });
    }
    for (const lc of t.scene.landcover || []) {
      if (!/tree|wood|forest|park/.test(`${lc.cls} ${lc.kind}`) || !lc.outline) continue;
      treePolys.push({ rings: [lc.outline, ...(lc.holes || [])].map((r) => r.map(([x, z]) => sampler.toCore(t, x, z))) });
    }
  }
  rasterize(waterPolys, X0, Z0, GX, GZ, CELL, (k, p) => { if (!(waterLevel[k] >= p.level)) waterLevel[k] = p.level; });
  rasterize(treePolys, X0, Z0, GX, GZ, CELL, (k) => { treeCell[k] = 1; });
  log(`water: ${waterPolys.length} polygons, trees: ${treePolys.length} areas (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- heights, water cells, textures
  let texRegions = 0;
  for (const reg of regions) {
    if (!reg) continue;
    const h = new Array(81);
    for (let r = 0; r <= 8; r++) for (let c = 0; c <= 8; c++) h[r * 9 + c] = Y(sampler.alt(reg.x0 + c * CELL, reg.z0 + r * CELL));
    let wl = -Infinity;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const k = (reg.j * 8 + r) * GX + reg.i * 8 + c;
      if (waterLevel[k] === waterLevel[k]) { reg.waterMask[r] |= 1 << c; wl = Math.max(wl, waterLevel[k]); }
    }
    if (wl > -Infinity) {
      reg.waterY = s16(Y(wl));
      for (let r = 0; r <= 8; r++) for (let c = 0; c <= 8; c++) {
        const wet = [[r - 1, c - 1], [r - 1, c], [r, c - 1], [r, c]].some(([rr, cc]) => rr >= 0 && cc >= 0 && rr < 8 && cc < 8 && (reg.waterMask[rr] & (1 << cc)));
        if (wet) h[r * 9 + c] = Math.min(h[r * 9 + c], reg.waterY - 350);
      }
      // water boxes: runs of each row, merged down while identical
      const rows = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8;) {
        if (!(reg.waterMask[r] & (1 << c))) { c++; continue; }
        let c1 = c; while (c1 < 8 && (reg.waterMask[r] & (1 << c1))) c1++;
        const prev = rows.find((b) => b.c0 === c && b.c1 === c1 && b.r1 === r);
        if (prev) prev.r1 = r + 1; else rows.push({ c0: c, c1, r0: r, r1: r + 1 });
        c = c1;
      }
      for (const b of rows.slice(0, 16)) reg.waterBoxes.push([b.c0 * CELL - R / 2, b.r0 * CELL - R / 2, b.c1 * CELL - R / 2, b.r1 * CELL - R / 2, reg.waterY, 0]);
    }
    reg.h = h.map(s16);
    if (opts.textures !== false) {
      // (fine ground near the core, one texture a region farther out: opts.fineRadius regions)
      const dc = Math.max(coreI - reg.i, reg.i - (coreI + cw.nx - 1), coreJ - reg.j, reg.j - (coreJ + cw.nz - 1), 0);
      reg.tex = texQuadrants(sampler, reg.x0, reg.z0, dc > (opts.fineRadius ?? 6));
      texRegions++;
    }
  }
  log(`heights + ground textures: ${texRegions} regions (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- buildings
  let nB = 0, dropB = 0;
  const allB = [];
  for (const t of tiles) for (const b of t.scene.buildings || []) {
    if (!b.outline || b.outline.length < 3 || !(b.height > 0)) continue;
    let ring = b.outline.map(([x, z]) => sampler.toCore(t, x, z));
    let cx = 0, cz = 0; for (const p of ring) { cx += p[0]; cz += p[1]; } cx /= ring.length; cz /= ring.length;
    if (inCore(cx, cz)) continue;
    const reg = regionAt(cx, cz);
    if (!reg) continue;
    if (Math.abs(area2(ring)) / 2 < 40000) continue; // (< 4 m2)
    let tol = 50;
    ring = simplify(ring, tol);
    while (ring.length > 24) { tol *= 1.6; ring = simplify(ring, tol); }
    if (ring.length < 3) continue;
    if (area2(ring) > 0) ring.reverse();
    const top = Math.min(31000, Y(b.base + t.base) + b.height * core.vscale);
    const kind = String(b.kind || '');
    const style = b.height > 60 ? 0 : /apartments|residential|house|terrace|dormitory/.test(kind) ? 1 : /office|commercial|retail|hotel|civic|public|hospital|school|university/.test(kind) ? 2 : (hash(nB) < 0.5 ? 1 : 3);
    const wall = b.wallColor || [200, 195, 185], roof = b.roofColor || [120, 118, 115];
    const bl = { ring, top, style, wall, roof, reg, cx, cz, h: b.height };
    allB.push(bl);
    nB++;
  }
  for (const bl of allB) {
    const reg = bl.reg;
    const pts = bl.ring.map(([x, z]) => [s16(x - reg.cx), s16(z - reg.cz)]);
    let by = Infinity;
    for (const p of pts) by = Math.min(by, terrainY(reg.h, p[0], p[1]));
    by = s16(by - 60);
    const ty = s16(Math.max(bl.top, by + 300));
    const quad = (bl.cx >= reg.cx ? 1 : 0) + (bl.cz >= reg.cz ? 2 : 0);
    reg.buildings.push({ pts, tris: triangulate(pts), by, ty, style: bl.style, quad, wall: rgba5551(bl.wall), roof: rgba5551(bl.roof), area: Math.abs(area2(pts)) / 2 * (bl.top - by) });
  }
  log(`buildings: ${nB} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- roads (drivable, not in tunnels); bridges become decks over chains of bridge ways
  const roadsIn = [];
  for (const t of tiles) for (const r of t.scene.roads || []) {
    if (!DRIVE.has(r.kind) || !r.points || r.points.length < 2 || (r.layer || 0) < 0) continue;
    roadsIn.push({ pts: r.points.map(([x, z]) => sampler.toCore(t, x, z)), width: Math.max(3, r.width || 5) * 100, cls: MAJOR.has(r.kind) ? 0 : 1, bridge: !!r.bridge });
  }
  // bridge chains: endpoints joined within 1 m
  {
    const key = (p) => `${Math.round(p[0] / 100)},${Math.round(p[1] / 100)}`;
    const br = roadsIn.filter((r) => r.bridge);
    const parent = br.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const ends = new Map();
    br.forEach((r, i) => { for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) { const k = key(p); if (ends.has(k)) parent[find(i)] = find(ends.get(k)); else ends.set(k, i); } });
    const groups = new Map();
    br.forEach((r, i) => { const g = find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
    const groundY = (p) => Y(sampler.alt(p[0], p[1]));
    const wetAt = (p) => { const c = Math.floor((p[0] - X0) / CELL), r = Math.floor((p[1] - Z0) / CELL); return c >= 0 && r >= 0 && c < GX && r < GZ && waterLevel[r * GX + c] === waterLevel[r * GX + c]; };
    for (const rs of groups.values()) {
      // the chain's two far ends (degree-1 endpoints), else its box diagonal
      const deg = new Map();
      for (const r of rs) for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) { const k = key(p); deg.set(k, (deg.get(k) || 0) + 1); }
      const loose = [];
      for (const r of rs) for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) if (deg.get(key(p)) === 1) loose.push(p);
      let A = loose[0] || rs[0].pts[0], B = loose[0] || rs[0].pts[rs[0].pts.length - 1];
      let far = -1;
      for (const p of loose) for (const q of loose) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d > far) { far = d; A = p; B = q; } }
      const L = Math.max(1, Math.hypot(B[0] - A[0], B[1] - A[1]));
      const yA = groundY(A), yB = groundY(B);
      const wet = rs.some((r) => r.pts.some(wetAt));
      const rise = wet ? Math.min(0.06 * L, 4000) : Math.min(0.02 * L, 500);
      for (const r of rs) {
        r.ys = r.pts.map((p) => {
          const tt = clamp(((p[0] - A[0]) * (B[0] - A[0]) + (p[1] - A[1]) * (B[1] - A[1])) / (L * L), 0, 1);
          return Math.max(yA + (yB - yA) * tt + rise * Math.sin(Math.PI * tt), groundY(p) + (wet ? 150 : 0));
        });
      }
    }
  }
  let nRoadPieces = 0;
  for (const r of roadsIn) {
    // resample to <= 1024 units a segment (the ground is followed), then pieces of <= 8 points
    const pts = [], ys = r.ys ? [] : null;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const p = r.pts[k], q = r.pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1024));
      for (let s = 0; s < n; s++) {
        pts.push([p[0] + ((q[0] - p[0]) * s) / n, p[1] + ((q[1] - p[1]) * s) / n]);
        if (ys) ys.push(r.ys[k] + ((r.ys[k + 1] - r.ys[k]) * s) / n);
      }
    }
    pts.push(r.pts[r.pts.length - 1]); if (ys) ys.push(r.ys[r.ys.length - 1]);
    for (let a = 0; a + 1 < pts.length; a += 7) {
      const b = Math.min(pts.length - 1, a + 7);
      const mid = pts[(a + b) >> 1];
      if (inCore(mid[0], mid[1])) continue;
      const reg = regionAt(mid[0], mid[1]);
      if (!reg) continue;
      reg.roads.push({ pts: pts.slice(a, b + 1).map(([x, z]) => [s16(x - reg.cx), s16(z - reg.cz)]), ys: ys ? ys.slice(a, b + 1).map(s16) : null, width: Math.min(r.width, 2000), cls: r.cls });
      nRoadPieces++;
    }
  }
  for (const reg of regions) if (reg) reg.roads.sort((a, b) => a.cls - b.cls);
  log(`roads: ${roadsIn.length} ways -> ${nRoadPieces} pieces (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- trees: mapped ones, and woods / parks scattered
  for (const t of tiles) for (const tr of t.scene.trees || []) {
    const [x, z] = sampler.toCore(t, tr.x, tr.z);
    if (inCore(x, z)) continue;
    const reg = regionAt(x, z);
    if (reg && reg.trees.length < 40) reg.trees.push({ x: s16(x - reg.cx), z: s16(z - reg.cz), h: clamp(Math.round(((tr.height || 9) * 100) / 16), 20, 200), kind: reg.trees.length & 1 });
  }
  for (const reg of regions) {
    if (!reg) continue;
    for (let r = 0; r < 8 && reg.trees.length < 40; r++) for (let c = 0; c < 8 && reg.trees.length < 40; c++) {
      const k = (reg.j * 8 + r) * GX + reg.i * 8 + c;
      if (!treeCell[k] || (reg.waterMask[r] & (1 << c))) continue;
      const n = hash(reg.i * 8 + c, reg.j * 8 + r) < 0.5 ? 1 : 2;
      for (let m = 0; m < n && reg.trees.length < 40; m++) {
        const x = c * CELL - R / 2 + (0.15 + 0.7 * hash(k, m)) * CELL, z = r * CELL - R / 2 + (0.15 + 0.7 * hash(m, k)) * CELL;
        // (not inside a building)
        if (reg.buildings.some((b) => pip(x, z, b.pts))) continue;
        reg.trees.push({ x: s16(x), z: s16(z), h: clamp(Math.round((800 + 900 * hash(k + 7, m)) / 16), 20, 200), kind: m & 1 });
      }
    }
  }

  // ---- objects: a parked car on some streets, a line of coins on others
  let objectTotal = core.objectTotal, carVariants = 0;
  for (const reg of regions) {
    if (!reg) continue;
    const road = reg.roads.find((r) => !r.ys && r.pts.length >= 2);
    if (!road) continue;
    const p = road.pts[0], q = road.pts[1], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1;
    const u = hash(reg.i, reg.j);
    if (u < 0.3) {
      const off = road.width / 2 - 120;
      const x = p[0] + dx * 0.5 - (dz / L) * off, z = p[1] + dz * 0.5 + (dx / L) * off;
      const colour = Math.floor(hash(reg.j, reg.i) * 8) & 7;
      carVariants |= 1 << colour;
      reg.objects.push({ type: 1, x: s16(x), y: s16(terrainY(reg.h, x, z) + 20), z: s16(z), yaw: s16(Math.round((Math.atan2(dx, dz) * 32768) / Math.PI)), param: colour });
    } else if (u < 0.5) {
      for (let k = 0; k < 5; k++) {
        const x = p[0] + (dx * (k + 0.5)) / 5, z = p[1] + (dz * (k + 0.5)) / 5;
        reg.objects.push({ type: 2, x: s16(x), y: s16(terrainY(reg.h, x, z) + 120), z: s16(z), yaw: 0, param: 0 });
      }
    }
  }
  for (const reg of regions) if (reg) { reg.objBase = objectTotal; objectTotal += reg.objects.length; }
  if (objectTotal > 65535) throw new Error('continuous world: too many objects');

  // ---- per region: the bounds the base allocates by (trim the heaviest regions to the draw budget)
  const drawBudget = opts.drawBudget ?? 56 * 1024;
  let trimmed = 0;
  for (const reg of regions) {
    if (!reg) continue;
    // (sort: quadrant, then style -- the base draws them in this order)
    reg.buildings.sort((a, b) => a.quad - b.quad || a.style - b.style);
    while (drawBytes(reg) > drawBudget) {
      if (reg.trees.length > 8) { reg.trees.length -= 8; continue; }
      // the smallest building goes
      let mi = 0; for (let k = 1; k < reg.buildings.length; k++) if (reg.buildings[k].area < reg.buildings[mi].area) mi = k;
      if (!reg.buildings.length) break;
      reg.buildings.splice(mi, 1); trimmed++;
    }
    const tris = collisionOf(reg);
    reg.surfaces = tris.length;
    reg.cellNodes = Math.ceil(tris.reduce((a, t) => a + cellNodesOf(t[0], t[1], t[2]), 0) * 1.08) + 64;
    reg.drawBytes = drawBytes(reg);
    let nv = 81, nt = 128;
    for (const b of reg.buildings) { nv += 2 * b.pts.length; nt += 3 * b.pts.length - 2; }
    for (const r of reg.roads) if (r.ys) { nv += 2 * r.pts.length; nt += 2 * (r.pts.length - 1); }
    reg.colBytes = 16 + ((6 * nv + 3) & ~3) + 8 * nt + 12 * reg.objects.length + 12 * reg.waterBoxes.length;
    reg.surfaces = Math.max(reg.surfaces, nt);
  }
  if (trimmed) log(`draw budget ${drawBudget}: ${trimmed} small buildings left out of the densest regions`);

  // window maxima over the big grid (the core's regions with theirs)
  const coreReg = (i, j) => core.regions[(j - coreJ) * cw.nx + (i - coreI)];
  const val = (i, j, f, fc) => { if (i < 0 || j < 0 || i >= NX || j >= NZ) return 0; const r = regions[j * NX + i]; return r ? f(r) : fc(coreReg(i, j)); };
  const winMax = (f, fc) => { let m = 0; for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) s += val(i + a, j + b, f, fc); m = Math.max(m, s); } return m; };
  const maxWindowSurfaces = winMax((r) => r.surfaces, (c) => c.surfaceCount);
  const maxWindowNodes = winMax((r) => r.cellNodes, (c) => c.cellNodes);
  const maxWindowObjects = winMax((r) => r.objects.length, (c) => c.objectCount);
  let maxDraw = 0, maxCol = 0;
  for (const r of regions) if (r) { maxDraw = Math.max(maxDraw, r.drawBytes); maxCol = Math.max(maxCol, r.colBytes); }

  // ---- encode the records
  const res = residentTextures();
  const recs = [];
  let recBytes = 0, recMax = 0;
  for (const reg of regions) {
    if (!reg) continue;
    const b = encodeRecord(reg);
    // (self-check: the base reads it back as it was meant, within the draw bound)
    const need = readRecord(b);
    if (need !== reg.drawBytes || need > maxDraw) throw new Error(`region ${reg.i},${reg.j}: the base would need ${need} draw bytes (compiled ${reg.drawBytes}, max ${maxDraw})`);
    reg.rec = b; recBytes += b.length; recMax = Math.max(recMax, b.length);
  }
  log(`records: ${(recBytes / 1048576).toFixed(1)} MB, biggest ${recMax} B; draw <= ${maxDraw} B, collision <= ${maxCol} B; window surfaces ${maxWindowSurfaces}, nodes ${maxWindowNodes}, objects ${maxWindowObjects} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- the far layer
  const far = opts.far === false ? null : buildFar({ regions, NX, NZ, X0, Z0, sampler, Y, waterLevel, GX, GZ, allB, core, log, coreI, coreJ, opts });

  // ---- layout: header, table, resident, records, far table, far pages
  const out = new Segment(0, 1 << 22);
  out.zeros(0x60);
  const tableAt = out.n;
  out.zeros(NX * NZ * 8);
  out.align(16);
  const resAt = out.n;
  out.bytes(res);
  for (const reg of regions) {
    if (!reg) continue;
    out.align(16);
    reg.recAt = out.n;
    out.bytes(reg.rec);
  }
  for (const reg of regions) {
    if (!reg) continue;
    const o = tableAt + 8 * (reg.j * NX + reg.i);
    out.put32(o, reg.recAt).put16(o + 4, reg.rec.length / 16).put16(o + 6, reg.objBase);
  }
  let farAt = 0;
  if (far) {
    out.align(16);
    farAt = out.n;
    out.zeros(32 * far.tiles.length);
    for (const t of far.tiles) {
      if (!t.page) continue;
      out.align(16);
      t.rom = out.n;
      out.bytes(t.page.bytes);
    }
    for (const [k, t] of far.tiles.entries()) {
      const o = farAt + 32 * k;
      out.put32(o, t.page ? t.rom : 0).put16(o + 4, t.page ? t.page.bytes.length / 16 : 0);
      out.buf[o + 6] = t.level; out.buf[o + 7] = 0;
      out.put16(o + 8, t.i).put16(o + 10, t.j).put16(o + 12, s16(t.minY)).put16(o + 14, s16(t.maxY));
      for (let c = 0; c < 4; c++) out.put16(o + 16 + 2 * c, t.child[c] || 0);
      out.put32(o + 24, t.finest && t.page ? 8 : 0);
    }
  }
  // extras (opts.extras: [{ slot, build(ctx) -> Uint8Array }]): blocks other modules make from the same model
  // (cwmap.js: the map, header 0x50; cwlife.js: street life, header 0x4C), 16-aligned after the far pages; the
  // header's u32 at `slot` = the block's offset from the blob's start (0: none)
  const extraAt = {};
  for (const ex of opts.extras || []) {
    const t1 = Date.now();
    const b = ex.build({ regions, NX, NZ, X0, Z0, R, CELL, coreI, coreJ, core, sampler, Y, tiles, waterLevel, log });
    if (!b || !b.length) continue;
    out.align(16);
    extraAt[ex.slot] = out.n;
    out.bytes(b);
    log(`${ex.name || 'extra'} at header 0x${ex.slot.toString(16)}: ${(b.length / 1024).toFixed(0)} KB (${((Date.now() - t1) / 1000).toFixed(0)} s)`);
  }
  out.align(16);
  const bytes = out.done();
  return {
    bytes, NX, NZ, X0, Z0, coreI, coreJ, tableAt, resAt, resBytes: res.length, recMax, farAt, far,
    maxDraw, maxCol, maxWindowSurfaces, maxWindowNodes, maxWindowObjects, objectTotal, carVariants,
    stats: { regions: regions.filter(Boolean).length, buildings: nB, roadPieces: nRoadPieces, recBytes, farBytes: far ? far.bytes : 0, seconds: (Date.now() - t0) / 1000 },
    // the header the caller completes with its blob offset base (offsets in it are relative to this extension)
    header(base, fogColor, farCacheKB) {
      const h = new Segment(0, 0x60);
      h.bytes(new TextEncoder().encode('E64C')).u16(CW_VERSION).u16(NX).u16(NZ).s16(coreI).s16(coreJ).u16(Math.ceil(recMax / 16));
      h.u32(X0).u32(Z0).u32(base + tableAt).u32(base + resAt).u32(res.length);
      h.u32(far ? base + farAt : 0).u16(far ? far.tiles.length : 0).u16(far ? far.roots : 0).u16(far ? far.rootsX : 0).u16(far ? Math.ceil(far.maxPage / 16) : 0);
      h.u32(far ? far.x0 : 0).u32(far ? far.z0 : 0).u32(far ? far.rootSize : 0);
      h.u8(far ? far.levels : 0).u8(0).u16(farCacheKB);
      h.u8(fogColor[0]).u8(fogColor[1]).u8(fogColor[2]).u8(255);
      h.u32(opts.hazeNear ?? 250000).u32(opts.hazeFar ?? 1300000);
      for (const slot of [0x4C, 0x50, 0x54, 0x58, 0x5C]) h.u32(extraAt[slot] != null ? base + extraAt[slot] : 0);
      return h.done();
    },
  };
}

export function buildFar({ regions, NX, NZ, X0, Z0, sampler, Y, waterLevel, GX, GZ, allB, core, log, coreI, coreJ, opts }) {
  const t0 = Date.now();
  const nfx = Math.ceil(NX / 8), nfz = Math.ceil(NZ / 8);
  const levels = 1 + Math.ceil(Math.log2(Math.max(nfx, nfz, 1)));
  const rootSize = FAR_FINEST * 2 ** (levels - 1);
  // heights: the ground, water flat at its level
  const farY = (x, z) => {
    const c = Math.floor((x - X0) / CELL), r = Math.floor((z - Z0) / CELL);
    const wl = c >= 0 && r >= 0 && c < GX && r < GZ ? waterLevel[r * GX + c] : NaN;
    return wl === wl ? Y(wl) : Y(sampler.alt(x, z));
  };
  // building mass on a 20 m raster (4 x 4 cells a region): coverage and the covering tops
  const MC = R / 4, MX = NX * 4, MZ = NZ * 4;
  const cover = new Float32Array(MX * MZ), topSum = new Float32Array(MX * MZ), colSum = new Float32Array(MX * MZ * 3);
  const SUB = 400; // (4 m samples)
  for (const b of allB) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of b.ring) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    for (let z = Math.floor(z0 / SUB) * SUB + SUB / 2; z < z1; z += SUB) for (let x = Math.floor(x0 / SUB) * SUB + SUB / 2; x < x1; x += SUB) {
      if (!pip(x, z, b.ring)) continue;
      const c = Math.floor((x - X0) / MC), r = Math.floor((z - Z0) / MC);
      if (c < 0 || r < 0 || c >= MX || r >= MZ) continue;
      const k = r * MX + c, w = (SUB * SUB) / (MC * MC);
      cover[k] += w; topSum[k] += w * b.top;
      colSum[3 * k] += w * (b.roof[0] * 0.5 + b.wall[0] * 0.5); colSum[3 * k + 1] += w * (b.roof[1] * 0.5 + b.wall[1] * 0.5); colSum[3 * k + 2] += w * (b.roof[2] * 0.5 + b.wall[2] * 0.5);
    }
  }
  const massAt = (c, r) => {
    const k = r * MX + c;
    if (c < 0 || r < 0 || c >= MX || r >= MZ || cover[k] < 0.25) return null;
    return { top: topSum[k] / cover[k], cover: Math.min(1, cover[k]), color: [colSum[3 * k] / cover[k], colSum[3 * k + 1] / cover[k], colSum[3 * k + 2] / cover[k]] };
  };
  const ground = (x, z) => Y(sampler.alt(x, z));
  // a region's boxes: its 4 x 4 mass cells, merged along rows with similar tops
  const regionBoxes = (gi, gj) => {
    if (gi < 0 || gj < 0 || gi >= NX || gj >= NZ) return [];
    const boxes = [];
    for (let r = 0; r < 4; r++) {
      let run = null;
      for (let c = 0; c <= 4; c++) {
        const m = c < 4 ? massAt(gi * 4 + c, gj * 4 + r) : null;
        const x = X0 + gi * R + c * MC, z = Z0 + gj * R + r * MC;
        if (m && m.top - ground(x + MC / 2, z + MC / 2) > 500 && run && Math.abs(m.top - run.top) < run.top * 0.08 + 300) { run.x1 = x + MC; run.n++; run.top = (run.top * (run.n - 1) + m.top) / run.n; continue; }
        if (run) boxes.push(run);
        run = null;
        if (m && m.top - ground(x + MC / 2, z + MC / 2) > 500) {
          const inset = (MC * (1 - Math.sqrt(m.cover))) / 2;
          run = { x0: x + inset, x1: x + MC - inset, z0: z + inset, z1: z + MC - inset, top: m.top, n: 1, color: m.color };
        }
      }
    }
    for (const b of boxes) b.base = Math.min(ground(b.x0, b.z0), ground(b.x1, b.z1)) - 200;
    return boxes.sort((a, b) => (b.x1 - b.x0) * (b.z1 - b.z0) * b.top - (a.x1 - a.x0) * (a.z1 - a.z0) * a.top).slice(0, opts.farBoxes ?? 4);
  };
  // a coarse tile's boxes: its 8 x 8 cells, where tall buildings stand (only the skyline matters from afar)
  const tileBoxes = (x0, z0, side) => {
    const boxes = [], cell = side / 8, per = Math.round(cell / MC);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      let n = 0, top = 0, cov = 0; const col = [0, 0, 0];
      const mc0 = Math.round((x0 + c * cell - X0) / MC), mr0 = Math.round((z0 + r * cell - Z0) / MC);
      for (let b = 0; b < per; b++) for (let a = 0; a < per; a++) {
        const m = massAt(mc0 + a, mr0 + b);
        if (!m) continue;
        n++; cov += m.cover; top += m.top * m.cover; col[0] += m.color[0] * m.cover; col[1] += m.color[1] * m.cover; col[2] += m.color[2] * m.cover;
      }
      if (!n) continue;
      const frac = cov / (per * per), avgTop = top / cov;
      const gy = ground(x0 + (c + 0.5) * cell, z0 + (r + 0.5) * cell);
      // (only the towers' clusters: from afar a block of 20 m houses is the photo's business, a box of it a slab)
      if (avgTop - gy < 6000 || frac < 0.12) continue;
      const inset = (cell * (1 - Math.sqrt(frac))) / 2;
      boxes.push({ x0: x0 + c * cell + inset, x1: x0 + (c + 1) * cell - inset, z0: z0 + r * cell + inset, z1: z0 + (r + 1) * cell - inset, top: avgTop, base: gy - 300, color: col.map((v) => v / cov) });
    }
    return boxes;
  };
  const ctx = { sampler, farY, regionBoxes, tileBoxes, X0, Z0 };
  // the tiles, level by level (roots first; children are indices)
  const tiles = [];
  const index = new Map();
  for (let l = 0; l < levels; l++) {
    const side = rootSize / 2 ** l, n = Math.ceil((NX * R) / side), m = Math.ceil((NZ * R) / side);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const t = { level: l, i, j, side, x0: X0 + i * side, z0: Z0 + j * side, finest: l === levels - 1, child: [0, 0, 0, 0] };
      index.set(`${l},${i},${j}`, tiles.length);
      tiles.push(t);
    }
  }
  let bytes = 0, maxPage = 0;
  for (const t of tiles) {
    const p = farPage(t, ctx);
    t.page = p;
    if (p) { t.minY = p.minY; t.maxY = p.maxY; bytes += p.bytes.length; maxPage = Math.max(maxPage, p.bytes.length); }
    else { t.minY = 0; t.maxY = 0; }
    if (t.level + 1 < levels) {
      for (let c = 0; c < 4; c++) {
        const k = index.get(`${t.level + 1},${2 * t.i + (c & 1)},${2 * t.j + (c >> 1)}`);
        t.child[c] = k ?? 0;
      }
    }
  }
  // a parent's height range covers its children's (the quadtree's culling boxes)
  for (let k = tiles.length - 1; k >= 0; k--) {
    const t = tiles[k];
    for (const c of t.child) if (c && tiles[c].page) { t.minY = Math.min(t.minY, tiles[c].minY); t.maxY = Math.max(t.maxY, tiles[c].maxY); }
  }
  const roots = tiles.filter((t) => t.level === 0).length;
  log(`far layer: ${levels} levels, ${tiles.length} tiles (${roots} roots), ${(bytes / 1048576).toFixed(2)} MB, biggest page ${maxPage} B (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  return { tiles, levels, roots, rootsX: Math.ceil((NX * R) / rootSize), rootSize, x0: X0, z0: Z0, maxPage, bytes };
}
