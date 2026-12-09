// The first view (bug A-003): after the select screen SM64's camera starts behind Mario (his facing yaw) and backs off
// to ~700 units, ~230 over his feet (measured: Little St. James, 3 s in). Trees, bushes, props and dressing have no
// collision, so a camera that starts inside a tree crown stays there: the screen is all leaves and Mario is hidden.
// pickSpawn() tests that corridor -- Mario's body to the camera's resting point -- against the level's own drawn
// triangles (every chunk kind that stands up from the ground: buildings, trees, props, signs, landmarks, dressing) and
// turns the spawn's yaw or moves the spawn (the nearest clear spot, spiralling out) until nothing is in the way.
// (units: the level's; yaw: SM64's, facing = (sin, cos) in (x, z))

// chunk kinds (blob.js CHUNK_KINDS: the part before the first '_') that can stand in the camera's way; the ground,
// water, sky and the far tiers cannot (the camera stays over the floor; far tiers are not drawn up close)
const SOLID = new Set(['b', 'bs', 'bd', 'bt', 'ba', 'bda', 'bm', 'bma', 'p', 'pw', 't', 'ta', 'fo', 'dt', 'sg', 'sga', 'sn', 'sna', 'pk', 'pka', 'car', 'q', 'qd', 'lm', 'lma', 'lmx', 'lmm', 'lmma', 'lmmx']);

// (beside the line of sight a street's facades and a landmark are the view, not in its way: the near wedge only
// counts trees, props, signs, dressing and cars)
const BESIDE_OK = new Set(['b', 'bs', 'bd', 'bt', 'ba', 'bda', 'bm', 'bma', 'lm', 'lma', 'lmx', 'lmm', 'lmma', 'lmmx']);

export const CAMERA = { back: 820, eye: 140, up: 240, step: 40, rBody: 80, rCam: 150, near: 450, spread: 0.45 };

const CELL = 256;

/** the triangles of the solid chunk kinds within `radius` of (cx, cz), in a grid by their x / z box */
export function blockerIndex(chunks, cx, cz, radius) {
  const grid = new Map();
  let n = 0;
  for (const [name, c] of chunks) {
    const kind = String(name).replace(/_.*$/, '');
    if (!SOLID.has(kind)) continue;
    for (const tris of c.groups.values()) {
      for (const t of tris) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const v of t) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); }
        if (x1 < cx - radius || x0 > cx + radius || z1 < cz - radius || z0 > cz + radius) continue;
        const tri = { a: [t[0].x, t[0].y, t[0].z], b: [t[1].x, t[1].y, t[1].z], c: [t[2].x, t[2].y, t[2].z], kind, chunk: name };
        for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
          for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
            const k = `${i},${j}`;
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(tri);
          }
        }
        n++;
      }
    }
  }
  return { grid, n };
}

/** the corridor's sample points: [x, y, z, clearance, wedge] from Mario's body to the camera's resting point, and the near
    part of the view's wedge beside it (within `near` of the camera, out to `spread` x the distance on either side:
    something big close to the lens fills the side of the screen even when Mario stays in sight) */
export function corridor(x, y, z, yaw, cam = CAMERA) {
  const a = (yaw / 65536) * Math.PI * 2;
  const bx = -Math.sin(a), bz = -Math.cos(a);
  const pts = [];
  const n = Math.ceil(cam.back / cam.step);
  for (let k = 0; k <= n; k++) {
    const f = k / n;
    const px = x + bx * cam.back * f, py = y + cam.eye + (cam.up - cam.eye) * f, pz = z + bz * cam.back * f;
    const r = cam.rBody + (cam.rCam - cam.rBody) * f;
    pts.push([px, py, pz, r, false]);
    const s = (1 - f) * cam.back;                   // (how far in front of the camera)
    if (s > 60 && s <= cam.near) {
      for (const side of [-1, 1]) {
        for (const w of [0.5, 1]) {
          const off = side * w * cam.spread * s;
          pts.push([px - bz * off, py, pz + bx * off, r, true]);
        }
      }
    }
  }
  return pts;
}

/** what is in the corridor: [{ kind, chunk, at }] (the first triangle per chunk); extras: objects that are not chunks
    (parked cars): upright cylinders [{ x, z, r, y0, y1, label }] */
export function blockers(index, x, y, z, yaw, cam = CAMERA, extras = []) {
  const hits = new Map();
  for (const [px, py, pz, r, wedge] of corridor(x, y, z, yaw, cam)) {
    for (const e of extras) {
      if (!hits.has(e.label) && Math.hypot(px - e.x, pz - e.z) < e.r + r && py > e.y0 - r && py < e.y1 + r) hits.set(e.label, { kind: 'object', chunk: e.label, at: [Math.round(px), Math.round(py), Math.round(pz)] });
    }
    for (let i = Math.floor((px - r) / CELL); i <= Math.floor((px + r) / CELL); i++) {
      for (let j = Math.floor((pz - r) / CELL); j <= Math.floor((pz + r) / CELL); j++) {
        for (const t of index.grid.get(`${i},${j}`) || []) {
          if (hits.has(t.chunk) || (wedge && BESIDE_OK.has(t.kind))) continue;
          if (pointTriDist2([px, py, pz], t.a, t.b, t.c) < r * r) hits.set(t.chunk, { kind: t.kind, chunk: t.chunk, at: [Math.round(px), Math.round(py), Math.round(pz)] });
        }
      }
    }
  }
  return [...hits.values()];
}

/** a spawn whose first view is clear: the yaw turned first (up to 180 degrees), then the nearest clear spot (spiralling
    out to maxR, with the given yaw or turned); okSpot(x, z) is the old test (not in a building / lake, inside the map).
    -> { x, z, yaw, ok, moved, turn, blockers (at the original spawn), tested } */
export function pickSpawn({ chunks, x, z, yaw, groundY, okSpot, extras = [], maxR = 3000, cam = CAMERA }) {
  const index = blockerIndex(chunks, x, z, maxR + cam.back + 600);
  const before = blockers(index, x, groundY(x, z), z, yaw, cam, extras);
  const turns = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180];
  const yawAt = (d) => (((yaw + Math.round((d / 360) * 65536)) << 16) >> 16);
  let tested = 0;
  for (let r = 0; r <= maxR; r += 60) {
    const steps = r ? Math.max(8, Math.round((2 * Math.PI * r) / 120)) : 1;
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (r && !okSpot(px, pz)) continue;
      const py = groundY(px, pz);
      // of the clear yaws here the one that looks furthest along open ground (a turn costs a little): not a wall
      let best = null;
      for (const d of r ? turns.slice(0, 7) : turns) {
        tested++;
        const w = yawAt(d);
        if (blockers(index, px, py, pz, w, cam, extras).length === 0) {
          const score = Math.min(openAhead(index, px, py, pz, w), 2500) - Math.abs(d) * 4;
          if (!best || score > best.score) best = { x: px, z: pz, yaw: w, turn: d, score };
          if (d === 0 && score >= 2500) break;
        }
      }
      if (best) return { x: best.x, z: best.z, yaw: best.yaw, ok: true, moved: Math.round(r), turn: best.turn, blockers: before, tested, triangles: index.n };
    }
  }
  return { x, z, yaw, ok: false, moved: 0, turn: 0, blockers: before, tested, triangles: index.n };
}

/** how far Mario's facing line runs (at eye height) before it meets a solid triangle (up to 3000 units) */
function openAhead(index, x, y, z, yaw) {
  const a = (yaw / 65536) * Math.PI * 2, fx = Math.sin(a), fz = Math.cos(a);
  for (let d = 100; d <= 3000; d += 100) {
    const px = x + fx * d, py = y + 160, pz = z + fz * d;
    for (const t of index.grid.get(`${Math.floor(px / CELL)},${Math.floor(pz / CELL)}`) || []) {
      if (pointTriDist2([px, py, pz], t.a, t.b, t.c) < 60 * 60) return d;
    }
  }
  return 3000;
}

/** the horizontal distance from (x, z) to the spawn's view corridor (Mario -> the camera's resting point) */
export function corridorDistance(spawn, x, z, cam = CAMERA) {
  const a = (spawn.yaw / 65536) * Math.PI * 2;
  const ex = spawn.x - Math.sin(a) * cam.back, ez = spawn.z - Math.cos(a) * cam.back;
  const dx = ex - spawn.x, dz = ez - spawn.z, l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((x - spawn.x) * dx + (z - spawn.z) * dz) / l2)) : 0;
  return Math.hypot(x - spawn.x - dx * t, z - spawn.z - dz * t);
}

// the squared distance from p to the triangle (a, b, c) (Ericson, Real-Time Collision Detection 5.1.5)
function pointTriDist2(p, a, b, c) {
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  let q;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) q = b;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); q = [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]; } else {
        const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) q = c;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); q = [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]; } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); q = [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w]; } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              q = [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
            }
          }
        }
      }
    }
  }
  const d = sub(p, q);
  return dot(d, d);
}
