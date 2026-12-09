#!/usr/bin/env node
// Fetch an area into a SCENE on disk (scene.json + ground.png + heights.bin).
//   node tools/fetch_scene.mjs --bbox s,w,n,e --name X --out out/scenes/X [--scale auto|real|fit|0.02]
//        [--pixels 2048] [--grid 128] [--source google|esri] [--no-cars] [--offline]
//        [--tree-wait MS] (wait up to MS for the single trees / hedges / flower beds query: repeatable scenes)
// Downloads are cached in out/cache (EARTH64_CACHE overrides), so re-runs are offline and repeatable.
import { buildScene } from '../web/js/geo/scene.js';
import { nodePlatform, saveScene } from '../web/js/platform_node.js';

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  if (['no-cars', 'offline', 'no-color'].includes(k)) opt[k] = true; else opt[k] = args[++i];
}
if (!opt.bbox || !opt.out) {
  console.error('usage: node tools/fetch_scene.mjs --bbox south,west,north,east --name NAME --out DIR');
  process.exit(2);
}
const [s, w, n, e] = opt.bbox.split(',').map(Number);
const scale = opt.scale ? (isNaN(Number(opt.scale)) ? opt.scale : Number(opt.scale)) : 'auto';
const options = { ...(opt['tree-wait'] ? { treeGraceMs: Number(opt['tree-wait']), treeDeadlineMs: Number(opt['tree-wait']) } : {}), scale, targetPixels: Number(opt.pixels || 2048), ...(opt['max-tiles'] ? { maxTiles: Number(opt['max-tiles']) } : {}), gridMax: Number(opt.grid || 128), source: opt.source || 'google', cars: !opt['no-cars'], colorCorrect: !opt['no-color'] };
const platform = nodePlatform({ offline: !!opt.offline });
const t0 = Date.now();
const shown = new Map();
const scene = await buildScene({ bbox: { south: s, west: w, north: n, east: e }, name: opt.name || 'Earth 64', platform, options }, (p) => {
  // print each step's start, every quarter and its end
  const q = Math.floor(p.fraction * 4);
  if (shown.get(p.step) === q && p.fraction < 1) return;
  shown.set(p.step, q);
  console.log(`[${p.step}] ${Math.round(p.fraction * 100)}% ${p.message || ''}`);
});
await saveScene(scene, opt.out);
const st = scene.meta;
console.log(`wrote ${opt.out}: ${scene.sizeMeters.w.toFixed(0)}x${scene.sizeMeters.h.toFixed(0)} m, mpu ${scene.metersPerUnit.toFixed(4)}, ` +
  `image ${scene.ground.image.width}x${scene.ground.image.height} z${st.imagery.zoom}, grid ${scene.ground.gw}x${scene.ground.gh}, ` +
  `${scene.buildings.length} buildings, ${scene.roads.length} roads, ${scene.water.length} water, ${scene.trees.length} trees, ` +
  `${scene.carSpots.length} car spots, relief ${st.elevation.relief.toFixed(1)} m, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const note of st.notes) console.log('note: ' + note);
