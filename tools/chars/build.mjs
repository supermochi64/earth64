#!/usr/bin/env node
// The character converter: tools/chars/models/<id>.mjs (docs/CHARACTERS.md) -> F3DEX2 display lists for the base.
//
//   node tools/chars/build.mjs            all characters -> base/src/earth64/e64_chardata.c (+ e64_charmap.h)
//   node tools/chars/build.mjs bario      check one model: triangles / bytes per key, warnings (writes nothing)
//
// Output: one C file compiled into its own ROM segment at 0x06000000 (sm64.ld.patch "e64chars"): every character's
// vertices, Lights1, geometry and per-key display lists, the metal variants, the HUD icon (32x32 RGBA16, rendered
// from the model) and the select screen's stage. The base DMAs one character's byte range into a pool buffer and
// points segment 6 at (buffer - its offset), see e64_chars.c.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localModel, localModelShared, loadModel, ALL_KEYS, CHAR_IDS } from './convert.mjs';
import { posedTris, render } from './preview.mjs';
import { A_POSE_ANIM } from './rig.mjs';
import { stageMeshes } from './stage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT_DIR = path.join(ROOT, 'base/src/earth64');
const OUT_H = path.join(ROOT, 'base/src/earth64/e64_charmap.h');

// ---------------------------------------------------------------------------------------------- Mario's DL names
// Every display list mario_geo draws, in a fixed order: the swap finds a node's list in this table and puts the
// character's list for the same index there (normal or metal by the node's cap-effect branch).
export const MARIO_DLS = [
  'mario_butt', 'mario_torso', 'mario_left_arm', 'mario_left_forearm_shared_dl', 'mario_left_hand_closed', 'mario_left_hand_open',
  'mario_right_arm', 'mario_right_forearm_shared_dl', 'mario_right_hand_closed', 'mario_right_hand_open', 'mario_right_hand_peace',
  'mario_right_hand_cap', 'mario_right_hand_cap_wings', 'mario_left_thigh', 'mario_left_leg_shared_dl', 'mario_left_foot',
  'mario_right_thigh', 'mario_right_leg_shared_dl', 'mario_right_foot', 'mario_cap_wings', 'mario_cap_wings_transparent',
  ...['on', 'off'].flatMap((c) => ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead'].map((e) => `mario_cap_${c}_eyes_${e}`)),
  ...['on', 'off'].flatMap((c) => ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead'].map((e) => `mario_low_poly_cap_${c}_eyes_${e}`)),
  'mario_left_arm_shared_dl', 'mario_left_hand_closed_shared_dl', 'mario_left_hand_open_shared_dl', 'mario_right_arm_shared_dl',
  'mario_right_hand_peace_shared_dl', 'mario_right_thigh_shared_dl', 'mario_left_foot_shared_dl',
  ...['medium_poly', 'low_poly'].flatMap((l) => ['butt', 'torso', 'left_arm', 'left_arm_shared_dl', 'left_forearm_shared_dl', 'left_hand_closed',
    'left_hand_closed_shared_dl', 'left_thigh', 'left_leg_shared_dl', 'left_foot', 'left_foot_shared_dl', 'right_arm', 'right_arm_shared_dl',
    'right_forearm_shared_dl', 'right_hand_closed', 'right_thigh', 'right_thigh_shared_dl', 'right_leg_shared_dl', 'right_foot'].map((n) => `mario_${l}_${n}`)),
  'mario_metal_butt', 'mario_metal_torso_shared_dl', 'mario_metal_cap_on_shared_dl', 'mario_metal_cap_off_shared_dl', 'mario_metal_cap_wings',
  'mario_metal_cap_wings_transparent', 'mario_metal_left_thigh', 'mario_metal_right_foot', 'mario_metal_right_hand_closed', 'mario_metal_right_hand_open',
  'mario_metal_right_hand_cap_shared_dl', 'mario_metal_right_hand_cap_shared_dl_wings',
  ...['medium_poly', 'low_poly'].flatMap((l) => ['butt', 'torso', 'left_thigh', 'right_foot', 'right_hand_closed'].map((n) => `mario_metal_${l}_${n}`)),
  'mario_metal_low_poly_cap_on', 'mario_metal_low_poly_cap_off',
];

/** a Mario DL name -> { key (contract key), lod (0 high, 1 medium, 2 low) } */
export function keyOf(name) {
  let n = name.replace(/^mario_/, '');
  let lod = 0;
  if (n.includes('medium_poly_')) { lod = 1; n = n.replace('medium_poly_', ''); }
  if (n.includes('low_poly_')) { lod = 2; n = n.replace('low_poly_', ''); }
  n = n.replace(/^metal_/, '');
  n = n.replace('_shared_dl_wings', '_wings').replace(/_shared_dl$/, '').replace(/_transparent$/, '');
  if (/^cap_(on|off)$/.test(n)) n += '_eyes_front';
  const SHARED = { left_forearm: 'left_forearm_shared_dl', right_forearm: 'right_forearm_shared_dl', left_leg: 'left_leg_shared_dl', right_leg: 'right_leg_shared_dl' };
  n = SHARED[n] || n;
  const key = `mario_${n}`;
  if (!ALL_KEYS.includes(key)) throw new Error(`no key for ${name} (${key})`);
  return { key, lod };
}

// ---------------------------------------------------------------------------------------------- C emission
const LIGHT_DIR = '0x28, 0x28, 0x28';
const hex2 = (v) => `0x${(v & 255).toString(16).padStart(2, '0')}`;

class Emitter {
  constructor(prefix) { this.prefix = prefix; this.out = []; this.bytes = 0; this.n = 0; this.lights = new Map(); this.textures = new Map(); }
  name(kind) { return `${this.prefix}_${kind}${this.n++}`; }
  light(c) {
    const k = c.join(',');
    if (this.lights.has(k)) return this.lights.get(k);
    const nm = this.name('l');
    const amb = c.map((v) => Math.round(v / 2));
    this.out.push(`static const Lights1 ${nm} = gdSPDefLights1(${amb.map(hex2).join(', ')}, ${c.map(hex2).join(', ')}, ${LIGHT_DIR});`);
    this.bytes += 24;
    this.lights.set(k, nm);
    return nm;
  }
  texture(tex) {
    if (this.textures.has(tex)) return this.textures.get(tex);
    const nm = this.name('tex');
    const px = [];
    for (let i = 0; i < tex.width * tex.height; i++) {
      const r = tex.rgba[i * 4], g = tex.rgba[i * 4 + 1], b = tex.rgba[i * 4 + 2], a = tex.rgba[i * 4 + 3];
      px.push(((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | (a >= 128 ? 1 : 0));
    }
    this.out.push(`static const u16 ${nm}[] __attribute__((aligned(8))) = {\n${chunk(px.map((v) => `0x${v.toString(16).padStart(4, '0')}`), 12)}\n};`);
    this.bytes += px.length * 2;
    const t = { nm, w: tex.width, h: tex.height, decal: tex.combine === 'decal' };
    this.textures.set(tex, t);
    return t;
  }
  /** a geometry sub-DL for triangles of one material: vertices batched <= 32 */
  geometry(tris, tex) {
    const vname = this.name('v'), gname = this.name('g');
    const verts = [], cmds = [];
    let batch = new Map(), batchTris = [], start = 0;
    const flush = () => {
      if (!batchTris.length) return;
      cmds.push(`gsSPVertex(${vname} + ${start}, ${batch.size}, 0)`);
      for (let i = 0; i < batchTris.length; i += 2) {
        const a = batchTris[i], b = batchTris[i + 1];
        cmds.push(b ? `gsSP2Triangles(${a.join(', ')}, 0x0, ${b.join(', ')}, 0x0)` : `gsSP1Triangle(${a.join(', ')}, 0x0)`);
      }
      start = verts.length; batch = new Map(); batchTris = [];
    };
    for (const t of tris) {
      const keys = [0, 1, 2].map((k) => {
        const p = t.p[k].map((v) => Math.round(v)), n = t.n[k].map((v) => Math.max(-127, Math.min(127, Math.round(v * 127))));
        const uv = tex && t.uv ? [Math.round(t.uv[k][0] * tex.w * 32), Math.round(t.uv[k][1] * tex.h * 32)] : [0, 0];
        return { k: `${p}|${n}|${uv}`, p, n, uv };
      });
      const fresh = keys.filter((v) => !batch.has(v.k)).map((v) => v.k);
      if (batch.size + new Set(fresh).size > 32) flush();
      const idx = keys.map((v) => {
        if (!batch.has(v.k)) {
          batch.set(v.k, batch.size);
          verts.push(`{{{${v.p.join(', ')}}, 0, {${v.uv.join(', ')}}, {${v.n.map(hex2).join(', ')}, 0xff}}}`);
        }
        return batch.get(v.k);
      });
      if (idx[0] === idx[1] || idx[1] === idx[2] || idx[0] === idx[2]) continue;   // degenerate after rounding
      batchTris.push(idx);
    }
    flush();
    if (!verts.length) return null;
    this.out.push(`static const Vtx ${vname}[] = {\n${chunk(verts, 1, '    ')}\n};`);
    this.out.push(`static const Gfx ${gname}[] = {\n${cmds.map((c) => `    ${c},`).join('\n')}\n    gsSPEndDisplayList(),\n};`);
    this.bytes += verts.length * 16 + (cmds.length + 1) * 8;
    return { gname, tris: tris.length, verts: verts.length };
  }
  dl(nm, cmds, isStatic = true) {
    const k = cmds.join(';');
    this.dls ||= new Map();
    if (isStatic && this.dls.has(k)) return this.dls.get(k);
    if (isStatic) this.dls.set(k, nm);
    this.out.push(`${isStatic ? 'static ' : ''}const Gfx ${nm}[] = {\n${cmds.map((c) => `    ${c},`).join('\n')}\n    gsSPEndDisplayList(),\n};`);
    this.bytes += (cmds.length + 1) * 8;
    return nm;
  }
}
const chunk = (arr, per, ind = '    ') => {
  const lines = [];
  for (let i = 0; i < arr.length; i += per) lines.push(ind + arr.slice(i, i + per).join(', ') + ',');
  return lines.join('\n');
};

/** one local mesh -> [{ light colour, texture, geometry }] per material */
function meshParts(em, lm) {
  if (lm._parts) return lm._parts;
  const groups = new Map();
  for (const t of lm.tris) {
    const k = t.c.join(',');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  lm._parts = [];
  const tex = lm.texture ? em.texture(lm.texture) : null;
  for (const [k, tris] of groups) {
    const g = em.geometry(tris, tex);
    if (g) lm._parts.push({ c: k.split(',').map(Number), tex, g });
  }
  return lm._parts;
}

function materialCmds(em, parts) {
  const cmds = ['gsDPPipeSync()'];
  let curTex = null, combine = null;
  for (const p of parts) {
    // texture.combine 'decal' (CHARMODELS' eyes): texel over the lit material by the texel's alpha, so transparent
    // texels show exactly the lit skin around them; 'modulate' (default): texel x shade
    const want = p.tex ? (p.tex.decal ? 'E64_CC_DECALFADEA' : 'G_CC_MODULATERGBFADEA') : 'G_CC_SHADEFADEA';
    if (want !== combine) {
      cmds.push(want === 'E64_CC_DECALFADEA'
        ? 'gsDPSetCombineLERP(TEXEL0, SHADE, TEXEL0_ALPHA, SHADE, 0, 0, 0, ENVIRONMENT, TEXEL0, SHADE, TEXEL0_ALPHA, SHADE, 0, 0, 0, ENVIRONMENT)'
        : `gsDPSetCombineMode(${want}, ${want})`);
      combine = want;
    }
    if (p.tex && p.tex !== curTex) {
      cmds.push(`gsDPLoadTextureBlock(${p.tex.nm}, G_IM_FMT_RGBA, G_IM_SIZ_16b, ${p.tex.w}, ${p.tex.h}, 0, G_TX_WRAP | G_TX_NOMIRROR, G_TX_WRAP | G_TX_NOMIRROR, ${Math.log2(p.tex.w)}, ${Math.log2(p.tex.h)}, G_TX_NOLOD, G_TX_NOLOD)`);
      cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON)');
      curTex = p.tex;
    } else if (!p.tex && curTex) { cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF)'); curTex = null; }
    const l = em.light(p.c);
    cmds.push(`gsSPLight(&${l}.l, 1)`, `gsSPLight(&${l}.a, 2)`, `gsSPDisplayList(${p.g.gname})`);
  }
  if (curTex) cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF)');
  if (combine !== 'G_CC_SHADEFADEA') cmds.push('gsDPPipeSync()', 'gsDPSetCombineMode(G_CC_SHADEFADEA, G_CC_SHADEFADEA)');
  return cmds;
}
function metalCmds(em, parts) {
  return [
    // Mario's own metal material (the commands of mario_metal_butt before its geometry, copied at boot from the
    // user's ROM by e64_chars.c: the metal texture is not ours)
    'gsSPDisplayList(gE64MetalMat)',
    ...parts.filter((p) => !p.tex).map((p) => `gsSPDisplayList(${p.g.gname})`),
    'gsSPTexture(0x0F80, 0x07C0, 0, G_TX_RENDERTILE, G_OFF)', 'gsDPPipeSync()', 'gsSPClearGeometryMode(G_TEXTURE_GEN)',
    'gsDPSetCombineMode(G_CC_SHADEFADEA, G_CC_SHADEFADEA)',
  ];
}

// ---------------------------------------------------------------------------------------------- the HUD icon
/** the head from the front, a little turned, on a transparent background: 32 x 32 RGBA (a 4x supersample) */
function renderIcon(local, N = 32) {
  const S = 128 / N;
  const tris = posedTris(local, A_POSE_ANIM, 0, { eyes: 'front' }).filter((t) => t.p.some((p) => p[1] > 84));
  const bg = [255, 0, 255];
  const cv = render(tris, { w: N * S, h: N * S, yaw: 18, pitch: 6, at: [0, 119, 0], dist: 330, fov: 24, bg });
  const rgba = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const i = ((y * S + sy) * N * S + x * S + sx) * 4;
      if (cv.rgba[i] === 255 && cv.rgba[i + 1] === 0 && cv.rgba[i + 2] === 255) continue;
      r += cv.rgba[i]; g += cv.rgba[i + 1]; b += cv.rgba[i + 2]; n++;
    }
    const o = (y * N + x) * 4;
    if (n * 2 >= S * S) { rgba[o] = r / n; rgba[o + 1] = g / n; rgba[o + 2] = b / n; rgba[o + 3] = 255; }
  }
  return { width: N, height: N, rgba, name: N === 32 ? 'icon' : `icon${N}` };
}

// ---------------------------------------------------------------------------------------------- one character
export async function convertChar(id, { warn = () => {} } = {}) {
  let model;
  if (fs.existsSync(path.join(HERE, 'models', `${id}.mjs`))) model = await loadModel(id);
  else {
    const { placeholder } = await import('./placeholder.mjs');
    model = placeholder(id);
    warn(`no tools/chars/models/${id}.mjs yet: a placeholder`);
  }
  const shared = new Map();
  const local = localModel(model, warn, shared);
  const em = new Emitter(`e64c_${id}`);
  const stats = {};
  const normal = {}, metal = {};
  // LOD meshes (meta.lods): build({ lod: 1 | 2 }); meshes shared with LOD 0 are converted and emitted once
  const lodLocal = { 1: {}, 2: {} };
  for (const l of [1, 2]) if (model.lods && model.lods[l]) lodLocal[l] = localModelShared(model, model.lods[l], shared, warn);
  const dlFor = (key, lod, isMetal) => {
    const useLod = lod && lodLocal[lod][key] && lodLocal[lod][key].some((lm, i) => lm !== local[key][i]) ? lod : 0;
    const meshes = useLod ? lodLocal[lod][key] : local[key];
    const tag = `${key}_${useLod}_${isMetal ? 'm' : 'n'}`;
    const cache = isMetal ? metal : normal;
    if (tag in cache) return cache[tag];
    if (!meshes.length) { cache[tag] = null; return null; }
    const parts = meshes.flatMap((lm) => meshParts(em, lm));
    const nm = em.dl(`${em.prefix}_${key}_${isMetal ? 'metal' : 'dl'}${useLod ? `_lod${useLod}` : ''}`, isMetal ? metalCmds(em, parts) : materialCmds(em, parts));
    if (!isMetal) stats[useLod ? `${key}@${useLod}` : key] = { tris: meshes.reduce((s, lm) => s + lm.tris.length, 0) };
    cache[tag] = nm;
    return nm;
  };
  const rowsN = [], rowsM = [];
  for (const name of MARIO_DLS) {
    const { key, lod } = keyOf(name);
    const wings = key === 'mario_cap_wings' || key === 'mario_right_hand_cap_wings';
    rowsN.push(dlFor(key, lod, false) || 'NULL');
    rowsM.push(wings ? 'NULL' : dlFor(key, lod, true) || 'NULL');
  }
  const icon = em.texture(renderIcon(local));
  const icon16 = em.texture(renderIcon(local, 16));   // the camera HUD's head (hud.c render_hud_camera_status)
  const name = (model.meta.name || id.toUpperCase()).toUpperCase().slice(0, 11);
  const pitch = Math.round(((model.meta.voice && model.meta.voice.pitch) || 1) * 1000);
  em.out.push(`const struct E64CharData e64_char_${id} = {\n    "${name}", ${pitch}, 0,\n    {\n${chunk(rowsN, 3, '        ')}\n    },\n    {\n${chunk(rowsM, 3, '        ')}\n    },\n    ${icon.nm}, ${icon16.nm},\n};`);
  em.bytes += 16 + MARIO_DLS.length * 8 + 4;
  const high = ['mario_butt', 'mario_torso', 'mario_cap_on_eyes_front', 'mario_left_arm', 'mario_left_forearm_shared_dl', 'mario_left_hand_closed',
    'mario_right_arm', 'mario_right_forearm_shared_dl', 'mario_right_hand_closed', 'mario_left_thigh', 'mario_left_leg_shared_dl', 'mario_left_foot',
    'mario_right_thigh', 'mario_right_leg_shared_dl', 'mario_right_foot'].reduce((s, k) => s + (stats[k] ? stats[k].tris : 0), 0);
  return { id, name, code: em.out.join('\n\n'), bytes: em.bytes, stats, high, icon: renderIconPng(local) };
}
function renderIconPng(local) { return renderIcon(local); }

// ---------------------------------------------------------------------------------------------- main
async function main() {
  const only = process.argv[2];
  const ids = only ? [only] : CHAR_IDS.filter((i) => i !== 'mario');
  const results = [];
  for (const id of ids) {
    const warns = [];
    const r = await convertChar(id, { warn: (w) => warns.push(w) });
    results.push(r);
    console.log(`${id}: ${r.high} triangles (high-poly set), ~${(r.bytes / 1024).toFixed(1)} KB`);
    for (const w of warns) console.log(`  warn: ${w}`);
    if (only) for (const [k, s] of Object.entries(r.stats)) console.log(`  ${k.padEnd(34)} ${s.tris}`);
  }
  if (only) return;
  const head = (what) => [
    `// Generated by tools/chars/build.mjs from tools/chars/models: do not edit. ${what}`,
    '// Earth 64\'s own character models (docs/CHARACTERS.md), linked into the ROM segment "e64chars" at 0x06000000',
    '// (sm64.ld.patch): the base DMAs one file\'s bytes into a pool buffer while that character plays.',
    '#include <ultra64.h>',
    '#include "sm64.h"',
    '#include "e64_chars.h"',
    '',
  ];
  for (const r of results) fs.writeFileSync(path.join(OUT_DIR, `e64_chardata_${r.id}.c`), [...head(`${r.id}: ${r.high} triangles, ~${(r.bytes / 1024).toFixed(1)} KB.`), r.code, ''].join('\n'));
  const em = new Emitter('e64c_stage');
  const stageCmds = [];
  for (const lm of stageMeshes()) stageCmds.push(...materialCmds(em, meshParts(em, lm)));
  em.dl('e64_char_stage_dl', stageCmds, false);
  fs.writeFileSync(path.join(OUT_DIR, 'e64_chardata_stage.c'), [...head('The select screen\'s stage.'), em.out.join('\n\n'), ''].join('\n'));
  const h = [
    '// Generated by tools/chars/build.mjs: the display lists of mario_geo the character swap knows, in table order.',
    `#define E64_CHAR_NDL ${MARIO_DLS.length}`,
    '#ifdef E64_CHARMAP_TABLE',
    'static const Gfx *const sE64MarioDls[E64_CHAR_NDL] = {',
    chunk(MARIO_DLS, 3, '    '),
    '};',
    '#endif',
    '',
  ].join('\n');
  fs.writeFileSync(OUT_H, h);
  const sizes = Object.fromEntries(results.map((r) => [r.id, { triangles: r.high, bytes: r.bytes }]));
  fs.mkdirSync(path.join(ROOT, 'out/chars'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'out/chars/build.json'), JSON.stringify(sizes, null, 2));
  const { encodePng } = await import('../../web/js/platform_node.js');
  for (const r of results) fs.writeFileSync(path.join(ROOT, `out/chars/icon_${r.id}.png`), encodePng({ width: 32, height: 32, data: r.icon.rgba }));
  console.log(`wrote base/src/earth64/e64_chardata_*.c, ${path.relative(ROOT, OUT_H)}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
