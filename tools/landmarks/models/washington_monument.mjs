// Washington Monument, Washington D.C. (1848-1884, Robert Mills / Thomas Casey): a hollow obelisk of white marble on
// the National Mall, 16.80 m square at its base tapering to 10.48 m at the 152.4 m (500 ft) level, the pyramidion to
// 169.29 m. Marble courses about 0.6 m high; the change in the marble's shade at 45.7 m (150 ft: the construction pause
// of 1854-1877, a warmer, slightly darker stone above); two small observation windows per face just under the
// pyramidion and the red aircraft-warning lights near its tip. Round it the granite plaza of the 2005 landscape
// (r ~37 m, a ring walk at 31 m) with the ring of fifty US flags at its edge (OSM: 50 flagpoles at r 36.9 m, every
// 7.2 degrees from 3.4), and on the east face the glass-and-stone security screening pavilion (2020, OSM way
// 897141356) in front of the entrance. Base square: OSM way 766761337 (height 169.294 m).
import { box, prism, polyFill, rect, ngon } from '../lib/shapes.mjs';
import { annulus } from '../lib/facade.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../lib/tex.mjs';

export const SPEC = {
  id: 'washington_monument', name: 'Washington Monument', wikidata: 'Q178114',
  lat: 38.889475, lon: -77.035243, bearing: 0, heightM: 169.29,
  osm: ['way/766761337', 'way/897141356'], refRadius: 80,
  // the anchor is the OSM base square's centre: no fit (the plaza footprint is a different shape from the shaft)
  fit: { enabled: false },
  // (the far mesh is 60 triangles: it stays to the horizon -- two crossed impostor cards cannot show a square shaft)
  lodM: { near: 75, mid: 420, far: 20000 },
  budget: { near: 4400 }, // (the ring of fifty waving flags)
};
const LOW = hex('#efebe3'), UP = hex('#e8dfd1'), TIP = hex('#e2d9ca');
const B0 = 8.40, B1 = 5.24, Y1 = 152.4, TOPY = 169.29, YC = 45.7;
const PLAZA_R = 37.6, FLAG_R = 36.9, PY = 0.14; // (the plaza's top over the flattened ground)
const at = (y) => B0 + (B1 - B0) * (y / Y1);

export function build(M) {
  // ---- textures
  // the marble courses: 0.6 m courses, blocks 1.2-2 m long, joints faint (no mipmaps: strong joints shimmer)
  const courses = (c0, seed) => () => {
    const c = new Canvas(32, 64, c0), N = noise2(seed), r = rng(seed);
    // (8 px a metre across, 8 px a metre up: 32 x 64 = 4 x 8 m; courses of ~4.8 px = 0.6 m -> 13 courses in 8 m)
    const rows = 13, ch = 64 / rows;
    for (let row = 0; row < rows; row++) {
      const y0 = row * ch, n = 2 + Math.floor(r() * 2), off = r() * 32;
      const t0 = 0.975 + r() * 0.05;
      c.rect(0, y0, 32, ch, scale(c0, t0));
      for (let k = 0; k < n; k++) { const x = (off + (k * 32) / n) % 32; c.rect(x, y0, 0.6, ch, scale(c0, t0 * 0.95)); }
      c.rect(0, y0 + ch - 0.55, 32, 0.55, scale(c0, 0.94));
    }
    c.map((x, y, k) => scale(k, 0.97 + 0.06 * N(x / 7, y / 11)));
    c.fmt = 'ci8'; return c;
  };
  M.tex('lower', courses(LOW, 3)); M.tex('upper', courses(UP, 5));
  // the US flag (13 stripes, the canton with rows of stars)
  M.tex('flag', () => {
    const c = new Canvas(32, 32, hex('#f4f2ec'));
    for (let k = 0; k < 13; k += 2) c.rect(0, (k * 32) / 13, 32, 32 / 13, hex('#b0233a'));
    c.rect(0, 0, 13, (7 * 32) / 13, hex('#2f3268'));
    for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) c.rect(1 + i * 2.5 + (j % 2) * 1.2, 1.2 + j * 4, 0.9, 0.9, hex('#e8e8f0'));
    c.fmt = 'ci4'; return c;
  });
  // the plaza: light granite pavers in rows, darker bands
  M.tex('paving', () => {
    const c = new Canvas(32, 32, hex('#cfc8ba'));
    c.ashlar(8, 16, 0.9, { seed: 11, vary: 0.04 }).grain(0.04, 2, 4);
    c.fmt = 'ci8'; return c;
  });
  const near = M.near;
  // (the plain tiers take the textures' mean: the courses darken the stone by ~3 %)
  const lower = near ? M.mat('lower', { tex: 'lower', texM: [4, 8], lum: 1.22 }) : M.mat('low_plain', { color: scale(LOW, 0.97), lum: 1.22 });
  const upper = near ? M.mat('upper', { tex: 'upper', texM: [4, 8], lum: 1.22 }) : M.mat('up_plain', { color: scale(UP, 0.97), lum: 1.22 });
  const cap = M.mat('cap', { color: TIP, lum: 1.22 });
  const win = M.mat('window', { color: hex('#25272b') });
  const red = M.mat('beacon', { color: hex('#ff3a2a'), emissive: true });
  const flag = M.mat('flag', { tex: 'flag', texM: [2.4, 1.5], cms: 2, cmt: 2, cull: false, layer: 'opaque' });
  const pole = M.mat('pole', { color: hex('#e2e2dc') });
  const paving = M.mat('paving', { tex: 'paving', texM: [4, 4] });
  const granite = M.mat('granite', { color: hex('#bfb6a6') });
  const kerb = M.mat('kerb', { color: hex('#a8a093') });
  const glass = M.mat('glass', { color: hex('#41505a') });
  const stone = M.mat('stone', { color: hex('#e6e0d4'), lum: 1.1 });
  const dark = M.mat('doorway', { color: hex('#3a3632') });

  // ---- the shaft: four tapered faces, the colour change at 45.7 m, subdivided every ~15 m (vertex light / AO / fog)
  // (a cut just over the plaza: the base's vertices 2.5 m under the ground baked the shaft's foot dark 11 m up)
  const cuts = [0, PY + 0.25];
  const stepsLow = near ? 4 : 2, stepsUp = near ? 8 : 4;
  for (let k = 1; k <= stepsLow; k++) cuts.push((YC * k) / stepsLow);
  for (let k = 1; k <= stepsUp; k++) cuts.push(YC + ((Y1 - YC) * k) / stepsUp);
  const ybase = -2.5; // (into the ground: the plaza may sit a little above or below the median ground)
  for (let s = 0; s < cuts.length - 1; s++) {
    const ya = s === 0 ? ybase : cuts[s], yb = cuts[s + 1], mat = yb <= YC + 0.01 ? lower : upper;
    const a = at(ya), b = at(yb);
    for (let k = 0; k < 4; k++) M.with(() => {
      M.rotateY(k * 90);
      // (u along the face from its left edge at the base line, v down from the top: courses stay level)
      // (two columns a face: symmetric diagonals, no chevron in the vertex light)
      for (const [s0, s1] of [[-1, 0], [0, 1]]) M.quad(mat, [s0 * a, ya, a], [s1 * a, ya, a], [s1 * b, yb, b], [s0 * b, yb, b], { uv: [[B0 + s0 * a, Y1 - ya], [B0 + s1 * a, Y1 - ya], [B0 + s1 * b, Y1 - yb], [B0 + s0 * b, Y1 - yb]] });
    });
  }
  // ---- the pyramidion (16.9 m): four faces to the apex, a short aluminium tip
  for (let k = 0; k < 4; k++) M.with(() => {
    M.rotateY(k * 90);
    const ym = Y1 + 8.2, bm = B1 * (1 - 8.2 / (TOPY - Y1));
    if (near) {
      M.quad(upper, [-B1, Y1, B1], [B1, Y1, B1], [bm, ym, bm], [-bm, ym, bm], { uv: [[B0 - B1, 16], [B0 + B1, 16], [B0 + bm, 8], [B0 - bm, 8]] });
      M.tri(cap, { p: [-bm, ym, bm] }, { p: [bm, ym, bm] }, { p: [0, TOPY - 0.25, 0] });
    } else M.tri(cap, { p: [-B1, Y1, B1] }, { p: [B1, Y1, B1] }, { p: [0, TOPY - 0.25, 0] });
  });
  if (!M.far) prism(M, M.mat('tip', { color: hex('#9aa0a4') }), 4, 0.18, TOPY - 0.3, TOPY, { r1: 0, a0: 45 });
  // ---- the observation windows (two a face, just under the pyramidion) and the red warning lights near the tip
  if (!M.far) for (let k = 0; k < 4; k++) M.with(() => {
    M.rotateY(k * 90);
    for (const x of [-1.35, 1.35]) {
      // (0.12 m proud: a 3 cm decal z-fights the shaft from the ground 150 m below)
      const y0 = 148.6, y1 = 150.0, z = at(y0) + 0.12;
      M.quad(win, [x - 0.32, y0, at(y0) + 0.12], [x + 0.32, y0, at(y0) + 0.12], [x + 0.32, y1, at(y1) + 0.12], [x - 0.32, y1, at(y1) + 0.12]);
      void z;
    }
    // (beacons: two per face at ~163 m, on the pyramidion's slope)
    const yb = 162.6, bb = B1 * (1 - (yb - Y1) / (TOPY - Y1)), slope = B1 / (TOPY - Y1);
    for (const x of [-0.55, 0.55]) M.quad(red, [x - 0.22, yb, bb + 0.12], [x + 0.22, yb, bb + 0.12], [x + 0.22, yb + 0.44, bb + 0.12 - 0.44 * slope], [x - 0.22, yb + 0.44, bb + 0.12 - 0.44 * slope]);
  });
  // the entrance on the east face (behind the screening pavilion): a dark doorway with a stone lintel
  if (!M.far) M.with(() => {
    M.rotateY(-90); // (+z -> +x: the east face)
    const z = at(0) + 0.04;
    M.quad(dark, [-1.3, 0, z], [1.3, 0, z], [1.3, 3.4, z - 0.07], [-1.3, 3.4, z - 0.07]);
    if (near) M.quad(stone, [-1.8, 3.4, z + 0.1], [1.8, 3.4, z + 0.1], [1.8, 4.1, z + 0.08], [-1.8, 4.1, z + 0.08]);
  });

  // ---- the plaza (near / mid: the far ground's photo shows it beyond)
  if (!M.far) {
    const nR = M.seg(48, 24);
    // the apron round the shaft, the paving, the ring walk (r 30.3-31.6), the outer kerb
    // (the paving from the shaft's square out to the ring walk as quads from the square to the circle, angle by
    // angle: a ring-with-hole fill makes 35 m slivers whose quantised vertices overlap and crack)
    for (let k = 0; k < nR; k++) {
      const P = (j, sq) => { const a = (2 * Math.PI * j) / nR, c = Math.cos(a), sn = Math.sin(a); if (!sq) return [30.3 * c, PY, 30.3 * sn]; const m = (B0 + 0.05) / Math.max(Math.abs(c), Math.abs(sn)); return [m * c, PY, m * sn]; };
      M.quad(paving, P(k + 1, false), P(k, false), P(k, true), P(k + 1, true), { uv: [P(k + 1, false), P(k, false), P(k, true), P(k + 1, true)].map((p) => [p[0], p[2]]) });
    }
    annulus(M, granite, 30.3, 31.7, PY, nR);
    annulus(M, paving, 31.7, PLAZA_R - 0.4, PY, nR);
    annulus(M, kerb, PLAZA_R - 0.4, PLAZA_R, PY + 0.12, nR);
    // the kerb's outer face down into the grass, the inner step
    const out = ngon(nR, PLAZA_R).reverse();
    for (let k = 0; k < nR; k++) {
      const a = out[k], b = out[(k + 1) % nR];
      M.quad(kerb, [b[0], -0.6, b[1]], [a[0], -0.6, a[1]], [a[0], PY + 0.12, a[1]], [b[0], PY + 0.12, b[1]]);
    }
    if (near) {
      const inn = ngon(nR, PLAZA_R - 0.4);
      for (let k = 0; k < nR; k++) {
        const a = inn[k], b = inn[(k + 1) % nR];
        M.quad(kerb, [b[0], PY, b[1]], [a[0], PY, a[1]], [a[0], PY + 0.12, a[1]], [b[0], PY + 0.12, b[1]]);
      }
    }
    M.colFloor(ngon(24, PLAZA_R), PY, 'floor');
  }

  // ---- the fifty flags (all flying east-north-east in one breeze); near: waving cloth, mid: one bent quad
  const wind = 70; // (degrees clockwise from north the flags fly towards)
  if (!M.far) for (let k = 0; k < 50; k++) {
    const a = ((3.4 + 7.2 * k) * Math.PI) / 180, x = FLAG_R * Math.cos(a), z = FLAG_R * Math.sin(a);
    M.with(() => {
      M.translate(x, 0, z);
      prism(M, pole, near ? 6 : 3, 0.075, PY, 9.6, { r1: 0.045 });
      if (near) prism(M, M.mat('finial', { color: hex('#c9a646') }), 4, 0.11, 9.6, 9.85, { r1: 0.02 });
      M.rotateY(wind - 90); // (+x now points down-wind)
      const W = 2.4, H = 1.5, top = 9.5, segs = near ? 4 : 2;
      for (let s = 0; s < segs; s++) {
        const u0 = s / segs, u1 = (s + 1) / segs;
        const wv = (u) => 0.22 * Math.sin(u * Math.PI * 2.2 + k * 0.7) * u;
        const droop = (u) => -0.18 * u * u;
        M.quad(flag, [W * u0, top - H + droop(u0), wv(u0)], [W * u1, top - H + droop(u1), wv(u1)], [W * u1, top + droop(u1), wv(u1)], [W * u0, top + droop(u0), wv(u0)],
          { uv: [[2.4 * u0, 1.5], [2.4 * u1, 1.5], [2.4 * u1, 0], [2.4 * u0, 0]] });
      }
    });
  }

  // ---- the security screening pavilion on the east face (x 8.5 .. 19.2, z -4.6 .. 4.5): glass walls between stone
  // piers under a thin flat roof slab
  if (!M.far) {
    const x0 = B0 - 0.1, x1 = 19.2, z0 = -4.6, z1 = 4.5, h = 3.6;
    box(M, glass, x0, PY, z0, x1 - 0.05, h - 0.4, z1, { skip: { bottom: true, top: true, w: true } });
    box(M, stone, x0, h - 0.4, z0 - 0.2, x1 + 0.2, h, z1 + 0.2, { skip: { w: true } });
    if (near) for (const x of [x0 + 0.4, (x0 + x1) / 2, x1 - 0.3]) for (const z of [z0, z1]) box(M, stone, x - 0.3, PY, z - 0.25, x + 0.3, h - 0.4, z + 0.25, { skip: { bottom: true, top: true } });
    if (near) box(M, stone, x1 - 0.1, PY, -1.4, x1 + 0.05, h - 0.4, 1.4, { skip: { bottom: true, top: true, w: true } });
    M.colBox(x0, -1, z0, x1, h, z1, { topKind: 'roof' });
  } else box(M, glass, B0, 0, -4.6, 19.2, 3.6, 4.5, { skip: { bottom: true, w: true } });

  M.colPrism(rect(-B0, -B0, B0, B0), -3, Y1, { topKind: 'roof' });
  // (the ground under the whole plaza is flattened to the base's level; the fit is off)
  M.footprint(ngon(32, PLAZA_R + 0.3));
  M.solid(ngon(32, PLAZA_R));
  M.proxy(rect(-B0, -B0, B0, B0), TOPY);
  M.spot('view', [0, 1.7, 70]);
  void mix;
}
