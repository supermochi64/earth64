// Moloch's pit, the demon lair's dressing, and the fights' blood (docs/knowledge/engineering/temple.md). N64 fantasy
// horror within the egg's limits: bare skeletons (adult size, fantasy dress: a demon's horns, a fallen knight's rusty
// helm, tattered rags -- no flesh, no faces), organic hell-flesh growths (not bodies), bone, dark red pools. And the
// combat aftermath: blood chunks, floor and wall splats, a pool under a downed foe, Moloch's molten spray.
// Metres; the objects face +z. Every model here is an object (culled by SM64 when off screen, unlike room geometry).
import { Room, emitC, U } from './kit.mjs';
import { makeCanvas, renderTris } from '../../../tests/n64/preview.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, lathe, beam, grid } from '../../../tools/landmarks/lib/shapes.mjs';

const BONE = hex('#d9cba4'), BONE_D = hex('#8a7552'), IRON = hex('#4a3e38'), RUST = hex('#7a4026');
const RAG = hex('#5a2a20'), HORN = hex('#2e2420');
const FLESH = hex('#8a1c2a'), FLESH_D = hex('#3e0a1a'), FLESH_HI = hex('#e07a86'), PURPLE = hex('#5a1840');
export const FLESH_S = 1.7, FLESH_BACK = 1.4;     // the mounds' drawn scale (BPARAM2 / 10), origin to pillar axis
const BLOOD = hex('#6a0810'), BLOOD_D = hex('#3a0408'), BLOOD_HI = hex('#a01820');

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const lerp = (a, b, t) => add(a, mul(sub(b, a), t));
const nrm = (a) => { const l = Math.hypot(...a) || 1; return mul(a, 1 / l); };
const rotX = (p, deg, o = [0, 0, 0]) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), q = sub(p, o); return add(o, [q[0], q[1] * c - q[2] * s, q[1] * s + q[2] * c]); };
const rotZ = (p, deg, o = [0, 0, 0]) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), q = sub(p, o); return add(o, [q[0] * c - q[1] * s, q[0] * s + q[1] * c, q[2]]); };

// far versions (LO: drawn past FAR_AT, e64t's GEO_RENDER_RANGE pair): bones as two crossed strips instead of 4-sided
// beams, fewer segments, no small bits -- the dressing sits 15-45 m from the fight's eye (docs: the lair's cost)
let LO = false;
export const FAR_AT = 1000;     // units from the eye (1400 until 2026-12-09: the fight in the pit is RSP-bound since the music; nearer near models cost it ~1-2 fps)
const sg = (n) => (LO ? Math.max(4, n - 2) : n);
const xbeam = (R, mat, p0, p1, w0, w1, c) => {
  const d = nrm(sub(p1, p0)), a = nrm(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [-d[2], 0, d[0]]);
  const b = nrm([d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]]);
  for (const s of [a, b]) R.quad(mat, sub(p0, mul(s, w0)), add(p0, mul(s, w0)), add(p1, mul(s, w1)), sub(p1, mul(s, w1)), { c });
};
// (far: one flat strip facing the model's front, +z -- every lair model faces the pit's middle, where the fight's eye
// is: half the crossed strips' triangles; the far models' triangles cost the fight ~1 fps in ares)
const fbeam = (R, mat, p0, p1, w0, w1, c) => {
  const d = nrm(sub(p1, p0)), s = Math.abs(d[2]) > 0.9 ? [1, 0, 0] : nrm([d[1], -d[0], 0]);
  R.quad(mat, sub(p0, mul(s, w0)), add(p0, mul(s, w0)), add(p1, mul(s, w1)), sub(p1, mul(s, w1)), { c });
};
const bm = (R, mat, p0, p1, w0, w1 = w0, o = {}) => (LO ? fbeam(R, mat, p0, p1, w0 * 1.25, w1 * 1.25, o.c) : beam(R, mat, p0, p1, w0, w1, o));

// the lair's lighting for objects: the fires' red-orange from above and the front, a dark red fill from below
const lairRoom = (name) => {
  const R = new Room(name, { ambTop: [0.55, 0.3, 0.24], ambBottom: [0.22, 0.08, 0.06], aoDist: 0.4, aoMin: 0.6 });
  R.light([0.8, 3.5, 3.5], [0.85, 0.45, 0.2], 9);
  R.light([-2.5, 1.0, 2.0], [0.35, 0.12, 0.06], 6);
  if (LO) { const mat = R.mat.bind(R); R.mat = (n, d = {}) => mat(n, { ...d, cull: false }); }  // (crossed strips)
  return R;
};

function chainTex(R) {
  R.tex('chain', () => {
    const c = new Canvas(8, 32, hex('#8a7a6a'));
    const keep = new Uint8Array(8 * 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 8; x++) {
      const k = Math.floor(y / 8), yy = (y % 8) - 3.5, xx = x - 3.5;
      if (k % 2 ? Math.abs(xx) < 1 : Math.abs(Math.hypot(xx / 3.2, yy / 3.8) - 0.75) < 0.25) keep[y * 8 + x] = 1;
    }
    c.map((x, y, p) => scale(p, 0.75 + 0.45 * ((x + y) % 3 === 0 ? 1 : 0)));
    c.cut((x, y) => !keep[Math.floor(y) * 8 + Math.floor(x)]);
    c.fmt = 'ci4'; return c;
  });
  return R.mat('chain', { tex: 'chain', texM: [0.22, 0.9], layer: 'alpha', cull: false, cms: 2 });
}
// a chain from p to q: two crossed textured strips (far: plain dark iron strips -- no texture, no alpha layer: one
// opaque list per far model, the fight draws 16 of them)
function chainLine(R, mat, p, q, w = 0.11) {
  if (LO) { fbeam(R, R.mat('chainFar', { color: hex('#3a302a'), cull: false }), p, q, w * 0.5, w * 0.5); return; }
  const d = sub(q, p), L = Math.hypot(...d), dn = nrm(d);
  const s1 = nrm(Math.abs(dn[1]) > 0.9 ? [1, 0, 0] : [-dn[2], 0, dn[0]]), s2 = nrm([dn[1] * s1[2] - dn[2] * s1[1], dn[2] * s1[0] - dn[0] * s1[2], dn[0] * s1[1] - dn[1] * s1[0]]);
  for (const s of [s1, s2]) {
    const o = mul(s, w);
    R.quad(mat, sub(p, o), add(p, o), add(q, o), sub(q, o), { uv: [[0, 0], [0.22, 0], [0.22, L], [0, L]] });
  }
}

function ragTex(R) {
  R.tex('rag', () => {
    // a torn strip of old cloth: dark red-brown, frayed into tatters at the bottom (cut out)
    const c = new Canvas(16, 32, RAG), N = noise2(61);
    c.map((x, y, p) => scale(p, 0.7 + 0.45 * N(x / 2, y / 5)));
    c.cut((x, y) => y > 14 + 14 * N(x / 1.6, 3.1) || (y > 22 && N(x / 1.1, y / 7) > 0.55));
    c.fmt = 'ci4'; return c;
  });
  return R.mat('rag', { tex: 'rag', texM: [0.4, 0.8], layer: 'alpha', cull: false, cms: 2, cmt: 2 });
}

/* A skeleton from its joints (metres, the body's frame: y up, facing +z). j: { neck, pelvis, sL, sR, eL, eR, wL, wR,
   hL, hR, kL, kR, aL, aR } and head: { tilt (deg forward), roll (deg) }; dress: 'horns' | 'helm' | null; rag: true */
function skeleton(R, m, j, { head = {}, dress = null, rag = false } = {}) {
  const { bone, boneD, black } = m;
  const T = 0.03;     // a long bone's half thickness
  // the spine: pelvis to neck, slightly curved back
  const mid = add(lerp(j.pelvis, j.neck, 0.5), [0, 0, -0.04]);
  bm(R, boneD, j.pelvis, mid, 0.028, 0.026);
  bm(R, boneD, mid, j.neck, 0.026, 0.022);
  // the ribcage: three ribs a side as flat bands curving forward from the spine, a sternum
  const up = nrm(sub(j.neck, j.pelvis));
  for (let k = 0; k < (LO ? 2 : 3); k++) {
    const t = 0.55 + k * 0.13, c0 = lerp(j.pelvis, j.neck, t), w = 0.14 - k * 0.015 + 0.02 * (k === 1);
    for (const s of [-1, 1]) {
      const pts = [];
      const nq = LO ? 1 : 3;
      for (let q = 0; q <= nq; q++) {
        const a = (q / nq) * Math.PI * 0.85;
        pts.push(add(c0, [s * Math.sin(a) * w, -0.03 * q / nq, -0.04 + (1 - Math.cos(a)) * 0.1]));
      }
      for (let q = 0; q < nq; q++) {
        const h = mul(up, 0.016);
        R.quad(m.rib, sub(pts[q], h), sub(pts[q + 1], h), add(pts[q + 1], h), add(pts[q], h));
      }
    }
  }
  bm(R, bone, add(lerp(j.pelvis, j.neck, 0.55), [0, 0, 0.17]), add(lerp(j.pelvis, j.neck, 0.86), [0, 0, 0.15]), 0.018, 0.014);
  // the collarbones, the pelvis (a squat bowl)
  for (const s of [j.sL, j.sR]) bm(R, bone, add(j.neck, [0, -0.03, 0.02]), s, 0.016, 0.014);
  R.with(() => {
    R.translate(...j.pelvis);
    if (LO) bm(R, bone, [0, -0.08, 0], [0, 0.06, 0], 0.15, 0.13);
    else lathe(R, bone, [[0.07, -0.08], [0.16, 0.0], [0.13, 0.07]], { segs: 6 });
  });
  // arms and legs (long bones), knuckle-ends dark
  const limb = (a, b, t0 = T, t1 = T * 0.85) => bm(R, bone, a, b, t0, t1);
  limb(j.sL, j.eL); limb(j.eL, j.wL, T * 0.85, T * 0.7);
  limb(j.sR, j.eR); limb(j.eR, j.wR, T * 0.85, T * 0.7);
  limb(j.hL, j.kL, T * 1.2, T); limb(j.kL, j.aL, T, T * 0.8);
  limb(j.hR, j.kR, T * 1.2, T); limb(j.kR, j.aR, T, T * 0.8);
  for (const a of [j.aL, j.aR]) bm(R, boneD, a, add(a, j.toes || [0, -0.04, 0.13]), 0.03, 0.02, { ends: true });
  for (const [w, e] of [[j.wL, j.eL], [j.wR, j.eR]]) bm(R, boneD, w, add(w, mul(nrm(sub(w, e)), 0.1)), 0.028, 0.018, { ends: true });
  // the skull: a lathe cranium, a jaw, dark sockets; drooped / rolled about the neck
  R.with(() => {
    R.translate(...add(j.neck, [0, 0.05, 0]));
    R.rotateX(head.tilt || 0);
    R.rotateZ(head.roll || 0);
    lathe(R, bone, LO ? [[0.0, 0.0], [0.1, 0.1], [0.0, 0.235]] : [[0.0, 0.0], [0.08, 0.04], [0.1, 0.13], [0.06, 0.215], [0.0, 0.235]], { segs: sg(6) });
    if (!LO) box(R, bone, -0.06, -0.06, 0.02, 0.06, 0.03, 0.11, { skip: { n: true } });
    R.quad(black, [-0.075, 0.08, 0.098], [-0.015, 0.08, 0.1], [-0.015, 0.13, 0.093], [-0.075, 0.13, 0.088]);
    R.quad(black, [0.015, 0.08, 0.1], [0.075, 0.08, 0.098], [0.075, 0.13, 0.088], [0.015, 0.13, 0.093]);
    if (!LO) R.quad(black, [-0.015, 0.045, 0.106], [0.015, 0.045, 0.106], [0.0, 0.075, 0.104], [0.0, 0.075, 0.104]);
    if (dress === 'horns') {
      // a demon's: curled black horns from the temples
      for (const s of [-1, 1]) {
        const pts = [[s * 0.07, 0.17, 0.0], [s * 0.15, 0.25, -0.02], [s * 0.2, 0.33, -0.08], [s * 0.18, 0.4, -0.16]];
        for (let k = 0; k < 3; k++) bm(R, m.horn, pts[k], pts[k + 1], 0.035 * (1 - k / 3.5), 0.035 * (1 - (k + 1) / 3.5), { ends: k === 2 });
      }
    } else if (dress === 'helm') {
      // a fallen knight's: a rusty pot helm with a nasal bar
      lathe(R, m.rust, [[0.115, 0.1], [0.12, 0.17], [0.09, 0.235], [0.0, 0.26]], { segs: sg(7) });
      box(R, m.rust, -0.015, 0.06, 0.1, 0.015, 0.16, 0.13, {});
    }
  });
  if (rag && LO) {
    // (far: the rag as a plain dark strip in front, untextured)
    R.quad(R.mat('ragFar', { color: mix(RAG, [0, 0, 0], 0.25), cull: false }), [-0.15, j.pelvis[1] - 0.45, 0.15], [0.15, j.pelvis[1] - 0.45, 0.15], [0.17, j.pelvis[1] + 0.05, 0.12], [-0.17, j.pelvis[1] + 0.05, 0.12]);
  } else if (rag) {
    // a tattered rag hanging from the pelvis, front and back
    for (const s of [1, -1]) {
      const z = s * 0.12, y0 = j.pelvis[1] + 0.05, y1 = j.pelvis[1] - 0.55;
      R.quad(m.rag, [-0.17, y1, z + s * 0.03], [0.17, y1, z + s * 0.03], [0.17, y0, z], [-0.17, y0, z], { uv: [[0, 0.8], [0.4, 0.8], [0.4, 0], [0, 0]] });
    }
  }
}

function skelMats(R) {
  return {
    bone: R.mat('bone', { color: BONE, lum: 1.1 }),
    boneD: R.mat('boneD', { color: BONE_D }),
    rib: R.mat('rib', { color: BONE, lum: 1.1, cull: false }),
    black: R.mat('sock', { color: [10, 4, 4], emit: 1.0, ao: false }),
    horn: R.mat('horn', { color: HORN }),
    rust: R.mat('rust', { color: RUST }),
    iron: R.mat('iron', { color: IRON, lum: 1.1 }),
    rag: LO ? null : ragTex(R),
    chain: LO ? null : chainTex(R),
  };
}

// the hanging body: arms up to the shackles at the origin (the wrists ~0.5 m apart), everything below; limp, the legs
// a little bent, the skull drooped
function hangingJoints({ spread = 0.5, sag = 0, legBend = 12 } = {}) {
  const wy = 0, sy = -0.62, py = sy - 0.5;
  const j = {
    wL: [spread / 2, wy, 0], wR: [-spread / 2, wy, 0],
    eL: [spread / 2 - 0.02, wy - 0.3, 0.04], eR: [-spread / 2 + 0.02, wy - 0.3, 0.04],
    sL: [0.18, sy, 0.02], sR: [-0.18, sy, 0.02],
    neck: [0, sy + 0.04, 0.0], pelvis: [sag, py, 0.03],
    hL: [sag + 0.1, py - 0.03, 0.03], hR: [sag - 0.1, py - 0.03, 0.03],
  };
  j.kL = add(j.hL, rotX([0.01, -0.44, 0], -legBend)); j.kR = add(j.hR, rotX([-0.01, -0.44, 0], -legBend * 0.6));
  j.aL = add(j.kL, rotX([0, -0.42, 0], legBend * 0.7)); j.aR = add(j.kR, rotX([0, -0.42, 0], legBend * 0.4));
  j.toes = [0, -0.11, 0.06];
  return j;
}

/* MODEL_T_SKELWALL: a skeleton shackled to the cavern wall by both wrists. The object's origin is between the
   shackles; its back to the wall (-z); the short chains and the wall rings reach back 1.2 m into the rock (whatever
   the rock's lumps, they meet it). BPARAM1 picks the dress (e64t_rooms.c) -- three models: plain + rag, horned,
   helmed + rag */
export function buildSkelWall(dress, lo = false) {
  return () => {
    LO = lo;
    const R = lairRoom('skelwall' + (dress ? '_' + dress : ''));
    const m = skelMats(R);
    const j = hangingJoints({ spread: dress === 'helm' ? 0.62 : 0.5, sag: dress === 'horns' ? 0.04 : -0.03, legBend: dress === 'helm' ? 20 : 10 });
    skeleton(R, m, j, { head: { tilt: dress === 'horns' ? 28 : 38, roll: dress === 'helm' ? -14 : 9 }, dress, rag: dress !== 'horns' });
    // the shackles: iron bands round the wrists, chains back to rings in the rock
    for (const w of [j.wL, j.wR]) {
      if (!LO) R.with(() => { R.translate(...w); box(R, m.iron, -0.05, -0.04, -0.05, 0.05, 0.04, 0.05, {}); });
      chainLine(R, m.chain, w, add(w, [Math.sign(w[0]) * 0.12, 0.15, -1.3]), 0.07);
    }
    LO = false;
    return R;
  };
}

/* MODEL_T_GIBBET: a hanging cage on a long chain, a skeleton crouched inside, its arm through the bars. Origin at the
   chain's top (the pivot it sways about: bhvE64tSway) */
export function buildGibbet(lo = false) {
  return () => { LO = lo; const R = buildGibbet0(); LO = false; return R; };
}
function buildGibbet0() {
  const R = lairRoom('gibbet');
  const m = skelMats(R);
  const L = 1.6, H = 1.7, r = 0.48;     // (drawn x1.5: bhvE64tSway's BPARAM2)
  chainLine(R, m.chain, [0, 0, 0], [0, -L, 0], 0.09);
  R.with(() => {
    R.translate(0, -L, 0);
    // the cap (a cone), the rings, the bars
    lathe(R, m.iron, [[r + 0.04, -0.12], [r * 0.6, -0.02], [0.06, 0.06]], { segs: sg(8) });
    for (const y of [-0.12, -H + 0.1]) R.with(() => { R.translate(0, y, 0); lathe(R, m.iron, [[r + 0.03, -0.04], [r + 0.03, 0.04]], { segs: sg(8) }); if (!LO) lathe(R, m.iron, [[r - 0.01, 0.04], [r - 0.01, -0.04]], { segs: 8, inward: true }); });
    for (let k = 0; k < (LO ? 6 : 8); k++) { const a = ((k + 0.5) / (LO ? 6 : 8)) * Math.PI * 2; bm(R, m.iron, [Math.cos(a) * r, -0.1, Math.sin(a) * r], [Math.cos(a) * r, -H + 0.08, Math.sin(a) * r], 0.018); }
    lathe(R, m.iron, [[0.0, -H], [r + 0.02, -H + 0.06]], { segs: sg(8) });
    // the skeleton, sitting crouched, its head on its knees; one arm out through the bars
    const py = -H + 0.25;
    const j = {
      pelvis: [0, py, -0.08], neck: [0, py + 0.5, 0.08], sL: [0.17, py + 0.46, 0.06], sR: [-0.17, py + 0.46, 0.06],
      eL: [0.25, py + 0.22, 0.3], eR: [-0.3, py + 0.3, 0.32], wL: [0.1, py + 0.38, 0.38], wR: [-0.42, py + 0.1, 0.62],
      hL: [0.1, py - 0.02, -0.06], hR: [-0.1, py - 0.02, -0.06], kL: [0.14, py + 0.36, 0.3], kR: [-0.14, py + 0.34, 0.3],
      aL: [0.12, py - 0.1, 0.36], aR: [-0.12, py - 0.1, 0.34], toes: [0, -0.04, 0.12],
    };
    skeleton(R, m, j, { head: { tilt: 55, roll: 12 }, rag: true });
  });
  return R;
}

/* MODEL_T_HANGER: a skeleton hung by its chained wrists from a ceiling chain, swaying. Origin at the chain's top */
export function buildHanger(lo = false) {
  return () => { LO = lo; const R = buildHanger0(); LO = false; return R; };
}
function buildHanger0() {
  const R = lairRoom('hanger');
  const m = skelMats(R);
  const L = 1.2;     // (drawn x1.5)
  chainLine(R, m.chain, [0, 0, 0], [0, -L, 0], 0.09);
  R.with(() => {
    R.translate(0, -L, 0);
    box(R, m.iron, -0.16, -0.05, -0.05, 0.16, 0.05, 0.05, {});          // the bar the manacles hang from
    const j = hangingJoints({ spread: 0.22, sag: 0.02, legBend: 6 });
    for (const k of ['wL', 'wR', 'eL', 'eR', 'sL', 'sR', 'neck', 'pelvis', 'hL', 'hR', 'kL', 'kR', 'aL', 'aR']) j[k] = add(j[k], [0, -0.12, 0]);
    skeleton(R, m, j, { head: { tilt: 42, roll: -10 }, dress: 'horns', rag: false });
    for (const w of [j.wL, j.wR]) { R.with(() => { R.translate(...w); box(R, m.iron, -0.045, -0.035, -0.045, 0.045, 0.035, 0.045, {}); }); chainLine(R, m.chain, w, [w[0] * 0.5, 0, 0], 0.05); }
  });
  return R;
}

/* MODEL_T_FLESH: a mound of demonic flesh grown over a pillar's foot -- a lumpy, veined, wet red-purple mass with
   ribs and bone spikes breaking out of it, glowing veins over it. Its colour throbs (dyn 'pulse': SHADE x PRIM, the
   veins' 'veins'), the object swells with it (bhvE64tFlesh). Origin on the floor at its front-middle; it grows back
   (-z) into the pillar, ~2.6 m wide, 1.5 m high; its bottom sunk 0.5 m (the rim slopes) */
export function buildFlesh(lo = false) {
  return () => { LO = lo; const R = buildFlesh0(); LO = false; return R; };
}
function buildFlesh0() {
  const R = lairRoom('flesh');
  const N = noise2(77), r = rng(11);
  const flesh = R.mat('flesh', { color: [255, 255, 255], dyn: 'pulse', dynInit: [255, 235, 235, 255], lum: 1.15 });
  const veins = R.mat('veins', { color: [255, 70, 60], emit: 1.0, dyn: 'veins', dynInit: [230, 40, 30, 255], ao: false, cull: false });
  const bone = R.mat('fbone', { color: BONE, lum: 1.05 });
  const boneD = R.mat('fboneD', { color: BONE_D });
  const H = nrm([0.3, 0.8, 0.55]);
  // a lump: an ellipsoid (centre c, radii rad), its surface pushed out by noise; albedo: dark in the folds, purple
  // patches, pale pink wet highlights where it faces the fires
  const lump = (c, rad, nu, nv, seed) => grid(R, flesh, (u, v) => {
    const th = u * Math.PI * 2, ph = -0.45 * Math.PI + v * 0.95 * Math.PI;
    const d = [Math.cos(ph) * Math.cos(th), Math.sin(ph), Math.cos(ph) * Math.sin(th)];
    const k = 1 + 0.16 * (N(seed + Math.cos(th) * 1.7 + 3, Math.sin(th) * 1.7 + ph * 1.3) - 0.5) * 2;
    const p = add(c, [d[0] * rad[0] * k, d[1] * rad[1] * k, d[2] * rad[2] * k]);
    const n = nrm([d[0] / rad[0], d[1] / rad[1], d[2] / rad[2]]);
    const fold = N(seed + th * 2.3, ph * 2.1), spec = Math.max(0, n[0] * H[0] + n[1] * H[1] + n[2] * H[2]) ** 6;
    let col = mix(FLESH, FLESH_D, Math.max(0, (0.5 - fold) * 1.6));
    col = mix(col, PURPLE, Math.max(0, (N(seed * 2 + th, ph * 3) - 0.62) * 2.2));
    col = mix(col, FLESH_HI, Math.min(0.85, spec * 1.4));
    return { p, n, c: col, uv: [0, 0] };
  }, nu, nv, { outward: (p) => sub(p, c) });
  lump([0, 0.15, -0.6], [1.3, 1.25, 0.95], LO ? 5 : 8, LO ? 2 : 5, 1);
  lump([-0.95, -0.05, -0.15], [0.8, 0.75, 0.7], LO ? 4 : 6, 2 + (LO ? 0 : 1), 7);
  lump([0.9, 0.0, 0.0], [0.65, 0.6, 0.6], LO ? 4 : 6, 2 + (LO ? 0 : 1), 13);
  // ribs arching out of the main mass, bone spikes stabbing up
  // (a ribcage breaking out of the front: four ribs arching from low in front up over the top, side by side)
  for (const [x, h] of LO ? [[-0.36, 0.85], [0, 0.95], [0.36, 0.85]] : [[-0.42, 0.8], [-0.14, 0.95], [0.14, 0.95], [0.42, 0.8]]) {
    const pts = [];
    const nk = LO ? 2 : 4;
    for (let k = 0; k <= nk; k++) { const a = (k / nk) * Math.PI * 0.85; pts.push([x * (1 - 0.25 * Math.sin(a)), 0.15 + Math.sin(a) * h + 0.55, 0.35 - (1 - Math.cos(a)) * 0.55]); }
    for (let k = 0; k < nk; k++) bm(R, bone, pts[k], pts[k + 1], 0.05, 0.04, { ends: k === 0 });
  }
  for (const [x, z, h, lean] of [[0.55, -0.2, 1.5, 0.3], [-0.6, -0.5, 1.9, -0.25], [0.15, -0.9, 1.6, 0.05], [1.15, 0.05, 0.9, 0.4]]) {
    bm(R, boneD, [x, 0.6, z], [x + lean * 0.6, 0.6 + h * 0.55, z + 0.15], 0.09, 0.05);
    bm(R, bone, [x + lean * 0.6, 0.6 + h * 0.55, z + 0.15], [x + lean * 0.9, 0.6 + h, z + 0.25], 0.05, 0.006, { ends: true });
  }
  // the veins: glowing strands crawling over the main lump (flat strips a little off its skin)
  for (let k = 0; k < (LO ? 0 : 3); k++) {
    let th = r() * Math.PI * 0.9 + 0.1 * Math.PI, ph = -0.3 * Math.PI;
    const path = [];
    for (let q = 0; q < 6; q++) {
      const d = [Math.cos(ph) * Math.cos(th), Math.sin(ph), Math.cos(ph) * Math.sin(th)];
      path.push(add([0, 0.15, -0.6], [d[0] * 1.34, d[1] * 1.29, d[2] * 0.99]));
      th += (r() - 0.5) * 0.5; ph += 0.22;
    }
    for (let q = 0; q < 5; q++) {
      const a = path[q], b = path[q + 1], w = mul(nrm([-(b[2] - a[2]), 0, b[0] - a[0]]), 0.025 * (1 - q / 6));
      R.quad(veins, sub(a, w), add(a, w), add(b, w), sub(b, w));
    }
  }
  // tendrils creeping up the pillar behind (its axis 1.8 m back, a hexagon of circumradius 1.0 m narrowing to 0.85 at
  // 9.5 m): fleshy ropes winding round its front half, thinning as they climb
  // (in world metres: the mound is drawn x FLESH_S from 0.3 m up, its origin FLESH_BACK in front of the pillar's axis)
  for (const [t0, turn, top] of [[-70, 120, 6.2], [55, -110, 4.8]]) {
    const pts = [];
    const nq = LO ? 2 : 4;
    for (let q = 0; q <= nq; q++) {
      const t = q / nq, y = 1.4 + (top - 1.4) * t, rr = 1.07 - (0.15 * (y - 1)) / 8.5 + 0.04 * Math.sin(q * 2.1);
      const th = ((t0 + turn * t) * Math.PI) / 180;
      pts.push(mul([Math.sin(th) * rr, y - 0.3, -FLESH_BACK + Math.cos(th) * rr], 1 / FLESH_S));
    }
    for (let q = 0; q < nq; q++) bm(R, flesh, pts[q], pts[q + 1], (0.13 / FLESH_S) * (1 - q / (nq + 1)), (0.13 / FLESH_S) * (1 - (q + 1) / (nq + 1)), { ends: q === nq - 1, c: mix(mix(FLESH, PURPLE, 0.35), FLESH_HI, q % 2 ? 0.0 : 0.15) });
  }
  // dark blood running from its front lip down to the floor (it drips into the pool: bhvE64tFlesh)
  for (const [x, z0] of LO ? [] : [[-0.35, 0.3], [0.3, 0.32], [0.95, 0.55]]) {
    const w = 0.05;
    R.quad(R.mat('ooze', { color: BLOOD_D, emit: 0.8, ao: false }), [x - w, -0.25, z0 + 0.06], [x + w, -0.25, z0 + 0.06], [x + w * 0.6, 0.55, z0 - 0.1], [x - w * 0.6, 0.55, z0 - 0.1]);
  }
  return R;
}

/* the blood (e64t_gore.c) -------------------------------------------------------------------------------------- */
// MODEL_T_GIB: a chunk of blood in flight (a tumbling lumpy octahedron, 8 cm)
export function buildGib(molten = false) {
  return () => {
    const R = new Room(molten ? 'ember' : 'gib', { neutral: true, ambTop: [0.85, 0.7, 0.7], ambBottom: [0.45, 0.3, 0.3] });
    const m = molten ? R.mat('em', { color: hex('#ff5a18'), emit: 1.0, ao: false }) : R.mat('gb', { color: BLOOD, lum: 1.2 });
    const m2 = molten ? R.mat('em2', { color: hex('#7a0c06'), emit: 1.0, ao: false }) : R.mat('gb2', { color: BLOOD_HI, lum: 1.3 });
    const P = [[0.05, 0, 0], [-0.045, 0, 0.01], [0, 0.04, 0], [0.005, -0.05, 0], [0, 0.01, 0.05], [0.01, 0, -0.04]];
    const F = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]];
    F.forEach((f, i) => R.tri(i < 4 ? m2 : m, { p: P[f[0]] }, { p: P[f[1]] }, { p: P[f[2]] }));
    return R;
  };
}

// an irregular splash shape: a central blob and droplets round it, in the xz plane (y up) -- or the xy plane
const splash = (R, mat, mat2, { wall = false, rad = 0.32, seed = 3 } = {}) => {
  const r = rng(seed), n = 11, P = (x, y) => (wall ? [x, y, 0] : [x, 0, -y]);
  const rim = [];
  for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; rim.push([Math.cos(a) * rad * (0.7 + 0.5 * r()), Math.sin(a) * rad * (0.7 + 0.5 * r())]); }
  for (let k = 0; k < n; k++) { const a = rim[k], b = rim[(k + 1) % n]; R.tri(mat, { p: P(0, 0) }, { p: P(...a) }, { p: P(...b) }); }
  // spikes out from the rim, droplets beyond
  for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2, l = rad * (1.3 + r() * 0.9), w = 0.035, c = [Math.cos(a), Math.sin(a)], s = [-c[1], c[0]];
    const p0 = [c[0] * rad * 0.6 + s[0] * w, c[1] * rad * 0.6 + s[1] * w], p1 = [c[0] * rad * 0.6 - s[0] * w, c[1] * rad * 0.6 - s[1] * w];
    R.tri(mat, { p: P(...p0) }, { p: P(...p1) }, { p: P(c[0] * l, c[1] * l) });
    const d = l + 0.05 + r() * 0.1, dr = 0.025 + r() * 0.03;
    R.tri(mat2, { p: P(c[0] * d - dr, c[1] * d - dr) }, { p: P(c[0] * d + dr, c[1] * d - dr * 0.4) }, { p: P(c[0] * d, c[1] * d + dr) });
  }
  if (wall) {
    // runs down the wall
    for (let k = 0; k < 3; k++) { const x = (r() - 0.5) * rad, l = 0.25 + r() * 0.45, w = 0.025 + r() * 0.015; R.quad(mat, P(x - w, -l), P(x + w, -l), P(x + w, -0.05), P(x - w, -0.05)); }
  }
};
// MODEL_T_SPLAT: on the floor (faces up); MODEL_T_WSPLAT: on a wall (faces +z). Decals (no z-fighting)
export function buildSplat(wall = false) {
  return () => {
    const R = new Room(wall ? 'wsplat' : 'splat', { neutral: true, ambTop: [0.8, 0.75, 0.75], ambBottom: [0.8, 0.75, 0.75] });
    const m = R.mat('sp', { color: BLOOD, layer: 'decal', ao: false, emit: 0.9 });
    const m2 = R.mat('sp2', { color: BLOOD_D, layer: 'decal', ao: false, emit: 0.9 });
    splash(R, m, m2, { wall, seed: wall ? 9 : 3 });
    return R;
  };
}
// MODEL_T_MSPLAT: Moloch's molten blood where it lands: a glowing splash (unlit: it glows on the dark floor), a hot
// yellow heart in it; e64t_gore.c swaps it for a dark crust (MODEL_T_SPLAT) when it has cooled
export function buildMoltenSplat() {
  const R = new Room('msplat', { neutral: true, ambTop: [1, 1, 1], ambBottom: [1, 1, 1] });
  const m = R.mat('ms', { color: hex('#ff5a10'), layer: 'decal', ao: false, emit: 1.0 });
  const m2 = R.mat('ms2', { color: hex('#c02008'), layer: 'decal', ao: false, emit: 1.0 });
  splash(R, m, m2, { seed: 7, rad: 0.36 });
  // the hot heart (a smaller yellow blob over the middle: same plane, drawn after -- a decal over a decal)
  const hot = R.mat('ms3', { color: hex('#ffd040'), layer: 'decal', ao: false, emit: 1.0 }), r = rng(11), n = 7, rim = [];
  for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, rr = 0.14 * (0.7 + 0.6 * r()); rim.push([Math.cos(a) * rr, 0, -Math.sin(a) * rr]); }
  for (let k = 0; k < n; k++) R.tri(hot, { p: [0, 0, 0] }, { p: rim[k] }, { p: rim[(k + 1) % n] });
  return R;
}
// MODEL_T_SPRAY / MODEL_T_MSPRAY: the burst at the moment of a hit, a billboard (it faces the eye) that pops open
// and shuts again in a third of a second (e64t_gore.c): a bright core, spikes and droplets flung out of it. Unlit:
// it reads the same in every room. Moloch's is molten (yellow core, orange, dark red droplets)
export function buildSpray(molten = false) {
  return () => {
    const R = new Room(molten ? 'mspray' : 'spray', { neutral: true, ambTop: [1, 1, 1], ambBottom: [1, 1, 1] });
    const core = R.mat('c', { color: molten ? hex('#ffe060') : hex('#c8202a'), ao: false, emit: 1.0, cull: false });
    const mid = R.mat('m', { color: molten ? hex('#ff6a14') : hex('#8a0c16'), ao: false, emit: 1.0, cull: false });
    const drop = R.mat('d', { color: molten ? hex('#b02008') : hex('#5a0610'), ao: false, emit: 1.0, cull: false });
    const r = rng(molten ? 23 : 21), P = (x, y, z = 0) => [x, y, z];
    const blob = (mat, rad, n, z) => {
      const rim = [];
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, rr = rad * (0.65 + 0.6 * r()); rim.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
      for (let k = 0; k < n; k++) R.tri(mat, { p: P(0, 0, z) }, { p: P(...rim[k], z) }, { p: P(...rim[(k + 1) % n], z) });
    };
    // spikes and droplets out of the middle (behind the core), the core in front
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + r() * 0.5, l = 0.32 + r() * 0.3, w = 0.05 + r() * 0.03, c = [Math.cos(a), Math.sin(a)], s = [-c[1], c[0]];
      R.tri(mid, { p: P(s[0] * w, s[1] * w) }, { p: P(c[0] * l, c[1] * l) }, { p: P(-s[0] * w, -s[1] * w) });
      const d = l + 0.06 + r() * 0.12, dr = 0.03 + r() * 0.03;
      R.tri(drop, { p: P(c[0] * d - dr, c[1] * d - dr) }, { p: P(c[0] * d + dr, c[1] * d - dr * 0.4) }, { p: P(c[0] * d, c[1] * d + dr) });
    }
    blob(mid, 0.2, 9, 0.01);
    blob(core, 0.11, 7, 0.02);
    return R;
  };
}
// MODEL_T_POOL: the dark pool spreading under a downed foe (scaled up by its behaviour), a wet sheen ring in it
export function buildPool() {
  const R = new Room('pool', { neutral: true, ambTop: [0.8, 0.8, 0.8], ambBottom: [0.8, 0.8, 0.8] });
  const m = R.mat('pl', { color: [255, 255, 255], layer: 'xludecal', alpha: 235, ao: false, emit: 1.0 });
  // an irregular blob (a lumpy rim, a lobe or two), darkest in the middle, a little redder where it thins at the rim
  const r = rng(5), N = noise2(17), n = 18, rim = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, rr = 0.5 * (0.72 + 0.4 * N(Math.cos(a) * 1.3 + 2, Math.sin(a) * 1.3 + 2) + 0.12 * r());
    rim.push([Math.cos(a) * rr, 0, -Math.sin(a) * rr]);
  }
  const mid = mix(BLOOD_D, [20, 2, 4], 0.4), edge = mix(BLOOD_D, BLOOD, 0.6);
  for (let k = 0; k < n; k++) R.tri(m, { p: [0.03, 0, -0.02], c: mid }, { p: rim[k], c: edge }, { p: rim[(k + 1) % n], c: edge });
  return R;
}
void lerp; void rotZ;

/* An impostor (2026-12-09): the far version of a model as ONE alpha-cut textured quad (crossed: two), its picture the
   near model rendered head-on (looking down -z: every lair model faces the pit's middle, where the fight's eye is).
   The fight became RSP-bound with the music (the black mass's voices on the RSP's audio task): the far models' ~2400
   vertices cost it ~3 ms a frame; a quad is 4. The picture is the near model's baked colours (its lights and AO),
   supersampled 4x, kept where at least 40 % covered; CI8 32 x 64 (TMEM's 2 KB). The skeletons on the wall are flat
   anyway; the cages and the hung ones turn a little as they sway (the crossed quad keeps them solid from the side). */
export function impostor(build, name, { w = 32, h = 64, crossed = false, zc = 0, fmt = 'ci8' } = {}) {
  return () => {
    const near = emitC(build(), `t_imp_${name}`, { collision: false });
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of near.preview) for (const v of t.v) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    // (a texel's margin round the ink)
    const mx = (x1 - x0) / (w - 2), my = (y1 - y0) / (h - 2);
    x0 -= mx; x1 += mx; y0 -= my; y1 += my;
    const SS = 4, KEY = [255, 0, 255];
    const cv = makeCanvas(w * SS, h * SS, KEY);
    renderTris(cv, { near: -1e9, toClip: (v) => [((v.x - x0) / (x1 - x0)) * 2 - 1, ((v.y - y0) / (y1 - y0)) * 2 - 1, 0.5 - v.z / 100000, 1] }, near.preview.map((t) => ({ ...t, cull: false })));
    const col = [], keep = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let n = 0; const c = [0, 0, 0];
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
        const k = ((y * SS + j) * w * SS + x * SS + i) * 3;
        const px = [cv.color[k], cv.color[k + 1], cv.color[k + 2]];
        if (px[0] === KEY[0] && px[1] === KEY[1] && px[2] === KEY[2]) continue;
        n++; c[0] += px[0]; c[1] += px[1]; c[2] += px[2];
      }
      col.push(n ? c.map((q) => q / n) : [20, 10, 8]);
      keep[y * w + x] = n >= SS * SS * 0.4 ? 1 : 0;
    }
    const R = new Room(name + '_imp', {});
    R.tex('imp_' + name, () => {
      // (the canvas's row 0 is the picture's top: the clip's y +1)
      const c = new Canvas(w, h, [0, 0, 0]);
      c.map((x, y) => col[(h - 1 - y) * w + x]);
      c.cut((x, y) => !keep[(h - 1 - Math.floor(y)) * w + Math.floor(x)]);
      c.fmt = fmt; return c;
    });
    const X0 = x0 / U, X1 = x1 / U, Y0 = y0 / U, Y1 = y1 / U, bw = X1 - X0, bh = Y1 - Y0;
    const mat = R.mat('imp_' + name, { tex: 'imp_' + name, texM: [bw, bh], layer: 'alpha', cull: false, emit: true, ao: false, cms: 2, cmt: 2 });
    R.quad(mat, [X0, Y0, zc], [X1, Y0, zc], [X1, Y1, zc], [X0, Y1, zc], { uv: [[0, 0], [bw, 0], [bw, bh], [0, bh]] });
    if (crossed) {
      const cx = (X0 + X1) / 2, hw = bw / 2;
      R.quad(mat, [cx, Y0, -hw], [cx, Y0, hw], [cx, Y1, hw], [cx, Y1, -hw], { uv: [[0, 0], [bw, 0], [bw, bh], [0, bh]] });
    }
    return R;
  };
}
