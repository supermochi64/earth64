// Mario's skeleton (the 20 animated parts of mario_geo_body), SM64's matrix maths and the A-pose: everything the
// character converter and the previews need, with no decomp needed (these are layout numbers, not assets).
// ---------------------------------------------------------------------------------------------- the skeleton
// The 20 animated parts of mario_geo_body in traversal order (= the order of the animation's rotation entries).
// [name, parent index, joint offset from the parent (model units), the part's high-poly display list(s)]
// "dl" lists every switch case of that part (hands: fist, open, peace, cap, wing cap; head: see HEAD below).
export const PARTS = [
  ['root', -1, [0, 0, 0], []],
  ['butt', 0, [0, 0, 0], ['mario_butt']],
  ['torso', 1, [68, 0, 0], ['mario_torso']],
  ['head', 2, [87, 0, 0], ['HEAD']],
  ['l_shoulder', 2, [67, -10, 79], []],
  ['l_arm', 4, [0, 0, 0], ['mario_left_arm']],
  ['l_forearm', 5, [65, 0, 0], ['mario_left_forearm_shared_dl']],
  ['l_hand', 6, [60, 0, 0], ['mario_left_hand_closed', 'mario_left_hand_open']],
  ['r_shoulder', 2, [68, -10, -79], []],
  ['r_arm', 8, [0, 0, 0], ['mario_right_arm']],
  ['r_forearm', 9, [65, 0, 0], ['mario_right_forearm_shared_dl']],
  ['r_hand', 10, [60, 0, 0], ['mario_right_hand_closed', 'mario_right_hand_open', 'mario_right_hand_peace', 'mario_right_hand_cap', 'mario_right_hand_cap_wings']],
  ['l_hip', 1, [13, -8, 42], []],
  ['l_thigh', 12, [0, 0, 0], ['mario_left_thigh']],
  ['l_leg', 13, [89, 0, 0], ['mario_left_leg_shared_dl']],
  ['l_foot', 14, [67, 0, 0], ['mario_left_foot']],
  ['r_hip', 1, [13, -8, -42], []],
  ['r_thigh', 16, [0, 0, 0], ['mario_right_thigh']],
  ['r_leg', 17, [89, 0, 0], ['mario_right_leg_shared_dl']],
  ['r_foot', 18, [67, 0, 0], ['mario_right_foot']],
];
export const PART_INDEX = Object.fromEntries(PARTS.map((p, i) => [p[0], i]));
export const EYES = ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead'];
export const HEAD = [...EYES.map((e) => `mario_cap_on_eyes_${e}`), ...EYES.map((e) => `mario_cap_off_eyes_${e}`)];
// DL name -> the part it hangs on
export const DL_PART = {};
for (const [name, , , dls] of PARTS) for (const d of dls) if (d !== 'HEAD') DL_PART[d] = name;
for (const d of HEAD) DL_PART[d] = 'head';
DL_PART.mario_cap_wings = 'head';   // two copies on the head (GEO_TRANSLATE_ROTATE 142,-51,+-126), drawn by the base

// ---------------------------------------------------------------------------------------------- maths (SM64's)
const S = (a) => Math.sin((a / 0x8000) * Math.PI), C = (a) => Math.cos((a / 0x8000) * Math.PI);
/** mtxf_rotate_xyz_and_translate: row-vector matrix (v' = v * M), rotation angles in SM64 units */
export function rotXYZ(rx, ry, rz, t = [0, 0, 0]) {
  const sx = S(rx), cx = C(rx), sy = S(ry), cy = C(ry), sz = S(rz), cz = C(rz);
  return [
    [cy * cz, cy * sz, -sy, 0],
    [sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy, 0],
    [cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy, 0],
    [t[0], t[1], t[2], 1],
  ];
}
export function mmul(a, b) {   // a * b (row vectors: apply a first)
  const o = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[i][k] * b[k][j];
    o[i][j] = s;
  }
  return o;
}
export const xform = (m, v) => [
  v[0] * m[0][0] + v[1] * m[1][0] + v[2] * m[2][0] + m[3][0],
  v[0] * m[0][1] + v[1] * m[1][1] + v[2] * m[2][1] + m[3][1],
  v[0] * m[0][2] + v[1] * m[1][2] + v[2] * m[2][2] + m[3][2],
];
export const xdir = (m, v) => [
  v[0] * m[0][0] + v[1] * m[1][0] + v[2] * m[2][0],
  v[0] * m[0][1] + v[1] * m[1][1] + v[2] * m[2][1],
  v[0] * m[0][2] + v[1] * m[1][2] + v[2] * m[2][2],
];

/** world matrices (model units, Mario's local object space before GEO_SCALE 0.25) of the 20 parts at a frame;
 *  anim = null: every rotation 0 (the bind pose: every bone along its parent's +X) */
export function pose(anim, frame = 0, { rootTranslate = true } = {}) {
  const rot = anim ? anim.partRot(frame) : PARTS.map(() => [0, 0, 0]);
  const tr = anim && rootTranslate ? anim.trans(frame) : [0, 0, 0];
  const M = [];
  PARTS.forEach(([, parent, off], i) => {
    const t = i === 0 ? [off[0] + tr[0], off[1] + tr[1], off[2] + tr[2]] : off;
    const local = rotXYZ(rot[i][0], rot[i][1], rot[i][2], t);
    M[i] = parent < 0 ? local : mmul(local, M[parent]);
  });
  return M;
}


// MARIO_ANIM_A_POSE frame 0 (root translation and the 20 part rotations), the pose models are built in
export const A_POSE = {"trans":[0,189,0],"rot":[[0,16383,0],[0,0,16545],[0,0,-218],[0,0,533],[32767,32767,16753],[-762,-7817,-11686],[0,0,-3963],[-118,-1664,-3985],[32767,32767,16753],[2332,7987,-11590],[0,0,-3129],[0,0,-4724],[0,0,-16545],[64,86,-17197],[0,0,1355],[149,-247,-13246],[0,0,-16545],[-279,-193,-17326],[0,0,1600],[27,603,-13531]]};
export const A_POSE_ANIM = { name: 'A_POSE', frames: 1, trans: () => A_POSE.trans, partRot: () => A_POSE.rot };

/** inverse of a rigid row-vector matrix (rotation + translation) */
export function rigidInverse(m) {
  const r = [[m[0][0], m[1][0], m[2][0], 0], [m[0][1], m[1][1], m[2][1], 0], [m[0][2], m[1][2], m[2][2], 0], [0, 0, 0, 1]];
  const t = m[3];
  for (let j = 0; j < 3; j++) r[3][j] = -(t[0] * r[0][j] + t[1] * r[1][j] + t[2] * r[2][j]);
  return r;
}
/** the A-pose part matrices in game units (character space = model units / 4) */
export function aPoseFrames() {
  const M = pose(A_POSE_ANIM, 0);
  return M.map((m) => ({ o: xform(m, [0, 0, 0]).map((v) => v / 4), x: xdir(m, [1, 0, 0]), y: xdir(m, [0, 1, 0]), z: xdir(m, [0, 0, 1]), m }));
}
