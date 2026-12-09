// Earth 64 level compiler: SCENE -> level blob -> playable ROM (+ BPS patch against the user's ROM).
// Plain ES module, no DOM: runs in the browser and in Node (tools/generate.mjs).
import { compileLevel, detailFor } from './level.js';
import { encodeBlob } from './blob.js';
import { addFarGround } from './farlod.js';
import { validateBlob } from './dlsim.js';
import { loadLibrary } from './library.js';
import { prepareSigns } from './signs.js';
import { buildMap } from './minimap.js';
import { preparePropKit } from './propkit.js';
import { prepareLandmarks } from './lmasset.js';
import { applyLandmarks, lintLandmarks } from './lmplace.js';
import { toZ64, sha1Hex, USA_SHA1, applyBps, createBps, fixCrc6102 } from './romutil.js';

export { compileLevel, encodeBlob, validateBlob, loadLibrary, prepareSigns, preparePropKit, prepareLandmarks };

const isNode = typeof process !== 'undefined' && !!process.versions?.node && typeof window === 'undefined';

async function loadAsset(rel) {
  const url = new URL(rel, import.meta.url);
  if (isNode) {
    const fs = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const p = fileURLToPath(url);
    if (!fs.existsSync(p)) return null;
    return new Uint8Array(fs.readFileSync(p));
  }
  const res = await fetch(url);
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

export async function loadBase(opts = {}) {
  const patch = opts.basePatch || await loadAsset('../../base/earth64-base.bps');
  const jsonBytes = opts.baseJson ? null : await loadAsset('../../base/base.json');
  const info = opts.baseJson || (jsonBytes ? JSON.parse(new TextDecoder().decode(jsonBytes)) : null);
  if (!patch || !info) throw new Error('The Earth 64 base patch (web/base/earth64-base.bps + base.json) is missing.');
  return { patch, info };
}

// Builds the level blob for a scene. Since the base streams the display lists, vertices and textures
// from ROM pages (blob version 2), only what stays in RAM is limited:
//   blob RAM part + 48 * surfaces + 8 * cellNodes + minPageCache <= ramBudget   (base.json)
// and the whole image (RAM part + pages) must fit the ROM (64 MB). Detail is stepped down only when
// one of those (or the collision limits) truly does not fit.
// limits: base.json's { ramBudget, minPageCache, maxSurfaces, BLOB_ROM, maxRomSize } (+ maxTriangles)
// The ground textures' byte budget: not more tiles than the RDP can comfortably load per frame (a look choice, not
// memory). A world streams its ground region by region, so its budget grows with the area -- a frame sees about as
// much as a whole level -- up to opts.worldTexBudget (16 MB: a third of the 48 MB image). Not for the core of a
// continuous world (scene.openBorder): cworld.mjs appends the whole area's far layer and synthesized regions to the
// core's ROM, so the core keeps the level budget -- grown with the area it filled the ROM by itself (NYC: 7072 tiles,
// a 63 MB core, the world "90.9 MB > 64", A-008; tests/n64/world_test.mjs).
export function groundTexBudget(scene, opts = {}) {
  const tileCap = opts.maxTiles || 1400;
  let texBudget = opts.texBudget || tileCap * 2560;
  if (scene.world && !opts.texBudget && !scene.openBorder) {
    const mpu = scene.metersPerUnit || 0.01, area = (scene.sizeMeters.w / mpu) * (scene.sizeMeters.h / mpu);
    texBudget = Math.round(Math.min(opts.worldTexBudget ?? 16 * 1024 * 1024, texBudget * Math.max(1, area / (30000 * 30000))));
  }
  return texBudget;
}

export function buildBlob(scene, limits = {}, opts = {}, onProgress = () => {}) {
  // (a seamless world keeps its own numbers: its RAM rule is not measured against the pool yet; base/limits.json)
  const W = !!scene.world && limits.worldRamBudget;
  const ramBudget = ((W ? limits.worldRamBudget : limits.ramBudget) || 4850000) - (limits.ramMargin ?? 64 * 1024);
  const minCache = (W ? limits.worldMinPageCache : limits.minPageCache) ?? 1024 * 1024;
  // (the core of a continuous world leaves the rest of the ROM to the area cworld.mjs appends: 28.5 MB for NYC's 10 km, so 9 + 25 + 28.5 < 64)
  const maxImage = Math.min((limits.maxRomSize || 64 * 1024 * 1024) - Number(limits.BLOB_ROM ?? 0x01000000), scene.openBorder ? limits.coreMaxImage ?? 25 * 1024 * 1024 : Infinity);
  const maxSurf = limits.maxSurfaces || 60000;
  const maxTris = limits.maxTriangles || opts.maxTriangles || Infinity;
  const userLog = opts.log || (() => {});
  const warnings = [];
  const log = (m) => { if (/^warning|^water at|^star: no reachable/.test(m) && !warnings.includes(m)) warnings.push(m.replace(/^warning: /, '')); userLog(m); };
  const level = { terrain: opts.detailLevel || 0, buildings: opts.detailLevel || 0 };
  // a seamless world (scene.world, docs/WORLD_STREAMING.md, blob version 4): the RAM rule counts the region slots
  // and the 3x3 collision window instead of the whole level (blob.js worldRamUse); the world's own PVS (pvs.js
  // computeWorldPvs) instead of the level's, no 60000-surface cap
  const world = !!scene.world;
  let texBudget = groundTexBudget(scene, opts);
  let residentTexBudget = opts.residentTexBudget ?? 1.4e6;
  let last = null, map = null, prevResident = null, prevImage = null, pvsBytes = 0;
  // famous landmarks (lmasset.js / lmplace.js): their precomputed models replace the OSM buildings they stand for;
  // placed once (metres), emitted by every attempt
  let landmarks = null;
  if (opts.landmarks && opts.landmarks.length) {
    const LM = applyLandmarks(scene, opts.landmarks, { log });
    if (LM.placements.length) {
      scene = LM.scene; landmarks = LM.placements;
      for (const w of lintLandmarks(scene, landmarks)) log(`landmark lint: ${w}`);
    }
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const detail = detailFor(level, opts.detail || {});
    onProgress({ step: 'n64', fraction: Math.min(0.55, 0.05 + attempt * 0.04), message: `Building the level (detail ${level.terrain}/${level.buildings})` });
    const model = compileLevel(scene, { detail, texBudget, log, library: opts.library || null, signs: opts.signs || null, propkit: opts.propkit || null, coins: opts.coins !== false, cars: opts.cars !== false, objects: opts.objects !== false, objectTypes: opts.objectTypes || null, landmarks, progress: (what, f) => onProgress({ step: 'n64', fraction: Math.min(0.58, 0.05 + attempt * 0.04 + f * 0.03), message: what }) });
    // performance: a coarse stand-in for the far ground (farlod.js)
    if (opts.farGround !== false) addFarGround(model, { log, ...(typeof opts.farGround === 'object' ? opts.farGround : {}) });
    // the radar's and the pause screen's map (minimap.js; the same for every detail level)
    if (opts.map !== false) { map = map || buildMap(model.scene, model.P, model.ground, { T: opts.signs ? opts.signs.T : null, log }); model.map = map; }
    onProgress({ step: 'n64', fraction: 0.6, message: 'Display lists and collision' });
    // (opts.pvs: the potentially visible sets, pvs.js -> blob version 3)
    const enc = (extra = {}) => encodeBlob(model, { name: opts.name || scene.name, music: opts.music || 0, residentTexBudget, ramLimit: ramBudget - minCache, pvs: world ? false : opts.pvs ?? true, log, ...(opts.env || {}), ...(world ? { world: true, pvs: false } : {}), ...extra });
    // (a big continuous-world core: the world PVS takes ~23 min in DC's 4.3 km core, so an attempt that is over the
    // image without it skips it -- after an attempt that was over, or with E64_WORLD_PVS_LAST=1 from the start; it
    // is computed once the image fits with the last PVS's size added)
    const pvsLast = world && !(opts.env && 'worldPvs' in opts.env) && ((prevImage != null && prevImage > maxImage) || (typeof process !== 'undefined' && process.env?.E64_WORLD_PVS_LAST === '1'));
    let blob = enc(pvsLast ? { worldPvs: false } : {});
    if (pvsLast) {
      if (blob.stats.imageBytes + pvsBytes <= maxImage) blob = enc();
      else { log(`world pvs: skipped on this attempt (the image is over without it; ${pvsBytes} bytes of it counted)`); blob.stats.imageBytes += pvsBytes; }
    }
    if (world && blob.stats.world && blob.stats.world.pvsRomBytes) pvsBytes = blob.stats.world.pvsRomBytes;
    const s = blob.stats, ms = model.stats;
    last = { model, blob, detail, level: { ...level } };
    const over = [];
    const ram = s.ramUse + minCache;
    if (ram > ramBudget) over.push(world ? `RAM ${ram} > ${ramBudget} (world: RAM part ${s.blobBytes} + 25 draw slots of ${s.world.maxDrawBytes} + ${s.world.maxWindowSurfaces} window surfaces + ${s.world.maxWindowNodes} cell nodes + page cache ${minCache})`
      : `RAM ${ram} > ${ramBudget} (blob RAM part ${s.blobBytes} + surfaces + cell nodes + page cache ${minCache})`);
    if (s.imageBytes > maxImage) over.push(`ROM image ${s.imageBytes} > ${maxImage} bytes`);
    if (s.maxPage > minCache) over.push(`a page of ${s.maxPage} bytes > the page cache`);
    if (!world && s.surfaces > maxSurf) over.push(`${s.surfaces} surfaces > ${maxSurf}`);
    if (s.triangles > maxTris) over.push(`${s.triangles} triangles > ${maxTris}`);
    if (!over.length) {
      if (level.terrain || level.buildings) warnings.push(`The area is big or detailed: the level was simplified to fit the N64 (ground ${level.terrain}, buildings ${level.buildings}).`);
      return { ...last, attempts: attempt + 1, warnings };
    }
    log(`does not fit (${over.join(', ')}; detail ${level.terrain}/${level.buildings}): reducing detail`);
    if (s.imageBytes > maxImage) {
      // where the image goes (display lists + vertices / textures by chunk kind, the world's own blocks)
      const MB = (b) => (b / 1048576).toFixed(1);
      const kinds = Object.entries(s.bytesByKind || {}).sort((a, b) => (b[1].geom + b[1].tex) - (a[1].geom + a[1].tex)).slice(0, 8).map(([k, e]) => `${k} ${MB(e.geom)}+${MB(e.tex)} MB (${e.n})`);
      const w = s.world || {};
      log(`  image: ${kinds.join(', ')}; region blocks ${MB(w.regionBlockBytes || 0)}, life ${MB(w.lifeRomBytes || 0)}, skyline ${MB(w.skylineBytes || 0)}, far ${MB(w.farRomBytes || 0)}, pvs ${MB(w.pvsRomBytes || pvsBytes)} MB`);
    }
    const ground = ms.groundTris, bld = ms.wallTris + ms.roofTris;
    // (buildings stop at 6: detailFor's building knobs are all at their caps there -- 7 and 8 rebuilt the same level)
    const bump = () => { if ((ground > bld && level.terrain < 8) || level.buildings >= 6) level.terrain++; else level.buildings++; };
    if (ram > ramBudget) {
      // shared textures can move out of RAM into the pages first; then the collision is what is too big
      const cut = ram - ramBudget;
      // (when the last cut moved nothing -- what stays resident must stay -- step the detail down instead:
      // Tokyo Skytree spent 4 identical ~30 s attempts there and timed out in the world suite)
      const moved = prevResident == null || s.residentTexBytes < prevResident;
      if (s.residentTexBytes > 0 && moved && residentTexBudget > 0) residentTexBudget = Math.max(0, Math.min(residentTexBudget, s.residentTexBytes) - cut - 16384);
      else { bump(); if (ram > ramBudget * 1.2) bump(); } // (far over: two steps -- every attempt costs ~30 s in a big city)
      prevResident = s.residentTexBytes;
    }
    if (s.imageBytes > maxImage) {
      // (a world's image is mostly ground textures: cut those by the excess first and keep the buildings -- each
      // attempt costs 2-4 minutes there; a level, or a world whose textures are already small, also steps down)
      const excess = s.imageBytes - maxImage, tex = s.pagedTexBytes ?? s.textureBytes ?? 0;
      const shrank = prevImage == null || s.imageBytes < prevImage * 0.97;
      // (the ground first: coarser tiles, the near ground of every land tile shrinking with them -- cutting the near
      // budget alone dropped tiles to the coarse texture or put them into CI4, both drew lines into the ground
      // (A-004 in the NYC core); the near and coarse ground scale with the tile count, so cut by their share)
      const groundTex = (ms.hiTexBytes || 0) + texBudget;
      if (world && groundTex > excess * 1.5 && shrank) texBudget *= Math.max(0.3, 1 - (0.85 * excess) / groundTex); // (0.85: the image falls faster than the ground budget -- fewer tiles also mean fewer vertices and pages)
      else if (world && tex > excess * 1.5 && shrank) texBudget *= Math.max(0.3, 1 - (1.15 * excess) / tex);
      else { texBudget *= Math.max(0.3, (maxImage / s.imageBytes) * 0.9); bump(); if (s.imageBytes > maxImage * 1.5) bump(); } // (far over: two steps, as for the RAM)
      prevImage = s.imageBytes;
    }
    if ((!world && s.surfaces > maxSurf) || s.triangles > maxTris) bump();
    if (level.terrain >= 8 && level.buildings >= 6) break;
  }
  const s = last.blob.stats;
  throw new Error(`The area is too detailed for the N64 even at the lowest detail (${s.blobBytes} bytes in RAM, ${s.surfaces} surfaces, ${s.triangles} triangles). Choose a smaller area.`);
}

// scene: SCENE; romBytes: the user's Super Mario 64 (USA) ROM in any byte order.
// -> { rom: Uint8Array (.z64), bps: Uint8Array (patch from the user's ROM; null with opts.bps false), stats }
export async function generateRom(scene, romBytes, opts = {}, onProgress = () => {}) {
  const progress = (fraction, message) => onProgress({ step: 'n64', fraction, message });
  const tick = () => new Promise((r) => setTimeout(r, 0)); // (lets a page repaint its progress bar)
  progress(0, 'Checking the ROM');
  const { rom: user, order } = toZ64(romBytes);
  if (!user) throw new Error('This file is not an N64 ROM.');
  const sha = sha1Hex(user);
  if (sha !== USA_SHA1) throw new Error(`This is not the Super Mario 64 (USA) ROM (SHA-1 ${sha}; expected ${USA_SHA1}).`);
  const { patch, info } = await loadBase(opts);
  progress(0.02, 'Applying the base patch');
  const base = applyBps(user, patch);
  const BLOB_ROM = Number(info.BLOB_ROM ?? 0x01000000);
  const limits = { maxSurfaces: info.maxSurfaces, maxTriangles: opts.maxTriangles, ramBudget: info.ramBudget, minPageCache: info.minPageCache,
    worldRamBudget: info.worldRamBudget, worldMinPageCache: info.worldMinPageCache, BLOB_ROM, maxRomSize: info.maxRomSize };
  if (!(info.blobVersions || [1]).includes(2)) throw new Error('This Earth 64 base patch is too old for streamed levels (web/base/earth64-base.bps): rebuild it.');
  // (a world needs blob version 4: an older base would read the region data as a level -- built anyway while the
  // base side is in progress, with a warning)
  const baseLacksWorld = !!scene.world && !(info.blobVersions || [1]).includes(4);
  if (baseLacksWorld) (opts.log || (() => {}))('warning: this base patch does not list blob version 4 (worlds): the ROM will not run until the base supports it');
  await tick();
  // the texture library (web/assets/textures): optional, procedural placeholders stand in without it
  if (opts.library === undefined) { try { opts = { ...opts, library: await loadLibrary({ log: opts.log }) }; } catch { opts = { ...opts, library: null }; } }
  // the signs' culture data and fonts (signs.js, text.js): only the scripts the place needs; never fatal
  if (opts.signs === undefined) { progress(0.03, 'Sign fonts'); opts = { ...opts, signs: await prepareSigns(scene, { log: opts.log }) }; }
  // the street props' culture (propkit.js): never fatal
  if (opts.propkit === undefined) opts = { ...opts, propkit: await preparePropKit(scene, { log: opts.log }) };
  // the landmark models inside the rectangle (web/assets/landmarks, fetched lazily: only these): never fatal
  if (opts.landmarks === undefined) opts = { ...opts, landmarks: await prepareLandmarks(scene, { log: opts.log }) };
  // (a base patch older than blob version 3 can't read the PVS: build without it)
  if (!(info.blobVersions || [1]).includes(3)) opts = { ...opts, pvs: false };
  const built = buildBlob(scene, limits, opts, onProgress);
  await tick();
  const blob = built.blob.bytes;
  progress(0.75, 'Checking the display lists');
  if (opts.validate !== false) {
    const v = validateBlob(blob);
    if (v.errors.length) throw new Error('Internal error, the level data is invalid: ' + v.errors.slice(0, 5).join('; '));
  }
  // the base drops collision triangles silently when this does not hold: never ship such a ROM
  {
    const W = !!scene.world && info.worldRamBudget;
    const st = built.blob.stats, budget = (W ? info.worldRamBudget : info.ramBudget) || 4850000;
    const cache = (W ? info.worldMinPageCache : info.minPageCache) ?? 1024 * 1024;
    if (st.ramUse + cache > budget) throw new Error(`Internal error: the level needs ${st.ramUse} bytes of RAM (+ ${cache} page cache), the base has ${budget}.`);
  }
  progress(0.8, 'Writing the ROM');
  const end = BLOB_ROM + blob.length;
  const size = Math.max(base.length, Math.ceil(end / 0x100000) * 0x100000);
  if (size > 64 * 1024 * 1024) throw new Error('The ROM would be bigger than 64 MB.');
  const rom = new Uint8Array(size);
  rom.fill(0xFF, base.length);
  rom.set(base);
  rom.set(blob, BLOB_ROM);
  fixCrc6102(rom);
  // (opts.bps === false: no patch -- the world suite never ships one)
  let bps = null;
  if (opts.bps !== false) {
    progress(0.88, 'Making the BPS patch');
    await tick();
    bps = createBps(user, rom);
  }
  progress(1, 'Done');
  return {
    rom, bps,
    chunks: built.blob.chunks,
    // the placed signs (signs.js): for the sign close-up shots and checks (units; centre, normal, kind)
    signs: built.model.signs ? signSummary(built.model.signs) : null,
    // the culture props (propkit.js): for the prop close-up shots and checks (units)
    propkit: built.model.propkit ? propkitSummary(built.model.propkit, built.model.P.U) : null,
    // the parked cars (cars.js) and the drivable ones (objects): for the car close-up shots (units)
    cars: { U: built.model.P.U, parked: built.model.cars || [], drivable: built.model.objects.filter((o) => o.type === 1).map((o) => ({ x: o.x, y: o.y, z: o.z, yaw: o.yaw, param: o.param })) },
    // the placed landmarks (lmplace.js): for the landmark shots and checks (units)
    landmarks: built.model.landmarks || [],
    // the trees (vegetation.js): for the tree close-up shots (x, z m; g, hU units; species)
    trees: built.model.trees ? { U: built.model.P.U, trees: built.model.trees.map((t) => ({ x: t.x, z: t.z, g: t.g, hU: Math.round(t.hU), kind: t.kind, view: t.view })), extras: built.model.vegExtras || [] } : null,
    stats: {
      inputOrder: order, romBytes: rom.length, bpsBytes: bps ? bps.length : 0, detailLevel: built.level, attempts: built.attempts,
      ...built.model.stats, ...built.blob.stats,
      spawn: built.model.spawn, metersPerUnit: built.model.P.mpu,
      warnings: built.warnings || [],
    },
  };
}

function signSummary({ plan, lint }) {
  return {
    stats: plan.stats, lint, U: plan.U,
    placed: plan.placed.map((p) => {
      const c = p.corners, n = c.length;
      const centre = [0, 1, 2].map((k) => Math.round(c.reduce((a, v) => a + v[k], 0) / n));
      return { kind: p.kind, clear: p.clear ?? 4, view: p.view ?? p.clear ?? 4, centre, nrm: p.nrm.map((v) => Math.round(v * 1000) / 1000), w: Math.round(Math.hypot(c[1][0] - c[0][0], c[1][2] - c[0][2])), h: Math.round(c[3][1] - c[0][1]), ground: Math.round(p.ground ?? centre[1]) };
    }),
  };
}

function propkitSummary({ plan, lint }, U) {
  const r = (v) => Math.round(v);
  return {
    U, iso: plan.iso, lint, stats: plan.stats,
    placed: plan.items.filter((i) => !i.dropped).map((i) => ({ fam: i.fam, v: i.v, id: i.id, x: r(i.x * U), z: r(i.z * U), g: r(i.g ?? (i.y ?? 0) * U), f: i.f.map((v) => Math.round(v * 1000) / 1000), foot: i.foot, wall: !!i.wall, roof: !!i.roof })),
    spans: plan.spans.filter((s) => !s.dropped).map((s) => ({ fam: s.fam, kind: s.kind, A: s.A.map((v) => r(v * U)), B: s.B.map((v) => r(v * U)) })),
  };
}
