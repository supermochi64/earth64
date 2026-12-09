#!/usr/bin/env node
// The shoes are one piece with a normal sole (docs/CHARACTERS.md): for every character and LOD, both feet, in the
// bind pose (statue space, the ground at y = 0):
//   - the sole (the colour lowest on the ground) sticks out of the upper's outline nowhere by more than 3 % (+ 1 unit):
//     a sole wider than the upper reads as a detached plate (Dec 2026: the old slab was 6 % wider)
//   - the sole touches the upper: every vertex of its top ring lies on the upper (within 1.5 units), no gap
//   - the sole stands on the ground (its lowest point within 2 units of y = 0)
//   node tests/chars/shoes_test.mjs [ids...]
import { PART, xform } from '../../tools/chars/modelkit/rig.mjs';

const IDS = process.argv.slice(2).length ? process.argv.slice(2) : ['dario', 'trump', 'elon'];
const SLOTS = { l_foot: 'mario_left_foot', r_foot: 'mario_right_foot' };

export function shoeCheck(ch, part) {
  const W = ch.W[PART[part]];
  const shapes = ch.slots[SLOTS[part]]?.shapes || [];
  // triangles in statue space with their colour
  const tris = [];
  for (const s of shapes) for (const t of s.t) tris.push({ p: t.map((i) => xform(W, s.v[i].p)), c: s.v[t[0]].c.map((x) => Math.round(x * 255)).join(',') });
  const groups = new Map();
  for (const t of tris) { if (!groups.has(t.c)) groups.set(t.c, []); groups.get(t.c).push(t); }
  const meanY = (g) => g.reduce((s, t) => s + t.p[0][1] + t.p[1][1] + t.p[2][1], 0) / (3 * g.length);
  const [soleKey] = [...groups.keys()].sort((a, b) => meanY(groups.get(a)) - meanY(groups.get(b)));
  const sole = groups.get(soleKey).flatMap((t) => t.p), upper = [...groups.entries()].filter(([k]) => k !== soleKey).flatMap(([, g]) => g.flatMap((t) => t.p));
  // the outline: per 10-degree sector around the sole's centre, the upper's widest point
  const cx = sole.reduce((s, p) => s + p[0], 0) / sole.length, cz = sole.reduce((s, p) => s + p[2], 0) / sole.length;
  const N = 36, ang = (p) => Math.atan2(p[2] - cz, p[0] - cx), rad = (p) => Math.hypot(p[0] - cx, p[2] - cz);
  const out = new Array(N).fill(0);
  for (const p of upper) { const a = ang(p); for (const d of [-1, 0, 1]) { const k = (Math.floor(((a / (2 * Math.PI)) + 1) * N) + d + N) % N; out[k] = Math.max(out[k], rad(p)); } }
  let worst = 0;
  for (const p of sole) { const k = (Math.floor(((ang(p) / (2 * Math.PI)) + 1) * N)) % N; if (out[k] > 0) worst = Math.max(worst, rad(p) - (1.03 * out[k] + 1)); }
  // the sole's top ring: its highest vertices; each must sit on an upper vertex
  const topY = Math.max(...sole.map((p) => p[1]));
  const ring = sole.filter((p) => p[1] > topY - 1);
  let gap = 0;
  for (const p of ring) { let b = Infinity; for (const q of upper) b = Math.min(b, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); gap = Math.max(gap, b); }
  const low = Math.min(...sole.map((p) => p[1]));
  return { proud: worst, gap, low };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let fail = 0;
  for (const id of IDS) {
    const mod = await import(`../../tools/chars/models/${id}.mjs`);
    for (let lod = 0; lod < (mod.meta.lods || 1); lod++) {
      const ch = mod.character({ lod });
      for (const part of ['l_foot', 'r_foot']) {
        const r = shoeCheck(ch, part);
        const ok = r.proud <= 0 && r.gap <= 1.5 && Math.abs(r.low) <= 2;
        if (!ok) fail++;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} lod ${lod} ${part}: sole past the upper's outline ${Math.max(0, r.proud).toFixed(1)}, sole-upper gap ${r.gap.toFixed(1)}, lowest ${r.low.toFixed(1)}`);
      }
    }
  }
  console.log(fail ? `${fail} shoes with a detached-looking sole: FAIL` : 'every sole is part of its shoe: ok');
  process.exit(fail ? 1 : 0);
}
