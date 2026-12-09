// The White House, Washington D.C. (1792-1800, James Hoban; south portico 1824, north portico 1829, Truman balcony
// 1948): the Executive Residence, a Palladian block of white-painted Aquia sandstone. Model frame = OSM's (x east,
// z south, bearing 0); y = 0 is the SOUTH grade (the ground floor): the North Lawn stands 2.9 m higher, so from the
// north the house shows two storeys over a sunken areaway, from the south three (OSM's part heights are from the
// north grade: +2.9 here).
// - the block 52.2 x 26.4 m (x +-26.1, z -13.2 .. 13.2): rusticated ground floor (0 .. 5.8), the State Floor's tall
//   windows under alternating triangular and segmental pediments, the second floor's (to 17.0), the entablature
//   (to 19.6) and the balustrade (to 21.1); 11 bays on the long fronts, 5 on the ends;
// - behind the balustrade the 1927 third storey (x +-22.5, z +-9.65) under a low hipped roof, eight chimneys, the
//   flag on its pole over the middle;
// - the north portico (porte-cochere, x -7.8 .. 8.5, z -26 .. -13.2): four Ionic columns in front and two each side
//   (OSM ways 257920160-176), the pediment with its wreath, the steps from the drive, the door with its fanlight and
//   the hanging lantern;
// - the south portico: six two-storey Ionic columns on a half-round (r 7.74 round (0, 11.45)) in front of the bowed
//   oval rooms (the Blue Room), the State Floor terrace over the ground floor's arcade, the Truman Balcony at the
//   second floor, the curved double stairs down to the South Lawn.
import { prism, box, extrude, polyFill, lathe, stairs, rect } from '../lib/shapes.mjs';
import { loft } from '../lib/loft.mjs';
import { rotateX } from '../lib/facade.mjs';
import { Canvas, hex, mix, scale } from '../lib/tex.mjs';

export const SPEC = {
  id: 'white_house', name: 'White House', wikidata: 'Q35525',
  lat: 38.897676, lon: -77.036553, bearing: 0, heightM: 21.3,
  osm: ['relation/19761182', 'way/257920185', 'way/257920182', 'way/257920157', 'way/257920156', 'way/257920203', 'way/257920202', 'way/257920173', 'way/1445440137', 'way/257920187'],
  refRadius: 80,
  // (the model is in OSM's frame around the research anchor, 4 m from the outline's centre: no fit)
  fit: { enabled: false },
  // the level under the model is the South Lawn's (a strip south of the house, beside the portico)
  groundRing: [[-26, 14.5], [-26, 24], [-12, 24], [-12, 14.5]],
  lodM: { near: 70, mid: 230, far: 20000 },
  budget: { near: 9500, mid: 3600, far: 1000, collision: 600, texBytes: 56000 },
};

const WHITE = hex('#f5f4ef'), WHITE_D = hex('#d4d1c7'), GLASS = hex('#2d3a44'), ROOF = hex('#8a9094'), LAWN = hex('#6a9547');
const X1 = 26.1, Z0 = -13.2, Z1 = 13.2;               // the block
const NG = 2.9;                                       // the north grade
const GF = 5.8, UF = 17.0, EN = 19.6, BT = 21.1;      // ground floor top, upper floors' top, entablature top, balustrade top
const BAY = 4.2;                                      // bay width (11 on the long fronts)
const SC = [0, 11.45], SR = 7.74;                     // the south portico's centre and column radius

export function build(M) {
  const near = M.near, far = M.far;
  const W = (s) => scale(WHITE, s);
  // ---- textures
  // the ground floor bay (4.2 x 5.8 m, 32 x 64): rustication, the window with its flat arch and keystone
  M.tex('gf', () => {
    const c = new Canvas(32, 64, WHITE), py = (m) => 64 - (m / GF) * 64, px = (m) => (m / BAY) * 32;
    for (let k = 0; k < 13; k++) { const y = py(0.45 * k); c.rect(0, y - 0.7, 32, 0.7, W(0.86)); c.rect((k % 2) * 16 + 7, y - 4.9, 0.6, 4.2, W(0.9)); }
    c.rect(0, py(GF), 32, 3, W(0.84)); c.rect(0, py(GF) + 3, 32, 1, W(0.94)); // the string course
    c.rect(px(1.3) - 1, py(3.9) - 1.5, px(1.6) + 2, py(1.0) - py(3.9) + 1.5, W(0.97));
    c.rect(px(1.35), py(3.9), px(1.5), py(1.0) - py(3.9), GLASS);
    c.rect(px(2.1) - 0.4, py(3.9), 0.8, py(1.0) - py(3.9), W(0.95)); c.rect(px(1.35), py(2.45), px(1.5), 0.7, W(0.95));
    c.poly([[px(1.1), py(3.95)], [px(3.1), py(3.95)], [px(2.9), py(4.55)], [px(1.3), py(4.55)]], W(0.92));      // flat arch
    c.rect(px(1.95), py(4.6), px(0.3), py(3.95) - py(4.6), W(1.0));                                             // keystone
    c.rect(px(1.25), py(1.0), px(1.7), 1.2, W(0.88));                                                           // sill
    c.fmt = 'ci4'; return c;
  });
  // the State + second floors (4.2 x 11.2 m, 32 x 128): the State Floor's window (6.9 .. 11.0) under its pediment,
  // the second floor's (13.3 .. 16.0) under a flat hood; variant 'tri' / 'seg'
  const upper = (tri) => () => {
    const c = new Canvas(32, 128, WHITE), py = (m) => 128 - ((m - GF) / (UF - GF)) * 128, px = (m) => (m / BAY) * 32;
    const win = (y0, y1, w) => {
      const x0 = (BAY - w) / 2;
      c.rect(px(x0) - 1.2, py(y1) - 1.2, px(w) + 2.4, py(y0) - py(y1) + 1.2, W(0.9));          // the architrave
      c.rect(px(x0), py(y1), px(w), py(y0) - py(y1), GLASS);
      // sashes: the meeting rail and the muntins (6 over 6)
      c.rect(px(x0), py((y0 + y1) / 2) - 0.5, px(w), 1, W(0.96));
      for (const f of [1 / 3, 2 / 3]) c.rect(px(x0 + w * f) - 0.35, py(y1), 0.7, py(y0) - py(y1), W(0.85));
      c.rect(px(x0) - 1.6, py(y0), px(w) + 3.2, 1.4, W(0.86));                                // the sill
    };
    win(6.9, 11.0, 1.8);
    // the pediment over the State Floor's window
    const x0 = px((BAY - 1.8) / 2) - 2.2, x1 = px((BAY + 1.8) / 2) + 2.2, yb = py(11.25), yt = py(12.35);
    c.rect(x0, py(11.25), x1 - x0, 1.6, W(0.82));                                              // the cornice under it
    if (tri) { c.poly([[x0, yb], [x1, yb], [(x0 + x1) / 2, yt - 1]], W(0.8)); c.poly([[x0 + 2.2, yb - 0.6], [x1 - 2.2, yb - 0.6], [(x0 + x1) / 2, yt + 1.2]], W(0.98)); }
    else { c.shape((x, y) => y <= yb && ((x - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2 + ((y - yb) / (yb - yt + 1)) ** 2 <= 1, W(0.8)); c.shape((x, y) => y <= yb - 0.6 && ((x - (x0 + x1) / 2) / ((x1 - x0) / 2 - 2.2)) ** 2 + ((y - yb + 0.6) / (yb - yt - 1)) ** 2 <= 1, W(0.98)); }
    c.rect(x0 + 1, py(11.05), x1 - x0 - 2, 1.2, W(0.88));                                      // the frieze band under
    win(13.3, 16.0, 1.7);
    c.rect(px((BAY - 1.7) / 2) - 1.8, py(16.45), px(1.7) + 3.6, py(16.05) - py(16.45), W(0.84)); // the hood
    c.fmt = 'ci4'; return c;
  };
  M.tex('uf_tri', upper(true)); M.tex('uf_seg', upper(false));
  // a corner pier bay (rustication / plain ashlar with faint joints)
  M.tex('pier', () => { const c = new Canvas(16, 64, WHITE), py = (m) => 64 - (m / GF) * 64; for (let k = 0; k < 13; k++) c.rect(0, py(0.45 * k) - 0.7, 16, 0.7, W(0.86)); c.rect(0, py(GF), 16, 3, W(0.84)); c.fmt = 'ci4'; return c; });
  // the cornice's front: the dentils and the modillions under the corona (texM 1.6 x 0.9 m)
  M.tex('cornice', () => { const c = new Canvas(32, 16, WHITE); c.rect(0, 0, 32, 5, W(1.0)); c.rect(0, 5, 32, 1.2, W(0.82)); for (let k = 0; k < 8; k++) c.rect(k * 4 + 0.5, 7, 2.4, 3.4, W(0.96)), c.rect(k * 4 + 2.9, 7, 1.1, 3.4, W(0.78)); c.rect(0, 11, 32, 5, W(0.92)); c.fmt = 'ci4'; return c; });
  // the balusters (cut out; texM 1.2 x 1.2 m)
  M.tex('balus', () => {
    const c = new Canvas(32, 32, WHITE);
    c.rect(0, 0, 32, 4, W(0.95)); c.rect(0, 4, 32, 1, W(0.8)); c.rect(0, 28, 32, 4, W(0.9));
    c.cut((x, y) => { if (y < 5 || y > 28) return false; const t = (x % 8) - 4, yy = (y - 5) / 23; const r = 1.3 + 1.3 * Math.sin(Math.min(1, yy * 1.15) * Math.PI) ** 2 * (yy > 0.3 ? 1 : 0.6); return Math.abs(t) > r; });
    c.map((x, y, k) => (y > 5 && y < 28 ? scale(k, 0.9 + 0.1 * Math.cos(((x % 8) - 4) * 0.5)) : null));
    c.fmt = 'ci4'; return c;
  });
  M.tex('roof', () => { const c = new Canvas(32, 32, ROOF); for (let k = 0; k < 8; k++) c.rect(k * 4, 0, 0.8, 32, scale(ROOF, 0.86)); c.grain(0.04, 2, 3); c.fmt = 'ci4'; return c; });
  // the third storey behind the balustrade: small windows between piers (texM 3 x 2.6 m: the storey's height)
  M.tex('attic3', () => { const c = new Canvas(32, 16, W(0.93)); c.rect(9, 4, 14, 9, GLASS); c.rect(15.5, 4, 1, 9, W(0.9)); c.rect(0, 0, 32, 2, W(0.82)); c.fmt = 'ci4'; return c; });
  // the north pediment's tympanum: the carved oval wreath (texM 16.3 x 4 m, clamped)
  M.tex('tympanum', () => { const c = new Canvas(64, 16, WHITE); c.ring(32, 9, 3.6, 5.2, W(0.8)); c.ellipse(32, 9, 2.6, 2.6, W(0.9)); for (const s of [-1, 1]) c.line(32 + s * 6, 10, 32 + s * 16, 12, 1.4, W(0.84)); c.fmt = 'ci4'; return c; });
  M.tex('flag', () => { const c = new Canvas(32, 32, hex('#f4f2ec')); for (let k = 0; k < 13; k += 2) c.rect(0, (k * 32) / 13, 32, 32 / 13, hex('#b0233a')); c.rect(0, 0, 13, (7 * 32) / 13, hex('#2f3268')); for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) c.rect(1 + i * 2.5 + (j % 2) * 1.2, 1.2 + j * 4, 0.9, 0.9, hex('#e8e8f0')); c.fmt = 'ci4'; return c; });
  M.tex('lawn', () => { const c = new Canvas(32, 32, LAWN); c.grain(0.1, 2, 6); c.fmt = 'ci4'; return c; });
  M.tex('paving', () => { const c = new Canvas(32, 32, hex('#d2ccbf')); c.ashlar(8, 16, 0.92, { seed: 5, vary: 0.03 }); c.fmt = 'ci4'; return c; });

  const lum = 1.22;
  const gfM = far ? M.mat('gf_far', { color: W(0.9), lum }) : M.mat('gf', { tex: 'gf', texM: [BAY, GF], cmt: 2, lum });
  const ufT = far ? M.mat('uf_far', { color: W(0.86), lum }) : M.mat('uf_tri', { tex: 'uf_tri', texM: [BAY, UF - GF], cmt: 2, lum });
  const ufS = far ? ufT : M.mat('uf_seg', { tex: 'uf_seg', texM: [BAY, UF - GF], cmt: 2, lum });
  const pier = far ? M.mat('pier_far', { color: W(0.95), lum }) : M.mat('pier', { tex: 'pier', texM: [2, GF], cmt: 2, lum });
  const white = M.mat('white', { color: WHITE, lum });
  const shade = M.mat('shade', { color: WHITE_D, lum: 1.1 });
  const corn = far ? white : M.mat('cornice', { tex: 'cornice', texM: [1.6, 0.9], cmt: 2, lum });
  const balus = M.mat('balus', { tex: 'balus', texM: [1.2, 1.2], layer: 'alpha', cull: false, cmt: 2, lum });
  const roof = M.mat('roof', { tex: 'roof', texM: [4, 4] });
  const attic3 = far ? M.mat('attic3_far', { color: W(0.8) }) : M.mat('attic3', { tex: 'attic3', texM: [3, 2.6], cmt: 2, lum });
  const glass = M.mat('glass', { color: GLASS });
  const lawn = far ? M.mat('lawn_far', { color: LAWN }) : M.mat('lawn', { tex: 'lawn', texM: [4, 4] });
  const paving = far ? M.mat('paving_far', { color: hex('#d2ccbf') }) : M.mat('paving', { tex: 'paving', texM: [4, 4] });
  const flagM = M.mat('flag', { tex: 'flag', texM: [3.6, 2.2], cms: 2, cmt: 2, cull: false });
  const metal = M.mat('metal', { color: hex('#2a2a28') });

  // a wall quad (a, b at the bottom, c over b, d over a) reaching below grade: the part under y 0 is a strip of its
  // own whose texture coordinates stay on the y 0 row (a clamped texture smears its edge texels over coordinates off
  // it; the strip is buried, the texture keeps its rows above ground)
  const wallQ = (mat, a, b, c, d, o = {}) => {
    const len = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const uv = o.uv || [[0, len(a, d)], [len(a, b), len(a, d)], [len(a, b), 0], [0, 0]];
    if (a[1] >= 0 && b[1] >= 0) { M.quad(mat, a, b, c, d, { ...o, uv }); return; }
    const L = (p, q, f) => p.map((x, i) => x + (q[i] - x) * f);
    const fa = Math.max(0, -a[1]) / (d[1] - a[1]), fb = Math.max(0, -b[1]) / (c[1] - b[1]);
    const ma = L(a, d, fa), mb = L(b, c, fb), ua = L(uv[0], uv[3], fa), ub = L(uv[1], uv[2], fb);
    const n = Array.isArray(o.n?.[0]) ? o.n : null;
    M.quad(mat, a, b, mb, ma, { ...o, uv: [[uv[0][0], ua[1]], [uv[1][0], ub[1]], ub, ua], n: n ? [n[0], n[1], n[1], n[0]] : o.n });
    M.quad(mat, ma, mb, c, d, { ...o, uv: [ua, ub, uv[2], uv[3]], n: n ? [n[0], n[1], n[2], n[3]] : o.n });
  };
  // ---- the block's walls, bay by bay (u per bay: the textures are clamped vertically, wrapped across)
  // a wall run from a to b (CCW from above: outward on the right), n bays centred, corner piers filling the ends
  const wallRun = (a, b, n, y0 = -2) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const P = (t, y) => [a[0] + d[0] * t, y, a[1] + d[1] * t];
    const pw = (L - n * BAY) / 2;
    const piece = (t0, t1, k) => {
      const isPier = k < 0;
      if (isPier) { wallQ(pier, P(t0, y0), P(t1, y0), P(t1, GF), P(t0, GF), { uv: [[0, GF - y0], [t1 - t0, GF - y0], [t1 - t0, 0], [0, 0]] }); M.quad(pier, P(t0, GF), P(t1, GF), P(t1, UF), P(t0, UF), { uv: [[0, GF], [t1 - t0, GF], [t1 - t0, GF], [0, GF]] }); return; }
      wallQ(gfM, P(t0, y0), P(t1, y0), P(t1, GF), P(t0, GF), { uv: [[0, GF - y0], [BAY, GF - y0], [BAY, 0], [0, 0]] });
      M.quad(k % 2 ? ufS : ufT, P(t0, GF), P(t1, GF), P(t1, UF), P(t0, UF), { uv: [[0, UF - GF], [BAY, UF - GF], [BAY, 0], [0, 0]] });
    };
    piece(0, pw, -1);
    for (let k = 0; k < n; k++) piece(pw + k * BAY, pw + (k + 1) * BAY, k);
    piece(L - pw, L, -1);
  };
  // the north front leaves the portico's wall to the portico; the south front leaves the bow to the bow
  const ring = rect(-X1, Z0, X1, Z1); // [-X1,Z0] [-X1,Z1] [X1,Z1] [X1,Z0]: CCW from above
  wallRun([-X1, Z0], [-X1, Z1], 5);           // west
  wallRun([X1, Z1], [X1, Z0], 5);             // east
  wallRun([X1, Z0], [-X1, Z0], 11);           // north
  // south: the flat wall either side of the bow (bays 0-2 and 8-10), the bow wall itself below
  {
    const a = [-X1, Z1], L = 2 * X1, pw = (L - 11 * BAY) / 2;
    const P = (t, y) => [a[0] + t, y, Z1];
    wallQ(pier, P(0, -2), P(pw, -2), P(pw, GF), P(0, GF), { uv: [[0, GF + 2], [pw, GF + 2], [pw, 0], [0, 0]] });
    M.quad(pier, P(0, GF), P(pw, GF), P(pw, UF), P(0, UF), { uv: [[0, GF], [pw, GF], [pw, GF], [0, GF]] });
    wallQ(pier, P(L - pw, -2), P(L, -2), P(L, GF), P(L - pw, GF), { uv: [[0, GF + 2], [pw, GF + 2], [pw, 0], [0, 0]] });
    M.quad(pier, P(L - pw, GF), P(L, GF), P(L, UF), P(L - pw, UF), { uv: [[0, GF], [pw, GF], [pw, GF], [0, GF]] });
    for (let k = 0; k < 11; k++) {
      if (k >= 3 && k <= 7) {
        // (behind the portico: plain wall between the bow and the columns' span; the bow covers 4..6)
        if (k === 3 || k === 7) { const t0 = pw + k * BAY, t1 = t0 + BAY; wallQ(gfM, P(t0, -2), P(t1, -2), P(t1, GF), P(t0, GF), { uv: [[0, GF + 2], [BAY, GF + 2], [BAY, 0], [0, 0]] }); M.quad(ufS, P(t0, GF), P(t1, GF), P(t1, UF), P(t0, UF), { uv: [[0, UF - GF], [BAY, UF - GF], [BAY, 0], [0, 0]] }); }
        continue;
      }
      const t0 = pw + k * BAY, t1 = t0 + BAY;
      wallQ(gfM, P(t0, -2), P(t1, -2), P(t1, GF), P(t0, GF), { uv: [[0, GF + 2], [BAY, GF + 2], [BAY, 0], [0, 0]] });
      M.quad(k % 2 ? ufS : ufT, P(t0, GF), P(t1, GF), P(t1, UF), P(t0, UF), { uv: [[0, UF - GF], [BAY, UF - GF], [BAY, 0], [0, 0]] });
    }
  }
  // the bow (the oval rooms): r 5.85 round SC from the south wall, three windows a floor
  const BR = 5.85;
  const bowA = Math.asin((Z1 - SC[1]) / BR); // (the angle where the bow meets the wall)
  {
    const n = near ? 9 : 6, a0 = Math.PI - bowA, a1 = bowA; // (from the west end round the south to the east end)
    const pts = [];
    for (let k = 0; k <= n; k++) { const a = a0 + ((a1 - a0) * k) / n; pts.push([SC[0] + BR * Math.cos(a), SC[1] + BR * Math.sin(a)]); }
    let u = 0;
    for (let k = 0; k < n; k++) {
      const p = pts[k], q = pts[k + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const nrm = (pp) => { const v = [pp[0] - SC[0], 0, pp[1] - SC[1]]; const m = Math.hypot(v[0], v[2]); return [v[0] / m, 0, v[2] / m]; };
      const ns = [nrm(p), nrm(q), nrm(q), nrm(p)];
      // (one bay's texture over three segments: u in bays)
      wallQ(gfM, [q[0], -2, q[1]], [p[0], -2, p[1]], [p[0], GF, p[1]], [q[0], GF, q[1]], { uv: [[u + l, GF + 2], [u, GF + 2], [u, 0], [u + l, 0]], n: ns });
      M.quad(ufS, [q[0], GF, q[1]], [p[0], GF, p[1]], [p[0], UF, p[1]], [q[0], UF, q[1]], { uv: [[u + l, UF - GF], [u, UF - GF], [u, 0], [u + l, 0]], n: ns });
      u += l;
    }
    // (the wall between the bow's ends and the flat bays either side)
    {
      const xb = BR * Math.cos(bowA), xe = 1.5 * BAY; // (bays 4..6 span |x| < 1.5 bays)
      for (const sg of [-1, 1]) {
        const xa = sg * xb, xc = sg * xe;
        const [p0, p1] = sg < 0 ? [xc, xa] : [xa, xc];
        wallQ(pier, [p0, -2, Z1], [p1, -2, Z1], [p1, GF, Z1], [p0, GF, Z1], { uv: [[0, GF + 2], [p1 - p0, GF + 2], [p1 - p0, 0], [0, 0]] });
        M.quad(pier, [p0, GF, Z1], [p1, GF, Z1], [p1, UF, Z1], [p0, UF, Z1], { uv: [[0, GF], [p1 - p0, GF], [p1 - p0, GF], [0, GF]] });
      }
    }
    // (above UF the bow is closed in by the portico's soffit, entablature ring and top: a wall there only showed its
    // top edge as a dark arc through the portico's top, in the same plane)
  }
  // ---- the entablature round the block (architrave + frieze, the cornice projecting 0.7 m with its front texture),
  // the balustrade on its plinth
  {
    extrude(M, white, ring, UF, EN - 0.9);
    const co = rect(-X1 - 0.7, Z0 - 0.7, X1 + 0.7, Z1 + 0.7);
    extrude(M, corn, co, EN - 0.9, EN, { vTop: 0 });
    polyFill(M, shade, co, EN - 0.9, { down: true, holes: [ring.slice().reverse()] });
    const bp = rect(-X1 - 0.2, Z0 - 0.2, X1 + 0.2, Z1 + 0.2);
    polyFill(M, white, co, EN, { holes: [bp.slice().reverse()] });
    const pin = rect(-X1 + 0.6, Z0 + 0.6, X1 - 0.6, Z1 - 0.6);
    if (far) {
      extrude(M, white, bp, EN, BT);
      polyFill(M, white, bp, BT, { holes: [pin.slice().reverse()] });
      extrude(M, white, pin.slice().reverse(), EN + 0.05, BT);
    }
    else {
      extrude(M, white, bp, EN, EN + 0.3);
      // (the north side leaves out the run under the north portico's roof, x XP0 .. XP1 (its eaves): the balusters and
      // two pedestals stood up through the roof's slopes)
      const XP0 = -8.8, XP1 = 9.5;
      for (let i = 0; i < 4; i++) {
        const a = bp[i], b = bp[(i + 1) % 4];
        const runs = i === 3 ? [[a, [XP1, a[1]]], [[XP0, a[1]], b]] : [[a, b]];
        for (const [p, q] of runs) { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); M.quad(balus, [p[0], EN + 0.3, p[1]], [q[0], EN + 0.3, q[1]], [q[0], BT, q[1]], [p[0], BT, p[1]], { uv: [[0, BT - EN - 0.3], [l, BT - EN - 0.3], [l, 0], [0, 0]] }); }
      }
      // (the plinth's top from its outer face in to the roof, its inner face down to the roof)
      polyFill(M, white, bp, EN + 0.3, { holes: [pin.slice().reverse()] });
      extrude(M, white, pin.slice().reverse(), EN + 0.05, EN + 0.3);
      // pedestals in the balustrade over every second bay's pier
      for (let k = -5; k <= 5; k += 1) for (const z of [Z0 - 0.2, Z1 + 0.2]) {
        const x = k * BAY + (k < 0 ? -BAY / 2 : BAY / 2); if (Math.abs(x) > X1 - 0.4) continue;
        if (z > 0 && Math.abs(x) < 9.5) continue;
        if (z < 0 && x > XP0 - 0.3 && x < XP1 + 0.3) continue;
        box(M, white, x - 0.3, EN + 0.3, z - 0.3, x + 0.3, BT + 0.1, z + 0.3, { skip: { bottom: true } });
      }
      for (const [x, z] of [[-X1, Z0], [X1, Z0], [-X1, Z1], [X1, Z1]]) box(M, white, x - 0.45, EN, z - 0.45, x + 0.45, BT + 0.15, z + 0.45, { skip: { bottom: true } });
    }
  }
  M.colPrism(ring, -2, BT, { topKind: 'roof' });

  // ---- the third storey (behind the balustrade), its low hipped roof, the chimneys, the flag
  {
    const a3 = rect(-22.5, -9.65, 22.5, 9.65);
    extrude(M, attic3, a3, EN, EN + 2.6, { vTop: 0 });
    polyFill(M, roof, rect(-X1 + 0.6, Z0 + 0.6, X1 - 0.6, Z1 - 0.6), EN + 0.05, { holes: [a3.slice().reverse()] });
    const y0 = EN + 2.6, y1 = y0 + 1.2, ix = 6, iz = 6;
    M.quad(roof, [-22.5, y0, 9.65], [22.5, y0, 9.65], [22.5 - ix, y1, 9.65 - iz], [-22.5 + ix, y1, 9.65 - iz]);
    M.quad(roof, [22.5, y0, -9.65], [-22.5, y0, -9.65], [-22.5 + ix, y1, -9.65 + iz], [22.5 - ix, y1, -9.65 + iz]);
    M.quad(roof, [-22.5, y0, -9.65], [-22.5, y0, 9.65], [-22.5 + ix, y1, 9.65 - iz], [-22.5 + ix, y1, -9.65 + iz]);
    M.quad(roof, [22.5, y0, 9.65], [22.5, y0, -9.65], [22.5 - ix, y1, -9.65 + iz], [22.5 - ix, y1, 9.65 - iz]);
    polyFill(M, roof, rect(-22.5 + ix, -9.65 + iz, 22.5 - ix, 9.65 - iz), y1);
    // the chimneys (OSM ways 257920188-198), white with a moulded cap
    for (const [x, z] of [[-12.9, -8.4], [-6.8, -8.4], [6.7, -8.4], [12.3, -8.4], [-12.9, 6.3], [-4.9, 6.3], [4.3, 6.3], [12.1, 6.3]]) {
      box(M, white, x - 1.0, y0 - 0.5, z - 0.6, x + 1.0, 25.8, z + 0.6, { skip: { bottom: true } });
      if (!far) box(M, shade, x - 1.15, 25.4, z - 0.75, x + 1.15, 25.9, z + 0.75);
    }
    // the flag on the roof's middle (flying west-south-west)
    if (!far) {
      prism(M, M.mat('pole', { color: hex('#d9d9d4') }), near ? 6 : 3, 0.1, y1, 30.5, { r1: 0.06 });
      const segs = near ? 4 : 2;
      for (let s = 0; s < segs; s++) {
        const u0 = s / segs, u1 = (s + 1) / segs, wv = (u) => 0.3 * Math.sin(u * Math.PI * 2.1) * u;
        M.quad(flagM, [-3.6 * u0, 28.2 - 0.2 * u0 * u0, wv(u0)], [-3.6 * u1, 28.2 - 0.2 * u1 * u1, wv(u1)], [-3.6 * u1, 30.4 - 0.2 * u1 * u1, wv(u1)], [-3.6 * u0, 30.4 - 0.2 * u0 * u0, wv(u0)], { uv: [[3.6 * u0, 2.2], [3.6 * u1, 2.2], [3.6 * u1, 0], [3.6 * u0, 0]] });
      }
    }
  }

  // ---- the North Lawn's terrace at the north grade: the areaway along the north front (0 .. NG), its retaining wall
  // with a balustrade, the forecourt and drive before the portico, the lawn, grassy slopes down at its edges
  {
    const zW = Z0 - 2.6, zN = -40, xE = 30;
    const pad = [[-xE, zN], [-xE, zW], [xE, zW], [xE, zN]];
    // (top: lawn with the paved forecourt from the portico's steps to z -34)
    polyFill(M, paving, rect(-xE, -34, xE, -26.0), NG, { holes: [] });
    polyFill(M, paving, rect(-9.2, -26.0, 9.9, zW), NG);
    polyFill(M, lawn, rect(-xE, zW, -9.2, -26.0).map(([x, z]) => [x, z]).reverse().reverse(), NG);
    polyFill(M, lawn, rect(9.9, zW, xE, -26.0), NG);
    polyFill(M, lawn, rect(-xE, zN, xE, -34), NG);
    // the retaining wall facing the areaway (south face of the pad, from the ground up) and its balustrade
    for (const [x0, x1] of [[-X1 - 0.5, -9.2], [9.9, X1 + 0.5]]) {
      // (plain rustication: the ground floor's bay texture put windows into the earth)
      wallQ(pier, [x0, -2, zW], [x1, -2, zW], [x1, NG, zW], [x0, NG, zW], { uv: [[0, GF + 2], [x1 - x0, GF + 2], [x1 - x0, GF - NG], [0, GF - NG]] });
      if (!far) { M.quad(balus, [x0, NG, zW - 0.12], [x1, NG, zW - 0.12], [x1, NG + 1.1, zW - 0.12], [x0, NG + 1.1, zW - 0.12], { uv: [[0, 1.2], [x1 - x0, 1.2], [x1 - x0, 0.1], [0, 0.1]] }); box(M, white, x0, NG + 1.1, zW - 0.25, x1, NG + 1.25, zW); }
    }
    // the areaway's floor (the ground floor's level) and its ends
    polyFill(M, paving, rect(-X1 - 0.5, Z0 - 0.0, X1 + 0.5, zW).map((p) => p), 0.02);
    // the slopes at the pad's ends (x) and north edge down to the lawn below
    const sk = 7, yb = -0.6;
    M.quad(lawn, [-xE - sk, yb, zN - sk], [-xE - sk, yb, zW], [-xE, NG, zW], [-xE, NG, zN]);
    M.quad(lawn, [xE, NG, zN], [xE, NG, zW], [xE + sk, yb, zW], [xE + sk, yb, zN - sk]);
    M.quad(lawn, [-xE - sk, yb, zN - sk], [-xE, NG, zN], [xE, NG, zN], [xE + sk, yb, zN - sk]);
    // (the slopes' south ends: triangles down beside the house's ends)
    // (the slopes' south ends: stone wing walls, as the retaining wall's)
    M.tri(pier, { p: [-xE - sk, yb, zW], uv: [0, GF] }, { p: [-xE, NG, zW], uv: [sk, GF - NG - 0.6] }, { p: [-xE, yb, zW], uv: [sk, GF] }, { flip: true });
    M.tri(pier, { p: [xE, NG, zW], uv: [0, GF - NG - 0.6] }, { p: [xE + sk, yb, zW], uv: [sk, GF] }, { p: [xE, yb, zW], uv: [0, GF] }, { flip: true });
    wallQ(pier, [-xE, -2, zW], [-X1 - 0.5, -2, zW], [-X1 - 0.5, NG, zW], [-xE, NG, zW], { uv: [[0, GF + 2], [xE - X1 - 0.5, GF + 2], [xE - X1 - 0.5, GF - NG], [0, GF - NG]] });
    wallQ(pier, [X1 + 0.5, -2, zW], [xE, -2, zW], [xE, NG, zW], [X1 + 0.5, NG, zW], { uv: [[0, GF + 2], [xE - X1 - 0.5, GF + 2], [xE - X1 - 0.5, GF - NG], [0, GF - NG]] });
    M.colFloor(pad, NG);
    M.colQuad('floor', [-xE - sk, yb, zN - sk], [-xE, NG, zN], [xE, NG, zN], [xE + sk, yb, zN - sk]);
    M.colQuad('floor', [-xE - sk, yb, zN - sk], [-xE - sk, yb, zW], [-xE, NG, zW], [-xE, NG, zN]);
    M.colQuad('floor', [xE, NG, zN], [xE, NG, zW], [xE + sk, yb, zW], [xE + sk, yb, zN - sk]);
    M.colQuad('wall', [-X1 - 0.5, -2, zW], [-X1 - 0.5, NG, zW], [-9.2, NG, zW], [-9.2, -2, zW]);
    M.colQuad('wall', [9.9, -2, zW], [9.9, NG, zW], [X1 + 0.5, NG, zW], [X1 + 0.5, -2, zW]);
    M.colFloor(rect(-X1 - 0.5, Z0, X1 + 0.5, zW), 0.02);
  }

  // ---- the north portico (x -7.8 .. 8.5, z -26 .. -13.2): the deck at the State Floor (NG + 1.8), the front steps
  // from the drive, eight Ionic columns, the entablature with the cornice, the pediment, the roof back to the block
  M.with(() => {
    const x0 = -7.8, x1 = 8.5, z0 = -26.0, zb = Z0, xm = (x0 + x1) / 2, deck = NG + 1.8;
    const cy = 17.0; // (the columns' top: the block's architrave line)
    // the deck (a podium from the areaway's floor) and the steps across the front
    box(M, white, x0 - 0.4, -0.5, z0 + 1.4, x1 + 0.4, deck, zb, { skip: { bottom: true, s: true } });
    M.colBox(x0 - 0.4, -0.5, z0 + 1.4, x1 + 0.4, deck, zb, { topKind: 'floor' });
    if (!far) polyFill(M, paving, rect(x0 - 0.4, z0 + 1.4, x1 + 0.4, zb), deck + 0.02);
    if (near) stairs(M, white, xm, z0 - 1.6, 13.6, 3.0, NG, deck - NG, { sides: white });
    else M.quad(white, [xm - 6.8, NG, z0 - 1.6], [xm + 6.8, NG, z0 - 1.6], [xm + 6.8, deck, z0 + 1.4], [xm - 6.8, deck, z0 + 1.4], { flip: true });
    // the columns: OSM's positions (Ionic: base, shaft with entasis, volute capital as a square block with scrolls)
    const cols = [[-6.4, -24.9], [-1.8, -24.9], [2.8, -24.9], [7.4, -24.9], [-6.65, -21.2], [7.4, -21.0], [-6.6, -18.6], [7.4, -18.4]];
    for (const [x, z] of cols) M.with(() => { M.translate(x, 0, z); ionic(M, white, shade, 0.62, deck, cy, near ? 12 : far ? 4 : 7); });
    // the pilasters on the wall behind (responds)
    if (!far) for (const x of [-6.6, -1.8, 2.8, 7.4]) box(M, white, x - 0.55, deck, zb - 0.25, x + 0.55, cy, zb, { skip: { bottom: true, s: true } });
    // entablature (as the block's: architrave + frieze, the cornice) over the portico, the soffit
    box(M, white, x0, cy, z0, x1, EN - 0.9, zb, { skip: { s: true, bottom: true } });
    box(M, corn, x0 - 0.7, EN - 0.9, z0 - 0.7, x1 + 0.7, EN, zb - 0.7, { skip: { s: true, bottom: true }, top: white });
    polyFill(M, shade, rect(x0, z0, x1, zb), cy, { down: true });
    polyFill(M, shade, rect(x0 - 0.7, z0 - 0.7, x1 + 0.7, zb - 0.7), EN - 0.9, { down: true, holes: [rect(x0, z0, x1, zb - 0.7).reverse()] });
    // the pediment: the raking cornices, the tympanum (with the wreath), the roof back to the block
    const pk = EN + 3.9, tz = z0 - 0.05;
    const pedTex = far ? white : M.mat('tympanum', { tex: 'tympanum', texM: [16.3, 4], cms: 2, cmt: 2, lum });
    M.tri(pedTex, { p: [x0 - 0.7, EN, tz], uv: [0, 4] }, { p: [x1 + 0.7, EN, tz], uv: [16.3, 4] }, { p: [xm, pk, tz], uv: [8.15, 0] }, { flip: true });
    const rk = 0.6; // (the raking cornice: a thick band along the gable's edges)
    for (const s of [-1, 1]) {
      const xe = s < 0 ? x0 - 1.0 : x1 + 1.0;
      M.quad(white, [xe, EN - 0.1, z0 - 0.8], [xm, pk + 0.1, z0 - 0.8], [xm, pk + 0.1 + rk, z0 - 0.8], [xe, EN - 0.1 + rk, z0 - 0.8], { flip: s < 0 });
      M.quad(shade, [xe, EN - 0.1, z0 - 0.8], [xm, pk + 0.1, z0 - 0.8], [xm, pk + 0.1, z0 + 0.2], [xe, EN - 0.1, z0 + 0.2], { flip: s > 0 });
      M.quad(roof, [xe, EN - 0.1 + rk, z0 - 0.8], [xm, pk + 0.1 + rk, z0 - 0.8], [xm, pk + 0.1 + rk, zb + 1.5], [xe, EN - 0.1 + rk, zb + 1.5], { flip: s < 0 });
      // (the eave along the side: a fascia under the roof's edge, its soffit back to the cornice)
      const xc = s < 0 ? x0 - 0.7 : x1 + 0.7;
      M.quad(white, [xe, EN - 0.1, zb + 1.5], [xe, EN - 0.1, z0 - 0.8], [xe, EN - 0.1 + rk, z0 - 0.8], [xe, EN - 0.1 + rk, zb + 1.5], { flip: s < 0 });
      M.quad(shade, [xe, EN - 0.1, z0 - 0.8], [xe, EN - 0.1, zb + 1.5], [xc, EN - 0.1, zb + 1.5], [xc, EN - 0.1, z0 - 0.8], { flip: s < 0 });
    }
    // (the roof's back end over the block: a gable wall down to the block's roof)
    {
      const zg = zb + 1.5, xw = x0 - 1.0, xa = x1 + 1.0;
      M.quad(white, [xw, EN, zg], [xa, EN, zg], [xa, EN - 0.1 + rk, zg], [xw, EN - 0.1 + rk, zg]);
      M.tri(white, { p: [xw, EN - 0.1 + rk, zg] }, { p: [xa, EN - 0.1 + rk, zg] }, { p: [xm, pk + 0.1 + rk, zg] });
    }
    // the door (with its fanlight) and two windows under the portico, the hanging lantern
    if (!far) {
      const zf = zb - 0.03;
      M.quad(glass, [-1.1, deck, zf], [1.1, deck, zf], [1.1, deck + 4.2, zf], [-1.1, deck + 4.2, zf], { flip: true });
      for (let k = 0; k < 6; k++) { const a0 = (Math.PI * k) / 6, a1 = (Math.PI * (k + 1)) / 6; M.tri(glass, { p: [0, deck + 4.2, zf] }, { p: [1.6 * Math.cos(a0), deck + 4.2 + 1.6 * Math.sin(a0), zf] }, { p: [1.6 * Math.cos(a1), deck + 4.2 + 1.6 * Math.sin(a1), zf] }, { flip: true }); }
      if (near) M.with(() => {
        M.translate(xm, 0, (z0 + zb) / 2);
        prism(M, metal, 4, 0.04, cy - 2.2, cy, {});
        prism(M, metal, 6, 0.55, cy - 3.6, cy - 2.2, { r1: 0.65, top: metal, bottom: metal });
        prism(M, M.mat('lantern', { color: hex('#fff2c0'), emissive: true }), 6, 0.48, cy - 3.5, cy - 2.4, { r1: 0.56 });
      });
    }
    M.colBox(x0, cy, z0, x1, EN, zb, { topKind: 'roof' });
    if (near) for (const [x, z] of cols) M.colBox(x - 0.6, deck, z - 0.6, x + 0.6, cy, z + 0.6, { top: false });
  });

  // ---- the south portico: the ground floor's curved arcade (the terrace's base), the State Floor terrace with its
  // balustrade, six two-storey Ionic columns, the Truman Balcony, the entablature ring, the balustrade on top
  M.with(() => {
    const ns = near ? 14 : far ? 6 : 10;
    const RT = 9.05; // (the terrace's edge)
    const arc = (r, k, m) => { const a = Math.PI - bowAng(r) - ((Math.PI - 2 * bowAng(r)) * k) / m; return [SC[0] + r * Math.cos(a), SC[1] + r * Math.sin(a)]; };
    function bowAng(r) { return Math.asin(Math.min(1, (Z1 - SC[1]) / r)); }
    // the arcade wall (rusticated, the ground floor's texture) under the terrace
    const g = []; for (let k = 0; k <= ns; k++) g.push(arc(RT, k, ns));
    let u = 0;
    for (let k = 0; k < ns; k++) {
      const p = g[k], q = g[k + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      wallQ(gfM, [q[0], -2, q[1]], [p[0], -2, p[1]], [p[0], GF, p[1]], [q[0], GF, q[1]], { uv: [[u + l, GF + 2], [u, GF + 2], [u, 0], [u + l, 0]], flip: true });
      u += l;
    }
    const terr = [...g, [SC[0] + RT * Math.cos(bowAng(RT)), Z1]].reverse();
    polyFill(M, paving, [...g], GF);
    polyFill(M, white, [...g].reverse(), GF - 0.4, { down: true });
    M.colFloor([...g].reverse(), GF);
    M.colPrism([...g].reverse(), -2, GF, { top: false });
    void terr;
    // the terrace's balustrade between the columns (open at its ends, z < ZS, where the stairs land)
    const ZS = Z1 + 2.6;
    if (!far) for (let k = 0; k < ns; k++) {
      let p = g[k], q = g[k + 1], up = 1.2 * k, uq = 1.2 * (k + 1);
      if (p[1] < ZS && q[1] < ZS) continue;
      if (p[1] < ZS) { const f = (ZS - p[1]) / (q[1] - p[1]); p = [p[0] + (q[0] - p[0]) * f, ZS]; up += 1.2 * f; }
      if (q[1] < ZS) { const f = (ZS - q[1]) / (p[1] - q[1]); q = [q[0] + (p[0] - q[0]) * f, ZS]; uq -= 1.2 * f; }
      M.quad(balus, [q[0], GF, q[1]], [p[0], GF, p[1]], [p[0], GF + 1.15, p[1]], [q[0], GF + 1.15, q[1]], { uv: [[uq, 1.2], [up, 1.2], [up, 0.05], [uq, 0.05]] });
    }
    // the six columns (GF -> UF)
    for (let k = 0; k < 6; k++) {
      const a = Math.PI - ((k + 0.5) / 6) * Math.PI * 0.92 - 0.04 * Math.PI;
      const x = SC[0] + SR * Math.cos(a), z = SC[1] + SR * Math.sin(a);
      M.with(() => { M.translate(x, 0, z); ionic(M, white, shade, 0.55, GF, UF, near ? 12 : far ? 4 : 7); });
      if (near) M.colBox(x - 0.55, GF, z - 0.55, x + 0.55, UF, z + 0.55, { top: false });
    }
    // the Truman Balcony (second floor) from the bow to the columns, its rail
    const b = []; for (let k = 0; k <= ns; k++) b.push(arc(SR + 0.35, k, ns));
    // (the inner edge 0.15 m inside the bow: the bow's 9-gon and this 14-gon of the same circle left slits up to 4 cm)
    const bi = []; for (let k = 0; k <= ns; k++) bi.push(arc(BR - 0.15, k, ns));
    const balc = [...b, ...bi.slice().reverse()];
    polyFill(M, paving, balc.slice().reverse(), 12.6);
    polyFill(M, shade, balc, 12.3, { down: true });
    for (let k = 0; k < ns; k++) { const p = b[k], q = b[k + 1]; M.quad(white, [q[0], 12.3, q[1]], [p[0], 12.3, p[1]], [p[0], 12.6, p[1]], [q[0], 12.6, q[1]], { flip: true }); }
    if (!far) for (let k = 0; k < ns; k++) { const p = b[k], q = b[k + 1]; M.quad(balus, [q[0], 12.6, q[1]], [p[0], 12.6, p[1]], [p[0], 13.7, p[1]], [q[0], 13.7, q[1]], { uv: [[1.2 * (k + 1), 1.2], [1.2 * k, 1.2], [1.2 * k, 0.1], [1.2 * (k + 1), 0.1]] }); }
    M.colFloor(balc.slice().reverse(), 12.6);
    // the entablature ring (architrave + frieze from SR - 0.7 to SR + 0.8), the cornice, the soffit, the top
    // (arcs clipped at the block's cornice edge, z = Z1 + 0.7: the block's own top and soffit cover the rest)
    const arcT = (r, k, m) => { const b = Math.asin(Math.min(1, (Z1 + 0.7 - SC[1]) / r)), a = Math.PI - b - ((Math.PI - 2 * b) * k) / m; return [SC[0] + r * Math.cos(a), SC[1] + r * Math.sin(a)]; };
    const e0 = [], e1 = [], e2 = [];
    for (let k = 0; k <= ns; k++) { e0.push(arc(SR + 0.8, k, ns)); e1.push(arc(SR + 1.5, k, ns)); e2.push(arc(BR, k, ns)); }
    for (let k = 0; k < ns; k++) {
      const p = e0[k], q = e0[k + 1], P1 = e1[k], Q1 = e1[k + 1];
      M.quad(white, [q[0], UF, q[1]], [p[0], UF, p[1]], [p[0], EN - 0.9, p[1]], [q[0], EN - 0.9, q[1]], { flip: true });
      M.quad(corn, [Q1[0], EN - 0.9, Q1[1]], [P1[0], EN - 0.9, P1[1]], [P1[0], EN, P1[1]], [Q1[0], EN, Q1[1]], { flip: true, uv: [[1.6 * (k + 1), 0.9], [1.6 * k, 0.9], [1.6 * k, 0], [1.6 * (k + 1), 0]] });
    }
    { const ei = []; for (let k = 0; k <= ns; k++) ei.push(arc(BR - 0.15, k, ns)); polyFill(M, shade, [...e0, ...ei.slice().reverse()], UF, { down: true }); }
    { const c1 = [], c0 = []; for (let k = 0; k <= ns; k++) { c1.push(arcT(SR + 1.5, k, ns)); c0.push(arcT(SR + 0.8, k, ns)); } polyFill(M, shade, [...c1, ...c0.slice().reverse()], EN - 0.9, { down: true }); }
    // (the top: quad rings from the cornice's edge in and a fan from the chord's middle; a polyFill made long slivers
    // whose baked AO showed as a dark wedge and a crescent line on the white top)
    {
      const rings = [SR + 1.5, 6.4, 4.0].map((r) => { const a = []; for (let k = 0; k <= ns; k++) a.push(arcT(r, k, ns)); return a; });
      const up = [0, 1, 0], V = (q) => [q[0], EN, q[1]];
      for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < ns; k++) M.quad(white, V(rings[i][k]), V(rings[i][k + 1]), V(rings[i + 1][k + 1]), V(rings[i + 1][k]), { n: [up, up, up, up] });
      const inn = rings[rings.length - 1], C = { p: [SC[0], EN, Z1 + 0.7], n: up };
      for (let k = 0; k < ns; k++) M.tri(white, C, { p: V(inn[k]), n: up }, { p: V(inn[k + 1]), n: up });
    }
    // the balustrade on top round the portico
    if (far) for (let k = 0; k < ns; k++) { const p = e1[k], q = e1[k + 1]; for (const f of [true, false]) M.quad(white, [q[0], EN, q[1]], [p[0], EN, p[1]], [p[0], BT, p[1]], [q[0], BT, q[1]], { flip: f }); }
    else for (let k = 0; k < ns; k++) {
      const p = e1[k], q = e1[k + 1];
      M.quad(white, [q[0], EN, q[1]], [p[0], EN, p[1]], [p[0], EN + 0.3, p[1]], [q[0], EN + 0.3, q[1]], { flip: true });
      M.quad(balus, [q[0], EN + 0.3, q[1]], [p[0], EN + 0.3, p[1]], [p[0], BT, p[1]], [q[0], BT, q[1]], { uv: [[1.2 * (k + 1), 1.2], [1.2 * k, 1.2], [1.2 * k, 0], [1.2 * (k + 1), 0]] });
    }
    M.colFloor([...e1, ...e2.slice().reverse()].reverse(), EN);
    // ---- the double stairs: from the terrace's ends along the front down to the South Lawn
    for (const s of [-1, 1]) M.with(() => {
      if (s > 0) M.mirrorX();
      // (west flight: from x -9.4 (the terrace) to x -19.4 (the lawn), z 13.4 .. 15.9, rail on the outer side)
      const xa = -9.2, xb = -19.6, z0 = Z1, z1 = ZS;
      M.with(() => {
        M.rotateY(-90); // (+z -> +x: the stairs climb towards +x, i.e. from xb up to xa)
        // (plain cheeks: the bay texture restarted on every step's strip, a staircase of rustication)
        if (near) stairs(M, white, -(z0 + z1) / 2, xb, z1 - z0, xa - xb, 0, GF, { sides: white });
        else { const hw = (z1 - z0) / 2; M.quad(white, [-(z0 + z1) / 2 - hw, 0, xb], [-(z0 + z1) / 2 + hw, 0, xb], [-(z0 + z1) / 2 + hw, GF, xa], [-(z0 + z1) / 2 - hw, GF, xa], { flip: true }); }
      });
      // the solid stringer wall under it on the outside, the rail
      if (!far) M.quad(balus, [xb, 0.2, z1], [xa, GF + 0.2, z1], [xa, GF + 1.3, z1], [xb, 1.3, z1], { uv: [[0, 1.2], [xa - xb, 1.2], [xa - xb, 0.1], [0, 0.1]] });
      if (!far) box(M, white, xb - 0.5, 0, z1 - 0.3, xb, 1.5, z1 + 0.25, { skip: { bottom: true } });
      // the landing from the top step to the terrace's curved edge (a slot open down to the arcade's foot before), its
      // front wall
      {
        const ld = []; for (let k = 0; k < ns && g[k][1] <= z1; k++) ld.push(g[k]);
        const k1 = ld.length - 1, f = (z1 - g[k1][1]) / (g[k1 + 1][1] - g[k1][1]), P = [g[k1][0] + (g[k1 + 1][0] - g[k1][0]) * f, z1];
        const up = [0, 1, 0], Vt = (q) => ({ p: [q[0], GF, q[1]], n: up, uv: [s * q[0], q[1]] });
        const fan = [[xa, Z1], ...ld, P];
        for (let k = 0; k + 1 < fan.length; k++) M.tri(paving, Vt([xa, z1]), Vt(fan[k]), Vt(fan[k + 1]));
        wallQ(pier, [xa, -2, z1], [P[0], -2, z1], [P[0], GF, z1], [xa, GF, z1], { uv: [[0, GF + 2], [P[0] - xa, GF + 2], [P[0] - xa, 0], [0, 0]] });
      }
      // (the lower tiers' ramp: its sides)
      if (!near) for (const [z, f] of [[z1, false], [z0, true]]) wallQ(pier, [xb, -1, z], [xa, -1, z], [xa, GF, z], [xb, 0, z], { uv: [[0, GF + 1], [xa - xb, GF + 1], [xa - xb, 0], [0, GF]], flip: f });
    });
  });

  // ---- placement data
  M.footprint([[-38, -48], [-38, 21], [38, 21], [38, -48]]);
  M.solid(ring);
  M.solid(rect(-7.8, -26, 8.5, Z0));
  M.solid([[-9.6, 13.1], [-8.9, 15.0], [-7.0, 17.1], [-3.0, 20.1], [1.1, 20.5], [5.7, 18.2], [8.8, 14.8], [9.3, 13.2]]);
  M.solid(rect(-30, -40, 30, Z0));
  M.proxy(ring, BT);
  M.spot('view', [0, 1.7, 75]);
  M.spot('star', [0.1, BT + 0.2, Z1 + 4]);
  void lathe; void loft; void mix;
}

// an Ionic column: a moulded base, the shaft with entasis, the capital (echinus, volutes as rolls on two faces, abacus)
function ionic(M, mat, shadeMat, r, y0, y1, segs) {
  if (segs <= 4) { box(M, mat, -r, y0, -r, r, y1, r, { skip: { bottom: true, top: true } }); return; }
  const h = y1 - y0;
  box(M, mat, -r * 1.45, y0, -r * 1.45, r * 1.45, y0 + 0.25, r * 1.45, { skip: { bottom: true } });
  lathe(M, mat, [[r * 1.32, y0 + 0.25], [r * 1.18, y0 + 0.45], [r * 1.05, y0 + 0.55]], { segs });
  lathe(M, mat, [[r, y0 + 0.55], [r * 0.98, y0 + 0.55 + h * 0.35], [r * 0.86, y1 - 0.75]], { segs });
  lathe(M, mat, [[r * 0.86, y1 - 0.75], [r * 0.95, y1 - 0.62], [r * 1.02, y1 - 0.45]], { segs });
  // the volutes: two rolls along x under the abacus, their ends spiral discs (front / back faces)
  if (segs >= 10) for (const s of [-1, 1]) M.with(() => {
    M.translate(s * r * 1.05, y1 - 0.42, 0);
    rotateX(M, 90);
    prism(M, mat, 8, r * 0.36, -r * 1.0, r * 1.0, { a0: 22.5, top: mat, bottom: mat });
  });
  box(M, mat, -r * 1.35, y1 - 0.45, -r * 0.95, r * 1.35, y1 - 0.2, r * 0.95);
  box(M, mat, -r * 1.3, y1 - 0.2, -r * 1.3, r * 1.3, y1, r * 1.3);
  void shadeMat;
}
