// Thomas Jefferson Memorial, Washington D.C. (1939-1943, John Russell Pope, completed by Eggers & Higgins; statue
// Rudulph Evans 1947, pediment Adolph Weinman): a domed rotunda after the Pantheon in white Danby (Vermont) marble on
// the Tidal Basin's south shore, facing north to the White House. Model frame = OSM's (x east, z south, bearing 0);
// y = 0 is the plaza at the foot of the steps (docs/knowledge/landmarks/jefferson_memorial.md):
// - the granite terrace (r 44 m, 3.7 m high; OSM's base part 3.7 m) and the landing in front of it;
// - the podium to the floor at 10.26 m (NPS: road to dome top 39.42 m, floor to dome top 29.16 m) with four circular
//   marble steps round the colonnade;
// - the circular colonnade of 26 Ionic columns (13 m, 1.6 m thick) and the portico of 12 (eight in front, two each
//   side) under a pediment with the Committee of Five in relief;
// - the entablature, the cornice, the attic, three stepped rings and the shallow dome (base r 17.8 m);
// - inside: the chamber (26.3 m across; north, east and west openings), the coffered dome, the inscription panels and
//   the standing bronze figure (5.8 m) on its black granite pedestal (1.83 m);
// - the broad steps from the plaza, flanked by granite buttresses.
import { prism, box, polyFill, lathe, stairs, ngon } from '../lib/shapes.mjs';
import { loft } from '../lib/loft.mjs';
import { Canvas, hex, scale, noise2 } from '../lib/tex.mjs';

export const SPEC = {
  id: 'jefferson_memorial', name: 'Thomas Jefferson Memorial', wikidata: 'Q1330970',
  lat: 38.88138, lon: -77.036555, bearing: 0, heightM: 39.4,
  // (anchor: the rotunda's axis, from the drum's ring in the DC core's building parts; no fit -- the terrace, the
  // steps and the parts are different outlines)
  fit: { enabled: false },
  // (the far mesh stays to the horizon: it is the view across the Tidal Basin)
  lodM: { near: 75, mid: 260, far: 20000 },
  budget: { near: 13400, mid: 7100, far: 1700, collision: 1800, texBytes: 40000 },
};

const MARBLE = hex('#f1eee6'), MARBLE_D = hex('#d2cdc1'), GRANITE = hex('#bdb5a8'), GRANITE_D = hex('#a39b8e');
const FLOOR = hex('#c9b9ab'), LIME = hex('#ddd5c4'), BRONZE = hex('#4b4336'), BLACK = hex('#2e2c29');

const F = 10.26;              // the floor (the stylobate) over the plaza
const T = 3.7;                // the terrace
const RC = 24.0, CR = 0.8;    // the colonnade's circle and the columns' radius
const CH = 13.0;              // the columns (base to abacus)
const PX = 12.95, SPC = 3.7;  // the portico: outer column line, spacing
const ZB = -Math.sqrt(RC * RC - PX * PX); // the portico's back columns stand on the circle
const ZF = ZB - 2 * SPC;      // its front row
const PE = PX + 1.0;          // the portico's entablature face (x)
const ZE = ZF - 1.0;          // ... (z, front)
const PC = PE + 0.65, ZC = ZE - 0.65; // the portico's cornice
const EN = 3.0;               // the entablature's height over the columns
const KI = 13.15, KO = 18.0;  // the chamber wall, inside / outside
const ZP = ZF - 1.6;          // the portico podium's front (the top of the upper flight)
const XP = 16.5;              // ... its sides
const R0 = 25.6, RS = 0.4, NS = 4, HS = 0.2; // the stylobate's edge, the circular steps
const R4 = R0 + NS * RS;      // the podium wall
const TR = 44;                // the terrace
const XL = 20, ZL = -44;      // the landing and the lower flight
const SW = 14;                // the upper flight's half width (the buttresses beyond, to XP)
const DOME0 = F + 20.8, DOMEH = 29.16 - 20.8, DR = 17.8;

// polar helpers: angle th clockwise from north (x = r sin, z = -r cos)
const P2 = (r, th) => [r * Math.sin(th), -r * Math.cos(th)];
// the distance along the ray th to the outline of (circle r) U (the rectangle |x| <= hx, 0 >= z >= -hz)
function outR(th, r, hx, hz) {
  const s = Math.abs(Math.sin(th)), c = Math.cos(th);
  if (c <= 1e-9) return r;
  const t = Math.min(s > 1e-9 ? hx / s : Infinity, hz / c);
  return Math.max(r, t);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// a quad (or triangle) turned to face `dir` (no flips by hand); uv: given or planar metres
function face(M, mat, pts, dir, uv = null) {
  let n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
  if (pts.length === 4 && Math.hypot(...n) < 1e-9) n = cross(sub(pts[2], pts[0]), sub(pts[3], pts[0]));
  if (Math.hypot(...n) < 1e-9) return;
  let P = pts, U = uv;
  if (dot(n, dir) < 0) { P = [...pts].reverse(); U = uv ? [...uv].reverse() : null; }
  if (!U) {
    const up = Math.abs(dir[1]) > 0.7;
    U = P.map((p) => (up ? [p[0], p[2]] : [Math.abs(dir[0]) > Math.abs(dir[2]) ? p[2] : p[0], -p[1]]));
  }
  if (P.length === 3) M.tri(mat, { p: P[0], uv: U[0] }, { p: P[1], uv: U[1] }, { p: P[2], uv: U[2] });
  else M.quad(mat, P[0], P[1], P[2], P[3], { uv: U });
}
const UP = [0, 1, 0], DOWN = [0, -1, 0];

export function build(M) {
  const near = M.near, far = M.far;
  // ---- textures
  M.tex('marble', () => { const c = new Canvas(32, 32, MARBLE), N = noise2(5); c.ashlar(5, 16, 0.95, { seed: 11, vary: 0.012 }); c.map((x, y, k) => scale(k, 0.985 + 0.03 * N(x / 6, y / 6))); c.fmt = 'ci8'; return c; });
  M.tex('granite', () => { const c = new Canvas(32, 32, GRANITE); c.ashlar(6, 14, 0.88, { seed: 5, vary: 0.04 }).grain(0.05, 1, 4); c.fmt = 'ci8'; return c; });
  M.tex('paving', () => { const c = new Canvas(32, 32, FLOOR); c.ashlar(8, 8, 0.9, { seed: 2, vary: 0.03, offset: 0 }); c.fmt = 'ci4'; return c; });
  // a fluted Ionic shaft: 24 flutes round, 4 a repeat (texM 1 x 4 m)
  M.tex('flutes', () => { const c = new Canvas(32, 16, MARBLE); c.map((x, y, k) => { const t = ((x + 0.5) % 8) / 8; return scale(k, t < 0.14 || t > 0.86 ? 1.03 : 0.84 + 0.16 * Math.sin(t * Math.PI) ** 0.7); }); c.fmt = 'ci4'; return c; });
  // the Ionic capital's face: the two volutes and the egg-and-dart echinus between (texM 2.3 x 0.75)
  M.tex('ionic', () => {
    const c = new Canvas(32, 16, MARBLE), d = scale(MARBLE, 0.72), m = scale(MARBLE, 0.86);
    c.rect(0, 0, 32, 2, scale(MARBLE, 0.95));
    for (const x of [5, 27]) { c.ring(x, 8.5, 2.2, 5.6, m); c.ring(x, 8.5, 3.6, 4.3, d); c.ellipse(x, 8.5, 1.2, 1.2, d); }
    c.rect(9, 2, 14, 2.2, m);
    for (let k = 0; k < 4; k++) { c.ellipse(11 + k * 3.4, 8, 1.2, 1.9, scale(MARBLE, 0.98)); c.rect(12.4 + k * 3.4, 6, 0.6, 4.4, d); }
    c.rect(9, 12.6, 14, 1.4, m);
    c.fmt = 'ci4'; return c;
  });
  // the entablature: three fasciae of the architrave, the plain frieze, the cornice's bed moulding (texM 4 x 2.4)
  M.tex('ent', () => {
    const c = new Canvas(16, 32, MARBLE), py = (m) => 32 - (m / 2.4) * 32;
    for (const [y, s] of [[0.0, 0.9], [0.32, 0.94], [0.64, 0.97]]) c.rect(0, py(y + 0.3), 16, 0.8, scale(MARBLE, s));
    c.rect(0, py(1.02), 16, 0.9, scale(MARBLE, 0.84)); c.rect(0, py(2.25), 16, 1.2, scale(MARBLE, 0.86));
    c.fmt = 'ci4'; return c;
  });
  // the cornice's face: egg-and-dart and dentils (texM 1.6 x 0.6)
  M.tex('cornice', () => {
    const c = new Canvas(32, 16, MARBLE);
    c.rect(0, 0, 32, 4, scale(MARBLE, 1.0)); c.rect(0, 4, 32, 1, scale(MARBLE, 0.8));
    for (let k = 0; k < 8; k++) { c.ellipse(k * 4 + 2, 7.5, 1.3, 1.7, scale(MARBLE, 0.97)); c.rect(k * 4, 6, 0.6, 3, scale(MARBLE, 0.74)); }
    for (let k = 0; k < 10; k++) c.rect(k * 3.2 + 0.4, 10.5, 2, 3.5, scale(MARBLE, 0.96)), c.rect(k * 3.2 + 2.4, 10.5, 1.2, 3.5, scale(MARBLE, 0.76));
    c.rect(0, 14.5, 32, 1.5, scale(MARBLE, 0.88));
    c.fmt = 'ci4'; return c;
  });
  // the pediment: the Committee of Five standing at the table (Weinman), seated and standing figures (texM 1 x 1 clamped)
  M.tex('tympanum', () => {
    const c = new Canvas(64, 16, MARBLE), sh = scale(MARBLE, 0.8), hi = scale(MARBLE, 1.02);
    c.rect(0, 0, 64, 16, scale(MARBLE, 0.93));
    const fig = (x, h, w) => { c.ellipse(x, 16 - h * 0.45, w, h * 0.47, sh); c.ellipse(x + 0.4, 16 - h * 0.47, w * 0.75, h * 0.43, hi); c.ellipse(x, 16 - h * 0.97, w * 0.5, w * 0.55, hi); };
    fig(32, 13.5, 2.4); fig(25.5, 12, 2.2); fig(38.5, 12, 2.2); fig(18.5, 9, 2.6); fig(45.5, 9, 2.6);
    c.rect(27, 10.5, 10, 1.4, sh);
    c.fmt = 'ci4'; return c;
  });
  // the dome's courses (texM 4 x 1.2) and the inside's coffers (texM 3 x 3)
  M.tex('dome', () => { const c = new Canvas(16, 16, MARBLE); c.rect(0, 15, 16, 1, scale(MARBLE, 0.9)); c.rect(0, 7, 16, 0.7, scale(MARBLE, 0.94)); c.fmt = 'ci4'; return c; });
  M.tex('coffers', () => {
    const c = new Canvas(16, 16, LIME);
    c.rect(2, 2, 12, 12, scale(LIME, 0.82)); c.rect(4, 4, 8, 8, scale(LIME, 0.72)); c.ellipse(8, 8, 1.6, 1.6, scale(LIME, 1.05));
    c.fmt = 'ci4'; return c;
  });
  // the chamber's walls: the inscription panels (lines of incised letters) between pilasters (texM 7 x 10.5)
  M.tex('panel', () => {
    const c = new Canvas(32, 64, MARBLE), d = scale(MARBLE, 0.62);
    c.rect(0, 0, 3, 64, scale(MARBLE, 1.02)); c.rect(29, 0, 3, 64, scale(MARBLE, 1.02));
    c.rect(5, 6, 22, 1, scale(MARBLE, 0.86)); c.rect(5, 56, 22, 1, scale(MARBLE, 0.86));
    for (let l = 0; l < 14; l++) { const y = 10 + l * 3.2; let x = 6; let s = l * 7 + 3; while (x < 26) { s = (s * 1103515245 + 12345) & 0x7fffffff; const w = 1 + (s % 4); if (x + w > 26) break; c.rect(x, y, w, 1.4, d); x += w + 1; } }
    c.fmt = 'ci4'; return c;
  });

  const lum = 1.24;
  const marble = far ? M.mat('marble_far', { color: MARBLE, lum }) : M.mat('marble', { tex: 'marble', texM: [4, 4], lum });
  const white = M.mat('white', { color: MARBLE, lum });
  const shade = M.mat('shade', { color: MARBLE_D, lum: 1.1 });
  const granite = far ? M.mat('granite_far', { color: GRANITE }) : M.mat('granite', { tex: 'granite', texM: [4, 4] });
  const graniteD = M.mat('granite_d', { color: GRANITE_D });
  const paving = far ? M.mat('paving_far', { color: FLOOR }) : M.mat('paving', { tex: 'paving', texM: [3, 3] });
  const flutes = near ? M.mat('flutes', { tex: 'flutes', texM: [1, 4], lum }) : white;
  const ionic = near ? M.mat('ionic', { tex: 'ionic', texM: [2.4, 0.75], cms: 2, cmt: 2, lum }) : white;
  const ent = far ? white : M.mat('ent', { tex: 'ent', texM: [4, EN - 0.6], cmt: 2, lum });
  const corn = far ? white : M.mat('cornice', { tex: 'cornice', texM: [1.6, 0.6], cmt: 2, lum });
  const tymp = far ? white : M.mat('tympanum', { tex: 'tympanum', texM: [1, 1], cms: 2, cmt: 2, lum });
  const domeM = far ? M.mat('dome_far', { color: scale(MARBLE, 0.99), lum }) : M.mat('dome', { tex: 'dome', texM: [4, 1.2], lum });
  const coffers = M.mat('coffers', { tex: 'coffers', texM: [3, 3] });
  const panel = M.mat('panel', { tex: 'panel', texM: [7, 10.5], cmt: 2 });
  const bronze = M.mat('bronze', { color: BRONZE });
  const black = M.mat('black', { color: BLACK });
  const dark = M.mat('dim', { color: scale(MARBLE_D, 0.62) });

  const segs = near ? 64 : M.mid ? 40 : 24;

  // ---- the terrace: the ring of polar quads between the podium and the terrace's edge (with the landing in front)
  // (every outline is star-shaped round the axis: the same angles give quads with no T-junctions)
  const corners = (pairs) => pairs.flatMap(([x, z]) => [Math.atan2(x, -z), Math.atan2(-x, -z)]);
  const angleList = (extra) => {
    const A = Array.from({ length: segs }, (_, k) => (k * 2 * Math.PI) / segs - Math.PI);
    for (const a of extra) A.push(a);
    const s = A.map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((p, q) => p - q);
    const out = [];
    for (const a of s) if (!out.length || a - out[out.length - 1] > 0.004) out.push(a);
    if (out.length && out[0] + 2 * Math.PI - out[out.length - 1] < 0.004) out.pop();
    return out;
  };
  const zc = (r, x) => -Math.sqrt(r * r - x * x);
  const OPEN = [[0, 7.2], [Math.PI / 2, 6.0], [-Math.PI / 2, 6.0]]; // (the chamber's openings: centre angle, width at the inner face)
  const OH = 11.0;
  // (far: no steps round the podium, no chamber inside: the openings are dark panels)
  const TH = far ? angleList(corners([[XP, ZP], [XP, zc(R4, XP)], [XL, ZL], [XL, zc(TR, XL)]]))
    : angleList([...corners([[XP, ZP], [XP, zc(R0, XP)], [XL, ZL], [XL, zc(TR, XL)], [SW, ZP], ...Array.from({ length: NS + 1 }, (_, k) => [XP, zc(R0 + k * RS, XP)])]),
      ...OPEN.flatMap(([c, w]) => [c - Math.asin(w / 2 / KI), c + Math.asin(w / 2 / KI)])]);
  // (collision: a coarse ring with the same corners)
  const TC = angleList.call(null, []).length && (() => { const A = Array.from({ length: 24 }, (_, k) => (k * 2 * Math.PI) / 24 - Math.PI); for (const a of corners([[XP, ZP], [XP, zc(R4, XP)], [XL, ZL], [XL, zc(TR, XL)]])) A.push(a); return [...new Set(A.map((a) => +Math.atan2(Math.sin(a), Math.cos(a)).toFixed(5)))].sort((p, q) => p - q); })();
  const colRing = (r, hx, hz) => TC.map((th) => P2(outR(th, r, hx, hz), th)).reverse();
  const ringAt = (r, hx, hz) => TH.map((th) => P2(outR(th, r, hx, hz), th));
  const pod = ringAt(R4, XP, -ZP);        // the podium wall's outline
  const ter = ringAt(TR, XL, -ZL);        // the terrace's edge
  const N = TH.length;
  const wall = (mat, ring, y0, y1, outward = true, uvH = null, v0 = 0) => {
    let u = 0;
    for (let i = 0; i < N; i++) {
      const a = ring[i], b = ring[(i + 1) % N], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-4) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, d = outward ? 1 : -1;
      // (outward: away from the axis along the edge's normal)
      const nx = (b[1] - a[1]), nz = -(b[0] - a[0]), s = Math.sign(nx * mx + nz * mz) * d;
      const h = uvH ?? y1 - y0;
      face(M, mat, [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [nx * s, 0, nz * s], [[u, v0 + h], [u + L, v0 + h], [u + L, v0], [u, v0]]);
      u += L;
    }
  };
  const band = (mat, inner, outer, y, dir = UP) => {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const q = [[inner[i][0], y, inner[i][1]], [outer[i][0], y, outer[i][1]], [outer[j][0], y, outer[j][1]], [inner[j][0], y, inner[j][1]]];
      const area = Math.abs((q[2][0] - q[0][0]) * (q[3][2] - q[1][2]) - (q[3][0] - q[1][0]) * (q[2][2] - q[0][2]));
      if (area < 1e-4) continue;
      face(M, mat, q, dir);
    }
  };
  band(granite, pod, ter, T);
  // (the wall cut at the plaza's level: vertices 2.5 m under the ground baked black up the whole wall;
  // the terrace's coping: a band flush with the wall's face, 0.4 m deep -- an overhang's underside 3.4 m over the
  // ground would bake black: its AO rays all meet the ground plane)
  if (!far) { const cin = ringAt(TR - 0.4, XL - 0.4, -ZL - 0.4); wall(granite, ter, -2.5, 0, true, 2.5, T); wall(granite, ter, 0, T - 0.35, true, T - 0.35, 0.35); wall(graniteD, ter, T - 0.35, T + 0.12); band(graniteD, cin, ter, T + 0.12); wall(graniteD, cin, T, T + 0.12, false); }
  else wall(granite, ter, -2.5, T);
  M.colPrism(colRing(TR, XL, -ZL), -2.5, T, { topKind: 'floor' });

  // ---- the podium and the four circular steps (in front they all run along the portico's podium: risers stacked
  // in one plane, treads of no width skipped)
  const rings = [];
  for (let k = 0; k <= NS; k++) rings.push(ringAt(R0 + k * RS, XP, -ZP));
  if (far) { wall(marble, pod, T - 0.1, F); band(white, rings[0], pod, F); }
  else {
    // (two courses: one 6.4 m quad per segment drew its baked light as big diagonal wedges)
    const ym = (T - 0.1 + F - NS * HS) / 2;
    wall(marble, pod, T - 0.1, ym, true, ym - T + 0.1, F - NS * HS - ym); wall(marble, pod, ym, F - NS * HS, true, F - NS * HS - ym);
  }
  if (!far) for (let k = NS; k >= 1; k--) {
    const y = F - k * HS;
    wall(white, rings[k], y, y + HS);
    band(white, rings[k - 1], rings[k], y + HS);
  }
  M.colPrism(colRing(R4, XP, -ZP), T - 0.1, F - NS * HS, { topKind: 'floor' });
  for (let k = NS; k >= 1; k--) M.colPrism(colRing(R0 + (k - 1) * RS, XP, -ZP), F - k * HS, F - (k - 1) * HS, { topKind: 'floor' });
  // the floor: rings inward (no long fan triangles: the mesher would split them)
  {
    const inner = [6, 12, KI].map((r) => TH.map((th) => P2(r, th)));
    if (far) { band(paving, TH.map((th) => P2(KO, th)), rings[0], F); }
    else {
    band(paving, inner[2], rings[0], F);
    band(paving, inner[1], inner[2], F);
    band(paving, inner[0], inner[1], F);
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; face(M, paving, [[0, F, 0], [inner[0][i][0], F, inner[0][i][1]], [inner[0][j][0], F, inner[0][j][1]]], UP); }
    }
  }

  // ---- the chamber's wall: outside r KO to the colonnade's ceiling, inside r KI to the dome's spring; openings to
  // the north (the portico), east and west; inside the inscription panels to 11.5 m, plain over them
  const inOpen = (th) => OPEN.some(([c, w]) => { const d = Math.atan2(Math.sin(th - c), Math.cos(th - c)); return Math.abs(d) < Math.asin(w / 2 / KI) - 1e-4; });
  const mid = (a, b) => Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b));
  {
    let u = 0;
    for (let i = 0; i < N; i++) {
      const a = TH[i], b = TH[(i + 1) % N], m = mid(a, b), open = inOpen(m);
      const o0 = P2(KO, a), o1 = P2(KO, b), i0 = P2(KI, a), i1 = P2(KI, b), out = [Math.sin(m), 0, -Math.cos(m)], inw = [-Math.sin(m), 0, Math.cos(m)];
      const L = Math.hypot(i1[0] - i0[0], i1[1] - i0[1]), yb = open ? F + OH : F, yp = F + 11.5;
      if (far) {
        face(M, marble, [[o0[0], F, o0[1]], [o1[0], F, o1[1]], [o1[0], F + CH, o1[1]], [o0[0], F + CH, o0[1]]], out);
        const oc = (th) => OPEN.find(([c, w]) => Math.abs(Math.atan2(Math.sin(th - c), Math.cos(th - c))) < 0.4);
        // (the openings: dark panels a little proud of the wall, closed at the ends and the top)
        if (!i) for (const [c, w] of OPEN) {
          const h = Math.asin(w / 2 / KO), rp = KO + 0.25, ri = KO - 0.2, K = 4;
          for (let k = 0; k < K; k++) {
            const t0 = c - h + (2 * h * k) / K, t1 = c - h + (2 * h * (k + 1)) / K, q0 = P2(rp, t0), q1 = P2(rp, t1), tm = (t0 + t1) / 2;
            face(M, dark, [[q0[0], F, q0[1]], [q1[0], F, q1[1]], [q1[0], F + OH, q1[1]], [q0[0], F + OH, q0[1]]], [Math.sin(tm), 0, -Math.cos(tm)]);
            const i0 = P2(ri, t0), i1 = P2(ri, t1);
            face(M, marble, [[i0[0], F + OH, i0[1]], [i1[0], F + OH, i1[1]], [q1[0], F + OH, q1[1]], [q0[0], F + OH, q0[1]]], UP);
          }
          for (const [t, sg] of [[c - h, -1], [c + h, 1]]) { const a = P2(ri, t), b = P2(rp, t); face(M, marble, [[a[0], F, a[1]], [b[0], F, b[1]], [b[0], F + OH, b[1]], [a[0], F + OH, a[1]]], [sg * Math.cos(t), 0, sg * Math.sin(t)]); }
        }
        void oc; u += L; continue;
      }
      face(M, marble, [[o0[0], yb, o0[1]], [o1[0], yb, o1[1]], [o1[0], F + CH, o1[1]], [o0[0], F + CH, o0[1]]], out);
      if (!open && near) face(M, panel, [[i0[0], F, i0[1]], [i1[0], F, i1[1]], [i1[0], yp, i1[1]], [i0[0], yp, i0[1]]], inw, [[u, 10.5], [u + L, 10.5], [u + L, -1], [u, -1]].map(([x, v]) => [x, Math.max(0, v)]));
      face(M, marble, [[i0[0], open || near ? (open ? yb : yp) : F, i0[1]], [i1[0], open || near ? (open ? yb : yp) : F, i1[1]], [i1[0], F + 20, i1[1]], [i0[0], F + 20, i0[1]]], inw);
      if (open) face(M, marble, [[i0[0], yb, i0[1]], [i1[0], yb, i1[1]], [o1[0], yb, o1[1]], [o0[0], yb, o0[1]]], DOWN);
      // (the jambs where an opening starts or ends)
      const prev = inOpen(mid(TH[(i + N - 1) % N], a));
      if (prev !== open) face(M, marble, [[i0[0], F, i0[1]], [o0[0], F, o0[1]], [o0[0], F + OH, o0[1]], [i0[0], F + OH, i0[1]]], [Math.cos(a) * (open ? 1 : -1), 0, Math.sin(a) * (open ? 1 : -1)]);
      if (!open) {
        M.colQuad('wall', [o1[0], F, o1[1]], [o0[0], F, o0[1]], [o0[0], F + CH, o0[1]], [o1[0], F + CH, o1[1]]);
        M.colQuad('wall', [i0[0], F, i0[1]], [i1[0], F, i1[1]], [i1[0], F + CH, i1[1]], [i0[0], F + CH, i0[1]]);
      }
      u += L;
    }
  }
  // a surface of revolution on the shared angles (no cracks where it meets the walls): profile [r, y] bottom to top
  const latheA = (mat, prof, { inward = false, uvU = null, uvV = null } = {}) => {
    const len = [0];
    for (let k = 1; k < prof.length; k++) len.push(len[k - 1] + Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]));
    const tot = len[len.length - 1];
    for (let k = 0; k + 1 < prof.length; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1], dr = r1 - r0, dy = y1 - y0;
      let u = 0;
      for (let i = 0; i < N; i++) {
        const a = TH[i], b = TH[(i + 1) % N], m = mid(a, b), sg = inward ? -1 : 1;
        const p = (r, y, t) => { const q = P2(r, t); return [q[0], y, q[1]]; };
        const dir = [sg * dy * Math.sin(m), -sg * dr, -sg * dy * Math.cos(m)];
        const w = Math.max(r0, r1) * Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))), U = uvU ?? 1;
        const v0 = uvV ? uvV[0] : tot - len[k], v1 = uvV ? uvV[1] : tot - len[k + 1];
        if (r1 < 1e-6) face(M, mat, [p(r0, y0, a), p(r0, y0, b), p(0, y1, a)], dir, [[u * U, v0], [(u + w) * U, v0], [(u + w / 2) * U, v1]]);
        else if (r0 < 1e-6) face(M, mat, [p(0, y0, a), p(r1, y1, b), p(r1, y1, a)], dir, [[(u + w / 2) * U, v0], [(u + w) * U, v1], [u * U, v1]]);
        else face(M, mat, [p(r0, y0, a), p(r0, y0, b), p(r1, y1, b), p(r1, y1, a)], dir, [[u * U, v0], [(u + w) * U, v0], [(u + w) * U, v1], [u * U, v1]]);
        u += w;
      }
    }
  };
  // the coffered dome inside, from the wall's top
  {
    const prof = [], nk = near ? 8 : 4;
    for (let k = 0; k <= nk; k++) { const t = k / nk; prof.push([k === nk ? 0 : KI * Math.cos((t * Math.PI) / 2), F + 20 + 7.94 * Math.sin((t * Math.PI) / 2)]); }
    if (!far) latheA(near ? coffers : M.mat('lime', { color: LIME }), prof, { inward: true });
  }

  // ---- the columns
  const column = (x, z, rot, y0, y1) => M.with(() => {
    M.translate(x, 0, z); M.rotateY(rot);
    const r = CR;
    if (far) { prism(M, white, 4, r * 0.95, y0, y1, { a0: 45 }); return; }
    if (!near) { prism(M, white, 6, r, y0 + 0.5, y1 - 0.8, { r1: r * 0.86, smooth: true }); box(M, white, -r * 1.3, y0, -r * 1.3, r * 1.3, y0 + 0.5, r * 1.3, { skip: { bottom: true } }); box(M, white, -r * 1.4, y1 - 0.8, -r * 1.1, r * 1.4, y1, r * 1.1, { skip: { bottom: false } }); return; }
    box(M, white, -r * 1.3, y0, -r * 1.3, r * 1.3, y0 + 0.3, r * 1.3, { skip: { bottom: true } });
    prism(M, white, 8, r * 1.18, y0 + 0.3, y0 + 0.55, { r1: r * 1.1, a0: 22.5 });
    prism(M, flutes, 8, r, y0 + 0.55, y1 - 0.95, { r1: r * 0.85, smooth: true, a0: 22.5, uvU: 6 });
    prism(M, white, 8, r * 0.9, y1 - 0.95, y1 - 0.8, { r1: r * 0.95, a0: 22.5 });
    // (the volutes face the front and back: a wide block, then the abacus)
    box(M, ionic, -r * 1.45, y1 - 0.8, -r * 0.95, r * 1.45, y1 - 0.15, r * 0.95, { skip: { bottom: true }, top: white });
    face(M, white, [[-r * 1.45, y1 - 0.8, -r * 0.95], [r * 1.45, y1 - 0.8, -r * 0.95], [r * 1.45, y1 - 0.8, r * 0.95], [-r * 1.45, y1 - 0.8, r * 0.95]], DOWN);
    box(M, white, -r * 1.1, y1 - 0.15, -r * 1.1, r * 1.1, y1, r * 1.1, { skip: { top: true } });
  });
  // the circle: 26 between the portico's back columns
  const a0 = Math.asin(PX / RC), step = (2 * Math.PI - 2 * a0) / 27;
  for (let k = 1; k <= 26; k++) { const th = a0 + k * step, [x, z] = P2(RC, th); column(x, z, (th * 180) / Math.PI, F, F + CH); }
  // the chamber's openings: four columns in each (two pairs through the wall's depth), plain Ionic, a little slimmer
  // (near: base, shaft, capital block; mid: a 6-sided shaft; far: the dark panels stand in)
  if (!far) for (const [c, w] of OPEN) for (const r of [KO - 0.95, KI + 0.95]) for (const sg of [-1, 1]) {
    const t = c + sg * Math.asin((w * 0.3) / r), [x, z] = P2(r, t), rc = CR * 0.82;
    M.with(() => {
      M.translate(x, 0, z); M.rotateY((t * 180) / Math.PI);
      if (!near) { prism(M, white, 6, rc, F, F + OH, { r1: rc * 0.88, smooth: true }); return; }
      box(M, white, -rc * 1.3, F, -rc * 1.3, rc * 1.3, F + 0.3, rc * 1.3, { skip: { bottom: true } });
      prism(M, flutes, 8, rc, F + 0.3, F + OH - 0.7, { r1: rc * 0.86, smooth: true, a0: 22.5, uvU: 6 });
      box(M, ionic, -rc * 1.4, F + OH - 0.7, -rc * 1.0, rc * 1.4, F + OH, rc * 1.0, { skip: { bottom: true, top: true } });
      face(M, white, [[-rc * 1.4, F + OH - 0.7, -rc * 1.0], [rc * 1.4, F + OH - 0.7, -rc * 1.0], [rc * 1.4, F + OH - 0.7, rc * 1.0], [-rc * 1.4, F + OH - 0.7, rc * 1.0]], DOWN);
      M.colPrism([[-rc, -rc], [-rc, rc], [rc, rc], [rc, -rc]].map(([a, b]) => [a, b]), F, F + OH, { top: false });
    });
  }
  // the portico: eight in front, two more each side (the back ones on the circle)
  for (let k = 0; k < 8; k++) column(-PX + k * SPC, ZF, 0, F, F + CH - 0.1);
  for (const s of [-1, 1]) for (const z of [ZF + SPC, ZB]) column(s * PX, z, 0, F, F + CH - 0.1);
  if (near) {
    for (let k = 1; k <= 26; k++) { const [x, z] = P2(RC, a0 + k * step); M.colPrism(ngon(6, CR, 0, x, z), F, F + CH, { top: false }); }
    for (let k = 0; k < 8; k++) M.colPrism(ngon(6, CR, 0, -PX + k * SPC, ZF), F, F + CH, { top: false });
    for (const s of [-1, 1]) for (const z of [ZF + SPC, ZB]) M.colPrism(ngon(6, CR, 0, s * PX, z), F, F + CH, { top: false });
  }

  // ---- the colonnade's entablature, cornice, attic, the stepped rings and the dome: one surface of revolution
  // (inside at r KO under the ceiling, out over the top to the axis)
  {
    const Y = F + CH;
    const prof = far ? [[KO, Y], [RC + 0.9, Y], [RC + 0.9, Y + EN], [RC + 1.5, Y + EN], [RC + 1.5, Y + EN + 0.6], [RC + 0.6, Y + EN + 0.6],
      [RC + 0.6, F + 18], [20.0, F + 18], [20.0, F + 18], [20.0, F + 18], [20.0, F + 20], [20.0, F + 20], [20.0, DOME0], [DR, DOME0]].filter((q, k, A) => !k || q[0] !== A[k - 1][0] || q[1] !== A[k - 1][1])
      : [[KO, Y], [RC + 0.9, Y], [RC + 0.9, Y + EN], [RC + 1.5, Y + EN], [RC + 1.5, Y + EN + 0.6], [RC + 0.6, Y + EN + 0.6],
      [RC + 0.6, F + 18], [21.5, F + 18], [21.5, F + 19], [20.0, F + 19], [20.0, F + 20], [18.6, F + 20], [18.6, DOME0], [DR, DOME0]];
    const DI = prof.length - 1; // (the dome starts here)
    const ringsN = near ? 9 : M.mid ? 6 : 4;
    void 0;
    for (let k = 1; k <= ringsN; k++) { const t = k / ringsN, a = (t * Math.PI) / 2; prof.push([DR * Math.cos(a), DOME0 + DOMEH * Math.sin(a)]); }
    prof[prof.length - 1][0] = 0;
    // (the parts in their materials: the ceiling, the entablature, the cornice, the attic and rings, the dome)
    const parts = [[0, 1, shade], [1, 2, ent], [2, 3, shade], [3, 4, corn], [4, DI, marble], [DI, prof.length - 1, domeM]];
    for (const [i0, i1, mat] of parts) {
      const sub = prof.slice(i0, i1 + 1);
      if (mat === ent) latheA(mat, sub, { uvV: [EN - 0.6, 0] });
      else if (mat === corn) latheA(mat, sub, { uvV: [0.6, 0] });
      else latheA(mat, sub);
    }
    M.colPrism(ngon(24, RC + 1.5), F + CH, F + 18, { topKind: 'roof' });
    M.colPrism(ngon(24, 21.5), F + 18, F + 20, { topKind: 'roof' });
    for (const [t0, t1] of [[0, 0.35], [0.35, 0.7], [0.7, 0.92]]) M.colPrism(ngon(16, DR * Math.sqrt(1 - t1 * t1) + 0.3), DOME0 + DOMEH * t0, DOME0 + DOMEH * t1, { topKind: 'roof' });
  }

  // ---- the portico: the entablature block (back into the colonnade), the cornice, the pediment and its roof
  {
    const Y = F + CH - 0.1, Yt = F + CH + EN; // (its soffit 0.1 under the colonnade's: no shared plane)
    const zb = -Math.sqrt(KO * KO - 0) + 4.4; // (back: inside the wall and the colonnade's block, short of the chamber)
    const ZBK = Math.max(-KI - 0.35, zb);
    // entablature faces (front, sides), soffit
    face(M, ent, [[-PE, Y, ZE], [PE, Y, ZE], [PE, Yt - 0.6, ZE], [-PE, Yt - 0.6, ZE]], [0, 0, -1], [[0, EN - 0.6], [2 * PE, EN - 0.6], [2 * PE, 0], [0, 0]]);
    for (const s of [-1, 1]) face(M, ent, [[s * PE, Y, ZE], [s * PE, Y, ZBK], [s * PE, Yt - 0.6, ZBK], [s * PE, Yt - 0.6, ZE]], [s, 0, 0], [[0, EN - 0.6], [ZBK - ZE, EN - 0.6], [ZBK - ZE, 0], [0, 0]]);
    face(M, shade, [[-PE, Y, ZE], [PE, Y, ZE], [PE, Y, ZBK], [-PE, Y, ZBK]], DOWN);
    face(M, white, [[-PE, Y, ZBK], [PE, Y, ZBK], [PE, Yt - 0.6, ZBK], [-PE, Yt - 0.6, ZBK]], [0, 0, 1]);
    // the cornice block over it (bed under the corona: its soffit)
    const y0 = Yt - 0.6;
    face(M, corn, [[-PC, y0, ZC], [PC, y0, ZC], [PC, Yt, ZC], [-PC, Yt, ZC]], [0, 0, -1], [[0, 0.6], [2 * PC, 0.6], [2 * PC, 0], [0, 0]]);
    for (const s of [-1, 1]) face(M, corn, [[s * PC, y0, ZC], [s * PC, y0, ZBK], [s * PC, Yt, ZBK], [s * PC, Yt, ZC]], [s, 0, 0], [[0, 0.6], [ZBK - ZC, 0.6], [ZBK - ZC, 0], [0, 0]]);
    face(M, shade, [[-PC, y0, ZC], [PC, y0, ZC], [PE, y0, ZE], [-PE, y0, ZE]], DOWN);
    for (const s of [-1, 1]) face(M, shade, [[s * PE, y0, ZE], [s * PC, y0, ZC], [s * PC, y0, ZBK], [s * PE, y0, ZBK]], DOWN);
    face(M, white, [[-PC, y0, ZBK], [PC, y0, ZBK], [PC, Yt, ZBK], [-PC, Yt, ZBK]], [0, 0, 1]);
    // the pediment (15 degrees): the raking cornice's face, its soffit, the tympanum set back, the roof to the dome
    const t15 = Math.tan((15 * Math.PI) / 180), ridge = Yt + PC * t15, xi = PC - 0.6 / t15, zt = ZE + 0.15, zr = -KI - 1.0;
    for (const s of [-1, 1]) {
      face(M, white, [[0, ridge, ZC], [s * PC, Yt, ZC], [s * xi, Yt, ZC], [0, ridge - 0.6, ZC]], [0, 0, -1]);
      face(M, shade, [[0, ridge - 0.6, ZC], [s * xi, Yt, ZC], [s * xi, Yt, zt], [0, ridge - 0.6, zt]], [0, -1, 0]);
      face(M, white, [[0, ridge, ZC], [0, ridge, zr], [s * PC, Yt, zr], [s * PC, Yt, ZC]], [s * t15, 1, 0]);
    }
    face(M, tymp, [[-xi, Yt, zt], [xi, Yt, zt], [0, ridge - 0.6, zt]], [0, 0, -1], [[0, 1], [1, 1], [0.5, 0]]);
    face(M, white, [[-xi, Yt, ZC], [xi, Yt, ZC], [xi, Yt, zt], [-xi, Yt, zt]], UP);
    face(M, white, [[-PC, Yt, zr], [PC, Yt, zr], [0, ridge, zr]], [0, 0, 1]);
    M.colQuad('roof', [0, ridge, ZC], [0, ridge, zr], [-PC, Yt, zr], [-PC, Yt, ZC]);
    M.colQuad('roof', [PC, Yt, ZC], [PC, Yt, zr], [0, ridge, zr], [0, ridge, ZC]);
    M.colPrism([[-PC, ZC], [-PC, zr], [PC, zr], [PC, ZC]], Y, Yt, { top: false });
  }

  // ---- the steps: the upper flight between the buttresses (terrace -> floor), the lower one (plaza -> terrace)
  const run1 = 13.2, z1 = ZP - run1;
  if (near) stairs(M, white, 0, z1, 2 * SW, run1, T, F - T, { sides: null });
  else {
    // (a grid, not one quad: the buttresses' baked shadow on one 28 x 15 m quad was a hard diagonal)
    const nx = 4, nz = 3, P = (i, j) => [-SW + (2 * SW * i) / nx, T + ((F - T) * j) / nz, z1 + ((ZP - z1) * j) / nz];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) face(M, white, [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], [0, 1, -1]);
    M.colQuad('stair', [-SW, T, z1], [-SW, F, ZP], [SW, F, ZP], [SW, T, z1]); }
  const run2 = 7.4;
  if (near) stairs(M, granite, 0, ZL - run2, 2 * XL, run2, 0, T);
  else {
    face(M, granite, [[-XL, 0, ZL - run2], [XL, 0, ZL - run2], [XL, T, ZL], [-XL, T, ZL]], [0, 1, -1]);
    for (const s of [-1, 1]) face(M, granite, [[s * XL, 0, ZL - run2], [s * XL, 0, ZL], [s * XL, T, ZL]], [s, 0, 0]);
  }
  // the buttresses: granite blocks with sloping tops, 1.2 m over the flight, a cap at the top
  for (const s of [-1, 1]) {
    const xa = s * SW, xb = s * XP, h = 1.2;
    face(M, granite, [[xa, T, z1], [xa, T, ZP], [xa, F + h, ZP], [xa, T + h, z1]], [-s, 0, 0]);
    face(M, granite, [[xb, T, z1], [xb, T, ZP], [xb, F + h, ZP], [xb, T + h, z1]], [s, 0, 0]);
    face(M, graniteD, [[xa, T + h, z1], [xb, T + h, z1], [xb, F + h, ZP], [xa, F + h, ZP]], [0, 1, -0.4]);
    face(M, granite, [[xa, T, z1], [xb, T, z1], [xb, T + h, z1], [xa, T + h, z1]], [0, 0, -1]);
    face(M, granite, [[xa, F, ZP], [xb, F, ZP], [xb, F + h, ZP], [xa, F + h, ZP]], [0, 0, 1]);
    M.colPrism(s < 0 ? [[xb, z1], [xb, ZP], [xa, ZP], [xa, z1]] : [[xa, z1], [xa, ZP], [xb, ZP], [xb, z1]], T, T + h, { top: false });
  }

  // ---- inside: the standing figure on its pedestal, facing the north opening
  {
    const pz = 1.0;
    box(M, black, -1.3, F, pz - 1.3, 1.3, F + 1.83, pz + 1.3, { skip: { bottom: true } });
    M.colBox(-1.3, F, pz - 1.3, 1.3, F + 1.83, pz + 1.3);
    if (!far) M.with(() => {
      M.translate(0, F + 1.83, pz);
      const s = 5.8 / 5.9;
      M.scale(s);
      loft(M, bronze, [{ c: [0, 0, 0], r: [0.95, 0.75] }, { c: [0, 1.4, 0.02], r: [0.8, 0.6] }, { c: [0, 2.9, 0.04], r: [0.62, 0.44] }, { c: [0, 4.0, 0.02], r: [0.74, 0.5] }, { c: [0, 4.65, 0], r: [0.86, 0.5] }, { c: [0, 4.95, 0.02], r: [0.55, 0.42] }, { c: [0, 5.08, 0.02], r: [0.2, 0.2] }],
        { segs: near ? 12 : 8, capBottom: bronze, capTop: bronze });
      loft(M, bronze, [{ c: [0, 5.05, 0], r: [0.18, 0.2] }, { c: [0, 5.3, -0.02], r: [0.3, 0.33] }, { c: [0, 5.62, 0], r: [0.3, 0.32] }, { c: [0, 5.86, 0.02], r: [0.18, 0.2] }, { c: [0, 5.9, 0.02], r: [0.1, 0.1] }],
        { segs: near ? 10 : 6, capBottom: bronze, capTop: bronze });
      // (the fur-collared greatcoat's collar, the arm with the scroll held at the side)
      loft(M, bronze, [{ c: [0, 4.6, 0.05], r: [0.95, 0.6] }, { c: [0, 4.85, 0.08], r: [0.8, 0.55] }], { segs: near ? 12 : 8, capBottom: bronze, capTop: bronze });
      loft(M, bronze, [{ c: [-0.82, 4.55, 0], r: [0.2, 0.2] }, { c: [-0.86, 3.6, -0.08], r: [0.2, 0.19] }, { c: [-0.8, 2.75, -0.2], r: [0.17, 0.16] }], { segs: 8, capBottom: bronze, capTop: bronze });
      box(M, bronze, -0.93, 2.3, -0.42, -0.67, 2.95, -0.2);
    });
  }
  void dark; void polyFill; void lathe;

  // ---- placement data
  M.footprint(ngon(40, 60));
  // (the vector tiles' building parts of the memorial reach r 45 m and the plaza in front to 52 m: all go)
  M.solid(ngon(32, 48));
  M.solid([[-32, -53], [-32, -30], [32, -30], [32, -53]]);
  M.proxy(ngon(24, RC + 1.5), F + 18, { roofed: true });
  M.proxy(ngon(24, TR), T, { roofed: false });
  M.spot('view', [0, 1.7, -95]);
  M.spot('star', [0, F + 0.2, -6]);
}
