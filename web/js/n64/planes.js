// Where the planes stand (the base's e64_plane.c; docs/knowledge/engineering/plane.md). Each spot is a parked plane
// with a clear take-off run ahead of its nose. Candidates, best first:
//   1 runways (aeroway=runway: its end, facing along it), 2 taxiways / aprons,
//   3 parks, grass, fields and squares (the longest clear straight line across them),
//   4 the widest straight drivable road, 6 open water (a river, a lake, a bay: it takes off from the water),
//   5 the spawn's surroundings (when nothing else: only with a safe climb-out -- else no parked plane, L calls one).
// "Clear": no building, water, tree or steep ground within the wings' reach of the line, inside the border (on water:
// no land). And the climb out: past the run the plane climbs ~1 in 7; a direction whose climb would meet a building
// (its top, a raster of the roofs) soon after the run scores lower, so the chosen spots fly out over low ground.
// Everything in level units; the result is model.planes ([{ x, y, z, yaw, run, kind }], blob.js emits header 0x98).
import { pointInPolygon } from './geom.js';

const OPEN_KINDS = new Set(['park', 'grass', 'meadow', 'grassland', 'farmland', 'pitch', 'golf_course', 'recreation_ground', 'village_green', 'sand', 'beach', 'heath', 'scrub', 'bare_rock', 'campus']);
const DIRS = 24;

/**
 * @param o.scene      the scene (metres; aeroways, landcover, plazas, roads, trees)
 * @param o.U          level units a metre
 * @param o.W, o.H     the level's size (units)
 * @param o.groundY    (x, z) -> ground height (units)
 * @param o.blds       buildings ({ x0, z0, x1, z1, outer, holes })
 * @param o.lakes      [{ mask(x, z) }]
 * @param o.trees      [{ x, z, radius? }] (units)
 * @param o.spawn      { x, z } (units)
 * @param o.solids     optional [{ x, z, r, top }]: round solids outside the collision list (the car objects)
 * @param o.keepClear  optional (x, z) -> false where no plane may park (the spawn's first view)
 * @param o.mpu        metres a unit (the speeds' scale: the run needed)
 * @param o.solid      (x, z) -> TRUE where something else stands (landmarks)
 * @param o.landmarks  [{ x, z, radius, top }] (units): their tops count for the climb out and the ceiling
 * @param o.obstacles  [[[x, y, z] x 3]] (units): the level's other collision (props, rocks, railings ...): blocked cells
 * @param o.waterBoxes [{ x0, z0, x1, z1, y }] (units): the game's water (blocked on land where it stands over the ground)
 */
export function placePlanes(o) {
  const { scene, U, W, H, groundY, blds, lakes, trees, spawn, log = () => {} } = o;
  const hx = W / 2 - 300, hz = H / 2 - 300;
  const cell = Math.max(100, Math.ceil(Math.max(W, H) / 1400));
  const nx = Math.ceil(W / cell), nz = Math.ceil(H / cell);
  const cx = (i) => -W / 2 + (i + 0.5) * cell, cz = (j) => -H / 2 + (j + 0.5) * cell;
  const ci = (x) => Math.floor((x + W / 2) / cell), cj = (z) => Math.floor((z + H / 2) / cell);
  // the run a take-off needs (the base scales its speeds by k = 0.01 / mpu, the distance with them)
  const k = Math.max(0.35, Math.min(1, 0.01 / (o.mpu || 0.01)));
  const RUN_MIN = 2600 * k, RUN_GOOD = 6500 * k, WING = 420;

  // ---- obstacles on a grid, then each cell's distance to the nearest one (the wings need room)
  const block = new Uint8Array(nx * nz);
  const hgt = new Float32Array(nx * nz);
  const top = new Float32Array(nx * nz);     // the highest thing standing there (ground, roofs): the climb-out's check
  const wet = new Float32Array(nx * nz).fill(NaN); // the water's level where there is water
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = cx(i), z = cz(j), n = j * nx + i;
    hgt[n] = top[n] = groundY(x, z);
    let lv = -Infinity;
    for (const L of lakes) if (L.mask(x, z) && !L.channel) lv = Math.max(lv, L.level ?? -Infinity);
    if (lv > -Infinity && lakes.length) { wet[n] = lv; top[n] = Math.max(top[n], lv); }
    if (Math.abs(x) > hx || Math.abs(z) > hz) block[n] = 1;
    else if (lakes.some((L) => L.mask(x, z))) block[n] = 1;
    else if (o.solid && o.solid(x, z)) { block[n] = 1; top[n] = Math.max(top[n], hgt[n] + 30 * U); }
  }
  // (a landmark's top over its whole radius -- only without the level's collision, which has its real shape: a
  // bridge's disc covered a whole river and every spot near it, bug A-013)
  for (const L of o.obstacles ? [] : o.landmarks || []) {
    if (!Number.isFinite(L.top)) continue;
    const r = Math.max(cell, L.radius || 0);
    for (let j = Math.max(0, cj(L.z - r)); j <= Math.min(nz - 1, cj(L.z + r)); j++) {
      for (let i = Math.max(0, ci(L.x - r)); i <= Math.min(nx - 1, ci(L.x + r)); i++) {
        if (Math.hypot(cx(i) - L.x, cz(j) - L.z) <= r) top[j * nx + i] = Math.max(top[j * nx + i], L.top);
      }
    }
  }
  // round solids the collision list does not hold: the drivable car objects (a road spot under one: the jet
  // stood in a car, bug A-013 suite)
  for (const S of o.solids || []) {
    for (let j = Math.max(0, cj(S.z - S.r)); j <= Math.min(nz - 1, cj(S.z + S.r)); j++) {
      for (let i = Math.max(0, ci(S.x - S.r)); i <= Math.min(nx - 1, ci(S.x + S.r)); i++) {
        if (Math.hypot(cx(i) - S.x, cz(j) - S.z) <= S.r + cell * 0.71) { block[j * nx + i] = 1; top[j * nx + i] = Math.max(top[j * nx + i], S.top); }
      }
    }
  }
  for (const b of blds) {
    for (let j = Math.max(0, cj(b.z0)); j <= Math.min(nz - 1, cj(b.z1)); j++) {
      for (let i = Math.max(0, ci(b.x0)); i <= Math.min(nx - 1, ci(b.x1)); i++) {
        const x = Math.min(b.x1, Math.max(b.x0, cx(i))), z = Math.min(b.z1, Math.max(b.z0, cz(j)));
        if (pointInPolygon(cx(i), cz(j), b.outer, b.holes) || pointInPolygon(x, z, b.outer, b.holes)) {
          block[j * nx + i] = 1;
          wet[j * nx + i] = NaN;
          if (Number.isFinite(b.top)) top[j * nx + i] = Math.max(top[j * nx + i], b.top);
        }
      }
    }
  }
  // the rest of the level's collision (props, hedges, rocks, car models, railings, trunks, bridge decks): a cell is
  // blocked where a triangle stands over its ground (bug A-013: the take-off runs hit park furniture and railings)
  // the game's water boxes (they can reach past a lake's outline): a land spot must not stand in one (the jet sank
  // into a canal's box at a road's end, stuck under its surface: bug A-013)
  for (const w of o.waterBoxes || []) {
    for (let j = Math.max(0, cj(w.z0)); j <= Math.min(nz - 1, cj(w.z1)); j++) {
      for (let i = Math.max(0, ci(w.x0)); i <= Math.min(nx - 1, ci(w.x1)); i++) {
        const n = j * nx + i;
        if (w.y > hgt[n] + 5 && Number.isNaN(wet[n])) { block[n] = 1; top[n] = Math.max(top[n], w.y); }
      }
    }
  }
  const flr = Float32Array.from(hgt);       // the floor the wheels roll on (the ground, a road's or a plaza's surface)
  for (const tri of o.obstacles || []) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = -Infinity;
    for (const [x, y, z] of tri) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); y1 = Math.max(y1, y); }
    // (a wall-like triangle -- a railing, a prop's side -- stands over every cell it crosses at its top; a floor-like
    // one -- a deck, a road's surface on a slope -- only where its own height there is over the ground)
    const [A, B, C] = tri, ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const ny = uz * vx - ux * vz, nl = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1, flat = Math.abs(ny) / nl > 0.3;
    for (let j = Math.max(0, cj(z0)); j <= Math.min(nz - 1, cj(z1)); j++) {
      for (let i = Math.max(0, ci(x0)); i <= Math.min(nx - 1, ci(x1)); i++) {
        const n = j * nx + i;
        let y = y1;
        // (a wall only in the cells its footprint crosses: a long diagonal wall's box covered whole blocks)
        if (!flat && segDist(cx(i), cz(j), A, B, C) > cell * 0.71) continue;
        if (flat) {
          // (the triangle's plane at the cell's centre, when the centre is inside it)
          const px = cx(i) - A[0], pz = cz(j) - A[2], d = ux * vz - uz * vx;
          const a = (px * vz - pz * vx) / d, b = (ux * pz - uz * px) / d;
          if (!(a >= 0 && b >= 0 && a + b <= 1)) continue;
          y = A[1] + a * uy + b * vy;
        }
        // (a wall reaching 60 over the ground is in the way -- a planter's rim stops the wheels (a floor 70 - 120 up),
        // a taller one hits the wing probes 150 up; a bench passes under; a floor only as a step the wheels would not
        // take: a road's surface lies a little off the coarse ground)
        if (y > hgt[n] + (flat ? 150 : 60)) { block[n] = 1; top[n] = Math.max(top[n], y); }
        else if (flat) flr[n] = Math.max(flr[n], y);
      }
    }
  }
  for (const t of trees || []) {
    const r = Math.max(cell * 0.5, (t.radius || 150) + 60);
    for (let j = Math.max(0, cj(t.z - r)); j <= Math.min(nz - 1, cj(t.z + r)); j++) {
      for (let i = Math.max(0, ci(t.x - r)); i <= Math.min(nx - 1, ci(t.x + r)); i++) block[j * nx + i] = 1;
    }
  }
  // steep ground (a step or a slope the wheels would not take: > 1 in 6 between neighbours)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const h = hgt[j * nx + i];
    if ((i + 1 < nx && Math.abs(hgt[j * nx + i + 1] - h) > cell / 6) || (j + 1 < nz && Math.abs(hgt[(j + 1) * nx + i] - h) > cell / 6)) block[j * nx + i] = 1;
  }
  // a step in the floor (a raised kerb island, a plaza's edge: the wheels stop at 70): > 50 between neighbours
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i, f = flr[n], lim = Math.max(cell / 6, 50);
    if (i + 1 < nx && Math.abs(flr[n + 1] - f) > lim) block[n] = block[n + 1] = 1;
    if (j + 1 < nz && Math.abs(flr[n + nx] - f) > lim) block[n] = block[n + nx] = 1;
  }
  // two-pass chamfer distance (units) to the nearest blocked cell (on land; on water: to the nearest non-water cell)
  const D1 = cell, D2 = cell * 1.4142;
  const chamfer = (blocked) => {
  const dist = new Float32Array(nx * nz);
  for (let n = 0; n < nx * nz; n++) dist[n] = blocked(n) ? 0 : 1e9;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let d = dist[j * nx + i];
    if (i > 0) d = Math.min(d, dist[j * nx + i - 1] + D1);
    if (j > 0) d = Math.min(d, dist[(j - 1) * nx + i] + D1);
    if (i > 0 && j > 0) d = Math.min(d, dist[(j - 1) * nx + i - 1] + D2);
    if (i + 1 < nx && j > 0) d = Math.min(d, dist[(j - 1) * nx + i + 1] + D2);
    dist[j * nx + i] = d;
  }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    let d = dist[j * nx + i];
    if (i + 1 < nx) d = Math.min(d, dist[j * nx + i + 1] + D1);
    if (j + 1 < nz) d = Math.min(d, dist[(j + 1) * nx + i] + D1);
    if (i + 1 < nx && j + 1 < nz) d = Math.min(d, dist[(j + 1) * nx + i + 1] + D2);
    if (i > 0 && j + 1 < nz) d = Math.min(d, dist[(j + 1) * nx + i - 1] + D2);
    dist[j * nx + i] = d;
  }
  return dist;
  };
  const dist = chamfer((n) => block[n]);
  const anyWet = wet.some((v) => !Number.isNaN(v));
  const distW = anyWet ? chamfer((n) => Number.isNaN(wet[n]) || (block[n] && Number.isNaN(wet[n]))) : null;
  const cellOf = (x, z) => { const i = ci(x), j = cj(z); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };
  const clearAt = (x, z) => { const n = cellOf(x, z); return n < 0 ? 0 : dist[n]; };
  const clearW = (x, z) => { const n = cellOf(x, z); return n < 0 || !distW ? 0 : (Math.abs(x) > hx || Math.abs(z) > hz ? 0 : distW[n]); };
  // the clear run from (x, z) along the angle (radians, the level's x / z): until the wings would touch something
  // or the ground rises / falls too steeply over the run
  const runFrom = (x, z, a, max = 16000) => {
    const dx = Math.sin(a), dz = Math.cos(a), y0 = groundY(x, z);
    let r = 0;
    for (; r < max; r += cell * 0.5) {
      const px = x + dx * r, pz = z + dz * r;
      if (clearAt(px, pz) < WING) break;
      if (Math.abs(groundY(px, pz) - y0) > 120 + r * 0.06) break;
    }
    return r;
  };
  // on water: the clear run is over water (no land, no bridge pier, no building within the wings' reach)
  const runFromW = (x, z, a, max = 16000) => {
    const dx = Math.sin(a), dz = Math.cos(a);
    let r = 0;
    for (; r < max; r += cell * 0.5) if (clearW(x + dx * r, z + dz * r) < WING + 100) break;
    return r;
  };
  // the climb out (bug A-013; calibrated from measured take-offs, tests/n64/emu/plane_spot_takeoff.py and plane.md):
  // with the throttle open the assisted jet lifts off after ~LIFT (measured on land 1678 units at k 0.75, 1829 - 2237
  // at k 0.89 - 1; on the water 1959 at 0.75, 2790 at 1: its drag) and climbs out hands off at 10 - 20 degrees up
  // over the tallest roof (the base's climb-out); the check takes 1 in 6. The corridor (CLIMB_WING either side, the jet's look-ahead) ends where something stands
  // above that path + a margin, at the border's soft wall (the base turns the jet back inside 2500 units from the
  // edge) or at CLIMB_LOOK. There the jet turns: on one side the whole turn (its arc up to a U-turn and on back,
  // the circle of a measured turn: radius ~18 x speed, Paris 1550 at k 0.9; e64_plane.c pick_side takes the same arc)
  // must stand lower than the jet will be, or the turn goes into a slope (Hallstatt's lakeside spot towards the
  // mountain) or a tower beside the corridor (Paris, a U-turn off the border).
  const CLIMB_LOOK = 14000 * k + 6000, LIFT_LAND = 2500 * k, LIFT_WATER = 3000 * k, CLIMB_SLOPE = 6, CLIMB_WING = 360, MARGIN = 3 * U + 60;
  const SOFT = 2500, bx = W / 2 - 2 - SOFT, bz = H / 2 - 2 - SOFT, TURN_RS = [1400 * k, 2000 * k];
  const TURN_A = [30, 60, 90, 120, 150, 180].map((d) => (d * Math.PI) / 180), TURN_BACK = [1000 * k, 2500 * k];
  let LIFT = LIFT_LAND;
  // (the climb-out ends 600 over the tallest top: e64_plane.c sClimbOut)
  const TOP_MAX = [...blds, ...(o.landmarks || [])].reduce((m, b) => (Number.isFinite(b.top) ? Math.max(m, b.top) : m), -Infinity);
  const TOP_CAP0 = (Number.isFinite(TOP_MAX) ? TOP_MAX : groundY(spawn.x, spawn.z)) + 600;
  let TOP_CAP = TOP_CAP0;
  const pathY = (y0, r) => y0 + Math.max(0, r - LIFT) / CLIMB_SLOPE;
  const topAt = (x, z) => { const n = cellOf(x, z); return n < 0 ? Infinity : top[n]; };
  const climbFrom = (x, z, a, y0, water = false) => {
    LIFT = water ? LIFT_WATER : LIFT_LAND;
    TOP_CAP = Math.max(TOP_CAP0, y0 + 450);
    const dx = Math.sin(a), dz = Math.cos(a), lx = dz, lz = -dx;
    let r = 0, end = CLIMB_LOOK;
    for (; r < CLIMB_LOOK; r += cell) {
      const px = x + dx * r, pz = z + dz * r;
      if (Math.abs(px) > bx || Math.abs(pz) > bz) { end = r; break; }
      const t = Math.max(topAt(px, pz), r > LIFT ? Math.max(topAt(px + lx * CLIMB_WING, pz + lz * CLIMB_WING), topAt(px - lx * CLIMB_WING, pz - lz * CLIMB_WING)) : -Infinity);
      if (t > pathY(y0, r) + MARGIN) { end = r; break; }
    }
    // the turn at the end (a little before it: the look-ahead turns early): the jet is on the path (at most over the
    // tallest roof: the climb-out's end), and climbs on in the turn
    const e = Math.max(0, end - 1000 * k), ex = x + dx * e, ez = z + dz * e;
    const yJet = Math.min(pathY(y0, e), TOP_CAP);
    let turn = false;
    for (const side of [1, -1]) {
      let ok = true;
      for (const R of TURN_RS) {
        // (points on the arc: R sin(t) ahead, R (1 - cos(t)) to the side; after the U-turn on straight back)
        const pts = TURN_A.map((t) => [R * Math.sin(t), R * (1 - Math.cos(t)), R * t]).concat(TURN_BACK.map((b) => [-b, 2 * R, R * Math.PI + b]));
        for (const [f, l, d] of pts) {
          const qx = ex + dx * f + lx * l * side, qz = ez + dz * f + lz * l * side;
          // (beyond the border: the soft wall turns it on, nothing to hit there)
          if (cellOf(qx, qz) >= 0 && topAt(qx, qz) > Math.min(yJet + d / CLIMB_SLOPE, TOP_CAP) - 100) ok = false;
        }
      }
      if (ok) turn = true;
    }
    return { r: end, turn, ok: end >= LIFT + 2500 * k && turn };
  };
  // the plane's own footprint: clear where it stands (wings and tail)
  const standsAt = (x, z) => clearAt(x, z) >= WING;

  // a landmark's setting and the vistas between landmarks are no car park: no plane stands within its radius +
  // min(500 m, max(200 m, 3 x its height)) of a landmark, nor within 250 m of the line between two landmarks less than 3 km apart
  // (the National Mall between the Monument and the Capitol, the Champ de Mars; a jet stood on the Capitol's west plaza;
  // at 150 m a seaplane still floated on Constitution Gardens' pond, 158 m off the Lincoln-Monument line)
  const LMS = (o.landmarks || []).filter((L) => Number.isFinite(L.x) && Number.isFinite(L.z)).map((L) => {
    const h = Number.isFinite(L.top) ? Math.max(0, L.top - groundY(L.x, L.z)) : 0;
    return { x: L.x, z: L.z, keep: (L.radius || 0) + Math.min(500 * U, Math.max(200 * U, 3 * h)) };
  });
  const vistas = [];
  for (let a = 0; a < LMS.length; a++) for (let b = a + 1; b < LMS.length; b++) {
    if (Math.hypot(LMS[a].x - LMS[b].x, LMS[a].z - LMS[b].z) < 3000 * U) vistas.push([LMS[a], LMS[b]]);
  }
  const inSetting = (x, z) => LMS.some((L) => Math.hypot(x - L.x, z - L.z) < L.keep) || vistas.some(([A, B]) => {
    const ex = B.x - A.x, ez = B.z - A.z, t = Math.max(0, Math.min(1, ((x - A.x) * ex + (z - A.z) * ez) / (ex * ex + ez * ez)));
    return Math.hypot(x - A.x - ex * t, z - A.z - ez * t) < 250 * U;
  });
  let settingSkipped = 0;

  const cands = [];
  let rejected = 0, noTurn = 0;
  // the best direction from (x, z): a long enough run, then the longest climb out (and the longer run)
  const best = (x, z, kind, dirs = null) => {
    const water = kind === 6;
    if (LMS.length && inSetting(x, z)) { settingSkipped++; return; }
    if (water ? clearW(x, z) < WING + 100 : !standsAt(x, z)) return;
    const y0 = water ? wet[cellOf(x, z)] : groundY(x, z);
    let pick = null;
    for (const a of dirs || Array.from({ length: DIRS }, (_, d) => (d / DIRS) * Math.PI * 2)) {
      const r = water ? runFromW(x, z, a) : runFrom(x, z, a);
      if (r < RUN_MIN) continue;
      const cl = climbFrom(x, z, a, y0, water);
      if (!cl.ok) { rejected++; if (!cl.turn) noTurn++; continue; }   // (no safe climb-out: bug A-013)
      const climb = cl.r;
      const v = Math.min(r, RUN_GOOD * 2) / RUN_GOOD + 1.6 * climb / CLIMB_LOOK;
      if (!pick || v > pick.v) pick = { x, z, a, run: r, climb, v, y: water ? y0 : undefined };
    }
    if (pick) cands.push({ ...pick, kind });
  };

  // ---- 1, 2: airfields
  for (const w of scene.aeroways || []) {
    const kind = w.kind === 'runway' ? 1 : 2;
    if (w.points) {
      const p = w.points.map(([x, z]) => [x * U, z * U]);
      for (const [s, e] of [[p[0], p[1]], [p[p.length - 1], p[p.length - 2]]]) {
        const a = Math.atan2(e[0] - s[0], e[1] - s[1]);
        // a little in from the end, facing along it
        best(s[0] + Math.sin(a) * 600, s[1] + Math.cos(a) * 600, kind, [a]);
      }
    } else if (w.outline) {
      sampleIn(w.outline.map(([x, z]) => [x * U, z * U]), cell * 4, (x, z) => best(x, z, kind));
    }
  }
  // ---- 3: open ground (parks, grass, fields, squares)
  const open = [...(scene.landcover || []).filter((l) => OPEN_KINDS.has(l.kind) || OPEN_KINDS.has(l.cls)), ...(scene.plazas || [])];
  for (const a of open) {
    const poly = a.outline.map(([x, z]) => [x * U, z * U]);
    sampleIn(poly, cell * 3, (x, z) => best(x, z, 3), (a.holes || []).map((h) => h.map(([x, z]) => [x * U, z * U])));
  }
  // ---- 6: open water (rivers, lakes, bays): on a coarse grid over the water cells
  if (distW) {
    const step = Math.max(3, Math.round(Math.sqrt((nx * nz) / 900)));
    for (let j = 0; j < nz; j += step) for (let i = 0; i < nx; i += step) {
      const n = j * nx + i;
      if (!Number.isNaN(wet[n]) && distW[n] >= WING + 300) best(cx(i), cz(j), 6, Array.from({ length: 12 }, (_, d) => (d / 12) * Math.PI * 2));
    }
  }
  // ---- 4: roads (drivable, the wider the better): their straight stretches, from each end
  for (const r of scene.roads || []) {
    if (!r.drivable || r.bridge || (r.layer || 0) !== 0 || (r.width || 0) < 6) continue;
    const p = r.points.map(([x, z]) => [x * U, z * U]);
    for (let s = 0; s + 1 < p.length; s++) {
      const a = Math.atan2(p[s + 1][0] - p[s][0], p[s + 1][1] - p[s][1]);
      best(p[s][0], p[s][1], 4, [a]);
      best(p[s + 1][0], p[s + 1][1], 4, [a + Math.PI]);
    }
  }
  // ---- pick: the best of each kind first (runways > taxiways > open ground > roads), then the next longest runs,
  // apart from each other and from the spawn (Mario does not start under a wing)
  // (kinds by worth: runway, taxiway / apron, open ground and water alike, road)
  const RANK = { 1: 4, 2: 3, 3: 2, 6: 1.7, 4: 1 };
  const score = (c) => c.v + RANK[c.kind] * 0.8 + Math.min(1.5, (c.kind === 6 ? clearW(c.x, c.z) : clearAt(c.x, c.z)) / 2000);
  cands.sort((a, b) => score(b) - score(a));
  const out = [];
  // (keepClear: the spawn's first view, spawnview.js -- no parked plane between Mario and the camera)
  const clearOfView = (x, z) => !o.keepClear || o.keepClear(x, z);
  const farFrom = (c) => out.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 4000) && Math.hypot(spawn.x - c.x, spawn.z - c.z) > 900 && clearOfView(c.x, c.z);
  for (const kind of [1, 2, 3, 6, 4]) {
    const c = cands.find((q) => q.kind === kind && farFrom(q));
    if (c && out.length < 4) out.push(c);
  }
  for (const c of cands) if (out.length < 5 && farFrom(c)) out.push(c);
  // ---- 5: none found: the clearest place near the spawn (the longest run within a few thousand units)
  if (!out.length) {
    let top = null;
    for (let r = 900; r <= 6000 && !top?.ok; r += 700) {
      for (let s = 0; s < 16; s++) {
        const x = spawn.x + Math.sin((s / 16) * Math.PI * 2) * r, z = spawn.z + Math.cos((s / 16) * Math.PI * 2) * r;
        if (Math.abs(x) > hx || Math.abs(z) > hz) continue;
        if (clearAt(x, z) < 250 || !clearOfView(x, z) || (LMS.length && inSetting(x, z))) continue;
        for (let d = 0; d < DIRS; d++) {
          // (a safe climb-out first, then the longest run)
          const a = (d / DIRS) * Math.PI * 2, run = runFrom(x, z, a), ok = run >= RUN_MIN && climbFrom(x, z, a, groundY(x, z)).ok;
          if (!top || ok > top.ok || (ok === top.ok && run > top.run)) top = { x, z, a, run, kind: 5, ok };
        }
      }
    }
    // (only a safe one: a spot whose take-off would crash is worse than none -- L calls a jet anywhere, bug A-013)
    if (top?.ok) out.push(top);
    else log('planes: no spot with a clear run and a safe climb-out: none parked (L calls one)');
  }
  const planes = out.map((c) => ({
    x: Math.round(c.x), z: Math.round(c.z), y: Math.round(c.y ?? groundY(c.x, c.z)),
    yaw: (Math.round((c.a * 65536) / (2 * Math.PI)) << 16) >> 16, run: Math.round(c.run), kind: c.kind, climb: Math.round(c.climb ?? 0),
  }));
  // the ceiling's measure (blob v2): the tallest building's top over the city's usual ground (the buildings' median)
  const grounds = blds.map((b) => b.gmin).filter(Number.isFinite).sort((a, b) => a - b);
  planes.groundY = grounds.length ? Math.round(grounds[grounds.length >> 1]) : Math.round(groundY(spawn.x, spawn.z));
  planes.topY = Math.round(Math.min(32767, [...blds, ...(o.landmarks || [])].reduce((m, b) => (Number.isFinite(b.top) ? Math.max(m, b.top) : m), planes.groundY)));
  log(`planes: ${planes.map((p) => `kind ${p.kind} run ${p.run} climb ${p.climb} at ${p.x},${p.z}`).join('; ')} (${cands.length} candidates, ${settingSkipped} spots in a landmark's setting or vista, ${rejected} directions without a safe climb-out (${noTurn} of them: no turn at its end), grid ${nx}x${nz} of ${cell}); tallest ${planes.topY - planes.groundY} units over ${planes.groundY}`);
  return planes;
}

// the distance in plan from (x, z) to a triangle's edges (a wall's footprint: its projection is a thin sliver)
function segDist(x, z, A, B, C) {
  let m = Infinity;
  for (const [P, Q] of [[A, B], [B, C], [C, A]]) {
    const ex = Q[0] - P[0], ez = Q[2] - P[2], l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - P[0]) * ex + (z - P[2]) * ez) / l2)) : 0;
    m = Math.min(m, Math.hypot(x - P[0] - ex * t, z - P[2] - ez * t));
  }
  return m;
}

// points on a grid inside a polygon (minus holes)
function sampleIn(poly, step, fn, holes = []) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of poly) x0 = Math.min(x0, x), z0 = Math.min(z0, z), x1 = Math.max(x1, x), z1 = Math.max(z1, z);
  // (big areas: a coarser grid, at most ~400 points)
  const s = Math.max(step, Math.sqrt(((x1 - x0) * (z1 - z0)) / 400));
  for (let x = x0 + s / 2; x < x1; x += s) for (let z = z0 + s / 2; z < z1; z += s) {
    if (pointInPolygon(x, z, poly, holes)) fn(x, z);
  }
}
