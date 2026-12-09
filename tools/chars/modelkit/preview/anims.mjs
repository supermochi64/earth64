// Mario's animations for the preview, read at run time from a local decomp tree ($E64_DECOMP/assets/anims, extracted
// from the user's own ROM). Nothing of it is written into this repository.
import fs from 'node:fs';
import path from 'node:path';
import { PARTS } from '../rig.mjs';

const ANIM_FLAG_HOR_TRANS = 1 << 3, ANIM_FLAG_VERT_TRANS = 1 << 4, ANIM_FLAG_6 = 1 << 6;

export function decompDir() {
  const d = process.env.E64_DECOMP || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../out/base/pristine');
  if (!fs.existsSync(path.join(d, 'assets/anims'))) throw new Error('set E64_DECOMP to an extracted sm64 decomp tree');
  return d;
}

const num = (s) => { s = s.trim(); return s.startsWith('0x') || s.startsWith('-0x') ? parseInt(s, 16) : parseInt(s, 10); };
const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v);

let cache = null;
/** id (number) -> { id, name, flags, frames, loopStart, loopEnd, values, index } */
export function loadAnims() {
  if (cache) return cache;
  const D = decompDir();
  const names = {};
  for (const m of fs.readFileSync(path.join(D, 'include/mario_animation_ids.h'), 'utf8').matchAll(/\/\* (0x[0-9A-F]+) \*\/ MARIO_ANIM_(\w+)/g)) names[parseInt(m[1], 16)] = m[2];
  const out = {};
  for (const f of fs.readdirSync(path.join(D, 'assets/anims')).filter((f) => /^anim_.*\.inc\.c$/.test(f))) {
    const src = fs.readFileSync(path.join(D, 'assets/anims', f), 'utf8');
    const arrays = {};
    for (const m of src.matchAll(/static const (?:u16|s16) (\w+)\[\] = \{([^}]*)\}/g)) arrays[m[1]] = m[2].split(',').filter((x) => x.trim()).map(num);
    for (const m of src.matchAll(/static const struct Animation anim_([0-9A-F]+)\[\] = \{([^}]*)\}/g)) {
      const id = parseInt(m[1], 16);
      const f2 = m[2].split(',').map((x) => x.trim()).filter(Boolean);
      const values = arrays[f2[6]].map(s16), index = arrays[f2[7]];
      out[id] = { id, name: names[id] || `ANIM_${m[1]}`, flags: num(f2[0]), yDiv: num(f2[1]), start: num(f2[2]), loopStart: num(f2[3]), loopEnd: num(f2[4]), values, index };
    }
  }
  return (cache = out);
}
export const animByName = (name) => Object.values(loadAnims()).find((a) => a.name === name);

/** sample a pose (frame clamped like retrieve_animation_index) */
export function samplePose(anim, frame) {
  const f = Math.max(0, Math.round(frame));
  let ai = 0;
  const get = () => { const n = anim.index[ai * 2], o = anim.index[ai * 2 + 1]; ai++; return anim.values[o + (f < n ? f : n - 1)]; };
  const trans = [0, 0, 0];
  // the root's translation triple comes first; ANIM_FLAG bits only choose which of it is applied
  const t = [get(), get(), get()];
  if (anim.flags & ANIM_FLAG_HOR_TRANS) trans[1] = t[1];
  else if (anim.flags & ANIM_FLAG_VERT_TRANS) { trans[0] = t[0]; trans[2] = t[2]; }
  else if (!(anim.flags & ANIM_FLAG_6)) { trans[0] = t[0]; trans[1] = t[1]; trans[2] = t[2]; }
  const rot = PARTS.map(() => [get(), get(), get()]);
  return { trans, rot };
}
export const frameCount = (anim) => Math.max(1, anim.loopEnd);
