// The level's map for the base's radar (minimap) and the pause screen's big map
// (docs/knowledge/engineering/minimap.md): a stylised top-down map -- not the photo -- painted at generation time
// from the scene (roads as ribbons with a dark casing, buildings as soft blocks with a drop shadow, parks, forest,
// water with a lighter shore, plazas, railways, hill shading) and stored as CI8 tiles with one 256-colour palette.
//
//   level 0: <= 8 x 8 tiles of 32 x 32 texels (1 texel overlap: 31 new texels per tile) over the whole level, in the
//            blob's RAM part (<= 64 KB): the radar draws a few of them every frame, the big map when zoomed out
//   level 1: twice the texels (<= 16 x 16 tiles, <= 256 KB) in the ROM after the pages: the base DMAs it into a
//            piece of its page cache while the game is paused (the big map zoomed in)
//   labels:  the biggest named streets in the local script (text.js), IA8 strips in the ROM, drawn upright on the big
//            map at 1:1
//
// Plain ES module, no DOM (browser + Node).
import { MAT } from './ground.js';
import { pointInRing } from './geom.js';

export const MAP_TILE = 32;      // texels per tile edge
export const MAP_STEP = 31;      // new texels per tile (one texel overlap, so bilinear filtering never sees a seam)
export const MAP_VERSION = 1;    // 2: with the fine level (struct E64Map.fine)
export const MAP_HEADER = 0x60;  // struct E64Map (base/src/earth64/e64.h)
// the fine level's texel (world units): about one texel per radar pixel while Mario stands (e64_map.c R_WALK / RAD_HW)
export const MAP_FINE_UPT = 105;
// the base's radar tile cache in RAM when the map has a fine level (e64_map.c RADAR_CACHE tiles + its tables)
export const MAP_FINE_CACHE = 40 * 1024 + 512;
export const MAP_LABEL = 16;     // struct E64MapLabel

// ---- the look: a dark slate map (reads well over the bright 3D world, the blips pop on it) ----------------------
export const C = {
  void: [24, 30, 38],          // outside the level
  edge: [96, 110, 122],        // the level's border line
  land: [58, 66, 72],          // ground nothing else claims
  paved: [66, 73, 79],         // carriageway / parking surface off the road lines
  ped: [82, 88, 92],           // pavements, plazas, cobbles
  plaza: [92, 96, 98],
  park: [56, 92, 66],
  lawn: [62, 100, 70],
  forest: [44, 80, 54],
  treeDot: [36, 66, 44],
  field: [86, 96, 64],
  scrub: [86, 88, 66],
  dirt: [88, 82, 70],
  sand: [146, 132, 98],
  rock: [96, 94, 92],
  snow: [206, 214, 222],
  wetland: [60, 92, 88],
  rail: [70, 68, 66],
  water: [28, 70, 112],
  waterDeep: [22, 58, 98],
  shore: [64, 118, 162],
  shoreLine: [128, 176, 208],
  bldLow: [110, 115, 124],
  bldHigh: [140, 146, 158],
  bldWorship: [150, 128, 104],
  bldEdge: [40, 44, 50],
  casing: [30, 33, 37],
  roadMotor: [240, 190, 92],
  roadPrimary: [244, 228, 178],
  roadSecondary: [236, 236, 226],
  roadTertiary: [218, 222, 220],
  roadMinor: [196, 202, 204],
  roadService: [160, 166, 170],
  roadPed: [146, 148, 146],
  path: [150, 156, 158],
  railLine: [150, 152, 156],
};

// road classes: fill colour, the minimum width in map texels (so a road never vanishes on a big map), casing
const ROADS = [
  [/^(motorway|trunk)(_link)?$/, { fill: C.roadMotor, min: 3.0, casing: 0.6, z: 6 }],
  [/^primary(_link)?$/, { fill: C.roadPrimary, min: 2.7, casing: 0.55, z: 5 }],
  [/^secondary(_link)?$/, { fill: C.roadSecondary, min: 2.4, casing: 0.55, z: 4 }],
  [/^tertiary(_link)?$/, { fill: C.roadTertiary, min: 2.1, casing: 0.5, z: 3 }],
  [/^(residential|unclassified|road|living_street|busway)$/, { fill: C.roadMinor, min: 1.8, casing: 0.5, z: 2 }],
  [/^service$/, { fill: C.roadService, min: 1.3, casing: 0.45, z: 1 }],
  [/^pedestrian$/, { fill: C.roadPed, min: 1.5, casing: 0.35, z: 0.5 }],
  [/^(footway|path|cycleway|steps|track|corridor|bridleway)$/, { fill: C.path, min: 0.75, casing: 0, z: 0, thin: true, maxW: 1.1 }],
];
export const roadStyle = (kind) => { for (const [re, st] of ROADS) if (re.test(kind || '')) return st; return null; };

// the ground material (ground.js MAT) -> base colour
function matColor(m) {
  switch (m) {
    case MAT.ASPHALT: case MAT.MARK: case MAT.MARK_Y: case MAT.MANHOLE: return C.paved;
    case MAT.SIDEWALK: case MAT.TACTILE: case MAT.KERB: case MAT.QUAY: return C.ped;
    case MAT.PLAZA: case MAT.COBBLE: return C.plaza;
    case MAT.GRASS: return C.park;
    case MAT.LAWN: return C.lawn;
    case MAT.FOREST: case MAT.CANOPY: return C.forest;
    case MAT.FIELD: return C.field;
    case MAT.SCRUB: case MAT.DRYGRASS: return C.scrub;
    case MAT.DIRT: case MAT.SOIL: case MAT.GRAVEL: return C.dirt;
    case MAT.SAND: case MAT.BEACH: return C.sand;
    case MAT.ROCK: case MAT.SCREE: return C.rock;
    case MAT.SNOW: return C.snow;
    case MAT.WETLAND: return C.wetland;
    case MAT.RAIL: return C.rail;
    default: return C.land;
  }
}
// the class colours (index 0 = void, 1 = water: tcls)
const COLORS = [C.void, C.water, C.land, C.paved, C.ped, C.plaza, C.park, C.lawn, C.forest, C.field, C.scrub, C.dirt, C.sand, C.rock, C.snow, C.wetland, C.rail];
const isGreen = (m) => m === MAT.GRASS || m === MAT.LAWN || m === MAT.FOREST || m === MAT.CANOPY || m === MAT.WETLAND;

// ---- a supersampled RGB canvas over one map level ----------------------------------------------------------------
export class Canvas {
  constructor(tw, th, ss, minX, minZ, upt) {
    this.tw = tw; this.th = th; this.ss = ss; this.w = tw * ss; this.h = th * ss;
    this.minX = minX; this.minZ = minZ; this.upt = upt;
    this.rgb = new Float32Array(this.w * this.h * 3);
  }
  // world units of pixel (i, j)'s centre: texel k's centre is at minX + k * upt (the RDP samples texel k at s = k)
  x(i) { return this.minX + ((i + 0.5) / this.ss - 0.5) * this.upt; }
  z(j) { return this.minZ + ((j + 0.5) / this.ss - 0.5) * this.upt; }
  // pixel coordinate (continuous) of a world position
  pi(x) { return ((x - this.minX) / this.upt + 0.5) * this.ss - 0.5; }
  pj(z) { return ((z - this.minZ) / this.upt + 0.5) * this.ss - 0.5; }
  set(p, c, a = 1) {
    const o = p * 3;
    if (a >= 1) { this.rgb[o] = c[0]; this.rgb[o + 1] = c[1]; this.rgb[o + 2] = c[2]; return; }
    this.rgb[o] += (c[0] - this.rgb[o]) * a; this.rgb[o + 1] += (c[1] - this.rgb[o + 1]) * a; this.rgb[o + 2] += (c[2] - this.rgb[o + 2]) * a;
  }
  // even-odd scanline fill of rings (world units) -> fn(pixel index)
  fill(rings, fn) {
    let zmin = Infinity, zmax = -Infinity;
    for (const r of rings) for (const p of r) { zmin = Math.min(zmin, p[1]); zmax = Math.max(zmax, p[1]); }
    const j0 = Math.max(0, Math.ceil(this.pj(zmin))), j1 = Math.min(this.h - 1, Math.floor(this.pj(zmax)));
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      const z = this.z(j);
      xs.length = 0;
      for (const r of rings) for (let k = 0; k < r.length; k++) {
        const a = r[k], b = r[(k + 1) % r.length];
        if ((a[1] <= z) !== (b[1] <= z)) xs.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil(this.pi(xs[k]))), i1 = Math.min(this.w - 1, Math.floor(this.pi(xs[k + 1])));
        for (let i = i0; i <= i1; i++) fn(j * this.w + i);
      }
    }
  }
  // a polyline of width wPx (pixels) with round joins and caps -> fn(pixel index, distance from the centre line)
  stroke(pts, wPx, fn) {
    const r = wPx / 2;
    for (let k = 0; k + 1 < pts.length; k++) {
      const ax = this.pi(pts[k][0]), az = this.pj(pts[k][1]), bx = this.pi(pts[k + 1][0]), bz = this.pj(pts[k + 1][1]);
      const i0 = Math.max(0, Math.floor(Math.min(ax, bx) - r)), i1 = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx) + r));
      const j0 = Math.max(0, Math.floor(Math.min(az, bz) - r)), j1 = Math.min(this.h - 1, Math.ceil(Math.max(az, bz) + r));
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        let t = L2 > 0 ? ((i - ax) * dx + (j - az) * dz) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = i - (ax + t * dx), ez = j - (az + t * dz), d = Math.sqrt(ex * ex + ez * ez);
        if (d <= r) fn(j * this.w + i, d, k, t);
      }
    }
  }
  // box filter down to texels -> Uint8 RGB
  down() {
    const { tw, th, ss, w } = this, out = new Uint8Array(tw * th * 3), n = ss * ss;
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      let r = 0, g = 0, b = 0;
      for (let a = 0; a < ss; a++) for (let c = 0; c < ss; c++) { const o = ((ty * ss + a) * w + tx * ss + c) * 3; r += this.rgb[o]; g += this.rgb[o + 1]; b += this.rgb[o + 2]; }
      const o = (ty * tw + tx) * 3;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
    return out;
  }
}

// chamfer distance (pixels) to the nearest pixel where mask == 0, for mask == 1 pixels (capped)
export function distanceIn(mask, w, h, cap = 64) {
  const d = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) d[p] = mask[p] ? cap : 0;
  const D1 = 1, D2 = Math.SQRT2;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = j * w + i; if (!d[p]) continue;
    let v = d[p];
    if (i > 0) v = Math.min(v, d[p - 1] + D1);
    if (j > 0) { v = Math.min(v, d[p - w] + D1); if (i > 0) v = Math.min(v, d[p - w - 1] + D2); if (i < w - 1) v = Math.min(v, d[p - w + 1] + D2); }
    d[p] = v;
  }
  for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
    const p = j * w + i; if (!d[p]) continue;
    let v = d[p];
    if (i < w - 1) v = Math.min(v, d[p + 1] + D1);
    if (j < h - 1) { v = Math.min(v, d[p + w] + D1); if (i < w - 1) v = Math.min(v, d[p + w + 1] + D2); if (i > 0) v = Math.min(v, d[p + w - 1] + D2); }
    d[p] = v;
  }
  return d;
}

export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// one level painted: (scene, P, G) -> Canvas
function paintLevel(L, scene, P, G, ctx) {
  const { tw, th, ss, upt } = L;
  const cv = new Canvas(tw, th, ss, L.minX, L.minZ, upt);
  const U = P.U, hx = P.W / 2, hz = P.H / 2;
  const pxPerTexel = ss, pxPerUnit = ss / upt;
  const W = cv.w, H = cv.h, N = W * H;

  // ---- the ground: the materials of ground.js, as calm areas: a class per texel (the most common one of its samples),
  // specks smaller than a few texels taken by their surroundings, the class colours bilinear between texel centres
  // (smooth edges, no photo noise); the water at full resolution (a crisp shore); outside the level: void
  const cls = new Uint8Array(N);        // 0 void, 1 land, 2 water
  const urban = !!(G && G.region && G.region.urban);
  const groupOf = (m) => {
    if (m === MAT.WATER) return 1;
    let c = matColor(m);
    // leftover town ground (dirt, scrub, rock patches between buildings) is noise on a city map
    if (urban && (c === C.dirt || c === C.scrub || c === C.rock || c === C.field)) c = C.land;
    if (c === C.paved) c = C.land;
    return COLORS.indexOf(c);
  };
  const tcls = new Uint8Array(tw * th);   // texel class (index into COLORS), 0 = void
  {
    const cnt = new Uint16Array(COLORS.length);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      cnt.fill(0);
      for (let a = 0; a < ss; a++) for (let c = 0; c < ss; c++) {
        const x = cv.x(tx * ss + c), z = cv.z(ty * ss + a);
        if (Math.abs(x) > hx || Math.abs(z) > hz) { cnt[0]++; continue; }
        cnt[G ? groupOf(G.materialAt(x / U, z / U)) : COLORS.indexOf(C.land)]++;
      }
      let best = 0; for (let k = 1; k < cnt.length; k++) if (cnt[k] > cnt[best]) best = k;
      tcls[ty * tw + tx] = best;
    }
    // majority filter (5 x 5): a class holding < 6 of the 25 texels around gives way to the most common one
    const src = tcls.slice();
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const me = src[ty * tw + tx];
      if (me === 0 || me === 1) continue;
      cnt.fill(0);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = tx + dx, y = ty + dy;
        if (x < 0 || y < 0 || x >= tw || y >= th) continue;
        cnt[src[y * tw + x]]++;
      }
      if (cnt[me] >= 6) continue;
      let best = me; for (let k = 2; k < cnt.length; k++) if (cnt[k] > cnt[best]) best = k;
      tcls[ty * tw + tx] = best;
    }
  }
  for (let j = 0; j < H; j++) {
    const z = cv.z(j);
    const fz = Math.max(0, Math.min(th - 1.001, (j + 0.5) / ss - 0.5)), b = Math.floor(fz), v = fz - b;
    for (let i = 0; i < W; i++) {
      const x = cv.x(i), p = j * W + i;
      if (Math.abs(x) > hx || Math.abs(z) > hz) { cv.set(p, C.void); continue; }
      if (G ? G.materialAt(x / U, z / U) === MAT.WATER : false) { cls[p] = 2; continue; }
      cls[p] = 1;
      const fx = Math.max(0, Math.min(tw - 1.001, (i + 0.5) / ss - 0.5)), a = Math.floor(fx), u = fx - a;
      const o = p * 3;
      const k00 = tcls[b * tw + a], k10 = tcls[b * tw + a + 1], k01 = tcls[(b + 1) * tw + a], k11 = tcls[(b + 1) * tw + a + 1];
      for (let c = 0; c < 3; c++) {
        const col = (k) => (k <= 1 ? C.land : COLORS[k])[c];
        cv.rgb[o + c] = (col(k00) * (1 - u) + col(k10) * u) * (1 - v) + (col(k01) * (1 - u) + col(k11) * u) * v;
      }
    }
  }
  // water bodies the ground raster may not have (no ground: photoGround) -- the scene's outlines
  if (!G) for (const wb of scene.water || []) cv.fill([wb.outline.map(([x, z]) => [x * U, z * U]), ...(wb.holes || []).map((h) => h.map(([x, z]) => [x * U, z * U]))], (p) => { if (cls[p]) cls[p] = 2; });

  // ---- hill shading on land (light from the north-west, like a classic relief map)
  {
    const e = Math.max(upt * 1.5, 3 * U), Lx = -0.55, Lz = -0.55, Ly = 0.63;
    const k0 = Ly;
    // the scene's own heights (metres; P.height has the lake beds dug in: steep fake slopes round every pond)
    const { gw, gh, heights } = scene.ground, sw = scene.sizeMeters.w, sh = scene.sizeMeters.h;
    const hm = (xu, zu) => {
      const gx = Math.max(0, Math.min(gw, ((xu / U + sw / 2) / sw) * gw)), gz = Math.max(0, Math.min(gh, ((zu / U + sh / 2) / sh) * gh));
      const i = Math.min(gw - 1, Math.floor(gx)), j = Math.min(gh - 1, Math.floor(gz)), fx = gx - i, fz = gz - j;
      const at = (a, b) => { const v = heights[b * (gw + 1) + a]; return Number.isFinite(v) ? v : 0; };
      return ((at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz) * U;
    };
    const shade = new Float32Array(tw * th);
    let any = false;
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const x = L.minX + tx * upt, z = L.minZ + ty * upt;
      if (Math.abs(x) > hx + upt || Math.abs(z) > hz + upt) { shade[ty * tw + tx] = 1; continue; }
      const cx = Math.max(-hx, Math.min(hx, x)), cz = Math.max(-hz, Math.min(hz, z));
      const dx = (hm(Math.min(hx, cx + e), cz) - hm(Math.max(-hx, cx - e), cz)) / (2 * e);
      const dz = (hm(cx, Math.min(hz, cz + e)) - hm(cx, Math.max(-hz, cz - e))) / (2 * e);
      const n = [-dx, 1, -dz], l = Math.hypot(n[0], n[1], n[2]);
      const d = (n[0] * Lx + n[1] * Ly + n[2] * Lz) / l;
      // (only real relief: the DEM's bumps in a flat city would just be noise)
      const g = Math.hypot(dx, dz), wgt = clamp01((g - 0.06) / 0.14);
      const s = Math.max(0.7, Math.min(1.18, 1 + (d - k0) * 1.1 * wgt));
      shade[ty * tw + tx] = s;
      if (Math.abs(s - 1) > 0.02) any = true;
    }
    if (any) {
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const p = j * W + i;
        if (cls[p] !== 1) continue;
        // bilinear between texel centres
        const fx = Math.max(0, Math.min(tw - 1.001, (i + 0.5) / ss - 0.5)), fz = Math.max(0, Math.min(th - 1.001, (j + 0.5) / ss - 0.5));
        const a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b;
        const s = (shade[b * tw + a] * (1 - u) + shade[b * tw + a + 1] * u) * (1 - v) + (shade[(b + 1) * tw + a] * (1 - u) + shade[(b + 1) * tw + a + 1] * u) * v;
        const o = p * 3;
        cv.rgb[o] *= s; cv.rgb[o + 1] *= s; cv.rgb[o + 2] *= s;
      }
    }
  }

  // ---- water: deep in the middle, a lighter band along the shore and a bright line right at it
  {
    const wm = new Uint8Array(N);
    for (let p = 0; p < N; p++) wm[p] = cls[p] === 2 ? 1 : 0;
    const d = distanceIn(wm, W, H, 12 * pxPerTexel);
    for (let p = 0; p < N; p++) {
      if (!wm[p]) continue;
      const t = d[p] / pxPerTexel; // texels from the shore
      let c = mix(C.water, C.waterDeep, clamp01((t - 2) / 8));
      if (t < 2.2) c = mix(C.shore, c, clamp01((t - 0.6) / 1.6));
      if (t < 0.55) c = C.shoreLine;
      cv.set(p, c);
    }
  }

  // ---- trees: soft darker dots (parks read as parks)
  if (G && G.trees) {
    for (const t of G.trees) {
      const r = Math.max(0.45 * pxPerTexel, (t.radius || 2.5) * U * pxPerUnit * 0.8);
      const ci = cv.pi(t.x * U), cj = cv.pj(t.z * U);
      for (let j = Math.max(0, Math.floor(cj - r)); j <= Math.min(H - 1, Math.ceil(cj + r)); j++) for (let i = Math.max(0, Math.floor(ci - r)); i <= Math.min(W - 1, Math.ceil(ci + r)); i++) {
        const p = j * W + i, dd = Math.hypot(i - ci, j - cj);
        if (dd > r || cls[p] !== 1) continue;
        cv.set(p, C.treeDot, 0.55 * clamp01((r - dd) / Math.max(1, r * 0.5)) + 0.25);
      }
    }
  }

  // ---- roads: casings of everything first, then the fills (junctions merge cleanly); bridges on top
  const roads = (scene.roads || []).map((r) => ({ r, st: roadStyle(r.kind) })).filter((o) => o.st && o.r.points && o.r.points.length >= 2);
  const wPx = (o) => {
    const real = (o.r.width || 4) * U * pxPerUnit;
    let w = Math.max(real, o.st.min * pxPerTexel);
    if (o.st.maxW) w = Math.min(w, o.st.maxW * pxPerTexel);
    return w;
  };
  const ptsU = (r) => r.points.map(([x, z]) => [x * U, z * U]);
  const tiers = [roads.filter((o) => !o.r.bridge), roads.filter((o) => o.r.bridge)];
  for (const tier of tiers) {
    tier.sort((a, b) => a.st.z - b.st.z);
    for (const o of tier) {
      if (o.r.bridge) cv.stroke(ptsU(o.r), wPx(o) + 2 * (o.st.casing + 0.9) * pxPerTexel, (p) => cv.set(p, [0, 0, 0], 0.3));
      if (o.st.casing > 0 || o.r.bridge) cv.stroke(ptsU(o.r), wPx(o) + 2 * Math.max(o.st.casing, 0.45) * pxPerTexel, (p) => cv.set(p, C.casing));
    }
    for (const o of tier) {
      const pts = ptsU(o.r), w = wPx(o);
      if (o.st.thin && upt * P.mpu * 2.2 < 4) {
        // (a fine level, ~1 m a texel: dashes of a few texels read as stipple along every sidewalk: a soft solid line)
        cv.stroke(pts, w, (p) => cv.set(p, o.st.fill, o.r.kind === 'steps' ? 0.7 : 0.5));
      } else if (o.st.thin) {
        // paths: a dashed light line (steps: short dashes)
        const dash = (o.r.kind === 'steps' ? 0.7 : 2.2) * pxPerTexel, gap = (o.r.kind === 'steps' ? 0.6 : 1.1) * pxPerTexel;
        const lens = [0];
        for (let k = 0; k + 1 < pts.length; k++) lens.push(lens[k] + Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]) * pxPerUnit);
        cv.stroke(pts, w, (p, d, k, t) => { const s = lens[k] + t * (lens[k + 1] - lens[k]); if (s % (dash + gap) < dash) cv.set(p, o.st.fill, 0.85); });
      } else {
        cv.stroke(pts, w, (p) => cv.set(p, o.st.fill));
      }
    }
  }
  // railways (if the scene has them as lines): a light line with dark ties
  for (const r of scene.roads || []) {
    if (!/^(rail|light_rail|tram|subway|narrow_gauge)$/.test(r.kind || '') || !r.points) continue;
    const pts = ptsU(r);
    cv.stroke(pts, 1.6 * pxPerTexel, (p) => cv.set(p, C.casing));
    cv.stroke(pts, 0.7 * pxPerTexel, (p) => cv.set(p, C.railLine));
  }

  // ---- buildings: a drop shadow to the south-east, then the block (lighter when taller), a dark edge
  const blds = (scene.buildings || []).filter((b) => b.outline && b.outline.length >= 3);
  const bldRings = blds.map((b) => [b.outline.map(([x, z]) => [x * U, z * U]), ...(b.holes || []).map((h) => h.map(([x, z]) => [x * U, z * U]))]);
  {
    const shadow = new Uint8Array(N);
    blds.forEach((b, k) => {
      const hM = (b.height || 8) + 0;
      const off = Math.min(2.6, 0.55 + hM / 45) * upt; // units
      const rings = bldRings[k].map((r) => r.map(([x, z]) => [x + off * 0.8, z + off]));
      cv.fill(rings, (p) => { shadow[p] = 1; });
    });
    for (let p = 0; p < N; p++) if (shadow[p] && cls[p]) { const o = p * 3; cv.rgb[o] *= 0.6; cv.rgb[o + 1] *= 0.6; cv.rgb[o + 2] *= 0.62; }
  }
  const worship = /church|cathedral|chapel|religious|temple|mosque|synagogue|basilica|monastery|shrine|place_of_worship/;
  // low buildings first (a tower drawn over its podium)
  const order = blds.map((b, k) => k).sort((a, b) => ((blds[a].height || 0) + (blds[a].minHeight || 0)) - ((blds[b].height || 0) + (blds[b].minHeight || 0)));
  for (const k of order) {
    const b = blds[k];
    const top = (b.height || 8) + (b.base != null && b.groundMean != null ? 0 : 0);
    const t = clamp01((top - 6) / 70);
    let c = mix(C.bldLow, C.bldHigh, Math.pow(t, 0.7));
    if (worship.test(String(b.kind || '')) || worship.test(String(b.name || ''))) c = C.bldWorship;
    cv.fill(bldRings[k], (p) => cv.set(p, c));
    // the edge: darker outline, and a light rim on the north-west sides (a hint of relief)
    for (const ring of bldRings[k]) {
      const closed = [...ring, ring[0]];
      cv.stroke(closed, Math.max(1, 0.32 * pxPerTexel), (p) => cv.set(p, C.bldEdge, 0.7));
    }
  }

  // ---- the level's edge: a thin light line, so the border reads on the radar
  {
    const lw = 0.5 * pxPerTexel;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = cv.x(i), z = cv.z(j);
      const dx = Math.abs(Math.abs(x) - hx) * pxPerUnit, dz = Math.abs(Math.abs(z) - hz) * pxPerUnit;
      if ((dx < lw && Math.abs(z) <= hz + lw / pxPerUnit) || (dz < lw && Math.abs(x) <= hx + lw / pxPerUnit)) cv.set(j * W + i, C.edge, 0.8);
    }
  }
  return cv;
}

// ---- palette: RGB555 histogram -> median cut to 256 colours (+ a couple of k-means passes) --------------------------
export function makePalette(images, size = 256) {
  const hist = new Map();
  for (const img of images) for (let p = 0; p < img.length; p += 3) {
    const k = ((img[p] >> 3) << 10) | ((img[p + 1] >> 3) << 5) | (img[p + 2] >> 3);
    hist.set(k, (hist.get(k) || 0) + 1);
  }
  const keys = [...hist.keys()].sort((a, b) => a - b);
  const cols = keys.map((k) => ({ c: [(k >> 10) & 31, (k >> 5) & 31, k & 31], n: hist.get(k) }));
  let boxes = [cols];
  if (cols.length > size) {
    while (boxes.length < size) {
      // split the box with the biggest weighted spread
      let bi = -1, best = -1, axis = 0;
      boxes.forEach((b, i) => {
        if (b.length < 2) return;
        for (let a = 0; a < 3; a++) {
          let lo = 99, hi = -1, n = 0;
          for (const e of b) { lo = Math.min(lo, e.c[a]); hi = Math.max(hi, e.c[a]); n += e.n; }
          const score = (hi - lo) * Math.sqrt(n);
          if (score > best) { best = score; bi = i; axis = a; }
        }
      });
      if (bi < 0 || best <= 0) break;
      const b = boxes[bi].slice().sort((p, q) => p.c[axis] - q.c[axis] || p.c[(axis + 1) % 3] - q.c[(axis + 1) % 3] || p.c[(axis + 2) % 3] - q.c[(axis + 2) % 3]);
      const total = b.reduce((a, e) => a + e.n, 0);
      let acc = 0, cut = 1;
      for (let i = 0; i < b.length - 1; i++) { acc += b[i].n; if (acc >= total / 2) { cut = i + 1; break; } }
      boxes.splice(bi, 1, b.slice(0, cut), b.slice(cut));
    }
  } else boxes = cols.map((e) => [e]);
  let pal = boxes.map((b) => {
    let n = 0; const s = [0, 0, 0];
    for (const e of b) { n += e.n; for (let a = 0; a < 3; a++) s[a] += e.c[a] * e.n; }
    return s.map((v) => v / n);
  });
  const nearest = (c) => { let bi = 0, bd = Infinity; for (let i = 0; i < pal.length; i++) { const q = pal[i], d = (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  for (let it = 0; it < 3 && cols.length > size; it++) {
    const acc = pal.map(() => [0, 0, 0, 0]);
    for (const e of cols) { const i = nearest(e.c); for (let a = 0; a < 3; a++) acc[i][a] += e.c[a] * e.n; acc[i][3] += e.n; }
    pal = pal.map((q, i) => (acc[i][3] ? acc[i].slice(0, 3).map((v) => v / acc[i][3]) : q));
  }
  pal = pal.map((q) => q.map((v) => Math.max(0, Math.min(31, Math.round(v)))));
  while (pal.length < size) pal.push([0, 0, 0]);
  const index = new Map();
  for (const e of cols) index.set(((e.c[0]) << 10) | (e.c[1] << 5) | e.c[2], nearest(e.c));
  const lookup = (r, g, b) => index.get(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
  return { pal, lookup, colors: cols.length };
}

// ---- street-name labels for the big map (the local script, text.js) ------------------------------------------------
function makeLabels(scene, P, T, { max = 18, px = 12 } = {}) {
  if (!T) return [];
  const U = P.U;
  // named roads, merged by name: total length, the longest stretch's middle as the anchor
  const byName = new Map();
  for (const r of scene.roads || []) {
    if (!r.name || !r.points || r.points.length < 2 || /^(footway|path|steps|corridor|cycleway|service|track)$/.test(r.kind || '')) continue;
    let len = 0;
    for (let k = 0; k + 1 < r.points.length; k++) len += Math.hypot(r.points[k + 1][0] - r.points[k][0], r.points[k + 1][1] - r.points[k][1]);
    const e = byName.get(r.name) || { name: r.name, len: 0, best: null, bestLen: 0, rank: 0 };
    e.len += len;
    const st = roadStyle(r.kind);
    e.rank = Math.max(e.rank, st ? st.z : 0);
    if (len > e.bestLen) { e.bestLen = len; e.best = r; }
    byName.set(r.name, e);
  }
  const list = [...byName.values()].filter((e) => e.len > 25).sort((a, b) => b.rank - a.rank || b.len - a.len);
  const out = [];
  for (const e of list) {
    if (out.length >= max) break;
    let text = e.name.trim();
    if (!text || !T.covers(text)) continue;
    // the anchor: the middle of the longest stretch (by length)
    const pts = e.best.points;
    let total = 0; for (let k = 0; k + 1 < pts.length; k++) total += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
    let acc = 0, ax = pts[0][0], az = pts[0][1];
    for (let k = 0; k + 1 < pts.length; k++) {
      const l = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
      if (acc + l >= total / 2) { const t = (total / 2 - acc) / Math.max(l, 1e-6); ax = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t; az = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t; break; }
      acc += l;
    }
    const x = ax * U, z = az * U;
    if (Math.abs(x) > P.W / 2 - 300 || Math.abs(z) > P.H / 2 - 300) continue;
    let img;
    try { img = labelImage(T, text, px); } catch { continue; }
    if (!img) continue;
    out.push({ name: text, x: Math.round(x), z: Math.round(z), rank: e.rank, len: e.len, ...img });
  }
  return out;
}

// text -> IA8 (white letters on a dark halo), width a multiple of 8 (<= 160): em = the font size in pixels
function labelImage(T, text, em) {
  const L = T.layout(text, {});
  const inkW = L.ink.right - L.ink.left, inkH = L.ink.top - L.ink.bot;
  if (!(inkW > 0 && inkH > 0)) return null;
  const s = em;
  const tw = Math.ceil(inkW * s) + 4;
  if (tw > 156) return null;
  const w = Math.ceil(tw / 8) * 8, h = Math.min(24, Math.ceil(inkH * s) + 4);
  const cov = T.rast.draw(L.glyphs, w, h, (w - inkW * s) / 2 - L.ink.left * s, 2 + L.ink.top * s, s, s);
  // halo: the coverage dilated by ~1.2 px
  const halo = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      m = Math.max(m, cov[yy * w + xx] * (dx && dy ? 0.7 : 1));
    }
    halo[y * w + x] = m;
  }
  const ia = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const c = Math.min(1, cov[p]), a = Math.min(1, Math.max(c, halo[p] * 0.85));
    const i = a > 0 ? c / a : 0; // white over the dark halo
    ia[p] = (Math.round(Math.min(1, i) * 15) << 4) | Math.round(a * 15);
  }
  return { w, h, ia };
}

// ---- the map ----------------------------------------------------------------------------------------------------
// scene: the compiled scene (compileLevel's, island included); P: prepScene's; G: ground.js composeGround's (or null);
// T: the signs' text engine (or null: no labels)
export function buildMap(scene, P, G, { T = null, tiles0 = 8, ss0 = 4, ss1 = 3, labels = true, fine = true, log = () => {} } = {}) {
  const t0 = Date.now();
  const W = P.W, H = P.H;
  const upt0 = Math.max(W, H) / (tiles0 * MAP_STEP);
  const levels = [];
  for (const [upt, ss] of [[upt0, ss0], [upt0 / 2, ss1]]) {
    const nx = Math.max(1, Math.ceil(W / (MAP_STEP * upt) - 1e-6)), nz = Math.max(1, Math.ceil(H / (MAP_STEP * upt) - 1e-6));
    const tw = nx * MAP_STEP + 1, th = nz * MAP_STEP + 1;
    const L = { upt, ss, nx, nz, tw, th, minX: -(nx * MAP_STEP * upt) / 2, minZ: -(nz * MAP_STEP * upt) / 2 };
    L.rgb = paintLevel(L, scene, P, G, {}).down();
    levels.push(L);
  }
  // a big level (a world): the radar would magnify level 0 four times and more; a third level at about one texel
  // per radar pixel, kept in ROM, streamed tile by tile around Mario (e64_map.c tile caches)
  if (fine && levels[1].upt > 1.3 * MAP_FINE_UPT) {
    const upt = MAP_FINE_UPT, ss = 2;
    const nx = Math.max(1, Math.ceil(W / (MAP_STEP * upt) - 1e-6)), nz = Math.max(1, Math.ceil(H / (MAP_STEP * upt) - 1e-6));
    const tw = nx * MAP_STEP + 1, th = nz * MAP_STEP + 1;
    const L = { upt, ss, nx, nz, tw, th, minX: -(nx * MAP_STEP * upt) / 2, minZ: -(nz * MAP_STEP * upt) / 2 };
    L.rgb = paintLevel(L, scene, P, G, {}).down();
    levels.push(L);
  }
  const { pal, lookup, colors } = makePalette(levels.map((L) => L.rgb));
  const tlut = new Uint8Array(512);
  pal.forEach((c, i) => { const v = (c[0] << 11) | (c[1] << 6) | (c[2] << 1) | 1; tlut[2 * i] = v >> 8; tlut[2 * i + 1] = v & 255; });
  for (const L of levels) {
    const idx = new Uint8Array(L.tw * L.th);
    for (let p = 0; p < idx.length; p++) idx[p] = lookup(L.rgb[3 * p], L.rgb[3 * p + 1], L.rgb[3 * p + 2]);
    L.idx = idx;
    // tiles: 32 x 32 texels from (tx * 31, ty * 31), row-major tiles
    L.tiles = new Uint8Array(L.nx * L.nz * MAP_TILE * MAP_TILE);
    for (let ty = 0; ty < L.nz; ty++) for (let tx = 0; tx < L.nx; tx++) {
      const o = (ty * L.nx + tx) * MAP_TILE * MAP_TILE;
      for (let y = 0; y < MAP_TILE; y++) for (let x = 0; x < MAP_TILE; x++) L.tiles[o + y * MAP_TILE + x] = idx[(ty * MAP_STEP + y) * L.tw + tx * MAP_STEP + x];
    }
  }
  const lab = labels ? makeLabels(scene, P, T) : [];
  const ramBytes = MAP_HEADER + 512 + levels[0].tiles.length + MAP_LABEL * lab.length;
  const map = { levels, pal, tlut, labels: lab, ramBytes, cacheBytes: levels.length > 2 ? MAP_FINE_CACHE : 0, mpu: P.mpu, border: [Math.floor(W / 2), Math.floor(H / 2)], stats: { colors, ms: Date.now() - t0 } };
  log(`map: ${levels.map((L) => `${L.nx}x${L.nz} tiles (${(L.upt * P.mpu).toFixed(2)} m/texel)`).join(' + ')}, ${colors} colours -> 256, ${lab.length} street labels, ${map.stats.ms} ms`);
  return map;
}

// the palette-mapped image of a level as RGBA (previews, tests)
export function mapLevelRGBA(map, li) {
  const L = map.levels[li], out = new Uint8Array(L.tw * L.th * 4);
  for (let p = 0; p < L.idx.length; p++) {
    const c = map.pal[L.idx[p]];
    out[4 * p] = (c[0] << 3) | (c[0] >> 2); out[4 * p + 1] = (c[1] << 3) | (c[1] >> 2); out[4 * p + 2] = (c[2] << 3) | (c[2] >> 2); out[4 * p + 3] = 255;
  }
  return { width: L.tw, height: L.th, data: out };
}

// ---- into the blob (blob.js): the RAM part (struct E64Map, TLUT, level 0 tiles, label table) and the ROM part
// (level 1 tiles, label strips) that follows the pages. emitMapRam writes the RAM part at the segment's end and
// returns place(romOffset) -> the ROM bytes (and patches the struct's ROM offsets).
export function emitMapRam(s, map) {
  s.align(16).label('map');
  const at = s.n;
  s.zeros(MAP_HEADER);
  s.align(16).label('map_tlut').bytes(map.tlut);
  s.align(16).label('map_t0').bytes(map.levels[0].tiles);
  s.align(8).label('map_labels');
  const labAt = s.n;
  s.zeros(MAP_LABEL * map.labels.length);
  const dv = s.dv;
  // (DataView of the current buffer: s.grow may replace it, so all puts happen after the last growth)
  const f32 = (o, v) => s.dv.setFloat32(at + o, v);
  s.put16(at + 0x00, map.levels.length > 2 ? 2 : MAP_VERSION); s.put16(at + 0x02, MAP_TILE); s.put16(at + 0x04, MAP_STEP); s.put16(at + 0x06, (map.labels.length ? 1 : 0) | (map.labelShift ? 2 : 0));
  f32(0x08, map.mpu);
  s.put16(at + 0x0C, map.border[0]); s.put16(at + 0x0E, map.border[1]);
  map.levels.forEach((L, i) => {
    const o = i < 2 ? 0x10 + i * 20 : 0x48;  // (level 2: struct E64Map.fine)
    f32(o, L.upt); f32(o + 4, L.minX); f32(o + 8, L.minZ);
    s.put16(at + o + 12, L.nx); s.put16(at + o + 14, L.nz);
  });
  s.refAt(at + 0x10 + 16, 'map_t0');   // level 0 tiles: a segmented address (RAM part)
  s.refAt(at + 0x38, 'map_tlut');
  s.refAt(at + 0x3C, 'map_labels'); s.put32(at + 0x40, map.labels.length);
  void dv;
  return (romOffset) => {
    // ROM part: level 1 tiles, then the label strips (16-aligned)
    const parts = [map.levels[1].tiles];
    let o = romOffset + map.levels[1].tiles.length;
    s.put32(at + 0x24 + 16, romOffset);  // level 1 tiles: offset from the blob's start (ROM)
    map.labels.forEach((lb, i) => {
      o = (o + 15) & ~15;
      const pad = o - (romOffset + parts.reduce((a, b) => a + b.length, 0));
      if (pad) parts.push(new Uint8Array(pad));
      const e = labAt + i * MAP_LABEL;
      const q = map.labelShift ? 4 : 1; // (a world's labels: steps of 4 units, flags bit 1)
      s.put16(e, Math.round(lb.x / q)); s.put16(e + 2, Math.round(lb.z / q)); s.put16(e + 4, lb.w); s.put16(e + 6, lb.h);
      s.buf[e + 8] = Math.min(255, Math.max(0, Math.round(lb.rank * 10))); s.buf[e + 9] = 0; s.put16(e + 10, 0);
      s.put32(e + 12, o);
      parts.push(lb.ia);
      o += lb.ia.length;
    });
    // the fine level's tiles after the strips (load_detail reads level 1 + the strips as one range)
    if (map.levels[2]) {
      o = (o + 15) & ~15;
      const pad = o - (romOffset + parts.reduce((a, b) => a + b.length, 0));
      if (pad) parts.push(new Uint8Array(pad));
      s.put32(at + 0x48 + 16, o);
      parts.push(map.levels[2].tiles);
      o += map.levels[2].tiles.length;
    }
    const total = parts.reduce((a, b) => a + b.length, 0);
    const out = new Uint8Array((total + 15) & ~15);
    let k = 0;
    for (const p of parts) { out.set(p, k); k += p.length; }
    return out;
  };
}

// (the point-in-ring helper is re-exported for the tests' map checks)
export { pointInRing };
