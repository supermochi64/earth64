// Area 2, THE PARTY: a nightclub under the lodge (after a reference picture: purple / magenta neon, pink curtains, a lit
// lattice of ceiling beams, a mirror ball, a neon PARTY sign on a brick wall, a DJ booth, a bar with stools, a stage
// with a drum kit, a glowing ring on the dance floor). Metres; x east, z south, the floor at y 0. Mario drops in
// from the lodge's hole (entry, high over the west part of the floor); the cracked panel in the dance floor's middle
// is an object (props.mjs): the floor has a hole under it, a dark shaft below (a fall past y -3 m goes on down).
// The animated colours are prim groups (e64t_props.c t_props_dyn): neon, neon2 (cycling), ring (the beat),
// sign (pink flicker), beam (the light cones' alpha).
import { Room } from './kit.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe, beam } from '../../../tools/landmarks/lib/shapes.mjs';

// the room: 1.6 m floor cells with the panel's hole exactly one of them (x -13.6..13.6, z -10.4..10.4)
export const PARTY = { x0: -13.6, x1: 13.6, z0: -10.4, z1: 10.4, H: 8, hole: 0.8, cell: 1.6, entry: [-8, 6.5, 5] };

const PURPLE = hex('#5a1e8a'), PURPLE_D = hex('#22103a'), MAGENTA = hex('#e03ab8'), PINK = hex('#ff5ec8');
const PINK_D = hex('#a8247e'), LAV = hex('#d8c4ff'), BLACK = hex('#0e0a14'), CHROME = hex('#c8c8d8'), BRICK = hex('#4a2630');

// a vertical quad from p to q (x, z) between y0 and y1, facing the side n points to
function vq(R, mat, p, q, y0, y1, n, o = {}) {
  const dx = q[0] - p[0], dz = q[1] - p[1];
  if (-dz * n[0] + dx * n[1] < 0) [p, q] = [q, p];
  R.quad(mat, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], o);
}
// a flat n-gon of radius r at height y, facing up (prism's top without its sides)
function fan(R, mat, n, r, y) {
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n, b = (2 * Math.PI * (k + 1)) / n;
    R.tri(mat, { p: [0, y, 0], uv: [0, 0], n: [0, 1, 0] }, { p: [r * Math.cos(b), y, r * Math.sin(b)], uv: [r * Math.cos(b), r * Math.sin(b)], n: [0, 1, 0] }, { p: [r * Math.cos(a), y, r * Math.sin(a)], uv: [r * Math.cos(a), r * Math.sin(a)], n: [0, 1, 0] });
  }
}
// a flat triangle / quad on y facing up (any winding in)
function upTri(R, mat, a, b, c, y, uv = true) {
  const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
  if (ny < 0) [b, c] = [c, b];
  const V = (p) => ({ p: [p[0], y, p[1]], uv: uv ? [p[0], p[1]] : [0, 0], n: [0, 1, 0] });
  R.tri(mat, V(a), V(b), V(c));
}

export function buildParty() {
  const { x0, x1, z0, z1, H, hole, cell } = PARTY;
  const R = new Room('party', { ambTop: [0.34, 0.24, 0.46], ambBottom: [0.16, 0.08, 0.22], aoDist: 1.2, aoMin: 0.5 });

  // ---- textures
  R.tex('tile', () => {
    // glossy black-purple floor tiles with a sheen
    const c = new Canvas(32, 32, hex('#1c1226')), N = noise2(31);
    c.map((x, y, p) => scale(p, 0.85 + 0.25 * N(x / 6, y / 6) + ((x + y) % 32 < 3 ? 0.35 : 0)));
    c.rect(0, 0, 32, 1, hex('#3a2a4a')); c.rect(0, 0, 1, 32, hex('#3a2a4a'));
    c.fmt = 'ci8'; return c;
  });
  R.tex('dance', () => {
    // the dance floor: dark violet squares with glowing seams
    const c = new Canvas(32, 32, hex('#2a1048')), N = noise2(4);
    c.map((x, y, p) => scale(p, 0.9 + 0.2 * N(x / 4, y / 4)));
    for (const k of [0, 16]) { c.rect(k, 0, 1, 32, hex('#8a50e0')); c.rect(0, k, 32, 1, hex('#8a50e0')); }
    c.fmt = 'ci8'; return c;
  });
  R.tex('brick', () => {
    // dark brick, the mortar a deep violet (the neon lights it)
    const c = new Canvas(32, 32, hex('#2a1420')), N = noise2(7), r = rng(5);
    for (let row = 0; row < 4; row++) for (let k = -1; k < 3; k++) {
      const x = k * 16 + (row % 2) * 8, y = row * 8;
      c.rect(x + 1, y + 1, 14, 6, scale(BRICK, 0.8 + r() * 0.4));
    }
    c.map((x, y, p) => scale(p, 0.9 + 0.2 * N(x / 2, y / 2)));
    c.fmt = 'ci8'; return c;
  });
  R.tex('sign', () => {
    // the neon sign "PARTY" (white tubes on a soft halo, the prim colour tints it), cut out round the glow
    const c = new Canvas(128, 32, [0, 0, 0]);
    c.cut(() => true);
    const L = [
      // P
      [10, 27, 10, 5], [10, 5, 20, 5], [20, 5, 23, 9], [23, 9, 23, 13], [23, 13, 20, 17], [20, 17, 10, 17],
      // A
      [31, 27, 40, 5], [40, 5, 49, 27], [34.5, 19, 45.5, 19],
      // R
      [56, 27, 56, 5], [56, 5, 66, 5], [66, 5, 69, 9], [69, 9, 69, 13], [69, 13, 66, 17], [66, 17, 56, 17], [62, 17, 70, 27],
      // T
      [76, 5, 94, 5], [85, 5, 85, 27],
      // Y
      [100, 5, 109, 16], [118, 5, 109, 16], [109, 16, 109, 27],
    ];
    for (const [a, b, cc, d] of L) c.line(a, b, cc, d, 4.2, [110, 110, 110]);
    for (const [a, b, cc, d] of L) c.line(a, b, cc, d, 1.8, [255, 255, 255]);
    // the underline flourish
    c.line(8, 30, 120, 30, 1.2, [170, 170, 170]);
    // (CI4: 128 x 32 at 4 bits is TMEM's 2 KB beside the palette; RGBA16 was 8 KB, over TMEM's 4: the lower half
    //  sampled the upper one again)
    c.fmt = 'ci4'; return c;
  });

  const tile = R.mat('tile', { tex: 'tile', texM: [cell, cell], lum: 1.1 });
  const dance = R.mat('dance', { tex: 'dance', texM: [1.6, 1.6], layer: 'decal', emit: 0.85, ao: false, dyn: 'floor', dynInit: [217, 217, 217, 255] });
  const ring = R.mat('ring', { color: [255, 255, 255], emit: 1.0, dyn: 'ring', layer: 'decal', ao: false });
  const brick = R.mat('brick', { tex: 'brick', texM: [1.6, 1.6] });
  const sign = R.mat('sign', { tex: 'sign', texM: [5.6, 1.4], cms: 2, cmt: 2, layer: 'alpha', emit: 1.0, dyn: 'sign', cull: false, ao: false });
  const neon = R.mat('neon', { color: [255, 255, 255], emit: 1.0, dyn: 'neon', ao: false });
  const neon2 = R.mat('neon2', { color: [255, 255, 255], emit: 1.0, dyn: 'neon2', ao: false });
  const cone = R.mat('cone', { color: [255, 170, 240], emit: 0.7, dyn: 'beam', layer: 'xlu', alpha: 70, cull: false, ao: false });
  const lattice = R.mat('lattice', { color: mix(LAV, hex('#b070ff'), 0.35), emit: 0.66, ao: false, dyn: 'lattice' });
  const ceil = R.mat('ceil', { color: hex('#140a20') });
  const wallD = R.mat('wallD', { color: hex('#2a1838'), dyn: 'wash' });
  const curtain = R.mat('curtain', { color: PINK, lum: 1.15, dyn: 'wash' });
  const curtainD = R.mat('curtainD', { color: PINK_D, dyn: 'wash' });
  const black = R.mat('black', { color: BLACK });
  const shaftM = R.mat('shaft', { color: hex('#1a1020') });
  const voidM = R.mat('void', { color: [4, 2, 6], emit: 1.0, ao: false });
  const stageM = R.mat('stage', { color: hex('#2a2030') });
  const stageTop = R.mat('stageTop', { color: hex('#3a2a40'), lum: 1.1 });
  const chrome = R.mat('chrome', { color: CHROME, lum: 1.2 });
  const drumRed = R.mat('drumRed', { color: hex('#c0183a'), lum: 1.1 });
  const drumHead = R.mat('drumHead', { color: hex('#ece6e0') });
  const brass = R.mat('brass', { color: hex('#e0b040'), lum: 1.2 });
  const wood = R.mat('wood', { color: hex('#4a2a1a') });
  const barTop = R.mat('barTop', { color: hex('#2a1a2a'), lum: 1.2 });
  const seat = R.mat('seat', { color: hex('#7a1a6a') });
  const speaker = R.mat('speaker', { color: hex('#18141c') });
  const cyan = R.mat('cyan', { color: hex('#40e0ff'), emit: 1.0, ao: false });
  const bottleCols = ['#3a8a3a', '#c08030', '#e0e0f0', '#8a2030', '#2a5ab0', '#e8c060'].map((h, i) => R.mat(`bottle${i}`, { color: hex(h), emit: 0.55, ao: false }));

  R.part('floor');
  // ---- the floor: tiles in 1.6 m cells, the centre cell open (the panel lies in it), collision round the hole
  for (let x = x0; x < x1 - 0.01; x += cell) for (let z = z0; z < z1 - 0.01; z += cell) {
    if (Math.abs(x + cell / 2) < 0.01 && Math.abs(z + cell / 2) < 0.01) continue;
    R.floorRect(tile, x, z, x + cell, z + cell, 0, cell, { col: null });
  }
  const colRect = (a, b, c, d, y = 0) => R.colQuad('floor', [a, y, d], [c, y, d], [c, y, b], [a, y, b]);
  colRect(x0, z0, -hole, z1); colRect(hole, z0, x1, z1); colRect(-hole, z0, hole, -hole); colRect(-hole, hole, hole, z1);

  R.part('dance');
  // the dance floor: rings of decals round the hole (polar bands; the inner edge follows the square hole)
  const SEG = 32;
  const holeR = (a) => hole / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
  const bands = [[null, 1.55, dance], [1.55, 1.75, ring], [1.75, 3.3, dance], [3.3, 3.5, ring], [3.5, 4.6, dance], [4.6, 4.9, ring]];
  for (const [ra, rb, m] of bands) for (let k = 0; k < SEG; k++) {
    const a0 = (k / SEG) * Math.PI * 2, a1 = ((k + 1) / SEG) * Math.PI * 2;
    const r0a = ra ?? holeR(a0), r0b = ra ?? holeR(a1);
    const P = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
    upTri(R, m, P(r0a, a0), P(rb, a0), P(rb, a1), 0);
    upTri(R, m, P(r0a, a0), P(rb, a1), P(r0b, a1), 0);
  }
  R.anchor('panel', [0, 0, 0], 0);
  R.part('shaft');
  // the shaft under the panel: dark walls down to a black void (no floor: the fall goes on, fallY)
  for (const [ax, az, bx, bz] of [[-hole, -hole, -hole, hole], [-hole, hole, hole, hole], [hole, hole, hole, -hole], [hole, -hole, -hole, -hole]]) R.wall(shaftM, ax, az, bx, bz, -5, -0.12, 1.2);
  // (a collision floor at the bottom: falling onto no floor at all SM64 lands Mario where he stood; the fall warps first)
  R.floorRect(voidM, -hole, -hole, hole, hole, -5, 2);

  R.part('walls');
  // ---- the walls: north = brick behind the stage, the others dark with pink pleated curtains
  const ring4 = [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = ring4[i], [bx, bz] = ring4[(i + 1) % 4];
    const north = az === z0 && bz === z0;
    R.wall(north ? brick : wallD, ax, az, bx, bz, 0, H, north ? 1.6 : 2.6, { col: null });
    R.colWall(ax, az, bx, bz, 0, H);
  }
  // a pleated curtain along a wall (inward normal n), from s to e, height h; gaps where `skip` says
  const curtainRun = (p, q, n, h, skip = () => false) => {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / L, uz = (q[1] - p[1]) / L;
    const pl = 0.45, k = Math.round(L / pl);
    for (let i = 0; i < k; i++) {
      const t0 = (i * L) / k, t1 = ((i + 0.5) * L) / k, t2 = ((i + 1) * L) / k;
      if (skip(p[0] + ux * t1, p[1] + uz * t1)) continue;
      const off = (d) => [n[0] * d, n[1] * d];
      const A = [p[0] + ux * t0 + off(0.12)[0], p[1] + uz * t0 + off(0.12)[1]];
      const B = [p[0] + ux * t1 + off(0.3)[0], p[1] + uz * t1 + off(0.3)[1]];
      const C = [p[0] + ux * t2 + off(0.12)[0], p[1] + uz * t2 + off(0.12)[1]];
      for (const [y0, y1] of [[0, h * 0.5], [h * 0.5, h]]) { vq(R, curtain, A, B, y0, y1, n); vq(R, curtainD, B, C, y0, y1, n); }
    }
    // the rail on top
    const a = [p[0] + n[0] * 0.05, p[1] + n[1] * 0.05], b = [q[0] + n[0] * 0.05, q[1] + n[1] * 0.05];
    beam(R, chrome, [a[0], h + 0.05, a[1]], [b[0], h + 0.05, b[1]], 0.05);
  };
  const CH = 6.4;
  R.part('curtW');
  curtainRun([x0, z0], [x0, z1], [1, 0], CH, (x, z) => Math.abs(z + 1) < 2.6);   // west (open behind the DJ booth)
  R.part('curtE');
  curtainRun([x1, z1], [x1, z0], [-1, 0], CH, (x, z) => z > -6.5 && z < 4.5);   // east (open behind the bar)
  R.part('curtS');
  curtainRun([x0, z1], [x1, z1], [0, -1], CH);                                  // south
  R.part('curtN');
  for (const sx of [-1, 1]) curtainRun([sx * 6.4, z0], [sx * 9.6, z0], [0, 1], CH); // the stage's wings
  R.part('walls');
  // the wall over the curtains: a neon strip along the curtain rails (east, west, south)
  for (const [a, b, n] of [[[x0, z0 + 0.4], [x0, z1 - 0.4], [1, 0]], [[x1, z1 - 0.4], [x1, z0 + 0.4], [-1, 0]], [[x0 + 0.4, z1], [x1 - 0.4, z1], [0, -1]]]) {
    const o = (p, d) => [p[0] + n[0] * d, p[1] + n[1] * d];
    vq(R, neon, o(a, 0.03), o(b, 0.03), CH + 0.35, CH + 0.45, n);
  }

  R.part('stage');
  // ---- the stage (north): a 0.7 m platform, steps at the sides, a lit edge, the drum kit, a mic, amps
  const sx0 = -6.4, sx1 = 6.4, sz0 = z0, sz1 = -6.6, sh = 0.7;
  R.floorRect(stageTop, sx0, sz0, sx1, sz1, sh, 1.6);
  vq(R, stageM, [sx0, sz1], [sx1, sz1], 0, sh, [0, 1]);
  for (const sx of [sx0, sx1]) vq(R, stageM, [sx, sz0], [sx, sz1], 0, sh, [Math.sign(sx), 0]);
  vq(R, neon2, [sx0, sz1 + 0.02], [sx1, sz1 + 0.02], sh - 0.12, sh - 0.04, [0, 1]);
  R.colPrism([[sx0, sz0], [sx0, sz1], [sx1, sz1], [sx1, sz0]], 0, sh, { topKind: 'floor' });
  // steps up at both ends of the front
  // (two steps beside each end: risers of a third of the height walk, SM64 steps up < 0.3 m)
  for (const s of [-1, 1]) for (const [k, w] of [[1, 1.2], [2, 0.6]]) {
    const xa = s < 0 ? sx0 - w : sx1, xb = s < 0 ? sx0 : sx1 + w;
    box(R, stageM, xa, 0, sz1 - 1.4, xb, (sh * k) / 3, sz1, { skip: { bottom: true } });
    R.colSolid(xa, 0, sz1 - 1.4, xb, (sh * k) / 3, sz1);
  }
  R.part('drums');
  // the drum kit (stage left): bass drum on its side, toms, snare, two cymbals, the hi-hat, a stool
  R.with(() => {
    R.translate(-2.8, sh, -8.6);
    R.with(() => { R.translate(0, 0.38, 0); R.rotateX(90); prism(R, drumRed, 10, 0.38, -0.25, 0.25, { top: drumHead, bottom: drumHead }); });
    R.with(() => { R.translate(-0.25, 0.85, 0.05); prism(R, drumRed, 8, 0.17, 0, 0.18, { top: drumHead }); });
    R.with(() => { R.translate(0.25, 0.85, 0.05); prism(R, drumRed, 8, 0.19, 0, 0.2, { top: drumHead }); });
    R.with(() => { R.translate(0.75, 0, 0.45); prism(R, chrome, 4, 0.02, 0, 0.6, { a0: 45 }); R.translate(0, 0.6, 0); prism(R, chrome, 10, 0.18, 0, 0.12, { top: drumHead }); });
    R.with(() => { R.translate(-0.9, 0, 0.5); prism(R, chrome, 4, 0.02, 0, 0.75, { a0: 45 }); R.translate(0, 0.75, 0); prism(R, drumRed, 10, 0.24, 0, 0.3, { top: drumHead }); });
    for (const [cx, cy, cz, r] of [[-0.9, 1.45, -0.2, 0.3], [0.95, 1.35, -0.25, 0.28], [-0.75, 1.0, 0.75, 0.2]]) {
      R.with(() => { R.translate(cx, 0, cz); prism(R, chrome, 4, 0.015, 0, cy, { a0: 45 }); R.translate(0, cy, 0); prism(R, brass, 10, r, 0, 0.03, { r1: r * 0.3, top: brass, bottom: brass }); });
    }
    R.with(() => { R.translate(0, 0, -0.75); prism(R, chrome, 4, 0.03, 0, 0.45, { a0: 45 }); R.translate(0, 0.45, 0); prism(R, seat, 8, 0.2, 0, 0.08, { top: seat }); });
    R.colSolid(-1.2, 0, -0.9, 1.2, 1.2, 0.9);
  });
  R.part('stage');
  // the mic stand (centre front) and two amps, a keyboard on a stand
  R.with(() => { R.translate(0.6, sh, -7.4); prism(R, chrome, 4, 0.12, 0, 0.03, { a0: 45, top: chrome }); prism(R, chrome, 4, 0.015, 0, 1.55, { a0: 45 }); R.translate(0, 1.55, 0.05); prism(R, black, 6, 0.04, 0, 0.12, { top: chrome }); });
  for (const ax of [-5.4, 4.8]) R.with(() => {
    R.translate(ax, sh, -9.5);
    box(R, speaker, -0.6, 0, -0.35, 0.6, 1.5, 0.35, { skip: { bottom: true } });
    for (const y of [0.4, 1.1]) R.with(() => { R.translate(-0.25, y, 0.36); R.rotateX(90); prism(R, black, 8, 0.2, 0, 0.01, { top: black }); R.translate(0.5, 0, 0); prism(R, black, 8, 0.2, 0, 0.01, { top: black }); });
    R.colSolid(-0.6, 0, -0.35, 0.6, 1.5, 0.35);
  });
  R.with(() => {
    R.translate(2.6, sh, -8.4);
    for (const s of [-1, 1]) beam(R, chrome, [s * 0.4, 0, -0.2], [-s * 0.4, 0.85, 0.2], 0.025);
    box(R, black, -0.7, 0.85, -0.22, 0.7, 0.95, 0.22);
    box(R, drumHead, -0.65, 0.95, -0.05, 0.65, 0.97, 0.2, { skip: { bottom: true } });
    R.colSolid(-0.7, 0, -0.25, 0.7, 1.0, 0.25);
  });

  R.part('sign');
  // ---- the neon sign on the brick wall over the stage, its frame and a halo
  const sy0 = 3.3, sy1 = 4.7, sw = 2.8;
  R.quad(sign, [-sw, sy0, z0 + 0.06], [sw, sy0, z0 + 0.06], [sw, sy1, z0 + 0.06], [-sw, sy1, z0 + 0.06], { uv: [[0, 1.4], [5.6, 1.4], [5.6, 0], [0, 0]] });
  const frame = (y0, y1, w, z, m) => {
    vq(R, m, [-w, z], [w, z], y1, y1 + 0.07, [0, 1]); vq(R, m, [-w, z], [w, z], y0 - 0.07, y0, [0, 1]);
    R.quad(m, [-w - 0.07, y0 - 0.07, z], [-w, y0 - 0.07, z], [-w, y1 + 0.07, z], [-w - 0.07, y1 + 0.07, z]);
    R.quad(m, [w, y0 - 0.07, z], [w + 0.07, y0 - 0.07, z], [w + 0.07, y1 + 0.07, z], [w, y1 + 0.07, z]);
  };
  frame(sy0 - 0.35, sy1 + 0.35, sw + 0.4, z0 + 0.05, neon);
  R.light([0, 4.0, z0 + 1.2], [1.0, 0.35, 0.85], 6.5);
  R.light([0, 2.0, -8], [0.7, 0.2, 0.6], 7);
  R.light([-3, 2.4, -7.5], [0.9, 0.5, 0.7], 4.5);
  R.light([3, 2.4, -7.5], [0.4, 0.4, 0.95], 4.5);

  R.part('dj');
  // ---- the DJ booth (west): a riser, the desk with a lit front, two turntables and a mixer, speaker stacks
  const dz = -1;
  R.with(() => {
    R.translate(x0 + 1.6, 0, dz);
    box(R, stageM, -1.6, 0, -2.4, 1.0, 0.28, 2.4, { skip: { bottom: true, w: true } });
    R.colSolid(-1.6, 0, -2.4, 1.0, 0.28, 2.4);
    box(R, black, 0.2, 0.28, -1.6, 0.8, 1.35, 1.6, { skip: { bottom: true } });
    box(R, barTop, 0.1, 1.35, -1.7, 0.9, 1.42, 1.7, { skip: { bottom: false } });
    vq(R, neon, [0.82, -1.5], [0.82, 1.5], 0.6, 0.7, [1, 0]);
    vq(R, neon2, [0.82, -1.5], [0.82, 1.5], 1.0, 1.08, [1, 0]);
    for (const tz of [-0.95, 0.95]) R.with(() => { R.translate(0.5, 1.42, tz); box(R, speaker, -0.25, 0, -0.3, 0.25, 0.06, 0.3, { skip: { bottom: true } }); R.translate(0, 0.06, 0); prism(R, black, 10, 0.2, 0, 0.02, { top: black }); prism(R, cyan, 6, 0.05, 0.02, 0.025, { top: cyan }); });
    R.with(() => { R.translate(0.5, 1.42, 0); box(R, speaker, -0.2, 0, -0.25, 0.2, 0.08, 0.25, { skip: { bottom: true } }); for (let k = 0; k < 4; k++) box(R, cyan, -0.15 + k * 0.1, 0.08, -0.1, -0.12 + k * 0.1, 0.09, 0.15, { skip: { bottom: true } }); });
    R.colSolid(0.1, 0.28, -1.7, 0.9, 1.42, 1.7);
    for (const s of [-1, 1]) {
      R.with(() => {
        R.translate(-0.7, 0.28, s * 3.3);
        box(R, speaker, -0.55, 0, -0.55, 0.55, 2.6, 0.55, { skip: { bottom: true } });
        for (const y of [0.55, 1.35, 2.1]) R.with(() => { R.translate(0.56, y, 0); R.rotateZ(-90); fan(R, black, 8, 0.32, 0.01); fan(R, chrome, 6, 0.08, 0.03); });   // (the cones' 1-3 cm rims: never seen)
      });
      R.colSolid(x0, 0, dz + s * 3.3 - 0.55, x0 + 1.45, 2.95, dz + s * 3.3 + 0.55);
    }
  });
  R.light([x0 + 3, 2.5, dz], [0.2, 0.5, 0.9], 5);

  R.part('bar');
  // ---- the bar (east): the counter, a back bar of glowing bottles, stools
  const bx0 = 10.6, bx1 = 11.4, bz0 = -6, bz1 = 4;
  box(R, wood, bx0, 0, bz0, bx1, 1.05, bz1, { skip: { bottom: true } });
  box(R, barTop, bx0 - 0.15, 1.05, bz0 - 0.1, bx1 + 0.05, 1.13, bz1 + 0.1);
  vq(R, neon, [bx0 - 0.01, bz0 + 0.1], [bx0 - 0.01, bz1 - 0.1], 0.12, 0.2, [-1, 0]);
  R.colSolid(bx0 - 0.15, 0, bz0 - 0.1, bx1 + 0.05, 1.13, bz1 + 0.1);
  R.part('bottles');
  // the back bar: shelves against the east wall, bottles lit from below
  box(R, black, x1 - 0.5, 0, bz0, x1, 1.0, bz1, { skip: { bottom: true, e: true } });
  R.colSolid(x1 - 0.5, 0, bz0, x1, 1.0, bz1);
  for (const y of [1.6, 2.4, 3.2]) {
    box(R, barTop, x1 - 0.42, y - 0.05, bz0 + 0.2, x1, y, bz1 - 0.2, { skip: { e: true } });
    vq(R, neon2, [x1 - 0.43, bz0 + 0.2], [x1 - 0.43, bz1 - 0.2], y - 0.05, y - 0.02, [-1, 0]);
    const r = rng(Math.round(y * 10));
    for (let z = bz0 + 0.4; z < bz1 - 0.3; z += 0.4) {
      const m = bottleCols[Math.floor(r() * bottleCols.length)], h = 0.3 + r() * 0.15;
      // (a bottle: the two faces turned to the room, tapering to the neck -- the third, against the wall, never seen)
      const B = (a, rr, yy) => [x1 - 0.22 + Math.cos(a) * rr, y + yy, z + Math.sin(a) * rr], A0 = Math.PI * 2 / 3;
      for (const [u, v] of [[A0, Math.PI], [Math.PI, Math.PI + A0]]) R.quad(m, B(v, 0.075, 0), B(u, 0.075, 0), B(u, 0.02, h), B(v, 0.02, h));
    }
  }
  vq(R, wallD, [x1 - 0.01, bz0], [x1 - 0.01, bz1], 3.6, CH, [-1, 0]);
  R.light([x1 - 1.0, 2.2, -1], [0.15, 0.45, 0.6], 5.5);
  R.part('bar');
  // a bar stool: a chrome pole, a footring, a magenta seat
  const stool = (x, z, hgt = 0.8) => R.with(() => {
    R.translate(x, 0, z);
    R.with(() => { R.rotateY(45); fan(R, chrome, 4, 0.2, 0.03); });   // (a 3 cm foot: its sides never seen)
    prism(R, chrome, 3, 0.035, 0.03, hgt);
    prism(R, seat, 6, 0.2, hgt, hgt + 0.08, { top: seat });
    R.colPrism([[-0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0.2, -0.2]], 0, hgt + 0.08, { topKind: 'floor' });
  });
  for (let z = bz0 + 0.6; z < bz1; z += 1.25) stool(bx0 - 0.7, z);
  R.part('tables');
  // high tables round the dance floor, two stools each
  for (const [tx, tz] of [[-6.2, -3.2], [6.2, -3.6], [5.8, 4.4], [-5.4, 2.4]]) {
    R.with(() => {
      R.translate(tx, 0, tz);
      fan(R, chrome, 6, 0.28, 0.03);
      prism(R, black, 4, 0.04, 0.03, 1.05, { a0: 45 });
      prism(R, barTop, 10, 0.36, 1.05, 1.1, { top: barTop, bottom: black });
      prism(R, neon2, 10, 0.365, 1.06, 1.09, { r1: 0.365 });
      R.colPrism([[-0.36, -0.36], [-0.36, 0.36], [0.36, 0.36], [0.36, -0.36]], 0, 1.1, { topKind: 'floor' });
    });
    stool(tx + 0.75, tz + 0.3, 0.75); stool(tx - 0.7, tz - 0.35, 0.75);
  }

  R.part('ceil');
  // ---- the ceiling and its lattice of lit beams (diagonals), spot lamps with light cones; the mirror ball hangs
  // from the lattice (an object); the west part over Mario's way in stays clear
  R.ceilRect(ceil, x0, z0, x1, z1, H, 3.2);
  R.part('lattice');
  const LY = 6.9, [ex, , ez] = PARTY.entry;
  const segClear = (a, b) => {
    // the beam's distance to the entry column (x, z) must be > 2.2 m
    const dx = b[0] - a[0], dz2 = b[1] - a[1], L2 = dx * dx + dz2 * dz2;
    const t = Math.max(0, Math.min(1, ((ex - a[0]) * dx + (ez - a[1]) * dz2) / L2));
    return Math.hypot(a[0] + dx * t - ex, a[1] + dz2 * t - ez) > 2.2;
  };
  // clip a line z = s * x + c to the room rectangle (inset 0.3), for s = +1 / -1
  const lines = [];
  for (const s of [1, -1]) for (let c = -24; c <= 24; c += 3.2) {
    const pts = [];
    const ix0 = x0 + 0.3, ix1 = x1 - 0.3, iz0 = z0 + 0.3, iz1 = z1 - 0.3;
    for (const x of [ix0, ix1]) { const z = s * x + c; if (z >= iz0 && z <= iz1) pts.push([x, z]); }
    for (const z of [iz0, iz1]) { const x = (z - c) / s; if (x >= ix0 && x <= ix1) pts.push([x, z]); }
    if (pts.length >= 2) lines.push([pts[0], pts[1]]);
  }
  for (const [a, b] of lines) {
    // (split each line in ~4 m pieces; pieces near the entry are left out)
    // (then the clear pieces in a row are drawn as one beam up to ~8 m: a beam's vertices cost the RSP whether or not
    //  it is lit any differently along its length -- half the lattice's triangles, the same picture)
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 4));
    const at = (k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
    const runs = [];
    for (let k = 0; k < n; k++) {
      if (!segClear(at(k), at(k + 1))) continue;
      const last = runs[runs.length - 1];
      if (last && last[1] === k && last[1] - last[0] < 2) last[1] = k + 1; else runs.push([k, k + 1]);
    }
    for (const [k0, k1] of runs) {
      const p = at(k0), q = at(k1);
      // (a beam seen from below: two sides and the underside)
      const dx = q[0] - p[0], dz2 = q[1] - p[1], L2 = Math.hypot(dx, dz2), sx = (-dz2 / L2) * 0.12, sz = (dx / L2) * 0.12;
      const A = [p[0] - sx, p[1] - sz], B = [p[0] + sx, p[1] + sz], C = [q[0] + sx, q[1] + sz], D = [q[0] - sx, q[1] - sz];
      R.quad(lattice, [A[0], LY - 0.12, A[1]], [D[0], LY - 0.12, D[1]], [C[0], LY - 0.12, C[1]], [B[0], LY - 0.12, B[1]], { flip: (dx * 0 + 1) < 0 });
      vq(R, lattice, A, D, LY - 0.12, LY + 0.12, [-sx, -sz]);
      vq(R, lattice, B, C, LY - 0.12, LY + 0.12, [sx, sz]);
    }
  }
  // the lattice hangs on rods
  for (const [hx, hz] of [[-4, -4], [4, -4], [-4, 4], [4, 4], [10, 0], [0, -8.5], [0, 8.5]]) beam(R, black, [hx, LY + 0.1, hz], [hx, H, hz], 0.03);
  R.part('lamps');
  // spot lamps on the lattice, each with a cone of light down to the floor
  for (const [lx, lz, tx, tz] of [[-5.6, -6.0, -3.0, -8.2], [5.6, -6.0, 3.0, -8.0]]) {
    R.with(() => { R.translate(lx, LY - 0.1, lz); box(R, black, -0.18, -0.3, -0.18, 0.18, 0.05, 0.18); });
    beam(R, cone, [lx, LY - 0.35, lz], [tx, sh + 0.02, tz], 0.06, 0.55);
  }
  for (const [lx, lz] of [[-4.6, 4.8], [4.6, 4.8], [-8, -4.8], [8, -4.8], [9.6, 4.8]]) R.with(() => { R.translate(lx, LY - 0.1, lz); box(R, black, -0.15, -0.25, -0.15, 0.15, 0.05, 0.15); R.translate(0, -0.26, 0); box(R, neon, -0.1, -0.02, -0.1, 0.1, 0, 0.1, { skip: { top: true } }); });
  R.anchor('ball', [0, 6.2, 0], 0);
  R.anchor('entry', PARTY.entry, 90);

  // ---- light: magenta over the stage, violet over the dance floor, pink washes on the curtains, a cool fill
  R.light([0, 5.0, 0], [0.55, 0.25, 0.85], 10);
  R.light([0, 1.0, 0], [0.45, 0.15, 0.6], 5.5);
  R.light([-9, 4.5, 6], [0.6, 0.18, 0.5], 8);
  R.light([9, 4.5, 7], [0.6, 0.18, 0.5], 8);
  R.light([-11, 3.5, -7], [0.5, 0.15, 0.55], 6);
  R.light([11, 3.5, -8], [0.5, 0.2, 0.6], 6);
  R.light([0, 3, 8], [0.3, 0.15, 0.5], 8);
  void lathe; void mix; void PURPLE; void PURPLE_D; void MAGENTA;
  return R;
}
