// The world suite's camera spots (tests/world/shots.py), a copy of tests/n64/look_views.mjs with typical roofs:
// Camera spots for judging the look in the emulator, from a ROM's own
// collision: street views (Mario on the ground looking down the longest open direction, i.e. along a
// street), facade views (a building wall 15-35 m ahead) and roof views (the highest roofs Mario can
// stand on, looking over the city).
//   node tests/n64/look_views.mjs out/roms/<name>.z64 [N] > out/roms/<name>.views.json
import fs from 'node:fs';
import { parseHeader, parseCollision, blobOffset } from '../../web/js/n64/dlsim.js';
import { sm64Normal } from '../../web/js/n64/terrain.js';

const rom = new Uint8Array(fs.readFileSync(process.argv[2]));
const N = Number(process.argv[3] || 6);
const at = blobOffset(rom);
const size = new DataView(rom.buffer).getUint32(at + 8);
const blob = rom.slice(at, at + size);
const h = parseHeader(blob);
const col = parseCollision(blob, h.collision);
const floors = [], walls = [];
for (const t of col.tris) {
  if (t.type === 0x0A) continue;
  const n = sm64Normal(t.v);
  if (n[1] > 0.01) floors.push({ v: t.v, n }); else if (Math.abs(n[1]) <= 0.01) walls.push({ v: t.v, n });
}
const CELL = 1024, idx = new Map(), widx = new Map();
const put = (m, f) => {
  const xs = f.v.map((p) => p[0]), zs = f.v.map((p) => p[2]);
  for (let cx = Math.floor(Math.min(...xs) / CELL); cx <= Math.floor(Math.max(...xs) / CELL); cx++)
    for (let cz = Math.floor(Math.min(...zs) / CELL); cz <= Math.floor(Math.max(...zs) / CELL); cz++) {
      const k = `${cx},${cz}`; if (!m.has(k)) m.set(k, []); m.get(k).push(f);
    }
};
for (const f of floors) put(idx, f);
for (const w of walls) put(widx, w);
function floorsAt(x, z) {
  const out = [];
  for (const f of idx.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) || []) {
    const [a, b, c] = f.v;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (!d) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2;
    if (l1 >= 0 && l2 >= 0 && l3 >= 0) out.push(l1 * a[1] + l2 * b[1] + l3 * c[1]);
  }
  return out.sort((p, q) => q - p);
}
// free distance from (x, y, z) along (dx, dz): first wall (at that height) crossed
function free(x, y, z, dx, dz, max = 8000) {
  for (let d = 100; d < max; d += 100) {
    const px = x + dx * d, pz = z + dz * d;
    if (Math.abs(px) > h.extent || Math.abs(pz) > h.extent) return d;
    const ys = floorsAt(px, pz);
    if (!ys.length) return d;
    // a floor much higher than here right ahead = a building
    if (ys[0] > y + 250 && ys[ys.length - 1] < y + 250) return d;
  }
  return max;
}
let seed = 777;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x7FFFFFFF; };
const e = h.extent - 600;
const inWater = (x, z, y) => h.waterList.some(([x0, z0, x1, z1, wy]) => x >= x0 - 100 && x <= x1 + 100 && z >= z0 - 100 && z <= z1 + 100 && y < wy + 50);
const yawOf = (dx, dz) => Math.round(Math.atan2(dx, dz) / (2 * Math.PI) * 65536) & 0xFFFF;
const cands = [], roofs = [];
for (let i = 0; i < 6000; i++) {
  const x = Math.round((rnd() * 2 - 1) * e), z = Math.round((rnd() * 2 - 1) * e);
  const ys = floorsAt(x, z);
  if (!ys.length) continue;
  const around = [[80, 0], [-80, 0], [0, 80], [0, -80]].map(([dx, dz]) => floorsAt(x + dx, z + dz)[0]);
  if (around.some((y) => y === undefined || Math.abs(y - ys[0]) > 30)) continue;
  if (inWater(x, z, ys[0])) continue;
  const y = ys[0];
  if (ys.length === 1) {
    // a street: the best direction is long, with walls close on both sides
    let best = null;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      const ahead = free(x, y, z, dx, dz), back = free(x, y, z, -dx, -dz, 1400);
      const left = free(x, y, z, dz, -dx, 3000), right = free(x, y, z, -dz, dx, 3000);
      if (back < 900) continue; // room for the camera
      const score = Math.min(ahead, 5000) - 0.6 * Math.max(left, right) - 0.3 * Math.min(left, right);
      if (!best || score > best.score) best = { score, yaw: yawOf(dx, dz), ahead, left, right };
    }
    if (best) cands.push({ x, y: Math.round(y), z, ...best });
  } else if (ys[0] - ys[ys.length - 1] > 600) roofs.push({ x, y: Math.round(y), z, h: ys[0] - ys[ys.length - 1] });
}
// farthest-point picking among the best street spots
const pickSpread = (list, n) => {
  const out = [];
  const pool = list.slice().sort((a, b) => b.score - a.score).slice(0, Math.max(n * 6, 30));
  while (out.length < n && pool.length) {
    let bi = 0, bd = -1;
    pool.forEach((c, i) => { const d = out.length ? Math.min(...out.map((o) => Math.hypot(o.x - c.x, o.z - c.z))) : c.score; if (d > bd) { bd = d; bi = i; } });
    out.push(pool.splice(bi, 1)[0]);
  }
  return out;
};
const views = [];
pickSpread(cands, N).forEach((c, i) => views.push({ name: `street${i}`, x: c.x, y: c.y, z: c.z, yaw: c.yaw }));
// facades: a wall 1500..3500 ahead, square on
for (const c of cands.slice(0, 400)) {
  if (views.filter((v) => v.name.startsWith('facade')).length >= Math.ceil(N / 2)) break;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const d = free(c.x, c.y, c.z, dx, dz);
    if (d >= 1500 && d <= 3000 && free(c.x, c.y, c.z, -dx, -dz, 1400) >= 900 && views.every((v) => Math.hypot(v.x - c.x, v.z - c.z) > 1500)) {
      views.push({ name: `facade${views.filter((v) => v.name.startsWith('facade')).length}`, x: c.x, y: c.y, z: c.z, yaw: yawOf(dx, dz) });
      break;
    }
  }
}
// roofs: typical ones first (the highest less than 35 m above the spawn, towers' tops show little), looking
// towards the level's centre
const low = h.spawn[1] + 3500;
roofs.sort((a, b) => ((a.y > low) - (b.y > low)) || (b.y - a.y));
const rsel = [];
for (const r of roofs) { if (rsel.length >= 3) break; if (rsel.every((o) => Math.hypot(o.x - r.x, o.z - r.z) > 2500)) rsel.push(r); }
rsel.forEach((r, i) => views.push({ name: `roof${i}`, x: r.x, y: r.y, z: r.z, yaw: yawOf(-r.x, -r.z) }));
views.push({ name: 'spawn', x: h.spawn[0], y: h.spawn[1], z: h.spawn[2], yaw: h.spawnYaw & 0xFFFF });
console.log(JSON.stringify(views, null, 1));
