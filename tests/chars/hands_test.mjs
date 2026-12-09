#!/usr/bin/env node
// The thumb sits on Mario's side (docs/CHARACTERS.md). Every hand list of our characters is compared with vanilla
// Mario's same list in the hand bone's frame (x along the bone out of the wrist; for the left hand in the A-pose -y
// points forward and +z out of the back of the hand -- the right hands mirror z):
//   thumb = corr(x, y) + side * corr(y, z)   (side +1 left, -1 right; area-weighted over the surface)
// corr(x, y): an open mitt's thumb stands off near the wrist on one side, the fingers' block reaches out on the other;
// corr(y, z): a fist's thumb wraps over the palm side on its own side. Mario's lists all score > 0 (thumb at -y:
// forwards, palms towards the body); a thumb on the wrong side mirrors both terms (the old bug: s =
// cross(b, a) in body.mjs mitts() put every thumb at the back, 8 Dec 2026).
//   palm = side * (z of the hand's far half - z of the whole): printed only (Mario's own lists disagree on its sign)
//   node tests/chars/hands_test.mjs [ids...]      (needs $E64_DECOMP: Mario's lists are read, never written)
import { marioModel } from '../../tools/chars/mario_ref.mjs';
import { loadModel, localModel } from '../../tools/chars/convert.mjs';

const IDS = process.argv.slice(2).length ? process.argv.slice(2) : ['dario', 'trump', 'elon'];
const KEYS = ['mario_left_hand_closed', 'mario_left_hand_open', 'mario_right_hand_closed', 'mario_right_hand_open', 'mario_right_hand_peace', 'mario_right_hand_cap'];
// the cap hand: Mario's list is the hand holding his cap; ours draws the open hand there (the cap is the game's own
// object), so it is compared with Mario's open hand
const REF = { mario_right_hand_cap: 'mario_right_hand_open' };
const MIN = 0.05;   // (a score this close to 0 says nothing about the side)

export function handScores(tris, side) {
  const S = [];
  for (const [a, b, c] of tris) {
    const e1 = [0, 1, 2].map((i) => b[i] - a[i]), e2 = [0, 1, 2].map((i) => c[i] - a[i]);
    const w = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
    if (w > 0) S.push({ p: [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3), w });
  }
  const W = S.reduce((s, q) => s + q.w, 0);
  const m = [0, 1, 2].map((i) => S.reduce((s, q) => s + q.p[i] * q.w, 0) / W);
  const sd = [0, 1, 2].map((i) => Math.sqrt(S.reduce((s, q) => s + (q.p[i] - m[i]) ** 2 * q.w, 0) / W));
  const corr = (i, j) => S.reduce((s, q) => s + (q.p[i] - m[i]) * (q.p[j] - m[j]) * q.w, 0) / W / (sd[i] * sd[j]);
  const far = S.filter((q) => q.p[0] > m[0]), fw = far.reduce((s, q) => s + q.w, 0);
  const palm = (side * (far.reduce((s, q) => s + q.p[2] * q.w, 0) / fw - m[2])) / sd[2];
  return { thumb: corr(0, 1) + side * corr(1, 2), palm };
}

const trisOf = (me) => { const t = []; for (let i = 0; i < me.positions.length; i += 9) t.push([me.positions.slice(i, i + 3), me.positions.slice(i + 3, i + 6), me.positions.slice(i + 6, i + 9)]); return t; };
if (import.meta.url === `file://${process.argv[1]}`) {
  const M = marioModel();
  const side = (k) => (k.includes('_left_') ? 1 : -1);
  const ref = Object.fromEntries(KEYS.map((k) => [k, handScores(trisOf(M.meshOf(REF[k] || k)), side(k))]));
  let fail = 0;
  for (const k of KEYS) {
    const r = ref[k];
    if (!(r.thumb > MIN)) { console.log(`FAIL Mario's ${k} scores thumb ${r.thumb.toFixed(2)}: the test's frame is off`); fail++; }
  }
  for (const id of IDS) {
    const L = localModel(await loadModel(id));
    for (const k of KEYS) {
      const s = handScores(L[k].flatMap((m) => m.tris.map((t) => t.p)), side(k)), r = ref[k];
      const ok = s.thumb > MIN;
      if (!ok) fail++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} ${k}: thumb ${s.thumb.toFixed(2)} (Mario ${r.thumb.toFixed(2)}), palm ${s.palm.toFixed(2)} (Mario ${r.palm.toFixed(2)})`);
    }
  }
  console.log(fail ? `${fail} hand lists with the thumb on the wrong side: FAIL` : 'every thumb on Mario\'s side: ok');
  process.exit(fail ? 1 : 0);
}
