// usage: node tests/world/page_working_set.mjs out/roms/NAME.blob '[x,y,z]'   (generate with --blob: NAME.chunks.json beside it)
// the page bytes a camera at the spawn wants (base cull rules simplified: lodFar / lodNear x 256 from the eye, 60 deg
// frustum, fog off): per direction, near (< FAR_PRIO 6000) and far, by chunk kind
import fs from 'node:fs';
import { parseHeader } from '../../web/js/n64/dlsim.js';
const blob = new Uint8Array(fs.readFileSync(process.argv[2]));
const names = JSON.parse(fs.readFileSync(process.argv[2].replace(/\.blob$/, '.chunks.json'), 'utf8'));
const h = parseHeader(blob);
const sp = JSON.parse(process.argv[3]);          // [x, y, z]
const eye = [sp[0], sp[1] + 200, sp[2]];
const detail = new Set(h.chunks.filter((c) => c.lodNear && c.altPage).map((c) => c.altPage));
for (const [dn, yaw] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
  const fx = Math.sin(yaw * Math.PI / 180), fz = Math.cos(yaw * Math.PI / 180);
  const want = new Map(), kinds = {};
  h.chunks.forEach((c, i) => {
    const qx = Math.max(c.minX - eye[0], 0, eye[0] - c.maxX), qy = Math.max(c.minY - eye[1], 0, eye[1] - c.maxY), qz = Math.max(c.minZ - eye[2], 0, eye[2] - c.maxZ);
    const d = Math.hypot(qx, qy, qz);
    if (c.lodFar && d > c.lodFar * 256) return;
    if (c.lodNear && d < c.lodNear * 256) return;
    const cx = (c.minX + c.maxX) / 2 - eye[0], cz = (c.minZ + c.maxZ) / 2 - eye[2], r = Math.hypot(c.maxX - c.minX, c.maxZ - c.minZ) / 2;
    const z = cx * fx + cz * fz, x = cx * fz - cz * fx;
    if (z < -r || Math.abs(x) - r > z * Math.tan(35 * Math.PI / 180) * 1.0) return;
    if (!c.page) return;
    const pg = h.pages[c.page - 1];
    const k = names[i].replace(/_.*$/, '');
    if (!want.has(c.page)) { want.set(c.page, { d, size: pg.size, k }); }
    else want.get(c.page).d = Math.min(want.get(c.page).d, d);
  });
  let near = 0, far = 0, n = 0, det = 0, cov = 0;
  for (const [p, w] of want) { n++; if (detail.has(p)) det += w.size; else cov += w.size; if (w.d < 6000) near += w.size; else far += w.size; kinds[w.k] = (kinds[w.k] || 0) + w.size; }
  console.log(dn, 'pages', n, 'coverage KB', (cov / 1024) | 0, 'detail KB', (det / 1024) | 0, 'near KB', (near / 1024) | 0, 'far KB', (far / 1024) | 0, 'by kind KB', JSON.stringify(Object.fromEntries(Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, (v / 1024) | 0]))));
}
