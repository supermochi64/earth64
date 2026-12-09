import { CHUNK_KINDS } from './blob.js';
// A small F3DEX2 + RDP model that runs the blob's own display lists: validates them (vertex
// indices, segment addresses, alignment, texture loads vs. tiles, the state left behind) and emits
// the triangles they draw (positions, colours, texture lookups through an emulated TMEM) for the
// software preview. No DOM; runs in Node and the browser.

// chunk table entries: 20 bytes in blob version 1, 24 in version 2 (+ page, altPage)
const chunkSize = (version) => (version >= 2 ? 24 : 20);

export function parseHeader(blob) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const h = {
    magic: String.fromCharCode(blob[0], blob[1], blob[2], blob[3]), version: dv.getUint32(4), totalSize: dv.getUint32(8),
    chunkTable: dv.getUint32(0x0C), chunkCount: dv.getUint32(0x10), collision: dv.getUint32(0x14), surfaceCount: dv.getUint32(0x18),
    objects: dv.getUint32(0x1C), objectCount: dv.getUint32(0x20),
    spawn: [dv.getInt16(0x24), dv.getInt16(0x26), dv.getInt16(0x28)], spawnYaw: dv.getInt16(0x2A),
    sky: [...blob.subarray(0x2C, 0x30)], fogColor: [...blob.subarray(0x30, 0x34)], fogNear: dv.getInt16(0x34), fogFar: dv.getInt16(0x36),
    extent: dv.getInt16(0x38), deathY: dv.getInt16(0x3A), music: blob[0x3C], terrain: blob[0x3D], flags: dv.getUint16(0x3E),
    waterBoxes: dv.getUint32(0x40), waterBoxCount: dv.getUint32(0x44), skybox: dv.getUint32(0x48),
    pageTable: dv.getUint32(0x4C), pageCount: dv.getUint32(0x50), imageSize: dv.getUint32(0x54), maxPage: dv.getUint32(0x58),
    name: String.fromCharCode(...blob.subarray(0x60, 0x80)).replace(/\0[\s\S]*$/, ''),
  };
  if (h.version < 2) { h.pageTable = 0; h.pageCount = 0; h.imageSize = h.totalSize; h.maxPage = 0; }
  const off = (a) => a & 0x00FFFFFF;
  h.chunks = [];
  for (let i = 0; i < h.chunkCount; i++) {
    const o = off(h.chunkTable) + i * chunkSize(h.version);
    const v2 = h.version >= 2;
    h.chunks.push({ minX: dv.getInt16(o), minZ: dv.getInt16(o + 2), maxX: dv.getInt16(o + 4), maxZ: dv.getInt16(o + 6), minY: dv.getInt16(o + 8), maxY: dv.getInt16(o + 10),
      layer: blob[o + 12], lodFar: blob[o + 13], lodNear: blob[o + 14], flags: v2 ? blob[o + 15] : 0, dl: dv.getUint32(o + 16),
      page: v2 ? dv.getUint16(o + 20) : 0, altPage: v2 ? dv.getUint16(o + 22) : 0 });
  }
  // streamed pages: { offset (from the blob's start), size, minX, minZ, maxX, maxZ }
  h.pages = [];
  for (let i = 0; i < h.pageCount; i++) {
    const o = off(h.pageTable) + i * 16;
    h.pages.push({ offset: dv.getUint32(o), size: dv.getUint32(o + 4), minX: dv.getInt16(o + 8), minZ: dv.getInt16(o + 10), maxX: dv.getInt16(o + 12), maxZ: dv.getInt16(o + 14) });
  }
  // the page a chunk's display list lives in (or null: in the RAM part)
  h.pageOf = (c) => (c.page ? h.pages[c.page - 1] || null : null);
  h.objectList = [];
  for (let i = 0; i < h.objectCount; i++) {
    const o = off(h.objects) + i * 12;
    h.objectList.push({ type: dv.getUint16(o), x: dv.getInt16(o + 2), y: dv.getInt16(o + 4), z: dv.getInt16(o + 6), yaw: dv.getInt16(o + 8), param: dv.getUint16(o + 10) });
  }
  h.waterList = [];
  for (let i = 0; i < h.waterBoxCount; i++) {
    const o = off(h.waterBoxes) + i * 12;
    h.waterList.push([0, 2, 4, 6, 8, 10].map((k) => dv.getInt16(o + k)));
  }
  // version 3+: the PVS, scrolls and map pointers; version 4: the world (docs/WORLD_STREAMING.md)
  if (h.version >= 3 && blob.length >= 0x94) { h.pvs = dv.getUint32(0x80); h.scrolls = dv.getUint32(0x84); h.scrollCount = dv.getUint32(0x88); h.map = dv.getUint32(0x8C); }
  if (h.version >= 4) { h.worldAddr = dv.getUint32(0x90); h.world = parseWorld(blob, h.worldAddr); }
  return h;
}

// A world blob's E64World and its regions (blob version 4, docs/WORLD_STREAMING.md). blob: the whole image.
// -> { version, regionSize, nx, nz, ..., regions: [{ i, j, draw, drawSize, col, colSize, chunkCount, pageCount,
//      surfaceCount, objectCount, cellNodes, objBase, chunks: [...], pages: [...] }] } (chunks / pages as in
//      parseHeader, region-local; page numbers local to the region)
export function parseWorld(blob, addr) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const o = addr & 0xFFFFFF;
  const w = {
    addr, version: dv.getUint16(o), regionSize: dv.getUint16(o + 2), nx: blob[o + 4], nz: blob[o + 5], drawRadius: blob[o + 6], colRadius: blob[o + 7],
    x0: dv.getInt32(o + 8), z0: dv.getInt32(o + 0x0C), spawnX: dv.getInt32(o + 0x10), spawnZ: dv.getInt32(o + 0x14),
    startI: dv.getUint16(o + 0x18), startJ: dv.getUint16(o + 0x1A), borderX: dv.getInt32(o + 0x1C), borderZ: dv.getInt32(o + 0x20),
    maxChunks: dv.getUint16(o + 0x24), maxPages: dv.getUint16(o + 0x26), maxDrawBytes: dv.getUint32(o + 0x28), maxColBytes: dv.getUint32(o + 0x2C),
    maxWindowSurfaces: dv.getUint32(o + 0x30), maxWindowNodes: dv.getUint32(o + 0x34), regionTable: dv.getUint32(o + 0x38),
    maxWindowObjects: dv.getUint16(o + 0x3C), objectTotal: dv.getUint16(o + 0x3E),
    redStarX: dv.getInt32(o + 0x40), redStarZ: dv.getInt32(o + 0x44), redStarY: dv.getInt16(o + 0x48), redCoins: blob[o + 0x4A], redStarParam: blob[o + 0x4B],
    carVariants: blob[o + 0x4C], regions: [],
  };
  const rt = w.regionTable & 0xFFFFFF;
  for (let k = 0; k < w.nx * w.nz; k++) {
    const q = rt + k * 32;
    if (q + 32 > blob.length) break;
    const r = { i: k % w.nx, j: Math.floor(k / w.nx), draw: dv.getUint32(q), drawSize: dv.getUint32(q + 4), col: dv.getUint32(q + 8), colSize: dv.getUint32(q + 12),
      chunkCount: dv.getUint16(q + 16), pageCount: dv.getUint16(q + 18), surfaceCount: dv.getUint16(q + 20), objectCount: dv.getUint16(q + 22),
      cellNodes: dv.getUint32(q + 24), objBase: dv.getUint16(q + 28), chunks: [], pages: [] };
    if (r.draw && r.draw + 24 * r.chunkCount + 16 * r.pageCount <= blob.length) {
      for (let i = 0; i < r.chunkCount; i++) {
        const c = r.draw + i * 24;
        r.chunks.push({ minX: dv.getInt16(c), minZ: dv.getInt16(c + 2), maxX: dv.getInt16(c + 4), maxZ: dv.getInt16(c + 6), minY: dv.getInt16(c + 8), maxY: dv.getInt16(c + 10),
          layer: blob[c + 12], lodFar: blob[c + 13], lodNear: blob[c + 14], flags: blob[c + 15], dl: dv.getUint32(c + 16), page: dv.getUint16(c + 20), altPage: dv.getUint16(c + 22) });
      }
      for (let i = 0; i < r.pageCount; i++) {
        const g = r.draw + 24 * r.chunkCount + i * 16;
        r.pages.push({ offset: dv.getUint32(g), size: dv.getUint32(g + 4), minX: dv.getInt16(g + 8), minZ: dv.getInt16(g + 10), maxX: dv.getInt16(g + 12), maxZ: dv.getInt16(g + 14) });
      }
    }
    r.pageOf = (c) => (c.page ? r.pages[c.page - 1] || null : null);
    w.regions.push(r);
  }
  return w;
}

const FORCE_TYPES = new Set([0x0004, 0x000E, 0x0024, 0x0025, 0x0027, 0x002C, 0x002D]);

// A world region's collision block. -> { verts, tris: [{ type, v: [[x,y,z] x3], ids }], objects, water, errors }
export function parseWorldCollision(blob, offset, size) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const errors = [];
  const out = { verts: [], tris: [], objects: [], water: [], errors };
  if (offset + 16 > blob.length) { errors.push('collision block past the image'); return out; }
  const nv = dv.getUint16(offset), nw = dv.getUint16(offset + 2), nt = dv.getUint32(offset + 4), no = dv.getUint16(offset + 8);
  let p = offset + 16;
  const need = 16 + ((nv * 6 + 3) & ~3) + nt * 8 + no * 12 + nw * 12;
  if (((need + 15) & ~15) !== size) errors.push(`collision block: ${size} bytes, its counts make ${(need + 15) & ~15}`);
  if (offset + need > blob.length) { errors.push('collision block runs past the image'); return out; }
  for (let i = 0; i < nv; i++, p += 6) out.verts.push([dv.getInt16(p), dv.getInt16(p + 2), dv.getInt16(p + 4)]);
  p = (p + 3) & ~3;
  for (let i = 0; i < nt; i++, p += 8) {
    const ids = [dv.getUint16(p), dv.getUint16(p + 2), dv.getUint16(p + 4)], type = dv.getUint16(p + 6);
    if (ids.some((v) => v >= nv)) { errors.push(`collision index out of range (${ids})`); continue; }
    if (FORCE_TYPES.has(type)) errors.push(`collision type ${hex(type)} needs a force`);
    out.tris.push({ type, ids, v: ids.map((v) => out.verts[v]) });
  }
  for (let i = 0; i < no; i++, p += 12) out.objects.push({ type: dv.getUint16(p), x: dv.getInt16(p + 2), y: dv.getInt16(p + 4), z: dv.getInt16(p + 6), yaw: dv.getInt16(p + 8), param: dv.getUint16(p + 10) });
  for (let i = 0; i < nw; i++, p += 12) out.water.push([0, 2, 4, 6, 8, 10].map((k) => dv.getInt16(p + k)));
  return out;
}

// Parses the collision data. -> { verts, tris: [{ type, v: [[x,y,z] x3] }], water, errors }
export function parseCollision(blob, addr) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const errors = [];
  let p = addr & 0xFFFFFF;
  const rd = () => { const v = dv.getInt16(p); p += 2; return v; };
  if (rd() !== 0x40) errors.push('collision does not start with COL_INIT');
  // several vertex blocks are allowed: each 0x40 replaces the vertices the following triangles index
  let nv = rd();
  let verts = [];
  const allVerts = [];
  for (let i = 0; i < nv; i++) verts.push([rd(), rd(), rd()]);
  allVerts.push(...verts);
  const tris = [];
  const FORCE = FORCE_TYPES;
  for (;;) {
    const type = rd();
    if (type === 0x41) break;
    if (type === 0x40) {
      nv = rd(); verts = [];
      for (let i = 0; i < nv; i++) verts.push([rd(), rd(), rd()]);
      allVerts.push(...verts);
      continue;
    }
    const n = rd();
    for (let i = 0; i < n; i++) {
      const a = rd(), b = rd(), c = rd();
      if (FORCE.has(type)) rd();
      if (a >= nv || b >= nv || c >= nv || a < 0 || b < 0 || c < 0) errors.push(`collision index out of range (${a},${b},${c})`);
      tris.push({ type, v: [verts[a], verts[b], verts[c]] });
    }
    if (p > blob.length) { errors.push('collision runs past the blob'); break; }
  }
  const water = [];
  let cmd = rd();
  if (cmd === 0x44) {
    const n = rd();
    for (let i = 0; i < n; i++) water.push([rd(), rd(), rd(), rd(), rd(), rd()]);
    cmd = rd();
  }
  if (cmd !== 0x42) errors.push('collision does not end with COL_END');
  return { verts: allVerts, tris, water, errors };
}

const DEFAULT_GEOM = 0x1 | 0x4 | 0x200000 | 0x400 | 0x20000;
const CLIPPING = 0x800000; // F3DEX2 starts with it set; the game never clears it

// Runs one display list. -> { tris: [...], errors: [], warnings: [], stats }
// blob: the whole image (RAM part + pages). Segment 0x0E addresses are offsets into the RAM part (its first
// `residentSize` bytes, default all of it), segment 0x0D ones into `page` ({ offset, size }: the page the
// base has in its cache when it draws this list; parseHeader's h.pageOf(chunk)).
// Each emitted triangle: { v: [{x,y,z,s,t,r,g,b,a}] (s/t in texels), tex: null | { sample(s,t) -> [r,g,b,a] },
//   layer, cull, combine: 'tex'|'texA'|'shadePrim', prim }
// cull: optional (verts) => true when a G_CULLDL test over those loaded vertices ends the display list (a camera's
// view; without it every block is drawn, as from a camera that sees everything)
// onTri: optional (verts, cullBack) => void for every triangle sent (tests/world/fps_model.mjs counts what is drawn)
export function runDisplayList(blob, dlAddr, { layer = 1, collect = true, page = null, residentSize = 0, cull = null, onTri = null } = {}) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const errors = [], warnings = [];
  const tris = [];
  const vbuf = new Array(32).fill(null);
  const tmem = new Uint8Array(4096);
  const tiles = Array.from({ length: 8 }, () => ({ fmt: 0, siz: 0, line: 0, tmem: 0, pal: 0, cms: 0, cmt: 0, masks: 0, maskt: 0, uls: 0, ult: 0, lrs: 0, lrt: 0 }));
  let timg = { fmt: 0, siz: 0, addr: 0 };
  let geom = DEFAULT_GEOM | CLIPPING, othermodeH = 0, otherL = 0, combine = [0, 0], prim = [255, 255, 255, 255];
  let texOn = false, texTile = 0, tlut = 0, cycle2 = false, env = [0, 0, 0, 0];
  let tmemFill = new Int32Array(4096).fill(-1); // which load wrote each byte (to detect stale reads)
  let loadId = 0;
  const loadsOf = { tex: 0, tlut: 0 };
  let nVerts = 0, nVloads = 0, nTris = 0;
  const ramEnd = residentSize || blob.length;
  let segEnd = ramEnd; // the end of the region the last address resolved into
  const seg = (a, what, align = 8) => {
    const sg = a >>> 24;
    let o = a & 0xFFFFFF;
    if (sg === 0x0D && page) {
      if (o >= page.size) { errors.push(`${what}: address ${hex(a)} past its page`); return -1; }
      o += page.offset;
      segEnd = Math.min(blob.length, page.offset + page.size);
    } else if (sg === 0x0E) {
      if (o >= ramEnd) { errors.push(`${what}: address ${hex(a)} past the blob's RAM part`); return -1; }
      segEnd = ramEnd;
    } else { errors.push(`${what}: address ${hex(a)} not in segment 0x0E${page ? ' or its page (0x0D)' : ''}`); return -1; }
    if (o % align) errors.push(`${what}: address ${hex(a)} not ${align}-byte aligned`);
    return o;
  };
  let pc = seg(dlAddr, 'display list');
  if (pc < 0) return { tris, errors, warnings };
  let dlEnd = segEnd;
  let steps = 0, ended = false;
  const stack = []; // G_DL return addresses
  while (!ended) {
    if (pc + 8 > dlEnd) { errors.push('display list runs past the blob'); break; }
    if (++steps > 2e6) { errors.push('display list too long / no end'); break; }
    const w0 = dv.getUint32(pc), w1 = dv.getUint32(pc + 4);
    pc += 8;
    const op = w0 >>> 24;
    switch (op) {
      case 0x01: { // VTX
        const n = (w0 >>> 12) & 0xFF, end = (w0 >>> 1) & 0x7F, v0 = end - n;
        nVerts += n; nVloads++;
        if (n < 1 || n > 32 || v0 < 0 || end > 32) { errors.push(`G_VTX n=${n} v0=${v0}`); break; }
        const o = seg(w1, 'G_VTX', 8);
        if (o < 0) break;
        if (o + n * 16 > segEnd) { errors.push('G_VTX reads past the blob'); break; }
        for (let i = 0; i < n; i++) {
          const q = o + i * 16;
          vbuf[v0 + i] = { x: dv.getInt16(q), y: dv.getInt16(q + 2), z: dv.getInt16(q + 4), s: dv.getInt16(q + 8) / 32, t: dv.getInt16(q + 10) / 32,
            r: blob[q + 12], g: blob[q + 13], b: blob[q + 14], a: blob[q + 15] };
        }
        break;
      }
      case 0x05: case 0x06: { // TRI1 / TRI2
        const list = [[(w0 >>> 16) & 0xFF, (w0 >>> 8) & 0xFF, w0 & 0xFF]];
        if (op === 0x06) list.push([(w1 >>> 16) & 0xFF, (w1 >>> 8) & 0xFF, w1 & 0xFF]);
        for (const t of list) {
          if (t.some((i) => i & 1)) errors.push('triangle index not even (F3DEX2 uses index * 2)');
          const ids = t.map((i) => i >> 1);
          if (ids.some((i) => i >= 32)) { errors.push(`vertex index >= 32: ${ids}`); continue; }
          if (ids.some((i) => !vbuf[i])) { errors.push(`triangle uses an unloaded vertex: ${ids}`); continue; }
          const v = ids.map((i) => vbuf[i]);
          let tex = null;
          if (texOn) {
            tex = checkAndSampler(v, texTile);
            if (tex && isDetail(combine)) {
              if (!cycle2) errors.push('detail combiner in 1-cycle mode');
              const t1 = checkAndSampler(v, texTile + 1, true);
              if (t1) {
                const t0 = tex, e = env.slice();
                tex = { w: t0.w, h: t0.h, sample(s0, tt) { const a = t0.sample(s0, tt), b = t1.sample(s0, tt); return [0, 1, 2].map((k) => Math.max(0, Math.min(255, a[k] + (b[k] - e[k]) * (a[3] / 255)))).concat(255); } };
              }
            }
          }
          nTris++;
          if (onTri) onTri(v, (geom & 0x400) !== 0);
          if (collect) {
            const cm = combineKind(combine);
            tris.push({ v, tex, layer, cull: (geom & 0x400) !== 0, combine: cm, prim: prim.slice() });
          }
        }
        break;
      }
      case 0xD7: texOn = ((w0 >>> 1) & 0x7F) !== 0; texTile = (w0 >>> 8) & 7; break;
      case 0xD9: geom = ((geom & (w0 & 0xFFFFFF)) | w1) >>> 0; break;
      case 0xDB: break; // moveword (fog position)
      case 0xDF:
        if (stack.length) [pc, dlEnd] = stack.pop(); else ended = true;
        break;
      case 0xDE: { // G_DL: call (w0 bit 16: branch, no return)
        const o = seg(w1, 'G_DL', 8);
        if (o < 0) break;
        if (!((w0 >>> 16) & 0xFF)) {
          if (stack.length >= 9) { errors.push('G_DL nested too deep'); break; }
          stack.push([pc, dlEnd]);
        }
        pc = o; dlEnd = segEnd;
        break;
      }
      case 0x03: { // G_CULLDL
        const v0 = (w0 & 0xFFFF) >> 1, vn = (w1 & 0xFFFF) >> 1;
        if (v0 > vn || vn >= 32 || vbuf.slice(v0, vn + 1).some((v) => !v)) { errors.push(`G_CULLDL ${v0}..${vn} over unloaded vertices`); break; }
        if (cull && cull(vbuf.slice(v0, vn + 1))) { if (stack.length) [pc, dlEnd] = stack.pop(); else ended = true; }
        break;
      }
      case 0xE2: otherL = w1; break;
      case 0xE3: {
        const len = (w0 & 0xFF) + 1, sft = 32 - ((w0 >>> 8) & 0xFF) - len;
        const mask = ((1 << len) - 1) << sft;
        othermodeH = ((othermodeH & ~mask) | (w1 & mask)) >>> 0;
        tlut = (othermodeH >>> 14) & 3;
        cycle2 = ((othermodeH >>> 20) & 3) === 1;
        break;
      }
      case 0xE6: case 0xE7: case 0xE8: case 0xF8: break;
      case 0xFB: env = [(w1 >>> 24) & 0xFF, (w1 >>> 16) & 0xFF, (w1 >>> 8) & 0xFF, w1 & 0xFF]; break;
      case 0xFA: prim = [(w1 >>> 24) & 0xFF, (w1 >>> 16) & 0xFF, (w1 >>> 8) & 0xFF, w1 & 0xFF]; break;
      case 0xFC: combine = [w0, w1]; break;
      case 0xFD: {
        const o = seg(w1, 'G_SETTIMG', 8);
        timg = { fmt: (w0 >>> 21) & 7, siz: (w0 >>> 19) & 3, addr: o, end: segEnd };
        break;
      }
      case 0xF5: {
        const t = tiles[(w1 >>> 24) & 7];
        Object.assign(t, { fmt: (w0 >>> 21) & 7, siz: (w0 >>> 19) & 3, line: (w0 >>> 9) & 0x1FF, tmem: w0 & 0x1FF, pal: (w1 >>> 20) & 0xF,
          cmt: (w1 >>> 18) & 3, maskt: (w1 >>> 14) & 0xF, cms: (w1 >>> 8) & 3, masks: (w1 >>> 4) & 0xF, shiftt: (w1 >>> 10) & 0xF, shifts: w1 & 0xF });
        break;
      }
      case 0xF2: {
        const t = tiles[(w1 >>> 24) & 7];
        Object.assign(t, { uls: (w0 >>> 12) & 0xFFF, ult: w0 & 0xFFF, lrs: (w1 >>> 12) & 0xFFF, lrt: w1 & 0xFFF });
        break;
      }
      case 0xF3: { // LOADBLOCK
        const t = tiles[(w1 >>> 24) & 7];
        const texels = ((w1 >>> 12) & 0xFFF) + 1;
        const bpt = [0.5, 1, 2, 4][timg.siz];
        const bytes = Math.ceil(texels * bpt);
        if (timg.addr < 0) break;
        if (timg.addr + bytes > timg.end) { errors.push('LOADBLOCK reads past the blob'); break; }
        if (t.tmem * 8 + bytes > (tlut ? 2048 : 4096)) errors.push(`LOADBLOCK of ${bytes} bytes overflows TMEM${tlut ? ' (palette half)' : ''}`);
        loadId++;
        for (let i = 0; i < bytes && t.tmem * 8 + i < 4096; i++) { tmem[t.tmem * 8 + i] = blob[timg.addr + i]; tmemFill[t.tmem * 8 + i] = loadId; }
        loadsOf.tex++;
        break;
      }
      case 0xF0: { // LOADTLUT
        const t = tiles[(w1 >>> 24) & 7];
        const count = ((w1 >>> 14) & 0x3FF) + 1;
        if (t.tmem < 256) errors.push('LOADTLUT below TMEM 0x800');
        if (timg.addr < 0) break;
        if (timg.addr + count * 2 > timg.end) { errors.push('LOADTLUT reads past the blob'); break; }
        loadId++;
        for (let i = 0; i < count * 2; i++) { tmem[t.tmem * 8 + i] = blob[timg.addr + i]; tmemFill[t.tmem * 8 + i] = loadId; }
        loadsOf.tlut++;
        break;
      }
      default:
        errors.push(`unknown opcode ${hex(op)} at ${hex(pc - 8)}`);
        ended = true;
    }
  }
  // the state left behind
  if (geom !== (DEFAULT_GEOM | CLIPPING)) errors.push(`geometry mode left as ${hex(geom)} (expected ${hex(DEFAULT_GEOM | CLIPPING)}${geom & CLIPPING ? '' : ': G_CLIPPING cleared'})`);
  if (tlut) errors.push('TLUT left on');
  if (cycle2) errors.push('2-cycle mode left on');
  if (texOn) errors.push('texture left on');
  if (combine[0] !== 0xFCFFFFFF || combine[1] !== 0xFFFE793C) errors.push('combiner not restored to G_CC_SHADE');
  return { tris, errors, warnings, stats: { loads: loadsOf, cmds: steps, verts: nVerts, vloads: nVloads, tris: nTris } };

  // validates the render tile against what was loaded and returns a sampler
  function checkAndSampler(v, tileIndex, shifted = false) {
    const t = tiles[tileIndex];
    const w = (t.lrs >> 2) - (t.uls >> 2) + 1, h = (t.lrt >> 2) - (t.ult >> 2) + 1;
    // coordinate shift (G_TX_SHIFT: 1-10 divide, 11-15 multiply) and the tile's start
    const sc = (sh) => (sh === 0 ? 1 : sh <= 10 ? 1 / (1 << sh) : 1 << (16 - sh));
    const kS = sc(t.shifts || 0), kT = sc(t.shiftt || 0), oS = t.uls >> 2, oT = t.ult >> 2;
    if (t.masks && (1 << t.masks) !== w) warnings.push(`tile width ${w} != mask ${1 << t.masks}`);
    if (t.maskt && (1 << t.maskt) !== h) warnings.push(`tile height ${h} != mask ${1 << t.maskt}`);
    const bpt = [0.5, 1, 2, 4][t.siz];
    const need = t.tmem * 8 + t.line * 8 * h;
    if (t.line * 8 < Math.ceil(w * bpt)) errors.push(`tile line ${t.line} too short for width ${w}`);
    if (t.fmt === 2 && !tlut) errors.push('CI texture drawn without a TLUT');
    if (t.fmt !== 2 && tlut) errors.push('non-CI texture drawn with TLUT on');
    if (need > (tlut ? 2048 : 4096)) errors.push('tile reaches past TMEM');
    for (let i = t.tmem * 8; i < Math.min(4096, need); i++) if (tmemFill[i] < 0) { errors.push('tile reads TMEM that was never loaded'); break; }
    // clamped coordinates should stay inside the texture
    for (const p of v) {
      if (!shifted && t.cms === 2 && (p.s < -0.6 || p.s > w - 0.4)) warnings.push(`s=${p.s.toFixed(2)} outside clamped width ${w}`);
      if (!shifted && t.cmt === 2 && (p.t < -0.6 || p.t > h - 0.4)) warnings.push(`t=${p.t.toFixed(2)} outside clamped height ${h}`);
      if (Math.abs(p.s) > 1023 || Math.abs(p.t) > 1023) errors.push('texture coordinate out of s10.5 range');
    }
    const snap = tmem.slice();
    const T = { ...t };
    const usePal = t.fmt === 2;
    const texel = (x, y) => {
      if (T.cms === 2) x = Math.max(0, Math.min(w - 1, x)); else if (T.cms & 1) { x = ((x % (2 * w)) + 2 * w) % (2 * w); if (x >= w) x = 2 * w - 1 - x; } else x = ((x % w) + w) % w;
      if (T.cmt === 2) y = Math.max(0, Math.min(h - 1, y)); else y = ((y % h) + h) % h;
      const row = T.tmem * 8 + y * T.line * 8;
      let c;
      if (T.siz === 1 && T.fmt === 4) { const k = snap[row + x]; return [k, k, k, 255]; }
      if (T.siz === 1) { const k = snap[row + x]; c = usePal ? (snap[2048 + k * 2] << 8) | snap[2048 + k * 2 + 1] : (k << 8) | k; }
      else if (T.siz === 2) c = (snap[row + x * 2] << 8) | snap[row + x * 2 + 1];
      else if (T.siz === 0) { const k = (snap[row + (x >> 1)] >> ((x & 1) ? 0 : 4)) & 15; const pa = 2048 + (T.pal * 16 + k) * 2; c = usePal ? (snap[pa] << 8) | snap[pa + 1] : (k << 12) | (k << 7) | (k << 2) | 1; }
      else c = 0;
      return [((c >> 11) & 31) * 8.226, ((c >> 6) & 31) * 8.226, ((c >> 1) & 31) * 8.226, (c & 1) * 255];
    };
    return {
      w, h,
      // bilinear like the RDP (texel centres on integer coordinates)
      sample(s, tt) {
        s = s * kS - oS; tt = tt * kT - oT;
        const x0 = Math.floor(s), y0 = Math.floor(tt), fx = s - x0, fy = tt - y0;
        const a = texel(x0, y0), b = texel(x0 + 1, y0), c = texel(x0, y0 + 1), d = texel(x0 + 1, y0 + 1);
        return a.map((_, k) => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
      },
    };
  }
}

const DETAIL_W0 = 0xFC000000 | (2 << 20) | (8 << 15) | (7 << 12) | (7 << 9) | (0 << 5) | 4;
function isDetail([w0]) { return (w0 >>> 0) === (DETAIL_W0 >>> 0); }

function combineKind([w0, w1]) {
  // cycle-1 alpha "d" input decides: SHADE alpha -> opaque tex*shade; TEXEL0 -> cut-out; PRIMITIVE -> prim alpha
  const a0 = (w0 >>> 20) & 0xF;
  const Ad0 = (w1 >>> 9) & 7;
  if (a0 === 1) return Ad0 === 1 ? 'texA' : Ad0 === 3 ? 'texPrim' : 'tex';
  return 'shadePrim';
}

const hex = (v) => '0x' + (v >>> 0).toString(16);

// Validates the whole blob. -> { errors: [], warnings: [], header, tris (per chunk, with layer) }
export function validateBlob(blob, { maxErrors = 50, collect = false } = {}) {
  const errors = [], warnings = [];
  const h = parseHeader(blob);
  if (h.magic !== 'E64L') errors.push('bad magic');
  if (h.imageSize !== blob.length) errors.push(`image size ${h.imageSize} != ${blob.length}${h.version < 2 ? ' (totalSize)' : ''}`);
  if (h.version >= 2) {
    if (h.pageCount && ((h.pageTable >>> 24) !== 0x0E || (h.pageTable & 0xFFFFFF) + 16 * h.pageCount > h.totalSize)) errors.push('page table address invalid');
    let maxPage = 0;
    h.pages.forEach((pg, i) => {
      if (pg.offset % 16 || pg.offset < h.totalSize || pg.offset + pg.size > blob.length || pg.size % 16) errors.push(`page ${i + 1}: bad offset/size ${pg.offset}/${pg.size}`);
      maxPage = Math.max(maxPage, pg.size);
    });
    if (maxPage !== h.maxPage && h.version < 4) errors.push(`maxPage ${h.maxPage} != ${maxPage}`);
    h.chunks.forEach((c, i) => {
      if (c.page > h.pageCount || c.altPage > h.pageCount) errors.push(`chunk ${i}: page ${c.page}/${c.altPage} out of range`);
      if (c.page && (c.dl >>> 24) !== 0x0D) errors.push(`chunk ${i}: a paged display list not in segment 0x0D`);
    });
  }
  for (const k of ['chunkTable', 'collision', 'objects']) {
    if (h.version >= 4 && k !== 'collision') { if (h[k] || h.chunkCount || h.objectCount || h.pageCount || h.waterBoxCount) errors.push(`world blob: ${k} / counts not 0`); continue; }
    if ((h[k] >>> 24) !== 0x0E) errors.push(`${k} not a segment 0x0E address`);
    if ((h[k] & 0xFFFFFF) % 8) errors.push(`${k} not 8-byte aligned`);
  }
  const col = parseCollision(blob, h.collision);
  errors.push(...col.errors);
  if (col.tris.length !== h.surfaceCount) errors.push(`surfaceCount ${h.surfaceCount} != ${col.tris.length}`);
  // the sky: a SKY2 descriptor (CI8 tiles + TLUT) or 80 segmented addresses of 32x32 RGBA16 tiles (2 KB each)
  if (h.skybox) {
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const o = h.skybox & 0xFFFFFF;
    const inBlob = (a, n) => (a >>> 24) === 0x0E && (a & 0xFFFFFF) % 8 === 0 && (a & 0xFFFFFF) + n <= h.totalSize;
    if ((h.skybox >>> 24) !== 0x0E || o % 4 || o + 16 > h.totalSize) errors.push('skybox list address invalid');
    else if (dv.getUint32(o) === 0x534B5932) {
      const cols = blob[o + 4], rows = blob[o + 5], tw = blob[o + 6], th = blob[o + 7];
      if (blob[o + 8] !== 1 || tw * th > 2048 || !cols || !rows) errors.push('sky2: bad format');
      if (!inBlob(dv.getUint32(o + 12), 512)) errors.push('sky2: TLUT address invalid');
      for (let i = 0; i < cols * rows; i++) if (!inBlob(dv.getUint32(o + 16 + i * 4), tw * th)) { errors.push(`sky2: tile ${i} address invalid`); break; }
    } else {
      if (o + 320 > h.totalSize) errors.push('skybox list address invalid');
      else for (let i = 0; i < 80; i++) {
        const a = dv.getUint32(o + i * 4);
        if (!inBlob(a, 2048)) { errors.push(`skybox tile ${i} address invalid`); break; }
      }
    }
  }
  const all = [];
  h.chunks.forEach((c, i) => {
    const r = runDisplayList(blob, c.dl, { layer: c.layer, collect: true, page: h.pageOf(c), residentSize: h.totalSize });
    const kind = CHUNK_KINDS[c.flags] || 'other';
    for (const e of r.errors) errors.push(`chunk ${i} (${kind}): ${e}`);
    for (const wv of r.warnings) warnings.push(`chunk ${i}: ${wv}`);
    // bounds must hold every vertex drawn
    for (const t of r.tris) for (const v of t.v) {
      if (v.x < c.minX || v.x > c.maxX || v.z < c.minZ || v.z > c.maxZ || v.y < c.minY || v.y > c.maxY) { errors.push(`chunk ${i}: vertex outside its bounds`); break; }
    }
    if (collect) for (const t of r.tris) all.push(t);
  });
  if (h.version >= 4) validateWorld(blob, h, errors, warnings, collect ? all : null);
  return { errors: [...new Set(errors)].slice(0, maxErrors), warnings: [...new Set(warnings)].slice(0, maxErrors), header: h, collision: col, tris: all };
}

// version 4 (docs/WORLD_STREAMING.md): E64World, every region's draw block (chunk -> page numbers, the pages'
// display lists as in version 2/3, vertices inside the chunk boxes, region-local s16) and collision block
function validateWorld(blob, h, errors, warnings, all) {
  const w = h.world;
  if (!w) { errors.push('world: no E64World'); return; }
  const wo = w.addr & 0xFFFFFF;
  if ((w.addr >>> 24) !== 0x0E || wo % 8 || wo + 0x60 > h.totalSize) errors.push('world: E64World address invalid');
  if (w.version !== 1) errors.push(`world: version ${w.version}`);
  if (!w.regionSize || w.regionSize % 1024) errors.push(`world: regionSize ${w.regionSize} not a multiple of 1024`);
  if (!(w.nx >= 1 && w.nx <= 64 && w.nz >= 1 && w.nz <= 64)) errors.push(`world: ${w.nx} x ${w.nz} regions`);
  if (w.drawRadius !== 2 || w.colRadius !== 1) errors.push(`world: radii ${w.drawRadius}/${w.colRadius}`);
  if (w.x0 !== -(w.nx * w.regionSize) / 2 || w.z0 !== -(w.nz * w.regionSize) / 2) errors.push('world: the grid is not centred');
  if ((w.regionTable >>> 24) !== 0x0E || (w.regionTable & 0xFFFFFF) % 8 || (w.regionTable & 0xFFFFFF) + 32 * w.nx * w.nz > h.totalSize) errors.push('world: region table address invalid');
  if (w.startI >= w.nx || w.startJ >= w.nz) errors.push('world: start region outside the grid');
  if (h.surfaceCount !== 2 || h.chunkCount || h.pageCount || h.objectCount || h.waterBoxCount) errors.push('world: the header holds more than the death plane');
  if (w.redCoins > 8) errors.push(`world: ${w.redCoins} red coins`);
  const R = w.regionSize, half = R / 2 + 4096;
  let maxPage = 0, objects = 0, redCoins = 0, cars = 0;
  const pageOwner = new Map();
  for (const r of w.regions) {
    const tag = `region ${r.i},${r.j}`;
    // draw block
    if (r.draw) {
      if (r.draw % 16 || r.drawSize % 16 || r.draw < h.totalSize || r.draw + r.drawSize > blob.length) errors.push(`${tag}: draw block ${r.draw}/${r.drawSize} invalid`);
      if (((24 * r.chunkCount + 16 * r.pageCount + 15) & ~15) !== r.drawSize) errors.push(`${tag}: draw block size ${r.drawSize} != its counts`);
      if (r.drawSize > w.maxDrawBytes) errors.push(`${tag}: draw block bigger than maxDrawBytes`);
    } else if (r.chunkCount || r.pageCount || r.drawSize) errors.push(`${tag}: chunks without a draw block`);
    if (r.chunkCount > w.maxChunks || r.pageCount > w.maxPages) errors.push(`${tag}: more chunks / pages than maxChunks / maxPages`);
    r.pages.forEach((pg, i) => {
      if (pg.offset % 16 || pg.offset < h.totalSize || pg.offset + pg.size > blob.length || pg.size % 16 || !pg.size) errors.push(`${tag} page ${i + 1}: bad offset/size ${pg.offset}/${pg.size}`);
      if (pageOwner.has(pg.offset)) errors.push(`${tag} page ${i + 1}: shared with ${pageOwner.get(pg.offset)}`);
      pageOwner.set(pg.offset, tag);
      if ([pg.minX, pg.minZ, pg.maxX, pg.maxZ].some((v) => Math.abs(v) > half)) errors.push(`${tag} page ${i + 1}: box reaches more than 4096 past the region`);
      maxPage = Math.max(maxPage, pg.size);
    });
    r.chunks.forEach((c, i) => {
      if (!c.page || c.page > r.pageCount || c.altPage > r.pageCount) errors.push(`${tag} chunk ${i}: page ${c.page}/${c.altPage} out of range`);
      if (c.page && (c.dl >>> 24) !== 0x0D) errors.push(`${tag} chunk ${i}: a paged display list not in segment 0x0D`);
      if ([c.minX, c.minZ, c.maxX, c.maxZ].some((v) => Math.abs(v) > half)) errors.push(`${tag} chunk ${i}: box reaches more than 4096 past the region`);
      const res = runDisplayList(blob, c.dl, { layer: c.layer, collect: true, page: r.pageOf(c), residentSize: h.totalSize });
      const kind = CHUNK_KINDS[c.flags] || 'other';
      for (const e of res.errors) errors.push(`${tag} chunk ${i} (${kind}): ${e}`);
      for (const wv of res.warnings) warnings.push(`${tag} chunk ${i}: ${wv}`);
      for (const t of res.tris) for (const v of t.v) {
        if (v.x < c.minX || v.x > c.maxX || v.z < c.minZ || v.z > c.maxZ || v.y < c.minY || v.y > c.maxY) { errors.push(`${tag} chunk ${i}: vertex outside its bounds`); break; }
      }
      if (all) for (const t of res.tris) all.push({ ...t, region: [r.i, r.j] });
    });
    // collision block
    if (r.col) {
      if (r.col % 16 || r.colSize % 16 || r.col < h.totalSize || r.col + r.colSize > blob.length) errors.push(`${tag}: collision block ${r.col}/${r.colSize} invalid`);
      if (r.colSize > w.maxColBytes) errors.push(`${tag}: collision block bigger than maxColBytes`);
      const col = parseWorldCollision(blob, r.col, r.colSize);
      for (const e of col.errors) errors.push(`${tag}: ${e}`);
      if (col.tris.length !== r.surfaceCount) errors.push(`${tag}: surfaceCount ${r.surfaceCount} != ${col.tris.length}`);
      if (col.water.length > 16) errors.push(`${tag}: ${col.water.length} water boxes (max 16)`);
      if (col.objects.length !== r.objectCount) errors.push(`${tag}: objectCount ${r.objectCount} != ${col.objects.length}`);
      if (col.verts.some((v) => Math.abs(v[0]) > half || Math.abs(v[2]) > half)) errors.push(`${tag}: a collision vertex more than 4096 past the region`);
      if (col.objects.some((o) => Math.abs(o.x) > R / 2 || Math.abs(o.z) > R / 2)) errors.push(`${tag}: an object outside its region`);
      r.cars = 0;
      for (const o of col.objects) { if (o.type === 3) redCoins++; if (o.type === 1) { cars++; r.cars++; } }
    } else if (r.surfaceCount || r.objectCount) errors.push(`${tag}: surfaces / objects without a collision block`);
    if (r.objBase !== objects) errors.push(`${tag}: objBase ${r.objBase} != ${objects}`);
    objects += r.objectCount;
  }
  if (w.regions.length !== w.nx * w.nz) errors.push('world: region table cut short');
  if (maxPage !== h.maxPage) errors.push(`maxPage ${h.maxPage} != ${maxPage}`);
  if (objects !== w.objectTotal) errors.push(`world: objectTotal ${w.objectTotal} != ${objects}`);
  if (redCoins !== w.redCoins) errors.push(`world: redCoins ${w.redCoins} != ${redCoins}`);
  // the window maxima (3x3, also at the grid's edges)
  const win = (f) => { let best = 0; for (let fj = 0; fj < w.nz; fj++) for (let fi = 0; fi < w.nx; fi++) { let n = 0; for (let j = Math.max(0, fj - 1); j <= Math.min(w.nz - 1, fj + 1); j++) for (let i = Math.max(0, fi - 1); i <= Math.min(w.nx - 1, fi + 1); i++) n += f(w.regions[j * w.nx + i]); best = Math.max(best, n); } return best; };
  if (w.regions.length === w.nx * w.nz) {
    if (win((r) => r.surfaceCount) !== w.maxWindowSurfaces) errors.push('world: maxWindowSurfaces wrong');
    if (win((r) => r.cellNodes) !== w.maxWindowNodes) errors.push('world: maxWindowNodes wrong');
    if (win((r) => r.objectCount) !== w.maxWindowObjects) errors.push('world: maxWindowObjects wrong');
    if (w.maxWindowObjects > 160) errors.push(`world: ${w.maxWindowObjects} objects in a collision window (max 160)`);
    if (win((r) => r.cars || 0) > 16) errors.push('world: more than 16 cars in a collision window');
  }
  void cars;
}

// where the level blob starts in a ROM: 9 MB (bases since 7 Dec 2026), 8 MB (early Dec 2026) or 16 MB (older ROMs)
export function blobOffset(rom) {
  for (const at of [0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000]) {
    if (rom.length >= at + 4 && rom[at] === 0x45 && rom[at + 1] === 0x36 && rom[at + 2] === 0x34 && rom[at + 3] === 0x4C) return at;
  }
  return 0x00800000;
}
