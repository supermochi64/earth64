// The far layer of a seamless (v4) world: the same quadtree of coarse tiles a continuous world has (cworld.js
// buildFar, docs/CONTINUOUS_WORLD.md "Far layer"), made from the world's own scene -- photo ground, terrain, the
// buildings' mass -- so the view from high up (the plane) reaches the horizon instead of ending at the streamed
// window. Written by blob.js as a far-only E64CWorld header (table 0: no synthesized regions) at E64World.reserved[0].
//
//   const far = buildV4Far(model, { x0, z0, R, nx, nz, cacheKB, log })  ->  { bytes (offsets from its own start),
//                                                                          header(base), cacheBytes } | null
import { makeFrame } from '../geo/proj.js';
import { Segment } from './seg.js';
import { buildFar, makeSampler } from './cworld.js';

export const V4_FAR_CACHE_KB = 256;

export function buildV4Far(model, { x0, z0, R, nx, nz, haze = [200, 210, 225], hazeNear, hazeFar, cacheKB = V4_FAR_CACHE_KB, log = () => {} }) {
  const scene = model.scene, P = model.P;
  if (!scene || !scene.ground || !scene.ground.image || !scene.ground.heights || !P || !P.toY) return null;
  const base = (scene.meta && scene.meta.elevation && scene.meta.elevation.base) || 0;
  const frame = makeFrame(scene.bbox);
  const sc = { ...scene, meta: { ...(scene.meta || {}), elevation: { ...((scene.meta && scene.meta.elevation) || {}), base } } };
  const tile = { i: 0, j: 0, scene: sc, image: scene.ground.image, heights: scene.ground.heights };
  const s = makeSampler([tile], frame, scene.bbox);
  // (makeSampler works in units of 1 cm; this world's units are 1 / U metres)
  const k = 100 / P.U;
  const sampler = {
    alt: (x, z) => s.alt(x * k, z * k), photo: (x, z) => s.photo(x * k, z * k), valid: (x, z) => s.valid(x * k, z * k),
  };
  const Y = (a) => P.toY(a - base);
  const allB = [];
  for (const b of scene.buildings || []) {
    if (!b.outline || b.outline.length < 3 || !(b.height > 0)) continue;
    allB.push({
      ring: b.outline.map(([x, z]) => [x * P.U, z * P.U]),
      top: Math.min(31000, P.toY(b.base || 0) + b.height * P.vscale),
      wall: b.wallColor || [200, 195, 185], roof: b.roofColor || [120, 118, 115],
    });
  }
  const far = buildFar({
    regions: [], NX: nx, NZ: nz, X0: x0, Z0: z0, sampler, Y, waterLevel: new Float32Array(1), GX: 0, GZ: 0, allB,
    core: null, log, coreI: 0, coreJ: 0, opts: { farBoxes: 2 },
  });
  if (!far) return null;
  // layout: header (0x60), the tile table, the pages
  const out = new Segment(0, 1 << 20);
  out.zeros(0x60);
  const farAt = out.n;
  out.zeros(32 * far.tiles.length);
  for (const t of far.tiles) {
    if (!t.page) continue;
    out.align(16);
    t.rom = out.n;
    out.bytes(t.page.bytes);
  }
  const s16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));
  out.align(16);
  const bytes = out.done();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    bytes, maxPage: far.maxPage, cacheBytes: cacheKB * 1024 + 2 * 32 * far.tiles.length + 2048,
    // (offsets in the extension are relative to it: the caller places it at `at`, blob offsets)
    finish(at) {
      for (const [n, t] of far.tiles.entries()) {
        const o = farAt + 32 * n;
        dv.setUint32(o, t.page ? at + t.rom : 0); dv.setUint16(o + 4, t.page ? t.page.bytes.length / 16 : 0);
        bytes[o + 6] = t.level; bytes[o + 7] = 0;
        dv.setUint16(o + 8, t.i); dv.setUint16(o + 10, t.j); dv.setInt16(o + 12, s16(t.minY)); dv.setInt16(o + 14, s16(t.maxY));
        for (let c = 0; c < 4; c++) dv.setUint16(o + 16 + 2 * c, t.child[c] || 0);
        dv.setUint32(o + 24, t.finest && t.page ? 8 : 0);
      }
      const h = new Segment(0, 0x60);
      h.bytes(new TextEncoder().encode('E64C')).u16(1).u16(nx).u16(nz).s16(0).s16(0).u16(0);
      h.u32(x0).u32(z0).u32(0).u32(0).u32(0); // (table 0: far only -- no regions, no resident textures)
      h.u32(at + farAt).u16(far.tiles.length).u16(far.roots).u16(far.rootsX).u16(Math.ceil(far.maxPage / 16));
      h.u32(far.x0).u32(far.z0).u32(far.rootSize);
      h.u8(far.levels).u8(0).u16(cacheKB);
      h.u8(haze[0]).u8(haze[1]).u8(haze[2]).u8(255);
      h.u32(hazeNear).u32(hazeFar);
      h.zeros(0x60 - 0x4C);
      bytes.set(h.done(), 0);
      return bytes;
    },
  };
}
