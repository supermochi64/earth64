#!/usr/bin/env node
// Fetch a big area (a continuous world, docs/CONTINUOUS_WORLD.md) as a grid of ordinary scenes.
//   node tools/fetch_world.mjs --bbox s,w,n,e --out out/scenes/cw/NAME [--tile-km 2.5] [--mpp 1.2] [--jobs 2]
//        [--grid 128] [--trees] [--offline]
// Each tile is fetch_scene's scene (scene.json + ground.png + heights.bin) of its own rectangle, in
// out/scenes/cw/NAME/t_<i>_<j>; world.json lists them (i east, j south). Downloads go through the cache
// (out/cache), so a re-run is offline. tools/cworld.mjs turns the tiles into the continuous world's data.
import { buildScene } from '../web/js/geo/scene.js';
import { nodePlatform, saveScene } from '../web/js/platform_node.js';
import { makeFrame } from '../web/js/geo/proj.js';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  if (['offline', 'trees', 'force'].includes(k)) opt[k] = true; else opt[k] = args[++i];
}
if (!opt.bbox || !opt.out) {
  console.error('usage: node tools/fetch_world.mjs --bbox south,west,north,east --out DIR [--tile-km 2.5] [--mpp 1.2]');
  process.exit(2);
}
const [S, W, N, E] = opt.bbox.split(',').map(Number);
const frame = makeFrame({ south: S, west: W, north: N, east: E });
const tileM = Number(opt['tile-km'] || 2.5) * 1000;
const nx = Math.max(1, Math.round(frame.width / tileM)), nz = Math.max(1, Math.round(frame.height / tileM));
const mpp = Number(opt.mpp || 1.2);
const jobs = Number(opt.jobs || 2);
const platform = nodePlatform({ offline: !!opt.offline });
fs.mkdirSync(opt.out, { recursive: true });

const tiles = [];
for (let j = 0; j < nz; j++) {
  for (let i = 0; i < nx; i++) {
    // (equal steps in lon / lat: the tiles share their edges exactly)
    const w = W + (E - W) * i / nx, e = W + (E - W) * (i + 1) / nx;
    const n = N - (N - S) * j / nz, s = N - (N - S) * (j + 1) / nz;
    tiles.push({ i, j, bbox: { south: s, west: w, north: n, east: e }, dir: `t_${i}_${j}` });
  }
}
console.log(`world ${frame.width.toFixed(0)} x ${frame.height.toFixed(0)} m: ${nx} x ${nz} tiles of ~${tileM} m`);

let next = 0;
const t0 = Date.now();
async function worker() {
  while (next < tiles.length) {
    const t = tiles[next++];
    const dir = path.join(opt.out, t.dir);
    if (!opt.force && fs.existsSync(path.join(dir, 'scene.json'))) { console.log(`${t.dir}: have it`); continue; }
    const tf = makeFrame(t.bbox);
    const px = Math.round(Math.max(tf.width, tf.height) / mpp);
    const options = {
      scale: 'real', targetPixels: px, maxTiles: Number(opt['max-tiles'] || 260), gridMax: Number(opt.grid || 128),
      source: 'google', cars: false, colorCorrect: true, horizon: false, places: false, mlBuildings: false,
      landcover: true, mlDeadlineMs: 20000, trees: !!opt.trees, treeGraceMs: 4000, treeDeadlineMs: 15000,
    };
    const t1 = Date.now();
    let tries = 0;
    for (;;) {
      try {
        const scene = await buildScene({ bbox: t.bbox, name: t.dir, platform, options }, () => {});
        await saveScene(scene, dir);
        console.log(`${t.dir}: ${scene.buildings.length} buildings, ${scene.roads.length} roads, ${scene.water.length} water, ` +
          `${scene.trees.length} trees, image ${scene.ground.image.width} z${scene.meta.imagery.zoom}, ${((Date.now() - t1) / 1000).toFixed(0)} s`);
        break;
      } catch (e) {
        if (++tries >= 3) { console.error(`${t.dir}: FAILED ${e.message}`); break; }
        console.error(`${t.dir}: retry (${e.message})`);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
}
await Promise.all(Array.from({ length: jobs }, worker));
fs.writeFileSync(path.join(opt.out, 'world.json'), JSON.stringify({
  version: 1, bbox: { south: S, west: W, north: N, east: E }, nx, nz, tiles: tiles.map(({ i, j, bbox, dir }) => ({ i, j, bbox, dir })),
}, null, 1));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
