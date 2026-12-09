// SCENE (metres) -> the compiler's unit space: scale, vertical origin, the height function (with lake
// beds carved so Mario can swim), and the orthophoto in world coordinates.
import { balancedImage } from './photofix.js';
import { pointInRing, bounds, distToSeg } from './geom.js';
import { planWaterways, streamsInUnits } from './rivers.js';

// the vertical room: the lowest ground normally sits at y -1000; a scene whose relief and tallest structure need more
// room sinks it, down to GROUND_LOWEST (the base's FLOOR_LOWER_LIMIT is -32000, its death plane must stay above
// -31000), so a 443 m Empire State Building stands whole at real size (s16: nothing may reach past ~31500)
export const GROUND_LOWEST = -28000;
export const TOP_Y = 31500;
export const WATER_DEPTH = 650;   // units below the water level in the middle of a lake
export const WATER_SLOPE = 0.55;  // depth gained per unit of distance from the shore

export function prepScene(scene, { log = () => {} } = {}) {
  const mpu = scene.metersPerUnit || Math.max(0.01, Math.max(scene.sizeMeters.w, scene.sizeMeters.h) / 30000);
  const U = 1 / mpu;
  const { w, h } = scene.sizeMeters;
  const W = w * U, H = h * U;
  // (scene.world: a seamless world, cut into regions by blob.js -- docs/WORLD_STREAMING.md -- may be bigger)
  if (!scene.world && (W > 32000 || H > 32000)) throw new Error(`The area is too big for the level: ${Math.round(W)} x ${Math.round(H)} units (max 32000). Raise metersPerUnit.`);
  const { gw, gh, heights } = scene.ground;
  // vertical origin: the lowest ground (or water bed) sits a bit below 0
  let hmin = Infinity, hmax = -Infinity;
  for (const v of heights) { if (Number.isFinite(v)) { hmin = Math.min(hmin, v); hmax = Math.max(hmax, v); } }
  for (const wt of scene.water || []) hmin = Math.min(hmin, wt.level - 1);
  if (!Number.isFinite(hmin)) { hmin = 0; hmax = 0; }
  let vscale = U;
  const range = (hmax - hmin) * U;
  const tallest = Math.max(scene.lmTallest || 0, ...(scene.buildings || []).map((b) => b.height || 0)) * U; // (+ landmark models: lmplace.js)
  // only ever compress: with tall towers on flat ground (Chicago: 2.2 m of relief, 300 m towers) the old formula
  // gave a factor > 1 and stretched the ground x82 (Shanghai x4.2, Hong Kong x3.5): steep fake hills, towers on
  // slopes, falls through roof slivers at the border. Towers taller than the room left are capped (buildings.js).
  const budget = TOP_Y - GROUND_LOWEST - 6500; // (26000 when the ground could not sink below -1000)
  if (range + tallest > budget) {
    const k = (budget - Math.min(tallest, 8000)) / Math.max(1e-6, hmax - hmin);
    if (k < U) {
      vscale = k;
      log(`warning: ${Math.round(range)} units of relief do not fit; terrain heights compressed x${(vscale / U).toFixed(2)}`);
    }
  }
  // units: where hmin lands (-1000, or lower when the relief and the tallest structure need the room)
  const y0 = Math.round(Math.min(-1000, Math.max(GROUND_LOWEST, 30000 - (hmax - hmin) * vscale - tallest)));
  if (y0 < -1000) log(`the ground sinks to y ${y0} to make room for ${Math.round(tallest)} units of height`);
  const toY = (m) => (m - hmin) * vscale + y0;

  const raw = (x, z) => {
    // x, z in units (origin = centre) -> grid position
    const gx = Math.max(0, Math.min(gw, ((x / U + w / 2) / w) * gw));
    const gz = Math.max(0, Math.min(gh, ((z / U + h / 2) / h) * gh));
    const i = Math.min(gw - 1, Math.floor(gx)), j = Math.min(gh - 1, Math.floor(gz));
    const fx = gx - i, fz = gz - j;
    const at = (a, b) => heights[b * (gw + 1) + a];
    const v = (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
    return toY(Number.isFinite(v) ? v : hmin);
  };

  // lakes: polygons in units, their level, and a distance-to-shore raster for the bed
  const lakes = [];
  // the ground just outside a water outline (metres): a level above it would float over the streets
  const rawM = (x, z) => {
    const gx = Math.max(0, Math.min(gw, ((x + w / 2) / w) * gw)), gz = Math.max(0, Math.min(gh, ((z + h / 2) / h) * gh));
    const i = Math.min(gw - 1, Math.floor(gx)), j = Math.min(gh - 1, Math.floor(gz)), fx = gx - i, fz = gz - j;
    const at = (a, b) => heights[b * (gw + 1) + a];
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
  };
  // the OSM waterway lines (rivers.js): level wide channels join the water areas, the rest are streams carved below
  const mapped = (scene.water || []).filter((o) => o.outline && o.outline.length >= 3);
  const ww = scene.waterways && scene.waterways.length
    ? planWaterways(scene, { ground: rawM, wet: (x, z) => mapped.some((o) => pointInRing(x, z, o.outline) && !(o.holes || []).some((hh) => pointInRing(x, z, hh))), log })
    : { channels: [], streams: [] };
  const waterList = [...(scene.water || []), ...ww.channels];
  const shoreLevel = (outline) => {
    const sa = outline.reduce((a, p, i) => { const q = outline[(i + 1) % outline.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
    const out = [];
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i], q = outline[(i + 1) % outline.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      // the outward side: right of the edge for a negative-area (map-CCW) ring
      const nx = (q[1] - p[1]) / len * (sa < 0 ? 1 : -1), nz = -(q[0] - p[0]) / len * (sa < 0 ? 1 : -1);
      for (let k = 0; k < Math.max(1, Math.ceil(len / 4)); k++) {
        const t = (k + 0.5) / Math.max(1, Math.ceil(len / 4));
        const x = p[0] + (q[0] - p[0]) * t + nx * 2.5, z = p[1] + (q[1] - p[1]) * t + nz * 2.5;
        if (Math.abs(x) < w / 2 - 1 && Math.abs(z) < h / 2 - 1 && !waterList.some((o) => o.outline && pointInRing(x, z, o.outline))) out.push(rawM(x, z));
      }
    }
    out.sort((a, b) => a - b);
    return out.length >= 4 ? out[Math.floor(out.length * 0.03)] : Infinity;
  };
  for (const wt0 of waterList) {
    if (!wt0.outline || wt0.outline.length < 3) continue;
    // and below the roads next to it (a street beside a canal is dry)
    let roadMin = Infinity;
    const [bx0, bz0, bx1, bz1] = bounds(wt0.outline);
    for (const r of scene.roads || []) {
      if (r.bridge || r.tunnel || !r.points) continue;
      for (let i = 0; i + 1 < r.points.length; i++) {
        const p = r.points[i], q = r.points[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2));
        for (let k = 0; k <= n; k++) {
          const x = p[0] + ((q[0] - p[0]) * k) / n, z = p[1] + ((q[1] - p[1]) * k) / n;
          if (x < bx0 - 8 || x > bx1 + 8 || z < bz0 - 8 || z > bz1 + 8 || Math.abs(x) > w / 2 - 1 || Math.abs(z) > h / 2 - 1) continue;
          if (waterList.some((o) => o.outline && pointInRing(x, z, o.outline))) continue;
          let near = false;
          for (let e = 0; e < wt0.outline.length && !near; e++) if (distToSeg([x, z], wt0.outline[e], wt0.outline[(e + 1) % wt0.outline.length]) < 8) near = true;
          if (near) roadMin = Math.min(roadMin, rawM(x, z));
        }
      }
    }
    const shore = Math.min(shoreLevel(wt0.outline), roadMin);
    const wt = wt0.level > shore - 0.25 ? { ...wt0, level: shore - 0.4 } : wt0;
    if (wt !== wt0) log(`water at ${wt0.level.toFixed(2)} m stood above its shore (${shore.toFixed(2)} m): lowered to ${wt.level.toFixed(2)} m`);
    const ring = wt.outline.map(([x, z]) => [x * U, z * U]);
    const holes = (wt.holes || []).map((hh) => hh.map(([x, z]) => [x * U, z * U]));
    const [x0, z0, x1, z1] = bounds(ring);
    if ((x1 - x0) * (z1 - z0) < 200 * 200) continue; // ponds smaller than Mario's swim space
    const res = Math.max(32, Math.max(x1 - x0, z1 - z0) / 256);
    const nx = Math.ceil((x1 - x0) / res) + 3, nz = Math.ceil((z1 - z0) / res) + 3;
    const ox = x0 - res, oz = z0 - res;
    const dist = new Float32Array(nx * nz);
    // (the shore is where water meets land: the level's border and the seams between neighbouring water
    // polygons -- the sea comes in tile-sized pieces -- are no shore)
    const allW = waterList.filter((o) => o.outline && o.outline.length >= 3).map((o) => ({ ring: o.outline.map(([x, z]) => [x * U, z * U]), holes: (o.holes || []).map((hh) => hh.map(([x, z]) => [x * U, z * U])) }));
    const W2 = (w / 2) * U - res, H2 = (h / 2) * U - res;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = Math.max(-W2, Math.min(W2, ox + (i + 0.5) * res)), z = Math.max(-H2, Math.min(H2, oz + (j + 0.5) * res));
      const inside = allW.some((o) => pointInRing(x, z, o.ring) && !o.holes.some((hh) => pointInRing(x, z, hh)));
      dist[j * nx + i] = inside ? 1e9 : 0;
    }
    // chamfer distance transform (two passes)
    const d1 = res, d2 = res * Math.SQRT2;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let v = dist[j * nx + i];
      if (i > 0) v = Math.min(v, dist[j * nx + i - 1] + d1);
      if (j > 0) v = Math.min(v, dist[(j - 1) * nx + i] + d1);
      if (i > 0 && j > 0) v = Math.min(v, dist[(j - 1) * nx + i - 1] + d2);
      if (i < nx - 1 && j > 0) v = Math.min(v, dist[(j - 1) * nx + i + 1] + d2);
      dist[j * nx + i] = v;
    }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
      let v = dist[j * nx + i];
      if (i < nx - 1) v = Math.min(v, dist[j * nx + i + 1] + d1);
      if (j < nz - 1) v = Math.min(v, dist[(j + 1) * nx + i] + d1);
      if (i < nx - 1 && j < nz - 1) v = Math.min(v, dist[(j + 1) * nx + i + 1] + d2);
      if (i > 0 && j < nz - 1) v = Math.min(v, dist[(j + 1) * nx + i - 1] + d2);
      dist[j * nx + i] = v;
    }
    const level = Math.round(toY(wt.level));
    const sampleDist = (x, z) => {
      const gx = (x - ox) / res - 0.5, gz = (z - oz) / res - 0.5;
      const i = Math.max(0, Math.min(nx - 2, Math.floor(gx))), j = Math.max(0, Math.min(nz - 2, Math.floor(gz)));
      const fx = Math.max(0, Math.min(1, gx - i)), fz = Math.max(0, Math.min(1, gz - j));
      const a = (p, q) => dist[q * nx + p];
      return (a(i, j) * (1 - fx) + a(i + 1, j) * fx) * (1 - fz) + (a(i, j + 1) * (1 - fx) + a(i + 1, j + 1) * fx) * fz;
    };
    // (a big river, canal or lake filling the level is no sea: it keeps its own colour, flow and banks)
    const sea = /ocean|sea|bay|lagoon/.test(wt.kind || '') || ((x1 - x0) * (z1 - z0) > 0.25 * W * H && !/river|canal|stream|lake|reservoir|pond|basin|dock|channel/.test(wt.kind || ''));
    // town water: canals, basins, harbours and rivers in a town (and narrow "lakes": the tiles call Amsterdam's canals
    // that) get quay walls all along (quays.js), whatever the ground beside them is
    let halfW = 0;
    for (let k = 0; k < dist.length; k++) if (dist[k] < 1e8) halfW = Math.max(halfW, dist[k]);
    // (a small compact basin -- under 60 m both ways, not a canal or dock by name -- is a fountain or garden pool: no
    // quay walls with flights of steps and ladders round it)
    const compact = Math.max(x1 - x0, z1 - z0) < 60 * U && !/canal|harbour|dock|moat|river|channel|drain/.test(wt.kind || '');
    const town = !sea && !compact && (scene.buildings || []).length > 25 && !/pond|swimming|fountain|reflecting/.test(wt.kind || '') &&
      (/canal|basin|harbour|dock|moat|river|channel|drain/.test(wt.kind || '') || halfW < 30 * U);
    lakes.push({ ring, holes, level, kind: wt.kind || 'water', sea, town, channel: !!wt.channel, bbox: [x0, z0, x1, z1], sampleDist, res, mask: (x, z) => pointInRing(x, z, ring) && !holes.some((hh) => pointInRing(x, z, hh)) });
  }

  // streams in units: the carve and the surface
  const SU = streamsInUnits(ww.streams, { U, vs: vscale, toY });
  const height = (x, z) => {
    let y = raw(x, z);
    if (SU.streams.length) y = Math.min(y, SU.carve(x, z));
    for (const L of lakes) {
      const [x0, z0, x1, z1] = L.bbox;
      if (x < x0 - L.res || x > x1 + L.res || z < z0 - L.res || z > z1 + L.res) continue;
      const d = L.sampleDist(x, z);
      if (d <= 0) continue;
      // (the distance raster is bilinear: right outside the outline it is still > 0; dig only inside)
      if (d < L.res * 1.5 && !L.mask(x, z)) continue;
      const bed = L.level - Math.min(WATER_DEPTH, 24 + d * WATER_SLOPE);
      y = Math.min(y, bed);
    }
    return y;
  };

  const img = balancedImage(scene);
  // world units -> image pixel coordinates (pixel centres at +0.5)
  const imgX = (x) => ((x / U + w / 2) / w) * img.width;
  const imgZ = (z) => ((z / U + h / 2) / h) * img.height;

  return { mpu, U, W, H, w, h, toY, y0, vscale, height, lakes, img, imgX, imgZ, hmin, hmax,
    streams: SU.streams, waterAt: SU.streams.length ? SU.waterAt : null, channels: ww.channels, streamsM: ww.streams };
}
