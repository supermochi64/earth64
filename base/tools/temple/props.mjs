// The temple's movable / breakable things (objects): the altar, ... Origins on the floor, metres.
import { Room } from './kit.mjs';
import { Canvas, hex, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe, beam } from '../../../tools/landmarks/lib/shapes.mjs';

const GOLD = hex('#e0b04a'), WOOD = hex('#4e2a14');

// the altar: dark oak with gold trim, a blue cloth, the open book, the square and compasses. 1.7 m square (it covers
// the 1.5 m hole), 1.0 m high. Pushable: its own collision (a box).
export function buildAltar() {
  const R = new Room('altar', { neutral: true, ambTop: [0.62, 0.58, 0.62], ambBottom: [0.34, 0.28, 0.24] });
  R.tex('abook', () => {
    const c = new Canvas(32, 16, hex('#efe5c8'));
    c.rect(15, 0, 2, 16, hex('#a89870'));
    for (let y = 3; y < 14; y += 2) { c.rect(3, y, 10, 0.7, hex('#4a3a2a')); c.rect(19, y, 10, 0.7, hex('#4a3a2a')); }
    c.fmt = 'ci8'; return c;
  });
  const wood = R.mat('awood', { color: WOOD });
  const woodL = R.mat('awoodL', { color: hex('#6e3e1e') });
  const gold = R.mat('agold', { color: GOLD, lum: 1.25 });
  const cloth = R.mat('acloth', { color: hex('#1f3488') });
  const book = R.mat('abook', { tex: 'abook', texM: [1, 1], cms: 2, cmt: 2 });
  const s = 0.85, h = 1.0;
  box(R, wood, -s, 0, -s, s, h - 0.08, s, { skip: { bottom: true } });
  // raised panels and gold edging on the four sides
  for (let k = 0; k < 4; k++) R.with(() => {
    R.rotateY(k * 90);
    box(R, woodL, -s + 0.15, 0.18, s, s - 0.15, h - 0.25, s + 0.03, { skip: { bottom: true, n: true } });
    box(R, gold, -s - 0.02, 0, s - 0.02, s + 0.02, 0.1, s + 0.02, { skip: { bottom: true, n: true } });
    box(R, gold, -s - 0.02, h - 0.14, s - 0.02, s + 0.02, h - 0.08, s + 0.02, { skip: { n: true } });
  });
  // the cloth on top, hanging over the edges a little
  box(R, cloth, -s - 0.04, h - 0.08, -s - 0.04, s + 0.04, h, s + 0.04, { skip: { bottom: true } });
  // the book on a small lectern cushion, the square and compasses on it
  R.with(() => {
    R.translate(0, h, 0);
    box(R, cloth, -0.42, 0, -0.32, 0.42, 0.06, 0.32, { skip: { bottom: true } });
    R.quad(book, [-0.38, 0.09, 0.27], [0.38, 0.09, 0.27], [0.38, 0.12, -0.27], [-0.38, 0.12, -0.27], { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] });
    box(R, hex('#5a1414') && R.mat('acover', { color: hex('#5a1414') }), -0.4, 0.06, -0.29, 0.4, 0.09, 0.29, { skip: { bottom: true, top: true } });
    // the square (an L) and the compasses (an inverted V), gold, flat on the pages
    const y = 0.135;
    const bar = (x0, z0, x1, z1, w) => { const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz), nx = (-dz / L) * w, nz = (dx / L) * w; R.quad(gold, [x0 - nx, y, z0 - nz], [x1 - nx, y, z1 - nz], [x1 + nx, y, z1 + nz], [x0 + nx, y, z0 + nz], { flip: true }); };
    bar(-0.2, 0.12, 0.0, -0.1, 0.018); bar(0.0, -0.1, 0.2, 0.12, 0.018);      // the square: point away
    bar(-0.16, -0.14, 0.0, 0.16, 0.014); bar(0.0, 0.16, 0.16, -0.14, 0.014);   // the compasses: point toward
    R.with(() => { R.translate(0, y, 0.16); prism(R, gold, 6, 0.03, 0, 0.02, { top: gold }); });
  });
  R.colBox(-s, 0, -s, s, h, s, { topKind: 'floor' });
  return R;
}

// ---------------------------------------------------------------------------------------- the party's props
// the broken dance floor (MODEL_T_PANEL, after the duel: e64t_party.c swaps it in for the whole panel). The middle
// cell has burst: its tile is split into shards round an impact point, sunk into a crater and tilted, with gaps
// between them; under them a light from below (a glowing plane at -0.32 m: the cracks glow, `dyn: glow`, pulsing)
// and pale shafts of it rising out of the gaps (vertex alpha fading up). Dark fissures run on across the dance floor
// (decal ribbons: a dark rim, the glow in their seam), a few floor chips pried up at their roots, debris about. The
// hint: ground-pound here. Its collision is still the cell's flat top (the floor has a hole under
// it); the object's origin is the cell's middle on the floor.
export function buildPanel() {
  const R = new Room('panel', { neutral: true, ambTop: [0.8, 0.8, 0.8], ambBottom: [0.4, 0.4, 0.4] });
  R.tex('crack', () => {
    // (the dance floor's own tile: dark violet squares, glowing seams)
    const c = new Canvas(32, 32, hex('#2a1048'));
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const n = Math.sin(x * 1.7 + y * 0.9) * Math.sin(y * 1.3 - x * 0.4);
      c.set(x, y, hex('#2a1048').map((v) => Math.min(255, Math.round(v * (0.92 + 0.12 * n)))));
    }
    for (const k of [0, 16]) { c.rect(k, 0, 1, 32, hex('#8a50e0')); c.rect(0, k, 32, 1, hex('#8a50e0')); }
    c.fmt = 'ci8'; return c;
  });
  const top = R.mat('ptop', { tex: 'crack', texM: [1.6, 1.6], emit: 0.85, dyn: 'panel', dynInit: [217, 184, 217, 255] });
  const edgeM = R.mat('pedge', { color: hex('#7a4aa8'), lum: 1.25 });      // the broken tile's raw edge
  const under = R.mat('punder', { color: hex('#1a0820') });
  const glow = R.mat('pglow', { color: [255, 255, 255], emit: 1.0, dyn: 'glow', dynInit: [200, 255, 230, 255], ao: false });
  const fiss = R.mat('pfiss', { color: [255, 255, 255], emit: 1.0, dyn: 'glow', layer: 'decal', ao: false });
  const shaft = R.mat('pshaft', { color: [255, 255, 255], emit: 1.0, dyn: 'glow', layer: 'xlu', cull: false, ao: false });
  const spill = R.mat('pspill', { color: [255, 255, 255], emit: 1.0, dyn: 'glow', layer: 'xlu', ao: false });
  const chip = R.mat('pchip', { color: hex('#3a1a5a'), lum: 1.2 });
  const GLOW = [200, 255, 228], DARK = [10, 4, 16];
  const r = rng(23);
  const C0 = [0.07, -0.05], H = 0.8;                         // the impact point, the cell's half size
  // the cracks out of the impact: angles, each a polyline from the crater's rim (R1) to the cell's edge, a kink in it
  const ANG = [8, 63, 117, 166, 208, 259, 311].map((d) => (d * Math.PI) / 180), R1 = 0.3;
  const toEdge = (a) => { const dx = Math.cos(a), dz = Math.sin(a); const t = Math.min((dx > 0 ? H - C0[0] : -H - C0[0]) / dx || 9, (dz > 0 ? H - C0[1] : -H - C0[1]) / dz || 9); return [C0[0] + dx * t, C0[1] + dz * t]; };
  const cracks = ANG.map((a) => {
    const p0 = [C0[0] + Math.cos(a) * R1, C0[1] + Math.sin(a) * R1], p2 = toEdge(a);
    const j = (r() - 0.5) * 0.14, mid = [(p0[0] + p2[0]) / 2 - Math.sin(a) * j, (p0[1] + p2[1]) / 2 + Math.cos(a) * j];
    return { a, pts: [p0, mid, p2] };
  });
  // the cell's outline between two angles (its corners in order), counter-clockwise in (x, z) angle
  const corners = [[H, H], [-H, H], [-H, -H], [H, -H]].map((q) => ({ q, a: Math.atan2(q[1] - C0[1], q[0] - C0[0]) }));
  const between = (a0, a1) => {
    const norm = (x) => { while (x < a0) x += 2 * Math.PI; return x; };
    const e = norm(a1);
    return corners.map((c) => ({ ...c, n: norm(c.a) })).filter((c) => c.n > a0 && c.n < e).sort((u, v) => u.n - v.n).map((c) => c.q);
  };
  // a shard: polygon (x, z), shrunk toward its middle by the gap, its height per point (h(x, z)), a slab 0.05 thick
  const shard = (poly, hgt, gap = 0.022) => {
    const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    const P = poly.map(([x, z]) => { const dx = cx - x, dz = cz - z, l = Math.hypot(dx, dz) || 1; return [x + (dx / l) * gap, z + (dz / l) * gap]; });
    const Y = P.map(([x, z]) => hgt(x, z)), cy = hgt(cx, cz);
    const V = (k) => ({ p: [P[k][0], Y[k], P[k][1]], uv: [P[k][0] + 0.8, P[k][1] + 0.8] });
    for (let k = 0; k < P.length; k++) {
      const k2 = (k + 1) % P.length;
      R.tri(top, { p: [cx, cy, cz], uv: [cx + 0.8, cz + 0.8], n: [0, 1, 0] }, { ...V(k2), n: [0, 1, 0] }, { ...V(k), n: [0, 1, 0] });
      // (the raw edge down to its underside, facing out)
      const ex = P[k2][0] - P[k][0], ez = P[k2][1] - P[k][1], nx = ez, nz = -ex, l = Math.hypot(nx, nz) || 1;
      const out = (P[k][0] - cx) * nx + (P[k][1] - cz) * nz > 0 ? 1 : -1;
      const n = [(out * nx) / l, 0, (out * nz) / l];
      const A = [P[k][0], Y[k], P[k][1]], B = [P[k2][0], Y[k2], P[k2][1]];
      const q = [A, B, [B[0], B[1] - 0.05, B[2]], [A[0], A[1] - 0.05, A[2]]];
      if (out > 0) R.quad(edgeM, q[1], q[0], q[3], q[2], { n }); else R.quad(edgeM, q[0], q[1], q[2], q[3], { n });
    }
  };
  // the outer shards: between two cracks, from the crater's rim to the cell's edge; sunk toward the impact
  cracks.forEach((c, i) => {
    const d = cracks[(i + 1) % cracks.length];
    const rim = [], n = 3;
    for (let k = n; k >= 0; k--) { const a = c.a + (((d.a - c.a + 2 * Math.PI) % (2 * Math.PI)) * k) / n; rim.push([C0[0] + Math.cos(a) * R1 * (0.92 + 0.16 * r()), C0[1] + Math.sin(a) * R1 * (0.92 + 0.16 * r())]); }
    rim[0] = d.pts[0]; rim[n] = c.pts[0];
    const poly = [...rim.reverse(), c.pts[1], c.pts[2], ...between(c.a, d.a), d.pts[2], d.pts[1]];
    const drop = 0.06 + r() * 0.07, tilt = (r() - 0.5) * 0.06;
    shard(poly.reverse(), (x, z) => {
      const rr = Math.hypot(x - C0[0], z - C0[1]), s = Math.max(0, Math.min(1, (1.15 - rr) / (1.15 - R1)));
      return -drop * s * s + tilt * s * ((x - C0[0]) * Math.sin(c.a) - (z - C0[1]) * Math.cos(c.a));
    });
  });
  // the crater: small shards round the hole the blow punched, sunk deep, each tilted its own way
  cracks.forEach((c, i) => {
    const d = cracks[(i + 1) % cracks.length];
    const a0 = c.a, a1 = c.a + ((d.a - c.a + 2 * Math.PI) % (2 * Math.PI)), am = (a0 + a1) / 2, ri = 0.09 + r() * 0.04;
    const P = (a, rr) => [C0[0] + Math.cos(a) * rr, C0[1] + Math.sin(a) * rr];
    const poly = [P(a1, ri), P(am, ri * 1.1), P(a0, ri), c.pts[0], P(am, R1 * 1.02), d.pts[0]];
    const y0 = -0.13 - r() * 0.06, k = 0.25 + r() * 0.2;
    shard(poly, (x, z) => y0 + k * (Math.hypot(x - C0[0], z - C0[1]) - 0.2) * 0.5, 0.018);
  });
  // under them: the light from below (seen through the gaps and the hole), on a dark box round the cell
  R.quad(glow, [-H, -0.32, H], [H, -0.32, H], [H, -0.32, -H], [-H, -0.32, -H], { c: [GLOW, GLOW, GLOW, GLOW] });
  for (const [a, b] of [[[-H, -H], [H, -H]], [[H, -H], [H, H]], [[H, H], [-H, H]], [[-H, H], [-H, -H]]]) {
    // (the cell's inner walls down to the glow, dark, facing in)
    const n = [-(a[0] + b[0]) / (2 * H), 0, -(a[1] + b[1]) / (2 * H)];
    R.quad(under, [b[0] * 0.999, 0, b[1] * 0.999], [a[0] * 0.999, 0, a[1] * 0.999], [a[0] * 0.999, -0.32, a[1] * 0.999], [b[0] * 0.999, -0.32, b[1] * 0.999], { n });
  }
  // the light rising out of the cracks and the hole: crossed pale planes, bright at the floor, gone high up
  const ray = (x, z, a, w, h, al = 190) => {
    const dx = Math.cos(a) * w, dz = Math.sin(a) * w, lo = [...GLOW, al], hi = [...GLOW, 0];
    R.quad(shaft, [x - dx, -0.2, z - dz], [x + dx, -0.2, z + dz], [x + dx, h, z + dz], [x - dx, h, z - dz], { c: [lo, lo, hi, hi] });
  };
  for (let k = 0; k < 3; k++) ray(C0[0], C0[1], 0.3 + (k * Math.PI) / 3, 0.3, 2.6, 200);
  for (const k of [0, 1, 2, 3, 4, 5, 6]) { const m = cracks[k].pts[1]; ray(m[0], m[1], cracks[k].a, 0.24, 1.3, 170); }
  // the light spilling out over the floor round the hole: a pale disc, bright in the middle, gone at 2.6 m
  {
    const N = 14, RD = 2.6, mid = [...GLOW, 120], rim = [...GLOW, 0];
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * 2 * Math.PI, a1 = ((k + 1) / N) * 2 * Math.PI;
      R.tri(spill, { p: [C0[0], 0.004, C0[1]], c: mid, n: [0, 1, 0] }, { p: [C0[0] + Math.cos(a1) * RD, 0.004, C0[1] + Math.sin(a1) * RD], c: rim, n: [0, 1, 0] },
        { p: [C0[0] + Math.cos(a0) * RD, 0.004, C0[1] + Math.sin(a0) * RD], c: rim, n: [0, 1, 0] });
    }
  }
  // the fissures on across the dance floor: from where the cracks leave the cell, jagged, narrowing; a fork or two
  const ribbon = (pts, w0, w1, wall = 0) => {
    const n = pts.length;
    const S = pts.map((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)], tx = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(tx, tz) || 1;
      const w = w0 + (w1 - w0) * (k / (n - 1));
      return { p, s: [-tz / l * w / 2, tx / l * w / 2] };
    });
    const at = (k, side, y = 0) => [S[k].p[0] + S[k].s[0] * side, y, S[k].p[1] + S[k].s[1] * side];
    for (let k = 0; k + 1 < n; k++) {
      const dk = DARK, end = k + 1 === n - 1, g1 = end ? DARK : GLOW, g0 = GLOW;
      // (three strips across: a dark rim, the glowing seam (flat), a dark rim)
      // (wound to face up: the order along the crack, then back across)
      const up = (a, b, c, d, ca, cb, cc, cd) => R.quad(fiss, d, c, b, a, { c: [cd, cc, cb, ca], n: [0, 1, 0] });
      up(at(k, -1), at(k + 1, -1), at(k + 1, -0.35), at(k, -0.35), dk, dk, g1, g0);
      up(at(k, -0.35), at(k + 1, -0.35), at(k + 1, 0.35), at(k, 0.35), g0, g1, g1, g0);
      up(at(k, 0.35), at(k + 1, 0.35), at(k + 1, 1), at(k, 1), g0, g1, dk, dk);
      // (near the hole the light stands up out of the seam: a pale curtain, fading up and along)
      if (k < wall) {
        const f0 = 1 - k / wall, f1 = 1 - (k + 1) / wall, h0 = 0.55 * f0 + 0.05, h1 = 0.55 * f1 + 0.05;
        const A = at(k, 0), B = at(k + 1, 0);
        R.quad(shaft, [A[0], 0, A[2]], [B[0], 0, B[2]], [B[0], h1, B[2]], [A[0], h0, A[2]],
          { c: [[...GLOW, Math.round(150 * f0)], [...GLOW, Math.round(150 * f1)], [...GLOW, 0], [...GLOW, 0]] });
      }
    }
  };
  const walk = (p, a, len, steps) => {
    const pts = [p];
    let q = p, ang = a;
    for (let k = 0; k < steps; k++) {
      ang += (r() - 0.5) * 0.7;
      const l = len / steps * (0.75 + r() * 0.5);
      q = [q[0] + Math.cos(ang) * l, q[1] + Math.sin(ang) * l];
      pts.push(q);
    }
    return pts;
  };
  const LEN = [4.2, 2.6, 5.0, 3.2, 4.4, 2.4, 3.8];
  cracks.forEach((c, i) => {
    const p0 = c.pts[2], pts = walk(p0, c.a, LEN[i], Math.round(LEN[i] / 0.38));
    ribbon(pts, 0.3, 0.03, 4);
    const f = Math.floor(pts.length * (0.3 + r() * 0.25));
    if (LEN[i] > 3) ribbon(walk(pts[f], c.a + (i % 2 ? 0.7 : -0.7), LEN[i] * 0.45, 5), 0.14, 0.02);
    // a floor chip pried up at its root: a tilted slab beside the crack, its raw edge showing
    if (i % 2 === 0) {
      const s = [-Math.sin(c.a), Math.cos(c.a)], m = [p0[0] + Math.cos(c.a) * 0.32 + s[0] * 0.1, p0[1] + Math.sin(c.a) * 0.32 + s[1] * 0.1];
      const L = 0.2, W = 0.13, u = [Math.cos(c.a), Math.sin(c.a)];
      const P = [[-L, -W], [L, -W], [L, W], [-L, W]].map(([a, b]) => [m[0] + u[0] * a + s[0] * b, m[1] + u[1] * a + s[1] * b]);
      shard(P, (x, z) => 0.012 + 0.09 * Math.max(0, ((x - m[0]) * s[0] + (z - m[1]) * s[1]) / W), 0.0);
    }
  });
  // debris: chips of tile scattered round the hole
  for (let k = 0; k < 14; k++) {
    const a = r() * Math.PI * 2, rr = 0.9 + r() * 1.6, x = C0[0] + Math.cos(a) * rr, z = C0[1] + Math.sin(a) * rr, sz = 0.03 + r() * 0.04;
    R.with(() => { R.translate(x, 0, z); R.rotateY(r() * 360); prism(R, k % 3 ? chip : edgeM, 3, sz, 0, sz * 0.7, { r1: sz * 0.4, top: chip }); });
  }
  R.colBox(-0.8, -0.12, -0.8, 0.8, 0.0, 0.8, { topKind: 'floor' });
  return R;
}

// the mirror ball: faceted, bright (each facet its own shade), on a rod; it spins (bhvE64tSpin)
export function buildBall() {
  const R = new Room('ball', { neutral: true });
  const shades = ['#f4f4ff', '#9aa0c8', '#ffffff', '#c8b0ff', '#7a80a8', '#e0f0ff'].map((h, i) => R.mat(`mb${i}`, { color: hex(h), emit: 1.0 }));
  const rod = R.mat('rod', { color: hex('#3a3a40') });
  const n = 12, rings = 7, rad = 0.55;
  for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
    const t0 = (j / rings) * Math.PI, t1 = ((j + 1) / rings) * Math.PI, a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI;
    const P = (t, a) => [Math.sin(t) * Math.cos(a) * rad, -Math.cos(t) * rad, Math.sin(t) * Math.sin(a) * rad];
    const m = shades[(i * 7 + j * 3) % shades.length];
    if (j === 0) R.tri(m, { p: P(t0, a0) }, { p: P(t1, a1) }, { p: P(t1, a0) });
    else if (j === rings - 1) R.tri(m, { p: P(t0, a0) }, { p: P(t0, a1) }, { p: P(t1, a0) });
    else R.quad(m, P(t1, a0), P(t0, a0), P(t0, a1), P(t1, a1));
  }
  box(R, rod, -0.03, 0.5, -0.03, 0.03, 2.2, 0.03);
  return R;
}

// the light beams: four coloured cones hanging from the ceiling rig (transparent, unlit), spun by bhvE64tSpin
export function buildBeams() {
  const R = new Room('beams', { neutral: true });
  const cols = ['#ff3ad8', '#3ad0ff', '#ffe040', '#8a4aff'];
  cols.forEach((h, k) => {
    const m = R.mat(`bm${k}`, { color: hex(h), emit: 1.0, layer: 'xlu', alpha: 70, cull: false, ao: false });
    R.with(() => {
      R.rotateY(k * 90 + 20); R.translate(1.2, 0, 0); R.rotateZ(-28);
      for (let i = 0; i < 6; i++) {
        const a0 = (i / 6) * Math.PI * 2, a1 = ((i + 1) / 6) * Math.PI * 2;
        R.tri(m, { p: [0, 0, 0] }, { p: [Math.cos(a1) * 0.9, -6.5, Math.sin(a1) * 0.9] }, { p: [Math.cos(a0) * 0.9, -6.5, Math.sin(a0) * 0.9] });
      }
    });
  });
  // the mirror ball's light spots, scattered on the dance floor 8.7 m below (they turn with the beams)
  const spotCols = ['#ffffff', '#ff8ae8', '#8ae8ff', '#fff2a0'];
  const spotM = spotCols.map((h, k) => R.mat(`sp${k}`, { color: hex(h), emit: 1.0, layer: 'xlu', alpha: 120, cull: false, ao: false }));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 22; i++) {
    const a = rnd() * Math.PI * 2, r = 1.8 + Math.sqrt(rnd()) * 4.5, rad = 0.22 + rnd() * 0.2;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, y = -8.67, m = spotM[i % 4], N = 6;
    for (let j = 0; j < N; j++) {
      const a0 = (j / N) * Math.PI * 2, a1 = ((j + 1) / N) * Math.PI * 2;
      // (stretched a little along the radius: light landing at a slant)
      const P = (t) => [cx + Math.cos(t) * rad * (1 + 0.4 * Math.abs(Math.cos(t - a))), y, cz + Math.sin(t) * rad * (1 + 0.4 * Math.abs(Math.cos(t - a)))];
      R.tri(m, { p: [cx, y, cz] }, { p: P(a1) }, { p: P(a0) });
    }
  }
  return R;
}

// ---------------------------------------------------------------------------------------- the wing's props
// a CCTV camera on a wall bracket: the object's origin is the wall mount (the wall behind: -z), it pans (yaw)
export function buildCctv() {
  const R = new Room('cctv', { neutral: true, ambTop: [0.7, 0.75, 0.7], ambBottom: [0.35, 0.4, 0.35] });
  const body = R.mat('cbody', { color: hex('#d8dcd8') });
  const dark = R.mat('cdark', { color: hex('#1e2022') });
  const glass = R.mat('cglass', { color: hex('#3050a0'), emit: 0.7 });
  const led = R.mat('cled', { color: hex('#ff2010'), emit: 1.0, dyn: 'led', dynInit: [255, 40, 20, 255] });
  box(R, dark, -0.06, -0.06, -0.05, 0.06, 0.06, 0.0);
  box(R, dark, -0.025, -0.02, 0.0, 0.025, 0.02, 0.18);
  R.with(() => {
    R.translate(0, -0.05, 0.22); R.rotateX(-18);
    box(R, body, -0.08, -0.07, -0.12, 0.08, 0.06, 0.24);
    box(R, body, -0.095, 0.06, -0.14, 0.095, 0.08, 0.3); // the sun hood
    box(R, dark, -0.06, -0.05, 0.24, 0.06, 0.05, 0.27);
    R.quad(glass, [-0.045, -0.04, 0.271], [0.045, -0.04, 0.271], [0.045, 0.04, 0.271], [-0.045, 0.04, 0.271]);
    box(R, led, 0.05, 0.025, 0.24, 0.07, 0.045, 0.262);
  });
  return R;
}

// the secret bookcase: 3 m wide, 3 m tall, 0.4 deep, rows of old binders and VHS boxes; cracked plaster around it.
// Origin: its foot, the front is +z. Collision: its box (it goes when smashed).
export function buildWall() {
  const R = new Room('wall', { neutral: true, ambTop: [0.62, 0.7, 0.62], ambBottom: [0.3, 0.34, 0.3] });
  const wood = R.mat('wwood', { color: hex('#5a3a22') });
  const woodD = R.mat('wwoodD', { color: hex('#3a2414') });
  const crack = R.mat('wcrack', { color: hex('#141210') });
  const cols = ['#2a3a6a', '#6a2a2a', '#2a5a3a', '#1a1a1a', '#d8d0b0', '#4a4a52', '#7a5a2a'].map((h, i) => R.mat(`bk${i}`, { color: hex(h) }));
  const W = 1.5, H = 3.0, D = 0.4;
  box(R, woodD, -W, 0, -D, W, H, -D + 0.04, { skip: { n: true } });
  box(R, wood, -W, 0, -D, -W + 0.08, H, 0, {});
  box(R, wood, W - 0.08, 0, -D, W, H, 0, {});
  box(R, wood, -W, H - 0.1, -D, W, H, 0, {});
  for (let s = 0; s < 5; s++) {
    const y = 0.1 + s * 0.58;
    box(R, wood, -W + 0.08, y - 0.05, -D + 0.04, W - 0.08, y, 0, {});
    let x = -W + 0.1, k = s * 3;
    while (x < W - 0.15) {
      const w = 0.05 + ((k * 37) % 7) * 0.012, h = 0.3 + ((k * 13) % 5) * 0.035;
      if ((k * 11) % 9 !== 0) box(R, cols[k % cols.length], x, y, -D + 0.06, x + w, y + h, -0.03, { skip: { bottom: true, n: true } });
      x += w + 0.008; k++;
    }
  }
  // the cracks: dark zig-zags over the front (it is hollow: hit it)
  const zig = (pts) => { for (let k = 0; k < pts.length - 1; k++) beam(R, crack, [pts[k][0], pts[k][1], 0.02], [pts[k + 1][0], pts[k + 1][1], 0.02], 0.018); };
  zig([[-0.2, 2.9], [0.1, 2.3], [-0.3, 1.8], [0.2, 1.2], [-0.1, 0.5]]); zig([[0.1, 2.3], [0.8, 2.0], [1.3, 2.4]]); zig([[-0.3, 1.8], [-1.0, 1.5], [-1.4, 1.1]]);
  R.colBox(-W, 0, -D, W, H, 0, { topKind: 'floor' });
  return R;
}

// ---------------------------------------------------------------------------------------- the pit's props
// a slam's shockwave: a flat glowing ring (radius 1 m at scale 1: the boss scales it up as it runs out)
export function buildWave() {
  const R = new Room('wave', { neutral: true });
  const m = R.mat('wv', { color: hex('#ffa040'), emit: 1.0, layer: 'xlu', alpha: 160, cull: false, ao: false });
  const m2 = R.mat('wv2', { color: hex('#ff3a10'), emit: 1.0, layer: 'xlu', alpha: 90, cull: false, ao: false });
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
    const P = (t, r, y) => [Math.cos(t) * r, y, Math.sin(t) * r];
    R.quad(m, P(a, 0.86, 0.02), P(b, 0.86, 0.02), P(b, 1.0, 0.3), P(a, 1.0, 0.3));
    R.quad(m2, P(a, 0.7, 0.01), P(b, 0.7, 0.01), P(b, 0.86, 0.02), P(a, 0.86, 0.02));
  }
  return R;
}

// the reward: THE SECRET VIDEO TAPES -- a stack of four black VHS cassettes at slight angles: each with a big cream
// paper label on its face (a red TOP SECRET stripe, handwritten scribbles), the two reel windows, a spine label;
// drawn ~5.5x life size so it reads in Mario's hands and in the close-up (it spins like a star)
const PIX = {   // a 3x5 pixel font for the stamp
  T: ['111', '010', '010', '010', '010'], O: ['111', '101', '101', '101', '111'], P: ['111', '101', '111', '100', '100'],
  S: ['111', '100', '111', '001', '111'], E: ['111', '100', '110', '100', '111'], C: ['111', '100', '100', '100', '111'],
  R: ['110', '101', '110', '101', '101'],
};
function stamp(c, x, y, text, col) {
  for (const ch of text) {
    const g = PIX[ch];
    if (g) g.forEach((row, j) => [...row].forEach((v, i) => { if (v === '1') c.set(x + i, y + j, col); }));
    x += g ? 4 : 2;
  }
}
export function buildTapes() {
  const R = new Room('tapes', { neutral: true, ambTop: [0.95, 0.95, 1.0], ambBottom: [0.45, 0.45, 0.5] });
  const CREAM = hex('#f4ecd2'), RED = hex('#c81e28'), INK = hex('#2a2440'), SHELL = hex('#141418');
  R.tex('vface', () => {
    // the cassette's top face: u along its width, v from the back edge (0) to the front (1)
    const c = new Canvas(64, 32, SHELL);
    c.map((x, y, p) => { const g = 1 + 0.9 * Math.max(0, 1 - Math.abs(x - y * 1.6 - 14) / 10); return [p[0] * g + 8, p[1] * g + 8, p[2] * g + 10]; }); // a gloss streak
    c.rect(4, 1, 56, 16, CREAM);
    c.rect(4, 1, 56, 7, RED);
    stamp(c, 13, 2, 'TOP SECRET', [255, 255, 255]);
    // handwriting: wavy ink scribbles
    for (const [y, x0, x1] of [[10, 7, 50], [13.5, 7, 38]]) for (let x = x0; x < x1; x += 1) c.set(x, Math.round(y + Math.sin(x * 1.3) * 0.8), INK);
    c.rect(44, 12, 12, 3, RED);
    // the two reel windows and the tape window between them
    c.rect(14, 19, 36, 10, hex('#3a3a44'));
    for (const cx of [20, 44]) { c.ellipse(cx, 24, 6.5, 6.5, hex('#5a4a3a')); c.ring(cx, 24, 2.2, 3.4, hex('#f0f0f0')); c.ellipse(cx, 24, 1.2, 1.2, SHELL); }
    c.rect(26, 21, 12, 6, hex('#6a6a78'));
    c.fmt = 'ci4'; return c;
  });
  R.tex('label', () => {
    // the spine: a cream label with a red band and a scribbled title
    const c = new Canvas(32, 16, CREAM);
    c.rect(0, 0, 32, 4, RED); c.rect(0, 12, 32, 4, RED);
    for (let x = 3; x < 28; x++) c.set(x, Math.round(8 + Math.sin(x * 1.1) * 1.2), INK);
    c.fmt = 'ci4'; return c;
  });
  const black = R.mat('vhs', { color: SHELL, lum: 1.1 });
  const face = R.mat('vface', { tex: 'vface', texM: [1, 1], cms: 2, cmt: 2, emit: 0.35 });
  const label = R.mat('vlabel', { tex: 'label', texM: [1, 1], cms: 2, cmt: 2, emit: 0.5 });
  const w = 0.188, d = 0.104, h = 0.025, S = 5.5;
  for (let k = 0; k < 4; k++) R.with(() => {
    R.translate(0, k * (h + 0.002) * S, 0); R.rotateY([-9, 7, -4, 12][k]); R.scale(S);
    box(R, black, -w / 2, 0, -d / 2, w / 2, h, d / 2, { skip: { top: true } });
    R.quad(face, [-w / 2, h, d / 2], [w / 2, h, d / 2], [w / 2, h, -d / 2], [-w / 2, h, -d / 2], { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] });
    R.quad(label, [-0.085, 0.003, d / 2 + 0.0008], [0.085, 0.003, d / 2 + 0.0008], [0.085, h - 0.003, d / 2 + 0.0008], [-0.085, h - 0.003, d / 2 + 0.0008], { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] });
  });
  return R;
}

// a ritual brazier: a bronze bowl on three legs, glowing coals (the flames are objects above it)
export function buildBrazier() {
  const R = new Room('brazier', { neutral: true, ambTop: [0.7, 0.5, 0.4], ambBottom: [0.5, 0.2, 0.1] });
  const bronze = R.mat('bz', { color: hex('#7a4a22') });
  const coal = R.mat('coal', { color: hex('#ff6a1a'), emit: 1.0, dyn: 'coals', dynInit: [255, 160, 80, 255] });
  for (let k = 0; k < 3; k++) R.with(() => { R.rotateY(k * 120); beam(R, bronze, [0.45, 0, 0], [0.25, 0.9, 0], 0.04, 0.035); });
  lathe(R, bronze, [[0.12, 0.8], [0.45, 0.95], [0.6, 1.2], [0.62, 1.25], [0.5, 1.22]], { segs: 10 });
  R.with(() => { R.translate(0, 1.18, 0); prism(R, coal, 10, 0.52, 0, 0.001, { top: coal }); });
  R.colPrism([[0.55, 0], [0, -0.55], [-0.55, 0], [0, 0.55]].map(([x, z]) => [x, z]), 0, 1.25, { topKind: 'floor' });
  return R;
}

// a leaf of the lodge's entrance (MODEL_T_LEAF): oak, a raised panel on each face, a gold ring pull near the free edge.
// Origin at the hinge on the floor; the leaf runs along +z (DOOR.w), 7 cm thick across x. Its own collision (a box):
// shut, the pair closes the doorway behind Mario.
export function buildLeaf() {
  const R = new Room('leaf', { neutral: true, ambTop: [0.62, 0.56, 0.5], ambBottom: [0.36, 0.28, 0.22] });
  const w = 1.1, h = 3.0, t = 0.035;
  const wood = R.mat('lwood', { color: hex('#6a3a1e') });
  const woodD = R.mat('lwoodD', { color: hex('#4e2812') });
  const gold = R.mat('lgold', { color: GOLD, lum: 1.25 });
  box(R, wood, -t, 0, 0.02, t, h, w - 0.01);
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? t : -t - 0.02, x1 = sx > 0 ? t + 0.02 : -t;
    box(R, woodD, x0, 0.25, 0.16, x1, 1.35, w - 0.16, { skip: { [sx > 0 ? 'w' : 'e']: true } });
    box(R, woodD, x0, 1.6, 0.16, x1, h - 0.25, w - 0.16, { skip: { [sx > 0 ? 'w' : 'e']: true } });
    box(R, gold, sx > 0 ? t : -t - 0.05, 1.42, w - 0.24, sx > 0 ? t + 0.05 : -t, 1.52, w - 0.12);
  }
  R.colBox(-t, 0, 0, t, h, w, { topKind: 'floor' });
  return R;
}
