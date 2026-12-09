// Landmark placement and emission: the precomputed models (lmasset.js) put at their exact place in the level.
//   1. applyLandmarks(scene, assets) (metres, once per scene): each model's anchor (lat/lon -> the scene's frame),
//      bearing, a rigid fit of its footprint onto the OSM buildings it replaces (IoU search over shift + turn), the
//      replaced buildings out of the scene (proxies in for the ground's shadows and the map), the ground flattened
//      under it, trees / the spawn / car spots moved off it. -> { scene, placements }
//   2. emitLandmark(pl, ctx) (units, per compileLevel): the LOD meshes into chunks (near / mid / far / impostor,
//      lodFar / lodNear from the asset's distances), lit with the level's light (light.js: sun, sky, the baked AO,
//      self-shadows from the far mesh), and the collision mesh.
// docs/knowledge/engineering/landmarks.md describes the math and the budgets.
import { makeFrame } from '../geo/proj.js';
import { signedArea, pointInPolygon, clipRect } from './geom.js';
import { GROUND_LOWEST, TOP_Y } from './prep.js';

const DEG = Math.PI / 180;
// units of vertical room for a landmark above the level's lowest ground (see applyLandmarks)
// units above the lowest ground a landmark may reach: TOP_Y - GROUND_LOWEST (prep.js sinks the ground as far as the
// tallest structure needs; it used to stay at -1000, which left 32500: the Empire State Building stood at 72 %)
export const LM_ROOM = TOP_Y - GROUND_LOWEST;
const rot = (b) => { const c = Math.cos(b * DEG), s = Math.sin(b * DEG); return (x, z) => [x * c - z * s, x * s + z * c]; };
const centroid = (r) => { let a = 0, x = 0, z = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; z += (p[1] + q[1]) * c; } return Math.abs(a) < 1e-9 ? [r[0][0], r[0][1]] : [x / (3 * a), z / (3 * a)]; };
const ringArea = (r) => Math.abs(signedArea(r));

// the model frame -> world metres for a placement { x, z, bearing, s }
export function placeFn(pl) {
  const R = rot(pl.bearing);
  return (x, z) => { const [a, b] = R(x * pl.s, z * pl.s); return [a + pl.x, b + pl.z]; };
}

// ---- rasters for the fit (0.5 m cells over a window)
// a ring scan-converted into a mask (cell centres inside, the even-odd rule of geom.js pointInRing): per row the
// edge crossings, sorted, filled in pairs -- O(rows x edges) instead of O(cells x edges) (a 230 m footprint's fit
// took 4.8 s cell by cell)
function fillRing(m, nx, nz, r, x0, z0, cell) {
  let rz0 = Infinity, rz1 = -Infinity;
  for (const p of r) { rz0 = Math.min(rz0, p[1]); rz1 = Math.max(rz1, p[1]); }
  const j0 = Math.max(0, Math.floor((rz0 - z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((rz1 - z0) / cell));
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const z = z0 + (j + 0.5) * cell;
    xs.length = 0;
    for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
      const zi = r[i][1], zk = r[k][1];
      if ((zi > z) !== (zk > z)) xs.push(((r[k][0] - r[i][0]) * (z - zi)) / (zk - zi) + r[i][0]);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const ia = Math.max(0, Math.floor((xs[k] - x0) / cell - 0.5) + 1), ib = Math.min(nx - 1, Math.ceil((xs[k + 1] - x0) / cell - 0.5) - 1);
      for (let i = ia; i <= ib; i++) m[j * nx + i] = 1;
    }
  }
}
function raster(rings, x0, z0, n, cell) {
  const m = new Uint8Array(n * n);
  for (const r of rings) fillRing(m, n, n, r, x0, z0, cell);
  return m;
}
function iou(a, b) { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += a[k] & b[k]; u += a[k] | b[k]; } return u ? i / u : 0; }

// mean distance between the boundaries of two polygon unions A and B (rings, metres), both ways: rasterised at
// `cell` metres, boundary cells, chamfer distance transforms (internal edges between touching parts do not count)
export function outlineDistance(A, B, cell = 0.25) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of [...A, ...B]) for (const p of r) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
  x0 -= 2; z0 -= 2; x1 += 2; z1 += 2;
  cell = Math.max(cell, Math.max(x1 - x0, z1 - z0) / 900);
  const nx = Math.ceil((x1 - x0) / cell), nz = Math.ceil((z1 - z0) / cell);
  const mask = (rings) => {
    const m = new Uint8Array(nx * nz);
    for (const r of rings) fillRing(m, nx, nz, r, x0, z0, cell);
    return m;
  };
  const edge = (m) => { const e = []; for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) { const k = j * nx + i; if (m[k] && (!m[k - 1] || !m[k + 1] || !m[k - nx] || !m[k + nx])) e.push(k); } return e; };
  const dt = (cells) => {
    const d = new Float32Array(nx * nz).fill(1e9);
    for (const k of cells) d[k] = 0;
    const D = Math.SQRT2;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i > 0) d[k] = Math.min(d[k], d[k - 1] + 1); if (j > 0) { d[k] = Math.min(d[k], d[k - nx] + 1); if (i > 0) d[k] = Math.min(d[k], d[k - nx - 1] + D); if (i < nx - 1) d[k] = Math.min(d[k], d[k - nx + 1] + D); } }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (i < nx - 1) d[k] = Math.min(d[k], d[k + 1] + 1); if (j < nz - 1) { d[k] = Math.min(d[k], d[k + nx] + 1); if (i < nx - 1) d[k] = Math.min(d[k], d[k + nx + 1] + D); if (i > 0) d[k] = Math.min(d[k], d[k + nx - 1] + D); } }
    return d;
  };
  const eA = edge(mask(A)), eB = edge(mask(B));
  if (!eA.length || !eB.length) return Infinity;
  const dA = dt(eA), dB = dt(eB);
  let s1 = 0, s2 = 0;
  for (const k of eA) s1 += dB[k];
  for (const k of eB) s2 += dA[k];
  return ((s1 / eA.length + s2 / eB.length) / 2) * cell;
}

// the ground height grid (metres) bilinear, the frame's x/z metres
function heightSampler(scene) {
  const { gw, gh, heights } = scene.ground, { w, h } = scene.sizeMeters;
  return (x, z) => {
    const gx = Math.max(0, Math.min(gw, ((x + w / 2) / w) * gw)), gz = Math.max(0, Math.min(gh, ((z + h / 2) / h) * gh));
    const i = Math.min(gw - 1, Math.floor(gx)), j = Math.min(gh - 1, Math.floor(gz)), fx = gx - i, fz = gz - j;
    const at = (a, b) => heights[b * (gw + 1) + a];
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
  };
}

/**
 * Places the landmark assets in a scene. -> { scene (a copy: buildings replaced, ground flattened, trees / spawn /
 * car spots off the models), placements: [{ asset, id, x, z, y0, bearing, s, removed: [building ids], fit, solid,
 * footprint, inside, lint }] }. Never throws for one bad landmark (it is skipped and logged).
 */
export function applyLandmarks(scene, assets, { log = () => {} } = {}) {
  if (!assets || !assets.length) return { scene, placements: [] };
  const F = makeFrame(scene.bbox);
  const hx = scene.sizeMeters.w / 2, hz = scene.sizeMeters.h / 2;
  let buildings = (scene.buildings || []).slice();
  const placements = [];
  const H = heightSampler(scene);
  let heights = null;
  const deckRoads = new Set(); // (bridge roads a landmark bridge stands for)
  for (const A of assets) {
    try {
      const [ax, az] = F.toLocal(A.anchor.lon, A.anchor.lat);
      // too tall for the level's vertical room: scaled down uniformly (never only the height: the proportions are the
      // landmark), and said so. The room: prep.js sinks the lowest ground as far as GROUND_LOWEST (-28000) when the
      // tallest structure needs it; emitLandmark clamps vertices at 32000 (s16 vertices, chunk boxes, collision): a
      // model may reach y 31500, i.e. LM_ROOM = 59500 units above the lowest ground (595 m at real size).
      const mpu = scene.metersPerUnit || Math.max(0.01, Math.max(scene.sizeMeters.w, scene.sizeMeters.h) / 30000);
      let hmin = Infinity; for (const v of scene.ground.heights) if (Number.isFinite(v)) hmin = Math.min(hmin, v);
      const room = LM_ROOM * mpu - Math.max(0, H(ax, az) - (Number.isFinite(hmin) ? hmin : 0));
      const s = A.bbox[4] > room ? Math.max(0.2, room / A.bbox[4]) : 1;
      if (s < 1) log(`warning: landmark ${A.name} (${A.bbox[4].toFixed(0)} m) is scaled to ${(s * 100).toFixed(0)} % to fit the level's height range (a bigger rectangle keeps it whole)`);
      let pl = { x: ax, z: az, bearing: A.anchor.bearing || 0, s };
      const worldRing = (r, p = pl) => { const f = placeFn(p); return r.map(([x, z]) => f(x, z)); };
      // inside the rectangle? (the share of the footprint's area within the border; a bridge: the length of its deck
      // axis inside, at least 30 m; a group of structures (SPEC.group, e.g. the Giza pyramids): the best share of
      // any of its solid rings)
      const fp0 = worldRing(A.footprint);
      const shareIn = (r) => { const inn = clipRect(r, -hx, -hz, hx, hz); return inn.length >= 3 ? ringArea(inn) / Math.max(1e-6, ringArea(r)) : 0; };
      let inside = shareIn(fp0);
      if (A.bridge) {
        const axis = worldRing(A.bridge.axis), L = polyLength(axis), Lin = lengthInside(axis, hx, hz);
        inside = Lin / Math.max(1, L);
        if (Lin < 30) { log(`landmarks: ${A.id} only ${Lin.toFixed(0)} m of its deck inside the rectangle: skipped`); continue; }
      } else {
        if (A.group) for (const r of A.solid || []) inside = Math.max(inside, shareIn(worldRing(r)));
        if (inside < 0.25) { log(`landmarks: ${A.id} only ${(inside * 100).toFixed(0)} % inside the rectangle: skipped`); continue; }
      }
      // the OSM buildings it stands for: listed OSM ids, or their area mostly inside the (grown) footprint, or the
      // centroid inside it
      const grow = (r, d) => { const c = centroid(r); return r.map(([x, z]) => { const dx = x - c[0], dz = z - c[1], l = Math.hypot(dx, dz) || 1; return [x + (dx / l) * d, z + (dz / l) * d]; }); };
      const osmIds = new Set((A.anchor.osm || []).map(String));
      const candidates = (fpW) => {
        const g = grow(fpW, 4), sW = A.replaceInSolids ? A.solid.map((r) => worldRing(r)) : null;
        return buildings.filter((b) => {
          if (!b.outline || b.outline.length < 3 || b.lmProxy) return false;
          if (b.osm && osmIds.has(String(b.osm))) return true;
          if (osmIds.has(String(b.id))) return true;
          const c = centroid(b.outline);
          if (pointInPolygon(c[0], c[1], g)) return true;
          // (replaceInSolids: a model of many parts -- a wall over the hills with its towers -- also replaces the
          // generic buildings standing inside its solids, e.g. vector-tile blocks of its towers without OSM ids)
          if (sW && sW.some((r) => pointInPolygon(c[0], c[1], r))) return true;
          const a = ringArea(b.outline);
          const cut = clipPoly(b.outline, g);
          return cut >= 0.5 * a;
        });
      };
      // ---- the fit: shift + turn maximising the footprint's IoU with the union of the OSM buildings it replaces
      // (a group: the buildings under any of its structures)
      const groupCand = () => [...new Set(A.solid.flatMap((r) => candidates(worldRing(r))))];
      let cand = A.group ? groupCand() : candidates(fp0);
      const fit = { iou0: 0, iou: 0, dx: 0, dz: 0, turn: 0, dist0: null, dist: null, matched: cand.length };
      if (A.bridge && A.fit.enabled) {
        // a bridge fits its deck axis onto the scene's bridge roads (OSM bridge=yes ways near it, about parallel):
        // score = the share of their points within half the deck's width of the placed axis
        const pts = bridgeRoadPoints(scene, worldRing(A.bridge.axis), (A.bridge.deckW || 20) / 2 + 25, hx, hz);
        if (pts.length >= 4) {
          const tol = (A.bridge.deckW || 20) / 2 + 1.5;
          const score = (p) => { const ax = worldRing(A.bridge.axis, p); let n = 0; for (const q of pts) if (distToPolyline(q, ax) <= tol) n++; return n / pts.length; };
          let best = { ...pl }, bs = score(pl);
          fit.iou0 = bs; fit.matched = pts.length;
          for (const [st, at] of [[2, 0.5], [1, 0.25], [0.5, 0.1]]) {
            for (let improved = true, guard = 0; improved && guard < 30; guard++) {
              improved = false;
              for (const [dx, dz, dt] of [[st, 0, 0], [-st, 0, 0], [0, st, 0], [0, -st, 0], [0, 0, at], [0, 0, -at]]) {
                const p = { ...best, x: best.x + dx, z: best.z + dz, bearing: best.bearing + dt };
                if (Math.hypot(p.x - pl.x, p.z - pl.z) > A.fit.maxShiftM || Math.abs(p.bearing - pl.bearing) > A.fit.maxTurnDeg) continue;
                const sc = score(p);
                if (sc > bs + 1e-4) { bs = sc; best = p; improved = true; }
              }
            }
          }
          fit.iou = bs;
          if (bs > fit.iou0 + 0.05) { fit.dx = best.x - pl.x; fit.dz = best.z - pl.z; fit.turn = best.bearing - pl.bearing; pl = best; } else fit.iou = fit.iou0;
        }
        cand = candidates(worldRing(A.footprint));
      } else if (cand.length && A.fit.enabled) {
        const rad = (A.radius || 50) + A.fit.maxShiftM + 4, cell = rad > 120 ? 1 : 0.5, n = Math.ceil((2 * rad) / cell);
        const x0 = pl.x - rad, z0 = pl.z - rad;
        const target = raster(cand.map((b) => b.outline), x0, z0, n, cell);
        const score = (p) => iou(raster([worldRing(A.footprint, p)], x0, z0, n, cell), target);
        let best = { ...pl }, bs = score(pl);
        fit.iou0 = bs;
        // coarse-to-fine pattern search over (dx, dz, turn)
        for (const [st, at] of [[2, 2], [1, 1], [0.5, 0.5], [0.25, 0.25]]) {
          for (let improved = true, guard = 0; improved && guard < 30; guard++) {
            improved = false;
            for (const [dx, dz, dt] of [[st, 0, 0], [-st, 0, 0], [0, st, 0], [0, -st, 0], [0, 0, at], [0, 0, -at]]) {
              const p = { ...best, x: best.x + dx, z: best.z + dz, bearing: best.bearing + dt };
              if (Math.hypot(p.x - pl.x, p.z - pl.z) > A.fit.maxShiftM || Math.abs(p.bearing - pl.bearing) > A.fit.maxTurnDeg) continue;
              const s = score(p);
              if (s > bs + 1e-4) { bs = s; best = p; improved = true; }
            }
          }
        }
        fit.iou = bs;
        // keep the fit only when it clearly helps: the anchors come from OSM itself, and the scene's footprints (vector
        // tiles, ML outlines, many building:parts) are rougher -- a 0.01 gain was noise moving Sydney 7 m
        if (bs > fit.iou0 + 0.03) { fit.dx = best.x - pl.x; fit.dz = best.z - pl.z; fit.turn = best.bearing - pl.bearing; pl = best; }
        else fit.iou = fit.iou0;
        cand = A.group ? groupCand() : candidates(worldRing(A.footprint));
        fit.dist = outlineDistance([worldRing(A.footprint)], cand.map((b) => b.outline));
      }
      // ---- what it replaces: every candidate (the parts of the real building), and any building standing mostly in
      // one of the model's solid parts (an area landmark's footprint is a band along its walls: the Kremlin's own
      // Senate, palace and bell tower inside it left their generic OSM twins standing round the modelled ones -- the
      // grey block behind the wall in the art review)
      const solidW = A.solid.map((r) => worldRing(r));
      for (const b of buildings) {
        if (!b.outline || b.outline.length < 3 || b.lmProxy || cand.includes(b)) continue;
        const c = centroid(b.outline), a = ringArea(b.outline);
        if (solidW.some((r) => pointInPolygon(c[0], c[1], r)) || solidW.reduce((s, r) => s + clipPoly(b.outline, r), 0) >= 0.5 * a) cand.push(b);
      }
      const removed = new Set(cand);
      const footprint = worldRing(A.footprint), solid = A.solid.map((r) => worldRing(r));
      buildings = buildings.filter((b) => !removed.has(b));
      // ---- the ground: the level under the model = the median ground over its solid footprint
      const samples = [];
      // (groundRing: the ring whose median ground is the model's level -- for a model draped over the terrain, e.g. a
      // wall along a ridge, whose solids run up and down the slopes; default: the solids)
      for (const r of A.groundRing ? [worldRing(A.groundRing)] : solid) { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const p of r) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); } const st = Math.max(0.5, Math.sqrt(((x1 - x0) * (z1 - z0)) / 400)); for (let z = z0; z <= z1; z += st) for (let x = x0; x <= x1; x += st) if (Math.abs(x) < hx && Math.abs(z) < hz && pointInPolygon(x, z, r)) samples.push(H(x, z)); }
      samples.sort((a, b) => a - b);
      let y0 = samples.length ? samples[Math.floor(samples.length / 2)] : H(pl.x, pl.z);
      // (a building cut down into the rock -- Lalibela's churches stand in pits: SPEC.sink lowers the origin and the
      // flattened ground under the footprint by that many metres; the model lines the pit and covers the feather)
      if (A.sink) y0 -= A.sink;
      if (A.bridge) {
        // a bridge's origin is the water level under it: the low end of the ground along its axis in the rectangle
        // (water and sea floors are the lowest ground there; the piers reach below the origin)
        const axis = worldRing(A.bridge.axis), hs = [];
        for (const q of sampleInside(axis, hx, hz, 4)) hs.push(H(q[0], q[1]));
        hs.sort((a, b) => a - b);
        if (hs.length) y0 = hs[Math.floor(hs.length * 0.08)];
      }
      if (A.flatten !== false) {
        if (!heights) heights = Float32Array.from(scene.ground.heights);
        flattenUnder(scene, heights, footprint, y0, 3);
      }
      // proxies for the ground (shadows, the roof mask) and the map
      for (const pr of A.proxies || []) buildings.push({ id: `lm_${A.id}_${buildings.length}`, lmProxy: A.id, outline: worldRing(pr.outline), holes: [], base: y0, height: pr.height, minHeight: 0, roofHeight: 0, roofShape: 'flat', kind: 'landmark', name: A.name, roofed: pr.roofed !== false, heightSource: 'landmark', wallColor: [200, 196, 186], roofColor: [150, 146, 140], groundMean: y0 });
      // a bridge's deck replaces the generic decks of the bridge roads along it (level.js skips roads with lmBridge)
      if (A.bridge) {
        // (the deck's outline: A.bridge.deck when the footprint is only the part standing on the ground)
        const deck = worldRing(A.bridge.deck || A.footprint);
        for (const r of scene.roads || []) {
          if (!r.points || r.points.length < 2 || !(r.bridge || r.layer > 0)) continue;
          let n = 0;
          for (const q of r.points) if (pointInPolygon(q[0], q[1], deck) || nearRing(q[0], q[1], deck, 3)) n++;
          if (n >= 0.6 * r.points.length) deckRoads.add(r);
        }
      }
      placements.push({ asset: A, id: A.id, ...pl, y0, removed: [...removed].map((b) => b.id), fit, solid, footprint, inside });
      log(`landmarks: ${A.id} at ${pl.x.toFixed(1)}, ${pl.z.toFixed(1)} m (bearing ${pl.bearing.toFixed(1)}, fit ${fit.matched ? `IoU ${fit.iou0.toFixed(2)} -> ${fit.iou.toFixed(2)}, shift ${Math.hypot(fit.dx, fit.dz).toFixed(1)} m, turn ${fit.turn.toFixed(1)}, outline distance ${fit.dist != null ? fit.dist.toFixed(2) : '-'} m` : 'no OSM building matched'}), ground ${y0.toFixed(1)} m, replaces ${removed.size} buildings, ${(inside * 100).toFixed(0)} % inside`);
    } catch (e) { log(`landmarks: ${A.id} not placed (${e.message})`); }
  }
  if (!placements.length) return { scene, placements };
  // ---- trees, spawn, car spots off the models
  const solids = placements.flatMap((p) => p.solid);
  const inSolid = (x, z, pad = 0) => solids.some((r) => pointInPolygon(x, z, r) || (pad > 0 && nearRing(x, z, r, pad)));
  const out = { ...scene, buildings, landmarks: placements.map((p) => ({ id: p.id, name: p.asset.name, x: p.x, z: p.z, y0: p.y0, bearing: p.bearing, top: p.y0 + p.asset.bbox[4] })) };
  if (heights) out.ground = { ...scene.ground, heights };
  if (deckRoads.size) { out.roads = (scene.roads || []).map((r) => (deckRoads.has(r) ? { ...r, lmBridge: placements.find((p) => p.asset.bridge)?.id || true } : r)); log(`landmarks: ${deckRoads.size} bridge roads carried by the landmark bridge deck`); }
  out.trees = (scene.trees || []).filter((t) => !inSolid(t.x, t.z, 1.5));
  if (scene.spawn && inSolid(scene.spawn.x, scene.spawn.z, 2)) {
    const sp = freeSpot(scene.spawn.x, scene.spawn.z, (x, z) => !inSolid(x, z, 2.5) && Math.abs(x) < hx - 6 && Math.abs(z) < hz - 6 && !buildings.some((b) => !b.lmProxy && pointInPolygon(x, z, b.outline)));
    if (sp) { const Hn = heightSampler(out); out.spawn = { ...scene.spawn, x: sp[0], z: sp[1], y: Hn(sp[0], sp[1]), source: 'landmark-moved' }; log(`landmarks: spawn moved off the model to ${sp[0].toFixed(1)}, ${sp[1].toFixed(1)}`); }
  }
  out.carSpots = (scene.carSpots || []).filter((c) => !inSolid(c.x, c.z, 3));
  out.lmTallest = Math.max(0, ...placements.map((p) => p.asset.bbox[4] * p.s));
  return { scene: out, placements };
}

// ---- polyline helpers for bridges (metres)
function polyLength(pl) { let L = 0; for (let i = 0; i + 1 < pl.length; i++) L += Math.hypot(pl[i + 1][0] - pl[i][0], pl[i + 1][1] - pl[i][1]); return L; }
// points along a polyline every `step` metres that lie inside the rectangle |x| <= hx, |z| <= hz
function sampleInside(pl, hx, hz, step = 2) {
  const out = [];
  for (let i = 0; i + 1 < pl.length; i++) {
    const a = pl[i], b = pl[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) { const t = k / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t; if (Math.abs(x) <= hx && Math.abs(z) <= hz) out.push([x, z]); }
  }
  return out;
}
function lengthInside(pl, hx, hz) { return sampleInside(pl, hx, hz, 1).length; }
function distToPolyline(q, pl) {
  let d = Infinity;
  for (let i = 0; i + 1 < pl.length; i++) { const a = pl[i], b = pl[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L)); d = Math.min(d, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dz)); }
  return d;
}
// the points of the scene's bridge roads near an axis (within `near` metres) inside the rectangle, every 2 m
function bridgeRoadPoints(scene, axis, near, hx, hz) {
  const out = [];
  for (const r of scene.roads || []) {
    if (!r.bridge || !r.points || r.points.length < 2) continue;
    for (const q of sampleInside(r.points, hx, hz, 2)) if (distToPolyline(q, axis) <= near) out.push(q);
  }
  return out;
}

function nearRing(x, z, r, d) {
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L));
    if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < d) return true;
  }
  return false;
}
function freeSpot(x, z, ok) {
  for (let r = 2; r < 200; r += 1.5) for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (ok(px, pz)) return [px, pz]; }
  return null;
}
// the area of a ring's part inside another polygon (sampled: good to ~5 %)
function clipPoly(r, poly) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of r) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
  const st = Math.max(0.25, Math.sqrt(((x1 - x0) * (z1 - z0)) / 900));
  let n = 0;
  for (let z = z0 + st / 2; z < z1; z += st) for (let x = x0 + st / 2; x < x1; x += st) if (pointInPolygon(x, z, r) && pointInPolygon(x, z, poly)) n++;
  return n * st * st;
}
// ground vertices inside the footprint at y0, a feather of `feather` metres around it
function flattenUnder(scene, heights, ring, y0, feather) {
  const { gw, gh } = scene.ground, { w, h } = scene.sizeMeters;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
  const ci = (x) => Math.round(((x + w / 2) / w) * gw), cj = (z) => Math.round(((z + h / 2) / h) * gh);
  for (let j = Math.max(0, cj(z0 - feather) - 1); j <= Math.min(gh, cj(z1 + feather) + 1); j++) for (let i = Math.max(0, ci(x0 - feather) - 1); i <= Math.min(gw, ci(x1 + feather) + 1); i++) {
    const x = -w / 2 + (i * w) / gw, z = -h / 2 + (j * h) / gh;
    const k = j * (gw + 1) + i;
    if (pointInPolygon(x, z, ring)) { heights[k] = y0; continue; }
    let d = Infinity;
    for (let e = 0; e < ring.length; e++) { const a = ring[e], b = ring[(e + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L)); d = Math.min(d, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); }
    if (d < feather) { const t = d / feather; heights[k] = y0 + (heights[k] - y0) * t * t * (3 - 2 * t); }
  }
}

// ---- emission ------------------------------------------------------------------------------------------------------
// the LOD tiers: chunk kind per tier and layer (blob.js CHUNK_KINDS)
const TIER_KIND = { near: 'lm', mid: 'lmm', far: 'lmf', impostor: 'lmi' };

// every triangle of an LOD as model-frame vertices: { p (m), n, uv (texels), c [r g b], ao 0..1 } x3 + the material
export function* assetTris(A, lod) {
  const q = A.q;
  for (const g of A.lods[lod] || []) {
    const m = A.materials[g.mat];
    const V = (i) => ({ p: [g.pos[i * 3] * q, g.pos[i * 3 + 1] * q, g.pos[i * 3 + 2] * q], n: [g.nrm[i * 3] / 127, g.nrm[i * 3 + 1] / 127, g.nrm[i * 3 + 2] / 127], uv: [g.uv[i * 2], g.uv[i * 2 + 1]], c: [g.col[i * 4], g.col[i * 4 + 1], g.col[i * 4 + 2]], ao: g.col[i * 4 + 3] / 255 });
    for (let k = 0; k + 2 < g.idx.length; k += 3) yield { m, mi: g.mat, v: [V(g.idx[k]), V(g.idx[k + 1]), V(g.idx[k + 2])] };
  }
}

// self-shadow tester: the far mesh's shadow-casting triangles (model frame); -> fn(p, sunDir) 0 (lit) .. 1 (shadow)
export function shadowCaster(A) {
  const tris = [];
  for (const t of assetTris(A, 'far')) if (t.m.shadow !== false && !t.m.impostor) tris.push({ a: t.v[0].p, b: t.v[1].p, c: t.v[2].p, soft: t.m.layer !== 1 });
  for (const t of tris) {
    const cx = (t.a[0] + t.b[0] + t.c[0]) / 3, cy = (t.a[1] + t.b[1] + t.c[1]) / 3, cz = (t.a[2] + t.b[2] + t.c[2]) / 3;
    t.ctr = [cx, cy, cz]; t.r = Math.max(...[t.a, t.b, t.c].map((p) => Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz)));
  }
  // (the sun direction is the same for every query of a placement: the triangles are binned once into a 2D grid in
  // the plane across the ray direction, so a query tests only the triangles whose shadow can cover it -- the
  // brute force over every far triangle took ~0.3 s for a 1000-triangle model)
  let grid = null;
  const binned = (d) => {
    if (grid && grid.d[0] === d[0] && grid.d[1] === d[1] && grid.d[2] === d[2]) return grid;
    const up = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = d[1] * up[2] - d[2] * up[1], uy = d[2] * up[0] - d[0] * up[2], uz = d[0] * up[1] - d[1] * up[0];
    const lu = Math.hypot(ux, uy, uz) || 1; ux /= lu; uy /= lu; uz /= lu;
    const vx = d[1] * uz - d[2] * uy, vy = d[2] * ux - d[0] * uz, vz = d[0] * uy - d[1] * ux;
    const pu = (p) => p[0] * ux + p[1] * uy + p[2] * uz, pv = (p) => p[0] * vx + p[1] * vy + p[2] * vz;
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const t of tris) { t.bu = [t.a, t.b, t.c].map(pu); t.bv = [t.a, t.b, t.c].map(pv); u0 = Math.min(u0, ...t.bu); u1 = Math.max(u1, ...t.bu); v0 = Math.min(v0, ...t.bv); v1 = Math.max(v1, ...t.bv); }
    const n = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(tris.length) * 1.5))), cu = (u1 - u0) / n || 1, cv = (v1 - v0) / n || 1;
    const cells = Array.from({ length: n * n }, () => []);
    const ci = (x, o, c) => Math.max(0, Math.min(n - 1, Math.floor((x - o) / c)));
    for (const t of tris) for (let j = ci(Math.min(...t.bv), v0, cv); j <= ci(Math.max(...t.bv), v0, cv); j++) for (let i = ci(Math.min(...t.bu), u0, cu); i <= ci(Math.max(...t.bu), u0, cu); i++) cells[j * n + i].push(t);
    grid = { d: d.slice(), cells, at: (p) => { const u = pu(p), v = pv(p); if (u < u0 || u > u1 || v < v0 || v > v1) return []; return cells[ci(v, v0, cv) * n + ci(u, u0, cu)]; } };
    return grid;
  };
  return (p, d) => {
    let s = 0;
    for (const t of binned(d).at(p)) {
      // sphere test: the ray p + d s (s > 0) passes within r of the centre
      const ox = t.ctr[0] - p[0], oy = t.ctr[1] - p[1], oz = t.ctr[2] - p[2];
      const along = ox * d[0] + oy * d[1] + oz * d[2];
      if (along < -t.r) continue;
      const d2 = ox * ox + oy * oy + oz * oz - along * along;
      if (d2 > t.r * t.r) continue;
      // Moller-Trumbore
      const e1 = [t.b[0] - t.a[0], t.b[1] - t.a[1], t.b[2] - t.a[2]], e2 = [t.c[0] - t.a[0], t.c[1] - t.a[1], t.c[2] - t.a[2]];
      const pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2];
      if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det, tv = [p[0] - t.a[0], p[1] - t.a[1], p[2] - t.a[2]];
      const u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) * inv;
      if (u < 0 || u > 1) continue;
      const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
      const v = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) * inv;
      if (v < 0 || u + v > 1) continue;
      const dist = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) * inv;
      if (dist > 0.05) { if (!t.soft) return 1; s = Math.max(s, 0.45); }
    }
    return s;
  };
}

/**
 * Emits a placed landmark. ctx: { U, toY (m -> units), light (light.js), border: [hx, hz] (units) | null,
 *   addTri(chunkName, layer, lodFar, lodNear, matKey, tri: [V x3]), material(key, def) -> key, texture(label, tex),
 *   collide(tri [[x,y,z] x3], kind), log }
 * V = { x, y, z, s, t, r, g, b, a } (level.js V()). -> stats { tris: { near, mid, far, impostor }, collision }
 */
export function emitLandmark(pl, ctx) {
  const A = pl.asset, U = ctx.U, L = ctx.light;
  const R = rot(pl.bearing), Ri = rot(-pl.bearing);
  const toY = ctx.toY || ((m) => m * U);
  const yBase = toY(pl.y0);
  const W = (p) => { const [x, z] = R(p[0] * pl.s, p[2] * pl.s); return [(x + pl.x) * U, yBase + p[1] * pl.s * U, (z + pl.z) * U]; };
  const Nw = (n) => { const [x, z] = R(n[0], n[2]); return [x, n[1], z]; };
  // the sun in the model frame (for the self-shadows)
  const sun = L.sun, [smx, smz] = Ri(sun[0], sun[2]), sunM = [smx, sun[1], smz];
  const shadowAt = shadowCaster(A);
  const lit = new Map(); // vertex key -> colour (shared vertices light once)
  // (the shadow is sampled up to 1.5 m in from a big triangle's corner, like the AO: corners hide in other parts)
  const shade = (v, m, ctr) => {
    const dc = Math.hypot(ctr[0] - v.p[0], ctr[1] - v.p[1], ctr[2] - v.p[2]), f = dc > 1e-6 ? Math.min(0.5, 1.5 / dc) : 0;
    const sp = [0, 1, 2].map((k) => v.p[k] + (ctr[k] - v.p[k]) * f + v.n[k] * 0.25);
    const key = `${v.p.join(',')}|${v.n.join(',')}|${v.c.join(',')}|${v.ao}|${sp.map((x) => x.toFixed(1)).join(',')}`;
    let c = lit.get(key);
    if (!c) {
      const nW = Nw(v.n);
      const facing = v.n[0] * sunM[0] + v.n[1] * sunM[1] + v.n[2] * sunM[2];
      let sh = facing > 0.02 && !m.impostor ? shadowAt(sp, sunM) : 0;
      // (a coarse curved surface -- a tower's mid tier against the far mesh's fewer facets -- puts the inward sample
      // inside the caster: the vertex itself, lifted along its normal, decides then; the less shadowed one wins)
      if (sh > 0) sh = Math.min(sh, shadowAt([0, 1, 2].map((k) => v.p[k] + v.n[k] * 0.8), sunM));
      // AO: the sky part fully, a little of it on the sun's part too (crevices stay dark in the light)
      const ao = 0.35 + 0.65 * v.ao;
      // (lum: a luminous high-albedo material -- white marble -- takes the light x lum, capped: the sunlit side reads
      // white, the shade keeps the sky's blue-grey; assets without it light as before)
      const k = L.shade(nW, { ao, shadow: sh }).map((x) => Math.min(1, x * (m.lum || 1)));
      const dim = 0.86 + 0.14 * v.ao;
      const e = m.emissive || 0;
      c = [0, 1, 2].map((q) => Math.max(0, Math.min(255, v.c[q] * (k[q] * dim * (1 - e) + e))));
      lit.set(key, c);
    }
    return c;
  };
  // textures and materials: labels per landmark
  const texLabel = (name) => `lm_${A.id}_${name}`;
  for (const [name, t] of Object.entries(A.textures)) ctx.texture(texLabel(name), { fmt: t.fmt, w: t.w, h: t.h, bytes: t.bytes, ...(t.palette ? { palette: t.palette } : {}) });
  const matKey = A.materials.map((m, i) => {
    const layer = m.layer || 1;
    const def = m.tex
      ? { tex: texLabel(m.tex), layer, combine: layer === 4 ? 'TEX_SHADE_TA' : layer === 5 ? 'TEX_SHADE_PA' : 'TEX_SHADE', cms: m.cms || 0, cmt: m.cmt || 0, cull: m.cull !== false, ...(layer === 5 ? { prim: m.prim || [255, 255, 255, 160] } : {}) }
      : { tex: null, layer, combine: 'SHADE_PA', prim: m.prim || [255, 255, 255, 255], cull: m.cull !== false };
    return ctx.material(`lm_${A.id}_${i}`, def);
  });
  // LOD distances (x256 units, 3D distance to the chunk's box: base cull_chunks)
  const steps = (m) => Math.max(1, Math.min(255, Math.ceil((m * U) / 256)));
  const dNear = steps(A.lodM.near), dMid = steps(A.lodM.mid), dFar = steps(A.lodM.far);
  const range = { near: [dNear, 0], mid: [dMid, dNear], far: [dFar, dMid], impostor: [0, dFar] };
  const B = ctx.border; // units: [hx, hz]; triangles reaching past it are clipped (a model on the rectangle's edge)
  const stats = { tris: { near: 0, mid: 0, far: 0, impostor: 0 }, collision: 0, clipped: 0, yClamped: 0 };
  const YMAX = 32000;
  for (const lod of ['near', 'mid', 'far', 'impostor']) {
    if (!A.lods[lod]) continue;
    const [lodFar, lodNear] = range[lod];
    for (const t of assetTris(A, lod)) {
      const layer = t.m.layer || 1;
      const ctr = [0, 1, 2].map((k) => (t.v[0].p[k] + t.v[1].p[k] + t.v[2].p[k]) / 3);
      // (a long bridge's near and mid tiers are cut into 120 m pieces along its axis: each piece switches by its own
      // distance -- one chunk for the whole deck drew all of its near tier whenever Mario was near any part of it)
      // (only bridges: their deck stations line up with the pieces in both tiers -- a grid over other models put near
      // and mid triangles of different tessellations side by side and left holes between them, seen on the pyramids)
      const piece = A.bridge && (lod === 'near' || lod === 'mid') ? `_${Math.floor((ctr[2] - A.bridge.axis[0][1]) / 120)}` : '';
      const name = `${TIER_KIND[lod]}${layer === 1 ? '' : layer === 4 ? 'a' : 'x'}_${A.id}${piece}`;
      let vs = t.v.map((v) => {
        const [x, y, z] = W(v.p);
        const c = shade(v, t.m, ctr);
        return { x, y, z, s: v.uv[0], t: v.uv[1], r: c[0], g: c[1], b: c[2], a: 255 };
      });
      for (const v of vs) if (v.y > YMAX) { v.y = YMAX; stats.yClamped++; }
      // texture coordinates near 0 (s10.5 holds +-1024 texels): shift by whole periods (2 x size: mirror-safe)
      if (t.m.tex) {
        const tx = A.textures[t.m.tex];
        for (const [ax, sz, cm] of [['s', tx.w, t.m.cms], ['t', tx.h, t.m.cmt]]) {
          if (cm === 2) continue;
          const lo = Math.min(...vs.map((v) => v[ax])), per = 2 * sz, sh = Math.floor(lo / per) * per;
          if (sh) for (const v of vs) v[ax] -= sh;
        }
      }
      let pieces = [vs];
      if (B && vs.some((v) => Math.abs(v.x) > B[0] || Math.abs(v.z) > B[1])) { pieces = clipTri(vs, B[0], B[1]); stats.clipped++; }
      // (safety: a triangle whose texture span passes s10.5's range is halved until it fits; the builder avoids them)
      if (t.m.tex) pieces = pieces.flatMap((p) => fitST(p, A.textures[t.m.tex], t.m));
      for (const tri of pieces) { ctx.addTri(name, layer, lodFar, lodNear, matKey[t.mi], tri); stats.tris[lod]++; }
    }
  }
  // collision (the near mesh's simplified one): kinds lm_wall, lm_floor ...
  const C = A.collision, q = A.q;
  for (let i = 0; i < C.kind.length; i++) {
    const tri = [0, 1, 2].map((k) => W([C.pos[i * 9 + k * 3] * q, C.pos[i * 9 + k * 3 + 1] * q, C.pos[i * 9 + k * 3 + 2] * q]));
    // (triangles reaching past the rectangle's border are clipped there: a long bridge's deck runs far beyond it, and
    // its vertices would overflow s16)
    let pieces = [tri];
    if (B && tri.some((v) => Math.abs(v[0]) > B[0] || Math.abs(v[2]) > B[1])) {
      pieces = clipTri(tri.map(([x, y, z]) => ({ x, y, z, s: 0, t: 0, r: 0, g: 0, b: 0, a: 0 })), B[0], B[1]).map((t) => t.map((v) => [v.x, v.y, v.z]));
    }
    for (const t of pieces) {
      const r = t.map((v) => v.map((c) => Math.round(Math.min(YMAX, c))));
      // (a clipped sliver can round to a degenerate triangle: skipped)
      const e1 = [r[1][0] - r[0][0], r[1][1] - r[0][1], r[1][2] - r[0][2]], e2 = [r[2][0] - r[0][0], r[2][1] - r[0][1], r[2][2] - r[0][2]];
      if (Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) < 1) continue;
      ctx.collide(r, `lm_${C.kinds[C.kind[i]]}`);
      stats.collision++;
    }
  }
  return stats;
}

// halves a triangle (at its longest texture-space edge) until its s / t spans stay under 960 texels, each piece
// shifted back near 0 by whole periods
function fitST(tri, tx, m) {
  const span = (k) => Math.max(...tri.map((v) => v[k])) - Math.min(...tri.map((v) => v[k]));
  if ((span('s') < 960 && span('t') < 960) || tri.depth > 6) return [tri];
  const L = (a, b) => Math.hypot(a.s - b.s, a.t - b.t);
  const e = [L(tri[0], tri[1]), L(tri[1], tri[2]), L(tri[2], tri[0])], k = e.indexOf(Math.max(...e));
  const a = tri[k], b = tri[(k + 1) % 3], c = tri[(k + 2) % 3], mid = {};
  for (const q of ['x', 'y', 'z', 's', 't', 'r', 'g', 'b', 'a']) mid[q] = (a[q] + b[q]) / 2;
  const out = [];
  for (const p of [[a, mid, c], [mid, b, c]]) {
    p.depth = (tri.depth || 0) + 1;
    for (const [ax, sz, cm] of [['s', tx.w, m.cms], ['t', tx.h, m.cmt]]) { if (cm === 2) continue; const lo = Math.min(...p.map((v) => v[ax])), sh = Math.floor(lo / (2 * sz)) * 2 * sz; if (sh) for (let i = 0; i < 3; i++) p[i] = { ...p[i], [ax]: p[i][ax] - sh }; }
    out.push(...fitST(p, tx, m));
  }
  return out;
}

// a triangle of V's clipped to |x| <= hx, |z| <= hz (Sutherland-Hodgman; attributes interpolated) -> triangles
function clipTri(vs, hx, hz) {
  let poly = vs;
  const lerp = (a, b, t) => { const o = {}; for (const k of ['x', 'y', 'z', 's', 't', 'r', 'g', 'b', 'a']) o[k] = a[k] + (b[k] - a[k]) * t; return o; };
  for (const [ax, lim, sg] of [['x', hx, 1], ['x', hx, -1], ['z', hz, 1], ['z', hz, -1]]) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = lim - sg * a[ax], db = lim - sg * b[ax];
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) out.push(lerp(a, b, da / (da - db)));
    }
    poly = out;
    if (poly.length < 3) return [];
  }
  const tris = [];
  for (let k = 1; k + 1 < poly.length; k++) tris.push([poly[0], poly[k], poly[k + 1]]);
  return tris;
}

// lint: the placed model against what stays in the level (metres) -> [strings]
export function lintLandmarks(scene, placements) {
  const out = [];
  for (const p of placements) {
    for (const b of scene.buildings || []) {
      if (b.lmProxy || !b.outline) continue;
      let a = 0;
      for (const r of p.solid) a += clipPoly(b.outline, r);
      if (a > 6) out.push(`${p.id}: overlaps building ${b.id} by ${a.toFixed(0)} m2`);
    }
    for (const r of p.asset.bridge ? [] : scene.roads || []) {
      if (!r.drivable || r.bridge || !r.points) continue;
      let n = 0;
      for (const pt of r.points) if (p.solid.some((s) => pointInPolygon(pt[0], pt[1], s))) n++;
      if (n) out.push(`${p.id}: ${n} points of road ${r.name || r.id} inside it`);
    }
    for (const w of p.asset.bridge ? [] : scene.water || []) {
      if (!w.outline) continue;
      let a = 0;
      for (const r of p.solid) a += clipPoly(r, w.outline);
      if (a > 20) out.push(`${p.id}: ${a.toFixed(0)} m2 of it stand in water`);
    }
    if (p.fit && p.fit.dist != null && p.fit.dist > 3) out.push(`${p.id}: footprint ${p.fit.dist.toFixed(1)} m from the OSM outline`);
  }
  return out;
}
export { centroid as ringCentroid };
