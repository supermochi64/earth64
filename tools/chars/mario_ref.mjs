// Mario's rig from the decompilation: the skeleton (joint offsets of mario_geo_body, high poly), the animations, and
// (reference only, for previews and comparisons on a developer's machine) the vanilla part meshes.
//
// DEV ONLY. Reads the decomp folder given by $E64_DECOMP (a pristine n64decomp/sm64 tree). Nothing it returns may be
// written into a shipped file: tools/chars/build.mjs only takes the skeleton offsets (numbers that are also in
// docs/CHARACTERS.md) and the DL *names* from here, never Mario's geometry, textures or animations.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DECOMP = process.env.E64_DECOMP || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../out/base/pristine');

export * from './rig.mjs';
import { PARTS } from './rig.mjs';

// ---------------------------------------------------------------------------------------------- animations
const ANIM_FILES = {};
function animSource() {
  const dir = path.join(DECOMP, 'assets/anims');
  const ids = fs.readFileSync(path.join(DECOMP, 'include/mario_animation_ids.h'), 'utf8');
  const byName = {};
  for (const m of ids.matchAll(/\/\* 0x([0-9A-F]+) \*\/ (MARIO_ANIM_\w+)/g)) byName[m[2]] = parseInt(m[1], 16);
  return { dir, byName };
}
/** loads MARIO_ANIM_<name> (e.g. 'RUNNING' or 'MARIO_ANIM_RUNNING') -> { frames, partRot(f) -> [[rx,ry,rz]...20], trans(f) } */
export function loadAnim(name) {
  const { dir, byName } = animSource();
  const full = name.startsWith('MARIO_ANIM_') ? name : `MARIO_ANIM_${name}`;
  const id = byName[full];
  if (id === undefined) throw new Error(`no animation ${full}`);
  const hex = id.toString(16).toUpperCase().padStart(2, '0');
  const file = fs.readdirSync(dir).find((f) => new RegExp(`^anim_(.*_)?${hex}(_.*)?\\.inc\\.c$`).test(f));
  const src = ANIM_FILES[file] ||= fs.readFileSync(path.join(dir, file), 'utf8');
  const head = src.match(new RegExp(`struct Animation anim_${hex}\\[\\] = \\{([^}]*)\\}`));
  const f = head[1].split(',').map((s) => s.trim());
  const loopEnd = parseInt(f[4]);
  const valName = f[6], idxName = f[7];
  const nums = (n) => src.match(new RegExp(`${n}\\[\\] = \\{([^}]*)\\}`))[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const v = parseInt(s); return v;
  });
  const idx = nums(idxName), valsU = nums(valName);
  const vals = valsU.map((v) => (v > 0x7fff ? v - 0x10000 : v));
  const get = (k, fr) => { const cnt = idx[k * 2], off = idx[k * 2 + 1]; return vals[off + (fr < cnt ? fr : cnt - 1)]; };
  return {
    name: full, frames: loopEnd,
    trans: (fr) => [get(0, fr), get(1, fr), get(2, fr)],
    partRot: (fr) => PARTS.map((_, i) => [get(3 + i * 3, fr), get(4 + i * 3, fr), get(5 + i * 3, fr)]),
  };
}

// ---------------------------------------------------------------------------------------------- vanilla meshes (dev only)
let MODEL = null;
/** parses actors/mario/model.inc.c: lights, vertex groups, display lists. Returns meshOf(dlName) -> mesh */
export function marioModel() {
  if (MODEL) return MODEL;
  const src = fs.readFileSync(path.join(DECOMP, 'actors/mario/model.inc.c'), 'utf8');
  const lights = {};
  for (const m of src.matchAll(/Lights1 (\w+) = gdSPDefLights1\(([^)]*)\)/g)) {
    const v = m[2].split(',').map((s) => parseInt(s));
    lights[m[1]] = { amb: v.slice(0, 3), dif: v.slice(3, 6) };
  }
  const vtx = {};
  for (const m of src.matchAll(/Vtx (\w+)\[\] = \{([\s\S]*?)\n\};/g)) {
    vtx[m[1]] = [...m[2].matchAll(/\{\{\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\},\s*\d+,\s*\{\s*(-?\d+),\s*(-?\d+)\},\s*\{\s*(0x[0-9a-f]+),\s*(0x[0-9a-f]+),\s*(0x[0-9a-f]+)/gi)]
      .map((v) => ({ p: [+v[1], +v[2], +v[3]], uv: [+v[4], +v[5]], n: [v[6], v[7], v[8]].map((h) => { const x = parseInt(h); return (x > 127 ? x - 256 : x) / 127; }) }));
  }
  const gfx = {};
  for (const m of src.matchAll(/Gfx (\w+)\[\] = \{([\s\S]*?)\n\};/g)) gfx[m[1]] = m[2];
  function meshOf(name) {
    const out = { positions: [], normals: [], colors: [], indices: [], textured: [] };
    let cur = [], col = [200, 200, 200], tex = false;
    const run = (n) => {
      const body = gfx[n];
      if (!body) return;
      for (const line of body.split('\n')) {
        let m;
        if ((m = line.match(/gsSPLight\(&(\w+)\.l/))) { const L = lights[m[1]]; if (L) col = L.dif; }
        else if (/gsSPTexture\(.*G_ON/.test(line)) tex = true;
        else if (/gsSPTexture\(.*G_OFF/.test(line)) tex = false;
        else if ((m = line.match(/gsSPVertex\((\w+)(?:\s*\+\s*(\d+))?,\s*(\d+),\s*(\d+)\)/))) {
          const g = vtx[m[1]], off = +(m[2] || 0), cnt = +m[3], v0 = +m[4];
          for (let i = 0; i < cnt; i++) cur[v0 + i] = g[off + i];
        } else if ((m = line.match(/gsSP2Triangles\(\s*(\d+),\s*(\d+),\s*(\d+),\s*\w+,\s*(\d+),\s*(\d+),\s*(\d+)/))) {
          tri(+m[1], +m[2], +m[3]); tri(+m[4], +m[5], +m[6]);
        } else if ((m = line.match(/gsSP1Triangle\(\s*(\d+),\s*(\d+),\s*(\d+)/))) tri(+m[1], +m[2], +m[3]);
        else if ((m = line.match(/gsSPDisplayList\((\w+)\)/))) run(m[1]);
      }
    };
    const tri = (a, b, c) => {
      for (const k of [a, b, c]) {
        const v = cur[k];
        out.positions.push(...v.p); out.normals.push(...v.n); out.colors.push(...col);
        out.indices.push(out.indices.length);
      }
      out.textured.push(tex);
    };
    run(name);
    return out;
  }
  MODEL = { meshOf, names: Object.keys(gfx) };
  return MODEL;
}
