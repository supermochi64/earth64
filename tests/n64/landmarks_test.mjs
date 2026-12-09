// Landmark tests (lmasset.js, lmplace.js, tools/landmarks): every asset in the manifest loads and is sane (indices,
// TMEM, budgets, the impostor), the format round-trips, the placement fits a model's footprint back onto a displaced
// OSM outline within ~1 m and removes the building it stands for (keeping its neighbours), collision is clean
// (floors up, walls upright, closed prisms), the emission's LOD tiers chain up, and on the fetched world scenes
// (out/scenes/world/<place> when there) each place's landmark lands on its real OSM buildings.
//   node tests/n64/landmarks_test.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { decodeLandmark, encodeLandmark, loadLandmarkIndex, loadLandmark, landmarksIn } from '../../web/js/n64/lmasset.js';
import { applyLandmarks, emitLandmark, placeFn, outlineDistance, LM_ROOM } from '../../web/js/n64/lmplace.js';
import { makeLight } from '../../web/js/n64/light.js';
import { landmarkAltPages } from '../../web/js/n64/blob.js';
import { makeFrame } from '../../web/js/geo/proj.js';
import { signedArea } from '../../web/js/n64/geom.js';
import { planViews, picture, landmarkTris, occluders, LM_VIEW_MIN_COVER } from '../../web/js/n64/lmcams.js';

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`ok   ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); }
}
const idx = await loadLandmarkIndex();
const assets = [];
for (const e of idx.landmarks) assets.push(await loadLandmark(e));
// the models' own budgets (SPEC.budget in tools/landmarks/models/<id>.mjs: hero and area landmarks are allowed more)
// (and their kind: SPEC.area = an area landmark whose footprint is a band along its walls -- the Kremlin --, fitted
// coarsely; SPEC.open = nothing in OSM to replace -- Stonehenge)
const budgets = {}, specs = {};
for (const e of idx.landmarks) {
  const f = new URL(`../../tools/landmarks/models/${e.id}.mjs`, import.meta.url);
  if (fs.existsSync(f)) { specs[e.id] = (await import(f)).SPEC; budgets[e.id] = specs[e.id].budget || {}; }
}

await test(`the manifest lists ${idx.landmarks.length} landmarks, every asset loads`, () => {
  assert.ok(idx.landmarks.length >= 7);
  for (const [i, e] of idx.landmarks.entries()) {
    assert.ok(assets[i], e.id);
    assert.equal(assets[i].id, e.id);
    assert.ok(e.bbox.south < e.lat && e.lat < e.bbox.north && e.bbox.west < e.lon && e.lon < e.bbox.east, `${e.id} bbox`);
    assert.ok(fs.statSync(new URL(`../../web/assets/landmarks/${e.file}`, import.meta.url)).size === e.bytes, `${e.id} size`);
  }
});

await test('format round trip (typed arrays of every kind)', () => {
  const h = { a: new Int16Array([1, -2, 3]), b: { c: new Float32Array([0.5]), d: [new Uint8Array([7, 8]), new Uint32Array([1 << 30])] }, s: 'x' };
  const back = decodeLandmark(encodeLandmark(h));
  assert.deepEqual([...back.a], [1, -2, 3]); assert.equal(back.b.c[0], 0.5); assert.deepEqual([...back.b.d[0]], [7, 8]); assert.equal(back.b.d[1][0], 1 << 30); assert.equal(back.s, 'x');
});

await test('every asset: valid indices, LOD tiers present, textures fit TMEM, budgets', () => {
  for (const A of assets) {
    for (const lod of ['near', 'mid', 'far', 'impostor']) {
      assert.ok(A.lods[lod] && A.lods[lod].length, `${A.id} ${lod}`);
      for (const g of A.lods[lod]) {
        const n = g.pos.length / 3;
        assert.ok(g.mat >= 0 && g.mat < A.materials.length);
        assert.equal(g.idx.length % 3, 0);
        for (const i of g.idx) assert.ok(i < n, `${A.id} ${lod} index`);
      }
    }
    for (const [k, t] of Object.entries(A.textures)) {
      const bytes = t.w * t.h * (t.fmt === 'ci4' ? 0.5 : t.fmt === 'ci8' ? 1 : 2);
      assert.ok(bytes <= (t.fmt === 'rgba16' ? 4096 : 2048), `${A.id} ${k} ${t.w}x${t.h} ${t.fmt} does not fit TMEM with its palette`);
      assert.ok(!(t.w & (t.w - 1)) && !(t.h & (t.h - 1)), `${A.id} ${k} power of two`);
    }
    const tris = (lod) => A.lods[lod].reduce((s, g) => s + g.idx.length / 3, 0), B = budgets[A.id] || {};
    // (a long bridge is modelled whole and clipped to the rectangle -- its near / mid tiers are cut into 120 m
    // pieces at emission: a level draws a few hundred metres of it)
    const k = A.bridge ? 1.8 : 1;
    assert.ok(tris('near') <= Math.max(5000 * k, B.near || 0), `${A.id} near ${tris('near')}`);
    assert.ok(tris('mid') <= Math.max(2600 * k, B.mid || 0) && tris('mid') < tris('near'), `${A.id} mid ${tris('mid')}`);
    assert.ok(tris('far') <= Math.max(1000 * k, B.far || 0) && tris('far') <= tris('mid'), `${A.id} far ${tris('far')}`);
    assert.ok(A.collision.kind.length <= Math.max(1500, B.collision || 0), `${A.id} collision`);
    assert.ok(signedArea(A.footprint) < 0, `${A.id} footprint winding`);
    assert.ok(A.lodM.near < A.lodM.mid && A.lodM.mid < A.lodM.far);
  }
});

await test('texture coordinates: inside s10.5 after the emission\'s whole-period shift, clamped ones inside the texture', () => {
  // (lmplace.js shifts a wrapped triangle's coordinates by whole 2 x size periods towards 0 and halves only spans
  // over 960 texels: a span just under that plus the shift can still pass 1023 texels; a clamped material is not
  // shifted at all, so its metres must stay near texM -- a decal quad without explicit uv uses metres and breaks it)
  for (const A of assets) for (const [lod, groups] of Object.entries(A.lods)) for (const g of groups) {
    const m = A.materials[g.mat]; if (!m.tex) continue; const tx = A.textures[m.tex];
    for (let i = 0; i < g.idx.length; i += 3) {
      const vs = [0, 1, 2].map((k) => ({ s: g.uv[g.idx[i + k] * 2], t: g.uv[g.idx[i + k] * 2 + 1] }));
      for (const [ax, sz, cm] of [['s', tx.w, m.cms], ['t', tx.h, m.cmt]]) {
        if (cm === 2) { for (const v of vs) assert.ok(Math.abs(v[ax]) <= 1023, `${A.id} ${lod} ${m.name}: clamped ${ax} ${v[ax].toFixed(1)} texels (not shifted: metres beyond texM)`); continue; }
        const lo = Math.min(...vs.map((v) => v[ax])), sh = Math.floor(lo / (2 * sz)) * 2 * sz;
        const span = Math.max(...vs.map((v) => v[ax])) - lo;
        if (span < 960) assert.ok(Math.max(...vs.map((v) => v[ax])) - sh <= 1023, `${A.id} ${lod} ${m.name}: ${ax} reaches ${(Math.max(...vs.map((v) => v[ax])) - sh).toFixed(0)} texels`);
      }
    }
  }
});

await test('collision: floors face up, walls upright, nothing degenerate', () => {
  for (const A of assets) {
    const C = A.collision, q = A.q;
    for (let i = 0; i < C.kind.length; i++) {
      const p = [0, 1, 2].map((k) => [C.pos[i * 9 + k * 3] * q, C.pos[i * 9 + k * 3 + 1] * q, C.pos[i * 9 + k * 3 + 2] * q]);
      const a = p[1].map((v, k) => v - p[0][k]), b = p[2].map((v, k) => v - p[0][k]);
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = Math.hypot(...n);
      assert.ok(l > 1e-4, `${A.id} degenerate collision triangle ${i}`);
      const kind = C.kinds[C.kind[i]];
      if (/floor|stair/.test(kind)) assert.ok(n[1] / l > 0.3, `${A.id} ${kind} ${i} does not face up (${(n[1] / l).toFixed(2)})`);
    }
    // a walkable ground floor or the plain ground: something to stand on near the model (stairs / floors / the ground)
    assert.ok(C.kind.length > 10, A.id);
  }
});

// a flat synthetic scene around the anchor with one OSM building: the model's footprint displaced by (dx, dz, turn)
function syntheticScene(A, dx, dz, turn) {
  const half = 260, kx = 111320 * Math.cos((A.anchor.lat * Math.PI) / 180), kz = 110540;
  const bbox = { south: A.anchor.lat - half / kz, north: A.anchor.lat + half / kz, west: A.anchor.lon - half / kx, east: A.anchor.lon + half / kx };
  const F = makeFrame(bbox);
  const [ax, az] = F.toLocal(A.anchor.lon, A.anchor.lat);
  const truth = { x: ax + dx, z: az + dz, bearing: A.anchor.bearing + turn, s: 1 };
  const f = placeFn(truth);
  const outline = A.footprint.map(([x, z]) => f(x, z));
  const gw = 64, gh = 64;
  const scene = {
    bbox, sizeMeters: { w: F.width, h: F.height }, metersPerUnit: Math.max(0.02, (A.bbox[4] + 20) / 25500), // (room for the tallest tower at full size)
    ground: { gw, gh, heights: new Float32Array((gw + 1) * (gh + 1)).fill(5), image: { width: 1, height: 1, data: new Uint8ClampedArray(4) } },
    buildings: [{ id: 'osm', outline, holes: [], base: 5, height: 30 }, { id: 'neighbour', outline: [[ax + 200, az + 200], [ax + 200, az + 220], [ax + 220, az + 220], [ax + 220, az + 200]], holes: [], base: 5, height: 12 }],
    trees: [(() => { const r = A.solid[0].map(([x, z]) => f(x, z)), c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]); return { x: c[0], z: c[1], height: 8, radius: 3 }; })()], spawn: (() => { const r = A.solid[0].map(([x, z]) => f(x, z)), c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]); return { x: c[0], z: c[1], yaw: 0 }; })(), carSpots: [], roads: [], water: [],
  };
  return { scene, truth, outline };
}

await test('placement: the fit lands each footprint on a displaced OSM outline within 1 m, replaces it, keeps the neighbour', () => {
  // (not for bridges -- they fit to bridge roads, tested on the real scenes -- nor for models placed by their anchor
  // alone: fit off, e.g. a group or a monument without an OSM building)
  for (const A of assets.filter((a) => !a.bridge && a.fit.enabled !== false)) {
    for (const [dx, dz, turn] of [[2.5, -1.5, 2], [-3, 2, -3]]) {
      const { scene, outline } = syntheticScene(A, dx, dz, turn);
      const r = applyLandmarks(scene, [A]);
      assert.equal(r.placements.length, 1, A.id);
      const pl = r.placements[0];
      const d = outlineDistance([pl.footprint], [outline]);
      // (fit disabled: the model stays on its anchor, the displaced outline is replaced all the same)
      if (A.fit.enabled !== false) assert.ok(d < (specs[A.id]?.area ? 6 : 1.0), `${A.id}: footprint ${d.toFixed(2)} m from the OSM outline (shift ${dx},${dz}, turn ${turn})`);
      if (!specs[A.id]?.area) assert.ok(!r.scene.buildings.some((b) => b.id === 'osm'), `${A.id}: the OSM building stays`); // (an area landmark removes by its listed OSM ids)
      assert.ok(r.scene.buildings.some((b) => b.id === 'neighbour'), `${A.id}: the neighbour went`);
      assert.ok(r.scene.buildings.filter((b) => b.lmProxy === A.id).length >= 1, `${A.id}: no proxy`);
      assert.ok(!r.scene.trees.length, `${A.id}: a tree inside the model`);
      assert.equal(r.scene.spawn.source, 'landmark-moved', `${A.id}: the spawn stays inside the model`);
    }
  }
});

await test('placement: a landmark mostly outside the rectangle is skipped, a partial one is kept and clipped', () => {
  const A = assets.find((a) => a.id === 'stephansdom') || assets[0];
  const { scene } = syntheticScene(A, 0, 0, 0);
  // move the rectangle so the anchor sits 25 m inside its east edge (part of the model is outside)
  const kx = 111320 * Math.cos((A.anchor.lat * Math.PI) / 180);
  const cut = (shift) => ({ ...scene, bbox: { ...scene.bbox, west: scene.bbox.west - shift / kx, east: scene.bbox.east - shift / kx } });
  const near = applyLandmarks(cut(260 - 25), [A]);
  assert.equal(near.placements.length, 1);
  assert.ok(near.placements[0].inside < 1 && near.placements[0].inside > 0.25);
  const light = makeLight(null, {});
  let clipped = 0, beyond = 0;
  const hx = near.scene.sizeMeters.w / 2 * 100;
  emitLandmark(near.placements[0], { U: 100, light, border: [hx, 1e6], texture() {}, material: (k) => k, addTri: (n, l, f, nr, m, tri) => { for (const v of tri) if (Math.abs(v.x) > hx + 1) beyond++; }, collide() {} });
  assert.equal(beyond, 0, 'vertices past the border');
  void clipped;
  const far = applyLandmarks(cut(260 + 120), [A]);
  assert.equal(far.placements.length, 0);
});

await test('a landmark taller than the level vertical room is scaled down uniformly (Eiffel in a 300 m box)', () => {
  const A = assets.find((a) => a.id === 'eiffel_tower');
  const { scene } = syntheticScene(A, 0, 0, 0);
  // (LM_ROOM is 59500 units since prep.js sinks the ground for tall structures: at 0.005 m/unit that is 297 m)
  scene.metersPerUnit = 0.005;
  const logs = [];
  const pl = applyLandmarks(scene, [A], { log: (m) => logs.push(m) }).placements[0];
  assert.ok(pl.s < 1 && pl.s > 0.6, `scale ${pl.s}`);
  assert.ok(A.bbox[4] * pl.s <= LM_ROOM * 0.01, 'still too tall');
  // (at 0.005 m/unit the room is 297 m above the lowest ground: the 330 m tower does not fit)
  assert.ok(logs.some((m) => /scaled to/.test(m)));
  const big = syntheticScene(A, 0, 0, 0).scene; big.metersPerUnit = 0.0134;
  assert.equal(applyLandmarks(big, [A]).placements[0].s, 1);
});

await test('emission: LOD tiers chain (near lodFar = mid lodNear ...), chunk names, layers, collision kinds', () => {
  const light = makeLight(null, {});
  for (const A of assets) {
    const { scene } = syntheticScene(A, 0, 0, 0);
    const pl = applyLandmarks(scene, [A]).placements[0];
    const ch = new Map(), cols = [];
    const st = emitLandmark(pl, { U: 100, light, texture() {}, material: (k, d) => k, addTri: (name, layer, lodFar, lodNear) => ch.set(name, { layer, lodFar, lodNear }), collide: (t, k) => cols.push(k) });
    const get = (pre) => [...ch.entries()].find(([n]) => n.startsWith(pre + '_'))?.[1];
    const nr = get('lm') || get('lma'), md = get('lmm') || get('lmma'), fr = get('lmf') || get('lmfa'), im = get('lmia');
    assert.ok(nr && md && fr && im, `${A.id}: tiers ${[...ch.keys()]}`);
    assert.equal(nr.lodNear, 0); assert.equal(md.lodNear, nr.lodFar); assert.equal(fr.lodNear, md.lodFar); assert.equal(im.lodNear, fr.lodFar); assert.equal(im.lodFar, 0);
    for (const [n, c] of ch) assert.ok((/^lm[mfi]?a_/.test(n) ? 4 : /^lm[mfi]?x_/.test(n) ? 5 : 1) === c.layer, `${A.id} ${n} layer ${c.layer}`);
    assert.ok(cols.every((k) => k.startsWith('lm_')));
    assert.equal(st.tris.impostor, 4);
  }
});

// one tier at a time: the base draws a chunk inside its lodNear only as a stand-in for an unloaded page (altPage);
// a far / impostor tier standing in for some other chunk's page drew ghost silhouettes round the near or mid model
// (the art review's St Basil's / St Peter's / Notre-Dame halos). Every camera distance x every page-readiness subset:
// at most one tier of each layer flavour shows (blob.js landmarkAltPages over the generic overlap choice)
await test('LOD stand-ins: only one tier of a landmark draws at any distance, whatever pages are still loading', () => {
  const light = makeLight(null, {});
  for (const A of assets) {
    const { scene } = syntheticScene(A, 0, 0, 0);
    const pl = applyLandmarks(scene, [A]).placements[0];
    const pieces = [];
    emitLandmark(pl, { U: 100, light, texture() {}, material: (k) => k, addTri: (name, layer, lodFar, lodNear) => {
      if (!pieces.some((q) => q.src === name)) pieces.push({ src: name, layer, lodFar, lodNear, page: { index: pieces.length + 2 } });
    }, collide() {} });
    // the generic choice (largest overlap with any chunk that ends before this one starts) could pick anything:
    // the worst case, every stand-in pointing at an overlapping scene chunk's page (index 1)
    for (const q of pieces) q.altPage = q.lodNear ? 1 : 0;
    landmarkAltPages(pieces);
    const n = pieces.length + 2, cuts = [...new Set(pieces.flatMap((q) => [q.lodNear, q.lodFar]))].filter(Boolean).sort((a, b) => a - b);
    const ds = [0, ...cuts.flatMap((c) => [c - 0.5, c + 0.5]), cuts[cuts.length - 1] * 2].map((d) => d * 256);
    for (let mask = 0; mask < 1 << n; mask++) {
      const ready = (i) => (mask >> i) & 1;
      for (const d of ds) {
        const seen = new Map();
        for (const c of pieces) {
          if (c.lodFar && d > c.lodFar * 256) continue;
          if (c.lodNear && d < c.lodNear * 256 && !(c.altPage && !ready(c.altPage))) continue;
          if (!ready(c.page.index)) continue;
          const fl = /^lm[mfi]?([ax]?)_/.exec(c.src)[1];
          seen.set(fl, [...(seen.get(fl) || []), c.src]);
        }
        for (const [fl, l] of seen) assert.ok(l.length <= 1, `${A.id}: at ${(d / 100).toFixed(0)} m ${l.join(' + ')} draw together (pages ready ${mask.toString(2)})`);
        // (across flavours too: a far or impostor tier never shows with another tier -- the impostor's cards are
        // alpha, the near mesh opaque; only the mid tier may fill in for a near page still streaming)
        const all = [...seen.values()].flat(), tiers = new Set(all.map((n) => /^lm([mfi]?)/.exec(n)[1]));
        assert.ok(tiers.size <= 1 || (tiers.size === 2 && tiers.has('') && tiers.has('m')), `${A.id}: at ${(d / 100).toFixed(0)} m tiers ${all.join(' + ')} draw together (pages ready ${mask.toString(2)})`);
      }
      if (n > 12) break;
    }
  }
});

// the suite's cameras (lmcams.js): every view sees the model past what stands around it. The model on flat ground
// with a block of 60 m buildings over the west side and a 40 m ridge along the north edge: no camera may stand in
// them, and every picture must hold a meaningful share of the model (re-measured independently from the result).
// Bridges and area models reach past the rectangle: their part inside is what the cameras must see.
await test('suite cameras: every view sees the model, none inside the blockers (lmcams.js)', () => {
  for (const id of ['taj_mahal', 'petronas_towers', 'great_wall_badaling', 'angkor_wat', 'sensoji', 'potala_palace', 'golden_gate_bridge', 'moscow_kremlin', 'pyramids_of_giza']) {
    const A = assets.find((a) => a.id === id);
    if (!A) continue;
    const mpu = Math.max(0.02, (A.bbox[4] + 20) / 25000), U = 1 / mpu, half = Math.min(15000, Math.max(A.radius * 2.6, 150) * U);
    const pl = { asset: A, id, x: 0, z: 0, bearing: 0, s: 1, y0: 0 };
    const R = Math.min(A.radius * U, half), wx = -Math.min(R * 0.6, half * 0.4) - 10 * U;
    const blds = [{ outer: [[-half, -half], [wx, -half], [wx, half], [-half, half]], holes: [], x0: -half, z0: -half, x1: wx, z1: half, bottom: -100, top: 60 * U }];
    const ridge = (x, z) => (z < -half * 0.75 ? 40 * U : 0);
    const l = { id, x: 0, z: 0, y: 0, top: A.bbox[4] * U, radius: Math.round(A.radius * U) };
    const inB = (x, z, pad = 0) => x < wx + pad;
    const ctx = { U, W: 2 * half, H: 2 * half, toY: (m) => m * U, meshY: ridge, blds, trees: [], lakes: [], inAnyBuilding: inB, border: [half - 2, half - 2], viewDistance: 20000 };
    const views = planViews(l, pl, ctx);
    const occ = occluders({ U, meshY: ridge, blds });
    const tris = landmarkTris(pl, ctx);
    for (const [k, v] of Object.entries(views)) {
      assert.ok(!inB(v.cam[0], v.cam[2]) || v.cam[1] > 60 * U, `${id} ${k}: camera inside the blocker`);  // (a high camera may hang over it)
      assert.ok(Math.abs(v.cam[0]) < half && Math.abs(v.cam[2]) < half, `${id} ${k}: camera outside the level`);
      assert.ok(v.cam[1] > ridge(v.cam[0], v.cam[2]), `${id} ${k}: camera under the ground`);
      assert.ok(v.cover >= LM_VIEW_MIN_COVER, `${id} ${k}: the picture holds ${v.cover} of the model`);
      const pic = picture(tris, v.cam, v.focus, occ, { w: 32, h: 24, far: 15000 });
      assert.ok(pic.cover >= LM_VIEW_MIN_COVER * 0.8, `${id} ${k}: re-measured ${pic.cover.toFixed(3)}`);
      assert.ok(Math.hypot(v.focus[0] - v.cam[0], v.focus[1] - v.cam[1], v.focus[2] - v.cam[2]) <= 12 * U + 2, `${id} ${k}: focus not near the camera`);
    }
    console.log(`     ${id}: ${Object.entries(views).map(([k, v]) => `${k} ${Math.round(v.cover * 100)} %`).join(', ')}`);
  }
});

// the real places (the world suite's scenes): the landmark must match OSM buildings there and land on them
const places = JSON.parse(fs.readFileSync(new URL('../world/places.json', import.meta.url))).places.filter((p) => p.landmarks);
for (const p of places) {
  const dir = new URL(`../../${p.scene || 'out/scenes/world/' + p.id}/scene.json`, import.meta.url);
  if (!fs.existsSync(dir)) continue;
  await test(`real scene ${p.id}: ${p.landmarks.join(', ')} placed on its OSM buildings`, async () => {
    const { readScene } = await import('../../tools/scene_io.mjs');
    const scene = await readScene(new URL('.', dir).pathname);
    const list = assets.filter((a) => landmarksIn(idx, scene.bbox).some((e) => e.id === a.id));
    const r = applyLandmarks(scene, list);
    for (const id of p.landmarks) {
      const pl = r.placements.find((q) => q.id === id);
      assert.ok(pl, `${id} not placed`);
      // (a statue on open ground may have no OSM building in the scene at all: placed by its anchor alone)
      if (!pl.fit.matched && !pl.removed.length) { console.log(`     ${id}: no OSM building in the scene (placed by its anchor)`); continue; }
      if (pl.asset.bridge) { assert.ok(pl.fit.iou >= 0.5, `${id}: ${(pl.fit.iou * 100).toFixed(0)} % of the bridge roads' points on the deck`); console.log(`     ${id}: bridge roads on the deck ${(pl.fit.iou0 * 100).toFixed(0)} -> ${(pl.fit.iou * 100).toFixed(0)} %, shift ${Math.hypot(pl.fit.dx, pl.fit.dz).toFixed(1)} m, turn ${pl.fit.turn.toFixed(1)}, ${(pl.inside * 100).toFixed(0)} % of the axis inside`); continue; }
      if (pl.asset.fit.enabled === false) { console.log(`     ${id}: placed by its anchor (fit off), ${pl.removed.length} buildings replaced`); continue; }
      if (!specs[id]?.open) assert.ok(pl.removed.length >= 1, `${id} replaced nothing`);
      // against the OSM element itself (tools/landmarks/osm_ref.mjs's reference, when fetched): the real accuracy
      const refF = new URL(`../../out/landmarks/ref/${id}.json`, import.meta.url);
      if (fs.existsSync(refF)) {
        const ref = JSON.parse(fs.readFileSync(refF, 'utf8')), F = makeFrame(scene.bbox);
        const main = ref.items.find((o) => pl.asset.anchor.osm.includes(o.osm));
        if (main) {
          const ring = main.rings[0].map(([x, z]) => F.toLocal(ref.lon + x / ref.kx, ref.lat - z / ref.kz));
          pl.refDist = outlineDistance([pl.footprint], [ring]);
        }
      }
      // (a model with the fit disabled -- a complex of separate buildings on an unmapped terrace, a wall draped over the
      // terrain -- is placed by its anchor alone: no IoU to check)
      // (the scene's buildings may come from rough vector tiles: a low IoU with them passes when the footprint sits
      // within 1.5 m of the OSM element itself -- St Peter's: IoU 0.49 with tiles missing part of the roof, 0.x m vs OSM)
      if (!specs[id]?.open && !specs[id]?.area && pl.asset.fit.enabled !== false) assert.ok(pl.fit.iou >= 0.55 || (pl.refDist != null && pl.refDist < 1.5), `${id} IoU ${pl.fit.iou.toFixed(2)}, ${pl.refDist != null ? pl.refDist.toFixed(2) : '-'} m from the OSM element`);
      console.log(`     ${id}: vs OSM element ${pl.refDist != null ? pl.refDist.toFixed(2) + ' m' : '-'}; IoU ${pl.fit.iou0.toFixed(2)} -> ${pl.fit.iou.toFixed(2)}, shift ${Math.hypot(pl.fit.dx, pl.fit.dz).toFixed(1)} m, turn ${pl.fit.turn.toFixed(1)}, outline distance ${pl.fit.dist != null ? pl.fit.dist.toFixed(2) : '-'} m, ${pl.removed.length} buildings replaced`);
    }
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
