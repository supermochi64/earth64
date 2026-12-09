// The temple's models, in build order (build.mjs): rooms (with collision), props, actors.
import { buildLodge } from './lodge.mjs';
import { buildStair } from './stair.mjs';
import { buildPit } from './pit.mjs';
import { buildParty } from './party.mjs';
import { buildWing } from './wing.mjs';
import { buildAltar, buildPanel, buildBall, buildBeams, buildCctv, buildWall, buildWave, buildTapes, buildBrazier, buildLeaf } from './props.mjs';
import { buildAgent, buildGuard, buildMoloch, HUMAN, MOLOCH_RIG } from './actors.mjs';
import { buildSkelWall, buildGibbet, buildHanger, buildFlesh, buildGib, buildSplat, buildMoltenSplat, buildSpray, buildPool, impostor, FAR_AT } from './gore.mjs';
import { buildGuest, buildSword, buildPanelWhole, GUEST_RIG, COSTUMES, FAR_AT as GUEST_FAR } from './masque.mjs';
import { Room } from './kit.mjs';
import { hex } from '../../../tools/landmarks/lib/tex.mjs';

// a plain shell room (until the real one is built): floor, walls, ceiling, an anchor for the entry
function shell(name, w, d, h, color, extra) {
  return () => {
    const R = new Room(name, { ambTop: [0.5, 0.5, 0.55], ambBottom: [0.3, 0.3, 0.3] });
    const m = R.mat('m', { color: hex(color) });
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    R.floorRect(m, x0, z0, x1, z1, 0, 2);
    R.ceilRect(m, x0, z0, x1, z1, h, 3);
    const ring = [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
    for (let i = 0; i < 4; i++) { const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % 4]; R.wall(m, ax, az, bx, bz, 0, h, 2); }
    R.anchor('entry', [0, 0, 0], 0);
    if (extra) extra(R);
    return R;
  };
}

const VIEWS_GUEST = [{ eye: [0, 1.25, 3.0], at: [0, 1.0, 0], fov: 45 }, { eye: [1.9, 1.4, 2.3], at: [0, 1.0, 0], fov: 45 }, { eye: [0.45, 1.9, 0.95], at: [0, 1.76, 0], fov: 40 }, { eye: [-1.4, 1.5, -2.4], at: [0, 1.0, 0], fov: 45 }];

export const MODELS = [
  { name: 'lodge', build: buildLodge, views: [
    { eye: [-10.5, 1.8, 4.5], at: [3, 1.6, -1], fov: 70 },
    { eye: [-4, 5.5, 7], at: [6, 1.2, -1.5], fov: 70 },
    { eye: [6, 2.6, -6.5], at: [11, 2.6, 0], fov: 65 },
    { eye: [3.5, 2.2, 3.2], at: [-8, 3.6, -1], fov: 70 },
  ] },
  { name: 'party', build: buildParty, views: [
    { eye: [-11, 3.2, 8.5], at: [0, 2.2, -4], fov: 70 },
    { eye: [6, 2.0, 7.5], at: [-1, 2.5, -8], fov: 70 },
    { eye: [-3, 5.5, -2], at: [10, 1.0, 1], fov: 70 },
    { eye: [2, 1.6, -3], at: [-12, 1.6, -1], fov: 70 },
  ] },
  { name: 'wing', build: buildWing, views: [
    { eye: [-18.5, 1.8, 0.5], at: [0, 1.4, 0], fov: 70 },
    { eye: [-4, 1.7, -1.8], at: [-11, 1.2, 2.5], fov: 70 },
    { eye: [0, 1.7, 1.5], at: [0.5, 0.8, -6.5], fov: 75 },
    { eye: [13, 1.7, -1], at: [20.5, 1.3, 0], fov: 70 },
    { eye: [12.5, 2.2, -4.2], at: [9.5, 0.6, -6.6], fov: 75 },
    { eye: [-5.5, 1.5, 0.5], at: [-5.5, 1.2, 3], fov: 70 },
    { eye: [-11, 3.4, 1.8], at: [-2, 0.8, -1.5], fov: 65 },
    { eye: [9, 3.4, 2.0], at: [17, 1.0, -1.8], fov: 65 },
    { eye: [3.5, 2.0, 1.6], at: [7.5, 1.0, -3], fov: 65 },
  ] },
  { name: 'stair', build: buildStair, views: [
    { eye: [0, 1.6, 18.5], at: [0, -2.5, 5], fov: 70 },
    { eye: [1.5, -5.4, -11], at: [-0.5, -6.2, -20], fov: 70 },
    { eye: [-1.8, -3.0, -6], at: [1.5, -0.5, 8], fov: 70 },
  ] },
  { name: 'pit', build: buildPit, views: [
    { eye: [0, 3.0, 21], at: [0, 3.5, -10], fov: 70 },
    { eye: [12, 7, -3], at: [-2, 3, -15], fov: 65 },
    { eye: [-6, 12, 14], at: [2, 0, -2], fov: 70 },
    { eye: [3, 2.2, -8], at: [-2, 3, 20], fov: 70 },
    { eye: [12, 4, 2], at: [24, 3.5, 0], fov: 60 },
  ] },
  { name: 'altar', build: buildAltar, geo: { cull: 300 }, views: [{ eye: [2.2, 2.0, 2.6], at: [0, 0.6, 0], fov: 50 }], bg: [40, 40, 60] },
  { name: 'panel', build: buildPanel, geo: { cull: 450 }, views: [{ eye: [3.0, 2.6, 3.6], at: [0, 0, 0], fov: 50 }, { eye: [0.3, 4.5, 1.2], at: [0, 0, 0], fov: 60 }, { eye: [-1.6, 0.9, 2.0], at: [0, 0, 0], fov: 50 }], bg: [40, 20, 60] },
  { name: 'ball', build: buildBall, geo: { cull: 300 }, collision: false },
  { name: 'beams', build: buildBeams, geo: { cull: 1600 }, collision: false },
  { name: 'cctv', build: buildCctv, geo: { cull: 100 }, collision: false, views: [{ eye: [0.8, 0.3, 1.2], at: [0, -0.05, 0.2], fov: 45 }], bg: [60, 70, 60] },
  { name: 'wall', build: buildWall, geo: { cull: 400 }, views: [{ eye: [0.5, 1.6, 4.5], at: [0, 1.5, 0], fov: 55 }], bg: [60, 70, 60] },
  { name: 'wave', build: buildWave, geo: { cull: 200 }, collision: false },
  { name: 'tapes', build: buildTapes, geo: { cull: 150, shadow: 0 }, collision: false, views: [{ eye: [1.0, 1.1, 1.6], at: [0, 0.2, 0], fov: 40 }], bg: [30, 30, 40] },
  { name: 'brazier', build: buildBrazier, geo: { cull: 200 } },
  { name: 'leaf', build: buildLeaf, geo: { cull: 300 }, views: [{ eye: [2.4, 1.6, 2.6], at: [0, 1.5, 0.55], fov: 50 }], bg: [255, 246, 222] },
  // Moloch's pit, the lair's dressing (gore.mjs): wall skeletons (three dresses), the swinging gibbet and hanger,
  // the flesh mounds; the fights' blood (e64t_gore.c): chunks, molten embers, floor / wall splats, the pool
  { name: 'skelwall', build: buildSkelWall(null), lod: { build: impostor(buildSkelWall(null), 'skelwall'), at: FAR_AT }, geo: { cull: 300 }, collision: false, views: [{ eye: [1.0, -0.8, 2.6], at: [0, -1.0, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'skelwall_horns', build: buildSkelWall('horns'), lod: { build: impostor(buildSkelWall('horns'), 'skelwall_horns'), at: FAR_AT }, geo: { cull: 300 }, collision: false, views: [{ eye: [1.0, -0.8, 2.6], at: [0, -1.0, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'skelwall_helm', build: buildSkelWall('helm'), lod: { build: impostor(buildSkelWall('helm'), 'skelwall_helm'), at: FAR_AT }, geo: { cull: 300 }, collision: false, views: [{ eye: [1.0, -0.8, 2.6], at: [0, -1.0, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'gibbet', build: buildGibbet(), lod: { build: impostor(buildGibbet(), 'gibbet', { crossed: true }), at: FAR_AT }, geo: { cull: 500 }, collision: false, views: [{ eye: [1.8, -2.6, 3.0], at: [0, -3.4, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'hanger', build: buildHanger(), lod: { build: impostor(buildHanger(), 'hanger', { crossed: true }), at: FAR_AT }, geo: { cull: 450 }, collision: false, views: [{ eye: [1.4, -2.8, 3.0], at: [0, -3.3, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'flesh', build: buildFlesh(), lod: { build: impostor(buildFlesh(), 'flesh', { zc: -0.3, w: 64, h: 64, fmt: 'ci4' }), at: FAR_AT }, geo: { cull: 600 }, collision: false, views: [{ eye: [2.5, 1.8, 4.0], at: [0, 0.7, -0.4], fov: 55 }], bg: [40, 18, 14] },
  { name: 'gib', build: buildGib(false), geo: { cull: 30 }, collision: false },
  { name: 'ember', build: buildGib(true), geo: { cull: 30 }, collision: false },
  { name: 'splat', build: buildSplat(false), geo: { cull: 120 }, collision: false, views: [{ eye: [0.3, 1.4, 0.8], at: [0, 0, 0], fov: 50 }], bg: [90, 90, 90] },
  { name: 'wsplat', build: buildSplat(true), geo: { cull: 120 }, collision: false },
  { name: 'msplat', build: buildMoltenSplat, geo: { cull: 120 }, collision: false },
  { name: 'spray', build: buildSpray(false), geo: { cull: 80, billboard: true }, collision: false, views: [{ eye: [0, 0, 1.6], at: [0, 0, 0], fov: 50 }], bg: [90, 90, 90] },
  { name: 'mspray', build: buildSpray(true), geo: { cull: 80, billboard: true }, collision: false, views: [{ eye: [0, 0, 1.6], at: [0, 0, 0], fov: 50 }], bg: [40, 18, 14] },
  { name: 'pool', build: buildPool, geo: { cull: 150 }, collision: false },
  { name: 'agent', build: buildAgent, rig: HUMAN, shadow: 80, collision: false, views: [{ eye: [1.2, 1.4, 2.6], at: [0, 1.0, 0], fov: 45 }], bg: [70, 90, 80], pose: true },
  { name: 'guard', build: buildGuard, rig: HUMAN, shadow: 80, collision: false, views: [{ eye: [1.2, 1.4, 2.6], at: [0, 1.0, 0], fov: 45 }], bg: [70, 90, 80], pose: true },
  // the party's fighters (masque.mjs, e64t_party.c): one model, seven costumes (the pose's `costume`: its colours, its
  // switched parts); the blade in the floor, the dance floor's middle cell
  { name: 'guest', build: buildGuest, far: { build: () => buildGuest({ far: true }), at: GUEST_FAR }, rig: GUEST_RIG, lean: true, costumes: COSTUMES, groups: 3, shadow: 80, collision: false, views: VIEWS_GUEST, bg: [70, 40, 90], pose: true },
  { name: 'sword', build: buildSword, geo: { cull: 200 }, collision: false, views: [{ eye: [0.8, 1.0, 1.2], at: [0, 0.6, 0], fov: 45 }], bg: [40, 20, 60] },
  { name: 'panelw', build: buildPanelWhole, geo: { cull: 300 } },
  { name: 'moloch', build: buildMoloch, rig: MOLOCH_RIG, shadow: 560, scale: 1.35, collision: false, views: [
    { eye: [5, 5, 9], at: [0, 3.8, 0], fov: 55 },
    { eye: [0, 4.2, 10], at: [0, 4.2, 0], fov: 55 },
    { eye: [3.2, 7.0, 6.5], at: [0, 6.0, 1.0], fov: 45 },
    { eye: [-6.5, 6.4, 2.0], at: [0, 5.8, 0.8], fov: 50 },
  ], bg: [60, 20, 15], pose: true },
];
