// Shared by build.mjs (C for the base) and preview.mjs (software renders): loads a model, resolves the contract's
// fallbacks and moves every mesh into its part's local frame (model units = 4 x game units), with normals.
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PARTS, PART_INDEX, EYES, DL_PART, A_POSE_ANIM, pose, rigidInverse, xform, xdir } from './rig.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CHAR_IDS = ['mario', 'dario', 'trump', 'elon'];

// ---------------------------------------------------------------------------------------------- keys
export const BODY_KEYS = [
  'mario_butt', 'mario_torso',
  'mario_left_arm', 'mario_left_forearm_shared_dl', 'mario_left_hand_closed', 'mario_left_hand_open',
  'mario_right_arm', 'mario_right_forearm_shared_dl', 'mario_right_hand_closed', 'mario_right_hand_open',
  'mario_right_hand_peace', 'mario_right_hand_cap', 'mario_right_hand_cap_wings',
  'mario_left_thigh', 'mario_left_leg_shared_dl', 'mario_left_foot',
  'mario_right_thigh', 'mario_right_leg_shared_dl', 'mario_right_foot',
];
export const HEAD_KEYS = [...EYES.map((e) => `mario_cap_on_eyes_${e}`), ...EYES.map((e) => `mario_cap_off_eyes_${e}`)];
export const ALL_KEYS = [...BODY_KEYS, ...HEAD_KEYS, 'mario_cap_wings'];
export const REQUIRED = ['mario_butt', 'mario_torso', 'mario_cap_on_eyes_front', 'mario_left_arm', 'mario_left_forearm_shared_dl',
  'mario_left_hand_closed', 'mario_right_arm', 'mario_right_forearm_shared_dl', 'mario_right_hand_closed',
  'mario_left_thigh', 'mario_left_leg_shared_dl', 'mario_left_foot', 'mario_right_thigh', 'mario_right_leg_shared_dl', 'mario_right_foot'];

/** the fallback chain of a key (the key itself first) */
export function fallbacks(key) {
  const out = [key];
  let m;
  if ((m = key.match(/^mario_cap_(on|off)_eyes_(\w+)$/))) {
    const caps = m[1] === 'off' ? ['off', 'on'] : ['on'];
    const eyeChain = {
      front: ['front'], half_closed: ['half_closed', 'closed', 'front'], closed: ['closed', 'front'],
      dead: ['dead', 'closed', 'front'], right: ['right', 'front'], left: ['left', 'front'], up: ['up', 'front'], down: ['down', 'front'],
    }[m[2]];
    out.length = 0;
    for (const c of caps) for (const e of eyeChain) out.push(`mario_cap_${c}_eyes_${e}`);
    // cap-off with the cap-on eyes chain last
    return [...new Set(out)];
  }
  if (key === 'mario_right_hand_peace' || key === 'mario_right_hand_cap') out.push('mario_right_hand_open', 'mario_right_hand_closed');
  if (key === 'mario_right_hand_open') out.push('mario_right_hand_closed');
  if (key === 'mario_left_hand_open') out.push('mario_left_hand_closed');
  return out;
}
/** keys whose missing value means "nothing" (not a fallback) */
const NOTHING_IF_MISSING = new Set(['mario_cap_wings', 'mario_right_hand_cap_wings']);

export async function loadModel(id) {
  const file = path.join(HERE, 'models', `${id}.mjs`);
  const mod = await import(pathToFileURL(file).href);
  const out = mod.build({ lod: 0 });
  const meta = mod.meta || { id, name: id.toUpperCase() };
  const lods = {};
  if (meta.lods > 1) for (let l = 1; l < Math.min(3, meta.lods); l++) lods[l] = mod.build({ lod: l }).dls || {};
  if (lods[1] && !lods[2]) lods[2] = lods[1];   // two LODs: the far one draws the medium meshes
  return { meta, dls: out.dls || {}, lods };
}

/** key -> list of meshes (possibly empty = draw nothing), with the fallbacks applied; warnings collected */
export function resolve(model, warn = () => {}) {
  const res = {};
  for (const r of REQUIRED) if (!model.dls[r]) warn(`missing required key ${r}`);
  for (const key of ALL_KEYS) {
    if (model.dls[key] === null || (model.dls[key] === undefined && NOTHING_IF_MISSING.has(key))) { res[key] = []; continue; }
    let got = null;
    for (const k of fallbacks(key)) if (model.dls[k]) { got = model.dls[k]; break; }
    res[key] = got ? [got].flat().filter(Boolean) : [];
  }
  for (const k of Object.keys(model.dls)) if (!ALL_KEYS.includes(k)) warn(`unknown key ${k} (ignored)`);
  return res;
}

// ---------------------------------------------------------------------------------------------- to the part's frame
const A = pose(A_POSE_ANIM, 0);
const AINV = A.map(rigidInverse);

/**
 * a contract mesh -> { part, tris: [{ p: [3][3], n: [3][3], c: [r,g,b], uv: [3][2] | null }], texture } in the part's
 * local frame, model units. Normals: given, else smooth per colour within `smooth` degrees.
 */
export function toLocal(mesh, part, warn = () => {}) {
  if (mesh.part && mesh.part !== part) warn(`mesh for part ${part} says part ${mesh.part}`);
  const pi = PART_INDEX[part];
  const space = mesh.space || 'char';
  const P = mesh.positions, I = mesh.indices;
  const nv = P.length / 3;
  const pos = [], nrm = mesh.normals ? [] : null;
  for (let i = 0; i < nv; i++) {
    const p = [P[i * 3] * 4, P[i * 3 + 1] * 4, P[i * 3 + 2] * 4];
    pos.push(space === 'local' ? p : xform(AINV[pi], p));
    if (nrm) {
      const n = [mesh.normals[i * 3], mesh.normals[i * 3 + 1], mesh.normals[i * 3 + 2]];
      nrm.push(space === 'local' ? n : xdir(AINV[pi], n));
    }
  }
  const colOf = (i) => (mesh.colors ? [mesh.colors[i * 3], mesh.colors[i * 3 + 1], mesh.colors[i * 3 + 2]] : mesh.color || [200, 200, 200]);
  const tris = [];
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t], I[t + 1], I[t + 2]];
    const cs = ids.map(colOf);
    // a triangle takes the colour most of its corners have (materials stay few); all different -> the first
    const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    const c = same(cs[1], cs[2]) ? cs[1] : cs[0];
    tris.push({ ids, p: ids.map((i) => pos[i]), c, uv: mesh.uvs ? ids.map((i) => [mesh.uvs[i * 2], mesh.uvs[i * 2 + 1]]) : null });
  }
  // normals
  const fn = tris.map((t) => {
    const e1 = sub3(t.p[1], t.p[0]), e2 = sub3(t.p[2], t.p[0]);
    const n = cross3(e1, e2); const l = Math.hypot(...n);
    return { n: l > 1e-9 ? n.map((v) => v / l) : [0, 1, 0], a: l };
  });
  const cosLim = Math.cos(((mesh.smooth ?? 60) * Math.PI) / 180);
  // group corners by position (and colour)
  const key = (p, c) => `${Math.round(p[0] * 8)},${Math.round(p[1] * 8)},${Math.round(p[2] * 8)}|${c.join(',')}`;
  const corners = new Map();
  tris.forEach((t, ti) => t.p.forEach((p, k) => {
    const kk = key(p, t.c);
    if (!corners.has(kk)) corners.set(kk, []);
    corners.get(kk).push([ti, k]);
  }));
  for (const [ti, t] of tris.entries()) {
    t.n = [0, 1, 2].map((k) => {
      if (nrm) return norm3(nrm[t.ids[k]]);
      if ((mesh.smooth ?? 60) <= 0) return fn[ti].n;
      const list = corners.get(key(t.p[k], t.c));
      let s = [0, 0, 0];
      for (const [tj] of list) {
        if (dot3(fn[tj].n, fn[ti].n) >= cosLim) s = [s[0] + fn[tj].n[0] * fn[tj].a, s[1] + fn[tj].n[1] * fn[tj].a, s[2] + fn[tj].n[2] * fn[tj].a];
      }
      return norm3(s);
    });
  }
  return { part, tris, texture: mesh.texture || null };
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** the whole resolved model in part frames: key -> [localMesh], with each source mesh converted once */
export function localModel(model, warn = () => {}, cache = new Map()) {
  const res = resolve(model, warn);
  const out = {};
  for (const [key, meshes] of Object.entries(res)) {
    const part = DL_PART[key];
    out[key] = meshes.map((m) => {
      if (!cache.has(m)) cache.set(m, { id: cache.size, ...toLocal(m, part, warn) });
      return cache.get(m);
    });
  }
  return out;
}
/** localModel for a LOD's dls, sharing converted meshes with the high-poly ones (same objects = same local mesh) */
export function localModelShared(model, dls, shared, warn = () => {}) {
  const res = resolve({ ...model, dls }, warn);
  const out = {};
  for (const [key, meshes] of Object.entries(res)) {
    const part = DL_PART[key];
    out[key] = meshes.map((m) => {
      if (!shared.has(m)) shared.set(m, { id: shared.size, ...toLocal(m, part, warn) });
      return shared.get(m);
    });
  }
  return out;
}
export { PARTS, DL_PART };
