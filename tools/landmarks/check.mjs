// In-depth model check of a built landmark asset (the decoded .e64lm, so exactly what the game draws):
// the faults that look like holes or glitches in the game and that a budget lint does not see.
//
//   see-through   a back face the camera looks at while it is the nearest surface: with culling on the game draws
//                 nothing there and the sky (or whatever lies behind) shows through. Found by rendering the near
//                 tier with a triangle-id z-buffer (both sides drawn) from 64 aerial views (4 heights x 16 around)
//                 and 24 eye-level views (1.7 m above the ground plane, looking up at the building) and counting
//                 the pixels where the nearest triangle faces away and is culled. A view whose picture is mostly
//                 back faces has its camera inside something and is skipped. ERROR.
//   pinholes      a sky pixel between two surfaces of almost the same depth (a crack between faces that should
//                 meet). ERROR when many.
//   z-fight       two triangles of the same facing in the same plane (< 6 mm apart) that overlap by area: the
//                 N64's 16-bit z cannot sort them and they flicker. ERROR above 0.05 m2.
//   normals       stored vertex normals that point against the triangle's winding (lit from the wrong side). ERROR.
//   degenerate    zero-area triangles (wasted, and a sign of a broken shape). WARN.
//   layers        alpha (cutout) materials whose texture has no transparent texel and xlu (blended) materials that
//                 are fully opaque: they should be opaque (sorting, fill rate, see-through edges). WARN.
//   floating      parts (vertex-connected pieces, grown by contact) that touch neither the ground nor the rest. WARN.
//   tiers         the same see-through test, aerial only, for the mid tier (seen from 'near' metres out). ERROR.
//
//   node tools/landmarks/check.mjs [ids..] [--png out/look/check] [--quiet]
// build.mjs --check runs it for every model and fails on its errors.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeLandmark } from '../../web/js/n64/lmasset.js';
import { unpack } from '../../web/js/n64/texture.js';
import { encodePng } from '../scene_io.mjs';

const OUT = new URL('../../web/assets/landmarks/', import.meta.url);

// ---- the asset's tier as a flat triangle list in metres
export function tierTris(A, lod = 'near') {
  const q = A.q, T = [];
  for (const m of A.lods[lod] || []) {
    const mat = A.materials[m.mat] || {};
    const P = m.pos, N = m.nrm, I = m.idx;
    for (let i = 0; i < I.length; i += 3) {
      const t = { mat: m.mat, name: mat.name, layer: mat.layer ?? 1, cull: mat.cull !== false, p: [], n: [] };
      for (let k = 0; k < 3; k++) {
        const v = I[i + k];
        t.p.push([P[v * 3] * q, P[v * 3 + 1] * q, P[v * 3 + 2] * q]);
        if (N) t.n.push([N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]);
      }
      const [a, b, c] = t.p;
      const u = sub(b, a), w = sub(c, a);
      t.g = cross(u, w);
      t.area = len(t.g) / 2;
      T.push(t);
    }
  }
  return T;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---- a perspective camera and a triangle-id z-buffer (both faces drawn; the facing is recorded per pixel)
function camera(eye, at, fovDeg, W, H) {
  const f = norm(sub(at, eye));
  let r = cross(f, [0, 1, 0]);
  if (len(r) < 1e-6) r = [1, 0, 0];
  r = norm(r);
  const u = cross(r, f);
  const k = 1 / Math.tan((fovDeg * Math.PI) / 360);
  return { eye, f, r, u, k, W, H };
}
function project(C, p) {
  const d = sub(p, C.eye);
  const z = dot(d, C.f);
  return [(dot(d, C.r) / z) * C.k * (C.W / 2) + C.W / 2, -(dot(d, C.u) / z) * C.k * (C.W / 2) + C.H / 2, z];
}
// near-plane clip (z > zn) of a polygon in camera space
function clipNear(C, pts, zn) {
  const cs = pts.map((p) => { const d = sub(p, C.eye); return [dot(d, C.r), dot(d, C.u), dot(d, C.f)]; });
  const out = [];
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i], b = cs[(i + 1) % cs.length];
    const ia = a[2] > zn, ib = b[2] > zn;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (zn - a[2]) / (b[2] - a[2]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, zn]); }
  }
  return out.map((c) => [(c[0] / c[2]) * C.k * (C.W / 2) + C.W / 2, -(c[1] / c[2]) * C.k * (C.W / 2) + C.H / 2, c[2]]);
}
function render(C, T, ground, keep = null) {
  const { W, H } = C;
  const Z = new Float32Array(W * H).fill(Infinity), ID = new Int32Array(W * H).fill(-1);
  const raster = (s, id) => {
    // s: screen points [x, y, z]; perspective-correct depth via 1/z interpolation
    for (let i = 1; i + 1 < s.length; i++) {
      const a = s[0], b = s[i], c = s[i + 1];
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-9) continue;
      const ia = 1 / a[2], ib = 1 / b[2], ic = 1 / c[2];
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5;
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = 1 / (w0 * ia + w1 * ib + w2 * ic);
          const o = y * W + x;
          if (z < Z[o]) { Z[o] = z; ID[o] = id; }
        }
      }
    }
  };
  // the ground: a two-sided plane at y = 0 (what lies under it is buried in the game)
  if (ground) { const g = 1e4; const s = clipNear(C, [[-g, 0, -g], [g, 0, -g], [g, 0, g], [-g, 0, g]], 0.05); if (s.length >= 3) raster(s, -2); }
  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    if (t.layer === 5 || t.area < 1e-8 || (keep && !keep[i])) continue; // blended (xlu) surfaces neither hide nor show holes
    const s = clipNear(C, t.p, 0.05);
    if (s.length >= 3) raster(s, i);
  }
  return { Z, ID };
}

// ---- the views: around and above the model, and at eye level looking up at it
function views(T, { eye = true } = {}) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of T) for (const p of t.p) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const c = [(lo[0] + hi[0]) / 2, Math.max(0, (lo[1] + hi[1]) / 2), (lo[2] + hi[2]) / 2];
  const R = Math.max(2, Math.hypot(hi[0] - lo[0], Math.max(0, hi[1]) - Math.max(0, lo[1]), hi[2] - lo[2]) / 2);
  const Rh = Math.max(2, Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2);
  const V = [];
  const fov = 50, dist = R / Math.sin((fov * Math.PI) / 360) * 1.02;
  for (const [ei, el] of [8, 25, 50, 82].entries()) {
    for (let a = 0; a < 16; a++) {
      const az = ((a + ei * 0.5) * Math.PI * 2) / 16, e = (el * Math.PI) / 180;
      V.push({ kind: 'aerial', el, az: (az * 180) / Math.PI, eye: [c[0] + Math.cos(az) * Math.cos(e) * dist, c[1] + Math.sin(e) * dist, c[2] + Math.sin(az) * Math.cos(e) * dist], at: c, fov });
    }
  }
  if (eye) {
    // eye level: just outside the bounding circle and part way in (skipped when inside something), looking at the
    // building's middle height (up at cornices, porticoes, overhangs)
    const ht = Math.max(4, hi[1]);
    for (const [ri, rf] of [1.02, 0.7].entries()) {
      for (let a = 0; a < 12; a++) {
        const az = ((a + ri * 0.5) * Math.PI * 2) / 12, r = Rh * rf + 2;
        const e = [c[0] + Math.cos(az) * r, 1.7, c[2] + Math.sin(az) * r];
        V.push({ kind: 'eye', el: 0, az: (az * 180) / Math.PI, r: rf, eye: e, at: [c[0], Math.min(ht * 0.45, 1.7 + r * 0.6), c[2]], fov: 70 });
      }
    }
  }
  return V;
}

// ---- see-through (+ pinholes) over the views
// one view: everything (both sides) and what the game draws (front faces + the unculled); a see-through pixel is one
// whose nearest surface is a culled back face with the nearest drawn surface clearly behind it (or none)
function analyse(C, T) {
  const front = new Uint8Array(T.length), drawn = new Uint8Array(T.length);
  for (let i = 0; i < T.length; i++) { const t = T[i]; front[i] = dot(sub(C.eye, t.p[0]), t.g) > 0 ? 1 : 0; drawn[i] = front[i] || !t.cull ? 1 : 0; }
  const A = render(C, T, true), D = render(C, T, true, drawn);
  const n = C.W * C.H, bad = new Uint8Array(n);
  let geo = 0, bk = 0;
  for (let o = 0; o < n; o++) {
    const id = A.ID[o];
    if (id < 0) continue;
    geo++;
    if (front[id] || drawn[id]) continue; // (unculled cut-outs seen from behind are fine)
    bk++;
    if (D.Z[o] - A.Z[o] > Math.max(0.03, 0.004 * A.Z[o])) bad[o] = 1;
  }
  return { A, D, bad, inside: geo > 0 && bk / geo > 0.3 };
}

// sky pixels (nothing drawn, nothing at all) between two drawn surfaces of almost the same depth that meet (a vertex
// of one within 2 cm of the other's edges): cracks (T-junctions, quantised slivers, faces that stop short)
function segDist(p, a, b) {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
}
const meetCache = new WeakMap();
function meet(T, i, j) {
  if (i === j) return true;
  let m = meetCache.get(T); if (!m) meetCache.set(T, (m = new Map()));
  const k = i < j ? i * 1e6 + j : j * 1e6 + i;
  if (m.has(k)) return m.get(k);
  const a = T[i].p, b = T[j].p;
  let r = false;
  for (const [P, Q] of [[a, b], [b, a]]) for (const p of P) for (let e = 0; e < 3 && !r; e++) if (segDist(p, Q[e], Q[(e + 1) % 3]) < 0.02) r = true;
  m.set(k, r);
  return r;
}
function pinholes(A, D, size, T) {
  const out = [], Z = D.Z, ID = D.ID;
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const o = y * size + x;
    if (ID[o] !== -1 || A.ID[o] !== -1) continue;
    const pair = (a, b) => ID[a] >= 0 && ID[b] >= 0 && Math.abs(Z[a] - Z[b]) < 0.02 * Math.min(Z[a], Z[b]) && meet(T, ID[a], ID[b]);
    if (pair(o - 1, o + 1) || pair(o - size, o + size)) out.push(o);
  }
  return out;
}

function seeThrough(T, { size = 240, eye = true, png = null, tag = '' } = {}) {
  const V = views(T, { eye });
  const back = new Map(); // tri -> { px, view }
  let pin = 0, skipped = 0, worstView = null, pinView = null;
  const pinAt = [];
  for (const v of V) {
    const C = camera(v.eye, v.at, v.fov, size, size);
    const { A, D, bad, inside } = analyse(C, T);
    if (inside) { skipped++; continue; } // the camera is inside a closed shape
    // the faults of this view: see-through pixels (counted per triangle), pinholes
    let nb = 0;
    for (let o = 0; o < bad.length; o++) if (bad[o]) {
      // a lone pixel is rasterisation noise: need a bad neighbour
      const x = o % size, y = (o / size) | 0;
      const nbh = (x > 0 && bad[o - 1]) || (x < size - 1 && bad[o + 1]) || (y > 0 && bad[o - size]) || (y < size - 1 && bad[o + size]);
      if (!nbh) continue;
      nb++;
      const id = A.ID[o], e = back.get(id) || { px: 0, views: 0, last: null, view: null, best: 0 };
      e.px++;
      if (e.last !== v) { e.views++; e.last = v; e.cur = 0; }
      e.cur++;
      if (e.cur > e.best) { e.best = e.cur; e.view = v; }
      back.set(id, e);
    }
    const P = pinholes(A, D, size, T);
    pin += P.length;
    for (const o of P) if (pinAt.length < 40) pinAt.push({ v, x: o % size, y: (o / size) | 0 });
    if (P.length > (pinView?.n ?? 0)) pinView = { v, n: P.length };
    if (png && nb && (!worstView || nb > worstView.nb)) worstView = { v, nb, C, Z: A.Z, ID: A.ID, bad };
  }
  if (png && worstView) writeDebug(png, worstView, T, size, tag);
  if (png && pinView && pinView.n > 8) debugView(png.replace(/\.png$/, '_pinholes.png'), T, pinView.v, null, 480, true);
  return { back, pin, pinAt, skipped, views: V.length };
}

// a debug picture of one view at a larger size: the faults of material 'name' magenta, other see-through orange
export function debugView(file, T, v, name, size = 480, pins = false) {
  const C = camera(v.eye, v.at, v.fov, size, size);
  const { A, D, bad } = analyse(C, T);
  const P = new Set(pins ? pinholes(A, D, size, T) : []);
  const rgba = new Uint8Array(size * size * 4);
  for (let o = 0; o < size * size; o++) {
    const id = A.ID[o];
    let c = [150, 190, 235];
    if (id === -2) c = [90, 120, 80];
    else if (id >= 0) {
      const g = norm(T[id].g), l = 0.55 + 0.45 * Math.max(0, dot(g, norm([0.4, 0.8, 0.3])));
      c = [200 * l, 196 * l, 186 * l];
      if (bad[o]) c = T[id].name === name ? [255, 0, 255] : [255, 150, 0];
    }
    if (P.has(o)) c = [255, 0, 0];
    rgba.set([c[0], c[1], c[2], 255], o * 4);
  }
  fs.mkdirSync(file.replace(/\/[^/]*$/, ''), { recursive: true });
  fs.writeFileSync(file, encodePng(size, size, rgba));
}

function writeDebug(file, w, T, size, tag) {
  const rgba = new Uint8Array(size * size * 4);
  for (let o = 0; o < size * size; o++) {
    const id = w.ID[o];
    let c = [150, 190, 235];
    if (id === -2) c = [90, 120, 80];
    else if (id >= 0) { const g = norm(T[id].g); const l = 0.55 + 0.45 * Math.max(0, dot(g, norm([0.4, 0.8, 0.3]))); c = [200 * l, 196 * l, 186 * l]; }
    if (w.bad[o]) c = [255, 0, 255];
    rgba.set([c[0], c[1], c[2], 255], o * 4);
  }
  fs.mkdirSync(file.replace(/\/[^/]*$/, ''), { recursive: true });
  fs.writeFileSync(file, encodePng(size, size, rgba));
  void tag;
}

// ---- coplanar overlaps (z-fighting)
function clipPoly(P, a, b) {
  // keep the part of polygon P left of the directed edge a->b (2D)
  const out = [], side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length], sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
export function zfight(T, { tol = 0.006, minArea = 0.05 } = {}) {
  const buckets = new Map();
  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    if (t.area < 1e-4 || t.layer === 5) continue;
    const n = norm(t.g), d = dot(n, t.p[0]);
    const key = `${Math.round(n[0] * 50)},${Math.round(n[1] * 50)},${Math.round(n[2] * 50)}|${Math.round(d / 0.05)}`;
    (buckets.get(key) || buckets.set(key, []).get(key)).push(i);
  }
  const pairs = [];
  const near = (key) => { const [nk, dk] = key.split('|'); const r = []; for (const dd of [-1, 0, 1]) { const b = buckets.get(`${nk}|${+dk + dd}`); if (b) r.push(...b); } return r; };
  const seen = new Set();
  for (const [key, list] of buckets) {
    const cand = near(key);
    for (const i of list) {
      const a = T[i], na = norm(a.g), da = dot(na, a.p[0]);
      // a 2D frame in the plane
      const ax = Math.abs(na[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
      const e1 = norm(cross(na, ax)), e2 = cross(na, e1);
      const to2 = (p) => [dot(p, e1), dot(p, e2)];
      let A2 = a.p.map(to2); if (area2(A2) < 0) A2 = A2.reverse();
      for (const j of cand) {
        if (j <= i) continue;
        const b = T[j], nb = norm(b.g);
        if (dot(na, nb) < 0.9995) continue;
        if (Math.abs(dot(na, b.p[0]) - da) > tol || Math.abs(dot(na, b.p[1]) - da) > tol || Math.abs(dot(na, b.p[2]) - da) > tol) continue;
        const k = i + ',' + j; if (seen.has(k)) continue; seen.add(k);
        let B2 = b.p.map(to2); if (area2(B2) < 0) B2 = B2.reverse();
        let P = A2;
        for (let e = 0; e < 3 && P.length; e++) P = clipPoly(P, B2[e], B2[(e + 1) % 3]);
        const ov = P.length >= 3 ? Math.abs(area2(P)) : 0;
        if (ov > 1e-4) pairs.push({ i, j, ov });
      }
    }
  }
  return pairs;
}

// ---- floating parts: vertex-connected pieces grown by contact (bounding boxes touching) from the ground
function floating(T) {
  const key = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)},${Math.round(p[2] * 100)}`;
  const parent = T.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const owner = new Map();
  T.forEach((t, i) => { for (const p of t.p) { const k = key(p); if (owner.has(k)) parent[find(i)] = find(owner.get(k)); else owner.set(k, i); } });
  const parts = new Map();
  T.forEach((t, i) => {
    const r = find(i);
    let P = parts.get(r);
    if (!P) parts.set(r, (P = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], tris: 0, name: t.name, area: 0 }));
    P.tris++; P.area += t.area;
    for (const p of t.p) for (let k = 0; k < 3; k++) { P.lo[k] = Math.min(P.lo[k], p[k]); P.hi[k] = Math.max(P.hi[k], p[k]); }
  });
  const L = [...parts.values()];
  const ok = new Set(L.filter((P) => P.lo[1] <= 0.05));
  const eps = 0.03;
  const touch = (a, b) => a.lo[0] <= b.hi[0] + eps && b.lo[0] <= a.hi[0] + eps && a.lo[1] <= b.hi[1] + eps && b.lo[1] <= a.hi[1] + eps && a.lo[2] <= b.hi[2] + eps && b.lo[2] <= a.hi[2] + eps;
  let grew = true;
  while (grew) {
    grew = false;
    for (const P of L) if (!ok.has(P)) for (const Q of ok) if (touch(P, Q)) { ok.add(P); grew = true; break; }
  }
  return L.filter((P) => !ok.has(P));
}

// ---- the whole check of one decoded asset -> { errors, warnings, info }
export function checkAsset(A, { png = null, quiet = true } = {}) {
  const errors = [], warnings = [], info = {};
  const T = tierTris(A, 'near');
  const f = (p) => p.map((x) => x.toFixed(1)).join(',');
  const centre = (t) => [(t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3, (t.p[0][1] + t.p[1][1] + t.p[2][1]) / 3, (t.p[0][2] + t.p[1][2] + t.p[2][2]) / 3];

  // see-through (near tier; aerial + eye level)
  const S = seeThrough(T, { png: png && `${png}/${A.id}_near.png`, tag: 'near' });
  const bad = [...S.back.entries()].filter(([, e]) => e.best >= 4).sort((a, b) => b[1].px - a[1].px);
  info.views = `${S.views - S.skipped}/${S.views}`;
  info.seeThrough = bad.length;
  if (bad.length) {
    const byMat = new Map();
    for (const [id, e] of bad) { const t = T[id]; const m = byMat.get(t.name) || { n: 0, px: 0, at: centre(t), view: e.view }; m.n++; m.px += e.px; byMat.set(t.name, m); }
    if (png) for (const [name, m] of byMat) debugView(`${png}/${A.id}_st_${name}.png`, T, m.view, name);
    for (const [name, m] of [...byMat.entries()].sort((a, b) => b[1].px - a[1].px).slice(0, 8)) errors.push(`see-through: ${m.n} back face(s) of '${name}' seen (${m.px} px), e.g. at ${f(m.at)} m from a ${m.view.kind} view (az ${m.view.az.toFixed(0)}, el ${m.view.el})`);
    if (byMat.size > 8) errors.push(`see-through: ... ${byMat.size - 8} more materials`);
  }
  info.pinholes = S.pin;
  if (S.pin > 24) errors.push(`pinholes: ${S.pin} sky pixels between faces of equal depth (cracks), e.g. ${S.pinAt.slice(0, 3).map((p) => `${p.v.kind} az ${p.v.az.toFixed(0)} el ${p.v.el} px ${p.x},${p.y}`).join('; ')}`);
  else if (S.pin > 8) warnings.push(`pinholes: ${S.pin} sky pixels between faces of equal depth`);

  // the lower tiers' see-through (aerial views)
  for (const lod of ['mid', 'far']) {
    if (!(A.lods[lod] || []).length) continue;
    const M = tierTris(A, lod);
    const SM = seeThrough(M, { eye: false, size: lod === 'mid' ? 160 : 120, png: png && `${png}/${A.id}_${lod}.png`, tag: lod });
    const badM = [...SM.back.entries()].filter(([, e]) => e.best >= 4);
    info[lod + 'SeeThrough'] = badM.length;
    if (badM.length) {
      const names = [...new Set(badM.map(([id]) => M[id].name))];
      errors.push(`${lod} tier see-through: ${badM.length} back face(s) of ${names.slice(0, 6).map((n) => `'${n}'`).join(', ')} e.g. at ${f(centre(M[badM[0][0]]))} m`);
    }
  }

  // z-fighting
  const Z = zfight(T);
  const zArea = Z.reduce((s, p) => s + p.ov, 0);
  info.zfight = +zArea.toFixed(2);
  if (zArea > 0.05) {
    const byMat = new Map();
    for (const p of Z) { const k = [T[p.i].name, T[p.j].name].sort().join(' / '); const m = byMat.get(k) || { ov: 0, at: centre(T[p.i]) }; m.ov += p.ov; byMat.set(k, m); }
    const list = [...byMat.entries()].filter(([, m]) => m.ov > 0.02).sort((a, b) => b[1].ov - a[1].ov);
    if (list.length) errors.push(`z-fight: ${zArea.toFixed(2)} m2 of coplanar overlap: ${list.slice(0, 6).map(([k, m]) => `'${k}' ${m.ov.toFixed(2)} m2 at ${f(m.at)}`).join('; ')}`);
  }

  // normals against the winding
  let flipped = 0, flipAt = null, flipName = null;
  for (const t of T) {
    if (!t.n.length || t.area < 1e-4) continue;
    const g = norm(t.g), n = norm([t.n[0][0] + t.n[1][0] + t.n[2][0], t.n[0][1] + t.n[1][1] + t.n[2][1], t.n[0][2] + t.n[1][2] + t.n[2][2]]);
    if (len(n) > 0.1 && dot(g, n) < -0.5) { flipped++; if (!flipAt) { flipAt = centre(t); flipName = t.name; } }
  }
  info.normalsFlipped = flipped;
  if (flipped) errors.push(`normals: ${flipped} triangle(s) whose normals point against the winding (lit from behind), e.g. '${flipName}' at ${f(flipAt)}`);

  // degenerate
  const degen = T.filter((t) => t.area < 1e-5).length;
  info.degenerate = degen;
  if (degen > 0) warnings.push(`${degen} zero-area triangle(s)`);

  // layers: cutout / blended materials that are fully opaque
  for (const m of A.materials) {
    if (m.layer !== 4 && m.layer !== 5) continue;
    const t = m.tex && A.textures[m.tex];
    let minA = 255;
    if (t) { const px = unpack(t); for (let i = 3; i < px.length; i += 4) minA = Math.min(minA, px[i]); }
    const primA = m.prim ? (m.prim[3] ?? 255) : 255;
    if (m.layer === 4 && t && minA >= 128) warnings.push(`material '${m.name}' is on the alpha (cutout) layer but its texture has no transparent texel: make it opaque`);
    if (m.layer === 5 && primA >= 255 && minA >= 255) warnings.push(`material '${m.name}' is on the blended layer but fully opaque: make it opaque`);
  }

  // floating parts
  const F = floating(T).filter((P) => P.area > 0.05);
  info.floating = F.length;
  if (F.length) warnings.push(`${F.length} floating part(s): ${F.slice(0, 5).map((P) => `'${P.name}' (${P.tris} tris at ${f(P.lo)}..${f(P.hi)})`).join('; ')}`);

  if (!quiet) console.log(`${A.id}: views ${info.views}, see-through ${info.seeThrough}, mid ${info.midSeeThrough ?? '-'}, far ${info.farSeeThrough ?? '-'}, pinholes ${info.pinholes}, z-fight ${info.zfight} m2, flipped ${flipped}, degenerate ${degen}, floating ${info.floating}`);
  // texture coordinates (as landmarks_test): a clamped material is not shifted by the emission, so its texels must
  // stay inside s10.5 (error) and should stay on the texture (warning: the edge row smears over the face); a wrapped
  // one must fit after the whole-period shift
  {
    let over = null, smear = 0, smearAt = null;
    for (const [lod, groups] of Object.entries(A.lods)) for (const g of groups) {
      const m = A.materials[g.mat]; if (!m.tex) continue; const tx = A.textures[m.tex];
      for (let i = 0; i < g.idx.length; i += 3) {
        const vs = [0, 1, 2].map((k) => [g.uv[g.idx[i + k] * 2], g.uv[g.idx[i + k] * 2 + 1]]);
        for (const [ax, sz, cm] of [[0, tx.w, m.cms], [1, tx.h, m.cmt]]) {
          const lo = Math.min(...vs.map((v) => v[ax])), hi = Math.max(...vs.map((v) => v[ax]));
          if (cm === 2) {
            if (Math.max(-lo, hi) > 1023 && !over) over = `${lod} '${m.name}': clamped ${'st'[ax]} ${(-lo > hi ? lo : hi).toFixed(0)} texels`;
            if (lo < -2 || hi > sz + 2) { smear++; smearAt = smearAt || `${lod} '${m.name}' ${'st'[ax]} ${lo.toFixed(0)}..${hi.toFixed(0)} of ${sz}`; }
          } else {
            const sh = Math.floor(lo / (2 * sz)) * 2 * sz;
            if (hi - lo < 960 && hi - sh > 1023 && !over) over = `${lod} '${m.name}': ${'st'[ax]} reaches ${(hi - sh).toFixed(0)} texels`;
          }
        }
      }
    }
    if (over) errors.push(`texture coordinates out of s10.5 (generation fails): ${over}`);
    // a texture row under 8 bytes (a CI4 narrower than 16 texels, a CI8 / I8 narrower than 8): TMEM lines are 8
    // bytes, the load fills fewer -- the level's validator fails "tile reads TMEM that was never loaded" (Dec 2026)
    const used = new Set(Object.values(A.lods).flatMap((gs) => gs.map((g) => A.materials[g.mat].tex).filter(Boolean)));
    for (const k of used) {
      const tx = A.textures[k], f = String(tx.fmt || ''), bits = /4$/.test(f) ? 4 : /8$/.test(f) ? 8 : /16$/.test(f) ? 16 : 32;
      if ((tx.w * bits) % 64) errors.push(`texture '${k}' ${tx.w}x${tx.h} ${f}: a row of ${(tx.w * bits) / 8} bytes is not a whole TMEM line (8 bytes): the level fails to validate`);
    }
    if (smear) warnings.push(`${smear} triangle(s) with clamped texture coordinates off the texture (the edge texels smear), e.g. ${smearAt}`);
  }
  return { errors, warnings, info };
}

export function checkFile(id, opts) {
  const A = decodeLandmark(new Uint8Array(zlib.inflateSync(fs.readFileSync(new URL(`${id}.e64lm`, OUT)))));
  return checkAsset(A, opts);
}

// ---- the ratchet: models built before this check (check_baseline.json: their counts when it came) may not get worse;
// every other model must pass clean
const BASELINE = new URL('check_baseline.json', import.meta.url);
const METRICS = ['seeThrough', 'midSeeThrough', 'farSeeThrough', 'pinholes', 'zfight', 'normalsFlipped'];
export function loadBaseline() { try { return JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch { return {}; } }
// -> { ok, errors (what fails the build), legacy (known faults, reported only) }
export function judge(id, r, base = loadBaseline()) {
  const b = base[id];
  if (!r.errors.length) return { ok: true, errors: [], legacy: [] };
  if (!b) return { ok: false, errors: r.errors, legacy: [] };
  const worse = METRICS.filter((k) => (r.info[k] ?? 0) > (b[k] ?? 0) + (k === 'zfight' ? 0.05 : k === 'pinholes' ? 6 : 0));
  if (!worse.length) return { ok: true, errors: [], legacy: r.errors };
  return { ok: false, errors: [`worse than its baseline (tools/landmarks/check_baseline.json): ${worse.map((k) => `${k} ${r.info[k]} > ${b[k] ?? 0}`).join(', ')}`, ...r.errors], legacy: [] };
}
const metricsOf = (r) => Object.fromEntries(METRICS.map((k) => [k, r.info[k] ?? 0]));

if (import.meta.url === `file://${process.argv[1]}`) {
  // node tools/landmarks/check.mjs [ids..] [--png dir] [--quiet] [--strict (no baseline)] [--write-baseline (the
  // failing models' current counts; only when adopting the check or after fixing legacy models)]
  const args = process.argv.slice(2);
  const pi = args.indexOf('--png');
  const png = pi >= 0 ? args[pi + 1] : null;
  let ids = args.filter((a, i) => !a.startsWith('--') && !(pi >= 0 && i === pi + 1));
  if (!ids.length) ids = fs.readdirSync(OUT).filter((f) => f.endsWith('.e64lm')).map((f) => f.replace(/\.e64lm$/, '')).sort();
  const base = args.includes('--strict') ? {} : loadBaseline();
  const next = args.includes('--write-baseline') ? { ...loadBaseline() } : null;
  let nErr = 0, nLegacy = 0;
  for (const id of ids) {
    const t0 = Date.now();
    const r = checkFile(id, { png, quiet: false });
    const j = judge(id, r, base);
    for (const e of j.errors) console.log(`  ERROR ${e}`);
    if (j.legacy.length) { nLegacy++; if (!args.includes('--quiet')) for (const e of j.legacy) console.log(`  KNOWN ${e}`); }
    if (!args.includes('--quiet')) for (const w of r.warnings) console.log(`  WARN ${w}`);
    console.log(`  (${Date.now() - t0} ms)`);
    if (!j.ok) nErr++;
    if (next) { if (r.errors.length) next[id] = metricsOf(r); else delete next[id]; }
  }
  console.log(`${ids.length - nErr} of ${ids.length} landmarks pass the model check${nLegacy ? ` (${nLegacy} with known faults from before it, check_baseline.json)` : ''}`);
  if (next) { fs.writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 0).replace(/\},"/g, '},\n"') + '\n'); console.log(`wrote ${BASELINE.pathname}`); }
  process.exit(nErr ? 1 : 0);
}
