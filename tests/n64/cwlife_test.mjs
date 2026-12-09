// Street life for a continuous world's synthesized regions (web/js/n64/cwlife.js; base: e64_life.c load_cw_block):
// the block's layout, the ways' geometry against roads and buildings, junctions shared exactly across regions.
//   node tests/n64/cwlife_test.mjs
import assert from 'node:assert/strict';
import { buildCwLife, cwLifeModel, unpackBlock, CWLIFE_HEAD } from '../../web/js/n64/cwlife.js';
import { segDist2, WAY, SPOT } from '../../web/js/n64/life.js';

// a 4 x 3 grid of 8192-unit regions, the core (1 x 1) at (3, 2); a crossing of two 9 m streets in region (1, 1), a
// one-lane street, a service lane, a bridge deck, buildings at the corners and one over a sidewalk, water in (0, 0)
const R = 8192, CELL = 1024, NX = 4, NZ = 3, X0 = -2 * R, Z0 = -1.5 * R, coreI = 3, coreJ = 2;
const regions = [];
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  regions.push(i === coreI && j === coreJ ? null : { i, j, cx: X0 + (i + 0.5) * R, cz: Z0 + (j + 0.5) * R, h: new Array(81).fill(100), roads: [], buildings: [], trees: [], waterMask: new Array(8).fill(0), waterY: -32000 });
}
const reg = (i, j) => regions[j * NX + i];
const C = reg(1, 1); // the crossing at its centre: world (cx, cz)
const put = (r, pts, width, ys = null) => r.roads.push({ pts: pts.map(([x, z]) => [Math.round(x - r.cx), Math.round(z - r.cz)]), ys, width, cls: 1 });
// street A along x through three regions (pieces share their end points), street B along z
for (const i of [0, 1, 2]) { const r = reg(i, 1); put(r, [[r.cx - R / 2, C.cz], [r.cx, C.cz], [r.cx + R / 2, C.cz]], 900); }
put(C, [[C.cx, C.cz - R / 2], [C.cx, C.cz], [C.cx, C.cz + R / 2]], 900);
// a one-lane street (3.5 m) in region (2, 0), a service lane in (0, 2), a deck in (2, 2)
put(reg(2, 0), [[reg(2, 0).cx - 3000, reg(2, 0).cz], [reg(2, 0).cx + 3000, reg(2, 0).cz]], 350);
put(reg(0, 2), [[reg(0, 2).cx - 3000, reg(0, 2).cz], [reg(0, 2).cx + 3000, reg(0, 2).cz]], 400);
put(reg(2, 2), [[reg(2, 2).cx - 3000, reg(2, 2).cz], [reg(2, 2).cx + 3000, reg(2, 2).cz]], 800, [600, 900]);
const box = (r, x0, z0, x1, z1) => r.buildings.push({ pts: [[x0, z0], [x0, z1], [x1, z1], [x1, z0]].map(([x, z]) => [x - r.cx, z - r.cz]), by: 40, ty: 3000 });
box(C, C.cx + 700, C.cz + 700, C.cx + 3000, C.cz + 3000);          // a corner block, clear of the sidewalk
box(C, C.cx + 2000, C.cz - 1500, C.cx + 2600, C.cz - 450);        // over the sidewalk (south of A, east of B)
reg(0, 0).waterMask.fill(0xFF);
const waterLevel = new Float32Array(NX * 8 * NZ * 8).fill(NaN);
for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) waterLevel[r * NX * 8 + c] = 0;
reg(0, 0).waterY = 0;
const osm = [
  { kind: 'residential', pts: [[X0, C.cz], [X0 + 3 * R, C.cz]] },
  { kind: 'residential', pts: [[C.cx, C.cz - R / 2], [C.cx, C.cz + R / 2]] },
  { kind: 'residential', pts: [[reg(2, 0).cx + 3000, reg(2, 0).cz], [reg(2, 0).cx - 3000, reg(2, 0).cz]] }, // (mapped east to west)
  { kind: 'service', pts: [[reg(0, 2).cx - 3000, reg(0, 2).cz], [reg(0, 2).cx + 3000, reg(0, 2).cz]] },
  { kind: 'primary', pts: [[reg(2, 2).cx - 3000, reg(2, 2).cz], [reg(2, 2).cx + 3000, reg(2, 2).cz]] },
];
const ctx = () => ({ regions, NX, NZ, X0, Z0, R, CELL, coreI, coreJ, core: { world: { nx: 1, nz: 1 } }, waterLevel, osm, log: () => {} });
const inBox = (x, z, b, m) => x > b[0] - m && x < b[2] + m && z > b[1] - m && z < b[3] + m;
const boxes = [[C.cx + 700, C.cz + 700, C.cx + 3000, C.cz + 3000], [C.cx + 2000, C.cz - 1500, C.cx + 2600, C.cz - 450]];

let ok = 0;
const t = (name, f) => { f(); ok++; console.log('ok  ', name); };
const M = cwLifeModel(ctx());
const walk = M.ways.filter((w) => w.flags & WAY.WALK_C), drive = M.ways.filter((w) => w.flags & WAY.DRIVE);

t('walking: the sidewalk middles (half width + 1.75 m) beside the streets, not in buildings or roads', () => {
  assert.ok(walk.length >= 8, String(walk.length));
  for (const w of walk) for (let k = 0; k <= 10; k++) {
    const x = w.x0 + ((w.x1 - w.x0) * k) / 10, z = w.z0 + ((w.z1 - w.z0) * k) / 10;
    for (const b of boxes) assert.ok(!inBox(x, z, b, 40), `in a building at ${x}, ${z}`);
    // (along a street: at the sidewalk middle; across one (a crosswalk): within the crossing's square)
    const dA = Math.abs(z - C.cz), dB = Math.abs(x - C.cx), one = reg(2, 0);
    const along = Math.abs(dA - 625) < 2 || Math.abs(dB - 625) < 2 || (Math.abs(x - one.cx) < 3100 && (Math.abs(Math.abs(z - one.cz) - 350) < 2 || (Math.abs(x - one.cx) > 2900 && Math.abs(z - one.cz) < 360))); // (the one-lane street: its sidewalks, joined across its ends)
    assert.ok(along, `off the sidewalk at ${x - C.cx}, ${z - C.cz}`);
  }
});
t('walking: corners and crosswalks: the four corners are junctions of four ways', () => {
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const n = walk.filter((w) => [[w.x0, w.z0], [w.x1, w.z1]].some(([x, z]) => Math.abs(x - C.cx - 625 * sx) < 1 && Math.abs(z - C.cz - 625 * sz) < 1)).length;
    assert.equal(n, 4, `corner ${sx}, ${sz}: ${n} ways`);
  }
});
t('walking: the sidewalk under the building is cut, nothing on the deck, the service lane or the water', () => {
  assert.ok(!walk.some((w) => Math.min(w.x0, w.x1) < C.cx + 2300 && Math.max(w.x0, w.x1) > C.cx + 2300 && Math.abs(w.z0 - (C.cz - 625)) < 2));
  for (const r of [reg(0, 2), reg(2, 2)]) assert.ok(!walk.some((w) => Math.abs((w.z0 + w.z1) / 2 - r.cz) < 1000 && Math.abs((w.x0 + w.x1) / 2 - r.cx) < 3500));
});
t('driving: two lanes on the streets, one way in the mapped direction on the one-lane street, none on the service lane, the deck at its height', () => {
  const A = drive.filter((w) => Math.abs(w.z0 - C.cz) < 1 && Math.abs(w.z1 - C.cz) < 1);
  assert.ok(A.length >= 3);
  for (const w of A) { assert.equal(w.flags, WAY.DRIVE); assert.ok(Math.abs(w.lane - 202.5) < 1, String(w.lane)); assert.ok(Math.hypot(w.x1 - w.x0, w.z1 - w.z0) <= 8000 + 1); }
  const one = drive.filter((w) => Math.abs(w.z0 - reg(2, 0).cz) < 1 && Math.abs(w.x0 - reg(2, 0).cx) < 3500);
  assert.ok(one.length >= 1);
  for (const w of one) { assert.equal(w.flags, WAY.DRIVE | WAY.ONEWAY); assert.equal(w.lane, 0); assert.ok(w.x1 < w.x0, 'mapped east to west'); }
  assert.ok(!drive.some((w) => Math.abs(w.z0 - reg(0, 2).cz) < 1 && Math.abs(w.x0 - reg(0, 2).cx) < 3500));
  const deck = drive.filter((w) => Math.abs(w.z0 - reg(2, 2).cz) < 1);
  assert.ok(deck.length >= 1 && deck.every((w) => w.y0 >= 590 && w.y1 <= 910));
});
t('driving: the crossing is one shared point of four ways', () => {
  const n = drive.filter((w) => [[w.x0, w.z0], [w.x1, w.z1]].some(([x, z]) => x === C.cx && z === C.cz)).length;
  assert.equal(n, 4);
});
t('the block: head, table, packed blocks round-trip, ends equal across regions in world units', () => {
  const c = ctx();
  const b = buildCwLife(c);
  const dv = new DataView(b.buffer);
  assert.equal(String.fromCharCode(...b.subarray(0, 4)), 'E64P');
  assert.equal(dv.getUint16(4), 1);
  assert.equal(dv.getUint16(6), NX); assert.equal(dv.getUint16(8), NZ);
  const maxBytes = dv.getUint32(12), table = dv.getUint32(16), maxPacked = dv.getUint16(20);
  assert.equal(table, CWLIFE_HEAD);
  assert.ok(maxBytes % 16 === 0 && maxBytes <= 3248);
  assert.equal(dv.getUint32(table + 4 * (coreJ * NX + coreI)), 0, 'no block for the core');
  const ends = new Map();
  let ways = 0;
  for (let k = 0; k < NX * NZ; k++) {
    const off = dv.getUint32(table + 4 * k);
    if (!off) continue;
    assert.ok(off % 2 === 0 && off + maxPacked + 16 <= b.length, 'room after the block for the base\'s read');
    const B = unpackBlock(b.subarray(off));
    assert.ok(4 + 6 * b[off] + 4 * B.ways.length + 8 * B.spots.length <= maxPacked);
    assert.ok(16 + 16 * B.ways.length + 8 * B.spots.length <= maxBytes);
    const r = regions[k];
    for (const w of B.ways) {
      ways++;
      // (each way's middle is in its region)
      const mx = (w.x0 + w.x1) / 2, mz = (w.z0 + w.z1) / 2;
      assert.ok(Math.abs(mx) <= R / 2 && Math.abs(mz) <= R / 2);
      if (w.flags & WAY.DRIVE) for (const [x, z] of [[w.x0, w.z0], [w.x1, w.z1]]) { const key = `${x + r.cx},${z + r.cz}`; if (!ends.has(key)) ends.set(key, new Set()); ends.get(key).add(k); }
    }
    for (const s of B.spots) assert.ok([SPOT.CHAT, SPOT.FLOCK, SPOT.WATER].includes(s.kind));
  }
  assert.equal(ways, c.cwLifeStats.ways);
  // street A's driving line runs through three regions: ends on it are shared by ways in two regions' blocks
  const onA = [...ends].filter(([key]) => Number(key.split(',')[1]) === C.cz && ![X0, X0 + 3 * R].includes(Number(key.split(',')[0])));
  assert.ok(onA.length >= 3);
  assert.ok(onA.some(([, s]) => s.size >= 2), 'a junction across a region border');
});
t('spots: gulls over the open water', () => {
  assert.ok(M.spots.some((s) => s.kind === SPOT.WATER && Math.abs(s.x - reg(0, 0).cx) < 1 && s.y === 0));
});
console.log(`${ok} passed`);
