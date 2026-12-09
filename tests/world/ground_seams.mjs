// Ground seam check (A-004): runs the ground's own display lists out of a generated ROM (dlsim: the blob's vertices,
// TMEM loads and palettes, as the RDP draws them) and looks for hard lines in the ground: every straight line the
// ground is cut along (tile, sub-tile, chunk, mesh and region borders: the x / z values many ground vertices sit
// on, and every region border) is walked in 30-unit steps, and at each step the ground's colour just left and just
// right of the line is compared (2 units off it: both sides' border texels sample the ground on the line itself, so
// whatever the ground does there they show alike). A seam is a difference over a stretch of the line (a texture that
// changes, a road that stops).
// Each tier is checked by itself (h_ the near ground, g_ the coarse one, gf_ the far one), and the tiers against each
// other where they hand over (a hand-over shows as a line moving with the camera).
//   node tests/world/ground_seams.mjs ROM [--scene out/scenes/<name> [--mpu 0.01]] [--out DIR (PNG crops of the worst lines)]
//        [--limit 18 --mid-limit 22 --far-limit 22] [--json FILE] [--probe tier,axis,v,u]
// Exit 1 when a line's seam score is above its tier's limit (8-bit colour units, the mean over a 600-unit stretch).
import fs from 'node:fs';
import path from 'node:path';
import { parseHeader, runDisplayList, blobOffset } from '../../web/js/n64/dlsim.js';
import { CHUNK_KINDS } from '../../web/js/n64/blob.js';
import { encodePng } from '../../tools/scene_io.mjs';

const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const file = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
if (!file) { console.error('usage: node tests/world/ground_seams.mjs ROM [--out DIR] [--limit 12] [--json FILE]'); process.exit(2); }
// Limits (colour units 0..255; the worst 600-unit stretch's mean step, measured with --scene). Calibrated on Little
// St. James at 1:1 (A-004): before the fix near 28 (the auditor's seam), far 96 (a band along every far tile); after
// it near 16, coarse 19.5, far 19 -- what is left are shore cliffs in the heights (the slope light changes within a
// unit) and coarse tiles whose detail pattern changes family. Without --scene the ground's own straight edges count
// too: use the limits with --scene.
const LIMITS = { near: Number(opt('--limit', 18)), mid: Number(opt('--mid-limit', 22)), far: Number(opt('--far-limit', 22)) };
const LIMIT = LIMITS.near;
// near/coarse hand-over (drawn 2048 units off): the mean colour difference over a square; the coarse/far one (6144
// units off, in the fog: the far mesh's few vertices spread a shore's darker bed light) is reported only
const TIER_LIMIT = Number(opt('--tier-limit', 24));
const OUT = opt('--out');

const raw = new Uint8Array(fs.readFileSync(file));
const blob = String.fromCharCode(...raw.subarray(0, 4)) === 'E64L' ? raw : raw.subarray(blobOffset(raw));
const H = parseHeader(blob);
if (!H.world) { console.error('not a world blob (version 4)'); process.exit(2); }
const W = H.world, R = W.regionSize;

// ---- the ground's triangles per tier, in world coordinates
const TIERS = { near: new Set(['h']), mid: new Set(['g']), far: new Set(['gf']) };
const tiers = { near: [], mid: [], far: [] };
const t0 = Date.now();
let dlErrors = 0;
for (const r of W.regions) {
  const ox = W.x0 + (r.i + 0.5) * R, oz = W.z0 + (r.j + 0.5) * R;
  for (const c of r.chunks) {
    const kind = CHUNK_KINDS[c.flags] || 'other';
    const tier = Object.keys(TIERS).find((k) => TIERS[k].has(kind));
    if (!tier) continue;
    const res = runDisplayList(blob, c.dl, { layer: c.layer, collect: true, page: r.pageOf(c), residentSize: H.totalSize });
    dlErrors += res.errors.length;
    for (const t of res.tris) {
      const v = t.v.map((p) => ({ x: p.x + ox, y: p.y, z: p.z + oz, s: p.s, t: p.t, r: p.r, g: p.g, b: p.b }));
      tiers[tier].push({ v, tex: t.tex, region: [r.i, r.j], kind });
    }
  }
}
// (a level without the near ground: its coarse tiles are the near tier)
if (!tiers.near.length) { tiers.near = tiers.mid; tiers.mid = []; }
console.log(`ground: near ${tiers.near.length}, mid ${tiers.mid.length}, far ${tiers.far.length} triangles from ${W.nx} x ${W.nz} regions (${Date.now() - t0} ms, ${dlErrors} display list errors)`);

// ---- a lookup: the colour a tier draws at (x, z) (texture x shade, as the RDP's TEX_SHADE), or null where it has none
const CELL = 256;
function index(tris) {
  const grid = new Map();
  tris.forEach((t, k) => {
    const [a, b, c] = t.v;
    t.den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
    const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL), x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
    const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL), z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const key = i * 65536 + j;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(k);
    }
  });
  return (x, z) => {
    const list = grid.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
    if (!list) return null;
    for (const k of list) {
      const t = tris[k];
      if (Math.abs(t.den) < 1e-6) continue;
      const [a, b, c] = t.v;
      const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / t.den;
      const l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / t.den;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
      const sh = [l1 * a.r + l2 * b.r + l3 * c.r, l1 * a.g + l2 * b.g + l3 * c.g, l1 * a.b + l2 * b.b + l3 * c.b];
      globalThis.lastShade = sh.map(Math.round).join("/") + " k" + t.kind + " y" + Math.round(l1 * a.y + l2 * b.y + l3 * c.y) + (process.env.VERTS ? " " + JSON.stringify(t.v.map((p) => [Math.round(p.x), Math.round(p.z), p.y, p.r])) : "");
      if (!t.tex) return sh;
      const tx = t.tex.sample(l1 * a.s + l2 * b.s + l3 * c.s, l1 * a.t + l2 * b.t + l3 * c.t);
      return [(sh[0] * tx[0]) / 255, (sh[1] * tx[1]) / 255, (sh[2] * tx[2]) / 255];
    }
    return null;
  };
}
const look = {};
for (const k of Object.keys(tiers)) if (tiers[k].length) look[k] = index(tiers[k]);

// ---- the lines: x / z values that many ground vertices sit on (the borders the ground was cut along), and the
// region borders
function lines(tris, axis) {
  const n = new Map();
  for (const t of tris) for (const p of t.v) { const v = Math.round(p[axis]); n.set(v, (n.get(v) || 0) + 1); }
  const out = new Set([...n].filter(([, c]) => c >= 24).map(([v]) => v));
  const nr = axis === 'x' ? W.nx : W.nz, o = axis === 'x' ? W.x0 : W.z0;
  for (let k = 1; k < nr; k++) out.add(o + k * R);
  return [...out].sort((a, b) => a - b);
}
const regionLine = (axis, v) => ((v - (axis === 'x' ? W.x0 : W.z0)) % R) === 0;

// the ground's truth (--scene: the composed ground the textures were made from, ground.js G.sampleTex): a step the
// ground itself has on the line (a beach polygon's straight edge, a kerb along it) is no seam
let truth = null;
if (opt('--scene')) {
  const { readScene } = await import('../../tools/scene_io.mjs');
  const { composeGround, regionOf } = await import('../../web/js/n64/ground.js');
  const { makeLight } = await import('../../web/js/n64/light.js');
  const scene = await readScene(opt('--scene'));
  const mpu = Number(opt('--mpu', 0.01)), photoM = scene.sizeMeters.w / scene.ground.image.width;
  const t1 = Date.now();
  const G = composeGround(scene, { light: makeLight(scene, { climate: regionOf(scene).climate }), res: Math.max(0.12, Math.min(0.2, photoM)), texel: 0.25 });
  truth = (x, z) => G.sampleTex(x * mpu, z * mpu, 0.37);
  console.log(`truth: the composed ground (${Date.now() - t1} ms)`);
}

// the colour box-filtered along the line (5 samples over 48 units): texel noise is not a seam
const D = 2, STEP = 30, WIN = 20; // (offset from the line; step along it; a stretch = WIN steps = 600 units)
function score(lk, axis, v) {
  const lo = axis === 'x' ? W.z0 : W.x0, hi = lo + (axis === 'x' ? W.nz : W.nx) * R;
  const at = (f, u, off) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const du of [-24, -12, 0, 12, 24]) {
      const c = axis === 'x' ? f(v + off, u + du) : f(u + du, v + off);
      if (!c) return null;
      r += c[0]; g += c[1]; b += c[2]; n++;
    }
    return [r / n, g / n, b / n];
  };
  // per step: the colour just right of the line minus just left (2 units off it: the two textures' border texels
  // both sample the ground on the line, so whatever the ground does there they agree when they agree with it),
  // less the ground's own step there (--scene); a stretch's score = its mean step (signed, so a detail texture's
  // grain or a pattern averages out and what is left is a colour that changes at the line, or a road that ends)
  let best = { s: 0, u: 0 }, run = [], samples = 0;
  for (let u = lo + STEP / 2; u < hi; u += STEP) {
    const a = at(lk, u, -D), b = at(lk, u, D);
    if (!a || !b) { run = []; continue; }
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    if (truth) { const ga = at(truth, u, -D), gb = at(truth, u, D); for (let q = 0; q < 3; q++) d[q] -= gb[q] - ga[q]; }
    run.push({ d, u });
    samples++;
    if (run.length > WIN) run.shift();
    if (run.length === WIN) {
      const m = [0, 1, 2].map((q) => Math.abs(run.reduce((s2, x) => s2 + x.d[q], 0) / WIN));
      const sc = (m[0] + m[1] + m[2]) / 3;
      if (sc > best.s) best = { s: sc, u: run[WIN >> 1].u };
    }
  }
  return { ...best, samples };
}

// (--probe tier,axis,v,u: the colours on both sides of one line, and the ground's, every 60 units around u)
if (opt('--probe')) {
  const [tier, axis, v, u0] = opt('--probe').split(','), f = look[tier], V = Number(v);
  const c = (fn, u, off) => { const q = axis === 'x' ? fn(V + off, u) : fn(u, V + off); return q ? q.map(Math.round).join('/') : '-'; };
  const sh = (u, off) => { (axis === 'x' ? f(V + off, u) : f(u, V + off)); return globalThis.lastShade; };
  for (let u = Number(u0) - 300; u <= Number(u0) + 300; u += 60) console.log(u, 'left', c(f, u, -D), sh(u, -D), 'right', c(f, u, D), sh(u, D), truth ? `truth ${c(truth, u, -D)} ${c(truth, u, D)}` : '');
  process.exit(0);
}
const results = [];
for (const tier of Object.keys(look)) {
  for (const axis of ['x', 'z']) {
    const ls = lines(tiers[tier], axis);
    for (const v of ls) {
      const s = score(look[tier], axis, v);
      if (!s.samples) continue;
      results.push({ tier, axis, at: v, region: regionLine(axis, v), score: +s.s.toFixed(2), where: s.u });
    }
  }
}
results.sort((a, b) => b.score - a.score);

// ---- the tiers against each other: the mean colour difference over 1200-unit squares where both have ground
// (the near ground hands over to the coarse one at its lodFar, the coarse to the far one at the far ground's)
const tierDiff = [];
for (const [A, B] of [['near', 'mid'], ['mid', 'far']]) {
  if (!look[A] || !look[B]) continue;
  const S = 1200;
  let worst = { d: 0 }, sum = 0, n = 0;
  for (let z = W.z0 + S / 2; z < W.z0 + W.nz * R; z += S) for (let x = W.x0 + S / 2; x < W.x0 + W.nx * R; x += S) {
    let ca = [0, 0, 0], cb = [0, 0, 0], k = 0;
    for (let b = 0; b < 6; b++) for (let a = 0; a < 6; a++) {
      const px = x - S / 2 + (a + 0.5) * (S / 6), pz = z - S / 2 + (b + 0.5) * (S / 6);
      const p = look[A](px, pz), q = look[B](px, pz);
      if (!p || !q) continue;
      for (let c = 0; c < 3; c++) { ca[c] += p[c]; cb[c] += q[c]; }
      k++;
    }
    if (k < 24) continue;
    const d = [0, 1, 2].reduce((s, c) => s + Math.abs(ca[c] - cb[c]) / k, 0) / 3;
    sum += d; n++;
    if (d > worst.d) worst = { d, x, z };
  }
  tierDiff.push({ pair: `${A}/${B}`, mean: +(sum / Math.max(1, n)).toFixed(2), worst: +worst.d.toFixed(2), at: [worst.x, worst.z], squares: n });
}

const bad = results.filter((r) => r.score > LIMITS[r.tier]);
const badTier = tierDiff.filter((t) => t.pair === 'near/mid' && t.worst > TIER_LIMIT);
console.log(`lines checked: ${results.length} (${results.filter((r) => r.region).length} on region borders); worst:`);
const worstOf = (tier, n) => results.filter((r) => r.tier === tier).slice(0, n);
for (const tier of Object.keys(look)) console.log(`  ${tier}: ${results.filter((r) => r.tier === tier && r.score > LIMITS[tier]).length} lines over ${LIMITS[tier]}`);
for (const r of Object.keys(look).flatMap((t) => worstOf(t, 4))) console.log(`  ${r.tier} ${r.axis}=${r.at}${r.region ? ' (region border)' : ''} at ${r.axis === 'x' ? 'z' : 'x'}=${Math.round(r.where)}: ${r.score}`);
for (const t of tierDiff) console.log(`tiers ${t.pair}: mean ${t.mean}, worst ${t.worst} at ${t.at.map(Math.round)}`);
console.log(`${bad.length} seams over the limits (near ${LIMITS.near}, coarse ${LIMITS.mid}, far ${LIMITS.far}), ${badTier.length} near/coarse hand-overs over ${TIER_LIMIT}, ${dlErrors} display list errors: ${bad.length || badTier.length || dlErrors ? 'FAIL' : 'ok'}`);

// ---- crops of the worst lines (a tier from above, 4 units per pixel, the line marked at the edges); --crop
// x,z[,tier] ... adds crops of given places
function crop(tier, cx, cz, name, line = null) {
  const N = 400, S = 4, lk = look[tier];
  const px = new Uint8ClampedArray(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = cx + (i - N / 2) * S, z = cz + (j - N / 2) * S;
    const c = lk(x, z) || [255, 0, 255];
    const mark = line && (line.axis === 'x' ? Math.abs(x - line.at) < S / 2 : Math.abs(z - line.at) < S / 2) && (i < 8 || j < 8 || i >= N - 8 || j >= N - 8);
    px.set(mark ? [255, 0, 0, 255] : [c[0], c[1], c[2], 255], (j * N + i) * 4);
  }
  fs.writeFileSync(path.join(OUT, name), encodePng(N, N, px));
}
if (OUT) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const r of Object.keys(look).flatMap((t) => worstOf(t, 3))) {
    crop(r.tier, r.axis === 'x' ? r.at : r.where, r.axis === 'x' ? r.where : r.at, `${r.tier}_${r.axis}${r.at}_${Math.round(r.where)}.png`, r);
  }
  for (const a of args.filter((x, i) => args[i - 1] === '--crop')) {
    const [x, z, tier = 'near'] = a.split(',');
    crop(tier, Number(x), Number(z), `crop_${tier}_${x}_${z}.png`);
  }
}
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ lines: results.length, worst: results.slice(0, 40), tiers: tierDiff, bad: bad.length, badTier: badTier.length, dlErrors }, null, 1));
process.exit(bad.length || badTier.length || dlErrors ? 1 : 0);
