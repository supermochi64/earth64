// Character -> posed triangles -> images. Shared by the sheet and the joint-gap check.
import { poseModel } from './pose.mjs';
import { Raster } from './raster.mjs';
import { marioModel } from './mario_ref.mjs';
import { animByName, samplePose } from './anims.mjs';

/** the default look per part (eyes open, cap on, fists) */
export const DEFAULT_SLOTS = {
  butt: 'mario_butt', torso: 'mario_torso', head: 'mario_cap_on_eyes_front',
  l_arm: 'mario_left_arm', l_forearm: 'mario_left_forearm_shared_dl', l_hand: 'mario_left_hand_closed',
  r_arm: 'mario_right_arm', r_forearm: 'mario_right_forearm_shared_dl', r_hand: 'mario_right_hand_closed',
  l_thigh: 'mario_left_thigh', l_leg: 'mario_left_leg_shared_dl', l_foot: 'mario_left_foot',
  r_thigh: 'mario_right_thigh', r_leg: 'mario_right_leg_shared_dl', r_foot: 'mario_right_foot',
};

export function shapeTris(shape) {
  return shape.t.map((tri) => {
    const V = tri.map((i) => shape.v[i]);
    const tex = shape.tex && V.every((v) => v.uv) ? shape.tex : null;
    return { p: V.map((v) => v.p), n: V.map((v) => v.n), c: V.map((v) => v.c), uv: tex ? V.map((v) => [v.uv[0] * tex.w, v.uv[1] * tex.h]) : null, tex, mod: shape.texMode === 'modulate' };
  });
}
/** part -> local triangles for a character, with per-part slot overrides ({ head: 'mario_cap_on_eyes_closed' }) */
export function charModel(ch, over = {}) {
  const out = {};
  for (const [part, slot] of Object.entries({ ...DEFAULT_SLOTS, ...over })) out[part] = (ch.slots[slot]?.shapes || []).flatMap(shapeTris);
  return out;
}
export function countTris(ch, over = {}) { return Object.values(charModel(ch, over)).reduce((n, t) => n + t.length, 0); }

const MARIO_SLOT = (slot) => slot.replace('_shared_dl', '_shared_dl');
/** Mario with the same slot overrides */
export function marioFor(over = {}) {
  const o = {};
  for (const [part, slot] of Object.entries(over)) o[part] = [MARIO_SLOT(slot)];
  return marioModel(o);
}

export function poseOf(animName, frame) { return samplePose(animByName(animName), frame); }

/** render posed triangle lists side by side: items = [{ tris, dx }] */
export function renderTris(tris, cam, w, h, o = {}) {
  const R = new Raster(w, h, o.ss ?? 2, o.bg);
  if (o.ground !== false) R.draw(groundTris(o.groundY ?? 0, o.groundR ?? 900), cam);
  R.draw(tris, cam, { qa: o.qa });
  return R;
}
export function groundTris(y, r) {
  const t = [], n = 16, c = [0.42, 0.62, 0.3], c2 = [0.36, 0.55, 0.26];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x0 = -r + (2 * r * i) / n, z0 = -r + (2 * r * j) / n, x1 = x0 + (2 * r) / n, z1 = z0 + (2 * r) / n;
    const col = (i + j) % 2 ? c : c2, N = [[0, 1, 0], [0, 1, 0], [0, 1, 0]];
    t.push({ p: [[x0, y, z0], [x0, y, z1], [x1, y, z1]], n: N, c: [col, col, col], uv: null, tex: null });
    t.push({ p: [[x0, y, z0], [x1, y, z1], [x1, y, z0]], n: N, c: [col, col, col], uv: null, tex: null });
  }
  return t;
}
export { poseModel };
