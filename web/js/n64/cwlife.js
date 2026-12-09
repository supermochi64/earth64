// Street life for a continuous world's synthesized regions (docs/CONTINUOUS_WORLD.md "Life block"; the base's
// e64_life.c). The core keeps its own life (life.js, blob header 0x94); this makes the same kind of ways and spots for
// every synthesized region from the compiler's model (cworld.js buildContinuous: per-region road pieces, building
// footprints, water cells, the 9 x 9 heights), so people walk the sidewalks and cars drive the lanes out to the
// world's edge.
//
//   import { buildCwLife } from './cwlife.js';
//   const bytes = buildCwLife(ctx)   // ctx: cworld.js extras ({ regions, NX, NZ, X0, Z0, R, CELL, coreI, coreJ, core,
//                                    //  waterLevel, tiles, log }); header 0x4C = its offset from the blob's start
//
// - WALKING: the sidewalk middle on both sides of every road at least 4.5 m wide (half width + 1.75 m: the 3.5 m
//   sidewalk ribbon outside the carriageway). The offset lines of all roads are split where they cross, so corners
//   and crosswalks fall out of the geometry: at a junction a sidewalk carries on over the side street (the crosswalk)
//   and meets the side street's sidewalk at the corner. Pieces through buildings or water are cut away; stubs left
//   in another road's carriageway, and pieces running along inside one (dual carriageways), are dropped. Loose ends
//   close to each other are joined when the way between is clear.
// - DRIVING: the centre lines of roads at least 5.5 m wide (not service lanes), a lane each way at
//   clamp(half * 0.45, 1.3 m, 2.6 m), where both lanes are clear of buildings and water; bridges (decks) follow
//   their deck heights. Ends at junctions are the road graph's shared nodes, so they meet exactly.
// - SPOTS: chat places and pigeon flocks along the sidewalks, gulls over open water.
//
// Every junction is an exactly shared point (the base joins ends within 40 units), and a way belongs to the region
// its middle is in, in that region's centre-local coordinates; ways are at most 40 m, so the base's 3 x 3 block
// window around Mario always holds the ways near him.
import { segDist2, simplify, WAY, SPOT, LIFE_VERSION, looksOf } from './life.js';
import { regionOf } from './ground.js';

export const CWLIFE_MAGIC = 'E64P';
export const CWLIFE_HEAD = 0x20;
const MAX_WAY = 8000;            // units: a way's longest (its middle is in the block's region: within the 3 x 3 window near Mario)
const BLOCK_CAP = 3248;          // bytes: a region's block expanded (16 + 16 a way + 8 a spot) at most (as the core's)

// (cworld.js's drawn roads: its DRIVE kinds, not in tunnels)
const DRIVE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road', 'busway']);
const NO_WALK = /^(service|motorway|motorway_link|trunk_link)$/;

// the mapped drivable ways in world units (to know a piece's kind and direction)
function osmRoads(ctx) {
  const out = [];
  if (!ctx.tiles || !ctx.sampler) return out;
  for (const t of ctx.tiles) for (const r of t.scene.roads || []) {
    if (!DRIVE.has(r.kind) || !r.points || r.points.length < 2 || (r.layer || 0) < 0) continue;
    out.push({ kind: r.kind, pts: r.points.map(([x, z]) => ctx.sampler.toCore(t, x, z)) });
  }
  return out;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const s16 = (v) => clamp(Math.round(v), -32768, 32767);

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

function pip(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

// the base's terrain_y on a record's 9 x 9 heights (region-centre-local units; cworld.js terrainY)
function terrainY(h, R, CELL, x, z) {
  let fx = (x + R / 2) / CELL, fz = (z + R / 2) / CELL;
  fx = clamp(fx, 0, 8); fz = clamp(fz, 0, 8);
  const ci = Math.min(7, Math.floor(fx)), ri = Math.min(7, Math.floor(fz)), tx = fx - ci, tz = fz - ri;
  const a = h[ri * 9 + ci], b = h[ri * 9 + ci + 1], c = h[(ri + 1) * 9 + ci], d = h[(ri + 1) * 9 + ci + 1];
  return tx >= tz ? a + (b - a) * tx + (d - b) * tz : a + (d - c) * tx + (c - a) * tz;
}

// segment / segment intersection: [t, u] in (0, 1) or null
function cross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz, den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-6) return null;
  const qx = cx - ax, qz = cz - az, t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
  return t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4 ? [t, u] : null;
}

// ---- the model: walking and driving ways, spots (world units) ------------------------------------------------------
export function cwLifeModel(ctx) {
  const { regions, NX, NZ, X0, Z0, R, CELL, coreI, coreJ, core, waterLevel, log = () => {} } = ctx;
  const t0 = Date.now();
  const cnx = core.world.nx, cnz = core.world.nz;
  const GX = NX * 8, GZ = NZ * 8;
  const isCore = (i, j) => i >= coreI && i < coreI + cnx && j >= coreJ && j < coreJ + cnz;

  // the ground: the region's 9 x 9 heights (a point in the core: the nearest synthesized region's edge)
  const groundY = (x, z) => {
    let i = clamp(Math.floor((x - X0) / R), 0, NX - 1), j = clamp(Math.floor((z - Z0) / R), 0, NZ - 1);
    if (isCore(i, j)) {
      const d = [i - coreI + 1, coreI + cnx - i, j - coreJ + 1, coreJ + cnz - j];
      const k = d.indexOf(Math.min(...d));
      if (k === 0) i = coreI - 1; else if (k === 1) i = coreI + cnx; else if (k === 2) j = coreJ - 1; else j = coreJ + cnz;
    }
    const reg = regions[clamp(j, 0, NZ - 1) * NX + clamp(i, 0, NX - 1)];
    return reg ? terrainY(reg.h, R, CELL, x - reg.cx, z - reg.cz) : 0;
  };
  const wet = (x, z) => {
    const c = Math.floor((x - X0) / CELL), r = Math.floor((z - Z0) / CELL);
    if (c < 0 || r < 0 || c >= GX || r >= GZ) return true;
    const v = waterLevel[r * GX + c];
    return v === v;
  };
  const inCore = (x, z) => isCore(Math.floor((x - X0) / R), Math.floor((z - Z0) / R));

  // ---- buildings (world rings) in a grid
  const bgrid = grid(2048);
  let nB = 0;
  for (const reg of regions) {
    if (!reg) continue;
    for (const b of reg.buildings) {
      const ring = b.pts.map((p) => [p[0] + reg.cx, p[1] + reg.cz]);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const p of ring) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
      bgrid.add(x0, z0, x1, z1, { ring, x0, z0, x1, z1 });
      nB++;
    }
  }
  // inside a building, or within m of its walls
  const inBuilding = (x, z, m) => bgrid.near(x, z, m, (b) => {
    if (x < b.x0 - m || x > b.x1 + m || z < b.z0 - m || z > b.z1 + m) return false;
    if (pip(x, z, b.ring)) return true;
    const r = b.ring;
    for (let k = 0; k < r.length; k++) { const p = r[k], q = r[(k + 1) % r.length]; if (segDist2(x, z, p[0], p[1], q[0], q[1])[0] < m * m) return true; }
    return false;
  });

  // ---- the road graph: nodes shared by the pieces (pieces of one road share their end points exactly; roads meet
  // at OSM nodes), edges between them
  const nodes = []; // { x, z, y, deck }
  const ngrid = new Map();
  const nkey = (i, j) => i * 100003 + j;
  const nodeAt = (x, z, y, deck) => {
    const i = Math.floor(x / 64), j = Math.floor(z / 64);
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const l = ngrid.get(nkey(a, b));
      if (l) for (const n of l) { const q = nodes[n]; if (Math.abs(q.x - x) < 30 && Math.abs(q.z - z) < 30 && Math.abs(q.y - y) < 250) return n; }
    }
    nodes.push({ x, z, y, deck, adj: [] });
    const k = nkey(i, j);
    if (!ngrid.has(k)) ngrid.set(k, []);
    ngrid.get(k).push(nodes.length - 1);
    return nodes.length - 1;
  };
  const edges = new Map(); // "a:b" -> { a, b, hw, deck }
  for (const reg of regions) {
    if (!reg) continue;
    for (const r of reg.roads) {
      const deck = !!r.ys;
      const ids = r.pts.map((p, k) => { const x = p[0] + reg.cx, z = p[1] + reg.cz; return nodeAt(x, z, deck ? r.ys[k] : groundY(x, z), deck); });
      for (let k = 0; k + 1 < ids.length; k++) {
        const a = ids[k], b = ids[k + 1];
        if (a === b) continue;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        const e = edges.get(key);
        if (e) { e.hw = Math.max(e.hw, r.width / 2); continue; }
        edges.set(key, { a, b, hw: r.width / 2, deck });
      }
    }
  }
  for (const e of edges.values()) { nodes[e.a].adj.push(e); nodes[e.b].adj.push(e); }
  // chains: runs of edges through nodes of degree 2 with the same width and level
  const chains = [];
  const seen = new Set();
  const same = (e, f) => e.deck === f.deck && Math.abs(e.hw - f.hw) < 60;
  for (const e0 of edges.values()) {
    if (seen.has(e0)) continue;
    seen.add(e0);
    const ids = [e0.a, e0.b];
    for (const dir of [1, 0]) {
      for (;;) {
        const end = dir ? ids[ids.length - 1] : ids[0], prev = dir ? ids[ids.length - 2] : ids[1];
        const n = nodes[end];
        if (n.adj.length !== 2) break;
        const f = n.adj.find((x) => !seen.has(x));
        if (!f || !same(f, e0)) break;
        const nxt = f.a === end ? f.b : f.a;
        if (nxt === prev) break;
        seen.add(f);
        if (dir) ids.push(nxt); else ids.unshift(nxt);
        if (nxt === (dir ? ids[0] : ids[ids.length - 1])) break; // (a loop)
      }
    }
    chains.push({ ids, hw: e0.hw, deck: e0.deck });
  }
  // each chain's kind and its direction against the mapped way's (the OSM order: a one-way street's direction)
  const osm = ctx.osm || osmRoads(ctx);
  const ogrid = grid(1024);
  for (const r of osm) for (let k = 0; k + 1 < r.pts.length; k++) {
    const a = r.pts[k], b = r.pts[k + 1];
    ogrid.add(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), [a[0], a[1], b[0], b[1], r.kind]);
  }
  const kinds = new Map();
  for (const c of chains) {
    let best = -1, e = 0;
    for (let k = 0; k + 1 < c.ids.length; k++) { const p = nodes[c.ids[k]], q = nodes[c.ids[k + 1]], l = Math.hypot(q.x - p.x, q.z - p.z); if (l > best) { best = l; e = k; } }
    const p = nodes[c.ids[e]], q = nodes[c.ids[e + 1]], mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2;
    let bd = 60 * 60, hit = null;
    ogrid.near(mx, mz, 60, (o) => { const [d2] = segDist2(mx, mz, o[0], o[1], o[2], o[3]); if (d2 < bd) { bd = d2; hit = o; } });
    c.kind = hit ? hit[4] : '';
    c.fwd = hit ? (q.x - p.x) * (hit[2] - hit[0]) + (q.z - p.z) * (hit[3] - hit[1]) >= 0 : true;
    kinds.set(c.kind, (kinds.get(c.kind) || 0) + 1);
  }
  // sidewalks: streets (not service lanes, motorways, ramps); cars: not on service lanes; unmatched pieces by width
  const walkable = (c) => !c.deck && (c.kind ? !NO_WALK.test(c.kind) && c.hw >= 150 : c.hw >= 225);
  const drivable = (c) => (c.kind ? !/^service$/.test(c.kind) && c.hw >= 150 : c.hw >= 275);

  // the carriageways (ground roads) for the "inside a road" test
  const rgrid = grid(2048);
  chains.forEach((c, ci) => {
    if (c.deck) return;
    for (let k = 0; k + 1 < c.ids.length; k++) {
      const p = nodes[c.ids[k]], q = nodes[c.ids[k + 1]];
      rgrid.add(Math.min(p.x, q.x) - c.hw, Math.min(p.z, q.z) - c.hw, Math.max(p.x, q.x) + c.hw, Math.max(p.z, q.z) + c.hw, { ax: p.x, az: p.z, bx: q.x, bz: q.z, hw: c.hw, ci });
    }
  });
  // in a carriageway (not chain `own`): margin m inside its edge
  const inRoad = (x, z, own, m) => rgrid.near(x, z, 0, (s) => s.ci !== own && segDist2(x, z, s.ax, s.az, s.bx, s.bz)[0] < (s.hw - m) * (s.hw - m) && s.hw > m);

  // ---- driving ways
  const ways = []; // { x0, z0, y0, x1, z1, y1, flags, lane, spread }
  let driveWays = 0, driveDropped = 0;
  for (const c of chains) {
    if (!drivable(c)) continue;
    // (a one-lane street: one way, in the mapped direction, in the middle)
    const one = c.hw < 240;
    const lane = one ? 0 : clamp(c.hw * 0.45, 130, 260);
    let pts = c.ids.map((id) => [nodes[id].x, nodes[id].z, id]);
    pts = simplify(pts, 50);
    // pieces of at most MAX_WAY (points between nodes: y from the ground or the deck)
    const yOf = (p, q, t) => (c.deck ? nodes[p[2]].y + (nodes[q[2]].y - nodes[p[2]].y) * t : null);
    for (let k = 0; k + 1 < pts.length; k++) {
      const p = pts[k], q = pts[k + 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1) continue;
      const n = Math.ceil(len / MAX_WAY), ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
      for (let s = 0; s < n; s++) {
        const t0_ = s / n, t1_ = (s + 1) / n;
        const ax = s === 0 ? p[0] : p[0] + (q[0] - p[0]) * t0_, az = s === 0 ? p[1] : p[1] + (q[1] - p[1]) * t0_;
        const bx = s === n - 1 ? q[0] : p[0] + (q[0] - p[0]) * t1_, bz = s === n - 1 ? q[1] : p[1] + (q[1] - p[1]) * t1_;
        // both lanes clear (a car is ~1.9 m wide)
        let ok = true;
        const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 200));
        for (let j = 0; j <= m && ok; j++) {
          const x = ax + ((bx - ax) * j) / m, z = az + ((bz - az) * j) / m;
          for (const sd of [1, -1]) {
            const lx = x - uz * lane * sd, lz = z + ux * lane * sd;
            if ((!c.deck && wet(lx, lz)) || inBuilding(lx, lz, 100)) { ok = false; break; }
          }
        }
        if (!ok) { driveDropped++; continue; }
        const y0 = c.deck ? yOf(p, q, t0_) : (s === 0 ? nodes[p[2]].y : groundY(ax, az)) + 3;
        const y1 = c.deck ? yOf(p, q, t1_) : (s === n - 1 ? nodes[q[2]].y : groundY(bx, bz)) + 3;
        if (one && !c.fwd) ways.push({ x0: bx, z0: bz, y0: y1, x1: ax, z1: az, y1: y0, flags: WAY.DRIVE | WAY.ONEWAY, lane, spread: 0 });
        else ways.push({ x0: ax, z0: az, y0, x1: bx, z1: bz, y1, flags: WAY.DRIVE | (one ? WAY.ONEWAY : 0), lane, spread: 0 });
        driveWays++;
      }
    }
  }

  // ---- walking: the offset lines (the sidewalk middles) of every ground road wide enough to have sidewalks
  const lines = []; // { pts: [[x, z]], ci }
  chains.forEach((c, ci) => {
    if (!walkable(c)) return;
    const P = simplify(c.ids.map((id) => [nodes[id].x, nodes[id].z]), 40);
    if (P.length < 2) return;
    const d = c.hw + 175;
    const nrm = []; // per segment unit normal (left of travel: (-uz, ux))
    for (let k = 0; k + 1 < P.length; k++) { const dx = P[k + 1][0] - P[k][0], dz = P[k + 1][1] - P[k][1], l = Math.hypot(dx, dz) || 1; nrm.push([-dz / l, dx / l]); }
    for (const side of [1, -1]) {
      const pts = P.map((p, k) => {
        const a = nrm[Math.max(0, k - 1)], b = nrm[Math.min(nrm.length - 1, k)];
        let mx = a[0] + b[0], mz = a[1] + b[1];
        const ml = Math.hypot(mx, mz);
        if (ml < 0.3) { mx = b[0]; mz = b[1]; } else { mx /= ml; mz /= ml; }
        const cosH = mx * b[0] + mz * b[1];
        const o = Math.min(2, 1 / Math.max(0.5, cosH)) * d * side;
        return [p[0] + mx * o, p[1] + mz * o];
      });
      lines.push({ pts, ci });
    }
  });
  // the segments, split where they cross (a shared point object for both)
  const segs = [];
  for (const [li, l] of lines.entries()) for (let k = 0; k + 1 < l.pts.length; k++) segs.push({ a: l.pts[k], b: l.pts[k + 1], li, k, ci: l.ci, cuts: [] });
  const sgrid = grid(2048);
  segs.forEach((s, si) => sgrid.add(Math.min(s.a[0], s.b[0]), Math.min(s.a[1], s.b[1]), Math.max(s.a[0], s.b[0]), Math.max(s.a[1], s.b[1]), si));
  let crossings = 0;
  const done = new Set();
  segs.forEach((s, si) => {
    const mx = (s.a[0] + s.b[0]) / 2, mz = (s.a[1] + s.b[1]) / 2, r = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) / 2 + 1;
    sgrid.near(mx, mz, r, (oi) => {
      if (oi <= si) return;
      const o = segs[oi];
      if (o.li === s.li && Math.abs(o.k - s.k) <= 1) return;
      const key = si * 1e7 + oi;
      if (done.has(key)) return;
      done.add(key);
      const tu = cross(s.a[0], s.a[1], s.b[0], s.b[1], o.a[0], o.a[1], o.b[0], o.b[1]);
      if (!tu) return;
      const p = [s.a[0] + (s.b[0] - s.a[0]) * tu[0], s.a[1] + (s.b[1] - s.a[1]) * tu[0]];
      s.cuts.push([tu[0], p]); o.cuts.push([tu[1], p]);
      crossings++;
    });
  });
  // atoms (between cuts), cut where they are not clear (buildings, water)
  const STEP = 80;
  const clearAt = (x, z) => !wet(x, z) && !inBuilding(x, z, 60) && !inCore(x, z);
  let atoms = []; // { a, b, ci }
  for (const s of segs) {
    s.cuts.sort((p, q) => p[0] - q[0]);
    const stops = [[0, s.a], ...s.cuts, [1, s.b]];
    for (let k = 0; k + 1 < stops.length; k++) {
      const [ta, pa] = stops[k], [tb, pb] = stops[k + 1];
      const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      if (len < 1) continue;
      const n = Math.max(1, Math.ceil(len / STEP));
      const at = (m) => (m === 0 ? pa : m === n ? pb : [pa[0] + ((pb[0] - pa[0]) * m) / n, pa[1] + ((pb[1] - pa[1]) * m) / n]);
      let m0 = -1;
      for (let m = 0; m <= n + 1; m++) {
        const ok = m <= n && clearAt(...at(m).slice(0, 2));
        if (ok && m0 < 0) m0 = m;
        if (!ok && m0 >= 0) {
          if (m - 1 > m0) atoms.push({ a: at(m0), b: at(m - 1), ci: s.ci });
          m0 = -1;
        }
      }
    }
  }
  // snap ends within 40 units to one point (the base joins ends within 40: make them exact)
  const pgrid = new Map();
  const canon = (p) => {
    const i = Math.floor(p[0] / 64), j = Math.floor(p[1] / 64);
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const l = pgrid.get(nkey(a, b));
      if (l) for (const q of l) if (Math.abs(q[0] - p[0]) < 40 && Math.abs(q[1] - p[1]) < 40) return q;
    }
    const q = [p[0], p[1]];
    const k = nkey(i, j);
    if (!pgrid.has(k)) pgrid.set(k, []);
    pgrid.get(k).push(q);
    return q;
  };
  for (const at of atoms) { at.a = canon(at.a); at.b = canon(at.b); }
  atoms = atoms.filter((at) => at.a !== at.b);
  // drop stubs in carriageways and pieces running inside one (both again as long as something goes)
  const degree = () => { const d = new Map(); for (const at of atoms) { d.set(at.a, (d.get(at.a) || 0) + 1); d.set(at.b, (d.get(at.b) || 0) + 1); } return d; };
  let stubs = 0;
  for (let pass = 0; pass < 4; pass++) {
    const deg = degree();
    const before = atoms.length;
    atoms = atoms.filter((at) => {
      const len = Math.hypot(at.b[0] - at.a[0], at.b[1] - at.a[1]);
      const loose = deg.get(at.a) === 1 || deg.get(at.b) === 1;
      const mx = (at.a[0] + at.b[0]) / 2, mz = (at.a[1] + at.b[1]) / 2;
      const inside = inRoad(mx, mz, at.ci, 30);
      if (inside && (loose || len > 3000)) return false;
      if (loose && len < 500) return false;
      return true;
    });
    stubs += before - atoms.length;
    if (atoms.length === before) break;
  }
  // loose ends close together: joined when the way between is clear
  let joins = 0;
  {
    const deg = degree();
    const loose = [...deg].filter(([, n]) => n === 1).map(([p]) => p);
    const lgrid = grid(1024);
    loose.forEach((p) => lgrid.add(p[0], p[1], p[0], p[1], p));
    const used = new Set();
    for (const p of loose) {
      if (used.has(p)) continue;
      let best = null, bd = 1200;
      lgrid.near(p[0], p[1], 1200, (q) => {
        if (q === p || used.has(q)) return;
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d < bd) { bd = d; best = q; }
      });
      if (!best) continue;
      const n = Math.max(1, Math.ceil(bd / STEP));
      let ok = true;
      for (let m = 1; m < n && ok; m++) ok = clearAt(p[0] + ((best[0] - p[0]) * m) / n, p[1] + ((best[1] - p[1]) * m) / n);
      if (!ok) continue;
      used.add(p); used.add(best);
      atoms.push({ a: p, b: best, ci: -1 });
      joins++;
    }
  }
  // merge atoms into chains through points of degree 2 (straight on), simplify, cut to MAX_WAY
  let walkWays = 0;
  {
    const adj = new Map();
    for (const at of atoms) { for (const p of [at.a, at.b]) { if (!adj.has(p)) adj.set(p, []); } adj.get(at.a).push(at); adj.get(at.b).push(at); }
    const used = new Set();
    const other = (at, p) => (at.a === p ? at.b : at.a);
    const emit = (pts) => {
      const sp = simplify(pts, 25);
      for (let k = 0; k + 1 < sp.length; k++) {
        const p = sp[k], q = sp[k + 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const n = Math.max(1, Math.ceil(len / MAX_WAY));
        let prev = p;
        for (let s = 1; s <= n; s++) {
          const nx = s === n ? q : [p[0] + ((q[0] - p[0]) * s) / n, p[1] + ((q[1] - p[1]) * s) / n];
          ways.push({ x0: prev[0], z0: prev[1], y0: groundY(prev[0], prev[1]) + 3, x1: nx[0], z1: nx[1], y1: groundY(nx[0], nx[1]) + 3, flags: WAY.WALK_C, lane: 0, spread: 56 });
          walkWays++;
          prev = nx;
        }
      }
    };
    for (const at of atoms) {
      if (used.has(at)) continue;
      used.add(at);
      const pts = [at.a, at.b];
      for (const fwd of [true, false]) {
        for (;;) {
          const end = fwd ? pts[pts.length - 1] : pts[0];
          const l = adj.get(end);
          if (l.length !== 2) break;
          const nx = l.find((x) => !used.has(x));
          if (!nx) break;
          used.add(nx);
          const p = other(nx, end);
          if (fwd) pts.push(p); else pts.unshift(p);
          if (p === (fwd ? pts[0] : pts[pts.length - 1])) break;
        }
      }
      emit(pts);
    }
  }

  // ---- spots: chat places and pigeons along the sidewalks, gulls over open water
  const spots = [];
  let along = 0, flockAlong = 0;
  for (const w of ways) {
    if (!(w.flags & WAY.WALK_C)) continue;
    const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
    along += len; flockAlong += len;
    if (len < 800) continue;
    const mx = (w.x0 + w.x1) / 2, mz = (w.z0 + w.z1) / 2;
    if (along > 25000 && !inBuilding(mx, mz, 150) && !inRoad(mx, mz, -2, -40)) {
      spots.push({ x: mx, z: mz, y: groundY(mx, mz) + 3, kind: SPOT.CHAT, yaw: 0 });
      along = 0;
    } else if (flockAlong > 60000 && !inBuilding(mx, mz, 200) && !inRoad(mx, mz, -2, -40)) {
      spots.push({ x: mx, z: mz, y: groundY(mx, mz) + 3, kind: SPOT.FLOCK, yaw: 0 });
      flockAlong = 0;
    }
  }
  for (const reg of regions) {
    if (!reg || reg.i % 3 || reg.j % 3) continue;
    let n = 0;
    for (const m of reg.waterMask) for (let b = 0; b < 8; b++) n += (m >> b) & 1;
    if (n < 48 || ![[0, 0], [1200, 0], [-1200, 0], [0, 1200], [0, -1200]].every(([dx, dz]) => wet(reg.cx + dx, reg.cz + dz))) continue;
    spots.push({ x: reg.cx, z: reg.cz, y: reg.waterY, kind: SPOT.WATER, yaw: 0 });
  }

  log(`cwlife: road kinds ${[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k || '?'} ${n}`).join(', ')}`);
  const stats = { nodes: nodes.length, edges: edges.size, chains: chains.length, buildings: nB, lines: lines.length, crossings, stubs, joins, driveWays, driveDropped, walkWays, spots: spots.length, ms: Date.now() - t0 };
  log(`cwlife: ${walkWays} walking ways (${lines.length} sidewalk lines, ${crossings} crossings, ${stubs} stubs dropped, ${joins} joins), ${driveWays} driving ways (${driveDropped} blocked), ${spots.length} spots (${stats.ms} ms)`);
  return { ways, spots, stats };
}

// ---- the block ---------------------------------------------------------------------------------------------------
// head (CWLIFE_HEAD = 0x20 bytes): 'E64P', u16 version (1), u16 nx, nz (the big grid), u16 pad, u32 maxBytes (the
// biggest block expanded, a multiple of 16: the base's slot buffers), u32 table (its offset from the head), u16
// maxPacked (the biggest packed block, bytes), u8 people, cars, flags (bit 0: no cars), folk, warmth, garb, pad[4].
// table: u32 [nz * nx]: a region's packed block, offset from the head (2-aligned; 0 = none).
// a packed block: u8 nPts, nWays, nSpots, pad; s16 pts[nPts][3] (x, z, y; region-centre-local); u8 ways[nWays][4]
// (point a, point b, flags, lane (driving) or spread (walking) in units / 8); E64Spot[nSpots] (8 bytes). The base
// expands it into the E64LifeBlockHead + E64Way[] + E64Spot[] the core's blocks hold (LF2), so the rest of the life
// code cannot tell the two apart.
export function packBlock(ways, spots, ox, oz) {
  const pts = [], pidx = new Map();
  const pt = (x, z, y) => {
    const X = s16(x - ox), Z = s16(z - oz), k = `${X},${Z}`;
    if (pidx.has(k)) return pidx.get(k);
    pts.push([X, Z, s16(y)]); pidx.set(k, pts.length - 1);
    return pts.length - 1;
  };
  const wl = ways.map((w) => [pt(w.x0, w.z0, w.y0), pt(w.x1, w.z1, w.y1), w.flags, clamp(Math.round((w.flags & WAY.DRIVE ? w.lane : w.spread) / 8), 0, 255)]);
  const n = 4 + pts.length * 6 + wl.length * 4 + spots.length * 8;
  const b = new Uint8Array(n), dv = new DataView(b.buffer);
  b[0] = Math.min(pts.length, 255); b[1] = Math.min(wl.length, 255); b[2] = Math.min(spots.length, 255);
  let at = 4;
  for (const p of pts) { dv.setInt16(at, p[0]); dv.setInt16(at + 2, p[1]); dv.setInt16(at + 4, p[2]); at += 6; }
  for (const w of wl) { b[at] = w[0]; b[at + 1] = w[1]; b[at + 2] = w[2]; b[at + 3] = w[3]; at += 4; }
  const yaw8 = (a) => ((Math.round((a / (2 * Math.PI)) * 256) % 256) + 256) % 256;
  for (const s of spots) { dv.setInt16(at, s16(s.x - ox)); dv.setInt16(at + 2, s16(s.y)); dv.setInt16(at + 4, s16(s.z - oz)); b[at + 6] = s.kind; b[at + 7] = yaw8(s.yaw || 0); at += 8; }
  return { bytes: b, expanded: (16 + ways.length * 16 + spots.length * 8 + 15) & ~15, pts: pts.length, ways: wl.length, spots: spots.length };
}

// the base's expansion of a packed block (e64_life.c expand_block), for the tests: -> { ways, spots } block-local
export function unpackBlock(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const np = b[0], nw = b[1], ns = b[2];
  const P = [];
  let at = 4;
  for (let k = 0; k < np; k++, at += 6) P.push([dv.getInt16(at), dv.getInt16(at + 2), dv.getInt16(at + 4)]);
  const ways = [];
  for (let k = 0; k < nw; k++, at += 4) {
    const a = P[b[at]], c = P[b[at + 1]], fl = b[at + 2], v = b[at + 3];
    ways.push({ x0: a[0], z0: a[1], y0: a[2], x1: c[0], z1: c[1], y1: c[2], flags: fl, lane: fl & WAY.DRIVE ? v : 0, side: 0, spread: fl & WAY.DRIVE ? 0 : v });
  }
  const spots = [];
  for (let k = 0; k < ns; k++, at += 8) spots.push({ x: dv.getInt16(at), y: dv.getInt16(at + 2), z: dv.getInt16(at + 4), kind: b[at + 6], yaw: b[at + 7] });
  return { ways, spots };
}

export function buildCwLife(ctx) {
  const { regions, NX, NZ, X0, Z0, R, log = () => {} } = ctx;
  const M = cwLifeModel(ctx);
  // per region: the ways whose middle is in it, the spots in it
  const per = new Map();
  const slot = (x, z) => {
    const i = Math.floor((x - X0) / R), j = Math.floor((z - Z0) / R);
    if (i < 0 || j < 0 || i >= NX || j >= NZ || !regions[j * NX + i]) return null;
    const k = j * NX + i;
    if (!per.has(k)) per.set(k, { ways: [], spots: [] });
    return per.get(k);
  };
  for (const w of M.ways) { const s = slot((w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2); if (s) s.ways.push(w); }
  for (const p of M.spots) { const s = slot(p.x, p.z); if (s) s.spots.push(p); }
  // pack (a block over the cap or 255 points loses its shortest walking ways, then spots)
  const blocks = new Map();
  let maxBytes = 16, maxPacked = 16, trimmed = 0, total = 0, nWays = 0;
  for (const [k, s] of per) {
    const reg = regions[k];
    let p = packBlock(s.ways, s.spots, reg.cx, reg.cz);
    while (p.expanded > BLOCK_CAP || p.pts > 255 || p.ways > 255 || p.spots > 255) {
      if (s.spots.length > 4) s.spots.length -= 1;
      else {
        let mi = -1, ml = Infinity;
        s.ways.forEach((w, q) => { const l = Math.hypot(w.x1 - w.x0, w.z1 - w.z0) + (w.flags & WAY.DRIVE ? 1e6 : 0); if (l < ml) { ml = l; mi = q; } });
        s.ways.splice(mi, 1);
      }
      trimmed++;
      p = packBlock(s.ways, s.spots, reg.cx, reg.cz);
    }
    if (!s.ways.length && !s.spots.length) continue;
    blocks.set(k, p.bytes);
    maxBytes = Math.max(maxBytes, p.expanded);
    maxPacked = Math.max(maxPacked, p.bytes.length);
    total += p.bytes.length;
    nWays += s.ways.length;
  }
  // the people's looks: the area's skin and hair mixes and the climate's clothes (life.js does the same for the core)
  let folk = 0, warmth = 0, garb = 0;
  try {
    const scene = ctx.tiles && ctx.tiles.length ? ctx.tiles[0].scene : null;
    if (scene) { const RG = regionOf(scene), C = RG.climate || {}; ({ folk, garb } = looksOf(RG)); warmth = C.temp > 20 ? 1 : C.temp < 7 ? 2 : 0; }
  } catch (e) { /* (the mixed defaults) */ }
  // layout (zeros after the last block: the base reads maxPacked bytes from a 16-aligned address before the block)
  const tableAt = CWLIFE_HEAD, dataAt = (tableAt + 4 * NX * NZ + 15) & ~15;
  const out = new Uint8Array((dataAt + total + maxPacked + 32 + 15) & ~15), dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode(CWLIFE_MAGIC), 0);
  dv.setUint16(4, LIFE_VERSION); dv.setUint16(6, NX); dv.setUint16(8, NZ);
  dv.setUint32(12, maxBytes); dv.setUint32(16, tableAt); dv.setUint16(20, maxPacked);
  out[22] = 0; out[23] = 0; out[24] = 0; out[25] = folk; out[26] = warmth; out[27] = garb;
  let at = dataAt;
  for (const k of [...blocks.keys()].sort((a, b) => a - b)) {
    const b = blocks.get(k);
    dv.setUint32(tableAt + 4 * k, at);
    out.set(b, at);
    at += b.length;
  }
  log(`cwlife: ${blocks.size} region blocks, ${nWays} ways, ${(out.length / 1024).toFixed(0)} KB (table ${(4 * NX * NZ / 1024).toFixed(0)} KB), biggest ${maxPacked} B packed / ${maxBytes} B in RAM${trimmed ? `, ${trimmed} trims` : ''}`);
  ctx.cwLifeStats = { ...M.stats, blocks: blocks.size, ways: nWays, bytes: out.length, maxBytes, maxPacked, trimmed, folk, warmth, garb };
  return out;
}
