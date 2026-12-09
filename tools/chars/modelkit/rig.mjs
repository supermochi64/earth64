// Mario's skeleton as the game animates it (high-poly mario_geo_body in actors/mario/geo.inc.c): the 20 animated
// parts in animation order, their parents and their translations (decomp units; the whole body is drawn at scale 0.25).
// Every bone runs along its own local +X (the child sits at +X of its parent). The character models hang their meshes
// on these parts, keyed by the display-list name of the part they replace; the animations stay Mario's, unchanged.

/** [name, parent index, translation] in animation order (geo_process_animated_part visit order) */
export const PARTS = [
  ['root', -1, [0, 0, 0]],
  ['butt', 0, [0, 0, 0]],
  ['torso', 1, [68, 0, 0]],
  ['head', 2, [87, 0, 0]],
  ['l_shoulder', 2, [67, -10, 79]],
  ['l_arm', 4, [0, 0, 0]],
  ['l_forearm', 5, [65, 0, 0]],
  ['l_hand', 6, [60, 0, 0]],
  ['r_shoulder', 2, [68, -10, -79]],
  ['r_arm', 8, [0, 0, 0]],
  ['r_forearm', 9, [65, 0, 0]],
  ['r_hand', 10, [60, 0, 0]],
  ['l_hip', 1, [13, -8, 42]],
  ['l_thigh', 12, [0, 0, 0]],
  ['l_leg', 13, [89, 0, 0]],
  ['l_foot', 14, [67, 0, 0]],
  ['r_hip', 1, [13, -8, -42]],
  ['r_thigh', 16, [0, 0, 0]],
  ['r_leg', 17, [89, 0, 0]],
  ['r_foot', 18, [67, 0, 0]],
];
export const PART = Object.fromEntries(PARTS.map((p, i) => [p[0], i]));

/** The display lists a character replaces: decomp DL name -> the part it hangs on. The face and hands are switch
 *  cases (eyes, cap on/off, hand states); every one of them gets its own mesh. Names are Mario's high-poly ones. */
export const SLOTS = {
  mario_butt: 'butt',
  mario_torso: 'torso',
  mario_left_arm: 'l_arm',
  mario_left_forearm_shared_dl: 'l_forearm',
  mario_right_arm: 'r_arm',
  mario_right_forearm_shared_dl: 'r_forearm',
  mario_left_thigh: 'l_thigh',
  mario_left_leg_shared_dl: 'l_leg',
  mario_left_foot: 'l_foot',
  mario_right_thigh: 'r_thigh',
  mario_right_leg_shared_dl: 'r_leg',
  mario_right_foot: 'r_foot',
  // face: geo_switch_mario_cap_on_off x geo_switch_mario_eyes (front, half, closed, right, left, up, down, dead)
  ...Object.fromEntries(['cap_on', 'cap_off'].flatMap((c) => ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead']
    .map((e) => [`mario_${c}_eyes_${e}`, 'head']))),
  // hands: geo_switch_mario_hand (0 fists, 1 open, 2 peace (right), 3 cap in hand, 4 wing cap in hand)
  mario_left_hand_closed: 'l_hand',
  mario_left_hand_open: 'l_hand',
  mario_right_hand_closed: 'r_hand',
  mario_right_hand_open: 'r_hand',
  mario_right_hand_peace: 'r_hand',
  mario_right_hand_cap: 'r_hand',
};
export const EYE_STATES = ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead'];

// ------------------------------------------------------------------------------------------------ matrices
// SM64 row-vector convention: p_world = p_local * M_local * M_parent; M_local = R(x,y,z) then translate.
const S = (a) => Math.sin((a / 0x8000) * Math.PI), C = (a) => Math.cos((a / 0x8000) * Math.PI);
/** mtxf_rotate_xyz_and_translate as a 4x4 row-major Float64Array */
export function partMatrix(t, r) {
  const sx = S(r[0]), cx = C(r[0]), sy = S(r[1]), cy = C(r[1]), sz = S(r[2]), cz = C(r[2]);
  return Float64Array.from([
    cy * cz, cy * sz, -sy, 0,
    sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy, 0,
    cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy, 0,
    t[0], t[1], t[2], 1,
  ]);
}
export function mul(a, b) { // a * b (row-major, row vectors)
  const o = new Float64Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j]; o[i * 4 + j] = s;
  }
  return o;
}
export const xform = (m, p) => [p[0] * m[0] + p[1] * m[4] + p[2] * m[8] + m[12], p[0] * m[1] + p[1] * m[5] + p[2] * m[9] + m[13], p[0] * m[2] + p[1] * m[6] + p[2] * m[10] + m[14]];
export const xformDir = (m, p) => [p[0] * m[0] + p[1] * m[4] + p[2] * m[8], p[0] * m[1] + p[1] * m[5] + p[2] * m[9], p[0] * m[2] + p[1] * m[6] + p[2] * m[10]];
/** inverse of a rigid (rotation + translation) matrix */
export function invRigid(m) {
  const o = new Float64Array(16);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 4 + j] = m[j * 4 + i];
  for (let j = 0; j < 3; j++) o[12 + j] = -(m[12] * o[j] + m[13] * o[4 + j] + m[14] * o[8 + j]);
  o[15] = 1;
  return o;
}

/** pose: { trans: [x,y,z], rot: [[x,y,z] x 20] } (s16 angles) -> world matrices (body space, decomp units) per part */
export function worldMatrices(pose) {
  const W = [];
  PARTS.forEach(([, parent, t], i) => {
    const tt = i === 0 ? [t[0] + pose.trans[0], t[1] + pose.trans[1], t[2] + pose.trans[2]] : t;
    const L = partMatrix(tt, pose.rot[i]);
    W.push(parent < 0 ? L : mul(L, W[parent]));
  });
  return W;
}
