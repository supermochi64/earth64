// United States Capitol, Washington D.C. (1793-1868; Thornton, Latrobe, Bulfinch; wings and dome by Thomas U. Walter):
// the white neoclassical palace on Capitol Hill. Model frame: OSM's turned by the bearing 90 (x = south along the
// long axis, z = west: the West Front over the Mall is +z, the East Front with its plaza -z); symmetric about
// x = AX (the House half is built in u = x - AX >= 0 and mirrored for the Senate half). y = 0 is the ground floor,
// the level of the East Plaza and of the Olmsted terrace round the West Front.
// - the outline (OSM way 66418809): the old central block (x -62.9 .. 43.1) with its West Front projection, the
//   connecting corridors, the Senate (north) and House (south) wings; a rusticated ground floor (0 .. 6.6), the giant
//   Corinthian order of pilasters over the principal and upper floors (to 17.9), the entablature with the cornice
//   (to 19.9) and the balustrade (to 21.2); loggias of columns in the West Front's centre, on the wings' west fronts
//   and on their ends;
// - three pedimented porticoes on the East Front, eight columns wide over broad flights of steps (the centre's OSM
//   parts 507459309 / 1301380219, the wings' 1301380220-1);
// - the low roofs: the old chambers' pyramids with their small domes (OSM 507459310-313), the wings' hipped roofs;
// - Walter's cast-iron dome on the OSM building:parts (ways 507459314-24, 507842343, 507832690): the base drum
//   (21.2 .. 27, r 21), the peristyle of 36 columns before the drum's windows (27 .. 39.3, r 18.95), the attic with its
//   windows (to 49.4, r 16.4), the bracketed ring (to 51.8), the ribbed dome (r 13.4, to 65.3), the lantern's ring of
//   12 columns (to 76.2), its cupola and the bronze Statue of Freedom (81.7 .. 87.6);
// - the West Terrace (OSM 904789847): a paved platform at the ground floor round the West Front, its retaining wall
//   with a balustrade, the central stairs down to the West Lawn (the ground falls ~8 m to the Mall).
import { prism, box, polyFill, lathe, stairs, rect, ngon } from '../lib/shapes.mjs';
import { loft } from '../lib/loft.mjs';
import { Canvas, hex, scale } from '../lib/tex.mjs';

export const SPEC = {
  id: 'us_capitol', name: 'United States Capitol', wikidata: 'Q54109',
  lat: 38.88972, lon: -77.00917, bearing: 90, heightM: 88,
  osm: ['way/66418809', 'way/657315658', 'way/311181726', 'way/311181727', 'way/507459309', 'way/507459314', 'way/507459320', 'way/507459322'],
  refRadius: 150, unitsPerM: 32,
  // (the model is in OSM's frame round the anchor: no fit)
  fit: { enabled: false },
  // the far tier is the one the whole Mall sees (the skyline draws it 2 km away): it keeps the dome's tiers
  lodM: { near: 95, mid: 300, far: 20000 },
  budget: { near: 16500, mid: 7500, far: 2400, collision: 1200, texBytes: 60000 },
};

const WHITE = hex('#f1eee6'), WHITE_D = hex('#cdc8bc'), GLASS = hex('#2c353d'), ROOF = hex('#8c9190'), BRONZE = hex('#4f4b41');
const STONE = hex('#d7d0c1'), PAVE = hex('#cfc8b8');
const AX = -10.1;                                      // the symmetry axis (x)
const GF = 6.6, CAP = 17.9, EN = 19.9, BT = 21.2;      // ground floor top, columns' top, cornice top, balustrade top
const BAY = 4.6;
const DX = -9.6, DZ = -8.6;                            // the dome's centre (OSM parts)

// the House half (u >= 0) of the two outlines, CCW from above (west face +u, the end -z, the east face -u):
// TOP includes the loggias (entablature, cornice, balustrade, roof follow it), WALL is the wall behind them
const TOP_H = [[0, 35], [16.35, 35], [16.35, 31.4], [26.55, 31.4], [26.55, 9.3], [53.1, 9.3], [53.1, -1.2], [66.9, -1.2], [66.9, 27.4], [72.5, 27.4], [72.5, 30.8], [105.3, 30.8], [105.3, 27.4], [110.5, 27.4], [110.5, 9.3], [113.7, 9.3], [113.7, -27.8], [110.5, -27.8], [110.5, -49.3], [66.9, -49.3], [66.9, -32.2], [53.1, -32.2], [53.1, -38.4], [25.35, -38.4], [25.35, -42.6], [0, -42.6]];
const WALL_H = [[0, 31.4], [26.55, 31.4], [26.55, 9.3], [53.1, 9.3], [53.1, -1.2], [66.9, -1.2], [66.9, 27.4], [110.5, 27.4], [110.5, -49.3], [66.9, -49.3], [66.9, -32.2], [53.1, -32.2], [53.1, -38.4], [25.35, -38.4], [25.35, -42.6], [0, -42.6]];
const full = (half) => [...half, ...half.slice(1, -1).reverse().map(([u, z]) => [-u, z])].map(([u, z]) => [AX + u, z]);
const TOP = full(TOP_H), WALL = full(WALL_H);
// the loggias (u0, u1, z0, z1, columns along: 'z' = a row at constant z, 'x' = at constant u)
const LOGGIAS = [
  { u0: -16.35, u1: 16.35, z0: 31.4, z1: 35, n: 8, row: 'z' },
  { u0: 72.5, u1: 105.3, z0: 27.4, z1: 30.8, n: 10, row: 'z' },
  { u0: -105.3, u1: -72.5, z0: 27.4, z1: 30.8, n: 10, row: 'z' },
  { u0: 110.5, u1: 113.7, z0: -27.8, z1: 9.3, n: 8, row: 'x' },
  { u0: -113.7, u1: -110.5, z0: -27.8, z1: 9.3, n: 8, row: 'x' },
];
// the east porticoes: columns' span (u), the wall's z, the column rows' z, the steps' foot z and width
const PORTICOES = [
  { u0: -11.9, u1: 11.9, zw: -42.6, zc: [-46.2], zs: -60.9, sw: 23.8 },
  { u0: 76.5, u1: 99.7, zw: -49.3, zc: [-60.6, -55.6], zs: -72.9, sw: 30.2 },
  { u0: -99.7, u1: -76.5, zw: -49.3, zc: [-60.6, -55.6], zs: -72.9, sw: 30.2 },
];

// a CCW ring offset by d (out > 0) with mitred right-angle corners
function offset(ring, d) {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n];
    const n0 = edgeN(a, p), n1 = edgeN(p, b);
    const dt = n0[0] * n1[0] + n0[1] * n1[1];
    if (dt > 0.99) return [p[0] + n0[0] * d, p[1] + n0[1] * d];
    return [p[0] + (n0[0] + n1[0]) * d, p[1] + (n0[1] + n1[1]) * d];
  });
}
function edgeN(a, b) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; } // (outward, z south)
// a rectilinear ring filled with rectangles (strips between its distinct x, merged where alike, cut into cells of
// <= 14 m: no slivers, no T-junctions from the mesher's splitting of big faces)
let CELL = 14;
function cells(M, mat, x0, z0, x1, z1, y, down) {
  const nx = Math.max(1, Math.ceil((x1 - x0) / CELL)), nz = Math.max(1, Math.ceil((z1 - z0) / CELL));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) polyFill(M, mat, rect(x0 + ((x1 - x0) * i) / nx, z0 + ((z1 - z0) * j) / nz, x0 + ((x1 - x0) * (i + 1)) / nx, z0 + ((z1 - z0) * (j + 1)) / nz), y, { down });
}
function rectFill(M, mat, ring, y, { down = false } = {}) {
  const xs = [...new Set(ring.map((p) => +p[0].toFixed(4)))].sort((a, b) => a - b);
  const strips = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const xm = (xs[i] + xs[i + 1]) / 2, zs = [];
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k], b = ring[(k + 1) % ring.length];
      if (Math.abs(a[1] - b[1]) < 1e-6 && Math.min(a[0], b[0]) < xm && Math.max(a[0], b[0]) > xm) zs.push(a[1]);
    }
    zs.sort((a, b) => a - b);
    const key = zs.map((z) => z.toFixed(4)).join(',');
    const last = strips[strips.length - 1];
    if (last && last.key === key) last.x1 = xs[i + 1];
    else strips.push({ x0: xs[i], x1: xs[i + 1], zs, key });
  }
  for (const S of strips) for (let k = 0; k + 1 < S.zs.length; k += 2) cells(M, mat, S.x0, S.zs[k], S.x1, S.zs[k + 1], y, down);
}
// n + 1 points along a - b
function along(a, b, n) { return Array.from({ length: n + 1 }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); }
// the pieces per edge of TOP and its offsets: one a bay (the walls' bays: every vertex shared, no T-junctions)
let PIECES = null;
const NS = TOP.map((a, i) => { const b = TOP[(i + 1) % TOP.length]; return Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / BAY)); });
// the band between a ring and its offset (outer: +d) at height y, piece by piece
function bandFill(M, mat, inner, outer, y, { down = false } = {}) {
  for (let i = 0; i < inner.length; i++) {
    const j = (i + 1) % inner.length, I = along(inner[i], inner[j], PIECES[i]), O = along(outer[i], outer[j], PIECES[i]);
    for (let k = 0; k < PIECES[i]; k++) {
      const q = [[O[k][0], y, O[k][1]], [O[k + 1][0], y, O[k + 1][1]], [I[k + 1][0], y, I[k + 1][1]], [I[k][0], y, I[k][1]]];
      M.quad(mat, ...q, { flip: down, uv: q.map((p) => [p[0], p[2]]) });
    }
  }
}
// vertical faces along a ring of TOP's shape (outward), y0 .. y1, piece by piece
function ringWall(M, mat, ring, y0, y1, { inward = false, uvW = null } = {}) {
  let u = 0;
  for (let i = 0; i < ring.length; i++) {
    const P = along(ring[i], ring[(i + 1) % ring.length], PIECES[i]);
    for (let k = 0; k < PIECES[i]; k++) {
      const a = P[k], b = P[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      M.quad(mat, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], { flip: inward, uv: [[u, uvW ?? y1 - y0], [u + L, uvW ?? y1 - y0], [u + L, 0], [u, 0]] });
      u += L;
    }
  }
}

export function build(M) {
  const near = M.near, far = M.far;
  // (pieces an edge: near a bay each; mid three bays; far one)
  PIECES = far ? NS.map(() => 1) : near ? NS : NS.map((n) => Math.ceil(n / 3));
  CELL = far ? 40 : 14;
  const W = (s) => scale(WHITE, s);
  // ---- textures
  // the ground floor bay (4.6 x 6.6 m): channelled rustication, a round-headed window with its keystone
  M.tex('gf', () => {
    const c = new Canvas(32, 32, WHITE), py = (m) => 32 - (m / GF) * 32, px = (m) => (m / BAY) * 32;
    for (let k = 1; k < 14; k++) c.rect(0, py(0.5 * k) - 0.35, 32, 0.6, W(0.84));
    c.rect(0, 0, 32, 1.6, W(0.86)); c.rect(0, 1.6, 32, 0.6, W(0.95));
    const x0 = px(1.55), x1 = px(3.05), cx = (x0 + x1) / 2, rw = (x1 - x0) / 2;
    c.rect(x0 - 1, py(4.4), x1 - x0 + 2, py(1.2) - py(4.4), W(0.97));
    c.rect(x0, py(4.2), x1 - x0, py(1.2) - py(4.2), GLASS);
    c.ellipse(cx, py(4.2), rw + 1, rw + 1, W(0.97)); c.ellipse(cx, py(4.2), rw, rw, GLASS);
    c.rect(cx - 0.6, py(4.2) - rw - 1.6, 1.2, 2, W(1.0));
    c.rect(x0 - 1.2, py(1.2), x1 - x0 + 2.4, 0.9, W(0.86));
    c.fmt = 'ci4'; return c;
  });
  // the giant order's bay (4.6 x 11.3 m): pilasters at the edges (fluted, capitals), the principal floor's tall window
  // under a pediment, the upper floor's square window
  M.tex('up', () => {
    const c = new Canvas(32, 64, WHITE), py = (m) => 64 - ((m - GF) / (CAP - GF)) * 64, px = (m) => (m / BAY) * 32;
    for (const x of [0, 29]) { c.rect(x, 0, 3, 64, W(1.03)); c.rect(x + 1, 6, 0.6, 52, W(0.9)); c.rect(x, 0, 3, 4, W(0.92)); c.rect(x - 0.5, 1.5, 4, 1.2, W(0.84)); }
    const win = (y0, y1, w) => { const x0 = (BAY - w) / 2; c.rect(px(x0) - 1.2, py(y1) - 1.2, px(w) + 2.4, py(y0) - py(y1) + 1.2, W(0.9)); c.rect(px(x0), py(y1), px(w), py(y0) - py(y1), GLASS); c.rect(px(x0), py((y0 + y1) / 2) - 0.5, px(w), 1, W(0.95)); c.rect(px(x0) - 1.4, py(y0), px(w) + 2.8, 1.2, W(0.86)); };
    win(7.6, 12.0, 1.6);
    const x0 = px((BAY - 1.6) / 2) - 2.2, x1 = px((BAY + 1.6) / 2) + 2.2;
    c.rect(x0, py(12.3), x1 - x0, 1.4, W(0.82)); c.poly([[x0, py(12.3)], [x1, py(12.3)], [(x0 + x1) / 2, py(13.3)]], W(0.86));
    win(14.0, 16.4, 1.5);
    c.fmt = 'ci4'; return c;
  });
  // the architrave and the frieze (texM 4.6 x 1.1 m)
  M.tex('ent', () => { const c = new Canvas(32, 8, WHITE); c.rect(0, 0, 32, 1, W(0.9)); c.rect(0, 3.4, 32, 0.7, W(0.85)); c.rect(0, 7, 32, 1, W(0.86)); c.fmt = 'ci4'; return c; });
  // the cornice's front: dentils and modillions (texM 1.6 x 0.9 m)
  M.tex('cornice', () => { const c = new Canvas(32, 16, WHITE); c.rect(0, 0, 32, 5, W(1.0)); c.rect(0, 5, 32, 1.2, W(0.8)); for (let k = 0; k < 8; k++) c.rect(k * 4 + 0.5, 7, 2.4, 3.4, W(0.96)), c.rect(k * 4 + 2.9, 7, 1.1, 3.4, W(0.76)); c.rect(0, 11, 32, 5, W(0.9)); c.fmt = 'ci4'; return c; });
  // balusters (cut out; texM 1.2 x 1.2 m)
  M.tex('balus', () => {
    const c = new Canvas(32, 32, WHITE);
    c.rect(0, 0, 32, 4, W(0.95)); c.rect(0, 4, 32, 1, W(0.8)); c.rect(0, 28, 32, 4, W(0.9));
    c.cut((x, y) => { if (y < 5 || y > 28) return false; const t = (x % 8) - 4, yy = (y - 5) / 23; const r = 1.3 + 1.3 * Math.sin(Math.min(1, yy * 1.15) * Math.PI) ** 2 * (yy > 0.3 ? 1 : 0.6); return Math.abs(t) > r; });
    c.map((x, y, k) => (y > 5 && y < 28 ? scale(k, 0.9 + 0.1 * Math.cos(((x % 8) - 4) * 0.5)) : null));
    c.fmt = 'ci4'; return c;
  });
  M.tex('roof', () => { const c = new Canvas(32, 32, ROOF); for (let k = 0; k < 8; k++) c.rect(k * 4, 0, 0.8, 32, scale(ROOF, 0.86)); c.grain(0.04, 2, 3); c.fmt = 'ci4'; return c; });
  // a column's fluted shaft (texM 1 x 4: 4 flutes a metre round)
  M.tex('flutes', () => { const c = new Canvas(32, 16, WHITE); c.map((x, y, k) => { const t = ((x + 0.5) % 8) / 8; return scale(k, t < 0.1 || t > 0.9 ? 1.03 : 0.87 + 0.14 * Math.sin(t * Math.PI) ** 0.6); }); c.fmt = 'ci4'; return c; });
  // the Corinthian capital's bell: two rows of acanthus leaves and the volutes (texM 1.6 x 1.4 per leaf)
  M.tex('capital', () => {
    const c = new Canvas(32, 32, WHITE), d = W(0.78);
    for (const [y0, off] of [[32, 0], [22, 8]]) for (let k = -1; k < 3; k++) { const cx = k * 16 + off + 8; c.poly([[cx - 6, y0], [cx + 6, y0], [cx + 4, y0 - 12], [cx, y0 - 16], [cx - 4, y0 - 12]], W(0.97)); c.rect(cx - 0.5, y0 - 14, 1, 13, d); }
    for (const x of [2, 30]) c.ring(x, 5, 2, 3.4, d);
    c.rect(0, 0, 32, 1.4, W(0.86));
    c.fmt = 'ci4'; return c;
  });
  // the pediment's sculpture (the East Front's "Genius of America" and the wings' groups): figures in relief
  M.tex('tympanum', () => {
    const c = new Canvas(64, 16, WHITE), m = W(0.84), h = W(0.98);
    for (let k = 0; k < 9; k++) { const x = 32 + (k - 4) * 6.2, s = 1 - Math.abs(k - 4) / 5.5, y = 15.5; c.ellipse(x, y - 4.5 * s, 1.5, 4.8 * s, m); c.ellipse(x + 0.4, y - 4.8 * s, 1.1, 4.3 * s, h); c.ellipse(x, y - 9.4 * s, 1.0, 1.0, h); }
    c.fmt = 'ci4'; return c;
  });
  // the dome's drum behind the peristyle: a tall window between pilasters a bay (texM 2.77 x 10.6)
  M.tex('drum', () => {
    const c = new Canvas(32, 64, W(0.95)), py = (m) => 64 - (m / 10.6) * 64;
    c.rect(0, 0, 4, 64, W(1.02)); c.rect(28, 0, 4, 64, W(1.02));
    c.rect(10, py(8.4), 12, py(1.6) - py(8.4), GLASS); c.ellipse(16, py(8.4), 6, 6, GLASS); c.rect(9, py(1.6), 14, 1.4, W(0.82));
    c.rect(15.4, py(8.4), 1.2, py(1.6) - py(8.4), W(0.85)); c.rect(10, py(5), 12, 1, W(0.85));
    c.rect(0, 0, 32, 3, W(0.86));
    c.fmt = 'ci4'; return c;
  });
  // the attic over the peristyle: a window under a hood between pilaster panels (texM 2.86 x 9.0)
  M.tex('attic', () => {
    const c = new Canvas(32, 32, WHITE), py = (m) => 32 - (m / 9) * 32;
    c.rect(0, 0, 32, 2, W(0.86)); c.rect(0, 30, 32, 2, W(0.88));
    c.rect(1, 3, 6, 26, W(0.93)); c.rect(25, 3, 6, 26, W(0.93));
    c.rect(11, py(6.4), 10, py(2.2) - py(6.4), GLASS); c.rect(10, py(6.4) - 1.4, 12, 1.4, W(0.82)); c.rect(10, py(2.2), 12, 1, W(0.86));
    c.fmt = 'ci4'; return c;
  });
  // the ring under the dome: scrolled brackets (texM 1.4 x 2.4)
  M.tex('brackets', () => { const c = new Canvas(16, 16, WHITE); c.rect(0, 0, 16, 2.4, W(0.86)); c.rect(5, 3, 6, 10, W(0.88)); c.ellipse(8, 12, 3, 2.4, W(0.8)); c.rect(0, 14, 16, 2, W(0.9)); c.fmt = 'ci4'; return c; });
  // the dome: a rib at the bay's edges, the lucarne windows in three rows (texM 2.34 x 15.3: one bay of 36, bottom to top)
  M.tex('dome', () => {
    const c = new Canvas(32, 64, WHITE), py = (t) => 64 - t * 64;
    c.rect(0, 0, 32, 64, W(0.97));
    c.rect(0, 0, 3.2, 64, W(1.04)); c.rect(3.2, 0, 1, 64, W(0.84)); c.rect(28.8, 0, 3.2, 64, W(1.04));
    for (const [t, h, w] of [[0.06, 0.13, 8], [0.36, 0.09, 7], [0.62, 0.07, 5]]) { c.rect(16 - w / 2, py(t + h), w, py(t) - py(t + h), GLASS); c.ellipse(16, py(t + h), w / 2, w / 3, GLASS); c.rect(16 - w / 2 - 1, py(t) , w + 2, 1, W(0.86)); }
    for (const t of [0.3, 0.56, 0.8]) c.rect(0, py(t), 32, 0.8, W(0.88));
    c.fmt = 'ci4'; return c;
  });
  M.tex('paving', () => { const c = new Canvas(32, 32, PAVE); c.ashlar(8, 16, 0.92, { seed: 7, vary: 0.03 }); c.fmt = 'ci4'; return c; });
  M.tex('terrace', () => { const c = new Canvas(32, 32, STONE); c.ashlar(6, 10, 0.9, { seed: 4, vary: 0.04 }); c.grain(0.03, 1, 5); c.fmt = 'ci4'; return c; });

  // far: the bays' rhythm in tiny low-contrast textures (4 texels a bay, the windows a soft grey, no dark glass: no
  // moire from 2 km, but no blank white slabs either)
  // (16 texels wide at least: a CI4 line under 8 bytes is never loaded into TMEM -- the validator fails the level)
  M.tex('loggia_far', () => { const c = new Canvas(16, 8, hex('#8a867d')); for (const o of [0, 8]) { c.rect(o + 3, 0, 2, 8, W(0.93)); c.rect(o + 2.5, 7, 3, 1, W(0.9)); } c.rect(0, 0, 16, 1, W(0.9)); c.fmt = 'ci4'; return c; });
  M.tex('gf_far', () => { const c = new Canvas(16, 8, W(0.9)); for (let o = 0; o < 16; o += 4) c.rect(o + 1, 2, 2, 4, W(0.66)); c.rect(0, 0, 16, 1, W(0.84)); c.fmt = 'ci4'; return c; });
  M.tex('up_far', () => { const c = new Canvas(16, 16, W(0.9)); for (let o = 0; o < 16; o += 4) { c.rect(o, 0, 1, 16, W(0.97)); c.rect(o + 1.5, 6, 1.5, 7, W(0.64)); c.rect(o + 1.5, 2, 1.5, 2.5, W(0.7)); } c.fmt = 'ci4'; return c; });
  M.tex('drum_far', () => { const c = new Canvas(16, 8, W(0.88)); for (let o = 0; o < 16; o += 4) { c.rect(o, 0, 1, 8, W(0.98)); c.rect(o + 1.5, 1.5, 1.5, 5, W(0.62)); } c.fmt = 'ci4'; return c; });
  M.tex('dome_far', () => { const c = new Canvas(16, 16, W(0.95)); for (let o = 0; o < 16; o += 4) { c.rect(o, 0, 1, 16, W(1.02)); for (const y of [13, 8, 4]) c.rect(o + 1.5, y, 1.5, 1.6, W(0.72)); } c.fmt = 'ci4'; return c; });
  const lum = 1.22;
  const gfM = far ? M.mat('gf_far', { tex: 'gf_far', texM: [4 * BAY, GF], cmt: 2, lum }) : M.mat('gf', { tex: 'gf', texM: [BAY, GF], cmt: 2, lum });
  const upM = far ? M.mat('up_far', { tex: 'up_far', texM: [4 * BAY, CAP - GF], cmt: 2, lum }) : M.mat('up', { tex: 'up', texM: [BAY, CAP - GF], cmt: 2, lum });
  const entM = far ? M.mat('white', { color: WHITE, lum }) : M.mat('ent', { tex: 'ent', texM: [BAY, EN - 0.9 - CAP], cmt: 2, lum });
  const white = M.mat('white', { color: WHITE, lum });
  const shade = M.mat('shade', { color: WHITE_D, lum: 1.1 });
  const corn = far ? white : M.mat('cornice', { tex: 'cornice', texM: [1.6, 0.9], cmt: 2, lum });
  const balus = M.mat('balus', { tex: 'balus', texM: [1.2, 1.2], layer: 'alpha', cull: false, cmt: 2, lum });
  const roof = M.mat('roof', { tex: 'roof', texM: [4, 4] });
  const flutes = near ? M.mat('flutes', { tex: 'flutes', texM: [1, 4], lum }) : white;
  const capM = near ? M.mat('capital', { tex: 'capital', texM: [1.6, 1.4], cmt: 2, lum }) : white;
  const tymp = far ? white : M.mat('tympanum', { tex: 'tympanum', texM: [1, 1], cms: 2, cmt: 2, lum });
  const drumM = far ? M.mat('drum_far', { tex: 'drum_far', texM: [(4 * 2 * Math.PI * 15.9) / 36, 10.6], cmt: 2, lum }) : M.mat('drum', { tex: 'drum', texM: [(2 * Math.PI * 15.9) / 36, 10.6], cmt: 2, lum });
  const atticM = far ? M.mat('attic_far', { color: W(0.92), lum }) : M.mat('attic', { tex: 'attic', texM: [(2 * Math.PI * 16.4) / 36, 9.0], cmt: 2, lum });
  const brack = far ? white : M.mat('brackets', { tex: 'brackets', texM: [1.4, 2.4], cmt: 2, lum });
  const domeM = far ? M.mat('dome_far', { tex: 'dome_far', texM: [(4 * 2 * Math.PI * 13.4) / 36, 15.3], cmt: 2, lum }) : M.mat('dome', { tex: 'dome', texM: [(2 * Math.PI * 13.4) / 36, 15.3], cmt: 2, lum });
  const glass = M.mat('glass', { color: GLASS });
  const stepsM = M.mat('steps_lo', { color: scale(WHITE, 0.66) }), wstepsM = M.mat('wsteps_lo', { color: scale(STONE, 0.62) });
  const bronze = M.mat('bronze', { color: BRONZE });
  const paving = far ? M.mat('paving_far', { color: PAVE }) : M.mat('paving', { tex: 'paving', texM: [4, 4] });
  const terr = far ? M.mat('terrace_far', { color: STONE }) : M.mat('terrace', { tex: 'terrace', texM: [4, 2.5] });

  // a Corinthian column (base, fluted shaft with entasis, the acanthus bell, the abacus) from y0 to y1
  const column = (x, z, r, y0, y1) => M.with(() => {
    M.translate(x, 0, z);
    if (far) return;
    if (!near) { prism(M, white, 5, r * 1.05, y0, y1 - r * 2.2, { r1: r * 0.9, smooth: true }); prism(M, white, 4, r * 1.75, y1 - r * 2.2, y1, { r1: r * 1.6, a0: 45, top: white }); return; }
    // (8 sides: a plinth, the fluted shaft, the bell, the abacus; ~50 triangles)
    box(M, white, -r * 1.35, y0, -r * 1.35, r * 1.35, y0 + 0.45, r * 1.35, { skip: { bottom: true } });
    const yc = y1 - r * 2.4;
    prism(M, flutes, 8, r, y0 + 0.45, yc, { r1: r * 0.86, smooth: true, a0: 22.5, uvU: 2 * Math.PI * r });
    prism(M, capM, 8, r * 0.86, yc, y1 - 0.3, { r1: r * 1.3, smooth: true, a0: 22.5, uvU: 2 * Math.PI * r });
    box(M, white, -r * 1.45, y1 - 0.3, -r * 1.45, r * 1.45, y1, r * 1.45, { skip: { top: true } });
  });

  // ---- the walls (bays fitted to each run), the entablature, the cornice, the balustrade, the roof
  {
    const wall = (ring) => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        const n = Math.round(L / BAY), P = (t, y) => [a[0] + ((b[0] - a[0]) * t) / L, y, a[1] + ((b[1] - a[1]) * t) / L];
        if (far) { M.quad(gfM, P(0, -3), P(L, -3), P(L, GF), P(0, GF)); M.quad(upM, P(0, GF), P(L, GF), P(L, CAP), P(0, CAP)); continue; }
        if (n < 1) {
          // (short returns: plain rusticated / plain ashlar)
          M.quad(gfM, P(0, -3), P(L, -3), P(L, GF), P(0, GF), { uv: [[0, GF + 3], [L, GF + 3], [L, 0], [0, 0]] });
          M.quad(upM, P(0, GF), P(L, GF), P(L, CAP), P(0, CAP), { uv: [[0.2, CAP - GF], [0.4, CAP - GF], [0.4, 0], [0.2, 0]] });
          continue;
        }
        // (a piece a bay near, three bays mid: the same cuts as the bands over them)
        const bw = L / n, m = near ? n : Math.ceil(n / 3), pw = L / m, U = (t) => (t / bw) * BAY;
        for (let k = 0; k < m; k++) {
          const t0 = k * pw, t1 = t0 + pw, u0 = near ? 0 : U(t0), u1 = near ? BAY : U(t1);
          M.quad(gfM, P(t0, -3), P(t1, -3), P(t1, GF), P(t0, GF), { uv: [[u0, GF + 3], [u1, GF + 3], [u1, 0], [u0, 0]] });
          M.quad(upM, P(t0, GF), P(t1, GF), P(t1, CAP), P(t0, CAP), { uv: [[u0, CAP - GF], [u1, CAP - GF], [u1, 0], [u0, 0]] });
        }
      }
    };
    wall(WALL);
    const co = offset(TOP, 0.8), bp = offset(TOP, 0.2), pin = offset(TOP, -0.6);
    ringWall(M, entM, TOP, CAP, EN - 0.9, { uvW: EN - 0.9 - CAP });
    ringWall(M, corn, co, EN - 0.9, EN, { uvW: 0.9 });
    bandFill(M, shade, TOP, co, EN - 0.9, { down: true });
    if (far) {
      // (far: the cornice runs up to the balustrade's top, the roof closes it there)
      ringWall(M, white, co, EN, BT);
      rectFill(M, roof, co, BT);
    } else {
    bandFill(M, white, bp, co, EN);
    ringWall(M, white, bp, EN, EN + 0.3);
    bandFill(M, white, pin, bp, EN + 0.3);
    ringWall(M, white, pin, EN + 0.05, EN + 0.3, { inward: true });
    }
    if (!far) {
      // the balusters along bp, cut where a pediment's roof runs back over the cornice
      for (let i = 0; i < bp.length; i++) {
        const a = bp[i], b = bp[(i + 1) % bp.length];
        const east = Math.abs(a[1] - b[1]) < 1e-6 && PORTICOES.some((P) => Math.abs(a[1] - (P.zw - 0.2)) < 0.01);
        const pieces = [];
        if (east) {
          // (split the run at the pediments: [x from, x to] outside the gaps; the run goes -x along the east front)
          const xs = [a[0], b[0]].sort((p, q) => p - q);
          let cur = xs[0];
          for (const P of PORTICOES.filter((P) => Math.abs(a[1] - (P.zw - 0.2)) < 0.01).sort((p, q) => p.u0 - q.u0)) {
            const g0 = AX + P.u0 - 1.4, g1 = AX + P.u1 + 1.4;
            if (g0 > cur) pieces.push([cur, Math.min(g0, xs[1])]);
            cur = Math.max(cur, g1);
          }
          if (cur < xs[1]) pieces.push([cur, xs[1]]);
          for (const [p0, p1] of pieces) M.quad(balus, [p1, EN + 0.3, a[1]], [p0, EN + 0.3, a[1]], [p0, BT, a[1]], [p1, BT, a[1]], { uv: [[p1 - p0, 1.2], [0, 1.2], [0, 0], [p1 - p0, 0]] });
        } else {
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          M.quad(balus, [a[0], EN + 0.3, a[1]], [b[0], EN + 0.3, b[1]], [b[0], BT, b[1]], [a[0], BT, a[1]], { uv: [[0, 1.2], [L, 1.2], [L, 0], [0, 0]] });
        }
      }
      // the rail's cap and the pedestals at the corners
      for (const p of bp) box(M, white, p[0] - 0.4, EN + 0.3, p[1] - 0.4, p[0] + 0.4, BT + 0.15, p[1] + 0.4, { skip: { bottom: true } });
      rectFill(M, roof, pin, EN + 0.05);
    }
    // the loggias: their podiums (the ground floor's rustication), the decks, the columns, the soffits
    for (const L of LOGGIAS) {
      const x0 = AX + L.u0, x1 = AX + L.u1;
      const pod = L.row === 'z' ? rect(x0, L.z0, x1, L.z1) : rect(x0, L.z0, x1, L.z1);
      // (the podium's outer faces: all but the one against the wall)
      for (let i = 0; i < 4; i++) {
        const a = pod[i], b = pod[(i + 1) % 4];
        const onWall = L.row === 'z' ? Math.abs(a[1] - L.z0) < 1e-6 && Math.abs(b[1] - L.z0) < 1e-6 : Math.abs(a[0] - (L.u0 > 0 ? x0 : x1)) < 1e-6 && Math.abs(b[0] - (L.u0 > 0 ? x0 : x1)) < 1e-6;
        if (onWall) continue;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        M.quad(gfM, [a[0], -3, a[1]], [b[0], -3, b[1]], [b[0], GF, b[1]], [a[0], GF, a[1]], { uv: [[0, GF + 3], [len, GF + 3], [len, 0], [0, 0]] });
      }
      polyFill(M, paving, pod, GF);
      polyFill(M, shade, pod, CAP, { down: true });
      for (let k = 0; k < L.n; k++) {
        if (L.row === 'z') { const x = x0 + 0.9 + ((x1 - x0 - 1.8) * k) / (L.n - 1); column(x, L.z1 - 0.75, 0.55, GF, CAP); }
        else { const z = L.z0 + 0.9 + ((L.z1 - L.z0 - 1.8) * k) / (L.n - 1); column(L.u0 > 0 ? x1 - 0.75 : x0 + 0.75, z, 0.55, GF, CAP); }
      }
      if (far) {
        // (far: the loggia's shadowed depth with its columns as light stripes, one a period, in one panel: a plain
        // dark band read as a hole in the front from the Mall)
        const span = L.row === 'z' ? x1 - x0 : L.z1 - L.z0, sp = (span - 1.8) / Math.max(1, L.n - 1), H = CAP - GF;
        const lm = M.mat('loggia_far', { tex: 'loggia_far', texM: [2 * sp, H], cmt: 2, lum });
        const u = (d) => d - 0.9 + sp * 0.5; // (a column's centre at the middle of a period)
        if (L.row === 'z') M.quad(lm, [x0, GF, L.z1 + 0.02], [x1, GF, L.z1 + 0.02], [x1, CAP, L.z1 + 0.02], [x0, CAP, L.z1 + 0.02], { uv: [[u(0), H], [u(span), H], [u(span), 0], [u(0), 0]] });
        else { const xf = L.u0 > 0 ? x1 + 0.02 : x0 - 0.02; M.quad(lm, [xf, GF, L.z1], [xf, GF, L.z0], [xf, CAP, L.z0], [xf, CAP, L.z1], { flip: L.u0 < 0, uv: [[u(span), H], [u(0), H], [u(0), 0], [u(span), 0]] }); }
      }
    }
    M.colPrism(TOP, -3, BT, { topKind: 'roof' });
  }

  // ---- the low roofs: the wings' hipped roofs, the old chambers' pyramids with their small domes
  for (const s of [-1, 1]) {
    const u0 = 67.5, u1 = 109.9, z0 = -48.7, z1 = 26.8, y0 = EN + 0.05, y1 = 24.2, inset = (u1 - u0) / 2;
    const X = (u) => AX + s * u;
    const xa = X(u0), xb = X(u1), xm = X((u0 + u1) / 2);
    const lo = Math.min(xa, xb), hi = Math.max(xa, xb);
    // (a hipped roof with its ridge along z: four planes)
    M.quad(roof, [lo, y0, z1], [hi, y0, z1], [xm, y1, z1 - inset], [xm, y1, z1 - inset], {});
    M.quad(roof, [hi, y0, z0], [lo, y0, z0], [xm, y1, z0 + inset], [xm, y1, z0 + inset], {});
    M.quad(roof, [lo, y0, z0], [lo, y0, z1], [xm, y1, z1 - inset], [xm, y1, z0 + inset], {});
    M.quad(roof, [hi, y0, z1], [hi, y0, z0], [xm, y1, z0 + inset], [xm, y1, z1 - inset], {});
    // the old chambers (Statuary Hall, the Old Senate Chamber): low pyramids, the small domes on them
    const pu0 = 27.5, pu1 = 49.8, pz0 = -19.6, pz1 = 2.8, py1 = 24.4;
    const qa = X(pu0), qb = X(pu1), qlo = Math.min(qa, qb), qhi = Math.max(qa, qb), qxm = (qlo + qhi) / 2, qzm = (pz0 + pz1) / 2, r = 3.1;
    M.quad(roof, [qlo, y0, pz1], [qhi, y0, pz1], [qxm + r, py1, qzm + r], [qxm - r, py1, qzm + r], {});
    M.quad(roof, [qhi, y0, pz0], [qlo, y0, pz0], [qxm - r, py1, qzm - r], [qxm + r, py1, qzm - r], {});
    M.quad(roof, [qlo, y0, pz0], [qlo, y0, pz1], [qxm - r, py1, qzm + r], [qxm - r, py1, qzm - r], {});
    M.quad(roof, [qhi, y0, pz1], [qhi, y0, pz0], [qxm + r, py1, qzm - r], [qxm + r, py1, qzm + r], {});
    polyFill(M, roof, rect(qxm - r, qzm - r, qxm + r, qzm + r), py1);
    M.with(() => {
      M.translate(qxm, 0, qzm);
      lathe(M, white, [[2.9, py1 - 0.2], [2.9, py1 + 0.9], [3.2, py1 + 1.1]], { segs: M.seg(16, 8) });
      lathe(M, M.mat('lead', { color: hex('#9aa09e') }), [[3.2, py1 + 1.1], [2.6, py1 + 2.0], [1.4, 26.6], [0.0, 27.0]], { segs: M.seg(16, 8) });
    });
  }

  // ---- the east porticoes: the deck on the rusticated podium, the steps, the columns, the entablature, the pediment
  for (const P of PORTICOES) {
    const x0 = AX + P.u0, x1 = AX + P.u1, xm = (x0 + x1) / 2, zw = P.zw, zf = Math.min(...P.zc) - 1.0;
    const halfW = (x1 - x0) / 2 + 0.6;
    // the podium (ground floor) under the deck and its rusticated faces, the deck's paving
    box(M, gfM, x0 - 0.6, -3, zf, x1 + 0.6, GF, zw, { skip: { bottom: true, top: true, s: true } });
    polyFill(M, paving, rect(x0 - 0.6, zf, x1 + 0.6, zw), GF);
    M.colBox(x0 - 0.6, -3, zf, x1 + 0.6, GF, zw, { topKind: 'floor' });
    // the steps from the plaza (y 0) up to the deck, cheek blocks either side
    // (the flight climbs +z from its foot to the deck's front)
    if (near) stairs(M, white, xm, P.zs, P.sw, zf - P.zs, 0, GF, { sides: white });
    else {
      // (the flight as a slope in strips, the treads' and risers' average tone: a bright white plane popped against
      // the near tier's shaded steps, its AO split along the quad's diagonal)
      const ns = 4, Z = (k) => P.zs + ((zf - P.zs) * k) / ns, Y = (k) => (GF * k) / ns;
      for (let k = 0; k < ns; k++) M.quad(stepsM, [xm - P.sw / 2, Y(k), Z(k)], [xm + P.sw / 2, Y(k), Z(k)], [xm + P.sw / 2, Y(k + 1), Z(k + 1)], [xm - P.sw / 2, Y(k + 1), Z(k + 1)], { flip: true });
      for (const sgn of [-1, 1]) { const xs = xm + (sgn * P.sw) / 2; M.tri(white, { p: [xs, 0, P.zs] }, { p: [xs, 0, zf] }, { p: [xs, GF, zf] }, { flip: sgn > 0 }); }
      M.colQuad('stair', [xm - P.sw / 2, 0, P.zs], [xm - P.sw / 2, GF, zf], [xm + P.sw / 2, GF, zf], [xm + P.sw / 2, 0, P.zs]);
    }
    for (const sgn of [-1, 1]) {
      const xc = xm + sgn * (P.sw / 2 + 0.9);
      box(M, white, xc - 0.9, -3, P.zs + 2.5, xc + 0.9, 1.4, zf, { skip: { bottom: true } });
      M.colBox(xc - 0.9, -3, P.zs + 2.5, xc + 0.9, 1.4, zf, { topKind: 'floor' });
    }
    // the columns (a front row; the wings' deep porticoes a second)
    for (const zc of P.zc) for (let k = 0; k < 8; k++) { const x = x0 + 0.7 + ((x1 - x0 - 1.4) * k) / 7; if (zc !== Math.min(...P.zc) && k > 0 && k < 7 && !near) continue; column(x, zc, 0.6, GF, CAP); if (near) M.colBox(x - 0.62, GF, zc - 0.62, x + 0.62, CAP, zc + 0.62, { top: false }); }
    // the entablature over the columns back to the wall, the cornice, the soffits
    const zc0 = zf + 0.3;
    box(M, entM, x0 - 0.3, CAP, zc0, x1 + 0.3, EN - 0.9, zw, { skip: { s: true, bottom: true }, top: shade });
    polyFill(M, shade, rect(x0 - 0.3, zc0, x1 + 0.3, zw), CAP, { down: true });
    box(M, corn, x0 - 1.0, EN - 0.9, zc0 - 0.7, x1 + 1.0, EN, zw - 0.8, { skip: { s: true, bottom: true }, top: white });
    for (const r of [rect(x0 - 1.0, zc0 - 0.7, x1 + 1.0, zc0), rect(x0 - 1.0, zc0, x0 - 0.3, zw - 0.8), rect(x1 + 0.3, zc0, x1 + 1.0, zw - 0.8)]) polyFill(M, shade, r, EN - 0.9, { down: true });
    M.colBox(x0 - 1.0, CAP, zc0 - 0.7, x1 + 1.0, EN, zw, { topKind: 'roof' });
    // the pediment: the tympanum, the raking cornices (front, underside, the eave's fascia and soffit), the roof
    // back over the building's cornice, its gable wall there
    const pk = EN + Math.max(3.4, halfW * 0.3), tz = zc0 - 0.75, rk = 0.6, zr = zw + 1.0, xa = x0 - 1.0, xb = x1 + 1.0, zfr = zc0 - 0.8;
    M.tri(tymp, { p: [xa, EN, tz], uv: [0, 1] }, { p: [xb, EN, tz], uv: [1, 1] }, { p: [xm, pk, tz], uv: [0.5, 0] }, { flip: true });
    for (const s of [-1, 1]) {
      const xe = s < 0 ? xa - 0.3 : xb + 0.3, xc = s < 0 ? xa : xb;
      M.quad(white, [xe, EN - 0.1, zfr], [xm, pk + 0.1, zfr], [xm, pk + 0.1 + rk, zfr], [xe, EN - 0.1 + rk, zfr], { flip: s < 0 });
      M.quad(shade, [xe, EN - 0.1, zfr], [xm, pk + 0.1, zfr], [xm, pk + 0.1, zc0 + 0.2], [xe, EN - 0.1, zc0 + 0.2], { flip: s > 0 });
      M.quad(roof, [xe, EN - 0.1 + rk, zfr], [xm, pk + 0.1 + rk, zfr], [xm, pk + 0.1 + rk, zr], [xe, EN - 0.1 + rk, zr], { flip: s < 0 });
      M.quad(white, [xe, EN - 0.1, zr], [xe, EN - 0.1, zfr], [xe, EN - 0.1 + rk, zfr], [xe, EN - 0.1 + rk, zr], { flip: s < 0 });
      M.quad(shade, [xe, EN - 0.1, zfr], [xe, EN - 0.1, zr], [xc, EN - 0.1, zr], [xc, EN - 0.1, zfr], { flip: s < 0 });
    }
    M.quad(white, [xa - 0.3, EN, zr], [xb + 0.3, EN, zr], [xb + 0.3, EN - 0.1 + rk, zr], [xa - 0.3, EN - 0.1 + rk, zr]);
    M.tri(white, { p: [xa - 0.3, EN - 0.1 + rk, zr] }, { p: [xb + 0.3, EN - 0.1 + rk, zr] }, { p: [xm, pk + 0.1 + rk, zr] });
    M.colQuad('roof', [xa - 0.3, EN - 0.1 + rk, zfr], [xa - 0.3, EN - 0.1 + rk, zr], [xm, pk + 0.1 + rk, zr], [xm, pk + 0.1 + rk, zfr]);
    M.colQuad('roof', [xm, pk + 0.1 + rk, zfr], [xm, pk + 0.1 + rk, zr], [xb + 0.3, EN - 0.1 + rk, zr], [xb + 0.3, EN - 0.1 + rk, zfr]);
    M.solid(rect(x0 - 2, P.zs, x1 + 2, zw));
  }

  // ---- the dome
  M.with(() => {
    M.translate(DX, 0, DZ);
    const ns = far ? 12 : near ? 36 : 18;
    // the base drum (over the roof), its cornice, the stylobate's top round the peristyle
    lathe(M, white, [[20.6, EN], [20.6, 26.2]], { segs: ns });
    lathe(M, white, [[20.6, 26.2], [21.2, 26.4], [21.2, 27.0], [18.95, 27.0]], { segs: ns });
    // the drum's wall with its windows behind the columns, the columns, the entablature, the soffit, the balustrade
    lathe(M, drumM, [[15.9, 27.0], [15.9, 37.6]], { segs: ns, uvU: 2 * Math.PI * 15.9 });
    if (!far) for (let k = 0; k < (near ? 36 : 18); k++) M.with(() => {
      const a = (k * 360) / (near ? 36 : 18);
      M.rotateY(-a); // (columns between the window bays)
      M.translate(17.75, 0, 0);
      if (near) { box(M, white, -0.75, 27.0, -0.75, 0.75, 27.3, 0.75, { skip: { bottom: true } }); prism(M, flutes, 8, 0.52, 27.3, 35.9, { r1: 0.45, smooth: true, a0: 22.5 }); prism(M, capM, 8, 0.47, 35.9, 37.0, { r1: 0.62, smooth: true, a0: 22.5 }); box(M, white, -0.7, 37.0, -0.7, 0.7, 37.6, 0.7, { skip: { top: true } }); }
      else box(M, white, -0.5, 27.0, -0.5, 0.5, 37.6, 0.5, { skip: { bottom: true, top: true } });
    });
    lathe(M, entM, [[18.95, 37.6], [18.95, 38.7]], { segs: ns, uvU: 2 * Math.PI * 18.95 });
    lathe(M, shade, [[15.9, 37.6], [18.95, 37.6]], { segs: ns }); // (the soffit, facing down: profile inward-out)
    lathe(M, corn, [[19.4, 38.7], [19.4, 39.3]], { segs: ns, uvU: 2 * Math.PI * 19.4 });
    lathe(M, shade, [[18.95, 38.7], [19.4, 38.7]], { segs: ns });
    lathe(M, white, [[19.4, 39.3], [16.4, 39.3]], { segs: ns });
    if (!far) lathe(M, balus, [[19.1, 39.3], [19.1, 40.4]], { segs: ns, uvU: 2 * Math.PI * 19.1 });
    // the attic (windows between panels), its cornice, the bracketed ring, the dome's base
    lathe(M, atticM, [[16.4, 39.3], [16.4, 48.3]], { segs: ns, uvU: 2 * Math.PI * 16.4 });
    lathe(M, white, [[16.4, 48.3], [16.9, 48.5], [16.9, 49.4], [14.75, 49.4]], { segs: ns });
    lathe(M, brack, [[14.75, 49.4], [14.75, 51.8]], { segs: ns, uvU: 2 * Math.PI * 14.75 });
    lathe(M, white, [[14.75, 51.8], [15.0, 51.9], [13.4, 52.0]], { segs: ns });
    // the dome: a semi-ellipse from r 13.4 at 52 to r 5.35 at 65.3 (vertical at its foot), ribbed, three rows of windows
    const prof = [];
    for (let k = 0; k <= (far ? 4 : 8); k++) { const y = (13.3 * k) / (far ? 4 : 8); prof.push([13.4 * Math.sqrt(Math.max(0, 1 - (y / 14.72) ** 2)), 52.0 + y]); }
    lathe(M, domeM, prof, { segs: ns, uvU: 2 * Math.PI * 13.4 });
    // the lantern: its balustraded ring, the base, 12 columns round the glazed core, the entablature, the cupola
    lathe(M, white, [[5.35, 65.3], [5.35, 66.6], [5.6, 66.8], [5.6, 67.3], [3.75, 67.3]], { segs: M.seg(24, 8) });
    lathe(M, white, [[3.75, 67.3], [3.75, 70.2], [3.4, 70.2]], { segs: M.seg(16, 8) });
    lathe(M, glass, [[2.75, 70.2], [2.75, 74.8]], { segs: M.seg(12, 6) });
    if (!far) for (let k = 0; k < 12; k++) M.with(() => { M.rotateY(k * 30 + 15); M.translate(3.3, 0, 0); prism(M, white, near ? 6 : 4, 0.22, 70.2, 74.8, { r1: 0.19 }); });
    else lathe(M, white, [[3.3, 70.2], [3.3, 74.8]], { segs: 8 });
    lathe(M, white, [[2.75, 74.8], [3.75, 74.8], [3.75, 75.6], [3.95, 75.8], [3.95, 76.2], [3.4, 76.2]], { segs: M.seg(16, 8) });
    lathe(M, white, [[3.4, 76.2], [3.1, 77.4], [2.3, 78.6], [1.2, 79.4], [0.55, 79.7]], { segs: M.seg(16, 8) });
    // the globe, the pedestal, the Statue of Freedom (a robed figure with her shield and sword, the crested helmet)
    lathe(M, bronze, [[0.55, 79.7], [0.85, 80.0], [0.85, 80.5], [0.6, 80.8], [0.75, 81.0], [0.75, 81.7]], { segs: M.seg(10, 6) });
    if (!far) {
      loft(M, bronze, [{ c: [0, 81.7, 0], r: [0.95, 0.85] }, { c: [0, 82.6, 0], r: [0.82, 0.74] }, { c: [0, 83.8, 0], r: [0.62, 0.56] }, { c: [0, 85.1, 0], r: [0.6, 0.5] }, { c: [0, 85.6, 0], r: [0.42, 0.34] }, { c: [0, 85.85, 0], r: [0.17, 0.17] }, { c: [0, 86.2, 0], r: [0.24, 0.24] }, { c: [0, 86.65, 0], r: [0.22, 0.2] }], { segs: M.seg(10, 6), capTop: bronze });
      // (the helmet's crest of feathers, the eagle's head forward; the shield at her left, the sword at her right)
      loft(M, bronze, [{ c: [0, 86.7, -0.1], r: [0.08, 0.2] }, { c: [0, 87.1, 0.05], r: [0.1, 0.24] }, { c: [0, 87.6, 0.2], r: [0.04, 0.12] }], { segs: 6, capTop: bronze });
      M.with(() => { M.translate(0.62, 83.0, -0.1); prism(M, bronze, 8, 0.45, 0, 0.12, { top: bronze, bottom: bronze }); });
      box(M, bronze, -0.75, 82.0, -0.06, -0.64, 84.3, 0.06);
    } else prism(M, bronze, 4, 0.6, 81.7, 87.6, { r1: 0.25, top: bronze });
  });
  M.with(() => {
    M.translate(DX, 0, DZ);
    for (const [r, y0, y1] of [[20.6, EN, 27.0], [18.95, 27.0, 39.3], [16.4, 39.3, 49.4], [14.75, 49.4, 52.0], [13.2, 52.0, 57.5], [11.2, 57.5, 62.0], [7.6, 62.0, 65.3], [3.9, 65.3, 76.2], [2.0, 76.2, 81.7]]) {
      const ring = []; for (let k = 0; k < 12; k++) { const a = (-k * 30 * Math.PI) / 180; ring.push([r * Math.cos(a), r * Math.sin(a)]); }
      M.colPrism(ring, y0, y1, { topKind: 'roof' });
    }
  });

  // ---- the West Terrace: the platform round the West Front at the ground floor, its retaining wall and balustrade,
  // the central stairs down to the West Lawn
  {
    const TW = 64.7, TE = -40, TU = 121, SU = 14, SR = 7.9, SZ = TW + 17.8;
    // (the platform in rectangles round the outline: west band, the strips between the projections, the ends; cut on
    // one conforming grid: every rectangle's edges and 12 m lines, so no vertex sits on a neighbour's edge)
    const H = [
      [0, TU, 35, TW], [16.35, TU, 31.4, 35], [26.55, 72.5, 9.3, 31.4], [72.5, 105.3, 30.8, 31.4], [105.3, TU, 27.4, 31.4],
      [53.1, 66.9, -1.2, 9.3], [110.5, TU, 9.3, 27.4], [113.7, TU, -27.8, 9.3], [110.5, TU, TE, -27.8],
    ];
    const R = [];
    for (const [u0, u1, z0, z1] of H) for (const s of [-1, 1]) { const xa = AX + s * u0, xb = AX + s * u1; R.push([Math.min(xa, xb), z0, Math.max(xa, xb), z1]); }
    const uniq = (v) => [...new Set(v.map((x) => +x.toFixed(3)))].sort((a, b) => a - b);
    const XC = uniq([...R.flatMap((r) => [r[0], r[2]]), ...(far ? [] : Array.from({ length: 21 }, (_, k) => AX + (k - 10) * 12)), AX - SU - 0.6, AX + SU + 0.6]);
    const ZC = uniq([...R.flatMap((r) => [r[1], r[3]]), ...(far ? [] : Array.from({ length: 10 }, (_, k) => TE + k * 12))].filter((z) => z >= TE && z <= TW));
    const inR = (v, a, b) => v.filter((x) => x >= a - 1e-6 && x <= b + 1e-6);
    for (const r of R) {
      const xs = inR(XC, r[0], r[2]), zs = inR(ZC, r[1], r[3]);
      for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) polyFill(M, paving, rect(xs[i], zs[j], xs[i + 1], zs[j + 1]), 0.02);
      M.colFloor(rect(r[0], r[1], r[2], r[3]), 0.02);
    }
    // the retaining wall (to -12: the lawn falls away west), the parapet (a band 0.5 m wide on the wall, mitred at the
    // corners) and its balustrade, cut at the stairs; pieces on the platform's cuts
    const runs = [
      { d: [1, 0], pts: inR(ZC, TE, TW).map((z) => [AX - TU, z]), c0: null, c1: 'corner' },                      // south side (x min), +z
      { d: [0, -1], pts: inR(XC, AX - TU, AX - SU - 0.6).map((x) => [x, TW]), c0: 'corner', c1: null },          // west, +x
      { d: [0, -1], pts: inR(XC, AX + SU + 0.6, AX + TU).map((x) => [x, TW]), c0: null, c1: 'corner' },
      { d: [-1, 0], pts: inR(ZC, TE, TW).reverse().map((z) => [AX + TU, z]), c0: 'corner', c1: null },          // north side (x max), -z
    ];
    for (const { d, pts, c0, c1 } of runs) {
      for (let k = 0; k + 1 < pts.length; k++) {
        const A = pts[k], B = pts[k + 1], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        // (inner points: the band's mitre at a corner runs to the inner corner)
        const inner = (P, end) => (end === 'corner' ? [P[0] + (P[0] < AX ? 0.5 : -0.5), P[1] - 0.5] : [P[0] + d[0] * 0.5, P[1] + d[1] * 0.5]);
        const Ai = inner(A, k === 0 ? c0 : null), Bi = inner(B, k + 2 === pts.length ? c1 : null);
        M.quad(terr, [A[0], -12, A[1]], [B[0], -12, B[1]], [B[0], 0.5, B[1]], [A[0], 0.5, A[1]], { uv: [[0, 12.5], [L, 12.5], [L, 0], [0, 0]] });
        M.colQuad('wall', [A[0], -12, A[1]], [A[0], 0.5, A[1]], [B[0], 0.5, B[1]], [B[0], -12, B[1]]);
        M.quad(white, [A[0], 0.5, A[1]], [B[0], 0.5, B[1]], [Bi[0], 0.5, Bi[1]], [Ai[0], 0.5, Ai[1]]);
        M.quad(white, [Ai[0], 0.02, Ai[1]], [Bi[0], 0.02, Bi[1]], [Bi[0], 0.5, Bi[1]], [Ai[0], 0.5, Ai[1]], { flip: true });
        if (!far) M.quad(balus, [A[0], 0.5, A[1]], [B[0], 0.5, B[1]], [B[0], 1.45, B[1]], [A[0], 1.45, A[1]], { uv: [[0, 1.2], [L, 1.2], [L, 0.05], [0, 0.05]] });
      }
    }
    // (the parapet's ends at the east, facing the plaza; posts at the corners and the ends)
    for (const x of [AX - TU, AX + TU]) { const xi = x + (x < AX ? 0.5 : -0.5); M.quad(white, [Math.min(x, xi), 0.02, TE], [Math.max(x, xi), 0.02, TE], [Math.max(x, xi), 0.5, TE], [Math.min(x, xi), 0.5, TE], { flip: true }); }
    // (the band's ends at the stairs' gap, facing the stairs)
    for (const s of [-1, 1]) { const x = AX + s * (SU + 0.6); M.quad(white, [x, 0.02, TW - 0.5], [x, 0.02, TW], [x, 0.5, TW], [x, 0.5, TW - 0.5], { flip: s < 0 }); }
    if (!far) for (const [x, z] of [[AX - TU, TE], [AX + TU, TE], [AX - TU, TW], [AX + TU, TW]]) {
      const xx = x + (x < AX ? 0.25 : -0.25), zz = z === TW ? z - 0.25 : z + 0.25;
      box(M, white, xx - 0.35, 0.5, zz - 0.35, xx + 0.35, 1.6, zz + 0.35, { skip: { bottom: true } });
    }
    // the stairs: one broad flight down the middle (0 -> -7.9 over 17.8 m), the cheek walls, the landing at the foot
    M.with(() => { M.rotateY(180); if (near) stairs(M, terr, -AX, -SZ, 2 * SU, SZ - TW, -SR, SR, { sides: null }); else for (let k = 0; k < 4; k++) { const Z = (j) => -SZ + ((SZ - TW) * j) / 4, Y = (j) => -SR + (SR * j) / 4; M.quad(wstepsM, [-AX - SU, Y(k), Z(k)], [-AX + SU, Y(k), Z(k)], [-AX + SU, Y(k + 1), Z(k + 1)], [-AX - SU, Y(k + 1), Z(k + 1)], { flip: true }); } });
    if (!near) M.colQuad('stair', [AX - SU, -SR, SZ], [AX + SU, -SR, SZ], [AX + SU, 0, TW], [AX - SU, 0, TW]);
    for (const s of [-1, 1]) {
      const x = AX + s * (SU + 0.3);
      // (the cheek: a sloped parapet wall 0.6 m thick from the terrace down to the landing)
      for (const [xx, f] of [[x - 0.3, false], [x + 0.3, true]]) M.quad(terr, [xx, -12, TW], [xx, -12, SZ], [xx, -SR + 1.0, SZ], [xx, 1.0, TW], { flip: f, uv: [[0, 13], [SZ - TW, 13], [SZ - TW, 0], [0, 0]] });
      M.quad(white, [x - 0.3, 1.0, TW], [x + 0.3, 1.0, TW], [x + 0.3, -SR + 1.0, SZ], [x - 0.3, -SR + 1.0, SZ], { flip: true });
      M.quad(white, [x - 0.3, -12, SZ], [x + 0.3, -12, SZ], [x + 0.3, -SR + 1.0, SZ], [x - 0.3, -SR + 1.0, SZ], { flip: false });
      M.colQuad('wall', [x - 0.3, -12, TW], [x - 0.3, 1.0, TW], [x - 0.3, -SR + 1.0, SZ], [x - 0.3, -12, SZ]);
      M.colQuad('wall', [x + 0.3, -12, SZ], [x + 0.3, -SR + 1.0, SZ], [x + 0.3, 1.0, TW], [x + 0.3, -12, TW]);
    }
    polyFill(M, paving, rect(AX - SU, SZ, AX + SU, SZ + 5), -SR);
    M.colFloor(rect(AX - SU, SZ, AX + SU, SZ + 5), -SR);
    M.quad(terr, [AX + SU, -14, SZ + 5], [AX - SU, -14, SZ + 5], [AX - SU, -SR, SZ + 5], [AX + SU, -SR, SZ + 5], { flip: true });
    for (const s of [-1, 1]) { const x = AX + s * SU; M.quad(terr, [x, -14, SZ], [x, -14, SZ + 5], [x, -SR, SZ + 5], [x, -SR, SZ], { flip: s > 0 }); }
    M.solid(rect(AX - TU, TE, AX + TU, SZ + 5));
  }

  // ---- placement data: the ground under the building and the East Plaza is flattened to the ground floor's level;
  // the terrace stands over the falling west lawn (not flattened: its wall reaches down)
  M.footprint(rect(AX - 122, -80, AX + 122, 36));
  M.solid(TOP);
  M.proxy(TOP, BT);
  M.with(() => { M.translate(DX, 0, DZ); M.proxy(ngon(12, 19), 66, { roofed: false }); });
  M.spot('view', [AX, 1.7, 160]);
  M.spot('star', [DX, 39.5, DZ + 19]);

}
