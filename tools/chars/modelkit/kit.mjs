// Modelling kit for the SM64-style character models. Shapes are authored as a "statue" in Mario's A-pose (bind
// pose: body space, decomp units, facing +Z, y up, the character's left = +X) and hung on Mario's animated parts;
// the kit converts every shape into its part's local space. Low-poly primitives with smooth normals, one flat
// material colour per shape (the game lights them like Mario: material colour x (ambient + diffuse)).
import { PART, PARTS, invRigid, xform, xformDir } from './rig.mjs';

// ------------------------------------------------------------------------------------------------ vectors
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
/** a colour exactly representable in RGBA16 (5 bits per channel, expanded like the RDP): skin under eye textures */
export const snap16 = (c) => c.map((x) => { const v = Math.round(x * 31); return ((v << 3) | (v >> 2)) / 255; });
export const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
/** an orthonormal frame [x, y, z] whose `axisName` axis is `dir` (others chosen stably) */
export function frameAlong(dir, up = [0, 0, 1]) {
  const a = norm(dir);
  let u = Math.abs(dot(a, norm(up))) > 0.95 ? [1, 0, 0] : up;
  const s = norm(cross(u, a)); u = cross(a, s);
  return { a, s, u };   // a = along, s = side, u = up-ish
}
/** rotation helpers (radians) applied to a vector */
export const rotX = (v, t) => { const c = Math.cos(t), s = Math.sin(t); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; };
export const rotY = (v, t) => { const c = Math.cos(t), s = Math.sin(t); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
export const rotZ = (v, t) => { const c = Math.cos(t), s = Math.sin(t); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; };

// ------------------------------------------------------------------------------------------------ shapes
// A Shape: { v: [{ p, c, n?, uv? }], t: [[a, b, c]] (counter-clockwise seen from outside), tex? }
export class Shape {
  constructor(v = [], t = [], o = {}) { this.v = v; this.t = t; this.tex = o.tex || null; this.texMode = o.texMode || 'modulate'; this.smoothAngle = o.smoothAngle ?? 180; }
  get tris() { return this.t.length; }
  map(fn) { return new Shape(this.v.map((v) => ({ ...v, p: fn(v.p) })), this.t.map((t) => [...t]), this); }
  /** mirror across x = 0 (the character's sides): flips the winding */
  mirrorX() { const s = new Shape(this.v.map((v) => ({ ...v, p: [-v.p[0], v.p[1], v.p[2]], n: v.n ? [-v.n[0], v.n[1], v.n[2]] : undefined })), this.t.map(([a, b, c]) => [a, c, b]), this); return s; }
  color(c) { return new Shape(this.v.map((v) => ({ ...v, c: typeof c === 'function' ? c(v.p, v) : c })), this.t, this); }
  /** one flat material per triangle: col(centroid, tri points) -> rgb; splits shared vertices (normals kept) */
  paint(col) {
    const v = [], t = [];
    for (const tri of this.t) {
      const P = tri.map((i) => this.v[i].p), c = col(scl(add(add(P[0], P[1]), P[2]), 1 / 3), P);
      t.push(tri.map((i) => { v.push({ ...this.v[i], c }); return v.length - 1; }));
    }
    return new Shape(v, t, this).weld();
  }
  /** merge vertices with equal position, colour, normal and uv */
  weld() {
    const m = new Map(), v = [];
    const k = (x) => [x.p, x.c, x.n || [], x.uv || []].flat().map((y) => Math.round(y * 1000)).join(',');
    const t = this.t.map((tri) => tri.map((i) => { const key = k(this.v[i]); if (!m.has(key)) { m.set(key, v.length); v.push(this.v[i]); } return m.get(key); }));
    return new Shape(v, t, this);
  }
  /** drop triangles for which pred(centroid, [p0,p1,p2]) is true */
  cut(pred) {
    const t = this.t.filter((tri) => { const P = tri.map((i) => this.v[i].p); return !pred(scl(add(add(P[0], P[1]), P[2]), 1 / 3), P); });
    return new Shape(this.v, t, this).compact();
  }
  compact() {
    const used = new Map(), v = [];
    const t = this.t.map((tri) => tri.map((i) => { if (!used.has(i)) { used.set(i, v.length); v.push(this.v[i]); } return used.get(i); }));
    return new Shape(v, t, this);
  }
  /** smooth normals: area-weighted face normals, averaged over vertices at the same position */
  normals() {
    const key = (p) => p.map((x) => Math.round(x * 100)).join(',');
    const acc = new Map();
    const fn = this.t.map(([a, b, c]) => cross(sub(this.v[b].p, this.v[a].p), sub(this.v[c].p, this.v[a].p)));
    this.t.forEach((tri, k) => tri.forEach((i) => { const kk = key(this.v[i].p); acc.set(kk, add(acc.get(kk) || [0, 0, 0], fn[k])); }));
    for (const v of this.v) if (!v.fixedN) v.n = norm(acc.get(key(v.p)) || [0, 1, 0]);
    return this;
  }
}
export const merge = (...shapes) => {
  const v = [], t = [];
  for (const s of shapes.flat()) { const o = v.length; v.push(...s.v); t.push(...s.t.map((tri) => tri.map((i) => i + o))); }
  return new Shape(v, t);
};

/**
 * Ellipsoid / blob. c centre, r radii [x, y, z] in the frame (default world axes); seg x rings grid with poles on
 * the frame's y axis. o.f(d) -> radius factor per unit direction (lobes, swoops); o.col(d, p) -> colour.
 * o.frame = { x, y, z } basis vectors; o.lat0/lat1 latitude range (0 top .. 1 bottom); o.e superellipse exponent.
 */
export function blob(c, r, o = {}) {
  const seg = o.seg ?? 10, rings = o.rings ?? 6, lat0 = o.lat0 ?? 0, lat1 = o.lat1 ?? 1, e = o.e ?? 1;
  const F = o.frame || { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const sp = (x, k) => Math.sign(x) * Math.pow(Math.abs(x), k);
  const v = [], t = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const th = Math.PI * (lat0 + (lat1 - lat0) * (i / rings));
    const row = [];
    const pole = (i === 0 && lat0 === 0) || (i === rings && lat1 === 1);
    for (let j = 0; j < (pole ? 1 : seg); j++) {
      const ph = (2 * Math.PI * (j + (o.twist ? 0.5 * (i % 2) : 0))) / seg + (o.phase || 0);
      const d = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];   // local: y pole, z front
      const k = o.f ? o.f(d) : 1;
      const q = [sp(d[0], e) * r[0] * k, sp(d[1], e) * r[1] * k, sp(d[2], e) * r[2] * k];
      const p = add(c, add(add(scl(F.x, q[0]), scl(F.y, q[1])), scl(F.z, q[2])));
      const wd = norm(add(add(scl(F.x, d[0]), scl(F.y, d[1])), scl(F.z, d[2])));
      row.push(v.length);
      v.push({ p, c: typeof o.col === 'function' ? o.col(wd, p, d) : o.col || [1, 0, 1], d: wd });
    }
    idx.push(row);
  }
  for (let i = 0; i < rings; i++) {
    const A = idx[i], B = idx[i + 1];
    for (let j = 0; j < seg; j++) {
      const a0 = A[A.length === 1 ? 0 : j], a1 = A[A.length === 1 ? 0 : (j + 1) % seg], b0 = B[B.length === 1 ? 0 : j], b1 = B[B.length === 1 ? 0 : (j + 1) % seg];
      // outward CCW: going +phi (towards +x from +z) and down in latitude
      if (A.length === 1) t.push([a0, b0, b1]);
      else if (B.length === 1) t.push([a0, b0, a1]);
      // mirror the quad diagonals across x (without twist/phase) so left and right cut the same way
      else if (o.twist || o.phase || Math.sin((2 * Math.PI * (j + 0.5)) / seg) >= 0) { t.push([a0, b0, b1]); t.push([a0, b1, a1]); }
      else { t.push([a0, b0, a1]); t.push([a1, b0, b1]); }
    }
  }
  // a left-handed frame mirrors the grid: flip the winding back to counter-clockwise outside
  if (dot(cross(F.x, F.y), F.z) < 0) for (const tri of t) [tri[1], tri[2]] = [tri[2], tri[1]];
  let s = new Shape(v, t);
  if (o.cut) s = s.cut(o.cut);
  return s.normals();
}

/**
 * Tube along a polyline of rings: pts = [[centre, radius | [rx, rz]], ...]; seg sides; ends: 'round' | 'flat' | 'open'.
 * Round ends add a hemisphere (capsule), so limbs close their joints whatever the angle. o.side = reference vector
 * for the cross-section's x axis (rx). o.col(t, ang, p).
 */
export function tube(pts, o = {}) {
  const seg = o.seg ?? 8, capRings = o.capRings ?? 2;
  const rr = (r) => (Array.isArray(r) ? r : [r, r]);
  const dirs = pts.map((_, i) => norm(sub(pts[Math.min(pts.length - 1, i + 1)][0], pts[Math.max(0, i - 1)][0])));
  const v = [], t = [], rows = [];
  let side = o.side ? norm(o.side) : null;
  const ringAt = (c, a, r, tt) => {
    if (!side || Math.abs(dot(side, a)) > 0.98) side = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = norm(cross(cross(a, side), a)); const sx = norm(sub(side, scl(a, dot(side, a)))); const z = norm(cross(a, sx));
    const row = [];
    for (let j = 0; j < seg; j++) {
      const ang = (2 * Math.PI * j) / seg + (o.phase || 0);
      const p = add(c, add(scl(sx, Math.cos(ang) * r[0]), scl(z, Math.sin(ang) * r[1])));
      row.push(v.length); v.push({ p, c: typeof o.col === 'function' ? o.col(tt, ang, p) : o.col || [1, 0, 1] });
    }
    void x;
    return row;
  };
  const capN = Array.isArray(o.capRings) ? o.capRings : [o.capRings ?? 1, o.capRings ?? 1];
  const cap = (c, a, r, dir, tt, n) => {   // hemisphere rings beyond the end, then the pole
    const out = [], rm = Math.min(r[0], r[1]) * (o.capLen ?? 1);
    for (let k = 1; k <= n; k++) {
      const th = (k / (n + 1)) * Math.PI / 2;
      out.push(ringAt(add(c, scl(a, dir * Math.sin(th) * rm)), a, [r[0] * Math.cos(th), r[1] * Math.cos(th)], tt));
    }
    const pole = v.length; v.push({ p: add(c, scl(a, dir * rm * (n ? 1 : 0.75))), c: typeof o.col === 'function' ? o.col(tt, 0, c) : o.col || [1, 0, 1] });
    return { rings: out, pole };
  };
  const startEnd = o.ends ?? 'round';
  const e0 = Array.isArray(startEnd) ? startEnd[0] : startEnd, e1 = Array.isArray(startEnd) ? startEnd[1] : startEnd;
  let head = null;
  if (e0 === 'round') head = cap(pts[0][0], dirs[0], rr(pts[0][1]), -1, 0, capN[0]);
  pts.forEach(([c, r], i) => rows.push(ringAt(c, dirs[i], rr(r), i / (pts.length - 1))));
  let tail = null;
  if (e1 === 'round') tail = cap(pts[pts.length - 1][0], dirs[pts.length - 1], rr(pts[pts.length - 1][1]), 1, 1, capN[1]);
  const quad = (A, B) => { for (let j = 0; j < seg; j++) { const a0 = A[j], a1 = A[(j + 1) % seg], b0 = B[j], b1 = B[(j + 1) % seg]; t.push([a0, a1, b1]); t.push([a0, b1, b0]); } };
  const fan = (A, pole, flip) => { for (let j = 0; j < seg; j++) { const a0 = A[j], a1 = A[(j + 1) % seg]; t.push(flip ? [pole, a1, a0] : [pole, a0, a1]); } };
  // the ring order runs along the tube; rows[i] -> rows[i+1] is "forward"
  const all = [];
  if (head) all.push(...head.rings.reverse());
  all.push(...rows);
  if (tail) all.push(...tail.rings);
  for (let i = 0; i + 1 < all.length; i++) quad(all[i], all[i + 1]);
  if (head) fan(all[0], head.pole, true);
  else if (e0 === 'flat') { const pc = v.length; v.push({ p: pts[0][0], c: v[all[0][0]].c }); fan(all[0], pc, true); }
  if (tail) fan(all[all.length - 1], tail.pole, false);
  else if (e1 === 'flat') { const pc = v.length; v.push({ p: pts[pts.length - 1][0], c: v[all[all.length - 1][0]].c }); fan(all[all.length - 1], pc, false); }
  let s = new Shape(v, t);
  s = s.normals();
  if (s.v.length && windingOut(s) < 0) s.t = s.t.map(([a, b, c]) => [a, c, b]);
  return s.normals();
}
/** >0 if triangles face away from the shape's centre on average */
function windingOut(s) {
  const c = scl(s.v.reduce((a, v) => add(a, v.p), [0, 0, 0]), 1 / s.v.length);
  let k = 0;
  for (const [a, b, cc] of s.t) { const n = cross(sub(s.v[b].p, s.v[a].p), sub(s.v[cc].p, s.v[a].p)); const m = scl(add(add(s.v[a].p, s.v[b].p), s.v[cc].p), 1 / 3); k += dot(n, sub(m, c)); }
  return k;
}
export const fixWinding = (s) => { if (windingOut(s) < 0) s.t = s.t.map(([a, b, c]) => [a, c, b]); return s.normals(); };

/** a flat-ish slab extruded from a 2D outline (CCW, in the plane spanned by ax/ay at origin o), thickness th along az */
export function slab(outline, o, ax, ay, th, col, { bevel = 0 } = {}) {
  const az = norm(cross(ax, ay));
  const v = [], t = [], n = outline.length;
  const P = (x, y, z) => add(o, add(add(scl(ax, x), scl(ay, y)), scl(az, z)));
  const ctr = outline.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
  const shrink = (p, k) => [ctr[0] + (p[0] - ctr[0]) * k, ctr[1] + (p[1] - ctr[1]) * k];
  const layers = bevel ? [[-th / 2, 1 - bevel], [-th / 2 + th * 0.25, 1], [th / 2 - th * 0.25, 1], [th / 2, 1 - bevel]] : [[-th / 2, 1], [th / 2, 1]];
  const rows = layers.map(([z, k]) => outline.map((p) => { const q = shrink(p, k); v.push({ p: P(q[0], q[1], z), c: col }); return v.length - 1; }));
  for (let L = 0; L + 1 < rows.length; L++) for (let i = 0; i < n; i++) { const a = rows[L][i], b = rows[L][(i + 1) % n], c = rows[L + 1][(i + 1) % n], d = rows[L + 1][i]; t.push([a, b, c], [a, c, d]); }
  const cb = v.length; v.push({ p: P(ctr[0], ctr[1], layers[0][0]), c: col }); const ct = v.length; v.push({ p: P(ctr[0], ctr[1], layers[layers.length - 1][0]), c: col });
  for (let i = 0; i < n; i++) { t.push([cb, rows[0][(i + 1) % n], rows[0][i]]); t.push([ct, rows[rows.length - 1][i], rows[rows.length - 1][(i + 1) % n]]); }
  return fixWinding(new Shape(v, t));
}

/** torus ring (glasses rims): centre, ring radius R (or [Rx, Ry]), tube radius r, normal axis, in-plane x axis */
export function torus(c, R, r, axis, xax, col, seg = 12, sides = 4) {
  const az = norm(axis), ax = norm(sub(xax, scl(az, dot(xax, az)))), ay = cross(az, ax);
  const [Rx, Ry] = Array.isArray(R) ? R : [R, R];
  const v = [], t = [];
  for (let i = 0; i < seg; i++) {
    const a = (2 * Math.PI * i) / seg;
    const ctr = add(c, add(scl(ax, Math.cos(a) * Rx), scl(ay, Math.sin(a) * Ry)));
    const out = norm(add(scl(ax, Math.cos(a) * Ry), scl(ay, Math.sin(a) * Rx)));
    for (let j = 0; j < sides; j++) {
      const b = (2 * Math.PI * j) / sides + (sides === 2 ? 0 : Math.PI / sides);
      v.push({ p: add(ctr, add(scl(out, Math.cos(b) * r), scl(az, Math.sin(b) * r))), c: col });
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = ((i + 1) % seg) * sides + j, cc = ((i + 1) % seg) * sides + ((j + 1) % sides), d = i * sides + ((j + 1) % sides);
    t.push([a, b, cc], [a, cc, d]);
  }
  const s = new Shape(v, t).normals();
  // outward = away from the tube's own centre line: check one triangle
  const [a, b, cc] = s.t[0]; const n = cross(sub(s.v[b].p, s.v[a].p), sub(s.v[cc].p, s.v[a].p));
  const ctr0 = add(c, scl(ax, Rx));
  if (dot(n, sub(s.v[a].p, ctr0)) < 0) s.t = s.t.map(([x, y, z]) => [x, z, y]);
  return s.normals();
}

// ------------------------------------------------------------------------------------------------ the character
/** The bind pose: a clean, symmetric A-pose (close to Mario's own A_POSE) given as each part's world frame
 *  [X = along the bone, Y]; Z = X x Y. The right side mirrors the left. Part origins follow from the offsets. */
const L_FRAMES = {
  root: [[0, 0, -1], [0, 1, 0]], butt: [[0, 1, 0], [0, 0, 1]], torso: [[0, 1, 0], [0, 0, 1]], head: [[0, 1, 0], [0, 0, 1]],
  l_shoulder: [[0, 0, -1], [0, 1, 0]],
  l_arm: [[0.68, -0.65, -0.34], [-0.105, 0.37, -0.92]],
  l_forearm: [[0.68, -0.73, -0.015], [0.125, 0.135, -0.98]],
  l_hand: [[0.625, -0.67, 0.405], [0.39, -0.18, -0.9]],
  l_hip: [[0, 0, -1], [0, 1, 0]],
  l_thigh: [[0, -1, 0.085], [0, -0.085, -1]],
  l_leg: [[0, -1, -0.055], [0, 0.055, -1]],
  l_foot: [[0, -0.34, 0.94], [0, -0.94, -0.34]],
};
function bindMatrices() {
  const W = [];
  PARTS.forEach(([n, parent, off], i) => {
    const key = n.startsWith('r_') ? 'l_' + n.slice(2) : n;
    let [X, Y] = L_FRAMES[key].map((v) => v.slice());
    if (n.startsWith('r_')) { X[0] = -X[0]; Y[0] = -Y[0]; }
    X = norm(X); Y = norm(sub(Y, scl(X, dot(X, Y)))); const Z = cross(X, Y);
    let o = [0, 189, 0];
    if (parent >= 0) { const P = W[parent]; o = [0, 1, 2].map((k) => P[12 + k] + off[0] * P[k] + off[1] * P[4 + k] + off[2] * P[8 + k]); }
    W.push(Float64Array.from([...X, 0, ...Y, 0, ...Z, 0, ...o, 1]));
  });
  return W;
}

const PUT_CACHE = new WeakMap(), MESH_CACHE = new WeakMap(), TEX_CACHE = new WeakMap();
export class Character {
  constructor(id, name) {
    this.id = id; this.name = name;
    this.W = bindMatrices();
    this.inv = this.W.map(invRigid);
    /** joint positions in the bind pose (statue space) */
    this.J = Object.fromEntries(PARTS.map(([n], i) => [n, [this.W[i][12], this.W[i][13], this.W[i][14]]]));
    /** part axes in the bind pose (statue space): X = along the bone */
    this.axis = Object.fromEntries(PARTS.map(([n], i) => [n, { x: [this.W[i][0], this.W[i][1], this.W[i][2]], y: [this.W[i][4], this.W[i][5], this.W[i][6]], z: [this.W[i][8], this.W[i][9], this.W[i][10]] }]));
    this.slots = {};   // slot (DL name) -> { part, shapes: [] (local space) }
  }
  /** hang a statue-space shape on `slots` (DL names; all share `part`); the same shape object is converted once */
  put(slots, part, shape) {
    const i = PART[part];
    // a module-wide cache: the same statue shape on the same part is the same local shape in every Character (and so
    // the same contract Mesh in every LOD's build(): the converter emits it once)
    let byPart = PUT_CACHE.get(shape);
    if (!byPart) PUT_CACHE.set(shape, (byPart = new Map()));
    let local = byPart.get(part);
    if (!local) byPart.set(part, (local = new Shape(shape.v.map((v) => ({ ...v, p: xform(this.inv[i], v.p), n: v.n ? norm(xformDir(this.inv[i], v.n)) : undefined })), shape.t, shape)));
    for (const s of [slots].flat()) (this.slots[s] ||= { part, shapes: [] }).shapes.push(local);
  }
  /** the model contract of docs/CHARACTERS.md: { dls: { key: Mesh[] } }, meshes in each part's local frame in GAME
   *  units (the kit models in decomp units = 4 x game units; the converter multiplies by 4 again); a shape shared by
   *  several keys is the same Mesh object */
  export() {
    const memo = MESH_CACHE, texMemo = TEX_CACHE;
    const mesh = (part, s) => {
      if (memo.has(s)) return memo.get(s);
      const m = { part, space: 'local', positions: s.v.flatMap((v) => v.p.map((x) => Math.round(x * 25) / 100)), indices: s.t.flat(),
        colors: s.v.flatMap((v) => v.c.map((x) => Math.round(x * 255))), normals: s.v.flatMap((v) => v.n.map((x) => Math.round(x * 1000) / 1000)) };
      if (s.tex) {
        if (!texMemo.has(s.tex)) texMemo.set(s.tex, { name: `${this.id}_${s.tex.name || 'face'}`, width: s.tex.w, height: s.tex.h, rgba: s.tex.data, combine: s.texMode === 'blend' ? 'decal' : 'modulate' });
        m.texture = texMemo.get(s.tex); m.uvs = s.v.flatMap((v) => v.uv);
      }
      memo.set(s, m);
      return m;
    };
    return { dls: Object.fromEntries(Object.entries(this.slots).map(([k, { part, shapes }]) => [k, shapes.filter((s) => s.t.length).map((s) => mesh(part, s))])) };
  }
  tris(slot) { return (this.slots[slot]?.shapes || []).reduce((n, s) => n + s.tris, 0); }
}

/** the surface of a blob(c, r, { f }) (no frame, e = 1): surf(p) projects a point radially onto it, nrm(p) its normal */
export function blobSurface(c, r, f = () => 1) {
  const radial = (p) => { const d = norm([(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]]); const k = f(d); return [c[0] + d[0] * r[0] * k, c[1] + d[1] * r[1] * k, c[2] + d[2] * r[2] * k]; };
  const g = (p) => { const q = [(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]]; return len(q) - f(norm(q)); };
  /** the front surface point straight behind (x, y) seen from +z (radial when (x, y) is off the silhouette) */
  const surf = (p) => {
    let lo = c[2], hi = c[2] + 3 * r[2];
    if (g([p[0], p[1], lo]) > 0) return radial(p);
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (g([p[0], p[1], m]) > 0) hi = m; else lo = m; }
    return [p[0], p[1], (lo + hi) / 2];
  };
  const nrm = (p) => {
    const d = norm([(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]]);
    const t1 = norm(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), t2 = cross(d, t1), e = 0.01;
    const at = (q) => { const dd = norm(q), k = f(dd); return [c[0] + dd[0] * r[0] * k, c[1] + dd[1] * r[1] * k, c[2] + dd[2] * r[2] * k]; };
    const p0 = at(d), a = sub(at(add(d, scl(t1, e))), p0), b = sub(at(add(d, scl(t2, e))), p0);
    let n = norm(cross(a, b)); if (dot(n, sub(p0, c)) < 0) n = scl(n, -1);
    return n;
  };
  return { surf, nrm };
}

/** hang another Character's slots (already part-local shapes) on ch: lets LODs share whole groups of shapes, e.g.
 *  limbs built once (with the same objects, so the converter emits them once) */
export function adopt(ch, slots) {
  for (const [k, { part, shapes }] of Object.entries(slots)) for (const s of shapes) (ch.slots[k] ||= { part, shapes: [] }).shapes.push(s);
}
