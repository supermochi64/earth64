// Street life (the base's e64_life.c): where townsfolk walk, cars drive, pigeons gather and gulls circle.
//
// The base simulates a few agents near Mario; this writes what they need to know about the place
// (docs/FORMAT_NOTES.md "Life", e64.h struct E64Life):
//   - WAYS: straight pieces of a path graph whose pieces meet at exactly equal ends (the base joins ends that
//     coincide): sidewalks along the carriageways (from ground.js's corridor widths, kept on paving, clear of
//     walls, poles, trees and parked cars, broken at junctions), the mapped footways and pedestrian streets, a
//     ring round each plaza, joined by short connectors (corners, crosswalks, footways meeting sidewalks); and the
//     carriageways' centre lines for driving cars (a lane each way, cars only where the lane is clear).
//   - SPOTS: benches (props.js) for sitters, chat places, pigeon places (plazas, park lawns), water for gulls.
//
// Townsfolk (walkers, sitters, chatters) and pigeons only live in built-up places (townMask: buildings and public
// streets round about; an island villa or a beach path has no townsfolk), only on the ground (never on a roof, a
// platform or a landmark: the collision's floors there must be the ground, raisedFloor), and their spots apart.
// checkLife() checks a result against the same rules (the generator logs its problems; tests/n64/life_test.mjs).
//
//   const L = buildLife({ G, P, scene, groundY, collision, inLake, inBuilding, border, benches, log })
//   L.ways  [{ x0, z0, x1, z1, y0, y1, flags, lane, side, spread }]   (level units; lane/side/spread in units)
//   L.spots [{ x, y, z, kind, yaw }]                                   (yaw: radians, (sin, cos) = facing (x, z))
import { MAT, regionOf } from './ground.js';

export const WAY = { DRIVE: 1, ONEWAY: 2, WALK_L: 4, WALK_R: 8, WALK_C: 16, CALM: 32 };
export const SPOT = { BENCH: 1, FLOCK: 2, WATER: 3, CHAT: 4 };

const WALKABLE = new Set([MAT.SIDEWALK, MAT.PLAZA, MAT.COBBLE, MAT.TACTILE, MAT.QUAY, MAT.GRAVEL, MAT.KERB]);
const ROADLIKE = new Set([MAT.ASPHALT, MAT.MARK, MAT.MARK_Y, MAT.MANHOLE]);
const GREEN = new Set([MAT.GRASS, MAT.LAWN]);
const FOOT = /footway|path|pedestrian|living_street|steps|cycleway|bridleway|corridor|track/;
const NO_CARS = /service|track|path|footway|pedestrian|steps|cycleway|construction|proposed|raceway/;
// public streets: what a town or a village has (service lanes, tracks and paths alone do not make one)
const STREET = /^(residential|living_street|unclassified|tertiary|secondary|primary|trunk|pedestrian|road)(_link)?$/;
// the built-up test (metres): within TOWN_R of a place at least TOWN_BLD buildings (a high-rise counts one per 20 m
// of height) and TOWN_ST metres of public street
export const TOWN = { cell: 20, r: 60, bld: 6, street: 40 };

// ---- small geometry -------------------------------------------------------------------------------------------
export const segDist2 = (px, pz, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + dx * t - px, qz = az + dz * t - pz;
  return [qx * qx + qz * qz, t];
};

// a uniform grid of items with an xz box
function grid(cell) {
  const m = new Map();
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  return {
    add(x0, z0, x1, z1, item) {
      for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) {
        const k = key(i, j);
        let a = m.get(k);
        if (!a) m.set(k, (a = []));
        a.push(item);
      }
    },
    near(x, z, r, fn) {
      for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++) for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) {
        const a = m.get(key(i, j));
        if (a) for (const it of a) if (fn(it) === true) return true;
      }
      return false;
    },
  };
}

// Douglas-Peucker on [x, z] points
export function simplify(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const [d] = segDist2(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol * tol) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// climate.js country -> the base's people mix (base/tools/life_model.py FOLKS: 0 mixed, 1 europe, 2 north america,
// 3 latin america, 4 east asia, 5 south asia, 6 southeast asia, 7 middle east, 8 africa, 9 oceania)
const FOLK_OF = { eu: 1, uk: 1, nordic: 10, ru: 1, us: 2, ca: 2, latam: 3, cn: 4, jp: 4, kr: 4, tw: 4, hk: 4, sasia: 5, sea: 6, mena: 7, afr: 8, au: 9, nz: 9 };
const GARB_OF = { jp: 1, sasia: 4, afr: 5 };
// the people's looks from the place (Dec 9 2026: pedestrians that fit the country, for immersion):
// folk is the skin and hair mix (life_model.py FOLKS), garb the regional dress (e64_life.c GR_*:
// 1 kimono, 2 lederhosen and dirndl, 3 thobe and ghutra (and the abaya), 4 sari and kurta, 5 wax print and gele,
// 6 kilt, 7 kurta, 8 FBI (and Secret Service) agents, 9 Secret Service (and FBI) agents, 10 Israel's and 11 New
// York's black hats)
// Pakistan's eastern border (lat, lon), roughly: west of it Pakistan and Afghanistan (Lahore, Islamabad), east of it
// India (Amritsar, Jammu, Srinagar, Delhi)
const PK_BORDER = [[23.5, 68.8], [24.3, 71.0], [26.0, 70.2], [28.0, 70.6], [29.0, 72.6], [30.0, 73.4], [31.0, 74.6], [32.6, 74.7], [33.5, 74.0], [35.0, 74.5], [37.0, 75.5]];
function pkBorder(lat) {
  if (lat <= PK_BORDER[0][0]) return PK_BORDER[0][1];
  for (let i = 1; i < PK_BORDER.length; i++) {
    const [a, la] = PK_BORDER[i - 1], [b, lb] = PK_BORDER[i];
    if (lat <= b) return la + ((lb - la) * (lat - a)) / (b - a);
  }
  return PK_BORDER[PK_BORDER.length - 1][1];
}
export function looksOf(R) {
  const { lat, lon, country } = R;
  let folk = FOLK_OF[country] ?? 0, garb = GARB_OF[country] ?? 0;
  if (country === 'mena' && lat > 29.4 && lat < 34.7 && lon > 34.2 && lon < 36.7) folk = 11;            // Israel, Lebanon: levant
  if (country === 'mena' && lat > 16 && lat < 30.6 && lon > 36.5 && lon < 60) garb = 3;                // the Gulf
  // the immune looks (e64_life.c GR_ISRAEL / GR_NYC: men in a black hat or kippa, never hurt): Israel, and New York's
  // Manhattan and Brooklyn
  if (country === 'mena' && lat > 29.4 && lat < 33.4 && lon > 34.2 && lon < 35.9) garb = 10;           // Israel
  if (country === 'us' && lat > 40.57 && lat < 40.88 && lon > -74.05 && lon < -73.83) garb = 11;        // Manhattan, Brooklyn
  if (country === 'eu' && lat > 46.3 && lat < 49.0 && lon > 9.5 && lon < 17.2) garb = 2;               // Bavaria, Austria
  if (country === 'uk' && lat > 55.4 && lon > -8 && lon < -1.8) garb = 6;                              // Scotland
  if (country === 'sasia' && lat > 23.5 && lon < pkBorder(lat)) garb = 7;                                // Pakistan, Afghanistan
  // Washington's government district (the Capitol, the Mall, the Federal Triangle, the White House): FBI and Secret
  // Service agents among the tourists, the Secret Service mostly round the White House (8 FBI-heavy, 9 SS-heavy)
  if (lat > 38.880 && lat < 38.904 && lon > -77.056 && lon < -77.000) garb = lat > 38.8935 && lon > -77.045 && lon < -77.028 ? 9 : 8;
  return { folk, garb };
}

// Built-up places (metres): town(x, z) is true where, within TOWN.r, there are at least TOWN.bld buildings and
// TOWN.street metres of public street (evaluated per TOWN.cell cell, at its centre)
export function townMask(scene, T = TOWN) {
  const bld = grid(T.r), st = grid(T.r);
  let nb = 0, ns = 0;
  for (const b of scene.buildings || []) {
    const o = b.outline;
    if (!o || o.length < 3) continue;
    let cx = 0, cz = 0;
    for (const p of o) { cx += p[0]; cz += p[1]; }
    cx /= o.length; cz /= o.length;
    // a high-rise counts as several buildings (a tower district -- Dubai Marina, Hong Kong -- has few, far-apart
    // buildings, each a block's worth of people): one per 20 m of height, at most a whole town's worth
    const w = Math.max(1, Math.min(T.bld, Math.floor((b.height || 0) / 20)));
    bld.add(cx, cz, cx, cz, [cx, cz, w]);
    nb++;
  }
  // public streets as samples every 5 m (each one stands for 5 m of street)
  const SS = 5;
  for (const r of scene.roads || []) {
    if (!r.points || r.points.length < 2 || r.tunnel || !STREET.test(r.kind || '')) continue;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const a = r.points[i], b = r.points[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / SS));
      for (let k = 0; k < n; k++) { const x = a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, z = a[1] + ((b[1] - a[1]) * (k + 0.5)) / n; st.add(x, z, x, z, [x, z, len / n]); ns++; }
    }
  }
  const memo = new Map();
  const cellTown = (i, j) => {
    const key = i * 100003 + j;
    let v = memo.get(key);
    if (v !== undefined) return v;
    const x = (i + 0.5) * T.cell, z = (j + 0.5) * T.cell, r2 = T.r * T.r;
    let b = 0, l = 0;
    bld.near(x, z, T.r, (p) => { if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < r2) b += p[2]; });
    if (b >= T.bld) st.near(x, z, T.r, (p) => { if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < r2) l += p[2]; });
    v = b >= T.bld && l >= T.street;
    memo.set(key, v);
    return v;
  };
  const town = (x, z) => cellTown(Math.floor(x / T.cell), Math.floor(z / T.cell));
  town.stats = () => { let n = 0; for (const v of memo.values()) n += v ? 1 : 0; return { buildings: nb, streetSamples: ns, cells: memo.size, townCells: n }; };
  return town;
}

// The collision's floors (units): raisedFloor(x, z, gy) is true when a floor over (x, z) lies above the ground gy by
// more than a kerb and less than a storey -- a roof, a terrace, a landmark's platform, a bench: no ground to walk on
// (the base snaps people to the floor it finds just above their path: they would stand up there)
export function floorIndex(collision, U) {
  const floors = grid(4 * U);
  for (const c of collision) {
    if (c.kind === 'border') continue;
    const t = c.tri;
    const ax = t[1][0] - t[0][0], ay = t[1][1] - t[0][1], az = t[1][2] - t[0][2];
    const bx = t[2][0] - t[0][0], by = t[2][1] - t[0][1], bz = t[2][2] - t[0][2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, nl = Math.hypot(nx, ny, nz) || 1;
    if (ny / nl < 0.5) continue;
    floors.add(Math.min(t[0][0], t[1][0], t[2][0]), Math.min(t[0][2], t[1][2], t[2][2]), Math.max(t[0][0], t[1][0], t[2][0]), Math.max(t[0][2], t[1][2], t[2][2]), t);
  }
  const lo = 0.4 * U, hi = Math.max(2.2 * U, 140);
  const heightIn = (t, x, z) => {
    const d = (t[1][2] - t[2][2]) * (t[0][0] - t[2][0]) + (t[2][0] - t[1][0]) * (t[0][2] - t[2][2]);
    if (Math.abs(d) < 1e-9) return null;
    const l1 = ((t[1][2] - t[2][2]) * (x - t[2][0]) + (t[2][0] - t[1][0]) * (z - t[2][2])) / d;
    const l2 = ((t[2][2] - t[0][2]) * (x - t[2][0]) + (t[0][0] - t[2][0]) * (z - t[2][2])) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) return null;
    return l1 * t[0][1] + l2 * t[1][1] + l3 * t[2][1];
  };
  return {
    raised: (x, z, gy) => floors.near(x, z, 0, (t) => { const h = heightIn(t, x, z); return h !== null && h > gy + lo && h <= gy + hi; }),
    // the floor the base would find from y + reach (the highest at or below it)
    under: (x, z, y) => { let best = -Infinity; floors.near(x, z, 0, (t) => { const h = heightIn(t, x, z); if (h !== null && h <= y && h > best) best = h; }); return best; },
  };
}

export function buildLife({ G, P, scene, groundY, collision = [], inLake = () => false, inBuilding = () => false, border, benches = [], log = () => {}, maxWays = Infinity, cars = true }) {
  const U = P.U, t0 = Date.now();
  // where townsfolk may be: built up, on the ground, not in a building or a landmark
  const town = townMask(scene);
  const inTown = (x, z) => town(x / U, z / U);
  const floors = floorIndex(collision, U);
  const [hx, hz] = border;
  const inside = (x, z, m) => Math.abs(x) < hx - m && Math.abs(z) < hz - m;
  const matAt = G ? (x, z) => G.materialAt(x / U, z / U) : () => -1;

  // ---- walls (solid between a kerb's height and a head's): a grid of their xz segments
  const walls = grid(3 * U);
  let wallCount = 0;
  for (const c of collision) {
    const t = c.tri;
    const ax = t[1][0] - t[0][0], ay = t[1][1] - t[0][1], az = t[1][2] - t[0][2];
    const bx = t[2][0] - t[0][0], by = t[2][1] - t[0][1], bz = t[2][2] - t[0][2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, nl = Math.hypot(nx, ny, nz) || 1;
    if (Math.abs(ny / nl) > 0.4 || c.kind === 'border') continue;
    // (its xz footprint: the two corners farthest apart)
    let best = -1, p = t[0], q = t[1];
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) { const d = Math.hypot(t[a][0] - t[b][0], t[a][2] - t[b][2]); if (d > best) { best = d; p = t[a]; q = t[b]; } }
    const y0 = Math.min(t[0][1], t[1][1], t[2][1]), y1 = Math.max(t[0][1], t[1][1], t[2][1]);
    walls.add(Math.min(p[0], q[0]), Math.min(p[2], q[2]), Math.max(p[0], q[0]), Math.max(p[2], q[2]), [p[0], p[2], q[0], q[2], y0, y1]);
    wallCount++;
  }
  // a body of radius r standing at (x, z) on the ground gy: inside a wall's reach?
  const blocked = (x, z, r, gy) => walls.near(x, z, r, (w) => w[5] > gy + 0.25 * U && w[4] < gy + 1.7 * U && segDist2(x, z, w[0], w[1], w[2], w[3])[0] < r * r);
  const okFoot = (x, z, r) => {
    if (!inside(x, z, 1.5 * U) || inLake(x, z) || !inTown(x, z) || inBuilding(x, z)) return false;
    const gy = groundY(x, z);
    return !blocked(x, z, r, gy) && !floors.raised(x, z, gy);
  };

  // ---- mapped footways (the sidewalks generated below keep away from them: no doubled lines)
  const roads = (scene.roads || []).filter((r) => r.points && r.points.length >= 2 && !r.tunnel);
  const footRoads = roads.filter((r) => !r.drivable && FOOT.test(r.kind || '') && !/rail|tram/.test(r.kind || ''));
  const footGrid = grid(4 * U);
  for (const r of footRoads) for (let i = 0; i + 1 < r.points.length; i++) {
    const a = r.points[i], b = r.points[i + 1];
    footGrid.add(Math.min(a[0], b[0]) * U, Math.min(a[1], b[1]) * U, Math.max(a[0], b[0]) * U, Math.max(a[1], b[1]) * U, [a[0] * U, a[1] * U, b[0] * U, b[1] * U]);
  }
  const nearFootway = (x, z, r) => footGrid.near(x, z, r, (s) => segDist2(x, z, s[0], s[1], s[2], s[3])[0] < r * r);

  // ---- runs: polylines of walkable points (units), each { pts, calm, spread, closed }
  const runs = [];
  const STEP = 1.2 * U;
  const pushRun = (pts, calm, spread, closed = false) => {
    if (pts.length < 2) return;
    let len = 0;
    for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (len < 2.5 * U) return;
    runs.push({ pts, calm, spread, closed });
  };
  // walk a polyline (metres) every `step` units: fn(x, z, ux, uz, s, t)
  const walkLine = (ptsM, fn) => {
    for (let s = 0; s + 1 < ptsM.length; s++) {
      const ax = ptsM[s][0] * U, az = ptsM[s][1] * U, bx = ptsM[s + 1][0] * U, bz = ptsM[s + 1][1] * U, len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const n = Math.max(1, Math.round(len / STEP));
      for (let k = 0; k < n + (s + 2 === ptsM.length ? 1 : 0); k++) { const t = k / n; fn(ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / len, (bz - az) / len, s, t); }
    }
  };

  // sidewalks: both sides of every carriageway (ground.js's corridor: half widths L / R and the sidewalk SW)
  let sideRuns = 0;
  if (G) for (const ri of G.roads) {
    if (!ri.drivable || !ri.L) continue;
    for (const side of [1, -1]) {
      let run = [];
      const flush = () => { if (run.length >= 3) { pushRun(run, false, 0); sideRuns++; } run = []; };
      walkLine(ri.pts, (x, z, ux, uz, s, t) => {
        const A = side > 0 ? ri.L : ri.R;
        const e = (A[s] + (A[s + 1] - A[s]) * t) * U, sw = (ri.SW[s] + (ri.SW[s + 1] - ri.SW[s]) * t) * U;
        if (sw < 1.0 * U) { flush(); return; }
        // left of travel = (-uz, ux) (ground.js strokeLine's d > 0 side)
        const nx = -uz * side, nz = ux * side;
        let got = null;
        for (const f of [0, 0.22, -0.22]) {
          const o = e + sw * (0.5 + f), px = x + nx * o, pz = z + nz * o;
          const m = matAt(px, pz);
          if (G && !WALKABLE.has(m)) continue;
          if (nearFootway(px, pz, 1.6 * U) || !okFoot(px, pz, 0.45 * U)) continue;
          got = [px, pz]; break;
        }
        if (got) run.push(got); else flush();
      });
      flush();
    }
  }
  // the mapped footways, paths and pedestrian streets (trimmed where they run onto a carriageway at their ends)
  let footRunCount = 0;
  for (const r of footRoads) {
    const kind = r.kind || '';
    const half = Math.max(0.6, (r.width || 2) / 2) * (/pedestrian|living/.test(kind) ? 1.6 : 1);
    const calm = /pedestrian|path|living|track|bridleway/.test(kind);
    const spread = Math.min(/pedestrian|living/.test(kind) ? 2.2 : 0.8, half * 0.5) * U;
    let run = [];
    const flush = () => {
      while (run.length && ROADLIKE.has(run[0][2])) run.shift();
      while (run.length && ROADLIKE.has(run[run.length - 1][2])) run.pop();
      if (run.length >= 3) { pushRun(run.map((p) => [p[0], p[1]]), calm, spread); footRunCount++; }
      run = [];
    };
    walkLine(r.points, (x, z, ux, uz) => {
      let got = null;
      for (const f of [0, 0.4, -0.4]) {
        const px = x - uz * f * U, pz = z + ux * f * U;
        if (!okFoot(px, pz, 0.38 * U)) continue;
        got = [px, pz, matAt(px, pz)]; break;
      }
      if (got) run.push(got); else flush();
    });
    flush();
  }
  // plazas: a ring inside the outline
  const plazaSpots = [];
  for (const pz of scene.plazas || []) {
    const o = pz.outline;
    if (!o || o.length < 3) continue;
    let cx = 0, cz = 0;
    for (const p of o) { cx += p[0]; cz += p[1]; }
    cx /= o.length; cz /= o.length;
    const ring = o.map((p) => [cx + (p[0] - cx) * 0.58, cz + (p[1] - cz) * 0.58]);
    let area = 0;
    for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; area += a[0] * b[1] - b[0] * a[1]; }
    area = Math.abs(area) / 2;
    if (area > 150) {
      let run = [];
      const pieces = [];
      const flush = () => { if (run.length >= 3) pieces.push(run); run = []; };
      walkLine([...ring, ring[0]], (x, z) => { if (okFoot(x, z, 0.45 * U)) run.push([x, z]); else flush(); });
      flush();
      // (a whole ring: closed -- its two ends are one point)
      for (const p of pieces) pushRun(p, true, 1.2 * U, pieces.length === 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1.5 * U);
    }
    if (area > 80) plazaSpots.push({ x: cx * U, z: cz * U, area });
  }

  // ---- ways from the runs: simplified, cut into pieces of at most 18 m
  const MAXLEN = 18 * U;
  const lines = []; // { a: [x, z], b: [x, z], run, calm, spread }
  for (const [ri, r] of runs.entries()) {
    let pts = simplify(r.pts, 0.22 * U);
    if (r.closed) { pts = pts.slice(); pts[pts.length - 1] = pts[0]; }
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      const n = Math.ceil(len / MAXLEN);
      for (let k = 0; k < n; k++) {
        const p = k === 0 ? a : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        const q = k === n - 1 ? b : [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
        lines.push({ a: p, b: q, run: ri, calm: r.calm, spread: r.spread });
      }
    }
    r.ends = r.closed ? [] : [pts[0], pts[pts.length - 1]];
    r.dirs = r.closed ? [] : [[pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]], [pts[pts.length - 1][0] - pts[pts.length - 2][0], pts[pts.length - 1][1] - pts[pts.length - 2][1]]];
  }

  // ---- joins: every loose end to a piece of another run close by (a T: that piece is split there), and across
  // the street to other runs' ends (corners and crosswalks), where the connector is clear walking
  const lineGrid = grid(4 * U);
  lines.forEach((l, i) => lineGrid.add(Math.min(l.a[0], l.b[0]), Math.min(l.a[1], l.b[1]), Math.max(l.a[0], l.b[0]), Math.max(l.a[1], l.b[1]), i));
  const ends = [];
  runs.forEach((r, ri) => r.ends.forEach((p, k) => ends.push({ p, run: ri, dir: r.dirs[k] })));
  const endGrid = grid(8 * U);
  ends.forEach((e, i) => endGrid.add(e.p[0], e.p[1], e.p[0], e.p[1], i));
  const clearPath = (a, b) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / (0.5 * U)));
    let py = groundY(a[0], a[1]);
    for (let k = 1; k < n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
      if (!inside(x, z, 1.5 * U) || inLake(x, z) || !inTown(x, z) || inBuilding(x, z)) return false;
      const y = groundY(x, z);
      if (Math.abs(y - py) > 0.45 * U || blocked(x, z, 0.3 * U, y) || floors.raised(x, z, y)) return false;
      py = y;
    }
    return true;
  };
  const splits = new Map(); // line index -> [t]
  const connectors = [];
  const joined = new Set();
  const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  let tees = 0, crossings = 0;
  for (const [ei, e] of ends.entries()) {
    // a T onto a piece of another run within 3 m
    let best = null;
    lineGrid.near(e.p[0], e.p[1], 3 * U, (li) => {
      const l = lines[li];
      if (l.run === e.run) return;
      const [d2, t] = segDist2(e.p[0], e.p[1], l.a[0], l.a[1], l.b[0], l.b[1]);
      if (d2 < 9 * U * U && (!best || d2 < best.d2)) best = { d2, t, li };
    });
    if (best) {
      const l = lines[best.li];
      const q = [l.a[0] + (l.b[0] - l.a[0]) * best.t, l.a[1] + (l.b[1] - l.a[1]) * best.t];
      if (clearPath(e.p, q)) {
        let qq = q;
        if (best.t < 0.02) qq = l.a; else if (best.t > 0.98) qq = l.b; else { if (!splits.has(best.li)) splits.set(best.li, []); splits.get(best.li).push(best.t); }
        if (Math.hypot(qq[0] - e.p[0], qq[1] - e.p[1]) > 0.05 * U) connectors.push([e.p, qq, l.calm]);
        else e.p.snap = qq;
        tees++;
        continue;
      }
    }
    // across: the nearest other runs' ends within 14 m, not back the way it came, at most 3
    const cands = [];
    endGrid.near(e.p[0], e.p[1], 14 * U, (oi) => {
      const o = ends[oi];
      if (oi === ei || o.run === e.run) return;
      const dx = o.p[0] - e.p[0], dz = o.p[1] - e.p[1], d = Math.hypot(dx, dz);
      if (d > 14 * U || d < 0.05 * U) return;
      const dl = Math.hypot(e.dir[0], e.dir[1]) || 1;
      if ((dx * e.dir[0] + dz * e.dir[1]) / (d * dl) < -0.25) return;
      cands.push({ oi, d });
    });
    cands.sort((a, b) => a.d - b.d);
    let made = 0;
    for (const c of cands) {
      if (made >= 3) break;
      const k = pairKey(ei, c.oi);
      if (joined.has(k)) { made++; continue; }
      if (!clearPath(e.p, ends[c.oi].p)) continue;
      joined.add(k);
      connectors.push([e.p, ends[c.oi].p, false]);
      crossings++;
      made++;
    }
  }

  // ---- the walking ways
  const ways = [];
  const yAt = (p) => Math.round(groundY(p[0], p[1]));
  const addWalk = (a, b, calm, spread) => {
    const A = a.snap || a, B = b.snap || b;
    if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 0.3 * U) return;
    ways.push({ x0: A[0], z0: A[1], x1: B[0], z1: B[1], y0: yAt(A), y1: yAt(B), flags: WAY.WALK_C | (calm ? WAY.CALM : 0), lane: 0, side: 0, spread });
  };
  lines.forEach((l, i) => {
    const ts = (splits.get(i) || []).sort((p, q) => p - q);
    let prev = l.a;
    for (const t of ts) {
      const q = [l.a[0] + (l.b[0] - l.a[0]) * t, l.a[1] + (l.b[1] - l.a[1]) * t];
      addWalk(prev, q, l.calm, l.spread);
      prev = q;
    }
    addWalk(prev, l.b, l.calm, l.spread);
  });
  for (const [a, b, calm] of connectors) addWalk(a, b, calm, 0.15 * U);
  let walkWays = ways.length;

  // ---- driving: the carriageways' centre lines, a lane each way where it is clear of walls and parked cars
  let driveWays = 0;
  if (cars && G && U >= 70) for (const ri of G.roads) {
    if (!ri.drivable || !ri.L || NO_CARS.test(ri.kind || '') || ri.r.bridge) continue;
    for (let s = 0; s + 1 < ri.pts.length; s++) {
      const ax = ri.pts[s][0] * U, az = ri.pts[s][1] * U, bx = ri.pts[s + 1][0] * U, bz = ri.pts[s + 1][1] * U;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      const half = Math.min(ri.L[s], ri.L[s + 1], ri.R[s], ri.R[s + 1]) * U;
      const lane = Math.max(1.3 * U, Math.min(2.6 * U, half * 0.45));
      if (half < 2.4 * U) continue;
      const n = Math.max(1, Math.ceil(len / (24 * U)));
      for (let k = 0; k < n; k++) {
        const p = [ax + (bx - ax) * (k / n), az + (bz - az) * (k / n)], q = [ax + (bx - ax) * ((k + 1) / n), az + (bz - az) * ((k + 1) / n)];
        // both lanes clear (a car is ~1.9 m wide): walls, parked cars, the border, water
        let ok = inside(p[0], p[1], 4 * U) && inside(q[0], q[1], 4 * U);
        const m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (2 * U)));
        for (let j = 0; j <= m && ok; j++) {
          const x = p[0] + ((q[0] - p[0]) * j) / m, z = p[1] + ((q[1] - p[1]) * j) / m, gy = groundY(x, z);
          for (const sd of [1, -1]) {
            const lx = x - uz * lane * sd, lz = z + ux * lane * sd;
            if (inLake(lx, lz) || blocked(lx, lz, 1.05 * U, gy)) { ok = false; break; }
          }
        }
        if (!ok) continue;
        ways.push({ x0: p[0], z0: p[1], x1: q[0], z1: q[1], y0: yAt(p), y1: yAt(q), flags: WAY.DRIVE, lane, side: 0, spread: 0 });
        driveWays++;
      }
    }
  }

  // ---- spots
  const spots = [];
  // (people's spots -- a sitter, a chat ring -- keep PEOPLE_GAP apart: nobody spawns into anybody)
  const PEOPLE_GAP = Math.max(2.5 * U, 180);
  const apart = (x, z) => !spots.some((s) => (s.kind === SPOT.BENCH || s.kind === SPOT.CHAT) && Math.hypot(s.x - x, s.z - z) < PEOPLE_GAP);
  for (const b of benches) {
    const x = b.x * U, z = b.z * U;
    if (!inside(x, z, 2 * U)) continue;
    // a bench in town, its sitter's feet on the ground in front of it (the seat itself is a floor)
    const fx = x + b.dir[0] * 0.6 * U, fz = z + b.dir[1] * 0.6 * U;
    if (!inTown(x, z) || inBuilding(x, z) || inBuilding(fx, fz) || floors.raised(fx, fz, groundY(fx, fz)) || !apart(x, z)) continue;
    spots.push({ x, z, y: yAt([x, z]), kind: SPOT.BENCH, yaw: Math.atan2(b.dir[0], b.dir[1]) });
  }
  const spaced = (x, z, kind, d) => !spots.some((s) => s.kind === kind && Math.hypot(s.x - x, s.z - z) < d) && (kind !== SPOT.CHAT || apart(x, z));
  // plazas: pigeons in the middle, people chatting
  for (const pz of plazaSpots) {
    for (const [dx, dz, kind] of [[0, 0, SPOT.FLOCK], [4, 3, SPOT.CHAT], [-5, -2, SPOT.CHAT]]) {
      if (kind === SPOT.CHAT && dx < 0 && pz.area < 900) continue;
      const x = pz.x + dx * U, z = pz.z + dz * U;
      if (okFoot(x, z, 1.4 * U) && spaced(x, z, kind, 12 * U)) spots.push({ x, z, y: yAt([x, z]), kind, yaw: 0 });
    }
  }
  // along calm paths: pigeons on the lawn beside them, now and then someone chatting; along wide sidewalks: chats
  let along = 0;
  for (const l of lines) {
    const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
    along += len;
    if (along < (l.calm ? 30 : 55) * U) continue;
    along = 0;
    const mx = (l.a[0] + l.b[0]) / 2, mz = (l.a[1] + l.b[1]) / 2, ux = (l.b[0] - l.a[0]) / (len || 1), uz = (l.b[1] - l.a[1]) / (len || 1);
    if (l.calm) {
      for (const sd of [1, -1]) {
        const x = mx - uz * 3.5 * U * sd, z = mz + ux * 3.5 * U * sd;
        if ((!G || GREEN.has(matAt(x, z)) || WALKABLE.has(matAt(x, z))) && okFoot(x, z, 1.2 * U) && spaced(x, z, SPOT.FLOCK, 25 * U)) { spots.push({ x, z, y: yAt([x, z]), kind: SPOT.FLOCK, yaw: 0 }); break; }
      }
    }
    if ((l.calm || l.spread >= 0) && okFoot(mx, mz, 1.3 * U) && spaced(mx, mz, SPOT.CHAT, (l.calm ? 25 : 45) * U)) spots.push({ x: mx, z: mz, y: yAt([mx, mz]), kind: SPOT.CHAT, yaw: 0 });
  }
  // water: gulls over the larger open water (points well inside it, spread out)
  if (P.lakes && P.lakes.length) {
    const stepW = 30 * U;
    for (let z = -hz + stepW / 2; z < hz; z += stepW) for (let x = -hx + stepW / 2; x < hx; x += stepW) {
      const L = P.lakes.find((q) => q.mask(x, z));
      if (!L) continue;
      // (open water: the points round it are water too)
      if (![[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => L.mask(x + dx * 12 * U, z + dz * 12 * U))) continue;
      if (spaced(x, z, SPOT.WATER, 110 * U)) spots.push({ x, z, y: Math.round(L.level), kind: SPOT.WATER, yaw: 0 });
    }
  }

  // ---- the last word: every walking way sampled each metre as checkLife does (a run's middle can cross a corner of a
  // platform its ends and the half-metre steps missed); one that fails keeps only its driving, or goes
  {
    const WALK = WAY.WALK_C | WAY.WALK_L | WAY.WALK_R;
    let dropped = 0;
    for (let i = ways.length - 1; i >= 0; i--) {
      const w = ways[i];
      if (!(w.flags & WALK)) continue;
      const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0), n = Math.max(1, Math.min(60, Math.ceil(len / U)));
      let ok = true;
      for (let k = 0; k <= n && ok; k++) {
        const x = w.x0 + ((w.x1 - w.x0) * k) / n, z = w.z0 + ((w.z1 - w.z0) * k) / n;
        ok = inTown(x, z) && !inBuilding(x, z) && !floors.raised(x, z, groundY(x, z));
      }
      if (ok) continue;
      dropped++;
      if (w.flags & WAY.DRIVE) w.flags &= ~WALK;
      else ways.splice(i, 1);
    }
    walkWays -= dropped;
    if (dropped) log(`life: ${dropped} walking ways dropped by the last check`);
  }
  // ---- (a level's block has room for so many)
  if (ways.length > maxWays) {
    log(`warning: life: ${ways.length} ways, ${maxWays} kept`);
    ways.length = maxWays;
  }
  const stat = { ways: ways.length, walkWays, driveWays, sideRuns, footRuns: footRunCount, runs: runs.length, tees, crossings, spots: spots.length,
    benches: spots.filter((s) => s.kind === SPOT.BENCH).length, flocks: spots.filter((s) => s.kind === SPOT.FLOCK).length, chats: spots.filter((s) => s.kind === SPOT.CHAT).length,
    water: spots.filter((s) => s.kind === SPOT.WATER).length, walls: wallCount, town: town.stats(), ms: Date.now() - t0 };
  log(`life: built-up ${stat.town.townCells} of ${stat.town.cells} ${TOWN.cell} m cells looked at (${stat.town.buildings} buildings)`);
  log(`life: ${stat.walkWays} walking ways (${sideRuns} sidewalk runs, ${footRunCount} footways, ${tees} joins, ${crossings} crossings), ${driveWays} driving ways, ${stat.benches} benches, ${stat.chats} chat places, ${stat.flocks} pigeon places, ${stat.water} water spots (${stat.ms} ms)`);
  // the people's looks: the region's skin and hair mixes and the climate's clothes (life_model.py FOLKS)
  let folk = 0, warmth = 0, garb = 0;
  try {
    const R = regionOf(scene), C = R.climate || {};
    ({ folk, garb } = looksOf(R));
    warmth = C.temp > 20 ? 1 : C.temp < 7 ? 2 : 0;
  } catch (e) { /* (no region: the mixed defaults) */ }
  stat.folk = folk;
  stat.warmth = warmth;
  stat.garb = garb;
  log(`life: people mix ${folk}, climate ${warmth}, dress ${garb}`);
  return { ways, spots, stats: stat, cars: cars && driveWays > 0, folk, warmth, garb };
}

// ---- the check: every townsfolk way and spot in a built-up place, on the ground (the floor the base finds from
// just above is the ground: no roof, terrace or landmark top), out of buildings; people's spots apart.
// -> { problems: [strings], walkWays, samples, peopleSpots }. tests/n64/life_test.mjs, and level.js logs them.
export function checkLife(L, { scene, U, groundY, collision = [], inBuilding = () => false, max = 20 }) {
  const town = townMask(scene), floors = floorIndex(collision, U);
  const problems = [];
  const bad = (what) => { if (problems.length < max) problems.push(what); else problems.more = (problems.more || 0) + 1; };
  const at = (x, z) => `(${Math.round(x)}, ${Math.round(z)})`;
  const ground = (x, z, what) => {
    const gy = groundY(x, z);
    if (!town(x / U, z / U)) return bad(`${what} at ${at(x, z)}: not in a built-up place`), false;
    if (inBuilding(x, z)) return bad(`${what} at ${at(x, z)}: inside a building or landmark`), false;
    if (floors.raised(x, z, gy)) return bad(`${what} at ${at(x, z)}: a raised floor (roof, terrace, landmark) over the ground ${Math.round(gy)}`), false;
    return true;
  };
  let walkWays = 0, samples = 0;
  for (const w of L.ways) {
    if (!(w.flags & (WAY.WALK_C | WAY.WALK_L | WAY.WALK_R))) continue;
    walkWays++;
    for (const [x, z, y] of [[w.x0, w.z0, w.y0], [w.x1, w.z1, w.y1]]) if (Math.abs(y - groundY(x, z)) > 2) bad(`walk way end ${at(x, z)}: y ${y} is not the ground ${Math.round(groundY(x, z))}`);
    const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0), n = Math.max(1, Math.min(60, Math.ceil(len / U)));
    for (let k = 0; k <= n; k++) {
      samples++;
      if (!ground(w.x0 + ((w.x1 - w.x0) * k) / n, w.z0 + ((w.z1 - w.z0) * k) / n, 'walk way')) break;
    }
  }
  const people = L.spots.filter((s) => s.kind === SPOT.BENCH || s.kind === SPOT.CHAT);
  for (const s of L.spots) if (s.kind !== SPOT.WATER) {
    if (s.kind === SPOT.BENCH) { if (!town(s.x / U, s.z / U)) bad(`bench spot ${at(s.x, s.z)}: not in a built-up place`); }
    else ground(s.x, s.z, s.kind === SPOT.CHAT ? 'chat spot' : 'pigeon spot');
  }
  const gap = Math.max(2.5 * U, 180) - 1;
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const d = Math.hypot(people[i].x - people[j].x, people[i].z - people[j].z);
    if (d < gap) bad(`people's spots ${at(people[i].x, people[i].z)} and ${at(people[j].x, people[j].z)} only ${Math.round(d)} apart`);
  }
  return { problems, walkWays, samples, peopleSpots: people.length, town: town.stats() };
}

// ---- the blob part (blob.js): E64Life in the RAM part, the blocks in the ROM ------------------------------------
export const LIFE_VERSION = 1;
export const LIFE_HEAD = 16, WAY_BYTES = 16, SPOT_BYTES = 8;
const q8 = (v) => Math.max(0, Math.min(255, Math.round(v / 8)));
const s16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));
const yaw8 = (a) => ((Math.round((a / (2 * Math.PI)) * 256) % 256) + 256) % 256;

// one block: E64LifeBlockHead, E64Way[], E64Spot[], padded to 16. ox / oz: the block's origin (a world region's centre)
export function encodeLifeBlock(ways, spots, ox = 0, oz = 0) {
  const n = LIFE_HEAD + ways.length * WAY_BYTES + spots.length * SPOT_BYTES;
  const size = (n + 15) & ~15;
  const b = new Uint8Array(size), dv = new DataView(b.buffer);
  dv.setUint16(0, ways.length); dv.setUint16(2, spots.length);
  let at = LIFE_HEAD;
  for (const w of ways) {
    dv.setInt16(at, s16(w.x0 - ox)); dv.setInt16(at + 2, s16(w.z0 - oz)); dv.setInt16(at + 4, s16(w.x1 - ox)); dv.setInt16(at + 6, s16(w.z1 - oz));
    dv.setInt16(at + 8, s16(w.y0)); dv.setInt16(at + 10, s16(w.y1));
    b[at + 12] = w.flags & 0xFF; b[at + 13] = q8(w.lane); b[at + 14] = q8(w.side); b[at + 15] = q8(w.spread);
    at += WAY_BYTES;
  }
  for (const s of spots) {
    dv.setInt16(at, s16(s.x - ox)); dv.setInt16(at + 2, s16(s.y)); dv.setInt16(at + 4, s16(s.z - oz));
    b[at + 6] = s.kind; b[at + 7] = yaw8(s.yaw || 0);
    at += SPOT_BYTES;
  }
  return b;
}

// the E64Life struct (0x18 bytes) + the block table, into the RAM segment `s` (seg.js); returns the place(at) that
// lays the blocks out from ROM offset `at` (16-aligned) and fills the table, giving back the bytes to put there
export function emitLifeRam(s, life, blocks, { nx = 1, nz = 1, people = 0, cars = 0 } = {}) {
  s.align(8).label('life');
  const lifeAt = s.n;
  const maxBytes = Math.max(16, ...blocks.map((b) => (b ? b.length : 0)));
  s.u16(LIFE_VERSION).u8(nx).u8(nz).u32(maxBytes);
  s.ref('lifeblocks');
  s.u8(people).u8(cars).u8(0).u8(life.cars ? 0 : 1).u8(life.folk || 0).u8(life.warmth || 0).u8(life.garb || 0).u8(0).u32(0);
  s.align(8).label('lifeblocks');
  const tableAt = s.n;
  for (let k = 0; k < nx * nz; k++) s.u32(0).u32(0);
  return {
    lifeAt, maxBytes,
    place(at) {
      const parts = [];
      let off = at;
      blocks.forEach((b, k) => {
        if (!b || !b.length) return;
        s.put32(tableAt + 8 * k, off); s.put32(tableAt + 8 * k + 4, b.length);
        parts.push([off - at, b]);
        off += b.length;
      });
      const out = new Uint8Array(off - at);
      for (const [o, b] of parts) out.set(b, o);
      return out;
    },
  };
}
