// What the N64 draws per frame, from cameras all over the level (behind Mario at the ground probes,
// Lakitu-style: ~1000 back, ~350 up, 8 directions each), using the base's own chunk culling
// (base/src/earth64/e64_level.c cull_chunks: sphere vs frustum + lodFar): triangles, vertices,
// texture loads (and bytes), display list commands. Prints the mean / 95th percentile / max.
//   node tests/n64/view_cost.mjs out/roms/<name>.blob
import fs from 'node:fs';
import { parseHeader, runDisplayList, parseCollision, blobOffset } from '../../web/js/n64/dlsim.js';

const file = process.argv[2];
const FAR = Number(process.argv[3] || 0); // extra view distance limit (simulates lodFar on every chunk)
let blob = new Uint8Array(fs.readFileSync(file));
if (file.endsWith('.z64')) {
  const dv = new DataView(blob.buffer), B = blobOffset(blob);
  const size = dv.getUint32(B + 4) >= 2 ? dv.getUint32(B + 0x54) : dv.getUint32(B + 8); // (v2: + the streamed pages)
  blob = blob.slice(B, B + size);
}
const h = parseHeader(blob);
// cost per chunk (once)
const cost = h.chunks.map((c) => {
  const page = h.pageOf(c);
  const r = runDisplayList(blob, c.dl, { layer: c.layer, collect: true, page, residentSize: h.totalSize });
  const dv = new DataView(blob.buffer);
  let cmds = 0, verts = 0, texBytes = 0;
  for (let pc = (c.dl & 0xFFFFFF) + (page ? page.offset : 0); ; pc += 8) {
    const w0 = dv.getUint32(pc), op = w0 >>> 24;
    cmds++;
    if (op === 0x01) verts += (w0 >>> 12) & 0xFF;
    if (op === 0xF3) texBytes += (((dv.getUint32(pc + 4) >>> 12) & 0xFFF) + 1) * 2;
    if (op === 0xF0) texBytes += 512;
    if (op === 0xDF) break;
  }
  return { tris: r.tris.length, verts, loads: r.stats.loads.tex, texBytes, cmds };
});
const col = parseCollision(blob, h.collision);
// cameras: ground floors under a grid of points
const floors = col.tris.filter((t) => t.type !== 0x0A && (t.v[1][1] - t.v[0][1]) * 0 === 0);
const E = h.extent;
const samples = [];
const fov = 45, tanV = Math.tan(((fov / 2 + 360 * 0x200 / 65536) * Math.PI) / 180), tanH = tanV * 4 / 3;
const kV = Math.sqrt(1 + tanV * tanV), kH = Math.sqrt(1 + tanH * tanH);
function groundAt(x, z) {
  let best = null;
  for (const t of floors) {
    const [a, b, c] = t.v;
    if (Math.max(a[0], b[0], c[0]) < x || Math.min(a[0], b[0], c[0]) > x || Math.max(a[2], b[2], c[2]) < z || Math.min(a[2], b[2], c[2]) > z) continue;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (!d) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2;
    if (l1 < 0 || l2 < 0 || l3 < 0) continue;
    const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
    if (best === null || y < best) best = y; // the lowest floor = the street, not a roof
  }
  return best;
}
const N = 7;
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const mx = -E * 0.85 + (1.7 * E * (i + 0.5)) / N, mz = -E * 0.85 + (1.7 * E * (j + 0.5)) / N;
  const my = groundAt(mx, mz);
  if (my === null) continue;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, fx = Math.sin(a), fz = Math.cos(a);
    const eye = [mx - fx * 1000, my + 350, mz - fz * 1000], focus = [mx, my + 120, mz];
    samples.push(frame(eye, focus));
  }
}
function frame(eye, focus) {
  let f = focus.map((v, i) => v - eye[i]);
  const l = Math.hypot(...f); f = f.map((v) => v / l);
  let right = [-f[2], 0, f[0]]; const rl = Math.hypot(right[0], right[2]); right = right.map((v) => v / rl);
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  const s = { tris: 0, verts: 0, loads: 0, texBytes: 0, cmds: 0, chunks: 0 };
  h.chunks.forEach((c, i) => {
    const ex = (c.maxX - c.minX) / 2, ey = (c.maxY - c.minY) / 2, ez = (c.maxZ - c.minZ) / 2;
    const dx = c.minX + ex - eye[0], dy = c.minY + ey - eye[1], dz = c.minZ + ez - eye[2];
    const r = Math.hypot(ex, ey, ez);
    const z = dx * f[0] + dy * f[1] + dz * f[2];
    if (z < -r) return;
    const lod = FAR ? (c.lodFar ? Math.min(c.lodFar * 256, FAR) : FAR) / 256 : c.lodFar;
    if (lod) {
      const qx = eye[0] < c.minX ? c.minX - eye[0] : eye[0] > c.maxX ? eye[0] - c.maxX : 0;
      const qz = eye[2] < c.minZ ? c.minZ - eye[2] : eye[2] > c.maxZ ? eye[2] - c.maxZ : 0;
      if (qx * qx + qz * qz > (lod * 256) ** 2) return;
    }
    const x = dx * right[0] + dz * right[2], y = dx * up[0] + dy * up[1] + dz * up[2];
    if (Math.abs(x) - r * kH > z * tanH || Math.abs(y) - r * kV > z * tanV) return;
    s.chunks++;
    for (const k of Object.keys(cost[i])) s[k] += cost[i][k];
  });
  return s;
}
const stat = (k) => {
  const v = samples.map((s) => s[k]).sort((a, b) => a - b);
  return { mean: Math.round(v.reduce((a, b) => a + b, 0) / v.length), p95: v[Math.floor(v.length * 0.95)], max: v[v.length - 1] };
};
const total = cost.reduce((a, c) => a + c.tris, 0);
console.log(`${file}: ${h.chunks.length} chunks, ${total} triangles in all, ${samples.length} camera samples`);
for (const k of ['chunks', 'tris', 'verts', 'loads', 'texBytes', 'cmds']) console.log(`  ${k.padEnd(9)} ${JSON.stringify(stat(k))}`);
