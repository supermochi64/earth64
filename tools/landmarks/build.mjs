#!/usr/bin/env node
// Builds the precomputed landmark assets: tools/landmarks/models/<id>.mjs (SPEC + build(M)) ->
// web/assets/landmarks/<id>.e64lm + the manifest web/assets/landmarks/index.json.
//   node tools/landmarks/build.mjs [ids...] [--check]   (no ids: every model; --check: build + lint, write nothing)
// docs/knowledge/engineering/landmarks.md: the format, the helpers, how to add a landmark, the budgets.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Model, LAYERS } from './lib/mesh.mjs';
import { pack } from './lib/tex.mjs';
import { makeVoxels, aoAt } from './lib/ao.mjs';
import { encodeLandmark, decodeLandmark, LM_FORMAT } from '../../web/js/n64/lmasset.js';
import { renderImpostor } from './lib/impostor.mjs';
import { signedArea } from '../../web/js/n64/geom.js';
import { checkAsset, judge } from './check.mjs';

const ROOT = new URL('../../', import.meta.url);
// the research list (docs/knowledge/landmarks/landmarks.json): ids, positions, OSM elements, tiers -- the manifest
// carries its tier / category / city, and the builder checks a model's SPEC against it
const RESEARCH = (() => { try { const j = JSON.parse(fs.readFileSync(new URL('docs/knowledge/landmarks/landmarks.json', ROOT), 'utf8')); return new Map((Array.isArray(j) ? j : j.landmarks).map((e) => [e.id, e])); } catch { return new Map(); } })();
export { RESEARCH };
const OUT = new URL('web/assets/landmarks/', ROOT);
const Q0 = 64; // position units per metre (Int16: +-512 m); SPEC.unitsPerM (alias SPEC.posPerM) overrides (32: +-1024 m for supertall towers, 16: +-2 km for long bridges)
// budgets (near / mid / far triangles; collision triangles; asset bytes) -- docs/knowledge/engineering/landmarks.md
export const BUDGET = { near: 4200, mid: 1800, far: 700, collision: 1500, bytes: 400 * 1024, texBytes: 48 * 1024 };

export async function buildOne(id, { log = console.log } = {}) {
  const mod = await import(new URL(`models/${id}.mjs`, import.meta.url));
  const SPEC = mod.SPEC;
  const Q = SPEC.unitsPerM || SPEC.posPerM || Q0;
  if (SPEC.id !== id) throw new Error(`${id}: SPEC.id is ${SPEC.id}`);
  const t0 = Date.now();
  const models = {};
  for (const lod of ['near', 'mid', 'far']) { const M = new Model(SPEC, lod); mod.build(M); models[lod] = M; }
  const near = models.near;
  // ---- textures (shared by every LOD: the near model's registry plus any a lower LOD added)
  const texNames = new Set();
  for (const M of Object.values(models)) for (const k of M.textures.keys()) texNames.add(k);
  const painted = new Map();
  for (const k of texNames) painted.set(k, (models.near.textures.get(k) || models.mid.textures.get(k) || models.far.textures.get(k)));
  const textures = {};
  for (const [k, cv] of painted) {
    // (CI8 holds 2048 texels in TMEM next to its palette: bigger CI8 paintings drop to CI4)
    const fmt = (cv.fmt || 'ci8') === 'ci8' && cv.w * cv.h > 2048 ? 'ci4' : cv.fmt || 'ci8';
    const t = pack(cv, fmt);
    textures[k] = { fmt: t.fmt, w: t.w, h: t.h, bytes: t.bytes, ...(t.palette ? { palette: t.palette } : {}) };
  }
  // ---- materials (one list for all LODs)
  const matNames = [];
  for (const M of Object.values(models)) for (const k of M.mats.keys()) if (!matNames.includes(k)) matNames.push(k);
  const matDef = (k) => models.near.mats.get(k) || models.mid.mats.get(k) || models.far.mats.get(k);
  const materials = matNames.map((k) => {
    const d = matDef(k);
    if (d.tex && !textures[d.tex]) throw new Error(`${id}: material ${k} uses unknown texture ${d.tex}`);
    return { name: k, tex: d.tex || null, layer: LAYERS[d.layer] || 1, cull: d.cull !== false, cms: d.cms || 0, cmt: d.cmt || 0, ...(d.prim ? { prim: d.prim } : {}), shadow: d.shadow !== false, ...(d.emissive ? { emissive: d.emissive } : {}), ...(d.lum && d.lum !== 1 ? { lum: d.lum } : {}) };
  });
  const matIndex = new Map(matNames.map((k, i) => [k, i]));
  // ---- ambient occlusion from the near model's voxels (every LOD samples the same field)
  const solidOf = (mk) => { const d = matDef(mk); return d.ao === false ? 0 : d.layer === 'alpha' ? 1 : d.layer === 'xlu' ? 0 : 2; };
  const V = makeVoxels(near.tris, { solidOf });
  const aoCache = new Map();
  const ao = (p, n) => {
    const k = `${p.map((v) => v.toFixed(2)).join(',')}|${n.map((v) => v.toFixed(2)).join(',')}`;
    if (!aoCache.has(k)) aoCache.set(k, aoAt(V, p, n, { maxDist: SPEC.aoDist || 10 }));
    return aoCache.get(k);
  };
  // ---- LOD meshes: indexed groups per material
  const lods = {};
  const stats = {};
  for (const [lod, M] of Object.entries(models)) {
    const groups = new Map();
    for (const t of M.tris) {
      if (!groups.has(t.mat)) groups.set(t.mat, { verts: [], index: new Map(), idx: [] });
      const g = groups.get(t.mat);
      const d = matDef(t.mat), tx = d.tex ? textures[d.tex] : null;
      const ctr = [0, 1, 2].map((k) => (t.v[0].p[k] + t.v[1].p[k] + t.v[2].p[k]) / 3);
      for (const v of t.v) {
        const c = v.c || d.color || [255, 255, 255];
        // (AO sampled 1.5 m in from a big triangle's corner: a large face's corner vertices sit in its darkest spots)
        const dc = Math.hypot(ctr[0] - v.p[0], ctr[1] - v.p[1], ctr[2] - v.p[2]), f = dc > 1e-6 ? Math.min(0.5, 1.5 / dc) : 0;
        // (and further in while the point is buried in other solid geometry: a roof corner inside a minaret's base)
        let pa = null;
        for (const ff of [f, 0.5, 0.75, 0.9]) { pa = [0, 1, 2].map((k) => v.p[k] + (ctr[k] - v.p[k]) * ff + v.n[k] * V.vs * 0.6); if (V.at(pa) !== 2) break; }
        // (a coarse LOD's big triangle on a curved surface -- a far dome -- has its centre inside the near model:
        // then the vertex itself, lifted off the surface along its normal)
        if (V.at(pa) === 2) for (const lift of [0.6, 1.5, 2.5]) { const pb = [0, 1, 2].map((k) => v.p[k] + v.n[k] * V.vs * lift); if (V.at(pb) !== 2) { pa = pb; break; } }
        // (a vertex buried under the grade -- a wall run down into the ground -- would bake the ground plane's full
        // occlusion and smear it up the whole face: it samples 1 m over the grade instead; the face's foot then reads
        // like any wall's foot)
        if (v.p[1] < 0 && Math.abs(v.n[1]) < 0.7) pa = [pa[0], Math.max(pa[1], 1), pa[2]];
        let aoV = ao(pa, v.n);
        // (and the vertex itself lifted off its surface: the inward sample of a coarse tier's big triangle on a curved
        // shell -- a mid / far prang, dome or tower -- lands inside the near model's hollow shell and reads dark; the
        // brighter of the two wins, real crevices stay dark in both)
        if (aoV < 0.75) { const pv = [0, 1, 2].map((k) => v.p[k] + v.n[k] * V.vs * 1.2); if (V.at(pv) !== 2) aoV = Math.max(aoV, ao(pv, v.n)); }
        const a = Math.round(255 * Math.min(1, aoV));
        const uv = tx && v.uv ? [(v.uv[0] / d.texM[0]) * tx.w, (v.uv[1] / d.texM[1]) * tx.h] : [0, 0];
        const P = v.p.map((x) => Math.round(x * Q));
        const N = v.n.map((x) => Math.round(x * 127));
        const C = [...c.map((x) => Math.max(0, Math.min(255, Math.round(x)))), a];
        const key = `${P}|${N}|${uv[0].toFixed(3)},${uv[1].toFixed(3)}|${C}`;
        let i = g.index.get(key);
        if (i === undefined) { i = g.verts.length; g.index.set(key, i); g.verts.push({ P, N, C, uv }); }
        g.idx.push(i);
      }
    }
    lods[lod] = [...groups.entries()].map(([mk, g]) => {
      const n = g.verts.length;
      const pos = new Int16Array(n * 3), nrm = new Int8Array(n * 3), col = new Uint8Array(n * 4), uv = new Float32Array(n * 2);
      g.verts.forEach((v, i) => { pos.set(v.P, i * 3); nrm.set(v.N, i * 3); col.set(v.C, i * 4); uv.set(v.uv, i * 2); });
      return { mat: matIndex.get(mk), pos, nrm, col, uv, idx: n > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx) };
    });
    stats[lod] = { tris: M.tris.length, verts: lods[lod].reduce((s, g) => s + g.pos.length / 3, 0) };
  }
  // ---- collision (near model's)
  const col = near.col;
  const kinds = [...new Set(col.map((c) => c.kind))];
  const collision = { pos: new Int16Array(col.length * 9), kind: new Uint8Array(col.length), kinds };
  col.forEach((c, i) => { collision.pos.set(c.p.flat().map((x) => Math.round(x * Q)), i * 9); collision.kind[i] = kinds.indexOf(c.kind); });
  stats.collision = col.length;
  // ---- bounding box, footprint
  let bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of near.tris) for (const v of t.v) for (let k = 0; k < 3; k++) { bb[k] = Math.min(bb[k], v.p[k]); bb[k + 3] = Math.max(bb[k + 3], v.p[k]); }
  bb = bb.map((v) => Math.round(v * 100) / 100);
  if (Math.max(...bb.map(Math.abs)) * Q > 32700) throw new Error(`${id}: the model reaches ${Math.max(...bb.map(Math.abs)).toFixed(0)} m from its origin: Int16 positions hold +-${(32700 / Q).toFixed(0)} m at ${Q} units/m (set SPEC.unitsPerM, e.g. 32)`);
  const footprint = near.footprintRing || [[bb[0], bb[2]], [bb[0], bb[5]], [bb[3], bb[5]], [bb[3], bb[2]]];
  if (signedArea(footprint) > 0) footprint.reverse();
  const solid = near.solidRings.length ? near.solidRings : [footprint];
  for (const r of solid) if (signedArea(r) > 0) r.reverse();
  // ---- the impostor: two crossed cut-out cards rendered from the far model
  const pre = { id, materials, textures, lods: { far: lods.far }, q: 1 / Q };
  const imp = renderImpostor(pre, bb);
  textures.__impostor = imp.texture;
  materials.push({ name: '__impostor', tex: '__impostor', layer: LAYERS.alpha, cull: false, cms: 2, cmt: 2, shadow: false, impostor: true, emissive: 1 });
  lods.impostor = [{ mat: materials.length - 1, ...imp.group }];
  // ---- the header
  const lodM = { near: 45, mid: 130, far: 260, ...(SPEC.lodM || {}) };
  const rad = Math.max(...[[bb[0], bb[2]], [bb[0], bb[5]], [bb[3], bb[2]], [bb[3], bb[5]]].map(([x, z]) => Math.hypot(x, z))) + 5;
  const kx = 111320 * Math.cos((SPEC.lat * Math.PI) / 180), kz = 110540;
  const header = {
    format: LM_FORMAT, id, name: SPEC.name, q: 1 / Q,
    anchor: { lat: SPEC.lat, lon: SPEC.lon, bearing: SPEC.bearing || 0, osm: SPEC.osm || [], wikidata: SPEC.wikidata || null, heightM: SPEC.heightM || null },
    fit: { maxShiftM: SPEC.fit?.maxShiftM ?? 6, maxTurnDeg: SPEC.fit?.maxTurnDeg ?? 6, enabled: SPEC.fit?.enabled !== false },
    bbox: bb, radius: Math.round(rad * 10) / 10,
    footprint, solid, proxies: near.proxyList, spots: near.spotList.map((s) => ({ kind: s.kind, p: s.p.map((v) => Math.round(v * 100) / 100) })),
    flatten: SPEC.flatten ?? true, plaza: SPEC.plaza || null, ...(SPEC.groundRing ? { groundRing: SPEC.groundRing } : {}), ...(SPEC.replaceInSolids ? { replaceInSolids: true } : {}),
    // (a long bridge: its deck axis + width, placed along the scene's bridge roads; a group: any structure inside
    // the rectangle places the asset -- lmplace.js)
    ...(SPEC.bridge ? { bridge: SPEC.bridge } : {}), ...(SPEC.group ? { group: true } : {}), ...(SPEC.sink ? { sink: SPEC.sink } : {}),
    lodM, textures, materials, lods, collision,
    stats, credits: SPEC.credits || 'Model: Earth 64 (procedural, MIT). Reference: OpenStreetMap contributors (ODbL).',
  };
  const bytes = encodeLandmark(header, zlib.deflateSync);
  // round trip
  const back = decodeLandmark(zlib.inflateSync(bytes));
  if (back.lods.near.length !== lods.near.length) throw new Error('round trip failed');
  const version = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 10);
  const texBytes = Object.values(textures).reduce((s, t) => s + t.bytes.length + (t.palette ? t.palette.length : 0), 0);
  const entry = {
    id, name: SPEC.name, version, file: `${id}.e64lm`, bytes: bytes.length,
    lat: SPEC.lat, lon: SPEC.lon,
    bbox: { south: +(SPEC.lat - rad / kz).toFixed(6), north: +(SPEC.lat + rad / kz).toFixed(6), west: +(SPEC.lon - rad / kx).toFixed(6), east: +(SPEC.lon + rad / kx).toFixed(6) },
    tris: { near: stats.near.tris, mid: stats.mid.tris, far: stats.far.tris }, collision: col.length,
  };
  // ---- lint against the budgets and the research record
  const warn = [];
  const R = RESEARCH.get(id);
  if (!R) warn.push(`no record in docs/knowledge/landmarks/landmarks.json (use its id)`);
  else {
    const d = Math.hypot((R.lat - SPEC.lat) * kz, (R.lon - SPEC.lon) * kx);
    if (d > 30) warn.push(`anchor ${d.toFixed(0)} m from the research lat/lon (the anchor is the model's origin: check)`);
    for (const o of R.osm || []) if (o.role === 'outline' && !(SPEC.osm || []).includes(`${o.type}/${o.id}`)) warn.push(`research outline ${o.type}/${o.id} not in SPEC.osm`);
    Object.assign(entry, { tier: R.tier, category: R.category, city: R.city, country: R.country, heightM: R.height_m, fits1to1: R.fits_1to1 !== false });
  }
  for (const k of ['near', 'mid', 'far']) if (stats[k].tris > (SPEC.budget?.[k] ?? BUDGET[k])) warn.push(`${k} ${stats[k].tris} triangles > ${SPEC.budget?.[k] ?? BUDGET[k]}`);
  if (col.length > (SPEC.budget?.collision ?? BUDGET.collision)) warn.push(`collision ${col.length} > ${BUDGET.collision}`);
  if (bytes.length > BUDGET.bytes) warn.push(`asset ${bytes.length} bytes > ${BUDGET.bytes}`);
  if (texBytes > (SPEC.budget?.texBytes ?? BUDGET.texBytes)) warn.push(`textures ${texBytes} bytes > ${BUDGET.texBytes}`);
  for (const t of Object.values(textures)) if (t.w * t.h * (t.fmt === 'ci4' ? 0.5 : t.fmt === 'ci8' ? 1 : 2) > (t.fmt === 'rgba16' ? 4096 : 2048)) throw new Error(`texture ${t.w}x${t.h} ${t.fmt} does not fit TMEM`);
  for (const [k, t] of Object.entries(textures)) if ((t.w & (t.w - 1)) || (t.h & (t.h - 1))) warn.push(`texture ${k} ${t.w}x${t.h}: not a power of two`);
  // ---- the in-depth model check (check.mjs): see-through faces, cracks, z-fighting, normals, layers, floating parts
  let model = null;
  if (!process.argv.includes('--fast')) {
    const r = checkAsset(back);
    model = judge(id, r);
    for (const w of r.warnings) warn.push(`model: ${w}`);
  }
  log(`${id}: near ${stats.near.tris} / mid ${stats.mid.tris} / far ${stats.far.tris} triangles, collision ${col.length}, ${Object.keys(textures).length} textures ${(texBytes / 1024).toFixed(1)} KB, asset ${(bytes.length / 1024).toFixed(1)} KB, ${Date.now() - t0} ms${warn.length ? '\n  WARN ' + warn.join('\n  WARN ') : ''}`);
  if (model && !model.ok) {
    console.error(`${id}: MODEL CHECK FAILED (node tools/landmarks/check.mjs ${id} --png out/look/check: magenta = see-through)\n  ERROR ${model.errors.join('\n  ERROR ')}`);
  }
  return { bytes, entry, header, warn, modelOk: !model || model.ok };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  let ids = args.filter((a) => !a.startsWith('--'));
  const all = fs.readdirSync(new URL('models/', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => f.replace(/\.mjs$/, '')).sort();
  if (args.includes('--todo')) {
    // the research list's landmarks that have no model yet, by tier (for the modellers)
    const todo = [...RESEARCH.values()].filter((e) => !all.includes(e.id)).sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id));
    for (const e of todo) console.log(`tier ${e.tier}  ${e.id.padEnd(28)} ${String(e.category).padEnd(11)} ${String(e.height_m ?? '').padEnd(6)} ${e.fits_1to1 === false ? 'scaled ' : '       '}${e.city || ''}`);
    console.log(`${todo.length} of ${RESEARCH.size} without a model; done: ${all.filter((i) => RESEARCH.has(i)).join(', ')}`);
    process.exit(0);
  }
  if (!ids.length) ids = all;
  fs.mkdirSync(OUT, { recursive: true });
  const idxPath = new URL('index.json', OUT);
  const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : { format: LM_FORMAT, landmarks: [] };
  let failed = 0;
  for (const id of ids) {
    try {
      const r = await buildOne(id);
      if (!r.modelOk) failed++;
      if (check) continue;
      fs.writeFileSync(new URL(r.entry.file, OUT), r.bytes);
      idx.landmarks = idx.landmarks.filter((e) => e.id !== id).concat([r.entry]).sort((a, b) => a.id.localeCompare(b.id));
    } catch (e) { failed++; console.error(`${id}: FAILED ${e.stack}`); }
  }
  // (models that no longer exist leave the manifest)
  idx.landmarks = idx.landmarks.filter((e) => all.includes(e.id));
  idx.format = LM_FORMAT;
  if (!check) fs.writeFileSync(idxPath, JSON.stringify(idx, null, 1) + '\n');
  process.exit(failed ? 1 : 0);
}
void path;
