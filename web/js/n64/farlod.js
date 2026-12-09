// Far ground LOD (performance): beyond `dist` units the ground of a chunk is drawn by a
// coarser stand-in -- the same terrain meshed again with a bigger tolerance and bigger cells, textured by
// merge x merge ground tiles merged into one tile of the same size (a quarter of the texel density at 4 x 4,
// the chunk's own shared palette, no detail texture). The RSP then gets about a fifth of the ground's
// triangles and a sixteenth of its texture loads in the distance, where the eye can't tell (the fog is
// already thickening there; A/B shots of 2 x 2 and 4 x 4 differ in a few dozen pixels). In ares a texture
// load costs ~9 us of RSP time and a vertex ~0.7 us, so the far ground was 6-9 ms of every roof / overview
// view at 2 x 2 (docs/knowledge/engineering/perf.md).
//
//   addFarGround(model, { dist: 6144, merge: 4 })   // after compileLevel, before encodeBlob (index.js)
//
// Works on the model only: g_* chunks (level.js ground tiles, tileFmt 'ci8s': every tile of a chunk shares one
// palette), model.tiling, model.P.height. Other tile formats are left alone. The near version (g_<c>) gets
// lodFar = dist / 256 and the far one (gf_<c>, kind 'gf') lodNear = the same, over the same box, so they
// hand over at one distance; blob.js gives the far chunk the near chunk's page as altPage.
import { meshTerrain, facing } from './terrain.js';

export function addFarGround(model, { dist = 6144, merge = 4, tolK = 4, minCell = 450, log = () => {} } = {}) {
  const { tiling, P, materials, textures, chunks } = model;
  if (!tiling || !P || !P.height) return null;
  const lod = Math.max(1, Math.min(255, Math.round(dist / 256)));
  // the ground tiles per chunk, with their texture + palette
  const byChunk = new Map();
  for (const c of chunks.values()) {
    if (!c.name.startsWith('g_')) continue;
    for (const [mk, tris] of c.groups) {
      const m = materials.get(mk);
      const k = /^tile_(\d+)_(\d+)$/.exec(mk);
      if (!k || !m || !m.pal) return null; // not the shared-palette CI8 tiles: no far LOD
      const t = tiling.at(Number(k[1]), Number(k[2]));
      const tex = textures.get(m.tex);
      if (!t || !tex || tex.fmt !== 'ci8') return null;
      if (!byChunk.has(c.name)) byChunk.set(c.name, { chunk: c, tiles: [] });
      byChunk.get(c.name).tiles.push({ t, m, tex, tris });
    }
  }
  if (!byChunk.size) return null;
  const W = textures.get(byChunk.values().next().value.tiles[0].m.tex).w, H = textures.get(byChunk.values().next().value.tiles[0].m.tex).h;
  let farTris = 0, nearTris = 0, farTiles = 0, nearTiles = 0, skirtTris = 0, skirtMax = 0;
  const tolFine = model.stats.terrainTol || 40;
  // every near tile's texels by its place, for a far texel whose samples reach past its group (the border texels:
  // those sample the line itself, like the neighbour's -- falling back to the group's first tile drew a band of
  // other colours along every far tile's edge, A-004)
  const palCache = new Map(), byTile = new Map();
  const palOf = (label) => { if (!palCache.has(label)) palCache.set(label, decodePalette(textures.get(label).bytes)); return palCache.get(label); };
  for (const { tiles } of byChunk.values()) for (const x of tiles) byTile.set(x.t.i * 65536 + x.t.j, x);
  const idx = (vs, v) => { let lo = 0, hi = vs.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (vs[m] <= v) lo = m; else hi = m - 1; } return lo; };
  // a far texel averages the merge x merge near texels it covers
  const SUB = Array.from({ length: merge }, (_, k) => (k + 0.5) / merge - 0.5), NS = merge * merge;
  for (const { chunk, tiles } of byChunk.values()) {
    nearTiles += tiles.length;
    for (const x of tiles) nearTris += x.tris.length;
    const pal = textures.get(tiles[0].m.pal);
    if (!pal || tiles.some((x) => x.m.pal !== tiles[0].m.pal)) continue;
    const palRGB = decodePalette(pal.bytes);
    // vertex colours of the near ground: the nearest near vertex's (slope light)
    const vmap = new Map();
    const CELLV = 256;
    for (const x of tiles) for (const tri of x.tris) for (const v of tri) {
      const key = `${Math.floor(v.x / CELLV)},${Math.floor(v.z / CELLV)}`;
      if (!vmap.has(key)) vmap.set(key, []);
      vmap.get(key).push(v);
    }
    const colourAt = (x, z) => {
      let best = null, bd = Infinity;
      const cx = Math.floor(x / CELLV), cz = Math.floor(z / CELLV);
      for (let r = 0; r <= 2 && !best; r++) {
        for (let a = cx - r; a <= cx + r; a++) for (let b = cz - r; b <= cz + r; b++) {
          for (const v of vmap.get(`${a},${b}`) || []) { const d = (v.x - x) ** 2 + (v.z - z) ** 2; if (d < bd) { bd = d; best = v; } }
        }
      }
      return best ? [best.r, best.g, best.b] : [255, 255, 255];
    };
    // merge x merge groups of tiles (by tile index, inside this chunk)
    const groups = new Map();
    for (const x of tiles) {
      const key = `${Math.floor(x.t.i / merge)}_${Math.floor(x.t.j / merge)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(x);
    }
    const far = { name: `gf_${chunk.name.slice(2)}`, layer: chunk.layer, lodFar: chunk.lodFar || 0, lodNear: lod, groups: new Map() };
    let shared = true; // (every group one tile: the far chunk draws with the near tiles' textures)
    for (const [gkey, list] of groups) {
      const x0 = Math.min(...list.map((x) => x.t.x0)), x1 = Math.max(...list.map((x) => x.t.x1));
      const z0 = Math.min(...list.map((x) => x.t.z0)), z1 = Math.max(...list.map((x) => x.t.z1));
      // a group of one tile (tiles as big as a chunk: a world's coarse ground) draws with the tile's own texture:
      // a blurred copy at the same size cost ROM (~5 MB of a 1.2 km world) for nothing
      const mkTex = () => {
        // the merged texture: each far texel = the mean colour of the near texels it covers, mapped back to the
        // chunk's palette (the nearest of its entries)
        const bytes = new Uint8Array(W * H);
        const near = (px, pz) => {
          let x = list.find((q) => px >= q.t.x0 && px <= q.t.x1 && pz >= q.t.z0 && pz <= q.t.z1);
          let pr = palRGB;
          if (!x) {
            // (past the group: the neighbouring tile, with its own palette; none there: the nearest point of the group)
            const o = byTile.get(idx(tiling.xs, px) * 65536 + idx(tiling.zs, pz));
            if (o && px >= o.t.x0 && px <= o.t.x1 && pz >= o.t.z0 && pz <= o.t.z1 && textures.get(o.m.pal)) { x = o; pr = palOf(o.m.pal); }
            else {
              px = Math.max(x0, Math.min(x1, px)); pz = Math.max(z0, Math.min(z1, pz));
              x = list.find((q) => px >= q.t.x0 && px <= q.t.x1 && pz >= q.t.z0 && pz <= q.t.z1) || list[0];
            }
          }
          const u = Math.max(0, Math.min(W - 1, Math.round(((px - x.t.x0) / (x.t.x1 - x.t.x0)) * (W - 1))));
          const v = Math.max(0, Math.min(H - 1, Math.round(((pz - x.t.z0) / (x.t.z1 - x.t.z0)) * (H - 1))));
          return pr[x.tex.bytes[v * W + u]];
        };
        const sx = (x1 - x0) / (W - 1), sz = (z1 - z0) / (H - 1);
        for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
          const px = x0 + u * sx, pz = z0 + v * sz;
          let r = 0, g = 0, b = 0;
          for (const du of SUB) for (const dv of SUB) {
            const c = near(px + du * sx, pz + dv * sz); r += c[0]; g += c[1]; b += c[2];
          }
          bytes[v * W + u] = nearestEntry(palRGB, r / NS, g / NS, b / NS);
        }
        const label = `gft_${chunk.name.slice(2)}_${gkey}`;
        textures.set(label, { fmt: 'ci8', w: W, h: H, bytes });
        return label;
      };
      const label = list.length === 1 ? list[0].m.tex : mkTex();
      if (list.length !== 1) shared = false;
      const mk = `ftile_${chunk.name.slice(2)}_${gkey}`;
      if (!materials.has(mk)) materials.set(mk, { key: mk, tex: label, pal: list[0].m.pal, layer: list[0].m.layer, combine: 'TEX_SHADE', cms: 2, cmt: 2, cull: true });
      // the coarse mesh of this far tile
      const tile = { x0, x1, z0, z1, tris: [] };
      const near0 = list[0].tris.length ? list[0].tris[0][0] : null;
      meshTerrain({ tiles: [tile] }, P.height, { tol: (model.stats.terrainTol || 40) * tolK, minCell, sampleStep: 150 });
      const tris = [];
      const vert = ([x, y, z]) => {
        const [r, g, b] = colourAt(x, z);
        return { x, y, z, s: ((x - x0) / (x1 - x0)) * (W - 1), t: ((z - z0) / (z1 - z0)) * (H - 1), r, g, b, a: near0 ? near0.a : 255 };
      };
      for (const tri of tile.tris) tris.push(tri.map(vert));
      // skirts: a far tile meets its neighbours -- another far tile (meshed on its own) or the near ground of a place
      // still on its near tier -- with edges of other vertices, so on a slope the two edges part by up to both
      // tolerances and the sky shows through the crack. Each edge segment whose coarse line leaves the terrain hangs a
      // strip down (facing out, so it is seen from the neighbour's side: where this edge is the higher one), as deep
      // as the coarse error there plus the near mesh's tolerance; flat ground (both meshes exact) gets none.
      const sk = skirts(tile, P.height, tolFine);
      for (const [a, b, d, out] of sk) {
        const A = vert(a), B = vert(b), A2 = { ...A, y: A.y - d }, B2 = { ...B, y: B.y - d };
        for (const q of [[A, B, B2], [A, B2, A2]]) {
          const pts = q.map((v) => [v.x, v.y, v.z]);
          tris.push(facing(pts, out) === pts ? q : [q[0], q[2], q[1]]);
        }
        skirtTris += 2;
        skirtMax = Math.max(skirtMax, d);
      }
      far.groups.set(mk, tris);
      farTris += tris.length;
      farTiles++;
    }
    chunk.lodFar = lod;
    if (shared) chunk.pageBand = far.pageBand = 'ground'; // (one page for both: the textures once)
    chunks.set(far.name, far);
  }
  const st = { farGroundSkirtTris: skirtTris, farGroundSkirtMax: skirtMax, farGroundTris: farTris, farGroundTiles: farTiles, nearGroundTris: nearTris, nearGroundTiles: nearTiles, farGroundDist: lod * 256 };
  log(`far ground: beyond ${lod * 256} units ${farTris} triangles / ${farTiles} tiles stand in for ${nearTris} / ${nearTiles} (${skirtTris} of them skirts, at most ${skirtMax} deep)`);
  Object.assign(model.stats, st);
  return st;
}

// the skirt segments of a meshed far tile: [a, b, depth, outward] per boundary edge piece whose straight line leaves
// the terrain by 8 units or more (sampled every 32 units; less is under a pixel past the far ground's 6144); depth = that error + the near mesh's tolerance + 4
function skirts(tile, height, tolFine) {
  const { x0, x1, z0, z1 } = tile;
  const sides = [
    { on: (v) => v[2] === z0, key: 0, out: [0, 0, -1] }, { on: (v) => v[2] === z1, key: 0, out: [0, 0, 1] },
    { on: (v) => v[0] === x0, key: 2, out: [-1, 0, 0] }, { on: (v) => v[0] === x1, key: 2, out: [1, 0, 0] },
  ];
  const res = [];
  for (const sd of sides) {
    const m = new Map();
    for (const tri of tile.tris) for (const v of tri) if (sd.on(v)) m.set(v[sd.key], v);
    const vs = [...m.values()].sort((a, b) => a[sd.key] - b[sd.key]);
    for (let k = 0; k + 1 < vs.length; k++) {
      const a = vs[k], b = vs[k + 1];
      const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 32));
      let err = 0;
      for (let i = 1; i < n; i++) {
        const u = i / n, x = a[0] + (b[0] - a[0]) * u, z = a[2] + (b[2] - a[2]) * u;
        err = Math.max(err, Math.abs(height(x, z) - (a[1] + (b[1] - a[1]) * u)));
      }
      if (err >= 8) res.push([a, b, Math.min(1000, Math.ceil(err + tolFine + 4)), sd.out]);
    }
  }
  return res;
}

function decodePalette(bytes) {
  const out = [];
  for (let i = 0; i < 256; i++) {
    const v = (bytes[i * 2] << 8) | bytes[i * 2 + 1];
    out.push([((v >> 11) & 31) * 255 / 31, ((v >> 6) & 31) * 255 / 31, ((v >> 1) & 31) * 255 / 31]);
  }
  return out;
}

const cache = new Map();
function nearestEntry(pal, r, g, b) {
  // (the last 16 entries are the detail texture's greys: never a ground colour)
  const key = `${Math.round(r / 4)},${Math.round(g / 4)},${Math.round(b / 4)}`;
  const hit = cache.get(pal);
  if (hit && hit.has(key)) return hit.get(key);
  let best = 0, bd = Infinity;
  for (let i = 0; i < 240; i++) {
    const p = pal[i], d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  if (!cache.has(pal)) cache.set(pal, new Map());
  cache.get(pal).set(key, best);
  return best;
}
