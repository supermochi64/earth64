#!/usr/bin/env node
// Scene -> ROM from the command line (the same code the browser runs).
//   node tools/generate.mjs --scene out/scenes/<name> --rom "<Super Mario 64 (USA).z64>" --out out/roms/<name>.z64
//        [--bps out/roms/<name>.bps | --bps none] [--blob out/roms/<name>.blob] [--preview out/preview/<name>]
//        [--world [--mpu 0.01] [--region-size 8192]] [--base-dir DIR (earth64-base.bps + base.json, default web/base)] [--max-surfaces N] [--tex-scale K] [--max-triangles N] [--detail N] [--detail-json '{"buildingFarLod":24}' (level.js detail.* overrides, for experiments)] [--no-fog] [--no-map] [--name TEXT] [--character mario|dario|trump|elon (who the select screen starts on)] [--music NAME|SEQ (the level's music: web/js/n64/music.js; default the Earth 64 theme)] [--quiet]
// Without --rom (or when web/base has no base patch yet) it builds and validates the blob only.
import fs from 'node:fs';
import path from 'node:path';
import { readScene } from './scene_io.mjs';
import { MUSIC, musicOf } from '../web/js/n64/music.js';
import { generateRom, buildBlob, validateBlob, loadBase, prepareSigns, preparePropKit, prepareLandmarks, loadLibrary } from '../web/js/n64/index.js';

const args = process.argv.slice(2);
const opt = (name, def = null) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(name);
// --music: a song's name or SEQ id; without it the scene's own choice, else the theme
const musicArg = () => {
  const v = opt('--music');
  if (v === null) return scene.music || 0;
  const m = musicOf(v);
  if (m === null) { console.error(`unknown --music ${v}; one of: ${MUSIC.map((x) => x.name).join(', ')}`); process.exit(2); }
  return m;
};
const scenePath = opt('--scene');
if (!scenePath) {
  console.error('usage: node tools/generate.mjs --scene out/scenes/<name> --rom "<SM64 USA ROM>" --out out/roms/<name>.z64');
  process.exit(2);
}
const quiet = flag('--quiet');
const log = quiet ? () => {} : (m) => console.log('  ' + m);
const scene = await readScene(scenePath);
// --drop trees,buildings,water,roads (debugging: leave parts of the scene out)
for (const part of (opt('--drop') || '').split(',').filter(Boolean)) scene[part] = [];
if (flag('--no-cars')) scene.carSpots = [];
// --world: a seamless world at real scale (docs/WORLD_STREAMING.md, blob version 4; areas up to ~1.6 km a side)
if (flag('--world')) { scene.world = true; scene.metersPerUnit = Number(opt('--mpu', 0.01)); }
if (flag('--open-border')) scene.openBorder = true; // (the core of a continuous world: tools/cworld.mjs)
const name = opt('--name') || scene.name || path.basename(scenePath);
const opts = {
  log, detailLevel: Number(opt('--detail', 0)),
  // --tex-scale K: K times the ground texels (the streaming stress test: far more texture data than RAM)
  ...(opt('--tex-scale') ? { texBudget: Number(opt('--tex-scale')) * 1400 * 2560, maxTiles: Number(opt('--tex-scale')) * 1400 } : {}),
  maxTriangles: opt('--max-triangles') ? Number(opt('--max-triangles')) : undefined,
  env: { name, fog: !flag('--no-fog'), ...(opt('--region-size') ? { regionSize: Number(opt('--region-size')) } : {}), music: musicArg(), character: opt('--character', 'mario'), ...(opt('--view') ? { viewDistance: Number(opt('--view')) } : {}), ...(opt('--lod-scale') ? { lodScale: Number(opt('--lod-scale')) } : {}), ...(opt('--env-json') ? JSON.parse(opt('--env-json')) : {}) },
  ...(flag('--pvs') ? { pvs: true } : flag('--no-pvs') ? { pvs: false } : {}),
  ...(flag('--no-far-ground') ? { farGround: false } : opt('--far-ground') ? { farGround: { dist: Number(opt('--far-ground')) } } : {}),
  coins: !flag('--no-coins'), objects: !flag('--no-objects'),
  ...(flag('--no-map') ? { map: false } : {}),
  ...(flag('--no-signs') ? { signs: null } : {}),
  ...(flag('--no-propkit') ? { propkit: null } : {}),
  ...(flag('--no-landmarks') ? { landmarks: null } : {}),
  objectTypes: opt('--object-types') ? opt('--object-types').split(',').map(Number) : null,
  detail: { ...(opt('--sky') ? { sky: opt('--sky') } : {}), ...(opt('--light') ? { light: opt('--light') } : {}), ...(opt('--ground-hi') ? { groundHi: opt('--ground-hi') } : {}), ...(opt('--hi-lod') ? { hiLod: Number(opt('--hi-lod')) } : {}), ...(opt('--hi-texel') ? { hiTexelM: Number(opt('--hi-texel')) } : {}), ...(flag('--photo-ground') ? { photoGround: true } : {}), ...(opt('--tex-scale') ? { photoFloor: 0.85 / Math.sqrt(Number(opt('--tex-scale'))) } : {}), ...(flag('--procedural-sky') ? { sky: 'procedural' } : {}), ...(flag('--no-trees') ? { maxTrees: 0 } : {}), ...(flag('--no-props') ? { noProps: true } : {}), ...(flag('--no-sky') ? { noSky: true } : {}), ...(flag('--no-quays') ? { noQuays: true } : {}), ...(flag('--no-street') ? { noStreet: true } : {}), ...(opt('--water-grid') ? { waterGrid: Number(opt('--water-grid')) } : {}), ...(opt('--street-skip') ? { streetSkip: opt('--street-skip') } : {}), ...(flag('--no-lamps') ? { noLamps: true } : {}), ...(opt('--prop-lod') ? { propLod: Number(opt('--prop-lod')) } : {}), ...(opt('--detail-json') ? JSON.parse(opt('--detail-json')) : {}) },
};
const limitsOverride = {};
if (opt('--max-surfaces')) limitsOverride.maxSurfaces = Number(opt('--max-surfaces'));
if (opt('--limits-json')) Object.assign(limitsOverride, JSON.parse(opt('--limits-json'))); // (e.g. {"maxRomSize":..,"ramBudget":..})

let lastMsg = '';
const onProgress = (p) => { const m = typeof p === 'string' ? p : p.message; if (!quiet && m && m !== lastMsg) { lastMsg = m; process.stdout.write(`[${Math.round((p.fraction ?? 0) * 100)}%] ${m}\n`); } };
const t0 = Date.now();
const romPath = opt('--rom');
let haveBase = true;
if (opt('--base-dir')) {
  // a snapshot of web/base (earth64-base.bps + base.json)
  opts.basePatch = new Uint8Array(fs.readFileSync(path.join(opt('--base-dir'), 'earth64-base.bps')));
  opts.baseJson = JSON.parse(fs.readFileSync(path.join(opt('--base-dir'), 'base.json'), 'utf8'));
}
try { await loadBase(opts); } catch { haveBase = false; }

if (romPath && haveBase) {
  const romBytes = new Uint8Array(fs.readFileSync(romPath));
  if (Object.keys(limitsOverride).length) {
    const base = await loadBase(opts);
    opts.baseJson = { ...base.info, ...limitsOverride };
    opts.basePatch = base.patch;
  }
  // (--bps none: no patch made, ~3 s less; the world suite)
  if (opt('--bps') === 'none') opts.bps = false;
  const r = await generateRom(scene, romBytes, opts, onProgress);
  const out = opt('--out') || `out/roms/${path.basename(scenePath)}.z64`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, r.rom);
  const bpsOut = opt('--bps') || out.replace(/\.z64$/i, '') + '.bps';
  if (r.bps) fs.writeFileSync(bpsOut, r.bps);
  if (opt('--stats-json')) fs.writeFileSync(opt('--stats-json'), JSON.stringify(r.stats, (k, v) => (typeof v === 'function' ? undefined : v)));
  if (opt('--blob')) {
    // the blob is in the ROM at BLOB_ROM
    const base = await loadBase(opts);
    const at = Number(base.info.BLOB_ROM ?? 0x01000000);
    const dv = new DataView(r.rom.buffer);
    const size = dv.getUint32(at + 4) >= 2 ? dv.getUint32(at + 0x54) : dv.getUint32(at + 8); // (v2: the RAM part + its pages)
    fs.writeFileSync(opt('--blob'), r.rom.subarray(at, at + size));
    // the chunk table's sources (level.js chunk names, in table order): what a view's cost is made of (tests/world/cam_cost.mjs)
    if (r.chunks) fs.writeFileSync(opt('--blob').replace(/\.blob$/, '') + '.chunks.json', JSON.stringify(r.chunks.map((c) => c.src)));
  }
  if (opt('--signs-json') && r.signs) fs.writeFileSync(opt('--signs-json'), JSON.stringify(r.signs));
  if (opt('--trees-json') && r.trees) fs.writeFileSync(opt('--trees-json'), JSON.stringify(r.trees));
  if (opt('--props-json') && r.propkit) fs.writeFileSync(opt('--props-json'), JSON.stringify(r.propkit));
  if (opt('--cars-json') && r.cars) fs.writeFileSync(opt('--cars-json'), JSON.stringify(r.cars));
  if (opt('--landmarks-json')) fs.writeFileSync(opt('--landmarks-json'), JSON.stringify({ U: 1 / r.stats.metersPerUnit, landmarks: r.landmarks || [] }));
  if (r.landmarks && r.landmarks.length) console.log(`  landmarks      ${JSON.stringify(r.landmarks.map((l) => ({ id: l.id, tris: l.tris, collision: l.collision, fit: l.fit && { iou: +l.fit.iou.toFixed(3), dist: l.fit.dist != null ? +l.fit.dist.toFixed(2) : null }, removed: l.removed })))}`);
  if (r.stats.propkit) console.log(`  propkit        ${JSON.stringify({ items: r.stats.propkit.items, tris: r.stats.propkit.tris, lint: r.stats.propkit.lint, ms: r.stats.propkit.ms, dropped: r.stats.propkit.dropped })}`);
  if (r.stats.signs) console.log(`  signs          ${JSON.stringify({ placed: r.stats.signs.placed, lint: r.stats.signs.lint, ms: r.stats.signs.ms, textures: r.stats.signs.textures })}`);
  printStats(r.stats);
  console.log(`wrote ${out} (${(r.rom.length / 1048576).toFixed(0)} MB)${r.bps ? ` and ${bpsOut} (${(r.bps.length / 1024).toFixed(0)} KB)` : ''} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
} else {
  if (romPath && !haveBase) console.log('note: web/base/earth64-base.bps is not there yet: building the blob only');
  const limits = { maxSurfaces: 60000, ramBudget: 4650000, minPageCache: 1048576, ...limitsOverride };
  if (opts.signs === undefined) opts.signs = await prepareSigns(scene, { log });
  if (opts.propkit === undefined) opts.propkit = await preparePropKit(scene, { log });
  if (opts.landmarks === undefined) opts.landmarks = await prepareLandmarks(scene, { log });
  if (opts.library === undefined) { try { opts.library = await loadLibrary({ log }); } catch { opts.library = null; } }
  const r = buildBlob(scene, limits, opts, onProgress);
  const v = validateBlob(r.blob.bytes);
  const out = opt('--blob') || `out/roms/${path.basename(scenePath)}.blob`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, r.blob.bytes);
  printStats({ ...r.model.stats, ...r.blob.stats, detailLevel: r.level });
  console.log(`validation: ${v.errors.length} errors, ${v.warnings.length} warnings`, v.errors.slice(0, 5));
  console.log(`wrote ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (v.errors.length) process.exit(1);
}
if (opt('--preview')) {
  const { execFileSync } = await import('node:child_process');
  const blobFile = opt('--blob') || `out/roms/${path.basename(scenePath)}.blob`;
  if (fs.existsSync(blobFile)) execFileSync(process.execPath, [new URL('../tests/n64/preview.mjs', import.meta.url).pathname, blobFile, opt('--preview')], { stdio: 'inherit' });
}

function printStats(s) {
  const keys = ['detailLevel', 'tiles', 'tileFmt', 'texelMeters', 'terrainTol', 'groundTris', 'buildings', 'wallTris', 'roofTris', 'trees', 'treeTris', 'lakes', 'waterBoxes',
    'triangles', 'vertices', 'chunks', 'textureLoads', 'surfaces', 'collisionVerts', 'cellNodes', 'ramUse', 'objects', 'textureBytes', 'blobBytes', 'imageBytes', 'pages', 'maxPage', 'pagedBytes', 'residentTexBytes', 'spawn', 'spawnView', 'metersPerUnit'];
  for (const k of keys) if (s[k] !== undefined) console.log(`  ${k.padEnd(15)} ${typeof s[k] === 'number' && !Number.isInteger(s[k]) ? s[k].toFixed(3) : JSON.stringify(s[k])}`);
  if (s.world) console.log(`  world          ${JSON.stringify(s.world)}`);
  if (s.pagedTexBytes) console.log(`  pagedTexBytes   ${s.pagedTexBytes}`);
  if (s.bytesByKind) {
    const rows = Object.entries(s.bytesByKind).sort((a, b) => (b[1].geom + b[1].tex) - (a[1].geom + a[1].tex));
    console.log('  bytesByKind     ' + rows.map(([k, e]) => `${k} ${((e.geom + e.tex) / 1048576).toFixed(1)} MB (geom ${(e.geom / 1048576).toFixed(1)})`).join(', '));
  }
}
