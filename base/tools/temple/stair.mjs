// Area 4, THE STAIR: a long, dark stone staircase going down under the surveillance wing to Moloch's pit
// (docs/knowledge/landmarks/lsj_temple_easter_egg.md). Metres; x east, z south. Mario arrives at the top (z 17, y 0),
// facing north (-z); the flight drops 7 m to a landing and a low arch at the bottom (the way on: bhvE64tArch). A
// rough barrel vault, iron sconces (their flames are objects at the torch anchors: e64t_props.c t_stair_update),
// damp stone, drip stains and puddles, a red glow breathing up through the arch from below (dyn 'glow').
import { Room } from './kit.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe } from '../../../tools/landmarks/lib/shapes.mjs';

export const STAIR = {
  W: 3.0,            // half width (the walls at x = +-W)
  zTop: 25.5,        // the top landing's back wall (8 m behind the entry: room for the camera)
  z0: 15,            // the first step
  z1: -14,           // the last step: the bottom landing from here
  zEnd: -20.5,       // the arch's wall
  drop: 7.0,         // the flight's fall
  steps: 36,
  spring: 3.1,       // the vault springs this high above the floor line
};

const STONE = hex('#6a625a'), STONE_D = hex('#3c3632'), MOSS = hex('#3e4a2c'), IRON = hex('#2a2624'), WET = hex('#20242a');

// the floor line's height at z (the steps' nosings lie on it)
export function stairY(z) {
  const { z0, z1, drop } = STAIR;
  if (z >= z0) return 0;
  if (z <= z1) return -drop;
  return (-drop * (z0 - z)) / (z0 - z1);
}

export function buildStair() {
  const { W, zTop, z0, z1, zEnd, drop, steps, spring } = STAIR;
  const R = new Room('stair', { ambTop: [0.15, 0.15, 0.18], ambBottom: [0.08, 0.07, 0.07], aoDist: 1.2, aoMin: 0.35 });

  // ---- textures
  R.tex('ashlar', () => {
    // rough, irregular blocks: cool grey stone, dark joints, damp streaks running down
    const c = new Canvas(32, 32, STONE), N = noise2(31);
    c.map((x, y, p) => scale(p, 0.8 + 0.3 * N(x / 3, y / 3) + 0.08 * N(x / 1, y / 1)));
    c.ashlar(8, 12, 0.8, { seed: 9, vary: 0.14 });
    c.map((x, y, p) => { const s = N(x / 1.3, 40) - 0.25 * N(x / 2, y / 6); return s > 0.66 ? mix(p, WET, 0.22) : p; });
    c.fmt = 'ci8'; return c;
  });
  R.tex('steps', () => {
    // worn stone treads: a polished middle, chipped dark edges
    const c = new Canvas(32, 32, mix(STONE, hex('#7a7068'), 0.5)), N = noise2(4);
    c.map((x, y, p) => scale(p, 0.82 + 0.28 * N(x / 4, y / 2) + (Math.abs(x - 16) < 9 ? 0.08 : -0.04)));
    c.rect(0, 0, 32, 2, scale(STONE_D, 0.9));
    c.grain(0.07, 2, 13);
    c.fmt = 'ci8'; return c;
  });
  R.tex('vault', () => {
    // the vault: rubble stone with a few long voussoir joints, soot near the crown
    const c = new Canvas(32, 32, mix(STONE, STONE_D, 0.35)), N = noise2(17);
    c.map((x, y, p) => scale(p, 0.75 + 0.35 * N(x / 2.5, y / 2.5)));
    c.ashlar(6, 10, 0.82, { seed: 21, vary: 0.18, offset: 0.35 });
    c.fmt = 'ci8'; return c;
  });
  R.tex('moss', () => {
    // a damp green-black stain, cut out at its ragged edge (a decal on the walls' feet)
    const c = new Canvas(32, 16, MOSS), N = noise2(23);
    c.map((x, y, p) => scale(mix(p, WET, N(x / 2, y / 2) * 0.6), 0.8 + 0.3 * N(x / 1.5, y / 1.5)));
    c.cut((x, y) => y < 16 * (0.25 + 0.6 * N(x / 3.5, 3)));
    c.fmt = 'ci4'; return c;
  });
  R.tex('web', () => {
    // a cobweb in a corner: thin grey threads, mostly cut out
    const c = new Canvas(32, 32, hex('#b8b8b0'));
    const keep = new Uint8Array(32 * 32);
    const line = (x0, y0, x1, y1) => { for (let t = 0; t <= 1; t += 0.01) { const x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t); if (x >= 0 && x < 32 && y >= 0 && y < 32) keep[y * 32 + x] = 1; } };
    for (let k = 0; k <= 6; k++) { const a = (k / 6) * (Math.PI / 2); line(0, 0, Math.cos(a) * 31, Math.sin(a) * 31); }
    for (const r of [7, 13, 19, 26]) for (let k = 0; k < 6; k++) { const a0 = (k / 6) * (Math.PI / 2), a1 = ((k + 1) / 6) * (Math.PI / 2), rr = r - 1.5; line(Math.cos(a0) * r, Math.sin(a0) * r, Math.cos(a1) * rr + Math.cos((a0 + a1) / 2) * 1.5, Math.sin(a1) * rr + Math.sin((a0 + a1) / 2) * 1.5); }
    c.cut((x, y) => !keep[Math.floor(y) * 32 + Math.floor(x)]);
    c.fmt = 'ci4'; return c;
  });

  const ashlar = R.mat('ashlar', { tex: 'ashlar', texM: [1.6, 1.6] });
  const stepsM = R.mat('steps', { tex: 'steps', texM: [1.2, 0.85] });
  const riser = R.mat('riser', { tex: 'ashlar', texM: [1.6, 1.6], lum: 0.8 });
  const vault = R.mat('vault', { tex: 'vault', texM: [1.8, 1.8] });
  const moss = R.mat('moss', { tex: 'moss', texM: [2.0, 1.0], layer: 'alpha', cmt: 2 });
  const web = R.mat('web', { tex: 'web', texM: [1.2, 1.2], cms: 2, cmt: 2, layer: 'alpha', cull: false, ao: false, lum: 0.8 });
  const iron = R.mat('iron', { color: IRON });
  const ironL = R.mat('ironL', { color: hex('#4a403a') });
  const coal = R.mat('coal', { color: [255, 255, 255], emit: true, dyn: 'torch', dynInit: [255, 160, 60, 255] });
  const glow = R.mat('glow', { color: [255, 255, 255], emit: true, dyn: 'glow', dynInit: [255, 70, 20, 255], ao: false });
  const black = R.mat('black', { color: [4, 3, 3], emit: 1.0, ao: false });
  const puddle = R.mat('puddle', { color: hex('#1a2230'), layer: 'decal', lum: 1.4 });
  const stain = R.mat('stain', { color: hex('#1e1c1a'), layer: 'xludecal', alpha: 110, ao: false });
  const wood = R.mat('wood', { color: hex('#3e2614') });
  const bone = R.mat('bone', { color: hex('#cfc4a4') });

  // ---- the flight: treads and risers (visual), one ramp for the collision; the landings
  const dz = (z0 - z1) / steps, dh = drop / steps;
  for (let k = 0; k < steps; k++) {
    const za = z0 - k * dz, zb = za - dz, y = -(k + 1) * dh;
    // riser (faces +z, up the stair), tread
    R.gquad(riser, [W, y, za], [-W, y, za], [-W, y + dh, za], [W, y + dh, za], 3, 1);
    R.gquad(stepsM, [-W, y, za], [W, y, za], [W, y, zb], [-W, y, zb], 2, 1);
  }
  // (the ramp: the nosings' line; SM64 walks it as a slope)
  R.colQuad('floor', [-W, 0, z0], [W, 0, z0], [W, -drop, z1], [-W, -drop, z1]);
  R.floorRect(stepsM, -W, z0, W, zTop, 0, 1.5);
  R.floorRect(stepsM, -W, zEnd, W, z1, -drop, 1.5);

  // ---- the side walls (planar per step: bottom on the tread, top on the vault's spring line) and the vault
  const wallTop = (z) => stairY(z) + spring;
  const zs = [zTop, z0];
  for (let k = 1; k <= steps; k++) zs.push(z0 - k * dz);
  zs.push(zEnd);
  const N = noise2(5);
  const VA = 8; // the vault's segments across
  const vaultP = (z, i) => {
    // a slightly flattened, lumpy half-circle across x at z
    const a = Math.PI * (1 - i / VA), wob = i > 0 && i < VA ? 0.12 * (N(z * 0.7, i * 1.7) - 0.5) : 0;
    return [Math.cos(a) * (W + wob), wallTop(z) + Math.sin(a) * (W * 0.85 + wob), z];
  };
  for (let k = 0; k + 1 < zs.length; k++) {
    const za = zs[k], zb = zs[k + 1];
    const floorY = za > z0 ? 0 : za <= z1 ? -drop : stairY(zb);
    for (const s of [-1, 1]) {
      const x = s * W;
      // (west wall: seen from inside it runs zb -> za left to right... keep it CCW from the room)
      const pts = [[x, floorY - 0.3, za], [x, floorY - 0.3, zb], [x, wallTop(zb), zb], [x, wallTop(za), za]];
      if (s < 0) R.quad(ashlar, pts[0], pts[1], pts[2], pts[3], { uv: pts.map((p) => [p[2], -p[1]]) });
      else R.quad(ashlar, pts[1], pts[0], pts[3], pts[2], { uv: [pts[1], pts[0], pts[3], pts[2]].map((p) => [-p[2], -p[1]]) });
    }
    for (let i = 0; i < VA; i++) {
      const a0 = vaultP(za, i), a1 = vaultP(za, i + 1), b0 = vaultP(zb, i), b1 = vaultP(zb, i + 1);
      R.quad(vault, a0, b0, b1, a1, { uv: [[i * 1.2, za], [i * 1.2, zb], [(i + 1) * 1.2, zb], [(i + 1) * 1.2, za]] });
    }
  }
  // the walls' collision (along the slope: tall enough everywhere)
  R.colWall(-W, zTop, -W, zEnd, -drop - 1, 4);
  R.colWall(W, zEnd, W, zTop, -drop - 1, 4);
  // the top: a shut, iron-banded door in the back wall (the way back is closed), its wall up into the vault
  const endWall = (z, y0, face) => {
    // a wall across x at z, filling the vault's half-circle, facing +z (face 1) or -z (-1)
    const yS = wallTop(z);
    const P = [[-W, y0, z], [W, y0, z], [W, yS, z], [-W, yS, z]];
    if (face > 0) R.quad(ashlar, P[0], P[1], P[2], P[3], { uv: P.map((p) => [p[0], -p[1]]) }); else R.quad(ashlar, P[1], P[0], P[3], P[2], { uv: [P[1], P[0], P[3], P[2]].map((p) => [-p[0], -p[1]]) });
    for (let i = 0; i < VA; i++) {
      const a = vaultP(z, i), b = vaultP(z, i + 1), c = [0, yS, z];
      if (face > 0) R.tri(ashlar, { p: c, uv: [0, -yS] }, { p: b, uv: [b[0], -b[1]] }, { p: a, uv: [a[0], -a[1]] });
      else R.tri(ashlar, { p: c, uv: [0, -yS] }, { p: a, uv: [-a[0], -a[1]] }, { p: b, uv: [-b[0], -b[1]] });
    }
  };
  endWall(zTop, 0, -1);
  R.colWall(W, zTop, -W, zTop, -1, 6);
  R.with(() => {
    R.translate(0, 0, zTop - 0.02);
    box(R, wood, -1.0, 0, -0.12, 1.0, 2.6, 0, { skip: { n: true, bottom: true } });
    for (const y of [0.4, 1.3, 2.2]) box(R, iron, -1.02, y - 0.06, -0.17, 1.02, y + 0.06, -0.1);
    box(R, ironL, 0.55, 1.15, -0.2, 0.7, 1.3, -0.15);
    box(R, ashlar, -1.2, 2.6, -0.15, 1.2, 2.85, 0, { skip: { n: true } });
  });

  // ---- the bottom: the arch's wall, a low round arch, darkness behind with the red glow from far below
  const AW = 1.3, AH = 2.4, aDepth = 1.4, yb = -drop;
  {
    // the wall round the opening (facing +z): strips beside, the spandrel over the arch up to the vault
    const z = zEnd, yS = wallTop(z), F = (a, b, c, d) => R.quad(ashlar, a, b, c, d, { uv: [a, b, c, d].map((p) => [p[0], -p[1]]) });
    F([-W, yb, z], [-AW, yb, z], [-AW, yS, z], [-W, yS, z]);
    F([AW, yb, z], [W, yb, z], [W, yS, z], [AW, yS, z]);
    const n = 8;
    for (let k = 0; k < n; k++) {
      const a0 = Math.PI * (1 - k / n), a1 = Math.PI * (1 - (k + 1) / n);
      const p0 = [Math.cos(a0) * AW, yb + AH + Math.sin(a0) * AW, z], p1 = [Math.cos(a1) * AW, yb + AH + Math.sin(a1) * AW, z];
      F(p0, p1, [p1[0], yS, z], [p0[0], yS, z]);
      // the soffit, the dark recess's arch
      R.quad(ashlar, [p0[0], p0[1], z - aDepth], [p1[0], p1[1], z - aDepth], [p1[0], p1[1], z], [p0[0], p0[1], z], { flip: true });
    }
    // the vault's lunette over the wall
    for (let i = 0; i < VA; i++) { const a = vaultP(z, i), b = vaultP(z, i + 1), c = [0, yS, z]; R.tri(ashlar, { p: c, uv: [0, -yS] }, { p: b, uv: [b[0], -b[1]] }, { p: a, uv: [a[0], -a[1]] }); }
    // jambs of the recess
    R.quad(ashlar, [-AW, yb, z], [-AW, yb, z - aDepth], [-AW, yb + AH, z - aDepth], [-AW, yb + AH, z]);
    R.quad(ashlar, [AW, yb, z - aDepth], [AW, yb, z], [AW, yb + AH, z], [AW, yb + AH, z - aDepth]);
    // the darkness, the glow licking up from the floor of it, the first steps going on down
    R.quad(black, [-AW, yb - 2, z - aDepth], [AW, yb - 2, z - aDepth], [AW, yb + AH + AW, z - aDepth], [-AW, yb + AH + AW, z - aDepth]);
    for (let k = 0; k < 3; k++) {
      const zz = z - k * 0.45, y = yb - (k + 1) * 0.22;
      R.quad(stepsM, [-AW, y, zz], [AW, y, zz], [AW, y, zz - 0.45], [-AW, y, zz - 0.45]);
      R.quad(riser, [-AW, y, zz], [AW, y, zz], [AW, y + 0.22, zz], [-AW, y + 0.22, zz]);
    }
    R.quad(glow, [-AW, yb - 0.66, z - 1.35], [AW, yb - 0.66, z - 1.35], [AW, yb + 0.9, z - 1.38], [-AW, yb + 0.9, z - 1.38], { c: [255, 255, 255] });
    // voussoirs: darker dressed stones round the arch, a keystone with a horned skull carved on it
    for (let k = 0; k <= 8; k++) {
      const a = Math.PI * (1 - k / 8), x = Math.cos(a) * (AW + 0.22), y = yb + AH + Math.sin(a) * (AW + 0.22);
      R.with(() => { R.translate(x, y, z); R.rotateZ((a * 180) / Math.PI - 90); box(R, riser, -0.18, -0.22, 0, 0.18, 0.22, 0.12, { skip: { n: true } }); });
    }
    R.with(() => {
      R.translate(0, yb + AH + AW + 0.35, z + 0.12);
      box(R, bone, -0.2, -0.2, 0, 0.2, 0.18, 0.18);
      box(R, black, -0.14, -0.02, 0.18, -0.04, 0.07, 0.185); box(R, black, 0.04, -0.02, 0.18, 0.14, 0.07, 0.185);
      for (const s of [-1, 1]) { R.with(() => { R.translate(s * 0.2, 0.08, 0.09); R.rotateZ(s * -70); prism(R, bone, 4, 0.06, 0, 0.35, { r1: 0.01 }); }); }
    });
    R.colWall(-W, z, -AW, z, yb - 1, 6); R.colWall(AW, z, W, z, yb - 1, 6);
    R.colWall(-AW, z, -AW, z - aDepth, yb - 1, yb + AH); R.colWall(AW, z - aDepth, AW, z, yb - 1, yb + AH);
    R.colWall(-AW, z - aDepth, AW, z - aDepth, yb - 1, yb + AH);
    R.light([0, yb + 0.6, z - 0.5], [0.9, 0.25, 0.08], 5.5);
  }
  R.anchor('arch', [0, yb, zEnd + 1.3], 0);

  // ---- transverse ribs: a dressed-stone arch across the vault every ~6.8 m, on square pilasters (the rhythm of the
  // descent; each sits between two torches)
  for (let k = 0; k < 5; k++) {
    const z = 13.3 - k * 6.8, y0 = stairY(z), yS = wallTop(z);
    for (const s of [-1, 1]) box(R, riser, s > 0 ? W - 0.22 : -W, y0 - 0.3, z - 0.3, s > 0 ? W : -W + 0.22, yS, z + 0.3, { skip: { [s > 0 ? 'e' : 'w']: true, bottom: true } });
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a0 = Math.PI * (1 - i / n), a1 = Math.PI * (1 - (i + 1) / n), am = (a0 + a1) / 2, rx = W - 0.05, ry = W * 0.85 - 0.05;
      R.with(() => {
        R.translate(Math.cos(am) * rx, yS + Math.sin(am) * ry, z);
        R.rotateZ((Math.atan2(Math.sin(am) * ry, Math.cos(am) * rx) * 180) / Math.PI - 90);
        const half = (Math.hypot(Math.cos(a1) * rx - Math.cos(a0) * rx, Math.sin(a1) * ry - Math.sin(a0) * ry)) / 2 + 0.03;
        box(R, riser, -half, -0.28, -0.3, half, 0.02, 0.3, { skip: { top: true } });
      });
    }
  }

  // ---- the sconces: an iron bracket and a cup of embers under each torch flame; a warm light pool round each
  for (let i = 0; i < 10; i++) {
    const s = i % 2 ? 1 : -1, z = 15 - i * 3.4, y = stairY(z) + 2.2;
    R.anchor(`torch${i + 1}`, [s * 2.8, y, z], s > 0 ? -90 : 90);
    R.with(() => {
      R.translate(s * W, y, z);
      if (s > 0) R.rotateY(180);
      // (built for the west wall: the wall at x 0, the room at +x)
      box(R, iron, 0, -0.55, -0.1, 0.05, -0.1, 0.1, { skip: { w: true } });                // the wall plate
      box(R, iron, 0.04, -0.4, -0.03, 0.22, -0.34, 0.03);                                    // the arm
      lathe(R, ironL, [[0.03, -0.42], [0.12, -0.3], [0.16, -0.16], [0.15, -0.14], [0.0, -0.1401]], { segs: 6 }); // (a cup round x 0)
    });
    R.with(() => { R.translate(s * 2.8, y - 0.15, z); prism(R, coal, 6, 0.12, 0, 0.04, { top: coal }); });
    R.light([s * 2.5, y + 0.2, z], [0.85, 0.45, 0.16], 4.6);
  }
  // a faint cold fill so the dark between the torches is not black, stronger red near the bottom
  R.light([0, 4, 6], [0.06, 0.06, 0.08], 14);
  R.light([0, yb + 2, -14], [0.35, 0.08, 0.03], 9);

  // ---- damp: moss at the walls' feet, drip stains, puddles on some treads, cobwebs in the vault
  const r = rng(77);
  for (let k = 0; k < 9; k++) {
    const s = r() < 0.5 ? -1 : 1, z = 14 - r() * 30, len = 1.2 + r() * 1.6, y = stairY(z), x = s * (W - 0.02);
    const za = z + len / 2, zb = z - len / 2, ya = stairY(za), yb2 = stairY(zb);
    const P = [[x, ya, za], [x, yb2, zb], [x, yb2 + 0.9, zb], [x, ya + 0.9, za]];
    if (s < 0) R.quad(moss, P[0], P[1], P[2], P[3], { uv: [[0, 1], [len, 1], [len, 0], [0, 0]] });
    else R.quad(moss, P[1], P[0], P[3], P[2], { uv: [[0, 1], [len, 1], [len, 0], [0, 0]] });
    void y;
  }
  for (let k = 0; k < 14; k++) {
    const s = r() < 0.5 ? -1 : 1, z = 16 - r() * 34, w = 0.12 + r() * 0.2, top = stairY(z) + spring + 0.4, bot = stairY(z) + 0.3 + r() * 1.2, x = s * (W - 0.015);
    const P = [[x, bot, z + w], [x, bot, z - w], [x, top, z - w * 1.6], [x, top, z + w * 1.6]];
    if (s < 0) R.quad(stain, P[0], P[1], P[2], P[3]); else R.quad(stain, P[1], P[0], P[3], P[2]);
  }
  for (const k of [5, 11, 19, 27, 33]) {
    const za = z0 - k * dz, y = -(k + 1) * dh + 0.005, x = (r() - 0.5) * 3;
    const n = 7, rr = 0.35 + r() * 0.35;
    for (let j = 0; j < n; j++) {
      const a0 = (j / n) * Math.PI * 2, a1 = ((j + 1) / n) * Math.PI * 2;
      R.tri(puddle, { p: [x, y, za - dz / 2] }, { p: [x + Math.cos(a1) * rr * 1.4, y, za - dz / 2 + Math.sin(a1) * Math.min(rr, dz * 0.45)] }, { p: [x + Math.cos(a0) * rr * 1.4, y, za - dz / 2 + Math.sin(a0) * Math.min(rr, dz * 0.45)] });
    }
  }
  for (let k = 0; k < 7; k++) {
    const s = k % 2 ? 1 : -1, z = 13 - k * 4.6 - r(), yS = wallTop(z);
    // a web across the corner where the wall meets the vault
    const a = [s * (W - 0.02), yS - 0.1, z - 0.6], b = [s * (W - 0.02), yS - 0.1, z + 0.6], c = [s * (W - 0.9), yS + 1.1, z];
    R.tri(web, { p: a, uv: [0, 0] }, { p: b, uv: [1.2, 0] }, { p: c, uv: [0.6, 1.2] });
  }
  // a few bones and a cracked skull on the bottom landing (what fell before)
  R.with(() => {
    R.translate(-1.9, yb, -17.5);
    for (let k = 0; k < 4; k++) R.with(() => { R.rotateY(k * 47 + 10); R.translate(0.2 * k, 0, 0.1 * k); box(R, bone, -0.03, 0, -0.3, 0.03, 0.05, 0.3); });
    R.translate(0.4, 0, 0.5);
    lathe(R, bone, [[0.0, 0.0], [0.12, 0.02], [0.15, 0.12], [0.11, 0.24], [0.0, 0.27]], { segs: 6 });
    box(R, black, -0.09, 0.1, 0.1, -0.02, 0.16, 0.14); box(R, black, 0.02, 0.1, 0.1, 0.09, 0.16, 0.14);
  });

  R.anchor('entry', [0, 0, 17], 180);
  return R;
}
