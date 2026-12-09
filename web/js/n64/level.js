// SCENE -> level model: textured ground tiles, buildings, trees, water, objects, collision, chunks.
// The model is encoded into the blob by blob.js.
import { prepScene } from './prep.js';
import { makeTiles, meshTerrain, sm64Normal, facing } from './terrain.js';
import { prepareBuildings, buildBuildings, roofSpot, SUN } from './buildings.js';
import { wrapLibrary } from './texlib.js'; // [buildings hook]
import { triangulate, clipRect, pointInPolygon, signedArea, bounds } from './geom.js';
import { makeSampler, groundTile, gradeFn, facadeTexture, treeTexture, packTexels } from './texture.js';
import { composeGround, groundTileTexels, regionOf, MAT as MATS } from './ground.js';
import { DETAIL_BASE, detailPalette, detailTexture, detailShift, detailOrigin } from './detail.js';
import { quantize, u16be } from './texture.js';
import { makeLight } from './light.js';
import { makeSky } from './sky.js';
import { makeVegetation } from './vegetation.js';
import { waterTexture, waterColor, buildWater, bedShade } from './water.js';
import { placeProps, buildProp } from './props.js';
import { placeStreet, buildStreet } from './street.js';
import { buildLife, checkLife } from './life.js';
import { planPropKit, buildPropKit, lintPropKit, propKitTextures, kerbPaintOf } from './propkit.js';
import { makeCarModels } from './cars.js';
import { placePlanes } from './planes.js';
import { withIsland } from './island.js';
import { buildForest } from './forest.js';
import { pickSpawn, corridorDistance } from './spawnview.js';
import { buildHedges } from './hedges.js';
import { buildWallPlants } from './wallplants.js';
import { placeDressing, buildDressing, dressingTextures } from './dressing.js';
import { balancedSampler } from './photofix.js';
import { buildQuays } from './quays.js';
import { buildBoats } from './boats.js';
import { LAYER } from './gbi.js';
import { planSigns, planAddresses, signHooks, streetSigns, lintSigns } from './signs.js';
import { emitLandmark } from './lmplace.js';
import { planViews, LM_VIEW_MIN_COVER } from './lmcams.js';

const groundCache = new WeakMap();

export const OBJ = { CAR: 1, COIN: 2, RED_COIN: 3, STAR: 4, BLUE_COIN: 5, ONE_UP: 6, RED_COIN_STAR: 7, TEMPLE_DOOR: 8 };

// detail settings. Two knobs: terrain (ground tolerance) and buildings (footprint simplification,
// smallest kept, how many); 0 = best. generateRom steps the bigger contributor up until the limits fit.
export function detailFor(level, base = {}) {
  const lv = typeof level === 'number' ? { terrain: level, buildings: level } : level;
  const kt = Math.pow(1.45, lv.terrain), kb = Math.pow(1.45, lv.buildings);
  return {
    ...base, // (other detail.* knobs pass through: buildingFarLod, signLod, ... -- tools/generate.mjs --detail-json)
    level: lv,
    terrainTol: (base.terrainTol ?? 14) * kt,
    terrainTris: Math.round((base.terrainTris ?? 12000) / kt),
    buildingSimplifyM: (base.buildingSimplifyM ?? 0.8) * Math.min(5, kb), // [buildings hook] 0.8 m: walls / roofs / trims per edge
    minBuildingM2: (base.minBuildingM2 ?? 10) * Math.min(8, kb),
    maxBuildings: Math.round((base.maxBuildings ?? 2500) / Math.min(6, kb)),
    maxTrees: Math.round((base.maxTrees ?? 400) / Math.min(4, kb)),
    maxTreeTris: Math.round((base.maxTreeTris ?? 40000) / Math.min(4, kb)),
    tileFmt: base.tileFmt ?? 'ci8s', groundHi: base.groundHi ?? 'lod', hiLod: base.hiLod, hiFmt: base.hiFmt, hiBytes: base.hiBytes, hiTexelM: base.hiTexelM, viewDistance: base.viewDistance, fogStart: base.fogStart,
    treeLod: base.treeLod, propLod: base.propLod, noLamps: base.noLamps, streetSkip: base.streetSkip, noStreet: base.noStreet, noQuays: base.noQuays, waterGrid: base.waterGrid, smallBuildingLod: base.smallBuildingLod, grade: base.grade,
    buildingDetailLod: base.buildingDetailLod, // [buildings hook] trims drawn within x256 units
    sky: base.sky ?? null, light: base.light ?? null, photoGround: base.photoGround, photoFloor: base.photoFloor, noProps: base.noProps, noSky: base.noSky,
  };
}

// tile texel sizes per format (both are 2048 texels: the most TMEM holds with a palette loaded)
// ci8s: 48x32 CI8 tiles sharing one palette per chunk (the other half of the lower TMEM holds the detail
// texture, see detail.js); the palette's cost is spread over the chunk's tiles
export const TILE_FMT = { ci8: { w: 64, h: 32, bytes: 64 * 32 + 512 }, rgba16: { w: 32, h: 32, bytes: 32 * 32 * 2 }, ci8s: { w: 48, h: 32, bytes: 48 * 32 + 40 } };

export function compileLevel(scene, { detail = detailFor(0), texBudget = 2.5e6, chunkSize = 2400, log = () => {}, progress = () => {}, coins = true, cars = true, objects: wantObjects = true, objectTypes = null, library = null, signs = null, propkit = null, landmarks = null } = {}) {
  // open sea only: a sandbank island to stand on (island.js)
  scene = withIsland(scene, regionOf(scene).climate);
  const P = prepScene(scene, { log });
  if (detail.photoGround && detail.tileFmt === 'ci8s') detail = { ...detail, tileFmt: 'ci8' };
  const lib = wrapLibrary(library); // the facade / roof textures (texlib.js over library.js) [buildings hook]
  // the light and the semantic ground (ground.js) first: the terrain uses the ground's materials (quays)
  const light = makeLight(scene, { preset: detail.light || undefined, climate: detail.climateLight === false ? null : regionOf(scene).climate });
  // (composed once per scene: buildBlob's retries with less detail reuse it)
  let G = null;
  if (!detail.photoGround) {
    G = groundCache.get(scene);
    if (!G) {
      const photoM = scene.sizeMeters.w / scene.ground.image.width;
      // (a big continuous-world core -- Washington's 4.3 x 2.3 km -- at 0.2 m would be 250 M samples a channel: the
      // composition's grid is held to ~40 M samples; the ROM's ground texels end up coarser than that anyway)
      const capRes = Math.sqrt((scene.sizeMeters.w * scene.sizeMeters.h) / 40e6);
      const res = Math.max(Math.max(0.12, Math.min(0.2, photoM)), capRes);
      G = composeGround(scene, { light, res, texel: Math.max(0.25, res),  log, lib: library, maxTrees: detail.maxGroundTrees ?? 320, extraWater: P.channels || [], streams: P.streamsM || [] });
      groundCache.set(scene, G);
    }
  }
  // quays: town ground right by the water is lifted to the street level behind it (no paved slopes
  // into canals; quays.js puts a wall at the edge)
  if (G && P.lakes.length && !detail.noQuays) liftQuays(P, G, log);
  progress('buildings', 0);
  const blds = prepareBuildings(scene, P, { simplifyM: detail.buildingSimplifyM, minAreaM2: detail.minBuildingM2, maxCount: detail.maxBuildings, lib });
  // a raster of what the buildings cover (the ground there is hidden)
  const OCC = 48, ocx = Math.ceil(P.W / OCC) + 2, ocz = Math.ceil(P.H / OCC) + 2;
  const occ = new Uint8Array(ocx * ocz);
  for (const b of blds) {
    for (let j = Math.max(0, Math.floor((b.z0 + P.H / 2) / OCC)); j <= Math.min(ocz - 1, Math.ceil((b.z1 + P.H / 2) / OCC)); j++) {
      for (let i = Math.max(0, Math.floor((b.x0 + P.W / 2) / OCC)); i <= Math.min(ocx - 1, Math.ceil((b.x1 + P.W / 2) / OCC)); i++) {
        // the whole raster cell inside the footprint (its four corners)
        const x = i * OCC - P.W / 2, z = j * OCC - P.H / 2;
        if ([[0, 0], [OCC, 0], [0, OCC], [OCC, OCC]].every(([dx, dz]) => pointInPolygon(x + dx, z + dz, b.outer, b.holes))) occ[j * ocx + i] = 1;
      }
    }
  }
  const hidden = (x, z) => {
    const i = Math.floor((x + P.W / 2) / OCC), j = Math.floor((z + P.H / 2) / OCC);
    return i >= 0 && j >= 0 && i < ocx && j < ocz && occ[j * ocx + i] === 1;
  };

  const fmt = TILE_FMT[detail.tileFmt] || TILE_FMT.ci8;
  // ground tile grid: texel spacing from the texture budget, never finer than the photo
  const photoTexel = Math.max(P.W / P.img.width, P.H / P.img.height);
  const maxTiles = Math.max(16, Math.floor(texBudget / fmt.bytes));
  // (only tiles that are not wholly under buildings get a texture: the budget counts those, so a dense city's
  // ground is sharper for the same bytes -- Manhattan hides ~40 % of its tiles)
  const occSum = new Int32Array((ocx + 1) * (ocz + 1)); // (summed-area table of the hidden raster)
  for (let j = 0; j < ocz; j++) for (let i = 0, row = 0; i < ocx; i++) { row += occ[j * ocx + i]; occSum[(j + 1) * (ocx + 1) + i + 1] = occSum[j * (ocx + 1) + i + 1] + row; }
  const visibleTiles = (nx, nz) => {
    let n = 0;
    const cell = (v, S) => Math.floor((v + S / 2) / OCC);
    for (let j = 0; j < nz; j++) {
      const z0 = -P.H / 2 + (j * P.H) / nz, z1 = -P.H / 2 + ((j + 1) * P.H) / nz;
      const b0 = Math.max(0, cell(z0, P.H)), b1 = Math.min(ocz - 1, cell(z1 - 1e-3, P.H));
      for (let i = 0; i < nx; i++) {
        const x0 = -P.W / 2 + (i * P.W) / nx, x1 = -P.W / 2 + ((i + 1) * P.W) / nx;
        const a0 = Math.max(0, cell(x0, P.W)), a1 = Math.min(ocx - 1, cell(x1 - 1e-3, P.W));
        const all = (a1 - a0 + 1) * (b1 - b0 + 1);
        const hid = occSum[(b1 + 1) * (ocx + 1) + a1 + 1] - occSum[b0 * (ocx + 1) + a1 + 1] - occSum[(b1 + 1) * (ocx + 1) + a0] + occSum[b0 * (ocx + 1) + a0];
        if (hid < all) n++;
      }
    }
    return n;
  };
  const openShare = Math.max(0.2, 1 - occSum[ocz * (ocx + 1) + ocx] / (ocx * ocz));
  let tex = Math.max(photoTexel * (detail.photoFloor ?? 0.85), Math.sqrt((P.W * P.H * openShare) / (maxTiles * (fmt.w - 1) * (fmt.h - 1))));
  let nx, nz, shown;
  for (;;) {
    nx = Math.max(1, Math.ceil(P.W / ((fmt.w - 1) * tex)));
    nz = Math.max(1, Math.ceil(P.H / ((fmt.h - 1) * tex)));
    shown = visibleTiles(nx, nz);
    if (shown <= maxTiles) break;
    tex *= 1.03;
  }
  // the collision mesh lives on coarser tiles (K x K display tiles each): finer textures must not split
  // the collision (the surface pool); the display tiles get the same triangles clipped to them
  const K = Math.max(1, Math.round((detail.meshTileUnits ?? 1600) / Math.max(P.W / nx, P.H / nz)));
  nx = Math.ceil(nx / K) * K; nz = Math.ceil(nz / K) * K;
  const tiling = makeTiles(P.W, P.H, nx, nz);
  const meshTiles = makeTiles(P.W, P.H, nx / K, nz / K);
  log(`ground: ${nx} x ${nz} tiles of ${fmt.w}x${fmt.h} ${detail.tileFmt} (${shown} not under buildings), ${tex.toFixed(1)} units (${(tex * P.mpu).toFixed(2)} m) per texel`);

  progress('terrain', 0);
  // never finer than the elevation grid; tolerance raised until the ground fits its triangle budget
  const gridUnits = Math.min(P.w / scene.ground.gw, P.h / scene.ground.gh) * P.U;
  const minCell = Math.max(40, gridUnits * 0.7);
  let tol = detail.terrainTol, terrainStats;
  for (let k = 0; k < 12; k++) {
    for (const t of meshTiles.tiles) t.tris = [];
    terrainStats = meshTerrain(meshTiles, P.height, { tol, minCell, sampleStep: Math.max(32, gridUnits / 2), hidden });
    if (terrainStats.tris <= (detail.terrainTris || 14000)) break;
    tol *= 1.35;
  }
  log(`terrain: ${terrainStats.tris} triangles (${terrainStats.leaves} cells, tolerance ${tol.toFixed(1)} units, min cell ${Math.round(minCell)}, ${K}x${K} display tiles per mesh tile)`);
  // display tiles: the mesh tile's triangles clipped to them (same planes)
  for (const t of tiling.tiles) {
    const M = meshTiles.at(Math.floor(t.i / K), Math.floor(t.j / K));
    if (K === 1) { t.tris = M.tris; continue; }
    t.tris = [];
    for (const tri of M.tris) {
      if (Math.max(tri[0][0], tri[1][0], tri[2][0]) <= t.x0 || Math.min(tri[0][0], tri[1][0], tri[2][0]) >= t.x1) continue;
      if (Math.max(tri[0][2], tri[1][2], tri[2][2]) <= t.z0 || Math.min(tri[0][2], tri[1][2], tri[2][2]) >= t.z1) continue;
      const piece = clipRect(tri.map(([x, y, z]) => [x, z, y]), t.x0, t.z0, t.x1, t.z1);
      if (piece.length < 3) continue;
      const vs = piece.map(([x, z, y]) => [Math.round(x), Math.round(y), Math.round(z)]);
      for (let m = 1; m + 1 < vs.length; m++) {
        const a = vs[0], b = vs[m], c = vs[m + 1];
        if ((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]) === 0) continue; // degenerate after rounding
        t.tris.push([a, b, c]);
      }
    }
  }

  // ---- model containers
  const textures = new Map();   // label -> texture
  const materials = new Map();  // key -> material
  const chunks = new Map();     // name -> { layer, lodFar, groups: Map(matKey -> tris), bounds }
  const collision = [];         // { tri, type }
  const mat = (key, m) => { if (!materials.has(key)) materials.set(key, { key, ...m }); return key; };
  const chunkSizeTiles = [Math.max(1, Math.round(chunkSize / (P.W / nx))), Math.max(1, Math.round(chunkSize / (P.H / nz)))];
  const chunkOf = (x, z) => {
    const i = Math.max(0, Math.min(nx - 1, tileIndex(tiling.xs, x))), j = Math.max(0, Math.min(nz - 1, tileIndex(tiling.zs, z)));
    return `${Math.floor(i / chunkSizeTiles[0])}_${Math.floor(j / chunkSizeTiles[1])}`;
  };
  const addTri = (chunkName, layer, lodFar, matKey, tri) => {
    const name = `${chunkName}`;
    // (a safety net for texture coordinates past s10.5's +-1024 texels -- long kerbs and the like accumulate them
    // along their length: the triangle is shifted by whole 512-texel periods, seamless for every wrapped or mirrored
    // power-of-two texture; it only touches triangles that were out of range anyway)
    if (tri.some((v) => v.s > 1000 || v.s < -1000 || v.t > 1000 || v.t < -1000)) {
      const sh = (k) => Math.floor(Math.min(...tri.map((v) => v[k])) / 512) * 512;
      const ds = sh('s'), dt = sh('t');
      tri = tri.map((v) => ({ ...v, s: v.s - ds, t: v.t - dt }));
    }
    if (!chunks.has(name)) chunks.set(name, { name, layer, lodFar, groups: new Map() });
    const c = chunks.get(name);
    if (!c.groups.has(matKey)) c.groups.set(matKey, []);
    c.groups.get(matKey).push(tri);
  };

  // ---- ground textures: the semantic ground (ground.js), lit by the shared light (light.js)
  progress('textures', 0);
  const texM = tex * P.mpu;
  const sampler = G ? null : makeSampler(P.img);
  const grade = gradeFn(detail.grade || {});
  // shared palettes: all tiles of a ground chunk are quantised together (240 colours + the 16 detail greys)
  const tileInfo = new Map(); // tile -> { label, pal, family }
  const details = new Map();  // family -> label
  if (G && detail.tileFmt === 'ci8s') {
    const groups = new Map();
    for (const t of tiling.tiles) {
      const g = chunkOf((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(t);
    }
    const dpal = detailPalette();
    let gi = 0;
    for (const [g, ts] of groups) {
      if (gi++ % 8 === 0) progress('textures', gi / groups.size);
      const n = fmt.w * fmt.h;
      const tx = ts.map((t) => groundTileTexels(G, fmt.w, fmt.h, t.x0 * P.mpu, t.z0 * P.mpu, (t.x1 - t.x0) * P.mpu / (fmt.w - 1), (t.z1 - t.z0) * P.mpu / (fmt.h - 1)));
      // each tile's detail family: the most common one among its texels; texels of that family get alpha
      const fams = tx.map(({ fam }) => {
        const c = new Uint32Array(8);
        for (const f of fam) c[f]++;
        let best = 0; for (let f = 1; f < 8; f++) if (c[f] > c[best] || best === 0 && c[f] > 0) best = f;
        return c[best] >= n * 0.08 ? best : 0;
      });
      // split the texels into "with detail" and "without", quantise both parts of the palette
      const on = [], off = [];
      tx.forEach(({ texels, fam }, k) => { for (let i = 0; i < n; i++) (fams[k] && fam[i] === fams[k] ? on : off).push(texels[i * 3], texels[i * 3 + 1], texels[i * 3 + 2]); });
      const nOn = on.length / 3, nOff = off.length / 3;
      const cOn = nOn ? Math.max(8, Math.min(DETAIL_BASE - (nOff ? 8 : 0), Math.round((DETAIL_BASE * nOn) / (nOn + nOff)))) : 0;
      const cOff = DETAIL_BASE - cOn;
      const qOn = nOn ? quantize(Float32Array.from(on), nOn, cOn) : null, qOff = nOff ? quantize(Float32Array.from(off), nOff, cOff) : null;
      const pal = new Uint16Array(256);
      if (qOn) for (let k = 0; k < cOn; k++) pal[k] = qOn.palette[k] | 1;
      if (qOff) for (let k = 0; k < cOff; k++) pal[cOn + k] = qOff.palette[k] & 0xFFFE;
      dpal.forEach((v, k) => { pal[DETAIL_BASE + k] = v; });
      const palLabel = `gp_${g}`;
      textures.set(palLabel, { fmt: 'tlut', w: 0, h: 0, bytes: u16be(pal) });
      let iOn = 0, iOff = 0;
      tx.forEach(({ fam }, k) => {
        const t = ts[k], bytes = new Uint8Array(n);
        for (let i = 0; i < n; i++) bytes[i] = fams[k] && fam[i] === fams[k] ? qOn.index[iOn++] : cOn + qOff.index[iOff++];
        const label = `gt_${t.i}_${t.j}`;
        textures.set(label, { fmt: 'ci8', w: fmt.w, h: fmt.h, bytes });
        let dl = null;
        if (fams[k]) {
          if (!details.has(fams[k])) { details.set(fams[k], `gd_${fams[k]}`); textures.set(`gd_${fams[k]}`, detailTexture(fams[k])); }
          dl = details.get(fams[k]);
        }
        tileInfo.set(t, { label, pal: palLabel, family: fams[k], detail: dl });
      });
    }
    log(`ground tiles: ${tiling.tiles.length} x ${fmt.w}x${fmt.h} CI8, ${groups.size} shared palettes, detail textures ${[...details.keys()].join(',')}`);
  }
  const tileTex = (t) => {
    const label = `gt_${t.i}_${t.j}`;
    if (!textures.has(label)) {
      if (G) {
        const mx0 = t.x0 * P.mpu, mz0 = t.z0 * P.mpu;
        const { texels } = groundTileTexels(G, fmt.w, fmt.h, mx0, mz0, (t.x1 - t.x0) * P.mpu / (fmt.w - 1), (t.z1 - t.z0) * P.mpu / (fmt.h - 1));
        textures.set(label, packTexels(texels, fmt.w, fmt.h, detail.tileFmt));
        return label;
      }
      // texel (i, j) centre at the tile's x0 + i * (x1 - x0) / (w - 1)
      const u0 = P.imgX(t.x0), v0 = P.imgZ(t.z0);
      const du = (P.imgX(t.x1) - u0) / (fmt.w - 1), dv = (P.imgZ(t.z1) - v0) / (fmt.h - 1);
      textures.set(label, groundTile(sampler, detail.tileFmt, fmt.w, fmt.h, u0, v0, du, dv, grade));
    }
    return label;
  };
  const tileMat = (t) => {
    const ti = tileInfo.get(t);
    if (!ti) return mat(`tile_${t.i}_${t.j}`, { tex: tileTex(t), layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
    // the detail pattern continues across tile borders: tile 1 starts where the last tile's pattern ended
    const k = ti.family ? detailShift(ti.family, texM) : 0;
    const [sl, tl] = ti.family ? detailOrigin(t.i, t.j, fmt.w, fmt.h, k) : [0, 0];
    return mat(`tile_${t.i}_${t.j}`, { tex: ti.label, pal: ti.pal, detail: ti.detail, detailShift: k, detailSL: sl, detailTL: tl, layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
  };
  const uvIn = (t, x, z) => [((x - t.x0) / (t.x1 - t.x0)) * (fmt.w - 1), ((z - t.z0) / (t.z1 - t.z0)) * (fmt.h - 1)];

  let groundTris = 0;
  // vertex light from the slope around the vertex (shared vertices get the same colour, so they weld)
  const lightCache = new Map();
  const vLight = (x, z) => {
    const k = x * 1048576 + z; // (x * 65536 + z collided past +-32768 units: patches of another place's light, A-004)
    let l = lightCache.get(k);
    if (l === undefined) {
      const d = 60, hx = P.height(x + d, z) - P.height(x - d, z), hz = P.height(x, z + d) - P.height(x, z - d);
      const n = [-hx, 2 * d, -hz], ln = Math.hypot(...n);
      // the texture has flat ground's light baked in: the vertex colour only adds the slope
      l = G ? Math.round(Math.min(255, 255 * slopeLight(light, n.map((v) => v / ln))) / 4) * 4 : Math.round(groundLight(n.map((v) => v / ln)) / 4) * 4;
      lightCache.set(k, l);
    }
    return l;
  };
  // the ground's collision: the mesh tiles' triangles (the display tiles are pieces of them)
  for (const M of meshTiles.tiles) for (const tri of M.tris) collision.push({ tri: tri.map((v) => v.slice()), type: 0, kind: 'ground' });
  // (under water: dimmer and tinted by the depth, water.js)
  const bedTint = bedShade(scene, P, light);
  const gV = (t, x, y, z) => {
    const [s, tt] = uvIn(t, x, z), l = vLight(x, z), b = bedTint(x, z, y);
    return b ? V(x, y, z, s, tt, l * b[0], l * b[1], l * b[2], 255) : V(x, y, z, s, tt, l, l, l, 255);
  };
  tiling.tiles.forEach((t, k) => {
    if (k % 64 === 0) progress('textures', k / tiling.tiles.length);
    const mk = tileMat(t);
    const cname = `g_${chunkOf((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2)}`;
    for (const tri of t.tris) {
      addTri(cname, LAYER.OPAQUE, 0, mk, tri.map(([x, y, z]) => gV(t, x, y, z)));
      groundTris++;
    }
  });

  // ---- the near ground (ground.js / pattern.js): every tile cut into F x F sub-tiles with their own
  // textures (~7 cm texels: the paving pattern baked in, so it shows in every plugin), drawn within
  // hiLod x 256 units; the coarse tiles take over beyond (chunk lodNear). Same surface: the coarse
  // triangles clipped to the sub-tiles. Collision stays the coarse triangles.
  //   detail.groundHi: 'off' | 'lod' (near hi-res + far coarse) | 'only' (hi-res everywhere, for tests)
  const hiMode = G ? (detail.groundHi || 'off') : 'off';
  const hiLod = detail.hiLod ?? 8;
  let hiTiles = 0, hiTris = 0, hiBytes = 0;
  if (hiMode !== 'off') {
    // (CI8 48x32 with its own 256 colours by default: 64x32 CI4 had 16, too few where a sub-tile holds a road, sand
    // and scrub -- neighbouring sub-tiles quantised the same ground differently and met at a visible line, A-004;
    // 'ci4' (dithered) halves the bytes)
    // which tiles get the near texture. Every tile with land in sight: a near tile next to a coarse one showed as a
    // hard line in the ground (twice the texel, the material's pattern on one side only, a road that "ended" there:
    // A-004). Tiles of open water only keep the coarse texture (their bed is seen through the water, dimmed), unless
    // detail.hiWater. Over the budget (huge areas) the tiles most worth it come first: some paving / grass / tracks in
    // them (pure carriageway only with detail.hiAsphalt), as before.
    const WORTH = new Set([...(detail.hiAsphalt ? ['ASPHALT', 'MANHOLE'] : []), 'MARK', 'MARK_Y', 'SIDEWALK', 'PLAZA', 'COBBLE', 'KERB', 'QUAY', 'GRASS', 'LAWN', 'GRAVEL', 'DIRT', 'SAND', 'RAIL', 'SOIL', 'ROCK', 'SCREE', 'SNOW', 'FIELD', 'SCRUB', 'DRYGRASS', 'WETLAND', 'FOREST', 'BEACH', 'TACTILE'].map((k) => MATS[k]));
    const classify = (t) => {
      let n = 0, m = 0, land = 0;
      for (let b = 0; b < 6; b++) for (let a = 0; a < 8; a++) {
        const x = t.x0 + ((a + 0.5) / 8) * (t.x1 - t.x0), z = t.z0 + ((b + 0.5) / 6) * (t.z1 - t.z0);
        if (hidden(x, z)) continue;
        const mm = G.materialAt(x * P.mpu, z * P.mpu);
        n++; if (WORTH.has(mm)) m++; if (mm !== MATS.WATER) land++;
      }
      return { t, n, worth: n > 0 ? m / n : 0, land };
    };
    const cands = tiling.tiles.filter((t) => t.tris.length).map(classify).filter((c) => c.n > 0);
    const oldRule = (c) => c.worth * c.n >= Math.max(1, c.n * (detail.hiWorth ?? 0.12));
    const hiBudget = detail.hiBytes ?? 30e6;
    let picked = detail.hiAll === false ? cands.filter(oldRule) : cands.filter((c) => c.land > 0 || detail.hiWater);
    // (bytes per coarse tile at F x F, palettes included: CI8 48x32 2048 B a sub-tile, CI4 64x32 1056 B)
    const subBytes = (fmt) => (fmt === 'ci8' ? 48 * 32 + 512 : 64 * (detail.hiRows ?? 32) * 0.5 + 32);
    // over the budget in CI8 (a continuous world's capped core, a huge area): every land tile in CI4 rather than
    // some tiles dropped -- a near tile next to a coarse one is the worse line
    const hiFmt = detail.hiFmt || (picked.length * 4 * subBytes('ci8') > hiBudget ? 'ci4' : 'ci8');
    const HW = hiFmt === 'ci8' ? 48 : 64, HH = hiFmt === 'ci8' ? 32 : (detail.hiRows ?? 32); // (64x32 CI4: 1 KB per sub-tile; streams in time at car speed)
    const tileBytes = (F2) => F2 * F2 * subBytes(hiFmt);
    if (picked.length * tileBytes(2) > hiBudget) {
      // (more than the budget holds even at F = 2: the tiles most worth it, the old rule's first)
      picked = picked.sort((a, b) => (oldRule(b) - oldRule(a)) || (b.worth - a.worth)).slice(0, Math.floor(hiBudget / tileBytes(2)));
    }
    const hiList = picked.map((c) => c.t);
    // texel: as fine as asked, within the texture budget (the ROM holds 64 MB)
    // (texel along z = the tile's 31 texel rows / (F * (HH - 1)) coarse texels); at most hiTileBytes of near
    // texture per coarse tile and hiBytes in all: the near pages must stream in time at car speed
    // (tests/n64/emu/stream_stress.sh)
    let F = Math.max(2, Math.round((texM * 31) / ((HH - 1) * (detail.hiTexelM ?? 0.06))));
    while (F > 2 && (hiList.length * tileBytes(F) > hiBudget || tileBytes(F) > (detail.hiTileBytes ?? 6200))) F--;
    const hiSet = new Set(hiList);
    for (const t of tiling.tiles) {
      if (!t.tris.length) continue;
      if (!hiSet.has(t)) {
        // the coarse tile in the near chunk
        const mk = tileMat(t), cname = `h_${chunkOf((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2)}`;
        for (const tri of t.tris) addTri(cname, LAYER.OPAQUE, hiMode === 'lod' ? hiLod : 0, mk, tri.map(([x, y, z]) => gV(t, x, y, z)));
        continue;
      }
      const sw = (t.x1 - t.x0) / F, sh = (t.z1 - t.z0) / F;
      const subs = [];
      for (let b = 0; b < F; b++) for (let a = 0; a < F; a++) {
        const x0 = Math.round(t.x0 + a * sw), x1 = Math.round(t.x0 + (a + 1) * sw), z0 = Math.round(t.z0 + b * sh), z1 = Math.round(t.z0 + (b + 1) * sh);
        const tris = [];
        for (const tri of t.tris) {
          if (Math.max(tri[0][0], tri[1][0], tri[2][0]) <= x0 || Math.min(tri[0][0], tri[1][0], tri[2][0]) >= x1) continue;
          if (Math.max(tri[0][2], tri[1][2], tri[2][2]) <= z0 || Math.min(tri[0][2], tri[1][2], tri[2][2]) >= z1) continue;
          const piece = clipRect(tri.map(([x, y, z]) => [x, z, y]), x0, z0, x1, z1);
          if (piece.length < 3) continue;
          const vs = piece.map(([x, z, y]) => [Math.round(x), Math.round(y), Math.round(z)]);
          for (let m = 1; m + 1 < vs.length; m++) tris.push([vs[0], vs[m], vs[m + 1]]);
        }
        if (tris.length) subs.push({ a, b, x0, x1, z0, z1, tris });
      }
      if (!subs.length) continue;
      // the sub-tiles' texels: CI4 with their own 16 colours (one material and its light per sub-tile:
      // 16 colours hold it, and the near pages stay small enough to stream at car speed)
      const n = HW * HH;
      const cname = `h_${chunkOf((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2)}`;
      subs.forEach((sb) => {
        const { texels } = groundTileTexels(G, HW, HH, sb.x0 * P.mpu, sb.z0 * P.mpu, (sb.x1 - sb.x0) * P.mpu / (HW - 1), (sb.z1 - sb.z0) * P.mpu / (HH - 1), { ss: 1 });
        const label = `ht_${t.i}_${t.j}_${sb.a}_${sb.b}`;
        const pk = hiFmt === 'ci8' ? packTexels(texels, HW, HH, 'ci8') : packTexels(texels, HW, HH, 'ci4', { dither: detail.hiDither !== false });
        textures.set(label, pk);
        hiBytes += pk.bytes.length + pk.palette.length; hiTiles++;
        const mk = mat(`hi_${t.i}_${t.j}_${sb.a}_${sb.b}`, { tex: label, layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
        for (const tri of sb.tris) {
          const vs = tri.map(([x, y, z]) => { const lt = vLight(x, z), b = bedTint(x, z, y) || [1, 1, 1]; return V(x, y, z, ((x - sb.x0) / (sb.x1 - sb.x0)) * (HW - 1), ((z - sb.z0) / (sb.z1 - sb.z0)) * (HH - 1), lt * b[0], lt * b[1], lt * b[2], 255); });
          const ft = facingV(vs, [0, 1, 0]);
          if (ft) { addTri(cname, LAYER.OPAQUE, hiMode === 'lod' ? hiLod : 0, mk, ft); hiTris++; }
        }
      });
    }
    // the coarse ground: only beyond the near ground (or not at all)
    for (const c of chunks.values()) if (c.name.startsWith('g_')) { if (hiMode === 'lod') c.lodNear = hiLod; else c.groups.clear(); }
    log(`near ground: ${hiTiles} sub-tiles of ${HW}x${HH} ${hiFmt.toUpperCase()} (${hiList.length} of ${tiling.tiles.length} tiles, ${F}x${F} per tile, ${((texM * 31) / (F * (HH - 1))).toFixed(3)} m per texel), ${hiTris} triangles, ${(hiBytes / 1e6).toFixed(2)} MB, mode ${hiMode}, lod ${hiLod}`);
  }

  // ---- buildings: buildings.js (+ bstyle.js, roofs.js, light.js) owns their look [buildings hook]
  const smallLod = detail.smallBuildingLod ?? 32; // x256 units
  // the building LOD: beyond this (x256 units) the facades are drawn by their one-band far version (0 = off)
  const bFarLod = detail.buildingFarLod ?? 26;
  const bChunk = (b) => {
    const small = (b.top - b.gmin) < 9 * P.U && b.areaU * P.mpu * P.mpu < 400;
    return { name: `b${small ? 's' : ''}_${chunkOf(b.cx, b.cz)}`, lod: small ? smallLod : 0 };
  };
  let wallTris = 0, roofTris = 0;
  // ---- signs (signs.js): real shop names, street names, house numbers, STOP in the place's language and script
  const tSigns = Date.now();
  let signPlan = null;
  if (signs && !detail.noSigns) {
    try { signPlan = planSigns(signs, { scene, blds, P, G, log, maxSigns: detail.maxSigns ?? 320 }); planAddresses(signPlan, scene); signPlan.stats.planMs = Date.now() - tSigns; }
    catch (e) { log(`signs: planning failed (${e.message})`); signPlan = null; }
  }
  const signHook = signPlan ? signHooks(signPlan) : null;
  const bstats = buildBuildings(blds, P, {
    ...(signHook || {}),
    lib,
    detail: Math.min(3, detail.level?.buildings ?? 0),
    light, // the shared light (light.js)
    photoBudget: detail.photoRoofBytes ?? 600000, // the photo on low flat roofs: 64x64 CI4 tiles (photoroof.js), bytes (they live in ROM pages)
    tex(name) { if (!textures.has(name)) textures.set(name, lib.texture(name)); return name; },
    texData(label, t) { textures.set(label, t); return label; },
    // alpha: cut-outs (railings), drawn double-sided in the alpha layer
    material(name, { cms = 0, cmt = 0, alpha = false } = {}) {
      if (alpha) return mat(`ma_${name}_${cms}${cmt}`, { tex: name, layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms, cmt, cull: false });
      return mat(`m_${name}_${cms}${cmt}`, { tex: name, layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms, cmt, cull: true });
    },
    // untextured (vertex colour only): crosses, masts, small trims
    plainMaterial() { return mat('bplain', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true }); },
    // detail = trims (cornices, parapets, eaves, rooftop boxes): their own chunks, drawn only nearby
    farLod: bFarLod > 0,
    tri(b, mk, tri, isDetail, lodPart = null) {
      const { name, lod } = bChunk(b);
      // isDetail: true = trims (x256 units: buildingDetailLod, 18), 'mid' = shop fronts / balconies (12),
      // 'small' = roof details (dormers, chimneys: 9) -- each class its own chunks
      const base = detail.buildingDetailLod ?? 18;
      const dl = isDetail === 'small' ? Math.min(base, 8) : isDetail === 'mid' ? Math.min(base, 11) : isDetail === 'sign' ? (detail.signLod ?? 14) : base;
      const cls = isDetail === 'small' ? 'bt' : isDetail === 'mid' ? 'bm' : isDetail === 'sign' ? 'sg' : 'bd';
      const layer = materials.get(mk)?.layer ?? LAYER.OPAQUE;
      const pre = layer === LAYER.ALPHA ? 'a' : '';
      const vs = tri.map((v) => V(v.x, v.y, v.z, v.s, v.t, v.r, v.g, v.b, 255));
      if (isDetail || pre || !bFarLod) addTri(isDetail ? `${cls}${pre}_${name}` : pre ? `ba_${name}` : name, layer, isDetail ? (lod ? Math.min(lod, dl) : dl) : lod, mk, vs);
      else {
        // the building LOD (buildings.js lodPart): the near version up to bFarLod x 256 units, the far one beyond
        // (b_ -> bf_, bs_ -> bsf_; the far chunk keeps the small buildings' own limit)
        if (lodPart !== 'far') { addTri(name, layer, lod ? Math.min(lod, bFarLod) : bFarLod, mk, vs); wallTris++; }
        if (lodPart !== 'near') {
          const fname = name.replace(/^(bs?)_/, '$1f_');
          addTri(fname, layer, lod, mk, vs);
          chunks.get(fname).lodNear = bFarLod;
        }
        return;
      }
      wallTris++;
    },
    collision(tri, kind) { collision.push({ tri, type: 0, kind }); },
  });
  roofTris = bstats.roofTris;
  log(`buildings: ${blds.length} (${bstats.sharedCut} shared walls cut), ${wallTris} triangles (${roofTris} roof), ${bstats.boxes} rooftop boxes`);

  // ---- landmarks (lmplace.js): the precomputed models of famous buildings, placed by applyLandmarks (index.js) at
  // their real position; LOD tiers in chunks lm_ / lmm_ / lmf_ / lmi_ (+ a / x for the alpha / translucent layers)
  const lmSolids = [], lmOut = [];
  let lmTris = 0;
  if (landmarks && landmarks.length && !detail.noLandmarks) {
    const tL = Date.now();
    for (const pl of landmarks) {
      const st = emitLandmark(pl, {
        U: P.U, toY: P.toY, light, border: [Math.floor(P.W / 2) - 2, Math.floor(P.H / 2) - 2],
        texture: (label, t) => { if (!textures.has(label)) textures.set(label, t); },
        material: (key, def) => mat(key, def),
        addTri: (name, layer, lodFar, lodNear, mk, tri) => { addTri(name, layer, lodFar, mk, tri.map((v) => V(v.x, v.y, v.z, v.s, v.t, v.r, v.g, v.b, 255))); if (lodNear) chunks.get(name).lodNear = lodNear; },
        collide: (tri, kind) => collision.push({ tri, type: 0, kind }),
      });
      lmTris += st.tris.near;
      for (const r of pl.solid) lmSolids.push(r.map(([x, z]) => [x * P.U, z * P.U]));
      const A = pl.asset;
      lmOut.push({ id: pl.id, name: A.name, x: Math.round(pl.x * P.U), z: Math.round(pl.z * P.U), y: Math.round(P.toY(pl.y0)), bearing: Math.round(pl.bearing * 10) / 10, radius: Math.round(A.radius * P.U), top: Math.round(P.toY(pl.y0) + A.bbox[4] * P.U), bbox: A.bbox.map((v) => Math.round(v * P.U)), tris: st.tris, collision: st.collision, clipped: st.clipped, yClamped: st.yClamped, fit: pl.fit, removed: pl.removed.length, spots: (A.spots || []).map((s) => ({ kind: s.kind, p: (() => { const c = Math.cos((pl.bearing * Math.PI) / 180), sn = Math.sin((pl.bearing * Math.PI) / 180); return [Math.round((s.p[0] * c - s.p[2] * sn + pl.x) * P.U), Math.round(P.toY(pl.y0) + s.p[1] * P.U), Math.round((s.p[0] * sn + s.p[2] * c + pl.z) * P.U)]; })() })) });
      if (st.yClamped) log(`warning: landmark ${pl.id} reaches above the level's height range (${st.yClamped} vertices clamped)`);
    }
    log(`landmarks: ${lmOut.map((l) => `${l.id} (near ${l.tris.near}, mid ${l.tris.mid}, far ${l.tris.far} triangles, ${l.collision} collision)`).join(', ')} in ${Date.now() - tL} ms`);
  }
  const inLandmark = (x, z, pad = 0) => lmSolids.some((r) => pointInPolygon(x, z, r) || (pad > 0 && pointInPolygon(x + pad, z, r)) || (pad > 0 && pointInPolygon(x - pad, z, r)) || (pad > 0 && pointInPolygon(x, z + pad, r)) || (pad > 0 && pointInPolygon(x, z - pad, r)));

  // ---- bridges: decks along bridge roads (the photo on top, like roofs), floors for Mario and cars
  let bridgeTris = 0;
  const decks = []; // { poly, plane } for ground queries
  const waterUnder = (x, z) => { let lv = -Infinity; for (const L of P.lakes) if (L.mask(x, z)) lv = Math.max(lv, L.level); return lv; };
  // the decks: bridge roads, made to reach dry land at both ends (OSM bridges often stop short of the
  // water's outline), and the parts of other roads that run over water
  const inLake = (x, z) => P.lakes.some((L) => L.mask(x, z));
  const extendToLand = (pts) => {
    const out = pts.slice();
    for (const end of [0, 1]) {
      const a = end ? out[out.length - 1] : out[0], b = end ? out[out.length - 2] : out[1];
      const dx = a[0] - b[0], dz = a[1] - b[1], l = Math.hypot(dx, dz) || 1;
      let d = 0;
      while (d < 4000 && inLake(a[0] + (dx / l) * d, a[1] + (dz / l) * d)) d += 50;
      if (d > 0 && d < 4000) { const p = [a[0] + (dx / l) * (d + 150), a[1] + (dz / l) * (d + 150)]; if (end) out.push(p); else out.unshift(p); }
    }
    return out;
  };
  const deckRoads = [];
  for (const r of scene.roads || []) {
    if (!r.points || r.points.length < 2 || /steps/.test(r.kind || '')) continue;
    if (r.lmBridge) continue; // (a landmark bridge's own deck carries it: lmplace.js)
    const pts = r.points.map(([x, z]) => [x * P.U, z * P.U]);
    if (r.bridge) { deckRoads.push({ r, pts: extendToLand(pts) }); continue; }
    if (!P.lakes.length || r.tunnel) continue;
    // runs of a plain road over water (a dam, a missing bridge tag)
    let run = [];
    const flush = () => { if (run.length >= 2 && roadLen({ points: run }) < 80 * P.U) deckRoads.push({ r, pts: extendToLand(run) }); run = []; };
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 100));
      for (let k = 0; k < n; k++) {
        const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        if (inLake(p[0], p[1])) run.push(p); else flush();
      }
    }
    if (inLake(...pts[pts.length - 1])) run.push(pts[pts.length - 1]);
    flush();
  }
  // deck materials: 32x32 RGBA16 over 3 m, from the ground's own patterns (lit like the ground)
  const deckMat = (r) => {
    if (!G || !G.materialTexels) return null;
    const pav = r.drivable ? MATS.ASPHALT : MATS.PLAZA, label = `deck_${pav}`;
    if (!textures.has(label)) textures.set(label, packTexels(G.materialTexels(pav, 32, 32, 3), 32, 32, 'rgba16'));
    return mat(label, { tex: label, layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 0, cmt: 0, cull: true });
  };
  for (const { r, pts } of deckRoads) {
    const total = roadLen({ points: pts });
    if (total < 50) continue;
    const half = Math.max(1.1, (r.width || 4) / 2) * P.U;
    const endY = (p) => { const g = P.height(p[0], p[1]); const wl = waterUnder(p[0], p[1]); return Math.max(g, wl + 1.2 * P.U); };
    const yA = endY(pts[0]), yB = endY(pts[pts.length - 1]);
    let along0 = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1) continue;
      const n = Math.max(1, Math.ceil(len / 600));
      const dx = (q[0] - p[0]) / len, dz = (q[1] - p[1]) / len;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const a = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0], b = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
        const deckY = (pt, d) => {
          const lin = yA + (yB - yA) * (d / total);
          const wl = waterUnder(pt[0], pt[1]);
          return Math.round(Math.max(lin, wl + 1.2 * P.U, P.height(pt[0], pt[1])) + 4);
        };
        const ya = deckY(a, along0 + len * t0), yb = deckY(b, along0 + len * t1);
        // extend each piece a little along the road so the joints overlap (no cracks at bends)
        const ext = Math.min(half, 40);
        const A = [a[0] - dx * ext, a[1] - dz * ext], B = [b[0] + dx * ext, b[1] + dz * ext];
        const quad = [[A[0] - dz * half, A[1] + dx * half, ya], [B[0] - dz * half, B[1] + dx * half, yb], [B[0] + dz * half, B[1] - dx * half, yb], [A[0] + dz * half, A[1] - dx * half, ya]];
        const plane = (x, z) => { // y along the piece
          const u = ((x - A[0]) * dx + (z - A[1]) * dz) / Math.max(1, Math.hypot(B[0] - A[0], B[1] - A[1]));
          return Math.round(ya + (yb - ya) * Math.max(0, Math.min(1, u)));
        };
        const poly = quad.map(([x, z]) => [x, z]);
        decks.push({ poly, plane });
        const [x0, z0, x1, z1] = bounds(poly);
        for (let j = Math.max(0, tileIndex(tiling.zs, z0)); j <= Math.min(nz - 1, tileIndex(tiling.zs, z1)); j++) for (let ii = Math.max(0, tileIndex(tiling.xs, x0)); ii <= Math.min(nx - 1, tileIndex(tiling.xs, x1)); ii++) {
          const t = tiling.at(ii, j);
          const piece = clipRect(poly, t.x0, t.z0, t.x1, t.z1);
          if (piece.length < 3) continue;
          // the deck wears its own paving (asphalt / footbridge planks-stone), not the ground tile of the water below
          const deckM = deckMat(r);
          const vs = piece.map(([x, z]) => { const xr = Math.round(x), zr = Math.round(z); if (deckM) return V(xr, plane(xr, zr), zr, ((xr - t.x0) / P.U / 3) * 32, ((zr - t.z0) / P.U / 3) * 32, 235, 235, 235, 255); const [s2, t2] = uvIn(t, xr, zr); return V(xr, plane(xr, zr), zr, s2, t2, 235, 235, 235, 255); });
          for (let m = 1; m + 1 < vs.length; m++) {
            const tri = facingV([vs[0], vs[m], vs[m + 1]], [0, 1, 0]);
            if (tri) { addTri(`gb_${chunkOf((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2)}`, LAYER.OPAQUE, 0, deckM || tileMat(t), tri); bridgeTris++; }
          }
        }
        const c4 = quad.map(([x, z]) => [Math.round(x), plane(Math.round(x), Math.round(z)), Math.round(z)]);
        collision.push({ tri: facing([c4[0], c4[1], c4[2]], [0, 1, 0]), type: 0, kind: 'bridge' });
        collision.push({ tri: facing([c4[0], c4[2], c4[3]], [0, 1, 0]), type: 0, kind: 'bridge' });
        // the deck's edges seen from the side / below
        const mk = mat('bridgeside', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: false });
        for (const [u, v] of [[0, 1], [2, 3]]) {
          const P0 = c4[u], P1 = c4[v];
          const S = [V(P0[0], P0[1], P0[2], 0, 0, 120, 116, 110, 255), V(P1[0], P1[1], P1[2], 0, 0, 120, 116, 110, 255), V(P1[0], P1[1] - 45, P1[2], 0, 0, 70, 68, 64, 255), V(P0[0], P0[1] - 45, P0[2], 0, 0, 70, 68, 64, 255)];
          for (const tri of [[S[0], S[1], S[2]], [S[0], S[2], S[3]]]) if (facingV(tri, [0, 0, 1])) addTri(`gb_${chunkOf(P0[0], P0[2])}`, LAYER.OPAQUE, 0, mk, tri);
        }
      }
      along0 += len;
    }
  }

  // ---- trees: small 3D models (vegetation.js), trunk walls for collision
  progress('trees', 0);
  let treeTris = 0, treeMidTris = 0, treeFarTris = 0;
  const vegExtras = []; // (hedges, climbers: for the close-up shots)
  // the trees: ground.js picked them (OSM + found in the photo, off the streets, biggest first) and baked
  // their shadows; without the semantic ground, the OSM trees
  const treesIn = G ? G.trees.slice() : (scene.trees || []).filter((t) => Number.isFinite(t.x) && Number.isFinite(t.z));
  const keepTrees = treesIn.slice(0, detail.maxTrees);
  // (crowd: the crowns touching this one -- a tree in a grove gets fewer leaf cards, vegetation.js; the leaf cards
  // of a dense grove are mostly hidden by its neighbours)
  for (let i = 0; i < keepTrees.length; i++) {
    const a = keepTrees[i]; let n = 0;
    for (let j = 0; j < keepTrees.length; j++) { const b = keepTrees[j]; if (i !== j && Math.hypot(a.x - b.x, a.z - b.z) < ((a.radius || 3) + (b.radius || 3)) * 1.05) n++; }
    keepTrees[i] = { ...a, crowd: n };
  }
  const veg = makeVegetation(scene, P, light, G ? G.region : regionOf(scene));
  const treeKinds = {};
  const builtTrees = [];
  const inAnyBuilding = (x, z, pad = 0) => blds.some((b) => x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad && pointInPolygon(x, z, b.outer, b.holes)) || (lmSolids.length > 0 && inLandmark(x, z, pad));
  // (for the tree close-up shots: the direction with the most open ground in front of a tree, out to ~14 m)
  const openYaw = (x, z) => {
    let best = 0, bd = -1;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      let d = 0;
      for (let m = 2; m <= 14 && !inAnyBuilding(x + dx * m * P.U, z + dz * m * P.U, 40) && Math.abs(x + dx * m * P.U) < P.W / 2 && Math.abs(z + dz * m * P.U) < P.H / 2; m += 2) d = m;
      if (d > bd) { bd = d; best = k; }
    }
    return Math.round((best / 8) * 360);
  };
  for (const t of keepTrees) {
    const x = t.x * P.U, z = t.z * P.U;
    if (Math.abs(x) > P.W / 2 - 50 || Math.abs(z) > P.H / 2 - 50) continue;
    if (inAnyBuilding(x, z)) continue;
    if (P.lakes.some((L) => L.mask(x, z))) continue;
    // (the lower of the terrain model and the drawn mesh: a shrub or a trunk never floats where the mesh is simplified)
    const g = Math.round(Math.min(P.height(x, z), meshY(x, z)));
    const hU = Math.max(3, Math.min(30, t.height || 9)) * P.U;
    const cname = chunkOf(x, z);
    // (far impostors in chunks of 2 x 2 chunks: beyond 30 m the LOD box can be coarse, and every chunk costs CPU in
    // the base's per-frame cull loop)
    const fname = cname.split('_').map((v) => Math.floor(Number(v) / 2)).join('_');
    if (treeTris > (detail.maxTreeTris ?? 9000)) break;
    // three tiers: near (to treeNear x 256 units), mid (fewer cards, to treeLod), far (impostors); only the
    // textures in use go into the level
    const built = veg.build(t, g, (key, def, tri) => {
      const layer = def.layer;
      if (!textures.has(def.tex)) textures.set(def.tex, veg.textures.get(def.tex));
      addTri(`t${layer === LAYER.ALPHA ? 'a' : ''}_${cname}`, layer, detail.treeNearLod ?? 6, mat(`veg_${key}`, def), tri);
      treeTris++;
    }, 'near');
    veg.build(t, g, (key, def, tri) => {
      const layer = def.layer;
      addTri(`t${layer === LAYER.ALPHA ? 'a' : ''}_m${cname}`, layer, detail.treeLod ?? 12, mat(`veg_${key}`, def), tri);
      treeMidTris++;
    }, 'mid');
    veg.build(t, g, (key, def, tri) => {
      const layer = def.layer;
      if (!textures.has(def.tex)) textures.set(def.tex, veg.textures.get(def.tex));
      addTri(`tf${layer === LAYER.ALPHA ? 'a' : ''}_${hU < 10 * P.U ? 's' : ''}${fname}`, layer, hU < 10 * P.U ? (detail.treeFarLodSmall ?? 30) : (detail.treeFarLod ?? 48), mat(`veg_${key}`, def), tri);
      treeFarTris++;
    }, 'far');
    treeKinds[built.kind] = (treeKinds[built.kind] || 0) + 1;
    builtTrees.push({ x: t.x, z: t.z, rU: built.trunkR ? Math.max(150, (built.trunkR * 1.42 + 4) / 0.095) : Math.max(1.2, Math.min(8, t.radius || (t.height || 9) * 0.3)) * P.U, kind: built.kind, g, hU: built.hU || hU, view: openYaw(x, z) }); // (propkit: whitewashed trunks wrap the trunk: rU * 0.095 + 3 >= its radius / cos 45)
    // trunk: four small outward walls
    const r = Math.max(18, Math.min(40, 0.25 * P.U));
    const top = Math.round(g + Math.min(hU * 0.6, 260));
    const c4 = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => [Math.round(x + a), Math.round(z + b)]);
    for (let k = 0; k < 4; k++) {
      const p = c4[k], q = c4[(k + 1) % 4];
      const mx = (p[0] + q[0]) / 2 - x, mz = (p[1] + q[1]) / 2 - z;
      const out = [mx, 0, mz];
      const yb = Math.round(Math.min(P.height(p[0], p[1]), P.height(q[0], q[1]))) - 20;
      const quad = [[p[0], yb, p[1]], [q[0], yb, q[1]], [q[0], top, q[1]], [p[0], top, p[1]]];
      collision.push({ tri: facing([quad[0], quad[1], quad[2]], out), type: 0, kind: 'trunk' });
      collision.push({ tri: facing([quad[0], quad[2], quad[3]], out), type: 0, kind: 'trunk' });
    }
  }

  for (const c of chunks.values()) if (/^tfa?_/.test(c.name)) c.lodNear = detail.treeLod ?? 12; else if (/^ta?_m/.test(c.name)) c.lodNear = detail.treeNearLod ?? 6;

  // ---- forest masses: one lumpy canopy over closed forest (forest.js), solid
  let forestStats = null;
  const foFar = detail.forestFarLod ?? 30;
  if (G && G.forest && !detail.noForest) {
    for (const l of ['leaf0', 'vg_atlas']) if (!textures.has(l)) textures.set(l, veg.textures.get(l));
    const fm = mat('forest', { tex: 'leaf0', layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 0, cmt: 0, cull: true });
    forestStats = buildForest(G.forest, {
      P, scene, light, region: G.region, maxTris: detail.forestTris ?? 3000,
      meshY: (x, z) => P.height(x, z),
      emit: (tri) => { const t = facingV(tri, [0, 1, 0]); if (t) addTri(`fo_${chunkOf((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].z + tri[1].z + tri[2].z) / 3)}`, LAYER.OPAQUE, foFar, fm, t); },
      collide: (tri) => collision.push({ tri: facing(tri, [0, 1, 0]), type: 0, kind: 'forest' }),
      // (leaf cards on the rim and the canopy top: tree alpha chunks, the shared leaf atlas)
      card: veg.forestCard((key, def, tri) => addTri(`ta_f${chunkOf((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].z + tri[1].z + tri[2].z) / 3)}`, def.layer, detail.forestCardLod ?? 12, mat(`veg_${key}`, def), tri), ['boreal', 'alpine'].includes((G.region.climate || {}).biome)),
      emitCard: true,
    });
    log(`forest: ${forestStats.cells} cells of canopy, ${forestStats.tris} triangles (grid x${forestStats.step}), ${forestStats.cards} card triangles`);
    // the far canopy (beyond foFar x 256 units): the same surface on a grid twice as coarse, no collision
    if (foFar) {
      buildForest(G.forest, {
        P, scene, light, region: G.region, maxTris: Math.round((detail.forestTris ?? 3000) / (detail.forestFarDiv ?? 8)),
        meshY: (x, z) => P.height(x, z),
        emit: (tri) => { const t = facingV(tri, [0, 1, 0]); if (!t) return; const n = `fof_${chunkOf((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].z + tri[1].z + tri[2].z) / 3)}`; addTri(n, LAYER.OPAQUE, 0, fm, t); chunks.get(n).lodNear = foFar; },
        collide: () => {},
      });
    }
  }
  log(`trees: ${keepTrees.length} of ${treesIn.length} (${JSON.stringify(treeKinds)}), ${treeTris} triangles (mid ${treeMidTris}, far ${treeFarTris})`);

  // ---- hedges (hedges.js, OSM barrier=hedge): leafy walls with the trees' canopy texture, solid
  if (G && (scene.hedges || []).length && !detail.noHedges) {
    const avoidH = [...(cars ? scene.carSpots || [] : []).map((c) => [c.x, c.z, 4]), [(scene.spawn || {}).x || 0, (scene.spawn || {}).z || 0, 3]];
    const ROADM = new Set([MATS.ASPHALT, MATS.MARK, MATS.MARK_Y, MATS.WATER, MATS.RAIL, MATS.MANHOLE, MATS.KERB]);
    const hs = buildHedges(scene.hedges, {
      P, light, groundY: (x, z) => Math.min(P.height(x, z), meshY(x, z)), mats: veg.mats, leaf: (G.region.climate && G.region.climate.palette && G.region.climate.palette.leaf || [74, 118, 52]).map((v) => v * 0.9),
      free: (xm, zm) => { const x = xm * P.U, z = zm * P.U; return Math.abs(x) < P.W / 2 - 80 && Math.abs(z) < P.H / 2 - 80 && !inAnyBuilding(x, z, 40) && !P.lakes.some((L) => L.mask(x, z)) && !ROADM.has(G.materialAt(xm, zm)) && !avoidH.some(([ax, az, r]) => Math.hypot(xm - ax, zm - az) < r); },
      emit: (key, def, tri) => { if (!textures.has(def.tex)) textures.set(def.tex, veg.textures.get(def.tex)); addTri(`ta_h${chunkOf((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].z + tri[1].z + tri[2].z) / 3)}`, def.layer, detail.hedgeLod ?? 32, mat(`veg_${key}`, def), tri); },
      collide: (tri, n) => collision.push({ tri: facing(tri, n), type: 0, kind: 'hedge' }),
    });
    log(`hedges: ${hs.hedges} of ${scene.hedges.length}, ${hs.pieces} pieces, ${hs.tris} triangles`);
    for (const sp of hs.spots) vegExtras.push({ x: sp.x * P.mpu, z: sp.z * P.mpu, g: Math.round(sp.g), hU: Math.round(sp.h * 2.5), kind: 'hedge', view: Math.round(Math.atan2(sp.nz, sp.nx) * 180 / Math.PI) });
  }

  // ---- street furniture (props.js): lamps along the streets, benches on plazas
  let propTris = 0, lampSpots = [];
  const propCount = {};
  if (G && !detail.noProps && !detail.noLamps) {
    const spots = lampSpots = placeProps(G, {
      free: (xm, zm) => { const x = xm * P.U, z = zm * P.U; return Math.abs(x) < P.W / 2 - 100 && Math.abs(z) < P.H / 2 - 100 && !inAnyBuilding(x, z, 40) && !P.lakes.some((L) => L.mask(x, z)); },
      maxLamps: detail.maxLamps ?? 90, maxBenches: detail.maxBenches ?? 16, culture: (propkit && propkit.C) || null, iso: (propkit && propkit.iso) || null,
    });
    const pm = mat('prop', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
    for (const sp of spots) {
      const x = sp.x * P.U, z = sp.z * P.U;
      const g = Math.round(P.height(x, z));
      propTris += buildProp(sp, g, P, light, (tri) => addTri(`p_${chunkOf(x, z)}`, LAYER.OPAQUE, detail.propLod ?? 10, pm, tri), (tri) => collision.push({ tri, type: 0, kind: 'prop' }));
      propCount[sp.type] = (propCount[sp.type] || 0) + 1;
    }
    log(`props: ${JSON.stringify(propCount)}, ${propTris} triangles`);
  }

  // ---- street geometry (street.js): raised kerbs, bollards, traffic lights, parked cars, planters, a
  // fountain, bus shelters, bushes -- on the drawn ground (the mesh's own height)
  function meshY(x, z) { // (a declaration: the trees use it too, before this point)
    const i = Math.max(0, Math.min(nx / K - 1, tileIndex(meshTiles.xs, x))), j = Math.max(0, Math.min(nz / K - 1, tileIndex(meshTiles.zs, z)));
    for (const [a, b, c] of meshTiles.at(i, j).tris) {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (!d) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2;
      if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return l1 * a[1] + l2 * b[1] + l3 * c[1];
    }
    return P.height(x, z);
  }
  // ---- ground dressing (dressing.js): grass tufts near the camera, boulders on rocky ground
  if (G && !detail.noDressing) {
    const D = placeDressing(G, {
      free: (xm, zm) => { const x = xm * P.U, z = zm * P.U; return Math.abs(x) < P.W / 2 - 60 && Math.abs(z) < P.H / 2 - 60 && !inAnyBuilding(x, z, 30) && !P.lakes.some((L) => L.mask(x, z)) && !(G.forest && G.forest.at(xm, zm) > 0.5); },
      maxTufts: detail.maxTufts ?? 2200, maxRocks: detail.maxRocks ?? 90, beds: (scene.landcover || []).filter((a) => a.kind === 'flowerbed'),
    });
    if (D.tufts.length) for (const [l, t] of dressingTextures(D)) textures.set(l, t);
    const rm = mat('prop', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
    const ds = buildDressing(D, {
      P, light, groundY: meshY,
      emitTuft: (tex, tri) => { const cx = tri[0].x, cz = tri[0].z; addTri(`dt_${chunkOf(cx, cz)}`, LAYER.ALPHA, detail.tuftLod ?? 6, mat(`tuft_${tex}`, { tex, layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 2, cmt: 2, cull: false }), tri); },
      emitRock: (tri) => { const cx = tri[0].x, cz = tri[0].z; addTri(`p_${chunkOf(cx, cz)}`, LAYER.OPAQUE, detail.propLod ?? 10, rm, tri); },
      collide: (tri, n) => collision.push({ tri: facing(tri, n), type: 0, kind: 'rock' }),
    });
    log(`dressing: ${ds.tufts} grass tufts, ${ds.rocks} boulders, ${ds.tris} triangles`);
  }

  let streetStats = null, carModels = null, lastStreet = null, model_signs = null, model_propkit = null, model_cars = [];
  if (G && !detail.noProps && !detail.noStreet) {
    const avoid = [...(cars ? scene.carSpots || [] : []).map((c) => [c.x, c.z, 6]), [(scene.spawn || { x: 0 }).x || 0, (scene.spawn || { z: 0 }).z || 0, 3]];
    const S = placeStreet(G, {
      free: (xm, zm) => { const x = xm * P.U, z = zm * P.U; return Math.abs(x) < P.W / 2 - 60 && Math.abs(z) < P.H / 2 - 60 && !inAnyBuilding(x, z, 30) && !P.lakes.some((L) => L.mask(x, z)); },
      avoid, carModels: detail.boxCars ? null : (carModels = makeCarModels(G.region, light, { iso: propkit && propkit.iso, vehicles: propkit && propkit.C && propkit.C.vehicles, lat: propkit && propkit.place && propkit.place.lat, lon: propkit && propkit.place && propkit.place.lon })),
      // (the prop kit draws the culture's vending machines, textured: no second, plain set here)
      ...(propkit && propkit.C && !detail.noPropKit && (propkit.C.props || []).some((q) => q.id === 'vending_machine') ? { maxVending: 0 } : {}),
    });
    for (const k of (detail.streetSkip || '').split(',').filter(Boolean)) S[k] = k === 'fountain' ? null : [];
    lastStreet = S;
    S.culture = (propkit && propkit.C) || null; S.iso = (propkit && propkit.iso) || null; // (pole, shelter and lamp styles: streetmodels.js)
    if (S.fountain && !textures.has('water0')) textures.set('water0', waterTexture());
    const propMat = mat('prop', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
    const fwMat = mat('fwater', { tex: 'water0', layer: LAYER.TRANSPARENT, combine: 'TEX_SHADE_PA', prim: [255, 255, 255, 170], cms: 0, cmt: 0, cull: true });
    // painted kerbs (propkit.js: the culture's kerb_paint), drawn with a stripe texture instead of the granite
    const kerbPaint = propkit && !detail.noPropKit ? kerbPaintOf(propkit) : null;
    let kpMat = null;
    if (kerbPaint) { S.kerbPaint = kerbPaint; textures.set('pk_kerb', kerbPaint.tex); kpMat = mat('pk_kerb', { tex: 'pk_kerb', layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 0, cmt: 2, cull: true }); }
    streetStats = buildStreet(S, {
      P, light, groundY: meshY,
      emit(kind, tri) {
        const m = tri[0], cx = (tri[0].x + tri[1].x + tri[2].x) / 3, cz = (tri[0].z + tri[1].z + tri[2].z) / 3; void m;
        if (kind === 'kerbpaint') addTri(`p_${chunkOf(cx, cz)}`, LAYER.OPAQUE, detail.propLod ?? 10, kpMat, tri);
        else if (kind === 'kerb') addTri(`p_${chunkOf(cx, cz)}`, LAYER.OPAQUE, detail.propLod ?? 10, propMat, tri); // (kerbs share the props' chunk and material: fewer display lists)
        else if (kind === 'water') addTri(`pw_${chunkOf(cx, cz)}`, LAYER.TRANSPARENT, detail.propLod ?? 10, fwMat, tri);
        else if (kind === 'propfine') addTri(`p_f${chunkOf(cx, cz)}`, LAYER.OPAQUE, Math.min(8, detail.propLod ?? 10), propMat, tri); // (small details: near only)
        else addTri(`p_${chunkOf(cx, cz)}`, LAYER.OPAQUE, detail.propLod ?? 10, propMat, tri);
      },
      collide(tri, kind) { collision.push({ tri, type: 0, kind }); },
    });
    // parked cars: textured models (cars.js), the body a solid box Mario lands on
    if (carModels) {
      let carTris = 0;
      // near model within ~7 m (lodFar in 256-unit steps, to the cell's box), cells of ~6 m: a street lined with
      // parked cars cost 4-6 ms of RSP in ares with 11 m / 9 m cells (Manhattan), the near model is for close-ups
      const carNear = Math.max(2, Math.min(8, Math.round((7 * P.U) / 256))), carCell = Math.round(6 * P.U);
      const carMix = {};
      for (const c of S.cars) {
        if (!c.type) continue;
        const X = c.x * P.U, Z = c.z * P.U, g = meshY(X, Z);
        // two tiers in small cells (per-car LOD): the rounded model near (car_), the plain one beyond (carf_)
        const cell = `${Math.floor(X / carCell)}_${Math.floor(Z / carCell)}`;
        const r = carModels.build(c, g, P.U, (key, def, tri, tier) => {
          if (!textures.has(def.tex)) textures.set(def.tex, carModels.textures.get(def.tex));
          const nm = tier === 'near' ? `car_${cell}` : `carf_${cell}`;
          addTri(nm, LAYER.OPAQUE, tier === 'near' ? carNear : detail.propLod ?? 10, mat(key, def), tri);
          if (tier !== 'near') chunks.get(nm).lodNear = carNear;
          carTris++;
        }, meshY);
        carMix[c.type] = (carMix[c.type] || 0) + 1;
        model_cars.push({ x: Math.round(X), z: Math.round(Z), g: Math.round(g), u: c.u, type: c.type, paint: c.paint, L: r.L, W: r.W, height: r.height });
        // collision: the body up to the bonnet over the whole length, the cabin up to the roof (Mario stands on
        // the bonnet, the boot and the roof where they are drawn)
        if (r.noCollision) continue; // (a row of scooters: Mario walks between them)
        const fu = c.u, hv = (r.W / 2 - 0.05) * P.U;
        const box = (a0, a1, top) => {
          const cs = [[a1, 1], [a0, 1], [a0, -1], [a1, -1]].map(([a, b]) => [Math.round(X + fu[0] * a * P.U - fu[1] * hv * b), Math.round(Z + fu[1] * a * P.U + fu[0] * hv * b)]);
          const yb = Math.round(g - 20), cx = X + fu[0] * (a0 + a1) / 2 * P.U, cz = Z + fu[1] * (a0 + a1) / 2 * P.U;
          for (let k = 0; k < 4; k++) {
            const p = cs[k], q = cs[(k + 1) % 4], out = [(p[0] + q[0]) / 2 - cx, 0, (p[1] + q[1]) / 2 - cz];
            const quad = [[p[0], yb, p[1]], [q[0], yb, q[1]], [q[0], top, q[1]], [p[0], top, p[1]]];
            collision.push({ tri: facing([quad[0], quad[1], quad[2]], out), type: 0, kind: 'car' });
            collision.push({ tri: facing([quad[0], quad[2], quad[3]], out), type: 0, kind: 'car' });
          }
          const tq = cs.map(([x, z]) => [x, top, z]);
          collision.push({ tri: facing([tq[0], tq[1], tq[2]], [0, 1, 0]), type: 0, kind: 'car' });
          collision.push({ tri: facing([tq[0], tq[2], tq[3]], [0, 1, 0]), type: 0, kind: 'car' });
        };
        const half = r.L / 2 - 0.1;
        box(-half, half, Math.round(g + r.belt * P.U));
        if (r.height > r.belt + 0.25) box(r.L / 2 - r.cabin[1], r.L / 2 - r.cabin[0], Math.round(g + (r.height - 0.02) * P.U));
      }
      log(`cars: ${JSON.stringify(carMix)}, ${carTris} triangles`);
    }
    log(`street: ${S.poles.length} poles, ${S.wires.length} wire spans, ${S.vending.length} vending machines, ${S.kerbs.length} kerb runs, ${S.bollards.length} bollards, ${S.lights.length} traffic lights, ${S.cars.length} parked cars, ${S.planters.length} planters, ${S.fountain ? 1 : 0} fountain, ${S.shelters.length} shelters, ${S.bushes.length} bushes; triangles ${JSON.stringify(streetStats)}`);
  }

  // ---- sign poles (street names where no corner wall carries them, STOP signs) and the sign lint
  let signStats = null;
  if (signPlan) {
    const tStreet = Date.now();
    const signLod = detail.signLod ?? 14;
    const sMat = (tex, alpha) => {
      if (!textures.has(tex)) textures.set(tex, lib.texture(tex));
      return alpha ? mat(`sna_${tex}`, { tex, layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 2, cmt: 2, cull: true }) : mat(`sn_${tex}`, { tex, layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
    };
    try {
      streetSigns(signPlan, {
        P, G, light, meshY,
        lights: (G && lastStreet ? lastStreet.lights : []),
        free: (x, z) => Math.abs(x) < P.W / 2 - 80 && Math.abs(z) < P.H / 2 - 80 && !inAnyBuilding(x, z, 0.5 * P.U) && !P.lakes.some((L) => L.mask(x, z)),
        material: sMat,
        texInfo: (tex) => textures.get(tex) || lib.texture(tex),
        plainMaterial: () => mat('prop', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true }),
        emit: (mk, vs, nrm, alpha) => {
          const tri = facingV(vs.map((v) => V(v.x, v.y, v.z, v.s, v.t, v.c[0], v.c[1], v.c[2], 255)), nrm);
          if (!tri) return;
          const cx = (vs[0].x + vs[1].x + vs[2].x) / 3, cz = (vs[0].z + vs[1].z + vs[2].z) / 3;
          addTri(`sn${alpha ? 'a' : ''}_${chunkOf(cx, cz)}`, alpha ? LAYER.ALPHA : LAYER.OPAQUE, signLod, mk, tri);
        },
        collide: (tri, n, kind) => collision.push({ tri: facing(tri, n), type: 0, kind }),
      });
    } catch (e) { log(`signs: street signs failed (${e.message})`); }
    const lint = lintSigns(signPlan);
    signStats = { ...signPlan.stats, placed: signPlan.placed.length, lint: lint.length, ms: signPlan.stats.planMs + (signPlan.stats.emitMs || 0) + (Date.now() - tStreet) };
    if (signPlan.lastError) log(`signs: error ${signPlan.lastError.split('\n').slice(0, 3).join(' | ')}`);
    log(`signs: ${signPlan.stats.poi} POI fascias, ${signPlan.stats.fill} fill-ins, ${signPlan.stats.blade} blades, ${signPlan.stats.plates} wall plates, ${signPlan.stats.poles} pole signs, ${signPlan.stats.stops} STOP, ${signPlan.stats.numbers} house numbers; ${signPlan.stats.textures} textures (${signPlan.stats.unfit} texts did not fit), paint ${signPlan.stats.paintMs} ms; lint ${lint.length}${lint.length ? ': ' + JSON.stringify(lint.slice(0, 4)) : ''}`);
    model_signs = { plan: signPlan, lint };
  }
  // ---- the culture prop kit (propkit.js): post boxes, kiosks, shrines, stalls, flags, laundry, bunting, animals ...
  let propkitStats = null;
  if (G && propkit && propkit.C && !detail.noProps && !detail.noPropKit) {
    const tPk = Date.now();
    try {
      const lakeAt = (x, z) => P.lakes.some((L) => L.mask(x, z));
      const plan = planPropKit(propkit, { G, P, blds, scene, meshY, lakeAt, street: lastStreet, lamps: lampSpots, signs: signPlan ? signPlan.placed : [], trees: builtTrees, avoid: [...(cars ? scene.carSpots || [] : []).map((c) => [c.x, c.z, 4]), [(scene.spawn || {}).x || 0, (scene.spawn || {}).z || 0, 2.5], ...landmarkAvoid(landmarks)], log, maxItems: detail.maxPropKit ?? 900 });
      for (const [l, t] of propKitTextures(plan)) textures.set(l, t);
      const pkO = mat('pk_o', { tex: 'pk_atlas', layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
      const pkA = mat('pk_a', { tex: 'pk_atlas_a', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 2, cmt: 2, cull: false });
      const pkW = mat('pk_w', { tex: 'pk_atlas_w', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 2, cmt: 2, cull: false });
      const pkP = mat('pk_p', { tex: 'pk_atlas_p', layer: LAYER.OPAQUE, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
      // (the ground decals: manhole art; the contact shadows: the cut-out atlas' soft blob, translucent)
      const pkD = mat('pk_d', { tex: 'pk_atlas_p', layer: LAYER.OPAQUE_DECAL, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
      const pkS = mat('pk_s', { tex: 'pk_atlas_a', layer: LAYER.TRANSPARENT, combine: 'TEX_SHADE_TPA', prim: [255, 255, 255, 130], cms: 2, cmt: 2, cull: false });
      const lodM = detail.propKitLod ?? 14, lodN = detail.propKitNearLod ?? 8, lodA = detail.propKitAlphaLod ?? 11;
      const ck = (x, z) => chunkOf(x, z);
      const st = buildPropKit(plan, {
        P, light, meshY, chunkOf: ck,
        emit(layer, tier, tri, it, cell) {
          // (cell: the chunk the caps counted this item in)
          if (layer === 'a' || layer === 'w') addTri(`pka_${cell}`, LAYER.ALPHA, lodA, layer === 'w' ? pkW : pkA, tri);
          else if (layer === 's') addTri(`pka_s${cell}`, LAYER.TRANSPARENT, lodN, pkS, tri);
          else if (layer === 'd') addTri(`pk_d${cell}`, LAYER.OPAQUE_DECAL, lodN, pkD, tri);
          else if (tier === 'm') addTri(`pk_${cell}`, LAYER.OPAQUE, lodM, layer === 'p' ? pkP : pkO, tri);
          else addTri(`pk_n${cell}`, LAYER.OPAQUE, lodN, layer === 'p' ? pkP : pkO, tri);
        },
        collide: (tri, kind) => collision.push({ tri, type: 0, kind: kind || 'prop' }),
      });
      const lint = lintPropKit(plan, { G, P, meshY, lakeAt, blds });
      const fams = {};
      for (const it of [...plan.items, ...plan.spans]) if (!it.dropped) fams[it.fam] = (fams[it.fam] || 0) + 1;
      propkitStats = { iso: plan.iso, items: st.items, dropped: st.dropped, tris: st.tris, lint: lint.length, ms: Date.now() - tPk, fams, kerbPaint: !!(lastStreet && lastStreet.kerbPaint), dropSlot: st.dropSlot || {} };
      log(`propkit: ${JSON.stringify(fams)}; ${st.tris} triangles, ${st.dropped} dropped by the chunk caps; lint ${lint.length}${lint.length ? ': ' + JSON.stringify(lint.slice(0, 6)) : ''} (${propkitStats.ms} ms)`);
      model_propkit = { plan, lint };
    } catch (e) { log(`propkit: failed (${e.stack || e.message})`); }
  }
  // ---- climbers on walls (wallplants.js): ivy / bougainvillea on wall stretches with no sign board and no prop kit
  // wall item near them, facing a yard or (bougainvillea) a pavement with no sign within 6 m
  if (G && !detail.noProps && !detail.noClimbers) {
    try {
      const wp = buildWallPlants({
        blds, P, G, light, groundY: meshY, mats: veg.mats, max: detail.maxClimbers ?? 40,
        signs: model_signs ? model_signs.plan.placed : [], props: model_propkit ? model_propkit.plan.items.filter((it) => !it.dropped) : [],
        emit: (key, def, tri) => { if (!textures.has(def.tex)) textures.set(def.tex, veg.textures.get(def.tex)); addTri(`ta_v${chunkOf((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].z + tri[1].z + tri[2].z) / 3)}`, def.layer, detail.climberLod ?? 16, mat(`veg_${key}`, def), tri); },
      });
      if (wp.kind) log(`climbers: ${wp.patches} ${wp.kind} patches, ${wp.tris} triangles`);
      for (const sp of wp.spots) vegExtras.push({ x: sp.x * P.mpu, z: sp.z * P.mpu, g: Math.round(sp.g), hU: Math.round(sp.h * 1.6), kind: wp.kind, view: Math.round(Math.atan2(sp.nz, sp.nx) * 180 / Math.PI) - 18 });
    } catch (e) { log(`climbers: failed (${e.message})`); }
  }
  // ---- water: translucent surfaces + water boxes
  const waterBoxes = [];
  let waterTris = 0;
  // the LOD distance of water and quays (x256 units; 0 = off): coarse stand-ins beyond it (wf_, qf_)
  const farLod = detail.waterFarLod ?? 30;
  // rivers, canals, lakes, streams (water.js): moving ripples, colour by character and depth
  const waterBuilt = buildWater(scene, P, { light, chunkSize, chunkOf, addTri, mat, textures, chunks, detail, log, V, facingV });
  waterTris += waterBuilt.tris;
  if (P.lakes.some((L) => L.sea)) textures.set('water0', waterTexture());
  for (const L of P.lakes) {
    // (the sea; the other water: buildWater above) the photo's water colour, a ripple texture repeating every ~4 m
    const wc = L.sea ? (waterColor(scene, L.ring.map(([x, z]) => [x * P.mpu, z * P.mpu])) || [46, 92, 104]) : null;
    if (!L.sea) { waterBoxes.push(...lakeBoxes(L, Math.max(1, Math.floor(38 / Math.max(1, P.lakes.length))))); continue; }
    // the sea: more opaque, coloured per vertex from the photo (turquoise shallows, deep blue), surf at the shore
    const mk = L.sea ? mat('sea', { tex: 'water0', layer: LAYER.TRANSPARENT, combine: 'TEX_SHADE_PA', prim: [255, 255, 255, 226], cms: 0, cmt: 0, cull: true })
      : mat('water', { tex: 'water0', layer: LAYER.TRANSPARENT, combine: 'TEX_SHADE_PA', prim: [255, 255, 255, 196], cms: 0, cmt: 0, cull: true });
    const seaCol = L.sea ? seaColorer(scene, P, L, wc, light) : null;
    const rep = chunkSize / Math.max(1, Math.round(chunkSize / (4 * P.U)));
    const { pts, tris } = triangulate(L.ring, L.holes);
    for (const tr of tris) {
      const poly = tr.map((i) => [pts[i][0], pts[i][1]]);
      // split big triangles per chunk-size grid so culling works
      const [x0, z0, x1, z1] = bounds(poly);
      const step = chunkSize;
      for (let gz = Math.floor(z0 / step) * step; gz < z1; gz += step) for (let gx = Math.floor(x0 / step) * step; gx < x1; gx += step) {
        const piece = clipRect(poly, gx, gz, gx + step, gz + step);
        if (piece.length < 3) continue;
        // a finer grid (so the colour can vary: a light rim of foam along the shore, deeper water
        // darker and bluer, slow patches of sky reflection)
        const g2 = detail.waterGrid ?? 1200;
        const cell = (cx0, cz0, cx1, cz1, depth) => {
          const sub = clipRect(piece, cx0, cz0, cx1, cz1);
          if (sub.length < 3) return;
          // near the shore of the sea: finer cells so the surf bands show
          if (seaCol && depth < 2 && cx1 - cx0 > 320) {
            const dc = L.sampleDist((cx0 + cx1) / 2, (cz0 + cz1) / 2);
            if (dc < (cx1 - cx0) * 0.75 + 700) {
              const hx = (cx0 + cx1) / 2, hz = (cz0 + cz1) / 2;
              cell(cx0, cz0, hx, hz, depth + 1); cell(hx, cz0, cx1, hz, depth + 1); cell(cx0, hz, hx, cz1, depth + 1); cell(hx, hz, cx1, cz1, depth + 1);
              return;
            }
          }
          const vs = sub.map(([x, z]) => { const xr = Math.round(x), zr = Math.round(z), c = seaCol ? seaCol(xr, zr) : waterVertex(L, xr, zr, wc); return V(xr, L.level, zr, ((xr - gx) / rep) * 32, ((zr - gz) / rep) * 32, c[0], c[1], c[2], 255); });
          for (let k = 1; k + 1 < vs.length; k++) {
            const tri = facingV([vs[0], vs[k], vs[k + 1]], [0, 1, 0]);
            if (tri) { addTri(`w_${chunkOf((gx + step / 2), (gz + step / 2))}`, LAYER.TRANSPARENT, farLod, mk, tri); waterTris++; }
          }
        };
        for (let sz = gz; sz < gz + step; sz += g2) for (let sx = gx; sx < gx + step; sx += g2) cell(sx, sz, Math.min(gx + step, sx + g2), Math.min(gz + step, sz + g2), 0);
        // the far version (beyond farLod x 256 units): the piece itself as one fan, its corners coloured the same way
        // (no colour grid, no surf bands: the fog is thick there)
        if (farLod) {
          const wname = `wf_${chunkOf((gx + step / 2), (gz + step / 2))}`;
          const vs = piece.map(([x, z]) => { const xr = Math.round(x), zr = Math.round(z), c = seaCol ? seaCol(xr, zr) : waterVertex(L, xr, zr, wc); return V(xr, L.level, zr, ((xr - gx) / rep) * 32, ((zr - gz) / rep) * 32, c[0], c[1], c[2], 255); });
          for (let k = 1; k + 1 < vs.length; k++) {
            const tri = facingV([vs[0], vs[k], vs[k + 1]], [0, 1, 0]);
            if (tri) { addTri(wname, LAYER.TRANSPARENT, 0, mk, tri); chunks.get(wname).lodNear = farLod; }
          }
        }
      }
    }
    // boxes: rows of the lake raster merged into rectangles (SM64 loads at most 20)
    waterBoxes.push(...lakeBoxes(L, Math.max(1, Math.floor(38 / Math.max(1, P.lakes.length)))));
  }
  // (the base reads up to 40)
  waterBoxes.length = Math.min(waterBoxes.length, 40);

  // ---- quay walls (quays.js): granite walls with steps where the town meets the water
  let quayStats = null;
  if (G && P.lakes.length && !detail.noQuays) {
    const URBAN = new Set([MATS.QUAY, MATS.SIDEWALK, MATS.PLAZA, MATS.ASPHALT, MATS.KERB, MATS.COBBLE, MATS.MARK, MATS.MANHOLE]);
    const qm = mat('quay', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
    quayStats = buildQuays(P, P.lakes, {
      urbanAt: (x, z) => URBAN.has(G.materialAt(x * P.mpu, z * P.mpu)) && !inAnyBuilding(x, z, 20),
      openAt: (x, z) => !inAnyBuilding(x, z, 20), wallOff: minCell * 1.1, groundY: meshY, light, country: regionOf(scene).country, lat: regionOf(scene).lat, lon: regionOf(scene).lon, textures, mat,
      emit: (tri, mk = qm, small = false) => { const cx = (tri[0].x + tri[1].x + tri[2].x) / 3, cz = (tri[0].z + tri[1].z + tri[2].z) / 3; addTri(small ? `qd_${chunkOf(cx, cz)}` : `q_${chunkOf(cx, cz)}`, LAYER.OPAQUE, small ? (detail.quayDetailLod ?? 10) : farLod, mk, tri); },
      collide: (tri, kind) => collision.push({ tri, type: 0, kind }),
    });
    // the far version: one quad per wall piece, one ramp per flight of steps (no collision: the near one has it)
    if (farLod) {
      buildQuays(P, P.lakes, {
        urbanAt: (x, z) => URBAN.has(G.materialAt(x * P.mpu, z * P.mpu)) && !inAnyBuilding(x, z, 20),
        openAt: (x, z) => !inAnyBuilding(x, z, 20), wallOff: minCell * 1.1, groundY: meshY, light, far: true, country: regionOf(scene).country, lat: regionOf(scene).lat, lon: regionOf(scene).lon,
        emit: (tri) => { const cx = (tri[0].x + tri[1].x + tri[2].x) / 3, cz = (tri[0].z + tri[1].z + tri[2].z) / 3, n = `qf_${chunkOf(cx, cz)}`; addTri(n, LAYER.OPAQUE, 0, qm, tri); chunks.get(n).lodNear = farLod; },
        collide: () => {},
      });
    }
    // boats moored along the quays (boats.js): the hull in the water, clear of bridges and steps
    // (not on alpine torrents: Zermatt's Vispa is no place for a barge)
    if (quayStats.moor && quayStats.moor.length && detail.boats !== false && !regionOf(scene).alpine) {
      const R = regionOf(scene);
      const bm = mat('boat', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
      const spots = quayStats.moor.map((m) => ({ ...m, fits: (cx, cz, hl, hb, ux, uz) => [[0, 0], [hl, hb], [hl, -hb], [-hl, hb], [-hl, -hb], [hl * 1.15, 0], [-hl * 1.15, 0]].every(([a, b]) => {
        const x = cx + ux * a - uz * b, z = cz + uz * a + ux * b;
        return m.lake.mask(x, z) && m.lake.sampleDist(x, z) > 0.3 * P.U && !decks.some((d) => pointInPolygon(x, z, d.poly)) && P.height(x, z) < m.level - 0.9 * P.vscale;
      }) }));
      const bs = buildBoats(spots, { U: P.U, vs: P.vscale, light, country: R.country, lat: R.lat, lon: R.lon, max: detail.maxBoats ?? 14,
        emit: (tri) => { const cx = (tri[0].x + tri[1].x + tri[2].x) / 3, cz = (tri[0].z + tri[1].z + tri[2].z) / 3; addTri(`qd_b${chunkOf(cx, cz)}`, LAYER.OPAQUE, detail.boatLod ?? 14, bm, tri); },
        collide: (tri, kind) => collision.push({ tri, type: 0, kind }) });
      log(`boats: ${bs.boats} (${bs.tris} triangles)`);
    }
    log(`quays: ${quayStats.walls} wall pieces, ${quayStats.stairs} flights of steps, ${quayStats.ladders} ladders, ${quayStats.bollards} bollards, ${quayStats.tris} triangles; samples ${JSON.stringify((quayStats.samples || []).slice(0, 4))}`);
  }

  // ---- level border: invisible walls facing inward
  const hx = Math.floor(P.W / 2), hz = Math.floor(P.H / 2);
  let maxTop = -Infinity;
  for (const b of blds) maxTop = Math.max(maxTop, b.ridge);
  const borderSegs = [[[-hx, -hz], [hx, -hz]], [[hx, -hz], [hx, hz]], [[hx, hz], [-hx, hz]], [[-hx, hz], [-hx, -hz]]];
  // (scene.openBorder: the core of a continuous world, docs/CONTINUOUS_WORLD.md: the world goes on past the rectangle,
  //  so no border walls, no skirt)
  for (const [p, q] of scene.openBorder ? [] : borderSegs) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.ceil(len / 1000);
    const inward = [-(p[0] + q[0]) / 2, 0, -(p[1] + q[1]) / 2];
    for (let k = 0; k < n; k++) {
      const a = [Math.round(p[0] + ((q[0] - p[0]) * k) / n), Math.round(p[1] + ((q[1] - p[1]) * k) / n)];
      const b = [Math.round(p[0] + ((q[0] - p[0]) * (k + 1)) / n), Math.round(p[1] + ((q[1] - p[1]) * (k + 1)) / n)];
      let gmin = Infinity, gmax = -Infinity;
      for (let s = 0; s <= 8; s++) { const g = P.height(a[0] + ((b[0] - a[0]) * s) / 8, a[1] + ((b[1] - a[1]) * s) / 8); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
      const near = blds.filter((bb) => Math.min(Math.abs(bb.x0 + hx), Math.abs(hx - bb.x1), Math.abs(bb.z0 + hz), Math.abs(hz - bb.z1)) < 2500).reduce((m, bb) => Math.max(m, bb.ridge), -Infinity);
      const yb = Math.round(gmin - 600), yt = Math.round(Math.max(gmax, near) + 2500);
      for (let y = yb; y < yt; y += 2000) {
        const y1 = Math.min(yt, y + 2000);
        const quad = [[a[0], y, a[1]], [b[0], y, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]];
        collision.push({ tri: facing([quad[0], quad[1], quad[2]], inward), type: 0, kind: 'border' });
        collision.push({ tri: facing([quad[0], quad[2], quad[3]], inward), type: 0, kind: 'border' });
      }
    }
  }
  // the edge of the world drawn as a skirt going down (so the ground has no paper-thin rim)
  for (const [p, q] of scene.openBorder ? [] : borderSegs) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.ceil(len / 600);
    const outward = [(p[0] + q[0]) / 2, 0, (p[1] + q[1]) / 2];
    for (let k = 0; k < n; k++) {
      const a = [Math.round(p[0] + ((q[0] - p[0]) * k) / n), Math.round(p[1] + ((q[1] - p[1]) * k) / n)];
      const b = [Math.round(p[0] + ((q[0] - p[0]) * (k + 1)) / n), Math.round(p[1] + ((q[1] - p[1]) * (k + 1)) / n)];
      const ya = Math.round(P.height(a[0], a[1])), yb2 = Math.round(P.height(b[0], b[1]));
      const mk = mat('skirt', { tex: null, layer: LAYER.OPAQUE, combine: 'SHADE_PA', prim: [255, 255, 255, 255], cull: true });
      const A = V(a[0], ya, a[1], 0, 0, 92, 80, 64, 255), B = V(b[0], yb2, b[1], 0, 0, 92, 80, 64, 255);
      const C = V(b[0], yb2 - 1200, b[1], 0, 0, 40, 34, 28, 255), D = V(a[0], ya - 1200, a[1], 0, 0, 40, 34, 28, 255);
      const cname = `gs_${chunkOf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)}`;
      for (const tri of [[A, B, C], [A, C, D]]) { const t2 = facingV(tri, outward); if (t2) addTri(cname, LAYER.OPAQUE, 0, mk, t2); }
    }
  }

  // ---- spawn + objects
  const objects = [];
  // the height of the drawn ground (the same triangles as the collision), not the smooth function
  const terrainY = (x, z) => {
    const i = Math.max(0, Math.min(nx / K - 1, tileIndex(meshTiles.xs, x))), j = Math.max(0, Math.min(nz / K - 1, tileIndex(meshTiles.zs, z)));
    for (const [a, b, c] of meshTiles.at(i, j).tris) {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (!d) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return Math.round(l1 * a[1] + l2 * b[1] + l3 * c[1]);
    }
    return Math.round(P.height(x, z));
  };
  // (decks in a coarse grid by their bounds: the planes' run search asks the ground ~10^8 times in a big core)
  const DG = 4096, deckGrid = new Map();
  for (const d of decks) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of d.poly) x0 = Math.min(x0, x), z0 = Math.min(z0, z), x1 = Math.max(x1, x), z1 = Math.max(z1, z);
    d.bb = [x0, z0, x1, z1];
    for (let i = Math.floor(x0 / DG); i <= Math.floor(x1 / DG); i++) for (let j = Math.floor(z0 / DG); j <= Math.floor(z1 / DG); j++) {
      const k = i * 65536 + j; if (!deckGrid.has(k)) deckGrid.set(k, []); deckGrid.get(k).push(d);
    }
  }
  const deckAt = (x, z) => {
    const L = deckGrid.get(Math.floor(x / DG) * 65536 + Math.floor(z / DG));
    if (L) for (const d of L) if (x >= d.bb[0] && x <= d.bb[2] && z >= d.bb[1] && z <= d.bb[3] && pointInPolygon(x, z, d.poly)) return d.plane(x, z);
    return null;
  };
  const groundY = (x, z) => { const d = deckAt(x, z); const g = terrainY(x, z); return d !== null && d > g ? d : g; };
  const freeSpot = (x, z) => {
    // nearest spot not in a building / lake, spiralling out
    for (let r = 0; r < 6000; r += 60) {
      for (let a = 0; a < (r ? 16 : 1); a++) {
        const px = x + Math.cos((a / 16) * Math.PI * 2) * r, pz = z + Math.sin((a / 16) * Math.PI * 2) * r;
        if (Math.abs(px) > hx - 200 || Math.abs(pz) > hz - 200) continue;
        if (!inAnyBuilding(px, pz, 120) && (deckAt(px, pz) !== null || !P.lakes.some((L) => L.mask(px, pz)))) return [px, pz];
      }
    }
    return [x, z];
  };
  const sp = scene.spawn || { x: 0, z: 0, yaw: 0 };
  const [spx0, spz0] = freeSpot(sp.x * P.U, sp.z * P.U);
  // the first view must be clear (spawnview.js, bug A-003): no tree crown, bush, prop or wall between Mario and the
  // camera's resting point behind him -- else the yaw turns or the spawn moves to the nearest clear spot
  const okSpot = (px, pz) => Math.abs(px) <= hx - 200 && Math.abs(pz) <= hz - 200 && !inAnyBuilding(px, pz, 120) && (deckAt(px, pz) !== null || !P.lakes.some((L) => L.mask(px, pz)));
  // (the parked cars are objects, not chunks: placed first, they count as blockers too -- 250 units round, 170 high)
  const carObjs = (cars ? scene.carSpots || [] : []).slice(0, 6).map((c) => { const [x, z] = freeSpot(c.x * P.U, c.z * P.U); return { x, z, y: groundY(x, z), yaw: yawUnits(c.yaw || 0) }; });
  const sv = pickSpawn({ chunks, x: spx0, z: spz0, yaw: yawUnits(sp.yaw || 0), groundY, okSpot, extras: carObjs.map((c, i) => ({ x: c.x, z: c.z, r: 250, y0: c.y, y1: c.y + 170, label: `car${i}` })) });
  const spx = sv.x, spz = sv.z;
  const spawn = { x: Math.round(spx), z: Math.round(spz), y: groundY(spx, spz), yaw: sv.yaw };
  const spawnView = { ok: sv.ok, moved: sv.moved, turn: sv.turn, blockers: sv.blockers.map((b) => b.chunk).slice(0, 6), tested: sv.tested };
  if (sv.blockers.length || !sv.ok) log(`spawn view: ${sv.blockers.length ? `blocked by ${sv.blockers.map((b) => b.chunk).slice(0, 6).join(', ')}` : 'clear'} -> ${sv.ok ? `clear after ${sv.moved ? `a move of ${sv.moved} units and ` : ''}a turn of ${sv.turn} degrees` : 'NO clear spot found'} (${sv.tested} tried, ${sv.triangles} triangles near)`);

  for (const c of carObjs) objects.push({ type: OBJ.CAR, x: c.x, y: c.y, z: c.z, yaw: c.yaw, param: objects.length % 4 });
  // the planes' spots (planes.js; e64_plane.c): airfields, open ground, wide roads, else near the spawn
  const planes = detail.noPlanes ? [] : placePlanes({ scene, U: P.U, W: P.W, H: P.H, mpu: P.mpu, groundY, blds, lakes: P.lakes, spawn,
    trees: builtTrees.map((t) => ({ x: t.x * P.U, z: t.z * P.U, radius: Math.max(200, t.rU || 0, (t.hU || 0) * 0.45) })),
    solid: lmSolids.length > 0 ? (x, z) => inLandmark(x, z, 0) : null, landmarks: lmOut, log,
    // (everything else the jet can hit: props, hedges, rocks, car models, railings, trunks, bridges -- bug A-013)
    obstacles: collision.filter((c) => c.kind !== 'ground' && c.kind !== 'border').map((c) => c.tri),
    solids: carObjs.map((c) => ({ x: c.x, z: c.z, r: 260, top: c.y + 180 })), // (the drivable cars are objects)
    waterBoxes, // (the game's water is its boxes: a box can reach past the lake's outline, over a quay or a road's end)
    keepClear: (x, z) => corridorDistance(spawn, x, z) > 750 }); // (a parked jet's wing is ~600 units from its spot: not in the first view)
  // which roofs Mario can reach: a jump of <= STEP from the ground next to it, or from a roof next to it
  // (bounding boxes <= GAP apart), chained
  const STEP = 450, GAP = 260;
  const roofOK = blds.map((b) => roofSpot(b).clearance > 70);
  const reach = new Uint8Array(blds.length);
  const queue = [];
  blds.forEach((b, i) => { if (roofOK[i] && b.top - b.gmax <= STEP) { reach[i] = 1; queue.push(i); } });
  while (queue.length) {
    const i = queue.shift(), a = blds[i];
    blds.forEach((b, j) => {
      if (reach[j] || !roofOK[j]) return;
      const gx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1), gz = Math.max(0, b.z0 - a.z1, a.z0 - b.z1);
      if (Math.hypot(gx, gz) <= GAP && b.top - a.top <= STEP) { reach[j] = 1; queue.push(j); }
    });
  }
  const reachable = blds.filter((_, i) => reach[i]);
  const byHeight = blds.slice().sort((a, b) => b.ridge - a.ridge);
  const starB = reachable.slice().sort((a, b) => b.top - a.top)[0];
  if (starB && starB.top - starB.gmax > 200) {
    const s = roofSpot(starB);
    objects.push({ type: OBJ.STAR, x: s.x, y: s.y + 160, z: s.z, yaw: 0, param: 0 });
    log(`star on the highest reachable roof: ${Math.round(starB.top - starB.gmax)} units up (${reachable.length} of ${blds.length} roofs reachable)`);
  } else {
    // nothing to climb: over the ground at the foot of the tallest building (a double jump)
    const b = byHeight[0];
    const [x, z] = b ? freeSpot(b.x1 + 300, b.cz) : freeSpot(spx + 1500, spz);
    objects.push({ type: OBJ.STAR, x, y: groundY(x, z) + 330, z, yaw: 0, param: 0 });
    log('star: no reachable roof, placed by the tallest building');
  }
  // red coins: reachable roofs spread over the level, then landmarks on the ground
  const reds = pickSpread(reachable.filter((b) => b !== starB && b.top - b.gmax > 120).map((b) => { const s = roofSpot(b); return { x: s.x, z: s.z, y: s.y + 60 }; }), [spawn], 5, 2000);
  for (const L of P.lakes) if (reds.length < 8) { const c = lakeCentre(L); reds.push({ x: c[0], z: c[1], y: groundY(c[0], c[1]) + 120 }); }
  while (reds.length < 8) {
    const a = reds.length * 2.4;
    const [x, z] = freeSpot(spx + Math.cos(a) * hx * 0.5, spz + Math.sin(a) * hz * 0.5);
    reds.push({ x, z, y: groundY(x, z) + 60 });
  }
  for (const r of reds.slice(0, 8)) objects.push({ type: OBJ.RED_COIN, x: r.x, y: r.y, z: r.z, yaw: 0, param: 1 });
  // where the red coins' star appears: an open spot between the red coins, away from the spawn
  {
    const cx = reds.reduce((a, r) => a + r.x, 0) / reds.length, cz = reds.reduce((a, r) => a + r.z, 0) / reds.length;
    const away = Math.hypot(cx - spx, cz - spz) < 1500 ? [cx + 1500, cz] : [cx, cz];
    const [x, z] = freeSpot(away[0], away[1]);
    objects.push({ type: OBJ.RED_COIN_STAR, x, y: groundY(x, z) + 250, z, yaw: 0, param: 1 });
  }
  // coin lines along roads
  const lines = [];
  const roads = (scene.roads || []).filter((r) => r.points && r.points.length >= 2 && !/footway|path|steps|service/.test(r.kind || ''));
  roads.sort((a, b) => roadLen(b) - roadLen(a));
  for (const r of roads) {
    if (lines.length >= 14) break;
    const pts = r.points.map(([x, z]) => [x * P.U, z * P.U]);
    const total = roadLen({ points: pts });
    if (total < 1200) continue;
    for (let d = 800; d + 600 < total && lines.length < 14; d += 3500) {
      const line = [];
      for (let k = 0; k < 5; k++) {
        const p = along(pts, d + k * 140);
        if (!p || Math.abs(p[0]) > hx - 100 || Math.abs(p[1]) > hz - 100 || inAnyBuilding(p[0], p[1], 60)) break;
        line.push(p);
      }
      if (line.length === 5 && !lines.some((l) => Math.hypot(l[0][0] - line[0][0], l[0][1] - line[0][1]) < 1500)) lines.push(line);
    }
  }
  for (const l of lines) for (const [x, z] of l) objects.push({ type: OBJ.COIN, x, y: groundY(x, z) + 40, z, yaw: 0, param: 0 });
  // a ring of coins around the spawn plaza and the tallest building's foot
  const rings = [[spx, spz, 500]];
  if (byHeight.length) { const b = byHeight[0]; const [x, z] = freeSpot(b.x1 + 400, b.cz); rings.push([x, z, 300]); }
  for (const [cx, cz, rr] of rings) {
    for (let k = 0; k < 8; k++) {
      const x = cx + Math.cos((k / 8) * Math.PI * 2) * rr, z = cz + Math.sin((k / 8) * Math.PI * 2) * rr;
      if (Math.abs(x) > hx - 100 || Math.abs(z) > hz - 100 || inAnyBuilding(x, z, 60)) continue;
      objects.push({ type: OBJ.COIN, x, y: groundY(x, z) + 40, z, yaw: 0, param: 0 });
    }
  }
  // 1-ups: on the second-tallest roof, in a courtyard, at the bottom of a lake
  const ones = [];
  if (byHeight.length > 1) { const s = roofSpot(byHeight[1]); ones.push({ x: s.x, z: s.z, y: s.y + 60 }); }
  const court = blds.find((b) => b.holes.length);
  if (court) { const h = court.holes[0]; const c = h.reduce((a, p) => [a[0] + p[0] / h.length, a[1] + p[1] / h.length], [0, 0]); ones.push({ x: c[0], z: c[1], y: groundY(c[0], c[1]) + 60 }); }
  for (const L of P.lakes.slice(0, 1)) { const c = lakeCentre(L); ones.push({ x: c[0] + 150, z: c[1], y: groundY(c[0] + 150, c[1]) + 60 }); }
  for (const o of ones.slice(0, 3)) objects.push({ type: OBJ.ONE_UP, x: o.x, y: o.y, z: o.z, yaw: 0, param: 0 });
  // the Little St. James temple's door (the base's e64_temple.c: it opens on the temple easter egg): the landmark's
  // 'door' spot (the threshold's middle on the facade) and 'door_out' (a metre out: the way it faces); param = units
  // per metre (the leaves' scale)
  for (const l of lmOut) {
    const d = l.spots.find((s) => s.kind === 'door'), o = l.spots.find((s) => s.kind === 'door_out');
    // (a seamless world's objects are stored relative to their region: any position; a plain level's in s16)
    if (!d || !o || (!scene.world && (Math.abs(d.p[0]) > 32000 || Math.abs(d.p[2]) > 32000))) continue;
    const yaw = Math.round((Math.atan2(o.p[0] - d.p[0], o.p[2] - d.p[2]) * 32768) / Math.PI);
    objects.push({ type: OBJ.TEMPLE_DOOR, x: d.p[0], y: d.p[1], z: d.p[2], yaw: ((yaw + 32768) & 0xffff) - 32768, param: Math.round(P.U) });
    log(`temple door: ${l.id} at ${d.p.join(' ')}, yaw ${yaw}`);
  }

  // ---- street life (life.js; the base's e64_life.c): where people walk, cars drive, pigeons and gulls are
  let life = null;
  if (!detail.noLife) {
    try {
      life = buildLife({ G, P, scene, groundY, collision, inLake: (x, z) => P.lakes.some((L) => L.mask(x, z)), inBuilding: (x, z) => inAnyBuilding(x, z, 0), border: [hx, hz],
        benches: lampSpots.filter((sp) => sp.type === 'bench'), log, cars: cars && !detail.noTraffic });
      const lc = checkLife(life, { scene, U: P.U, groundY, collision, inBuilding: (x, z) => inAnyBuilding(x, z, 0) });
      life.stats.check = lc.problems.length + (lc.problems.more || 0);
      for (const p of lc.problems) log(`warning: life check: ${p}`);
    } catch (e) { log(`warning: life: ${e.message}`); life = null; }
  }
  if (!coins) for (let i = objects.length - 1; i >= 0; i--) if (objects[i].type !== OBJ.CAR && objects[i].type !== OBJ.TEMPLE_DOOR) objects.splice(i, 1);
  if (!wantObjects) objects.length = 0;
  if (objectTypes) for (let i = objects.length - 1; i >= 0; i--) if (!objectTypes.includes(objects[i].type)) objects.splice(i, 1);
  // ---- the sky (SM64's skybox renderer) and the fog colour that matches its horizon
  const sky = detail.noSky ? null : makeSky(scene, light, { lib: library, name: detail.sky || null, scale: detail.skyScale || 1 });
  if (sky) log(`sky: ${sky.source}, ${sky.tiles.size} textures, fog ${sky.fog}, ${sky.ms} ms`);
  if (sky) for (const [label, t] of sky.tiles) textures.set(label, t);

  // textures no drawn material uses (the coarse ground in 'only' mode) are dropped
  if (hiMode === 'only') {
    const used = new Set();
    for (const c of chunks.values()) for (const mk of c.groups.keys()) { const m = materials.get(mk); if (m) { used.add(m.tex); used.add(m.pal || `${m.tex}_pal`); used.add(m.detail); } }
    for (const l of [...textures.keys()]) if (/^g[tpd]_/.test(l) && !used.has(l)) textures.delete(l);
  }
  // A wall lying in the level border's plane and facing OUT of the level (the cut side of a building the
  // rectangle clips) fights the border wall behind it: SM64 pushes Mario to a wall's front side from up to
  // 50 units behind, so it could push him out through the border (found at Stephansplatz). The border wall
  // already closes that side, so such walls keep their looks but get no collision.
  {
    let dropped = 0;
    for (let i = collision.length - 1; i >= 0; i--) {
      const c = collision[i];
      if (c.kind === 'border') continue;
      const t = c.tri;
      const nx = (t[1][1] - t[0][1]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][1] - t[0][1]);
      const ny = (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]) - (t[1][0] - t[0][0]) * (t[2][2] - t[0][2]);
      const nz = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]);
      const ln = Math.hypot(nx, ny, nz) || 1;
      // anything reaching past the border (awnings / balconies on fronts facing out of the map) is
      // unreachable behind the border wall: drawn, but no collision. Floors are cut at the border instead: a
      // roof triangle reaching across the edge took its part inside the level with it (a visible roof Mario fell
      // through into the building under it: Hamburg's walls_ok 5/6, a kick probe inside such a building)
      if (t.some((p) => Math.abs(p[0]) > hx + 3 || Math.abs(p[2]) > hz + 3)) {
        collision.splice(i, 1);
        const inner = Math.abs(ny / ln) > 0.01 ? clipToRect3(t, hx, hz) : [];
        if (inner.length) { for (const q of inner) collision.push({ ...c, tri: q }); } else dropped++;
        continue;
      }
      if (Math.abs(ny / ln) > 0.01) continue; // only walls
      // facing out of the level and closer to the border than Mario is wide (100): he can never stand in
      // that slot, and a wall there pushes him into the border wall (wedged through it, found at a corner
      // building 10-15 units inside the Stephansplatz border)
      const ux = nx / ln, uz = nz / ln, NEAR = 100;
      const outward =
        (t.every((p) => p[0] >= hx - NEAR) && ux > 0.7) || (t.every((p) => p[0] <= -hx + NEAR) && ux < -0.7) ||
        (t.every((p) => p[2] >= hz - NEAR) && uz > 0.7) || (t.every((p) => p[2] <= -hz + NEAR) && uz < -0.7);
      if (outward && !scene.openBorder && !(typeof process !== 'undefined' && process.env?.E64_TEST_KEEP_BORDER_WALLS)) { collision.splice(i, 1); dropped++; }
    }
    if (dropped) log(`border: ${dropped} outward-facing wall triangles on the level edge get no collision`);
  }
  // the landmarks' suite cameras (tests/world/landmark_shots.py): street, close, mid, overview, each chosen by what
  // it sees (lmcams.js: the model ray-cast into a small picture past buildings, terrain and tree crowns, aimed at
  // the visible mass; long bridges / groups / area models: only their parts inside the rectangle and the view
  // distance count)
  for (const l of lmOut) {
    const pl = landmarks.find((p) => p.id === l.id);
    const tV = Date.now();
    l.views = planViews(l, pl, { U: P.U, W: P.W, H: P.H, toY: P.toY, meshY, blds, trees: builtTrees, canopy: collision.filter((c) => c.kind === 'forest').map((c) => c.tri), lakes: P.lakes, inAnyBuilding, border: [Math.floor(P.W / 2) - 2, Math.floor(P.H / 2) - 2], viewDistance: detail.viewDistance ?? 20000 });
    log(`landmark views ${l.id}: ${Object.entries(l.views).map(([k, v]) => `${k} ${Math.round(v.cover * 100)} %`).join(', ')} of the picture (${Date.now() - tV} ms)`);
    for (const [k, v] of Object.entries(l.views)) if (v.cover < LM_VIEW_MIN_COVER) log(`warning: landmark ${l.id} ${k} view sees only ${Math.round(v.cover * 100)} % of the picture as the model`);
  }
  const stats = {
    skyTiles: sky ? sky.tiles.size : 0,
    y0: P.y0, hmin: P.hmin, vscale: P.vscale, // (the vertical mapping: a continuous world's outer regions match it)
    tiles: nx * nz, tileFmt: detail.tileFmt, terrainTol: tol, texelUnits: tex, texelMeters: tex * P.mpu, groundTris, wallTris, roofTris, treeTris, propTris, waterTris, bridgeTris,
    buildings: blds.length, sharedWallsCut: bstats.sharedCut, trees: keepTrees.length, lakes: P.lakes.length, waterBoxes: waterBoxes.length,
    collisionTris: collision.length, objects: objects.length, life: life ? life.stats : null, landmarkTris: lmTris, landmarks: lmOut.length, spawnView, hiTiles, hiTris, hiTexBytes: hiBytes, street: streetStats, quays: quayStats, signs: signStats, propkit: propkitStats,
  };
  return {
    // (scene: the one compiled -- the island included; ground: ground.js's raster: the map (minimap.js) reads both)
    scene, ground: G,
    P, tiling, meshTiles, textures, materials, chunks, collision, objects, waterBoxes, scrolls: waterBuilt.scrolls, spawn, stats, light, life, landmarks: lmOut, signs: model_signs, propkit: model_propkit, cars: model_cars, trees: builtTrees, vegExtras, planes,
    sky: sky ? { list: sky.list, sky2: sky.sky2, fog: sky.fog, zenith: sky.zenith } : null,
    // the view: long and clear (soft haze from ~40 % of the distance, complete just before the culling);
    // blob.js takes these as defaults (A9 / G7), fog positions on the base's depth scale
    view: (() => {
      const vd = detail.viewDistance ?? 20000, fp = (d, n = 100, f = 32000) => Math.round(500 * ((f + n) / (f - n) - (2 * f * n) / ((f - n) * Math.max(n + 1, d)) + 1));
      return { viewDistance: vd, fogNear: fp(vd * (detail.fogStart ?? 0.45)), fogFar: Math.min(1000, fp(vd * 0.84)) };
    })(),
    terrainSound: blds.length > 30 ? 1 : 0,
    // (the tall ones for the skyline: seen past the draw window, skyline.js)
    skylineBuildings: blds.filter((b) => b.hM >= 30).map((b) => ({ outer: b.outer, bottom: b.bottom, top: b.top, hM: b.hM, wall: b.src.wallColor, roof: b.src.roofColor })),
    extent: Math.max(hx, hz),
    border: [hx, hz],
  };
}

// the water's vertex colour: foam-light right at the shore, the photo colour, darker and bluer where
// deep, slow patches of brighter sky reflection
// sea colour per vertex: the photo's water colour around the vertex (shallows turquoise, deep water dark),
// a clear-water fallback where the imagery is grey (open ocean tiles), deeper = darker and bluer, the surf:
// a white band right at the beach and a fainter breaking crest a few metres out, broken up along the shore
const seaSamplers = new WeakMap();
function seaColorer(scene, P, L, wc, light) {
  const S = balancedSampler(scene);
  const U = P.U;
  const tropical = (regionOf(scene).climate || {}).temp > 18;
  const deepC = tropical ? [18, 86, 132] : [24, 62, 86], shallowC = tropical ? [64, 196, 196] : [70, 130, 130];
  const sky = light.sky.zenith;
  return (x, z) => {
    const d = Math.max(0, L.sampleDist(x, z)) / U; // metres from the shore
    const p = S.sample(P.imgX(x), P.imgZ(z), 6 * (P.img.width / P.w));
    const mx = Math.max(...p), mn = Math.min(...p), sat = mx ? (mx - mn) / mx : 0;
    // the expected colour by depth (sandy shallows within ~25 m)
    const sh = Math.max(0, Math.min(1, 1 - d / 28));
    let c = deepC.map((v, k) => v + (shallowC[k] - v) * sh * sh);
    if (sat > 0.12 && p[2] > p[0]) c = c.map((v, k) => v * 0.35 + p[k] * 1.05 * 0.65); // the photo's own sea
    c = c.map((v, k) => v * 0.88 + sky[k] * 0.12);
    // surf
    const n = Math.sin(x * 0.011 + z * 0.007) * 0.5 + Math.sin(x * 0.0043 - z * 0.0091 + 1.7) * 0.5;
    const band = (c0, wd) => Math.max(0, 1 - Math.abs(d - c0) / wd);
    // (and wherever the photo shows white water: the real surf zone)
    const white = Math.max(0, Math.min(1, ((p[0] + p[1] + p[2]) / 3 - 175) / 50)) * (sat < 0.2 ? 1 : 0) * (d < 60 ? 1 : 0);
    const foam = Math.max(band(0.3, 1.6) * 0.95, band(4.5 + n * 1.2, 1.3) * (0.45 + 0.35 * n), band(9 + n * 2, 1.2) * 0.25 * (n > 0 ? 1 : 0), white * (0.55 + 0.3 * n));
    return c.map((v, k) => Math.max(0, Math.min(255, v + ([238, 246, 248][k] - v) * Math.min(1, foam))));
  };
}

function waterVertex(L, x, z, wc) {
  const d = Math.max(0, L.sampleDist(x, z));
  const foam = Math.max(0, 1 - d / 70);
  const deep = Math.min(1, d / 1500);
  const n = Math.sin(x * 0.0021 + z * 0.0013) * Math.sin(z * 0.0017 - x * 0.0009);
  const refl = 1 + 0.08 * n;
  return wc.map((v, k) => {
    let c = v * (1 - 0.18 * deep) * refl + [0, 2, 10][k] * deep;
    c = c + ([236, 244, 246][k] - c) * foam * 0.75;
    return Math.max(0, Math.min(255, c));
  });
}

// Town ground within QUAY_D of the water: raised to the street level a little further inland (the
// mean height of the urban ground 10-16 m from the water around it, at most 2.5 m up). Wraps P.height.
function liftQuays(P, G, log) {
  const U = P.U, cell = U, nx = Math.ceil(P.W / cell) + 1, nz = Math.ceil(P.H / cell) + 1;
  const X0 = -P.W / 2, Z0 = -P.H / 2;
  const URBAN = new Set([MATS.QUAY, MATS.SIDEWALK, MATS.PLAZA, MATS.ASPHALT, MATS.KERB, MATS.COBBLE, MATS.MARK, MATS.MANHOLE, MATS.ROOF]);
  const water = new Uint8Array(nx * nz), urban = new Uint8Array(nx * nz);
  // (town water, prep.js: its banks are quays whatever their ground; within 18 m of it)
  const towns = P.lakes.filter((L) => L.town);
  const townNear = (x, z) => towns.some((L) => { const [a, b, c, d] = L.bbox, m = 18 * U; return x > a - m && x < c + m && z > b - m && z < d + m && L.sampleDist(x, z) <= 0 && distToLake(L, x, z) < m; });
  const distToLake = (L, x, z) => { for (const r of [3, 6, 10, 14, 18]) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; if (L.mask(x + Math.cos(a) * r * U, z + Math.sin(a) * r * U)) return r * U; } return Infinity; };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = X0 + i * cell, z = Z0 + j * cell;
    if (P.lakes.some((L) => L.mask(x, z))) water[j * nx + i] = 1;
    else if (URBAN.has(G.materialAt(x * P.mpu, z * P.mpu)) || townNear(x, z)) urban[j * nx + i] = 1;
  }
  // distance to the water (cells), chamfer
  const INF = 1e9, d = new Float32Array(nx * nz);
  for (let k = 0; k < d.length; k++) d[k] = water[k] ? 0 : INF;
  for (let pass = 0; pass < 2; pass++) {
    const fw = pass === 0;
    for (let jj = 0; jj < nz; jj++) for (let ii = 0; ii < nx; ii++) {
      const j = fw ? jj : nz - 1 - jj, i = fw ? ii : nx - 1 - ii, k = j * nx + i, s = fw ? -1 : 1;
      let v = d[k];
      if (i + s >= 0 && i + s < nx) v = Math.min(v, d[k + s] + 1);
      if (j + s >= 0 && j + s < nz) { v = Math.min(v, d[k + s * nx] + 1); if (i + s >= 0 && i + s < nx) v = Math.min(v, d[k + s * nx + s] + 1.414); if (i - s >= 0 && i - s < nx) v = Math.min(v, d[k + s * nx - s] + 1.414); }
      d[k] = v;
    }
  }
  const raw = P.height;
  // reference: urban ground 10..16 m from the water, averaged over ~20 m
  const R = 20, sum = new Float32Array(nx * nz), cnt = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (urban[k] && d[k] >= 10 && d[k] <= 16) { sum[k] = raw(X0 + i * cell, Z0 + j * cell); cnt[k] = 1; }
  }
  const box = (a) => { // separable box sum, radius R
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let j = 0; j < nz; j++) { let acc = 0; for (let i = -R; i < nx + R; i++) { if (i + R < nx && i + R >= 0) acc += a[j * nx + i + R]; if (i - R - 1 >= 0 && i - R - 1 < nx) acc -= a[j * nx + i - R - 1]; if (i >= 0 && i < nx) t[j * nx + i] = acc; } }
    for (let i = 0; i < nx; i++) { let acc = 0; for (let j = -R; j < nz + R; j++) { if (j + R < nz && j + R >= 0) acc += t[(j + R) * nx + i]; if (j - R - 1 >= 0 && j - R - 1 < nz) acc -= t[(j - R - 1) * nx + i]; if (j >= 0 && j < nz) o[j * nx + i] = acc; } }
    return o;
  };
  const S = box(sum), C = box(cnt);
  const lift = new Float32Array(nx * nz);
  let lifted = 0;
  // town water (prep.js): the quay stands at least ~1.1 m over the water (the DEM smooths a canal's banks down to it),
  // the ground rising to it over the 12 m behind the wall
  const FB = 1.1 * P.vscale;
  const townLevel = (x, z) => { let lv = -Infinity; for (const L of towns) { const [a, b, c, e] = L.bbox, m = 14 * U; if (x > a - m && x < c + m && z > b - m && z < e + m && distToLake(L, x, z) < m) lv = Math.max(lv, L.level); } return lv; };
  for (let k = 0; k < lift.length; k++) {
    if (water[k] || !urban[k] || d[k] >= 12) continue;
    const i = k % nx, j = (k - i) / nx;
    const x = X0 + i * cell, z = Z0 + j * cell;
    const h = raw(x, z), ref = C[k] >= 3 ? S[k] / C[k] : -Infinity;
    const tl = towns.length && d[k] < 12 ? townLevel(x, z) : -Infinity;
    const up = Math.min(2.5 * U, Math.max(ref - h, tl + FB - h));
    if (up > 4) { lift[k] = up * Math.min(1, (12 - d[k]) / 4); lifted++; }
  }
  if (!lifted) return;
  P.height = (x, z) => {
    const h = raw(x, z);
    const gx = (x - X0) / cell, gz = (z - Z0) / cell;
    const i = Math.max(0, Math.min(nx - 2, Math.floor(gx))), j = Math.max(0, Math.min(nz - 2, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - i)), fz = Math.max(0, Math.min(1, gz - j)), k = j * nx + i;
    const l = (lift[k] * (1 - fx) + lift[k + 1] * fx) * (1 - fz) + (lift[k + nx] * (1 - fx) + lift[k + nx + 1] * fx) * fz;
    // (never inside the water: the bilinear lift bled ~1 m into it and raised the bed in front of the walls)
    return l > 0 && P.lakes.some((L) => L.mask(x, z)) ? h : h + l;
  };
  log(`quays: ground lifted to the street level by the water on ${lifted} m2`);
}

// circles (metres: x, z, r) covering the landmarks' solid footprints, for placers that take an avoid list
function landmarkAvoid(landmarks) {
  const out = [];
  for (const pl of landmarks || []) for (const r of pl.solid) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of r) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    for (let z = z0; z <= z1 + 2; z += 3.5) for (let x = x0; x <= x1 + 2; x += 3.5) if (pointInPolygon(x, z, r)) out.push([x, z, 3]);
  }
  return out;
}

function V(x, y, z, s, t, r, g, b, a) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return { x, y, z, s, t, r: c(r), g: c(g), b: c(b), a };
}

function facingV(tri, dir) {
  const pos = tri.map((v) => [v.x, v.y, v.z]);
  const ax = pos[1][0] - pos[0][0], ay = pos[1][1] - pos[0][1], az = pos[1][2] - pos[0][2];
  const bx = pos[2][0] - pos[0][0], by = pos[2][1] - pos[0][1], bz = pos[2][2] - pos[0][2];
  const area = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
  if (area < 1) return null; // degenerate after rounding
  const n = sm64Normal(pos);
  return n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] >= 0 ? tri : [tri[0], tri[2], tri[1]];
}

function slopeLight(light, n) {
  const a = light.shade(n), b = light.groundSun;
  return Math.max(0.5, Math.min(1.08, (a[0] + a[1] + a[2]) / (b[0] + b[1] + b[2])));
}

function groundLight(n) {
  const d = Math.max(0, n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]);
  const flat = Math.max(0, SUN[1]);
  return 255 * Math.max(0.55, Math.min(1, 0.93 + 0.5 * (d - flat)));
}

// index of the interval of a sorted boundary list that holds v
function tileIndex(edges, v) {
  let lo = 0, hi = edges.length - 2;
  if (v < edges[0]) return -1;
  if (v > edges[edges.length - 1]) return edges.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (edges[m] <= v) lo = m; else hi = m - 1; }
  return lo;
}

// B gives yaw in radians, SM64's convention (0 faces +z)
const yawUnits = (rad) => (Math.round((rad * 65536) / (2 * Math.PI)) << 16) >> 16;

function roadLen(r) { let s = 0; for (let i = 0; i + 1 < r.points.length; i++) s += Math.hypot(r.points[i + 1][0] - r.points[i][0], r.points[i + 1][1] - r.points[i][1]); return s; }
function along(pts, d) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (d <= l) return [pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * d) / l, pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * d) / l];
    d -= l;
  }
  return null;
}

// greedy farthest-point picking
function pickSpread(cands, avoid, n, minDist) {
  const out = [];
  const pool = cands.slice();
  while (out.length < n && pool.length) {
    let bi = -1, bd = -1;
    pool.forEach((c, i) => {
      const d = Math.min(...[...out, ...avoid].map((o) => Math.hypot(o.x - c.x, o.z - c.z)), 1e9);
      if (d > bd) { bd = d; bi = i; }
    });
    if (bd < minDist && out.length >= 3) break;
    out.push(pool.splice(bi, 1)[0]);
  }
  return out;
}

function lakeCentre(L) {
  let best = [L.ring[0][0], L.ring[0][1]], bd = -1;
  const [x0, z0, x1, z1] = L.bbox;
  for (let j = 1; j < 16; j++) for (let i = 1; i < 16; i++) {
    const x = x0 + ((x1 - x0) * i) / 16, z = z0 + ((z1 - z0) * j) / 16;
    const d = L.sampleDist(x, z);
    if (d > bd && L.mask(x, z)) { bd = d; best = [x, z]; }
  }
  return best;
}

// The lake as up to `max` axis-aligned boxes: raster rows inside the lake merged into rectangles.
function lakeBoxes(L, max) {
  const [x0, z0, x1, z1] = L.bbox;
  for (let res = Math.max(64, Math.max(x1 - x0, z1 - z0) / 64); ; res *= 1.5) {
    const nx = Math.ceil((x1 - x0) / res), nz = Math.ceil((z1 - z0) / res);
    const inside = (i, j) => {
      // a cell counts when most of it is water
      let n = 0;
      for (const [a, b] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.5]]) if (L.mask(x0 + (i + a) * res, z0 + (j + b) * res)) n++;
      return n >= 3;
    };
    const rows = [];
    for (let j = 0; j < nz; j++) {
      const runs = [];
      for (let i = 0; i < nx;) { if (!inside(i, j)) { i++; continue; } let k = i; while (k < nx && inside(k, j)) k++; runs.push([i, k]); i = k; }
      rows.push(runs);
    }
    // merge identical runs in consecutive rows
    const boxes = [];
    const open = new Map();
    for (let j = 0; j <= nz; j++) {
      const runs = j < nz ? rows[j] : [];
      const keys = new Set(runs.map((r) => `${r[0]},${r[1]}`));
      for (const [k, b] of open) if (!keys.has(k)) { boxes.push(b); open.delete(k); }
      for (const r of runs) { const k = `${r[0]},${r[1]}`; if (open.has(k)) open.get(k).j1 = j + 1; else open.set(k, { i0: r[0], i1: r[1], j0: j, j1: j + 1 }); }
    }
    if (boxes.length <= max || res > Math.max(x1 - x0, z1 - z0)) {
      // grow each box by a margin so the shore is covered (the bed rises above the surface there)
      const m = res * 0.5;
      return boxes.slice(0, max).map((b) => ({
        x0: Math.round(x0 + b.i0 * res - m), z0: Math.round(z0 + b.j0 * res - m), x1: Math.round(x0 + b.i1 * res + m), z1: Math.round(z0 + b.j1 * res + m), y: L.level, type: 0,
      }));
    }
  }
}

export { signedArea };

// a collision triangle cut to the level rectangle |x| <= hx, |z| <= hz (y interpolated), fanned back into
// triangles with the input's winding; [] when nothing (or only a sliver) is left
function clipToRect3(tri, hx, hz) {
  let poly = tri.map((p) => p.slice());
  for (const [k, sgn, lim] of [[0, 1, hx], [0, -1, hx], [2, 1, hz], [2, -1, hz]]) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = lim - sgn * a[k], db = lim - sgn * b[k];
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { const f = da / (da - db); out.push(a.map((v, j) => v + (b[j] - v) * f)); }
    }
    poly = out;
    if (poly.length < 3) return [];
  }
  const r = poly.map((p) => p.map((v) => Math.round(v)));
  const res = [];
  for (let i = 1; i + 1 < r.length; i++) {
    const q = [r[0], r[i], r[i + 1]];
    const ux = q[1][0] - q[0][0], uz = q[1][2] - q[0][2], vx = q[2][0] - q[0][0], vz = q[2][2] - q[0][2];
    if (Math.abs(ux * vz - uz * vx) > 8) res.push(q);
  }
  return res;
}

