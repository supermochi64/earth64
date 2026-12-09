// The skyline block (web/js/n64/skyline.js; base: e64_cworld.c sky_load / e64_cw_far): layout, budget, winding.
//   node tests/n64/skyline_test.mjs
import assert from 'node:assert/strict';
import { buildSkyline } from '../../web/js/n64/skyline.js';

const V = (x, y, z) => ({ x, y, z, s: 0, t: 0, r: 200, g: 180, b: 160, a: 255 });
const tower = [];
for (let k = 0; k < 8; k++) { const a = (k / 8) * 2 * Math.PI, b = ((k + 1) / 8) * 2 * Math.PI; tower.push([V(9000 + 300 * Math.cos(a), 0, 300 * Math.sin(a)), V(9000 + 300 * Math.cos(b), 0, 300 * Math.sin(b)), V(9000, 15000, 0)]); }
const model = {
  chunks: new Map([['lmf_juche', { name: 'lmf_juche', groups: new Map([['m', tower]]) }]]),
  materials: new Map([['m', { key: 'm' }]]), textures: new Map(),
  skylineBuildings: Array.from({ length: 400 }, (_, k) => ({ outer: [[k * 50, 0], [k * 50 + 40, 0], [k * 50 + 40, 40], [k * 50, 40]].map(([x, z]) => [x - 10000, z - 3000]), bottom: 0, top: 6000 + k, hM: 40 + k })),
};
let ok = 0;
const t = (name, f) => { f(); ok++; console.log('ok  ', name); };
t('layout: magic, count, size, items point inside', () => {
  const b = buildSkyline(model, { x0: -16384, z0: -16384, R: 8192 });
  const dv = new DataView(b.buffer);
  assert.equal(String.fromCharCode(...b.subarray(0, 4)), 'E64S');
  const n = dv.getUint16(6);
  assert.ok(n >= 2);
  assert.equal(dv.getUint32(0x18), b.length);
  for (let k = 0; k < n; k++) { const dl = dv.getUint32(0x20 + 16 * k + 12); assert.ok(dl > 0x20 && dl < b.length && dl % 8 === 0); assert.equal(b[dl], 0xE7); }
});
t('budget: the block fits, the landmark stays', () => {
  const b = buildSkyline(model, { x0: -16384, z0: -16384, R: 8192, maxBytes: 16 * 1024 });
  assert.ok(b.length <= 16 * 1024, String(b.length));
  const dv = new DataView(b.buffer), n = dv.getUint16(6);
  // (the tower's region: i = floor((9000 + 16384) / 8192) = 3)
  assert.ok(Array.from({ length: n }, (_, k) => dv.getInt16(0x20 + 16 * k)).includes(3));
});
t('nothing to show: no block', () => {
  assert.equal(buildSkyline({ chunks: new Map(), materials: new Map(), textures: new Map() }, { x0: 0, z0: 0, R: 8192 }), null);
});
console.log(`${ok} passed`);
