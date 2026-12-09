// Pose a part-keyed model with a sampled animation pose: part -> triangles (local) => world triangles (body space,
// decomp units: the game draws them at scale 0.25; Mario faces +Z, y up, his left is +X).
import { PART, worldMatrices, xform, xformDir } from '../rig.mjs';

export function poseModel(model, pose, { scale = {} } = {}) {
  const W = worldMatrices(pose);
  const out = [];
  for (const [part, tris] of Object.entries(model)) {
    const M = W[PART[part]];
    if (!M) throw new Error('unknown part ' + part);
    const s = scale[part] || 1;
    for (const t of tris) out.push({ ...t, p: t.p.map((p) => xform(M, [p[0] * s, p[1] * s, p[2] * s])), n: t.n ? t.n.map((n) => xformDir(M, n)) : null });
  }
  return out;
}
export const offsetTris = (tris, d) => tris.map((t) => ({ ...t, p: t.p.map((p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]) }));
export function bounds(tris) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const p of t.p) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  return { lo, hi };
}
