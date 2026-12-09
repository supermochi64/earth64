// The modelling kit for the character models (tools/chars/models/*.mjs): low-poly SM64-style primitives in
// character space (game units, y up, facing +z, the character's left = +x, feet on y = 0, the A-pose of
// docs/CHARACTERS.md). Every primitive returns a Mesh of the contract: { part, positions, indices, colors, ... }.
import { aPoseFrames, PART_INDEX } from './rig.mjs';

const FR = aPoseFrames();
/** the A-pose frame of a part: o (joint, game units), x/y/z (unit axes of its local frame in character space) */
export const frame = (part) => FR[PART_INDEX[part]];
/** a point given in a part's local frame (game units, x along the bone) -> character space */
export function local(part, p) {
  const f = frame(part);
  return [0, 1, 2].map((k) => f.o[k] + p[0] * f.x[k] + p[1] * f.y[k] + p[2] * f.z[k]);
}
export const localDir = (part, d) => { const f = frame(part); return norm([0, 1, 2].map((k) => d[0] * f.x[k] + d[1] * f.y[k] + d[2] * f.z[k])); };

// ---------------------------------------------------------------------------------------------- vectors
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const shade = (c, f) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
/** hex 0xRRGGBB -> [r, g, b] */
export const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
/** any vector perpendicular to a */
export function perp(a) {
  const t = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return norm(cross(a, t));
}
/** rotation (rows = the new axes) from yaw (about y), pitch (about x), roll (about z), radians, applied roll, pitch, yaw */
export function rotYPR(yaw = 0, pitch = 0, roll = 0) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const Rz = [[cr, sr, 0], [-sr, cr, 0], [0, 0, 1]];
  const Rx = [[1, 0, 0], [0, cp, sp], [0, -sp, cp]];
  const Ry = [[cy, 0, -sy], [0, 1, 0], [sy, 0, cy]];
  return m3(m3(Rz, Rx), Ry);
}
const m3 = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
/** v (row) * R */
export const rot = (R, v) => [0, 1, 2].map((j) => v[0] * R[0][j] + v[1] * R[1][j] + v[2] * R[2][j]);
/** a basis whose rows are x, y, z = the given directions (z = cross(x, y) when omitted) */
export const basis = (x, y, z) => [x, y, z || cross(x, y)];

// ---------------------------------------------------------------------------------------------- meshes
export class Mesh {
  constructor(part, opts = {}) {
    this.part = part; this.positions = []; this.indices = []; this.colors = [];
    if (opts.smooth !== undefined) this.smooth = opts.smooth;
    if (opts.texture) { this.texture = opts.texture; this.uvs = []; }
  }
  v(p, col, uv) {
    this.positions.push(p[0], p[1], p[2]); this.colors.push(col[0], col[1], col[2]);
    if (this.uvs) this.uvs.push(uv ? uv[0] : 0, uv ? uv[1] : 0);
    return this.positions.length / 3 - 1;
  }
  tri(a, b, c) { this.indices.push(a, b, c); return this; }
  quad(a, b, c, d) { this.indices.push(a, b, c, a, c, d); return this; }
  /** append another mesh (same part) */
  add(m) {
    if (!m) return this;
    const base = this.positions.length / 3;
    this.positions.push(...m.positions); this.colors.push(...m.colors);
    if (this.uvs) this.uvs.push(...(m.uvs || new Array((m.positions.length / 3) * 2).fill(0)));
    for (const i of m.indices) this.indices.push(i + base);
    return this;
  }
  /** move every vertex by fn(p) -> p */
  map(fn) {
    for (let i = 0; i < this.positions.length; i += 3) {
      const p = fn([this.positions[i], this.positions[i + 1], this.positions[i + 2]]);
      this.positions[i] = p[0]; this.positions[i + 1] = p[1]; this.positions[i + 2] = p[2];
    }
    return this;
  }
  recolor(col) { for (let i = 0; i < this.colors.length; i += 3) { this.colors[i] = col[0]; this.colors[i + 1] = col[1]; this.colors[i + 2] = col[2]; } return this; }
  get triangles() { return this.indices.length / 3; }
}
/** merge meshes of one part into a new mesh */
export function merge(part, ...ms) {
  const o = new Mesh(part);
  for (const m of ms.flat()) if (m) o.add(m);
  return o;
}
/** mirror a mesh across x = 0 (the character's left <-> right) into another part; triangle winding is kept outward */
export function mirrorX(m, part) {
  const o = new Mesh(part);
  if (m.smooth !== undefined) o.smooth = m.smooth;
  o.positions = m.positions.slice(); o.colors = m.colors.slice();
  for (let i = 0; i < o.positions.length; i += 3) o.positions[i] = -o.positions[i];
  for (let i = 0; i < m.indices.length; i += 3) o.indices.push(m.indices[i], m.indices[i + 2], m.indices[i + 1]);
  if (m.uvs) { o.uvs = m.uvs.slice(); o.texture = m.texture; }
  return o;
}

/**
 * ellipsoid / blob. c centre, r [rx, ry, rz] radii along the rows of R (default identity), seg around (the
 * y axis of R), rings from top to bottom. bump(dir) -> radius factor (lobes, flattening); keep(dir) -> false drops a
 * vertex's faces (an open shell). col: [r,g,b] or (dir, p) -> [r,g,b].
 */
export function ellipsoid({ part, c, r, R = null, seg = 10, rings = 7, col, bump = null, keep = null, smooth, y0 = 0, y1 = 1 }) {
  const m = new Mesh(part, { smooth });
  const color = typeof col === 'function' ? col : () => col;
  const grid = [];
  // rings from the top (theta 0) to the bottom (pi); y0..y1 trims (fractions of theta)
  for (let i = 0; i <= rings; i++) {
    const th = Math.PI * (y0 + (y1 - y0) * (i / rings));
    const row = [];
    const n = (i === 0 && y0 === 0) || (i === rings && y1 === 1) ? 1 : seg;
    for (let j = 0; j < n; j++) {
      const ph = (2 * Math.PI * j) / seg;
      const d = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
      const f = bump ? bump(d) : 1;
      let p = [d[0] * r[0] * f, d[1] * r[1] * f, d[2] * r[2] * f];
      if (R) p = rot(R, p);
      p = add(c, p);
      const dw = R ? rot(R, d) : d;
      row.push({ i: m.v(p, color(dw, p)), d: dw });
    }
    grid.push(row);
  }
  const ok = (...vs) => !keep || vs.every((v) => keep(v.d));
  for (let i = 0; i < rings; i++) {
    const a = grid[i], b = grid[i + 1];
    for (let j = 0; j < seg; j++) {
      const j1 = (j + 1) % seg;
      if (a.length === 1) { if (ok(a[0], b[j], b[j1])) m.tri(a[0].i, b[j].i, b[j1].i); }
      else if (b.length === 1) { if (ok(a[j], b[0], a[j1])) m.tri(a[j].i, b[0].i, a[j1].i); }
      else if (ok(a[j], b[j], b[j1], a[j1])) m.quad(a[j].i, b[j].i, b[j1].i, a[j1].i);
    }
  }
  return m;
}

/**
 * a tube from a to b, radius ra at a and rb at b (a number, or [r0, r1] for an oval section whose first axis is
 * `up` projected off the axis), seg sides, rounded caps (capA / capB: number of rings of the half-dome, 0 = flat
 * end, -1 = open). stations: [[t 0..1, radius], ...] for a profile (else the two ends).
 */
export function tube({ part, a, b, ra, rb, seg = 8, col, capA = 2, capB = 2, up = null, smooth, stations = null }) {
  const m = new Mesh(part, { smooth });
  const color = typeof col === 'function' ? col : () => col;
  const ax = norm(sub(b, a));
  const u = up ? norm(sub(up, mul(ax, dot(up, ax)))) : perp(ax);
  const w = cross(ax, u);
  const R2 = (r) => (Array.isArray(r) ? r : [r, r]);
  const st = stations || [[0, ra], [1, rb]];
  const ring = (center, r, f = 1) => {
    const [r0, r1] = R2(r);
    const row = [];
    for (let j = 0; j < seg; j++) {
      const ph = (2 * Math.PI * j) / seg;
      const d = add(mul(u, Math.cos(ph) * r0 * f), mul(w, Math.sin(ph) * r1 * f));
      const p = add(center, d);
      row.push(m.v(p, color(norm(d), p)));
    }
    return row;
  };
  const rows = [];
  const rA = st[0][1], rB = st[st.length - 1][1];
  const mA = Math.min(...R2(rA)), mB = Math.min(...R2(rB));
  let tipA = null, tipB = null;
  if (capA > 0) {
    tipA = sub(a, mul(ax, mA));
    for (let k = 1; k <= capA; k++) {
      const phi = (Math.PI / 2) * (k / (capA + 1));
      rows.push(ring(sub(a, mul(ax, mA * Math.cos(phi))), rA, Math.sin(phi)));
    }
  } else if (capA === 0) tipA = a;
  for (const [t, r] of st) rows.push(ring(lerp(a, b, t), r));
  if (capB > 0) {
    for (let k = capB; k >= 1; k--) {
      const phi = (Math.PI / 2) * (k / (capB + 1));
      rows.push(ring(add(b, mul(ax, mB * Math.cos(phi))), rB, Math.sin(phi)));
    }
    tipB = add(b, mul(ax, mB));
  } else if (capB === 0) tipB = b;
  for (let k = 0; k + 1 < rows.length; k++) {
    const p = rows[k], q = rows[k + 1];
    for (let j = 0; j < seg; j++) { const j1 = (j + 1) % seg; m.quad(p[j], p[j1], q[j1], q[j]); }
  }
  const fan = (row, tip, end) => {
    const ti = m.v(tip, color(end ? ax : mul(ax, -1), tip));
    for (let j = 0; j < seg; j++) {
      const j1 = (j + 1) % seg;
      if (end) m.tri(ti, row[j], row[j1]); else m.tri(ti, row[j1], row[j]);
    }
  };
  if (tipA) fan(rows[0], tipA, false);
  if (tipB) fan(rows[rows.length - 1], tipB, true);
  return m;
}

/** a box: c centre, s [w, h, d] full sizes along the rows of R */
export function box({ part, c, s, R = null, col, smooth = 0 }) {
  const m = new Mesh(part, { smooth });
  const color = typeof col === 'function' ? col : () => col;
  const h = s.map((v) => v / 2);
  const P = (x, y, z) => { let p = [x * h[0], y * h[1], z * h[2]]; if (R) p = rot(R, p); return add(c, p); };
  const faces = [
    [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]],
    [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]],
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
  ];
  for (const f of faces) {
    const ids = f.map((q) => { const p = P(...q); return m.v(p, color(null, p)); });
    m.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return m;
}

/**
 * a flat decal lying on an ellipsoid (eyes, brows, mouth, stubble): the outline `poly` ([[u, v], ...], convex or a
 * strip: see `strip`) in the tangent plane at direction `dir` (unit, in the ellipsoid's frame), u to the right, v up,
 * in units of the radius; projected onto the surface and lifted by `lift` units. Fan-triangulated (convex) or as a
 * strip of quads (`strip`: [[u, v, halfWidth], ...] along a line).
 */
export function decal({ part, c, r, R = null, dir, poly = null, strip = null, lift = 0.4, col, sub: subdiv = 1, bump = null }) {
  const m = new Mesh(part, { smooth: 180 });
  const d0 = norm(dir);
  const right = norm(cross([0, 1, 0], d0));   // u axis: the viewer's right looking at the decal (the character's left on a face)
  const upv = norm(cross(d0, right));
  const onSurf = (u, v) => {
    const d = norm(add(d0, add(mul(right, u), mul(upv, v))));
    // the ray from the centre along d (in the ellipsoid's frame) hits the surface at t
    const k = Math.sqrt((d[0] / r[0]) ** 2 + (d[1] / r[1]) ** 2 + (d[2] / r[2]) ** 2);
    const t = (1 / k) * (bump ? bump(d) : 1);
    let p = mul(d, t);
    const n = norm([p[0] / r[0] ** 2, p[1] / r[1] ** 2, p[2] / r[2] ** 2]);
    p = add(p, mul(n, lift));
    if (R) p = rot(R, p);
    return add(c, p);
  };
  const color = typeof col === 'function' ? col : () => col;
  if (poly) {
    // subdivided fan around the centroid
    const cu = poly.reduce((s, q) => s + q[0], 0) / poly.length, cv = poly.reduce((s, q) => s + q[1], 0) / poly.length;
    const ci = m.v(onSurf(cu, cv), color());
    const ids = poly.map(([u, v]) => m.v(onSurf(u, v), color()));
    for (let i = 0; i < ids.length; i++) m.tri(ci, ids[i], ids[(i + 1) % ids.length]);
  }
  if (strip) {
    let prev = null;
    for (let i = 0; i < strip.length; i++) {
      const [u, v, hw] = strip[i];
      const nx = strip[Math.min(i + 1, strip.length - 1)], pv = strip[Math.max(i - 1, 0)];
      let du = nx[0] - pv[0], dv = nx[1] - pv[1];
      const l = Math.hypot(du, dv) || 1; du /= l; dv /= l;
      const a = m.v(onSurf(u - dv * hw, v + du * hw), color()), b = m.v(onSurf(u + dv * hw, v - du * hw), color());
      if (prev) m.quad(prev[0], prev[1], b, a);
      prev = [a, b];
    }
  }
  void subdiv;
  return m;
}

/** points of an ellipse outline (for decals): centre (u, v), radii (a, b), n points, rotated by ang */
export function ellipsePoly(u, v, a, b, n = 8, ang = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    const x = Math.cos(t) * a, y = Math.sin(t) * b;
    out.push([u + x * Math.cos(ang) - y * Math.sin(ang), v + x * Math.sin(ang) + y * Math.cos(ang)]);
  }
  return out;
}
