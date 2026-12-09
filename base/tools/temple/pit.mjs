// Area 5, MOLOCH'S PIT: a ritual cavern under the island (docs/knowledge/landmarks/lsj_temple_easter_egg.md). Metres;
// x east, z south, the arena's centre at the origin. Mario comes in by the south arch (z 20, facing north); the bronze
// idol sits on its throne at the north end (boss anchor z -16) until it wakes. N64 fantasy horror only: red light,
// fire, bone and skull piles, dark red pools, chains, a ritual circle -- no corpses.
// Gameplay (e64t_boss.c): the floor is FLAT at y 0 out to r 22 (the boss walks at y 0, charges out to r 17.7; the
// camera keeps inside r 22.5); a rocky rim rises from r 22 to the cavern wall at r 24.
import { Room } from './kit.mjs';
import { FLESH_S, FLESH_BACK } from './gore.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe, dome, beam, grid } from '../../../tools/landmarks/lib/shapes.mjs';

export const PIT = { rFlat: 22, rWall: 24, rimY: 1.2, top: 18, moat: [19.15, 19.7], circle: [6.2, 6.9], throneZ: -16 };

const BASALT = hex('#3a302c'), ROCK = hex('#7a4430'), ROCK_D = hex('#2a1612'), BONE = hex('#d6caa6'), BLOOD = hex('#4a0608');
const BRONZE = hex('#9a6830'), BRONZE_D = hex('#4e321a'), VERDI = hex('#4f8f78'), GOLD = hex('#d8a040');

export function buildPit() {
  const { rFlat, rWall, rimY, top, moat, circle, throneZ } = PIT;
  const R = new Room('pit', { ambTop: [0.46, 0.2, 0.15], ambBottom: [0.3, 0.1, 0.07], aoDist: 1.5, aoMin: 0.45 });
  const N = noise2(41), r = rng(5);

  // ---- textures
  R.tex('basalt', () => {
    // big dark flagstones, hairline cracks with a faint ember glow in them
    const c = new Canvas(32, 32, BASALT), Nn = noise2(8);
    c.map((x, y, p) => scale(p, 0.8 + 0.3 * Nn(x / 3, y / 3)));
    c.ashlar(16, 16, 0.55, { seed: 4, vary: 0.12, offset: 0.5 });
    c.line(3, 20, 12, 27, 0.6, hex('#8a2a10')); c.line(12, 27, 15, 31, 0.5, hex('#6a200c'));
    c.line(20, 4, 27, 9, 0.5, hex('#7a2410'));
    c.fmt = 'ci8'; return c;
  });
  R.tex('rock', () => {
    // the cavern: lumpy red-brown rock, dark pockets, soot higher up
    const c = new Canvas(32, 32, ROCK), Nn = noise2(12);
    c.map((x, y, p) => { const a = Nn(x / 4, y / 4), b = Nn(x / 1.5, y / 1.5); return scale(mix(p, ROCK_D, a > 0.6 ? 0.6 : 0), 0.75 + 0.4 * b); });
    c.fmt = 'ci8'; return c;
  });
  R.tex('lava', () => {
    // molten rock: bright cells, dark crust veins (scrolled + its colour breathing: dyn 'lava')
    const c = new Canvas(32, 32, hex('#ffb030')), Nn = noise2(19);
    c.map((x, y, p) => { const v = Nn(x / 3, y / 3) + 0.5 * Nn(x / 1.5, y / 1.5); return v < 0.55 ? mix(p, hex('#3a0a04'), 0.85) : v < 0.75 ? mix(p, hex('#e04010'), 0.6) : p; });
    c.fmt = 'ci8'; return c;
  });
  R.tex('runes', () => {
    // the ritual ring's band: invented glyphs between two lines (no real-world script), cut out
    const c = new Canvas(64, 16, hex('#ffd090'));
    const keep = new Uint8Array(64 * 16), rr = rng(23);
    const dot = (x, y) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && x < 64 && y >= 0 && y < 16) keep[y * 64 + x] = 1; };
    const ln = (x0, y0, x1, y1) => { for (let t = 0; t <= 1; t += 0.05) dot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); };
    for (let x = 0; x < 64; x++) { dot(x, 1); dot(x, 14); }
    for (let g = 0; g < 8; g++) {
      const x0 = g * 8 + 2;
      ln(x0, 4, x0, 11);
      const k = Math.floor(rr() * 4);
      if (k === 0) { ln(x0, 4, x0 + 4, 7); ln(x0 + 4, 7, x0, 11); }
      if (k === 1) { ln(x0, 7, x0 + 4, 4); ln(x0, 7, x0 + 4, 11); }
      if (k === 2) { ln(x0 + 4, 4, x0 + 4, 11); ln(x0, 7, x0 + 4, 7); }
      if (k === 3) { ln(x0, 4, x0 + 4, 4); ln(x0 + 2, 4, x0 + 2, 11); ln(x0 + 4, 11, x0, 11); }
    }
    c.cut((x, y) => !keep[Math.floor(y) * 64 + Math.floor(x)]);
    c.fmt = 'ci4'; return c;
  });
  R.tex('bones', () => {
    // a heap of bones and skulls: pale shapes over a dark gap
    const c = new Canvas(32, 32, hex('#2a1a12')), rr = rng(3);
    for (let k = 0; k < 26; k++) {
      const x = rr() * 32, y = rr() * 32, a = rr() * Math.PI, l = 3 + rr() * 5, col = scale(BONE, 0.75 + rr() * 0.3);
      c.line(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 1.1, col);
      c.ellipse(x, y, 1.1, 1.1, col); c.ellipse(x + Math.cos(a) * l, y + Math.sin(a) * l, 1.1, 1.1, col);
    }
    for (let k = 0; k < 4; k++) {
      const x = 4 + rr() * 24, y = 4 + rr() * 24;
      c.ellipse(x, y, 3, 2.6, BONE); c.ellipse(x - 1.1, y, 0.8, 0.8, hex('#140c08')); c.ellipse(x + 1.1, y, 0.8, 0.8, hex('#140c08'));
    }
    c.fmt = 'ci8'; return c;
  });
  R.tex('chain', () => {
    // a hanging chain's links seen from the side (cut out)
    const c = new Canvas(8, 32, hex('#9a8a78'));
    const keep = new Uint8Array(8 * 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 8; x++) {
      const k = Math.floor(y / 8), yy = (y % 8) - 3.5, xx = x - 3.5;
      const d = k % 2 ? Math.abs(xx) < 1 : Math.abs(Math.hypot(xx / 3.2, yy / 3.8) - 0.75) < 0.25;
      if (d) keep[y * 8 + x] = 1;
    }
    c.map((x, y, p) => scale(p, 0.8 + 0.4 * ((x + y) % 3 === 0 ? 1 : 0)));
    c.cut((x, y) => !keep[Math.floor(y) * 8 + Math.floor(x)]);
    c.fmt = 'ci4'; return c;
  });
  R.tex('bronze', () => {
    // cast bronze: warm metal, dark patina mottling, green verdigris streaks running down
    const c = new Canvas(32, 32, BRONZE), Nn = noise2(29);
    c.map((x, y, p) => {
      const m = Nn(x / 3, y / 3), s = Nn(x / 1.2, y / 9) + 0.3 * Nn(x / 4, y / 4);
      let q = mix(p, BRONZE_D, m > 0.55 ? (m - 0.55) * 2 : 0);
      if (s > 0.78) q = mix(q, VERDI, Math.min(0.8, (s - 0.78) * 4));
      return scale(q, 0.92 + 0.12 * Nn(x, y));
    });
    c.fmt = 'ci8'; return c;
  });

  const basalt = R.mat('basalt', { tex: 'basalt', texM: [3, 3] });
  const rock = R.mat('rock', { tex: 'rock', texM: [3, 3] });
  const lava = R.mat('lava', { tex: 'lava', texM: [1.5, 1.5], emit: true, dyn: 'lava', scroll: 'lava', dynInit: [255, 120, 40, 255], ao: false });
  const runes = R.mat('runes', { tex: 'runes', texM: [3.2, 0.8], layer: 'alpha', emit: true, dyn: 'rune', dynInit: [255, 80, 20, 255], ao: false, cmt: 2 });
  const runeLine = R.mat('runeLine', { color: [255, 255, 255], emit: true, dyn: 'rune', layer: 'decal', ao: false });
  const bones = R.mat('bones', { tex: 'bones', texM: [1.4, 1.4] });
  const chain = R.mat('chain', { tex: 'chain', texM: [0.25, 1.0], layer: 'alpha', cull: false, cms: 2 });
  const bronze = R.mat('bronze', { tex: 'bronze', texM: [1.6, 1.6], lum: 1.15 });
  const bronzeD = R.mat('bronzeD', { color: BRONZE_D });
  const gold = R.mat('gold', { color: GOLD, lum: 1.2 });
  const bone = R.mat('bone', { color: BONE });
  const black = R.mat('black', { color: [6, 3, 3], emit: 1.0, ao: false });
  const pool = R.mat('pool', { color: BLOOD, layer: 'decal', lum: 1.5 });
  const poolHi = R.mat('poolHi', { color: hex('#7a1014'), layer: 'decal', emit: 0.9, ao: false });
  const ember = R.mat('ember', { color: [255, 255, 255], emit: true, dyn: 'lava' });
  const stoneD = R.mat('stoneD', { color: hex('#2e2420') });

  // ---- the floor: rings of basalt out to the moat, the moat of fire-cracks, basalt again to r 22, the rim's slope
  const SEG = 32;
  const ang = (i) => (-i / SEG) * Math.PI * 2;
  const ring = (mat, r0, r1, y0, y1, nr = 1) => grid(R, mat, (u, v) => {
    const a = ang(u * SEG), rr = r0 + (r1 - r0) * v, y = y0 + (y1 - y0) * v;
    const p = [Math.cos(a) * rr, y, Math.sin(a) * rr];
    return { p, uv: [p[0], p[2]] };
  }, SEG, nr, { outward: [0, 1, 0] });
  // (the centre: a dark disc of the circle's stone, then rings)
  ring(stoneD, 0.01, 1.2, 0, 0, 1);
  ring(basalt, 1.2, circle[0], 0, 0, 3);
  ring(basalt, circle[0], circle[1], 0, 0, 1);
  ring(basalt, circle[1], moat[0], 0, 0, 6);
  ring(lava, moat[0], moat[1], 0, 0, 1);
  ring(basalt, moat[1], rFlat, 0, 0, 1);
  // the rim: lumpy rock rising to the wall's foot
  grid(R, rock, (u, v) => {
    const a = ang(u * SEG), i = Math.round(u * SEG) % SEG;
    const rr = rFlat + (rWall - rFlat) * v, y = rimY * v * v + (v > 0 && v < 1 ? 0.25 * N(i * 0.9, v * 3) : 0);
    return { p: [Math.cos(a) * rr, y, Math.sin(a) * rr], uv: [a * rr, rr] };
  }, SEG, 2, { outward: [0, 1, 0] });
  // the floor's collision: sectors out to r 22, the rim's slope to the wall
  for (let i = 0; i < SEG; i++) {
    const a = ang(i), b = ang(i + 1);
    const P = (rr, aa, y = 0) => [Math.cos(aa) * rr, y, Math.sin(aa) * rr];
    R.colTri('floor', [0, 0, 0], P(rFlat, a), P(rFlat, b));
    R.colQuad('floor', P(rFlat, a), P(rWall, a, rimY), P(rWall, b, rimY), P(rFlat, b));
    R.colQuad('wall', P(rWall, b, rimY - 0.5), P(rWall, a, rimY - 0.5), P(rWall, a, 13), P(rWall, b, 13));
  }

  // ---- the cavern: a lumpy dome from the wall's foot (r 24) to the crown (18 m), soot-dark higher up
  const prof = [[rWall, rimY], [rWall + 0.5, 3.5], [rWall + 0.2, 6.5], [rWall - 1.0, 9.5], [rWall - 3.5, 12.5], [rWall - 8, 15], [rWall - 14, 17], [0.01, top]];
  grid(R, rock, (u, v) => {
    const k = Math.round(v * (prof.length - 1)), [pr, py] = prof[k], i = Math.round(u * SEG) % SEG;
    const a = ang(u * SEG), bump = k > 0 && k < prof.length - 1 ? 1 + 0.07 * (N(i * 0.8, k * 1.3) - 0.5) * 2 : 1;
    const rr = pr * bump, y = py + (k > 0 && k < prof.length - 1 ? 0.6 * (N(i * 1.7, k) - 0.5) : 0);
    const dark = 1 - Math.min(0.4, Math.max(0, (py - 8) / 20));
    return { p: [Math.cos(a) * rr, y, Math.sin(a) * rr], uv: [a * rWall, -py], c: scale([255, 255, 255], dark) };
  }, SEG, prof.length - 1, { outward: (p) => [-p[0], 6 - p[1], -p[2]] });
  // stalactites hanging from the vault
  for (let k = 0; k < 22; k++) {
    const a = r() * Math.PI * 2, rr = 4 + r() * 16, h = 1.5 + r() * 3.5;
    const y = Math.min(top - 0.5, top - (rr / rWall) ** 2 * 8) + 0.3;
    R.with(() => { R.translate(Math.cos(a) * rr, y, Math.sin(a) * rr); R.scale(1, -1, 1); prism(R, rock, 5, 0.35 + r() * 0.5, 0, h, { r1: 0.02, a0: r() * 72 }); });
  }

  // ---- pillars half sunk in the wall, a fire bowl on each (their glow), every 45 degrees but the entry and throne
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2, x = Math.cos(a) * (rWall + 0.4), z = Math.sin(a) * (rWall + 0.4);
    R.with(() => {
      R.translate(x, rimY - 0.3, z);
      prism(R, rock, 6, 1.3, 0, 1.0, { r1: 1.1, a0: k * 11 });
      prism(R, rock, 6, 1.0, 1.0, 9.5, { r1: 0.85, a0: k * 11 + 5 });
      prism(R, rock, 6, 0.85, 9.5, 11.5, { r1: 1.6, a0: k * 11 });
    });
    const bx = Math.cos(a) * (rWall - 0.6), bz = Math.sin(a) * (rWall - 0.6);
    R.with(() => {
      R.translate(bx, 3.2, bz);
      lathe(R, bronzeD, [[0.05, -0.5], [0.55, -0.05], [0.6, 0.0]], { segs: 6 });
      prism(R, ember, 6, 0.52, -0.02, 0.0, { r1: 0.5, top: ember });
      beam(R, bronzeD, [0, -0.45, 0], [Math.cos(a) * 0.8, -1.0, Math.sin(a) * 0.8], 0.06);
    });
    R.light([bx, 4.0, bz], [1.0, 0.5, 0.15], 9.5);
  }

  // ---- the moat's glow, the circle's: point lights low over them
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; R.light([Math.cos(a) * 19.5, 0.6, Math.sin(a) * 19.5], [0.5, 0.16, 0.04], 5.5); }
  R.light([0, 0.8, 0], [0.55, 0.14, 0.05], 8);
  R.light([0, 9, 0], [0.22, 0.08, 0.06], 22);
  // the braziers' fires (the braziers are objects: brazier1..4)
  for (const [x, z] of [[-8, -6], [8, -6], [-8, 6], [8, 6]]) R.light([x, 2.2, z], [0.75, 0.38, 0.12], 8.5);

  // ---- the ritual circle: a rune band, an inner ring, a seven-pointed star of glowing lines, the dark centre
  {
    const [c0, c1] = circle, n = 28;
    for (let i = 0; i < n; i++) {
      const a = (-i / n) * Math.PI * 2, b = (-(i + 1) / n) * Math.PI * 2;
      const P = (rr, aa) => [Math.cos(aa) * rr, 0.012, Math.sin(aa) * rr];
      const L = ((2 * Math.PI * c1) / n);
      R.quad(runes, P(c1, a), P(c1, b), P(c0, b), P(c0, a), { uv: [[i * L, 0], [(i + 1) * L, 0], [(i + 1) * L, 0.8], [i * L, 0.8]] });
    }
    const line = (p, q, w) => {
      const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz), ox = (-dz / l) * w, oz = (dx / l) * w;
      const A = [p[0] + ox, 0.015, p[1] + oz], B = [q[0] + ox, 0.015, q[1] + oz], C = [q[0] - ox, 0.015, q[1] - oz], D = [p[0] - ox, 0.015, p[1] - oz];
      const ux = B[0] - A[0], uz = B[2] - A[2], vx = C[0] - A[0], vz = C[2] - A[2];
      if (uz * vx - ux * vz > 0) R.quad(runeLine, A, B, C, D); else R.quad(runeLine, D, C, B, A);
    };
    const pts = []; for (let k = 0; k < 7; k++) { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 7; pts.push([Math.cos(a) * c0 * 0.98, Math.sin(a) * c0 * 0.98]); }
    for (let k = 0; k < 7; k++) line(pts[k], pts[(k + 3) % 7], 0.13);
    for (let k = 0; k < 40; k++) { const a = (k / 40) * Math.PI * 2, b = ((k + 1) / 40) * Math.PI * 2; line([Math.cos(a) * 2.6, Math.sin(a) * 2.6], [Math.cos(b) * 2.6, Math.sin(b) * 2.6], 0.07); }
    for (let k = 0; k < 40; k++) { const a = (k / 40) * Math.PI * 2, b = ((k + 1) / 40) * Math.PI * 2; line([Math.cos(a) * c1 * 1.03, Math.sin(a) * c1 * 1.03], [Math.cos(b) * c1 * 1.03, Math.sin(b) * c1 * 1.03], 0.05); }
  }
  R.anchor('centre', [0, 0, 0]);

  // ---- the throne: a bronze seat under the idol, a tall back with a horned crest, armrests ending in bull heads
  R.with(() => {
    R.translate(0, 0, throneZ);
    // the plinth and the seat (seat top 1.3 m: the seated idol's hips rest on it)
    box(R, stoneD, -2.9, 0, -2.3, 2.9, 0.35, 0.9, { skip: { bottom: true } });
    box(R, bronze, -1.9, 0.35, -1.0, 1.9, 1.3, 0.6, { skip: { bottom: true } });
    box(R, gold, -1.95, 1.22, 0.55, 1.95, 1.34, 0.66, {});
    // the back: a tall slab with ribs, flaring at the top into a horned crest
    box(R, bronze, -2.0, 0.35, -1.9, 2.0, 5.2, -1.1, { skip: { bottom: true } });
    for (const x of [-1.3, 0, 1.3]) box(R, bronzeD, x - 0.12, 1.3, -1.15, x + 0.12, 5.0, -1.0, { skip: { n: true, bottom: true } });
    box(R, gold, -2.15, 5.2, -2.0, 2.15, 5.55, -1.0, {});
    R.with(() => {
      R.translate(0, 5.55, -1.5);
      lump(R, bronze, 0, 0.5, 0, 1.2, 0.7, 0.5);
      for (const s of [-1, 1]) {
        const pts = [];
        for (let k = 0; k <= 6; k++) { const t = k / 6; pts.push([s * (0.9 + 2.0 * t), 0.7 + 0.4 * t + 1.9 * t * t, 0.1 * t]); }
        for (let k = 0; k < 6; k++) beam(R, gold, pts[k], pts[k + 1], 0.32 * (1 - k / 7), 0.32 * (1 - (k + 1) / 7), { ends: k === 5 });
      }
    });
    // the armrests: blocks ending in small bull heads facing the arena
    for (const s of [-1, 1]) R.with(() => {
      R.translate(s * 2.3, 0, 0);
      box(R, bronze, -0.4, 0.35, -1.9, 0.4, 2.4, 0.4, { skip: { bottom: true } });
      box(R, gold, -0.45, 2.4, -1.95, 0.45, 2.55, 0.55, {});
      lump(R, bronze, 0, 2.9, 0.4, 0.42, 0.38, 0.4);
      R.with(() => { R.translate(0, 2.8, 0.65); R.rotateX(80); lathe(R, bronze, [[0.26, 0], [0.24, 0.3], [0.0, 0.32]], { segs: 6 }); });
      for (const h of [-1, 1]) beam(R, bone, [h * 0.3, 3.1, 0.4], [h * 0.75, 3.55, 0.55], 0.09, 0.02, { ends: true });
      R.with(() => { R.translate(0, 2.95, 0.72); box(R, black, -0.18, 0, 0, -0.08, 0.07, 0.02); box(R, black, 0.08, 0, 0, 0.18, 0.07, 0.02); });
    });
    // the furnace glow on the throne's foot (the idol's belly lights it)
    R.light([0, 2.6, 2.4], [1.0, 0.45, 0.12], 7.5);
    R.light([0, 6, 3.5], [0.35, 0.12, 0.06], 9);
    // collision: plinth, seat, back, arms
    R.colSolid(-2.9, 0, -2.3, 2.9, 0.35, 0.9);
    R.colSolid(-1.9, 0.35, -1.0, 1.9, 1.3, 0.6);
    R.colSolid(-2.0, 0.35, -1.9, 2.0, 5.55, -1.0);
    for (const s of [-1, 1]) R.colSolid(s * 2.3 - 0.45, 0.35, -1.95, s * 2.3 + 0.45, 2.55, 0.55);
  });
  R.anchor('boss', [0, 0, throneZ], 0);
  // chains from the vault to the throne's crest (it was bound), and hanging round the walls
  const hang = (x, y0, z, len) => {
    for (const rot of [0, 90]) R.with(() => {
      R.translate(x, y0, z); R.rotateY(rot + x * 13);
      R.quad(chain, [-0.12, -len, 0], [0.12, -len, 0], [0.12, 0, 0], [-0.12, 0, 0], { uv: [[0, len], [0.25, len], [0.25, 0], [0, 0]] });
    });
  };
  for (let k = 0; k < 14; k++) {
    const a = ((k + 0.25) / 14) * Math.PI * 2, rr = 20.5 + r() * 2.5, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    if (Math.abs(x) < 4 && z > 15) continue; // (not in front of the entry)
    const yTop = 12.5 - (rr - 20) * 0.5;
    hang(x, yTop, z, 4 + r() * 5);
  }
  const slant = (p, q) => {
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], L = Math.hypot(...d);
    for (const s of [[1, 0, 0], [0, 0, 1]]) {
      const w = [s[0] * 0.13, 0, s[2] * 0.13];
      R.quad(chain, [p[0] - w[0], p[1], p[2] - w[2]], [p[0] + w[0], p[1], p[2] + w[2]], [q[0] + w[0], q[1], q[2] + w[2]], [q[0] - w[0], q[1], q[2] - w[2]], { uv: [[0, 0], [0.25, 0], [0.25, L], [0, L]] });
    }
  };
  slant([-3.6, 16.2, throneZ - 5], [-3.0, 9.2, throneZ - 1.5]);
  slant([3.6, 16.2, throneZ - 5], [3.0, 9.2, throneZ - 1.5]);
  slant([-9, 15.2, throneZ + 2], [-2.4, 3.0, throneZ]);
  slant([9, 15.2, throneZ + 2], [2.4, 3.0, throneZ]);

  // ---- bone piles and dark pools round the rim (outside the arena), skulls on the heaps
  const skull = (x, y, z, s, yaw) => R.with(() => {
    R.translate(x, y, z); R.rotateY(yaw); R.scale(s, s, s);
    lathe(R, bone, [[0.0, 0.0], [0.16, 0.05], [0.16, 0.18], [0.0, 0.3]], { segs: 5 });
    box(R, bone, -0.09, 0.0, 0.05, 0.09, 0.08, 0.2, { skip: { bottom: true, n: true } });
    R.quad(black, [-0.11, 0.11, 0.163], [-0.03, 0.11, 0.166], [-0.03, 0.18, 0.158], [-0.11, 0.18, 0.153]);
    R.quad(black, [0.03, 0.11, 0.166], [0.11, 0.11, 0.163], [0.11, 0.18, 0.153], [0.03, 0.18, 0.158]);
  });
  const heap = (x, z, s) => {
    const y = 0;
    R.with(() => { R.translate(x, y, z); R.scale(s, s * 0.55, s); dome(R, bones, 1, 1, 0, { segs: 8, rings: 3 }); });
    for (let k = 0; k < 2; k++) {
      const a = r() * Math.PI * 2, d = r() * s * 0.6;
      skull(x + Math.cos(a) * d, y + s * 0.55 * Math.sqrt(1 - (d / s) ** 2) - 0.08, z + Math.sin(a) * d, 0.9 + r() * 0.6, r() * 360);
    }
    for (let k = 0; k < 3; k++) { const a = r() * Math.PI * 2, d = s * (0.8 + r() * 0.4); R.with(() => { R.translate(x + Math.cos(a) * d, 0.04, z + Math.sin(a) * d); R.rotateY(r() * 180); box(R, bone, -0.04, -0.04, -0.35, 0.04, 0.04, 0.35, { skip: { bottom: true, n: true, s: true } }); }); }
  };
  const pools = [];
  for (let k = 0; k < 10; k++) {
    const a = ((k + 0.5) / 10) * Math.PI * 2, rr = 21.6 + r() * 1.2, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    if (Math.abs(x) < 4.5 && z > 15) continue;           // (the entry)
    if (Math.abs(x) < 5 && z < -15) continue;            // (the throne)
    heap(x, z, 1.3 + r() * 1.2);
    if (k % 3 === 0) pools.push([Math.cos(a + 0.22) * 21.2, Math.sin(a + 0.22) * 21.2]);
  }
  // ---- the demon lair (gore.mjs objects: their anchors; docs/knowledge/engineering/temple.md "The lair"): skeletons
  // shackled to the wall between the pillars (not over the entry or behind the throne), blood run down the rock under
  // them; flesh mounds grown over six pillars' feet, a pool before each; cages and hung skeletons swinging from the
  // vault between them. (yaw: the object's +z to the pit's middle)
  void FLESH_S;
  const faceIn = (a) => (Math.atan2(-Math.cos(a), -Math.sin(a)) * 180) / Math.PI;
  // the cavern wall's column i (the dome grid's vertices), ring k: [r, y]
  const wallRing = (i, k) => {
    const [pr, py] = prof[k], inner = k > 0 && k < prof.length - 1;
    return [pr * (inner ? 1 + 0.07 * (N(i * 0.8, k * 1.3) - 0.5) * 2 : 1), py + (inner ? 0.6 * (N(i * 1.7, k) - 0.5) : 0)];
  };
  const wallR = (i, y) => {
    for (let k = 0; k < 3; k++) {
      const [r0, y0] = wallRing(i, k), [r1, y1] = wallRing(i, k + 1);
      if (y <= y1 || k === 2) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
    }
    return rWall;
  };
  const drip = R.mat('drip', { color: hex('#9a1420'), lum: 1.6 });
  const dripD = R.mat('dripD', { color: hex('#5a080e'), emit: 0.9, ao: false });
  const skelAng = [0, 45, 135, 180, 225, 315];
  skelAng.forEach((deg, n) => {
    const a = (deg * Math.PI) / 180, i = Math.round(((-a / (2 * Math.PI)) * SEG + 4 * SEG)) % SEG;
    // (drawn x1.7: bhvE64tSway's BPARAM2 -- giant demon-knights' bones, a 3.5 m drop under the shackles)
    const rs = Math.min(wallR(i, 2.6), wallR(i, 4.3), wallR(i, 6.0)) - 0.6, ys = 6.1;
    R.anchor(`skel${n + 1}`, [Math.cos(a) * rs, ys, Math.sin(a) * rs], faceIn(a));
    // the runs: from behind the hanging body down to the rim, a hand's breadth off the rock, thinning, a drop at the end
    const tx = -Math.sin(a), tz = Math.cos(a);
    [[-0.3, 5.6, 1.25, 0.13], [0.08, 6.0, 1.6, 0.1], [0.4, 5.3, 2.2, 0.09]].forEach(([off, y0, y1, w]) => {
      const steps = 5, P = (y, o) => { const rr = wallR(i, y) - 0.1; return [Math.cos(a) * rr + tx * o, y, Math.sin(a) * rr + tz * o]; };
      for (let q = 0; q < steps; q++) {
        const ya = y0 + ((y1 - y0) * q) / steps, yb = y0 + ((y1 - y0) * (q + 1)) / steps, wa = w * (1 - 0.4 * (q / steps)), wb = w * (1 - 0.4 * ((q + 1) / steps));
        R.quad(q % 2 ? dripD : drip, P(yb, off - wb), P(yb, off + wb), P(ya, off + wa), P(ya, off - wa));
      }
      const pe = P(y1, off), dw = w * 1.3;
      R.quad(dripD, [pe[0] - tx * dw, y1 - 0.12, pe[2] - tz * dw], [pe[0] + tx * dw, y1 - 0.12, pe[2] + tz * dw], [pe[0] + tx * dw, y1 + 0.02, pe[2] + tz * dw], [pe[0] - tx * dw, y1 + 0.02, pe[2] - tz * dw]);
    });
  });
  // the flesh mounds: their front on the rim's foot, grown back into the pillar; collision round the mass
  [22.5, 157.5, 202.5, 247.5, 292.5, 337.5].forEach((deg, n) => {
    const a = (deg * Math.PI) / 180, rf = rWall + 0.4 - FLESH_BACK;
    R.anchor(`flesh${n + 1}`, [Math.cos(a) * rf, 0.3, Math.sin(a) * rf], faceIn(a));
    pools.push([Math.cos(a) * 21.2, Math.sin(a) * 21.2]);
    const cx = Math.cos(a) * 23.0, cz = Math.sin(a) * 23.0, ring = [];
    for (let k = 0; k < 6; k++) { const b = (-k / 6) * Math.PI * 2; ring.push([cx + Math.cos(b) * 1.9, cz + Math.sin(b) * 1.9]); }
    R.colPrism(ring, 0, 2.2, { top: true });
  });
  // the cages and the hung, between the pillars (beside the skeletons), the chain's top in the vault's rock
  [236.25, 303.75, 11.25, 168.75].forEach((deg, n) => {
    const a = (deg * Math.PI) / 180, rh = 22.6;
    R.anchor(`hang${n + 1}`, [Math.cos(a) * rh, 10.3, Math.sin(a) * rh], faceIn(a));
  });

  for (const [x, z] of pools) {
    const n = 10, rx = 1.2 + r() * 0.6, rz = 0.8 + r() * 0.4, rot = r() * Math.PI;
    const P = (k, s) => { const a = (k / n) * Math.PI * 2; const ex = Math.cos(a) * rx * s * (1 + 0.15 * Math.sin(a * 3)), ez = Math.sin(a) * rz * s; return [x + ex * Math.cos(rot) - ez * Math.sin(rot), 0.012, z + ex * Math.sin(rot) + ez * Math.cos(rot)]; };
    for (let k = 0; k < n; k++) R.tri(pool, { p: [x, 0.012, z] }, { p: P(k + 1, 1) }, { p: P(k, 1) });
    for (let k = 0; k < n; k += 3) R.tri(poolHi, { p: [x + 0.1, 0.014, z] }, { p: P(k + 1, 0.45) }, { p: P(k, 0.45) });
  }

  // ---- the way in: a dark arch in the south wall, steps going up into it
  R.with(() => {
    const z = rWall - 0.2, AW = 1.6, AH = 3.0;
    R.translate(0, rimY, z);
    // the opening: darkness, a frame of rough voussoirs round it
    R.quad(black, [AW, -rimY, 0.05], [-AW, -rimY, 0.05], [-AW, AH + AW, 0.05], [AW, AH + AW, 0.05]);
    for (let k = 0; k <= 9; k++) {
      const a = Math.PI * (k / 9), x = Math.cos(a) * (AW + 0.3), y = AH + Math.sin(a) * (AW + 0.3);
      R.with(() => { R.translate(x, y, 0); R.rotateZ((a * 180) / Math.PI - 90); box(R, rock, -0.3, -0.35, -0.4, 0.3, 0.35, 0.3); });
    }
    for (const s of [-1, 1]) box(R, rock, s * AW - (s > 0 ? 0 : 0.6), -rimY, -0.4, s * AW + (s > 0 ? 0.6 : 0), AH, 0.3);
    for (let k = 0; k < 4; k++) box(R, stoneD, -AW, -rimY + k * 0.3, -1.6 + k * 0.45, AW, -rimY + (k + 1) * 0.3, 0.05, { skip: { bottom: true, s: true } });
    skull(0, AH + AW + 0.2, -0.25, 1.6, 180);
  });
  R.anchor('entry', [0, 0, 20], 180);

  // ---- the braziers' floor (objects): bare; their anchors
  [[-8, -6], [8, -6], [-8, 6], [8, 6]].forEach(([x, z], i) => R.anchor(`brazier${i + 1}`, [x, 0, z]));
  void hex; void mix;
  return R;
}

// a rounded lump (an ellipsoid of two domes) centred at (x, y, z)
function lump(M, mat, x, y, z, rx, ry, rz, { segs = 8, rings = 3 } = {}) {
  M.with(() => {
    M.translate(x, y, z); M.scale(rx, ry, rz);
    dome(M, mat, 1, 1, 0, { segs, rings });
    M.with(() => { M.scale(1, -1, 1); dome(M, mat, 1, 1, 0, { segs, rings }); });
  });
}
