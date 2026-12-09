// Runs the level compiler (index.js generateRom) off the page's main thread, so the page keeps painting its
// progress during a build that takes minutes (a 760 m world: ~3.5 min of compile). The compiler is DOM-free and
// fetches its assets relative to its own module URL, so it runs here unchanged. Used by generate_stub.js.
//   in:  { scene, rom: Uint8Array, opts }      out: { progress } ... then { result } or { error }
import { generateRom } from './index.js';

self.onmessage = async (e) => {
  const { scene, rom, opts } = e.data;
  try {
    const res = await generateRom(scene, rom, opts, (p) => self.postMessage({ progress: p }));
    // (stats can hold helper functions, e.g. a height sampler: those do not clone, drop them)
    const result = { rom: res.rom, bps: res.bps, stats: cloneable(res.stats) };
    self.postMessage({ result }, [res.rom.buffer, ...(res.bps ? [res.bps.buffer] : [])]);
  } catch (err) {
    self.postMessage({ error: (err && err.message) || String(err), stack: err && err.stack });
  }
};

function cloneable(v, seen = new Set()) {
  if (typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return v;
  if (seen.has(v)) return undefined;
  seen.add(v);
  if (Array.isArray(v)) return v.map((x) => cloneable(x, seen));
  const o = {};
  for (const [k, x] of Object.entries(v)) { const c = cloneable(x, seen); if (c !== undefined) o[k] = c; }
  return o;
}
