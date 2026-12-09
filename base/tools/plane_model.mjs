#!/usr/bin/env node
// The flyable plane's model (docs/knowledge/engineering/plane.md): writes base/src/earth64/model/plane_model.inc.c.
// An original single-seat VTOL attack jet in military low-vis greys (a Harrier / F-16 / F-35-class shape of our own,
// no real air force's markings): a pointed nose with a dark radome and an anti-glare panel, a bubble canopy (smoked
// glass), D-shaped side intakes, shoulder wings swept 38 degrees with anhedral, twin canted fins, all-moving
// tailplanes, four swivelling lift nozzles, a round afterburning exhaust, tricycle gear, and stores: wingtip
// dogfight missiles, a guided missile and a rocket pod under each wing.
// Lofted and lit like the car (baked sun, smooth normals, a slight sheen), two-tone camouflage greys in the vertex
// colours, panel lines from one 32x32 I4 texture (box / arc mapped at TX units a texel). N64-cheap (~1300 triangles,
// and a ~300-triangle far model for parked jets). Moving parts are their own display lists, modelled about their
// hinge (e64_plane.c's geo layout turns them): the tailplanes (pitch + roll), the rudders, the ailerons, the lift
// nozzles, the gear (up in flight), the nozzle's glow and the afterburner flame (scaled by the throttle).
// Plus the parked jet's collision (the fuselage, the intakes and the wings: Mario can stand on them).
//   node base/tools/plane_model.mjs [--json out.json]   (--json: the triangles for tests/world/jet_preview.py)
// Local frame: units (1 cm), origin on the ground under the main wheels, nose +z, up +y, the left wing +x.
import fs from 'node:fs';

const FILE = new URL('../src/earth64/model/plane_model.inc.c', import.meta.url);
const JSON_OUT = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

// ---- light (baked like the map: the sun high, front left)
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const LD = norm([-0.35, 0.85, 0.4]);
const HV = norm([LD[0], LD[1] + 0.6, LD[2] - 0.2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const faceN = (a, b, c) => norm(cross(sub(b, a), sub(c, a)));
const lightOf = (n) => 0.46 + 0.58 * Math.max(0, dot(n, LD)) + 0.1 * Math.max(0, n[1]);
const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(v)));

// ---- paint: two-tone greys (a darker disruptive pattern on the upper surfaces, a light belly)
const COL = {
  grey: [120, 127, 133], greyD: [76, 83, 90], greyL: [168, 172, 176], radome: [74, 78, 84], antiglare: [46, 50, 55],
  tub: [34, 36, 40], seat: [44, 46, 50], frame: [58, 62, 68], intake: [12, 12, 15], lip: [150, 156, 162],
  steel: [92, 86, 80], burnt: [58, 50, 46], tyre: [22, 22, 24], gear: [196, 198, 198], bay: [40, 42, 46],
  white: [222, 224, 222], olive: [92, 98, 70], band: [216, 178, 40], seeker: [40, 44, 52], pod: [104, 110, 108],
  tubes: [20, 20, 22], fintip: [70, 76, 82], walk: [64, 68, 74], warnY: [236, 196, 40], warnR: [196, 40, 36],
  pylon: [112, 118, 124],
};
const GLOSS = { grey: 22, greyD: 18, greyL: 18, radome: 20, white: 30, olive: 14, pod: 16, steel: 26, lip: 18 };
const UNLIT = {
  glow: [255, 178, 72], glowC: [255, 236, 170], cold: [44, 40, 40], navR: [255, 40, 30], navG: [40, 255, 90],
  navW: [255, 255, 240],
};
// the disruptive pattern: smooth noise over the body (big soft patches, the vertex colours blend them)
const camo = (p) => Math.sin(p[0] / 74 + 1.3) * Math.sin(p[2] / 118 + 0.7) + 0.7 * Math.sin((p[0] * 0.6 + p[2]) / 66 + 2.1)
  + 0.45 * Math.sin(p[1] / 41 + p[2] / 90 + 0.4);
function paintOf(p, n) {
  // the belly light, the sides and top grey with the darker patches
  const up = n[1];
  const pat = Math.max(0, Math.min(1, (camo(p) - 0.15) / 0.5));
  const top = COL.grey.map((c, i) => c + (COL.greyD[i] - c) * pat);
  const k = Math.max(0, Math.min(1, (-up - 0.05) / 0.45));   // facing down: the belly colour
  return top.map((c, i) => c + (COL.greyL[i] - c) * k);
}
function shade(m, p, n) {
  if (UNLIT[m]) return [...UNLIT[m]];
  const c = m === 'paint' ? paintOf(p, n) : COL[m];
  if (!c) throw new Error('no material ' + m);
  const k = lightOf(n), g = (GLOSS[m] ?? (m === 'paint' ? 22 : 0)) * Math.pow(Math.max(0, dot(n, HV)), 10);
  return c.map((v) => clamp8(v * k + g));
}

// ---- parts: lists of triangles { v: [p, p, p], n: [n, n, n] (vertex normals), uv: [uv, uv, uv] | null, m }
const TX = 3;                                // units a texel of the panel texture
const parts = {};
const part = (name) => (parts[name] = parts[name] || []);
const tri = (list, a, b, c, m, na, nb, nc, uv) => {
  const f = faceN(a, b, c);
  if (!Number.isFinite(f[0]) || Math.hypot(...cross(sub(b, a), sub(c, a))) < 1e-3) return;
  list.push({ v: [a, b, c], n: [na || f, nb || f, nc || f], m, uv: uv || null });
};
const flip = (t) => { t.v = [t.v[0], t.v[2], t.v[1]]; t.n = [t.n[0], t.n[2], t.n[1]].map((n) => n.map((x) => -x)); if (t.uv) t.uv = [t.uv[0], t.uv[2], t.uv[1]]; };
// every closed piece is wound outwards (its signed volume > 0: SM64 draws the counter-clockwise side)
function orient(list, from, open, centre) {
  const ts = list.slice(from);
  let v = 0;
  if (open) {
    const all = ts.flatMap((t) => t.v);
    const c = centre || all.reduce((a, p) => [a[0] + p[0] / all.length, a[1] + p[1] / all.length, a[2] + p[2] / all.length], [0, 0, 0]);
    for (const t of ts) v += dot(faceN(...t.v), sub(t.v[0], c));
  } else {
    for (const t of ts) v += dot(t.v[0], cross(t.v[1], t.v[2]));
  }
  if (v < 0) for (const t of ts) flip(t);
}
// a loft of rings (same point count, each ring wound the same way) -> smooth normals; matOf(ring i, point k, centre)
// per quad; caps close the ends with a fan (flat). uv: 'z' / 'x' / 'y' (along that axis x the arc round the ring),
// 'xz' / 'zy' (planar), or null (no panel lines)
function loft(list, rings, matOf, { capFront = null, capBack = null, closed = true, uv = null, sharp = false } = {}) {
  const from = list.length;
  const R = rings.length, N = rings[0].length, K = closed ? N : N - 1;
  const vn = rings.map((r) => r.map(() => [0, 0, 0]));
  const arc = rings.map((r) => { const s = [0]; for (let k = 1; k <= N; k++) s.push(s[k - 1] + Math.hypot(...sub(r[k % N], r[k - 1]))); return s; });
  const AX = { x: 0, y: 1, z: 2 };
  const uvOf = (i, k) => {
    const p = rings[i][k % N];
    if (!uv) return null;
    if (uv === 'xz') return [p[0], p[2]];
    if (uv === 'zy') return [p[2], p[1]];
    return [p[AX[uv]], arc[i][k]];
  };
  const quads = [];
  for (let i = 0; i + 1 < R; i++) {
    for (let k = 0; k < K; k++) {
      const k2 = (k + 1) % N;
      const q = [[i, k], [i + 1, k], [i + 1, k2], [i, k2]];
      const P = q.map(([a, b]) => rings[a][b]);
      let n = cross(sub(P[2], P[0]), sub(P[3], P[1]));
      if (Math.hypot(...n) < 1e-6) n = cross(sub(P[1], P[0]), sub(P[3], P[0]));
      for (const [a, b] of q) for (let d = 0; d < 3; d++) vn[a][b][d] += n[d];
      const mid = mul(P.reduce(add, [0, 0, 0]), 0.25);
      quads.push({ q, m: matOf(i, k, mid), uvs: [uvOf(i, k), uvOf(i + 1, k), uvOf(i + 1, k + 1), uvOf(i, k + 1)], fn: norm(n) });
    }
  }
  for (const { q, m, uvs, fn } of quads) {
    const P = q.map(([a, b]) => rings[a][b]), Nn = sharp ? [fn, fn, fn, fn] : q.map(([a, b]) => norm(vn[a][b]));
    tri(list, P[0], P[1], P[2], m, Nn[0], Nn[1], Nn[2], uv ? [uvs[0], uvs[1], uvs[2]] : null);
    tri(list, P[0], P[2], P[3], m, Nn[0], Nn[2], Nn[3], uv ? [uvs[0], uvs[2], uvs[3]] : null);
  }
  const cap = (ring, m, flipIt) => {
    const c = ring.reduce((a, p) => [a[0] + p[0] / N, a[1] + p[1] / N, a[2] + p[2] / N], [0, 0, 0]);
    for (let k = 0; k < N; k++) { const a = ring[k], b = ring[(k + 1) % N]; if (flipIt) tri(list, c, b, a, m); else tri(list, c, a, b, m); }
  };
  if (capFront) cap(rings[0], capFront, false);
  if (capBack) cap(rings[R - 1], capBack, true);
  orient(list, from, !closed);
}
// a closed box between two corners, flat faces
function box(list, x0, x1, y0, y1, z0, z1, m) {
  const p = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const F = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]], from = list.length;
  for (const f of F) { tri(list, p(f[0]), p(f[1]), p(f[2]), m); tri(list, p(f[0]), p(f[2]), p(f[3]), m); }
  orient(list, from, false);
}
// a thin plate, both sides (fins of the stores): a quad a-b-c-d
function plate(list, a, b, c, d, m) {
  tri(list, a, b, c, m); tri(list, a, c, d, m);
  tri(list, a, c, b, m); tri(list, a, d, c, m);
}
// a ring of n points round an axis (the axis 'x' or 'z'), centre c, radii
const circle = (axis, c, r, n, ry = r, phase = 0) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * Math.PI * 2 + phase, s = Math.sin(a), co = Math.cos(a);
  return axis === 'z' ? [c[0] + s * r, c[1] + co * ry, c[2]] : axis === 'x' ? [c[0], c[1] + co * ry, c[2] + s * r] : [c[0] + s * r, c[1], c[2] + co * ry];
});
// a wheel: a prism across x at (cx, cy, cz)
function wheel(list, cx, cy, cz, r, w, n, m, hub) {
  loft(list, [circle('x', [cx - w / 2, cy, cz], r, n), circle('x', [cx + w / 2, cy, cz], r, n)], () => m, { capFront: hub, capBack: hub, sharp: false });
}
// a round rod from a to b (radius r, n sides)
function rod(list, a, b, r, n, m) {
  const d = norm(sub(b, a)), u = norm(Math.abs(d[1]) < 0.9 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0])), v = cross(d, u);
  const ring = (c) => Array.from({ length: n }, (_, k) => { const t = (k / n) * Math.PI * 2; return add(c, add(mul(u, Math.cos(t) * r), mul(v, Math.sin(t) * r))); });
  loft(list, [ring(a), ring(b)], () => m, { capFront: m, capBack: m });
}

// ================================================================================================ the airframe
// ---- the fuselage: rings of 14 points (squircle sections), stations nose to tail:
// [z, half width, centre y, half height up, half height down, squareness e, cockpit dip]
const FN = 12;
const section = (z, w, yc, ht, hb, e, dip = 0) => Array.from({ length: FN }, (_, k) => {
  const a = (k / FN) * Math.PI * 2; // 0 = top, going round over the left (+x) side
  const s = Math.sin(a), c = Math.cos(a);
  const x = w * Math.sign(s) * Math.pow(Math.abs(s), e), y = (c >= 0 ? ht : hb) * Math.sign(c) * Math.pow(Math.abs(c), e);
  const d = dip && c > 0.75 ? dip * (c - 0.75) / 0.25 : 0;
  return [x, yc + y - d, z];
});
const ST = [
  [566, 1.5, 152, 1.5, 1.5, 0.9], [526, 16, 151, 15, 15, 0.88], [456, 34, 150, 33, 35, 0.82],
  [336, 51, 149, 50, 55, 0.74], [256, 57, 150, 56, 64, 0.7], [176, 60, 150, 58, 70, 0.68],
  [96, 62, 150, 56, 76, 0.66, 14], [6, 64, 150, 55, 78, 0.65, 16], [-84, 64, 151, 56, 78, 0.65, 14],
  [-170, 62, 153, 58, 76, 0.65], [-260, 56, 155, 54, 70, 0.66], [-340, 49, 157, 46, 62, 0.7], [-400, 45, 158, 41, 52, 0.75],
  [-432, 43, 158, 39, 45, 0.8],
];
const COCK0 = 150, COCK1 = -140;                 // the cockpit opening (z) under the canopy
const NOZ_Y = 158, NOZ_Z = -432;                 // the exhaust's axis and where the fuselage ends
function fuselage(list, lod) {
  const st = lod ? ST.filter((_, i) => [0, 2, 4, 6, 8, 10, 12, 13].includes(i)) : ST;
  const n = lod ? 8 : FN;
  const sec = (s) => lod ? section(...s.slice(0, 6)).filter((_, k) => k % 2 === 0).slice(0, n) : section(...s);
  const rings = st.map(sec);
  loft(list, rings, (i, k, c) => {
    const z = c[2], topK = k === 0 || k === n - 1;
    const upper = k < n / 4 || k >= n - n / 4;
    if (!lod && topK && z < COCK0 && z > COCK1) return 'tub';
    if (z > 470) return 'radome';
    if (upper && z > COCK0 && z < 330 && topK) return 'antiglare';
    if (z < -400) return 'steel';
    return 'paint';
  }, { capFront: 'radome', capBack: 'burnt', uv: lod ? null : 'z' });
}
// ---- the intakes: D-shaped trunks on the fuselage's sides, a lip, a dark mouth, merging aft
const INTAKE = [ // z, centre x, half width, centre y, half height, scale of the mouth (inner ring)
  [104, 74, 21, 150, 38], [134, 78, 28, 150, 48], [118, 81, 32, 149, 53], [20, 82, 33, 147, 54],
  [-160, 74, 25, 144, 44], [-280, 56, 12, 148, 26],
];
function intakes(list, lod) {
  const n = lod ? 6 : 8;
  for (const side of [1, -1]) {
    const it = lod ? INTAKE.slice(1).filter((_, i) => i !== 1) : INTAKE;
    const rings = it.map(([z, cx, w, cy, h]) => Array.from({ length: n }, (_, k) => {
      const a = (k / n) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), e = 0.72;
      // D-shaped: the inner side flat against the fuselage
      const xs = s >= 0 ? w * Math.pow(s, e) : -w * 0.55 * Math.pow(-s, 1.6);
      return [side * (cx + xs), cy + h * Math.sign(c) * Math.pow(Math.abs(c), e), z];
    }));
    loft(list, rings, (i) => (lod ? 'paint' : i === 0 ? 'intake' : i === 1 ? 'lip' : 'paint'), { capFront: 'intake', capBack: 'paint', uv: lod ? null : 'z' });
  }
}
// ---- the wings: an airfoil lofted from the root to the tip, swept, anhedral; the outer part ends at the aileron's
// hinge (the aileron is its own part)
const ANH = 10 * Math.PI / 180;               // anhedral
const WY = 190, WX0 = 50;                       // the wing's root (mid-plane y) and its root station
const wingY = (x) => WY - (Math.abs(x) - WX0) * Math.tan(ANH);
const LE = (x) => 30 - (Math.abs(x) - WX0) * (214 / 270);     // the leading edge, swept 38 degrees
const TE = -250, HINGE_Z = -214;                // the straight trailing edge, the aileron's hinge line
const AIL0 = 176, AIL1 = 320, TIP = 320;        // the aileron's span; the tip
const thick = (x) => 22 - (Math.abs(x) - WX0) * (14 / 270);
const AF = [[0, 0], [0.08, 0.6], [0.35, 1.0], [1.0, 0.18], [1.0, -0.14], [0.45, -0.4], [0.08, -0.34]];
const wingSection = (x, le, te, t, y, af = AF) => af.map(([u, v]) => [x, y + v * t * 0.5, le + u * (te - le)]);
function wings(list, lod) {
  for (const side of [1, -1]) {
    const ring = (x, te) => wingSection(side * x, LE(x), te, thick(x), wingY(x));
    if (lod) {
      loft(list, [ring(WX0, TE), ring(TIP, TE)], () => 'paint', { capBack: 'paint' });
      continue;
    }
    loft(list, [ring(WX0, TE), ring(AIL0, TE)], (i, k) => (k === 0 || k === 6 ? 'paint' : 'paint'), { capBack: 'paint', uv: 'xz' });
    loft(list, [ring(AIL0, HINGE_Z), ring(TIP, HINGE_Z)], () => 'paint', { capFront: 'paint', capBack: 'fintip', uv: 'xz' });
  }
}
// ---- the twin fins, canted out 16 degrees; the rudders (their own part) at the trailing edge below
const CANT = 16 * Math.PI / 180;
const FIN_X = 30, FIN_Y = 192;                  // the fin's root line on the spine
const FIN = [ // height, LE z, TE z (the hinge line at RUD_Z), thickness
  [-10, -190, -384, 13], [0, -200, -384, 13], [148, -340, -384, 6.5], [176, -366, -384, 5], [182, -372, -382, 3],
];
const RUD_Z = -384, RUD_H0 = 10, RUD_H1 = 116, RUD_C = 40;
const finPt = (side, h, tx, z) => [side * (FIN_X + h * Math.sin(CANT) + tx * Math.cos(CANT)), FIN_Y + h * Math.cos(CANT) - tx * Math.sin(CANT), z];
function fins(list, lod) {
  const FAF = [[0, 0], [0.12, 0.8], [0.45, 1.0], [1.0, 0.3], [1.0, -0.3], [0.45, -1.0], [0.12, -0.8]];
  for (const side of [1, -1]) {
    const F = lod ? [FIN[1], FIN[3]] : FIN;
    const rings = F.map(([h, le, te, t]) => FAF.map(([u, v]) => finPt(side, h, v * t * 0.5, le + u * (te - le))));
    loft(list, rings, (i) => (i >= F.length - 2 && !lod ? 'fintip' : 'paint'), { capBack: 'fintip', uv: lod ? null : 'zy' });
  }
}
// ---- the exhaust: a round nozzle (petals), its inner wall back to the glowing turbine face (its own part)
const NOZ_R = 40;
function nozzle(list, lod) {
  const n = lod ? 8 : 10;
  const c = (z, r) => circle('z', [0, NOZ_Y, z], r, n);
  if (lod) {
    loft(list, [c(NOZ_Z + 4, NOZ_R), c(NOZ_Z - 36, NOZ_R - 6)], () => 'steel', { capBack: 'burnt' });
    return;
  }
  // outer: the shroud, the petals (darker), the lip, then the inner wall
  const rings = [c(NOZ_Z + 6, NOZ_R + 1), c(NOZ_Z - 40, NOZ_R - 6), c(NOZ_Z - 42, NOZ_R - 9), c(NOZ_Z - 18, NOZ_R - 12)];
  loft(list, rings, (i, k) => (i === 0 ? (k & 1 ? 'burnt' : 'steel') : 'burnt'), { uv: null, closed: true });
}
// ---- the canopy: smoked glass (its own transparent list) on a dark frame; the windscreen's bow and a sill rail
const CAN = [ // z, half width, sill y, top y
  [200, 6, 204, 206], [156, 34, 199, 230], [100, 45, 197, 257], [36, 50, 196, 271], [-36, 50, 196, 273],
  [-100, 46, 198, 265], [-156, 37, 201, 245], [-206, 18, 205, 220], [-226, 4, 207, 210],
];
const canRing = (z, w, ys, yt, M = 6, grow = 0) => Array.from({ length: M + 1 }, (_, j) => {
  const t = -Math.PI / 2 + (j / M) * Math.PI, s = Math.sin(t), c = Math.cos(t);
  return [(w + grow) * s, ys + (yt - ys + grow) * Math.pow(c, 0.75), z];
});
function canopyFrame(list) {
  // the bow over the windscreen's back edge, a thin dark hoop just outside the glass
  const zb = 150, r = CAN[1];
  const ringAt = (z, g) => { const k = (156 - z) / 56, w = r[1] + (CAN[2][1] - r[1]) * k, ys = r[2] + (CAN[2][2] - r[2]) * k, yt = r[3] + (CAN[2][3] - r[3]) * k; return canRing(z, w, ys, yt, 6, g); };
  loft(list, [ringAt(zb + 5, 1.5), ringAt(zb - 5, 1.5)], () => 'frame', { closed: false });
  // the sill rails, both sides (a low dark strip where the glass meets the fuselage)
  for (const side of [1, -1]) {
    const pts = CAN.slice(1, -1).map(([z, w, ys]) => [side * (w + 1.5), ys + 1, z]);
    const lo = CAN.slice(1, -1).map(([z, w, ys]) => [side * (w + 3.5), ys - 6, z]);
    loft(list, [pts, lo], () => 'frame', { closed: false });
  }
  // the canopy's rear frame (the bubble's end over the spine)
  const zr = -170, a = CAN[6], b = CAN[7];
  const k = (a[0] - zr) / (a[0] - b[0]);
  const w = a[1] + (b[1] - a[1]) * k, ys = a[2] + (b[2] - a[2]) * k, yt = a[3] + (b[3] - a[3]) * k;
  loft(list, [canRing(zr + 4, w + 2, ys, yt, 6, 1.5), canRing(zr - 6, w - 6, ys + 1, yt - 8, 6, 1.5)], () => 'frame', { closed: false });
}
function canopyGlass(list) {
  loft(list, CAN.map(([z, w, ys, yt]) => canRing(z, w, ys, yt)), () => 'glass', { closed: false });
}
// ---- the cockpit: the tub (fuselage top, dark), the ejection seat behind the pilot, the coaming ahead
function cockpit(list) {
  box(list, -26, 26, 96, 232, -52, -34, 'seat');          // the seat's back
  box(list, -20, 20, 226, 252, -54, -36, 'seat');          // the headrest
  box(list, -38, 38, 176, 198, 118, 150, 'tub');           // the coaming over the instruments
}
// ---- small markings: warning triangles under the canopy, a walkway line on each wing root, navigation lights
function markings(list) {
  for (const side of [1, -1]) {
    const x = side * 61.5, y = 168, z = 126;
    const a = [x, y + 9, z], b = [x, y - 6, z + 9], c = [x, y - 6, z - 9];
    const from = list.length;
    tri(list, a, b, c, 'warnR');
    orient(list, from, true, [0, y, z]);
    const f2 = list.length;
    const s = 0.55, cc = [x, y - 1, z];
    tri(list, add(cc, mul(sub(a, cc), s)).map((v, i) => (i === 0 ? v + side * 0.6 : v)), add(cc, mul(sub(b, cc), s)).map((v, i) => (i === 0 ? v + side * 0.6 : v)), add(cc, mul(sub(c, cc), s)).map((v, i) => (i === 0 ? v + side * 0.6 : v)), 'warnY');
    orient(list, f2, true, [0, y, z]);
  }
}
function navLights(list) {
  for (const [side, m] of [[1, 'navR'], [-1, 'navG']]) {
    const x = side * (TIP + 4), y = wingY(TIP) + 2, z = LE(TIP) - 6;
    plate(list, [x, y - 4, z - 8], [x, y + 4, z - 8], [x, y + 4, z + 2], [x, y - 4, z + 2], m);
  }
  plate(list, [-4, 216, -232], [4, 216, -232], [4, 216, -220], [-4, 216, -220], 'navR');       // the beacon on the spine
}
// ---- the stores: a dogfight missile on each wing tip, a guided missile and a rocket pod under each wing
function missile(list, x, y, z0, len, r, body, n, lod, { band = null, seeker = 'seeker', canards = true } = {}) {
  const c = (z, rr) => circle('z', [x, y, z], rr, n, rr, Math.PI / n);
  const noseL = r * 3.2;
  const rings = [c(z0, r * 0.85), c(z0 + len - noseL, r)];
  loft(list, rings, () => body, { capFront: 'burnt' });
  // the nose cone (seeker)
  const last = rings[rings.length - 1], tip = [x, y, z0 + len];
  const from = list.length;
  for (let k = 0; k < n; k++) tri(list, last[k], last[(k + 1) % n], tip, seeker);
  orient(list, from, true, [x, y, z0 + len - noseL]);
  if (band) {
    const zb = z0 + len - noseL - 10;
    loft(list, [c(zb, r + 0.8), c(zb - 7, r + 0.8)], () => band, { closed: true });
  }
  if (lod) return;
  // tail fins and canards: a cross of two plates through the body (45 degrees)
  const fin = (zA, zB, zT, span) => {
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      const d = [Math.cos(a), Math.sin(a), 0];
      const p = (rr, z) => [x + d[0] * rr, y + d[1] * rr, z];
      plate(list, p(-r - span, zA), p(-r - span * 0.6, zT), p(r + span * 0.6, zT), p(r + span, zA), 'fintip');
      void zB;
    }
  };
  fin(z0 + 2, z0 + 30, z0 + 26, r * 1.5);
  if (canards) fin(z0 + len - noseL - 26, 0, z0 + len - noseL - 10, r * 0.8);
}
function stores(list, lod) {
  for (const side of [1, -1]) {
    // wing tip: a launch rail and a slim dogfight missile (white)
    const xt = side * (TIP + 4), yt = wingY(TIP) - 1;
    if (!lod) box(list, xt - 3, xt + 3, yt - 6, yt + 3, -250, LE(TIP) - 8, 'pylon');
    missile(list, xt, yt - 12, -292, 196, 6.5, 'white', lod ? 4 : 6, lod);
    // the outer pylon: a guided missile (olive, a yellow band)
    const xo = side * 236, yo = wingY(236) - thick(236) * 0.4;
    if (!lod) box(list, xo - 4, xo + 4, yo - 20, yo + 2, -176, -40, 'pylon');
    missile(list, xo, yo - 36, -214, 200, 12, 'olive', lod ? 5 : 6, lod, { band: lod ? null : 'band', canards: false });
    // the inner pylon: a rocket pod (the tubes' dark face)
    const xi = side * 136, yi = wingY(136) - thick(136) * 0.4;
    if (!lod) box(list, xi - 4, xi + 4, yi - 20, yi + 2, -150, -10, 'pylon');
    const n = lod ? 5 : 6, cpod = (z, r) => circle('z', [xi, yi - 40, z], r, n, r, Math.PI / n);
    loft(list, lod ? [cpod(-186, 18), cpod(30, 18)] : [cpod(-190, 15), cpod(-176, 18), cpod(32, 17)], () => 'pod', { capFront: 'tubes', capBack: 'tubes' });
  }
}
// ---- the gear: a nose leg with one wheel, two main legs with doors (its own part: up in flight)
function gear(list) {
  // nose
  rod(list, [0, 112, 372], [0, 24, 376], 4.5, 4, 'gear');
  wheel(list, 0, 20, 380, 20, 11, 8, 'tyre', 'gear');
  box(list, -14, 14, 96, 104, 330, 410, 'bay');
  // mains (under the intakes): a leg, a drag brace, the wheel, the door outboard
  for (const side of [1, -1]) {
    const x = side * 92;
    rod(list, [x, 112, -24], [x, 28, -28], 5.5, 4, 'gear');
    rod(list, [x, 96, 30], [x, 50, -20], 3, 4, 'gear');
    wheel(list, x + side * 4, 26, -28, 26, 16, 8, 'tyre', 'gear');
    box(list, side > 0 ? x + 16 : x - 18, side > 0 ? x + 18 : x - 16, 62, 112, -70, 20, 'paint');
  }
}
// ---- the lift nozzles: two pairs about lateral axes (a drum and a short duct, pointing aft in cruise)
const NOZ_F = [0, 118, 24], NOZ_R2 = [0, 110, -150];
function liftNozzles(list, x, r) {
  for (const side of [1, -1]) {
    const cx = side * x;
    // the drum (the bearing) across x, then the duct aft, a little curved down, its mouth dark
    const c = (z, y, rr) => circle('z', [cx, y, z], rr, 6, rr * 0.9);
    loft(list, [c(14, 0, r * 0.7), c(0, 0, r), c(-56, -6, r * 0.84)], (i) => (i ? 'steel' : 'burnt'), { capFront: 'burnt', capBack: 'intake' });
  }
}

// ================================================================================================ the moving parts
// tailplanes: all-moving, about the pivot (0, 150, -392); one list each side
export const STAB = [0, 150, -392];
function stab(list, side) {
  const S = [[34, -322, -452, 12], [118, -380, -452, 8], [190, -420, -452, 5]];
  const rings = S.map(([x, le, te, t]) => wingSection(side * x, le - STAB[2], te - STAB[2], t, 0));
  loft(list, rings, (i) => (i === 2 ? 'fintip' : 'paint'), { capBack: 'fintip', uv: 'xz' });
}
// rudders: about their hinge, in the fin's own upright frame (the geo layout cants them); the hinge's midpoint
const RUD_HM = (RUD_H0 + RUD_H1) / 2;
export const RUD = [FIN_X + RUD_HM * Math.sin(CANT), FIN_Y + RUD_HM * Math.cos(CANT), RUD_Z];
function rudder(list) {
  const s = (h, ch, t) => [[0, 0.8], [0, -0.8], [1, -0.15], [1, 0.15]].map(([u, v]) => [v * t, h - RUD_HM, -u * ch]);
  loft(list, [s(RUD_H0, RUD_C, 6), s(RUD_H1, RUD_C - 6, 4.5)], () => 'paint', { capFront: 'paint', capBack: 'paint', uv: 'zy' });
}
// ailerons: about the hinge line (z = HINGE_Z), in the wing's own frame (the layout tilts them by the anhedral)
const AIL_XM = (AIL0 + AIL1) / 2;
export const AIL = [AIL_XM, wingY(AIL_XM), HINGE_Z];
function aileron(list) {
  const half = (AIL1 - AIL0) / 2;
  const s = (x, t) => [[0, 0.7], [0, -0.7], [1, -0.12], [1, 0.12]].map(([u, v]) => [x, v * t, -u * (HINGE_Z - TE)]);
  loft(list, [s(-half, thick(AIL0) * 0.32), s(half, thick(AIL1) * 0.36)], () => 'paint', { capFront: 'paint', capBack: 'paint', uv: 'xz' });
}
// the glowing turbine face (its own list: dark while the engine is off)
function glowFace(list, m) {
  const n = 12, z = NOZ_Z - 18;
  const ring = circle('z', [0, NOZ_Y, z], NOZ_R - 12, n), c = [0, NOZ_Y, z - 0.5];
  const from = list.length;
  for (let k = 0; k < n; k++) tri(list, c, ring[(k + 1) % n], ring[k], m === 'glow' && k % 2 ? 'glowC' : m);
  orient(list, from, true, [0, NOZ_Y, z + 50]);
}
// the afterburner flame: two translucent cones from the nozzle's exit (origin), the layout scales them
export const FLAME = [0, NOZ_Y, NOZ_Z - 40];
function flame(list) {
  const n = 8;
  const c = (z, r) => circle('z', [0, 0, z], r, n);
  loft(list, [c(0, 27), c(-60, 25), c(-150, 16), c(-260, 1)], (i) => ['f0', 'f1', 'f2'][i], { closed: false });
  loft(list, [c(0, 15), c(-50, 13), c(-110, 1)], (i) => ['c0', 'c1'][i] || 'c1', { closed: false });
}

// ================================================================================================ build
const body = part('body');
fuselage(body, false);
intakes(body, false);
wings(body, false);
fins(body, false);
nozzle(body, false);
cockpit(body);
markings(body);
navLights(body);
stores(body, false);
// the chase view's model (A-007: the jet seen from ~1000 behind is ~6 ms of the RSP in ares): the hero model's
// fuselage, wings, nozzle, cockpit, markings and lights (textured), the far model's intakes, fins and stores (plain)
const mid = part('mid');
fuselage(mid, false);
wings(mid, false);
nozzle(mid, false);
cockpit(mid);
markings(mid);
navLights(mid);
const mid2 = part('mid2');
intakes(mid2, true);
fins(mid2, true);
stores(mid2, true);
const lod = part('lod');
fuselage(lod, true);
intakes(lod, true);
wings(lod, true);
fins(lod, true);
nozzle(lod, true);
stores(lod, true);
{ const L = part('lodstab'); stab(L, 1); stab(L, -1); for (const t of L) t.v = t.v.map((p) => add(p, STAB)); lod.push(...L); }
gear(part('gear'));
stab(part('stabL'), 1);
stab(part('stabR'), -1);
rudder(part('rud'));
aileron(part('ail'));
liftNozzles(part('nozF'), 104, 19);
liftNozzles(part('nozR'), 90, 18);
glowFace(part('glow'), 'glow');
glowFace(part('cold'), 'cold');
canopyGlass(part('glass'));
canopyFrame(part('frame'));
flame(part('flame'));

// ================================================================================================ emit
const TEX = 'e64_plane_panel_tex';
// the panel lines: 32 x 32 I4, a panel's interior near white with a faint grain, the seams darker, a few rivet rows,
// a hatch (a smaller panel) in one corner. Lines are 1 texel and only ~25 % darker (no shimmer at a distance).
function panelTexture() {
  const W = 32, img = new Array(W * W).fill(15);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < W * W; i++) img[i] = rnd() < 0.12 ? 14 : 15;
  const set = (x, y, v) => { img[((y + W) % W) * W + ((x + W) % W)] = Math.min(img[((y + W) % W) * W + ((x + W) % W)], v); };
  for (let k = 0; k < W; k++) { set(k, 0, 11); set(0, k, 11); set(k, 16, 12); }
  for (let k = 0; k < W; k += 4) { set(k + 2, 2, 13); set(2, k + 2, 13); set(k + 2, 18, 13); }
  for (let k = 20; k <= 28; k++) { set(k, 22, 12); set(k, 29, 12); }
  for (let k = 22; k <= 29; k++) { set(20, k, 12); set(28, k, 12); }
  for (let k = 6; k <= 12; k++) set(10, k, 12);
  return img;
}
const pt = panelTexture();
const UNLIT_UV = [8.5 * TX, 8.5 * TX];  // a panel's interior (no line)
function batches(list, col) {
  const out = [];
  let cur = new Map(), curT = [];
  const vkey = (p, c, uv) => `${p.map(Math.round).join(',')}|${c.join(',')}|${uv.map((v) => Math.round(v * 32 / TX)).join(',')}`;
  for (const t of list) {
    const cs = t.v.map((_, i) => col(t, i));
    const uvs = t.v.map((_, i) => (t.uv && t.uv[i] ? t.uv[i] : UNLIT_UV));
    const ks = t.v.map((p, i) => vkey(p, cs[i], uvs[i]));
    const fresh = new Set(ks.filter((k) => !cur.has(k)));
    if (cur.size + fresh.size > 32) { out.push({ verts: [...cur.values()], tris: curT }); cur = new Map(); curT = []; }
    const idx = ks.map((k, i) => { if (!cur.has(k)) cur.set(k, { i: cur.size, p: t.v[i], c: cs[i], uv: uvs[i] }); return cur.get(k).i; });
    if (idx[0] !== idx[1] && idx[1] !== idx[2] && idx[0] !== idx[2]) curT.push(idx);
  }
  if (curT.length) out.push({ verts: [...cur.values()], tris: curT });
  return out;
}
const hex = (v) => `0x${v.toString(16).padStart(2, '0')}`;
const vline = (p, c, uv) => `    {{{${p.map((v) => String(Math.round(v)).padStart(5)).join(', ')}}, 0, {${uv.map((v) => Math.round(v * 32 / TX)).join(', ')}}, {${c.slice(0, 3).map(hex).join(', ')}, ${hex(c[3] ?? 255)}}}},`;
const OPA_HEAD = ['    gsDPPipeSync(),', '    gsDPSetCycleType(G_CYC_2CYCLE),', '    gsDPSetRenderMode(G_RM_FOG_SHADE_A, G_RM_AA_ZB_OPA_SURF2),',
  '    gsSPSetGeometryMode(G_FOG),', '    gsSPClearGeometryMode(G_LIGHTING),', '    gsDPSetTextureLUT(G_TT_NONE),',
  '    gsDPSetCombineLERP(TEXEL0, 0, SHADE, 0, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED),',
  '    gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON),',
  `    gsDPLoadTextureBlock_4b(${TEX}, G_IM_FMT_I, 32, 32, 0, G_TX_WRAP | G_TX_NOMIRROR, G_TX_WRAP | G_TX_NOMIRROR, 5, 5, G_TX_NOLOD, G_TX_NOLOD),`];
const PLAIN_HEAD = ['    gsDPPipeSync(),', '    gsDPSetCycleType(G_CYC_2CYCLE),', '    gsDPSetRenderMode(G_RM_FOG_SHADE_A, G_RM_AA_ZB_OPA_SURF2),',
  '    gsSPSetGeometryMode(G_FOG),', '    gsSPClearGeometryMode(G_LIGHTING),',
  '    gsDPSetCombineLERP(0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED),'];
// translucent lists: one cycle, no fog (the fog would take the shade's alpha), both sides
const XLU_HEAD = ['    gsDPPipeSync(),', '    gsDPSetCycleType(G_CYC_1CYCLE),', '    gsDPSetRenderMode(G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2),',
  '    gsSPClearGeometryMode(G_FOG | G_LIGHTING | G_CULL_BACK),',
  '    gsDPSetCombineLERP(0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, SHADE, 0, 0, 0, SHADE),'];
// the tail leaves the state SM64's next list in the same layer expects: one cycle and the layer's own render mode
// (rendering_graph_node.c sets it once per layer: an XLU list that ended on OPA_SURF made every translucent object
// after it -- the car's tyre smoke, puffs, sparkles -- draw opaque: bug A-002)
const TAIL = (kind) => ['    gsDPPipeSync(),', ...(kind === 'tex' ? ['    gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF),'] : []),
  '    gsDPSetCycleType(G_CYC_1CYCLE),',
  kind === 'xlu' ? '    gsDPSetRenderMode(G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2),' : '    gsDPSetRenderMode(G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2),',
  '    gsSPClearGeometryMode(G_FOG),', '    gsDPSetCombineMode(G_CC_SHADE, G_CC_SHADE),',
  `    gsSPSetGeometryMode(G_LIGHTING${kind === 'xlu' ? ' | G_CULL_BACK' : ''}),`, '    gsSPEndDisplayList(),', '};'];
const out = [
  '// Earth 64: the flyable jet\'s model, made by base/tools/plane_model.mjs (do not edit: run it again).',
  '// An original VTOL attack jet in low-vis greys. Local frame: units, origin on the ground under the main wheels,',
  '// nose +z, up +y, the left wing +x. The moving parts are modelled about their hinges (the #defines).', '',
  `#define E64_PLANE_STAB_PIVOT ${STAB.join(', ')}`,
  `#define E64_PLANE_RUD_X ${RUD[0].toFixed(1)}f`, `#define E64_PLANE_RUD_Y ${RUD[1].toFixed(1)}f`, `#define E64_PLANE_RUD_Z ${RUD[2]}`,
  `#define E64_PLANE_FIN_CANT ${(CANT * 180 / Math.PI).toFixed(0)}`,
  `#define E64_PLANE_AIL_X ${AIL[0]}`, `#define E64_PLANE_AIL_Y ${Math.round(AIL[1])}`, `#define E64_PLANE_AIL_Z ${AIL[2]}`,
  `#define E64_PLANE_ANHEDRAL ${(ANH * 180 / Math.PI).toFixed(0)}`,
  `#define E64_PLANE_NOZF ${NOZ_F.join(', ')}`, `#define E64_PLANE_NOZR ${NOZ_R2.join(', ')}`,
  `#define E64_PLANE_FLAME ${FLAME.join(', ')}`, '',
  `static const u8 ${TEX}[] __attribute__((aligned(8))) = {`,
];
for (let y = 0; y < 32; y++) {
  const row = [];
  for (let x = 0; x < 32; x += 2) row.push(hex((pt[y * 32 + x] << 4) | pt[y * 32 + x + 1]));
  out.push('    ' + row.join(', ') + ',');
}
out.push('};', '');
let nTris = 0;
const counts = {};
const dump = [];
function emitDL(name, list, col, kind = 'tex') {
  const bb = batches(list, col);
  const dl = [`const Gfx ${name}[] = {`, ...(kind === 'xlu' ? XLU_HEAD : kind === 'plain' ? PLAIN_HEAD : OPA_HEAD)];
  let n = 0;
  bb.forEach((b, i) => {
    out.push(`static const Vtx ${name}_v${i}[] = {`, ...b.verts.map((v) => vline(v.p, v.c, v.uv)), '};');
    dl.push(`    gsSPVertex(${name}_v${i}, ${b.verts.length}, 0),`);
    for (let k = 0; k < b.tris.length; k += 2) {
      const a = b.tris[k], c = b.tris[k + 1];
      dl.push(c ? `    gsSP2Triangles(${a.join(', ')}, 0x0, ${c.join(', ')}, 0x0),` : `    gsSP1Triangle(${a.join(', ')}, 0x0),`);
    }
    n += b.tris.length;
    for (const t of b.tris) dump.push({ part: name, xlu: kind === 'xlu', tex: kind === 'tex', v: t.map((j) => b.verts[j].p.map(Math.round)), c: t.map((j) => b.verts[j].c), uv: t.map((j) => b.verts[j].uv.map((q) => q / TX)) });
  });
  counts[name] = n;
  if (!['e64_plane_lod_dl', 'e64_plane_mid_dl', 'e64_plane_mid2_dl'].includes(name)) nTris += n;
  out.push(...dl, ...TAIL(kind), '');
}
const lit = (t, i) => shade(t.m, t.v[i], t.n[i]);
emitDL('e64_plane_body_dl', parts.body, lit);
emitDL('e64_plane_lod_dl', parts.lod, lit, 'plain');
emitDL('e64_plane_mid_dl', parts.mid, lit);
emitDL('e64_plane_mid2_dl', parts.mid2, lit, 'plain');
emitDL('e64_plane_gear_dl', parts.gear, lit, 'plain');
emitDL('e64_plane_frame_dl', parts.frame, lit, 'plain');
emitDL('e64_plane_stab_l_dl', parts.stabL, lit);
emitDL('e64_plane_stab_r_dl', parts.stabR, lit);
emitDL('e64_plane_rud_dl', parts.rud, lit);
emitDL('e64_plane_ail_dl', parts.ail, lit);
emitDL('e64_plane_nozf_dl', parts.nozF, lit, 'plain');
emitDL('e64_plane_nozr_dl', parts.nozR, lit, 'plain');
emitDL('e64_plane_glow_dl', parts.glow, lit, 'plain');
emitDL('e64_plane_cold_dl', parts.cold, lit, 'plain');
// the canopy: smoked glass, darker and clearer low down, a bright sheen where it faces the sun, a gold tint on top
emitDL('e64_plane_glass_dl', parts.glass, (t, i) => {
  const n = t.n[i], p = t.v[i];
  const spec = Math.pow(Math.max(0, dot(n, HV)), 6), up = Math.max(0, n[1]);
  const base = [44 + 40 * up, 56 + 34 * up, 70 + 16 * up];
  const c = base.map((v) => clamp8(v + 120 * spec));
  const a = clamp8(84 + 40 * up + 60 * spec + (p[1] < 205 ? 30 : 0));
  return [...c, a];
}, 'xlu');
// the flame: a blue-white core in an orange plume fading to nothing
emitDL('e64_plane_flame_dl', parts.flame, (t, i) => {
  const z = t.v[i][2], m = t.m;
  if (m[0] === 'c') { const k = Math.min(1, -z / 110); return [255, clamp8(250 - 60 * k), clamp8(230 - 150 * k), clamp8(230 * (1 - k))]; }
  const k = Math.min(1, -z / 260);
  return [255, clamp8(170 - 110 * k), clamp8(70 - 60 * k), clamp8(170 * Math.pow(1 - k, 1.3))];
}, 'xlu');

// ---- the parked jet's collision: the nose, the middle with the intakes, the tail, the wings (Mario stands on them)
{
  const V = [], T = { top: [], wall: [] };
  const boxC = (x0, x1, y0, y1, z0, z1) => {
    const b = V.length;
    for (let i = 0; i < 8; i++) V.push([i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0]);
    T.top.push([b + 2, b + 6, b + 7], [b + 2, b + 7, b + 3]);
    for (const f of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]]) T.wall.push([b + f[0], b + f[1], b + f[2]], [b + f[0], b + f[2], b + f[3]]);
  };
  boxC(-52, 52, 92, 204, 150, 540);
  boxC(-112, 112, 74, 206, -250, 150);
  boxC(-50, 50, 96, 200, -440, -250);
  boxC(-310, 310, 150, 186, -246, -40);
  const nrm = (t) => { const [a, b, c] = t.map((i) => V[i]); return cross(sub(b, a), sub(c, b)); };
  const fix = (t, want) => (dot(nrm(t), want(t)) >= 0 ? t : [t[0], t[2], t[1]]);
  const ctr = (t) => t.map((i) => V[i]).reduce((a, p) => [a[0] + p[0] / 3, a[1] + p[1] / 3, a[2] + p[2] / 3], [0, 0, 0]);
  const top = T.top.map((t) => fix(t, () => [0, 1, 0]));
  const wall = T.wall.map((t) => { const bi = Math.floor(t[0] / 8) * 8, bc = [0, 1, 2].map((d) => (V[bi][d] + V[bi + 7][d]) / 2); return fix(t, () => sub(ctr(t), bc)); });
  out.push('const Collision e64_plane_collision[] = {', '    COL_INIT(),', `    COL_VERTEX_INIT(${V.length}),`,
    ...V.map((p) => `    COL_VERTEX(${p.join(', ')}),`),
    `    COL_TRI_INIT(SURFACE_NOT_SLIPPERY, ${top.length}),`, ...top.map((t) => `    COL_TRI(${t.join(', ')}),`),
    `    COL_TRI_INIT(SURFACE_NO_CAM_COLLISION_77, ${wall.length}),`, ...wall.map((t) => `    COL_TRI(${t.join(', ')}),`),
    '    COL_TRI_STOP(),', '    COL_END(),', '};', '');
}
fs.writeFileSync(FILE, out.join('\n'));
if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({ tris: dump, tex: pt, hinges: { STAB, RUD, AIL, NOZ_F, NOZ_R: NOZ_R2, FLAME, CANT: CANT * 180 / Math.PI, ANH: ANH * 180 / Math.PI } }));
}
console.log(`jet: ${nTris} triangles (lod ${counts.e64_plane_lod_dl}, chase body ${counts.e64_plane_mid_dl} + ${counts.e64_plane_mid2_dl}); ${Object.entries(counts).map(([k, v]) => `${k.replace('e64_plane_', '').replace('_dl', '')} ${v}`).join(', ')}`);
