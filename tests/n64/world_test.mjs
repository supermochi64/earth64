// Seamless world tests (blob version 4, docs/WORLD_STREAMING.md): a small real-scale world is compiled, encoded and
// decoded again independently of blob.js -- the header / E64World / region table per the contract, region-local
// coordinates within s16 and at most 4096 past their region, page offsets inside the image, the per-window maxima
// recomputed from the decoded collision blocks, the RAM rule.
//   node tests/n64/world_test.mjs
import assert from 'node:assert/strict';
import { compileLevel, detailFor } from '../../web/js/n64/level.js';
import { encodeBlob, worldRamUse } from '../../web/js/n64/blob.js';
import { validateBlob, parseHeader, parseCollision, parseWorldCollision, runDisplayList } from '../../web/js/n64/dlsim.js';
import { buildMap } from '../../web/js/n64/minimap.js';
import { buildBlob, groundTexBudget } from '../../web/js/n64/index.js';
import { synthScene } from './synth_scene.mjs';

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`ok   ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); }
}

// a 400 m synthetic scene at real scale: 40000 units, 5 x 5 regions of 8192
const scene = synthScene({ size: 400, imagePx: 512 });
scene.metersPerUnit = 0.01; scene.world = true;
const model = compileLevel(scene, { detail: detailFor(0), texBudget: 900000 });
model.map = buildMap(model.scene, model.P, model.ground, {});
const R = 8192;
const out = encodeBlob(model, { name: 'world test' });
const blob = out.bytes;
const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);

// ---- an independent decoder of the contract's layout
const seg = (a) => { assert.equal(a >>> 24, 0x0E, `seg addr ${a.toString(16)}`); return a & 0xFFFFFF; };
const H = { version: dv.getUint32(4), totalSize: dv.getUint32(8), chunkTable: dv.getUint32(0x0C), chunkCount: dv.getUint32(0x10), collision: dv.getUint32(0x14), surfaceCount: dv.getUint32(0x18),
  objects: dv.getUint32(0x1C), objectCount: dv.getUint32(0x20), spawn: [dv.getInt16(0x24), dv.getInt16(0x26), dv.getInt16(0x28)], deathY: dv.getInt16(0x3A),
  water: dv.getUint32(0x40), waterCount: dv.getUint32(0x44), pageTable: dv.getUint32(0x4C), pageCount: dv.getUint32(0x50), imageSize: dv.getUint32(0x54), maxPage: dv.getUint32(0x58),
  border: dv.getUint32(0x5C), pvs: dv.getUint32(0x80), map: dv.getUint32(0x8C), world: dv.getUint32(0x90) };
const wo = seg(H.world);
const W = { version: dv.getUint16(wo), R: dv.getUint16(wo + 2), nx: blob[wo + 4], nz: blob[wo + 5], dr: blob[wo + 6], cr: blob[wo + 7], x0: dv.getInt32(wo + 8), z0: dv.getInt32(wo + 12),
  spawnX: dv.getInt32(wo + 0x10), spawnZ: dv.getInt32(wo + 0x14), startI: dv.getUint16(wo + 0x18), startJ: dv.getUint16(wo + 0x1A), borderX: dv.getInt32(wo + 0x1C), borderZ: dv.getInt32(wo + 0x20),
  maxChunks: dv.getUint16(wo + 0x24), maxPages: dv.getUint16(wo + 0x26), maxDrawBytes: dv.getUint32(wo + 0x28), maxColBytes: dv.getUint32(wo + 0x2C),
  maxWindowSurfaces: dv.getUint32(wo + 0x30), maxWindowNodes: dv.getUint32(wo + 0x34), regions: dv.getUint32(wo + 0x38), maxWindowObjects: dv.getUint16(wo + 0x3C), objectTotal: dv.getUint16(wo + 0x3E),
  redStarX: dv.getInt32(wo + 0x40), redStarZ: dv.getInt32(wo + 0x44), redStarY: dv.getInt16(wo + 0x48), redCoins: blob[wo + 0x4A], redStarParam: blob[wo + 0x4B], carVariants: blob[wo + 0x4C] };
const regions = [];
for (let k = 0; k < W.nx * W.nz; k++) {
  const q = seg(W.regions) + k * 32;
  const r = { i: k % W.nx, j: Math.floor(k / W.nx), draw: dv.getUint32(q), drawSize: dv.getUint32(q + 4), col: dv.getUint32(q + 8), colSize: dv.getUint32(q + 12),
    chunkCount: dv.getUint16(q + 16), pageCount: dv.getUint16(q + 18), surfaceCount: dv.getUint16(q + 20), objectCount: dv.getUint16(q + 22), cellNodes: dv.getUint32(q + 24), objBase: dv.getUint16(q + 28), pad: dv.getUint16(q + 30) };
  r.chunks = []; r.pages = [];
  for (let i = 0; i < r.chunkCount; i++) { const c = r.draw + i * 24; r.chunks.push({ box: [0, 2, 4, 6, 8, 10].map((o) => dv.getInt16(c + o)), layer: blob[c + 12], dl: dv.getUint32(c + 16), page: dv.getUint16(c + 20), altPage: dv.getUint16(c + 22) }); }
  for (let i = 0; i < r.pageCount; i++) { const g = r.draw + 24 * r.chunkCount + i * 16; r.pages.push({ offset: dv.getUint32(g), size: dv.getUint32(g + 4), box: [8, 10, 12, 14].map((o) => dv.getInt16(g + o)) }); }
  r.colData = r.col ? parseWorldCollision(blob, r.col, r.colSize) : { verts: [], tris: [], objects: [], water: [], errors: [] };
  regions.push(r);
}
const at = (i, j) => regions[j * W.nx + i];
const windowMax = (f) => {
  let best = 0;
  for (let fj = 0; fj < W.nz; fj++) for (let fi = 0; fi < W.nx; fi++) {
    let n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const i = fi + di, j = fj + dj; if (i >= 0 && j >= 0 && i < W.nx && j < W.nz) n += f(at(i, j)); }
    best = Math.max(best, n);
  }
  return best;
};

await test('world: the blob validates (every region\'s display lists, chunk -> page numbers, collision blocks)', () => {
  const v = validateBlob(blob);
  assert.deepEqual(v.errors, []);
  assert.equal(v.header.version, 4);
  assert.equal(v.header.world.nx, W.nx);
});

await test('world: header v4 per the contract', () => {
  assert.equal(H.version, 4);
  assert.equal(H.imageSize, blob.length);
  assert.equal(H.totalSize % 16, 0);
  for (const k of ['chunkTable', 'chunkCount', 'objects', 'objectCount', 'water', 'waterCount', 'pageTable', 'pageCount', 'border', 'pvs']) assert.equal(H[k], 0, k);
  assert.equal(H.surfaceCount, 2);
  // the death plane: two upward triangles at deathY over frame +-16000
  const col = parseCollision(blob, H.collision);
  assert.deepEqual(col.errors, []);
  assert.equal(col.tris.length, 2);
  for (const t of col.tris) { assert.equal(t.type, 0x0A); for (const p of t.v) { assert.equal(p[1], H.deathY); assert.equal(Math.abs(p[0]), 16000); assert.equal(Math.abs(p[2]), 16000); } }
  assert.ok(H.map, 'the map pointer');
  assert.equal(wo % 8, 0);
});

await test('world: E64World and the region grid', () => {
  assert.equal(W.version, 1);
  assert.equal(W.R, R);
  assert.equal(W.nx, Math.ceil(2 * model.border[0] / R)); assert.equal(W.nz, Math.ceil(2 * model.border[1] / R));
  assert.ok(W.nx >= 5 && W.nz >= 5, `${W.nx} x ${W.nz}`);
  assert.equal(W.dr, 2); assert.equal(W.cr, 1);
  assert.equal(W.x0, -W.nx * R / 2); assert.equal(W.z0, -W.nz * R / 2);
  assert.equal(W.borderX, model.border[0]); assert.equal(W.borderZ, model.border[1]);
  // spawn: world units in E64World, the start frame in the header
  assert.equal(W.spawnX, model.spawn.x); assert.equal(W.spawnZ, model.spawn.z);
  assert.equal(W.startI, Math.floor((W.spawnX - W.x0) / R)); assert.equal(W.startJ, Math.floor((W.spawnZ - W.z0) / R));
  const cx = W.x0 + (W.startI + 0.5) * R, cz = W.z0 + (W.startJ + 0.5) * R;
  assert.deepEqual(H.spawn, [W.spawnX - cx, model.spawn.y, W.spawnZ - cz]);
  assert.ok(Math.abs(H.spawn[0]) <= R / 2 && Math.abs(H.spawn[2]) <= R / 2);
  for (const r of regions) assert.equal(r.pad, 0);
});

await test('world: region blocks and pages inside the image, local coordinates within the region + 4096', () => {
  const lim = R / 2 + 4096;
  const pageOffsets = new Set();
  let maxPage = 0, chunks = 0;
  for (const r of regions) {
    if (r.draw) {
      assert.ok(r.draw >= H.totalSize && r.draw % 16 === 0 && r.draw + r.drawSize <= blob.length);
      assert.equal(r.drawSize, (24 * r.chunkCount + 16 * r.pageCount + 15) & ~15);
    } else assert.equal(r.chunkCount + r.pageCount + r.drawSize, 0);
    if (r.col) assert.ok(r.col >= H.totalSize && r.col % 16 === 0 && r.colSize % 16 === 0 && r.col + r.colSize <= blob.length);
    for (const pg of r.pages) {
      assert.ok(pg.offset >= H.totalSize && pg.offset % 16 === 0 && pg.size > 0 && pg.offset + pg.size <= blob.length, `page ${pg.offset}/${pg.size}`);
      assert.ok(!pageOffsets.has(pg.offset), 'a page in two regions');
      pageOffsets.add(pg.offset);
      for (const v of pg.box) assert.ok(Math.abs(v) <= lim, `page box ${pg.box}`);
      maxPage = Math.max(maxPage, pg.size);
    }
    for (const c of r.chunks) {
      chunks++;
      assert.ok(c.page >= 1 && c.page <= r.pageCount && c.altPage <= r.pageCount);
      for (const k of [0, 1, 2, 3]) assert.ok(Math.abs(c.box[k]) <= lim, `chunk box ${c.box}`);
      const pg = r.pages[c.page - 1];
      const res = runDisplayList(blob, c.dl, { page: pg, residentSize: H.totalSize });
      assert.deepEqual(res.errors, []);
      for (const t of res.tris) for (const p of t.v) {
        assert.ok(Math.abs(p.x) <= lim && Math.abs(p.z) <= lim, 'vertex past the region + 4096');
        assert.ok(p.x >= c.box[0] && p.x <= c.box[2] && p.z >= c.box[1] && p.z <= c.box[3], 'vertex outside its chunk box');
      }
    }
    for (const v of r.colData.verts) assert.ok(Math.abs(v[0]) <= lim && Math.abs(v[2]) <= lim, 'collision vertex past the region + 4096');
    for (const o of r.colData.objects) assert.ok(Math.abs(o.x) <= R / 2 && Math.abs(o.z) <= R / 2, 'object outside its region');
    assert.ok(r.colData.water.length <= 16, 'at most 16 water boxes per region');
    for (const w of r.colData.water) assert.ok(w[0] >= -R / 2 && w[2] <= R / 2 && w[1] >= -R / 2 && w[3] <= R / 2 && w[0] < w[2] && w[1] < w[3], 'water box not clipped to the region');
  }
  assert.equal(maxPage, H.maxPage);
  assert.equal(chunks, out.chunks.length);
  assert.ok(regions.filter((r) => r.chunkCount).length >= 20, 'most regions draw something');
});

await test('world: the drawn triangles and the collision equal the model\'s (nothing lost in the cut)', () => {
  // every collision triangle of the model (minus degenerate / double ones) is in exactly one region
  const v = validateBlob(blob, { collect: true });
  assert.ok(v.tris.length > 1000);
  const total = regions.reduce((a, r) => a + r.colData.tris.length, 0);
  assert.ok(total > 0.97 * model.collision.length && total <= model.collision.length, `${total} of ${model.collision.length}`);
  // a world triangle seen from two frames lands on the same world position: region offsets are multiples of R
  for (const r of regions) for (const t of r.colData.tris.slice(0, 50)) {
    const wx = t.v[0][0] + W.x0 + (r.i + 0.5) * R;
    assert.ok(Math.abs(wx) <= model.border[0] + 4096);
  }
});

await test('world: per-window maxima recomputed from the decoded blocks', () => {
  for (const r of regions) {
    assert.equal(r.colData.tris.length, r.surfaceCount);
    assert.equal(r.colData.objects.length, r.objectCount);
    // cell nodes counted like surface_load.c, in the region's local coordinates
    const lower = (c) => { c += 0x4000; if (c < 0) c = 0; let i = Math.floor(c / 1024); if (c % 1024 < 50) i--; return Math.max(0, i); };
    const upper = (c) => { c += 0x4000; if (c < 0) c = 0; let i = Math.floor(c / 1024); if (c % 1024 > 1024 - 50) i++; return Math.min(31, i); };
    let nodes = 0;
    for (const t of r.colData.tris) {
      const xs = t.v.map((p) => p[0]), zs = t.v.map((p) => p[2]);
      nodes += (upper(Math.max(...xs)) - lower(Math.min(...xs)) + 1) * (upper(Math.max(...zs)) - lower(Math.min(...zs)) + 1);
    }
    assert.equal(nodes, r.cellNodes, `region ${r.i},${r.j}`);
  }
  assert.equal(windowMax((r) => r.surfaceCount), W.maxWindowSurfaces);
  assert.equal(windowMax((r) => r.cellNodes), W.maxWindowNodes);
  assert.equal(windowMax((r) => r.objectCount), W.maxWindowObjects);
  assert.ok(W.maxWindowObjects <= 160);
  assert.ok(windowMax((r) => r.colData.objects.filter((o) => o.type === 1).length) <= 16);
  assert.equal(Math.max(...regions.map((r) => r.chunkCount)), W.maxChunks);
  assert.equal(Math.max(...regions.map((r) => r.pageCount)), W.maxPages);
  assert.equal(Math.max(...regions.map((r) => r.drawSize)), W.maxDrawBytes);
  assert.equal(Math.max(...regions.map((r) => r.colSize)), W.maxColBytes);
  let base = 0;
  for (const r of regions) { assert.equal(r.objBase, base); base += r.objectCount; }
  assert.equal(base, W.objectTotal);
  // red coins and their star; car colours
  const objs = regions.flatMap((r) => r.colData.objects);
  assert.equal(objs.filter((o) => o.type === 3).length, W.redCoins);
  assert.ok(W.redCoins <= 8 && W.redCoins > 0);
  assert.equal(objs.filter((o) => o.type === 7).length, 0, 'the red coins\' star lives in E64World');
  const star = model.objects.find((o) => o.type === 7);
  assert.equal(W.redStarX, Math.round(star.x)); assert.equal(W.redStarZ, Math.round(star.z)); assert.equal(W.redStarParam, star.param);
  let cv = 0; for (const o of objs) if (o.type === 1) cv |= 1 << (o.param & 7);
  assert.equal(W.carVariants, cv);
});

await test('world: the world PVS as the base reads it (offsets from the region table, records, eye levels)', () => {
  const pv = dv.getUint32(wo + 0x58);
  assert.ok(pv > 0 && pv % 16 === 0 && pv < blob.length, 'E64World.reserved[2] points at the world PVS');
  const P = { version: dv.getUint16(pv), cell: dv.getUint16(pv + 2), n: blob[pv + 4], levels: blob[pv + 5], radius: blob[pv + 6], recMax: dv.getUint16(pv + 8) };
  assert.equal(P.version, 1);
  assert.equal(P.cell * P.n, W.R);
  assert.ok(P.radius <= 2 && P.levels >= 1 && P.levels <= 4);
  let blocks = 0, sets = 0, hidden = 0, tested = 0;
  for (let k = 0; k < W.nx * W.nz; k++) {
    const b = dv.getUint32(pv + 16 + 4 * k);
    if (!b) continue;
    blocks++;
    const r = regions[k];
    // the row layout the base works out (e64_level.c wpvs_row): neighbours dj, di inside the world
    let rowBytes = 0;
    const spans = [];
    for (let dj = -P.radius; dj <= P.radius; dj++) for (let di = -P.radius; di <= P.radius; di++) {
      const i = r.i + di, j = r.j + dj;
      if (i < 0 || j < 0 || i >= W.nx || j >= W.nz) continue;
      spans.push([at(i, j), rowBytes]);
      rowBytes += Math.ceil(at(i, j).chunkCount / 8);
    }
    const recBytes = dv.getUint16(b), records = dv.getUint16(b + 2);
    assert.equal(recBytes, (2 * P.levels + P.levels * rowBytes + 7) & ~7, `region ${k}: record size from the region table`);
    assert.ok(recBytes <= P.recMax);
    const head = (8 + 2 * P.n * P.n + 7) & ~7;
    assert.ok(b + head + records * recBytes <= blob.length);
    for (let c = 0; c < P.n * P.n; c++) {
      const ri = dv.getUint16(b + 8 + 2 * c);
      if (ri === 0xFFFF) continue;
      assert.ok(ri < records);
      sets++;
      const rec = b + head + ri * recBytes;
      let prev = -32768;
      for (let l = 0; l < P.levels; l++) { const e = dv.getInt16(rec + 2 * l); assert.ok(e > prev, 'eye levels rise'); prev = e; }
      // a lower eye sees a subset of a higher one; the chunks right around the cell are always seen
      for (let l = 0; l + 1 < P.levels; l++) for (let x = 0; x < rowBytes; x++) {
        const lo = blob[rec + 2 * P.levels + l * rowBytes + x], hi = blob[rec + 2 * P.levels + (l + 1) * rowBytes + x];
        assert.equal(lo & ~hi, 0, 'level sets nest');
      }
      for (const [q, off] of spans) for (let i = 0; i < q.chunkCount; i++) {
        tested++;
        if (!(blob[rec + 2 * P.levels + off + (i >> 3)] & (1 << (i & 7)))) hidden++;
      }
      const cx = r.i * W.R + W.x0 + ((c % P.n) + 0.5) * P.cell, cz = r.j * W.R + W.z0 + (Math.floor(c / P.n) + 0.5) * P.cell;
      for (let i = 0; i < r.chunkCount; i++) {
        const bx = r.chunks[i].box, wx0 = bx[0] + r.i * W.R + W.x0 + W.R / 2, wz0 = bx[1] + r.j * W.R + W.z0 + W.R / 2, wx1 = bx[2] + r.i * W.R + W.x0 + W.R / 2, wz1 = bx[3] + r.j * W.R + W.z0 + W.R / 2;
        if (cx >= wx0 && cx <= wx1 && cz >= wz0 && cz <= wz1) {
          const off = spans.find(([q]) => q === r)[1];
          assert.ok(blob[rec + 2 * P.levels + P.levels * 0 + off + (i >> 3)] & (1 << (i & 7)), `region ${k} cell ${c}: its own chunk ${i} (around the cell's centre) is seen`);
        }
      }
    }
  }
  assert.ok(blocks > 0 && sets > 0);
  assert.ok(hidden > 0 && hidden < tested, `${hidden} of ${tested} hidden`);
});

await test('world: the RAM rule as the contract writes it', () => {
  let P2 = 1; while (P2 < W.maxPages) P2 *= 2;
  const rule = H.totalSize + 25 * (W.maxDrawBytes + 24 * (W.maxPages ? P2 : 0) + 3 * W.maxChunks + 3600) + 48 * (W.maxWindowSurfaces + 9 * 256) + 10 * (W.maxWindowNodes + 7680)
    + W.maxColBytes + 16 * W.maxWindowObjects + Math.ceil(W.objectTotal / 8) + (out.stats.world.mapCache || 0) + 9 * (out.stats.world.lifeMaxBytes || 0) + (out.stats.world.skylineBytes || 0) + (out.stats.world.farCacheBytes || 0) + (out.stats.world.pvsRamBytes || 0) + 4096;  // (the radar's tile cache; e64_life.c keeps 9 life blocks; the far layer's skyline; the world PVS's buffers)
  assert.equal(out.stats.ramUse, rule);
  assert.equal(worldRamUse({ ...out.stats.world, totalSize: H.totalSize }), rule);
});

await test('world: geometry past the border widens the grid; a world past 64 regions fails loudly', () => {
  // (water runs on past the border to the horizon: the grid covers everything up to 4096 short of its edge)
  const m = { ...model, chunks: new Map(model.chunks) };
  const mk = [...model.materials.keys()][0];
  const V = (x, z) => ({ x, y: 0, z, s: 0, t: 0, r: 255, g: 255, b: 255, a: 255 });
  m.chunks.set('outside', { name: 'outside', layer: 1, lodFar: 0, groups: new Map([[mk, [[V(40000, 0), V(41000, 0), V(40000, 1000)]]]]) });
  const b = encodeBlob(m, { name: 'x' });
  assert.deepEqual(validateBlob(b.bytes).errors, []);
  assert.equal(b.stats.world.nx, Math.ceil(2 * (41000 - 4096) / R));
  assert.ok(b.chunks.some((c) => c.src === 'outside'));
  m.chunks.set('far', { name: 'far', layer: 1, lodFar: 0, groups: new Map([[mk, [[V(300000, 0), V(301000, 0), V(300000, 1000)]]]]) });
  assert.throws(() => encodeBlob(m, { name: 'x' }), /regions \(max 64 x 64\)/);
});

await test('world: triangles wider than 8192 are cut (drawn and collision), the cut keeps area and winding', () => {
  const m = { ...model, chunks: new Map(model.chunks), collision: model.collision.slice() };
  const mk = [...model.materials.keys()].find((k) => !model.materials.get(k).tex) || [...model.materials.keys()][0];
  const V = (x, z) => ({ x, y: 50, z, s: 0, t: 0, r: 255, g: 255, b: 255, a: 255 });
  m.chunks.set('wide', { name: 'wide', layer: 1, lodFar: 0, groups: new Map([[mk, [[V(-15000, -200), V(-15000, 200), V(15000, 0)]]]]) });
  m.collision.push({ tri: [[-15000, 9000, -200], [-15000, 9000, 200], [15000, 9000, 0]], type: 0, kind: 'test' });
  const b = encodeBlob(m, { name: 'x' });
  assert.deepEqual(validateBlob(b.bytes).errors, []);
  assert.ok(b.chunks.filter((c) => c.src === 'wide').length >= 3);
});

await test('world: a big chunk is split by triangles into the regions it covers', () => {
  const m = { ...model, chunks: new Map(model.chunks) };
  const mk = [...model.materials.keys()].find((k) => !model.materials.get(k).tex) || [...model.materials.keys()][0];
  const V = (x, z) => ({ x, y: 0, z, s: 0, t: 0, r: 255, g: 255, b: 255, a: 255 });
  const tris = [];
  for (let x = -16000; x < 16000; x += 1000) tris.push([V(x, 0), V(x + 1000, 0), V(x, 1000)]);
  m.chunks.set('long', { name: 'long', layer: 1, lodFar: 0, groups: new Map([[mk, tris]]) });
  const b = encodeBlob(m, { name: 'x' });
  assert.deepEqual(validateBlob(b.bytes).errors, []);
  assert.ok(b.chunks.filter((c) => c.src === 'long').length >= 4);
});

await test('world: buildBlob steps detail down until the RAM rule holds', () => {
  const sc = () => Object.assign(synthScene({ size: 400, imagePx: 512 }), { metersPerUnit: 0.01, world: true });
  const lim = { minPageCache: 1048576, maxRomSize: 64 << 20, BLOB_ROM: 8 << 20, ramMargin: 0 };
  const r0 = buildBlob(sc(), { ...lim, ramBudget: 1e9 }, { texBudget: 900000 });
  assert.equal(r0.attempts, 1);
  // a budget the first attempt misses by 150 KB
  const budget = r0.blob.stats.ramUse + 1048576 - 150000;
  const r = buildBlob(sc(), { ...lim, ramBudget: budget }, { texBudget: 900000 });
  assert.ok(r.attempts > 1);
  assert.equal(parseHeader(r.blob.bytes).version, 4);
  assert.ok(r.blob.stats.ramUse + 1048576 <= budget, `${r.blob.stats.ramUse}`);
  assert.deepEqual(validateBlob(r.blob.bytes).errors, []);
});

await test('world: the ground budget grows with a world, never with a continuous world\'s core (A-008)', () => {
  const area = (km, extra = {}) => ({ sizeMeters: { w: km * 1000, h: km * 1000 }, metersPerUnit: 0.01, ...extra });
  const level = groundTexBudget(area(0.4));
  assert.equal(level, 1400 * 2560);
  assert.equal(groundTexBudget(area(0.3, { world: true })), level, 'a small world (300 m): the level budget');
  assert.ok(groundTexBudget(area(1.2, { world: true })) > level * 1.5, 'a bigger world: more');
  assert.ok(groundTexBudget(area(10, { world: true })) <= 16 * 1024 * 1024, 'capped');
  // the core of a continuous world (generate.mjs --open-border, tools/cworld.mjs): the level budget at any size,
  // so it leaves the ROM to the area around it (NYC's 655 m core grew to 63 MB with the world budget)
  for (const km of [0.66, 1.3, 10]) assert.equal(groundTexBudget(area(km, { world: true, openBorder: true })), level, `${km} km core`);
  // and buildBlob keeps to it: a 400 m open-border core (as a world it would get 1.8 times the budget)
  const sc = Object.assign(synthScene({ size: 400, imagePx: 512 }), { metersPerUnit: 0.01, world: true, openBorder: true });
  const r = buildBlob(sc, { minPageCache: 1048576, maxRomSize: 64 << 20, BLOB_ROM: 8 << 20, ramBudget: 1e9 }, {});
  assert.ok(r.model.stats.tiles * 1576 <= level * 1.05, `${r.model.stats.tiles} tiles`);
});

await test('world: a tight near-ground budget keeps every land tile near, in CI4 (A-004: no near/coarse lines)', () => {
  const sc = Object.assign(synthScene({ size: 400, imagePx: 512 }), { metersPerUnit: 0.01, world: true });
  const near = (hiBytes) => {
    const lines = [];
    const m = compileLevel(sc, { detail: detailFor(0, hiBytes != null ? { hiBytes } : {}), texBudget: 900000, log: (s) => lines.push(s) });
    const l = lines.find((s) => s.startsWith('near ground:'));
    const [, sub, fmt, picked, of] = l.match(/(\d+) sub-tiles of \d+x\d+ (CI\d) \((\d+) of (\d+) tiles/);
    return { sub: +sub, fmt, picked: +picked, of: +of, bytes: m.stats.hiTexBytes };
  };
  const full = near();
  assert.equal(full.fmt, 'CI8');
  const tight = near(Math.floor(full.bytes * 0.6));
  assert.equal(tight.fmt, 'CI4', 'over the CI8 budget: CI4');
  assert.equal(tight.picked, full.picked, 'the same tiles');
  assert.ok(tight.bytes <= full.bytes * 0.6, `${tight.bytes} within the budget`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
