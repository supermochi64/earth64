// The semantic ground. Instead of showing the raw orthophoto (blurry up close, with cars, people,
// building lean and photo shadows baked in), every ground texel gets a material -- asphalt by the OSM
// road graph, sidewalks along roads, plaza stone, cobbles, grass, water bed, quay stones -- painted with
// clean material textures tinted towards the photo's local colour; then lane markings, crosswalks and
// kerbs from the road graph, and the light baked in: building and tree shadows from the real geometry
// and the shared sun (light.js), ambient occlusion along walls and kerbs. Building footprints keep the
// photo (the roofs are textured from the same tiles). Unknown open ground keeps a cleaned photo.
//
// Everything here works in metres (the scene frame: x east, z south, origin = centre).
//   const G = composeGround(scene, { light, res, log });
//   G.sample(xm, zm) -> [r, g, b]   (the composed ground, bilinear)
//   G.trees           the trees the level gets (OSM + found in the photo): [{ x, z, radius, height }] (metres)
//   G.materialAt(xm, zm) -> material id (MAT)
import { balancedImage, balancedSampler } from './photofix.js';
import { makeSampler } from './texture.js';
import { groundMaterials, sampleMat } from './materials.js';
import { makeLight } from './light.js';
import { FAMILY } from './detail.js';
import { makePatterns, samplePattern } from './pattern.js';
import { climateOf } from './climate.js';

export const MAT = {
  PHOTO: 0, ROOF: 1, ASPHALT: 2, SIDEWALK: 3, PLAZA: 4, COBBLE: 5, GRASS: 6, LAWN: 7, DIRT: 8, GRAVEL: 9,
  WATER: 10, QUAY: 11, RAIL: 12, MARK: 13, MARK_Y: 14, KERB: 15, SOIL: 16, SAND: 17, CANOPY: 18, MANHOLE: 19,
  // natural ground (climate.js palettes, the photo's colour at fine scale)
  ROCK: 20, SNOW: 21, FIELD: 22, SCRUB: 23, DRYGRASS: 24, WETLAND: 25, FOREST: 26, SCREE: 27, BEACH: 28, TACTILE: 29,
};
// natural materials: coloured by the biome palette and the photo (fine scale), not by the texture library
export const NATURAL = new Set([MAT.ROCK, MAT.SNOW, MAT.FIELD, MAT.SCRUB, MAT.DRYGRASS, MAT.WETLAND, MAT.FOREST, MAT.SCREE, MAT.BEACH]);
const NAT_PAL = { [MAT.ROCK]: 'rock', [MAT.SNOW]: 'snow', [MAT.FIELD]: 'field', [MAT.SCRUB]: 'scrub', [MAT.DRYGRASS]: 'dryGrass', [MAT.WETLAND]: 'grass', [MAT.FOREST]: 'leaf', [MAT.SCREE]: 'rock', [MAT.BEACH]: 'sand' };
// how much of the natural colour comes from the (blurred, shadow-lifted) photo
const NAT_PHOTO = { [MAT.ROCK]: 0.75, [MAT.SNOW]: 0.35, [MAT.FIELD]: 0.8, [MAT.SCRUB]: 0.7, [MAT.DRYGRASS]: 0.7, [MAT.WETLAND]: 0.6, [MAT.FOREST]: 0.5, [MAT.SCREE]: 0.75, [MAT.BEACH]: 0.3 };
const MAT_TEX = {
  [MAT.ASPHALT]: 'asphalt', [MAT.SIDEWALK]: 'sidewalk', [MAT.PLAZA]: 'plaza_stone', [MAT.COBBLE]: 'cobblestone',
  [MAT.GRASS]: 'grass', [MAT.LAWN]: 'park_lawn', [MAT.DIRT]: 'dirt', [MAT.GRAVEL]: 'gravel', [MAT.WATER]: 'water',
  [MAT.QUAY]: 'quay', [MAT.RAIL]: 'rail', [MAT.KERB]: 'quay', [MAT.SOIL]: 'soil', [MAT.SAND]: 'sand',
};
// how far each material's colour follows the photo (0 = library colour, 1 = the photo's)
const TINT = {
  [MAT.ASPHALT]: 0.35, [MAT.SIDEWALK]: 0.55, [MAT.PLAZA]: 0.6, [MAT.COBBLE]: 0.55, [MAT.GRASS]: 0.55, [MAT.LAWN]: 0.45,
  [MAT.DIRT]: 0.6, [MAT.GRAVEL]: 0.6, [MAT.WATER]: 0.25, [MAT.TACTILE]: 0.1, [MAT.QUAY]: 0.4, [MAT.RAIL]: 0.4, [MAT.KERB]: 0.2, [MAT.SOIL]: 0.3, [MAT.SAND]: 0.6,
};
const SEMANTIC = (m) => m !== MAT.PHOTO && m !== MAT.ROOF;
// the high-resolution surface pattern (pattern.js) each material wears in the texture itself
const MAT_PAT = {
  [MAT.ASPHALT]: 'asphalt', [MAT.MARK]: 'asphalt', [MAT.MARK_Y]: 'asphalt', [MAT.MANHOLE]: 'asphalt', [MAT.SIDEWALK]: 'sidewalk',
  [MAT.PLAZA]: 'plaza', [MAT.COBBLE]: 'cobble', [MAT.GRASS]: 'grass', [MAT.LAWN]: 'lawn', [MAT.DIRT]: 'dirt', [MAT.GRAVEL]: 'gravel',
  [MAT.WATER]: 'bed', [MAT.QUAY]: 'quay', [MAT.RAIL]: 'rail', [MAT.KERB]: 'kerb', [MAT.SOIL]: 'soil', [MAT.SAND]: 'sand',
  [MAT.ROCK]: 'rock', [MAT.SNOW]: 'snow', [MAT.FIELD]: 'field', [MAT.SCRUB]: 'scrub', [MAT.DRYGRASS]: 'drygrass', [MAT.WETLAND]: 'wetland',
  [MAT.FOREST]: 'forest', [MAT.SCREE]: 'scree', [MAT.BEACH]: 'beach', [MAT.TACTILE]: 'tactile', [MAT.PHOTO]: 'grit',
};
// how strongly (gain on the deviation from 1) a material's pattern shows
const PAT_GAIN = { [MAT.MARK]: 0.45, [MAT.MARK_Y]: 0.45, [MAT.MANHOLE]: 0.6, [MAT.PHOTO]: 0.5 };
// which detail pattern a material wears up close
export const MAT_FAMILY = new Uint8Array(32);
MAT_FAMILY[MAT.ASPHALT] = FAMILY.ASPHALT; MAT_FAMILY[MAT.MARK] = FAMILY.ASPHALT; MAT_FAMILY[MAT.MANHOLE] = FAMILY.ASPHALT; MAT_FAMILY[MAT.MARK_Y] = FAMILY.ASPHALT; MAT_FAMILY[MAT.RAIL] = FAMILY.GRAVEL;
MAT_FAMILY[MAT.SIDEWALK] = FAMILY.PAVERS; MAT_FAMILY[MAT.PLAZA] = FAMILY.SLABS; MAT_FAMILY[MAT.QUAY] = FAMILY.SLABS; MAT_FAMILY[MAT.COBBLE] = FAMILY.COBBLE;
MAT_FAMILY[MAT.GRASS] = FAMILY.GRASS; MAT_FAMILY[MAT.LAWN] = FAMILY.GRASS; MAT_FAMILY[MAT.SOIL] = FAMILY.GRAVEL; MAT_FAMILY[MAT.DIRT] = FAMILY.GRAVEL;
MAT_FAMILY[MAT.GRAVEL] = FAMILY.GRAVEL; MAT_FAMILY[MAT.SAND] = FAMILY.GRAVEL; MAT_FAMILY[MAT.PHOTO] = FAMILY.GRAIN;
MAT_FAMILY[MAT.ROCK] = FAMILY.GRAVEL; MAT_FAMILY[MAT.SCREE] = FAMILY.GRAVEL; MAT_FAMILY[MAT.SNOW] = FAMILY.GRAIN; MAT_FAMILY[MAT.BEACH] = FAMILY.GRAIN;
MAT_FAMILY[MAT.FIELD] = FAMILY.GRASS; MAT_FAMILY[MAT.SCRUB] = FAMILY.GRASS; MAT_FAMILY[MAT.DRYGRASS] = FAMILY.GRASS; MAT_FAMILY[MAT.WETLAND] = FAMILY.GRASS;
MAT_FAMILY[MAT.FOREST] = FAMILY.GRASS; MAT_FAMILY[MAT.TACTILE] = FAMILY.PAVERS;

const DRIVABLE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|road|busway)(_link)?$/;
// typical carriageway widths (m) when the street corridor does not say otherwise
const ROAD_W = { motorway: 14, trunk: 13, primary: 12, secondary: 10.5, tertiary: 9, unclassified: 6.5, residential: 6.5, service: 4, road: 6, busway: 7 };

// region from the latitude / longitude: drives material choices (cobbles in old European towns, US marking
// colours, ...)
const regionCache = new WeakMap();
export function regionOf(scene) {
  if (regionCache.has(scene)) return regionCache.get(scene);
  const b = scene.bbox || { south: 48, north: 48, west: 16, east: 16 };
  const lat = (b.south + b.north) / 2, lon = (b.west + b.east) / 2;
  const C = climateOf(scene);
  const america = lon < -30;
  const europe = ['eu', 'uk', 'nordic'].includes(C.country) || (lon > -25 && lon < 45 && lat > 34 && lat < 72 && C.country !== 'ru' && C.country !== 'mena');
  const alpine = (europe && lat > 45.5 && lat < 48 && lon > 5.5 && lon < 16.5) || C.biome === 'alpine';
  const med = europe && lat < 44.5;
  // us: American street look (yellow centre lines, mast arms, wide lanes) -- the US and Canada
  const us = C.country === 'us' || C.country === 'ca';
  const r = { lat, lon, america, us, europe, alpine, med, warm: C.temp > 19, climate: C, biome: C.biome, country: C.country, driveLeft: C.driveLeft, urban: (scene.buildings || []).length > 25 };
  regionCache.set(scene, r);
  return r;
}

export function composeGround(scene, { light = makeLight(scene), res = 0.15, texel = 0.25, log = () => {}, lib = null, maxTrees = 160, extraWater = [], streams = [] } = {}) {
  const t0 = Date.now();
  const { w, h } = scene.sizeMeters;
  const region = regionOf(scene);
  const nx = Math.ceil(w / res) + 1, nz = Math.ceil(h / res) + 1, N = nx * nz;
  const X0 = -w / 2, Z0 = -h / 2;
  const ix = (x) => (x - X0) / res, iz = (z) => (z - Z0) / res; // texel centre i at X0 + i*res
  const mat = new Uint8Array(N);
  const mats = groundMaterials(lib, { sigmaM: texel * 0.55 });
  // pattern frames: per texel, which frame its paving pattern is laid in (u along a road / a plaza's
  // axis, v across); frame 0 = the world axes
  const frame = new Uint16Array(N);
  const frames = [[0, 0, 1, 0]];
  const addFrame = (ox, oz, ux, uz) => { if (frames.length >= 65535) return 0; frames.push([ox, oz, ux, uz]); return frames.length - 1; };
  const roadFrames = (pts) => { const f = []; for (let i = 0; i + 1 < pts.length; i++) { const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dz) || 1; f.push(addFrame(pts[i][0], pts[i][1], dx / l, dz / l)); } return f; };

  // ---- the photo at raster resolution
  const img = balancedImage(scene);
  const ps = balancedSampler(scene);
  const pxPerM = img.width / w, pzPerM = img.height / h;
  const photo = new Uint8ClampedArray(N * 3);
  {
    const fp = Math.max(1, res * pxPerM);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const c = ps.sample((i * res) * pxPerM, (j * res) * pzPerM, fp);
      const o = (j * nx + i) * 3;
      photo[o] = c[0]; photo[o + 1] = c[1]; photo[o + 2] = c[2];
    }
  }

  // ---- raster helpers
  const fillRings = (rings, fn) => {
    // even-odd scanline fill of all rings (outline + holes), texel centres
    let zmin = Infinity, zmax = -Infinity;
    for (const r of rings) for (const p of r) { zmin = Math.min(zmin, p[1]); zmax = Math.max(zmax, p[1]); }
    const j0 = Math.max(0, Math.ceil(iz(zmin))), j1 = Math.min(nz - 1, Math.floor(iz(zmax)));
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      const z = Z0 + j * res;
      xs.length = 0;
      for (const r of rings) for (let k = 0; k < r.length; k++) {
        const a = r[k], b = r[(k + 1) % r.length];
        if ((a[1] <= z) !== (b[1] <= z)) xs.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil(ix(xs[k]))), i1 = Math.min(nx - 1, Math.floor(ix(xs[k + 1])));
        for (let i = i0; i <= i1; i++) fn(j * nx + i, i, j);
      }
    }
  };
  // a polyline strip: fn(idx, along (m from the start), d (signed, + = left), segIndex) for texels within
  // half(s) of the line (round joins)
  const strokeLine = (pts, halfAt, fn, extra = 0) => {
    let along = 0;
    for (let s = 0; s + 1 < pts.length; s++) {
      const a = pts[s], b = pts[s + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const ux = dx / len, uz = dz / len;
      const ha = halfAt(s, 0), hb = halfAt(s, 1), hm = Math.max(ha, hb) + extra;
      const i0 = Math.max(0, Math.floor(ix(Math.min(a[0], b[0]) - hm))), i1 = Math.min(nx - 1, Math.ceil(ix(Math.max(a[0], b[0]) + hm)));
      const j0 = Math.max(0, Math.floor(iz(Math.min(a[1], b[1]) - hm))), j1 = Math.min(nz - 1, Math.ceil(iz(Math.max(a[1], b[1]) + hm)));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const px = X0 + i * res - a[0], pz = Z0 + j * res - a[1];
        let t = px * ux + pz * uz;
        const d = px * -uz + pz * ux; // left of the direction = +
        const tc = Math.max(0, Math.min(len, t));
        const hw = ha + (hb - ha) * (tc / len) + extra;
        let dist;
        if (t < 0 || t > len) { const ex = t < 0 ? t : t - len; dist = Math.hypot(ex, d); } else dist = Math.abs(d);
        if (dist <= hw) fn(j * nx + i, along + tc, d, s, t / len);
      }
      along += len;
    }
  };

  // ---- buildings (footprints): ROOF
  const blds = (scene.buildings || []).filter((b) => b.outline && b.outline.length >= 3);
  const bmask = new Uint8Array(N);
  // (a landmark's proxy marks roof only where the model really covers the ground: lmplace.js)
  for (const b of blds) if (!b.lmProxy || b.roofed) fillRings([b.outline, ...(b.holes || [])], (k) => { bmask[k] = 1; });

  // ---- open ground from the photo: vegetation, canopy (rough + green), paved
  const lum = new Float32Array(N);
  for (let k = 0; k < N; k++) lum[k] = 0.299 * photo[k * 3] + 0.587 * photo[k * 3 + 1] + 0.114 * photo[k * 3 + 2];
  // local roughness: |lum - box mean| over ~1.2 m
  const meanL = boxBlur(lum, nx, nz, Math.max(2, Math.round(0.6 / res)));
  const rough = new Float32Array(N);
  for (let k = 0; k < N; k++) rough[k] = Math.abs(lum[k] - meanL[k]);
  const roughB = boxBlur(rough, nx, nz, Math.max(2, Math.round(0.8 / res)));
  // building density (urban-ness) over ~25 m
  // (on a 1 m raster: the blur is wide)
  const dens = (() => {
    const cs = Math.max(1, Math.round(1 / res)), cnx = Math.ceil(nx / cs), cnz = Math.ceil(nz / cs);
    const cov = new Float32Array(cnx * cnz), cnt = new Float32Array(cnx * cnz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const c = Math.floor(j / cs) * cnx + Math.floor(i / cs); cov[c] += bmask[j * nx + i]; cnt[c]++; }
    for (let c = 0; c < cov.length; c++) cov[c] /= Math.max(1, cnt[c]);
    const bl = boxBlur(cov, cnx, cnz, Math.max(4, Math.round(25 / (res * cs))), 3);
    const out = new Float32Array(N);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) out[j * nx + i] = bl[Math.floor(j / cs) * cnx + Math.floor(i / cs)];
    return out;
  })();
  const veg = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    if (bmask[k]) continue;
    const r = photo[k * 3], g = photo[k * 3 + 1], b = photo[k * 3 + 2];
    const exg = (2 * g - r - b) / (r + g + b + 30);
    if (exg > 0.07 && g > 34) veg[k] = roughB[k] > 6.5 || lum[k] < 70 ? 2 : 1; // 2 canopy, 1 lawn
  }
  // clean the vegetation masks (majority over 3x3)
  majority(veg, nx, nz, 2);
  for (let k = 0; k < N; k++) {
    if (bmask[k]) { mat[k] = MAT.ROOF; continue; }
    if (veg[k] === 1) mat[k] = dens[k] > 0.12 ? MAT.LAWN : MAT.GRASS;
    else if (veg[k] === 2) mat[k] = MAT.CANOPY;
    // unknown open ground in town: paving in European towns, the photo (parking lots, yards) elsewhere
    else mat[k] = dens[k] > 0.24 ? MAT.PLAZA : MAT.PHOTO;
  }

  // ---- natural ground: landcover areas (OSM / vector tiles), slopes and the photo's colour decide
  // between rock, scree, snow, fields, scrub, dry grass, wetland, forest floor, sand and beaches
  const C = region.climate;
  const LC_MAT = {
    farmland: MAT.FIELD, paddy: MAT.FIELD, orchard: MAT.GRASS, vineyard: MAT.FIELD, farmyard: MAT.DIRT, meadow: MAT.GRASS, grass: MAT.GRASS,
    park: MAT.LAWN, pitch: MAT.LAWN, cemetery: MAT.LAWN, playground: MAT.SAND, scrub: MAT.SCRUB, heath: MAT.SCRUB, sand: MAT.SAND, beach: MAT.BEACH,
    rock: MAT.ROCK, scree: MAT.SCREE, glacier: MAT.SNOW, wetland: MAT.WETLAND, forest: MAT.FOREST, quarry: MAT.SCREE, construction: MAT.DIRT,
    track: MAT.DIRT, railway: MAT.RAIL, flowerbed: MAT.SOIL,
  };
  const lcMat = new Uint8Array(N); // 0 = none, else MAT + 1
  const fieldFrame = new Uint16Array(N);
  {
    // (ESA WorldCover classes -- coarse, everywhere -- next to OSM's finer kinds; the biggest areas first, so the
    // finer ones paint over them; WorldCover is ignored inside town, where it is too coarse)
    const WC_KIND = { forest: 'forest', shrub: 'scrub', grass: 'meadow', crop: 'farmland', wetland: 'wetland', mangrove: 'wetland', moss: 'heath', snow: 'glacier' };
    const kindOf = (a) => a.kind || WC_KIND[a.cls];
    const lcs = (scene.landcover || []).filter((a) => a.outline && a.outline.length >= 3 && LC_MAT[kindOf(a)] !== undefined)
      .map((a) => ({ a, area: Math.abs(polyArea(a.outline)), wc: !!a.cls })).sort((p, q) => q.area - p.area);
    for (const { a, wc } of lcs) {
      let best = 0, fr = 0;
      for (let e = 0; e < a.outline.length; e++) { const p = a.outline[e], q = a.outline[(e + 1) % a.outline.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > best) { best = l; fr = [p[0], p[1], (q[0] - p[0]) / l, (q[1] - p[1]) / l]; } }
      const fid = fr ? addFrame(...fr) : 0;
      const m = LC_MAT[kindOf(a)] + 1;
      fillRings([a.outline, ...(a.holes || [])], (k) => { if (wc && dens[k] > 0.12) return; lcMat[k] = m; fieldFrame[k] = fid; });
    }
  }
  // slope (degrees) per texel from the heights grid
  const heightAt = makeHeightSampler(scene);
  // (on a 1 m raster, bilinear: the slope is smooth)
  const SR = 1, snx = Math.ceil(w / SR) + 2, snz = Math.ceil(h / SR) + 2, slopeR = new Float32Array(snx * snz);
  if (C.relief > 8) for (let j = 0; j < snz; j++) for (let i = 0; i < snx; i++) {
    const xm = X0 + i * SR, zm = Z0 + j * SR, d = 1.5;
    const hx = heightAt(xm + d, zm) - heightAt(xm - d, zm), hz = heightAt(xm, zm + d) - heightAt(xm, zm - d);
    slopeR[j * snx + i] = (Math.atan(Math.hypot(hx, hz) / (2 * d)) * 180) / Math.PI;
  }
  const slopeAt = (xm, zm) => {
    const u = Math.max(0, Math.min(snx - 1.001, (xm - X0) / SR)), v = Math.max(0, Math.min(snz - 1.001, (zm - Z0) / SR));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, a = j * snx + i;
    return (slopeR[a] * (1 - fx) + slopeR[a + 1] * fx) * (1 - fz) + (slopeR[a + snx] * (1 - fx) + slopeR[a + snx + 1] * fx) * fz;
  };
  const cold = ['ice', 'tundra', 'alpine', 'boreal'].includes(C.biome);
  // how green the neighbourhood is (~4 m): dark photo patches among lawns are tree shadows on grass
  const greenNear = boxBlur(Float32Array.from(veg, (v) => (v ? 1 : 0)), nx, nz, Math.max(2, Math.round(2 / res)), 2);
  const dryB = C.arid;
  // town ground the per-texel photo classes below decided (cleaned up as regions afterwards)
  const pcls = new Uint8Array(N);
  // (dark ground right beside a building is mostly the photo's own building shadow or lean, not a parking lot)
  const dBld = distanceField(bmask, nx, nz, res, 8);
  let natCount = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, m0 = mat[k];
    if (m0 === MAT.ROOF) continue;
    const lc = lcMat[k] ? lcMat[k] - 1 : -1;
    const urban = dens[k] > 0.12;
    let fall = false;
    if (lc >= 0) {
      // the landcover kind, where the photo agrees (green kinds on green texels, bare kinds anywhere)
      if (lc === MAT.LAWN || lc === MAT.GRASS) { if (veg[k] === 1) mat[k] = lc; }
      else if (lc === MAT.FOREST) {
        // (an open woodland over pale bare ground -- juniper on limestone -- is rock / scree between the trees)
        const pr = photo[k * 3], pg = photo[k * 3 + 1], pb = photo[k * 3 + 2], pmx = Math.max(pr, pg, pb);
        if (veg[k] === 0 && !urban && !(lum[k] > 120 && pmx && (pmx - Math.min(pr, pg, pb)) / pmx < 0.22)) mat[k] = MAT.FOREST;
        else if (veg[k] === 0 && !urban) fall = true; // (to the photo's classification below)
      }
      else if (lc === MAT.FIELD || lc === MAT.SCRUB || lc === MAT.WETLAND) { if (veg[k] !== 2) { mat[k] = lc; frame[k] = fieldFrame[k]; } }
      else if (lc === MAT.RAIL) { if (m0 === MAT.PHOTO) mat[k] = MAT.GRAVEL; }
      else if (veg[k] !== 2) mat[k] = lc;
      if (mat[k] !== m0) natCount++;
      if (!fall) continue;
    }
    if (m0 !== MAT.PHOTO && m0 !== MAT.GRASS && m0 !== MAT.PLAZA) continue;
    if (!urban) pcls[k] = 2;
    const xm = X0 + i * res, zm = Z0 + j * res;
    const r = photo[k * 3], g = photo[k * 3 + 1], b = photo[k * 3 + 2], l = lum[k];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
    // slopes only matter where the terrain has relief (every 4th texel is enough: the slope is smooth)
    const sl = C.relief > 8 ? slopeAt(xm, zm) : 0;
    let m = m0;
    if (l > 205 && sat < 0.13 && (urban ? C.biome === 'ice' || C.biome === 'tundra' && m0 !== MAT.PLAZA : cold || C.photo.snow > 0.15 && C.temp < 10)) m = MAT.SNOW;
    else if (sl > 40 && veg[k] !== 1 && (!urban || m0 === MAT.PHOTO && dens[k] < 0.3)) m = MAT.ROCK;
    else if (m0 === MAT.GRASS) { if (!urban) m = sl > 30 ? MAT.SCRUB : dryB > 0.55 ? MAT.DRYGRASS : MAT.GRASS; }
    else if (urban) {
      if (m0 === MAT.PHOTO || m0 === MAT.PLAZA) pcls[k] = 1;
      if (r > b + 26 && l > 95 && sat > 0.18) m = dryB > 0.6 ? MAT.SAND : MAT.DIRT;
      else if (l < 125 && greenNear[k] > 0.2 && dens[k] < 0.45) m = MAT.LAWN;
      else if (!region.europe && r > b + 10 && l < 100) m = greenNear[k] > 0.25 && dryB < 0.5 ? MAT.LAWN : MAT.SOIL;
      // leftover town ground: no smeared photo up close -- dark grey lots are asphalt, light ones concrete
      else if ((m0 === MAT.PHOTO || m0 === MAT.PLAZA && !region.europe) && sat < 0.16 && l < 92) m = dBld[k] < 6 ? MAT.PLAZA : MAT.ASPHALT;
      else if (m0 === MAT.PHOTO && sat < 0.16) m = MAT.PLAZA;
      else if (m0 === MAT.PHOTO) m = g >= r && g >= b * 0.95 ? MAT.LAWN : MAT.DIRT;
      else continue;
    }
    else if (sl > 30) m = MAT.SCREE;
    else if (r > b + 22 && l > 100) m = dryB > 0.6 ? MAT.SAND : C.temp > 12 || dryB > 0.4 ? MAT.DRYGRASS : MAT.DIRT;
    else if (sat < 0.12 && l > 95) m = dryB > 0.6 && l > 165 && r >= b ? MAT.SAND : cold || C.biome === 'desert' || C.relief > 40 ? MAT.ROCK : MAT.GRAVEL;
    else if (l < 70) m = dryB > 0.5 ? MAT.SCRUB : greenNear[k] > 0.25 ? MAT.GRASS : MAT.SOIL; // (dark among green: shaded grass)
    else m = dryB > 0.5 ? MAT.DRYGRASS : MAT.SCRUB;
    if (m !== m0) { mat[k] = m; natCount++; }
  }

  // ---- town leftovers as regions: the per-texel classes above follow the photo's tree crowns, shadows and building
  // lean, which painted camouflage blotches of asphalt / soil / dirt over pavements (Manhattan, Tokyo). Islands
  // smaller than a real lot / bed / lawn join the class around them, then the edges are smoothed.
  cleanTownIslands(mat, pcls, nx, nz, res, 1);

  // ---- plazas and pedestrian areas
  // (mapped plazas and promenades: in Latin America the Portuguese pavement, worn as the 'cobble' pattern)
  const plazaMat = C.country === 'latam' ? MAT.COBBLE : MAT.PLAZA;
  for (const pz of scene.plazas || []) if (pz.outline && pz.outline.length >= 3) {
    // the plaza's paving runs along its longest edge
    let best = 0, fr = 0;
    for (let e = 0; e < pz.outline.length; e++) { const a = pz.outline[e], b = pz.outline[(e + 1) % pz.outline.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; fr = [a[0], a[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l]; } }
    const fid = fr ? addFrame(...fr) : 0;
    fillRings([pz.outline, ...(pz.holes || [])], (k) => { if (mat[k] !== MAT.ROOF && veg[k] === 0) { mat[k] = plazaMat; frame[k] = fid; } });
  }

  // ---- roads: corridor-aware widths, sidewalks, carriageways
  const roads = (scene.roads || []).filter((r) => r.points && r.points.length >= 2 && !r.tunnel);
  const free = (x, z) => { const i = Math.round(ix(x)), j = Math.round(iz(z)); return i < 0 || j < 0 || i >= nx || j >= nz ? 2 : bmask[j * nx + i] ? 0 : 1; };
  // distance from a point to the first building along a direction (<= max)
  const castTo = (x, z, dx, dz, max) => { for (let d = 0.5; d <= max; d += 0.5) { const f = free(x + dx * d, z + dz * d); if (f === 0) return d; if (f === 2) return Infinity; } return Infinity; };
  const roadInfo = [];
  for (const r of roads) {
    const kind = (r.kind || '').replace(/_link$/, '');
    const drivable = DRIVABLE.test(r.kind || '') || r.drivable;
    const pts = r.points;
    if (drivable && !r.bridge) {
      // per vertex: corridor half widths left / right
      const base = Math.max(r.width || 0, ROAD_W[kind] || 6) / 2;
      const L = [], R = [], SW = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
        let dx = q[0] - o[0], dz = q[1] - o[1];
        const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
        const dl = castTo(p[0], p[1], -dz, dx, 30), dr = castTo(p[0], p[1], dz, -dx, 30); // left = (-dz, dx), as strokeLine's d > 0
        const canyon = Number.isFinite(dl) && Number.isFinite(dr);
        const corridor = canyon ? dl + dr : Infinity;
        const sw = canyon ? Math.max(1.5, Math.min(5.5, corridor * 0.2)) : (dens[Math.round(iz(p[1])) * nx + Math.round(ix(p[0]))] > 0.08 ? 2.5 : 0);
        const lim = (d) => (Number.isFinite(d) ? Math.max(1.6, Math.min(base * 1.6, d - sw)) : base);
        let hl = lim(dl), hr = lim(dr);
        if (kind === 'service') { hl = Math.min(hl, 2.2); hr = Math.min(hr, 2.2); }
        L.push(hl); R.push(hr); SW.push(sw);
      }
      // smooth along the road
      const sm = (a) => a.map((_, i) => { let s = 0, n = 0; for (let k = -2; k <= 2; k++) { const v = a[i + k]; if (v !== undefined) { s += v; n++; } } return s / n; });
      // unpaved roads (OSM surface): dirt / gravel / sand, no sidewalks, no markings
      const surf = r.surface === 'unpaved' ? (C.arid > 0.6 ? MAT.SAND : MAT.DIRT) : r.surface === 'gravel' ? MAT.GRAVEL : r.surface === 'sand' ? MAT.SAND : r.surface === 'sett' ? MAT.COBBLE : 0;
      roadInfo.push({ r, kind, drivable: true, pts, L: sm(L), R: sm(R), SW: surf && surf !== MAT.COBBLE ? sm(SW).map(() => 0) : sm(SW), fr: roadFrames(pts), surf });
    } else roadInfo.push({ r, kind, drivable: false, pts, fr: roadFrames(pts) });
  }
  const sideHalf = (ri, s, t, side) => { const A = side > 0 ? ri.L : ri.R; return A[s] + (A[s + 1] - A[s]) * t; };
  // sidewalks first (they lose against everything else)
  for (const ri of roadInfo) if (ri.drivable) {
    const half = (s, t) => Math.max(ri.L[s] + (ri.L[s + 1] - ri.L[s]) * t, ri.R[s] + (ri.R[s + 1] - ri.R[s]) * t) + ri.SW[s] * (1 - t) + ri.SW[s + 1] * t;
    strokeLine(ri.pts, (s, t) => half(s, t), (k, a, d, s) => { if (pcls[k] || mat[k] === MAT.PHOTO || mat[k] === MAT.PLAZA || mat[k] === MAT.CANOPY || mat[k] === MAT.GRASS || mat[k] === MAT.LAWN) { if (pcls[k] || mat[k] === MAT.PHOTO || mat[k] === MAT.PLAZA || veg[k] === 0) { mat[k] = MAT.SIDEWALK; frame[k] = ri.fr[s]; } } });
  }
  // paths and pedestrian streets
  for (const ri of roadInfo) if (!ri.drivable) {
    const kind = ri.kind;
    let m = MAT.SIDEWALK, half = Math.max(0.8, (ri.r.width || 2) / 2);
    if (/pedestrian/.test(kind)) { m = plazaMat; half = Math.max(half, 3); }
    else if (/living_street/.test(kind)) { m = region.europe ? MAT.COBBLE : MAT.PLAZA; half = Math.max(half, 2.5); }
    else if (/track/.test(kind)) { m = MAT.DIRT; half = Math.max(half, 1.5); }
    else if (/path|bridleway/.test(kind)) { m = MAT.GRAVEL; half = Math.min(half, 1.2); }
    else if (/steps/.test(kind)) m = MAT.PLAZA;
    else if (/cycleway/.test(kind)) m = MAT.ASPHALT;
    else if (/rail|tram/.test(kind)) { m = MAT.RAIL; half = 1.5; }
    const urban = (k) => dens[k] > 0.08;
    strokeLine(ri.pts, () => half, (k, a, d, s) => {
      if (mat[k] === MAT.ROOF || mat[k] === MAT.ASPHALT) return;
      // a footway in town is paved; a path through a park is gravel
      mat[k] = m === MAT.GRAVEL && urban(k) ? MAT.SIDEWALK : m;
      frame[k] = ri.fr[s];
    });
  }
  // carriageways
  const asphaltOf = new Int32Array(N).fill(-1); // which road painted the asphalt (for the markings)
  roadInfo.forEach((ri, idx) => {
    if (!ri.drivable) return;
    const half = (s, t) => Math.max(ri.L[s] + (ri.L[s + 1] - ri.L[s]) * t, ri.R[s] + (ri.R[s + 1] - ri.R[s]) * t);
    strokeLine(ri.pts, half, (k, along, d, s, t) => {
      if (mat[k] === MAT.ROOF) return;
      const tt = Math.max(0, Math.min(1, t));
      if (d > 0 ? d > sideHalf(ri, s, tt, 1) : -d > sideHalf(ri, s, tt, -1)) return;
      mat[k] = ri.surf || MAT.ASPHALT; asphaltOf[k] = idx; frame[k] = ri.fr[s];
    });
  });

  // tactile guidance strips (Japan, Korea, China, Taiwan, Hong Kong): a yellow line along wide sidewalks
  if (C.street.tactile) for (const ri of roadInfo) if (ri.drivable && !ri.surf) {
    strokeLine(ri.pts, (s2, t2) => Math.max(ri.L[s2], ri.R[s2]) + ri.SW[s2] * (1 - t2) + ri.SW[s2 + 1] * t2, (k, a, d, s2, t2) => {
      if (mat[k] !== MAT.SIDEWALK) return;
      const tt = Math.max(0, Math.min(1, t2)), sw = ri.SW[s2] * (1 - tt) + ri.SW[s2 + 1] * tt;
      if (sw < 2.2) return;
      const e = Math.abs(d) - sideHalf(ri, s2, tt, d > 0 ? 1 : -1);
      if (Math.abs(e - sw * 0.6) < 0.15) { mat[k] = MAT.TACTILE; frame[k] = ri.fr[s2]; }
    });
  }

  // ---- water: the bed, quay stones along the shore
  const waterMask = new Uint8Array(N);
  for (const wt of [...(scene.water || []), ...extraWater]) if (wt.outline && wt.outline.length >= 3) fillRings([wt.outline, ...(wt.holes || [])], (k) => { waterMask[k] = 1; });
  // streams (rivers.js, metres): the bed (pebbles in clear water, mud in brown) and a bank band of wet earth / gravel
  // on natural ground (towns keep their paving: the channel is carved, its sides wear the ground beside it)
  if (streams.length) {
    const NATG = new Set([MAT.PHOTO, MAT.GRASS, MAT.LAWN, MAT.DRYGRASS, MAT.SCRUB, MAT.FOREST, MAT.WETLAND, MAT.FIELD, MAT.DIRT, MAT.SOIL, MAT.SAND, MAT.GRAVEL, MAT.SCREE, MAT.ROCK]);
    const warm = (region.climate || {}).temp > 18;
    for (const st of streams) {
      const edge = st.edge, band = edge + 0.9;
      for (let q = 0; q + 1 < st.pts.length; q++) {
        const a = st.pts[q], b = st.pts[q + 1];
        const i0 = Math.max(0, Math.floor(ix(Math.min(a[0], b[0]) - band))), i1 = Math.min(nx - 1, Math.ceil(ix(Math.max(a[0], b[0]) + band)));
        const j0 = Math.max(0, Math.floor(iz(Math.min(a[1], b[1]) - band))), j1 = Math.min(nz - 1, Math.ceil(iz(Math.max(a[1], b[1]) + band)));
        const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = X0 + i * res, z = Z0 + j * res, k = j * nx + i;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
          const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
          if (d > band || mat[k] === MAT.ROOF || mat[k] === MAT.ASPHALT) continue;
          if (d <= edge) mat[k] = warm ? MAT.DIRT : MAT.GRAVEL;
          else if (NATG.has(mat[k])) mat[k] = warm ? MAT.SOIL : (d < edge + 0.45 ? MAT.GRAVEL : MAT.DIRT);
        }
      }
    }
  }
  {
    const dW = distanceField(waterMask, nx, nz, res, 3); // distance to water (m), for land texels
    // beaches: sandy natural ground along the sea
    const seaMask = new Uint8Array(N);
    for (const wt of scene.water || []) if (wt.outline && wt.outline.length >= 3 && /ocean|sea|bay|lagoon/.test(wt.kind || '')) fillRings([wt.outline, ...(wt.holes || [])], (k) => { seaMask[k] = 1; });
    const dS = seaMask.some((v) => v) ? distanceField(seaMask, nx, nz, res, 14) : null;
    const BEACHY = new Set([MAT.PHOTO, MAT.GRASS, MAT.DRYGRASS, MAT.SCRUB, MAT.SAND, MAT.DIRT, MAT.SOIL, MAT.PLAZA, MAT.GRAVEL]);
    const BANKY = new Set([MAT.PHOTO, MAT.GRASS, MAT.LAWN, MAT.DRYGRASS, MAT.SCRUB, MAT.FOREST, MAT.WETLAND, MAT.FIELD, MAT.SOIL]);
    const bk = region.biome || 'temperate';
    const bankMat = /desert|steppe|savanna/.test(bk) ? MAT.SAND : /alpine|ice|tundra|boreal/.test(bk) ? MAT.GRAVEL : (region.climate || {}).temp > 18 ? MAT.SOIL : MAT.DIRT;
    if (dS) for (let k = 0; k < N; k++) {
      if (seaMask[k] || dS[k] >= 14 || !BEACHY.has(mat[k])) continue;
      const r = photo[k * 3], g = photo[k * 3 + 1], b = photo[k * 3 + 2], l = lum[k];
      if (l > 115 && r >= b + 6 && r >= g - 6) mat[k] = MAT.BEACH;
      else if (dS[k] < 3 && l > 80 && Math.max(r, g, b) - Math.min(r, g, b) < 24) mat[k] = MAT.ROCK;
      if (pcls[k] !== 1) pcls[k] = 2;
    }
    // natural ground classified per texel (and the beach test): the same island clean-up as in town -- parasols,
    // towels and people on a beach, cars on a track, single bushes were speckles of rock / grass / soil
    cleanTownIslands(mat, pcls, nx, nz, res, 2);
    for (let k = 0; k < N; k++) {
      if (waterMask[k]) { if (mat[k] !== MAT.ROOF) mat[k] = MAT.WATER; continue; }
      if (dW[k] < 1.6 && mat[k] !== MAT.ROOF && mat[k] !== MAT.ASPHALT && (dens[k] > 0.05 || mat[k] === MAT.SIDEWALK || mat[k] === MAT.PLAZA)) mat[k] = MAT.QUAY;
      // natural shores (rivers, lakes; not the sea: beaches above): a band of wet earth / pebbles / sand at the waterline
      else if (dW[k] < 1.3 && !(dS && dS[k] < 14) && BANKY.has(mat[k])) mat[k] = bankMat;
    }
  }

  // ---- junctions (for crosswalks and to keep markings out of intersections): where drivable roads
  // share a node with 3+ road ends, cross each other, or one ends on another (T); merged within 6 m
  const nodeUse = new Map();
  const key = (p) => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
  roadInfo.forEach((ri, idx) => {
    if (!ri.drivable) return;
    ri.pts.forEach((p, i) => {
      const k = key(p);
      if (!nodeUse.has(k)) nodeUse.set(k, { p, ends: 0, roads: new Set() });
      const n = nodeUse.get(k);
      n.ends += i === 0 || i === ri.pts.length - 1 ? 1 : 2;
      n.roads.add(idx);
    });
  });
  const jraw = [...nodeUse.values()].filter((n) => n.ends >= 3).map((n) => ({ x: n.p[0], z: n.p[1], roads: n.roads }));
  const drv = roadInfo.map((ri, idx) => [ri, idx]).filter(([ri]) => ri.drivable);
  const segHit = (a, b, c, d) => {
    const r = [b[0] - a[0], b[1] - a[1]], q = [d[0] - c[0], d[1] - c[1]], den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    return t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
  };
  for (let A = 0; A < drv.length; A++) for (let B = A + 1; B < drv.length; B++) {
    const [ra, ia] = drv[A], [rb, ib] = drv[B];
    for (let i = 0; i + 1 < ra.pts.length; i++) for (let j = 0; j + 1 < rb.pts.length; j++) {
      const h = segHit(ra.pts[i], ra.pts[i + 1], rb.pts[j], rb.pts[j + 1]);
      if (h) jraw.push({ x: h[0], z: h[1], roads: new Set([ia, ib]) });
    }
    // T: an end of one within 2 m of the other
    for (const [r1, i1, r2, i2] of [[ra, ia, rb, ib], [rb, ib, ra, ia]]) for (const e of [r1.pts[0], r1.pts[r1.pts.length - 1]]) {
      for (let j = 0; j + 1 < r2.pts.length; j++) {
        const p = r2.pts[j], q = r2.pts[j + 1], dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((e[0] - p[0]) * dx + (e[1] - p[1]) * dz) / L2));
        const px = p[0] + dx * t, pz = p[1] + dz * t;
        if (Math.hypot(e[0] - px, e[1] - pz) < 2) { jraw.push({ x: px, z: pz, roads: new Set([i1, i2]) }); break; }
      }
    }
  }
  const junctions = [];
  for (const j of jraw) {
    const m = junctions.find((k) => Math.hypot(k.x - j.x, k.z - j.z) < 6);
    if (m) { for (const r of j.roads) m.roads.add(r); } else junctions.push({ x: j.x, z: j.z, roads: new Set(j.roads) });
  }
  // only real junctions: 2+ roads (a road meeting itself at a node of degree 3 counts too)
  for (let i = junctions.length - 1; i >= 0; i--) if (junctions[i].roads.size < 2 && !jraw.some((q) => q.roads.size === 1 && Math.hypot(q.x - junctions[i].x, q.z - junctions[i].z) < 6)) junctions.splice(i, 1);
  const junctionR = (n) => { let m = 0; for (const idx of n.roads) { const ri = roadInfo[idx]; m = Math.max(m, ...ri.L, ...ri.R); } return m; };
  for (const j of junctions) j.R = junctionR(j);
  // where along a road (m from its start) a point projects, if it lies on the road
  const alongOf = (ri, x, z, tol) => {
    let along = 0, best = null, bd = tol;
    for (let s = 0; s + 1 < ri.pts.length; s++) {
      const p = ri.pts[s], q = ri.pts[s + 1], dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz) || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / (len * len)));
      const d = Math.hypot(p[0] + dx * t - x, p[1] + dz * t - z);
      if (d < bd) { bd = d; best = along + len * t; }
      along += len;
    }
    return best;
  };
  // markings, antialiased: each marking texel keeps its paint coverage (0..1) from the signed distance to
  // the paint's edge, the colour pass blends asphalt and paint by it
  const MARK_W = 0.16;
  const markCov = new Float32Array(N);
  const markY = new Uint8Array(N); // yellow paint (centre lines in the Americas, Korea, China ...)
  const paint = (k, sd, yellow = false) => {
    const c = Math.max(0, Math.min(1, 0.5 + sd / res));
    if (c <= markCov[k]) return;
    markCov[k] = c;
    markY[k] = yellow ? 1 : 0;
    if (c >= 0.5) mat[k] = yellow ? MAT.MARK_Y : MAT.MARK;
  };
  const ST = C.street, yellowCentre = ST.centre === 'yellow';
  // zebra bar / gap widths: wide continental bars in America, finer elsewhere
  const zebraW = ST.crosswalk === 'ladder' ? 0.6 : C.country === 'jp' ? 0.45 : 0.5;
  // signed distance (m) to the edge of alternating stripes of width w along a coordinate (+ inside a stripe)
  const stripes = (u, w) => { const p = u / w, f = p - Math.floor(p), e = Math.min(f, 1 - f) * w; return Math.floor(p) % 2 === 0 ? e : -e; };
  roadInfo.forEach((ri, idx) => {
    if (!ri.drivable || /service/.test(ri.kind)) return;
    // lane markings on main roads (and everywhere in America); old-town residential streets have none
    const laneLines = region.us || (yellowCentre && ri.kind !== 'residential') || /^(motorway|trunk|primary|secondary|tertiary)/.test(ri.kind) || (C.country === 'jp' && ri.kind !== 'residential' && ri.kind !== 'unclassified');
    const width = (s) => ri.L[s] + ri.R[s];
    // junctions on this road with the distance along it
    const js = [];
    for (const J of junctions) { const a = alongOf(ri, J.x, J.z, Math.max(...ri.L, ...ri.R) + 1.5); if (a !== null) js.push({ along: a, R: J.R }); }
    // the lane that approaches a junction keeps to the driving side: there the stop line
    let total = 0;
    for (let i = 0; i + 1 < ri.pts.length; i++) total += Math.hypot(ri.pts[i + 1][0] - ri.pts[i][0], ri.pts[i + 1][1] - ri.pts[i][1]);
    const urbanRoad = ri.SW.some((v) => v > 0);
    strokeLine(ri.pts, (s, t) => ri.L[s] + (ri.L[s + 1] - ri.L[s]) * t, (k, a, d, s, t) => {
      if (mat[k] !== MAT.ASPHALT || asphaltOf[k] !== idx) return;
      const tt = Math.max(0, Math.min(1, t));
      const hl = sideHalf(ri, s, tt, 1), hr = sideHalf(ri, s, tt, -1);
      if (d > hl || -d > hr) return;
      const wd = hl + hr;
      // inside a junction: nothing; just before it: a crosswalk (zebra) across the whole carriageway
      let nearJ = Infinity, jr = 0, jAhead = true;
      for (const J of js) { const dd = Math.abs(a - J.along); if (dd < nearJ) { nearJ = dd; jr = J.R; jAhead = J.along > a; } }
      if (nearJ < jr + 0.3) return;
      if (urbanRoad && wd >= 4.5 && nearJ >= jr + 1.2 && nearJ < jr + 4.2 && (a > 2 && a < total - 2 || js.length)) {
        const across = d + hr; // 0 .. wd
        const zb = Math.min(nearJ - (jr + 1.2), jr + 4.2 - nearJ, across - 0.3, wd - 0.3 - across);
        let sd = Math.min(stripes(across - 0.3, zebraW), zb);
        // American ladder: two solid transverse lines frame the bars
        if (ST.crosswalk === 'ladder') { const e1 = Math.abs(nearJ - (jr + 1.35)), e2 = Math.abs(nearJ - (jr + 4.05)); sd = Math.max(sd, Math.min(0.15 - Math.min(e1, e2), across - 0.1, wd - 0.1 - across)); }
        paint(k, sd);
        return;
      }
      // stop line across the approaching lane(s): right of the centre when traffic keeps right
      if (urbanRoad && wd >= 5 && nearJ >= jr + 4.6 && nearJ < jr + 5.0) {
        const right = jAhead ? d < 0 : d > 0; // (d > 0 = left of the road's direction)
        if (right !== C.driveLeft) { paint(k, Math.min(0.2 - Math.abs(nearJ - (jr + 4.8)), Math.abs(d) - 0.15)); return; }
      }
      if (nearJ < jr + 5.5) return;
      // lane lines
      if (wd < 5.6 || !laneLines) return;
      const lanes = Math.max(2, 2 * Math.round(wd / 6.8));
      const lw = wd / lanes;
      const across = d + hr;
      const us = region.us || yellowCentre;
      for (let l = 1; l < lanes; l++) {
        const centre = l === lanes / 2;
        if (centre && yellowCentre) {
          // the centre: a double solid yellow line (main roads) or one dashed (minor)
          const dbl = /^(primary|secondary|trunk|motorway)/.test(ri.kind) || region.us;
          const dist = dbl ? Math.abs(Math.abs(across - l * lw) - 0.15) : Math.abs(across - l * lw);
          if (dist > MARK_W * 0.75 + res) continue;
          const q = a % 9;
          paint(k, dbl ? MARK_W * 0.6 - dist : Math.min(MARK_W - dist, Math.min(q, 4.5 - q)), true);
          continue;
        }
        const dist = Math.abs(across - l * lw);
        if (dist > MARK_W + res) continue;
        // centre line solid on main roads (Japan, Europe's arterials), lane lines dashed
        const solid = centre && (C.country === 'jp' || C.country === 'uk' ? false : /^(primary|trunk|motorway)/.test(ri.kind) && lanes > 2);
        const per = us ? 12 : C.country === 'jp' ? 10 : 9, on = us ? 3 : C.country === 'jp' ? 5 : 4, q = a % per;
        paint(k, solid ? MARK_W - dist : Math.min(MARK_W - dist, Math.min(q, on - q)));
      }
    });
  });
  // pedestrian crossings: where a footway runs across the asphalt (OSM maps crossings as short footways
  // over the road, and sidewalks continue across side streets at corners), a zebra along the footway
  const isAsph = (x, z) => { const i = Math.round(ix(x)), j = Math.round(iz(z)); return i >= 0 && j >= 0 && i < nx && j < nz && mat[j * nx + i] === MAT.ASPHALT; };
  let crossings = 0;
  for (const ri of roadInfo) {
    if (ri.drivable || !/footway|crossing|path|cycleway/.test(ri.kind)) continue;
    for (let s = 0; s + 1 < ri.pts.length; s++) {
      const a = ri.pts[s], b = ri.pts[s + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 2 || len > 40) continue;
      let on = 0, n = 0;
      for (let d = 0; d <= len; d += 0.5) { n++; if (isAsph(a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len)) on++; }
      if (on * 0.5 < 3 || on < n * 0.45) continue;
      crossings++;
      strokeLine([a, b], () => 1.5, (k, along) => {
        if (mat[k] !== MAT.ASPHALT && mat[k] !== MAT.MARK && mat[k] !== MAT.MARK_Y) return;
        paint(k, stripes(along, zebraW));
      });
    }
  }
  // manhole covers on the main roads, now and then
  for (const ri of roadInfo) {
    if (!ri.drivable || /service/.test(ri.kind)) continue;
    let along = 0, next = 14;
    for (let s = 0; s + 1 < ri.pts.length; s++) {
      const a = ri.pts[s], b = ri.pts[s + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (next <= along + len) {
        const t = (next - along) / len, off = (ri.L[s] * 0.35) * ((Math.round(next) % 2) ? 1 : -1);
        const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
        const cx = a[0] + (b[0] - a[0]) * t - uz * off, cz = a[1] + (b[1] - a[1]) * t + ux * off;
        for (let j = Math.floor(iz(cz - 0.4)); j <= Math.ceil(iz(cz + 0.4)); j++) for (let i = Math.floor(ix(cx - 0.4)); i <= Math.ceil(ix(cx + 0.4)); i++) {
          if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const k = j * nx + i, d = Math.hypot(X0 + i * res - cx, Z0 + j * res - cz);
          if (d <= 0.36 && mat[k] === MAT.ASPHALT) mat[k] = MAT.MANHOLE;
        }
        next += 33;
      }
      along += len;
    }
  }

  // ---- kerbs: a light stone line on the sidewalk side of the asphalt edge, a darker gutter on the road side
  {
    const isA = (k) => mat[k] === MAT.ASPHALT || mat[k] === MAT.MARK || mat[k] === MAT.MARK_Y;
    const kerb = Math.max(1, Math.round(0.18 / res));
    const edgeOut = new Uint8Array(N);
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const m = mat[k];
      if (m !== MAT.SIDEWALK && m !== MAT.PLAZA && m !== MAT.COBBLE && m !== MAT.LAWN && m !== MAT.GRASS) continue;
      let near = false;
      for (let d = 1; d <= kerb && !near; d++) if (isA(k - d) || isA(k + d) || isA(k - d * nx) || isA(k + d * nx)) near = true;
      if (near) edgeOut[k] = 1;
    }
    for (let k = 0; k < N; k++) if (edgeOut[k]) mat[k] = MAT.KERB;
  }

  // ---- trees in the photo: canopy blobs -> crowns
  const trees = [];
  let forest = null;
  {
    const canopy = new Uint8Array(N);
    for (let k = 0; k < N; k++) canopy[k] = mat[k] === MAT.CANOPY || (veg[k] === 2 && mat[k] !== MAT.ROOF && mat[k] !== MAT.WATER) ? 1 : 0;
    // forest masses: big connected canopy (or mapped forest) away from town -> a canopy blanket (forest.js)
    {
      const FC = 2.5, fnx = Math.ceil(w / FC), fnz = Math.ceil(h / FC), fm = new Uint8Array(fnx * fnz);
      const per = Math.max(1, Math.round(FC / res));
      for (let cj = 0; cj < fnz; cj++) for (let ci = 0; ci < fnx; ci++) {
        let n = 0, c = 0, wood = 0, bld = 0;
        for (let j = cj * per; j < Math.min(nz, (cj + 1) * per); j += 2) for (let i = ci * per; i < Math.min(nx, (ci + 1) * per); i += 2) { const k = j * nx + i; n++; c += canopy[k]; if (lcMat[k] === MAT.FOREST + 1) wood++; if (bmask[k]) bld++; }
        const k0 = Math.min(N - 1, Math.min(nz - 1, cj * per + (per >> 1)) * nx + Math.min(nx - 1, ci * per + (per >> 1)));
        fm[cj * fnx + ci] = n && !bld && dens[k0] < 0.14 && (c > n * 0.7 || (wood > n * 0.8 && c > n * 0.35)) ? 1 : 0;
      }
      // connected components, keep the big ones (a forest, not a park tree)
      const lab = new Int32Array(fnx * fnz).fill(-1), keep = new Uint8Array(fnx * fnz);
      for (let s0 = 0; s0 < fm.length; s0++) {
        if (!fm[s0] || lab[s0] >= 0) continue;
        const stack = [s0], comp = []; lab[s0] = s0;
        while (stack.length) { const q = stack.pop(); comp.push(q); const qi = q % fnx, qj = (q / fnx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = qi + di, b = qj + dj; if (a < 0 || b < 0 || a >= fnx || b >= fnz) continue; const r = b * fnx + a; if (fm[r] && lab[r] < 0) { lab[r] = s0; stack.push(r); } } }
        // (a forest, not a park: in towns only big woods become a canopy blanket, the rest stays single trees)
        if (comp.length * FC * FC >= (region.urban ? 3500 : 450)) for (const q of comp) keep[q] = 1;
      }
      if (keep.some((v) => v)) {
        const dist = distanceField(keep.map((v) => 1 - v), fnx, fnz, FC, 40);
        forest = { cell: FC, nx: fnx, nz: fnz, X0, Z0, mask: keep, dist, at: (x, z) => { const i = Math.floor((x - X0) / FC), j = Math.floor((z - Z0) / FC); return i < 0 || j < 0 || i >= fnx || j >= fnz ? 0 : keep[j * fnx + i] ? dist[j * fnx + i] : 0; } };
      }
    }
    const inside = distanceField(canopy.map((v) => 1 - v), nx, nz, res, 12); // distance to the canopy's edge
    const cand = [];
    const step = Math.max(1, Math.round(0.8 / res));
    for (let j = step; j < nz - step; j += step) for (let i = step; i < nx - step; i += step) {
      const k = j * nx + i;
      const d = inside[k];
      if (!canopy[k] || d < 1.4) continue;
      let max = true;
      for (let dj = -step; dj <= step && max; dj += step) for (let di = -step; di <= step; di += step) if ((di || dj) && inside[k + dj * nx + di] > d) { max = false; break; }
      if (max) cand.push({ x: X0 + i * res, z: Z0 + j * res, r: d });
    }
    cand.sort((a, b) => b.r - a.r);
    for (const c of cand) {
      const r = Math.min(7.5, c.r * 1.05 + 0.6);
      if (trees.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < (t.radius + r) * 0.62)) continue;
      trees.push({ x: c.x, z: c.z, radius: r, height: Math.min(26, 3 + r * 2.3), source: 'photo' });
    }
    // under the canopy: grass in green areas, paving in town (a dark tree pit right under the trunk)
    // (dense town: paving with tree pits; suburbs and parks: lawn; the countryside: the biome's ground)
    for (let k = 0; k < N; k++) if (mat[k] === MAT.CANOPY) mat[k] = dens[k] > 0.3 ? MAT.SIDEWALK : dens[k] > 0.08 ? MAT.LAWN : lcMat[k] === MAT.FOREST + 1 ? MAT.FOREST : C.arid > 0.6 ? MAT.DRYGRASS : MAT.GRASS;
    for (const t of trees) {
      if (dens[Math.max(0, Math.min(N - 1, Math.round(iz(t.z)) * nx + Math.round(ix(t.x))))] <= 0.3) continue;
      const pr = 0.7;
      for (let j = Math.floor(iz(t.z - pr)); j <= Math.ceil(iz(t.z + pr)); j++) for (let i = Math.floor(ix(t.x - pr)); i <= Math.ceil(ix(t.x + pr)); i++) {
        if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
        const k = j * nx + i;
        if (Math.abs(X0 + i * res - t.x) <= pr && Math.abs(Z0 + j * res - t.z) <= pr && mat[k] === MAT.SIDEWALK) mat[k] = MAT.SOIL;
      }
    }
  }

  // ---- the trees the level gets (and only those cast shadows): OSM trees + the photo's, never on a
  // carriageway or a roof, the biggest first, at most maxTrees
  const treeList = [];
  {
    const at = (x, z) => { const i = Math.round(ix(x)), j = Math.round(iz(z)); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : mat[j * nx + i]; };
    const osm = (scene.trees || []).filter((t) => Number.isFinite(t.x) && Number.isFinite(t.z)).map((t) => ({ ...t, radius: t.radius || 3, height: t.height || 9, source: 'osm' }));
    for (const t of osm) treeList.push(t);
    for (const t of trees) if (!osm.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < Math.max(2, t.radius * 0.8))) treeList.push(t);
    // (trees deep inside a forest mass are the blanket now; its edge keeps single trees)
    if (forest) for (let i = treeList.length - 1; i >= 0; i--) if (forest.at(treeList[i].x, treeList[i].z) > 4.5) treeList.splice(i, 1);
    for (let i = treeList.length - 1; i >= 0; i--) { const m = at(treeList[i].x, treeList[i].z); if (m < 0 || m === MAT.ASPHALT || m === MAT.MARK || m === MAT.MARK_Y || m === MAT.ROOF || m === MAT.WATER || m === MAT.MANHOLE) treeList.splice(i, 1); }
    treeList.sort((a, b) => b.radius * b.height - a.radius * a.height);
    // (crowns may touch, not stack: an OSM street-tree survey plus the photo's crowns piled 3-4 deep in a
    // park grove -- leaf cards over leaf cards filled the screen, Brooklyn Bridge Park)
    const kept = [], cs = 8, grid = new Map(), cell = (x, z) => `${Math.floor(x / cs)},${Math.floor(z / cs)}`;
    for (const t of treeList) {
      let ok = true;
      const ci = Math.floor(t.x / cs), cj = Math.floor(t.z / cs);
      for (let dj = -2; dj <= 2 && ok; dj++) for (let di = -2; di <= 2 && ok; di++) for (const o of grid.get(`${ci + di},${cj + dj}`) || []) if (Math.hypot(o.x - t.x, o.z - t.z) < (o.radius + t.radius) * 0.55) { ok = false; break; }
      if (!ok) continue;
      kept.push(t);
      const key = cell(t.x, t.z); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(t);
    }
    treeList.length = 0; treeList.push(...kept);
    if (treeList.length > maxTrees) treeList.length = maxTrees;
  }

  // ---- colours: per material, the library texture tinted towards the photo's (lit) colour there
  const counts = new Map();
  // the photo's colour per material: global (lit texels: the brighter half) and per 8 m cell
  const CELL = 8, cx = Math.ceil(w / CELL) + 1, cz = Math.ceil(h / CELL) + 1;
  const NM = 32;
  const gSum = new Float64Array(NM * 4);
  const medLum = new Float32Array(NM);
  {
    const hist = Array.from({ length: NM }, () => new Uint32Array(256));
    for (let k = 0; k < N; k++) hist[mat[k]][Math.min(255, lum[k] | 0)]++;
    for (let m = 0; m < NM; m++) { let tot = 0; for (const v of hist[m]) tot += v; let acc = 0; for (let l = 0; l < 256; l++) { acc += hist[m][l]; if (acc >= tot * 0.55) { medLum[m] = l; break; } } counts.set(m, tot); }
    for (let k = 0; k < N; k++) { const m = mat[k]; if (lum[k] < medLum[m]) continue; gSum[m * 4] += photo[k * 3]; gSum[m * 4 + 1] += photo[k * 3 + 1]; gSum[m * 4 + 2] += photo[k * 3 + 2]; gSum[m * 4 + 3]++; }
  }
  const cSum = new Float32Array(cx * cz * NM * 4);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, m = mat[k];
    if (!SEMANTIC(m) || lum[k] < medLum[m]) continue;
    const c = (Math.floor((j * res) / CELL) * cx + Math.floor((i * res) / CELL)) * NM * 4 + m * 4;
    cSum[c] += photo[k * 3]; cSum[c + 1] += photo[k * 3 + 1]; cSum[c + 2] += photo[k * 3 + 2]; cSum[c + 3]++;
  }
  // per material: the global lit colour, nudged (up to +-12 %) by the cells around, interpolated
  // bilinearly between the cell centres (no blocks)
  const gCol = (m) => (gSum[m * 4 + 3] > 50 ? [gSum[m * 4] / gSum[m * 4 + 3], gSum[m * 4 + 1] / gSum[m * 4 + 3], gSum[m * 4 + 2] / gSum[m * 4 + 3]] : null);
  const cellRatio = (m, ci, cj, g, out, w) => {
    if (ci < 0 || cj < 0 || ci >= cx || cj >= cz) return 0;
    const c = (cj * cx + ci) * NM * 4 + m * 4;
    if (cSum[c + 3] <= 30) return 0;
    for (let q = 0; q < 3; q++) out[q] += w * Math.max(0.88, Math.min(1.12, cSum[c + q] / cSum[c + 3] / Math.max(1, g[q])));
    return w;
  };
  const acc = [0, 0, 0];
  const target = (m, i, j) => {
    const g = gCol(m);
    if (!g) return null;
    const fx = (i * res) / CELL - 0.5, fz = (j * res) / CELL - 0.5;
    const ci = Math.floor(fx), cj = Math.floor(fz), u = fx - ci, v = fz - cj;
    acc[0] = acc[1] = acc[2] = 0;
    let wsum = 0;
    wsum += cellRatio(m, ci, cj, g, acc, (1 - u) * (1 - v));
    wsum += cellRatio(m, ci + 1, cj, g, acc, u * (1 - v));
    wsum += cellRatio(m, ci, cj + 1, g, acc, (1 - u) * v);
    wsum += cellRatio(m, ci + 1, cj + 1, g, acc, u * v);
    if (wsum < 1e-6) return g;
    return g.map((x, q) => x * (acc[q] / wsum));
  };
  const tintCache = new Map();
  // the region's paving has its own colour (dark basalt sampietrini, red clinker, pale limestone): the
  // albedo leans towards the pattern's mean before the photo tints it
  const PT = makePatterns(region);
  const tintOf = (m) => {
    if (!tintCache.has(m) && NATURAL.has(m)) tintCache.set(m, { mean: C.palette[NAT_PAL[m]].slice() });
    if (!tintCache.has(m) && m === MAT.TACTILE) tintCache.set(m, { mean: [210, 176, 60] });
    if (!tintCache.has(m) && (m === MAT.GRASS || m === MAT.LAWN)) {
      // the biome's grass (lush tropics, yellow steppe ...) under the library's texture
      const tex = mats.get(MAT_TEX[m]), pg = C.palette.grass;
      tintCache.set(m, { ...tex, mean: tex.mean.map((v, q) => v * 0.35 + pg[q] * (m === MAT.LAWN ? 0.7 : 0.65)) });
    }
    if (!tintCache.has(m)) {
      const tex = mats.get(MAT_TEX[m] || 'gravel');
      const pn = MAT_PAT[m], pat = (m === MAT.PLAZA || m === MAT.SIDEWALK || m === MAT.COBBLE) && pn ? PT.forMat(pn) : null;
      tintCache.set(m, pat ? { ...tex, mean: tex.mean.map((v, q) => v * 0.4 + pat.mean[q] * 0.6) } : tex);
    }
    return tintCache.get(m);
  };
  // shadows (buildings + trees), soft
  const shadow = new Float32Array(N);
  {
    const sh = new Uint8Array(N);
    const capH = (hm) => (hm < 28 ? hm : 28 + (hm - 28) * 0.35);
    for (const b of blds) {
      const hm = capH(Math.max(3, (b.height || 10) + (b.minHeight ? 0 : 0)));
      const [ox, oz] = light.shadowOffset(hm);
      const o = b.outline;
      fillRings([o.map(([x, z]) => [x + ox, z + oz])], (k) => { sh[k] = 1; });
      for (let e = 0; e < o.length; e++) {
        const p = o[e], q = o[(e + 1) % o.length];
        fillRings([[p, q, [q[0] + ox, q[1] + oz], [p[0] + ox, p[1] + oz]]], (k) => { sh[k] = 1; });
      }
    }
    for (const t of treeList) {
      const [ox, oz] = light.shadowOffset(t.height * 0.62);
      const rr = t.radius * 0.9;
      const cxm = t.x + ox, czm = t.z + oz;
      for (let j = Math.max(0, Math.floor(iz(czm - rr * 1.6))); j <= Math.min(nz - 1, Math.ceil(iz(czm + rr * 1.6))); j++) for (let i = Math.max(0, Math.floor(ix(cxm - rr * 1.6))); i <= Math.min(nx - 1, Math.ceil(ix(cxm + rr * 1.6))); i++) {
        // an ellipse stretched along the sun direction
        const dx = X0 + i * res - cxm, dz = Z0 + j * res - czm;
        const ol = Math.hypot(ox, oz) || 1, ux = ox / ol, uz = oz / ol;
        const a = (dx * ux + dz * uz) / (rr * 1.45), b = (dx * -uz + dz * ux) / rr;
        if (a * a + b * b <= 1) sh[j * nx + i] = Math.max(sh[j * nx + i], 2);
      }
    }
    for (let k = 0; k < N; k++) shadow[k] = sh[k] === 1 ? 1 : sh[k] === 2 ? 0.7 : 0;
    const soft = boxBlur(shadow, nx, nz, Math.max(1, Math.round(0.3 / res)), 2);
    shadow.set(soft);
  }
  // ambient occlusion: along building walls, and a gutter line at the kerb
  const dB = distanceField(bmask, nx, nz, res, 3);
  // the photo at ~1 m (natural ground follows it: rock bands, field textures, dry patches), its shadows lifted
  const blurP = [0, 1, 2].map((q) => boxBlur(Float32Array.from({ length: N }, (_, k) => photo[k * 3 + q]), nx, nz, Math.max(1, Math.round(0.45 / res)), 2));
  // the same photo over ~6 m: what the ground there is like, without the small things lying on it (parasols and
  // towels on a beach, people, cars on a track, a dark bush on scree); natural ground leans to it where the 1 m
  // colour strays far from it, so those turn into soft blotches no more
  const blurW = [0, 1, 2].map((q) => boxBlur(blurP[q], nx, nz, Math.max(2, Math.round(2.4 / res)), 2));
  const rgb = new Uint8ClampedArray(N * 3);
  const gs = light.groundSun, gsh = light.groundShadow;
  const markCol = region.america ? [222, 222, 214] : [232, 232, 226], markYCol = C.country === 'kr' || C.country === 'cn' ? [232, 186, 52] : [228, 176, 48];
  let lastTg = null, lastTgM = -1, lastTgI = -99;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, m = mat[k];
    let c;
    const xm = X0 + i * res, zm = Z0 + j * res;
    if (m === MAT.PHOTO || m === MAT.ROOF) {
      c = [photo[k * 3], photo[k * 3 + 1], photo[k * 3 + 2]];
      if (m === MAT.PHOTO) {
        // lift the photo's own shadows a little, then our light on top (it is lit in the photo already)
        const l = lum[k];
        const lift = l < 90 ? 1 + (90 - l) / 90 * 0.35 : 1;
        c = c.map((v) => v * lift);
        // (a deep photo shadow is the sky's blue: grey it and lift it further -- the Lincoln Memorial's own shadow in
        // the photo baked a navy strip round its terrace, against our sun from another side)
        // (a 45-grey shadow comes out ~2.2x: mid stone grey, never navy)
        if (l < 90) {
          const t = (90 - l) / 90, g = (c[0] + c[1] + c[2]) / 3, w = Math.min(1, 2 * t);
          c = c.map((v, q) => (v + (g * [1.03, 1, 0.95][q] - v) * w) * (1 + 1.4 * t));
        }
      }
      rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2];
      if (m === MAT.ROOF) continue;
    } else {
      if (m === MAT.MANHOLE) {
        c = tintOf(MAT.ASPHALT).mean.map((v) => v * 0.62 + 12);
      } else if (m === MAT.MARK || m === MAT.MARK_Y || (m === MAT.ASPHALT && markCov[k] > 0)) {
        // asphalt (tinted like the rest), paint over it by its coverage
        const tex = tintOf(MAT.ASPHALT), tg = target(MAT.ASPHALT, i, j);
        let a = tex.mean.slice();
        if (tg) a = a.map((v, q) => v * (1 + TINT[MAT.ASPHALT] * (Math.max(0.55, Math.min(1.7, tg[q] / Math.max(1, tex.mean[q]))) - 1)));
        const pc = (markY[k] ? markYCol : markCol).map((v, q) => v * (0.88 + 0.12 * a[q] / 74));
        const cv = m === MAT.ASPHALT ? markCov[k] : Math.max(0.5, markCov[k] || 1);
        c = a.map((v, q) => v + (pc[q] - v) * cv * 0.92);
      } else if (NATURAL.has(m)) {
        const pal = tintOf(m).mean, w8 = NAT_PHOTO[m];
        let pc = [blurP[0][k], blurP[1][k], blurP[2][k]];
        {
          const wc = [blurW[0][k], blurW[1][k], blurW[2][k]], ws = wc[0] + wc[1] + wc[2] + 24;
          const dev = (Math.abs(pc[0] - wc[0]) + Math.abs(pc[1] - wc[1]) + Math.abs(pc[2] - wc[2])) / ws;
          const t = Math.max(0, Math.min(1, (dev - 0.05) / 0.15)) * (m === MAT.ROCK || m === MAT.SCREE ? 0.6 : 1);
          if (t > 0) pc = pc.map((v, q) => v + (wc[q] - v) * t);
        }
        const pl = (pc[0] + pc[1] + pc[2]) / 3, ql = (pal[0] + pal[1] + pal[2]) / 3;
        // the photo's brightness only half (its own sun and shadows), its hue fully
        const tl = ql * 0.5 + Math.max(pl, ql * 0.45) * 0.5;
        pc = pc.map((v) => (v / Math.max(8, pl)) * tl);
        // (in the photo's own deep shadows its hue is the sky's blue, not the ground's: a lawn in a tall building's
        // shadow came out navy -- the Lincoln Memorial's terrace foot; there the palette's hue takes over)
        const dk = Math.max(0, Math.min(1, (ql * 0.62 - pl) / (ql * 0.3)));
        if (dk > 0) pc = pc.map((v, q) => v * (1 - dk) + (pal[q] / Math.max(8, ql)) * tl * dk);
        c = pal.map((v, q) => v * (1 - w8) + pc[q] * w8);
      } else {
        const tex = tintOf(m);
        c = tex.mean.slice(); // flat albedo: the structure comes from the pattern (sampleTex)
        // (the tint varies slowly: computed every 4th texel of a row per material)
        let tg;
        if (m === lastTgM && i - lastTgI < 4) tg = lastTg; else { tg = target(m, i, j); lastTg = tg; lastTgM = m; lastTgI = i; }
        if (tg) {
          const s = TINT[m] ?? 0.5;
          c = c.map((v, q) => v * (1 + s * (Math.max(0.55, Math.min(1.7, tg[q] / Math.max(1, tex.mean[q]))) - 1)));
        }
      }
    }
    // light
    const sdw = shadow[k];
    let ao = 1;
    const d = dB[k];
    if (d < 2.5) ao *= 1 - 0.32 * Math.exp(-d / 0.55);
    if (m === MAT.ASPHALT) {
      // gutter: darker right at the kerb
      const kk = (q) => q >= 0 && q < N && mat[q] === MAT.KERB;
      if (kk(k - 1) || kk(k + 1) || kk(k - nx) || kk(k + nx)) ao *= 0.78;
    }
    if (m === MAT.PHOTO) { const f = 1 - sdw * 0.25; c = c.map((v) => v * f * ao); }
    else c = c.map((v, q) => v * (gs[q] + (gsh[q] - gs[q]) * sdw) * ao);
    rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2];
  }

  const stats = {}; for (const [m, n] of counts) if (n) stats[Object.keys(MAT).find((q) => MAT[q] === m)] = +(n / N).toFixed(3);
  log(`ground: ${nx} x ${nz} texels of ${res.toFixed(3)} m, materials ${JSON.stringify(stats)}, ${trees.length} trees found in the photo, ${junctions.length} junctions, ${crossings} crossings (${Date.now() - t0} ms)`);

  const sample = (xm, zm) => {
    const u = Math.max(0, Math.min(nx - 1.001, ix(xm))), v = Math.max(0, Math.min(nz - 1.001, iz(zm)));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    const a = (j * nx + i) * 3, b = a + 3, c = a + nx * 3, d = c + 3;
    return [0, 1, 2].map((q) => (rgb[a + q] * (1 - fx) + rgb[b + q] * fx) * (1 - fz) + (rgb[c + q] * (1 - fx) + rgb[d + q] * fx) * fz);
  };
  // the ground texture at any texel size: the lit, tinted base (bilinear) times the material's pattern
  // laid in the texel's frame (pattern.js), sampled for a texel of texelM metres
  const asphMean = tintOf(MAT.ASPHALT).mean;
  const bil = (A, xm, zm) => {
    const u = Math.max(0, Math.min(nx - 1.001, ix(xm))), v = Math.max(0, Math.min(nz - 1.001, iz(zm)));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, a = j * nx + i;
    return (A[a] * (1 - fx) + A[a + 1] * fx) * (1 - fz) + (A[a + nx] * (1 - fx) + A[a + nx + 1] * fx) * fz;
  };
  const patOf = []; for (const [m, n] of Object.entries(MAT_PAT)) patOf[+m] = PT.forMat(n);
  // the macro variation on a 1 m raster (bilinear): two octaves of value noise, precomputed
  const MR = 1, mnx = Math.ceil(w / MR) + 2, mnz = Math.ceil(h / MR) + 2, macro = new Float32Array(mnx * mnz);
  for (let j = 0; j < mnz; j++) for (let i = 0; i < mnx; i++) { const xm = X0 + i * MR, zm = Z0 + j * MR; macro[j * mnx + i] = vnoise2(xm / 9, zm / 9) * 0.65 + vnoise2(xm / 31 + 17, zm / 31 - 5) * 0.35; }
  const macroAt = (xm, zm) => {
    const u = Math.max(0, Math.min(mnx - 1.001, (xm - X0) / MR)), v = Math.max(0, Math.min(mnz - 1.001, (zm - Z0) / MR));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, q = j * mnx + i;
    return (macro[q] * (1 - fx) + macro[q + 1] * fx) * (1 - fz) + (macro[q + mnx] * (1 - fx) + macro[q + mnx + 1] * fx) * fz;
  };
  const pr = [1, 1, 1];
  const sampleTex = (xm, zm, texelM) => {
    const c = sample(xm, zm);
    const i = Math.round(ix(xm)), j = Math.round(iz(zm));
    if (i < 0 || j < 0 || i >= nx || j >= nz) return c;
    const k = j * nx + i, m = mat[k], p = patOf[m];
    if (!p) return c;
    const f = frames[frame[k]], dx = xm - f[0], dz = zm - f[1];
    const u = dx * f[2] + dz * f[3], v = -dx * f[3] + dz * f[2];
    // coarse texels lose the joints: a little more contrast keeps the paving readable from afar
    // (paving keeps its joints by more contrast; natural ground has none: there a coarse texel fades the pattern -- its tile repeat showed as a
    // lattice over whole hillsides and beaches from the overview cameras, Rio)
    const gain = (PAT_GAIN[m] ?? 1) * (texelM <= 0.1 ? 1 : NATURAL.has(m) || MACRO[m] ? Math.max(0.45, 1 - (texelM - 0.1) * 1.6) : 1 + Math.min(0.8, (texelM - 0.1) * 5));
    samplePattern(p, u, v, texelM, pr, gain);
    // paint edges: the raster's coverage is soft (one raster texel); finer texels sharpen it
    if (texelM < res * 0.8 && (markCov[k] > 0 || markCov[Math.min(N - 1, k + 1)] > 0 || markCov[Math.max(0, k - 1)] > 0 || markCov[Math.min(N - 1, k + nx)] > 0 || markCov[Math.max(0, k - nx)] > 0)) {
      const cov = bil(markCov, xm, zm), sh = cov <= 0.2 ? 0 : cov >= 0.8 ? 1 : (cov - 0.2) / 0.6;
      const sd = shadow[k], d = (sh * sh * (3 - 2 * sh) - cov) * 0.92;
      const mc = markY[k] || markY[Math.min(N - 1, k + 1)] || markY[Math.max(0, k - 1)] ? markYCol : markCol;
      for (let q = 0; q < 3; q++) c[q] += (mc[q] - asphMean[q]) * (gs[q] + (gsh[q] - gs[q]) * sd) * d;
      return [c[0] * (1 + (pr[0] - 1) * 0.5), c[1] * (1 + (pr[1] - 1) * 0.5), c[2] * (1 + (pr[2] - 1) * 0.5)];
    }
    if (MACRO[m]) {
      // large-scale variation in world space: the pattern's period never shows as a repeat
      const a = MACRO[m], mv = 1 + a * macroAt(xm, zm);
      pr[0] *= mv; pr[1] *= mv; pr[2] *= mv;
      if (m === MAT.ROCK || m === MAT.SCREE) {
        // strata: bands by height (horizontal lines on cliffs), slightly warmer / paler layers
        const hy = heightAt(xm, zm) + macroAt(xm * 1.5, zm * 1.5) * 1.2;
        const band = Math.sin(hy * 2.3) * 0.5 + Math.sin(hy * 0.71 + 1.3) * 0.5;
        pr[0] *= 1 + band * 0.09; pr[1] *= 1 + band * 0.07; pr[2] *= 1 + band * 0.04;
      }
    }
    return [c[0] * pr[0], c[1] * pr[1], c[2] * pr[2]];
  };
  const materialAt = (xm, zm) => { const i = Math.round(ix(xm)), j = Math.round(iz(zm)); return i < 0 || j < 0 || i >= nx || j >= nz ? MAT.PHOTO : mat[j * nx + i]; };
  const familyAt = (xm, zm) => MAT_FAMILY[materialAt(xm, zm)];
  let bhA = 0, bhS = 0;
  for (const b of blds) { const a = Math.abs(polyArea(b.outline)); bhA += a; bhS += a * (b.height || 0); }
  const meanBuildingH = bhA > 0 ? bhS / bhA : 0;
  // a material's texels lit by the sun (bridge decks and other surfaces off the ground raster): w x h over meters
  const materialTexels = (m, tw, th, meters) => {
    const tex = tintOf(m), p = patOf[m], out = new Float32Array(tw * th * 3);
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) {
      if (p) samplePattern(p, ((i + 0.5) / tw) * meters, ((j + 0.5) / th) * meters, meters / tw, pr, 1); else pr[0] = pr[1] = pr[2] = 1;
      for (let q = 0; q < 3; q++) out[(j * tw + i) * 3 + q] = Math.min(255, tex.mean[q] * pr[q] * gs[q]);
    }
    return out;
  };
  return { materialTexels, forest, meanBuildingH, res, nx, nz, X0, Z0, rgb, mat, sample, sampleTex, patternStyle: PT.style, materialAt, familyAt, trees: treeList, photoTrees: trees.length, region, light, stats, roads: roadInfo, junctions: junctions.map((n) => ({ x: n.x, z: n.z, r: n.R, roads: [...n.roads] })) };
}

// macro variation strength per material (world-space noise over the repeating pattern)
const MACRO = { [MAT.GRASS]: 0.12, [MAT.LAWN]: 0.06, [MAT.ROCK]: 0.16, [MAT.SCREE]: 0.12, [MAT.SNOW]: 0.05, [MAT.FIELD]: 0.1, [MAT.SCRUB]: 0.14,
  [MAT.DRYGRASS]: 0.14, [MAT.WETLAND]: 0.12, [MAT.FOREST]: 0.14, [MAT.SAND]: 0.08, [MAT.BEACH]: 0.06, [MAT.DIRT]: 0.12, [MAT.SOIL]: 0.1, [MAT.GRAVEL]: 0.08,
  [MAT.SIDEWALK]: 0.04, [MAT.PLAZA]: 0.05, [MAT.COBBLE]: 0.05, [MAT.ASPHALT]: 0.04, [MAT.PHOTO]: 0.03 };
// smooth value noise in -1..1 (world units of 1)
function vnoise2(x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const h = (a, b) => { let q = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263); q = Math.imul(q ^ (q >>> 13), 1274126177); return (((q ^ (q >>> 16)) >>> 0) / 4294967296) * 2 - 1; };
  return (h(i, j) * (1 - su) + h(i + 1, j) * su) * (1 - sv) + (h(i, j + 1) * (1 - su) + h(i + 1, j + 1) * su) * sv;
}

// ---- raster utilities --------------------------------------------------------------------------

// separable box blur, radius r texels, `passes` times (3 passes ~ gaussian)
export function boxBlur(src, nx, nz, r, passes = 1) {
  let a = Float32Array.from(src), b = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < nz; j++) {
      let acc = 0;
      const row = j * nx;
      for (let i = -r; i <= r; i++) acc += a[row + Math.max(0, Math.min(nx - 1, i))];
      for (let i = 0; i < nx; i++) {
        b[row + i] = acc / (2 * r + 1);
        acc += a[row + Math.min(nx - 1, i + r + 1)] - a[row + Math.max(0, i - r)];
      }
    }
    for (let i = 0; i < nx; i++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += b[Math.max(0, Math.min(nz - 1, j)) * nx + i];
      for (let j = 0; j < nz; j++) {
        a[j * nx + i] = acc / (2 * r + 1);
        acc += b[Math.min(nz - 1, j + r + 1) * nx + i] - b[Math.max(0, j - r) * nx + i];
      }
    }
  }
  return a;
}

// distance (m) from every texel to the nearest texel where mask != 0 (0 inside), chamfer 3-4,
// capped at `cap` metres
export function distanceField(mask, nx, nz, res, cap = 10) {
  const INF = 1e9, d = new Float32Array(nx * nz);
  for (let k = 0; k < d.length; k++) d[k] = mask[k] ? 0 : INF;
  const a = res, b = res * Math.SQRT2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    let v = d[k];
    if (v === 0) continue;
    if (i > 0) v = Math.min(v, d[k - 1] + a);
    if (j > 0) { v = Math.min(v, d[k - nx] + a); if (i > 0) v = Math.min(v, d[k - nx - 1] + b); if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + b); }
    d[k] = v;
  }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i;
    let v = d[k];
    if (v === 0) continue;
    if (i < nx - 1) v = Math.min(v, d[k + 1] + a);
    if (j < nz - 1) { v = Math.min(v, d[k + nx] + a); if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + b); if (i > 0) v = Math.min(v, d[k + nx - 1] + b); }
    d[k] = Math.min(v, cap);
  }
  return d;
}

// Town ground classified per texel from the photo (pcls[k] = 1) -> coherent regions. Connected regions of one
// material smaller than its minimum area (m2) take the material that borders them most (among the town classes;
// else plaza); two rounds (a merged island can make its neighbour big enough), then a 5x5 mode filter on the
// town texels softens the ragged photo edges.
const TOWN_MIN_M2 = { [MAT.ASPHALT]: 45, [MAT.DIRT]: 30, [MAT.SOIL]: 30, [MAT.SAND]: 20, [MAT.LAWN]: 8, [MAT.PLAZA]: 10 };
function cleanTownIslands(mat, pcls, nx, nz, res, sel) {
  const N = nx * nz, a2 = res * res;
  const lab = new Int32Array(N), stack = new Int32Array(N);
  const cnt = new Uint32Array(32);
  for (let round = 0; round < 2; round++) {
    lab.fill(0);
    let next = 0;
    for (let s0 = 0; s0 < N; s0++) {
      if (pcls[s0] !== sel || lab[s0]) continue;
      const m = mat[s0], id = ++next;
      let sp = 0, n = 0, first = 0;
      stack[sp++] = s0; lab[s0] = id;
      cnt.fill(0);
      // (the visited texels are kept in `stack` itself: [0, n) region, read back below)
      while (first < sp) {
        const k = stack[first++]; n++;
        const i = k % nx, j = (k - i) / nx;
        for (let q = 0; q < 4; q++) {
          const ii = q === 0 ? i - 1 : q === 1 ? i + 1 : i, jj = q === 2 ? j - 1 : q === 3 ? j + 1 : j;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const kk = jj * nx + ii;
          if (pcls[kk] === sel && mat[kk] === m) { if (!lab[kk]) { lab[kk] = id; stack[sp++] = kk; } }
          else if (pcls[kk] === sel || sel === 1 && (mat[kk] === MAT.SIDEWALK || mat[kk] === MAT.PLAZA)) cnt[pcls[kk] === sel ? mat[kk] : MAT.PLAZA]++;
          else if (sel === 2 && mat[kk] !== MAT.ROOF && mat[kk] !== MAT.WATER) cnt[mat[kk]]++;
        }
      }
      if (n * a2 >= (sel === 1 ? TOWN_MIN_M2[m] ?? 10 : 5)) continue;
      let best = sel === 1 ? MAT.PLAZA : m, bc = 0;
      for (let v = 0; v < 32; v++) if (v !== m && cnt[v] > bc) { bc = cnt[v]; best = v; }
      for (let q = 0; q < sp; q++) mat[stack[q]] = best;
    }
  }
  // 5x5 mode filter on the town texels (only town classes vote)
  const out = mat.slice();
  for (let j = 2; j < nz - 2; j++) for (let i = 2; i < nx - 2; i++) {
    const k = j * nx + i;
    if (pcls[k] !== sel) continue;
    cnt.fill(0);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const kk = k + dj * nx + di; if (pcls[kk] === sel) cnt[mat[kk]]++; }
    let best = mat[k], bc = 0;
    for (let v = 0; v < 32; v++) if (cnt[v] > bc) { bc = cnt[v]; best = v; }
    if (bc >= 13) out[k] = best;
  }
  mat.set(out);
}

// majority filter for small label rasters (labels 0..max), 3x3
function majority(lab, nx, nz, max) {
  const out = lab.slice();
  const cnt = new Uint8Array(max + 1);
  for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
    cnt.fill(0);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) cnt[lab[(j + dj) * nx + i + di]]++;
    let best = lab[j * nx + i], bc = 0;
    for (let v = 0; v <= max; v++) if (cnt[v] > bc) { bc = cnt[v]; best = v; }
    if (bc >= 5) out[j * nx + i] = best;
  }
  lab.set(out);
}

// One ground tile's texels from the composed ground: texel (i, j) at metres (x0 + i*dx, z0 + j*dz)
// (texel centres on the tile's corners, as the tiles share their border texels), 2x2 supersampled.
// -> { texels: Float32Array(w*h*3), fam: Uint8Array(w*h) (detail family per texel) }
export function groundTileTexels(G, w, h, x0, z0, dx, dz, { ss = 2 } = {}) {
  const texels = new Float32Array(w * h * 3), fam = new Uint8Array(w * h);
  const ox = dx * 0.25, oz = dz * 0.25;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = x0 + i * dx, z = z0 + j * dz;
    const tm = Math.max(Math.abs(dx), Math.abs(dz)) * (ss === 1 ? 2 : 1); // (one sample per texel: the pattern level of a texel, two: of half one)
    const S = G.sampleTex ? (px, pz) => G.sampleTex(px, pz, tm) : G.sample;
    const o = (j * w + i) * 3;
    if (ss === 1) { const a = S(x, z); texels[o] = a[0]; texels[o + 1] = a[1]; texels[o + 2] = a[2]; } else {
      const a = S(x - ox, z - oz), b = S(x + ox, z - oz), c = S(x - ox, z + oz), d = S(x + ox, z + oz);
      for (let q = 0; q < 3; q++) texels[o + q] = (a[q] + b[q] + c[q] + d[q]) / 4;
    }
    fam[j * w + i] = G.familyAt(x, z);
  }
  return { texels, fam };
}

// bilinear heights of the scene grid (metres) at (xm, zm), local frame
export function makeHeightSampler(scene) {
  const { gw, gh, heights } = scene.ground, { w, h } = scene.sizeMeters;
  return (xm, zm) => {
    const u = Math.max(0, Math.min(gw - 1e-6, ((xm + w / 2) / w) * gw)), v = Math.max(0, Math.min(gh - 1e-6, ((zm + h / 2) / h) * gh));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, a = j * (gw + 1) + i;
    return (heights[a] * (1 - fx) + heights[a + 1] * fx) * (1 - fz) + (heights[a + gw + 1] * (1 - fx) + heights[a + gw + 2] * fx) * fz;
  };
}
function polyArea(r) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
