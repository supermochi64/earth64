// What the RSP gets per camera of the world suite's fixed set (tests/world/cams.py), using the base's own chunk
// culling (base/src/earth64/e64_level.c cull_chunks: sphere vs frustum, lodFar, lodNear; every page resident):
// triangles, vertices, vertex loads, texture loads, DL commands -- in all and per chunk kind (level.js chunk name
// prefix, from <blob>.chunks.json when the generator wrote it).
// Blocks behind a G_CULLDL box test (blob.js cullBlocks) count only when the camera sees their box.
//   node tests/world/cam_cost.mjs out/world/<id>/rom.blob CAMS_JSON [--fov 45] [--table [--ms]] [--no-culldl]
import fs from 'node:fs';
import { parseHeader, runDisplayList } from '../../web/js/n64/dlsim.js';

const args = process.argv.slice(2);
const argOf = (k) => (args.indexOf(k) >= 0 ? args[args.indexOf(k) + 1] : null);
const file = args[0], cams = JSON.parse(fs.readFileSync(args[1], 'utf8'));
const fovArg = args.indexOf('--fov');
const FOV = fovArg >= 0 ? Number(args[fovArg + 1]) : 45;
const blob = new Uint8Array(fs.readFileSync(file));
const h = parseHeader(blob);
let names = null;
try { names = JSON.parse(fs.readFileSync(file.replace(/\.blob$/, '') + '.chunks.json', 'utf8')); } catch { /* kinds unknown */ }
const kindOf = (i) => (names && names[i] ? names[i].replace(/_.*$/, '') : `layer${h.chunks[i].layer}`);
// what a chunk's display list sends from a camera: its blocks behind a G_CULLDL box test count only when the
// camera sees their box (cull = null: everything)
const costOf = (i, cull = null) => {
  const c = h.chunks[i];
  const r = runDisplayList(blob, c.dl, { layer: c.layer, collect: false, page: h.pageOf(c), residentSize: h.totalSize, cull });
  return { tris: r.stats.tris, verts: r.stats.verts, vloads: r.stats.vloads, loads: r.stats.loads.tex, cmds: r.stats.cmds };
};
// the base's fog cull (e64_level.c cull_chunks): no chunk wholly beyond the depth where the fog is complete
// (the frustum: near 100, far 32000)
// (a camera may carry the plane's view, as ares_plane_fps.py records it: fogN / fogF / near / far, lodK, lodDrop --
// e64_level.c cull_set: limits <= E64_LOD_TRUE are x lodK from the real eye, the others from the eye lodDrop lower)
const fogDepthOf = (fn, ff, zn, zf) => { if (!(ff > fn && ff < 1000)) return 0; const A = (zf + zn) / (zf - zn), B = 2 * zf * zn / (zf - zn), nd = (ff - 500) / 500; return A - nd > 1e-5 ? B / (A - nd) : 0; };
const LOD_TRUE = 26;
let FOG_DEPTH;
const FOG_DEPTH0 = (() => { const fn = h.fogNear, ff = h.fogFar, zn = 100, zf = 32000; if (!(ff > fn && ff < 1000)) return 0; const A = (zf + zn) / (zf - zn), B = 2 * zf * zn / (zf - zn), nd = (ff - 500) / 500; return A - nd > 1e-5 ? B / (A - nd) : 0; })();
const half = (FOV / 2 + 360 * 0x200 / 65536) * Math.PI / 180;
const tanV = Math.tan(half), tanH = tanV * 4 / 3, kV = Math.sqrt(1 + tanV * tanV), kH = Math.sqrt(1 + tanH * tanH);

/** The camera's frame: forward, right, up (as the base computes it). */
function frame(eye, focus) {
  let f = focus.map((v, i) => v - eye[i]);
  const l = Math.hypot(...f); f = f.map((v) => v / l);
  let right = [-f[2], 0, f[0]]; const rl = Math.hypot(right[0], right[2]) || 1; right = right.map((v) => v / rl);
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  return { f, right, up };
}

/** The chunks the base draws from this camera (indices). */
export function visible(eye, focus, view = {}) {
  const { f, right, up } = frame(eye, focus);
  const lk = view.lodK > 0.1 && view.lodK < 1 ? view.lodK : 1, drop = view.lodDrop || 0;
  const leye = [eye[0], eye[1] - drop, eye[2]];
  // (--lkv V=K,...: what-if, the limit value V's factor K instead of lodK -- e.g. 26=0.35 the buildings' switch)
  const lkv = new Map((argOf('--lkv') || '').split(',').filter(Boolean).map((q) => q.split('=').map(Number)));
  const lim = (v) => v * 256 * (v <= LOD_TRUE ? (lkv.has(v) && lk < 1 ? lkv.get(v) : lk) : 1);
  const d2of = (c, e) => {
    const qx = e[0] < c.minX ? c.minX - e[0] : e[0] > c.maxX ? e[0] - c.maxX : 0;
    const qz = e[2] < c.minZ ? c.minZ - e[2] : e[2] > c.maxZ ? e[2] - c.maxZ : 0;
    const qy = e[1] < c.minY ? c.minY - e[1] : e[1] > c.maxY ? e[1] - c.maxY : 0;
    return qx * qx + qy * qy + qz * qz;
  };
  const out = [];
  h.chunks.forEach((c, i) => {
    const ex = (c.maxX - c.minX) / 2, ey = (c.maxY - c.minY) / 2, ez = (c.maxZ - c.minZ) / 2;
    const dx = c.minX + ex - eye[0], dy = c.minY + ey - eye[1], dz = c.minZ + ez - eye[2];
    const r = Math.hypot(ex, ey, ez);
    const z = dx * f[0] + dy * f[1] + dz * f[2];
    if (z < -r || (FOG_DEPTH > 0 && z - r > FOG_DEPTH)) return;
    const d2 = d2of(c, leye), d2t = drop > 0 ? d2of(c, eye) : d2; // (3D, like the base)
    if (c.lodFar && (c.lodFar <= LOD_TRUE ? d2t : d2) > lim(c.lodFar) ** 2) return;
    if (c.lodNear && (c.lodNear <= LOD_TRUE ? d2t : d2) < lim(c.lodNear) ** 2) return;
    const x = dx * right[0] + dz * right[2], y = dx * up[0] + dy * up[1] + dz * up[2];
    if (Math.abs(x) - r * kH > z * tanH || Math.abs(y) - r * kV > z * tanV) return;
    out.push(i);
  });
  return out;
}

/** G_CULLDL as the RSP does it from this camera: every vertex outside one side of the screen (or in front of the
 *  near plane) -> culled. (Clip codes like F3DEX2's: x > w, x < -w, y > w, y < -w, w < near.) */
export function culler(eye, focus) {
  const { f, right, up } = frame(eye, focus);
  const t = Math.tan((FOV / 2) * Math.PI / 180), sx = 1 / (t * 4 / 3), sy = 1 / t;
  return (verts) => {
    let all = 31;
    for (const v of verts) {
      const ax = v.x - eye[0], ay = v.y - eye[1], az = v.z - eye[2];
      const w = ax * f[0] + ay * f[1] + az * f[2], X = (ax * right[0] + az * right[2]) * sx, Y = (ax * up[0] + ay * up[1] + az * up[2]) * sy;
      all &= (X > w ? 1 : 0) | (X < -w ? 2 : 0) | (Y > w ? 4 : 0) | (Y < -w ? 8 : 0) | (w < 100 ? 16 : 0);
      if (!all) return false;
    }
    return all !== 0;
  };
}

const out = [];
for (const cam of cams) {
  const s = { name: cam.name, chunks: 0, tris: 0, verts: 0, vloads: 0, loads: 0, cmds: 0, kinds: {} };
  const cull = args.includes('--no-culldl') ? null : culler(cam.pos, cam.focus);
  FOG_DEPTH = cam.fogF ? fogDepthOf(cam.fogN, cam.fogF, cam.near, cam.far) : FOG_DEPTH0;
  for (const i of visible(cam.pos, cam.focus, cam)) {
    const cost = { [i]: costOf(i, cull) };
    s.chunks++;
    const k = kindOf(i);
    const kk = s.kinds[k] || (s.kinds[k] = { chunks: 0, tris: 0, verts: 0, loads: 0 });
    kk.chunks++; kk.tris += cost[i].tris; kk.verts += cost[i].verts; kk.loads += cost[i].loads;
    for (const key of ['tris', 'verts', 'vloads', 'loads', 'cmds']) s[key] += cost[i][key];
  }
  out.push(s);
}
if (args.includes('--table')) {
  for (const s of out) {
    // --ms: per kind ~RSP ms in ares (docs/knowledge/engineering/perf.md: ~1.7 us a sent triangle (about 40 % are drawn
    // at 4 us), 0.6 us a vertex, 12 us a texture load), largest first
    const ms = (v) => v.tris * 0.0017 + v.verts * 0.0006 + v.loads * 0.012;
    const kinds = args.includes('--ms')
      ? Object.entries(s.kinds).sort((a, b) => ms(b[1]) - ms(a[1])).map(([k, v]) => `${k} ${ms(v).toFixed(1)} (${v.tris}t ${v.verts}v ${v.loads}l)`).join(', ')
      : Object.entries(s.kinds).sort((a, b) => b[1].tris - a[1].tris).map(([k, v]) => `${k} ${v.tris}`).join(', ');
    console.log(`${s.name.padEnd(9)} chunks ${String(s.chunks).padStart(4)} tris ${String(s.tris).padStart(6)} verts ${String(s.verts).padStart(6)} vloads ${String(s.vloads).padStart(5)} texloads ${String(s.loads).padStart(4)} cmds ${String(s.cmds).padStart(6)} | ${kinds}`);
  }
} else console.log(JSON.stringify(out, null, 1));
