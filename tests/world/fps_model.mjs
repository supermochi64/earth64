// The world suite's static frame-time model (docs/knowledge/engineering/suite-speed.md): what each camera of the
// fixed set (tests/world/cams.py) makes the RSP and the CPU do, read from the level's own display lists the way the
// base draws them (base/src/earth64/e64_level.c: the PVS of the camera's cell, sphere vs frustum, lodFar / lodNear,
// G_CULLDL box tests; the test camera's wall pull-in, e64_car.c), and the ares milliseconds and fps a fitted linear
// model predicts from it (tests/world/fps_fit.py writes the coefficients: tests/world/fps_model.json).
//   node tests/world/fps_model.mjs ROM_OR_BLOB CAMS_JSON [--coef tests/world/fps_model.json] [--no-unwall]
// CAMS_JSON: cams.py's list ({ name, on, pos, focus, mario }); an entry's camAt (where ares_prof found the camera)
// is used as the eye when present (calibration).  -> JSON: [{ name, eye, f: { features }, pred: { rsp, cpu, fps } }]
import fs from 'node:fs';
import { parseHeader, parseCollision, runDisplayList, blobOffset } from '../../web/js/n64/dlsim.js';

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const file = args[0], cams = JSON.parse(fs.readFileSync(args[1], 'utf8'));
const coefPath = argOf('--coef', new URL('./fps_model.json', import.meta.url).pathname);
const FOV = 45;

let blob = new Uint8Array(fs.readFileSync(file));
if (/\.z64$/i.test(file)) {
  const at = blobOffset(blob);
  const hd = parseHeader(blob.subarray(at, at + 0x100));
  blob = blob.slice(at, at + Math.max(hd.imageSize || 0, hd.totalSize));
}
const h = parseHeader(blob);
const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);

// ---- the PVS (blob v3, e64.h struct E64Pvs)
let pvs = null;
if (h.version >= 3) {
  const a = dv.getUint32(0x80);
  if (a) {
    const o = a & 0xFFFFFF;
    pvs = { x0: dv.getInt16(o), z0: dv.getInt16(o + 2), cell: dv.getUint16(o + 4), nx: dv.getUint16(o + 6), nz: dv.getUint16(o + 8),
      bytesPerCell: dv.getUint16(o + 10), chunkCount: dv.getUint16(o + 12), levels: dv.getUint16(o + 14), at: o + 16 };
  }
}
function pvsBits(eye) {
  if (!pvs) return null;
  const p = pvs;
  // (the base's f32 -> s32 casts truncate towards zero)
  const ci = Math.trunc((eye[0] - p.x0) / p.cell), cj = Math.trunc((eye[2] - p.z0) / p.cell);
  if (!(eye[0] >= p.x0 && eye[2] >= p.z0 && ci < p.nx && cj < p.nz && p.chunkCount === h.chunkCount)) return null;
  const cells = p.nx * p.nz;
  for (let l = 0; l < p.levels; l++) {
    if (eye[1] <= dv.getInt16(p.at + 2 * (l * cells + cj * p.nx + ci))) {
      const b = p.at + 2 * p.levels * cells + (l * cells + cj * p.nx + ci) * p.bytesPerCell;
      return blob.subarray(b, b + p.bytesPerCell);
    }
  }
  return null;
}

// ---- the test camera's wall pull-in (e64_car.c e64_camera, bit 3): a ray from Mario's head to the camera
let colTris = null;
function rayClear(from, to) {
  if (!colTris) colTris = parseCollision(blob, h.collision).tris;
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const len = Math.hypot(...d);
  if (len < 1) return len;
  const dir = d.map((x) => x / len);
  let best = len;
  const lo = [Math.min(from[0], to[0]), Math.min(from[2], to[2])], hi = [Math.max(from[0], to[0]), Math.max(from[2], to[2])];
  for (const t of colTris) {
    const [a, b, c] = t.v;
    if (Math.max(a[0], b[0], c[0]) < lo[0] - 1024 || Math.min(a[0], b[0], c[0]) > hi[0] + 1024 || Math.max(a[2], b[2], c[2]) < lo[1] - 1024 || Math.min(a[2], b[2], c[2]) > hi[1] + 1024) continue;
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const hx = dir[1] * e2[2] - dir[2] * e2[1], hy = dir[2] * e2[0] - dir[0] * e2[2], hz = dir[0] * e2[1] - dir[1] * e2[0];
    const det = e1[0] * hx + e1[1] * hy + e1[2] * hz;
    if (det > -0.0001 && det < 0.0001) continue;
    const f = 1 / det, s = [from[0] - a[0], from[1] - a[1], from[2] - a[2]];
    const u = f * (s[0] * hx + s[1] * hy + s[2] * hz);
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = f * (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]);
    if (v < 0 || u + v > 1) continue;
    const tt = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]);
    if (tt > 1 && tt < best) best = tt;
  }
  return best;
}
function eyeOf(cam, measured = true) {
  if (cam.camAt && measured) return cam.camAt;
  const pos = cam.pos.slice();
  if ((cam.on & 8) && cam.mario && !args.includes('--no-unwall')) {
    const head = [cam.mario[0], cam.mario[1] + 140, cam.mario[2]];
    const d = pos.map((v, i) => v - head[i]), len = Math.hypot(...d);
    let clear = rayClear(head, pos);
    if (clear < len && len > 1) {
      clear = Math.max(120, clear - 70);
      return head.map((v, i) => v + d[i] / len * clear);
    }
  }
  return pos;
}

// ---- the camera's frame (as e64_level.c computes it) and the chunks it draws
function frame(eye, focus) {
  let f = focus.map((v, i) => v - eye[i]);
  const l = Math.hypot(...f); f = f.map((v) => v / l);
  let right = [-f[2], 0, f[0]]; const rl = Math.hypot(right[0], right[2]) || 1; right = right.map((v) => v / rl);
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  return { f, right, up };
}
// the base's fog cull (e64_level.c cull_chunks): no chunk wholly beyond the depth where the fog is complete
// (the frustum: near 100, far 32000)
const FOG_DEPTH = (() => { const fn = h.fogNear, ff = h.fogFar, zn = 100, zf = 32000; if (!(ff > fn && ff < 1000)) return 0; const A = (zf + zn) / (zf - zn), B = 2 * zf * zn / (zf - zn), nd = (ff - 500) / 500; return A - nd > 1e-5 ? B / (A - nd) : 0; })();
const half = (FOV / 2 + 360 * 0x200 / 65536) * Math.PI / 180;
const tanV = Math.tan(half), tanH = tanV * 4 / 3, kV = Math.sqrt(1 + tanV * tanV), kH = Math.sqrt(1 + tanH * tanH);

function visible(eye, focus) {
  const { f, right, up } = frame(eye, focus);
  const bits = pvsBits(eye);
  const out = [];
  let hidden = 0, culled = 0;
  h.chunks.forEach((c, i) => {
    if (bits && !(bits[i >> 3] & (1 << (i & 7)))) { hidden++; return; }
    const ex = (c.maxX - c.minX) / 2, ey = (c.maxY - c.minY) / 2, ez = (c.maxZ - c.minZ) / 2;
    const dx = c.minX + ex - eye[0], dy = c.minY + ey - eye[1], dz = c.minZ + ez - eye[2];
    const r = Math.hypot(ex, ey, ez);
    const z = dx * f[0] + dy * f[1] + dz * f[2];
    if (z < -r || (FOG_DEPTH > 0 && z - r > FOG_DEPTH)) { culled++; return; }
    const qx = eye[0] < c.minX ? c.minX - eye[0] : eye[0] > c.maxX ? eye[0] - c.maxX : 0;
    const qz = eye[2] < c.minZ ? c.minZ - eye[2] : eye[2] > c.maxZ ? eye[2] - c.maxZ : 0;
    const qy = eye[1] < c.minY ? c.minY - eye[1] : eye[1] > c.maxY ? eye[1] - c.maxY : 0; // (3D, like the base)
    const d2 = qx * qx + qy * qy + qz * qz;
    if (c.lodFar && d2 > (c.lodFar * 256) ** 2) { culled++; return; }
    if (c.lodNear && d2 < (c.lodNear * 256) ** 2) { culled++; return; }
    const x = dx * right[0] + dz * right[2], y = dx * up[0] + dy * up[1] + dz * up[2];
    if (Math.abs(x) - r * kH > z * tanH || Math.abs(y) - r * kV > z * tanV) { culled++; return; }
    out.push(i);
  });
  return { list: out, hidden, culled };
}

// clip codes as F3DEX2 (x > w, x < -w, y > w, y < -w, w < near) and the screen-space side of a triangle
function projector(eye, focus) {
  const { f, right, up } = frame(eye, focus);
  const t = Math.tan((FOV / 2) * Math.PI / 180), sx = 1 / (t * 4 / 3), sy = 1 / t;
  return (v) => {
    const ax = v.x - eye[0], ay = v.y - eye[1], az = v.z - eye[2];
    const w = ax * f[0] + ay * f[1] + az * f[2], X = (ax * right[0] + az * right[2]) * sx, Y = (ax * up[0] + ay * up[1] + az * up[2]) * sy;
    return { w, X, Y, code: (X > w ? 1 : 0) | (X < -w ? 2 : 0) | (Y > w ? 4 : 0) | (Y < -w ? 8 : 0) | (w < 100 ? 16 : 0) };
  };
}

function features(cam) {
  const eye = eyeOf(cam), focus = cam.focus;
  const proj = projector(eye, focus);
  const cull = (verts) => {
    let all = 31;
    for (const v of verts) { all &= proj(v).code; if (!all) return false; }
    return all !== 0;
  };
  const vis = visible(eye, focus);
  const s = { chunks: vis.list.length, hidden: vis.hidden, culled: vis.culled, tris: 0, drawn: 0, back: 0, offscreen: 0, nearClip: 0, verts: 0, vloads: 0, loads: 0, tluts: 0, cmds: 0, alphaTris: 0, xluTris: 0, area: 0 };
  for (const i of vis.list) {
    const c = h.chunks[i];
    const onTri = (v, cullBack) => {
      const p = v.map(proj);
      if (p[0].code & p[1].code & p[2].code) { s.offscreen++; return; }
      if ((p[0].code | p[1].code | p[2].code) & 16) {
        // crosses the near plane: clipped, drawn
        s.nearClip++; s.drawn++;
        if (c.layer === 4) s.alphaTris++; else if (c.layer === 5) s.xluTris++;
        return;
      }
      const q = p.map((o) => [o.X / o.w, -o.Y / o.w]);
      const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
      if (cullBack && area > 0) { s.back++; return; }
      s.drawn++;
      s.area += Math.min(4, Math.abs(area) / 2) ;
      if (c.layer === 4) s.alphaTris++; else if (c.layer === 5) s.xluTris++;
    };
    const r = runDisplayList(blob, c.dl, { layer: c.layer, collect: false, page: h.pageOf(c), residentSize: h.totalSize, cull, onTri });
    s.tris += r.stats.tris; s.verts += r.stats.verts; s.vloads += r.stats.vloads; s.loads += r.stats.loads.tex; s.tluts += r.stats.loads.tlut; s.cmds += r.stats.cmds;
  }
  s.area = Math.round(s.area * 1000) / 1000;
  s.allChunks = h.chunkCount;
  s.objects = h.objectCount;
  const r = { eye: eye.map((v) => Math.round(v * 10) / 10), f: s };
  // (calibration: where the model would have put the camera itself)
  if (cam.camAt) r.eyeModel = eyeOf(cam, false).map((v) => Math.round(v * 10) / 10);
  return r;
}

let coef = null;
try { coef = JSON.parse(fs.readFileSync(coefPath, 'utf8')); } catch { /* not fitted yet */ }
const lin = (m, f) => m.intercept + Object.entries(m.w).reduce((a, [k, w]) => a + w * (f[k] || 0), 0);
export function predict(c, f) {
  const rsp = lin(c.rsp, f), cpu = lin(c.cpu, f);
  const t = Math.max(rsp, cpu) + c.fps.overhead;
  return { rsp: Math.round(rsp * 100) / 100, cpu: Math.round(cpu * 100) / 100, fps: Math.round(Math.min(c.fps.cap, c.fps.k / t) * 10) / 10 };
}
const out = cams.map((cam) => {
  const r = features(cam);
  return { name: cam.name || cam.view, ...r, ...(coef ? { pred: predict(coef, r.f) } : {}) };
});
console.log(JSON.stringify(out));
