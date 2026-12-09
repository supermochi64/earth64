#!/usr/bin/env node
// Make a continuous world ROM (docs/CONTINUOUS_WORLD.md): a world ROM of the core (generate.mjs --world --open-border
// --stats-json) plus the big area's tiles (tools/fetch_world.mjs) -> the core ROM with the continuous world appended
// after its blob image and E64World.reserved[0] pointing at it.
//   node tools/cworld.mjs --world out/scenes/cw/nyc10 --core-scene out/scenes/cw/nyc_core --core-rom CORE.z64
//        --core-stats CORE.stats.json --out OUT.z64 [--no-far] [--no-tex] [--draw-budget 57344] [--far-cache-kb 512]
import fs from 'node:fs';
import path from 'node:path';
import { loadScene } from '../web/js/platform_node.js';
import { makeFrame } from '../web/js/geo/proj.js';
import { buildContinuous } from '../web/js/n64/cworld.js';

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  if (['no-far', 'no-tex', 'no-life', 'no-map'].includes(k)) opt[k] = true; else opt[k] = args[++i];
}
for (const k of ['world', 'core-scene', 'core-rom', 'core-stats', 'out']) if (!opt[k]) { console.error(`--${k} missing`); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);

const baseInfo = JSON.parse(fs.readFileSync(new URL('../web/base/base.json', import.meta.url)));
const BLOB = Number(baseInfo.BLOB_ROM);
const maxRom = Number(baseInfo.maxRomSize || 64 << 20);

// ---- the core
const rom = new Uint8Array(fs.readFileSync(opt['core-rom']));
const dv = new DataView(rom.buffer);
if (String.fromCharCode(...rom.subarray(BLOB, BLOB + 4)) !== 'E64L') throw new Error('no blob in the core ROM');
const segOff = (a) => a & 0xFFFFFF;
const worldAt = BLOB + segOff(dv.getUint32(BLOB + 0x90));
if (worldAt === BLOB) throw new Error('the core ROM is not a world (generate.mjs --world)');
const imageSize = dv.getUint32(BLOB + 0x54);
const W = {
  regionSize: dv.getUint16(worldAt + 2), nx: rom[worldAt + 4], nz: rom[worldAt + 5],
  x0: dv.getInt32(worldAt + 8), z0: dv.getInt32(worldAt + 12),
};
const regTab = BLOB + segOff(dv.getUint32(worldAt + 0x38));
const regions = [];
for (let k = 0; k < W.nx * W.nz; k++) {
  const o = regTab + 32 * k;
  regions.push({ surfaceCount: dv.getUint16(o + 0x14), objectCount: dv.getUint16(o + 0x16), cellNodes: dv.getUint32(o + 0x18) });
}
const coreScene = JSON.parse(fs.readFileSync(path.join(opt['core-scene'], 'scene.json'), 'utf8'));
const stats = JSON.parse(fs.readFileSync(opt['core-stats'], 'utf8'));
if (stats.y0 == null || stats.hmin == null || stats.vscale == null) throw new Error('core stats lack y0 / hmin / vscale');
const core = {
  frame: makeFrame(coreScene.bbox), world: W, regions,
  ref: coreScene.meta.elevation.base + stats.hmin, y0: stats.y0, vscale: stats.vscale,
  objectTotal: dv.getUint16(worldAt + 0x3E),
};
log(`core: ${W.nx} x ${W.nz} regions at (${W.x0}, ${W.z0}), image ${(imageSize / 1048576).toFixed(1)} MB, ${core.objectTotal} objects`);

// ---- the tiles
const wj = JSON.parse(fs.readFileSync(path.join(opt.world, 'world.json'), 'utf8'));
const tiles = [];
for (const t of wj.tiles) {
  const dir = path.join(opt.world, t.dir);
  if (!fs.existsSync(path.join(dir, 'scene.json'))) { log(`(${t.dir} missing: skipped)`); continue; }
  const scene = await loadScene(dir);
  tiles.push({ i: t.i, j: t.j, scene, image: scene.ground.image, heights: scene.ground.heights });
}
log(`${tiles.length} tiles loaded`);

// extras from other modules (when they exist): the map (header 0x50), street life (header 0x4C)
const extras = [];
for (const [file, slot, fn] of [['cwlife.js', 0x4C, 'buildCwLife'], ['cwmap.js', 0x50, 'buildCwMap']]) {
  const url = new URL(`../web/js/n64/${file}`, import.meta.url);
  if (opt[`no-${file.slice(2, -3)}`] || !fs.existsSync(url)) continue;
  const mod = await import(url);
  extras.push({ slot, name: file, build: mod[fn] });
}
const farCacheKB = Number(opt['far-cache-kb'] || 512);
const coreMax = { draw: dv.getUint32(worldAt + 0x28), col: dv.getUint32(worldAt + 0x2C), surf: dv.getUint32(worldAt + 0x30), nodes: dv.getUint32(worldAt + 0x34), obj: dv.getUint16(worldAt + 0x3C) };
const a16 = (n) => (n + 15) & ~15;
// The main pool after the level has loaded (the page cache + the far layer's cache share it; e64_cw_far_alloc gives
// the far layer only what is left over PAGE_FLOOR). The core's ramUse (blob.js worldRamUse) + what the extension adds
// (25 draw slots of maxDraw, the bigger window maxima, the record / far table / life buffers), calibrated on the
// 10 km NYC world on the Dec 2026 base (CAL: measured 662 512 B left with maxDraw 57 328, no far cache). Dec 2026: the
// default 56 KB draw budget left too little and the world hung at boot (docs/knowledge/engineering/continuous-world.md).
const CAL = 160000, PAGE_FLOOR = 576 * 1024, MARGIN = 32 * 1024;
const poolLeft = (cw) => {
  const grow = 25 * Math.max(0, a16(cw.maxDraw) - a16(coreMax.draw)) + Math.max(0, cw.maxCol - coreMax.col)
    + 48 * Math.max(0, cw.maxWindowSurfaces - coreMax.surf) + 10 * Math.max(0, cw.maxWindowNodes - coreMax.nodes)
    + 32 * Math.max(0, cw.maxWindowObjects - coreMax.obj) + Math.ceil(cw.objectTotal / 8)
    + a16(cw.recMax) + a16(cw.resBytes) + (cw.far ? a16(32 * cw.far.tiles.length) + a16(2 * cw.far.tiles.length) + 24 * 160 : 0);
  return Number(baseInfo.ramBudget) - Number(stats.ramUse || 0) - grow + CAL;
};
const farWant = (cw) => (cw.far ? farCacheKB * 1024 : 0);
let drawBudget = opt['draw-budget'] ? Number(opt['draw-budget']) : undefined;
let cw;
for (let attempt = 0; ; attempt++) {
  cw = buildContinuous({
    tiles, worldBBox: wj.bbox, core, log,
    opts: {
      far: !opt['no-far'], textures: !opt['no-tex'], drawBudget,
      maxRegions: opt['max-regions'] ? Number(opt['max-regions']) : undefined,
      hazeNear: opt['haze-near'] ? Number(opt['haze-near']) : undefined, hazeFar: opt['haze-far'] ? Number(opt['haze-far']) : undefined, extras,
    },
  });
  const left = poolLeft(cw), need = farWant(cw) + PAGE_FLOOR + MARGIN;
  log(`RAM: ~${(left / 1024).toFixed(0)} KB of the main pool left for the caches (need ${(need / 1024).toFixed(0)} KB: far ${farWant(cw) / 1024} + pages ${PAGE_FLOOR / 1024}), draw slots ${cw.maxDraw} B`);
  if (left >= need || attempt >= 3 || opt['draw-budget']) {
    if (left < need) log(`warning: the main pool is short by ${((need - left) / 1024).toFixed(0)} KB: the base gives the far layer less cache (or none)`);
    break;
  }
  // (each KB of draw budget is 25 KB of RAM: the 5x5 draw slots)
  drawBudget = Math.max(16 * 1024, Math.floor((cw.maxDraw - Math.ceil((need - left) / 25) - 256) / 1024) * 1024);
  log(`the world does not fit the main pool: again with a draw budget of ${drawBudget} B`);
}

// ---- append and patch
const base = (imageSize + 15) & ~15;               // the extension's offset from the blob's start
const fog = [rom[BLOB + 0x30], rom[BLOB + 0x31], rom[BLOB + 0x32]];
const ext = cw.bytes;
// (offsets inside the extension are relative to it: shift them to the blob's start)
const edv = new DataView(ext.buffer, ext.byteOffset, ext.byteLength);
for (let k = 0; k < cw.NX * cw.NZ; k++) { const o = cw.tableAt + 8 * k; const v = edv.getUint32(o); if (v) edv.setUint32(o, v + base); }
if (cw.far) for (let k = 0; k < cw.far.tiles.length; k++) { const o = cw.farAt + 32 * k; const v = edv.getUint32(o); if (v) edv.setUint32(o, v + base); }
ext.set(cw.header(base, fog, farCacheKB), 0);
const end = BLOB + base + ext.length;
if (end > maxRom) throw new Error(`ROM would be ${(end / 1048576).toFixed(1)} MB (> ${maxRom / 1048576})`);
const size = Math.ceil(end / (1 << 20)) * (1 << 20);
const out = new Uint8Array(Math.max(size, rom.length > end ? Math.min(rom.length, size) : size));
out.set(rom.subarray(0, Math.min(rom.length, out.length)));
out.fill(0xFF, BLOB + imageSize, out.length);
out.set(ext, BLOB + base);
const odv = new DataView(out.buffer);
odv.setUint32(BLOB + 0x54, base + ext.length);         // imageSize: the blob reaches to the extension's end
const w = worldAt;
const mx = (o, v) => odv.setUint32(w + o, Math.max(odv.getUint32(w + o), v));
mx(0x28, cw.maxDraw); mx(0x2C, cw.maxCol); mx(0x30, cw.maxWindowSurfaces); mx(0x34, cw.maxWindowNodes);
odv.setUint16(w + 0x3C, Math.max(odv.getUint16(w + 0x3C), Math.min(cw.maxWindowObjects, 65535)));
odv.setUint16(w + 0x3E, cw.objectTotal);
// the border: the big grid (the base's border object keeps Mario inside it)
odv.setInt32(w + 0x1C, Math.min(-cw.X0, cw.X0 + cw.NX * 8192) - 2048);
odv.setInt32(w + 0x20, Math.min(-cw.Z0, cw.Z0 + cw.NZ * 8192) - 2048);
out[w + 0x4C] |= cw.carVariants;
odv.setUint32(w + 0x50, base);
// the near pass without fog: the far layer is the haze
odv.setInt16(BLOB + 0x34, 999); odv.setInt16(BLOB + 0x36, 1000);
fs.mkdirSync(path.dirname(opt.out), { recursive: true });
fs.writeFileSync(opt.out, out);
const info = {
  NX: cw.NX, NZ: cw.NZ, coreI: cw.coreI, coreJ: cw.coreJ, X0: cw.X0, Z0: cw.Z0, km: [(cw.NX * 8192) / 100000, (cw.NZ * 8192) / 100000],
  coreImage: imageSize, extension: ext.length, rom: out.length, recMax: cw.recMax, maxDraw: cw.maxDraw, maxCol: cw.maxCol,
  maxWindowSurfaces: cw.maxWindowSurfaces, maxWindowNodes: cw.maxWindowNodes, maxWindowObjects: cw.maxWindowObjects,
  objectTotal: cw.objectTotal, farTiles: cw.far ? cw.far.tiles.length : 0, farLevels: cw.far ? cw.far.levels : 0, farMaxPage: cw.far ? cw.far.maxPage : 0,
  ...cw.stats,
};
fs.writeFileSync(opt.out.replace(/\.z64$/, '') + '.cw.json', JSON.stringify(info, null, 1));
log(`wrote ${opt.out}: ${(out.length / 1048576).toFixed(0)} MB (core ${(imageSize / 1048576).toFixed(1)} MB + continuous ${(ext.length / 1048576).toFixed(1)} MB), ${cw.NX} x ${cw.NZ} regions = ${info.km[0].toFixed(1)} x ${info.km[1].toFixed(1)} km`);
