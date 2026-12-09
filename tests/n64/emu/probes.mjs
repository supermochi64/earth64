// Test points for the emulator tests, computed from the ROM's own blob (its collision data):
// ground spots with their floor height, roofs (floors well above the ground under them), walls
// tall enough to wall-kick (with a spot in front of each), the star, a car.
//   node tests/n64/emu/probes.mjs out/roms/<name>.z64 > out/roms/<name>.probes.json
import fs from 'node:fs';
import { parseHeader, parseCollision, blobOffset } from '../../../web/js/n64/dlsim.js';
import { sm64Normal } from '../../../web/js/n64/terrain.js';

const rom = new Uint8Array(fs.readFileSync(process.argv[2]));
const at = process.argv[3] ? Number(process.argv[3]) : blobOffset(rom);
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
// a grid index over floors
const CELL = 1024, idx = new Map();
for (const f of floors) {
  const xs = f.v.map((p) => p[0]), zs = f.v.map((p) => p[2]);
  for (let cx = Math.floor(Math.min(...xs) / CELL); cx <= Math.floor(Math.max(...xs) / CELL); cx++)
    for (let cz = Math.floor(Math.min(...zs) / CELL); cz <= Math.floor(Math.max(...zs) / CELL); cz++) {
      const k = `${cx},${cz}`; if (!idx.has(k)) idx.set(k, []); idx.get(k).push(f);
    }
}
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
// the top floor's normal.y at x,z (SM64 makes Mario slide on default floors steeper than ~38 deg:
// normal.y < 0.788; ground probes only use floors he can stand on)
function topNormalY(x, z) {
  let best = -Infinity, ny = 1;
  for (const f of idx.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) || []) {
    const [a, b, c] = f.v;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (!d) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2;
    if (l1 >= 0 && l2 >= 0 && l3 >= 0) { const y = l1 * a[1] + l2 * b[1] + l3 * c[1]; if (y > best) { best = y; ny = f.n[1]; } }
  }
  return ny;
}
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x7FFFFFFF; };
const e = h.extent - 400;
const cars = h.objectList.filter((o) => o.type === 1);
const ground = [], roofs = [];
const inWater = (x, z, y) => h.waterList.some(([x0, z0, x1, z1, wy]) => x >= x0 - 100 && x <= x1 + 100 && z >= z0 - 100 && z <= z1 + 100 && y < wy + 50);
for (let i = 0; i < 4000 && (ground.length < 24 || roofs.length < 12); i++) {
  const x = Math.round((rnd() * 2 - 1) * e), z = Math.round((rnd() * 2 - 1) * e);
  const ys = floorsAt(x, z);
  if (!ys.length) continue;
  // the same height a little around: not on an edge
  // (60 for the floor itself, 140 so nothing Mario can land on stands beside the spot: a rooftop water tank 1.3 m
  // from a Copacabana roof probe caught him 2 m above the roof)
  const around = [[60, 0], [-60, 0], [0, 60], [0, -60], [140, 0], [-140, 0], [0, 140], [0, -140], [100, 100], [-100, 100], [100, -100], [-100, -100]].map(([dx, dz]) => floorsAt(x + dx, z + dz)[0]);
  if (around.some((y) => y === undefined || Math.abs(y - ys[0]) > 40)) continue;
  if (inWater(x, z, ys[0])) continue;
  // not on a parked car (its collision lifts him onto the bonnet: Iowa expected -830.5, he stood at -760 on a car 34 away)
  if (cars.some((o) => Math.hypot(o.x - x, o.z - z) < 450)) continue;
  if ([[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]].some(([dx, dz]) => topNormalY(x + dx, z + dz) < 0.82)) continue;
  if (ys.length === 1 && ground.length < 24) ground.push({ x, z, y: Math.round(ys[0] * 10) / 10 });
  else if (ys.length > 1 && ys[0] - ys[ys.length - 1] > 250 && roofs.length < 12) roofs.push({ x, z, y: Math.round(ys[0] * 10) / 10, below: ys[ys.length - 1] });
}
// walls: tall ones, with ground in front of them
const kick = [];
for (const w of walls.sort(() => rnd() - 0.5)) {
  const ys = w.v.map((p) => p[1]);
  if (Math.max(...ys) - Math.min(...ys) < 700) continue;
  const cx = (w.v[0][0] + w.v[1][0] + w.v[2][0]) / 3, cz = (w.v[0][2] + w.v[1][2] + w.v[2][2]) / 3;
  const len = Math.hypot(w.n[0], w.n[2]);
  const nx = w.n[0] / len, nz = w.n[2] / len;
  const fx = Math.round(cx + nx * 300), fz = Math.round(cz + nz * 300);
  if (Math.abs(fx) > e || Math.abs(fz) > e) continue;
  const fy = floorsAt(fx, fz);
  if (fy.length !== 1 || inWater(fx, fz, fy[0])) continue;
  if (fy[0] < Math.min(...ys) || fy[0] > Math.max(...ys) - 600) continue;
  // the run-up is level ground Mario can run on, away from parked cars: the same floor (+-40, not steep) around
  // the spot and on the way to the wall (Shanghai / Cairo: spots on ramps and slopes beside towers -> 0/6 kicks
  // that said nothing about the walls)
  if (cars.some((o) => Math.hypot(o.x - fx, o.z - fz) < 450)) continue;
  const level = (x, z) => { const f = floorsAt(x, z); return f.length && Math.abs(f[0] - fy[0]) <= 40 && topNormalY(x, z) >= 0.9; };
  if (![[60, 0], [-60, 0], [0, 60], [0, -60]].every(([dx, dz]) => level(fx + dx, fz + dz))) continue;
  // every 15 units of the run-up, up to 45 from the wall (three samples missed a short steep step 106 in front of an
  // Amsterdam facade: he stopped there and jumped in place) and 50 to each side (his radius)
  const runUp = [];
  for (let d = 285; d >= 45; d -= 15) for (const sd of [-50, 0, 50]) runUp.push([cx + nx * d + nz * sd, cz + nz * d - nx * sd]);
  if (!runUp.every(([x, z]) => level(x, z))) continue;
  // wall must face the spot and be the building's (the border walls are > 2000 tall: skip)
  if (Math.max(...ys) - Math.min(...ys) > 30000) continue;
  // the wall piece's extent along the wall (tangent t) and its height: a pass-through = behind the plane
  // AND within this extent; behind the plane beyond its ends = he went around (play_test.py)
  const tx = -nz, tz = nx;
  const ts = w.v.map((p) => (p[0] - cx) * tx + (p[2] - cz) * tz);
  // a wide wall, not a post: tall thin colliders (poles 24 units across: Longyearbyen kicks 2/6) can't be kicked off
  // head-on, Mario glances along their side as in vanilla; a triangle's own extent is a lower bound of the face's
  if (Math.max(...ts) - Math.min(...ts) < 120) continue;
  // a clear run-up: no other collision (planters, bikes, benches against the facade: Amsterdam, he stopped 106 in
  // front and jumped in place) in the corridor from the spot to the wall, +-70 wide, up to 250 above the ground
  const blocked = walls.some((o) => o !== w && o.v.some((p) => {
    const d = (p[0] - cx) * nx + (p[2] - cz) * nz, t = (p[0] - cx) * tx + (p[2] - cz) * tz;
    return d > 25 && d < 320 && Math.abs(t) < 70 && p[1] > fy[0] - 20 && p[1] < fy[0] + 250;
  }));
  if (blocked) continue;
  kick.push({ x: fx, z: fz, y: fy[0], wallX: Math.round(cx), wallZ: Math.round(cz), nx, nz, yaw: Math.round(Math.atan2(-nx, -nz) / (2 * Math.PI) * 65536) & 0xFFFF,
    tx, tz, t0: Math.round(Math.min(...ts)), t1: Math.round(Math.max(...ts)), yBot: Math.min(...ys), yTop: Math.max(...ys) });
  if (kick.length >= 8) break;
}
// the level border: the outermost wall vertices are the border walls (death plane excluded: it is a floor)
let bx = 0, bz = 0;
for (const w of walls) for (const v of w.v) { bx = Math.max(bx, Math.abs(v[0])); bz = Math.max(bz, Math.abs(v[2])); }
// spots 300 inside each edge (more of them next to buildings: tall walls within 600 of the edge), Mario runs
// at the edge from there and must stay inside the level
const border = [];
const nearEdgeWall = (x, z) => walls.some((w) => w.v.some((v) => Math.abs(v[0] - x) < 700 && Math.abs(v[2] - z) < 700) && Math.max(...w.v.map((v) => v[1])) - Math.min(...w.v.map((v) => v[1])) > 300 &&
  !w.v.every((v) => Math.abs(Math.abs(v[0]) - bx) < 5 || Math.abs(Math.abs(v[2]) - bz) < 5));
for (const side of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
  const cand = [];
  const span = side[0] ? bz : bx, steps = Math.floor((span - 300) / 400);
  for (let k = -steps; k <= steps; k++) {
    const along = k * 400;
    const x = side[0] ? side[0] * (bx - 300) : along, z = side[0] ? along : side[1] * (bz - 300);
    const fy = floorsAt(x, z);
    if (!fy.length || inWater(x, z, fy[0])) continue;
    cand.push({ x: Math.round(x), z: Math.round(z), y: fy[0], tx: Math.round(side[0] ? side[0] * (bx + 400) : x), tz: Math.round(side[0] ? z : side[1] * (bz + 400)), busy: nearEdgeWall(x, z) });
  }
  cand.sort((a, b) => b.busy - a.busy);
  // every spot next to a building on the edge, plus three others per side
  border.push(...cand.filter((c) => c.busy), ...cand.filter((c) => !c.busy).slice(0, 3));
}
// swim probes: a spot in deep water (the bed >= 250 under the surface) in each of the biggest water boxes, and the
// nearest way out: the first floor along 24 directions that reaches up to the water line (a bank, the steps of a quay)
// and that Mario can get onto from the water (at most 180 above the surface -- a water jump reaches about that -- walkable); play_test.py drops him in,
// he must swim, swim to it and climb out
const swim = [];
const boxes = (h.waterList || []).filter((b) => (b[5] || 0) !== 1).slice().sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
for (const b of boxes) {
  if (swim.length >= 3) break;
  const [x0, z0, x1, z1, wy] = b;
  let best = null;
  for (let k = 0; k < 40 && !best; k++) {
    const x = Math.round(x0 + (x1 - x0) * (0.2 + 0.6 * rnd())), z = Math.round(z0 + (z1 - z0) * (0.2 + 0.6 * rnd()));
    if (Math.abs(x) > e || Math.abs(z) > e) continue;
    const fy = floorsAt(x, z);
    if (!fy.length || wy - fy[0] < 250 || fy.length > 1) continue;
    if (swim.some((s2) => Math.hypot(s2.x - x, s2.z - z) < 1500)) continue;
    // the way out
    let exit = null;
    for (let d = 100; d < 4000 && !exit; d += 50) {
      for (let a = 0; a < 24 && !exit; a++) {
        const ang = (a / 24) * Math.PI * 2, ex = x + Math.cos(ang) * d, ez = z + Math.sin(ang) * d;
        if (Math.abs(ex) > e || Math.abs(ez) > e) continue;
        const f = floorsAt(ex, ez);
        if (!f.length) continue;
        if (f.length === 1 && f[0] >= wy - 5 && f[0] <= wy + 180 && topNormalY(ex, ez) >= 0.8) exit = { x: Math.round(ex), z: Math.round(ez), y: Math.round(f[0]) };
      }
    }
    if (exit) best = { x, z, bed: Math.round(fy[0]), water: wy, exit };
  }
  if (best) swim.push(best);
}
const star = h.objectList.find((o) => o.type === 4);
const car = h.objectList.find((o) => o.type === 1);
console.log(JSON.stringify({ spawn: h.spawn, extent: h.extent, bounds: [bx, bz], border, ground, roofs, kick, swim, star, car, reds: h.objectList.filter((o) => o.type === 3), surfaces: col.tris.length }, null, 1));
