// Dario: a chubby, friendly researcher (a Dario-Amodei-like toy caricature, after the online game's hero). A mop of
// dark curls in round lobes, round dark glasses with real thickness, warm cheeks and a big smile, a plum sweater with
// white shirt-collar points, khaki trousers, brown shoes, bare hands. No cap, moustache or overalls. Built on Mario's
// skeleton (tools/chars/modelkit), animated by Mario's animations.
// LODs (meta.lods 3): 0 high, 1 medium (the same head, a cheaper body), 2 low (a cheap head with floating eye decals).
import { Character, snap16, Shape, blob, blobSurface, tube, torus, merge, hex, norm, smooth, clamp, add, adopt } from '../modelkit/kit.mjs';
import { arms, legs, mitts, shoes2, ear, eyePatches, floatPatch, faceStrip, hairShell2, hairline, SHOWN_EYES, SLOT, hips as hipsOf } from '../modelkit/body.mjs';
import { eyeTexture32 } from '../modelkit/face.mjs';

export const meta = { id: 'dario', name: 'DARIO', voice: { pitch: 0.92 }, lods: 3 };

export const COLORS = {
  skin: snap16(hex(0xf6c49c)), skinShade: hex(0xeeac86), earIn: hex(0xd89070), cheek: hex(0xf0a892), mouth: hex(0x9a3a32),
  hair: hex(0x3e2819), hairMid: hex(0x4c3120), hairLite: hex(0x6a4428),
  sweater: hex(0x7a4a8c), sweaterDark: hex(0x5e3670), collar: hex(0xf4f1ea),
  khaki: hex(0xc9ae7c), shoe: hex(0x5a3a26), sole: hex(0x2a1d16), glasses: hex(0x222228),
};

const MEMO = new Map();
const once = (k, f) => (MEMO.has(k) ? MEMO.get(k) : (MEMO.set(k, f()), MEMO.get(k)));

const dirAt = (az, el) => { const A = (az * Math.PI) / 180, E = (el * Math.PI) / 180; return [Math.sin(A) * Math.cos(E), Math.sin(E), Math.cos(A) * Math.cos(E)]; };
/** big curl lobes on the hair shell: [azimuth (0 = front, +90 = his left), elevation, angular radius, height] */
const LOBES = [
  [0, 90, 0.55, 1], ...[-135, -45, 45, 135].map((az) => [az, 60, 0.55, 1]),
  ...[-100, 100, 180].map((az) => [az, 28, 0.5, 1]), ...[-150, 150].map((az) => [az, 5, 0.5, 0.9]),
].map(([az, el, w, a]) => ({ d: dirAt(az, el), w, a }));
const bump = (d) => {
  let m = 0;
  for (const l of LOBES) {
    const ang = Math.acos(clamp(d[0] * l.d[0] + d[1] * l.d[1] + d[2] * l.d[2], -1, 1));
    if (ang < l.w) m = Math.max(m, l.a * Math.sqrt(1 - (ang / l.w) ** 2));
  }
  return m;
};
/** separate round curls that break the outline: [azimuth, elevation, radius] */
const CURLS_HI = [
  [-36, 34, 34], [0, 42, 36], [36, 34, 34],                       // fringe
  [-74, 22, 34], [74, 22, 34],                                     // temples
  [-22, 70, 36], [26, 72, 36], [-70, 54, 34], [70, 54, 34],        // top
  [-120, 40, 36], [120, 40, 36], [180, 40, 38],   // back
];
const CURLS_LO = [[-30, 40, 38], [30, 40, 38], [-74, 24, 36], [74, 24, 36], [0, 76, 40], [180, 34, 42]];

// ------------------------------------------------------------------------------------------------ the head
const hc = [0, 458, 10], hr = [124, 116, 112];
const skullF = (d) => 1 + 0.1 * smooth(0.0, 0.5, d[2]) * smooth(0.1, -0.5, d[1]) * smooth(0.15, 0.6, Math.abs(d[0])) + 0.04 * smooth(0.2, -0.8, d[1]);
const hairC = [0, 482, -6], hairR = [128, 110, 128];
const HL = hairline([[0, 0.3], [55, 0.18], [90, -0.12], [125, -0.45], [180, -0.62]]);
const underHair = (m) => { const d = norm([(m[0] - hairC[0]) / hairR[0], (m[1] - hairC[1]) / hairR[1], (m[2] - hairC[2]) / hairR[2]]); return d[1] - HL(Math.atan2(d[0], d[2])); };
const EYE = { c: [42, 472], rx: 52, ry: 48 };
const LOOK = (C) => ({
  rx: 22, ry: 24, iris: [110, 70, 40], irisR: 13.5, irisIn: 1, outline: [40, 26, 20], skin: C.skin.map((x) => Math.round(x * 255)),
  brow: [56, 36, 24], browY: 38, browW: 21, browT: 4.5, browArch: 5, browTilt: -3, rim: 2.8,
});

function hair(C, q) {
  const shell = hairShell2(hairC, hairR, HL, { seg: q.shellSeg, rings: q.shellRings, col: C.hair, extra: (d) => 0.14 * bump(d) });
  const curls = (q.lo ? CURLS_LO : CURLS_HI).map(([az, el, r0], i) => {
    // big loose curls (a mop): larger than the shell's bumps, standing a little off it, sizes varying curl to curl
    const r = r0 * (q.lo ? 1.14 : [1.12, 1.24, 1.16, 1.2][i % 4]), out = 1.05 + 0.03 * (i % 3);
    const d = dirAt(az, el), p = add(hairC, [d[0] * hairR[0] * out, d[1] * hairR[1] * out, d[2] * hairR[2] * out]);
    const top = p[1] + r * 0.35;
    // depth: each curl a round ball with a lighter crown where the light falls, darker underneath
    return blob(p, [r * 1.05, r * 0.92, r], { seg: q.curlSeg, rings: 3, phase: i * 0.7, col: C.hairMid })
      .paint((m) => (m[1] > top ? C.hairLite : m[1] < p[1] - r * 0.3 ? C.hair : C.hairMid));
  });
  return merge(shell, ...curls);
}

function face(C, surf, nrm, q) {
  const nose = blob([0, 438, hc[2] + hr[2] + 6], [26, 23, 22], { seg: q.lo ? 5 : 6, rings: q.lo ? 2 : 3, col: C.skinShade });
  const e = q.lo ? blob([hr[0] - 2, 446, -4], [15, 28, 20], { seg: 4, rings: 2, col: C.skinShade }) : ear([hr[0] - 6, 446, -4], [14, 30, 21], C.skinShade, C.earIn, { seg: 5 });
  const neck = tube([[[0, 330, 0], 52], [[0, 380, 4], 56]], { seg: q.lo ? 5 : 6, col: C.skin, capRings: [0, 0], ends: ['flat', 'open'] });
  // a big warm smile
  const mouth = faceStrip(surf, nrm, [[-34, 414], [-18, 403], [0, 399], [18, 403], [34, 414]], [2.8, 4.2, 4.8, 4.2, 2.8], C.mouth, 1.4);
  const parts = [nose, e, e.mirrorX(), neck, mouth];
  if (!q.lo) {
    // rosy cheeks under the glasses
    for (const sx of [1, -1]) { const p = surf([sx * 70, 420, 200]); parts.push(blob(add(p, scale(nrm(p), -3)), [20, 12, 8], { seg: 6, rings: 2, col: C.cheek, frame: frameOn(nrm(p)) })); }
  }
  return merge(...parts);
}
const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
/** a blob frame whose z is the surface normal (cheeks lie flat on the face) */
const frameOn = (n) => { const z = norm(n), x = norm([z[2], 0, -z[0]]), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]; return { x, y, z }; };

function glasses(C, q) {
  // round rims with a real (square) cross-section, so they read from the side too; a bridge; temples to the ears
  const gz = hc[2] + hr[2] - 2, gy = EYE.c[1] + 2;
  const rimL = torus([EYE.c[0], gy, gz + 12], 34, 4.5, [0.18, 0, 1], [1, 0, 0], C.glasses, q.rimSeg, q.rimSides);
  const bridge = tube([[[-12, gy + 8, gz + 18], 4.5], [[12, gy + 8, gz + 18], 4.5]], { seg: 4, col: C.glasses, capRings: [0, 0], ends: ['flat', 'flat'] });
  const temple = tube([[[74, gy + 6, gz - 2], 4], [[120, gy + 8, -10], 4]], { seg: 4, col: C.glasses, capRings: [0, 0], ends: ['flat', 'flat'] });
  return merge(rimL, rimL.mirrorX(), bridge, temple, temple.mirrorX());
}

function head(C, lod) {
  return once('head' + (lod === 2 ? 2 : 0), () => {
    const { surf, nrm } = blobSurface(hc, hr, skullF);
    const q = lod === 2 ? { lo: true, seg: 8, rings: 5, shellSeg: 8, shellRings: 4, curlSeg: 4, rimSeg: 8, rimSides: 3 }
      : { seg: 12, rings: 7, shellSeg: 11, shellRings: 5, curlSeg: 5, rimSeg: 11, rimSides: 4 };
    let skull = blob(hc, hr, { seg: q.seg, rings: q.rings, col: C.skin, f: skullF });
    skull = skull.cut((m, P) => P.every((p) => underHair(p) > 0.42));
    const extras = merge(face(C, surf, nrm, q), hair(C, q), glasses(C, q));
    if (lod !== 2) {
      const { head: skin, patch, rect } = eyePatches(skull, surf, nrm, { ...EYE, col: C.skin });
      return { base: merge(skin, extras), patch, rect };
    }
    const hi = head(C, 0);
    return { base: merge(skull, extras), patch: floatPatch(surf, nrm, hi.rect, C.skin, { n: 2, lift: 2.5 }), rect: hi.rect };
  });
}

const eyeTex = (C, rect) => once('tex', () => {
  const k = 32 / (2 * rect.half), map = { cx: (EYE.c[0] - (rect.ctr[0] - rect.half)) * k, cy: (rect.ctr[1] + rect.half - EYE.c[1]) * k, k };
  return Object.fromEntries(SHOWN_EYES.map((e) => [e, { ...eyeTexture32(e, LOOK(C), map), name: 'eye_' + e }]));
});

/** the model as a modelkit Character (statue shapes hung on Mario's parts), for the previews */
export function character({ lod = 0 } = {}) {
  const C = COLORS, ch = new Character('dario', 'Dario');
  const H = head(C, lod), tex = eyeTex(C, head(C, 0).rect);
  const patches = once('patches' + (lod === 2 ? 2 : 0), () => Object.fromEntries(SHOWN_EYES.map((e) => [e, new Shape(H.patch.v, H.patch.t, { tex: tex[e], texMode: 'blend' })])));
  for (const e of SHOWN_EYES) { const slot = `mario_cap_on_eyes_${e}`; ch.put(slot, 'head', H.base); ch.put(slot, 'head', patches[e]); }

  // ---------------------------------------------------------------------------------------------- body
  const tier = lod === 0 ? 0 : 1;
  ch.put(SLOT.torso, 'torso', once('torso' + tier, () => {
    // a round sweater with a belly; a white shirt collar in the crew neck, its two points on the chest
    const tc = [0, 292, 8], tr = [102, 82, 88];
    const torsoF = (d) => 1 + 0.16 * smooth(0.0, 0.8, d[2]) * smooth(0.5, -0.4, d[1]) - 0.05 * smooth(0.3, 1, d[1]);
    const T = blobSurface(tc, tr, torsoF);
    const torso = blob(tc, tr, { seg: tier ? 8 : 10, rings: tier ? 5 : 6, col: C.sweater, f: torsoF });
    const collar = tube([[[0, 346, 4], [50, 46]], [[0, 364, 10], [46, 42]]], { seg: tier ? 7 : 9, col: C.collar, capRings: [0, 0], ends: ['open', 'open'] });
    const point = (sx) => faceStrip(T.surf, T.nrm, [[sx * 6, 360], [sx * 18, 346], [sx * 30, 334]], [9, 9, 1], C.collar, 2.4, 10);
    return merge(torso, collar, point(1), point(-1));
  }));
  ch.put(SLOT.butt, 'butt', once('hips', () => hipsOf([0, 210, -2], [94, 66, 82], { hemY: 230, top: C.sweater, bottom: C.khaki, seg: 8 })));

  adopt(ch, once('limbs' + tier, () => {
    const t = new Character('dario', 'Dario'), lo = tier === 1;
    arms(t, { upper: [38, 34], fore: [34, 31], col: C.sweater, cuff: { col: C.sweaterDark, at: 0.62 }, seg: lo ? 5 : 6 });
    mitts(t, { col: C.skin, size: 1.28, seg: lo ? 6 : 8, rings: 4, thumbSeg: lo ? 4 : 5 });
    legs(t, { thigh: [50, 42], shin: [40, 38], col: C.khaki, hem: { r: 42, at: 1.0 }, seg: lo ? 5 : 6 });
    shoes2(t, { len: 168, w: 96, h: 60, fwd: 30, col: C.shoe, soleCol: C.sole, soleH: 14, plug: 30, plugCol: C.khaki, rings: lo ? 3 : 4, seg: lo ? 6 : 8 });
    return t.slots;
  }));
  return ch;
}

/** the model contract (docs/CHARACTERS.md): { dls: { key: Mesh[] } }, meshes in part-local space */
export const build = ({ lod = 0 } = {}) => character({ lod }).export();
