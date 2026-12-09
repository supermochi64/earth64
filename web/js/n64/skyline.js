// The skyline (docs/CONTINUOUS_WORLD.md "Skyline"): what must be seen from far away in a seamless world (v4) --
// the landmark models' far tier and the tallest buildings as plain prisms -- in one small block the base keeps in
// RAM and draws in its far pass (e64_cworld.c e64_sky_draw) out to the haze, for the regions the near pass does not
// draw. Vertex colours only (the textures' mean colour folded in): from kilometres away a silhouette in the right
// colours is what reads.
//
//   buildSkyline(model, { x0, z0, R, haze, hazeNear, hazeFar, maxBytes }) -> Uint8Array | null
//
// Layout (big-endian, offsets from the block's start; the base points segment 0x0D at it):
//   0x00 "E64S", u16 version 1, u16 count, u32 hazeNear, u32 hazeFar (world units), u8 haze[4], u32 size (the whole block), u32 pad (0x20)
//   0x20 items[count] (16 bytes): s16 i, j (the region, the world's grid), s32 cx, cz (the item's origin, world
//        units), u32 dl (offset); its vertices are in units of 2 world units from (cx, 0, cz)
//   then display lists and vertices.
import { Segment } from './seg.js';
import { DL, G, COMBINE, RENDER_MODES, RM_FOG_SHADE_A } from './gbi.js';
import { batchTriangles } from './blob.js';
import { unpack } from './texture.js';

export const SKY_UNIT = 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function meanColour(model, mat, cache) {
  if (!mat || !mat.tex) return [255, 255, 255];
  const key = `${mat.tex}|${mat.pal || ''}`;
  if (cache.has(key)) return cache.get(key);
  let c = [200, 200, 200];
  try {
    const t = model.textures.get(mat.tex);
    if (t && t.w && t.h) {
      const pal = mat.pal && model.textures.get(mat.pal) ? model.textures.get(mat.pal).bytes : t.palette;
      const px = unpack({ ...t, palette: pal });
      let r = 0, g = 0, b = 0, n = 0;
      for (let k = 0; k < t.w * t.h; k++) if (px[4 * k + 3] >= 128) { r += px[4 * k]; g += px[4 * k + 1]; b += px[4 * k + 2]; n++; }
      if (n) c = [r / n, g / n, b / n];
    }
  } catch { /* (a format unpack does not know: grey) */ }
  cache.set(key, c);
  return c;
}

function signed(ring) { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; }
function simplifyRing(ring, max) {
  let r = ring.slice();
  while (r.length > max) {
    // drop the vertex whose triangle with its neighbours is smallest
    let bi = 0, ba = Infinity;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length];
      const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (ar < ba) { ba = ar; bi = i; }
    }
    r.splice(bi, 1);
  }
  return r;
}
// ear clipping for a ring of negative signed area (x right, z down: the base's winding)
function earClip(ring) {
  const idx = ring.map((_, i) => i), out = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 2000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = ring[i0], b = ring[i1], c = ring[i2];
      if (cross(a, b, c) >= 0) continue;
      if (idx.some((m) => m !== i0 && m !== i1 && m !== i2 && cross(a, b, ring[m]) < 0 && cross(b, c, ring[m]) < 0 && cross(c, a, ring[m]) < 0)) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) break;
  }
  while (idx.length >= 3) { out.push([idx[0], idx[1], idx[2]]); idx.splice(1, 1); }
  return out;
}

export function buildSkyline(model, { x0, z0, R, haze = [200, 210, 225], hazeNear = 3 * 8192, hazeFar = 16 * 8192, maxBytes = 72 * 1024, maxBuildings = 160, log = () => {} } = {}) {
  const cache = new Map();
  const nx = Math.round((-2 * x0) / R), nz = Math.round((-2 * z0) / R);
  const items = []; // { cx, cz, tris: [[{x,y,z,r,g,b} x3]], height, kind }
  // ---- the landmarks: their far tier (opaque layer), else the mid tier
  const byId = new Map();
  for (const c of model.chunks.values()) {
    const m = /^(lmf|lmm)_(.+)$/.exec(c.name || '');
    if (!m) continue;
    const id = m[2].replace(/_\d+$/, '');
    const e = byId.get(id) || { far: [], mid: [] };
    const list = m[1] === 'lmf' ? e.far : e.mid;
    for (const [mk, tris] of c.groups) {
      const mc = meanColour(model, model.materials.get(mk), cache);
      for (const t of tris) list.push(t.map((v) => ({ x: v.x, y: v.y, z: v.z, r: (v.r * mc[0]) / 255, g: (v.g * mc[1]) / 255, b: (v.b * mc[2]) / 255 })));
    }
    byId.set(id, e);
  }
  for (const [id, e] of byId) {
    const tris = e.far.length ? e.far : e.mid;
    if (!tris.length || tris.length > 1500) continue;
    let x0b = Infinity, x1b = -Infinity, z0b = Infinity, z1b = -Infinity, y1 = -Infinity, y0 = Infinity;
    for (const t of tris) for (const v of t) { x0b = Math.min(x0b, v.x); x1b = Math.max(x1b, v.x); z0b = Math.min(z0b, v.z); z1b = Math.max(z1b, v.z); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    items.push({ kind: 'landmark', id, cx: Math.round((x0b + x1b) / 2), cz: Math.round((z0b + z1b) / 2), tris, height: y1 - y0, prio: 1e9 + (y1 - y0) });
  }
  // ---- the tallest buildings: prisms of their (simplified) footprints
  const blds = (model.skylineBuildings || []).slice().sort((a, b) => b.hM - a.hM).slice(0, maxBuildings);
  for (const b of blds) {
    let ring = simplifyRing(b.outer, 10);
    if (ring.length < 3) continue;
    if (signed(ring) > 0) ring = ring.slice().reverse();
    const wall = b.wall || [190, 185, 178], roof = b.roof || [130, 128, 124];
    const tris = [];
    const n = ring.length;
    for (let e = 0; e < n; e++) {
      const p = ring[e], q = ring[(e + 1) % n];
      // (outward normal of p -> q for a negative-area ring: (-dz, dx))
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1, nxn = -dz / L, nzn = dx / L;
      const k = clamp(0.78 + 0.22 * (nxn * -0.55 + nzn * 0.83), 0.55, 1);
      const cb = { r: wall[0] * k * 0.8, g: wall[1] * k * 0.8, b: wall[2] * k * 0.8 }, ct = { r: wall[0] * k, g: wall[1] * k, b: wall[2] * k };
      const A = { x: p[0], y: b.bottom, z: p[1], ...cb }, B = { x: q[0], y: b.bottom, z: q[1], ...cb };
      const C = { x: q[0], y: b.top, z: q[1], ...ct }, D = { x: p[0], y: b.top, z: p[1], ...ct };
      // (the walls' winding as the near pass's and e64_cworld.c's)
      tris.push([A, B, C], [A, C, D]);
    }
    for (const t of earClip(ring)) tris.push(t.map((i) => ({ x: ring[i][0], y: b.top, z: ring[i][1], r: roof[0], g: roof[1], b: roof[2] })));
    let cx = 0, cz = 0; for (const p of ring) { cx += p[0]; cz += p[1]; }
    items.push({ kind: 'building', cx: Math.round(cx / n), cz: Math.round(cz / n), tris, height: b.top - b.bottom, prio: b.hM });
  }
  if (!items.length) return null;
  items.sort((a, b) => b.prio - a.prio);
  // (the estimate is rough: encode, and drop the least important items until the block fits)
  let limit = items.length;
  for (;;) {
    const r = encode(items.slice(0, limit));
    if (r.bytes.length <= maxBytes || limit <= 1) {
      log(`skyline: ${limit} items (${items.slice(0, limit).filter((x) => x.kind === 'landmark').length} landmarks) in ${r.groups} regions, ${r.bytes.length} bytes${limit < items.length ? `, ${items.length - limit} over the budget left out` : ''}`);
      return r.bytes;
    }
    limit = Math.max(1, Math.floor(limit * Math.min(0.95, maxBytes / r.bytes.length)));
  }

  function encode(chosen) {
  // ---- group by region (one matrix a region in the base), within the byte budget
  const groups = new Map();
  for (const it of chosen) {
    const i = clamp(Math.floor((it.cx - x0) / R), 0, nx - 1), j = clamp(Math.floor((it.cz - z0) / R), 0, nz - 1);
    const k = `${i},${j}`;
    if (!groups.has(k)) groups.set(k, { i, j, cx: x0 + (i + 0.5) * R, cz: z0 + (j + 0.5) * R, tris: [] });
    groups.get(k).tris.push(...it.tris);
  }
  const s = new Segment(0x0D, 1 << 16);
  const d = new DL(s);
  s.zeros(0x20 + 16 * groups.size);
  const list = [...groups.values()];
  for (const g of list) {
    const verts = [], index = new Map();
    const vid = (v) => {
      const x = clamp(Math.round((v.x - g.cx) / SKY_UNIT), -32768, 32767), y = clamp(Math.round(v.y / SKY_UNIT), -32768, 32767), z = clamp(Math.round((v.z - g.cz) / SKY_UNIT), -32768, 32767);
      const c = [v.r, v.g, v.b].map((u) => clamp(Math.round(u), 0, 255));
      const key = `${x},${y},${z},${c}`;
      if (!index.has(key)) { index.set(key, verts.length); verts.push([x, y, z, ...c]); }
      return index.get(key);
    };
    const tris = g.tris.map((t) => t.map(vid)).filter((t) => t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]);
    const batches = batchTriangles(tris, 32);
    s.align(8);
    g.dl = s.n;
    d.pipeSync();
    d.geometryMode(0xFFFFFF, G.ZBUFFER | G.SHADE | G.SHADING_SMOOTH | G.CULL_BACK | G.FOG);
    d.cycleType(true);
    d.renderMode(RM_FOG_SHADE_A, RENDER_MODES[1][1]);
    d.combine(COMBINE.SHADE_PA_FOG);
    d.primColor(255, 255, 255, 255);
    batches.forEach((b, k) => {
      d.vertex(`sv${g.i}_${g.j}_${k}`, 0, b.verts.length, 0);
      for (let t = 0; t < b.tris.length; t += 2) {
        if (t + 1 < b.tris.length) d.tri2(...b.tris[t], ...b.tris[t + 1]); else d.tri1(...b.tris[t]);
      }
    });
    d.pipeSync(); d.combine(COMBINE.SHADE);
    d.geometryMode(0xFFFFFF, G.ZBUFFER | G.SHADE | G.SHADING_SMOOTH | G.CULL_BACK | G.LIGHTING); d.cycleType(false);
    d.renderMode(RENDER_MODES[1][0], RENDER_MODES[1][1]); d.end();
    g.batches = batches; g.verts = verts;
  }
  for (const g of list) {
    g.batches.forEach((b, k) => {
      s.align(16).label(`sv${g.i}_${g.j}_${k}`);
      for (const v of b.verts) { const [x, y, z, r, gg, bb] = g.verts[v]; s.s16(x).s16(y).s16(z).u16(0).u32(0).u8(r).u8(gg).u8(bb).u8(255); }
    });
  }
  s.align(16);
  const bytes = s.done();
  const dv = new DataView(bytes.buffer);
  bytes.set([0x45, 0x36, 0x34, 0x53], 0);
  dv.setUint16(4, 1); dv.setUint16(6, list.length);
  dv.setUint32(8, hazeNear); dv.setUint32(12, hazeFar);
  bytes.set([haze[0], haze[1], haze[2], 255], 16);
  dv.setUint32(0x18, bytes.length);
  list.forEach((g, k) => {
    const o = 0x20 + 16 * k;
    dv.setInt16(o, g.i); dv.setInt16(o + 2, g.j); dv.setInt32(o + 4, g.cx); dv.setInt32(o + 8, g.cz); dv.setUint32(o + 12, g.dl);
  });
  return { bytes, groups: list.length };
  }
}
