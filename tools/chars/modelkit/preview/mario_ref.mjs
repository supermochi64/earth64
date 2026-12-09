// Mario himself for the side-by-side preview: his high-poly display lists interpreted straight from a local decomp
// tree (actors/mario/model.inc.c) and the extracted textures of a local build. Preview only: none of his meshes or
// textures are ever written into this repository.
import fs from 'node:fs';
import path from 'node:path';
import { decompDir } from './anims.mjs';
import { readPNG } from '../png.mjs';

function texDir() {
  const cands = [process.env.E64_MARIO_TEX].filter(Boolean);
  return cands.find((d) => fs.existsSync(path.join(d, 'mario_eyes_center.rgba16.png')));
}
const num = (s) => { s = s.trim(); return /^-?0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10); };
const sb = (v) => (v > 127 ? v - 256 : v);

let cache = null;
function parse() {
  if (cache) return cache;
  const src = fs.readFileSync(path.join(decompDir(), 'actors/mario/model.inc.c'), 'utf8');
  const lights = {}, vtx = {}, gfx = {}, texFile = {};
  for (const m of src.matchAll(/static const Lights1 (\w+) = gdSPDefLights1\(([^)]*)\)/g)) {
    const v = m[2].split(',').map(num); lights[m[1]] = [v[3] / 255, v[4] / 255, v[5] / 255];
  }
  for (const m of src.matchAll(/static const Texture (\w+)\[\] = \{\s*#include "([^"]+)"/g)) texFile[m[1]] = path.basename(m[2]).replace(/\.inc\.c$/, '.png');
  for (const m of src.matchAll(/static const Vtx (\w+)\[\] = \{([\s\S]*?)\n\};/g)) {
    vtx[m[1]] = [...m[2].matchAll(/\{\{\{([^}]*)\},\s*\w+,\s*\{([^}]*)\},\s*\{([^}]*)\}\}\}/g)].map((e) => {
      const p = e[1].split(',').map(num), st = e[2].split(',').map(num), c = e[3].split(',').map(num);
      return { p, st, c };
    });
  }
  for (const m of src.matchAll(/const Gfx (\w+)\[\] = \{([\s\S]*?)\n\};/g)) gfx[m[1]] = [...m[2].matchAll(/(gs\w+)\(([^;]*?)\),?\s*$/gm)].map((e) => [e[1], e[2]]);
  return (cache = { lights, vtx, gfx, texFile });
}

const texCache = {};
function loadTex(name) {
  const { texFile } = parse();
  if (texCache[name] !== undefined) return texCache[name];
  const d = texDir();
  const f = d && texFile[name] ? path.join(d, texFile[name]) : null;
  return (texCache[name] = f && fs.existsSync(f) ? readPNG(f) : null);
}

/** interpret DL `name` -> triangles in that part's local space: { p:[3], n:[3], c:[3], uv:[3]|null, tex } */
export function marioDL(name, state = { light: [1, 1, 1], tex: null, texOn: false, comb: '' }) {
  const { lights, vtx, gfx } = parse();
  const tris = [];
  const run = (dl) => {
    const buf = [];
    for (const [op, args] of gfx[dl] || []) {
      if (op === 'gsSPDisplayList') run(args.trim());
      else if (op === 'gsSPLight') { const m = args.match(/&(\w+)\.l/); if (m) state.light = lights[m[1]]; }
      else if (op === 'gsDPSetCombineMode') state.comb = args;
      else if (op === 'gsSPTexture') state.texOn = /G_ON/.test(args);
      else if (op === 'gsDPSetTextureImage') state.tex = args.split(',').pop().trim();
      else if (op === 'gsDPLoadTextureBlock') state.tex = args.split(',')[0].trim();
      else if (op === 'gsSPVertex') {
        const [a, n, v0] = args.split(',').map((x) => x.trim());
        const [arr, off] = a.includes('+') ? [a.split('+')[0].trim(), num(a.split('+')[1])] : [a, 0];
        for (let i = 0; i < num(n); i++) buf[num(v0) + i] = vtx[arr][off + i];
      } else if (op === 'gsSP1Triangle' || op === 'gsSP2Triangles') {
        const ix = args.split(',').map(num);
        const emit = (a, b, c) => {
          const vs = [buf[a], buf[b], buf[c]];
          const textured = state.texOn && /BLENDRGB|DECAL|MODULATE/.test(state.comb) && state.tex;
          tris.push({
            p: vs.map((v) => v.p), n: vs.map((v) => { const n = [sb(v.c[0]), sb(v.c[1]), sb(v.c[2])]; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); }),
            c: vs.map(() => state.light), uv: textured ? vs.map((v) => [v.st[0] / 32, v.st[1] / 32]) : null, tex: textured ? loadTex(state.tex) : null,
          });
        };
        emit(ix[0], ix[1], ix[2]);
        if (op === 'gsSP2Triangles') emit(ix[4], ix[5], ix[6]);
      }
    }
  };
  run(name);
  return tris;
}

/** Mario's default high-poly look: part name -> DL names (eyes open, cap on, fists) */
export const MARIO_PARTS = {
  butt: ['mario_butt'], torso: ['mario_torso'], head: ['mario_cap_on_eyes_front'],
  l_arm: ['mario_left_arm'], l_forearm: ['mario_left_forearm_shared_dl'], l_hand: ['mario_left_hand_closed'],
  r_arm: ['mario_right_arm'], r_forearm: ['mario_right_forearm_shared_dl'], r_hand: ['mario_right_hand_closed'],
  l_thigh: ['mario_left_thigh'], l_leg: ['mario_left_leg_shared_dl'], l_foot: ['mario_left_foot'],
  r_thigh: ['mario_right_thigh'], r_leg: ['mario_right_leg_shared_dl'], r_foot: ['mario_right_foot'],
};
/** part -> triangle list, in geo order so the shared colours carry over like on the RDP */
export function marioModel(overrides = {}) {
  const order = ['butt', 'torso', 'head', 'l_arm', 'l_forearm', 'l_hand', 'r_arm', 'r_forearm', 'r_hand', 'l_thigh', 'l_leg', 'l_foot', 'r_thigh', 'r_leg', 'r_foot'];
  const state = { light: [1, 1, 1], tex: null, texOn: false, comb: '' };
  const out = {};
  for (const p of order) out[p] = (overrides[p] || MARIO_PARTS[p]).flatMap((dl) => marioDL(dl, state));
  return out;
}
