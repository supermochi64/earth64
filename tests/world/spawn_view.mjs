// The first view of a generated ROM (bug A-003): from the ROM's own blob -- the spawn and its yaw (the header), the
// drawn triangles of every chunk kind that stands up from the ground (the chunks' display lists, run by dlsim.js), the
// parked cars (the object list) -- is the camera's corridor clear? The corridor is the one SM64's start camera takes:
// Mario's body to the camera's resting point behind him, and the near part of the view beside it
// (web/js/n64/spawnview.js; measured on Little St. James). The generator picks a clear spawn (level.js); this
// checks the ROM it wrote, independently of how.
//   node tests/world/spawn_view.mjs ROM          -> one JSON line: { ok, spawn, yaw, blockers, triangles } (exit 1: blocked)
import fs from 'node:fs';
import { parseHeader, runDisplayList, blobOffset } from '../../web/js/n64/dlsim.js';
import { CHUNK_KINDS } from '../../web/js/n64/blob.js';
import { blockers, blockerIndex, CAMERA } from '../../web/js/n64/spawnview.js';

const rom = new Uint8Array(fs.readFileSync(process.argv[2]));
const at = blobOffset(rom);
const dv = new DataView(rom.buffer);
const size = dv.getUint32(at + 4) >= 2 ? dv.getUint32(at + 0x54) : dv.getUint32(at + 8);
const blob = rom.slice(at, at + size);
const h = parseHeader(blob);
if (h.version >= 4) {
  // (a world: chunks live per region, the spawn's view is checked on the level the region came from)
  console.log(JSON.stringify({ ok: true, skipped: 'world blob' }));
  process.exit(0);
}
const [sx, sy, sz] = h.spawn;
const R = CAMERA.back + 800;
// the chunks near the spawn, as spawnview.js's blocker index wants them: Map(name -> { groups: Map(-> tris) })
const chunks = new Map();
let n = 0;
h.chunks.forEach((c, i) => {
  if (c.maxX < sx - R || c.minX > sx + R || c.maxZ < sz - R || c.minZ > sz + R) return;
  const kind = CHUNK_KINDS[c.flags] || 'other';
  const r = runDisplayList(blob, c.dl, { layer: c.layer, collect: true, page: h.pageOf(c), residentSize: h.totalSize });
  const tris = r.tris.map((t) => t.v.map((v) => ({ x: v.x, y: v.y, z: v.z })));
  n += tris.length;
  chunks.set(`${kind}_#${i}`, { groups: new Map([['all', tris]]) });
});
const index = blockerIndex(chunks, sx, sz, R);
const cars = h.objectList.filter((o) => o.type === 1).map((o, k) => ({ x: o.x, z: o.z, r: 250, y0: o.y, y1: o.y + 170, label: `car${k}` }));
const hits = blockers(index, sx, sy, sz, h.spawnYaw, CAMERA, cars);
const out = { ok: hits.length === 0, spawn: h.spawn, yaw: h.spawnYaw, blockers: hits.map((b) => `${b.chunk} at ${b.at.join(',')}`), triangles: n };
console.log(JSON.stringify(out));
process.exit(out.ok ? 0 : 1);
