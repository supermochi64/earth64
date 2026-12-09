// What lies beyond the level's edge, drawn into the sky panorama (sky.js): the real terrain around the area
// (geo/horizon.js: heights + satellite colour out to 60 km) -- mountains, hills, coasts, open sea -- with a far
// city of the scene's own building heights where the photo shows town, lit by the level's sun and hazed with
// distance. Without horizon data (offline, old scenes) a stand-in world from the scene and its climate takes
// its place (sea where the level ends in water, hills / mountains / dunes / forest by the climate).
//
//   const land = renderLand(ctx)  ->  per panorama column a list of spans; land.paint(img) composites them
//   ctx = { scene, region, sunDir [x,y,z] (x east, y up, z north), sunCol [r,g,b] linear, skyAmb, horizonAt(az) ->
//           [r,g,b] linear (the haze colour there), skyAt(az, el) -> linear, vis (km), eyeAlt (m), W, H, rowEl(y) }
//
// Conventions (sky.js): panorama x = compass direction (x * 360 / W degrees clockwise from north), row y has the
// elevation rowEl(y) degrees; colours are linear radiance (the sky's tone curve comes after).

const R_EARTH = 6371000, REFRACT = 0.13, D2R = Math.PI / 180, HAZE_DEG = 2.4;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const srgbToLin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const LIN = new Float32Array(256).map((_, i) => srgbToLin(i));

function hash2(a, b) { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }

// a stand-in horizon raster (same layout as geo/horizon.js) from the scene + climate
export function syntheticHorizon(scene, region, W) {
  const dist = [];
  for (let d = 40; d < 62000; d *= 1.035) dist.push(d);
  const R = dist.length, C = region.climate || {};
  const elev = new Float32Array(W * R), color = new Uint8Array(W * R * 3);
  const relief = C.relief || 0, alt = C.altitude || 0;
  const mountains = region.alpine || relief > 70 || C.biome === 'ice';
  const P = C.palette || {};
  const land = C.biome === 'desert' ? (P.sand || [206, 186, 150]) : C.biome === 'tundra' || C.biome === 'ice' ? (P.rock || [128, 124, 116]) : (P.grass || [96, 120, 70]);
  const forest = P.leaf || [62, 92, 52];
  // sea directions: the level's border is water there
  const { w, h } = scene.sizeMeters;
  const water = (scene.water || []).filter((q) => q.outline && q.outline.length >= 3);
  const inW = (x, z) => water.some((q) => { let c = false; const r = q.outline; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { if ((r[i][1] > z) !== (r[j][1] > z) && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; } return c; });
  const sea = new Float32Array(W);
  if (C.seaOnly) sea.fill(1);
  else if (water.length) for (let a = 0; a < W; a += 4) {
    const an = (a / W) * Math.PI * 2, dx = Math.sin(an), dz = -Math.cos(an);
    const t = Math.min((w / 2 - 2) / Math.max(1e-6, Math.abs(dx)), (h / 2 - 2) / Math.max(1e-6, Math.abs(dz)));
    let n = 0; for (const f of [0.9, 0.96, 1]) if (inW(dx * t * f, dz * t * f)) n++;
    for (let k = 0; k < 4; k++) sea[a + k] = n >= 2 ? 1 : 0;
  }
  const seed = Math.round(((region.lat || 0) * 1000 + (region.lon || 0) * 77) * 13);
  for (let a = 0; a < W; a++) {
    for (let r = 0; r < R; r++) {
      const d = dist[r], i = a * R + r;
      // hills / mountains: angular ridges rising with distance (noise in compass x distance)
      const u = a / W, v = Math.log(d);
      const n1 = smoothNoise(u * 18, v * 1.2, seed), n2 = smoothNoise(u * 55, v * 2.5, seed + 7);
      let hh;
      if (mountains) hh = Math.max(0, (n1 * 0.7 + n2 * 0.3 - 0.3)) * Math.min(1, d / 6000) * (900 + relief * 8 + alt * 0.4);
      else if (C.biome === 'desert') hh = Math.max(0, n1 - 0.45) * Math.min(1, d / 8000) * 160;
      else hh = Math.max(0, n1 * 0.7 + n2 * 0.3 - 0.35) * Math.min(1, d / 4000) * (40 + relief * 2);
      const isSea = sea[a] > 0.5 && d > Math.min(w, h) * 0.4;
      elev[i] = isSea ? 0 : alt + hh;
      const c = isSea ? [40, 70, 92] : hh > 1500 && mountains ? [228, 232, 238] : n2 > 0.55 && C.biome !== 'desert' ? forest : land;
      color.set(c.map((q) => Math.round(q)), i * 3);
    }
  }
  return { v: 1, az: W, rings: R, dist: Float32Array.from(dist), elev, color, base: alt, synthetic: true };
}
function smoothNoise(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const v = (a, b) => hash2(a + seed * 31, b + seed * 17);
  return (v(i, j) * (1 - sx) + v(i + 1, j) * sx) * (1 - sy) + (v(i, j + 1) * (1 - sx) + v(i + 1, j + 1) * sx) * sy;
}

// water in the photo: bluish or dark green-blue, little texture
function looksWater(r, g, b) {
  const l = (r + g + b) / 3;
  return b >= r + 10 && b >= g - 8 && l < 140 && (b - r) > 0.16 * l;
}
function looksUrban(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (r + g + b) / 3;
  return mx - mn < 38 && l > 70 && l < 210 && !(g > r + 8 && g > b + 4);
}

// the horizon raster at another azimuth count (a sharper film sky, sky.js scale): linear between the directions
function resampleHorizon(H0, W) {
  const R = H0.rings, A = H0.az, elev = new Float32Array(W * R), color = H0.color ? new Uint8Array(W * R * 3) : null;
  for (let a = 0; a < W; a++) {
    const u = (a * A) / W, a0 = Math.floor(u) % A, a1 = (a0 + 1) % A, f = u - Math.floor(u);
    for (let r = 0; r < R; r++) {
      const p = H0.elev[a0 * R + r], q = H0.elev[a1 * R + r];
      elev[a * R + r] = p === p && q === q ? p * (1 - f) + q * f : p === p ? p : q;
      if (color) for (let k = 0; k < 3; k++) color[(a * R + r) * 3 + k] = Math.round(H0.color[(a0 * R + r) * 3 + k] * (1 - f) + H0.color[(a1 * R + r) * 3 + k] * f);
    }
  }
  return { ...H0, az: W, elev, color };
}

export function renderLand(ctx) {
  const { scene, region, W, H, rowEl, sunDir, sunCol, horizonAt, skyAt, vis } = ctx;
  const C = region.climate || {};
  const Hz = scene.horizon && scene.horizon.elev ? (scene.horizon.az === W ? scene.horizon : resampleHorizon(scene.horizon, W)) : syntheticHorizon(scene, region, W);
  const R = Hz.rings, dist = Hz.dist, col = Hz.color;
  // terrain-tile glitches on water (Reykjavik's harbour shows a 400 m "hill"): a water-coloured cell far above
  // the water just before it along the ray takes that water's level
  const elev = Float32Array.from(Hz.elev);
  if (col) for (let a = 0; a < Hz.az; a++) {
    let wz = NaN;
    for (let r = 0; r < R; r++) {
      const i = a * R + r, z = elev[i];
      if (!(z === z)) continue;
      if (looksWater(col[i * 3], col[i * 3 + 1], col[i * 3 + 2])) {
        if (wz === wz && z > wz + 30) elev[i] = wz; else if (z < 60 || !(wz === wz)) wz = Math.min(z, wz === wz ? wz + 5 : z);
      }
    }
  }

  // (a centre on the sea: the terrain tiles give the sea floor there -- the eye is at the surface)
  const eyeAlt = (Hz.base > -25 ? Hz.base || 0 : 0) + (ctx.eyeH ?? 18);
  const { w, h } = scene.sizeMeters;
  // the far city: the scene's own building heights (weighted by footprint area) where the photo shows town
  const bld = (scene.buildings || []).map((b) => ({ h: b.height || 8, a: Math.max(20, area(b.outline)), c: b.wallColor || [180, 170, 160], r: b.roofColor || [120, 110, 100] }));
  // (a town: many buildings, or a few towers -- Dubai Marina's 18 are all skyscrapers)
  // (the core of a continuous world: the real city goes on around it -- the far layer draws it, not the sky)
  const urbanScene = !scene.openBorder && (bld.length > 25 || (bld.length >= 6 && bld.filter((b) => b.h > 50).length >= 3));
  const totA = bld.reduce((s, b) => s + b.a, 0) || 1;
  const cdf = []; { let s = 0; for (const b of bld) { s += b.a / totA; cdf.push(s); } }
  const pickB0 = (u) => { let lo = 0, hi = cdf.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m + 1; else hi = m; } return bld[lo]; };
  // (a landmark tower of the level is not repeated round the horizon: heights above the 85th percentile are rare)
  const hs = bld.map((b) => b.h).sort((x, y) => x - y), h85 = hs.length ? hs[Math.floor(hs.length * 0.85)] : 10;
  const towers = hs.length && hs[hs.length - 1] > 50 && hs.filter((v) => v > 50).length >= 3;
  const pickB = (u, v) => { const b = pickB0(u); return b.h > h85 * 1.3 && !(towers && v < 0.35) && v > 0.08 ? { ...b, h: h85 * (0.8 + 0.4 * v) } : b; };
  const footprint = urbanScene ? Math.min(0.55, Math.max(towers ? 0.3 : 0, totA / (w * h))) : 0;

  const meanWall = bld.length ? [0, 1, 2].map((k) => bld.reduce((s, b) => s + b.c[k], 0) / bld.length) : [180, 170, 160];
  const sunH = Math.hypot(sunDir[0], sunDir[2]) || 1;
  const visM = vis * 1000;
  // the low haze (the level's fog continued): layerVis metres of visibility along the ground

  const fogLin = ctx.fogLin || [0.8, 0.85, 0.9];
  const layerVis = (ctx.layerVis ?? 1.4) * 1000;
  const ext = [0.8 / visM, 1.0 / visM, 1.3 / visM];
  const azStep = (Math.PI * 2) / W;
  // per column: spans [elTop (deg), colour linear rgb, distance] from the lowest (level edge) upwards
  const cols = new Array(W), edgeD = new Float32Array(W);
  const tmp = [0, 0, 0];
  for (let a = 0; a < W; a++) {
    const an = (a / W) * Math.PI * 2, dx = Math.sin(an), dz = Math.cos(an); // (dz: north)
    // where the level ends in this direction (the level draws everything inside)
    const edge = Math.min((w / 2) / Math.max(1e-6, Math.abs(dx)), (h / 2) / Math.max(1e-6, Math.abs(dz)));
    edgeD[a] = edge;
    const spans = [];
    let maxA = -Infinity;
    const haze = horizonAt(an);
    for (let r = 0; r < R; r++) {
      const d = dist[r];
      if (d < edge * 1.02) continue;
      const i = a * R + r;
      let z = elev[i];
      if (!(z === z)) continue;
      let rr = 128, gg = 128, bb = 128;
      if (col) { rr = col[i * 3]; gg = col[i * 3 + 1]; bb = col[i * 3 + 2]; }
      // water: the photo's colour where the ground lies low and flat (the sea, lakes below the eye)
      let water = col ? looksWater(rr, gg, bb) && (z < 3 || z < Hz.base - 4) && Math.abs(z - (elev[i - 1] === elev[i - 1] ? elev[i - 1] : z)) < 3 : z <= 0.5;
      if (Hz.synthetic) water = z <= 0.5 && rr < 60;
      if (z < -25) { z = 0; water = true; } // bathymetry: the sea surface
      if (water && z < 0 && z > -25 && !col) z = 0;
      // the city: a building at this spot, its height from the scene's mix (fewer and lower further out)
      let bh = 0, bcol = null;
      let side = 0, shadeV = 1;
      if (urbanScene && !water && d < 9000 && d > Math.max(edge * 2, 450)) {
        const town = col ? looksUrban(rr, gg, bb) : true;
        const fade = clamp01(1.25 - d / 6000);
        const bw = 22 + 26 * hash2(r, 9);
        const wcols = Math.max(2, Math.round(bw / d / azStep));
        const off = Math.floor(hash2(r, 3) * wcols);
        const id = Math.floor((a + off) / wcols), k = (a + off) - id * wcols;
        const u = hash2(id * 7 + r, r * 13 + 1);
        // the chance that a building stands on the ray in this ring (ring depth vs a block's ~30 m)
        const p = 1 - Math.pow(1 - Math.min(0.7, footprint * 1.2 + 0.08), (d * 0.035) / 30);
        if (town && u < p * fade) {
          const b = pickB(hash2(id, r * 5 + 2), hash2(id + 5, r * 3 + 1));
          bh = b.h * (0.65 + 0.6 * hash2(id + 3, r)) * (0.5 + 0.5 * fade);
          bcol = b.c;
          side = k < wcols / 2 ? -1 : 1; // which of the two faces we see
          shadeV = 0.85 + 0.25 * hash2(id + 11, r);
        }
      }
      const top = z + bh;
      const drop = (d * d) / (2 * R_EARTH) * (1 - REFRACT);
      const ang = Math.atan2(top - eyeAlt - drop, d) * 57.29578;
      if (ang <= maxA) continue;
      // the colour: photo albedo (or the facade) lit by the sun, then hazed by distance
      let alb;
      if (bcol) {
        // a box seen corner-on: its left and right faces turned 45 degrees from us, each lit by the sun
        const fa = an + Math.PI + side * Math.PI / 4;
        const lam = Math.max(0, (Math.sin(fa) * sunDir[0] + Math.cos(fa) * sunDir[2]));
        const lit = lam * 0.9 + 0.05;
        const m = 0.62 * shadeV;
        alb = [LIN[Math.round(bcol[0])] * m, LIN[Math.round(bcol[1])] * m, LIN[Math.round(bcol[2])] * m];
        const gl = (alb[0] + alb[1] + alb[2]) / 3; for (let q = 0; q < 3; q++) alb[q] = gl + (alb[q] - gl) * 0.6;
        tmp[0] = alb[0] * (sunCol[0] * lit + ctx.skyAmb[0] * 0.6); tmp[1] = alb[1] * (sunCol[1] * lit + ctx.skyAmb[1] * 0.6); tmp[2] = alb[2] * (sunCol[2] * lit + ctx.skyAmb[2] * 0.6);
      } else if (water) {
        // the sea: mostly the sky reflected at a grazing angle, the sun's glitter path under it
        const dep = Math.max(0.2, -ang);
        const refl = skyAt(an, Math.min(30, dep * 1.5 + 0.5));
        const fres = 0.25 + 0.65 * Math.exp(-dep / 3);
        const deep = col ? [LIN[rr] * 0.8, LIN[gg] * 0.85, LIN[bb] * 0.9] : [0.02, 0.05, 0.08];
        const sa = Math.atan2(sunDir[0], sunDir[2]);
        let da = an - sa; da = Math.atan2(Math.sin(da), Math.cos(da));
        const sunEl = Math.asin(sunDir[1]) * 57.29578;
        const glit = Math.exp(-(da * da) / (2 * Math.pow(0.05 + 0.25 * Math.exp(-sunEl / 15), 2))) * Math.exp(-Math.abs(dep - 0.0) / (2 + 6 * Math.exp(-sunEl / 20))) * (0.6 + 0.8 * hash2(a, r));
        for (let k = 0; k < 3; k++) tmp[k] = deep[k] * ctx.skyAmb[k] * 1.2 * (1 - fres) + refl[k] * fres + sunCol[k] * glit * 0.9;
      } else {
        // terrain: the photo's colour as albedo, shaded by the slope towards the sun
        const zr = r + 1 < R && elev[i + 1] === elev[i + 1] ? elev[i + 1] : z;
        const za = elev[((a + 1) % W) * R + r];
        const gr = (zr - z) / Math.max(1, dist[Math.min(R - 1, r + 1)] - d);
        const ga = za === za ? (za - z) / Math.max(1, d * azStep) : 0;
        // normal in (east, up, north): along the ray (dx, dz) and across it (dz, -dx)
        let nx = -(gr * dx + ga * dz), nz = -(gr * dz - ga * dx), ny = 1;
        const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
        const lam = Math.max(0, nx * sunDir[0] + ny * sunDir[1] + nz * sunDir[2]);
        let snow = 0;
        if (col) { const l = (rr + gg + bb) / 3; snow = clamp01((l - 175) / 40) * clamp01((Math.min(rr, gg, bb) - 150) / 40); }
        // (photos are taken in hazy light and from straight above: a little brighter and richer for a slope seen
        // from the side)
        let ab = col ? [LIN[rr] * 1.45, LIN[gg] * 1.45, LIN[bb] * 1.45] : [0.12, 0.14, 0.09];
        { const m = (ab[0] + ab[1] + ab[2]) / 3; ab = ab.map((v) => Math.max(0, m + (v - m) * 1.25)); }
        for (let k = 0; k < 3; k++) tmp[k] = ab[k] * (sunCol[k] * lam * (1 + snow * 0.3) + ctx.skyAmb[k] * (0.5 + 0.25 * ny));

      }
      // aerial perspective: the haze of this direction fills in with distance; then the low haze the level's own
      // fog stands for (its colour), thickest along the horizon -- where the fogged edge of the level meets the
      // sky -- and fading within a few degrees above it, so hills and mountains rise out of it
      for (let k = 0; k < 3; k++) { const T = Math.exp(-d * ext[k]); tmp[k] = tmp[k] * T + haze[k] * (1 - T); }
      {
        const F = (1 - Math.exp(-d / layerVis)) * Math.exp(-Math.max(0, ang + 0.4) / HAZE_DEG) * 0.92;
        for (let k = 0; k < 3; k++) tmp[k] += (fogLin[k] - tmp[k]) * F;
      }
      spans.push(ang, tmp[0], tmp[1], tmp[2], d, bcol ? 1 : 0);
      maxA = ang;
    }
    cols[a] = spans;
  }
  // the ground below the land's lowest span (seen past the level's edge from high up): the photo's ground laid
  // flat in perspective from the height that puts the lowest span where it is, lit and hazed
  const lnR = Math.log(dist[1] / dist[0]);
  const flatSun = sunCol.map((v) => v * Math.max(0.05, sunDir[1]));
  const hzc = new Float32Array(W * 3), sk8 = new Float32Array(W * 3);
  for (let a = 0; a < W; a++) { const an = (a / W) * Math.PI * 2; hzc.set(horizonAt(an), a * 3); sk8.set(skyAt(an, 8), a * 3); }
  // the photo's ground per cell (linear albedo + water), blurred round the compass (more near the centre, where a
  // column is only metres wide)
  const cell = new Float32Array(W * R * 4);
  for (let a = 0; a < W; a++) for (let r = 0; r < R; r++) {
    const i = a * R + r, o = i * 4;
    if (col) {
      const c0 = col[i * 3], c1 = col[i * 3 + 1], c2 = col[i * 3 + 2], z = elev[i];
      cell[o] = LIN[c0]; cell[o + 1] = LIN[c1]; cell[o + 2] = LIN[c2];
      cell[o + 3] = looksWater(c0, c1, c2) && (z < 3 || z < Hz.base - 4) ? 1 : 0;
    } else { cell[o] = 0.1; cell[o + 1] = 0.11; cell[o + 2] = 0.08; cell[o + 3] = elev[i] <= 0.5 ? 1 : 0; }
  }
  const blur = new Float32Array(W * R * 4);
  for (let r = 0; r < R; r++) {
    const rad = Math.min(10, 2 + Math.round(600 / Math.max(60, dist[r]))), n = rad * 2 + 1;
    for (let q = 0; q < 4; q++) {
      let acc = 0;
      for (let k = -rad; k <= rad; k++) acc += cell[(((k + W) % W) * R + r) * 4 + q];
      for (let a = 0; a < W; a++) {
        blur[(a * R + r) * 4 + q] = acc / n;
        acc += cell[(((a + rad + 1) % W) * R + r) * 4 + q] - cell[(((a - rad + W) % W) * R + r) * 4 + q];
      }
    }
  }
  const groundAt = (a, d, out) => {
    const rf = Math.max(0, Math.min(R - 1.001, Math.log(Math.max(dist[0], d) / dist[0]) / lnR)), r0 = Math.floor(rf), fr = rf - r0;
    const o0 = (a * R + r0) * 4, o1 = o0 + 4;
    const cr = blur[o0] * (1 - fr) + blur[o1] * fr, cg = blur[o0 + 1] * (1 - fr) + blur[o1 + 1] * fr, cb = blur[o0 + 2] * (1 - fr) + blur[o1 + 2] * fr;
    const wat = blur[o0 + 3] * (1 - fr) + blur[o1 + 3] * fr;
    const o = a * 3;
    const T0 = Math.exp(-d * ext[0]), T1 = Math.exp(-d * ext[1]), T2 = Math.exp(-d * ext[2]);
    const v0 = cr * 0.95 * (flatSun[0] + ctx.skyAmb[0] * 0.55) * (1 - wat * 0.6) + sk8[o] * 0.35 * wat;
    const v1 = cg * 0.95 * (flatSun[1] + ctx.skyAmb[1] * 0.55) * (1 - wat * 0.6) + sk8[o + 1] * 0.35 * wat;
    const v2 = cb * 0.95 * (flatSun[2]
 + ctx.skyAmb[2] * 0.55) * (1 - wat * 0.6) + sk8[o + 2] * 0.35 * wat;
    out[0] = v0 * T0 + hzc[o] * (1 - T0); out[1] = v1 * T1 + hzc[o + 1] * (1 - T1); out[2] = v2 * T2 + hzc[o + 2] * (1 - T2);
    // (the ground right past the level's edge sits next to the level's own fogged far ground: as foggy)
    const Tl = Math.exp(-d / layerVis) * 0.3;

    out[0] = out[0] * Tl + fogLin[0] * (1 - Tl); out[1] = out[1] * Tl + fogLin[1] * (1 - Tl); out[2] = out[2] * Tl + fogLin[2] * (1 - Tl);
    return out;
  };
  const hEff = new Float32Array(W);
  for (let a = 0; a < W; a++) { const sp = cols[a]; hEff[a] = sp.length && sp[0] < -0.05 ? Math.max(4, sp[4] * Math.tan(-sp[0] * D2R)) : 20; }
  { const t = Float32Array.from(hEff); for (let a = 0; a < W; a++) { let m = 0; for (let k = -8; k <= 8; k++) m += t[(a + k + W) % W]; hEff[a] = m / 17; } }
  // below the level's edge (only ever seen past the edge from high up): the edge's ground, calming into one
  // colour blurred round the compass
  const edgeCol = new Float32Array(W * 3);
  { const t = [0, 0, 0], e = new Float32Array(W * 3); for (let a = 0; a < W; a++) { groundAt(a, edgeD[a] * 1.05, t); e.set(t, a * 3); }
    for (let a = 0; a < W; a++) for (let q = 0; q < 3; q++) { let m = 0; for (let k = -40; k <= 40; k += 4) m += e[((a + k + W) % W) * 3 + q]; edgeCol[a * 3 + q] = m / 21; } }
  const carpet = (a, el, out) => {
    const dRaw = hEff[a] / Math.tan(Math.max(0.05, -el) * D2R), e = edgeD[a] * 1.05;
    groundAt(a, Math.max(e, dRaw), out);
    if (dRaw < e) { const k = clamp01((e - dRaw) / (e * 0.5)); for (let q = 0; q < 3; q++) out[q] += (edgeCol[a * 3 + q] - out[q]) * k; }
    return out;
  };
  if (ctx.debug) console.log('hEff', Array.from(hEff.filter((_, a) => a % 16 === 0), (v) => v.toFixed(0)).join(' '), '\nfirst', Array.from({ length: 32 }, (_, k) => (cols[k * 16].length ? cols[k * 16][0].toFixed(1) + '@' + cols[k * 16][4].toFixed(0) : '-')).join(' '));
  return {
    cols,
    // the land's distance at (column a, elevation el) or Infinity (sky): the clouds stop there
    distAt(a, el) {
      const s = cols[a];
      for (let k = 0; k < s.length; k += 6) if (el <= s[k]) return s[k + 4];
      return Infinity;
    },
    topAt(a) { const s = cols[a]; return s.length ? s[s.length - 6] : -90; },
    // composite into a linear panorama (img: Float32Array W*H*3): each row covered by the spans (4 sub-samples)
    paint(img) {
      const gtmp = [0, 0, 0];
      for (let a = 0; a < W; a++) {
        const s = cols[a];
        if (!s.length) continue;
        const top = s[s.length - 6];
        for (let y = 0; y < H; y++) {
          const el0 = rowEl(y);
          if (el0 - 0.5 > top) continue;
          let r = 0, g = 0, b = 0, cov = 0;
          if (el0 + 0.4 < s[0]) {
            carpet(a, el0, gtmp);
            const o = (y * W + a) * 3;
            img[o] = gtmp[0]; img[o + 1] = gtmp[1]; img[o + 2] = gtmp[2];
            continue;
          }
          for (let q = 0; q < 4; q++) {
            const el = el0 + (q - 1.5) * 0.234;
            if (el <= s[0]) { carpet(a, el, gtmp);
 r += gtmp[0]; g += gtmp[1]; b += gtmp[2]; cov++; continue; }
            let k = 0;
            while (k < s.length && el > s[k]) k += 6;
            if (k >= s.length) continue;
            r += s[k + 1]; g += s[k + 2]; b += s[k + 3]; cov++;
          }
          if (!cov) continue;
          const o = (y * W + a) * 3, f = cov / 4;
          img[o] = img[o] * (1 - f) + (r / cov) * f; img[o + 1] = img[o + 1] * (1 - f) + (g / cov) * f; img[o + 2] = img[o + 2] * (1 - f) + (b / cov) * f;
        }
      }
    },
    synthetic: !!Hz.synthetic,
  };
}

function area(o) { if (!o) return 0; let s = 0; for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; s += p[0] * q[1] - q[0] * p[1]; } return Math.abs(s) / 2; }
