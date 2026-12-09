// The ground: tiles (one texture each) over the level, every tile meshed by an adaptive quadtree
// (flat ground stays coarse, slopes and lake shores get finer), 2:1 balanced and stitched with the
// neighbours' edge midpoints, so there are no cracks and no T-junctions. The same triangles are drawn
// and used for collision.

// tiling: nx x nz tiles over W x H units (centred), tile boundaries on integer units
export function makeTiles(W, H, nx, nz) {
  const xs = [], zs = [];
  for (let i = 0; i <= nx; i++) xs.push(Math.round(-W / 2 + (i * W) / nx));
  for (let j = 0; j <= nz; j++) zs.push(Math.round(-H / 2 + (j * H) / nz));
  const tiles = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    tiles.push({ i, j, x0: xs[i], x1: xs[i + 1], z0: zs[j], z1: zs[j + 1], tris: [] });
  }
  return { nx, nz, xs, zs, tiles, at: (i, j) => tiles[j * nx + i] };
}

const mid = (a, b) => Math.floor((a + b) / 2);

// height(x, z) -> units. opts: tol (max vertical error, units), minCell (units).
// Fills tile.tris with [[x,y,z],[x,y,z],[x,y,z]] (counter-clockwise from above in x/z maths, i.e.
// facing up for SM64's normal formula -- checked by orientUp). -> { tris, leaves }
export function meshTerrain(tiling, height, { tol = 8, minCell = 48, sampleStep = 64, hidden = null } = {}) {
  const hcache = new Map();
  const H = (x, z) => {
    const k = x * 1048576 + z; // (a 1:1 world spans more than 65536 units: x * 65536 + z made two places share a key, A-004)
    let v = hcache.get(k);
    if (v === undefined) { v = Math.round(height(x, z)); hcache.set(k, v); }
    return v;
  };
  // the error of a cell drawn as two triangles (diagonal x0z0 -> x1z1)
  const cellError = (x0, z0, x1, z1) => {
    const h00 = H(x0, z0), h10 = H(x1, z0), h01 = H(x0, z1), h11 = H(x1, z1);
    const nxs = Math.max(2, Math.min(16, Math.ceil((x1 - x0) / sampleStep))), nzs = Math.max(2, Math.min(16, Math.ceil((z1 - z0) / sampleStep)));
    let err = 0;
    for (let b = 0; b <= nzs; b++) for (let a = 0; a <= nxs; a++) {
      const u = a / nxs, v = b / nzs;
      if (hidden && hidden(x0 + (x1 - x0) * u, z0 + (z1 - z0) * v)) continue; // under a building: nobody sees it
      const approx = u >= v ? h00 + (h10 - h00) * u + (h11 - h10) * v : h00 + (h01 - h00) * v + (h11 - h01) * u;
      const e = Math.abs(height(x0 + (x1 - x0) * u, z0 + (z1 - z0) * v) - approx);
      if (e > err) err = e;
    }
    return err;
  };
  // leaves: Map key "x0,z0,x1,z1" -> cell
  let leaves = [];
  for (const t of tiling.tiles) {
    const tw = t.x1 - t.x0, th = t.z1 - t.z0;
    const kx = Math.max(1, Math.round(tw / th)), kz = Math.max(1, Math.round(th / tw));
    for (let b = 0; b < kz; b++) for (let a = 0; a < kx; a++) {
      const cell = { x0: Math.round(t.x0 + (a * tw) / kx), x1: Math.round(t.x0 + ((a + 1) * tw) / kx), z0: Math.round(t.z0 + (b * th) / kz), z1: Math.round(t.z0 + ((b + 1) * th) / kz), tile: t, depth: 0 };
      const stack = [cell];
      while (stack.length) {
        const c = stack.pop();
        const big = Math.max(c.x1 - c.x0, c.z1 - c.z0);
        if (big > minCell * 2 - 1 && c.depth < 10 && cellError(c.x0, c.z0, c.x1, c.z1) > tol) stack.push(...split(c));
        else leaves.push(c);
      }
    }
  }
  // 2:1 balance: a leaf whose edge has a neighbour corner at a quarter point gets split
  for (let pass = 0; pass < 12; pass++) {
    const corners = new Set();
    for (const c of leaves) { corners.add(`${c.x0},${c.z0}`); corners.add(`${c.x1},${c.z0}`); corners.add(`${c.x0},${c.z1}`); corners.add(`${c.x1},${c.z1}`); }
    const next = [];
    let changed = 0;
    for (const c of leaves) {
      const mx = mid(c.x0, c.x1), mz = mid(c.z0, c.z1);
      const q = [mid(c.x0, mx), mid(mx, c.x1)], r = [mid(c.z0, mz), mid(mz, c.z1)];
      let need = false;
      for (const x of q) if (corners.has(`${x},${c.z0}`) || corners.has(`${x},${c.z1}`)) need = true;
      for (const z of r) if (corners.has(`${c.x0},${z}`) || corners.has(`${c.x1},${z}`)) need = true;
      if (need && c.x1 - c.x0 >= 4 && c.z1 - c.z0 >= 4) { next.push(...split(c)); changed++; } else next.push(c);
    }
    leaves = next;
    if (!changed) break;
  }
  const corners = new Set();
  for (const c of leaves) { corners.add(`${c.x0},${c.z0}`); corners.add(`${c.x1},${c.z0}`); corners.add(`${c.x0},${c.z1}`); corners.add(`${c.x1},${c.z1}`); }
  let ntris = 0;
  for (const c of leaves) {
    const mx = mid(c.x0, c.x1), mz = mid(c.z0, c.z1);
    // the cell's outline going around (x0,z0) -> (x1,z0) -> (x1,z1) -> (x0,z1) with edge midpoints
    const ring = [[c.x0, c.z0]];
    if (corners.has(`${mx},${c.z0}`)) ring.push([mx, c.z0]);
    ring.push([c.x1, c.z0]);
    if (corners.has(`${c.x1},${mz}`)) ring.push([c.x1, mz]);
    ring.push([c.x1, c.z1]);
    if (corners.has(`${mx},${c.z1}`)) ring.push([mx, c.z1]);
    ring.push([c.x0, c.z1]);
    if (corners.has(`${c.x0},${mz}`)) ring.push([c.x0, mz]);
    const P = (x, z) => [x, H(x, z), z];
    const out = c.tile.tris;
    if (ring.length === 4) {
      // pick the diagonal that follows the ground better
      const d1 = Math.abs(H(c.x0, c.z0) + H(c.x1, c.z1) - 2 * H(mx, mz)), d2 = Math.abs(H(c.x1, c.z0) + H(c.x0, c.z1) - 2 * H(mx, mz));
      if (d1 <= d2) { out.push(up([P(c.x0, c.z0), P(c.x1, c.z0), P(c.x1, c.z1)]), up([P(c.x0, c.z0), P(c.x1, c.z1), P(c.x0, c.z1)])); }
      else { out.push(up([P(c.x0, c.z0), P(c.x1, c.z0), P(c.x0, c.z1)]), up([P(c.x1, c.z0), P(c.x1, c.z1), P(c.x0, c.z1)])); }
      ntris += 2;
    } else {
      const ctr = P(mx, mz);
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        out.push(up([ctr, P(a[0], a[1]), P(b[0], b[1])]));
        ntris++;
      }
    }
  }
  return { tris: ntris, leaves: leaves.length };
}

function split(c) {
  const mx = mid(c.x0, c.x1), mz = mid(c.z0, c.z1), d = c.depth + 1, t = c.tile;
  return [
    { x0: c.x0, z0: c.z0, x1: mx, z1: mz, tile: t, depth: d }, { x0: mx, z0: c.z0, x1: c.x1, z1: mz, tile: t, depth: d },
    { x0: c.x0, z0: mz, x1: mx, z1: c.z1, tile: t, depth: d }, { x0: mx, z0: mz, x1: c.x1, z1: c.z1, tile: t, depth: d },
  ];
}

// SM64's surface normal: (v2 - v1) x (v3 - v2)
export function sm64Normal([a, b, c]) {
  const nx = (b[1] - a[1]) * (c[2] - b[2]) - (b[2] - a[2]) * (c[1] - b[1]);
  const ny = (b[2] - a[2]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[2] - b[2]);
  const nz = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// the triangle wound so its SM64 normal faces `dir` (dot > 0)
export function facing(tri, dir) {
  const n = sm64Normal(tri);
  return n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] >= 0 ? tri : [tri[0], tri[2], tri[1]];
}
const up = (tri) => facing(tri, [0, 1, 0]);
