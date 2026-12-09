// The temple's jointed actors (e64t_rig.c): each part is modelled at its joint (limbs hang down -y, the front is +z)
// and lit by the neutral studio light. rig: the joints for build.mjs's geo layout (J_* names of e64t.h).
// Content rules (docs/knowledge/landmarks/lsj_temple_easter_egg.md): generic suited agents (no insignia, no
// nationality), masked robed cult guards, Moloch a bronze bull-headed demon idol. Nothing more.
import { Room, norm } from './kit.mjs';
import { makeVoxels, aoAt } from '../../../tools/landmarks/lib/ao.mjs';
import { hex, Canvas, mix, scale, noise2 } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe, dome, beam } from '../../../tools/landmarks/lib/shapes.mjs';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const AMB = { neutral: true, ambTop: [0.62, 0.62, 0.66], ambBottom: [0.3, 0.28, 0.27], aoDist: 0.25, aoMin: 0.6 };

// a rounded limb: an octagonal prism from y0 down to y1 (y1 < y0), radii r0 -> r1, with caps
function limb(M, mat, y0, y1, r0, r1, { n = 6 } = {}) {
  prism(M, mat, n, r1, y1, y0, { r1: r0, top: mat, bottom: mat, a0: 30, smooth: true });
}
// a rounded lump (an ellipsoid of two domes) centred at (x, y, z)
function lump(M, mat, x, y, z, rx, ry, rz, { segs = 8, rings = 3 } = {}) {
  M.with(() => {
    M.translate(x, y, z); M.scale(rx, ry, rz);
    dome(M, mat, 1, 1, 0, { segs, rings });
    M.with(() => { M.scale(1, -1, 1); dome(M, mat, 1, 1, 0, { segs, rings }); });
  });
}

const HUMAN_RIG = [
  { part: 'pelvis', joint: 'J_ROOT', at: [0, 0.95, 0], parent: null },
  { part: 'torso', joint: 'J_TORSO', at: [0, 0.04, 0], parent: 'pelvis' },
  { part: 'head', joint: 'J_HEAD', at: [0, 0.58, 0], parent: 'torso' },
  { part: 'uarm_l', joint: 'J_LARM', at: [0.25, 0.5, 0], parent: 'torso' },
  { part: 'farm_l', joint: 'J_LFORE', at: [0, -0.31, 0], parent: 'uarm_l' },
  { part: 'uarm_r', joint: 'J_RARM', at: [-0.25, 0.5, 0], parent: 'torso' },
  { part: 'farm_r', joint: 'J_RFORE', at: [0, -0.31, 0], parent: 'uarm_r' },
  { part: 'thigh_l', joint: 'J_LLEG', at: [0.1, -0.04, 0], parent: 'pelvis' },
  { part: 'shin_l', joint: 'J_LSHIN', at: [0, -0.44, 0], parent: 'thigh_l' },
  { part: 'thigh_r', joint: 'J_RLEG', at: [-0.1, -0.04, 0], parent: 'pelvis' },
  { part: 'shin_r', joint: 'J_RSHIN', at: [0, -0.44, 0], parent: 'thigh_r' },
];

// ---------------------------------------------------------------------------------------- the suited agent
export function buildAgent() {
  const R = new Room('agent', AMB);
  const suit = R.mat('suit', { color: hex('#2b2e36') });
  const suitD = R.mat('suitD', { color: hex('#1c1e24') });
  const shirt = R.mat('shirt', { color: hex('#e8e8ec') });
  const tie = R.mat('tie', { color: hex('#1a1a1e') });
  const skin = R.mat('skin', { color: hex('#d9a27e') });
  const hair = R.mat('hair', { color: hex('#2a1e16') });
  const shades = R.mat('shades', { color: hex('#08080a'), lum: 1.6 });
  const ear = R.mat('ear', { color: hex('#d8d8d8') });
  const shoe = R.mat('shoe', { color: hex('#0e0e10') });

  R.part('pelvis');
  box(R, suit, -0.17, -0.12, -0.11, 0.17, 0.06, 0.11);
  box(R, tie, -0.175, -0.02, -0.115, 0.175, 0.03, 0.115, { skip: { top: true, bottom: true } }); // the belt

  R.part('torso');
  // the jacket: wider at the shoulders, a white shirt V and the tie on the front
  R.with(() => { R.scale(1, 1, 0.62); prism(R, suit, 8, 0.24, 0, 0.5, { r1: 0.3, a0: 22.5, top: suit }); });
  lump(R, suit, 0.2, 0.48, 0, 0.1, 0.07, 0.1, { segs: 6, rings: 2 });
  lump(R, suit, -0.2, 0.48, 0, 0.1, 0.07, 0.1, { segs: 6, rings: 2 });
  R.tri(shirt, { p: [0.0, 0.22, 0.2] }, { p: [0.09, 0.5, 0.175] }, { p: [-0.09, 0.5, 0.175] });
  R.tri(tie, { p: [0.0, 0.18, 0.215] }, { p: [0.03, 0.45, 0.2] }, { p: [-0.03, 0.45, 0.2] });
  R.tri(suitD, { p: [0.0, 0.2, 0.21] }, { p: [-0.02, 0.5, 0.19] }, { p: [-0.12, 0.5, 0.17] }); // lapels
  R.tri(suitD, { p: [0.0, 0.2, 0.21] }, { p: [0.12, 0.5, 0.17] }, { p: [0.02, 0.5, 0.19] });

  R.part('head');
  prism(R, skin, 6, 0.06, 0, 0.1, { r1: 0.06 });
  box(R, shirt, -0.075, 0.0, -0.06, 0.075, 0.04, 0.075, { skip: { bottom: true } }); // the collar
  lump(R, skin, 0, 0.21, 0.01, 0.115, 0.14, 0.125);
  // hair: a short cap
  R.with(() => { R.translate(0, 0.24, -0.005); dome(R, hair, 0.125, 0.12, 0, { segs: 8, rings: 3 }); });
  // the sunglasses: a black band with two lenses, the earpiece and its coiled wire
  box(R, shades, -0.11, 0.2, 0.09, 0.11, 0.25, 0.14);
  box(R, shades, -0.12, 0.215, -0.02, -0.105, 0.235, 0.12);
  box(R, shades, 0.105, 0.215, -0.02, 0.12, 0.235, 0.12);
  box(R, ear, -0.135, 0.17, -0.01, -0.11, 0.2, 0.02);
  beam(R, ear, [-0.125, 0.17, 0.0], [-0.1, 0.02, -0.08], 0.008);
  box(R, skin, -0.02, 0.15, 0.12, 0.02, 0.2, 0.15); // the nose

  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    R.part(`uarm_${side}`);
    limb(R, suit, 0.04, -0.31, 0.065, 0.055);
    R.part(`farm_${side}`);
    limb(R, suit, 0.0, -0.24, 0.055, 0.05);
    limb(R, shirt, -0.22, -0.26, 0.052, 0.05);
    R.with(() => { R.translate(0, -0.31, 0.01); R.scale(0.045, 0.07, 0.035); dome(R, skin, 1, 1, 0, { segs: 6, rings: 2 }); R.scale(1, -1, 1); dome(R, skin, 1, 1, 0, { segs: 6, rings: 2 }); });
    R.part(`thigh_${side}`);
    limb(R, suit, 0.02, -0.44, 0.085, 0.07);
    R.part(`shin_${side}`);
    limb(R, suit, 0.0, -0.41, 0.07, 0.06);
    box(R, shoe, -0.055, -0.51, -0.07, 0.055, -0.42, 0.15);
    void sx;
  }
  return R;
}

// ---------------------------------------------------------------------------------------- the masked cult guard
export function buildGuard() {
  const R = new Room('guard', AMB);
  const robe = R.mat('robe', { color: hex('#4a1016') });
  const robeD = R.mat('robeD', { color: hex('#2a080c') });
  const rope = R.mat('rope', { color: hex('#c49a3a'), lum: 1.2 });
  const mask = R.mat('mask', { color: hex('#ece6d6'), lum: 1.15 });
  const hole = R.mat('hole', { color: hex('#050405') });
  const skin = R.mat('gskin', { color: hex('#b98a6a') });
  const staff = R.mat('staff', { color: hex('#3a2a1c') });
  const gold = R.mat('ggold', { color: hex('#d8a83a'), lum: 1.3 });
  const foot = R.mat('foot', { color: hex('#1a1210') });

  R.part('pelvis');
  // the robe's skirt (rigid with the hips): it hides the thighs; the shins and feet show beneath
  lathe(R, robe, [[0.2, 0.06], [0.26, -0.3], [0.33, -0.72], [0.35, -0.8], [0.0, -0.8001]], { segs: 10 });
  lathe(R, rope, [[0.205, 0.02], [0.215, -0.02]], { segs: 10 });
  beam(R, rope, [0.1, 0.0, 0.19], [0.12, -0.45, 0.24], 0.015);

  R.part('torso');
  R.with(() => { R.scale(1, 1, 0.68); prism(R, robe, 8, 0.22, 0, 0.5, { r1: 0.29, a0: 22.5, top: robe }); });
  lump(R, robe, 0.2, 0.47, 0, 0.11, 0.08, 0.11, { segs: 6, rings: 2 });
  lump(R, robe, -0.2, 0.47, 0, 0.11, 0.08, 0.11, { segs: 6, rings: 2 });
  // a gold sigil plate on the chest (a plain circle: no real-world symbol)
  R.with(() => { R.translate(0, 0.33, 0.2); R.rotateX(90); prism(R, gold, 8, 0.06, 0, 0.012, { top: gold }); });

  R.part('head');
  // the hood: a pointed cowl, open at the front; the mask inside it
  lathe(R, robeD, [[0.13, 0.0], [0.17, 0.12], [0.17, 0.28], [0.12, 0.4], [0.0, 0.52]], { segs: 10 });
  lump(R, mask, 0, 0.2, 0.07, 0.11, 0.135, 0.09, { segs: 8, rings: 3 });
  box(R, hole, -0.075, 0.22, 0.145, -0.025, 0.25, 0.16);
  box(R, hole, 0.025, 0.22, 0.145, 0.075, 0.25, 0.16);
  box(R, hole, -0.03, 0.12, 0.15, 0.03, 0.135, 0.162);
  box(R, mask, -0.012, 0.16, 0.15, 0.012, 0.22, 0.175);

  for (const side of ['l', 'r']) {
    R.part(`uarm_${side}`);
    lathe(R, robe, [[0.07, 0.04], [0.08, -0.15], [0.1, -0.32], [0.0, -0.3201]], { segs: 6 });
    R.part(`farm_${side}`);
    lathe(R, robe, [[0.09, 0.0], [0.11, -0.2], [0.0, -0.2001]], { segs: 6 });
    R.with(() => { R.translate(0, -0.27, 0.01); R.scale(0.045, 0.065, 0.035); dome(R, skin, 1, 1, 0, { segs: 6, rings: 2 }); R.scale(1, -1, 1); dome(R, skin, 1, 1, 0, { segs: 6, rings: 2 }); });
    if (side === 'r') {
      // the ritual staff: held upright in the right hand, a crescent at the top
      beam(R, staff, [0, -0.85, 0.06], [0, 1.0, 0.06], 0.022, 0.022, { ends: true });
      R.with(() => {
        R.translate(0, 1.0, 0.06);
        for (let k = 0; k < 6; k++) {
          const a0 = ((-70 + k * 23) * Math.PI) / 180, a1 = ((-70 + (k + 1) * 23) * Math.PI) / 180;
          const P = (a, r) => [Math.sin(a) * r, Math.cos(a) * r * 0.9 + 0.08, 0];
          beam(R, gold, P(a0, 0.16), P(a1, 0.16), 0.02);
        }
      });
    }
    R.part(`thigh_${side}`);
    limb(R, robeD, 0.0, -0.44, 0.07, 0.065, { n: 5 });
    R.part(`shin_${side}`);
    limb(R, robeD, 0.0, -0.41, 0.065, 0.055, { n: 5 });
    box(R, foot, -0.05, -0.5, -0.06, 0.05, -0.42, 0.14);
  }
  return R;
}

// ---------------------------------------------------------------------------------------- Moloch
// A bronze bull-headed idol, ~7 m standing (~9 m to the horn tips): seated on its throne at the pit's north end
// until it wakes; open upturned palms (the offering pose), cast bronze with patina and verdigris painted into the
// vertices (no texture: a clean sculpture), a blazing furnace in the belly.
// The furnace in its belly (the weak point) glows through a grate: dyn 'furnace' (e64t_boss.c drives it).
export const MOLOCH_RIG = [
  { part: 'm_pelvis', joint: 'J_ROOT', at: [0, 3.0, 0], parent: null },
  { part: 'm_torso', joint: 'J_TORSO', at: [0, 0.15, 0], parent: 'm_pelvis' },
  { part: 'm_head', joint: 'J_HEAD', at: [0, 2.2, 0.3], parent: 'm_torso' },
  { part: 'm_jaw', joint: 'J_JAW', at: [0, 0.16, 0.72], parent: 'm_head' },   // (the head's 0.1, 0.45 at its 1.6 scale)
  { part: 'm_uarm_l', joint: 'J_LARM', at: [1.2, 1.95, 0], parent: 'm_torso' },
  { part: 'm_farm_l', joint: 'J_LFORE', at: [0, -1.35, 0], parent: 'm_uarm_l' },
  { part: 'm_uarm_r', joint: 'J_RARM', at: [-1.2, 1.95, 0], parent: 'm_torso' },
  { part: 'm_farm_r', joint: 'J_RFORE', at: [0, -1.35, 0], parent: 'm_uarm_r' },
  { part: 'm_thigh_l', joint: 'J_LLEG', at: [0.55, -0.1, 0], parent: 'm_pelvis' },
  { part: 'm_shin_l', joint: 'J_LSHIN', at: [0, -1.45, 0], parent: 'm_thigh_l' },
  { part: 'm_thigh_r', joint: 'J_RLEG', at: [-0.55, -0.1, 0], parent: 'm_pelvis' },
  { part: 'm_shin_r', joint: 'J_RSHIN', at: [0, -1.45, 0], parent: 'm_thigh_r' },
];

// (the model: moloch.mjs)
export { buildMoloch } from './moloch.mjs';

export const HUMAN = HUMAN_RIG;
