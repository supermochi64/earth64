// Trees and plants as small 3D models in the N64 manner (docs/knowledge/engineering/vegetation.md):
// - one shared 64x64 CI4 leaf atlas (leafatlas.js) for every tree of a chunk: one texture load per layer;
// - broadleaf crowns = a dark opaque core (a jittered icosahedron, the atlas' leaves with dark gaps) plus alpha
//   cut-out leaf cards poking out of it in random poses: a fluffy, broken silhouette instead of a faceted blob;
//   lit per vertex by the shared sun with the crown's outward normal and ambient occlusion low and inside;
// - visible wood: tapered 4/6-sided trunks with root flare, forked limbs into the crown, leaning palms;
// - conifers as tiers of drooping needle boughs (radial cards) around cone cores; pines with bare trunks and needle
//   clumps; palms with arching pinnate fronds or fan heads and dead-leaf skirts; banyans with aerial roots;
//   bananas, bamboo, saguaros, agaves, prickly pears and flowering shrubs;
// - species by country / climate / town (species.js), OSM tags when present, per-tree size, lean and colour;
// - far trees: crossed cut-out quads with an impostor *rendered from the species' own near model* at
//   generation time (same atlas, colours and light), so near and far read as the same tree.
//
//   const V = makeVegetation(scene, P, light, region)
//   V.kindFor(tree) -> species id ;  V.build(tree, g, emit, 'near' | 'far') -> { tris, kind, trunkR }
//   emit(materialKey, materialDef, tri[3 x {x,y,z,s,t,r,g,b,a}]) ;  V.textures: Map(label -> texture)
import { balancedImage, balancedSampler } from './photofix.js';
import { LAYER } from './gbi.js';
import { countryAt } from './worldregion.js';
import { leafAtlas, canopyTexture, rasterImpostor, bloomTexture, REG } from './leafatlas.js';
import { SPECIES, speciesMix, smallMix, speciesFromTags } from './species.js';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_V = [[-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1]]
  .map((p) => { const l = Math.hypot(...p); return p.map((c) => c / l); });
const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
const OCT_V = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const OCT_F = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, k) => a.map((v, i) => v * (1 - k) + b[i] * k);

export function makeVegetation(scene, P, light, region) {
  const atlas = leafAtlas();
  const C = region.climate || null;
  const iso = countryAt(region.lat, region.lon, 50) || '';
  const needleForest = !!(C && ['boreal', 'alpine'].includes(C.biome));
  const textures = new Map([['vg_atlas', atlas], ['leaf0', canopyTexture(needleForest)], ['vg_canopy', canopyTexture(false)], ['vg_canopyn', canopyTexture(true)], ['vg_bloom', bloomTexture()]]);
  const img = balancedImage(scene);
  const sampler = balancedSampler(scene);
  const pxPerM = img.width / scene.sizeMeters.w;
  const U = P.U, mpu = P.mpu;
  // (towns for the tree mix: the ground's own test, or a handful of big buildings -- a CBD of towers)
  const urban = !!region.urban || (scene.buildings || []).length >= 12;

  // ---- which species where -------------------------------------------------------------------------
  const mixOf = (m) => { const l = Object.entries(m).filter(([k, v]) => v > 0 && SPECIES[k]); return { l, sum: l.reduce((a, [, v]) => a + v, 0) }; };
  const MIX = mixOf(speciesMix(region, C, iso, { urban }));
  const WILD = mixOf(speciesMix(region, C, iso, { urban: false }));
  // town trees stand near buildings (street, square, garden); the others (slopes, woods, river banks) are the
  // climate's wild trees: an 8 m grid of the building footprints' boxes
  const BC = 8, bw = Math.ceil(scene.sizeMeters.w / BC) + 1, bh = Math.ceil(scene.sizeMeters.h / BC) + 1, bgrid = new Uint8Array(bw * bh);
  for (const b of scene.buildings || []) {
    const o = b.outline || [];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of o) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let j = Math.max(0, Math.floor((z0 + scene.sizeMeters.h / 2) / BC)); j <= Math.min(bh - 1, Math.floor((z1 + scene.sizeMeters.h / 2) / BC)); j++)
      for (let i = Math.max(0, Math.floor((x0 + scene.sizeMeters.w / 2) / BC)); i <= Math.min(bw - 1, Math.floor((x1 + scene.sizeMeters.w / 2) / BC)); i++) bgrid[j * bw + i] = 1;
  }
  const nearBuildings = (x, z, rM = 24) => {
    const ci = Math.floor((x + scene.sizeMeters.w / 2) / BC), cj = Math.floor((z + scene.sizeMeters.h / 2) / BC), k = Math.ceil(rM / BC);
    for (let j = cj - k; j <= cj + k; j++) for (let i = ci - k; i <= ci + k; i++) if (i >= 0 && j >= 0 && i < bw && j < bh && bgrid[j * bw + i]) return true;
    return false;
  };
  const SMALL = mixOf(smallMix(C, iso));
  const pick = (M, q) => { q *= M.sum; for (const [k, v] of M.l) { q -= v; if (q <= 0) return k; } return M.l.length ? M.l[0][0] : 'linden'; };
  const kindFor = (t) => {
    if (t.kind && SPECIES[t.kind]) return t.kind;
    const tag = speciesFromTags(t);
    if (tag) return tag;
    if (/needle/.test(t.leafType || t.leaf_type || '')) return C && C.biome === 'mediterranean' ? 'stonepine' : 'spruce';
    const q = (hash(t.x * 1.7, t.z * 2.3) % 10007) / 10007;
    // small crowns: garden / understory plants in climates that have them
    if ((t.radius || 3) < 2.3 && SMALL.l.length && q < (urban ? 0.22 : C && ['rainforest', 'desert', 'tundra', 'ice'].includes(C.biome) ? 0.6 : 0.3)) return pick(SMALL, (q * 7.31) % 1);
    return pick(urban && !nearBuildings(t.x, t.z) ? WILD : MIX, q);
  };

  // ---- colours --------------------------------------------------------------------------------------
  // the crown's colour: the species' own, leaned towards the photo's crown hue (season, light) at its brightness
  const photoLean = (t, base) => {
    const px = (t.x + scene.sizeMeters.w / 2) * pxPerM, pz = (t.z + scene.sizeMeters.h / 2) * pxPerM;
    const c = sampler.sample(px, pz, Math.max(2, (t.radius || 3) * pxPerM * 0.9));
    const l = (c[0] + c[1] + c[2]) / 3;
    const green = c[1] > c[0] && c[1] >= c[2] * 0.95 && l > 20;
    if (!green) return base;
    const bl = (base[0] + base[1] + base[2]) / 3;
    return base.map((v, k) => v * 0.7 + (c[k] / l) * bl * 0.3);
  };
  // the place's mean vegetation hue leans every species a little (climate.js photo statistics)
  const placeLean = (col) => {
    const g = C && C.photo && C.photo.meanGreen;
    if (!g) return col;
    const gl = (g[0] + g[1] + g[2]) / 3 || 1, cl = (col[0] + col[1] + col[2]) / 3;
    return col.map((v, k) => v * 0.85 + (g[k] / gl) * cl * 0.15);
  };

  const mats = {
    // (everything in the alpha layer: one chunk per tree tier instead of two -- the base culls every chunk every frame,
    // and the tree chunks drove Zermatt's overview CPU-bound; the opaque parts use fully opaque texels, so the
    // alpha compare keeps them solid)
    o: { tex: 'vg_atlas', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 0, cmt: 0, cull: true },
    a: { tex: 'vg_atlas', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 0, cmt: 0, cull: false },
    b: { tex: 'vg_bloom', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 0, cmt: 0, cull: false },
    c: { tex: 'vg_canopy', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 0, cmt: 0, cull: true },
    cn: { tex: 'vg_canopyn', layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 0, cmt: 0, cull: true },
  };
  const GAIN = 1.42;
  const lit = (col, n, ao = 1) => { const s = light.shade(n, { ao }); return [col[0] * s[0] * GAIN, col[1] * s[1] * GAIN, col[2] * s[2] * GAIN]; };
  const V = (x, y, z, s, t, c) => ({ x: Math.round(x), y: Math.round(y), z: Math.round(z), s, t, r: Math.max(0, Math.min(255, Math.round(c[0]))), g: Math.max(0, Math.min(255, Math.round(c[1]))), b: Math.max(0, Math.min(255, Math.round(c[2]))), a: 255 });

  // ---- a builder context per tree: emits into the level, counts triangles -----------------------------
  function ctx(emit) {
    const X = { n: 0 };
    X.tri = (key, a, b, c) => { emit(key, mats[key], [a, b, c]); X.n++; };
    X.quad = (key, a, b, c, d) => { X.tri(key, a, b, c); X.tri(key, a, c, d); };
    return X;
  }

  // a tapered trunk / limb from p0 to p1 (units), radii r0 -> r1, `sides` even (the bark strip mirrors from side
  // to side: no seam, shared vertices); rings: extra intermediate rings [[f, dx, dz, rScale]]
  function wood(X, p0, p1, r0, r1, col, { sides = 6, bark = 'furrow', ao0 = 0.62, ao1 = 0.95, rings = [], flare = 0, tStart = 0 } = {}) {
    if (X.low) { sides = Math.min(sides, 4); rings = []; flare = 0; }
    const reg = bark === 'smooth' ? REG.barkSmooth : REG.barkFurrow;
    const s0 = reg[0] + 0.5, s1 = reg[0] + reg[2] - 0.5;
    const pts = [[0, 0, 0, 1], ...rings, [1, 0, 0, 1]].sort((a, b) => a[0] - b[0]);
    const axis = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], len = Math.hypot(...axis);
    const ax = norm(axis);
    // a frame around the axis
    const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const e1 = norm(cross(ax, ref)), e2 = cross(ax, e1);
    const ringV = pts.map(([f, dx, dz, rs], k) => {
      const c = [p0[0] + axis[0] * f + (dx || 0), p0[1] + axis[1] * f, p0[2] + axis[2] * f + (dz || 0)];
      let rad = (r0 + (r1 - r0) * f) * (rs || 1);
      if (k === 0 && flare) rad *= 1 + flare;
      const tt = tStart + (len * f * mpu) * 16; // the bark repeats every 4 m (wraps in t)
      const ao = ao0 + (ao1 - ao0) * f;
      const out = [];
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2 + 0.3;
        const dir = [e1[0] * Math.cos(a) + e2[0] * Math.sin(a), e1[1] * Math.cos(a) + e2[1] * Math.sin(a), e1[2] * Math.cos(a) + e2[2] * Math.sin(a)];
        const p = [c[0] + dir[0] * rad, c[1] + dir[1] * rad, c[2] + dir[2] * rad];
        out.push(V(p[0], p[1], p[2], s % 2 ? s1 : s0, tt, lit(col, norm([dir[0], dir[1] + 0.15, dir[2]]), ao)));
      }
      return out;
    });
    for (let k = 0; k + 1 < ringV.length; k++) {
      const f = (pts[k][0] + pts[k + 1][0]) / 2;
      const ctr = [p0[0] + axis[0] * f, p0[1] + axis[1] * f, p0[2] + axis[2] * f];
      for (let s = 0; s < sides; s++) {
        const a = ringV[k][s], b = ringV[k][s + 1], c = ringV[k + 1][s + 1], d = ringV[k + 1][s];
        X.tri('o', ...outward([a, b, c], ctr));
        X.tri('o', ...outward([a, c, d], ctr));
      }
    }
    return len;
  }

  // a jittered icosahedron core (opaque): the tileable leaf texture (vg_canopy, wraps: shared vertices, ~2.5 m per
  // repeat) planar-mapped on two skew axes, darker than the cards: the shadowed inside of the crown
  function core(X, c, rx, ry, col, r, { flat = 0, egg = 0, ao = 0.72, needle = false } = {}) {
    const pts = ICO_V.map((p) => { const j = 0.84 + r() * 0.3; let y = p[1] * j; if (y < 0) y *= 1 - flat; const ex = 1 - egg * Math.max(0, y) * 0.6; return [p[0] * j * ex, y, p[2] * j * ex]; });
    const k = 64 / (2.5 * U);
    const vs = pts.map((p) => {
      const n = norm([p[0] / Math.max(0.3, rx / ry), p[1], p[2] / Math.max(0.3, rx / ry)]);
      const a = ao * (0.62 + 0.38 * Math.max(0, Math.min(1, (p[1] + 1) / 1.6)));
      const x = p[0] * rx, y = p[1] * ry, z = p[2] * rx;
      return V(c[0] + x, c[1] + y, c[2] + z, (x + z * 0.6) * k + 32, (-y + (x - z) * 0.35) * k + 32, lit(col.map((v) => v * 0.86), n, a));
    });
    if (X.low) {
      // (mid distance: an octahedron of the same size and light)
      // (kept inside the cards: a smaller, flatter-bottomed body turned 45 degrees, so its points never stick out
      // of the leaves as a dark diamond -- Amsterdam street2)
      const ov = OCT_V.map((p) => { const j = (0.9 + r() * 0.2) * 0.86, px = (p[0] - p[2]) * Math.SQRT1_2, pz = (p[0] + p[2]) * Math.SQRT1_2, x = px * rx * j, y = p[1] * ry * j * (p[1] < 0 ? 0.62 * (1 - flat) : 0.92), z = pz * rx * j; return V(c[0] + x, c[1] + y, c[2] + z, (x + z * 0.6) * k + 32, (-y + (x - z) * 0.35) * k + 32, lit(col.map((v) => v * 0.9), norm([px, p[1] + 0.2, pz]), ao * (p[1] < 0 ? 0.72 : 0.97))); });
      for (const f of OCT_F) X.tri(needle ? 'cn' : 'c', ...outward(f.map((i) => ov[i]), c));
      return;
    }
    for (const f of ICO_F) X.tri(needle ? 'cn' : 'c', ...outward(f.map((i) => vs[i]), c));
  }

  // re-map vertices onto the tileable canopy texture (planar, relative to a local origin: s / t stay small)
  const canopyUV = (vs, o) => {
    const k = 64 / (2.5 * U);
    for (const v of vs) { const x = v.x - o[0], y = v.y - o[1], z = v.z - o[2]; v.s = (x + z * 0.6) * k + 32; v.t = (-y + (x - z) * 0.35) * k + 32; }
    // (the texture tiles: shift by whole repeats so s / t stay small -- s10.5 holds +-1024 texels)
    const s0 = Math.floor(Math.min(...vs.map((v) => v.s)) / 64) * 64, t0 = Math.floor(Math.min(...vs.map((v) => v.t)) / 64) * 64;
    for (const v of vs) { v.s -= s0; v.t -= t0; }
    return vs;
  };

  // one leaf card: centre p, normal-ish facing n, size sz (units), the atlas region; shading by the crown's
  // outward normal at each corner (centre cc, radii for the ellipsoid normal), roll angle, mirrored or not
  function card(X, p, n, sz, region, col, cc, rx, ry, r, { roll = 0, aspect = 1, ao = 1, hang = 0, key = 'a' } = {}) {
    n = norm(n);
    let u = norm(cross([0, 1, 0], n)); if (!Number.isFinite(u[0]) || Math.hypot(...u) < 0.5) u = [1, 0, 0];
    let v = cross(n, u);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    [u, v] = [u.map((q, k) => q * cr + v[k] * sr), v.map((q, k) => -u[k] * sr + q * cr)];
    const hw = sz / 2, hh = sz * aspect / 2;
    const [s0, t0, w, h] = region;
    const flip = r() < 0.5;
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => {
      const q = [p[0] + u[0] * a * hw + v[0] * b * hh, p[1] + u[1] * a * hw + v[1] * b * hh - (b < 0 ? hang : 0), p[2] + u[2] * a * hw + v[2] * b * hh];
      const on = norm([(q[0] - cc[0]) / rx, (q[1] - cc[1]) / ry * 0.8 + 0.25, (q[2] - cc[2]) / rx]);
      const yrel = Math.max(0, Math.min(1, ((q[1] - cc[1]) / ry + 1) / 2));
      const dIn = Math.hypot((q[0] - cc[0]) / rx, (q[1] - cc[1]) / ry, (q[2] - cc[2]) / rx);
      const a2 = ao * (0.5 + 0.5 * yrel) * (dIn < 0.75 ? 0.82 : 1);
      const ss = s0 + ((flip ? -a : a) + 1) / 2 * w, tt = t0 + (1 - (b + 1) / 2) * h;
      return V(q[0], q[1], q[2], Math.max(s0 + 1, Math.min(s0 + w - 1, ss)), Math.max(t0 + 1, Math.min(t0 + h - 1, tt)), lit(col, on, a2));
    });
    X.quad(key, corners[0], corners[1], corners[2], corners[3]);
  }

  // a crown of cards around an ellipsoid (centre c, radii rx / ry): cards on a Fibonacci sphere with jitter,
  // random yaw-facing (upper cards face up more), sizes ~0.55 of the radius
  function cardCrown(X, c, rx, ry, col, r, sp, { count, sizeK = 1, region = REG[sp.leaf || 'broad'], flat = 0, egg = 0, blossom = null, upper = 0, shell = 0.8 } = {}) {
    // (a tree in a grove: its neighbours' crowns hide most of its cards -- fewer of them, X.cardK from build())
    const N = Math.max(4, Math.round(count * (X.cardK || 1)));
    const off = r() * 6.28;
    for (let k = 0; k < N; k++) {
      // Fibonacci directions (upper: skip the lowest ones: the crown's underside is the core)
      const fy = 1 - ((k + 0.5) / N) * (2 - upper);
      const ring = Math.sqrt(Math.max(0, 1 - fy * fy)), a = k * 2.39996 + off;
      let d = [Math.cos(a) * ring, fy, Math.sin(a) * ring];
      d = norm([d[0] + (r() - 0.5) * 0.25, d[1] + (r() - 0.5) * 0.2, d[2] + (r() - 0.5) * 0.25]);
      let y = d[1]; if (y < 0) y *= 1 - flat;
      const ex = 1 - egg * Math.max(0, y) * 0.6;
      const rr = shell * (0.92 + r() * 0.16);
      const p = [c[0] + d[0] * rx * rr * ex, c[1] + y * ry * rr, c[2] + d[2] * rx * rr * ex];
      const yaw = r() * 6.28;
      const n = [Math.cos(yaw) * (1 - Math.abs(y) * 0.5), y * 1.3 + (r() - 0.5) * 0.5, Math.sin(yaw) * (1 - Math.abs(y) * 0.5)];
      const sz = Math.min(3.8 * U, Math.max(rx, ry * 0.9) * (0.9 + r() * 0.24)) * sizeK;
      card(X, p, n, sz, region, col.map((v) => v * (0.92 + r() * 0.16)), c, rx, ry, r, { roll: (r() - 0.5) * 1.2 });
    }
    // flowers: smaller cards of floret panicles (vg_bloom) just outside the leaf cards, mostly on the upper, sunny
    // side; the leaves show between the florets
    if (blossom) {
      const nb = Math.max(2, Math.round(N * blossom[1] * 1.25));
      for (let k = 0; k < nb; k++) {
        const fy = 1 - ((k + 0.5) / nb) * 1.5, ring = Math.sqrt(Math.max(0, 1 - fy * fy)), a = k * 2.39996 + off + 1.1;
        const d = norm([Math.cos(a) * ring, fy, Math.sin(a) * ring]);
        let y = d[1]; if (y < 0) y *= 1 - flat;
        const rr = shell * 1.08;
        const p = [c[0] + d[0] * rx * rr, c[1] + y * ry * rr, c[2] + d[2] * rx * rr];
        const sz = Math.min(2.8 * U, Math.max(rx, ry * 0.9) * (0.68 + r() * 0.2)) * sizeK;
        card(X, p, [d[0] + (r() - 0.5) * 0.6, d[1] * 0.8 + 0.3, d[2] + (r() - 0.5) * 0.6], sz, [0, 0, 32, 32], blossom[0].map((v) => v * (0.95 + r() * 0.12)), c, rx, ry, r, { roll: r() * 6.28, key: 'b' });
      }
    }
  }

  // ---- forms ----------------------------------------------------------------------------------------
  function dome(X, x, g, z, H, R, sp, col, r, far) {
    const crH = H * (sp.cr || 0.65), cy = g + H - crH / 2, ry = crH / 2;
    const bark = sp.barkCol || [100, 90, 80];
    const tr = Math.max(9, Math.min(R * 0.1, H * 0.035 * (sp.fat || 1)) * (sp.fat ? 1.6 : 1));
    const lean = (sp.lean || 0) * (r() - 0.3) * H;
    const la = r() * 6.28, lx = Math.cos(la) * lean, lz = Math.sin(la) * lean;
    const top = [x + lx, g + H * Math.max(sp.trunk || 0.3, 0.2) + crH * 0.25, z + lz];
    const trunkTop = sp.umbrella ? g + H - crH * 0.6 : top[1];
    // the trunk (a twin trunk for olives now and then), root flare, a slight bend
    const twin = sp.twin && r() < 0.5;
    const bend = [(r() - 0.5) * tr * 1.2, 0, (r() - 0.5) * tr * 1.2];
    const tops = twin ? [[top[0] + R * 0.25, trunkTop, top[2]], [top[0] - R * 0.2, trunkTop - H * 0.05, top[2] + R * 0.15]] : [[top[0], trunkTop, top[2]]];
    for (const tp of tops) wood(X, [x, g - 12, z], tp, tr * (twin ? 0.75 : 1), tr * 0.62, bark, { sides: tr * mpu > 0.22 ? 6 : 4, bark: sp.bark, flare: sp.buttress ? 0.9 : 0.35, rings: [[0.45, bend[0], bend[2], 1]] });
    // limbs: forked into the crown (vase-shaped trees fork low and spread)
    const nb = far ? 0 : Math.min(4, sp.branches || 3);
    for (let k = 0; k < nb; k++) {
      const a = (k / nb) * 6.28 + r() * 0.8;
      const out = R * (sp.vase ? 0.55 + r() * 0.2 : 0.35 + r() * 0.3);
      const from = tops[k % tops.length];
      const yb = from[1] - (sp.vase ? H * 0.12 * sp.vase : 0);
      const end = [from[0] + Math.cos(a) * out, cy + ry * (sp.umbrella ? 0.1 : (r() - 0.2) * 0.5), from[2] + Math.sin(a) * out];
      wood(X, [from[0], yb, from[2]], end, tr * 0.55, tr * 0.22, bark, { sides: 3, bark: sp.bark, ao0: 0.6, ao1: 0.55 });
    }
    // the crown: 1-3 lumps (big spreading trees), each a core + cards
    const lumps = far ? 1 : Math.max(1, Math.min(sp.lumps || 1, R * mpu > 4.2 ? 3 : R * mpu > 2.6 ? 2 : 1));
    const flat = sp.flat || 0, egg = sp.egg || 0;
    const cardK = sp.cards || 1;
    const subs = [];
    if (lumps === 1) subs.push([0, 0, 0, 1]);
    else {
      const a0 = r() * 6.28;
      for (let k = 0; k < lumps; k++) { const a = a0 + (k / lumps) * 6.28; subs.push([Math.cos(a) * R * 0.38, (k === 0 ? 0.15 : -0.05) * ry, Math.sin(a) * R * 0.38, 0.72]); }
    }
    const tiers = sp.tiers && !far ? sp.tiers : 0;
    for (const [dx, dy, dz, sc] of subs) {
      const c = [top[0] + dx, cy + dy, top[2] + dz], rx = R * sc * (lumps > 1 ? 1.05 : 1), ryy = ry * sc * (lumps > 1 ? 1.08 : 1);
      if (tiers) {
        // tiered (tropical almond): flat layers of foliage up the stem
        for (let k = 0; k < tiers; k++) {
          const f = k / (tiers - 1), yy = c[1] - ryy * 0.7 + f * ryy * 1.4, w = rx * (1.05 - f * 0.45);
          core(X, [c[0], yy, c[2]], w * 0.8, ryy * 0.22, col, r, { flat: 0.4 });
          cardCrown(X, [c[0], yy, c[2]], w, ryy * 0.3, col, r, sp, { count: Math.round(5 + w * mpu * 1.2), sizeK: 0.55, flat: 0.6, upper: 0.6 });
        }
        continue;
      }
      if (!sp.sparse || !far) core(X, c, rx * (sp.sparse ? 0.5 : 0.66), ryy * (sp.sparse ? 0.5 : 0.7), col, r, { flat, egg });
      const count = far ? 8 : Math.round(Math.max(7, Math.min(28, (6 + R * mpu * 2.6) * cardK) / Math.sqrt(lumps) * sc * 1.15));
      cardCrown(X, c, rx, ryy, col, r, sp, { count, flat, egg, blossom: sp.blossom, region: REG[sp.leaf || 'broad'], sizeK: sp.sparse ? 0.8 : 1 });
      // drooping strands (birch, willow, tamarind): hanging cards around the crown's lower rim
      if (sp.droop && !far) {
        const nd = Math.round(4 + sp.droop * 6);
        for (let k = 0; k < nd; k++) {
          const a = (k / nd) * 6.28 + r() * 0.5, rr = rx * (0.75 + r() * 0.2);
          const p = [c[0] + Math.cos(a) * rr, c[1] - ryy * (0.15 + r() * 0.3), c[2] + Math.sin(a) * rr];
          card(X, p, [Math.cos(a), 0, Math.sin(a)], rx * 0.5, REG.spray, col.map((v) => v * 1.05), c, rx, ryy, r, { aspect: 1.6 * sp.droop + 0.4, roll: (r() - 0.5) * 0.3 });
        }
      }
    }
    return { trunkR: tr };
  }

  function banyan(X, x, g, z, H, R, sp, col, r, far) {
    const res = dome(X, x, g, z, H, R, { ...sp, branches: 6 }, col, r, far);
    if (far) return res;
    // aerial prop roots from the limbs down to the ground, a few thick ones beside the trunk
    const n = 6 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const a = r() * 6.28, d = R * (0.25 + r() * 0.5);
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      const top = g + H * (0.45 + r() * 0.15);
      const thick = k < 3 ? res.trunkR * 0.35 : 5 + r() * 4;
      wood(X, [px, g - 10, pz], [px + (r() - 0.5) * 20, top, pz + (r() - 0.5) * 20], thick, thick * 0.7, sp.barkCol, { sides: 4, bark: 'smooth', ao0: 0.55, ao1: 0.6 });
    }
    return res;
  }

  function cone(X, x, g, z, H, R, sp, col, r, far) {
    const bark = sp.barkCol;
    const tr = Math.max(8, H * 0.025);
    wood(X, [x, g - 12, z], [x, g + H * 0.92, z], tr, tr * 0.25, bark, { sides: tr * mpu > 0.2 ? 6 : 4, bark: sp.bark, flare: 0.4, ao1: 0.5 });
    const T = far ? 3 : Math.max(3, Math.min(sp.tiers || 4, Math.round(H * mpu / 4.2)));
    const base = g + H * (sp.round ? 0.22 : 0.12), span = H - (base - g);
    const R0 = Math.max(R, H * (sp.w || 0.2));
    const air = sp.airy ? 0.75 : 1;
    for (let k = 0; k < T; k++) {
      const f0 = k / T, f1 = (k + 1.45) / T;
      const yb = base + span * f0 * 0.92, yt = Math.min(g + H, base + span * f1 * 0.92 + (k === T - 1 ? H * 0.08 : 0));
      let rb = R0 * (1 - f0 * 0.82) * (0.9 + r() * 0.2);
      if (sp.round && k === T - 1) rb *= 1.25;
      // the cone core: 6 sides, needle texture, the apex at the tier's top
      const sides = 6, ring = [];
      const rot = r() * 6.28;
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * 6.28 + rot, d = [Math.cos(a), 0, Math.sin(a)];
        ring.push(V(x + d[0] * rb * 0.72 * air, yb + (yt - yb) * 0.08, z + d[2] * rb * 0.72 * air, REG.needle[0] + (s % 2 ? REG.needle[2] - 1 : 1), REG.needle[1] + REG.needle[3] - 2, lit(col.map((v) => v * 0.8), norm([d[0], 0.6, d[2]]), 0.62 + 0.3 * f0)));
      }
      const apex = V(x, yt, z, REG.needle[0] + REG.needle[2] / 2, REG.needle[1] + 2, lit(col, [0, 1, 0], 0.95));
      const under = V(x, yb + (yt - yb) * 0.25, z, REG.needle[0] + REG.needle[2] / 2, REG.needle[1] + REG.needle[3] / 2, lit(col.map((v) => v * 0.6), [0, -1, 0], 0.4));
      canopyUV([...ring, apex, under], [x, g, z]);
      for (let s = 0; s < sides; s++) X.tri('cn', ...outward([ring[s], ring[s + 1], apex], [x, yb + (yt - yb) * 0.3, z]));
      // the underside (seen from below: dark)
      if (!far) for (let s = 0; s < sides; s++) X.tri('cn', ...facingDir([ring[s], ring[s + 1], under], [0, -1, 0]));
      // drooping boughs: radial cards from the stem out and down past the core's rim
      const M = far ? 3 : Math.round((sp.airy ? 5 : 6) + rb * mpu * 0.6);
      const a0 = r() * 6.28;
      for (let q = 0; q < M; q++) {
        const a = a0 + (q / M) * 6.28 + (r() - 0.5) * 0.4, d = [Math.cos(a), 0, Math.sin(a)], tg = [-d[2], 0, d[0]];
        const rr = rb * (0.95 + r() * 0.25) * air, y0 = yt - (yt - yb) * (0.18 + r() * 0.12), y1 = yb - (yt - yb) * 0.12 - rr * 0.1;
        const w0 = rr * 0.22, w1 = rr * 0.75 * (6.28 / M) * 0.9;
        const inner = [x + d[0] * rr * 0.1, y0, z + d[2] * rr * 0.1], outer = [x + d[0] * rr, y1, z + d[2] * rr];
        const shade = (p, ao) => lit(col.map((v) => v * (0.94 + r() * 0.12)), norm([d[0], 0.5, d[2]]), ao);
        const [s0, t0, w, h] = REG.needle;
        const A = V(inner[0] - tg[0] * w0, inner[1], inner[2] - tg[2] * w0, s0 + w * 0.3, t0 + 1, shade(inner, 0.7 + 0.25 * f0));
        const B = V(inner[0] + tg[0] * w0, inner[1], inner[2] + tg[2] * w0, s0 + w * 0.7, t0 + 1, shade(inner, 0.7 + 0.25 * f0));
        const Cc = V(outer[0] + tg[0] * w1, outer[1], outer[2] + tg[2] * w1, s0 + w - 1, t0 + h - 1, shade(outer, 0.85 + 0.15 * f0));
        const D = V(outer[0] - tg[0] * w1, outer[1], outer[2] - tg[2] * w1, s0 + 1, t0 + h - 1, shade(outer, 0.85 + 0.15 * f0));
        X.quad('a', A, B, Cc, D);
      }
    }
    return { trunkR: tr };
  }

  function pine(X, x, g, z, H, R, sp, col, r, far) {
    const bark = sp.barkCol;
    const tr = Math.max(9, H * 0.03);
    const lean = (sp.lean || 0.04) * H, la = r() * 6.28;
    const top = [x + Math.cos(la) * lean, g + H * 0.86, z + Math.sin(la) * lean];
    // the trunk: grey-brown below, the species' colour (Scots pine: orange) above
    wood(X, [x, g - 12, z], [x + (top[0] - x) * 0.5 + (r() - 0.5) * 15, g + H * 0.45, z + (top[2] - z) * 0.5], tr, tr * 0.8, mix(bark, [96, 86, 78], 0.5), { sides: tr * mpu > 0.2 ? 6 : 4, flare: 0.3 });
    wood(X, [x + (top[0] - x) * 0.5, g + H * 0.45, z + (top[2] - z) * 0.5], top, tr * 0.8, tr * 0.4, bark, { sides: 4, ao0: 0.75, ao1: 0.6, tStart: 0 });
    const n = far ? 3 : sp.clumps || 4;
    const W = Math.max(R, H * (sp.w || 0.3) * 0.9);
    const crownBase = g + H * (sp.trunk || 0.6);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.28 + r() * 0.6;
      const out = k === 0 ? 0 : W * (sp.flat ? 0.5 + r() * 0.25 : 0.25 + r() * 0.3);
      const y = sp.flat ? g + H * (0.86 + (k === 0 ? 0.06 : (r() - 0.5) * 0.06)) : crownBase + (H * 0.95 - crownBase) * (k === 0 ? 0.95 : 0.2 + r() * 0.6);
      const c = [top[0] + Math.cos(a) * out, y, top[2] + Math.sin(a) * out];
      const cr = W * (sp.flat ? 0.48 : 0.56) * (k === 0 ? 1.1 : 0.8 + r() * 0.3), cry = cr * (sp.flat ? 0.34 : 0.55);
      if (k) wood(X, [top[0], Math.min(y, top[1]) - cry, top[2]], [c[0], c[1] - cry * 0.4, c[2]], tr * 0.45, tr * 0.2, bark, { sides: 4, ao0: 0.6, ao1: 0.55 });
      // a flat dark clump core (8 triangles) and needle cards facing up and out
      const vs = OCT_V.map((p) => V(c[0] + p[0] * cr * 0.8, c[1] + p[1] * cry * (p[1] < 0 ? 0.6 : 0.9), c[2] + p[2] * cr * 0.8, REG.needle[0] + 4 + (p[0] + 1) * 7, REG.needle[1] + 4 + (1 - p[1]) * 10, lit(col.map((v) => v * 0.75), norm(p), p[1] < 0 ? 0.45 : 0.8)));
      canopyUV(vs, [x, g, z]);
      for (const f of OCT_F) X.tri('cn', ...outward(f.map((i) => vs[i]), c));
      const nc = far ? 2 : Math.round(4 + cr * mpu * 0.8);
      for (let q = 0; q < nc; q++) {
        const b = (q / nc) * 6.28 + r(), d = [Math.cos(b), 0, Math.sin(b)];
        const p = [c[0] + d[0] * cr * 0.55, c[1] + cry * (0.1 + r() * 0.3), c[2] + d[2] * cr * 0.55];
        card(X, p, [d[0], (sp.flat ? 0.9 : 0.45) + r() * 0.5, d[2]], cr * 1.25, REG.needle, col.map((v) => v * (0.94 + r() * 0.12)), c, cr, cry, r, { roll: (r() - 0.5) * 0.8, aspect: 0.75 });
      }
    }
    return { trunkR: tr };
  }

  function column(X, x, g, z, H, R, sp, col, r, far) {
    const tr = Math.max(8, H * 0.022);
    wood(X, [x, g - 12, z], [x, g + H * 0.5, z], tr, tr * 0.6, sp.barkCol, { sides: 4, bark: sp.bark, flare: 0.3 });
    const W = Math.max(Math.min(R * 0.55, H * 0.16), H * (sp.w || 0.12));
    const y0 = g + H * 0.08, y1 = g + H;
    // the spindle core: 6 sides x 4 rings, pointed (cypress) or rounded (poplar)
    const region = sp.leaf === 'needle' ? REG.needle : REG.broad;
    const prof = sp.pointed ? [0.75, 1, 0.82, 0.5, 0] : [0.7, 1, 1, 0.75, 0];
    const rings = prof.map((pf, k) => {
      const f = k / (prof.length - 1), y = y0 + (y1 - y0) * f;
      const ring = [];
      for (let s = 0; s <= 6; s++) {
        const a = (s / 6) * 6.28 + k * 0.4, d = [Math.cos(a), 0, Math.sin(a)];
        const w = W * pf * (k && k < prof.length - 1 ? 0.92 + r() * 0.16 : 1);
        ring.push(V(x + d[0] * w, y, z + d[2] * w, region[0] + (s % 2 ? region[2] - 2 : 2), region[1] + (k % 2 ? 2 : region[3] - 2), lit(col.map((v) => v * 0.85), norm([d[0], 0.2, d[2]]), 0.6 + 0.4 * f)));
      }
      return ring;
    });
    const ck = sp.leaf === 'needle' ? 'cn' : 'c';
    canopyUV(rings.flat(), [x, g, z]);
    for (let k = 0; k + 1 < rings.length; k++) for (let s = 0; s < 6; s++) {
      const a = rings[k][s], b = rings[k][s + 1], c = rings[k + 1][s + 1], d = rings[k + 1][s];
      const ctr = [x, (a.y + c.y) / 2, z];
      if (k + 2 === rings.length) { X.tri(ck, ...outward([a, b, c], ctr)); } else { X.tri(ck, ...outward([a, b, c], ctr)); X.tri(ck, ...outward([a, c, d], ctr)); }
    }
    // cards up the column, facing out
    const nc = far ? 4 : Math.round(8 + H * mpu * 0.5);
    for (let k = 0; k < nc; k++) {
      const f = 0.08 + (k / nc) * 0.86, a = k * 2.39996 + r() * 0.4, d = [Math.cos(a), 0, Math.sin(a)];
      const pf = sp.pointed ? Math.max(0.15, 1 - Math.abs(f - 0.3) * 1.3) : Math.max(0.25, 1 - Math.abs(f - 0.45) * 1.25);
      const w = W * pf;
      const p = [x + d[0] * w * 0.75, y0 + (y1 - y0) * f, z + d[2] * w * 0.75];
      card(X, p, [d[0] + (r() - 0.5) * 0.6, 0.15, d[2] + (r() - 0.5) * 0.6], Math.max(W * 0.9, w * 1.3), region, col.map((v) => v * (0.94 + r() * 0.12)), [x, (y0 + y1) / 2, z], W, (y1 - y0) / 2, r, { aspect: 1.5, roll: (r() - 0.5) * 0.3 });
    }
    return { trunkR: tr };
  }

  // a palm frond: an arching strip (base at p, heading a, rising e), drooping under its weight
  function frond(X, p, a, L, rise, droop, wid, col, r, region = REG.frond, segs = 3) {
    const d = [Math.cos(a), 0, Math.sin(a)], side = [-d[2], 0, d[0]];
    const pts = [];
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const out = L * f * (1 - droop * 0.25 * f), up = L * (rise * f - droop * f * f);
      pts.push([p[0] + d[0] * out, p[1] + up, p[2] + d[2] * out]);
    }
    const [s0, t0, w, h] = region;
    const vs = pts.map((q, k) => {
      const f = k / segs, ww = wid * (k === 0 ? 0.35 : k === segs ? 0.3 : 1);
      const n = norm([d[0] * 0.3, 1, d[2] * 0.3]);
      const c = lit(col, n, 0.75 + 0.25 * f);
      // a V-fold: the edges a little lower than the rib
      return [V(q[0] - side[0] * ww / 2, q[1] - ww * 0.18, q[2] - side[2] * ww / 2, s0 + 1, t0 + 1 + f * (h - 2), c), V(q[0] + side[0] * ww / 2, q[1] - ww * 0.18, q[2] + side[2] * ww / 2, s0 + w - 1, t0 + 1 + f * (h - 2), c)];
    });
    for (let k = 0; k < segs; k++) X.quad('a', vs[k][0], vs[k][1], vs[k + 1][1], vs[k + 1][0]);
  }

  function palm(X, x, g, z, H, R, sp, col, r, far) {
    const kind = sp.kind;
    const bark = sp.barkCol;
    const thick = { coconut: 0.022, royal: 0.03, date: 0.035, fan: 0.018, canary: 0.06 }[kind] || 0.025;
    const tr = Math.max(9, H * thick);
    // the trunk: coconuts lean and curve up, the others stand; rings of leaf scars (smooth bark, ringed by the
    // mirrored strip); a Canary palm's thick pineapple trunk
    const lean = kind === 'coconut' ? (0.08 + r() * (sp.lean || 0.12)) * H : (r() - 0.5) * 0.03 * H, la = r() * 6.28;
    const tx = x + Math.cos(la) * lean, tz = z + Math.sin(la) * lean, top = g + H * (kind === 'canary' ? 0.78 : 0.9);
    const mid = [x + (tx - x) * 0.62, g + (top - g) * 0.5, z + (tz - z) * 0.62];
    wood(X, [x, g - 12, z], [tx, top, tz], tr * (kind === 'royal' ? 1.1 : 1), tr * (kind === 'royal' ? 0.85 : kind === 'fan' ? 0.8 : 0.9), bark, { sides: tr * mpu > 0.2 ? 6 : 4, bark: kind === 'date' || kind === 'canary' ? 'furrow' : 'smooth', flare: kind === 'coconut' ? 0.5 : 0.25, rings: [[0.5, mid[0] - (x + (tx - x) * 0.5), mid[2] - (z + (tz - z) * 0.5), kind === 'royal' ? 1.2 : 1]], ao0: 0.7, ao1: 0.75 });
    const head = [tx, top, tz];
    if (kind === 'royal' && !far) wood(X, head, [tx, top + H * 0.08, tz], tr * 0.85, tr * 0.7, [110, 140, 70], { sides: 4, bark: 'smooth', ao0: 0.85, ao1: 0.9 });
    const hy = top + (kind === 'royal' ? H * 0.08 : 0);
    if (kind === 'fan') {
      // the head: a ball of fan leaves, a brown skirt of dead leaves hanging below it
      const hr = Math.max(R * 0.6, H * 0.2);
      const n = far ? 6 : 12;
      for (let k = 0; k < n; k++) {
        const fy = 1 - (k + 0.5) / n * 1.5, ring = Math.sqrt(Math.max(0, 1 - fy * fy)), a = k * 2.39996;
        const d = [Math.cos(a) * ring, fy, Math.sin(a) * ring];
        card(X, [tx + d[0] * hr * 0.75, hy + hr * 0.3 + d[1] * hr * 0.6, tz + d[2] * hr * 0.75], [d[0], d[1] + 0.2, d[2]], hr * 1.05, REG.fan, col.map((v) => v * (0.92 + r() * 0.16)), [tx, hy + hr * 0.3, tz], hr, hr * 0.6, r, { roll: (r() - 0.5) * 0.5, aspect: 0.75 });
      }
      const sk = far ? 3 : 5;
      for (let k = 0; k < sk; k++) {
        const a = (k / sk) * 6.28 + r() * 0.3;
        card(X, [tx + Math.cos(a) * tr * 1.6, hy - hr * 0.35, tz + Math.sin(a) * tr * 1.6], [Math.cos(a), 0, Math.sin(a)], hr * 0.55, REG.spray, [176, 146, 102], [tx, hy - hr * 0.3, tz], hr * 0.5, hr, r, { aspect: 1.6, roll: (r() - 0.5) * 0.2 });
      }
      return { trunkR: tr };
    }
    // pinnate fronds: coconut long and drooping, date stiffer and more upright (and a dead brown layer below),
    // royal arching, Canary a dense round head
    const L = Math.max(R * 1.05, H * { coconut: 0.32, royal: 0.3, date: 0.3, canary: 0.38 }[kind]);
    const n = far ? Math.ceil((sp.fronds || 10) * 0.5) : Math.round((sp.fronds || 10) * (X.wide ? 1.4 : 1));
    const a0 = r() * 6.28;
    for (let k = 0; k < n; k++) {
      const a = a0 + k * 2.39996 + (r() - 0.5) * 0.3;
      const tier = k % 3;
      const rise = kind === 'date' ? 0.75 - tier * 0.25 : kind === 'canary' ? 0.85 - tier * 0.35 : 0.55 - tier * 0.25;
      const droop = kind === 'date' ? 0.55 + tier * 0.15 : kind === 'canary' ? 0.9 + tier * 0.25 : 0.95 + tier * 0.25;
      frond(X, [head[0], hy, head[2]], a, L * (0.85 + r() * 0.25), rise, droop, L * 0.3 * (X.wide || 1), col.map((v) => v * (0.9 + r() * 0.2 - tier * 0.04)), r, REG.frond, far ? 2 : 3);
    }
    if (!far && (kind === 'date' || kind === 'canary')) for (let k = 0; k < 5; k++) {
      const a = r() * 6.28;
      frond(X, [head[0], hy - H * 0.02, head[2]], a, L * 0.7, -0.2, 0.9, L * 0.22, [150, 120, 80], r, REG.frond, 2);
    }
    if (!far && kind === 'coconut') {
      // a bunch of coconuts under the fronds
      const c = [head[0], hy - L * 0.06, head[2]], cr = Math.max(14, L * 0.09);
      const vs = OCT_V.map((p) => V(c[0] + p[0] * cr, c[1] + p[1] * cr * 0.8, c[2] + p[2] * cr, REG.barkSmooth[0] + 1, 10, lit([122, 110, 58], norm(p), 0.7)));
      for (const f of OCT_F) X.tri('o', ...outward(f.map((i) => vs[i]), c));
    }
    return { trunkR: tr };
  }

  function plant(X, x, g, z, H, R, sp, col, r, far) {
    const k = sp.kind;
    if (k === 'banana') {
      const hs = H * 0.55;
      wood(X, [x, g - 8, z], [x, g + hs, z], Math.max(8, H * 0.05), Math.max(6, H * 0.035), sp.barkCol, { sides: 4, bark: 'smooth', ao0: 0.7, ao1: 0.9 });
      const n = far ? 4 : 7, a0 = r() * 6.28;
      for (let q = 0; q < n; q++) frond(X, [x, g + hs, z], a0 + q * 2.39996, H * (0.45 + r() * 0.15), 1.2 - (q % 3) * 0.25, 1.1, H * 0.2, col.map((v) => v * (0.9 + r() * 0.2)), r, REG.frond, 2);
      return { trunkR: 8 };
    }
    if (k === 'bamboo') {
      const n = far ? 5 : 11;
      for (let q = 0; q < n; q++) {
        const a = r() * 6.28, d = r() * R * 0.35, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
        const tip = [px + Math.cos(a) * H * 0.18, g + H * (0.75 + r() * 0.25), pz + Math.sin(a) * H * 0.18];
        wood(X, [px, g - 8, pz], tip, 6, 4, sp.barkCol, { sides: 4, bark: 'smooth', ao0: 0.7, ao1: 1 });
        const nc = far ? 1 : 3;
        for (let c = 0; c < nc; c++) {
          const f = 0.55 + c * 0.2, p = [px + (tip[0] - px) * f, g + (tip[1] - g) * f, pz + (tip[2] - pz) * f];
          card(X, p, [Math.cos(a + c), 0.2, Math.sin(a + c)], H * 0.25, REG.spray, col.map((v) => v * (0.9 + r() * 0.2)), [x, g + H * 0.7, z], R, H * 0.4, r, { aspect: 1.3 });
        }
      }
      return { trunkR: 10 };
    }
    if (k === 'saguaro') {
      const tr = Math.max(14, H * 0.06);
      wood(X, [x, g - 10, z], [x, g + H, z], tr, tr * 0.85, sp.barkCol, { sides: 6, bark: 'furrow', ao0: 0.7, ao1: 1, rings: [[0.92, 0, 0, 0.9]] });
      const arms = far ? 1 : 1 + Math.floor(r() * 3);
      for (let q = 0; q < arms; q++) {
        const a = r() * 6.28, y = g + H * (0.35 + r() * 0.25), out = tr * 2.6;
        const elbow = [x + Math.cos(a) * out, y + tr * 0.6, z + Math.sin(a) * out];
        wood(X, [x, y, z], elbow, tr * 0.6, tr * 0.6, sp.barkCol, { sides: 4, bark: 'furrow', ao0: 0.8, ao1: 0.9 });
        wood(X, elbow, [elbow[0], y + H * (0.3 + r() * 0.2), elbow[2]], tr * 0.62, tr * 0.55, sp.barkCol, { sides: 4, bark: 'furrow', ao0: 0.85, ao1: 1 });
      }
      return { trunkR: tr };
    }
    if (k === 'agave' || k === 'opuntia') {
      // agave: a rosette of thick pointed leaves; prickly pear: stacked pads (both opaque, both faces)
      const n = k === 'agave' ? (far ? 6 : 12) : (far ? 4 : 9);
      const sz = Math.max(H, 0.9 * U);
      for (let q = 0; q < n; q++) {
        const a = q * 2.39996 + r() * 0.3;
        const d = [Math.cos(a), 0, Math.sin(a)], s = [-d[2], 0, d[0]];
        let base, tip, w;
        if (k === 'agave') { const L = sz * (0.6 + r() * 0.5), up = 0.35 + (q % 3) * 0.3; base = [x, g + 4, z]; tip = [x + d[0] * L * (1 - up * 0.5), g + L * up, z + d[2] * L * (1 - up * 0.5)]; w = L * 0.13; }
        else { const lv = Math.floor(q / 3), py = g + lv * sz * 0.38; base = [x + d[0] * sz * 0.15 * lv, py, z + d[2] * sz * 0.15 * lv]; tip = [base[0] + d[0] * sz * 0.25, py + sz * 0.5, base[2] + d[2] * sz * 0.25]; w = sz * 0.2; }
        const m = [(base[0] + tip[0]) / 2, (base[1] + tip[1]) / 2 + w * 0.3, (base[2] + tip[2]) / 2];
        const c = lit(col.map((v) => v * (0.9 + r() * 0.2)), norm([d[0], 0.8, d[2]]), 0.9);
        const cb = lit(col, norm([d[0], 0.3, d[2]]), 0.6);
        const sr = REG.barkSmooth;
        const A = V(base[0], base[1], base[2], sr[0] + 2, 4, cb), T = V(tip[0], tip[1], tip[2], sr[0] + 2, 30, c);
        const L1 = V(m[0] - s[0] * w, m[1], m[2] - s[2] * w, sr[0] + 0.5, 16, c), R1 = V(m[0] + s[0] * w, m[1], m[2] + s[2] * w, sr[0] + 3.5, 16, c);
        for (const [p, q2, t] of [[A, L1, T], [A, T, R1]]) { X.tri('o', p, q2, t); X.tri('o', p, t, q2); }
      }
      return { trunkR: 10 };
    }
    // shrub: a low dome of cards round a core (flowering shrubs: blossom cards)
    // (a rounded mound, lit like a crown: a smaller core and cards round it, not a dark crumpled pile)
    const rx = Math.min(Math.max(R * 0.7, H * 0.6), H * 1.1), ry = H * 0.55;
    const c = [x, g + ry * 0.9, z];
    core(X, c, rx * 0.48, ry * 0.55, col.map((v) => v * 1.1), r, { flat: 0.4, ao: 0.8 });
    cardCrown(X, c, rx, ry, col.map((v) => v * 1.08), r, sp, { count: far ? 3 : Math.round(Math.min(22, 7 + rx * mpu * 3.5)), region: REG[sp.leaf === 'spray' ? 'fine' : sp.leaf || 'broad'], blossom: sp.blossom, flat: 0.35, sizeK: 0.78, upper: 0.35, shell: 0.72 });
    return { trunkR: 8 };
  }

  const FORMS = { dome, banyan, cone, pine, column, palm, plant };

  // the size of a tree: the photo's crown radius (what is seen from above) and the species' proportions
  function sizeOf(t, sp) {
    const Rm = Math.max(0.6, Math.min(10, t.radius || (t.height || sp.h) * 0.3));
    let Hm;
    if (sp.form === 'plant') Hm = sp.h * (0.75 + Math.min(0.6, Rm / 6));
    else {
      const prop = sp.w ? Rm / sp.w : sp.h;
      const data = t.height || sp.h;
      Hm = t.source === 'osm' && t.height ? data : data * 0.4 + prop * 0.6;
      Hm = Math.max(sp.h * 0.45, Math.min(sp.h * 1.5, Hm));
    }
    return { H: Math.max(1, Math.min(32, Hm)) * U, R: Rm * U };
  }

  function colourOf(t, sp, seed) {
    const vr = rng(seed + 99), hv = (vr() - 0.5) * 0.14, lv = 0.9 + vr() * 0.18;
    const base = placeLean(photoLean(t, sp.col));
    return base.map((v, k) => v * lv * (k === 0 ? 1 + hv : k === 2 ? 1 - hv * 0.6 : 1));
  }

  // ---- far: crossed quads with an impostor rendered from the species' near model -------------------
  const impostors = new Map();
  // at most MAX_IMP impostor textures per level (each is a texture load per far chunk): later species borrow the
  // nearest one of the same form (their own colour still comes through the vertex colour)
  const MAX_IMP = 3, alias = new Map();
  function impostorOf(id0) {
    let id = alias.get(id0) || id0;
    if (!impostors.has(id) && impostors.size >= MAX_IMP) {
      const sp0 = SPECIES[id0];
      let best = null, bd = Infinity;
      for (const k of impostors.keys()) {
        const q = SPECIES[k];
        const d = (q.form === sp0.form ? 0 : 10) + (q.leaf === sp0.leaf ? 0 : 1) + Math.abs((q.w || 0.3) - (sp0.w || 0.3)) * 6 + Math.abs((q.trunk || 0.3) - (sp0.trunk || 0.3)) * 4 + (q.kind === sp0.kind ? 0 : 1);
        if (d < bd) { bd = d; best = k; }
      }
      alias.set(id0, best);
      id = best;
    }
    if (impostors.has(id)) return impostors.get(id);
    const sp = SPECIES[id];
    const Hm = sp.h, t = { x: 0, z: 0, height: Hm, radius: sp.form === 'plant' ? 1.5 : Hm * (sp.w || 0.3) };
    const tris = [];
    const r = rng(7919 + id.length * 31 + id.charCodeAt(0));
    const X = { n: 0, wide: 2.2, tri: (key, a, b, c) => { tris.push({ v: [a, b, c], alpha: key === 'a', tex: textures.get(mats[key].tex) }); }, quad: (key, a, b, c, d) => { X.tri(key, a, b, c); X.tri(key, a, c, d); } };
    const { H, R } = sizeOf(t, sp);
    const col = placeLean(sp.col).map((v) => v * 1.12);
    FORMS[sp.form](X, 0, 0, 0, H, R, sp, col, r, false);
    // its extent
    let w = 1, top = 1, cb = Infinity;
    for (const tr of tris) for (const v of tr.v) { w = Math.max(w, Math.abs(v.x), Math.abs(v.z)); top = Math.max(top, v.y); if (tr.alpha) cb = Math.min(cb, v.y); }
    w *= 1.04; top *= 1.03;
    // the wide flat crowns (rain tree, acacia, umbrella pine, banyan) also get a horizontal cap over the crown: from
    // above crossed quads read as thin crosses. Their texture is 32 x 64: the side view in the top half, the crown seen
    // from straight above (rendered too, not the side view stretched) in the bottom half
    const capped = (sp.form === 'dome' && (sp.flat || 0) >= 0.45) || sp.form === 'banyan' || (sp.form === 'pine' && sp.flat);
    const wide = 2 * w > top * 1.1;
    const yaw = Math.atan2(-light.sun[0], -light.sun[2]) + 0.8;
    let tex, sideH = 1;
    if (capped) {
      const side = rasterImpostor(tris, atlas, { w, h: top, W: 32, H: 32, yaw });
      // from above: x stays, z becomes the image's rows, height the depth (higher = nearer the camera)
      const flip = tris.filter((tr) => tr.v.every((v) => v.y > cb - (top - cb) * 0.1)).map((tr) => ({ ...tr, v: tr.v.map((v) => ({ ...v, y: v.z + w, z: -v.y })) }));
      const above = rasterImpostor(flip, atlas, { w, h: 2 * w, W: 32, H: 32, yaw: 0 });
      const bytes = new Uint8Array(side.bytes.length + above.bytes.length); bytes.set(side.bytes); bytes.set(above.bytes, side.bytes.length);
      tex = { fmt: 'rgba16', w: 32, h: 64, bytes };
      sideH = 0.5;
    } else tex = rasterImpostor(tris, atlas, { w, h: top, W: wide ? 64 : 32, H: wide ? 32 : 64, yaw });
    const label = `vgi_${id}`;
    textures.set(label, tex);
    const cap = capped ? { y: (cb + (top - cb) * 0.62) / top } : null;
    const out = { label, tex, wRatio: w / top, H, col, cap, sideH, def: { tex: label, layer: LAYER.ALPHA, combine: 'TEX_SHADE_TA', cms: 2, cmt: 2, cull: false } };
    impostors.set(id, out);
    return out;
  }
  function farTree(t, g, emit, id, sp, col) {
    const im = impostorOf(id);
    const { H } = sizeOf(t, sp);
    const x = t.x * U, z = t.z * U;
    const hh = H * 1.03, w = hh * im.wRatio;
    // per-tree colour relative to the impostor's (vertex colour <= 1)
    const vc = col.map((v, k) => Math.min(255, 255 * v / Math.max(1, im.col[k]) * 1.05));
    const a0 = (hash(t.x, t.z) % 628) / 100;
    const W = im.tex.w - 0.5, Ht = im.tex.h * im.sideH - 0.5;
    for (const a of [a0, a0 + Math.PI / 2]) {
      const dx = Math.cos(a) * w, dz = Math.sin(a) * w;
      const A = V(x - dx, g - 8, z - dz, 0.5, Ht, vc), B = V(x + dx, g - 8, z + dz, W, Ht, vc), C2 = V(x + dx, g + hh - 8, z + dz, W, 0.5, vc), D = V(x - dx, g + hh - 8, z - dz, 0.5, 0.5, vc);
      emit(`imp_${id}`, im.def, [A, B, C2]); emit(`imp_${id}`, im.def, [A, C2, D]);
    }
    if (im.cap && w * mpu >= 2.5) {
      // axis-aligned, like the top view was rendered: s along x, t along z (north = the half's first row)
      const y = g - 8 + hh * im.cap.y, k = w, h0 = im.tex.h / 2 + 0.5, h1 = im.tex.h - 0.5;
      const c = vc.map((v) => v * 1.02);
      const P0 = V(x - k, y, z - k, 0.5, h1, c), P1 = V(x + k, y, z - k, W, h1, c), P2 = V(x + k, y, z + k, W, h0, c), P3 = V(x - k, y, z + k, 0.5, h0, c);
      emit(`imp_${id}`, im.def, [P0, P1, P2]); emit(`imp_${id}`, im.def, [P0, P2, P3]);
      return { tris: 6, kind: id };
    }
    return { tris: 4, kind: id };
  }

  function build(t, g, emit, lod = 'near') {
    const id = kindFor(t);
    const sp = SPECIES[id];
    const seed = hash(t.x, t.z);
    const col = colourOf(t, sp, seed);
    if (lod === 'far') return farTree(t, g, emit, id, sp, col);
    const { H, R } = sizeOf(t, sp);
    const X = ctx(emit);
    X.low = lod === 'mid';
    X.cardK = t.crowd >= 4 ? 0.55 : t.crowd >= 2 ? 0.75 : 1;
    // (mid: the same tree with fewer cards, one crown lump, no limbs: between the near and the far distance)
    const res = FORMS[sp.form](X, t.x * U, g, t.z * U, H, R, sp, col, rng(seed + 7), lod === 'mid') || {};
    return { tris: X.n, kind: id, trunkR: res.trunkR || 12, hU: H };
  }
  // leaf cards for the forest blanket's rim and canopy top (forest.js): card(p, facing, size, colour, height) -> tris
  const forestCard = (emit, needle = false) => {
    const X = ctx(emit), r = rng(4711);
    return (p, n, sz, col, h) => {
      const before = X.n;
      const c = [p[0] - n[0] * sz * 0.45, p[1] - h * 0.25, p[2] - n[2] * sz * 0.45];
      card(X, p, n, sz, needle ? REG.needle : REG.broad, col.map((v) => v * (1.0 + r() * 0.12)), c, sz * 0.8, h * 0.6, r, { roll: (r() - 0.5) * 0.7 });
      return X.n - before;
    };
  };
  return { textures, kindFor, build, mats, forestCard, species: (id) => SPECIES[id], mix: MIX.l, iso };
}

function hash(x, z) { let h = Math.imul(Math.round(x * 10) | 0, 73856093) ^ Math.imul(Math.round(z * 10) | 0, 19349663); h ^= h >>> 13; return (h >>> 0); }

// winds a triangle so its front faces away from the point c
function outward(tri, c) {
  const [a, b, d] = tri;
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = d.x - a.x, vy = d.y - a.y, vz = d.z - a.z;
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const m = [(a.x + b.x + d.x) / 3 - c[0], (a.y + b.y + d.y) / 3 - c[1], (a.z + b.z + d.z) / 3 - c[2]];
  return n[0] * m[0] + n[1] * m[1] + n[2] * m[2] >= 0 ? tri : [a, d, b];
}
function facingDir(tri, dir) {
  const [a, b, d] = tri;
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = d.x - a.x, vy = d.y - a.y, vz = d.z - a.z;
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  return n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] >= 0 ? tri : [a, d, b];
}
