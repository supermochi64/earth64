// Water: lakes, rivers, canals, harbour basins (the scene's water areas, prep.js lakes) and streams (rivers.js), drawn
// as translucent surfaces with moving ripples.
//
// Look (docs/knowledge/engineering/water.md):
//   - colour by the water's character -- murky city canal, olive city river, muddy tropical river, milky glacial river,
//     clear alpine lake, jade desert river, clear stream -- nudged by the photo's own water colour; light shallows at
//     the banks, darker water mid-channel, a thin light rim where it laps against the shore;
//   - two ripple layers (tile 0 and tile 1 of one I8 texture: the same texels at two scales) moving at different speeds
//     and directions (the base scrolls their tile sizes every frame: header v3 scrolls, blob.js); the ripples brighten
//     and darken the vertex colour around the texture's grey, tinted by the sky's horizon colour (the reflection);
//   - rivers and streams flow: the texture's t axis runs downstream (the OSM waterway lines' direction), faster in
//     streams, very fast down falls; lakes and harbours drift slowly;
//   - the ground under the water is dimmed and tinted by the depth (bedShade: the vertex colour of the ground mesh).
// Cost: one texture load per water chunk; cells only as fine as the colour gradient needs (fine at the shore, one
// cell per chunk in open water); the far version is untextured (no load) and one fan per chunk piece.
import { balancedImage } from './photofix.js';
import { regionOf } from './ground.js';
import { triangulate, clipRect, bounds } from './geom.js';
import { LAYER } from './gbi.js';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const TEX = 64;          // ripple texture size (texels, I8: 4 KB, one load)
const GREY = 128;        // the env grey the ripples are signed around
const PERIOD = 256;      // texture coordinates are reduced by multiples of this (both tiles wrap in it)

// a tileable ripple height field (I8 64 x 64): sums of integer-frequency waves (tileable), sharpened crests and sparse
// glints. `flow`: elongated along t (streaks of a current) instead of round wavelets
function rippleTexture(seed, flow) {
  const r = rng(seed), n = TEX, v = new Float32Array(n * n);
  const waves = [];
  for (let k = 0; k < 12; k++) {
    let kx, ky;
    // calm: wavelets mostly across one wind direction; flow: long streaks along t (the current)
    if (flow) { kx = 1 + Math.floor(r() * 4); ky = Math.round((r() - 0.5) * 2.4); } else { const a = (r() - 0.5) * 1.6 + 1.57, f = 2 + r() * 5; kx = Math.round(Math.cos(a) * f); ky = Math.round(Math.sin(a) * f); }
    if (!kx && !ky) continue;
    waves.push({ kx, ky, ph: r() * 6.283, a: 1 / Math.pow(kx * kx + ky * ky, 0.35) });
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let s = 0;
    for (const q of waves) s += q.a * Math.sin(((q.kx * x + q.ky * y) / n) * 6.283 + q.ph);
    v[y * n + x] = s;
  }
  // ridged: the zero crossings of the wave sum become thin bright lines (the light caught on the wavelets' crests),
  // the rest darker -- reads as water where a plain sum reads as blotches
  let mn = Infinity, mx = -Infinity;
  for (const s of v) { mn = Math.min(mn, s); mx = Math.max(mx, s); }
  const out = new Uint8Array(n * n);
  let sum = 0;
  const f = new Float32Array(n * n);
  for (let i = 0; i < v.length; i++) {
    const t = (v[i] - mn) / (mx - mn), u = 1 - Math.abs(t * 2 - 1);
    f[i] = Math.pow(u, 3);
    sum += f[i];
  }
  const mean = sum / f.length;
  for (let i = 0; i < f.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(GREY + (f[i] - mean) * (flow ? 130 : 160))));
  return { fmt: 'i8', w: n, h: n, bytes: out };
}

export function waterTextures() {
  return new Map([['wr_calm', rippleTexture(91, false)], ['wr_flow', rippleTexture(57, true)]]);
}

// the sea's and the fountains' ripple (32 x 32 RGBA16: a soft swell + sun glints, near white: the vertex colour carries
// the colour)
export function waterTexture() {
  const w = 32, h = 32, r = rng(91), v = new Uint8Array(w * h * 2);
  const waves = Array.from({ length: 5 }, () => ({ kx: Math.round((r() - 0.5) * 6), ky: 1 + Math.round(r() * 3), ph: r() * 6.28, a: 0.5 + r() * 0.5 }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (const q of waves) s += q.a * Math.sin(((q.kx * x) / w + (q.ky * y) / h) * Math.PI * 2 + q.ph);
    s /= waves.length;
    let l = 0.82 + s * 0.16;
    if (s > 0.42) l += (s - 0.42) * 1.6;
    l = Math.max(0.55, Math.min(1, l));
    const c5 = Math.round(255 * l) >> 3, c = (c5 << 11) | (c5 << 6) | (c5 << 1) | 1;
    v[(y * w + x) * 2] = c >> 8; v[(y * w + x) * 2 + 1] = c & 255;
  }
  return { fmt: 'rgba16', w, h, bytes: v };
}

// the photo's water colour inside a ring (metres): the middle of the brightness range (no sun glare, no shadows)
export function waterColor(scene, ringMeters) {
  const img = balancedImage(scene), { w, h } = scene.sizeMeters;
  const xs = ringMeters.map((p) => p[0]), zs = ringMeters.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const inside = (x, z) => { let c = false; for (let i = 0, j = ringMeters.length - 1; i < ringMeters.length; j = i++) { const a = ringMeters[i], b = ringMeters[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const samples = [];
  const step = Math.max(0.5, Math.max(x1 - x0, z1 - z0) / 50);
  for (let z = z0; z <= z1; z += step) for (let x = x0; x <= x1; x += step) {
    if (!inside(x, z)) continue;
    const px = Math.floor(((x + w / 2) / w) * img.width), pz = Math.floor(((z + h / 2) / h) * img.height);
    if (px < 0 || pz < 0 || px >= img.width || pz >= img.height) continue;
    const o = (pz * img.width + px) * 4;
    samples.push([img.data[o], img.data[o + 1], img.data[o + 2]]);
  }
  if (samples.length < 8) return null;
  samples.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
  const mid = samples.slice(Math.floor(samples.length * 0.3), Math.floor(samples.length * 0.7));
  return [0, 1, 2].map((k) => mid.reduce((s, p) => s + p[k], 0) / mid.length);
}

// the characters: deep / shallow colour (lit, as seen at noon), alpha, ripple strength, how much the photo leans it
const CHAR = {
  murky: { deep: [44, 60, 54], shallow: [84, 96, 78], alpha: 220, rip: 0.34, photo: 0.25 },      // North-European city canals, harbours
  olive: { deep: [50, 72, 64], shallow: [92, 108, 86], alpha: 216, rip: 0.38, photo: 0.35 },     // city rivers (Seine, Spree)
  muddy: { deep: [96, 74, 46], shallow: [146, 118, 78], alpha: 238, rip: 0.36, photo: 0.4 },     // tropical white-water rivers, monsoon rivers
  glacial: { deep: [62, 112, 116], shallow: [118, 160, 154], alpha: 210, rip: 0.46, photo: 0.2 }, // milky turquoise meltwater
  alpine: { deep: [16, 64, 74], shallow: [68, 146, 136], alpha: 186, rip: 0.5, photo: 0.25 },    // clear alpine lakes
  jade: { deep: [38, 94, 84], shallow: [98, 150, 124], alpha: 208, rip: 0.48, photo: 0.3 },      // desert / canyon rivers
  lake: { deep: [28, 64, 78], shallow: [74, 118, 110], alpha: 206, rip: 0.48, photo: 0.35 },     // lowland lakes, ponds
  stream: { deep: [60, 98, 92], shallow: [118, 150, 132], alpha: 168, rip: 0.55, photo: 0.15 },  // clear shallow streams
  brownstream: { deep: [98, 82, 54], shallow: [136, 118, 84], alpha: 200, rip: 0.5, photo: 0.25 },
};

// which character a water has: its kind, the climate, the town, the photo's hue
export function waterCharacter(scene, kind, photo, { stream = false } = {}) {
  const R = regionOf(scene), biome = R.biome || 'temperate';
  const urban = (scene.buildings || []).length > 25;
  // (a brown photo means mud only where rivers carry it: warm climates, or strongly brown water)
  const warm = (R.climate || {}).temp > 18;
  const brown = photo && photo[0] > photo[2] + 10 && photo[1] > photo[2] + 2 && (warm || photo[0] > photo[2] + 30);
  const glacial = biome === 'alpine' || biome === 'ice' || (R.alpine && /river|stream/.test(kind || ''));
  if (stream) return brown && biome !== 'alpine' ? 'brownstream' : glacial ? 'glacial' : 'stream';
  // (tropical lowland rivers carry silt: the Amazon, the Chao Phraya, the Mekong are brown whatever the photo's glare says)
  if (/rainforest|savanna/.test(biome) && /river|canal|stream|drain|water/.test(kind || 'water')) return brown || biome === 'rainforest' || (warm && /river/.test(kind || '')) ? 'muddy' : 'olive';
  if (brown && /river|canal/.test(kind || '')) return 'muddy';
  if (glacial) return /lake|reservoir|pond/.test(kind || '') && !R.alpine ? 'alpine' : /river|stream|canal/.test(kind || '') ? 'glacial' : 'alpine';
  if (/desert|steppe/.test(biome) && /river/.test(kind || '')) return 'jade';
  if (urban && /canal|basin|harbour|dock|moat/.test(kind || '')) return /mediterranean/.test(biome) ? 'olive' : 'murky';
  if (/river/.test(kind || '')) return urban ? 'olive' : 'jade';
  if (/lake|reservoir|pond|water|basin/.test(kind || '')) return biome === 'boreal' || biome === 'tundra' ? 'murky' : 'lake';
  return 'olive';
}

// a water's look: colours, alpha, the ripples' tint (the sky's horizon: the reflection)
export function waterLook(scene, ringMeters, light, kind, { stream = false } = {}) {
  const photo = ringMeters ? waterColor(scene, ringMeters) : null;
  const ch = waterCharacter(scene, kind, photo, { stream });
  const C = CHAR[ch];
  // the photo leans the colours (keep its hue, not its glare: clamp the brightness to the character's range)
  const lean = (c) => {
    if (!photo) return c;
    const pl = photo[0] + photo[1] + photo[2], cl = c[0] + c[1] + c[2];
    const p = photo.map((v) => (v * cl) / Math.max(30, pl));
    return c.map((v, k) => v * (1 - C.photo) + p[k] * C.photo);
  };
  const sky = light.sky.horizon || [200, 220, 240], zen = light.sky.zenith || [60, 120, 210];
  const deep = lean(C.deep).map((v, k) => v * 0.9 + zen[k] * 0.1);
  const shallow = lean(C.shallow).map((v, k) => v * 0.92 + sky[k] * 0.08);
  const rip = sky.map((v) => Math.round(Math.min(255, v * C.rip * 1.4)));
  return { ch, deep, shallow, foam: [222, 232, 230], alpha: C.alpha, prim: rip, photo };
}

// scroll slots (base: header v3 scrolls): per flow class the two tiles' velocities (1/256 texel per frame, in the
// texture's own axes: t = downstream). Tile 1 is the texture at twice the size (shift 1).
const SLOTS = {
  still: { tile0: { ds: 9, dt: 14 }, tile1: { ds: -11, dt: 5 } },
  canal: { tile0: { ds: 4, dt: 26 }, tile1: { ds: -6, dt: 12 } },
  river: { tile0: { ds: 6, dt: 88 }, tile1: { ds: -5, dt: 40 } },
  stream: { tile0: { ds: 10, dt: 190 }, tile1: { ds: -8, dt: 96 } },
  fall: { tile0: { ds: 0, dt: 720 }, tile1: { ds: 0, dt: 430 } },
};

/**
 * Builds the water surfaces into the level model.
 *   ctx: { light, chunkSize, chunkOf, addTri, mat, textures, chunks, detail, log, V, facingV, streams (rivers.js in units) }
 * -> { tris, scrolls (for model.scrolls), stats }
 */
export function buildWater(scene, P, ctx) {
  const { light, chunkSize, chunkOf, addTri, mat, textures, chunks, detail, log, V, facingV } = ctx;
  const U = P.U;
  const farLod = detail.waterFarLod ?? 30;
  const scrolls = [], slotOf = new Map();
  const slot = (key) => {
    if (!slotOf.has(key)) { slotOf.set(key, scrolls.length); scrolls.push({ key, tile0: { ...SLOTS[key].tile0, ws: TEX, wt: TEX }, tile1: { ...SLOTS[key].tile1, ws: TEX, wt: TEX } }); }
    return slotOf.get(key);
  };
  if (P.lakes.length || (P.streams && P.streams.length)) for (const [k, t] of waterTextures()) textures.set(k, t);
  let tris = 0, farTris = 0;
  const stats = { lakes: [], streams: 0, falls: 0 };
  const rep = 5 * U; // one texture repeat per 5 m
  const minCell0 = 4.5 * U;

  // ---- the water areas
  for (const L of P.lakes) {
    if (L.sea) continue; // (the sea: level.js's own surf and shallows)
    const ringM = L.ring.map(([x, z]) => [x * P.mpu, z * P.mpu]);
    const look = waterLook(scene, ringM, light, L.town && !/river/.test(L.kind) ? "canal" : L.kind);
    // the flow: the waterway lines inside it (downstream), else a river's long axis; lakes and basins drift
    const flow = flowOf(scene, L, U);
    const cls = /river/.test(L.kind) || flow.lines ? (/canal|basin|dock|harbour/.test(L.kind) ? 'canal' : 'river') : /canal|moat/.test(L.kind) ? 'canal' : 'still';
    const sl = slot(cls);
    const tex = cls === 'still' ? 'wr_calm' : 'wr_flow';
    const key = `water_${look.ch}_${cls}`;
    const mk = mat(key, { tex, layer: LAYER.TRANSPARENT, combine: 'WATER', prim: [...look.prim, look.alpha], lodFrac: 128, env: [GREY, GREY, GREY, 255], cms: 0, cmt: 0, cull: true, scroll: sl, shift1: 1 });
    // the far version: untextured (no load), the deep colour lifted a little (the ripples' mean brightness)
    const fk = mat(`waterf_${look.ch}`, { tex: null, layer: LAYER.TRANSPARENT, combine: 'SHADE_PA', prim: [255, 255, 255, look.alpha], cull: true });
    stats.lakes.push({ kind: L.kind, ch: look.ch, flow: cls });
    // the gradient's width: shallows over the first ~third of the half width (canals ~3 m, lakes up to 14 m)
    const halfW = Math.max(2 * U, maxDist(L));
    const grad = Math.max(2.5 * U, Math.min(14 * U, halfW * 0.6));
    // cells: about three across the gradient, never under 3 m
    const minCell = Math.max(minCell0 * (/murky|olive/.test(look.ch) ? 1.6 : 1), grad / 2.5);
    const fx = flow.dir[0], fz = flow.dir[1], px = fz, pz = -fx;
    // town water (quay walls, dredged): hardly any light shallows
    const shoal = look.ch === "murky" || look.ch === "olive" ? 0.35 : 1;
    const colAt = (x, z) => {
      const d = Math.max(0, L.sampleDist(x, z));
      const f = Math.min(1, d / grad), g = f * f * (3 - 2 * f);
      // slow patches (the sky reflected unevenly, wind)
      const n = Math.sin(x * 0.0017 + z * 0.0011) * Math.sin(z * 0.0013 - x * 0.0007);
      let c = look.shallow.map((v, k) => (v + (look.deep[k] - v) * (1 - (1 - g) * shoal)) * (1 + 0.07 * n));
      const rim = Math.max(0, 1 - d / (0.45 * U));
      c = c.map((v, k) => v + (look.foam[k] - v) * rim * (shoal > 0.5 ? 0.55 : 0.2));
      return c;
    };
    const stOf = (x, z) => [((x * px + z * pz) / rep) * TEX, ((x * fx + z * fz) / rep) * TEX];
    const { pts, tris: T } = triangulate(L.ring, L.holes);
    const polys = T.map((tr) => { const poly = tr.map((i) => [pts[i][0], pts[i][1]]); return { poly, b: bounds(poly) }; });
    // the outline's edges (outer ring + holes), for "does the shore cross this cell"
    const edges = [];
    for (const r of [L.ring, ...(L.holes || [])]) for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; edges.push([a[0], a[1], b[0], b[1]]); }
    const crosses = (x0, z0, x1, z1) => edges.some(([ax, az, bx, bz]) => {
      if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(az, bz) < z0 || Math.min(az, bz) > z1) return false;
      if ((ax >= x0 && ax <= x1 && az >= z0 && az <= z1) || (bx >= x0 && bx <= x1 && bz >= z0 && bz <= z1)) return true;
      const side = (qx, qz) => (bx - ax) * (qz - az) - (bz - az) * (qx - ax);
      const s1 = side(x0, z0), s2 = side(x1, z0), s3 = side(x1, z1), s4 = side(x0, z1);
      return !((s1 > 0 && s2 > 0 && s3 > 0 && s4 > 0) || (s1 < 0 && s2 < 0 && s3 < 0 && s4 < 0));
    });
    const [lx0, lz0, lx1, lz1] = L.bbox;
    const step = chunkSize;
    for (let gz = Math.floor(lz0 / step) * step; gz < lz1; gz += step) for (let gx = Math.floor(lx0 / step) * step; gx < lx1; gx += step) {
      const cx = gx + step / 2, cz = gz + step / 2;
      // (texture coordinates relative to whole periods at the chunk's centre: in s10.5 range, seamless)
      // (re-centred per piece, in whole periods: still seamless, and big chunks at coarse scales stay in range)
      const vert = (x, z, c, s0, t0) => { const [s, t] = stOf(x, z); return V(x, L.level, z, s - s0, t - t0, c[0], c[1], c[2], 255); };
      const cname = `w_${chunkOf(cx, cz)}`, wname = `wf_${chunkOf(cx, cz)}`;
      const emitPoly = (poly, far) => {
        const pcx = poly.reduce((a, p) => a + p[0], 0) / poly.length, pcz = poly.reduce((a, p) => a + p[1], 0) / poly.length;
        const [s0, t0] = stOf(pcx, pcz).map((v) => Math.round(v / PERIOD) * PERIOD);
        const vs = poly.map(([x, z]) => {
          const xr = Math.round(x), zr = Math.round(z), c = colAt(xr, zr);
          return far ? V(xr, L.level, zr, 0, 0, c[0] * 0.8 + look.deep[0] * 0.2 + 10, c[1] * 0.8 + look.deep[1] * 0.2 + 10, c[2] * 0.8 + look.deep[2] * 0.2 + 10, 255) : vert(xr, zr, c, s0, t0);
        });
        for (let k = 1; k + 1 < vs.length; k++) {
          const t = facingV([vs[0], vs[k], vs[k + 1]], [0, 1, 0]);
          if (!t) continue;
          if (far) { addTri(wname, LAYER.TRANSPARENT, 0, fk, t); chunks.get(wname).lodNear = farLod; farTris++; }
          else { addTri(cname, LAYER.TRANSPARENT, farLod, mk, t); tris++; }
        }
      };
      // a leaf on the shore: the outline's triangles clipped to it
      const shoreLeaf = (x0, z0, x1, z1, far) => {
        for (const { poly, b } of polys) {
          if (b[2] <= x0 || b[0] >= x1 || b[3] <= z0 || b[1] >= z1) continue;
          const piece = clipRect(poly, x0, z0, x1, z1);
          if (piece.length >= 3) emitPoly(piece, far);
        }
      };
      // quadtree: open water in big quads, finer cells where the colour changes (near the shore), the outline's
      // triangles only in the cells the shore crosses; the far version: the shore cells at the chunk's size
      const cell = (x0, z0, x1, z1, far) => {
        const size = x1 - x0, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        const shore = crosses(x0, z0, x1, z1);
        if (!shore && !L.mask(mx, mz)) return;
        const lim = far ? step / 2 : minCell * 1.5;
        // (and open water too big for s10.5 texture coordinates: < ~1100 texels across (rotated by the flow: half the diagonal plus half a period < 1023), e.g. worlds at a coarser scale)
        if (size > lim && (shore || (!far && (L.sampleDist(mx, mz) < size * 0.6 + grad * 0.5 || (size * TEX) / rep > 1100)))) {
          cell(x0, z0, mx, mz, far); cell(mx, z0, x1, mz, far); cell(x0, mz, mx, z1, far); cell(mx, mz, x1, z1, far);
          return;
        }
        if (shore) shoreLeaf(x0, z0, x1, z1, far);
        else emitPoly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], far);
      };
      cell(gx, gz, gx + step, gz + step, false);
      if (farLod) cell(gx, gz, gx + step, gz + step, true);
    }
    // where the water runs into the level's edge: an apron of open water beyond it (out to the fog), so the river does
    // not end in a cliff of sky (Mario cannot get there: the border walls)
    const HX = P.W / 2, HZ = P.H / 2, APRON = 60 * U, SEG = 200;
    for (const [ax, az, ux, uz, len] of [[-HX, -HZ, 1, 0, P.W], [-HX, HZ, 1, 0, P.W], [-HX, -HZ, 0, 1, P.H], [HX, -HZ, 0, 1, P.H]]) {
      const ox = ux ? 0 : Math.sign(ax), oz = uz ? 0 : Math.sign(az); // outward
      let run = null;
      const flush = (end) => {
        if (!run) return;
        const a = [ax + ux * run - ox * 3, az + uz * run - oz * 3], b = [ax + ux * end - ox * 3, az + uz * end - oz * 3];
        const q = [a, b, [b[0] + ox * APRON, b[1] + oz * APRON], [a[0] + ox * APRON, a[1] + oz * APRON]];
        const mx = (a[0] + b[0]) / 2 - ox * 100, mz = (a[1] + b[1]) / 2 - oz * 100;
        const [s0, t0] = stOf(mx, mz).map((v) => Math.floor(v / PERIOD) * PERIOD);
        // (split along the edge so the texture coordinates stay in range)
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.min(1600, rep * 10)));
        for (let k = 0; k < n; k++) {
          const f0 = k / n, f1 = (k + 1) / n;
          const p0 = [a[0] + (b[0] - a[0]) * f0, a[1] + (b[1] - a[1]) * f0], p1 = [a[0] + (b[0] - a[0]) * f1, a[1] + (b[1] - a[1]) * f1];
          for (let r = 0; r < 4; r++) {
            const d0 = (APRON * r) / 4, d1 = (APRON * (r + 1)) / 4;
            const pts4 = [[p0[0] + ox * d0, p0[1] + oz * d0], [p1[0] + ox * d0, p1[1] + oz * d0], [p1[0] + ox * d1, p1[1] + oz * d1], [p0[0] + ox * d1, p0[1] + oz * d1]];
            const cc = (p) => { const inn = [p[0] - ox * 60, p[1] - oz * 60]; return colAt(Math.round(inn[0]), Math.round(inn[1])).map((v, k2) => v + (look.deep[k2] - v) * Math.min(1, (Math.abs(p[0] * ox + p[1] * oz) - (ox ? HX : HZ)) / (12 * U))); };
            const [cs, ct] = stOf((pts4[0][0] + pts4[2][0]) / 2, (pts4[0][1] + pts4[2][1]) / 2).map((v) => Math.round(v / PERIOD) * PERIOD); // (each quad's own centre: the apron is 60 m deep)
            const vs = pts4.map((p) => { const [s1, t1] = stOf(p[0], p[1]); const c = cc(p); return V(Math.round(p[0]), L.level, Math.round(p[1]), s1 - cs, t1 - ct, c[0], c[1], c[2], 255); });
            const cname = `w_${chunkOf(mx, mz)}`;
            for (const tri of [[vs[0], vs[1], vs[2]], [vs[0], vs[2], vs[3]]]) { const t = facingV(tri, [0, 1, 0]); if (t) { addTri(cname, LAYER.TRANSPARENT, 0, mk, t); tris++; } }
          }
        }
        run = null;
        void q; void s0; void t0;
      };
      for (let d = 0; d <= len; d += SEG) {
        const x = ax + ux * d - ox * 80, z = az + uz * d - oz * 80;
        const wetHere = d < len && L.mask(x, z);
        if (wetHere && run === null) run = d;
        if (!wetHere && run !== null) flush(Math.min(len, d));
      }
      flush(len);
    }
  }

  // ---- streams (rivers.js): a ribbon down the channel, following the surface downhill
  for (const st of P.streams || []) {
    const look = waterLook(scene, null, light, st.kind, { stream: true });
    const sl = slot('stream'), fl = slot('fall');
    const mk = mat(`stream_${look.ch}`, { tex: 'wr_flow', layer: LAYER.TRANSPARENT, combine: 'WATER', prim: [...look.prim, look.alpha], lodFrac: 128, env: [GREY, GREY, GREY, 255], cms: 0, cmt: 0, cull: true, scroll: sl, shift1: 1 });
    const fm = mat(`fall_${look.ch}`, { tex: 'wr_flow', layer: LAYER.TRANSPARENT, combine: 'WATER', prim: [200, 210, 214, Math.min(240, look.alpha + 40)], lodFrac: 128, env: [GREY, GREY, GREY, 255], cms: 0, cmt: 0, cull: true, scroll: fl, shift1: 1 });
    const fk = mat(`streamf_${look.ch}`, { tex: null, layer: LAYER.TRANSPARENT, combine: 'SHADE_PA', prim: [255, 255, 255, look.alpha], cull: true });
    const n = st.P.length;
    const fallAt = new Uint8Array(n);
    for (const k of st.falls) { fallAt[k] = 1; }
    // foam: on a fall, and a few metres below it
    const foam = new Float32Array(n);
    for (let k = 0; k < n; k++) if (fallAt[k]) for (let q = k; q < Math.min(n, k + 5); q++) foam[q] = Math.max(foam[q], q === k ? 1 : 1 - (q - k) / 5);
    // the samples kept: every 3rd on calm stretches, all near falls and bends
    const keep = [];
    for (let k = 0; k < n; k++) {
      const bend = k > 0 && k + 1 < n ? Math.abs(turn(st.P[k - 1], st.P[k], st.P[k + 1])) : 0;
      if (k === 0 || k === n - 1 || k % 3 === 0 || foam[k] > 0 || (k > 0 && foam[k - 1] > 0) || bend > 0.25 || fallAt[Math.max(0, k - 1)]) keep.push(k);
    }
    const half = st.EDGE + 0.35 * U;
    let along = 0;
    const rows = keep.map((k, i) => {
      if (i > 0) { const a = st.P[keep[i - 1]], b = st.P[k]; along += Math.hypot(b[0] - a[0], b[1] - a[1], (st.S[k] - st.S[keep[i - 1]]) * 0.0); }
      const a = st.P[Math.max(0, k - 1)], b = st.P[Math.min(n - 1, k + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
      const c = look.deep.map((v, q) => { const b = v * 0.65 + look.shallow[q] * 0.35; return b + (look.foam[q] - b) * foam[k] * 0.6; });
      const ce = look.shallow.map((v, q) => { const b = v * 0.75 + look.deep[q] * 0.25; return b + (look.foam[q] - b) * foam[k] * 0.45; });
      return { k, y: Math.round(st.S[k]), L: [st.P[k][0] + nx * half, st.P[k][1] + nz * half], R: [st.P[k][0] - nx * half, st.P[k][1] - nz * half], c, ce, t: (along / rep) * TEX, fall: fallAt[k] };
    });
    for (let i = 0; i + 1 < rows.length; i++) {
      const A = rows[i], B = rows[i + 1];
      const isFall = A.fall || (B.y < A.y - 0.9 * U * P.vscale / U);
      const t0 = Math.floor(A.t / PERIOD) * PERIOD;
      const tw = (half * 2 / rep) * TEX; // s across the width
      const ts = isFall ? 0.35 : 1; // (a fall: the streaks stretched down the drop)
      const va = (p, c, s) => V(Math.round(p[0]), A.y, Math.round(p[1]), s, (A.t - t0) * ts, c[0], c[1], c[2], 255);
      const vb = (p, c, s) => V(Math.round(p[0]), B.y, Math.round(p[1]), s, (B.t - t0) * ts, c[0], c[1], c[2], 255);
      const cx = (A.L[0] + A.R[0] + B.L[0] + B.R[0]) / 4, cz = (A.L[1] + A.R[1] + B.L[1] + B.R[1]) / 4;
      const cname = `w_${chunkOf(cx, cz)}`;
      const q = [va(A.L, A.ce, 0), va(A.R, A.ce, tw), vb(B.R, B.ce, tw), vb(B.L, B.ce, 0)];
      // (the middle line: the deeper colour; a quad = 4 triangles round its centre would double the count: the edge
      // colour is blended with the middle instead)
      const m = A.c.map((v, k2) => (v + B.c[k2]) / 2);
      q.forEach((v) => { v.r = Math.round((v.r + m[0]) / 2); v.g = Math.round((v.g + m[1]) / 2); v.b = Math.round((v.b + m[2]) / 2); });
      for (const tri of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) {
        const t = facingV(tri, [0, 1, 0]);
        if (t) { addTri(cname, LAYER.TRANSPARENT, farLod, isFall ? fm : mk, t); tris++; }
      }
      if (isFall) stats.falls++;
      if (farLod && (i % 3 === 0)) {
        const j = Math.min(rows.length - 1, i + 3), C = rows[j];
        const wname = `wf_${chunkOf(cx, cz)}`;
        const c = A.c.map((v) => v + 8);
        const f = [A.L, A.R, C.R, C.L].map((p, k2) => V(Math.round(p[0]), k2 < 2 ? A.y : C.y, Math.round(p[1]), 0, 0, c[0], c[1], c[2], 255));
        for (const tri of [[f[0], f[1], f[2]], [f[0], f[2], f[3]]]) {
          const t = facingV(tri, [0, 1, 0]);
          if (t) { addTri(wname, LAYER.TRANSPARENT, 0, fk, t); chunks.get(wname).lodNear = farLod; farTris++; }
        }
      }
    }
    stats.streams++;
  }
  log(`water: ${tris} triangles near, ${farTris} far; ${stats.lakes.map((l) => `${l.kind}:${l.ch}/${l.flow}`).join(' ')}${stats.streams ? `; ${stats.streams} streams, ${stats.falls} fall quads` : ''}; scroll slots ${scrolls.map((s) => s.key).join(',')}`);
  return { tris, farTris, scrolls, stats };
}

function turn(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
  return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
}

function maxDist(L) {
  const [x0, z0, x1, z1] = L.bbox;
  let m = 0;
  for (let j = 1; j < 16; j++) for (let i = 1; i < 16; i++) {
    const x = x0 + ((x1 - x0) * i) / 16, z = z0 + ((z1 - z0) * j) / 16;
    if (L.mask(x, z)) m = Math.max(m, L.sampleDist(x, z));
  }
  return m;
}

// the downstream direction of a water area: the scene's waterway lines inside it (length-weighted), else its long axis
function flowOf(scene, L, U) {
  let sx = 0, sz = 0, lines = 0;
  for (const w of scene.waterways || []) {
    const p = w.points;
    for (let i = 0; i + 1 < p.length; i++) {
      const mx = (p[i][0] + p[i + 1][0]) / 2 * U, mz = (p[i][1] + p[i + 1][1]) / 2 * U;
      if (!L.mask(mx, mz)) continue;
      sx += (p[i + 1][0] - p[i][0]); sz += (p[i + 1][1] - p[i][1]); lines++;
    }
  }
  const l = Math.hypot(sx, sz);
  if (lines && l > 1) return { dir: [sx / l, sz / l], lines };
  // the long axis (principal axis of the outline)
  const r = L.ring;
  const mx = r.reduce((a, p) => a + p[0], 0) / r.length, mz = r.reduce((a, p) => a + p[1], 0) / r.length;
  let a = 0, b = 0, c = 0;
  for (const [x, z] of r) { a += (x - mx) ** 2; b += (z - mz) ** 2; c += (x - mx) * (z - mz); }
  const ang = 0.5 * Math.atan2(2 * c, a - b);
  return { dir: [Math.cos(ang), Math.sin(ang)], lines: 0 };
}

/**
 * The ground under the water: dimmer and tinted with depth (the vertex colour of the ground mesh, level.js).
 * -> (x, z, y) -> [r, g, b] multipliers, or null above the water
 */
export function bedShade(scene, P, light) {
  const looks = new Map();
  const lookOf = (L) => {
    if (!looks.has(L)) {
      const lk = L.sea ? { deep: [24, 70, 96] } : waterLook(scene, L.ring.map(([x, z]) => [x * P.mpu, z * P.mpu]), light, L.kind);
      const m = Math.max(...lk.deep);
      looks.set(L, lk.deep.map((v) => 0.55 + 0.45 * v / m));
    }
    return looks.get(L);
  };
  const streamTint = [0.82, 0.92, 0.9];
  return (x, z, y) => {
    let depth = 0, tint = null;
    for (const L of P.lakes) {
      if (y >= L.level) continue;
      const [x0, z0, x1, z1] = L.bbox;
      if (x < x0 - 200 || x > x1 + 200 || z < z0 - 200 || z > z1 + 200) continue;
      if (!L.mask(x, z) && L.sampleDist(x, z) <= 0) continue;
      const d = (L.level - y) / P.vscale; // metres
      if (d > depth) { depth = d; tint = lookOf(L); }
    }
    if (P.waterAt) {
      const s = P.waterAt(x, z);
      if (s > y) { const d = (s - y) / P.vscale; if (d > depth) { depth = d; tint = streamTint; } }
    }
    if (!tint || depth <= 0.02) return null;
    // light falls off with depth (murky water fast); the colour leans towards the water's
    const k = Math.max(0.42, Math.exp(-depth * 0.32));
    return tint.map((v) => k * (1 - (1 - v) * (1 - k) * 1.6));
  };
}
