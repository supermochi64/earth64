#!/usr/bin/env node
// The level map (web/js/n64/minimap.js) of a scene as PNGs, without building the level: for judging the look.
//   node tools/mapimage.mjs --scene out/scenes/<name> --out out/look/minimap/<name> [--no-labels] [--world]
// Writes l0.png, l1.png (the palette-mapped levels, 1 texel = 1 pixel), l0x3.png (3x, nearest) and labels.png.
import fs from 'node:fs';
import path from 'node:path';
import { readScene } from './scene_io.mjs';
import { prepScene } from '../web/js/n64/prep.js';
import { composeGround, regionOf } from '../web/js/n64/ground.js';
import { makeLight } from '../web/js/n64/light.js';
import { withIsland } from '../web/js/n64/island.js';
import { loadLibrary } from '../web/js/n64/library.js';
import { prepareSigns } from '../web/js/n64/signs.js';
import { buildMap, mapLevelRGBA } from '../web/js/n64/minimap.js';
import { encodePng } from '../web/js/platform_node.js';

const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const out = opt('--out', 'out/look/minimap/' + path.basename(opt('--scene')));
fs.mkdirSync(out, { recursive: true });
let scene = await readScene(opt('--scene'));
scene = withIsland(scene, regionOf(scene).climate);
// --world: real scale like generate.mjs --world (the map gets its fine level when the area is big)
if (args.includes('--world')) { scene.world = true; scene.metersPerUnit = Number(opt('--mpu', 0.01)); }
const t0 = Date.now();
const P = prepScene(scene);
const library = await loadLibrary({}).catch(() => null);
const light = makeLight(scene, { climate: regionOf(scene).climate });
const photoM = scene.sizeMeters.w / scene.ground.image.width;
const G = composeGround(scene, { light, res: Math.max(0.12, Math.min(0.2, photoM)), texel: 0.25, lib: library, maxTrees: 320 });
const t1 = Date.now();
const S = args.includes('--no-labels') ? null : await prepareSigns(scene, {});
const map = buildMap(scene, P, G, { T: S ? S.T : null, log: console.log });
console.log("upt", map.levels.map((L) => L.upt), "mpu", P.mpu, "world", !!scene.world);
console.log(`ground ${t1 - t0} ms, map ${Date.now() - t1} ms`);
for (const li of map.levels.keys()) {
  const img = mapLevelRGBA(map, li);
  fs.writeFileSync(path.join(out, `l${li}.png`), encodePng(img));
}
// the fine level (big levels): its middle 300 x 300 texels at 2x (about the radar's scale)
if (map.levels[2]) {
  const a = mapLevelRGBA(map, 2), n = 300, k = 2, x0 = (a.width - n) >> 1, y0 = (a.height - n) >> 1, d = new Uint8Array(n * k * n * k * 4);
  for (let y = 0; y < n * k; y++) for (let x = 0; x < n * k; x++) {
    const o = ((y0 + (y / k | 0)) * a.width + x0 + (x / k | 0)) * 4;
    d.set(a.data.subarray(o, o + 4), (y * n * k + x) * 4);
  }
  fs.writeFileSync(path.join(out, 'l2mid.png'), encodePng({ width: n * k, height: n * k, data: d }));
}
// 3x nearest of level 0 (how the radar's texels look) and a label strip
{
  const a = mapLevelRGBA(map, 0), k = 3, w = a.width * k, h = a.height * k, d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(a.data.subarray(((y / k | 0) * a.width + (x / k | 0)) * 4, ((y / k | 0) * a.width + (x / k | 0)) * 4 + 4), (y * w + x) * 4);
  fs.writeFileSync(path.join(out, 'l0x3.png'), encodePng({ width: w, height: h, data: d }));
}
if (map.labels.length) {
  const w = 160, h = map.labels.reduce((a, l) => a + l.h + 2, 0), d = new Uint8Array(w * h * 4);
  let y0 = 0;
  for (const l of map.labels) {
    for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
      const v = l.ia[y * l.w + x], I = (v >> 4) * 17, A = (v & 15) / 15, bg = 70;
      const c = Math.round(bg + (I - bg) * A), o = ((y0 + y) * w + x) * 4;
      d[o] = c; d[o + 1] = c; d[o + 2] = c; d[o + 3] = 255;
    }
    y0 += l.h + 2;
  }
  fs.writeFileSync(path.join(out, 'labels.png'), encodePng({ width: w, height: h, data: d }));
  console.log(map.labels.map((l) => `${l.name} ${l.w}x${l.h} @${l.x},${l.z}`).join('\n'));
}
