// Area 1, THE LODGE: a Masonic lodge room (docs/knowledge/landmarks/lsj_temple_easter_egg.md). Metres; x east,
// z south, the floor at y 0. Entered by the west door; the altar in the middle hides a hole (the altar itself is an
// object: props.mjs).
import { Room } from './kit.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe, dome } from '../../../tools/landmarks/lib/shapes.mjs';
import { chair, candleStand, greatPillar, smallColumn, desk, bench } from './furniture.mjs';

export const LODGE = { x0: -12, x1: 12, z0: -8, z1: 8, H: 9, hole: 0.75, pav: [-6, -4, 6, 4] };
// the entrance (the west wall): its middle z, each leaf's width, the opening's height, the daylight nook's depth
export const DOOR = { zc: -5.0, w: 1.1, h: 3.0, z0: -6.1, z1: -3.9, nook: 1.8 };

const IVORY = hex('#e9e2cc'), BLACK = hex('#1b1a1e'), BLUE = hex('#1d2f6e'), BLUE_D = hex('#121c45'), GOLD = hex('#e0b04a');
const GOLD_D = hex('#9a7426'), RED = hex('#8e1a22'), WOOD = hex('#6a3a1e'), WOOD_L = hex('#8c5530'), STONE = hex('#cfc6b4');

export function buildLodge() {
  const { x0, x1, z0, z1, H, hole } = LODGE;
  const R = new Room('lodge', { ambTop: [0.64, 0.62, 0.74], ambBottom: [0.4, 0.34, 0.3], aoDist: 1.3, aoMin: 0.45 });

  // ---- textures
  R.tex('checker', () => {
    // two squares a side of the tile, marble veins
    const c = new Canvas(32, 32, IVORY), N = noise2(5);
    c.rect(0, 0, 16, 16, BLACK); c.rect(16, 16, 16, 16, BLACK);
    c.map((x, y, p) => { const v = N(x / 3, y / 5) * 0.12 + Math.abs(Math.sin((x + y * 0.6) * 0.45 + N(x / 6, y / 6) * 4)) * 0.06; return scale(p, 0.92 + v); });
    c.fmt = 'ci8'; return c;
  });
  R.tex('indent', () => {
    // the tessellated border: red and gold teeth on ivory
    const c = new Canvas(32, 16, IVORY);
    for (let k = 0; k < 2; k++) { c.poly([[k * 16, 16], [k * 16 + 16, 16], [k * 16 + 8, 2]], RED); }
    c.rect(0, 0, 32, 2, GOLD_D);
    c.grain(0.05, 3, 4);
    c.fmt = 'ci8'; return c;
  });
  R.tex('carpet', () => {
    const c = new Canvas(32, 32, BLUE), N = noise2(9);
    for (let y = 0; y < 32; y += 8) for (let x = 0; x < 32; x += 8) c.ellipse(x + 4, y + 4, 1.2, 1.2, mix(BLUE, GOLD, 0.25));
    c.map((x, y, p) => scale(p, 0.9 + 0.15 * N(x / 2, y / 2)));
    c.fmt = 'ci8'; return c;
  });
  R.tex('cborder', () => {
    // the carpet's border: a gold band with five-pointed stars on deep blue
    const c = new Canvas(32, 16, BLUE_D);
    c.rect(0, 0, 32, 2, GOLD); c.rect(0, 14, 32, 2, GOLD);
    const star = (cx, cy, r) => { const pts = []; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.42 : r; pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); } c.poly(pts, GOLD); };
    star(8, 8.5, 5); star(24, 8.5, 5);
    c.fmt = 'ci8'; return c;
  });
  R.tex('panel', () => {
    // oak wainscot: a raised panel per tile with its moulding
    const c = new Canvas(32, 64, WOOD), N = noise2(3);
    c.map((x, y, p) => scale(p, 0.85 + 0.25 * N(x / 1.5, y / 12)));
    c.rect(0, 0, 32, 3, scale(WOOD_L, 1.0)); c.rect(0, 60, 32, 4, scale(WOOD, 0.6));
    c.rect(3, 8, 26, 48, scale(WOOD_L, 0.95)); c.rect(3, 8, 26, 1, scale(WOOD_L, 1.3)); c.rect(3, 8, 1, 48, scale(WOOD_L, 1.2));
    c.rect(3, 55, 26, 1, scale(WOOD, 0.5)); c.rect(28, 8, 1, 48, scale(WOOD, 0.55));
    c.rect(0, 0, 1, 64, scale(WOOD, 0.5));
    c.fmt = 'ci8'; return c;
  });
  R.tex('cloth', () => {
    // deep blue damask
    const c = new Canvas(32, 32, BLUE), N = noise2(14);
    c.map((x, y, p) => { const d = Math.cos((x - 16) * 0.39) * Math.cos((y - 16) * 0.39); return scale(p, 0.88 + 0.12 * (d > 0.4 ? 1 : 0) + 0.06 * N(x / 2, y / 2)); });
    c.fmt = 'ci8'; return c;
  });
  R.tex('stars', () => {
    // the ceiling: the canopy of heaven, a deep blue with gold stars of several sizes
    const c = new Canvas(64, 64, hex('#0f1a48')), r = rng(21), N = noise2(2);
    c.map((x, y, p) => scale(p, 0.85 + 0.3 * N(x / 10, y / 10)));
    for (let k = 0; k < 26; k++) { const x = r() * 64, y = r() * 64, s = r() < 0.2 ? 1.6 : 0.8; c.ellipse(x, y, s, s, mix(GOLD, [255, 250, 220], 0.4)); if (s > 1) { c.line(x - 3, y, x + 3, y, 0.5, GOLD); c.line(x, y - 3, x, y + 3, 0.5, GOLD); } }
    c.fmt = 'ci4'; return c;
  });
  R.tex('book', () => {
    // the open Volume: two cream pages, lines of text
    const c = new Canvas(32, 16, hex('#efe5c8'));
    c.rect(15, 0, 2, 16, hex('#a89870'));
    for (let y = 3; y < 14; y += 2) { c.rect(3, y, 10, 0.7, hex('#4a3a2a')); c.rect(19, y, 10, 0.7, hex('#4a3a2a')); }
    c.rect(3, 2, 4, 1.4, RED); c.rect(19, 2, 4, 1.4, RED);
    c.fmt = 'ci8'; return c;
  });
  R.tex('gstar', () => {
    // the blazing star with the G: a gold glory, cut out
    const c = new Canvas(64, 64, GOLD);
    c.cut(() => true);
    const cx = 32, cy = 32;
    for (let k = 0; k < 16; k++) { const a = (k * Math.PI) / 8, r0 = 12, r1 = k % 2 ? 24 : 31; c.poly([[cx + Math.cos(a - 0.12) * r0, cy + Math.sin(a - 0.12) * r0], [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1], [cx + Math.cos(a + 0.12) * r0, cy + Math.sin(a + 0.12) * r0]], mix(GOLD, [255, 240, 180], k % 2 ? 0.1 : 0.4)); }
    const star = []; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? 7.5 : 17; star.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    c.poly(star, hex('#f6d36a'));
    c.ellipse(cx, cy + 1, 7, 7, BLUE_D);
    // the G
    c.ring(cx, cy + 1, 3, 5, GOLD);
    c.rect(cx + 2.5, cy - 4, 3, 3.5, BLUE_D);
    c.rect(cx + 0.5, cy + 0.6, 4.5, 1.6, GOLD);
    c.fmt = 'ci4'; return c;
  });
  R.tex('board', () => {
    // a tracing board: a framed painting (a pavement in perspective, two pillars, a starry sky, a ladder)
    const c = new Canvas(32, 32, hex('#2a3a7a'));
    c.rect(0, 0, 32, 32, GOLD_D); c.rect(2, 2, 28, 28, hex('#24357a'));
    for (let k = 0; k < 7; k++) c.ellipse(5 + k * 3.7, 5 + (k % 3) * 2, 0.6, 0.6, GOLD);
    c.poly([[4, 29], [28, 29], [21, 19], [11, 19]], IVORY);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2) c.poly([[11 + i * 2.5 - j * 2, 19 + j * 3.3], [13.5 + i * 2.5 - j * 2, 19 + j * 3.3], [14 + i * 2.5 - j * 2.6, 22.3 + j * 3.3], [11.4 + i * 2.5 - j * 2.6, 22.3 + j * 3.3]], BLACK);
    c.rect(6, 9, 2, 14, hex('#b08840')); c.rect(24, 9, 2, 14, hex('#b08840'));
    c.ellipse(7, 8, 2, 2, hex('#4a78c0')); c.ellipse(25, 8, 2, 2, hex('#4a78c0'));
    c.line(16, 18, 16, 6, 0.8, hex('#c8a060'));
    c.fmt = 'ci8'; return c;
  });

  const checker = R.mat('checker', { tex: 'checker', texM: [1.6, 1.6], lum: 1.05 });
  const indent = R.mat('indent', { tex: 'indent', texM: [0.8, 0.4] });
  const carpet = R.mat('carpet', { tex: 'carpet', texM: [1.2, 1.2] });
  const cborder = R.mat('cborder', { tex: 'cborder', texM: [1.2, 0.6] });
  const panel = R.mat('panel', { tex: 'panel', texM: [1.0, 2.0] });
  const cloth = R.mat('cloth', { tex: 'cloth', texM: [1.4, 1.4] });
  const stars = R.mat('stars', { tex: 'stars', texM: [4, 4], ao: false });
  const book = R.mat('book', { tex: 'book', texM: [0.6, 0.3], cms: 2, cmt: 2 });
  const gstar = R.mat('gstar', { tex: 'gstar', texM: [1, 1], cms: 2, cmt: 2, layer: 'alpha', emit: 1.0, cull: false, ao: false });
  const board = R.mat('board', { tex: 'board', texM: [1, 1], cms: 2, cmt: 2 });
  const wood = R.mat('wood', { color: WOOD });
  const woodL = R.mat('woodL', { color: WOOD_L });
  const gold = R.mat('gold', { color: GOLD, lum: 1.2 });
  const goldD = R.mat('goldD', { color: GOLD_D });
  const red = R.mat('red', { color: RED });
  const velvet = R.mat('velvet', { color: hex('#a3202e') });
  const blueCloth = R.mat('blueCloth', { color: hex('#24398a') });
  const stone = R.mat('stone', { color: STONE });
  const bronze = R.mat('bronze', { color: hex('#a0743a'), lum: 1.1 });
  const bronzeD = R.mat('bronzeD', { color: hex('#6e4a22') });
  const celestial = R.mat('celestial', { color: hex('#2a4aa8') });
  const terrestrial = R.mat('terrestrial', { color: hex('#3c8a6a') });
  const wax = R.mat('wax', { color: hex('#f4ecd6'), emit: 0.95 });
  const flame = R.mat('flame', { color: hex('#ffd060'), emit: 1.0, ao: false });
  const shaft = R.mat('shaft', { color: hex('#3a3430') });
  const black = R.mat('black', { color: [6, 6, 8], emit: 1.0, ao: false });
  const plinth = R.mat('plinth', { color: hex('#e8e0cf') });

  // ---- the floor: the mosaic pavement with its border and a hole under the altar, carpet round it, bench steps
  const [px0, pz0, px1, pz1] = LODGE.pav;
  // pavement (visual) in cells, leaving the hole
  for (let x = px0; x < px1; x += 1) for (let z = pz0; z < pz1; z += 1) {
    const cx0 = x, cx1 = x + 1, cz0 = z, cz1 = z + 1;
    if (cx1 > -hole && cx0 < hole && cz1 > -hole && cz0 < hole) {
      // (the cells round the hole: the parts outside it)
      const parts = [[cx0, cz0, Math.min(cx1, -hole), cz1], [Math.max(cx0, hole), cz0, cx1, cz1], [Math.max(cx0, -hole), cz0, Math.min(cx1, hole), Math.min(cz1, -hole)], [Math.max(cx0, -hole), Math.max(cz0, hole), Math.min(cx1, hole), cz1]];
      for (const [a, b, c, d] of parts) if (c - a > 0.01 && d - b > 0.01) R.floorRect(checker, a, b, c, d, 0, 1, { col: null });
      continue;
    }
    R.floorRect(checker, cx0, cz0, cx1, cz1, 0, 1, { col: null });
  }
  // the pavement's collision: four rectangles round the hole
  const colRect = (a, b, c, d, y = 0) => R.colQuad('floor', [a, y, d], [c, y, d], [c, y, b], [a, y, b]);
  colRect(px0, pz0, -hole, pz1); colRect(hole, pz0, px1, pz1); colRect(-hole, pz0, hole, -hole); colRect(-hole, hole, hole, pz1);
  // the indented border (a band 0.4 m round the pavement, teeth pointing in)
  const bw = 0.4;
  const band = (ax, az, bx, bz, ox, oz) => {
    // a strip from a to b, its outer edge offset by (ox, oz); uv u along, v across
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.6));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const p = (t, o) => [ax + (bx - ax) * t + ox * o, 0, az + (bz - az) * t + oz * o];
      R.quad(indent, p(t0, 1), p(t1, 1), p(t1, 0), p(t0, 0), { uv: [[t0 * L, bw], [t1 * L, bw], [t1 * L, 0], [t0 * L, 0]] });
    }
  };
  // (the quads face up when the outer edge runs CCW seen from above; each side walked with the outside on its right)
  band(px1, pz0, px0, pz0, 0, -bw); band(px0, pz0, px0, pz1, -bw, 0); band(px0, pz1, px1, pz1, 0, bw); band(px1, pz1, px1, pz0, bw, 0);
  // corners
  for (const [cx, cz] of [[px0 - bw, pz0 - bw], [px1, pz0 - bw], [px0 - bw, pz1], [px1, pz1]]) R.floorRect(goldD, cx, cz, cx + bw, cz + bw, 0.0, 1, { col: null });
  colRect(px0 - bw, pz0 - bw, px1 + bw, pz0); colRect(px0 - bw, pz1, px1 + bw, pz1 + bw); colRect(px0 - bw, pz0, px0, pz1); colRect(px1, pz0, px1 + bw, pz1);
  // the carpet round it (to the bench steps and the daises), with a star border along the pavement
  const bz0 = z0 + 1.4, bz1 = z1 - 1.4, cx0 = x0 + 0.01, cx1 = x1 - 0.01;
  const Q = [px0 - bw, pz0 - bw, px1 + bw, pz1 + bw];
  const cRect = (a, b, c, d) => { if (c - a > 0.01 && d - b > 0.01) R.floorRect(carpet, a, b, c, d, 0, 1.2); };
  cRect(cx0, bz0, Q[0], bz1); cRect(Q[2], bz0, cx1, bz1); cRect(Q[0], bz0, Q[2], Q[1]); cRect(Q[0], Q[3], Q[2], bz1);
  // the star border: a band just outside the indented one (a decal over the carpet)
  const sb = 0.6, starB = R.mat('cborderD', { tex: 'cborder', texM: [1.2, 0.6], layer: 'decal' });
  const sband = (ax, az, bx, bz, ox, oz) => {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.2));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const p = (t, o) => [ax + (bx - ax) * t + ox * o, 0, az + (bz - az) * t + oz * o];
      R.quad(starB, p(t0, 1), p(t1, 1), p(t1, 0), p(t0, 0), { uv: [[t0 * L, sb], [t1 * L, sb], [t1 * L, 0], [t0 * L, 0]] });
    }
  };
  const g = 0.3;
  sband(Q[2] + g, Q[1] - g, Q[0] - g, Q[1] - g, 0, -sb); sband(Q[0] - g, Q[1] - g, Q[0] - g, Q[3] + g, -sb, 0); sband(Q[0] - g, Q[3] + g, Q[2] + g, Q[3] + g, 0, sb); sband(Q[2] + g, Q[3] + g, Q[2] + g, Q[1] - g, sb, 0);
  void cborder;

  // the bench steps along the north and south walls (0.3 m), red benches on them
  for (const [za, zb, face] of [[z0, bz0, 1], [bz1, z1, -1]]) {
    R.floorRect(carpet, x0, za, x1, zb, 0.3, 1.2);
    const ze = face > 0 ? zb : za;
    R.quad(woodL, [x0, 0, ze], [x1, 0, ze], [x1, 0.3, ze], [x0, 0.3, ze], { flip: face < 0 });
    R.colQuad('wall', ...(face > 0 ? [[x0, 0, ze], [x1, 0, ze], [x1, 0.3, ze], [x0, 0.3, ze]] : [[x1, 0, ze], [x0, 0, ze], [x0, 0.3, ze], [x1, 0.3, ze]]));
    for (const bx of [-7.5, -2.5, 4.5]) R.with(() => {
      R.translate(bx, 0.3, face > 0 ? z0 + 0.55 : z1 - 0.55); if (face < 0) R.rotateY(180);
      bench(R, { wood, cushion: red }, 3.6);
      R.colSolid(-1.8, 0, -0.3, 1.8, 0.47, 0.25);
    });
  }

  // ---- the east: a three-step dais, the Master's throne under a canopy, the blazing star with the G
  const ex0 = 8.6;
  for (let s = 0; s < 3; s++) {
    const xs = ex0 + s * 0.6, y = 0.25 * (s + 1), za = -3.6 + s * 0.3, zb = 3.6 - s * 0.3;
    R.floorRect(s === 2 ? carpet : woodL, xs, za, x1, zb, y, 1.2);
    R.quad(wood, [xs, y - 0.25, zb], [xs, y - 0.25, za], [xs, y, za], [xs, y, zb]);
    R.quad(wood, [x1, y - 0.25, zb], [xs, y - 0.25, zb], [xs, y, zb], [x1, y, zb]);
    R.quad(wood, [xs, y - 0.25, za], [x1, y - 0.25, za], [x1, y, za], [xs, y, za]);
    R.colPrism([[xs, za], [xs, zb], [x1, zb], [x1, za]], y - 0.25, y, { topKind: 'floor', top: false });
    // gold nosing
    box(R, goldD, xs - 0.03, y - 0.04, za, xs + 0.02, y + 0.005, zb, { skip: { bottom: true, e: true } });
  }
  const top = 0.75;
  R.with(() => {
    R.translate(10.9, top, 0); R.rotateY(90);   // (the chair's front +z -> west: rotateY(90) turns +z to -x)
    chair(R, { wood, cushion: velvet, gold }, { w: 0.95, d: 0.8, seatH: 0.55, backH: 2.0, crest: true });
    R.colSolid(-0.5, 0, -0.42, 0.5, 0.62, 0.42);
  });
  for (const zz of [-1.9, 1.9]) R.with(() => {
    R.translate(11.0, top, zz); R.rotateY(90);
    chair(R, { wood, cushion: velvet, gold }, { w: 0.7, d: 0.65, seatH: 0.5, backH: 1.45 });
    R.colSolid(-0.38, 0, -0.35, 0.38, 0.55, 0.35);
  });
  // the canopy: four gilded posts, a blue cloth roof with a gold fringe
  const cy0 = top, cy1 = 4.2;
  for (const [cx, cz] of [[9.9, -1.2], [9.9, 1.2], [11.8, -1.2], [11.8, 1.2]]) {
    R.with(() => { R.translate(cx, cy0, cz); prism(R, gold, 6, 0.07, 0, cy1 - cy0, { r1: 0.06, smooth: true }); });
    R.colPrism([[cx - 0.08, cz - 0.08], [cx - 0.08, cz + 0.08], [cx + 0.08, cz + 0.08], [cx + 0.08, cz - 0.08]], cy0, cy1, { top: false });
  }
  box(R, blueCloth, 9.75, cy1, -1.35, 11.95, cy1 + 0.35, 1.35);
  box(R, gold, 9.7, cy1 - 0.12, -1.4, 12.0, cy1, 1.4, { skip: { top: true } });
  R.with(() => { R.translate(10.85, cy1 + 0.35, 0); prism(R, blueCloth, 4, 1.6, 0, 0.7, { r1: 0.05, a0: 45 }); });
  // the blazing star on the east wall, high
  R.quad(gstar, [x1 - 0.05, 4.8, 1.3], [x1 - 0.05, 4.8, -1.3], [x1 - 0.05, 7.4, -1.3], [x1 - 0.05, 7.4, 1.3], { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] });
  R.light([10.6, 3.0, 0], [0.9, 0.7, 0.4], 6.5);
  R.light([11.2, 6.2, 0], [0.7, 0.6, 0.3], 4.5);
  // secretary and treasurer
  for (const [dz, rot] of [[-5.6, 0], [5.6, 180]]) R.with(() => {
    R.translate(6.6, 0, dz); R.rotateY(rot);
    desk(R, { wood, top: woodL, gold }, 1.6, 0.8, 0.8);
    R.colSolid(-0.85, 0, -0.45, 0.85, 0.8, 0.45);
    R.with(() => { R.translate(0, 0, 0.9); R.rotateY(180); chair(R, { wood, cushion: velvet, gold: null }, { w: 0.55, d: 0.5, backH: 1.05, arms: false }); });
    R.colSolid(-0.3, 0, 0.6, 0.3, 0.5, 1.2);
    R.with(() => { R.translate(0.45, 0.8, 0); candleStand(R, { gold, wax, flame }, 0.28); });
    R.light([0.45, 1.3, 0], [0.6, 0.42, 0.2], 3.0);
  });

  // ---- the west: the Senior Warden on two steps; the entrance (north-west) with Boaz and Jachin by it
  for (let s = 0; s < 2; s++) {
    const xs = x0 + 2.2 - s * 0.6, y = 0.25 * (s + 1), za = -1.6 + s * 0.3, zb = 1.6 - s * 0.3;
    R.floorRect(s === 1 ? carpet : woodL, x0, za, xs, zb, y, 1.2);
    R.quad(wood, [xs, y - 0.25, za], [xs, y - 0.25, zb], [xs, y, zb], [xs, y, za]);
    R.quad(wood, [x0, y - 0.25, za], [xs, y - 0.25, za], [xs, y, za], [x0, y, za]);
    R.quad(wood, [xs, y - 0.25, zb], [x0, y - 0.25, zb], [x0, y, zb], [xs, y, zb]);
    R.colPrism([[x0, za], [x0, zb], [xs, zb], [xs, za]], y - 0.25, y, { topKind: 'floor', top: false });
    box(R, goldD, xs - 0.02, y - 0.04, za, xs + 0.03, y + 0.005, zb, { skip: { bottom: true, w: true } });
  }
  R.with(() => { R.translate(x0 + 0.75, 0.5, 0); R.rotateY(-90); chair(R, { wood, cushion: velvet, gold }, { w: 0.8, d: 0.7, seatH: 0.52, backH: 1.7, crest: true }); R.colSolid(-0.42, 0, -0.38, 0.42, 0.6, 0.38); });
  R.with(() => { R.translate(x0 + 1.75, 0.5, -1.0); smallColumn(R, { stone, gold }, 1.0, 1); });
  R.with(() => { R.translate(x0 + 1.75, 0.5, 1.0); box(R, stone, -0.2, 0, -0.2, 0.2, 0.35, 0.2, { skip: { bottom: true } }); });  // the rough ashlar
  R.light([x0 + 1.6, 2.2, 0], [0.55, 0.42, 0.25], 4.0);
  // Boaz and Jachin flank the pavement's west end
  for (const [pz, globe] of [[-2.9, 'celestial'], [2.9, 'terrestrial']]) R.with(() => {
    R.translate(-8.0, 0, pz);
    greatPillar(R, { bronze, bronzeD, plinth, gold, globeMat: globe === 'celestial' ? celestial : terrestrial }, { r: 0.45, h: 5.6, globe });
    R.colPrism([[-0.75, -0.75], [-0.75, 0.75], [0.75, 0.75], [0.75, -0.75]], 0, 0.75, { topKind: 'floor' });
    R.colPrism([[-0.45, -0.45], [-0.45, 0.45], [0.45, 0.45], [0.45, -0.45]], 0.75, 7.5, { top: false });
  });
  // ---- the south: the Junior Warden on one step
  R.floorRect(woodL, -1.3, bz1 - 1.5, 1.3, bz1, 0.25, 1.2);
  R.quad(wood, [-1.3, 0, bz1 - 1.5], [1.3, 0, bz1 - 1.5], [1.3, 0.25, bz1 - 1.5], [-1.3, 0.25, bz1 - 1.5], { flip: true });
  R.colPrism([[-1.3, bz1 - 1.5], [-1.3, bz1], [1.3, bz1], [1.3, bz1 - 1.5]], 0, 0.25, { topKind: 'floor' });
  R.with(() => { R.translate(0, 0.25, bz1 - 0.6); R.rotateY(180); chair(R, { wood, cushion: velvet, gold }, { w: 0.8, d: 0.7, seatH: 0.5, backH: 1.6 }); R.colSolid(-0.42, 0, -0.38, 0.42, 0.58, 0.38); });
  R.with(() => { R.translate(-1.0, 0.25, bz1 - 1.15); smallColumn(R, { stone, gold }, 1.0, 2); });
  R.with(() => { R.translate(1.0, 0.25, bz1 - 1.15); box(R, plinth, -0.2, 0, -0.2, 0.2, 0.4, 0.2, { skip: { bottom: true } }); }); // the perfect ashlar
  R.with(() => { R.translate(9.0, top - 0.25 * 0, 2.9); smallColumn(R, { stone, gold }, 1.0, 0); });

  // ---- the three lesser lights round the altar (west, south, north-west); the altar itself is an object
  for (const [lx, lz] of [[-2.7, 0], [0, 1.9], [0, -1.9]]) R.with(() => {   // (the west one clear of the push: Mario stands between)
    R.translate(lx, 0, lz); candleStand(R, { gold, wax, flame }, 1.7);
    R.colPrism([[-0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0.2, -0.2]], 0, 2.0, { top: false });
    R.light([0, 2.1, 0], [0.55, 0.4, 0.2], 5.0);
  });
  // the scrape marks: the altar has been slid east before (the push's hint, e64t_props.c "Look at the floor...").
  // Grooves out of its east foot, fading east; a scuffed pale edge beside each. (A floor decal wound so (B-A)x(C-A)
  // points up.)
  const scrape = R.mat('scrape', { color: hex('#2a2018'), layer: 'xludecal', alpha: 170, ao: false });
  const scuff = R.mat('scuff', { color: hex('#fff4dc'), layer: 'xludecal', alpha: 90, ao: false });
  for (const [z, w, len] of [[-0.68, 0.05, 2.3], [-0.6, 0.03, 1.9], [-0.42, 0.04, 2.0], [0.42, 0.04, 2.2], [0.55, 0.03, 1.7], [0.68, 0.05, 2.4]]) {
    const xa = 0.7, xb = 0.85 + len;
    R.quad(scrape, [xa, 0, z - w], [xa, 0, z + w], [xb, 0, z + w * 0.3], [xb, 0, z - w * 0.3]);
    R.quad(scuff, [xa, 0, z + w], [xa, 0, z + w * 2.2], [xb - 0.4, 0, z + w * 0.8], [xb - 0.4, 0, z + w * 0.3]);
  }
  R.anchor('altar', [0, 0, 0], 0);
  // the hole under the altar: a dark stone shaft down to the party below
  const sh = hole;
  for (const [ax, az, bx, bz] of [[-sh, -sh, -sh, sh], [-sh, sh, sh, sh], [sh, sh, sh, -sh], [sh, -sh, -sh, -sh]]) R.wall(shaft, ax, az, bx, bz, -4, 0, 1.0);
  // (its bottom has collision: SM64 will not let Mario step off onto no floor at all; the fall warps first)
  R.floorRect(black, -sh, -sh, sh, sh, -4, 2);
  R.anchor('hole', [0, 0, 0], 0);

  // ---- the walls: oak wainscot, deep blue cloth, gilded pilasters and cornice, sconces, tracing boards
  const ring = [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
  const dado = 2.4, corn = 7.6;
  // (the west wall in three pieces: the entrance's opening between them, DOOR.z0..z1, DOOR.h high)
  const pieces = [];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % 4];
    if (i === 0) pieces.push([ax, az, bx, DOOR.z0, 0], [ax, DOOR.z0, bx, DOOR.z1, DOOR.h], [ax, DOOR.z1, bx, bz, 0]);
    else pieces.push([ax, az, bx, bz, 0]);
  }
  for (const [ax, az, bx, bz, y0] of pieces) {
    // (the bench steps raise the wall's foot along the north and south walls)
    if (y0 < dado) R.wall(panel, ax, az, bx, bz, y0, dado, 1.2, { col: null });
    R.wall(cloth, ax, az, bx, bz, Math.max(y0, dado), corn, 1.3, { col: null });
    R.wall(goldD, ax, az, bx, bz, corn, corn + 0.5, 3, { col: null });
    R.wall(cloth, ax, az, bx, bz, corn + 0.5, H, 2, { col: null });
    R.colWall(ax, az, bx, bz, y0, H);
  }
  // the dado's gold rail and the cornice's moulding
  for (const [ax, az, bx, bz, y0] of pieces) {
    const nx = -(bz - az), nz = bx - ax, L = Math.hypot(nx, nz), ox = (nx / L) * 0.06, oz = (nz / L) * 0.06;
    if (y0 > dado) continue;   // (the doorway: the rail stops at its jambs; the cornice runs over it, below)
    R.wall(gold, ax + ox, az + oz, bx + ox, bz + oz, dado - 0.05, dado + 0.05, 6, { col: null });
    R.quad(gold, [bx + ox, dado + 0.05, bz + oz], [ax + ox, dado + 0.05, az + oz], [ax, dado + 0.05, az], [bx, dado + 0.05, bz]);
  }
  for (let i = 0; i < 4; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % 4];
    const nx = -(bz - az), nz = bx - ax, L = Math.hypot(nx, nz), ox = (nx / L) * 0.06, oz = (nz / L) * 0.06;
    R.wall(goldD, ax + ox * 2, az + oz * 2, bx + ox * 2, bz + oz * 2, corn, corn + 0.18, 6, { col: null });
    R.quad(goldD, [ax + ox * 2, corn, az + oz * 2], [bx + ox * 2, corn, bz + oz * 2], [bx, corn, bz], [ax, corn, az]);
  }
  // pilasters every 4 m along the long walls (oak shaft, gilded capital), sconces between them
  for (const zw of [z0, z1]) for (let x = x0 + 4; x < x1; x += 4) R.with(() => {
    const s = zw === z0 ? 1 : -1;
    R.translate(x, 0, zw + s * 0.001);
    box(R, wood, -0.3, 0.3, Math.min(0, s * 0.18), 0.3, corn, Math.max(0, s * 0.18), { skip: { bottom: true, [s > 0 ? 'n' : 's']: true } });
    box(R, gold, -0.36, corn - 0.35, Math.min(0, s * 0.24), 0.36, corn, Math.max(0, s * 0.24), { skip: { [s > 0 ? 'n' : 's']: true } });
  });
  for (const zw of [z0, z1]) for (let x = x0 + 2; x < x1; x += 4) {
    const s = zw === z0 ? 1 : -1;
    R.with(() => {
      R.translate(x, 3.6, zw + s * 0.02);
      box(R, gold, -0.1, -0.15, Math.min(0, s * 0.06), 0.1, 0.15, Math.max(0, s * 0.06), { skip: { [s > 0 ? 'n' : 's']: true } });
      box(R, gold, -0.03, -0.03, Math.min(s * 0.06, s * 0.28), 0.03, 0.03, Math.max(s * 0.06, s * 0.28), {});
      R.translate(0, 0, s * 0.3); candleStand(R, { gold, wax, flame }, 0.1);
    });
    R.light([x, 3.9, zw + s * 0.5], [0.5, 0.34, 0.16], 4.2);
  }
  // tracing boards on the north wall and two paintings (between pilasters, above the dado)
  for (const bx of [-6, 2]) R.quad(board, [bx + 1, 3.2, z0 + 0.03], [bx - 1, 3.2, z0 + 0.03], [bx - 1, 5.2, z0 + 0.03], [bx + 1, 5.2, z0 + 0.03], { uv: [[1, 1], [0, 1], [0, 0], [1, 0]] });
  R.quad(board, [-2 - 1, 3.2, z1 - 0.03], [-2 + 1, 3.2, z1 - 0.03], [-2 + 1, 5.2, z1 - 0.03], [-2 - 1, 5.2, z1 - 0.03], { uv: [[1, 1], [0, 1], [0, 0], [1, 0]] });

  // the entrance: a double doorway in the west wall's north part. Its leaves are objects (MODEL_T_LEAF, hinged at
  // 'door' +- DOOR.w): they swing open on the daylight outside (the island: the landmark's door is the other side of
  // this one), Mario walks in, they shut behind him (e64t_props.c t_lodge_update)
  R.with(() => {
    R.translate(x0 + 0.02, 0, DOOR.zc);
    const w = DOOR.w, h = DOOR.h;
    for (const sz of [-1, 1]) box(R, woodL, 0, 0, sz > 0 ? w : -w - 0.15, 0.14, h + 0.2, sz > 0 ? w + 0.15 : -w, { skip: { w: true, bottom: true } });
    box(R, woodL, 0, h, -w - 0.15, 0.14, h + 0.2, w + 0.15, { skip: { w: true } });
    box(R, goldD, 0, h + 0.2, -w - 0.3, 0.2, h + 0.5, w + 0.3);
  });
  // outside it: a bright nook of daylight (unlit, warm white to sky blue) on a marble step: what the open door shows
  const day = R.mat('daylight', { color: [255, 246, 222], emit: true, shadow: false, cull: false });
  const sky = R.mat('daysky', { color: [196, 226, 255], emit: true, shadow: false, cull: false });
  const mar = R.mat('marble', { color: hex('#eeeae2') });
  const nx0 = x0 - DOOR.nook, nz0 = DOOR.z0 - 0.4, nz1 = DOOR.z1 + 0.4;
  R.floorRect(mar, nx0, nz0, x0, nz1, 0, 1.0);
  R.quad(sky, [nx0, 0, nz0], [nx0, 0, nz1], [nx0, DOOR.h + 0.6, nz1], [nx0, DOOR.h + 0.6, nz0]);
  R.quad(day, [x0, 0, nz0], [nx0, 0, nz0], [nx0, DOOR.h + 0.6, nz0], [x0, DOOR.h + 0.6, nz0]);
  R.quad(day, [nx0, 0, nz1], [x0, 0, nz1], [x0, DOOR.h + 0.6, nz1], [nx0, DOOR.h + 0.6, nz1]);
  R.quad(day, [nx0, DOOR.h + 0.6, nz0], [nx0, DOOR.h + 0.6, nz1], [x0, DOOR.h + 0.6, nz1], [x0, DOOR.h + 0.6, nz0]);
  R.colWall(nx0, nz0, nx0, nz1, 0, DOOR.h + 0.6);   // (facing into the nook: wound the other way it faced the void, temple_col_lint.py)
  R.colWall(x0, nz0, nx0, nz0, 0, DOOR.h + 0.6);
  R.colWall(nx0, nz1, x0, nz1, 0, DOOR.h + 0.6);
  R.anchor('door', [x0 + 0.1, 0, DOOR.zc], 0);
  R.anchor('entry', [x0 - DOOR.nook + 0.7, 0, DOOR.zc], 90);

  // ---- the ceiling: the starry canopy with a gold sun in the middle
  R.ceilRect(stars, x0, z0, x1, z1, H, 3);
  R.with(() => { R.translate(0, H - 0.02, 0); R.scale(1, -1, 1); prism(R, gold, 16, 1.2, 0, 0.02, { top: gold }); });
  R.with(() => { R.translate(0, H - 0.03, 0); R.scale(1, -1, 1); for (let k = 0; k < 16; k++) R.with(() => { R.rotateY(k * 22.5); R.quad(goldD, [1.2, 0, -0.12], [1.2, 0, 0.12], [2.0, 0, 0], [2.0, 0, 0], {}); }); });

  // the light: a warm glow over the pavement (a chandelier is implied), candle pools, a cool fill
  R.light([0, 6.5, 0], [0.6, 0.5, 0.36], 12);
  R.light([-5, 5.5, 0], [0.2, 0.18, 0.15], 8);
  R.light([5, 5.5, 0], [0.22, 0.2, 0.16], 8);
  void lathe; void dome; void book;
  return R;
}
