// The continuous world's map block (web/js/n64/cwmap.js; base: e64_map.c cw_map_init / cw_tile / z_decode): the
// tile codec round trip, the block's layout, every tile decoding to the painted level, the look's colours.
//   node tests/n64/cwmap_test.mjs
import assert from 'node:assert/strict';
import { buildCwMap, zEncode, zTables, zDecode, ZNLIT, ZNDIST, CWMAP_HEAD } from '../../web/js/n64/cwmap.js';

let ok = 0;
const t = (name, f) => { f(); ok++; console.log('ok  ', name); };

t('codec: random, flat, striped and image-like tiles round-trip', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8) & 255;
  const tiles = [];
  tiles.push(Uint8Array.from({ length: 1024 }, rnd));                                     // noise (no matches)
  tiles.push(new Uint8Array(1024).fill(9).map((v, i) => (i === 517 ? 3 : v)));           // flat + a speck
  tiles.push(Uint8Array.from({ length: 1024 }, (_, i) => ((i >> 5) % 3) * 40 + (i & 1))); // rows repeating
  tiles.push(Uint8Array.from({ length: 1024 }, (_, i) => (((i & 31) - (i >> 5)) % 7 === 0 ? 200 : 20 + ((i >> 7) & 3))));
  const z = zEncode(tiles);
  assert.ok(Math.max(...z.litLen, ...z.distLen) <= 11, 'code lengths <= 11');
  const T = zTables(z.litLen, z.distLen);
  tiles.forEach((tile, k) => assert.deepEqual(zDecode(z.streams[k], T), tile, `tile ${k}`));
  assert.ok(z.streams[1].length < 40 && z.streams[2].length < 200, `small streams: ${z.streams[1].length}, ${z.streams[2].length}`);
});

// a synthetic area: 6 x 6 regions, the core 2 x 2 in the middle, a river, a park, a street grid, blocks
const R = 8192, NX = 6, NZ = 6, X0 = -3 * R, Z0 = -3 * R;
const scene = {
  water: [{ outline: [[-240, -240], [-150, -240], [-150, 240], [-240, 240]] }],                           // metres
  landcover: [{ kind: 'park', outline: [[60, 60], [200, 60], [200, 200], [60, 200]] }],
  roads: [], buildings: [], plazas: [], trees: [{ x: 100, z: 100, radius: 4 }], waterways: [],
};
for (let k = -4; k <= 4; k++) {
  scene.roads.push({ kind: k % 2 ? 'residential' : 'primary', width: 12, points: [[k * 50, -240], [k * 50, 240]] });
  scene.roads.push({ kind: 'secondary', width: 10, points: [[-140, k * 50], [240, k * 50]] });
}
for (let a = -2; a <= 0; a++) for (let b = -4; b <= 3; b++) {
  const x = a * 50 + 8, z = b * 50 + 8;
  scene.buildings.push({ outline: [[x, z], [x + 30, z], [x + 30, z + 30], [x, z + 30]], height: 10 + 20 * ((a + b) & 3) });
}
const ctx = {
  NX, NZ, X0, Z0, R, CELL: R / 8, coreI: 2, coreJ: 2,
  core: { world: { x0: -R, z0: -R, nx: 2, nz: 2 } },
  sampler: { toCore: (tile, x, z) => [x * 100, z * 100], alt: () => 10, valid: () => true },
  tiles: [{ scene }],
};
const built = buildCwMap(ctx, { keep: true, finest: 192, coarsest: 1000 });
const b = built.bytes, dv = new DataView(b.buffer);

t('layout: magic, levels coarse to fine, the core rectangle, offsets inside', () => {
  assert.equal(String.fromCharCode(...b.subarray(0, 4)), 'E64W');
  assert.equal(dv.getUint16(4), 1);
  const n = dv.getUint16(6);
  assert.equal(n, built.levels.length);
  assert.ok(n >= 2 && n <= 8);
  assert.deepEqual([0x18, 0x1C, 0x20, 0x24].map((o) => dv.getInt32(o)), [-R, -R, R, R]);
  assert.deepEqual([dv.getInt32(0x10), dv.getInt32(0x14)], [3 * R - 2048, 3 * R - 2048]);
  assert.ok(Math.abs(dv.getFloat32(12) - 0.01) < 1e-9);
  assert.equal(dv.getUint32(8), CWMAP_HEAD);
  let prev = Infinity;
  for (let k = 0; k < n; k++) {
    const a = 0x30 + 20 * k, upt = dv.getFloat32(a), nx = dv.getUint16(a + 12), nz = dv.getUint16(a + 14), ix = dv.getUint32(a + 16);
    assert.ok(upt < prev, 'coarsest first'); prev = upt;
    // (the level covers the grid)
    assert.ok(dv.getFloat32(a + 4) <= X0 + 1 && dv.getFloat32(a + 4) + nx * 31 * upt >= X0 + NX * R - 1);
    assert.ok(ix % 8 === 0 && ix + 8 * nx * nz <= b.length);
    for (let i = 0; i < nx * nz; i++) {
      const e = ix + 8 * i, off = dv.getUint32(e), size = dv.getUint16(e + 4), kind = b[e + 6];
      assert.ok(kind <= 2);
      if (kind !== 2) assert.ok(off % 4 === 0 && off + size <= b.length && size > 0 && size <= 1024);
    }
  }
  assert.equal(b.length % 16, 0);
});

t('every tile decodes to its level (the base decodes the same way)', () => {
  const za = dv.getUint32(0x2C);
  const T = zTables([...b.subarray(za, za + ZNLIT)], [...b.subarray(za + ZNLIT, za + ZNLIT + ZNDIST)]);
  built.levels.forEach((L, k) => {
    const a = 0x30 + 20 * k, nx = dv.getUint16(a + 12), ix = dv.getUint32(a + 16);
    for (let i = 0; i < L.nx * L.nz; i++) {
      const e = ix + 8 * i, off = dv.getUint32(e), size = dv.getUint16(e + 4), kind = b[e + 6];
      const tile = kind === 2 ? new Uint8Array(1024).fill(b[e + 7]) : kind === 0 ? b.subarray(off, off + 1024) : zDecode(b.subarray(off, off + size), T);
      const tx = i % nx, ty = Math.floor(i / nx);
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) assert.equal(tile[y * 32 + x], L.idx[(ty * 31 + y) * L.tw + tx * 31 + x]);
    }
  });
});

t('the look: water blue, the park green, roads light, the void outside the border', () => {
  const L = built.levels[built.levels.length - 1];
  const at = (x, z) => { const i = Math.round((x - L.minX) / L.upt), j = Math.round((z - L.minZ) / L.upt); return built.pal[L.idx[j * L.tw + i]].map((v) => v << 3); };
  const [wr, wg, wb] = at(-17500, 1000);
  assert.ok(wb > wr + 40 && wb > wg, `water ${[wr, wg, wb]}`);
  const [pr, pg, pb] = at(12500, 12500);
  assert.ok(pg > pr + 15 && pg > pb, `park ${[pr, pg, pb]}`);
  const road = at(0, 3000);            // the primary at x = 0
  assert.ok(road[0] > 180 && road[1] > 160, `road ${road}`);
  const v = at(X0 + 300, Z0 + 300);    // beyond the border (3 R - 2048)
  assert.ok(v[0] < 40 && v[2] < 50, `void ${v}`);
});

console.log(`cwmap: ${ok} ok`);
